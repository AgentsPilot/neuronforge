/**
 * One read of the business, and every face owns its own silence.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THESE TESTS ARE FOR
 *
 * Not the happy path. The reason this object exists is that no single read of
 * the business existed — the dashboard composed six endpoints in the browser —
 * and the reason it is dangerous is that a snapshot makes it easy to turn a
 * failed read into a confident zero.
 *
 * So the properties under test are the refusals:
 *
 *   · a face that could not be read says `unreadable`, and does not look empty
 *   · one failing read never takes another face down
 *   · money is never summed across currencies, and an unreadable row is
 *     counted rather than folded in or zeroed
 *   · coverage fails OPEN, because an unshown card is never discovered
 *   · a truncated money read is a floor and says so
 *   · every face declares what its silence means (INV-9)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { buildBusinessState } from '../buildBusinessState';
import { FACE_KEYS, type BusinessState, type UnknownDirection } from '../BusinessState';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

const findGaps = jest.fn();
const ownerGaps = jest.fn((...args: unknown[]) => args[0]);
jest.mock('@/lib/business-os/gaps/findGaps', () => ({
  findGaps: (...a: unknown[]) => findGaps(...a),
  ownerGaps: (...a: unknown[]) => ownerGaps(...a),
}));

const agentCoverage = jest.fn();
jest.mock('@/lib/business-os/gaps/coverage', () => ({
  agentCoverage: (...a: unknown[]) => agentCoverage(...a),
  NO_COVERAGE: new Map(),
}));

/*
 * Since Learning Loop Phase A slice 4 the coverage reaches this function inside
 * the "who handles this" facts (`loadHandlerFacts`), one load per snapshot.
 * The seam is rebuilt on the same `agentCoverage` mock, so every expectation
 * below is unchanged: a rejected coverage read rejects the load, `settle` turns
 * it into null, and the face reports coverage as unread.
 */
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({
  loadHandlerFacts: async (...a: unknown[]) => ({
    readState: 'ok',
    chasersOn: [],
    overdueMilestones: null,
    liveAgents: new Map(),
    coverageByGap: await agentCoverage(...a),
    claims: [],
  }),
}));

jest.mock('@/lib/business-os/gaps/automations', () => ({
  OPERATIONAL_AUTOMATIONS: [
    { id: 'chase_invoices', column: 'chase_invoices_enabled' },
    { id: 'chase_quotes', column: 'chase_quotes_enabled' },
  ],
}));

const installedAutomations = jest.fn();
const availableAutomations = jest.fn();
jest.mock('@/lib/business-os/automations/install', () => ({
  installedAutomations: (...a: unknown[]) => installedAutomations(...a),
  availableAutomations: (...a: unknown[]) => availableAutomations(...a),
}));

const findByUserId = jest.fn();
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: (...a: unknown[]) => findByUserId(...a) },
}));

const invoiceList = jest.fn();
jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: { list: (...a: unknown[]) => invoiceList(...a) },
  ISSUED_INVOICE_STATUSES: ['sent', 'pending', 'overdue'],
}));

const resolveBusinessHealth = jest.fn();
jest.mock('../../health/resolveBusinessHealth', () => ({
  resolveBusinessHealth: (...a: unknown[]) => resolveBusinessHealth(...a),
}));

const USER = '08456106-aa50-4810-b12c-7ca84102da31';
const NOW = new Date('2026-12-04T12:00:00Z');
const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'inv',
  amount: 100,
  currency: 'ILS',
  due_date: '2026-11-01',
  ...over,
});

function allGood() {
  findGaps.mockResolvedValue([{ id: 'invoice_unpaid', blocksOn: 'owner', count: 2, items: [] }]);
  invoiceList.mockResolvedValue({ data: [invoice()], error: null });
  agentCoverage.mockResolvedValue(new Map([['invoice_unpaid', 60]]));
  installedAutomations.mockResolvedValue([
    { agentId: 'a1', automationId: 'chase_overdue_invoices', stopped: null },
  ]);
  availableAutomations.mockResolvedValue([{ automationId: 'chase_quotes' }]);
  findByUserId.mockResolvedValue({ data: { chase_invoices_enabled: true }, error: null });
  resolveBusinessHealth.mockResolvedValue({ categories: [], measured: 0 });
}

const build = () => buildBusinessState({} as never, USER, NOW);

beforeEach(() => {
  jest.clearAllMocks();
  ownerGaps.mockImplementation((...args: unknown[]) => args[0]);
  allGood();
});

describe('buildBusinessState', () => {
  it('reads every face on a healthy account, with one shared clock', async () => {
    const state = await build();

    expect(state.at).toBe(NOW.toISOString());
    expect(state.work.read.state).toBe('ok');
    expect(state.money.read.state).toBe('ok');
    expect(state.automation.read.state).toBe('ok');
    expect(state.health.read.state).toBe('ok');
  });

  it('gives every face a declared failure direction (INV-9)', async () => {
    const state = await build();
    const allowed: UnknownDirection[] = ['assume_present', 'assume_absent', 'refuse'];

    for (const key of FACE_KEYS) {
      const face = state[key as keyof BusinessState] as { read: { onUnknown: UnknownDirection } };
      expect(allowed).toContain(face.read.onUnknown);
    }
  });

  it('marks the faces nothing consumes yet as not_built, not unreadable', async () => {
    const state = await build();

    /* "No code asks this" and "the read failed" are different facts. */
    expect(state.operations.read.state).toBe('not_built');
    expect(state.people.read.state).toBe('not_built');
    expect(state.readiness.read.state).toBe('not_built');
  });

  describe('one failing read never takes the snapshot down', () => {
    it('an unreadable gap list says so, instead of looking like nothing is stuck', async () => {
      findGaps.mockRejectedValue(new Error('boom'));

      const state = await build();

      expect(state.work.read.state).toBe('unreadable');
      expect(state.work.gaps).toEqual([]);
      /* Refuse, so no conclusion is drawn from an empty list that is not empty. */
      expect(state.work.read.onUnknown).toBe('refuse');
      /* And everything else still read. */
      expect(state.money.read.state).toBe('ok');
      expect(state.health.read.state).toBe('ok');
    });

    it('an unreadable money read refuses rather than reporting zero owed', async () => {
      invoiceList.mockRejectedValue(new Error('boom'));

      const state = await build();

      expect(state.money.read.state).toBe('unreadable');
      expect(state.money.byCurrency).toEqual([]);
      expect(state.money.read.onUnknown).toBe('refuse');
      expect(state.work.read.state).toBe('ok');
    });

    it('an unreadable health read does not stop the rest', async () => {
      resolveBusinessHealth.mockRejectedValue(new Error('boom'));

      const state = await build();

      expect(state.health.read.state).toBe('unreadable');
      expect(state.health.health).toBeNull();
      expect(state.work.read.state).toBe('ok');
    });
  });

  describe('money', () => {
    it('keeps two currencies apart and never totals them', async () => {
      invoiceList.mockResolvedValue({
        data: [
          invoice({ amount: 1000, currency: 'ILS' }),
          invoice({ amount: 250, currency: 'ILS' }),
          invoice({ amount: 400, currency: 'USD' }),
        ],
        error: null,
      });

      const state = await build();

      expect(state.money.byCurrency).toEqual([
        expect.objectContaining({ currency: 'ILS', outstanding: 1250, invoices: 2 }),
        expect.objectContaining({ currency: 'USD', outstanding: 400, invoices: 1 }),
      ]);
      /* The cross-currency sum must not be reachable from this face. */
      expect(state.money.byCurrency.map(l => l.outstanding)).not.toContain(1650);
    });

    it('counts a row with no readable currency instead of folding it in', async () => {
      invoiceList.mockResolvedValue({
        data: [invoice({ amount: 100, currency: 'ILS' }), invoice({ currency: 'dollars' })],
        error: null,
      });

      const state = await build();

      expect(state.money.byCurrency).toEqual([
        expect.objectContaining({ currency: 'ILS', outstanding: 100, invoices: 1 }),
      ]);
      expect(state.money.unreadableRows).toBe(1);
      expect(state.money.read.state).toBe('partial');
    });

    it('treats a null amount as unreadable, never as zero', async () => {
      invoiceList.mockResolvedValue({
        data: [invoice({ amount: null }), invoice({ amount: 40 })],
        error: null,
      });

      const state = await build();

      expect(state.money.byCurrency[0].outstanding).toBe(40);
      expect(state.money.byCurrency[0].invoices).toBe(1);
      expect(state.money.unreadableRows).toBe(1);
    });

    it('reports the oldest overdue age, and ignores an invoice not yet due', async () => {
      invoiceList.mockResolvedValue({
        data: [
          invoice({ due_date: '2026-11-01' }), // 33 days before NOW
          invoice({ due_date: '2027-01-01' }), // not due
        ],
        error: null,
      });

      const state = await build();

      expect(state.money.byCurrency[0].oldestOverdueDays).toBe(33);
    });

    it('says so when the read hit its ceiling, so the figure reads as a floor', async () => {
      invoiceList.mockResolvedValue({
        data: Array.from({ length: 500 }, () => invoice()),
        error: null,
      });

      const state = await build();

      expect(state.money.read.state).toBe('partial');
      expect(state.money.read.reason).toContain('floor');
    });
  });

  describe('automation', () => {
    it('fails OPEN when coverage cannot be read, so nothing is claimed as covered', async () => {
      agentCoverage.mockRejectedValue(new Error('boom'));

      const state = await build();

      /* Empty coverage means "the owner is told", which is the safe direction. */
      expect(state.automation.byGap.size).toBe(0);
      expect(state.automation.read.onUnknown).toBe('assume_present');
      expect(state.automation.read.state).toBe('partial');
    });

    it('carries a stopped agent, because silence there is the worst outcome', async () => {
      installedAutomations.mockResolvedValue([
        {
          agentId: 'a1',
          automationId: 'chase_overdue_invoices',
          stopped: { category: 'reconnect', message: 'Gmail needs reconnecting' },
        },
      ]);

      const state = await build();

      expect(state.automation.stopped).toEqual([
        {
          agentId: 'a1',
          automationId: 'chase_overdue_invoices',
          category: 'reconnect',
          reason: 'Gmail needs reconnecting',
        },
      ]);
    });

    it('reads the standing permissions off their own columns', async () => {
      findByUserId.mockResolvedValue({
        data: { chase_invoices_enabled: true, chase_quotes_enabled: false },
        error: null,
      });

      const state = await build();

      expect([...state.automation.operationalEnabled]).toEqual(['chase_invoices']);
    });

    it('is unreadable only when every part of the estate failed', async () => {
      agentCoverage.mockRejectedValue(new Error('boom'));
      installedAutomations.mockRejectedValue(new Error('boom'));
      availableAutomations.mockRejectedValue(new Error('boom'));
      findByUserId.mockRejectedValue(new Error('boom'));

      const state = await build();

      expect(state.automation.read.state).toBe('unreadable');
      expect(state.automation.read.onUnknown).toBe('assume_present');
    });
  });
});

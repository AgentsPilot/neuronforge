/**
 * Show again: `POST /api/business-os/insights/quiet` (learning loop Phase B,
 * slice B-6; SB-2 undo, B1-R3, B1-R9 to B1-R11, SA W-Q3, W-Q10, WR-9; the SA
 * B-4 suggestion on a row already shown).
 *
 *   - 401 signed out; 400 for a malformed type or body; nothing read or written.
 *   - 404 with NO write when the caller has no row for the type, including a
 *     type that exists only for another owner (tenant-isolation-guard).
 *   - Happy path: `shown`, no date, `run_from` = now, one audit (type only).
 *   - A row already shown: 200, nothing changed, `run_from` untouched, no
 *     second audit.
 *   - Works with the flag off (W-Q10).
 *   - A failing write: 500, no details outside development; a failing audit
 *     changes nothing.
 *   - Acceptance-level: after Show again, the next quiet needs three NEW
 *     negative reactions (`run_from` moved), counted by the one interpreter.
 *
 * The real route and the real `AdvisorQuietStateRepository` run against an
 * in-memory table that honours `.eq` / `.in` filters, so "no write" is a fact
 * about the rows, not about a mock. No network.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => mockLogger };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

type Row = {
  user_id: string;
  recommendation_type: string;
  state: string;
  hidden_until: string | null;
  run_from: string;
  insight_id: string | null;
  updated_at: string;
};

/** The in-memory `advisor_quiet_state`, and every write that reached it. */
const mockTable: { rows: Row[]; writes: Array<{ patch: Record<string, unknown>; matched: number }>; failNext: Error | null } = {
  rows: [],
  writes: [],
  failNext: null,
};

jest.mock('@/lib/supabaseServer', () => {
  const from = (table: string) => {
    if (table !== 'advisor_quiet_state') throw new Error(`unexpected table ${table}`);
    const filters: Array<(r: Row) => boolean> = [];
    let op: { kind: 'update'; patch: Record<string, unknown> } | { kind: 'select' } | null = null;
    const chain: Record<string, unknown> = {
      update(patch: Record<string, unknown>) {
        op = { kind: 'update', patch };
        return chain;
      },
      select() {
        op = { kind: 'select' };
        return chain;
      },
      eq(column: keyof Row, value: unknown) {
        filters.push((r) => r[column] === value);
        return chain;
      },
      in(column: keyof Row, values: unknown[]) {
        filters.push((r) => values.includes(r[column]));
        return chain;
      },
      then(resolve: (value: unknown) => unknown) {
        if (mockTable.failNext) {
          const error = mockTable.failNext;
          mockTable.failNext = null;
          return resolve({ data: null, error, count: null });
        }
        const matched = mockTable.rows.filter((r) => filters.every((f) => f(r)));
        if (op?.kind === 'update') {
          const patch = op.patch;
          for (const r of matched) Object.assign(r, patch);
          mockTable.writes.push({ patch, matched: matched.length });
        }
        return resolve({ data: null, error: null, count: matched.length });
      },
    };
    return chain;
  };
  return { supabaseServer: { from } };
});

const mockAuditLog = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: (...a: unknown[]) => mockAuditLog(...a) }) },
}));

import { POST } from '../route';
import { learnQuiet } from '@/lib/business-os/insight/learn/attention';
import type { AdvisorQuietStateRow, OwnerReactionRow } from '@/lib/repositories/types';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '99999999-9999-4999-8999-999999999999';
const TYPE = 'crm_cold_leads';
const DAY = 86_400_000;
const LONG_AGO = '2026-11-01T09:00:00.000Z';

function request(body: unknown, raw = false) {
  return {
    json: async () => {
      if (raw) throw new SyntaxError('Unexpected token');
      return body;
    },
    headers: new Headers(),
  } as unknown as Parameters<typeof POST>[0];
}
const showAgain = (body: unknown = { recommendationType: TYPE }) => POST(request(body));

/** Let the non-blocking audit promise settle. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

const row = (over: Partial<Row> = {}): Row => ({
  user_id: USER,
  recommendation_type: TYPE,
  state: 'quiet_not_relevant',
  hidden_until: null,
  run_from: LONG_AGO,
  insight_id: '22222222-2222-4222-8222-222222222222',
  updated_at: LONG_AGO,
  ...over,
});

const ORIGINAL_FLAG = process.env.ADVISOR_QUIETING_ENABLED;
afterAll(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.ADVISOR_QUIETING_ENABLED;
  else process.env.ADVISOR_QUIETING_ENABLED = ORIGINAL_FLAG;
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ADVISOR_QUIETING_ENABLED = 'true';
  mockTable.rows = [row()];
  mockTable.writes = [];
  mockTable.failNext = null;
  mockGetUser.mockResolvedValue({ id: USER });
  mockAuditLog.mockResolvedValue(undefined);
});

describe('who may ask, and what is accepted', () => {
  it('401 when signed out: nothing read, nothing written', async () => {
    mockGetUser.mockResolvedValue(null);
    const res = await showAgain();
    expect(res.status).toBe(401);
    expect(mockTable.writes).toEqual([]);
    expect(mockTable.rows[0].state).toBe('quiet_not_relevant');
  });

  it.each([
    ['upper case', { recommendationType: 'CRM_Cold_Leads' }],
    ['a space', { recommendationType: 'crm cold leads' }],
    ['a dash', { recommendationType: 'crm-cold-leads' }],
    ['a quote', { recommendationType: "crm'; drop table" }],
    ['empty', { recommendationType: '' }],
    ['missing', {}],
    ['not a string', { recommendationType: 42 }],
    ['too long', { recommendationType: 'a'.repeat(201) }],
  ])('400 for a malformed type (%s), with no write', async (_label, body) => {
    const res = await showAgain(body);
    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
    expect(mockTable.writes).toEqual([]);
  });

  it('400 for a body that is not JSON, with no write', async () => {
    const res = await POST(request(null, true));
    expect(res.status).toBe(400);
    expect(mockTable.writes).toEqual([]);
  });
});

describe('404 with no write', () => {
  it('a type the caller has no row for', async () => {
    mockTable.rows = [];
    const res = await showAgain();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'No hidden advice of this kind', code: 'not_found' });
    expect(mockTable.writes.every((w) => w.matched === 0)).toBe(true);
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it("a type that exists only for ANOTHER owner: her row is untouched (tenant-isolation-guard)", async () => {
    mockTable.rows = [row({ user_id: OTHER })];
    const before = { ...mockTable.rows[0] };

    const res = await showAgain();

    expect(res.status).toBe(404);
    expect(mockTable.rows[0]).toEqual(before);
    expect(mockTable.writes.every((w) => w.matched === 0)).toBe(true);
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });
});

describe('Show again', () => {
  it('sets shown, no date and run_from now; one audit with the type only', async () => {
    mockTable.rows = [row({ state: 'quiet_not_now', hidden_until: new Date(Date.now() + 20 * DAY).toISOString() })];
    const before = Date.now();

    const res = await showAgain();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { changed: true } });
    const after = mockTable.rows[0];
    expect(after.state).toBe('shown');
    expect(after.hidden_until).toBeNull();
    expect(Date.parse(after.run_from)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(after.run_from)).toBeLessThanOrEqual(Date.now());

    await flush();
    expect(mockAuditLog).toHaveBeenCalledTimes(1);
    const entry = mockAuditLog.mock.calls[0][0];
    expect(entry).toMatchObject({
      action: 'BOS_ADVISOR_QUIET_UNDONE',
      entityType: 'settings',
      entityId: null,
      userId: USER,
      details: { recommendationType: TYPE },
    });
    expect(Object.keys(entry.details)).toEqual(['recommendationType']);
  });

  it.each(['quiet_unanswered', 'quiet_not_now', 'quiet_not_relevant'])('ends a %s spell', async (state) => {
    mockTable.rows = [row({ state, hidden_until: state === 'quiet_not_relevant' ? null : new Date(Date.now() + DAY).toISOString() })];
    const res = await showAgain();
    expect(res.status).toBe(200);
    expect(mockTable.rows[0].state).toBe('shown');
  });

  it('a row already shown: 200, nothing changed, run_from untouched, no second audit (SA B-4 suggestion)', async () => {
    await showAgain();
    const runFrom = mockTable.rows[0].run_from;
    await flush();
    expect(mockAuditLog).toHaveBeenCalledTimes(1);

    const second = await showAgain();

    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ success: true, data: { changed: false } });
    expect(mockTable.rows[0].run_from).toBe(runFrom);
    expect(mockTable.writes.filter((w) => w.matched > 0)).toHaveLength(1);
    await flush();
    expect(mockAuditLog).toHaveBeenCalledTimes(1);
  });

  it('only her row for that type changes, not her other types and not another owner\'s same type', async () => {
    mockTable.rows = [row(), row({ recommendation_type: 'sales_stalled' }), row({ user_id: OTHER })];
    await showAgain();
    expect(mockTable.rows.map((r) => r.state)).toEqual(['shown', 'quiet_not_relevant', 'quiet_not_relevant']);
  });
});

describe('works with the flag off (W-Q10): it can only un-hide', () => {
  it.each([['absent', undefined], ['false', 'false']])('flag %s', async (_label, value) => {
    if (value === undefined) delete process.env.ADVISOR_QUIETING_ENABLED;
    else process.env.ADVISOR_QUIETING_ENABLED = value;

    const res = await showAgain();

    expect(res.status).toBe(200);
    expect(mockTable.rows[0].state).toBe('shown');
    await flush();
    expect(mockAuditLog).toHaveBeenCalledTimes(1);
  });
});

describe('failures', () => {
  it('a failing write: 500, no details outside development, row unchanged, no audit', async () => {
    mockTable.failNext = new Error('connection reset by peer at 10.0.0.1');
    const res = await showAgain();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.details).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('10.0.0.1');
    expect(mockTable.rows[0].state).toBe('quiet_not_relevant');
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalled();
  });

  it('in development the 500 carries details, for both the write error and a throw (QA B-6 edge case 1)', async () => {
    /* `NODE_ENV` is typed read-only; the cast is only to set it for this case. */
    const env = process.env as Record<string, string | undefined>;
    const original = env.NODE_ENV;
    env.NODE_ENV = 'development';
    try {
      mockTable.failNext = new Error('connection reset by peer');
      const written = await showAgain();
      expect(written.status).toBe(500);
      expect((await written.json()).details).toBe('connection reset by peer');

      mockGetUser.mockRejectedValueOnce(new Error('auth exploded'));
      const thrown = await showAgain();
      expect(thrown.status).toBe(500);
      expect((await thrown.json()).details).toBe('auth exploded');
    } finally {
      env.NODE_ENV = original;
    }
    expect(mockTable.rows[0].state).toBe('quiet_not_relevant');
  });

  it('a failing audit changes nothing: still 200 and shown, one error line', async () => {
    mockAuditLog.mockRejectedValue(new Error('audit down'));
    const res = await showAgain();
    expect(res.status).toBe(200);
    expect(mockTable.rows[0].state).toBe('shown');
    await flush();
    await flush();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});

describe('acceptance: after Show again, the next quiet needs three NEW passes (B1-R3)', () => {
  it('passes before the undo do not count; three after it do', async () => {
    const t0 = Date.now();
    /* Three dismissals before the undo: they made the spell and must not count again. */
    const before: OwnerReactionRow[] = [
      { detector_id: TYPE, action: 'dismissed', created_at: new Date(t0 - 3 * 60_000).toISOString() },
      { detector_id: TYPE, action: 'snoozed', created_at: new Date(t0 - 2 * 60_000).toISOString() },
      { detector_id: TYPE, action: 'dismissed', created_at: new Date(t0 - 1 * 60_000).toISOString() },
    ];

    await showAgain();
    const state = (): AdvisorQuietStateRow[] =>
      mockTable.rows
        .filter((r) => r.user_id === USER)
        .map((r) => {
          const { user_id: owner, ...rest } = r;
          void owner;
          return rest as AdvisorQuietStateRow;
        });

    const runAt = async (history: OwnerReactionRow[], now: Date) =>
      (
        await learnQuiet({} as never, USER, now, { runsFor: TYPE }, {
          quietState: { listForUser: async () => ({ data: state(), error: null }) },
          reactions: { listSince: async () => ({ data: [...history].reverse(), error: null }) },
        })
      ).runByType?.[TYPE] ?? 0;

    const later = new Date(t0 + 10 * 60_000);
    expect(await runAt(before, later)).toBe(0);

    const two = [
      ...before,
      { detector_id: TYPE, action: 'dismissed', created_at: new Date(t0 + 2 * 60_000).toISOString() },
      { detector_id: TYPE, action: 'dismissed', created_at: new Date(t0 + 3 * 60_000).toISOString() },
    ];
    expect(await runAt(two, later)).toBe(2);

    const three = [...two, { detector_id: TYPE, action: 'snoozed', created_at: new Date(t0 + 4 * 60_000).toISOString() }];
    expect(await runAt(three, later)).toBe(3);
  });
});

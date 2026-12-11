/**
 * When we cannot tell who handles a job, the owner is told (J-R5, display).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LOAD FAILS TO `unknown`, NEVER TO "NOTHING IS ON".
 *
 * `loadHandlerFacts` reads the chaser switches and the live agents. Either
 * half failing (an error, a throw) makes the whole answer `unknown`, logged
 * once at `error`. Every surface then shows the item:
 *
 *   · the resolver answers `owner` for every job and every gap claim
 *   · `findGaps` withholds nothing and hands the invoice gap no coverage
 *   · the advisor's job answers are all `owner`, so it offers what it always
 *     did
 *
 * The send half of J-R5 (no automatic send, row deferred) is slice 5's.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockLogError = jest.fn();
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    error: (...a: unknown[]) => mockLogError(...a),
  }),
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockGetChaserSwitches = jest.fn();
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: {
    getChaserSwitches: (...a: unknown[]) => mockGetChaserSwitches(...a),
  },
}));

/* Slice 7: the facts also carry the live holds. Stubbed, so no test here reaches the network (G8). */
const mockListLiveHolds = jest.fn();
jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    listLiveHolds: (...a: unknown[]) => mockListLiveHolds(...a),
  },
}));

const mockCoverage = jest.fn();
jest.mock('@/lib/business-os/gaps/coverage', () => ({
  ...jest.requireActual('@/lib/business-os/gaps/coverage'),
  coverageByBothWithState: (...a: unknown[]) => mockCoverage(...a),
}));

/* Two stand-in gap definitions, so `findGaps` runs for real without a query:
   one an agent declares (withheld only when the agent can act), and the one
   that takes coverage as its third argument. */
const mockInvoiceCoverageSeen: Array<ReadonlyMap<string, number>> = [];
jest.mock('@/lib/business-os/gaps/definitions', () => ({
  GAP_DEFINITIONS: [
    {
      id: 'quote_awaiting_client',
      blocksOn: 'client',
      action: 'chase_quote',
      staleAfterHours: 0,
      find: async (_userId: string, _now: Date) => [
        { contactId: 'c1', name: 'Dana', since: '2026-11-01T00:00:00.000Z' },
      ],
    },
    {
      id: 'invoice_unpaid',
      blocksOn: 'client',
      action: 'chase_payment',
      staleAfterHours: 0,
      find: async (_userId: string, _now: Date, coverage: ReadonlyMap<string, number>) => {
        mockInvoiceCoverageSeen.push(coverage);
        return [{ contactId: 'c2', name: 'Noa', since: '2026-11-01T00:00:00.000Z' }];
      },
    },
  ],
}));

import { loadHandlerFacts } from '../loadHandlerFacts';
import {
  agentHandlingGap,
  jobHandlers,
  unknownHandlerFacts,
  whoHandles,
  type HandlerFacts,
} from '../whoHandles';
import { JOB_IDS } from '../jobs';
import { findGaps } from '@/lib/business-os/gaps/findGaps';
import { AUTOMATION_AGENTS } from '@/lib/business-os/automations/catalog';
import type { GapId } from '@/lib/business-os/gaps/types';

const USER = '5d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6';
const LIVE_COVERAGE = {
  coverage: {
    byGap: new Map<GapId, number>([['quote_awaiting_client', 45]]),
    byAutomation: new Map([['follow_up_stalled_deals', 45]]),
  },
  readable: true,
};

beforeEach(() => {
  mockLogError.mockReset();
  mockGetChaserSwitches.mockReset();
  mockCoverage.mockReset();
  mockListLiveHolds.mockReset();
  mockListLiveHolds.mockResolvedValue({ data: [], error: null });
  mockInvoiceCoverageSeen.length = 0;
});

describe('loadHandlerFacts', () => {
  it('reads both halves once and maps the switched-on columns to chasers', async () => {
    mockGetChaserSwitches.mockResolvedValue({
      data: { on: ['chase_quotes_enabled', 'meeting_reminder_enabled'], overdueReminderDays: [1, 3, 7] },
      error: null,
    });
    mockCoverage.mockResolvedValue(LIVE_COVERAGE);

    const facts = await loadHandlerFacts(USER);

    expect(mockGetChaserSwitches).toHaveBeenCalledTimes(1);
    expect(mockGetChaserSwitches.mock.calls[0][0]).toBe(USER);
    expect(mockCoverage).toHaveBeenCalledTimes(1);
    expect(facts.readState).toBe('ok');
    expect([...facts.chasersOn].sort()).toEqual(['chase_quotes', 'remind_about_meeting']);
    expect(facts.overdueMilestones).toEqual([1, 3, 7]);
    expect(facts.liveAgents.get('follow_up_stalled_deals')).toBe(45);
    expect(facts.claims).toEqual([]);
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it('carries the live holds (slice 7), and a hold makes its entity the owner\'s', async () => {
    mockGetChaserSwitches.mockResolvedValue({
      data: { on: ['chase_quotes_enabled'], overdueReminderDays: null },
      error: null,
    });
    mockCoverage.mockResolvedValue(LIVE_COVERAGE);
    mockListLiveHolds.mockResolvedValue({ data: [{ jobId: 'quote_follow_up', entityId: 'prop-held' }], error: null });

    const facts = await loadHandlerFacts(USER);

    expect(mockListLiveHolds).toHaveBeenCalledWith(USER);
    expect(facts.claims).toEqual([{ kind: 'hold', jobId: 'quote_follow_up', entityId: 'prop-held' }]);
    expect(whoHandles('quote_follow_up', { entityId: 'prop-held' }, facts).handler).toBe('owner');
    expect(whoHandles('quote_follow_up', { entityId: 'prop-other' }, facts).handler).toBe('chaser');
    expect(whoHandles('quote_follow_up', { claim: 'chaser', entityId: 'prop-held' }, facts).handler).toBe('owner');
  });

  it('a failed holds read leaves the list empty, not the whole answer unknown', async () => {
    mockGetChaserSwitches.mockResolvedValue({ data: { on: [], overdueReminderDays: null }, error: null });
    mockCoverage.mockResolvedValue(LIVE_COVERAGE);
    mockListLiveHolds.mockResolvedValue({ data: null, error: new Error('timeout') });

    const facts = await loadHandlerFacts(USER);

    expect(facts.readState).toBe('ok');
    expect(facts.claims).toEqual([]);
  });

  it('is unknown when the switches cannot be read, logged once', async () => {
    mockGetChaserSwitches.mockResolvedValue({ data: null, error: new Error('42703') });
    mockCoverage.mockResolvedValue(LIVE_COVERAGE);

    const facts = await loadHandlerFacts(USER);

    expect(facts.readState).toBe('unknown');
    expect(facts.chasersOn).toEqual([]);
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });

  it('is unknown when the agents cannot be read, even with the switches readable', async () => {
    mockGetChaserSwitches.mockResolvedValue({ data: { on: ['chase_invoices_enabled'], overdueReminderDays: null }, error: null });
    mockCoverage.mockResolvedValue({ coverage: { byGap: new Map(), byAutomation: new Map() }, readable: false });

    const facts = await loadHandlerFacts(USER);

    expect(facts.readState).toBe('unknown');
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });

  it('is unknown, not a crash, when a read throws', async () => {
    mockGetChaserSwitches.mockRejectedValue(new Error('socket hang up'));
    mockCoverage.mockResolvedValue(LIVE_COVERAGE);

    const facts = await loadHandlerFacts(USER);

    expect(facts.readState).toBe('unknown');
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });
});

describe('unknown facts show every item to the owner', () => {
  const unknown = unknownHandlerFacts();

  it('every job, and every gap claim, is the owner', () => {
    for (const jobId of JOB_IDS) {
      for (const claim of ['chaser', 'agent', null, undefined] as const) {
        expect(whoHandles(jobId, { claim, ageDays: 10 }, unknown).handler).toBe('owner');
      }
    }
  });

  it('no gap is withheld for an agent', () => {
    for (const agent of AUTOMATION_AGENTS) {
      if (agent.coversGap) expect(agentHandlingGap(agent.coversGap, unknown)).toBeNull();
    }
  });

  it('the advisor is given "owner" for every job, so it withdraws no send', () => {
    for (const answer of Object.values(jobHandlers(unknown))) {
      expect(answer?.handler).toBe('owner');
      expect(answer?.readState).toBe('unknown');
    }
  });

  it('findGaps withholds nothing and hands the invoice gap no coverage', async () => {
    const gaps = await findGaps(USER, { hideWhatAgentsHandle: true, handlerFacts: unknown });

    expect(gaps.map(g => g.id).sort()).toEqual(['invoice_unpaid', 'quote_awaiting_client']);
    expect(mockInvoiceCoverageSeen[0]?.size).toBe(0);
    /* The facts were handed in, so nothing was read again. */
    expect(mockGetChaserSwitches).not.toHaveBeenCalled();
  });
});

describe('the same path with readable facts (so the test above can fail)', () => {
  it('findGaps withholds the gap a live agent declares, and passes its coverage on', async () => {
    const readable: HandlerFacts = {
      readState: 'ok',
      chasersOn: [],
      overdueMilestones: null,
      liveAgents: LIVE_COVERAGE.coverage.byAutomation,
      coverageByGap: LIVE_COVERAGE.coverage.byGap,
      claims: [],
    };

    const gaps = await findGaps(USER, { hideWhatAgentsHandle: true, handlerFacts: readable });

    expect(gaps.map(g => g.id)).toEqual(['invoice_unpaid']);
    expect(mockInvoiceCoverageSeen[0]?.get('quote_awaiting_client')).toBe(45);
  });

  it('findGaps without the flag loads nothing and withholds nothing', async () => {
    const gaps = await findGaps(USER, {});

    expect(gaps.map(g => g.id).sort()).toEqual(['invoice_unpaid', 'quote_awaiting_client']);
    expect(mockGetChaserSwitches).not.toHaveBeenCalled();
    expect(mockCoverage).not.toHaveBeenCalled();
  });
});

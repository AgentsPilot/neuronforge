/**
 * A standing rule the rung refuses is not written, and the owner is told so.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (A0-R7, A0-R8; SA ruling W-Q11).
 *
 * POST `automate` wrote an `insight_automations` row and marked the insight
 * `automated`. `AutomationManager.runAutomation` then skipped that row on every
 * run, by rung: a standing rule acts with nobody watching, and the act stage is
 * paused at `act_on_approval`. The card said "I'll keep an eye on this" over a
 * row that could never run.
 *
 * Now the route asks the rung first (`standingRulesMayRun`, the check
 * `AutomationManager.standingRuleWouldRun` wraps). Refused: 409, no row, no
 * status change. The happy path is pinned with the rung mocked open, so the day
 * the rung is raised the route writes exactly as before.
 *
 * W-Q11 rides along: POST `run` on a cash card queues nothing, because the
 * advisor never chases an invoice (the enqueuer refuses), and the response is
 * not a success.
 *
 * ⚠️ No network: Supabase, the repository and the enqueue are all mocked.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockFindById = jest.fn();
const mockCreateAutomation = jest.fn();
const mockMarkAutomated = jest.fn();
const mockMarkActed = jest.fn();

jest.mock('@/lib/business-os/insight/repository/InsightRepository', () => ({
  InsightRepository: class {
    findById = (...a: unknown[]) => mockFindById(...a);
    createAutomation = (...a: unknown[]) => mockCreateAutomation(...a);
    markAutomated = (...a: unknown[]) => mockMarkAutomated(...a);
    markActed = (...a: unknown[]) => mockMarkActed(...a);
  },
}));

const mockEnqueue = jest.fn();
jest.mock('@/lib/repositories/InsightActionRepository', () => ({
  insightActionRepository: { enqueue: (...a: unknown[]) => mockEnqueue(...a) },
}));

/* The real rung by default; one test opens it to pin the unchanged write. */
const mockMayRun = jest.fn();
jest.mock('@/lib/business-os/insight/act/actionCeilings', () => {
  const actual = jest.requireActual('@/lib/business-os/insight/act/actionCeilings');
  return { ...actual, standingRulesMayRun: () => mockMayRun() };
});

import { POST } from '../route';

const INSIGHT_ID = '11111111-1111-4111-8111-111111111111';

function request(body: unknown) {
  return {
    json: async () => body,
    headers: new Headers(),
  } as unknown as Parameters<typeof POST>[0];
}

const insight = (over: Record<string, unknown> = {}) => ({
  id: INSIGHT_ID,
  user_id: 'user-1',
  detector_id: 'cash_ar_overdue',
  paired_process_id: 'chase_overdue_invoices',
  process_parameters: {},
  affected_entity_type: 'invoice',
  affected_entity_ids: ['inv-1'],
  status: 'new',
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  const actual = jest.requireActual('@/lib/business-os/insight/act/actionCeilings');
  mockMayRun.mockImplementation(() => actual.standingRulesMayRun());
  mockGetUser.mockResolvedValue({ id: 'user-1' });
  mockFindById.mockResolvedValue({ data: insight(), error: null });
  mockCreateAutomation.mockResolvedValue({ data: { id: 'auto-1' }, error: null });
  mockMarkAutomated.mockResolvedValue({ data: null, error: null });
  mockMarkActed.mockResolvedValue({ data: null, error: null });
  mockEnqueue.mockResolvedValue({ data: { id: 'q1' }, error: null });
});

describe('POST automate at the paused rung', () => {
  it('the real rung refuses a standing rule today', () => {
    const actual = jest.requireActual('@/lib/business-os/insight/act/actionCeilings');
    expect(actual.standingRulesMayRun()).toBe(false);
  });

  it('answers 409, not a success', async () => {
    const res = await POST(request({ insightId: INSIGHT_ID, action: 'automate' }));
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.success).toBe(false);
    expect(body.code).toBe('automation_paused');
    expect(body.error).toMatch(/paused/i);
  });

  it('writes no insight_automations row and leaves the insight open', async () => {
    await POST(request({ insightId: INSIGHT_ID, action: 'automate' }));

    expect(mockCreateAutomation).not.toHaveBeenCalled();
    expect(mockMarkAutomated).not.toHaveBeenCalled();
  });

  it('refuses before reading anything about the process, even for one with no process', async () => {
    mockFindById.mockResolvedValue({ data: insight({ paired_process_id: null }), error: null });

    const res = await POST(request({ insightId: INSIGHT_ID, action: 'automate' }));

    expect(res.status).toBe(409);
    expect(mockCreateAutomation).not.toHaveBeenCalled();
  });
});

describe('POST automate where the rung would run it', () => {
  it('writes the row and marks the insight, exactly as before', async () => {
    mockMayRun.mockReturnValue(true);

    const res = await POST(request({ insightId: INSIGHT_ID, action: 'automate' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockCreateAutomation).toHaveBeenCalledTimes(1);
    expect(mockMarkAutomated).toHaveBeenCalledWith(INSIGHT_ID, 'user-1');
  });
});

describe('the ordinary refusals still come first', () => {
  it('401 without a user, and nothing is read or written', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(request({ insightId: INSIGHT_ID, action: 'automate' }));

    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockCreateAutomation).not.toHaveBeenCalled();
  });

  it('400 on an invalid body, and nothing is read or written', async () => {
    const res = await POST(request({ insightId: 'not-a-uuid', action: 'automate' }));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockCreateAutomation).not.toHaveBeenCalled();
  });

  it('404 for an insight that is not this user\'s', async () => {
    mockFindById.mockResolvedValue({ data: null, error: null });

    const res = await POST(request({ insightId: INSIGHT_ID, action: 'automate' }));

    expect(res.status).toBe(404);
    expect(mockCreateAutomation).not.toHaveBeenCalled();
  });
});

describe('POST run on a cash card (SA ruling W-Q11)', () => {
  it.each(['cash_ar_overdue', 'cash_ar_aging', 'cash_booking_unpaid', 'cash_revenue_at_risk'])(
    '%s: non-success, nothing queued, the insight stays open',
    async detectorId => {
      mockFindById.mockResolvedValue({ data: insight({ detector_id: detectorId }), error: null });

      const res = await POST(request({ insightId: INSIGHT_ID, action: 'run' }));
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(mockMarkActed).not.toHaveBeenCalled();
    }
  );
});

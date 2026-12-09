/**
 * The dashboard GET leaves quiet advisor types out (learning loop Phase B,
 * slice B-5; SB-5, WR-4, W-Q8, B1-R10, B1-R12).
 *
 *   - Flag OFF: no quiet read, every call exactly as before, and the response
 *     differs only by `quiet: { enabled: false, types: [] }`.
 *   - Flag ON: one quiet read per request (state only, never the history);
 *     quiet types leave `insights` and `correlatedInsights` on the default
 *     path; My Day gets them as `excludeTypes`; the carousel asks for
 *     `limit + quiet count`; the surfaced mark covers only shown cards.
 *   - The quiet read failing: every card shown, one error line.
 *
 * The real `learnQuiet` and `withoutQuiet` run; repositories are mocked. No network.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => mockLogger };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
/* The route's own `insight_actions` read (pre-existing): answered with no rows. */
jest.mock('@/lib/supabaseServer', () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.in = async () => ({ data: [], error: null });
  return { supabaseServer: { from: () => chain } };
});

const mockFindActive = jest.fn();
const mockFindByStatus = jest.fn();
const mockMarkSurfaced = jest.fn();
const mockCorrelated = jest.fn();
jest.mock('@/lib/business-os/insight/repository/InsightRepository', () => ({
  InsightRepository: class {
    findActive = (...a: unknown[]) => mockFindActive(...a);
    findByStatus = (...a: unknown[]) => mockFindByStatus(...a);
    markManySurfaced = (...a: unknown[]) => mockMarkSurfaced(...a);
    getLatestHealthSummary = async () => ({ data: null, error: null });
    getCorrelatedInsights = (...a: unknown[]) => mockCorrelated(...a);
    getVectorMaturity = async () => ({ data: null, error: null });
    /* B-6: the hidden list's fallback titles; none needed here. */
    findTitlesByIds = async () => ({ data: [], error: null });
  },
}));

const mockMyDay = jest.fn();
jest.mock('@/lib/business-os/insight/reporting/AutonomousWorkFeed', () => ({
  AutonomousWorkFeed: class {
    getMyDayData = (...a: unknown[]) => mockMyDay(...a);
  },
}));

const mockListForUser = jest.fn();
jest.mock('@/lib/repositories/AdvisorQuietStateRepository', () => ({
  AdvisorQuietStateRepository: class {
    listForUser = (...a: unknown[]) => mockListForUser(...a);
  },
}));

const mockListSince = jest.fn();
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  OwnerReactionRepository: class {
    listSince = (...a: unknown[]) => mockListSince(...a);
  },
}));

/* Past outcomes are attached through a dynamic import; nothing to attach here. */
jest.mock('@/lib/business-os/insight/outcome/MeasurementRepository', () => ({
  MeasurementRepository: class {
    lastVerdicts = async () => new Map();
  },
}));

import { GET } from '../route';

const USER = 'user-1';
const QUIET = 'web_slow_pages';
const DAY = 86_400_000;

const card = (id: string, detector_id: string) => ({ id, detector_id, title: id });
const CARDS = [card('i1', 'crm_cold_leads'), card('i2', QUIET), card('i3', 'pricing_gap')];
const STORIES = [card('s1', 'correlated_pipeline_stall'), card('s2', 'correlated_revenue_leak')];
const MY_DAY = {
  completedWork: [],
  pendingInsights: [],
  stats: { totalActionsToday: 0, totalValueImpact: 0, pendingInsightCount: 0, criticalInsightCount: 0 },
};

function request(query: string) {
  return {
    nextUrl: new URL(`http://localhost/api/business-os/insights${query}`),
    headers: new Headers(),
  } as unknown as Parameters<typeof GET>[0];
}
const get = async (query = '') => (await GET(request(query))).json();

const ORIGINAL_FLAG = process.env.ADVISOR_QUIETING_ENABLED;
afterAll(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.ADVISOR_QUIETING_ENABLED;
  else process.env.ADVISOR_QUIETING_ENABLED = ORIGINAL_FLAG;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ id: USER });
  mockFindActive.mockResolvedValue({ data: CARDS, error: null });
  mockFindByStatus.mockResolvedValue({ data: CARDS, error: null });
  mockMarkSurfaced.mockResolvedValue({ error: null });
  mockCorrelated.mockResolvedValue({ data: STORIES, error: null });
  mockMyDay.mockResolvedValue(MY_DAY);
  mockListForUser.mockResolvedValue({
    data: [
      { recommendation_type: QUIET, state: 'quiet_unanswered', hidden_until: new Date(Date.now() + 20 * DAY).toISOString(), run_from: new Date().toISOString(), insight_id: 'i2', updated_at: new Date().toISOString() },
      { recommendation_type: 'correlated_revenue_leak', state: 'quiet_not_relevant', hidden_until: null, run_from: new Date().toISOString(), insight_id: 's2', updated_at: new Date().toISOString() },
      /* A Not now whose 30 days ran out is not quiet any more. */
      { recommendation_type: 'pricing_gap', state: 'quiet_not_now', hidden_until: new Date(Date.now() - DAY).toISOString(), run_from: new Date().toISOString(), insight_id: 'i3', updated_at: new Date().toISOString() },
    ],
    error: null,
  });
});

describe('flag off: nothing changes', () => {
  beforeEach(() => {
    delete process.env.ADVISOR_QUIETING_ENABLED;
  });

  it('no quiet read; every card shown; the calls are exactly as before; quiet is off', async () => {
    const body = await get();

    expect(mockListForUser).not.toHaveBeenCalled();
    expect(mockListSince).not.toHaveBeenCalled();
    expect(mockFindActive).toHaveBeenCalledWith(USER, 10);
    expect(mockMyDay).toHaveBeenCalledTimes(1);
    expect(mockMyDay.mock.calls[0]).toEqual([USER]);
    expect(body.data.insights.map((c: { id: string }) => c.id)).toEqual(['i1', 'i2', 'i3']);
    expect(body.data.correlatedInsights.map((c: { id: string }) => c.id)).toEqual(['s1', 's2']);
    expect(mockMarkSurfaced.mock.calls[0][0]).toEqual(CARDS);
    expect(body.data.quiet).toEqual({ enabled: false, types: [] });
  });

  it('the response keys are the ones it always had, plus quiet', async () => {
    const body = await get();
    expect(Object.keys(body.data).sort()).toEqual(
      ['autonomousWork', 'correlatedInsights', 'healthSummary', 'insights', 'quiet', 'stats', 'vectorMaturity'].sort()
    );
  });
});

describe('flag on', () => {
  beforeEach(() => {
    process.env.ADVISOR_QUIETING_ENABLED = 'true';
  });

  it('reads the quiet state once, as this user, and never the history', async () => {
    await get();
    expect(mockListForUser).toHaveBeenCalledTimes(1);
    expect(mockListForUser).toHaveBeenCalledWith(USER);
    expect(mockListSince).not.toHaveBeenCalled();
  });

  it('leaves the quiet type out of the carousel and a quiet story out of the stories', async () => {
    const body = await get();
    expect(body.data.insights.map((c: { id: string }) => c.id)).toEqual(['i1', 'i3']);
    expect(body.data.correlatedInsights.map((c: { id: string }) => c.id)).toEqual(['s1']);
  });

  it('a hidden card is not marked surfaced: it was not shown', async () => {
    await get();
    expect(mockMarkSurfaced.mock.calls[0][0].map((c: { id: string }) => c.id)).toEqual(['i1', 'i3']);
  });

  it('over-fetches by the quiet count so the carousel keeps its size (W-Q8)', async () => {
    await get();
    expect(mockFindActive).toHaveBeenCalledWith(USER, 12);
  });

  it('caps the over-fetch at 50', async () => {
    await get('?limit=50');
    expect(mockFindActive).toHaveBeenCalledWith(USER, 50);
  });

  it('My Day is handed the quiet types and reads none itself (WR-4)', async () => {
    await get();
    const [userId, options] = mockMyDay.mock.calls[0];
    expect(userId).toBe(USER);
    expect([...options.excludeTypes].sort()).toEqual(['correlated_revenue_leak', QUIET].sort());
  });

  it('reports the quiet types; a lapsed Not now is not one of them', async () => {
    const body = await get();
    expect(body.data.quiet.enabled).toBe(true);
    expect(body.data.quiet.types.map((q: { recommendationType: string }) => q.recommendationType).sort()).toEqual(
      ['correlated_revenue_leak', QUIET].sort()
    );
  });

  it('?status= lists are not filtered (default path only)', async () => {
    const body = await get('?status=dismissed');
    expect(body.data.insights.map((c: { id: string }) => c.id)).toEqual(['i1', 'i2', 'i3']);
    expect(body.data.correlatedInsights.map((c: { id: string }) => c.id)).toEqual(['s1', 's2']);
  });

  it('with nothing quiet the fetch is exactly the requested limit', async () => {
    mockListForUser.mockResolvedValue({ data: [], error: null });
    await get();
    expect(mockFindActive).toHaveBeenCalledWith(USER, 10);
  });

  it('the quiet read failing: every card shown, one error line, no types (fails open)', async () => {
    mockListForUser.mockResolvedValue({ data: null, error: new Error('db down') });
    const body = await get();

    expect(body.success).toBe(true);
    expect(body.data.insights.map((c: { id: string }) => c.id)).toEqual(['i1', 'i2', 'i3']);
    expect(body.data.correlatedInsights.map((c: { id: string }) => c.id)).toEqual(['s1', 's2']);
    expect(body.data.quiet).toEqual({ enabled: true, types: [] });
    expect(mockFindActive).toHaveBeenCalledWith(USER, 10);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});

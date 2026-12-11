/**
 * The GET's `quiet.types` carry the hidden list's fallback label (learning
 * loop Phase B, slice B-6; SA condition 1, WR-12, W-Q7, tenant-isolation-guard).
 *
 *   - Flag on, something quiet: ONE batched, user-scoped title read for the
 *     state rows' insight ids; each type carries `fallbackTitle`.
 *   - An id that is not hers comes back with no title (the read is hers only).
 *   - The title read failing: the list still comes, `fallbackTitle: null`, one
 *     error line, and the carousel is filtered exactly as before.
 *   - W-Q7: a type with no static label and no title logs one `warn`; a type
 *     with a static label does not.
 *   - Flag off, or nothing quiet: no title read at all.
 *
 * The real `learnQuiet` runs; repositories are mocked. No network.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => mockLogger };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
jest.mock('@/lib/supabaseServer', () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.in = async () => ({ data: [], error: null });
  return { supabaseServer: { from: () => chain } };
});

const mockFindActive = jest.fn();
const mockFindTitles = jest.fn();
jest.mock('@/lib/business-os/insight/repository/InsightRepository', () => ({
  InsightRepository: class {
    findActive = (...a: unknown[]) => mockFindActive(...a);
    findByStatus = async () => ({ data: [], error: null });
    findTitlesByIds = (...a: unknown[]) => mockFindTitles(...a);
    markManySurfaced = async () => ({ error: null });
    getLatestHealthSummary = async () => ({ data: null, error: null });
    getCorrelatedInsights = async () => ({ data: [], error: null });
    getVectorMaturity = async () => ({ data: null, error: null });
  },
}));

jest.mock('@/lib/business-os/insight/reporting/AutonomousWorkFeed', () => ({
  AutonomousWorkFeed: class {
    getMyDayData = async () => ({
      completedWork: [],
      pendingInsights: [],
      stats: { totalActionsToday: 0, totalValueImpact: 0, pendingInsightCount: 0, criticalInsightCount: 0 },
    });
  },
}));

const mockListForUser = jest.fn();
jest.mock('@/lib/repositories/AdvisorQuietStateRepository', () => ({
  AdvisorQuietStateRepository: class {
    listForUser = (...a: unknown[]) => mockListForUser(...a);
  },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  OwnerReactionRepository: class {
    listSince = async () => ({ data: [], error: null });
  },
}));
jest.mock('@/lib/business-os/insight/outcome/MeasurementRepository', () => ({
  MeasurementRepository: class {
    lastVerdicts = async () => new Map();
  },
}));

import { GET } from '../route';

const USER = 'user-1';
const DAY = 86_400_000;
/** Has a static label (`insight.detector.crm_cold_leads`). */
const STATIC = 'crm_cold_leads';
/** A story type (it has a static label since the WR-12 copy round; the title read still runs for it). */
const STORY = 'correlated_pipeline_stall';
/**
 * Has none: every detector and story has a static label now (WR-12), so the
 * W-Q7 path is reached only by a type the dictionaries do not know yet, such
 * as a detector added after this copy round.
 */
const BARE = 'some_future_detector';

const quietRow = (type: string, insight_id: string | null, state = 'quiet_not_relevant') => ({
  recommendation_type: type,
  state,
  hidden_until: state === 'quiet_not_relevant' ? null : new Date(Date.now() + 10 * DAY).toISOString(),
  run_from: new Date().toISOString(),
  insight_id,
  updated_at: new Date().toISOString(),
});

function request(query = '') {
  return {
    nextUrl: new URL(`http://localhost/api/business-os/insights${query}`),
    headers: new Headers(),
  } as unknown as Parameters<typeof GET>[0];
}
const get = async () => (await GET(request())).json();

type ListedType = { recommendationType: string; fallbackTitle: string | null; state: string; hiddenUntil: string | null };
const byType = (types: ListedType[]) => Object.fromEntries(types.map((q) => [q.recommendationType, q]));

const ORIGINAL_FLAG = process.env.ADVISOR_QUIETING_ENABLED;
afterAll(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.ADVISOR_QUIETING_ENABLED;
  else process.env.ADVISOR_QUIETING_ENABLED = ORIGINAL_FLAG;
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ADVISOR_QUIETING_ENABLED = 'true';
  mockGetUser.mockResolvedValue({ id: USER });
  mockFindActive.mockResolvedValue({
    data: [{ id: 'c1', detector_id: 'sales_stalled', title: 'c1' }, { id: 'c2', detector_id: STORY, title: 'c2' }],
    error: null,
  });
  mockListForUser.mockResolvedValue({
    data: [quietRow(STATIC, 'i-static'), quietRow(STORY, 'i-story', 'quiet_not_now'), quietRow(BARE, null)],
    error: null,
  });
  mockFindTitles.mockResolvedValue({
    data: [{ id: 'i-static', title: 'Leads gone cold' }, { id: 'i-story', title: 'Deals are stuck' }],
    error: null,
  });
});

describe('fallback titles (flag on)', () => {
  it('one batched read, as this user, for the state rows\' insight ids only', async () => {
    await get();
    expect(mockFindTitles).toHaveBeenCalledTimes(1);
    const [userId, ids] = mockFindTitles.mock.calls[0];
    expect(userId).toBe(USER);
    expect([...ids].sort()).toEqual(['i-static', 'i-story']);
  });

  it('each quiet type carries its fallbackTitle; the reason fields are unchanged', async () => {
    const body = await get();
    const types = byType(body.data.quiet.types);
    expect(types[STATIC].fallbackTitle).toBe('Leads gone cold');
    expect(types[STORY].fallbackTitle).toBe('Deals are stuck');
    expect(types[STORY].state).toBe('quiet_not_now');
    expect(types[STORY].hiddenUntil).not.toBeNull();
    expect(types[BARE].fallbackTitle).toBeNull();
  });

  it("an id that is not hers comes back untitled (the read is hers only)", async () => {
    mockFindTitles.mockResolvedValue({ data: [{ id: 'i-static', title: 'Leads gone cold' }], error: null });
    const body = await get();
    expect(byType(body.data.quiet.types)[STORY].fallbackTitle).toBeNull();
  });

  it('W-Q7: one warn for the type with no static label and no title; none for a labelled type', async () => {
    await get();
    const warned = mockLogger.warn.mock.calls.map((c) => (c[0] as { recommendationType?: string }).recommendationType);
    expect(warned).toEqual([BARE]);
  });

  it('the title read failing: the list still comes, titles null, one error line, cards filtered as before', async () => {
    mockFindTitles.mockResolvedValue({ data: null, error: new Error('db down') });
    const body = await get();
    expect(body.success).toBe(true);
    expect(body.data.quiet.types).toHaveLength(3);
    expect(body.data.quiet.types.every((q: ListedType) => q.fallbackTitle === null)).toBe(true);
    expect(body.data.insights.map((c: { id: string }) => c.id)).toEqual(['c1']);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('the title read throwing is caught the same way', async () => {
    mockFindTitles.mockRejectedValue(new Error('socket hang up'));
    const body = await get();
    expect(body.success).toBe(true);
    expect(body.data.quiet.types).toHaveLength(3);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('nothing quiet: no title read', async () => {
    mockListForUser.mockResolvedValue({ data: [], error: null });
    const body = await get();
    expect(mockFindTitles).not.toHaveBeenCalled();
    expect(body.data.quiet).toEqual({ enabled: true, types: [] });
  });
});

describe('flag off', () => {
  it('no quiet read and no title read', async () => {
    delete process.env.ADVISOR_QUIETING_ENABLED;
    const body = await get();
    expect(mockListForUser).not.toHaveBeenCalled();
    expect(mockFindTitles).not.toHaveBeenCalled();
    expect(body.data.quiet).toEqual({ enabled: false, types: [] });
  });
});

/**
 * The press-time quiet spell and the owner's answer (learning loop Phase B,
 * slice B-5; workplan §2.2, SB-2, B1-R2 to B1-R6, B1-R10, OB-1 to OB-3, WR-2).
 *
 *   - Flag OFF: a Dismiss / Not now reads and writes no quiet state and answers
 *     exactly as before; `quiet_answer` is 409 `quieting_off` with no write.
 *   - The press that brings the run to 3 starts the spell with `run_from` =
 *     the triggering press's database time (`runEndsAt`, WR-2), answers
 *     `askQuiet`, and audits once.
 *   - No spell for a run of 2, a run reset by an approval, a type already
 *     quiet, a press that did not save, or an unreadable quiet state (fails
 *     open, one error line).
 *   - The answer: both answers, 409 with no open question, 404 and no write for
 *     another owner's insight id (the type always comes from HER row).
 *   - A press whose status write failed answers 500, flag on or off (SA B-5
 *     ruling 1), with `details` only in development.
 *
 * The real `learnQuiet` runs; only the repositories are mocked. No network.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => mockLogger };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockFindById = jest.fn();
const mockDismiss = jest.fn();
const mockSnooze = jest.fn();
jest.mock('@/lib/business-os/insight/repository/InsightRepository', () => ({
  InsightRepository: class {
    findById = (...a: unknown[]) => mockFindById(...a);
    dismiss = (...a: unknown[]) => mockDismiss(...a);
    snooze = (...a: unknown[]) => mockSnooze(...a);
  },
}));

const mockListForUser = jest.fn();
const mockStartSpell = jest.fn();
const mockAnswer = jest.fn();
jest.mock('@/lib/repositories/AdvisorQuietStateRepository', () => ({
  AdvisorQuietStateRepository: class {
    listForUser = (...a: unknown[]) => mockListForUser(...a);
    startSpell = (...a: unknown[]) => mockStartSpell(...a);
    answer = (...a: unknown[]) => mockAnswer(...a);
  },
}));

const mockListSince = jest.fn();
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  OwnerReactionRepository: class {
    listSince = (...a: unknown[]) => mockListSince(...a);
  },
}));
jest.mock('@/lib/business-os/insight/outcome/MeasurementRepository', () => ({
  MeasurementRepository: class {},
}));

const mockAuditLog = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: (...a: unknown[]) => mockAuditLog(...a) }) },
}));

import { POST } from '../route';

const USER = 'user-1';
const INSIGHT_ID = '22222222-2222-4222-8222-222222222222';
const TYPE = 'web_slow_pages';
const DAY = 86_400_000;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** An advisor row as the card writes it: action only, newest first in the list. */
const advisorRow = (action: string, created_at: string, over: Record<string, unknown> = {}) => ({
  detector_id: TYPE,
  action,
  created_at,
  ...over,
});

function request(body: unknown) {
  return { json: async () => body, headers: new Headers() } as unknown as Parameters<typeof POST>[0];
}
const dismiss = () => POST(request({ insightId: INSIGHT_ID, action: 'dismiss' }));
const snooze = () =>
  POST(request({ insightId: INSIGHT_ID, action: 'snooze', snoozeUntil: new Date(Date.now() + 7 * DAY).toISOString() }));
const answer = (quietAnswer?: unknown, extra: Record<string, unknown> = {}) =>
  POST(request({ insightId: INSIGHT_ID, action: 'quiet_answer', ...(quietAnswer === undefined ? {} : { quietAnswer }), ...extra }));

/** Let the non-blocking audit promise settle. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

const ORIGINAL_FLAG = process.env.ADVISOR_QUIETING_ENABLED;
afterAll(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.ADVISOR_QUIETING_ENABLED;
  else process.env.ADVISOR_QUIETING_ENABLED = ORIGINAL_FLAG;
});

const THIRD = ago(1);
const THREE_IN_A_ROW = [advisorRow('dismissed', THIRD), advisorRow('snoozed', ago(60)), advisorRow('dismissed', ago(120))];

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ADVISOR_QUIETING_ENABLED = 'true';
  mockGetUser.mockResolvedValue({ id: USER });
  mockFindById.mockResolvedValue({ data: { id: INSIGHT_ID, user_id: USER, detector_id: TYPE, status: 'viewed' }, error: null });
  mockDismiss.mockResolvedValue({ data: { id: INSIGHT_ID }, error: null });
  mockSnooze.mockResolvedValue({ data: { id: INSIGHT_ID }, error: null });
  mockListForUser.mockResolvedValue({ data: [], error: null });
  mockListSince.mockResolvedValue({ data: THREE_IN_A_ROW, error: null });
  mockStartSpell.mockResolvedValue({ data: { started: true }, error: null });
  mockAnswer.mockResolvedValue({ data: { answered: true }, error: null });
  mockAuditLog.mockResolvedValue(undefined);
});

describe('flag off: nothing changes and nothing is written', () => {
  beforeEach(() => {
    delete process.env.ADVISOR_QUIETING_ENABLED;
  });

  it('a third dismiss reads and writes no quiet state and answers exactly as before', async () => {
    const res = await dismiss();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { status: 'dismissed' } });
    expect(mockListForUser).not.toHaveBeenCalled();
    expect(mockListSince).not.toHaveBeenCalled();
    expect(mockStartSpell).not.toHaveBeenCalled();
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('a third Not now likewise', async () => {
    const res = await snooze();
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Object.keys(body.data).sort()).toEqual(['status', 'until']);
    expect(mockListSince).not.toHaveBeenCalled();
    expect(mockStartSpell).not.toHaveBeenCalled();
  });

  it('an answer is refused 409 quieting_off, after the ownership read, with no write', async () => {
    const res = await answer('not_relevant');
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('quieting_off');
    expect(mockFindById).toHaveBeenCalledWith(INSIGHT_ID, USER);
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('"false" is off too', async () => {
    process.env.ADVISOR_QUIETING_ENABLED = 'false';
    await dismiss();
    expect(mockStartSpell).not.toHaveBeenCalled();
  });
});

describe('the press that brings the run to 3 starts the spell', () => {
  it('dismiss: startSpell with run_from = the triggering press database time (WR-2), askQuiet, one audit', async () => {
    const res = await dismiss();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toEqual({ status: 'dismissed', askQuiet: true, recommendationType: TYPE });
    expect(mockStartSpell).toHaveBeenCalledTimes(1);
    const [userId, type, insightId, runEndsAt, now] = mockStartSpell.mock.calls[0];
    expect([userId, type, insightId, runEndsAt]).toEqual([USER, TYPE, INSIGHT_ID, THIRD]);
    expect(now).toBeInstanceOf(Date);

    await flush();
    expect(mockAuditLog).toHaveBeenCalledTimes(1);
    expect(mockAuditLog.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        action: 'BOS_ADVISOR_QUIET_STARTED',
        entityId: INSIGHT_ID,
        userId: USER,
        details: { recommendationType: TYPE, insightId: INSIGHT_ID },
      })
    );
  });

  it('snooze (Not now) counts the same way', async () => {
    const body = await (await snooze()).json();
    expect(body.data.askQuiet).toBe(true);
    expect(body.data.status).toBe('snoozed');
    expect(mockStartSpell).toHaveBeenCalledTimes(1);
  });

  it('the run is read with the history once per press (W-Q9), for the pressed type, as this user', async () => {
    await dismiss();
    expect(mockListSince).toHaveBeenCalledTimes(1);
    expect(mockListSince.mock.calls[0][0]).toBe(USER);
    expect(mockListForUser).toHaveBeenCalledTimes(1);
    expect(mockListForUser).toHaveBeenCalledWith(USER);
  });

  it('a failing audit never fails the press', async () => {
    mockAuditLog.mockRejectedValue(new Error('audit down'));
    const res = await dismiss();
    expect(res.status).toBe(200);
    await flush();
    expect(mockLogger.error).toHaveBeenCalledWith(expect.objectContaining({ action: 'BOS_ADVISOR_QUIET_STARTED' }), 'Audit failed (non-blocking)');
  });
});

describe('no spell', () => {
  it.each([
    ['a shape Show again refuses', 'Web-Slow Pages'],
    ['a type longer than Show again accepts', 'a'.repeat(201)],
  ])('%s (SA CR-B6-2): the press stands, nothing is read or written, one warn', async (_label, detector_id) => {
    mockFindById.mockResolvedValue({ data: { id: INSIGHT_ID, user_id: USER, detector_id, status: 'viewed' }, error: null });
    mockListSince.mockResolvedValue({ data: THREE_IN_A_ROW.map((r) => ({ ...r, detector_id })), error: null });

    const res = await dismiss();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ status: 'dismissed' });
    expect(mockListForUser).not.toHaveBeenCalled();
    expect(mockStartSpell).not.toHaveBeenCalled();
    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('a run of 2', async () => {
    mockListSince.mockResolvedValue({ data: THREE_IN_A_ROW.slice(0, 2), error: null });
    const body = await (await dismiss()).json();
    expect(body.data).toEqual({ status: 'dismissed' });
    expect(mockStartSpell).not.toHaveBeenCalled();
  });

  it('an approval between the second and third press resets the run (B1-R3)', async () => {
    mockListSince.mockResolvedValue({
      data: [advisorRow('dismissed', ago(1)), advisorRow('acted', ago(30)), advisorRow('dismissed', ago(60)), advisorRow('dismissed', ago(90))],
      error: null,
    });
    const body = await (await dismiss()).json();
    expect(body.data.askQuiet).toBeUndefined();
    expect(mockStartSpell).not.toHaveBeenCalled();
  });

  it('exposures between presses neither count nor break the run', async () => {
    mockListSince.mockResolvedValue({
      data: [advisorRow('dismissed', ago(1)), advisorRow('viewed', ago(10)), advisorRow('dismissed', ago(60)), advisorRow('viewed', ago(70)), advisorRow('dismissed', ago(120))],
      error: null,
    });
    const body = await (await dismiss()).json();
    expect(body.data.askQuiet).toBe(true);
  });

  it('the type is already quiet: no second spell and no second question', async () => {
    mockListForUser.mockResolvedValue({
      data: [{ recommendation_type: TYPE, state: 'quiet_not_now', hidden_until: new Date(Date.now() + 10 * DAY).toISOString(), run_from: ago(500), insight_id: INSIGHT_ID, updated_at: ago(500) }],
      error: null,
    });
    const body = await (await dismiss()).json();
    expect(body.data.askQuiet).toBeUndefined();
    expect(mockStartSpell).not.toHaveBeenCalled();
  });

  it('the repository refuses (a racing press already started it): no question, no audit', async () => {
    mockStartSpell.mockResolvedValue({ data: { started: false }, error: null });
    const body = await (await dismiss()).json();
    expect(body.data.askQuiet).toBeUndefined();
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('the quiet state is unreadable: the press succeeds, no question, one error line (fails open)', async () => {
    mockListForUser.mockResolvedValue({ data: null, error: new Error('db down') });
    const res = await dismiss();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toEqual({ status: 'dismissed' });
    expect(mockStartSpell).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('the history is unreadable: no spell, the press succeeds', async () => {
    mockListSince.mockResolvedValue({ data: null, error: new Error('db down') });
    const body = await (await dismiss()).json();
    expect(body.success).toBe(true);
    expect(mockStartSpell).not.toHaveBeenCalled();
  });

  it('the press itself did not save: no quiet read at all, and the press answers 500 (see "a press that did not save")', async () => {
    mockDismiss.mockResolvedValue({ data: null, error: new Error('update failed') });
    const res = await dismiss();
    expect(res.status).toBe(500);
    expect(mockListSince).not.toHaveBeenCalled();
    expect(mockStartSpell).not.toHaveBeenCalled();
  });

  it('the spell write fails: the press succeeds with no question', async () => {
    mockStartSpell.mockResolvedValue({ data: null, error: new Error('insert failed') });
    const res = await dismiss();
    expect(res.status).toBe(200);
    expect((await res.json()).data.askQuiet).toBeUndefined();
  });

  it('three Needs-you or held rows of the same type count for nothing (OB-1)', async () => {
    mockListSince.mockResolvedValue({
      data: [
        advisorRow('dismissed', ago(1)),
        { detector_id: null, recommendation_type: TYPE, gap_id: 'client_reply_waiting', reaction: 'dismissed', sub_reason: 'snoozed', action: null, created_at: ago(10), surface: 'needs_you' },
        { detector_id: null, recommendation_type: TYPE, gap_id: 'held_for_approval', job_id: 'invoice_chase', reaction: 'dismissed', action: null, created_at: ago(20), surface: 'needs_you' },
        { detector_id: null, recommendation_type: TYPE, gap_id: 'held_for_approval', job_id: 'invoice_chase', reaction: 'dismissed', action: null, created_at: ago(30), surface: 'needs_you' },
      ],
      error: null,
    });
    const body = await (await dismiss()).json();
    expect(body.data.askQuiet).toBeUndefined();
    expect(mockStartSpell).not.toHaveBeenCalled();
  });
});

/*
 * SA B-5 ruling 1, Phase B finalize: a Dismiss / Not now / Got it whose status
 * write failed answered 200, so the card left and the next load brought it
 * back. Now 500, flag on or off, one error line, `details` only in development.
 * ("Got it" posts `dismiss`, so the dismiss cases cover it.)
 */
describe('a press that did not save', () => {
  const failWrites = () => {
    mockDismiss.mockResolvedValue({ data: null, error: new Error('connection reset by peer at 10.0.0.1') });
    mockSnooze.mockResolvedValue({ data: null, error: new Error('connection reset by peer at 10.0.0.1') });
  };

  for (const flag of ['true', undefined] as const) {
    const label = flag ? 'flag on' : 'flag off';

    it(`${label}: Dismiss (and Got it) answers 500 with no details, logs once, reads and writes no quiet state`, async () => {
      if (flag) process.env.ADVISOR_QUIETING_ENABLED = flag;
      else delete process.env.ADVISOR_QUIETING_ENABLED;
      failWrites();

      const res = await dismiss();
      const body = await res.json();

      expect(res.status).toBe(500);
      expect(body.success).toBe(false);
      expect(typeof body.error).toBe('string');
      expect(body.details).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('10.0.0.1');
      expect(body.data).toBeUndefined();
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
      expect(mockLogger.info).not.toHaveBeenCalledWith(expect.anything(), 'Insight dismissed');
      expect(mockListForUser).not.toHaveBeenCalled();
      expect(mockListSince).not.toHaveBeenCalled();
      expect(mockStartSpell).not.toHaveBeenCalled();
      await flush();
      expect(mockAuditLog).not.toHaveBeenCalled();
    });

    it(`${label}: Not now answers 500 with no details, logs once, no quiet read`, async () => {
      if (flag) process.env.ADVISOR_QUIETING_ENABLED = flag;
      else delete process.env.ADVISOR_QUIETING_ENABLED;
      failWrites();

      const res = await snooze();
      const body = await res.json();

      expect(res.status).toBe(500);
      expect(body.success).toBe(false);
      expect(body.details).toBeUndefined();
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
      expect(mockListSince).not.toHaveBeenCalled();
      expect(mockStartSpell).not.toHaveBeenCalled();
    });
  }

  it('in development the 500 carries the write error as details', async () => {
    /* `NODE_ENV` is typed read-only; the cast is only to set it for this case. */
    const env = process.env as Record<string, string | undefined>;
    const original = env.NODE_ENV;
    env.NODE_ENV = 'development';
    try {
      failWrites();
      const dismissed = await (await dismiss()).json();
      const snoozed = await (await snooze()).json();
      expect(dismissed.details).toContain('connection reset by peer');
      expect(snoozed.details).toContain('connection reset by peer');
    } finally {
      env.NODE_ENV = original;
    }
  });

  it('a press that saved still answers 200 as before', async () => {
    delete process.env.ADVISOR_QUIETING_ENABLED;
    expect((await dismiss()).status).toBe(200);
    expect((await snooze()).status).toBe(200);
  });
});

describe('the answer', () => {
  it('Not relevant: saved for the type of HER insight, { state } only, one audit', async () => {
    const res = await answer('not_relevant', { recommendationType: 'someone_elses_type' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { state: 'quiet_not_relevant' } });
    expect(mockAnswer).toHaveBeenCalledTimes(1);
    const [userId, type, choice, now] = mockAnswer.mock.calls[0];
    expect([userId, type, choice]).toEqual([USER, TYPE, 'not_relevant']);
    expect(now).toBeInstanceOf(Date);
    await flush();
    expect(mockAuditLog).toHaveBeenCalledTimes(1);
    expect(mockAuditLog.mock.calls[0][0]).toEqual(
      expect.objectContaining({ action: 'BOS_ADVISOR_QUIET_ANSWERED', details: { recommendationType: TYPE, answer: 'not_relevant', insightId: INSIGHT_ID } })
    );
  });

  it('Not now: { state: quiet_not_now }, no hiddenUntil', async () => {
    const body = await (await answer('not_now')).json();
    expect(body).toEqual({ success: true, data: { state: 'quiet_not_now' } });
  });

  it('no open question: 409 no_open_question, no audit', async () => {
    mockAnswer.mockResolvedValue({ data: { answered: false }, error: null });
    const res = await answer('not_now');
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('no_open_question');
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('another owner\'s insight id: 404 and nothing written (tenant isolation)', async () => {
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
    const res = await answer('not_relevant');
    expect(res.status).toBe(404);
    expect(mockFindById).toHaveBeenCalledWith(INSIGHT_ID, USER);
    expect(mockAnswer).not.toHaveBeenCalled();
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('the write fails: 500, reported, nothing audited', async () => {
    mockAnswer.mockResolvedValue({ data: null, error: new Error('update failed') });
    const res = await answer('not_now');
    expect(res.status).toBe(500);
    expect((await res.json()).success).toBe(false);
    await flush();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('401 without a user, before any read', async () => {
    mockGetUser.mockResolvedValue(null);
    const res = await answer('not_now');
    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('400 with no answer, or a third answer (only two exist, OB-3)', async () => {
    for (const bad of [undefined, 'keep_showing', '']) {
      const res = await answer(bad);
      expect(res.status).toBe(400);
    }
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('400 for a malformed insight id', async () => {
    const res = await POST(request({ insightId: 'not-a-uuid', action: 'quiet_answer', quietAnswer: 'not_now' }));
    expect(res.status).toBe(400);
    expect(mockAnswer).not.toHaveBeenCalled();
  });
});

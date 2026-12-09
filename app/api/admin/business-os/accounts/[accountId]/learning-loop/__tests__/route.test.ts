/**
 * GET /api/admin/business-os/accounts/[accountId]/learning-loop
 * (learning loop Phase B, slice B-1: B2-R1, B2-R2, B2-R5, B2-R10 to B2-R13).
 *
 * Every repository is mocked, so no test reaches the network (G8). The mocked
 * repositories expose ONLY their read methods: a write method called by the
 * route would throw and turn the answer into a 500.
 */

import { NextRequest } from 'next/server';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockIsAdmin = jest.fn();
jest.mock('@/lib/services/AdminAccessService', () => ({
  AdminAccessService: { getInstance: () => ({ isAdmin: (...args: unknown[]) => mockIsAdmin(...args) }) },
}));

jest.mock('@/lib/services/AuditTrailService', () => jest.requireActual('@/tests/helpers/silentAuditTrail'));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {
      info: (...a: unknown[]) => mockLog.info(...a),
      warn: (...a: unknown[]) => mockLog.warn(...a),
      error: (...a: unknown[]) => mockLog.error(...a),
      debug: (...a: unknown[]) => mockLog.debug(...a),
    };
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

const mockIsTenant = jest.fn();
jest.mock('@/lib/business-os/entitlements/adminOps', () => ({
  isBusinessOsTenant: (...args: unknown[]) => mockIsTenant(...args),
}));

/* The gate's intervals, stubbed so no sender module loads. */
const mockMeasuredInterval = jest.fn();
jest.mock('@/lib/business-os/jobs/minInterval', () => ({
  measuredIntervalFor: (...a: unknown[]) => mockMeasuredInterval(...a),
}));
jest.mock('@/lib/business-os/jobs/holdChecks', () => ({ HOLD_DAYS: 3 }));

jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({ businessProfileRepository: {} }));
jest.mock('@/lib/repositories/OnboardingConversationRepository', () => ({ onboardingConversationRepository: {} }));
jest.mock('@/lib/repositories/BusinessOsAccountPlanRepository', () => ({ businessOsAccountPlanRepository: {} }));

const mockListReactions = jest.fn();
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { listAdminReactionsForAccount: (...a: unknown[]) => mockListReactions(...a) },
}));
const mockListDecisions = jest.fn();
const mockListEarlier = jest.fn();
jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    listAdminDecisionsForAccount: (...a: unknown[]) => mockListDecisions(...a),
    listAdminEarlierMessagesForEntities: (...a: unknown[]) => mockListEarlier(...a),
  },
}));
const mockListActivities = jest.fn();
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { listAdminEnquiryActivitiesForAccount: (...a: unknown[]) => mockListActivities(...a) },
}));
const mockListTagged = jest.fn();
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: { listAdminContactIdsWithTag: (...a: unknown[]) => mockListTagged(...a) },
}));
const mockListNotSent = jest.fn();
jest.mock('@/lib/repositories/AuditTrailRepository', () => ({
  auditTrailRepository: { listAdminLeadAlertNotSentForAccount: (...a: unknown[]) => mockListNotSent(...a) },
}));
const mockCutoff = jest.fn();
jest.mock('@/lib/repositories/ArchiveRepository', () => ({
  archiveRepository: { getLatestCutoff: (...a: unknown[]) => mockCutoff(...a) },
}));

import { GET } from '../route';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'ops@example.com' };
const OWNER = { id: '2f734ed5-3681-4049-880d-3de7b096bea3', email: 'owner@example.com' };
const ACCOUNT = '99999999-9999-4999-8999-999999999999';
const PLATFORM = '00000000-0000-0000-0000-000000000000';

/* Wednesday 2026-12-23 12:00 UTC: the last complete week is 2026-12-14 to 2026-12-20. */
const NOW = new Date('2026-12-23T12:00:00.000Z');
const IN_LAST_WEEK = '2026-12-15T10:00:00.000Z';

const call = (accountId: string, query = '') =>
  GET(new NextRequest(`http://localhost/api/admin/business-os/accounts/${accountId}/learning-loop${query}`), {
    params: { accountId },
  });

const asAdmin = () => {
  mockGetUser.mockResolvedValue(ADMIN);
  mockIsAdmin.mockResolvedValue(true);
};

const READS = [mockListReactions, mockListDecisions, mockListEarlier, mockListActivities, mockListTagged, mockListNotSent, mockCutoff];

const noReads = () => {
  expect(mockIsTenant).not.toHaveBeenCalled();
  for (const read of READS) expect(read).not.toHaveBeenCalled();
};

function allReadsOk() {
  mockIsTenant.mockResolvedValue(true);
  mockMeasuredInterval.mockImplementation(async (jobId: string) =>
    jobId === 'invoice_chase'
      ? { kind: 'hours', hours: 40 }
      : jobId === 'booking_reminder'
        ? { kind: 'once_per_entity' }
        : { kind: 'excluded' }
  );
  mockListReactions.mockResolvedValue({
    data: [
      {
        id: 'r1', created_at: IN_LAST_WEEK, reaction: 'approved', action: null, sub_reason: null,
        recommendation_type: 'invoice_chase:chaser:overdue', detector_id: null, insight_id: null,
        gap_id: 'held_for_approval', job_id: 'invoice_chase', draft_outcome: null, exposure_day: null, surface: 'needs_you',
      },
    ],
    error: null,
  });
  mockListDecisions.mockResolvedValue({
    data: [
      { id: 'd1', user_id: ACCOUNT, created_at: IN_LAST_WEEK, job_id: 'booking_reminder', entity_id: 'bk-1', sender: 'chaser:remind', decision: 'pass', reasons: [], hold_status: null, resolved_at: null, send_failed_at: null },
    ],
    error: null,
  });
  mockListEarlier.mockResolvedValue({
    data: [
      { id: 'd0', user_id: ACCOUNT, created_at: '2026-08-01T10:00:00.000Z', job_id: 'booking_reminder', entity_id: 'bk-1', sender: 'chaser:remind', decision: 'pass', send_failed_at: null },
    ],
    error: null,
  });
  mockListActivities.mockResolvedValue({
    data: [
      { id: 'a1', contact_id: 'c1', activity_type: 'enquiry_received', created_at: IN_LAST_WEEK },
      { id: 'a2', contact_id: 'c1', activity_type: 'lead_alert_sent', created_at: IN_LAST_WEEK },
    ],
    error: null,
  });
  mockListTagged.mockResolvedValue({ data: ['c1'], error: null });
  mockListNotSent.mockResolvedValue({ data: [], error: null });
  mockCutoff.mockResolvedValue({ data: null, error: null });
}

beforeAll(() => {
  /* Only the clock is frozen; timers and microtasks stay real. */
  jest.useFakeTimers({
    now: NOW,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
});
afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockReset();
  mockIsAdmin.mockReset();
});

describe('the gate runs first: nothing is read before it', () => {
  it('401 signed out', async () => {
    mockGetUser.mockResolvedValue(null);
    expect((await call(ACCOUNT)).status).toBe(401);
    noReads();
  });

  it('403 for a non-admin', async () => {
    mockGetUser.mockResolvedValue(OWNER);
    mockIsAdmin.mockResolvedValue(false);
    expect((await call(ACCOUNT)).status).toBe(403);
    noReads();
  });
});

describe('400: invalid id or range, before any read', () => {
  it('an id that is not a UUID', async () => {
    asAdmin();
    const res = await call('not-a-uuid');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'invalid_account_id' });
    noReads();
  });

  it.each([
    ['both weeks and from', '?weeks=4&from=2026-12-01'],
    ['weeks 0', '?weeks=0'],
    ['weeks 13', '?weeks=13'],
    ['weeks not a whole number', '?weeks=4.5'],
    ['weeks not a number', '?weeks=abc'],
    ['an empty weeks', '?weeks='],
    ['a malformed from', '?from=2026-1-01'],
    ['a from that is not a real date', '?from=2026-02-30'],
    ['a future from', '?from=2026-12-24'],
    ['a repeated key', '?weeks=4&weeks=8'],
    ['an unknown key', '?weeks=4&account=someone-else'],
  ])('%s', async (_, query) => {
    asAdmin();
    const res = await call(ACCOUNT, query);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'invalid_range' });
    noReads();
  });
});

describe('409 / 404 / 500 refusals', () => {
  it('409 for the platform account, before the tenancy read', async () => {
    asAdmin();
    const res = await call(PLATFORM);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: 'platform_account' });
    noReads();
  });

  it('404 for a login that is not a Business OS account', async () => {
    asAdmin();
    mockIsTenant.mockResolvedValue(false);
    const res = await call(ACCOUNT);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'not_a_business_os_account' });
    for (const read of READS) expect(read).not.toHaveBeenCalled();
  });

  it('500 when tenancy cannot be determined', async () => {
    asAdmin();
    mockIsTenant.mockResolvedValue(null);
    const res = await call(ACCOUNT);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: 'tenant_check_failed' });
    for (const read of READS) expect(read).not.toHaveBeenCalled();
  });

  it('500 with no internal details outside development when something throws', async () => {
    asAdmin();
    allReadsOk();
    mockMeasuredInterval.mockRejectedValue(new Error('internal wiring detail'));
    const res = await call(ACCOUNT);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ success: false, error: 'Internal server error' });
    expect(JSON.stringify(body)).not.toContain('internal wiring detail');
    expect(mockLog.error).toHaveBeenCalledWith(expect.objectContaining({ err: expect.any(Error) }), expect.any(String));
  });
});

describe('the happy path', () => {
  it('default: 12 complete UTC weeks plus this week so far, every measure computed', async () => {
    asAdmin();
    allReadsOk();
    const res = await call(ACCOUNT);
    expect(res.status).toBe(200);
    const { success, data } = await res.json();
    expect(success).toBe(true);

    expect(data.accountId).toBe(ACCOUNT);
    expect(data.range).toMatchObject({ mode: 'weeks', weeks: 12, since: '2026-09-28T00:00:00.000Z', until: NOW.toISOString() });
    expect(data.weeks).toHaveLength(12);
    expect(data.weeks[11]).toMatchObject({ index: 12, start: '2026-12-14T00:00:00.000Z', label: '2026-12-14 to 2026-12-20 (UTC)' });
    expect(data.thisWeekSoFar).toMatchObject({ start: '2026-12-21T00:00:00.000Z', partial: true });

    const last = data.weeks[11].measures;
    expect(last.cleanApproval).toMatchObject({ status: 'ok', numerator: 1, denominator: 1, rate: 1 });
    expect(last.editRate).toMatchObject({ status: 'ok', numerator: 0, denominator: 1 });
    expect(last.dismissals).toEqual({ status: 'ok', byKind: { advisor: 0, needsYou: 0, held: 0 } });
    expect(last.holdPrecision).toMatchObject({ status: 'ok', denominator: 0, rate: null });
    /* The earlier booking reminder came from the once-per-entity lookback. */
    expect(last.doubleContact).toMatchObject({ status: 'ok', doubles: 1 });
    expect(last.leadAlertReach).toMatchObject({ status: 'ok', numerator: 1, denominator: 1, filed: 1 });
    /* Weeks before every source started are not measured, never zero. */
    expect(data.weeks[0].measures.cleanApproval).toEqual({ status: 'not_measured' });

    expect(Object.values(data.measures).every((m) => (m as { status: string }).status === 'ok')).toBe(true);
    /* Counted-since dates live once, per measure (SA review point 9). */
    expect(data.countedSince).toBeUndefined();
    expect(data.measures.cleanApproval.countedSince).toBe('2026-12-09');
    expect(data.measures.leadAlertReach.countedSince).toBe('2026-12-09');
  });

  it('reads one account, the resolved window, and the lookbacks', async () => {
    asAdmin();
    allReadsOk();
    await call(ACCOUNT, '?weeks=4');

    const since = new Date('2026-11-23T00:00:00.000Z');
    expect(mockListReactions).toHaveBeenCalledWith(ACCOUNT, { since, until: NOW });
    expect(mockListActivities).toHaveBeenCalledWith(ACCOUNT, { since, until: NOW });
    expect(mockListNotSent).toHaveBeenCalledWith(ACCOUNT, { since, until: NOW });
    /* Decisions start 72 h early (HOLD_DAYS, the largest interval here being 40 h). */
    const decisionsSince = new Date(since.getTime() - 72 * 3_600_000);
    expect(mockListDecisions).toHaveBeenCalledWith(ACCOUNT, { since: decisionsSince, until: NOW });
    expect(mockListEarlier).toHaveBeenCalledWith(ACCOUNT, 'booking_reminder', ['bk-1'], decisionsSince);
    expect(mockListTagged).toHaveBeenCalledWith(ACCOUNT, 'email-enquiry', ['c1']);
    expect(mockCutoff).toHaveBeenCalledWith('audit_trail');
  });

  it('from a date: numbered blocks from it, no separate this-week', async () => {
    asAdmin();
    allReadsOk();
    const { data } = await (await call(ACCOUNT, '?from=2026-12-08')).json();
    expect(data.range).toMatchObject({ mode: 'from', from: '2026-12-08' });
    expect(data.thisWeekSoFar).toBeNull();
    expect(data.weeks.map((w: { label: string }) => w.label)).toEqual([
      'Week 1: 2026-12-08 to 2026-12-14 (UTC)',
      'Week 2: 2026-12-15 to 2026-12-21 (UTC)',
      'Week 3: 2026-12-22 to 2026-12-23 (UTC), so far',
    ]);
  });

  it('read-only: only read methods are ever called (the mocks have no other)', async () => {
    asAdmin();
    allReadsOk();
    expect((await call(ACCOUNT)).status).toBe(200);
    for (const read of [mockListReactions, mockListDecisions, mockListEarlier, mockListActivities, mockListTagged, mockListNotSent, mockCutoff]) {
      expect(read).toHaveBeenCalledTimes(1);
    }
  });

  it('no money, no title, no name, no email in the answer; the log carries ids and counts only', async () => {
    asAdmin();
    allReadsOk();
    const text = await (await call(ACCOUNT)).text();
    for (const key of ['amount', 'currency', 'title', 'name', 'email', 'message']) {
      expect(text).not.toMatch(new RegExp(`"${key}"`, 'i'));
    }
    const infoLines = mockLog.info.mock.calls.filter(([, message]) => /learning loop measures/.test(String(message)));
    expect(infoLines).toHaveLength(1);
    expect(infoLines[0][0]).toMatchObject({ accountId: ACCOUNT, weeks: 12, failed: [] });
  });
});

describe('one unreadable source affects only its measures', () => {
  it('reactions unreadable: measures 1 to 3 error, the others still answer', async () => {
    asAdmin();
    allReadsOk();
    mockListReactions.mockResolvedValue({ data: null, error: new Error('boom') });
    const res = await call(ACCOUNT);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    const last = data.weeks[11].measures;
    expect(last.cleanApproval).toEqual({ status: 'error' });
    expect(last.dismissals).toEqual({ status: 'error' });
    expect(last.doubleContact.status).toBe('ok');
    expect(last.leadAlertReach.status).toBe('ok');
    expect(data.measures.cleanApproval.status).toBe('error');
    expect(data.measures.holdPrecision.status).toBe('ok');
  });

  it('a reader that throws is caught as that source failing', async () => {
    asAdmin();
    allReadsOk();
    mockListDecisions.mockRejectedValue(new Error('socket'));
    const { data } = await (await call(ACCOUNT)).json();
    expect(data.weeks[11].measures.holdPrecision).toEqual({ status: 'error' });
    expect(data.weeks[11].measures.doubleContact).toEqual({ status: 'error' });
    expect(data.weeks[11].measures.cleanApproval.status).toBe('ok');
    expect(mockListEarlier).not.toHaveBeenCalled();
  });

  it('the archive cutoff unreadable: only measure 6 errors', async () => {
    asAdmin();
    allReadsOk();
    mockCutoff.mockResolvedValue({ data: null, error: new Error('boom') });
    const { data } = await (await call(ACCOUNT)).json();
    expect(data.weeks[11].measures.leadAlertReach).toEqual({ status: 'error' });
    expect(data.weeks[11].measures.cleanApproval.status).toBe('ok');
    expect(mockListTagged).not.toHaveBeenCalled();
  });

  it('the lookback unreadable: only measure 5 errors', async () => {
    asAdmin();
    allReadsOk();
    mockListEarlier.mockResolvedValue({ data: null, error: new Error('ceiling') });
    const { data } = await (await call(ACCOUNT)).json();
    expect(data.weeks[11].measures.doubleContact).toEqual({ status: 'error' });
    expect(data.weeks[11].measures.holdPrecision.status).toBe('ok');
    expect(data.measures.doubleContact.status).toBe('error');
  });
});

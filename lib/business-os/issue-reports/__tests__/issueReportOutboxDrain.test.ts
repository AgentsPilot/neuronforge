/**
 * The issue report outbox drain (issue reporting slice 1.3c; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §11, §16, §17, §18.3 D-1 to
 * D-15; SA RC-1, RC-2, RC-3, RC-5, RC-6, RC-9, RC-13, Q5; QA 1.3a EC-2).
 *
 * A small in-memory queue models the SQL: an atomic claim that takes only
 * `pending` rows of the given kinds that are due, marks them claimed and bumps
 * `attempts` (so a second concurrent claim gets a disjoint or empty batch, as
 * FOR UPDATE SKIP LOCKED does), the reaper's two branches, and the
 * compare-and-set writes on (id, claimed_by, 'processing'). Its clock is the
 * test's. The transport is mocked at `sendEmail`; the configuration reader,
 * the allow-list check and the template are the real ones, driven by
 * process.env. `@/lib/supabaseServer` is mocked so nothing reaches a network.
 *
 * Slice 1.3d (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md §9.2;
 * SA RC-3, RC-4): the support address comes from the `support_email` setting
 * through the REAL resolver, so its log lines land in `logged` and are inside
 * D-12's scan. The settings repository is mocked at its seam (the precedent of
 * planCancelEmailDeps.supportEmail.test.ts), so no read reaches a network.
 *
 * Slice 1.4b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md §15.4
 * A-1 to A-13; SA RC-6, RC-7, RC-8, RC-9, RC-11): the acknowledgement kind.
 * The two language readers are mocked at their repository seams; the
 * acknowledgement config, the per-row allow-list check and the template are
 * the real ones. The acknowledgement config can be overridden per test only to
 * force the one branch the real configs cannot reach (RC-8).
 */

import * as fs from 'fs';
import * as path from 'path';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockGetByKey = jest.fn();
jest.mock('@/lib/repositories/SystemConfigRepository', () => ({
  systemConfigRepository: { getByKey: (...a: unknown[]) => mockGetByKey(...a) },
}));

const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {};
    for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => logged.push([level, ...args]);
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

const mockSend = jest.fn();
jest.mock('@/lib/notifications/emailTransport', () => ({
  ...jest.requireActual('@/lib/notifications/emailTransport'),
  sendEmail: (...args: unknown[]) => mockSend(...args),
}));

const mockLogAndFlush = jest.fn();
jest.mock('@/lib/audit/boundedAuditFlush', () => ({ logAndFlush: (...args: unknown[]) => mockLogAndFlush(...args) }));

const mockFindReport = jest.fn();
jest.mock('@/lib/repositories/IssueReportRepository', () => ({
  issueReportRepository: { findByIdForUser: (...args: unknown[]) => mockFindReport(...args) },
}));

const mockFindIdentity = jest.fn();
jest.mock('@/lib/repositories/AuthAccountRepository', () => ({
  authAccountRepository: { findUserIdentity: (...args: unknown[]) => mockFindIdentity(...args) },
}));

const mockFindLanguage = jest.fn();
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findLanguage: (...args: unknown[]) => mockFindLanguage(...args) },
}));

const mockFindPreferredLanguage = jest.fn();
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findPreferredLanguage: (...args: unknown[]) => mockFindPreferredLanguage(...args) },
}));

// RC-8: null runs the real acknowledgement config; a function replaces its answer for one test.
let mockAcknowledgementConfigOverride: null | ((resolved: unknown) => unknown) = null;
jest.mock('@/lib/business-os/issue-reports/issueReportAcknowledgementConfig', () => {
  const actual = jest.requireActual('@/lib/business-os/issue-reports/issueReportAcknowledgementConfig');
  return {
    ...actual,
    acknowledgementConfig: (resolved: unknown) =>
      mockAcknowledgementConfigOverride ? mockAcknowledgementConfigOverride(resolved) : actual.acknowledgementConfig(resolved),
  };
});

// eslint-disable-next-line prefer-const -- assigned in beforeEach, read lazily by the mock
let mockQueue: FakeQueue;
jest.mock('@/lib/repositories/IssueReportOutboxRepository', () => ({
  issueReportOutboxRepository: {
    reapStale: (...a: [number, number]) => mockQueue.reapStale(...a),
    hasDue: (...a: [string[]]) => mockQueue.hasDue(...a),
    claimDue: (...a: [string, number, string[]]) => mockQueue.claimDue(...a),
    markSent: (...a: [string, string, string | null]) => mockQueue.markSent(...a),
    markRetry: (...a: [string, string, string, string]) => mockQueue.markRetry(...a),
    markFailed: (...a: [string, string, string]) => mockQueue.markFailed(...a),
    markSkipped: (...a: [string, string, string]) => mockQueue.markSkipped(...a),
  },
}));

import {
  ISSUE_REPORT_DRAIN_BATCH,
  ISSUE_REPORT_DRAIN_LEASE_SECONDS,
  ISSUE_REPORT_DRAIN_MAX_ATTEMPTS,
  ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS,
  classifyIssueReportSend,
  drainIssueReportOutbox,
  issueReportRetryDelaySeconds,
} from '../issueReportOutboxDrain';
import {
  ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER,
  ISSUE_REPORT_OUTBOX_MAX_ATTEMPTS_CEILING,
  ISSUE_REPORT_OUTBOX_MAX_BATCH,
  ISSUE_REPORT_OUTBOX_MIN_LEASE_SECONDS,
  ISSUE_REPORT_OUTBOX_REAPED_MARKER,
  issueReportOutboxIdempotencyKey,
  isIssueReportOutboxErrorCode,
} from '../issueReportOutboxModel';
import { ISSUE_REPORT_SUPPORT_COPY } from '@/lib/email/templates/issue-report-support';
import { renderIssueReportAcknowledgementEmail } from '@/lib/email/templates/issue-report-acknowledgement';
// Test files are outside the DangerZonePanel pin, so the default may be imported (never retyped).
import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';
import type { IssueReportOutboxRow } from '@/lib/repositories/types';

// ── The fake queue ─────────────────────────────────────────────────────────

type Row = IssueReportOutboxRow;
type Write = { method: string; id: string; runnerId: string; ok: boolean };

class FakeQueue {
  rows = new Map<string, Row>();
  clock = Date.parse('2026-11-30T12:00:00.000Z');
  claimCalls: Array<{ runnerId: string; batch: number; kinds: string[] }> = [];
  hasDueCalls = 0;
  hasDueKinds: string[][] = [];
  writes: Write[] = [];

  add(row: Row) {
    this.rows.set(row.id, { ...row });
  }

  get(id: string): Row {
    return this.rows.get(id) as Row;
  }

  private iso(ms: number) {
    return new Date(ms).toISOString();
  }

  private isDue(row: Row) {
    return row.next_attempt_at === null || Date.parse(row.next_attempt_at) <= this.clock;
  }

  async reapStale(lease: number, max: number) {
    let touched = 0;
    for (const row of this.rows.values()) {
      if (row.status !== 'processing' || row.claimed_at === null) continue;
      if (Date.parse(row.claimed_at) >= this.clock - lease * 1000) continue;
      touched += 1;
      if (row.attempts >= max) {
        Object.assign(row, { status: 'failed', error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER, claimed_by: null, claimed_at: null });
      } else {
        const wait = Math.min(900, 30 * 2 ** Math.min(row.attempts, 10));
        Object.assign(row, {
          status: 'pending',
          error_message: ISSUE_REPORT_OUTBOX_REAPED_MARKER,
          claimed_by: null,
          claimed_at: null,
          next_attempt_at: this.iso(this.clock + wait * 1000),
        });
      }
    }
    await Promise.resolve();
    return { data: touched, error: null };
  }

  async hasDue(kinds: string[]) {
    this.hasDueCalls += 1;
    this.hasDueKinds.push([...kinds]);
    const due = [...this.rows.values()].some((row) => row.status === 'pending' && kinds.includes(row.kind) && this.isDue(row));
    return { data: due, error: null };
  }

  /** Atomic, like the SQL: selection and marking happen before any await. */
  async claimDue(runnerId: string, batch: number, kinds: string[]) {
    this.claimCalls.push({ runnerId, batch, kinds });
    const picked = [...this.rows.values()]
      .filter((row) => row.status === 'pending' && kinds.includes(row.kind) && this.isDue(row))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(0, batch);
    for (const row of picked) {
      Object.assign(row, { status: 'processing', claimed_by: runnerId, claimed_at: this.iso(this.clock), attempts: row.attempts + 1 });
    }
    const copies = picked.map((row) => ({ ...row }));
    await Promise.resolve();
    return { data: copies, error: null };
  }

  private async cas(method: string, id: string, runnerId: string, patch: Partial<Row>) {
    const row = this.rows.get(id);
    const ok = Boolean(row && row.claimed_by === runnerId && row.status === 'processing');
    this.writes.push({ method, id, runnerId, ok });
    if (ok && row) Object.assign(row, patch);
    await Promise.resolve();
    return { data: ok, error: null };
  }

  markSent(id: string, runnerId: string, externalRef: string | null) {
    return this.cas('markSent', id, runnerId, { status: 'sent', sent_at: this.iso(this.clock), external_ref: externalRef });
  }

  markRetry(id: string, runnerId: string, code: string, nextAttemptAt: string) {
    return this.cas('markRetry', id, runnerId, {
      status: 'pending',
      claimed_by: null,
      claimed_at: null,
      next_attempt_at: nextAttemptAt,
      error_message: code,
    });
  }

  markFailed(id: string, runnerId: string, code: string) {
    return this.cas('markFailed', id, runnerId, { status: 'failed', claimed_by: null, claimed_at: null, error_message: code });
  }

  markSkipped(id: string, runnerId: string, reason: string) {
    return this.cas('markSkipped', id, runnerId, { status: 'skipped', skip_reason: reason as Row['skip_reason'] });
  }
}

// ── Fixtures ───────────────────────────────────────────────────────────────

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER_OWNER = '22222222-2222-4222-8222-222222222222';
const SUPPORT = 'support-desk@team.example';
const SENDER = 'reports@platform.example';
const LOGIN_EMAIL = 'owner.login@customer.example';
const MESSAGE_SENTINEL = 'MESSAGE-SENTINEL the checkout button is broken';
const PAGE_SENTINEL = '/business-os/PAGE-SENTINEL';

let rowCounter = 0;
function newRow(overrides: Partial<Row> = {}): Row {
  rowCounter += 1;
  const n = String(rowCounter).padStart(12, '0');
  const id = `aaaaaaaa-aaaa-4aaa-8aaa-${n}`;
  return {
    id,
    report_id: `bbbbbbbb-bbbb-4bbb-8bbb-${n}`,
    user_id: OWNER,
    kind: 'support_email',
    status: 'pending',
    idempotency_key: issueReportOutboxIdempotencyKey(id),
    attempts: 0,
    claimed_by: null,
    claimed_at: null,
    next_attempt_at: null,
    error_message: null,
    skip_reason: null,
    external_ref: null,
    sent_at: null,
    created_at: `2026-11-30T11:${String(rowCounter % 60).padStart(2, '0')}:00.000Z`,
    ...overrides,
  };
}

function reportFor(reportId: string, userId: string) {
  return {
    id: reportId,
    user_id: userId,
    reference: 'R-7K3M9Q2T',
    message: MESSAGE_SENTINEL,
    category_hint: 'bug' as const,
    page: PAGE_SENTINEL,
    area: 'payments',
    environment: 'preview',
    status: 'submitted',
    closed_reason: null,
    context: null,
    screenshot_path: null,
    problem_id: null,
    created_at: '2026-11-30T11:00:00.000Z',
    updated_at: '2026-11-30T11:00:00.000Z',
  };
}

const env = process.env as Record<string, string | undefined>;
const ENV_NAMES = ['VERCEL_ENV', 'RESEND_FROM_EMAIL', 'EMAIL_RECIPIENT_ALLOWLIST'];

/** The setting's value, as the repository returns it (`data.value`). */
const settingRow = (value: unknown) => ({ data: { key: 'support_email', value }, error: null });
const savedEnv: Record<string, string | undefined> = {};

const sentOk = (id = 'msg_1') => ({ sent: true, provider: 'resend', providerMessageId: id });

beforeAll(() => {
  for (const name of ENV_NAMES) savedEnv[name] = env[name];
});

afterAll(() => {
  for (const name of ENV_NAMES) {
    if (savedEnv[name] === undefined) delete env[name];
    else env[name] = savedEnv[name];
  }
});

beforeEach(() => {
  logged.length = 0;
  jest.clearAllMocks();
  mockQueue = new FakeQueue();
  env.VERCEL_ENV = 'preview';
  mockGetByKey.mockResolvedValue(settingRow(SUPPORT));
  env.RESEND_FROM_EMAIL = `AgentPilot <${SENDER}>`;
  env.EMAIL_RECIPIENT_ALLOWLIST = SUPPORT;
  mockSend.mockResolvedValue(sentOk());
  mockLogAndFlush.mockResolvedValue(undefined);
  mockFindReport.mockImplementation(async (reportId: string, userId: string) => ({ data: reportFor(reportId, userId), error: null }));
  mockFindIdentity.mockImplementation(async (id: string) => ({ data: { id, email: LOGIN_EMAIL, createdAt: null }, error: null }));
  mockFindLanguage.mockResolvedValue({ data: 'en', error: null });
  mockFindPreferredLanguage.mockResolvedValue({ data: null, error: null });
  mockAcknowledgementConfigOverride = null;
});

// D-12: no line of any test holds the message, the page, the login email, the support address
// or the subject (QA 1.3c EC-3: the reference alone may be logged, the subject line never).
// 1.3d RC-4: every captured line is scanned, the resolver's included, and the setting's
// fallback address is a sentinel too.
// Changed 2026-12-11 (Offir): the support subject is `[Bug] Issue report R-...`.
const SUBJECT = '[Bug] Issue report R-7K3M9Q2T';
// 1.4b A-10: the second account's address and the acknowledgement's subject and body words too.
const SECOND_LOGIN = 'customer-two@example.test';
const ACK_WORDS = ['We got your report', 'Thanks for your report', 'קיבלנו את הדיווח', 'תודה על הדיווח'];
afterEach(() => {
  const text = JSON.stringify(logged);
  for (const sentinel of [
    MESSAGE_SENTINEL,
    'PAGE-SENTINEL',
    LOGIN_EMAIL,
    SECOND_LOGIN,
    SUPPORT,
    'support-desk',
    DEFAULT_SUPPORT_EMAIL,
    SUBJECT,
    'Issue report R-',
    ...ACK_WORDS,
  ]) {
    expect(text).not.toContain(sentinel);
  }
});

const auditEntries = (): Array<Record<string, unknown>> =>
  mockLogAndFlush.mock.calls.flatMap((call) => call[0] as Array<Record<string, unknown>>);

// ── Tests ──────────────────────────────────────────────────────────────────

describe('constants (§11.1, SA Q11)', () => {
  it('sit inside the bounds the SQL functions refuse outside of', () => {
    expect(ISSUE_REPORT_DRAIN_LEASE_SECONDS).toBe(90);
    expect(ISSUE_REPORT_DRAIN_LEASE_SECONDS).toBeGreaterThanOrEqual(ISSUE_REPORT_OUTBOX_MIN_LEASE_SECONDS);
    expect(ISSUE_REPORT_DRAIN_MAX_ATTEMPTS).toBe(5);
    expect(ISSUE_REPORT_DRAIN_MAX_ATTEMPTS).toBeLessThanOrEqual(ISSUE_REPORT_OUTBOX_MAX_ATTEMPTS_CEILING);
    expect(ISSUE_REPORT_DRAIN_BATCH).toBe(10);
    expect(ISSUE_REPORT_DRAIN_BATCH).toBeLessThanOrEqual(ISSUE_REPORT_OUTBOX_MAX_BATCH);
    expect(ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS).toBe(4000);
    // 10 sends of 4 s fit inside the 60 s maxDuration, which sits under the lease.
    expect((ISSUE_REPORT_DRAIN_BATCH * ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS) / 1000).toBeLessThan(60);
    expect(60).toBeLessThan(ISSUE_REPORT_DRAIN_LEASE_SECONDS);
  });
});

describe('D-1: two concurrent drains send once', () => {
  it('three pending rows, two drains at once: three sends, one per row, each with its own key', async () => {
    const rows = [newRow(), newRow(), newRow()];
    rows.forEach((row) => mockQueue.add(row));
    // The transport yields between calls, so the two runs interleave.
    mockSend.mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return sentOk();
    });

    const [a, b] = await Promise.all([drainIssueReportOutbox(), drainIssueReportOutbox()]);

    expect(mockSend).toHaveBeenCalledTimes(3);
    const keys = mockSend.mock.calls.map((call) => (call[0] as { idempotencyKey: string }).idempotencyKey).sort();
    expect(keys).toEqual(rows.map((row) => `issue-report:${row.id}`).sort());
    for (const row of rows) expect(mockQueue.get(row.id).status).toBe('sent');
    expect(a.claimed + b.claimed).toBe(3);
    expect(a.sent + b.sent).toBe(3);
    expect(mockQueue.claimCalls.map((call) => call.runnerId)).toHaveLength(2);
    expect(new Set(mockQueue.claimCalls.map((call) => call.runnerId)).size).toBe(2);
  });
});

describe('D-2: a reaped row is retried only with its key (SR-5)', () => {
  it('a send that never answers is reaped after the lease and re-sent with the same key', async () => {
    const row = newRow();
    mockQueue.add(row);
    mockSend.mockImplementationOnce(() => new Promise(() => undefined)); // never answers: the run is abandoned
    void drainIssueReportOutbox();
    for (let i = 0; i < 20 && mockSend.mock.calls.length === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockQueue.get(row.id).status).toBe('processing');

    // The lease ends: the next run reaps it back to pending with a backoff, not yet due.
    mockQueue.clock += (ISSUE_REPORT_DRAIN_LEASE_SECONDS + 1) * 1000;
    const reapRun = await drainIssueReportOutbox();
    expect(reapRun.reaped).toBe(1);
    expect(mockQueue.get(row.id).status).toBe('pending');
    expect(mockSend).toHaveBeenCalledTimes(1);

    // After the backoff, a run sends it again with the SAME key.
    mockQueue.clock += 61 * 1000;
    mockSend.mockResolvedValue(sentOk('msg_2'));
    const sendRun = await drainIssueReportOutbox();
    expect(sendRun.sent).toBe(1);
    expect(mockSend).toHaveBeenCalledTimes(2);
    const [first, second] = mockSend.mock.calls.map((call) => (call[0] as { idempotencyKey: string }).idempotencyKey);
    expect(second).toBe(first);
    expect(mockQueue.get(row.id).idempotency_key).toBe(row.idempotency_key);
    expect(mockQueue.get(row.id).attempts).toBe(2);
  });
});

describe('D-3: a terminal row is never claimed again', () => {
  it.each(['sent', 'failed', 'skipped'] as const)('%s', async (status) => {
    mockQueue.add(newRow({ status, ...(status === 'sent' ? { sent_at: '2026-11-30T11:00:00.000Z' } : {}) }));
    const result = await drainIssueReportOutbox();
    expect(result.claimed).toBe(0);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe('D-4: the dead letter at MAX_ATTEMPTS (with QA 1.3a EC-2)', () => {
  it('the reaper dead-letters a crashed row at the maximum, with the marker, and nothing is sent', async () => {
    const row = newRow({
      status: 'processing',
      attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS,
      claimed_by: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      claimed_at: new Date(mockQueue.clock - 10 * 60 * 1000).toISOString(),
    });
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result.reaped).toBe(1);
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'failed', error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('a retryable failure on the last attempt writes the marker, not a retry; one EMAIL_FAILED entry', async () => {
    const row = newRow({ attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS - 1 });
    mockQueue.add(row);
    mockSend.mockResolvedValue({ sent: false, provider: 'resend', providerStatus: 503 });
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ claimed: 1, deadLettered: 1, retried: 0, failed: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'failed', error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER, attempts: 5 });
    expect(mockQueue.writes.map((write) => write.method)).toEqual(['markFailed']);
    expect(auditEntries().map((entry) => entry.action)).toEqual(['BOS_ISSUE_REPORT_EMAIL_FAILED']);
  });

  it('EC-2: a pending row already at the maximum (an admin Retry of a dead letter) gets one try, and a retryable failure dead-letters it again', async () => {
    const row = newRow({ attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS, error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER });
    mockQueue.add(row);
    mockSend.mockResolvedValue({ sent: false, provider: 'resend', providerErrorCode: 'timeout' });
    const result = await drainIssueReportOutbox();
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ deadLettered: 1, retried: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'failed', error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER, attempts: 6 });
    expect(mockQueue.writes.map((write) => write.method)).not.toContain('markRetry');
    // A later run does not claim it: it is terminal.
    mockQueue.clock += 60 * 60 * 1000;
    await drainIssueReportOutbox();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('EC-2: the same one try succeeds and the row is sent (SA Q5: one more try)', async () => {
    const row = newRow({ attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS });
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result.sent).toBe(1);
    expect(mockQueue.get(row.id).status).toBe('sent');
  });

  it('a read error on the last attempt dead-letters too, with no reference in the audit', async () => {
    const row = newRow({ attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS - 1 });
    mockQueue.add(row);
    mockFindReport.mockResolvedValue({ data: null, error: new Error('db down') });
    const result = await drainIssueReportOutbox();
    expect(result.deadLettered).toBe(1);
    expect(mockSend).not.toHaveBeenCalled();
    expect(auditEntries()[0].details).toEqual({ reference: null, outbox_id: row.id, kind: 'support_email', attempts: 5 });
  });
});

describe('D-5: the destination not ready (CR-2 as amended, SA 1.3d A′; RC-1, RC-2)', () => {
  // A read error holding no address (RC-4): a database where the settings table is missing.
  const READ_ERROR = { code: '42P01', message: 'relation does not exist' };
  // 1.4b: the last column says whether the acknowledgement waits too. Only the allow-list
  // refusal leaves it ready (D-7: for the acknowledgement the address is a Reply-To), so only
  // there is the acknowledgement kind still claimed, and only an empty batch is returned here.
  const NOT_READY: Array<[string, () => void, string, boolean, boolean]> = [
    ['a read error the repository returns', () => mockGetByKey.mockResolvedValue({ data: null, error: READ_ERROR }), 'issue_report_support_address_unreadable', true, true],
    ['a read that throws', () => mockGetByKey.mockRejectedValue(new Error('connection reset')), 'issue_report_support_address_unreadable', true, true],
    // F-7: the setting's own check admits the reserved domain, the reader's second line refuses it.
    ['a configured address on the reserved .invalid domain', () => mockGetByKey.mockResolvedValue(settingRow('support-desk@reports.invalid')), 'issue_report_support_address_invalid', false, true],
    ['an address the allow-list refuses', () => (env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example'), 'issue_report_support_address_not_allowlisted', false, false],
    ['an unset sender', () => delete env.RESEND_FROM_EMAIL, 'issue_report_sender_unset', false, true],
  ];
  const supportClaims = () => mockQueue.claimCalls.filter((call) => call.kinds.includes('support_email'));

  const drainAlerts = () => logged.filter((entry) => (entry[1] as Record<string, unknown> | undefined)?.alert === true);
  const resolverErrors = () =>
    logged.filter((entry) => entry[0] === 'error' && (entry[1] as Record<string, unknown> | undefined)?.reason === 'read_error');

  it.each(NOT_READY)('%s with a due row: no claim, no send, attempts untouched, one alert line, amber', async (_label, breakIt, code, isReadError, acknowledgementWaits) => {
    breakIt();
    const row = newRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    // 1.4b: the support email is never claimed; the acknowledgement only when it is ready.
    expect(supportClaims()).toEqual([]);
    expect(mockQueue.claimCalls.map((call) => call.kinds)).toEqual(acknowledgementWaits ? [] : [['acknowledgement']]);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', attempts: 0 });
    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    const alerts = drainAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0][0]).toBe('error');
    expect(alerts[0][1]).toMatchObject({ kind: 'support_email', code, alert: true, dueCheck: 'due' });
    // RC-4: on a read error the resolver's own error line is there too, tied to the run.
    const runnerId = (alerts[0][1] as Record<string, unknown>).runnerId;
    expect(typeof runnerId).toBe('string');
    if (isReadError) {
      expect(resolverErrors()).toHaveLength(1);
      expect(resolverErrors()[0][1]).toMatchObject({ runnerId, key: 'support_email', reason: 'read_error' });
      expect(logged.filter((entry) => entry[0] === 'error')).toHaveLength(2);
    } else {
      expect(resolverErrors()).toEqual([]);
      expect(logged.filter((entry) => entry[0] === 'error')).toHaveLength(1);
    }
    // 1.4b: a run that still claims the ready acknowledgement kind ends with the (empty) flush.
    if (acknowledgementWaits) expect(mockLogAndFlush).not.toHaveBeenCalled();
    expect(auditEntries()).toEqual([]);
  });

  it.each(NOT_READY)('%s with nothing due: one info line per waiting kind, green, no alert (RC-1)', async (_label, breakIt, code, isReadError, acknowledgementWaits) => {
    breakIt();
    // Waiting, but not due yet.
    mockQueue.add(newRow({ next_attempt_at: new Date(mockQueue.clock + 60_000).toISOString() }));
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 0, notConfigured: 0 });
    expect(drainAlerts()).toEqual([]);
    const info = logged.filter((entry) => entry[0] === 'info');
    // 1.4b RC-8: one due check and one line per kind that is not ready, each naming its kind.
    const waitingKinds = acknowledgementWaits ? ['support_email', 'acknowledgement'] : ['support_email'];
    expect(info).toHaveLength(waitingKinds.length);
    expect(info.map((entry) => (entry[1] as Record<string, unknown>).kind)).toEqual(waitingKinds);
    expect(info[0][1]).toMatchObject({ code });
    expect(mockQueue.hasDueCalls).toBe(waitingKinds.length);
    expect(mockQueue.hasDueKinds).toEqual(waitingKinds.map((kind) => [kind]));
    // RC-2 / RC-4: the setting is read on every run, so an unreadable setting logs the resolver's
    // error line even with nothing due. A′ adds the amber run when a row is due; it does not remove this line.
    if (isReadError) {
      expect(logged.filter((entry) => entry[0] === 'error')).toEqual(resolverErrors());
      expect(resolverErrors()).toHaveLength(1);
      expect(resolverErrors()[0][1]).toMatchObject({ runnerId: (info[0][1] as Record<string, unknown>).runnerId, key: 'support_email', reason: 'read_error' });
    } else {
      expect(logged.filter((entry) => entry[0] === 'error')).toEqual([]);
    }
  });

  it('QA 1.3c EC-1 (a): a failed due check while not configured alerts and reports notConfigured 1, claiming nothing', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: READ_ERROR });
    mockQueue.add(newRow());
    mockQueue.hasDue = async () => {
      mockQueue.hasDueCalls += 1;
      return { data: null as unknown as boolean, error: new Error('db down') as unknown as null };
    };
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    expect(mockQueue.claimCalls).toEqual([]);
    expect(mockSend).not.toHaveBeenCalled();
    // 1.4b (Option W): both kinds wait on an unreadable setting, so each failed due check alerts.
    const alerts = drainAlerts();
    expect(alerts).toHaveLength(2);
    expect(alerts.map((entry) => entry[1])).toEqual([
      expect.objectContaining({ kind: 'support_email', code: 'issue_report_support_address_unreadable', alert: true, dueCheck: 'failed' }),
      expect.objectContaining({ kind: 'acknowledgement', code: 'issue_report_support_address_unreadable', alert: true, dueCheck: 'failed' }),
    ]);
  });

  it('a ready configuration reports configured 1, even with an empty queue (the read is before the due check)', async () => {
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 1, notConfigured: 0, claimed: 0 });
    expect(mockQueue.hasDueCalls).toBe(0);
    expect(mockGetByKey).toHaveBeenCalledTimes(1);
  });
});

describe('D-5b: the setting missing, empty or invalid sends to its fallback (SA 1.3d A′)', () => {
  const FALLBACK_SOURCES: Array<[string, () => void, string]> = [
    ['missing', () => mockGetByKey.mockResolvedValue({ data: null, error: null }), 'debug'],
    ['empty', () => mockGetByKey.mockResolvedValue(settingRow('')), 'debug'],
    ['invalid', () => mockGetByKey.mockResolvedValue(settingRow('not an address')), 'warn'],
  ];

  it.each(FALLBACK_SOURCES)('setting %s, the fallback allow-listed: the row is sent to the fallback address', async (source, setUp, level) => {
    setUp();
    env.EMAIL_RECIPIENT_ALLOWLIST = DEFAULT_SUPPORT_EMAIL;
    const row = newRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 1, notConfigured: 0, claimed: 1, sent: 1 });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect((mockSend.mock.calls[0][0] as { to: string[] }).to).toEqual([DEFAULT_SUPPORT_EMAIL]);
    expect(mockQueue.get(row.id).status).toBe('sent');
    // The resolver's own line, at its level, with the reason only.
    const resolverLines = logged.filter((entry) => (entry[1] as Record<string, unknown> | undefined)?.reason === source);
    expect(resolverLines).toHaveLength(1);
    expect(resolverLines[0][0]).toBe(level);
    expect(resolverLines[0][1]).toMatchObject({ key: 'support_email', reason: source });
  });

  it.each(FALLBACK_SOURCES)('setting %s, the fallback NOT allow-listed: the row waits (not_allowlisted), attempts unspent', async (_source, setUp) => {
    setUp();
    // The allow-list holds only SUPPORT (beforeEach), not the fallback.
    const row = newRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    // 1.4b D-7: the fallback is still a usable Reply-To, so only the acknowledgement kind is claimed.
    expect(mockQueue.claimCalls.map((call) => call.kinds)).toEqual([['acknowledgement']]);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', attempts: 0 });
    const alerts = logged.filter((entry) => (entry[1] as Record<string, unknown> | undefined)?.alert === true);
    expect(alerts).toHaveLength(1);
    expect(alerts[0][1]).toMatchObject({ code: 'issue_report_support_address_not_allowlisted' });
  });
});

describe('D-16: one read of the setting per run, never per row (1.3d §6)', () => {
  it('a batch of three rows: getByKey once, with the constant key only', async () => {
    const rows = [newRow(), newRow({ user_id: OTHER_OWNER }), newRow()];
    rows.forEach((row) => mockQueue.add(row));
    const result = await drainIssueReportOutbox();
    expect(result.sent).toBe(3);
    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(mockGetByKey.mock.calls).toEqual([['support_email']]);
    // Nothing about a claimed row reaches the read.
    const callText = JSON.stringify(mockGetByKey.mock.calls);
    for (const row of rows) {
      for (const value of [row.id, row.report_id, row.user_id]) expect(callText).not.toContain(value);
    }
  });

  it('nothing due: getByKey once all the same', async () => {
    const result = await drainIssueReportOutbox();
    expect(result.claimed).toBe(0);
    expect(mockGetByKey.mock.calls).toEqual([['support_email']]);
  });

  it('an unreadable setting is not retried inside the run: one read, the run waits', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: { code: '42P01', message: 'relation does not exist' } });
    mockQueue.add(newRow());
    await drainIssueReportOutbox();
    expect(mockGetByKey).toHaveBeenCalledTimes(1);
  });

  it('two runs read twice: no cache across runs (a saved change is seen by the next run)', async () => {
    await drainIssueReportOutbox();
    await drainIssueReportOutbox();
    expect(mockGetByKey).toHaveBeenCalledTimes(2);
  });
});

describe('D-6: the claimed row is the tenant boundary (CO-5)', () => {
  it("reads the report and the identity with the claimed row's own ids", async () => {
    const row = newRow({ user_id: OTHER_OWNER });
    mockQueue.add(row);
    await drainIssueReportOutbox();
    expect(mockFindReport).toHaveBeenCalledWith(row.report_id, OTHER_OWNER);
    expect(mockFindIdentity).toHaveBeenCalledWith(OTHER_OWNER);
  });

  it('a report not found for that user is skipped (report_missing), with no send, the claim kept', async () => {
    const row = newRow();
    mockQueue.add(row);
    mockFindReport.mockResolvedValue({ data: null, error: null });
    const result = await drainIssueReportOutbox();
    expect(result.skipped).toBe(1);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockFindIdentity).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'skipped', skip_reason: 'report_missing' });
    expect(mockQueue.get(row.id).claimed_by).not.toBeNull();
  });

  it('no such login is skipped (account_missing), with no send', async () => {
    const row = newRow();
    mockQueue.add(row);
    mockFindIdentity.mockResolvedValue({ data: null, error: null });
    await drainIssueReportOutbox();
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'skipped', skip_reason: 'account_missing' });
  });

  it('an identity read error is retried (read_failed)', async () => {
    const row = newRow();
    mockQueue.add(row);
    mockFindIdentity.mockResolvedValue({ data: null, error: new Error('auth down') });
    const result = await drainIssueReportOutbox();
    expect(result.retried).toBe(1);
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', error_message: 'read_failed' });
  });
});

describe('D-7: the transport options, exactly', () => {
  it('transactional, to the support address alone, replyTo the login email, redacted, keyed, timed, no ownerUserId', async () => {
    const row = newRow();
    mockQueue.add(row);
    await drainIssueReportOutbox();
    expect(mockSend).toHaveBeenCalledTimes(1);
    const params = mockSend.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(params).sort()).toEqual(
      ['from', 'html', 'idempotencyKey', 'kind', 'redactRecipientInLogs', 'replyTo', 'subject', 'text', 'timeoutMs', 'to'].sort()
    );
    expect(params).toMatchObject({
      kind: 'transactional',
      to: [SUPPORT],
      from: `AgentPilot <${SENDER}>`,
      replyTo: LOGIN_EMAIL,
      idempotencyKey: row.idempotency_key,
      timeoutMs: ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS,
      redactRecipientInLogs: true,
      subject: '[Bug] Issue report R-7K3M9Q2T',
    });
    expect('ownerUserId' in params).toBe(false);
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'sent', external_ref: 'msg_1' });
  });
});

describe('D-8: no usable email (OQ-S10, RC-3)', () => {
  it('email null: sent without replyTo, with the no-email wording', async () => {
    mockQueue.add(newRow());
    mockFindIdentity.mockImplementation(async (id: string) => ({ data: { id, email: null, createdAt: null }, error: null }));
    await drainIssueReportOutbox();
    const params = mockSend.mock.calls[0][0] as Record<string, unknown>;
    expect('replyTo' in params).toBe(false);
    expect(params.text as string).toContain(ISSUE_REPORT_SUPPORT_COPY.noEmail);
  });

  it('a closed account placeholder on .invalid: sent without replyTo, with the closed-account wording', async () => {
    mockQueue.add(newRow());
    mockFindIdentity.mockImplementation(async (id: string) => ({ data: { id, email: 'deleted-r1@deleted.invalid', createdAt: null }, error: null }));
    await drainIssueReportOutbox();
    const params = mockSend.mock.calls[0][0] as Record<string, unknown>;
    expect('replyTo' in params).toBe(false);
    expect(params.text as string).toContain(ISSUE_REPORT_SUPPORT_COPY.closedAccount);
    expect(params.text as string).not.toContain('deleted.invalid');
  });
});

describe('D-9: the result mapping (§11.4)', () => {
  const FINAL: Array<[string, Record<string, unknown>, string]> = [
    ['blocked by the allow-list', { blocked: 'recipient_not_allowlisted' }, 'blocked: recipient_not_allowlisted'],
    ['an invalid recipient', { blocked: 'invalid_recipient' }, 'blocked: invalid_recipient'],
    ['idempotency_unsupported', { error: 'idempotency_unsupported' }, 'idempotency_unsupported'],
    ['invalid_idempotency_key', { error: 'invalid_idempotency_key' }, 'invalid_idempotency_key'],
    ['invalid_timeout_ms', { error: 'invalid_timeout_ms' }, 'invalid_timeout_ms'],
    ['invalid_idempotent_request', { providerStatus: 422, providerErrorCode: 'invalid_idempotent_request' }, 'idempotency_conflict'],
  ];

  it.each(FINAL)('%s: final failed, one EMAIL_FAILED entry', async (_label, extra, code) => {
    const row = newRow();
    mockQueue.add(row);
    mockSend.mockResolvedValue({ sent: false, provider: 'none', ...extra });
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ failed: 1, retried: 0, deadLettered: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'failed', error_message: code, attempts: 1 });
    expect(isIssueReportOutboxErrorCode(code)).toBe(true);
    expect(auditEntries().map((entry) => entry.action)).toEqual(['BOS_ISSUE_REPORT_EMAIL_FAILED']);
  });

  const RETRYABLE: Array<[string, Record<string, unknown>, string]> = [
    ['a timeout', { providerErrorCode: 'timeout' }, 'send_failed: timeout'],
    ['a 409 concurrent request', { providerStatus: 409, providerErrorCode: 'concurrent_idempotent_requests' }, 'send_failed: 409'],
    ['a 429', { providerStatus: 429 }, 'send_failed: 429'],
    ['a 503', { providerStatus: 503 }, 'send_failed: 503'],
    ['a network error with no status', { error: 'resend: fetch failed' }, 'send_failed: other'],
  ];

  it.each(RETRYABLE)('%s before the maximum: back to pending with the backoff', async (_label, extra, code) => {
    const row = newRow();
    mockQueue.add(row);
    mockSend.mockResolvedValue({ sent: false, provider: 'resend', ...extra });
    const before = Date.now();
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ retried: 1, failed: 0, deadLettered: 0 });
    const stored = mockQueue.get(row.id);
    expect(stored).toMatchObject({ status: 'pending', error_message: code, claimed_by: null, claimed_at: null, attempts: 1 });
    const wait = Date.parse(stored.next_attempt_at as string) - before;
    expect(wait).toBeGreaterThanOrEqual(60_000 - 50);
    expect(wait).toBeLessThan(60_000 + 5_000);
    expect(auditEntries()).toEqual([]);
  });

  it('retryAfterSeconds longer than the backoff lengthens the wait', async () => {
    mockQueue.add(newRow());
    mockSend.mockResolvedValue({ sent: false, provider: 'resend', providerStatus: 429, retryAfterSeconds: 300 });
    const before = Date.now();
    await drainIssueReportOutbox();
    const stored = [...mockQueue.rows.values()][0];
    expect(Date.parse(stored.next_attempt_at as string) - before).toBeGreaterThanOrEqual(300_000 - 50);
  });

  it('retryAfterSeconds above 900 is capped at 900 (RC-5)', () => {
    expect(issueReportRetryDelaySeconds(1, 7200)).toBe(900);
    expect(issueReportRetryDelaySeconds(1, 300)).toBe(300);
    expect(issueReportRetryDelaySeconds(1, 10)).toBe(60);
    expect(issueReportRetryDelaySeconds(1)).toBe(60);
    expect(issueReportRetryDelaySeconds(4)).toBe(480);
    expect(issueReportRetryDelaySeconds(5)).toBe(900);
    expect(issueReportRetryDelaySeconds(40)).toBe(900);
  });

  it('every code the drain can write fits the column shape', () => {
    const verdicts = [...FINAL, ...RETRYABLE].map(([, extra]) => classifyIssueReportSend({ sent: false, provider: 'resend', ...extra }));
    for (const verdict of verdicts) {
      if (verdict.kind !== 'sent') expect(isIssueReportOutboxErrorCode(verdict.code)).toBe(true);
    }
    expect(isIssueReportOutboxErrorCode('read_failed')).toBe(true);
  });
});

describe('D-10: a lost compare-and-set', () => {
  it('is logged and counted leaseLost; nothing else is written for that row and nothing is audited', async () => {
    const row = newRow();
    mockQueue.add(row);
    mockSend.mockImplementation(async () => {
      // Meanwhile the row was reaped and claimed by another runner.
      Object.assign(mockQueue.get(row.id), { claimed_by: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' });
      return sentOk();
    });
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ leaseLost: 1, sent: 0 });
    expect(mockQueue.writes).toEqual([expect.objectContaining({ method: 'markSent', id: row.id, ok: false })]);
    expect(logged.some((entry) => entry[0] === 'warn' && JSON.stringify(entry).includes('lease lost'))).toBe(true);
    expect(auditEntries()).toEqual([]);
  });
});

describe('D-11: a throw in one row', () => {
  it('leaves that row processing and still sends the next', async () => {
    const first = newRow();
    const second = newRow();
    mockQueue.add(first);
    mockQueue.add(second);
    mockFindReport.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    const result = await drainIssueReportOutbox();
    expect(mockQueue.get(first.id).status).toBe('processing');
    expect(mockQueue.get(second.id).status).toBe('sent');
    expect(result).toMatchObject({ claimed: 2, sent: 1 });
  });
});

describe('QA 1.3c EC-1 (b): the reaper failing', () => {
  it('is logged, reaped stays 0, and the claim still runs and the row is sent', async () => {
    const row = newRow();
    mockQueue.add(row);
    mockQueue.reapStale = async () => ({ data: null as unknown as number, error: new Error('reap down') as unknown as null });
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ reaped: 0, claimed: 1, sent: 1, configured: 1 });
    expect(mockQueue.claimCalls).toHaveLength(1);
    expect(mockQueue.get(row.id).status).toBe('sent');
    const errors = logged.filter((entry) => entry[0] === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0][1]).toMatchObject({ code: 'reap_failed' });
  });
});

describe('the claim itself failing', () => {
  it('rejects with a fixed message, sends nothing', async () => {
    mockQueue.add(newRow());
    mockQueue.claimDue = async () => ({ data: null as unknown as Row[], error: new Error('x') as unknown as null });
    await expect(drainIssueReportOutbox()).rejects.toThrow('Issue report outbox claim failed');
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe('D-13: audit (§17, RC-9)', () => {
  it('one logAndFlush at the end with EMAILED then EMAIL_FAILED, exactly the §17 details, no code', async () => {
    const ok = newRow();
    const bad = newRow();
    mockQueue.add(ok);
    mockQueue.add(bad);
    mockSend.mockResolvedValueOnce(sentOk()).mockResolvedValueOnce({ sent: false, provider: 'none', blocked: 'invalid_recipient' });
    await drainIssueReportOutbox();
    expect(mockLogAndFlush).toHaveBeenCalledTimes(1);
    const [entries, , context] = mockLogAndFlush.mock.calls[0] as [Array<Record<string, unknown>>, unknown, Record<string, string>];
    expect(context.reason).toBe('issue report outbox drain');
    expect(entries).toEqual([
      {
        action: 'BOS_ISSUE_REPORT_EMAILED',
        entityType: 'issue_report',
        entityId: ok.report_id,
        userId: OWNER,
        resourceName: 'R-7K3M9Q2T',
        details: { reference: 'R-7K3M9Q2T', outbox_id: ok.id, kind: 'support_email', attempts: 1 },
        severity: 'info',
      },
      {
        action: 'BOS_ISSUE_REPORT_EMAIL_FAILED',
        entityType: 'issue_report',
        entityId: bad.report_id,
        userId: OWNER,
        resourceName: 'R-7K3M9Q2T',
        details: { reference: 'R-7K3M9Q2T', outbox_id: bad.id, kind: 'support_email', attempts: 1 },
        severity: 'warning',
      },
    ]);
    const text = JSON.stringify(entries);
    expect(text).not.toContain('blocked');
    expect(text).not.toContain('error_code');
    expect(text).not.toContain('@');
  });

  it('a run with nothing to audit still calls the flush with an empty list (a no-op by contract)', async () => {
    await drainIssueReportOutbox();
    expect(auditEntries()).toEqual([]);
  });
});

describe('D-14 / D-15: sources', () => {
  // No regex in this block: lib/ is scanned by Tailwind, so the scans are written with plain string calls.
  const LF = String.fromCharCode(10);
  const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), 'utf8');
  /** Source with block and line comments removed (a line comment only where `//` is not part of `://`). */
  const codeOf = (source: string): string => {
    let out = '';
    let i = 0;
    while (i < source.length) {
      if (source.startsWith('/*', i)) {
        const end = source.indexOf('*/', i + 2);
        i = end < 0 ? source.length : end + 2;
      } else if (source.startsWith('//', i) && source[i - 1] !== ':') {
        const end = source.indexOf(LF, i);
        i = end < 0 ? source.length : end;
      } else {
        out += source[i];
        i += 1;
      }
    }
    return out;
  };
  const exportsMaxDuration60 = (source: string) =>
    source.split(LF).some((line) => line.trim() === 'export const maxDuration = 60;');
  const DRAIN = 'lib/business-os/issue-reports/issueReportOutboxDrain.ts';

  /*
   * D-14 (flipped by 1.3d; SA RC-3): the drain reads the `support_email` setting through
   * the resolver, exactly once per run, before the claim and outside `deliver`, and still
   * holds no address default. Each check is a function of the source, so the negative
   * controls below can show it fails on planted text.
   */
  const RESOLVER_IMPORT = "import { resolveSupportEmail } from '@/lib/business-os/supportEmail';";
  const CALL = 'resolveSupportEmail(';
  const countOf = (text: string, needle: string) => text.split(needle).length - 1;
  /** Problems with where and how often the resolver is called, on code lines. */
  const resolverCallProblems = (source: string): string[] => {
    const code = codeOf(source);
    const problems: string[] = [];
    if (!code.split(LF).some((line) => line.trim() === RESOLVER_IMPORT)) problems.push('import');
    const calls = countOf(code, CALL);
    if (calls !== 1) {
      problems.push(`calls:${calls}`);
      return problems;
    }
    const at = code.indexOf(CALL);
    const drainStart = code.indexOf('export async function drainIssueReportOutbox(');
    const deliverStart = code.indexOf('async function deliver(');
    if (drainStart < 0 || at < drainStart) problems.push('outside the drain');
    if (deliverStart >= 0 && at > deliverStart) problems.push('after deliver starts');
    const claimAt = code.indexOf('claimDue(');
    if (claimAt < 0 || at > claimAt) problems.push('after claimDue');
    // 1.3c RC-1: `configured` must be probeable with an empty queue, so the read precedes the due check too.
    const hasDueAt = code.indexOf('hasDue(');
    if (hasDueAt < 0 || at > hasDueAt) problems.push('after hasDue');
    return problems;
  };
  /** Banned anywhere, comments included (the DangerZonePanel pin matches comments). */
  const sourceBans = (source: string) => ['supportContact', 'DEFAULT_SUPPORT_EMAIL'].filter((banned) => source.includes(banned));
  /** Banned on code lines. */
  const codeBans = (source: string) => ['process.env', 'getSystemSetting'].filter((banned) => codeOf(source).includes(banned));
  /** No address literal: with the module specifiers removed, no "@" is left. */
  const hasAddressLiteral = (source: string) => codeOf(source).split("'@/").join('').includes('@');

  it('D-14: the drain reads the setting through the resolver once, before the due check and the claim, outside deliver', () => {
    expect(resolverCallProblems(read(DRAIN))).toEqual([]);
  });

  it('D-14: the drain names no fallback, reads no environment variable for the address, holds no address literal', () => {
    // (`'support_email'` itself is also the outbox KIND here, so it is not banned in this file.)
    const source = read(DRAIN);
    expect(sourceBans(source)).toEqual([]);
    expect(codeBans(source)).toEqual([]);
    expect(hasAddressLiteral(source)).toBe(false);
  });

  it('D-14 negative controls: each check catches what it pins', () => {
    const source = read(DRAIN);
    const firstCall = 'await resolveSupportEmail(logger, { runnerId })';
    expect(codeOf(source)).toContain(firstCall);

    // A second call in the drain.
    const twice = source.replace(firstCall, `${firstCall}; await resolveSupportEmail(logger)`);
    expect(resolverCallProblems(twice)).toEqual(['calls:2']);

    // The call moved into deliver.
    const inDeliver = source
      .replace(firstCall, 'undefined as never')
      .replace('async function deliver(', 'async function deliver(_x = resolveSupportEmail(logger), ');
    expect(resolverCallProblems(inDeliver)).toEqual(expect.arrayContaining(['after deliver starts', 'after claimDue', 'after hasDue']));

    // No call at all, or only in a comment.
    const commented = source.replace(firstCall, `undefined as never /* ${firstCall} */`);
    expect(resolverCallProblems(commented)).toEqual(['calls:0']);

    // The import gone.
    expect(resolverCallProblems(source.replace(RESOLVER_IMPORT, ''))).toContain('import');

    // The fallback's name in a comment, supportContact, an environment read, a pasted address.
    expect(sourceBans(`${source}${LF}// falls back to DEFAULT_SUPPORT_EMAIL`)).toEqual(['DEFAULT_SUPPORT_EMAIL']);
    expect(sourceBans(`${source}${LF}// see supportContact`)).toEqual(['supportContact']);
    expect(codeBans(`${source}${LF}const x = process.env.SOME_VARIABLE;`)).toEqual(['process.env']);
    expect(hasAddressLiteral(`${source}${LF}const to = 'help@team.example';`)).toBe(true);
  });

  it('D-15: the submit route never names the drain', () => {
    const route = codeOf(read('app/api/business-os/issue-reports/route.ts'));
    expect(route).not.toContain('drainIssueReportOutbox');
    expect(route).not.toContain('issueReportOutboxDrain');
  });

  it('D-15: only the cron route and runQueueDrain.ts name the drain outside its own file and tests', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const relative = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
          walk(relative);
        } else if (
          ['.ts', '.tsx', '.js', '.mjs'].some((ext) => entry.name.endsWith(ext)) &&
          !['.test.ts', '.test.tsx'].some((ext) => entry.name.endsWith(ext))
        ) {
          files.push(relative);
        }
      }
    };
    for (const dir of ['app', 'lib', 'components', 'hooks', 'scripts']) walk(dir);
    expect(files).toContain(DRAIN);
    const callers = files.filter((file) => file !== DRAIN && codeOf(read(file)).includes('drainIssueReportOutbox')).sort();
    expect(callers).toEqual(['app/api/cron/issue-reports/route.ts', 'lib/admin/jobs/runQueueDrain.ts']);
    // runQueueDrain.ts is not a route; its one caller is the Drain now route. Both routes export maxDuration = 60.
    expect(exportsMaxDuration60(read('app/api/cron/issue-reports/route.ts'))).toBe(true);
    expect(exportsMaxDuration60(read('app/api/admin/jobs-queues/drain/route.ts'))).toBe(true);
  });
});

// ── Slice 1.4b: the acknowledgement (workplan §15.4 A-1 to A-13) ──────────

const REFERENCE = 'R-7K3M9Q2T';

/** An acknowledgement row; the support row of the same report, when asked. */
const ackRow = (overrides: Partial<Row> = {}) => newRow({ kind: 'acknowledgement', ...overrides });

/** Put the customer on the allow-list too (the beforeEach list holds the support address only). */
const allowCustomers = (...addresses: string[]) => {
  env.EMAIL_RECIPIENT_ALLOWLIST = [SUPPORT, ...(addresses.length ? addresses : [LOGIN_EMAIL])].join(',');
};

const sendParams = (i = 0) => mockSend.mock.calls[i][0] as Record<string, unknown>;
const linesWith = (message: string) => logged.filter((entry) => entry[2] === message);
const ACK_SENT_LINE = 'Issue report acknowledgement sent';
const ACK_SKIPPED_LINE = 'Issue report acknowledgement skipped';

// Slice 1.4a CR-1 is changed here on purpose (SA code review 1.4a): the 1.4b drain claims
// the acknowledgement kind, and an acknowledgement row goes to the customer, never to support.
describe('CR-1 flipped by 1.4b: both kinds are claimed, and each goes to its own recipient', () => {
  it('a support row and an acknowledgement row of one report: one claim of both kinds, two sends, support to support, acknowledgement to the account', async () => {
    allowCustomers();
    const support = newRow();
    const acknowledgement = ackRow({ report_id: support.report_id });
    mockQueue.add(support);
    mockQueue.add(acknowledgement);

    const result = await drainIssueReportOutbox();

    expect(mockQueue.claimCalls.map((call) => call.kinds)).toEqual([['support_email', 'acknowledgement']]);
    expect(mockQueue.hasDueCalls).toBe(0);
    expect(result).toMatchObject({ claimed: 2, sent: 2, configured: 1, notConfigured: 0 });
    const byKey = new Map(mockSend.mock.calls.map((call) => [(call[0] as { idempotencyKey: string }).idempotencyKey, call[0] as Record<string, unknown>]));
    expect(byKey.get(support.idempotency_key)).toMatchObject({ to: [SUPPORT], replyTo: LOGIN_EMAIL });
    expect(byKey.get(acknowledgement.idempotency_key)).toMatchObject({ to: [LOGIN_EMAIL], replyTo: SUPPORT });
    expect(mockQueue.get(support.id).status).toBe('sent');
    expect(mockQueue.get(acknowledgement.id).status).toBe('sent');
  });
});

describe('A-1: the acknowledgement, English and Hebrew', () => {
  it.each([
    ['en', 'en'],
    ['he', 'he'],
  ] as const)('profile language %s: one send to the account, replyTo the support address, the row key, redacted, no ownerUserId; ACKNOWLEDGED with the four details', async (stored, rendered) => {
    allowCustomers();
    mockFindLanguage.mockResolvedValue({ data: stored, error: null });
    const row = ackRow();
    mockQueue.add(row);

    const result = await drainIssueReportOutbox();

    expect(result).toMatchObject({ claimed: 1, sent: 1, failed: 0, retried: 0, skipped: 0 });
    expect(mockSend).toHaveBeenCalledTimes(1);
    const params = sendParams();
    expect(Object.keys(params).sort()).toEqual(
      ['from', 'html', 'idempotencyKey', 'kind', 'redactRecipientInLogs', 'replyTo', 'subject', 'text', 'timeoutMs', 'to'].sort()
    );
    const expected = renderIssueReportAcknowledgementEmail({ reference: REFERENCE, supportEmail: SUPPORT, language: rendered });
    expect(params).toEqual({
      kind: 'transactional',
      to: [LOGIN_EMAIL],
      from: `AgentPilot <${SENDER}>`,
      replyTo: SUPPORT,
      subject: expected.subject,
      html: expected.html,
      text: expected.text,
      idempotencyKey: row.idempotency_key,
      timeoutMs: ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS,
      redactRecipientInLogs: true,
    });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'sent', external_ref: 'msg_1' });
    expect(auditEntries()).toEqual([
      {
        action: 'BOS_ISSUE_REPORT_ACKNOWLEDGED',
        entityType: 'issue_report',
        entityId: row.report_id,
        userId: OWNER,
        resourceName: REFERENCE,
        details: { reference: REFERENCE, outbox_id: row.id, kind: 'acknowledgement', attempts: 1 },
        severity: 'info',
      },
    ]);
    // A-10: the sent line carries the kind and the three language fields.
    const sentLines = linesWith(ACK_SENT_LINE);
    expect(sentLines).toHaveLength(1);
    expect(sentLines[0][0]).toBe('info');
    expect(sentLines[0][1]).toMatchObject({
      kind: 'acknowledgement',
      outboxId: row.id,
      reportId: row.report_id,
      userId: OWNER,
      reference: REFERENCE,
      outcome: 'sent',
      language: rendered,
      languageResolved: stored,
      languageSource: 'business_profiles',
    });
  });
});

describe('A-2: the language (RC-6, D-6, Q-B2)', () => {
  beforeEach(() => allowCustomers());

  const runOne = async () => {
    const row = ackRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    return { row, result };
  };
  const sentLine = () => linesWith(ACK_SENT_LINE)[0]?.[1] as Record<string, unknown> | undefined;
  const htmlLang = () => {
    const html = sendParams().html as string;
    return { he: html.includes('lang="he"'), rtl: html.includes('dir="rtl"') };
  };

  it('profile he beats a preference of en, and the preference is never read', async () => {
    mockFindPreferredLanguage.mockResolvedValue({ data: 'en', error: null });
    mockFindLanguage.mockResolvedValue({ data: 'he', error: null });
    await runOne();
    expect(mockFindLanguage).toHaveBeenCalledWith(OWNER);
    expect(mockFindPreferredLanguage).not.toHaveBeenCalled();
    expect(htmlLang()).toEqual({ he: true, rtl: true });
    expect(sentLine()).toMatchObject({ language: 'he', languageResolved: 'he', languageSource: 'business_profiles' });
  });

  it.each([null, '', 'fr'])('profile %p (no usable value): the preference decides, he', async (profile) => {
    mockFindLanguage.mockResolvedValue({ data: profile, error: null });
    mockFindPreferredLanguage.mockResolvedValue({ data: 'he', error: null });
    await runOne();
    expect(mockFindPreferredLanguage).toHaveBeenCalledWith(OWNER);
    expect(sentLine()).toMatchObject({ language: 'he', languageResolved: 'he', languageSource: 'user_preferences' });
  });

  it('es is written in English, logged languageResolved es (Q-B2)', async () => {
    mockFindLanguage.mockResolvedValue({ data: 'es', error: null });
    await runOne();
    expect(htmlLang()).toEqual({ he: false, rtl: false });
    expect(sendParams().subject).toBe(`We got your report (${REFERENCE})`);
    expect(sentLine()).toMatchObject({ language: 'en', languageResolved: 'es', languageSource: 'business_profiles' });
  });

  it('nothing stored in either column: English, source default', async () => {
    mockFindLanguage.mockResolvedValue({ data: null, error: null });
    mockFindPreferredLanguage.mockResolvedValue({ data: null, error: null });
    await runOne();
    expect(sentLine()).toMatchObject({ language: 'en', languageResolved: 'en', languageSource: 'default' });
  });

  it('a profile read error: retryable read_failed, no send, the preference not read (never a silent English fallback)', async () => {
    mockFindLanguage.mockResolvedValue({ data: null, error: new Error('db down') });
    const { row, result } = await runOne();
    expect(result).toMatchObject({ retried: 1, sent: 0 });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockFindPreferredLanguage).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', error_message: 'read_failed' });
    expect(auditEntries()).toEqual([]);
  });

  it('a preference read error when the preference decides: retryable read_failed, no send', async () => {
    mockFindLanguage.mockResolvedValue({ data: null, error: null });
    mockFindPreferredLanguage.mockResolvedValue({ data: null, error: new Error('db down') });
    const { row, result } = await runOne();
    expect(result).toMatchObject({ retried: 1, sent: 0 });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', error_message: 'read_failed' });
  });

  it('a preference that would error has no effect when the profile decides', async () => {
    mockFindLanguage.mockResolvedValue({ data: 'en', error: null });
    mockFindPreferredLanguage.mockResolvedValue({ data: null, error: new Error('db down') });
    const { row, result } = await runOne();
    expect(result).toMatchObject({ sent: 1, retried: 0 });
    expect(mockQueue.get(row.id).status).toBe('sent');
  });

  it('a language read error on the last attempt dead-letters with ACKNOWLEDGEMENT_FAILED', async () => {
    mockFindLanguage.mockResolvedValue({ data: null, error: new Error('db down') });
    const row = ackRow({ attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS - 1 });
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result.deadLettered).toBe(1);
    expect(auditEntries().map((entry) => entry.action)).toEqual(['BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED']);
  });
});

describe('A-3: no usable account email: skipped, no send, no audit, no language read (D-2, D-3)', () => {
  it.each([
    ['email null (a phone-only account)', null, 'no_account_email'],
    ['email blank', '   ', 'no_account_email'],
    ['a closed account placeholder on .invalid', 'deleted-r1@deleted.invalid', 'account_closed'],
  ] as const)('%s → skipped %s', async (_label, email, reason) => {
    allowCustomers();
    mockFindIdentity.mockImplementation(async (id: string) => ({ data: { id, email, createdAt: null }, error: null }));
    const row = ackRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ claimed: 1, skipped: 1, sent: 0 });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockFindLanguage).not.toHaveBeenCalled();
    expect(mockFindPreferredLanguage).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'skipped', skip_reason: reason });
    expect(auditEntries()).toEqual([]);
    const lines = linesWith(ACK_SKIPPED_LINE);
    expect(lines).toHaveLength(1);
    expect(lines[0][0]).toBe('info');
    expect(lines[0][1]).toMatchObject({ kind: 'acknowledgement', outcome: 'skipped', errorCode: reason });
    expect(JSON.stringify(logged)).not.toContain('deleted.invalid');
  });
});

// QA-1 (QA 1.4b): a read error on an acknowledgement row is retried, never closed as skipped,
// so a passing database blip cannot quietly drop the customer's acknowledgement.
describe('QA-1: read errors on an acknowledgement row are retryable (read_failed)', () => {
  beforeEach(() => allowCustomers());

  it('a report read error: retried 1, pending with read_failed, no identity read, no send, no audit', async () => {
    mockFindReport.mockResolvedValue({ data: null, error: new Error('db down') });
    const row = ackRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ claimed: 1, retried: 1, skipped: 0, sent: 0, failed: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', error_message: 'read_failed', skip_reason: null });
    expect(mockFindIdentity).not.toHaveBeenCalled();
    expect(mockFindLanguage).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(auditEntries()).toEqual([]);
  });

  it('an identity read error: retried 1, pending with read_failed, no language read, no send, no audit', async () => {
    mockFindIdentity.mockResolvedValue({ data: null, error: new Error('auth down') });
    const row = ackRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ claimed: 1, retried: 1, skipped: 0, sent: 0, failed: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', error_message: 'read_failed', skip_reason: null });
    expect(mockFindIdentity).toHaveBeenCalledWith(OWNER);
    expect(mockFindLanguage).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(auditEntries()).toEqual([]);
  });
});

// QA-5 (QA 1.4b): the support email's log messages are the 1.3 strings, which the §13.1 DevOps
// log searches key on. Each outcome is driven once and its message pinned exactly.
describe('QA-5: the support email log messages are pinned', () => {
  const messages = () => logged.map((entry) => entry[2]);
  const runSupport = async (setUp: () => void, overrides: Partial<Row> = {}) => {
    logged.length = 0;
    setUp();
    mockQueue = new FakeQueue();
    mockQueue.add(newRow(overrides));
    await drainIssueReportOutbox();
    return messages();
  };

  it('sent, refused, retried, dead-lettered, skipped, not configured', async () => {
    expect(await runSupport(() => undefined)).toContain('Issue report support email sent');
    expect(await runSupport(() => mockSend.mockResolvedValueOnce({ sent: false, provider: 'none', blocked: 'invalid_recipient' }))).toContain(
      'Issue report support email refused; closed as failed'
    );
    expect(await runSupport(() => mockSend.mockResolvedValueOnce({ sent: false, provider: 'resend', providerStatus: 503 }))).toContain(
      'Issue report support email will be retried'
    );
    expect(
      await runSupport(() => mockSend.mockResolvedValueOnce({ sent: false, provider: 'resend', providerStatus: 503 }), {
        attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS - 1,
      })
    ).toContain('Issue report support email dead-lettered');
    expect(await runSupport(() => mockFindReport.mockResolvedValueOnce({ data: null, error: null }))).toContain('Issue report support email skipped');
    expect(await runSupport(() => delete env.RESEND_FROM_EMAIL)).toContain(
      'Issue report support email is not configured; due reports wait in the outbox'
    );
    // The sender stays unset; nothing of either kind is due now.
    mockQueue = new FakeQueue();
    logged.length = 0;
    await drainIssueReportOutbox();
    expect(messages()).toContain('Issue report support email is not configured; nothing waits');
    expect(messages()).toContain('Issue report acknowledgement is not configured; nothing waits');
  });
});

describe('A-4: the allow-list refuses the customer (D-5, RC-9)', () => {
  it('skipped recipient_not_allowlisted, no send, no language read, no audit, logged at warn', async () => {
    // beforeEach: the list holds the support address only, so the customer is refused.
    const row = ackRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 1, claimed: 1, skipped: 1, sent: 0, failed: 0 });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockFindLanguage).not.toHaveBeenCalled();
    expect(mockFindPreferredLanguage).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'skipped', skip_reason: 'recipient_not_allowlisted' });
    expect(auditEntries()).toEqual([]);
    const lines = linesWith(ACK_SKIPPED_LINE);
    expect(lines).toHaveLength(1);
    expect(lines[0][0]).toBe('warn');
    expect(lines[0][1]).toMatchObject({ kind: 'acknowledgement', errorCode: 'recipient_not_allowlisted' });
  });

  it('on the production target with no allow-list variable the guard is off, so the acknowledgement is sent', async () => {
    env.VERCEL_ENV = 'production';
    delete env.EMAIL_RECIPIENT_ALLOWLIST;
    const row = ackRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ sent: 1 });
    expect(sendParams()).toMatchObject({ to: [LOGIN_EMAIL] });
  });
});

describe('A-5: readiness per kind (D-7, Option W)', () => {
  const alerts = () => logged.filter((entry) => (entry[1] as Record<string, unknown> | undefined)?.alert === true);

  it('the support address refused by the allow-list: acknowledgements are claimed and sent, support rows wait unspent, amber', async () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = LOGIN_EMAIL;
    const support = newRow();
    const acknowledgement = ackRow({ report_id: support.report_id });
    mockQueue.add(support);
    mockQueue.add(acknowledgement);

    const result = await drainIssueReportOutbox();

    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 1, sent: 1 });
    expect(mockQueue.hasDueKinds).toEqual([['support_email']]);
    expect(mockQueue.claimCalls.map((call) => call.kinds)).toEqual([['acknowledgement']]);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(sendParams()).toMatchObject({ to: [LOGIN_EMAIL], replyTo: SUPPORT, idempotencyKey: acknowledgement.idempotency_key });
    expect(mockQueue.get(support.id)).toMatchObject({ status: 'pending', attempts: 0 });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0][1]).toMatchObject({ kind: 'support_email', code: 'issue_report_support_address_not_allowlisted', dueCheck: 'due' });
  });

  it('an unreadable setting (Option W): neither kind is claimed, one alert per due kind, attempts unspent', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: { code: '42P01', message: 'relation does not exist' } });
    allowCustomers();
    const support = newRow();
    const acknowledgement = ackRow({ report_id: support.report_id });
    mockQueue.add(support);
    mockQueue.add(acknowledgement);

    const result = await drainIssueReportOutbox();

    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    expect(mockQueue.claimCalls).toEqual([]);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.hasDueKinds).toEqual([['support_email'], ['acknowledgement']]);
    expect(alerts().map((entry) => entry[1])).toEqual([
      expect.objectContaining({ kind: 'support_email', code: 'issue_report_support_address_unreadable', dueCheck: 'due' }),
      expect.objectContaining({ kind: 'acknowledgement', code: 'issue_report_support_address_unreadable', dueCheck: 'due' }),
    ]);
    expect(mockQueue.get(support.id)).toMatchObject({ status: 'pending', attempts: 0 });
    expect(mockQueue.get(acknowledgement.id)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('an unreadable setting with only an acknowledgement due: its own alert, the support kind quiet', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: { code: '42P01', message: 'relation does not exist' } });
    mockQueue.add(ackRow());
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ notConfigured: 1, claimed: 0 });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0][1]).toMatchObject({ kind: 'acknowledgement', code: 'issue_report_support_address_unreadable' });
    expect(logged.filter((entry) => entry[0] === 'info').map((entry) => (entry[1] as Record<string, unknown>).kind)).toEqual(['support_email']);
  });

  it('an unset sender: nothing is claimed', async () => {
    delete env.RESEND_FROM_EMAIL;
    allowCustomers();
    mockQueue.add(newRow());
    mockQueue.add(ackRow());
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    expect(mockQueue.claimCalls).toEqual([]);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe('A-6: one read of the setting per run for a mixed batch (1.3d D-16 kept)', () => {
  it('two support rows and two acknowledgements: getByKey once, four sends', async () => {
    allowCustomers();
    for (const row of [newRow(), ackRow(), newRow(), ackRow()]) mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result.sent).toBe(4);
    expect(mockGetByKey.mock.calls).toEqual([['support_email']]);
  });
});

describe('A-7: send once', () => {
  it('two concurrent drains over a mixed batch send each row once, each with its own key', async () => {
    allowCustomers();
    const rows = [newRow(), ackRow(), newRow(), ackRow()];
    rows.forEach((row) => mockQueue.add(row));
    mockSend.mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return sentOk();
    });
    const [a, b] = await Promise.all([drainIssueReportOutbox(), drainIssueReportOutbox()]);
    expect(mockSend).toHaveBeenCalledTimes(4);
    const keys = mockSend.mock.calls.map((call) => (call[0] as { idempotencyKey: string }).idempotencyKey).sort();
    expect(keys).toEqual(rows.map((row) => row.idempotency_key).sort());
    expect(a.sent + b.sent).toBe(4);
    for (const row of rows) expect(mockQueue.get(row.id).status).toBe('sent');
  });

  it('a reaped acknowledgement row is retried only with its own key', async () => {
    allowCustomers();
    const row = ackRow();
    mockQueue.add(row);
    mockSend.mockImplementationOnce(() => new Promise(() => undefined));
    void drainIssueReportOutbox();
    for (let i = 0; i < 40 && mockSend.mock.calls.length === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(mockSend).toHaveBeenCalledTimes(1);

    mockQueue.clock += (ISSUE_REPORT_DRAIN_LEASE_SECONDS + 1) * 1000;
    expect((await drainIssueReportOutbox()).reaped).toBe(1);
    mockQueue.clock += 61 * 1000;
    mockSend.mockResolvedValue(sentOk('msg_2'));
    expect((await drainIssueReportOutbox()).sent).toBe(1);
    const [first, second] = mockSend.mock.calls.map((call) => (call[0] as { idempotencyKey: string }).idempotencyKey);
    expect(first).toBe(row.idempotency_key);
    expect(second).toBe(row.idempotency_key);
    // QA-2 (1.4b): the payload under the key is the same on the retry, field by field.
    const payloadOf = (i: number) => {
      const { to, from, replyTo, subject, html, text, idempotencyKey } = mockSend.mock.calls[i][0] as Record<string, unknown>;
      return { to, from, replyTo, subject, html, text, idempotencyKey };
    };
    expect(payloadOf(1)).toEqual(payloadOf(0));
    expect(payloadOf(0)).toMatchObject({ to: [LOGIN_EMAIL], replyTo: SUPPORT, idempotencyKey: row.idempotency_key });
  });

  it('a retryable failure on the last attempt dead-letters, with ACKNOWLEDGEMENT_FAILED', async () => {
    allowCustomers();
    const row = ackRow({ attempts: ISSUE_REPORT_DRAIN_MAX_ATTEMPTS - 1 });
    mockQueue.add(row);
    mockSend.mockResolvedValue({ sent: false, provider: 'resend', providerStatus: 503 });
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ deadLettered: 1, retried: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'failed', error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER });
    expect(auditEntries().map((entry) => entry.action)).toEqual(['BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED']);
  });
});

describe('A-8: a final refusal closes the row failed, ACKNOWLEDGEMENT_FAILED with no code (RC-9)', () => {
  it.each([
    ['a transport block (the backstop)', { blocked: 'recipient_not_allowlisted' }, 'blocked: recipient_not_allowlisted'],
    ['an idempotency conflict', { providerStatus: 422, providerErrorCode: 'invalid_idempotent_request' }, 'idempotency_conflict'],
  ])('%s', async (_label, extra, code) => {
    allowCustomers();
    const row = ackRow();
    mockQueue.add(row);
    mockSend.mockResolvedValue({ sent: false, provider: 'resend', ...extra });
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ failed: 1, retried: 0, sent: 0 });
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'failed', error_message: code });
    const entries = auditEntries();
    expect(entries).toEqual([
      {
        action: 'BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED',
        entityType: 'issue_report',
        entityId: row.report_id,
        userId: OWNER,
        resourceName: REFERENCE,
        details: { reference: REFERENCE, outbox_id: row.id, kind: 'acknowledgement', attempts: 1 },
        severity: 'warning',
      },
    ]);
    const text = JSON.stringify(entries);
    expect(text).not.toContain('blocked');
    expect(text).not.toContain('idempotency');
    expect(text).not.toContain('@');
  });
});

describe('A-9: tenant isolation (CO-5, RC-7)', () => {
  const identities: Record<string, string> = { [OWNER]: LOGIN_EMAIL, [OTHER_OWNER]: SECOND_LOGIN };
  beforeEach(() => {
    allowCustomers(LOGIN_EMAIL, SECOND_LOGIN);
    mockFindIdentity.mockImplementation(async (id: string) => ({ data: { id, email: identities[id] ?? null, createdAt: null }, error: null }));
  });

  it("rows of two accounts: each acknowledgement goes to its own account's address, and every read gets the claimed row's own ids", async () => {
    mockFindLanguage.mockImplementation(async (id: string) => ({ data: id === OWNER ? 'he' : 'en', error: null }));
    const mine = ackRow({ user_id: OWNER });
    const theirs = ackRow({ user_id: OTHER_OWNER });
    mockQueue.add(mine);
    mockQueue.add(theirs);
    await drainIssueReportOutbox();

    const byKey = new Map(mockSend.mock.calls.map((call) => [(call[0] as { idempotencyKey: string }).idempotencyKey, call[0] as Record<string, unknown>]));
    expect(byKey.get(mine.idempotency_key)).toMatchObject({ to: [LOGIN_EMAIL] });
    expect((byKey.get(mine.idempotency_key)?.html as string).includes('lang="he"')).toBe(true);
    expect(byKey.get(theirs.idempotency_key)).toMatchObject({ to: [SECOND_LOGIN] });
    expect((byKey.get(theirs.idempotency_key)?.html as string).includes('lang="en"')).toBe(true);
    expect(mockFindReport.mock.calls).toEqual([
      [mine.report_id, OWNER],
      [theirs.report_id, OTHER_OWNER],
    ]);
    expect(mockFindIdentity.mock.calls).toEqual([[OWNER], [OTHER_OWNER]]);
    expect(mockFindLanguage.mock.calls).toEqual([[OWNER], [OTHER_OWNER]]);
  });

  it("RC-7: a row whose user_id is not its report's owner is skipped report_missing, with no identity read and no send", async () => {
    // The report belongs to OWNER; the row claims OTHER_OWNER. findByIdForUser filters both ids, so it finds nothing.
    const reportOwner: Record<string, string> = {};
    const row = ackRow({ user_id: OTHER_OWNER });
    reportOwner[row.report_id] = OWNER;
    mockFindReport.mockImplementation(async (reportId: string, userId: string) => ({
      data: reportOwner[reportId] === userId ? reportFor(reportId, userId) : null,
      error: null,
    }));
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ skipped: 1, sent: 0 });
    expect(mockFindReport).toHaveBeenCalledWith(row.report_id, OTHER_OWNER);
    expect(mockFindIdentity).not.toHaveBeenCalled();
    expect(mockFindLanguage).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'skipped', skip_reason: 'report_missing' });
  });

  it('RC-7: the identity read is reached only after the report read, and only with the row user_id', async () => {
    const order: string[] = [];
    mockFindReport.mockImplementation(async (reportId: string, userId: string) => {
      order.push(`report:${userId}`);
      return { data: reportFor(reportId, userId), error: null };
    });
    mockFindIdentity.mockImplementation(async (id: string) => {
      order.push(`identity:${id}`);
      return { data: { id, email: identities[id] ?? null, createdAt: null }, error: null };
    });
    mockFindLanguage.mockImplementation(async (id: string) => {
      order.push(`language:${id}`);
      return { data: 'en', error: null };
    });
    mockQueue.add(ackRow({ user_id: OTHER_OWNER }));
    await drainIssueReportOutbox();
    expect(order).toEqual([`report:${OTHER_OWNER}`, `identity:${OTHER_OWNER}`, `language:${OTHER_OWNER}`]);
  });

  // SA CR-B1 (1.4b code review): the rows are CREATED (not only added) in this order, because the
  // fake claims by created_at. Each acknowledgement then follows a support row: A's follows B's,
  // B's follows A's, so a value carried from a support row into the next acknowledgement is caught
  // in both directions. The send order is pinned so the test cannot become order-vacuous again.
  it("RC-7 crossed fixtures: each acknowledgement goes to its own account, never to the other account's support replyTo", async () => {
    const supportOfB = newRow({ user_id: OTHER_OWNER });
    const ackOfA = ackRow({ user_id: OWNER });
    const supportOfA = newRow({ user_id: OWNER });
    const ackOfB = ackRow({ user_id: OTHER_OWNER });
    // Added in reverse, to show that only creation order decides the processing order.
    for (const row of [ackOfB, supportOfA, ackOfA, supportOfB]) mockQueue.add(row);

    const result = await drainIssueReportOutbox();

    expect(result).toMatchObject({ claimed: 4, sent: 4 });
    const params = mockSend.mock.calls.map((call) => call[0] as { idempotencyKey: string; to: string[]; replyTo?: string });
    expect(params.map((p) => p.idempotencyKey)).toEqual([
      supportOfB.idempotency_key,
      ackOfA.idempotency_key,
      supportOfA.idempotency_key,
      ackOfB.idempotency_key,
    ]);
    const [sB, aA, sA, aB] = params;
    expect(sB).toMatchObject({ to: [SUPPORT], replyTo: SECOND_LOGIN });
    expect(sA).toMatchObject({ to: [SUPPORT], replyTo: LOGIN_EMAIL });
    expect(aA.to).toEqual([LOGIN_EMAIL]);
    expect(aA.to).not.toContain(sB.replyTo);
    expect(aB.to).toEqual([SECOND_LOGIN]);
    expect(aB.to).not.toContain(sA.replyTo);
    expect(aA.replyTo).toBe(SUPPORT);
    expect(aB.replyTo).toBe(SUPPORT);
  });
});

describe('A-12 (RC-8): the acknowledgement-only not-ready branch', () => {
  it('support ready, acknowledgement forced not ready with one due: the support email is sent, the acknowledgement waits with its own alert', async () => {
    mockAcknowledgementConfigOverride = () => ({ ok: false, code: 'issue_report_sender_unset' });
    const support = newRow();
    const acknowledgement = ackRow({ report_id: support.report_id });
    mockQueue.add(support);
    mockQueue.add(acknowledgement);

    const result = await drainIssueReportOutbox();

    expect(result).toMatchObject({ configured: 1, notConfigured: 1, claimed: 1, sent: 1 });
    expect(mockQueue.hasDueKinds).toEqual([['acknowledgement']]);
    expect(mockQueue.claimCalls.map((call) => call.kinds)).toEqual([['support_email']]);
    expect(sendParams()).toMatchObject({ to: [SUPPORT] });
    expect(mockQueue.get(acknowledgement.id)).toMatchObject({ status: 'pending', attempts: 0 });
    const alertLines = logged.filter((entry) => (entry[1] as Record<string, unknown> | undefined)?.alert === true);
    expect(alertLines).toHaveLength(1);
    expect(alertLines[0][1]).toMatchObject({ kind: 'acknowledgement', code: 'issue_report_sender_unset', dueCheck: 'due' });
    expect(alertLines[0][2]).toBe('Issue report acknowledgement is not configured; due acknowledgements wait in the outbox');
  });
});

describe('A-13 (RC-11): the dispatch is exhaustive', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'lib/business-os/issue-reports/issueReportOutboxDrain.ts'), 'utf8');

  it('the drain dispatches with a switch on row.kind and a never check; DRAIN_KINDS lists both kinds', () => {
    expect(source).toContain('switch (row.kind) {');
    expect(source).toContain('const unhandled: never = row.kind;');
    expect(source).toContain("const DRAIN_KINDS: readonly IssueReportOutboxKind[] = ['support_email', 'acknowledgement'];");
  });

  it('a row of a kind with no branch throws inside the row and is left processing for the reaper', async () => {
    const row = newRow({ kind: 'customer_notice' as unknown as Row['kind'] });
    mockQueue.add(row);
    // The fake claims only the kinds passed, so widen this one claim to include the unknown kind.
    const realClaim = mockQueue.claimDue.bind(mockQueue);
    mockQueue.claimDue = (runnerId: string, batch: number, kinds: string[]) => realClaim(runnerId, batch, [...kinds, 'customer_notice']);
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ claimed: 1, sent: 0 });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id).status).toBe('processing');
    expect(logged.some((entry) => entry[2] === 'Issue report outbox row threw; leaving it to the reaper')).toBe(true);
  });
});

// Admin side workplan D-21, F.1: the one link to the admin report page.
describe('D-9: the admin report link (D-21)', () => {
  it('the support email links to this report on the admin page, by reference only, the same on every attempt', async () => {
    const row = newRow();
    mockQueue.add(row);
    await drainIssueReportOutbox();
    const params = mockSend.mock.calls[0][0] as Record<string, unknown>;
    const line = (params.text as string).split('\n').find((text) => text.startsWith(`${ISSUE_REPORT_SUPPORT_COPY.openReport}: `));
    expect(line).toBeDefined();
    expect(line?.endsWith('/admin/issue-reports?report=' + REFERENCE)).toBe(true);
    expect(line).not.toMatch(/token|signed|user_id|report_id/i);
    expect((params.html as string).match(/<a /g)).toHaveLength(1);
  });
});

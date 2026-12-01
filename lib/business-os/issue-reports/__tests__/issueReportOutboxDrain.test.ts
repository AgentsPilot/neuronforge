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
 */

import * as fs from 'fs';
import * as path from 'path';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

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
import type { IssueReportOutboxRow } from '@/lib/repositories/types';

// ── The fake queue ─────────────────────────────────────────────────────────

type Row = IssueReportOutboxRow;
type Write = { method: string; id: string; runnerId: string; ok: boolean };

class FakeQueue {
  rows = new Map<string, Row>();
  clock = Date.parse('2026-11-30T12:00:00.000Z');
  claimCalls: Array<{ runnerId: string; batch: number; kinds: string[] }> = [];
  hasDueCalls = 0;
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
const ENV_NAMES = ['VERCEL_ENV', 'BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL', 'RESEND_FROM_EMAIL', 'EMAIL_RECIPIENT_ALLOWLIST'];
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
  env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = SUPPORT;
  env.RESEND_FROM_EMAIL = `AgentPilot <${SENDER}>`;
  env.EMAIL_RECIPIENT_ALLOWLIST = SUPPORT;
  mockSend.mockResolvedValue(sentOk());
  mockLogAndFlush.mockResolvedValue(undefined);
  mockFindReport.mockImplementation(async (reportId: string, userId: string) => ({ data: reportFor(reportId, userId), error: null }));
  mockFindIdentity.mockImplementation(async (id: string) => ({ data: { id, email: LOGIN_EMAIL, createdAt: null }, error: null }));
});

// D-12: no line of any test holds the message, the page, the login email, the support address
// or the subject (QA 1.3c EC-3: the reference alone may be logged, the subject line never).
const SUBJECT = 'Problem report R-7K3M9Q2T (bug)';
afterEach(() => {
  const text = JSON.stringify(logged);
  for (const sentinel of [MESSAGE_SENTINEL, 'PAGE-SENTINEL', LOGIN_EMAIL, SUPPORT, 'support-desk', SUBJECT, 'Problem report R-']) {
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

describe('D-5: the unset destination (CR-2, RC-1, RC-2)', () => {
  const NOT_READY: Array<[string, () => void, string]> = [
    ['an unset address', () => delete env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL, 'issue_report_support_address_unset'],
    ['an invalid address', () => (env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = 'Support <support-desk@team.example>'), 'issue_report_support_address_invalid'],
    ['an address the allow-list refuses', () => (env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example'), 'issue_report_support_address_not_allowlisted'],
    ['an unset sender', () => delete env.RESEND_FROM_EMAIL, 'issue_report_sender_unset'],
  ];

  it.each(NOT_READY)('%s with a due row: no claim, no send, attempts untouched, one alert line, amber', async (_label, breakIt, code) => {
    breakIt();
    const row = newRow();
    mockQueue.add(row);
    const result = await drainIssueReportOutbox();
    expect(mockQueue.claimCalls).toEqual([]);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockQueue.get(row.id)).toMatchObject({ status: 'pending', attempts: 0 });
    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    const alerts = logged.filter((entry) => entry[0] === 'error');
    expect(alerts).toHaveLength(1);
    expect(alerts[0][1]).toMatchObject({ code, alert: true });
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it.each(NOT_READY)('%s with nothing due: one info line, green, no alert (RC-1)', async (_label, breakIt, code) => {
    breakIt();
    // Waiting, but not due yet.
    mockQueue.add(newRow({ next_attempt_at: new Date(mockQueue.clock + 60_000).toISOString() }));
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 0, notConfigured: 0 });
    expect(logged.filter((entry) => entry[0] === 'error')).toEqual([]);
    const info = logged.filter((entry) => entry[0] === 'info');
    expect(info).toHaveLength(1);
    expect(info[0][1]).toMatchObject({ code });
    expect(mockQueue.hasDueCalls).toBe(1);
  });

  it('QA 1.3c EC-1 (a): a failed due check while not configured alerts and reports notConfigured 1, claiming nothing', async () => {
    delete env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL;
    mockQueue.add(newRow());
    mockQueue.hasDue = async () => {
      mockQueue.hasDueCalls += 1;
      return { data: null as unknown as boolean, error: new Error('db down') as unknown as null };
    };
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 0, notConfigured: 1, claimed: 0 });
    expect(mockQueue.claimCalls).toEqual([]);
    expect(mockSend).not.toHaveBeenCalled();
    const alerts = logged.filter((entry) => entry[0] === 'error');
    expect(alerts).toHaveLength(1);
    expect(alerts[0][1]).toMatchObject({ code: 'issue_report_support_address_unset', alert: true, dueCheck: 'failed' });
  });

  it('a ready configuration reports configured 1, even with an empty queue', async () => {
    const result = await drainIssueReportOutbox();
    expect(result).toMatchObject({ configured: 1, notConfigured: 0, claimed: 0 });
    expect(mockQueue.hasDueCalls).toBe(0);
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
      subject: 'Problem report R-7K3M9Q2T (bug)',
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

  it('D-14: the drain never reads a customer-facing support address and has no address default', () => {
    const code = codeOf(read(DRAIN));
    // (`'support_email'` itself is the outbox KIND here; the setting of that name is pinned out of the
    // config reader by its own D-14 test in issueReportSupportConfig.test.ts.)
    for (const banned of ['supportContact', 'business-os/supportEmail', 'getSystemSetting', 'process.env']) {
      expect(code).not.toContain(banned);
    }
    // No address literal: with the module specifiers removed, no "@" is left.
    expect(code.split("'@/").join('')).not.toContain('@');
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

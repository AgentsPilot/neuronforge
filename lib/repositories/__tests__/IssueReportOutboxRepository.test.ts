/**
 * IssueReportOutboxRepository (issue reporting slice 1.3c; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §9.2, §18.2 O-1 to O-4;
 * SA RC-1, RC-8, RC-13).
 *
 * A recording SupabaseClient is injected through the constructor, so each test
 * pins the exact call: the claim RPC with runner, batch and kinds (O-1), the
 * compare-and-set on id + claimed_by + status 'processing' with
 * `{ count: 'exact' }` and no `.select()` / `.or()` (O-2), the RC-8 code
 * fallback (O-3), and the two-read due check (O-4). `@/lib/supabaseServer` is
 * mocked so the default singleton reaches nothing. No network.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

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

import {
  ISSUE_REPORT_OUTBOX_CLAIM_FUNCTION,
  ISSUE_REPORT_OUTBOX_COLUMNS,
  ISSUE_REPORT_OUTBOX_ERROR,
  ISSUE_REPORT_OUTBOX_FALLBACK_ERROR_CODE,
  ISSUE_REPORT_OUTBOX_REAP_FUNCTION,
  IssueReportOutboxRepository,
  issueReportOutboxRepository,
} from '../IssueReportOutboxRepository';
import {
  ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER,
  ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH,
  isIssueReportOutboxErrorCode,
} from '@/lib/business-os/issue-reports/issueReportOutboxModel';

type Call = { method: string; args: unknown[] };
type Result = { data?: unknown; error: unknown; count?: number | null };

/** A recording client. `results` are handed out one per awaited query, in order. */
function client(...results: Result[]) {
  const calls: Call[] = [];
  let next = 0;
  const take = () => results[Math.min(next++, results.length - 1)] ?? { data: null, error: null };
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'update', 'delete', 'upsert', 'eq', 'in', 'is', 'lte', 'or', 'order', 'limit', 'maybeSingle', 'single']) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => void) => resolve(take());
  const c = {
    from: (table: string) => (calls.push({ method: 'from', args: [table] }), builder),
    rpc: (name: string, params: unknown) => {
      calls.push({ method: 'rpc', args: [name, params] });
      return Promise.resolve(take());
    },
  } as unknown as SupabaseClient;
  return { c, calls };
}

const RUNNER = '33333333-3333-4333-8333-333333333333';
const ROW_ID = '44444444-4444-4444-8444-444444444444';
const REPORT = '55555555-5555-4555-8555-555555555555';
const OWNER = '11111111-1111-4111-8111-111111111111';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: ROW_ID,
    report_id: REPORT,
    user_id: OWNER,
    kind: 'support_email',
    status: 'processing',
    idempotency_key: `issue-report:${ROW_ID}`,
    attempts: 1,
    claimed_by: RUNNER,
    claimed_at: '2026-11-30T10:00:00.000Z',
    next_attempt_at: null,
    error_message: null,
    skip_reason: null,
    external_ref: null,
    sent_at: null,
    created_at: '2026-11-30T09:59:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  logged.length = 0;
});

describe('shape', () => {
  it('exports a singleton and an explicit column list (never *)', () => {
    expect(issueReportOutboxRepository).toBeInstanceOf(IssueReportOutboxRepository);
    expect(ISSUE_REPORT_OUTBOX_COLUMNS).not.toContain('*');
    expect(ISSUE_REPORT_OUTBOX_COLUMNS.split(', ')).toHaveLength(15);
  });

  it('the fallback code fits the column shape itself (RC-8)', () => {
    expect(isIssueReportOutboxErrorCode(ISSUE_REPORT_OUTBOX_FALLBACK_ERROR_CODE)).toBe(true);
  });
});

describe('O-1: claimDue', () => {
  it('calls the claim RPC once with runner, batch and kinds, and returns the parsed rows', async () => {
    const { c, calls } = client({ data: [row()], error: null });
    const result = await new IssueReportOutboxRepository(c).claimDue(RUNNER, 10, ['support_email']);
    expect(calls).toEqual([
      { method: 'rpc', args: [ISSUE_REPORT_OUTBOX_CLAIM_FUNCTION, { p_runner: RUNNER, p_batch: 10, p_kinds: ['support_email'] }] },
    ]);
    expect(result.error).toBeNull();
    expect(result.data).toEqual([row()]);
  });

  it('drops a row that fails the schema, logged by id only', async () => {
    const bad = row({ id: '66666666-6666-4666-8666-666666666666', status: 'weird' });
    const { c } = client({ data: [bad, row()], error: null });
    const result = await new IssueReportOutboxRepository(c).claimDue(RUNNER, 10, ['support_email']);
    expect(result.data).toEqual([row()]);
    const line = logged.find((entry) => entry[0] === 'error');
    expect(line?.[1]).toMatchObject({ outboxId: '66666666-6666-4666-8666-666666666666', code: 'row_shape_refused' });
  });

  it('an RPC error returns { data: null, error } and never throws', async () => {
    const { c } = client({ data: null, error: { code: '42501', message: 'denied', details: 'secret detail' } });
    const result = await new IssueReportOutboxRepository(c).claimDue(RUNNER, 10, ['support_email']);
    expect(result.data).toBeNull();
    expect((result.error as Error & { code?: string }).code).toBe('42501');
    expect(JSON.stringify(logged)).not.toContain('secret detail');
  });

  it.each([
    ['a bad runner id', 'not-a-uuid', 10, ['support_email']],
    ['a zero batch', RUNNER, 0, ['support_email']],
    ['no kinds', RUNNER, 10, []],
    // `acknowledgement` was the unknown kind here until slice 1.4a made it a real one.
    ['an unknown kind', RUNNER, 10, ['customer_notice']],
  ])('refuses %s with zero RPC calls', async (_label, runner, batch, kinds) => {
    const { c, calls } = client({ data: [], error: null });
    const result = await new IssueReportOutboxRepository(c).claimDue(runner as string, batch as number, kinds as never);
    expect(calls).toEqual([]);
    expect((result.error as Error & { code?: string }).code).toBe(ISSUE_REPORT_OUTBOX_ERROR.INVALID);
  });
});

describe('reapStale', () => {
  it('calls the reaper RPC with the lease and maximum, and returns its count', async () => {
    const { c, calls } = client({ data: 2, error: null });
    const result = await new IssueReportOutboxRepository(c).reapStale(90, 5);
    expect(calls).toEqual([{ method: 'rpc', args: [ISSUE_REPORT_OUTBOX_REAP_FUNCTION, { p_lease_seconds: 90, p_max_attempts: 5 }] }]);
    expect(result).toEqual({ data: 2, error: null });
  });

  it('an error returns { data: null, error }', async () => {
    const { c } = client({ data: null, error: { code: '22023', message: 'bad' } });
    const result = await new IssueReportOutboxRepository(c).reapStale(90, 5);
    expect(result.data).toBeNull();
    expect(result.error).not.toBeNull();
  });
});

describe('O-2: every mark* is a compare-and-set on the claimed row', () => {
  const cases: Array<[string, (repo: IssueReportOutboxRepository) => Promise<unknown>, Record<string, unknown>]> = [
    ['markSent', (repo) => repo.markSent(ROW_ID, RUNNER, 'msg_1'), { status: 'sent', external_ref: 'msg_1' }],
    [
      'markRetry',
      (repo) => repo.markRetry(ROW_ID, RUNNER, 'send_failed: 503', '2026-11-30T10:05:00.000Z'),
      { status: 'pending', claimed_by: null, claimed_at: null, next_attempt_at: '2026-11-30T10:05:00.000Z', error_message: 'send_failed: 503' },
    ],
    [
      'markFailed',
      (repo) => repo.markFailed(ROW_ID, RUNNER, ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER),
      { status: 'failed', claimed_by: null, claimed_at: null, error_message: ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER },
    ],
    ['markSkipped', (repo) => repo.markSkipped(ROW_ID, RUNNER, 'report_missing'), { status: 'skipped', skip_reason: 'report_missing' }],
  ];

  it.each(cases)('%s: filters id, claimed_by and status, with count exact, no select, no or', async (_name, act, expected) => {
    const { c, calls } = client({ error: null, count: 1 });
    const result = await act(new IssueReportOutboxRepository(c));
    expect(result).toEqual({ data: true, error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['issue_report_outbox'] });
    expect(calls[1].method).toBe('update');
    expect(calls[1].args[0]).toMatchObject(expected);
    expect(calls[1].args[1]).toEqual({ count: 'exact' });
    expect(calls.slice(2)).toEqual([
      { method: 'eq', args: ['id', ROW_ID] },
      { method: 'eq', args: ['claimed_by', RUNNER] },
      { method: 'eq', args: ['status', 'processing'] },
    ]);
    expect(calls.map((call) => call.method)).not.toContain('select');
    expect(calls.map((call) => call.method)).not.toContain('or');
  });

  it('markFailed and markRetry clear the claim; markSent and markSkipped keep it (RC-13)', async () => {
    const patchOf = async (act: (repo: IssueReportOutboxRepository) => Promise<unknown>) => {
      const { c, calls } = client({ error: null, count: 1 });
      await act(new IssueReportOutboxRepository(c));
      return calls[1].args[0] as Record<string, unknown>;
    };
    for (const [, act] of cases.filter(([name]) => name === 'markFailed' || name === 'markRetry')) {
      const patch = await patchOf(act);
      expect(patch.claimed_by).toBeNull();
      expect(patch.claimed_at).toBeNull();
    }
    for (const [, act] of cases.filter(([name]) => name === 'markSent' || name === 'markSkipped')) {
      const patch = await patchOf(act);
      expect('claimed_by' in patch).toBe(false);
      expect('claimed_at' in patch).toBe(false);
    }
  });

  it('markSent writes sent_at and caps the provider id', async () => {
    const { c, calls } = client({ error: null, count: 1 });
    await new IssueReportOutboxRepository(c).markSent(ROW_ID, RUNNER, 'x'.repeat(500));
    const patch = calls[1].args[0] as Record<string, unknown>;
    expect(Number.isFinite(Date.parse(patch.sent_at as string))).toBe(true);
    expect((patch.external_ref as string).length).toBe(ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH);
  });

  it('markSent with no provider id writes external_ref null', async () => {
    const { c, calls } = client({ error: null, count: 1 });
    await new IssueReportOutboxRepository(c).markSent(ROW_ID, RUNNER, null);
    expect((calls[1].args[0] as Record<string, unknown>).external_ref).toBeNull();
  });

  it('count 0 is { data: false } (the lease was lost)', async () => {
    const { c } = client({ error: null, count: 0 });
    expect(await new IssueReportOutboxRepository(c).markSent(ROW_ID, RUNNER, 'm')).toEqual({ data: false, error: null });
  });

  it('an unknowable count is an error, not a success', async () => {
    const { c } = client({ error: null, count: null });
    const result = await new IssueReportOutboxRepository(c).markFailed(ROW_ID, RUNNER, 'read_failed');
    expect(result.data).toBeNull();
    expect((result.error as Error & { code?: string }).code).toBe(ISSUE_REPORT_OUTBOX_ERROR.COUNT_UNCONFIRMED);
  });

  it('a database error is returned, never thrown', async () => {
    const { c } = client({ error: { code: '23514', message: 'check' }, count: null });
    const result = await new IssueReportOutboxRepository(c).markSkipped(ROW_ID, RUNNER, 'account_missing');
    expect(result.data).toBeNull();
    expect((result.error as Error & { code?: string }).code).toBe('23514');
  });

  it('refuses a bad id or runner, a bad retry time and an unknown skip reason before any query', async () => {
    const { c, calls } = client({ error: null, count: 1 });
    const repo = new IssueReportOutboxRepository(c);
    for (const result of [
      await repo.markSent('nope', RUNNER, 'm'),
      await repo.markFailed(ROW_ID, 'nope', 'read_failed'),
      await repo.markRetry(ROW_ID, RUNNER, 'read_failed', 'not a time'),
      await repo.markSkipped(ROW_ID, RUNNER, 'because' as never),
    ]) {
      expect((result.error as Error & { code?: string }).code).toBe(ISSUE_REPORT_OUTBOX_ERROR.INVALID);
    }
    expect(calls).toEqual([]);
  });
});

describe('O-3: a bad code never blocks a terminal write (RC-8)', () => {
  it.each([
    ['upper case', 'Send_Failed'],
    ['an email address', 'blocked: a@b.example'],
    ['a quote', "send_failed: it's"],
    ['121 characters', 'a'.repeat(121)],
    ['empty', ''],
  ])('%s is replaced by the fallback, logged without its value, and the write still happens', async (_label, code) => {
    const { c, calls } = client({ error: null, count: 1 });
    const result = await new IssueReportOutboxRepository(c).markFailed(ROW_ID, RUNNER, code);
    expect(result).toEqual({ data: true, error: null });
    expect((calls[1].args[0] as Record<string, unknown>).error_message).toBe(ISSUE_REPORT_OUTBOX_FALLBACK_ERROR_CODE);
    const line = logged.find((entry) => entry[0] === 'warn');
    expect(line?.[1]).toMatchObject({ code: 'error_code_refused', outboxId: ROW_ID });
    if (code.length > 0) expect(JSON.stringify(logged)).not.toContain(code);
  });

  it('the same fallback applies to markRetry', async () => {
    const { c, calls } = client({ error: null, count: 1 });
    await new IssueReportOutboxRepository(c).markRetry(ROW_ID, RUNNER, 'Timeout!', '2026-11-30T10:05:00.000Z');
    expect((calls[1].args[0] as Record<string, unknown>).error_message).toBe(ISSUE_REPORT_OUTBOX_FALLBACK_ERROR_CODE);
  });

  it.each([[ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER], ['blocked: recipient_not_allowlisted'], ['idempotency_conflict'], ['read_failed'], ['send_failed: timeout']])(
    '%s is written verbatim',
    async (code) => {
      const { c, calls } = client({ error: null, count: 1 });
      await new IssueReportOutboxRepository(c).markFailed(ROW_ID, RUNNER, code);
      expect((calls[1].args[0] as Record<string, unknown>).error_message).toBe(code);
      expect(logged.filter((entry) => entry[0] === 'warn')).toEqual([]);
    }
  );
});

describe('O-4: hasDue (RC-1)', () => {
  const NOW = new Date('2026-11-30T12:00:00.000Z');

  it('first read: one explicit column, pending, the kinds, next_attempt_at null, limit 1; stops at a hit', async () => {
    const { c, calls } = client({ data: [{ id: ROW_ID }], error: null });
    const result = await new IssueReportOutboxRepository(c).hasDue(['support_email'], NOW);
    expect(result).toEqual({ data: true, error: null });
    expect(calls).toEqual([
      { method: 'from', args: ['issue_report_outbox'] },
      { method: 'select', args: ['id'] },
      { method: 'eq', args: ['status', 'pending'] },
      { method: 'in', args: ['kind', ['support_email']] },
      { method: 'is', args: ['next_attempt_at', null] },
      { method: 'limit', args: [1] },
    ]);
  });

  it('second read: next_attempt_at not after now', async () => {
    const { c, calls } = client({ data: [], error: null }, { data: [{ id: ROW_ID }], error: null });
    const result = await new IssueReportOutboxRepository(c).hasDue(['support_email'], NOW);
    expect(result).toEqual({ data: true, error: null });
    expect(calls.slice(6)).toEqual([
      { method: 'from', args: ['issue_report_outbox'] },
      { method: 'select', args: ['id'] },
      { method: 'eq', args: ['status', 'pending'] },
      { method: 'in', args: ['kind', ['support_email']] },
      { method: 'lte', args: ['next_attempt_at', NOW.toISOString()] },
      { method: 'limit', args: [1] },
    ]);
    expect(calls.map((call) => call.method)).not.toContain('or');
  });

  it('nothing due: false', async () => {
    const { c } = client({ data: [], error: null }, { data: [], error: null });
    expect(await new IssueReportOutboxRepository(c).hasDue(['support_email'], NOW)).toEqual({ data: false, error: null });
  });

  it('an error returns { data: null, error }', async () => {
    const { c } = client({ data: null, error: { code: '42P01', message: 'missing' } });
    const result = await new IssueReportOutboxRepository(c).hasDue(['support_email'], NOW);
    expect(result.data).toBeNull();
    expect(result.error).not.toBeNull();
  });

  it('refuses no kinds with zero queries', async () => {
    const { c, calls } = client({ data: [], error: null });
    const result = await new IssueReportOutboxRepository(c).hasDue([], NOW);
    expect(calls).toEqual([]);
    expect((result.error as Error & { code?: string }).code).toBe(ISSUE_REPORT_OUTBOX_ERROR.INVALID);
  });
});

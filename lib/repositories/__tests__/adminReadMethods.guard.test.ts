/**
 * The admin read methods added to owner repositories in admin reorganisation
 * slice 2b (SA C-7):
 *
 *   BusinessProfileRepository.findAdminIdentity / findAdminIdentitiesByUserIds
 *   AuditTrailRepository.listAdminAiFailures
 *   AuditTrailRepository.countAdminEventsAllAccountsInWindow (slice 4, SA C-5)
 *   AuditTrailRepository.listAiActionEntriesAllAccountsByGroupIds (Gap B B1b, NFR-4.4)
 *   UserProfileRepository.listForAdmin
 *   UserProfileRepository.findAdminNamesByIds (ADMIN_BOS_CLEANUP slice 4)
 *   AI model price review slice 9 (SA SC9-3), the per-model price history:
 *     AiModelPricingRepository / AiModelImagePricingRepository.listHistoryExact
 *     AdminUserRepository.findEmailsByUserIds (deactivated admins included)
 *     AuditTrailRepository.listAdminPricingRowEvents / listAdminPricingSyncRuns
 *     AiPriceProposalRepository.findAppliedLinesByIds
 *     AiPriceApplyRepository.findBatchesByIds
 *   (their read shapes are pinned in priceHistoryReads.test.ts)
 *   Admin Exchange Rates slice 1e (SA §13.8 SQ-51), the "Rates last checked" tile:
 *     AuditTrailRepository.findLatestAdminExchangeRateSync (its read shape is
 *     pinned in AuditTrailRepository.latestExchangeRateSync.test.ts)
 *   Learning loop Phase B slice B-1 (B2-R10, SA SB-4), the per-business measures:
 *     OwnerReactionRepository.listAdminReactionsForAccount
 *     ClientSendDecisionRepository.listAdminDecisionsForAccount / listAdminEarlierMessagesForEntities
 *     CRMActivityRepository.listAdminEnquiryActivitiesForAccount
 *     CRMContactRepository.listAdminContactIdsWithTag
 *     AuditTrailRepository.listAdminLeadAlertNotSentForAccount
 *   Learning loop Phase B slice B-3 (B2-R3, OB-7), the Health tile "Double contact":
 *     ClientSendDecisionRepository.listAdminMessagesAllAccountsInWindow (the one
 *     all-accounts read of the store; its only caller is the health-summary route),
 *     and the `null` (all accounts) form of listAdminEarlierMessagesForEntities
 *   (their columns are pinned below; account filter, paging at 1,000 and the
 *   error at the ceiling in learningLoopAdminReaders.test.ts)
 *
 * Two things are pinned: what each reads (columns, scoping, no filter-string
 * search), and WHO may call it — only `app/api/admin/**`, behind requireAdmin.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
/**
 * Every argument list any repository passed to its logger, at any level. A local
 * capture (SA W4-4) so N-6 can prove a person's name never reaches a log line.
 */
const mockRepoLogCalls: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const record = jest.fn((...args: unknown[]) => {
      mockRepoLogCalls.push(args);
    });
    const logger: Record<string, unknown> = { info: record, warn: record, error: record, debug: record };
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

import {
  BusinessProfileRepository,
  BUSINESS_ADMIN_IDENTITY_COLUMNS,
  ADMIN_IDENTITY_CHUNK,
} from '../BusinessProfileRepository';
import {
  AuditTrailRepository,
  ADMIN_AI_ACTION_ENTRY_COLUMNS,
  ADMIN_AI_ENTRY_LIMITS,
  ADMIN_AI_FAILURE_COLUMNS,
} from '../AuditTrailRepository';
import {
  UserProfileRepository,
  ADMIN_PROFILE_LIST_COLUMNS,
  ADMIN_PROFILE_NAME_COLUMNS,
  compareForAdminList,
} from '../UserProfileRepository';
import { ilikeContainsPattern, matchesLiterally } from '../BusinessProfileRepository';

type Call = { method: string; args: unknown[] };

/** Every query is recorded separately; each resolves with `result(query)`. */
function recordingClient(result: (calls: Call[]) => { data: unknown; error: unknown }) {
  const queries: Call[][] = [];
  const client = {
    from: (table: string) => {
      const calls: Call[] = [{ method: 'from', args: [table] }];
      queries.push(calls);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'gte', 'lte', 'lt', 'order', 'limit', 'ilike', 'or', 'maybeSingle', 'abortSignal']) {
        builder[method] = (...args: unknown[]) => {
          calls.push({ method, args });
          return builder;
        };
      }
      builder.then = (resolve: (v: unknown) => void) => resolve(result(calls));
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, queries };
}

const ACCOUNT = '99999999-9999-4999-8999-999999999999';

describe('BusinessProfileRepository admin identity reads', () => {
  it('findAdminIdentity selects exactly name + vertical, scoped by user_id', async () => {
    const row = { user_id: ACCOUNT, company_name: 'Acme', vertical: 'coach', sub_vertical: null };
    const { client, queries } = recordingClient(() => ({ data: row, error: null }));
    const result = await new BusinessProfileRepository(client).findAdminIdentity(ACCOUNT);

    expect(result).toEqual({ data: row, error: null });
    expect(BUSINESS_ADMIN_IDENTITY_COLUMNS).toBe('user_id, company_name, vertical, sub_vertical');
    expect(queries[0]).toContainEqual({ method: 'select', args: [BUSINESS_ADMIN_IDENTITY_COLUMNS] });
    expect(queries[0]).toContainEqual({ method: 'eq', args: ['user_id', ACCOUNT] });
  });

  it('findAdminIdentity returns { data: null, error } on a database error', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await new BusinessProfileRepository(client).findAdminIdentity(ACCOUNT);
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it('findAdminIdentitiesByUserIds batches: one .in() per chunk, never one read per account', async () => {
    const ids = Array.from({ length: ADMIN_IDENTITY_CHUNK + 1 }, (_, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    );
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new BusinessProfileRepository(client).findAdminIdentitiesByUserIds([...ids, ids[0]]);

    expect(result.error).toBeNull();
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContainEqual({ method: 'in', args: ['user_id', ids.slice(0, ADMIN_IDENTITY_CHUNK)] });
    expect(queries[1]).toContainEqual({ method: 'in', args: ['user_id', ids.slice(ADMIN_IDENTITY_CHUNK)] });
  });
});

describe('AuditTrailRepository.listAdminAiFailures', () => {
  it('reads only failed Business OS AI actions of the selected account, newest first, bounded', async () => {
    const since = new Date('2026-08-26T00:00:00.000Z');
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new AuditTrailRepository(client).listAdminAiFailures(ACCOUNT, { since, limit: 10 });

    expect(result).toEqual({ data: [], error: null });
    const q = queries[0];
    expect(q).toContainEqual({ method: 'from', args: ['audit_trail'] });
    expect(q).toContainEqual({ method: 'select', args: [ADMIN_AI_FAILURE_COLUMNS] });
    expect(ADMIN_AI_FAILURE_COLUMNS).toBe('id, created_at, entity_id, details');
    expect(q).toContainEqual({ method: 'eq', args: ['user_id', ACCOUNT] });
    expect(q).toContainEqual({ method: 'eq', args: ['action', 'BUSINESS_AI_ACTION_FAILED'] });
    expect(q).toContainEqual({ method: 'gte', args: ['created_at', since.toISOString()] });
    expect(q).toContainEqual({ method: 'order', args: ['created_at', { ascending: false }] });
    expect(q).toContainEqual({ method: 'limit', args: [10] });
  });

  it('returns { data: null, error } on a database error', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await new AuditTrailRepository(client).listAdminAiFailures(ACCOUNT, { since: new Date(), limit: 10 });
    expect(result.data).toBeNull();
  });
});

describe('AuditTrailRepository.countAdminEventsAllAccountsInWindow (slice 4, SA C-5)', () => {
  const CTX = { correlationId: 'corr-1', adminId: '11111111-1111-4111-8111-111111111111' };
  const WINDOW = { start: '2026-09-25T10:30:00.000Z', end: '2026-09-26T10:30:00.000Z' };

  it('is an exact head count, all accounts, over the inclusive window: no row and no details are read', async () => {
    const { client, queries } = recordingClient(() => ({ data: null, error: null, count: 7 } as { data: unknown; error: unknown }));
    const result = await new AuditTrailRepository(client).countAdminEventsAllAccountsInWindow(
      CTX,
      { action: 'BUSINESS_AI_ACTION_FAILED' },
      WINDOW
    );
    expect(result).toEqual({ data: 7, error: null });
    const q = queries[0];
    expect(q).toContainEqual({ method: 'from', args: ['audit_trail'] });
    expect(q).toContainEqual({ method: 'select', args: ['id', { count: 'exact', head: true }] });
    expect(q).toContainEqual({ method: 'eq', args: ['action', 'BUSINESS_AI_ACTION_FAILED'] });
    expect(q).toContainEqual({ method: 'gte', args: ['created_at', WINDOW.start] });
    expect(q).toContainEqual({ method: 'lte', args: ['created_at', WINDOW.end] });
    // Deliberately unscoped: the first all-accounts read in this repository.
    expect(q.some((c) => c.method === 'eq' && c.args[0] === 'user_id')).toBe(false);
  });

  it('filters on severity, and attaches the deadline signal', async () => {
    const signal = new AbortController().signal;
    const { client, queries } = recordingClient(() => ({ data: null, error: null, count: 0 } as { data: unknown; error: unknown }));
    await new AuditTrailRepository(client).countAdminEventsAllAccountsInWindow(CTX, { severity: 'critical' }, WINDOW, { signal });
    expect(queries[0]).toContainEqual({ method: 'eq', args: ['severity', 'critical'] });
    expect(queries[0]).toContainEqual({ method: 'abortSignal', args: [signal] });
  });

  it.each([
    ['no admin context', { correlationId: '', adminId: '' }, { action: 'BUSINESS_AI_ACTION_FAILED' }, WINDOW],
    ['no action and no severity', CTX, {}, WINDOW],
    ['an unknown severity', CTX, { severity: 'fatal' }, WINDOW],
    ['a reversed window', CTX, { severity: 'critical' }, { start: WINDOW.end, end: WINDOW.start }],
  ])('refuses %s before any query', async (_, ctx, filter, window) => {
    const { client, queries } = recordingClient(() => ({ data: null, error: null }));
    const result = await new AuditTrailRepository(client).countAdminEventsAllAccountsInWindow(
      ctx as typeof CTX,
      filter as { severity?: 'critical' },
      window
    );
    expect(result.data).toBeNull();
    expect(queries).toHaveLength(0);
  });

  it('returns { data: null, error } on a database error', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await new AuditTrailRepository(client).countAdminEventsAllAccountsInWindow(CTX, { severity: 'critical' }, WINDOW);
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

describe('AuditTrailRepository.listAiActionEntriesAllAccountsByGroupIds (Gap B slice B1b, NFR-4.4)', () => {
  const CTX = { correlationId: 'corr-1', adminId: '11111111-1111-4111-8111-111111111111' };
  const WINDOW = { start: '2026-10-01T09:00:00.000Z', end: '2026-10-01T13:30:00.000Z' };
  const G1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const G2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  beforeEach(() => {
    mockRepoLogCalls.length = 0;
  });

  it('reads only AI entries (entity type + the two actions, NEVER severity), all accounts, half-open window, capped', async () => {
    const rows = [{ id: 'e1', user_id: ACCOUNT, created_at: '2026-10-01T10:00:00Z', entity_id: G1, details: {} }];
    const { client, queries } = recordingClient(() => ({ data: rows, error: null }));
    const result = await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(CTX, [G1, G2], WINDOW);

    expect(result).toEqual({ data: { rows, reachedLimit: false }, error: null });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toEqual([
      { method: 'from', args: ['audit_trail'] },
      { method: 'select', args: [ADMIN_AI_ACTION_ENTRY_COLUMNS] },
      { method: 'eq', args: ['entity_type', 'ai_action'] },
      { method: 'in', args: ['action', ['BUSINESS_AI_ACTION_COMPLETED', 'BUSINESS_AI_ACTION_FAILED']] },
      { method: 'in', args: ['entity_id', [G1, G1.toUpperCase(), G2, G2.toUpperCase()]] },
      { method: 'gte', args: ['created_at', WINDOW.start] },
      { method: 'lt', args: ['created_at', WINDOW.end] },
      { method: 'order', args: ['created_at', { ascending: false }] },
      { method: 'limit', args: [ADMIN_AI_ENTRY_LIMITS.MAX_ROWS] },
    ]);
    // Deliberately unscoped by account (F-28: the caller matches on actionId AND account).
    expect(queries[0].some((c) => c.args[0] === 'user_id')).toBe(false);
    expect(queries[0].some((c) => c.args[0] === 'severity')).toBe(false);
  });

  it('selects no hash, no email, no ip and no user agent', () => {
    expect(ADMIN_AI_ACTION_ENTRY_COLUMNS).toBe('id, user_id, created_at, entity_id, details');
    const columns = ADMIN_AI_ACTION_ENTRY_COLUMNS.split(',').map((c) => c.trim());
    for (const forbidden of ['*', 'hash', 'user_email', 'ip_address', 'user_agent']) expect(columns).not.toContain(forbidden);
  });

  it('queries both canonical cases of every id, de-duplicated, never lower() (OQ-6): an upper-case input is covered too', async () => {
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(CTX, [G1.toUpperCase(), G1], WINDOW);
    const inEntity = queries[0].find((c) => c.method === 'in' && c.args[0] === 'entity_id');
    expect(inEntity?.args[1]).toEqual([G1, G1.toUpperCase()]);
  });

  it('caps at 100 group ids, so at most 200 values reach the IN', async () => {
    const ids = Array.from({ length: ADMIN_AI_ENTRY_LIMITS.MAX_GROUP_IDS }, (_, i) =>
      `abcdef00-0000-4000-8000-${String(i).padStart(12, '0')}`
    );
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(CTX, ids, WINDOW);
    expect(result.error).toBeNull();
    const inEntity = queries[0].find((c) => c.method === 'in' && c.args[0] === 'entity_id');
    expect((inEntity?.args[1] as string[]).length).toBe(200);
    expect(ADMIN_AI_ENTRY_LIMITS.MAX_GROUP_IDS).toBe(100);
  });

  it('a read that reaches the 1,000-row cap is reported as cut (reachedLimit, the >= rule)', async () => {
    const rows = Array.from({ length: ADMIN_AI_ENTRY_LIMITS.MAX_ROWS }, (_, i) => ({
      id: `e${i}`,
      user_id: ACCOUNT,
      created_at: '2026-10-01T10:00:00Z',
      entity_id: G1,
      details: {},
    }));
    const { client } = recordingClient(() => ({ data: rows, error: null }));
    const result = await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(CTX, [G1], WINDOW);
    expect(result.data?.reachedLimit).toBe(true);
    expect(ADMIN_AI_ENTRY_LIMITS.MAX_ROWS).toBe(1000);
  });

  it('logs the cross-tenant read at info with counts only: no group id, no entry, no details', async () => {
    const rows = [
      { id: 'e1', user_id: ACCOUNT, created_at: '2026-10-01T10:00:00Z', entity_id: G1, details: { models: ['marker-model'] } },
    ];
    const { client } = recordingClient(() => ({ data: rows, error: null }));
    await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(CTX, [G1], WINDOW);
    expect(mockRepoLogCalls).toContainEqual([
      {
        correlationId: CTX.correlationId,
        adminId: CTX.adminId,
        method: 'listAiActionEntriesAllAccountsByGroupIds',
        groupIds: 1,
        rows: 1,
        reachedLimit: false,
      },
      expect.any(String),
    ]);
    const logged = JSON.stringify(mockRepoLogCalls);
    expect(logged).not.toContain(G1);
    expect(logged).not.toContain('marker-model');
  });

  it.each([
    ['no admin context', { correlationId: '', adminId: '' }, [G1], WINDOW],
    ['no group id', CTX, [], WINDOW],
    ['101 group ids', CTX, Array.from({ length: 101 }, () => G1), WINDOW],
    ['a group id that is not a UUID', CTX, [G1, 'x%),id.neq.(y'], WINDOW],
    ['a reversed window', CTX, [G1], { start: WINDOW.end, end: WINDOW.start }],
    ['an empty window', CTX, [G1], { start: WINDOW.start, end: WINDOW.start }],
    ['an unreadable window', CTX, [G1], { start: 'yesterday', end: WINDOW.end }],
  ])('refuses %s before any query', async (_, ctx, ids, window) => {
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(ctx, ids, window);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(queries).toHaveLength(0);
  });

  it('returns { data: null, error } on a database error, without throwing', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await new AuditTrailRepository(client).listAiActionEntriesAllAccountsByGroupIds(CTX, [G1], WINDOW);
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

describe('UserProfileRepository.listForAdmin', () => {
  it('without a search: one ordered, limited read of the allow-listed columns', async () => {
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    await new UserProfileRepository(client).listForAdmin({ sortBy: 'created_at', ascending: false, limit: 1000 });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContainEqual({ method: 'select', args: [ADMIN_PROFILE_LIST_COLUMNS] });
    expect(queries[0]).toContainEqual({ method: 'order', args: ['created_at', { ascending: false }] });
  });

  it('a hostile search never reaches a filter string: separate ILIKE reads, escaped, merged', async () => {
    const hostile = 'x%),id.neq.(y';
    const rows = {
      full_name: [{ id: 'a', full_name: 'B person', company: null, created_at: '2026-01-02', updated_at: null }],
      company: [{ id: 'b', full_name: 'A person', company: 'x', created_at: '2026-01-01', updated_at: null }],
    };
    const { client, queries } = recordingClient((calls) => {
      const ilike = calls.find((c) => c.method === 'ilike');
      const column = ilike?.args[0] as 'full_name' | 'company';
      return { data: rows[column] ?? [], error: null };
    });
    const result = await new UserProfileRepository(client).listForAdmin({
      search: hostile,
      sortBy: 'full_name',
      ascending: true,
      limit: 100,
    });

    expect(queries.flat().some((c) => c.method === 'or')).toBe(false);
    const ilikes = queries.flat().filter((c) => c.method === 'ilike');
    expect(ilikes).toEqual([
      { method: 'ilike', args: ['full_name', '%x\\%),id.neq.(y%'] },
      { method: 'ilike', args: ['company', '%x\\%),id.neq.(y%'] },
    ]);
    expect(result.data?.map((r) => r.id)).toEqual(['b', 'a']); // merged, sorted by full_name asc
  });

  it('a `*` is literal: sent as a one-character wildcard, then only literal matches are kept (QA E-1)', async () => {
    const rows = [
      { id: 'lit', full_name: 'Star * Clinic', company: null, created_at: '2026-01-01', updated_at: null },
      { id: 'wild', full_name: 'Starx Clinic', company: null, created_at: '2026-01-02', updated_at: null },
    ];
    const { client, queries } = recordingClient((calls) => {
      const ilike = calls.find((c) => c.method === 'ilike');
      return { data: ilike?.args[0] === 'full_name' ? rows : [], error: null };
    });
    const result = await new UserProfileRepository(client).listForAdmin({
      search: 'Star *',
      sortBy: 'created_at',
      ascending: true,
      limit: 100,
    });
    expect(queries.flat().filter((c) => c.method === 'ilike').map((c) => c.args[1])).toEqual(['%Star _%', '%Star _%']);
    expect(result.data?.map((r) => r.id)).toEqual(['lit']);
  });

  it('a lone `*` no longer matches every account', () => {
    expect(ilikeContainsPattern('*')).toBe('%_%');
    expect(matchesLiterally('Acme', '*')).toBe(false);
    expect(matchesLiterally('A*cme', '*')).toBe(true);
  });

  it('sorts a merged search the way the database sorts the list: missing values last ascending, first descending (N-3b)', () => {
    const named = { id: 'n', full_name: 'Bea', company: null, created_at: null, updated_at: null };
    const unnamed = { id: 'u', full_name: null, company: null, created_at: null, updated_at: null };
    const alpha = { id: 'a', full_name: 'Ann', company: null, created_at: null, updated_at: null };
    expect([unnamed, named, alpha].sort((x, y) => compareForAdminList(x, y, 'full_name', true)).map((r) => r.id)).toEqual(['a', 'n', 'u']);
    expect([alpha, unnamed, named].sort((x, y) => compareForAdminList(x, y, 'full_name', false)).map((r) => r.id)).toEqual(['u', 'n', 'a']);
  });

  it('matches a full account id exactly, and includes extra ids (business-name matches)', async () => {
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    await new UserProfileRepository(client).listForAdmin({
      search: ACCOUNT,
      extraIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'not-a-uuid'],
      sortBy: 'created_at',
      ascending: false,
      limit: 100,
    });
    const flat = queries.flat();
    expect(flat).toContainEqual({ method: 'eq', args: ['id', ACCOUNT] });
    expect(flat).toContainEqual({ method: 'in', args: ['id', ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']] });
  });

  it('returns { data: null, error } when any read fails', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await new UserProfileRepository(client).listForAdmin({
      search: 'dana',
      sortBy: 'created_at',
      ascending: false,
      limit: 10,
    });
    expect(result.data).toBeNull();
  });
});

describe('UserProfileRepository.findAdminNamesByIds (ADMIN_BOS_CLEANUP slice 4)', () => {
  beforeEach(() => {
    mockRepoLogCalls.length = 0;
  });

  it('N-1: selects exactly id and full_name from profiles, filtered by .in(id)', async () => {
    const rows = [{ id: ACCOUNT, full_name: 'Dana Cohen' }];
    const { client, queries } = recordingClient(() => ({ data: rows, error: null }));
    const result = await new UserProfileRepository(client).findAdminNamesByIds([ACCOUNT]);

    expect(result).toEqual({ data: rows, error: null });
    // Pinned: no email (profiles has none) and no other column (§8 Privacy).
    expect(ADMIN_PROFILE_NAME_COLUMNS).toBe('id, full_name');
    expect(queries).toHaveLength(1);
    expect(queries[0]).toEqual([
      { method: 'from', args: ['profiles'] },
      { method: 'select', args: [ADMIN_PROFILE_NAME_COLUMNS] },
      { method: 'in', args: ['id', [ACCOUNT]] },
    ]);
  });

  it('N-2: deduplicates and batches: one .in() per chunk with the exact ids, never one read per account', async () => {
    const ids = Array.from({ length: ADMIN_IDENTITY_CHUNK + 1 }, (_, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    );
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new UserProfileRepository(client).findAdminNamesByIds([...ids, ids[0], ids[ADMIN_IDENTITY_CHUNK]]);

    expect(result).toEqual({ data: [], error: null });
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContainEqual({ method: 'in', args: ['id', ids.slice(0, ADMIN_IDENTITY_CHUNK)] });
    expect(queries[1]).toContainEqual({ method: 'in', args: ['id', ids.slice(ADMIN_IDENTITY_CHUNK)] });
  });

  it('N-3: an empty list returns { data: [], error: null } and issues no query', async () => {
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new UserProfileRepository(client).findAdminNamesByIds([]);

    expect(result).toEqual({ data: [], error: null });
    expect(queries).toHaveLength(0);
  });

  it('N-4: a database error returns { data: null, error } and does not throw', async () => {
    const dbError = { message: 'permission denied for table profiles' };
    const { client } = recordingClient(() => ({ data: null, error: dbError }));
    const result = await new UserProfileRepository(client).findAdminNamesByIds([ACCOUNT]);

    expect(result.data).toBeNull();
    expect(result.error).toBe(dbError);
  });

  it('N-6: logs counts on success, never a full_name', async () => {
    const rows = [
      { id: ACCOUNT, full_name: 'Dana Cohen' },
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', full_name: 'Avi Levi' },
    ];
    const { client } = recordingClient(() => ({ data: rows, error: null }));
    const result = await new UserProfileRepository(client).findAdminNamesByIds(rows.map((r) => r.id));

    // The names really flowed through the method.
    expect(result.data?.map((r) => r.full_name)).toEqual(['Dana Cohen', 'Avi Levi']);
    expect(mockRepoLogCalls.length).toBeGreaterThan(0);
    expect(mockRepoLogCalls).toContainEqual([{ requested: 2, found: 2 }, expect.any(String)]);
    const logged = JSON.stringify(mockRepoLogCalls);
    expect(logged).not.toContain('Dana Cohen');
    expect(logged).not.toContain('Avi Levi');
  });
});

describe('learning loop admin readers: exact columns, counts and keys only (Phase B B-1, SA SB-4)', () => {
  /* Required lazily so this file's module mocks apply. */
  const { ADMIN_REACTION_COLUMNS } = jest.requireActual('../OwnerReactionRepository') as typeof import('../OwnerReactionRepository');
  const { ADMIN_DECISION_COLUMNS, ADMIN_EARLIER_MESSAGE_COLUMNS, ADMIN_WINDOW_MESSAGE_COLUMNS } = jest.requireActual(
    '../ClientSendDecisionRepository'
  ) as typeof import('../ClientSendDecisionRepository');
  const { ADMIN_ENQUIRY_ACTIVITY_COLUMNS } = jest.requireActual('../CRMActivityRepository') as typeof import('../CRMActivityRepository');
  const { ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS } = jest.requireActual('../AuditTrailRepository') as typeof import('../AuditTrailRepository');

  it.each([
    ['listAdminReactionsForAccount', () => ADMIN_REACTION_COLUMNS,
      'id, created_at, reaction, action, sub_reason, recommendation_type, detector_id, insight_id, gap_id, job_id, draft_outcome, exposure_day, surface'],
    ['listAdminDecisionsForAccount', () => ADMIN_DECISION_COLUMNS,
      'id, user_id, created_at, job_id, entity_id, sender, decision, reasons, hold_status, resolved_at, send_failed_at'],
    ['listAdminEarlierMessagesForEntities', () => ADMIN_EARLIER_MESSAGE_COLUMNS,
      'id, user_id, created_at, job_id, entity_id, sender, decision, send_failed_at'],
    ['listAdminMessagesAllAccountsInWindow', () => ADMIN_WINDOW_MESSAGE_COLUMNS,
      'id, user_id, created_at, job_id, entity_id, sender, decision, reasons, send_failed_at'],
    ['listAdminEnquiryActivitiesForAccount', () => ADMIN_ENQUIRY_ACTIVITY_COLUMNS, 'id, contact_id, activity_type, created_at'],
    ['listAdminLeadAlertNotSentForAccount', () => ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS, 'id, created_at, entity_id, reason:details->>reason'],
  ])('%s selects exactly its pinned columns', (_, columns, expected) => {
    expect(columns()).toBe(expected);
    const list = columns().split(',').map((c) => c.trim());
    for (const forbidden of ['*', 'title', 'description', 'message', 'inputs', 'origin', 'details', 'email', 'name', 'phone']) {
      expect(list).not.toContain(forbidden);
    }
  });

  it('listAdminContactIdsWithTag selects the id only', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'lib/repositories/CRMContactRepository.ts'), 'utf8');
    const body = source.slice(source.indexOf('async listAdminContactIdsWithTag('), source.indexOf('List contacts with filtering'));
    expect(body).toMatch(/\.select\('id'\)/);
    expect(body.match(/\.select\(/g)).toHaveLength(1);
  });
});

// ─── Who may call them (SA C-7) ───────────────────────────────────────────────

const ROOT = process.cwd();
const ADMIN_METHODS = [
  'findAdminIdentity',
  'findAdminIdentitiesByUserIds',
  'listAdminAiFailures',
  'listForAdmin',
  // ADMIN_BOS_CLEANUP slice 4: person names for the admin audit trail.
  'findAdminNamesByIds',
  // Slice 4: the first unscoped (all-accounts) audit read.
  'countAdminEventsAllAccountsInWindow',
  // Gap B slice B1b: the cross-account AI-entry join of the Activity view.
  'listAiActionEntriesAllAccountsByGroupIds',
  // AI model price review slice 9 (SA SC9-3): the per-model price history route only.
  // `listHistoryExact` here is what keeps the billing reader from ever calling it (SA O-1).
  'listHistoryExact',
  'findEmailsByUserIds',
  'listAdminPricingRowEvents',
  'listAdminPricingSyncRuns',
  'findAppliedLinesByIds',
  'findBatchesByIds',
  // Admin Exchange Rates slice 1e (SA §13.8 SQ-51): the plain exchange-rates GET only.
  'findLatestAdminExchangeRateSync',
  // Learning loop Phase B slice B-1 (B2-R10, SA SB-4): the per-business measures route only.
  'listAdminReactionsForAccount',
  'listAdminDecisionsForAccount',
  'listAdminEarlierMessagesForEntities',
  'listAdminEnquiryActivitiesForAccount',
  'listAdminContactIdsWithTag',
  'listAdminLeadAlertNotSentForAccount',
  // Learning loop Phase B slice B-3 (B2-R3): the Health tile's all-accounts read.
  'listAdminMessagesAllAccountsInWindow',
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', '.git', '.claude', 'coverage', 'out', 'archive'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path.relative(ROOT, full).split(path.sep).join('/'));
  }
  return out;
}

describe('only app/api/admin/** calls the admin read methods', () => {
  const files = ['app', 'lib', 'components', 'hooks', 'scripts']
    .filter((d) => fs.existsSync(path.join(ROOT, d)))
    .flatMap((d) => walk(path.join(ROOT, d)));

  // AI model price review slice 9 (SA CR9-3): each non-test file is read and comment-stripped ONCE
  // here, not once per method, so adding names to ADMIN_METHODS adds no tree walk (no added CI time).
  const sources = files
    .filter((file) => !file.includes('/__tests__/'))
    .map((file) => ({
      file,
      code: fs
        .readFileSync(path.join(ROOT, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1'),
    }));

  it('scanned a real tree', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(sources.length).toBeGreaterThan(500);
  });

  it.each(ADMIN_METHODS)('%s is called only from app/api/admin/**', (method) => {
    const callPattern = new RegExp(`\\.${method}\\(`);
    const callers = sources.filter(({ code }) => callPattern.test(code)).map(({ file }) => file);
    expect(callers.length).toBeGreaterThan(0);
    expect(callers.filter((file) => !file.startsWith('app/api/admin/'))).toEqual([]);
  });

  // Phase B B-3 (workplan §9 "Guards affected"): the one all-accounts read of
  // client_send_decisions has exactly one caller, the Health route.
  it('listAdminMessagesAllAccountsInWindow is called only from app/api/admin/health-summary/route.ts', () => {
    const callers = sources.filter(({ code }) => /\.listAdminMessagesAllAccountsInWindow\(/.test(code)).map(({ file }) => file);
    expect(callers).toEqual(['app/api/admin/health-summary/route.ts']);
  });

  // The all-accounts (null) form of the lookback is the Health route's alone;
  // the per-business route passes its admin-selected account.
  it('only the Health route passes null (all accounts) to listAdminEarlierMessagesForEntities', () => {
    const callers = sources
      .filter(({ code }) => /\.listAdminEarlierMessagesForEntities\(\s*null\b/.test(code))
      .map(({ file }) => file);
    expect(callers).toEqual(['app/api/admin/health-summary/route.ts']);
  });
});

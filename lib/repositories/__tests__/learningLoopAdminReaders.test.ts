/**
 * The learning loop's admin readers (Phase B, slice B-1, B2-R10, SA SB-4).
 *
 * Each reads ONE admin-selected account, selects counts and keys only, pages
 * at 1,000 under a total order, and returns an ERROR at its ceiling, never a
 * partial list. Who may call them is pinned in `adminReadMethods.guard.test.ts`.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { OwnerReactionRepository, ADMIN_REACTION_COLUMNS } from '../OwnerReactionRepository';
import {
  ClientSendDecisionRepository,
  ADMIN_DECISION_COLUMNS,
  ADMIN_EARLIER_MESSAGE_COLUMNS,
  ADMIN_WINDOW_MESSAGE_COLUMNS,
} from '../ClientSendDecisionRepository';
import { CRMActivityRepository, ADMIN_ENQUIRY_ACTIVITY_COLUMNS } from '../CRMActivityRepository';
import { CRMContactRepository } from '../CRMContactRepository';
import { AuditTrailRepository, ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS } from '../AuditTrailRepository';
import { ADMIN_READ_MAX_PAGES, ADMIN_READ_PAGE_SIZE, AdminReadCeilingError } from '../adminPagedRead';

type Call = { method: string; args: unknown[] };

/** Records every query; `result(calls, queryIndex)` answers each one. */
function recordingClient(result: (calls: Call[], index: number) => { data: unknown; error: unknown }) {
  const queries: Call[][] = [];
  const client = {
    from: (table: string) => {
      const calls: Call[] = [{ method: 'from', args: [table] }];
      const index = queries.length;
      queries.push(calls);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'is', 'gte', 'lt', 'order', 'range', 'limit', 'contains', 'abortSignal']) {
        builder[method] = (...args: unknown[]) => {
          calls.push({ method, args });
          return builder;
        };
      }
      builder.then = (resolve: (v: unknown) => unknown) => resolve(result(calls, index));
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, queries };
}

const ACCOUNT = '99999999-9999-4999-8999-999999999999';
const WINDOW = { since: new Date('2026-09-14T00:00:00.000Z'), until: new Date('2026-12-09T15:30:00.000Z') };
const page = (size: number) => Array.from({ length: size }, (_, i) => ({ id: `row-${i}` }));
const FORBIDDEN = ['*', 'title', 'description', 'message', 'inputs', 'origin', 'email', 'name', 'first_name', 'last_name', 'phone'];

function columnsOf(select: string): string[] {
  return select.split(',').map(column => column.trim());
}

describe.each([
  {
    name: 'OwnerReactionRepository.listAdminReactionsForAccount',
    table: 'owner_insight_history',
    columns: ADMIN_REACTION_COLUMNS,
    extra: [] as Call[],
    read: (client: SupabaseClient) => new OwnerReactionRepository(client).listAdminReactionsForAccount(ACCOUNT, WINDOW),
  },
  {
    name: 'ClientSendDecisionRepository.listAdminDecisionsForAccount',
    table: 'client_send_decisions',
    columns: ADMIN_DECISION_COLUMNS,
    extra: [] as Call[],
    read: (client: SupabaseClient) => new ClientSendDecisionRepository(client).listAdminDecisionsForAccount(ACCOUNT, WINDOW),
  },
  {
    name: 'CRMActivityRepository.listAdminEnquiryActivitiesForAccount',
    table: 'crm_activities',
    columns: ADMIN_ENQUIRY_ACTIVITY_COLUMNS,
    extra: [{ method: 'in', args: ['activity_type', ['enquiry_received', 'lead_alert_sent']] }],
    read: (client: SupabaseClient) => new CRMActivityRepository(client).listAdminEnquiryActivitiesForAccount(ACCOUNT, WINDOW),
  },
  {
    name: 'AuditTrailRepository.listAdminLeadAlertNotSentForAccount',
    table: 'audit_trail',
    columns: ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS,
    extra: [{ method: 'eq', args: ['action', 'BOS_LEAD_ALERT_NOT_SENT'] }],
    read: (client: SupabaseClient) => new AuditTrailRepository(client).listAdminLeadAlertNotSentForAccount(ACCOUNT, WINDOW),
  },
])('$name', ({ table, columns, extra, read }) => {
  it('one account, the half-open window, a total order, one page at 1,000', async () => {
    const { client, queries } = recordingClient(() => ({ data: page(3), error: null }));
    const result = await read(client);

    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(3);
    expect(queries).toHaveLength(1);
    const q = queries[0];
    expect(q).toContainEqual({ method: 'from', args: [table] });
    expect(q).toContainEqual({ method: 'select', args: [columns] });
    expect(q).toContainEqual({ method: 'eq', args: ['user_id', ACCOUNT] });
    expect(q).toContainEqual({ method: 'gte', args: ['created_at', WINDOW.since.toISOString()] });
    expect(q).toContainEqual({ method: 'lt', args: ['created_at', WINDOW.until.toISOString()] });
    expect(q).toContainEqual({ method: 'order', args: ['created_at', { ascending: true }] });
    expect(q).toContainEqual({ method: 'order', args: ['id', { ascending: true }] });
    expect(q).toContainEqual({ method: 'range', args: [0, ADMIN_READ_PAGE_SIZE - 1] });
    for (const call of extra) expect(q).toContainEqual(call);
  });

  it('selects counts and keys only', () => {
    for (const forbidden of FORBIDDEN) expect(columnsOf(columns)).not.toContain(forbidden);
  });

  it('pages on while pages are full, and stops at the first short page', async () => {
    const { client, queries } = recordingClient((_, index) => ({ data: page(index < 2 ? ADMIN_READ_PAGE_SIZE : 5), error: null }));
    const result = await read(client);
    expect(result.data).toHaveLength(2 * ADMIN_READ_PAGE_SIZE + 5);
    expect(queries.map(q => q.find(c => c.method === 'range')?.args)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it('at its ceiling returns an error, never the rows so far', async () => {
    const { client, queries } = recordingClient(() => ({ data: page(ADMIN_READ_PAGE_SIZE), error: null }));
    const result = await read(client);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(AdminReadCeilingError);
    expect(queries).toHaveLength(ADMIN_READ_MAX_PAGES);
  });

  it('a database error is returned, not thrown', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await read(client);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('AuditTrailRepository.listAdminLeadAlertNotSentForAccount', () => {
  it('reads the reason out of details, and no other details key', () => {
    expect(ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS).toBe('id, created_at, entity_id, reason:details->>reason');
    expect(columnsOf(ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS)).not.toContain('details');
  });
});

describe('ClientSendDecisionRepository.listAdminEarlierMessagesForEntities', () => {
  const BEFORE = new Date('2026-09-07T00:00:00.000Z');

  it('one account and job, entities in chunks of 100, messages only, before the read start', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `bk-${i}`);
    const { client, queries } = recordingClient(() => ({ data: page(2), error: null }));
    const result = await new ClientSendDecisionRepository(client).listAdminEarlierMessagesForEntities(
      ACCOUNT,
      'booking_reminder',
      [...ids, ids[0]],
      BEFORE
    );

    expect(result.data).toHaveLength(4);
    expect(queries).toHaveLength(2);
    expect(queries[0]).toEqual([
      { method: 'from', args: ['client_send_decisions'] },
      { method: 'select', args: [ADMIN_EARLIER_MESSAGE_COLUMNS] },
      { method: 'eq', args: ['user_id', ACCOUNT] },
      { method: 'eq', args: ['job_id', 'booking_reminder'] },
      { method: 'in', args: ['entity_id', ids.slice(0, 100)] },
      { method: 'in', args: ['decision', ['pass', 'owner']] },
      { method: 'is', args: ['send_failed_at', null] },
      { method: 'lt', args: ['created_at', BEFORE.toISOString()] },
      { method: 'order', args: ['created_at', { ascending: true }] },
      { method: 'order', args: ['id', { ascending: true }] },
      { method: 'range', args: [0, 999] },
    ]);
    expect(queries[1]).toContainEqual({ method: 'in', args: ['entity_id', ids.slice(100)] });
    for (const forbidden of FORBIDDEN) expect(columnsOf(ADMIN_EARLIER_MESSAGE_COLUMNS)).not.toContain(forbidden);
  });

  it('the chunks share one budget of pages: past it, an error', async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `bk-${i}`);
    /* Every chunk is 10 full pages then a short one, so the third chunk runs out. */
    let pagesInChunk = 0;
    const { client } = recordingClient(calls => {
      const first = calls.find(c => c.method === 'range')?.args[0] === 0;
      if (first) pagesInChunk = 0;
      pagesInChunk += 1;
      return { data: page(pagesInChunk <= 9 ? ADMIN_READ_PAGE_SIZE : 1), error: null };
    });
    const result = await new ClientSendDecisionRepository(client).listAdminEarlierMessagesForEntities(
      ACCOUNT,
      'booking_reminder',
      ids,
      BEFORE
    );
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(AdminReadCeilingError);
  });

  it('no entities: no query', async () => {
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new ClientSendDecisionRepository(client).listAdminEarlierMessagesForEntities(ACCOUNT, 'client_reply', [], BEFORE);
    expect(result).toEqual({ data: [], error: null });
    expect(queries).toHaveLength(0);
  });
});

describe('ClientSendDecisionRepository.listAdminEarlierMessagesForEntities(null, ...) (Phase B B-3, the Health tile)', () => {
  const BEFORE = new Date('2026-12-10T00:00:00.000Z');

  it('null = all accounts: no user_id filter, everything else unchanged, the signal attached', async () => {
    const { client, queries } = recordingClient(() => ({ data: page(2), error: null }));
    const controller = new AbortController();
    const result = await new ClientSendDecisionRepository(client).listAdminEarlierMessagesForEntities(
      null,
      'booking_reminder',
      ['bk-1'],
      BEFORE,
      { signal: controller.signal }
    );
    expect(result.data).toHaveLength(2);
    expect(queries[0]).toEqual([
      { method: 'from', args: ['client_send_decisions'] },
      { method: 'select', args: [ADMIN_EARLIER_MESSAGE_COLUMNS] },
      { method: 'eq', args: ['job_id', 'booking_reminder'] },
      { method: 'in', args: ['entity_id', ['bk-1']] },
      { method: 'in', args: ['decision', ['pass', 'owner']] },
      { method: 'is', args: ['send_failed_at', null] },
      { method: 'lt', args: ['created_at', BEFORE.toISOString()] },
      { method: 'order', args: ['created_at', { ascending: true }] },
      { method: 'order', args: ['id', { ascending: true }] },
      { method: 'abortSignal', args: [controller.signal] },
      { method: 'range', args: [0, 999] },
    ]);
    expect(columnsOf(ADMIN_EARLIER_MESSAGE_COLUMNS)).toContain('user_id'); // the caller pairs on it (WR-5)
  });

  it('null form keeps the ceiling: an error, never a partial list', async () => {
    const { client } = recordingClient(() => ({ data: page(ADMIN_READ_PAGE_SIZE), error: null }));
    const result = await new ClientSendDecisionRepository(client).listAdminEarlierMessagesForEntities(null, 'client_reply', ['t-1'], BEFORE);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(AdminReadCeilingError);
  });
});

describe('ClientSendDecisionRepository.listAdminMessagesAllAccountsInWindow (Phase B B-3, B2-R3)', () => {
  const read = (client: SupabaseClient, opts?: { signal?: AbortSignal }) =>
    new ClientSendDecisionRepository(client).listAdminMessagesAllAccountsInWindow(WINDOW, opts);

  it('every account, messages and refusals only, the half-open window, a total order, one page at 1,000', async () => {
    const { client, queries } = recordingClient(() => ({ data: page(3), error: null }));
    const result = await read(client);
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(3);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toEqual([
      { method: 'from', args: ['client_send_decisions'] },
      { method: 'select', args: [ADMIN_WINDOW_MESSAGE_COLUMNS] },
      { method: 'in', args: ['decision', ['pass', 'owner', 'refuse']] },
      { method: 'gte', args: ['created_at', WINDOW.since.toISOString()] },
      { method: 'lt', args: ['created_at', WINDOW.until.toISOString()] },
      { method: 'order', args: ['created_at', { ascending: true }] },
      { method: 'order', args: ['id', { ascending: true }] },
      { method: 'range', args: [0, ADMIN_READ_PAGE_SIZE - 1] },
    ]);
    expect(queries[0].some(call => call.method === 'eq')).toBe(false); // no account filter, by design
  });

  it('selects keys, times, the decision and its reason codes, plus user_id for WR-5 pairing', () => {
    expect(ADMIN_WINDOW_MESSAGE_COLUMNS).toBe('id, user_id, created_at, job_id, entity_id, sender, decision, reasons, send_failed_at');
    for (const forbidden of FORBIDDEN) expect(columnsOf(ADMIN_WINDOW_MESSAGE_COLUMNS)).not.toContain(forbidden);
  });

  it('attaches the deadline signal to every page', async () => {
    const controller = new AbortController();
    const { client, queries } = recordingClient((_, index) => ({ data: page(index === 0 ? ADMIN_READ_PAGE_SIZE : 1), error: null }));
    await read(client, { signal: controller.signal });
    expect(queries).toHaveLength(2);
    for (const q of queries) expect(q).toContainEqual({ method: 'abortSignal', args: [controller.signal] });
  });

  it('pages on while pages are full, and stops at the first short page', async () => {
    const { client, queries } = recordingClient((_, index) => ({ data: page(index < 2 ? ADMIN_READ_PAGE_SIZE : 5), error: null }));
    const result = await read(client);
    expect(result.data).toHaveLength(2 * ADMIN_READ_PAGE_SIZE + 5);
    expect(queries.map(q => q.find(c => c.method === 'range')?.args)).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('at its ceiling (20 pages) returns an AdminReadCeilingError, never the rows so far', async () => {
    const { client, queries } = recordingClient(() => ({ data: page(ADMIN_READ_PAGE_SIZE), error: null }));
    const result = await read(client);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(AdminReadCeilingError);
    expect(queries).toHaveLength(ADMIN_READ_MAX_PAGES);
  });

  it('a database error is returned, not thrown', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await read(client);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('CRMContactRepository.listAdminContactIdsWithTag', () => {
  it('reads the id only, of one account, carrying the tag, in chunks of 100', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `c-${i}`);
    const { client, queries } = recordingClient((_, index) => ({ data: index === 0 ? [{ id: 'c-1' }] : [{ id: 'c-110' }], error: null }));
    const result = await new CRMContactRepository(client).listAdminContactIdsWithTag(ACCOUNT, 'email-enquiry', ids);

    expect(result).toEqual({ data: ['c-1', 'c-110'], error: null });
    expect(queries).toHaveLength(2);
    expect(queries[0]).toEqual([
      { method: 'from', args: ['crm_contacts'] },
      { method: 'select', args: ['id'] },
      { method: 'eq', args: ['user_id', ACCOUNT] },
      { method: 'contains', args: ['tags', ['email-enquiry']] },
      { method: 'in', args: ['id', ids.slice(0, 100)] },
      { method: 'limit', args: [100] },
    ]);
  });

  it('more than 20 chunks: an error before any query', async () => {
    const ids = Array.from({ length: 100 * ADMIN_READ_MAX_PAGES + 1 }, (_, i) => `c-${i}`);
    const { client, queries } = recordingClient(() => ({ data: [], error: null }));
    const result = await new CRMContactRepository(client).listAdminContactIdsWithTag(ACCOUNT, 'email-enquiry', ids);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(AdminReadCeilingError);
    expect(queries).toHaveLength(0);
  });

  it('a database error is returned, not thrown', async () => {
    const { client } = recordingClient(() => ({ data: null, error: { message: 'boom' } }));
    const result = await new CRMContactRepository(client).listAdminContactIdsWithTag(ACCOUNT, 'email-enquiry', ['c-1']);
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

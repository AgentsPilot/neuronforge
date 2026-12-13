/**
 * `client_reply_waiting` keeps its cards when the code runs ahead of migration
 * 20261158 (ClickUp 1gaepaw148e, QA follow-up).
 *
 * The finder selects `crm_activities.client_message`. Before that column
 * exists PostgREST refuses the WHOLE select, which would hide every client
 * reply card. The finder retries once without the column; the cards come back
 * with the quote fallback and no client message.
 *
 * Supabase is a table-driven double; no test here reaches the network.
 */

type Rows = Array<Record<string, unknown>>;
const tables: Record<string, Rows> = {};
const selects: Array<{ table: string; columns: string }> = [];
const mockWarn = jest.fn();

const MISSING = {
  code: 'PGRST204',
  message: "Could not find the 'client_message' column of 'crm_activities' in the schema cache",
};

function chain(table: string) {
  let rows = tables[table] ?? [];
  let columns = '';
  const c: Record<string, unknown> = {
    then: (resolve: (v: { data: Rows | null; error: unknown }) => unknown) =>
      resolve(
        table === 'crm_activities' && columns.includes('client_message')
          ? { data: null, error: MISSING }
          : { data: rows, error: null }
      ),
  };
  c.select = (cols: string) => {
    columns = cols ?? '';
    selects.push({ table, columns });
    return c;
  };
  for (const m of ['or', 'gte', 'lt', 'lte', 'order', 'limit', 'not', 'neq', 'is', 'maybeSingle', 'single']) {
    c[m] = () => c;
  }
  c.eq = (column: string, value: unknown) => {
    if (column !== 'user_id') rows = rows.filter(r => r[column] === value);
    return c;
  };
  c.in = (column: string, values: unknown[]) => {
    rows = rows.filter(r => values.includes(r[column]));
    return c;
  };
  return c;
}

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: { from: (t: string) => chain(t) } }));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: mockWarn, info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import { GAP_DEFINITIONS } from '../definitions';
import { NO_COVERAGE } from '../coverage';

const USER = '08456106-aa50-4810-b12c-7ca84102da31';
const NOW = new Date('2026-12-10T10:00:00.000Z');
const WROTE = '2026-12-09T08:00:00.000Z';

const gap = GAP_DEFINITIONS.find(g => g.id === 'client_reply_waiting')!;

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  selects.length = 0;
  mockWarn.mockClear();
  tables.crm_activities = [
    {
      contact_id: 'tal',
      activity_type: 'reply_needs_owner',
      title: 'Tuesday',
      description: 'Can we move Tuesday to Thursday?\n\nThere is a request to move the appointment.',
      activity_date: WROTE,
      created_at: WROTE,
      source_capability: 'agent',
      source_thread_id: 'thread-1',
      draft_body: null,
      source_draft_id: null,
    },
  ];
  tables.crm_contacts = [{ id: 'tal', first_name: 'Tal', last_name: 'Omer' }];
});

describe('client_reply_waiting before the client_message column exists', () => {
  it('retries the read without client_message and still returns the card', async () => {
    const items = await gap.find(USER, NOW, NO_COVERAGE);

    /* The first read asked for the column, the retry did not. */
    const raisedReads = selects.filter(s => s.table === 'crm_activities' && s.columns.includes('draft_body'));
    expect(raisedReads).toHaveLength(2);
    expect(raisedReads[0].columns).toContain('client_message');
    expect(raisedReads[1].columns).not.toContain('client_message');

    expect(items).toHaveLength(1);
    expect(items[0].contactId).toBe('tal');
    /* The quote fallback, and no client message. */
    expect(items[0].quote).toBe('Can we move Tuesday to Thursday?');
    expect(items[0].clientMessage).toBeUndefined();
    expect(items[0].subject).toBe('Tuesday');

    expect(mockWarn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER }),
      expect.stringMatching(/client_message missing/)
    );
  });
});

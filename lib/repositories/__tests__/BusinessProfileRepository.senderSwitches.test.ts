/**
 * `listUserIdsWithSwitchOn`: who has said yes to an automatic client sender.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (OQ-15, SA SR-7). The two senders that had no
 * switch read their consent here once per run. What a caller depends on:
 *
 *   only `true` rows      the query filters `.eq(column, true)`, so a business
 *                         with the switch off, or with no profile row, is
 *                         simply not listed: off
 *   an error, never []    an unreadable read must stop the run, not look like
 *                         "nobody switched it on"; logged once at error
 *   every page            PostgREST caps one request at 1000 rows silently, so
 *                         a business past the cut would read as off
 *   a stable order        so a page edge cannot repeat or skip a row
 *
 * The client is injected through the constructor, so no network is involved.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockLogError = jest.fn();
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    error: (...a: unknown[]) => mockLogError(...a),
  }),
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { BusinessProfileRepository } from '../BusinessProfileRepository';

type Page = { data: Array<{ user_id: string | null }> | null; error: unknown };

/** A fake client answering each `.range()` call with the next scripted page. */
function clientWith(pages: Page[]) {
  const seen: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
  let call = 0;

  const client = {
    from(table: string) {
      const record = { table, ops: [] as Array<[string, unknown[]]> };
      seen.push(record);
      const builder: Record<string, unknown> = {
        select: (...a: unknown[]) => (record.ops.push(['select', a]), builder),
        eq: (...a: unknown[]) => (record.ops.push(['eq', a]), builder),
        order: (...a: unknown[]) => (record.ops.push(['order', a]), builder),
        range: (...a: unknown[]) => {
          record.ops.push(['range', a]);
          const page = pages[call] ?? { data: [], error: null };
          call += 1;
          return Promise.resolve(page);
        },
      };
      return builder;
    },
  };

  return { client, seen };
}

const ids = (n: number, offset = 0) =>
  Array.from({ length: n }, (_, i) => ({ user_id: `u-${String(i + offset).padStart(5, '0')}` }));

beforeEach(() => jest.clearAllMocks());

describe('listUserIdsWithSwitchOn', () => {
  it('asks business_profiles for the user ids with that one column true, in a stable order', async () => {
    const { client, seen } = clientWith([{ data: ids(2), error: null }]);
    const repo = new BusinessProfileRepository(client as never);

    const result = await repo.listUserIdsWithSwitchOn('abandoned_recovery_enabled');

    expect(result).toEqual({ data: ['u-00000', 'u-00001'], error: null });
    expect(seen[0].table).toBe('business_profiles');
    expect(seen[0].ops).toContainEqual(['select', ['user_id']]);
    expect(seen[0].ops).toContainEqual(['eq', ['abandoned_recovery_enabled', true]]);
    expect(seen[0].ops).toContainEqual(['order', ['user_id', { ascending: true }]]);
    expect(seen[0].ops).toContainEqual(['range', [0, 999]]);
  });

  it('reads the intake column when asked for it', async () => {
    const { client, seen } = clientWith([{ data: [], error: null }]);
    const repo = new BusinessProfileRepository(client as never);

    await repo.listUserIdsWithSwitchOn('intake_reminder_enabled');

    expect(seen[0].ops).toContainEqual(['eq', ['intake_reminder_enabled', true]]);
  });

  it('returns an empty list, not an error, when nobody has it on', async () => {
    const { client } = clientWith([{ data: [], error: null }]);
    const repo = new BusinessProfileRepository(client as never);

    expect(await repo.listUserIdsWithSwitchOn('intake_reminder_enabled')).toEqual({ data: [], error: null });
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it('pages past the 1000-row cap and stops on a short page', async () => {
    const { client, seen } = clientWith([
      { data: ids(1000), error: null },
      { data: ids(3, 1000), error: null },
    ]);
    const repo = new BusinessProfileRepository(client as never);

    const result = await repo.listUserIdsWithSwitchOn('abandoned_recovery_enabled');

    expect(result.data).toHaveLength(1003);
    expect(seen).toHaveLength(2);
    expect(seen[1].ops).toContainEqual(['range', [1000, 1999]]);
  });

  it('a failed read is an error and never a partial or empty list, logged once', async () => {
    const { client } = clientWith([
      { data: ids(1000), error: null },
      { data: null, error: new Error('statement timeout') },
    ]);
    const repo = new BusinessProfileRepository(client as never);

    const result = await repo.listUserIdsWithSwitchOn('abandoned_recovery_enabled');

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });

  it('skips a row with no user id rather than listing an empty string', async () => {
    const { client } = clientWith([{ data: [{ user_id: 'u-1' }, { user_id: null }], error: null }]);
    const repo = new BusinessProfileRepository(client as never);

    expect((await repo.listUserIdsWithSwitchOn('intake_reminder_enabled')).data).toEqual(['u-1']);
  });
});

/**
 * `getOverdueReminderDays`: the invoice chaser's own late-reminder days, so its
 * card can name them (OQ-13 b). Scoped to the owner, and `null` rather than a
 * default, because `overdueMilestones` owns the default.
 */
describe('getOverdueReminderDays', () => {
  function singleRowClient(result: { data: unknown; error: unknown }) {
    const ops: Array<[string, unknown[]]> = [];
    const builder: Record<string, unknown> = {
      select: (...a: unknown[]) => (ops.push(['select', a]), builder),
      eq: (...a: unknown[]) => (ops.push(['eq', a]), builder),
      maybeSingle: () => Promise.resolve(result),
    };
    return { client: { from: (table: string) => (ops.push(['from', [table]]), builder) }, ops };
  }

  it('reads the one column for this owner only', async () => {
    const { client, ops } = singleRowClient({ data: { payment_overdue_reminder_days: [1, 3, 7] }, error: null });
    const repo = new BusinessProfileRepository(client as never);

    expect(await repo.getOverdueReminderDays('u-1')).toEqual({ data: [1, 3, 7], error: null });
    expect(ops).toContainEqual(['from', ['business_profiles']]);
    expect(ops).toContainEqual(['select', ['payment_overdue_reminder_days']]);
    expect(ops).toContainEqual(['eq', ['user_id', 'u-1']]);
  });

  it('returns null, not a default, when the column is empty or there is no row', async () => {
    const empty = singleRowClient({ data: { payment_overdue_reminder_days: null }, error: null });
    expect((await new BusinessProfileRepository(empty.client as never).getOverdueReminderDays('u-1')).data).toBeNull();

    const none = singleRowClient({ data: null, error: null });
    expect((await new BusinessProfileRepository(none.client as never).getOverdueReminderDays('u-1')).data).toBeNull();
  });

  it('a failed read is an error, logged once', async () => {
    const { client } = singleRowClient({ data: null, error: new Error('timeout') });
    const repo = new BusinessProfileRepository(client as never);

    const result = await repo.getOverdueReminderDays('u-1');

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });
});

/**
 * A cold lead is cold in the owner's own vocabulary, not in a hardcoded one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BUG, AS MEASURED
 *
 * The detector asked for `['lead', 'new_lead', 'prospect', 'enquiry']`.
 * Pipeline stages are PER USER, seeded by vertical at onboarding, so a fixed
 * list is a guess about somebody else's business. Checked against live data on
 * 2026-12-04, of the eight stage keys actually in use the guess caught ONE:
 *
 *   `inquiry`   6 contacts, 3 accounts — MISSED; the list spelled it `enquiry`
 *   `trial`     7 contacts            — MISSED
 *   `prospect`  0 contacts, ever      — it is a stage TYPE, not a key
 *   `new_lead`  0 contacts, ever
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS TEST ASSERTS THE QUERY AND NOT THE ROWS
 *
 * The fix is `{ $semantic: 'lead' }`, and the resolution happens in the BizQL
 * compiler: `contacts.stage` declares `semanticColumn: 'stage_type'`, so the
 * term becomes whatever THIS owner called their lead stage. That translation is
 * the compiler's property and has its own tests.
 *
 * What belongs here is that the detector speaks vocabulary rather than storage
 * values — because a literal creeping back in is the regression, and it would
 * be invisible in a row count on an account that happens to use `lead`. The
 * end-to-end behaviour is verified against real accounts by
 * `npm run insight:dry-run`, which is what found the bug in the first place.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const runBusinessQuery = jest.fn();
jest.mock('@/lib/business-os/bizql', () => ({
  runBusinessQuery: (...args: unknown[]) => runBusinessQuery(...args),
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import { CrmColdLeadsDetector } from '../CrmColdLeadsDetector';

const DAY = 24 * 60 * 60 * 1000;
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();

/** Everything except the contacts read, which comes from the mocked BizQL. */
function supabase() {
  return {
    from() {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit', 'not']) {
        chain[m] = () => chain;
      }
      /* No recent activity, so every lead returned counts as cold. */
      chain.then = (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        resolve({ data: [], error: null });
      return chain;
    },
  };
}

function detector() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = new CrmColdLeadsDetector(supabase() as any);
  (d as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  return d;
}

const USER = '08456106-aa50-4810-b12c-7ca84102da31';
const contact = (id: string, stage: string, daysOld = 60) => ({
  id,
  first_name: 'A',
  last_name: 'B',
  email: `${id}@example.com`,
  stage,
  created_at: iso(daysOld),
});

/** The query the detector issued, as the single source for every assertion. */
const issued = () => runBusinessQuery.mock.calls[0]?.[0] as Record<string, any>;
const context = () => runBusinessQuery.mock.calls[0]?.[1] as Record<string, unknown>;

beforeEach(() => {
  runBusinessQuery.mockReset();
  runBusinessQuery.mockResolvedValue({ op: 'find', entity: 'contacts', rows: [] });
});

describe('crm_cold_leads and the owner’s stage vocabulary', () => {
  it('asks BizQL for contacts, not the table directly', async () => {
    await detector().evaluate(USER);

    expect(runBusinessQuery).toHaveBeenCalledTimes(1);
    expect(issued().op).toBe('find');
    expect(issued().entity).toBe('contacts');
  });

  it('asks in vocabulary, so the compiler resolves this owner’s own stage keys', async () => {
    await detector().evaluate(USER);

    const stageFilter = issued().where.find((w: { field: string }) => w.field === 'stage');
    expect(stageFilter.value).toEqual([{ $semantic: 'lead' }, { $semantic: 'prospect' }]);
  });

  it('names no storage value at all — the regression this guards', async () => {
    await detector().evaluate(USER);

    /*
     * The old guess, and the live keys it missed. None may appear anywhere in
     * the query: a literal here is invisible on an account that happens to use
     * `lead` and silently blind on every account that does not.
     */
    const asText = JSON.stringify(issued());
    for (const literal of ['enquiry', 'new_lead', 'inquiry', 'trial', 'qualified']) {
      expect(asText).not.toContain(literal);
    }
  });

  it('hands the owner id through the context, never the query', async () => {
    await detector().evaluate(USER);

    /*
     * The compiler forces `user_id` from the context, so a query cannot reach
     * another tenant even if it tried to. Asserting the id is NOT in the query
     * is asserting that boundary is where BizQL puts it.
     */
    expect(context().userId).toBe(USER);
    expect(JSON.stringify(issued())).not.toContain(USER);
  });

  it('reports the leads BizQL returned', async () => {
    runBusinessQuery.mockResolvedValue({
      op: 'find',
      entity: 'contacts',
      rows: [contact('c1', 'inquiry'), contact('c2', 'trial')],
    });

    const result = await detector().evaluate(USER);

    expect(result?.affectedCount).toBe(2);
  });

  it('does not report a lead that arrived after the cold threshold', async () => {
    runBusinessQuery.mockResolvedValue({
      op: 'find',
      entity: 'contacts',
      rows: [contact('c1', 'inquiry', 1)],
    });

    expect(await detector().evaluate(USER)).toBeNull();
  });

  it('says nothing when there are no leads, rather than reporting zero', async () => {
    expect(await detector().evaluate(USER)).toBeNull();
  });

  it('caps the read, so a reported count is never a page size', async () => {
    await detector().evaluate(USER);
    expect(issued().limit).toBeGreaterThanOrEqual(500);
  });
});

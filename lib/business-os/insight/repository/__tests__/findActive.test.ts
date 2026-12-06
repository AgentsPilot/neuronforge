/**
 * Reading an insight is not dealing with it.
 *
 * `findActive` asked for `status = 'new'` alone while the advisor card stamps
 * whatever it renders as `viewed`. So an insight left the dashboard the first
 * time the owner looked at it, permanently: nothing resets the status, and
 * re-detection finds the row by `('new','viewed')` and updates it in place
 * rather than creating a new one.
 *
 * On the live account a card reporting a genuinely broken booking link had
 * already gone this way.
 */

import { InsightRepository } from '../InsightRepository';
import { OPEN_STATUSES } from '@/lib/business-os/insight/openStatuses';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

interface Row {
  id: string;
  status: string;
  snoozed_until?: string | null;
  resolved_at?: string | null;
  /**
   * Which detector wrote the row.
   *
   * Needed by the de-duplication case below: an `automated` row and an open row
   * from the SAME detector are a duplicate pair, and nothing can pair them
   * without this field.
   */
  detector_id?: string | null;
}

/**
 * Captures the status filter each half of the query asked for, and every `.or()`
 * it issued.
 *
 * The `.or()` capture exists because `snoozed` is now an open status: the list
 * alone would put every put-off card back on screen, and the snooze-expiry
 * clause is the only thing keeping it off. A test that cannot see that clause
 * cannot tell the pairing is still there.
 */
function mockSupabase(
  rows: Row[],
  captured: { statuses: string[][]; ors: string[] }
) {
  return {
    from() {
      let wanted: string[] = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: string) => {
          if (col === 'status') { wanted = [val]; captured.statuses.push(wanted); }
          return chain;
        },
        in: (col: string, vals: string[]) => {
          if (col === 'status') { wanted = [...vals]; captured.statuses.push(wanted); }
          return chain;
        },
        or: (clause: string) => { captured.ors.push(clause); return chain; },
        gte: () => chain,
        order: () => chain,
        limit: async () => ({ data: rows.filter(r => wanted.includes(r.status)), error: null }),
      };
      return chain;
    },
  };
}

function findActive(rows: Row[]) {
  const captured = { statuses: [] as string[][], ors: [] as string[] };
  const repository = new InsightRepository(mockSupabase(rows, captured) as never);
  return repository.findActive('user-1').then(result => ({ result, captured }));
}

describe('findActive', () => {
  it('still returns an insight the owner has looked at', async () => {
    // The regression, stated directly.
    const { result } = await findActive([{ id: 'i1', status: 'viewed' }]);

    expect(result.data?.map(r => r.id)).toContain('i1');
  });

  it('returns new and viewed together', async () => {
    const { result } = await findActive([
      { id: 'i1', status: 'new' },
      { id: 'i2', status: 'viewed' },
    ]);

    expect(result.data?.map(r => r.id).sort()).toEqual(['i1', 'i2']);
  });

  it('asks for every open status in one query rather than filtering after', async () => {
    const { captured } = await findActive([]);

    /*
     * Read from the list rather than restated, which is the point of the test:
     * it checks that the QUERY does the filtering, not that the list has any
     * particular members. Spelling them out here is what made it fail when
     * `snoozed` was added — a snoozed row is an open finding, so that the
     * identity branch updates it instead of inserting a sibling beside it, and
     * so it can eventually close at all. The snooze-expiry `.or` clause is what
     * keeps it off screen until the owner asked to see it again.
     */
    expect(captured.statuses).toContainEqual([...OPEN_STATUSES]);
  });

  it('pairs the open statuses with the snooze-expiry filter, so a live snooze stays hidden', async () => {
    const { captured } = await findActive([]);

    /*
     * The pairing OPEN_STATUSES' header calls for. Without it, adding `snoozed`
     * to that list would have put every put-off card straight back on screen.
     */
    expect(captured.statuses).toContainEqual([...OPEN_STATUSES]);
    expect(captured.ors.some(clause => clause.includes('snoozed_until'))).toBe(true);
  });

  it('does not return what a person closed', async () => {
    /*
     * `dismissed` is "no" and `acted` is "I did it myself". Both are finished
     * decisions and neither belongs on the deck.
     *
     * `automated` used to be listed here too, and it is a different thing
     * entirely — see the test below.
     */
    const { result } = await findActive([
      { id: 'i1', status: 'dismissed' },
      { id: 'i2', status: 'acted' },
    ]);

    expect(result.data).toEqual([]);
  });

  it('DOES return work handed to an agent, because that is not closed', async () => {
    /*
     * ───────────────────────────────────────────────────────────────────────
     * "I ACTIVATED THE CHASER OR AGENT AND I DO NOT SEE IT IN THE CARDS."
     *
     * Pressing "handle this for me" installs the agent and moves the insight
     * to `automated`, which was in neither `OPEN_STATUSES` nor the resolved
     * half — so the card left the deck at the exact moment it finally had
     * something worth saying. On the reporting account `crm_cold_leads`
     * disappeared the second its agent was installed.
     *
     * It is not resolved: the leads are still cold and the agent has not
     * finished. It is not pending: nothing is being asked of the owner. It is
     * the hand-off, and `gaps/coverage.ts` is explicit that a hand-off must
     * never be silent in either direction.
     *
     * This test was previously the opposite assertion, grouped with the
     * statuses a PERSON closed. Delegating is not closing.
     * ───────────────────────────────────────────────────────────────────────
     */
    const { result } = await findActive([{ id: 'i3', status: 'automated' }]);

    expect(result.data?.map(row => row.id)).toContain('i3');
  });

  it('drops an agent-handled row that an OPEN row already speaks for', async () => {
    /*
     * `automated` is not an open status, so `create` does not find it when the
     * detector fires again and inserts a SIBLING beside it — the same
     * duplicate-generator shape `snoozed` had before D5. Hidden while the
     * bucket was hidden; surfacing the bucket surfaced them, and
     * `cash_ar_overdue` appeared twice in one deck.
     *
     * The OPEN row wins: it is the one this run refreshed, so it carries the
     * current figures and the current `handled_by`.
     */
    const { result } = await findActive([
      { id: 'open', status: 'viewed', detector_id: 'cash_ar_overdue' },
      { id: 'stale', status: 'automated', detector_id: 'cash_ar_overdue' },
      { id: 'alone', status: 'automated', detector_id: 'crm_cold_leads' },
    ]);

    const ids = result.data?.map(row => row.id) ?? [];
    expect(ids).toContain('open');
    expect(ids).toContain('alone');
    expect(ids).not.toContain('stale');
  });

  it('still returns a recently resolved insight so it can say so', async () => {
    const { result } = await findActive([{ id: 'i1', status: 'resolved', resolved_at: new Date().toISOString() }]);

    expect(result.data?.map(r => r.id)).toContain('i1');
  });
});

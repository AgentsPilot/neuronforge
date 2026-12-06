/**
 * The summary strip's figures must not be derived from the filter it offers.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS PINS, AND WHY IT IS A SOURCE GUARD
 *
 * Every cell of the orders summary strip is a filter. While `totals` were
 * summed over the FILTERED set, clicking Collected returned outstanding,
 * overdue, cancelled and refunded as 0, so the strip rewrote itself to four
 * zeroes and one figure. Each click reset the numbers it existed to compare.
 *
 * The component suite cannot catch this: the strip takes `totals` as a prop and
 * faithfully renders whatever it is handed. The bug lives entirely in which set
 * this route sums — a one-word change (`searched` → `sorted`) that leaves every
 * other test green. That exact mutation was tried: 544 tests passed.
 *
 * Extracting the pipeline into a pure function would allow a behavioural test
 * and is the better long-term shape, but it is a refactor of a money endpoint.
 * Until then this guards the invariant the way the codebase already guards
 * others (`planSurfaces.guard`, `mutationOrSelect.guard`): structurally, on the
 * source.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const route = fs.readFileSync(
  path.join(process.cwd(), 'app/api/payments/money/route.ts'),
  'utf8'
);

describe('the money route separates what it summarises from what it lists', () => {
  it('sums the totals over the UNFILTERED set', () => {
    // The whole bug in one line. `sorted`/`filtered` here is the regression.
    expect(route).toMatch(/const totals = totalMoney\(searched\)/);
    expect(route).not.toMatch(/const totals = totalMoney\((?:sorted|filtered)\)/);
  });

  it('builds `searched` from the search alone, never the filter', () => {
    /*
     * Bounded at `const beforeKind`, not `const filtered`.
     *
     * The pipeline gained a step — `searched → beforeKind (filter + method) →
     * filtered (kind)` — and this slice used to run all the way to `filtered`,
     * swallowing `beforeKind` with it. It then reported the `matchesFilter`
     * that belongs to the row list as if it had leaked into the summary.
     *
     * The rule is unchanged: whatever builds `searched` may consult the search
     * and nothing else. Only the end of the window moved.
     */
    const searched = route.slice(
      route.indexOf('const searched ='),
      route.indexOf('const beforeKind =')
    );

    /* `terms` is the parsed search, and the only input `searched` may consult.
       It was `needle`, a lowercased substring, before the search learned to
       read amounts and periods; the rule it enforces has not changed. */
    expect(searched).toContain('terms');
    // `matchesFilter` belongs to the row list, not to the summary.
    expect(searched).not.toContain('matchesFilter');
  });

  it('applies the filter on top of the search, so the two stay nested', () => {
    /*
     * Still nested, one step further down. The KPI filter and the method now
     * land on `beforeKind`, and `filtered` narrows THAT by kind — so the chain
     * from `searched` is unbroken and each stage is a subset of the last.
     * Built from `allItems` at any point, searching would stop narrowing the
     * rows, which is the regression this protects.
     */
    expect(route).toMatch(/const beforeKind = searched\.filter\(/);
    expect(route).toContain('matchesFilter(item, filter)');
    expect(route).toMatch(/const filtered = beforeKind\.filter\(/);
  });

  it('paginates on the filtered count, not the summarised one', () => {
    // The list narrows when a KPI is clicked even though the strip does not;
    // these two counts are meant to disagree.
    expect(route).toMatch(/total: filtered\.length/);
    expect(route).toMatch(/summaryCount: searched\.length/);
  });
});

/**
 * The page window is cut per KIND, which is a second instance of the same
 * mistake as the one above.
 *
 * The orders page shows two views — a booking contains its money, an invoice
 * with no booking is the money — and the split used to happen in the browser,
 * over the ten rows this route had already chosen from the mixed list. So each
 * view showed its share of one page. Measured on a real account: 19 bookings
 * and 3 standalone invoices, which put ten bookings and nothing else on page 2,
 * so "invoices without an order" rendered EMPTY while the pager still offered
 * three pages. Page 3 was the mirror image, with the orders view blank.
 *
 * Structural for the same reason as the guard above: the component renders
 * whatever rows it is handed, so no component test can see this, and the whole
 * fault is which set the page window is taken from.
 */
describe('the money route pages within the chosen kind', () => {
  it('accepts a kind, defaulting to the mixed list for callers that send none', () => {
    // 'all' matters: the CRM drawer's `fetchContactMoney` sends no kind and
    // must keep seeing both.
    expect(route).toMatch(/kind: z\s*\n?\s*\.enum\(\['all', 'booking', 'standalone'\]\)|kind: z\.enum\(\['all', 'booking', 'standalone'\]\)/);
    expect(route).toContain(".default('all')");
    expect(route).toMatch(/kind: url\.searchParams\.get\('kind'\)/);
  });

  it('narrows the LIST by kind, so the pager offers the pages that view has', () => {
    const filtered = route.slice(
      route.indexOf('const filtered ='),
      route.indexOf('const sorted =')
    );
    expect(filtered).toContain("kind === 'all' || item.kind === kind");
  });

  it('does NOT narrow the summary by kind, which describes the whole book', () => {
    // Same invariant as the KPI filter: figures that re-derive from the view
    // offering them cannot be compared against each other.
    const searched = route.slice(
      route.indexOf('const searched ='),
      route.indexOf('const beforeKind =')
    );
    expect(searched).not.toContain('item.kind');
  });
});

/**
 * A figure and the list behind it must count the same money.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE REPORTED BUG
 *
 * Outstanding read 170 while the rows beneath it added to 140. Live account
 * 2026-11-16, booking 620f1457: a 30 USD invoice raised, paid, then refunded in
 * full, with the payment plan's second period still pending at 30 USD and never
 * invoiced.
 *
 * `totalMoney` sums `outstandingOf` — entries awaiting payment PLUS a plan's
 * unbilled owed periods — so it counted that 30, correctly. The `unpaid` filter
 * asked the item's ROLLED-UP status instead, and `rollUpStatus` returns early
 * for any entry status that is neither owed nor settled: with one `refunded`
 * entry it answers `refunded` and never looks at the schedule underneath. So
 * the row was excluded from the list while its money stayed in the figure.
 *
 * `overdue` already carried this correction, with a comment saying clicking a
 * figure must not show a shorter list than the number promised. `unpaid` did
 * not. This pins both.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('every KPI filter counts what its figure counts', () => {
  it('unpaid asks for owed money, not for a rolled-up status', () => {
    const unpaid = route.slice(route.indexOf("case 'unpaid':"), route.indexOf("case 'overdue':"));

    /* The status list cannot answer this: a refunded or partially refunded item
       can still owe an unbilled plan period. */
    expect(unpaid).not.toContain("includes(item.status)");
    expect(unpaid).toContain('outstandingOf(item) > 0');
  });

  /* Outstanding means NOT YET DUE: the owner's choice after QA read it as
     excluding late money. Overdue is beside it, not inside it. */
  it('unpaid leaves out what is late', () => {
    const unpaid = route.slice(route.indexOf("case 'unpaid':"), route.indexOf("case 'overdue':"));

    expect(unpaid).toContain('flow.outstanding - flow.overdue > 0');
  });

  it('overdue still counts entries AND plan periods', () => {
    const overdue = route.slice(route.indexOf("case 'overdue':"), route.indexOf("case 'paid':"));

    expect(overdue).toContain('isLateEntry');
    expect(overdue).toContain('isLatePeriod');
  });

  it('the figure and the filter share one definition of owed', () => {
    /*
     * `outstandingOf` is the per-row twin of what `totalMoney` sums. Importing
     * it here is what keeps the two from drifting: a second, local definition
     * of "owed" in this route is how the 170-versus-140 gap opened.
     */
    expect(route).toContain('outstandingOf');
    expect(route).toMatch(/import \{[\s\S]*outstandingOf[\s\S]*\} from '@\/lib\/payments\/moneyItems'/);
  });
});

import { CashRevenueAtRiskDetector } from '../CashRevenueAtRiskDetector';
import * as detectorQuery from '../../detectorQuery';

jest.mock('../../detectorQuery');

const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');

beforeEach(stub.__reset);

/* The fixtures stay keyed by TABLE; the catalog keys are mapped once here. */
const ENTITY_FOR_TABLE: Record<string, string> = {
  payment_invoices: 'invoices',
  payment_plan_installments: 'installments',
  proposals: 'proposals',
};

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

interface Row { id: string; created_at: string; [k: string]: unknown }

/**
 * Honours the `lt('created_at', …)` age filter, because the age filter is the
 * whole subject: a mock that returned every row regardless would make the
 * "stays silent for a fresh invoice" test pass for the wrong reason.
 */
/*
 * No hand-rolled client. The stub applies the clauses the detector declares —
 * the `created_at < agedBefore` bound and the status filters — where the mock
 * this replaces honoured only the `lt` and ignored `.in('status', …)`.
 *
 * The owner's milestone days come from `businessProfileRepository` now, not
 * from a query: `business_profile` is declared `queryable: false`, so
 * configuration is a repository read. Mocked to return no profile, on purpose
 * and for the reason the old `maybeSingle` stub gave — `overdueMilestones` owns
 * the default, so a business that has never been asked behaves exactly as the
 * platform default and this fixture does not become a second copy of [1,3,7].
 */
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: {
    findByUserId: jest.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

/*
 * `dueDays` is part of the fixture now, and it was absent.
 *
 * The finding ages invoices by `created_at` — "what have I billed that has not
 * arrived" is a question about the issue date — but the CHASE may only touch
 * what is actually late. An invoice raised thirty days ago on forty-five-day
 * terms is outstanding and is not overdue.
 *
 * Defaults to TWENTY days past due, which is both genuinely late AND past the
 * last milestone of the default schedule — `overdueMilestones`' own
 * `[3, 7, 14]`, which a profile that has never been asked falls back to.
 *
 * It was ten, and ten is the interesting number: late, and still inside the
 * chaser's reach. The action is now narrowed twice over — late, and past what
 * the deterministic chaser will ever send again — so ten days produced a
 * finding with no chase offer, which is correct and is not what these cases are
 * about. "Is a reachable invoice withheld from the agent" has a case of its own
 * below.
 *
 * `dueDays: -14` makes one that is not late at all.
 */
function invoices(n: number, days: number, amount = 500, dueDays = 20): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `inv-${days}-${i}`, created_at: ago(days),
    /*
     * `sent` is on every row now, and it has to be: the detector filters
     * `status in ISSUED_INVOICE_STATUSES` (`sent | pending | overdue`), which
     * the chainable mock this replaces ignored. A raised invoice carries one.
     */
    status: 'sent',
    due_date: ago(dueDays).slice(0, 10),
    amount, refunded_amount: 0, currency: 'USD', contact_id: `c${i}`,
  }));
}

function detector(tables: Record<string, Row[]>) {
  for (const [table, entity] of Object.entries(ENTITY_FOR_TABLE)) {
    stub.__setRows(entity, tables[table] ?? []);
  }

  const d = new CashRevenueAtRiskDetector({} as never);
  (d as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  (d as unknown as { logDetection: () => void }).logDetection = () => {};
  return d;
}

describe('CashRevenueAtRiskDetector', () => {
  it('stays silent for a single invoice raised minutes ago', async () => {
    /*
     * The case that produced a real card: an invoice created at 03:10 and paid
     * at 03:56 was reported as "$500 needs attention". Nothing is at risk the
     * moment it is raised, and `chase_overdue_invoices` already chases late
     * invoices.
     */
    const d = detector({ payment_invoices: invoices(1, 0) });
    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('stays silent for one aged invoice — that is a row, not a pattern', async () => {
    const d = detector({ payment_invoices: invoices(1, 30) });
    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('stays silent for three invoices that are all too recent', async () => {
    const d = detector({ payment_invoices: invoices(3, 2) });
    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('reports three aged items as a pattern', async () => {
    const d = detector({ payment_invoices: invoices(3, 30) });
    const result = await d.evaluate('user-1');

    expect(result).not.toBeNull();
    expect(result!.estimatedImpactUsd).toBe(1500);
    // People to chase, not documents: one client with three unpaid instalments
    // is one call.
    expect(result!.affectedCount).toBe(3);
    expect(result!.affectedEntityIds).toHaveLength(3);
  });

  it('counts a late invoice the chaser can still reach, and does NOT offer the agent', async () => {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE SECOND HALF OF THE SAME SPLIT.
     *
     * Ten days past due, against the default milestones `[3, 7, 14]`. The money
     * is late, so the finding counts it — and the deterministic chaser has a
     * day 14 still to come, so this invoice is its business and not the agent's.
     *
     * This card's paired process installs an AGENT whose find starts after the
     * chaser's last milestone. Offering it here promised work whose first query
     * would return nothing: a business whose clients settle on day 5 was being
     * sold a collection agent with an empty list.
     *
     * `chaserCanStillReach` is the predicate; the `invoice_unpaid` gap has used
     * it for the same question since it was written.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const d = detector({ payment_invoices: invoices(3, 30, 500, 10) });
    const result = await d.evaluate('user-1');

    expect(result).not.toBeNull();
    /* Counted: the money is late and has not arrived. */
    expect(result!.estimatedImpactUsd).toBe(1500);
    /* Not offered: the chaser will speak again on day 14. */
    expect(result!.affectedEntityIds).toHaveLength(0);
    expect(result!.pairedProcessId).toBeUndefined();
  });

  it('counts money not yet due, and does NOT offer to chase it', async () => {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE SPLIT THIS DETECTOR HAS TO MAKE, AND DID NOT.
     *
     * Three invoices raised thirty days ago on forty-five-day terms. They are
     * outstanding — that is this card's subject, and the total must include
     * them — and not one of them is late.
     *
     * Every id used to travel as `affectedEntityIds`, which is what the chase
     * acts on. Five real invoices were chased that way, by up to nineteen days
     * before they were owed: INV-00022, 23 and 24 chased on 22 October against
     * a due date of 4 November.
     *
     * So the finding keeps counting by issue date and the action is narrowed to
     * what the due date says is late.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const d = detector({ payment_invoices: invoices(3, 30, 500, -15) });
    const result = await d.evaluate('user-1');

    expect(result).not.toBeNull();
    /* Counted: it is money that has not arrived. */
    expect(result!.estimatedImpactUsd).toBe(1500);
    /* Not chaseable: nobody owes it yet. */
    expect(result!.affectedEntityIds).toHaveLength(0);
  });

  it('counts only the aged ones when a business has both', async () => {
    const d = detector({
      payment_invoices: [...invoices(3, 30), ...invoices(5, 1, 900)],
    });

    const result = await d.evaluate('user-1');
    // £4,500 of fresh invoices is not at risk and must not inflate the total.
    expect(result!.estimatedImpactUsd).toBe(1500);
  });
});

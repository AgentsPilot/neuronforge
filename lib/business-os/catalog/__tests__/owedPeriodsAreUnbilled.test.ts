/**
 * A plan period billed through its own invoice is never counted as owed by the
 * chat a second time.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money audit 2026-12-11, item #9. The booking path linked payment 1 to its
 * invoice and left the period `pending`, so "how much does X owe" counted the
 * unpaid invoice AND the unpaid period.
 *
 * The fix is NOT in the catalog. It is:
 *   - the writer: `PaymentPlanRepository.stampFirstPeriodInvoice` marks the
 *     period `billed` (tested in `PaymentPlanRepository.bookingWrites.test.ts`);
 *   - the data: `supabase/SQL Scripts/20261213_first_plan_period_billed.sql`.
 *
 * This file pins the two catalog facts that protection relies on, both true of
 * the baseline catalog: the chat's owed routes ask for the `unpaid` term on
 * installments, and `unpaid` is exactly `pending` + `overdue`, so a `billed`
 * period is never in it.
 *
 * Catalog edits for #9 (a `billed` enum value, reworded descriptions, an
 * `invoice_id is_null` route predicate) were tried and REVERTED on 2026-12-13:
 * the chat golden set could not be re-run (no OpenAI credits) and the owner
 * chose to ship the baseline chat. See the Fix C workplan, deferred items.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { SEMANTIC_CATALOG } from '../catalog';

type Where = { field: string; op: string; value?: unknown };

const owesMoney = SEMANTIC_CATALOG.contacts.derived?.owes_money;
const routes = (Array.isArray(owesMoney?.expand) ? owesMoney!.expand : [owesMoney!.expand]) as Array<{
  relation?: string;
  where?: Where[];
}>;
const installmentsRoute = routes.find(route => route.relation === 'installments');
const status = SEMANTIC_CATALOG.installments.fields.status;

describe('who owes money, by plan periods', () => {
  it('asks for the unpaid term, and nothing beside it', () => {
    expect(installmentsRoute?.where).toEqual([
      { field: 'status', op: 'eq', value: { $semantic: 'unpaid' } },
    ]);
  });

  it('unpaid is pending and overdue only, so a billed period is never owed twice', () => {
    expect(status.semanticTerms?.unpaid).toEqual(['pending', 'overdue']);
    expect(status.semanticTerms?.unpaid).not.toContain('billed');
  });
});

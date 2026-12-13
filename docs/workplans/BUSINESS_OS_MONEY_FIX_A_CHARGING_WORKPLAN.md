# Workplan: Money fix A, charging (audit items #1, #2, #3, #11)

> **Last Updated**: 2026-12-11

**Developer:** Dev
**Requirement:** [MONEY_AUDIT_2026-12-11_SUMMARY.md](/docs/investigations/MONEY_AUDIT_2026-12-11_SUMMARY.md) (verified list), detail in [CHARGING](/docs/investigations/MONEY_AUDIT_2026-12-11_CHARGING.md) (C-2, C-3) and [DATA](/docs/investigations/MONEY_AUDIT_2026-12-11_DATA.md)
**Branch:** `fix/chat-coverage-batch` (shared tree; other work runs in parallel, so only the files listed below are touched)
**Date:** 2026-12-11
**Status:** Code Complete (Phase 2 done test-first; SA review points 1 to 11 folded in, point 2 report not run, see Recorded test results)

## Overview

Four ways a client can be asked for, or charged, money they do not owe. Each item below gives the root cause with file and line, the test that must fail on today's code before any fix, the smallest root fix, risks and rollback. No migration, no data write, no change to booking cancellation, and nothing about plans Stripe ended with unpaid periods (owner decision D-1 / F-3 is pending and stays out of scope).

Proof standard (DEV_RULES): test first, run alone, record the failing line here; then fix, re-run, run the existing tests in the same folders, then `npx jest --clearCache`.

Touched files already checked for `console.*`: `StripeInvoiceService.ts`, `raiseInvoiceForPayment.ts`, `raisePlanSubscription.ts`, `PaymentReminderService.ts`, the intent route and the invoice page all have 0. Any other touched file is checked in Phase 2 and the count reported.

---

## Table of Contents

- [Item #1: invoice lines added twice at Stripe](#item-1-invoice-lines-added-twice-at-stripe)
- [Item #2: card plan paid late is charged twice](#item-2-card-plan-paid-late-is-charged-twice)
- [Item #3: a cancelled bill can still be paid](#item-3-a-cancelled-bill-can-still-be-paid)
- [Item #11: reminders chase a booking already paid on another invoice](#item-11-reminders-chase-a-booking-already-paid-on-another-invoice)
- [Files to create / modify](#files-to-create--modify)
- [Task list](#task-list)
- [Questions for SA](#questions-for-sa)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Change History](#change-history)

---

## Item #1: invoice lines added twice at Stripe

**Proof in Stripe:** INV-00045 (₪46.66) charged ₪93.32 on 2026-11-04 (transaction d0fb2245); the next period ₪46.66 separately; ₪139.98 paid for ₪93.32 owed.

### Root cause

- `lib/payments/raiseInvoiceForPayment.ts:174-186` calls `createInvoice` with `idempotencyKey: raise_invoice_<id>`.
- `lib/stripe/StripeInvoiceService.ts:178-196` passes that key to `invoices.create`, so a repeat within 24h gets the **same draft** back.
- `StripeInvoiceService.ts:199-213` then calls `invoiceItems.create` for each line with **no key**, so every repeat adds the lines again to that same draft.
- `raiseInvoiceForPayment.ts:188` finalises whatever the draft now totals. Nothing compares it with what we meant to bill.
- Triggers: a retry after `finalizeForPayment` or the id write failed; a second load of the pay panel (`components/public/InvoicePaymentPanel.tsx:75-108`), two tabs, or React strict mode running the effect twice in dev.

### Failing test (written first)

`lib/stripe/__tests__/invoiceLinesAreAddedOnce.test.ts`
- A fake Stripe (`jest.mock('stripe')`) that honours idempotency keys like Stripe does: same key returns the cached object, no key always creates.
- Call `createInvoice` twice with the same params and `idempotencyKey: 'raise_invoice_X'`, one line of 4666 minor units.
- Assert the fake draft holds **one** line and totals **4666**. Today it holds two and totals 9332, so the test fails.

`lib/payments/__tests__/aDoubledDraftIsNeverFinalised.test.ts`
- `createInvoice` mocked to return a draft whose `total` is twice the sum of the lines sent.
- Assert `finalizeForPayment` is **not** called, nothing is written to `payment_invoices`, and the outcome is `{ ok: false }`. Today finalise is called, so the test fails.

### Fix

1. **Per-line keys** (`StripeInvoiceService.createInvoice`): when the caller passes `idempotencyKey`, each `invoiceItems.create` gets `${idempotencyKey}_line_${index}`. A replay then returns the line already added instead of adding another. Callers that pass no key (`BookingLifecycleService.ts:2147`, `InvoiceDeliveryService.ts:371`) are unchanged; their missing key is C-9 and not in this batch.
2. **Return the draft `total`** in `StripeInvoiceResult` (new optional field, additive).
3. **Backstop** (`raiseInvoiceForPayment`): before `finalizeForPayment`, compare the draft `total` with the sum of `quantity × unit_price` of the lines we sent. If they differ: `logger.error` with invoice id, Stripe invoice id, expected and actual; do not finalise; do not write the id; return a new reason `amount_mismatch` (the intent route already maps every refusal to `not_billed_yet`, so the client sees bank details, never a card form). `total`, not `amount_due`, because `amount_due` drops after finalisation when the customer has credit, which is legitimate.
4. **Client dedupe (optional, SA to decide):** in `InvoicePaymentPanel`, share one in-flight request per `invoiceId + token` (module-level promise map) so a strict-mode double effect makes one call. Reason: with keys in place, a second concurrent call gets Stripe's 409 "key in use", which would hide the card form in that tab. Safe either way; it only affects UX.

### Risks

- A line-item replay with different parameters (owner edited the invoice between two raises within 24h) makes Stripe reject with an idempotency error. That ends as `stripe_failed` and bank details, never a double charge. Acceptable.
- An already-doubled draft at Stripe from before the fix is refused by the backstop for good. Correct: it must never be finalised. Logged so it can be found.
- After 24h the invoice key expires and a retry creates a fresh draft (lines once). The old draft stays unfinalised and unpayable. No money risk.

### Rollback

Revert the two files (and the panel if changed). No data or schema involved.

---

## Item #2: card plan paid late is charged twice

**Live pre-state (test mode):** bookings 2cbeebf7 and 30ed740a already have period 2 invoiced by the cron while no subscription exists.

### Root cause

- `lib/services/PaymentReminderService.ts:2299-2398` (`planCanNoLongerCharge`, no-subscription branch) answers "invoice it" when the plan has no subscription row (2346) or every row belongs to another sale (2391). It never asks whether the sale is a **card plan** (`scheduling_services.collection = 'online'`). An owner-booked card plan has no subscription until the client pays period 1 (`raisePlanSubscription.ts:5-27` explains why), so when period 1 is late the cron invoices period 2.
- `lib/payments/raiseInvoiceForPayment.ts:136-146` calls `raisePlanSubscription` for **any** invoice on the booking, including that period-2 invoice.
- `lib/payments/raisePlanSubscription.ts:103-120,174-204` only refuses when a period already has `subscription_id` (117). It does not look at `invoice_id` or `status`, and creates a subscription with `plan_count = periods.length`, charging every period again, while the other invoice is still open.
- `bindPlanSubscription.ts:449-470` then adopts every period of the booking where `subscription_id` is null (`adoptPeriodsIntoSubscription`, `PaymentPlanRepository.ts:1658-1668`), billed or not. So the subscription and our invoice both own period 2.

### Failing tests (written first)

`lib/services/__tests__/PaymentReminderService.cardPlanWaitsForItsSubscription.test.ts`
- Real `PaymentReminderService` (same harness as `PaymentReminderService.settledGuard.test.ts`), calling the private `planCanNoLongerCharge` with a supabase double and mocked repositories.
- Stage: no `subscription_id`, `payment_plan_id` set, `booking_id` set; no subscription rows; the booking's service is `collection: 'online'` with instalments; period 1 is unpaid.
- Assert `false` (do not invoice). Today `true` (line 2346), so the test fails.
- Controls that must keep passing: same shape with `collection: 'invoice'` gives `true`; card plan whose period 1 is settled and still has no subscription gives `true` (it has fallen back to invoices, see the fix).

`lib/payments/__tests__/aCardPlanSubscriptionNeverRepeatsAPeriod.test.ts` (harness of `aCardPlanIsRaisedWhereTheClientIs.test.ts`)
- Periods: 1 pending with `invoice_id = INV1`, 2 `billed` with `invoice_id = INV2`. Raise from INV2.
- Assert result `null` and `subscriptions.create` not called. Today a subscription for 2 periods is created, so the test fails.
- Also: raise from INV1 while period 2 is billed gives `null`; raise from INV1 with no later period invoiced still creates the subscription (unchanged happy path).

### Fix

1. **Cron, no-subscription branch:** before answering `true`, read the sale's service collection. If it is `'online'` (a card plan), answer `true` only when period 1 of this booking is settled (period status `paid`, or its linked invoice settled per `isSettledInvoice`, because the booking path leaves period 1 `pending` after payment: audit #9). Otherwise `false`: the period waits for the subscription that paying period 1 will create. Any read that fails answers `false`, keeping the method's fail-closed rule. Reads go through repositories (`schedulingBookingRepository` / `schedulingServiceRepository`, `paymentPlanRepository`, `paymentInvoiceRepository`); a small repository method is added only if no existing one returns `collection`.
2. **`raisePlanSubscription`:** also select `invoice_id, status` for the periods and return `null` (fall through to an ordinary invoice for this bill) when:
   - the invoice being raised is not period 1's (period 1's `invoice_id` set and different), or
   - any period after period 1 has an `invoice_id` or a status other than `pending`, or
   - period 1 is already `paid`.

   This is the user's "limit to periods with no invoice or payment", taken to its safe form: refuse rather than build a partial subscription, because a subscription that starts at period k would need a different `plan_count`, `cancel_at` and adoption scope, each a new way to get the count wrong.
3. **`bindPlanSubscription`:** no change. With (2) a subscription is only ever created when no later period is invoiced, so adopting every null-subscription period is correct.

Why the two halves agree: once period 1 is paid without a subscription (Stripe hiccup fallback, or the refusal above), (2) never raises one again for that sale, and (1) then invoices the later periods. While period 1 is unpaid, (1) invoices nothing, and paying period 1 raises a subscription for all periods.

**Pre-state bookings 2cbeebf7 / 30ed740a:** with (2), paying either open invoice is an ordinary invoice, no subscription; with (1), later periods are invoiced only after period 1 is settled. No data repair needed. Their shape is confirmed by a read-only query in Phase 2.

### Risks

- A card plan whose period 1 is never paid gets no later invoices. Intended: period 1 is still chased by its own reminders, and invoicing more on top of an unpaid card plan is what creates the double charge.
- The comment at 2276-2298 says the no-subscription branch exists for invoice-based plans. This change keeps that and only excludes card plans, so it does not reverse a deliberate behaviour. The comment at 2365-2382 (status not consulted) is untouched. The source guard `aLaterPeriodIsStillAskedFor.guard.test.ts` and the mirror `strandedPlanPeriods.test.ts` are re-run; the mirror gets the new case added, no assertion removed.
- A subscription started late charges from the day period 1 is paid, so later charge dates shift. Already true today and not changed here.

### Rollback

Revert `PaymentReminderService.ts`, `raisePlanSubscription.ts` and any repository method added. No data written.

---

## Item #3: a cancelled bill can still be paid

**Live today:** 29 cancelled bills, 0 paid, 1 payable through a live link.

### Root cause

- `app/api/public/invoice/[id]/intent/route.ts:125-130` refuses only paid and refunded.
- `intent/route.ts:205-227`: when Stripe reports the invoice `void` (cancelling a bill voids it at Stripe), the route clears our Stripe id and **raises the bill again**, so a cancelled bill gets a fresh, payable Stripe invoice.
- `lib/payments/raiseInvoiceForPayment.ts:88-101` never reads `status`.
- `app/invoice/[id]/page.tsx:194,221,403-425,577-630`: `isCancelled` means the `?payment=cancelled` query (an abandoned checkout), not a cancelled bill. A cancelled bill shows the "Pending" badge and the payment options, card panel included.
- The older `app/api/public/invoice/[id]/pay/route.ts:62-74` already refuses `cancelled` and `draft`.

### Failing tests (written first)

`lib/payments/__tests__/aCancelledBillIsNeverRaised.test.ts`
- `payment_invoices` double returns a row with `status: 'cancelled'`, no Stripe id.
- Assert `{ ok: false, reason: 'not_payable' }` and no Stripe call. Today it goes on to create an invoice, so the test fails.

`app/api/public/invoice/[id]/intent/__tests__/aCancelledBillCannotBePaid.test.ts`
- Access check, rate limit and Stripe mocked; invoice row `status: 'cancelled'`.
- Case A, no Stripe id: assert 409 `cancelled` and `raiseInvoiceForPayment` not called. Today it is called.
- Case B, Stripe id whose invoice is `void`: assert 409 `cancelled`, no `update` clearing the id, no re-raise. Today it re-raises.
- Case C, `status: 'draft'`: 409 `not_sent`, matching the pay route.

`app/invoice/[id]/__tests__/aCancelledBillShowsNothingToPay.guard.test.ts` (source guard; the page is a server component with many dependencies, the pattern used by the other `*.guard.test.ts` files)
- Asserts the page derives a cancelled-bill flag from `invoice.status === 'cancelled'`, that the payment-options block (and so `InvoicePaymentPanel`) is not rendered under it, and that the new copy keys exist in en, he and es. Fails today.

### Fix

1. `raiseInvoiceForPayment`: add `status` to the select; return `{ ok: false, reason: 'not_payable' }` for `cancelled` or `void`. **Not `draft`:** `app/api/proposal/[token]/route.ts:902` raises the invoice while it is still `draft` and only marks it `sent` right after (909-911). Refusing draft here would break card payment after quote acceptance.
2. Intent route: right after the paid/refunded checks, before any raise or the void re-raise, refuse `cancelled` / `void` with 409 `cancelled` and `draft` with 409 `not_sent`, as the pay route does. The void re-raise then only runs for a live bill (the 23-hour expired plan subscription it was written for).
3. Page: a `billCancelled` flag, true when `invoice.status` is `cancelled` or `void`; a "Cancelled" badge instead of "Pending"; a short banner, "This bill was cancelled. There is nothing to pay."; the payment-options block hidden (bank details too, since paying a cancelled bill by transfer is the same mistake). New keys in `lib/i18n/public-pages.ts` for en, he, es, no em dash. The existing `isCancelled` (abandoned checkout) is left as it is.

### Risks

- If the proposal route's `draft` to `sent` update fails, the intent route now refuses card payment on that invoice. The pay route already refuses it the same way, so the two now agree. Flagged for SA.
- The panel already treats any refusal as "render nothing", so no client-side change is needed for the new error codes.

### Rollback

Revert the route, `raiseInvoiceForPayment.ts`, the page and the i18n keys.

---

## Item #11: reminders chase a booking already paid on another invoice

**Example (test):** booking 8079b913: invoice d40aa0a2 (₪300) paid; a second ₪300 invoice 50a7624c on the same booking still `overdue` with 11 reminder rows.

**Owner rule:** hold (do not send) and show the owner. Never cancel the invoice automatically.

### Root cause

`lib/services/PaymentReminderService.ts:918-935` asks only whether **this** invoice is settled. It never looks at the booking, so a duplicate open invoice on a booking already paid in full is chased on every milestone.

### Approach: a hold check, using the existing hold mechanism

The pre-send gate (`lib/business-os/jobs/preSendGate.ts`) already has a slot for this: a check registered in `HOLD_CHECKS` (`lib/business-os/jobs/holdChecks.ts:84-87`) turns a send into a **hold**. A hold sends nothing, shows the owner a held card (`needsYouPresenter.ts:3100-3117`, reason line `held.reason.<code>`), lets the owner release it, and expires after `HOLD_DAYS` with nothing sent. That is exactly "hold and surface", with no new surface, and the invoice is never touched.

- New check `bookingPaidElsewhereCheck`, composed with `moneyCheck` for `invoice_chase` (both always run; reasons merged).
- Reason `booking_paid_on_another_invoice` when all of these hold:
  - the gate entity id is one of this user's invoices (an `installment:` key or a non-invoice id: no reason);
  - the invoice has a `booking_id`;
  - another invoice on the same booking is settled (`isSettledInvoice`, not refunded, not cancelled);
  - neither invoice is tied to a plan period or stage (`paymentPlanRepository.findInvoiceIdsNamedByPeriods`). This keeps plans, milestones and per-session billing out, where several invoices on one booking are normal.
- Facts read user-scoped through `paymentInvoiceRepository.findByBookingId` and `paymentPlanRepository`. A failed read gives `check_unreadable`, the registry's existing rule ("a check that cannot read its facts holds").
- Copy: `held.reason.booking_paid_on_another_invoice`, "This booking was already paid on another invoice." in en, he and es (`lib/business-os/translations/*.ts`), no em dash.

### Failing test (written first)

`lib/business-os/jobs/__tests__/aPaidBookingIsNotChasedTwice.test.ts`
- Repositories mocked with the 8079b913 shape: open invoice B and paid invoice A on one booking, neither linked to a period.
- Call `runHoldChecks({ jobId: 'invoice_chase', entityId: B, ... })`; assert the reasons include `booking_paid_on_another_invoice`. Today the reasons do not, so the test fails.
- Controls: plan booking (paid period-1 invoice, open period-2 invoice, both linked to periods) gives no such reason; booking with only the one open invoice gives none; `installment:<id>` entity gives none.

### Risks

- A false hold costs the owner one tap (release). A false send is a client asked to pay twice. The rule leans to hold.
- (Corrected per SA point 9.) While a hold is live, the next milestone is refused as `owned_by:owner` and does not hold again. Only after `HOLD_DAYS` can a later milestone hold again, and never after the owner released it (SA point 11). Once the owner cancels the duplicate invoice, the existing settled guard skips it and the card closes.
- (Corrected per SA code review 4.) The collection agent's statement also passes the `invoice_chase` gate, and its gate entity id is the statement's ANCHOR invoice (`InsightActionDispatchService.ts:910-912`), so the check does run for a statement: a statement whose anchor is a duplicate bill is held, and the owner can release it. Accepted behaviour.
- `HOLD_CHECKS` is shared Learning Loop infrastructure. This fills its documented slot rather than adding a pattern, but it is the one change SA should confirm. Fallback if SA prefers: a distinct skip in `dispatchReminderRow` plus an owner card, which needs a new surface and is larger.

### Rollback

Remove the check from `HOLD_CHECKS` and the copy keys. Any holds already recorded expire on their own after `HOLD_DAYS`.

---

## Files to create / modify

| File | Action | Item | Reason |
|---|---|---|---|
| `lib/stripe/StripeInvoiceService.ts` | modify | #1 | Per-line idempotency keys; return draft `total` |
| `lib/payments/raiseInvoiceForPayment.ts` | modify | #1, #3 | Amount backstop before finalise; refuse cancelled/void |
| `components/public/InvoicePaymentPanel.tsx` | modify (optional) | #1 | One in-flight request per invoice (SA to decide) |
| `lib/services/PaymentReminderService.ts` | modify | #2 | Card plan without subscription waits for period 1 |
| `lib/payments/raisePlanSubscription.ts` | modify | #2 | Refuse when a later period is invoiced or paid |
| `lib/repositories/SchedulingRepository.ts` | modify (only if needed) | #2 | Read a booking's service `collection`, user-scoped |
| `app/api/public/invoice/[id]/intent/route.ts` | modify | #3 | Refuse cancelled/void/draft before raise and void re-raise |
| `app/invoice/[id]/page.tsx` | modify | #3 | Cancelled state, no payment options |
| `lib/i18n/public-pages.ts` | modify | #3 | en/he/es copy |
| `lib/business-os/jobs/holdChecks.ts` | modify | #11 | Register `bookingPaidElsewhereCheck` for `invoice_chase` |
| `lib/business-os/jobs/sendCheckFacts.ts` or a new small module beside it | modify/create | #11 | Read the booking's invoices through repositories |
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | modify | #11 | Held reason line |
| `lib/payments/__tests__/strandedPlanPeriods.test.ts` | modify (additive) | #2 | Add the card-plan case to the mirror |
| 7 new test files named in each item | create | all | Test-first proof |

---

## Task list

- [ ] 1. SA reviews this workplan (Phase 1 ends here)
- [ ] 2. #1: write both tests, run alone, record the failing lines below
- [ ] 3. #1: per-line keys, `total`, backstop; tests pass; run `lib/stripe/__tests__` and `lib/payments/__tests__` targeted files touching these modules
- [ ] 4. #3: write the three tests, record failures
- [ ] 5. #3: refuse in `raiseInvoiceForPayment` and the intent route; page state and copy; tests pass
- [ ] 6. #2: read-only check of bookings 2cbeebf7 / 30ed740a shape
- [ ] 7. #2: write both tests, record failures
- [ ] 8. #2: cron branch and `raisePlanSubscription` refusal; tests pass; re-run `aLaterPeriodIsStillAskedFor.guard`, `strandedPlanPeriods`, `aCardPlanIsRaisedWhereTheClientIs`, `bindPlanSubscription`, `PaymentReminderService.*`
- [ ] 9. #11: write the test, record failure
- [ ] 10. #11: hold check and copy; test passes; re-run `lib/business-os/jobs/__tests__` and `lib/business-os/held/__tests__`
- [ ] 11. `npm run test:bos-entitlements` is not needed (no entitlements import); confirm none was added
- [ ] 12. `npx jest --clearCache`; scoped typecheck of touched files only if the user asks (standing preference)

### Recorded test failures (Phase 2)

| Item | Test | Before the fix (today's code) | After |
|---|---|---|---|
| #1 | `lib/stripe/__tests__/invoiceLinesAreAddedOnce.test.ts` | FAIL 2/3: `expect(mockDrafts[...].lines).toHaveLength(1)`, received 2 lines `[{unit_amount: 4666}, {unit_amount: 4666}]`; `created.subtotal` undefined | PASS 3/3 |
| #1 | `lib/payments/__tests__/aDoubledDraftIsNeverFinalised.test.ts` | FAIL 2/4: `expect(mockFinalize).not.toHaveBeenCalled()`, received 1 call (doubled draft finalised) | PASS 4/4 (discount control finalised) |
| #3 | `app/api/public/invoice/[id]/intent/__tests__/aCancelledBillCannotBePaid.test.ts` | FAIL 2/4: `expect(mockRaise).not.toHaveBeenCalled()` received 1 call; void case `expect(mockUpdate).not.toHaveBeenCalled()` received 1 call (id cleared, re-raised) | PASS 4/4 (draft stays payable) |
| #3 | `app/invoice/[id]/__tests__/aCancelledBillShowsNothingToPay.guard.test.ts` | FAIL 5/5 (no cancelled-bill state, payment options shown, no copy) | PASS 5/5 |
| #2 | `lib/services/__tests__/PaymentReminderService.cardPlanWaitsForItsSubscription.test.ts` (real `planCanNoLongerCharge`) | FAIL 2/7: "is NOT invoiced while period 1 is unpaid", expected `false`, received `true`; fail-closed case same | PASS 7/7 |
| #2 | `lib/payments/__tests__/aCardPlanSubscriptionNeverRepeatsAPeriod.test.ts` | FAIL 5/6: `expect(await raiseFrom('INV2')).toBeNull()`, received `{"ok": true, "stripeInvoiceId": "in_1"}` (and the 3 sibling cases); predicate module absent | PASS 6/6 |
| #11 | `lib/business-os/jobs/__tests__/aPaidBookingIsNotChasedTwice.test.ts` | FAIL 3/13: `expect(reasons).toContain('booking_paid_on_another_invoice')`, received `[]`; two unreadable cases received `[]` | PASS 13/13 |
| #11 | `lib/business-os/jobs/__tests__/aDuplicateBillHoldIsNotRepeated.test.ts` (SA point 9) | Pins post-fix gate behaviour (one hold, second refused); written after the reason existed | PASS 1/1 |

Neighbouring tests after all fixes: `lib/stripe/__tests__`, `lib/payments/__tests__`, `lib/services/__tests__/PaymentReminderService*`, `BookingLifecycleService.planInvoice`, `app/api/public/invoice`, `app/invoice`, `components/public/__tests__`, `lib/i18n/__tests__`, `lib/business-os/jobs/__tests__`, `lib/business-os/held/__tests__`: 156 suites, 2383 tests, all pass. Plus `ClientSendDecisionRepository*`, repository guards, `everyGapCanSayItsName`, held-sends route, learning-loop admin route, `oneStatementPerClientAtOnce`: all pass. `npx jest --clearCache` run.

Existing test changed: `aCardPlanIsRaisedWhereTheClientIs.test.ts` fixture now has period 1 naming the invoice being paid (`invoice_id: 'inv-local-1'`) and `status`, required by SA point 5's positive match. No assertion removed.

Not done, by design: the `strandedPlanPeriods.test.ts` mirror was not extended; the real method is now tested directly instead. `InvoicePaymentPanel.tsx` untouched (SA answer 1). `raiseInvoiceForPayment` refuses nothing by status (SA answer 3).

SA point 2 (read-only report of open bills whose Stripe amount differs): NOT RUN. The Supabase SQL tool is not available in this agent session, and Stripe's `amount_due` is not stored in our database, so the check needs Stripe reads (or a session with the Stripe/Supabase tools). The DATA audit already lists the one known case (transaction d0fb2245 on invoice 8091f284).

---

## Revisions after SA review (points 1 to 11, folded in; these override the item text above where they differ)

| SA point | What changes in the plan |
|---|---|
| 1 | #1 backstop compares the draft's `subtotal` and its number of lines (`lines.data.length`) with what was sent, never `total` (a coupon on a reused customer lowers `total` legitimately). `createInvoice` returns `subtotal` and `lineCount`. Control test: a draft with a customer discount (`total` < `subtotal`, lines once) is still finalised. |
| 2 | #1 Phase 2 adds a READ-ONLY report of open invoices that already carry a Stripe id whose Stripe amount differs from ours. Counts and ids only, nothing written. |
| 3 | #3 the `draft` refusal is dropped (Case C removed). The intent route refuses `cancelled` only, as a new rule. `raiseInvoiceForPayment` refuses nothing new by status (see the answer to Q3 below and point 3). |
| 4 | `void` is not a `payment_invoices` status: no tests or copy built around it. |
| 5 | #2 `raisePlanSubscription` raises only when period 1's `invoice_id` EQUALS the invoice being raised (positive match), plus no later period invoiced or past `pending`, plus period 1 not paid. |
| 6 | #2 cron waits (`false`) for a card plan only while ALL hold: period 1 not paid, period 1's `invoice_id` set, and that invoice neither settled nor cancelled. Any other case answers `true` (safe, because point 5 then refuses a subscription). Controls: period 1's invoice cancelled gives `true`; period 1 with no invoice gives `true`. |
| 7 | One exported predicate `isCardPlanService(service)` (`collection === 'online' && isInstallmentPlan(service)`) used by both the cron and `raisePlanSubscription`. |
| 8 | #11 holds only on a duplicate: the settled invoice has the SAME currency and the SAME amount as the open one. Never compares across currencies. Controls: paid 300 with open 120 gives no hold; paid USD 300 with open ILS 300 gives no hold. |
| 9 | #11 re-hold, corrected: while a hold is live, the next milestone is refused as `owned_by:owner` and does not hold again; only after `HOLD_DAYS` can a later milestone hold again. Pinned by a test: two milestones back to back give one hold, the second refused, nothing sent. |
| 10 | #11 read order: an `installment:` key gives no reason with no read; an id that is not one of this user's invoices gives no reason; only a read ERROR gives `check_unreadable`. The money reasons stay exactly as today, the new one is added. |
| 11 | #11 a released hold is respected. Checked: the gate does NOT stop it. `releaseHeldSend` closes the PENDING reminder rows (`supersedeAfterOwnerSend`), but overdue milestone rows are created later by the overdue scan and reach the gate fresh. So the check gives no `booking_paid_on_another_invoice` reason once a decision for this entity with that reason has `hold_status` `released` or `released_edited`, read through `ClientSendDecisionRepository` (new small read method). Test added. |

Answers taken from SA: no panel dedupe (`InvoicePaymentPanel.tsx` untouched); refuse rather than build a partial subscription; no `draft` refusal anywhere; `HOLD_CHECKS` confirmed as the home.

Implementation note on #11: the existing guard `heldNotSentByAnyWorker.test.ts` pins the registry text `invoice_chase: moneyCheck`. To keep that guard true, the new check runs INSIDE `moneyCheck` when `input.jobId === 'invoice_chase'`, rather than registering a different function name.

Follow-up recorded from SA (not in this batch): `raisePlanSubscription` creates customer, price and subscription with no idempotency key; two tabs at once can create two incomplete subscriptions (no double charge, one expires after 23h).

---

## Questions for SA

1. #1: include the panel's in-flight dedupe, or leave the client alone?
2. #2: refuse (fall back to invoices) rather than build a partial subscription when a later period is already invoiced: agreed?
3. #3: refuse `draft` in the intent route (matching the pay route), given the proposal route raises while the row is still `draft` and marks it `sent` right after?
4. #11: the hold check in `HOLD_CHECKS` is the proposed home. Confirm, and confirm the repeated hold per milestone is acceptable until the owner cancels the duplicate.

---

## SA Review Notes

### SA Workplan Review

**Reviewed by SA, 2026-12-11**
**Status:** 🔄 Revision Required (small and contained: fix points 1 to 11, then proceed to Phase 2 without a second SA pass, unless a point cannot be met as written)

All four root causes were checked against the code and are right. Each fix is in the right place and no owner rule is broken: no booking cancellation is touched, nothing voids or cancels an invoice automatically, no agent moves money, and nothing sums across currencies. All seven proposed tests would fail today for the reason stated. The changes below stop the fixes from blocking or stranding legitimate charges.

#### Required changes

1. **#1 backstop: compare `subtotal` and the line count, not `total`.** `raiseInvoiceForPayment.ts:188`, `StripeInvoiceService.ts:216-236`. `getOrCreateCustomer` reuses an existing customer on the owner's own Stripe account. A coupon on that customer lowers `total` below the lines, so the backstop as written would refuse a legitimate charge. Fix: return `subtotal` and the number of lines (`lines.data.length`) from `createInvoice`, and refuse only when either differs from what was sent. Add a control test: a draft with a customer discount (`total` < `subtotal`, lines once) is still finalised.
2. **#1: a read-only check in Phase 2 for doubled invoices already recorded.** The backstop only runs while `stripe_invoice_id` is null (`raiseInvoiceForPayment.ts:99`). An open invoice that already holds a doubled Stripe id is served by the intent route untouched. Run a read-only list of open `payment_invoices` with a Stripe id whose Stripe `amount_due` is not `amount × 100`. Report it to the owner. No write.
3. **#3: drop the `draft` refusal (Case C and its test).** Booking invoices are written `draft` until the confirmation email has gone (`BookingLifecycleService.ts:1994`, `2013-2025`). `BookingEmailService` logs "Confirmation sent but the invoice was not marked sent" as a known failure, and the proposal route can fail the same way (`app/api/proposal/[token]/route.ts:909-919`). In both cases the client holds a real link to a real debt, and the page still offers payment for a draft (`app/invoice/[id]/page.tsx:577`). Refusing would block a legitimate card payment in exactly those failures, and audit #3 is about cancelled bills only. Refuse `cancelled`, nothing else new.
4. **#3: `void` is not a `payment_invoices` status** (the constraint in `supabase/migrations/20260829_payment_status_checks.sql:40`). Listing it does no harm, but do not build tests or copy around it. Priority: Low.
5. **#2 `raisePlanSubscription`: use a positive match.** Raise a subscription only when period 1's `invoice_id` **equals** the invoice being raised (`raisePlanSubscription.ts:103-120`). "Set and different" still lets any invoice on the booking raise a subscription when period 1 has no `invoice_id`.
6. **#2 cron: wait only while a subscription can still be raised.** `PaymentReminderService.ts:2346`. As written, the period waits until period 1 is settled. If the owner cancelled period 1's bill and billed again on a new invoice, or period 1 has no invoice, then under point 5 no subscription can ever be raised. Waiting would then strand every later period for good, a silent revenue loss. Answer `false` only when all of these hold: period 1 is not paid, its `invoice_id` is set, and that invoice is neither settled nor cancelled. In every other case answer `true`, which is safe because point 5 refuses the subscription. Add controls: period 1's invoice cancelled gives `true`; period 1 with no invoice gives `true`.
7. **#2: one card-plan predicate, shared.** The cron and `raisePlanSubscription` must agree on what a card plan is. Today that is `collection === 'online' && isInstallmentPlan(service)` (`raisePlanSubscription.ts:101`). Export it as one small function and use it in both places, so the two halves cannot drift. Verified safe: `bindPlanSubscription` runs before our invoice is recorded paid, and it rethrows on failure (`app/api/stripe/webhook/route.ts`, invoice.paid branch). So once period 1 shows as settled, a subscription paid this way already has its row, and the cron still answers `false` for that sale.
8. **#11: hold only on a duplicate.** The settled invoice must match the open one on **both** currency and amount. Without this, a charge the owner chose to add to a paid booking gets its reminders held, for example a one-off invoice for an add-on or a hand-written fee. Owner rule: those charges are the owner's call. Stage-billed sessions, no-shows and make-ups are already excluded because they are linked to periods (checked through `billSessionOnCompletion` and the stages). Add controls: paid ₪300 with an open ₪120 on the same booking gives no hold; paid USD 300 with an open ILS 300 gives no hold, and nothing compares amounts across currencies.
9. **#11: correct the re-hold description and pin it in the test.** `preSendGate.ts:428`: "a live hold on this entity makes it the owner's". While a hold is live, the next milestone is refused as `owned_by:owner` and does not hold again. Only after `HOLD_DAYS` is the next milestone held again. Rewrite the risk text to say this. Test two milestones back to back: one hold, the second refused, nothing sent.
10. **#11: read order.** An `installment:` key gives no reason, decided without any read. For any other id, "not one of this user's invoices" also gives no reason. Only a read **error** gives `check_unreadable`. Without this, a statement or other non-invoice entity would be held whenever a lookup came back empty. The composed check must return `moneyCheck`'s reasons as they are today, plus the new one.
11. **#11: a released hold is handled.** Releasing means the owner chose to chase. If the check holds the same invoice again at the next milestone for the same reason, the card alerts again about something already handled, which breaks the "a fixed issue never alerts again" rule. Before Phase 2, check whether the gate already stops this after `releaseHeldSend`. If it does not, the check must give no `booking_paid_on_another_invoice` reason once a released decision with that reason exists for the entity (read through the existing decisions repository). Add a test for it.

#### Answers to the open questions

1. **Panel dedupe: no.** Strict mode runs effects twice only in dev. A module-level promise cache does not help two tabs, and it is a new client pattern. With the per-line keys, the worst case for a concurrent second call is that tab showing bank details: no money risk. Leave `InvoicePaymentPanel.tsx` untouched.
2. **Refuse rather than build a partial subscription: agreed**, with points 5 and 6. A partial subscription needs its own `plan_count`, `cancel_at` and adoption scope, which is three new ways to charge the wrong count.
3. **Refuse `draft` in the intent route: no.** See point 3. Keep the proposal-route ordering exactly as it is. `raiseInvoiceForPayment` must not refuse `draft` either (the plan already says this).
4. **Hold check in `HOLD_CHECKS`: confirmed.** It fills the slot the module documents for this, and it is not a new pattern. Holding again later is acceptable only as point 9 describes it, plus point 11: holding again while the owner has done nothing is fine, but holding again after a release is not.

#### Other notes (not blocking)

- `console.*` counts verified as 0 in every file to be touched, including `holdChecks.ts`, `sendCheckFacts.ts`, `SchedulingRepository.ts` and the page.
- None of the target files has uncommitted edits from the parallel work at review time. Re-check `git status` on each file before editing it.
- Not in this batch, recorded for later: `raisePlanSubscription` creates its customer, price and subscription with no idempotency key, so two tabs open at the same moment can create two incomplete subscriptions. Only one can be paid and the other expires after 23 hours, so no double charge, but it should be logged as a follow-up.

### Approval
[ ] Workplan approved. Proceed once points 1 to 11 are reflected in this workplan.

### SA Code Review

**Code Review by SA, 2026-12-13**
**Status:** 🔄 Fix Required (one small code fix, finding 1; finding 2 is a go-live condition, not code)

All 11 workplan points are in the code. Points 1, 3 to 11 verified line by line; point 2 was not run (finding 2). The 9 Fix A suites pass (51 tests). Neighbouring folders: 140 of 142 suites pass; the 2 failures (`refundService.test.ts`, `receivedMeansReceived.guard.test.ts`) are in files edited by the parallel fixes (`RefundService.ts`, `moneyItems.ts`), not Fix A. `npx jest --clearCache` run. 0 `console.*` in every touched file. No em dash in the new copy; en, he and es keys present. Every new read is `user_id`-scoped through a repository; the intent route's id-only read is the pre-existing, documented public-route exception.

**Legitimate charges checked, none blocked:** booking invoices in `draft` (not refused anywhere); quote invoices raised while `draft` (`raiseInvoiceForPayment` refuses nothing by status); a customer coupon (backstop compares `subtotal` and line count, control test passes); `collection = 'invoice'` plans (`isCardPlanService` false, unchanged); an on-time card plan (booking path stamps period 1's `invoice_id` at `BookingLifecycleService.ts:2072`, so the positive match holds and the subscription is raised as before); card plans with no stamp fall back to ordinary invoices and the cron invoices their later periods (no stranding).

**Idempotency across days:** the per-line keys are safe. Line params carry nothing time-dependent (customer, invoice id, description, quantity, amount, currency), so a replay within 24h matches, and after 24h both the invoice key and the line keys have expired together and a fresh draft gets its lines once. The only skew is Stripe pruning the invoice key a moment before a line key: the line replay then names a different invoice, Stripe refuses it, the result is `stripe_failed` (bank details), and the next visit heals. No double charge, no permanent failure. The time-dependent parameter is `days_until_due` on the invoice create (finding 3), which predates Fix A.

#### Code Review Comments

1. `lib/services/PaymentReminderService.ts:2505-2512` — the cron's "is period 1's invoice settled" test passes only `status` to `isSettledInvoice`, and `findSettlementStateById` does not select `paid_at`. `isSettledInvoice` treats `paid_at` as settled on its own (`invoiceSettlement.ts:37-39`), and the intent route refuses such an invoice as `already_paid`. So a period-1 invoice with `paid_at` set and `status` lagging is "still open" here: later periods wait for a subscription that can never be raised, and are never invoiced. Silent revenue loss, the exact stranding SA point 6 guarded against. Fix: add `paid_at` to the select of `findSettlementStateById` (additive column) and pass `{ status, paid_at }`. Add one control: `status: 'sent'`, `paid_at` set gives `true`. — Priority: Medium (required)
2. Go-live condition, not code — SA point 2 (read-only list of open invoices whose recorded Stripe id is a doubled invoice) was not run. The backstop only runs while `stripe_invoice_id` is null, so any doubled invoice already recorded is still served to clients. Run it before go-live from a session with Stripe read access (counts and ids only, nothing written) and hand the list to the owner. — Priority: Medium
3. `lib/stripe/StripeInvoiceService.ts:191` (pre-existing, not Fix A) — `days_until_due` is computed from `Date.now()`, so a retry within 24h that crosses the hour when the day count ticks over sends different parameters with the same `raise_invoice_<id>` key. Stripe refuses it; the client sees bank details until the key expires. Fail-safe, no money risk. Follow-up: pass a fixed `due_date` or put the day count into the key. — Priority: Low (follow-up)
4. Workplan #11 Risks, "the collection agent's statement ... does not fire there" — inaccurate. The statement's gate entity id is the anchor invoice (`InsightActionDispatchService.ts:910-912`), so the check does run for a statement. The behaviour is acceptable (a statement whose anchor is a duplicate is held, and the owner can release it); correct the text. — Priority: Low
5. `lib/services/PaymentReminderService.ts:2477-2490` — the booking and service reads use `.single()`, so a missing row is an error and the period waits (fail closed). For an invoice-collected plan whose booking or service row is gone, periods that were invoiced before Fix A now wait. Suggest treating `PGRST116` as "not a card plan", as `sendCheckFacts.ts` already does. — Priority: Low
6. `PaymentReminderService.ts` `cardPlanAwaitsItsSubscription` waits whenever period 1's invoice is open, even when a later period is already invoiced (so `raisePlanSubscription` will refuse). This only delays later periods until period 1 settles; it does not strand them. Optional: share the "later periods untouched" rule from `raisePlanSubscription` so the two halves agree exactly. — Priority: Low

#### Optimisation Suggestions

- `raiseInvoiceForPayment` could also refuse `cancelled` as a second wall. Today the intent route is the only caller that can reach a cancelled bill, so this is defence in depth only.
- `aDoubledDraftIsNeverFinalised` has no case for the "finalised but id not recorded" retry: invoice already `open`, lines replayed, backstop passes, `finalizeForPayment` returns it untouched. Worth one test because before the line keys this path failed and now it succeeds.

#### Code Approved for QA: No. Approved once finding 1 is fixed (no second SA pass needed if done as written). Finding 2 must be done before go-live. Findings 3 to 6 are follow-ups.

#### Dev response to the code review (2026-12-13)

| Finding | Done | Proof |
|---|---|---|
| 1 | `findSettlementStateById` now also selects `paid_at` (additive; its pinned-select test updated to six columns); the scan passes `{ status, paid_at }` to `isSettledInvoice`. | New case "paid_at set while its status still lags" FAILED before (expected `true`, received `false`), PASSES after. |
| 4 | #11 Risks text corrected: the statement IS checked through its anchor invoice. | Doc only. |
| 5 | Booking or service read returning `PGRST116` (row gone) is "not a card plan", so the period is invoiced as before; any other error still waits. | New case "booking or service row no longer exists" FAILED before (expected `true`, received `false`), PASSES after. |
| 2 | Open, go-live condition (needs a session with Stripe read access). | — |
| 3, 6 | Left as documented follow-ups. | — |

Tests: `PaymentReminderService.cardPlanWaitsForItsSubscription` 9/9. Neighbours (`PaymentReminderService*`, `PaymentInvoiceRepository*`, `lib/payments/__tests__`, `lib/business-os/jobs/__tests__`, `lib/business-os/held/__tests__`): 127 of 128 suites pass; the one failure, `receivedMeansReceived.guard.test.ts`, is in the parallel fix's `moneyItems.ts` (as SA already recorded), not Fix A. `npx jest --clearCache` run.

## Item A-F3: a card plan Stripe ended (owner approved 2026-12-13)

**Root cause.** `app/api/stripe/webhook/route.ts` `handlePlanSubscriptionEnded` (~2573-2593) marks an unfinished plan `cancelled` and calls `paymentPlanRepository.cancelOpenPeriodsForEndedPlan(plan.user_id, subscription.id)` with Stripe's `sub_` id. The column holds our plan row's uuid (the in-app stop, `cancelPlan.ts` `closeLocally`, passes `plan.id`), so nothing is closed. The hourly biller then reads the plan as stopped (`planCanNoLongerCharge`, `isPlanStopped`) and invoices every remaining period.

**Owner decision, as built.** Classified in one pure module, `lib/payments/planEndedAtStripe.ts`, from the `customer.subscription.deleted` payload:

| Stripe says | Outcome | What we do |
|---|---|---|
| `cancellation_details.reason = 'cancellation_requested'` and provably early: `cancel_at_period_end` true, or our own bound `cancel_at` is set and the subscription ended more than an hour before it | `owner_cancelled` | Close the remaining unpaid periods exactly as the in-app stop does (`cancelOpenPeriodsForEndedPlan(plan.user_id, plan.id)`: same status, same fields, same filter). Plan row: `cancel_reason = 'stopped_in_stripe'`, `cancelled_by = 'owner'`. No refund, nothing paid is touched. |
| `reason = 'payment_failed'`, or `cancellation_requested` that ended AT its `cancel_at` bound (the schedule or bound ran out) | `keep_billing` | As today: no period closed; the biller invoices what is still owed. |
| Anything else: no reason, `payment_disputed`, an unknown code, or `cancellation_requested` with no `cancel_at` to compare (a schedule-bound plan) | `unclear` | Neither bill nor close. Plan row: `cancel_reason = 'ended_at_stripe_unclear'`, `cancelled_by = 'system'`. The biller leaves its periods alone while that code is on the row, and a Needs-you item asks the owner. |

Not verified: which reason Stripe gives when a schedule or `cancel_at` ends a subscription on its own. So "ended at its bound" is decided by time against `cancel_at`, not by the reason alone, and a schedule-bound plan with no `cancel_at` is `unclear`: never guessed.

**Owner's way out (report-only).** A decision button would be a new pattern, so the card is report-only and points at the existing screens: stopping the plan on the booking closes the remaining periods (`stopBookingPlan` closes periods of a stopped subscription), and a period can be billed by hand (`payment-stages/[id]/complete`).

**Tests (written first).** Classifier unit test; the webhook QA harness (`plansBookingsRepository.qa.test.ts`) for each outcome; the biller hold in `PaymentReminderService`. The F-3 pins (`plansBookingsRepository.qa.test.ts` "F-3 kept", `routerPlacement.guard.test.ts`, characterisation snapshot 8) are updated on purpose, citing this item.

**Risk.** An owner who moves `cancel_at` in the Stripe dashboard and lets it run out reads as a natural end (keep billing). The owner can still stop the plan in the app.

**Rollback.** Revert the route, the classifier, the repository write and the biller check. No migration: existing columns `cancel_reason` / `cancelled_by` (`20260928d_plan_cancel_reason.sql`).

### A-F3 results (2026-12-13)

| Test | Before | After |
|---|---|---|
| `plansBookingsRepository.qa.test.ts` "A-F3" block | FAIL 7/8: owner cancel filtered by `sub_plan_1` not `plan-1`; payment_failed / ran-out / unclear cases closed periods (PPI write) | PASS 8/8 |
| `PaymentReminderService.planEndedUnclearIsHeld.test.ts` | FAIL 1/4: unclear plan, expected `false`, received `true` (would be invoiced) | PASS 4/4 |
| `planEndedAtStripe.test.ts` (classifier) | new module | PASS |
| `gaps/__tests__/planEndedUnclear.test.ts` (Needs-you row) | new gap | PASS 4/4 |

F-3 pins updated on purpose, each citing A-F3: `plansBookingsRepository.qa.test.ts` (M3 cases now patch an owner-cancel event; "F-3 kept" becomes "filtered by OUR plan id"), `routerPlacement.guard.test.ts` (args `plan.id`, and `stop` on `endFromStripe`), `PaymentPlanSubscriptionRepository.webhook.test.ts` (endFromStripe may now write `cancel_reason` / `cancelled_by`, never `cancel_note`), characterisation snapshot 8 (only that entry: the fixture has no reason, so it is now "unclear": reason columns written, no period write; the other 110 snapshots, including parallel additions, untouched).

Files: `lib/payments/planEndedAtStripe.ts` (new), `app/api/stripe/webhook/route.ts`, `lib/repositories/PaymentPlanSubscriptionRepository.ts` (`endFromStripe` `stop` arg; new `listEndedUnclearWithOpenPeriods`), `lib/repositories/PaymentPlanRepository.ts` (doc comment only), `lib/services/PaymentReminderService.ts` (biller hold), gap wiring (`types.ts`, `reactionContext.ts`, `mostUrgent.ts`, `definitions.ts`, `needsYouPresenter.ts`), copy in en/he/es.

Not verified: that the existing "stop plan" control is offered on a booking whose plan is already `cancelled` (the code path, `stopBookingPlan`, closes the periods; the button's visibility was not checked).

### SA Code Review: A-F3

**Code Review by SA, 2026-12-13**
**Status:** 🔄 Fix Required (findings 1 to 3)

**Run:** the 3 A-F3 suites plus neighbours (`app/api/stripe/webhook/__tests__`, `PaymentPlanSubscriptionRepository*`, `cancelPlan`, `stopBookingPlan`, `PaymentReminderService*`, `lib/business-os/gaps/__tests__`, `lib/business-os/jobs/__tests__`, `aCardPlan*`): 97 suites, 1604 tests, 111 snapshots, all pass. Scoped `tsc` on A's files (including `holdChecks.ts`, `raisePlanSubscription.ts`, `cardPlan.ts`): 0 errors in them; QA's 7 errors are fixed (`isCardPlanService` is now a type guard, the hold reason is pushed into a `string[]`). The remaining errors are pre-existing, in files A did not change (`StripeInvoiceService.ts`, `recordPlanPeriod.ts:257`, and others). `npx jest --clearCache` run.

**Verified, no comment:**
- **The in-app cancel still works.** `cancelPlan` is unchanged by A-F3 and its tests pass. If the webhook arrives between the Stripe cancel and `closeLocally`, `close()` then overwrites `cancel_reason` / `cancelled_by` with the owner's own code, and the periods are closed either way.
- **The biller.** It has one entry point (`billDueDatedStages` → `planCanNoLongerCharge`). The hold sits only on the branch where the period names its subscription, and it is user-scoped.
- **Nothing is held without the owner seeing it.** The Needs-you row lives as long as an open period does (`staleAfterHours: 0`, tier 2). "Not now" hides it for one day only.
- **Snapshot 8.** The change is justified: the fixture has no reason, so the plan is "unclear", the reason columns are written and the `sub_plan_1` period write is gone. The two X7 additions in the same `.snap` come from the parallel work, not A-F3.
- **Tenant isolation.** The new reads filter on `user_id` (both queries of `listEndedUnclearWithOpenPeriods`, the biller read). The close passes `plan.user_id` and `plan.id` after `accountOwns`. `endFromStripe` by id is the existing, documented exception.
- **Logging and copy.** 0 `console.*` in the A-F3 files. Copy is present in en, he and es, with no em dash. There is no DB CHECK on `cancel_reason`, and `cancelled_by` `'system'` / `'owner'` are both allowed.
- **The "stop" way out is real.** Needs-you "Open the client" → booking payment dialog → "Stop plan". The dialog shows it on `isPlan && outstandingStage` and does not read the plan's status. `stop-plan` → `stopBookingPlan`: `findLiveForBooking` leaves out the cancelled plan, so the period path closes the open periods by booking and voids their invoices. The Money screen's stop (`MoneyOrderDrawer`) is hidden for a cancelled plan, so that screen is no way out.

#### Code Review Comments

1. **The owner cannot answer "keep billing".** Files: `needsYouPresenter.ts` `plan_ended_unclear_next` (en/he/es), the workplan's "Owner's way out", and the `definitions.ts` / `PaymentReminderService.ts` comments. All of them say a period "can be billed by hand (`payment-stages/[id]/complete`)", but that route claims only `trigger = 'manual'` (`billStage`, `expectTrigger: 'manual'`). Card-plan periods are `trigger = 'date'` (column default, `20260913_proposals.sql`), and the payment dialog draws no bill button for a dated period. It even says "Bills automatically on {date}", which is false while the period is held. So an owner who decides the client still owes has no path: the periods are held for good and the card never closes. Fix one of two ways. (a) Add a "Keep billing" answer through the existing Needs-you endpoint table (an extension of an existing pattern, approved here). It is a user-scoped route with Zod and a non-blocking audit that clears the marker on that plan, so the hourly biller picks its periods up. Test it plus one refusal. (b) Remove "or bill the next payment" from the three languages and the comments, and take the gap back to the owner, because her decision has two answers and only one would exist. Either way, the dialog's "Bills automatically" line should not show on a held period. — Priority: High (required)
2. **The classifier trusts Stripe's `cancel_at` as the bound, which is unverified for these plans.** File: `planEndedAtStripe.ts:62-71`. Plans raised in the portal (`raisePlanSubscription.ts:178-181`) get `cancel_at` = last due date + 1 period, worked out from our local due dates. `bindPlanSubscription` then attaches the schedule that is the real bound: payment time + n periods. Production plans carry this `cancel_at` (the `mirrorPlanBill.ts` header: plans "due to close on `cancel_at`"). Whether Stripe moves it to the schedule end is not known. If it keeps the creation value, take a client who paid period 1 more than an hour before its due date. Her schedule ends earlier than `cancel_at`. A natural end with an unpaid last period (card declined, Stripe not set to cancel on failure) then reads as `owner_cancelled`: the owed periods are closed and put on the owner. That is the one wrong direction the owner's rule forbids. Checkout-sold plans set no `cancel_at`. If Stripe does not set one from the schedule, every dashboard cancel of theirs is "unclear". That is safe, and acceptable once finding 1 is fixed. Fix one of two ways. (a) Before go-live, run a sandbox test clock on a portal-raised plan, bound by the schedule, for three cases: natural end with a failed last charge, dashboard cancel now, and dashboard cancel at period end. Commit the three `customer.subscription.deleted` payloads as fixtures in `planEndedAtStripe.test.ts`. (b) Without that evidence, also require `ended_at` to be more than an hour before the plan's last open period's due date: our own bound, read in the webhook through the repository. — Priority: High (required, (a) or (b))
3. **Write errors in the handler are dropped without a log.** File: `route.ts:2602-2609`. Neither `endFromStripe` nor `cancelOpenPeriodsForEndedPlan` is checked, and the second does not log inside the repository. If the period close fails after the row is marked `cancelled` / `stopped_in_stripe`, the next delivery returns early (`status === 'cancelled'`) and the biller invoices every remaining period. That is F-3 again, with no trace. Fix: for `owner_cancelled`, close the periods first, then mark the row. Check both errors, log with `{ err }` and throw. The route's catch then releases the event and Stripe redelivers it to a plan that is still active, so it is classified again. Add one test: the close fails, the handler throws, and the row is not marked. — Priority: Medium (required)
4. **Already-billed periods are not voided on these paths.** On `owner_cancelled`, periods are closed but any open invoice on them is not voided. Since `mirrorPlanBill`, a failed Stripe renewal has a local invoice, so the client can still be chased for a plan the owner stopped. The comment in `cancelPlan` ("no platform invoices sitting open") is no longer true either. Equally, a held "unclear" period that already has a mirrored open invoice keeps being chased, although the card says "nothing is billed". This matches the in-app stop, so it is not a regression. — Priority: Low (follow-up)
5. **The "stop" path leaves the marker on the plan row.** Stopping from the booking (the period path) leaves `cancel_reason = 'ended_at_stripe_unclear'` on the plan. The card is not affected (no open period), but reports will count as "unclear" a plan the owner settled. The new codes are not in `STOP_REASONS`, so check that no screen prints the raw code. — Priority: Low (follow-up)
6. **Unused button settings and inaccurate copy on the card.** File: `needsYouPresenter.ts` `plan_ended_unclear`. `primaryLabel` / `primaryAction: 'open'` are never shown (`action: null`, so `hasPrimary` is false): remove them, or wire them up under finding 1(a). "did not say why" is wrong when Stripe said `cancellation_requested` and only the bound was missing. Suggest "Stripe stopped this plan and we cannot tell whether you meant to." — Priority: Low
7. The contact dialog's "Stop plan" depends on the service still being set up as instalments (`isPlan` is built from the current service). If an owner has since changed the service, she loses the way out. — Priority: Low (note)

#### Code Approved for QA: No. Approved once findings 1, 2 and 3 are fixed (no second SA pass needed if done as written; for 2(a), attach the three captured payloads). Findings 4 to 7 are follow-ups.

#### Dev response to the A-F3 code review (2026-12-13)

| Finding | Done | Proof (before → after) |
|---|---|---|
| 1 | "Keep billing" on the Needs-you card: `keep_billing` GapAction, `NEEDS_YOU_ACTIONS` entry (job `none`, recorded), card `endpointFor` case, `POST /api/business-os/payment-plans/[id]/keep-billing` (getUser, Zod uuid + Needs-you field, conditional user-scoped update `releaseEndedUnclearHold` that swaps the hold marker for `ended_at_stripe_keep_billing`, non-blocking audit `PAYMENT_PLAN_KEEP_BILLING`, `recordNeedsYouReaction`). Card copy rewritten ("we cannot tell whether you meant to"; "keep billing, or open the booking and stop the plan"), en/he/es. The payment dialog no longer says "Invoiced automatically on" on a held period and says it waits for her instead: the bookings query reads each period's plan `cancel_reason` (explicit FK hint), the drawer sets `held`, the dialog hides the line. | Route test: module missing before; 5/5 after (happy, 409 not waiting, 401, 400, 500). Held-line guard: 4/4 failed before, 4/4 after. |
| 2 | Option (b): "owner cancelled" now needs `cancellation_requested` AND ended more than an hour before BOTH `cancel_at` and the last open period's due date (read through `findLastOpenPeriodDue`, only when the reason is `cancellation_requested`). `cancel_at_period_end` is no longer proof. | Classifier 4/14 failed before (early payment + failed last charge was "owner_cancelled"); 14/14 after. Webhook: early-payment case held, not closed. |
| 3 | Close the periods first, then mark the plan; every write (and the bound read) checked, logged with `{ err }`, thrown so Stripe redelivers to a plan still live. | New tests: close fails → 500, claim failed, plan NOT marked; mark fails → 500; unclear mark fails → 500; bound read fails → 500, nothing written; order is installments then plan. |
| 4 to 7 | Left as follow-ups, as documented by SA. | — |

Deliberate test changes, each citing A-F3: the QA harness's returned-error test (now throws), `routerPlacement.guard` (`findLastOpenPeriodDue` call), `everySenderHasAJob.guard` (a named exemption for card posts that send nothing, plus a test that the exemption is jobless and never "leaves the building"), `planEndedUnclear.test` (action is now `keep_billing`).

Risk to check in review: the bookings list query (`SchedulingBookingRepository.list`) now embeds `plan:payment_plan_subscriptions!payment_plan_installments_subscription_id_fkey(cancel_reason)` inside `planPeriods`. The FK exists (`20260828e_payment_plan_subscriptions.sql:136`, constraint name confirmed in the cleanup migrations), but a wrong embed makes PostgREST reject the whole query, which would empty the client drawer's bookings. Verify on a dev account before shipping.

Neighbours: webhook, payments, PaymentReminderService, gaps, jobs, held, reactions, repositories (plan subscription, scheduling), Needs-you card guards, contact-drawer guards, the new route, gaps and held-sends routes: 303 suites, 4714 tests, 111 snapshots, all pass. Typecheck: 0 errors in any touched file (1724 total, all pre-existing elsewhere). `npx jest --clearCache` run.

#### SA verification of A-F3 fixes (2026-12-13)

**Status:** ✅ Code Approved for QA. Findings 1, 2 and 3 are fixed as written. The items below are follow-ups and do not block.

**Run:** the A-F3 suites and their neighbours: the keep-billing route, `planEndedAtStripe`, all of `app/api/stripe/webhook/__tests__`, `everySenderHasAJob.guard`, `planEndedUnclear`, `PaymentReminderService.planEndedUnclearIsHeld`, `aHeldPeriodDoesNotSayItBillsItself.guard`, `PaymentPlanSubscriptionRepository*` and `cancelPlan`. Result: 26 suites, 645 tests, 111 snapshots, all pass. Full-project `tsc --noEmit` finished without an OOM, with 1721 errors. None is in a file A-F3 touched. The only match on the filter is `PaymentReminderService.spacing.test.ts:65`, which is unchanged in this diff and comes from a constructor that predates it. `npx jest --clearCache` run.

**Verified:**
1. **Finding 1: keep billing.** `payment-plans/[id]/keep-billing/route.ts`:
   - The route authenticates through `getUser()`, which works from session cookies only. Bad input gets a 400 from Zod (uuid param, Needs-you field), with details shown only in development.
   - The write is one conditional update, `releaseEndedUnclearHold`, filtered on `id`, `user_id`, `status = 'cancelled'` and `cancel_reason = 'ended_at_stripe_unclear'`. It changes `cancel_reason` and `updated_at` and nothing else. It cannot move a plan out of `cancelled` and cannot touch another tenant's plan. On the service-role client, the filter and the write happen in the same statement (tenant-isolation-guard). A row that is not hers, not held, or already answered gets a 409.
   - The audit does not block the response. Logging is Pino with a correlationId. The route has 0 `console.*`.
   - It moves no money itself. It removes one marker, and the hourly biller (`planCanNoLongerCharge`, line 2432) then raises invoices under its own job. It charges nothing off-session.
   - Nothing an agent can call reaches it. `releaseEndedUnclearHold` has one non-test caller, this route. `keep_billing` does not appear in the business-os plugin, bizql/MutateExecutor or any chat tool. Its `NEEDS_YOU_ACTIONS` entry is `jobId: 'none'`.
   - The card is wired up: gap `action: 'keep_billing'`, `entityId: plan.id`, and `endpointFor` posts to the route.
   - In the dialog, `bills_automatically` is hidden when `stage.held` is set and `held_for_owner` shows instead (en/he/es, no em dash). `held` comes from `p.plan?.cancel_reason === PLAN_ENDED_UNCLEAR`. `stopped` is the stage's own status, not the plan's, so a held period still shows its line.
2. **Finding 2: the stricter "owner cancelled" rule.** `classifyPlanEnd` returns `owner_cancelled` only when all of these hold: the reason is `cancellation_requested`, both `ended_at` and `cancel_at` are present, it ended more than 1h before `cancel_at`, and it ended more than 1h before `lastOpenDue`. Any missing value gives `unclear`. `cancel_at_period_end` no longer counts as proof. `findLastOpenPeriodDue` is scoped by `user_id` and our own plan id, reads statuses other than paid or cancelled, and returns its error. The webhook reads it only when the reason is `cancellation_requested`, and throws if the read fails.
3. **Finding 3: order and throws.** For `owner_cancelled`, the handler closes the periods first, then marks the plan. The bound read, the close and the mark each check their error, log with `{ err }` and throw. The route's catch releases the claimed event and returns 500, so Stripe redelivers to a plan that is still live. The early return (`cancelled`/`completed`) comes after `accountOwns` and before any write, which is still correct now that the mark is the last write.
4. **The bookings embed.** `SchedulingBookingRepository.list` runs on `supabaseServer` (service role), so RLS on `payment_plan_subscriptions` cannot null or error the embed. The only way it can fail is a schema mismatch, and you confirmed the FK and the column live. The top-level `.eq('user_id', userId)` scopes the bookings, and the embedded plan is reached through the period's own FK. Note the blast radius: `list` also feeds `BriefingFactsService`, `cancelBookingsForClosure`, `scheduling-plugin-executor` and `ContactLifecycleService`. Keep the dev-account smoke check the Dev proposed (load one client drawer) before shipping.
5. **The `everySenderHasAJob` exemption.** It names one action and gives a reason. The new test proves that action is `jobId: 'none'` and not in `LEAVES_THE_BUILDING`. Today the route sends nothing. See follow-up A below for what the guard still cannot catch.

**Follow-ups (do not block):**
- A. **Make the exemption fail if the route starts sending.** The exemption is checked against the action map and the card, not against what the route does. If someone later adds a send to `keep-billing/route.ts`, the guard stays green. Add a source pin to the same test: the route file imports nothing from email, jobs, Stripe or the `send*` services. Separately, the new comment block was inserted between the JSDoc `/** Needs-you actions that send outside endpointFor… */` and `NEEDS_YOU_SENDS_OUTSIDE_ENDPOINT`, so that JSDoc now sits on the wrong constant. — Low
- B. **Register `PAYMENT_PLAN_KEEP_BILLING` in `lib/audit/events.ts`.** It is unregistered, so its rows read "Unknown event" and carry no compliance flags. That is the same defect the `PAYMENT_PLAN_CANCELLED` entry's comment describes. The sibling `PAYMENT_PLAN_STOPPED` has the same gap, and it predates this change. — Low
- C. **One string still says Stripe gave no reason.** Finding 6 is mostly fixed, but `gaps.context.plan_ended_unclear` (en/he/es) still says "without saying why", which is wrong when Stripe said `cancellation_requested`. — Low
- D. **Remaining risk in the classifier.** A natural end with a failed last charge can still read as `owner_cancelled`, but only if Stripe gives `cancellation_requested` for a schedule end and the client paid period 1 more than a full period early. In that case the schedule end falls before our last due date. This is narrow, and the deferred-first-payment flow is the case to look at. The sandbox test-clock capture (finding 2(a)) is still the way to remove it, so keep it on the go-live list. — Low
- E. **No unit test for `releaseEndedUnclearHold`'s filter chain.** The route test mocks the method. Add one test asserting the four `.eq` filters and that the update payload holds only `cancel_reason` and `updated_at`, as the `new-repository` skill asks. — Low
- Findings 4 to 7 from the code review are still follow-ups, as recorded.

**Code Approved for QA: Yes.**

## QA Testing Report

**QA, 2026-12-13**
**Test mode:** full (Fix A only)
**Strategy used:** A + B (Jest, unit and mocked-integration; the fixes are server logic with Stripe and Supabase seams), plus a read-only code check of the four behaviours. No browser, no live call (localhost points at production).
**Focus:** api, security (fail-closed reads, user scoping), schema (scoped typecheck)
**Skipped:** manual browser check of the cancelled-bill page (no browser this session; covered by the source guard). SA point 2 report (needs Stripe read access; go-live condition, SA finding 2).
**Input source:** prompt from TL
**Verdict:** behaviour PASS, scoped typecheck FAIL (7 new type errors in two Fix A files; runtime is correct, but ship drill step 1 needs them fixed).

### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| #1 per-line idempotency keys, deterministic | ✅ | Pass | `invoiceLinesAreAddedOnce` 3/3. Code: key is `${idempotencyKey}_line_${index}`, `index` from `lineItems.entries()`; `lineItems` is a deterministic filter+map over the stored `line_items` JSON, so the same invoice gives the same keys. No key passed, no derived key (other callers unchanged). |
| #1 doubled draft never finalised; coupon still charged | ✅ | Pass | `aDoubledDraftIsNeverFinalised` 4/4. Backstop compares `subtotal` and `lineCount` (SA point 1), never `total`; `lineCount` omitted when `lines.has_more`. |
| #3 cancelled bill refused, draft still payable | ✅ | Pass | `aCancelledBillCannotBePaid` 4/4. Intent route refuses `status === 'cancelled'` (409 `cancelled`) before the raise and before the void re-raise. No `draft` refusal in the route, and `raiseInvoiceForPayment` has no status check (SA points 3, 4). |
| #3 page shows nothing to pay on a cancelled bill | ✅ | Pass | `aCancelledBillShowsNothingToPay.guard` 5/5. `billCancelled` is `status === 'cancelled' && !isPaid` only; draft and sent bills still render payment options. Copy present in en, he, es; no em dash. |
| #2 cron: period 2 waits only while period 1's own invoice is open | ✅ | Pass | `cardPlanWaitsForItsSubscription` 9/9. Code: waits only when card plan AND period 1 not `paid` AND period 1 names an invoice AND that invoice is not settled (`isSettledInvoice({ status, paid_at })`, so `paid_at` alone counts as settled, SA finding 1) and not cancelled. `findSettlementStateById` selects `paid_at`, user-scoped. Row gone (`PGRST116`) is "not a card plan"; other read errors wait (fail closed). |
| #2 subscription never repeats a period | ✅ | Pass | `aCardPlanSubscriptionNeverRepeatsAPeriod` 6/6, `aCardPlanIsRaisedWhereTheClientIs` pass. Positive match on period 1's `invoice_id`, period 1 not paid, later periods with no invoice and `pending`/`overdue` only. One shared `isCardPlanService` (SA point 7). |
| #11 hold only on same currency AND same amount | ✅ | Pass | `aPaidBookingIsNotChasedTwice` 13/13. `sameMoney` requires equal normalised currency and amounts within 0.005; refunded, cancelled and period-linked invoices excluded; `installment:` keys and non-UUID ids give no reason with no read. |
| #11 never holds again after a release | ✅ | Pass | `hasReleasedHoldWithReason` reads `client_send_decisions` by `user_id`, `job_id`, `entity_id`, `hold_status in (released, released_edited)`, `reasons @> [reason]` (`reasons` is `text[]`, both statuses in the CHECK constraint). A read error gives `check_unreadable`, not a silent send. |
| #11 one hold per live hold | ✅ | Pass | `aDuplicateBillHoldIsNotRepeated` 1/1. |
| No regression in neighbouring folders | ✅ | Pass for Fix A | See outputs; the one failing suite belongs to Fix C. |
| `console.*` in touched files | ✅ | Pass | 0 in all ten Fix A source files. |
| Entitlements import | ✅ | n/a | None added, so `test:bos-entitlements` not required. |
| Scoped typecheck | ✅ | **Fail** | 7 new errors, see Bugs. |

### Issues Found

#### Bugs (must fix before commit)

1. **New type error: the new hold reason is not in `SendCheckReason`.** File: `lib/business-os/jobs/holdChecks.ts:92`. Severity: Low (runtime correct; blocks ship drill step 1).
   - `reasons` is inferred as `SendCheckReason[]` (`sendChecks.ts:135`), and `BOOKING_PAID_ON_ANOTHER_INVOICE` is not in that union. TS2345.
   - Expected: clean. Actual: `Argument of type '"booking_paid_on_another_invoice"' is not assignable to parameter of type '"amount_over_normal" | "not_enough_history" | "never_paid" | "check_unreadable"'`.
   - Fix direction: add the reason to the union, or type the local `reasons` as the registry's reason type.
2. **New type errors: `isCardPlanService` is not a type guard, so `service` is no longer narrowed.** File: `lib/payments/raisePlanSubscription.ts:164,165,198,230,236,237`. Severity: Low (runtime correct: the function returns `false` for null, so `service` is never null past line 101).
   - The old inline `!service || ...` narrowed `service`; the shared predicate does not. TS18047 "'service' is possibly 'null'" x6.
   - Fix direction: declare it `service is CardPlanServiceFields` (or keep a `!service ||` beside the call).

#### Performance Issues (should fix)

None found.

#### Edge Cases (nice to fix)

None new. SA findings 2 (go-live read-only Stripe report), 3 and 6 stay open as recorded.

### Not Fix A (parallel work, reported separately)

- `lib/payments/__tests__/receivedMeansReceived.guard.test.ts`: 3 failures (lines 66, 105, 121). It pins strings in `lib/payments/moneyItems.ts` and `components/crm/contact-drawer/PaymentsSection.tsx`, both owned by Fix C. Fix A touches neither.
- Pre-existing type errors in touched files, not from this diff: `StripeInvoiceService.ts` lines 96, 225, 252, 253, 342, 343, 423, 445, 480, 481, 517, 518 (apiVersion, `unit_amount`, `hosted_invoice_url` nullability; all on lines that predate Fix A), `PaymentReminderService.spacing.test.ts:65` (unmodified file), `recordPlanPeriod.ts:257` (known).

### Test Outputs / Logs

```text
Fix A files + PaymentReminderService* + quoteStop + aCardPlanIsRaisedWhereTheClientIs:
Test Suites: 17 passed, 17 total
Tests:       138 passed, 138 total

Neighbours: lib/stripe lib/payments lib/services lib/business-os/jobs lib/repositories/__tests__
            app/api/public/invoice app/invoice app/api/stripe/webhook
Test Suites: 1 failed, 385 passed, 386 total
Tests:       3 failed, 7419 passed, 7422 total
Snapshots:   118 passed, 118 total
FAIL lib/payments/__tests__/receivedMeansReceived.guard.test.ts   (Fix C)

tsc --noEmit -p tsconfig.json (8 GB heap): completed, no heap crash, 1726 errors repo-wide.
Filtered to Fix A files: 7 new (above), the rest pre-existing.
```

### Final Status

- [ ] All acceptance criteria pass, ready for commit
- [x] Issues found: Dev must fix the 7 type errors (bugs 1 and 2, both small) before commit. Behaviour is verified; no re-test of behaviour needed after a type-only fix, only a re-run of the scoped typecheck and the 9 Fix A suites.

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Phase 1 workplan for audit items #1, #2, #3, #11 |
| 2026-12-11 | SA workplan review | Revision required: 11 points; answers to the 4 open questions |
| 2026-12-11 | SA points folded in; Phase 2 | All four items fixed test-first; failures and passes recorded; point 2 report blocked (no SQL tool in session) |
| 2026-12-13 | SA code review | Fix required: `paid_at` in the cron's settled check (finding 1); point 2 report is a go-live condition; 4 low follow-ups |
| 2026-12-13 | QA | Behaviour pass (138/138 Fix A; neighbours 7419/7422, 3 failures in Fix C's guard); scoped typecheck fail: 7 new errors in `holdChecks.ts` and `raisePlanSubscription.ts` |
| 2026-12-13 | SA code review: A-F3 | Fix required. 3 required findings: no "keep billing" path for the owner; the `cancel_at` bound is unverified on schedule-bound plans; write errors dropped in the end handler. 4 follow-ups. QA's 7 type errors confirmed fixed; 97 suites pass |
| 2026-12-13 | SA verification of A-F3 fixes | Approved for QA. Findings 1 to 3 fixed (26 suites, 645 tests pass; 0 type errors in touched files). 5 low follow-ups (A to E) |

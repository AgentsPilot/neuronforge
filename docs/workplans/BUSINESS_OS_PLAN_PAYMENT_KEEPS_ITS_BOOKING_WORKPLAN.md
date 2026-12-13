# Workplan: A plan payment keeps its booking

> **Last Updated**: 2026-12-11

**Developer:** Dev
**Branch:** `fix/chat-coverage-batch` (current folder branch, as instructed)
**Requirement:** owner-approved bug fix (no requirement MD): a card payment on a payment plan is saved with `booking_id` / `contact_id` NULL, so the Money page shows it as a separate order.
**Status:** Code Complete

## Overview

Live case Dec 7: the Stripe `invoice.paid` handler recorded the period at 07:28:40.37 from a subscription row that was not yet linked to its booking. The link landed at 40.49. Nothing went back to stamp the payment, so it stayed orphaned.

## Analysis Summary

| Where | What goes wrong |
|---|---|
| `lib/payments/recordPlanPeriod.ts` | Copies `booking_id` / `contact_id` only from the subscription row, read at the very start (before two Stripe calls). |
| `lib/payments/linkPaymentsToBooking.ts` (the only writer of `payment_plan_subscriptions.booking_id`) | Stamps a plan's charges only through instalments it stamped *in this call* and that already carry `transaction_id`. An instalment already linked, or whose `transaction_id` lands a moment later, leaves its charge orphaned. The reconcile cron skips any booking with a linked instalment, so it never heals this. |
| `app/api/payments/money/route.ts` | Groups by `booking_id` only, so the orphan becomes its own row. |

**Double-count check (Money page today):** not counted twice. The paid period inside the booking's order is excluded from Collected and Outstanding (`unpaidPeriods` drops `paid`), and Collected comes from entries only, so the orphan counts once. What is wrong is the layout: an extra row, and the booking's order total is short by that payment.

## Implementation Approach

1. **Born right.** Right before the insert, `recordPlanPeriod` reads the instalment this payment settles (same key `markPeriodPaidFromStripe` uses: plan row id and period number), scoped to the plan owner's `user_id`, plus an in-code `user_id` equality check. It uses the instalment's booking (and its contact, falling back to the plan's) only when the subscription has no booking. Stripe metadata is never used.
2. **Healed after.** If the row was still written without a booking, it re-reads the instalment after the insert and stamps the charge. `linkPaymentsToBooking` now also stamps every charge whose `metadata.subscription_id` names the subscription, **after** it stamps the instalments. Between them every interleaving is covered: whichever side runs second sees the other's write.
3. **Safety net on the Money page.** Before grouping, a transaction with no booking that the user's own instalment names (`transaction_id`) takes that instalment's booking. A pure helper does it, so it can be tested.

4. **Addition (owner-approved, same cycle): say when a row has no booking.** A standalone invoice (INV-00013, "Clean4U office based card pay") read like a booking order. The row and the order drawer now show "Invoice · not part of a booking". A plan with no booking at all shows "Payment plan · not part of a booking". Decided from fields `MoneyItem` already carries (`bookingId`, `kind`, the entry's `invoiceId` / `planPeriod`), with no new query. Not shown for an invoice grouped under a booking, an invoice whose booking was not loaded, a plan charge grouped by step 3, or a loose card payment. Strings in en/he/es, no em dash, Hebrew agrees with the noun and does not address the reader.

Every new write is scoped by `user_id`, is `.is('booking_id', null)` (idempotent, never moves a linked row), and uses no `.or()`.

Columns used, all already written by existing code: `payment_plan_installments.{user_id, subscription_id, installment_number, booking_id, contact_id, transaction_id}`, `payment_transactions.{user_id, booking_id, contact_id, metadata}`.

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `lib/repositories/PaymentPlanRepository.ts` | modify | `findPeriodLinks(userId, planSubscriptionId, installmentNumber)`, an ordinary scoped read placed above the webhook section |
| `lib/repositories/PaymentRepository.ts` | modify | `PaymentTransactionRepository.linkPlanChargesToBooking(userId, stripeSubscriptionId, link)`, an ordinary scoped update placed above the webhook section |
| `lib/payments/recordPlanPeriod.ts` | modify | Resolve links from the instalment, then re-check after the insert |
| `lib/payments/linkPaymentsToBooking.ts` | modify | Stamp the plan's charges by subscription |
| `lib/payments/planChargeBooking.ts` | create | Pure helper for the Money page safety net |
| `app/api/payments/money/route.ts` | modify | Use the helper before `buildMoneyItems` |
| `lib/payments/__tests__/deferredFirstPayment.guard.test.ts` | modify | The pinned `markPaidForOwner` line now uses the resolved booking id |
| `lib/payments/__tests__/aPlanPaymentKeepsItsBooking.test.ts` | create | Race, standalone plan, cross-user, post-insert heal |
| `lib/payments/__tests__/anOrphanPlanChargeJoinsItsOrder.test.ts` | create | Money grouping and count-once |
| `lib/repositories/__tests__/planPaymentKeepsItsBooking.repos.test.ts` | create | Both repository methods: owner scope, `is null`, no `.or()` |
| `lib/payments/moneyRowOrigin.ts` | create | `notInBooking(item)`: `'invoice' \| 'plan' \| null` |
| `components/business-os/money/MoneyFlowPage.tsx` | modify | The line under the client name on the row |
| `components/business-os/money/MoneyOrderDrawer.tsx` | modify | The same line in the drawer header |
| `lib/business-os/translations/{en,he,es}.ts` | modify | `money.not_in_booking_invoice`, `money.not_in_booking_plan` (additive) |
| `lib/payments/__tests__/aStandaloneInvoiceSaysSo.test.ts` | create | Which rows get the line, the strings, and where it is rendered |

## Task List

- ✅ Step 1: Repository read `findPeriodLinks`
- ✅ Step 2: Repository write `linkPlanChargesToBooking`
- ✅ Step 3: `recordPlanPeriod`: resolve before the insert, heal after it
- ✅ Step 4: `linkPaymentsToBooking`: stamp charges by subscription
- ✅ Step 5: Money page helper and route wiring
- ✅ Step 6: Tests (not run, as instructed)
- ✅ Step 7: "Not part of a booking" line on the row and in the drawer, with tests

## Known follow-ups for QA

- `connectPath.characterisation.test.ts` X7 (plan with no booking) will record two extra `payment_plan_installments` selects. The snapshot needs a deliberate `-u` after review. Behaviour is unchanged: the reads return nothing, so nothing is written.
- No data repair here. Existing orphans heal the next time `linkPaymentsToBooking` runs for their booking, which does not happen on its own for already-converted attempts. A one-off backfill needs owner approval.

## SA Review Notes

## QA Testing Report

**QA — 2026-12-11**
**Test mode:** full
**Strategy used:** A (Jest unit + source guards) and B (mocked-client repository and webhook characterisation). No browser check: the UI change is one text line, covered by the source-level guard in `aStandaloneInvoiceSaysSo`.
**Focus:** api, security, ui (copy), schema of the webhook write path
**Skipped:** manual browser check (not requested); build (instructed)
**Input source:** prompt (TL brief)

Also covered in this pass: `lib/business-os/gaps/__tests__/clientReplyWaitingReadsWithoutClientMessage.test.ts`, a test from the earlier client-message-on-card fix.

### Test Coverage
| Acceptance Criterion | Tested? | Result | Notes |
|---|---|---|---|
| Born right: payment takes the period's booking and client when the plan row has none | ✅ | Pass | `aPlanPaymentKeepsItsBooking` (race) |
| Healed after: re-read after insert stamps the charge | ✅ | Pass | `aPlanPaymentKeepsItsBooking` (heal) |
| No extra read when the plan already has booking and client | ✅ | Pass | |
| Standalone plan stays standalone, failed read never fails the payment | ✅ | Pass | |
| Tenant isolation: other owner's period never used, client never borrowed across bookings, nothing from Stripe metadata | ✅ | Pass | Repo read scoped by `user_id`, plus an in-code check |
| Repo methods: owner scope, `.is('booking_id', null)`, no `.or()`, null contact leaves the column alone | ✅ | Pass | `planPaymentKeepsItsBooking.repos`, `mutationOrSelect.guard` |
| `linkPaymentsToBooking` stamps plan charges by subscription, after the periods | ⚠️ | Partial | Code reviewed and correct (`found.id` is the Stripe subscription id, matching `metadata.subscription_id`). Existing `thePaymentFindsItsBooking` passes. No test asserts the new call or its order. See Edge Cases |
| Money page: orphan charge groups under its order, counted once | ✅ | Pass | `anOrphanPlanChargeJoinsItsOrder`, money route guards |
| "Not part of a booking" line: right rows only, en/he/es, no em dash, rendered in row and drawer | ✅ | Pass | `aStandaloneInvoiceSaysSo`. New keys match across all 3 languages (13 keys added to each file, same set) |
| Existing webhook behaviour unchanged | ✅ | Pass, except the expected X7 snapshot | See below |
| Test B: client_reply_waiting retries without `client_message` | ✅ | Pass | Runs green inside the full gaps suite |

### Issues Found

#### Bugs (must fix before commit)
None in app code.

#### Expected, needs a deliberate snapshot update
1. **`connectPath.characterisation.test.ts` › X7 snapshot fails.** Checked the diff: **+76 / -0**, and it is only two identical `payment_plan_installments` selects (`user_id, booking_id, contact_id`, `.eq user_id owner-a`, `.eq subscription_id plan-1`, `.eq installment_number 3`, `order created_at`, `limit 1`, `maybeSingle`). One comes before the transaction insert and one after the period update. No write changed. `-u` was **not** run. Dev or TL should run it after review.

#### Typecheck notes (touched/new files)
1. `lib/business-os/gaps/__tests__/clientReplyWaitingReadsWithoutClientMessage.test.ts(89,29)`: TS2554, `gap.find(USER, NOW)` is missing the third `coverage` argument. Severity: Low (passes at runtime). It copies the same mistake already in `enquiryUnansweredDropsWhatTheOwnerHandled.test.ts`. It is new, though, so it should get the third argument.
2. `lib/payments/recordPlanPeriod.ts(257,7)`: TS2322 on `invoice_id: localInvoice?.id ?? null`. **Pre-existing.** That line is unchanged from HEAD and was not introduced by this fix.

#### Edge Cases (nice to fix)
1. No test pins the new `linkPaymentsToBooking` step: that it calls `linkPlanChargesToBooking(userId, <stripe sub id>, …)` and does so after the instalment stamp. The "whichever runs second" argument depends on that order.
2. The Money-page safety net only reads instalments for bookings loaded in the window. An orphan charge whose booking falls outside the window stays a separate row. This is consistent with the existing grouping, and the healing writes cover it going forward.

### Test Outputs / Logs
```text
npx jest --ci lib/payments/__tests__ lib/repositories/__tests__/planPaymentKeepsItsBooking.repos.test.ts
  lib/repositories/__tests__/mutationOrSelect.guard.test.ts app/api/payments/money/__tests__
  components/business-os/money/__tests__ app/api/stripe/webhook/__tests__
  lib/stripe/__tests__/businessOsPlanWebhookReads.test.ts lib/business-os/gaps/__tests__
Test Suites: 1 failed, 134 passed, 135 total
Tests:       1 failed, 2359 passed, 2360 total
Snapshots:   1 failed, 110 passed, 111 total
FAIL connectPath.characterisation.test.ts › X7. the last plan period, no booking (snapshot, expected)

tsc --noEmit (8 GB heap): completed, no OOM (1718 repo-wide pre-existing errors). Filtered to the touched/new files: the 2 errors above.
npm run lint:hooks: exit 0, no warnings.
```

### Final Status
- [x] All acceptance criteria pass, apart from the expected X7 snapshot. Ready for commit once a reviewer runs `-u` on X7 (and ideally adds the third argument in test B)
- [ ] Issues found — Dev must address before commit

## Commit Info

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Workplan and implementation |

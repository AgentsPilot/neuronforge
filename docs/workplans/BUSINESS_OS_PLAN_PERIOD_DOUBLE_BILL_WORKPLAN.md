# Workplan: A Stripe-Billed Plan Period Is Not Billed Twice

> **Last Updated**: 2026-12-11

**Developer:** Dev
**Branch:** `fix/chat-coverage-batch` (working folder; RM decides the shipping branch)
**Status:** Code Complete (tests written, not yet run: QA runs them)

## Overview

Card payment plans billed a later period twice. Stripe raised its own bill for the period, and we reflected it locally without saying which period it was for. When the subscription later ended, the hourly billing saw an unbilled period on a plan that could no longer charge and raised a second invoice for the same money. This plan joins Stripe's bill to its period when it is mirrored (A) and makes `billStage` check for an existing Stripe bill before raising (B). No data is touched: the cleanup of the live rows is handled separately.

---

## Root Cause

| Step | What happened | Where |
|---|---|---|
| 1 | Stripe raises the bill for period 2 on the subscription. `mirrorPlanBill` writes a `payment_invoices` row (`stripe_invoice_id` set, `sent`) but never sets `invoice_id` on the matching `payment_plan_installments` row. The period stays `pending`. | `lib/payments/mirrorPlanBill.ts` (called by the Stripe webhook and the nightly settlement sweep) |
| 2 | The subscription reaches `cancel_at` and becomes `cancelled`. | Stripe |
| 3 | `billDueDatedStages` sees a `pending` period whose plan can no longer charge (the stranded-period rule, correct by itself) and calls `billStage`, which raises a second invoice. Nothing checked for an existing open bill. | `lib/services/PaymentReminderService.ts`, `lib/services/PaymentStageBillingService.ts` |

Evidence (test mode): five bookings on one account, 2026-11-25/26. Booking 6caf0b33: Stripe bill ZAQB5FXK-0021 mirrored on 25 Nov, never joined; subscription cancelled 26 Nov 18:57; INV-00066 raised 26 Nov 19:40 for period 2.

Phase fixed: the mirror (the root, where the join was missing), plus a net in the one billing function both triggers share.

---

## Fix

### A. The mirror joins the bill to its period

`mirrorPlanBill` calls `linkStripeBillToPlanPeriod` (new, `lib/payments/planPeriodBill.ts`) after a successful insert, and also when the insert hits the duplicate index and the existing row belongs to the plan's owner.

How the period is chosen:

1. Read this plan's periods that are `pending` with no `invoice_id` (scoped by `user_id` and our own `subscription_id` row id).
2. Prefer installment number `periods_paid + 1`, the same rule `recordPlanPeriodPaid` uses to name the period a Stripe invoice pays. Reused, not a second rule.
3. If that period is not free, take the earliest unbilled period.
4. Conditional update: `invoice_id IS NULL` and `status = 'pending'`, set `invoice_id` and `billed`. It cannot overwrite a bill already named.

`stripe_invoice_id` is deliberately not written on the period: it is `recordPlanPeriodPaid`'s dedupe key, so writing it would make the payment of this very bill read as already recorded.

Never fatal: every failure is logged and the mirror carries on.

### B. `billStage` refuses a period that already has an open Stripe bill

Inside `billStage`, right after the existing once-only claim, so the cron and the manual complete route both get it and the row is held while it is decided. Only for a period with a `subscription_id` (only a card plan can have a Stripe bill); quote stages, milestones and invoice-based plans skip the read.

A bill covers the period when it is this owner's, on the same booking, carries a Stripe invoice, is still open (`draft`/`sent`/`overdue`), has the same amount and currency, and no period names it yet. If found, it is joined to the period and `billStage` returns `already_done` with that invoice id (the cron counts it skipped; the route answers 409). If the lookup fails, the claim is released and nothing is billed this run.

### Files

| File | Action |
|---|---|
| `lib/payments/planPeriodBill.ts` | create: chooser, join (A), lookup (B) |
| `lib/payments/mirrorPlanBill.ts` | modify: join after insert and on duplicate |
| `lib/services/PaymentStageBillingService.ts` | modify: check after the claim |
| `lib/services/PaymentReminderService.ts` | modify: one comment |
| `lib/repositories/PaymentPlanRepository.ts` | modify: `findUnbilledPeriodsOfSubscription`, `linkPeriodToExistingBill`, `findInvoiceIdsNamedByPeriods` (scoped section) |
| `lib/repositories/PaymentRepository.ts` | modify: `findOpenStripeBillsForBooking` (above the webhook section) |

---

## Tests

| File | Covers |
|---|---|
| `lib/payments/__tests__/aStripeBilledPeriodIsNotBilledTwice.test.ts` | Chooser; A (join, no `stripe_invoice_id`, count behind, duplicate row, foreign row, foreign account, failed read not fatal, bill already named); the exact 25/26 Nov sequence with and without the join; B (manual and cron triggers, different money, cancelled bill, bill named by another period, no-subscription stage skips the read, unreadable lookup releases the claim, existing claim still holds) |
| `lib/repositories/__tests__/PaymentPlanRepository.periodBillJoin.test.ts` | The four new queries: `user_id` scope, conditional join, no `stripe_invoice_id`, live statuses, ordering, errors not read as empty |

Not run by Dev (owner rule). QA to run both files plus `oneWriterPerMoneyFact.guard`, `PaymentPlanRepository.webhook`, `PaymentInvoiceRepository.webhook`, `invoiceSendIsAwaited.guard`, `serverDueDateUsesBusinessCalendar.guard` and `strandedPlanPeriods`.

### Known gaps

| Case | Why |
|---|---|
| Bill mirrored while the plan had no booking yet, and A's join failed | The row has no `booking_id`, so B cannot find it by booking. A still joins it by subscription at mirror time. |
| Stripe voids a mirrored bill that was joined | The period stays `billed` naming a `cancelled` invoice, so the cron will not bill it later. The webhook's void path does not release the stage. Needs a product decision. |
| Two overlapping cron runs, two unbilled periods, one unjoined bill | Each could join the same bill to a different period. Rare; the claim prevents a double bill, not a double join. |
| An unrelated Stripe-backed invoice on the same booking with the exact same amount | B would take it as the period's and not bill. The safe direction (no double bill), visible in receivables. |

---

## SA Review Notes

**Code Review by SA — 2026-12-11**
**Status:** ✅ Code Approved (with optional follow-ups below)

### Checks passed
- Tenant isolation: every new read and write is scoped by `user_id`. The owner comes from our own rows (the claimed stage in `billStage`; the plan row after `ownsAccount` in the mirror), never from Stripe. The unscoped `findByStripeInvoiceId` in the duplicate path is followed by a `user_id` check before any join.
- The join cannot clobber: `linkPeriodToExistingBill` is conditional on `status = expectStatus` and `invoice_id IS NULL`. `stripe_invoice_id` is not written (pinned by both test files).
- Period selection: prefers `periods_paid + 1`, the same number `recordPlanPeriodPaid` credits.
- The once-only claim in `billStage` is unchanged. The new branch runs after it and releases it on a failed lookup and on a failed join. Both release with the same rollback the invoice-failure path already uses.
- Fails closed: an unreadable lookup returns `error`, and `billStage` holds off billing that period on that run.
- No plugin-specific logic. Pino throughout. Data access goes through repositories, except the release updates, which follow the file's existing direct `supabaseServer` pattern. No new `any`.

### Code Review Comments
1. `lib/services/PaymentStageBillingService.ts` (both new release updates): the release is unconditional. Add `.eq('status', 'billed').is('invoice_id', null)` so it can never move a row back to `pending` after another writer (for example `markPeriodPaidFromStripe`) changed it in between. The window is milliseconds and the existing rollback has the same shape. Priority: Low
2. `lib/payments/mirrorPlanBill.ts` `joinToPeriod` doc: "the two can never point at different periods" overstates it. The fallback to the earliest unbilled period exists. If a client pays two open bills out of order on an invoice-collected plan, `recordPlanPeriodPaid` credits by count, while the `move_plan_stage_with_invoice` trigger credits by the joined `invoice_id`. Reword the comment, and add this case to Known gaps. Priority: Low
3. `aStripeBilledPeriodIsNotBilledTwice.test.ts`: there is no case for the `joinError` branch in `billStage` (a failed join should release the claim and raise nothing). Priority: Low

### Optimisation Suggestions
- Known gap "two overlapping cron runs, one bill joined to two periods": a partial unique index on `payment_plan_installments(invoice_id) WHERE invoice_id IS NOT NULL` would make "one bill, one period" a database guarantee. Before adding it, check the data for existing duplicates. This goes through `env-change-protocol`.
- QA: also run `app/api/stripe/webhook/__tests__/connectPath.characterisation.test.ts`. The mirror now issues extra queries on the plan-bill path.

### Code Approved for QA: Yes

---

## QA Testing Report

**QA — 2026-12-11**
**Test mode:** full (targeted paths, not the whole suite)
**Strategy used:** A (Jest unit and source guards). No browser, and localhost runs against production, so no live writes and no manual UI check.
**Focus:** api, schema, ui (money card and drawer)
**Skipped:** Option D (no browser); live data (production)
**Input source:** prompt keywords from the TL brief, plus the SA's `connectPath` suggestion

### Test Coverage
| Acceptance Criterion | Tested? | Result | Notes |
|---|---|---|---|
| A: mirror joins Stripe's bill to its period (`periods_paid + 1`, else earliest), never writes `stripe_invoice_id`, never fatal | ✅ | Pass | `aStripeBilledPeriodIsNotBilledTwice.test.ts`, `PaymentPlanRepository.periodBillJoin.test.ts` |
| B: `billStage` refuses a period with an open Stripe bill (cron and manual), releases the claim on a failed lookup | ✅ | Pass | same file; the 25/26 Nov sequence passes with the join and is pinned without it |
| New queries scoped by `user_id`, conditional join, errors not read as empty | ✅ | Pass | `periodBillJoin` test |
| Existing money guards still hold | ✅ | Pass | `oneWriterPerMoneyFact`, `PaymentPlanRepository.webhook`, `PaymentInvoiceRepository.webhook`, `invoiceSendIsAwaited`, `serverDueDateUsesBusinessCalendar`, `aLaterPeriodIsStillAskedFor`, `strandedPlanPeriods` |
| Stripe webhook characterisation | ✅ | Pass | `connectPath.characterisation.test.ts`, run with `--ci` so no snapshot is written |
| Money card and drawer story, `money.story` keys in en/he/es | ✅ | Pass | `moneyStory.test.ts` (includes the translation check), `components/business-os/money/__tests__/*`, `app/api/payments/money/__tests__/*` |
| Drawer prints one ORDER VALUE per currency (`orderValuesByCurrency`, late addition) | ✅ | Pass | QA added 2 cases to `moneyStory.test.ts`: one currency gives one value equal to `orderValueOf`; two currencies give two values that match the card's boxes and are never summed |
| `chipStateOf` returns `outstanding` only when billed outstanding > 0 | ✅ | Pass (code read) | `MoneyOrderStory.tsx:113`: only on `tone === 'calm'` and `figures.some(f => f.second.kind === 'outstanding' && f.second.amount > 0)`. `second.kind === 'outstanding'` comes from the billed `outstanding` part; not-billed money is the separate `not_billed` kind (`moneyStory.ts` `figuresOf`) |
| Scoped typecheck | ✅ | Pass | 0 errors in the 10 touched files and the 3 test files. tsc ran to completion (1717 errors elsewhere, no OOM). Only `recordPlanPeriod.ts:257`, the known pre-existing error. Re-run after the late `orderValuesByCurrency` edit |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **SA comment 3 still open**: no test covers the `joinError` branch in `billStage` (a failed join should release the claim and raise nothing). File: `lib/payments/__tests__/aStripeBilledPeriodIsNotBilledTwice.test.ts`. Severity: Low. SA comment 1 (conditional release) is in the code (`PaymentStageBillingService.ts:267`, `:291`).
2. **The characterisation test does not reach the new join**: the working-tree change to `connectPath.characterisation.test.ts.snap` adds `findPeriodLinks` reads (`select user_id, booking_id, contact_id`), which belong to another change in this folder. No snapshot entry shows `findUnbilledPeriodsOfSubscription`. So the mirror's new queries are covered only by the unit tests. Severity: Low (information).
3. **The drawer puts a "+" between currency figures** (`MoneyOrderDrawer.tsx` ~line 734, "USD 50.00 + ILS 200.00"). The numbers are never added, but "+" reads like a sum. The story's own refund text uses " · ". Product call. Severity: Low.

### Test Outputs / Logs
```text
Run 1 (all targeted paths):
Test Suites: 90 passed, 90 total
Tests:       1680 passed, 1680 total
Snapshots:   111 passed, 111 total

Run 2 (after the orderValuesByCurrency edit and the QA cases; moneyStory + money components + money route):
Test Suites: 6 passed, 6 total
Tests:       101 passed, 101 total

tsc --noEmit (full project, 8 GB heap): completed, 1717 errors, none in touched files;
only lib/payments/recordPlanPeriod.ts(257,7) TS2322 (pre-existing, not this change)
```

### Final Status
- [x] All acceptance criteria pass, ready for commit
- [ ] Issues found, Dev must address before commit

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Root cause, fix A and B, tests, known gaps |
| 2026-12-11 | SA code review | Approved for QA; three low-priority comments |
| 2026-12-11 | QA | Pass: 90 suites / 1680 tests, then 6 / 101 after the drawer edit; scoped typecheck clean; 3 low edge cases |

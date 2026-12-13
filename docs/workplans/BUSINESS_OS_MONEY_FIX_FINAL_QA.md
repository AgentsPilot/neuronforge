# Final QA: Money fixes before launch

> **Last Updated**: 2026-12-13

**QA, 2026-12-13**
**Branch:** `fix/chat-coverage-batch` @ `d8ac81ce` (working tree dirty; other teams' uncommitted work in the same tree)
**Test mode:** full (final pre-launch pass)
**Strategy used:** A + B (Jest unit and mocked integration), scoped typecheck, static checks on the diff (translations, em dash, `console.*`, catalog baseline). No browser, no live call, no write (localhost points at production). No chat golden set (no OpenAI credits; catalog deliberately at baseline).
**Input source:** prompt from TL

## Overview

One consolidated QA pass over every money fix due for launch:

| Workplan | Scope |
|---|---|
| [BUSINESS_OS_MONEY_FIX_A_CHARGING_WORKPLAN.md](/docs/workplans/BUSINESS_OS_MONEY_FIX_A_CHARGING_WORKPLAN.md) | #1, #2, #3, #11 and A-F3 (plan ended in Stripe, incl. "Keep billing" route) |
| [BUSINESS_OS_MONEY_FIX_B_REFUNDS_WORKPLAN.md](/docs/workplans/BUSINESS_OS_MONEY_FIX_B_REFUNDS_WORKPLAN.md) | #5, #7a steps 1-4, #7b, #6A |
| [BUSINESS_OS_MONEY_FIX_C_DISPLAY_WORKPLAN.md](/docs/workplans/BUSINESS_OS_MONEY_FIX_C_DISPLAY_WORKPLAN.md) | #1-display, #8, #9 writer, #12 |
| [BUSINESS_OS_MONEY_CARD_TIMELINE_WORKPLAN.md](/docs/workplans/BUSINESS_OS_MONEY_CARD_TIMELINE_WORKPLAN.md) | Money card as a timeline |
| [BUSINESS_OS_PLAN_PERIOD_DOUBLE_BILL_WORKPLAN.md](/docs/workplans/BUSINESS_OS_PLAN_PERIOD_DOUBLE_BILL_WORKPLAN.md) | A Stripe-billed plan period is not billed twice |

**Verdict: PASS.** 0 test failures, 0 type errors in our files, translations complete, no new em dash in copy, no `console.*`. Nothing of ours blocks launch. Go-live conditions already recorded in the workplans (below) still apply.

---

## 1. Tests

### 1a. Every test named in the five workplans

Each test file named in the five workplans was resolved to its path. Added: the A-F3 tests and the pinned guards the workplans say were updated (`keep-billing/__tests__/route.test.ts`, `aHeldPeriodDoesNotSayItBillsItself.guard`, `everySenderHasAJob.guard`, `exportMatchesTheScreen.guard`, `paymentsSummaryShowsEveryBucket.guard`, `theListsAddUpToTheTiles.guard`, `lazyDialogs.guard`, `PaymentRefundRepository`, `PaymentInvoiceRepository.quoteStop`, `deferredFirstPayment.guard`).

| Run | Suites | Tests | Snapshots | Result |
|---|---|---|---|---|
| 56 named files | 56 / 56 | 1161 / 1161 | 111 | ✅ Pass |

Named in a workplan but **not built, by recorded decision** (not a gap):

| Test | Why it does not exist |
|---|---|
| `refundFollowUps.test.ts`, `anUnsettledRefundKeepsTheOwnersInstruction.test.ts` | Fix B #6B deferred (SA C-2) |
| `planTotalsShowsOverpaid.test.ts` | Fix C #1 session-list half cut by SA |
| `collectedIsWhatTheProcessorTook.test.ts` | Fix C #1: SA point 1 ("do not widen collected"); replaced by `anOverpaymentIsShown.test.ts` |
| `moneyCsvOrderValue.test.ts` | Fix C #12: SA point 9 changed the rule; covered by `moneyCsvLeavesOutCancelledSeparateBills.test.ts`; route search/sort deferred |
| `aCancelledBillIsNeverRaised.test.ts` | Fix A #3: SA answer 3, `raiseInvoiceForPayment` refuses nothing by status; refusal lives in the intent route (`aCancelledBillCannotBePaid`) |
| `bookingPaymentStatusIsNotADebt.test.ts` | Fix C #10 deferred with the catalog revert; expectation recorded in the Fix C workplan |

### 1b. Folders

`lib/payments`, `lib/stripe`, `lib/services`, `lib/repositories/__tests__`, `lib/business-os/jobs`, `lib/business-os/gaps`, `lib/business-os/catalog`, `app/api/payments` (incl. `money`), `app/api/public/invoice`, `app/invoice`, `app/api/stripe/webhook`, `app/api/business-os/payment-plans`, `components/business-os/money`, `components/payments`, `components/crm/contact-drawer`.

| Run | Suites | Tests | Snapshots | Result |
|---|---|---|---|---|
| 15 folders | 530 / 530 | 9576 pass, 34 skipped | 118 | ✅ Pass |

The 34 skipped are the catalog live-DB tests, which skip without credentials (expected).

### 1c. Extra run: Needs-you card

`components/business-os/insight/NeedsYouCard.tsx` (A-F3 touches it) was saved by someone else at 01:31, during this QA. Its folder was re-run against the saved file: **41 / 41 suites, 475 / 475 tests pass.**

---

## 2. Scoped typecheck

`NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`

- **Run 1** stopped at 6 parse errors in `NeedsYouCard.tsx` (lines 4008-5492): the file was being saved during the run. **Run 2** on the saved file parsed cleanly. This was a timing issue, not a defect, but whoever is editing that file should make sure it still parses when they finish.
- **Run 2 completed, no heap crash**: 1721 errors repo-wide. Filtered to every changed or untracked `.ts`/`.tsx` file in the tree: 18.

| File:line | Owner | Predates? |
|---|---|---|
| `lib/stripe/StripeInvoiceService.ts` 96, 225, 252, 253, 342, 343, 423, 445, 480, 481, 517, 518 | pre-existing | Yes. `git blame` puts every line in committed `3390050e8`: Stripe `apiVersion`, `unit_amount`, `hosted_invoice_url` / `invoice_pdf` nullability |
| `lib/payments/recordPlanPeriod.ts:257` | pre-existing | Yes. Line in committed `ea6a236f6`; the diff does not change the target type (`PaymentRepository.ts` diff does not touch `invoice_id`) |
| `app/api/business-os/issue-reports/[reference]/screenshot/__tests__/route.test.ts:70` | other team (issue reports) | Their uncommitted test |
| `components/business-os/__tests__/headerReportAnIssueButton.test.tsx:56,71` | other team (issue reports) | Missing `myReportsEnabled` in fixture |
| `components/business-os/issue-report/__tests__/IssueReportDrawer.render.test.tsx:93` | other team (issue reports) | Same |
| `lib/business-os/data-export/__tests__/exportClassification.test.ts:2081` | pre-existing | Line in committed `3409233eb` |

**Our files: 0 type errors.**

---

## 3. Translations and copy

| Check | Result |
|---|---|
| New keys in `lib/business-os/translations/{en,he,es}.ts` | 324 keys added across the three files (all teams' work); **0 missing** in en, he or es. The one extra key in he, `gaps.card.open_plan`, is a reworded existing key, not a new one |
| `lib/i18n/public-pages.ts` | `billCancelled`, `billCancelledDesc`, `billCancelledBadge` present in en, es, he |
| Em dash in added translation / public-page lines | 0 |
| Em dash in added non-comment lines of our source files | 0 new copy. Only `'—'` as the empty-value placeholder in `MoneyFlowPage.tsx:919, 2283` and `MoneyOrderDrawer.tsx:882`. These are moved pre-existing lines (HEAD `MoneyFlowPage.tsx:892, 2077`, `MoneyOrderDrawer.tsx:806`), not prose |

---

## 4. Logging

0 `console.*` calls added in the diff, and 0 in every one of the 65 touched money files.

---

## 5. Other checks

| Check | Result |
|---|---|
| Chat catalog at baseline | ✅ `CATALOG_VERSION` = `ddc74a829876574c`. `git diff lib/business-os/catalog/catalog.ts` shows only the other team's `client_message` field and its `displayFields` entry; `catalog.generated.ts` has only the matching `client_message` column |
| Entitlements import | ✅ None in our diff, so `test:bos-entitlements` is not required. (`entitlements/__tests__/enforcementPoints.test.ts` is modified by another team.) |

---

## Failures

### Ours

None.

### Other teams (not counted)

| File:line | Cause | Owner |
|---|---|---|
| `app/api/business-os/issue-reports/[reference]/screenshot/__tests__/route.test.ts:70` | TS2322 `Uint8Array` not assignable to `BlobPart` | Issue reports |
| `components/business-os/__tests__/headerReportAnIssueButton.test.tsx:56`, `:71` | TS2741 fixture lacks `myReportsEnabled` | Issue reports |
| `components/business-os/issue-report/__tests__/IssueReportDrawer.render.test.tsx:93` | TS2741 fixture lacks `myReportsEnabled` | Issue reports |

These are type errors only. No other team's test failed in the runs above. The earlier Fix B failures in `AuditTrailRepository`, `AuthAccountRepository`, `adminReadMethods.guard` and `authAccountRepository.callers.guard` (audit trail and auth accounts) now pass.

### Pre-existing (not counted)

`StripeInvoiceService.ts` (12 lines), `recordPlanPeriod.ts:257`, `exportClassification.test.ts:2081`. See §2.

---

## Still open before go-live (already recorded, unchanged by this pass)

- Fix A, SA point 2: read-only Stripe report of open bills whose Stripe amount differs (needs Stripe read access).
- A-F3: check on a dev account that the `SchedulingBookingRepository.list` embed `payment_plan_subscriptions!payment_plan_installments_subscription_id_fkey(cancel_reason)` is accepted by PostgREST. A wrong embed would empty the client drawer's bookings.
- Fix B C-6: the owner re-runs the pending-refund count before merge.
- Fix C #9: the owner runs `supabase/SQL Scripts/20261213_first_plan_period_billed.sql` after Fix A and Fix C deploy.
- Ship coupling: `moneyCsv.ts` imports the untracked `lib/payments/moneyStory.ts`, so they must ship together.
- Deferred to after launch: Fix C #9 catalog part, Fix C #10, Fix B #6B/#6C and #7a steps 5-6.

## Final Status

- [x] All acceptance-level tests in the five workplans pass, and there are no type errors in our files. Ready for commit, subject to the go-live conditions above.
- [ ] Issues found: Dev must address before commit

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | Final QA of Fix A (incl. A-F3), Fix B, Fix C, Money card timeline and plan-period double bill: 56 named suites and 530 folder suites green, scoped typecheck clean for our files, translations and logging checks pass |

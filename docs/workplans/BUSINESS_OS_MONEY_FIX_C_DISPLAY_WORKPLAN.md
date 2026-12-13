# Workplan: Money fix C, display (audit items #1-display, #8, #9, #10, #12)

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Requirement:** [MONEY_AUDIT_2026-12-11_SUMMARY.md](/docs/investigations/MONEY_AUDIT_2026-12-11_SUMMARY.md) (verified list), detail in [DISPLAY](/docs/investigations/MONEY_AUDIT_2026-12-11_DISPLAY.md) (D-1, D-2, D-3, D-4, D-7, D-10, D-19) and [DATA](/docs/investigations/MONEY_AUDIT_2026-12-11_DATA.md)
**Branch:** `fix/chat-coverage-batch` (shared tree; other work runs in parallel, so only the files listed below are touched)
**Date:** 2026-12-11
**Status:** Code Complete (Phase 2 done; #9 catalog part and #10 DEFERRED, catalog left at baseline)

## Overview

Five places where money is shown wrong to the owner: collected money that hides an overpayment, figures that add ₪ and $ together, a chat "owes" figure that counts a plan's first payment twice, chat calling half-paid bookings "paid", and a CSV that prints a cancelled duplicate bill as part of the order. Each item gives the root cause with file and line, the test that must fail on today's code first, the smallest root fix, risks and rollback.

Nothing here moves money, cancels anything or changes what a client is charged. One data repair (#9) is written as a guarded SQL file for the owner to paste; it is never run by Dev.

Proof standard (DEV_RULES): test first, run alone, record the failing line here; then fix, re-run, run the existing tests in the same folders, then `npx jest --clearCache`.

**Shared-tree warning.** Most target files already carry uncommitted edits by other work: `moneyItems.ts`, `moneyStory.ts` (untracked), `MoneyFlowPage.tsx`, `MoneyOrderDrawer.tsx`, `CRMContactDrawerV2.tsx`, `catalog.ts`, `PaymentPlanRepository.ts`, `route.ts` and the three translation files. Phase 2 edits are surgical (Edit tool, exact anchors, additive), never a whole-file rewrite, and each file is re-read right before its edit.

**`console.*` counts in touched files:** 0 everywhere, except `components/crm/contact-drawer/BookingsTab.tsx` (1). Reported, not converted (out of scope for this fix).

---

## Table of Contents

- [Item #1-display: collected hides an overpayment](#item-1-display-collected-hides-an-overpayment)
- [Item #8: tiles add ₪ and $ into one figure](#item-8-tiles-add--and--into-one-figure)
- [Item #9: chat counts a plan's first payment twice](#item-9-chat-counts-a-plans-first-payment-twice)
- [Item #10: chat calls half-paid plan bookings "paid"](#item-10-chat-calls-half-paid-plan-bookings-paid)
- [Item #12: CSV prints the cancelled duplicate bill](#item-12-csv-prints-the-cancelled-duplicate-bill)
- [Files to create / modify](#files-to-create--modify)
- [Task list](#task-list)
- [Questions for SA](#questions-for-sa)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Change History](#change-history)

---

## Item #1-display: collected hides an overpayment

**Live case:** booking 32f0d1b9 (אופיר עומר, חבילת טיפולים). Invoice 8091f284 is ₪46.66 and was charged ₪93.32 (transaction d0fb2245). Invoice 7756003b is ₪46.66, charged ₪46.66 (bf67788b). Stripe took ₪139.98. Every screen says נגבה ₪93.32. The cause of the double charge is Fix A #1; this item only makes it visible.

### Root cause

- `lib/payments/moneyItems.ts:657-661` (`buildEntries`, invoice branch): an invoice entry's `amount` is `invoice.amount`. What its payments actually took is never summed.
- `moneyItems.ts:1505-1506` (`itemFlow`) and `1561-1563` (`totalMoney`): collected is `entry.amount - entry.refunded`, so it can never exceed the bill. The extra ₪46.66 appears nowhere.
- `moneyItems.ts:470` (`entryStatus`): `refunded >= amount` compares a refund with the BILL. Refund the duplicate ₪46.66 and the entry reads "Refunded in full, you kept 0", while the DB trigger (`20260828d_invoice_refund_state.sql:70-91`) compares with what was PAID and says `partially_refunded` (D-10).
- CRM session list (the "נגבה" under a plan booking): `components/payments/PaymentPlanTotals.tsx:101` `planTotals` sums the `amount` of `paid` stages. It never sees payments. Fed from `BookingsTab.tsx:6118` and `:6796`.

Comment checked first: `moneyItems.ts:650-652` says "Adding the transactions' figures here would double-count an invoice settled by two of them". That note is about the REFUNDED figure, which stays read from the invoice. The new figure is a separate "charged" sum; an invoice settled by two payments that add up to its amount gives overpaid 0, so the note's case is unchanged.

### Failing tests (written first)

`lib/payments/__tests__/collectedIsWhatTheProcessorTook.test.ts` (pure, no mocks):
1. One ₪46.66 invoice with one `succeeded` ₪93.32 transaction. Expect `itemFlow(item).collected` = 93.32 and `entry.overpaid` = 46.66. Today: 46.66, so it fails.
2. The 32f0d1b9 shape: two ₪46.66 invoices on one plan booking, payments ₪93.32 and ₪46.66. Expect `itemFlow` collected 139.98, `totalMoney(...).byCurrency.ILS.collected` 139.98, `overpaidByCurrency(item)` = `[{ ILS, 46.66 }]`. Today: 93.32.
3. Same as 1 with `refunded_amount` 46.66 on the invoice. Expect entry status `partially_refunded` and collected 46.66. Today: `refunded`, collected 0.
4. Guards that must already pass and keep passing: two payments of ₪23.33 on a ₪46.66 invoice → overpaid 0; a `failed` or `pending` payment never counts; a payment in another currency never counts as overpayment.
5. `buildMoneyStory` on case 2: `status.facts` holds the phrase `money.story.f_overpaid` with the ILS amount. Today: absent.

`components/payments/__tests__/planTotalsShowsOverpaid.test.ts`:
- `overpaidOnInvoices(invoices, payments)` (pure, new, in `lib/payments/overpaid.ts`) on the 32f0d1b9 rows returns 46.66. Fails today (module missing).
- Source guard: both `PaymentPlanTotals` call sites in `BookingsTab.tsx` pass `overpaid=`. Fails today.

### Fix

One rule, one place, reused:

1. **`lib/payments/overpaid.ts` (new, pure):** `chargedOnInvoice(invoiceAmount, currency, payments)` = sum of `amount` over payments with status `succeeded` or `refunded` (the trigger's own set) in the invoice's currency; `overpaid = max(0, charged - invoiceAmount)`, rounded to the cent. Plus `overpaidOnInvoices(invoices, payments)` for the session list.
2. **`moneyItems.ts` `buildEntries`:** set an optional `overpaid?: number` on invoice entries (loose payments have none: their amount IS the charge). `entryStatus` compares the refund with `max(amount, charged)`, matching the trigger.
3. **`itemFlow` and `totalMoney`:** collected becomes `entry.amount + (entry.overpaid ?? 0) - entry.refunded`. `outstanding`, `overdue`, `cancelled`, `item.amount` and order value are NOT changed: the bill stays the bill, collected becomes what Stripe took.
4. **`overpaidByCurrency(item)`** exported from `moneyItems.ts`: `[{ currency, amount }]`, never summed across currencies.
5. **Showing it:**
   - Money page open card: `moneyStory.ts` adds a status fact `f_overpaid`: "The client paid {amount} more than was billed." (one per currency), for every story kind.
   - Order drawer (`MoneyOrderDrawer.tsx` ~766): the same sentence under the figures, since Collected will now read above the order value.
   - CRM Payments section row (`PaymentsSection.tsx`): the same sentence on the row.
   - CRM session list: `CRMContactDrawerV2.tsx` (both builders, ~4160 and ~5019) computes `overpaidOnInvoices(money.invoices, money.payments)` onto the session plan; `BookingsTab.tsx` passes it to `PaymentPlanTotals` as an optional `overpaid` prop, which prints the note. `planTotals` itself is not changed.
   - New keys in en, he, es; no em dash.

### Risks

- Every `itemFlow` reader now sees a larger collected on an overpaid invoice: strip, closed row, card, drawer, CRM tiles, CSV via `itemFlow`. That is the intent; on every other invoice the figure is identical because `overpaid` is 0. Existing `moneyItems.test.ts` and `moneyStory.test.ts` must stay green unchanged.
- Collected can now exceed the order value on the card (93.32 order, 139.98 collected). The note explains it. `classify` only tests `> 0`, so the kind does not change.
- **Session list precondition (verify in Phase 2, read-only):** `money.payments` is joined by `payment_transactions.booking_id` (`SchedulingRepository.ts:2687`, `:2906`). If the 32f0d1b9 charges carry no `booking_id`, the session list cannot see them and that half needs SA's call (see Questions). The engine half does not depend on it.
- A separate bill beside a plan (owner's booking 6caf0b33) is NOT an overpayment: each invoice is compared with its own payments only, never the booking with the plan.

### Rollback

Revert `overpaid.ts`, the `moneyItems.ts` / `moneyStory.ts` hunks, the UI notes and the keys. No data written.

---

## Item #8: tiles add ₪ and $ into one figure

### Root cause

- `components/business-os/money/MoneyFlowPage.tsx:645-646`: `asMoney` formats a FLAT field (`shown.collected`, `.outstanding`, … built by `totalMoney` across currencies) with `primary`, the first currency key. Used at 909, 921, 952, 966, 976, 984, 997, 1005, 1014, 1022, 1035, 1043, 1052, 1061, 1125, 1138, 1158; `everything` at 697 is the same flat sum. `money(pick)` at 634-640 already does it right from `shown.byCurrency` and is used only at 1180 and 1189.
- `components/crm/contact-drawer/PaymentsSection.tsx`: `totals = totalMoney(moneyItems)` (327) is printed flat with `moneyItems[0].currency` at 1075, 1079, 1160-1161 (whole sentence: 1193, 1215, 1224, 1229, 1236, 1243), 1301-1306 and 1364 (tiles), 1429 (cancelled). `groupTotal` (1491-1497) adds `itemFlow` across rows of any currency, printed with `rows[0].currency` at 1562, 1578, 1582.

### Failing tests (written first)

`lib/payments/__tests__/figuresByCurrency.test.ts` (pure):
- `figuresByCurrency({ ILS: {collected: 5000,…}, USD: {collected: 100,…} }, c => c.collected)` → `[{ILS, 5000}, {USD, 100}]`; one currency → one figure; zero in one currency is dropped when another has money; all zero → one zero figure in the first currency. Fails today (module missing).
- `groupTotalsByCurrency(items, pick)` → per-currency sums over rows. Fails today.

`components/business-os/money/__tests__/noFigureAddsCurrencies.guard.test.ts` (source guard, the real repro):
- `MoneyFlowPage.tsx` contains no `asMoney(` and no flat `shown?.collected` / `everything` printed as money. Fails today.
- `PaymentsSection.tsx` has no `formatCurrency(…, moneyItems[0].currency)` and no `formatCurrency(groupTotal, rows[0].currency)`. Fails today.

### Fix

1. **`lib/payments/figuresByCurrency.ts` (new, pure):** `figuresByCurrency(byCurrency, pick)` and `groupTotalsByCurrency(items, pick)` (per currency slice, reusing `itemFlow` on each currency's entries and periods, so a mixed order also splits).
2. **Money page:** every `asMoney(x)` becomes the existing `money(c => …)` (one figure per currency, joined `  ·  `). `everything` becomes per currency. The bar is proportional, so it cannot mix currencies: with one currency the bar block renders exactly as today; with two or more, the same block is drawn once per currency, each from its own figures. `asMoney`, `primary` and the flat locals are removed only where nothing else reads them (pickState / `overdue > 0` tests keep using a currency-free "any currency has it" check).
3. **CRM Payments section:** the badge, the sentence, the four tiles and the cancelled tile read `totals.byCurrency`; a tile with two currencies stacks two lines. Group totals use `groupTotalsByCurrency`. Row amounts keep `item.currency` (one row is one order; 0 live orders mix currencies).
4. **Single-currency accounts look exactly as today:** one currency in → one string identical to `formatCurrency(value, code)`, the same as `asMoney` printed. Empty account stays `formatCurrency(0, 'ILS')` as both helpers do now.

### Risks

- Two-currency accounts get a longer headline and a second bar. Only 1 test account has two currencies today.
- `MoneyFlowPage.tsx` is large and already edited in the tree: edits are per call site, no restructuring of the single-currency DOM.
- The order drawer's own figures (D-3) and the dashboard weekly verdict (D-13) also mix currencies; they are not in this batch's list. Flagged for SA.

### Rollback

Revert the two components and delete `figuresByCurrency.ts`. Display only.

---

## Item #9: chat counts a plan's first payment twice

### Root cause

- `lib/repositories/PaymentPlanRepository.ts:1185-1191` (`stampFirstPeriodInvoice`, called from `BookingLifecycleService.ts:2072`) writes `invoice_id` and leaves the period `pending`. Every other billing writer also sets `status: 'billed'`: `PaymentStageBillingService.ts:205`, `ProposalAcceptanceService.ts:356`, `linkPeriodToExistingBill` (`PaymentPlanRepository.ts:1440`).
- `lib/business-os/catalog/catalog.ts:2215`: installments `unpaid` = `['pending', 'overdue']`, and `owes_money` (373-376) expands installments with no invoice test. So "how much does X owe" counts the open invoice AND its still-`pending` period.
- It gets worse overnight: `PaymentReminderService.ts:2104-2108` moves a `pending` period WITH an invoice to `overdue`, which is also `unpaid`.
- The installments `meaning` (2096-2101) and `invoices.meaning` (710-714) tell the planner plan periods "are never invoiced", which is false for this path.

### Readers of a `pending` period with an invoice (checked; all still work with `billed`)

| Reader | Filter | With `billed` |
|---|---|---|
| `billDueDatedStages` / reminder billing scan (`PaymentReminderService.ts:2688`) | `invoice_id IS NULL` | Never selected it anyway |
| Overdue sweep (`PaymentReminderService.ts:2003`, `2104-2108`) | `pending` + invoice → `overdue` | Stops marking it; the INVOICE is chased as overdue, as for every other billed period |
| `move_plan_stage_with_invoice` trigger (`20260916`) | `status <> 'paid'` | Still moves it to `paid` when the invoice is paid |
| `cancelPlan.ts:306`, `invoiceLifecycle.ts:156`, `closeOpenStages` (1143) | not `paid`/`cancelled` | Still cancelled |
| Money page (`moneyItems.ts:1236` `billedAsAnEntry`) | `invoiceId` | Unchanged |
| `PaymentPlanRepository.ts:775, 804, 829, 1288, 1399, 1571`, `PaymentRetryService.ts:808` | `pending` | A billed period leaves these lists, as billed periods from the other writers already do. Phase 2 re-reads each caller to confirm none needs the first period specifically |
| `raisePlanSubscription.ts:104` | no status filter | Unchanged. **Coordinate with Fix A #2**, which changes `adoptPeriodsIntoSubscription` "billed or not" |
| `MoneyRow.tsx:332`, `hasStoppableWork` | `billed` is a known state | Unchanged |

### Failing tests (written first)

- `lib/repositories/__tests__/PaymentPlanRepository.bookingWrites.test.ts` (existing harness): add "stamping period 1 marks it billed": payload has `status: 'billed'` and the filters include `['status', 'pending']`. Today the payload is `{ invoice_id, updated_at }`, so it fails.
- `lib/business-os/catalog/__tests__/owedPeriodsAreUnbilled.test.ts`: `CATALOG.entities.contacts.derived.owes_money` installments branch carries `{ field: 'invoice_id', op: 'is_null' }`. Fails today.

### Fix

1. `stampFirstPeriodInvoice`: update `{ invoice_id, status: 'billed', updated_at }`, add `.eq('status', 'pending')` so a period already paid or cancelled is never knocked back. The period was written `pending` lines earlier (`createInstallmentsForBooking`, 541), so the filter matches in the normal path; the existing error log at `BookingLifecycleService.ts:2079` stays.
2. Backstop in the catalog: `owes_money` installments branch adds `invoice_id is_null`. Correct the false sentence in both `meaning`s to "an unpaid period with an invoice of its own is counted through that invoice". Add `billed` to installments `enumValues` / `enumLabels` (en "invoiced", he "נשלחה חשבונית", es "facturada"): live rows already hold it, and without it the planner cannot name it.
3. `semanticTerms.unpaid` stays `['pending','overdue']`: with the writer fixed and the data repaired, no unpaid period carries an invoice. (A term cannot carry an `invoice_id` condition without a new catalog feature; see Questions.)
4. `catalog.generated.ts`: no regeneration. It is the physical column list from the live DB (header: "re-run after every migration"); this fix adds no column and no migration.
5. **Data repair:** `supabase/SQL Scripts/2026-12-11_money_fix_c_first_period_billed.sql`, for the owner to paste:
   - Step 1, read-only SELECT listing the rows: installments with `status IN ('pending','overdue')` and `invoice_id` set, joined to `payment_invoices` on `id` AND `user_id`, invoice `status IN ('sent','overdue')`. Owner keeps the output (it is the rollback record).
   - Step 2, in one transaction: the same predicate in an `UPDATE … SET status = 'billed', updated_at = now()`, `GET DIAGNOSTICS n = ROW_COUNT`, `RAISE EXCEPTION` unless `n = 4`.
   - A commented rollback block that sets each listed id back to its recorded status.

### Risks

- Changes the planner's prompt (catalog text and enum), so the plan cache is invalidated and the next eval run is cold. No eval run in Phase 1; Phase 2 runs the golden set filtered to owed questions with `--no-cache` only if SA asks.
- Interaction with Fix A #2 on card plans whose period 1 is late (2cbeebf7, 30ed740a are in the repair set if their invoices are open): A must not rely on period 1 being `pending`. Needs SA to sequence A before the repair.
- The ROW_COUNT of 4 comes from the audit; if Fix A or new bookings change it before the owner runs the script, the guard refuses and the owner re-checks the SELECT.

### Rollback

Revert the repository and catalog hunks. Data: the commented rollback block in the SQL file, using the SELECT output.

---

## Item #10: chat calls half-paid plan bookings "paid"

### Root cause

- `lib/business-os/catalog/catalog.ts:2401`: bookings `displayFields` includes `payment_status`, labelled `paid → שולם` (2541-2552).
- `scheduling_bookings.payment_status` turns `paid` at the first instalment (`bookingPaymentState.ts` reports "money arrived", not "nothing owed"). 18 live bookings are half paid and read "שולם".
- Nothing tells the planner this, so "which bookings aren't paid" plans `payment_status neq paid` and drops those 18.

### Failing test (written first)

`lib/business-os/catalog/__tests__/bookingPaymentStatusIsNotADebt.test.ts`:
- `CATALOG.entities.bookings.displayFields` does not contain `payment_status`. Fails today.
- `CATALOG.entities.bookings.meaning` names `payment_status` and routes "still owed" to invoices and installments (`owes_money`). Fails today.

### Fix

1. Remove `payment_status` from bookings `displayFields`. It stays a readable, filterable field (refund questions use it).
2. Extend bookings `meaning`: "payment_status says whether ANY money arrived; it turns paid at the first instalment, so it is never a debt signal. For what a booking or client still owes, use unpaid invoices and installments (contacts.owes_money)."
3. Field `payment_status` labels: en "payment received", he "התקבל תשלום", es "pago recibido" for `paid` in `enumLabels`, so a selected value no longer reads as "fully paid". (SA: optional; see Questions.)

### Risks

- Prompt change: plan cache invalidated; golden set not run in Phase 1. Owed and bookings scenarios should be checked with `--no-cache` before ship.
- A listed booking no longer shows any payment word. That is the honest state until a money-derived label exists (bigger change, not proposed here).

### Rollback

Revert the catalog hunk.

---

## Item #12: CSV prints the cancelled duplicate bill

### Root cause

- `lib/payments/moneyCsv.ts:74`: Amount is `item.amount`, which adds every entry, including a cancelled separate bill beside a plan. On the 5 bookings with a cancelled duplicate ₪400 bill it prints 1,200 for an 800 order. `moneyCsv.ts:65` Never collected is `itemFlow(item).cancelled`, which also counts that duplicate (400).
- The open card and closed row already use `orderValueOf` (`moneyStory.ts:571`, owner 2026-12-11, booking 6caf0b33) and drop a cancelled stray from the bar (`moneyStory.ts:885-888`). The CSV is the surface that disagrees.
- `app/api/payments/money/route.ts:885` (amount search) and `:949` (amount sort) use the same `item.amount` (D-19). Line 870 (`String(item.amount)` in the text haystack) stays so a face value still finds its row.

Comment checked first: `moneyCsv.ts:50-60` says Amount is the face value "including stages that were later voided", with Never collected naming the voided part. `orderValueOf` keeps voided plan STAGES in the value; it removes only bills no instalment explains, which is the owner's own 6caf0b33 rule. So the deliberate behaviour is kept. SA to confirm.

### Failing test (written first)

`lib/payments/__tests__/moneyCsvOrderValue.test.ts` (pure, `buildMoneyCsvRows`):
- Plan order of 2 × ₪400 periods, each billed by a paid invoice, plus a cancelled ₪400 invoice on the booking linked to no period. Expect Amount `800.00` and Never collected blank. Today `1200.00` and `400.00`, so it fails.
- Plan stopped after stage 1 (stage 2 voided): Amount still the whole agreement and Never collected names stage 2 (must already pass; pins the deliberate rule).
- One order holding ₪500 and $100: two lines, one per currency. Today one line `600 … ILS`.

### Fix

1. `moneyStory.ts`: export `csvFiguresByCurrency(item)` → `[{ currency, orderValue, refunded, neverCollected }]`, built on `currencySlices`, `orderValuesByCurrency` and the same `cancelledStrayIn` rule `rowSummary` uses, so the CSV cannot drift from the card.
2. `moneyCsv.ts`: one line per currency from that helper. Single-currency orders: one line, as today.
3. `route.ts:885` and `:949`: compare and sort on `orderValueOf(item)`.

### Risks

- The Money page strip's Cancelled figure still counts the cancelled duplicate (it is `totalMoney`, shared with the stats route via `cancelledMoneyOf`). Fixing it needs a "superseded" link that does not exist (D-4). Not in this batch; flagged.
- `route.ts` importing `moneyStory.ts` on the server: the module is pure, but Phase 2 confirms it pulls in nothing client-only.

### Rollback

Revert `moneyCsv.ts`, the `moneyStory.ts` export and the two route lines.

---

## Files to create / modify

| File | Action | Item | Reason |
|---|---|---|---|
| `lib/payments/overpaid.ts` | create | #1 | One rule for "charged vs billed" |
| `lib/payments/moneyItems.ts` | modify | #1 | `overpaid` on entries, collected, refund status, `overpaidByCurrency` |
| `lib/payments/moneyStory.ts` | modify | #1, #12 | `f_overpaid` fact; `csvFiguresByCurrency` |
| `components/business-os/money/MoneyOrderDrawer.tsx` | modify | #1 | Overpaid note |
| `components/crm/contact-drawer/PaymentsSection.tsx` | modify | #1, #8 | Overpaid note; per-currency figures |
| `components/crm/contact-drawer/CRMContactDrawerV2.tsx` | modify | #1 | Session plan carries `overpaid` |
| `components/crm/contact-drawer/types.ts` | modify | #1 | Optional `overpaid` on the session plan |
| `components/crm/contact-drawer/BookingsTab.tsx` | modify | #1 | Pass `overpaid` to `PaymentPlanTotals` (2 sites) |
| `components/payments/PaymentPlanTotals.tsx` | modify | #1 | Optional `overpaid` prop and note |
| `lib/payments/figuresByCurrency.ts` | create | #8 | Per-currency figures and group totals |
| `components/business-os/money/MoneyFlowPage.tsx` | modify | #8 | No flat cross-currency figure |
| `lib/repositories/PaymentPlanRepository.ts` | modify | #9 | Stamp sets `billed` |
| `lib/business-os/catalog/catalog.ts` | modify | #9, #10 | Owed backstop, `billed` enum, meanings, bookings displayFields |
| `supabase/SQL Scripts/2026-12-11_money_fix_c_first_period_billed.sql` | create | #9 | Guarded repair of the 4 live rows (owner runs it) |
| `lib/payments/moneyCsv.ts` | modify | #12 | Order value per currency |
| `app/api/payments/money/route.ts` | modify | #12 | Amount search and sort on order value |
| `lib/business-os/translations/{en,he,es}.ts` | modify | #1, #9, #10 | New keys and labels |
| Tests listed under each item | create / modify | all | Written first, must fail on today's code |

## Task list

Reworked to SA's scope cut (see SA Workplan Review).

- [x] 1. SA review of this workplan: approved with scope cut
- [x] 2. #1: `anOverpaymentIsShown.test.ts` written and run alone; failed on today's code (recorded below)
- [x] 3. #1: session-list half (`PaymentPlanTotals`, `CRMContactDrawerV2`, `BookingsTab`, `types.ts`): CUT by SA; not touched
- [x] 4. #1: fix (`overpaid.ts`, `moneyItems.ts`, `moneyStory.ts` fact, `MoneyOrderDrawer.tsx` note, en/he/es key); test passes; neighbours green
- [x] 5. #8: `figuresByCurrency.test.ts` and `noFigureAddsCurrencies.guard.test.ts` failed on today's code; fix (`figuresByCurrency.ts`, `MoneyFlowPage.tsx`, `PaymentsSection.tsx`); pass; neighbours green
- [x] 6a. #9 writer: repository test failed on today's code; fix; pass; reminder-cron pin added; neighbours green; repair SQL written
- [x] 6b. #9 catalog: tried, then REVERTED (see Deferred items). Catalog is baseline for Fix C's parts; `owedPeriodsAreUnbilled.test.ts` keeps only the baseline facts #9 relies on
- [ ] 7. #10: DEFERRED to after launch (see Deferred items); test removed, its expectation recorded there
- [x] 8. #12: `moneyCsvLeavesOutCancelledSeparateBills.test.ts` failed on today's code; fix (`moneyStory.ts` shared rule, `moneyCsv.ts`); pass; neighbours green. Route search and sort: deferred by SA
- [x] 9. New copy: `money.story.f_overpaid` in en, he, es; no em dash
- [x] 10. `npx jest --clearCache` run. No typecheck run (not asked)

### Recorded test failures (Phase 2)

All run alone (`npx jest <file>`) on today's code, before the fix.

| Item | Test | Failure on today's code | After fix |
|---|---|---|---|
| #1 | `lib/payments/__tests__/anOverpaymentIsShown.test.ts` | `entry.overpaid` undefined ("received value must be a number"); refunding the ₪46.66 excess: `Expected "partially_refunded", Received "refunded"`; refund beyond the excess: collected `Expected 46.66, Received 0`; closed row after refund: collected `Expected 93.32, Received 46.66`. 7 failed / 3 passed | 10/10 pass |
| #8 | `lib/payments/__tests__/figuresByCurrency.test.ts` | Module `figuresByCurrency` does not exist | 5/5 pass |
| #8 | `components/business-os/money/__tests__/noFigureAddsCurrencies.guard.test.ts` | `Expected pattern: not /\basMoney\(/`; no `currencyCount(...) <= 1` bar guard; `formatCurrency(..., moneyItems[0].currency)` present; no `totals.byCurrency`. 4/4 failed | 4/4 pass |
| #9 | `lib/repositories/__tests__/PaymentPlanRepository.bookingWrites.test.ts` (new case + updated "touches" case) | Payload `{ invoice_id, updated_at }`: no `status: 'billed'`, no `status = pending` filter. 2 failed | 10/10 pass |
| #9 | `lib/services/__tests__/PaymentReminderService.aBilledFirstPeriodIsChasedThroughItsInvoice.test.ts` | A pin, not a repro (the cron is unchanged; see its header). Contrast case shows today's double chase | 4/4 pass |
| #9 | `lib/business-os/catalog/__tests__/owedPeriodsAreUnbilled.test.ts` | `owes_money` installments route has no `invoice_id is_null`; `enumValues` lacks `billed`; both meanings say "nothing is invoiced" / "never invoiced" | Catalog edits reverted; file now pins only the baseline route (single `unpaid` term) and `unpaid` = pending + overdue. 2/2 pass |
| #10 | `lib/business-os/catalog/__tests__/bookingPaymentStatusIsNotADebt.test.ts` | `displayFields` contains `payment_status`; `paid` labelled "paid"; meaning does not mention `payment_status` | Deferred; test removed (see Deferred items) |
| #12 | `lib/payments/__tests__/moneyCsvLeavesOutCancelledSeparateBills.test.ts` | Amount `Expected "800.00", Received "1200.00"`; ₪500 + $100 order: one line `600.00 ILS` instead of two. 2 failed / 3 passed | 5/5 pass |

### Neighbouring tests

| Item | Run | Result |
|---|---|---|
| #1, #8 | `lib/payments/__tests__/moneyItems`, `moneyStory`, `components/business-os/money/__tests__`, `components/crm/contact-drawer/__tests__`, `components/business-os/__tests__/lazyDialogs.guard` | Green, except `theCardTellsTheStory.guard` (see below). Two CRM guards pinned the old single-currency source text and were updated to the per-currency text with their intent kept: `theListsAddUpToTheTiles.guard` (3 assertions), `paymentsSummaryShowsEveryBucket.guard` (1) |
| #9 | `lib/repositories/__tests__/PaymentPlanRepository*`, `lib/services/__tests__/BookingLifecycleService*`, `PaymentReminderService*`, `lib/payments/__tests__/planSurfaces.guard` | 19 suites, 256 tests green |
| #9 catalog, #10 | `lib/business-os/catalog/__tests__`, `lib/business-os/bizql` (whole folder) | 12 catalog suites green (34 live-DB tests skip without credentials); bizql 70 suites, 1,051 tests green |
| #12 | money files in `lib/payments/__tests__`, `components/payments/__tests__`, `app/api/payments/money/__tests__` | Green after one pinned-text update in `exportMatchesTheScreen.guard` (amount still gross, refund still in its own column, now per currency) |

**Found later by QA, stale text pin:** `lib/payments/__tests__/receivedMeansReceived.guard.test.ts` lines 66, 105, 121. Not a regression. What it protects still holds: Collected is net of refunds (now `collectedOf`, equal to `amount - refunded` whenever nothing was overpaid, never gross); the net figure is labelled "kept"; "received" in the sentence is the gross, now printed per currency. The pinned text was updated with the reason in the test. Missed at first because only the money-named files of that folder were run; the whole folder now runs green (84 suites, 1,445 tests).

**Full-folder runs** of `lib/repositories`, `lib/services`, `components/crm/contact-drawer`, `components/business-os/money`, `components/payments`, `app/api/payments`: green except 3 caller allow-list guards that flag other work's files (`RefundOutcomeReadRepository.ts`, `app/api/admin/issue-reports/[reference]/route.ts`, `lib/admin/issueReports/issueReportAdminRoute.ts`), none touched by Fix C.

**Was red, fixed by the coordinator (their change, not Fix C):** `components/business-os/money/__tests__/theCardTellsTheStory.guard.test.ts` › "the closed row draws the drawer's bar and words" fails on the order of strings in `MoneyOrderStory.tsx`, an untracked file from parallel work that Fix C does not touch.

### Deferred items (owner decision 2026-12-13)

**Why:** the catalog edits change what the chat planner reads. The first after-run of the chat golden set showed `owed-total-exact-set-he` failing 3/3 (the invoices total dropped the `unpaid` term), and the narrowed retry could not be measured: the eval ran out of OpenAI credits (429). The owner's rule is that no untested chat change ships, so the catalog was returned to baseline (catalogVersion ddc74a829876574c) for every Fix C part. Only another team's `client_message` hunks remain in `git diff lib/business-os/catalog/catalog.ts`.

| Item | What was reverted | What still protects / still wrong at launch | To pick up after launch |
|---|---|---|---|
| #9 catalog part | `billed` enum value + labels; `invoice_id is_null` on the `owes_money` installments route; rewording of the `invoices` / `installments` meanings | Protected without the catalog: the stamp now writes `billed` (outside `unpaid` = pending + overdue), and the repair script relabels the 4 live rows. Pinned by `owedPeriodsAreUnbilled.test.ts` and `PaymentPlanRepository.bookingWrites.test.ts`. Still untrue in the prompt: both meanings say plan periods are never invoiced | Add `billed` to `enumValues`/`enumLabels` (live rows hold it); correct the meanings without the phrase "no invoice" (it pulled the planner toward a null test on invoice status); never add a predicate beside the term on a route (the repair round quotes `where` verbatim). Measure with `npm run eval:chat -- --no-cache --runs=3 --filter=owed` before and after |
| #10 | `payment_status` dropped from bookings `displayFields`; `paid` relabelled "payment received" / "התקבל תשלום" / "pago recibido"; bookings meaning sentence ("payment_status ... is not a debt signal ... use unpaid invoices and installments (contacts.owes_money)") | Still wrong at launch: the chat lists half-paid plan bookings (18 live) as "paid / שולם", and "which bookings aren't paid" can filter on `payment_status` and leave them out | Re-apply the three changes. Failing expectation of the removed `bookingPaymentStatusIsNotADebt.test.ts`: `bookings.displayFields` must not contain `payment_status`; `payment_status.enumLabels.paid` must equal `{ en: 'payment received', he: 'התקבל תשלום', es: 'pago recibido' }`; `bookings.meaning` must match `/payment_status/`, `/not a debt signal/i` and `/owes_money/`. Measure owed and bookings scenarios with `--no-cache` before and after |

### Phase 2 notes

- #1 follows SA exactly: Collected is unchanged before any refund; `collected = amount - max(0, refunded - overpaid)`; the note shows `max(0, overpaid - refunded)` and goes away once the excess is refunded; note on the open card (status fact) and the order drawer only.
- #8: with one currency every figure is the identical string (pinned against the old formatter, empty account included). With two or more the proportional bar is not drawn; the key row shows one figure per currency. The "is anything late / owed" checks stay on the flat sums, which are above zero exactly when some currency is. QA: check the 52px hero wraps on the two-currency test account.
- #9 readers added per SA: the reminder cron's instalment pass no longer selects period 1 (chased through its invoice only); `CashRevenueAtRiskDetector` drops period 1 from its at-risk figure, fixing a double count; the client portal chip shows period 1 as "billed" like every other billed period.
- #9 repair: `supabase/SQL Scripts/20261213_first_plan_period_billed.sql`. Header says to run only after Fix A and Fix C deploy; Step 1 read-only SELECT (paste output here before Step 2); Step 2 refuses unless exactly 4 rows change; commented rollback. Not run by Dev.
- **Follow-up (SA final review #4):** sort order, left for after launch, as SA asked.
- **Ship coupling (RM):** `moneyCsv.ts` now imports `lib/payments/moneyStory.ts`, which is untracked. They must ship together, or `moneyStory.ts` must merge first.
- `console.*`: 0 in every file touched.

## Questions for SA

1. **#1 collected semantics.** Collected becomes "what the processor took, net of refunds", so it can exceed the bill. OK to change it in `itemFlow`/`totalMoney` (every reader), rather than a separate field only the notes read?
2. **#1 session list.** If the charges are not joined to the booking (`booking_id` null), do we (a) skip the session-list note and rely on the Payments section, or (b) widen the session query to payments by invoice? (b) touches `SchedulingRepository.ts`.
3. **#8 bar.** Two currencies: one bar per currency (proposed), or no bar with per-currency figures only?
4. **#9 order with Fix A #2.** Run A's card-plan change before the repair script? Should a backstop in the term itself (an `invoice_id is_null` condition attached to `unpaid`) be built, given it is a new catalog feature?
5. **#10.** Also relabel `payment_status.paid` as "payment received", or only drop it from the listing?
6. **#12.** Confirm `orderValueOf` honours the deliberate "face value" rule in `moneyCsv.ts:50-60`. The strip's Cancelled figure still counts the duplicate; leave it for the D-4 work?
7. Out of this batch but the same class: order drawer figures (D-3), dashboard weekly verdict (D-13). Separate ticket?

## SA Review Notes

### SA Workplan Review

**Reviewed by SA — 2026-12-11**
**Status:** ✅ APPROVED WITH SCOPE CUT (Phase 2 may start on the cut scope below; no other change needed first)

Checked against the code: `moneyItems.ts` (`entryStatus` 464-470, `buildEntries` 657-661, `itemFlow` 1492-1525, `totalMoney`), `moneyStory.ts` (`orderValueOf` 571, `figuresOf`, `rowSummary` 876-888), `MoneyOrderDrawer.tsx:598-613`, `MoneyRow.tsx:281-292`, `MoneyFlowPage.tsx:634-697`, `PaymentsSection.tsx:1491-1582`, `moneyCsv.ts:50-80`, `PaymentPlanRepository.ts:1178-1197`, `PaymentReminderService.ts:2003-2111, 2450-2520, 2740-2785`, `raisePlanSubscription.ts:105-150`, `catalog.ts` (bookings 2401, 2541-2552; installments 2205-2215; `owes_money` 365-378), `bizql/compiler.ts:1302-1325`, `CashRevenueAtRiskDetector.ts:36, 302-325`, `app/book/manage/[token]/page.tsx:790-815`, trigger `20260828d_invoice_refund_state.sql`.

#### Comments

1. **#1: do NOT widen `collected`. Narrow it.** Changing `itemFlow` / `totalMoney` collected to "what the processor took" moves every reader (strip, hero, closed row, card kind `classify`, `paid` filter in `route.ts:256`, drawer, CRM tiles, MoneyRow, CSV) a week before launch, and lets Collected exceed the order value on the card. Launch fix instead:
   - `overpaid.ts` as proposed (`charged` = sum of `amount` over `succeeded`/`refunded` transactions in the invoice's currency; this is the trigger's own set, and transactions carry `refunded_amount` on the same row, so nothing double counts).
   - Entry gets `overpaid` (raw excess) and the **collected formula becomes `amount - max(0, refunded - overpaid)`**: a refund eats the excess first. Before any refund this is exactly today's figure on every invoice, including 32f0d1b9 (Collected stays 93.32). After the owner refunds the ₪46.66 excess it stays 46.66 per invoice (today it would drop to 0, the D-10 bug). On every invoice with no excess (`overpaid = 0`) the formula is identical to today, so existing tests must pass unchanged.
   - `entryStatus`: compare the refund with `max(amount, charged)` as proposed. For any invoice where charged ≤ bill, the result is the same as today.
   - The note shows the **net excess, `max(0, overpaid - refunded)`**, not the raw one. Once the owner refunds the excess, the note must go away. The owner's rule is that something already fixed never alerts again. With the Dev's raw `overpaid` the note would keep showing after the refund. Add this as test case 3b.
   - Show the note on the open card (`moneyStory` fact) and the drawer only. CRM `PaymentsSection` row: optional, include only if it is one line from `overpaidByCurrency(item)`.
   - **Cut for launch:** the CRM session-list note (`PaymentPlanTotals`, `CRMContactDrawerV2` both builders, `BookingsTab` both call sites, `types.ts`, and the `SchedulingRepository` question). Four extra files in a shared tree, all for one figure that the Payments section on the same drawer already explains.
   - Known and accepted: Reports (`revenueMath.collectedNotDoubleCounted`) already counts transactions, so it says 139.98 while the Money page says 93.32 plus the note. Log this as a follow-up to make one "collected" definition after launch. Bars are flex-based (`MoneyFlowPage.tsx:2113-2156`, `MoneyRow.tsx:292`), so collected plus refunded going over the order value after a refund cannot overflow them. Add a `rowSummary` test for 32f0d1b9 after the refund anyway.
2. **#8: approved, with one cut.** Single-currency proof: `totalMoney` adds the flat field and the single bucket in the same order. So `money(c => c.x)` with one key prints exactly `formatCurrency(flat, code)`, and with no key it prints `formatCurrency(0,'ILS')`, the same as `asMoney` with `primary = 'ILS'`. Add a pure test pinning `money(pick)` === `asMoney(flat)` for a one-currency `MoneyTotals`, including the empty case. **Bar (Q3): with two or more currencies, hide the proportional bar and show per-currency figures only.** Do not draw one bar per currency for launch. That keeps the single-currency DOM untouched and avoids restructuring a large, already-edited file. Only one test account is affected. The `pickState` and `overdue > 0` tests should use an "any currency has it" check, as proposed. Watch the 52px hero: with two currencies it must wrap, not overflow (manual check by QA on the two-currency test account).
3. **#9 writer fix: approved. It is compatible with Fix A as Fix A is coded today.** Fix A reads period 1 status-agnostically except for `paid`: `raisePlanSubscription.ts:147` checks `first.status !== 'paid'`, and the cron at `PaymentReminderService.ts:2503` checks `first.status === 'paid'`. A `billed` period 1 with an open invoice therefore still makes the cron wait and still lets paying it raise the subscription. **Condition for Fix A (TL to pass on):** Fix A's tests must include a period-1 `billed` fixture next to the `pending` one. Any later edit to Fix A must keep testing "not paid", never `=== 'pending'`. No ordering constraint between the two code changes. **Run the repair SQL only after both are deployed**, so no new `pending`-with-invoice rows appear between the SELECT and the UPDATE.
4. **#9: missing reader, the reminder cron.** The instalment overdue pass (`PaymentReminderService.ts:2003-2008`, `.eq('status','pending')`) selects period 1 today because it is `pending` with an invoice. It writes an **instalment** overdue reminder and an `installment.overdue` event, and the invoice pass chases the same money through its invoice. The comment at 2771-2776 says reading such a row in both passes "would ask one client twice for one period". With `billed`, period 1 leaves the instalment pass and is chased only through its invoice. That is the intended behaviour, but it is a change to what clients receive. Add to the table, and add a test: `processOverdueItems` does not select a `billed` period 1, and its invoice still gets its overdue step. `planSurfaces.guard.test.ts` must stay green. Also record in the table:
   - `CashRevenueAtRiskDetector.ts:36,302-325` counts `pending`/`overdue` periods even when they have an invoice. Period 1 drops out of that figure, which fixes a double count that exists there today.
   - Client portal chip (`app/book/manage/[token]/page.tsx:809-815`): period 1 shows "billed" (neutral) instead of "to pay" or "overdue" (red). This matches every other billed period.
5. **#9 catalog: approved, with the limits stated honestly.** `owes_money` is an existence filter (`quantifier: 'any'`). The `invoice_id is_null` backstop fixes "who owes". It does not fix a planner `sum(amount)` over installments, so the writer fix plus the data repair are the actual fix for the amount. Adding `billed` to `enumValues`/`enumLabels` and correcting both `meaning` sentences is approved. **Q4 term backstop: no.** Do not build an `invoice_id` condition on semantic terms for launch; that is a new catalog feature (rule 7).
6. **#9 repair SQL: approved as described**, plus: `user_id` on the join (already planned); the SELECT output pasted into the workplan before Step 2; the predicate must not touch `paid`/`cancelled` periods (it does not); no booking or payment row is written. It does not touch cancelled bookings' payments: it only relabels the period, so the owner's cancellation rule holds. Owner pastes it; Dev never runs it.
7. **#10: approved, including the relabel (Q5: yes).** Removing `payment_status` from `displayFields` is safe for code paths. `compiler.ts:1324` always fetches displayFields, but every detector or gap that reads `payment_status` selects it explicitly (`CashBookingUnpaidDetector.ts:130`, `CashWorkUnbilledDetector.ts:140`, `CashCancelledUnrefundedDetector.ts:189`, `gaps/definitions.ts:1633,1685` via SQL). Phase 2: grep once more for any `entity: 'bookings'` catalog read that uses `row.payment_status` without selecting it. Relabel `paid` as "payment received" / "התקבל תשלום" / "pago recibido". This is cheap and removes the false "שולם" wherever it is still selected.
8. **#9 and #10, golden set.** Both change the planner prompt, so the plan cache is invalidated. Before ship (with the user's go-ahead, because it is a real LLM run): `npm run eval:chat -- --filter=owe --no-cache` and a bookings/paid filter, **both before the catalog edit and after it**, both `--no-cache`. A difference of 3 scenarios or fewer is noise. Any new failure on an owed scenario blocks the ship. Never write to the eval account (b509258d).
9. **#12: approved WITH A CHANGE. Do not use `orderValueOf` for the CSV.** `orderValueOf` drops **every** separate bill beside a plan, including paid and open ones (`moneyStory.ts:571-576`). The card can do that because its bar still shows an open stray. The CSV has no bar, so a paid add-on bill beside a plan would disappear from the file, and the bank would show money that no row accounts for. That breaks the deliberate rule in `moneyCsv.ts:50-60`: Amount plus Never collected must reconcile with the bank. **Narrowest fix, matching the owner's 2026-12-11 rule exactly where it was applied:** subtract only **cancelled** separate bills (the `cancelledStrayIn` rule `rowSummary` already uses, `moneyStory.ts:885-888`) from both Amount and Never collected. Export that one rule from `moneyStory.ts` and use it in both places, so the row and the CSV cannot drift. Result: 6caf0b33 prints 800 / blank (same as the card), voided plan stages still sit in Amount and Never collected (deliberate part kept), and a paid or open separate bill stays in Amount. One line per currency for a mixed order: approved (owner rule). Add the paid-stray control case to the test.
10. **#12 cut for launch:** `route.ts:885` (search) and `:949` (sort) on order value. These are low stakes and would add a `moneyStory` import to the API route. Defer to the D-4/D-19 follow-up. The strip's Cancelled figure (Q6): leave it for D-4.
11. **Ship coupling (RM).** `lib/payments/moneyStory.ts` is **untracked**, and #1 and #12 make tracked files (`moneyCsv.ts`, and through it the export) import from it. Fix C cannot ship without `moneyStory.ts` and the work that created it in the same PR, or a PR merged before it. RM must confirm before committing.
12. **Owner rules checked:** nothing here moves money, changes a charge, or touches a cancelled booking's payment. Every new figure stays within one currency (`overpaid` within the invoice's currency; CSV and tiles per currency). New copy: en/he/es, no em dash.
13. `console.*` in `BookingsTab.tsx` (1): moot after the cut in point 1, since the file is no longer touched.

#### Adjusted items (marked by SA)
- Task 2 to 4 (#1): formula `amount - max(0, refunded - overpaid)`; note on net excess; session-list half removed (files `PaymentPlanTotals.tsx`, `CRMContactDrawerV2.tsx`, `BookingsTab.tsx`, `types.ts` drop out of the file table); task 3 is no longer needed.
- Task 5 (#8): no bar when there are two or more currencies; add the single-currency identity test.
- Task 6 (#9): add the reminder-pass test, and add the detector and portal rows to the readers table.
- Task 8 (#12): cancelled separate bills only; route search and sort removed.

#### Answers to the Dev's questions
1. No. Keep `collected` as the bill net of refunds, with refunds eating the excess first. Add an `overpaid` figure that only the notes read (point 1).
2. Neither: the session-list note is cut for launch (point 1).
3. With two or more currencies, no bar; show per-currency figures only (point 2).
4. No ordering constraint between the two code changes, provided Fix A's tests add a `billed` period-1 fixture. Run the repair after both deploy. No new term feature (points 3 and 5).
5. Yes, relabel (point 7).
6. `orderValueOf` does not honour the deliberate rule for the CSV; use cancelled separate bills only (point 9). Leave the strip's Cancelled figure for D-4.
7. Yes, separate ticket, after launch. Check D-3 first: `orderValuesByCurrency` (`moneyStory.ts:713-728`) says the drawer's order value was already split per currency, so only the remaining drawer figures may need work.

### Approval
[x] Workplan approved with the scope cut above. Proceed to Phase 2 test-first.

### SA Code Review

**Code Review by SA — 2026-12-13**
**Status:** ✅ Code Approved (findings below are non-blocking; 1 is recommended before launch)

Scope: Fix C files only (`overpaid.ts`, `figuresByCurrency.ts`, the Fix C hunks of `moneyItems.ts`, `moneyStory.ts`, `moneyCsv.ts`, `MoneyFlowPage.tsx`, `MoneyOrderDrawer.tsx`, `PaymentsSection.tsx`, `PaymentPlanRepository.ts`, `catalog.ts`, translations, the repair SQL, the new tests and the four updated guards).

Verified against the scope cut:
- **#1.** `collectedOf` = `amount - max(0, refunded - overpaid)`: identical to `amount - refunded` whenever `overpaid` is absent, so Collected is unchanged before any refund and a refund eats the excess first. `entryStatus` compares against `max(amount, charged)`. `overpaidByCurrency` is net of refunds and per currency. Note on the open card (`withOverpaid` status fact) and the order drawer only; session-list files untouched. `charged` is read from transactions joined by `invoice_id` only, in the invoice's currency, statuses `succeeded`/`refunded`.
- **#8.** Every `asMoney` call site is now `money(pick)` through `formatByCurrency`; the flat sums remain only in `> 0` checks and band `flex` widths inside the bar, which renders only when `currencyCount <= 1`. Single-currency identity pinned in `figuresByCurrency.test.ts` (empty account included). CRM tiles, sentence, badge, cancelled tile and group totals are per currency. No new cross-currency sum found.
- **#9.** Stamp writes `status: 'billed'` with `.eq('status','pending')` and `user_id`. `owes_money` installments route carries `invoice_id is_null`; `unpaid` stays `['pending','overdue']`, so `billed` is not counted; `billed` added to enum with en/he/es labels; both meanings corrected. Reminder-cron effect pinned (not chased as an instalment, invoice still chased, not stamped overdue, plus the old-state contrast). Repair SQL: header says run only after A and C deploy, Step 1 read-only, Step 2 exact `ROW_COUNT = 4` inside one transaction, `user_id` on the join, no paid/cancelled period, no money row written, commented rollback.
- **#10.** `payment_status` out of bookings `displayFields`, still a readable field; `paid` relabelled "payment received" / "התקבל תשלום" / "pago recibido"; bookings `meaning` says it is not a debt signal and routes to `owes_money`. Re-grepped readers: detectors, gaps and the briefing select `payment_status` explicitly or via repositories, none rely on `displayFields`.
- **#12.** CSV uses `csvFiguresByCurrency`, which subtracts only `cancelledSeparateBillsIn` (the same function `rowSummary` now calls), not `orderValueOf`. `strayEntries` is empty without a plan, so a cancelled ordinary invoice keeps its face value. Paid stray, voided stage and single-currency-unchanged cases are tested. Route search/sort untouched, as deferred.
- **Guards.** `receivedMeansReceived` still pins net collected (via `collectedOf`, all three call sites) and the gross "received"; `theListsAddUpToTheTiles` still pins the shared function and the `{amount}` = header figure; `paymentsSummaryShowsEveryBucket` still pins the cancelled figure as formatted money; `exportMatchesTheScreen` still pins gross Amount with Refunded in its own column. Intent of each kept.
- **Runs.** 15 suites, 217 tests green (Fix C tests, the four guards, `moneyItems`, `moneyStory`, `planSurfaces.guard`). Scoped `tsc` completed (no OOM): only the known pre-existing `recordPlanPeriod.ts:257` among the touched files. `npx jest --clearCache` run.

### Code Review Comments
1. `lib/repositories/PaymentPlanRepository.ts:1198-1205` — when the `.eq('status','pending')` filter matches nothing (period 1 already claimed by `billDueDatedStages` in the race the caller's comment describes at `BookingLifecycleService.ts:2053-2059`, or already paid), the update is a silent no-op and the caller logs nothing, so a possible double invoice leaves no trace. Not a regression (before, it silently overwrote the other invoice id). Fix: add `.select('id')` and return an error (or log at error level) when zero rows changed, so the existing "may be billed twice" log fires. — Priority: Medium (recommended before launch)
2. `lib/payments/overpaid.ts:35` — currency compare is case-sensitive (`t.currency === currency`). Settlement writes uppercase, but other writers lowercase Stripe currencies; a lowercase transaction would hide the overpayment (fails closed, never shows a wrong figure). Fix: compare `toUpperCase()` on both sides. — Priority: Low
3. `supabase/SQL Scripts/20261213_first_plan_period_billed.sql` Step 1/Step 2 — header says "first plan payments" but the predicate has no `installment_number = 1`. The exact count guard makes this safe today. Fix: add `AND i.installment_number = 1` to both statements, or reword the header to "plan periods". — Priority: Low
4. `lib/payments/figuresByCurrency.ts:79-80` — `groupTotalsByCurrency` sorts currencies alphabetically, `formatByCurrency` keeps `byCurrency` insertion order, so on a two-currency client the group header and the tiles may list ₪ and $ in different orders. Cosmetic. — Priority: Low

### Optimisation Suggestions
- Ship coupling (RM): `moneyCsv.ts`, `MoneyFlowPage.tsx` and `MoneyOrderDrawer.tsx` import the untracked `lib/payments/moneyStory.ts`; it must ship in the same PR or merge first.
- Post-launch follow-up already logged: one "collected" definition shared with Reports (`revenueMath`), and the drawer/strip items D-3, D-4, D-13, D-19.

### Code Approved for QA: Yes

## QA Testing Report

_QA to populate._

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Phase 1 workplan for audit items #1-display, #8, #9, #10, #12 |
| 2026-12-11 | SA workplan review | Approved with scope cut: #1 narrowed (collected unchanged, note on net excess, session list cut), #8 no bar for 2+ currencies, #9 reminder-pass reader added, #12 cancelled separate bills only, route search/sort deferred |
| 2026-12-13 | SA code review | Approved for QA; 4 non-blocking findings (stamp no-op not logged, currency case, repair predicate wording, currency order) |
| 2026-12-13 | Catalog reverted to baseline | Owner: no untested chat change ships. #9 catalog part and #10 deferred (golden set regressed on owed-total-exact-set-he; retry unmeasurable, no OpenAI credits). #9 protected by the stamp fix and the repair script |
| 2026-12-13 | SA final-review fixes | Stamp returns an error when no period changed (`.select('id')`), so the "may be billed twice" log fires; currency compared case-insensitively in `overpaid.ts`; repair SQL limited to `installment_number = 1`. Tests failed first, then passed. Follow-up noted: #4 sort order |
| 2026-12-13 | Phase 2 complete | #9 catalog and #10 edited after the golden-set baseline; receivedMeansReceived.guard pins updated (stale text, not a regression) |
| 2026-12-13 | Phase 2 progress | #1, #8, #9 writer and repair SQL, #12 implemented test-first; #9 catalog and #10 tests written and failing, edits on hold for the golden-set baseline |

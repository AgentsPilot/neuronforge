# Money audit: display

> **Last Updated**: 2026-12-11

## Overview

Part 3 of 3 of the money audit. It covers every surface that shows money: the Money page (closed row, open card, drawer, summary strip, filters, CSV), the CRM contact drawer, the public invoice page, the client statement, the Needs-you cards, advisor money insights, reports, the dashboard and business chat (BizQL). The review is read-only and reads the working tree on `fix/chat-coverage-batch`, which is what will ship. No product code was edited and no build was run. Behaviour was checked with a scratch `tsx` probe that calls `buildMoneyItems`, `itemFlow`, `totalMoney`, `buildMoneyStory`, `rowSummary`, `orderValueOf` and `orderValuesByCurrency` on hand-built orders. The outputs are quoted below. Jest was not run.

**Verdict: TRUST WITH FIXES.** The core engine is sound. `itemFlow` and `totalMoney` do not count drafts or voids as owed, net out refunds, and do not count a billed plan period twice. The surfaces around the engine break three rules:

- Several headline figures add currencies together.
- The order value counts voided and draft bills at face value.
- The public invoice page tells a client a voided or refunded bill is still to pay, and shows "Payment received" from a URL parameter.

Business chat's "how much do they owe" counts the first billed plan period twice.

---

## Findings

| ID | Sev | File:line | Scenario → wrong outcome | Evidence | Recommended fix |
|---|---|---|---|---|---|
| D-1 | 🔴 | `components/business-os/money/MoneyFlowPage.tsx:645-651, 909, 921, 1014, 1022-1061, 1125, 1138, 1158` | Business with ₪5,000 and $100 collected → the Money page headline "Actually came in" reads **₪5,100**. The same goes for "Billed in total", the Collected, Outstanding, Overdue, Refunded and Cancelled tiles, the chasing card and "What will not arrive". | `asMoney` formats the **flat** `shown.collected/outstanding/...` (cross-currency sums from `totalMoney`, `moneyItems.ts:1528-1628`) in `primary` = the first key of `byCurrency`. Only lines 1180 and 1189 use the per-currency `money(c => …)`. The same code is on `main` (`asMoney(collected)` appears 4 times there). | Render every strip figure from `shown.byCurrency` the way `money()` at 634-640 already does. Stack one figure per currency and never print a flat field. |
| D-2 | 🔴 | `components/crm/contact-drawer/PaymentsSection.tsx:327, 1075, 1079, 1160-1161, 1193, 1301-1306, 1364, 1429, 1491-1497, 1562, 1578, 1582` | Client paid ₪500 and $100 → the CRM drawer says "received **₪600**". The badge, the answer sentence, the four tiles, the cancelled figure and each group total all add currencies. | `totals = totalMoney(moneyItems)` (flat fields), labelled with `moneyItems[0].currency` or `rows[0].currency`. `groupTotal` adds `itemFlow` across rows of any currency. | Use `totals.byCurrency`. Group totals per currency. |
| D-3 | 🔴 | `lib/payments/moneyItems.ts:914-920`; `components/business-os/money/MoneyFlowPage.tsx:1792`; `components/business-os/money/MoneyOrderDrawer.tsx:598, 766-797`; `lib/payments/moneyCsv.ts:74` | One order holding a ₪500 invoice and a $100 charge. Probe: `item.amount 600`. The **closed row** prints "₪600". The **drawer** headline correctly stacks ₪500 / $100, but its figures below say "Collected **₪600**". The **open card** says ILS 500 / USD 100. The CSV row says `600 … ILS`. The three surfaces disagree, and two of them add currencies. | `item.amount` adds entries of every currency. `currency: bookingEntries[0].currency`. `orderValueOf(item)` defaults `base = item.amount`. The drawer's `flow = itemFlow(item)` covers the whole order. The comment at `moneyStory.ts:737-738` says the closed row and the card "can never differ", but that only holds for a single currency. | Closed row: render `orderValuesByCurrency(item)` (stacked, as the drawer headline already does). Drawer figures: compute per `currencySlices`. CSV: one line per currency, or a blank amount with the split. |
| D-4 | 🔴 | `lib/payments/moneyItems.ts:914-918`; `lib/payments/moneyStory.ts:571-576, 739-744` | Bill voided and reissued, client paid the new one. Probe: `item.amount 1000`, `ORDER VALUE 1000`, `Collected 500`, `Outstanding 0`, row words "Collected 500 · Cancelled 500". The order was sold for 500. The strip's **Cancelled** gains 500 that was never lost, and so does the stats route's `lost_potential_amount`, because `cancelledMoneyOf` counts a booking-backed void. | `amount` adds **every** entry, cancelled included. `figuresOf` uses `item.amount` as ORDER VALUE on single-currency orders. `classify` (585-616) says a single void "does NOT make a paid order dead" but the value still counts it. | ORDER VALUE should count the live bills: leave out cancelled entries (and drafts, see D-9) unless the order itself is cancelled or draft. Better, source it from the plan, quote or service price. Treat "cancelled because replaced" as a non-loss in `cancelledMoneyOf` (needs a superseded link, which does not exist today). |
| D-5 | 🔴 | `app/invoice/[id]/page.tsx:194, 221-222, 403-425, 577-629`; `app/api/public/invoice/[id]/intent/route.ts:125-130, 205-219`; `lib/payments/raiseInvoiceForPayment.ts:88-100` | Client opens the link of a **voided** invoice (booking cancelled, or bill replaced) → page shows a "Pending" badge and payment options (bank details, card panel). Because the Stripe invoice is `void`, the intent route **raises it again** and the client can pay a cancelled bill. A **refunded** or **partly refunded** invoice also reads "Pending" with bank details: the client is shown money as owed after it was returned. | `isPaid` = `status === 'paid'` only. `isCancelled` reads the **query string** (a checkout that was cancelled), not the invoice. No branch exists for `cancelled`, `refunded`, `partially_refunded` or `draft`. Intent refuses `paid`, `paid_at` and `refund_status`, but not `status = 'cancelled'`. `raiseInvoiceForPayment` selects no status. | Page: branch on the invoice's own status (Cancelled / Refunded / Partly refunded / Draft → no payment block). Intent and `raiseInvoiceForPayment`: refuse `cancelled` and `draft`. Never re-raise a void Stripe invoice whose local row is cancelled. |
| D-6 | 🔴 | `app/invoice/[id]/page.tsx:194, 309-328, 622-624` | Anyone holding the link appends `?status=paid` or `?payment=success` → a green "Payment received" banner and a PAID badge appear on the business's own domain, and the payment block disappears. The genuine success redirect does the same before the webhook confirms, including for methods that are still `processing`. | `isPaid = invoice.status === 'paid' \|\| status === 'paid' \|\| paymentStatus === 'success'`. | Derive PAID from the stored invoice or settlement only. On `?payment=success` with an unsettled invoice, show "Payment submitted, confirming" and never "received". |
| D-7 | 🔴 | `lib/business-os/catalog/catalog.ts:366-376, 2213-2215`; `lib/repositories/PaymentPlanRepository.ts:1185-1191`; `lib/services/PaymentStageBillingService.ts:448-452` | Accepted quote with 3 × ₪1,000 stages, stage 1 invoiced and unpaid → chat "how much does Dana owe" totals unpaid invoices (₪1,000) **plus** installments `pending` (₪3,000) = **₪4,000**. The Money page and CRM drawer say **₪3,000**. | The installments route filters only `status in ('pending','overdue')`, with no `invoice_id is null`. Both billing writers stamp `invoice_id` and leave the period `pending`. The Money page avoids this with `billedAsAnEntry` (`moneyItems.ts:1236`). The DATA audit (check 1, check 5) found live periods still `pending` while their invoice is overdue. | Add `invoice_id is null` to the installments route of `owes_money` and to the `unpaid` money-total route (or a semantic term that encodes it). Better still, have the billing writers set `status = 'billed'`, as `linkPeriodToExistingBill` does (`PaymentPlanRepository.ts:1440`). |
| D-8 | 🟡 | `lib/payments/moneyItems.ts:1443-1445, 1500, 1553`; `app/api/payments/money/route.ts:224, 807`; `components/business-os/money/MoneyFlowPage.tsx:350-353, 1959-1966, 1986`; `lib/business-os/gaps/definitions.ts:946-953`; `lib/payments/reminderSchedule.ts:220`; `lib/payments/overdueReceivables.ts:105-115`; `app/api/business-os/stats/route.ts:1644` | Israeli business at 00:30 local on the 12th, invoice due the 11th → **Needs-you** and the **reminders** say overdue (business zone). The Money page **strip and Overdue filter** say not yet due (server `todayKey()`, UTC on Vercel). The **open card and closed row** follow the reader's laptop zone. The **advisor** waits 7 days. Five clocks, so the figures disagree for 2-3 hours every night, and all day for a reader whose laptop is set to another zone. | `todayKey()` = `new Date().toLocaleDateString('en-CA')` (the process zone). The route resolves the business timezone (807) but uses it only for search. `rowSummary` is called without `today`. `buildMoneyStory` gets `timeZone` but no `today`. MoneyFlowPage's own "business's own day" uses `Intl…resolvedOptions().timeZone`, which is the browser's zone. | Resolve `businessDayFor(now, user_preferences.timezone)` once on the server and send it as `today` in the response. Pass it to `totalMoney`, `itemFlow`, `matchesFilter`, `rowSummary` and `buildMoneyStory`, so `itemFlow` takes `today` instead of calling `todayKey()`. |
| D-9 | 🟡 | `lib/payments/moneyStory.ts:719-729, 736-744` | Paid ₪500 invoice plus an unsent ₪500 draft on the same booking. Probe: ORDER VALUE **1000**, Collected 500, Outstanding 0, bar = Collected only. Nothing on screen accounts for the other 500. The same order with a second currency leaves the draft out (`drafted` only on `kind === 'draft'`), so single-currency and multi-currency orders disagree. | Single currency: `whole = item.amount` (drafts included). Multi currency: `whole = flow… + drafted` with `drafted = 0` unless draft. | Same fix as D-4: drafts count in ORDER VALUE only on a draft order, on both paths. |
| D-10 | 🟡 | `lib/payments/moneyItems.ts:650-661, 470`; `supabase/migrations/20260828d_invoice_refund_state.sql:70-91` | Client charged twice on one ₪500 invoice. Probe: Collected **500**, so the second ₪500 Stripe took appears nowhere. If the owner then refunds the duplicate, `refunded_amount = 500 ≥ amount` and the entry reads **"Refunded in full, you kept 0"**, while the DB says `partially_refunded` and Stripe kept ₪500. The DATA audit found one charge recorded at double the invoice amount. | Collected uses `invoice.amount`, not the sum of its charges. `entryStatus` compares the refund with the invoice amount, while the trigger compares it with the amount actually paid. | Base an invoice entry's collected figure on its succeeded charges (net of refunds), and add a "paid more than billed" state. Compare refunds with paid, not with billed. |
| D-11 | 🟡 | `lib/business-os/gaps/definitions.ts:907-954`; `lib/business-os/gaps/itemEnrichment.ts:352-357`; `lib/payments/contactStatement.ts:168-174` | Invoice still `sent` but settled by a succeeded charge (status lag, admitted in `overdueReceivables.ts` header) → the Money page says **paid** (`moneyItems.ts:472`). **Needs-you** lists it as unpaid and offers "Chase payment". The **client statement** lists it as open. | Both read `payment_invoices.status` only. Neither applies `moneyHasNotMoved` or checks `paid_at`. | Apply `moneyHasNotMoved` (or join succeeded charges) in `invoice_unpaid`, `addOpenMoney` and `buildContactStatement`. |
| D-12 | 🟡 | `lib/payments/contactStatement.ts:176-187, 168-174` | Statement emailed to a client (chat `statement`, `MutateExecutor.ts:547-552`). A ₪500 payment with ₪200 refunded is listed as **paid ₪500**. Unpaid plan periods are left out, so the statement owes less than the CRM drawer. `pending` invoices are left out, though Needs-you chases them (`definitions.ts:191`). | Payments: `status = 'succeeded'`, `amount` with no `refunded_amount`. Open: catalog `unpaid` = `['sent','overdue']`. | Net out refunds on the paid lines. Add the unbilled plan periods (invoice_id null) as owed. Settle on one issued-status list. |
| D-13 | 🟡 | `app/api/business-os/stats/route.ts:1415-1418, 1511, 3176-3181, 3209`; `components/business-os/insight/LiveDashboard.tsx:1670, 2864, 2879` | Dashboard "This week" verdict: "— ₪2,300" where the week held ₪2,000 and $300. | `revenue_this_week` is a flat sum, labelled with `primary_currency` (the largest currency over **30 days**). | Send `revenue_this_week_by_currency` and render each, or suppress the figure when the week mixes currencies. |
| D-14 | 🟡 | `app/api/payments/money/route.ts:997-1003, 1062`; `lib/payments/moneyItems.ts:678, 722` | Period view "October": a direct payment taken 20 Oct and partly refunded 3 Nov has its **collected** figure moved to November (a loose payment is dated by `refunded_at`). An invoice refunded in November stays in October (dated by `paid_at`). The window is also cut on the **UTC** day (`iso.slice(0,10)`), so a 00:30 Israel payment on 1 Nov lands in October. The search operators on the same page use the business zone (807-818). | `entry.date` means different events for the two entry kinds. `inWindow` slices ISO strings. | Window collected by `paidAt` and refunded by `refundedAt` per entry. Convert instants with `businessDate()` before comparing. |
| D-15 | 🟡 unverified | `lib/business-os/gaps/definitions.ts:890-954`; `lib/payments/moneyItems.ts:1515-1518` | A date-plan period past due with no invoice (bank-transfer plan) → Money page **Overdue**. `invoice_unpaid` reads invoices only, so Needs-you shows nothing for it. I did not confirm whether another gap (`booking_unbilled`, `stage_awaiting_completion`) covers this. | Gap selects `payment_invoices` only. | Confirm coverage. If none, add a plan-period branch with the same business-zone date test. |
| D-16 | 🟢 | `lib/payments/moneyItems.ts:982-1001` vs `914-918, 1520-1522` | Plan-only order (no entries) with period 1 pending ₪500 and period 2 stopped ₪500 → ORDER VALUE 500, while the bar shows Outstanding 500 + Cancelled 500. The entry-built twin would say 1,000. | The plan-only builder drops cancelled periods from `amount`, but `itemFlow` counts them. | Use the same filter as the entry-built branch. |
| D-17 | 🟢 | `components/crm/contact-drawer/PaymentsSection.tsx:628` | A cancelled row whose `flow.cancelled` is 0 (binned unsent draft) shows its face value under Cancelled. | `flow.cancelled \|\| Number(item.amount)`. | Show `flow.cancelled` only. |
| D-18 | 🟢 | `components/business-os/money/MoneyOrderDrawer.tsx:1125-1128` | Stop-plan dialog's "collected so far" leaves out partly refunded payments that kept money. | Counts `status === 'paid'` only. | Use `itemFlow(item).collected`. |
| D-19 | 🟢 | `app/api/payments/money/route.ts:870, 885, 949` | Amount sort and `>500` search use `item.amount` (voids, drafts and other currencies included). | — | Use the per-currency order value. |
| D-20 | 🟢 | `lib/business-os/gaps/itemEnrichment.ts:352-357` | Needs-you "open money" shows only the oldest invoice's currency and silently drops a second currency. It is not a cross-currency sum, but it understates. | Filters to `sameCurrency(oldest)`. | Show each currency. |
| D-21 | 🟢 | `lib/payments/moneyStory.ts:571-576` | A paid separate bill beside a plan gives Collected 1,200 above ORDER VALUE 800. This is the owner's decision (booking 6caf0b33) and is noted only because it reads oddly. | — | None, or a one-line note on the card. |
| D-22 | 🟢 | `app/api/business-os/story/route.ts:110, 143-147`; `app/api/business-os/stats/route.ts:3117` | `revenue_30d` is **paid + owed**, flat across currencies, and the story route calls it "brought in". The route has no caller (header, line 8). | — | Fix before anything calls it: use net collected, per currency. |

---

## Answers to the five questions

**1. Do the same facts give the same numbers everywhere?** Not always. The pairs that can disagree:

- Closed row vs open card vs drawer on a multi-currency order (D-3).
- Money page vs chat owed on an invoiced plan stage (D-7).
- Money page vs Needs-you and the statement on a paid invoice still marked `sent` (D-11).
- Strip vs card vs Needs-you near midnight (D-8).
- Single-currency vs multi-currency orders holding a draft (D-9).
- Plan-only vs entry-built orders with a stopped period (D-16).
- CRM drawer statement vs Money page owed: plan periods (D-12).

Single-currency rows, cards and drawers otherwise agree. `rowSummary` and `figuresOf` share `partsOf` and `itemFlow`.

**2. Cancelled, voided, refunded, partly refunded, draft, duplicate.** The owed and collected figures handle them correctly. ORDER VALUE does not: `item.amount` includes voided and draft bills (D-4, D-9), which affects the closed row, the open card, the drawer headline (single currency) and the CSV. A duplicate charge on one invoice is hidden, and refunding it misreads as a full refund (D-10).

**3. Cross-currency sums outside the exception.** Yes:

- Money page strip and headline (D-1)
- CRM drawer (D-2)
- Multi-currency order row, drawer figures and CSV (D-3)
- Dashboard weekly verdict (D-13)

The stats route's flat fields are also cross-currency (`stats/route.ts:397-401`), but the reports page no longer renders them (`reports/page.tsx:540-559`). I did not verify which insight detectors read them.

**4. Overdue in the business timezone?** Only Needs-you and the reminders use it. The Money page uses the server zone for totals and the browser zone for rows and cards. The stats route uses UTC. The advisor uses a 7-day cutoff on a UTC instant (D-8).

**5. Collected that Stripe did not collect, or owed after paid or refunded?**

- To the client: a URL parameter shows "Payment received" (D-6), and voided or refunded bills read as payable (D-5).
- To the owner: a paid invoice still at `sent` is chased (D-11). A double charge is invisible, and refunding it reads as kept 0 (D-10).
- On the Money page itself, nothing is shown as collected without a succeeded charge (`moneyItems.ts:472, 486-492`).

---

## Verified safe

| Claim | Evidence |
|---|---|
| Drafts and voids are never owed, never collected | `moneyItems.ts:1170-1178, 1502-1513` (`COLLECTED_STATUSES`, `OUTSTANDING_STATUSES`) |
| Collected is net of refunds; refunded tracked separately; overdue is a subset of outstanding | `moneyItems.ts:1503-1509, 1558-1572` |
| A binned unsent draft is not a loss; a void is net of refunds | `moneyItems.ts:1366-1397` |
| A billed plan period is counted once (Money page, CRM drawer, totals) | `moneyItems.ts:1205-1210, 1236-1238, 1595-1610` |
| A stopped plan's periods are not owed | `moneyItems.ts:1188, 1205-1210` |
| Open card figures are per currency | `moneyStory.ts:654-671, 731-804`; probe: ILS 500 / USD 100 boxes |
| Closed-row words are per currency | `moneyStory.ts:881-886`; probe `row words` lists ILS and USD apart |
| Drawer headline is per currency | `MoneyOrderDrawer.tsx:733-737` |
| Server totals carry `byCurrency`; period totals are rebuilt per currency | `moneyItems.ts:1535-1628`; `route.ts:1076-1090` |
| "What will not arrive" splits are per currency | `MoneyFlowPage.tsx:1180, 1189` |
| "Collected" filter excludes fully refunded orders | `route.ts:255-256` |
| An invoice marked paid with no payment behind it is not shown as collected | `moneyItems.ts:486-492` |
| Part payments cannot be recorded, so a part-paid invoice cannot read as paid | `app/api/payments/invoices/[id]/mark-paid/route.ts:119-128` |
| Card payment refused on paid or refunded invoices | `app/api/public/invoice/[id]/intent/route.ts:125-130` |
| Cancellation cost uses one currency only | `lib/business-os/reports/cancellationCost.ts:172-185` |
| Advisor overdue total is per currency and skips moved money | `lib/payments/overdueReceivables.ts:125-171` |
| Needs-you overdue test uses the business timezone | `lib/business-os/gaps/definitions.ts:946-953` |
| Needs-you booking-paid figure is net of refunds and refuses mixed currencies | `lib/business-os/gaps/itemEnrichment.ts:155-176` |
| BizQL money aggregates split by currency, and the renderer carries the split | `lib/business-os/bizql/compiler.ts:2157-2182`; `render/AnswerRenderer.ts:845-872` (rendering read, not run) |
| Reports page no longer renders the flat stats money band, and warns on mixed currencies | `app/business-os/reports/page.tsx:540-591` |

## Not verified

- Admin Finance approximate-USD total (the allowed exception): not reviewed.
- Client portal pages under `app/c/[userCode]`: money display not reviewed.
- Which insight detectors or briefings read the stats route's flat `*_amount` fields.
- That the Vercel function runtime zone is UTC. This is assumed in D-8, and the disagreement exists in any zone that is not the business's.
- Whether another Needs-you gap covers un-invoiced overdue plan periods (D-15).

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Part 3 (display) of the money audit; read-only review plus a scratch probe of the money functions |

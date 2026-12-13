# Money audit: verified issues

> **Last Updated**: 2026-12-11

## Overview

Four audit reviews (charging, refunds, display, live data) produced a long list. Every item was then re-checked by an independent verifier told to prove it was **not** a bug (guards, comments showing intent, owner rules, live data), and each remaining gap was re-confirmed in the code and the database by the main session. Only items that survived are listed as issues. No live-mode Stripe money is affected: every Stripe record in the database is test mode.

Owner rules applied: cancelling a booking never touches its payment; billing a no-show, adding sessions and billing make-ups are the owner's choices; agents never move money; never sum across currencies (one admin exception).

Detailed reports: [CHARGING](/docs/investigations/MONEY_AUDIT_2026-12-11_CHARGING.md), [REFUNDS](/docs/investigations/MONEY_AUDIT_2026-12-11_REFUNDS.md), [DISPLAY](/docs/investigations/MONEY_AUDIT_2026-12-11_DISPLAY.md), [DATA](/docs/investigations/MONEY_AUDIT_2026-12-11_DATA.md).

---

## Confirmed issues

| # | Area | What happens | Proof | Live today |
|---|---|---|---|---|
| 1 | Charge | Invoice lines are added twice at Stripe when the pay page raises the bill twice (two loads, or a retry after a partial failure). The client pays double | `lib/stripe/StripeInvoiceService.ts:198-212` (no idempotency on line items); transaction d0fb2245 charged 93.32 on a 46.66 invoice | **Happened once** (test mode) |
| 2 | Charge | Card plan, first payment late: we invoice payment 2 ourselves; paying it starts a subscription for all payments, so payment 2 is charged again | `PaymentReminderService.ts:2299-2390` (no-subscription branch bills), `raisePlanSubscription.ts:116-196` (all periods, no invoice check) | 2 bookings in the pre-trigger state (2cbeebf7, 30ed740a; test) |
| 3 | Charge | A bill the owner cancelled can still be paid from its link: the page shows "Pending" and the intent route does not refuse `cancelled` (the older pay route does) | `app/api/public/invoice/[id]/intent/route.ts:125-130` | 29 cancelled bills, 0 paid, 1 payable through a live link |
| 4 | Refund | Stripe refund events stopped arriving on 2026-11-25, so refunds made in the Stripe dashboard, and refunds that fail later, never reach our books | `processed_webhook_events`: 89 refund.created / 83 refund.updated up to 11-25, 0 since, while 6 refunds were made | Owner dashboard check needed |
| 5 | Refund | "Refund whole booking + cancel booking": the booking is cancelled, the client emailed and the plan stopped even when every refund failed. The route's own comment says it must wait for success | `app/api/payments/refunds/route.ts:318-339` | Reachable; no failed refunds today |
| 6 | Refund | A refund that fails later (or a pending one that succeeds later) is never shown to the owner, and its follow-up steps never run | `app/api/stripe/webhook/route.ts:669-735`; nothing reads `payment_refunds` to alert | 0 pending/failed today |
| 7 | Refund | Lost network reply on a partial refund, or on stop-plan-with-refund, then a retry, sends a second partial refund | `RefundService.ts:1374-1442`, `RefundModal.tsx:487-492`, `CancelPlanModal.tsx:154-163` | Narrow; needs a timeout |
| 8 | Display | Money page tiles and the client card add ₪ and $ into one figure | `MoneyFlowPage.tsx:645-646` (`asMoney`), `PaymentsSection.tsx:327` | 1 test account with two currencies |
| 9 | Display | Chat "how much does X owe" counts a booking plan's first payment twice: the booking path links the bill but leaves the period `pending` | `PaymentPlanRepository.ts:1186-1191` (`stampFirstPeriodInvoice`), `catalog.ts:2215` | 4 periods (test) |
| 10 | Display | Chat lists half-paid plan bookings as "paid / שולם" and leaves them out of "which bookings aren't paid" | `catalog.ts:2401` shows `payment_status`, set to paid at the first payment | 18 bookings |
| 11 | Display | Reminders keep chasing a booking's open invoice after the booking was paid through another invoice the owner made | `PaymentReminderService.ts:917-934` checks only that invoice | 1 booking (8079b913; test) |
| 12 | Display | On the 5 bookings with a cancelled duplicate ₪400 bill, the CSV still prints 1,200 and the Cancelled figure counts the duplicate | `app/api/payments/money/route.ts:870` | 5 bookings (test) |

## Needs an owner decision

| # | Question |
|---|---|
| D-1 | When Stripe ends a plan with unpaid payments, bill them or close them? Today we bill them (code marks it "F-3, a business decision"). Suggested: close when the owner cancelled in the Stripe dashboard; bill when the card failed or the end date passed |

## Checked and NOT a bug

| Item | Why |
|---|---|
| Agents refunding or charging | No agent uses the Stripe plugin (0 of 87); the gap is theoretical |
| Cancelled booking keeps its payment | Owner's rule |
| Per-session quotes billing extra sessions | Owner-chosen billable no-shows and make-ups; 3 leftovers from a bug fixed 2026-11-27 (cancelling them is the owner's call) |
| `?status=paid` on an invoice link | Cosmetic only; nothing stored; only the link holder sees it |
| 3 open invoices with no booking | Made by hand by the owner (audit trail) |
| Voided-and-reissued bill doubling order value | No path attaches a new bill to an existing booking; the real rows are handled by `orderValueOf` |
| Yen/won charged 100x | Charge currency is limited to USD, EUR, ILS, GBP; only ILS and USD in use |
| Mixed currency inside one order | 0 orders mix currencies |
| Old CRM refund form without request id | Unreachable (hands over to the refund dialog) |
| Plans with no Stripe account | All 23 plans have one |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Consolidated the four audit reports into one fix plan |
| 2026-12-11 | Owner corrections | Agent refunds downgraded; cancelled-booking items struck |
| 2026-12-11 | Verified | Every item re-checked adversarially and confirmed in code and data; list rewritten to confirmed issues only |

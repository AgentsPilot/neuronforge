# Money audit: live data

> **Last Updated**: 2026-12-11

## Overview

Read-only reconciliation of the production database (every query wrapped `begin read only; ... commit;`, SELECT only). It covers invoices (`payment_invoices`), plan installments (`payment_plan_installments`), Stripe subscriptions (`payment_plan_subscriptions`), plans (`payment_plans`), proposals (`proposals`), bookings and services, Stripe charges (`payment_transactions`), refunds (`payment_refunds`) and client refund requests (`refund_requests`), across all five accounts that hold money rows. Accounts and records are named only by the first 8 characters of their id.

**Mode.** None of the Stripe-hosted invoice URLs in the database is live-mode: all 159 contain `/test_`. No transaction, event or subscription carries a `livemode` flag. The only `business_os_first_plan_payments` row is `livemode=false`. Every anomaly below is therefore either **test** (on a Stripe test object) or **local** (an invoice that exists only in our database, with no Stripe object). Local invoices still produce reminder emails to the client's address, so they are not harmless just because they are not live Stripe. **Live-mode count is 0 for every check.**

The five invoices cancelled earlier today (2b9c3fb9, f729a922, 7c5bf9b2, ffc02e6e, a9bb6840) were confirmed `cancelled` and excluded.

**Headline:** no refund inconsistency and no currency mix-up. The real defects are (a) per-session proposals that grew **more installments than sessions**, so clients are billed over the agreed total; (b) **subscriptions cancelled while their second installment is still billed and overdue** and being chased; (c) a booking **already paid but still chased by a second invoice for the same sale**; (d) one **charge recorded at double the invoice amount**.

---

## 1. Double billing

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| >1 open invoice linked to the same installment | 0 | 0 | — | Clean. |
| >1 open invoice for the same booking + amount | 3 bookings | 0 | 8b74f5c0 (ff5420b1, 2ec09278), 2cbeebf7 (05883095, 99563c2f), 30ed740a (355faf81, 1dffa710) | 8b74f5c0 is a real over-bill (see check 2). The other two are installments 1 and 2 of a plan, so equal amounts are expected, but installment 1 is still `pending` while its invoice is overdue (see check 5). |
| Installment `billed`/`overdue` pointing at a cancelled invoice | 0 | 0 | — | Clean. |
| Open Stripe-mirrored invoice (due on receipt, no line items) with no installment | 0 | 0 | — | Clean once today's five are excluded. |
| Open invoices with no booking and no installment (orphans) | 3 | 0 (all test) | c000d20b, 4cc189a0, 05e1c388 (account 08456106) | Overdue since 2026-11-04 with 7 reminder rows each. c000d20b and 4cc189a0 are the same client, same service and amount (100 ILS), created 72 minutes apart: a likely duplicate charge request. |
| Same client, same amount, same due date, on different bookings | 2 pairs | 0 (test) | a159d617 / 3b02ee30 (account 9459b49b, 150 USD, 4 reminders each) | Two bookings for the same client and service an hour apart, each chased: a possible duplicate booking. |
| Already-paid sale chased by a second invoice | 1 | 0 (test) | 50a7624c on booking 8079b913 (account 08456106) | Booking is `completed`, `paid`, and invoice d40aa0a2 (300 ILS) is paid. A second 300 ILS invoice for the same booking is still `overdue` with **11 reminder rows**. The client is asked to pay twice. |

---

## 2. Over-billing compared with the sale

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| Non-cancelled invoices on a booking exceed the service price | 1 | 0 (test) | 8079b913: 600 ILS billed vs 300 ILS price | Same case as the already-paid sale in check 1. |
| Non-cancelled invoices on a booking exceed the accepted proposal total | 1 | 0 (local) | 8b74f5c0 (account c22f6871): 444.05 USD billed vs proposal af7d39cc 333.00 | 2 invoices paid (222.01) plus 2 overdue at 111.02 (ff5420b1, 2ec09278) for a 3-session proposal. If paid, the client pays 111.05 over. |
| Accepted per-session proposal has more installments due than sessions (installments add up to more than the proposal) | 3 | 0 (local) | 47ce4f09 (account c22f6871): 5 live vs 3 sessions, 555.07 vs 333.00, **already paid 333.03 and still owes 222.04**; af7d39cc (c22f6871): 4 vs 3, 444.05 vs 333.00; 646e1ea5 (account a7afd16a): 4 vs 3, 296.02 vs 222.00 | The schedule kept adding installments (numbers run up to 8 to 10 on a 3-session sale). Each of these will over-collect by one or two sessions' worth. |
| Rounding drift: installments add up to slightly more than the proposal | 2 | 0 (local) | 0e1ac24d: 280.12 vs 280.00 ILS; 18fdddfe: 450.06 vs 450.00 ILS (both account 08456106) | Each installment rounded up, so the client pays a few agorot over the agreed price. |

---

## 3. Plans and subscriptions

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| Installments (not cancelled) add up to more than the plan total, per plan and booking | 4 | 0 | 7ee9f65a/8b74f5c0 (444.05 vs 110.99), 67f97f2f/492eeb21 (555.07 vs 444.05), 36e04dd0/0b7a4320 (296.02 vs 222.00), dbf9a531/32f0d1b9 (280.12 vs 233.42) | The proposal-generated plan's stored `total_amount` and `installment_count` do not match the proposal either (7ee9f65a says 1 installment of 110.99). The UI would show a wrong plan total. |
| Installments add up to less than the plan total | 24 plan/booking pairs | 0 | 4c26b8d5, babe286e, e6a8f63a, 851bbb05, d6d24bbe | Mostly expected: the rest of the plan was cancelled, or a per-session plan is split one installment per booking (e6a8f63a, 7 bookings). Not a charging defect. |
| Subscription cancelled locally while an installment is still billed | 5 | 0 (local invoices, test Stripe subs) | b1902394, 01e37106, 038e748a, 9652eaed, b8e847b9 (account 08456106) | Each has installment 2 (400 ILS) `billed`, with a local invoice `overdue` since 2026-11-19 (6a4d3a05, c92bb4f4, b02e14ca, c84b3a82, adb18120) and 1 to 2 reminder rows. **All five belong to the same client**, who is chased for 2000 ILS on five cancelled plans. |
| Subscription active with all periods paid | 0 | 0 | — | Clean. Both active subs (fe2307e4, d7cf9cdb) have 1 of 2 paid. |
| `periods_paid` disagrees with the number of paid installments | 3 | 0 | 68a52c87, f77212a6 (account 08456106), 993e83a1 (account 9459b49b) | Cancelled subs saying `periods_paid=1` with no installment rows at all. A paid period has no local record. |
| Subscription installments with no booking | 8 installments over 5 subs | 0 | 5dfaeaa8, 1ddacb4c, b9f93ced, 8e18de8f, 6dfc1b75 (plan babe286e) | The money cannot be shown on any booking. |

---

## 4. Refunds

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| Invoice `refunded_amount` > `amount` | 0 | 0 | — | Clean. |
| `refund_status` inconsistent with `refunded_amount` (invoices and transactions) | 0 | 0 | — | Clean. |
| Invoice status `refunded` with `refunded_amount` 0 | 0 | 0 | — | Clean. |
| Invoice status vs refunded amount (full/partial) | 0 | 0 | — | Clean. |
| Invoice refunded amount ≠ sum of succeeded `payment_refunds` | 0 | 0 | — | Clean. |
| Transaction refunded but invoice not, or the reverse | 0 | 0 | — | Clean. |
| Transaction refunded amount ≠ refund rows | 0 | 0 | — | Clean. |
| Refund request `refunded` with no `transaction_id` | 4 | 0 | 9f1d9f75 (08456106), fc8fb64f, 37f46f0b, 3c943ea1 (c22f6871) | A refund exists on the booking's invoice in each case, so the money is consistent. Only the link from request to charge is missing. |

---

## 5. Paid inconsistencies

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| Invoice paid with no transaction | 0 | 0 | — | Clean. |
| Installment paid, invoice unpaid | 0 | 0 | — | Clean. |
| Invoice paid, installment unpaid | 0 | 0 | — | Clean. |
| Installment `pending` while its invoice is already sent or overdue | 2 | 0 (test) | 36f4f543 → 05883095, 16b00685 → 355faf81 (account 5f63adbd) | The installment should be `billed`. Anything keyed on installment status (the next billing run, "what's owed") may bill it again or miss it. |
| Charge amount ≠ its invoice amount | 1 | 0 (test) | transaction d0fb2245: **93.32 ILS** on invoice 8091f284 of 46.66 (account 08456106, booking 32f0d1b9) | The next installment's invoice 7756003b has its own 46.66 charge (bf67788b). 139.98 was collected for two 46.66 installments: a possible double charge of 46.66. |
| Booking `payment_status='paid'` while money is still owed | 18 | 0 | 8b74f5c0, 0b7a4320, 492eeb21, 8079b913, 6caf0b33 | `scheduling_bookings.payment_status` only takes `paid`/`pending`/`refunded`, so an installment booking flips to `paid` after its first payment. Any screen that trusts it shows the client as settled while 20 to 400 is still open. It may be by design, but the label is wrong. |
| Booking `paid` with no paid invoice, transaction or installment | 2 | 0 | 025e533b, c147cd64 | Paid with nothing behind it, probably marked by hand. c147cd64 also has a plan (bf80b708, 8500 ILS) whose installments are all cancelled. |

---

## 6. Currency

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| Invoice currency ≠ the booking's service currency | 0 | 0 | — | Clean. |
| Mixed currencies inside one booking | 0 | 0 | — | Clean. |
| Installment currency ≠ plan currency, or ≠ its invoice currency | 0 | 0 | — | Clean. |
| Transaction currency ≠ invoice currency | 0 | 0 | — | Clean. |
| Booking `payment_currency` ≠ service currency | 0 | 0 | — | Clean. |
| Invoice amount ≠ linked installment amount | 0 | 0 | — | Clean. |

---

## 7. Test vs live

| Check | Count | Live-mode count | Example ids (max 5) | What it means |
|---|---|---|---|---|
| Stripe-hosted invoice URLs | 159 | 0 | — | All test-mode. |
| Invoices with no Stripe object (local) | 21 | n/a | 13 overdue, 1 sent, 1 draft | Not Stripe, but reminders still email the client. |
| Accounts with money rows | 5 | — | 08456106, 9459b49b, a7afd16a, 5f63adbd, c22f6871 | Most anomalies are on 08456106 and c22f6871. |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | First read-only data reconciliation for the money audit. |

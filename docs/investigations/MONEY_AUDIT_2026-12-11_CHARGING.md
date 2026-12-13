# Money Audit, Part 1 of 3: Charging

> **Last Updated**: 2026-12-11

## Overview

This is a read-only review of every path that asks a client for money or charges a card: booking invoices, payment plans (first period, Stripe subscriptions, dated periods, the stranded-period cron), milestones, per-session billing, make-ups, quote acceptance, the Stripe webhook and the nightly settlement sweep. It covers the working tree on `fix/chat-coverage-batch`, including the uncommitted fix for the 25/26 Nov double bill. No product code was changed. The only test run was `lib/payments/__tests__/aStripeBilledPeriodIsNotBilledTwice.test.ts` (22/22 pass), and the jest cache was cleared afterwards.

**Verdict: TRUST WITH FIXES.** The core guards hold: one claim per period, Stripe cancelled before the local plan, and the event-level webhook claim. Today's fix closes the exact case it targets. But five paths can still charge a client money they do not owe, or 100 times what they owe. Each has a narrow trigger, and none is guarded.

Line numbers refer to the working tree on 2026-12-11.

---

## Table of Contents

- [Findings](#findings)
- [Answers to the five questions](#answers-to-the-five-questions)
- [Verified safe](#verified-safe)
- [Unverified](#unverified)
- [Change History](#change-history)

---

## Findings

| ID | Sev | File:line | Scenario → wrong outcome | Evidence | Recommended fix |
|---|---|---|---|---|---|
| C-1 | 🔴 | `app/api/stripe/webhook/route.ts:2591-2593`, `lib/repositories/PaymentPlanRepository.ts:1677-1691`, `lib/services/PaymentReminderService.ts:2412-2413, 2745` | A card plan **ends at Stripe** before it is paid up. That covers the owner cancelling in the Stripe dashboard, Stripe cancelling after failed retries, or `cancel_at` arriving with periods unpaid. The plan is marked `cancelled`, but its remaining periods are **not** closed. On each period's due date, the hourly cron sees a "stopped" plan (the stranded-period rule) and **invoices the client for every remaining period**, with reminder emails. | `cancelOpenPeriodsForEndedPlan` is passed Stripe's `sub_…` id, but the column holds our plan row's UUID, so it matches nothing (known as F-3, and the code comment says "do not fix"). `planCanNoLongerCharge` answers `true` for any `cancelled` plan, so `billDueDatedStages` bills those periods. Today's fix only stops the period whose Stripe bill already exists. The later periods are still billed. | Decide the policy once: should a plan Stripe ended be invoiced or written off? Then make the code match. Either pass `plan.id` to `cancelOpenPeriodsForEndedPlan` (which closes the periods, as the webhook comment says it should), or keep the stranded rule but limit it to the "business left Stripe" case it was written for, and never apply it to a plan someone cancelled. |
| C-2 | 🔴 | `lib/services/PaymentReminderService.ts:2299-2391`, `lib/payments/raisePlanSubscription.ts:103-120`, `lib/payments/raiseInvoiceForPayment.ts:136-146` | An **owner-booked card plan** where the client has not paid period 1 by the time period 2 falls due (common on weekly plans). The cron sees periods with no `subscription_id` and no subscription row for this sale, decides the plan is "invoice-based" and **invoices period 2**. When the client then pays either invoice in the portal, `raisePlanSubscription` sees no `subscription_id` on any period and **creates a subscription that charges all N periods**, while the period-2 invoice (or period 1) is still open. Result: the client pays more than the agreed total. | `planCanNoLongerCharge` returns `true` when the plan has no subscription rows (2346), or when every row belongs to another booking (2391). The only duplicate check in `raisePlanSubscription` is `periods.some(p => p.subscription_id)` (117). `raiseInvoiceForPayment` calls it for **any** invoice on the booking (136). | A booking whose service is `collection = 'online'` with an instalment plan must never be treated as invoice-based while it has no subscription. Skip it in the cron until it is bound or the owner stops it. In `raisePlanSubscription`, refuse when any later period is already `billed` or has an `invoice_id`, and only raise from the period-1 invoice. |
| C-3 | 🔴 | `lib/stripe/StripeInvoiceService.ts:178-213`, `lib/payments/raiseInvoiceForPayment.ts:174-188` | The portal raises an invoice at Stripe with `idempotencyKey: raise_invoice_<id>` on `invoices.create`, but **the line items are added with no key**. A second call within 24h gets the same draft invoice back from Stripe and adds the lines **again**. That second call can be a double-click on Pay, two tabs, or a retry after `finalizeForPayment` failed. The invoice then **asks for double**. | Items loop at 199-213 passes only `stripeAccount`. The idempotent replay of `invoices.create` returns the existing draft. Nothing reads the invoice's existing lines before adding. | Give each `invoiceItems.create` a key derived from the invoice key plus the line index, or retrieve the invoice and skip adding lines when `lines.total_count > 0`. |
| C-4 | 🔴 | `lib/services/BookingLifecycleService.ts:2163-2164`, `lib/services/InvoiceDeliveryService.ts:378-379`, `lib/payments/raiseInvoiceForPayment.ts:163-164`, `lib/payments/raisePlanSubscription.ts:122`, `app/api/website/payment-intent/route.ts:544`, `app/api/payments/invoices/[id]/payment-link/route.ts:173`, `app/api/payments/create-checkout/route.ts:239`, `lib/services/ProposalAcceptanceService.ts:95` | A business priced in a **zero-decimal currency** (JPY, KRW, etc.). Every charge path converts with `Math.round(x * 100)`, so a ¥10,000 booking is **charged ¥1,000,000**. Recording then uses the currency-aware `fromMinorUnits`, so the books show the 100x figure as if it were correct. Three-decimal currencies (KWD, BHD) are undercharged 10x. | `lib/payments/refundMath.ts:25-28` documents this exact bug ("on a CHARGE the same mistake would go through") and provides `toMinorUnits`, but the charge paths do not use it. `lib/payments/countryCurrency.ts` lists Japan in the Connect wizard, so a JPY business can exist. | Replace every `* 100` on a charge path with `toMinorUnits(amount, currency)`. Make `splitTotal` currency-aware as well. Add a guard test that fails on `Math.round(... * 100)` in Stripe-amount positions. |
| C-5 | 🔴 | `lib/server/stripe-plugin-executor.ts:48-56`, `lib/plugins/definitions/stripe-plugin-v2.json` (`charge_saved_method`, `refund_payment`, `refund_partial`) | The product rule says agents never move money. An AgentPilot **workflow agent** using the Stripe plugin (OAuth Stripe Connect) can **charge a client's saved card or refund** on a schedule, with nobody asked. The definition's "confirmation" only applies to charges over 100000 minor units (1,000.00) or refunds over 500.00, and it is only returned as `confirmations_required` (`plugin-manager-v2.ts:663-672`). Whether a scheduled run honours it is unverified. | The executor switch dispatches straight to `chargeSavedMethod`, `refundPayment` and `refundPartial`. Business OS automations **are** gated (`MutateExecutor.ts:3155-3165`), but this plugin path is not. The webhook comment at `route.ts:2981-2985` names "an agent workflow through the Stripe plugin" as a refund source. | Confirm whether the rule covers the AgentPilot plugin platform. If it does, refuse money-moving Stripe actions outside an interactive, user-confirmed run (the same `movesMoney` gate as the kernel), or remove those actions from the agent-visible definition. |
| C-6 | 🟡 | `lib/payments/mirrorPlanBill.ts:118-167`, `lib/payments/recordPlanPeriod.ts:127-136, 195-216`, `lib/payments/settlementGapCheckDeps.ts:220` | **Out-of-order events**: `invoice.paid` is processed before `invoice.finalized` (they fire seconds apart, and a failed finalized delivery is retried later). The payment is recorded with no invoice link. The late mirror then writes the bill as `sent` (unpaid) and joins it to period `periods_paid + 1`, which is the **wrong period**. The client's statement and portal show a paid bill as owed. Nothing heals it: the sweep's repair returns at "already recorded" without settling the row. | `mirrorPlanBill` never checks `invoice.status` or whether a period already records this Stripe invoice. `recordPlanPeriodPaid` exits early at 131-135. The DB trigger settles an invoice only when a transaction carrying its `invoice_id` lands (`20261088_a_partial_refund_says_so.sql`). The overdue chaser skips rows with a null `due_date` (`PaymentReminderService.ts:1813`), so an auto-charge bill is not emailed, but `send_invoice` plans are. | In `mirrorPlanBill`, check `findInstallmentIdByStripeInvoiceId(invoice.id)` first. If the bill is already paid, write it `paid` and link the existing transaction (or skip the mirror). In the sweep, settle the local row when the period is already recorded. |
| C-7 | 🟡 | `lib/payments/stopBookingPlan.ts:170-172`, `lib/payments/cancelPlan.ts:264-311` | The owner **stops a card plan** while a Stripe-raised bill is open. The periods are cancelled, but the open bill stays `sent` locally and open at Stripe. Stripe's own reminders, the client portal and (for `send_invoice` plans) our chaser keep asking for it. That contradicts `stopBookingPlan`'s own rule: "an invoice already raised … and not paid, is VOIDED". | The code comment says "`cancelPlan` voids nothing: … there are no platform invoices sitting open behind them". That stopped being true once `mirrorPlanBill` began writing local rows, and the owner path raises period 1 as a local invoice. | After the Stripe cancel succeeds, void (here and at Stripe) the unpaid invoices joined to the periods being cancelled. Alternatively, have the owner confirm in the stop dialog that the open bill should stay. |
| C-8 | 🟡 | `lib/services/BookingLifecycleService.ts:1869-2084`, `lib/repositories/PaymentPlanRepository.ts:1187-1191` | Owner-booked plan with period 1 due today. The cron can claim period 1 **between** `createInstallmentsForBooking` and `stampFirstPeriodInvoice`, and raise a second invoice. The stamp then **overwrites** the cron's `invoice_id`, so two invoices for period 1 go out. | The code comment admits the window ("leaves the narrowest one available"). The stamp has no `.is('invoice_id', null)`. | Insert period 1 already stamped (create the invoice first), or make the stamp conditional and void the booking invoice if it loses. |
| C-9 | 🟡 | `lib/services/InvoiceDeliveryService.ts:363-414` | Two concurrent sends of an invoice with no `stripe_invoice_id` (owner double-click, or a resend while `billStage` is still sending) each **create and send** a Stripe invoice. Stripe emails the client twice, with two payable links. The local row keeps only the second id. | No idempotency key is passed to `createInvoice`. No conditional claim on `stripe_invoice_id IS NULL` before the Stripe call. | Pass `idempotencyKey: send_invoice_<id>` (with the C-3 line-item fix), or claim the row before calling Stripe. |
| C-10 | 🟡 | `lib/payments/bindPlanSubscription.ts:306-331` with `PaymentReminderService.ts:2346, 2391` | Bind bounds the schedule at Stripe, but the local `payment_plan_subscriptions` insert fails. No row exists, so the owner-path periods are never adopted. The cron then reads the plan as invoice-based and **invoices periods Stripe is also charging**. | Line 323 logs "Plan bounded in Stripe but not recorded locally" and returns. Nothing stops the cron for that booking. | Throw (so Stripe retries) instead of returning when the local row cannot be written, or write a marker the cron respects. |
| C-11 | 🟡 | `lib/services/BookingLifecycleService.ts:263-277, 578-612` | **Deliberate**: cancelling a booking leaves its card plan charging until the owner stops it. A client whose appointment was cancelled keeps being charged if the owner misses the prompt. | `planLive` is reported on the outcome, and nothing stops the plan. | Product decision. At minimum, confirm the warning cannot be missed and that an advisor card stays open until the plan is stopped. |
| C-12 | 🟡 | `lib/payments/planPeriodBill.ts:223`, `lib/payments/raisePlanSubscription.ts:122` | The safety net under today's fix misses in two shapes: (a) the mirrored bill has no `booking_id`, because a smart-link plan was mirrored before its booking link landed; (b) the period's amount differs from Stripe's, because the subscription charges `periods[0].amount` every cycle while the final local period carries the rounding remainder. In both, only the mirror's join prevents a second invoice. | Line 223 returns "none" when `!period.booking_id`. The amount match at 237-241 is exact to 0.005. | Look up open Stripe bills by the plan's subscription (`metadata.subscription_id` or the plan row) rather than the booking, and match on period count rather than exact amount. |
| C-13 | 🟢 | `lib/payments/recordPlanPeriod.ts:140`, `lib/repositories/PaymentPlanSubscriptionRepository.ts:346-362` | `periods_paid + 1` is read, then written, in two steps. Two different `invoice.paid` events for one plan processed at the same moment both credit the same period. | Not atomic. The installment unique index is on `stripe_invoice_id` and does not catch this. | Increment atomically (RPC), or derive the period from the joined bill. |
| C-14 | 🟢 | `lib/services/PaymentStageBillingService.ts:431-435, 449-453` | If the invoice link write fails, the period sits `billed` with no `invoice_id`: never re-billed, but never marked paid either. The rollback after a failed invoice has no `status='billed'` guard. | Results of the write are not checked. | Check the error. Add the same guard the other two rollbacks have. |
| C-15 | 🟢 | `app/api/business-os/payment-stages/[id]/complete/route.ts:41-49` | `[id]` reaches `billStage` without Zod (CLAUDE.md rule 2). A bad id becomes `claim_failed` (500), not 400. No money risk. | No schema. | `z.string().uuid()` on the param. |
| C-16 | 🟢 | `app/api/stripe/webhook/route.ts:2811-2819` | If the claim insert fails with an error other than a unique violation, the event is processed **without a claim**, so a concurrent redelivery could also run. Object-level dedupe (unique indexes) still applies. | Comment says "Continue processing even if we couldn't record the event". | Return 500 so Stripe retries, instead of processing unclaimed. |

---

## Answers to the five questions

**1. Can the same obligation be billed twice?**

Yes, by four routes: C-1 (a plan Stripe ended), C-2 (an owner card plan paid late), C-8 (the period-1 stamp window) and C-10 (a failed local bind). There is also one near-double: C-3, where one invoice asks for twice the amount.

Today's fix does close the 25/26 Nov sequence:
- The mirror joins its bill to the period (`mirrorPlanBill.ts:204-206`, `planPeriodBill.ts:111-182`).
- `billStage` checks for an open Stripe bill before raising (`PaymentStageBillingService.ts:258-306`).
- The test replays the exact sequence both with and without the join, and passes.

Limits are in C-12. Siblings that are safe:
- Manual and cron triggers cannot meet: one is `manual`, the other `date` (`complete/route.ts:51`, `PaymentReminderService.ts:2768`, `billSessionOnCompletion.ts:180`).
- Retries reach the same once-only claim (`PaymentStageBillingService.ts:210-234`).
- Make-ups are guarded (`makeUpSession.ts:304-371`).
- A reissue after a void cannot re-bill: a voided invoice stays as the period's `invoice_id`, so the claim refuses.

**2. Wrong amount or currency?**

- Zero-decimal currencies are charged 100x (C-4).
- An invoice can carry its lines twice (C-3).
- On card plans the rounding remainder is never collected (C-12b; under by at most one minor unit per period).
- Currency is otherwise carried end to end: stage → invoice (`PaymentStageBillingService.ts:404`), service → booking invoice (`BookingLifecycleService.ts:1992, 2173`), Stripe invoice → mirror and record (`mirrorPlanBill.ts:118`, `recordPlanPeriod.ts:138`).
- A service price changed after booking does not reach an existing sale: owner-path periods are fixed at booking (`BookingLifecycleService.ts:1869-1875`), and the card subscription prices from those periods (`raisePlanSubscription.ts:103-122`).
- Discounts and coupons: none found on these paths (unverified).

**3. Can a cancelled plan or booking still be charged?**

- **Owner stopping a plan:** no. Stripe is cancelled first, with `prorate: false, invoice_now: false`. If Stripe refuses, nothing local changes (`cancelPlan.ts:151-208`).
- **Booking cancel:** leaves the card plan charging by design (C-11).
- **A plan Stripe ended:** the client is invoiced by us instead (C-1).
- **Bills already raised:** an open Stripe-raised bill survives a stop (C-7).
- **Disconnecting or deleting the Stripe account:** refused while plans are running (`stripe-connect/disconnect/route.ts:116-141`, `delete/route.ts`).
- **Deleting a booking with a plan:** refused (`BookingLifecycleService.ts:2782-2801`).

**4. Do agents move money?**

- Business OS automations cannot. `movesMoney` is refused for `consumer: 'kernel'` (`MutateExecutor.ts:3155-3165`), and the payments plugin records only.
- The AgentPilot Stripe plugin can charge and refund (C-5).
- Agents can also raise invoices (`create_invoices`, `send_invoices`, and `complete_bookings`, which triggers per-session billing). That asks for money but moves none. Raised here for the owner to confirm it fits the rule.

**5. Is webhook handling idempotent?**

Duplicate events:
- Each event is claimed in two phases ("processing", then "completed"). A failed run releases its claim, and a stale claim is reclaimed (`route.ts:2760-2823, 3048-3059`).
- On top of that, each kind of record is deduplicated: periods by Stripe invoice id (`recordPlanPeriod.ts:127-136` and the unique index in `20260828e_payment_plan_subscriptions.sql:148-150`), transactions by payment intent (`20260722_create_payment_tables.sql:78`), and mirrored bills by Stripe invoice id (`20261131_one_stripe_invoice_is_one_bill.sql`).

Out-of-order events:
- A late `finalized` is not safe (C-6).
- A `subscription.deleted` for a plan we already cancelled is a no-op (`route.ts:2573`).
- A plan payment that lands before its booking link is handled (`recordPlanPeriod.ts:218-303`).

---

## Verified safe

| Claim | Evidence |
|---|---|
| A period or stage is billed at most once by `billStage` | Conditional claim `status='pending' AND invoice_id IS NULL` (`PaymentStageBillingService.ts:210-234`) |
| Today's fix: the mirror joins its bill; the net refuses to re-bill an open, unjoined Stripe bill; an unanswerable lookup bills nothing | `mirrorPlanBill.ts:169-206`, `planPeriodBill.ts:111-182, 219-263`, `PaymentStageBillingService.ts:258-306`; test 22/22 |
| Joining never overwrites | `linkPeriodToExistingBill` is conditional on status and `invoice_id IS NULL` (`PaymentPlanRepository.ts:1431-1456`) |
| A Stripe proration credit is neither recorded as a payment nor mirrored as a bill | `recordPlanPeriod.ts:117-125`, `mirrorPlanBill.ts:121-130` |
| Stopping a plan cancels the schedule, not `release`, with no proration and no final invoice; Stripe first | `cancelPlan.ts:151-208` |
| A failed read refuses rather than half-stopping a plan | `stopBookingPlan.ts:143-150` |
| New card subscriptions are bounded twice: `cancel_at` at creation, and a schedule with `end_behavior: 'cancel'` at bind (rethrown on failure so Stripe retries) | `raisePlanSubscription.ts:138-141, 179`, `bindPlanSubscription.ts:241-266`, `route.ts:1316-1322` |
| Bind adopts owner-path periods rather than projecting a second set | `bindPlanSubscription.ts:449-501` |
| Disconnect and delete of the Stripe account are refused while plans run or invoices are unpaid | `stripe-connect/disconnect/route.ts:116-141`, `connectExitBlockers.ts:84-126` |
| A booking with a plan cannot be deleted | `BookingLifecycleService.ts:2782-2801` |
| Booking cancel voids unpaid invoices at Stripe too, and closes non-subscription stages | `BookingLifecycleService.ts:494-523, 639-649` |
| Make-up sessions do not bill an hour already paid, including up the chain | `makeUpSession.ts:304-371` |
| Per-session billing bills the named meeting's stage, or refuses when ambiguous | `billSessionOnCompletion.ts:116-171` |
| Quote acceptance runs once (conditional claim); the stage split sums exactly to the total (for 2-decimal currencies) | `ProposalRepository.ts:532`, `ProposalAcceptanceService.ts:94-100` |
| Business OS automations cannot refund | `MutateExecutor.ts:3155-3165` |
| Webhook event claim, release on failure, stale reclaim | `route.ts:2760-2823, 3048-3059` |
| Ownership is proved before any plan write from the webhook or sweep | `recordPlanPeriod.ts:93-99`, `mirrorPlanBill.ts:110-116`, `settlementGapCheckDeps.ts:155-157, 225-226` |

---

## Unverified

- **Stripe's behaviour on open invoices after a subscription is cancelled.** Does it keep retrying a `charge_automatically` bill? This bears on C-7 and C-1.
- **Whether a scheduled AgentPilot run blocks on `confirmations_required`**, and whether the Stripe plugin is offered to users today (C-5).
- **Whether any live business uses a zero- or three-decimal currency** (C-4 is latent until one does).
- **Discount and coupon handling** on these paths: none found.
- **Whether migration `20261131` (unique `stripe_invoice_id`) is applied in production.** Checked in the repo only.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | SA charging audit (part 1 of 3), working tree on `fix/chat-coverage-batch` |

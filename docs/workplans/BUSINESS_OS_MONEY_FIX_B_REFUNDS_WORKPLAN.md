# Workplan: Money fix B, refunds (audit items #5, #6, #7)

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Requirement:** [MONEY_AUDIT_2026-12-11_SUMMARY.md](/docs/investigations/MONEY_AUDIT_2026-12-11_SUMMARY.md) items 5, 6, 7; detail in [MONEY_AUDIT_2026-12-11_REFUNDS.md](/docs/investigations/MONEY_AUDIT_2026-12-11_REFUNDS.md) R-2, R-3, R-4, R-6
**Branch:** `fix/chat-coverage-batch` (shared tree, other work in parallel; touch only the files listed below)
**Status:** Code Complete (Phase 2 done for the in-scope items; awaiting SA code review)

## Phase 2 scope after SA review (binding; overrides the item sections below where they differ)

| Part | Phase 2 | Conditions folded in |
|---|---|---|
| #5 | ✅ build | **C-1:** "not run" copy says the refund did not fully go through, so the booking was not cancelled / plan not stopped; close and reopen the dialog to retry the part that failed, or cancel it yourself. **C-2:** `waiting_for_refund` copy never says "will be cancelled once Stripe confirms": it says the booking was not cancelled (plan not stopped) because the refund is not confirmed yet, and the owner can do it once it shows as refunded. Same on the single path's `IN_FLIGHT` answer. en/he/es, no em dash |
| #7a step 1 | ✅ build | **C-3:** refused = `statusCode` 400-499 **except 409**; everything else (no status, 409, 5xx, plain error) is unknown and keeps the row `pending`. The `try` still wraps only `refunds.create` |
| #7a step 2 | ✅ build | `refundId` on `IN_FLIGHT`, optional |
| #7a steps 3-4 | ✅ build | `confirmPendingRefund` + refusal before a new refund on a payment with an unconfirmed app row. **C-4:** a refusal that could not check Stripe names the earlier refund's amount and date and says to look in the Stripe dashboard; logged `warn` with `refundId`, `error` once older than 24 h; plus a guarded SQL template under `supabase/SQL Scripts/` that marks ONE named row `failed` (`status='pending' AND processor_refund_id IS NULL`, exact `ROW_COUNT = 1`), never run by Dev. **C-5:** if the check moves the earlier row to `succeeded`, refuse this request ("An earlier refund of X on this payment went through. Check the amount and submit again.") without calling Stripe; if it moves to `failed`, carry on |
| #7a steps 5-6 | ⬜ deferred | Replay confirm and GET-on-open confirm are not built |
| #7b | ✅ build | As planned (SA point 9) |
| #6A | ✅ build | **C-7:** report-only (`action: null`). Rows: `pending` older than 1 h, and `failed`/`canceled` the owner did NOT see in the dialog. Mechanism chosen: `source <> 'app'` OR the final write came more than 2 minutes after `created_at` (`updated_at - created_at > 2 min`; covers a late `refund.failed`, a `confirmPendingRefund` settle, and `not_created_at_stripe`). Superseded rows drop out (a later `succeeded` refund on the same payment, or the payment fully refunded). Each item carries its own amount and currency, never summed. No "follow-ups held back" clause. Rows whose payment has no `contact_id` are skipped with a `warn` log (every gap item is about a person) |
| #6B, #6C | ⬜ deferred | Not built. No `refundFollowUps.ts`, no metadata writers, no webhook change, no nightly pass |
| C-6 | pre-deploy | Read-only count below; owner runs it before merge |
| C-8 | TL → DO | R-10 subscription check, not in this fix |
| C-9 | tests | #7a fixtures from the SDK's real classes (`Stripe.errors.StripeConnectionError`, `StripeCardError` 402, `StripeAPIError` 500, `StripeIdempotencyError` 409 → unknown). The old `:691` point, "the CAS keeps the webhook's `succeeded`", is kept as its own case on a definite refusal (count 0 → info, no second write) |

**Schema check (C-7, done before writing the read):** `npm run schema:check` on `fix/chat-coverage-batch @ d8ac81ce (working tree dirty)`, live DB, read-only: 789 selects, 23 broken, none on `payment_transactions` or `payment_refunds`. The replayed selects `itemEnrichment.ts:258` (`payment_transactions`: `id, contact_id, booking_id, invoice_id, amount, refunded_amount, currency, …`) and `RefundService.ts:1114` (`payment_refunds`: `id, processor_refund_id, amount, currency, status, failure_code, failure_message`) both run, so every column the #6A read names exists.

**C-6 pre-deploy count (read-only; the owner runs it before merge):**

```sql
begin read only;
select
  case
    when created_at > now() - interval '10 minutes' then 'a: under 10 min'
    when created_at > now() - interval '1 hour'     then 'b: 10 min to 1 h'
    when created_at > now() - interval '24 hours'   then 'c: 1 h to 24 h'
    else 'd: over 24 h'
  end as age,
  count(*) as rows
from public.payment_refunds
where status = 'pending' and processor_refund_id is null
group by 1
order by 1;
commit;
```

Any row in bucket `d`: check it in the Stripe dashboard, then settle it with the C-4 template before deploy.

## Overview

Three refund faults, all around the refund engine rather than in it:

| # | In one line |
|---|---|
| 5 | "Refund the whole booking and cancel it": the booking is cancelled and the plan stopped even when every refund failed |
| 6 | A refund that ends failed, or a pending one that later succeeds, is never shown to the owner, and the cancel / stop / client email they asked for never runs |
| 7 | A lost network reply marks a refund `failed` although Stripe may have made it; reopening the dialog or retrying "stop plan and refund" can send a second partial refund |

Owner rules that bound this work: cancelling a booking never touches payment. Here it is the reverse (the refund dialog optionally cancelling), and the cancel / stop stays the owner's explicit choice. It only runs once the money has actually gone back. Agents never move money, and nothing here adds a path that does.

No migration. Everything persists in `payment_refunds.metadata` (JSONB, NOT NULL DEFAULT `'{}'`, `20260828b_payment_refund_ledger.sql:66`).

---

## Table of Contents

1. [Item #5: cancel and stop only after the money went back](#item-5-cancel-and-stop-only-after-the-money-went-back)
2. [Item #7a: a lost reply is "unconfirmed", not "failed"](#item-7a-a-lost-reply-is-unconfirmed-not-failed)
3. [Item #7b: stop plan and refund, retried](#item-7b-stop-plan-and-refund-retried)
4. [Item #6: surface the outcome, and keep the owner's instruction](#item-6-surface-the-outcome-and-keep-the-owners-instruction)
5. [Files to create / modify](#files-to-create--modify)
6. [Task list](#task-list)
7. [Questions for SA](#questions-for-sa)
8. [SA Review Notes](#sa-review-notes)
9. [QA Testing Report](#qa-testing-report)
10. [Change History](#change-history)

Order of work: #5, then #7a (it adds the `refundId` on `IN_FLIGHT` that #6 needs), then #7b, then #6.

---

## Item #5: cancel and stop only after the money went back

### Root cause

`app/api/payments/refunds/route.ts:318-339`: on the whole-booking path (`scope: 'all'`, more than one payment), `stopPlanBehind` and `cancelBookingBehind` run whatever `group.succeeded` is. The comment right there (`:322-329`) says the cancel "must not run before the refund has actually succeeded". The single-payment path does it right: it returns at `:392-401` on any failure before reaching `:473` / `:499`.

The dialog then hides it: `RefundModal.tsx:1051-1052` throws on `!data.success` before it reads `booking_cancelled` / `plan_stopped`, so the owner sees only "0 of 2 payments were refunded" while the booking is in fact cancelled and the client emailed.

### Decision: all requested refunds succeeded, not "any money went back"

Run the stop and the cancel only when `group.succeeded === group.requested` (the existing `complete`; a `NOTHING_REMAINING` leg already counts as succeeded in `refundGroup`, `RefundService.ts:851-857`).

Why not "any refunded" (`refundedTotal > 0`):
- A part-refund plus a cancel tells the client "your booking is cancelled" while some of their money is still held. The route's own comment calls that the worse outcome.
- Stopping the plan over a part-failed refund is the pairing the single path's comment (`:467-472`) calls the worst: the client is owed money and can no longer pay through the plan.
- The owner keeps full control. The failed part can be retried by closing and reopening the dialog (C-1: the open dialog keeps one request id, so pressing again only replays the failure), and the cancel / stop then runs. Or the owner cancels the booking themselves. Nothing is decided for them.

The client email for the part that did go back is unchanged (`:302`, `refundedTotal > 0`): it states money that really moved.

### Fix

1. `route.ts` group path: compute `complete` before the follow-ups. When it is false, skip both, and add `follow_ups: 'not_run_refund_incomplete'` to `data` (or `'waiting_for_refund'` when no leg failed outright and at least one is `IN_FLIGHT`, see #6). The guard test `cancelBookingReachesTheServer.test.ts:53` matches `body.cancel_booking\s*\n?\s*\?\s*await cancelBookingBehind`, so the gate is written as `!complete ? null : body.cancel_booking\n ? await cancelBookingBehind(...) : null`, which still matches. The guard is not weakened.
2. Single path (`:392-401`): when `stop_plan` or `cancel_booking` was asked, add the same `follow_ups` field to the refusal body. Behaviour is unchanged; it is already correct. Only the report is added.
3. `RefundModal.tsx` (~`:1051`): before throwing, read `data.data?.follow_ups ?? data.follow_ups` and add one translated sentence to the error. For example: "The booking was not cancelled and the plan was not stopped, because the refund did not go through." Name only what was asked (booking, plan or both).

New copy (en, he, es, no em dash), in `lib/business-os/translations/{en,he,es}.ts`:
- `payments.refund.follow_ups_not_run_booking`, `..._plan`, `..._both`
- `payments.refund.follow_ups_waiting_booking`, `..._plan`, `..._both` ("The booking will be cancelled once Stripe confirms the refund.")

### Failing test

`app/api/payments/refunds/__tests__/aFailedWholeBookingRefundCancelsNothing.test.ts`. A behaviour test with these mocks: `getUser`, `RefundService` (`resolveRefundTargets` returns two ids, `refundGroup` returns `{ requested: 2, succeeded: 0, refundedTotal: 0 }`), `cancelBooking`, `cancelPlan`, `notifyRefund`, `syncBookingsForTransactions`, `recordNeedsYouReaction`, `AuditTrailService`, and `supabaseServer` (it returns a live plan for the booking). It sends a POST with `scope: 'all', cancel_booking: true, stop_plan: true, cancel_reason`.
- `expect(cancelBooking).not.toHaveBeenCalled()`: **fails today** (it is called once).
- `expect(cancelPlan).not.toHaveBeenCalled()`: fails today.
- `expect(body.data.follow_ups).toBe('not_run_refund_incomplete')`: fails today.
- Control case: `succeeded: 2 of 2` → `cancelBooking` called once. This passes today and must keep passing.

Plus one line in the same file, a source check that `RefundModal.tsx` reads `follow_ups` (fails today).

### Risks / rollback

- Risk: an owner used to "cancel anyway" now sees the booking stay. That is intended; the dialog says so in plain words.
- Rollback: revert the three files. No data is touched.

---

## Item #7a: a lost reply is "unconfirmed", not "failed"

### Root cause

`lib/payments/RefundService.ts:1395-1442`: the catch around `stripe.refunds.create` writes `status: 'failed'` for every throw, including a timeout or a dropped connection where Stripe may have made the refund. A `failed` row holds no budget (`refund_guard_before` counts `pending` + `succeeded`). `RefundModal.tsx:486-492` mints a new request id on each opening, so after close and reopen a second **partial** refund passes the guard (40 + 40 ≤ 100) and goes out. Today only the webhook corrects the first row, and refund webhooks are not delivered at present (R-10).

### Which errors count as "unknown outcome"

The brief says "no Stripe error code". I propose a sharper test and need SA to confirm it (Q-1): **Stripe definitely refused only when the error carries an HTTP `statusCode` in 400-499** (all `StripeCardError` / `StripeInvalidRequestError` / `StripeRateLimitError` / `StripeIdempotencyError` / auth / permission errors carry one). Everything else is unknown: `StripeConnectionError` (no status), `StripeAPIError` (5xx), a timeout, a plain thrown error.

Why not "no `code`": a Node socket error carries `code: 'ECONNRESET'`, which is not a Stripe answer. The existing test at `refundService.test.ts:691` throws exactly that, so a code-based rule would still mark a lost reply `failed`.

Consequence for existing tests: the fixtures at `refundService.test.ts:457, 564, 675, 725` throw `{ code: 'balance_insufficient' | 'card_declined' }` with no `statusCode`, which a real Stripe error always has. They get `statusCode: 400` / `402` added so they model a real refusal. Their assertions stay the same. The `:691` "A4-2 lost reply" case is rewritten: it now expects no `failed` write and `IN_FLIGHT`. SA please confirm the fixture change (Q-1).

### Fix

1. **Catch block**: on an unknown outcome, write nothing (the row stays `pending`, no Stripe id) and return `{ ok: false, code: 'IN_FLIGHT', message: UNCONFIRMED_MESSAGE, refundId: ledgerRow.id }`. Message: "We could not confirm this refund with Stripe. Do not refund again; it is being checked." A definite refusal keeps today's behaviour exactly (`failed`, `BALANCE_INSUFFICIENT` / `PROCESSOR_ERROR`).
2. **`IN_FLIGHT` carries `refundId`** (optional field on the failure result). This covers the Stripe-pending path at `:1484-1497` and the replay path at `:1129-1138`. #6 needs it to attach the owner's follow-ups to the right row.
3. **New `confirmPendingRefund(userId, transactionId, rowId)`** in `RefundService.ts`, the only place that settles an unconfirmed row without a webhook:
   - with a Stripe id: `stripe.refunds.retrieve(id, {stripeAccount})`
   - without one: `stripe.refunds.list({ payment_intent | charge, limit: 100 }, {stripeAccount})` and match `metadata.refund_row_id === rowId` (the key the create call already writes, `:1385`)
   - found → apply through the existing `applyStripeRefundState` compare-and-set and `nextLedgerRefundStatus`, the same transition table the webhook uses
   - not found and the row is older than 10 minutes → `failed`, `failure_code: 'not_created_at_stripe'` (the original request is long over; only our replay path reuses that key, and it reads the row first)
   - not found and younger, or Stripe unreachable → leave `pending`
   - never throws; on a move to `succeeded` / `failed` it calls the #6 follow-up settle
   - account from `resolveRefundAccount`, as `refund()` does
4. **A new refund on a payment with an unconfirmed one is refused.** At the start of `refund()`, before the ledger insert: if the transaction has an app row `pending` with no `processor_refund_id` under a different key, call `confirmPendingRefund` on it. If it is still unconfirmed, return `IN_FLIGHT` ("An earlier refund on this payment is not confirmed yet."). This is what actually stops the second partial refund; keeping the row `pending` alone does not, because the guard allows 40 + 40.
5. **Replay of a `pending` row with no Stripe id, older than 60 s** (`:1129`): call `confirmPendingRefund` first, then answer from the settled status (same three branches as today).
6. **Dialog opening** (`GET /api/payments/refunds`): for each target transaction with an unconfirmed row, call `confirmPendingRefund` before working out refundability. The owner reopening the dialog then sees the true remaining figure, with no webhook needed.

The reads for 4 and 6 go through a new `paymentRefundRepository.listUnconfirmed(userId, transactionId)`, scoped by `user_id` and `transaction_id` as the repository header requires.

### Failing tests (in `lib/payments/__tests__/refundService.test.ts`)

- "a lost reply leaves the row pending and answers IN_FLIGHT": `refunds.create` rejects with `Object.assign(new Error('Request timed out'), { type: 'StripeConnectionError' })`. Expect no `applyStripeRefundState` patch with `status: 'failed'`, and `result.code === 'IN_FLIGHT'` with `refundId`. **Fails today**: the patch is `failed` and the code is `PROCESSOR_ERROR`.
- "a second refund on a payment with an unconfirmed one is refused": the repository returns one unconfirmed row, and the Stripe list finds nothing (younger than 10 min). Expect `IN_FLIGHT` and `refunds.create` not called. **Fails today**: `create` is called.
- `confirmPendingRefund`: Stripe has the refund `succeeded` → CAS to `succeeded`; nothing found after 10 min → `failed`; Stripe throws → untouched. **Fails today**: the export does not exist.

### Risks / rollback

- Risk: an unconfirmed row blocks further refunds on that payment until it is confirmed. That is deliberate, but if Stripe is unreachable for a long time the owner is blocked. #6's Needs-you row says why.
- Risk: `refunds.list` on a payment with more than 100 refunds. Not realistic; logged if `has_more`.
- Rollback: revert `RefundService.ts`, the repository method and the test changes. Rows left `pending` by the new path can be settled by the existing manual reconciler.

---

## Item #7b: stop plan and refund, retried

### Root cause

- `components/payments/CancelPlanModal.tsx:154-163` posts no `client_request_id`. The route already accepts it (`app/api/payments/plans/[id]/cancel/route.ts:51, 95`) and passes it to `cancelPlan`.
- `lib/payments/cancelPlan.ts:219-232`: with no id, `refundGroup` mints a random group id (`RefundService.ts:787`), and the refund runs even when `alreadyStopped` is true. A double submit, or a retry after a timeout, stops nothing new and pays a partial `refund_amount` out a second time. A full refund is protected by Stripe's charge cap; a partial one is not.

### Fix

1. `CancelPlanModal.tsx`: one request id per opening, the same pattern as `RefundModal.tsx:486-492` (a `useRef` set when `isOpen` turns true, cleared on close). The hook sits above the existing `if (!isOpen) return null` at `:107`. Send it as `client_request_id` on the plans route only; the booking stop-plan route does not refund.
2. `cancelPlan.ts`: when `alreadyStopped && refundCollected && !input.clientRequestId`, skip the refund, log it, and return `refundSkipped: 'plan_already_stopped'`. With a request id the refund still runs. The same id replays every leg through the ledger's unique key (`${groupId}:${transactionId}`), so a retry of the same dialog returns the first outcome and moves no new money. A crash between stop and refund is still completed by the retry.
3. `CancelPlanModal.tsx`: when `data.data.refundSkipped` is set, show one translated line (`payments.plan.refund_skipped_already_stopped`, en/he/es): "The plan was already stopped, so no money was returned. Use Refund to return money."

The chat (`MutateExecutor.ts:1858`) and `stopBookingPlan.ts:159` never pass `refundCollected`, so they are unaffected. `stopPlanBehind` in the refunds route passes `refundCollected: false`, also unaffected.

### Failing tests

- `lib/payments/__tests__/cancelPlan.test.ts`, new case "an already-stopped plan with no request id does not refund again": plan `status: 'cancelled'`, `refundCollected: true, refundAmount: 50`. Expect `refundGroup` not called and `refundSkipped` set. **Fails today**: `refundGroup` is called once.
- Control: same with `clientRequestId: 'abc'` → `refundGroup` called with `clientRequestId: 'abc'`. Passes today.
- `components/payments/__tests__/cancelPlanSendsOneRequestId.guard.test.ts`: a source check that the plans-route body contains `client_request_id:` and that the id lives in a `useRef`. **Fails today.**

### Risks / rollback

- Risk: an owner who stopped a plan earlier and now wants a refund cannot get it through Stop plan without an id. In practice the modal always sends one after this fix, and the Refund dialog is the right place anyway.
- Rollback: revert the two files. No data.

---

## Item #6: surface the outcome, and keep the owner's instruction

### Root cause

- `app/api/stripe/webhook/route.ts:669-735` moves a ledger row to `succeeded` / `failed` / `canceled` and syncs the booking, and that is all. Nothing reads `payment_refunds.status IN ('failed','canceled')` or a stale `pending` to tell the owner. A grep of `lib/business-os/gaps` and `insight` finds nothing. The only place it shows is `RefundHistory.tsx:111-132`, inside a drawer.
- On `IN_FLIGHT`, `refunds/route.ts:392-401` returns before the client email, the booking cancel and the plan stop. Nothing remembers that the owner asked for them, so they never run.
- Refund webhooks are not delivered at present (R-10). So the design must not depend on them: it works from the in-app confirmation in #7a, and picks up webhooks for free once they arrive.

### Fix, part A: a Needs-you row, `refund_not_completed`

One new gap definition, following the `booking_refunded` pattern (`definitions.ts:2758`):
- `blocksOn: 'owner'`, `staleAfterHours: 0`, `action: null`. Report only, so there is no button that moves money. The owner acts in the payment's Refund dialog, and opening it runs the #7a confirmation.
- Rows, read through a new `paymentRefundRepository.listNeedingOwner(userId, sinceIso)` (user-scoped; 30-day window, limit 50):
  - `failed` or `canceled`, any source (app or webhook), so a late `refund.failed` after a success is caught
  - `pending` older than 1 hour: "Stripe has not confirmed this refund yet"
- Closes on its own (memory rule "a fixed issue never alerts again"): a later `succeeded` refund on the same transaction, or the transaction fully refunded, or 30 days old. "Not now" works as for every row (`gaps/hide`). No new route.
- Item: contact (from `payment_transactions.contact_id`, read through `PaymentRepository`; column to be verified with `business-os-schema-check` in Phase 2), amount and currency of the row (never summed), state (`failed` / `not confirmed`), and when the owner's follow-ups were held back (`follow_ups` from part B): "The booking was not cancelled."
- Ripple points (each a one-line entry): `GapId` in `types.ts`, `GAP_DEFINITIONS`, rank in `mostUrgent.ts` (2, beside `booking_refunded`), `reactionContext.ts` id set, a `case` and list entry in `needsYouPresenter.ts`, and keys `gaps.lead.say/why/kind/since/card.kind.refund_not_completed` in en/he/es. `NeedsYouCard.tsx` needs no change for an action-less row (to be confirmed in Phase 2; if it does, it is a display-only change).

### Fix, part B: keep the follow-ups and run them once

New module `lib/payments/refundFollowUps.ts`:
- `recordFollowUps(userId, transactionId, rowIds, followUps)`: called by the route when the refund answer is `IN_FLIGHT` (single path) or when the group has no outright failure but at least one `IN_FLIGHT` leg. Stored in `payment_refunds.metadata`:
  - the carrier (first in-flight row) holds `follow_ups: { state: 'due', notify_contact, cancel_booking, booking_id, stop_plan, cancel_reason, reason, waits_for: [rowIds] }`
  - the other in-flight rows hold `follow_up_carrier: <id>`
  - `notify_contact` is stored only if the email was not already sent for a succeeded part
- `settleFollowUps(userId, rowId)`: called when a row moves to a final status (by `confirmPendingRefund` in #7a and by the webhook).
  - Every `waits_for` row `succeeded` → **claim** with a compare-and-set on `metadata->follow_ups->>state = 'due'` → `'ran'`, then run the email, the plan stop and the booking cancel in the same order as the route. The outcome of each is written back to the carrier's metadata.
  - Any `waits_for` row `failed` / `canceled` → CAS `'due'` → `'dropped'`; the part A row shows "not cancelled".
  - At most once by construction, which is the right side to err on for an email and a cancellation. Never throws, so a webhook retry cannot loop on it.
- Plan stop and booking cancel call `cancelPlan` (`refundCollected: false`) and `cancelBooking` (`sender: 'owner'`, `cancelledBy: 'owner'`, `offerRebooking: false`) directly, mirroring the route's `stopPlanBehind` / `cancelBookingBehind`. The route's helpers are **not** moved, because guard tests pin `await cancelBooking({` and `cancelBookingBehind` inside `route.ts`. That is about 40 lines of deliberate duplication; SA to rule (Q-3).
- Two new narrow repository methods, `stashFollowUps` and `claimFollowUps`, because `StripeRefundStatePatch` is closed and cannot carry `metadata` (by design, A-2). Both are scoped by `user_id` and `transaction_id`.

Webhook: in `handleConnectRefund`, after an applied status change (`route.ts:707`, beside the existing `syncBookingsForTransactions`), add one call to `settleFollowUps(transaction.user_id, row.id)`. It goes through the new module, not the repository receiver, so `routerPlacement.guard.test.ts` `MONEY_ROW_CALLS` stays exact.

### Part C (SA decision, Q-2): the nightly sweep confirms stuck rows

Without webhooks, a Stripe-`pending` refund is only confirmed when the owner opens the dialog again. I propose one bounded pass in the existing nightly `stripe-settlement-gap` cron (`lib/payments/settlementGapCheck.ts`): up to 50 rows `pending` and older than 1 hour → `confirmPendingRefund`. Each row move is a CAS and the follow-up run is CAS-claimed, so overlapping runs cannot double anything. This follows the file's own "writes, and still is not a queue drain" stance. If SA wants it out of this fix, part A still shows the row and the dialog still confirms it.

### Failing tests

- `lib/business-os/gaps/__tests__/refundNotCompleted.test.ts`:
  - a `failed` app refund of ₪40 → `GAP_DEFINITIONS` has `refund_not_completed` and `find()` returns one item naming 40 ILS. **Fails today** (no definition).
  - a later `succeeded` on the same transaction → no item.
  - `pending` 2 hours old → item; `pending` 10 minutes old → none.
- `app/api/payments/refunds/__tests__/anUnsettledRefundKeepsTheOwnersInstruction.test.ts`: `refund()` answers `IN_FLIGHT` with `refundId: 'r1'`, and the body has `cancel_booking: true, notify_contact: true`. Expect `recordFollowUps` called with `{ cancel_booking: true, booking_id, notify_contact: true }` for `['r1']`, and `cancelBooking` not called. **Fails today** (nothing is recorded).
- `lib/payments/__tests__/refundFollowUps.test.ts`:
  - the carrier `due`, all waited-for rows `succeeded` → `cancelBooking` once, then a second `settleFollowUps` → still once (the claim returns count 0)
  - one row `failed` → state `dropped`, and neither `cancelBooking` nor `cancelPlan` is called

  **Fails today** (module absent).

### Risks / rollback

- Risk: a cancellation that runs hours after the refund, from a cron or webhook rather than the dialog. It is exactly what the owner asked for, recorded at the time; the activity and audit trail show it as the owner's.
- Risk: the gap read adds one query per Needs-you load. It is bounded (30 days, limit 50, index `idx_payment_refunds_user(user_id, created_at DESC)` exists).
- Rollback: remove the gap from `GAP_DEFINITIONS` (hides it at once), revert the route, webhook and module. Stored `metadata.follow_ups` keys are inert without the module. If any must be cleared, a guarded SQL script goes under `supabase/SQL Scripts/` for the owner to paste, never run by Dev.

---

## Files to create / modify

| File | Action | Item |
|---|---|---|
| `app/api/payments/refunds/route.ts` | modify | 5, 6B, 7a (GET confirm) |
| `components/payments/RefundModal.tsx` | modify | 5, 7a message |
| `lib/payments/RefundService.ts` | modify | 7a, 6B hook |
| `lib/repositories/PaymentRefundRepository.ts` | modify (4 narrow methods) | 7a, 6A, 6B |
| `lib/payments/cancelPlan.ts` | modify | 7b |
| `components/payments/CancelPlanModal.tsx` | modify | 7b |
| `lib/payments/refundFollowUps.ts` | create | 6B |
| `app/api/stripe/webhook/route.ts` | modify (one call) | 6B |
| `lib/payments/settlementGapCheck.ts` (+ deps) | modify, if SA approves Q-2 | 6C |
| `lib/business-os/gaps/{types,definitions,mostUrgent,reactionContext,needsYouPresenter}.ts` | modify | 6A |
| `lib/business-os/translations/{en,he,es}.ts` | modify | 5, 7a, 7b, 6A |
| Tests listed per item | create / modify | all |

None of these files has `console.*` (checked: count 0 in each of the route, modals, `RefundService`, `cancelPlan`, webhook, `definitions.ts`).

---

## Task list

- ✅ 1. #5: wrote `aFailedWholeBookingRefundCancelsNothing.test.ts`; failed on today's code
- ✅ 2. #5: follow-ups gated, `follow_ups` field, dialog sentence, copy en/he/es (C-1, C-2)
- ✅ 3. #7a: failing cases in `refundService.test.ts`, real SDK error classes (C-9)
- ✅ 4. #7a steps 1-4 (C-3, C-4, C-5) and the SQL template
- ✅ 5. #7b: `cancelPlan` case and modal guard
- ✅ 6. #6A (C-7)
- ✅ 7. `npx jest --clearCache` after every run
- ~~#6B, #6C, #7a steps 5-6~~: deferred by SA


## Phase 2 implementation record (2026-12-13)

Test-first per DEV_RULES. "Before" is the first failing assertion on today's code, run alone.

| Item | Failing test, before the fix | After |
|---|---|---|
| #5 | `aFailedWholeBookingRefundCancelsNothing.test.ts:115` `expect(cancelBooking).not.toHaveBeenCalled()`: received 1 call (also `:134`, `:153`; modal source check failed on `/follow_ups/`). 4 failed, 1 control passed | 5/5 pass |
| #7a step 1 (C-3, C-9) | `refundService.test.ts:1235` `expect(failedPatches()).toEqual([])`: a `failed` patch was written for `StripeConnectionError`, `StripeAPIError` 500, `StripeIdempotencyError` 409 and a plain `ECONNRESET` | pass |
| #7a step 4 (C-4, C-5) | the new refusal cases reached `refunds.create` (crashed at `RefundService.ts:1461` reading the mock's empty answer); C-5 "never made" failed at `:1322` (no settle of the earlier row) | pass |
| #7b | `cancelPlan.test.ts:416` `expect(refundGroupMock).not.toHaveBeenCalled()`: called once; `cancelPlanSendsOneRequestId.guard.test.ts:14,19,24,28` | pass |
| #6A | `refundNotCompleted.test.ts:82` `expect(definition).toBeDefined()`: undefined (7 more failed reading `count`) | 8/8 pass |

**What was built**

- **#5** `app/api/payments/refunds/route.ts`: the group path runs the stop and the cancel only when `succeeded === requested`, and says `follow_ups: 'not_run_refund_incomplete' | 'waiting_for_refund'`. The single path's refusal says the same when cancel or stop was asked. `RefundModal.tsx` adds one translated sentence to the error. The guard regex `body.cancel_booking\s*\n?\s*\?\s*await cancelBookingBehind` still matches.
- **#7a** `lib/payments/RefundService.ts`: `stripeDefinitelyRefused` (4xx except 409). An unknown outcome writes nothing, leaving the row `pending`, and returns `IN_FLIGHT` + `refundId`. `confirmPendingRefund` lists the payment's refunds on the connected account and matches `refund_row_id`: found → CAS to Stripe's status; not found after 10 min → `failed`/`not_created_at_stripe`; otherwise untouched. `refuseWhileUnconfirmed` runs before every new ledger insert. It skips the request's own key, so a replay still replays. If the earlier refund settles `failed` → carry on; `succeeded` → `NOT_REFUNDABLE` naming the amount (C-5); otherwise `IN_FLIGHT` naming amount and date and pointing to the Stripe dashboard, logged `warn`, `error` after 24 h (C-4). New `PaymentRefundRepository.listUnconfirmed` (scoped by `user_id` + `transaction_id`; the repository guard's query count went 4 → 5, its scoping check unchanged).
- **C-4 template** `supabase/SQL Scripts/20261213_settle_one_unconfirmed_refund.sql`: marks ONE named row `failed`, only if `pending` with no Stripe id, `ROW_COUNT = 1` or roll back. Not run.
- **#7b** `CancelPlanModal.tsx`: one id per opening in a `useRef`, cleared on close, sent as `client_request_id`. `cancelPlan.ts`: already stopped + refund asked + no id → `refundSkipped: 'plan_already_stopped'`, no refund. `plans/[id]/cancel/route.ts` passes `refund_skipped`; the modal shows one sentence.
- **#6A** `refund_not_completed`, report only. The read is in a new read-only `lib/repositories/RefundOutcomeReadRepository.ts`, not on the ledger writer whose per-payment scoping contract it cannot meet. The rule is in `lib/business-os/gaps/refundNotCompleted.ts`, and the registry entry, rank 2, the id set and a presenter case are in the existing gap files. Mechanism chosen for C-7: `source <> 'app'` OR `updated_at - created_at > 2 min`; `pending` over 1 h. Closes on a later succeeded refund on the same payment or a fully refunded payment; 30-day window. Rows whose payment has no `contact_id` are skipped with a `warn`.

**Copy added (en, he, es; no em dash):** `payments.refund.follow_ups_{not_run,waiting}_{booking,plan,both}`, `payments.plan.refund_skipped_already_stopped`, `gaps.{lead.say,lead.why,kind,since,card.kind}.refund_not_completed`, `gaps.card.refund_{asked,unconfirmed,failed,unconfirmed_next,failed_next}`, `gaps.context.refund_{failed,unconfirmed}`.

**Existing tests changed (approved by SA C-9):** the refusal fixtures in `refundService.test.ts` now throw the SDK's real classes with their status (`StripeInvalidRequestError` 400, `StripeCardError` 402). Their assertions are unchanged. The old A4-2 "lost reply, count 0" case now asserts that nothing is written and the answer is `IN_FLIGHT`. Its original point, the CAS keeping the webhook's `succeeded`, is kept as a new case on a definite refusal. The S3 pending case expects the new `refundId`.

**Neighbouring tests:**

| Run | Result |
|---|---|
| `app/api/payments` + `lib/payments/__tests__` + the two refund repository tests | 93 suites: 92 pass. **Correction (SA CR-1):** I ran only those two repository test files, not the whole `lib/repositories/__tests__` folder. That folder had one Fix B failure, `BusinessOsFinanceReadRepository.test.ts:359` (a header comment named the finance reader), now fixed. The one failure, `receivedMeansReceived.guard`, is on `moneyItems.ts`, a file edited in parallel by others; no file of this fix is involved |
| `lib/business-os/{gaps,briefing,translations,reactions}`, `components/business-os/{insight,__tests__}` | 118 suites, 1,618 tests, all pass |
| `lib/business-os/__tests__` | 1 failure, `ownerLanguageFirstFrame.guard`, about `app/business-os/layout.tsx` (edited in parallel by others); unrelated |
| `components/payments/__tests__`, `app/api/payments/plans`, `cancelPlan` | 22 suites, 270 tests, all pass |
| `app/api/stripe/webhook/__tests__/routerPlacement.guard` | pass (webhook untouched) |
| New `RefundOutcomeReadRepository.test.ts` | 5/5 |

`npx jest --clearCache` run after the last run.

**C-6 count, run read-only 2026-12-13** (service-role select, no write): `payment_refunds` with `status='pending' AND processor_refund_id IS NULL` = **0** (every age bucket 0); `pending` of any kind = 0. Nothing will be blocked at deploy. The owner should re-run the SQL above just before merge.

**Not touched (deferred by SA):** #6B, #6C, #7a steps 5-6, the webhook. No `console.*` in any touched file.


### CR fixes (2026-12-13)

| CR | Fix | Test |
|---|---|---|
| CR-1 | Reworded the `RefundOutcomeReadRepository.ts` header to "the finance read repository". The guard's allowlist is untouched | `BusinessOsFinanceReadRepository.test.ts`: 260/260 (failed before the reword) |
| CR-2 | `RefundFailure.refusal: { kind: 'unconfirmed' \| 'earlier_went_through' \| 'earlier_unconfirmed' \| 'earlier_processing', amount, currency, date }` set on the three #7a refusals. The single path passes `refusal` through. `RefundModal` says it from `payments.refund.refusal.<kind>` (en/he/es, amount via the dialog's `formatMoney`) and falls back to the server text. The English `message` is kept for the chat and the logs | 4 new cases in `refundService.test.ts` and 2 in `aFailedWholeBookingRefundCancelsNothing.test.ts`; all 6 failed first (`:1356`, `:1368`, `:1380`, `:1395`, route `:204`, modal `:211`), now pass |
| CR-3 | The SQL template now has BLOCK B: it marks the named row `succeeded` with the `re_...` id copied from the dashboard, plus `succeeded_at = now()`. It has the same guards (id, owner, `pending`, no Stripe id), refuses an id that does not look like `re_...`, and rolls back unless `ROW_COUNT = 1`. The header says to run exactly one block. Not run | n/a (SQL for the owner) |

**Runs after the CR fixes:** my tests, the refunds route folder and the whole `lib/repositories/__tests__` folder: 182 suites, 178 pass. The 4 failures are `AuditTrailRepository` (an `issue_report_admin` entity type), `AuthAccountRepository`, `adminReadMethods.guard` and `authAccountRepository.callers.guard`. All four are about issue-report and auth-account work being edited in parallel by others; none touches a Fix B file. `npx jest --clearCache` was run afterwards.

---

## Questions for SA

| # | Question | Dev proposal |
|---|---|---|
| Q-1 | Unknown outcome = no 4xx `statusCode`, rather than "no `code`"? Plus adding `statusCode` to four existing test fixtures so they model a real Stripe refusal | Yes: `ECONNRESET` has a code and is not Stripe's answer |
| Q-2 | Add the bounded refund pass to the nightly settlement sweep (part C)? | Yes, so pending refunds settle without webhooks or the owner reopening the dialog |
| Q-3 | Duplicate ~40 lines of the route's cancel / stop helpers in `refundFollowUps.ts`, or move them and update the two guard tests that pin them in `route.ts`? | Duplicate; keeps the guards as they are |
| Q-4 | Gap row with no button (`action: null`)? | Yes for launch; a "retry refund" button would need the R-16 request-id fix first |

---

## SA Review Notes

### SA Workplan Review

**Reviewed by SA, 2026-12-11**
**Status:** ✅ Approved with scope cut. Phase 2 may start on the in-scope items once conditions C-1 to C-9 are written into this plan.

Checked against the code: `refunds/route.ts:298-371` (group path) and `:392-401` / `:467-508` (single path), `RefundService.ts:787-880` (`refundGroup`), `:1110-1160` (replay), `:1366-1442` (create and catch), `:1484-1497` (Stripe pending), `cancelPlan.ts:207-246`, `CancelPlanModal.tsx:107-163`, `plans/[id]/cancel/route.ts:51,95`, `RefundModal.tsx:486-492,529,1044-1060`, both refund-route guard tests, and `refundService.test.ts:674-700`. The root causes for #5, #7a and #7b are exactly as described. The line numbers match.

#### Scope for launch

| Part | Verdict | Why |
|---|---|---|
| #5 | ✅ In | Small, local, and the guard tests still hold (2 × `await cancelBookingBehind(`, 2 × `await stopPlanBehind(`, cancel after `await refundGroup({`) |
| #7a steps 1-4 | ✅ In, with C-3 to C-6 | This is what stops the second partial refund. `confirmPendingRefund` is not a new pattern: `lib/business-os/boost/boostReconcilePass.ts` already does a read-only retrieve/list against Stripe, leaves the row alone on a transient error, and writes through a CAS |
| #7a step 5 (replay confirms) | ⬜ Deferred | Today's replay answer, `IN_FLIGHT`, is already safe. Step 4 settles the row on the next new request |
| #7a step 6 (GET confirms on open) | ⬜ Deferred, replaced by C-5 | It makes a read path call Stripe and write, and adds a Stripe round trip to every dialog opening. C-5 gives the same protection on the write path |
| #7b | ✅ In | Small and local |
| #6A Needs-you row | ✅ In, with C-7 | Uses the existing gap pattern (`booking_refunded`). It is the interim that keeps a stuck refund from being silent |
| #6B follow-ups stored and run later | ⬜ **Deferred** | See point 3 |
| #6C nightly pass | ⬜ **Deferred** | See Q-2 |

#### Numbered points

1. **#5 is right, and it follows the owner rules.** It cancels or stops only when `succeeded === requested`. A `NOTHING_REMAINING` leg counts as succeeded, so the dialog's cancel still works after a refund that went through, including a re-run over payments already refunded. Nothing new touches payment from a cancel, and nothing moves money on its own.
2. **#5 copy must not promise an in-place retry.** The plan says "the failed part can be retried from the same dialog". It cannot. The dialog keeps one request id while it is open (`RefundModal.tsx:487,529`), so pressing again replays the failed leg ("attempted before ... try again as a new refund", `RefundService.ts:1150-1160`). The owner has to close and reopen it. The copy and this plan's wording must say that. (C-1)
3. **#6B is deferred: it is a new pattern, and too much for launch week.** It stores the owner's instructions in JSONB and later runs a client email, a plan stop and a booking cancel from a webhook or cron, hours after the decision. It brings a new claim protocol on `metadata`, two new repository writers, a second copy of the cancel/stop helpers, and a webhook change, all on a path that today almost only fires after a timeout or a Stripe-pending refund. That is CLAUDE.md rule 7 territory, and a mistake in it emails a client or cancels a booking unasked. The **interim is safe and keeps the owner in charge.** When a refund is unconfirmed, the cancel, stop and email are not run (as today). The dialog says so in plain words. The #6A row keeps it visible until it settles, and the owner cancels by hand once it shows as refunded. (C-2)
4. **#7a step 1, the error rule (Q-1), is approved with one correction.** Treat **409 as unknown**. Stripe answers 409 `idempotency_key_in_use` when a request with the same key is still being processed, and the SDK's own retry can hit that. That outcome is not a refusal. So: refused = `statusCode` 400-499 except 409; everything else is unknown. (C-3)
5. **#7a step 4 can leave money in limbo, so it needs a way out.** If `confirmPendingRefund` cannot reach Stripe for the row (account disconnected, key or permission revoked), the row stays `pending` for good and every later refund on that payment is refused, manual ones included. Blocking is the right default, because the money may have moved. But it must never be silent or a dead end. (C-4)
6. **#7a step 4 must not move straight on to a new refund after it has just confirmed the earlier one as `succeeded`.** The owner was told "not confirmed, do not refund again". If they press again and the check now finds the first refund went through, sending the second one right away is the exact double refund this item exists to prevent. (C-5)
7. **Launch-day blocking.** Any row already in production that is `pending` with no `processor_refund_id` will block refunds on its payment from deploy onward. Most will settle on first contact through the 10-minute "not at Stripe → failed" rule, but this needs counting first. (C-6)
8. **#6A should not repeat what the owner was already shown.** A refusal the dialog showed on the spot (for example `balance_insufficient`) would appear again on Needs-you, which is noise. The row is for outcomes the owner did *not* see: `pending` older than 1 hour, and `failed` / `canceled` that arrived after the original request (from the webhook, from `confirmPendingRefund`, or a later `refund.failed` after a success). (C-7)
9. **#7b is approved.** The id is per opening and cleared on close, with the hook above `if (!isOpen) return null`. The server skips the refund only when the plan is already stopped and there is no request id. A retry with the same id replays every leg through `${groupId}:${transactionId}` and moves no new money. The chat, `stopBookingPlan` and `stopPlanBehind` pass no `refundCollected`, so they are untouched. One gap remains and is accepted: a *new* opening on an already-stopped plan, with refund ticked, is a fresh owner decision and refunds again (still capped by the ledger guard).
10. **R-10 is stated as fact here but is "verify" in the audit.** Whether the Connect endpoint gets `refund.*` events is a dashboard check. It is the cheapest high-value action for launch: if it is subscribed, Stripe-pending rows settle on their own through the existing CAS. Route it to DO under `env-change-protocol` (read-only check, done by the user). It does not block this fix. (C-8)
11. **Are the failing tests real reproductions? Yes, with two refinements.** The #5 route test drives the real handler with `refundGroup` mocked to 0 of 2 and asserts `cancelBooking` / `cancelPlan` are not called: a real reproduction. The #7a and #7b tests are real behaviour tests against `refund()` and `cancelPlan()`. The `RefundModal` / `CancelPlanModal` source checks are guards, not reproductions, which is acceptable for UI wiring. Refinements are in C-9.
12. **Other `IN_FLIGHT` consumers are fine.** `blocks/execute/route.ts:334` already treats `IN_FLIGHT` as "do not emit `refund.failed`", the refunds route maps it to 409 (`:161`), and `refundGroup` spends budget for an `IN_FLIGHT` leg (`:872`). Changing a lost reply from `PROCESSOR_ERROR` to `IN_FLIGHT` therefore makes those callers more cautious, never less.

#### Conditions for Phase 2

- **C-1** (#5): the `follow_ups` copy for "not run" tells the owner to close and reopen the dialog to retry the part that failed, or to cancel the booking themselves. No em dash; en/he/es.
- **C-2** (#5, #6B deferred): drop `recordFollowUps`, `settleFollowUps`, `stashFollowUps`, `claimFollowUps`, `refundFollowUps.ts`, and the webhook change from this fix. Keep `follow_ups: 'waiting_for_refund'`, but its copy must **not** say "will be cancelled once Stripe confirms". Say instead that the booking was not cancelled (or the plan not stopped) because the refund is not confirmed yet, and that the owner can do it once it shows as refunded. Apply the same to the single path's `IN_FLIGHT` answer when `cancel_booking` / `stop_plan` was asked. The `refundId` on `IN_FLIGHT` may stay (optional field, harmless) or be left out.
- **C-3** (#7a step 1): refused = `statusCode` 400-499 except 409. The `try` keeps wrapping only the `refunds.create` call (as today), so a pre-request failure is not classed as a Stripe answer.
- **C-4** (#7a step 4): when the earlier row cannot be checked, the refusal names it: the amount, the date, and "we could not check it with Stripe; look in your Stripe dashboard". It is logged at `warn` with `refundId`, and at `error` once the row is older than 24 h. Ship a guarded template under `supabase/SQL Scripts/` that the owner pastes to mark **one named row** `failed` after checking Stripe. It must have an exact `ROW_COUNT = 1` check and only touch `status='pending' AND processor_refund_id IS NULL`. Dev never runs it.
- **C-5** (#7a step 4): if `confirmPendingRefund` moves an earlier row to `succeeded` during this request, return a refusal ("An earlier refund of X on this payment went through. Check the amount and submit again.") and do not call Stripe. If it moves to `failed`, carry on with the new refund. Add a test for each branch.
- **C-6** (pre-deploy): before merge, the owner runs a **read-only** count of `payment_refunds` with `status='pending' AND processor_refund_id IS NULL`, grouped by age bucket. Dev writes the query in the plan and does not run it against production. If any row is older than 24 h, settle it before deploy, using C-4's template after a Stripe dashboard check.
- **C-7** (#6A): limit "failed / canceled" to outcomes the owner did not see in the dialog (point 8). Dev picks a mechanism that can be tested, for example `source <> 'app'` OR `failure_code = 'not_created_at_stripe'` OR the final status written more than 2 minutes after `created_at`, and records the choice here. Never sum amounts across currencies; each item shows its own. Remove the "follow-ups held back" clause (that data no longer exists without #6B). Run `business-os-schema-check` on `payment_transactions.contact_id` **before** writing the read, not during Phase 2 testing.
- **C-8**: TL routes the R-10 subscription check to DO (`env-change-protocol`, read-only check done by the user). It does not block this fix.
- **C-9** (tests): build the #7a fixtures from the SDK's real error classes (`Stripe.errors.StripeConnectionError`, `StripeCardError` with `statusCode: 402`, `StripeAPIError` with `statusCode: 500`, `StripeIdempotencyError` with `statusCode: 409` → unknown). Then the rule is tested against the shapes Stripe actually throws, not hand-built objects. When `:691` is rewritten, keep its original point, "the CAS keeps the webhook's `succeeded`", as a separate case on a **definite refusal** (count 0 → info, no second write), so that coverage is not lost.

#### Answers to the Dev's questions

| # | Answer |
|---|---|
| Q-1 4xx = refused | **Yes, except 409** (C-3). Agree that `code` is the wrong test: `ECONNRESET` is not Stripe's answer. The fixture change is approved and should use the real SDK error classes (C-9) |
| Q-2 nightly pass | **Not for launch.** It is a cron that calls Stripe and writes, added in launch week. Without #6B its only job is clearing rows early, and the Needs-you row plus the check on the next refund already cover that. If the R-10 check (C-8) shows refund webhooks are *not* subscribed, raise it as its own follow-up after launch, modelled on `boostReconcilePass` |
| Q-3 ~40 duplicated lines | **Moot now (#6B deferred).** When #6B comes back: **do not duplicate.** Move the cancel/stop helpers into one shared module and update the two guard tests to pin the call site and its order instead of the file. Two copies of "cancel a booking after a refund" will drift, and the drift would be in client emails |
| Q-4 no retry button | **Agreed.** Report only (`action: null`). A button that moves money from a card needs R-16 (request id per attempt) first, and is a separate owner-facing decision |

#### Approval
[x] Workplan approved with scope cut: #5, #7a steps 1-4, #7b, #6A, under conditions C-1 to C-9. #7a steps 5-6, #6B and #6C are deferred to a follow-up workplan after launch.

### SA Code Review

**Code Review by SA, 2026-12-13**
**Status:** 🔄 Fix Required (three small items, CR-1 to CR-3; nothing in the money logic itself)

Reviewed Fix B's files only: `refunds/route.ts`, `RefundModal.tsx`, `RefundService.ts`, `PaymentRefundRepository.ts`, `RefundOutcomeReadRepository.ts`, `cancelPlan.ts`, `CancelPlanModal.tsx`, `plans/[id]/cancel/route.ts`, `gaps/{refundNotCompleted,definitions,types,mostUrgent,reactionContext,needsYouPresenter}.ts`, the Fix B keys in `translations/{en,he,es}.ts`, the C-4 SQL template and the new tests.

**Runs (targeted, read-only):** Fix B tests and neighbours: 46 suites, 614 pass. The 3 failures are `everyGapCanSayItsName` for `plan_ended_unclear`, which is Fix A. Scoped `tsc` finished with no OOM. Fix B files are clean. The only hits are `needsYouPresenter.ts:3185` (`plan_ended_unclear`, Fix A) and the known `recordPlanPeriod.ts:257`. After that, `npx jest --clearCache` was run. The repository folder run shows one Fix B failure (CR-1).

#### Conditions

| # | Verdict |
|---|---|
| C-1 | ✅ The "not run" copy says close and reopen to retry, or do it yourself. Present in en, he and es |
| C-2 | ✅ The "waiting" copy never promises a later cancel. The single path's `IN_FLIGHT` gives `waiting_for_refund`. No #6B code |
| C-3 | ✅ `stripeDefinitelyRefused` treats 400-499 except 409 as a refusal. The `try` still wraps only `refunds.create` |
| C-4 | ⚠️ Message, `warn` log and `error` after 24 h are all done. The SQL template has the right guards. The way out is incomplete: see CR-3 |
| C-5 | ✅ `succeeded` refuses and does not call Stripe. `failed` carries on. Both are tested |
| C-6 | ✅ Query is in the plan. Process note: Dev ran it against production (read-only select), which C-6 said not to do. No harm done; noted for next time |
| C-7 | ✅ Uses `source <> 'app'` OR `updated_at - created_at > 2 min`, and `pending` over 1 h. Amounts are never summed. Rows with no contact are skipped with a `warn` |
| C-8 | n/a (TL → DO) |
| C-9 | ✅ Fixtures are the SDK's real classes, from `jest.requireActual('stripe').errors`. The CAS-keeps-`succeeded` case is kept on a definite refusal |

#### What the brief asked to verify

| Check | Result |
|---|---|
| A stuck `pending` is never silent and has a way out | Needs-you after 1 h. The refusal names amount and date. The SQL template covers "not at Stripe". Gaps: CR-3, and finding 4 (after 30 days) |
| No legitimate refund blocked | ✅ Manual and cash refunds are written `succeeded` and never appear in `listUnconfirmed`. An earlier `succeeded` row (it has a Stripe id) does not block. A full refund only resolves the remaining amount. A replay of the same key skips its own row |
| Stripe check is read-only at Stripe | ✅ Only `refunds.list` is called, on the row's own connected account. The single DB write is the existing CAS `pending/null → …`. It never throws |
| Dialog's cancel booking after a successful refund | ✅ The single path is unchanged. The group path runs it when `succeeded === requested`, and `NOTHING_REMAINING` counts as succeeded. The control test passes. The guard regex still matches |
| Stop-plan request id is per opening | ✅ Held in a `useRef`, cleared while closed, set above the early return. Sent on the plans route only |
| `RefundOutcomeReadRepository` scoped by `user_id` | ✅ Both reads use `.eq('user_id', userId)`. Service-role use is documented |
| Pino, no `console.*`, no em dash in copy | ✅ The one em dash in the diff is in a comment that was moved, not new copy |
| Owner rules | ✅ Cancelling never touches payment. The gap is `action: null`. No agent path moves money |
| Race: two requests on one payment | ✅ Safe. The second request's check can settle the first request's row. The first request's own write then hits count 0, logs it and still answers from Stripe's reply |

#### Code Review Comments

1. **CR-1, `lib/repositories/RefundOutcomeReadRepository.ts:12`**, Priority: High (red test). `lib/repositories/__tests__/BusinessOsFinanceReadRepository.test.ts:359` checks which files contain the text `BusinessOsFinanceReadRepository`. The new file names it in a header comment, so that guard fails. **Fix: reword the comment** (for example "the same reasoning as the finance read repository (SA-F2)"). **Do not add it to the guard's allowlist.** That list names the files that use the finance reader, and this file does not import or call it. The Phase 2 record says the repository tests passed. Correct that line.
2. **CR-2, `lib/payments/RefundService.ts:233`, `:1051`, `:1067`**, Priority: Medium. Three new owner-facing messages are English only: `UNCONFIRMED_MESSAGE`, the C-5 refusal and the C-4 refusal. The dialog shows them word for word, so a Hebrew-speaking owner reads the most important line in English. DEV_RULES requires en, he and es. **Fix:** in the refusal, also return a small structured reason, for example `{ kind: 'unconfirmed' | 'earlier_went_through' | 'earlier_unconfirmed' | 'earlier_processing', amount, currency, date }`. Pass it through the route, and have `RefundModal` translate it from new `payments.refund.*` keys in en, he and es. Fall back to the server text. The English strings may stay for the chat and logs.
3. **CR-3, `supabase/SQL Scripts/20261213_settle_one_unconfirmed_refund.sql`, "BEFORE RUNNING" step 2**, Priority: Medium. If Stripe **did** make the refund but the app cannot reach Stripe, the template says "tell the developer". The payment then stays blocked with no owner path. That is the dead end C-4 rules out. **Fix:** add a second guarded block in the same file, or a sibling file. It sets `status='succeeded'`, `processor_refund_id = '<re_… from the dashboard>'` and `succeeded_at = now()`, with the same guards (one id, owner, `pending`, `processor_refund_id IS NULL`) and `ROW_COUNT = 1`. The ledger triggers then recompute the totals and the booking as they do for a webhook.

#### Optimisation Suggestions (non-blocking; carry to the post-launch follow-up)

4. `RefundOutcomeReadRepository.ts:72`: the 30-day window uses `created_at` for every status. A `pending` row that never settles drops off Needs-you after 30 days while it still blocks refunds. The refusal still names it when the owner tries. Exempt `pending` from the window. No row can reach that age in the first month after launch.
5. `RefundService.ts:1012`: on CAS count 0 (a webhook settled the row first), the function answers `unknown`. The owner then reads "we could not check it with Stripe", and a webhook `succeeded` skips the C-5 message. Re-read the row and return its status instead.
6. `RefundService.ts:912`: a capped whole-booking refund spends budget on an `IN_FLIGHT` leg even when that leg was only blocked by an earlier row and moved nothing. This errs toward returning less, which is the safe side. Name it in the follow-up.
7. `gaps/definitions.ts:4829-4842`: the new definition was inserted between `heldForApproval`'s JSDoc and `heldForApproval`, so that comment now sits above `refundNotCompleted`. Move it back.
8. Stripe-pending rows that already have a Stripe id are outside both `confirmPendingRefund` and the template. Without refund webhooks (R-10) they settle only by hand. They do show on Needs-you and do not block. C-8 matters for exactly this.

#### Code Approved for QA: No. Yes once CR-1 to CR-3 are fixed. CR-1 is a one-line comment change. CR-2 and CR-3 are small, and the money logic does not change.

## QA Testing Report

_(QA to fill.)_

## Commit Info

_(RM to fill.)_

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Phase 1 workplan for audit items #5, #6, #7 (R-2, R-3, R-4, R-6) |
| 2026-12-11 | SA workplan review | Approved with scope cut: #6B, #6C, #7a steps 5-6 deferred; conditions C-1 to C-9 |
| 2026-12-13 | Phase 2 | #5, #7a steps 1-4, #7b, #6A built test-first under C-1 to C-9; C-6 count = 0 |
| 2026-12-13 | SA code review | Fix Required: CR-1 (finance guard text match), CR-2 (refusal copy he/es), CR-3 (SQL way out when Stripe did refund); 5 non-blocking suggestions |
| 2026-12-13 | SA CR fixes | CR-1 comment, CR-2 structured refusal + en/he/es, CR-3 SQL block B |

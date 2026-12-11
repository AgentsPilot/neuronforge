# Workplan: Invoice Reminders Never Early

> **Last Updated**: 2026-12-09

## Overview

A client must never be chased about an invoice they still have days to pay. The owner asked for a sparse schedule once and it never took effect, because the code default was only a fallback and every business profile carries the old column defaults. This workplan makes the schedule real for every business, makes the code, the database and the owner-facing copy state it from one source, and adds a send-time check so a reminder can never go out before its day even when the due date moved after it was scheduled.

**Developer:** Dev
**Branch:** `fix/one-chat-stack` (the folder's current branch; RM decides the shipping branch, this work is uncommitted)
**Status:** Code Complete (tests written, not run, per the owner's standing rule; QA runs them)

## Table of Contents

1. [The schedule (owner decision, final)](#1-the-schedule-owner-decision-final)
2. [Findings](#2-findings)
3. [Decisions](#3-decisions)
4. [Changes](#4-changes)
5. [Files](#5-files)
6. [Migration flow for the owner](#6-migration-flow-for-the-owner)
7. [Rollback](#7-rollback)
8. [Tests](#8-tests)
9. [Found, not changed](#9-found-not-changed)
10. [SA Review Notes](#sa-review-notes)
11. [QA Testing Report](#qa-testing-report)
12. [Commit Info](#commit-info)

---

## 1. The schedule (owner decision, final)

Superseded once: the first round shipped `[3,7,14]`; the owner's final decision (D10) is below.

| Day (relative to due date, business calendar) | Who | What |
|---|---|---|
| -3 | chaser | One friendly "due soon" note |
| 0 | chaser | The due-day note, unchanged |
| +3, +7 | chaser | Overdue reminders, then the chaser stops |
| +8 onward | collection agent (if installed) | One message a week per client, everything still owed |

Across all senders: no two emails about invoices to the same client within 3 calendar days (the pre-send gate). So when the chaser wrote on day 7, the agent's first message lands on day 10, or on the agent's next run after day 10 (R6: day 10 exactly for a daily agent; a weekly agent's next run). Nothing on day -1. Nothing about lateness before the due date has passed on the business's calendar.

**What the spacing does to each step (R3, pending the owner's confirmation at diff review):** overdue steps (days 3 and 7) pushed by the spacing are **deferred, never dropped**. The day -3 "due soon" note and the due-day note pushed past their own day by the spacing are **dropped**, and the next step carries the chase ("due today" two days late would be wrong). Example: invoice A was chased on day X and invoice B's due-day note falls on X+1; it waits to X+3, is past its day, and is cancelled; B's first message is its day-3 overdue note.

---

## 2. Findings

| # | Finding | Where |
|---|---|---|
| F1 | The schedule never changed. `DEFAULT_REMINDER_CONFIG` (`[3]` before, `[3,7,14]` after) is only a fallback; `getUserReminderConfig` reads `business_profiles.payment_reminder_days_before` / `payment_overdue_reminder_days`, and every production row holds the column defaults `{3,1}` / `{1,3,7}` (from `20260723_enhance_payments.sql`). Clients get -3, -1, 0, +1, +3, +7. No UI writes these columns; `updateUserReminderConfig` has no caller. | `lib/services/PaymentReminderService.ts`, `lib/payments/overdueMilestones.ts` |
| F2 | Owner-facing copy states the old schedule ("days 1, 3 and 7") in en/he/es; the Hebrew lines address the reader as "אתה שולח" (gendered). | `lib/business-os/translations/{en,he,es}.ts` |
| F3 | Pre-due rows are written when an invoice is raised; `dispatchReminderRow` re-reads the invoice but never checks that the row still fits the CURRENT due date. A due date moved later leaves a "due soon" or "due today" row firing early. Overdue rows are not re-checked against the current due date either. | `PaymentReminderService.dispatchReminderRow` |
| F4 | The new-invoice dialog pre-fills today + 30 and `net_30`, ignoring `business_profiles.invoice_payment_terms_days`, and computes the date with `toISOString()` (UTC), which can land a day early for a business east of UTC. | `components/payments/InvoiceModal.tsx` |
| F5 | The gate input `daysPastDue` in `dispatchReminderRow` was a UTC-instant subtraction, not the business calendar. | `PaymentReminderService.dispatchReminderRow` |
| F6 | Pending `upcoming_due` rows already scheduled at day -1 under the old defaults would still send after the migration. | `payment_reminders` (data) |

---

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | One module, `lib/payments/reminderSchedule.ts`, owns both defaults (`DEFAULT_DAYS_BEFORE_DUE = [3]`, `DEFAULT_OVERDUE_DAYS = [3, 7]`) and the spacing floor (`CLIENT_INVOICE_EMAIL_SPACING_DAYS = 3`). `overdueMilestones.ts` re-exports `DEFAULT_OVERDUE_DAYS`. | One source; nothing imports two copies. |
| D2 | `getUserReminderConfig` keeps a stored value as authoritative. An empty array now falls back to the default too, matching every other reader. Evidence: pre-check info row 11 (SA C2; stop and ask the owner if not 0). | A future owner setting would write these columns. |
| D3 | Migration `20261157` sets both column defaults to `{3}` / `{3,7}` and rewrites only rows still holding EXACTLY the old defaults. | Owner's schedule for every business without trampling a real preference. |
| D4 | The send-time check is a pure function (`reminderTiming`) called in `dispatchReminderRow`, after the "still owed" checks and before the pre-send gate. | Single choke point; unit-tested directly. |
| D5 | Early rules apply to every sender, the owner included. An early pre-due row is moved to its right day. | "Never early". |
| D6 | Stale rules, automatic senders only: a "due soon" note goes ONLY on its own day (SA S1); a "due today" note only on the due day; a pre-due day no longer on the list is cancelled; an overdue row is dropped once it would reach the next milestone's day, or for the last milestone once it is more than 3 days past it (SA S2, see D11). | No consecutive-day pairs; the next step carries the chase. |
| D7 | Copy keeps the days as literals; the guard compares them against the constants per language. | Same no-drift guarantee with a small diff. |
| D8 | The invoice PUT realigns pending pre-due rows when `due_date` is sent (non-fatal). Counts only rows that really moved (SA S6). | Keeps the queue truthful between edit and send. |
| D9 | The dialog pre-fills from `invoice_payment_terms_days` and the business timezone; the owner's pick wins. | Business calendar is the authority. |
| **D10** | **Owner decision (final): overdue days `[3, 7]`, the chaser stops; the collection agent takes over from day 8; no two invoice emails to one client within 3 calendar days, whichever sender.** `AGENT_TAIL_STARTS_AFTER_DAYS` is now derived from `DEFAULT_OVERDUE_DAYS` (7), so the agent's start cannot drift from the chaser's last milestone in code; the guard pins the plan's `"days": -7` and `tailBoundary` to it. The spacing is held once, at `preSendGate` step 3a, for `invoice_chase`: after ownership, before checks and claim; it refuses with `defer: true` and `notBefore` (08:00 business time on the first allowed day). The chaser reschedules its claimed row there (attempt given back); the agent's run reports `deferred` and its next run picks the invoice up. The gate itself drops nothing, but the send-time timing check then judges the moved row on its new day: **overdue steps survive a spacing move (deferred, never dropped); a "due soon" or due-day note pushed past its own day is dropped, and the next step carries the chase** (R3, owner to confirm). Calendar days on the business clock, not hours, so the chaser's own -3, 0, 3 steps are not pushed by send-window drift. A read error defers, and so does a throw (fail closed, SA re-review R1: `client_spacing_unreadable`, logged with `logger.error`). **Accepted residuals:** R4, the spacing read is not atomic with the claim, so two different senders running at the same instant for the same client (the chaser drain and an agent run) can both pass; rows inside one drain run are sequential and the first writes its claim before sending; closing it needs a per-contact lock in `claim_client_send`, not worth it now. R5, an invoice with no `contact_id` (only `client_email`) is not spaced; the chaser cannot send one, `sendInvoiceChase` can; follow-up: key the spacing on the recipient email. | With `[3,7,14]` the agent was pushed to day 15 while its plan selected from day 8. |
| D11 | SA S2 implemented with a different bound than "milestone + 1": an automatic overdue row is refused once it would reach the next milestone's day, or for the last milestone once it is more than 3 days late. | "+1" would drop rows the spacing legitimately moved by 2 or 3 days, which the owner ruled must be deferred; the spacing itself now prevents the S2 consecutive-day case. |
| D12 | Owner-initiated sends (the chase button, a held-send release) are never blocked by the spacing: the gate returns at step 1 for `sender === 'owner'`. Their `owner` row counts toward the next automatic send's spacing. | The press is the approval (J-R8); never a silent block. |
| D13 | A held-send release refused by the timing check is reported `not_open:not_due_yet` with its own copy, not `invoice_paid` (SA item c). | The owner must not read "paid" for an unpaid invoice. |
| D15 | SA re-review round: the spacing fails closed on a throw (R1; shared gate test doubles gained `lastSendToContact`); the agent's history read moved to `PaymentReminderRepository.findRecentOverdueForClient` (A-R1: user-scoped, newest first before the limit); `AGENT_TAIL_STARTS_AFTER_DAYS = Math.max(...DEFAULT_OVERDUE_DAYS)`; the chat `invoices.remind` path passes `askedByAPerson: true` for an owner's press. | SA re-review conditions and nits. |
| D14 | Server due dates count terms from the business date (`dueDateKeyForTerms(days, zone)`) at quote acceptance (first stage, invoice, its reminders) and manual stage billing (SA item a). An unreadable zone is UTC, as before. | An invoice raised 00:00 to ~03:00 Israel time was due a day short of its terms. |

---

## 4. Changes

| # | Change | Task |
|---|---|---|
| C1 | `lib/payments/reminderSchedule.ts`: defaults `[3]` / `[3,7]`, spacing constant, `calendarDaysBetween`, `nextAllowedInvoiceEmailDay`, `clientReminderDays`, `reminderTiming` (S1, S2/D11), `formatDayList`. | ✅ |
| C2 | `overdueMilestones.ts` re-exports `DEFAULT_OVERDUE_DAYS`; comments updated. | ✅ |
| C3 | `PaymentReminderService`: defaults from the module; empty-list fallback; timing check with `overdueDays`; `notYet` flag; drain reschedules early rows (counted only when moved) and spaced rows (gate `notBefore`); `realignPendingReminders` counts only real changes; comments brought to the final schedule. | ✅ |
| C4 | `PaymentReminderRepository.reschedule` returns the moved-row count. | ✅ |
| C5 | Invoice PUT calls `realignPendingReminders` when `due_date` is sent. | ✅ |
| C6 | Copy: 5 keys x 3 languages state "3 and 7"; `insight.cash_ar_overdue.description` names day 8 for the agent; `automation.chase_invoices_hint` promises the per-client 3-day spacing and is gender-neutral in Hebrew (SA C3); new `held.notOpenAnyMore.notDueYet`. | ✅ |
| C7 | `InvoiceModal` pre-fill (terms + business timezone); `dueDateKeyForTerms` in `paymentTerms.ts`; deps comment (SA section 5 nit). | ✅ |
| C8 | Migration `20261157` (`{3}` / `{3,7}`), rollback, pre-check (info row 11, SA C2), checker; header notes updated_at (S8) and the day -1 rows (C4); `.gitattributes` LF lines (C1). | ✅ |
| C9 | `preSendGate` step 3a client spacing; `ClientSendDecisionRepository.lastSendToContact`. | ✅ |
| C10 | `senderOrder.AGENT_TAIL_STARTS_AFTER_DAYS` derived from the last overdue day. | ✅ |
| C11 | Held-send release: `not_due_yet` reason, card copy. | ✅ |
| C12 | `ProposalAcceptanceService` / `PaymentStageBillingService` server due dates on the business calendar. | ✅ |
| C13 | Comments quoting 1/3/7 or 14 updated across lib/, app/, components/ (outside the meeting Developer's files). | ✅ |
| C14 | Tests (section 8). | ✅ |

---

## 5. Files

| File | Action |
|---|---|
| `lib/payments/reminderSchedule.ts` | create |
| `lib/payments/overdueMilestones.ts`, `lib/payments/paymentTerms.ts` | modify |
| `lib/services/PaymentReminderService.ts` | modify |
| `lib/repositories/PaymentReminderRepository.ts`, `lib/repositories/ClientSendDecisionRepository.ts` | modify (additive methods) |
| `lib/business-os/jobs/preSendGate.ts`, `lib/business-os/jobs/senderOrder.ts` | modify |
| `lib/business-os/held/releaseHeldSend.ts`, `components/business-os/insight/HeldSendCard.tsx` | modify |
| `lib/services/ProposalAcceptanceService.ts`, `lib/services/PaymentStageBillingService.ts` | modify |
| `app/api/payments/invoices/[id]/route.ts` | modify |
| `components/payments/InvoiceModal.tsx` | modify |
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | modify |
| `lib/business-os/automations/agents/chaseOverdueInvoices.steps.json` | modify (description only; the live plan is in the database) |
| Comments: `automations/catalog.ts`, `automations/types.ts`, `gaps/coverage.ts`, `CashBookingUnpaidDetector.ts`, `cancelQuoteStages.ts`, `BookingLifecycleService.ts`, `bosCronJobs.ts`, `app/api/cron/payment-reminders/route.ts`, `app/api/business-os/proposals/[id]/stop-payments/route.ts`, `InsightAdvisorCard.tsx` | modify |
| `supabase/migrations/20261157_invoice_reminder_schedule_defaults.sql`, `supabase/SQL Scripts/20261157_..._rollback.sql`, `scripts/precheck-invoice-reminder-schedule-defaults.sql`, `scripts/check-invoice-reminder-schedule-defaults-migration.sql`, `.gitattributes` | create / append |
| Tests: see section 8 | create / modify |

---

## 6. Migration flow for the owner

Timing (supabase-ops section 4, case 1): neither order breaks anything. **Apply in the same sitting as the merge and deploy** (SA C4): queued day -1 "due soon" rows stop only when BOTH the migration (the list loses 1) and the new code (the send-time check cancels a day no longer on the list) are live. Old code before the deploy still sends them; new code before the apply still sees 1 on the list. Only after SA review and the owner's diff approval. DO adds a `## Environment changes` section per `env-change-protocol` before the apply.

| # | Step | Who |
|---|---|---|
| 1 | Run `scripts/precheck-invoice-reminder-schedule-defaults.sql` in the read-only wrapper. Rows 1 to 4 must be `ok` (rows 5 to 11 are info). **Row 11 (profiles holding an empty list) must be 0, or ask the owner before the apply.** | Main session / DO |
| 2 | Run `scripts/check-invoice-reminder-schedule-defaults-migration.sql` once BEFORE the paste: rows 1 to 4 must read `FAIL`. | Main session / DO |
| 3 | Owner pastes the full contents of `supabase/migrations/20261157_invoice_reminder_schedule_defaults.sql` into the SQL editor of the production Supabase project and runs it once. | Owner |
| 4 | Run the checker again: rows 1 to 5 `ok`, rows 6 and 7 info (7 rows). Its output goes in the change record (SA C5); QA confirms one live profile reads `{3}` / `{3,7}`. | Main session / DO / QA |
| 5 | Advisors before/after; change record per `env-change-protocol`. | Main session / DO |

---

## 7. Rollback

`supabase/SQL Scripts/20261157_invoice_reminder_schedule_defaults_rollback.sql` restores the column defaults `{3,1}` / `{1,3,7}` and moves rows holding exactly `{3}` / `{3,7}` back. Caveat: a row that already held the new value before the apply is moved too; pre-check info rows 8 and 9 report that count (expected 0). The timestamp trigger stamps updated_at again. After a rollback, the checker's rows 1 to 4 read `FAIL` again. Rolling back the code alone is safe: the old code reads whatever the row holds.

---

## 8. Tests

Written, not run (owner rule). QA runs them.

| Test | Proves |
|---|---|
| `lib/payments/__tests__/reminderScheduleIsOneSchedule.guard.test.ts` | Newest migration defaults = code defaults (fails on an unparseable default form, SA S3; no file-name pin, S4); the service reads both constants; the agent's start (`AGENT_TAIL_STARTS_AFTER_DAYS`, the plan's `"days": -7`, `tailBoundary`) equals the last overdue day; the spacing floor exists at the gate and the chaser reschedules on it; copy states 3 and 7 and day 8; hint promises the per-client spacing, Hebrew gender-neutral; no consecutive chaser days. Negative fixtures for each. |
| `lib/payments/__tests__/reminderTiming.test.ts` | Pure timing rules incl. S1 (late "due soon" dropped) and S2/D11 (stalled overdue rows). |
| `lib/business-os/jobs/__tests__/clientSpacing.test.ts` | Gate spacing: agent waits 3 days after the chaser's day 7 (`notBefore` 08:00 Jerusalem), chaser is held too, 3 calendar days passes despite hour drift, owner never blocked, unreadable history defers, only `invoice_chase` is spaced, no claim written on a deferral. |
| `lib/services/__tests__/PaymentReminderService.neverEarly.test.ts` | Through `dispatchReminderRow`: early rows moved, late "due soon" dropped, overdue waits for the due date; drain reschedule counted only when moved (S5); spaced row moved to `notBefore`, not closed; `notYet` set on timing refusals and not on settled ones. |
| `lib/services/__tests__/serverDueDateUsesBusinessCalendar.guard.test.ts` | Item a: no `dueDateFromTerms` left at the four server sites; 23:30 UTC Jerusalem case. |
| `components/payments/__tests__/invoiceDueDateUsesBusinessTerms.guard.test.ts` | Dialog pre-fill from terms and business timezone. |
| Updated for the new default: `jobs/__tests__/senderOrder.test.ts`, `jobs/__tests__/preSendGate.test.ts`, `gaps/__tests__/invoiceOutOfReach.test.ts`, `CashRevenueAtRiskDetector.test.ts`, `PaymentReminderService.spacing.test.ts`, `PaymentReminderService.settledGuard.test.ts` (clock pinned). | |

---

## 9. Found, not changed

| Item | Owner / why |
|---|---|
| `lib/services/InsightActionDispatchService.ts` ~651-701: `sendInvoiceChase` keeps a 7-day per-client cooldown read off `payment_reminders` (it sees the chaser's sends), so in practice the agent's first statement after a day-7 chaser note waits until day 14, not day 10. Consistent with "day 10 at the earliest"; if the owner wants day 10, that cooldown has to drop to the 3-day gate floor for the first agent message. | Meeting Developer's file. |
| `InsightActionDispatchService` ~600 (business date) and ~760-761 (`tailBoundary = max(lastMilestone, AGENT_TAIL_STARTS_AFTER_DAYS)` on the business calendar): already done by the meeting Developer; the guard pins `tailBoundary` to that rule. | Done upstream. |
| `lib/business-os/gaps/definitions.ts` ~931 (business-date today), ~974/989/1234/1469 comments: already updated to 3 and 7 by the meeting Developer. Line ~1190 ("days 1–7 belong to the milestones, 7 to the owner's stop rule belong to the agent") is still accurate. | Meeting Developer's file. |
| `lib/business-os/gaps/automations.ts` ~681: already states the final schedule. | Meeting Developer's file. |
| `insight.automate.description` (en/he/es) describes the agent ("up to three reminders, a week apart"); it states no chase days, left as is. | Not part of this schedule. |
| Invoice delivery emails (`invoice_delivery`, owner_only) are not spaced: the rule covers chase emails (`invoice_chase`). | Scope. |
| Dialog-made invoices get no pre-due reminder. | Out of scope by instruction. |

---

## SA Review Notes

**SA code review: 2026-12-09**
**Status:** Approved with conditions (C1 to C5 before the owner is handed the migration or the PR is opened)

Scope reviewed: the files in section 5 only, read from `git diff` and the untracked files. The translation files also carry another session's `insight.counted.*` keys; RM must split those out of this commit. Tests were read, not run (owner rule).

### 1. Can a client still be emailed early, or on consecutive days?

| Path | Ruling |
|---|---|
| `scheduleInvoiceReminders` / `scheduleInstallmentReminders` | Read `getUserReminderConfig`, so they follow the column. After 20261157 that is `{3}`; rows land at 08:00 business time on due-3 and due-0. The 40-hour floor in `scheduleReminder` still applies to invoices. OK. |
| `processOverdueItems` | Exact match `overdueDays.includes(n)` on the business calendar, `n <= 0` skipped. No change needed. OK. |
| `processDueReminders` (drain) | Claim RPC unchanged (SKIP LOCKED, attempts+1). Timing is checked on the claimed row after the "still owed" checks and before the gate (durable-queue-drain step 6). `rescheduleTo` is handled before the gate branch, and `reschedule` gives the attempt back conditionally on `processing`, like `defer`. **No hot loop**: `sendOn` is strictly after the business's today, and the instant is 08:00 on `sendOn` in the same zone `businessToday` uses, so the next claim sees `today >= itsDay`. **No lost row**: a failed reschedule leaves `processing`, the reaper returns it, and five straight failures dead-letter it (acceptable). **No double send**: a row reaped mid-dispatch and claimed by a second runner gets the same deterministic verdict; the worst case is two identical reschedules. OK. |
| Ad-hoc `sendReminder` | The timing refusal comes back `skipped` and the row closes `cancelled`. `rescheduleTo` is ignored there, as documented. OK. |
| Held-send release (`releaseHeldSend.ts:183`) | The client is safe: an overdue release before the due date passed is refused. The **owner** is told `not_open: invoice_paid` about an invoice that is not paid. See item 7c. |
| Stop and cancel paths | Unchanged; the settled guard still runs first. OK. |
| Realign on PUT | Only `pending` rows, user-scoped, conditional update; a row the drain claimed meanwhile is left to the send-time check. It cannot add rows. OK. |
| Old day -1 rows already queued | Cancelled at send time **only once both the code and the migration are live**. Before the apply, `{3,1}` still lists 1, so `no_longer_on_the_schedule` does not fire. Section 6 says the code alone cancels them, which is not true. See C4. |

No path sends a client a reminder before the due date printed on the invoice. Two consecutive-day gaps remain, both narrow (S1, S2 below).

### Code review comments

| # | File:line | Finding | Severity | Fix |
|---|---|---|---|---|
| C1 | `.gitattributes` | None of the four SQL files has a `text eol=lf` line (paste-safety rule 3). | Should-fix, **condition** | Add four lines, following the 20261154 block. |
| C2 | `scripts/precheck-invoice-reminder-schedule-defaults.sql` | The empty-list ruling (Q3 below) has no evidence behind it. | Should-fix, **condition** | Add info row 11: profiles where either column is `'{}'` (`cardinality(...) = 0`). Stop rule: if it is not 0, ask the owner before the apply, because those businesses go from "never reminded" to the full schedule. |
| C3 | `lib/business-os/translations/he.ts:3548` | `automation.chase_invoices_hint` says "אלא אם תוסיף", which is masculine. It is owner-facing copy for this same feature, in a file this change already touches. | Should-fix, **condition** | "אלא אם מוסיפים את סוכן הגבייה". One string. |
| C4 | Section 6 of this workplan, and the migration header | Says the send-time check alone cancels queued day -1 rows. It does so only after 20261157 is applied, and old code applied before the deploy still sends them. | Should-fix, **condition** | Reword: day -1 rows stop when both are live; apply in the same sitting as the merge (see the migration ruling). DO adds a `## Environment changes` section per `env-change-protocol` before the apply. |
| C5 | Change record | The drift guard reads the repo, not production, and the original failure was exactly that gap: code changed, data not. | **Condition** for calling this done | The checker's post-apply output (5 ok + 2 info, 7 rows) goes in the change record, and QA confirms one live profile reads `{3}` / `{3,7,14}`. Until then the owner's request is not delivered. |
| S1 | `lib/payments/reminderSchedule.ts:142-144` | An automatic "due soon" row may still send one day late, on due-2. That breaks the shipped hint copy "No two reminders for one invoice are ever sent within three days of each other" (due-2 and due-0 are two days apart). The variable `eve` holds due-2, not the eve (due-1). | Should-fix (this change) | For automatic senders, `lastDay = itsDay`: a late "due soon" note is cancelled, and the due-day note follows. Rename the variable. Update the reminderTiming case "a drain one day late still sends". |
| S2 | `lib/payments/reminderSchedule.ts:156` | An automatic `overdue` row is never "past its day". A day-3 row held back by repeated gate defers or an outage can land on day 6, and the day-7 milestone runs the next morning (the 24h floor in `processOverdueItems` sits exactly on the boundary). This was already possible before; the no-consecutive-days promise makes it count. | Should-fix (this change or the next) | Pass `metadata.overdueDays` in; for automatic senders, `past_its_day` once `today > shift(due, overdueDays + 1)`. One more test case. |
| S3 | `lib/payments/__tests__/reminderScheduleIsOneSchedule.guard.test.ts:62-66` | The regex reads only `'{...}'` literals. A later migration writing `SET DEFAULT ARRAY[1,3,7]` is not matched, so the guard keeps reading 20261157 and stays green. | Should-fix | Also collect every non-comment occurrence of `<column> ... DEFAULT`, and fail if any occurrence in a file sorting after 20261157 was not parsed by the pattern. |
| S4 | same file, `:119`, `:126` | Pinning the file name to 20261157 makes a later migration that deliberately and consistently changes the schedule fail for the wrong reason. | Nit | Drop the two `.file` assertions; the days comparison is the guard. |
| S5 | `lib/services/PaymentReminderService.ts:1594` | `rescheduled` is counted even when `moveError` is set. | Nit | Count only on success, or count `failed` instead. |
| S6 | `lib/services/PaymentReminderService.ts:1505,1513` | The realign counts a conditional update that matched zero rows (claimed meanwhile) as changed. | Nit | Accept, or have `reschedule` return the row count. |
| S7 | `lib/services/__tests__/PaymentReminderService.neverEarly.test.ts` (`return chain as any`) | `any` with no reason given (rule 6). | Nit | One-line comment. |
| S8 | Migration | The UPDATE fires `update_business_profiles_timestamp`, so every moved profile's `updated_at` becomes the apply time (the admin users list shows it). The currency lock trigger is `UPDATE OF currency` and does not fire. | Nit | One sentence in the header, so nobody later reads it as owner activity. |

Standards: user_id on every new query (the repo `reschedule` filters by id + user_id + status; the realign uses the user-scoped `list`); Pino only, no `console.*` in touched files; no new implicit `any` in production code; copy has no em dash; Spanish uses tú; the new Hebrew lines are gender-neutral. All OK.

### 2. Migration ruling

**Safe to hand to the owner once C1, C2 and C4 are done; the DDL itself needs no change.**

- One `BEGIN; ... COMMIT;`, `SET LOCAL lock_timeout = '3s'`, and an order guard through `to_regclass`/`format_type`, which cannot raise.
- Only rows exactly `{3,1}` / `{1,3,7}` move. `ACCESS EXCLUSIVE` from the `ALTER` is held until commit, so no insert can slip in between the default change and the UPDATE.
- The post-condition checks both default expressions and that no row still holds an old list.
- The literal compared, `'{3}'::integer[]`, is what `pg_get_expr` returns for these defaults (the old ones came from `DEFAULT '{3,1}'` and deparse the same way).
- ASCII, no "into", no psql meta-commands.
- Pre-check rows 3 and 4 prove the starting shape. Checker rows 1 to 4 FAIL before the apply and pass after; row 5 is a shape row. Row counts are stated.
- Rollback: correct inverse. Its caveat (rows that held the new lists beforehand) is real and measured by pre-check rows 8 and 9. Profiles created after the apply with the new default also move back, which is what a rollback should do. Adding the same post-condition `DO` block is optional (nit). Data is rewritten but recoverable, so the "rollback in the same sitting" rule applies.
- Timing: case 1 holds. The deployed code reads any list, and its fallback already equals the new values. Apply after the owner approves the diff, in the same sitting as the merge and deploy, so the window where old code meets new data (or new code meets old data, which still sends day -1) is short. Neither order breaks anything.

### 3. Empty-list change in `getUserReminderConfig` (D2)

**Accepted, on condition C2.** Before, `[]` meant "never remind" in the service only. Every other reader (`overdueMilestones`, `senderOrder`, `whoHandles`, the detectors, the Needs-you gap) already treated `[]` as the default. So a stored `[]` gave a business that the ownership map believed was being chased, yet was not, which is a silent gap rather than a preference. No UI or code path writes these columns (`updateUserReminderConfig` has no caller), and the real off switch is `chase_invoices_enabled`. C2 proves no row holds `[]`.

Recorded for the future settings UI: with this rule, "no friendly pre-due note" cannot be stored as `[]`. That setting needs its own representation or a boolean.

### 4. Drift guard

It fails if: the code constant changes without a migration; the newest `'{...}'` default in a later migration disagrees; `overdueMilestones` stops re-exporting the constant; the service writes a literal list; or any of the 5 keys in en/he/es stops stating the list. The negative fixtures prove each comparison can fail.

Gaps:
- S3: the `ARRAY[...]` form is not read.
- The pre-due day (3) is not stated in copy, so the copy half guards only the overdue list. Acceptable.
- C5: it cannot see production.

### 5. InvoiceModal

`useLanguage().timezone` starts as the browser's zone and is overwritten by `user_preferences.timezone` when present (`LanguageContext.tsx:255`, `:338`). If the stored value is NULL, it stays the browser zone; nothing writes it back, so "NULL means not asked" is kept. The server judges a NULL-timezone business in UTC. For east-of-UTC businesses that errs late; for west-of-UTC ones the send window keeps the overdue scan after the local due date. Accepted.

The owner's choice is never overwritten: `dueDateChosenRef` is set by both the preset and the date input, and the late effect checks it. `payment_terms` now stores the preset value (`net30`) instead of the old initial `net_30`; nothing reads `net_30`. OK. Nit: the open effect's dependency list omits `businessTermsDays`/`timezone`. That is intentional, since the second effect corrects it, but say so in a comment.

### 6. Rulings on "found, not changed"

| Item | Ruling | Before shipping? |
|---|---|---|
| a. Server `dueDateFromTerms` steps from the UTC date (quote acceptance, stage billing on an owner press, the reminders scheduled at acceptance) | A real defect: an invoice raised 00:00 to 02:00/03:00 Israel time is due one day short of its terms. The reminders follow the **printed** due date, so no client is chased before the date they were given. Fix: `dueDateKeyForTerms(days, businessZone)` at the three call sites, plus a test at 23:30 UTC. | No. Immediate follow-up, tracked. |
| b. `InsightActionDispatchService.sendInvoiceChase:583` compares the due date with the UTC date; `tailBoundary:735` is UTC and a fixed 7 days | The `:583` comparison is reached on its boundary only by the owner's own press (the agent's targets are more than 7 days late, and the advisor is refused at the gate). A west-of-UTC owner pressing on the due-day evening sends an "overdue" message on the due day; east of UTC it errs late. **`tailBoundary` is made worse by this change**: the chaser now owns days up to 14, but the agent statement still lists sibling invoices 8 or more days late. A client can get the statement naming invoice B on day 13 and the chaser's day-14 note for B the next morning. Fix both: `businessDateKey(now, zone)` at `:583`, and a boundary of `max(lastMilestone, AGENT_TAIL_STARTS_AFTER_DAYS)` on the business calendar, mirroring `senderOrder.invoiceChaseOrder`. | Should-fix. Land it in this ship window, coordinated with the session that holds the file; at the latest the next PR, before any further collection-agent install. |
| c. Held-send release reports `not_open: invoice_paid` when the timing check refuses | The owner sees "paid" for an unpaid invoice, which can make them stop following up. Not client-facing. Fix: `sendReminder` returns a distinct `notYet` flag for timing refusals, and `releaseHeldSend` maps it to its own reason with copy. | Should-fix; may follow, tracked. |
| d. Stale "1, 3 and 7" comments in 8 files | Comments only. `chaseOverdueInvoices.steps.json` changes nothing live (plans live in the database). | Follow-up, nit. Fix each when the file is next touched. |
| e. Hebrew `automation.chase_invoices_hint` "תוסיף" | Gendered owner copy for this feature. | **Yes: C3, in this change.** |
| f. `gaps/definitions.ts` UTC today key | Owned by the parallel change. | Hand it to that SA. |

### Approval
[x] Code approved for QA, on the conditions above: C1 to C4 before the migration is handed over or the PR is opened, C5 before calling the request delivered. S1 and S3 should land in this change. S2 and items 7a, 7b and 7c are tracked follow-ups, and 7b should ship in the same window.

**SA re-review (D10 round): 2026-12-09**
**Status:** Approved with conditions (R1 and R2 before the PR; R3 before the owner signs off on the diff)

Scope: only what changed since the first review. That is D10 to D14, `reminderSchedule.ts` (spacing, S1, S2/D11), `preSendGate.ts` step 3a, `ClientSendDecisionRepository.lastSendToContact`, `senderOrder.ts`, the drain's spacing reschedule, `releaseHeldSend.ts`, the server due dates, the migration set and the guard. Nothing was run.

Confirmed done: C1 (`.gitattributes:136-141`), C2 (pre-check row 11, with its stop rule in section 6), C3, C4 (section 6 and the migration header), S1 (`reminderSchedule.ts`: automatic "due soon" only on its own day), S3 (guard rejects an unparsed later default, with an `ARRAY[...]` fixture), S4, S5, S6, S8. Item a: one business-date due date at all four sites, and acceptance now reuses one `dueDate` for the invoice and its reminders. Item c: `notYet` maps to `not_due_yet`, never "paid". C5 still applies after the apply.

**Rulings on the four points**

| # | Point | Ruling |
|---|---|---|
| 1 | D11: the overdue stale bound is "the next step's day minus 1", or "the last step + 3", instead of "milestone + 1" | **Approved.** The 3-day gate spacing now prevents the consecutive-day case S2 was about. "+1" would drop rows the owner ruled must be deferred. Worked through: a client written on day 2 makes the day-3 row move to day 5 (sent, under the bound of 6); day 7 then moves to day 8 (sent, under the bound of 10). The agent waits until day 11. No pair is closer than 3 days, and nothing early. |
| 2 | The spacing check fails OPEN when its own code throws | **Not accepted. Must fail closed (R1).** It is the one cross-sender guard for a promise now printed in the hint copy. Once the agent's cooldown counts only its own statements (the meeting Developer's change), nothing else stands between the chaser's day-7 note and the agent's statement. A wiring fault that silently opens it is invisible. A fault that closes it shows up at once in the drain's `deferred` stat and costs no client email. Throw returns `{ verdict: 'refuse', reasons: ['client_spacing_unreadable'], defer: true }` with the same `logger.error`. Update the mocks: add `lastSendToContact` (resolving `{ data: null, error: null }`) to the shared repository doubles, or use the `passingGate` module where a test does not exercise the gate. Breaking ~10 tests is not a reason to weaken a client-send guard. |
| 3 | `AGENT_TAIL_STARTS_AFTER_DAYS` derived from the chaser's last overdue day (`senderOrder.ts:81`) | **Approved.** Nit: `Math.max(...DEFAULT_OVERDUE_DAYS)` instead of the last element, so an unsorted edit cannot move the agent's start. The DB-stored agent plans still say `-7`, which matches 7; the guard pins `steps.json`, not the live plan, and that is acceptable. |
| 4 | Migration `{3}` / `{3,7}`, pre-check row 11, `.gitattributes`, header notes | **Safe to hand to the owner as-is.** It still needs the owner's diff approval first, and must be applied in the same sitting as the merge and deploy. Single BEGIN/COMMIT, lock_timeout, order guard, post-condition on both defaults and on no old row left. Only exact old lists move. Pre-check: 4 gate + 7 info. Checker rows 1 to 4 FAIL before, 7 rows after. The rollback is the exact inverse; its caveat is measured by rows 8 and 9. ASCII, no "into". |

**Findings**

| # | File:line | Severity | Finding and fix |
|---|---|---|---|
| R1 | `lib/business-os/jobs/preSendGate.ts` (step 3a catch, ~:388-395) | **Condition** | Fail closed on a throw, as ruled in point 2. Add a gate test that a throwing `lastSendToContact` defers. |
| R2 | `reminderScheduleIsOneSchedule.guard.test.ts:243-244` | **Condition** | The guard reads `tailBoundary`/`Math.max(...)` from `InsightActionDispatchService.ts`, which holds the meeting Developer's uncommitted edits. If the two changes ship in different PRs, whichever lands first turns CI red, or this guard passes against code that is not on `main`. RM ships both in one PR, or merges the meeting change first and rebases this one onto it. The coordinator should confirm which before RM starts. |
| R3 | `reminderSchedule.ts` (upcoming_due / due_today automatic rules) with the drain's spacing reschedule (`PaymentReminderService.ts:1629-1647`) | **Condition (decision, not code)** | "Spaced sends deferred, never dropped" is not true for the -3 and day-0 notes. Example: a client heard about invoice A on day X and invoice B's due-day note falls on X+1. The note moves to X+3, is then past its day, and is cancelled. B's first message becomes its day-3 overdue note. Dropping is the right content ("due today" two days late is wrong), and the code comment says so. But D10 and section 1 state the opposite, so the owner should approve it knowingly. Reword D10: "overdue steps are deferred, never dropped; a due-soon or due-day note pushed past its own day by the spacing is dropped, and the next step carries the chase". Show the owner that sentence with the diff. |
| R4 | `preSendGate.ts` step 3a, before the claim | Nit, accepted residual | The spacing read is not atomic with the claim. Two different senders running at the same moment for the same client (the chaser drain and an agent run) can both pass. Rows inside one drain run are sequential, and the first writes its `pass` claim before sending, so they are spaced. Closing this needs a per-contact lock in `claim_client_send`. Not worth it now; write it down in D10. |
| R5 | `preSendGate.ts` (`jobId === 'invoice_chase' && contactId`) | Nit | An invoice with no `contact_id` (only `client_email`) is not spaced; the chaser cannot send one, but `sendInvoiceChase` can. Say so in D10, or key the spacing on the recipient email as a follow-up. |
| R6 | Workplan section 1 and section 9, first row | Nit | "The agent's first message lands on day 10 at the earliest" holds only if the agent runs on day 10. A deferred agent send is retried on its next scheduled run, which for a weekly agent is day 15. Once the meeting Developer's cooldown change lands, write "day 10 or the agent's next run after it". |

The spacing logic itself is correct:
- Calendar days on the business clock: `nextAllowedInvoiceEmailDay` allows a gap of exactly 3 days, so -3, 0, 3 and 7 are never moved by the chaser's own sends.
- `notBefore` is 08:00 on the allowed day, and the reschedule gives the attempt back and is conditional on `processing`.
- No hot loop: `notBefore` is always a later business day.
- Owner presses return at step 1, record an `owner` row and are never blocked.
- `lastSendToContact` is user-scoped, counts unconfirmed sends, and ignores definite failures and holds.
- A read error defers.

**Addendum: the agent's cadence in `InsightActionDispatchService.sendInvoiceChase` (the meeting Developer's change, owner decision)**

| # | Question | Ruling |
|---|---|---|
| A1 | Do statements written before this change carry `metadata.via = 'invoice_chase'`, and are owner presses told apart? | **Safe; no fallback needed.** Production (60 days, read by the coordinator): 77 sent overdue rows carry `via` (the agent and `sendInvoiceChase` presses); the 73 without it are the chaser. `askedByAPerson` has been written into the row's metadata since 10265932 (2026-12-05). So an owner press from before that date, or a chat `invoices.remind` press (which `MutateExecutor.ts:965` sends without `askedByAPerson`, stored as `sender` only from now on), is read as an agent statement. The error runs only toward **over-blocking**: the agent waits up to 7 days longer, which is the old behaviour. It cannot under-block, because no agent statement ever carries `askedByAPerson: true` or `sender: 'owner'`. The over-blocking ends by itself 7 days after deploy. Nit: pass `askedByAPerson: true` (or rely on `sender === 'owner'`) on the chat path, so future chat presses are classified by more than `sender`. |
| A2 | The direct `supabaseServer` read of `payment_reminders` (~:717) | **Not accepted. Use a repository method (A-R1, condition before the PR).** The previous code went through `paymentReminderRepository`, so this is a step back on CLAUDE.md rule 1, not a gap in the pattern. The stated reason (the repository belongs to another workstream) does not hold: this invoice change already adds `reschedule` to `PaymentReminderRepository`, and an additive method conflicts with nothing. Add `findRecentOverdueForClient({ userId, contactId \| invoiceId, since, statuses })`, returning `id, metadata` with `.eq('user_id')`. Keep the user scope the new read added: the old `findRecentByContact` lacked it. Nit, for that method: order by `created_at desc` before the `limit(50)`, or filter `metadata->>via = 'invoice_chase'` in the query. An unordered 50 can, in theory, leave out the agent's own row for a client with many consolidated invoices. |
| A3 | With the gate's spacing: first statement day 10, then weekly, never sooner? | **Confirmed, with one wording point.** The chaser's day-7 send leaves a `pass` row. The agent's window opens after day 7 (`senderOrder`). The gate defers it to 08:00 on day 10. The agent's own cooldown no longer sees the chaser's rows, so the daily agent sends on day 10, then waits at least 7 days on its own statements. Any later send by anyone (an owner press included) pushes it a further 3 calendar days. The cooldown is 7 × 24 hours from the send instant, not calendar days, so a next run at an earlier hour slips one day: "weekly" means 7 or 8 days, never fewer than 7. Nothing sooner is possible. With the cooldown no longer counting the chaser's rows, the gate's spacing is the **only** cross-sender protection, so R1 (fail closed) is now essential. This also settles R6 for the daily agent: "day 10" is right when the agent runs daily. |

### Re-review approval
[x] Approved for QA once R1, R2 and A-R1 are done; R3 is settled with the owner at diff review; C5 still stands after the apply. Migration: safe to hand to the owner as-is, at the point stated in section 6.

## QA Testing Report

See [QA report: meeting chases + invoice reminders (full run)](#qa-report-meeting-chases--invoice-reminders-full-run) below.

## Commit Info

_RM to populate._

## QA report: meeting chases + invoice reminders (full run)

**QA, 2026-12-09**
**Test mode:** full · **Strategy:** A + B (Jest, mocked Supabase seams), static review of the migration SQL · **Focus:** all · **Skipped:** live checks (no DB writes allowed; localhost is production), `next build` (breaks the owner's dev server) · **Input source:** coordinator brief
**Scope covered:** this workplan and its sibling (meeting chases `BUSINESS_OS_MEETING_CHASES_WORKPLAN.md`, invoice reminders `BUSINESS_OS_INVOICE_REMINDERS_NEVER_EARLY_WORKPLAN.md`), shipping as one PR, plus the earlier QA-passed items (advisor freshness workplan).

### Verdict: FAIL (one High bug open; see Bugs)

### Full suite (`npm test`, one run, 2026-12-09)
| | Passed | Failed | Skipped | Total |
|---|---|---|---|---|
| Suites | 2426 | 17 | 8 | 2451 |
| Tests | 58327 | 125 | 64 | 58516 |

No test reached the network: zero "Blocked a network connection" refusals from `tests/jest-no-network.ts` in the output; `tests/jest-no-network.guard.test.ts` passed.

| Failing suite | First assertion | Cause |
|---|---|---|
| `lib/services/__tests__/InsightActionDispatchService.test.ts`, `oneChasePerInvoicePerWeek.test.ts`, `lib/business-os/jobs/__tests__/gateTenantIsolation.test.ts` | Suite failed to run: `SyntaxError: Identifier 'facts' has already been declared` (`InsightActionDispatchService.ts` `bookingReminder`, a `const facts` shadowing the `facts?: HandlerFacts` parameter) | Meeting chases (S2 safety net). **Fixed by the coordinator during the run** (local renamed `meetingFacts`). Re-run against the current code: these 3 plus every other suite importing the service (11 suites, 778 tests) pass |
| `lib/repositories/__tests__/mutationOrSelect.guard.test.ts` | offenders `["lib/repositories/SchedulingRepository.ts#setMeetingOutcome:1805 (.update)"]`, expected `[]` | Meeting chases B2. **Real bug, see Bug 1** |
| `lib/payments/__tests__/reminderScheduleIsOneSchedule.guard.test.ts` (1 of its cases) | `copyStatesOverdueDays('...on days 1, 3 and 7.', [3,7], 'en')` expected `false`, received `true` | Invoice reminders. Test helper too loose, see Bug 2. The real copy checks in the same suite pass |
| `lib/services/__tests__/oneUmbrellaForInvoiceChasing.guard.test.ts` (3 cases) | expected substring `select('chase_invoices_enabled')`; expected substring `findRecentByContact(` | Both workplans: stale against intended, documented changes (consent read also takes `payment_overdue_reminder_days`, agent statement window; history read moved to `findRecentOverdueForClient`, A-R1 / D15). **QA updated the test** to the new names with the same rules (contact key, invoice fallback, consent read before the invoice). Now 20/20 pass |
| `lib/agentkit/v4/__tests__/v4-generator.test.ts`, `lib/agentkit/v6/compiler/__tests__/LogicalIRCompiler.test.ts`, `lib/agentkit/v6/logical-ir/schemas/__tests__/validation.test.ts`, `lib/agentkit/v6/translation/__tests__/IRToNaturalLanguageTranslator.test.ts`, `lib/orchestration/__tests__/IntentClassifier.test.ts`, `lib/orchestration/__tests__/TokenBudgetManager.test.ts` (5 s timeouts), `lib/pilot/__tests__/ConditionalEvaluator{,.contains_any}.test.ts`, `lib/pilot/__tests__/StructuredTransforms{,.wp33,.wp37}.test.ts` | e.g. `result.success` false; `context.isConditionalCoercionEnabled is not a function`; webhook icon mismatch | Pre-existing: nothing under `lib/agentkit`, `lib/pilot` or `lib/orchestration` is changed in the folder, and none fails on a missing module, so the chat removal does not reach them |

No failure was caused by the chat removal.

### The tests the brief named
All present and passing on the current code: `gaps/__tests__/{meetingUnmarked, meetingChasesReadTheMeeting, meetingQueue, aMeetingRowOpensItsMeeting, notDueIsNotLate}`; `services/__tests__/{meetingQueueDispatch, intakeReminderReadsTheMeeting, PaymentReminderService.neverEarly, PaymentReminderService.settledGuard, serverDueDateUsesBusinessCalendar.guard}`; `InsightActionDispatchService` and `oneChasePerInvoicePerWeek` (after the coordinator's fix; failed to parse before it); `repositories/__tests__/{SchedulingRepository.personAnswersOverTheClock, PaymentReminderRepository}`; `payments/__tests__/reminderTiming`; `jobs/__tests__/clientSpacing`; `payments/__tests__/invoiceDueDateUsesBusinessTerms.guard`; `contact-drawer/__tests__/{meetingStepNamesTheDay, theMeetingStepShowsTheHourToCome, aPlanRefundIsCounted}.guard`; `book/manage/[token]/__tests__/thePortalWaitsForThePaymentToLand.guard`; `migrations/__tests__/migrationNumberUnique.guard`. **Exception:** `payments/__tests__/reminderScheduleIsOneSchedule.guard` fails one negative-fixture case (Bug 2).

### Typecheck
`tsc --noEmit -p .` completed (no OOM or V8 trace): 1,720 errors, the baseline. In files changed by the scopes in this PR:
| File | Error | Cause |
|---|---|---|
| `lib/business-os/gaps/__tests__/enquiryUnansweredDropsWhatTheOwnerHandled.test.ts` :77, :104 | TS2554 `gap.find(USER, NOW)` expected 3 arguments (`coverage`) | Earlier scope (advisor freshness F-2a), new test file. Runs green; Low |
| `lib/services/__tests__/PaymentReminderService.spacing.test.ts` :65 | TS2554 `new PaymentReminderService()` expected 1 argument | Pre-existing line (constructor unchanged since HEAD; the diff touched other lines) |

No type errors in any production file of the meeting chases or invoice reminders work. `npm run lint:hooks`: clean. `npm run typecheck:bos-llm`: FAILED, 4 new errors, all in the other session's chat "ask when unsure" work (`chat-v4/__tests__/route.ask.test.ts`, `bizql/__tests__/askClassPrefixes.guard.test.ts`, `bizql/planner/validatePlan.ts` :3789, :3823), none in this scope. `npm run test:bos-entitlements` (no entitlements import in the diff; run for completeness): 1 failure, `mutationOrSelect.guard` (Bug 1).

### Migration 20261157
The migration, pre-check, checker and rollback agree: new defaults `{3}` / `{3,7}`; only rows holding exactly `{3,1}` / `{1,3,7}` move; a post-condition `DO` block raises unless both stored defaults read `'{3}'::integer[]` / `'{3,7}'::integer[]` and no old list remains. The pre-check gates on the old defaults (rows 3, 4) with info row 11 (empty lists); the checker's rows 1 to 4 compare the exact stored expressions. `reminderScheduleIsOneSchedule.guard` sections 1 to 4 pass: the newest migration's defaults equal `DEFAULT_DAYS_BEFORE_DUE = [3]` and `DEFAULT_OVERDUE_DAYS = [3, 7]`, `clientReminderDays()` is `[-3, 0, 3, 7]`. 20261157 is the newest number and `migrationNumberUnique.guard` passes. Not applied (no DB writes).

### Bugs (must fix before commit)
1. **Owner/client meeting answers will fail on production PostgREST** (High). File: `lib/repositories/SchedulingRepository.ts` `setMeetingOutcome` (~:1830). For a person's answer, the UPDATE now carries `.or('meeting_status.is.null,and(meeting_status.eq.held,outcome_by.eq.system)')` AND `.select('id, booking_id, session_number, start_time')`. Production PostgREST rejects that exact shape with `42703 column ... does not exist` when the `.or` names a column outside the select list (proven live 2026-09-29; the guard header). `meeting_status` and `outcome_by` are not selected, so every held / no-show / cancelled press from the owner or a client would return an error: meetings could not be marked at all. This is the risk SA condition C2 asked QA to check live; the repository guard catches it statically. Jest mocks cannot see it.
   - Expected: the guard passes; one conditional write that still returns the row.
   - Fix options for Dev (SA to pick): add `meeting_status, outcome_by` to the select list (the condition the guard's one exemption meets, but the exemption list says "add nothing here"), or do the compare-and-swap with `{ count: 'exact' }` and no `.select`, then read the row in a second, user-scoped select. Either way, check against a real account once (C2).
2. **Copy guard cannot catch the old "1, 3 and 7" wording** (Medium, test only). File: `lib/payments/__tests__/reminderScheduleIsOneSchedule.guard.test.ts` `copyStatesOverdueDays` (:121). The boundary `(^|[^\d,])` accepts the space in ", 3 and 7", so "days 1, 3 and 7" counts as stating `[3, 7]`. Today's copy is right, but a revert to the old copy would pass. Expected: the negative fixture at :319 returns `false`. Fix: also refuse a digit-comma-space prefix (for example a lookbehind `(?<![\d,]\s?)`). QA did not change it, because it is a defect in the guard, not a stale expectation.

### Edge cases (nice to fix)
1. `enquiryUnansweredDropsWhatTheOwnerHandled.test.ts` calls `gap.find` without the `coverage` argument (TS2554, twice). Runs green.

### Not verifiable here
SA C2 live PostgREST check and the drawer reachability check by hand; the migration apply and the checker's after-state; the R3 owner confirmation. All need production access or the owner.

### Final Status
- [ ] All acceptance criteria pass, ready for commit
- [x] Issues found: Dev must fix Bug 1 (High) and Bug 2 (Medium) before commit; then re-run `mutationOrSelect.guard` and `reminderScheduleIsOneSchedule.guard`

---

## Impact audit: wording and dates

**SA, 2026-12-09.** Read-only audit of the meeting-chases and invoice-reminders changes together, as they ship together. Asked by the owner: "check the emails wording and how we calculate dates; make sure all is intact." Nothing run, nothing written outside this section. **Not checked against live data:** no `execute_sql` tool was available to this agent, so these were not counted: businesses west of UTC (`user_preferences.timezone`), pending `upcoming_due` rows, and intake chases sent for meetings more than a day away. QA or the coordinator can count them read-only.

This section is the same in both workplans.

### Must fix before shipping (a client gets a false message, or a figure disagrees with what is sent)

| # | File:line | Finding | Proposed change |
|---|---|---|---|
| M1 | `lib/email/templates/insight-actions.ts:188-194` with `lib/email/templates/translations.ts:2484-2488` (`dueOn`), reached from `PaymentReminderService.sendEmailReminder` (`:1253`) | The pre-due note (day -3) and the due-day note both render `dueOn`, which is past tense in every language: "It was due on 12 December." / "Vencía el…" / "מועד התשלום שלה היה…". Three days before the date, that tells the client they are already late. The opening also says "still showing as unpaid". The bug is older than this change, but the day -3 note is now the only pre-due message, so every invoice gets it. An owner's ad-hoc reminder on a not-yet-due invoice gets it too. | Pass a signed day count on the business calendar into the template (`overdueCalendarDays(dueRaw, businessToday)`, already computed in `dispatchReminderRow` at `:1083`). Branch the timing line on it. **Before the due date:** en "It is due on {date}." / he "מועד התשלום הוא {date}." / es "Vence el {date}." **On the due date:** en "It is due today, {date}." / he "מועד התשלום הוא היום, {date}." / es "Vence hoy, {date}." **Before the due date, friendly opening:** en "A friendly note that invoice {n} for {money} is coming up for payment." / he "תזכורת ידידותית: חשבונית {n} על סך {money} מגיעה בקרוב למועד התשלום." / es "Un recordatorio amistoso: la factura {n} de {money} vence pronto." **Before the due date, firm opening:** en "Invoice {n} for {money} is due soon." / he "חשבונית {n} על סך {money} מגיעה בקרוב למועד התשלום." / es "La factura {n} de {money} vence pronto." Keep `dueOnOverdue` for days > 0. Do NOT pass the business timezone into `formatEmailDate` for the due date: `new Date('YYYY-MM-DD')` is UTC midnight, and only the current UTC default prints the right day. Add a template test for -3, 0 and +3 in all three languages. |
| M2 | `lib/email/templates/meeting-reminder.ts:26-56` (`proximity`), subject at `:193` | "Later today" is chosen by `hours <= 24`, not by the calendar. With the default lead time (`meeting_reminder_hours_before` = 24) the row drains at or just after 24 hours before the meeting, so a meeting at 10:00 tomorrow is announced as "later today" / "hoy más tarde" / "היום", in the subject and the body. This change now sends reminders for every package session and make-up as well. | Compare calendar dates in `timezone`. Same date: "in about N hours" up to 12 hours, otherwise "later today". Next date: "tomorrow". Otherwise "in N days" (count calendar days, not hours / 24). Strings are unchanged. Add a test at -23h for a 10:00 meeting, expecting "tomorrow". |
| M3 | `lib/services/LeadResponseDispatchService.ts:1091` (`chaseIntake`, `reminder: true`) with `lib/email/templates/translations.ts:302-311` | The intake chase goes out 24 hours after `intake_outstanding` opens, and that gap opens up to 7 days before the meeting. Its subject and greeting always say "Tomorrow: your form…" / "Your appointment is tomorrow". That is false for any meeting 2 to 7 days away, and this change widens the chase to package containers and make-ups. The day-before reminder (`IntakeReminderService`, window 2 to 24 hours ahead) says the same for a meeting later today. Both Hebrew greetings carry an em dash and a plural "שלכם". | Pass the slot's day relative to the business's today (today, tomorrow, later) into `generateIntakeRequestEmail`. **Tomorrow:** subject unchanged; greeting en "Your appointment is tomorrow. One thing left" / he "הפגישה מחר. נשאר עוד דבר אחד" / es "Tu cita es mañana: falta una cosa". **Today:** subject en "Today: your form for {service}" / he "היום: הטופס ל{service}" / es "Hoy: tu formulario para {service}"; greeting en "Your appointment is today. One thing left" / he "הפגישה היום. נשאר עוד דבר אחד" / es "Tu cita es hoy: falta una cosa". **Later:** subject en "Before {date}: your form for {service}" / he "לפני {date}: הטופס ל{service}" / es "Antes del {date}: tu formulario para {service}"; greeting en "Your appointment is on {date}. One thing left" / he "הפגישה ב-{date}. נשאר עוד דבר אחד" / es "Tu cita es el {date}: falta una cosa". |
| M4 | `lib/services/BookingEmailService.ts:138-151` (`manageUrlFor`, used at `:2777`) and `:3111` (intake `rescheduleUrl`) | The reminder's "Change the time" button, and the intake email's reschedule button, link to `/book/manage/<token>/reschedule`. That page redirects to `?task=reschedule` and drops any query string. With no meeting named, the reschedule route falls to `currentHourOf` (the newest non-moved occurrence). So the session 2 reminder opens the panel on the package's LAST session, or on a generic failure for a container (see the comment at `:2172-2179`). The button is also gated by `canStillChange`, which is measured against session 2's hour, not the hour the panel will move. Before this change no reminder went out for package sessions, so this path is new. | When the caller names a meeting, build `${appUrl()}/book/manage/${token}?task=reschedule&session=${encodeURIComponent(meetingId)}`, the shape the confirmation email already uses at `:2180-2184`. Add `meetingId` to `sendIntakeFormRequest`'s `slot` (both callers have it) and use the same URL for its reschedule button. Plain path when there is no meeting. Add a guard test. |
| M5 | `lib/business-os/gaps/definitions.ts:1367` (`agentNextChase`) | The Needs-you row says "Your agent is chasing this for you. The next reminder goes on {day}." It computes that day as `last send of ANY reminder + 7 days`. After the cadence change the agent waits 7 days only after its OWN statement (`agentsOwnStatements`), and 3 calendar days after anyone else's send (the gate). So after the chaser's day-7 note the card says day 14, and the client is written to on day 10. | `at = max(nextRunMs, lastAgentStatement + 7d, 08:00 business time on (lastAnyInvoiceEmailToClient + CLIENT_INVOICE_EMAIL_SPACING_DAYS), nowMs)`. The `sentRows` read at `:1085` already selects `metadata`, so split it with `isAgentStatement` (`jobs/agentStatements.ts:48`) and use `AGENT_STATEMENT_CADENCE_DAYS`. Add a test: chaser sent on day 7, card shows day 10. |

### Should fix (consistency; errs late or affects the owner only, or a narrow edge)

| # | File:line | Finding | Proposed change |
|---|---|---|---|
| S1 | `lib/services/PaymentReminderService.ts:1253`; `lib/services/InsightActionDispatchService.ts:762`, `:867` | The days-late figure in the email, the subject's overdue/due split, `urgent`, and the gate's `ageDays` at `InsightActionDispatchService.ts:924` all use `floor((now - UTC midnight of due) / 24h)`. The decision to send uses the business calendar. Israel between 00:00 and 02:00/03:00, or any zone UTC+9 and beyond at 08:00: a day-3 milestone email says "2 days ago". An agent run in that window places a day-8 invoice on day 7, and the gate refuses it until the next run. | Use `overdueCalendarDays(dueKey, businessToday)` at all three sites (`businessToday` is already in scope in both functions), floored at 0 for display. |
| S2 | `lib/repositories/PaymentRepository.ts:1726` (`markAllOverdueInvoices`, hourly cron) and `:1647` | The invoice is stamped `status = 'overdue'` from the UTC date. The client sees that status: `app/invoice/[id]/page.tsx:222`, and the portal's "overdue" chip from `app/api/book/manage/[token]/route.ts:1201`. For a business west of UTC it flips during the afternoon of the due day, which breaks "never early" on a client surface. East of UTC it errs late, which is fine. | Cross-tenant sweep: `.lt('due_date', utcToday - 1 day)` (never early anywhere, at most one day late east of UTC). Or stamp per business with `businessDateKey`. Per-user `markOverdueInvoices`: the business date. |
| S3 | `lib/business-os/translations/en.ts:246`, `he.ts:3548`, `es.ts:241` (`automation.chase_invoices_hint`) | "A client never gets two emails about invoices within three days of each other" is not true as written. Owner presses are never spaced (D12), invoice delivery emails are not spaced, and an invoice with no `contact_id` is not spaced (R5). | Scope it to the automatic reminders, keeping the guard's regex (`reminderScheduleIsOneSchedule.guard.test.ts:304-306`) green. en "The automatic reminders never send a client two emails about invoices within three days of each other, and all of them stop the moment it is paid." / he "התזכורות האוטומטיות לא שולחות ללקוח שתי הודעות על חשבוניות בהפרש של פחות משלושה ימים, והכול נפסק ברגע שהחשבונית משולמת." / es "Los recordatorios automáticos nunca envían a un cliente dos correos sobre facturas con menos de tres días de diferencia, y todos se detienen en cuanto se paga." |
| S4 | `lib/business-os/gaps/definitions.ts:1454-1466` (`nextReminderAt`, chaser branch) | "The next reminder goes on {day}" comes from `nextChaseMilestone`, which knows the per-invoice 40-hour floor but not the per-client 3-day gate. With two invoices for one client, the card names day 3 and the email goes on day 5. If the deferred note is a due-soon or due-day note, it is dropped and never sent, so the card names a send that will not happen. | Fold the client's last invoice email into the projection, as in M5. If a projected pre-due or due-day note would be pushed past its own day, show the next overdue milestone instead. |
| S5 | `lib/payments/reminderSchedule.ts` R3 rule, with two invoices due the same day for one client | Worked through: invoice A and invoice B, same contact, same due date. B's day -3 and due-day notes are always dropped. B's first message is "Overdue" on day 5 or 6, and each email names one invoice. This is the R3 drop, but in its commonest form (a package billed in two invoices, or a plan whose periods bunch together). | Owner decision at diff review, alongside R3. Either accept and say so, or have the chaser name every invoice due that day for the client in one email (the statement template exists). |
| S6 | `lib/email/templates/meeting-reminder.ts:117`, `:193`, `:296`; `translations.ts:307-311` | Em dashes in client copy, against the owner's standing rule: the reminder footnote, both subjects, and the intake greetings. | Footnote: en "If something has come up, you can move it using the link above. No need to write." Subject: `${serviceName} ${near}: ${when}`; owner's: `${clientName}: ${serviceName} ${near}`. Intake greetings: see M3. |

### Follow-up (tracked; not blocking)

| # | File:line | Item |
|---|---|---|
| F1 | `BookingEmailService.ts:2690` | The reminder formats the hour in `booking.timezone`. `scheduling_meetings.timezone` exists (migration 20261073), so use `meeting.timezone ?? booking.timezone`. |
| F2 | `CashRevenueAtRiskDetector.ts:250`, `CashBookingUnpaidDetector.ts:210`, `:252` | Both detectors take today as the UTC date. The gate protects the client, but the offer can disagree with the Needs-you gap by a day. Use the business date. |
| F3 | `definitions.ts:125` (`invoiceAgeDays`) | Instant-based age, while "late" (`:931`) is now the business date. Use `overdueCalendarDays` with the same `todayKey`. |
| F4 | `chaserCanStillReach` callers (gap, detectors) | A day-7 row deferred by the spacing to day 9 or 10 is still pending while these say "past the chaser". The insight copy "The reminders on days 3 and 7 have already gone out" can be early by up to 3 days. Low impact. |
| F5 | `LeadResponseDispatchService.ts:316-332` | Quote validity and the last-call day are read as UTC midnight bounds. Not touched by this change; move them to the business date when that file is next opened. |
| F6 | `chaseOverdueInvoices.steps.json` description, last sentence | Still says the cooldown "also sees the milestone chaser's own sends". It no longer does. Comment only, not live. |
| F7 | `lib/business-os/learning-loop/doubleContact.ts:117` | The key is per (job, entity). `booking_reminder` now claims `meeting:<id>`, so a legacy booking-keyed reminder plus a meeting-keyed reminder for the same hour (the transition) is not counted as a double. Transition-only; note it in the measure's caveats. |
| F8 | `translations.ts:2482` (`askFirm` he "אם תוכל"), `:293` (intake subject he "אנא השלם") | Masculine client copy. en/es are fine. he: "ואשמח להסדרה שלה" and "נא להשלים את טופס הקבלה". |
| F9 | `en.ts:248` `automation.chase_intake_hint` | Typo "an client form" (en). |
| F10 | `BriefingFactsService.summariseAppointments` | Reads `start_time` off booking rows. Confirm where its rows come from. Not part of this diff. |

### Checked and intact

- No template names a reminder count, a "final" or "last" notice, a next step, or a day number. Overdue copy is keyed only on `daysOverdue > 0`, so moving from 1/3/7 to 3/7 changes no wording. The statement template has no count either.
- Owner copy that states the schedule (the 4 `scheduling.modal.money.*` keys, `insight.cash_ar_overdue.description`) says 3 and 7 in en/he/es and is guarded. The marketing site states no chase schedule; its two matches are example prompts.
- Due dates written at quote acceptance, stage billing, booking invoices (`BookingLifecycleService` uses `businessDateKey`) and the dialog all use the business calendar. Plan period dates (`bindPlanSubscription.ts:493`, `PaymentPlanRepository.ts:526`) still use `toISOString`. Not touched by this change; flagged with F2.
- `findRowFor` / `hasRowForAny` (tri-state): every caller has been updated (`LeadResponseDispatchService.ts:621`, `:690`, `:1314`; `InsightActionDispatchService.ts:1284`). `setMeetingOutcome` has two callers: the dispatcher (system) and the owner outcome route. The QA High bug on its `.or` + `.select` stands separately. `DEFAULT_OVERDUE_DAYS` and `AGENT_TAIL_STARTS_AFTER_DAYS` are consumed only through `overdueMilestones` / `senderOrder`. Every `invoice_chase` gate caller handles `defer`. The admin queue view maps kinds only, not entity ids or skip reasons, so meeting-keyed rows and the new reasons display without a change.
- Stats and the no-show detector already read meetings (`appointmentFacts`).

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | Created | Findings, decisions, changes, migration flow, rollback, tests. |
| 2026-12-09 | SA code review | Approved with conditions C1 to C5; migration safe after C1, C2 and C4; rulings on the found-not-changed items. |
| 2026-12-09 | D10 round | Owner's final schedule (overdue 3 and 7, agent from day 8, 3-day per-client spacing at the gate); SA C1 to C4, S1 to S8, items a and c folded in. |
| 2026-12-09 | SA re-review (D10 round) | Approved with conditions R1 (spacing fails closed), R2 (ship with the InsightActionDispatchService change), R3 (owner approves the drop of spaced pre-due/due-day notes); D11 and the derived agent start approved; migration safe to hand over. Addendum: agent cadence safe for historic rows, direct history read must move to a repository method (A-R1), day 10 then weekly confirmed. |
| 2026-12-09 | Re-review fixes | R1 fail closed, A-R1 repository method, senderOrder Math.max, chat askedByAPerson, R3 to R6 written into section 1 and D10. |
| 2026-12-09 | QA full run | FAIL: High bug in `setMeetingOutcome` (`.or` + `.select` on an UPDATE, PostgREST 42703); Medium copy-guard helper too loose; stale umbrella guard updated by QA; dispatch-service parse error fixed mid-run by the coordinator; typecheck clean for scope production files |
| 2026-12-09 | SA impact audit: wording and dates | Must fix M1 to M5 (past-tense due line on pre-due notes, "later today" for tomorrow's meeting, intake "tomorrow" for meetings 2 to 7 days away, reschedule link without the session, agent next-reminder date), should fix S1 to S6, follow-ups F1 to F10 |

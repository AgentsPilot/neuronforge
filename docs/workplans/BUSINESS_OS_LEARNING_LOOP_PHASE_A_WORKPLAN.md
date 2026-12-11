# Workplan: Business OS Learning Loop, Phase A

> **Last Updated**: 2026-12-08

**Developer:** Dev
**Requirement:** [BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md) (SA review: Approved with changes, 2026-12-07)
**Date:** 2026-12-07
**Status:** SA workplan review done: Approved with changes (see [SA Workplan Review](#sa-workplan-review)). Slice 1: Code Complete, awaiting SA code review (see [Slice 1 implementation notes](#slice-1-implementation-notes)); slices 2 to 8 not started. Slice 4: Code Complete, awaiting SA code review (see [Slice 4 implementation notes](#slice-4-implementation-notes)). Slice 5a: Code Complete, awaiting SA code review (see [Slice 5a implementation notes](#slice-5a-implementation-notes)); migrations 20261145 and 20261146 written, not applied. Slice 6: Code Complete, awaiting SA code review (see [Slice 6 implementation notes](#slice-6-implementation-notes)); migrations 20261147 and 20261148 written, not applied. Slice 7: Code Complete, awaiting SA code review (see [Slice 7 implementation notes](#slice-7-implementation-notes)); migration 20261149 written, not applied. Slice 8: Code Complete, awaiting SA code review (see [Slice 8 implementation notes](#slice-8-implementation-notes)); migration 20261150 (C7-1) written, not applied
**Branch:** one branch per slice, created by RM at each slice's kickoff (proposed names in [§4](#4-slice-overview)). At the time of writing the folder is on `fix/invoice-card-follows-the-chaser`, which is already merged as #756. This workplan file is not code; RM decides which slice's PR carries it (proposal: slice 1).

## Overview

Phase A makes the Business OS advisor learn from the owner's reactions and puts an approval step in front of the riskiest automatic client sends. This workplan follows the SA's eight-slice build order exactly. Each slice is its own branch, its own PR and one commit through the ship drill. For each slice it lists the requirement ids covered, the files to touch (paths checked against the tree on 2026-12-07), new files, migrations with reserved numbers, migration timing, env steps, tests, translations and the acceptance criteria QA runs. It also answers the five items the SA approval asked the workplan to cover: the full J-R9 sender list, `recordManualSend` on conflict, the per-sender "edit" scope, how the prioritizer receives `state.learned` in the detect cron, and the deployed-agent refresh for A4. Where the requirement contradicts itself, or a ruling cannot be built as written, it is listed in [§15](#15-questions-for-sa-before-code) with a default, not decided silently.

---

## Table of Contents

1. [Analysis summary](#1-analysis-summary)
2. [Items the SA approval asked the workplan to cover](#2-items-the-sa-approval-asked-the-workplan-to-cover)
3. [Shared design (applies to slices 4 to 8)](#3-shared-design-applies-to-slices-4-to-8)
4. [Slice overview](#4-slice-overview)
5. [Migration reservations](#5-migration-reservations)
6. [Slice 1: A0-read, one reader, honest ranking](#6-slice-1-a0-read-one-reader-honest-ranking)
7. [Slice 2: A0-honesty, cards say only what will happen](#7-slice-2-a0-honesty-cards-say-only-what-will-happen)
8. [Slice 3: Hypotheses pause and A4 email enquiry alert](#8-slice-3-hypotheses-pause-and-a4-email-enquiry-alert)
9. [Slice 4: J-1, registry and resolver, read-only](#9-slice-4-j-1-registry-and-resolver-read-only)
10. [Slice 5: J-2, the gate at send](#10-slice-5-j-2-the-gate-at-send)
11. [Slice 6: A1, reactions](#11-slice-6-a1-reactions)
12. [Slice 7: A2, held for approval](#12-slice-7-a2-held-for-approval)
13. [Slice 8: A3, the two rule checks switched on](#13-slice-8-a3-the-two-rule-checks-switched-on)
14. [Post-deploy and env steps (consolidated)](#14-post-deploy-and-env-steps-consolidated)
15. [Questions for SA before code](#15-questions-for-sa-before-code)
16. [Task checklist](#16-task-checklist)
17. [Risks](#17-risks)
18. [SA Workplan Review](#sa-workplan-review)
19. [SA Review Notes](#sa-review-notes)
20. [QA Testing Report](#qa-testing-report)
21. [Commit Info](#commit-info)
22. [Change History](#change-history)

---

## 1. Analysis summary

| Area | What Phase A touches |
|---|---|
| Learn and rank | `lib/business-os/insight/learn/attention.ts`, `learn/buildLearned.ts`, `prioritizer/InsightPrioritizer.ts`, `state/buildBusinessState.ts`, `app/api/cron/insight-detect/route.ts` |
| Advisor | `components/business-os/insight/InsightAdvisorCard.tsx` (3,776 lines), `app/api/business-os/insights/route.ts`, `insight/automation/AutomationManager.ts`, `insight/coverage/coveredDetectors.ts`, `insight/kernel/TriggerableProcesses.ts`, `insight/detectors/DetectorEngine.ts` |
| Advisor dispatch | `insight/automation/InsightActionEnqueuer.ts`, `lib/services/InsightActionDispatchService.ts` (`sendInvoiceChase` :290, `followupNudge` :836, `bookingReminder` :907), `lib/repositories/InsightActionRepository.ts` |
| Chasers | `lib/business-os/gaps/automations.ts`, `lib/services/PaymentReminderService.ts` (`dispatchReminderRow` :746), `lib/services/LeadResponseDispatchService.ts` (`chaseQuote` :241, `remindAboutMeeting` :448, `inviteOrChaseLead` :522, `chaseIntake` :721), `lib/services/IntakeReminderService.ts`, `lib/scheduling/abandonedRecovery.ts` (`sendAbandonedRecoveries` :201, `sendOneRecovery`), `lib/services/ProposalSendService.ts` (`sendQuoteReminder` :997), `lib/services/LeadBookingLinkService.ts` (`sendBookingLink` :119) |
| Agents | `lib/business-os/automations/catalog.ts`, `automations/types.ts`, `automations/install.ts` (`refreshPlan` :2087), `automations/agents/draftClientReplies.steps.json`, `draftClientRepliesOutlook.steps.json`, `lib/business-os/bizql/mutate/MutateExecutor.ts`, `lib/business-os/catalog/catalog.ts`, `lib/business-os/receptionist/sendPortalDoor.ts`, `lib/execution/scheduledAgentRunner.ts` |
| Who handles this | `lib/business-os/gaps/coverage.ts`, `gaps/definitions.ts`, `lib/business-os/briefing/BriefingFactsService.ts` |
| Needs-you | `components/business-os/insight/NeedsYouCard.tsx` (5,326 lines), `gaps/types.ts`, `gaps/needsYouPresenter.ts`, `gaps/mostUrgent.ts`, `lib/business-os/journeyGapFix.ts` (`gapFixAction`) |
| Reactions | `owner_insight_history`, `lib/business-os/insight/repository/InsightRepository.ts` (`logHistory` ~:2490-2516), `lib/business-os/mail/draftOutcome.ts`, `lib/business-os/insight/outcome/MeasurementRepository.ts` (`lastVerdicts` :383) |
| Alerts | `lib/services/LeadAlertService.ts` (`notifyOwnerOfLead` :113) |
| Tables | new `client_send_decisions`; widened `owner_insight_history`; two new `business_profiles` switch columns (OQ-15); `payment_reminders.status` gains the documented value `skipped` (no DDL) |

**Facts re-checked on 2026-12-07 that change or confirm the requirement**

| # | Fact | Effect on the plan |
|---|---|---|
| E-1 | `owner_insight_history` is read by two code paths only: `learnAttention` (`attention.ts` :51) and `InsightPrioritizer.loadOwnerHistory` (:454). The written path is `InsightRepository.logHistory` (:2504). `hooks/useInsights.ts` and `insights/route.ts` mention it only in comments. Scripts `clear-insight-data.ts`, `seed-insight-test-data.ts`, `generate-test-account-cleanup-sql.ts` touch it | The A0 source guard allow-lists `scripts/` with a reason (dev tooling, not product code) and the cleanup generator |
| E-2 | `learnAttention` already returns the `unreadable` state on a failed read, but logs at `warn` and reads the whole history with no window | Slice 1 moves the query to the repository, logs at `error`, adds the 90-day window (R-5) |
| E-3 | The detect cron already builds `buildBusinessState` per user before ranking (`insight-detect/route.ts` :470), and calls `getTopInsights` at :665 | R-5 is cheap: pass `state?.learned` into `getTopInsights`. See [§2.4](#24-how-the-prioritizer-receives-statelearned-in-the-detect-cron) |
| E-4 | `recordManualSend` uses `upsert(..., { onConflict: 'kind,contact_id,entity_id', ignoreDuplicates: true })` | On conflict with a `pending` row it does nothing, so the pending automatic row still sends. See [§2.2](#22-recordmanualsend-on-conflict) |
| E-5 | `refreshPlan` has two callers: the agents-list read (:917) and install (:2271). No run-time refresh | A4 needs a one-off post-deploy refresh. See [§2.5](#25-a4-reaching-deployed-agents) |
| E-6 | The `insight-hypotheses` cron runs weekly (`30 4 * * 0`, Sundays 04:30 UTC) | The pause probe must span a Sunday run |
| E-7 | Catalog actions with `risk: 'send'`: `contacts.send_portal_door`, `contacts.invite`, `contacts.send`, `invoices.remind`, `invoices.send`, `abandoned_bookings.remind`, `proposals.create_and_send`, `proposals.send`, `proposals.remind`, `bookings.resend_confirmation`, `bookings.send_intake` | All of them enter the J-R9 sender list ([§2.1](#21-the-full-j-r9-sender-list)) |
| E-8 | Client email goes out through `lib/notifications/emailTransport` | The A3 bypass guard keys on importers of that module ([§3.7](#37-the-two-guards-that-keep-it-true)) |
| E-9 | Adding a catalog verb changes `business-os-plugin-v2.json`, which `lib/business-os/entitlements/__tests__/chatActionMap.invariant.test.ts` imports | Slice 3 runs the `business-os-entitlements` checklist and `npm run test:bos-entitlements`, even though nothing imports the module directly |
| E-10 | No file Phase A touches contains `console.*` (counted on 2026-12-07 across every file named in this plan, including routes and `YourStaffCard.tsx`) | Nothing to flag under CLAUDE.md § Logging. Each slice re-counts its own files at code review |
| E-11 | New tenant tables are registered in three places: `lib/business-os/purge/descriptors.ts`, `lib/business-os/businessOwnedTables.ts`, and the generated operator cleanup function (`scripts/generate-test-account-cleanup-sql.ts`, see `20261140_*`) | `client_send_decisions` needs a generated cleanup migration beside M-1; widening `owner_insight_history` may need one beside M-2 (NOT NULL order, new FK) |

**Deprecated patterns found (flagged, not extended):** `sendInvoiceChase`, `followupNudge`, `LeadBookingLinkService`, `IntakeReminderService`, `chaseIntake` and `gaps/definitions.ts` call `supabaseServer` directly (rule 1). Phase A adds no new direct query on any touched line; every new read goes through a repository method.

---

## 2. Items the SA approval asked the workplan to cover

### 2.1 The full J-R9 sender list

Every function that can reach a client, the job it serves, the sender id it passes to the gate, and the slice where the gate call lands. "Sender id" is the value of the required `sender` argument (R-3, OQ-12).

| # | Send function (file) | Called by | Job | Sender id | A3 checks (slice 8) |
|---|---|---|---|---|---|
| S-1 | `PaymentReminderService.dispatchReminderRow` before-due / due-today (`lib/services/PaymentReminderService.ts`) | `payment-reminders` cron | `invoice_chase` | `chaser:chase_invoices` | yes |
| S-2 | `PaymentReminderService.dispatchReminderRow` overdue milestones (same file) | `payment-reminders` cron | `invoice_chase` | `chaser:chase_invoices` | yes |
| S-3 | `sendInvoiceChase` (`lib/services/InsightActionDispatchService.ts`) | `invoices.remind` (agent `chase_overdue_invoices`) | `invoice_chase` | `agent:chase_overdue_invoices` | yes |
| S-4 | `sendInvoiceChase` | `insight_actions.chase_invoice` (advisor) | `invoice_chase` | `advisor:chase_overdue_invoices` | yes |
| S-5 | `/api/payments/invoices/[id]/chase` → `sendInvoiceChase` path with `askedByAPerson` | Needs-you `chase_payment` | `invoice_chase` | `owner` | never (J-R8) |
| S-6 | `/api/payments/invoices/[id]/send` | Needs-you `deliver_invoice`; `invoices.send` from chat | `invoice_delivery` | `owner` | never |
| S-7 | `invoices.send` from an **agent run** (`MutateExecutor.ts` :862) | any agent plan | `invoice_delivery` | `agent:<id>` | J only |
| S-8 | `chaseQuote` → `sendQuoteReminder` (`LeadResponseDispatchService.ts`, `ProposalSendService.ts`) | `lead-response` cron, kinds `quote_chase`, `quote_last_call` | `quote_follow_up` | `chaser:chase_quotes` | yes |
| S-9 | `sendQuoteReminder` via `proposals.remind` (`MutateExecutor.ts` :974) | agent `follow_up_stalled_deals` | `quote_follow_up` | `agent:follow_up_stalled_deals` | yes |
| S-10 | `/api/business-os/proposals/[id]/remind` → `sendQuoteReminder` | Needs-you `chase_quote` | `quote_follow_up` | `owner` | never |
| S-11 | `/api/business-os/proposals/[id]/send`; `proposals.send` / `proposals.create_and_send` from chat | Needs-you `send_quote`, chat | `quote_first_send` | `owner` | never |
| S-12 | `proposals.send` / `proposals.create_and_send` from an **agent run** | any agent plan | `quote_first_send` | `agent:<id>` | J only |
| S-13 | `inviteOrChaseLead` → `sendBookingLink` (`LeadResponseDispatchService.ts`, `LeadBookingLinkService.ts`) | `lead-response` cron, kinds `invite`, `chase` | `lead_enquiry` | `chaser:reply_to_enquiries` | none (OQ-5; leads carry no amount) |
| S-14 | `sendBookingLink({ reminder: true })` via `contacts.invite` (`MutateExecutor.ts` :520) | agent `follow_up_new_enquiries` | `lead_enquiry` | `agent:follow_up_new_enquiries` | none |
| S-15 | same, agent `rebook_quiet_clients` | agent | `client_rebook` | `agent:rebook_quiet_clients` | none |
| S-16 | same, agent `win_back_quiet_clients` | agent | `client_win_back` | `agent:win_back_quiet_clients` | none |
| S-17 | `/api/crm/contacts/[id]/send-booking-link` → `sendBookingLink({ trigger: 'owner' })` | Needs-you `send_booking_link` | `lead_enquiry` | `owner` | never |
| S-18 | `followupNudge` (`InsightActionDispatchService.ts` :836) | `insight_actions.followup_nudge` | per detector (W-Q3): `lead_enquiry`, `client_rebook`, `client_win_back`, `abandoned_checkout` | `advisor:send_followup_nudge` | none |
| S-19 | `bookingReminder` (`InsightActionDispatchService.ts` :907) | `insight_actions.booking_reminder` | `booking_reminder` | `advisor:send_reminder_sequence` | none |
| S-20 | `remindAboutMeeting` (`LeadResponseDispatchService.ts` :448) | `lead-response` cron, kind `meeting_reminder` | `booking_reminder` | `chaser:remind_about_meeting` | none |
| S-21 | `bookings.resend_confirmation` from an agent run | any agent plan | `booking_confirmation` (SA 5b CR5b-1; was `booking_reminder`) | `agent:<id>` | none |
| S-22 | `chaseIntake` (`LeadResponseDispatchService.ts` :721) → `BookingEmailService.sendIntakeFormRequest` | `lead-response` cron, kind `intake_chase` | `intake_chase` | `chaser:chase_intake` | none |
| S-23 | `IntakeReminderService` day-before send (`lib/services/IntakeReminderService.ts`) | `intake-reminders` cron | `intake_chase` | `chaser:intake_reminder` (new entry, OQ-15) | none |
| S-24 | `/api/scheduling/bookings/[id]/intake`; `bookings.send_intake` from chat | Needs-you `chase_intake`, chat | `intake_chase` | `owner` | never |
| S-25 | `bookings.send_intake` from an agent run | any agent plan | `intake_chase` | `agent:<id>` | none |
| S-26 | `sendAbandonedRecoveries` / `sendOneRecovery` (`lib/scheduling/abandonedRecovery.ts`) | `abandoned-bookings` cron | `abandoned_checkout` | `chaser:abandoned_recovery` (new entry, OQ-15) | none |
| S-27 | `sendOneRecovery` via `abandoned_bookings.remind` (`MutateExecutor.ts` :631) | agent `recover_abandoned_checkouts` | `abandoned_checkout` | `agent:recover_abandoned_checkouts` | none |
| S-28 | `sendPortalDoor` (`lib/business-os/receptionist/sendPortalDoor.ts` :116) via `contacts.send_portal_door` | agents `draft_client_replies`, `draft_client_replies_outlook` | `client_reply` | `agent:draft_client_replies` / `agent:draft_client_replies_outlook` | none |
| S-29 | `/api/business-os/gaps/reply` action `send` / `write` | Needs-you drafted reply | `client_reply` | `owner` | never |
| S-30 | `contacts.send` (`MutateExecutor.ts` :550) from an **agent run** | any agent plan | `client_message` (new, generic) | `agent:<id>` | none |
| S-31 | `contacts.send` from chat (`ConfirmationStore`) | chat | `client_message` | `owner` | never |
| S-32 | `/api/scheduling/bookings/[id]/cancel` (client notice) | Needs-you `cancel_booking` | `booking_cancel` | `owner` | never |
| S-33 | `/api/payments/refunds` (client notice) | `RefundModal` | `refund` | `owner` | never |
| S-34 | `proposals/[id]/extend` → `sendQuoteReminder` variant `extended` (N-1) | owner, "tell the client" | `quote_follow_up` | `owner` | never. **5a** |
| S-35 | `scheduling/bookings/[id]/resend`, intake and confirmation variants (N-2) | owner | `intake_chase` / `booking_reminder` | `owner` | never. 5b |
| S-36 | `scheduling/bookings/[id]` PATCH, intake request (N-3) | owner | `intake_chase` | `owner` | never. 5b |
| S-37 | `business-os/refund-requests/decide` (N-4) | owner | `refund` | `owner` | never. 5b |
| S-38 | `.../meeting-cancel` (N-6) | owner | `booking_cancel` | `owner` | never. 5b |
| S-39 | `.../refund` (N-6) | owner | `refund` | `owner` | never. 5b |
| S-40 | Catalogue side-effect verbs (N-7): `bookings.cancel`, `.delete`, `.complete`, `.create` (`CATALOG_SIDE_EFFECT_SENDS`) | chat or any agent | `booking_cancel` / `invoice_delivery` / `intake_chase` | `owner` or `agent:<id>` | none. Declared and guarded in 5a; gate wiring 5b |
| S-41 | `sendInvoice` callers that are neither the owner nor a registered sender: accepted quote, billed stage, abandoned-quote cron, legacy `invoice_chase` kind | the client's or owner's own act | `invoice_delivery` | `system:<reason>` | record only (`owner_only`). **5a** |
| S-42 | `send_booking_link` press on an email enquiry (5a-X) | owner | `email_enquiry` | `owner` | never. **5a** (every automatic sender refused, OQ-14) |
| S-43 | `proposals/[id]/resend` → `resendProposal` (found in 5a, not in N-1 to N-7) | owner | `quote_first_send` | `owner` | never. 5b (SA ruling on S5a-D13; named in the bypass guard, CR5a-3) |

**Not client senders (excluded from the list, with reason, in the guard's allow-list):** `LeadAlertService` owner alerts, `remind_about_meeting` with `notify_owner`, daily briefing, admin and auth mail, issue-report mail, `assess_refund_requests` (writes an opinion), `import_leads_from_sheet`, `auto_complete_meetings`. Dev completes the list during slice 4 by enumerating every importer of `lib/notifications/emailTransport` and `BookingEmailService`; any importer not in either list fails the guard.

### 2.2 `recordManualSend` on conflict

`LeadResponseRepository.recordManualSend` (`lib/repositories/LeadResponseRepository.ts` :220) upserts with `ignoreDuplicates: true` on `(kind, contact_id, entity_id)`. When the sweep has already queued a `pending` `intake_chase` row for the booking, the owner's press inserts nothing and **the pending row stays pending**. The next `lead-response` run then sends the automatic chase on top of the owner's press: the double send J-R8 forbids. When the existing row is already `sent`, nothing is lost.

**Fix (slice 5b, J-R8):** the owner press records an `owner` decision through the gate and, **once the owner's send has succeeded** (SA, SR-6), the supersede step closes every `pending` row for the same job and entity as `skipped` with reason `sent_by_owner`, through a new `LeadResponseRepository.supersedePending({ userId, jobKinds, entityId, decisionId })` (user-scoped, `status = 'pending'` only, so a row already claimed as `processing` is left to lose at its own gate call). `recordManualSend` itself is not changed (surgical). A row in `processing` at the moment of the press is stopped by the claim: its dispatch calls the gate, finds the `owner` row inside the interval and refuses with `sent_by_owner`.

### 2.3 Per-sender "edit" scope (R-4)

"Edit and send" is an **owner note** rendered above the template's fixed content, passed as an explicit `ownerNote` parameter (plain text, Zod `string().trim().max(500)`, HTML-escaped by the template, never replacing the fixed copy, amount or pay link).

In Phase A only senders that A3 can hold need an edit path (holds come only from the A3 checks; J refusals are not holds):

| Sender | Template | Edit in Phase A | Note |
|---|---|---|---|
| S-1, S-2 `PaymentReminderService` | `sendEmailReminder` (:947) | yes, email only | SMS and in-app channels: Edit hidden, Send and Don't send remain (an SMS has no room for a note and the in-app copy is fixed) |
| S-3, S-4 `sendInvoiceChase` | invoice chase email | yes | |
| S-8, S-9 `sendQuoteReminder` | `lib/email/templates/proposal` reminder | yes | |
| S-13, S-14 lead | booking link | not reachable | never held (OQ-5, no amount) |
| every other sender | n/a | not reachable | no A3 checks in Phase A |

If a template cannot take the note without changing its fixed copy, Edit is hidden for that sender and the hold card offers Send and Don't send only. Dev records the finding per template in slice 7 task 7.3.

### 2.4 How the prioritizer receives `state.learned` in the detect cron

- `InsightPrioritizer.prioritize` / `getTopInsights` gain an optional `learned?: LearnedFace` argument (after `coveredDetectorIds`). `loadOwnerHistory` and `loadRecordedConcerns` are removed from the class (A0-R1, A0-R2); history and concerns come only from `learned.attention` and `learned.onboarding`.
- `app/api/cron/insight-detect/route.ts` already holds `state` from :470. It passes `state?.learned` at :665.
- When `state` failed to build, `learned` is `undefined` and the prioritizer applies **no** history or verdict term (neutral), exactly as for the `unreadable` read state. Concerns fall back to none, which is the existing open direction (no lift, nothing demoted).
- The other `prioritize` caller (:810, inside the class) and `scripts/verify-insights.ts` pass nothing and get neutral ranking; the script gains an optional `buildLearned` call so it still ranks realistically.
- `buildLearned` is not called twice: the cron already builds it inside `buildBusinessState`.

### 2.5 A4 reaching deployed agents

Plans live in `pilot_steps`. Editing `draftClientReplies.steps.json` and `draftClientRepliesOutlook.steps.json` changes `planVersion(automation.steps)`; `refreshPlan` rewrites `pilot_steps` only when the owner opens the agents list or reinstalls. The plan:

1. Code (slice 3): export a thin wrapper `refreshInstalledPlan(userId, agentRow)` from `install.ts` around the existing private `refreshPlan` (additive, no behaviour change), and add `scripts/refresh-installed-agent-plans.ts --automation draft_client_replies,draft_client_replies_outlook [--apply]`. Dry run by default: lists each installed agent (by id, never by owner name) whose stored `planVersion` differs. `--apply` calls the wrapper per agent, user-scoped through `AgentRepository.updatePilotSteps(id, userId, steps)`.
2. **Order:** the new plugin verb must be live before any plan calls it. The refresh runs only **after the slice 3 deploy is Ready** on production. An earlier refresh would make the receptionist fail at the new step.
3. **Env step (post-deploy, production tier, user-executes):** run the script dry, then with `--apply`, from a shell holding the production service key. Recorded per `env-change-protocol` (memory: localhost runs against production, so this is a production write).
4. **Probe that can fail:** a read-only SQL count of installed `draft_client_replies` / `draft_client_replies_outlook` agents whose `agent_config->'business_os_automation'->>'planVersion'` differs from the deployed value, expected `0`, and a check that each `pilot_steps` contains the new step id. Run once before `--apply` (must be non-zero, proving the probe can fail) and once after.
5. **Gate changes need no plan refresh** (OQ-12): the gate lives in shared send functions in deployed code. Exception to verify in slice 5: if any shipped plan reads a field from a send verb's output that the held/skipped outcome changes (for example `invite_contacts` `sent`), the plan JSON changes too and the same script runs after that deploy. Dev greps `lib/business-os/automations/agents/*.steps.json` for output references in slice 5 task 5.12.

---

## 3. Shared design (applies to slices 4 to 8)

### 3.1 Jobs (R-2)

`lib/business-os/jobs/jobs.ts` (new; pure data, no repository imports, same rule as `gaps/automations.ts`):

- `JobId` union: `invoice_chase`, `invoice_delivery`, `quote_follow_up`, `quote_first_send`, `lead_enquiry`, `client_rebook`, `client_win_back`, `abandoned_checkout`, `booking_reminder`, `intake_chase`, `client_reply`, `client_message`, `booking_cancel`, `refund`.
- `JOB_KEYS: Record<JobId, { entityType; minInterval }>` holds only what is not a sender: the entity the job is keyed on and its minimum interval. Intervals reference existing constants, never new numbers:

| Job | Entity | Minimum interval (proposal, SA confirms) | Source |
|---|---|---|---|
| `invoice_chase` | invoice | 40 h | `MIN_HOURS_BETWEEN_REMINDERS` (`lib/payments/overdueMilestones.ts` :78) |
| `quote_follow_up` | proposal | the weekly limit | `sendQuoteReminder`'s weekly constant (`ProposalSendService.ts` ~:1058, exported) |
| `lead_enquiry` | contact | `CHASE_AFTER_MS` (5 days) | `LeadResponseDispatchService.ts` (exported) |
| `client_rebook`, `client_win_back` | contact | 7 days | today the "last week" line lives only in each find; W-Q4 |
| `abandoned_checkout` | contact id, else `email:<lowercased>` | 7 days | `ONE_PER_ADDRESS_DAYS` (`abandonedRecovery.ts` :267, exported) |
| `booking_reminder`, `client_reply` | booking / thread | once per entity | existing per-entity rule |
| `intake_chase` | booking | 24 h | W-Q4 |
| `invoice_delivery`, `quote_first_send`, `client_message`, `booking_cancel`, `refund` | invoice / proposal / contact / booking / payment | no automatic interval; owner rows only, agent rows J-checked | |

- `jobId` becomes **required** on: every `OPERATIONAL_AUTOMATIONS` entry that contacts a client, every `AUTOMATION_AGENTS` entry whose plan sends, every `TRIGGERABLE_PROCESSES` entry, and the Needs-you send-action map (`NEEDS_YOU_SEND_JOBS` beside `endpointFor`, typed `Record<GapAction, JobId | 'none'>`, so a new action is a type error until mapped).
- Order of senders and windows are **derived** in `lib/business-os/jobs/senderOrder.ts` (pure): invoice chaser window from the owner's milestones (`overdueMilestones`), agent window after the chaser's last milestone up to `planInputs(...).stop_after_days`, then the owner. No sender list is re-declared (R-2).

### 3.2 Resolver (R-3, J-R4, J-R5)

- `lib/business-os/jobs/whoHandles.ts` (new, pure): `whoHandles(jobId, entity, facts) → { handler: 'chaser' | 'agent' | 'owner' | 'nobody', sender?: SenderId, until?: string, readState: 'ok' | 'unknown' }`.
- `lib/business-os/jobs/loadHandlerFacts.ts` (new, server-only): one batched load per `buildBusinessState` and per sender run per user: switches (`BusinessProfileRepository`), installed agents and their `planInputs` (`AgentRepository`), `coverageByBoth` (`gaps/coverage.ts`), and live claims and holds (`ClientSendDecisionRepository`, from slice 5; in slice 4 the claim part is empty). Read once, passed down; never per card or per row.
- **Display fail-open:** `readState: 'unknown'` → `handler: 'owner'`, shown in Needs-you.
- **Send fail-closed:** the gate turns `unknown` into a `refuse` row with `resolver_unreadable` and the queue row is **deferred** (`next_attempt_at` + backoff), never terminal (R-3).

### 3.3 The gate (R-3, A3-R1)

`lib/business-os/jobs/preSendGate.ts` (new, server-only):

```typescript
preSendGate({ userId, jobId, entity, contactId, sender, origin, message, amount?, currency? })
  → { verdict: 'pass' | 'hold' | 'refuse' | 'owner', decisionId, reasons }
```

Order: (1) `sender === 'owner'` → `owner` row, return; after the owner's send succeeds, the caller supersedes pending queue rows and live holds for the job and entity (`sent_by_owner`) (SA, SR-6); (2) ownership via `whoHandles` (J-R2) → `refuse owned_by:<sender>`; (3) the claim via `claim_client_send` (J-R3) → `refuse duplicate_within:<job>`; (4) from slice 8, the A3 checks → `hold`; (5) `pass`. The pass row is written **before** the send (claim-first). If the provider definitely rejects the send, the caller sets `send_failed_at` on the decision so the claim does not block a retry; a timeout or unknown outcome keeps the claim (W-Q5 as ruled by SA). The gate never loads an entity by a bare id: it receives `entity` and `contactId` from a user-scoped read the send function already made (SA, SR-12).

Every send function in [§2.1](#21-the-full-j-r9-sender-list) takes a **required** `sender: SenderId` parameter with no default. A held or refused outcome returns `{ data: { held | skipped: true, reason, decisionId } }`, never `error` (A2-R3).

### 3.4 Stores (R-1)

- `client_send_decisions` (M-1): columns per R-1, plus `briefed_at timestamptz` (OQ-8: the expired card stays until the briefing has named it once, at most 24 h) and `entity_id text` (abandoned checkout keys on an address when no contact exists). A failed send is recorded in its own column `send_failed_at`, not as a `hold_status` value (W-Q5 as ruled by SA).
- `ClientSendDecisionRepository` (`lib/repositories/`, `new-repository` skill): the only `.from('client_send_decisions')`. User-scoped methods for routes and the gate; `⟨unscoped-by-design⟩` only on the expiry RPC call.
- `owner_insight_history` widened (M-2), written only by `OwnerReactionRepository` (slice 1 read methods, slice 6 write methods).

### 3.5 Tenant isolation (`tenant-isolation-guard`)

| Path | Guard |
|---|---|
| Gate (service role, in crons and agent runs) | `userId` comes from the row being processed (`row.user_id`, `ctx.userId`), never from a payload. Decision insert built from an allow-list; `user_id` set last |
| `claim_client_send`, `expire_held_sends` | `SECURITY DEFINER`, `SET search_path`, `REVOKE ALL ... FROM anon, authenticated, public`; `p_user_id` passed from the processed row |
| Approve / edit / reject routes | `getUser()`, Zod, then `ClientSendDecisionRepository.findById(decisionId, user.id)`; `!data` → 404 `access_denied` before any effect. Release re-reads the target entity user-scoped |
| Expiry | inserts the `ignored` reaction with the held row's `user_id`, in the RPC |
| Reaction writes from routes | `user_id` from `getUser()`; entity ids taken from the already-authorised action, not re-read from the body |
| A4 alert verb | contact ownership pre-check `crmContactRepository.findById(contactId, ctx.userId)` before the claim or the alert |
| RLS on `client_send_decisions` | owner may `SELECT` own rows; no insert, update or delete policy; writes only through the service role (the `20261004_payment_tables_write_lockdown` shape) |

Required test per path: a foreign id returns `access_denied` and the mutating repository method is never called.

### 3.6 Durable drain (`durable-queue-drain`)

- The gate runs at **dispatch** inside the existing claimed drains, not at enqueue (step 6).
- Held, refused and superseded queue rows go terminal in their own queue (`skipped`); `payment_reminders` gains the documented value `skipped` (no CHECK on that column; the M-1 pre-check proves it).
- Expiry is the `expire_held_sends(p_batch)` claim RPC (`FOR UPDATE SKIP LOCKED`), called from the existing `lead-response` cron (`*/5`, `maxDuration` 60 s) after the drain, with a batch limit and a remaining-time check. No new `vercel.json` entry.
- A `resolver_unreadable` deferral does **not** consume a send attempt (the `payment_reminders` reaper dead-letters at its attempt limit, which would make a transient read error terminal). Senders with no queue row (agents, `IntakeReminderService`, the abandoned sweep, portal doors) "defer" by not stamping, so their next run retries (SA, SR-11).
- F-5 (`IntakeReminderService` select-then-send): the claim row is inserted before the send, so two overlapping hourly runs cannot both pass.

### 3.7 The two guards that keep it true

- **J-R9 sender-list guard** (`lib/business-os/jobs/__tests__/everySenderHasAJob.guard.test.ts`): enumerates `OPERATIONAL_AUTOMATIONS` entries with a queue, `AUTOMATION_AGENTS` whose plan contains a send verb (read from the plan JSON, not a list), every `InsightActionKind`, every `TRIGGERABLE_PROCESSES` entry, every Needs-you action in `endpointFor` plus the handlers outside it, and every catalog action with `risk: 'send'`. Fails when one has no `jobId`. A fixture adds a fake sender and proves the guard fails.
- **A3 bypass guard** (`lib/business-os/jobs/__tests__/everySenderPassesTheGate.guard.test.ts`): (a) each function in §2.1 contains a `preSendGate(` call before its transport call; (b) every importer of `lib/notifications/emailTransport` and of `BookingEmailService` send methods is either a §2.1 file or in a reasoned allow-list (owner and platform mail). A fixture file that imports the transport without the gate proves the guard fails.
- **Store guard** (`lib/repositories/__tests__/oneWriterPerStore.guard.test.ts`): any `.from('client_send_decisions')` outside its repository, or any `.from('owner_insight_history')` outside `OwnerReactionRepository`, fails. `scripts/` and the cleanup generator are allow-listed with reasons.

### 3.8 Rules held in every slice

- Act stage stays at `act_on_approval`; nothing reads or raises `AUTONOMY_IN_FORCE`.
- Agents never move money: no new verb touches `transactions`, `refunds` or payment state (the existing `anAgentMayNotMoveMoney.guard.test.ts` stays green).
- Never sum or compare money across currencies: A3 check 1 works within one currency; the hold card shows amount and currency from the invoice or proposal.
- No detector deleted (A0-R22 removes card actions, not detectors). The unreachable snooze code (`InsightDetailModal.tsx`, `useInsights.selectInsight`, GET `insights/[id]`) is left untouched (OQ-3, R-7).
- No plugin-specific rule in the gate, the checks or any prompt.
- Copy: en, he, es for every new string; Hebrew gender-neutral (infinitives, passive or plural forms); no em dash in user-facing copy; plurals correct at one.
- Entitlements: no plan gating. Only slice 3 changes something the entitlements invariants read (the plugin JSON); that slice runs the skill checklist.

---

## 4. Slice overview

| # | Slice | Proposed branch | Size | Migration | Env change |
|---|---|---|---|---|---|
| 1 | A0-read: one reader, honest ranking | `feature/learning-loop-a1-one-reader` | 🟡 M | none | none |
| 2 | A0-honesty: cards say only what will happen | `feature/learning-loop-a2-honest-cards` | 🔴 L | **20261144** (OQ-15 switches; added, see W-Q1) | migration apply before merge |
| 3 | Hypotheses pause + A4 alert | `feature/learning-loop-a3-enquiry-alert` | 🟡 M | none | hypotheses env var check; plan refresh after deploy |
| 4 | J-1: registry and resolver, read-only | `feature/learning-loop-a4-who-handles` | 🔴 L | none | none |
| 5a | J-2a: store, claim, gate; money and quote senders (S-1 to S-12) and their owner routes (SA, SR-1) | `feature/learning-loop-a5a-send-gate` | 🔴 L | **20261145** (M-1), **20261146** (M-1b cleanup) | M-1 before merge; M-1b right after the deploy is Ready |
| 5b | J-2b: every other sender (S-13 to S-33), F-3, F-5, `recordManualSend` supersede, OQ-2 nudge check (SA, SR-1) | `feature/learning-loop-a5b-send-gate` | 🔴 L | none | none |
| 6 | A1: reactions | `feature/learning-loop-a6-reactions` | 🔴 L | **20261147** (M-2), **20261148** (M-2b cleanup, required: the new FK enters the generator's FK review) | M-2 before merge; M-2b right after the deploy is Ready |
| 7 | A2: held for approval | `feature/learning-loop-a7-held` | 🔴 L | **20261149** (M-3) | migration before merge |
| 8 | A3: rule checks on | `feature/learning-loop-a8-rule-checks` | 🟡 M | none | none |

Slices 2 and 3 are independent and may run in parallel. Every other slice starts from `main` with the previous slice merged.

---

## 5. Migration reservations

Next free number checked on 2026-12-07: highest in `supabase/migrations/` and on `origin/main` is `20261143`; no remote branch and no `supabase/held/` file uses `20261144`-`20261149`. TL records the reservations in the coordination file before slice 2 starts. Every file is `<number>_<slug>.sql`, eight digits, unique (`migrationNumberUnique.guard.test.ts`), single `BEGIN; ... COMMIT;`, with a header naming its timing, order guard and rollback path.

| Number | File | Slice | Rollback | Pre-check | Checker | Timing (supabase-ops §4 test) |
|---|---|---|---|---|---|---|
| 20261144 | `20261144_chaser_switches_abandoned_and_intake.sql` | 2 | `supabase/SQL Scripts/20261144_chaser_switches_abandoned_and_intake_rollback.sql` (drop both columns) | `scripts/precheck-chaser-switches-abandoned-intake.sql`: `business_profiles` exists; both columns absent | `scripts/check-chaser-switches-abandoned-intake-migration.sql`: both columns exist, `NOT NULL`, default `false`; count of rows still `NULL` = 0 | Deployed code does not read the columns → **before merge**, after SA code review and the user's diff approval |
| 20261145 | `20261145_client_send_decisions.sql` | 5 | `..._rollback.sql` (drop function, drop table) | `scripts/precheck-client-send-decisions.sql`: table and function absent; `payment_reminders.status` has **no** CHECK; `lead_responses` and `insight_actions` status CHECKs include `skipped` | `scripts/check-client-send-decisions-migration.sql`: table, columns, CHECKs, indexes, RLS enabled, exactly one SELECT policy, no write grant to `anon`/`authenticated`, function exists, `prosecdef = true`, no EXECUTE for `anon`/`authenticated` | Additive; deployed code ignores it → **before merge**, after review and diff approval |
| 20261146 | `20261146_operator_test_account_cleanup_client_send_decisions.sql` (generated by `scripts/generate-test-account-cleanup-sql.ts`) | 5a | generated rollback restores `20261140`'s function | generator's own pre-check shape | `scripts/check-test-account-cleanup-client-send-decisions-migration.sql`: version stamp, table present in step B | Order: after 20261145. The app pins the cleanup function's version stamp, so a mismatch in either direction makes the admin-only Danger Zone refuse (fail-safe). **Apply right after the deploy is Ready, in the same sitting** (SA ruling W-Q14) |
| 20261147 | `20261147_owner_reactions_widen_history.sql` | 6 | `..._rollback.sql` restores NOT NULLs **only if** no row has them NULL (else refuses; "no known undo for Needs-you rows", see risk R-9) | `scripts/precheck-owner-reactions-widen-history.sql`: current column count and NOT NULLs as in `20260801`; new columns absent; `client_send_decisions` present | `scripts/check-owner-reactions-widen-history-migration.sql`: nullability, new columns, reaction CHECK, the one-of CHECK, FK to `client_send_decisions`, the two partial UNIQUEs, the `hidden_until` index | Relaxing NOT NULL and adding nullable columns keeps deployed code working → **before merge** |
| 20261148 | `20261148_operator_test_account_cleanup_owner_reactions.sql` (generated; **required**, because the new `send_decision_id` FK must enter the generator's FK review table beside `owner_insight_history_insight_id_fkey`, SA) | 6 | generated | generated | generated | After 20261147, **right after the deploy is Ready, in the same sitting** (as 20261146) |
| 20261150 | `20261150_claim_declined_holds.sql` (slice 8, C7-1; added after the SA review, number checked free on 2026-12-08 in the folder, every remote branch and `supabase/held/`) | 8 | `..._rollback.sql` (restores the 20261145 body, character for character) | `scripts/precheck-claim-declined-holds.sql` (6 rows): function present, its body md5 equals 20261145's, the columns and hold lifecycle values the rule names, lockdown, `service_role` | `scripts/check-claim-declined-holds-migration.sql` (8 rows): function, prosecdef, search_path, grants, the new clause, the kept rules, body md5; rows 5 and 8 FAIL before the apply | Same signature and return shape, refuses only repeats of a declined hold, nothing declined exists before slice 8 → **before merge** |
| 20261149 | `20261149_expire_held_sends.sql` | 7 | `..._rollback.sql` (drop function) | `scripts/precheck-expire-held-sends.sql`: function absent; M-1 and M-2 objects present | `scripts/check-expire-held-sends-migration.sql`: function exists, `SECURITY DEFINER`, revoked, body hash | Additive → **before merge** |

Every apply follows `supabase-ops` §4: DO or the main session runs the pre-check and proves the checker fails on the pre-apply state; the user pastes only the migration; the checker and advisors run after; the record follows `env-change-protocol`.

**M-1 (20261145) contents.** `client_send_decisions` with: `id uuid pk`, `user_id uuid not null references auth.users on delete cascade`, `job_id text not null`, `entity_type text not null`, `entity_id text not null`, `contact_id uuid null`, `sender text not null`, `decision text not null check in ('pass','hold','refuse','owner')`, `reasons text[] not null default '{}'`, `inputs jsonb not null default '{}'`, `origin jsonb not null`, `message jsonb null`, `hold_status text null check in ('held','released','released_edited','rejected','expired','superseded')`, `held_at`, `expires_at`, `resolved_at`, `briefed_at`, `send_failed_at timestamptz null` (SA, W-Q5), `created_at default now()`; CHECK `decision = 'hold'` ⇔ `held_at` and `expires_at` set. Indexes: `(user_id, job_id, entity_id, created_at desc) where decision in ('pass','owner')` (the claim lookup); `(expires_at) where hold_status = 'held'` (expiry claim); `(user_id, hold_status) where hold_status is not null` (Needs-you). `claim_client_send(p_user_id, p_job_id, p_entity_type, p_entity_id, p_contact_id, p_sender, p_decision, p_reasons, p_inputs, p_origin, p_message, p_min_interval interval, p_hold_days int)`: `pg_advisory_xact_lock(hashtextextended(p_user_id::text || '|' || p_job_id || '|' || p_entity_id, 0))`; for `p_decision = 'owner'` always inserts (live holds are superseded by the caller **after** the owner's send succeeds, SA SR-6); otherwise returns the conflicting row when a `pass`/`owner` row **with `send_failed_at` NULL** or a live hold exists inside `p_min_interval` (`NULL` interval means once per entity), else inserts. Returns the row plus `claimed boolean`.

**M-2 (20261147) contents.** On `owner_insight_history`: drop NOT NULL on `insight_id`, `action`, `detector_id`, `category`, `severity` (`action` is added to R-1's list, W-Q6); add `recommendation_type text`, `reaction text check in ('approved','edited','dismissed','ignored','expired')`, `sub_reason`, `job_id`, `gap_id`, `action_id`, `entity_type`, `entity_id text`, `contact_id uuid`, `created_by_sender`, `draft_outcome`, `surface`, `send_decision_id uuid references client_send_decisions(id) on delete set null`, `hidden_until timestamptz`; CHECK `num_nonnulls(insight_id, gap_id, send_decision_id) >= 1`; CHECK `action is not null or reaction is not null`; partial UNIQUE `(send_decision_id) where send_decision_id is not null and reaction is not null`; partial UNIQUE `(user_id, gap_id, entity_id) where sub_reason = 'aged_out'` (A1-R11); index `(user_id, hidden_until) where hidden_until is not null`; `exposure_day date` with partial UNIQUE `(user_id, gap_id, entity_id, exposure_day) where action = 'viewed' and gap_id is not null` (SA ruling W-Q10). The `action` CHECK is unchanged. **Every reaction to a held send also carries `gap_id = 'held_for_approval'` and the entity ids** (SA, SR-2): `send_decision_id` is `ON DELETE SET NULL`, so a row holding only `send_decision_id` would violate the `num_nonnulls` CHECK when its decision row is deleted, and a user deletion or purge that cascades both tables would fail. The migration text test asserts this, and so does the M-3 test for the expiry insert.

**M-3 (20261149) contents.** `expire_held_sends(p_batch int) returns int`: claims `hold_status = 'held' and expires_at <= now()` rows `FOR UPDATE SKIP LOCKED LIMIT p_batch`, sets `expired` and `resolved_at`, inserts one `ignored` reaction per row (`user_id` from the row, `send_decision_id` set, `gap_id = 'held_for_approval'`, `on conflict do nothing` against the partial UNIQUE). Returns the count. It does **not** handle the A1-R11 `client_reply_waiting` age-out: that is a TypeScript step in the same cron run that reuses the gap's own exported age constant, so the 14-day rule has one definition rather than a second copy in SQL (SA, SR-5). Revoked from `anon`, `authenticated`.

---

## 6. Slice 1: A0-read, one reader, honest ranking

**Goal.** One reader of owner reaction history, ranking that treats a failed read as neutral, outcome verdicts in the existing preference term. Nothing sent changes.

**Requirement ids.** A0-R1, A0-R2, A0-R3, A0-R4, A0-R5 (90 days), A0-R9, A0-R14, A0-R15, A0-R16 (remove `runForAllUsers`), F-6; R-5, R-6 (outcomes part), R-7 (A0-R16).

**Files to modify**

| File | Change |
|---|---|
| `lib/business-os/insight/learn/attention.ts` | stop querying; call `ownerReactionRepository.listSince(userId, now - 90d)` and `MeasurementRepository.lastVerdicts`; log a failed read at `error` with `{ err }`; return `unreadable`; one snooze definition (`snoozed` → `dismissed`/`snoozed`, A1-R1); expose per-detector counts and verdicts |
| `lib/business-os/insight/learn/buildLearned.ts` | pass the repository through; the `attention` part's `.catch` logs at `error` |
| `lib/business-os/insight/prioritizer/InsightPrioritizer.ts` | remove `loadOwnerHistory` (:454-500) and `loadRecordedConcerns` (~:508); add optional `learned` to `prioritize` / `getTopInsights`; `calculatePreferenceScore` reads `learned.attention` and applies R-6 outcomes (+0.05 per `improved`, cap +0.15; -0.05 per `worsened`/`unchanged`, cap -0.10; `unmeasurable` 0) inside the existing clamp; no effect below 3 reactions |
| `app/api/cron/insight-detect/route.ts` | pass `state?.learned` at :665 |
| `lib/business-os/insight/repository/InsightRepository.ts` | `logHistory` delegates to `ownerReactionRepository.logInsightAction(...)`; returns the `RepositoryResult`. The caller keeps awaiting it, as today (`:1944`), but an error never changes the response (SA, SR-4: an un-awaited write can be dropped when the serverless function freezes after the response, and this setup has no `waitUntil`) |
| `lib/business-os/insight/detectors/DetectorEngine.ts` | remove `runForAllUsers` (:559) and nothing else |
| `scripts/verify-insights.ts` | optional `buildLearned` call so the script ranks with history |
| `lib/repositories/index.ts`, `lib/repositories/types.ts` | export the new repository and its types |

**New files**

| File | Purpose |
|---|---|
| `lib/repositories/OwnerReactionRepository.ts` | the one selector and writer of `owner_insight_history`: `listSince(userId, since)` and `logInsightAction(...)` with A0-R9 error handling. `listActiveHides` is **not** added here: it arrives in slice 6 with the `hidden_until` column (SA, SR-3: no schema-ready flag) |
| `lib/repositories/__tests__/OwnerReactionRepository.test.ts` | unit test per method, happy path plus error path |
| `lib/business-os/insight/learn/__tests__/oneReaderOfHistory.guard.test.ts` | A0 source guard: only `OwnerReactionRepository` selects from the table; only `attention.ts` interprets |
| `lib/business-os/insight/prioritizer/__tests__/rankingBeforeAfter.test.ts` | fixture diff: same history before and after; lists differences caused by the old `.limit(100)` or snooze rule |
| `lib/business-os/insight/prioritizer/__tests__/outcomeVerdicts.test.ts` | A0-R14/R15 ranking assertions |

**Migration.** None. **Env change.** None.

**Tests.** Unit: repository methods; `learnAttention` with a mocked read error (one `error` log, `unreadable`); `logHistory` insert error (error result, exactly one log line); prioritizer neutral on `unreadable` and on `undefined`; verdict ordering; card figures unchanged. Guard: one reader. No integration test needed (no route changes).

**Translations.** None.

**Acceptance (QA).**
- [ ] The guard fails when a test fixture adds `.from('owner_insight_history').select` outside the repository.
- [ ] Before/after ranking on the shared fixture is identical except rows listed in the QA report with the cause (`.limit(100)` or snooze rule).
- [ ] A simulated read error gives exactly one `error` log line and no history multiplier.
- [ ] Repeated `improved` ranks above `worsened` / `unchanged`; all-`unmeasurable` equals no verdicts; figures unchanged.
- [ ] `runForAllUsers` has no references left (grep across `lib`, `app`, `scripts`, `tests`).


### Slice 1 implementation notes

**Dev, 2026-12-07.** Branch `fix/advisor-one-reaction-reader` (checked out by the main session off latest `origin/main`; the workplan's proposed name was `feature/learning-loop-a1-one-reader`). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**, so QA's first run is also the first execution.

**SRs applied:** SR-3 (no `listActiveHides`, no schema-ready flag), SR-4 (`logHistory` stays awaited; failure is one error line from the repository and never changes the owner's response). SR-14 lists no slice 1 test. No other SR concerns slice 1.

**Files changed**

| File | Change |
|---|---|
| `lib/repositories/OwnerReactionRepository.ts` (new) | The one `.from('owner_insight_history')`: `listSince(userId, since)` (user-scoped, time window, paged past PostgREST's silent 1000-row cap, error instead of a partial read) and `logInsightAction(input)` (allow-listed insert, error checked, logged once, returned, never throws) |
| `lib/repositories/types.ts`, `lib/repositories/index.ts` | `OwnerReactionRow`, `OwnerInsightAction`, `LogInsightActionInput`; class and singleton exported |
| `lib/business-os/insight/learn/attention.ts` | No query of its own: reads through `OwnerReactionRepository.listSince` and `MeasurementRepository.verdictCountsSince`; 90-day window (`ATTENTION_WINDOW_DAYS`); a failed history read logs once at `error` and returns `unreadable`; one snooze rule (`snoozed` counts as `dismissed` plus the `snoozed` sub-count); carries `outcomes`. Readers injectable for tests only |
| `lib/business-os/insight/learn/types.ts` | `DetectorAttention.snoozed` (a subset of `dismissed`); `DetectorOutcomes`; `AttentionPart.outcomes` (optional, `null` = unreadable); `OnboardingPart.stated` (optional) |
| `lib/business-os/insight/learn/buildLearned.ts` | Passes `now` to `learnAttention`; the attention `.catch` logs at `error`; reads her stated priorities through `UserPreferencesRepository.findHelpPriorities` onto `learned.onboarding.stated` (see D-2) |
| `lib/business-os/insight/outcome/MeasurementRepository.ts` | New `verdictCountsSince(userId, since)` beside `lastVerdicts` (unchanged); see D-1 |
| `lib/business-os/insight/prioritizer/InsightPrioritizer.ts` | Removed `loadOwnerHistory`, `loadRecordedConcerns` and `loadStatedPriorities`; new exported pure `ownerHistoryFromLearned(learned, monthlyRevenue)`; `prioritize` / `getTopInsights` take optional `learned` after `coveredDetectorIds`; `calculatePreferenceScore` counts snoozes inside `dismissed` and adds the R-6 outcome shift inside the unchanged clamp. Covered multiplier and concern lift untouched. `getDigestInsights` passes nothing (neutral), as planned |
| `app/api/cron/insight-detect/route.ts` | Passes `state?.learned` to `getTopInsights` |
| `lib/business-os/insight/repository/InsightRepository.ts` | `logHistory` delegates to `OwnerReactionRepository.logInsightAction` and returns its `RepositoryResult`; `updateStatus` still awaits it |
| `lib/business-os/insight/detectors/DetectorEngine.ts` | `runForAllUsers` removed, plus its now-unused `DetectionRun` type import. Nothing else. No detector touched |
| `scripts/verify-insights.ts` | Builds the LEARN face (via `BusinessProfileRepository` + `buildLearned`) and passes it; `--neutral` after the user id skips it |
| `lib/business-os/insight/prioritizer/__tests__/theOrderReflectsWhatSheDoes.test.ts` | Two source assertions pinned the removed code (`loadRecordedConcerns`, `row.action === 'automated'` in the prioritizer); retargeted to the new homes (the tally in `attention.ts`, concerns from `learned?.onboarding`). Behaviour assertions unchanged |

**Tests added (unrun)**

| File | Covers |
|---|---|
| `lib/repositories/__tests__/OwnerReactionRepository.test.ts` | `listSince`: user scope, time window, no `.limit`, paging past 1000, empty, error (no log in the repository), no partial history on a failed later page. `logInsightAction`: allow-list (a caller's `user_id` / `was_helpful` ignored), insert error gives an error result and exactly one error log line, never throws |
| `lib/business-os/insight/learn/__tests__/attentionReadsThroughTheRepository.test.ts` | Mocked read error: one `error` line, `unreadable`; 90-day `since`; one snooze rule; outcomes carried; an unreadable or throwing verdict read costs only outcomes; `attention.ts` has no `.from(` |
| `lib/business-os/insight/learn/__tests__/oneReaderOfHistory.guard.test.ts` | Only `OwnerReactionRepository` touches the table; nothing else names it as a literal (a constant cannot hide a second reader; `businessOwnedTables.ts` and `purge/descriptors.ts` allow-listed with reasons; `scripts/` not scanned, reason in the header); only `attention.ts` calls `listSince`; the prioritizer reads no history, profile or preferences; `logHistory` delegates. Fixtures prove each check can fail |
| `lib/business-os/insight/prioritizer/__tests__/rankingBeforeAfter.test.ts` | Frozen copy of the old reader and formula against the real new path on two shared fixtures. Differences, each asserted with its cause: `sales_stalled` (snooze rule), `ret_lapsed` (`.limit(100)` lost its rows), `crm_cold_leads` (rows older than 90 days, the window that replaces the limit). Every other detector reads identically |
| `lib/business-os/insight/prioritizer/__tests__/outcomeVerdicts.test.ts` | Repeated `improved` above `worsened` and above `unchanged`; all-`unmeasurable` equals none; +0.05 steps and caps; clamp held; under one severity band; outcome applies when the click is outside the window; neutral on no face, on unreadable attention, on `null` outcomes; whole ranking identical with no face and an unreadable one; figures and the four other terms unchanged; stated priority lifts through `learned.onboarding` |

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| D-1 | Verdicts come from a new `MeasurementRepository.verdictCountsSince`, not `lastVerdicts` | `lastVerdicts` returns only the newest verdict per detector, so R-6's "each `improved` +0.05, capped" could never count past one. `lastVerdicts` and the card's recall are untouched. The new method counts **one verdict per insight** (the newest horizon, so one click is not counted two or three times), **excludes `outcome_of = 'dismissed'`** (a figure that moved after she ignored the card says nothing about the advice; counting "worsened after she dismissed it" as a penalty would invert the meaning), and uses the **same 90-day window** on `measured_at`. SA to confirm the dismissed exclusion and the window |
| D-2 | `learned.onboarding` gained `stated` (her answered help priorities), read in `buildLearned` | Removing `loadRecordedConcerns` (A0-R2) also removed `loadStatedPriorities`, the only reader of `help_priorities` for ranking. Without carrying it on the onboarding part, `STATED_LIFT` would silently stop. Read through the existing `UserPreferencesRepository.findHelpPriorities` (rule 1). One difference: a failed read now logs at `error` (the repository's level) where the prioritizer logged at `debug` to avoid nightly noise before `20261142` was applied; if that migration is not applied on production, expect one error line per business per detect run |
| D-3 | "No effect below 3 reactions" (R-6) is **not** applied in slice 1 | R-6 attaches it to reactions per recommendation type, which is slice 6 (task 6.7). Applying it now to the legacy disposition term would add a third cause of ranking difference and break the A0.1 acceptance ("identical except `.limit(100)` or the snooze rule"); applying it to outcomes is not what R-6 says. SA to confirm |
| D-4 | The outcome shift also applies when the detector has no reaction rows in the window | A verdict is measured 30 or 90 days after the click, so the click can fall outside 90 days while the verdict is inside. Bounded by the same caps and clamp |
| D-5 | `OwnerReactionRepository.listSince` pages (1000 per page, guard of 10 pages, newest first, `warn` if the guard is hit) | A single request is silently capped at PostgREST's `max-rows`, which would reintroduce a row limit at 1000 |
| D-6 | `scripts/verify-insights.ts` contains 44 `console.*` calls (43 before, 1 added in the script's own style) | E-10 said no touched file had any; the script was missed. It is CLI tooling outside `lib/`, `app/`, `components/`, so CLAUDE.md § Logging does not strictly cover it. Flagged; converting it is offered, not done |
| D-7 | `getDigestInsights` ranks neutral (no learned face) | As planned in §2.4; it has no caller in product code today |

**Ranking differences QA will see** (also asserted in `rankingBeforeAfter.test.ts`): a snoozed card now counts as dismissed (lower preference); rows older than 90 days no longer count; on a busy account, rows that the old newest-100 cut dropped now count. On top of that, by design, outcome verdicts now move the preference term (R-6).

**Not done in slice 1:** nothing from the slice 1 list is outstanding. Running the tests, the typecheck and the ship drill are left to QA, the main session and RM.

---

## 7. Slice 2: A0-honesty, cards say only what will happen

**Goal.** No card claims something is handled unless something will run; the advisor card can snooze; one surface offers a chase per invoice; the invoice card reads the switch that actually sends; the two automatic senders without a switch get one (OQ-15).

**Requirement ids.** A0-R6 (paused-rung part; the resolver part lands in slice 4), A0-R7, A0-R8, A0-R10, A0-R11 (retain, untouched), A0-R17 to A0-R21, A0-R22, A0-R23, A0-R24, F-1, OQ-3, OQ-13 (remaining items a to c), OQ-15.

**Files to modify**

| File | Change |
|---|---|
| `components/business-os/insight/InsightAdvisorCard.tsx` | (a) at the paused `AUTONOMY_IN_FORCE`, no automate offer where the rung refuses and no "automated" / "keep an eye" copy; (b) honest refusal copy when the server refuses; (c) "Not now" button posting the existing `snooze` with `now + 7d`; (d) A0-R22: no per-invoice chase action on `cash_ar_overdue`, `cash_ar_aging`, `cash_booking_unpaid`, `cash_revenue_at_risk` (the card names the trend; Needs-you owns the action) |
| `app/api/business-os/insights/route.ts` | `automate`: ask `AutomationManager` first; on refusal return 409 `{ success: false, error }` and write no `insight_automations` row (A0-R8). `snooze`: Zod refines `snoozeUntil` to future and at most 30 days ahead |
| `lib/business-os/insight/automation/AutomationManager.ts` | expose the rung decision as a pure check the route calls before any write (no behaviour change for accepted rows) |
| `lib/business-os/gaps/definitions.ts` | F-1: `invoice_unpaid` reads `chase_invoices_enabled` (~:823-832) instead of `payment_reminder_enabled` |
| `lib/business-os/gaps/needsYouPresenter.ts` | F-1 copy (~:1270) and stale comment |
| `lib/business-os/gaps/automations.ts` | stale comment (~:485); `chase_invoices` hint shows the full schedule (before-due, the owner's milestones, agent tail); two new entries `abandoned_recovery` and `intake_reminder` with columns `abandoned_recovery_enabled`, `intake_reminder_enabled` (W-Q1, W-Q2 on `gapId`) |
| `components/business-os/insight/YourStaffCard.tsx` | renders the two new switches with the existing toggle path |
| `lib/scheduling/abandonedRecovery.ts`, `app/api/cron/abandoned-bookings/route.ts` | skip businesses with `abandoned_recovery_enabled = false` (read through `BusinessProfileRepository`) |
| `lib/services/IntakeReminderService.ts` | skip businesses with `intake_reminder_enabled = false` (repository read) |
| `lib/business-os/briefing/BriefingFactsService.ts` | A0-R24 after assessment of :704-733 vs the invoice gaps: name the money once, or make the copy distinguish them |
| `components/business-os/insight/NeedsYouCard.tsx` | A0-R20 header comment (:21-27) only |
| `lib/business-os/translations/{en,he,es}.ts` | keys below |
| `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md` | A0-R17 (detector count from `new *Detector(` in `DetectorEngine.ts`, schedules from `vercel.json`, translation location, module map additions, pointer to the J matrix, "unreachable, retained" entry for the modal, `selectInsight`, GET `[id]`) + Change History |
| `docs/workplans/BUSINESS_OS_INSIGHT_HEART_PLAN.md` | A0-R18 + Change History |
| `docs/workplans/MY_ADVISOR_REMAINING_WORK.md` | A0-R19 + Change History |
| `lib/repositories/BusinessProfileRepository.ts` | read and write the two new columns (if the existing toggle path does not already take any column from the `OperationalAutomation.column` union) |

**New files.** Migration 20261144, its rollback, pre-check and checker ([§5](#5-migration-reservations)); `app/api/business-os/insights/__tests__/automateRefused.test.ts`; `app/api/business-os/insights/__tests__/snoozeBounds.test.ts`; `components/business-os/insight/__tests__/noFalseDone.guard.test.ts`; `lib/business-os/gaps/__tests__/invoiceUnpaidReadsTheSendingSwitch.test.ts`; `lib/scheduling/__tests__/abandonedRecoveryRespectsSwitch.test.ts`; `lib/services/__tests__/intakeReminderRespectsSwitch.test.ts`.

**Migration.** 20261144: `ALTER TABLE business_profiles ADD COLUMN IF NOT EXISTS abandoned_recovery_enabled boolean NOT NULL DEFAULT true, ADD COLUMN IF NOT EXISTS intake_reminder_enabled boolean NOT NULL DEFAULT true;` then `ALTER COLUMN ... SET DEFAULT false` for both, in one transaction. Existing businesses are filled with `true` (today's behaviour, OQ-15) and new businesses start `false`. Timing: before merge (deployed code ignores the columns). Comments on both columns state the consent reasoning.

**Env change.** The migration apply only.

**Tests.** Integration: POST `automate` at a refused rung → 409 and no row (mock `AutomationManager`), plus 401 and 400; POST `snooze` with a past date and with 31 days → 400. Unit: F-1 card reads `chase_invoices_enabled`; both senders skip when switched off and send when on; briefing names a booking-plus-invoice amount once. Guard: no advisor card path renders the "automated" / "keep an eye" key while act is paused. Translation parity test (existing) passes for new keys.

**Translations (proposed copy, owner approves)**

| Key | en | he | es |
|---|---|---|---|
| `insights.notNow` | Not now | לא עכשיו | Ahora no |
| `insights.automate.refusedPaused` | Automatic handling is paused for now, so nothing was set up. | הטיפול האוטומטי מושהה כרגע, ולכן לא הוגדר דבר. | La gestión automática está en pausa por ahora, así que no se configuró nada. |
| `insights.snoozed` | Hidden for a week. | הוסתר לשבוע. | Oculto durante una semana. |
| `automations.abandoned_recovery.title` | Remind people who left a booking unfinished | תזכורת למי שלא השלים קביעת תור | Recordar a quien dejó una reserva sin terminar |
| `automations.intake_reminder.title` | Remind clients the day before to fill in the intake form | תזכורת יום לפני למילוי טופס הקליטה | Recordar el día antes que completen el formulario |
| `automations.chase_invoices.schedule` | Before the due date, then on days {milestones} after it. Your invoice agent takes over after that, if it is on. | לפני מועד התשלום, ואז בימים {milestones} אחריו. לאחר מכן סוכן החשבוניות ממשיך, אם הוא פעיל. | Antes del vencimiento y luego los días {milestones} después. Después sigue tu agente de facturas, si está activo. |

**Acceptance (QA).**
- [ ] At the current paused `AUTONOMY_IN_FORCE`, no advisor card shows "automated" or "keep an eye" copy.
- [ ] POST `automate` for a refused rung → non-success and no `insight_automations` row (integration test).
- [ ] Dev's read-only count of refused rows already written is in the QA report with a proposal (leave, mark, clean); nothing deleted.
- [ ] Snooze from the card hides it until `snoozed_until`, and a `snoozed` history row exists.
- [ ] With one overdue invoice, exactly one surface offers a chase action; figures unchanged.
- [ ] A business with the `chase_invoices` card off is not told a reminder is coming.
- [ ] Booking unpaid today plus an overdue invoice for the same booking: the briefing names the amount once.
- [ ] After the migration: an existing business shows both new switches on; a business created after shows them off; turning either off stops that sender (unit tests plus a manual check on the designated test account, never the chat eval account).
- [ ] Three docs updated, each with a Change History row.

### Slice 2 implementation notes

**Dev, 2026-12-07.** Branch `fix/learning-loop-slices-2-3` (shared with slice 3, built in parallel in the same folder; the workplan's proposed name was `feature/learning-loop-a2-honest-cards`). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. Migration 20261144 is written and **not applied** (ENV-1, user pastes after SA code review and diff approval). No slice 3 file was touched.

**SRs and rulings applied:** W-Q1 (slice 2, 20261144), W-Q2 (`gapId: GapId | null`, every reader skips `null` through `hasGap` or an inline null test), W-Q11 part 1 (enqueuer refuses `chase_overdue_invoices`; dispatch untouched), SR-7 (no profile row reads off; unreadable sends nothing and logs at `error`; read once per run; pre-check rows 5 and 6), SR-8 (detector parity, sweep never enqueues, unmanned set unchanged), SR-14 (20261144 text test, SR-7 no-row and unreadable, SR-8 parity, W-Q11 enqueue refusal), OQ-3 (snooze wired, Zod bounds, modal and GET `[id]` untouched and recorded as unreachable, retained).

**Files changed**

| File | Change |
|---|---|
| `lib/business-os/gaps/automations.ts` | `gapId: GapId \| null`; two entries `abandoned_recovery`, `intake_reminder` (columns `abandoned_recovery_enabled`, `intake_reminder_enabled`, `covers: []`, no `sweepQueues`); `hasGap` type guard; stale `chase_invoices` comment rewritten (OQ-13 c) |
| `lib/business-os/gaps/unmanned.ts` (new) | `unmannedGapIds`, moved unchanged from the gaps route so it can be tested, plus the null skip |
| `lib/business-os/gaps/automationApplies.ts` | `applicableAutomations` made generic (type only), so a narrowed list stays narrowed |
| `app/api/business-os/gaps/route.ts` | Unmanned set from `unmannedGapIds`; `waiting: 0` for a null gap; `schedule.overdueDays` for `chase_invoices`, read through `BusinessProfileRepository.getOverdueReminderDays` (S2-D5) |
| `lib/business-os/insight/detectors/catalog/SysAutomationUnadoptedDetector.ts` | `.filter(hasGap)` before the unanswered filter (SR-8) |
| `lib/services/LeadResponseDispatchService.ts` | Sweep skips `gapId === null` (already skipped by no `sweepQueues`; the line narrows the type) |
| `lib/repositories/BusinessProfileRepository.ts` | `listUserIdsWithSwitchOn(column)` ⟨unscoped-by-design⟩, paged, error never `[]`; `getOverdueReminderDays(userId)`; `ClientSenderSwitchColumn` union |
| `lib/services/IntakeReminderService.ts` | Consent read once per run; bookings queried only for consenting businesses (chunked `.in`); unreadable sends nothing, stamps nothing |
| `lib/scheduling/abandonedRecovery.ts` | Same for `sendAbandonedRecoveries`; a switched-off business's attempt is never stamped (the stamp is the agent's hand-off). `sendOneRecovery` (agent path) unchanged |
| `components/business-os/insight/YourStaffCard.tsx` | `CHASER_ROLE` for the two entries (scheduler); `chaserHint` adds the owner's late-reminder days to the invoice chaser's hint |
| `components/business-os/insight/InsightAdvisorCard.tsx` | `canAutomate` requires `standingRulesMayRun()`; old path refuses in words (paused, or server refusal); "Not now" snoozes a week (`handleSnooze`); no run button on the four cash detectors without an agent (`ADVISOR_DOES_NOT_CHASE`); completed state no longer says "I'll keep watching"; declining an agent offer that ran nothing returns to the question; `OperationalItem.schedule` |
| `app/api/business-os/insights/route.ts` | `automate`: 409 `automation_paused`, no row, no status change, before any other check; `snoozeUntil` refined to future and at most 30 days |
| `app/api/business-os/automations/route.ts` | Same 409 on POST (second writer of `insight_automations`, S2-D3) |
| `lib/business-os/insight/act/actionCeilings.ts` | `STANDING_RULE_ACTION`, `standingRulesMayRun()` (pure) |
| `lib/business-os/insight/automation/AutomationManager.ts` | `static standingRuleWouldRun()` wrapping it; `runAutomation` untouched |
| `lib/business-os/insight/automation/InsightActionEnqueuer.ts` | `ADVISOR_MAY_NOT_QUEUE` refusal after the entity check (W-Q11) |
| `lib/business-os/gaps/definitions.ts` | F-1: selects `chase_invoices_enabled`, `chaseOn = … === true` |
| `lib/business-os/gaps/needsYouPresenter.ts` | F-1 stale comment |
| `components/business-os/insight/NeedsYouCard.tsx` | A0-R20 header comment |
| `lib/business-os/translations/{en,he,es}.ts` | One contiguous block each, after `automation.chase_intake_hint`, 8 keys |
| `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md`, `docs/workplans/BUSINESS_OS_INSIGHT_HEART_PLAN.md`, `docs/workplans/MY_ADVISOR_REMAINING_WORK.md` | A0-R17, A0-R18, A0-R19, each with a Change History row |
| `.gitattributes` | LF lines for the four 20261144 files |
| Existing tests updated for ruled behaviour changes | `theChaseReachesWhatItNames.test.ts` (W-Q11), `theCardSaysWhoIsChasing.guard.test.ts` (secondary handler), `automationRegistry.guard.test.ts` and `theAutomationCardNamesWhatIsWaiting.guard.test.ts` (null gap), `automationApplies.test.ts` (ungated `abandoned_recovery`) |

**Migration files:** `supabase/migrations/20261144_chaser_switches_abandoned_and_intake.sql`, `supabase/SQL Scripts/20261144_chaser_switches_abandoned_and_intake_rollback.sql`, `scripts/precheck-chaser-switches-abandoned-intake.sql` (6 rows; rows 5 and 6 are the SR-7 count, must be 0), `scripts/check-chaser-switches-abandoned-intake-migration.sql` (5 gates + 1 info row; gates read FAIL before the apply). Timing: **before merge**; the slice 2 code fails closed without the columns (both senders would send nothing), so the apply must come first.

**Tests added (unrun)**

| File | Covers |
|---|---|
| `supabase/migrations/__tests__/chaser-switches-abandoned-intake.migration.test.ts` | Both defaults, add-then-flip order, one transaction, only `business_profiles`, comments, shape-only post-condition, paste safety, LF lines, rollback, pre-check SR-7 rows, checker can fail |
| `app/api/business-os/insights/__tests__/automateRefused.test.ts` | 409 and no row at the real rung; unchanged write with the rung open; 401, 400, 404; `run` on the four cash detectors queues nothing (W-Q11) |
| `app/api/business-os/insights/__tests__/snoozeBounds.test.ts` | Week accepted; 30 days accepted; 31 days, past, non-datetime and missing refused; 401, 404 |
| `components/business-os/insight/__tests__/noFalseDone.guard.test.ts` | Real rung refuses; `canAutomate` gated; old path refuses in words before posting; no keep-watching key; decline after nothing ran returns to default; "Not now" snoozes a week; cash detectors withheld |
| `lib/business-os/gaps/__tests__/invoiceUnpaidReadsTheSendingSwitch.test.ts` | F-1 behaviour through `findGaps` (off, missing, no row, on) and source |
| `lib/scheduling/__tests__/abandonedRecoveryRespectsSwitch.test.ts` | SR-7: on, off, no row, unreadable (one error line, nothing read or stamped), read once |
| `lib/services/__tests__/intakeReminderRespectsSwitch.test.ts` | SR-7, same five cases |
| `lib/business-os/gaps/__tests__/switchOnlyEntriesChangeNothing.test.ts` | SR-8: detector before/after identical (registry loaded with and without the two entries), sweep can never enqueue, unmanned set equal for all 256 switch states |
| `lib/business-os/insight/automation/__tests__/advisorNeverChasesAnInvoice.test.ts` | W-Q11 refusal for all four detectors; wiring fault still first; other processes still queue; dispatch kept |
| `lib/business-os/briefing/__tests__/bookingAndInvoiceNameTheMoneyOnce.test.ts` | A0-R24 / A0.11 in en, he, es |
| `lib/repositories/__tests__/BusinessProfileRepository.senderSwitches.test.ts` | Both new repository methods |

**A0-R24 assessment (task 2.8).** `BriefingFactsService` "awaiting payment" (bookings today that are confirmed, unpaid, with payment due up front) and the invoice money (`money.owed`, from `payment_invoices`) **can** describe the same money: an invoice raised for a booking that is still unpaid on the appointment day. But only one of them carries a figure. `awaitingPayment` is `{ name, timeLocal }` in the facts, in the prompt shape (`toPromptShape`) and in the composer (`phrase.awaitingPayment(name)`); the amount appears only in the `money.owed` line. So the briefing already names that money once, and the booking line says only that the person has not paid. **No behaviour change**; `bookingAndInvoiceNameTheMoneyOnce.test.ts` pins it so a later change that adds an amount to the booking line fails.

**Task 2.10, not done (needs a read).** The read-only count must run through DO or the main session (`supabase-ops` §1); Dev holds no database tool here. Query (counts only, no ids):

```sql
begin read only;
select count(*) as rows_total,
       count(*) filter (where is_active) as rows_active,
       count(distinct created_from_insight_id) as insights_closed_by_a_rule,
       min(created_at) as first_written,
       max(created_at) as last_written
from public.insight_automations;
commit;
```

Proposal: code comments record 0 rows; if that still holds, nothing to do. If not: **leave** the rows (each is skipped by rung on every run and its `next_check_at` advances, so none can send), and list the insights they closed as `automated` for the owner, because those cards claimed handling that never happened; reopening them is the owner's call. Nothing deleted.

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S2-D1 | Translation keys: `automation.abandoned_recovery` / `_hint`, `automation.intake_reminder` / `_hint`, `automation.chase_invoices_schedule` instead of the proposed `automations.*.title` / `.schedule`; "Not now" reuses the existing `insight.action.secondary`; `insights.automate.refusedPaused` and `insights.snoozed` as proposed; one new key `insights.completed.queued`. Hebrew title for the recovery switch is passive (`תזכורת על קביעת תור שלא הושלמה`), not the proposed `למי שלא השלים` (masculine) | The registry reads `labelKey` / `hintKey` in the `automation.*` namespace; "Not now" was already translated in all three languages. Owner approves the copy |
| S2-D2 | "Not now" changed from dismiss to snooze (7 days); "Got it" still dismisses | The secondary already read "Not now" and dismissed for good. A second button with the same label would be worse. Nothing the loop learns from is lost: the row is `snoozed`, and `learnAttention` counts a snooze inside `dismissed` (A0-R4) |
| S2-D3 | `app/api/business-os/automations/route.ts` POST also refuses with 409 | A second writer of `insight_automations` (via `createFromInsight` / `create`). No screen calls it, but A0-R8 is about the row, not the route |
| S2-D4 | The insights route imports `standingRulesMayRun` from `actionCeilings.ts` directly; `AutomationManager.standingRuleWouldRun()` wraps the same function and is used by the automations route | Importing `AutomationManager` would pull the whole `DetectorEngine` into the insights route for one boolean (cold-compile cost). One function either way |
| S2-D5 | Task 2.6: the hint already describes the full arc (before-due, the account's days, the collection agent), and `chaseInvoicesHint.guard.test.ts` forbids a hard-coded day list. The owner's own late-reminder days now ride beside it: the gaps route sends `schedule.overdueDays` for `chase_invoices`, the team card appends `automation.chase_invoices_schedule` | Names the real days without a copy that goes stale |
| S2-D6 | `abandoned_recovery` has no `requires`; `intake_reminder` requires `intake_reaches_client` | The recovery sweep does not ask `takes_bookings`, so a requirement could hide the switch while the sender runs (the state OQ-15 ends). The intake sender does check intake reach, so the two agree |
| S2-D7 | Senders list consenting businesses first, then read rows `.in('user_id', chunk)` | Filtering after the capped read would let switched-off businesses fill the cap for ever (nothing stamps them) and starve the ones that are on. The abandoned cron route is unchanged; only the library function moved |
| S2-D8 | Completed-state copy changed from "I'll keep watching this for you" to "Queued to go out once. If it comes up again, I will ask you again."; declining an agent offer that ran nothing returns to the question instead of "Done" | Both were false claims (A0-R6). `insight.completed.subtitle` is left in the dictionaries, unused |
| S2-D9 | The `automated` state after an AGENT install keeps its copy | An agent install is accepted by the scheduler, so it is a true claim. The gated-agent case (installed with the chaser off) is the resolver's job in slice 4 (A0-R6 resolver part) |
| S2-D10 | The `recover_abandoned_checkouts` agent goes quiet when `abandoned_recovery` is off; not marked `pairedAgentRelation: 'gates'` | Its find takes only attempts the sweep stamped, so fewer sends, never more. The guard allows one `'gates'` entry and the mechanism is the find, not the sender. Slice 4's resolver is the place to show it |
| S2-D11 | One overdue invoice: the advisor's cash card keeps "Handle it for me" where an agent is offered (it installs the collection agent) | It hands the job to one sender; it does not chase an invoice. Only the per-invoice `run` is withheld. SA to confirm this meets "exactly one surface offers a chase action" |

**Flagged, not changed**
- `BriefingNarrator.ts` Hebrew `awaitingPayment` reads `${name} עדיין לא שילם.`, a masculine form; outside this slice's copy. Proposal: `${name}: התשלום עדיין לא התקבל.` for owner approval.
- Deprecated direct `supabaseServer` calls remain in touched files (gaps route, `definitions.ts`, `IntakeReminderService`, `abandonedRecovery`, insights and automations routes). None added: every new read goes through `BusinessProfileRepository`. `abandonedRecovery.stamp` updates by `id` without a `user_id` filter (existing, rule 4); left as is.
- `InsightDetailModal`'s "mute" snooze (unreachable) would now be refused if it ever sent a date beyond 30 days; it sends none today (the hook defaults to tomorrow 09:00).
- `console.*`: 0 in every product file touched.

**Not done in slice 2:** task 2.10 (the read above), ENV-1 (after SA code review and the user's diff approval), and running the tests, typecheck and ship drill (QA, main session, RM).

---

## 8. Slice 3: Hypotheses pause and A4 email enquiry alert

**Goal.** Stop hypothesis generation without deleting code or data; alert the owner once per new email enquiry, with no draft, no invite and no LLM call.

**Requirement ids.** A0-R12, A0-R13, OQ-7, R-7 (pause probe), A4-R1 to A4-R6, R-8, C-9, OQ-14.

**Files to modify**

| File | Change |
|---|---|
| `app/api/cron/insight-hypotheses/route.ts` | early return `{ success: true, paused: true }` (logged at `info`) unless `isInsightHypothesesEnabled()`; nothing else in the route changes |
| `lib/utils/featureFlags.ts`, `docs/feature_flags.md` | `isInsightHypothesesEnabled()` reading `INSIGHT_HYPOTHESES_ENABLED` (server-only, absent = paused). Named `is…Enabled`, never `use…` |
| `lib/services/LeadAlertService.ts` | an alert-only path (`notifyOwnerOfLead({ ..., mode: 'alert_only' })` or a sibling exported function inside the same service): respects `lead_alert_email_enabled`, sends the same email with source label "email enquiry", links to the contact, **no** `recommendLeadReply`, **no** `leadResponseRepository.enqueue`. The website path is unchanged |
| `lib/business-os/catalog/catalog.ts` | new verb `contacts.alert_owner_of_enquiry` (labels en/he/es; `risk` is owner-notify, not client send; no confirmation, as `capture_enquiry`) |
| `lib/business-os/bizql/mutate/MutateExecutor.ts` | handler: ownership pre-check `findById(contactId, ctx.userId)`; claim-first `crm_activities` `lead_alert_sent` per contact (through `CRMActivityRepository`, unique insert); then the alert-only path; returns `{ alerted: true }` or `{ skipped: true, reason }` as data, never error |
| `lib/plugins/definitions/business-os-plugin-v2.json` | regenerated by `scripts/generate-business-os-plugin.ts`, never hand-edited |
| `lib/business-os/entitlements/config/chatActionMap.ts` | only if the invariant test asks for the new verb to be classified (expected: resolved by `ENTITY_DOMAIN` for `contacts`); if touched, the entitlements skill checklist applies in full |
| `lib/business-os/automations/agents/draftClientReplies.steps.json`, `draftClientRepliesOutlook.steps.json` | one new step after `step5e` (inside the `step5c` branch, so after `step5d` as R-8 asks, and after the `enquiry_received` activity exists): `plugin: business-os`, `action: alert_owner_of_enquiry`, `params.contact_id: {{filed_contact.row.id}}`. `step5d` and its description are untouched (A4-R4) |
| `lib/business-os/automations/install.ts` | export `refreshInstalledPlan` (thin wrapper, [§2.5](#25-a4-reaching-deployed-agents)) |

**New files.** `scripts/refresh-installed-agent-plans.ts`; `lib/services/__tests__/leadAlertAlertOnly.test.ts`; `lib/business-os/bizql/mutate/__tests__/alertOwnerOfEnquiry.test.ts`; `app/api/cron/insight-hypotheses/__tests__/paused.test.ts`; `lib/business-os/automations/__tests__/receptionistAlertsOnce.guard.test.ts` (both variants contain the step, `step5d` unchanged byte-for-byte, no draft step in the stranger branch).

**Open point Dev verifies first (task 3.1):** what `create_contacts` does for an address that already exists (returns the existing row, or errors and ends the branch). The alert relies on the per-contact claim, so a known contact filed again never alerts twice, but a website lead who later emails in would get one email-enquiry alert if no `lead_alert_sent` row exists for them. Dev reports which happens; SA decides if the website path should also write the claim (W-Q7).

**Migration.** None (`crm_activities` exists; the claim uses an existing unique shape or a select-then-insert under the per-contact advisory lock in the repository method; Dev confirms which in task 3.1 and SA rules if a unique index is needed, which would be a new reserved number).

**Env change (both post-deploy).**
1. Hypotheses pause: verify `INSIGHT_HYPOTHESES_ENABLED` is **absent** in Vercel production before merge (read tier). Probe after deploy: count `insight_hypotheses` rows with `created_at` after the deploy time, read after the next Sunday 04:30 UTC run; expected 0, and the cron run record shows `paused: true`. The probe can fail because it reads rows the cron would write.
2. Plan refresh for the receptionists: [§2.5](#25-a4-reaching-deployed-agents), production tier, user-executes, after the deploy is Ready.

**Tests.** Unit: alert-only path makes no LLM call and no enqueue (both mocked and asserted not called); respects the switch; claim makes the second call a skip; foreign contact → `access_denied` before any claim. Guard: both plans carry the step. Plugin drift and `catalogIsHonest` tests pass after regeneration. `npm run test:bos-entitlements` green on the final diff. Integration: none (no route added).

**Translations.** `leadAlert.source.email` en "Email enquiry", he "פנייה במייל", es "Consulta por email"; the verb labels en "tell the owner about a new email enquiry", he "עדכון בעל העסק על פנייה חדשה במייל" (Dev checks the existing catalog label style for gender), es "avisar al dueño de una nueva consulta por email".

**Acceptance (QA).**
- [ ] An unknown sender's email filed as an enquiry produces exactly one owner alert linking to the contact and no draft, on Gmail and on Outlook (verified on a deployed agent's `pilot_steps`, after the refresh).
- [ ] Two receptionist runs over the same email produce one alert.
- [ ] The alert matches website lead alerts apart from the source label, in en, he and es.
- [ ] No `lead_responses` row and no LLM call result from an email enquiry.
- [ ] No new `insight_hypotheses` row after the change (probe above).

### Slice 3 implementation notes

**Dev, 2026-12-07.** Branch `fix/learning-loop-slices-2-3` (shared with slice 2, in the main workspace). Code complete, awaiting SA code review. No test was run (owner rule: no `tsc`, build or Jest); the generator `scripts/generate-business-os-plugin.ts` was run because the workplan requires the JSON to be generated, not hand-edited. Nothing was run against any database.

**What was built**

| Part | Where |
|---|---|
| Hypotheses pause | `isInsightHypothesesEnabled()` (`INSIGHT_HYPOTHESES_ENABLED`, server-only, absent = paused) in `lib/utils/featureFlags.ts`; early return after auth in `app/api/cron/insight-hypotheses/route.ts` (200, `paused: true`, zero counts, one `info` line, no read, no model, no write); `paused` count on the job in `lib/cron/bosCronJobs.ts` so the run record shows it; catalogue entry, `.env.example`, `docs/feature_flags.md` 1.27.0 |
| Alert-only path | `LeadAlertInput.channel` (`'website'` default, `'email'` = alert only) and `notifyOwnerOfEmailEnquiry` in `lib/services/LeadAlertService.ts`: same email plus a "Source: Email enquiry" row, then returns. No `queueLeadReply` (so no `recommendLeadReply`, no `runAiAction`, no `enqueue`), no event-rail write |
| Website path claim (W-Q7) | `notifyOwnerOfLead` writes the `lead_alert_sent` claim after a successful send, for `enquiry` and `quote`, awaited, failure logged only |
| Verb | `contacts.alert_owner_of_enquiry` in `lib/business-os/catalog/catalog.ts` (`risk: 'write'`, no confirmation, `writesRow: false`, `needsTarget: false`, `contact_id` optional); handler in `MutateExecutor.ts` delegating to `lib/business-os/leads/alertOwnerOfEmailEnquiry.ts`; plugin action `alert_owner_of_enquiry_contacts` |
| Claim | `CRMActivityRepository.claimLeadAlert` (select-then-insert, user-scoped, across every contact row of the person) and `CRMContactRepository.findIdsByEmail` |
| Plans | `step5h` appended to the `step5c` branch of both receptionist plans, after `step5f`; `step5d` byte-identical (pinned by SHA-256) |
| Refresh | `lib/business-os/automations/planRefresh.ts` + `scripts/refresh-installed-agent-plans.ts` + `AgentRepository.findLiveByTagForOperator` (⟨unscoped-by-design⟩, operator only, paged) |

**Findings and deviations (for SA)**

| # | Finding or deviation | Why |
|---|---|---|
| S3-1 | Task 3.1: `create_contacts` → `crmContactRepository.create` is a plain insert, and `crm_contacts` has no unique address. It **always creates a new row**, so it cannot report "created" versus "found". Applied the W-Q7 fallback: the handler alerts only when the contact's activities are exactly its creation, the `enquiry_received` flag and (at most) an earlier alert claim; anything else is `known_contact`. Because a re-filed message becomes a **new** contact row, the claim checks **every contact with the same address** (`findIdsByEmail`), not just the row; otherwise A4-R3 and W-Q7 could never hold | Per-contact claim alone would let a duplicate row alert twice |
| S3-2 | No `refreshInstalledPlan` export from `install.ts`. That file is slice 2's in this parallel run. `planRefresh.ts` carries the same three writes as the private `refreshPlan` (steps, then `planVersion` and `plan_refreshed_at`). **Follow-up once both slices merge:** make `refreshPlan` delegate to `refreshOneInstall`, so there is one definition | Avoid editing a slice 2 file |
| S3-3 | The handler's logic lives in `lib/business-os/leads/alertOwnerOfEmailEnquiry.ts`, and the `MutateExecutor` handler is a thin door (the `send_portal_door` shape). The test sits at the planned path `lib/business-os/bizql/mutate/__tests__/alertOwnerOfEnquiry.test.ts` and exercises that function, plus a source check of the door | Testable without mocking the whole executor |
| S3-4 | The generated plugin JSON was **already stale** before this slice: catalog fields added since its last generation (`stage_entered_at`, `updated_at`, `refunded_amount`, booking cancellation fields, and others) were missing from `output_fields`, `filters` and `group_by`. Regenerating adds them (purely additive: checked that no action loses a field). The diff is therefore larger than the one action. If SA prefers the slice to carry only its own action, the alternative is a separate regeneration PR first | The workplan forbids hand-editing; the generator's output is the whole file |
| S3-5 | Adding a verb changes the chat planner's tool schema. Three tests need attention: `chatActionMap.invariant.test.ts` count 115 → **116** (updated, with a comment); `lib/business-os/llm/__tests__/__snapshots__/callParams.boundary.step3.test.ts.snap` (action enum and the catalog digest move; QA regenerates with `-u` and checks only those moved); `cronAuth.failClosed.test.ts` (the hypotheses positive control now sets `INSIGHT_HYPOTHESES_ENABLED=true`). The chat golden set's plan cache is invalidated by the schema change, so the next `eval:chat` is cold | Precedent: `send_portal_door` is also visible to chat |
| S3-6 | Translations: the source label lives in `lib/email/templates/translations.ts` (`newEnquiry.sourceLabel` / `sourceEmail`), because that is the only file the alert template reads; the verb label is in the catalog; the timeline sentence (`lead_alert_sent`) is in `lib/business-os/activityText.ts`. No key was added to `lib/business-os/translations/*`. Hebrew verb label is gender-neutral: "התראה לעסק על פנייה חדשה במייל" rather than the proposed "עדכון בעל העסק…" | The template does not read the Business OS translation files; avoids the shared files |
| S3-7 | The new step is **last** in the branch (after `step5f`), not directly after `step5e` | The mailbox label in `step5f` is what stops a message being triaged twice; nothing in the alert step can now stop it being written |
| S3-8 | A definite non-send (`disabled`, `no_owner_email`, `send_failed`) **deletes** the claim row, so the timeline never says the owner was told when they were not. An unknown outcome (`threw`) keeps it (W-Q5 reasoning) | Honest timeline; one alert at most |
| S3-9 | The email path writes **no** business event (`enquiry.received` / `form.submitted`) | Emitting would feed the advisor's detectors a new input; alert only means nothing else changes |
| S3-10 | `console.*` count: 0 in every product file touched. `scripts/refresh-installed-agent-plans.ts` prints 10 lines to the terminal, as a CLI tool (SA D-6 precedent) | |
| S3-11 | Entitlements: nothing imports `lib/business-os/entitlements/` in product code; `chatActionMap.ts` needed no change (`contacts` resolves through `ENTITY_DOMAIN` to `crm.core`). Only the invariant test's count changed. `npm run test:bos-entitlements` **not run**: QA runs it | Skill checklist |

**Tests written (none run)**

`app/api/cron/insight-hypotheses/__tests__/paused.test.ts`; `lib/services/__tests__/leadAlertAlertOnly.test.ts`; `lib/business-os/bizql/mutate/__tests__/alertOwnerOfEnquiry.test.ts`; `lib/business-os/automations/__tests__/receptionistAlertsOnce.guard.test.ts`; `lib/business-os/automations/__tests__/planRefresh.test.ts` (SR-10: dry run writes nothing, each row its own plan, second run no change, eval account excluded); `lib/repositories/__tests__/CRMActivityRepository.claimLeadAlert.test.ts` (also `findIdsByEmail`); `lib/repositories/__tests__/AgentRepository.findLiveByTagForOperator.test.ts`. Extended: `lib/utils/__tests__/featureFlags.test.ts`, `lib/admin/environment/__tests__/catalogue.test.ts`, `app/api/cron/__tests__/cronAuth.failClosed.test.ts`, `chatActionMap.invariant.test.ts`.

**Post-deploy steps (ENV-2 to ENV-4), in order**

1. **ENV-2, before merge (read tier):** confirm `INSIGHT_HYPOTHESES_ENABLED` is absent in Vercel Production (and Preview).
2. **Deploy is Ready** on production (the new verb must be live before any plan calls it).
3. **ENV-4 probe, before writing (must be non-zero):** a read-only count of live agents tagged `business-os-automation:draft_client_replies` or `…_outlook` whose `agent_config->'business_os_automation'->>'planVersion'` is not the new fingerprint, or whose `pilot_steps::text` lacks `step5h`.
4. **Dry run:** `npx tsx --import ./scripts/env-preload.ts scripts/refresh-installed-agent-plans.ts --automation draft_client_replies,draft_client_replies_outlook` (writes nothing; lists agents behind, by id).
5. **Test account first:** the same command with `--user <designated test account uuid> --apply`. Probe that account: its receptionist's `pilot_steps` contains `step5h` and its `planVersion` matches. Re-run the same command: it must report `updated 0`.
6. **All accounts:** the same command with `--all-accounts --apply` (the chat eval account stays excluded). Re-run it: `updated 0`. Re-run the probe in step 3: expected 0.
7. **ENV-3, after the first Sunday 04:30 UTC run:** count `insight_hypotheses` rows with `created_at` after the deploy time (expected 0), and check the `insight-hypotheses` run record shows `paused: 1`.
8. **QA acceptance** on the test account: one stranger email filed → exactly one owner alert, no draft, no `lead_responses` row; a second run → no second alert.

---

## 9. Slice 4: J-1, registry and resolver, read-only

**Goal.** One job id on every sender, one "who handles this" answer read by Needs-you, the advisor and the briefing. The advisor offers no send where a chaser or agent owns the job. **No send path changes.**

**Requirement ids.** J-R1, J-R4, J-R5 (display half), J-R6, J-R9, J-R10, A0-R6 (resolver half), OQ-11, R-2, R-3 (resolver), F-1 (becomes a resolver input).

**Files to modify**

| File | Change |
|---|---|
| `lib/business-os/gaps/automations.ts` | required `jobId` on every entry that contacts a client |
| `lib/business-os/automations/types.ts`, `catalog.ts` | required `jobId` on every agent whose plan sends |
| `lib/business-os/insight/kernel/TriggerableProcesses.ts` | `jobId` on each process; `send_followup_nudge` gets a per-detector job (W-Q3); `coversProcess` readers move to "same `jobId`" |
| `lib/business-os/insight/coverage/coveredDetectors.ts` | match on `jobId`; `coversProcess` removed once no reader remains (R-2) |
| `components/business-os/insight/InsightAdvisorCard.tsx` | read the handler from the resolver; J-R6: no send offer where `handler` is `chaser` or `agent`; card names the trend and who handles it |
| `lib/business-os/gaps/coverage.ts`, `gaps/definitions.ts` | `coverageByBoth` and `handledBy` become resolver inputs; no parallel answer |
| `lib/business-os/briefing/BriefingFactsService.ts` | the agent-handled filter (:407-427) reads the resolver |
| `components/business-os/insight/NeedsYouCard.tsx` | `NEEDS_YOU_SEND_JOBS` map beside `endpointFor`; handler copy from the resolver |
| `lib/business-os/insight/state/buildBusinessState.ts` | load handler facts once and expose them on state |
| `lib/business-os/translations/{en,he,es}.ts` | handler copy |

**New files.** `lib/business-os/jobs/jobs.ts`, `senderOrder.ts`, `whoHandles.ts`, `loadHandlerFacts.ts`, `index.ts`; tests `lib/business-os/jobs/__tests__/whoHandles.test.ts`, `senderOrder.test.ts`, `everySenderHasAJob.guard.test.ts`, `surfacesAgree.test.ts`, `failOpenToOwner.test.ts`.

**Migration.** None. **Env change.** None.

**Tests.** Unit: resolver per job and phase (invoice timeline across milestones and stop rule, owner settings read through `planInputs` and `overdueMilestones`); fail-open on a mocked load error. Agreement: one fixture covering every job; Needs-you, advisor and briefing report the same handler. Guard: J-R9 with the fake-sender fixture. Existing `theCardSaysWhoIsChasing.guard.test.ts` stays green.

**Translations.** `jobs.handledBy.chaser` en "Your {name} is handling this.", he "בטיפול: {name}.", es "Lo gestiona tu {name}."; `jobs.handledBy.agent` same shape; `jobs.handledBy.owner` en "Waiting for you.", he "ממתין לטיפול שלך." (gender-neutral: "שלך" unvocalized), es "Te está esperando.". Owner approves.

**Acceptance (QA).**
- [ ] Agreement: for the every-job fixture, the three surfaces report the same handler, taken from the resolver.
- [ ] Fail open (display): with the resolver's load mocked to fail, every item shows in Needs-you.
- [ ] The J-R9 guard fails when a fake sender is added without a job mapping.
- [ ] The advisor card offers no send for a detector whose job has an active chaser or agent; detectors untouched (count of `new *Detector(` unchanged).
- [ ] No send function's behaviour changed (diff review: no edits under the §2.1 functions).

### Slice 4 implementation notes

**Dev, 2026-12-07.** Branch `fix/learning-loop-slice-4` (branched from the slices 2+3 commit, main workspace). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. No migration, no env change. No file under the §2.1 send functions was edited (`LeadResponseDispatchService`, `PaymentReminderService`, `InsightActionDispatchService`, `ProposalSendService`, `LeadBookingLinkService`, `IntakeReminderService`, `abandonedRecovery`, `sendPortalDoor`, `MutateExecutor`, every owner route): nothing sent to a client changes.

**SRs and rulings applied:** OQ-11 / R-2 (`jobId` on the existing entries, no fourth registry, `coversProcess` removed once its readers moved), W-Q3 (per-detector job on `send_followup_nudge`, guard holds its keys equal to `DETECTOR_TO_PROCESS` both ways), W-Q4 (rebook / win-back 7 days, intake 24 h, abandoned `ONE_PER_ADDRESS_DAYS`, each declared once in `JOB_KEYS` with its source), W-Q8 (agent window after max(last milestone, day 7) up to the stop rule; none when the start reaches the stop day), SR-13 (one Needs-you action map in a pure module), S2-D9 (gated agent: an agent installed while `chase_invoices` is off handles nothing, so the row is the owner's), S2-D10 (`recover_abandoned_checkouts` handles nothing while `abandoned_recovery` is off), R-3 resolver half (one pure resolver, one batched loader, display fails open).

**Files changed**

| File | Change |
|---|---|
| `lib/business-os/jobs/jobs.ts` (new) | `JobId` (14), `JOB_KEYS` (entity, minimum interval by source), `SenderId`, `isJobId`, `CATALOG_SEND_VERB_JOBS` (see S4-D2) |
| `lib/business-os/jobs/senderOrder.ts` (new) | `sendersForJob` (derived from the three registries by `jobId`), `invoiceChaseOrder` / `windowForDay` (W-Q8), `gatingChaserOff`, `AGENT_TAIL_STARTS_AFTER_DAYS` (pinned to the agent plan, S4-D4) |
| `lib/business-os/jobs/whoHandles.ts` (new) | `HandlerFacts`, `unknownHandlerFacts`, `whoHandles`, `agentCanAct`, `jobHandlers` (JSON for the browser), `agentHandlingGap` (what `findGaps` withholds by), `senderLabelKey` |
| `lib/business-os/jobs/loadHandlerFacts.ts` (new) | One batched, server-only load: `getChaserSwitches` + `coverageByBothWithState`; either failing gives `unknown`, logged once at `error` |
| `lib/business-os/jobs/index.ts` (new) | Pure re-exports only (the loader is imported from its own file) |
| `lib/business-os/gaps/actions.ts` (new) | `NEEDS_YOU_ACTIONS: Record<NonNullable<GapAction>, { jobId }>` and `jobForNeedsYouAction` (SR-13; slice 6 adds `reaction`) |
| `lib/business-os/gaps/automations.ts` | Required `jobId: JobId \| null` on every entry (`null` only `auto_complete_meetings`); `coversProcess` removed from the type and the three entries |
| `lib/business-os/automations/types.ts`, `catalog.ts` | Required `jobId: JobId \| null` on every agent (`null`: `assess_refund_requests`, `import_leads_from_sheet`); new `startsAfterAlongside?: true`, set on `recover_abandoned_checkouts` (S4-D3) |
| `lib/business-os/insight/kernel/TriggerableProcesses.ts` | `jobId: JobId \| 'by_detector' \| 'none'` on each process, `jobByDetector` on the nudge, `jobForProcess(processId, detectorId)` (browser-safe) |
| `lib/business-os/gaps/coverage.ts` | `coverageByBothWithState` (same read plus `readable`); `coverageByBoth` delegates, unchanged for its callers |
| `lib/business-os/gaps/findGaps.ts` | `handlerFacts` option; coverage from the facts; the agent-handled withholding asks `agentHandlingGap` (S4-D5) |
| `app/api/business-os/gaps/route.ts` | Loads the facts once; passes them to `findGaps`; each late invoice's `handledBy` from `whoHandles` with the gap's claim as input; `autoReplyOn` from the resolver; unknown facts put every chaser-owned gap back on the card; returns `handlers: jobHandlers(facts)` |
| `components/business-os/insight/InsightAdvisorCard.tsx` | Chaser join on "same `jobId`" (two readers of `coversProcess`); `handlers` prop; J-R6: `runWouldSendWhatIsOwned` withdraws "Handle it for me" when no agent is offered and the job's handler is a chaser or an agent; `ownedByLine` names who handles it |
| `components/business-os/insight/LiveDashboard.tsx`, `app/business-os/page.tsx` | Thread `handlers` from the gaps payload to the card (undefined until read, which the card treats as the owner) |
| `lib/business-os/insight/state/buildBusinessState.ts`, `BusinessState.ts` | Loads the facts once in the batch (replacing its own `agentCoverage` read, same coverage pass); `state.handlers` exposed |
| `lib/repositories/BusinessProfileRepository.ts` | `getChaserSwitches(userId, columns)` (user-scoped, `=== true`, no row = all off, unreadable = error) and the `ChaserSwitchColumn` union |
| `lib/business-os/gaps/definitions.ts`, `lib/business-os/briefing/BriefingFactsService.ts`, `lib/business-os/insight/coverage/coveredDetectors.ts` | Comments only: `handledBy` is a resolver input; the briefing reads the resolver through `findGaps`; why the ranking join was left on `answersDetectors` (S4-D6) |
| `lib/business-os/translations/{en,he,es}.ts` | `jobs.handledBy.chaser`, `.agent`, `.owner` (S4-D7) |
| Existing tests updated for the ruled change | `theCardSaysWhoIsChasing.guard` (job join), `switchOnlyEntriesChangeNothing` (`'coversProcess' in entry` is false), `aLivingAgentTakesTheCard`, `coverageAppliesToEveryGap`, `noSurfaceAsksForCoveredWork.guard` (findGaps now reads the facts / `agentHandlingGap`), `buildBusinessState.test` (seam moved to `loadHandlerFacts`, expectations unchanged) |

**Tests added (unrun)**

| File | Covers |
|---|---|
| `lib/business-os/jobs/__tests__/whoHandles.test.ts` | Unknown → owner for every job and claim; invoice timeline across milestones and the stop rule (with `until`); gap claims (chaser off, gated agent); S2-D9, S2-D10; agent-only and owner-only jobs; `jobHandlers` JSON round trip; `agentHandlingGap`; `senderLabelKey` |
| `lib/business-os/jobs/__tests__/senderOrder.test.ts` | Senders derived per job; W-Q8 cases (default, one early milestone, unsorted, last milestone at the stop, chaser off, no agent, NaN); gate read from `pairedAgentRelation`; the day-7 line read from the agent's plan |
| `lib/business-os/jobs/__tests__/everySenderHasAJob.guard.test.ts` | J-R9 over chasers, agents (plan JSON against `risk: 'send'`), processes and `jobByDetector` (both ways), `InsightActionKind` via the enqueuer's map, Needs-you (`endpointFor`, `LEAVES_THE_BUILDING`, three outside senders), catalogue send verbs (both ways); SR-13 map equals the `GapAction` union; six fixtures that each add a fake sender and prove the guard fails |
| `lib/business-os/jobs/__tests__/surfacesAgree.test.ts` | Every-job fixture over every on/off combination: advisor answer equals the Needs-you job answer; no row handled when the job has no automatic sender; the briefing never withholds a gap the advisor calls the owner's; wiring (one load in the route and the snapshot, `findGaps` and the card read the same answers) |
| `lib/business-os/jobs/__tests__/failOpenToOwner.test.ts` | Real `loadHandlerFacts`: happy path, switches unreadable, agents unreadable, a throw (each one `error` line); unknown facts: every job and claim the owner, nothing withheld, `findGaps` (real, stand-in definitions) withholds nothing and hands the invoice gap no coverage; the readable counterpart so it can fail |
| `lib/repositories/__tests__/BusinessProfileRepository.chaserSwitches.test.ts` | One user-scoped select; `=== true`; no row; error never "all off"; the column union equals the registry |
| `components/business-os/insight/__tests__/advisorOffersNoSendWhereOwned.guard.test.ts` | J-R6 wiring on the card, install offer untouched, copy in three languages with no em dash, 50 detectors |

**What an owner can see change (the workplan's explicit exceptions, for QA to record)**

| # | Change | Why |
|---|---|---|
| V-1 | Advisor cards for `ret_no_show_spike` / `ret_cancellation_spike` (meeting reminder on) and `conv_service_rate_drop` (rebook agent live) no longer show "Handle it for me"; they show "Already handled automatically: …" or "Your agent is handling this: …" | J-R6. The meeting-reminder case was already refused at dispatch (`bookingReminder` stands down while the switch is on), so the button only queued a row that would be skipped |
| V-2 | A late invoice the collection agent "handles" while `chase_invoices` is off now reads as the owner's on Needs-you | S2-D9 carry: `sendInvoiceChase` refuses, so nothing would have gone out |
| V-3 | The closed-card "what happens next" line (`nextStep`) no longer names the lead chaser on rebook / win-back nudge cards, and names the abandoned-checkout recovery switch on `conv_abandoned_bookings` | The `coversProcess` join was too coarse; the job join is exact |
| V-4 | When the facts cannot be read: invoice rows lose "handled", chaser-owned gaps come back, queued-enquiry suppression stops, and the advisor withdraws nothing | J-R5, display fails open |

**Task 4.7: the §2.1 sender list completed from every importer** (`lib/notifications/emailTransport` and `lib/services/BookingEmailService`, enumerated 2026-12-07). Input for the slice 5a bypass guard's allow-list.

| Class | Files | Note |
|---|---|---|
| Already in §2.1 | `PaymentReminderService`, `InsightActionDispatchService`, `LeadResponseDispatchService`, `ProposalSendService`, `LeadBookingLinkService`, `IntakeReminderService`, `abandonedRecovery`, `sendPortalDoor`, `MutateExecutor`, `bizql/mutate/emailSend.ts` + `ForEachExecutor.ts` (`contacts.send`, S-30/S-31), `InvoiceDeliveryService` (S-6/S-7), `payments/invoices/[id]/send`, `scheduling/bookings/[id]/intake` | |
| **New owner senders, not in §2.1** (never held, never refused; slice 5 records `owner`) | N-1 `business-os/proposals/[id]/extend` (`sendQuoteReminder` variant `extended`, `quote_follow_up`; mapped in `NEEDS_YOU_ACTIONS.extend_quote`); N-2 `scheduling/bookings/[id]/resend` (re-sends confirmation, cancellation, intake, missed, rescheduled); N-3 `scheduling/bookings/[id]` PATCH (intake request, reschedule notice); N-4 `business-os/refund-requests/decide` (`refund`); N-5 `lib/payments/notifyPaymentRequestCancelled.ts` (opt-in notice on the owner's cancel); N-6 `scheduling/bookings/[id]/confirmation`, `.../meetings`, `.../meeting-cancel` (`booking_cancel`), `.../no-show`, `.../refund` (`refund`), `scheduling/meetings/[id]/outcome`, `.../reschedule` | Each is a notice of the owner's own act. SA to rule whether they enter the gate as `owner` rows or the allow-list as "notice of the owner's act" |
| Client-initiated transactional replies (not a job send) | `book/manage/[token]/cancel`, `.../intake`, `.../reschedule`, `website/booking/confirm`, `.../create`, `.../finalize`, `website/forms/contact`, `website/proposal-request`, `stripe/webhook`, `lib/payments/invoiceSettlement.ts`, `lib/payments/confirmPackageOnPayment.ts`, `lib/services/BookingLifecycleService.ts`, `lib/services/QuoteRequestEmailService.ts`, `lib/consent/doubleOptIn.ts`, `lib/payments/notifyRefund.ts` (called from the refund paths) | Answers the client's own action at that moment; proposed allow-list reason |
| Owner or platform mail (not a client) | `LeadAlertService`, `DailyBriefingDispatchService`, `DisputeAlertService`, `pilot/NotificationService`, `billing/planCancelEmail*`, `data-export/*`, `export-requests` route, `invites/*`, `issue-reports/*`, `email/templates/issue-report-support.ts`, `calibration/calibrationAdminAlert.ts`, `email/blockedEmailAlert.ts`, `admin/business-os/invites`, `admin/users/[id]/export-sends`, `app/api/contact` | Excluded with reason |
| Helpers or a mention only (no send) | `recordEmailSend`, `htmlToText`, `deploymentEnvironment`, `entitlements/config/catalog.ts` (a string), `KernelTrigger` (a comment; its send path is gone), and every `BookingEmailService` importer that takes only `getBusinessLocale` / `getBusinessTimezone` or a template/token helper | Not senders |

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S4-D1 | `NEEDS_YOU_ACTIONS` lives in `lib/business-os/gaps/actions.ts` and is **not** imported by `NeedsYouCard.tsx` in this slice; the J-R9 guard reads the card's `endpointFor` cases against it | SR-13 puts the map in a pure module. The card has no consumer for the job id until slice 5 (owner press records `owner`) and slice 6 (reaction); an unused import would be noise. Its handler copy (`gaps.handled_by.*`) is now driven by the resolver-decided `handledBy` |
| S4-D2 | The catalogue send verbs' jobs are a map in `jobs.ts` (`CATALOG_SEND_VERB_JOBS`, `contacts.invite` = `from_agent`), not a field on the catalogue action | Every non-label field of `SEMANTIC_CATALOG` feeds `CATALOG_VERSION` (`computeVersion`), so a `jobId` there would move the chat planner's version, its plan cache and the step3 snapshot for a fact the planner never reads. The guard holds the map equal to the send verbs both ways |
| S4-D3 | New agent field `startsAfterAlongside?: true` (on `recover_abandoned_checkouts`) for S2-D10 | `pairedAgentRelation: 'gates'` names a sender that reads the chaser's column and refuses (exactly one, pinned by a guard). Here the agent's sender would send; its find never selects anything without the chaser's stamp. A declared fact, because the resolver cannot read a find |
| S4-D4 | `AGENT_TAIL_STARTS_AFTER_DAYS = 7` named in `senderOrder.ts` | W-Q8 needs "today's day-7 line", which exists only inside the agent's find JSON and `sendInvoiceChase`'s `tailBoundary` (a send function this slice must not edit). Named once, and `senderOrder.test.ts` fails if the plan's find moves. Slice 5 moves `tailBoundary` onto it |
| S4-D5 | `findGaps` withholds by `agentHandlingGap` (a live agent that **declares** the gap and can act), not by "any agent with the gap's job" | `quote_deadline_unanswered` is in the quote job through the chaser's `alsoGapIds`, but the stalled-deals agent declares only `quote_awaiting_client`. Withholding by job would hide a gap from Needs-you and the briefing that no agent claims. The set equals the old `coverage.has(gapId)` set, with the can-act rules added |
| S4-D6 | `coveredDetectors.ts` keeps its `answersDetectors` / `answersProcess` join (comment added) | It never read `coversProcess`. Moving it onto `jobId` would change which advisor cards get the ×0.4 covered damp and what `process_parameters.handled_by` says, i.e. ranking, which slice 4 must not move |
| S4-D7 | Copy: en "Already handled automatically: {name}." / "Your agent is handling this: {name}." / "Waiting for you."; he "מטופל אוטומטית: {name}." / "הסוכן מטפל בזה: {name}." / "ממתין לטיפול שלך."; es "Ya se gestiona automáticamente: {name}." / "Tu agente lo está gestionando: {name}." / "Te está esperando." | `{name}` is a chaser's card label ("Remind everyone before a meeting") or an agent name, both imperative phrases, so "Your {name} is handling this" (the workplan's proposal) does not read. Hebrew neutral: passive, or the agent as subject. Owner approves. `jobs.handledBy.owner` is added for slice 5/7 surfaces and has no reader yet |
| S4-D8 | `conv_service_rate_drop` → `client_rebook` in `jobByDetector` | No agent names it; its people booked the entry service and bought nothing after, which is the rebook population, not a stranger's enquiry |
| S4-D9 | Gaps route: the unmanned set keeps its exact line (`unmannedGapIds(OPERATIONAL_AUTOMATIONS, automations)`, pinned by a slice 2 test) and adds every chaser-owned gap only when the facts are unknown | J-R5 display fail-open without disturbing the slice 2 guard |
| S4-D10 | `getChaserSwitches` selects all eight registry columns in one read, including the two from 20261144 | Depends on ENV-1 (applied before slice 2 merges). Before it, PostgREST rejects the select, the facts read `unknown` and every surface fails open to the owner (V-4). Columns not re-verified against the live schema here (no database tool; `npm run schema:check` is for QA / main session) |

**Flagged, not changed**
- `app/api/cron/insight-detect/route.ts` :529 still reads `coverageByBoth` itself for ranking, beside the snapshot's load. It did so before this slice (the snapshot read `agentCoverage`), so no new read; it could take `state.handlers.liveAgents` in a later pass.
- `MeasurementService`, `gapAtAction` and `hypothesis/buildProfile` still call `agentCoverage` directly (ranking and measurement, not "who handles this").
- Deprecated direct `supabaseServer` calls remain in touched files (gaps route, `definitions.ts`, `BriefingFactsService`); none added. Every new read goes through `BusinessProfileRepository` or `coverage.ts`.
- `console.*`: 0 in every file touched, new and modified.
- Entitlements: nothing imports `lib/business-os/entitlements/`.

**Not done in slice 4:** running the tests, typecheck and ship drill (QA, main session, RM); the module doc's "who handles this" section (not in the slice's file list; proposed for slice 5 together with the gate).

### Slice 4b: receptionist note and draft (owner fix, 2026-12-08)

Owner-approved, ships with slice 4, before slice 5. Seen in production (Hebrew, `draft_client_replies`): a known client asked "אשמח לדעת קצת יותר על השירותים שלכם". The agent escalated (`reply_needs_owner`); the card showed only the generic "הסוכן לא יכול היה לענות על זה." and not the agent's note; the holding reply was feminine toward a male client and said "הבעלים יחזור" from the owner's own mailbox; a stray "ייעוץ אישי" link sat before the first word; the hint under it said "תוסיף" to the owner.

**Root cause of the stray "ייעוץ אישי".** Not the agent. The stored `crm_activities.draft_body` (row `4d609115…`) has no such text, and the prompt forbids links. "ייעוץ אישי" is one of the account's services, and the only path that writes a link into the reply box is the card's "Add a link" menu (`MailReplyBox.insertLink`). It inserts at the caret, and a seeded editor the owner had not clicked into has no caret inside it, so `node.focus()` put the caret at the very start and the link landed ahead of the agent's text. Fixed at that root: `placeCaretIfOutside` keeps a selection the owner made in the editor and otherwise puts the caret at the end of the last paragraph.

**Phase fixed and why (V6 / plan rule).** The receptionist's own prompt (step 8, and the step 5b triage note), both variants kept identical. The bad outputs came from instructions: the holding-reply section said "and that the owner will come back to them", nothing said a general question about the offer is answerable from the service list, and nothing said not to guess gender. No plugin-specific or business-specific rule was added: the draft reasons from `service_list.rows`, and only fields the list carries (duration, price) may be stated.

- ✅ A. Presenter: `client_reply_waiting` keeps the generic verdict as the headline and adds the agent's `note` as `because` when the row has a real note (not the subject or quote fallback). No note: generic line alone.
- ✅ B(i). Step 8 and step 5b: never guess the client's or owner's gender; gender-neutral phrasing in every text written (`reason`, `body`, `suggested_reply`), Hebrew and Spanish named, with a Hebrew example.
- ✅ B(ii). Draft rule 6 and the holding reply: first person as the owner, never "the owner" in the third person.
- ✅ B(iii). A general "what do you offer" question is a `draft` that lists the services from the list (names; duration or price only where the list has them); nothing added beyond the list; empty list falls to `needs_owner`.
- ✅ B(iv). Stray link: fixed in `MailReplyBox` (above). Rule 5 (no links) unchanged.
- ✅ C. Copy, en / he / es: `gaps.reply.suggested_note` ("את אלה אפשר להוסיף לפני השליחה"; em dash removed in en). Hebrew siblings on the same box made neutral: `gaps.reply.suggested_label`, `gaps.reply.draft_note`, `gaps.reply.placeholder`, `gaps.card.suggested`.
- ✅ D. Drafts only. No send path changed; step 5d untouched; the step 8 description records "Still drafts only".
- ✅ E. No hand-maintained pin exists: `planVersion` is an FNV-1a fingerprint of the steps JSON, so the edit moves it on its own and `refresh-installed-agent-plans.ts` will see these installs as stale. No test pins a hash value.
- ✅ F. Tests written, not run (owner rule: no jest, tsc or build).

| File | Action |
|------|--------|
| `lib/business-os/automations/agents/draftClientReplies.steps.json` | modify (step 8 prompt and description, step 5b prompt) |
| `lib/business-os/automations/agents/draftClientRepliesOutlook.steps.json` | modify (same text) |
| `lib/business-os/gaps/needsYouPresenter.ts` | modify (`client_reply_waiting`: `because` = agent note) |
| `components/business-os/insight/MailReplyBox.tsx` | modify (`placeCaretIfOutside`) |
| `lib/business-os/translations/{en,he,es}.ts` | modify (values of existing keys only) |
| `lib/business-os/gaps/__tests__/theReplyCardShowsTheAgentsNote.test.ts` | create |
| `components/business-os/insight/__tests__/theSuggestedReplyGuessesNoGender.guard.test.ts` | create (copy, plus the caret guard) |
| `lib/business-os/automations/__tests__/theReceptionistSpeaksAsTheOwner.guard.test.ts` | create (both variants, and Gmail/Outlook prompt parity) |

**Post-deploy step (owner).** Editing `*.steps.json` changes nothing for a deployed agent: the plan runs from `agents.pilot_steps`. After the deploy is Ready, run `scripts/refresh-installed-agent-plans.ts` for the test account **08456106-aa50-4810-b12c-7ca84102da31 only**. The owner said not to refresh other accounts yet. Not run by Dev. Dry run first, then the same command with `--apply`; done when a second `--apply` reports 0 updated:
`npx tsx --import ./scripts/env-preload.ts scripts/refresh-installed-agent-plans.ts --automation draft_client_replies,draft_client_replies_outlook --user 08456106-aa50-4810-b12c-7ca84102da31`

**Flagged, not changed.** On a `reply_drafted` row the card still prints "The agent could not answer this one." (the verdict is gated on the agent having read it, not on the outcome). With 4b the generic line can now sit over a drafted reply for a services question. Proposed: skip the generic verdict when `draftId` is present. Not done, to keep 4b to what was approved.

---

## 10. Slice 5: J-2, the gate at send

**Goal.** Exactly one active sender per job per client, enforced at send time by one gate and one DB claim. No A3 checks yet.

**Requirement ids.** J-R2, J-R3, J-R5 (send half), J-R7, J-R8, J-R10 (`recordManualSend`), A1-R12, A3-R1 (shape, no checks), A3-R3, OQ-2, OQ-10, OQ-12, R-1 (decision store), R-3, F-2, F-3, F-5, C-6.

**Files to modify (each §2.1 function gains the required `sender` argument and the gate call)**

| File | Change |
|---|---|
| `lib/services/PaymentReminderService.ts` | gate in `dispatchReminderRow` (at dispatch, not schedule); terminal `skipped` on refuse; defer on `resolver_unreadable`; existing floors kept |
| `lib/repositories/PaymentReminderRepository.ts` | `markSkipped(id, reason, decisionId)`, `supersedePending(...)` |
| `lib/services/InsightActionDispatchService.ts` | gate in `sendInvoiceChase`, `followupNudge`, `bookingReminder`; `followupNudge`'s private 30-day `lead_responses` check replaced by the gate (OQ-2); F-2: `CHASE_COOLDOWN_DAYS` / `tailBoundary` window from `senderOrder` (W-Q8) |
| `lib/repositories/InsightActionRepository.ts` | `skipped` with decision reason |
| `lib/services/LeadResponseDispatchService.ts` | gate in `chaseQuote`, `remindAboutMeeting`, `inviteOrChaseLead`, `chaseIntake`; expiry call added in slice 7 |
| `lib/repositories/LeadResponseRepository.ts` | `supersedePending(...)` ([§2.2](#22-recordmanualsend-on-conflict)); `recordManualSend` untouched |
| `lib/services/ProposalSendService.ts` | gate in `sendQuoteReminder`; export the weekly constant |
| `lib/services/LeadBookingLinkService.ts` | gate in `sendBookingLink`; F-3 interval claim (W-Q9 on removing the ever-claim) |
| `lib/services/IntakeReminderService.ts` | gate before the send (F-5) |
| `lib/scheduling/abandonedRecovery.ts` | gate in `sendOneRecovery` |
| `lib/business-os/receptionist/sendPortalDoor.ts` | gate (J-R2/J-R3 only) |
| `lib/business-os/bizql/mutate/MutateExecutor.ts` | pass `sender: agent:<id>` (from the run context) or `owner` (chat, `ConfirmationStore`) into each send verb; `contacts.invite` reports `alreadySent` as skipped, not `sent: true` (F-3 honesty); held/skipped as data |
| `lib/services/BookingEmailService.ts` | `sendIntakeFormRequest` and confirmation resend take `sender` and call the gate when invoked from automatic paths |
| `app/api/payments/invoices/[id]/chase/route.ts`, `app/api/business-os/proposals/[id]/remind/route.ts`, `app/api/business-os/proposals/[id]/send/route.ts`, `app/api/crm/contacts/[id]/send-booking-link/route.ts`, `app/api/payments/invoices/[id]/send/route.ts`, `app/api/scheduling/bookings/[id]/intake/route.ts`, `app/api/business-os/gaps/reply/route.ts`, `app/api/scheduling/bookings/[id]/cancel/route.ts`, `app/api/payments/refunds/route.ts` | owner presses: `sender: 'owner'` → `owner` row + supersede (J-R8); never held, never refused |
| `lib/execution/scheduledAgentRunner.ts` and `lib/business-os/automations/teamWeek.ts` | count `skipped` (and later `held`) sends as success with a visible count (A2-R3) |
| `lib/admin/jobs/buildQueueItemsView.ts` | label for `payment_reminders` `skipped` |
| `lib/business-os/purge/descriptors.ts`, `lib/business-os/businessOwnedTables.ts` | register `client_send_decisions` (export `exclude` with reason: activity / platform record) |
| `lib/business-os/jobs/loadHandlerFacts.ts` | add live claims and holds |
| `lib/repositories/index.ts`, `types.ts` | export the new repository |

**New files.** Migration 20261145 + rollback + pre-check + checker; generated 20261146 + rollback + checker; `lib/repositories/ClientSendDecisionRepository.ts` and its test; `lib/business-os/jobs/preSendGate.ts`; tests `preSendGate.test.ts`, `ownerPressSupersedes.test.ts`, `everySenderPassesTheGate.guard.test.ts`, `oneWriterPerStore.guard.test.ts`, `crossSenderInvoice.test.ts`, `crossSenderQuote.test.ts`, `crossSenderLead.test.ts`, `quietClientsAndAbandoned.test.ts`, `intakeNoDouble.test.ts`, `gateTenantIsolation.test.ts`, `gateDefersOnUnreadable.test.ts`; `supabase/migrations/__tests__/20261145_client_send_decisions.test.ts` (migration text test: revokes, `SECURITY DEFINER`, `search_path`, lock).

**Migrations.** 20261145 (M-1) and 20261146 (M-1b), [§5](#5-migration-reservations). Timing: M-1 before merge after SA code review and the user's diff approval; M-1b per the generator's version-stamp rule, confirmed by DO.

**Env change.** Migration applies only. No cron change.

**Tests.** Unit: gate order; claim conflict → `refuse duplicate_within`; owner row always inserted and supersedes; unreadable → `refuse resolver_unreadable` and the queue row deferred (not terminal). Integration (mocked RPC, per sender kind): the five acceptance scenarios below. Tenant: foreign entity / foreign decision → `access_denied`, no write. Guards: bypass guard with a fixture; store guard. Drain: model `SKIP LOCKED` for the claim (two concurrent claims, one wins).

**Translations.** Admin queue label `skipped` (admin pages are en-only today; Dev confirms) and agent run summary "{count} skipped: someone else handles it" en / he "{count} דולגו: מישהו אחר מטפל בזה" / es "{count} omitidos: otro lo gestiona"; plural at one: en "1 skipped", he "אחד דולג", es "1 omitido".

**Acceptance (QA).**
- [ ] Invoice: chaser, agent, advisor chase and Needs-you press across one day in every order → the client gets the press plus at most one automatic message from that day's owner; the rest are `refuse` rows with `owned_by:` or `sent_by_owner`.
- [ ] Quote: `chase_quotes` and `follow_up_stalled_deals` never both send for one proposal within the weekly limit; a `chase_quote` press closes a pending `quote_chase` row.
- [ ] Lead: `reply_to_enquiries`, `follow_up_new_enquiries` and advisor `followup_nudge` send at most one message per interval.
- [ ] Quiet clients and abandoned checkout: advisor `followup_nudge` sends nothing to a contact owned by the rebook, win-back or abandoned senders.
- [ ] Booking reminder: advisor `booking_reminder` sends nothing for a booking `remind_about_meeting` covers.
- [ ] Intake: the day-before reminder and `chase_intake` never both send within the interval; a Needs-you intake press with a pending `intake_chase` row closes it `sent_by_owner`.
- [ ] Fail open (send): with the resolver's load mocked to fail, no automatic sender sends and the queue rows are deferred, not terminal.
- [ ] An agent whose send is refused reports success with the skipped count.
- [ ] The bypass guard fails on a fixture sender without the gate.
- [ ] Checker all `ok` with the full row count; no new advisor finding on touched objects.

### Slice 5a implementation notes

**Dev, 2026-12-08.** Branch `fix/learning-loop-slice-5a` (from the slice 4 commit, main workspace). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. Migrations 20261145 and 20261146 are written and **not applied**.

**What 5a does, in one paragraph.** One store (`client_send_decisions`), one writer of it (`claim_client_send`, through `ClientSendDecisionRepository`), and one gate (`lib/business-os/jobs/preSendGate.ts`) called from inside each money and quote send function, which now takes a required `sender`. The gate answers in the order of §3.3: owner (recorded, never refused), ownership through slice 4's `whoHandles`, the claim (one message per job and entity per interval), then a placeholder for the slice 8 checks. Nothing is held. A send that definitely failed releases its claim (`send_failed_at`); an unreadable answer defers the queue row without spending an attempt. Owner presses close the queued automatic rows only after their own send succeeded.

**SRs and rulings applied:** SR-1 (5a scope, temporary 5b allow-list), SR-6 (supersede after success; release on a definite failure), SR-11 (defer gives the attempt back; logged once per run), SR-12 (each shared function reads its entity user-scoped before the gate), W-Q5 (`send_failed_at`, definite rejection only), W-Q8 (agent window from `senderOrder`), W-Q9 (ever-claim untouched), W-Q11 (queued advisor chase refused `owned_by:<handler>`), W-Q14 (20261146 right after the deploy), C4-1 to C4-5, N-1, N-7 (declaration and guard), S4-D1 and S4-D4 conditions.

**Files changed**

| File | Change |
|---|---|
| `supabase/migrations/20261145_client_send_decisions.sql` (new) | M-1: table, CHECKs, three partial indexes, `business_fk`, RLS (owner SELECT only), no client write grant, `claim_client_send` (definer, fixed `search_path`, advisory lock, revoked) |
| `supabase/SQL Scripts/20261145_client_send_decisions_rollback.sql` (new) | Drops the function and the table |
| `scripts/precheck-client-send-decisions.sql`, `scripts/check-client-send-decisions-migration.sql` (new) | 9-row pre-check (incl. no CHECK on `payment_reminders.status`); 20-row checker (19 gates) |
| `supabase/migrations/20261146_operator_test_account_cleanup_client_send_decisions.sql` + rollback (generated) | M-1b, stamp `fa50185c72f31d79`, chained on 20261140 |
| `scripts/precheck-test-account-cleanup-client-send-decisions.sql`, `scripts/check-test-account-cleanup-client-send-decisions-migration.sql` (new) | 4-row pre-check (20261140 stamp live); 10-row checker incl. the md5 operator gate `99b8dd77…` |
| `scripts/generate-test-account-cleanup-sql.ts`, `scripts/test-account-cleanup-{check,delete}.sql`, `lib/business-os/test-account-cleanup/cleanupFunctionVersion.generated.ts` | Generator bump (FUNCTION_MIGRATION, purpose, rollback consequence, G-18 review of `client_send_decisions_business_fk`); regenerated output |
| `supabase/migrations/20260916_business_data_ownership.sql` | `client_send_decisions` added to the array (fresh-install pairing, the `crm_client_standing` precedent) |
| `lib/business-os/purge/descriptors.ts`, `lib/business-os/businessOwnedTables.ts` | Descriptor (`reset`, export excluded, reason); business-owned |
| `.gitattributes` | LF lines for the six pasted or read SQL files |
| `lib/repositories/ClientSendDecisionRepository.ts` (new), `types.ts`, `index.ts` | `claim`, `markSendFailed`, `supersedeLiveHolds`, `findById` |
| `lib/repositories/PaymentReminderRepository.ts` | `markSkipped`, `defer`, `supersedePending` |
| `lib/repositories/LeadResponseRepository.ts` | `defer`, `supersedePending` (the §2.2 fix); `recordManualSend` unchanged |
| `lib/repositories/InsightActionRepository.ts` | `defer` |
| `lib/business-os/jobs/preSendGate.ts` (new) | The gate, `isDefiniteRejection`, `recordSendFailed`, `supersedeAfterOwnerSend` (queues derived from the chasers' `carriedOutBy` / `covers`) |
| `lib/business-os/jobs/senderForRun.ts` (new) | Sender of a BizQL send verb from the run (`owner`, `agent:<catalogue id>`, `agent:<row id>`, `agent:unidentified`) |
| `lib/business-os/jobs/jobs.ts` | `email_enquiry` job, `never_automatic` interval kind, `SystemSender`, `GateSender`, `CATALOG_SIDE_EFFECT_SENDS` |
| `lib/business-os/jobs/loadHandlerFacts.ts`, `whoHandles.ts` | `createHandlerFactsCache` (one load per user per run); `actingAgentCoverage` (C4-2) |
| `lib/business-os/jobs/testing/decisionStoreFake.ts`, `passingGate.ts` (new, test support) | In-memory copy of the claim rules; a pass-through gate for the older send tests |
| `lib/services/PaymentReminderService.ts` | S-1/S-2: gate in `dispatchReminderRow` (required `sender`, facts cache); refused → `skipped`, unreadable → `defer`; `skipped` status; `sendReminder` takes a required sender |
| `lib/services/InsightActionDispatchService.ts` | S-3/S-4/S-5: gate in `sendInvoiceChase` (required `sender` in `options`); owner supersede after success; W-Q11 advisor sender; drain defers; `tailBoundary` on the named constant; `followupNudge` refuses email enquiries (5a-X) |
| `lib/services/ProposalSendService.ts` | S-8 to S-12, N-1: gate in `sendQuoteReminder` and `sendProposal`; weekly constant exported |
| `lib/services/InvoiceDeliveryService.ts` | S-6/S-7, S-41: gate in `sendInvoice` (required `sender`) |
| `lib/services/LeadResponseDispatchService.ts` | Quote chaser sends as `chaser:chase_quotes`; drain defers; legacy invoice kind as a system sender; sweep skips rows of another job (5a-X); `CHASE_AFTER_MS` exported |
| `lib/services/LeadBookingLinkService.ts` | Email-enquiry rule through the gate (5a-X); optional `sender` (required in 5b) |
| `lib/services/PaymentStageBillingService.ts`, `app/api/cron/abandoned-proposal-invoices/route.ts`, `app/api/proposal/[token]/route.ts`, `app/api/payments/invoices/route.ts` | `sendInvoice` callers name their sender |
| `lib/business-os/bizql/mutate/MutateExecutor.ts`, `bizql/types.ts` | Send verbs pass `senderForRun(ctx)`; gate refusals as data; `contacts.send` from an agent refuses email enquiries; `QueryContext.agentId` |
| `lib/server/base-plugin-executor.ts`, `plugin-executer-v2.ts`, `business-os-plugin-executor.ts`, `lib/pilot/StepExecutor.ts` | Optional `PluginRunContext { agentId, executionId }` handed from the run to the executor (S5a-D4) |
| `app/api/payments/invoices/[id]/chase/route.ts`, `.../send/route.ts`, `app/api/business-os/proposals/[id]/{remind,extend,send}/route.ts` | Owner presses: `sender: 'owner'`; job read from `NEEDS_YOU_ACTIONS` |
| `app/api/scheduling/bookings/[id]/intake/route.ts` | `recordManualSend` order fix: supersede pending `intake_chase` only after the owner's send succeeded |
| `app/api/cron/insight-detect/route.ts` | C4-2: coverage from `state.handlers` through `agentCanAct`; own read only without a snapshot |
| `app/api/business-os/gaps/route.ts` | C4-3: `unmanned` from the resolver's facts; 5a-X: an email enquiry is never hidden behind the lead chaser |
| `lib/business-os/automations/install.ts`, `components/business-os/insight/YourStaffCard.tsx` | C4-1: `idleBecauseChaserOff`; the team card says the advisor card's sentence |
| `lib/business-os/leads/emailEnquiry.ts` (new), `gaps/definitions.ts`, `gaps/types.ts`, `gaps/needsYouPresenter.ts`, `NeedsYouCard.tsx`, translations | 5a-X: one enquiry definition; `GapItem.jobId`; copy |
| `lib/scheduling/abandonedRecovery.ts` | `ONE_PER_ADDRESS_DAYS` exported (the gate resolves it; used from 5b) |
| Existing tests updated | `testAccountCleanupSql` (pins moved, 20261140 frozen, 20261146 block), `testAccountCleanupInboundFk.guard` (20260916 re-pinned), `business-os-credit-lots.migration`, `no-deletion-paths.guard`, `switchOnlyEntriesChangeNothing`, `chaseQuote.guard`, `oneChasePerInvoicePerWeek`, `oneNudgePerQuotePerWeek`, `InsightActionDispatchService`, `PaymentReminderService.drain` |

**Tests added (unrun)**

| File | Covers |
|---|---|
| `supabase/migrations/__tests__/client-send-decisions.migration.test.ts` | 20261145 text: one transaction, columns, CHECKs, partial claim index, business_fk + 20260916, RLS one SELECT policy, revokes, definer + `search_path`, lock before read and write, conflict rule with `send_failed_at`, refuse row, paste safety, LF lines, pre-check and checker shape |
| `lib/repositories/__tests__/ClientSendDecisionRepository.test.ts` | Each method; RPC allow-list (injected `user_id` dropped); user-scoped updates; errors returned |
| `lib/business-os/jobs/__tests__/preSendGate.test.ts` | Gate order; invoice timeline (chaser milestone, agent tail, past stop, gated agent); W-Q11; quote cross-sender within the week; switched-off chaser and user-built agent refused; unreadable defer; W-Q5 release vs keep; 40 h interval; `owner_only`; `never_automatic`; supersede derivation |
| `lib/business-os/jobs/__tests__/everySenderPassesTheGate.guard.test.ts` | Bypass guard: gate before transport and required sender in each 5a function; one gate; every transport importer decided (gated, 5b list, or reasoned); fixtures |
| `lib/repositories/__tests__/oneWriterPerStore.guard.test.ts` | Store guard for both stores, fixtures |
| `lib/business-os/jobs/__tests__/gateDefersOnUnreadable.test.ts` | SR-11: each queue's `defer` gives the attempt back, `processing` only; each drain defers before it skips; one facts load per run |
| `lib/business-os/jobs/__tests__/gateTenantIsolation.test.ts` | Sender from the run (foreign agent owns nothing); foreign invoice, quote, contact fail closed before the gate and the transport |
| `lib/business-os/jobs/__tests__/ownerPressSupersedes.test.ts` | SR-6 order in each shared function and route; release before supersede; the intake order fix; `recordManualSend` unchanged |
| `lib/business-os/jobs/__tests__/sideEffectSendsAreDeclared.guard.test.ts` | N-7: handlers reaching a client equal `CATALOG_SEND_VERB_JOBS` + `CATALOG_SIDE_EFFECT_SENDS`, both ways; fixture |
| `lib/business-os/leads/__tests__/anEmailEnquiryIsTheOwners.guard.test.ts` | 5a-X / OQ-14 (below) |
| `lib/services/__tests__/PaymentReminderService.drain.test.ts` (added cases) | Gate refusal → `skipped`; deferral → `defer` with attempts; dispatch as the chaser with the facts cache |

**5a-X (owner-approved addition, 2026-12-08): email enquiries on Needs-you, owner only**

- **Found live.** The receptionist files a stranger's email (`step5d` `create_contacts`, tag `email-enquiry`, activity `enquiry_received`) with `source` NULL. `enquiry_unanswered` read only `source IN FORM_SOURCES`, so the owner got the alert email and nothing to act on.
- **Root fix, one definition, no write.** `lib/business-os/leads/emailEnquiry.ts` holds the form sources (moved from `definitions.ts`), the tag, and `enquiryJobFor`. The gap selects both kinds in one read (`source in (…)` or `tags @> {email-enquiry}`), so existing filed contacts show at once; no backfill, no plan change, so **no plan refresh is needed** for this fix. A form lead who also wrote stays a form lead. Rows of the email kind carry `jobId: 'email_enquiry'` and `via: 'email_enquiry'`; the card says "Came in by email. Nothing is sent to them automatically." (en/he/es, Hebrew neutral, no em dash) and offers the same Send booking link button.
- **OQ-14 enforced in the gate and the resolver.** `email_enquiry` is a job no sender registry declares, so `whoHandles` answers `owner`; its interval kind is `never_automatic`, so the gate refuses every sender but the owner (`owner_only:email_enquiry`, recorded, never deferred). Belt and braces at each automatic path that writes to a contact: the sweep skips any row whose own job is not its chaser's; `sendBookingLink` (the lead chaser and every `contacts.invite` agent), `followupNudge` and agent `contacts.send` ask the rule and the gate first. The gaps route never hides an email enquiry behind the lead chaser's grace window.
- **The owner's press** goes through `sendBookingLink` with `trigger: 'owner'`: an `owner` decision, never held.

**What an owner can see change (for QA to record)**

| # | Change | Why |
|---|---|---|
| V5-1 | The collection agent no longer chases days 8 to the owner's last milestone (default 14) while the chaser is on; refused `owned_by:chaser:chase_invoices` | W-Q8, as ruled |
| V5-2 | A queued advisor `chase_invoice` row is closed `skipped` (`owned_by:…`) instead of sending | W-Q11 |
| V5-3 | A queued reminder whose chaser was switched off after it was queued is closed `skipped` (`owned_by:owner`) | J-R2: the owner's latest choice wins |
| V5-4 | An owner chase or quote nudge closes the pending automatic rows for that invoice or quote as `sent_by_owner` | J-R8, SR-6 |
| V5-5 | A gated or starved agent no longer damps advisor cards or appears in their "handled by"; the team card shows it as needing the owner with the advisor card's sentence | C4-1, C4-2 (QA: ranking before/after) |
| V5-6 | Email enquiries appear on Needs-you | 5a-X |

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S5a-D1 | For jobs without a derived timeline (all but `invoice_chase`), the sender's own queue row or find is its `claim` on the entity (slice 4's resolver input); ownership then checks that this sender can act, and the claim's interval keeps one message per interval | A strict single owner for `quote_follow_up` would refuse every `follow_up_stalled_deals` send while `chase_quotes` is on, stopping sends that happen today. Today both already share `sendQuoteReminder`'s weekly limit, which the claim now enforces across queues. The advisor never claims an entity, so it is refused wherever a chaser or agent owns the job. User-built agents calling `invoices.remind` / `proposals.remind` own no job and are refused (reduces sends) |
| S5a-D2 | `owner_only` jobs (`invoice_delivery`, `quote_first_send`, …) are record-only for non-owner senders: no ownership refusal, `0 seconds` interval, and a failed record does not stop the send | No automatic sender is registered for them, so there is nothing to collide with; refusing would stop user-built agent sends and client-triggered invoices that go out today |
| S5a-D3 | `SystemSender` (`system:proposal_accepted`, `system:stage_billing`, `system:abandoned_proposal_invoice`, `system:legacy_invoice_chase`) | `sendInvoice` is the one shared function of `invoice_delivery` and has seven callers, four of them neither the owner nor a registered sender |
| S5a-D4 | **New pattern, needs SA sign-off:** an optional `PluginRunContext { agentId, executionId }` passed `StepExecutor` → `PluginExecuterV2.execute` → `BasePluginExecutor.executeAction` → `executeSpecificAction` → business-os executor → `QueryContext.agentId` | The gate must know WHICH agent sends (only the job's own agent owns its window), and the plugin path carried no run identity. Generic: every plugin receives the same two ids, unread unless needed; nothing plugin-specific in the pilot; execution phase, not compilation (rule 8). Never read from plan parameters |
| S5a-D5 | A live hold blocks a pass at any age, not only inside `p_min_interval` | Stricter (sends less); a held message must be decided before another automatic one goes |
| S5a-D6 | A claim conflict is recorded by the RPC itself as a `refuse duplicate_within:<job>` row in the same transaction | A3-R8: every decision stored |
| S5a-D7 | An overdue reminder is placed on the timeline by the milestone it was scheduled for (`metadata.overdueDays`), a before-due row at day 0 or earlier | The send-hour window can push a day-14 reminder past midnight; placing it by drain time would refuse a send the chaser owns |
| S5a-D8 | `client_send_decisions` is business-owned: `business_fk` in its migration plus the 20260916 array (applied file edited, precedent `crm_client_standing`), inbound FK guard re-pinned; `contact_id` has no FK | A decision outlives the contact it named; the generator then needs only one G-18 entry |
| S5a-D9 | An owner press does not supersede pending advisor `insight_actions` rows | They are refused at the gate (W-Q11) when they drain; same outcome, different reason |
| S5a-D10 | The agent run summary "{count} skipped" copy and `teamWeek` count move to 5b | Refusals already return data (success); the count is display only |
| S5a-D11 | `HandlerFacts.claims` stays `never[]` | The gate reads the claim RPC directly; nothing reads live claims from the facts in 5a. Holds arrive in slice 7 |
| S5a-D12 | C4-3: `unmanned` and `autoReplyOn` now read the same facts; `operationalAutomations` keeps its own profile read for the team-card payload (declined state, per-column retry). Answer to SA: `chasersOn` means the column; applicability is the offered list, and every sender re-asks `automationApplies` at dispatch | As the SA allowed ("keeps its team-card payload") |
| S5a-D13 | `proposals/[id]/resend` (`resendProposal`) is an owner client send not in N-1 to N-7; left ungated, listed as S-43 | Found while gating `ProposalSendService`; SA to rule (likely `owner`, `quote_first_send`, 5b) |
| S5a-D14 | Older behavioural tests of the send functions mock the gate with `testing/passingGate.ts` | They test the send logic; the gate's decisions are tested in `preSendGate.test.ts`. Some of them (advisor `chase_invoice` sending) now describe a path the real gate refuses |
| S5a-D15 | `sendProposal` gates before its draft→sent status claim; `sendInvoice` after its refusals and before either pipe | A refusal must never leave a quote marked sent that nobody received |
| S5a-D16 | `sendBookingLink.sender` is optional in 5a | Only the 5a-X rule uses it; 5b makes it required with the full lead gate |

**Flagged, not changed**
- `console.*`: `lib/pilot/StepExecutor.ts` has **27** (one line touched for S5a-D4). Proposed: convert the whole file to Pino in its own change, on the owner's approval. Every other touched file: 0.
- Deprecated direct `supabaseServer` reads remain in touched files (`sendInvoiceChase`, `sendQuoteReminder`, `sendProposal`, `LeadBookingLinkService`, `definitions.ts`, gaps route); none added.
- Risk: a business with no `business_profiles` row would fail the `business_fk` on its decision row. Every 5a entity (reminders, invoices, proposals) is itself business-owned, so such a send cannot exist today; an owner press proceeds anyway, an automatic one defers.

**Migration timing (supabase-ops §4, copied from the headers)**
1. **20261145** (M-1): case 1. Additive; deployed code never names it. Apply **before the 5a PR merges**, after SA code review and the user's diff approval. Pre-check all 9 `ok`; checker rows 1 to 19 `FAIL` before, `ok` after (row 20 info). The 5a code calls the RPC and fails closed without it (automatic money and quote sends defer), so this apply must come first.
2. **20261146** (M-1b, generated): **right after the 5a deploy is Ready, in the same sitting** (W-Q14), after 20261145. Pre-check all 4 `ok` (20261140 stamp live); checker rows 5, 6, 7, 8, 10 `FAIL` before, all 10 `ok` after. Between the two pastes the admin Danger Zone and self-service deletion refuse safely (G-10/G-18, then the version stamp).

**Not done in slice 5a:** running the tests, typecheck, ship drill (QA, main session, RM); ENV-5; the module doc's "who handles this" section; the 5b items above.

**QA run fixes (Dev, 2026-12-08).** QA's first run of the 5a tests had 8 failing suites caused by 5a (`v4-generator.test.ts` is older and out of scope). After these fixes all 8 pass (363 tests). Only those 8 files were run.

| Suite | Cause | Fix |
|---|---|---|
| `purge/__tests__/no-deletion-paths.guard` | 20261146 moved `PREVIOUS_MIGRATION_FILE` on to 20261140, and 20261138 was added only to the login-delete list | 20261138 added to `SQL_AUTH_WRITE_ALLOW_LIST` (`ALL_AUTH_WRITE_SHAPES`), following the 20261134 entry. The pin test names 20261138 on its own and expects 20261140 as the previous file. No guard was relaxed |
| `purge/__tests__/descriptors.invariant` | `client_send_decisions` was missing from `classification-baseline.json` | Baseline: level `reset`, a dated review note, `count` 170. The invariant's count is 170, with a dated comment |
| `data-export/__tests__/exportClassification` | Totals were pinned at 169 | 170 = 39 include + 0 planned + 131 exclude, with dated comments. The descriptor was already `exclude(ACTIVITY)` |
| `client-send-decisions.migration` | The "one SELECT" check counted `;` in the raw file, including the header's wrapper line and two check labels | The count now runs over `code()` (comments and literals removed), as the file's own header asks. It still requires exactly one statement ending `ORDER BY checks.ord;` |
| `leads/__tests__/anEmailEnquiryIsTheOwners.guard` | A comment in `gaps/definitions.ts` quoted the old `.in('source', FORM_SOURCES)` literally | The comment is reworded. The guard is unchanged |
| `bizql/__tests__/proposal-writes` | The test pinned `{ automated: false }` | It now expects `sender: 'owner'` and `origin: { action: 'proposals.remind' }`: SA 5a "one gate, required sender", where `MutateExecutor` names the sender through `senderForRun` |
| `PaymentReminderService.settledGuard` | `dispatchReminderRow` needs a sender and calls the real gate, which failed closed (defer, `skipped`) on the outstanding invoice | The suite mocks the gate with `passingGateModule` (S5a-D14 as amended by CR5a-1) and passes `'chaser:chase_invoices'`. The outstanding case also asserts that the email is sent once. The settled cases answer before the gate and are unchanged |
| `plugin-executer-profile-gate` | `executeAction` gets a fourth argument, the optional `PluginRunContext` (S5a-D4, approved) | The test expects `undefined` when none is given. A new case checks that a given context reaches the executor as its own argument and is not merged into the parameters (D4 condition 2) |


### Slice 5b implementation notes

**Dev, 2026-12-08.** Branch `fix/learning-loop-slice-5b` (main workspace, from the 5a commit, fast-forwarded to `c548e96b`). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. **No migration** (5b needs no schema: the store, the claim RPC and the `skipped` statuses are 5a's). No SQL written.

**What 5b does, in one paragraph.** Every other client sender now passes the one gate inside its job's shared send function, with a required `sender` and no default: the lead invite and chase (`sendBookingLink`), the advisor nudge and booking reminder, the standing meeting reminder, the intake request (`sendIntakeFormRequest`, shared by both intake chasers, the agents, the owner and N-2/N-3), abandoned recovery (`deliverRecovery`), the receptionist's door, `contacts.send` (`performEmail`), booking cancellation and deletion, refund notices, the confirmation resend, and `resendProposal`. Owner presses are recorded and never refused, and supersede after success. Deferrals send nothing, close nothing and spend nothing; the two senders with no queue row (day-before intake, abandoned sweep) defer by not stamping. Both temporary bypass-guard lists are empty.

**Rulings applied:** SR-1 (lists empty, tested), SR-6, SR-11, SR-12, W-Q5, W-Q9 (ever-claim kept), W-Q12 (F-3, F-5 here), N-2 to N-6 by job, N-7 gate wiring, D13 (S-43), D15, D16, CR5a-2 (stranger scope kept at every site), D1 (as the reading of J-R2, recorded in the module doc and the requirement). D4's conditions are untouched (no new field on `PluginRunContext`, nothing read from parameters).

**Files changed**

| File | Change |
|---|---|
| `lib/business-os/jobs/jobs.ts` | `system:account_closure`; `ClientActSender` (`client:own_action`) and `SendFunctionSender`; N-7 comment |
| `lib/business-os/jobs/whoHandles.ts` | `HandlerEntity.claimant`: the named chaser or agent of the job, so two senders of one job (intake's two chasers, the two receptionists) each own their own rows |
| `lib/business-os/jobs/preSendGate.ts` | Passes the claimant; `advisorStandsInForTheOwner` (S5b-D1); contact-keyed supersede matches `contact_id` |
| `lib/business-os/jobs/testing/passingGate.ts` | Refuses only the advisor INVOICE chase (W-Q11), as the real gate now does |
| `lib/repositories/LeadResponseRepository.ts` | `supersedePending({ matchOn: 'contact' })` for contact-keyed jobs (invite and chase rows carry no `entity_id`) |
| `lib/repositories/ClientSendDecisionRepository.ts` | `countRefusedBySendersSince` (user-scoped, read-only; deferrals not counted) |
| `lib/services/LeadBookingLinkService.ts` | S-13 to S-17: gate after the own refusals and the ever-claim, before the transport; required `sender` and `jobId`; owner supersede after success; release on a definite rejection |
| `lib/services/LeadResponseDispatchService.ts` | Invite/chase as `chaser:reply_to_enquiries`; F-3 honesty (`alreadySent` closes `skipped`); S-20 meeting reminder gated (client copy only, owner copy still goes); intake chase as `chaser:chase_intake`; deferrals |
| `lib/services/InsightActionDispatchService.ts` | S-18, S-19 gated; one facts load per user per drain; 30-day floor kept (S5b-D3) |
| `lib/services/BookingEmailService.ts` | `sendIntakeFormRequest`: required sender, gate (not asked for `client:own_action`), owner supersede, release; `EmailResult.skipped/deferred` |
| `lib/services/IntakeReminderService.ts` | S-23 / F-5 as `chaser:intake_reminder`; a deferred booking is not stamped; one facts load per run |
| `lib/scheduling/abandonedRecovery.ts` | S-26/S-27 gate in `deliverRecovery` (contact, else lowercased address); the sweep stamps once the gate passed, still before the transport; deferrals unstamped; `sendOneRecovery` takes a required sender |
| `lib/business-os/receptionist/sendPortalDoor.ts` | S-28 gate; a named booking read user-scoped (foreign is ignored); unthreaded doors keyed per send (S5b-D4) |
| `lib/business-os/bizql/mutate/emailSend.ts`, `ForEachExecutor.ts` | S-30/S-31: `performEmail` takes a required `gate` input; fan-out counts gate skips as skipped |
| `lib/business-os/bizql/mutate/MutateExecutor.ts` | `contacts.invite` job from the agent (`inviteJobFor`), F-3 honesty, gate refusals as data; `contacts.send`, `send_portal_door`, `abandoned_bookings.remind`, `bookings.cancel/delete/send_intake/create`, `contacts.delete` pass `senderForRun(ctx)`; S-21 `resend_confirmation` reads the booking user-scoped, then gates; D15 handling |
| `lib/services/BookingLifecycleService.ts` | `cancelBooking` (required `SendFunctionSender`, gate before both cancellation emails), `deleteBooking`, `createBooking`, `sendIntakeForm` take a sender |
| `lib/services/ContactLifecycleService.ts` + callers (`CapabilityEngine`, `SafeExecutionLayer`, `crm-plugin-executor`, contact route) | `deleteContact` takes a sender for the bookings it removes |
| `lib/payments/notifyRefund.ts` | S-33 gate (transaction read user-scoped first); required sender |
| `lib/services/ProposalSendService.ts` | S-43 `resendProposal` gated; D15 `skipped` outcome |
| `lib/business-os/account/cancelBookingsForClosure.ts` | `system:account_closure` |
| Owner routes | `send-booking-link` (job from the action map), `intake`, `resend` (N-2 confirmation gated in the route), `bookings/[id]` (N-3, delete), `bookings` and `meetings` (create), `cancel`, `meeting-cancel` (N-6), `refund` (N-6), `refund-requests/decide` (N-4), `payments/refunds` and `resend-refund-confirmation` (S-33), `gaps/reply` (S-29), `proposals/[id]/resend` (S-43), `proposals/[id]/send` (D15) |
| Client routes | `website/booking/create`, `finalize` and `book/manage/[token]/cancel` pass `client:own_action` |
| `lib/business-os/automations/install.ts`, `teamWeek.ts`, `YourStaffCard.tsx`, translations en/he/es | 5.11: `skippedThisWeek` per agent and the card line; skipped sends left out of "done for you" |
| `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md`, requirement | "Who handles a client job" section; J-R2 annotation |

**Tests added (unrun):** `jobs/__tests__/crossSender5b.test.ts` (5.14: lead, quiet clients, abandoned, booking reminder, intake with two chasers and F-5 concurrency, owner press, `owner_only` jobs), `jobs/__tests__/gateTenantIsolation5b.test.ts` (foreign booking for the intake request and the door, foreign transaction for the refund notice, S-21 read-before-gate order), `jobs/__tests__/ownerPressAndDeferral5b.test.ts` (SR-6 order per function, SR-11 deferral per sender, W-Q5 release, F-3 honesty, W-Q9 kept), `repositories/__tests__/ClientSendDecisionRepository.countRefused.test.ts`.

**Existing tests updated:** `everySenderPassesTheGate.guard` (5b functions and routes in (a), `GATED_VIA`, lists empty and asserted empty, `bodyOf` reads `static` methods), `gateTenantIsolation`, `anEmailEnquiryIsTheOwners.guard` (required sender), `aClientWhoEmailedInIsAClient`, `InsightActionDispatchService`, `LeadResponseDispatchService.batch`, `intakeReminderRespectsSwitch`, the three abandoned-recovery tests, `theRefundReachesTheClient`, the four `BookingLifecycleService`/`ContactLifecycleService`/`closedDayBooking` tests (owner sender, gate mocked), `paidAfterReminder`.

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S5b-D1 | The advisor (`advisor:<process>`) passes ownership on a NON-timeline job when the resolver answers `owner` (no chaser or agent can act) and its process declares the job. The invoice job (timeline) keeps W-Q11 | 5a refused the advisor everywhere, which was safe because its only 5a send was the invoice chase. Applied to the nudge and the booking reminder it would stop every advisor send that goes out today where nobody else works the job. Where a chaser or agent can act the advisor is still refused (the 5b acceptance lines) |
| S5b-D2 | `whoHandles` takes an optional `claimant` | The intake job has two chasers and client replies two agents; without it the resolver named the first one on and refused the other's own rows (it would have stopped the day-before reminder whenever `chase_intake` is on) |
| S5b-D3 | OQ-2: the gate replaces the nudge's dedupe for its job, but the 30-day `lead_responses` quiet period stays as a floor | It is wider than any job interval and spans every kind (a meeting reminder holds back a rebook nudge today). Removing it sends nudges that are not sent today. Same reasoning as `CHASE_COOLDOWN_DAYS` under W-Q8. SA to rule whether to drop it |
| S5b-D4 | An unthreaded portal door is keyed per send (no conflict); ownership is still asked and recorded | Without a thread there was no dedupe today; inventing one would stop doors that go today. Shipped plans always pass a thread |
| S5b-D5 | `client:own_action` (`ClientActSender`): a required sender value meaning "the gate is not asked", for a client's own website booking (intake) and portal cancellation | Recording the website booking's intake request as a claim would refuse the day-before reminder inside 24 h. These are the bypass guard's "answers the client's own action" class |
| S5b-D6 | **Superseded by SA CR5b-1 (done): the resend is now `booking_confirmation`, `owner_only`, no supersede. Original note:** N-2 confirmation and S-21 resend record a `booking_reminder` row, which is once per booking, so an owner or chat resend of the confirmation refuses the standing meeting reminder for that booking afterwards, and closes a queued one | SA ruled N-2 confirmation = `booking_reminder`, and J-R8 makes an owner press count toward the job. If that is not intended, the fix is a ruling (for example a separate job for the confirmation resend), not code here |
| S5b-D7 | `booking_cancel`, `refund`, `client_message` (all `owner_only`) are recorded and refuse nothing; owner sends of `client_message` do not supersede (no automatic sender ever queues it) | S5a-D2 |
| S5b-D8 | `crm-plugin-executor`'s contact delete records its booking notices as `agent:unidentified` | No run identity reaches that executor; the job is `owner_only`, so the label changes nothing that is sent |
| S5b-D9 | `sendMeetingReminder` returns no provider detail, so a not-sent client reminder releases its claim | It never throws on failure; keeping the claim would block the retry for good (once per booking) |
| S5b-D10 | The intake route keeps its own §2.2 supersede, and the shared function also supersedes on the owner branch | Idempotent (`pending` rows only); every other owner intake path (resend, PATCH, chat) needed it, and the route's order fix stays visible where 5a's test pins it |
| S5b-D11 | `HandlerFacts.claims` stays `never[]` | S5a-D11: the real type arrives with the slice that fills it (7) |

**Flagged, not changed**
- `console.*`: 0 in every product file touched in 5b. `lib/pilot/StepExecutor.ts` (27) not touched, as instructed.
- Deprecated direct `supabaseServer` reads remain in touched functions (`sendBookingLink`, `sendPortalDoor`, `deliverRecovery`, `followupNudge`'s 30-day read); none added. `deliverRecovery`'s existing contact lookup was moved before the gate, not widened.
- `senderForRun` still maps every non-kernel consumer to `owner` (SA optimisation, not done: if any chat path passes no consumer, the change would refuse owner presses).
- **Concurrent edits in the workspace that are not 5b:** `components/payments/RefundModal.tsx`, the instalment-number block in `app/api/payments/refunds/route.ts`, and some translation keys were changed by another session during this work. They are not part of this slice.

**Not done in 5b:** running tests, typecheck, build (QA, main session); ENV-6 is not needed (no shipped plan reads a changed send output: `invite_contacts` gains `skipped` and `reason` beside `sent`, read by no step, grep of `*.steps.json` on `sent`).

**QA fixes (two failing suites, both from 5b)**
- `lib/services/__tests__/intakeReminderRespectsSwitch.test.ts`, "switch on ... reminded and stamped": the TEST was stale. 5b's `IntakeReminderService` now passes `sender: 'chaser:intake_reminder'`, `origin` and `facts` beside `reminder: true` so the gate can judge the send; the assertion still expected exactly `{ reminder: true }`. Send and stamp behaviour are unchanged (sent 1, stamped `b-on`). Fixed by Dev: assertion is `expect.objectContaining({ reminder: true, sender: 'chaser:intake_reminder' })`.
- `lib/repositories/__tests__/rangeCap.source.guard.test.ts`, FF-1d R2: the CODE was wrong. `ClientSendDecisionRepository.countRefusedBySendersSince` read `.limit(COUNT_SCAN_LIMIT)` = 5,000 in one call, above PostgREST's 1,000 max-rows (a silent undercount). The guard's baseline is closed to new entries without an SA ruling. Fixed by Dev: the read pages at `COUNT_PAGE = 1000`, ordered by `id`, `.range(offset, offset + COUNT_PAGE - 1)`, stopping on a short page; `COUNT_SCAN_LIMIT` (5,000) still bounds a runaway. `ClientSendDecisionRepository.countRefused.test.ts` mock gains `order`/`range` and pins `range(0, 999)`.

---

## 11. Slice 6: A1, reactions

**Goal.** Every Needs-you action and every owner decision on an item from any sender writes one reaction, server-side, through one repository; `learnAttention` reads them; advisor ranking uses them; Needs-you "Not now" hides a row until the next business-local day.

**Requirement ids.** A1-R1 to A1-R14 (A1-R11 writer in slice 7's job), OQ-4 (no backfill), R-1 (reactions), R-5, R-6 (reactions part and scope), D-1.

**A1-R5 inventory (Dev confirms in task 6.1 against `NeedsYouCard.tsx` `endpointFor` :1558-1603 and the handlers outside it)**

| Needs-you action | Route | Reaction |
|---|---|---|
| `send_booking_link` | `/api/crm/contacts/[id]/send-booking-link` | `approved` |
| `send_quote` | `/api/business-os/proposals/[id]/send` | `approved` |
| `chase_intake` | `/api/scheduling/bookings/[id]/intake` | `approved` |
| `deliver_invoice` | `/api/payments/invoices/[id]/send` | `approved` |
| `chase_payment` | `/api/payments/invoices/[id]/chase` | `approved` |
| `chase_quote` | `/api/business-os/proposals/[id]/remind` | `approved` |
| `cancel_booking` | `/api/scheduling/bookings/[id]/cancel` | `approved` |
| refund | `/api/payments/refunds` (`RefundModal`) | `approved` |
| stop / hurry a queued reply | `/api/business-os/leads/[id]` | `dismissed` (stop) / `approved` (hurry) |
| send drafted reply / write | `/api/business-os/gaps/reply` `send` / `write` | via `draftOutcome.ts` (A1-R9) |
| discard draft | `/api/business-os/gaps/reply` `discard` | `dismissed` / `draft_discarded` |
| reply handled | `/api/business-os/gaps/reply` `handled` | `approved` |
| mark held / no-show / called off / confirm delivery | `/api/scheduling/bookings/[id]/complete`, `/no-show` | `approved` |
| mark paid | `/api/payments/invoices/[id]/mark-paid` | `approved` |
| keep payment / keep after refund | `/api/scheduling/bookings/[id]/keep-payment`, `/keep-after-refund` | `approved` |
| invoice chase acknowledged | `/api/business-os/gaps/acknowledge` | `approved` |
| refund request decide / decline draft | `/api/business-os/refund-requests/decide`, `/decline-draft` | `approved` / `dismissed` |
| "Not now" (generic skip) | `/api/business-os/gaps/hide` (new) | `dismissed` / `not_now`, `hidden_until` |
| mark a stage complete | Dev locates the route (task 6.1) | `approved` |

**Files to modify.** Each route above: one `ownerReactionRepository.record(...)` call after the action succeeds, not awaited on the owner's path (`.catch` logs once); the creating sender read from the item (gap source, decision row or agent). `lib/business-os/insight/learn/attention.ts` (read both kinds, per type counts, ordered recent N, run lengths); `InsightPrioritizer.ts` (reaction rates into the existing preference term, advisor only, R-6); `lib/business-os/gaps/definitions.ts` or the gaps route (filter rows with an active `hidden_until` via `listActiveHides`); `components/business-os/insight/NeedsYouCard.tsx` ("Not now" on every row, `NEEDS_YOU_REACTIONS` map so a new action is a type error until mapped); `lib/repositories/OwnerReactionRepository.ts` (write methods); `lib/repositories/UserPreferencesRepository.ts` (read timezone, if no method exists); `lib/business-os/translations/{en,he,es}.ts`.

**New files.** Migration 20261147 + rollback + pre-check + checker; possibly generated 20261148; `app/api/business-os/gaps/hide/route.ts` (`new-api-route`: `getUser`, Zod `{ gapId, entityId, contactId? }`, repository write, Pino with `correlationId`) and its integration test; `components/business-os/insight/__tests__/everyActionRecordsAReaction.guard.test.ts`; `app/api/__tests__/reactions/*.test.ts` (one per inventory action); `lib/business-os/insight/learn/__tests__/attentionStats.test.ts`; `lib/business-os/insight/prioritizer/__tests__/reactionsRank.test.ts`.

**Open point for SA (W-Q10).** Section 12 asks for "when it was shown" per Needs-you item as the rate denominator. No exposure is recorded for Needs-you rows today, and writing one row per render would be a write on every dashboard load. Default proposal: one `viewed` row per (user, gap, entity) per business-local day, written by the gaps GET route through `OwnerReactionRepository`, with a partial UNIQUE added to M-2. Not built until SA rules.

**Migration.** 20261147 (M-2), [§5](#5-migration-reservations); before merge. If the generator emits a cleanup diff, 20261148 applies with the deploy.

**Env change.** Migration applies only.

**Tests.** Integration: each inventory action → exactly one reaction with the right type and reaction; a failed reaction write does not fail the action and logs exactly one error line; 401 / 400 for the new route; foreign entity on `hide` → 404 with no write. Unit: `learnAttention` counts, ordered list and both run lengths; ranking X dismissed ×3 below Y approved ×3 with equal base; Needs-you order unchanged by reaction stats (R-6 scope). Guard: every Needs-you action has a reaction mapping (fixture proves failure).

**Translations.** `needsYou.notNow` en "Not now" / he "לא עכשיו" / es "Ahora no"; `needsYou.hiddenUntilTomorrow` en "Hidden until tomorrow." / he "הוסתר עד מחר." / es "Oculto hasta mañana.".

**Acceptance (QA).**
- [ ] For every action in the inventory, one reaction row with the right type and reaction.
- [ ] Items created by a chaser, an agent, advisor dispatch and (after slice 7) a held send are recorded in the same store with the creating sender set.
- [ ] The guard fails when a Needs-you action is added without a reaction mapping.
- [ ] A failed reaction write does not fail the action and logs exactly one error line.
- [ ] `learnAttention` returns counts, the ordered recent list and both run lengths for a mixed fixture.
- [ ] Ranking: X dismissed three times ranks below Y approved three times; figures unchanged.
- [ ] "Not now" hides the row until the start of the next business-local day (24 h when timezone is NULL).
- [ ] Every query filters by `user_id`.


### Slice 6 implementation notes

**Dev, 2026-12-08.** Main workspace, branch `fix/learning-loop-slice-5b` (slice 6 sits on top of the uncommitted 5b work; RM splits the PRs). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. The only command run was the cleanup generator (`npx tsx scripts/generate-test-account-cleanup-sql.ts`), as the generator header requires. Migrations written, **not applied**.

**What slice 6 does, in one paragraph.** `owner_insight_history` is widened (20261147) into the one reaction store. A Needs-you press names its row (`needsYou: { surface, gapId, action?, createdBy? }`) and the route that did the work records one reaction after it succeeded, through one helper and the one repository; the same route pressed from anywhere else records nothing (SR-9). "Not now" is on every row card, recorded as `dismissed` / `not_now` with `hidden_until` (next business-local midnight, 24 h when no timezone), and the gaps GET leaves those rows out until then. The gaps GET writes one `viewed` row per shown item per business-local day (W-Q10). `learnAttention` stays the one reader and now returns per-type stats; the prioritizer lets D-1 reactions into the existing preference term for advisor cards only. Nothing sent to a client changes; Needs-you is never re-ranked.

**Rulings applied:** R-1 (one store), R-5 (one selector, one interpreter, `listActiveHides` as the second read, filtering only), R-6 (mapping, 3-reaction floor, advisor-only scope, "Not now" duration), OQ-4 (no backfill, legacy rows mapped at read time), OQ-9 (inside the 10-point term), W-Q6, W-Q10, SR-2 (CHECK `send_decision_id IS NULL OR gap_id IS NOT NULL`), SR-4 (awaited after success, never failing), SR-9 (surface-gated; `gaps/hide` checks the contact user-scoped), SR-13 (`reaction` added to the one action map), slice 1 D-3 (task 6.7, see S6-D2).

**Migrations and timing**

| # | File | Timing |
|---|---|---|
| 20261147 | `supabase/migrations/20261147_owner_reactions_widen_history.sql`; rollback `supabase/SQL Scripts/20261147_owner_reactions_widen_history_rollback.sql` (refuses once any reaction or exposure row exists: no known undo for data, R-9); pre-check `scripts/precheck-owner-reactions-widen-history.sql` (9 gate rows + 1 info row: the live column count, 10 in the repo); checker `scripts/check-owner-reactions-widen-history-migration.sql` (16 rows; rows 1 to 15 FAIL before the apply, row 16 is the unchanged action CHECK) | Case 1: deployed code keeps working (the old advisor write sets every column it set before). **Before merge**, after SA code review and the user's diff approval. The slice 6 code selects the new columns, so merging first would make the history read fail (advisor ranks neutral, logged at error) |
| 20261148 | `supabase/migrations/20261148_operator_test_account_cleanup_owner_reactions.sql` + generated rollback, stamp `b539a94df6677165`, chained on 20261146; pre-check `scripts/precheck-test-account-cleanup-owner-reactions.sql` (4 rows, row 1 requires the 20261146 stamp live); checker `scripts/check-test-account-cleanup-owner-reactions-migration.sql` (9 rows, md5 `e3b89a205538553c5407b0d2ce7bc29c`) | **Right after the slice 6 deploy is Ready, same sitting** (W-Q14 shape). Only change: `owner_insight_history_send_decision_id_fkey` reviewed for G-18 (owner column `user_id`). No table moves. Requires 20261146 applied first (ENV-5) |

**Files changed** (⚑ = also touched by 5b in this working tree; stage only the slice 6 hunks)

| File | Change |
|---|---|
| `lib/repositories/OwnerReactionRepository.ts` | `listSince` selects the reaction columns; new `recordReaction`, `recordExposures` (one upsert, duplicates skipped), `listActiveHides` (paged, total order) |
| `lib/repositories/types.ts`, `lib/repositories/index.ts` | `OwnerReaction`, `OwnerReactionSurface`, `OwnerReactionDraftOutcome`, `RecordReactionInput`, `NeedsYouExposureInput`, `ActiveHideRow`; reaction columns on `OwnerReactionRow` (optional) |
| `lib/business-os/gaps/actions.ts` | SR-13: `reaction` on every `GapAction` (`recorded` by a named route, or `opens_a_screen` with a reason); `NEEDS_YOU_HANDLER_REACTIONS` for the 13 handlers outside `endpointFor`; `needsYouRecommendationType` |
| `lib/business-os/gaps/reactionContext.ts` (new, pure) | `GAP_IDS` (exhaustive record), `needsYouContext`, `CREATED_BY_SHAPE`, `createdBySenderFor` (A1-R6) |
| `lib/business-os/reactions/recordNeedsYouReaction.ts` (new, server) | Zod `needsYouContextSchema` / `needsYouFieldSchema` / `readNeedsYouContext`; `recordNeedsYouReaction` (SR-9 gate, map lookup, draft outcome A1-R9, never throws) |
| `lib/business-os/reactions/notNow.ts` (new, pure) | `hiddenUntilFor`, `exposureDayFor`, `hideKey` |
| `app/api/business-os/gaps/hide/route.ts` (new) | "Not now": `getUser`, strict Zod, contact read user-scoped (404 `access_denied`), timezone, one reaction write; a failed write is a 500 here because the reaction is the action |
| `app/api/business-os/gaps/route.ts` | Active hides filtered (fails open), `createdBy` on every row, one batched exposure write after the payload |
| Inventory routes | `crm/contacts/[id]/send-booking-link` ⚑, `business-os/proposals/[id]/send` ⚑, `scheduling/bookings/[id]/intake` ⚑, `payments/invoices/[id]/send`, `payments/invoices/[id]/chase`, `business-os/proposals/[id]/remind`, `scheduling/bookings/[id]/cancel` ⚑, `payments/refunds` ⚑ (POST only: schema field and the two success paths; the owner's GET instalment block untouched), `business-os/leads/[id]`, `business-os/gaps/reply` ⚑ (send / write / discard / handled, draft outcome), `scheduling/bookings/[id]/complete`, `/no-show`, `payments/invoices/[id]/mark-paid`, `scheduling/bookings/[id]/keep-payment`, `/keep-after-refund`, `business-os/gaps/acknowledge`, `business-os/refund-requests/decide` ⚑, `business-os/proposals/[id]/extend` |
| `components/business-os/insight/NeedsYouCard.tsx` | `reactionOf(gap, item)` spread in every press body; `createdBy` on the view; "Not now" secondary on every row card and its handler; the row context passed to `MailReplyBox` (4 sites) and `ExtendQuoteDialog` |
| `components/business-os/insight/MailReplyBox.tsx`, `ExtendQuoteDialog.tsx` | Optional `needsYou` prop forwarded in the body |
| `lib/business-os/insight/learn/types.ts`, `learn/attention.ts` | `ReactionCounts`, `ReactionEvent`, `RecommendationTypeStats`, `DetectorAttention.fromReactions`, `AttentionPart.byType`; the A1-R1 mapping at read time; `everShown` keeps its meaning (rows without a gap id) |
| `lib/business-os/insight/prioritizer/InsightPrioritizer.ts` | `MIN_REACTIONS_FOR_A_TYPE = 3`; D-1 reactions mapped onto the existing three rates, inside the unchanged clamp |
| `supabase/migrations/20261147_*`, `20261148_*`, rollbacks, `scripts/precheck-*`, `scripts/check-*` | Above |
| `scripts/generate-test-account-cleanup-sql.ts`, generated `scripts/test-account-cleanup-check.sql`, `scripts/test-account-cleanup-delete.sql`, `lib/business-os/test-account-cleanup/cleanupFunctionVersion.generated.ts` | 20261148 target, the new inbound FK reviewed |
| `lib/business-os/purge/descriptors.ts`, `purge/__tests__/classification-baseline.json` | Notes only: the SET NULL inbound link (still LEAF, non-blocking). No count changes (no new table) |
| `.gitattributes` | LF lines for the six new SQL files |
| `lib/business-os/translations/{en,he,es}.ts` ⚑ | `needsYou.notNow`, `needsYou.hiddenUntilTomorrow` in one block beside `gaps.refused.generic` |
| `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md` ⚑ | "Reactions (slice 6)" block and the exposure sources (W-Q10) |

**Tests added (unrun)**

| File | Covers |
|---|---|
| `supabase/migrations/__tests__/owner-reactions-widen-history.migration.test.ts` | SR-14 text test: one transaction, the five relaxed NOT NULLs, 15 columns, vocabulary, one-of, SR-2 cascade reasoning, partial UNIQUEs, the plain exposure UNIQUE tied to the repository's `onConflict`, rollback refusal, paste safety, read-only pre-check and checker |
| `lib/repositories/__tests__/OwnerReactionRepository.writes.test.ts` | Allow-list with `user_id` last, insert error checked, one error line, never throws; W-Q10 exposure dedupe (one upsert, `ignoreDuplicates`); hides user-scoped, paged, error not partial |
| `lib/business-os/reactions/__tests__/recordNeedsYouReaction.test.ts` | SR-9 both cases; one reaction of the right kind and type for every mapped action and handler; A1-R8, A1-R9; A1-R6 sender; A1-R10 failure; schema |
| `lib/business-os/reactions/__tests__/notNow.test.ts` | Next business-local midnight in several zones, 24 h on NULL, unresolvable zone |
| `app/api/business-os/gaps/hide/__tests__/route.test.ts` | Happy path, 24 h, 401, 400 (five shapes), foreign contact 404 with no write, failed write 500 |
| `app/api/scheduling/bookings/[id]/complete/__tests__/needsYouReaction.test.ts` | Shared route: Needs-you press records once, after the work; drawer press records nothing; malformed field 400 before work; failed write does not fail the action; foreign booking records nothing |
| `components/business-os/insight/__tests__/everyActionRecordsAReaction.guard.test.ts` | Every action mapped; every recorded route records with its key and validates the field; every card press carries the row; no component writes a reaction; failing fixtures |
| `lib/business-os/insight/learn/__tests__/attentionStats.test.ts` | Counts, exposures, ordered recent list, both runs on a mixed fixture; legacy mapping; one row one count |
| `lib/business-os/insight/prioritizer/__tests__/reactionsRank.test.ts` | X dismissed ×3 below Y approved ×3 (legacy rows and D-1 rows); left weight; edited = engaged; the floor; legacy term not floored; Needs-you reaches no advisor score and no Needs-you ordering; figures unchanged |
| `lib/business-os/gaps/__tests__/reactionContext.test.ts` | `createdBySenderFor`; the gaps GET's hide filter (fails open) and single exposure write, on source |

**Existing tests updated:** `scripts/__tests__/testAccountCleanupSql.test.ts` (20261146 frozen and moved to `PENDING_PREVIOUS`, the 20261140 block's previous slot, the audit-row chain, a new 20261148 block with sha256 and md5 pins); `lib/business-os/insight/learn/__tests__/oneReaderOfHistory.guard.test.ts` (only the gaps route calls `listActiveHides`; only the three known files write reactions); `components/business-os/insight/__tests__/NeedsYouCard.queuedWorking.render.test.tsx` (the queued strip's body now carries `needsYou`).

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S6-D1 | The W-Q10 exposure UNIQUE is a **plain** unique index on `(user_id, gap_id, entity_id, exposure_day)`, not partial; a CHECK keeps `exposure_day` on `viewed` Needs-you rows only. Exposures use the row's entity, else its contact, so the key is never NULL | PostgREST names a conflict target by columns only and Postgres infers a partial index only when the statement repeats its predicate, so a partial index would make the one-insert dedupe impossible from a repository. NULLs never conflict, so non-exposure rows are untouched |
| S6-D2 | The 3-reaction floor gates the **new-vocabulary reactions** (the `reaction` column) per detector. The legacy disposition term (acted, automated, dismissed, snoozed, viewed) is not floored | SA's D-3 ruling: the floor is about the new reaction types, and applying it to the legacy term would re-rank cards on unchanged history (three slice 1 suites pin that term: "a card she read and left ranks below one never seen" would fail). Advisor cards still write the legacy `action` (A0-R9 path unchanged), so in Phase A the floor mostly governs future advisor reaction rows |
| S6-D3 | `gaps/hide` checks the **contact** user-scoped, not the entity per type | Gap entity ids span six tables (booking, invoice, proposal, plan stage, thread, refund request) depending on the gap. The hide writes only to the owner's own row and filters only her own list, so a foreign entity id can reach nothing; the contact is on every row and proves the row is hers. SA to confirm, or name the per-gap entity map |
| S6-D4 | Navigation-only actions (`write_quote`, `bill_stage`, `mark_meeting`, `send_invoice`, `mark_delivered`) record **nothing**; "mark a stage complete" happens in the drawer (`payment-stages/[id]/complete`) | The decision is made on another screen, which is not a Needs-you surface (SR-9). Exposure rows and the absence of a "Not now" remain. A follow-up could carry the context through the navigation |
| S6-D5 | One integration test per inventory action is replaced by: a unit test of the shared path over every mapped action and handler, a source guard that every mapped route records with its key and validates the field, and full route tests for `gaps/hide` and `.../complete` | The 20 routes differ only in the work they do; the reaction is one shared call. Twenty route harnesses would mock twenty services to test one line each |
| S6-D6 | A refund made through **`RefundModal`** from Needs-you records no reaction yet; the one-click refund on a recommended refund (`approveRefund`) does | `RefundModal.tsx` is the owner's work in another session and was not touched (instruction). Adding the context there is one prop and one spread |
| S6-D7 | `createdBy` travels from the gaps GET to the card and back in the press, validated by shape (`CREATED_BY_SHAPE`), not re-derived on the route | The route acting on a press does not hold the gap row. It is a label on the owner's own learning rows, never an authorisation input, so the worst a forged value can do is mislabel her own data |
| S6-D8 | `logInsightAction` (advisor) is unchanged: advisor rows keep `action` only and are mapped at read time | OQ-4 and surgical edits; slice 1's allow-list test pins that insert |
| S6-D9 | The confirm panel's note reads "Hidden until tomorrow." before the press (the workplan's copy) | One extra press, so an owner sees how long before the row goes. Owner approves copy |

**Flagged, not changed**
- `console.*`: 0 in every product file touched in slice 6.
- Deprecated direct `supabaseServer` reads remain in touched routes (`mark-paid`, `keep-payment`, `no-show`, `invoices/[id]/send` receipt branch, the gaps GET email read); none added.
- `MeasurementRepository.verdictCountsSince` is still a single request (SA slice 1 suggestion); not touched in slice 6.
- A1-R11 (`client_reply_waiting` aged out → `expired`) is slice 7's cron step (SR-5); the partial UNIQUE it needs ships here.

**Not done in slice 6:** running tests, typecheck, build (QA, main session); ENV-7.

---

## 12. Slice 7: A2, held for approval

**Goal.** A held send shows in Needs-you and the briefing, can be sent, edited and sent, or not sent, and expires after 3 days with nothing sent. The gate can hold from here; nothing triggers a hold until slice 8.

**Requirement ids.** A2-R1 to A2-R9, A1-R11 (writer), D-2, D-3, D-4, OQ-8, R-4.

**Files to modify**

| File | Change |
|---|---|
| `lib/business-os/gaps/types.ts` | `GapId` `held_for_approval` |
| `lib/business-os/gaps/definitions.ts` | `GAP_DEFINITIONS` entry reading live holds and recently expired items (`briefed_at` null and `resolved_at` within 24 h) through `ClientSendDecisionRepository` |
| `lib/business-os/gaps/needsYouPresenter.ts` | case for the new gap: client, message preview, amount and currency from the decision's `inputs`, sender, reason in plain words |
| `lib/business-os/gaps/mostUrgent.ts` | rank the new gap |
| `components/business-os/insight/NeedsYouCard.tsx` | the gap in the right sets; Send, Edit and send (owner note), Don't send; expired copy; keyboard reachable and labelled |
| `lib/business-os/briefing/BriefingFactsService.ts` | map `held_for_approval` in the group mapping (:886-901); after naming an expired item, set `briefed_at` |
| `lib/business-os/journeyGapFix.ts` | `gapFixAction` only if it applies (Dev confirms; expected not) |
| `lib/business-os/jobs/whoHandles.ts` | a live hold → `owner` |
| `lib/services/LeadResponseDispatchService.ts` / `app/api/cron/lead-response/route.ts` | call `expire_held_sends(batch)` each run, after the drain |
| `lib/repositories/ClientSendDecisionRepository.ts` | `release`, `reject` (conditional on `hold_status = 'held'`), `expireDue` (RPC), `markBriefed` |
| Send templates (S-1/S-2 email, S-3/S-4, S-8/S-9) | optional `ownerNote` parameter ([§2.3](#23-per-sender-edit-scope-r-4)) |
| `lib/business-os/translations/{en,he,es}.ts` | keys below |

**New files.** Migration 20261149 + rollback + pre-check + checker; `app/api/business-os/held-sends/[id]/route.ts` (POST `{ action: 'send' | 'edit_and_send' | 'dont_send', ownerNote? }`; `new-api-route`; `findById(id, user.id)` first; release re-reads the entity user-scoped and re-checks it is still open, then calls the same send function with `sender: 'owner'`; reaction and audit, non-blocking) and its integration test; tests `heldNotSentByAnyWorker.test.ts`, `heldAgentRunSucceeds.test.ts`, `expiryOnce.test.ts`, `releaseRechecksOpen.test.ts`, `heldTenantIsolation.test.ts`, `heldInBriefing.test.ts`.

**Migration.** 20261149 (M-3), before merge.

**Env change.** None (expiry rides the existing `lead-response` cron).

**Tests.** Integration: Send / Edit and send / Don't send each → expected result and exactly one reaction; approving a reminder for an invoice paid meanwhile → nothing sent, reason returned; foreign decision id → 404, no effect; 401 / 400. Unit: a hold row is never dispatched by the `payment_reminders`, `lead_responses` or `insight_actions` drains or by the two agents; approve racing expiry resolves to one; expiry twice adds no second reaction; audit calls chained with `.catch`.

**Translations (proposed copy, owner approves; "Not sent: you didn't get to it" is D-4's approved English)**

| Key | en | he | es |
|---|---|---|---|
| `held.title` | Waiting for your OK | ממתין לאישור | Esperando tu visto bueno |
| `held.count` (one / other) | 1 message waiting for your OK / {count} messages waiting for your OK | הודעה אחת ממתינה לאישור / {count} הודעות ממתינות לאישור | 1 mensaje espera tu visto bueno / {count} mensajes esperan tu visto bueno |
| `held.send` | Send | לשלוח | Enviar |
| `held.editAndSend` | Edit and send | לערוך ולשלוח | Editar y enviar |
| `held.dontSend` | Don't send | לא לשלוח | No enviar |
| `held.noteLabel` | Add a note above the message | הוספת הערה מעל ההודעה | Añadir una nota encima del mensaje |
| `held.expired` | Not sent: you didn't get to it | לא נשלח: לא טופל בזמן | No se envió: no llegaste a verlo |
| `held.notOpenAnyMore.invoicePaid` | Not sent: this invoice was paid in the meantime. | לא נשלח: החשבונית שולמה בינתיים. | No se envió: la factura ya se pagó. |
| `held.notOpenAnyMore.quoteAnswered` | Not sent: the client already answered this quote. | לא נשלח: כבר התקבלה תשובה להצעת המחיר. | No se envió: el cliente ya respondió a este presupuesto. |
| `held.briefing` | {count} waiting for your OK in the app | {count} ממתינות לאישור באפליקציה | {count} esperan tu visto bueno en la app |

**Acceptance (QA).**
- [ ] A held send from each sender kind (`payment_reminders`, `lead_responses`, `insight_actions` workers, `chase_overdue_invoices`, `follow_up_stalled_deals`) is not sent when that worker or agent runs (holds created by test fixtures, since no check triggers one yet).
- [ ] A held agent send leaves the run reported as successful, with the held count visible.
- [ ] The held item appears in Needs-you and in the next briefing with its reason, in en, he and es.
- [ ] Send, Edit and send, Don't send each give the expected result and exactly one reaction.
- [ ] Approving a reminder for an invoice paid meanwhile sends nothing and says why.
- [ ] After 3 days plus one scheduler run, an unattended item is `expired`, nothing was sent, the card copy shows until the briefing named it (at most 24 h), and exactly one `ignored` reaction exists; a second run adds nothing.
- [ ] Another user cannot view, approve or expire the item.
- [ ] Audit rows for approve, edit, reject and expire, non-blocking.

### Slice 7 implementation notes

**Dev, 2026-12-08.** Main workspace, branch `fix/learning-loop-slice-7` (from main with 5b and 6 merged). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. No generator run (no new FK or table, see 20261149). Migration written, **not applied**.

**What slice 7 does, in one paragraph.** The hold IS the `client_send_decisions` row (`decision = 'hold'`); there is no second store. From slice 7 the gate CAN hold: step 4 asks the job's check (`jobs/holdChecks.ts`, `HOLD_CHECKS`, empty until slice 8) before the claim, so the one row written is the pass or the hold, carrying the message and three days (`HOLD_DAYS`). A held send is never sent: every sender already stops on `!mayProceed(gate)`, queue rows close `skipped` with the one reason `held_for_approval`, and the two money functions report `{ skipped, held }` so an agent run that held a send succeeds with the held row counted. The resolver reads live holds (`HandlerFacts.claims`, task 7.7): a held entity is the owner's. Held items show in Needs-you as the new `held_for_approval` gap (live holds, plus expired ones the briefing has not named, at most a day) with their own card (`HeldSendCard`: Send, Edit and send, Don't send; expired copy), and in the daily briefing as two groups (waiting in the app; expired, nothing sent), named once and then marked briefed after the email went. One release path for every sender (`POST /api/business-os/held-sends/[id]` + `held/releaseHeldSend.ts`): owner check first, conditional `held` → `released`, re-check still open, the job's own send function with `sender: 'owner'`, revert on failure. Expiry is one SKIP LOCKED claim RPC (20261149) that expires and records one `ignored` reaction per hold, run by the existing `lead-response` cron after the drain, followed by the A1-R11 age-out of `client_reply_waiting` (TypeScript, the gap's exported 14 days, SR-5). Every reaction goes through the one store with `gap_id = 'held_for_approval'` and the decision id (SR-2). Nothing new is sent automatically; nothing holds until slice 8.

**Rulings applied:** R-1 (one store), R-4 (conditional release and reject, one expiry RPC in the existing cron, owner note), SR-2 (held reactions carry the gap id; expiry insert too), SR-4 (reaction awaited after the work, never failing it), SR-5 (age-out is TypeScript with the gap's constant), SR-6 (release order and revert), SR-9 (the card names the row on every press), SR-12 (release re-reads every entity user-scoped), S6-D7 condition (the sender recorded is the decision row's, never the press's), C6-1 (`RefundModal` `needsYou` prop), D-2, D-3, D-4, OQ-8, A1-R2 (held type `<job>:<sender>`), A1-R11, A2-R1 to A2-R9.

**Migration and timing**

| # | File | Timing |
|---|---|---|
| 20261149 | `supabase/migrations/20261149_expire_held_sends.sql`; rollback `supabase/SQL Scripts/20261149_expire_held_sends_rollback.sql` (drops the function only); pre-check `scripts/precheck-expire-held-sends.sql` (9 rows: function absent, the 20261145 columns and expiry index, the 20261147 reaction columns, checks and one-reaction index, `service_role`); checker `scripts/check-expire-held-sends-migration.sql` (8 rows, all FAIL before the apply; row 8 pins the body md5 `5759c9c8a8e500617c195ef947c2856e`, carriage returns stripped) | Case 1, additive: a new function no deployed code calls. **Before merge**, after SA code review and the user's diff approval (ENV-8). Without it the slice 7 cron step logs one error per run and expires nothing (holds stay held, nothing is sent). No new FK or table, so the operator cleanup generator is not re-run and no cleanup migration follows |

**Files changed**

| File | Change |
|---|---|
| `supabase/migrations/20261149_*`, rollback, `scripts/precheck-expire-held-sends.sql`, `scripts/check-expire-held-sends-migration.sql`, `.gitattributes` | Above; LF pinned per file |
| `lib/repositories/ClientSendDecisionRepository.ts` | Hold lifecycle: `listForNeedsYou`, `listLiveHolds`, `startRelease`, `revertRelease`, `closeNotOpen`, `reject`, `expireDue` (RPC, unscoped by design), `markBriefed`; all others name `user_id` and are conditional on the state |
| `lib/repositories/types.ts`, `index.ts` | `HeldSendRow`, `LiveHoldKey`, `ExpiredHeldSend`, `AgedOutInput` |
| `lib/repositories/OwnerReactionRepository.ts` | `recordAgedOut` (keys already recorded skipped; a 23505 race falls back per row) |
| `lib/repositories/CRMActivityRepository.ts` | Age-out reads: `listRaisedRepliesBetween` (unscoped by design, read-only, one page), `listRaisedRepliesSince`, `listReplyClosures` (user-scoped) |
| `lib/business-os/jobs/holdChecks.ts` (new) | `HOLD_DAYS = 3`, `HOLD_CHECKS` (empty), `holdReasonsFor` |
| `lib/business-os/jobs/preSendGate.ts` | Step 4 before the claim; `hold` recorded with message and three days; a throwing check defers; `refusalReason` gives `held_for_approval` for a hold; `isHeld`; `SendOrigin.releasedFrom`; `entityId` handed to the resolver |
| `lib/business-os/jobs/whoHandles.ts`, `loadHandlerFacts.ts` | `HandlerFacts.claims` typed (`HandlerClaim`, holds only), filled from `listLiveHolds`; a live hold on the entity answers `owner` first. A failed holds read leaves the list empty (logged), not the whole answer unknown: the claim RPC still refuses a send that meets a live hold |
| `lib/business-os/gaps/types.ts` | `GapId` `held_for_approval`; `GapItem.held`; `HeldItemFacts` |
| `lib/business-os/gaps/definitions.ts` | `heldForApproval` definition (one store read, one contact read, user-scoped); `CLIENT_REPLY_WAITING_DAYS` exported and used by the reply gap |
| `lib/business-os/held/heldItem.ts` (new, pure) | `heldItemFrom`, `canRelease`, `canEdit`, `RELEASABLE_JOBS`, `OWNER_NOTE_MAX` |
| `lib/business-os/held/releaseHeldSend.ts` (new) | `isStillOpen`, `sendHeldAsOwner` (the job's own send function, as the owner) |
| `lib/business-os/held/expireHeldSends.ts` (new) | The cron's expiry step: batched, time-boxed, one audit line per expiry |
| `lib/business-os/held/heldAudit.ts` (new) | Non-blocking audit, entity = the decision's own (invoice, instalment, proposal) |
| `lib/business-os/reactions/ageOutReplyWaits.ts` (new) | A1-R11: pure `agedOutReplies` and the cron step |
| `lib/business-os/reactions/recordNeedsYouReaction.ts` | `heldSend` input: type `<job>:<sender>`, gap `held_for_approval`, `sendDecisionId`, the decision's sender |
| `lib/business-os/gaps/actions.ts` | Handler presses `send_held`, `edit_and_send_held`, `dont_send_held` (recorded by the held route); `heldRecommendationType` |
| `lib/business-os/gaps/reactionContext.ts` | `held_for_approval` in `GAP_ID_SET`; `createdBySenderFor` reads the hold's sender |
| `lib/business-os/gaps/needsYouPresenter.ts` | `held_for_approval` case: client, message, amount and currency, sender, reason in plain words, deadline; expired copy |
| `lib/business-os/gaps/mostUrgent.ts` | Live hold tier 2 (the deadline orders it); expired tier 5 |
| `app/api/business-os/held-sends/[id]/route.ts` (new) | Send / Edit and send / Don't send |
| `app/api/business-os/gaps/route.ts` | `held` field on each row; held exposures typed `<job>:<sender>`; the invoice row's resolver call names the invoice (a held invoice reads as the owner's) |
| `app/api/cron/lead-response/route.ts` | Expiry then age-out after the drain, 45 s budget; the drain's answer unchanged plus two counts |
| `lib/services/PaymentReminderService.ts` | Gate `message`; `metadata.ownerNote` to the email; `SendReminderParams.reminderType`; `sendReminder` answers `skipped` / `held` |
| `lib/services/InsightActionDispatchService.ts` | `sendInvoiceChase`: `ownerNote`, gate `message`, `held` |
| `lib/services/ProposalSendService.ts` | `sendQuoteReminder`: `ownerNote`, gate `message`, `held` |
| `lib/email/templates/ownerNote.ts` (new), `insight-actions.ts`, `proposal.ts` | Escaped owner paragraph above the fixed copy |
| `lib/business-os/bizql/mutate/MutateExecutor.ts` | `invoices.remind` and `proposals.remind` data carry `held: true` |
| `lib/business-os/briefing/BriefingFactsService.ts`, `BriefingNarrator.ts`, `lib/services/DailyBriefingDispatchService.ts` | `heldForApproval` / `heldExpired` groups (`heldGroups`), not a quiet day, statements in en/he/es, figures permitted; expired decisions marked briefed after the email went |
| `components/business-os/insight/HeldSendCard.tsx` (new), `NeedsYouCard.tsx` | The held card (no "Not now": the item already expires); the host hands held rows to it first; C6-1 on all three refund openings |
| `components/payments/RefundModal.tsx` | C6-1: optional `needsYou` prop spread in the POST body |
| `lib/audit/events.ts`, `eventAudience.ts`, `filterOptions.ts` | `BOS_HELD_SEND_RELEASED`, `_RELEASED_EDITED`, `_REJECTED`, `_EXPIRED` |
| `lib/business-os/translations/{en,he,es}.ts` | `gaps.kind.held_for_approval`, `gaps.lead.say.held_for_approval`, `held.*` (26 keys each) |

**Tests added (unrun)**

| File | Covers |
|---|---|
| `supabase/migrations/__tests__/expire-held-sends.migration.test.ts` | Paste safety, one transaction, no definer text in quotes, revoke after create, SKIP LOCKED, the held re-test, only the update and the reaction, the reaction row (SR-2, D-4), ON CONFLICT against the 20261147 index, no age-out in SQL, rollback, read-only pre-check and checker, the md5 pin equals the file's body |
| `app/api/business-os/held-sends/[id]/__tests__/route.test.ts` | Send / Edit and send / Don't send each one reaction of the right kind for the decision; invoice paid meanwhile; release losing the race; failed send reverts, no reaction; audit and reaction failures never change the answer; 401, 400 (six shapes), 404 for a foreign or non-hold decision |
| `lib/business-os/held/__tests__/releaseRechecksOpen.test.ts` | `isStillOpen` per job and state; each job's own send function as the owner, with the note, the variant, the reminder type; supersede only after a send |
| `lib/business-os/held/__tests__/heldTenantIsolation.test.ts` | Every lifecycle method names `user_id`; release and reject conditional; the expiry RPC takes no user id; the route reads ownership first |
| `lib/business-os/held/__tests__/expiryOnce.test.ts` | Once, one reaction, a second run adds nothing; SKIP LOCKED modelled; release vs expiry resolve to one; batching, budget, failure; cron order; no new cron |
| `lib/business-os/held/__tests__/heldNotSentByAnyWorker.test.ts` | Real gate with a fixture check: one hold row with message and three days, `held_for_approval` on the queue row, a live hold refuses every automatic sender, the resolver's owner answer, owner never held, `owner_only` unchecked, a throwing check defers; each worker and agent path stops before its transport (source) |
| `lib/business-os/held/__tests__/heldSendFunctionsSendNothing.test.ts` | `sendQuoteReminder` with a holding gate: no email, no marker, reported held; the stored message; the owner note on release |
| `lib/business-os/held/__tests__/heldAgentRunSucceeds.test.ts` | Both agent verbs return a held send as data with `held: true` |
| `lib/business-os/held/__tests__/heldInBriefing.test.ts` | `heldGroups`, not a quiet day, statements in en/he/es, figures permitted, marked briefed only after the email went |
| `lib/business-os/held/__tests__/heldItem.test.ts` | `heldItemFrom`, `canRelease` / `canEdit` (section 2.3), the presenter's words, `mostUrgent`, one type per held row |
| `lib/business-os/reactions/__tests__/ageOutReplyWaits.test.ts` | A1-R11 rule (closed, still shown, per thread), the step's scoping and failures, one definition of 14 days, write-once repository |

**Existing tests updated:** `components/business-os/insight/__tests__/everyActionRecordsAReaction.guard.test.ts` (RefundModal forwards the row and every refund opening passes it, C6-1; the held card names its row and posts only to the held route; neither writes a reaction); `lib/business-os/insight/learn/__tests__/oneReaderOfHistory.guard.test.ts` (`recordAgedOut` is a writer; the age-out step is the one new caller); `lib/business-os/jobs/__tests__/failOpenToOwner.test.ts` (stubs the holds read, which now runs inside `loadHandlerFacts`, so no test reaches the network; two new cases); `lib/audit/__tests__/eventAudience.test.ts` (count 252 → 256, Business OS 85 → 89).

**Section 2.3, per template (task 7.3)**

| Sender | Edit in slice 7 |
|---|---|
| S-1, S-2 payment reminder, email | yes (`metadata.ownerNote` → `generateChaseInvoiceEmail`) |
| S-1, S-2 payment reminder, SMS or in-app | hidden (`canEdit`): Send and Don't send remain |
| S-3, S-4 invoice chase | yes; the release is a person's chase, so it names one invoice (the statement template takes no note, and is never what a release sends) |
| S-8, S-9 quote reminder | yes (`generateQuoteReminderEmail`) |
| every other sender | not releasable in Phase A (Don't send only); no check holds them |

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S7-D1 | `expire_held_sends` returns the expired rows (`id, user_id, job_id, entity_type, entity_id, sender`), not `int` | The audit of expiry is required; returning the rows avoids a second read. The count is the row count |
| S7-D2 | The release REBUILDS the message from live records through the job's own send function; the stored `message` is a summary (ids, figures, subject or title, channel, variant), never the HTML | A2-R5 asks the release to re-check and send through the same function, and a figure that changed since the hold must not be sent stale. The stored copy is what the card shows. A held agent statement is released as a person's chase of the one invoice (`askedByAPerson`), as the owner's chase button does |
| S7-D3 | A held payment reminder is released through `PaymentReminderService.sendReminder` (a new row of the held row's type, same channel), not the chase function; `sendReminder` gained `reminderType` and answers `skipped` | A before-due reminder would be refused "not due" by the chase function. `sendReminder` → `dispatchReminderRow` is that sender's own function and re-checks settlement. The release then calls `supersedeAfterOwnerSend` itself, as the other two functions do inside |
| S7-D4 | Release is refused once `expires_at` has passed, even if the cron has not run yet; Don't send is allowed then | D-4: at the deadline silence already meant no. Rejecting sends nothing, so it is harmless |
| S7-D5 | An item whose thing is no longer open closes as `superseded`; the owner's Send still records one `approved` reaction | No better lifecycle value exists in the 20261145 CHECK; her answer was Send, and nothing was sent. A failed send records no reaction (she may press again) |
| S7-D6 | The held route records the reaction even without a `needsYou` field | The route is only ever a Needs-you surface: a held item exists nowhere else (SR-9's concern, shared routes, does not apply). The card always sends it |
| S7-D7 | No "Not now" on a held row | A held row already expires in three days; hiding it would only shorten the owner's time to answer. It would also type as `none:held_for_approval` against an exposure typed `<job>:<sender>` (CR6-1) |
| S7-D8 | A failed live-holds read in `loadHandlerFacts` leaves `claims` empty (logged) instead of making the facts `unknown` | `unknown` defers every automatic send of the business; the claim RPC already refuses a pass or hold that meets a live hold, so no held entity can be sent either way |
| S7-D9 | A1-R11 age-out is keyed on the conversation (thread, else the activity row), `entity_type` `mail_thread` / `crm_activity`; a row is not aged out while a newer row of the same conversation is still inside the window or a `reply_handled` closed it; lookback 3 days | The requirement counts rows; one conversation is one item on the card. The UNIQUE `(user, gap, entity) WHERE sub_reason = 'aged_out'` means a thread that ages out twice months apart records once (rare; stated) |
| S7-D10 | Other gaps that drop rows by age, listed and NOT recorded in slice 7: `enquiry_unanswered` (14 days), `meeting_unmarked` (90 days), `meeting_auto_completed` (7 days), `quote_deadline_unanswered` (moves to `quote_expired`, not a drop) | A1-R11 says "Dev lists them"; SR-5 rules the writer for `client_reply_waiting` only. The same step and the same UNIQUE can take each with its own exported constant. SA to rule which, if any, before Phase B |
| S7-D11 | Expired items are marked briefed after the **email** briefing is sent; the dashboard "My day" card does not mark them | The email is the one definite "named once" event; the card stops showing them a day after expiry whatever happens (OQ-8 cap) |
| S7-D12 | Workplan keys `held.count` and `held.briefing` are not added; the briefing copy lives in the narrator's phrase table (`heldForApproval`, `heldExpired`) like every other briefing line, and the Needs-you group uses `gaps.kind.held_for_approval` with the card's own count | One home per string. Hebrew forms address nobody |
| S7-D13 | Audit entity is the decision's own entity (`payment_invoice`, `payment_plan_installment`, `proposal`), details `decision_id`, `job_id`, `sender`, `reasons` | No new `EntityType` (an owner-visibility registration and possibly an owner-policy migration); the trail reads as "the held reminder on this invoice" |
| S7-D14 | The workplan's "release / reject" repository names are `startRelease` / `revertRelease` / `closeNotOpen` / `reject` | SR-6 needs the revert and the not-open close as their own conditional transitions |

**Flagged, not changed**
- `console.*`: 0 in every product file touched in slice 7.
- Deprecated direct `supabaseServer` reads remain in touched files (`definitions.ts` other gaps, `PaymentReminderService` invoice read, `sendInvoiceChase` consent and instalment reads, `sendQuoteReminder` contact and language reads, `DailyBriefingDispatchService` profile read); none added.
- The module doc (`docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md`) has no held-send section yet; proposed for the release step with the counts it owns.

**Not done in slice 7:** running tests, typecheck, build (QA, main session); ENV-8; owner copy approval for the 26 `held.*` keys and the briefing phrases.

**QA gate fixes (Dev, 2026-12-08).** QA's full gate: 0 network refusals, 4 suites failing (5 tests). Each fixed and re-run (only these 4 files): 4 passed, 98 tests.

| Suite | Cause | Fix |
|---|---|---|
| `bizql/mutate/__tests__/aWorkingGuardIsNotAFailure.test.ts` | The multi-line `held` data object in `invoices.remind` pushed `error: null` past the guard's 120-char window after `chased: false` | Code: `held` spread computed before the return, data back on one line (`MutateExecutor.ts`). Same output shape; guard unchanged |
| `jobs/__tests__/surfacesAgree.test.ts` | The gaps route's invoice resolver call now names the entity (task 7.7, A2-R4: a held invoice reads as the owner's); the test pinned the slice 4 form | Test: regex now pins the new call (still `'invoice_chase'`, the row's claim, the same `handlerFacts`) and also the `entityId` pass. Stricter, not looser |
| `repositories/__tests__/SchedulingBookingRepository.webhook.test.ts` | `contactIdsWithBookings` (C7-2) was appended at the end of `SchedulingBookingRepository`, inside the owner-scoped webhook section, which runs to the class end and forbids `try`, logging and an extra `user_id` (SA C-3) | Code: the method moved above the webhook header, unchanged; guard unchanged |
| `services/__tests__/DailyBriefingDispatchService.staleDate.test.ts` (T-1, T-9) | The post-send `markBriefed` step read `facts.outlook.heldExpired` without a guard; a throw there, after the email went, marked a sent briefing `failed` (so it could be sent again). The test's minimal facts exposed it | Code: the step is optional-chained and wrapped in a try that logs; the briefing's outcome can no longer change after the send (`DailyBriefingDispatchService.ts`). Test unchanged |

---

## 13. Slice 8: A3, the two rule checks switched on

**Goal.** The gate holds unusual money chasers: amount over 2x the owner's normal in the same currency, fewer than 5 paid invoices in that currency, or a client who has never paid.

**Requirement ids.** A3-R2, A3-R4, A3-R5 as amended by OQ-6, A3-R6, A3-R7, A3-R8, A3-R9, D-5, OQ-5, OQ-6.

**Files to modify.** `lib/business-os/jobs/preSendGate.ts` (step 4 for `invoice_chase` and `quote_follow_up` only; store inputs on every decision); `lib/repositories/PaymentRepository.ts` (`PaymentInvoiceRepository.listPaidAmounts(userId, currency, since)` for the last 12 months; `hasPaidBefore(userId, contactId)`: any succeeded payment or paid invoice from the contact; both user-scoped); `lib/business-os/translations/{en,he,es}.ts`.

**New files.** `lib/business-os/jobs/sendChecks.ts` (pure: median, sample size, trip rules; no LLM, no plugin rule); tests `sendChecks.test.ts`, `perSenderHolds.test.ts` (one block per sender from the requirement), `currencyNeverMixed.test.ts`, `bothReasons.test.ts`, `inputsStored.test.ts`.

**Rules.** Check 1 compares the message amount (invoice balance or quote total) with the median of paid invoices in **the same currency** over 12 months; trips above 2x; under 5 paid in that currency → hold with `not_enough_history`. Check 2 trips when `hasPaidBefore` is false. Lead jobs run neither check (OQ-5). Both reasons on one hold when both trip. Inputs stored on pass, hold and refuse: amount, currency, median, sample size, paid-before, job owner, sender.

**Migration.** None. **Env change.** None.

**Tests.** The shared fixture (median ₪500 ILS, ₪1,200 invoice and quote, a never-paid client) per sender; currency isolation (USD history, EUR reminder); both reasons; inputs stored. Bypass guard re-run.

**Translations**

| Key | en | he | es |
|---|---|---|---|
| `held.reason.amount_over_normal` | This is more than twice what you usually charge. | הסכום גבוה מפי שניים מהרגיל. | Es más del doble de lo que sueles cobrar. |
| `held.reason.never_paid` | This client hasn't paid you before. | עדיין לא התקבל תשלום מאיש הקשר הזה. | Este cliente todavía no te ha pagado nunca. |
| `held.reason.not_enough_history` | Not enough history yet to know what's usual. | אין עדיין מספיק היסטוריה כדי לדעת מה רגיל. | Aún no hay suficiente historial para saber qué es lo habitual. |

**Acceptance (QA).**
- [ ] `PaymentReminderService` before-due: ₪1,200 held with `amount_over_normal`; ₪900 to a client who has paid before is sent.
- [ ] `PaymentReminderService` overdue milestones: same results.
- [ ] `chase_overdue_invoices` agent: ₪1,200 held; run reports success with one held item.
- [ ] Advisor `chase_invoice` (function-level, see W-Q11): ₪1,200 held; never-paid client held with `never_paid`.
- [ ] `chase_quotes` `quote_chase` and `quote_last_call`: ₪1,200 quote reminder held.
- [ ] `follow_up_stalled_deals` agent: ₪1,200 held; run reports success.
- [ ] `reply_to_enquiries`: never held by either check (OQ-5), with a test.
- [ ] Fewer than 5 paid invoices in the currency → held with `not_enough_history`.
- [ ] USD-only history: an EUR reminder does not use the USD median.
- [ ] Both checks trip → one held item with both reasons.
- [ ] Gate inputs stored for passes, holds and refusals.
- [ ] Bypass guard green.

### Slice 8 implementation notes

**Dev, 2026-12-08.** Main workspace, branch `fix/learning-loop-slice-8` (from the slice 7 head). Not committed. Per the owner rule, no `tsc`, build or Jest was run: every test below is written and **unrun**. Migration 20261150 written, **not applied**.

**What slice 8 does, in one paragraph.** The two A3 checks fill slice 7's `HOLD_CHECKS` slot, for the two money jobs only (`invoice_chase`, `quote_follow_up`; OQ-5: the lead jobs run neither). They run inside the one gate, at step 4, for every automatic sender of those jobs (the before-due and overdue reminders, the collection agent, the quote chaser incl. last call, the stalled-deals agent); the advisor's invoice chase is refused at step 2 as before (W-Q11) and never reaches them; owner presses are recorded at step 1 and never checked (A3-R3). Check 1 compares the message amount (an invoice's balance, a quote's total) with the median of this business's paid invoices of the last 12 months **in the same currency only**; above 2x holds `amount_over_normal`; under 5 paid invoices in that currency holds `not_enough_history` (OQ-6). Check 2 holds `never_paid` when the client has no succeeded payment and no paid invoice. Both always run, so both reasons land on one hold. A check that cannot read its facts holds `check_unreadable` (never sends); one that throws defers, as in slice 7. What the gate saw (amount, currency, median, sample size, paid-before, the job's owner) rides on the decision row (A3-R8). The held card says why in short words, with the usual amount beside "more than twice". C7-1 lands first: migration 20261150 makes a rejected or expired hold claim the entity for the job's interval from its answer, so an owner who said Don't send is not asked again the next run. Nothing new is sent; every change holds or refuses.

**Rulings applied:** C7-1 (as SA leaned: one dedupe, in the claim RPC, new migration), W-Q11 (advisor chase refused, never held; its acceptance line replaced by the refusal test), W-Q13 (paid invoices, 12 months, same currency; a quote compared with the same median; an invoice by its outstanding balance, which is its `amount`: `payment_invoices` has no partial-payment column and an unpaid invoice is owed whole), OQ-5, OQ-6, A3-R1 to A3-R9 (A3-R4's "invoiced or approved" superseded by W-Q13), SR-12 (the checks read with the gate's `userId` and the send function's user-scoped `contactId`, never a payload id), D-4 (silence never means yes: unreadable holds, a throw defers).

**C7-1: decision and timing**

| # | File | Timing |
|---|---|---|
| 20261150 | `supabase/migrations/20261150_claim_declined_holds.sql`; rollback `supabase/SQL Scripts/20261150_claim_declined_holds_rollback.sql` (restores the 20261145 body character for character, re-locks); pre-check `scripts/precheck-claim-declined-holds.sql` (6 rows, row 2 pins the 20261145 body md5 `a9b2acdf150bc03d75c8f0d74ac1fb38`, so a surprise production body refuses); checker `scripts/check-claim-declined-holds-migration.sql` (8 rows; rows 5 and 8 FAIL before the apply, row 8 pins the new body md5 `d598fdd1e1c7d19407ce36d4a08df457`, carriage returns stripped) | Case 1: same signature and return shape; it refuses only a repeat of a declined hold, and nothing is declined before slice 8 holds anything. **Before merge**, after SA code review and the user's diff approval (ENV-9). Without it slice 8 still sends nothing it should not; an owner who said Don't send is asked again once the job's interval has passed since the hold. No new table or FK: no cleanup regeneration. The 20261145 checker stays valid (it tests positions in the body that are kept) |

The one clause: a pass or hold also conflicts with `decision = 'hold' AND hold_status IN ('rejected', 'expired') AND (p_min_interval IS NULL OR coalesce(resolved_at, created_at) > now() - p_min_interval)`. Measured from the **answer**, not the hold: an expiry comes three days after the hold, which is past the invoice job's 40 h, so counting from the hold would re-hold an expired item on the very next run. Released, released-edited and superseded holds are not counted (each ends in an owner row, or in the thing no longer being open). The text test proves the new body is the 20261145 body plus exactly that clause.

**Files changed**

| File | Change |
|---|---|
| `supabase/migrations/20261150_*`, rollback, `scripts/precheck-claim-declined-holds.sql`, `scripts/check-claim-declined-holds-migration.sql`, `.gitattributes` | C7-1, above; LF pinned per file (line 2 of `.gitattributes` untouched) |
| `lib/business-os/jobs/sendChecks.ts` (new, pure, client-safe) | Constants (2x, 5, 12 months), `median`, `normalCurrency`, `amountsInCurrency`, `historySince`, `evaluateMoneyChecks` |
| `lib/business-os/jobs/sendCheckFacts.ts` (new, server) | `loadMoneyCheckFacts`: the two reads in parallel; a failed read is `'unreadable'` (logged with `err`), never thrown |
| `lib/business-os/jobs/holdChecks.ts` | `moneyCheck`; `HOLD_CHECKS` = `invoice_chase`, `quote_follow_up`; `runHoldChecks` (reasons and inputs); `HoldCheck` may return reasons or `{ reasons, inputs }` (slice 7 fixtures unchanged); `holdReasonsFor` kept |
| `lib/business-os/jobs/preSendGate.ts` | `runHoldChecks`; the check's inputs on the claim (pass, hold, duplicate refusal); ownership refusals say `checks: 'not_reached'`; header comments |
| `lib/repositories/PaymentRepository.ts` | `PaymentInvoiceRepository.listPaidAmounts(userId, currency, since)` (one currency, newest first, 1,000 cap) and `hasPaidBefore(userId, contactId)` (paid invoice or succeeded payment, one row each; a found payment stands if the other read failed; otherwise an error is an error). Both above the webhook section |
| `lib/repositories/ClientSendDecisionRepository.ts` | `claim` doc names the 20261150 rule (comment only) |
| `lib/business-os/jobs/testing/decisionStoreFake.ts` | Follows 20261150 (`resolvedAt`, `resolveHold`) |
| `lib/business-os/jobs/testing/noHoldChecks.ts` (new) | Empty registry for gate suites not about checks (G8) |
| `lib/business-os/jobs/testing/moneyCheckFixture.ts` (new) | Section 13 fixture: ILS median 500, paid and never-paid clients, all money senders on |
| `lib/business-os/gaps/types.ts`, `lib/business-os/held/heldItem.ts` | `HeldItemFacts.usual` (the decision's `inputs.median`, only beside `amount_over_normal`) |
| `lib/business-os/gaps/needsYouPresenter.ts` | Reason lines: the usual amount in the row's currency, the history threshold from `MIN_PAID_INVOICES` |
| `lib/business-os/translations/{en,he,es}.ts` | `held.reason.amount_over_normal`, `_usual`, `never_paid`, `not_enough_history`, `check_unreadable` |

**Tests added (unrun)**

| File | Covers |
|---|---|
| `lib/business-os/jobs/__tests__/sendChecks.test.ts` | Constants; median; check 1 both ways (incl. exactly 2x); thin history (4 holds, 5 enough, none holds); currency isolation and normalisation; check 2 both ways and no-client; both reasons; every unreadable fact holds; copy exists en/he/es with no em dash; no import, no plugin, no model |
| `lib/business-os/jobs/__tests__/perSenderHolds.test.ts` | One block per sender with its own send function's arguments: reminders before due and overdue (₪1,200 held, ₪900 sent, never-paid held), collection agent, advisor refused before any check (W-Q11), quote chase and last call, stalled-deals agent, `reply_to_enquiries` never checked (OQ-5), owner never held and never checked; source block: the three money send functions pass amount, currency and contact to the gate |
| `lib/business-os/jobs/__tests__/currencyNeverMixed.test.ts` | USD history and a EUR reminder: not the USD median (held, median null, sample 0), the read asked for EUR only, a leaking read still filtered; USD reminder uses the USD median; a mixed history neither lifts nor lowers; no exchange rate read on the path |
| `lib/business-os/jobs/__tests__/bothReasons.test.ts` | One hold row with both reasons, message and three days; no second held item on the next run; quote too; one reason when one trips; unreadable history, paid-before or currency holds; a throwing read defers with no row |
| `lib/business-os/jobs/__tests__/inputsStored.test.ts` | Full inputs on pass, hold and a duplicate refusal; ownership refusal carries amount, currency, the job's owner, the sender, `checks: 'not_reached'`; owner row unchecked; a lead job records no money inputs |
| `lib/business-os/jobs/__tests__/rejectedHoldNotReHeld.test.ts` | C7-1: rejected and expired holds refuse the next run inside the interval, counted from the answer; after the interval it may ask again; quote chaser and agent inside the week; the owner never stopped; superseded not counted; the SQL says the same |
| `lib/repositories/__tests__/PaymentInvoiceRepository.sendChecks.test.ts` | Both reads: `user_id`, contact, one currency, statuses, 12-month `since`, order, `limit` at most 1,000 (and 1 for paid-before); errors are errors; a found payment stands; both methods above the webhook header |
| `lib/business-os/held/__tests__/heldReasonCopy.test.ts` | `usual` only beside its reason; the card's lines (usual amount, threshold, two reasons); no em dash; keys in en/he/es; Hebrew addresses nobody |
| `supabase/migrations/__tests__/claim-declined-holds.migration.test.ts` | Paste safety, one transaction each, no definer text in quotes, the body is 20261145's plus exactly one clause, lockdown repeated after the replace, no table/index/policy change, post-condition, rollback restores 20261145 character for character, pre-check and checker read-only with their row counts and both md5 pins |

**Existing tests updated:** `lib/business-os/jobs/__tests__/preSendGate.test.ts` (registry stubbed empty with `testing/noHoldChecks`: it proves ownership and the claim, and its money-job fixtures carry no amount or client, so the real checks would hold them and read through repositories); `lib/business-os/held/__tests__/heldNotSentByAnyWorker.test.ts` (the "slice 7 registers no check" pin becomes "slice 8 registers the money check on exactly the two money jobs"; the money facts are stubbed though every test there registers its own fixture check). G8 traced: the only suites that drive the real gate past step 2 for a money job are those two plus the new ones, and all stub the fact reads; every other suite that reaches a money send function mocks the gate (`passingGate`) or mocks `supabaseServer`.

**Deviations and decisions for SA code review**

| # | What | Why |
|---|---|---|
| S8-D1 | A check that cannot read its facts **holds** with its own reason `check_unreadable` (new copy), rather than throwing to the gate's defer | The coordinator's non-negotiable: a check that cannot read its facts holds, fails toward the owner, never sends. A defer would retry silently forever on a persistent read fault; a hold shows the owner. A check that **throws** (a fault, not a failed read) still defers, as slice 7 built. Missing amount or currency, and a message with no client, are the same case (`check_unreadable`, resp. `never_paid` for no client: nobody is known to have paid) |
| S8-D2 | Ownership refusals (`owned_by:*`) and `resolver_unreadable` refusals carry amount, currency, the job's owner and the sender, plus `checks: 'not_reached'`, but not median / sample size / paid-before | Running two reads for every refused send (the largest share of rows, SA note on retention) to record facts about a send that was never this sender's to make. Duplicate refusals, passes and holds carry the full set. SA to confirm this reading of A3-R8, or the gate can run the checks before step 2 for money jobs |
| S8-D3 | The not-enough-history copy names the threshold (`{count}`, from `MIN_PAID_INVOICES`), and a second key `held.reason.amount_over_normal_usual` shows the usual amount in the row's currency | The owner asked for short, concrete reasons (amount vs normal). The workplan's three proposed strings are kept as the figure-less fallbacks (the `amount_over_normal` en/he wording shortened slightly). Owner approves copy |
| S8-D4 | `hasPaidBefore` counts a payment transaction with status `succeeded` and an invoice `paid` or `partially_refunded`; a fully refunded payment does not count | "Completed payment" (A3-R6). Fewer clients count as paying, so more is held, never less. `refunded` could be added if the owner prefers |
| S8-D5 | Per-sender acceptance is proven at the gate with each send function's own arguments, plus a source assertion that each function passes amount, currency and contact, rather than by driving `dispatchReminderRow` / `sendInvoiceChase` / `sendQuoteReminder` end to end | Those functions' end-to-end suites mock the gate; driving them with the real gate needs a full Supabase double per function. The held-send path through each function was proven in slice 7 (`heldSendFunctionsSendNothing`, `heldAgentRunSucceeds`), so the only new thing is what the gate decides for their inputs |
| S8-D6 | Currency codes compare upper-cased (`ils` = `ILS`); the history read asks for the spellings of the one currency | A stored lower-case code must not look like "no history". Still one currency, never another |
| S8-D7 | The C7-1 window counts from `resolved_at` (the owner's answer, or the expiry), `created_at` if missing | See the C7-1 paragraph: counting from the hold re-holds every expired invoice on the next run |

**Flagged, not changed**
- `console.*`: 0 in every product file touched in slice 8.
- Deprecated direct `supabaseServer` reads in the send functions are unchanged; none added (every new read is a repository method).
- The module doc (`docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md`) still has no held-send section (carried from slice 7); proposed for the release step.
- Early in the pilot most automatic money chasers will be held (OQ-6 plus check 2, risk R-6): every business with under 5 paid invoices in a currency, and every first-time payer. Owner-decided.

**After SA review (Dev, 2026-12-08): CR8-1, CR8-2, copy, and the owner's history decision.**

| Item | Change |
|---|---|
| CR8-1 | Every amount a statement names is checked in its own currency, any one trips the hold, nothing summed (see the CR8-1 row in the SA review). `lib/services/InsightActionDispatchService.ts` passes `amounts`; `preSendGate.ts`, `holdChecks.ts`, `sendChecks.ts`, `sendCheckFacts.ts` carry them. New input `invoices_named` |
| CR8-2 | No client on the message holds `check_unreadable`, not `never_paid` |
| Copy (SA) | `held.reason.amount_over_normal_usual`: en "More than twice your usual amount of {usual}.", es "Más del doble de tu importe habitual de {usual}.", he "יותר מפי שניים מהסכום הרגיל שלך ({usual} בדרך כלל)." (coordinator's wording). No "last 12 months" in the copy |
| **Owner decision, 2026-12-08 (OQ-6 history)** | The amount check's history, both the "at least 5" threshold and the median, counts **paid invoices AND succeeded booking or checkout payments**, same currency, last 12 months. New `PaymentTransactionRepository.listSucceededAmounts(userId, currency, since)` (the class's existing "paid" predicate `status = 'succeeded'`, as `findSettledForBooking` and `hasPaidBefore`; `user_id`; one currency; `created_at` window, as the revenue readers; newest 1,000; above the class's webhook section). `listPaidAmounts` now also returns the invoice `id`. Pure `combinePaidHistory`: a payment whose `invoice_id` is an invoice already in the list is counted once; a payment of an invoice not in the list (paid outside the window, or not marked paid) is that sale's only record and counts. One unreadable currency makes the history unreadable (holds). `not_enough_history` copy: en "Not enough history yet: fewer than {count} paid invoices or payments in this currency.", es "…menos de {count} facturas pagadas o pagos en esta moneda.", he "אין עדיין מספיק היסטוריה: פחות מ-{count} תשלומים במטבע הזה." Recorded in the requirement's OQ-6. Tests: `sendChecks.test.ts` (six booking payments and no invoices is enough; a linked payment counted once), `sendCheckFacts.test.ts` (the same through the real loader and check, with the reads stubbed), `PaymentInvoiceRepository.sendChecks.test.ts` (`listSucceededAmounts` scope, status, currency, window, cap, error, placement) |

S8-D8 (new, for the record): each read takes the newest 1,000 rows of its table in one currency rather than paging. A median over the latest 1,000 invoices and 1,000 payments is the usual amount; paging every row on every checked send would cost more than it tells. A payment linked to an invoice outside the newest 1,000 counted invoices could be counted beside it only for a business with over 1,000 paid invoices in a year in one currency.

**Files changed after the SA review:** `lib/business-os/jobs/sendChecks.ts`, `lib/business-os/jobs/sendCheckFacts.ts`, `lib/business-os/jobs/holdChecks.ts`, `lib/business-os/jobs/preSendGate.ts`, `lib/services/InsightActionDispatchService.ts`, `lib/repositories/PaymentRepository.ts`, `lib/business-os/gaps/needsYouPresenter.ts` (fallback copy), `lib/business-os/translations/{en,he,es}.ts`, `lib/business-os/jobs/testing/moneyCheckFixture.ts`; tests `lib/business-os/jobs/__tests__/sendChecks.test.ts`, `perSenderHolds.test.ts`, `currencyNeverMixed.test.ts`, `sendCheckFacts.test.ts` (new), `lib/repositories/__tests__/PaymentInvoiceRepository.sendChecks.test.ts`, `lib/business-os/held/__tests__/heldReasonCopy.test.ts`; `docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md` (OQ-6, Change History).

**Not done in slice 8:** running tests, typecheck, build (QA, main session); the bypass guard re-run (8.6); ENV-9; owner copy approval for the five `held.reason.*` keys.

---

## 14. Post-deploy and env steps (consolidated)

Every step follows `env-change-protocol` (tier, placement against merge and deploy, probe that can fail, record).

| # | Slice | Step | Tier | When |
|---|---|---|---|---|
| ENV-1 | 2 | Apply 20261144 (pre-check, checker fails first, user pastes, checker, advisors) | production, user-executes the paste | before merge, after SA code review and diff approval |
| ENV-2 | 3 | Confirm `INSIGHT_HYPOTHESES_ENABLED` absent in Vercel production | read | before merge |
| ENV-3 | 3 | Hypotheses pause probe: no new `insight_hypotheses` row after the next Sunday 04:30 UTC run | read | after deploy, after the first Sunday |
| ENV-4 | 3 | `scripts/refresh-installed-agent-plans.ts` dry run, then `--apply`, for the Gmail and Outlook receptionists; probe `pilot_steps` before (non-zero mismatches) and after (zero) | production write, user-executes | **after deploy is Ready** |
| ENV-5 | 5a | Apply 20261145; then 20261146 | production | 20261145 before merge; 20261146 right after the deploy is Ready, same sitting |
| ENV-6 | 5a / 5b | If task 5.12 finds a shipped plan reading a changed send output: rerun ENV-4 for the affected agents | production write | after that slice's deploy is Ready |
| ENV-7 | 6 | Apply 20261147; then 20261148 | production | 20261147 before merge; 20261148 right after the deploy is Ready, same sitting |
| ENV-8 | 7 | Apply 20261149 | production | before merge |
| ENV-9 | 8 | Apply 20261150 (pre-check all `ok`, checker rows 5 and 8 FAIL first, user pastes, checker all 8 `ok`, row 8 = `d598fdd1e1c7d19407ce36d4a08df457`; the 20261145 checker still all `ok`) | production | before merge, after SA code review and the user's diff approval |

Verification for every slice happens on the designated test account or fixtures; never on the chat eval account. Testing happens on Vercel: no new `NEXT_PUBLIC_` flag is introduced.

---

## 15. Questions for SA before code

Each has Dev's default. Items marked **(contradiction)** are places where the requirement disagrees with itself.

| # | Question | Dev default |
|---|---|---|
| W-Q1 **(contradiction)** | F-4 says the two switches are "not in Phase A unless the owner asks"; OQ-15 (owner) puts them in Phase A. The SA slice table has no slot or migration for them | Put them in slice 2 (honesty: the card shows every automatic sender) with migration 20261144. Needs SA confirmation of the slice and the migration |
| W-Q2 | `OperationalAutomation.gapId` is required. Abandoned-checkout recovery has no gap (its signal is a detector) | Make `gapId` optional only for the two new entries via a discriminated type, or give abandoned recovery no card count. SA picks |
| W-Q3 | OQ-11 asks for one `jobId` per `TRIGGERABLE_PROCESSES` entry, but `send_followup_nudge` serves four jobs depending on the detector | `jobId` on each process, plus `jobByDetector` on `send_followup_nudge` only; the J-R9 guard requires a job for every `DETECTOR_TO_PROCESS` key routed to it |
| W-Q4 | Minimum intervals for rebook, win-back and intake have no existing constant (rebook / win-back's "last week" exists only inside the find JSON) | 7 days for rebook and win-back, 24 h for intake, declared once in `JOB_KEYS` with a comment; the finds keep their own lines until a later slice |
| W-Q5 | A pass row is the claim, inserted before the send. If the send fails (provider error), the claim would block a retry inside the interval | The caller marks the decision `send_failed` (added to `hold_status` values) and the claim ignores such rows |
| W-Q6 | R-1 lists the columns to relax but not `action`, which is NOT NULL with a CHECK that has no Needs-you value | Relax `action` too, add CHECK `action is not null or reaction is not null`; the `action` CHECK itself is unchanged |
| W-Q7 | A website lead who later emails in: the email path would alert again unless the website path also writes the `lead_alert_sent` claim | Website path writes the claim too (one line, same repository method) |
| W-Q8 **(behaviour)** | F-2 moves the agent window to "after the chaser's last milestone". With default `[3, 7, 14]` the agent starts after day 14, not day 8 (fewer sends). With a single milestone `[3]` it would start after day 3, **earlier** than today, which breaks the Overview promise ("nothing sends that is not sent today"). With the chaser off, the window has no chaser to follow | Agent window starts after the later of the chaser's last milestone and today's day-7 line, until the owner decides otherwise; with the chaser off, the agent window starts at the same point. SA or owner rules |
| W-Q9 **(contradiction)** | F-3 replaces the `booking_link_chase` ever-claim with the gate's interval claim. That re-allows rebook and win-back sends to contacts chased once as leads, which are not sent today (Overview promise) | Add the interval claim and **keep** the ever-claim in Phase A; removing it is an owner decision after the pilot |
| W-Q10 | Section 12 needs a "shown" denominator for Needs-you rows; nothing records it, and R-1 does not plan it | One `viewed` row per (user, gap, entity) per business-local day, partial UNIQUE in M-2. Not built without a ruling |
| W-Q11 **(contradiction)** | A0-R22 (slice 2) and J-R6 (slice 4) remove the advisor's per-invoice chase action, yet A3-R2 and its acceptance test the advisor `chase_invoice` path | The `chase_invoice` dispatch stays and is gated (queued rows and the shared `sendInvoiceChase` remain); its acceptance runs at function level, not from the card |
| W-Q12 | F-3 and F-5 say "slice 4", but slice 4 is "no send path changes" and the slice table puts both in slice 5 | Follow the slice table: both in slice 5 |
| W-Q13 | A3-R4 says "invoiced or had approved"; the slice 8 ruling says "paid invoices, last 12 months" | Follow the ruling (paid invoices, 12 months), and compare quotes against the same median |
| W-Q14 | The generated cleanup migration 20261146 pins a version stamp the app checks; applying it before the deploy breaks the Danger Zone check until the deploy lands, applying after leaves a window the other way | DO decides the window per the generator header; Dev ships the generated file and its checker |

---

## 16. Task checklist

### Slice 1
- ✅ 1.1 Re-check line numbers in `attention.ts`, `InsightPrioritizer.ts` (:454-500, ~:508), `InsightRepository.ts` (~:2490-2516), `DetectorEngine.ts` (:559)
- ✅ 1.2 Create `OwnerReactionRepository` (`listSince`, `logInsightAction`; no `listActiveHides`, SR-3) + unit tests; export from index
- ✅ 1.3 `learnAttention` through the repository, 90-day window, `error` log, one snooze rule, verdicts (through a sibling of `lastVerdicts`, see notes D-1)
- ✅ 1.4 Prioritizer: remove the two loaders, take `learned`, R-6 outcomes
- ✅ 1.5 Detect cron passes `state?.learned`; `verify-insights.ts` optional `buildLearned`
- ✅ 1.6 `logHistory` delegates and returns the result; **still awaited** by `updateStatus`, its failure never changes the response (SR-4 supersedes this line's original "not awaited")
- ✅ 1.7 Remove `runForAllUsers`
- ✅ 1.8 Guard, before/after fixture diff, verdict tests
- ✅ 1.9 Re-count `console.*` in touched files (0 in product code; `scripts/verify-insights.ts` has 44, flagged in notes)

### Slice 2
- ✅ 2.1 SA rules W-Q1 and W-Q2 (ruled in the SA Workplan Review; applied: slice 2, 20261144, `gapId: GapId | null`)
- ✅ 2.2 Migration 20261144 + rollback + pre-check (with the SR-7 count) + checker; migration text test (SR-14)
- ✅ 2.3 Advisor card: no automate at the paused rung, honest refusal, "Not now", no per-invoice chase on the four cash detectors
- ✅ 2.4 Insights route: refuse before write (409), snooze Zod bounds; integration tests (plus the second writer, `automations/route.ts`, see S2-D3)
- ✅ 2.5 F-1 in `definitions.ts` and `needsYouPresenter.ts`; stale comments in `automations.ts`
- ✅ 2.6 `chase_invoices` full-schedule hint (the hint already describes the arc; the owner's late-reminder days now ride beside it, see S2-D5)
- ✅ 2.7 Two new switch entries, `YourStaffCard.tsx`, senders respect them (SR-7, SR-8)
- ✅ 2.8 A0-R24 assessment written into the workplan (no briefing change needed; pinned by a test, see notes)
- ✅ 2.9 `NeedsYouCard.tsx` header comment (A0-R20)
- ✅ 2.10 Read-only count of refused `insight_automations` rows: run by the main session 2026-12-08 in production, 0 rows total, 0 active, 0 insights closed by a rule. Nothing to do.
- ✅ 2.11 Translations en/he/es
- ✅ 2.12 Docs: module doc, heart plan, remaining work, each with Change History
- ⬜ 2.13 ENV-1 after SA code review and the user's diff approval
- ✅ 2.14 Re-count `console.*` in touched files (0 in every product file touched)

### Slice 3
- ✅ 3.1 Verify `create_contacts` on an existing address; claim shape on `crm_activities`; SA rules W-Q7 (finding S3-1: it always inserts; W-Q7 fallback applied)
- ✅ 3.2 `isInsightHypothesesEnabled()` + cron early return + docs/feature_flags.md + test
- ✅ 3.3 Alert-only path in `LeadAlertService` + tests (no LLM, no enqueue)
- ✅ 3.4 Catalog verb + `MutateExecutor` handler (ownership pre-check, claim, alert) + tests (logic in `alertOwnerOfEmailEnquiry.ts`, S3-3)
- ✅ 3.5 Regenerate the plugin JSON (generator run; S3-4). ⬜ Drift, honesty and `npm run test:bos-entitlements` not run (owner rule: no Jest); QA runs them, plus the step3 snapshot update (S3-5)
- ✅ 3.6 New step in both receptionist plans; guard test
- ✅ 3.7 `scripts/refresh-installed-agent-plans.ts` (dry run default) over `planRefresh.ts`; no `install.ts` export (slice 2 owns that file, S3-2)
- ✅ 3.8 Translations en/he/es (email template, catalog label, timeline sentence; no `lib/business-os/translations` keys needed, S3-6)
- ⬜ 3.9 ENV-2 before merge; ENV-3 and ENV-4 after deploy (see [Slice 3 implementation notes](#slice-3-implementation-notes))

### Slice 4
- ✅ 4.1 `lib/business-os/jobs/` (`jobs.ts`, `senderOrder.ts`, `whoHandles.ts`, `loadHandlerFacts.ts`, `index.ts` pure only)
- ✅ 4.2 SA rules W-Q3 and W-Q4 (ruled in the SA Workplan Review; applied: `jobByDetector` with the both-ways guard, `JOB_KEYS` intervals with sources)
- ✅ 4.3 `jobId` on automations, agents, processes, and the one Needs-you action map (`gaps/actions.ts`, SR-13; see S4-D1, S4-D2)
- ✅ 4.4 Fold `coversProcess` into `jobId`; removed (its two readers were in the advisor card; `coveredDetectors.ts` never read it, S4-D6)
- ✅ 4.5 Needs-you (gaps route), advisor (via `handlers`), briefing (via `findGaps`) read the resolver; `buildBusinessState` loads facts once (S2-D9, S2-D10 covered)
- ✅ 4.6 J-R6 on the advisor card (`runWouldSendWhatIsOwned`, `ownedByLine`)
- ✅ 4.7 Complete the §2.1 sender list from every `emailTransport` / `BookingEmailService` importer (table in the slice 4 notes; new owner senders N-1 to N-6 for SA)
- ✅ 4.8 J-R9 guard (six failing fixtures), agreement test, fail-open test, repository test, J-R6 card guard. ⬜ Not run (owner rule: no Jest); QA runs them
- ✅ 4.9 Translations en/he/es (S4-D7, owner approves)

### Slice 5
Split by SA SR-1. **5a** (money and quote senders, S-1 to S-12, N-1, the store, the claim, the gate, C4-1 to C4-5, 5a-X) is below; **5b** (S-13 to S-33, N-2 to N-6, F-3, F-5, OQ-2) keeps the remaining items.

**5a**
- ✅ 5.1 SA rulings W-Q5 (`send_failed_at`), W-Q8 (agent window), W-Q9 (ever-claim kept; nothing in 5a touches it), W-Q14 (20261146 timing) applied
- ✅ 5.2 Migration 20261145 + rollback + pre-check + checker + text test
- ✅ 5.3 Cleanup generator run → 20261146 + rollback (generated) + pre-check + checker; drift test moved on
- ✅ 5.4 Purge descriptor (`reset`, export excluded), `businessOwnedTables`, the 20260916 array, the inbound FK review
- ✅ 5.5 `ClientSendDecisionRepository` + tests
- ✅ 5.6 `preSendGate` + tests (order, claim, owner, unreadable defer, `owner_only`, `never_automatic`)
- ✅ 5.7 (5a part) Gate with a required `sender` in S-1 to S-12 and N-1: `dispatchReminderRow`, `sendInvoiceChase`, `sendInvoice`, `sendQuoteReminder`, `sendProposal`
- ✅ 5.8 (5a part) Owner routes record `owner` and supersede after success; `LeadResponseRepository.supersedePending`, `PaymentReminderRepository.supersedePending`; the `recordManualSend` order fix on the intake press
- ✅ 5.10 (5a part) F-2: `tailBoundary` on `AGENT_TAIL_STARTS_AFTER_DAYS` (C4-5); `CHASE_COOLDOWN_DAYS` kept as the per-contact floor
- ✅ 5.11 (5a part) Gate refusals return data, never an error; admin `skipped` label already present (shared status table). ⬜ The run summary "{count} skipped" copy moves to 5b (S5a-D10)
- ✅ 5.12 Shipped plans read no field of a 5a send verb's output (`remind_invoices`, `remind_proposals`, `invite_contacts`): no plan change, no ENV-6
- ✅ 5.13 Bypass guard (with the temporary 5b allow-list) and store guard, each with failing fixtures
- ✅ 5.14 (5a part) Cross-sender invoice and quote cases, W-Q11 refusal, tenant tests, deferral tests
- ✅ 5.15 Translations en/he/es (only 5a-X needed a string)
- ✅ C4-1 team card, C4-2 detect cron, C4-3 one "is the chaser on", C4-4 `CATALOG_SIDE_EFFECT_SENDS` + guard, C4-5 owner routes read the action map
- ✅ 5a-X email enquiries on Needs-you, owner-only (OQ-14)
- ✅ 5.16 ENV-5 (apply 20261145 before merge; 20261146 right after the deploy is Ready) Recorded 2026-12-09 (Phase B B-4): applied and verified during Phase A, per the coordinator; a read-only catalog check of production that day found the live 8-argument `operator_test_account_cleanup` holding the 20261148 stamp `b539a94df6677165`. Pins moved to `APPLIED` in `scripts/__tests__/testAccountCleanupSql.test.ts`.
- ⬜ Tests run (QA; owner rule: Dev runs no Jest, tsc or build)

**5b**
- ✅ 5.7 Gate in S-13 to S-33, N-2 to N-6, N-7 verbs; both temporary bypass-guard lists are EMPTY and a test holds them empty (`GATED_VIA` added for files that send only through a gated shared function)
- ✅ 5.9 `followupNudge` and `bookingReminder` through the gate (OQ-2, J-R7); the 30-day `lead_responses` quiet period is KEPT as a floor beside the gate (S5b-D3, for SA)
- ✅ 5.10 F-3 interval claim (the gate inside `sendBookingLink`) and `alreadySent` honesty (verb and lead queue report skipped); ever-claim kept (W-Q9); F-5 (claim row before the day-before reminder's send)
- ✅ 5.11 Team card "{count} skipped: someone else handles it" (en/he/es) from the decision store; `teamWeek` leaves skipped sends out of "done for you"
- ✅ 5.14 Cross-sender lead, quiet clients, abandoned, booking reminder, intake (`crossSender5b.test.ts`); tenant (`gateTenantIsolation5b.test.ts`); owner press and deferral (`ownerPressAndDeferral5b.test.ts`)
- ✅ S-43 `resendProposal` through the gate as `owner`, `quote_first_send`; removed from `GATED_IN_5B_FUNCTIONS`
- ✅ D15 `sendProposal`'s gate refusal has its own outcome (`skipped`), never `alreadySent`
- ✅ D16 `sendBookingLink.sender` required (and `jobId`)
- ✅ Module doc "who handles a client job" section (two meanings of unknown, D1's reading of J-R2, S4-D6, W-Q9); requirement J-R2 annotated
- ⬜ Tests run (QA; owner rule: Dev runs no Jest, tsc or build)

### Slice 6
- ✅ 6.1 A1-R5 inventory confirmed against the card (every `fetch(`, `endpointFor`, the handlers, `MailReplyBox`, `ExtendQuoteDialog`); the stage-complete route is `payment-stages/[id]/complete`, reached only from the drawer, so it records nothing (S6-D4)
- ✅ 6.2 W-Q6 and W-Q10 applied as ruled (W-Q10's exposure UNIQUE is a plain index, S6-D1)
- ✅ 6.3 Migration 20261147 + rollback (refuses once reaction rows exist) + pre-check + checker + text test; generator run → 20261148 (required) + its pre-check and checker; purge notes, baseline review note and the cleanup test moved on
- ✅ 6.4 `OwnerReactionRepository.recordReaction`, `recordExposures`, `listActiveHides` (paged) + tests
- ✅ 6.5 Reaction write in every inventory route through one helper (`recordNeedsYouReaction`), awaited after success, never failing the action, only for a Needs-you press (SR-9), creating sender carried
- ✅ 6.6 `gaps/hide` route + integration test; `listActiveHides` filter in the gaps GET (fails open); next business-local day from `user_preferences.timezone`, 24 h when NULL; W-Q10 exposures written by the gaps GET
- ✅ 6.7 `learnAttention.byType` (counts, exposures, recent reactions, both runs); prioritizer maps D-1 reactions onto the existing rates, advisor only; the 3-reaction floor applies to the new-vocabulary reactions and not to the legacy disposition term (S6-D2, D-3 as ruled)
- ✅ 6.8 Reaction-mapping guard with failing fixtures; shared-path unit test over every inventory action; route integration tests for `gaps/hide` and `.../complete` (S6-D5)
- ✅ 6.9 Translations en/he/es (`needsYou.notNow`, `needsYou.hiddenUntilTomorrow`)
- ✅ 6.10 ENV-7 (apply 20261147 before merge; 20261148 right after the deploy is Ready, same sitting) Recorded 2026-12-09 (Phase B B-4): applied and verified during Phase A, per the coordinator; a read-only catalog check of production that day found the live 8-argument `operator_test_account_cleanup` holding the 20261148 stamp `b539a94df6677165`. Pins moved to `APPLIED` in `scripts/__tests__/testAccountCleanupSql.test.ts`.
- ⬜ Tests run (QA; owner rule: Dev runs no Jest, tsc or build)

### Slice 7
- ✅ 7.0 C6-1 (first task): `RefundModal` `needsYou` prop, spread in the POST body; the card passes `reactionOf(gap, item).needsYou` on all three refund openings; guard extended
- ✅ 7.1 Migration 20261149 + rollback + pre-check + checker + text test (no generator re-run: no new FK or table)
- ✅ 7.2 `held_for_approval` gap: types, definitions, presenter, `mostUrgent`, the card (its own `HeldSendCard`, handed held rows first), briefing mapping (`heldGroups`, narrator lines), `gapFixAction` checked: does not apply (it keys on journey readiness gaps)
- ✅ 7.3 `ownerNote` per template (§2.3); Edit hidden for SMS and in-app reminders (table in the notes)
- ✅ 7.4 Held-sends route (send, edit and send, don't send) + integration tests + tenant test
- ✅ 7.5 Repository lifecycle: `startRelease`, `revertRelease`, `closeNotOpen`, `reject`, `expireDue`, `markBriefed`, `listForNeedsYou`, `listLiveHolds` (S7-D14)
- ✅ 7.6 Expiry in the `lead-response` cron after the drain; A1-R11 age-out with the gap's exported constant (SR-5)
- ✅ 7.7 Resolver: a live hold → `owner` (`HandlerFacts.claims` typed and filled)
- ✅ 7.8 Audit (non-blocking) for approve, edit, reject, expire (four registered events)
- ✅ 7.9 Translations en/he/es
- ⬜ 7.10 ENV-8 (apply 20261149 before merge)
- ⬜ Tests run (QA; owner rule: Dev runs no Jest, tsc or build)

### Slice 8
- ✅ 8.0 C7-1 (first, before `HOLD_CHECKS` is filled): migration 20261150 + rollback + pre-check + checker + text test; the gate's store fake follows it; `rejectedHoldNotReHeld.test.ts`
- ✅ 8.1 `listPaidAmounts`, `hasPaidBefore` repository methods (above the webhook section) + tests
- ✅ 8.2 `sendChecks.ts` (pure) + `sendCheckFacts.ts` (the two reads, never throws) + tests
- ✅ 8.3 Gate step 4 for money jobs only (`HOLD_CHECKS`: `invoice_chase`, `quote_follow_up`); inputs stored on every decision (S8-D2 for ownership refusals)
- ✅ 8.4 Per-sender acceptance tests; currency test; both-reasons test; inputs test; existing gate suites stubbed (G8)
- ✅ 8.5 Translations en/he/es (5 keys each), the usual amount on the card
- ⬜ 8.6 Bypass guard re-run (QA; owner rule: Dev runs no Jest). Nothing in slice 8 touches a transport importer or a send function's gate call
- ⬜ 8.7 ENV-9 (apply 20261150 before merge)
- ⬜ Tests run (QA; owner rule: Dev runs no Jest, tsc or build)

---

## 17. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | Slice 5 is large and touches every client sender at once | Ship the gate with ownership and claim only; each sender's change is one call plus the `sender` argument; cross-sender tests per job; required `sender` makes a missed caller a type error |
| R-2 | The resolver refuses wrongly and chasing stops | Display fails open to the owner; send defers (never terminal) on an unreadable load; every refusal is a row QA can count |
| R-3 | A sender is missed and bypasses the gate | J-R9 guard plus the transport-importer bypass guard, both with failing fixtures |
| R-4 | Prioritizer refactor moves rankings | Before/after fixture diff in the QA report (slice 1) |
| R-5 | A4 plan refresh runs before the deploy and the receptionist fails at an unknown verb | ENV-4 is explicitly after the deploy is Ready; dry run first |
| R-6 | Early in the pilot most money chasers are held (OQ-6 plus check 2) | Owner-decided; expiry visible; hold precision reviewed at week 2 from `client_send_decisions` |
| R-7 | A claim written before a failed send blocks the retry | W-Q5 as ruled: `send_failed_at` on a definite provider rejection; an unknown outcome keeps the claim |
| R-8 | F-2 and F-3 could send something not sent today | W-Q8 and W-Q9 defaults keep today's floor and the ever-claim |
| R-9 | Rolling back M-2 after Needs-you reaction rows exist cannot restore NOT NULL without deleting rows | The rollback refuses when such rows exist; "no known undo for data" stated in the header; escalate to SA and the user on a failed checker, never a blind rollback |
| R-10 | The cleanup function's version stamp and the deploy disagree for a window | DO places 20261146 / 20261148 per the generator header (W-Q14) |
| R-11 | Localhost writes to production during testing | Verify on fixtures or the designated test account; never the chat eval account |
| R-12 | Hebrew copy drifts into masculine forms | Infinitives, passive and plural forms in every proposed string; owner approves copy before merge |
| R-13 | Two very large components (`NeedsYouCard.tsx`, `InsightAdvisorCard.tsx`) grow further | Surgical additions only; new logic in pure modules (`lib/business-os/jobs/`) with the components reading their output |
| R-14 | Docs drift again | Counts live only in the module doc, with a date (slice 2) |

---

## SA Workplan Review

**Reviewed by SA, 2026-12-07**
**Verdict:** ✅ **Approved with changes.** Each slice may start once its own required changes (SR-n below) are in the slice's task list. No owner decision is reopened. Corrections already made in the body of this workplan are marked "(SA)" in place.

### What was checked against code and the skills

| Area | Result |
|---|---|
| Migration numbers | `20261144` to `20261149` are free: the highest file in the folder and on `origin/main` is `20261143`, none of the 50 remote branches uses these numbers, and `supabase/held/` holds no file with them. The names follow `supabase-ops` §3 (eight digits, no suffix). TL records the reservations before slice 2 starts |
| Migration timing (`supabase-ops` §4) | 20261144, 20261145, 20261147 and 20261149: deployed code keeps working, so **before merge**, after SA code review and the user's diff approval. ✅ The generated cleanup files 20261146 and 20261148 fall under case 3 of the timing test (a version-stamp mismatch in either direction). It touches only the admin Danger Zone, which refuses safely, so SA accepts **no split**: apply right after the deploy is Ready, in the same sitting (W-Q14). 20261148 is **required**, not optional: the new FK must enter the generator's FK review table (`scripts/generate-test-account-cleanup-sql.ts` :639-640) |
| 20261144 DDL | `ADD COLUMN ... NOT NULL DEFAULT true` then `SET DEFAULT false` in one transaction is correct: existing rows read `true` without a rewrite, and new rows get `false`. Note that precedent (`20260915`, `20261048`) used `DEFAULT false` only, because those switches had no earlier behaviour to keep. SR-7 covers a business with **no** profile row |
| Tenant isolation (`tenant-isolation-guard`) | §3.5 is right for the claim RPC (revoked, `SECURITY DEFINER`, `search_path`, `p_user_id` from the processed row), for expiry and for the approval routes. Two gaps: the gate's input contract (SR-12) and generic reaction recording from shared routes (SR-9) |
| Durable drain (`durable-queue-drain`) | Gate at dispatch ✅; expiry by a `SKIP LOCKED` claim RPC inside an existing cron ✅; held and refused rows go terminal in their own queue ✅; F-5 fixed by claim-first ✅; purge descriptor with an export `exclude` ✅. Gaps: a deferral must not consume an attempt (SR-11), the expiry RPC must not carry the age-out (SR-5), and the cron's 60 s budget needs a time check (now in §3.6) |
| Agent plan refresh (§2.5, ENV-4) | Safe in shape. `refreshPlan` (`install.ts` :2087) only moves `pilot_steps` and stamps `planVersion`. Status, cadence and inputs are untouched, and `agents.pilot_steps` is one column, so the write is atomic. Dry run by default, ordered after the deploy is Ready, user-executed, with a probe that can fail. Conditions in SR-10 |
| Guards and tests | Three source guards with failing fixtures, cross-sender tests per job, and tenant tests per path are sufficient once the tests in SR-14 are added |
| Logging, entitlements | `console.*` count of 0 accepted (each slice re-counts). Nothing imports `lib/business-os/entitlements/`, and `OPERATIONAL_AUTOMATIONS` is not read by that module (checked). Slice 3's plugin JSON regeneration runs the entitlements checklist, as planned |
| Owner priorities | Act stays at `act_on_approval`; no money verb; one gate, one decision store, one reaction store, one resolver. With W-Q8, W-Q9 and SR-6 as ruled, **no slice sends anything automatically that is not sent today.** Every behaviour change reduces sends (ownership refusals, owner supersede, new businesses off for the two OQ-15 senders) or comes from the owner (presses, releases) |

### Rulings on §15

| # | Ruling |
|---|---|
| W-Q1 | **Confirmed: slice 2, migration 20261144.** OQ-15 (owner) supersedes SA finding F-4, which is now annotated in the requirement. Slice 2 is the honesty slice ("the card shows every automatic sender"), so it fits there and gives new businesses the off default as early as possible. Conditions: SR-7 and SR-8 |
| W-Q2 | **`gapId: GapId \| null`**, required and explicit, `null` for the two new entries. Do **not** reuse `intake_outstanding` for the intake reminder: `gapId` decides Needs-you visibility (`gaps/route.ts` :476-480, the "unmanned" set), so sharing it would make the intake reminder's switch hide or show the `chase_intake` work. Every reader skips `null`: the sweep (no `sweepQueues` on these entries, so `LeadResponseDispatchService` :791 already skips them), the gaps route's unmanned set and waiting counts, `SysAutomationUnadoptedDetector`, and the two guard tests. The advisor's output must not change: the unadopted detector does not start recommending these switches (SR-8) |
| W-Q3 | **Dev default accepted, made stricter.** `jobId` on each process; `jobByDetector` only on `send_followup_nudge`, typed by detector id. The guard asserts the set of keys **equals** the set of `DETECTOR_TO_PROCESS` keys routed to that process, in both directions, so the two cannot drift. `DETECTOR_TO_PROCESS` keeps its `Record<string, string>` shape, because the browser reads it through `getProcessForDetector` |
| W-Q4 | **Accepted:** rebook and win-back 7 days, intake 24 h, abandoned checkout `ONE_PER_ADDRESS_DAYS` (7, exported), each declared once in `JOB_KEYS` with a comment naming its source. The finds keep their own lines in Phase A. Because the ever-claim stays (W-Q9), the effective rebook and win-back floor is unchanged |
| W-Q5 | **Intent accepted, mechanism changed.** Not a `hold_status` value, because `hold_status` is the hold lifecycle and pass rows have none. Use a separate nullable `send_failed_at` (M-1 updated). The claim ignores `pass`/`owner` rows that have it set. Set it **only** on a definite provider rejection. A timeout or unknown outcome keeps the claim, because a missed message is better than a double one. Set it through a user-scoped repository method from the same request |
| W-Q6 | **Accepted:** relax `action`, add CHECK `action is not null or reaction is not null`, and leave the `action` CHECK unchanged |
| W-Q7 | **Accepted:** the website path writes the `lead_alert_sent` claim through the same repository method. `crm_activities` has no unique index, so the claim is select-then-insert, like the existing `booking_link_*` and `portal_door_sent` claims. SA accepts that for an **owner-facing** alert, because agent runs are single-flight through the claim on `next_run` in `scheduledAgentRunner`. No migration in slice 3. R-8 stands: the alert fires only when this step **created** the contact. If task 3.1 finds that `create_contacts` cannot report that, the handler alerts only when the contact has no activity before this `enquiry_received` |
| W-Q8 | **Dev default accepted.** The agent window starts after the later of the chaser's last milestone and today's day-7 line. With the chaser off, it starts at day 7, as today. If the last milestone is on or after `stop_after_days`, the agent has no window: chaser, then owner. Only `tailBoundary` moves to `senderOrder`. `CHASE_COOLDOWN_DAYS` (the 7-day per-**contact** cooldown) **stays as it is**: the J-R3 claim is per invoice, and dropping the per-contact floor would allow more sends. The agent's find JSON is not changed in Phase A. The gate refuses its days 8 to 14 with `owned_by:chaser`, which is recorded |
| W-Q9 | **Dev default accepted.** Add the interval claim and **keep** the `booking_link_chase` ever-claim in Phase A. The `alreadySent` honesty fix still lands (slice 5b). The module doc records the ever-claim as the one known exception to "one dedupe per job", for the owner to decide after the pilot |
| W-Q10 | **Accepted with changes.** Needs-you: one `viewed` row per (user, gap, entity, business-local day), written by the gaps GET route as **one batched insert** per request with `on conflict do nothing` against a partial UNIQUE on a new `exposure_day date` column (M-2 updated). It is awaited after the payload is built, its failure never fails the GET, and rows hidden by "Not now" are not written. Held items are covered, because they are a Needs-you gap. Advisor cards: no new write. Exposure comes from the existing `insights` rows (`last_surfaced_at`) plus any `viewed` history; Dev records which in the module doc. `learnAttention` treats `viewed` as exposure only (A1-R1) |
| W-Q11 | **Ruled differently from the default.** The advisor is never the owner of `invoice_chase` (A0-R22, J-R6), so an advisor chase would always be refused at gate step 2 and can never reach the A3 checks. (1) **Slice 2:** the enqueuer refuses new `chase_overdue_invoices` enqueues, the same way it refuses `draft_reply_templates`, so the server agrees with the card (POST `act` on the four cash detectors returns non-success and enqueues nothing). (2) The `chase_invoice` dispatch code **stays**, so rows already queued drain safely. (3) **Slice 5a:** a queued `chase_invoice` row reaching `sendInvoiceChase` with `sender: advisor:chase_overdue_invoices` is refused `owned_by:<handler>`, and is never sent or held. (4) The A3 acceptance row for the advisor path is **replaced** by that refusal test. `sendInvoiceChase`'s A3 behaviour is proven through the agent sender (S-3). The requirement's acceptance line is annotated |
| W-Q12 | **Accepted:** F-3 and F-5 land in slice **5b** (the slice table). The requirement's findings table is corrected |
| W-Q13 | **Accepted:** the median of paid invoices, last 12 months, same currency. A quote is compared with the same median. An invoice is compared by its outstanding balance. The slice-8 ruling supersedes A3-R4's "invoiced or had approved" |
| W-Q14 | **Ruled:** right after the deploy is Ready, in the same sitting, recorded through `env-change-protocol`. No expand/contract split (see the timing row above). DO runs the checker straight after |

### Rulings on the Developer's other points

| # | Point | Ruling |
|---|---|---|
| 1 | OQ-15 vs F-4 | As W-Q1: slice 2, 20261144 |
| 2 | Advisor `chase_invoice` | As W-Q11 |
| 3 | F-3 window would re-allow sends | As W-Q9: keep the ever-claim |
| 4 | F-2 could send earlier | As W-Q8: never earlier than day 7 |
| 5a | "Shown" events | As W-Q10 |
| 5b | `action` nullable | As W-Q6 |
| 5c | `send_failed` | As W-Q5 (`send_failed_at`) |
| 5d | Nudge serves four jobs | As W-Q3 |
| 5e | Findings table slices | As W-Q12 |
| 6 | `recordManualSend` no-op leaves a pending intake row to double-send | **§2.2 fix accepted**, in slice **5b**, with the SR-6 order: supersede only **after** the owner's send succeeds. `supersedePending` is user-scoped, matches the job's kinds plus the entity, and touches `pending` rows only. A `processing` row loses at its own gate call to the `owner` row. `recordManualSend` is unchanged |

### Required changes

| # | Slice | Change |
|---|---|---|
| SR-1 | 5 | **Split slice 5 into 5a and 5b.** One PR touching all 33 senders is the largest risk to "the advisor intact". **5a:** M-1, M-1b, `ClientSendDecisionRepository`, `preSendGate`, `claim_client_send`, S-1 to S-12 and their owner routes, F-2 windows, the store guard, the W-Q11 refusal. It also ships the bypass guard with a **temporary allow-list** naming each 5b sender with the reason "gated in 5b". **5b:** S-13 to S-33, F-3, F-5, the `recordManualSend` supersede, the OQ-2 nudge check; it **empties** the allow-list, and its acceptance requires that the list is empty. A3 (slice 8) needs only 5a's senders, but order stays 5a → 5b → 6 |
| SR-2 | 6, 7 | Every reaction to a held send carries `gap_id = 'held_for_approval'` plus the entity ids (M-2 and M-3 updated). Without it, `send_decision_id ... ON DELETE SET NULL` plus `num_nonnulls(...) >= 1` makes a user deletion or purge fail. Test: delete a decision row that has a reaction, and the cascade succeeds |
| SR-3 | 1 | No `listActiveHides` and no schema-ready flag in slice 1. It arrives in slice 6 with its column (updated) |
| SR-4 | 1, 6 | Reaction and history writes stay **awaited after the action completes**, and their failure never changes the response (one error log). Fire-and-forget can be dropped when the serverless function freezes, and there is no `waitUntil` here. That reads A1-R10 as "the action never depends on it". `logHistory` is awaited today (`InsightRepository.ts` :1944); keep it that way |
| SR-5 | 7 | The A1-R11 age-out is a TypeScript step in the `lead-response` run, after the drain and expiry. It reuses the `client_reply_waiting` gap's exported age constant, writes through `OwnerReactionRepository` with each candidate's own `user_id`, and is batched. It is not part of `expire_held_sends` (updated) |
| SR-6 | 5a, 5b, 7 | **The owner path supersedes after success.** Insert the `owner` claim, send, and only then close pending queue rows and live holds as `sent_by_owner`. On a definite failure, set `send_failed_at` and supersede nothing, so the automatic sender still owns the job. **Release** (slice 7): first the conditional update `held` → `released` (which wins the race with expiry), then send with `sender: 'owner'`. On a definite failure, conditionally revert to `held` if it has not expired, and tell the owner it was not sent |
| SR-7 | 2 | The two OQ-15 switches: a business with **no** `business_profiles` row reads as **off**, the same as the sweep's `.eq(column, true)`. An **unreadable** switch means no send this run, logged at `error`, the same as `sendInvoiceChase`. Each sender reads the switch once per run per business, never per row. **Pre-check before 20261144 (read tier):** count the businesses with abandoned checkouts or intake-eligible bookings in the last 90 days that have no profile row. It must be 0, or the slice comes back to SA, because those businesses would otherwise lose a send they get today |
| SR-8 | 2 | Adding the two entries must not change the advisor's output or the sweep. Tests: `SysAutomationUnadoptedDetector` output is identical on a fixture before and after, the `lead_responses` sweep never enqueues for either entry, and the gaps route's unmanned set is unchanged |
| SR-9 | 6 | A shared route (`mark-paid`, `cancel`, `refunds`, `complete`, ...) records a reaction **only** when the request names a Needs-you item (Zod: `surface` enum plus a `gapId` from the `GapId` list). A press from the invoice page is not a reaction to a recommendation and must not feed per-type stats. Test both cases. `gaps/hide` checks the entity's ownership with a user-scoped read per entity type before writing |
| SR-10 | 3 | The refresh script maps **each row to the catalog entry named in its own `agent_config`**, never to the CLI argument, so an Outlook install never receives the Gmail plan. It supports `--user <id>`: the first `--apply` runs on the designated test account and is probed, and only then on all accounts. Never the chat eval account by name or by mistake: it is excluded unless named explicitly. Output names agents by id only. A second `--apply` must report 0 updates (idempotency is part of the probe). Unit tests: the dry run writes nothing, the row-to-own-plan mapping holds, and a second run makes no change |
| SR-11 | 5a, 5b | A `resolver_unreadable` deferral sets `next_attempt_at` without consuming an attempt. Non-queue senders defer by not stamping. Logged once per run, not once per row (updated §3.6) |
| SR-12 | 5a, 5b | **The gate's input contract.** `preSendGate` takes an `entity` (and `contactId`) that the send function already read **user-scoped**, never a bare id from a payload. For agent-run verbs (`contacts.send`, `invoices.send`, `proposals.send` / `create_and_send`, `bookings.send_intake`, `bookings.resend_confirmation`, `abandoned_bookings.remind`), `MutateExecutor` performs `findById(id, ctx.userId)` on **every** id the verb consumes, before the gate. `gateTenantIsolation.test.ts` covers each verb: a foreign id gives `access_denied`, and neither the gate nor the transport is called |
| SR-13 | 4, 6 | **One Needs-you action map, not two.** `NEEDS_YOU_SEND_JOBS` and `NEEDS_YOU_REACTIONS` become one `Record<GapAction, { jobId: JobId \| 'none'; reaction: ... }>` in a pure module (`lib/business-os/gaps/actions.ts`). The card, the routes and both guards import it. It lives outside `NeedsYouCard.tsx` because server code and guards read it |
| SR-14 | all | Add these tests: the 20261144 migration text test (both defaults, one transaction); SR-2 cascade; SR-6 owner-failure and release-failure; SR-7 no-row and unreadable; SR-8 advisor parity; SR-9 surface-gated reaction; SR-10 script tests; SR-11 deferral keeps attempts; the W-Q10 exposure dedupe; the W-Q11 enqueue refusal (slice 2) and queued-row refusal (5a) |

### Slice order (confirmed)

**1 → (2 ∥ 3) → 4 → 5a → 5b → 6 → 7 → 8.** Each slice ships alone through the ship drill:

| Slice | Why it stands alone |
|---|---|
| 1 | Ranking only; no send |
| 2 | Honesty, plus switches that only reduce sends |
| 3 | Independent; an owner alert, never a client send |
| 4 | Read-only resolver; the claim facts are empty |
| 5a | Enforces ownership and claim for money and quote jobs. 5b's senders behave as today until 5b |
| 5b | Completes the gate. Nothing depends on 5b except slice 6's order |
| 6 | Needs M-1 (FK) |
| 7 | Needs the M-2 reaction columns; holds exist but nothing triggers one |
| 8 | Turns the checks on; the UI is already there to show a hold |

### Optimisation suggestions (non-blocking)

- Hebrew `"אחד דולג"` for "1 skipped" reads awkwardly. Consider `"דילוג אחד"`. The owner approves the copy anyway.
- The refused rows from agent finds (invoice days 8 to 14, quiet-client contacts owned elsewhere) will be the largest share of `client_send_decisions`. That is fine for Phase A. Plan retention at week 6 together with the pilot measures.

---

## SA Code Review — Slice 1

**Reviewed by SA, 2026-12-07.** Branch `fix/advisor-one-reaction-reader`, uncommitted working tree. I reviewed by reading only (owner rule: no `tsc`, build or Jest). The five new test files have **never been run**, so QA's first run is also their first execution.

**Verdict:** ✅ **Approved with changes.** There is one required change, and SA has already made it (CR-1). Nothing is left for Dev before QA.

### What was checked

| Check | Result |
|---|---|
| The prioritizer no longer queries the history or the profile | ✅ `InsightPrioritizer.ts` has `.from(` only on `derived_metrics` (`loadBusinessContext`) and `insights`. `loadOwnerHistory`, `loadRecordedConcerns` and `loadStatedPriorities` are gone. History, outcomes and concerns come only from `ownerHistoryFromLearned(learned, …)` (:526). `loadBusinessContext` now runs once per call; it used to run twice |
| `OwnerReactionRepository` is the only reader and writer of `owner_insight_history` | ✅ in product code. Grep across `lib`, `app`, `components`, `hooks`: the only `.from('owner_insight_history')` is the repository (:87, :148). The other places that name the table are comments, `businessOwnedTables.ts` and `purge/descriptors.ts`, both registries with no query. In `scripts/`, `clear-insight-data.ts` and `seed-insight-test-data.ts` only delete rows (dev tooling), and the cleanup generator and SQL emit operator DDL. That matches the guard's documented exclusions. No SQL function reads the table except the 20260804 demo seed |
| `user_id` filter on every query (rule 4) | ✅ `listSince` (`.eq('user_id')`), `logInsightAction` (`user_id` taken from the caller's input, allow-listed), `verdictCountsSince` (`.eq('user_id')`), `findHelpPriorities` (existing) |
| No client import | ✅ No `'use client'` module imports the repository, `attention.ts`, `buildLearned.ts`, the prioritizer, `InsightRepository` or `MeasurementRepository`. `buildBusinessState` and the prioritizer are called only from the detect cron and `scripts/verify-insights.ts` |
| Pino logging with `{ err }` | ✅ One `error` line on a failed history read (`attention.ts`), on a failed insert (repository), on a failed verdict read (`MeasurementRepository`), and on a throwing verdict read (caught in `learnAttention`). No `console.*` in any product file touched |
| Strict TS, no implicit `any` | ✅ by reading. The casts are explicit and narrow (`row as {…}`, `error as Error`, the existing repository pattern). `status as InsightHistoryEntry['action']` matches `OwnerInsightAction` exactly |
| `logHistory` awaited; a failed write never fails the owner's action (SR-4) | ✅ `updateStatus` awaits it (`InsightRepository.ts` :1946) and ignores the result. `logInsightAction` wraps the whole body, `from()` included, in a try/catch and never throws. Exactly one log line |
| Pagination (`.range` inclusive) | ✅ `range(from, from + 999)` returns 1000 rows. The page loop stops on a short page, a failed later page returns an error and never a partial history, and the guard is warned. **CR-1:** the sort needed a unique tie-break key (fixed) |
| The before/after ranking test genuinely compares | ✅ `rankingBeforeAfter.test.ts` runs a frozen copy of the deleted tally and formula against the **real** `learnAttention` → `ownerHistoryFromLearned` → `calculatePreferenceScore`. I re-derived the fixture by hand. BUSY has 111 rows: the old newest-100 cut drops all 4 `ret_lapsed` rows and 7 `ops_noisy` rows, and `ops_noisy` is a pure rate, so it reads 0.35 both ways. `sales_stalled` reads 0.425 old and 0.275 new. Each assertion can fail: an unlisted difference fails `toEqual`, and so does a listed one that stops differing. One limit: the 90-day filter is simulated in the test, not run through the repository. The repository test pins `.gte('created_at', since)`, so this is acceptable |
| Nothing else in the advisor chain changed | ✅ The detect route changes only by passing `state?.learned` to `getTopInsights`. `teachingFacts.ts` does not read `attention` or `onboarding` and is untouched. No card or route file is in the diff. Nothing else reads `byDetector`, `everShown` or `seenAndLeft`. `onboardingFrom` gives the same concerns as the removed loader (`findByUserId` selects `*`), and `findHelpPriorities` derives `stated` exactly as `loadStatedPriorities` did (null when not asked, `[]` when asked with none) |
| `runForAllUsers` removal | ✅ Not referenced anywhere in code, scripts or tests, only in the two Phase A docs. `lastEvaluatedCount` still has a live reader (:301). `DetectionRun` (`detectors/types.ts` :469) is now an unused exported type. Left in place (surgical edits only), noted below |
| No detector deleted; snooze code untouched | ✅ `DetectorEngine.ts` loses only `runForAllUsers` and its type import. No snooze route, Zod or repository method is in the diff. Only the interpretation of `snoozed` rows changed (A0-R4, as ruled) |
| Existing suites | ✅ by reading. `whatItLearnedIsDefensible.test.ts` still passes through the real repositories on its proxy client (a short page ends the loop; `user_preferences` and `insight_measurements` resolve empty). `theOrderReflectsWhatSheDoes.test.ts` retargets its two source assertions to the new homes, and its behaviour assertions are unchanged |

### Rulings on D-1 to D-7

| # | Ruling |
|---|---|
| D-1 | **Accepted, all three parts.** (a) **A sibling method, not `lastVerdicts`:** correct. R-6 counts verdicts up to a cap, and the newest-per-detector read can never count past one. The card's recall is untouched. A0-R14 names `lastVerdicts` only as where verdicts come from. (b) **One verdict per insight, newest horizon:** correct. Counting each horizon row would let one click count up to three times. (c) **Exclude `outcome_of = 'dismissed'`:** correct and required. The table itself calls dismissed rows the **control group** (`20261006g` column comment). Feeding them into the preference term as if they measured the advice would invert the meaning: "worsened after she ignored it" would demote the very card that should be raised. A control-versus-treatment comparison is Phase B work, not a reason to count them now. (d) **90 days on `measured_at`:** accepted. It is the same span as the reactions, and D-4 covers the click that falls outside it. |
| D-2 | **Accepted.** `stated` belongs on the onboarding part, or A0-R2 silently drops `STATED_LIFT`. The read goes through the existing repository (rule 1). Migration `20261142` is confirmed applied in production (read-only check, 2026-12-07), so the `error`-level log fires only on a genuine failure, which is the right level. No action needed |
| D-3 | **Accepted.** R-6's "no effect below 3 reactions **for a type**" is about the new reaction types, which arrive in slice 6 (task 6.7). Applying it to the legacy disposition term now would add a cause of ranking difference that A0.1's acceptance does not allow. Applying it to outcomes is not what R-6 says. **Carried to slice 6:** task 6.7 must implement it and state it in that slice's notes |
| D-4 | **Accepted.** The verdict lags the click by 30 or 90 days by construction, so a click outside the window must not silence a verdict inside it. The shift is bounded by the same caps and the unchanged clamp, and `outcomeVerdicts.test.ts` pins it |
| D-5 | **Accepted, with CR-1.** Paging is the right answer to PostgREST's silent `max-rows`. The 10-page guard returns the newest rows and warns, so it is visible, not silent |
| D-6 | **Accepted, no conversion required.** CLAUDE.md § Logging covers `lib/`, `app/` and `components/`. `scripts/verify-insights.ts` is a CLI tool that prints to a terminal, and the one added line follows its existing style. It is flagged, and the owner may still ask for the conversion separately |
| D-7 | **Accepted.** `getDigestInsights` has no product caller, and neutral is the open direction (§2.4) |

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR-1 | `lib/repositories/OwnerReactionRepository.ts:99` | Offset paging ordered only by `created_at`. That column defaults to the transaction time, so rows written in one transaction tie, and the database may order ties differently per request. A row at a page edge could then be read twice or never. That is the silent miscount D-5 exists to prevent. **Added `.order('id', { ascending: false })`** as a unique second key, with a comment. The repository test asserts the first `order` call with `toContainEqual`, so it still passes | ✅ made by SA |

### Optimisation suggestions (non-blocking)

- `MeasurementRepository.verdictCountsSince` (:478) is a single request with no paging, so it can hit the 1000-row cap that D-5 guards against. Newest-first ordering means only the oldest rows would be lost, and one user's 90 days of measurements are far below that today, so this is not blocking. If it is touched in slice 6, page it the way `listSince` does, or narrow it in the database with `.eq('outcome_of', 'acted')`. The column is NOT NULL with CHECK `acted | dismissed`, so that filter is equivalent to the current in-code exclusion and roughly halves the rows.
- `DetectionRun` (`detectors/types.ts` :469) has no reader since `runForAllUsers` went. Leave it until someone is in that file for another reason.
- The guard's `callsTheReader` matches any `.listSince(`. If another repository ever gets a method with that name, the guard will report a false second reader. If that happens, narrow the regex to the repository's receiver rather than renaming the method.

### Code approved for QA: **Yes**

QA runs the five new files, the two existing suites that this slice changes (`theOrderReflectsWhatSheDoes`, `whatItLearnedIsDefensible`), and slice 1's acceptance list (§6). The before/after table in `rankingBeforeAfter.test.ts` goes into the QA report as the record of the ranking differences.

---

## SA Code Review — Slice 3

**Reviewed by SA, 2026-12-07.** Branch `fix/learning-loop-slices-2-3`, uncommitted working tree, slice 3 files only (the files listed in [Slice 3 implementation notes](#slice-3-implementation-notes)). Slice 2's files in the same tree are reviewed separately. I reviewed by reading. Owner rule: no `tsc`, build or Jest. The one thing I ran was the plugin generator, to check that its output matches the tree (it does, byte for byte, see below). None of the new tests has ever run.

**Verdict:** ✅ **Approved with changes.** There is one required change (CR3-1, the one plan-refresh definition). SA has made it, together with the guard test that has to follow it. Nothing is left for Dev before QA.

### What was checked

| Check | Result |
|---|---|
| Receptionist plans | ✅ `step5h` is the last step of the `step5c` (`triage.is_enquiry`) branch in both variants, after `step5d` → `step5e` → `step5f`. The `{{filed_contact.row.id}}` reference resolves from `step5d`'s `output_variable`. `step5d` is unchanged (the diff touches only the appended object, and the guard pins it by SHA-256). The two variants carry the same step. The mailbox label (`step5f`) is written before the alert step runs, and the handler returns every outcome as data, so the alert cannot stop the label. The one way the step could fail is an unknown action, if a plan were refreshed before the deploy. ENV-4's order (deploy Ready, then refresh) covers that |
| Action routing | ✅ `alert_owner_of_enquiry_contacts` resolves through `parseActionName` (`entity.actions[verb]`) to `MutateExecutor`'s `contacts.alert_owner_of_enquiry`. That handler is a thin door to `alertOwnerOfEmailEnquiry` and passes `ctx.userId`, never an id from the payload |
| Tenant isolation (`tenant-isolation-guard`) | ✅ The order is: Zod uuid, then `findById(contactId, userId)`, then the activity read (user-scoped), then `findIdsByEmail` (user-scoped), then the claim (user-scoped select, insert payload built from explicit fields, `user_id` taken from auth), then the send, then the claim release (`delete(id, userId)`). A foreign id returns `access_denied` before any read, claim or send, and the test asserts that. The workplan specified a skip returned as data, not a throw, and I accept that. On the website path the `contactId` is created server-side by the route, so it is not caller-supplied |
| Operator read `findLiveByTagForOperator` | ✅ Marked ⟨unscoped-by-design⟩, with the reason documented per rule 4. It is paged with a unique tie-break (`created_at`, `id`). Its only caller is `refreshInstalledPlans`, and the only caller of that is the script (grepped across `lib`, `app`, `components`, `hooks`, `scripts`). Every write that follows is scoped to the row's own `user_id` (skill Step 6) |
| SR-10, the refresh script | ✅ Dry run is the default. `--apply` is refused without `--user` or `--all-accounts`, and `--user` together with `--all-accounts` is refused. Each row's plan comes from its own `agent_config.business_os_automation.id`, and a tag that disagrees with the config is skipped. The chat eval account is excluded unless it is the named `--user`, and its uuid matches `tests/business-os-chat/seed-fixture.ts`. Output names agents by id only. A row already at the current fingerprint is never written, so a second `--apply` reports `updated 0`. There are tests for each of these |
| `claimLeadAlert` | ✅ Select-then-insert over every contact row of the person, which W-Q7 accepted for an owner-facing alert. A read error means "could not tell", and then nothing is sent. The claim is released only on `disabled`, `no_owner_email` or `send_failed`, and only when this call wrote it. `threw` keeps the claim (W-Q5 reasoning) |
| `LeadAlertService` | ✅ The email path returns right after `sendEmail`, so it never reaches `queueLeadReply`, `recommendLeadReply`, `runAiAction`, `leadResponseRepository.enqueue` or the event rail. It still reads `lead_alert_email_enabled` first. The website path renders exactly as before (the `channel` row appears only for `email`). Its only addition is the awaited, non-blocking claim after the send, for `enquiry` and `quote` only |
| Hypotheses pause | ✅ The reader is named `isInsightHypothesesEnabled()`, not `use…`. It uses `parseBooleanFlag(..., false)`, so an absent flag means paused. The early return comes after auth and before any read, inside `withCronRunRecord`, and returns a 200 with `paused: true`, which `bosCronJobs.ts` records as a count. The flag is added to the catalogue (with a reader test), `.env.example` and `docs/FEATURE_FLAGS.md` 1.27.0. The `cronAuth.failClosed` positive control sets the flag |
| Plugin JSON (owner: catch-up ships here) | ✅ **Generator-exact and purely additive.** I re-ran `scripts/generate-business-os-plugin.ts`, and its output is byte-identical to the tree (116 actions, catalog `5d4d3cb65e52f45f`). A structural comparison against `HEAD` finds **0 removals and 0 narrowings**: no action, field or enum value removed, and nothing added to any `required` list. That leaves 126 additions: the new action, plus the catalog fields that were never generated, added to `output_fields`, the `filters` and `order_by` enums, `group_by` and `output_schema`. The 20 changed `filters.description` strings are supersets: every old field segment is still there, and the only change is new segments |
| Entitlements (`business-os-entitlements` checklist) | ✅ No slice 3 file imports `lib/business-os/entitlements/`. There is no tier or capability literal and no lifecycle or matrix change. `contacts` resolves through `ENTITY_DOMAIN` to `crm.core`, so `chatActionMap.ts` is unchanged. The invariant count moves from 115 to 116, with a comment. `npm run test:bos-entitlements` still has to run (QA) |
| Translations, copy | ✅ Present in en, he and es. The Hebrew is gender-neutral ("התראה לעסק על פנייה חדשה במייל", "נשלחה התראה במייל על הפנייה החדשה", "פנייה במייל"). There is no em dash in any new user-facing string. The em dashes in the generated plugin descriptions are the generator's internal template, which only the agent reads |
| Rules 1 to 6, Pino | ✅ All new database access goes through repositories, and every new query carries `user_id` except the documented operator read. Every error log uses `{ err }`. No product file in the slice has a `console.*` call. Casts are narrow and explicit, and there is no implicit `any` |

### Rulings on S3-1 to S3-11

| # | Ruling |
|---|---|
| S3-1 | **Accepted.** `create_contacts` always inserts, so the W-Q7 fallback applies. Checking every row with the same address is what makes A4-R3 hold at all. **Known limit, accepted for Phase A:** "known" is judged on the new row only. A person who already has an older contact row (for example a client who books but never emailed) and no `lead_alert_sent` claim gets one "email enquiry" alert the first time they reach the stranger branch. Website leads from before this deploy are the same case. That is one extra email to the owner and never anything to a client, which is what W-Q7 anticipated. If the pilot finds it noisy, the fix is to treat any older row in `personContactIds` as `known_contact`. Recorded under the suggestions below |
| S3-2 | **Overruled: consolidate now (CR3-1).** `install.ts` is **not** in this tree's diff (slice 2 does not touch it), so the reason for deferring does not hold, and the owner asks for one system per job. Done by SA: `refreshPlan` keeps its fingerprint check and delegates the write to `refreshOneInstall`. The workplan's `refreshInstalledPlan` export is no longer needed, because the operator path already has the shared function |
| S3-3 | **Accepted.** The door in `MutateExecutor` follows the `send_portal_door` shape, and the logic sits in one testable function |
| S3-4 | **Accepted (owner decision).** Verified generator-exact and purely additive (table above). The planner's tool schema grows by these fields as well as the verb. S3-5's cold-cache note applies |
| S3-5 | **Accepted, with a condition for QA.** Regenerate `callParams.boundary.step3.test.ts.snap` with `-u`, and confirm in the QA report that only the action enum (plus the new fields from S3-4) and the catalog digest moved. The next `eval:chat` is cold, so compare with `--no-cache` |
| S3-6 | **Accepted.** The template reads only `lib/email/templates/translations.ts`, so that is the right home. The Hebrew neutral wording is better than the workplan's proposal |
| S3-7 | **Accepted.** Last in the branch is safer than right after `step5e`, and R-8 ("after step5d") still holds |
| S3-8 | **Accepted.** It matches W-Q5: release the claim only on a definite non-send. One caveat: a `threw` raised before the send (for example a failed profile read) keeps the claim, so that person is never alerted. That is the conservative direction, which I accept |
| S3-9 | **Accepted.** Alert only means no new input reaches the advisor |
| S3-10 | **Accepted.** The script is a CLI that prints to a terminal (D-6 precedent). There is no `console.*` in product code |
| S3-11 | **Accepted.** The checklist holds by reading. QA runs `npm run test:bos-entitlements` on the final diff |

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR3-1 | `lib/business-os/automations/install.ts:2088` (`refreshPlan`), `lib/business-os/automations/planRefresh.ts:121` (`refreshOneInstall`) | There were two copies of the plan-refresh write. Now `refreshPlan` delegates to `refreshOneInstall` after its fingerprint check, which is unchanged. `refreshOneInstall` now also returns the repository `error`, so the install path keeps its `{ err }` error log, and it now also logs a failed fingerprint write, which it used to ignore silently. The planRefresh header's deviation note is replaced with a "one definition" note. Follow-on: `aCorrectedPlanReachesRunningAgents.guard.test.ts` pinned `updatePilotSteps(` inside `refreshPlan`'s body. It now asserts that `refreshPlan` calls `refreshOneInstall(`, that the shared body calls `updatePilotSteps(`, and that **neither** body touches the owner's fields. The existing install-path tests (`oneAgentTwoMailboxes`, `aMispointedMailAgentRepointsItself`) mock both repository methods with `{ error: null }`, so they are unaffected | ✅ made by SA |

### Optimisation suggestions (non-blocking)

- **Timeline badge.** `CRMContactDrawer.tsx:1952` shows the raw `activity_type` when no `crm.activity.type.<type>` key exists, so the new claim row's badge reads `lead_alert_sent`. The row's title, the sentence, is translated, and `enquiry_received` and `portal_door_sent` already have the same gap. A follow-up should add the three badge keys in en, he and es. That belongs in a pass over the translation files after slice 2 merges, because slice 2 is editing them now.
- **S3-1 limit.** If owners report alerts about people they already know, treat any older row in `personContactIds` as `known_contact`. It is a single condition in `alertOwnerOfEmailEnquiry.ts`, step 3.
- `LeadAlertService.ts` still reads `business_profiles`, `user_preferences` and `auth.admin` through `supabaseServer` directly. That predates this slice (rule 1) and the slice did not widen it. Leave it until someone is in that file for another reason.

### Code approved for QA: **Yes**

QA runs the seven new test files and the four extended ones, plus `aCorrectedPlanReachesRunningAgents.guard.test.ts` (changed by CR3-1) and the install-path suites (`oneAgentTwoMailboxes`, `aMispointedMailAgentRepointsItself`). QA also runs the plugin drift and `catalogIsHonest` tests, `npm run test:bos-entitlements`, and the S3-5 snapshot, with only the expected movement. Slice 3's acceptance list (§8) follows, on a deployed agent after the ENV-4 refresh.

---

## SA Code Review — Slice 2

**Reviewed by SA, 2026-12-07.** Branch `fix/learning-loop-slices-2-3`, uncommitted working tree. Only slice 2's files (the table in the slice 2 implementation notes) were reviewed. I reviewed by reading only (owner rule: no `tsc`, build or Jest). The eleven new test files have **never been run**, so QA's first run is also their first execution.

**Verdict:** ✅ **Approved with changes.** There are two required changes, and SA has already made both (CR2-1, CR2-2). Nothing is left for Dev before QA. ENV-1 (the 20261144 apply) stays gated as listed under "Conditions on the apply" below.

### What was checked

| Check | Result |
|---|---|
| Migration number | ✅ `20261144` is the only file with that number in `supabase/migrations/` and is not on `origin/main`. It was reserved in §5. The name has eight digits and no suffix (`supabase-ops` §3) |
| 20261144 DDL | ✅ One `BEGIN; … COMMIT;`. `ADD COLUMN IF NOT EXISTS … boolean NOT NULL DEFAULT true` for both columns, then `ALTER COLUMN … SET DEFAULT false` for both, in that order. A constant default needs no table rewrite. Both column comments state the consent reasoning. Only `business_profiles` is touched. A post-condition `DO` block raises if either column is not `boolean NOT NULL DEFAULT false`. A re-run is harmless: the add is skipped, so an owner's later "off" is never reset, and the default is set again |
| Paste safety (`paste-safety.md`) | ✅ All four files are ASCII. The word "into" does not appear. No psql meta-commands. Each of the four files has its own `text eol=lf` line in `.gitattributes`, and the `SQL Scripts` path escapes its space with `[[:space:]]` as the existing lines do. The text test pins LF |
| Pre-check | ✅ Six rows. Rows 1 to 4 prove the expected shape: the table and `user_id` exist, and neither column exists yet. Rows 5 and 6 are SR-7's count of businesses with an abandoned checkout, or an intake form sent, in the last 90 days and no profile row. The detail column shows counts only, never ids |
| Checker | ✅ Five gates and one information row. Rows 1 to 5 read `FAIL` before the apply: the columns are absent and the comment count is 0. Row 6 reads the data through `query_to_xml` only when both columns exist, so the pre-apply run raises nothing. This follows the precedent in `check-issue-report-acknowledgement-migration.sql`. It reads `pg_get_expr(adbin)` = `'false'`, which matches the migration's own post-condition |
| Rollback | ✅ Drops only the two columns. It records "No known undo for data" once an owner has used a switch, and says to roll the code back first |
| Fail-closed before the apply | ✅ **Acceptable.** The timing is **before merge**, and the deployed code never names these columns, so the only period when the columns are missing and the new code is live is a mistake in the order. Vercel runs crons only on the production deployment, so a preview build of this branch sends nothing either way. The other readers that build a select from the registry degrade safely without the columns. The gaps route drops an unknown column and retries (`gaps/route.ts` :84 to :104). `InsightRepository.countOperationalAutomations` returns 0 with a `warn` |
| No legitimate send lost after the apply | ✅ An unreadable switch logs at `error`, sends nothing and stamps nothing, so the next run picks the same rows up. The intake reminder's window runs from 24 h to 2 h before the appointment and the cron is hourly, so one failed run does not lose a reminder. Abandoned attempts stay unstamped and are retried every half hour. Existing businesses read `true`. The one way a business could lose a send it gets today is having no profile row, and pre-check rows 5 and 6 must read 0 before the apply |
| `listUserIdsWithSwitchOn` (`BusinessProfileRepository.ts` :724) | ✅ Unscoped by design, and documented in the method as `⟨unscoped-by-design⟩` under CLAUDE.md rule 4. Under `tenant-isolation-guard`, it takes no caller-supplied id. The column comes from the closed `ClientSenderSwitchColumn` union, never from a request, and the method returns user ids only. Each sender then reads rows `.in('user_id', consenting)` and sends per row using that row's own `user_id`, so no business's id is ever applied to another's row. The method pages by `user_id` with a stable order. It returns an error, never `[]`, both on a failed page and past the 20-page guard. Called only from the two crons, never from a client module |
| Senders (S2-D7) | ✅ Consent is read once per run and the rows are read per chunk of 200 businesses. A switched-off business can no longer fill the per-run cap. `sendOneRecovery` (the agent path) is unchanged |
| No false "Done" | ✅ `canAutomate` (`InsightAdvisorCard.tsx` :805) requires `standingRulesMayRun()`, so the old automate path is never offered at the paused rung. A stale page that still reaches `handleAutomate` refuses in words before posting, and a server refusal gives `automation.install_failed`, not `automated`. The completed state no longer says "I'll keep watching" (`insights.completed.queued`, :3430). Declining an agent offer when nothing ran returns the card to `default`. The `automated` state after an AGENT install stays (S2-D9) |
| 409 on both writers | ✅ `insights/route.ts` :470: after auth, Zod and the user-scoped 404, and before any other check, write or status change. `automations/route.ts` :105: after auth and Zod, before `AutomationManager` is constructed. Both ask the same pure function, which uses the same action (`enqueue_insight_actions`) that `runAutomation` refuses by (`AutomationManager.ts` :277), so the check before the write and the skip at run time cannot disagree |
| Snooze bounds | ✅ Zod refines `snoozeUntil` to strictly in the future and at most 30 days ahead, at parse time. The card sends now plus 7 days. `useInsights.runAction` passes the card's `snoozeUntil` through, and its "tomorrow 09:00" default applies only when none is given |
| W-Q11 consistency | ✅ **Consistent with the ruling as staged.** In slice 2 the enqueuer refuses new `chase_overdue_invoices` rows (`InsightActionEnqueuer.ts` :168), after the entity check, and the `chase_invoice` dispatch is untouched. Rows queued earlier still drain, and each of those was queued by an owner's press. Slice 5a then refuses such a row at `sendInvoiceChase` (W-Q11 part 3). Slice 2 does not need to do that part. The only two callers of `enqueueInsightActions` are the insights route `run` and `AutomationManager.runAutomation`, and the second is refused by rung |
| F-1 | ✅ `definitions.ts` :847 selects `chase_invoices_enabled` and reads it `=== true`. A missing or unreadable row now says "nothing is coming", never a promised reminder. The presenter comment is corrected |
| Nothing new sent automatically, nothing old stopped | ✅ Every change in this slice reduces sends or keeps them: new businesses default off, the advisor's chase enqueue is refused, and an off switch is never stamped. Existing businesses keep both senders on. The `recover_abandoned_checkouts` agent only gets quieter with the switch off (S2-D10) |
| SR-8 | ✅ `SysAutomationUnadoptedDetector` filters `hasGap` first. The sweep skips them twice (no `sweepQueues`, then `gapId === null`). `unmannedGapIds` skips `null`, and it is a byte-for-byte move plus that skip. The toggle route (`automations/operational/route.ts`) writes the column from the registry id and reads no `gapId`. No `offerOnEvidence` is set, so both switches are always shown. `buildBusinessState.operationalEnabled` gains the two ids, and nothing outside its own file reads that field |
| Translations | ✅ Eight keys in one block, in each of en, he and es. They are used by `labelKey`, `hintKey` and the card. No em dash in any new string. The Hebrew is gender-neutral (passive or impersonal forms). `automation.install_failed`, `insight.action.secondary` and `insight.action.acknowledge` already exist in all three |
| Rules 1 to 6 | ✅ Every new read goes through `BusinessProfileRepository` (rule 1). The direct `supabaseServer` reads already in these files are flagged and not widened. Zod is on both routes (rule 2). Pino with `{ err }` everywhere, and `console.*` is 0 in every touched product file (rule 3). The unscoped read is documented (rule 4). No model name (rule 5). By reading, the casts are explicit and narrow, and `applicableAutomations` became generic without widening its type (rule 6) |
| No client import of repositories | ✅ The card imports only `actionCeilings.ts`, which has no imports, and the `automations.ts` registry, which has type-only imports. `sonner` is already used by `NeedsYouCard.tsx` |
| Entitlements | ✅ No slice 2 file imports from `lib/business-os/entitlements/` |
| Docs (A0-R17 to A0-R19) | ✅ All three docs are updated, each with a Change History row. The detector count of 50 matches `new *Detector(` in `DetectorEngine.ts` |
| Task 2.10 | ✅ **Closed.** The main session ran the read-only count in production: `insight_automations` has 0 rows. No refused rows exist, so there is nothing to leave, mark or clean. The code comments that say "0 rows" stay true |

### Rulings on S2-D1 to S2-D11

| # | Ruling |
|---|---|
| S2-D1 | **Accepted.** The registry reads `labelKey` and `hintKey` in the `automation.*` namespace, so the proposed `automations.*.title` keys would have needed a second lookup. Reusing `insight.action.secondary` for "Not now" is right. The passive Hebrew title is required by the owner's gender-neutral rule. The owner approves the final copy |
| S2-D2 | **Accepted.** One label with one meaning: "Not now" snoozes and "Got it" dismisses. The onClick condition and the label condition are the same expression (`isResolved \|\| !canRun`), so they cannot disagree. Learning loses nothing (A0-R4) |
| S2-D3 | **Accepted, and required in substance.** A0-R8 is about the row, so the second writer has to refuse too |
| S2-D4 | **Accepted.** One function, two import paths, both pure. Keeping `DetectorEngine` out of the insights route's bundle is a fair reason |
| S2-D5 | **Accepted.** `chaseInvoicesHint.guard.test.ts` forbids a hard-coded day list, and the route reads the real days through the repository. Unreadable days fall back to the hint alone, which claims nothing |
| S2-D6 | **Accepted.** A switch hidden while its sender runs is the exact state OQ-15 ends, so `abandoned_recovery` must not depend on `takes_bookings`. `intake_reminder` and its sender agree on `intake_reaches_client` |
| S2-D7 | **Accepted.** Filtering after the capped read would starve consenting businesses. See the optimisation note on fairness across chunks |
| S2-D8 | **Accepted.** Both were false claims under A0-R6. Leaving the unused `insight.completed.subtitle` in the dictionaries is right (surgical edits) |
| S2-D9 | **Accepted.** An agent install is accepted by the scheduler. **Carried to slice 4:** the resolver must cover the gated-agent case (an agent installed while its chaser is off) |
| S2-D10 | **Accepted.** Fewer sends, never more. **Carried to slice 4:** the resolver must show that `recover_abandoned_checkouts` finds nothing while `abandoned_recovery` is off, so the team card does not show the agent as working |
| S2-D11 | **Accepted: it meets "exactly one surface offers a chase action".** A0-R22 forbids a *per-invoice action that duplicates a Needs-you action or a J sender*. Installing the collection agent is neither. It names which J sender owns the tail, the same install the team card offers. It acts on no named invoice, and the press only opens the offer (cadence first), never a send. The per-invoice chase is offered only on Needs-you. Under A0.10 the advisor card has zero per-invoice chase actions: `run` is withheld on the four detectors, and the server refuses it in any case. Condition: once the agent is installed (`agentAlreadyWorking`), the card offers no install, which is already true. The first run of the agent after install is the agent's own send, which slice 5a gates (W-Q8: days 8 to 14 belong to the chaser) |

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR2-1 | `components/business-os/insight/InsightAdvisorCard.tsx` :265 to :282 | The JSDoc for `ADVISOR_DOES_NOT_CHASE` sat above the JSDoc for `NOT_NOW_DAYS`, so it attached to nothing and the set had no doc. **Moved it above the set.** The code is unchanged, and the guard's regexes on both consts still match | ✅ made by SA |
| CR2-2 | `lib/business-os/briefing/BriefingNarrator.ts` :1756 | Hebrew `awaitingPayment` read `${name} עדיין לא שילם.`, which is masculine. That breaks the owner's standing rule that Hebrew is gender-neutral, and the line sits beside this slice's A0-R24 work. **Changed to `${name}: התשלום עדיין לא התקבל.`**, as Dev proposed. No test pins the old text. `SUBJECT_WORDS.he.awaitingPayment` keeps its `'לא שילם'` needle on purpose: that list detects the model's own wording, and adding `'לא התקבל'` there would wrongly drop an owed-money line. The owner may still reword | ✅ made by SA |

### Conditions on the apply (ENV-1)

1. The user has approved the diff.
2. Pre-check rows 1 to 6 all read `ok`, which means rows 5 and 6 read `businesses: 0`. Any other value sends the slice back to SA (SR-7) and nothing is applied.
3. The checker is run once before the paste, and rows 1 to 5 read `FAIL`.
4. The user pastes **only** the migration, before the PR merges. Then the checker runs: 6 rows, gates 1 to 5 `ok`, and row 6 `ok` right after the apply.

### Optimisation suggestions (non-blocking)

- **Fairness across chunks** (`abandonedRecovery.ts` :245, `IntakeReminderService.ts` :122). Once the cap fills on chunk 1, chunks 2 and later are not read that run, so "oldest first across every chunk" holds only within what was read. With fewer than 200 consenting businesses there is one chunk and the order is exactly as before. Abandoned attempts that fail to send stay unstamped, so a persistently failing business in chunk 1 could delay chunk 2 once there are more than 200 businesses. If that day comes, read every chunk with the remaining limit and sort before slicing, or rotate the starting chunk.
- **One source for the four cash detectors.** `ADVISOR_DOES_NOT_CHASE` (card) copies `DETECTOR_TO_PROCESS` by hand, while the server refuses by process (`chase_overdue_invoices`). `insight.paired_process_id === 'chase_overdue_invoices'` on the card would match the server exactly and could not drift if a fifth detector is routed there.
- **Internal ids in a user-visible error.** The enqueuer's refusal text (`InsightActionEnqueuer.ts` :176) reaches the client as the 400 `error` from `run`. The card no longer offers that path, but a stale page would show `chase_overdue_invoices …`. Next time the file is touched, give the route a plain sentence and keep the ids in the log.
- **Expected change for QA to record.** `InsightRepository.countOperationalAutomations` (:2029) now also counts the two new switches. For existing businesses the "running automations" journey number rises by up to 2 after the apply. That is honest, because both senders do run, and the team card shows the same set. QA should note it so it is not taken for a regression.
- **More masculine Hebrew in the same composer, outside this slice.** `awaitingIntake` (`${name} לא השלים את הטופס.`, :1751) and `noShow` (`${name} לא הגיע.`, :1763) have the same problem as CR2-2. Neutral proposals for the owner: `${name}: הטופס עדיין לא הושלם.` and `${name}: לא הייתה הגעה לפגישה.` Fix them together in a follow-up so the composer is consistent.
- `abandonedRecovery.stamp` updates by `id` without `user_id` (existing). The id comes from the sweep's own service-role read, not from a caller, so there is no tenant risk. Add `.eq('user_id', …)` when the function is next changed, as `refreshRecoveryStamp` already does.
- On the four cash cards with no agent, the only button is "Got it" (dismiss for good). If owners lose money trends this way, consider "Not now" (snooze) there instead. That is a product call for after the pilot.

### Code approved for QA: **Yes**

QA runs the eleven new test files and the five existing ones this slice changes (`theChaseReachesWhatItNames`, `theCardSaysWhoIsChasing.guard`, `automationRegistry.guard`, `theAutomationCardNamesWhatIsWaiting.guard`, `automationApplies`), plus `chaseInvoicesHint.guard`, the translation parity test and any briefing suite that renders Hebrew (CR2-2). Slice 2's acceptance list (§7) follows. The manual check of the new switches runs on the designated test account, never the chat eval account, after ENV-1.

---

## SA Code Review — Slice 4

**Reviewed by SA, 2026-12-07.** Branch `fix/learning-loop-slice-4`, uncommitted working tree (26 modified files, 4 untracked paths). I reviewed by reading only (owner rule: no `tsc`, build or Jest). The seven new test files and the six changed ones have **never been run**, so QA's first run is also their first execution. Migration 20261144 is applied in production (checker 6/6 `ok`), so S4-D10's dependency is met.

**Verdict:** 🔄 **Approved with one required change (CR4-1), for Dev, before QA.** The resolver, the registry ids, the loader and the J-R9 guard are right. The one gap is on the advisor card: it still decides "an agent is handling this" from "installed", beside the resolver, and in the S2-D10 state that is a false "handled". The other items below are carried to slice 5a with an owner. Nothing in this slice changes what any client is sent.

### What was checked

| Check | Result |
|---|---|
| **One job id, no fourth registry** (OQ-11, R-2) | ✅ `jobId` is a required field on the three existing registries: `OperationalAutomation.jobId: JobId \| null` (`gaps/automations.ts` :216), `AutomationAgent.jobId: JobId \| null` (`automations/types.ts` :118), `TriggerableProcess.jobId: JobId \| 'by_detector' \| 'none'` (`TriggerableProcesses.ts` :63), plus the SR-13 Needs-you map (`gaps/actions.ts`). `jobs.ts` holds only the vocabulary, `JOB_KEYS` (entity and interval) and the catalogue verb map (S4-D2). It lists no sender. `senderOrder.sendersForJob` derives each job's senders by filtering the three registries on `jobId`. The `null` and `'none'` values are each justified in place and held to a reasoned list by the guard |
| **`coversProcess` gone, with no reader left** | ✅ No code reads it. A repo-wide grep finds it only in comments that record its removal and in two tests that assert it is absent (`switchOnlyEntriesChangeNothing` :171, `theCardSaysWhoIsChasing.guard` :55). Its two readers in the advisor card (`coveringOperational` and `nextStep`) now join on `automation.jobId === jobForProcess(paired_process_id, detector_id)`. `coveredDetectors.ts` never read it (S4-D6) |
| **One resolver, read by every surface** (J-R4) | ✅ for the Needs-you rows, the briefing, `BusinessState` and the advisor card's send offer. The gaps route loads the facts once (:383). It passes them to `findGaps` (no second load), resolves each late invoice's `handledBy` through `whoHandles` with the gap's claim as the input (:613), takes `autoReplyOn` from the resolver (:492), and returns `handlers: jobHandlers(facts)` to the card. Without facts handed in, `findGaps` loads its own (the briefing), and withholds by `agentHandlingGap`. `buildBusinessState` replaces its own `agentCoverage` read with the same load and exposes `state.handlers`. ⚠️ **Not yet:** the advisor card's handling banner (`isBeingHandled`, `sendingBlocked`) and the team card still answer "who handles this" for themselves (CR4-1, C4-1). The detect cron still makes its own coverage read (ruling below) |
| **Resolver logic** | ✅ `whoHandles` is pure. Display fails open first (`readState !== 'ok'` gives `owner` with `automatic: {}`). A gap claim decides which sender has the row, and the resolver decides whether that sender can act. The invoice timeline follows W-Q8: the chaser runs from before the due date through the last milestone, the agent from max(last milestone, 7) through the stop rule, and there is no agent window when the start reaches the stop day. A day between the two windows (for example days 4 to 7 with milestones `[1,3]`) is the owner's, which is honest because nothing sends then. I traced the test's `[3,7,14]` / 60-day case by hand: the agent takes days 15 to 60, `until` is 2026-12-31, and day 61 is the owner's. `agentCanAct` covers live, gated (S2-D9, read from `pairedAgentRelation: 'gates'`, never from a job id) and starved (S2-D10, `startsAfterAlongside`). Every sending agent has a `defaultStopAfterDays`, so none is dropped from `liveAgents` by the coverage pass's "no stop rule, no coverage" rule |
| **S2-D9 / S2-D10 carries** | ✅ resolver half: both cases resolve to `owner`, with tests (`whoHandles.test.ts`). The Needs-you invoice row now reads as the owner's under a gated agent (V-2). ⚠️ The surfaces S2-D10 named are not yet honest: see CR4-1 (advisor card) and C4-1 (team card) |
| **Fail open to the owner** (J-R5, display) | ✅ `getChaserSwitches` returns an error, never "all off", and "no row" means all off (SR-7). `coverageByBothWithState` separates "nothing live" (`readable: true`) from "could not read" (`readable: false`), and `coverageByBoth` keeps its exact contract for its callers. `loadHandlerFacts` turns either failure, or a throw, into `unknownHandlerFacts()`. Unknown facts mean: invoice rows lose "handled", every chaser-owned gap comes back (:528), `findGaps` withholds nothing and passes `NO_COVERAGE`, every job answer is `owner`, so the advisor withdraws nothing. A failed fetch on the page gives `handlers: undefined`, which the card also treats as the owner. One nit: a switches failure logs at `error` twice (in the repository and in the loader). Not blocking |
| **J-R9 guard can fail** | ✅ `everySenderHasAJob.guard.test.ts` reads its inventory from the registries and the sources, not from a list: chasers, agents whose **plan JSON** calls a `risk: 'send'` verb, processes and `jobByDetector` held equal to `DETECTOR_TO_PROCESS` in both directions, every `InsightActionKind` through the enqueuer's `PROCESS_EFFECTS`, the Needs-you `endpointFor` cases plus `LEAVES_THE_BUILDING` plus three named outside senders, and the catalogue send verbs held equal to `CATALOG_SEND_VERB_JOBS` in both directions. I checked the parsers against the sources: the `PROCESS_EFFECTS` regex, the `endpointFor` slice, the `GapAction` union (it ends in `\| null;`), the 11 `risk: 'send'` actions (slice 3's `alert_owner_of_enquiry` is `risk: 'write'`, so it is correctly not counted) and the entity keys. A non-trivial-inventory assertion stops a broken parser passing by finding nothing, and six fixtures each add one fake sender and assert the exact failure line. ⚠️ Its catalogue half sees `risk: 'send'` verbs only. Verbs that email a client as a side effect are invisible to it (N-7, carried to 5a) |
| **Tenant isolation, user_id, rule 1** | ✅ The one new query, `getChaserSwitches`, is `.eq('user_id', userId)` on `business_profiles` through the repository, with its columns taken from a closed union (`ChaserSwitchColumn`) that a test holds equal to the registry. Its `userId` comes from `getUser()` in the route, and from the processed user in the cron and the briefing, never from a payload. `coverageByBothWithState` reads through `agentRepository.findScheduled(userId)`, and `deadLetteredRuns` takes ids from those user-scoped rows. No new direct Supabase call anywhere. The existing direct reads in the gaps route, `definitions.ts` and `BriefingFactsService` are not widened |
| **Nothing sent to a client changes** | ✅ No file under the §2.1 send functions is in the diff (`git diff --stat` checked). The send-side callers of `findGaps` (the `LeadResponseDispatchService` sweep, the snapshot) do not pass `hideWhatAgentsHandle`, so they get `NO_COVERAGE` exactly as before. J-R6 only withdraws `handleRun`. The enqueuer and the dispatch are untouched, so a stale page's `run` still queues as it does today, and the 5b gate is what refuses it |
| **J-R6 on the card** | ✅ `canRun` gains `!runWouldSendWhatIsOwned`, which is true only when **no agent is offered** and the job's handler is a chaser or an agent. That is right: `canRun` is the only route to `handleRun` (`onClick` at :3221), and with an agent offered the press installs or acknowledges, and never sends (S2-D11). The detector count is still 50 |
| **Client bundle** | ✅ The card now imports `jobForProcess` and `whoHandles`. That pulls in `senderOrder`, `TriggerableProcesses` (whose only value import is `detectors/types`, itself type-only), `catalog` (already in the card), `overdueMilestones` and `jobs.ts`, all pure. `loadHandlerFacts` is kept out of `jobs/index.ts` on purpose. No repository reaches a `'use client'` module |
| **Types and existing suites** | ✅ by reading. `BusinessState.handlers` is required, and the only object literal of the type is in `buildBusinessState`. The fixtures that build registry entries use casts. `FACE_KEYS` is unchanged (`handlers` is correctly not a face). The six updated tests' regexes match the new source (I checked each against the text) |
| **Logging, entitlements, copy** | ✅ `console.*` is 0 in every touched product file, and errors are logged as `{ err }`. Nothing imports `lib/business-os/entitlements/`. The keys exist in en, he and es. There is no em dash, and the Hebrew is gender-neutral (see S4-D7) |

### Rulings on S4-D1 to S4-D10

| # | Ruling |
|---|---|
| S4-D1 | **Accepted.** One map in a pure module meets SR-13. The card has no consumer for it until the owner press records `owner`. **Condition (5a):** the owner routes in 5a's scope take their job from `jobForNeedsYouAction` (or `NEEDS_YOU_ACTIONS`), never from a literal, so the map has real readers from 5a on |
| S4-D2 | **Accepted.** Moving `CATALOG_VERSION`, and with it the planner's plan cache and the step3 snapshot, for a fact the planner never reads would be a real cost with no benefit. The two-way equality in the guard keeps the map as strict as a field would be. N-7 adds a second declared list next to it (see below) |
| S4-D3 | **Accepted.** A declared fact about the plan, on the existing entry, is not a new registry. The resolver cannot read a find. It is correctly kept apart from `'gates'`, which a guard pins to exactly one entry. The resolver reads it. The surfaces that still do not are CR4-1 and C4-1 |
| S4-D4 | **Accepted.** Named once, and pinned to the plan by `senderOrder.test.ts`. `sendInvoiceChase`'s `tailBoundary` currently reads `CHASE_COOLDOWN_DAYS` (7, `InsightActionDispatchService.ts` :527/:640), which is the same number under another name. **Condition (5a):** `tailBoundary` moves onto `AGENT_TAIL_STARTS_AFTER_DAYS` as W-Q8 says, and `CHASE_COOLDOWN_DAYS` stays as the per-contact floor |
| S4-D5 | **Accepted, and required in substance.** Withholding by job would hide `quote_deadline_unanswered`, which no agent declares, from the owner and the briefing. Keyed on `coversGap`, the set equals the old `coverage.has(gapId)` set minus agents that cannot act, which only shows more |
| S4-D6 | **Accepted for slice 4.** Moving the join would move the ×0.4 damp, which slice 4 must not do. But the same join writes `process_parameters.handled_by`, which the card shows as "{agent} is handling this", and it does not apply `agentCanAct`. So a gated or starved agent is still named there. That moves to 5a together with the detect cron ruling below (C4-2) |
| S4-D7 | **Accepted (owner approves the final copy).** `{name}` is an imperative card label or an agent name, so "Your {name} is handling this" does not read, and the Dev's shape is better. The Hebrew is neutral: `מטופל אוטומטית: {name}.` is passive. `הסוכן מטפל בזה: {name}.` makes the agent the subject, not the reader. `ממתין לטיפול שלך.` agrees with the item, and the unvocalized `שלך` is neutral. No em dash in any of the three languages. `jobs.handledBy.owner` has no reader yet, and that is acceptable because 5a and 7 use it |
| S4-D8 | **Accepted.** The entry-service-then-nothing population is the rebook population. The guard holds every nudge detector to a job, so this cannot be silently left unmapped |
| S4-D9 | **Accepted for slice 4, with C4-3.** Keeping the slice 2 `unmanned` line and adding the fail-open is correct and minimal. But the route now reads the chaser columns **twice per request**: once in `operationalAutomations` (direct `supabaseServer`, with the drop-a-missing-column retry), and once in `getChaserSwitches`. And "is the chaser on" has two derivations: `unmanned` counts an automation the business is not offered as off, while the resolver counts the column. They agree whenever every switch is readable and offered, and both fail open, so this is not blocking. It is still two systems for one fact |
| S4-D10 | **Accepted.** 20261144 is applied in production (checker 6/6). The all-or-nothing select is correct for the resolver: one missing column must read as `unknown`, never as "that chaser is off", or from slice 5 the gate would let an automatic send through on a guess. The display cost of that is the V-4 fail-open |

### Ruling on the detect cron's own coverage read (`app/api/cron/insight-detect/route.ts` :529)

**It moves in 5a, not now.** The read feeds two things: the ranking damp (`coveredDetectorIds`) and `process_parameters.handled_by`, which the card shows. Swapping in `state.handlers.liveAgents` today would be a no-op on data (it is the same `coverageByBoth` pass), and it would add one ranking change on the failure path (unknown facts give no damp). Applying `agentCanAct` to it, which is what "one system per job" actually requires, changes which cards are demoted. Slice 4 is not allowed to move ranking. **C4-2 (5a):** the detect cron takes its coverage from `state.handlers`, and falls back to `coverageByBoth` only when `state` is undefined. `coveredDetectorIds` and `handled_by` count only agents for which `agentCanAct` is true. QA records the ranking before/after (gated and starved agents lose the damp, which is correct, because they send nothing).

### Ruling on N-1 to N-6 (owner-triggered client emails missing from §2.1), and a seventh

**The rule is by job, not by route.** An owner send enters the gate as an `owner` row when what it sends **does a job in `JobId`**. The `owner` row is never held and never refused, and after success it supersedes pending automatic rows for that job and entity (J-R8, SR-6). A send that does no job (a notice of the owner's own act that no automatic sender also does) goes to the bypass guard's allow-list, with the reason "notice of the owner's own act, no job". Either way, nothing an owner sends today stops.

| # | Route or function | Ruling | Slice |
|---|---|---|---|
| N-1 | `proposals/[id]/extend` (`sendQuoteReminder`, variant `extended`) | **Gate as `owner`, `quote_follow_up`.** It must supersede a pending `quote_chase` / `quote_last_call` row, or the chaser sends on top of the owner's message | **5a** (quote senders) |
| N-2 | `scheduling/bookings/[id]/resend` | Per variant. **Intake** → `owner`, `intake_chase`. **Confirmation** → `owner`, `booking_confirmation`, an `owner_only` job (the same job as S-21; corrected by SA in the 5b code review, CR5b-1: it was `booking_reminder`, which is once per booking and would stop the standing meeting reminder). Cancellation, missed and rescheduled → allow-list (no job) | 5b |
| N-3 | `scheduling/bookings/[id]` PATCH | **Intake request** → `owner`, `intake_chase` (refined by SA in the 5b code review, CR5b-2: a booking's FIRST intake request is `intake_first_request`, `owner_only`; only a request after one has gone is `intake_chase`). Reschedule notice → allow-list | 5b |
| N-4 | `business-os/refund-requests/decide` | `owner`, `refund` (consistent with S-33) | 5b |
| N-5 | `lib/payments/notifyPaymentRequestCancelled.ts` | Allow-list. It is an opt-in notice of the owner's cancel, and no automatic sender does it | 5b (allow-list entry) |
| N-6 | `.../meeting-cancel` → `owner`, `booking_cancel`. `.../refund` → `owner`, `refund`. `.../confirmation`, `.../meetings`, `.../no-show`, `meetings/[id]/outcome`, `.../reschedule` → allow-list unless the variant sends an intake request (then `owner`, `intake_chase`) | | 5b |
| **N-7 (SA)** | **Sends reached as a side effect, which neither the guard nor the task 4.7 table sees.** `lib/services/BookingLifecycleService.ts` is classified as "client-initiated", but `cancelBooking` (:293), `createBooking` (:1375, which also sends an intake request at :1688), `rescheduleBooking` (:2248), `deleteBooking` (:2651) and `sendIntakeForm` (:2880) are called from owner routes, from `MutateExecutor` (the catalogue verbs `bookings.cancel` :2199, `.reschedule` :2243, `.delete` :2259, `.create` :2323, from chat **or any agent run**), from `lib/business-os/account/cancelBookingsForClosure.ts`, and from the Stripe webhook. Those catalogue verbs are `risk: 'update' / 'delete' / 'create'`, so the J-R9 catalogue half never counts them. No shipped agent plan calls them today (I checked every `*.steps.json`), but a user-built agent can | **5a:** classify `BookingLifecycleService` **per function and per caller**, never per file. Add to `jobs.ts` a declared `CATALOG_SIDE_EFFECT_SENDS` map (verb → job or `'notice'`), and extend the guard to hold it equal to the `MutateExecutor` handlers that reach `BookingLifecycleService` / `BookingEmailService` / `emailTransport`, in both directions, without touching `risk` (S4-D2's reason applies). The gate wiring for these verbs is 5b |

Slice 5a may proceed on this basis. §2.1 gains rows S-34 onwards for the gated items above. That is Dev's first 5a task.

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR4-1 | `components/business-os/insight/InsightAdvisorCard.tsx` :598 (`sendingBlocked`), :1552 (`isBeingHandled`), :2703 (`who`) | **The card's "an agent is handling this" must not contradict the resolver.** Today those three read "installed" (`agentAlreadyWorking`) and `handedOff`. In the S2-D10 state (`recover_abandoned_checkouts` installed, `abandoned_recovery` off), the resolver says `owner` while the card says the agent is handling it and offers "I got it". That is the false "handled" A0-R6 forbids, and the exact case S2-D10 was carried here to close. **Fix:** when `handlers?.[insightJob]` has `readState === 'ok'`, an installed `offeredAgent` whose `jobId === insightJob` and which is **not** `automatic.agent` is treated as blocked. `sendingBlocked` becomes true for it, which already renders "{who} is installed, but {chaser} is off, so nothing is being sent", with `chaserName` from `coveringOperational` (`abandoned_recovery`). `isBeingHandled` and `who` then exclude it. When `handlers` is absent or unknown, behaviour stays exactly as today. Keep the `'gates'` term as it is (`theCardSaysWhoIsChasing.guard` :103 pins that prefix), and add a source assertion in `advisorOffersNoSendWhereOwned.guard.test.ts` that the blocked case reads `automatic.agent`. This is display only. No send changes | ✅ Dev, 2026-12-07: `agentIdleByResolver` (readable answer, offered installed agent with `jobId === insightJob`, not `automatic.agent`); `sendingBlocked` keeps the `'gates'` term and adds `|| (agentIdleByResolver && Boolean(coveringOperational) && !chaserOn)`; `isBeingHandled` and the badge `who` exclude the idle agent (also filtered out of `handled_by` names via `handedOffAgents`); absent or unknown `handlers` changes nothing. Guards: new CR4-1 block in `advisorOffersNoSendWhereOwned.guard.test.ts`; `everyCardSaysWhoHasIt.guard.test.ts` follows the new `isBeingHandled` expression (intent kept). Not run |

### Carried to slice 5a (each a task in 5a's list)

| # | Item |
|---|---|
| C4-1 | **Team card, S2-D10 / S2-D9.** `installedAutomations` (`lib/business-os/automations/install.ts` :1081, :1132) sets `blocked` from missing plugins only, so `YourStaffCard` shows a starved or gated agent as working. Take the handler facts (one load) and set `blocked` (or a new `idleReason`) where `agentCanAct` is false, so the team card, the advisor card and the resolver say the same thing |
| C4-2 | Detect cron coverage from `state.handlers`, and `coveredDetectorIds` / `handled_by` through `agentCanAct` (ruling above), with a ranking before/after in the QA report |
| C4-3 | **One read of the chaser switches per gaps request.** Derive `unmanned` and `autoReplyOn` from the same facts, and decide applicability once. Either `chasersOn` means "column true **and** offered", or the gate is shown to send for a non-offered automation and `unmanned` follows the column. 5a has to answer this question for the gate anyway. `operationalAutomations` keeps its team-card payload |
| C4-4 | N-7: per-function classification and `CATALOG_SIDE_EFFECT_SENDS` with its guard half |
| C4-5 | S4-D1 and S4-D4 conditions (owner routes read the action map; `tailBoundary` moves onto the named constant) |

### Optimisation suggestions (non-blocking)

- `surfacesAgree.test.ts`'s first behaviour case compares `jobHandlers(state)[jobId]` with `whoHandles(jobId, {}, state)`. `jobHandlers` calls `whoHandles`, so that assertion can never fail. The wiring half is what proves agreement. Consider replacing it with a check that the payload the route returns, parsed from JSON, equals `jobHandlers(facts)` for a mocked facts load.
- `loadHandlerFacts` and `getChaserSwitches` both log at `error` for the same failure. Drop the loader's line when the repository already logged it, so "logged once" is literally true.
- `HandlerFacts.claims: readonly never[]` is a fine placeholder. Give it its real type in 5a in the same change that fills it, so no reader is written against `never`.
- The module doc's "who handles this" section, which Dev proposed for 5a, should name the two meanings of unknown (display opens, send closes) and S4-D6's split between ranking and ownership, so the next reader does not "fix" the ranking join onto `jobId`.

### Code approved for QA: **No, not until CR4-1 is done.** It is then **Yes** without a second SA pass, if the change stays within the CR4-1 description.

QA then runs the seven new files (`whoHandles`, `senderOrder`, `everySenderHasAJob.guard`, `surfacesAgree`, `failOpenToOwner`, `BusinessProfileRepository.chaserSwitches`, `advisorOffersNoSendWhereOwned.guard`), the six changed ones (`theCardSaysWhoIsChasing.guard`, `switchOnlyEntriesChangeNothing`, `aLivingAgentTakesTheCard`, `coverageAppliesToEveryGap`, `noSurfaceAsksForCoveredWork.guard`, `buildBusinessState`), plus `everyCardSaysWhoHasIt.guard`, `theBriefingAndTheCardAgree`, `onlyALivingAgentCovers` and the translation parity test. Then slice 4's acceptance list (§9) and V-1 to V-4 on the designated test account, never the chat eval account.

---

## SA Code Review — Slice 5a

**Reviewed by SA, 2026-12-08.** Branch `fix/learning-loop-slice-5a`, uncommitted working tree (61 modified files, 23 untracked paths). I reviewed by reading only (owner rule: no `tsc`, build or Jest). None of the new or changed tests has been run, so QA's first run is also their first execution. Migrations 20261145 and 20261146 are written and not applied.

**Verdict:** 🔄 **Approved with three required changes (CR5a-1 to CR5a-3), for Dev, before QA.** The architecture is right: one store, one writer, one gate inside each shared send function with a required `sender`, `whoHandles` as the only ownership answer, and the claim keyed on (user, job, entity) whoever sends, so it is the cross-queue dedupe. Owner presses are recorded, never refused, and supersede only after success. A definite rejection releases the claim, and an unknown outcome keeps it. A deferral gives the attempt back in all three queues. The migration is lock-safe and tenant-safe. The required changes are about tests that would hide the real gate (CR5a-1), one OQ-14 rule that is wider than "a stranger" and would stop sends that go out today (CR5a-2), and one 5b sender the guard cannot see (CR5a-3). After those, it is **Yes** without a second SA pass, if the changes stay within the descriptions below.

### What was checked

| Check | Result |
|---|---|
| **One gate, required sender** (OQ-12, J-R2, R-3) | ✅ `preSendGate` is declared once (the guard asserts it). It is called inside `dispatchReminderRow`, `sendInvoiceChase`, `sendInvoice`, `sendQuoteReminder` and `sendProposal`, after each function's own refusals and before its transport. Each takes `sender: GateSender` with no default. Every caller found by grep names its sender: the queues name their chaser, `MutateExecutor` uses `senderForRun(ctx)`, the owner routes use `'owner'`, and the four non-owner, non-registered `sendInvoice` callers use `system:` senders (D3). `CapabilityEngine.sendInvoice` is a status update with no email, so it is not a sender |
| **Order of answers** (§3.3) | ✅ owner, then `never_automatic`, then ownership through `whoHandles` (skipped for `owner_only`), then the claim, then the slice 8 placeholder. Unreadable facts give `refuse resolver_unreadable` with `defer: true`. A claim RPC failure gives `gate_unavailable` with `defer: true` (fails closed and retries), except on `owner_only` jobs (record-only, D2). An owner whose record failed still sends (`decision_unrecorded`) |
| **Migration 20261145** | ✅ One transaction, idempotent, number free. The table has the R-1 columns, the CHECKs (decision, hold lifecycle, hold shape, `send_failed_at` only on pass/owner, keys not blank), and the partial claim index matching the conflict query. RLS is on, with one `SELECT` policy `auth.uid() = user_id` for `authenticated`, no write grant to `anon` or `authenticated`, and service role only. `claim_client_send` is `SECURITY DEFINER`, `search_path = public, pg_temp`, revoked from `PUBLIC, anon, authenticated` and granted to `service_role`, and validates its inputs. **Lock and race:** `pg_advisory_xact_lock` on (user, job, entity) is taken before the conflict read, and the RPC is one PostgREST transaction, so a second caller waits for the first to commit, and under READ COMMITTED its next statement sees the first row. Two concurrent automatic claims give one `pass` and one `refuse duplicate_within`. The post-condition block aborts on a wrong shape. **Tenant isolation** (`tenant-isolation-guard`): the conflict read and the insert both use `p_user_id`, which every caller takes from the processed row or `getUser()`. The repository passes the RPC parameters by name, so nothing a caller adds can reach the row. The two direct updates (`markSendFailed`, `supersedeLiveHolds`) are `.eq('user_id')` and conditional. Note: the lock key and the conflict read leave out `entity_type`. That is safe, because `JOB_KEYS` fixes one entity type per job |
| **Pre-check and checker, 20261145** | ✅ Pre-check: 9 rows, read-only, catalog only. Rows 6 to 8 prove that `skipped` needs no DDL on any of the three queues, and row 9 proves the FK name is free. Checker: I walked rows 1 to 19 against the pre-apply state. Each reads `FAIL` (row 2's count is 0, row 13's count is 0, row 14 is guarded by `rel IS NOT NULL`, rows 15 to 19 are guarded by `fn`), and each reads `ok` after the apply. Row 20 is information only, and `query_to_xml` only runs when the table exists |
| **20261146 (generated) and its scripts** | ✅ Generator bump only: `FUNCTION_MIGRATION`, purpose, rollback consequence, and the G-18 entry `client_send_decisions_business_fk / user_id`. The previous migration is 20261140, which is unedited. The stamp `fa50185c72f31d79` is pinned in `cleanupFunctionVersion.generated.ts` and in checker row 5. Checker rows 5, 6, 7, 8 and 10 read `FAIL` before the paste, and the md5 operator gate is row 10. **Timing:** as W-Q14 ruled. One consequence to state in the env step: the G-10/G-18 refusal window opens at the **20261145** paste (before merge), not at the deploy. Paste 20261145 as late as possible before the merge, so the Danger Zone and self-service deletion refuse for minutes, not hours |
| **`send_failed_at` (W-Q5)** | ✅ It is set only through `recordSendFailed`, and only for a pass or owner row, when `isDefiniteRejection` is true: `blocked`, `provider: 'none'`, a provider 4xx, or (reminders) no address, SMS or in-app not sent. A throw or a 5xx keeps the claim. On the owner path a definite failure releases the owner row and supersedes nothing (SR-6) |
| **Deferral does not consume a retry** (SR-11) | ✅ `payment_reminders`, `lead_responses` and `insight_actions` each have a `defer` that is conditional on `processing`, sets `pending`, sets `attempts = max(0, attempts - 1)` and pushes `next_attempt_at` by 15 minutes. Each claim RPC bumps `attempts` and returns it, and each claim honours `next_attempt_at` (checked in 2026-08-14, 20260914 and 20260917). Logged once per run. Agent verbs return `skipped` data and stamp nothing. Ad-hoc `sendReminder` leaves the created row `pending` |
| **Owner-press ordering** (SR-6, J-R8) | ✅ In `sendInvoiceChase`, `sendQuoteReminder`, `sendProposal` and `sendInvoice`: owner row, then send, then `supersedeAfterOwnerSend` only on success. The intake route's §2.2 fix supersedes only after its send succeeded. `supersedePending` touches `pending` rows only, and is user-scoped and keyed by entity plus the kinds derived from the job's chasers (`carriedOutBy`, `covers`). A `processing` row meets the owner row at its own claim. The one unavoidable race is a row that already passed its claim before the owner pressed: both send. The owner is never refused, so that is accepted |
| **Nothing sent today stops, except the ruled refusals** | ✅ with one exception (CR5a-2). The refusals I can see are exactly V5-1 (W-Q8 agent tail), V5-2 (W-Q11), V5-3 (chaser switched off after queueing), V5-4 (owner supersede), user-built agents calling `invoices.remind` / `proposals.remind` (D1, which reduces sends), and OQ-14. The invoice interval is the existing 40 h `MIN_HOURS_BETWEEN_REMINDERS`, and the quote interval is the existing `QUOTE_REMINDER_COOLDOWN_DAYS`, which `sendQuoteReminder` already enforced through `crm_activities` before the gate. So the claim adds no new floor for any sender that already shares the function. `owner_only` jobs refuse nobody (D2) |
| **OQ-14 and the email-enquiry guard** | ✅ `email_enquiry` is `never_automatic` and no registry declares it. The gate refuses every non-owner sender before reading facts, and never defers. The sweep skips rows of another job. `sendBookingLink`, `followupNudge` and agent `contacts.send` ask the rule and then the gate. `ForEachExecutor`'s `send` is reachable only from chat and saved plans (owner). `sendPortalDoor` needs a booking. The guard has two failing fixtures (lines 61, 124) and checks both receptionist plans' tag. ⚠️ The rule's scope is CR5a-2 |
| **D4 run identity** | ✅ See the ruling below |
| **N-7, C4-1 to C4-5** | ✅ C4-1: `idleBecauseChaserOff` from one facts load per list, live agents only. C4-2: the detect cron uses `actingAgentCoverage(state.handlers)` and makes its own read only without a snapshot. C4-3: `unmanned` comes from the same facts, and applicability comes from the offered list (S5a-D12). C4-4: `CATALOG_SIDE_EFFECT_SENDS`, with the guard held equal both ways, and `BookingLifecycleService` classified per function. C4-5: the owner routes read `jobForNeedsYouAction`, and `tailBoundary` is on `AGENT_TAIL_STARTS_AFTER_DAYS` while `CHASE_COOLDOWN_DAYS` stays the per-contact floor |
| **Logging, entitlements, rule 1** | ✅ 0 `console.*` in every touched product file except `lib/pilot/StepExecutor.ts` (**27**, one line touched). Flagged to the owner, with conversion proposed as its own change. Nothing imports `lib/business-os/entitlements/`. No new direct Supabase call. The existing direct reads in touched functions are not widened (`sendBookingLink` adds two columns to its existing user-scoped select) |

### Rulings on S5a-D1 to S5a-D16

| # | Ruling |
|---|---|
| S5a-D1 | **Accepted.** The question was whether it still stops two senders contacting one client for one job. **Yes, inside the job's interval.** The gate sits inside the one shared function of each job, and the claim is keyed on (user, job, entity) whatever the sender, under one advisory lock. So `chase_quotes` and `follow_up_stalled_deals` (both through `sendQuoteReminder`, both keyed on the proposal id) can never both send inside the week, and an owner press blocks both. What D1 relaxes is J-R2's "exactly one **active** sender" for non-timeline jobs, which becomes "any sender that can act, at most one message per interval". That keeps the sends that go out today, which a strict single owner would stop. It is recorded as a Phase A reading of J-R2: Dev adds it to the module doc's "who handles this" section, and the requirement's J-R2 line gets an annotation. The advisor never claims an entity, so it is always refused in a 5a function. The only advisor path in 5a is the W-Q11 invoice chase, so nothing the advisor sends today is lost |
| S5a-D2 | **Accepted.** No sender registry names an `owner_only` job, so an ownership check would have no automatic owner to protect and would only refuse. Record-only with a 0 s interval (`created_at > now()`, which never matches an earlier row) refuses nothing and still leaves the trail A3-R8 wants. A lost record does not stop a client-triggered invoice. The `jobs.ts` comment that still said "agent sends J-checked" was changed by SA (below) |
| S5a-D3 | **Accepted.** Four named `system:` senders, typed as a closed union, so they can never pass an ownership check (they never equal `whoHandles`' sender) and only reach record-only jobs. A `system:` sender on a non-`owner_only` job is a wiring fault that fails closed. Keep it that way |
| S5a-D4 | **Approved as a new pattern (rule 7), with conditions.** `PluginRunContext { agentId, executionId }` is generic: the engine hands every plugin the same two ids, every executor but the business-os one ignores them, and no plugin name or field appears in `lib/pilot`. It comes from `ExecutionContext` (`this.agentId = agent.id`), never from `parameters`: the business-os executor reads it from its own argument, and `transformedParams` is untouched. It is optional at every layer (`execute`, `executeAction`, `executeSpecificAction`), so other executors and every existing caller compile unchanged. It is execution phase only: nothing in IntentContract, binding, IR or `ExecutionGraphCompiler` changes, so V6 §4 asks for no WP entry. The second `pluginExecuter.execute` call (`fetch_content`, :4828) is read-only and correctly does not pass it. **Conditions:** (1) the type stays these two optional ids. Any new field, or any other executor reading it, comes back to SA. (2) It is never merged into, or overridden by, `parameters`. (3) `senderForRun` resolves the catalogue id only from the user-scoped agent row (`findById(id, userId)`), as now. A user can only ever impersonate their own catalogue agent for their own clients, which is not a tenant breach |
| S5a-D5 | **Accepted.** Stricter, and nothing writes a hold before slice 8 |
| S5a-D6 | **Accepted.** Recording the duplicate inside the claim transaction is what A3-R8 needs, and it cannot race |
| S5a-D7 | **Accepted.** Placing an overdue row by its own milestone (`metadata.overdueDays`) is right: the send-hour window must not move a row out of the chaser's window. A row drained very late (an outage) is still placed at its milestone, and the 40 h claim plus the agent's per-contact cooldown stop it doubling with the agent's tail |
| S5a-D8 | **Accepted.** Editing the applied `20260916` here is acceptable. The edit is one name added to an idempotent `to_regclass`-guarded loop, which skips a missing table and skips an existing constraint. A re-run is a no-op on production, so the applied database needs nothing pasted, and nothing is asked of DO. `supabase-ops` has no rule against it for hand-written files (the "never edit once applied" rule is for the generated cleanup files, which are untouched here). There is precedent (`crm_client_standing`, `insight_measurements`), and the file's sha256 is re-pinned in `testAccountCleanupInboundFk.guard`. One correction for the record: on a fresh install this loop runs before 20261145 creates the table and **skips** it, so 20261145's own `business_fk` block is what makes every database correct. The array entry exists for the guards' FK inventory. The comment's "makes a FRESH install correct" repeats the `crm_client_standing` wording. I left it, because the file is hash-pinned |
| S5a-D9 | **Accepted.** The same outcome: a queued advisor chase is refused at its own gate call |
| S5a-D10 | **Accepted.** Refusals are already `skipped` data, so no agent reports failure. The acceptance line "reports success with the skipped count" is split: success in 5a, the visible count in 5b |
| S5a-D11 | **Accepted.** The real type arrives in the slice that fills it (my slice 4 suggestion stands) |
| S5a-D12 | **Accepted.** It answers C4-3: the column is the switch, and applicability is the offered list, re-asked by every sender at dispatch |
| S5a-D13 | **Ruled: 5b, as `owner`, `quote_first_send`. It does not block 5a.** `quote_first_send` is `owner_only`, with no automatic sender and nothing to supersede, so leaving it ungated loses only a decision row. But the bypass guard is per file, and `ProposalSendService.ts` is in `GATED_FILES`, so the guard cannot see that `resendProposal` has no gate. That is CR5a-3. S-43 joins the 5b task list |
| S5a-D14 | **Not accepted as is: CR5a-1.** `passingGate` passes every non-owner sender, so `InsightActionDispatchService.test.ts` still asserts that queued advisor `chase_invoice` rows are **sent** (":232 sends once per row", :242, :256, :268, :473), which is the exact path W-Q11 refuses. Those tests would stay green against the code that ships while describing behaviour it no longer has |
| S5a-D15 | **Accepted.** Gating before `sendProposal`'s status claim means a refusal can never leave a quote marked `sent`. The refusal branch returns `alreadySent: true`, which would tell the owner it went. It is unreachable today, but give it its own reason when 5b or 8 makes it reachable |
| S5a-D16 | **Accepted for 5a.** With no sender, an automated call is recorded as `agent:unidentified` and refused under the OQ-14 rule, which is the safe default. 5b makes it required |

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR5a-1 | `lib/business-os/jobs/testing/passingGate.ts` :24-29; `lib/services/__tests__/InsightActionDispatchService.test.ts` :200-206, :232-277, :473 | **The pass-through gate must not pass what the real gate refuses.** In `passingGateModule`, any `advisor:` sender returns `{ verdict: 'refuse', decisionId: 'decision-test', reasons: ['owned_by:chaser:chase_invoices'], defer: false }`, as the real gate does for every advisor call in a 5a function (W-Q11, D1). Then rework the drain-mechanics cases that use `invoiceRow` (claim once, overlap, terminal, reap order, failed send retryable) onto a row kind that 5a does not gate (`booking_reminder`, or a `followup_nudge` row on a non-enquiry contact), so they still test the lease and claim. Add one case: a queued `chase_invoice` row drains to `skipped` with an `owned_by:` reason, and `sendEmail` is not called. The cases that refuse before the gate (paid, not yet due, due today, no due date, daily cap) may keep `invoiceRow` | ✅ Dev, 2026-12-08: `passingGateModule` refuses every `advisor:` sender with `owned_by:chaser:chase_invoices`, as the real gate. The drain-mechanics cases (send once per row, overlapping runners, terminal not re-claimed, reap before claim, failed send retryable) run on `booking_reminder` rows, which 5a does not gate. New case: a queued `chase_invoice` row drains to `skipped` with an `owned_by:` reason and `sendEmail` is not called. The pre-gate refusal cases keep `invoiceRow`. Not run |
| CR5a-2 | `lib/business-os/leads/emailEnquiry.ts` :59; its send-time callers `MutateExecutor.ts` :623, `LeadBookingLinkService.ts` :178, `InsightActionDispatchService.ts` :964 | **OQ-14 says "a stranger who emailed in", but the tag lasts forever.** `isStrangerEmailEnquiry` is true for any contact carrying `email-enquiry` that did not come through a form, including one who has since booked, paid and become a client. At send time that refuses the rebook and win-back agents (`contacts.invite`, `contacts.send`) for such a client for good, and those agents send to them today. That is not one of the ruled refusals. **Fix, one of these:** (a) at the three send-time call sites, apply the rule only while the contact is still a stranger: no booking and not in a client stage. Dev picks the stored fact and verifies it with `business-os-schema-check`, and the gap and card side stays as it is. Or (b) TL takes it to the owner, and the owner's explicit ruling ("refuse forever, even after they become a client") is recorded under 5a-X. SA recommends (a), because it matches the owner's own word, "stranger", and keeps OQ-14 absolute where it applies. The guard gains one case either way: a tagged contact with a booking is refused (b) or allowed (a) | ✅ Dev, 2026-12-08: option (a). New `lib/business-os/leads/stillAStranger.ts` (server-only, repositories only): known when the business has written to them (an `email_sends` row with `sent_at`, the receptionist's step 4 test), or they have any booking, or a paid invoice; an unreadable read counts as a stranger (sends less). Applied at the three send-time sites only for automatic senders (`sendBookingLink` non-owner trigger, `followupNudge`, agent `contacts.send`); the owner press is always recorded as `owner`; gap and card unchanged. Tests: `stillAStranger.test.ts` (both sides, failed send, unreadable), `aClientWhoEmailedInIsAClient.test.ts` (stranger refused, client not refused, owner never asked), and the guard now requires `stillAStranger(` between the rule and the gate at each site. Not run |
| CR5a-3 | `lib/business-os/jobs/__tests__/everySenderPassesTheGate.guard.test.ts` :89-96, :98-116 | **Make the guard see `resendProposal`.** Add a function-level 5b entry (`ProposalSendService.ts` / `resendProposal`, "gated in 5b (S-43, owner, quote_first_send)") with an assertion that it exists and does not yet call the gate. Then 5b's "list is empty" acceptance forces it in, and a file-level `GATED_FILES` entry can no longer hide an ungated function in the same file | ✅ Dev, 2026-12-08: `GATED_IN_5B_FUNCTIONS` in `everySenderPassesTheGate.guard.test.ts` names `ProposalSendService.ts` / `resendProposal` ("gated in 5b (S-43, owner, quote_first_send)"), asserting the function exists and does not yet call the gate, so 5b must remove it when it gates it. Not run |

**Made by SA:** `lib/business-os/jobs/jobs.ts` (the `owner_only` doc comment): "agent sends J-checked (ownership, claim)" contradicted S5a-D2 and the gate. It now says the gate records every send on such a job and refuses none (zero interval, no ownership check, a lost record does not stop the send). It is a comment only, and no test pins it (grep checked).

### Carried to slice 5b

- S-43 `resendProposal` → `owner`, `quote_first_send` (D13). `sendBookingLink.sender` becomes required (D16). The run summary "{count} skipped" and the `teamWeek` count (D10). The module doc's "who handles this" section, with D1's reading of J-R2 and the two meanings of unknown.
- `sendProposal`'s refusal branch gets its own outcome instead of `alreadySent: true` before any rule can make it reachable (D15).

### Optimisation suggestions (non-blocking)

- `senderForRun` treats every consumer that is not `kernel` as `owner`. Only `chat` (which includes saved plans) is a person. `detector`, `test` and `undefined` reach no send verb today, but mapping them to `agent:unidentified` would make an unknown caller fail closed rather than be counted as an owner press that supersedes queued rows.
- A one-line note on `PluginRunContext` in `docs/PLUGIN_GENERATION_WORKFLOW.md`, so the next plugin author knows the two ids exist and must never come from parameters.
- The bypass guard's "required sender" check slices the head at the first `)` in the body. In `sendInvoiceChase` the parameter comments contain parentheses, so the `sender?:` assertion may read a truncated head and pass trivially. Anchor it on the `options` parameter instead.
- `lib/business-os/jobs/testing/` is test support under `lib/` that uses the `jest` global. `lib/testing/` is the existing home for that. Consider moving it there, or keep it and add a header line saying it must never be imported by product code (a store-guard-style source check would enforce it).

### Code approved for QA: **No, not until CR5a-1 to CR5a-3 are done.** It is then **Yes** without a second SA pass, if the changes stay within the descriptions above.

QA then runs every test in the two "Tests added" and "Existing tests updated" lists of the 5a implementation notes, plus `everySenderHasAJob.guard`, `whoHandles`, `surfacesAgree`, `failOpenToOwner` and the translation parity test. Then §10's acceptance list on the designated test account (never the chat eval account), with D10's split noted, V5-1 to V5-6, and the C4-2 ranking before and after. Migrations: 20261145 before merge, with pre-check 9/9 `ok`, checker rows 1 to 19 `FAIL` before and `ok` after. Then 20261146 right after the deploy is Ready, with checker rows 5, 6, 7, 8 and 10 `FAIL` before and all 10 `ok` after.

---

## SA Code Review — Slice 5b

**Code Review by SA, 2026-12-08**
**Status:** 🔄 **Fix Required: two required changes (CR5b-1, CR5b-2), for Dev, before QA.** Reviewed by reading only (owner rule: no `tsc`, build or Jest). The shape is right and matches 5a: one gate inside each job's shared send function, a required `sender` with no default, `whoHandles` as the only ownership answer, owner presses recorded, never refused, and superseding only after success, deferrals that send, close and spend nothing, and both temporary bypass lists empty and asserted empty. The two required changes are the same fault in two places: a send that is the FIRST or an informational message of a booking was put on a chase job's claim, so it would stop a reminder that goes out today. That breaks the owner's rule "nothing sent to a client today stops". Both fixes follow the pattern the codebase already has for first sends (`invoice_delivery` beside `invoice_chase`, `quote_first_send` beside `quote_follow_up`): a separate `owner_only` job that is recorded and refuses nothing. After CR5b-1 and CR5b-2 it is **Yes** without a second SA pass, if the changes stay within the descriptions below.

### What was checked

| Check | Result |
|---|---|
| **One gate per job, inside the shared function** (OQ-12, owner) | ✅ `sendBookingLink` (S-13 to S-17), `followupNudge` (S-18), `bookingReminder` (S-19), `remindAboutMeeting` (S-20, client copy only), `sendIntakeFormRequest` (S-22 to S-25, N-2 intake, N-3, F-5, shared by both intake chasers, the agents, the owner and the creation path), `deliverRecovery` (S-26, S-27), `sendPortalDoor` (S-28), `performEmail` (S-30, S-31), `cancelBooking` and `deleteBooking` (S-32, N-7), `notifyRefund` (S-33), `resendProposal` (S-43). Each takes a required sender, with no default, and calls the gate after its own refusals and before its transport. Every caller found by grep names its sender. The owner routes that send a job's message themselves (N-2 confirmation, N-4, N-6, S-29) gate in the route; all of them are `owner` on an `owner_only` or `client_reply` job, so the route gate is a record and refuses nothing. The one exception to "inside the shared function" is the confirmation resend (N-2, S-21), because `sendBookingConfirmation` is mostly reached by the client's own booking. That is acceptable only once CR5b-1 makes its job `owner_only` |
| **`whoHandles` is the single answer** | ✅ The gate still asks only `whoHandles`. D2's `claimant` only chooses among the job's own senders that can act; a claimant that is not this job's, or cannot act, falls back to the old answer. No display caller passes it, so Needs-you, the card and the briefing are unchanged (`surfacesAgree` holds) |
| **Nothing sent today stops; nothing new is sent** | ❌ two exceptions, CR5b-1 (D6) and CR5b-2 (new). Everything else I traced reduces sends only where a ruling already says so: the 5b acceptance lines (lead, quiet clients, abandoned, booking reminder, intake between the two chasers), J-R8 owner presses inside a chase interval, V5-3 (a chaser switched off after queueing), and D1 for user-built agents. `owner_only` jobs (`client_message`, `booking_cancel`, `refund`, `quote_first_send`) refuse nobody. The lead interval (`CHASE_AFTER_MS`) cannot stop the lead's own chase, because the chase is queued after the invite's claim with `scheduled_for = sent + CHASE_AFTER_MS`. The meeting reminder was already once per booking (`lead_responses` unique on `kind, contact_id, entity_id`), so `once_per_entity` adds no floor there. D3 and W-Q9 keep the two older floors, so no new nudge or invite goes out |
| **OQ-14** (nothing automatic to a stranger who emailed in) | ✅ The `email_enquiry` answer is asked first at all three send-time sites (`sendBookingLink`, `followupNudge`, agent `contacts.send`), only while `stillAStranger` (CR5a-2), and in `sendBookingLink` it IS the decision, so the job gate is not asked twice. `performEmail`'s gate is `client_message` (`owner_only`), but the agent path reaches it only after the `MutateExecutor` email-enquiry refusal, which is unchanged |
| **Agents never move money; act stage capped** | ✅ No 5b path moves money. `notifyRefund`, the refund routes and `refund-requests/decide` only record and tell; the refund itself is unchanged and owner-only. Nothing is held (slice 8). `anAgentMayNotMoveMoney.guard` is in QA's list because `MutateExecutor` changed |
| **Advisor (D1)** | ✅ `advisorStandsInForTheOwner` is narrow: only when the resolver answers `owner`, only on a non-timeline job, and only for a process that declares the job (`jobId` or `jobByDetector`). I checked that `send_followup_nudge`'s `jobByDetector` covers all four jobs `jobForProcess` can return, and that the `lead_enquiry` fallback is declared, so no nudge that goes today is refused for want of a declaration. The invoice job keeps W-Q11 |
| **Deferral (SR-11)** | ✅ Queue senders return `deferred`. The day-before intake reminder and the abandoned sweep defer by not stamping, and log once per run. The sweep now stamps only once the gate passed, still before the transport, so a crash cannot double-send: the claim row already exists |
| **Definite rejection (W-Q5)** | ✅ `recordSendFailed` follows `isDefiniteRejection` at every new transport, except D9 (below). Owner presses supersede only on `sent` |
| **Tenant isolation** (`tenant-isolation-guard`) | ✅ Every gate entity comes from a user-scoped read: the booking in `sendIntakeFormRequest` (`findById(bookingId, userId)`), the transaction in `notifyRefund` (`.eq('user_id')`), the contact in `sendBookingLink`, `followupNudge` and `gaps/reply` (`crmContactRepository.findById`), the booking in S-21 (`findById(bookingId, ctx.userId)` before the gate, pinned by `gateTenantIsolation5b`). **`sendPortalDoor` fix:** a named `bookingId` from a plan is now read with `findById(bookingId, userId)`; a foreign one becomes "no booking" and does NOT fall back to the contact's booking, so it fails closed. The contact is read `.eq('user_id')` before the gate. A same-business booking of a different client would mint a token for this contact's address, but `/book/manage/[token]` rejects an email that does not match the booking's contact (`route.ts` :582), so it is a dead link, not a leak (optimisation below). The owner-route entity keys taken from the request (refund transaction ids, `refund_request:<id>`) only ever write a row under `p_user_id`, on `owner_only` jobs that refuse nothing, so a foreign id cannot touch another tenant. `countRefusedBySendersSince` is user-scoped and read-only. `LeadResponseRepository.supersedePending({ matchOn: 'contact' })` keeps `.eq('user_id')` before the column switch |
| **Repositories, `user_id`, logging, TS** | ✅ No new direct Supabase call. The direct reads that remain (`sendBookingLink`, `sendPortalDoor`'s contact and activity, `deliverRecovery`'s contact lookup, which moved and was not widened, `followupNudge`'s 30-day read) are older and flagged by Dev. 0 `console.*` in every product file touched in 5b. New logs use `{ err }`. `sender as SenderId` in `preSendGate` is safe (the `system:` branch is excluded just before it). No new `any`. Nothing imports `lib/business-os/entitlements/` |
| **Copy** (en, he, es) | ✅ `staff.skipped_one` / `staff.skipped_other` match the §10 strings. The Hebrew addresses nobody (no verb in the second person), so it is gender-neutral. No em dash in any new string. Parity across the three files |
| **Bypass guard** | ✅ after SA's changes (below). Both temporary lists are `{}` / `[]`, and one test asserts both are empty, so any new entry fails. Removing the `it.each` over the empty function list is right: Jest errors on an empty table. `GATED_VIA` names files that send only through a gated function. I found three ways the guard could stay green against broken code, and fixed them (see "Made by SA") |

### Rulings on S5b-D1 to S5b-D11

| # | Ruling |
|---|---|
| S5b-D1 | **Accepted.** It is the reading of J-R2 already recorded under S5a-D1, applied to the advisor: where nobody automatic can act, the advisor stands in for the owner who approved the card, and the claim still keeps one message per job per entity per interval. Without it 5b would stop every advisor nudge and reminder that goes today. The three conditions in the code (resolver `owner`, non-timeline job, declared process) are the ruling; widening any of them comes back to SA. `crossSender5b` tests both sides |
| S5b-D2 | **Accepted.** `whoHandles` stays the single answer. Condition: `claimant` is set only by the gate, from the sender it was called with, never from a payload or a plan |
| S5b-D3 | **Accepted: keep the 30-day quiet period as a floor.** OQ-2 is implemented as "the gate is the nudge's dedupe for its job", and the older floor stays, because dropping it would send nudges that are not sent today, which the owner's rule forbids. Same reasoning as `CHASE_COOLDOWN_DAYS` (W-Q8) and the `booking_link_chase` ever-claim (W-Q9). SA recorded it in the module doc as the second known exception to "one dedupe per job", for the owner after the pilot |
| S5b-D4 | **Accepted.** No thread meant no dedupe today; keying each unthreaded door on its own send keeps that, while ownership is still asked and recorded. Shipped plans always pass a thread |
| S5b-D5 | **Approved as part of the pattern, with a condition.** `client:own_action` is not a `GateSender`, so `preSendGate` cannot receive it, and it keeps the sender required (OQ-12). It is the bypass guard's existing "answers the client's own action at that moment" class. Because it is a way past the gate, **only the client's own routes may pass it**: SA added a guard test that fails if any file other than the three client routes, `jobs.ts` and the two shared functions names it. After CR5b-2 it is no longer needed for the intake request (a first request never conflicts), but it may stay; it is still needed for the portal cancellation |
| S5b-D6 | **Not accepted as is: CR5b-1.** My slice 4 ruling (N-2 confirmation → `booking_reminder`) was wrong, and Dev was right to flag it. A confirmation states the booking; it is not the reminder before the meeting. `booking_reminder` is once per booking, so an owner or chat resend of the confirmation would refuse the standing meeting reminder for good and close a queued one, and a user-built agent's resend would be refused `owned_by:`. Both stop sends that go today. The `/confirmation` route (N-6) was already a notice, so the two resends disagreed with it too |
| S5b-D7 | **Accepted.** As S5a-D2. Not superseding on `client_message` is right: no automatic sender queues it |
| S5b-D8 | **Accepted.** The job is `owner_only`, so the label changes nothing that is sent. Under S5a-D4's condition 1, the CRM executor may not start reading `PluginRunContext` to name the agent without SA |
| S5b-D9 | **Accepted.** Releasing on "not sent" is no worse than today, where a failed reminder row is retried. Keeping the claim would end the reminder for good (once per booking) |
| S5b-D10 | **Accepted.** Both supersedes touch `pending` rows only, so the second is a no-op |
| S5b-D11 | **Accepted.** As S5a-D11 |

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR5b-1 | `lib/business-os/jobs/jobs.ts` :40-58, :160, :224; `app/api/scheduling/bookings/[id]/resend/route.ts` :32, :107-134; `lib/business-os/bizql/mutate/MutateExecutor.ts` :2300-2336; `lib/services/LeadResponseDispatchService.ts` :538-545 (comment); `lib/business-os/jobs/__tests__/crossSender5b.test.ts` :140-144; `lib/business-os/jobs/__tests__/everySenderPassesTheGate.guard.test.ts` `GATED_FILES` reasons for `MutateExecutor.ts` and the resend route | **The confirmation resend gets its own `owner_only` job.** (1) Add `JobId` `'booking_confirmation'` and `JOB_KEYS.booking_confirmation = { entityType: 'booking', minInterval: { kind: 'owner_only' } }`, with a comment: the confirmation of a booking, resent by the owner or a run; recorded, refuses nothing, and never part of `booking_reminder`. (2) `CATALOG_SEND_VERB_JOBS['bookings.resend_confirmation'] = 'booking_confirmation'`. (3) The resend route's `booking_confirmed` branch and the S-21 verb call the gate with `jobId: 'booking_confirmation'`, and **drop** `supersedeAfterOwnerSend` there (no automatic sender queues this job, as S5b-D7; superseding `booking_reminder` is the fault). Keep S-21's user-scoped read before the gate (SR-12; `gateTenantIsolation5b` still pins the order). (4) Fix the `remindAboutMeeting` comment, which says a resent confirmation refuses the reminder. (5) Replace the test "once per booking: the standing reminder after an owner resend is refused" with: an owner resend and an agent resend of the confirmation are recorded under `booking_confirmation` (`owner` and `pass`), and `chaser:remind_about_meeting` then still passes for that booking. Keep the advisor/standing once-per-booking test. (6) Update the two `GATED_FILES` reasons that say `booking_reminder`. No new job may be added to `booking_reminder` without SA. SA already annotated the S-21 row (§2.1) and the N-2 ruling | ✅ Dev, 2026-12-08: `booking_confirmation` (`booking`, `owner_only`) in `JobId` and `JOB_KEYS` with the comment; `CATALOG_SEND_VERB_JOBS['bookings.resend_confirmation'] = 'booking_confirmation'`; the resend route's `booking_confirmed` branch and the S-21 verb gate under it with no supersede (S-21 keeps its user-scoped read first); the `remindAboutMeeting` comment fixed; the crossSender test replaced (owner and agent resend recorded `owner` and `pass`, then `chaser:remind_about_meeting` passes), the advisor/standing once-per-booking case kept and a reminder-senders-only case added; both `GATED_FILES` reasons updated; a source test pins both resend paths. Not run |
| CR5b-2 | `lib/services/BookingEmailService.ts` :3126-3180 (`sendIntakeFormRequest`); `lib/business-os/jobs/jobs.ts` :40-58, :160-164, :310; `lib/services/BookingLifecycleService.ts` :1745 (comment); `lib/business-os/jobs/__tests__/crossSender5b.test.ts` (intake block) | **A booking's FIRST intake request is not an intake chase.** Found in review, same fault as D6. Today the day-before reminder goes to every booking with `intake_sent_at` set and the form not filled, whenever the request went. In 5b, a booking the owner creates (route, meetings, chat) or ticks "send intake" on (N-3 PATCH) records an `owner` row on `intake_chase` with a 24 h interval, so a booking made for tomorrow loses its day-before reminder. D5 avoided exactly this for the website booking; the owner's booking must not be treated worse. **Fix, inside the one shared function, from a fact, with no caller flag:** add `JobId` `'intake_first_request'` (`booking`, `owner_only`). In `sendIntakeFormRequest`, after the user-scoped booking read, the job is `intake_first_request` when the booking has no `intake_sent_at`, else `intake_chase`. Supersede after the owner's send only for `intake_chase`. Chasers are unaffected: `IntakeReminderService` and the `intake_chase` rows only exist for bookings whose request already went. `CATALOG_SIDE_EFFECT_SENDS['bookings.create'] = 'intake_first_request'`; `bookings.send_intake` stays `intake_chase` (the function picks by fact). Verify that `schedulingBookingRepository.findById` returns `intake_sent_at` (`business-os-schema-check`). Tests: an owner-created booking's request is recorded as `intake_first_request` and the day-before reminder still passes; an owner press on a booking whose request already went is `intake_chase` and refuses the reminder inside the day (the existing J-R8 case). **Owner alternative:** if the owner, through TL, prefers that a fresh request also hold the reminder back for a day, record that as ruled reduction V5b-1 and make no code change | ✅ Dev, 2026-12-08: the FIX, not V5b-1 (owner rule). `intake_first_request` (`booking`, `owner_only`); `sendIntakeFormRequest` picks it after its user-scoped read when the booking has no `intake_sent_at` (verified: `findById` selects `*`, and the function already read the column for `isResend`), else `intake_chase`; owner supersede only for `intake_chase`; `CATALOG_SIDE_EFFECT_SENDS['bookings.create'] = 'intake_first_request'`, `bookings.send_intake` unchanged; `BookingLifecycleService` comment fixed. Tests: an owner (and agent) first request is recorded under `intake_first_request` and the day-before reminder still passes; the existing J-R8 case stays; a source test pins the read, pick, gate order. Not run |

**Made by SA (small and clearly correct; not run, per the owner rule):**
- `lib/business-os/jobs/__tests__/everySenderPassesTheGate.guard.test.ts`
  - New `gateCall` on a gated entry. `cancelBooking` (`await gateNotice()`) and the two `gaps/reply` sends (``await ownerSend(`invoice:`` and `await ownerSend(threadId`) reach the gate through a local closure. The check found the closure's *definition*, so deleting the call would have stayed green. Each entry now also requires `preSendGate(` in the body.
  - `viaFailures()` runs the `GATED_VIA` check. The old fixture asserted only that a made-up name was not in the set, so it could not fail. Two fixtures now run the real check: a function that is not gated, and a file that never calls the function it names. There is also a positive control.
  - S5b-D5 pin: only the three client routes, `jobs.ts`, `BookingEmailService.ts` and `BookingLifecycleService.ts` may name `'client:own_action'`, with a fixture.
- `lib/services/LeadBookingLinkService.ts`: the "RECIPIENT's language" comment had been split from the `locale` line it explains by the new gate block. It is moved back. This is a comment move only.
- `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md`: S5b-D3's floor is recorded beside W-Q9 as the second known exception to "one dedupe per job", and its change-history row is updated.
- This workplan: the S-21 row (§2.1) and the N-2 and N-3 rulings in the slice 4 review are annotated with CR5b-1 and CR5b-2.

### Hunks that are 5b (for the release step: stage these only)

| File | 5b | Not 5b (the owner's other session; do not stage, do not review) |
|---|---|---|
| `app/api/payments/refunds/route.ts` | The three `sender: 'owner'` additions: `@@ -297` (`notifyRefund`, group refund), `@@ -421` (`notifyRefund`, single refund), `@@ -756` (`cancelBooking` in `cancelBookingBehind`) | `@@ -1099,6 +1103,36` in `GET`: the `installment_number` / `installment_count` block |
| `lib/business-os/translations/en.ts` | `@@ -939`: `staff.skipped_one`, `staff.skipped_other` | `@@ -5511`: every `payments.refund.*` key |
| `lib/business-os/translations/he.ts` | `@@ -4102`: `staff.skipped_one`, `staff.skipped_other` | `@@ -2071`: every `payments.refund.*` key |
| `lib/business-os/translations/es.ts` | `@@ -869`: `staff.skipped_one`, `staff.skipped_other` | `@@ -5165`: every `payments.refund.*` key |
| `components/payments/RefundModal.tsx` | none | the whole file |

Use `git add -p` on the four shared files. The translation parity test passes only if the three files stay aligned. Staging only the `staff.skipped_*` hunks keeps them aligned.

### Optimisation suggestions (non-blocking)

- `ForEachExecutor`: `await senderForRun(ctx)` runs once per row, and each call can read the agent row. Hoist it above the loop.
- `resendProposal` supersedes whatever `deliverProposalEmail` did, because it returns nothing. Today that only touches live holds, and none exist before slice 8. When slice 8 adds holds, supersede only on a confirmed send.
- `remindAboutMeeting`: when the gate refuses the client copy but the owner copy goes, the row closes `sent`, and `teamWeek` counts it as a client message. Close it with the gate's reason, or count only client copies.
- `sendPortalDoor`: also require `owned.contact_id === contactId` for a named booking, so a plan cannot mint a dead link on another client's booking of the same business.
- The unthreaded door key: `crypto.randomUUID()` reads better than `Date.now()` plus `Math.random()`.
- `senderForRun` still maps every non-`kernel` consumer to `owner` (5a suggestion, still open). 5b routes more verbs through it (cancel, delete, create), so it matters more now.
- The bypass guard is per file for `MutateExecutor.ts`, `BookingEmailService.ts` and `BookingLifecycleService.ts`. A new ungated send function in one of them would pass (the CR5a-3 shape). `sideEffectSendsAreDeclared` covers the `MutateExecutor` handlers. A function-level list for the other two would close the gap.

### Text-reading guards and tests QA must run

These are in addition to the 5b "Tests added" and "Existing tests updated" lists, and the SA changes above.

| Group | Files |
|---|---|
| `lib/business-os/jobs/__tests__/` | All of them: `everySenderPassesTheGate.guard`, `everySenderHasAJob.guard`, `sideEffectSendsAreDeclared.guard`, `preSendGate`, `ownerPressSupersedes`, `gateTenantIsolation`, `gateTenantIsolation5b`, `gateDefersOnUnreadable`, `crossSender5b`, `ownerPressAndDeferral5b`, `whoHandles`, `senderOrder`, `surfacesAgree`, `failOpenToOwner` (the new jobs enter `JOB_IDS`) |
| Leads, stores | `leads/__tests__/anEmailEnquiryIsTheOwners.guard`, `aClientWhoEmailedInIsAClient`, `stillAStranger`; `repositories/__tests__/oneWriterPerStore.guard`, `everyMoveNamesWhoMadeIt.guard`, `ClientSendDecisionRepository*` |
| Business OS guards on touched files | `bizql/__tests__/anAgentMayNotMoveMoney.guard`, `anAddressMatchesThePersonItNames.guard`, `proposal-writes`; `insight/__tests__/noSurfaceAsksForCoveredWork.guard`; `components/business-os/insight/__tests__/theCardSaysWhoIsChasing.guard`, `aStoppedAgentOffersTheFix.guard`; `automations/__tests__/*.guard` and `paidAfterReminder`; `lib/business-os/__tests__/everyClientFacingSurfaceAsksReadiness.guard`; the translation parity test |
| Booking, payment and route guards that read the touched files | `lib/services/__tests__/bookingMailLandsOnTheJourney.guard`, `bookingTokenIsALeaf.guard`, `aCancelledMeetingSaysWhetherItWasSent.guard`, `confirmationCarriesItsPayButton.guard`, `chaseQuote.guard`, `completeMeeting.guard`, `bookingInvoiceIsNotBornSent.guard`; `lib/scheduling/__tests__/*.guard`; `lib/payments/__tests__/*.guard` and `theRefundReachesTheClient`; `app/api/payments/refunds/__tests__/bothRefundPathsObeyTheWholeInstruction.guard`; `app/api/business-os/refund-requests/__tests__/aDeclinedRefundTellsTheClient.guard`; `app/api/website/booking/__tests__/*.guard` and `finalize/__tests__/duplicatePayment.guard`; `components/website/blocks/__tests__/quoteRequestInPreview.guard`; `components/crm/contact-drawer/__tests__/everyAttemptIsOnTheJourney.guard`; `lib/security/__tests__/publicEndpointsAreThrottled.guard`; `lib/utils/__tests__/oneAddressPolicy.guard` |
| Server, admin, migrations | `lib/server/crm-plugin-executor.test.ts`, `tests/plugins/unit-tests/plugin-executer-profile-gate.test.ts`; `lib/admin/jobs/__tests__/buildQueueItemsView` and `runQueueDrain`; `app/admin/__tests__/jobsQueues.source.guard`; `supabase/migrations/__tests__/client-send-decisions.migration`. Not affected (checked): the purge and export inventories (no new table), `supabase/__tests__`, `aRejectedTokenIsRefreshedOnce` (no touched file) |

### Code Approved for QA: **No, not until CR5b-1 and CR5b-2 are done** (or the owner takes the CR5b-2 alternative). It is then **Yes** without a second SA pass, if the changes stay within the descriptions above.

QA then runs the list above and §10's 5b acceptance lines on the designated test account, never the chat eval account. Add these two lines: (a) an owner confirmation resend does not stop the standing meeting reminder for that booking; (b) an owner-created booking for tomorrow still gets its day-before intake reminder. No migration. No env change.

---

## SA Code Review — Slice 6

**Code Review by SA, 2026-12-08**
**Status:** 🔄 **Fix Required: one required change (CR6-1), for Dev, before QA.** I reviewed by reading only (owner rule: no `tsc`, build or Jest). The shape is right. There is one store, `owner_insight_history` widened, with one writer (`OwnerReactionRepository`) and one interpreter (`learnAttention`). `listActiveHides` is the only second read, and it only filters. Every Needs-you press records its reaction the same way, through one helper, whoever created the item. The record is written after the work succeeded, it is awaited, and it never changes the answer. A press from any other screen records nothing (SR-9). Needs-you is never re-ranked. Nothing sent to a client changes. The one required change is about data: for some rows, the type recorded on the exposure and the type recorded on the reaction disagree. A1-R2 requires one stable type per recommendation, and there is no backfill (OQ-4), so a mismatch recorded now could never be corrected later. After CR6-1 it is **Yes** without a second SA pass, if the change stays within the description below.

### What was checked

| Check | Result |
|---|---|
| **One store, one reader** (owner) | ✅ Every write is in `OwnerReactionRepository`: `logInsightAction` (unchanged), `recordReaction` and `recordExposures`. Each builds its row from an allow-list with `user_id` set last, from the authenticated user. Each checks the insert error, logs it once and never throws. `listSince` is still the only window read, and only `learnAttention` interprets it. `listActiveHides` filters and gives no row a meaning. Both reads are paged at 1,000 rows with an `id` tie-break, so `rangeCap.source.guard` holds: `PAGE_SIZE = 1000` is not above the cap. `oneReaderOfHistory.guard` follows both |
| **Same recording whichever sender created the item** (A1-R6) | ✅ The card sends `createdBy` back with each press, and `recordNeedsYouReaction` stores it as a label. The path is the same for an item from a chaser, an agent, the advisor or the gap finder |
| **Awaited, never failing the action** (SR-4, A1-R10) | ✅ Every one of the 18 inventory routes calls `recordNeedsYouReaction` **after** its work succeeded: after `sent`, after the settlement, and only when every refund leg went (`complete`). The write is awaited and its result is ignored. The route logs nothing extra, so a failure is one error line. `gaps/hide` is the deliberate exception: there the reaction is the action, so a failed write is a 500. A malformed `needsYou` is a 400 **before** the work (rule 2). The card builds the field from typed values with the same regex, so the card cannot produce a malformed one, and the guard pins this. No inventory schema is `.strict()`, so an old client with no field is unaffected |
| **SR-9 surface gate** | ✅ No `needsYou` field means nothing is recorded, and the field is `surface: 'needs_you'` plus a `gapId` from the exhaustive `GAP_IDS` record. Each route stores only ids it had already authorised: its path id, a row it read user-scoped, or `transactionIds` from a refund that succeeded. The two places that take an id from the body check it first. `gaps/reply` reads the contact user-scoped and drops it if it is foreign. `leads/[id]` records only after the user-scoped `cancelPending` or `sendNow` matched |
| **Needs-you never re-ranked** (R-6 scope) | ✅ The only effect on the list is the "Not now" filter, which removes rows and corrects the count. Needs-you rows carry no `detector_id`, so they never reach `byDetector` or the preference term. `everShown` excludes `gap_id` rows, so the advisor denominator means what it meant before |
| **Advisor ranking** (D-3) | ✅ `MIN_REACTIONS_FOR_A_TYPE = 3` gates only the D-1 reaction counts. When there are none, which is every advisor row today, each count gains zero and the term equals slice 1's term exactly |
| **Nothing sent to a client changes** | ✅ No route changes what it sends or when. A malformed field returns 400 before any send, and the card cannot produce one (above) |
| **Tenant isolation** (`tenant-isolation-guard`) | ✅ Every write is to the owner's own rows. The exposure upsert's conflict target includes `user_id`. The table has no trigger. `send_decision_id` is not written in slice 6. On D3, see the ruling |
| **20261147** (`supabase-ops`) | ✅ Runs in one transaction and is idempotent. The five NOT NULLs are relaxed and the 15 columns are nullable. Every CHECK holds for every existing row (legacy rows have `insight_id` and `action`, and every new column is NULL). The FK is `ON DELETE SET NULL`. The SR-2 CHECK (`send_decision_id IS NULL OR gap_id IS NOT NULL`) means a deleted decision can never leave a row that names nothing, so a purge cascade cannot fail. The post-condition aborts on a wrong shape. It contains no "SECURITY DEFINER" text anywhere. The **rollback** refuses whenever any row has one of the five columns NULL, which is every reaction and exposure row ("no known undo for data", R-9), and it says to roll the code back first. The **pre-check** has 9 gate rows and 1 info row, is read-only, and row 6's pattern matches the 20260801 action CHECK's order. In the **checker**, rows 1 to 15 read FAIL before the apply (row 1 because the columns are still NOT NULL, rows 2 to 15 because the objects are absent). Row 16 reads ok both before and after, and the exposure check (`viewed` only) cannot satisfy its pattern. The number 20261147 is free on `origin/main` and on every remote branch. LF is pinned in `.gitattributes`. The timing is right: **before merge**, because the slice 6 code selects the new columns |
| **20261148** (generated) | ✅ The diff against 20261146 is the header, four `('owner_insight_history', 'owner_insight_history_send_decision_id_fkey', 'user_id')` review rows (two in each mode's G-18 table, as in 20261146) and the stamp `fa50185c72f31d79` → `b539a94df6677165`. It contains one `SECURITY DEFINER`, the function's own, the same as 20261146. I recomputed the pins: the migration and rollback sha256 values equal `APPLIED_TARGET`, 20261146 is byte-identical to `HEAD` and sits correctly in `PENDING_PREVIOUS`, and the body md5 with CR stripped is `e3b89a205538553c5407b0d2ce7bc29c`, which is checker row 9. `CLEANUP_FUNCTION_VERSION` is `b539a94df6677165`. Pre-check row 1 requires the live 20261146 stamp, so it chains on ENV-5. In the checker, rows 5, 6, 7 and 9 read FAIL before the paste. The labels name the definer property as `prosecdef`, which keeps them clear of the tripwire. The timing is right after the slice 6 deploy is Ready, in the same sitting (W-Q14). The checker header correctly states the Danger Zone windows: between the two pastes every cleanup path fails closed on G-18, and from the 20261148 paste until the deploy it fails closed on the stamp. Self-service account deletion is unavailable in both windows. This is the same trade SA accepted for 20261146 |
| **`gaps/hide`** (`new-api-route`) | ✅ `getUser` comes first, then a strict Zod body, then the contact read user-scoped (404 `access_denied` with no write). The timezone comes from `user_preferences` (the authority), and an unreadable one gives 24 h. There is one repository write, a Pino child with `correlationId`, and the `NODE_ENV` details guard. No direct Supabase call (rule 1) |
| **Gaps GET** | ✅ Hides and timezone are read in parallel. A failed hide read is one error line, and every row is shown (fails open). Rows that "Not now" filtered out are left out of `gaps`, so no exposure is written for them. One batched upsert with `ignoreDuplicates` follows, built from `gaps` after the payload, awaited, and its failure is one repository error line. An exposure's `entity_id` is `entityId ?? contactId`, and `contactId` is required on `GapItem`, so the CHECK's `entity_id IS NOT NULL` can never fail the batch. The batch also needs no in-statement dedupe: `ON CONFLICT DO NOTHING` skips duplicates within one statement |
| **"Not now" semantics** | ✅ The row returns at the next business-local midnight, built from `businessDateKey`, `shiftBusinessDateKey` and `businessInstant`, which handle daylight saving. A NULL timezone gives exactly 24 h. A hide is never under one minute and at most 25 h. ⚠️ A stored zone that `Intl` cannot resolve fell back to midnight UTC. That is the case R-6 rules out, so SA changed it to 24 h (below). The filter key is gap + contact + entity, and the card posts the same `entityId` the GET matches on |
| **`learnAttention`** | ✅ Each row is counted once: a D-1 row goes to `fromReactions` or `byType`, and a legacy row goes through the A1-R1 mapping at read time (OQ-4). Rows arrive newest first, so `recent` is ordered and both runs count from the newest reaction. `viewed` counts as exposure only |
| **Logging, TS, entitlements** | ✅ No `console.*` in any slice 6 file. Errors are logged as `{ err }`. No new `any`. `actions.ts` imports `OwnerReaction` type-only, which is erased in the browser bundle. Nothing imports `lib/business-os/entitlements/` |
| **Copy** | ✅ en, he and es are in parity, the Hebrew addresses nobody, and there is no em dash. On tense, see D9 |

### Rulings on S6-D1 to S6-D9

| # | Ruling |
|---|---|
| S6-D1 | **Accepted.** The reasoning is correct. PostgREST's `on_conflict` becomes `ON CONFLICT (cols)`, and Postgres infers a partial unique index only when the statement repeats the index predicate, which a repository cannot express. A plain unique index plus the exposure CHECK gives the same result: NULLs never conflict, and `exposure_day` is NULL on every other row. The checker pins it as plain, on 4 columns. My W-Q10 sketch ("partial UNIQUE") is superseded |
| S6-D2 | **Accepted.** This is the D-3 ruling applied as written. The floor is about the new reaction types. Flooring the legacy term would re-rank cards on unchanged history. In Phase A the floor is inert for advisor cards, because they still write `action` only (D8). That is correct, and it is stated in the code |
| S6-D3 | **Accepted, with a condition.** In SR-9 I asked for a per-type entity read. On this path the entity id references nothing: there is no FK and no trigger, nothing reads by it, and the write lands only on the owner's own row. Its only use is the filter key over her own list. The skill's concern, a caller-supplied id that reaches across tenants, therefore has nothing to reach. A forged entity id can hide nothing (no row of hers matches it) and can only mislabel her own learning rows. The contact read proves that the row is hers. **Condition:** `entity_id` on a `not_now` row is an opaque key. No later reader (slice 7, Phase B) may join it to a business table or act on it without its own user-scoped read. Phase B reads it with that rule |
| S6-D4 | **Accepted.** A navigation is not a decision, and the screen it opens is not a Needs-you surface (SR-9). Exposure rows and "Not now" still cover these rows. Carrying the context through the navigation is a Phase B follow-up, not a Phase A gap |
| S6-D5 | **Accepted.** One shared call is tested once over every mapped action and handler. A source guard proves each mapped route validates the field and records with its own key, and a fixture shows the guard can fail. Two full route harnesses cover the shapes (a new route and a shared route). **Added for QA:** on the designated test account, after ENV-7, press one action from each route family from Needs-you (send, money, booking, reply, refund-request, "Not now"). Then press the same route once from the drawer or the invoice page. Count the rows: one for each Needs-you press and none for the others |
| S6-D6 | **Accepted. Carried as C6-1.** `RefundModal.tsx` belongs to the owner's other session, and this review does not touch it. Until that work lands, a refund made through the modal from Needs-you records no reaction. The one-click recommended refund does record one. **C6-1:** when the owner's `RefundModal` work has merged, add an optional `needsYou` prop, spread it into the POST body, and pass `reactionOf(gap, item).needsYou` from the card. The refunds route already validates and records it. This is one prop and one spread, done as the first task of slice 7 |
| S6-D7 | **Accepted.** `createdBy` is a label on her own rows, validated by shape on both ends, and it is never an authorisation input. **Condition:** nothing may use `created_by_sender` to decide a send or an entitlement. A held send (slice 7) takes its sender from the decision row, not from a press |
| S6-D8 | **Accepted.** As OQ-4. The slice 1 allow-list test pins that insert |
| S6-D9 | **Accepted: a confirm panel, so the owner reads how long the row goes away before she presses.** The note sits in a confirm panel and is shown **before** the press. Hebrew `הוסתר` is the past tense ("was hidden"), which is wrong before anything has happened. SA proposes a future form for the owner's copy approval: en "Comes back tomorrow." or keep "Hidden until tomorrow."; he `יוסתר עד מחר.`; es `Se ocultará hasta mañana.` All three are gender-neutral (they address nobody) and contain no em dash. The owner decides. It is not a code blocker |

### Required changes

| # | File:line | Change | Status |
|---|---|---|---|
| CR6-1 | `lib/business-os/gaps/actions.ts` :241 (`needsYouRecommendationType`); `app/api/business-os/gaps/route.ts` :1113-1124 (exposure payload); `components/business-os/insight/NeedsYouCard.tsx` :590-598 (`actionFor`) and :1681 (queued-reply press); `lib/business-os/reactions/recordNeedsYouReaction.ts` :115; `app/api/business-os/gaps/hide/route.ts` :89 | **The exposure and the reaction on one row must carry the same `recommendation_type`** (A1-R2). Today they diverge in three places, and the stats are keyed on that column (`statsByType`), so the W-Q10 denominator would count against a different type than its reactions. (a) **`booking_cancelled`:** the GET uses `gap.action` (`refund`), but the card's `actionFor` sends `send_booking_link` for a row with no money held, so the reaction is `lead_enquiry:send_booking_link` and the exposure is `refund:refund`. (b) **Gaps with no action** (`meeting_upcoming`, `client_needs_a_word`): the exposure is `none:<gapId>`, but "Not now" records `none:not_now`, which merges every action-less gap into one type. (c) **The queued-reply press** sends `action: undefined`, so `lead_enquiry:stop_queued_reply` never meets its row's exposure. **Fix:** (1) Move the per-row action rule from `actionFor` (the `booking_cancelled` split on money held / `planLive`) into one pure function in `lib/business-os/gaps/`. The card's `actionFor` and the gaps GET both call it. (2) `needsYouRecommendationType` takes the gap id and returns `none:<gapId>` when the row has no action, so the press stays in `action_id` only. `recordNeedsYouReaction` and `gaps/hide` pass `context.gapId`. (3) The GET builds each exposure's type and `action_id` from the per-row action. (4) The queued-reply press passes its enquiry row's own action. (5) Build the exposure payload where an exception cannot fail the GET: inside a `try` that logs once, or inside the repository. The card must never break on a learning write. **Test:** over a fixture with every gap id, including both `booking_cancelled` branches and an action-less gap, the exposure type for a row equals the type recorded for a press and for "Not now" on that row. The module doc's "Recommendation type" row already says "the row's own recommended action", so it needs no change | ✅ Dev, 2026-12-08: `rowActionFor` (pure, `gaps/actions.ts`) is the one per-row rule, read by the card's `actionFor`, the queued-reply press and the gaps GET exposure; `needsYouRecommendationType(gapId, rowAction)` returns `none:<gapId>` for an action-less row, the press only in `action_id` (its own job kept in `job_id` when the row has none); `recordNeedsYouReaction` and `gaps/hide` type from `context.gapId` + `context.action`; the exposure payload is built inside a `try` that logs once. Test: `lib/business-os/gaps/__tests__/oneTypePerRow.test.ts` (every gap id × every gap action × both `booking_cancelled` branches, press and Not now equal the exposure; source pins). Updated: `recordNeedsYouReaction.test.ts`, `NeedsYouCard.queuedWorking.render.test.tsx`. D9 copy: en 'This will be hidden until tomorrow.', he 'יוסתר עד מחר.', es 'Se ocultará hasta mañana.' (owner approves). Not run |

**Made by SA (small and clearly correct; not run, per the owner rule):**
- `lib/business-os/reactions/notNow.ts`: a stored timezone that `Intl` cannot resolve (`isValidTimezone`) now gives 24 h, the same as NULL, not midnight UTC. Before, `safeTimezone` silently read it as UTC, which is the "one minute away in Los Angeles" case R-6 rules out. The `UserPreferencesRepository.findTimezone` note already asks callers to validate. `notNow.test.ts`: that case now asserts exactly 24 h.
- `components/business-os/insight/NeedsYouCard.tsx` `notNow`: a refusal shows `t('gaps.refused.generic')`, not `data.error`. Every `gaps/hide` error is an English server string ("Could not put this away", "Not found"), which a Hebrew or Spanish owner would otherwise have seen.
- `app/api/business-os/gaps/route.ts`: the exposure block had been inserted between the J-R6 comment and the `return` that comment describes. The comment is moved back above the `return`. This moves a comment only.

### Carried

| # | To | What |
|---|---|---|
| C6-1 | Slice 7, first task | `RefundModal` `needsYou` prop (S6-D6), once the owner's other-session work has merged |
| C6-2 | Phase B | S6-D3 and S6-D7 conditions: `entity_id` on a hide row and `created_by_sender` are never dereferenced or trusted without a user-scoped read |

### Optimisation suggestions (non-blocking)

- **Exposure volume in the one window read.** Exposures add one row per shown item per day, which is about 2,700 rows in 90 days for 30 rows a day. `learnAttention` reads them all through `listSince` on every advisor rank and every detect-cron user. That means more pages, and at about 111 rows a day the 10-page guard would cut the **oldest** rows, legacy advisor rows included, with a `warn`. This is not reachable for a pilot business. Add a read-only probe to the week-2 pilot review (the largest per-user 90-day row count). If it approaches 5,000, give `listSince` a column filter, so it stays one reader with a narrower query, or aggregate exposures per type in SQL.
- The "Not now" label and note use `t(k) !== k ? t(k) : 'English'`. Every other label on the card uses `t(k) || '…'`, and the three keys exist in every language. Use the card's pattern.
- `hide` stores `entityType: 'needs_you_item'` where the GET knows the gap and therefore the real type. Passing the gap's entity type from the definitions would make Phase B queries clearer.
- `mark-paid` records `approved` on an `alreadySettled` answer too. That is defensible, because she pressed it, but name it in the module doc so Phase B does not read it as a second payment.

### Text-reading guards and tests QA must run

These come in addition to the slice 6 "Tests added" and "Existing tests updated" lists, and the SA changes above.

| Group | Files |
|---|---|
| Slice 6 new and updated | Everything in the two lists above, plus `lib/business-os/reactions/__tests__/notNow` (SA edit) |
| Migrations and SQL guards | `supabase/migrations/__tests__/owner-reactions-widen-history.migration`, `client-send-decisions.migration` (FK target), `migrationNumberUnique.guard`; `supabase/__tests__/security-definer-surface.guard` (new SQL in `migrations` and `SQL Scripts`, four new `scripts/*.sql` in the tripwire); `scripts/__tests__/testAccountCleanupSql` (pins moved), `schemaParityBaseline` (the tripwire wording); `lib/business-os/test-account-cleanup/__tests__/*` (version drift pin) |
| Purge and inventories | `lib/business-os/purge/__tests__/*` (classification baseline note, `no-deletion-paths.guard`, descriptors) |
| One store, one reader | `lib/repositories/__tests__/rangeCap.source.guard`, `oneWriterPerStore.guard`, `OwnerReactionRepository*`; `lib/business-os/insight/learn/__tests__/*` (`oneReaderOfHistory.guard`, attention, outcome verdicts); `lib/business-os/insight/prioritizer/__tests__/*` (the three A0.1 parity suites that pin the legacy term must stay green unchanged) |
| Action map readers | `lib/business-os/jobs/__tests__/everySenderHasAJob.guard` (reads `NEEDS_YOU_ACTIONS`), `surfacesAgree`, `everySenderPassesTheGate.guard` (touched routes) |
| Card and routes | `components/business-os/insight/__tests__/*` (all NeedsYouCard render tests, `everyActionRecordsAReaction.guard`, `theCardSaysWhoIsChasing.guard`, `aStoppedAgentOffersTheFix.guard`, `noSurfaceAsksForCoveredWork.guard`); `app/api/business-os/gaps/hide/__tests__/route`; `app/api/scheduling/bookings/[id]/complete/__tests__/needsYouReaction`; `app/api/payments/refunds/__tests__/bothRefundPathsObeyTheWholeInstruction.guard`; `app/api/business-os/refund-requests/__tests__/aDeclinedRefundTellsTheClient.guard`; `lib/security/__tests__/publicEndpointsAreThrottled.guard`, `identity-surface.guard` (new route under `app/api`); the translation parity test |

### Release: ship 5b and 6 as two PRs, 5b first

**Recommendation: separately.** 5b is code-approved and QA-fixed, so it ships now on its own PR. Slice 6 follows after CR6-1, QA, the owner's copy approval and the ENV-7 apply. Why:
1. **Different migration gates.** 5b has no migration. Slice 6 must have 20261147 applied **before** its merge, and 20261148 right after its deploy, chained on ENV-5. If they are combined, 5b waits for slice 6's ENV-7 sitting, and any ENV-7 problem blocks a slice that needs none of it.
2. **Independent undo.** The 20261147 rollback says to roll the code back first. If the two are combined, rolling slice 6's code back also removes 5b's gate.
3. **The split is needed anyway.** Four shared files (`payments/refunds/route.ts` and the three translation files) already need `git add -p`, to leave out the owner's other-session hunks. Slice 6 adds about seven more. That is laborious but mechanical.

**Method (RM, in the main workspace, no stash and no branch switch):**
1. Stage the 5b-only files whole. Stage the ⚑ files with `git add -p`. In those files, **slice 6 lines are exactly** the ones carrying `needsYou`, `needsYouFieldSchema`, `readNeedsYouContext`, `recordNeedsYouReaction`, `reacting`, `recordPress`, or the `gaps/reply` `ownedContact` reaction block, plus their imports. Everything else in a ⚑ file is 5b, except the owner's hunks listed in the 5b review. Two import blocks hold 5b and slice 6 lines in one hunk (`gaps/reply` :53, `refund-requests/decide` :31) and need `e` (edit) mode. No new slice 6 file is staged, and neither is `NeedsYouCard.tsx`, its tests, `MailReplyBox`, `ExtendQuoteDialog`, `.gitattributes`, the purge files, the generator or its outputs.
2. **Mechanical check before the 5b commit:** `git diff --cached | grep -nE '^\+.*(needsYou|recordNeedsYouReaction|readNeedsYouContext|reactionContext|recordPress|reacting|notNow|hideKey|ownerReactionRepository|OwnerReaction|20261147|20261148)'` returns nothing. `git diff --cached --name-only` lists no untracked slice 6 path. The pattern is case-sensitive on purpose, so 5b's `jobForNeedsYouAction` does not match. Then `git diff` (unstaged) must still hold every slice 6 line and no `sender: 'owner'` / `preSendGate` addition.
3. The PR's CI build and Jest jobs are the compile proof of the partial tree. A slice 6 import left in by mistake fails the build as module-not-found, even with `ignoreBuildErrors`.
4. After 5b merges, merge `origin/main` into the folder branch. Slice 6's diff then shrinks to its own lines, and that is what slice 6's PR ships.

### Code Approved for QA: **No, not until CR6-1 is done.** It is then **Yes** without a second SA pass, if the change stays within the description above.

QA runs the list above and §11's acceptance lines on the designated test account, never the chat eval account, after ENV-7's 20261147 apply. Add the S6-D5 line (Needs-you press records once and a drawer press records nothing, per route family) and one line for CR6-1 (a `booking_cancelled` row with no money: its exposure and its press share one type).

---

## SA Code Review — Slice 7

**Code Review by SA, 2026-12-08** (by reading only: no tsc, build or Jest, per the owner rule)
**Status:** 🔄 **Fix Required** (CR7-1 to CR7-3, all on the owner's release path; nothing in them can send anything automatically)

### What was checked

| Area | Result |
|---|---|
| Owner non-negotiables | ✅ The hold is the `client_send_decisions` row (`decision = 'hold'`); no second store. One path moves it (`startRelease` / `revertRelease` / `closeNotOpen` / `reject` / `expire_held_sends`), every transition out of `held` conditional on `hold_status = 'held'`. Approvals only through `POST /api/business-os/held-sends/[id]` behind `getUser()`; the briefing only counts and points to the app (D-2). Silence never means yes: `startRelease` refuses after `expires_at`, the RPC expires with nothing sent and one `ignored` / `expired` reaction. `HOLD_CHECKS` is empty, so nothing holds in slice 7, and every sender already stops on `!mayProceed(gate)`. No money verb is added. One reaction store and writer (`recordNeedsYouReaction` → `OwnerReactionRepository`; `recordAgedOut` is a writer the one-reader guard now names). 0 `console.*` in every new or touched product file |
| Gate (`preSendGate.ts`) | ✅ Step 4 runs before the claim, so the one row is the pass or the hold. A throwing check defers (`checks_unavailable`). `owner_only` jobs skip checks. A hold that meets a live claim still comes back `refuse duplicate_within` (checked before the hold return). The message travels only on a hold, `holdDays` only on a hold |
| Migration 20261149 | ✅ One `BEGIN … COMMIT`; `SECURITY DEFINER`, `SET search_path = public, pg_temp`; `REVOKE ALL … FROM PUBLIC, anon, authenticated` after the create, `GRANT EXECUTE … TO service_role`; no "SECURITY DEFINER" text inside any quoted string. `FOR UPDATE SKIP LOCKED` claim on `hold_status = 'held' AND decision = 'hold' AND expires_at <= now()`, batch clamped 1 to 500, and the UPDATE re-tests `hold_status = 'held'`. The reaction INSERT is a data-modifying CTE, so it runs although only `expired` is selected. `ON CONFLICT (send_decision_id) WHERE send_decision_id IS NOT NULL AND reaction IS NOT NULL` repeats the 20261147 index predicate exactly, so it is inferred. Every 20261147 CHECK holds for the inserted row: `action` NULL with `reaction` set; `gap_id` set (names an item, SR-2 held-reaction rule); `surface 'system'` and `reaction 'ignored'` are in their vocabularies. The post-condition refuses without 20261145/20261147 and if a client role can execute it |
| Pre-check / checker / rollback | ✅ Pre-check is read-only, 9 rows, all catalog facts. Checker is read-only, 8 rows, every row FAILs before the apply (rows 2, 3, 5 to 8 coalesce to false, row 1 and 4 need the function). **md5 pin recomputed by SA from the file:** the body between `$expire$` markers, carriage returns stripped, is `5759c9c8a8e500617c195ef947c2856e`, equal to row 8. Rollback drops the function only. LF pinned in `.gitattributes` for all four files. **Timing:** case 1 (additive), **before merge**, after this review's fixes and the user's diff approval (ENV-8); without it the cron step logs one error per run and expires nothing, which sends nothing |
| Route `held-sends/[id]` | ✅ `getUser()` first (401), Zod on params (uuid) and body (`.strict()`, enum action, note 1 to 500 chars only with `edit_and_send`, `needsYouFieldSchema`), then `findById(id, user.id)` before any write (foreign or non-hold → 404, nothing written). Every later write names `user.id`; `isStillOpen` re-reads the invoice or proposal user-scoped; the send functions read it user-scoped again (`tenant-isolation-guard`). Error `details` only in development. Correlation id on the child logger. Reaction awaited after the work and never changing the answer (SR-4); audit chained with `.catch` |
| Release (SR-6) | ⚠️ Order is right: conditional `held → released` before the send (wins or loses the race with expiry), re-check open, the job's own send function with `sender: 'owner'`, supersede only after success. Two gaps, CR7-1 and CR7-2 |
| Owner note (XSS) | ✅ `ownerNoteHtml` escapes through the one `escapeHtml`, then turns line breaks into `<br>`; the colour is internal. It is added above the fixed copy and never replaces the amount, date or link. Capped at 500 by Zod and again (`slice(0, 500)`) when read back from reminder metadata. SMS and in-app reminders never take it (`canEdit`) |
| Cron (`lead-response`) | ✅ Expiry, then age-out, after the drain; a 45 s cutoff measured from the run's start against `maxDuration = 60`; expiry checks the deadline before every batch (100 per call, at most 5 calls), age-out before every business. Neither step can fail the drain's answer. No new `vercel.json` entry |
| Age-out (A1-R11, SR-5) | ✅ TypeScript, reusing the gap's exported `CLIENT_REPLY_WAITING_DAYS`, never part of the RPC. Closure rule mirrors the gap exactly (per thread; a threadless `reply_handled` settles the contact; unbounded in time). The one unscoped read is read-only and ascending on `created_at`, so the oldest rows in the 3-day lookback are always read first and no row can leave the window unread. Writes carry each row's own `user_id`; a read failure records nothing rather than a false "ignored" |
| Briefing | ✅ Expired ids are marked briefed only after `sendEmail` returned sent (`DailyBriefingDispatchService.ts` after the "Morning briefing sent" log), user-scoped, conditional on `expired` and `briefed_at IS NULL`. Held and expired groups make a day non-quiet; figures are permitted; en/he/es lines; Hebrew addresses nobody |
| Client bundle | ✅ `needsYouPresenter` now imports `senderLabelKey` from `whoHandles.ts`, which client components already import (`InsightAdvisorCard`, `LiveDashboard`); `HeldSendCard` imports types and `needsYouContext` only |
| Skills | `new-api-route` ✅; `tenant-isolation-guard` ✅ (the two `⟨unscoped-by-design⟩` reads are cron claims that carry each row's own `user_id`); `durable-queue-drain` ✅ (claim RPC, SKIP LOCKED, terminal state, time box, existing cron); `supabase-ops` ✅; `bos-llm-call-standards`: no new AI call; `business-os-entitlements`: no import from that module |

### Rulings on S7-D1 to S7-D14

| # | Ruling |
|---|---|
| S7-D1 | **Accepted.** Returning the expired rows saves a second read for the audit; the count is the row count. Column names are prefixed, so no plpgsql OUT-variable clash |
| S7-D2 | **Accepted.** Rebuilding from live records through the job's own function is what A2-R5 asks: a part payment since the hold is never sent stale, and the function re-checks everything it always checks. The stored `message` is a summary for the card, which is the right split. A held agent statement released as a person's chase of the one invoice matches the owner's own chase button. Suggestion below: say on the card that the amount sent is the amount owed at send time |
| S7-D3 | **Accepted.** `sendReminder` → `dispatchReminderRow` is the payment reminder's own send path and re-checks settlement (`skipped` there means only "no longer outstanding", so the `invoice_paid` mapping is right). `reminderType` keeps the overdue cooldowns honest. The explicit `supersedeAfterOwnerSend` after a sent reminder is required, because `sendReminder` does not do it |
| S7-D4 | **Accepted.** At the deadline silence already meant no (D-4); `startRelease` enforces it in the same conditional update, so it cannot race the cron. Don't send after the deadline is harmless |
| S7-D5 | **Accepted.** `superseded` is the only fitting value in the 20261145 CHECK, and her answer was Send, so one `approved` reaction is the honest record. A failed send records none, correctly |
| S7-D6 | **Accepted.** A held item exists only on Needs-you, so SR-9's shared-route concern does not apply. The fallback context carries `gapId 'held_for_approval'`, and `heldSend` forces the gap, type, job and sender from the decision row anyway |
| S7-D7 | **Accepted.** "Not now" would only shorten a three-day decision, and would mistype against the `<job>:<sender>` exposure |
| S7-D8 | **Accepted, and it cannot double-send.** The resolver's hold match and the claim RPC's refusal use the same key, `(user_id, job_id, entity_id)` with `hold_status = 'held'`, and the RPC tests it under the per-key advisory lock for every `pass` or `hold`. So an empty `claims` list (failed read, or a business with more than 500 live holds) lets no automatic send through: it reaches the RPC and comes back `refuse duplicate_within`. Owner sends are never refused either way, which is correct. The only cost is cosmetic: for one load a held invoice may read as the chaser's, and the refusal reason says "duplicate" instead of "owner". Making the facts `unknown` would defer every send of the business on one failed read, which is worse |
| S7-D9 | **Accepted.** Keyed on the conversation, which is what the card shows. The once-per-(user, gap, entity) limit of the 20261147 index is stated and rare |
| S7-D10 | **Ruled.** Phase A records `client_reply_waiting` only (SR-5). Before Phase B: **`enquiry_unanswered` yes** (same 14-day drop, and it is the clearest "ignored" signal; same step, its own exported constant). **`meeting_unmarked` no** (a 90-day bookkeeping drop, not a recommendation the owner declined). **`meeting_auto_completed` no** (the system resolved it; nothing was ignored). **`quote_deadline_unanswered` no** (it moves to `quote_expired`, it does not drop). Carried as C7-2 |
| S7-D11 | **Accepted.** The email is the one definite "named once" event and the 24 h cap bounds the rest (OQ-8). Residual risk noted: the model narration could omit the expired line while the ids are still marked; the statement list it narrates from contains the line, so this is accepted for Phase A |
| S7-D12 | **Accepted.** One home per string. The owner still approves the copy |
| S7-D13 | **Accepted.** No new `EntityType` (no owner-visibility registration, no policy migration); details carry ids and codes only, never the message or the note |
| S7-D14 | **Accepted.** `startRelease` / `revertRelease` / `closeNotOpen` / `reject` are what SR-6 needs as separate conditional transitions |

### Required changes

| # | Where | Change | Priority |
|---|---|---|---|
| CR7-1 | `lib/business-os/held/releaseHeldSend.ts:153`, `:161`, `:176-178`, `:194-196`; `app/api/business-os/held-sends/[id]/route.ts:215-222` | **Revert to `held` on a DEFINITE failure only (SR-6).** Today every non-sent outcome, including a thrown error caught at `:195` and a transport timeout, puts the item back on hold and tells the owner "The message was not sent". If the email in fact left, the owner presses again and the client gets it twice. The three send functions already know: `isDefiniteRejection` / `outcome.definitelyNotSent` (`PaymentReminderService.ts:1009-1044`, `InsightActionDispatchService.ts:901-903`, `ProposalSendService.ts:1324-1326`), and pre-transport refusals (no address, no due date) are definite too. Carry that to `ReleaseOutcome` (`{ kind: 'failed'; definite: boolean }`). Definite: revert, 502 `not_sent`, as now. Unknown or thrown: leave the row `released`, record no reaction, log at error, answer `not_confirmed` with copy that says it may have gone and to check before trying again (en/he/es). Test both in `route.test.ts` | Medium. ✅ Dev, 2026-12-08: `ReleaseOutcome.failed` carries `definite`. Returned not-sent outcomes of `sendInvoiceChase` are definite (pre-transport refusals, `blocked`); a throw is not. `sendQuoteReminder` answers `unconfirmed` when the transport gave no definite rejection; `dispatchReminderRow` / `sendReminder` answer `unconfirmed` when the channel did not say `definitelyNotSent`, and a `sendReminder` error is unconfirmed. Route: definite → revert, 502 `not_sent`; unknown → row left `released` (off the card, never re-offered), no reaction, error log, 502 `not_confirmed` with en/he/es copy `held.notConfirmed`. Tests: `route.test.ts` (both ways, and a second press after `not_confirmed` sends nothing), `releaseRechecksOpen.test.ts`. Not run |
| CR7-2 | `lib/business-os/held/releaseHeldSend.ts:82-83`, `:92-93`; `route.ts:182-191` | **A failed read is not "no longer open".** `paymentInvoiceRepository.findById` and `proposalRepository.findById` return an error for a transient failure (and `.single()` also errors on not-found). `isStillOpen` ignores the error, answers `gone`, and the route closes the item as `superseded` for good and tells the owner it is no longer open. Distinguish: not found (`PGRST116` or `data` null without error) → `gone`; any other error → `{ open: 'unknown' }`, and the route calls `revertRelease` and answers 503 `unreadable` (the item stays on the card, nothing sent). Also put the steps between `startRelease` and the outcome in a try that reverts on a throw, so no row is left `released` with nothing sent. Test: a read error leaves the item `held` | Medium. ✅ Dev, 2026-12-08: `isStillOpen` answers `{ open: 'unknown' }` on any read error except `PGRST116` (not found → `gone`). The route reverts and answers 503 `unreadable` (copy `held.unreadable`), never closing it. Every step between `startRelease` and the send is in a try that reverts on a throw; once the send was asked nothing is reverted (CR7-1). Tests: `route.test.ts` (read error, throw before the send), `releaseRechecksOpen.test.ts`. Not run |
| CR7-3 | `components/business-os/insight/HeldSendCard.tsx:119-121`, `NeedsYouCard.tsx` (the `onSettled` for held rows, `setTimeout(… 700)`) | **The owner must be able to read why nothing was sent (A2-R5 acceptance: "sends nothing and says why").** On `not_open:*` the card sets the reason and calls `onSettled`, which clears the row 700 ms later, before it can be read. Keep the reason on screen until the owner dismisses it, or for at least 5 s (the same for `not_held:*`). A successful Send may keep the short delay | Medium. ✅ Dev, 2026-12-08: `not_open:*`, `not_held:*` and `not_confirmed` put the card in a `closed` state that keeps the reason on screen with a "Got it" button (`held.dismiss`); only that button, or a successful press, calls `onSettled`. No timer clears a reason. Test: `components/business-os/insight/__tests__/heldCardKeepsTheReason.guard.test.ts`. Not run |

### Changes made by SA

| File | Change |
|---|---|
| `lib/business-os/translations/he.ts` (`held.fact.expires`) | `'לא יישלח ללא אישור עד'` read as "will not be sent without approval **until**", which implies it may go after the date. Now `'לא יישלח אם לא יאושר עד'` ("not sent unless approved by"), passive, so gender-neutral. No test pins the string |
| `lib/business-os/translations/es.ts` (`held.fact.expires`) | The same ambiguity. Now `'No se envía si no das el visto bueno antes del'`, which matches the English "Not sent unless you say so by". The owner still approves all `held.*` copy |

### Carried

| # | To | Item |
|---|---|---|
| C7-1 | Slice 8 (must be ruled before `HOLD_CHECKS` is filled) | A `rejected` or `expired` hold does not claim the entity: the claim RPC only counts `pass` / `owner` rows and `hold_status = 'held'`. Once slice 8's checks run, the next automatic run re-evaluates the same invoice or quote and holds it again, so an owner who said Don't send is asked again the next day. Nothing is sent, but it is nagging and inflates `dismissed` / `ignored` counts. Slice 8 decides: either the claim RPC treats a `rejected` / `expired` hold as a claim for the job's interval (a 20261145 function change, new migration), or the check itself skips an entity rejected inside the interval. SA leans to the RPC, so there is one dedupe |
| C7-2 | Phase B | S7-D10: record `enquiry_unanswered` age-outs. ✅ Done in slice 7 at the coordinator's instruction (Dev, 2026-12-08): `lib/business-os/reactions/ageOutEnquiries.ts`, the gap's own `ENQUIRY_UNANSWERED_DAYS`, `ENQUIRY_CONTACT_FILTER` and `ANSWERED_ACTIVITIES` (exported, not copied), keyed on the contact like the row's exposure, run after the reply age-out in the same cron; no meeting age-out. Reads: `CRMContactRepository.listEnquiriesCreatedBetween` (unscoped by design, read-only), `CRMActivityRepository.contactIdsWithActivities`, `SchedulingBookingRepository.contactIdsWithBookings` (user-scoped). Test `lib/business-os/reactions/__tests__/ageOutEnquiries.test.ts`; one-reader guard names the new writer. Not run |

### Optimisation suggestions (non-blocking)

- `route.ts:184`, `:207`: the `closeNotOpen` result is ignored. The repository logs a failure, but a log line in the route with the decision id would make a row stuck in `released` easy to find.
- `releaseHeldSend.ts:164`: an instalment hold whose origin is not the payment-reminder queue (or that has no `contact_id`) has Send offered but always fails with `not_releasable` after `startRelease`, then reverts. `canRelease` could take the decision's shape so the card does not offer it. It is unreachable in Phase A (only the reminder queue holds instalments).
- `HeldSendCard.tsx`: once in the editing state there is no way back to plain Send or out of editing. A Cancel would help.
- The card shows the amount stored at hold time, and a release sends the live amount (S7-D2). One line under the figure ("The amount sent is what is owed at the time") would remove a surprise after a part payment.
- `ageOutReplyWaits` does the same sweep every five minutes, and almost every run is all duplicates. Running it once an hour (for example only when the run's minute is under 5) would cut about 90% of its reads with no loss, given the 3-day lookback.
- `heldGroups` always returns `heldExpired` (count 0) and `fromGaps` objects, so `hashFacts` changes for every business on deploy day: one extra narration each, once. That is acceptable. Noting it so the cost spike is not a surprise.
- The route's `void auditHeldSend(...)` is non-blocking as CLAUDE.md asks. Since it never rejects, `await` (as the cron already does) would also protect it from a frozen function, at a few milliseconds' cost.

### Text-reading guards and tests QA must run

**G8 (no network) review.** SA traced the three code paths that now reach new repositories:
1. `loadHandlerFacts` → `clientSendDecisionRepository.listLiveHolds`. Every suite that mocks `ClientSendDecisionRepository` with a factory also mocks `loadHandlerFacts` (`preSendGate.test.ts`, `crossSender5b.test.ts`, `heldNotSentByAnyWorker.test.ts`), except `failOpenToOwner.test.ts`, which now stubs `listLiveHolds` and `supabaseServer`. `paidAfterReminder.test.ts` mocks the repository as `{}` but never reaches the gate.
2. `GAP_DEFINITIONS` → `heldForApproval` → `ClientSendDecisionRepository` and `crmContactRepository`. Every suite that runs `findGaps` for real mocks `supabaseServer`, or mocks `findGaps` itself (`buildBusinessState`, `measureDueInsights`). `everyGapCanSayItsName.guard` only imports the list.
3. The `lead-response` cron → `expireHeldSends` and `ageOutReplyWaits`. No suite invokes that route.

SA found no suite whose path now reaches the network unstubbed. The gate is the proof, so QA runs it.

Run: `lib/business-os/held/__tests__/` (8 files), `app/api/business-os/held-sends/[id]/__tests__/route.test.ts`, `lib/business-os/reactions/__tests__/ageOutReplyWaits.test.ts`, `supabase/migrations/__tests__/expire-held-sends.migration.test.ts`, `lib/business-os/jobs/__tests__/` (all, including `failOpenToOwner`, `preSendGate`, `everySenderPassesTheGate.guard`, `gateTenantIsolation*`), `lib/repositories/__tests__/oneWriterPerStore.guard.test.ts`, `lib/business-os/insight/learn/__tests__/oneReaderOfHistory.guard.test.ts`, `components/business-os/insight/__tests__/everyActionRecordsAReaction.guard.test.ts`, `lib/business-os/gaps/__tests__/` (all, including `everyGapCanSayItsName.guard` and `mostUrgent`), `lib/business-os/briefing/__tests__/` (all, including `hashFacts`, `isQuietDay`, `buildStatements`), `lib/audit/__tests__/eventAudience.test.ts`, `supabase/migrations/__tests__/migrationNumberUnique.guard.test.ts`, then the full suite once for G8.

### Code Approved for QA: **No, not until CR7-1 to CR7-3 are done.** It is then **Yes** without a second SA pass, if the changes stay within the descriptions above.

ENV-8 (apply 20261149) comes after the fixes and the user's diff approval, before merge: pre-check all `ok`, checker run once before the paste (all 8 FAIL), the user pastes, the checker shows all 8 `ok`, row 8 equal to `5759c9c8a8e500617c195ef947c2856e`. QA then runs §12's acceptance lines on the designated test account, never the chat eval account. Holds come from a test fixture that registers a check, since nothing holds in production until slice 8. Add three lines for QA: one each for CR7-1, CR7-2 and CR7-3 (an unconfirmed send is not re-offered; a read error leaves the item held; the not-open reason stays readable).

---

## SA Code Review — Slice 8

**Code Review by SA, 2026-12-08** (by reading only: no tsc, build or Jest, per the owner rule)
**Status:** 🔄 **Fix Required** (CR8-1 Medium, CR8-2 Low). Neither can send anything that slice 7 would not; CR8-1 closes a path where an unusual amount goes out unchecked. Migration 20261150 is **approved** and ENV-9 is cleared for the user at its stated point.

### What was checked

| Area | Result |
|---|---|
| Owner non-negotiables | ✅ Owner presses are recorded at step 1 and never reach a check (A3-R3). The advisor's invoice chase is refused at step 2 (`advisorStandsInForTheOwner` returns false for the timeline job `invoice_chase`), so it never reaches the checks (W-Q11). A failed read becomes `'unreadable'` inside `sendCheckFacts.ts`, never a throw, and the pure check turns it into a hold; a throw still defers (`checks_unavailable`). Nothing in the slice can send: every new branch holds or refuses. No LLM, no plugin name, no model in `sendChecks.ts` (A3-R7). The AI negative-message check is not started (out of scope, correct) |
| Scope of the checks (OQ-5) | ✅ `HOLD_CHECKS` names exactly `invoice_chase` and `quote_follow_up`. SA traced every `preSendGate(` call site: the only callers of those two jobs are `PaymentReminderService.ts:992`, `InsightActionDispatchService.ts:845` (`sendInvoiceChase`) and `ProposalSendService.ts:1260` (`sendQuoteReminder`); each passes `amount`, `currency` and the user-scoped `contactId`. `send_followup_nudge`'s `jobByDetector` maps to no money job, so no money check can fire without an amount. The lead jobs (`reply_to_enquiries`) have no check |
| Check 1 (A3-R4, W-Q13, OQ-6) | ✅ Same currency only, filtered twice (the read and `amountsInCurrency`); nothing summed or converted; `exchange_rates` not read. Fewer than 5 → `not_enough_history`; strictly over 2x the median → `amount_over_normal` (exactly 2x passes, as "over" says). 12 months by `paid_at`. ⚠️ The collection agent's statement names up to 10 invoices but the gate sees only the anchor's amount: CR8-1 |
| Check 2 (A3-R6) | ✅ `hasPaidBefore`: a paid or partly refunded invoice, or a `succeeded` payment (a full refund flips the transaction to `refunded`, a partial one stays `succeeded`, `PaymentRepository.ts:478-480`). A found answer stands if the other read failed; otherwise an error is an error. ⚠️ No contact on the message reads as `never_paid`: CR8-2 |
| Both reasons, one hold | ✅ Both checks always run; reasons deduplicated in a fixed order; one claim row. With C7-1 the next run inside the interval refuses `duplicate_within` instead of a second card |
| A3-R8 inputs | ✅ Pass, hold and the RPC's own `duplicate_within` refusal carry amount, currency, median, sample size, paid-before, `handler` / `handler_sender` (the job's owner) and `checks: 'run'`; the sender is its own column. Ownership refusals carry `checks: 'not_reached'`. The `resolver_unreadable` refusal did not, though the Dev note says it does: SA added it (below). A `checks_unavailable` deferral writes no row, as in slice 7 (a deferral is not a decision) |
| Repository reads | ✅ Both on `PaymentInvoiceRepository` (client injected), both `.eq('user_id', userId)`, `hasPaidBefore` also `.eq('contact_id', …)` on both tables; `limit(1000)` and `limit(1)`; `{ err }` logged; both sit **above** the `// Stripe webhook: … ⟨unscoped-by-design⟩` header (`PaymentRepository.ts` after `listPaidSince`), which is where the webhook section's guard requires an ordinary scoped read to live. Columns used (`amount`, `currency`, `status`, `paid_at`, `contact_id` on invoices; `contact_id`, `status` on transactions) are already read by existing methods of the same class |
| Tenant isolation (SR-12) | ✅ `userId` is the processed row's, `contactId` comes from each send function's own user-scoped read; no payload id reaches a read. The gate is not a new service-role write path |
| Migration 20261150 | ✅ One `BEGIN … COMMIT`. **Body diff computed by SA:** the 20261150 body is the 20261145 body plus exactly the five-line clause (two comment lines and the `OR (d.decision = 'hold' AND d.hold_status IN ('rejected','expired') AND (p_min_interval IS NULL OR coalesce(d.resolved_at, d.created_at) > now() - p_min_interval))` term), inside the same `p_decision IN ('pass','hold')` branch, after the same advisory lock. Signature, return shape, `SECURITY DEFINER`, `SET search_path = public, pg_temp` unchanged; `REVOKE … FROM PUBLIC, anon, authenticated` and `GRANT … TO service_role` repeated after the replace. "SECURITY DEFINER" appears only as the clause, never inside a quoted string (the post-condition says "prosecdef"). Lock semantics unchanged. Post-condition refuses a missing table, a missing `resolved_at`, a non-definer function, a body without the rule (the 20261145 body has no `rejected`, so it is a real test) or a client grant. Number unique in the folder and across every remote branch |
| Rollback / pre-check / checker | ✅ **Rollback body recomputed by SA: identical to the 20261145 body** (and the comment text matches 20261145 too). **md5 pins recomputed by SA** from the files (prosrc = the text between the `$claim$` markers, carriage returns stripped): 20261145 = `a9b2acdf150bc03d75c8f0d74ac1fb38` (pre-check row 2), 20261150 = `d598fdd1e1c7d19407ce36d4a08df457` (checker row 8). Pre-check and checker are one read-only `WITH … SELECT` each, catalog facts only, 6 and 8 rows. Checker rows 5 and 8 FAIL on the pre-apply state, so it can fail. The 20261145 checker has no md5 row (positions only), so it stays all `ok` after the apply. LF pinned in `.gitattributes` for all four files; line 2 untouched; no CR in any of them |
| Timing | ✅ Case 1: same signature and shape; it only refuses repeats of a declined hold, and before slice 8 nothing is held, so deployed code is unaffected. **Before merge**, after the CR8 fixes and the user's diff approval (ENV-9) |
| Copy | ✅ en/he/es, 5 keys each, no em dash, Hebrew passive or impersonal (no addressee gender). Wording notes for the owner below |
| Pino, TS, dead code | ✅ `createLogger`, `{ err }`, 0 `console.*` in touched files. No `any` in product code. `holdReasonsFor` kept for slice 7 callers. The testing helpers use `jest` globals like the existing `passingGate.ts` |
| G8 (no network) | ✅ SA traced every suite that imports the gate: the only ones that drive a money job past step 2 (`preSendGate`, `perSenderHolds`, `bothReasons`, `currencyNeverMixed`, `inputsStored`, `rejectedHoldNotReHeld`, `heldNotSentByAnyWorker`) stub `../holdChecks` or `sendCheckFacts`. `crossSender5b` drives the real gate for non-money jobs only. Every suite that reaches a money send function mocks `preSendGate`. The repository test injects its client; `supabaseServer` is built from the Jest env stubs at import and never called |
| Skills | `tenant-isolation-guard` ✅; `supabase-ops` ✅; `new-repository` ✅ (`RepositoryResult` shape, `user_id`); `durable-queue-drain`: no drain changed; `bos-llm-call-standards`: no AI call; `business-os-entitlements`: no import from that module; `env-change-protocol`: ENV-9 has a before-state (pre-check md5), a failing probe (checker rows 5, 8), placement and an undo |

### Rulings on S8-D1 to S8-D7

| # | Ruling |
|---|---|
| S8-D1 | **Accepted.** A read that fails holds `check_unreadable`; a throw defers. This is the coordinator's rule and the right split: a persistent read fault deferred forever would be silent, a hold is seen and expires with nothing sent. Cost accepted: a database blip during one drain can turn that run's money chasers into cards. Missing amount or currency is the same case. The "no client" half is changed by CR8-2 |
| S8-D2 | **Accepted, reading of A3-R8 confirmed.** A3-R8 exists to calibrate the checks (Phase C). An ownership or resolver refusal is a send that was never this sender's to make; recording what the checks would have said there costs two reads on the largest share of rows and calibrates nothing. Those rows carry amount, currency, the sender and (where known) the job's owner, plus `checks: 'not_reached'`, so the gap is explicit. Do not move the checks before step 2 |
| S8-D3 | **Accepted**, subject to the owner's copy approval (notes below) |
| S8-D4 | **Accepted.** `succeeded` payments and `paid` / `partially_refunded` invoices; a fully refunded payment does not count. Stricter (more is held), never looser. Adding `refunded` is the owner's call, not needed for Phase A |
| S8-D5 | **Accepted.** The gate decides; the send-function paths for a held verdict were proven in slice 7. The source assertion that each money send function passes amount, currency and contact is the right guard |
| S8-D6 | **Accepted.** Upper-casing compares spellings of one code; it never lets another currency in. A non-ISO stored value (for example a symbol) reads as no currency and holds `check_unreadable`, which fails toward the owner |
| S8-D7 | **Accepted, and correct.** Counting from the hold would re-hold every expired invoice at once, since the expiry (3 days) is past the invoice interval (40 h). `resolved_at` is set by `reject`, `expire_held_sends` and every other transition; a release that reverts to `held` clears it. `coalesce(…, created_at)` only matters for a row no path produces |

### Required changes

| # | Where | Change | Priority |
|---|---|---|---|
| CR8-1 | `lib/services/InsightActionDispatchService.ts:852` (gate input), `:785` (`items`); `lib/business-os/jobs/holdChecks.ts:44` (`HoldCheckInput`), `:74`; `lib/business-os/jobs/sendChecks.ts:113` | **Check 1 must see every amount the message asks for.** The collection agent's statement (`!askedByAPerson`) names up to 10 invoices, but the gate gets only the anchor's `amount`. A ₪400 anchor with a ₪5,000 sibling passes check 1 and the ₪5,000 goes out unchecked, which is what A3-R4 exists to stop. Fix: hand the gate every named amount (`amounts: { amount, currency }[]`, the anchor first), evaluate each against the median of **its own** currency, hold `amount_over_normal` if any one trips (and `not_enough_history` / `check_unreadable` by the same rules per currency). **Never sum** the items, not even within one currency, so that the rule stays "an unusual invoice" and no cross-currency figure ever exists. Store the largest compared amount and its currency in `inputs.amount` / `inputs.currency` (so the card's "usual" sits beside the matching figure), plus `invoices_named`. One test: a statement whose sibling is over 2x is held; one whose items are all normal passes; a mixed-currency statement compares each with its own currency. **Alternative:** the owner accepts in writing that Phase A checks the anchor invoice only; then record `invoices_named` in inputs and say so on the card | Medium . ✅ Dev, 2026-12-08 (the fix, not the alternative): `PreSendGateInput.amounts` / `HoldCheckInput.amounts`; `sendInvoiceChase` hands the gate every statement row (`statementRows`, anchor first, currency from the row, not the `items` default). `evaluateMoneyChecks` checks each amount against the median of its own currency, never sums; holds if any one trips (`not_enough_history` / `check_unreadable` per currency by the same rules). Inputs: the tripped amount furthest above its own median (a ratio, so no two currencies are compared), else the anchor, plus `invoices_named`. The loader reads each named currency on its own. Tests: `sendChecks.test.ts` (₪400 + ₪5,000 sibling held; two ₪600 never summed; mixed currencies each against their own; thin sibling currency), `perSenderHolds.test.ts` (the same through the gate, plus a source pin on `amounts: statementRows.map(`), `sendCheckFacts.test.ts`. Not run |
| CR8-2 | `lib/business-os/jobs/sendChecks.ts:139-141`; test `lib/business-os/jobs/__tests__/sendChecks.test.ts:126` | **No client on the message is `check_unreadable`, not `never_paid`.** It still holds (S8-D1), but the card would tell the owner "This client hasn't paid you before" about a client nobody looked up, which may be false (an instalment reminder row without `contact_id`). Change the `paidBefore === null` branch to push `check_unreadable` (once), keep `paid_before: null` in inputs, and update the one test | Low . ✅ Dev, 2026-12-08: `paidBefore === null` pushes `check_unreadable` once; `paid_before: null` kept. Test updated (`sendChecks.test.ts`) plus `sendCheckFacts.test.ts` (no client: not `never_paid`, paid-before not read). Not run |

### Changes made by SA

| File | Change |
|---|---|
| `lib/business-os/jobs/preSendGate.ts:297-298` | The `resolver_unreadable` refusal now records `checks: 'not_reached'` beside `read_state`, as S8-D2 and the Dev note describe. No test asserts that row's exact inputs (`preSendGate.test.ts:184` checks verdict, reasons and decision only) |

### Pilot impact (R-6), checked against the owner's decisions

Early in the pilot almost every automatic money chaser will be held: every business with under 5 paid invoices **in that currency in the last 12 months** holds every invoice and quote chaser (OQ-6), and every client with no paid invoice or succeeded payment is held (A3-R6), which covers nearly every quote follow-up to a prospect. This matches OQ-5 (never-paid applies to money messages, not the first lead reply, which is untouched) and OQ-6 (hold, not pass) exactly. Two consequences the owner should know before the week-2 review: (1) a business whose clients pay through booking checkout rather than invoices never reaches 5 paid invoices, so its invoice chasers are held for as long as that stays true; (2) invoices marked paid without a `paid_at`, or paid more than 12 months ago, do not count toward the 5. Both fail toward the owner and are owner-decided; neither is a defect.

### Copy notes for the owner's approval (non-blocking)

- `held.reason.not_enough_history` (en/he/es): the owner may have many paid invoices older than a year and read "fewer than 5 paid invoices" as wrong. Suggest adding the window: "Not enough history yet: fewer than {count} invoices paid in this currency in the last 12 months." (he: "…פחות מ-{count} חשבוניות ששולמו במטבע הזה ב-12 החודשים האחרונים."; es: "…menos de {count} facturas pagadas en esta moneda en los últimos 12 meses.")
- `held.reason.amount_over_normal_usual` (en/es): "More than twice what you usually charge (₪500)." can be read as if ₪500 were this message's amount. Suggest "More than twice your usual amount of {usual}." (es: "Más del doble de tu importe habitual de {usual}."). The Hebrew ("…מהסכום הרגיל ({usual})") already reads as the usual amount.
- On a quote follow-up the comparison is with paid **invoices** (W-Q13); "what you usually charge" covers that honestly.

### Carried

None new. C7-1 is closed by 20261150 once ENV-9 runs.

### Optimisation suggestions (non-blocking)

- Every checked send reads up to 1,000 paid-invoice rows; a reminder drain or an agent run that processes many invoices of one business repeats the same read. A per-run memo of `listPaidAmounts` by `(userId, currency)` would cut that to one read per currency per run.
- The checks run before the claim, so a send that will be refused `duplicate_within` still costs the two reads. Accepted in slice 7 for the one-row rule; the memo above makes it cheap.
- Confirm in QA that `payment_invoices` has an index serving `user_id, status, paid_at` (read-only `pg_indexes` query); the history read relies on it.
- `listPaidAmounts` keeps `Number(row.amount)` as NaN for a bad value and lets the pure check drop it, while `listPaidSince` maps it to 0. The new behaviour is the right one (a 0 would lower the median); worth a one-line comment so nobody "aligns" it.

### Text-reading guards and tests QA must run

`lib/business-os/jobs/__tests__/` (all, including the six new suites, `preSendGate`, `everySenderPassesTheGate.guard`, `gateTenantIsolation*`, `failOpenToOwner`), `lib/business-os/held/__tests__/` (all, including `heldReasonCopy`, `heldNotSentByAnyWorker`, `heldItem`), `lib/repositories/__tests__/PaymentInvoiceRepository.sendChecks.test.ts` and `PaymentInvoiceRepository.webhook.test.ts` (the section guard), `supabase/migrations/__tests__/claim-declined-holds.migration.test.ts`, `client-send-decisions` migration test, `migrationNumberUnique.guard.test.ts`, `lib/business-os/gaps/__tests__/` (presenter), the bypass guard (8.6), then the full suite once for G8.

### Code Approved for QA: **No, not until CR8-1 (or the owner's written alternative) and CR8-2 are done.** It is then **Yes** without a second SA pass, if the changes stay within the descriptions above.

ENV-9 (apply 20261150) comes after the fixes and the user's diff approval, before merge: pre-check 6 rows all `ok` (row 2 = the 20261145 md5); checker run once before the paste with rows 5 and 8 `FAIL` and the rest `ok`; the user pastes only the migration; the checker shows all 8 `ok` with row 8 = `d598fdd1e1c7d19407ce36d4a08df457`; the 20261145 checker is still all `ok`; advisors before and after. QA then runs §13's acceptance on the designated test account, never the chat eval account, plus one line each for CR8-1 (a statement with an unusual sibling is held) and C7-1 (a rejected hold is not re-held on the next run).

---

## SA Review Notes

**Reviewed by SA, 2026-12-07**
**Status:** ✅ Approved, with required changes SR-1 to SR-14 (see [SA Workplan Review](#sa-workplan-review))

### Comments
1. All 14 §15 questions and the Developer's six points are ruled in the SA Workplan Review. [SA: resolved]
2. SR-1 to SR-14 are required. Each must be in its slice's task list before that slice's code starts. [SA: pending, Dev]
3. Slice 1 code review: Approved with changes. CR-1, a unique tie-break on the paged history read, was made by SA. D-1 to D-7 are accepted, and D-3's 3-reaction floor is carried to slice 6, task 6.7. See [SA Code Review — Slice 1](#sa-code-review--slice-1). [SA: resolved]
4. Slice 3 code review: Approved with changes. CR3-1, made by SA: one plan-refresh write (`install.ts` `refreshPlan` delegates to `planRefresh.ts` `refreshOneInstall`), with the guard test following it. S3-2 is overruled and S3-1 and S3-3 to S3-11 are accepted. The plugin JSON was re-generated, is byte-identical to the tree and is purely additive. See [SA Code Review — Slice 3](#sa-code-review--slice-3). [SA: resolved]
5. Slice 2 code review: Approved with changes. CR2-1 (a misplaced JSDoc in the advisor card) and CR2-2 (gender-neutral Hebrew in the briefing's `awaitingPayment`) were made by SA. S2-D1 to S2-D11 are accepted. S2-D11: the agent install on a cash card is not a per-invoice chase. S2-D9 and S2-D10 are carried to slice 4's resolver. Task 2.10 is closed (0 rows). ENV-1 waits for diff approval and for pre-check rows 5 and 6 to read 0. See [SA Code Review — Slice 2](#sa-code-review--slice-2). [SA: resolved]
6. Slice 4 code review: Approved with one required change, CR4-1 (Dev): the advisor card's "an agent is handling this" must follow the resolver, so the S2-D10 state no longer reads as handled. S4-D1 to S4-D10 are accepted, with conditions on S4-D1, S4-D4, S4-D6 and S4-D9. N-1 to N-6 are ruled by job: a send that does a `JobId` job enters the gate as an `owner` row, and a pure notice of the owner's act goes to the allow-list. SA finding N-7 (side-effect sends through `BookingLifecycleService` and the non-`send` booking verbs) goes to 5a. The detect cron's coverage read moves in 5a (C4-2). C4-1 to C4-5 are carried to 5a. See [SA Code Review — Slice 4](#sa-code-review--slice-4). [SA: pending re-check, Dev CR4-1 done]
7. Slice 5a code review: Approved with three required changes. CR5a-1: the pass-through test gate must refuse advisor senders, and the drain tests that assert advisor invoice chases are sent move onto an ungated row kind. CR5a-2: the OQ-14 rule applies at send time only while the contact is still a stranger, or the owner rules "forever". CR5a-3: the bypass guard names `resendProposal` as a 5b function. S5a-D1 to D16 are ruled: D4 (run identity through the plugin path) is approved as a new pattern with conditions, D8 (editing the applied idempotent 20260916 array) is accepted, D13 goes to 5b, and D14 is not accepted (CR5a-1). The `owner_only` comment in `jobs.ts` was fixed by SA. See [SA Code Review — Slice 5a](#sa-code-review--slice-5a). [SA: pending, Dev CR5a-1 to CR5a-3]
8. Slice 5b code review: Fix Required, two changes for Dev. CR5b-1: the confirmation resend (N-2, S-21) gets its own `owner_only` job, `booking_confirmation`, and supersedes nothing, so it no longer stops the standing meeting reminder (S5b-D6, which corrects SA's own N-2 ruling). CR5b-2: a booking's first intake request is `intake_first_request` (`owner_only`), chosen inside `sendIntakeFormRequest` from `intake_sent_at`, so an owner-made booking keeps its day-before reminder; the owner may instead accept the reduction as V5b-1. S5b-D1 to D11 ruled: D1, D2, D3 (keep the 30-day floor), D4, D5 (approved, pinned to the client routes), D7 to D11 accepted. SA hardened the bypass guard (closure gate calls, a `GATED_VIA` check that can fail, the `client:own_action` pin) and listed the 5b hunks of the shared files. See [SA Code Review — Slice 5b](#sa-code-review--slice-5b). [SA: pending, Dev CR5b-1, CR5b-2]
9. Slice 6 code review: Fix Required, one change for Dev. CR6-1: the exposure and the reaction on one Needs-you row must carry the same `recommendation_type` (A1-R2): one per-row action function shared by the card and the gaps GET, `none:<gapId>` for action-less rows, the queued-reply press names its row's action, and the exposure payload cannot fail the GET. S6-D1 to D9 ruled: D1 (plain UNIQUE + CHECK) accepted, D2 accepted, D3 accepted with the opaque-key condition, D5 accepted with a per-route-family QA line, D6 carried as C6-1 (slice 7), D7 accepted with a condition, D9 copy tense for the owner. SA: an unresolvable stored timezone hides for 24 h, the hide refusal shows translated copy, and a comment in the gaps GET was moved back. Release: 5b and 6 as two PRs, 5b first. See [SA Code Review — Slice 6](#sa-code-review--slice-6). [SA: pending, Dev CR6-1]

### Adjusted items (marked by SA)
- §2.2, §3.3, §3.4, §3.6, §4, §5 (20261146, 20261148, M-1, M-2, M-3), slice 1 file table, §14 ENV-5 to ENV-7, risk R-7: updated in place, marked "(SA)".

### Approval
[x] Workplan approved with the changes above. Proceed to implementation slice by slice. Code review per slice.

---

## QA Testing Report

[QA will populate this section]

---

## Commit Info

[RM will populate this section]

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-08 | Slice 8: CR8-1, CR8-2, copy and the owner's history decision (Dev) | Every amount a statement names is checked against its own currency's median, never summed; no client holds `check_unreadable`; SA's en/es copy and the coordinator's Hebrew for the usual-amount line; the amount check's history counts paid invoices and succeeded payments in the same currency over 12 months, a payment that settled a counted invoice once (`listSucceededAmounts`, `combinePaidHistory`); requirement OQ-6 recorded. Tests written, not run |
| 2026-12-08 | SA code review, slice 8: Fix Required (CR8-1, CR8-2) | Reviewed by reading only (no runs). Confirmed: checks only on `invoice_chase` / `quote_follow_up` (every gate call site traced), owner never checked, advisor chase refused before the checks, same-currency median never summed or converted, unreadable facts hold, a throw defers, A3-R8 inputs on pass, hold and duplicate refusal, reads user-scoped, capped and above the webhook section, G8 traced. 20261150: body = 20261145 plus one clause (diffed by SA), rollback body identical to 20261145, md5 pins `a9b2acdf…` / `d598fdd1…` recomputed, checker rows 5 and 8 fail before, no definer text in strings, lock unchanged, before merge (ENV-9 cleared). S8-D1 to D7 accepted (D2 reading of A3-R8 confirmed). CR8-1: the collection agent's statement must check every named amount, each in its own currency, never summed (or the owner accepts anchor-only in writing). CR8-2: no client is `check_unreadable`, not `never_paid`. SA added `checks: 'not_reached'` to the `resolver_unreadable` row. Pilot impact matches OQ-5 / OQ-6; two copy suggestions for the owner |
| 2026-12-08 | Slice 8 code complete (Dev) | The two A3 checks fill `HOLD_CHECKS` for the money jobs only: amount over 2x the median of paid invoices in the same currency (12 months), under 5 paid in that currency holds `not_enough_history` (OQ-6), a client who never paid holds `never_paid` (money jobs only, OQ-5); both reasons on one hold; unreadable facts hold `check_unreadable`; inputs stored on every decision (S8-D2). C7-1 first: migration 20261150 makes a rejected or expired hold claim for the job's interval from its answer. Held card reason copy en/he/es with the usual amount. Tests written, not run. Migration not applied. Deviations S8-D1 to S8-D7 for SA |
| 2026-12-08 | SA code review, slice 7: Fix Required (CR7-1 to CR7-3) | Reviewed by reading only (no runs). Confirmed: the hold is the decision row with one conditional path out of `held`; approvals only in the app; silence never sends (release refused after `expires_at`, expiry sends nothing and records one `ignored` reaction); nothing holds in slice 7; tenant isolation on the route (`findById(id, user.id)` before any write); owner note escaped; cron time-boxed; expired items marked briefed only after the email went. 20261149: SKIP LOCKED claim, ON CONFLICT inferred on the 20261147 index, revoke/grant, no definer text in strings, the checker FAILs before the apply, md5 `5759c9c8…` recomputed by SA, before merge. S7-D1 to D14 ruled (D8: cannot double-send, because the claim RPC refuses on the same key; D10: `enquiry_unanswered` before Phase B). CR7-1 revert only on a definite failure; CR7-2 a read error is not "no longer open"; CR7-3 the not-open reason stays readable. SA fixed the he/es `held.fact.expires` copy. C7-1 carried to slice 8: a rejected hold is re-held the next run. G8 traced: no unstubbed network path found |
| 2026-12-08 | Slice 7: CR7-1 to CR7-3 and C7-2 done (Dev) | A release reverts to held only on a definite failure; an unconfirmed outcome stays released and answers `not_confirmed`, so nothing can go twice. A read error on the open re-check reverts and answers 503, and a throw before the send reverts. The held card keeps a "not sent, because" reason until dismissed. Enquiry age-out recorded (S7-D10 ruling). New copy en/he/es: `held.notConfirmed`, `held.unreadable`, `held.dismiss`. SA's `held.fact.expires` edits kept. Tests written, not run |
| 2026-12-08 | Slice 7 code complete (Dev) | The hold is the decision row: the gate can hold (empty check slot for slice 8), a held send is never sent and an agent run that held one succeeds; `held_for_approval` in Needs-you (own card: Send, Edit and send, Don't send, expired copy) and in the briefing (named once, then marked briefed); one release path through the job's own send function as the owner; expiry by one SKIP LOCKED RPC (20261149) in the existing lead-response cron with one `ignored` reaction each; A1-R11 age-out; resolver reads live holds; four audit events; C6-1. Tests written, not run. Migration not applied. Deviations S7-D1 to S7-D14 for SA |
| 2026-12-08 | Slice 6: CR6-1 done (Dev) | One per-row action rule (`rowActionFor`) for the card and the gaps GET, so a row's exposure and its reactions carry one recommendation type; action-less rows are `none:<gapId>`; the exposure write cannot fail the GET. D9 copy in the future tense (en/he/es). Test written, not run |
| 2026-12-08 | SA code review, slice 6: Fix Required (CR6-1) | Reviewed by reading only (no runs). Confirmed: one store (`owner_insight_history` widened) with one writer and one interpreter; every inventory route records once after success, awaited and never failing the action, and only for a Needs-you press (SR-9); Needs-you never re-ranked; nothing sent changes; tenant isolation on every write. 20261147: idempotent, every CHECK holds on existing rows, SR-2 CHECK, rollback refuses once reaction rows exist, the checker can fail on rows 1 to 15; 20261148: a clean generator bump chained on 20261146, pins recomputed (sha256, md5 `e3b89a20...`). CR6-1: exposure and reaction types must match per row (A1-R2). S6-D1 to D9 ruled (D3 and D7 with conditions; D6 carried as C6-1). SA: 24 h on an unresolvable timezone, translated hide refusal, a comment moved. Release advice: two PRs, 5b first, with a mechanical staging check |
| 2026-12-08 | Slice 6 code complete (Dev) | `owner_insight_history` widened as the one reaction store (20261147, rollback refuses once reaction rows exist) and the required generated 20261148; every Needs-you press records one reaction server-side through one helper, only from Needs-you (SR-9), creating sender carried; "Not now" with `hidden_until` (next business-local day, 24 h when NULL); W-Q10 exposures; `learnAttention.byType` with both runs; advisor-only ranking with the 3-reaction floor on new reactions (D-3 as ruled). Tests written, not run. Migrations not applied. Deviations S6-D1 to S6-D9 for SA |
| 2026-12-08 | Slice 5b: CR5b-1 and CR5b-2 done (Dev) | The confirmation resend (N-2, S-21) is its own `owner_only` job `booking_confirmation` with no supersede, so it never blocks or closes the meeting reminder; a booking's first intake request is `intake_first_request` (`owner_only`), picked inside `sendIntakeFormRequest` from `intake_sent_at`, so an owner booking for tomorrow keeps its day-before reminder. Tests for both QA lines. Not run |
| 2026-12-08 | SA code review, slice 5b: Fix Required (CR5b-1, CR5b-2) | Reviewed by reading only (no runs). Confirmed: one gate inside each job's shared send function with a required sender; `whoHandles` the single answer (D2 claimant only picks among the job's own senders); owner presses recorded, never refused, superseding after success; deferrals send, close and spend nothing; tenant isolation incl. the `sendPortalDoor` named-booking fix; both temporary bypass lists empty and asserted empty. CR5b-1: confirmation resend → new `owner_only` job `booking_confirmation`, no supersede (S5b-D6, corrects SA's N-2 ruling). CR5b-2: first intake request → new `owner_only` job `intake_first_request`, chosen from `intake_sent_at` inside `sendIntakeFormRequest`. D3: the 30-day nudge floor stays (recorded in the module doc). D5 approved and pinned. SA: guard `gateCall` for closure gates, `viaFailures` with failing fixtures, `client:own_action` pin; a comment moved back in `LeadBookingLinkService`; S-21, N-2 and N-3 annotated. 5b hunks of `payments/refunds/route.ts` and the translation files listed for the release step |
| 2026-12-08 | Slice 5b code complete (Dev) | Every other client sender through the one gate with a required sender (S-13 to S-33, N-2 to N-7, S-43); both temporary bypass-guard lists empty and asserted empty; owner presses recorded and supersede after success; deferrals unstamped and attempt-free; F-3 honesty, F-5, D15, D16; team card skipped count (en/he/es). No migration. Tests written, not run. Deviations S5b-D1 to S5b-D11 for SA |
| 2026-12-08 | Slice 5a: CR5a-1 to CR5a-3 done (Dev) | Test gate refuses advisor senders and the drain tests moved onto `booking_reminder` rows, with a W-Q11 skipped case; OQ-14 refusal applies at send time only while the contact is still a stranger (`stillAStranger`: written to, booked or paid makes them known), tested both sides; `resendProposal` named as a 5b function in the bypass guard. Tests written, not run |
| 2026-12-08 | SA code review, slice 5a: Approved with three required changes | Reviewed by reading only (no runs). Confirmed: one gate inside each shared send function with a required sender; `whoHandles` is the only ownership answer; one claim keyed on (user, job, entity) under an advisory lock is the cross-queue dedupe; owner presses are recorded, never refused, and supersede after success; `send_failed_at` is set only on a definite rejection; deferrals give the attempt back in all three queues. 20261145 is lock-safe and tenant-safe: RLS owner SELECT only, service-role writes, a definer RPC revoked from client roles. The checkers can fail. 20261146 is a clean generator bump. Rulings on S5a-D1 to D16: D4 run identity approved as a new pattern with conditions, D8 accepted, D13 goes to 5b, D14 not accepted. CR5a-1 (the test gate must refuse advisor senders), CR5a-2 (the OQ-14 rule applies only while the contact is a stranger, or the owner rules otherwise), CR5a-3 (the guard names `resendProposal`). SA fixed the `owner_only` comment in `jobs.ts`. `StepExecutor.ts` has 27 `console.*` (flagged). QA after the three changes |
| 2026-12-08 | Slice 5a code complete (Dev) | One store (`client_send_decisions`, 20261145), one writer (`claim_client_send`), one gate (`preSendGate`) inside the money and quote send functions (S-1 to S-12, N-1) with a required `sender`. Owner presses recorded and supersede after success; definite failures release the claim; unreadable answers defer without spending an attempt. C4-1 to C4-5, N-7 declaration and guard, the `recordManualSend` order fix, and owner addition 5a-X (email enquiries on Needs-you, owner only, OQ-14). Generated 20261146. Tests written, not run. Migrations not applied. Deviations S5a-D1 to S5a-D16 for SA |
| 2026-12-08 | Slice 4b code complete (Dev): receptionist note and draft | Owner fix shipped with slice 4. The client-reply card shows the agent's own note under the generic verdict. Receptionist prompt (Gmail and Outlook, identical): no gender guessing, first person as the owner, a general "what do you offer" question is drafted from the service list. Stray service link traced to the card's "Add a link" caret, fixed in `MailReplyBox`. Gender-neutral Hebrew on the suggested-reply lines. Three test files written, not run. Post-deploy: refresh the test account's plan only |
| 2026-12-07 | SA code review, slice 4: Approved with one required change | Reviewed by reading only (no runs). Confirmed one system per job: `jobId` is on the three existing registries plus the SR-13 action map, with no fourth registry. `coversProcess` has no reader left. One pure resolver, `whoHandles`, is fed by one user-scoped batched loader and read by the gaps route (Needs-you rows and the advisor's `handlers`), `findGaps` (the briefing) and `BusinessState`. Display fails open to the owner. The J-R9 guard reads the registries and the plan JSON, and six fixtures prove it can fail. No send path changed. S4-D1 to S4-D10 accepted. CR4-1 (Dev): the advisor card's handling banner must follow the resolver (the S2-D10 false "handled"). N-1 to N-6 ruled by job (`owner` row vs allow-list). New finding N-7: side-effect sends through `BookingLifecycleService` and the non-`send` booking verbs. The detect cron coverage read and the team card are carried to 5a (C4-1 to C4-5). QA after CR4-1 |
| 2026-12-07 | Slice 4 code complete (Dev) | One job id on every existing sender entry (`jobId` on chasers, agents, processes; one Needs-you action map), `coversProcess` removed, one pure resolver (`whoHandles`) fed by one batched loader (`loadHandlerFacts`), read by the gaps route (Needs-you rows and the advisor's `handlers`), `findGaps` (the briefing) and `buildBusinessState`. J-R6 on the advisor card; S2-D9 and S2-D10 covered; display fails open to the owner. No send path changed. Seven test files written, not run. Deviations S4-D1 to S4-D10 for SA code review |
| 2026-12-07 | SA code review, slice 2: Approved with changes | Reviewed by reading only (no runs). 20261144, its rollback, pre-check and checker meet `supabase-ops`: number unique, add-then-flip in one transaction, paste-safe, LF pinned, checker gates read FAIL before the apply. Failing closed without the columns is accepted, because the apply comes before merge. An unreadable switch sends nothing this run and loses nothing after the apply. `listUserIdsWithSwitchOn` is unscoped by design and documented. The 409 is on both writers, snooze is bounded, F-1 is fixed, and W-Q11 is consistent with slice 5a. S2-D1 to S2-D11 are accepted. S2-D11: installing the collection agent is not a per-invoice chase. S2-D9 and S2-D10 are carried to slice 4. CR2-1 (JSDoc placement) and CR2-2 (gender-neutral Hebrew `awaitingPayment`) were made by SA. Task 2.10 closed: 0 `insight_automations` rows. Code approved for QA |
| 2026-12-07 | SA code review, slice 3: Approved with changes | Reviewed by reading, plus one re-run of the plugin generator: its output is byte-identical to the tree, with 0 removals or narrowings against `HEAD` and 126 additions (the new action and catalog fields that were never generated). S3-2 is overruled. CR3-1, made by SA: `install.ts` `refreshPlan` now delegates its write to `planRefresh.ts` `refreshOneInstall`, which also returns the error, so there is one plan-refresh definition. `aCorrectedPlanReachesRunningAgents.guard.test.ts` now follows the delegation. S3-1 and S3-3 to S3-11 are accepted, and S3-1's known-person limit is recorded. Tenant isolation, SR-10, the hypotheses pause, entitlements and translations were checked. Code approved for QA |
| 2026-12-07 | SA code review, slice 1: Approved with changes | Reviewed by reading only (no runs). D-1 to D-7 accepted: verdicts are counted once per insight, dismissed control-group rows are excluded, and the window is 90 days. The 3-reaction floor is deferred to slice 6, task 6.7. CR-1, made by SA: the paged `listSince` now tie-breaks on `id`, so a page edge cannot repeat or drop rows. Code approved for QA |
| 2026-12-07 | Slice 1 code complete (Dev) | One reader of owner history: `OwnerReactionRepository` (`listSince`, `logInsightAction`), `learnAttention` through it with a 90-day window and one snooze rule, prioritizer reads only `state.learned` (history, outcomes, concerns incl. stated priorities), R-6 outcome shift, `logHistory` delegates and stays awaited (SR-4), `runForAllUsers` removed. Five test files written, not run. Deviations D-1 to D-7 for SA code review |
| 2026-12-07 | SA workplan review: Approved with changes | Ruled all 14 §15 questions and the Developer's six points. Confirmed 20261144-20261149 free and timed. Slice 5 split into 5a and 5b. 14 required changes, among them: held-send reactions carry `gap_id`, or a cascade delete fails the `num_nonnulls` CHECK; the owner path supersedes only after success; `send_failed_at` replaces a `hold_status` value; a business with no profile row reads as off for the OQ-15 switches; one Needs-you action map; the gate takes only user-scoped entities; the refresh script maps each row to its own plan. Advisor `chase_invoice` is refused at enqueue and at the gate. Generated cleanup migrations apply right after the deploy is Ready |
| 2026-12-07 | Created | Workplan for Phase A in the SA's eight slices: files checked against the tree, migrations 20261144 to 20261149 reserved, the five items the SA approval asked for (sender list, `recordManualSend` on conflict, edit scope, `state.learned` in the detect cron, A4 deployed-agent refresh), 14 questions for SA including four contradictions in the requirement |

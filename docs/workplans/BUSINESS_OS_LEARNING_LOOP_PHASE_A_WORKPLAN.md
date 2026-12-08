# Workplan: Business OS Learning Loop, Phase A

> **Last Updated**: 2026-12-07

**Developer:** Dev
**Requirement:** [BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md) (SA review: Approved with changes, 2026-12-07)
**Date:** 2026-12-07
**Status:** SA workplan review done: Approved with changes (see [SA Workplan Review](#sa-workplan-review)). Slice 1: Code Complete, awaiting SA code review (see [Slice 1 implementation notes](#slice-1-implementation-notes)); slices 2 to 8 not started. Slice 4: Code Complete, awaiting SA code review (see [Slice 4 implementation notes](#slice-4-implementation-notes))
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
| S-21 | `bookings.resend_confirmation` from an agent run | any agent plan | `booking_reminder` | `agent:<id>` | none |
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
- ⬜ 5.1 SA rules W-Q5, W-Q8, W-Q9, W-Q14
- ⬜ 5.2 Migration 20261145 + rollback + pre-check + checker + text test
- ⬜ 5.3 Run the cleanup generator → 20261146 + rollback + checker
- ⬜ 5.4 Purge descriptor and `businessOwnedTables` entry
- ⬜ 5.5 `ClientSendDecisionRepository` + tests
- ⬜ 5.6 `preSendGate` + tests (order, claim, owner supersede, unreadable defer)
- ⬜ 5.7 Gate in every §2.1 function with the required `sender` argument
- ⬜ 5.8 Owner routes record `owner` and supersede; `LeadResponseRepository.supersedePending` and `PaymentReminderRepository.supersedePending`
- ⬜ 5.9 `followupNudge` private check replaced by the gate (OQ-2)
- ⬜ 5.10 F-2 windows from `senderOrder`; F-3 interval claim and `alreadySent` honesty; F-5
- ⬜ 5.11 Agent outcomes as data; run reports count skipped as success; admin `skipped` label
- ⬜ 5.12 Grep shipped plans for send-output field reads; plan JSON change and ENV-6 if any
- ⬜ 5.13 Bypass guard and store guard with failing fixtures
- ⬜ 5.14 Cross-sender integration tests (invoice, quote, lead, quiet clients, abandoned, booking reminder, intake); tenant tests
- ⬜ 5.15 Translations en/he/es
- ⬜ 5.16 ENV-5

### Slice 6
- ⬜ 6.1 Confirm the A1-R5 inventory (including the stage-complete route)
- ⬜ 6.2 SA rules W-Q6 and W-Q10
- ⬜ 6.3 Migration 20261147 + rollback + pre-check + checker + text test; generator run (20261148 or release the number)
- ⬜ 6.4 `OwnerReactionRepository` write methods + tests
- ⬜ 6.5 Reaction write in every inventory route, non-blocking, creating sender set
- ⬜ 6.6 `gaps/hide` route + integration test; `listActiveHides` filter; next business-local day from `user_preferences.timezone`
- ⬜ 6.7 `learnAttention` per-type stats and run lengths; prioritizer reaction rates (advisor only); R-6 "no effect below 3 reactions for a type" (deferred here from slice 1, D-3)
- ⬜ 6.8 Reaction-mapping guard; per-action integration tests
- ⬜ 6.9 Translations en/he/es
- ⬜ 6.10 ENV-7

### Slice 7
- ⬜ 7.1 Migration 20261149 + rollback + pre-check + checker + text test
- ⬜ 7.2 `held_for_approval` gap: types, definitions, presenter, `mostUrgent`, `NeedsYouCard` sets, briefing mapping, `gapFixAction` check
- ⬜ 7.3 `ownerNote` per template (§2.3); record per template where Edit is hidden
- ⬜ 7.4 Held-sends route (send, edit and send, don't send) + integration tests + tenant test
- ⬜ 7.5 Repository `release`, `reject`, `expireDue`, `markBriefed`
- ⬜ 7.6 Expiry in the `lead-response` cron; A1-R11 age-out
- ⬜ 7.7 Resolver: a live hold → `owner`
- ⬜ 7.8 Audit (non-blocking) for approve, edit, reject, expire
- ⬜ 7.9 Translations en/he/es
- ⬜ 7.10 ENV-8

### Slice 8
- ⬜ 8.1 `listPaidAmounts`, `hasPaidBefore` repository methods + tests
- ⬜ 8.2 `sendChecks.ts` (pure) + tests
- ⬜ 8.3 Gate step 4 for money jobs only; inputs stored on every decision
- ⬜ 8.4 Per-sender acceptance tests; currency test; both-reasons test
- ⬜ 8.5 Translations en/he/es
- ⬜ 8.6 Bypass guard re-run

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
| N-2 | `scheduling/bookings/[id]/resend` | Per variant. **Intake** → `owner`, `intake_chase`. **Confirmation** → `owner`, `booking_reminder` (the same job as S-21). Cancellation, missed and rescheduled → allow-list (no job) | 5b |
| N-3 | `scheduling/bookings/[id]` PATCH | **Intake request** → `owner`, `intake_chase`. Reschedule notice → allow-list | 5b |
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
| 2026-12-08 | Slice 4b code complete (Dev): receptionist note and draft | Owner fix shipped with slice 4. The client-reply card shows the agent's own note under the generic verdict. Receptionist prompt (Gmail and Outlook, identical): no gender guessing, first person as the owner, a general "what do you offer" question is drafted from the service list. Stray service link traced to the card's "Add a link" caret, fixed in `MailReplyBox`. Gender-neutral Hebrew on the suggested-reply lines. Three test files written, not run. Post-deploy: refresh the test account's plan only |
| 2026-12-07 | SA code review, slice 4: Approved with one required change | Reviewed by reading only (no runs). Confirmed one system per job: `jobId` is on the three existing registries plus the SR-13 action map, with no fourth registry. `coversProcess` has no reader left. One pure resolver, `whoHandles`, is fed by one user-scoped batched loader and read by the gaps route (Needs-you rows and the advisor's `handlers`), `findGaps` (the briefing) and `BusinessState`. Display fails open to the owner. The J-R9 guard reads the registries and the plan JSON, and six fixtures prove it can fail. No send path changed. S4-D1 to S4-D10 accepted. CR4-1 (Dev): the advisor card's handling banner must follow the resolver (the S2-D10 false "handled"). N-1 to N-6 ruled by job (`owner` row vs allow-list). New finding N-7: side-effect sends through `BookingLifecycleService` and the non-`send` booking verbs. The detect cron coverage read and the team card are carried to 5a (C4-1 to C4-5). QA after CR4-1 |
| 2026-12-07 | Slice 4 code complete (Dev) | One job id on every existing sender entry (`jobId` on chasers, agents, processes; one Needs-you action map), `coversProcess` removed, one pure resolver (`whoHandles`) fed by one batched loader (`loadHandlerFacts`), read by the gaps route (Needs-you rows and the advisor's `handlers`), `findGaps` (the briefing) and `buildBusinessState`. J-R6 on the advisor card; S2-D9 and S2-D10 covered; display fails open to the owner. No send path changed. Seven test files written, not run. Deviations S4-D1 to S4-D10 for SA code review |
| 2026-12-07 | SA code review, slice 2: Approved with changes | Reviewed by reading only (no runs). 20261144, its rollback, pre-check and checker meet `supabase-ops`: number unique, add-then-flip in one transaction, paste-safe, LF pinned, checker gates read FAIL before the apply. Failing closed without the columns is accepted, because the apply comes before merge. An unreadable switch sends nothing this run and loses nothing after the apply. `listUserIdsWithSwitchOn` is unscoped by design and documented. The 409 is on both writers, snooze is bounded, F-1 is fixed, and W-Q11 is consistent with slice 5a. S2-D1 to S2-D11 are accepted. S2-D11: installing the collection agent is not a per-invoice chase. S2-D9 and S2-D10 are carried to slice 4. CR2-1 (JSDoc placement) and CR2-2 (gender-neutral Hebrew `awaitingPayment`) were made by SA. Task 2.10 closed: 0 `insight_automations` rows. Code approved for QA |
| 2026-12-07 | SA code review, slice 3: Approved with changes | Reviewed by reading, plus one re-run of the plugin generator: its output is byte-identical to the tree, with 0 removals or narrowings against `HEAD` and 126 additions (the new action and catalog fields that were never generated). S3-2 is overruled. CR3-1, made by SA: `install.ts` `refreshPlan` now delegates its write to `planRefresh.ts` `refreshOneInstall`, which also returns the error, so there is one plan-refresh definition. `aCorrectedPlanReachesRunningAgents.guard.test.ts` now follows the delegation. S3-1 and S3-3 to S3-11 are accepted, and S3-1's known-person limit is recorded. Tenant isolation, SR-10, the hypotheses pause, entitlements and translations were checked. Code approved for QA |
| 2026-12-07 | SA code review, slice 1: Approved with changes | Reviewed by reading only (no runs). D-1 to D-7 accepted: verdicts are counted once per insight, dismissed control-group rows are excluded, and the window is 90 days. The 3-reaction floor is deferred to slice 6, task 6.7. CR-1, made by SA: the paged `listSince` now tie-breaks on `id`, so a page edge cannot repeat or drop rows. Code approved for QA |
| 2026-12-07 | Slice 1 code complete (Dev) | One reader of owner history: `OwnerReactionRepository` (`listSince`, `logInsightAction`), `learnAttention` through it with a 90-day window and one snooze rule, prioritizer reads only `state.learned` (history, outcomes, concerns incl. stated priorities), R-6 outcome shift, `logHistory` delegates and stays awaited (SR-4), `runForAllUsers` removed. Five test files written, not run. Deviations D-1 to D-7 for SA code review |
| 2026-12-07 | SA workplan review: Approved with changes | Ruled all 14 §15 questions and the Developer's six points. Confirmed 20261144-20261149 free and timed. Slice 5 split into 5a and 5b. 14 required changes, among them: held-send reactions carry `gap_id`, or a cascade delete fails the `num_nonnulls` CHECK; the owner path supersedes only after success; `send_failed_at` replaces a `hold_status` value; a business with no profile row reads as off for the OQ-15 switches; one Needs-you action map; the gate takes only user-scoped entities; the refresh script maps each row to its own plan. Advisor `chase_invoice` is refused at enqueue and at the gate. Generated cleanup migrations apply right after the deploy is Ready |
| 2026-12-07 | Created | Workplan for Phase A in the SA's eight slices: files checked against the tree, migrations 20261144 to 20261149 reserved, the five items the SA approval asked for (sender list, `recordManualSend` on conflict, edit scope, `state.learned` in the detect cron, A4 deployed-agent refresh), 14 questions for SA including four contradictions in the requirement |

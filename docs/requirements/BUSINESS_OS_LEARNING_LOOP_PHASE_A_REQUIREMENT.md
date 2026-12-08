# Requirement: Business OS Learning Loop, Phase A

> **Last Updated**: 2026-12-08

**Created by:** BA
**Date:** 2026-12-07
**Status:** SA requirement review done: Approved with changes (see [SA Requirement Review](#sa-requirement-review))

## Overview

Phase A makes the Business OS advisor **learn from the owner's reactions and change what it shows**. It also puts an approval step in front of the automatic sends most likely to go wrong. There are six parts:

- **A0** fixes the audit findings of 2026-12-07.
- **J** makes sure every job that contacts a client has exactly one active sender per client, enforced in code, across chasers, agents, advisor dispatch and Needs-you buttons.
- **A1** records every owner reaction per recommendation type, with one reader.
- **A2** adds a "held for your approval" state that expires after 3 days.
- **A3** holds risky automatic sends for approval. Two rule checks run at one shared choke point that every automatic sender passes through.
- **A4** alerts the owner when the email receptionist files a new enquiry.

Nothing in Phase A sends anything automatically that is not already sent today, and no agent moves money.

---

## Table of Contents

1. [The edge](#1-the-edge)
2. [Scope](#2-scope)
3. [Decisions already taken](#3-decisions-already-taken)
4. [User stories](#4-user-stories)
5. [A0: Audit fixes](#5-a0-audit-fixes)
6. [J: One owner per job](#6-j-one-owner-per-job)
7. [A1: Record every reaction, read it once](#7-a1-record-every-reaction-read-it-once)
8. [A2: Held for your approval](#8-a2-held-for-your-approval)
9. [A3: Rule checks at one choke point](#9-a3-rule-checks-at-one-choke-point)
10. [A4: Lead alert for email enquiries](#10-a4-lead-alert-for-email-enquiries)
11. [Non-functional requirements and constraints](#11-non-functional-requirements-and-constraints)
12. [Pilot success measures](#12-pilot-success-measures)
13. [Out of scope / future roadmap](#13-out-of-scope--future-roadmap)
14. [Open questions](#14-open-questions)
15. [Risks](#15-risks)
16. [Notes on integration points](#16-notes-on-integration-points)
17. [SA Requirement Review](#sa-requirement-review)
18. [Change History](#change-history)

---

## 1. The edge

AgentsPilot's edge for a solo business (consultant, contractor, makeup artist) is a system that **learns the business and the owner, recommends, and later acts**, either automatically or with the owner's approval. Adapting onboarding is not the edge. Learning only counts when it **changes what is shown**, not when it only explains it.

A 12-week pilot with 2 to 3 owners starts soon, with checkpoints at weeks 2, 6 and 12. The act stage stays paused until pilot data justifies it (memory: "Act stage paused for the pilot"). The owner has rebuilt the advisor several times. Phase A must leave everything intact and working by design, with **exactly one system per job** and **exactly one active sender per job per client**.

---

## 2. Scope

| Part | In scope | Depends on |
|---|---|---|
| **A0** | Fix audit findings 1 to 8, 10 and 11 (section 5). Finding 9 is folded into J. | none |
| **J** | Job matrix; one active sender per job per client; one "who handles this" resolver read by every surface and every sender | A0 |
| **A1** | Reaction capture for advisor cards, every Needs-you action and every item any sender created; one reader | A0-R1, J |
| **A2** | `held_for_approval` state, new Needs-you gap kind, 3-day expiry | A1, J |
| **A3** | Two rule checks at one shared pre-send choke point used by every automatic sender of the jobs in scope | A2, J |
| **A4** | Lead alert when the receptionist files an email enquiry | none |

**Explicitly out of scope:** Phase B, Phase C, the AI "negative last message" check, push notifications, WhatsApp, approve links in email, any autonomy above `act_on_approval`, and new detectors (heart plan N2). See section 13.

---

## 3. Decisions already taken

These are recorded as requirements and are not reopened.

| # | Decision |
|---|---|
| D-1 | Every owner reaction is recorded per recommendation type as one of `approved` (includes sent), `edited`, `dismissed` (includes skipped), `ignored`, `expired`. |
| D-2 | Approvals happen **only in the app**. No approve links in email, no WhatsApp now, no push notifications now. |
| D-3 | "Held for your approval" is a new Needs-you gap kind. It appears in the Needs-you card **and** in the daily briefing. |
| D-4 | Silence never means yes. A held item not acted on within 3 days expires and nothing is sent. The card states "Not sent: you didn't get to it", and the item counts as `ignored`. |
| D-5 | A3 checks: (1) amount over 2x the owner's normal, (2) client has never paid this business. If either trips, the send is held with the reason. The AI tone check comes later. |
| D-6 | The receptionist never drafts a reply to a stranger (`draftClientReplies.steps.json` step5d, "FILED, NOT ANSWERED"). A4 adds an alert, not a draft. |
| D-7 | All audit findings are fixed now. |
| D-8 | Agents never move money. |
| D-9 | (Owner, 2026-12-07) Everything must stay in sync with the chasers and agents that do the same job: one active sender per job per client, enforced in code. The hold checks apply to every automatic sender of a job. |

---

## 4. User stories

- As an owner, I want the advisor to stop pushing card types I keep dismissing and to favour the ones I act on, so the dashboard reflects how I run my business.
- As an owner, I want a reminder that looks unusual (a large amount, or a client who has never paid me) to wait for my OK, whichever robot was going to send it, so the system never embarrasses me with a client.
- As an owner, I want each client to hear from my business about one thing in one voice, so two robots never write to the same person about the same invoice, quote or enquiry.
- As an owner, I want the Needs-you card, the advisor and my briefing to agree on who is handling something, so I am not told to do work a robot is doing, and I am never left thinking a robot is on it when none is.
- As an owner, I want to see what is waiting for my approval in Needs-you and in my morning briefing.
- As an owner, I want an item I never got to to be dropped rather than sent, and to be told so.
- As an owner, I want to be told when someone new emails me an enquiry, the same way I am told about website leads.
- As an owner, I want a card that says "done" to mean something will actually happen.
- As the product team, we want per-type reaction data from week 1, so Phases B and C can be decided on evidence at weeks 6 and 12.

---

## 5. A0: Audit fixes

Each finding was verified on 2026-12-07. Line numbers are as found and Dev must re-check them. Finding 9 (lead follow-up built twice) is now part of section 6 (J), because it is one case of the general rule.

### A0.1 Two readers of `owner_insight_history`

**Problem.** `learn/attention.ts` (`learnAttention`, computed at `buildLearned.ts:111`) produces output that nothing reads. `InsightPrioritizer.ts:454-500` `loadOwnerHistory` runs its own query with `.limit(100)`, ignores the query error and counts snoozes differently. Onboarding concerns are also read twice: `InsightPrioritizer.loadRecordedConcerns` (~:508) and `learned.onboarding`. (SA addition: `learnAttention` itself reads the whole history with no window, drops `snoozed` rows entirely, logs a failed read at `warn`, and queries the table directly rather than through a repository.)

| ID | Requirement |
|---|---|
| A0-R1 | `learnAttention` is the **only** reader of owner reaction history. `loadOwnerHistory` is removed from the prioritizer, which consumes `state.learned.attention` instead. |
| A0-R2 | The prioritizer reads onboarding concerns only from `state.learned.onboarding`. `loadRecordedConcerns` is removed. |
| A0-R3 | When its query fails, the single reader returns an explicit "unknown" result and logs the error (Pino, `{ err }`). A failed read is never treated as "no history". |
| A0-R4 | Snooze counting has one definition, held in `learnAttention`. |
| A0-R5 | The window is set by time, not by a row limit. SA confirms the value. |

**Acceptance criteria**
- [ ] A source guard test fails if any file other than the single reader selects from `owner_insight_history`. Writes through `InsightRepository.logHistory` are excepted.
- [ ] With the same history fixture, ranking before and after is identical, except where the old `.limit(100)` or the old snooze rule caused a difference. Any difference is listed in the QA report.
- [ ] A simulated read error produces one log line, and the prioritizer applies no history multiplier: neutral, not negative.

### A0.2 False "Done" on automate

**Problem.** `InsightAdvisorCard.tsx` ~1089 falls back to `onAutomate`, which POSTs `automate` (`app/api/business-os/insights/route.ts:416`) and writes an `insight_automations` row. `AutomationManager.ts:259` refuses that row by rung because act is paused, yet the card shows "automated / I'll keep an eye on this".

| ID | Requirement |
|---|---|
| A0-R6 | The UI never says something is handled, automated or watched unless a component that will actually run has accepted it. The answer comes from the J resolver (J-R4). |
| A0-R7 | There is one path for "automate". While act is paused, the card does not offer automate where the rung would refuse it. If the server refuses anyway, the card shows an honest refusal in en, he and es. |
| A0-R8 | A request the rung refuses writes no `insight_automations` row. |

**Acceptance criteria**
- [ ] At the current paused `AUTONOMY_IN_FORCE`, no advisor card renders the "automated" or "keep an eye" copy.
- [ ] POST `automate` for a refused rung returns a non-success response and writes no row (integration test).
- [ ] Dev lists the refused rows already written, with a proposal: leave, mark or clean up. Nothing is deleted without owner approval.

### A0.3 Reaction writes can fail without a trace

| ID | Requirement |
|---|---|
| A0-R9 | `InsightRepository.logHistory` (`lib/business-os/insight/repository/InsightRepository.ts` ~:2490-2516; not under `lib/repositories/`) checks the insert error, logs it with `{ err }` and returns it in the `RepositoryResult`. The owner's action does not wait on it. |

**Acceptance criteria**
- [ ] Unit test: a mocked insert error produces an error result and exactly one error log line.

### A0.4 Snooze cannot be reached

**Problem.** Snooze exists only in `InsightDetailModal.tsx` (~:450), which no screen renders. `useInsights.selectInsight` and GET `/api/business-os/insights/[id]` have no caller on any screen.

| ID | Requirement |
|---|---|
| A0-R10 | Add "Not now" (snooze) to the advisor card, using the existing POST `snooze`, and record it as a reaction (A1). This change only adds. |
| A0-R11 | SA decides whether the modal, `selectInsight` and GET `[id]` are wired up or removed. Removing them needs SA agreement (owner rule: surgical edits). No detector is touched. |

**Acceptance criteria**
- [ ] The owner can snooze from the card. The card stays hidden until `snoozed_until`, and a `snoozed` history row exists.

### A0.5 Hypotheses nobody reviews

**Problem.** The `insight-hypotheses` cron writes pending hypotheses "for a person" to review, but `listForReview`, `decide` and `rejectionReasons` have no callers.

| ID | Requirement |
|---|---|
| A0-R12 | Either an admin reviewer surface exists (gated by `requireAdminPage` / `requireAdmin`), or the cron stops generating. |
| A0-R13 | **Suggested:** pause generation (through `env-change-protocol`). D2 in `MY_ADVISOR_REMAINING_WORK.md` already shows two runs that produced the same rejected tautology. |

**Acceptance criteria**
- [ ] Either an admin page records accept or reject with a reason, or no new hypothesis rows appear after the change. Verify with a probe that can fail.

### A0.6 Outcomes do not change ranking

| ID | Requirement |
|---|---|
| A0-R14 | Outcome verdicts per detector (`lastVerdicts`) feed ranking through the single reader (A0-R1). |
| A0-R15 | `unmeasurable` has no effect on ranking. The effect stays below one severity band. SA sets the magnitudes. |

**Acceptance criteria**
- [ ] Unit test: repeated `improved` verdicts rank a detector above an identical one with `worsened` or `unchanged`. All-`unmeasurable` ranks the same as no verdicts. Card figures are unchanged.

### A0.7 Dead engine method

| ID | Requirement |
|---|---|
| A0-R16 | `DetectorEngine.runForAllUsers` (:559) has no callers. SA decides whether to keep it (with a documented reason) or remove it. |

### A0.8 Documentation drift

| ID | Requirement |
|---|---|
| A0-R17 | Correct `BUSINESS_OS_INSIGHTS_MODULE.md`: <ul><li>detector count taken from code (50 at audit time)</li><li>schedules taken from `vercel.json` (detect daily at 03:30, plus `insight-actions`, `insight-measure` and `insight-hypotheses`)</li><li>translation keys live in `lib/business-os/translations/{en,he,es}.ts`, not `LanguageContext.tsx`</li><li>add `learn/`, `state/`, `teach/`, `dedupe/`, `coverage/`, `visible/`, `lifecycle/`, `verify/` to the module map</li><li>add the J job matrix, or a pointer to it</li></ul> |
| A0-R18 | Correct `BUSINESS_OS_INSIGHT_HEART_PLAN.md`: it says 46 detectors and says state is "read by nothing". Add a pointer to this requirement. |
| A0-R19 | In `MY_ADVISOR_REMAINING_WORK.md`, mark the `ensureEssentials:false` item done (`buildBusinessState.ts:242`) and link Phase A. |
| A0-R20 | Correct the `NeedsYouCard.tsx:21-27` header comment. The briefing does now hide agent-handled items (`BriefingFactsService.ts:407-427`). |
| A0-R21 | Add a Change History row to each updated doc. |

### A0.10 One overdue invoice on two surfaces

**Problem.** One overdue invoice can appear in the advisor (`CashArOverdue`, `CashArAging`, `CashRevenueAtRisk`), where `InsightPrioritizer.ts:115-119` only damps it by x0.4 when covered, and in Needs-you as `invoice_unpaid`.

| ID | Requirement |
|---|---|
| A0-R22 | Needs-you owns an actionable item. The advisor speaks of the trend only, with no per-invoice action that duplicates a Needs-you action or a J sender. |
| A0-R23 | The briefing may still narrate a Needs-you item (decision N1 stands). This requirement is about action surfaces only. |

**Acceptance criteria**
- [ ] With one overdue invoice, exactly one surface offers a chase action for it. Figures are unchanged.

### A0.11 Briefing "awaitingPayment" vs invoice gaps

| ID | Requirement |
|---|---|
| A0-R24 | Dev assesses whether `BriefingFactsService.ts:704-733` (unpaid bookings today) and the invoice gaps can describe the same money. If they can, the briefing names that money once. If they cannot, the copy makes the difference clear. |

**Acceptance criteria**
- [ ] A client with an unpaid booking today and an overdue invoice for that same booking gets a briefing that mentions the amount once.

---

## 6. J: One owner per job

### Problem

The same job is done by up to four kinds of sender:

- **chasers:** `OPERATIONAL_AUTOMATIONS` in `lib/business-os/gaps/automations.ts`, plus `PaymentReminderService`
- **agents:** `AUTOMATION_AGENTS` in `lib/business-os/automations/catalog.ts`
- **advisor dispatch:** `TRIGGERABLE_PROCESSES` through `InsightActionEnqueuer`, the `insight_actions` queue and `InsightActionDispatchService`
- **Needs-you one-tap buttons**

Mutual exclusion exists today, but it is partial and built several different ways:

- `worksAlongside` plus a time window written into each agent's find
- the agent's stop rule, read by `gaps/coverage.ts`
- `coversProcess` and `pairedAgentRelation: 'gates'`
- per-queue dedupe keys
- the weekly limit in `sendQuoteReminder`

Several of these depend on convention: two finds drawing the same line from opposite sides. One job, following up quiet leads, is fully duplicated (audit finding 9). Audit finding 2 shows that the UI can claim something is handled when nothing will run.

### Job matrix (built from code, 2026-12-07)

`TRIGGERABLE_PROCESSES` holds **4** processes: `chase_overdue_invoices`, `send_reminder_sequence`, `send_followup_nudge` and `draft_reply_templates` (sends nothing, refused by the enqueuer). `DETECTOR_TO_PROCESS` holds **15** detector-to-process mappings (SA count, 2026-12-07; the BA draft said 18). The guardrails declared on each process (`max_1_per_invoice_per_7d`, `max_2_per_booking`, `max_1_per_contact_per_48h`) are **not enforced** on the live path: only `KernelTrigger.checkGuardrails` reads them, and `InsightActionEnqueuer` replaced `KernelTrigger`. The live advisor dedupe is the `insight_actions` `dedupe_key` (`kind:entity:day`), the daily cap, and the per-kind checks inside `InsightActionDispatchService`.

Cells formerly marked **(confirm)** were traced by SA on 2026-12-07 and are marked **(SA)**. Line numbers are approximate; Dev re-checks them.

#### Jobs that contact a client

| Job | Sender | Kind | Switch / gate | Queue | Dedupe today | Mutually exclusive with the others today? |
|---|---|---|---|---|---|---|
| **Invoice: before due** | `PaymentReminderService`, before-due and due-today reminders | chaser | **`chase_invoices_enabled`** since 2026-11-09 (`f9acad90`): `scheduleReminder` and `scheduleInvoiceReminders` refuse every reminder type when it is off. `payment_reminder_enabled` gates nothing now, **but the `invoice_unpaid` gap still reads it** to decide "the chaser will get to this" (`gaps/definitions.ts` ~:826-832): a split answer, see SA finding F-1 **(SA)** | `payment_reminders` | **No DB constraint.** In code: `scheduleReminder` refuses a reminder within `MIN_HOURS_BETWEEN_REMINDERS` (40h) of any non-cancelled reminder for the same invoice, across types (`findScheduledNearInvoice`) **(SA)** | Only by time: it ends at the due date |
| **Invoice: overdue, owner's milestones (default `[3, 7, 14]`, `lib/payments/overdueMilestones.ts`)** | `chase_invoices` → `PaymentReminderService` (`carriedOutBy: 'payment_reminders'`) | chaser | `chase_invoices_enabled` | `payment_reminders`. No `invoice_chase` rows are queued any more: the sweep skips entries with `carriedOutBy` (`LeadResponseDispatchService.ts` ~:800). `20260918_one_invoice_chaser.sql` only carried the switch over; it swept no rows **(SA)** | **No DB constraint.** In code: `findRecentByInvoice('overdue', 24h)`, the 40h per-invoice floor, a 24h per-client statement floor (`CLIENT_STATEMENT_FLOOR_MS`), and a "chased as an instalment" check **(SA)** | Partly. With the default milestones the day-14 reminder falls **inside** the agent's window (agent starts after day 7, a number copied into its find and into `sendInvoiceChase`). Only the agent's 7-day cooldown, which reads this queue, stops a same-week double **(SA)** |
| **Invoice: overdue, after day 7 to stop rule (60)** | `chase_overdue_invoices` agent, `invoices.remind` → `sendInvoiceChase` | agent | install + active + schedule; **gated** by `chase_invoices_enabled` inside `sendInvoiceChase` | none of its own: `remind_invoices` calls the send directly, so no BizQL idempotency claim and no `ForEachExecutor` quota apply **(SA)** | `sendInvoiceChase` 7-day cooldown **per contact** (falls back to the invoice), reading `payment_reminders` `overdue` rows in `pending/processing/sent`. It records its own `overdue` rows (`via: 'invoice_chase'`), so the chaser's 40h floor sees it too. `max_1_per_invoice_per_7d` is declared, not enforced **(SA)** | Coverage tells the card (`coversGap: 'invoice_unpaid'`). Exclusion from the chaser rests on the find's window plus the shared cooldown |
| | Advisor "chase" on `cash_ar_overdue`, `cash_ar_aging`, `cash_booking_unpaid`, `cash_revenue_at_risk` → `insight_actions.chase_invoice` → `sendInvoiceChase` | advisor | owner press; `chase_invoices_enabled` checked inside `sendInvoiceChase` | `insight_actions` | `dedupe_key` (`chase_invoice:<invoice>:<day>`); daily cap of 20; the same 7-day per-contact cooldown **(SA)** | **Partly.** It cannot chase within 7 days of any overdue reminder to that client, from any sender. It ignores before-due reminders and never asks who owns the job **(SA)** |
| | Needs-you `chase_payment` → `/api/payments/invoices/[id]/chase` | button | owner press: `askedByAPerson` skips **consent and the 7-day cooldown**; the settled/refund/not-yet-due checks still run **(SA)** | none (direct) | Writes an `overdue` row with `metadata.askedByAPerson`, which every automatic sender then respects **(SA)** | Owner action. Already J-R8-shaped, except a `pending` reminder row for the same invoice is not closed |
| **Invoice: delivery** | Needs-you `deliver_invoice` → `/invoices/[id]/send` | button | owner press | none | n/a | Single sender |
| **Quote: first chase, 72h** | `chase_quotes` (`quote_chase`) | chaser | `chase_quotes_enabled` | `lead_responses` | `lead_responses_one_per_thing` (kind, contact, entity), one per quote ever | Yes, within this queue |
| **Quote: last call** | `chase_quotes` (`quote_last_call`) | chaser | `chase_quotes_enabled` | `lead_responses` | its own kind, one per quote ever; `sendQuoteReminder` weekly limit | Yes, within this queue |
| **Quote: tail** | `follow_up_stalled_deals` agent | agent | install; `coversGap: 'quote_awaiting_client'`; `worksAlongside: 'chase_quotes'` | none of its own: `remind_proposals` calls the send directly, with no idempotency claim (the plan's own description says so) **(SA)** | find excludes quotes sent in the last week; `remind_proposals` → `sendQuoteReminder` (`MutateExecutor.ts` ~:976-980), so the weekly limit per quote applies **(SA)** | Shares the `sendQuoteReminder` choke point with the chaser and the button |
| | Needs-you `chase_quote` → `/proposals/[id]/remind` | button | owner press | none | `sendQuoteReminder` weekly limit | Shares the choke point with the chaser |
| **Quote: first send** | Needs-you `send_quote` → `/proposals/[id]/send` | button | owner press | none | n/a | Single sender |
| **Lead: first reply (booking link) and one chase** | `reply_to_enquiries` (`invite`, `chase`) | chaser | `lead_autosend_enabled` | `lead_responses` | (kind, contact, entity) | Yes, within this queue |
| | Needs-you `send_booking_link` → `/api/crm/contacts/[id]/send-booking-link` | button | owner press (`trigger: 'owner'`) | none | `sendBookingLink` claims first: a `crm_activities` row `booking_link_sent`, **per contact, ever**. It does not touch the queued `invite` row **(SA)** | No double send: the queued `invite` later calls `sendBookingLink`, finds the claim and returns `alreadySent`. The queued row is not closed with a `sent_by_owner` reason **(SA)** |
| **Lead: follow-up of quiet leads (never booked)** | `follow_up_new_enquiries` agent (`answersDetectors: ['crm_cold_leads']`, `worksAlongside: 'reply_to_enquiries'`) | agent | install; `can_send_marketing` | none of its own | find excludes the last week. `invite_contacts` → `sendBookingLink({ reminder: true })`, whose claim is `crm_activities.booking_link_chase`, **per contact, ever**. That claim is **shared** with the `reply_to_enquiries` `chase`, `rebook_quiet_clients` and `win_back_quiet_clients` **(SA)** | In practice yes against those three, through the shared ever-claim. Also a defect: see SA finding F-3 |
| | Advisor `send_followup_nudge` on `crm_cold_leads` (and on `conv_no_next_step`, `conv_pipeline_stuck`, `conv_stage_dropoff`, `conv_service_rate_drop`) → `insight_actions.followup_nudge` | advisor | owner press | `insight_actions` | `dedupe_key` (`followup_nudge:<contact>:<day>`); daily cap of 15. It uses its own template, not `sendBookingLink`, so the shared claim does not see it. Its only cross-check: a `lead_responses` row with status `sent` for the contact in the last 30 days (`InsightActionDispatchService.ts` ~:855). `max_1_per_contact_per_48h` is declared, not enforced **(SA)** | **No** (audit finding 9). Blind to `pending` lead rows and to every agent send. `reply_to_enquiries` declares `coversProcess: 'send_followup_nudge'`, but nothing stops both from sending |
| **Client: rebook (seen within 6 months)** | `rebook_quiet_clients` agent (`conv_pipeline_stuck`, `conv_no_next_step`, `conv_stage_dropoff`) | agent | install; `takes_bookings` | none of its own | 6-month line shared with win-back, drawn in both finds; plus the shared `booking_link_chase` ever-claim **(SA)** | Agent vs agent through the shared claim. **Advisor `followup_nudge` on the same three detectors is not excluded.** |
| **Client: win back (quiet over 6 months)** | `win_back_quiet_clients` agent (`ret_repeat_booking_low`, `crm_engagement_decay`, `pricing_intro_offer_stuck`) | agent | install; `can_send_marketing` | none of its own | as above | Advisor `followup_nudge` on the same three detectors is **not excluded** |
| **Abandoned checkout** | `/api/cron/abandoned-bookings` sweep (`abandoned_recovery`) | chaser | **None.** No owner switch: it sends as `transactional` for every business with abandoned attempts (`lib/scheduling/abandonedRecovery.ts`) **(SA)** | stamps `recovery_email_sent_at` | one per attempt, plus a recent-send check per address **(SA)** | Agent hand-off on the stamp |
| | `recover_abandoned_checkouts` agent (`conv_abandoned_bookings`) | agent | install; `takes_bookings` | BizQL | after the stamp only | By convention |
| | Advisor `followup_nudge` on `conv_abandoned_bookings` | advisor | owner press | `insight_actions` | own key | **Not excluded** |
| **Booking reminder** | `remind_about_meeting` (`meeting_reminder`) | chaser | `meeting_reminder_enabled`, `hours_before`, `notify_client`, `notify_owner` | `lead_responses` | (kind, contact, booking) | Within the queue |
| | Advisor `send_reminder_sequence` on `ret_no_show_spike`, `ret_cancellation_spike` → `insight_actions.booking_reminder` | advisor | owner press | `insight_actions` | own key; daily cap of 50. `max_2_per_booking` is declared, not enforced **(SA)** | **Excluded in code** **(SA)**: `bookingReminder` stands down while `meeting_reminder_enabled` is on, and when a `meeting_reminder` row exists for the booking (`InsightActionDispatchService.ts` ~:925-960) |
| **Intake form chase** | `IntakeReminderService` (day before the appointment, hourly cron) | chaser | **None.** No owner switch; it runs only when `intakeAppliesToService` says the form reaches the client **(SA)** | none: stamps `scheduling_bookings.intake_reminded_at` **after** the send. That is select-then-send, not a claim, so two overlapping runs can double-send **(SA)** | the stamp, one per booking **(SA)** | Different moment from the next row |
| | `chase_intake` (`intake_chase`) after 24h | chaser | `chase_intake_enabled` | `lead_responses` | (kind, contact, booking) | **No** **(SA)**: `chaseIntake` never reads `intake_reminded_at`, and the day-before reminder never reads `lead_responses`. The gap lists every booking within 7 days, so both can send hours apart |
| | Needs-you `chase_intake` → `/api/scheduling/bookings/[id]/intake` | button | owner press (`manual: true`) | none | After a confirmed send it writes a **closed** `intake_chase` row (`recordManualSend`), so the sweep's later enqueue no-ops on `lead_responses_one_per_thing` **(SA)** | Owner action. A row already `pending` is not closed; Dev confirms what `recordManualSend` does on conflict |
| **Reply to a client who wrote back** | `draft_client_replies` / `draft_client_replies_outlook`. Drafts replies **and sends portal doors automatically**: `send_portal_door_contacts` → `sendPortalDoor` (a booking, reschedule or refund-form link, fixed copy) to a known client who has a booking **(SA)** | agent | install; `mail_reaches_owner_inbox`; one variant per owner (`variantGroup`) | Needs-you `client_reply_waiting` (drafts); none for doors | drafts: per message; doors: one per thread (`crm_activities.portal_door_sent`) **(SA)** | Single sender. The variant group stops both from being installed. The door is an automatic client send and must be in the J-R9 sender list |
| **Booking cancel / refund** | Needs-you `cancel_booking`, refund via `RefundModal` | button | owner press | none | n/a | Owner only; agents never move money |

#### Jobs that do not contact a client (listed so nobody adds a second one)

| Job | Owner |
|---|---|
| Mark a past meeting complete | `auto_complete_meetings` (`lead_responses.meeting_complete`) or the owner |
| Assess refund request | `assess_refund_requests` agent (writes an opinion; sends nothing) |
| Import leads from a sheet | `import_leads_from_sheet` agent |
| File an email enquiry | the receptionist (step5d); see A4 for the alert |

#### Paths that ask the owner

| Path | Content |
|---|---|
| Needs-you card | gaps, filtered by `gaps/coverage.ts` (agents) and `handledBy: 'chaser' \| 'agent'` (`gaps/definitions.ts`) |
| Daily briefing | `BriefingFactsService`, which hides agent-handled items (:407-427) |
| Advisor card | insights; the covered damp at `InsightPrioritizer.ts:115-119`; `insight/coverage/coveredDetectors.ts` |
| Lead alert email | `LeadAlertService.notifyOwnerOfLead` (`lead_alert_email_enabled`); website leads only today |
| Meeting reminder to owner | `remind_about_meeting` with `notify_owner` |

### Requirements

| ID | Requirement |
|---|---|
| J-R1 | **One job registry.** Every job in the matrix is declared once in code: a job id, the entity it is keyed on (invoice, proposal, contact plus enquiry, booking), and its ordered senders with each sender's window (for example invoice overdue: days 1/3/7 chaser, then agent up to the owner's stop rule, then the owner). The windows are read from the owner's settings through the existing functions (`planInputs`, reminder config), never copied as numbers. This extends `OPERATIONAL_AUTOMATIONS` / `AUTOMATION_AGENTS` / `coverage.ts`. It must not be a fourth parallel registry. SA decides the shape (OQ-11). |
| J-R2 | **Exactly one active sender per job per client at any moment**, enforced in code at send time, not by two queries drawing the same line. A sender that is not the job's current owner for that entity refuses the send and records it as skipped with reason `owned_by:<sender>`. *Phase A reading (SA ruling S5a-D1):* literal for the invoice job, which has a derived timeline; for every other job, any sender that can act may send, at most one message per job per entity per interval (the claim). |
| J-R3 | **One dedupe across queues for the same job and entity.** A client cannot receive two automatic messages for the same job and entity inside the job's minimum interval, whichever queue or agent they come from. This is enforced in the database where the queues allow it, following `20260918_one_invoice_chaser.sql`. |
| J-R4 | **One "who handles this" answer.** A single resolver returns, per job and entity: `chaser`, `agent`, `owner` or `nobody`, plus which sender and until when. The Needs-you card, the advisor card, the briefing, the J-R2 send-time check and the A0-R6 "handled" copy all read this resolver. `coverage.ts` (`coverageByBoth`) and the gap `handledBy` become inputs to it, not parallel answers. |
| J-R5 | **Fails open to the owner.** If the resolver cannot tell, the answer is `owner`: the item shows in Needs-you and no automatic sender sends. This matches the existing `coverage.ts` rule: never hide work, never double-send. |
| J-R6 | **The advisor does not send what a chaser or agent owns** (memory: "advisor is trends, not chasers"). For a detector whose job has an active automatic owner, the advisor card offers no send. It names the trend and who handles it. Detectors are not deleted (memory: "never delete insight detectors"). This covers `send_followup_nudge` on the lead, rebook, win-back and abandoned-checkout detectors, `send_reminder_sequence`, and `chase_overdue_invoices` from the advisor. |
| J-R7 | **Lead follow-up has one sender per client** (audit finding 9). The advisor `followup_nudge` path stops sending to contacts that `reply_to_enquiries` or `follow_up_new_enquiries` owns, and the two dedupe keys become one (OQ-2). |
| J-R8 | **Owner buttons are the owner acting.** A Needs-you one-tap send is never held (the press is the approval) and never refused for ownership. It does count toward J-R3, so an automatic sender does not repeat it within the interval. It records a reaction (A1). If an automatic send for the same entity is queued, the press supersedes it: the queued row closes as skipped with reason `sent_by_owner`. |
| J-R9 | **The matrix is kept true.** A guard test lists every sender that can reach a client (every `OPERATIONAL_AUTOMATIONS` entry with a queue, every `AUTOMATION_AGENTS` entry whose plan sends, every `InsightActionKind`, every Needs-you send action) and fails if one is not mapped to a job in the registry. |
| J-R10 | The **(confirm)** cells are resolved in the workplan before design starts. **SA traced them on 2026-12-07 (marked (SA) in the matrix).** Dev re-checks the line numbers and the one open point: `recordManualSend` on conflict. |

### Acceptance criteria

- [ ] **Invoice:** for one overdue invoice, run the chaser, the agent, an advisor chase and a Needs-you press across one day in every order. The client receives the owner's press, plus at most one automatic message for that day's owner. The other attempts are recorded as skipped with `owned_by:` or `sent_by_owner`.
- [ ] **Quote:** `chase_quotes` and `follow_up_stalled_deals` never both send for one proposal within the weekly limit. A Needs-you `chase_quote` press closes any pending `quote_chase` row for that proposal.
- [ ] **Lead:** for one unanswered enquiry, `reply_to_enquiries`, `follow_up_new_enquiries` and advisor `followup_nudge` together send at most one message per interval.
- [ ] **Quiet clients and abandoned checkout:** advisor `followup_nudge` sends nothing to a contact owned by `rebook_quiet_clients`, `win_back_quiet_clients` or `recover_abandoned_checkouts` / the sweep.
- [ ] **Booking reminder:** advisor `booking_reminder` sends nothing for a booking that `remind_about_meeting` covers.
- [ ] **Intake:** the day-before reminder and `chase_intake` do not both send within the interval.
- [ ] **Agreement:** for a fixture covering every job, the Needs-you card, advisor card and briefing all report the same handler for each item, taken from the resolver.
- [ ] **Fail open:** with the resolver's read mocked to fail, every item shows in Needs-you and no automatic sender sends.
- [ ] The J-R9 guard fails when a fake sender is added without a job mapping.

---

## 7. A1: Record every reaction, read it once

### Problem

`owner_insight_history` (`supabase/migrations/20260801_create_insights.sql:110-128`) requires `insight_id` (a foreign key to `insights`), and its `action` allows only `viewed/acted/dismissed/snoozed/automated`. Needs-you items have no stored id: the row key `gapId:contactId:entityId` exists only in the browser (`NeedsYouCard.tsx:1092`).

Today's Needs-you reactions are scattered:

- audit rows
- `crm_activities`: `reply_sent` with a draft outcome of `sent_as_drafted/edited/no_draft/unknown` (from `lib/business-os/mail/draftOutcome.ts`), `reply_handled` and `INVOICE_CHASE_ACKNOWLEDGED`
- tables specific to each entity

Discarding a draft writes nothing, and there is no generic skip.

### Requirements

| ID | Requirement |
|---|---|
| A1-R1 | **Vocabulary.** Every reaction maps to exactly one of `approved`, `edited`, `dismissed`, `ignored`, `expired`. Existing actions map as: `acted` → `approved`, `automated` → `approved`, `dismissed` → `dismissed`, `snoozed` → `dismissed` with sub-reason `snoozed`. `viewed` is exposure, not a reaction. |
| A1-R2 | **Recommendation type** is stable: `detector_id` for advisor cards, the J job id plus action for Needs-you items, and the J job id plus sender for held sends. |
| A1-R3 | **Needs-you reactions get their own store**, since they cannot go into `owner_insight_history` as it is. Minimum fields: `user_id`, recommendation type, job id, gap id, action, contact, entity type and id, the sender that created the item (J), reaction, sub-reason, draft outcome, occurred at and source surface. SA decides the design (OQ-1). |
| A1-R4 | **One reader.** `learnAttention` is the single reader of both stores and of outcome verdicts. Per type, it exposes counts per reaction over a window, the most recent N reactions in order, and the current run of consecutive `dismissed`/`expired`/`ignored` and of consecutive clean `approved`. The prioritizer and Phases B and C consume only this. |
| A1-R5 | **Every Needs-you action records a reaction.** At minimum: `send_booking_link`, `send_quote`, `chase_intake`, `deliver_invoice`, `chase_payment`, `chase_quote`, `cancel_booking`, refund (`RefundModal`), stop or hurry a queued reply, send a drafted reply (as drafted or edited), discard a draft, mark a meeting held / no-show / called off, mark a stage complete, invoice chase acknowledged, reply handled, and any skip or dismiss. Dev inventories every button in `NeedsYouCard.tsx`, including `endpointFor` (:1558-1603) and the handlers outside it. |
| A1-R6 | **Same recording whichever sender created the item.** An item created by a chaser, an agent (including `draft_client_replies` drafts and `assess_refund_requests` recommendations), advisor dispatch or a held send records the owner's reaction through the same path, tagged with the creating sender. No sender has its own reaction store. |
| A1-R7 | **Generic skip.** Every Needs-you row has "Not now", recorded as `dismissed`. How long the row stays hidden is SA's call. The default proposal is until the next gap computation. |
| A1-R8 | **Discard** is recorded as `dismissed` with sub-reason `draft_discarded`. |
| A1-R9 | **Draft outcome is reused** from `draftOutcome.ts`: `edited` → `edited`, `sent_as_drafted` → `approved`, `no_draft` and `unknown` → `approved`, with the outcome kept as detail. |
| A1-R10 | **Recorded on the server**, in the same request as the action, through a repository, without making the owner's action wait. A failure is logged. The browser never writes reactions. |
| A1-R11 | **Silent drops become records.** `client_reply_waiting` rows that age out after 14 days write `expired`. Any other gap that drops items by age does the same; Dev lists them. |
| A1-R12 | **Allowlist suppression and J refusals are recorded** as skipped sends with their reason (`allowlist_suppressed`, `owned_by:`, `sent_by_owner`). They are queue outcomes, not owner reactions (OQ-10). |
| A1-R13 | **Reactions change ranking.** The prioritizer applies the A1-R4 stats, lifting approved types and damping dismissed, ignored and expired ones, within less than one severity band. |
| A1-R14 | Existing scattered records are kept. SA decides on backfill (OQ-4). |

### Acceptance criteria

- [ ] For every action in the A1-R5 inventory, an integration test performs it and finds exactly one reaction row with the right type and reaction.
- [ ] For an item created by each sender kind (chaser, agent, advisor, held send), the owner's reaction is recorded in the same store, with the creating sender set.
- [ ] A guard test fails when a Needs-you action is added without a reaction mapping.
- [ ] A failed reaction write does not fail the action, and logs exactly one error line.
- [ ] A `client_reply_waiting` row older than 14 days produces exactly one `expired` record.
- [ ] `learnAttention` returns counts, the ordered recent list and both run lengths for a mixed fixture.
- [ ] Ranking: type X dismissed three times ranks below type Y approved three times when base scores are equal. Figures are unchanged.
- [ ] Every query filters by `user_id`. Cron writers pass `tenant-isolation-guard`.

### Data touched

- `owner_insight_history`: read, plus the A0-R9 error check
- the new Needs-you reaction store
- `crm_activities`: read only
- `insight_measurements`: read only
- `learn/`, `InsightPrioritizer.ts`, `NeedsYouCard.tsx` and its routes

---

## 8. A2: Held for your approval

### Problem

No held or needs-approval state exists anywhere. The queue statuses are:

- `payment_reminders`: `pending|processing|sent|failed|cancelled`
- `lead_responses`: `pending|processing|sent|skipped|failed`
- `insight_actions`: the same as `lead_responses`
- agent sends through BizQL have their own idempotency claims

The closest existing pattern is BizQL's `ConfirmationStore` (`command_sessions`, `awaiting_confirmation`, with expiry).

### Requirements

| ID | Requirement |
|---|---|
| A2-R1 | A send can be `held_for_approval` with: reason codes, held at, expires at (held at plus 3 days), the exact message that would be sent, the J job id, the sender and the recommendation type. |
| A2-R2 | **One system for held items.** Held state lives in one place, and one code path releases, rejects and expires it for **every** sender: chasers, agents and advisor dispatch. There is not one mechanism per queue (OQ-1). |
| A2-R3 | A held send is never sent by any worker or agent run until the owner approves it in the app. Queue workers skip held rows by construction (`durable-queue-drain`). An agent run whose send is held finishes as successful with "held for approval", not as failed. A run that reports failure for doing the right thing teaches the owner to switch it off (see the note in `InsightActionDispatchService.ts`). |
| A2-R4 | New `GapId` `held_for_approval` with a `GAP_DEFINITIONS` entry. Each held send is one Needs-you item showing the client, the message, the amount and currency where there is one, the sender, and the reason in plain words. The J resolver reports such an item as `owner`. |
| A2-R5 | Owner actions: **Send** (`approved`), **Edit and send** (`edited`), **Don't send** (`dismissed`). Each records a reaction (A1). Before sending, Send re-checks that the item is still open (invoice unpaid, quote unanswered, lead unanswered) and that J-R3 allows it. If not, nothing is sent and the owner is told why. |
| A2-R6 | **Expiry.** At expires at, the item becomes `expired` and nothing is sent. The card states "Not sent: you didn't get to it" (en, he and es, approved copy) for the period in OQ-8, and an `ignored` reaction is recorded. A scheduled job performs expiry using the durable drain pattern. |
| A2-R7 | **Briefing and card touchpoints.** New gap kinds are not picked up automatically, so each of these must be updated by hand: `BriefingFactsService.ts:886-901` (the mapping for each kind), the `needsYouPresenter.ts` case, `mostUrgent.ts`, the sets in `NeedsYouCard.tsx`, keys in `lib/business-os/translations/{en,he,es}.ts`, and `gapFixAction` if it applies. Dev confirms the list. |
| A2-R8 | In-app approval only (D-2). The briefing may link to the app. |
| A2-R9 | Approval routes verify that the item belongs to the authenticated user before doing anything. |

### Acceptance criteria

- [ ] A held send from each sender kind (`payment_reminders` worker, `lead_responses` worker, `insight_actions` worker, the `chase_overdue_invoices` agent, the `follow_up_stalled_deals` agent) is not sent when that worker or agent runs.
- [ ] A held agent send leaves the agent run reported as successful, with the held count visible.
- [ ] The held item appears in Needs-you and in the next briefing, with its reason, in en, he and es.
- [ ] Send, Edit and send, and Don't send each give the expected result and exactly one reaction.
- [ ] Approving a reminder for an invoice paid in the meantime sends nothing and says why.
- [ ] After 3 days plus one scheduler run, an unattended item is `expired`, nothing was sent, the card copy shows, and exactly one `ignored` reaction exists. Running the job twice adds no second record.
- [ ] Another user cannot view, approve or expire the item.

---

## 9. A3: Rule checks at one choke point

### Requirements

| ID | Requirement |
|---|---|
| A3-R1 | **One shared pre-send choke point.** Every automatic sender of a job (chaser worker, agent plugin action, advisor dispatch) calls one pre-send gate immediately before it sends. The gate asks J-R2 (is this sender the owner of the job), J-R3 (cross-queue dedupe) and the A3 rule checks, in that order. If it holds, it writes the A2 held item. No automatic sender can reach a client without passing it. `sendInvoiceChase`, which is already shared by the agent and advisor paths, shows the shape. It is not yet the only path, because `PaymentReminderService` sends its own reminders. |
| A3-R2 | **Jobs the checks apply to in Phase A:** invoice chasing (before due and overdue), quote chasing (first chase, last call, tail), and the lead first reply (subject to OQ-5). The gate runs for **every** sender of these jobs: <ul><li>`PaymentReminderService` (both halves)</li><li>`chase_overdue_invoices` agent</li><li>advisor `chase_invoice`</li><li>`chase_quotes` (`quote_chase`, `quote_last_call`)</li><li>`follow_up_stalled_deals` agent</li><li>`reply_to_enquiries` `invite` / `chase`</li></ul> Other jobs go through the same gate for J-R2 and J-R3 and run no A3 checks, so the Phase C checks have one place to attach. |
| A3-R3 | **Owner presses are not checked.** Needs-you one-tap sends are the owner's approval (J-R8). |
| A3-R4 | **Check 1, unusual amount:** trips when the amount is over 2x the median of what this business has invoiced or had approved, **in the same currency**. Amounts are never converted or summed across currencies. |
| A3-R5 | Below 5 paid invoices in that currency, check 1 holds the send for approval and records "not enough history yet" (OQ-6, decided). |
| A3-R6 | **Check 2, never paid:** trips when the client has no completed payment to this business. |
| A3-R7 | The checks are rule-based code that reads through repositories: no LLM, no plugin-specific rules. |
| A3-R8 | Every gate decision is stored with the send: pass, hold or refuse, the inputs (amount, currency, median, sample size, paid-before, owner of the job), and the sender. Phase C is calibrated from this. |
| A3-R9 | Reason copy is plain and translated, for example "This is more than twice what you usually charge" and "This client hasn't paid you before". No em dash, and the Hebrew is gender-neutral. |

### Acceptance criteria (one block per sender)

Shared fixture: median ₪500 (ILS), a ₪1,200 invoice and quote, and a client who has never paid.

- [ ] **`PaymentReminderService`, before-due:** a ₪1,200 reminder is held with `amount_over_normal`. A ₪900 reminder to a client who has paid before is sent.
- [ ] **`PaymentReminderService`, overdue milestones:** the same results as above.
- [ ] **`chase_overdue_invoices` agent:** the ₪1,200 chase is held, not sent. The run reports success with one held item.
- [ ] **Advisor `chase_invoice`:** ~~the ₪1,200 chase is held. The never-paid client's chase is held with `never_paid`.~~ *Replaced by SA workplan ruling W-Q11:* the advisor never owns `invoice_chase` (A0-R22, J-R6). New enqueues are refused. A queued row that reaches `sendInvoiceChase` is refused `owned_by:<handler>`, and is never sent or held. `sendInvoiceChase`'s A3 behaviour is proven through the `chase_overdue_invoices` agent row above.
- [ ] **`chase_quotes`, `quote_chase` and `quote_last_call`:** a ₪1,200 quote reminder is held.
- [ ] **`follow_up_stalled_deals` agent:** a ₪1,200 quote reminder is held. The run reports success.
- [ ] **`reply_to_enquiries`:** behaves as decided in OQ-5, with a test either way.
- [ ] **Bypass guard:** a source guard test fails if any code path in the J-R9 sender list sends to a client without calling the gate.
- [ ] **Currency:** with history only in USD, an EUR reminder does not use the USD median.
- [ ] **Both checks trip:** one held item listing both reasons.
- [ ] Gate inputs are stored for passes, holds and refusals.

---

## 10. A4: Lead alert for email enquiries

### Problem

When the receptionist files a new email enquiry (`enquiry_received`), the owner gets no alert. Website leads get one through `lib/services/LeadAlertService.ts` `notifyOwnerOfLead`.

### Requirements

| ID | Requirement |
|---|---|
| A4-R1 | When `draftClientReplies.steps.json` or `draftClientRepliesOutlook.steps.json` files a new enquiry, the owner gets the same lead alert as website leads, through `notifyOwnerOfLead`. No second alert service. |
| A4-R2 | The alert links to the contact in the app. It has no approve link and no reply link. |
| A4-R3 | One alert per new enquiry. Re-running the receptionist on the same email does not alert again. |
| A4-R4 | Step5d "FILED, NOT ANSWERED" and its comment are unchanged. |
| A4-R5 | The alert respects `lead_alert_email_enabled`. |
| A4-R6 | Agent plans live in `pilot_steps` (memory: "Agent plans live in the database"). The change must reach deployed agents, not only the JSON file. Dev states how. |
| A4-R7 | ~~In J terms, the filed enquiry enters the lead job. `reply_to_enquiries`, if enabled, is its first-reply sender and passes the A3 gate like any other lead.~~ **Struck by SA (2026-12-07).** `notifyOwnerOfLead({ kind: 'enquiry' })` also runs an LLM call (`recommendLeadReply`) and queues a `lead_responses` `invite` (`LeadAlertService.ts` ~:380-445). Routing email enquiries through it unchanged would start **automatic booking-link emails to strangers who emailed in**. That breaks the Overview promise ("nothing sends automatically that is not already sent today") and goes further than D-6. In Phase A the email path is **alert only**: no invite queued, no LLM call. Whether email enquiries should enter `reply_to_enquiries` is OQ-14, for the owner. |

### Acceptance criteria

- [ ] An unknown sender's email, filed as an enquiry, produces exactly one owner alert linking to the contact and no draft, on Gmail and on Outlook.
- [ ] Two receptionist runs over the same email produce one alert.
- [ ] The alert matches website lead alerts apart from the source label, in en, he and es.

---

## 11. Non-functional requirements and constraints

- **CLAUDE.md rules 1 to 8:**
  - repositories only
  - Zod on every route input
  - Pino with `correlationId`
  - a `user_id` filter on every query
  - no hardcoded model names
  - strict TypeScript
  - SA reviews the new patterns (held store, reaction store, job registry, pre-send gate)
- **Security:**
  - Crons, queue workers, the expiry job and the gate run with the service role, so they use `tenant-isolation-guard`.
  - Production responses never expose internals.
- **Money:**
  - Agents never move money.
  - Money is never summed or compared across currencies.
  - Invoice and service currency are the authority.
- **Copy:**
  - All new strings in en, he and es.
  - Hebrew gender-neutral.
  - No em dash in user-facing copy.
  - Plurals correct at one.
- **Entitlements:** if anything is gated by plan, follow `business-os-entitlements`. BA proposal: no gating, because this is a safety and learning feature.
- **Migrations:**
  - through `supabase-ops`: reserved number, pre-check, rollback in the header, checker
  - applied through `env-change-protocol`, with a probe that can fail
- **Platform design:** no plugin-specific rules in the gate, the checks or any prompt.
- **Performance:**
  - Reaction writes never make the owner's action wait.
  - `learnAttention` and the J resolver run once per `buildBusinessState` or per send, never once per card.
- **Audit:** approve, edit, reject and expire are logged through `AuditTrailService` without blocking.
- **Accessibility:** new controls can be reached by keyboard and are labelled.

---

## 12. Pilot success measures

Checkpoints are at weeks 2, 6 and 12. Targets are for week 6:

| Measure | Definition | Direction |
|---|---|---|
| Clean-approval rate | `approved` without edit ÷ all reactions on held items and Needs-you sends, per type per week | rising |
| Edit rate | `edited` ÷ (`approved` + `edited`), per type per week | falling |
| Dismissals plus expiries | `dismissed` + `expired` + `ignored` per owner per week | falling |
| Hold precision | share of held items sent unchanged (a high share means checks hold too much) | tracked |
| Double contact | client messages per job per entity inside the minimum interval | zero |
| Lead alert reach | email enquiries filed vs alerts sent | equal |

**What A1 must capture so Phase B can compute these:**

- For every reaction: user, recommendation type, job, creating sender, reaction, sub-reason, draft outcome, time and surface.
- For every gate decision: inputs and outcome.
- For every held item: reasons, held at, resolved at and outcome.
- For every card and item: when it was shown. This is the denominator for the rates.

All of this must be computable per owner, per type and per week from stored data, without reading logs.

---

## 13. Out of scope / future roadmap

| Phase | Content | What Phase A must leave room for |
|---|---|---|
| **B** | Quiet a type after 3 dismissals or expiries in a row; ask "not relevant or not now?"; a view of the pilot measures | Run lengths per type (A1-R4); the sub-reason field |
| **C** | After 10 clean approvals in a row, the owner may switch a type to automatic; a full out-of-range guard including the AI check; an off switch and history | Clean-approval runs (A1-R4); stored gate inputs (A3-R8); a single gate (A3-R1) where the mode for each type is read |
| Later | The AI "negative last message" check (`bos-llm-call-standards`); push; WhatsApp; email approvals; a hypotheses reviewer if generation is paused | Attaches at the A3-R1 gate |

---

## 14. Open questions

- [x] **OQ-1 Held and reaction store design.** Should held state be a status or column on each chaser queue, or one `held_actions` table? Agent sends have no queue row, which favours the table. *BA suggestion:* one `held_actions` table referencing the originating queue row or agent run, so there is one release/reject/expire path for every sender (A2-R2). For reactions, one table keyed by recommendation type. **Ruled (SA, 2026-12-07):** one new table for **every pre-send gate decision** (working name `client_send_decisions`). Holds are rows in it, not a separate table, and no queue gets a held status. One existing table for **every owner reaction**: `owner_insight_history`, widened, not a second reaction table. Details in SA ruling R-1. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-2 Merge the lead follow-up queues.** Should advisor `followup_nudge` move into `lead_responses`, or should a constraint span both queues? *BA suggestion:* merge, following the one-invoice-chaser precedent. **Ruled (SA, 2026-12-07):** do not merge the tables. `lead_responses` is "one per thing, ever" (`UNIQUE (kind, contact_id, entity_id)`), while the nudge serves four jobs (lead, rebook, win-back, abandoned checkout) and is dated by day. The "one dedupe key" is the gate's claim on (job, entity) in `client_send_decisions` (R-1, R-3), which every sender of the job writes, including both queues and the agents. The nudge's private 30-day `lead_responses` check is replaced by the gate in the same slice. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-3 Snooze path.** *BA suggestion:* wire snooze into the card, and remove the unreachable path only if SA agrees. **Ruled (SA, 2026-12-07):** wire "Not now" into the card through the existing POST `snooze`. Default 7 days. Zod bounds `snoozeUntil` to the future and at most 30 days ahead; today it is unbounded client input. `InsightDetailModal`, `useInsights.selectInsight` and GET `insights/[id]` are **left in place, untouched**, and recorded in the module doc as "unreachable, retained", to be reviewed at week 6 (owner rule: surgical edits). (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-4 Backfill.** *BA suggestion:* no backfill. Start clean on pilot day 1. **Ruled (SA, 2026-12-07):** no backfill of reactions or gate decisions. Existing `owner_insight_history` rows stay and are read through the A1-R1 mapping at read time, within the 90-day window (R-5). The scattered `crm_activities` and audit records are not imported. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-5 Check 2 on the first lead reply.** Every new lead has "never paid", so applying it would hold every first reply. **Decided (owner, 2026-12-07):** check 2 (never paid) applies only to money messages (invoice and quote chasers). The first lead reply is not held by it and keeps its 15-minute cancel window. (raised by: BA | status: resolved)
- [x] **OQ-6 Thin history.** **Decided (owner, 2026-12-07):** until the business has at least 5 paid invoices in that currency, check 1 HOLDS every automatic money chaser for approval, with the reason "not enough history yet". This overrides A3-R5's pass-through. **History counted (owner, 2026-12-08):** both the "at least 5" threshold and the median count paid invoices AND successful booking or checkout payments (`payment_transactions` with status `succeeded`, the existing "paid" predicate), in the same currency, over the last 12 months; a payment that settled an invoice already counted is counted once. (raised by: BA | status: resolved)
- [x] **OQ-7 Hypotheses.** **Decided (owner, 2026-12-07):** pause generation (the `insight-hypotheses` cron stops writing); code and data stay so it can be switched back on once a reviewer screen exists. (raised by: BA | status: resolved)
- [x] **OQ-8 How long the expired card stays.** **Decided (owner, 2026-12-07, BA suggestion accepted):** until the briefing has named it once, at most 24 hours. (raised by: BA | status: resolved)
- [x] **OQ-9 Weight sizes.** *BA suggestion:* below one severity band, the same convention as the concern lift. **Ruled (SA, 2026-12-07):** the concern lift is a ×1.35 multiplier and **can** exceed a band, so it is not the convention to copy. One severity band is 7.5 points (`SEVERITY_WEIGHTS_MAP` steps of 0.25 × `SCORE_WEIGHTS.severity` 30). Reactions and outcome verdicts act **only through the existing 10-point preference term**, clamped to [`MIN_PREFERENCE` 0.2, 1.0]. That bounds the total move from neutral to -3 / +5 points, under one band. No new multiplier. Exact magnitudes are in R-6. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-10 Allowlist and J refusals.** *BA suggestion:* record them as queue outcomes with a reason, not as owner reactions. **Ruled (SA, 2026-12-07):** agreed. Every refusal and suppression is a `client_send_decisions` row with `decision = 'refuse'` and a reason code (`owned_by:<sender>`, `sent_by_owner`, `duplicate_within:<job>`, `allowlist_suppressed`, `resolver_unreadable`). The originating queue row goes terminal with the same reason. Never written to the reaction store, never read by `learnAttention`. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-11 Job registry shape.** Should the registry be a new declaration that `OPERATIONAL_AUTOMATIONS` and `AUTOMATION_AGENTS` reference by job id, or should the existing `worksAlongside`, `coversGap`, `coversProcess` and `carriedOutBy` fields be promoted into it? *BA suggestion:* promote the existing fields, so there is no fourth registry, and add the job id to each entry. **Ruled (SA, 2026-12-07):** promote, with no fourth list of senders. One `JobId` string union, plus a required `jobId` on each `OPERATIONAL_AUTOMATIONS` entry that contacts a client, each `AUTOMATION_AGENTS` entry whose plan sends, each `TRIGGERABLE_PROCESSES` entry, and each Needs-you send action. The order of senders and their windows are **derived** from fields that already exist (`carriedOutBy`, `worksAlongside`, `coversGap`, the stop rule via `planInputs`, the milestones via `overdueMilestones`), never re-declared. `coversProcess` is replaced by "same `jobId`" and removed once its readers move over. Details in R-2. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-12 Where the gate lives for agents.** Agents send through `business-os` plugin actions via BizQL. *BA suggestion:* call the gate inside the plugin action's send function, as `invoices.remind` → `sendInvoiceChase` already does. The plan JSON then needs no change and cannot bypass it. **Ruled (SA, 2026-12-07):** agreed, with one sharpening. The gate is called inside the **shared send function of each job**, not in the `MutateExecutor` handler, so queues, agents, advisor dispatch and buttons all pass through it. Each function takes a **required** `sender` argument with no default (the `sendBookingLink` `trigger` precedent). No plan JSON or `pilot_steps` change is needed for the gate. The list of functions is in R-3. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-13 `payment_reminder_enabled` defaults to TRUE with no UI.** **Decided (owner, 2026-12-07), in scope for Phase A:** before-due and overdue reminders become ONE switch, the `chase_invoices` card, which shows the full schedule. New businesses start with it off. Existing businesses keep their current behaviour and see it on the card. (raised by: BA | status: resolved) *SA note, facts only, not reopening:* the one-switch send behaviour already shipped on 2026-11-09 (`f9acad90`): `chase_invoices_enabled` gates every reminder type, and its column default is `false`. What Phase A still owes is (a) the `invoice_unpaid` gap and its card copy, which still read `payment_reminder_enabled` (F-1), (b) the card hint showing the full schedule (before-due, milestones, agent tail), and (c) stale comments in `gaps/automations.ts` and `needsYouPresenter.ts`. No migration is needed.
- [x] **OQ-14 Do email enquiries enter `reply_to_enquiries`?** **Decided (owner, 2026-12-07):** no. Email enquiries get the owner alert only; the platform never writes first to a stranger who emailed in. Revisit after the pilot. (raised by: SA | status: resolved)
- [x] **OQ-15 Automatic client emails with no owner switch** (abandoned-checkout recovery, day-before intake reminder; SA findings). **Decided (owner, 2026-12-07), in scope for Phase A:** each gets a visible switch on its chaser card. Existing businesses keep today's behaviour and can see and turn it off; new businesses start with it off. Both senders pass the shared send gate. (raised by: SA | status: resolved)

---

## 15. Risks

| Risk | Mitigation |
|---|---|
| The prioritizer refactor changes ranking unexpectedly | Before-and-after comparison on fixtures |
| A sender is missed and bypasses the gate | J-R9 sender list guard plus A3 bypass guard |
| The J resolver refuses sends wrongly, so nothing goes out | Fails open to the owner (J-R5): the item shows in Needs-you, never silently dropped; refusals are recorded |
| Held items pile up and reminders stop | Expiry is visible; dismissals and expiries are measured; precision reviewed at week 2 |
| Agent runs report failure when sends are held | A2-R3: held counts as success, with the count shown |
| Unstable medians on thin pilot data | Minimum sample rule; inputs stored |
| A4 change lands only in JSON | A4-R6; QA verifies on a deployed agent |
| Removing duplicate advisor sends feels like a lost feature | Detectors are kept; cards name who handles the job |
| Docs drift again | Counts kept only in the module doc, with a date |
| Localhost writes to production | Verify on fixtures or the designated test account; never use the chat eval account |

---

## 16. Notes on integration points

| Area | Files / tables |
|---|---|
| Learn and rank | `lib/business-os/insight/learn/attention.ts`, `learn/buildLearned.ts`, `prioritizer/InsightPrioritizer.ts`, `prioritizer/whatSheCaresAbout.ts`, `state/buildBusinessState.ts` |
| Advisor | `components/business-os/insight/InsightAdvisorCard.tsx`, `InsightDetailModal.tsx`, `hooks/useInsights.ts`, `app/api/business-os/insights/route.ts`, `insights/[id]`, `automation/AutomationManager.ts`, `insight/coverage/coveredDetectors.ts` |
| Advisor dispatch | `kernel/TriggerableProcesses.ts`, `automation/InsightActionEnqueuer.ts`, `lib/services/InsightActionDispatchService.ts` (`sendInvoiceChase`), `lib/repositories/InsightActionRepository.ts`, `insight_actions` |
| Chasers | `lib/business-os/gaps/automations.ts` (`OPERATIONAL_AUTOMATIONS`), `lib/services/PaymentReminderService.ts`, `PaymentReminderRepository.ts`, `LeadResponseRepository.ts`, `LeadResponseDispatchService`, `IntakeReminderService`, `/api/cron/abandoned-bookings`, `sendQuoteReminder`, `sendBookingLink`, `20260918_one_invoice_chaser.sql` |
| Agents | `lib/business-os/automations/catalog.ts`, `agents/*.steps.json`, `automations/install.ts` (`planInputs`), `pilot_steps`, the BizQL `business-os` plugin actions |
| Who handles this | `lib/business-os/gaps/coverage.ts`, `gaps/definitions.ts` (`handledBy`), `BriefingFactsService.ts:407-427` |
| Reactions | `owner_insight_history`, `InsightRepository.logHistory`, the new reaction store, `crm_activities`, `lib/business-os/mail/draftOutcome.ts` |
| Needs-you and gaps | `NeedsYouCard.tsx`, `gaps/types.ts`, `gaps/definitions.ts`, `needsYouPresenter.ts`, `mostUrgent.ts`, `gapFixAction` |
| Briefing | `BriefingFactsService.ts` (:704-733, :886-901) |
| Approval pattern | BizQL `ConfirmationStore` (`command_sessions`) |
| Receptionist and alerts | `draftClientReplies.steps.json` (step5d ~:615), `draftClientRepliesOutlook.steps.json`, `lib/services/LeadAlertService.ts` |
| Translations | `lib/business-os/translations/{en,he,es}.ts` |
| Docs to update | `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md`, `docs/workplans/BUSINESS_OS_INSIGHT_HEART_PLAN.md`, `docs/workplans/MY_ADVISOR_REMAINING_WORK.md` |

---

## SA Requirement Review

**Reviewed by SA, 2026-12-07**
**Verdict:** Approved with changes. Dev may write the workplan on the basis of the rulings below. The workplan comes back to SA before any code is written.

### Corrections made in this doc

| # | Where | Was | Now (verified in code) |
|---|---|---|---|
| C-1 | Job matrix, invoice before due | switch `payment_reminder_enabled` | `chase_invoices_enabled` has gated every reminder type since 2026-11-09. `payment_reminder_enabled` gates nothing (see F-1) |
| C-2 | Job matrix, invoice overdue | "days 1/3/7"; "old `invoice_chase` rows are swept" by `20260918` | default milestones are `[3, 7, 14]`; the migration only carried the switch. The sweep skips `carriedOutBy` entries in code |
| C-3 | Job matrix, all `(confirm)` cells | unverified | traced and marked **(SA)**: `payment_reminders` has no DB dedupe, only code floors. Agents have no BizQL claim on these paths. The button bypasses the cooldown. `send_booking_link` relies on the shared claim. Abandoned recovery and the day-before intake reminder have **no owner switch**. Intake has no exclusion between its two senders |
| C-4 | Job matrix, advisor booking reminder | "not excluded" | excluded in code (stands down on the switch or an existing `meeting_reminder` row) |
| C-5 | Job matrix, advisor invoice chase | "No" | "Partly": the shared 7-day per-contact cooldown applies |
| C-6 | Job matrix, receptionist | "drafts only" | it also **sends portal doors** automatically (`sendPortalDoor`); added to the J-R9 sender list |
| C-7 | Section 6 header | 18 detector mappings; guardrails act as dedupe | 15 mappings. The `COMMON_GUARDRAILS` on processes are not enforced on the live path |
| C-8 | A0.3, section 16 | `InsightRepository` path implied under `lib/repositories/` | `lib/business-os/insight/repository/InsightRepository.ts`. `BriefingFactsService` is `lib/business-os/briefing/BriefingFactsService.ts` |
| C-9 | A4-R7 | email enquiry enters `reply_to_enquiries` | struck. It would start automatic sends to strangers. Alert only; OQ-14 raised for the owner |
| C-10 | OQ-13 | fully to build | the send side already shipped; what remains is listed under OQ-13 |

### New findings (not in the BA audit)

| # | Finding | Effect | Where it lands |
|---|---|---|---|
| F-1 | `invoice_unpaid` decides "the chaser will get to this" from `payment_reminder_enabled` (default TRUE, gates nothing), while sends are gated on `chase_invoices_enabled` (`gaps/definitions.ts` ~:826-832; copy in `needsYouPresenter.ts` ~:1270) | A business with the card off is told a reminder is coming and none goes out: audit finding 2's failure, on the Needs-you card | Slice 2 (honesty). Becomes a resolver input in J |
| F-2 | Hard-coded "7 days" in the `chase_overdue_invoices` find and in `sendInvoiceChase` (`CHASE_COOLDOWN_DAYS`, `tailBoundary`), against owner milestones that default to `[3, 7, 14]` | Chaser and agent windows overlap on days 8 to 14. The owner's setting and the agent disagree, which J-R1 forbids | J-R1: the window comes from `overdueMilestones` / `planInputs` |
| F-3 | `sendBookingLink({ reminder: true })` claims `booking_link_chase` **per contact, ever**, and four senders share it (lead `chase`, `follow_up_new_enquiries`, `rebook_quiet_clients`, `win_back_quiet_clients`). `invite_contacts` reports `sent: true` when the result is `alreadySent` (`MutateExecutor.ts` ~:540) | Accidentally the strongest cross-sender dedupe in the system, and also a defect: a contact chased once as a lead can never be rebooked or won back, and the agent's run report counts sends that did not happen | J: the gate's interval claim per job is added. The `alreadySent` honesty fix lands in slice 5b (corrected from "slice 4", which changes no send path). *SA workplan ruling W-Q9:* the ever-claim is **kept** in Phase A, because removing it would allow rebook and win-back sends that are blocked today. Removing it is for the owner after the pilot |
| F-4 | Abandoned-checkout recovery and the day-before intake reminder have **no owner switch** | Two automatic client senders with no consent, unlike every `OPERATIONAL_AUTOMATIONS` entry | ~~Not in Phase A unless the owner asks.~~ **Superseded by owner decision OQ-15:** each gets a visible switch in Phase A, in slice 2 (migration 20261144; existing businesses keep today's behaviour, new businesses start off). Both also pass the gate for J-R2/J-R3 (slice 5b) |
| F-5 | `IntakeReminderService` stamps after sending, with no claim | Overlapping hourly runs can double-send (`durable-queue-drain` violation) | Slice 5b (corrected from "slice 4"): the gate's claim row fixes it; no separate queue work |
| F-6 | The A0-R1 single reader (`learnAttention`) queries `owner_insight_history` directly, outside a repository (rule 1) | The guard test would bless a rule-1 breach | R-5: the query moves to a repository method; `learnAttention` interprets only |

### Rulings (detail behind the OQ answers)

**R-1 Stores (OQ-1, OQ-10). One table per job, and no per-queue held status.**
- **`client_send_decisions` (new):** one row per pre-send gate decision, from every automatic sender and every owner press. Columns, at minimum: `user_id`, `job_id`, `entity_type`, `entity_id`, `contact_id`, `sender`, `decision` (`pass`, `hold`, `refuse`, `owner`), `reasons text[]`, `inputs jsonb` (A3-R8: amount, currency, median, sample size, paid-before, job owner), `origin` (queue name + row id, or agent id + run id + plugin action), `message jsonb` (the exact message, on holds), and the hold lifecycle on the same row: `hold_status` (`held`, `released`, `released_edited`, `rejected`, `expired`, `superseded`), `held_at`, `expires_at`, `resolved_at`.
- **The pass row is the claim.** It is inserted **before** the send (the `sendBookingLink` claim-first doctrine), so it is also the J-R3 dedupe record and the A3-R8 input record. A held item is the same row with `decision = 'hold'`. There is one release, reject and expire path, whichever sender held it.
- **Queue rows never carry a held state.** A held, refused or superseded queue row goes to its queue's own terminal "not sent" state, with a reason pointing at the decision row: `skipped` on `lead_responses` and `insight_actions`. On `payment_reminders` it is a new documented terminal value `skipped`, which needs no migration because the column has no CHECK. The admin queue page's fixed label table (`buildQueueItemsView`) must learn it. Workers therefore skip held work "by construction" (A2-R3).
- **Reactions: `owner_insight_history`, widened, is the one reaction store.** `insight_id`, `detector_id`, `category` and `severity` become nullable. Add `recommendation_type`, `reaction` (the D-1 vocabulary), `sub_reason`, `job_id`, `gap_id`, `action_id`, `entity_type`, `entity_id`, `contact_id`, `created_by_sender`, `draft_outcome`, `surface`, `send_decision_id`, `hidden_until`. Add a CHECK that at least one of `insight_id`, `gap_id` or `send_decision_id` is set, and a partial UNIQUE on `send_decision_id` so one held item gets one reaction. A new table was rejected: it would be a second reaction store, and would need registering in `businessOwnedTables`, the purge descriptors and the operator test-account cleanup, all of which already know this table.
- **State vs event, stated once.** `hold_status` on the decision row is queue state, read by workers and expiry. The reaction row is the learning event, read only through `learnAttention`. Release and expiry write both **in one transaction** (RPC), the same way `insights.status` and `owner_insight_history` relate today.
- **One writer:** a new `OwnerReactionRepository` in `lib/repositories/` (`new-repository` skill). `InsightRepository.logHistory` delegates to it, and A0-R9's error handling lives there.

**R-2 Job registry (OQ-11).** `JobId` union in `lib/business-os/jobs/` (pure data, no repository imports, same rule as `gaps/automations.ts`). `jobId` is required on every entry listed under OQ-11, so the J-R9 guard can be a type-level and test-level check. Order and windows are derived (F-2): chaser window = the owner's milestones; agent window = after the chaser's last milestone, up to `planInputs(...).stop_after_days`; then the owner. `coversProcess` is removed once `coveredDetectors.ts`, the advisor card and `DETECTOR_TO_PROCESS` readers match on `jobId`. `pairedAgentRelation: 'gates'` stays: it describes consent, not ownership.

**R-3 Resolver and gate (J-R2 to J-R5, A3-R1, OQ-12).**
- **One resolver:** `whoHandles(jobId, entity, facts)` is pure. Beside it, one loader batches its reads (switches, `coverageByBoth`, queue state) **once per `buildBusinessState` and once per sender run per user**, never per card or per row. Needs-you, the advisor, the briefing, the A0-R6 copy and the gate all call it. `coverage.ts` and `handledBy` become its inputs.
- **Fail open has two meanings and both are kept.** For display, unknown means `owner`: show it (today's `coverage.ts` rule). For sending, unknown means do not send automatically. The queue row is **deferred** (`next_attempt_at`), not made terminal, and a `refuse` row with `resolver_unreadable` is written. A transient read error must not end a chase for good.
- **One gate:** `preSendGate({ userId, jobId, entity, sender, message, amount?, currency? })`, server-only, reading through repositories. It runs in order: ownership (J-R2), then the claim (J-R3), then the A3 checks (slice 7). `sender: 'owner'` records an `owner` row and skips the checks (J-R8). An owner row also supersedes pending queue rows and live holds for the same job and entity (`sent_by_owner`).
- **The J-R3 claim is DB-enforced:** an RPC `claim_client_send(...)`, `SECURITY DEFINER`, revoked from `anon`/`authenticated`. It takes `pg_advisory_xact_lock` on (user, job, entity), checks for a `pass`/`owner` row inside the job's minimum interval, and inserts the pass row in the same transaction.
- **Called inside these shared send functions** (the J-R9 list, which Dev completes): `PaymentReminderService` dispatch (at **dispatch**, not at schedule time, per `durable-queue-drain` step 6), `sendInvoiceChase`, `sendQuoteReminder`, `sendBookingLink`, the lead `invite`/`chase` dispatch, `followupNudge`, `bookingReminder`, the meeting reminder dispatch, `chaseIntake`, `IntakeReminderService`, `sendAbandonedRecoveries`, the `recover_abandoned_checkouts` plugin send, and `sendPortalDoor`. Generic `contacts.send` from an **agent run** is in the list too. From chat it is an owner-confirmed action (`ConfirmationStore`) and records an `owner` row.
- **Agent outcome honesty:** a held or refused send returns `data` with `{ held | skipped, reason }`, never `error` (A2-R3; `sendPortalDoor` and `remind_invoices` already document why).

**R-4 Held items (A2).** The expiry is one `SECURITY DEFINER` RPC `expire_held_sends(p_batch)`. It claims with `FOR UPDATE SKIP LOCKED`, sets `expired`, and inserts the `ignored` reaction in the same transaction; the partial UNIQUE makes a second run a no-op. It runs inside an **existing** drained cron (the lead-responses dispatch run), so no new `vercel.json` entry is needed. If Dev wants its own cron, that is an `env-change-protocol` step. Release and reject are conditional updates (`WHERE hold_status = 'held'`), so approve and expire racing resolve to one. Routes follow `new-api-route`: `getUser`, Zod, then `findById(decisionId, userId)` failing closed **before** anything else (A2-R9). Release re-reads the target entity user-scoped, re-checks it is still open, and calls the same send function with `sender: 'owner'`. **Edit and send:** the senders use fixed templates. "Edit" means an owner note above the template's fixed content (amounts, pay link), passed as an explicit parameter the template renders, never free text replacing the template. Dev scopes this per sender in the workplan. A1-R11's `client_reply_waiting` age-out is written by the same job, with a unique key on (gap, entity).

**R-5 Single reader (A0-R1 to A0-R5, A1-R4).** Only `OwnerReactionRepository` selects from `owner_insight_history`, with two methods: `listSince(userId, since)` for `learnAttention`, and `listActiveHides(userId, now)` for the Needs-you "Not now" filter. Only `learnAttention` **interprets** reactions. The A0 guard test asserts both. **Window: 90 days** (A0-R5). Snooze counts as `dismissed` with sub-reason `snoozed` (A1-R1). On a failed read, `learnAttention` logs at `error` and returns the existing `unreadable` state; the prioritizer treats that as neutral. The prioritizer stops querying, and the caller passes `state.learned` in. Where the prioritizer runs without a built state (the detect cron), Dev threads `buildLearned` through; SA reviews that in the workplan.

**R-6 Ranking magnitudes (OQ-9, A0-R14/R15, A1-R13).** All inside `calculatePreferenceScore`, clamp unchanged:
- Reactions map onto the existing rates: `approved` and `edited` count as engaged. `dismissed` counts toward the dismiss rate (-0.3 weight). `ignored` and `expired` count at the "left" weight (-0.15). `viewed` is exposure only.
- No effect below 3 reactions for a type in the window.
- Outcomes: each `improved` +0.05, capped at +0.15. Each `worsened` or `unchanged` -0.05, capped at -0.10. `unmeasurable` 0.
- The covered multiplier (×0.4) and the concern lift (×1.35) are untouched.
- **Scope:** in Phase A the ranking effect applies to **advisor cards only**. Needs-you reaction stats are captured and exposed for Phase B, but do **not** reorder or hide Needs-you rows beyond the owner's own "Not now". A to-do list that demotes work the owner skipped would breach the `coverage.ts` principle: never hide work.
- **A1-R7 "Not now"** on a Needs-you row hides it until the start of the next business-local day (`user_preferences.timezone`; if NULL, 24 hours), via `hidden_until`.

**R-7 A0 items SA was asked to decide.** A0-R11: retain the modal, `selectInsight` and GET `[id]` (OQ-3). A0-R16: **remove** `DetectorEngine.runForAllUsers`: no callers anywhere, including scripts and tests, and an unclaimed cross-user fan-out is a tenant-isolation hazard if it is ever wired. A0-R12/R13: pause per OQ-7 through `env-change-protocol`, with a probe that fails if a hypothesis row appears after the change.

**R-8 A4.** Alert only (C-9). Use an explicit plugin action invoked by a new step after step5d, not a hook keyed on the `email-enquiry` tag inside the generic `create_contacts`. The alert fires only when the step **created** the contact, and claims first: a `crm_activities` `lead_alert_sent` row per contact. `notifyOwnerOfLead` gains an alert-only path: no `invite` queued, no LLM call, so there is still one alert service. **Reaching deployed agents (A4-R6):** the fingerprint `refreshPlan` in `automations/install.ts` rewrites `pilot_steps` when the agent list is read. That only happens when the owner opens the agents list, so Dev states how pilot accounts are guaranteed the new plan (for example a one-off refresh run, recorded as an env-change step), and QA verifies on a deployed agent's `pilot_steps`.

### Architectural risks

| Risk | Ruling / mitigation |
|---|---|
| A fourth registry, second reader or second gate creeping back | R-2 (no sender list, derived windows), R-5 (one selector, one interpreter, guard test), R-3 (one gate, required `sender` argument, J-R9 + A3 bypass guards). Any `.from('client_send_decisions')` or `.from('owner_insight_history')` outside its repository fails a source guard |
| Rule 1: several sender functions already call `supabaseServer` directly (`sendInvoiceChase`, `followupNudge`, `LeadBookingLinkService`, `IntakeReminderService`, `gaps/definitions.ts`) | The gate, resolver, stores and routes use repositories only. Touched lines must not add new direct queries. Existing ones are flagged in the workplan, not silently extended (Deprecated table) |
| Tenant isolation on service-role paths (gate, expiry, release, claim RPC) | `tenant-isolation-guard`: `userId` always comes from the row being processed (`row.user_id`, `ctx.userId`), never from a payload. The decision insert is built from an allow-list. Expiry inserts reactions with the held row's `user_id`. RPCs are revoked from `anon`/`authenticated`. RLS on `client_send_decisions`: owner may select their own rows; writes go through the service role only (the `20261004_payment_tables_write_lockdown` shape). Test: a foreign decision id returns `access_denied` before any effect |
| `durable-queue-drain` | Gate at dispatch, not enqueue. Expiry by claim RPC. Held/refused queue rows terminal. F-5 fixed by the claim row. No new cron unless Dev chooses one (then `env-change-protocol`, after the RPCs exist) |
| Resolver error stops all chasing | Defer, do not make it terminal (R-3). The item shows in Needs-you. Each refusal is a row, so QA can count them |
| Owner press racing a claimed automatic send | The advisory lock serialises them. The press always sends (J-R8); the automatic sender loses at its claim |
| A3 holds most money chasers early on (OQ-6 + check 2) | Expected and owner-decided. Hold precision is reviewed at week 2 from `client_send_decisions` |
| Prioritizer refactor moves rankings | Before/after fixture diff in the QA report (A0 acceptance) |
| A4 reaches only the JSON | R-8 |
| Entitlements | Nothing in scope imports `lib/business-os/entitlements/` (checked). No plan gating (BA proposal accepted). If any slice adds such an import, the `business-os-entitlements` checklist applies at code review |
| V6 / platform principles | No plugin-specific rules in the gate or the checks. `jobId` is declared data on our own catalogue, not compiler logic |
| Logging | None of the files Phase A touches currently contains `console.*` (checked); keep it that way |

### Slice plan (each separately shippable, in this order)

| # | Slice | Contents | Migration | Env change |
|---|---|---|---|---|
| 1 | **A0-read: one reader, honest ranking** | A0.1 (R-5), A0.3, A0.6 (R-6 outcomes), A0.7 (remove `runForAllUsers`); `OwnerReactionRepository` read methods + `logHistory` delegation | none | none |
| 2 | **A0-honesty: cards say only what will happen** | A0.2 (no automate offer at the paused rung; server refusal writes no row), A0.4 snooze on the card (Zod-bounded), F-1 fix + OQ-13 remaining copy, A0.10, A0.11, A0-R20 comment; A0.8 docs | none | none |
| 3 | **Hypotheses pause + A4 alert** (independent, parallel with 2) | OQ-7 pause; R-8 alert-only path, new plan step, deployed-agent refresh | none | hypotheses pause: **after deploy**, user-executes tier if it touches production settings. `pilot_steps` refresh: **after deploy** |
| 4 | **J-1: registry and resolver, read-only** | `JobId` + `jobId` on entries (R-2), `coversProcess` folded, `whoHandles` + loader, Needs-you/advisor/briefing read it, J-R6 (advisor offers no send where an owner exists), J-R9 guard. **No send path changes** | none | none |
| 5 | **J-2: the gate at send (ownership + claim, no A3 rules)** | `client_send_decisions` + `claim_client_send` RPC + repository; gate in every R-3 function; J-R8 supersede; F-2 windows; F-3 interval claim replaces the ever-claim, `alreadySent` honesty; F-5; agent skipped-not-failed; `payment_reminders` `skipped` label | **M-1** `client_send_decisions` (incl. hold lifecycle columns) + claim RPC: additive, **before merge**, after SA code review and the user's diff approval | none |
| 6 | **A1: reactions** | **M-2** widen `owner_insight_history`; every Needs-you action recorded server-side (A1-R5 inventory), "Not now" (`hidden_until`), discard, sender tagging, guard tests | **M-2**: relaxes NOT NULLs and adds columns, so deployed code keeps working: **before merge** | none |
| 7 | **A2: held for approval** | `held_for_approval` gap kind and every A2-R7 touchpoint, approve/edit/reject routes, **M-3** `expire_held_sends` RPC, expiry inside the existing cron, en/he/es copy. The gate **can** hold from here, but nothing triggers a hold yet | **M-3** (RPC + partial UNIQUE on `send_decision_id`): additive, **before merge** | none, if expiry rides the existing cron |
| 8 | **A3: the two rule checks switched on** | check 1 (same-currency median of paid invoices, last 12 months, under 5 paid = hold, OQ-6) and check 2 (no succeeded payment and no paid invoice from the contact; money jobs only, OQ-5); A3-R8 inputs; per-sender acceptance tests | none | none |

Order rationale: honesty and the single reader come first because they change nothing that is sent. The resolver (4) ships read-only before anything enforces it. The gate (5) enforces ownership before any hold exists. Reactions (6) come before held items (7) because release and expiry write reactions. The hold UI (7) ships before the checks (8) so a hold always has somewhere to show. Each slice runs the ship drill on its own.

### Approval
[x] Requirement approved with the changes above. Proceed to the workplan. The workplan must cover: the full J-R9 sender list, `recordManualSend` on conflict, the per-sender "edit" scope (R-4), how the prioritizer receives `state.learned` in the detect cron (R-5), and the deployed-agent refresh for A4 (R-8).

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-08 | J-R2 annotated with its Phase A reading | SA ruling S5a-D1, recorded by Dev in slice 5b: literal for the invoice job; one message per job per entity per interval for the others |
| 2026-12-08 | Owner decision on OQ-6's history | The amount check's history (the "at least 5" and the median) counts paid invoices and succeeded booking or checkout payments, same currency, last 12 months; a payment that settled a counted invoice counts once. Built in slice 8 |
| 2026-12-07 | SA workplan review: findings table and A3 acceptance aligned | F-3 and F-5 land in slice 5b, not slice 4. F-4 is superseded by OQ-15 (switches in slice 2). F-3 keeps the ever-claim in Phase A (W-Q9). The advisor `chase_invoice` acceptance is replaced by a refusal test (W-Q11). Full rulings are in the workplan's SA Workplan Review |
| 2026-12-07 | SA requirement review: Approved with changes | Traced every (confirm) cell and corrected the matrix: payment_reminders has no DB dedupe; agents have no BizQL claim on their send paths; the Needs-you invoice press bypasses the cooldown; advisor booking reminder is excluded; abandoned recovery and the day-before intake reminder have no owner switch; intake senders are not mutually exclusive; the receptionist sends portal doors; 15 detector mappings, not 18; process guardrails are not enforced. Struck A4-R7 (would start automatic sends to strangers) and raised OQ-14 for the owner. Ruled OQ-1/2/3/4/9/10/11/12: one gate-decision table holding claims and holds, owner_insight_history widened as the one reaction store, no queue merge, job id promoted onto existing entries, gate inside each job's shared send function. Six new findings (F-1 to F-6). Eight-slice build order with migration timing |
| 2026-12-07 | Added J: one owner per job | Owner addition: everything in sync with the chasers and agents that do the same job. Job matrix built from code across chasers, agents, advisor dispatch and Needs-you buttons. Requirements: one active sender per job per client enforced at send time; one cross-queue dedupe; one "who handles this" resolver read by all three surfaces. A3 now runs at one shared pre-send gate for every automatic sender, with acceptance criteria per sender. A1 records reactions the same way whichever sender created the item. Audit finding 9 folded into J. Noted that `TRIGGERABLE_PROCESSES` has 4 processes and 18 detector mappings. OQ-11 to OQ-13 added |
| 2026-12-07 | Created | Phase A of the learning loop: A0 audit fixes, A1 reaction capture with one reader, A2 held-for-approval gap with 3-day expiry, A3 rule checks, A4 email enquiry lead alert. Phases B and C named as out of scope |
| 2026-12-07 | Owner decisions OQ-5, OQ-6, OQ-13 | Never-paid check skips the first lead reply; under 5 paid invoices in a currency the amount check holds; before-due and overdue reminders merge into one switch, off for new businesses, in scope |
| 2026-12-07 | Owner decisions OQ-7, OQ-8 | Pause the hypotheses cron; expired card stays until the briefing names it once, at most 24 hours |
| 2026-12-07 | Owner decisions OQ-14, OQ-15 | Email enquiries: alert only. Abandoned-checkout recovery and day-before intake reminder get visible switches (existing keep behaviour, new businesses off), in Phase A |

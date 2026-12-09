# Requirement: Business OS Learning Loop, Phase B

> **Last Updated**: 2026-12-09

**Created by:** BA
**Date:** 2026-12-08
**Status:** **Implemented: Phase B complete** (B-0 to B-6 and the finalize round, 2026-12-09; see the [workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md) §15b). ENV-B4 (`ADVISOR_QUIETING_ENABLED`) set by the owner in Vercel production on 2026-12-09, verification pending the next production deploy. The 36 hidden-list labels are approved (OB-12); the failed-press toast reuses approved wording (OB-13). Migration 20261154 awaits SA's text re-check after CR-F-1 before it is applied (ENV-B6). Earlier: SA requirement review done 2026-12-08: approved with changes (see [SA Requirement Review](#sa-requirement-review)). OQ-B3, OQ-B5 and OQ-B10 ruled. Copy (5.3) approved by the owner (OB-8).

## Overview

Phase B has two parts, both approved in scope by the owner.

- **B1 (owners see it): quieting.** When an owner turns down the same kind of advisor advice 3 times in a row, that kind goes quiet and the app asks once: "not relevant, or not now?". The detector keeps running. The owner can see every quiet kind and bring it back. B1 is a normal platform feature and behaves the same for every account.
- **B2 (admin only): learning loop measures.** The six success measures of Phase A §12, per business and per week, for **any** Business OS business the admin opens. The admin chooses the week range in the section. B2 fits into the existing admin platform: a section in the Businesses drawer and a Health tile. It does not add a standalone page. It is read-only and computed from stored data only.

**Pilot accounts get no special treatment** (owner decision OB-4). Nothing stores which accounts are in the pilot, and no feature switches on per account. The pilot owners see exactly what every owner sees. The admin follows them by opening their businesses, and reads weeks 2, 6 and 12 for themselves.

Phase B sends nothing new to any client, changes no chaser, agent or hold check, and keeps the act stage capped at `act_on_approval`.

Phase A is the base: [BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md) and its [workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md). Phase A §13 says what B is.

---

## Table of Contents

1. [Decisions carried in](#1-decisions-carried-in)
2. [Owner decisions on Phase B](#2-owner-decisions-on-phase-b)
3. [User stories](#3-user-stories)
4. [What exists today (verified 2026-12-08)](#4-what-exists-today-verified-2026-12-08)
5. [B1: Quieting advisor advice](#5-b1-quieting-advisor-advice)
6. [B2: Measures in the admin platform](#6-b2-measures-in-the-admin-platform)
7. [Non-functional requirements](#7-non-functional-requirements)
8. [Data touched](#8-data-touched)
9. [Out of scope / future roadmap](#9-out-of-scope--future-roadmap)
10. [Open questions](#10-open-questions)
11. [Risks](#11-risks)
12. [Suggested slice plan](#12-suggested-slice-plan)
13. [SA Requirement Review](#sa-requirement-review)
14. [Change History](#change-history)

---

## 1. Decisions carried in

These are not reopened here.

| # | Decision | Source |
|---|---|---|
| DB-1 | Reaction vocabulary `approved / edited / dismissed / ignored / expired`; one reaction store (`owner_insight_history`, widened); one reader and interpreter (`learnAttention`) | Phase A D-1, R-1, R-5 |
| DB-2 | Recommendation type: `detector_id` for advisor cards, job id plus action for Needs-you items, `<job>:<sender>` for held sends | Phase A A1-R2 |
| DB-3 | Reaction effects apply to **advisor cards only**. Needs-you rows are never hidden or reordered beyond the owner's own "Not now" (the `coverage.ts` principle: never hide work) | Phase A SA ruling R-6 |
| DB-4 | Detectors are never deleted; fix when they fire, not whether they exist | Owner memory |
| DB-5 | The advisor speaks of trends; it does not chase what a chaser or agent handles | Owner memory, Phase A J-R6 |
| DB-6 | Act stage stays at `act_on_approval`; agents never move money; money is never summed across currencies | CLAUDE.md, Phase A |
| DB-7 | The B2 measures live in the existing admin platform, placed in its current structure, not as a standalone new page | Owner instruction, 2026-12-08 |

---

## 2. Owner decisions on Phase B

Recorded 2026-12-08. These close the matching open questions in section 10.

| # | Decision | Closes | Where it lands |
|---|---|---|---|
| OB-1 | Quieting applies to **advisor types only**. Needs-you rows and held items are never quieted | OQ-B1 | 5.1, B1-R1, B1-R5 |
| OB-2 | No `ignored` for advisor cards in B1. The run counts what is recorded today (Dismiss and Not now) | OQ-B2 | B1-R2 |
| OB-3 | The question has **two answers** only, Not relevant and Not now. No "Keep showing" button | OQ-B4 | B1-R6 |
| OB-4 | **No special treatment and no pilot-only config.** Owner, verbatim: "Exactly as the platform work. These account need to show us as admin how the system behave or will behave so no changes to the pilot users". So: no stored pilot list (the proposed `learning_loop_pilot` key is dropped); B1 behaves the same for every account, and any rollout flag is platform-wide, with no per-account or pilot-specific switch-on date; the B2 measures section works for any business in the drawer; the admin picks which businesses to watch by opening them ("Manually") and picks the week range in the section, defaulting to the last 12 weeks; weeks 2, 6 and 12 are the admin's own reading and are not stored or marked | OQ-B6, OQ-B8 | Overview, B1-R12, 6.1, B2-R4, B2-R5, B2-R8, slices |
| OB-5 | **No pilot overview page** in Phase B | OQ-B7 | 6.1, section 9 |
| OB-6 | **Not now lasts 30 days** (unanswered counts as Not now) | OQ-B9 | B1-R8 |
| OB-7 | The Health tile for double contact stays, **across all businesses** | (confirms D-B2-1) | 6.1, B2-R3 |
| OB-8 | **The copy in 5.3 is approved as written**, in en, he and es (recorded 2026-12-08, after the SA review) | 5.3 "owner approves" | 5.3, slices B-5 and B-6 |
| OB-9 | **SB-3 confirmed: dismissals already inside the 90-day window count toward the first run after switch-on.** There is no fresh-start date. Some owners will therefore be asked on their first Dismiss or Not now after the flag goes on (recorded 2026-12-08, after the SA review) | SA review "Needs the owner" | SB-3, B1-R3, slice B-4 |
| OB-10 | **A failed answer to the quiet question has its own line.** The spell the press already started stays (unanswered counts as Not now, 30 days), so "Nothing was hidden" would be untrue there. New key `insights.quiet.answerError` (5.3), used only when saving an answer fails; `insights.quiet.error` stays for Show again (B-6) (recorded 2026-12-09, SA code review B-5, CR-B5-2) | CR-B5-2 | 5.3, B1-R10, slice B-5 |
| OB-11 | **A failed Show again says the advice is still hidden.** "Nothing was hidden" described the wrong thing on the undo path: a failed Show again leaves the type hidden. The existing key `insights.quiet.error` (used only by Show again) is reworded, no new key: en "That didn't save. This kind of advice is still hidden. Please try again.", he "השמירה לא הצליחה. המלצות מהסוג הזה עדיין מוסתרות. כדאי לנסות שוב.", es "No se pudo guardar. Este tipo de consejo sigue oculto. Inténtalo de nuevo." (recorded 2026-12-09, SA code review B-6, CR-B6-1) | CR-B6-1 | 5.3, B1-R10, slice B-6 |
| OB-12 | **The 36 hidden-list labels are approved as written** (en, he, es): a static `insight.detector.<id>` label for the 26 detectors that had none and for all 10 `correlated_*` stories, as listed in the workplan's "Copy for owner approval (labels)" (recorded 2026-12-09, finalize round) | Workplan §15b, F.1 (WR-12) | B1-R9, slice B-6 |
| OB-13 | **A Dismiss / Not now / Got it the server did not save says so.** Owner: "fix all issues". New key `insights.action.failed`, shown as an error toast, with the already-approved wording of `setup.clock.failed` copied word for word: en "That did not save. Please try again.", he "זה לא נשמר. נסו שוב.", es "No se guardó. Inténtalo de nuevo." No new wording (recorded 2026-12-09, SA Code Review: Finalize, ruling 2) | SA finalize ruling 2 | B1-R10, the press |

---

## 3. User stories

- As an owner, when I keep turning down one kind of advice, I want it to stop appearing, and to be asked once whether it is irrelevant or just badly timed, so the advisor stops repeating itself.
- As an owner, I want to see which kinds of advice are hidden and bring any of them back in one press.
- As an owner, I want work that is waiting for me (Needs-you items, messages held for my OK) to stay visible no matter how often I skip it.
- As the platform admin, I want to open any business in the Businesses drawer and see its six measures per week over a range I choose, so I can read how the system behaves for the businesses I am watching, including at weeks 2, 6 and 12 of the pilot.
- As the platform admin, I want the Health landing to turn red if any client is ever contacted twice for the same thing inside the minimum interval.

---

## 4. What exists today (verified 2026-12-08)

| Fact | Where | Effect on Phase B |
|---|---|---|
| `learnAttention` returns `byType` with `counts`, `exposures`, `recent`, `negativeRun` and `cleanApprovedRun` per recommendation type, over a 90-day window | `lib/business-os/insight/learn/attention.ts`, `learn/types.ts` | B1 reads `negativeRun`. The run already counts `dismissed`, `expired` and `ignored`; an `approved` breaks it; exposures (`viewed`) do not |
| A snooze ("Not now" on an advisor card) is read as `dismissed` with sub-reason `snoozed` | `attention.ts` `readRow` | "Not now" counts toward the run |
| Advisor cards write only the legacy `action` column through `logInsightAction` (`acted`, `automated`, `dismissed`, `snoozed`, `viewed`). They never record `ignored` or `expired`. `seenAndLeft` is deliberately **not** called "ignored" | `attention.ts` header, workplan S6-D8 | For advisor types the run is made of Dismiss and Not now presses only (OB-2) |
| `owner_insight_history` has `sub_reason` and `hidden_until` (since 20261147). `OwnerReactionRepository.listActiveHides` reads active hides of any age; only the gaps route calls it (guarded) | workplan slice 6 | B1 can store the owner's answer and the quiet period without a new column (see OQ-B3) |
| Advisor `viewed` is written **once per insight** (status `new` to `viewed`); every showing only bumps `insights.surface_count` | `app/api/business-os/insights/route.ts` `case 'view'` | No weekly advisor exposure exists. No §12 measure needs one (see G-3) |
| Needs-you exposure: one `viewed` row per (user, gap, entity, business-local day), written by the gaps GET; held items are typed `<job>:<sender>` | workplan W-Q10, slices 6 and 7 | Denominator exists for Needs-you and held items |
| `client_send_decisions` holds every gate decision (`pass`, `hold`, `refuse`, `owner`), the hold lifecycle (`released`, `released_edited`, `rejected`, `expired`, `superseded`), `reasons`, `inputs`, `send_failed_at` | Phase A R-1, migrations 20261145, 20261149, 20261150 | Hold precision and double contact are computable |
| Email enquiry alert claim (a `crm_activities` row with `activity_type = 'lead_alert_sent'`; *SA correction S-1: it is an activity type, not a column*) is **deleted** on a definite non-send (`disabled`, `no_owner_email`, `send_failed`); every other skip (`known_contact`, `already_alerted`, `unreadable`, `claim_failed`, `no_enquiry`, `access_denied`, `no_contact`) writes nothing, and `threw` **keeps** the claim | `lib/business-os/leads/alertOwnerOfEmailEnquiry.ts`, workplan S3-1, S3-8 | Lead alert reach cannot tell a legitimate skip from a miss, and a `threw` reads as alerted (gap G-1) |
| ~~Other gaps that drop rows by age (`enquiry_unanswered` 14 days, `meeting_unmarked`, `meeting_auto_completed`) record no `expired`~~ *SA correction S-2:* `enquiry_unanswered` age-outs **are** recorded as `expired` / `aged_out` since slice 7 (`lib/business-os/reactions/ageOutEnquiries.ts`, run by the lead-response cron after the reply age-out; workplan C7-2). `meeting_unmarked` and `meeting_auto_completed` are deliberately not recorded (SA ruling S7-D10: housekeeping, not declined advice) | workplan S7-D10, C7-2 | G-2 is closed; measure 3 counts from the slice 7 deploy |
| `owner_insight_history.insight_id` is `ON DELETE CASCADE` to `insights` | `20260801_create_insights.sql` | Deleting an insight deletes its advisor history (risk G-5) |
| Open findings are refreshed in place (`mayRaiseAgain`) | `lib/business-os/insight/lifecycle/mayRaiseAgain.ts` | A quiet type that keeps firing updates its row rather than piling up new ones (Dev confirms) |
| Admin platform: sidebar sections Monitor (Health `/admin`, Scheduled jobs & queues, Audit trail, Archiving), Money, Businesses (`/admin/users` with a per-business drawer), Settings | `app/admin/components/AdminSidebar.tsx` | B2 placement, section 6.1 |
| Businesses drawer: `BusinessDetail.tsx` hosts `BusinessOsPanel.tsx`, built from `DrawerBox`, `PartPurpose`, and the `Fold` / `ShowMoreList` helpers in `drawerFolds.tsx`; it reads `GET /api/admin/business-os/accounts/[accountId]/summary` | `app/admin/users/components/` | B2 adds one section and one route in the same shape |
| Health landing: tiles from `GET /api/admin/health-summary`, colours from data rules in `lib/admin/health/rules.ts`; **a new metric is code and goes back to SA** (rules header, SA C-11). Green is never data | `lib/admin/health/` | The double contact tile needs SA review |
| `/admin/learning-system` is the **old AgentsPilot agent memory dashboard** (parked, URL-only), unrelated to this learning loop | `AdminSidebar.tsx` parked section | B2 must never be added there or named so it is confused with it |

---

## 5. B1: Quieting advisor advice

### 5.1 How the SA ruling R-6 conflict is resolved (owner decision OB-1)

R-6 says reactions may reorder or hide **advisor cards only**, and Needs-you rows must never be hidden beyond the owner's own "Not now". B1 respects it by construction:

- **Quieting applies only to advisor recommendation types** (`surface = 'advisor'`, type = `detector_id`).
- **Never quieted:** Needs-you rows, held-for-approval items, anything in the briefing's Needs-you part, and any chaser or agent. These are real work or a real send waiting for a decision. Skipping them three times does not make the work go away.
- Quieting is not an inferred ranking weight. It is an owner-visible, owner-undoable hide, the same kind of thing as the existing snooze, and the owner is asked about it. R-6's "less than one severity band" bound on ranking is unchanged.

### 5.2 Requirements

| ID | Requirement |
|---|---|
| B1-R1 | **Type.** A quietable type is an advisor recommendation type: the `detector_id` (Phase A A1-R2). Needs-you, held and any other surface are never quietable (OB-1). |
| B1-R2 | **What counts toward the run.** The run is `learnAttention`'s `negativeRun` for the type: consecutive `dismissed`, `ignored` or `expired` reactions, newest first. On advisor cards that means **Dismiss** and **Not now** presses (a snooze is `dismissed` with sub-reason `snoozed`). B1 adds no `ignored` for advisor cards (OB-2). Exposures (`viewed`) neither count nor break the run. |
| B1-R3 | **What resets the run.** Any `approved` or `edited` reaction of the type (acting on a card, handing it to an agent). A quiet spell also **consumes** the run: after a type goes quiet, only reactions newer than the reaction that triggered it count toward the next spell. Undo (B1-R9) starts the count from zero. Reactions older than the 90-day window drop out, as today. |
| B1-R4 | **Threshold.** The type goes quiet when the run reaches **3**. |
| B1-R5 | **What quiet means.** <ul><li>The detector keeps running, its findings are still written and refreshed, and outcome measurement continues (DB-4).</li><li>No card of a quiet type is shown on any advisor **push** surface: the dashboard advisor card (incl. story cards) and My Day's pending insights. Dev lists every such surface in the workplan. *SA correction S-7 (workplan review): the daily briefing, its email and the weekly digest carry no advisor lines today (`BriefingFactsService` reads no `insights` row; `InsightPrioritizer.getDigestInsights` has no caller). A guard keeps the briefing that way, and any future advisor line there must read the quiet part.*</li><li>A quiet type is still answered when the owner **asks** for it (for example in chat), and it appears in the hidden list (B1-R9).</li><li>Needs-you, held items, chasers and agents are untouched (OB-1).</li><li>Quiet is computed by the single reader (`learnAttention`), not in the prioritizer or a surface (DB-1). Surfaces read the result.</li></ul> |
| B1-R6 | **The question, asked once.** When the press that brings the run to 3 is made, the card asks: "Is it not relevant to your business, or just not now?" with exactly two answers, **Not relevant** and **Not now** (OB-3). The question is shown once per quiet spell. Closing it without an answer quiets the type as **Not now** and records it as unanswered. |
| B1-R7 | **How the answer is stored.** In the one reaction store, in the A1 `sub_reason` field of the reaction that triggered the spell (or of one spell row, per SA, OQ-B3): `quiet_not_relevant`, `quiet_not_now` or `quiet_unanswered`. The end of the quiet period is stored as a date (`hidden_until` or as SA rules). The state must survive the 90-day window: a "not relevant" answer given 100 days ago still holds. |
| B1-R8 | **How long.** **Not now** and **unanswered**: **30 days** (OB-6). **Not relevant**: until the owner brings it back. When a "not now" period ends, cards of the type show again and the run starts from zero. |
| B1-R9 | **See and undo.** The advisor card shows a footer line when at least one type is quiet: "{count} kinds of advice hidden" with a "Show list" link. The list names each quiet type in plain words (its card title or detector label; Dev confirms the source), its reason, and until when. Each row has **Show again**, which ends the quiet at once. Undo is recorded (a reaction-store row or a state change, per OQ-B3) and audited without blocking. |
| B1-R10 | **Fails open.** If the quiet state cannot be read, cards are shown as today and the error is logged once (Pino, `{ err }`). A failed answer or undo write is reported to the owner and logged; it never hides a card the owner did not agree to hide. |
| B1-R11 | **Server-side writes.** The answer and the undo go through the existing advisor POST (`/api/business-os/insights`, Zod-validated, `findById(insightId, userId)` before anything) or a sibling route per SA, through `OwnerReactionRepository` only. The browser never writes reactions. |
| B1-R12 | **Same for every account (OB-4).** B1 behaves identically for every business. No account list, no per-account or pilot-specific switch-on. If a rollout flag is used, it is one platform-wide, server-only flag (`isAdvisorQuietingEnabled()`, `ADVISOR_QUIETING_ENABLED`, absent = off), switched on for everyone at once under `env-change-protocol`; its switch-on date is the env-change record, not a per-account value. When off, nothing in 5.2 changes what an owner sees; `negativeRun` is still computed. |
| B1-R13 | **No new ranking weight.** The R-6 preference-term magnitudes are unchanged. Quiet is a display filter on top of ranking, not a multiplier. |

### 5.3 Copy (proposed, owner approves)

No em dash. Hebrew is gender-neutral (passive forms and infinitives). Spanish uses "tú", as the existing Business OS strings do.

| Key | en | he | es |
|---|---|---|---|
| `insights.quiet.prompt.title` | You've passed on this kind of advice 3 times in a row. | המלצה מהסוג הזה נדחתה 3 פעמים ברצף. | Has descartado este tipo de consejo 3 veces seguidas. |
| `insights.quiet.prompt.question` | Is it not relevant to your business, or just not now? | זה לא רלוונטי לעסק, או רק לא עכשיו? | ¿No es relevante para tu negocio o simplemente ahora no? |
| `insights.quiet.answer.notRelevant` | Not relevant | לא רלוונטי | No es relevante |
| `insights.quiet.answer.notNow` | Not now | לא עכשיו | Ahora no |
| `insights.quiet.done.notNow` | Got it. This kind of advice is hidden for 30 days. | המלצות מהסוג הזה יוסתרו ל-30 יום. | Entendido. Este tipo de consejo queda oculto durante 30 días. |
| `insights.quiet.done.notRelevant` | Got it. This kind of advice won't be shown again. You can bring it back any time. | המלצות מהסוג הזה לא יוצגו יותר. אפשר להחזיר אותן בכל עת. | Entendido. No volveremos a mostrar este tipo de consejo. Puedes recuperarlo cuando quieras. |
| `insights.quiet.footer` (one) | 1 kind of advice hidden | סוג המלצה אחד מוסתר | 1 tipo de consejo oculto |
| `insights.quiet.footer` (other) | {count} kinds of advice hidden | {count} סוגי המלצות מוסתרים | {count} tipos de consejo ocultos |
| `insights.quiet.showList` | Show list | הצגת הרשימה | Ver la lista |
| `insights.quiet.list.title` | Hidden advice | המלצות מוסתרות | Consejos ocultos |
| `insights.quiet.row.until` | Hidden until {date} | מוסתר עד {date} | Oculto hasta el {date} |
| `insights.quiet.row.notRelevant` | Hidden: not relevant | מוסתר: לא רלוונטי | Oculto: no es relevante |
| `insights.quiet.row.showAgain` | Show again | להציג שוב | Volver a mostrar |
| `insights.quiet.undone` | This kind of advice will show again. | המלצות מהסוג הזה יוצגו שוב. | Este tipo de consejo volverá a mostrarse. |
| `insights.quiet.error` (OB-11: a failed Show again) | That didn't save. This kind of advice is still hidden. Please try again. | השמירה לא הצליחה. המלצות מהסוג הזה עדיין מוסתרות. כדאי לנסות שוב. | No se pudo guardar. Este tipo de consejo sigue oculto. Inténtalo de nuevo. |
| `insights.quiet.answerError` (OB-10: a failed answer only) | That didn't save. For now this kind of advice is hidden for 30 days. Please try again. | השמירה לא הצליחה. בינתיים המלצות מהסוג הזה מוסתרות ל-30 יום. כדאי לנסות שוב. | No se pudo guardar. Por ahora este tipo de consejo queda oculto durante 30 días. Inténtalo de nuevo. |

### 5.4 Acceptance criteria

- [ ] Three consecutive Dismiss or Not now presses on one detector's cards show the question once, with exactly two answers; the fourth card of that detector is not shown on the dashboard advisor card or in My Day's pending insights (S-7: the briefing has no advisor lines).
- [ ] An `approved` reaction between the second and third dismissal prevents quieting (run reset).
- [ ] Exposures between dismissals do not break or extend the run.
- [ ] Not relevant: the type stays hidden after 100 days (beyond the 90-day window), until Show again.
- [ ] Not now and unanswered: the type returns after 30 days, and a single later dismissal does not re-quiet it (the run starts from zero).
- [ ] The question is never shown twice in one quiet spell.
- [ ] Show again makes the type's next card visible on the next load, and the next quiet needs 3 new negative reactions.
- [ ] The detector's findings are still written while quiet (detector count unchanged; the detector's insight row keeps being refreshed).
- [ ] Three "Not now" presses on one Needs-you gap, and three "Don't send" on held items of one type, hide nothing and ask nothing (guard test plus a unit test).
- [ ] With the quiet-state read mocked to fail, every card shows and one error line is logged.
- [ ] Another user's insight id on the answer or undo route returns 404 with no write.
- [ ] No code path reads an account list or a per-account switch to decide whether B1 applies (source guard: the only switch is the platform-wide flag).
- [ ] All new strings exist in en, he and es; no em dash (translation parity and copy guard).
- [ ] With the flag off, what owners see is unchanged (before/after fixture).

---

## 6. B2: Measures in the admin platform

### 6.1 Placement (decision D-B2-1, confirmed by OB-4, OB-5, OB-7)

| Piece | Where it lives | Why |
|---|---|---|
| **Per-business weekly measures** | A new **"Learning loop measures"** section in the Businesses drawer (`BusinessOsPanel.tsx`), closed by default behind the existing `Fold`, built from `DrawerBox` / `PartPurpose`, per-type detail behind `ShowMoreList`. Works for **any** Business OS business. A range control in the section chooses the weeks (B2-R5) | The drawer is already "everything about one business" and has the fold, error-copy and summary-route patterns. The admin picks which businesses to watch by opening them (OB-4) |
| **Double contact alarm** | A new Health tile **"Double contact"** on `/admin` (Monitor), from `GET /api/admin/health-summary`, counted **across all businesses** | Double contact should be zero platform-wide. Red when it is not is exactly what Health is for (OB-7) |
| **Pilot overview** | **Not built** (OB-5) | With 2 or 3 businesses, opening their drawers answers the checkpoint question |
| **Pilot list or pilot config** | **None** (OB-4). No settings key, env var or table records pilot accounts | Pilot accounts must show how the system behaves for everyone |
| **Not** `/admin/learning-system` | That page is the parked AgentsPilot agent memory dashboard. B2 neither uses nor links it, and the section label always says "learning loop" | Prevents confusing two unrelated "learning" features |

Neither new piece has an action button. Both follow the Admin Layout Standard (`ADMIN_LAYOUT_STANDARD_REQUIREMENT.md`, `ADMIN_LAYOUT_FOLLOWUPS_REQUIREMENT.md`): shared states, `readJsonBody` / `readAdminResponse`, UTC times through `formatUtc`, an error-copy table complete for every route error code.

### 6.2 Requirements

| ID | Requirement |
|---|---|
| B2-R1 | **Admin gate.** Every new route under `app/api/admin/` calls `requireAdmin` as its first statement; the drawer lives under `/admin`, protected by the layout's `requireAdminPage`. Each new handler gets a row in the register in `ADMIN_IDENTIFICATION_AND_ACCESS.md`. Never `profiles.role` or `app_metadata.role`. |
| B2-R2 | **New route:** `GET /api/admin/business-os/accounts/[accountId]/learning-loop?weeks=<1..12>` or `?from=<YYYY-MM-DD>` (exactly one, Zod-validated; neither means `weeks=12`). Same order as the summary route: `requireAdmin` → Zod `accountId` uuid and query (400) → platform account (409) → `isBusinessOsTenant` (500 / 404) → reads. One failed read becomes `{ status: 'error' }` for its measure, not a failed request. |
| B2-R3 | **Health tile:** extend `GET /api/admin/health-summary` with one tile `learning_loop_double_contact` and its metrics (`doubleContact7d`, `doubleContact24h`), counted across all businesses (OB-7). Rule: red at 1 or more in the last 7 days. Grey "unavailable" ("Could not check just now") when the decision store is unreadable; grey "Not measured yet" before the counted-since date; amber when a read hits its row ceiling (as built, SA B-3 review). Green only when proven clear, by the evaluator (Health rule C-10R). A new metric is code, so this goes to SA. |
| B2-R4 | **No pilot membership (OB-4).** Nothing stores which businesses are in the pilot or when it started. The section is the same for every business. The admin chooses which businesses to look at by opening them in the Businesses list. |
| B2-R5 | **Week range, chosen manually (OB-4).** The section has one range control: "Last N weeks" (choices 4, 8, 12; default **12**) or "From {date}" (a start-date picker; weeks then run in 7-day blocks from that date up to today, at most 12). Default weeks are complete UTC weeks, Monday to Sunday, ending with the last complete week; the current partial week is shown separately as "this week so far". No checkpoint is stored or marked: weeks 2, 6 and 12 are the admin's own reading (pick "From" the pilot start date to read them). Exposure days are business-local (W-Q10); the small edge at week boundaries is stated in the section's purpose line. The chosen range is not saved. |
| B2-R6 | **The six measures**, per week, each with its numerator and denominator shown (n), computed only from stored rows (table 6.3). A rate with denominator 0 shows "no data", never 0%. |
| B2-R7 | **Per type.** Measures 1 and 2 also show per recommendation type per week, folded (`ShowMoreList`). |
| B2-R8 | **Counted since.** Each measure states the earliest date its source has data (the deploy of the Phase A slice that writes it), and counts from the later of that date and the start of the chosen range. |
| B2-R9 | **One interpretation of reactions.** The A1-R1 mapping (legacy `action` to reaction) and the run and type rules live in one pure module shared by `learnAttention` and B2. B2 does not re-implement them. The store guard's allow-list gains the new admin read methods only by SA ruling (OQ-B5). |
| B2-R10 | **Cross-account reads are admin-only and by design.** New repository methods (on `OwnerReactionRepository`, `ClientSendDecisionRepository`, `CRMActivityRepository`, and, *SA correction S-3*, `CRMContactRepository` for the `email-enquiry` tag, which lives on `crm_contacts.tags`, and `AuditTrailRepository` for the G-1 records) take the admin-selected `accountId`, are marked unscoped-by-design for admin use only, page past the 1,000-row cap, and return an error rather than a partial result. The Health tile's platform-wide count is the only read across all accounts. |
| B2-R11 | **Read-only.** No route or control changes owners' data, sends anything, or writes outside logging. The range control only changes what is read. |
| B2-R12 | **No money.** None of the six measures needs an amount; no money figure is shown or computed. If one is ever added, it is per currency and never summed. |
| B2-R13 | **No personal content.** Counts, rates, type ids and their plain labels only. No client name, email, message body or owner-written text. The business name appears only as the drawer already shows it. Logs carry `accountId` and counts, never the business name. |
| B2-R14 | **Exposure shown as context.** Each week also shows "items shown" (Needs-you and held exposures) so a quiet week is not read as a good one. |

### 6.3 The six measures, exactly

Populations follow Phase A §12. "Needs-you sends" are Needs-you reactions whose stored `job_id` is set (a job that contacts a client); "held items" are reactions with `gap_id = 'held_for_approval'`. *SA correction S-4:* keyed on the stored `job_id`, not on mapping `action_id` through `NEEDS_YOU_ACTIONS`: a "Not now" row stores `action_id = 'not_now'` and an aged-out row stores none, and both carry the job. Navigation-only actions store no job (`'none'` is written as null), so G-4 stays outside by construction.

| # | Measure | Numerator | Denominator | Source | Target |
|---|---|---|---|---|---|
| 1 | Clean-approval rate | `approved` (not edited; `no_draft` and `unknown` draft outcomes count as approved, A1-R9) | all reactions on held items and Needs-you sends | `owner_insight_history` | rising |
| 2 | Edit rate | `edited` | `approved` + `edited`, same population | `owner_insight_history` | falling |
| 3 | Dismissals plus expiries | count of `dismissed` + `expired` + `ignored`, every surface, split by item kind: advisor (`insight_id` set), Needs-you (`gap_id` set, not held), held (`gap_id = 'held_for_approval'`). *SA correction S-5:* not by the `surface` column, which is null on legacy advisor rows and `system` on aged-out rows. Quiet-state rows are never counted (SA ruling SB-3) | none (a count per week) | `owner_insight_history` | falling |
| 4 | Hold precision | holds resolved `released` (sent unchanged) | holds resolved `released` + `released_edited` + `rejected` + `expired`; `superseded` shown apart and excluded; also split by reason code (a hold with two reasons counts under each) | `client_send_decisions` (`decision = 'hold'`) | tracked (high means the checks hold too much) |
| 5 | Double contact | pairs of client messages for the same (job, entity) inside that job's minimum interval (`JOB_KEYS`) where the **later** one is automatic. Messages are `pass` and `owner` rows with `send_failed_at` null. Jobs with no automatic interval are excluded. An owner press after an automatic send is shown apart as "owner repeats", allowed by J-R8. `refuse duplicate_within` rows are shown as "doubles prevented" | none (a count) | `client_send_decisions` | zero |
| 6 | Lead alert reach | email enquiries filed that got an owner alert (a `lead_alert_sent` activity for that person, less any G-1 record with reason `threw`) | email enquiries filed (`enquiry_received` activity on a contact tagged `email-enquiry`) minus legitimate skips (per SA ruling SB-6), once G-1 is fixed | `crm_activities`, `crm_contacts` (tag), `audit_trail` (the G-1 record) | equal |

### 6.4 Data check: does Phase A store everything §12 needs?

| # | Gap | Effect | Smallest fix | Slice |
|---|---|---|---|---|
| G-1 | A definite non-send of the email enquiry alert deletes its claim, and `known_contact` writes nothing, so a miss cannot be told from a legitimate skip | Measure 6 cannot be computed honestly | Record every non-alert with its reason as one audit row (`AuditTrailService`, non-blocking; new event e.g. `BOS_LEAD_ALERT_NOT_SENT`, reason `disabled` / `known_contact` / `no_owner_email` / `send_failed`). Audit rows are stored data, not logs. The timeline stays honest (S3-8 unchanged) | B-0 |
| G-2 | ~~Only `client_reply_waiting` writes `expired` when a row ages out~~ | | **Closed, already built** (SA correction S-2): `enquiry_unanswered` is recorded by `ageOutEnquiries.ts` since slice 7; the meeting gaps are ruled out (S7-D10). Nothing to do in B | none |
| G-3 | Advisor exposure is written once per insight, not per showing or per day | No advisor rate per week | **No fix.** No §12 measure is an advisor rate. Stated in the section so nobody divides by it | none |
| G-4 | Navigation-only Needs-you actions (`write_quote`, `bill_stage`, `mark_meeting`, `send_invoice`, `mark_delivered`) record no reaction (S6-D4) | Shown items with no recorded reaction | **No fix in B.** They are outside the "Needs-you sends" population of measures 1 and 2. The section labels them "shown, no reaction recorded" and never calls them ignored | none |
| G-5 | `owner_insight_history.insight_id` cascades on insight delete | An insight deletion would erase advisor reactions | **Checked by SA (ruling SB-8):** no product path deletes single `insights` rows in normal operation. The only deletes are whole-account ones that remove the history too anyway (owner business reset via purge descriptors, operator test-account cleanup, account deletion), plus a one-off demo-seed migration and a dev script. Risk accepted; a source guard keeps it true | B-0 (guard only) |
| G-6 | ~~Pilot membership and start date are stored nowhere~~ | | **Not a gap** (OB-4): nothing pilot-specific is stored; the admin picks the range manually | none |
| G-7 | Sends before the Phase A gate deploy have no decision rows | Early weeks of measures 4 and 5 are empty | **No fix.** B2-R8 "counted since" | none |

Everything else §12 asks for is stored: reaction, sub-reason, draft outcome, type, job, creating sender, surface and time (20261147); gate inputs and outcomes (20261145); hold reasons, held at, resolved at and outcome (20261145, 20261149, 20261150); Needs-you and held exposure (W-Q10).

### 6.5 Acceptance criteria

- [ ] A non-admin gets 403 and a signed-out caller 401 from the new route and from the health summary, before any read; the CI admin guard is green.
- [ ] Invalid id or query (both `weeks` and `from`, `weeks` outside 1 to 12, a future or malformed `from`) → 400; platform account → 409; non-tenant → 404; every error code has copy in the drawer (test reads the route source).
- [ ] The section opens with the last 12 complete UTC weeks plus "this week so far"; choosing 4 or 8 weeks or a "From" date re-reads that range and nothing else changes.
- [ ] The section looks the same for every business: no pilot label, no stored checkpoint, no account list read anywhere (source guard: no `learning_loop_pilot` key or equivalent).
- [ ] On a fixture account, each of the six measures matches a hand count per week, including a week with denominator 0 ("no data").
- [ ] Double contact: a fixture with two automatic messages inside the interval counts 1 and turns the Health tile red; an owner press after an automatic one counts as an owner repeat only; a `send_failed_at` row is not counted. The tile counts across all businesses.
- [ ] Hold precision excludes live holds and `superseded`, and splits by reason.
- [ ] Lead alert reach: a switch-off skip is excluded from the denominator; a `send_failed` is a miss (after G-1).
- [ ] The section renders no money figure, no client name and no message text (render test).
- [ ] With one source unreadable, only its measures show the error state; the others render.
- [ ] No write: the route's repositories are called with read methods only (test).
- [ ] The sidebar is unchanged (nav test), and nothing links to `/admin/learning-system`.

---

## 7. Non-functional requirements

- **CLAUDE.md rules 1 to 8:** repositories only (the store guard stays green), Zod on every input, Pino with `correlationId`, `user_id` on owner-scoped queries, strict TypeScript, SA review of the new patterns (quiet state, shared interpretation module, admin cross-account readers, new Health metric).
- **Security:** B1 routes check the insight belongs to the caller before any write. B2 is admin-gated as in B2-R1; production responses never expose internals.
- **Same behaviour for every account (OB-4):** no code branches on whether an account is a pilot account.
- **Performance:** quiet state is read once per dashboard `GET /api/business-os/insights` (and once per advisor Dismiss / Not now press), never per card. *SA correction S-8: the dashboard advisor feed does not go through `buildBusinessState`; the detect run and chat do not read quiet state at all.* The B2 route reads at most 12 weeks for one account per request; the Health tile counts the last 7 days only.
- **Audit:** B1 quiet, answer and undo; G-1 non-alerts. All non-blocking (`.catch` logs).
- **Copy:** en, he, es; Hebrew gender-neutral; no em dash in user-facing copy; plurals correct at one. B2 is admin-only English, like the rest of admin.
- **Entitlements:** no plan gating.
- **Migrations:** ~~none expected (B1 reuses `sub_reason` / `hidden_until`; B2 adds no config).~~ *SA ruled a small quiet-state table in OQ-B3 (SB-1):* one additive migration in slice B-4, through `supabase-ops` and the business-owned registrations (purge descriptors, `businessOwnedTables`, cleanup generator). B2 needs none.
- **Accessibility:** the question, the list, Show again and the range control are keyboard reachable and labelled.
- **Localhost runs against production:** verify on fixtures or the designated test account; never the chat eval account.

---

## 8. Data touched

| Data | B1 | B2 |
|---|---|---|
| `owner_insight_history` | write (answer, undo) through `OwnerReactionRepository`; read | read (admin, one account) |
| `client_send_decisions` | none | read (admin, one account; platform-wide count for the tile) |
| `crm_activities` | none | read |
| `crm_contacts` | none | read (the `email-enquiry` tag; SA correction S-3) |
| New quiet-state table (SA ruling SB-1) | write (quiet, answer, undo) through its own repository; read | none |
| `audit_trail` | write (quiet, undo) | write (G-1), read (G-1 records) |
| `insights` | read (labels for the hidden list) | none |
| Code | `learn/attention.ts`, `learn/types.ts`, `insight/visible/quietFilter.ts` (display filter, applied in the insights GET; *S-8: not in `InsightPrioritizer.ts`*), advisor push surfaces, `InsightAdvisorCard.tsx`, `app/api/business-os/insights/route.ts`, `lib/utils/featureFlags.ts` (only if the platform-wide flag is used), translations | `app/admin/users/components/BusinessOsPanel.tsx` (+ new section component), new route, `app/api/admin/health-summary/route.ts`, `lib/admin/health/*`, `alertOwnerOfEmailEnquiry.ts` (G-1). *S-8: no G-2 code, it is closed (S-2)* |

---

## 9. Out of scope / future roadmap

- **Phase C:** automatic mode after 10 clean approvals in a row; the AI negative-message check; any autonomy above `act_on_approval`.
- Push notifications, WhatsApp, email approvals.
- Quieting or demoting Needs-you rows or held items in any form (OB-1). A possible later step: when held items of one type are turned down repeatedly, *suggest* (never act) switching the chaser off. Not in B; the B2 measures will show whether it is needed.
- Recording `ignored` for advisor cards (shown and left) (OB-2). Revisit at week 6 with B2 data.
- A "Keep showing" answer (OB-3).
- A pilot overview page (OB-5).
- Any pilot list, pilot flag or per-account behaviour (OB-4).
- Any admin write action (saving a range, un-quieting on an owner's behalf).

---

## 10. Open questions

- [x] **OQ-B1 Scope of quieting.** *BA recommendation:* advisor types only. **Decided (owner, 2026-12-08):** yes, advisor types only; Needs-you and held items are never quieted (OB-1). (raised by: BA | status: resolved)
- [x] **OQ-B2 "Ignores or lets expire" on advisor cards.** *BA recommendation:* no advisor `ignored` in B1. **Decided (owner, 2026-12-08):** recommendation taken (OB-2). (raised by: BA | status: resolved)
- [x] **OQ-B3 Where quiet state lives.** *BA suggestion:* no new table. The answer goes in `sub_reason` of the dismissal that triggered the spell, the end of the quiet goes in that row's `hidden_until` (Not relevant as "until undone"), undo ends it (with an audit row), and `learnAttention` derives quiet state and run resets from those rows, using a by-date read like `listActiveHides` so a "not relevant" older than 90 days still holds. The alternative is a small per-owner state table (state on one row, the event in the reaction store, as R-1 does for holds). SA decides, including how "until undone" is represented and whether advisor rows may now carry `reaction` / `sub_reason` (today `logInsightAction` writes `action` only, pinned by a slice 1 test). **Ruled (SA, 2026-12-08):** a small per-owner quiet-state table, not the reaction store; advisor rows stay `action`-only. See SB-1 to SB-3. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-B4 Third button "Keep showing".** *BA recommendation:* no. **Decided (owner, 2026-12-08):** recommendation taken (OB-3). (raised by: BA | status: resolved)
- [x] **OQ-B5 Second interpreter of reactions.** R-5 says only `learnAttention` interprets reactions. B2 must compute rates from the same rows. *BA suggestion:* move the A1-R1 mapping and type rules into one pure module that both `learnAttention` and the B2 measures call; add the admin read methods to the store guard's allow-list by name. SA rules. **Ruled (SA, 2026-12-08):** approved as suggested, with the guard conditions in SB-4. (raised by: BA | ruled by: SA | status: resolved)
- [x] **OQ-B6 How the admin marks pilot accounts.** *BA recommendation was:* a `system_settings_config` key. **Decided (owner, 2026-12-08):** "Manually", with no pilot config at all. The admin opens the businesses to watch and picks the week range in the section; the key is dropped (OB-4). (raised by: BA | status: resolved)
- [x] **OQ-B7 Pilot overview page.** *BA recommendation:* not in Phase B. **Decided (owner, 2026-12-08):** recommendation taken (OB-5). (raised by: BA | status: resolved)
- [x] **OQ-B8 When B1 goes on.** *BA recommendation was:* pilot day 1 or the week 2 checkpoint, recorded per pilot account. **Decided (owner, 2026-12-08):** "Exactly as the platform work … no changes to the pilot users". B1 is a normal platform feature for every account; any rollout flag is platform-wide, with no pilot-specific date (OB-4, B1-R12). (raised by: BA | status: resolved)
- [x] **OQ-B9 Not now length.** *BA recommendation:* 30 days. **Decided (owner, 2026-12-08):** 30 days (OB-6). (raised by: BA | status: resolved)
- [x] **OQ-B10 Correlated advisor cards.** A correlated ("story") card combines several detectors. *BA suggestion:* Dev confirms how its type is recorded today; a correlated card is hidden only when the type its dismissal is recorded under is quiet, so quieting one detector never silently removes a story the owner has not turned down. SA rules. **Ruled (SA, 2026-12-08):** a story card is its own type, `correlated_<patternId>`, as recorded today. See SB-5. (raised by: BA | ruled by: SA | status: resolved)

---

## 11. Risks

| Risk | Mitigation |
|---|---|
| Quieting hides something the owner needed | Advisor only (OB-1); money and client work stay on Needs-you; visible list and one-press undo; quiet read fails open (B1-R10) |
| A quiet type re-quiets at once after it returns | Run consumed per spell and reset on undo (B1-R3); acceptance tests |
| "Not relevant" silently ends after 90 days | B1-R7 requires state that survives the window; acceptance test at 100 days |
| B1 going live changes the measures the admin is reading | One platform-wide switch-on, recorded under `env-change-protocol`; the admin picks a "From" date around it when comparing before and after. No per-account variation (OB-4) |
| The admin reads the wrong weeks without stored checkpoints | Range control with a "From" date; every week labelled with its UTC dates; "counted since" per measure (B2-R5, B2-R8) |
| A second interpretation of reactions drifts from `learnAttention` | One shared pure module (B2-R9, OQ-B5) |
| Cross-account admin reads widen exposure | Admin gate first; one account per request; counts only; one platform-wide count for Health (B2-R10, B2-R13) |
| Small numbers read as trends (a few businesses, weekly) | Every rate shows its n; "no data" at 0 |
| Measure 6 misreports until G-1 ships | G-1 is in slice B-0, before the section |
| Insight deletion erases advisor history | G-5 check before B2 ships |
| Confusion with `/admin/learning-system` | Section label and no link (6.1) |

---

## 12. Suggested slice plan

Each slice is separately shippable through the ship drill. B2 comes first, so the measures exist from the first week the admin watches, and B1 then changes what they count.

*SA, 2026-12-08: rows B-0, B-4, B-5 and B-6 corrected per the SA Requirement Review (SB-1, SB-9). G-2 is already built; B-4 carries the one migration; the flag goes on only after B-6, so nothing can be hidden before it can be undone.*

| # | Slice | Contents | Migration | Env change |
|---|---|---|---|---|
| B-0 | **Data gaps for §12** | G-1 (one audit record per non-alert outcome, SB-6), G-5 source guard (SB-8). ~~G-2~~ already built in slice 7 | none | none |
| B-1 | **Measures route** | Shared pure interpretation module (OQ-B5), admin read methods with paging, `GET /api/admin/business-os/accounts/[accountId]/learning-loop` with the `weeks` / `from` range, register row, tests | none | none |
| B-2 | **Drawer section** | "Learning loop measures" section in `BusinessOsPanel` with the range control (default last 12 weeks), error copy, render tests | none | none |
| B-3 | **Health tile** | `learning_loop_double_contact` tile across all businesses, metric and rule (SA: new metric is code) | none | none |
| B-4 | **Quiet state, no UI** | Quiet-state table + repository (SB-1), derivation through `learnAttention` and the shared module, run-from rule, `isAdvisorQuietingEnabled()` (off). Advisor press rows unchanged (legacy `action`) | **yes**: one additive table, before merge, user-executes apply (`supabase-ops`), plus purge descriptor, `businessOwnedTables` and test-account cleanup registrations | none |
| B-5 | **Question and filter** | Press-time spell write (SB-2), the question on the card (two answers), answer write, filter on every advisor push surface, copy en/he/es. Flag still off | none | none |
| B-6 | **Hidden list and undo** | Footer line, list, Show again, audit | none | switch `ADVISOR_QUIETING_ENABLED` on platform-wide **after B-6 is deployed** (server-only env var, `env-change-protocol`), the same moment for every account |

---

## SA Requirement Review

**Reviewed by SA, 2026-12-08**
**Verdict:** Approved with changes. Dev may write the workplan on the basis of the rulings below. The workplan comes back to SA before any code is written. Owner decisions OB-1 to OB-7 are taken as final and not reopened.

### How the claims were checked

Measured on branch `fix/learning-loop-slice-8` at `9b2f56a9` (the merge of #772, equal to `main` at that point). Code claims were read in the tree. Column claims were checked against the **live** production schema with zero-row PostgREST selects (`.select(cols).limit(0)`, service role, nothing returned and nothing written), because the `execute_sql` tool was not available to this review. That method proves columns exist. It cannot read constraints, so the `ON DELETE CASCADE` on `owner_insight_history.insight_id` comes from migration `20260801_create_insights.sql`, which `20261147` did not alter. It is not live-verified.

| Claim | Result |
|---|---|
| `learnAttention`: `byType` with `counts`, `exposures`, `recent`, `negativeRun`, `cleanApprovedRun`, 90-day window; `readRow` maps `snoozed` to `dismissed` + `snoozed`; exposures neither count nor break a run; `approved`/`edited` break it | ✅ `lib/business-os/insight/learn/attention.ts` |
| Advisor presses write `action` only through `logInsightAction`; the slice 1 test pins the exact insert fields | ✅ `OwnerReactionRepository.logInsightAction`, `lib/repositories/__tests__/OwnerReactionRepository.test.ts` |
| `owner_insight_history.reaction`, `sub_reason`, `hidden_until`, `recommendation_type`, `surface`, `gap_id`, `entity_id`, `exposure_day`, `send_decision_id`, `draft_outcome`, `created_by_sender`, `job_id`, `action_id`, `contact_id` | ✅ live |
| `listActiveHides` reads active hides of any age; only the gaps route calls it | ✅ (guard `oneReaderOfHistory.guard.test.ts`). **But** it selects every row with `hidden_until > now`, whatever its kind (see SB-1) |
| CHECK `hidden_until IS NULL OR reaction = 'dismissed'` | ✅ `20261147` (constraint, not live-read) |
| Advisor `viewed` once per insight; `surface_count` per showing | ✅ `app/api/business-os/insights/route.ts` `case 'view'` |
| `client_send_decisions` columns `decision`, `reasons`, `inputs`, `send_failed_at`, `job_id` | ✅ live. A released hold sends through the job's function with `sender: 'owner'`, so it leaves an `owner` row (`lib/business-os/held/releaseHeldSend.ts`). Measure 5 therefore sees it with no extra rule |
| `crm_activities.lead_alert_sent` | ❌ **No such column** (live 42703). It is an `activity_type` value. Corrected in place (S-1) |
| `enquiry_unanswered` age-out records nothing | ❌ **Already built** in slice 7 (`ageOutEnquiries.ts`, lead-response cron, workplan C7-2). Corrected in place (S-2); G-2 closed |
| `mayRaiseAgain`, `AdminSidebar.tsx` sections, `/admin/learning-system` parked, `BusinessDetail` → `BusinessOsPanel`, `DrawerBox` / `PartPurpose` / `Fold` / `ShowMoreList`, summary route order, `lib/admin/health/rules.ts` C-11 header, `readJsonBody` / `readAdminResponse` / `formatUtc` | ✅ all present as described (`BusinessOsPanel` uses `ShowMoreList` today. `Fold` exists in `drawerFolds.tsx` and is used by sibling blocks) |
| `JOB_KEYS`, `NEEDS_YOU_ACTIONS`, `duplicate_within:<job>` | ✅ (`lib/business-os/jobs/jobs.ts`, `lib/business-os/gaps/actions.ts`, `preSendGate.ts`) |
| `console.*` in the files Phase B names | ✅ none (0 in each of the 15 files listed in section 8 and the gate, briefing and roll-up files) |

### Corrections made in this doc

| # | Where | Was | Now |
|---|---|---|---|
| S-1 | §4, §6.3 measure 6 | `crm_activities.lead_alert_sent` | a `crm_activities` row with `activity_type = 'lead_alert_sent'`. The skip list is completed: `threw` keeps the claim, so today it reads as alerted |
| S-2 | §4, G-2, slice B-0 | `enquiry_unanswered` age-out to build | built in slice 7. Meeting gaps ruled out by S7-D10. G-2 closed |
| S-3 | B2-R10, §8, measure 6 source | readers on three repositories | plus `CRMContactRepository` (the `email-enquiry` tag is on `crm_contacts.tags`) and `AuditTrailRepository` (the G-1 records) |
| S-4 | §6.3 populations | Needs-you sends found by mapping the action through `NEEDS_YOU_ACTIONS` | found by the stored `job_id`. "Not now" rows store `action_id = 'not_now'` and aged-out rows store no action, so the mapping would drop them |
| S-5 | Measure 3 | split by surface | split by item kind (`insight_id` / `gap_id` / held gap). The `surface` column is null on legacy advisor rows and `system` on aged-out rows |
| S-6 | §7 migrations, §8, slice plan | no migration | one additive table in B-4 (SB-1). The flag goes on after B-6 (SB-9) |

### Rulings on the open questions

**SB-1 Where quiet state lives (OQ-B3). A small per-owner state table. Not the reaction store.**

The BA's no-table option does not hold up against the store as it is built:
- **Undo has no row it can be.** The store's CHECKs require an action or a D-1 reaction on every row. "Show again" is neither, so it could only be an UPDATE of an earlier row. That turns an append-only learning record into mutable state, or else it misuses a reaction word and pollutes measures 1 to 3.
- **The answer arrives after the press.** The third press has already written a legacy `action`-only row. That row cannot carry `hidden_until` (CHECK: only on `reaction = 'dismissed'`). Writing a second "spell" row as a `dismissed` reaction would count as a fourth dismissal in `negativeRun` and in measure 3.
- **"Until undone" would need a sentinel** (`'infinity'` does not parse as a JS `Date`, and a far-future date is a magic value).
- **`listActiveHides` reads every row with a future `hidden_until`.** Advisor spell rows would flow into the Needs-you filter's read. They would be harmless today only because their `gap_id` is null.

R-1's own principle settles it: **state on its own row, the event in the reaction store** (`hold_status` versus the reaction row). Shape, which Dev finalises in the workplan and SA reviews:
- One row per `(user_id, recommendation_type)`, UNIQUE. Columns: `state` (`quiet_not_now` / `quiet_not_relevant` / `quiet_unanswered` / `shown`), `hidden_until timestamptz NULL` (NULL with `quiet_not_relevant` means until undone; set to quiet start + 30 days for the other two), `run_from timestamptz NOT NULL`, `insight_id` of the triggering card (nullable, `ON DELETE SET NULL`), `created_at`, `updated_at`.
- RLS: the owner may select their own rows; writes go through the service role in a new repository built with the `new-repository` skill. The repository goes in the purge descriptors (`reset`, area `insights`), in `businessOwnedTables` and in the test-account cleanup generator. The migration is additive and applied **before** the B-4 merge (user-executes tier, `supabase-ops` pre-check, checker and rollback).
- History of spells lives in the audit trail (quiet, answer, undo; non-blocking), not in the table.

**SB-2 When the spell starts, and the routes.** The spell is written by the **server on the press that brings the run to 3 or more**, inside the existing advisor POST `dismiss` / `snooze` branch, after the press is recorded. It is written as `quiet_unanswered` with 30 days. The response carries `askQuiet: true`. The answer then only changes `state` (and sets `hidden_until` to NULL for Not relevant). This makes B1-R6's "unanswered counts as Not now" true even when the owner closes the tab instead of the dialog, and makes "asked once per spell" a database fact: the UNIQUE row plus "no spell while one is active". The answer goes through the same POST, with Zod and `findById(insightId, userId)` first. **Undo is keyed on the type, not an insight** (the card may be resolved by then). It is a sibling action that takes `recommendationType`, finds the caller's own state row, returns 404 with no write when there is none, and sets `state = 'shown'`, `hidden_until = NULL`, `run_from = now()`. The acceptance line "another user's insight id on the answer or undo route" reads, for undo: "a type the caller has no quiet state for returns 404 with no write". With the flag off, **nothing is written** at the press.

**SB-3 Advisor rows and interpretation.** Advisor press rows **stay `action`-only**. The slice 1 test stays as it is, and B1 needs no new advisor reaction rows (OB-2 already rules out advisor `ignored`). `learnAttention` stays the one interpreter. It gains an injected reader for the quiet-state rows and returns a `quiet` part: the active quiet types at `now`, plus, per advisor type, the negative run counted only over reactions **after `run_from`**. `negativeRun` keeps its current meaning, because Phase C and B2 read it. Reactions inside the 90-day window that predate the switch-on count. There is no special start date (OB-4: the same for every account). Effective quiet = state row active at `now` (`state` quiet, and `hidden_until` NULL or in the future). Quiet-state rows are not reactions and never enter measure 3.

**SB-4 Shared interpretation module (OQ-B5). Approved.** R-5's intent is one **meaning** per row, not one caller. Move the D-1 vocabulary, `readRow` (the A1-R1 mapping), type derivation (`recommendation_type ?? detector_id`), item-kind derivation (S-5), the negative and clean run rules, and the "Needs-you send" population rule (S-4) into one **pure** module under `lib/business-os/insight/learn/`, with no repository import. Both `attention.ts` and the B2 measures computation import it. Guards:
- `oneReaderOfHistory.guard.test.ts`: "only `learnAttention` calls `listSince`" stays. The new admin readers are added **by name**, callable only from `app/api/admin/**`. A new assertion says no file outside the shared module maps `snoozed`/`acted`/`automated` to a reaction (no second `case 'snoozed'`).
- `adminReadMethods.guard.test.ts`: every new admin read method (on `OwnerReactionRepository`, `ClientSendDecisionRepository`, `CRMActivityRepository`, `CRMContactRepository`, `AuditTrailRepository`) is pinned there, both columns and callers. Columns are counts and keys only: no `title`, `description`, `message`, `inputs` body, email or name.
- `rangeCap.source.guard.test.ts` stays green: page at 1,000. A reader that reaches its page ceiling returns an **error** (B2: that measure shows its error state; Health: inexact, so amber per C-18). It never returns "newest rows only" the way `listSince` does.
- The measures computation itself is a pure module (rows in, weekly figures out). The route only reads and calls it.

**SB-5 Correlated story cards (OQ-B10).** A story card's type is its stored `detector_id`, `correlated_<patternId>` (`correlation/correlatedDetectorId.ts`), and its presses are already recorded under it. So it is quieted **only on its own run**. Quieting a member detector never hides a story, and quieting a story never hides its members. The same rule covers declared roll-ups (`visible/rollUp.ts`):
- Only a card whose **own** type is quiet is hidden.
- A quiet type appearing as a line inside a parent that is not quiet stays inside it. The owner did not turn the parent down, and dropping a line would make its figures not add up.
- When a **parent** is quiet, its parts stand on their own, as roll-up already does when a parent is not on screen. Apply the quiet filter **before** the "parent on screen" decision.
- The filter is display-only. It must never touch the detect run's fired list: `resolveStaleInsights` would close a quiet type's findings (INV-6) and break DB-4.

### Rulings on the data gaps

**SB-6 G-1: approved with changes.** Record **every** non-alert outcome, not four. One audit row per run of `alertOwnerOfEmailEnquiry` that did not alert: a new `AUDIT_EVENTS` constant, entity = the contact id, reason = the `EmailEnquiryAlertReason`. It is non-blocking and awaited the way the other audit writes are. It carries no name, email or subject. For measure 6:
- **Legitimate skips** (out of the denominator): `disabled`, `known_contact`, `no_owner_email`, `already_alerted`. `already_alerted` means the person was reached by another door, such as a website lead.
- **Not an enquiry** (out entirely, counted apart): `no_enquiry`, `no_contact`, `access_denied`.
- **Misses**: `send_failed`, `unreadable`, `claim_failed`, `threw`. `threw` keeps its claim activity, so it is subtracted from the numerator by its audit row.

The audit trail can be archived (90-day retention is one option on the Archiving page). The route reads `ArchiveRepository.getLatestCutoff('audit_trail')` and shows measure 6 as "not measured" for weeks before the cutoff. It never shows zeros. S3-8 (timeline honesty) is unchanged.

**SB-7 G-2: closed.** Already built (S-2). `meeting_unmarked` and `meeting_auto_completed` stay unrecorded (S7-D10). Measure 3's "counted since" for Needs-you `expired` is the slice 7 deploy.

**SB-8 G-5: no live path deletes single insights.** Checked: no `.delete()` on `insights` anywhere in `lib/` or `app/`. The only deletes are whole-account ones: the purge `reset` level, which removes `owner_insight_history` in the same purge; the operator test-account cleanup; and account deletion through the `auth.users` cascade. Besides those there are the one-off `20260804` demo seed and `scripts/clear-insight-data.ts` (dev tool). The cascade erases history only when the history is being erased anyway. **Risk accepted.** In B-0, add a source guard: no `.from('insights')…delete(` in product code outside the purge path, so a future per-insight delete has to come back to SA.

### Admin pieces (B2)

- **Gate:** the new route calls `requireAdmin` as its first statement and gets a register row. The drawer is under the layout's `requireAdminPage`. Nothing reads `profiles.role`. ✅ as specified in B2-R1. The Health tile rides the existing gated `health-summary` route.
- **Entitlements import:** the route will import `isBusinessOsTenant` from `lib/business-os/entitlements/adminOps` (as the summary route does). The `business-os-entitlements` review checklist applies at code review, and the file must be registered in `KNOWN_NON_GATE_IMPORTERS` with exact symbols.
- **Layout standard:** shared states (`AdminStates`), `readAdminResponse`/`readJsonBody`, `formatUtc`, and an error-copy table for every route code. The range control should reuse `DatePresets`/`adminWindow` if they fit. If they do not, the workplan says why. Sidebar unchanged (nav test).
- **Row cap:** every read is paged at 1,000 and errors at its ceiling (SB-4). The B2 route reads one account and at most 12 weeks (plus the interval lookback below).
- **Double contact (measure 5 and the tile):**
  - Intervals come from the gate's own resolver. `minIntervalFor` in `preSendGate.ts` is private today. Export it, or move it to a shared module, and reuse it, so the measure and the claim are one number.
  - The earlier message may predate the window. For `hours` / `sender_constant` jobs, read from window start minus the job's interval. For `once_per_entity` jobs (`booking_reminder`, `client_reply`), look up earlier rows by `(job, entity)` for the entities of the later messages (chunked `.in()`), never with an unbounded range scan.
  - `owner_only` and `never_automatic` are excluded.
  - Tile: red at 1 or more in 7 days. Add it to `GREEN_ELIGIBLE` only if its read is complete and exact; at a ceiling it is amber (C-18). This is a new metric, so the code comes back to SA (C-11), as the doc already says.
- **Money:** none of the six needs an amount, and none is read. ✅ B2-R12.
- **Personal content:** counts, type ids and **static** labels only. The admin view must never show `insights.title` (it can name a client or an amount). Held types `<job>:<sender>` are enum ids. Logs carry `accountId` and counts. ✅ B2-R13, sharpened.
- **Counted since (B2-R8):** code constants with the deploy dates of the Phase A slices that write each source, cited from the workplan merge records. They are not derived from the earliest row, which would be wrong for a quiet account.

### Other conditions for the workplan

1. **Hidden list labels (B1-R9):** use a static per-detector label in the owner's language. A quiet type may have no open insight. If no static label exists for a detector, Dev lists the gaps; the newest insight title is the fallback for the owner view only.
2. **Push surfaces:** Dev lists every advisor push surface (dashboard card, briefing advisor lines, daily email, any digest) and shows each reads the one `quiet` part. Quiet state is read once per `buildBusinessState` / briefing build, never per card. *(Workplan review, S-7/S-8: the briefing, email and digest carry no advisor lines; the push surfaces are the dashboard GET and My Day, read once per request.)*
3. **Fails open (B1-R10):** an unreadable quiet-state read is logged once and treated as "nothing quiet". It is a separate failure from an unreadable history.
4. **Briefing cron and service role:** quiet-state reads there are scoped to the processed row's `user_id` (`tenant-isolation-guard`). *(Workplan review: moot, no cron reads quiet state; workplan ruling WR-3.)*

### Slice order and migrations (SB-9)

The order stands: B2 first (B-0 to B-3), then B1 (B-4 to B-6). Corrected in section 12:
- **B-0** shrinks to G-1 and the G-5 guard.
- **B-4 carries the one migration** (SB-1), applied before its merge.
- **The platform-wide flag goes on only after B-6 is deployed.** Switching it on in B-5 would let owners quiet a type with no list and no Show again, against section 5.1's "owner-visible, owner-undoable".
- **B-3** depends on B-1's shared interval resolver and pure computation, so it ships after B-1.

No other slice needs a migration: G-1 uses the existing `audit_trail` (no CHECK on its action column), and B2 stores nothing.

### Approval

[x] Requirement approved with the changes above. Proceed to the workplan. The workplan must cover: the quiet-state table DDL with RLS and the three registrations (SB-1), the press-time spell and undo routes (SB-2), the `quiet` part's shape (SB-3), the shared module's exports and the three guard updates (SB-4), the roll-up order (SB-5), the G-1 reason table (SB-6), the exported interval resolver and lookback reads (Admin pieces), the push-surface list, and the env-change record for the flag after B-6.

**Needs the owner:** the copy in 5.3 (already marked "owner approves"), and one confirmation: dismissals made **before** the switch-on, inside the 90-day window, count toward the first run (SB-3). Some owners will therefore be asked on their first press after switch-on. If the owner prefers runs to start fresh at switch-on, that is one platform-wide date and still satisfies OB-4.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-09 | OB-12 and OB-13 recorded | OB-12: the owner approved the 36 hidden-list labels as written. OB-13: a failed Dismiss / Not now / Got it shows a toast, new key `insights.action.failed` with the approved wording of `setup.clock.failed` in en / he / es (SA Code Review: Finalize, ruling 2; owner: fix all issues) |
| 2026-12-09 | Status: implemented, Phase B complete | All slices built and through SA and QA; finalize round added the static hidden-list labels for every detector and story (new copy, awaiting owner approval, so B1-R9's label no longer falls back to a card title for any catalogued type), the 500 on a failed Dismiss / Not now / Got it write (SA B-5 ruling 1), and index migration 20261154 for the Double contact tile (B2-R3), not applied. ENV-B4 set by the owner 2026-12-09 |
| 2026-12-09 | OB-11 recorded; 5.3 amended | Owner decision on SA CR-B6-1: `insights.quiet.error`, shown only when Show again fails, now says the advice is still hidden (en, he, es as in 5.3); no new key |
| 2026-12-09 | OB-10 recorded; 5.3 amended | Owner decision on SA CR-B5-2: a failed answer to the quiet question shows a new line, `insights.quiet.answerError` (en, he, es as in 5.3), because the spell the press started stays hidden for 30 days; `insights.quiet.error` is kept for Show again (B-6) |
| 2026-12-08 | SA workplan review: factual corrections | S-7: the daily briefing, its email and the digest carry no advisor lines (B1-R5, 5.4 line 1); the push surfaces are the dashboard GET and My Day. S-8: the dashboard feed does not go through `buildBusinessState` (section 7 performance); section 8 code row corrected (filter in `quietFilter.ts` and the insights GET, not the prioritizer; no G-2 code). SA review conditions 2 and 4 annotated. No decision changed |
| 2026-12-08 | Owner answers to the SA review recorded | OB-8: the 5.3 copy is approved as written (en, he, es). OB-9: SB-3 confirmed, dismissals already inside the 90-day window count toward the first run after switch-on, with no fresh-start date. Nothing in the SA review is open for the owner now. Workplan: [BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md) |
| 2026-12-08 | SA requirement review: Approved with changes | Claims checked in the tree and against the live schema (zero-row selects). Corrected in place: `lead_alert_sent` is an activity type, not a column (S-1); the `enquiry_unanswered` age-out already ships, so G-2 is closed (S-2); measure 6 also reads `crm_contacts` and `audit_trail` (S-3); the Needs-you send population is keyed on the stored `job_id` (S-4); measure 3 splits by item kind (S-5); the slice plan carries one migration and the flag goes on after B-6 (S-6). Ruled OQ-B3 (a per-owner quiet-state table, advisor rows stay `action`-only, the spell is written by the server at the third press, undo keyed on type), OQ-B5 (one shared pure module, admin readers allow-listed by name), OQ-B10 (a story card is its own `correlated_*` type; the quiet filter runs before roll-up and is display-only). G-1 records every non-alert reason; G-5: no live per-insight delete, guard added. One owner confirmation raised (pre-switch-on dismissals count) |
| 2026-12-08 | Owner decisions recorded | New section 2 (OB-1 to OB-7). OQ-B1 (advisor types only), OQ-B2 (no advisor `ignored`), OQ-B4 (two answers), OQ-B7 (no overview page) and OQ-B9 (30 days) closed. OQ-B6 and OQ-B8 closed as "no special treatment": the `learning_loop_pilot` key, pilot week numbering and per-account switch-on are dropped; B1 is the same for every account, with any flag platform-wide; the B2 section works for any business, with a manual range control (last 4, 8 or 12 weeks, or a "From" date; default 12), and checkpoints are the admin's own reading. The route takes `weeks` or `from`. G-6 is no longer a gap. Slice B-1 has no env change; B-5's flag, if used, is platform-wide. OQ-B3, OQ-B5 and OQ-B10 stay with SA |
| 2026-12-08 | Created | Phase B requirement: B1 quieting of advisor types (3 negative reactions in a row, one question, 30 days or until undone, visible list and undo; Needs-you and held items never quieted, per SA ruling R-6). B2 pilot measures placed in the existing admin platform (Businesses drawer fold, Health tile for double contact, no standalone page), six §12 measures defined from stored data, seven data gaps with smallest fixes, ten open questions, seven slices |

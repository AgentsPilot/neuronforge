# Feature Flags

> **Last Updated**: 2026-12-13
> **Version**: 1.29.1

This document describes the feature flag system used in NeuronForge for gradual rollouts, A/B testing, and feature toggling.

---

## Change History

| Date | Version | Author | Changes |
|------|---------|--------|---------|
| 2026-12-09 | 1.28.1 | Dev | `ADVISOR_QUIETING_ENABLED`: status updated (Learning Loop Phase B finalize round). The owner set it in Vercel **production** on 2026-12-09 (ENV-B4); verification (the GET answers `quiet.enabled: true` on the designated test account) is pending the next production deploy. Code default unchanged (off). Readers are the B-5 / B-6 paths; the undo route still does not read it |
| 2026-12-13 | 1.29.1 | Dev | `maintenance`: linked the window runbook and the probe (maintenance mode MM-2), and noted that staging and production are separate Vercel projects with their own store and secret. No flag added or changed |
| 2026-12-13 | 1.29.0 | Dev | Added `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED` (issue reporting admin side, [workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md) E.1, SA RC-R8 d), server-only and **default off**, effective only while `BUSINESS_OS_ISSUE_REPORTING_ENABLED` is on; reader `isIssueReportMyReportsEnabled()`; optional pilot list `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_PILOT_ACCOUNTS`. Added to code and the admin environment catalogue; set on no environment yet |
| 2026-12-08 | 1.28.0 | Dev | Added `ADVISOR_QUIETING_ENABLED` (Learning Loop Phase B slice B-4, B1-R12, owner decision OB-4). Server-only, platform-wide, **default off**: nothing is asked at a press, nothing is hidden on the advisor surfaces, and the quiet-state table is not read. Reader `isAdvisorQuietingEnabled()`. In B-4 nothing reads it yet (B-5 wires the press and the advisor GET). Added to code, `.env.example` and the admin environment catalogue; it is set on no Vercel environment, and goes on only after the B-6 deploy is Ready (ENV-B4). See [Business OS: advisor quieting](#business-os-advisor-quieting--advisor_quieting_enabled) |
| 2026-12-07 | 1.27.0 | Dev | Added `INSIGHT_HYPOTHESES_ENABLED` (Learning Loop Phase A slice 3, owner decision OQ-7). Server-only, **default off, and off means the weekly hypotheses run is paused**: it reads nothing, calls no model and writes no `insight_hypotheses` row, and its run record shows `paused: 1`. Reader `isInsightHypothesesEnabled()`. Added to code, `.env.example` and the admin environment catalogue; it is set on no Vercel environment. See [Business OS: insight hypotheses](#business-os-insight-hypotheses--insight_hypotheses_enabled) |
| 2026-12-07 | 1.26.0 | Dev | The six flags retired in 1.24.0 and 1.25.0 are **removed from the admin environment catalogue** (workplan follow-up F-2). Both Vercel projects are clean, so the Environment page no longer lists them; a leftover value would show as Uncategorised. The two rows below that say the catalogue keeps them are history |
| 2026-12-07 | 1.25.0 | Dev | **Retired `NEXT_PUBLIC_USE_V6_REVIEW_MODE`** ([workplan](/docs/workplans/retire-always-on-feature-flags-workplan.md) § Part 2). Unlike the five below it was not an always-on switch on a live path: **no production code read it** — its only consumers were `getFeatureFlags()` and tests — and the Review UI and Pipeline B endpoints it chose between were archived / deprecated on 2026-05-20. It appears on no Vercel environment in the names-only inventory of 2026-11-25 (values are not visible). The reader `isV6ReviewModeEnabled()` and its `getFeatureFlags()` key are removed; no code path changes. The admin environment catalogue keeps it as a `Retired:` entry. See [Retired Flags](#retired-flags) |
| 2026-12-06 | 1.24.0 | Dev | **Retired five always-on flags** ([workplan](/docs/workplans/retire-always-on-feature-flags-workplan.md)): `NEXT_PUBLIC_USE_V6_AGENT_GENERATION`, `NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION`, `NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION`, `NEXT_PUBLIC_USE_NEW_AGENT_CREATION_UI`, `NEXT_PUBLIC_USE_AI_DATA_LAYER`. All five were on in every environment. Every call site now takes the former true path unconditionally and no code reads the variables; the five readers are removed from `featureFlags.ts` and from `getFeatureFlags()`. The false paths are **kept, marked deprecated**, until a later cleanup — see [Retired Flags](#retired-flags). The admin environment catalogue keeps the five as `Retired:` entries so a leftover value still shows; DevOps removes them from Vercel (follow-up F-1). The rows below that mention these flags are history |
| 2026-12-04 | 1.23.0 | Dev | Added the Global Config flag `maintenance` and listed `GLOBAL_CONFIG` and `MAINTENANCE_BYPASS_SECRET` (maintenance mode MM-1, [requirement](/docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md) §4). **The switch is not an env var:** it is a boolean item in each environment's Vercel Global Config store, read in middleware with no redeploy; only the boolean `true` means on, and an unreadable store fails open. The two variables are secrets, not flags. Added to code, `.env.example` and the admin environment catalogue; DevOps creates the stores and sets the secrets after merge (workplan §8) |
| 2026-12-02 | 1.22.0 | Dev | Removed `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` from Available Flags (Business OS issue reporting slice 1.3d, [workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md)). The variable is gone from code and from the admin environment catalogue and is set nowhere. Problem reports now go to the `support_email` system setting (system settings, category `support`), read once per drain run through `resolveSupportEmail`; per SA ruling A′ the setting's own fallback is used when it is missing, empty or invalid, and the reports wait when it cannot be read. Still checked against `EMAIL_RECIPIENT_ALLOWLIST` before any claim, and still needs `RESEND_FROM_EMAIL`. The 1.21.0 row below is history |
| 2026-12-11 | 1.22.0 | Dev | Added `BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED` and `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED` (issue reporting user side, [workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md) D-2), both server-only and **default off**, each effective only while `BUSINESS_OS_ISSUE_REPORTING_ENABLED` is on; readers `isIssueReportContextEnabled()` and `isIssueReportScreenshotEnabled()`. Added three optional pilot lists, `BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS`, `BUSINESS_OS_ISSUE_REPORT_CONTEXT_PILOT_ACCOUNTS` and `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS` (unset = everyone once the switch is on; set with no valid account id = nobody). `BUSINESS_OS_ISSUE_REPORTING_ENABLED` now also shows the header button, read in the server layout. Added to code and the admin environment catalogue; set on no environment yet |
| 2026-11-30 | 1.21.0 | Dev | Listed `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` (Business OS issue reporting slice 1.3b, [workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md) §15.1). **An address, not a flag.** Server-only, **no code default**: unset, empty, not exactly one bare address, on the reserved `.invalid` domain, or refused by the recipient allow-list, and no support email is sent; each report waits in its outbox row and the run is reported (from slice 1.3c). Reader `supportEmailConfig()` in `lib/business-os/issue-reports/issueReportSupportConfig.ts`, which also requires `RESEND_FROM_EMAIL`. Added to code and the admin environment catalogue only; DevOps sets it per environment in 1.3c under `env-change-protocol` |
| 2026-11-29 | 1.20.0 | Dev | Listed `IP_HASH_SALT` (PROD-1 P1). **An env secret, not a flag**, listed here because operators look here. Server-only. `hashIP()` no longer falls back to a constant: unset or blank, a page view is stored with no visitor hash and one error naming the variable is logged; the beacon still answers 200. Required on Production and Preview in the environment catalogue; each environment gets its own value, and developers set their own in `.env.local` |
| 2026-11-29 | 1.19.0 | Dev | Added `BUSINESS_OS_ISSUE_REPORTING_ENABLED` (Business OS issue reporting slice 1.2b, milestone M1): the "Report an issue" submit route's switch. Server-only, **default off** (`true` or `1` turn it on, trimmed, any case). Off, `POST /api/business-os/issue-reports` answers 404 before the session is read. Reader `isIssueReportingEnabled()`. Added to code, `.env.example` and the admin environment catalogue only: it is set on no Vercel environment in this slice |
| 2026-11-04 | 1.18.0 | Dev | `BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED` is now the account deletion lifecycle's **request** switch (DL-1b / D6, XC-15). Still server-only, **default off**, exact string `true`. On, `POST /api/business-os/account/delete` records a deletion request (nothing is deleted at once any more); off, it answers 404. The new `POST /api/business-os/account/keep` is **not** behind it (XC-4): an open request can always be kept. No new variable |
| 2026-10-30 | 1.17.0 | Dev | Removed the module export switch (export redesign MX-3.1, user decision 2026-10-27): its env-table row and its detail section are gone, and so are its reader, its route 404 and its admin environment entry. The per-module export is live for every owner; the variable is removed from Vercel after deploy. The 1.15.0 row below is kept as history |
| 2026-10-29 | 1.16.1 | Dev | `BUSINESS_OS_PLAN_CANCEL_EMAILS_ENABLED` (account deletion lifecycle D4b / SX-3 part 2) now also gates the daily 3-day "Your plan ends on {date}" reminder cron `/api/cron/bos-plan-cancel-reminders`. No new variable. Needs migration 20261100 before it can send |
| 2026-10-28 | 1.16.0 | Dev | Added `BUSINESS_OS_PLAN_CANCEL_EMAILS_ENABLED` (account deletion lifecycle D4a / SX-3): the plan cancel / keep emails. Server-only, **default off** (`true` or `1` turn it on, case-insensitive). While off the cancel and reactivate routes send and audit nothing extra. On without `RESEND_FROM_EMAIL`: nothing is sent, `BOS_PLAN_CANCEL_EMAIL_NOT_SENT` (`sender_not_configured`) is audited and an `error` with `alert: true` is logged. Reader `isPlanCancelEmailsEnabled()`. |
| 2026-10-27 | 1.15.0 | Dev | Added `BUSINESS_OS_MODULE_EXPORT_ENABLED` (export redesign MX-1b): the per-module export's switch. Server-only, **default off**, on only for the exact string `true`. While off `POST`/`GET /api/business-os/export-requests` answer 404 and "Download my data" builds the ZIP as before. Reader `isModuleExportEnabled()`. **Never on in Preview before MX-4.** |
| 2026-10-27 | 1.14.0 | Dev | Added "Adding an environment variable" and step 5 of "Adding a New Feature Flag" (admin environment view EC-3): every new environment variable gets an entry in `lib/admin/environment/catalogue.ts` in the same PR, which the catalogue drift guard enforces in the Jest gate. |
| 2026-10-21 | 1.13.0 | Dev | Added `BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED` (data export DE-10b.2): the customer self-delete's off switch. Server-only, **default off**, on only for the exact string `true`. While off the Danger Zone is unchanged (`GET /api/business-os/account/deletion-check` answers `{ enabled: false }`) and `POST /api/business-os/account/delete` answers 404. Reader `isAccountSelfDeleteEnabled()`. |
| 2026-10-20 | 1.12.0 | Dev | Added `BUSINESS_OS_UPGRADE_MODAL_DEMO_ENABLED` (upgrade modal UM-2, TEST ONLY): server-only, default off. While off `/business-os/upgrade-modal-demo` answers 404. Developer `.env.local` only, never Vercel. |
| 2026-10-18 | 1.11.0 | Dev | Listed `DELETION_RECEIPT_FINGERPRINT_KEY` (data export DE-10b.1). **An env secret, not a flag**, listed here because operators look here. Server-only. Missing or under 32 characters: every admin delete answers 503 `not_configured`. Set in Vercel Production and Preview before the deploy, and keep a copy: losing it makes old receipts unsearchable. |
| 2026-10-11 | 1.10.0 | Dev | Added `BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED` (test harness slice TC-1, TEST ONLY): server-only, default off. While off `POST /api/admin/business-os/test/take-credits` answers 404 `not_enabled`. Developer `.env.local` only, never Vercel. |
| 2026-10-29 | 1.10.0 | Dev | Added `AGENT_SCHEDULER_ENABLED` (the agent scheduler): server-only, default off. While off, `/api/cron/scheduled-agents` reads nothing and runs nothing, and its run record shows a pass with zero counts — which is also how an operator tells a scheduler that is switched off from one that is broken. The schedule and its registry row must be committed together (a test pins `vercel.json` to `bosCronJobs.ts` byte for byte), so this flag is what keeps the cron from running agents before the platform is ready. **Leave unset until the repeat-send gate is closed:** `sendInvoiceChase` performs no writes, so nothing records that a chase was sent, and the invoice plan's `sent_at` filter reads the invoice's own static send date. With `daily` among the chaser's cadences and `120` days among its stop choices, turning this on first risks repeated emails to one client about one invoice. |
| 2026-10-07 | 1.9.0 | Dev | Added `BUSINESS_OS_PLAN_CHECKOUT_ENABLED` (plan payments P-3a): server-only, default off. While off `POST /api/business-os/billing/plan/checkout` answers 404 and reads nothing. Turn on only where `BUSINESS_OS_PLAN_PRICES_ENABLED` is on (otherwise the route refuses every checkout, 503 with an alert), and never in production before P-3b. |
| 2026-10-06 | 1.8.0 | Dev | Added `BUSINESS_OS_CREDITS_BOOST_ENABLED` and `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS` (credits boost slice 3): the boost checkout's server-only kill switch, default off, and an optional allow-list of account UUIDs. **Stays unset on Vercel until slice 4a is deployed** (SA C-1). |
| 2026-10-06 | 1.7.0 | Dev | Added `BUSINESS_OS_PLAN_PRICES_ENABLED` (plan payments P-2b, merge safety): server-only, default off. While off the webhook's plan price catalog looks up no lookup key and calls no Stripe API, exactly P-1's deny-all. Turned on per environment only after `npm run check-bos-plan-prices` passes against that environment's Stripe account. |
| 2026-10-06 | 1.6.0 | Dev | Added `ADMIN_BUSINESS_DELETE_ENABLED` (admin delete AD-2a, BQ-1): admin delete's **own off switch**, server-only, default off. Checked by `POST /api/admin/users/[id]/deletion/commit` before token verification; while off the preview mints no commit token and the commit refuses `admin_delete_disabled`. Stays off for real customers until AD-3 (close the login) and the data export ship, even after the delete function is applied. |
| 2026-10-02 | 1.5.0 | Dev | Added `NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY` (credit deduction slice 7a). The owner's Credit history is **parked by the user's decision of 2026-10-02 — shipped dark behind this flag**, default off: the Credits card draws no link and `GET /api/business-os/credits/history` answers 404. Two readers: `isBusinessOsCreditHistoryEnabled()` (client, rendering) and `isCreditHistoryRouteEnabled()` (server, the route). |
| 2026-09-29 | 1.4.0 | Dev | Added `NEXT_PUBLIC_GOOGLE_SIGNIN_CLIENT_ID` (invite-only signup Slice 3b, "Continue with Google" on a champion invite). A client id rather than a boolean: set means on. Deliberately separate from the plugin's `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (SA Q-3, R-6). |
| 2026-09-21 | 1.3.0 | Dev | **Renamed all seven flag readers from `use…` to `is…Enabled`** (`isBusinessDeleteSurfaceVisible` for the delete surface, to keep it distinct from the server-side `isBusinessDeleteSurfaceEnabled()` authz reader in `purgeAuthz.ts`). The `use` prefix made `react-hooks/rules-of-hooks` treat these plain env readers as React hooks, producing 11 of 14 lint errors. **Also fixed the flag-authoring template**, which had been generating both halves of the defect: it instructed a `use…` name *and* hand-rolled the boolean parsing instead of importing `parseBooleanFlag`. Added `npm run lint:hooks` + its CI workflow. See [REACT_HOOKS_RULES_VIOLATIONS_WORKPLAN.md](/docs/workplans/REACT_HOOKS_RULES_VIOLATIONS_WORKPLAN.md). |
| 2026-02-08 | 1.2.0 | - | Added `isV6ReviewModeEnabled` flag for controlling V6 split API vs single API flow. |
| 2026-02-08 | 1.1.0 | - | Added `isV6AgentGenerationEnabled` flag. Clarified that Thread-Based and New UI flags are for legacy route only. Expanded database-based flags documentation with detailed sections for each orchestration flag. |
| 2026-01-17 | 1.0.0 | - | Initial documentation created. Documented 3 environment-based flags and 4 database-based orchestration flags. |

---

## Overview

Feature flags allow you to enable or disable features without code changes. NeuronForge uses two types of feature flags:

1. **Environment-based flags** - Configured via `.env` files
2. **Database-based flags** - Stored in the database (orchestration features)

---

## Environment-Based Feature Flags

### Location

Feature flag functions are defined in:
- **Source**: [featureFlags.ts](lib/utils/featureFlags.ts)
- **Tests**: [featureFlags.test.ts](lib/utils/__tests__/featureFlags.test.ts)

### Available Flags

| Flag | Environment Variable | Scope | Default | Active Routes |
|------|---------------------|-------|---------|---------------|
| **TEMPORARY** — Early session outcome | `NEXT_PUBLIC_ALLOW_EARLY_SESSION_OUTCOME` | Client | `false` | CRM drawer, package session rows |
| Automated Calibration RCA | `CALIBRATION_AUTO_RCA_ENABLED` | **Server** | `false` | `/api/v2/calibrate/batch` (admin alert tail) |
| **Business Delete (customer surface)** | `NEXT_PUBLIC_ENABLE_BUSINESS_DELETE` | Client **hint** + **Server boundary** | `false` | `/business-os/settings`, `/v2/settings`, `/settings`, `/api/business-os/purge/*` |
| **Invite: Continue with Google** | `NEXT_PUBLIC_GOOGLE_SIGNIN_CLIENT_ID` (a client id, not a boolean) | Client + Server | unset (off) | `/invite`, `/api/public/invites/signup/google` |
| **Business OS: Credit history** (parked) | `NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY` | Client + Server | `false` (unset = off) | `/business-os` Credits card, `/api/business-os/credits/history` |
| **Agent scheduler** | `AGENT_SCHEDULER_ENABLED` | **Server only** | `false` (unset = off) | `/api/cron/scheduled-agents` (every 5 min), and the admin "Drain now" button for the `scheduled_agent_runs` queue |
| **Admin delete (admin surface)** | `ADMIN_BUSINESS_DELETE_ENABLED` | **Server only** | `false` (unset = off) | `/api/admin/users/[id]/deletion/preview` (token minting), `/api/admin/users/[id]/deletion/commit` |
| **Business OS: Credits boost checkout** | `BUSINESS_OS_CREDITS_BOOST_ENABLED` (+ optional `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS`) | **Server only** | `false` (unset = off) | `POST /api/business-os/credits/boost/checkout` |
| **Business OS: plan price recognition** | `BUSINESS_OS_PLAN_PRICES_ENABLED` | **Server only** | `false` (unset = off) | `POST /api/stripe/webhook` (plan price catalog in the Business OS router) |
| **Business OS: plan checkout** | `BUSINESS_OS_PLAN_CHECKOUT_ENABLED` | **Server only** | `false` (unset = off) | `POST /api/business-os/billing/plan/checkout` (refuses unless the price switch is also on) |
| **Business OS: plan cancel emails** | `BUSINESS_OS_PLAN_CANCEL_EMAILS_ENABLED` | **Server only** | `false` (unset = off) | `POST /api/business-os/billing/plan/cancel`, `POST /api/business-os/billing/plan/reactivate` (the email after the action; needs `RESEND_FROM_EMAIL`) |
| **Business OS: test harness credit tools (TEST ONLY)** | `BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED` | **Server only** | `false` (unset = off) | `POST /api/admin/business-os/test/take-credits` ("Test credits" tab on `/test-business-os`) |
| **Business OS: upgrade modal demo page (TEST ONLY)** | `BUSINESS_OS_UPGRADE_MODAL_DEMO_ENABLED` | **Server only** | `false` (unset = off) | `/business-os/upgrade-modal-demo` (linked from the "Upgrade modal" tab on `/test-business-os`) |
| **Business OS: Report an issue** | `BUSINESS_OS_ISSUE_REPORTING_ENABLED` | **Server only** | `false` (unset = off) | `POST /api/business-os/issue-reports` (slice 1.5 also reads it to show the header button) |
| **Business OS: Report an issue, technical details** | `BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED` | **Server only** | `false` (unset = off) | The submit route keeps the M2 context, and the layout installs the errors recorder; only while the M1 switch is on. Pilot list `BUSINESS_OS_ISSUE_REPORT_CONTEXT_PILOT_ACCOUNTS` |
| **Business OS: Report an issue, screenshot** | `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED` | **Server only** | `false` (unset = off) | The automatic screenshot (2.4b); only while the M1 switch is on. Off on Production until the privacy policy covers it (D-4). Pilot list `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS` |
| **Business OS: Report an issue, My reports** | `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED` | **Server only** | `false` (unset = off) | The owner's My reports list in Settings (3.2); only while the M1 switch is on. Pilot list `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_PILOT_ACCOUNTS` |
| **Business OS: Report an issue, capture fixture page (TEST ONLY)** | `BUSINESS_OS_ISSUE_REPORT_CAPTURE_FIXTURE_ENABLED` | **Server only** | `false` (unset = off); never on Production whatever its value | `/business-os/dev/capture-fixture`, the screenshot QA page |
| **Business OS: insight hypotheses** (paused) | `INSIGHT_HYPOTHESES_ENABLED` | **Server only** | `false` (unset = **paused**) | `/api/cron/insight-hypotheses` (weekly, Sunday 04:30 UTC) |
| **Business OS: advisor quieting** | `ADVISOR_QUIETING_ENABLED` | **Server only** | `false` (unset = off); **set in production 2026-12-09 (ENV-B4), verification pending the next deploy** | `GET` / `POST /api/business-os/insights` (the press, the answer, the filter and the hidden list). `POST /api/business-os/insights/quiet` (Show again) never reads it |

> Five former flags — `NEXT_PUBLIC_USE_V6_AGENT_GENERATION`, `NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION`, `NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION`, `NEXT_PUBLIC_USE_NEW_AGENT_CREATION_UI` and `NEXT_PUBLIC_USE_AI_DATA_LAYER` — were **retired on 2026-12-06**, and `NEXT_PUBLIC_USE_V6_REVIEW_MODE` on 2026-12-07. None is read any more. See [Retired Flags](#retired-flags).

---

## Flag Details

### 1. V6 Agent Generation — RETIRED 2026-12-06

`NEXT_PUBLIC_USE_V6_AGENT_GENERATION` and `isV6AgentGenerationEnabled()` are gone. `/v2/agents/new` always generates through the V6 IntentContract pipeline (`/api/v6/generate-ir-intent-contract`). The V4 fallback branch was moved, uncalled and `@deprecated`, to `app/v2/agents/new/legacyV4AgentGeneration.ts`. See [Retired Flags](#retired-flags).

---

### 2. V6 Review Mode — RETIRED 2026-12-07

`NEXT_PUBLIC_USE_V6_REVIEW_MODE` and `isV6ReviewModeEnabled()` are gone. No production code had read them for months: the split flow they chose (`/api/v6/generate-semantic-grounded` → V6ReviewCustomizeUI → `/api/v6/compile-with-decisions`, versus the single `/api/v6/generate-ir-semantic`) belonged to Pipeline B, which left the V2 UI on 2026-05-20. The Review UI component is archived, `/api/v6/compile-with-decisions` has been **removed**, and `/api/v6/generate-semantic-grounded` and `/api/v6/generate-ir-semantic` remain only as `@deprecated` routes. Retiring the flag changed no behaviour. See [Retired Flags](#retired-flags).

---

### 2b. Move to Calibration After Creation — RETIRED 2026-12-06

`NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION` and `isMoveToCalibrationAfterCreationEnabled()` are gone. The behaviour that was "flag on" is now unconditional: after a successful create, `/v2/agents/new` shows a choice card instead of auto-redirecting. The user explicitly **approves** ("Test it now" → `/v2/sandbox/[id]?from=creation`, where calibration auto-starts) or **declines** ("Skip for now" → `/agents/[id]`). The decision is persisted on the agent (`calibration_prompt_decision`). Navigation only happens on a button click. `/v2/agent-list` always gates agents by `calibration_status`. The legacy auto-redirect is kept as a DEPRECATED comment. See [Retired Flags](#retired-flags).

> **Related change (not flag-gated):** the agent-detail "Run Calibration" button (`/v2/agents/[id]`) is no longer gated by a feature flag. It now shows automatically while an agent has **not** passed calibration (`!is_calibrated`) and hides once it has. The former `NEXT_PUBLIC_SHOW_CALIBRATION_BUTTON` flag / `useCalibrationButton()` helper were removed.

---

### 2c. Automated Calibration RCA (server-side)

**Environment Variable**: `CALIBRATION_AUTO_RCA_ENABLED` (server-only — **no** `NEXT_PUBLIC_` prefix)

**Default**: `false` (deterministic-only admin alert, exactly as before — no LLM call, no RCA generation, no `auto_rca` persistence).

**Purpose**: When a background calibration run lands on `failed` / `needs_review`, augments the existing IMP-2 admin failure alert (`lib/calibration/calibrationAdminAlert.ts`) with an LLM-generated, structured root-cause analysis (8 fields + one of the 5 Troubleshooter layers), persists it to `calibration_history.metadata.auto_rca`, and still falls back to today's deterministic email on any failure/timeout/flag-off.

**Read at**: `app/api/v2/calibrate/batch/route.ts` (the `finally` calibration tail, non-dedup branch only).

**Values**:
- `true` — run the best-effort RCA service (still subject to the `workflow_hash` dedup, the budget-aware timeout, and the graceful-fallback contract).
- anything else / omit — deterministic-only alert.

**Independent of this flag**: the request `correlationId` is persisted on the failed `calibration_history` row (`metadata.correlation_id`) on **every** non-passing background run — even when this flag is off — as the durable log-join key (FR-23).

**Model / timeout config**: provider, model, temperature, timeout, and max_tokens are resolved from the DB-backed `system_settings_config` accessor (`lib/calibration/calibrationRcaConfig.ts`, ~5-min TTL) with a `DEFAULT_CONFIG` fallback (`anthropic` / `claude-sonnet-4-6` / temp 0 / 25s / 4000 tok). No model literal lives in the service. Seed rows (idempotent, **not** a migration) to tune without a code change:

```sql
INSERT INTO system_settings_config (key, value) VALUES
  ('calibration_rca_provider',    '"anthropic"'),
  ('calibration_rca_model',       '"claude-sonnet-4-6"'),
  ('calibration_rca_temperature', '0'),
  ('calibration_rca_timeout_ms',  '25000'),
  ('calibration_rca_max_tokens',  '4000')
ON CONFLICT (key) DO NOTHING;
```

> The RCA timeout is always additionally capped at runtime to the request's remaining wall-clock budget inside `maxDuration = 60`, reserving a floor for the email send + persistence — if too little budget remains, RCA is skipped and the deterministic alert is sent (never risk a mid-send serverless kill).

---

### Business Delete (customer surface) — `NEXT_PUBLIC_ENABLE_BUSINESS_DELETE`

Gates the customer-facing "delete my business" surface (decision **D9** of the
Business OS Data Purge requirement). **Default: off.**

> ### ⚠️ This flag is NOT the security boundary. `authorizePurge()` is.
>
> `lib/business-os/purge/purgeAuthz.ts` performs its **own server-side read** of
> this variable, via `isBusinessDeleteSurfaceEnabled()`, and while the flag is
> off it restricts the customer-surface Purge to **platform admins**.
>
> `isBusinessDeleteSurfaceVisible()` in `lib/utils/featureFlags.ts` decides only what
> is **rendered**. A `NEXT_PUBLIC_*` value is compiled into the client bundle and
> the purge routes are callable directly regardless of what the UI draws.
>
> **Do not "simplify" `authorizePurge` to call the hook.** That would move a
> destructive-capability check into the client bundle and reopen on the customer
> surface the same hole that server-side authorisation closed on the internal
> one. A route test asserts the refusal, so this is enforced rather than merely
> requested.

**Two readers, on purpose:**

| Caller | Question it answers | Consequence if wrong |
|---|---|---|
| `isBusinessDeleteSurfaceVisible()` (client) | Should the section render? | A button appears that the server will refuse — cosmetic |
| `isBusinessDeleteSurfaceEnabled()` (server) | Is the operation permitted? | **A non-admin can purge a business while the feature is "off"** |

**Implementation notes**

- Both readers use the shared `parseBooleanFlag()` from
  `lib/utils/parseBooleanFlag.ts` — a **zero-import** module, so the server read
  never pulls in the client bundle's dependency graph. Accepts `true`/`1`,
  case-insensitive and trimmed.
- The server read uses the **literal** `process.env.NEXT_PUBLIC_ENABLE_BUSINESS_DELETE`.
  Next.js substitutes `NEXT_PUBLIC_*` by static analysis of literal member
  accesses only — a computed `process.env[SOME_CONST]` is invisible to it,
  works in the Node runtime and returns `undefined` on Edge. The failure
  direction is "gated", so it is safe rather than dangerous, but it presents as
  *"we set the flag, redeployed, and nothing happened."*
- Named `ENABLE_` rather than `USE_` deliberately: `USE_*` in this project means
  *select implementation A or B*. This flag exposes a **destructive capability**,
  which is a different kind of decision.

**Un-gating requires** the D9 checklist demonstrated on a real account:
AC-2, AC-5, AC-10, AC-13, AC-16, AC-24, AC-37.

```bash
# .env.local — off by default; omit the line entirely for the same effect
NEXT_PUBLIC_ENABLE_BUSINESS_DELETE=false
```

---

### Admin delete (admin surface) — `ADMIN_BUSINESS_DELETE_ENABLED`

Admin delete's **own off switch** (decision **BQ-1**, 2026-10-06, admin delete
requirement). **Default: off. Server-only** — no `NEXT_PUBLIC_` prefix, so it
is never compiled into the client bundle.

**Reader:** `isAdminBusinessDeleteEnabled()` in `lib/utils/featureFlags.ts`
(`parseBooleanFlag`, `true` / `1`, trimmed, case-insensitive; anything else is off).

| Caller | What it does while the switch is off |
|---|---|
| `POST /api/admin/users/[id]/deletion/commit` | Refuses **409 `admin_delete_disabled`**, with an audited blocked row, **before** the commit token is verified (SA AC2-6) and before anything is read |
| `POST /api/admin/users/[id]/deletion/preview` | Still previews, but mints **no** commit token (`commitToken: null`, SA T-10) |

**Why it is separate from the delete function being installed:** applying
`purge_business_data` (after the service-role key rotation) would otherwise
unlock admin delete of real customers before "close the login" (AD-3) and the
data export ship. The switch is turned on **deliberately**, after those ship.
Until then it is test accounts only. **Do not flip it on in production to
test it**: that makes rotation day depend on remembering to flip it back.

```bash
# .env.local — off by default; omit the line entirely for the same effect
ADMIN_BUSINESS_DELETE_ENABLED=false
```

---

### Business OS: Credits boost checkout — `BUSINESS_OS_CREDITS_BOOST_ENABLED`

**Reader:** `isBusinessOsCreditsBoostEnabled()` in `lib/utils/featureFlags.ts`; the allow-list is in `lib/business-os/boost/boostCheckoutAccess.ts`. **Server only, default off.**

| Setting | Effect |
|---|---|
| `BUSINESS_OS_CREDITS_BOOST_ENABLED` unset / `false` | `POST /api/business-os/credits/boost/checkout` answers 404 to every caller, before the session is read |
| `true` / `1`, `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS` unset | **Open to every account** (the launch switch) |
| `true` / `1`, `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS` = comma-separated account UUIDs | Only those accounts; everyone else gets 404. Blanks are ignored; an invalid entry is logged once at `warn` and ignored. **A set list with no valid UUID (a typo, or emails) closes the checkout to everyone** and logs an `error` once: only unset or blank means open |

> ⚠️ **Do not set `BUSINESS_OS_CREDITS_BOOST_ENABLED` on Vercel (Preview or Production) until credits boost slice 4a is merged and deployed** (SA C-1). Before 4a, a paid boost session reaches the agent-platform webhook handler, which no-ops and marks the event completed, so the payment would never be credited. The allow-list does not change this. A local manual check must not complete a payment either.

```bash
BUSINESS_OS_CREDITS_BOOST_ENABLED=false
# BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS=<uuid>,<uuid>
```

---

### Business OS: plan price recognition — `BUSINESS_OS_PLAN_PRICES_ENABLED`

Plan payments P-2b. **Default: off. Server-only.** Reader:
`isPlanPriceRecognitionEnabled()` in `lib/business-os/billing/planPricesFlag.ts`
(`parseBooleanFlag`; imports nothing else), read on every catalog load.

The plan lookup keys (`bos_plan_basic_monthly_usd`, `bos_plan_pro_monthly_usd`)
are code, in `lib/business-os/entitlements/config/planPrices.ts`. This switch
decides whether the webhook's plan price catalog **uses** them:

| State | What the webhook does on a platform `invoice.paid` / `invoice.payment_failed` |
|---|---|
| Off (default) | Looks up nothing and calls no Stripe API. Every platform plan invoice is denied (`unknown_price`), exactly as in P-1 |
| On | One cached `prices.list` call by lookup key against the account behind `STRIPE_SECRET_KEY`. A Stripe error throws, so the webhook answers 500 and Stripe retries; it never becomes a deny. A configured key with no price logs `bos_billing_lookup_key_missing` at `error` with `alert: true`. **Until P-3b ships** no plan handler is registered: a RECOGNISED plan invoice is logged `bos_billing_plan_unhandled`, released, answered 500 and retried by Stripe for days |

**Keep it OFF in production until P-3b ships** (SA P-2b review F-1), unless that retry loop is intended (the P-3a demo). The reader is `isPlanPriceRecognitionEnabled()`.

**Turn it on in an environment only after** `npm run check-bos-plan-prices --
--env <file outside the repo> --expect-account acct_...` shows `VERDICT PASS`
against **that environment's** Stripe account. Local development uses the
"AgentsPilot sandbox" account (user decision 2026-10-06). Production stays off
until production's own Stripe account has the prices (plan payments
requirement §9.5).

```bash
# .env.local — on only when this key's account passes check-bos-plan-prices
BUSINESS_OS_PLAN_PRICES_ENABLED=false
```

---

### Business OS: plan checkout — `BUSINESS_OS_PLAN_CHECKOUT_ENABLED`

Plan payments P-3a. **Default: off. Server-only.** Reader:
`isPlanCheckoutEnabled()` in `lib/business-os/billing/planCheckoutFlag.ts`
(`parseBooleanFlag`; imports nothing else), read on every request.

| State | What `POST /api/business-os/billing/plan/checkout` does |
|---|---|
| Off (default) | Answers **404** before reading the session, the body, the database or Stripe |
| On | Opens an embedded Stripe subscription checkout for the signed-in owner (card only, USD, Adaptive Pricing off) and records it as the account's checkout lock. **It assigns no plan**: P-3b does that from the webhook |

**Order with the price switch.** With this on and `BUSINESS_OS_PLAN_PRICES_ENABLED`
off, the route **refuses every checkout** (503 `checkout_unavailable`, logged at
`error` with `alert: true`): money the webhook cannot recognise is never taken.
So turn this on only where the price switch is already on and
`npm run check-bos-plan-prices` passes, and **never in production before P-3b
ships** (requirement §9.5 row 15 turns it on there at go-live, after the price
switch).

The P-3a local demo turns both on **in the developer's `.env.local` only**, with
the sandbox key; nothing on Vercel changes.

```bash
# .env.local — on only for the local demo, with BUSINESS_OS_PLAN_PRICES_ENABLED=true
BUSINESS_OS_PLAN_CHECKOUT_ENABLED=false
```

---

### Business OS: test harness credit tools — `BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED`

Test harness slice TC-1 ([requirement](/docs/requirements/BUSINESS_OS_TEST_TAKE_CREDITS_REQUIREMENT.md)). **TEST ONLY. Default: off. Server-only.** Reader:
`isTestCreditToolsEnabled()` in `lib/business-os/credits/testCreditToolsFlag.ts`
(`parseBooleanFlag`; imports nothing else), read on every request.

| State | What `POST /api/admin/business-os/test/take-credits` does |
|---|---|
| Off (default) | Answers **404** `not_enabled` right after the admin gate; the "Test credits" tab shows "Not enabled on this deployment" |
| On | An admin may take plan credits from any Business OS account: one test charge (`service: 'test_harness'`) on the **live** credit ledger, with no undo |

Set it **only in a developer's `.env.local`, never on Vercel**. A "not production"
check is deliberately not used: the developer environment points at the one live
database.

```bash
# .env.local — on only while testing low / zero / over-plan credit states
BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED=false
```

---

### Business OS: customer self-delete — `BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED`

Data export DE-10b.2 ([workplan](/docs/workplans/BUSINESS_OS_DATA_EXPORT_DE10B2_WORKPLAN.md)). **Default: off. Server-only.** Reader:
`isAccountSelfDeleteEnabled()` in `lib/utils/featureFlags.ts`, read on every request. On **only** for the exact string `true` (`1`, `TRUE`, blank and anything else are off), because it gates an irreversible erasure.

| State | What happens |
|---|---|
| Off (default) | `GET /api/business-os/account/deletion-check` answers `200 { enabled: false }` before reading the session, so Settings → Danger Zone keeps today's body (Download my data + Contact us). `POST /api/business-os/account/delete` answers **404** before reading anything |
| On | The Danger Zone shows the deletion steps (warning, plain-word blockers, the typed statement). From DL-1b a matching statement records a deletion **request**: a paid plan is set not to renew (`pending`), a free account starts its 14-day grace period (`grace`). Nothing is deleted by the route; the account closes later through the lifecycle (DL-3 to DL-5) |

**DL-1b / D6 (XC-15):** this is the request switch only. `POST /api/business-os/account/keep` (Keep my account, stages A to C) is **not** behind it, so an existing open request can always be kept, whatever the switch says. It stays off in every deployed environment until DL-5.

The request also needs `TEST_CLEANUP_SECRET` and `DELETION_RECEIPT_FINGERPRINT_KEY` on the same deployment; without either, the drawer says "not available right now" and the request answers 503. The cleanup secret is Production-only, so on Preview the feature always reads "not available". Rollback: unset it and redeploy.

```bash
# Vercel Production only, for the QA window and after the user decides to keep it on
BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED=true
```

---

### Business OS: plan cancel emails — `BUSINESS_OS_PLAN_CANCEL_EMAILS_ENABLED`

Account deletion lifecycle D4a / SX-3 ([workplan](/docs/workplans/BUSINESS_OS_D4_PLAN_CANCEL_EMAILS_WORKPLAN.md)). **Default: off. Server-only.** Reader:
`isPlanCancelEmailsEnabled()` in `lib/business-os/billing/planCancelEmailsFlag.ts`, read on every request (`parseBooleanFlag`, default off).

| State | What happens |
|---|---|
| Off (default) | The cancel and reactivate routes answer exactly as before. No email is looked up, composed, sent or audited |
| On, `RESEND_FROM_EMAIL` set | After an owner's own cancel the owner gets "Your plan is cancelled" (or "Your plan has ended" when a cancel during a failed payment ended it at once); after Keep my plan, "Your plan continues". Audited `BOS_PLAN_CANCEL_EMAIL_SENT` / `_NOT_SENT`. The route waits at most 4 s for it and its answer never depends on it |
| On, `RESEND_FROM_EMAIL` unset | Nothing is sent. `BOS_PLAN_CANCEL_EMAIL_NOT_SENT` with reason `sender_not_configured` is audited, and an `error` with `alert: true` is logged |

No email for a refusal, an `unchanged` answer, a lost Stripe answer, or a change made in the Stripe dashboard. Turn it on only after the sending domain is verified in Resend and `RESEND_FROM_EMAIL` is set in that environment. Rollback: unset it and redeploy.

**D4b (SX-3 part 2): the same switch gates the 3-day reminder.** While on, the daily cron `/api/cron/bos-plan-cancel-reminders` (05:53 UTC) emails "Your plan ends on {date}" once per period end to an owner whose plan is set to end within 3 days, after checking with Stripe that it still is. This includes a plan set to end from the Stripe dashboard. An account with a deletion request gets none, and a cancel made inside the last 3 days gets the cancel email only. While off the cron records `skipped: 1` and claims nothing. It needs migration 20261100 applied first; before that the cron logs an error and sends nothing.

```bash
# Vercel, once Resend is confirmed for the environment
BUSINESS_OS_PLAN_CANCEL_EMAILS_ENABLED=true
```

---

### Business OS: upgrade modal demo page — `BUSINESS_OS_UPGRADE_MODAL_DEMO_ENABLED`

Upgrade modal UM-2 ([workplan](/docs/workplans/BUSINESS_OS_UPGRADE_MODAL_UM2_WORKPLAN.md) §7, SA X-1). **TEST ONLY. Default: off. Server-only.** Reader:
`isUpgradeModalDemoEnabled()` in `lib/business-os/upgradeModalDemoFlag.ts`
(`parseBooleanFlag`; imports nothing else), read on every request.

| State | What `/business-os/upgrade-modal-demo` does |
|---|---|
| Off (default) | Answers **404** (`notFound()` before anything renders) |
| On | Renders buttons that open the plan comparison window with each context (`settings`, `founding_partner`, `locked_feature`) for the signed-in account |

Set it **only in a developer's `.env.local`, never on Vercel**. A "not production"
check is deliberately not used: the developer environment points at the one live
database. No `NEXT_PUBLIC_` variant exists (pinned by
`app/business-os/upgrade-modal-demo/__tests__/upgradeModalDemo.guard.test.ts`).
Remove it with the demo, at the latest when UM-F2 wires a real caller.

```bash
# .env.local — on only for the end-of-stream upgrade modal run
BUSINESS_OS_UPGRADE_MODAL_DEMO_ENABLED=false
```

---

### Business OS: Report an issue — `BUSINESS_OS_ISSUE_REPORTING_ENABLED`

Issue reporting slice 1.2b ([workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md) §9; [requirement](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md) CR-14, milestone M1). **Default: off. Server-only.** Reader:
`isIssueReportingEnabled()` in `lib/utils/featureFlags.ts` (`parseBooleanFlag`: `true` / `1`, trimmed, any case, are on; anything else is off).

| State | What it does |
|---|---|
| Off (default) | `POST /api/business-os/issue-reports` answers **404** to every caller, before the session is read: the feature behaves as if it did not exist |
| On | A signed-in owner can submit a report: validated, limited to 5 per hour and 20 per UTC day per account, stored, audited, answered with its reference number. From slice 1.5 the layout reads it on the server to show the "Report an issue" button |

It climbs the Dark → Staging → Pilot → On ladder (DEVELOPMENT_LIFECYCLE §11).
Setting it on any Vercel environment is a DevOps change under `env-change-protocol`,
with a probe that can fail (the 404 turning into a 401 without a session). Slice 1.2b
sets it nowhere; Staging comes with slice 1.5. A pilot allow-list of accounts is owed
before it is set on Production. No `NEXT_PUBLIC_` variant exists (pinned by
`lib/utils/__tests__/featureFlags.test.ts`).

```bash
# .env.local — on only while working on issue reporting
BUSINESS_OS_ISSUE_REPORTING_ENABLED=false
```

---

### Business OS: insight hypotheses — `INSIGHT_HYPOTHESES_ENABLED`

Learning Loop Phase A, slice 3 ([workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md) §8; [requirement](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md) A0-R12, A0-R13, owner decision OQ-7). **Default: off, which means paused. Server-only.** Reader:
`isInsightHypothesesEnabled()` in `lib/utils/featureFlags.ts` (`parseBooleanFlag`: `true` / `1`, trimmed, any case, are on; anything else is off).

| State | What it does |
|---|---|
| Off (default, and the production state) | The weekly `/api/cron/insight-hypotheses` run still fires, after its auth check answers 200 `{ success: true, paused: true }` and logs once at `info`. It reads no account, calls no model and writes no `insight_hypotheses` row. The run record shows zero counts and `paused: 1` |
| On | The run asks the model for findings and stores them as before (`pending` for review, `unconfirmed` for the rejects) |

**Why it is paused.** Findings wait for a person to review them, and no reviewer screen exists, so nobody ever did; two runs produced the same rejected tautology. The owner chose to stop generation and keep both the code and the stored rows, so it can be switched back on once a reviewer screen exists (OQ-7).

**Before merge (read tier):** confirm the variable is absent in Vercel Production. **After deploy:** after the next Sunday 04:30 UTC run, count `insight_hypotheses` rows with `created_at` after the deploy time (expected 0) and check the run record shows `paused: 1`. Switching it on anywhere is an environment change under `env-change-protocol`.

```bash
# .env.local — leave unset (paused) unless working on hypotheses
INSIGHT_HYPOTHESES_ENABLED=false
```

---

### Business OS: advisor quieting — `ADVISOR_QUIETING_ENABLED`

Learning Loop Phase B ([workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md) §2.9; [requirement](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md) B1-R12, owner decision OB-4). **Default: off. Server-only. Platform-wide.** Reader:
`isAdvisorQuietingEnabled()` in `lib/utils/featureFlags.ts` (`parseBooleanFlag`: `true` / `1`, trimmed, any case, are on; anything else is off). Never named `use…` (it is not a hook).

| State | What it does |
|---|---|
| Off (the code default; the production state until ENV-B4) | An advisor Dismiss or Not now reads no quiet state and writes no spell; the advisor GET filters nothing and answers `quiet.enabled: false`. `negativeRun` is still computed. Show again (undo) still works, because it can only un-hide |
| On | On the press that makes 3 dismissals of one advisor type in a row, the server starts a 30-day quiet spell and asks the owner once; quiet types are left off the dashboard carousel and My Day. Chat and reports still answer about them |

**Platform-wide only (OB-4):** no account list, no per-account switch, no pilot key; the same moment for every account.

**Status (2026-12-09):** Phase B is complete (B-0 to B-6 and the finalize round). The owner set the variable in Vercel production on 2026-12-09 (ENV-B4). It takes effect with the next production deploy; until that deploy is Ready and the probe in the [workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md) §13 has passed (the GET answers `quiet.enabled: true` on the designated test account), treat production as **off**.

**Before merge of B-4 (read tier, ENV-B3):** confirm the variable is absent in Vercel Production and Preview. **Switch-on (ENV-B4):** only after the slice B-6 deploy is Ready, so nothing can be hidden before it can be undone (SB-9), under `env-change-protocol`. **Rollback:** remove the variable and redeploy; quiet rows stay but nothing reads them, so every card shows again.

```bash
# .env.local — leave unset unless working on advisor quieting (localhost reaches the production database)
ADVISOR_QUIETING_ENABLED=false
```

---

### Global Config flag: maintenance mode — `maintenance`

Maintenance mode MM-1 ([requirement](/docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md), [workplan](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md)). **Not an env var: an item in this environment's Vercel Global Config store**, read by `middleware.ts` through `lib/maintenance/maintenanceGate.ts`. Flipping it needs **no redeploy**; a change reaches every region in about 10 seconds. Only Barak and Offir can flip it (Vercel access).

| Item | Value |
|---|---|
| Where | One Global Config store **per environment** (staging and production never share one), connected to the web project for that environment only, which creates `GLOBAL_CONFIG` there |
| Item | `maintenance` |
| On | Only the JSON **boolean** `true`. The **string** `"true"`, `1`, a missing item or anything else is **off**, with no warning in the logs: after flipping, probe until you see 503 |
| Unreadable | Fails **open**: a missing `GLOBAL_CONFIG`, a bad connection string, an unreachable store, or a read slower than 1,500 ms serves the request normally and logs an `error` (`maintenanceSwitch: 'unreadable'`, or `'not_configured'` once per server instance on a Vercel deployment with no store connected) |
| Local development | Nothing to set: no `GLOBAL_CONFIG` reads as off |

**When it is on:**

| Request | Answer |
|---|---|
| An owner page (`/`, `/business-os`, `/v2`, `/admin`, `/onboarding*`, anything not listed below) | A static English and Hebrew page, **503**, `Retry-After: 1800`, `Cache-Control: no-store`. No database call, no redirect |
| An `/api/*` call that carries an app session cookie | **503** `{ success: false, error }`, same headers |
| Customer surfaces (`/site`, `/c/`, `/go/`, `/book`, `/invoice/`, `/proposal/`, `/consent/`, `/invite`, `/payments/success`, `/payments/cancelled`, `/account-deleted`), business subdomains, sign-in (`/auth/*`, `/reset-password`), static files | Served normally |
| Any `/api/*` call **without** a session (crons, Stripe and other signed webhooks, anonymous customer calls), and `/api/auth/handoff`, `/api/auth/handoff/redeem`, `/api/admin/maintenance/bypass` | Served normally |
| An admin holding a valid bypass cookie | Served normally (every route still runs its own auth) |

**Admin bypass:** while signed in as an admin, open `/api/admin/maintenance/bypass` **before** switching on. It sets the `ap_maintenance_bypass` cookie (HttpOnly, 12 hours, this host only) and redirects to `/admin`. Each issue is recorded in the audit trail as `ADMIN_MAINTENANCE_BYPASS_ISSUED`. Flips themselves are recorded by Vercel's Activity Log, so note who flipped it and when in the window's notes.

**Running a window:** [MAINTENANCE_WINDOW_RUNBOOK.md](/docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md) (the steps, the probe `npm run maintenance:probe`, and the production deploy check). Staging and production are separate Vercel projects, each with its own store and its own secret ([workplan §8](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#8-environment-changes)).

---

### Env secret (not a flag): Global Config connection — `GLOBAL_CONFIG`

Maintenance mode MM-1. **Not a flag: a secret (it carries a read token). Server-only.** Created by connecting the environment's Global Config store to the web project; never typed by hand. One reader: `lib/maintenance/maintenanceGate.ts` (`createClient(process.env.GLOBAL_CONFIG)`; `EDGE_CONFIG` is never read). Unset means the switch reads off and maintenance mode can never be turned on in that environment. The catalogue marks it required on Production and Preview.

---

### Env secret (not a flag): maintenance bypass key — `MAINTENANCE_BYPASS_SECRET`

Maintenance mode MM-1. **Not a flag: a secret. Server-only.** Readers: `lib/maintenance/bypassCookie.ts`, used by the bypass route (signing) and the middleware gate (checking).

| State | Effect |
|---|---|
| Unset, or under 32 characters | `/api/admin/maintenance/bypass` answers **503** "not configured", and no bypass cookie is accepted (fails closed) |
| Set | The route issues signed 12-hour cookies; the gate accepts them |

Give each environment its own newly generated random value (at least 32 characters) and never copy one between environments. Rotating it revokes every issued cookie. Never commit it.

---

### Env secret (not a flag): deletion receipt key — `DELETION_RECEIPT_FINGERPRINT_KEY`

Data export DE-10b.1 ([runbook section 7.1](/docs/runbooks/TEST_ACCOUNT_CLEANUP_RUNBOOK.md)). **Not a flag: a secret. Server-only.** One reader:
`lib/business-os/account-deletion/receiptFingerprint.ts` (`isFingerprintKeyAvailable()`, `fingerprintEmail()`).
The raw value is stretched with HKDF and keys the HMAC of the email stored in every deletion receipt; the key never reaches the database.

| State | What every admin delete (`POST /api/admin/test-account-cleanup/delete`) does |
|---|---|
| Unset, or under 32 characters | Answers **503** `not_configured`, audited as refused, and removes nothing (fails closed, SA C2-5) |
| Set | Writes the receipt with the fingerprint and `fingerprint_key_version` |

Set it in Vercel **Production and Preview**. Store a copy in the password manager: a lost or changed key makes older receipts unsearchable by email. Never commit it.

---

### Env secret (not a flag): visitor IP hash salt — `IP_HASH_SALT`

PROD-1 P1 ([workplan](/docs/workplans/prod-1-required-env-ip-salt-workplan.md)). **Not a flag: a secret. Server-only.** One reader:
`hashIP()` in `lib/repositories/WebsiteAnalyticsRepository.ts`, called by the public page-view beacon `POST /api/website/analytics/track` and the development-only seed route. It salts the hash of a visitor's IP, so analytics counts unique visitors without storing an IP.

| State | What a page view does |
|---|---|
| Unset, empty or whitespace only | The view is recorded with **no** visitor hash (`ip_hash` null), and one `error` naming the variable is logged per server process. The beacon still answers 200. There is **no fallback salt** |
| Set | The view is recorded with the salted hash |

The environment catalogue marks it **required on Production and Preview** and optional on a developer machine. Give each environment its own newly generated random value (at least 32 characters; this is a procedure, the code checks no length), and never copy one between environments. **Developers:** add your own `IP_HASH_SALT` to `.env.local` if you test website analytics locally; without it every local view is stored with no visitor hash, and the seed route's synthetic visitors all count as one. Changing the value later splits visitor continuity: a returning visitor gets a new hash. Never commit it.

---

### Invite: Continue with Google — `NEXT_PUBLIC_GOOGLE_SIGNIN_CLIENT_ID`

Switches on **"Continue with Google"** on a valid champion invite (Business OS
invite-only signup, Slice 3b). **Default: unset, which means off.** Unset or
blank, the invite page loads no Google script and shows no button, and
`POST /api/public/invites/signup/google` answers 404
`google_signin_not_configured` before reading anything. The code-and-password
signup works either way.

**Its value is a Google OAuth client id, and it must be the one configured in
Supabase's Google provider** (Supabase dashboard → Auth → Providers → Google →
Client ID). The same id is used three ways, all through the one reader
`googleSignInClientId()` in `lib/business-os/invites/googleSignInConfig.ts`:

| Where | Use |
|---|---|
| Invite page (browser) | Initialises Google Identity Services and draws the button |
| Signup route (server) | The 404 gate |
| ID-token verifier (server) | The only accepted `aud` |

The browser then signs in with Supabase's `signInWithIdToken` using the same
token, so Supabase must accept tokens issued for this client. If a different
client were used, it would have to be added to the provider's comma-separated
Client IDs.

> ⚠️ **Never point this at the plugin client, and never make the reader fall back to
> `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.** That variable is the Gmail/Drive/… plugin
> client and is **already set in production**. Reading it would switch this
> feature on the moment it deploys, before Google has the invite page's
> JavaScript origins registered. A test pins that the plugin variable alone
> does not enable it.

**Implementation notes**

- The reader uses the **literal** `process.env.NEXT_PUBLIC_GOOGLE_SIGNIN_CLIENT_ID`,
  so Next.js inlines it into the client bundle. The value is fixed at **build**
  time: setting or changing it on Vercel needs a **redeploy**.
- A client id is a public identifier, not a secret.
- Before switching it on, the OAuth client's **Authorized JavaScript origins**
  must include the app's origin (for example `https://neuronforge-kohl.vercel.app`),
  plus `http://localhost:3000` and `http://localhost` for local testing, and the
  Google consent screen must be **published** (or the tester added as a test user).
- Rollback: unset it and redeploy. The button disappears and the route answers
  404; accounts already created with Google are ordinary confirmed accounts.

```bash
# .env.local — off by default; omit the line entirely for the same effect
NEXT_PUBLIC_GOOGLE_SIGNIN_CLIENT_ID=
```

---

### Business OS: Credit history — `NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY`

The owner's **Credit history** (credit deduction slice 7a): a link on the
dashboard's Credits card that opens a side panel listing every charged action of
the card's own period. **Parked by the user's decision of 2026-10-02 — shipped
dark behind this flag. Default: off** (unset, blank or unrecognised is off).

| Reader | Where | Off means |
|---|---|---|
| `isBusinessOsCreditHistoryEnabled()` | `lib/utils/featureFlags.ts` (client) | The Credits card draws no link and mounts no panel — it renders exactly as slice 6a built it |
| `isCreditHistoryRouteEnabled()` | `lib/business-os/credits/creditHistoryFlag.ts` (server) | `GET /api/business-os/credits/history` answers **404 `Not found`** to every caller, before the session is read and before any read — so it does not even reveal that it exists |

Two readers on purpose: the client one only decides what is drawn; the route
makes its own read (through the zero-import `parseBooleanFlag`, never the client
module). Both use the **literal** `process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY`,
so the value is fixed at **build** time — switching it on or off on Vercel needs
a **redeploy**. The code behind it (panel, builder, repository read, cursor,
labels) stays in place and fully tested while it is off.

**Before switching it on:** the user's native review of the he / es strings
(the `credits.history.*` and `credits.area.*` keys and the D-q label), and the
signed-in walkthrough in the slice 7 workplan's QA report.

```bash
# .env.local — off by default; omit the line entirely for the same effect
NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY=false
```

---

### 3. Enhanced Technical Workflow Review (V5 Generator) — RETIRED 2026-05-31

The `USE_AGENT_GENERATION_ENHANCED_TECHNICAL_WORKFLOW_REVIEW` flag and the
`useEnhancedTechnicalWorkflowReview()` helper were retired on 2026-05-31. Git
log showed the flag was never enabled in any commit since its introduction
(`c29c93f`), and `/api/generate-agent-v4` itself is now the dormant fallback —
the production primary is the V6 pipeline at `/api/v6/generate-ir-intent-contract`
(see `NEXT_PUBLIC_USE_V6_AGENT_GENERATION` above). The route was collapsed to
V4-only; the `V5WorkflowGenerator` source is kept for now, but no live code
references it. Mirrors the precedent set by the retired `NEXT_PUBLIC_USE_V6_PIPELINE_A`.

If you set `USE_AGENT_GENERATION_ENHANCED_TECHNICAL_WORKFLOW_REVIEW` in
`.env.local` you can now safely remove it — nothing reads it anymore.

---

## Retired Flags

Retired on **2026-12-06** ([workplan](/docs/workplans/retire-always-on-feature-flags-workplan.md)). Each was on in every environment. The code now takes the former true path unconditionally and reads none of these variables; the readers were removed from `featureFlags.ts`. The false (legacy) paths were **not deleted** — each is kept, marked deprecated, and will be removed in a later cleanup.

| Flag | Environment Variable | Former reader | What the code does now | Legacy path kept (deprecated) at |
|------|---------------------|---------------|------------------------|-----------------------------------|
| V6 Agent Generation | `NEXT_PUBLIC_USE_V6_AGENT_GENERATION` | `isV6AgentGenerationEnabled()` | `/v2/agents/new` always generates through the V6 IntentContract pipeline | `app/v2/agents/new/legacyV4AgentGeneration.ts` (the V4 branch, uncalled) |
| Move to Calibration After Creation | `NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION` | `isMoveToCalibrationAfterCreationEnabled()` | `/v2/agents/new` always offers calibration after a create (and shows the Setup Progress "Calibration Test Run" step); `/v2/agent-list` always gates agents by `calibration_status` | DEPRECATED comment in `executeAgentCreation()` (the 300 ms redirect); `getCalibrationGate(agent, gateOn = true)` in `app/v2/agent-list/page.tsx` |
| Thread-Based Agent Creation (legacy route) | `NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION` | `isThreadBasedAgentCreationEnabled()` | `/agents/new/chat` always uses the OpenAI-thread flow | `useThreadFlow` pinned to `true` in `useConversationalBuilder.ts` and `useThreadManagement.ts`; the legacy 3-API branches stay in place |
| New Agent Creation UI (legacy route) | `NEXT_PUBLIC_USE_NEW_AGENT_CREATION_UI` | `isNewAgentCreationUIEnabled()` | `/agents/new/chat` always renders `ConversationalAgentBuilderV2` | DEPRECATED comment in `AgentBuilderParent.tsx` (the V1 `ConversationalAgentBuilder` choice) |
| AI Data Layer (Business OS chat) | `NEXT_PUBLIC_USE_AI_DATA_LAYER` | `isAIDataLayerEnabled()` (no callers) + an inline `=== 'true'` read | `/api/business-os/chat-v2` always serves; its GET health check reports `enabled: true` | DEPRECATED comment in `app/api/business-os/chat-v2/route.ts` (the 400 refusal) |

**Retired on 2026-12-07** (same workplan, § Part 2): a flag with **no live reader**, so there was no true path to make unconditional and no legacy branch to keep.

| Flag | Environment Variable | Former reader | What the code does now | Legacy path |
|------|---------------------|---------------|------------------------|-------------|
| V6 Review Mode | `NEXT_PUBLIC_USE_V6_REVIEW_MODE` | `isV6ReviewModeEnabled()` (default `true`; read only by `getFeatureFlags()` and tests) | Nothing changes. `/v2/agents/new` uses the V6 IntentContract pipeline with no review step from this flag | None in code. `/api/v6/compile-with-decisions` was removed; `/api/v6/generate-semantic-grounded` and `/api/v6/generate-ir-semantic` are `@deprecated`; the Review UI is in `archive/components/v6/` |

If you still have any of these in `.env.local`, remove it — nothing reads it. Both Vercel projects are clean (checked 2026-12-07), and the admin Environment page no longer lists these flags; a leftover value would show there as Uncategorised.

> **Behaviour note for `NEXT_PUBLIC_USE_AI_DATA_LAYER`:** chat-v2 read it strictly (`=== 'true'`), so where it was set to `1` or `TRUE` the route used to answer 400. It now always serves.

---

## Configuration

### Development (.env.local)

No agent-creation flags need setting. The flags retired on 2026-12-06 and 2026-12-07 (see [Retired Flags](#retired-flags)) are not read.

---

## Utility Functions

### Get All Feature Flags

Use `getFeatureFlags()` for debugging or admin dashboards:

```typescript
import { getFeatureFlags } from '@/lib/utils/featureFlags';

const flags = getFeatureFlags();
// Returns (among others):
// {
//   isBusinessDeleteSurfaceVisible: boolean,
//   isBusinessOsCreditHistoryEnabled: boolean,
// }
```

---

## Database-Based Feature Flags (Orchestration)

These flags control workflow execution behavior and are stored in the `system_settings_config` database table. They are managed via the admin UI at `/admin/orchestration-config`.

### Location

- **Storage**: `system_settings_config` table in Supabase
- **Admin UI**: [/admin/orchestration-config](app/admin/orchestration-config/page.tsx)
- **API**: [/api/admin/orchestration-config](app/api/admin/orchestration-config/route.ts)
- **Types**: [types.ts](lib/orchestration/types.ts)

### Available Database Flags

| Flag | DB Key | Default | Phase |
|------|--------|---------|-------|
| Orchestration Enabled | `orchestration_enabled` | `false` | Phase 1 |
| Compression Enabled | `orchestration_compression_enabled` | `false` | Phase 2 |
| AIS Routing Enabled | `orchestration_ais_routing_enabled` | `false` | Phase 2 |
| Adaptive Budget Enabled | `orchestration_adaptive_budget_enabled` | `false` | Phase 3+ |

---

### 1. Orchestration Enabled

**DB Key**: `orchestration_enabled`

**Purpose**: Master switch for the intelligent orchestration system. When enabled, workflow execution uses intent classification, token budget management, and orchestration metadata tracking.

**Used In**:
- [OrchestrationService.ts](lib/orchestration/OrchestrationService.ts) - `isEnabled()` method
- [WorkflowOrchestrator.ts](lib/orchestration/WorkflowOrchestrator.ts) - Initializes orchestration metadata

**Effect when enabled**:
- Intent classification runs for each workflow step
- Token budgets are allocated based on intent type
- Orchestration metadata is tracked throughout execution
- Audit logs capture orchestration events

```typescript
// Check if orchestration is enabled
const orchestrationService = new OrchestrationService(supabase);
const isEnabled = await orchestrationService.isEnabled();

if (isEnabled) {
  const metadata = await orchestrationService.prepareWorkflowExecution(workflow, agentId, userId);
  // Use orchestrated execution
}
```

---

### 2. Compression Enabled

**DB Key**: `orchestration_compression_enabled`

**Purpose**: Enables context compression to reduce token usage. Uses semantic, structural, or template-based compression strategies based on intent type.

**Used In**:
- [OrchestrationService.ts](lib/orchestration/OrchestrationService.ts) - `isCompressionEnabled()` method
- [CompressionService.ts](lib/orchestration/CompressionService.ts) - Applies compression policies
- [MemoryCompressor.ts](lib/orchestration/MemoryCompressor.ts) - Memory context compression

**Effect when enabled**:
- Content is compressed before LLM calls based on intent-specific policies
- Compression strategies: `semantic`, `structural`, `template`, `truncate`
- Target compression ratios are configurable per intent type
- Quality scores ensure compression doesn't degrade output

**Related Configuration Keys**:
- `orchestration_compression_target_ratio` - Target reduction (e.g., 0.5 = 50%)
- `orchestration_compression_min_quality` - Minimum quality threshold
- `orchestration_compression_aggressiveness` - `low`, `medium`, `high`

---

### 3. AIS Routing Enabled

**DB Key**: `orchestration_ais_routing_enabled`

**Purpose**: Enables Agent Intensity Score (AIS) based model routing. Routes requests to appropriate model tiers (fast/balanced/powerful) based on the agent's complexity scores.

**Used In**:
- [OrchestrationService.ts](lib/orchestration/OrchestrationService.ts) - `isRoutingEnabled()` method
- [RoutingService.ts](lib/orchestration/RoutingService.ts) - Makes routing decisions
- [WorkflowOrchestrator.ts](lib/orchestration/WorkflowOrchestrator.ts) - Applies routing per step

**Effect when enabled**:
- Agent's AIS scores (`creation_score`, `execution_score`, `combined_score`) determine model tier
- Fast tier (Haiku): Low complexity agents (combined_score < 3.0)
- Balanced tier (GPT-4o-mini): Medium complexity (3.0 - 6.5)
- Powerful tier (Sonnet): High complexity (> 6.5)

**Related Configuration Keys**:
- `orchestration_ais_fast_tier_max_score` - Max score for fast tier (default: 3.0)
- `orchestration_ais_balanced_tier_max_score` - Max score for balanced tier (default: 6.5)
- `orchestration_ais_quality_weight` - Weight for quality in routing decisions
- `orchestration_ais_cost_weight` - Weight for cost in routing decisions

**Model Configuration**:
- `orchestration_model_fast` - Fast tier model (default: `claude-3-haiku-20240307`)
- `orchestration_model_balanced` - Balanced tier model (default: `gpt-4o-mini`)
- `orchestration_model_powerful` - Powerful tier model (default: `claude-3-5-sonnet-20241022`)

---

### 4. Adaptive Budget Enabled

**DB Key**: `orchestration_adaptive_budget_enabled`

**Purpose**: Enables adaptive token budget allocation based on execution history and predictive analytics. Currently planned for Phase 3+.

**Status**: Not yet implemented (hardcoded to `false`)

**Planned Effect when enabled**:
- Token budgets adjust dynamically based on historical step execution data
- Predictive allocation based on similar workflows
- Budget rebalancing during execution if steps under/over-utilize

---

### Accessing Database Flags in Code

```typescript
import { OrchestrationService } from '@/lib/orchestration/OrchestrationService';

const orchestrationService = new OrchestrationService(supabaseClient);

// Check individual flags
const orchestrationEnabled = await orchestrationService.isEnabled();
const compressionEnabled = await orchestrationService.isCompressionEnabled();
const routingEnabled = await orchestrationService.isRoutingEnabled();

// Flags are included in OrchestrationMetadata
const metadata = await orchestrationService.prepareWorkflowExecution(workflow, agentId, userId);
console.log(metadata.featureFlags);
// {
//   orchestrationEnabled: true,
//   compressionEnabled: true,
//   aisRoutingEnabled: true,
//   adaptiveBudgetEnabled: false
// }
```

### Managing via Admin UI

Navigate to `/admin/orchestration-config` to:
- Toggle feature flags on/off
- Configure model routing thresholds
- Set compression parameters
- Adjust token budgets per intent type
- Monitor orchestration metrics

---

## Implementation Details

### Flag Parsing Logic

All environment-based flags follow the same parsing pattern:

1. Return `false` if variable is not set, empty, or whitespace-only
2. Normalize value (lowercase, trim)
3. Return `false` for `'false'` or `'0'`
4. Return `true` for `'true'` or `'1'`
5. Return `false` for any other value

That logic lives in exactly one place — `parseBooleanFlag()` in
[parseBooleanFlag.ts](lib/utils/parseBooleanFlag.ts). **Import it; never
re-implement it.**

```typescript
import { parseBooleanFlag } from '@/lib/utils/parseBooleanFlag';

export function isFeatureFlagEnabled(): boolean {
  return parseBooleanFlag(process.env.FEATURE_FLAG_NAME);
}
```

> ⚠️ **Why not hand-roll `=== 'true'`?** Because it silently disagrees with
> every other flag in the codebase. `parseBooleanFlag` accepts `1`/`0` and is
> case-insensitive, so `=1` and `=TRUE` work — a strict `=== 'true'` treats
> both as *off* while giving the operator no signal why the flag they just set
> did nothing. This is not hypothetical: `app/api/business-os/chat-v2/route.ts`
> read `NEXT_PUBLIC_USE_AI_DATA_LAYER === 'true'` directly and behaved
> differently from every other reader as a result (until that flag was retired
> on 2026-12-06).

### Client vs Server Flags

- **Client-side flags** must use `NEXT_PUBLIC_` prefix to be bundled by Next.js
- **Server-side flags** should NOT use `NEXT_PUBLIC_` prefix (keeps them secure)

---

## Adding a New Feature Flag

1. **Add the function** to [featureFlags.ts](lib/utils/featureFlags.ts):

```typescript
import { parseBooleanFlag } from '@/lib/utils/parseBooleanFlag';

/**
 * Check if [feature name] is enabled
 *
 * @returns {boolean} True if enabled, false otherwise
 */
export function isMyNewFeatureEnabled(): boolean {
  // or without NEXT_PUBLIC_ for server-only
  const flag = process.env.NEXT_PUBLIC_MY_NEW_FEATURE;
  return parseBooleanFlag(flag);
}
```

> ⚠️ **Name it `is…Enabled`, never `use…`.**
>
> These are plain functions that read an environment variable. They are **not**
> React hooks: `lib/utils/featureFlags.ts` does not import React and holds no
> state. But `react-hooks/rules-of-hooks` is a *lexical* rule — it decides
> "is this a hook?" from the identifier alone. A `use`-prefixed flag reader
> therefore turns every call site into a lint error the moment it is called
> anywhere a hook is not allowed: inside an event handler, conditionally in
> JSX, or from another plain function.
>
> This template previously said `useMyNewFeature()`, and seven flags copied
> from it. That produced **11 of the 14** `rules-of-hooks` violations fixed in
> [REACT_HOOKS_RULES_VIOLATIONS_WORKPLAN.md](/docs/workplans/REACT_HOOKS_RULES_VIOLATIONS_WORKPLAN.md).
> `npm run lint:hooks` now fails the build on a recurrence.

2. **Add to `getFeatureFlags()`**:

```typescript
export function getFeatureFlags() {
  return {
    isBusinessDeleteSurfaceVisible: isBusinessDeleteSurfaceVisible(),
    // ...the other readers...
    isMyNewFeatureEnabled: isMyNewFeatureEnabled(), // Add here
  };
}
```

> `getFeatureFlags()` is a **debug helper with no production consumer**. Do not
> wire it into a feature gate — read the individual `is…Enabled` functions
> instead. See the note on the function itself for why.

3. **Add to `.env.example`**:

```bash
# My New Feature
# Description of what this feature does
NEXT_PUBLIC_MY_NEW_FEATURE=false
```

4. **Add tests** to [featureFlags.test.ts](lib/utils/__tests__/featureFlags.test.ts)

5. **Add a catalogue entry** for the variable, in the same PR. See [Adding an environment variable](#adding-an-environment-variable) below; the drift guard fails the Jest gate without it.

6. **Update this documentation**

---

## Adding an environment variable

This applies to **every** new environment variable, not only flags. The admin Environment page (`/admin/environment`) lists every variable the app reads, from one catalogue: `lib/admin/environment/catalogue.ts`.

1. **Add one entry to the catalogue in the same PR** as the code that reads the variable. Pick:
   - its **group** (where it shows on the page);
   - a one-sentence **role**: what it is for and what happens when it is missing. No value, and no remark about any deployment;
   - its **class**: `flag`, `secret`, `config` or `personal`. A name containing `KEY`, `SECRET`, `TOKEN`, `PASS`, `AUTH` or a similar word is always shown as Set / Not set, so catalogue it as `secret` unless it is a flag;
   - for `config`, its **shape** (`url`, `host`, `integer`, `enum`, `gitSha`, `region`, `identifier`);
   - for a flag, its **parser and default**, matching the reader;
   - its **`expectedIn`**: `required`, `optional` or `forbidden` on production, preview and local. Use `optional` when unsure.
2. **A variable no app code reads** (read only by a library, by the platform itself, or only by the Environment page) gets `consumedBy: { by: 'sdk' | 'platform' | 'environment-page', note }`. Do not add the marker to a name that code does read.
3. **Read it by its literal name** (`process.env.NAME`), or through a string constant declared in the same file or exported from one imported file. Any other computed read (`process.env[someVariable]`) fails the guard until it is resolvable or pinned with a reason in the guard's list.
4. **Run the guard:** `npx jest lib/admin/environment/__tests__/catalogueDrift.guard.test.ts`. It runs in the PR Jest gate anyway, and fails when code reads a name the catalogue lacks, when an entry is read by nothing and has no marker, when a marker is stale, or when a new unresolved read appears that is not pinned in the guard's list. That last case covers a computed read, a new use of the whole object (`const e = process.env`, `const { env } = process`, passing `process.env` to a function) and a `...rest` destructuring from `process.env`; a pinned one that disappears fails too.

Plugin definition placeholders (`${NAME}` in `lib/plugins/definitions/*.json`) count as reads too. The guard used to scan `…EnvVar` fields in `lib/plugins/v2/configs/*.json` as well; G-2 of [GOOGLE_OAUTH_CLIENT_CONSOLIDATION_REQUIREMENT.md](/docs/requirements/GOOGLE_OAUTH_CLIENT_CONSOLIDATION_REQUIREMENT.md) deleted that directory and the scanner with it, because no surviving reader honours that syntax — `plugin-manager-v2.ts` substitutes `${VAR}` placeholders only.

---

## Debugging

Some flag readers log their values at debug level (Pino `clientLogger`) when called, for example:

```
{"flag":"NEXT_PUBLIC_ALLOW_EARLY_SESSION_OUTCOME","value":null,"msg":"Feature flag evaluated"}
```

To see all current flag values:

```typescript
import { getFeatureFlags } from '@/lib/utils/featureFlags';
console.log('Feature Flags:', getFeatureFlags());
```

---

## Best Practices

1. **Default to `false`** - New features should be opt-in
2. **Use descriptive names** - Flag names should clearly indicate what they control
3. **Document the purpose** - Add JSDoc comments explaining the flag's effect
4. **Add console logging** - Log flag values during development for debugging
5. **Write tests** - Test all valid/invalid input combinations
6. **Clean up old flags** - Remove flags for features that are fully rolled out

---

## Temporary: `NEXT_PUBLIC_ALLOW_EARLY_SESSION_OUTCOME`

> **Added**: 2026-10-20 · **Remove when**: the package money path has been
> walked end to end (held → invoice → refund).

Lets a package session be marked **held** or **missed** before its hour, so the
money path can be exercised without waiting weeks for a session to come due.

**What it changes.** One thing: the clock test in
`components/crm/contact-drawer/MeetingRowActions.tsx`. That file withholds both
outcomes until `isMeetingPastDue`, because a meeting still ahead cannot have
been held any more than it can have been missed. The flag makes `awaiting` true
regardless, and both controls hang off it — the primary "mark held" button and
the no-show item behind the `⋯`.

**What it does not change.** The server never checked the clock:
`setMeetingOutcome` records what the owner says. So everything downstream is the
real path — the real stage, the real invoice, the real email to the client.

**Why it must not reach production.** With it on, a stray tap on a session three
weeks out bills a client for work nobody has done, which is the accident the
gate exists to prevent.

**To remove it**, in this order:

| # | Delete |
|---|---|
| 1 | `NEXT_PUBLIC_ALLOW_EARLY_SESSION_OUTCOME` from `.env.local` |
| 2 | the `|| (isEarlySessionOutcomeEnabled() && …)` clause in `MeetingRowActions.tsx`, and its import |
| 3 | `isEarlySessionOutcomeEnabled()` from `lib/utils/featureFlags.ts` |
| 4 | the guard `temporaryEarlyOutcomeFlag.guard.test.ts`, this row and this section |

Nothing else reads it — the guard in step 4 is what keeps that true.

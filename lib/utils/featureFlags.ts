/**
 * Feature Flags Utility
 *
 * Centralized feature flag management for gradual rollouts and A/B testing.
 */

import { clientLogger } from '@/lib/logger/client';

// C-33: the parser now lives in a zero-import module so server code can share
// the same rules without importing this module's dependency graph.
import { parseBooleanFlag } from '@/lib/utils/parseBooleanFlag';

// Retired 2026-12-06: five flags that were on in every environment, with their
// readers. Every call site now takes the former true path unconditionally; the
// false paths are kept, marked DEPRECATED at each site, until a later cleanup.
// The readers were removed rather than deprecated: nothing calls them, and a
// reader still reading env would keep the variable "live" for the admin
// environment catalogue's drift guard. See
// docs/workplans/retire-always-on-feature-flags-workplan.md.
//   - NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION  isThreadBasedAgentCreationEnabled()
//   - NEXT_PUBLIC_USE_NEW_AGENT_CREATION_UI        isNewAgentCreationUIEnabled()
//   - NEXT_PUBLIC_USE_V6_AGENT_GENERATION          isV6AgentGenerationEnabled()
//   - NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION  isMoveToCalibrationAfterCreationEnabled()
//   - NEXT_PUBLIC_USE_AI_DATA_LAYER                isAIDataLayerEnabled()

// Retired 2026-05-31: USE_AGENT_GENERATION_ENHANCED_TECHNICAL_WORKFLOW_REVIEW
// flag + useEnhancedTechnicalWorkflowReview() helper were a rollout safety net
// for picking between V4 (standard) and V5 (LLM-reviewed) generators inside
// /api/generate-agent-v4. Git log shows the flag was never enabled in any
// commit since its introduction (c29c93f), and the V4 route itself is now the
// dormant fallback (V6 is the production primary; the V6 flag itself was
// retired 2026-12-06). Route collapsed to V4-only; V5WorkflowGenerator source
// kept for now (broader V4/V5 stack retirement is a separate cleanup).

// Retired 2026-12-07: NEXT_PUBLIC_USE_V6_REVIEW_MODE + isV6ReviewModeEnabled().
// It chose between the Pipeline B split flow with a Review UI
// (generate-semantic-grounded → V6ReviewCustomizeUI → compile-with-decisions)
// and the single generate-ir-semantic call. No production code has read it
// since at least February 2026 (the V14 workplan already recorded "code
// doesn't check it"); its only consumers were getFeatureFlags() and tests. The
// Review UI was archived and Pipeline B left the V2 UI on 2026-05-20 (P6).
// The compile-with-decisions route has since been removed, and
// generate-ir-semantic was deleted on 2026-12-12; generate-semantic-grounded
// remains, marked @deprecated. Retiring it changes no behaviour.
// See docs/workplans/retire-always-on-feature-flags-workplan.md § Part 2.

// Retired 2026-05-20 (P6): NEXT_PUBLIC_USE_V6_PIPELINE_A flag + useV6PipelineA()
// helper were a rollout safety net for switching the V2 UI from the semantic
// pipeline (Pipeline B) to the IntentContract pipeline (Pipeline A). Pipeline A
// is now the unconditional V6 path. See docs/v6/V6_PIPELINE_A_MIGRATION.md § P6.

/**
 * Whether the customer-facing "delete my business" surface should be RENDERED.
 *
 * ⚠️ **THIS IS A RENDERING HINT. IT IS NOT AN AUTHORIZATION BOUNDARY.**
 *
 * Named `…Visible`, not `…Enabled`, on purpose. Its server-side counterpart
 * `isBusinessDeleteSurfaceEnabled()` in `lib/business-os/purge/purgeAuthz.ts`
 * reads the SAME env var and decides what is *permitted*; this one decides only
 * what is *drawn*. The two must never be merged, and the split is enforced by
 * dependencies in both directions: `purgeAuthz` imports `AdminAccessService`,
 * so importing it from here would drag an admin lookup into the client bundle,
 * and importing this module from there would put a rendering hint in charge of
 * an authorization decision. Two identically-named functions would be one
 * autocomplete-assisted import away from exactly that mistake.
 *
 * A `NEXT_PUBLIC_*` value is compiled into the client bundle, and the purge
 * routes are callable directly regardless of what the UI chooses to draw. The
 * boundary is `authorizePurge()` in `lib/business-os/purge/purgeAuthz.ts`,
 * which performs its own server-side read (C-22) and, while this flag is off,
 * restricts the customer-surface Purge to platform admins.
 *
 * **Do not "simplify" `authorizePurge` to call this function.** Doing so would move
 * a destructive-capability check into the client bundle and reopen on the
 * customer surface exactly the hole T30 closed on the internal one. That is not
 * a hypothetical tidy-up: it is the shape this codebase has already shipped
 * more than once. A test in the purge route suite asserts the server refusal,
 * so this note is backed by something that fails rather than by good intentions.
 *
 * Defaults to **off** (D9): un-gating requires the AC-2/5/10/13/16/24/37
 * checklist demonstrated on a real account.
 *
 * @returns {boolean} True if the customer-facing delete surface should render
 */
export function isBusinessDeleteSurfaceVisible(): boolean {
  const flag = process.env.NEXT_PUBLIC_ENABLE_BUSINESS_DELETE;
  return parseBooleanFlag(flag);
}

/**
 * Whether the owner's **Credit history** link and panel are drawn on the
 * Business OS Credits card (credit deduction slice 7a).
 *
 * Parked by the user's decision of 2026-10-02: the history ships committed but
 * dark. **Defaults to off** — unset, blank or anything unrecognised is off.
 *
 * A rendering switch only. The route `GET /api/business-os/credits/history`
 * makes its own server-side read of the same variable
 * (`isCreditHistoryRouteEnabled()` in
 * `lib/business-os/credits/creditHistoryFlag.ts`) and answers 404 while it is
 * off, so the history is unreachable whatever a client draws. Neither reader
 * imports the other (the server one must not pull this module's client logger
 * into a route; this one must not pull server code into the client bundle).
 *
 * The literal `process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY` access is
 * what lets Next inline the value into the client bundle.
 *
 * @returns {boolean} True if the credit history link should render
 */
export function isBusinessOsCreditHistoryEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY;
  return parseBooleanFlag(flag, false);
}

/**
 * Admin delete's **own off switch** (BQ-1, the user's decision of 2026-10-06):
 * may an admin delete a business from `/admin/users`?
 *
 * **SERVER-ONLY. Default off** — unset, blank or anything unrecognised is off.
 * No `NEXT_PUBLIC_` prefix on purpose: this is a destructive-capability
 * decision, so it must never be compiled into the client bundle, and a client
 * that calls it reads `undefined` (off).
 *
 * Independent of the delete function being installed: even after the
 * service-role key is rotated and `purge_business_data` is applied, admin
 * delete stays off for real customers until "close the login" (AD-3) and the
 * data export ship, and is then turned on deliberately. Read by the admin
 * commit route BEFORE token verification (SA AC2-6) and by the preview, which
 * mints no commit token while it is off (SA T-10).
 *
 * Fail direction: if this module ever stops being importable on the server
 * (see `parseBooleanFlag.ts`'s note), the admin commit route errors (500)
 * rather than deletes.
 *
 * @returns {boolean} True only when `ADMIN_BUSINESS_DELETE_ENABLED` is `true` / `1`
 */
export function isAdminBusinessDeleteEnabled(): boolean {
  const flag = process.env.ADMIN_BUSINESS_DELETE_ENABLED;
  return parseBooleanFlag(flag, false);
}

/**
 * The agent scheduler's off switch: may the platform run agents by the clock?
 *
 * **SERVER-ONLY. Default off** — unset, blank or anything unrecognised is off.
 * No `NEXT_PUBLIC_` prefix: it decides whether the platform writes to a
 * business's clients unprompted, so it is never compiled into a client bundle.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE SCHEDULE SHIPS BEFORE THE SWITCH IS THROWN
 *
 * `/api/run-scheduled-agents` is scheduled in `vercel.json` from the moment
 * this work lands — its guard test records the route being un-retired, and the
 * schedule and that record belong in the same commit. But a live cron on the
 * next deploy would run the adopted agents for real, and their plans send email
 * to real clients.
 *
 * So the schedule lands inert. With this off the pass reaps nothing, queues
 * nothing and runs nothing, and answers with zero counts and no error — which
 * is also how an operator tells a scheduler that is switched off from one that
 * is broken.
 *
 * ⚠️ **Leave it unset until the repeat-send gate is closed.** `sendInvoiceChase`
 * currently performs no writes, so nothing records that a chase was sent;
 * `executeMutate` carries no idempotency claim; and the invoice plan's
 * `sent_at` filter reads the invoice's own send date, which is static. With
 * `daily` among the chaser's cadence choices and `120` among its stop choices,
 * switching this on today risks up to 120 consecutive emails to one client
 * about one invoice.
 *
 * ⚠️ **It also holds back a double-run of the mailbox channel.** That agent is
 * `mode='scheduled'` with `schedule_enabled` set, so this scheduler selects it
 * — proven live on 2026-10-29, when a pass picked it up and ran it correctly
 * through `WorkflowPilot`. But it still has its OWN cron
 * (`/api/cron/inbox-enquiries`) claiming on `last_run` while this one claims on
 * `next_run`, and neither claim excludes the other. Until that cron is retired
 * and its `schedule_cron` is moved from every five minutes to every fifteen
 * (its runner enforces a 15-minute floor today), switching this on means two
 * schedulers reading one mailbox.
 *
 * Validation before then is done with BizQL's dry run, which genuinely performs
 * nothing — it returns before the quota check, the idempotency claim and the
 * send — so the whole chain can be proven while sending zero messages. The
 * chain WAS proven that way: a read-only probe agent went cron → enqueue →
 * claim → pilot → plugin → BizQL, completed in `production` mode, and a second
 * pass re-queued and re-ran nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @returns {boolean} True only when `AGENT_SCHEDULER_ENABLED` is `true` / `1`
 */
export function isAgentSchedulerEnabled(): boolean {
  const flag = process.env.AGENT_SCHEDULER_ENABLED;
  return parseBooleanFlag(flag, false);
}

/**
 * The Business OS credits boost checkout's kill switch (credits boost slice 3,
 * SA F-14): may an owner start a boost purchase at all?
 *
 * **SERVER-ONLY. Default off** — unset, blank or anything unrecognised is off.
 * No `NEXT_PUBLIC_` prefix: it decides whether money can be taken, so it is
 * never compiled into a client bundle.
 *
 * ⚠️ **SA C-1: leave it unset on Vercel (Preview and Production) until slice 4a
 * is merged and deployed.** Before 4a, a paid boost session reaches the
 * agent-platform webhook handler, which no-ops and marks the event completed,
 * so the payment would never be credited. The optional allow-list
 * `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS` (lib/business-os/boost/
 * boostCheckoutAccess.ts) narrows who passes; it does not change this rule.
 *
 * @returns {boolean} True only when `BUSINESS_OS_CREDITS_BOOST_ENABLED` is `true` / `1`
 */
export function isBusinessOsCreditsBoostEnabled(): boolean {
  const flag = process.env.BUSINESS_OS_CREDITS_BOOST_ENABLED;
  return parseBooleanFlag(flag, false);
}

/**
 * The customer self-delete's off switch (data export DE-10b.2, SA Review 2
 * TQ-10, workplan §2.1): may a signed-in owner delete their own account from
 * Settings → Danger Zone?
 *
 * **SERVER-ONLY. Default off.** On only for the exact string `true`: unset,
 * blank, `1`, `TRUE ` and anything else are off, because this gates an
 * irreversible erasure. No `NEXT_PUBLIC_` prefix: the browser learns the state
 * only from `GET /api/business-os/account/deletion-check`, which answers
 * `{ enabled: false }` while it is off (the Danger Zone keeps today's body),
 * and `POST /api/business-os/account/delete` answers 404.
 *
 * DL-1b / D6 (account deletion lifecycle XC-15): this is now the REQUEST
 * switch. On, the delete route records a deletion request (a paid plan set
 * not to renew, or a free account's grace period); it no longer deletes
 * anything. `POST /api/business-os/account/keep` is NOT behind it (XC-4): an
 * open request can always be kept, whatever this says.
 *
 * Rollback is unsetting it and redeploying. No data changes with it.
 *
 * @returns {boolean} True only when `BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED` is exactly `true`
 */
export function isAccountSelfDeleteEnabled(): boolean {
  return process.env.BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED === 'true';
}

/**
 * Business OS "Report an issue", milestone M1 (issue reporting slice 1.2b,
 * workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md §9; requirement
 * CR-14): may a signed-in owner submit a problem report?
 *
 * **SERVER-ONLY. Default off** — unset, blank or anything unrecognised is off;
 * `true` / `1` (trimmed, any case) are on, the lenient parse of the boost
 * switch, because this guards nothing irreversible. No `NEXT_PUBLIC_` prefix:
 * slice 1.5 hides the header button from a server read passed down by the
 * layout, so the client bundle never decides.
 *
 * Off: `POST /api/business-os/issue-reports` answers 404 to every caller,
 * before the session is read. It climbs the Dark → Staging → Pilot → On
 * ladder; setting it on any Vercel environment is a DevOps change (RC-6).
 *
 * @returns {boolean} True only when `BUSINESS_OS_ISSUE_REPORTING_ENABLED` is `true` / `1`
 */
export function isIssueReportingEnabled(): boolean {
  return parseBooleanFlag(process.env.BUSINESS_OS_ISSUE_REPORTING_ENABLED, false);
}

/**
 * Business OS "Report an issue", milestone M2 (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-2; requirement §4.1):
 * does a report carry the technical context (browser and device, language,
 * time zone, plan, recent errors and failed requests)?
 *
 * **SERVER-ONLY. Default off**, the same lenient parse as the M1 switch. Only
 * effective while `isIssueReportingEnabled()` is on too: the layout's access
 * read and the submit route both force it off otherwise.
 *
 * @returns {boolean} True only when `BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED` is `true` / `1`
 */
export function isIssueReportContextEnabled(): boolean {
  return parseBooleanFlag(process.env.BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED, false);
}

/**
 * Business OS "Report an issue", the automatic screenshot (user side workplan
 * D-2; requirement slice 2.4b, SA RC-2). Its own switch, so the one feature
 * that pictures the page can be turned off alone.
 *
 * **SERVER-ONLY. Default off.** Only effective while the M1 switch is on.
 * Stays off on Production until the privacy policy covers it (D-4), the only
 * prerequisite left (Offir dropped the RC-R2 wait for the admin page, P-1a).
 * Its repository methods read the 20261160 columns.
 *
 * @returns {boolean} True only when `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED` is `true` / `1`
 */
export function isIssueReportScreenshotEnabled(): boolean {
  return parseBooleanFlag(process.env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED, false);
}

/**
 * Business OS "Report an issue", My reports (admin side workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md E.1; requirement 3.2, SA
 * RC-R8 d). The owner's list of their own reports, with the status the person
 * on duty set, in Settings › Help.
 *
 * **SERVER-ONLY. Default off.** Only effective while the M1 switch is on, and
 * evaluated in the server layout (never a `NEXT_PUBLIC_` reader); the read
 * route checks it again and answers 404 when off.
 *
 * @returns {boolean} True only when `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED` is `true` / `1`
 */
export function isIssueReportMyReportsEnabled(): boolean {
  return parseBooleanFlag(process.env.BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED, false);
}

/**
 * Business OS insight hypotheses (Learning Loop Phase A, slice 3; requirement
 * A0-R12 / A0-R13, owner decision OQ-7): may the weekly
 * `/api/cron/insight-hypotheses` run ask the model for new findings?
 *
 * **SERVER-ONLY. Default off, and off means PAUSED.** Unset, blank or anything
 * unrecognised is off; `true` / `1` (trimmed, any case) turn it back on. No
 * `NEXT_PUBLIC_` prefix: only the cron reads it.
 *
 * Why it is off: the run wrote findings into `insight_hypotheses` for a person
 * to review, and no reviewer screen exists, so nobody ever did. Two runs
 * produced the same rejected tautology. The owner chose to pause generation
 * and keep the code and the stored rows, so it can be switched back on once a
 * reviewer screen exists (OQ-7).
 *
 * While off the cron still runs on its schedule (so its run record shows the
 * pause), reads nothing, calls no model and writes nothing. Switching it on is
 * an environment change under `env-change-protocol`.
 *
 * @returns {boolean} True only when `INSIGHT_HYPOTHESES_ENABLED` is `true` / `1`
 */
export function isInsightHypothesesEnabled(): boolean {
  return parseBooleanFlag(process.env.INSIGHT_HYPOTHESES_ENABLED, false);
}

/**
 * Business OS advisor quieting (Learning Loop Phase B, B1-R12, owner decision
 * OB-4): may the advisor offer to keep quiet about a recommendation type the
 * owner keeps turning down, and hide the types she said to keep quiet?
 *
 * **SERVER-ONLY. Default off.** Unset, blank or anything unrecognised is off;
 * `true` / `1` (trimmed, any case) turn it on. No `NEXT_PUBLIC_` prefix: the
 * advisor GET and POST read it on the server, and the client learns the state
 * from the GET's `quiet.enabled`.
 *
 * Platform-wide only (OB-4): no account list, no per-account switch, no pilot
 * key. Off means no quiet-state read at the press, no spell written, no filter
 * on the advisor GET; `negativeRun` is still computed. Undo (Show again) works
 * either way, because it can only un-hide (W-Q10).
 *
 * It goes on only after the slice B-6 deploy is Ready, so nothing can be hidden
 * before it can be undone (SB-9). Switching it is an environment change under
 * `env-change-protocol` (ENV-B4).
 *
 * Named `is…Enabled`, never `use…`: a plain function that reads `process.env`,
 * not a React hook (`npm run lint:hooks`).
 *
 * @returns {boolean} True only when `ADVISOR_QUIETING_ENABLED` is `true` / `1`
 */
export function isAdvisorQuietingEnabled(): boolean {
  return parseBooleanFlag(process.env.ADVISOR_QUIETING_ENABLED, false);
}

/**
 * Get all feature flags status.
 *
 * ⚠️ **Debug helper only — it has NO production consumer**, by design. Nothing
 * outside this module and its test suite reads it, and nothing should start:
 * the returned object's type is inferred from this literal, so a key rename is
 * a compile error (TS2339) at every reader — but `next.config.js` sets
 * `typescript.ignoreBuildErrors: true`, so that error would never reach the
 * build. Wiring this into a real feature gate therefore converts a loud failure
 * into a silent "feature is quietly off". Call the individual `is…Enabled`
 * readers instead; they are the supported surface.
 *
 * @returns {object} Object with all feature flags and their status
 */
export function getFeatureFlags() {
  return {
    isBusinessDeleteSurfaceVisible: isBusinessDeleteSurfaceVisible(),
    isBusinessOsCreditHistoryEnabled: isBusinessOsCreditHistoryEnabled(),
  };
}

/**
 * TEMPORARY, FOR TESTING: let a package session be marked held before its hour.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT EXISTS
 *
 * Marking a session held is what RAISES AND EMAILS ITS INVOICE, and the refund
 * it then allows is the next link in the same chain. Neither can be exercised
 * until a session's hour has actually passed — the earliest on a six-week
 * package is weeks out — so the whole money path was untestable without
 * waiting or rewriting dates in the database by hand.
 *
 * WHAT IT CHANGES, AND WHAT IT DOES NOT
 *
 * The clock gate is in the UI only: `MeetingRowActions` withholds both
 * outcomes until `isMeetingPastDue`, because a meeting still ahead cannot have
 * been held any more than it can have been missed. The SERVER never checks the
 * time — `setMeetingOutcome` records what the owner says — so this opens the
 * control and changes nothing else. Everything downstream is the real path:
 * the real stage, the real invoice, the real email.
 *
 * WHICH IS ALSO WHY IT MUST NOT REACH PRODUCTION. With it on, a stray tap on a
 * session three weeks out bills a client for work nobody has done — the exact
 * accident the gate was added to prevent. Off, absent, or any value but
 * `true`, and the gate behaves as it always has.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function isEarlySessionOutcomeEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_ALLOW_EARLY_SESSION_OUTCOME;
  clientLogger.debug(
    { flag: 'NEXT_PUBLIC_ALLOW_EARLY_SESSION_OUTCOME', value: flag ?? null },
    'Feature flag evaluated'
  );
  return parseBooleanFlag(flag);
}


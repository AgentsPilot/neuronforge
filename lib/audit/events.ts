// /lib/audit/events.ts
// Centralized registry of all auditable events
// Add new event types here as needed - zero code changes elsewhere

import { AuditSeverity, ComplianceFlag } from './types';

/**
 * Event metadata defining how each event should be logged
 */
interface EventMetadata {
  severity: AuditSeverity;
  complianceFlags?: ComplianceFlag[];
  description: string;
}

/**
 * All auditable events in the system
 * Organized by category for maintainability
 */
export const AUDIT_EVENTS = {
  // ==========================================
  // AGENT EVENTS
  // ==========================================
  AGENT_CREATED: 'AGENT_CREATED',
  AGENT_UPDATED: 'AGENT_UPDATED',
  AGENT_DELETED: 'AGENT_DELETED',
  AGENT_ARCHIVED: 'AGENT_ARCHIVED',
  AGENT_RESTORED: 'AGENT_RESTORED',
  AGENT_STATUS_CHANGED: 'AGENT_STATUS_CHANGED', // draft → active, etc.
  AGENT_SCHEDULE_CHANGED: 'AGENT_SCHEDULE_CHANGED', // cron/timezone updates
  AGENT_MODE_CHANGED: 'AGENT_MODE_CHANGED', // instant ↔ scheduled
  AGENT_RUN_STARTED: 'AGENT_RUN_STARTED',
  AGENT_RUN_COMPLETED: 'AGENT_RUN_COMPLETED',
  AGENT_RUN_FAILED: 'AGENT_RUN_FAILED',
  // Written live by app/api/run-agent/route.ts and stored in audit_trail, but
  // never registered here — so it was reachable only because the admin page
  // hardcoded it. Registered so the catalogue-driven filter (Gap A, FR-A3)
  // still offers it. Its metadata below is deliberately identical to the
  // getEventMetadata() fallback it has been written under (severity 'info', no
  // compliance flags), so already-stored rows and new ones stay the same (WC-12).
  AGENT_EXECUTED: 'AGENT_EXECUTED',
  AGENT_SCHEMA_UPDATED: 'AGENT_SCHEMA_UPDATED', // input/output schema changes
  AGENT_CONFIG_SAVED: 'AGENT_CONFIG_SAVED', // input values saved/updated
  EFFORT_ESTIMATE_GENERATED: 'EFFORT_ESTIMATE_GENERATED', // Effort Estimator wrote agent_config.roi_estimate
  AGENT_CALIBRATION_FIELD_CORRECTED: 'AGENT_CALIBRATION_FIELD_CORRECTED', // Item 7: calibration rewrote a wrong field name to the plugin's real spelling in place

  // Agent Generation events
  AGENT_GENERATION_STARTED: 'AGENT_GENERATION_STARTED',
  AGENT_GENERATION_COMPLETED: 'AGENT_GENERATION_COMPLETED',
  AGENT_GENERATION_FAILED: 'AGENT_GENERATION_FAILED',

  // AgentKit-specific events
  AGENTKIT_EXECUTION_STARTED: 'AGENTKIT_EXECUTION_STARTED',
  AGENTKIT_EXECUTION_COMPLETED: 'AGENTKIT_EXECUTION_COMPLETED',
  AGENTKIT_EXECUTION_FAILED: 'AGENTKIT_EXECUTION_FAILED',
  AGENTKIT_PLUGIN_CALLED: 'AGENTKIT_PLUGIN_CALLED',
  AGENTKIT_PLUGIN_SUCCESS: 'AGENTKIT_PLUGIN_SUCCESS',
  AGENTKIT_PLUGIN_FAILED: 'AGENTKIT_PLUGIN_FAILED',
  AGENTKIT_ITERATION_COMPLETED: 'AGENTKIT_ITERATION_COMPLETED',
  AGENTKIT_MAX_ITERATIONS_REACHED: 'AGENTKIT_MAX_ITERATIONS_REACHED',
  AGENTKIT_LOOP_DETECTED: 'AGENTKIT_LOOP_DETECTED',
  AGENTKIT_ITERATION_TOKEN_LIMIT_EXCEEDED: 'AGENTKIT_ITERATION_TOKEN_LIMIT_EXCEEDED',
  AGENTKIT_CIRCUIT_BREAKER_TRIGGERED: 'AGENTKIT_CIRCUIT_BREAKER_TRIGGERED',

  // AI Model Routing events
  MODEL_ROUTING_DECISION: 'MODEL_ROUTING_DECISION',

  // ==========================================
  // USER / PROFILE EVENTS
  // ==========================================
  USER_CREATED: 'USER_CREATED',
  USER_LOGIN: 'USER_LOGIN',
  USER_LOGOUT: 'USER_LOGOUT',
  USER_LOGIN_FAILED: 'USER_LOGIN_FAILED',
  USER_PASSWORD_CHANGED: 'USER_PASSWORD_CHANGED',
  USER_EMAIL_CHANGED: 'USER_EMAIL_CHANGED',
  USER_TERMINATED: 'USER_TERMINATED',
  USER_SUSPENDED: 'USER_SUSPENDED',
  USER_REACTIVATED: 'USER_REACTIVATED',
  USER_ONBOARDING_COMPLETED: 'USER_ONBOARDING_COMPLETED',
  USER_ONBOARDING_FAILED: 'USER_ONBOARDING_FAILED',

  PROFILE_UPDATED: 'PROFILE_UPDATED', // name, avatar, company, etc.
  PROFILE_VIEWED: 'PROFILE_VIEWED', // Who viewed whose profile

  // ==========================================
  // SETTINGS EVENTS (Phase 1 focus)
  // ==========================================
  SETTINGS_PROFILE_UPDATED: 'SETTINGS_PROFILE_UPDATED',
  SETTINGS_PREFERENCES_UPDATED: 'SETTINGS_PREFERENCES_UPDATED',
  SETTINGS_CURRENCY_CHANGED: 'SETTINGS_CURRENCY_CHANGED',
  SETTINGS_NOTIFICATIONS_UPDATED: 'SETTINGS_NOTIFICATIONS_UPDATED',
  SETTINGS_SECURITY_UPDATED: 'SETTINGS_SECURITY_UPDATED',
  SETTINGS_API_KEY_CREATED: 'SETTINGS_API_KEY_CREATED',
  SETTINGS_API_KEY_REVOKED: 'SETTINGS_API_KEY_REVOKED',
  SETTINGS_2FA_ENABLED: 'SETTINGS_2FA_ENABLED',
  SETTINGS_2FA_DISABLED: 'SETTINGS_2FA_DISABLED',

  // ==========================================
  // PLUGIN / CONNECTION EVENTS
  // ==========================================
  PLUGIN_CONNECTED: 'PLUGIN_CONNECTED',
  PLUGIN_DISCONNECTED: 'PLUGIN_DISCONNECTED',
  PLUGIN_RECONNECTED: 'PLUGIN_RECONNECTED',
  PLUGIN_AUTH_FAILED: 'PLUGIN_AUTH_FAILED',
  // A plugin OAuth callback was refused before any token was exchanged, because
  // the callback did not agree with the authenticated session about whose
  // connection it was (or there was no session at all).
  PLUGIN_AUTH_REFUSED: 'PLUGIN_AUTH_REFUSED',
  PLUGIN_PERMISSION_GRANTED: 'PLUGIN_PERMISSION_GRANTED',
  PLUGIN_PERMISSION_REVOKED: 'PLUGIN_PERMISSION_REVOKED',
  PLUGIN_TESTER_EXECUTE: 'PLUGIN_TESTER_EXECUTE', // A plugin action was run via the /test-plugins-v2 Form Tester
  PLUGIN_ACT_AS: 'PLUGIN_ACT_AS', // An admin invoked a plugin route on behalf of another user

  // ==========================================
  // DATA EVENTS (GDPR compliance)
  // ==========================================
  DATA_EXPORTED: 'DATA_EXPORTED', // User data export
  // The owner's own data download from the V2 security settings. Distinct from
  // DATA_EXPORTED, which is the server-side GDPR export.
  USER_DATA_EXPORTED: 'USER_DATA_EXPORTED',
  // Business OS "Export data". DATA_EXPORT_REQUESTED: one row per module export
  // request (MX-1b owner route; MX-5 the admin route). entityType 'user',
  // entityId = the account; details.request_id (the business_os_export_requests
  // row), details.modules (module ids), details.origin ('owner' / 'admin').
  // Old rows from the ZIP export carry details.job_id (a business_os_data_exports
  // row) instead. READY, FAILED, DOWNLOADED, EXPIRED and DOWNLOADED_BY_ADMIN
  // belong to the ZIP export, retired in MX-3.1; the constants stay for old
  // rows. Never the business name, a file name or any exported content.
  DATA_EXPORT_REQUESTED: 'DATA_EXPORT_REQUESTED',
  DATA_EXPORT_READY: 'DATA_EXPORT_READY',
  DATA_EXPORT_FAILED: 'DATA_EXPORT_FAILED',
  DATA_EXPORT_DOWNLOADED: 'DATA_EXPORT_DOWNLOADED',
  DATA_EXPORT_EXPIRED: 'DATA_EXPORT_EXPIRED',
  DATA_EXPORT_DOWNLOADED_BY_ADMIN: 'DATA_EXPORT_DOWNLOADED_BY_ADMIN',
  // Module export MX-3b (BUSINESS_OS_EXPORT_MX3_WORKPLAN.md §9.1, D-18; SA-P5):
  // the data export worker, one row per module job that ends. entityType 'user',
  // entityId = the owner. details: request_id, job_id, module, origin, rows,
  // parts, parts_accepted (+ failure_code, interrupted on FAILED). Never an
  // address, a file name or any exported content (XC-13).
  DATA_EXPORT_MODULE_SENT: 'DATA_EXPORT_MODULE_SENT',
  DATA_EXPORT_MODULE_FAILED: 'DATA_EXPORT_MODULE_FAILED',
  DATA_DELETED: 'DATA_DELETED', // Right to erasure
  DATA_ANONYMIZED: 'DATA_ANONYMIZED', // PII anonymization
  // Business OS purge (Reset / Purge of one business's data). Distinct from
  // DATA_DELETED: that is account-level erasure, whereas a business Reset
  // deliberately keeps the login, the profile and the configuration. Conflating
  // them would make an audit query for "erasure requests" return test resets.
  BUSINESS_DATA_PURGED: 'BUSINESS_DATA_PURGED',
  // Written for REFUSED runs too (FR-20, AC-18). A refused purge is the more
  // interesting event to have on record: it is the one where something was
  // wrong, and the one someone may later ask about.
  BUSINESS_DATA_PURGE_BLOCKED: 'BUSINESS_DATA_PURGE_BLOCKED',
  // Admin delete AD-1b: an admin opened the READ-ONLY deletion preview of one
  // business (POST /api/admin/users/[id]/deletion/preview). Nothing is deleted.
  // Entity type 'user', id = the TARGET account; written with the ADMIN's own id
  // as user_id and actor (the archive_run / bos_queue precedent), so it never
  // lands on the owner's account and the owner can never read it. The details
  // carry the outcome, the refusal ids and statuses and the correlation id;
  // never an email or a business name.
  BUSINESS_DELETION_PREVIEWED: 'BUSINESS_DELETION_PREVIEWED',
  // Admin delete AD-2a: the WRITE-AHEAD row, written (and CONFIRMED, via
  // AuditTrailService.writeNow) by the admin commit immediately before the
  // destructive RPC, after the second refusal evaluation passed. If it cannot
  // be confirmed, nothing is deleted. Same placement as the preview: the ADMIN
  // is user_id and actor, entity 'user' = the TARGET, so the owner never reads
  // it and it survives the target's erasure (SA T-1 option A, BQ-4).
  // ⚠️ STARTED WITHOUT A MATCHING BUSINESS_DATA_PURGED (same commit correlation
  // id) MUST NEVER BE READ AS "DELETED": the RPC may still have refused,
  // failed and rolled back, or the request may have died; a confirmed write
  // that timed out can also land late. Only BUSINESS_DATA_PURGED records a
  // completed deletion.
  BUSINESS_DELETION_STARTED: 'BUSINESS_DELETION_STARTED',
  // Operator exception OX-1: one TEST account (its email contains the test tag)
  // removed completely, login included, by scripts/test-account-cleanup-delete.sql
  // pasted by hand. Never written by app code. Entity type 'user', id = the
  // removed login. user_id and actor_id are NULL (no signed-in operator, and
  // the login no longer exists). Details carry table and row counts, never an
  // email. The SQL literal is pinned to this registration by test.
  // OX-1r (2026-10-07): the same logic also runs from the admin-only
  // /api/admin/test-account-cleanup/delete route, through one secret-gated
  // database function; the row is still written inside it, with actor_id =
  // the admin and details.source = 'admin_page'.
  BUSINESS_TEST_ACCOUNT_REMOVED: 'BUSINESS_TEST_ACCOUNT_REMOVED',
  // OX-1r: a delete of a test account from the admin Danger Zone that was
  // refused or failed (a guard, the typed confirmation, the storage step, or an
  // error). Written by POST /api/admin/test-account-cleanup/delete. Carries the
  // guard ids, the resolved login id if any and the correlationId. Never the
  // email and never the tag (the tag is free text and can itself be an email).
  BUSINESS_TEST_ACCOUNT_REMOVAL_REFUSED: 'BUSINESS_TEST_ACCOUNT_REMOVAL_REFUSED',
  // Data export DE-10b.1 (SA Review 2 §D, O-8): an account closed and anonymised
  // in place (the tombstone). Written ONLY inside the cleanup database function,
  // in the same transaction as the deletes, the blanks, the login closure and
  // the deletion receipt. Entity type 'user', id = the closed login. user_id =
  // actor_id = the admin for an admin run, NULL for an owner run (the owner's
  // login is closed, SA F-2). Details: source, receipt id, mode, counts. Never
  // an email, a reason note or a fingerprint. The SQL literal is pinned to this
  // registration by scripts/__tests__/testAccountCleanupSql.test.ts.
  ACCOUNT_PSEUDONYMISED: 'ACCOUNT_PSEUDONYMISED',
  // Data export DE-10b.1 (R-3): an account deletion in the anonymise mode that
  // was refused or failed (a guard, the typed confirmation, the storage step, a
  // missing key or an error). Written by the route through logAndFlush. Carries
  // the guard ids, the resolved login id if any, files_removed and the
  // correlationId. Never the email, the reason note or the fingerprint.
  ACCOUNT_DELETION_REFUSED: 'ACCOUNT_DELETION_REFUSED',
  // Account deletion lifecycle DL-1b / D6 (workplan
  // BUSINESS_OS_DELETION_DL1B_WORKPLAN.md §10; requirement XC-13; SA W-14).
  // These three survive stage E: `user_id` is unset (the system user,
  // `system_action: true`), so the E cleanup, which deletes audit_trail by
  // user_id, leaves them. Uuids, codes and dates only: never an email, the
  // statement text or a reason text.
  // A deletion request was recorded: the closure row is `pending` (a paid plan
  // set not to renew) or `grace` (a free account). Actor = the owner.
  ACCOUNT_DELETION_REQUESTED: 'ACCOUNT_DELETION_REQUESTED',
  // A deletion request was cancelled: the closure row is `kept`. `details.source`
  // is `owner` (the Keep route), `stripe` (an operator reactivated the plan in
  // Stripe, the webhook mirror, BQ-38) or, from DL-4, `admin`.
  ACCOUNT_DELETION_KEPT: 'ACCOUNT_DELETION_KEPT',
  // Stage C (the grace period) started, with its lock date. D6 writes it for a
  // free account's request; DL-3 for a paid account at its period end.
  ACCOUNT_GRACE_STARTED: 'ACCOUNT_GRACE_STARTED',
  // Account deletion lifecycle D3.1 / SX-2b (workplan
  // BUSINESS_OS_D3_1_FREE_COHORT_AFTER_CANCEL_WORKPLAN.md §7; SA S-8): an
  // owner-started cancel (Stripe `cancellation_requested`) ended a paid plan,
  // and the webhook moved the account to the configured free cohort for a
  // free period (halved per earlier move). Written by afterPlanMove.ts through
  // recordPlanChange, once per subscription, only when the plan row write
  // applied. Platform actor (details.actor 'stripe_webhook'), never the owner.
  // Entity type 'business_os_account_plan', id = the account. Changes: before /
  // after of cohort, trial dates, tier_expires_at, grace_ends_at,
  // period_anchor, after_plan_moves. Details: automatic, trigger, Stripe's
  // reason, subscription id, endedAt, days, priorMoves, cohort, livemode, event
  // id. Never an email, a name or the owner's leave reason code.
  BOS_PLAN_FREE_PERIOD_AFTER_CANCEL: 'BOS_PLAN_FREE_PERIOD_AFTER_CANCEL',
  // Account deletion lifecycle D4a / SX-3 (SA S-9): the owner's "Plan
  // cancelled" / "Your plan has ended" / "Plan kept" email, sent or not. Written
  // by the cancel and reactivate routes only (planCancelEmailDeps.ts), after
  // their own audit, through logAndFlush. Entity type
  // 'business_os_billing_account', id = the account. Details: email (cancelled
  // | ended_now | kept), outcome, reason class, provider, language and its
  // source, subscription id, periodEnd, livemode, actor 'owner', correlationId.
  // Never an address, a name, a plan name or the leave reason.
  BOS_PLAN_CANCEL_EMAIL_SENT: 'BOS_PLAN_CANCEL_EMAIL_SENT',
  BOS_PLAN_CANCEL_EMAIL_NOT_SENT: 'BOS_PLAN_CANCEL_EMAIL_NOT_SENT',
  // Self-service exit D5 / SX-5 (SA W-12): the owner's Stripe Connect Remove
  // connection and Disconnect, done or refused. Entity type
  // 'stripe_connect_account', id = the Stripe account id when one was
  // resolved. Details: account type, how it was released (deleted |
  // deauthorized | already_gone), refusal reason and step, blocker codes and
  // counts, Stripe's error type and code. Never Stripe's message and never
  // anything about another business (a shared account is `shared: true` only).
  // The first two were written before D5 but never registered.
  STRIPE_CONNECT_ACCOUNT_DISCONNECTED: 'STRIPE_CONNECT_ACCOUNT_DISCONNECTED',
  STRIPE_CONNECT_ACCOUNT_DELETED: 'STRIPE_CONNECT_ACCOUNT_DELETED',
  STRIPE_CONNECT_DISCONNECT_REFUSED: 'STRIPE_CONNECT_DISCONNECT_REFUSED',
  STRIPE_CONNECT_DELETE_REFUSED: 'STRIPE_CONNECT_DELETE_REFUSED',
  // Business OS AI activity (Layer 3): one entry per AI action or background
  // job, summarising its LLM calls. Written by the server only; a browser can
  // never write one (lib/audit/requestSchemas.ts) and owners never read one
  // (AuditTrailRepository.listOwnerEntries). Entity type 'ai_action'.
  BUSINESS_AI_ACTION_COMPLETED: 'BUSINESS_AI_ACTION_COMPLETED',
  BUSINESS_AI_ACTION_FAILED: 'BUSINESS_AI_ACTION_FAILED',
  DATA_ACCESSED: 'DATA_ACCESSED', // Who accessed what data
  CONSENT_GRANTED: 'CONSENT_GRANTED',
  CONSENT_REVOKED: 'CONSENT_REVOKED',

  // ==========================================
  // ADMIN / SYSTEM EVENTS
  // ==========================================
  ADMIN_ACTION: 'ADMIN_ACTION',
  ADMIN_IMPERSONATION_STARTED: 'ADMIN_IMPERSONATION_STARTED',
  ADMIN_IMPERSONATION_ENDED: 'ADMIN_IMPERSONATION_ENDED',
  SYSTEM_CONFIG_CHANGED: 'SYSTEM_CONFIG_CHANGED',
  SYSTEM_MAINTENANCE_STARTED: 'SYSTEM_MAINTENANCE_STARTED',
  SYSTEM_MAINTENANCE_ENDED: 'SYSTEM_MAINTENANCE_ENDED',
  // Admin environment view (EC-1, SA OQ-8): an admin opened the read-only
  // Environment page. Details carry the environment label and counts only,
  // never a variable name or value.
  ADMIN_ENVIRONMENT_VIEWED: 'ADMIN_ENVIRONMENT_VIEWED',
  // Maintenance mode (MM-1, SA R-2, R-5): an admin took the signed cookie that
  // lets them past the maintenance page. Flips of the switch itself happen on
  // Vercel and are recorded by its Activity Log, so SYSTEM_MAINTENANCE_STARTED
  // and _ENDED stay unused. Details carry the expiry, never the cookie value.
  ADMIN_MAINTENANCE_BYPASS_ISSUED: 'ADMIN_MAINTENANCE_BYPASS_ISSUED',

  // ==========================================
  // BUSINESS OS ENTITLEMENTS (admin-only)
  // ==========================================
  // Every one of these is an admin changing what an account is entitled to, so
  // each carries the actor, the reason and the before/after plan row. They are
  // the only write path to the entitlement tables (workplan §4.12, WC-7).
  // Those written against an account (entity 'business_os_account_plan') are
  // hidden from that account's owner (BD-26, lib/audit/ownerVisibility.ts).
  BOS_ENTITLEMENT_PLAN_ROW_ENSURED: 'BOS_ENTITLEMENT_PLAN_ROW_ENSURED',
  BOS_ENTITLEMENT_COHORT_SET: 'BOS_ENTITLEMENT_COHORT_SET',
  BOS_ENTITLEMENT_EXPIRY_SET: 'BOS_ENTITLEMENT_EXPIRY_SET',
  BOS_ENTITLEMENT_TIER_ASSIGNED: 'BOS_ENTITLEMENT_TIER_ASSIGNED',
  BOS_ENTITLEMENT_OVERRIDE_ADDED: 'BOS_ENTITLEMENT_OVERRIDE_ADDED',
  BOS_ENTITLEMENT_OVERRIDE_ENDED: 'BOS_ENTITLEMENT_OVERRIDE_ENDED',
  // A-3: wipe and recreate the plan state. The entry carries the account's
  // before-state, including every override that was ENDED by the reset — M-2
  // makes the RPC end them (`ended_at`, `ended_by_admin_id`, `ended_reason`)
  // rather than delete any, so the rows are still there; this is the
  // before-state in one place rather than the last copy of it.
  BOS_ENTITLEMENT_PLAN_STATE_RESET: 'BOS_ENTITLEMENT_PLAN_STATE_RESET',
  // R2-1: the multi-account launch operation. Slice 1 ships the dry run.
  BOS_ENTITLEMENT_LAUNCH_DRY_RUN: 'BOS_ENTITLEMENT_LAUNCH_DRY_RUN',
  // Credit deduction slice 11b: an admin gave extra credits to an account, or
  // took credits back out of one of its credit lots. Entity type
  // 'business_os_credit_lot', id = the lot id. The details carry the reason, the
  // credits, the lot's source and the idempotency key; the changes carry the
  // account's extra credits before / after (read before the write, labelled
  // `extraCreditsBasis: 'read_before_write'`) and, for a reduction, the lot's
  // remaining before / after as the reversal function returned them under its
  // lock. A replay of the same request writes no entry (S11-CR-2): the lot or
  // draw row is itself the append-only record. Hidden from the account's owner
  // (BD-26, lib/audit/ownerVisibility.ts): the reason is internal.
  BOS_CREDIT_LOT_GRANTED: 'BOS_CREDIT_LOT_GRANTED',
  BOS_CREDIT_LOT_REDUCED: 'BOS_CREDIT_LOT_REDUCED',
  // TEST ONLY (slice TC-1): an admin took N plan credits from an account on the
  // /test-business-os harness, as one test charge on the credit ledger. Written
  // only by POST /api/admin/business-os/test/take-credits, after the RPC
  // answers `recorded: true`, then flushed (WC-7). Entity type
  // 'business_os_credit_period' (operator-only, BD-26), id = the account. Remove
  // with the harness tab.
  BOS_TEST_CREDITS_TAKEN: 'BOS_TEST_CREDITS_TAKEN',
  // Credit deduction slice 8b: a recorded AI charge took the account's shown
  // percentage of PLAN credits left from at or above the low line (10) to
  // below it. Written only by lib/business-os/credits/creditLowLine.ts, with
  // `logAndFlush`. Entity type 'business_os_credit_period', id = the account.
  // The details carry the period key and kind, the plan allowance, the shown
  // percentage before / after, the line and the crossing action's id, type and
  // trigger; never owner text, tokens or dollars. "Once per period" is derived,
  // not stored (KI-21, KI-22): count distinct (account, periodStart).
  BOS_CREDIT_LOW_LINE_CROSSED: 'BOS_CREDIT_LOW_LINE_CROSSED',
  // Credits boost slice 3: an owner started a boost purchase (a reservation
  // under the cap and a Stripe checkout session attached to it). Written only
  // by POST /api/business-os/credits/boost/checkout, then flushed (WC-7).
  // Entity type 'business_os_boost_purchase', id = the purchase id. The details
  // carry the package id and version, the price in minor units, the currency
  // and the Stripe mode; never the client secret, the session id or the email.
  BOS_BOOST_CHECKOUT_STARTED: 'BOS_BOOST_CHECKOUT_STARTED',
  // Credits boost slice 4a: written by the Stripe webhook's boost handler, then
  // flushed (bounded). Entity type 'business_os_boost_purchase', id = the
  // purchase id, user = the purchase row's account (never the event's).
  //   CREDITED: a paid boost became one credit lot (FR-17): package, version,
  //     credits, price, currency, lot id, the payment intent id, the mode.
  //   PAYMENT_FAILED: a delayed payment method failed (the row moved to failed).
  //   FLAGGED: a boost payment needs a person: a mismatch, a paid session that
  //     cannot be credited, a disallowed move, a deterministic failure. Details
  //     are codes only; the owner sees a neutral label (SA C-5).
  BOS_BOOST_CREDITED: 'BOS_BOOST_CREDITED',
  BOS_BOOST_PAYMENT_FAILED: 'BOS_BOOST_PAYMENT_FAILED',
  BOS_BOOST_FLAGGED: 'BOS_BOOST_FLAGGED',
  // Credits boost slice 4b.1: Stripe reported a refund or a dispute on a boost
  // payment and it was recorded on the purchase (FR-35). Written by the webhook
  // against the purchase (owner-visible entity; the owner sees a neutral label
  // and no details, SA Q-4). Details: kind (refund | dispute), the event, the
  // target and previous status, the cumulative refunded amount for a refund.
  BOS_BOOST_PAYMENT_REVERSED: 'BOS_BOOST_PAYMENT_REVERSED',
  // Credits boost slice 4b.2: an admin ran the boost reconcile pass now
  // (POST /api/admin/business-os/credits/boost/reconcile). One write-ahead row
  // per press, flushed before the pass runs. SA C-7: written against an admin /
  // system entity ('system', id = the run id the route generates, the admin as
  // user and actor), NEVER against a purchase, so it reaches no owner's audit.
  // Details: the run id and the correlation id; never an account or a payment.
  BOS_BOOST_RECONCILE_TRIGGERED: 'BOS_BOOST_RECONCILE_TRIGGERED',
  // Plan payments P-8b.3c: an admin ran the PLAN reconcile pass now
  // (POST /api/admin/business-os/billing/reconcile). One write-ahead row per
  // press, flushed before the pass runs, as the boost one above: written
  // against a system entity ('system', id = the run id the route generates,
  // the admin as user and actor), never against an account or a subscription.
  // Details: the run id and the correlation id only (SA P3-SA-8).
  BOS_BILLING_RECONCILE_TRIGGERED: 'BOS_BILLING_RECONCILE_TRIGGERED',
  // Credits boost slice 6b: an admin set or ended ONE account's spending limit
  // for top-ups (FR-22), through the entitlements admin route (set_boost_cap /
  // end_boost_cap). Entity 'business_os_account_plan' (operator-only, BD-26),
  // id = the account; the admin as actor. Changes: the limit before and after
  // (minor units, default or override); details: the reason, the window, the
  // override ids. Never written for a repeated identical set (SA C-2).
  BOS_BOOST_CAP_OVERRIDE_SET: 'BOS_BOOST_CAP_OVERRIDE_SET',
  BOS_BOOST_CAP_OVERRIDE_ENDED: 'BOS_BOOST_CAP_OVERRIDE_ENDED',

  // ==========================================
  // BUSINESS OS INVITES (admin-only, server-written)
  // ==========================================
  // Invite-only signup, Slice 0. Entity type 'business_os_invite', id = the
  // invite id. The details carry the grant, the expiry and the admin's reason,
  // never the token, its hash or the invited email (C-3). The durable record is
  // the invite row itself (issuer, timestamps, revoke reason); these entries are
  // the investigation trail on top of it.
  BOS_INVITE_CREATED: 'BOS_INVITE_CREATED',
  BOS_INVITE_REVOKED: 'BOS_INVITE_REVOKED',
  // Slice 1a (FR-8a): an invite was opened and its email already had an
  // account. Anonymous actor; written once per invite (the row's
  // `opened_by_existing_account_at` stamp decides). Nothing was burned or
  // changed, and no session was created.
  BOS_INVITE_OPENED_BY_EXISTING_ACCOUNT: 'BOS_INVITE_OPENED_BY_EXISTING_ACCOUNT',
  // Slice 1b: a champion signed up from an invite. REDEEMED and PLAN_PROVISIONED
  // are written together, after the finalise function succeeded (actor = the new
  // account). REFUSED is a terminal refusal (an email that already has an
  // account at account creation, or the code attempts used up). INCOMPLETE is a
  // signup that stopped halfway with its claim kept (FR-12a, SA D-2): its details
  // repeat the invite row's failure record, never an email, token, code or
  // password.
  BOS_INVITE_REDEEMED: 'BOS_INVITE_REDEEMED',
  BOS_INVITE_PLAN_PROVISIONED: 'BOS_INVITE_PLAN_PROVISIONED',
  BOS_INVITE_REDEMPTION_REFUSED: 'BOS_INVITE_REDEMPTION_REFUSED',
  BOS_INVITE_REDEMPTION_INCOMPLETE: 'BOS_INVITE_REDEMPTION_INCOMPLETE',
  // Slice 2a: the invitation email of a create. Actor = the admin (SA R-8).
  // SENT carries the provider and, from Resend, its message id; NOT_SENT the
  // reason class (`sender_not_configured` or `transport_failed`). Never the
  // invitee email, the link, the token, its hash or a provider's error text.
  BOS_INVITE_EMAIL_SENT: 'BOS_INVITE_EMAIL_SENT',
  BOS_INVITE_EMAIL_NOT_SENT: 'BOS_INVITE_EMAIL_NOT_SENT',
  // N-1: the issuer of an accepted invite (the champion, or the one admin who
  // issued it) was, or was not, emailed. A system event: no owner (userId and
  // actorId null, SA Q-4), so it appears in neither person's own audit view;
  // the recipient's account id, the status, the language and the reason class
  // are in the details. Never an email address of anyone.
  // Plan payments P-5b.1 (N-2, SA S5-4, Q-1): the same two events, with
  // `details.event = 'subscribed'`, when a friend pays their first invoice; the
  // same no-owner shape, never on the lineage entity (N-6).
  BOS_INVITE_INVITER_NOTIFIED: 'BOS_INVITE_INVITER_NOTIFIED',
  BOS_INVITE_INVITER_NOT_NOTIFIED: 'BOS_INVITE_INVITER_NOT_NOTIFIED',
  // Slice 5a (F5a-13): a champion's friend invites. Actor = the champion
  // account. CREATED carries the language; REVOKED nothing beyond the invite
  // id; REFUSED the reason class only (`own_email`, `allowance_reached`,
  // `daily_limit`, `already_invited`). `not_eligible` is logged, never audited
  // (Slice 5b, N-4: any signed-in account can trigger it). Never the friend's
  // email, the note, the link, the token or its hash. The email outcome reuses
  // BOS_INVITE_EMAIL_SENT / BOS_INVITE_EMAIL_NOT_SENT with the champion as actor.
  BOS_FRIEND_INVITE_CREATED: 'BOS_FRIEND_INVITE_CREATED',
  BOS_FRIEND_INVITE_REVOKED: 'BOS_FRIEND_INVITE_REVOKED',
  BOS_FRIEND_INVITE_REFUSED: 'BOS_FRIEND_INVITE_REFUSED',

  // ==========================================
  // BUSINESS OS ISSUE REPORTS (owner-written)
  // ==========================================
  // Issue reporting slice 1.2b (requirement CR-8, SR-6; SA Q1): the
  // requirement's dotted `issue_report.*` names are written BOS_ISSUE_REPORT_*
  // here. SUBMITTED: an owner stored a problem report through
  // POST /api/business-os/issue-reports. Entity type 'issue_report', id = the
  // report id. Details carry the reference, the category hint, the area and the
  // environment only: never the message, the page, an email or a header. The
  // later events (emailed, triaged, ...) arrive with the slices that write them.
  BOS_ISSUE_REPORT_SUBMITTED: 'BOS_ISSUE_REPORT_SUBMITTED',
  // Issue reporting slice 1.3c (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
  // §17; requirement CR-8; SA RC-9): written by the outbox drain
  // (lib/business-os/issue-reports/issueReportOutboxDrain.ts), server-side, with
  // the outbox row's own user_id. Entity type 'issue_report', id = the report id.
  // EMAILED: the support email of a report was sent to the support mailbox.
  // EMAIL_FAILED: its outbox row became `failed` (dead letter or a final
  // refusal). Details on both: { reference, outbox_id, kind, attempts } and
  // nothing else. Never the message, the page, an email address, a subject or a
  // delivery code: the owner read path returns rows as stored, so a code would
  // reach the owner (RC-9); the code stays on the outbox row for admins.
  BOS_ISSUE_REPORT_EMAILED: 'BOS_ISSUE_REPORT_EMAILED',
  BOS_ISSUE_REPORT_EMAIL_FAILED: 'BOS_ISSUE_REPORT_EMAIL_FAILED',
  // Issue reporting slice 1.4b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md
  // §11, D-8; requirement CR-8; SA Q-S3: new events, not EMAILED with a kind):
  // written by the same drain, the same way, for the customer's "We got it"
  // acknowledgement. ACKNOWLEDGED: the acknowledgement was sent to the
  // account's own email. ACKNOWLEDGEMENT_FAILED: its outbox row became
  // `failed` (dead letter or a final refusal). Details on both:
  // { reference, outbox_id, kind, attempts } and nothing else, never a delivery
  // code (RC-9). A skipped acknowledgement (no email, closed account, not on
  // the allow-list) is not audited (SA Q-S5); the row keeps the reason.
  BOS_ISSUE_REPORT_ACKNOWLEDGED: 'BOS_ISSUE_REPORT_ACKNOWLEDGED',
  BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED: 'BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED',
  // Issue reporting user side (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
  // D-20, F.6, F.8; SA RC-8; requirement CR-8). Entity type 'issue_report', id = the
  // report id, details { reference } and nothing else (no size, no hidden or drawn flag,
  // no path, never a signed URL). SCREENSHOT_ATTACHED: the owner's picture was stored
  // by POST /api/business-os/issue-reports/[reference]/screenshot (user_id = the owner).
  // SCREENSHOT_DELETED: an admin deleted it through deleteIssueReportScreenshot. Since the
  // admin side (SA RC-5): entity type 'issue_report_admin' (owner-hidden), user_id = the
  // owner, actor = the admin.
  BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED: 'BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED',
  BOS_ISSUE_REPORT_SCREENSHOT_DELETED: 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED',
  // Issue reporting admin side (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
  // D-11; SA RC-5; requirement RC-R7 f, CR-8). A person on duty changed a report's status
  // or category on /admin/issue-reports. Entity type 'issue_report_admin' (owner-hidden,
  // migration 20261163), id = the report id; user_id = the report's owner (read on the
  // server), actor = the admin. Details { reference, from, to, category, reason } only.
  BOS_ISSUE_REPORT_STATUS_CHANGED: 'BOS_ISSUE_REPORT_STATUS_CHANGED',
  // Learning Loop Phase A slice 7 (A2, requirement section on audit): a client
  // message the pre-send gate HELD for the owner's OK, and what became of it.
  // RELEASED: the owner pressed Send and it went. RELEASED_EDITED: Edit and
  // send, with her note. REJECTED: Don't send. EXPIRED: three days with no
  // answer, nothing sent (D-4), written by the lead-response cron with the
  // held row's own user_id. Entity: the decision's own entity (the invoice or
  // the proposal), id = its id. Details: { decision_id, job_id, sender,
  // reasons } and nothing else: never the message, a note or an address.
  // Non-blocking at every call site.
  BOS_HELD_SEND_RELEASED: 'BOS_HELD_SEND_RELEASED',
  BOS_HELD_SEND_RELEASED_EDITED: 'BOS_HELD_SEND_RELEASED_EDITED',
  BOS_HELD_SEND_REJECTED: 'BOS_HELD_SEND_REJECTED',
  BOS_HELD_SEND_EXPIRED: 'BOS_HELD_SEND_EXPIRED',
  // Learning Loop Phase B, G-1 (SA ruling SB-6): an email enquiry alert to the
  // owner that was NOT sent, one row per run of alertOwnerOfEmailEnquiry that
  // did not alert, so the admin "lead alert reach" measure can tell a
  // legitimate skip from a miss. Entity: crm_contact, id = the contact only
  // when it was read as this business's (null for no_contact and
  // access_denied, and for a throw before the ownership read). Details:
  // { reason } and nothing else: never a name, an address or the subject.
  // Non-blocking.
  BOS_LEAD_ALERT_NOT_SENT: 'BOS_LEAD_ALERT_NOT_SENT',
  // Learning Loop Phase B, slice B-5 (SA ruling SB-2): an advisor recommendation
  // type went quiet after a third Dismiss / Not now in a row (STARTED), and the
  // owner answered the one-time question (ANSWERED). Entity: 'settings' (quiet
  // is the owner's own display choice; there is no 'insight' entity type), id =
  // the owner's insight whose press started the spell (found first with
  // findById(insightId, userId)). Details: { recommendationType } and, for
  // ANSWERED, { answer }: never a title, a client name or an amount.
  // Non-blocking.
  BOS_ADVISOR_QUIET_STARTED: 'BOS_ADVISOR_QUIET_STARTED',
  BOS_ADVISOR_QUIET_ANSWERED: 'BOS_ADVISOR_QUIET_ANSWERED',
  // Learning Loop Phase B, slice B-6 (SB-2 undo, B1-R9): the owner pressed Show
  // again on a hidden kind of advice. Entity: 'settings', id null (the undo is
  // keyed on the type, not on an insight). Details: { recommendationType } only.
  // Written only when a quiet row actually changed: a second press on a type
  // already shown writes nothing. Non-blocking.
  BOS_ADVISOR_QUIET_UNDONE: 'BOS_ADVISOR_QUIET_UNDONE',

  // ==========================================
  // BUSINESS OS AUTOMATION AGENTS (owner-initiated)
  // ==========================================
  // Written by app/api/business-os/automation-agents/route.ts when an owner
  // changes their automation estate. All seven were string LITERALS at the call
  // site and absent from this registry, so anything reading the registry to
  // find out what an owner can do to their agents found nothing — which is the
  // one job a registry has.
  //
  // Entity type 'agent', id = the `agents` row. Details carry the automation id,
  // the cadence or interval where one was chosen, and the refusal reason where
  // the request was declined. Never a client name, an email, or a plugin token.
  //
  // INSTALLED is written only on a REAL install: re-pressing the button on an
  // already-installed automation is idempotent and audits nothing, because an
  // entry saying an owner installed something they already had is a false
  // record of a decision.
  BOS_AUTOMATION_AGENT_INSTALLED: 'AUTOMATION_AGENT_INSTALLED',
  BOS_AUTOMATION_AGENT_PAUSED: 'AUTOMATION_AGENT_PAUSED',
  BOS_AUTOMATION_AGENT_RESUMED: 'AUTOMATION_AGENT_RESUMED',
  BOS_AUTOMATION_AGENT_RESCHEDULED: 'AUTOMATION_AGENT_RESCHEDULED',
  BOS_AUTOMATION_AGENT_RECONFIGURED: 'AUTOMATION_AGENT_RECONFIGURED',
  BOS_AUTOMATION_AGENT_RUN_REQUESTED: 'AUTOMATION_AGENT_RUN_REQUESTED',
  BOS_AUTOMATION_AGENT_REMOVED: 'AUTOMATION_AGENT_REMOVED',

  // ==========================================
  // BUSINESS OS QUEUES (admin-only, server-written)
  // ==========================================
  // ADMIN_BOS_CLEANUP slice 7d: an admin pressed "Drain now" on one Business OS
  // queue (POST /api/admin/jobs-queues/drain). Entity type 'bos_queue', id = the
  // queue id. Written BEFORE the drain runs (a write-ahead record, SA W7D-1), so
  // a drain the platform kills at its time limit is still on record; hence
  // "STARTED", not "DRAINED". The details carry exactly the admin's reason, the
  // queue and the correlation id. The outcome, counts and duration are in the
  // response and the server log under the same correlation id, never here.
  BOS_QUEUE_DRAIN_STARTED: 'BOS_QUEUE_DRAIN_STARTED',
  // ADMIN_BOS_CLEANUP slice 7b: an admin cancelled ONE queue item
  // (POST /api/admin/jobs-queues/items/action). Entity type 'bos_queue_item',
  // id = the queue row's own id; written against the item's ACCOUNT (user_id)
  // with the admin as actor, and classified 'operator' so the owner never reads
  // the admin's reason (SA OP-2 option 1, migration 20261035). Written only
  // AFTER the compare-and-set won (OP-1): a refused or lost cancel writes
  // nothing. The details carry exactly the reason, the queue, the action, the
  // correlation id and the due anchor; never content, error text or a name.
  BOS_QUEUE_ITEM_CANCELLED: 'BOS_QUEUE_ITEM_CANCELLED',
  // ADMIN_BOS_CLEANUP slice 7c: an admin put ONE failed queue item back to
  // pending for exactly one more send attempt (POST
  // /api/admin/jobs-queues/items/action, action 'retry'). Same entity type,
  // account and actor rules as the cancel above ('bos_queue_item', owner-hidden
  // by migration 20261035). Written only AFTER the compare-and-set won; the
  // send itself happens later, through the queue's own claim. changes.after
  // carries the reminder's next sending-hours time (null on other queues); the
  // details carry exactly the reason, queue, action, correlation id and due anchor.
  BOS_QUEUE_ITEM_RETRIED: 'BOS_QUEUE_ITEM_RETRIED',

  // ==========================================
  // PLATFORM EXCHANGE RATES (admin-only, server-written)
  // ==========================================
  // Admin Exchange Rates slice 1a (SA-R9): an admin set ONE currency's rate to
  // USD (PATCH /api/admin/exchange-rates/[currencyCode], field 'rate'), or
  // switched ONE currency on or off (field 'enabled'). Entity type
  // 'exchange_rate', id = the currency code; user_id = actor = the admin.
  // Written with logAndFlush before the response (WC-7). Details are exactly
  // { currencyCode, field, oldValue, newValue }: rates as decimal strings, the
  // enabled flag as stored (a null old value stays null). A same-value save
  // ("confirmed for this month", SA-R7) records oldValue equal to newValue. No
  // amount is converted with any rate (D-5). The rate change is also
  // historised by the database trigger; the toggle is recorded only here.
  EXCHANGE_RATE_UPDATED: 'EXCHANGE_RATE_UPDATED',
  EXCHANGE_RATE_ENABLED_CHANGED: 'EXCHANGE_RATE_ENABLED_CHANGED',
  // Admin Exchange Rates slice 1e (SA §13.7 SQ-47): one entry per "Sync rates"
  // click that passed the admin gate and the body check, success or source
  // failure alike. It records what the ECB feed said; NOTHING is applied.
  EXCHANGE_RATE_SYNC_RUN: 'EXCHANGE_RATE_SYNC_RUN',
  // Admin Exchange Rates slice 1e (SA §13.8 SQ-50): an admin accepted (or
  // confirmed) a synced suggestion. Written INSTEAD of EXCHANGE_RATE_UPDATED
  // when the rate save carries `origin`; its details are a superset of that
  // event's (oldValue / newValue / unchanged, plus origin and the server gap).
  EXCHANGE_RATE_SUGGESTION_ACCEPTED: 'EXCHANGE_RATE_SUGGESTION_ACCEPTED',

  // ==========================================
  // CONTACT-FORM INBOX (admin-only, server-written)
  // ==========================================
  // An admin changed one contact-form message's status and/or notes
  // (PATCH /api/admin/messages/[id]). Entity type 'contact_message', id = the
  // message uuid; user_id = actor = the admin (the row has no owner account).
  // Written with logAndFlush after the update succeeded. changes.after carries
  // the new status when it changed; details are exactly { fields, correlationId }.
  // Never the sender's name, address, message text or the notes.
  CONTACT_MESSAGE_UPDATED: 'CONTACT_MESSAGE_UPDATED',
  // An admin deleted one contact-form message and its replies
  // (DELETE /api/admin/messages/[id]). Same entity and actor rules as above.
  // Written only when a row was deleted; details are exactly { correlationId }.
  CONTACT_MESSAGE_DELETED: 'CONTACT_MESSAGE_DELETED',

  // ==========================================
  // BUSINESS OS PLAN BILLING (owner-initiated, server-written)
  // ==========================================
  // Plan payments P-3a (AM-7, SA-P3): an owner opened a Business OS plan
  // checkout (POST /api/business-os/billing/plan/checkout) and the session was
  // recorded as the account's checkout lock. Entity type
  // 'business_os_billing_account', id = the ACCOUNT id (the billing record is
  // one row per account and Stripe mode; the mode is in the details). Written
  // with logAndFlush before the response (WC-7). Nothing is paid or assigned
  // yet: payment and the plan change are P-3b's events. Refusals are logged,
  // never audited (SA Q-9). Details: tier, lookup key, session id, livemode,
  // held, expiresAt, actor 'owner'; never the client secret or an email.
  BOS_BILLING_CHECKOUT_STARTED: 'BOS_BILLING_CHECKOUT_STARTED',
  // Plan payments P-3b (AM-7, SA-P3 c): a paid Business OS plan invoice was
  // applied by business_os_apply_plan_payment (status applied or recorded).
  // Written by recordPlanChange after the function, flushed before the 200,
  // with the platform actor and details.actor 'stripe_webhook' (SA Q-4), never
  // a null actor. Entity type 'business_os_account_plan', id = the account.
  // changes: the plan tier before and after. Details: invoice and
  // subscription ids, tier, amount, planWritten, anchorSet, livemode, event
  // id; never an email or a metadata value. A replay writes none. Registered
  // in P-3b.1; first written by the webhook handler in P-3b.2.
  BOS_BILLING_INVOICE_PAID: 'BOS_BILLING_INVOICE_PAID',
  // Plan payments P-3b: a Business OS plan payment was refused and recorded as
  // a mismatch_refused money history row (second subscription, subscription
  // held elsewhere, currency, metadata, customer or tier mismatch). Same writer,
  // actor and entity as BOS_BILLING_INVOICE_PAID. Details: refusal reason and
  // Stripe ids. Registered in P-3b.1; first written in P-3b.2.
  BOS_BILLING_PAYMENT_REFUSED: 'BOS_BILLING_PAYMENT_REFUSED',
  // Plan payments P-5a.1 (S5-4, P5-C7): business_os_apply_plan_payment stamped
  // the account's first payment on its lineage row (the paid time and the
  // invoice id) in the same transaction as a paid invoice above $0. For
  // a held friend this is what lifts the payment hold. Written ONCE per stamp,
  // only when the function reports out_first_payment_stamped, by
  // planPaymentApply through recordPlanChange as a companion of
  // BOS_BILLING_INVOICE_PAID under the same bounded flush. Platform actor and
  // details.actor 'stripe_webhook'. Entity type 'business_os_account_lineage',
  // id = the account. Details: invoice id, money history row id, lineage
  // source (null when it could not be read), livemode, event id; never an
  // email. A replay writes none.
  BOS_BILLING_FIRST_PAYMENT_STAMPED: 'BOS_BILLING_FIRST_PAYMENT_STAMPED',
  // Plan payments P-7b.1a (SA U-9, V-11): an owner confirmed an upgrade of a
  // paid plan (POST /api/business-os/billing/plan/upgrade) and the price swap
  // reached Stripe. Written ONCE per confirmed request, whatever the outcome
  // (upgraded, processing, action_required incl. a resumed 3-D Secure,
  // declined, or unknown when the write's answer was lost), with logAndFlush
  // before the response (WC-7). Entity type 'business_os_billing_account', id
  // = the ACCOUNT id. The plan itself changes later, from the webhook
  // (BOS_BILLING_INVOICE_PAID with billingReason). Refusals and previews are
  // logged, never audited. Details: from and to tier, lookup key, proration
  // date, outcome, resumed, invoice and subscription ids, livemode, actor
  // 'owner', correlation id; never the confirmation secret, an email or a
  // card detail.
  BOS_BILLING_UPGRADE_REQUESTED: 'BOS_BILLING_UPGRADE_REQUESTED',
  // Plan payments P-6a.1 (workplan §5.8, §5.11; SA C-5, C-10): TEST MODE ONLY.
  // An admin put an account's test-mode billing record on a fresh Stripe test
  // clock from /test-business-os, replacing its test-mode Stripe customer and
  // clearing the subscription mirror. Entity type 'business_os_account_plan'
  // (operator-visible), id = the ACCOUNT id; actor = the admin. Details: clock
  // id, new and previous customer ids, record path, livemode false, correlation
  // id. Logged and flushed before the response (WC-7).
  BOS_BILLING_TEST_CLOCK_ATTACHED: 'BOS_BILLING_TEST_CLOCK_ATTACHED',
  // Plan payments P-6a.2 (workplan §5.3, §5.11; SA C-10, U-10): a RENEWAL
  // payment of a Business OS plan failed (invoice.payment_failed with
  // billing_reason subscription_cycle). Written once per new money history
  // row by planPaymentApply through recordPlanChange (bounded flush, PF-11);
  // never for an upgrade (U-10), never for a replay. Platform actor and
  // details.actor 'stripe_webhook'. Entity type 'business_os_account_plan',
  // id = the account. Details: invoice and subscription ids, Stripe's attempt
  // count, billing reason, livemode, event id, money history row id. Written
  // BEFORE the billing record write (so a thrown write cannot lose it), so it
  // does not say what that write did: the bos_billing_renewal_failure_counted
  // log line does. Never the hosted invoice URL, an email or a card.
  BOS_BILLING_PAYMENT_FAILED: 'BOS_BILLING_PAYMENT_FAILED',
  // Plan payments P-6a.2 (§5.4): a RENEWAL payment needs the owner's bank
  // authentication (3-D Secure, invoice.payment_action_required with
  // billing_reason subscription_cycle). Same writer, actor, entity and rules as
  // BOS_BILLING_PAYMENT_FAILED. The hosted invoice URL is NEVER in the details.
  BOS_BILLING_PAYMENT_ACTION_REQUIRED: 'BOS_BILLING_PAYMENT_ACTION_REQUIRED',
  // Plan payments P-6a.2 (§5.5; SA C-4): Stripe ended a Business OS plan
  // subscription (customer.subscription.deleted, once per subscription).
  // Written by planSubscriptionMirror through recordPlanChange, only when the
  // subscription_ended money history row is new. Platform actor. Entity type
  // 'business_os_account_plan', id = the account. Details: subscription id,
  // Stripe's cancellation reason when given (payment_failed or
  // cancellation_requested), livemode, event id, money history row id.
  BOS_BILLING_SUBSCRIPTION_ENDED: 'BOS_BILLING_SUBSCRIPTION_ENDED',
  // Plan payments P-7a.1 (workplan §4.2, §4.9; AM-7): an owner set their plan
  // subscription to cancel at the period end, from Settings → Plan. Written by
  // the cancel route once per request that reached the Stripe write (outcome
  // 'cancelled', or 'unknown' when Stripe's answer was lost), with logAndFlush
  // before the response (WC-7). Never for a refusal or an 'unchanged' answer.
  // Entity type 'business_os_billing_account', id = the ACCOUNT id; actor =
  // the owner. Details: subscription id, endsOn, livemode, mode 'period_end'
  // (P-7a.4 adds 'immediate'), outcome, actor 'owner', correlation id. Nothing
  // is refunded and the plan row is not written: access follows paid-through.
  // D2 / SX-1 (SA Q-4): also `reasonCode`, a planLeaveReasons.ts code or null,
  // never a label or free text. P-7a.4's immediate cancel carries it too (W-6).
  // P-7a.4 (TQ-12, SA C-11): a cancel while a renewal is failing at Stripe ends
  // the subscription NOW: same key, mode 'immediate', endsOn = when it ended,
  // plus invoicesVoided / invoicesLeftOpen (null = could not tell, alerted).
  BOS_BILLING_SUBSCRIPTION_CANCELLED: 'BOS_BILLING_SUBSCRIPTION_CANCELLED',
  // Plan payments P-7a.1: an owner removed a pending cancellation before the
  // period end (reactivate). Same writer rules, entity and actor as
  // BOS_BILLING_SUBSCRIPTION_CANCELLED. Details: subscription id, renewsOn,
  // livemode, outcome, actor 'owner', correlation id. Nothing is charged now.
  BOS_BILLING_SUBSCRIPTION_REACTIVATED: 'BOS_BILLING_SUBSCRIPTION_REACTIVATED',

  // ==========================================
  // ADMIN ARCHIVING (admin-only, server-written)
  // ==========================================
  // One entry when a run starts and one when it ends. A run that stops at its
  // time budget (`partial`) writes nothing: it has not ended, and Continue
  // finishes it (condition C-9f). Entity type 'archive_run', id = the run id.
  ARCHIVE_RUN_STARTED: 'ARCHIVE_RUN_STARTED',
  ARCHIVE_RUN_COMPLETED: 'ARCHIVE_RUN_COMPLETED',
  ARCHIVE_RUN_FAILED: 'ARCHIVE_RUN_FAILED',

  // ==========================================
  // AIS (AGENT INTENSITY SYSTEM) EVENTS
  // ==========================================
  AIS_SCORE_CALCULATED: 'AIS_SCORE_CALCULATED', // Initial calculation
  AIS_SCORE_UPDATED: 'AIS_SCORE_UPDATED', // Score changed due to new executions
  AIS_SCORE_RECALCULATED: 'AIS_SCORE_RECALCULATED', // Manual refresh
  AIS_NORMALIZATION_REFRESH_STARTED: 'AIS_NORMALIZATION_REFRESH_STARTED', // Admin updates ranges
  AIS_NORMALIZATION_REFRESH_COMPLETED: 'AIS_NORMALIZATION_REFRESH_COMPLETED', // Ranges updated
  AIS_SCORES_BULK_RECALCULATED: 'AIS_SCORES_BULK_RECALCULATED', // All agents recalculated
  AIS_MODE_SWITCHED: 'AIS_MODE_SWITCHED', // Switched between best_practice/dynamic mode
  AIS_THRESHOLD_UPDATED: 'AIS_THRESHOLD_UPDATED', // Min executions threshold changed

  // ==========================================
  // REWARD CONFIGURATION EVENTS
  // ==========================================
  REWARD_CONFIG_CREATED: 'REWARD_CONFIG_CREATED',
  REWARD_CONFIG_UPDATED: 'REWARD_CONFIG_UPDATED',
  REWARD_CONFIG_DELETED: 'REWARD_CONFIG_DELETED',
  REWARD_CONFIG_TOGGLED: 'REWARD_CONFIG_TOGGLED', // Active/inactive toggle

  // ==========================================
  // SYSTEM CONFIGURATION EVENTS
  // ==========================================
  ROUTING_CONFIG_UPDATED: 'ROUTING_CONFIG_UPDATED', // Intelligent routing settings
  // Historic: the five AI_PRICING_* events below are no longer emitted since AI model
  // price review slice 6 removed Sync and the single-row edit. They stay registered so
  // existing audit rows keep their label and severity (SA D-4).
  AI_PRICING_CREATED: 'AI_PRICING_CREATED',
  AI_PRICING_UPDATED: 'AI_PRICING_UPDATED',
  AI_PRICING_DELETED: 'AI_PRICING_DELETED',
  AI_PRICING_SYNCED: 'AI_PRICING_SYNCED', // Sync copied a built-in list from the code; it never contacted a provider
  AI_PRICING_ZERO_SET: 'AI_PRICING_ZERO_SET', // A price was saved as $0 — usage of that model is billed at nothing
  // AI model price review slice 3: an admin recorded a provider's new price by hand. It is
  // PENDING only (ai_price_proposal_lines) and changes no charge until someone applies it.
  AI_PRICE_MANUAL_ENTRY: 'AI_PRICE_MANUAL_ENTRY',
  // AI model price review slice 5: an admin pressed "Check provider prices". The
  // fetched prices are PENDING only and change no charge until someone applies them.
  AI_PRICE_FETCH_RUN: 'AI_PRICE_FETCH_RUN',
  // AI model price review slice 8: an admin applied a pending price. One entry per line;
  // the charge for that model changes on every server within 1 hour (MP-FR-9).
  AI_PRICING_APPLIED_LINE: 'AI_PRICING_APPLIED_LINE',
  // Slice 8: an admin dismissed a pending price, with a reason. No charge changes.
  AI_PRICE_LINE_DISMISSED: 'AI_PRICE_LINE_DISMISSED',
  // Slice 8: an admin marked the margin review of one Apply done, with a note (MP-FR-14).
  AI_PRICE_MARGIN_REVIEW_DONE: 'AI_PRICE_MARGIN_REVIEW_DONE',

  // ==========================================
  // MEMORY SYSTEM EVENTS
  // ==========================================
  MEMORY_CREATED: 'MEMORY_CREATED', // New memory record saved
  MEMORY_SUMMARIZATION_STARTED: 'MEMORY_SUMMARIZATION_STARTED', // LLM summarization began
  MEMORY_SUMMARIZATION_COMPLETED: 'MEMORY_SUMMARIZATION_COMPLETED', // Summary saved
  MEMORY_SUMMARIZATION_FAILED: 'MEMORY_SUMMARIZATION_FAILED', // Summarization error
  MEMORY_INJECTED: 'MEMORY_INJECTED', // Memory context injected into execution
  MEMORY_EMBEDDING_GENERATED: 'MEMORY_EMBEDDING_GENERATED', // Vector embedding created
  MEMORY_CONSOLIDATED: 'MEMORY_CONSOLIDATED', // Multiple memories merged
  MEMORY_DELETED: 'MEMORY_DELETED', // Memory removed (retention policy)
  MEMORY_CONFIG_UPDATED: 'MEMORY_CONFIG_UPDATED', // Memory system config changed
  MEMORY_SENTIMENT_DETECTED: 'MEMORY_SENTIMENT_DETECTED', // Sentiment classification
  MEMORY_PATTERN_DETECTED: 'MEMORY_PATTERN_DETECTED', // Recurring pattern identified
  MEMORY_ALERT_TRIGGERED: 'MEMORY_ALERT_TRIGGERED', // Negative sentiment alert

  // User Memory Events (cross-agent preferences)
  USER_MEMORY_EXTRACTED: 'USER_MEMORY_EXTRACTED', // User preference extracted from conversation
  USER_MEMORY_SAVED: 'USER_MEMORY_SAVED', // User preference saved to database
  USER_MEMORY_UPDATED: 'USER_MEMORY_UPDATED', // User preference updated
  USER_MEMORY_INJECTED: 'USER_MEMORY_INJECTED', // User context injected into execution

  // ==========================================
  // WORKFLOW PILOT EVENTS
  // ==========================================
  PILOT_EXECUTION_STARTED: 'PILOT_EXECUTION_STARTED', // Workflow execution began
  PILOT_EXECUTION_COMPLETED: 'PILOT_EXECUTION_COMPLETED', // Workflow completed successfully
  PILOT_EXECUTION_FAILED: 'PILOT_EXECUTION_FAILED', // Workflow failed
  PILOT_EXECUTION_PAUSED: 'PILOT_EXECUTION_PAUSED', // Workflow paused
  PILOT_EXECUTION_RESUMED: 'PILOT_EXECUTION_RESUMED', // Workflow resumed
  PILOT_EXECUTION_CANCELLED: 'PILOT_EXECUTION_CANCELLED', // Workflow cancelled
  PILOT_STEP_EXECUTED: 'PILOT_STEP_EXECUTED', // Individual step executed
  PILOT_STEP_FAILED: 'PILOT_STEP_FAILED', // Individual step failed
  PILOT_STEP_RETRIED: 'PILOT_STEP_RETRIED', // Step retried after failure
  PILOT_DISABLED: 'PILOT_DISABLED', // Pilot disabled - execution blocked
  PILOT_CONFIG_UPDATED: 'PILOT_CONFIG_UPDATED', // Pilot settings changed
  ORCHESTRATION_CONFIG_UPDATED: 'ORCHESTRATION_CONFIG_UPDATED', // One /admin/orchestration-config key changed (before → after)
  PILOT_STRUCTURAL_REPAIR_APPLIED: 'PILOT_STRUCTURAL_REPAIR_APPLIED', // Pre-execution auto-repair fired — indicates a generator bug

  // Subscription and boost-pack billing (the Stripe routes)
  SUBSCRIPTION_CHECKOUT_INITIATED: 'SUBSCRIPTION_CHECKOUT_INITIATED',
  BOOST_PACK_CHECKOUT_INITIATED: 'BOOST_PACK_CHECKOUT_INITIATED',
  SUBSCRIPTION_CANCELED: 'SUBSCRIPTION_CANCELED',
  SUBSCRIPTION_REACTIVATED: 'SUBSCRIPTION_REACTIVATED',
  CUSTOMER_PORTAL_ACCESSED: 'CUSTOMER_PORTAL_ACCESSED',
  // One-time free-tier grant at onboarding (S-6 fix). Written only on an actual grant.
  FREE_TIER_ALLOCATED: 'FREE_TIER_ALLOCATED',

  // Business OS money
  PAYMENT_REFUNDED: 'PAYMENT_REFUNDED',
  PAYMENT_BLOCK_EXECUTED: 'PAYMENT_BLOCK_EXECUTED',
  INVOICE_MARKED_PAID: 'INVOICE_MARKED_PAID',
  PAYMENT_PLAN_CANCELLED: 'PAYMENT_PLAN_CANCELLED',

  // Per-Step Intelligent Routing events
  PILOT_ROUTING_DECISION: 'PILOT_ROUTING_DECISION', // Model selected for step
  PILOT_ROUTING_ENABLED: 'PILOT_ROUTING_ENABLED', // Per-step routing enabled
  PILOT_ROUTING_DISABLED: 'PILOT_ROUTING_DISABLED', // Per-step routing disabled
  PILOT_ROUTING_CONFIG_UPDATED: 'PILOT_ROUTING_CONFIG_UPDATED', // Routing config changed

  // Workflow Generation events
  WORKFLOW_GENERATED: 'WORKFLOW_GENERATED', // Workflow generated successfully
  WORKFLOW_GENERATION_FALLBACK: 'WORKFLOW_GENERATION_FALLBACK', // Fallback to secondary orchestrator

  // Human-in-the-Loop Approval Events (Phase 6)
  APPROVAL_REQUESTED: 'APPROVAL_REQUESTED', // Approval request created
  APPROVAL_APPROVED: 'APPROVAL_APPROVED', // User approved request
  APPROVAL_REJECTED: 'APPROVAL_REJECTED', // User rejected request
  APPROVAL_TIMEOUT: 'APPROVAL_TIMEOUT', // Approval timed out
  APPROVAL_ESCALATED: 'APPROVAL_ESCALATED', // Approval escalated to higher authority
  APPROVAL_DELEGATED: 'APPROVAL_DELEGATED', // Approval delegated to another user

  // ==========================================
  // SECURITY EVENTS
  // ==========================================
  SECURITY_BREACH_DETECTED: 'SECURITY_BREACH_DETECTED',
  SECURITY_ANOMALY_DETECTED: 'SECURITY_ANOMALY_DETECTED',
  SECURITY_RATE_LIMIT_EXCEEDED: 'SECURITY_RATE_LIMIT_EXCEEDED',
  SECURITY_UNAUTHORIZED_ACCESS: 'SECURITY_UNAUTHORIZED_ACCESS',
} as const;

// Type-safe event names
export type AuditEvent = typeof AUDIT_EVENTS[keyof typeof AUDIT_EVENTS];

/**
 * Metadata for each event type
 * Defines default severity and compliance requirements
 */
export const EVENT_METADATA: Record<string, EventMetadata> = {
  // Agent events - mostly info
  [AUDIT_EVENTS.AGENT_CREATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'New agent created',
  },
  [AUDIT_EVENTS.AGENT_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent configuration updated',
  },
  [AUDIT_EVENTS.AGENT_DELETED]: {
    severity: 'critical',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'Agent permanently deleted',
  },
  [AUDIT_EVENTS.AGENT_SCHEDULE_CHANGED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Agent schedule modified',
  },
  [AUDIT_EVENTS.AGENT_CONFIG_SAVED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent input configuration saved or updated',
  },
  [AUDIT_EVENTS.EFFORT_ESTIMATE_GENERATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Effort Estimator generated/overwrote agent_config.roi_estimate',
  },
  [AUDIT_EVENTS.AGENT_CALIBRATION_FIELD_CORRECTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Calibration rewrote a stored workflow field name to the plugin\'s real spelling (Item 7 in-place field-fidelity correction)',
  },
  [AUDIT_EVENTS.AGENT_EXECUTED]: {
    // No complianceFlags on purpose: this event has always been written through
    // the getEventMetadata() fallback (severity 'info', no flags), and metadata
    // is what decides both when the caller does not pass them.
    severity: 'info',
    description: 'Agent executed',
  },
  [AUDIT_EVENTS.AGENT_RUN_STARTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent execution started',
  },
  [AUDIT_EVENTS.AGENT_RUN_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent execution completed successfully',
  },
  [AUDIT_EVENTS.AGENT_RUN_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Agent execution failed',
  },

  // Agent Generation events
  [AUDIT_EVENTS.AGENT_GENERATION_STARTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent generation process started',
  },
  [AUDIT_EVENTS.AGENT_GENERATION_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent generation completed successfully',
  },
  [AUDIT_EVENTS.AGENT_GENERATION_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Agent generation failed',
  },

  // AgentKit events
  [AUDIT_EVENTS.AGENTKIT_EXECUTION_STARTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AgentKit execution started',
  },
  [AUDIT_EVENTS.AGENTKIT_EXECUTION_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AgentKit execution completed successfully',
  },
  [AUDIT_EVENTS.AGENTKIT_EXECUTION_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AgentKit execution failed',
  },
  [AUDIT_EVENTS.AGENTKIT_PLUGIN_CALLED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AgentKit called a plugin action',
  },
  [AUDIT_EVENTS.AGENTKIT_PLUGIN_SUCCESS]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AgentKit plugin action succeeded',
  },
  [AUDIT_EVENTS.AGENTKIT_PLUGIN_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AgentKit plugin action failed',
  },
  [AUDIT_EVENTS.AGENTKIT_ITERATION_COMPLETED]: {
    severity: 'info',
    description: 'AgentKit completed one iteration',
  },
  [AUDIT_EVENTS.AGENTKIT_MAX_ITERATIONS_REACHED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AgentKit reached maximum iteration limit',
  },
  [AUDIT_EVENTS.AGENTKIT_LOOP_DETECTED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'AgentKit detected infinite loop - execution stopped to prevent credit exhaustion',
  },
  [AUDIT_EVENTS.AGENTKIT_ITERATION_TOKEN_LIMIT_EXCEEDED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'AgentKit iteration exceeded token limit - execution stopped to prevent credit exhaustion',
  },
  [AUDIT_EVENTS.AGENTKIT_CIRCUIT_BREAKER_TRIGGERED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'AgentKit circuit breaker triggered - total execution tokens exceeded limit',
  },

  // User events - critical for security
  [AUDIT_EVENTS.USER_LOGIN]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'User logged in',
  },
  // Registered for Layer 3 step 0 (WC-12): the client write routes now take
  // severity and flags from here, so these carry exactly what the logout
  // buttons sent before.
  [AUDIT_EVENTS.USER_LOGOUT]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'User logged out',
  },
  // The V2 security tab sent severity 'medium', which the table's severity
  // CHECK rejects: every such row failed its whole batch and none was stored.
  // 'warning' is the valid level between the two it was presumably meant as.
  [AUDIT_EVENTS.USER_DATA_EXPORTED]: {
    severity: 'warning',
    complianceFlags: ['GDPR', 'CCPA'],
    description: 'User downloaded their own data from settings',
  },
  [AUDIT_EVENTS.USER_LOGIN_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Failed login attempt',
  },
  /*
   * A password change is RECORDED, not ALERTED (user decision, 2026-10-01).
   *
   * It was 'critical', which is the severity the admin Health "Critical audit
   * events" tile counts action-blind and the /monitoring page shows as a
   * security incident — so a customer following security advice raised an
   * operational alarm. Same reasoning as PAYMENT_REFUNDED (#157) and
   * PAYMENT_PLAN_CANCELLED (#160): the event is fully auditable and
   * compliance-flagged, it is simply not an incident.
   *
   * Compliance flags are UNCHANGED, and this registration is now the single
   * owner of both: /api/user/change-password used to pass severity 'warning'
   * and complianceFlags ['SOC2'] of its own, and both overrides are deleted.
   * That means future rows gain GDPR, which is correct for a credential change.
   *
   * Stored rows keep the severity they were written with: this is a
   * write-forward change, not a rewrite of a compliance table.
   *
   * Pinned by lib/audit/__tests__/passwordChangeSeverity.guard.test.ts.
   */
  [AUDIT_EVENTS.USER_PASSWORD_CHANGED]: {
    severity: 'warning',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'User password changed',
  },
  [AUDIT_EVENTS.USER_EMAIL_CHANGED]: {
    severity: 'critical',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'User email address changed',
  },
  [AUDIT_EVENTS.USER_TERMINATED]: {
    severity: 'critical',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'User account terminated',
  },
  [AUDIT_EVENTS.USER_ONBOARDING_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'User completed onboarding process',
  },
  [AUDIT_EVENTS.USER_ONBOARDING_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'User failed to complete onboarding',
  },

  // Settings events - Phase 1 focus
  [AUDIT_EVENTS.SETTINGS_PROFILE_UPDATED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'User profile settings updated',
  },
  [AUDIT_EVENTS.SETTINGS_PREFERENCES_UPDATED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'User preferences updated (timezone, language)',
  },
  [AUDIT_EVENTS.SETTINGS_CURRENCY_CHANGED]: {
    severity: 'info',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'User preferred currency changed',
  },
  [AUDIT_EVENTS.SETTINGS_NOTIFICATIONS_UPDATED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'Notification preferences updated',
  },
  /*
   * Changing your own security preferences is RECORDED, not ALERTED — the same
   * decision and the same reasoning as USER_PASSWORD_CHANGED above.
   *
   * Its only writer is the V1 settings Security tab, which posts a severity in
   * its body that the write route has always ignored (AuditWriteBodySchema
   * accepts `severity` and drops it), so this registration has always been the
   * only thing that decided. Flags unchanged; write-forward only.
   */
  [AUDIT_EVENTS.SETTINGS_SECURITY_UPDATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'Security settings modified',
  },
  [AUDIT_EVENTS.SETTINGS_API_KEY_CREATED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'New API key generated',
  },
  [AUDIT_EVENTS.SETTINGS_API_KEY_REVOKED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'API key revoked',
  },
  [AUDIT_EVENTS.SETTINGS_2FA_ENABLED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Two-factor authentication enabled',
  },
  [AUDIT_EVENTS.SETTINGS_2FA_DISABLED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Two-factor authentication disabled',
  },

  // Plugin events
  [AUDIT_EVENTS.PLUGIN_CONNECTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Plugin connected',
  },
  [AUDIT_EVENTS.PLUGIN_DISCONNECTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Plugin disconnected',
  },
  // Catalogued so it is visible in the admin filter: `getEventMetadata` falls
  // back to severity `info` with NO compliance flags for an unknown action, so
  // an uncatalogued refusal would be recorded and then never surface.
  [AUDIT_EVENTS.PLUGIN_AUTH_REFUSED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Plugin OAuth callback refused (identity did not come from the session)',
  },
  [AUDIT_EVENTS.PLUGIN_TESTER_EXECUTE]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Plugin action executed via the Form Tester (real side effects)',
  },

  // GDPR events - all critical
  [AUDIT_EVENTS.DATA_EXPORTED]: {
    severity: 'critical',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'User data exported (GDPR Article 20)',
  },
  // Data export DE-8a (SA Q-9, 2026-10-17). An owner's own export is routine,
  // so READY is info, not critical: critical feeds the Health "Critical audit
  // events" tile and the 7-year class, and an ordinary self-export must not
  // raise an operational alarm (as password changes and refunds, #157/#160).
  // An admin downloading a customer's data is the one rare, high-impact act:
  // critical (business call B-2, TL default 2026-10-17).
  [AUDIT_EVENTS.DATA_EXPORT_REQUESTED]: {
    severity: 'info',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'A data export was requested by the owner or an admin, for the modules chosen (the files arrive by email)',
  },
  // READY .. DOWNLOADED_BY_ADMIN: the ZIP export, retired in MX-3.1. Kept for
  // old rows; nothing writes them any more.
  [AUDIT_EVENTS.DATA_EXPORT_READY]: {
    severity: 'info',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'A data export finished and is ready to download for 3 days (GDPR Article 20)',
  },
  [AUDIT_EVENTS.DATA_EXPORT_FAILED]: {
    severity: 'warning',
    complianceFlags: ['GDPR'],
    description: 'A data export failed (too large, timed out or an error); it does not count against the daily limit',
  },
  [AUDIT_EVENTS.DATA_EXPORT_DOWNLOADED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'The owner downloaded their data export',
  },
  [AUDIT_EVENTS.DATA_EXPORT_EXPIRED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'A data export file was removed after its 3 days, or replaced by a newer export',
  },
  [AUDIT_EVENTS.DATA_EXPORT_DOWNLOADED_BY_ADMIN]: {
    severity: 'critical',
    complianceFlags: ['GDPR', 'SOC2'],
    description: "An admin downloaded a customer's data export",
  },
  // MX-3b (SA-P5): the data export worker. A module sent in full is an ordinary
  // self-export (info); a failed, too-large or interrupted module is a warning,
  // as DATA_EXPORT_FAILED.
  [AUDIT_EVENTS.DATA_EXPORT_MODULE_SENT]: {
    severity: 'info',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'One module of a data export was emailed to the owner in full (every part accepted by the mail provider)',
  },
  [AUDIT_EVENTS.DATA_EXPORT_MODULE_FAILED]: {
    severity: 'warning',
    complianceFlags: ['GDPR'],
    description: 'One module of a data export failed, was too large, or was interrupted while sending; the owner was sent a notice',
  },
  [AUDIT_EVENTS.DATA_DELETED]: {
    severity: 'critical',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'User data deleted (GDPR Article 17)',
  },
  [AUDIT_EVENTS.BUSINESS_DATA_PURGED]: {
    severity: 'critical',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'Business data reset or purged (irreversible; pre-purge snapshot recorded)',
  },
  // Layer 3. Severity comes only from here (the emitter never passes one), and
  // neither is critical: these are kept for the default retention, not seven years.
  [AUDIT_EVENTS.BUSINESS_AI_ACTION_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS AI action completed (its LLM calls summarised)',
  },
  [AUDIT_EVENTS.BUSINESS_AI_ACTION_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A Business OS AI action failed after making at least one LLM call',
  },
  // Admin Archiving. Moving audit rows out of the live table is a change to what
  // the audit trail shows, so start and completion are warnings; a failed batch
  // is critical because an admin has to act on it (Continue).
  [AUDIT_EVENTS.ARCHIVE_RUN_STARTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin started an archive run (source, retention and cutoff recorded)',
  },
  [AUDIT_EVENTS.ARCHIVE_RUN_COMPLETED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An archive run finished: every row before its cutoff is archived',
  },
  [AUDIT_EVENTS.ARCHIVE_RUN_FAILED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'An archive batch failed and was rolled back; the run can be continued',
  },
  // Business OS invites (Slice 0). Issuing or withdrawing a way into the
  // product is an admin decision worth an entry, but it changes no account yet.
  [AUDIT_EVENTS.BOS_INVITE_CREATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'An admin created a Business OS invite (grant, link expiry and reason recorded)',
  },
  [AUDIT_EVENTS.BOS_INVITE_REVOKED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'An admin revoked a Business OS invite before it was used',
  },
  [AUDIT_EVENTS.BOS_INVITE_OPENED_BY_EXISTING_ACCOUNT]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS invite was opened for an email that already has an account; the visitor was sent to sign in and nothing changed',
  },
  [AUDIT_EVENTS.BOS_INVITE_REDEEMED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS invite was redeemed: an account was created from it (invitation circle recorded)',
  },
  [AUDIT_EVENTS.BOS_INVITE_PLAN_PROVISIONED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A plan row was provisioned from a Business OS invite (champion cohort, origin invite)',
  },
  [AUDIT_EVENTS.BOS_INVITE_REDEMPTION_REFUSED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A Business OS invite signup was refused (reason class only)',
  },
  [AUDIT_EVENTS.BOS_INVITE_REDEMPTION_INCOMPLETE]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A Business OS invite signup stopped halfway; the claim was kept for recovery',
  },
  [AUDIT_EVENTS.BOS_INVITE_EMAIL_SENT]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS invitation email was handed to the email provider (provider and message id recorded)',
  },
  [AUDIT_EVENTS.BOS_INVITE_EMAIL_NOT_SENT]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A Business OS invitation email was not sent, or not confirmed in time; the admin was shown the link to copy (reason class only)',
  },
  // N-1: 'info' for both. A skipped courtesy email is not an operator alert.
  [AUDIT_EVENTS.BOS_INVITE_INVITER_NOTIFIED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'The issuer of a Business OS invite was emailed that it was accepted, or (N-2) that the friend subscribed (event, recipient kind, account id, status and language recorded)',
  },
  [AUDIT_EVENTS.BOS_INVITE_INVITER_NOT_NOTIFIED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'The issuer of a Business OS invite was not emailed that it was accepted or (N-2) that the friend subscribed, or the send was not confirmed in time (reason class only)',
  },
  // Credit deduction slice 11b. 'warning': an admin changed what an account can
  // spend. SOC2 and not FINANCIAL: FINANCIAL is reserved for AgentsPilot's own
  // platform-billing events (see PAYMENT_PLAN_CANCELLED below); every Business
  // OS money event carries SOC2 alone (SA W11b-3).
  [AUDIT_EVENTS.BOS_CREDIT_LOT_GRANTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin gave extra credits to a Business OS account (credits, expiry and reason recorded)',
  },
  [AUDIT_EVENTS.BOS_CREDIT_LOT_REDUCED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin took credits back from a Business OS credit lot (credits, lot remaining and reason recorded)',
  },
  // TEST ONLY (slice TC-1): the same weight as a lot reduction, an admin
  // changed what an account can spend.
  [AUDIT_EVENTS.BOS_TEST_CREDITS_TAKEN]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin took plan credits from a Business OS account on the test harness (credits and reason recorded)',
  },
  // Credit deduction slice 8b (SA SQ-46): 'info', no compliance flags — an
  // observation for admins, not an operator alert. The writer passes NO
  // severity, so this registration is the only source (pinned by test).
  [AUDIT_EVENTS.BOS_CREDIT_LOW_LINE_CROSSED]: {
    severity: 'info',
    description: "A Business OS account's plan credits dropped below the low line (percentage before / after recorded)",
  },
  // Credits boost slice 3: 'info' — the owner's own action; nothing is paid yet.
  [AUDIT_EVENTS.BOS_BOOST_CHECKOUT_STARTED]: {
    severity: 'info',
    description: 'A Business OS owner started a credits boost purchase (package, price and Stripe mode recorded)',
  },
  // Credits boost slice 4a. The writer passes NO severity: these are the source.
  [AUDIT_EVENTS.BOS_BOOST_CREDITED]: {
    severity: 'info',
    description: 'A paid Business OS credits boost was credited (package, credits, price and Stripe payment recorded)',
  },
  [AUDIT_EVENTS.BOS_BOOST_PAYMENT_FAILED]: {
    severity: 'info',
    description: 'A delayed payment for a Business OS credits boost failed',
  },
  // Credits boost slice 4b.1: 'warning' — money went back to the payer or is contested.
  [AUDIT_EVENTS.BOS_BOOST_PAYMENT_REVERSED]: {
    severity: 'warning',
    description: 'A refund or dispute on a Business OS credits boost payment was recorded (credits are not taken back automatically)',
  },
  [AUDIT_EVENTS.BOS_BOOST_FLAGGED]: {
    severity: 'warning',
    description: 'A Business OS credits boost payment was flagged for review (reason code recorded)',
  },
  // Credits boost slice 6b: 'warning' + SOC2, like the credit grant: an admin
  // changed how much one business may spend.
  [AUDIT_EVENTS.BOS_BOOST_CAP_OVERRIDE_SET]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: "An admin set a Business OS account's credit top-up spending limit (amount, window and reason recorded)",
  },
  [AUDIT_EVENTS.BOS_BOOST_CAP_OVERRIDE_ENDED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: "An admin returned a Business OS account's credit top-up spending limit to the default (reason recorded)",
  },
  // Credits boost slice 4b.2: 'warning' + SOC2, like BOS_QUEUE_DRAIN_STARTED —
  // an admin made the platform credit, expire or fail purchases across every
  // account, outside the schedule.
  [AUDIT_EVENTS.BOS_BOOST_RECONCILE_TRIGGERED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin ran the Business OS credits boost reconcile pass now',
  },
  // Plan payments P-8b.3c: 'warning' + SOC2, as the boost one above. An admin
  // made the platform replay plan payment events across every account,
  // outside the schedule.
  [AUDIT_EVENTS.BOS_BILLING_RECONCILE_TRIGGERED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin ran the Business OS plan payments reconcile pass now',
  },
  // ADMIN_BOS_CLEANUP slice 7d. 'warning': an admin made the platform process
  // (and possibly send) queued items across every account, outside the schedule.
  [AUDIT_EVENTS.BOS_QUEUE_DRAIN_STARTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin started a Business OS queue drain now',
  },
  // ADMIN_BOS_CLEANUP slice 7b. 'warning': an admin closed a real client's
  // queued message for good; it will not be sent.
  [AUDIT_EVENTS.BOS_QUEUE_ITEM_CANCELLED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin cancelled one Business OS queue item; it will not be sent',
  },
  // ADMIN_BOS_CLEANUP slice 7c. 'warning': an admin added one more send
  // attempt to a real client's queued message.
  // Plan payments P-3a. 'info': an owner opened a checkout; nothing was paid.
  // SOC2 alone, as every Business OS money event (SA W11b-3: FINANCIAL is
  // reserved for AgentsPilot's own platform-billing events).
  [AUDIT_EVENTS.BOS_BILLING_CHECKOUT_STARTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner opened a plan checkout (tier, session and mode recorded; nothing paid yet)',
  },
  // Plan payments P-3b. 'info': the payment the customer chose was applied.
  // SOC2 alone, as every Business OS money event (SA W11b-3).
  [AUDIT_EVENTS.BOS_BILLING_INVOICE_PAID]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A paid Business OS plan invoice was applied (money history recorded; plan written when it was the newest)',
  },
  // 'warning': money arrived that the platform refused to apply; an operator looks.
  [AUDIT_EVENTS.BOS_BILLING_PAYMENT_REFUSED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A Business OS plan payment was refused and recorded in the money history (reason recorded)',
  },
  // Plan payments P-5a.1. 'info': a fact about a payment the customer chose;
  // SOC2 alone, as every Business OS money event (SA W11b-3).
  [AUDIT_EVENTS.BOS_BILLING_FIRST_PAYMENT_STAMPED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: "An account's first paid Business OS plan invoice was stamped on its invitation record (once; releases a held friend)",
  },
  // Plan payments P-7b.1a. 'info': an owner asked for an upgrade they chose;
  // SOC2 alone, as every Business OS money event (SA W11b-3).
  [AUDIT_EVENTS.BOS_BILLING_UPGRADE_REQUESTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner confirmed a plan upgrade and the price change reached Stripe (outcome recorded; the plan changes from the webhook)',
  },
  // Plan payments P-6a.1. 'info' (SA C-10): a test-mode harness action that
  // needs no operator follow-up; SOC2, as every Business OS billing event.
  [AUDIT_EVENTS.BOS_BILLING_TEST_CLOCK_ATTACHED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: "An admin put a Business OS account's test-mode billing record on a fresh Stripe test clock (test mode only; the test-mode customer was replaced)",
  },
  // Plan payments P-6a.2. 'info' (SA C-10): a customer's card being declined,
  // asked for authentication, or a subscription ending needs no operator
  // action; 'warning' stays for "an operator looks" (BOS_BILLING_PAYMENT_REFUSED).
  // SOC2, as every Business OS billing event.
  [AUDIT_EVENTS.BOS_BILLING_PAYMENT_FAILED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS plan renewal payment failed (Stripe attempt count recorded; Stripe retries it)',
  },
  [AUDIT_EVENTS.BOS_BILLING_PAYMENT_ACTION_REQUIRED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: "A Business OS plan renewal payment needs the owner's bank authentication (3-D Secure)",
  },
  [AUDIT_EVENTS.BOS_BILLING_SUBSCRIPTION_ENDED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: "Stripe ended a Business OS plan subscription (Stripe's reason recorded when given)",
  },
  // Plan payments P-7a.1. 'info': an owner's own choice, needing no operator
  // action; SOC2, as every Business OS billing event.
  [AUDIT_EVENTS.BOS_BILLING_SUBSCRIPTION_CANCELLED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner cancelled their plan subscription: at the period end (nothing refunded; access continues to the paid-through date), or, while a renewal payment was failing, immediately with its open invoice voided (details.mode)',
  },
  [AUDIT_EVENTS.BOS_BILLING_SUBSCRIPTION_REACTIVATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner removed the pending cancellation of their plan subscription (it renews as before; nothing charged now)',
  },
  [AUDIT_EVENTS.BOS_QUEUE_ITEM_RETRIED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin put one failed Business OS queue item back for exactly one more send attempt',
  },
  // Admin Exchange Rates slice 1a (SA-R9): info; no figure on the platform is
  // converted with a rate (D-5).
  [AUDIT_EVENTS.EXCHANGE_RATE_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Exchange rate set by an admin (no amount converted)',
  },
  [AUDIT_EVENTS.EXCHANGE_RATE_ENABLED_CHANGED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Currency switched on or off by an admin',
  },
  // Admin Exchange Rates slice 1e (SQ-47, SQ-50): info; nothing converts money (D-5, SQ-42).
  [AUDIT_EVENTS.EXCHANGE_RATE_SYNC_RUN]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Public exchange rates read for review (nothing applied)',
  },
  [AUDIT_EVENTS.EXCHANGE_RATE_SUGGESTION_ACCEPTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Suggested exchange rate accepted by an admin',
  },
  // Contact-form inbox: info for a status or notes change; warning for a delete,
  // which cannot be undone and takes the message's replies with it.
  [AUDIT_EVENTS.CONTACT_MESSAGE_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Contact-form message status or notes changed by an admin',
  },
  [AUDIT_EVENTS.CONTACT_MESSAGE_DELETED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Contact-form message deleted by an admin',
  },
  // Slice 5a: a champion's friend invites (FR-28 to FR-32, F5a-13).
  [AUDIT_EVENTS.BOS_FRIEND_INVITE_CREATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A champion sent a Business OS friend invite to Essentials (language recorded)',
  },
  [AUDIT_EVENTS.BOS_FRIEND_INVITE_REVOKED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A champion revoked one of their own Business OS friend invites; its slot returned to their allowance',
  },
  [AUDIT_EVENTS.BOS_FRIEND_INVITE_REFUSED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS friend invite send was refused (reason class only)',
  },
  // Issue reporting slice 1.2b: 'info', no compliance flags (workplan §10).
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_SUBMITTED]: {
    severity: 'info',
    description: 'A Business OS user sent a problem report (reference and ids only, never the text)',
  },
  // Issue reporting slice 1.3c (workplan §17): no compliance flags, as SUBMITTED.
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_EMAILED]: {
    severity: 'info',
    description: 'The support email of a Business OS problem report was sent to the support mailbox (ids and the reference only)',
  },
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_EMAIL_FAILED]: {
    severity: 'warning',
    description: 'The support email of a Business OS problem report could not be sent and was closed as failed (ids and the reference only, no delivery code)',
  },
  // Issue reporting slice 1.4b (workplan §11): the same severities as the 1.3c pair.
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_ACKNOWLEDGED]: {
    severity: 'info',
    description: 'The customer who sent a Business OS problem report was emailed a confirmation that it was received (ids and the reference only)',
  },
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED]: {
    severity: 'warning',
    description: 'The confirmation email to the customer who sent a Business OS problem report could not be sent and was closed as failed (ids and the reference only, no delivery code)',
  },
  // Issue reporting user side (workplan D-20): 'info', as SUBMITTED.
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED]: {
    severity: 'info',
    description: 'A picture of the page was attached to a Business OS problem report (the reference only)',
  },
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_SCREENSHOT_DELETED]: {
    severity: 'info',
    description: 'An admin deleted the picture attached to a Business OS problem report (the reference only)',
  },
  // Issue reporting admin side (D-11): 'info', a person's routine handling of a report.
  [AUDIT_EVENTS.BOS_ISSUE_REPORT_STATUS_CHANGED]: {
    severity: 'info',
    description: 'An admin changed the status or category of a Business OS problem report',
  },
  // Learning Loop Phase A slice 7: 'info', the owner's own decisions about her own clients.
  [AUDIT_EVENTS.BOS_HELD_SEND_RELEASED]: {
    severity: 'info',
    description: 'The owner approved a client message that was held for her OK, and it was sent (ids, the job and the sender only)',
  },
  [AUDIT_EVENTS.BOS_HELD_SEND_RELEASED_EDITED]: {
    severity: 'info',
    description: 'The owner added a note to a client message held for her OK, and it was sent (ids, the job and the sender only, never the note)',
  },
  [AUDIT_EVENTS.BOS_HELD_SEND_REJECTED]: {
    severity: 'info',
    description: 'The owner chose not to send a client message that was held for her OK (ids, the job and the sender only)',
  },
  [AUDIT_EVENTS.BOS_HELD_SEND_EXPIRED]: {
    severity: 'info',
    description: 'A client message held for the owner\'s OK expired after three days with no answer; nothing was sent (ids, the job and the sender only)',
  },
  // Learning Loop Phase B, G-1: 'info', a record for measurement, not a fault.
  [AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT]: {
    severity: 'info',
    description: 'An email enquiry alert to the owner was not sent; the reason only, no name, email or subject',
  },
  // Learning Loop Phase B, B-5: 'info', the owner's own choice about what she sees.
  [AUDIT_EVENTS.BOS_ADVISOR_QUIET_STARTED]: {
    severity: 'info',
    description: 'A kind of advisor advice went quiet after three passes in a row; the type only',
  },
  [AUDIT_EVENTS.BOS_ADVISOR_QUIET_ANSWERED]: {
    severity: 'info',
    description: 'The owner answered whether a quiet kind of advice is not relevant or just not now; the type and answer only',
  },
  [AUDIT_EVENTS.BOS_ADVISOR_QUIET_UNDONE]: {
    severity: 'info',
    description: 'The owner brought a hidden kind of advice back with Show again; the type only',
  },
  [AUDIT_EVENTS.BUSINESS_DATA_PURGE_BLOCKED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Business data reset or purge refused before any data was touched',
  },
  // Admin delete AD-1b. 'info': a read, nothing changed. Kept so the later
  // deletion trail (AD-2) shows what the admin saw first.
  [AUDIT_EVENTS.BUSINESS_DELETION_PREVIEWED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'An admin opened the read-only deletion preview of a business (nothing deleted)',
  },
  // Admin delete AD-2a. 'critical': the record that a destructive, irreversible
  // run was about to start. Not proof that it ran (see the event comment).
  [AUDIT_EVENTS.BUSINESS_DELETION_STARTED]: {
    severity: 'critical',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'An admin started deleting a business (write-ahead; only BUSINESS_DATA_PURGED records completion)',
  },
  // OX-1. 'warning': a login and all its data were removed outside the product.
  [AUDIT_EVENTS.BUSINESS_TEST_ACCOUNT_REMOVED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An operator removed a test account completely, login included (operator SQL)',
  },
  [AUDIT_EVENTS.BUSINESS_TEST_ACCOUNT_REMOVAL_REFUSED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An admin test-account removal was refused or failed; nothing or only storage files were removed',
  },
  // DE-10b.1. 'critical': an irreversible erasure of a real account (the receipt is the proof).
  [AUDIT_EVENTS.ACCOUNT_PSEUDONYMISED]: {
    severity: 'critical',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'An account was closed and anonymised in place; our billing kept with personal details removed',
  },
  [AUDIT_EVENTS.ACCOUNT_DELETION_REFUSED]: {
    severity: 'warning',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'An account deletion was refused or failed; nothing or only storage files were removed',
  },
  // DL-1b / D6 (XC-13). 'info': owner acts that need no operator action (SA
  // optimisation note on the audit-severity alerting rules); the record of
  // each survives stage E.
  [AUDIT_EVENTS.ACCOUNT_DELETION_REQUESTED]: {
    severity: 'info',
    complianceFlags: ['GDPR', 'SOC2'],
    description: "An owner asked for their account to be deleted; the plan was set not to renew, or the grace period started",
  },
  [AUDIT_EVENTS.ACCOUNT_DELETION_KEPT]: {
    severity: 'info',
    complianceFlags: ['GDPR', 'SOC2'],
    description: 'An account deletion request was cancelled and the account kept (by its owner, an admin, or a reactivation in Stripe)',
  },
  [AUDIT_EVENTS.ACCOUNT_GRACE_STARTED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'The grace period before an account is locked for deletion started, with its lock date',
  },
  // D3.1 / SX-2b (SA S-8). 'info': the configured outcome of an owner's own
  // cancel, needing no operator action; SOC2, as every Business OS billing event.
  [AUDIT_EVENTS.BOS_PLAN_FREE_PERIOD_AFTER_CANCEL]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: "A Business OS owner's cancelled paid plan ended and the account moved to the free plan for a free period (shorter on each repeat cancel)",
  },
  // D4a / SX-3 (SA S-9). Both 'info', as the invite pair: a skipped courtesy
  // email is not an operator alert. A missing sender while the switch is on is
  // the operator signal, and goes out as a Pino error with alert: true.
  [AUDIT_EVENTS.BOS_PLAN_CANCEL_EMAIL_SENT]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner was emailed that their plan was cancelled, ended now, or kept',
  },
  [AUDIT_EVENTS.BOS_PLAN_CANCEL_EMAIL_NOT_SENT]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner was not emailed about their plan cancel or keep, or the send was not confirmed in time (reason class only)',
  },
  // D5 / SX-5 (SA W-12). The severities are the ones the routes pass: a
  // removal is 'warning' as it always was; a disconnect and either refusal are
  // the owner's ordinary outcome, 'info'.
  [AUDIT_EVENTS.STRIPE_CONNECT_ACCOUNT_DISCONNECTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner soft-disconnected their Stripe Connect account (it stays live at Stripe)',
  },
  [AUDIT_EVENTS.STRIPE_CONNECT_ACCOUNT_DELETED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A Business OS owner removed their Stripe Connect account after Stripe confirmed it was deleted or our access revoked',
  },
  [AUDIT_EVENTS.STRIPE_CONNECT_DISCONNECT_REFUSED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Stripe Connect disconnect was refused (client payment plans running, or the check could not be read); nothing changed',
  },
  [AUDIT_EVENTS.STRIPE_CONNECT_DELETE_REFUSED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'A Stripe Connect removal was refused (client money in flight, Stripe refused, or it could not be checked); nothing changed',
  },
  [AUDIT_EVENTS.DATA_ANONYMIZED]: {
    severity: 'critical',
    complianceFlags: ['GDPR'],
    description: 'Personal data anonymized',
  },
  [AUDIT_EVENTS.CONSENT_GRANTED]: {
    severity: 'info',
    complianceFlags: ['GDPR'],
    description: 'User consent granted',
  },
  [AUDIT_EVENTS.CONSENT_REVOKED]: {
    severity: 'warning',
    complianceFlags: ['GDPR'],
    description: 'User consent revoked',
  },

  // Admin events - all critical
  [AUDIT_EVENTS.PLUGIN_ACT_AS]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Admin executed a plugin route on behalf of another user',
  },
  [AUDIT_EVENTS.ADMIN_IMPERSONATION_STARTED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Admin started impersonating user',
  },
  [AUDIT_EVENTS.ADMIN_IMPERSONATION_ENDED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Admin stopped impersonating user',
  },
  // Not "all critical" like its neighbours: a read of the Environment page
  // changes nothing (SA OQ-8 ruled severity info).
  [AUDIT_EVENTS.ADMIN_ENVIRONMENT_VIEWED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Admin viewed the environment configuration page',
  },
  [AUDIT_EVENTS.ADMIN_MAINTENANCE_BYPASS_ISSUED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Admin took a maintenance-mode bypass cookie',
  },

  // Security events - all critical
  [AUDIT_EVENTS.SECURITY_BREACH_DETECTED]: {
    severity: 'critical',
    complianceFlags: ['SOC2', 'GDPR', 'HIPAA'],
    description: 'Security breach detected',
  },
  [AUDIT_EVENTS.SECURITY_ANOMALY_DETECTED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Anomalous activity detected',
  },
  /*
   * The one event in this family anything writes: lib/audit/recordRefusedAccess.ts,
   * from the two admin gates and the refused act-as. Stays 'critical' — a
   * signed-in account being told no on an admin surface is worth an alert.
   *
   * Severity and flags live here and nowhere else: no call site may pass them.
   */
  [AUDIT_EVENTS.SECURITY_UNAUTHORIZED_ACCESS]: {
    severity: 'critical',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'Unauthorized access attempt',
  },

  // AIS events
  [AUDIT_EVENTS.AIS_SCORE_CALCULATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent intensity score initially calculated',
  },
  [AUDIT_EVENTS.AIS_SCORE_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent intensity score updated after execution',
  },
  [AUDIT_EVENTS.AIS_SCORE_RECALCULATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Agent intensity score manually recalculated',
  },
  [AUDIT_EVENTS.AIS_NORMALIZATION_REFRESH_STARTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AIS normalization ranges refresh started',
  },
  [AUDIT_EVENTS.AIS_NORMALIZATION_REFRESH_COMPLETED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AIS normalization ranges refresh completed',
  },
  [AUDIT_EVENTS.AIS_SCORES_BULK_RECALCULATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'All agent intensity scores bulk recalculated',
  },
  [AUDIT_EVENTS.AIS_MODE_SWITCHED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AIS mode switched between best_practice and dynamic',
  },

  // Memory System events
  [AUDIT_EVENTS.MEMORY_CREATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'New memory record created for agent execution',
  },
  [AUDIT_EVENTS.MEMORY_SUMMARIZATION_STARTED]: {
    severity: 'info',
    description: 'Memory summarization process initiated',
  },
  [AUDIT_EVENTS.MEMORY_SUMMARIZATION_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Memory summarization completed and saved',
  },
  [AUDIT_EVENTS.MEMORY_SUMMARIZATION_FAILED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Memory summarization failed',
  },
  [AUDIT_EVENTS.MEMORY_INJECTED]: {
    severity: 'info',
    description: 'Memory context injected into agent execution',
  },
  [AUDIT_EVENTS.MEMORY_EMBEDDING_GENERATED]: {
    severity: 'info',
    description: 'Vector embedding generated for memory',
  },
  [AUDIT_EVENTS.MEMORY_CONSOLIDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Multiple memories consolidated',
  },
  [AUDIT_EVENTS.MEMORY_DELETED]: {
    severity: 'warning',
    complianceFlags: ['SOC2', 'GDPR'],
    description: 'Memory record deleted per retention policy',
  },
  [AUDIT_EVENTS.MEMORY_CONFIG_UPDATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Memory system configuration updated',
  },
  [AUDIT_EVENTS.MEMORY_SENTIMENT_DETECTED]: {
    severity: 'info',
    description: 'Sentiment classification detected in memory',
  },
  [AUDIT_EVENTS.MEMORY_PATTERN_DETECTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Recurring pattern detected across executions',
  },
  [AUDIT_EVENTS.MEMORY_ALERT_TRIGGERED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Memory alert triggered for negative sentiment pattern',
  },

  // User Memory Events
  [AUDIT_EVENTS.USER_MEMORY_EXTRACTED]: {
    severity: 'info',
    description: 'User preference extracted from agent conversation',
  },
  [AUDIT_EVENTS.USER_MEMORY_SAVED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'User preference saved to cross-agent memory',
  },
  [AUDIT_EVENTS.USER_MEMORY_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'User preference updated in cross-agent memory',
  },
  [AUDIT_EVENTS.USER_MEMORY_INJECTED]: {
    severity: 'info',
    description: 'User context injected into agent execution',
  },

  [AUDIT_EVENTS.AIS_THRESHOLD_UPDATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AIS minimum executions threshold updated',
  },

  // Reward Config events
  [AUDIT_EVENTS.REWARD_CONFIG_CREATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'New reward configuration created',
  },
  [AUDIT_EVENTS.REWARD_CONFIG_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Reward configuration updated',
  },
  [AUDIT_EVENTS.REWARD_CONFIG_DELETED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'Reward configuration deleted',
  },
  [AUDIT_EVENTS.REWARD_CONFIG_TOGGLED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Reward configuration active status toggled',
  },

  // System Config events
  [AUDIT_EVENTS.ROUTING_CONFIG_UPDATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Intelligent routing configuration updated',
  },
  [AUDIT_EVENTS.ORCHESTRATION_CONFIG_UPDATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Orchestration / Pilot / AgentKit system setting changed by an admin',
  },
  [AUDIT_EVENTS.AI_PRICING_CREATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AI model pricing created',
  },
  [AUDIT_EVENTS.AI_PRICING_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AI model pricing updated',
  },
  [AUDIT_EVENTS.AI_PRICING_DELETED]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'AI model pricing deleted',
  },
  [AUDIT_EVENTS.AI_PRICING_SYNCED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AI model pricing synced from the built-in list',
  },
  // Critical, like AI_PRICING_DELETED: the revenue effect is comparable — every
  // call to a zero-priced model is billed at $0 until someone notices.
  [AUDIT_EVENTS.AI_PRICING_ZERO_SET]: {
    severity: 'critical',
    complianceFlags: ['SOC2'],
    description: 'AI model price set to zero (usage billed at $0)',
  },
  // Info: nothing is charged differently. Written with logAndFlush by
  // POST /api/admin/model-pricing/manual-entries; entity 'ai_pricing', entity id
  // the proposal id, with entity_kind 'price_proposal' in details (SA O-14).
  [AUDIT_EVENTS.AI_PRICE_MANUAL_ENTRY]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Pending AI model price entered by hand (not applied)',
  },
  // Info: nothing is charged differently. Written with logAndFlush by
  // POST /api/admin/model-pricing/fetch-runs; entity 'ai_pricing', entity id the
  // round id, with entity_kind 'price_proposal' in details. Counts and model ids
  // only: never page text (SA SC-14).
  [AUDIT_EVENTS.AI_PRICE_FETCH_RUN]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Provider prices checked (stored as pending, not applied)',
  },
  // Warning: a live price changed, so every later charge on that model changes (SA O-13).
  // Written with logAndFlush (one list call for the whole Apply, SA RC-12) by
  // POST /api/admin/model-pricing/apply; entity 'ai_pricing', entity id the line id,
  // entity_kind 'price_line' in details.
  [AUDIT_EVENTS.AI_PRICING_APPLIED_LINE]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'AI model price applied (a live price changed)',
  },
  // Info: nothing is charged differently. POST /api/admin/model-pricing/dismiss.
  [AUDIT_EVENTS.AI_PRICE_LINE_DISMISSED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Pending AI model price dismissed (not applied)',
  },
  // Info: the margin review prompt of one Apply marked done; entity_kind 'apply_batch'.
  [AUDIT_EVENTS.AI_PRICE_MARGIN_REVIEW_DONE]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Margin review after an AI model price change marked done',
  },

  // Workflow Pilot events
  [AUDIT_EVENTS.PILOT_EXECUTION_STARTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow execution started',
  },
  [AUDIT_EVENTS.PILOT_EXECUTION_COMPLETED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow execution completed successfully',
  },
  [AUDIT_EVENTS.PILOT_EXECUTION_FAILED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Workflow execution failed',
  },
  [AUDIT_EVENTS.PILOT_EXECUTION_PAUSED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow execution paused',
  },
  [AUDIT_EVENTS.PILOT_EXECUTION_RESUMED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow execution resumed',
  },

  // Per-Step Intelligent Routing events
  [AUDIT_EVENTS.PILOT_ROUTING_DECISION]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'AI model selected for workflow step based on complexity analysis',
  },
  [AUDIT_EVENTS.PILOT_ROUTING_ENABLED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Per-step intelligent model routing enabled',
  },
  [AUDIT_EVENTS.PILOT_ROUTING_DISABLED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Per-step intelligent model routing disabled',
  },
  [AUDIT_EVENTS.PILOT_ROUTING_CONFIG_UPDATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Per-step routing configuration updated',
  },

  // Workflow Generation events
  [AUDIT_EVENTS.WORKFLOW_GENERATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow successfully generated by orchestrator',
  },
  [AUDIT_EVENTS.WORKFLOW_GENERATION_FALLBACK]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Workflow generation fallback triggered',
  },

  // Human-in-the-Loop Approval events (Phase 6)
  [AUDIT_EVENTS.APPROVAL_REQUESTED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Human approval requested for workflow step',
  },
  [AUDIT_EVENTS.APPROVAL_APPROVED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow approval granted by user',
  },
  [AUDIT_EVENTS.APPROVAL_REJECTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Workflow approval rejected by user',
  },
  [AUDIT_EVENTS.APPROVAL_TIMEOUT]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Workflow approval timed out',
  },
  [AUDIT_EVENTS.APPROVAL_ESCALATED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Workflow approval escalated to higher authority',
  },
  [AUDIT_EVENTS.APPROVAL_DELEGATED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Workflow approval delegated to another user',
  },

  // Pre-execution auto-repair (Phase 6 — Tier 3 Fix #12)
  // Fires when StructuralRepairEngine modified the workflow before execution.
  // Indicates a generator bug — the agent's saved workflow was missing required
  // fields or had structural issues that the repair engine had to patch.
  // Operators should triage these to fix the upstream generator.
  [AUDIT_EVENTS.PILOT_STRUCTURAL_REPAIR_APPLIED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'Structural auto-repair fired on a workflow before execution',
  },

  // Money leaving the business. Registered because an unregistered event falls
  // through getEventMetadata to severity 'info' and the description
  // "Unknown event" — which is how refunds were being recorded until then.
  //
  // 'warning', not 'critical'. A refund is a business owner doing normal
  // business with their own client: it belongs in the record, and the SOC2 flag
  // says so, but nothing about it needs a platform admin. At 'critical' it was
  // counted by the admin health tile, which counts severity and ignores the
  // action (app/api/admin/health-summary/route.ts), and by the owner's own
  // /monitoring page, so one refund read as "critical security event, immediate
  // review recommended". Not 'info' either: money left the business and will not
  // come back, which is more than a routine read. This matches the money events
  // either side of it — PAYMENT_BLOCK_EXECUTED and INVOICE_MARKED_PAID.
  //
  // The refund route deliberately passes NO severity (buildLogEntry prefers the
  // caller's value over this one, which is how the two came to disagree), so
  // this entry is the only place the classification lives. A guard test pins
  // both halves: lib/audit/__tests__/paymentRefundSeverity.guard.test.ts.
  [AUDIT_EVENTS.PAYMENT_REFUNDED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A payment was refunded to a client',
  },
  [AUDIT_EVENTS.PAYMENT_BLOCK_EXECUTED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'A payment block was executed',
  },
  // Money asserted to have arrived, on a human's word rather than a processor's.
  [AUDIT_EVENTS.INVOICE_MARKED_PAID]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: 'An invoice was marked paid manually',
  },
  // Future charges to a client stopped, and possibly collected money returned.
  //
  // Registered here for the first time: it was written only by its call site, so
  // every row it has ever produced fell through getEventMetadata to the
  // description "Unknown event: PAYMENT_PLAN_CANCELLED" and to no compliance
  // flags at all. Registering it fixes the record quality as well as the label.
  //
  // 'warning', for the same reason as PAYMENT_REFUNDED directly above. The call
  // site used to say 'critical' and its comment said why — "audited at the same
  // level as money moving", i.e. deliberately matched to the refund. The refund
  // is now 'warning', so keeping this at 'critical' would break that stated
  // intent and leave the two contradicting each other. A business owner stopping
  // a plan they sold to their own client is normal business: it belongs in the
  // record, but it is not something a platform admin needs to review, and at
  // 'critical' it was counted by the admin health tile (which counts severity
  // and ignores the action) and shown on the owner's own /monitoring page as a
  // security event needing immediate review. Not 'info' either: it changes what
  // a client will be charged and can return money already collected.
  //
  // SOC2 and not FINANCIAL, matching all three money events above. FINANCIAL is
  // carried only by AgentsPilot's own platform-billing events, and there to keep
  // their pre-existing stored rows unchanged (Layer 3 step 0, WC-12).
  //
  // The cancel route deliberately passes NO severity (buildLogEntry prefers the
  // caller's value over this one), so this entry is the only place the
  // classification lives. Guard: paymentPlanCancelledSeverity.guard.test.ts.
  [AUDIT_EVENTS.PAYMENT_PLAN_CANCELLED]: {
    severity: 'warning',
    complianceFlags: ['SOC2'],
    description: "A client's payment plan was cancelled",
  },

  // Subscription billing. Registered for Layer 3 step 0 (WC-12) with exactly the
  // severity and flags the Stripe routes sent before, including FINANCIAL, so
  // their stored rows do not change.
  [AUDIT_EVENTS.SUBSCRIPTION_CHECKOUT_INITIATED]: {
    severity: 'info',
    complianceFlags: ['SOC2', 'FINANCIAL'],
    description: 'Subscription checkout started',
  },
  [AUDIT_EVENTS.BOOST_PACK_CHECKOUT_INITIATED]: {
    severity: 'info',
    complianceFlags: ['SOC2', 'FINANCIAL'],
    description: 'Boost pack checkout started',
  },
  [AUDIT_EVENTS.SUBSCRIPTION_CANCELED]: {
    severity: 'info',
    complianceFlags: ['SOC2', 'FINANCIAL'],
    description: 'Subscription set to cancel at period end',
  },
  [AUDIT_EVENTS.SUBSCRIPTION_REACTIVATED]: {
    severity: 'info',
    complianceFlags: ['SOC2', 'FINANCIAL'],
    description: 'Subscription reactivated',
  },
  [AUDIT_EVENTS.CUSTOMER_PORTAL_ACCESSED]: {
    severity: 'info',
    complianceFlags: ['SOC2'],
    description: 'Stripe customer portal opened',
  },
  // Free credits and quotas granted once, at onboarding. Same severity and flags
  // as the Stripe billing events: it changes an account's credit balance.
  [AUDIT_EVENTS.FREE_TIER_ALLOCATED]: {
    severity: 'info',
    complianceFlags: ['SOC2', 'FINANCIAL'],
    description: 'Free-tier credits and quotas granted',
  },
};

/**
 * Get metadata for an event
 * Returns default metadata if event not found
 */
export function getEventMetadata(event: string): EventMetadata {
  return EVENT_METADATA[event] || {
    severity: 'info',
    description: `Unknown event: ${event}`,
  };
}

/**
 * Check if an event requires specific compliance tracking
 */
export function requiresCompliance(event: string, flag: ComplianceFlag): boolean {
  const metadata = EVENT_METADATA[event];
  return metadata?.complianceFlags?.includes(flag) || false;
}

/**
 * Get all events for a specific compliance framework
 */
export function getEventsByCompliance(flag: ComplianceFlag): string[] {
  return Object.entries(EVENT_METADATA)
    .filter(([_, metadata]) => metadata.complianceFlags?.includes(flag))
    .map(([event]) => event);
}

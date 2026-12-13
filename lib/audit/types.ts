// /lib/audit/types.ts
// TypeScript types for enterprise audit trail system

import type { NextRequest } from 'next/server';

/**
 * Severity levels for audit events
 * - info: Regular operations (reads, routine updates)
 * - warning: Potentially concerning actions (multiple failed logins)
 * - critical: Security-sensitive operations (deletions, permission changes)
 */
export type AuditSeverity = 'info' | 'warning' | 'critical';

/**
 * Entity types that can be audited.
 *
 * A runtime list, not only a type: the client write routes validate `entityType`
 * against it (Layer 3 step 0, FR-24), and the type is derived from it so the
 * two can never drift.
 */
export const AUDIT_ENTITY_TYPES = [
  'agent',
  'shared_agent',
  'user',
  'plugin',
  'settings',
  'profile',
  'connection',
  'execution',
  'system',
  'scheduling_service',
  'scheduling_booking',
  // One SESSION of a package, which has no booking of its own: a package is
  // one booking with N meetings, so an outcome recorded against the job would
  // not say which of its hours it was about.
  'scheduling_meeting',
  'payment_invoice',
  // A payment and a refund are audited against the transaction, which was not
  // in this union — so the refund route's audit entry, written at severity
  // `critical`, did not typecheck against the service it calls.
  'payment_transaction',
  // Stopping a client's payment plan changes what they will be charged, so it
  // is audited like money moving — and the plan is the entity it happened to.
  'payment_plan_subscription',
  // A milestone billed is a charge the client will see, and the stage is the
  // thing it happened to — the invoice it produces is audited separately, so
  // without this "when was milestone 2 billed" has no entity to hang off.
  'payment_plan_installment',
  // A quote is a commitment the business made to a client at a moment in time,
  // and what it later became. "What did we offer, and when" has to be
  // answerable independently of the invoice it produced.
  'proposal',
  'crm_contact',
  // The task routes have always audited under this name (30 live rows) while
  // the type refused it, so every one of those calls failed the typecheck.
  'crm_task',
  'business_profile',
  'website_page',
  // Publishing an intake decides what every future client is asked, so it is
  // audited against the form version that went live rather than against the
  // business — "which questions did we send in September" has to be answerable.
  'intake_form',
  // Subscription and boost-pack purchases. Written by the Stripe routes, which
  // used these values before the list was enforced; registered so their stored
  // rows stay exactly as they were (Layer 3 step 0, WC-12).
  'subscription',
  'boost_pack',
  // One Business OS AI action (Layer 3). The entity id is the action's usage
  // grouping id, so an entry links to its rows in token_usage. Server-written
  // only, and hidden from owners (lib/audit/requestSchemas.ts,
  // AuditTrailRepository).
  'ai_action',
  // AI model pricing rows. Written by the admin pricing helpers in
  // lib/audit/admin-helpers.ts, which have used this value since before the list
  // was enforced; registered so their stored rows stay exactly as they were, and
  // so AI_PRICING_ZERO_SET (Layer 2 Step 0) type-checks like its siblings.
  'ai_pricing',
  // One account's Business OS entitlement state: the plan row, its cohort, its
  // tier and its overrides. Written only by the admin entitlement routes
  // (workplan §4.12); the entity id is the account id.
  'business_os_account_plan',
  // One Admin Archiving run (a row in archive_runs). Written only by
  // POST /api/admin/archiving/runs; the entity id is the run id.
  'archive_run',
  // One Business OS invite (a row in business_os_invites). Written only by the
  // admin invite routes under /api/admin/business-os/invites; the entity id is
  // the invite id.
  'business_os_invite',
  // One Business OS credit lot (a row in business_os_credit_lots). Written only
  // by the admin give / take back credit ops on the entitlements accounts route
  // (credit deduction slice 11b); the entity id is the lot id.
  'business_os_credit_lot',
  // One account's credit period (a monthly period, or a whole trial). Written
  // only by the low-line check (credit deduction slice 8b,
  // lib/business-os/credits/creditLowLine.ts); the entity id is the account id,
  // the period key is in the details. Hidden from owners (BD-26,
  // lib/audit/ownerVisibility.ts).
  'business_os_credit_period',
  // One Business OS queue (one of the five in lib/cron/bosCronJobs.ts
  // BOS_QUEUES). Written only by the admin Drain now route,
  // POST /api/admin/jobs-queues/drain (ADMIN_BOS_CLEANUP slice 7d); the entity
  // id is the queue id, e.g. 'payment_reminders' (audit_trail.entity_id is
  // TEXT, as for 'ais_config').
  'bos_queue',
  // POST /api/admin/jobs-queues/items/action (ADMIN_BOS_CLEANUP slice 7b): one
  // queue row, id = the row's own uuid. Written against the item's account and
  // classified 'operator' (lib/audit/ownerVisibility.ts). Slice 7c's re-send
  // uses the same type.
  'bos_queue_item',
  // One account's Business OS billing record (business_os_billing_accounts,
  // one row per account and Stripe mode). Written by the plan checkout route
  // (plan payments P-3a, BOS_BILLING_CHECKOUT_STARTED); the entity id is the
  // ACCOUNT id, the mode is in the details. Owner-visible: it records the
  // owner's own action (lib/audit/ownerVisibility.ts).
  'business_os_billing_account',
  // One Business OS boost purchase (a row in business_os_boost_purchases).
  // Written by the owner's boost checkout route (credits boost slice 3); the
  // entity id is the purchase id. Owner-visible: it is the owner's own action.
  'business_os_boost_purchase',
  // One account's place in the invitation circle (business_os_account_lineage,
  // one row per account). Written by the webhook plan handler when the apply
  // function stamps the account's first payment (plan payments P-5a.1,
  // BOS_BILLING_FIRST_PAYMENT_STAMPED); the entity id is the ACCOUNT id. No
  // database CHECK constrains audit_trail.entity_type, so no migration (SA Q-3).
  'business_os_account_lineage',
  // One currency row of the admin-maintained exchange_rates table. Written by
  // PATCH /api/admin/exchange-rates/[currencyCode] (Admin Exchange Rates slice
  // 1a); the entity id is the currency code (audit_trail.entity_id is TEXT).
  // Owner-visible with the admin's own id as user_id (ownerVisibility.ts).
  'exchange_rate',
  // One business's Stripe Connect account (a row in stripe_connect_accounts);
  // the entity id is the Stripe account id (`acct_…`), which is why
  // audit_trail.entity_id being TEXT matters here too. Written by six routes
  // under /api/payments/stripe-connect — create, create-minimal,
  // create-account-custom, callback, disconnect and delete — every one of which
  // has been logging this entity type since before it was listed, so each sat
  // on a type error that `next.config.js` ignored. Owner-visible: connecting,
  // pausing and deleting a payment account are all the owner's own actions, and
  // this trail is what answers "when did my payouts stop".
  'stripe_connect_account',
  // One contact-form message (a row in contact_messages). Written only by
  // PATCH / DELETE /api/admin/messages/[id]; the entity id is the message uuid.
  // Owner-visible with the admin's own id as user_id (ownerVisibility.ts).
  'contact_message',
  // One Business OS problem report (a row in issue_reports). Written by
  // POST /api/business-os/issue-reports (issue reporting slice 1.2b,
  // BOS_ISSUE_REPORT_SUBMITTED); the entity id is the report id. Owner-visible
  // (ownerVisibility.ts): what the owner did and what the owner is told.
  // SA RC-2: M3 operator data (triage, the recommendation, reviewer decisions)
  // is NEVER written against this type. It needs its own 'operator' entity
  // type and an owner-policy migration.
  'issue_report',
  // Issue reporting admin side (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
  // D-11, SA RC-5): a person on duty's handling of a report (status, category,
  // screenshot deletion), written against the owner's account and hidden from
  // the owner ('operator', migration 20261163).
  'issue_report_admin',
] as const;

export type EntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/**
 * Compliance frameworks this event relates to
 */
export const COMPLIANCE_FLAGS = [
  'GDPR',
  'SOC2',
  'HIPAA',
  'ISO27001',
  'CCPA',
  // The Stripe routes have always stored 'FINANCIAL' on their subscription
  // events; it is kept so what they store does not change (Layer 3 step 0, WC-12).
  'FINANCIAL',
] as const;

export type ComplianceFlag = (typeof COMPLIANCE_FLAGS)[number];

/**
 * Change record for UPDATE operations
 * Captures before/after state for specific fields
 */
export interface FieldChange<T = any> {
  from: T;
  to: T;
  field?: string; // Field name for clarity
}

/**
 * Array change record (for fields like plugins, tags, etc.)
 */
export interface ArrayChange<T = any> {
  added?: T[];
  removed?: T[];
  unchanged?: T[];
}

/**
 * Complete change set for an entity update
 */
export interface ChangeSet {
  [fieldName: string]: FieldChange | ArrayChange | any;
}

/**
 * Core audit log entry matching Supabase schema
 */
export interface AuditLogEntry {
  id?: string; // Auto-generated UUID
  user_id: string | null; // User who performed the action (null for system events)
  actor_id?: string | null; // Who actually did it (for impersonation/admin actions)
  action: string; // Event type from AUDIT_EVENTS
  entity_type: EntityType;
  entity_id: string | null; // ID of the affected resource
  resource_name?: string | null; // Human-readable name (e.g., "Email Bot")
  changes?: ChangeSet | null; // Before/after diff for updates
  details?: Record<string, any> | null; // Additional context
  ip_address?: string | null;
  user_agent?: string | null;
  session_id?: string | null;
  severity?: AuditSeverity;
  compliance_flags?: ComplianceFlag[];
  created_at?: string; // ISO timestamp
  hash?: string | null; // For tamper detection
}

/**
 * Input for logging an audit event
 * Simplified API - service will enrich with context
 */
export interface AuditLogInput {
  action: string;
  entityType: EntityType;
  entityId?: string | null;
  userId?: string | null;
  actorId?: string | null; // Different from userId for admin actions
  resourceName?: string;
  changes?: ChangeSet;
  details?: Record<string, any>;
  severity?: AuditSeverity;
  complianceFlags?: ComplianceFlag[];
  request?: NextRequest; // Auto-extract IP, user-agent, session
}

/**
 * Query parameters for retrieving audit logs
 */
export interface AuditQueryParams {
  userId?: string;
  actorId?: string;
  action?: string | string[];
  entityType?: EntityType | EntityType[];
  entityId?: string;
  severity?: AuditSeverity | AuditSeverity[];
  complianceFlags?: ComplianceFlag[];
  dateFrom?: Date | string;
  dateTo?: Date | string;
  searchText?: string; // Full-text search in details/changes
  page?: number;
  limit?: number;
  sortBy?: 'created_at' | 'severity' | 'action';
  sortOrder?: 'asc' | 'desc';
}

/**
 * Paginated audit log response
 */
export interface AuditQueryResult {
  logs: AuditLogEntry[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

/**
 * GDPR export format
 */
/**
 * One entry of a GDPR export. `archived` says where it came from: the live
 * `audit_trail` (false) or `archived_records` (true, with `archivedAt`), so the
 * person can see their whole history and which part has been archived (FR-14c).
 */
export type GDPRExportLog = AuditLogEntry & {
  archived: boolean;
  archivedAt?: string;
};

export interface GDPRExport {
  userId: string;
  exportedAt: string;
  /** Live and archived entries together. */
  totalEvents: number;
  /** How many of `totalEvents` came from the archive. */
  archivedEvents: number;
  dateRange: {
    from: string;
    to: string;
  };
  logs: GDPRExportLog[];
  summary: {
    actionsPerformed: Record<string, number>;
    entitiesModified: Record<EntityType, number>;
  };
}

/**
 * Audit trail service configuration
 */
export interface AuditServiceConfig {
  enabled?: boolean; // Feature flag to disable audit trail
  batchSize?: number; // Number of logs to batch before writing
  batchIntervalMs?: number; // Max time to wait before flushing batch
  silent?: boolean; // Suppress all errors (never throw)
  enableTamperDetection?: boolean; // Cryptographic chaining
  enableCompression?: boolean; // Compress details/changes JSON
}

/**
 * Diff options for change detection
 */
export interface DiffOptions {
  ignoreFields?: string[]; // Fields to exclude from diff
  deepCompare?: boolean; // Deep object comparison
  arrayStrategy?: 'full' | 'diff'; // How to handle arrays
}

// lib/audit/ownerVisibility.ts
//
// Which audit entries an account OWNER may read back (credit deduction BD-26,
// KI-25; workplan BUSINESS_OS_BD26_OWNER_AUDIT_HIDING_WORKPLAN.md §2).
//
// Some entries are written against an owner's account (`user_id` = the account)
// but are internal: an admin's credit grant and its internal reason, an admin's
// plan operation, a Business OS AI action (operator-only until the charging
// decision, Layer 3 D-6), slice 8b's low-line event, and an admin's queue-item
// cancel (ADMIN_BOS_CLEANUP slice 7b). They stay written as
// they are; only owner READS leave them out. Admin screens read with the
// service role and are not affected.
//
// The rule is by `entity_type` and lives here once. It is mirrored by:
//   - the owner RLS policy on `audit_trail` (the latest migration that runs
//     `ALTER POLICY "Users can view their own audit logs"`: 20261018, then
//     20261035 for `bos_queue_item`, ADMIN_BOS_CLEANUP slice 7b);
//   - AuditTrailRepository.listOwnerEntries (GET /api/audit/query, /monitoring);
//   - the data export (app/api/business-os/data-exports and
//     lib/business-os/data-export/, which since DE-1 read no audit rows at
//     all; the JSON route app/api/user/data-export was retired by DE-9).
// lib/audit/__tests__/ownerVisibility.test.ts fails if the policy's list and
// this registry differ, and lib/audit/__tests__/ownerAuditReads.guard.test.ts
// fails if a new owner-facing reader of `audit_trail` appears.
//
// Every entity type is classified, on purpose (forced classification, not an
// allow-list): the live table holds legacy entity types outside the TS union,
// and an allow-list of visible types would silently drop them from /monitoring.

import { AI_ACTION_EVENT_PREFIX } from './requestSchemas';
import { AUDIT_ENTITY_TYPES, type EntityType } from './types';

/** 'owner': the account owner may read their own rows. 'operator': admins only. */
export type AuditOwnerVisibility = 'owner' | 'operator';

export const AUDIT_ENTITY_OWNER_VISIBILITY = {
  agent: 'owner',
  shared_agent: 'owner',
  user: 'owner',
  plugin: 'owner',
  settings: 'owner',
  profile: 'owner',
  connection: 'owner',
  execution: 'owner',
  system: 'owner',
  scheduling_service: 'owner',
  scheduling_booking: 'owner',
  scheduling_meeting: 'owner',
  payment_invoice: 'owner',
  payment_transaction: 'owner',
  payment_plan_subscription: 'owner',
  payment_plan_installment: 'owner',
  proposal: 'owner',
  crm_contact: 'owner',
  // The owner's own tasks, written by the task routes: theirs to read, like contacts.
  crm_task: 'owner',
  business_profile: 'owner',
  website_page: 'owner',
  intake_form: 'owner',
  subscription: 'owner',
  boost_pack: 'owner',
  // Layer 3 D-6: operator-only until the charging decision.
  ai_action: 'operator',
  // Written by the admin pricing helpers with the admin's own id as user_id, so
  // an owner-visible classification shows nothing to anyone but that admin.
  ai_pricing: 'owner',
  // BD-26: an admin's plan operation on the account (entitlements route).
  business_os_account_plan: 'operator',
  // Written with the admin's own id as user_id (archiving runs route).
  archive_run: 'owner',
  // Admin invites are written with the admin's own id; an owner's friend invites
  // are written against the owner's account and are theirs to see.
  business_os_invite: 'owner',
  // BD-26: an admin's credit grant / reduction, with the internal reason.
  business_os_credit_lot: 'operator',
  // Written with the admin's own id as user_id (admin Drain now route,
  // POST /api/admin/jobs-queues/drain), like archive_run: it never lands on an
  // owner's account, so 'owner' hides nothing from anyone but that admin.
  bos_queue: 'owner',
  // ADMIN_BOS_CLEANUP slice 7b (SA OP-2 option 1): an admin's action on ONE
  // account's queue item, with the internal reason; written against that
  // account like business_os_credit_lot, so the owner must not read it.
  bos_queue_item: 'operator',
  // BD-26 / KI-25: slice 8b's system-written low-line event, and the test
  // harness's BOS_TEST_CREDITS_TAKEN (slice TC-1), which carries an internal reason.
  business_os_credit_period: 'operator',
  // Plan payments P-3a: the owner's own checkout start, written against their
  // account with no internal reason. The owner may read it; no migration change
  // (only 'operator' types are in the owner policy's NOT IN list).
  business_os_billing_account: 'owner',
  // Credits boost slice 3: the owner's own purchase start, written against
  // their account with no internal reason; theirs to see (no owner-policy
  // migration change: the hidden set is unchanged).
  business_os_boost_purchase: 'owner',
  // Plan payments P-5a.1: the stamp of the owner's OWN first payment, with ids
  // and the lineage source only (no internal reason, no other account). Theirs
  // to see, and 'owner' keeps the owner-policy NOT IN list unchanged, so no
  // migration (SA Q-3). SA ruled 'owner' at the P-5a.1 code review (D-3,
  // 2026-10-11). The rule is by entity type, so EVERY later entry on this
  // type is owner-readable too: an admin action on the lineage row (the P-13
  // waiver) or an internal outcome (the P-5b "not notified" entry) must use an
  // operator entity type, or reclassify this one together with the
  // owner-policy migration.
  business_os_account_lineage: 'owner',
  // Admin Exchange Rates slice 1a (SA O-6): written with the admin's own id as
  // user_id (PATCH /api/admin/exchange-rates/[currencyCode]), never against a
  // customer account, so 'owner' shows it to nobody but that admin, and the
  // owner policy's NOT IN list (and so its migration) is unchanged.
  exchange_rate: 'owner',
  /*
   * The owner's own payment account. Connecting it, pausing cards, disconnecting
   * and deleting are all their own actions against their own row, and this trail
   * is what answers "when did my payouts stop" — so 'owner', and the owner
   * policy's NOT IN list (and its migration) is unchanged.
   */
  stripe_connect_account: 'owner',
  // Contact-form inbox: written with the admin's own id as user_id
  // (PATCH / DELETE /api/admin/messages/[id]), never against a customer
  // account, so 'owner' shows it to nobody but that admin, and the owner
  // policy's NOT IN list (and so its migration) is unchanged — as exchange_rate.
  contact_message: 'owner',
  // Issue reporting slice 1.2b (SA Q2, RC-2): the owner's own report, so
  // 'owner', and the owner policy's NOT IN list (and its migration) is
  // unchanged. Only owner-facing events go here (submitted, emailed, notified).
  // M3 operator data (triage, the recommendation, reviewer decisions) must NOT
  // be written against 'issue_report': it needs its own 'operator' entity type
  // and an owner-policy migration.
  issue_report: 'owner',
  // Issue reporting admin side (D-11, SA RC-5; migration 20261163): the person on
  // duty's status, category and screenshot-deletion entries, written against the
  // owner's account (user_id = the owner, actor = the admin) like bos_queue_item,
  // so the owner must not read them back.
  issue_report_admin: 'operator',
} as const satisfies Record<EntityType, AuditOwnerVisibility>;

/**
 * The entity types an owner never reads back, sorted. The latest owner-policy
 * migration's `NOT IN (...)` list must equal this set.
 */
// The Set drops a duplicate a textual merge with slice 8b could leave in
// AUDIT_ENTITY_TYPES (W26-3).
export const OWNER_HIDDEN_ENTITY_TYPES: readonly EntityType[] = Object.freeze(
  [...new Set(AUDIT_ENTITY_TYPES)]
    .filter((type) => AUDIT_ENTITY_OWNER_VISIBILITY[type] === 'operator')
    .sort()
);

const HIDDEN = new Set<string>(OWNER_HIDDEN_ENTITY_TYPES);

/**
 * True when an owner's read filter can only match hidden entries: the entity
 * type is a hidden one, or the action is a Business OS AI action. The owner
 * read answers such a request with an empty page without querying.
 */
export function isOwnerHiddenFilter(filter: { action?: string; entityType?: string }): boolean {
  return (
    (filter.entityType !== undefined && HIDDEN.has(filter.entityType)) ||
    (filter.action !== undefined && filter.action.startsWith(AI_ACTION_EVENT_PREFIX))
  );
}

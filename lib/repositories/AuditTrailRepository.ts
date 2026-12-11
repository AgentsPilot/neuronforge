// lib/repositories/AuditTrailRepository.ts
// Owner-scoped reads of the `audit_trail` table (Layer 3 step 0, FR-23, FR-27).
//
// Writes do NOT go through here: every audit write goes through
// AuditTrailService's queued `log()`, which this repository leaves untouched
// (Layer 3 D-4).
//
// Service-role client, by design. The owner's own RLS policy would also scope
// the rows, but the audit routes have always read with the service role, and
// this repository makes the scoping explicit instead of relying on RLS:
// `.eq('user_id', userId)` on every query. For the owner method `userId` is
// always the authenticated caller (never a client-supplied value). The GDPR
// data export reads no audit rows (DE-1, BUSINESS_OS_DATA_EXPORT_DE1_WORKPLAN.md:
// activity is out of the export, DX-1d).
//
// THE FIRST ADMIN EXCEPTION (admin reorganisation slice 2b, SA C-7):
// `listAdminAiFailures` reads an ADMIN-SELECTED account's failed Business OS AI
// actions for the Businesses panel. Its only caller is
// `app/api/admin/business-os/accounts/[accountId]/summary/route.ts`, behind
// `requireAdmin`; a source guard (lib/repositories/__tests__/
// adminReadMethods.guard.test.ts) fails if anything outside `app/api/admin/**`
// calls it. It is still `.eq('user_id', accountId)`-scoped, and it selects only
// the id, time, grouping id and `details` (metadata; no prompt or message).
//
// THE SECOND ADMIN EXCEPTION, AND THE FIRST UNSCOPED READ (admin reorganisation
// slice 4, SA C-5): `countAdminEventsAllAccountsInWindow` counts audit rows of
// EVERY account, for the admin Health landing. It is NOT `.eq('user_id')`-scoped:
// the question ("how many failed AI actions platform-wide in 24 h?") has no
// per-tenant answer. It returns one integer (`count: 'exact', head: true`, so no
// row, no `details`), requires an admin read context (who read, for which
// request), and its only caller is `app/api/admin/health-summary/route.ts`,
// behind `requireAdmin` (pinned by adminReadMethods.guard.test.ts).
//
// THE THIRD ADMIN EXCEPTION, AND THE FIRST UNSCOPED READ OF ENTRY CONTENT
// (admin AI Activity view, Gap B slice B1b, NFR-4.4, SA-RC-12):
// `listAiActionEntriesAllAccountsByGroupIds` reads Business OS AI action entries
// of EVERY account whose grouping id is one of at most 100 ids, inside a
// bounded window. It returns ONLY AI entries: it filters by entity type
// `ai_action` and the two `BUSINESS_AI_ACTION_*` events, never by severity
// (severity is decided at write or registration, not an outcome signal). It is
// not `.eq('user_id')`-scoped, because a chat turn id comes from a client
// header and two accounts can share one (F-28): the CALLER matches each entry to
// its charge on `details.actionId` AND `user_id`, and discards every other
// entry before anything is serialised. It requires an admin read context, its
// group ids come from charge rows (never from a request), it selects only
// `ADMIN_AI_ACTION_ENTRY_COLUMNS` (no hash, no email, no ip, no user agent), and
// its only caller is `app/api/admin/business-os/ai-activity/route.ts`, behind
// `requireAdmin` (pinned by adminReadMethods.guard.test.ts).
//
// Owner-hidden entries are excluded IN THE QUERY, so the page, its counts and
// its CSV export can never see one: every entity type in
// OWNER_HIDDEN_ENTITY_TYPES (lib/audit/ownerVisibility.ts — `ai_action`, the
// admin plan and credit-lot entries, slice 8b's credit-period entry; BD-26;
// and the admin queue-item cancel, ADMIN_BOS_CLEANUP slice 7b), plus any
// `BUSINESS_AI_ACTION_*` event whatever its type (Layer 3 D-6). The owner RLS
// policy (migration 20261018, then 20261035) mirrors the same list.
// Only the admin exceptions above read AI entries.
//
// THE FOURTH AND FIFTH ADMIN EXCEPTIONS (AI model price review slice 9, SA
// SC9-4): the per-model price history names who changed a price before the
// review flow existed, from the old per-row pricing audit.
//   - `listAdminPricingRowEvents` reads the `AI_PRICING_CREATED`,
//     `AI_PRICING_UPDATED` and `AI_PRICING_ZERO_SET` entries whose entity type
//     is `ai_pricing` and whose entity id is one of at most 200 price row ids.
//   - `listAdminPricingSyncRuns` reads the `AI_PRICING_SYNCED` entries (entity
//     `system` / `ai_pricing`), newest first: a Sync run recorded counts only,
//     with no per-model record.
// Neither is `.eq('user_id')`-scoped: these are events about the PLATFORM price
// catalogue (`shared` audience, no tenant dimension; the user id on them is the
// acting admin, not an owner). Both require an admin read context, select only
// `ADMIN_PRICING_ROW_EVENT_COLUMNS` / `ADMIN_PRICING_SYNC_RUN_COLUMNS` (no hash,
// no email, no ip, no user agent), filter actions by `AUDIT_EVENTS` constants,
// are capped and report `reachedLimit` (a silent cap on a who-changed-it view
// is not acceptable), and their only caller is
// `app/api/admin/model-pricing/history/route.ts`, behind `requireAdmin` (pinned
// by adminReadMethods.guard.test.ts). Live audit only: archived entries are not
// read (SA O-4), and the history says "in the live audit trail".
//
// THE SIXTH ADMIN EXCEPTION (Admin Exchange Rates slice 1e, SA §13.8 SQ-51):
// `findLatestAdminExchangeRateSync` reads the newest successful
// `EXCHANGE_RATE_SYNC_RUN` entry (entity `exchange_rate`, `details.outcome`
// `ok`) for the Exchange rates "Rates last checked" tile. It is NOT
// `.eq('user_id')`-scoped: a sync is a PLATFORM event (`shared` audience, no
// tenant dimension), and the user id on it is the acting admin, not an owner.
// It requires an admin read context, selects only
// `ADMIN_EXCHANGE_RATE_SYNC_COLUMNS` (the time, the feed's rate date and the
// acting admin's id: no `details` blob, no hash, no email, no ip), returns at
// most one
// row, and its only caller is `app/api/admin/exchange-rates/route.ts` (the
// plain GET), behind `requireAdmin` (pinned by adminReadMethods.guard.test.ts).
// Live audit only: an archived entry is not read, so the page says "No sync on
// record", never "Never".
//
// THE SEVENTH ADMIN EXCEPTION (learning loop Phase B, slice B-1, B2-R10, SA
// ruling SB-4 and correction S-3): `listAdminLeadAlertNotSentForAccount` reads
// the G-1 records (`BOS_LEAD_ALERT_NOT_SENT`) of ONE admin-selected account, for
// the "lead alert reach" measure. It is `.eq('user_id', accountId)`-scoped,
// selects only the id, the time, the contact id and `details->>reason` (the
// reason only, no other `details` key), pages at 1,000 and returns an ERROR at
// its ceiling rather than a partial list. Its only caller is
// `app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts`,
// behind `requireAdmin` (pinned by adminReadMethods.guard.test.ts). Live audit
// only: the route reads the archive cutoff and shows the measure as not
// measured for weeks before it (SB-6).
//
// THE SERVER-SIDE EXISTENCE CHECK (credits boost slice 4b.2, SA CR-1):
// `hasFindingEntry` answers one yes / no: does this account already hold a
// `BOS_BOOST_FLAGGED` entry with this reason on this purchase? It is scoped
// `.eq('user_id', accountId)` (the purchase row's own account, never a request
// value), returns no row and no `details` (`count: 'exact', head: true`), and
// its only caller is `lib/business-os/boost/boostReconcileDeps.ts` (pinned by
// test), so the nightly reconcile pass records a repeating finding once.

import { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, Logger } from '@/lib/logger';
import { AI_ACTION_ENTITY_TYPE, AI_ACTION_EVENT_PREFIX } from '@/lib/audit/requestSchemas';
import { OWNER_HIDDEN_ENTITY_TYPES, isOwnerHiddenFilter } from '@/lib/audit/ownerVisibility';
import type { AuditSeverity } from '@/lib/audit/types';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import type { AdminLeadAlertNotSentRow, AgentRepositoryResult as RepositoryResult } from './types';
import { readAllPages } from './adminPagedRead';

/**
 * The columns an owner may read: exactly the fields the /monitoring page uses,
 * plus the two ids. Not `hash` (the tamper hash) and not `user_email`.
 */
/**
 * How many audit rows one behaviour read will scan.
 *
 * `audit_trail` is shared with the agent platform and that side is far noisier,
 * so a window that looks small in Business OS terms can still be thousands of
 * rows. A cap keeps the read bounded; `OwnerActionCount` carries enough for a
 * caller to notice it was hit.
 */
const OWNER_ACTIVITY_SCAN_CAP = 5000;

/**
 * FF-3 tranche A (finance follow-ups bundle, SA-WP-FU FU-C3): the scan is read
 * in pages of at most 1,000 rows. PostgREST returns at most `max-rows` (1,000)
 * per request and does not say it cut, so a single `.limit(5000)` silently
 * stopped at 1,000. The cap above is unchanged; it is now reachable.
 */
const OWNER_ACTIVITY_PAGE = 1000;

/**
 * What counts as the owner operating their BUSINESS, as opposed to the agent
 * platform running underneath them.
 *
 * Defined once, here, because every behaviour detector needs the same answer
 * and a detector with its own regex would quietly measure something else. On
 * the reporting account these prefixes select 611 of 615 rows in a 30-day
 * window; everything excluded is `AGENTKIT_*`, `PILOT_*`, `MEMORY_*`,
 * `ORCHESTRATOR_*`, `AIS_*` and `AGENT_*` telemetry, which says nothing about
 * how the owner runs their business.
 */
export const BUSINESS_OS_ACTION_PREFIXES = [
  'BUSINESS_',
  'SCHEDULING_',
  'PAYMENT_',
  'INVOICE_',
  'PROPOSAL_',
  'CRM_',
  'INTAKE_',
  'WEBSITE_',
  'SETTINGS_',
  'USER_LOGIN',
  'USER_LOGOUT',
] as const;

/** Whether one audit action is the owner operating their business. */
export function isBusinessOsAction(action: string): boolean {
  return BUSINESS_OS_ACTION_PREFIXES.some(prefix => action.startsWith(prefix));
}

/**
 * One kind of thing the owner did, and how often.
 *
 * `days` and `entityIds` are Sets rather than counts because the questions that
 * matter need distinctness: nineteen invoices sent across nineteen days is a
 * routine, and nineteen sent in one afternoon is a backlog being cleared. The
 * two call for different cards.
 */
export interface OwnerActionCount {
  action: string;
  entityType: string | null;
  count: number;
  /** Distinct YYYY-MM-DD the action occurred on. */
  days: Set<string>;
  /** Distinct entities it was done to. */
  entityIds: Set<string>;
  lastAt: string;
}

const OWNER_COLUMNS =
  'id, user_id, actor_id, action, entity_type, entity_id, resource_name, changes, details, ' +
  'ip_address, user_agent, session_id, severity, compliance_flags, created_at';

export interface OwnerAuditRow {
  id: string;
  user_id: string | null;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  resource_name: string | null;
  changes: unknown;
  details: unknown;
  ip_address: string | null;
  user_agent: string | null;
  session_id: string | null;
  severity: AuditSeverity | null;
  compliance_flags: string[] | null;
  created_at: string;
}

/** The only columns the admin AI-failures read selects. */
export const ADMIN_AI_FAILURE_COLUMNS = 'id, created_at, entity_id, details';

/**
 * The only columns the G-1 read selects (learning loop Phase B): the reason is
 * projected out of `details` in the query, so no other `details` key is read.
 */
export const ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS = 'id, created_at, entity_id, reason:details->>reason';

/** Upper bound on `listAdminAiFailures`'s limit. */
export const ADMIN_AI_FAILURES_MAX_LIMIT = 50;

export interface AdminAiFailureRow {
  id: string;
  created_at: string;
  /** The action's grouping id (links to its token_usage rows). */
  entity_id: string | null;
  /** AiAuditDetails as stored. Projected to an allow-list by the caller. */
  details: unknown;
}

/**
 * Who is reading, for which request (slice 4, SA C-5). Structurally the same as
 * the admin analytics repository's context, declared here so this owner-scoped
 * repository does not import that admin-only module.
 */
export interface AdminAuditReadContext {
  correlationId: string;
  /** The admin's user id (from `requireAdmin`). Never an email. */
  adminId: string;
}

/** What `countAdminEventsAllAccountsInWindow` may filter on. At least one is required. */
export interface AdminAuditCountFilter {
  /** An exact event name (an AUDIT_EVENTS value). */
  action?: (typeof AUDIT_EVENTS)[keyof typeof AUDIT_EVENTS];
  severity?: AuditSeverity;
}

const AUDIT_SEVERITIES: readonly AuditSeverity[] = ['info', 'warning', 'critical'];

/**
 * The only columns the admin AI-entry join selects (B1b). No `hash`, no
 * `user_email`, no `ip_address`, no `user_agent`. `details` is projected to an
 * allow-list by the caller.
 */
export const ADMIN_AI_ACTION_ENTRY_COLUMNS = 'id, user_id, created_at, entity_id, details';

export const ADMIN_AI_ENTRY_LIMITS = {
  /** Distinct group ids per call, BEFORE the case variants are added (so at most 200 in the IN). */
  MAX_GROUP_IDS: 100,
  /**
   * Rows per call; reaching it means the read was CUT. This is PostgREST's
   * max-rows on this project (every `PAGE_SIZE: 1000` in the credits module
   * relies on the same setting). If max-rows is ever lowered, this cap must
   * follow it, or a silently truncated response would read as complete.
   */
  MAX_ROWS: 1000,
} as const;

const GROUP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdminAiActionEntryRow {
  id: string;
  user_id: string | null;
  created_at: string;
  /** The action's grouping id, as written (case preserved: `entity_id` is text). */
  entity_id: string | null;
  /** AiAuditDetails as stored. Projected to an allow-list by the caller. */
  details: unknown;
}

export interface AdminAiActionEntriesPage {
  rows: AdminAiActionEntryRow[];
  /** `rows.length >= MAX_ROWS`: more may match, so the read is incomplete. */
  reachedLimit: boolean;
}

/** Slice 9: the only columns the price row event read selects. */
export const ADMIN_PRICING_ROW_EVENT_COLUMNS = 'id, action, actor_id, user_id, created_at, entity_id, changes, details';

/** Slice 9: the only columns the Sync run read selects. */
export const ADMIN_PRICING_SYNC_RUN_COLUMNS = 'id, actor_id, user_id, created_at, details';

/** Slice 9: the entity the old per-row pricing audit was written under (row id as entity id). */
export const PRICING_ROW_ENTITY_TYPE = 'ai_pricing';

export const ADMIN_PRICING_AUDIT_LIMITS = {
  /** Price row ids per call: the history's own row cap. */
  MAX_ROW_IDS: 200,
  /** Ids per `.in()` (keeps each request URL short). */
  ROW_ID_CHUNK: 50,
  /** Row events per call; reaching it means older events may be missing. */
  MAX_ROW_EVENTS: 200,
  /** Sync runs per call; reaching it means older runs may be missing. */
  MAX_SYNC_RUNS: 100,
} as const;

export interface AdminPricingRowEvent {
  id: string;
  action: string;
  actor_id: string | null;
  user_id: string | null;
  created_at: string;
  entity_id: string | null;
  /** Untyped legacy JSON: the caller parses it leniently (SA SC9-5). */
  changes: unknown;
  details: unknown;
}

export interface AdminPricingSyncRun {
  id: string;
  actor_id: string | null;
  user_id: string | null;
  created_at: string;
  details: unknown;
}

/**
 * Slice 1e (SQ-51): the only columns the latest-sync read selects. `rate_date`
 * is a PostgREST JSON path alias, so no `details` blob leaves the database.
 * Slice 1f (SA §13.9 SQ-53): `checked_by` is `actor_id`, the acting admin's id
 * (the "who did it" column; `user_id` is only the scope field). So: the time,
 * the feed's rate date and the acting admin's id; no `details` blob, no hash,
 * no email, no ip.
 */
export const ADMIN_EXCHANGE_RATE_SYNC_COLUMNS = 'created_at, rate_date:details->>rateDate, checked_by:actor_id';

/** Slice 1e: the entity the exchange rate audit entries are written under. */
export const EXCHANGE_RATE_ENTITY_TYPE = 'exchange_rate';

/**
 * A real calendar date `YYYY-MM-DD` (UTC round trip). Kept here rather than
 * importing the admin page's `isRealDate`, so this repository takes nothing
 * from `app/`; the rule is the same.
 */
function isCalendarDate(value: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export interface AdminExchangeRateSyncRun {
  /** When the sync ran (the entry's time). */
  checkedAt: string;
  /** The ECB rate date that sync brought (`YYYY-MM-DD`). */
  rateDate: string;
  /** The admin who ran it (`actor_id`, slice 1f); null when the entry has no actor (an old or system entry). */
  checkedBy: string | null;
}

export interface AdminCappedRows<R> {
  rows: R[];
  /** The cap was reached: more may exist. */
  reachedLimit: boolean;
}

export interface OwnerAuditQuery {
  action?: string;
  entityType?: string;
  severity?: AuditSeverity;
  page: number;
  limit: number;
}

export interface OwnerAuditPage {
  logs: OwnerAuditRow[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export class AuditTrailRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'AuditTrailRepository' });
  }

  /**
   * One page of the owner's own audit entries, newest first, never including an
   * owner-hidden entry (an OWNER_HIDDEN_ENTITY_TYPES type or an AI action
   * event; BD-26). `total` counts the same filtered rows.
   */
  async listOwnerEntries(userId: string, q: OwnerAuditQuery): Promise<RepositoryResult<OwnerAuditPage>> {
    const empty: OwnerAuditPage = { logs: [], total: 0, page: q.page, limit: q.limit, hasMore: false };

    // Asking for hidden entries is answered without a query: there are none for an owner.
    if (isOwnerHiddenFilter(q)) {
      return { data: empty, error: null };
    }

    const offset = (q.page - 1) * q.limit;

    try {
      let query = this.supabase
        .from('audit_trail')
        .select(OWNER_COLUMNS, { count: 'exact' })
        .eq('user_id', userId)
        // The primary guard (BD-26). entity_type is NOT NULL, so no ordinary row
        // is lost. The values are fixed identifiers, so no quoting is needed.
        .not('entity_type', 'in', `(${OWNER_HIDDEN_ENTITY_TYPES.join(',')})`)
        // Defence in depth, should an AI event ever be written under another type.
        .not('action', 'like', `${AI_ACTION_EVENT_PREFIX}%`);

      if (q.action) query = query.eq('action', q.action);
      if (q.entityType) query = query.eq('entity_type', q.entityType);
      if (q.severity) query = query.eq('severity', q.severity);

      const { data, error, count } = await query
        .order('created_at', { ascending: false })
        .range(offset, offset + q.limit - 1); // inclusive range

      if (error) throw error;

      const total = count ?? 0;
      return {
        data: {
          logs: (data ?? []) as unknown as OwnerAuditRow[],
          total,
          page: q.page,
          limit: q.limit,
          hasMore: total > offset + q.limit,
        },
        error: null,
      };
    } catch (error) {
      this.logger.error({ err: error, userId, page: q.page, limit: q.limit }, 'Failed to list owner audit entries');
      return { data: null, error: error as Error };
    }
  }

  /**
   * What the OWNER did, for the insight module's behaviour detectors.
   *
   * The insight catalogue reasons only about business OUTCOMES -- a booking was
   * made, an invoice was paid -- and has never been able to see what the owner
   * themselves does. So it can report a cancelled booking and cannot report that
   * the owner typed in 29 bookings by hand last month while a booking page sat
   * published. This is the read that closes that, and the data has been sitting
   * in `audit_trail` the whole time: 611 Business OS owner actions in 30 days on
   * the reporting account, across 37 action types.
   *
   * THREE THINGS THIS MUST GET RIGHT.
   *
   * 1. The BD-26 owner exclusions, exactly as `listOwnerEntries` applies them.
   *    A detector's output is shown to the owner, so an operator-only entry
   *    reaching a card leaks it just as surely as the audit page would. Both
   *    exclusions are here for that reason and
   *    `lib/audit/__tests__/ownerAuditReads.guard.test.ts` is what keeps them.
   *
   * 2. The table is SHARED with the agent platform, which dominates it by
   *    volume -- `AGENTKIT_*`, `PILOT_*`, `MEMORY_*`, `ORCHESTRATOR_*` outnumber
   *    everything Business OS writes. An unfiltered read measures agent
   *    telemetry and calls it owner behaviour. `BUSINESS_OS_ACTION_PREFIXES` is
   *    the single definition of what counts, so no detector invents its own.
   *
   * 3. Counts only. No `details`, no `changes`, no `resource_name`: a behaviour
   *    detector asks HOW OFTEN something was done, never what was in it. Keeping
   *    the payload out means a card cannot accidentally quote a client's name
   *    out of an audit row, and means this read stays cheap.
   *
   * `session_id` is deliberately not returned: it is NULL on these rows, so any
   * session-shaped question ("how long does entering a booking take") is
   * unanswerable and must not be attempted from here.
   */
  async countOwnerActionsSince(
    userId: string,
    since: string
  ): Promise<RepositoryResult<OwnerActionCount[]>> {
    try {
      type OwnerActionRow = { action: string; entity_type: string | null; entity_id: string | null; created_at: string };
      const rows: OwnerActionRow[] = [];
      // FF-3: offset pages of <= 1,000, a total order (`id` breaks created_at ties, SA-Q-FU-7), the
      // same user and BD-26 filters on EVERY page; a page error fails the whole read (never a partial count).
      for (let offset = 0; offset < OWNER_ACTIVITY_SCAN_CAP; offset += OWNER_ACTIVITY_PAGE) {
        const size = Math.min(OWNER_ACTIVITY_PAGE, OWNER_ACTIVITY_SCAN_CAP - offset);
        const { data, error } = await this.supabase
          .from('audit_trail')
          .select('action, entity_type, entity_id, created_at')
          .eq('user_id', userId)
          .gte('created_at', since)
          // The two BD-26 exclusions, identical to listOwnerEntries.
          .not('entity_type', 'in', `(${OWNER_HIDDEN_ENTITY_TYPES.join(',')})`)
          .not('action', 'like', `${AI_ACTION_EVENT_PREFIX}%`)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + size - 1);

        if (error) throw error;

        const page = (data ?? []) as OwnerActionRow[];
        rows.push(...page);
        if (page.length < size) break;
      }

      if (rows.length >= OWNER_ACTIVITY_SCAN_CAP) {
        // Counts only: never an action name or an entity id.
        this.logger.warn({ userId, scanned: rows.length, cap: OWNER_ACTIVITY_SCAN_CAP }, 'Owner action scan hit its row cap; counts are a floor');
      }

      /*
       * Grouped in memory rather than by the database.
       *
       * PostgREST cannot GROUP BY without an RPC, and the alternative -- a view
       * or a function -- is a migration for an aggregate over at most
       * OWNER_ACTIVITY_SCAN_CAP rows. Revisit if an account ever approaches
       * that cap, which the `scanned` field below is there to reveal.
       */
      const byAction = new Map<string, OwnerActionCount>();

      for (const row of rows) {
        if (!isBusinessOsAction(row.action)) continue;

        const existing = byAction.get(row.action);
        if (existing) {
          existing.count += 1;
          existing.days.add(row.created_at.slice(0, 10));
          if (row.entity_id) existing.entityIds.add(row.entity_id);
          if (row.created_at > existing.lastAt) existing.lastAt = row.created_at;
        } else {
          byAction.set(row.action, {
            action: row.action,
            entityType: row.entity_type,
            count: 1,
            days: new Set([row.created_at.slice(0, 10)]),
            entityIds: new Set(row.entity_id ? [row.entity_id] : []),
            lastAt: row.created_at,
          });
        }
      }

      return { data: [...byAction.values()].sort((a, b) => b.count - a.count), error: null };
    } catch (error) {
      this.logger.error({ err: error, userId, since }, 'Failed to count owner actions');
      return { data: null, error: error as Error };
    }
  }

  /**
   * How many times this owner has done one particular thing lately.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * For the advisor, which offers an automation only once the owner has shown
   * the work is a habit of theirs — "you closed off twelve of these by hand
   * this month, want me to do it?". The audit trail already records the
   * owner's own actions and nothing else writes to it on their behalf, so it
   * is the honest source for that question.
   *
   * `head: true` with an exact count: the rows are never read, only counted,
   * so this is one cheap aggregate rather than a page of entries to length.
   *
   * Returns 0 rather than null on failure. An unreadable count means the offer
   * is not made, which is the same direction `automationApplies` fails in —
   * staying quiet costs the owner a suggestion, while guessing yes puts a
   * recommendation in front of somebody who never asked for it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async countActionSince(
    userId: string,
    action: string,
    since: string
  ): Promise<number> {
    try {
      const { count, error } = await this.supabase
        .from('audit_trail')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('action', action)
        .gte('created_at', since);

      if (error) throw error;
      return count ?? 0;
    } catch (error) {
      this.logger.warn({ err: error, userId, action }, 'Could not count owner actions; not offering the automation');
      return 0;
    }
  }

  /**
   * ADMIN ONLY — see the header. The most recent failed Business OS AI actions
   * of one admin-selected account since `since`, newest first, at most `limit`.
   */
  async listAdminAiFailures(
    accountId: string,
    opts: { since: Date; limit: number }
  ): Promise<RepositoryResult<AdminAiFailureRow[]>> {
    try {
      const limit = Math.min(Math.max(Math.trunc(opts.limit) || 1, 1), ADMIN_AI_FAILURES_MAX_LIMIT);
      const { data, error } = await this.supabase
        .from('audit_trail')
        .select(ADMIN_AI_FAILURE_COLUMNS)
        .eq('user_id', accountId)
        .eq('action', AUDIT_EVENTS.BUSINESS_AI_ACTION_FAILED)
        .gte('created_at', opts.since.toISOString())
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) throw error;
      return { data: (data ?? []) as unknown as AdminAiFailureRow[], error: null };
    } catch (error) {
      this.logger.error({ err: error, accountId }, 'Failed to list the AI failures of an account for admin');
      return { data: null, error: error as Error };
    }
  }
  /**
   * ADMIN ONLY, ONE ACCOUNT — see the header (the seventh exception). The G-1
   * records of `accountId` created in `[since, until)`, oldest first.
   */
  async listAdminLeadAlertNotSentForAccount(
    accountId: string,
    window: { since: Date; until: Date }
  ): Promise<RepositoryResult<AdminLeadAlertNotSentRow[]>> {
    const result = await readAllPages<AdminLeadAlertNotSentRow>('listAdminLeadAlertNotSentForAccount', (from, to) =>
      this.supabase
        .from('audit_trail')
        .select(ADMIN_LEAD_ALERT_NOT_SENT_COLUMNS)
        .eq('user_id', accountId)
        .eq('action', AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT)
        .gte('created_at', window.since.toISOString())
        .lt('created_at', window.until.toISOString())
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
        .then(answer => ({ data: answer.data as unknown as AdminLeadAlertNotSentRow[] | null, error: answer.error }))
    );
    if (result.error || !result.data) {
      this.logger.error({ err: result.error, accountId }, 'Failed to list the lead alert non-sends of an account for admin');
      return { data: null, error: result.error };
    }
    this.logger.info({ accountId, rows: result.data.rows.length }, 'Admin read an account\'s lead alert non-sends');
    return { data: result.data.rows, error: null };
  }

  /**
   * ADMIN ONLY, ALL ACCOUNTS — see the header. The exact number of audit rows,
   * every account, in `[window.start, window.end]` (both inclusive, as the admin
   * audit page's `.gte/.lte`), matching the action and/or severity.
   */
  async countAdminEventsAllAccountsInWindow(
    context: AdminAuditReadContext,
    filter: AdminAuditCountFilter,
    window: { start: string; end: string },
    opts: { signal?: AbortSignal } = {}
  ): Promise<RepositoryResult<number>> {
    try {
      if (!context?.correlationId || !context?.adminId) {
        throw new Error('An admin read context (correlationId, adminId) is required');
      }
      if (!filter?.action && !filter?.severity) {
        throw new Error('An action or a severity is required');
      }
      if (filter.severity && !AUDIT_SEVERITIES.includes(filter.severity)) {
        throw new Error('Unknown severity');
      }
      if (!window || !window.start || !window.end || !(Date.parse(window.start) <= Date.parse(window.end))) {
        throw new Error('A valid window (start <= end) is required');
      }

      let query = this.supabase
        .from('audit_trail')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', window.start)
        .lte('created_at', window.end);
      if (filter.action) query = query.eq('action', filter.action);
      if (filter.severity) query = query.eq('severity', filter.severity);
      if (opts.signal) query = query.abortSignal(opts.signal);

      const { count, error } = await query;
      if (error) throw error;

      // info: a cross-tenant read. The filter and the count only.
      this.logger.info(
        {
          correlationId: context.correlationId,
          adminId: context.adminId,
          method: 'countAdminEventsAllAccountsInWindow',
          action: filter.action,
          severity: filter.severity,
          count: count ?? 0,
        },
        'Admin audit count read across all accounts'
      );
      return { data: count ?? 0, error: null };
    } catch (error) {
      // warn, like the sibling admin reads (AdminTokenUsageAnalyticsRepository):
      // the caller turns a failure into an "unavailable" tile and records it in
      // its own timings, so this is not a fault on its own (SA code review 5).
      this.logger.warn(
        { err: error, correlationId: context?.correlationId, method: 'countAdminEventsAllAccountsInWindow' },
        'Admin audit count read failed'
      );
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  /**
   * ADMIN ONLY, ALL ACCOUNTS — see the header (third exception). Business OS AI
   * action entries whose grouping id is one of `groupIds`, created in
   * `[window.start, window.end)`, newest first, at most `MAX_ROWS`.
   *
   * Filtered by ENTITY TYPE and the two AI ACTIONS, never by severity. Each
   * group id is queried in lower AND upper case: `entity_id` is text and keeps
   * the case of a client-supplied chat turn id, while a charge's `group_id`
   * reads back lower-case (V-14, OQ-6). Never `lower(entity_id)`, which would
   * defeat `idx_audit_trail_entity_id`. A mixed-case id is a known gap (R-6).
   */
  async listAiActionEntriesAllAccountsByGroupIds(
    context: AdminAuditReadContext,
    groupIds: readonly string[],
    window: { start: string; end: string }
  ): Promise<RepositoryResult<AdminAiActionEntriesPage>> {
    try {
      if (!context?.correlationId || !context?.adminId) {
        throw new Error('An admin read context (correlationId, adminId) is required');
      }
      if (!Array.isArray(groupIds) || groupIds.length === 0 || groupIds.length > ADMIN_AI_ENTRY_LIMITS.MAX_GROUP_IDS) {
        throw new Error(`Between 1 and ${ADMIN_AI_ENTRY_LIMITS.MAX_GROUP_IDS} group ids are required`);
      }
      if (!groupIds.every((id) => typeof id === 'string' && GROUP_ID_PATTERN.test(id))) {
        throw new Error('Every group id must be a UUID');
      }
      const startMs = window ? Date.parse(window.start) : NaN;
      const endMs = window ? Date.parse(window.end) : NaN;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !(startMs < endMs)) {
        throw new Error('A valid half-open window (start < end) is required');
      }

      const variants = [...new Set(groupIds.flatMap((id) => [id.toLowerCase(), id.toUpperCase()]))];

      const { data, error } = await this.supabase
        .from('audit_trail')
        .select(ADMIN_AI_ACTION_ENTRY_COLUMNS)
        .eq('entity_type', AI_ACTION_ENTITY_TYPE)
        .in('action', [AUDIT_EVENTS.BUSINESS_AI_ACTION_COMPLETED, AUDIT_EVENTS.BUSINESS_AI_ACTION_FAILED])
        .in('entity_id', variants)
        .gte('created_at', window.start)
        .lt('created_at', window.end)
        .order('created_at', { ascending: false })
        .limit(ADMIN_AI_ENTRY_LIMITS.MAX_ROWS);

      if (error) throw error;
      const rows = (data ?? []) as unknown as AdminAiActionEntryRow[];
      const reachedLimit = rows.length >= ADMIN_AI_ENTRY_LIMITS.MAX_ROWS;

      // info: a cross-tenant read. Counts only: no id list, no details.
      this.logger.info(
        {
          correlationId: context.correlationId,
          adminId: context.adminId,
          method: 'listAiActionEntriesAllAccountsByGroupIds',
          groupIds: groupIds.length,
          rows: rows.length,
          reachedLimit,
        },
        'Admin AI action entries read across all accounts'
      );
      return { data: { rows, reachedLimit }, error: null };
    } catch (error) {
      // warn, like the sibling admin count: the caller marks every undecided
      // row "unknown" and records the failure in its own log line.
      this.logger.warn(
        { err: error, correlationId: context?.correlationId, method: 'listAiActionEntriesAllAccountsByGroupIds' },
        'Admin AI action entries read failed'
      );
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  /**
   * ADMIN ONLY — see the header (slice 9). The old per-row pricing audit
   * entries (created, updated, set to zero) of the given price rows, newest
   * first, at most `MAX_ROW_EVENTS`. Refuses no context, no id, more than
   * `MAX_ROW_IDS` ids or a non-UUID id, before any query.
   */
  async listAdminPricingRowEvents(
    context: AdminAuditReadContext,
    rowIds: readonly string[]
  ): Promise<RepositoryResult<AdminCappedRows<AdminPricingRowEvent>>> {
    try {
      if (!context?.correlationId || !context?.adminId) {
        throw new Error('An admin read context (correlationId, adminId) is required');
      }
      const unique = Array.isArray(rowIds) ? [...new Set(rowIds)] : [];
      if (unique.length === 0 || unique.length > ADMIN_PRICING_AUDIT_LIMITS.MAX_ROW_IDS) {
        throw new Error(`Between 1 and ${ADMIN_PRICING_AUDIT_LIMITS.MAX_ROW_IDS} price row ids are required`);
      }
      if (!unique.every((id) => typeof id === 'string' && GROUP_ID_PATTERN.test(id))) {
        throw new Error('Every price row id must be a UUID');
      }

      const cap = ADMIN_PRICING_AUDIT_LIMITS.MAX_ROW_EVENTS;
      let reachedLimit = false;
      const merged: AdminPricingRowEvent[] = [];
      for (let start = 0; start < unique.length; start += ADMIN_PRICING_AUDIT_LIMITS.ROW_ID_CHUNK) {
        const { data, error } = await this.supabase
          .from('audit_trail')
          .select(ADMIN_PRICING_ROW_EVENT_COLUMNS)
          .eq('entity_type', PRICING_ROW_ENTITY_TYPE)
          .in('action', [AUDIT_EVENTS.AI_PRICING_CREATED, AUDIT_EVENTS.AI_PRICING_UPDATED, AUDIT_EVENTS.AI_PRICING_ZERO_SET])
          .in('entity_id', unique.slice(start, start + ADMIN_PRICING_AUDIT_LIMITS.ROW_ID_CHUNK))
          .order('created_at', { ascending: false })
          .limit(cap);
        if (error) throw error;
        const rows = (data ?? []) as unknown as AdminPricingRowEvent[];
        if (rows.length >= cap) reachedLimit = true;
        merged.push(...rows);
      }
      merged.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
      if (merged.length > cap) reachedLimit = true;
      const rows = merged.slice(0, cap);

      // info: an unscoped admin read. Counts only.
      this.logger.info(
        { correlationId: context.correlationId, adminId: context.adminId, method: 'listAdminPricingRowEvents', rowIds: unique.length, rows: rows.length, reachedLimit },
        'Admin pricing row audit events read'
      );
      return { data: { rows, reachedLimit }, error: null };
    } catch (error) {
      this.logger.warn(
        { err: error, correlationId: context?.correlationId, method: 'listAdminPricingRowEvents' },
        'Admin pricing row audit events read failed'
      );
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  /**
   * ADMIN ONLY — see the header (slice 9). The recorded Sync runs of the old
   * pricing Sync, newest first, at most `MAX_SYNC_RUNS`. Counts only: a run
   * cannot be tied to a model. Refuses no admin context before any query.
   */
  async listAdminPricingSyncRuns(context: AdminAuditReadContext): Promise<RepositoryResult<AdminCappedRows<AdminPricingSyncRun>>> {
    try {
      if (!context?.correlationId || !context?.adminId) {
        throw new Error('An admin read context (correlationId, adminId) is required');
      }
      const cap = ADMIN_PRICING_AUDIT_LIMITS.MAX_SYNC_RUNS;
      const { data, error } = await this.supabase
        .from('audit_trail')
        .select(ADMIN_PRICING_SYNC_RUN_COLUMNS)
        .eq('action', AUDIT_EVENTS.AI_PRICING_SYNCED)
        .eq('entity_type', 'system')
        .eq('entity_id', PRICING_ROW_ENTITY_TYPE)
        .order('created_at', { ascending: false })
        .limit(cap);
      if (error) throw error;
      const rows = (data ?? []) as unknown as AdminPricingSyncRun[];
      const reachedLimit = rows.length >= cap;

      this.logger.info(
        { correlationId: context.correlationId, adminId: context.adminId, method: 'listAdminPricingSyncRuns', rows: rows.length, reachedLimit },
        'Admin pricing Sync runs read'
      );
      return { data: { rows, reachedLimit }, error: null };
    } catch (error) {
      this.logger.warn(
        { err: error, correlationId: context?.correlationId, method: 'listAdminPricingSyncRuns' },
        'Admin pricing Sync runs read failed'
      );
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  /**
   * ADMIN ONLY — see the header (the sixth exception, slice 1e). The newest
   * successful exchange rate sync, or null when the live audit holds none.
   * Refuses a missing admin context before any query; a row whose rate date is
   * not a real date is an error, not a row. Never throws.
   */
  async findLatestAdminExchangeRateSync(context: AdminAuditReadContext): Promise<RepositoryResult<AdminExchangeRateSyncRun | null>> {
    try {
      if (!context?.correlationId || !context?.adminId) {
        throw new Error('An admin read context (correlationId, adminId) is required');
      }
      const { data, error } = await this.supabase
        .from('audit_trail')
        .select(ADMIN_EXCHANGE_RATE_SYNC_COLUMNS)
        .eq('action', AUDIT_EVENTS.EXCHANGE_RATE_SYNC_RUN)
        .eq('entity_type', EXCHANGE_RATE_ENTITY_TYPE)
        .eq('details->>outcome', 'ok')
        .order('created_at', { ascending: false })
        .limit(1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as Array<{ created_at: unknown; rate_date: unknown; checked_by: unknown }>;

      this.logger.info(
        { correlationId: context.correlationId, adminId: context.adminId, method: 'findLatestAdminExchangeRateSync', rows: rows.length },
        'Admin exchange rate sync read'
      );
      const row = rows[0];
      if (!row) return { data: null, error: null };
      if (typeof row.created_at !== 'string' || typeof row.rate_date !== 'string' || !isCalendarDate(row.rate_date)) {
        throw new Error('The latest exchange rate sync entry has no readable time or rate date');
      }
      // Slice 1f (SQ-53): a missing actor is "Unknown user", not an error; any other type is unreadable.
      const checkedBy = row.checked_by ?? null;
      if (checkedBy !== null && typeof checkedBy !== 'string') {
        throw new Error('The latest exchange rate sync entry has an unreadable actor');
      }
      return { data: { checkedAt: row.created_at, rateDate: row.rate_date, checkedBy }, error: null };
    } catch (error) {
      this.logger.warn(
        { err: error, correlationId: context?.correlationId, method: 'findLatestAdminExchangeRateSync' },
        'Admin exchange rate sync read failed'
      );
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  /**
   * SERVER-SIDE EXISTENCE CHECK — see the header. True when the account already
   * holds a `BOS_BOOST_FLAGGED` entry with this `details.reason` on this boost
   * purchase. A head count on the indexed entity id: no row, no details.
   */
  async hasFindingEntry(input: { accountId: string; purchaseId: string; reason: string }): Promise<RepositoryResult<boolean>> {
    try {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuid.test(input?.accountId ?? '') || !uuid.test(input?.purchaseId ?? '')) {
        throw new Error('An account id and a purchase id (UUIDs) are required');
      }
      if (typeof input.reason !== 'string' || input.reason.length < 1 || input.reason.length > 200) {
        throw new Error('A finding reason is required');
      }
      const { count, error } = await this.supabase
        .from('audit_trail')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', input.accountId)
        .eq('entity_type', 'business_os_boost_purchase')
        .eq('entity_id', input.purchaseId)
        .eq('action', AUDIT_EVENTS.BOS_BOOST_FLAGGED)
        .eq('details->>reason', input.reason);
      if (error) throw error;
      return { data: (count ?? 0) > 0, error: null };
    } catch (error) {
      this.logger.warn({ err: error, method: 'hasFindingEntry', purchaseId: input?.purchaseId }, 'Boost finding entry check failed');
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }
}

export const auditTrailRepository = new AuditTrailRepository();

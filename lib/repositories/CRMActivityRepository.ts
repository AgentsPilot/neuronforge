/**
 * CRM Activity Repository
 * Handles all database operations for CRM activities (logs, notes, interactions)
 *
 * Following the repository pattern defined in REPOSITORY_STRATEGY.md
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { readAllPages } from './adminPagedRead';
import { isMissingColumnError } from './supabaseErrorCodes';
import type { AdminEnquiryActivityRow } from './types';

const logger = createLogger({ service: 'CRMActivityRepository' });

// Type definitions
export interface CRMActivity {
  id: string;
  user_id: string;
  contact_id: string;
  activity_type: string; // 'note', 'email', 'call', 'meeting', 'booking', 'payment'
  title: string;
  description: string | null;
  auto_logged: boolean;
  source_capability: string | null; // 'scheduling', 'payments', 'email', 'campaigns', 'manual'
  source_entity_id: string | null;
  activity_date: string;
  created_at: string;
}

export interface CRMActivityInsert {
  user_id: string;
  contact_id: string;
  activity_type: string;
  title: string;
  description?: string | null;
  auto_logged?: boolean;
  source_capability?: string | null;
  source_entity_id?: string | null;
  activity_date?: string;
  /** The mailbox conversation a reply activity belongs to. */
  source_thread_id?: string | null;
  /** The agent's mailbox draft a reply activity came from. */
  source_draft_id?: string | null;
  /** The draft as the agent wrote it, kept beside what was actually sent. */
  draft_body?: string | null;
  /** The client's own message, verbatim from their mailbox (20261158). */
  client_message?: string | null;
}

export interface CRMActivityRepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

/**
 * The activity that records "the owner was alerted about this new lead".
 *
 * Also the claim behind one alert per person (Learning Loop Phase A, A4-R3 and
 * SA ruling W-Q7): both the website path and the mailbox agent's email path
 * write it through `claimLeadAlert`, so a person alerted on once is not alerted
 * on again by the other door.
 */
export const LEAD_ALERT_SENT_ACTIVITY = 'lead_alert_sent';

/**
 * The activity the receptionist files with an email enquiry (`step5e`; the
 * same value `alertOwnerOfEmailEnquiry` reads). Learning loop Phase B, measure 6.
 */
export const ENQUIRY_RECEIVED_ACTIVITY = 'enquiry_received';

/**
 * What the learning loop's lead-alert measure reads (Phase B, B2-R10, SA SB-4):
 * ids, the type and the time. Never `title` or `description` (an email
 * subject, a person's words). Pinned by `adminReadMethods.guard.test.ts`.
 */
export const ADMIN_ENQUIRY_ACTIVITY_COLUMNS = 'id, contact_id, activity_type, created_at';

/** The two activity types a `client_reply_waiting` row is raised from (the gap's own list). */
export const RAISED_REPLY_TYPES = ['reply_drafted', 'reply_needs_owner'];

/** One page of the age-out reads, at PostgREST's max-rows (FF-1d: no single read above 1,000). */
const AGE_OUT_PAGE = 1000;

/**
 * The page `answerActivitiesFor` reads. Exported so the age-out can tell a
 * full page (maybe truncated) from a complete answer (SA F-2a comment 1).
 */
export const ANSWER_ACTIVITIES_PAGE = AGE_OUT_PAGE;

/** A raised client reply, as the age-out step reads it (slice 7, A1-R11). */
export interface RaisedReplyRow {
  id: string;
  user_id: string;
  contact_id: string;
  activity_type: string;
  source_thread_id: string | null;
  source_capability: string | null;
  created_at: string;
}

/** Which door the lead came through. */
export type LeadAlertChannel = 'website' | 'email';

export interface LeadAlertClaimInput {
  userId: string;
  /** The row the claim is written on. */
  contactId: string;
  /**
   * Every contact row of the same person (same address), `contactId` included.
   * `crm_contacts` has no unique address, so one person can be several rows.
   */
  personContactIds?: string[];
  channel: LeadAlertChannel;
  /** The business's language, for the timeline sentence. */
  locale?: string | null;
}

export interface LeadAlertClaim {
  /** True when this call wrote the claim; false when one already existed. */
  claimed: boolean;
  /** The claim row: the one written now, or the one already there. */
  activityId: string | null;
}

export interface CRMActivityListOptions {
  contact_id?: string;
  activity_type?: string;
  source_capability?: string;
  limit?: number;
  offset?: number;
  orderBy?: 'activity_date' | 'created_at';
  orderDirection?: 'asc' | 'desc';
}

export class CRMActivityRepository {
  private supabase: SupabaseClient;

  constructor(supabaseClient: SupabaseClient) {
    this.supabase = supabaseClient;
  }

  /**
   * Create a new activity
   */
  async create(
    activity: CRMActivityInsert
  ): Promise<CRMActivityRepositoryResult<CRMActivity>> {
    try {
      logger.info(
        { userId: activity.user_id, contactId: activity.contact_id, type: activity.activity_type },
        'Creating CRM activity'
      );

      const row = {
        ...activity,
        auto_logged: activity.auto_logged ?? false,
        activity_date: activity.activity_date || new Date().toISOString()
      };

      let { data, error } = await this.supabase
        .from('crm_activities')
        .insert(row)
        .select()
        .single();

      /*
       * RUNNING AHEAD OF 20261158 MUST NOT LOSE THE ROW.
       *
       * `client_message` is additive. If the code deploys before the column
       * exists, the insert names a column PostgREST does not know and the
       * WHOLE row is refused, which would drop every receptionist card. So
       * that one error retries once without it; the activity is written as
       * it would have been before this column existed.
       */
      if (error && 'client_message' in row && isMissingColumnError(error, 'client_message')) {
        logger.warn(
          { userId: activity.user_id, type: activity.activity_type },
          'crm_activities.client_message missing; writing the activity without it'
        );
        const { client_message: _dropped, ...withoutMessage } = row;
        void _dropped;
        ({ data, error } = await this.supabase
          .from('crm_activities')
          .insert(withoutMessage)
          .select()
          .single());
      }

      if (error) throw error;

      logger.info({ activityId: data.id, userId: activity.user_id }, 'CRM activity created');
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, userId: activity.user_id }, 'Failed to create CRM activity');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find activity by ID
   */
  async findById(
    id: string,
    userId: string
  ): Promise<CRMActivityRepositoryResult<CRMActivity>> {
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .single();

      if (error) throw error;

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, activityId: id, userId }, 'Failed to find CRM activity');
      return { data: null, error: error as Error };
    }
  }

  /**
   * List activities with filtering and pagination
   */
  async list(
    userId: string,
    options: CRMActivityListOptions = {}
  ): Promise<CRMActivityRepositoryResult<CRMActivity[]>> {
    try {
      const {
        contact_id,
        activity_type,
        source_capability,
        limit = 50,
        offset = 0,
        orderBy = 'activity_date',
        orderDirection = 'desc'
      } = options;

      let query = this.supabase
        .from('crm_activities')
        .select('*')
        .eq('user_id', userId);

      // Filter by contact
      if (contact_id) {
        query = query.eq('contact_id', contact_id);
      }

      // Filter by activity type
      if (activity_type) {
        query = query.eq('activity_type', activity_type);
      }

      // Filter by source capability
      if (source_capability) {
        query = query.eq('source_capability', source_capability);
      }

      // Ordering
      query = query.order(orderBy, { ascending: orderDirection === 'asc' });

      // Pagination
      query = query.range(offset, offset + limit - 1);

      const { data, error } = await query;

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId, options }, 'Failed to list CRM activities');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get activities for a specific contact
   */
  async getForContact(
    contactId: string,
    userId: string,
    limit: number = 50
  ): Promise<CRMActivityRepositoryResult<CRMActivity[]>> {
    return this.list(userId, {
      contact_id: contactId,
      limit,
      orderBy: 'activity_date',
      orderDirection: 'desc'
    });
  }

  /**
   * Has anything of this kind happened to one entity lately?
   *
   * The read behind a repeat-send gate. `list` cannot answer it: it filters by
   * contact, and a contact may hold two quotes — so a nudge about one would
   * silence the other. The question is always about the ENTITY, which is what
   * `source_entity_id` holds, inside a window, which is what `activity_date`
   * dates.
   *
   * Returns `data: []` for "nothing recent" and an `error` for "could not
   * tell". Callers must keep those apart and refuse on the second: an
   * unreadable history is when a duplicate is most likely, not permission to
   * send one.
   */
  async findRecentForEntity(
    userId: string,
    sourceEntityId: string,
    activityType: string,
    since: string
  ): Promise<CRMActivityRepositoryResult<CRMActivity[]>> {
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('id, activity_type, activity_date, source_entity_id')
        .eq('user_id', userId)
        .eq('source_entity_id', sourceEntityId)
        .eq('activity_type', activityType)
        .gte('activity_date', since)
        .order('activity_date', { ascending: false })
        .limit(5);

      if (error) throw error;

      return { data: (data || []) as CRMActivity[], error: null };
    } catch (error) {
      logger.error(
        { err: error, userId, sourceEntityId, activityType },
        'Failed to read recent activity for entity'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * The text of the agent's draft behind a reply, as the agent wrote it.
   *
   * Read from the `reply_drafted` / `reply_needs_owner` row that filed the
   * draft, scoped to the owner and the contact. `data: null` with no error
   * means no such draft row exists; an `error` means it could not be read.
   */
  async findDraftBody(
    userId: string,
    contactId: string,
    draftId: string
  ): Promise<CRMActivityRepositoryResult<string>> {
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('draft_body')
        .eq('user_id', userId)
        .eq('contact_id', contactId)
        .eq('source_draft_id', draftId)
        .in('activity_type', ['reply_drafted', 'reply_needs_owner'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;

      return { data: (data?.draft_body as string | null | undefined) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, userId, contactId }, 'Failed to read the draft behind a reply');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Which of these entities carry at least one activity of this type.
   *
   * For decisions the owner records as an activity and a surface reads back,
   * such as "Understood" on a late invoice in Needs-you. Same contract as
   * above: `error` means "could not tell", and the caller decides what that
   * costs; an empty set means none.
   */
  async findEntitiesWithActivity(
    userId: string,
    activityType: string,
    sourceEntityIds: string[]
  ): Promise<CRMActivityRepositoryResult<Set<string>>> {
    if (sourceEntityIds.length === 0) return { data: new Set(), error: null };

    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('source_entity_id')
        .eq('user_id', userId)
        .eq('activity_type', activityType)
        .in('source_entity_id', sourceEntityIds);

      if (error) throw error;

      return {
        data: new Set(
          (data || [])
            .map(row => row.source_entity_id as string | null)
            .filter((id): id is string => Boolean(id))
        ),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId, activityType }, 'Failed to read activities for entities');
      return { data: null, error: error as Error };
    }
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE CLIENT-REPLY AGE-OUT (Learning Loop Phase A slice 7, A1-R11, SA SR-5).
   *
   * A `client_reply_waiting` row leaves the card when it is older than the
   * gap's window (`CLIENT_REPLY_WAITING_DAYS`). That drop is RECORDED as an
   * `expired` reaction by the lead-response cron, not left silent. These three
   * reads are what that step needs; the rule that combines them is pure
   * (`lib/business-os/reactions/ageOutReplyWaits.ts`).
   * ───────────────────────────────────────────────────────────────────────────
   */

  /**
   * ⟨unscoped by design, admin only⟩ The `enquiry_received` and
   * `lead_alert_sent` activities of ONE admin-selected account created in
   * `[since, until)`, oldest first (learning loop Phase B, measure 6, B2-R10).
   *
   * Its only caller is the admin learning-loop measures route, behind
   * `requireAdmin` (pinned by `adminReadMethods.guard.test.ts`). Paged at
   * 1,000; an ERROR at the ceiling, never a partial list. Logs carry the
   * account id and counts only.
   */
  async listAdminEnquiryActivitiesForAccount(
    accountId: string,
    window: { since: Date; until: Date }
  ): Promise<CRMActivityRepositoryResult<AdminEnquiryActivityRow[]>> {
    const result = await readAllPages<AdminEnquiryActivityRow>('listAdminEnquiryActivitiesForAccount', (from, to) =>
      this.supabase
        .from('crm_activities')
        .select(ADMIN_ENQUIRY_ACTIVITY_COLUMNS)
        .eq('user_id', accountId) // one admin-selected account (B2-R10)
        .in('activity_type', [ENQUIRY_RECEIVED_ACTIVITY, LEAD_ALERT_SENT_ACTIVITY])
        .gte('created_at', window.since.toISOString())
        .lt('created_at', window.until.toISOString())
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
        .then(answer => ({ data: answer.data as AdminEnquiryActivityRow[] | null, error: answer.error }))
    );
    if (result.error || !result.data) {
      logger.error({ err: result.error, method: 'listAdminEnquiryActivitiesForAccount', accountId }, 'Admin enquiry activity read failed');
      return { data: null, error: result.error };
    }
    logger.info(
      { method: 'listAdminEnquiryActivitiesForAccount', accountId, rows: result.data.rows.length },
      'Admin read an account\'s enquiry activities'
    );
    return { data: result.data.rows, error: null };
  }

  /**
   * ⟨unscoped-by-design⟩ The raised client replies of EVERY business whose
   * window closed between `from` and `to` (the cron's age-out sweep, the
   * `durable-queue-drain` precedent for a cron read across users). Each row
   * carries its own `user_id`; every later read and write is scoped to it.
   * Read-only, one bounded page.
   */
  async listRaisedRepliesBetween(
    from: Date,
    to: Date,
    limit: number
  ): Promise<CRMActivityRepositoryResult<RaisedReplyRow[]>> {
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('id, user_id, contact_id, activity_type, source_thread_id, source_capability, created_at')
        .in('activity_type', RAISED_REPLY_TYPES)
        .not('contact_id', 'is', null)
        .gte('created_at', from.toISOString())
        .lt('created_at', to.toISOString())
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(Math.min(Math.max(limit, 1), AGE_OUT_PAGE));

      if (error) throw error;
      return { data: (data ?? []) as RaisedReplyRow[], error: null };
    } catch (error) {
      logger.error({ err: error }, 'Failed to read the client replies leaving the card');
      return { data: null, error: error as Error };
    }
  }

  /**
   * This business's raised replies for these contacts created at or after
   * `since`: a newer row on the same conversation keeps it on the card, so the
   * older one has not really left. User-scoped.
   */
  async listRaisedRepliesSince(
    userId: string,
    contactIds: string[],
    since: Date
  ): Promise<CRMActivityRepositoryResult<RaisedReplyRow[]>> {
    if (contactIds.length === 0) return { data: [], error: null };
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('id, user_id, contact_id, activity_type, source_thread_id, source_capability, created_at')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .in('activity_type', RAISED_REPLY_TYPES)
        .gte('created_at', since.toISOString())
        .limit(AGE_OUT_PAGE);

      if (error) throw error;
      return { data: (data ?? []) as RaisedReplyRow[], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to read the newer client replies');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Which of these contacts carry an activity of one of these types.
   * User-scoped, read-only; `error` means "could not tell".
   *
   * No caller since Advisor Freshness F-2a: the enquiry age-out now reads
   * `answerActivitiesFor`, which returns each answer's type and date so the
   * shared "answered after it arrived" rule can be applied. Kept, not deleted.
   */
  async contactIdsWithActivities(
    userId: string,
    contactIds: string[],
    types: readonly string[]
  ): Promise<CRMActivityRepositoryResult<Set<string>>> {
    if (contactIds.length === 0) return { data: new Set(), error: null };
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('contact_id')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .in('activity_type', [...types])
        .limit(AGE_OUT_PAGE);

      if (error) throw error;
      return {
        data: new Set(
          ((data ?? []) as Array<{ contact_id: string | null }>)
            .map(row => row.contact_id)
            .filter((id): id is string => Boolean(id))
        ),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to read which enquiries were answered');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The activities of these types on these contacts, with their type and date
   * (the enquiry age-out, OD-9: `answeredEnquiryIds` decides whether each one
   * came after the enquiry). User-scoped, read-only; `error` means "could not
   * tell".
   */
  async answerActivitiesFor(
    userId: string,
    contactIds: string[],
    types: readonly string[]
  ): Promise<
    CRMActivityRepositoryResult<Array<{ contact_id: string | null; activity_type: string | null; activity_date: string | null }>>
  > {
    if (contactIds.length === 0) return { data: [], error: null };
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('contact_id, activity_type, activity_date')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .in('activity_type', [...types])
        .limit(ANSWER_ACTIVITIES_PAGE);

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{ contact_id: string | null; activity_type: string | null; activity_date: string | null }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to read which enquiries were answered');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The `reply_handled` closures for these contacts: a settled conversation
   * did not age out, the owner closed it. User-scoped. Same reading as the gap
   * (per thread; a closure with no thread settles the whole contact).
   */
  async listReplyClosures(
    userId: string,
    contactIds: string[]
  ): Promise<CRMActivityRepositoryResult<Array<{ contact_id: string; source_thread_id: string | null }>>> {
    if (contactIds.length === 0) return { data: [], error: null };
    try {
      const { data, error } = await this.supabase
        .from('crm_activities')
        .select('contact_id, source_thread_id')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .eq('activity_type', 'reply_handled')
        .limit(AGE_OUT_PAGE);

      if (error) throw error;
      return { data: (data ?? []) as Array<{ contact_id: string; source_thread_id: string | null }>, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to read the client-reply closures');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Claim the one owner alert this person gets for a new enquiry.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * SELECT, THEN INSERT, as the `booking_link_*` and `portal_door_sent` claims
   * do: `crm_activities` has no unique index to lean on. SA accepted that for an
   * OWNER-facing alert (ruling W-Q7), because the mailbox agent runs
   * single-flight through the claim on `next_run`, and the worst a race could
   * cost is a second email to the owner, never anything to a client.
   *
   * Asks about the PERSON, not the row: every contact id with the same address
   * is checked, so a website lead who later emails in, or a message filed twice
   * as two contacts, is still one alert.
   *
   * `error` means "could not tell" (or could not write). The email path then
   * sends nothing: a missed alert is better than a repeated one.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async claimLeadAlert(
    input: LeadAlertClaimInput
  ): Promise<CRMActivityRepositoryResult<LeadAlertClaim>> {
    const ids = Array.from(new Set([input.contactId, ...(input.personContactIds ?? [])]));

    try {
      const { data: existing, error: readError } = await this.supabase
        .from('crm_activities')
        .select('id')
        .eq('user_id', input.userId)
        .eq('activity_type', LEAD_ALERT_SENT_ACTIVITY)
        .in('contact_id', ids)
        .limit(1);

      if (readError) throw readError;

      if (existing && existing.length > 0) {
        return {
          data: { claimed: false, activityId: String((existing[0] as { id: string }).id) },
          error: null,
        };
      }
    } catch (error) {
      logger.error(
        { err: error, userId: input.userId, contactId: input.contactId },
        'Could not tell whether this lead was already alerted on'
      );
      return { data: null, error: error as Error };
    }

    const { data: written, error: writeError } = await this.create({
      user_id: input.userId,
      contact_id: input.contactId,
      activity_type: LEAD_ALERT_SENT_ACTIVITY,
      title: activitySentence('lead_alert_sent', {}, input.locale),
      description: JSON.stringify({ kind: LEAD_ALERT_SENT_ACTIVITY, channel: input.channel }),
      auto_logged: true,
      source_capability: 'crm',
      source_entity_id: input.contactId,
    });

    if (writeError || !written) {
      return { data: null, error: writeError ?? new Error('Lead alert claim was not written') };
    }

    return { data: { claimed: true, activityId: written.id }, error: null };
  }

  /**
   * Get recent activities across all contacts
   */
  /** How many activities of these types were written since `since`. */
  async countByTypesSince(
    userId: string,
    types: string[],
    since: Date
  ): Promise<CRMActivityRepositoryResult<number>> {
    try {
      const { count, error } = await this.supabase
        .from('crm_activities')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId)
        .in('activity_type', types)
        .gte('created_at', since.toISOString());

      if (error) throw error;
      return { data: count ?? 0, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to count activities by type');
      return { data: null, error: error as Error };
    }
  }

  async getRecent(
    userId: string,
    limit: number = 20
  ): Promise<CRMActivityRepositoryResult<CRMActivity[]>> {
    return this.list(userId, {
      limit,
      orderBy: 'activity_date',
      orderDirection: 'desc'
    });
  }

  /**
   * Delete activity
   */
  async delete(
    id: string,
    userId: string
  ): Promise<CRMActivityRepositoryResult<void>> {
    try {
      logger.info({ activityId: id, userId }, 'Deleting CRM activity');

      const { error } = await this.supabase
        .from('crm_activities')
        .delete()
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;

      logger.info({ activityId: id, userId }, 'CRM activity deleted');
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, activityId: id, userId }, 'Failed to delete CRM activity');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Log booking activity (auto-logged from scheduling capability)
   *
   * Facts, not a sentence: the drawer composes the wording at render, in the
   * reader's language. These used to write `Booking: {service}` and
   * `Scheduled for {date}` in English, into a database read by three locales.
   */
  async logBooking(
    userId: string,
    contactId: string,
    bookingId: string,
    serviceName: string,
    startTime: string | null,
    timeZone?: string,
    locale?: string
  ): Promise<CRMActivityRepositoryResult<CRMActivity>> {
    return this.create({
      user_id: userId,
      contact_id: contactId,
      activity_type: 'booking',
      title: activitySentence(
        startTime ? 'booking_created_dated' : 'booking_created',
        { service: serviceName, date: activityMoment(startTime, locale, timeZone) || '' },
        locale
      ),
      description: JSON.stringify({
        kind: 'booking_created',
        service: serviceName,
        // Omitted when the booking has no time — a course or a product. Passed
        // through `new Date()` regardless, it rendered as 12/31/1969.
        bookingDate: startTime || undefined,
        timeZone,
      }),
      auto_logged: true,
      source_capability: 'scheduling',
      source_entity_id: bookingId,
      activity_date: startTime || undefined
    });
  }

  // NOTE (Payments plugin P0.4): a `logPayment` helper used to live here. It was DEAD
  // (zero callers) and a double-log footgun — the `log_payment_activity` Postgres trigger
  // (T3) is the sole owner of the `crm_activities` payment row on the succeeded-transaction
  // path. Removed to prevent any future caller from double-logging alongside the trigger.
  //
  // MERGE NOTE (2026-09-02, D24): the feature branch rewrote this helper rather than
  // deleting it, to fix a real bug — it hard-coded `$` into the title regardless of the
  // currency the business actually bills in. Re-verified at the branch tip: still zero
  // callers, so the deletion stands and the trigger remains the single writer. If this is
  // ever revived, format the amount with `Intl.NumberFormat(undefined, { style: 'currency',
  // currency })` — do not reintroduce the hard-coded symbol.

  /**
   * Log email activity (auto-logged from email capability)
   *
   * Kept for a genuinely one-off message. Routine mail about a booking is
   * already recorded by the event it belongs to — logging both put the same
   * thing on the timeline twice, which is what made it unreadable.
   */
  async logEmail(
    userId: string,
    contactId: string,
    emailId: string,
    subject: string,
    sequenceName?: string
  ): Promise<CRMActivityRepositoryResult<CRMActivity>> {
    return this.create({
      user_id: userId,
      contact_id: contactId,
      activity_type: 'email',
      title: subject,
      description: JSON.stringify({
        kind: 'email_sent',
        subject,
        sequence: sequenceName || undefined,
      }),
      auto_logged: true,
      source_capability: 'email_automation',
      source_entity_id: emailId
    });
  }
}

// Singleton export (will be initialized with server-side Supabase client)
import { activitySentence, activityMoment } from '@/lib/business-os/activityText';
import { supabaseServer } from '@/lib/supabaseServer';
export const crmActivityRepository = new CRMActivityRepository(supabaseServer);

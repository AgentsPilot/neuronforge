/**
 * CRM Activity Repository
 * Handles all database operations for CRM activities (logs, notes, interactions)
 *
 * Following the repository pattern defined in REPOSITORY_STRATEGY.md
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';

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
}

export interface CRMActivityRepositoryResult<T> {
  data: T | null;
  error: Error | null;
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

      const { data, error } = await this.supabase
        .from('crm_activities')
        .insert({
          ...activity,
          auto_logged: activity.auto_logged ?? false,
          activity_date: activity.activity_date || new Date().toISOString()
        })
        .select()
        .single();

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

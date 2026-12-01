/**
 * SmartLinkRepository
 * Repository for smart_links and smart_link_clicks tables
 * Handles CRUD operations for trackable short links with attribution
 */

import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { resolveChannel } from '@/lib/business-os/channel-insights/channelFromReferrer';

const logger = createLogger({ service: 'SmartLinkRepository' });

/**
 * Destinations whose arrivals are already recorded as page views. Counting a
 * click to one of these as well would count the same person twice.
 *
 * Only the public website mounts the page-view tracker, so everything else a
 * smart link can point at goes uncounted without this.
 */
const TRACKED_ELSEWHERE = new Set(['website', 'landing']);

/** Clicks per channel per day, shaped like the page-view equivalent. */
export interface SmartLinkVisitRow {
  channel: string;
  metric_date: string;
  views: number;
  visitors: number;
  /** Distinct visitor hashes, so uniques can be counted across the period. */
  visitorIds: string[];
}

export interface SmartLinkMetadata {
  journeyType?: 'contact-only' | 'full';
  serviceIds?: string[];
  flow?: string[];
  destinationType?: 'form' | 'booking';
}

export interface SmartLink {
  id: string;
  user_id: string;
  code: string;
  name: string | null;
  destination_url: string;
  destination_type: 'booking' | 'form' | 'payment' | 'landing' | 'website' | null;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  click_count: number;
  conversion_count: number;
  revenue_cents: number;
  is_active: boolean;
  metadata: SmartLinkMetadata | null;
  created_at: string;
  updated_at: string;
}

export interface SmartLinkCreate {
  name?: string;
  destination_url: string;
  destination_type?: SmartLink['destination_type'];
  /**
   * Whether the link is live on creation. Defaults to true — the column's own
   * default — because a link is normally made to be used immediately. Passed as
   * false when the journey behind it cannot run yet, so it is created switched
   * off rather than created broken.
   */
  is_active?: boolean;
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  metadata?: SmartLinkMetadata;
}

export interface SmartLinkUpdate {
  name?: string;
  destination_url?: string;
  destination_type?: SmartLink['destination_type'];
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  is_active?: boolean;
  metadata?: SmartLinkMetadata;
}

export interface SmartLinkClick {
  id: string;
  smart_link_id: string;
  clicked_at: string;
  ip_hash: string | null;
  user_agent: string | null;
  referer: string | null;
  device_type: 'desktop' | 'mobile' | 'tablet' | null;
  country_code: string | null;
  session_id: string | null;
  converted: boolean;
  conversion_type: string | null;
  converted_at: string | null;
}

/**
 * How many people reached each link, and whether the answer is complete.
 *
 * `atCap` is true when the click read hit its ceiling: every count is then a
 * FLOOR, not a total. It rides with the counts because the ceiling applies to
 * the whole read rather than to any one link, so nothing downstream could
 * infer it.
 */
export interface UniqueVisitorCounts {
  counts: Record<string, number>;
  atCap: boolean;
}

export interface SmartLinkRepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

export class SmartLinkRepository {
  private supabase = supabaseServer;

  /**
   * Generate a unique short code for a smart link
   */
  private generateCode(length: number = 6): string {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  /**
   * Create a new smart link
   */
  async create(userId: string, input: SmartLinkCreate): Promise<SmartLinkRepositoryResult<SmartLink>> {
    try {
      // Generate unique code with retry
      let code = this.generateCode(6);
      let attempts = 0;

      while (attempts < 5) {
        const { data: existing } = await this.supabase
          .from('smart_links')
          .select('id')
          .eq('code', code)
          .single();

        if (!existing) break;
        code = this.generateCode(attempts > 2 ? 8 : 6);
        attempts++;
      }

      const { data, error } = await this.supabase
        .from('smart_links')
        .insert({
          user_id: userId,
          code,
          name: input.name || null,
          destination_url: input.destination_url,
          destination_type: input.destination_type || null,
          source: input.source || null,
          medium: input.medium || null,
          campaign: input.campaign || null,
          content: input.content || null,
          metadata: input.metadata || {},
          ...(input.is_active === undefined ? {} : { is_active: input.is_active })
        })
        .select()
        .single();

      if (error) throw error;

      logger.info(
        { userId, linkId: data.id, code: data.code, destinationType: data.destination_type },
        'Smart link created'
      );

      return { data: data as SmartLink, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to create smart link');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find smart link by ID
   */
  /**
   * Active smart links pinned to a particular service.
   *
   * A link with no `metadata.serviceIds` sends people to whatever is bookable
   * at the time, so it is not a reference to any one service and never matches
   * here — it heals itself when a service goes away.
   */
  async findByServiceId(
    serviceId: string,
    userId: string
  ): Promise<SmartLinkRepositoryResult<SmartLink[]>> {
    try {
      const { data, error } = await this.supabase
        .from('smart_links')
        .select('*')
        .eq('user_id', userId)
        .eq('is_active', true)
        .contains('metadata', { serviceIds: [serviceId] });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, serviceId, userId }, 'Failed to find smart links by service');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Switch links off without destroying them or their click history.
   */
  async deactivateMany(
    linkIds: string[],
    userId: string
  ): Promise<SmartLinkRepositoryResult<number>> {
    try {
      if (!linkIds.length) return { data: 0, error: null };

      const { error } = await this.supabase
        .from('smart_links')
        .update({ is_active: false })
        .in('id', linkIds)
        .eq('user_id', userId);

      if (error) throw error;

      logger.info({ userId, count: linkIds.length }, 'Deactivated smart links');
      return { data: linkIds.length, error: null };
    } catch (error) {
      logger.error({ err: error, userId, linkIds }, 'Failed to deactivate smart links');
      return { data: null, error: error as Error };
    }
  }

  async findById(linkId: string, userId: string): Promise<SmartLinkRepositoryResult<SmartLink>> {
    try {
      const { data, error } = await this.supabase
        .from('smart_links')
        .select('*')
        .eq('id', linkId)
        .eq('user_id', userId)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          return { data: null, error: null };
        }
        throw error;
      }

      return { data: data as SmartLink, error: null };
    } catch (error) {
      logger.error({ err: error, linkId, userId }, 'Failed to find smart link');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find smart link by code (for public redirect)
   * No user_id required - this is used by the public redirect endpoint
   */
  async findByCode(code: string): Promise<SmartLinkRepositoryResult<SmartLink>> {
    try {
      const { data, error } = await this.supabase
        .from('smart_links')
        .select('*')
        .eq('code', code)
        .eq('is_active', true)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          logger.debug({ code }, 'Smart link not found');
          return { data: null, error: null };
        }
        throw error;
      }

      return { data: data as SmartLink, error: null };
    } catch (error) {
      logger.error({ err: error, code }, 'Failed to find smart link by code');
      return { data: null, error: error as Error };
    }
  }

  /**
   * List all smart links for a user
   */
  async listByUser(
    userId: string,
    options?: {
      activeOnly?: boolean;
      destinationType?: SmartLink['destination_type'];
      limit?: number;
      offset?: number;
    }
  ): Promise<SmartLinkRepositoryResult<SmartLink[]>> {
    try {
      let query = this.supabase
        .from('smart_links')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (options?.activeOnly) {
        query = query.eq('is_active', true);
      }

      if (options?.destinationType) {
        query = query.eq('destination_type', options.destinationType);
      }

      if (options?.limit) {
        const offset = options.offset || 0;
        query = query.range(offset, offset + options.limit - 1);
      }

      const { data, error } = await query;

      if (error) throw error;

      return { data: data as SmartLink[], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to list smart links');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update a smart link
   */
  async update(
    linkId: string,
    userId: string,
    updates: SmartLinkUpdate
  ): Promise<SmartLinkRepositoryResult<SmartLink>> {
    try {
      const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString()
      };

      if (updates.name !== undefined) updateData.name = updates.name;
      if (updates.destination_url !== undefined) updateData.destination_url = updates.destination_url;
      if (updates.destination_type !== undefined) updateData.destination_type = updates.destination_type;
      if (updates.source !== undefined) updateData.source = updates.source;
      if (updates.medium !== undefined) updateData.medium = updates.medium;
      if (updates.campaign !== undefined) updateData.campaign = updates.campaign;
      if (updates.content !== undefined) updateData.content = updates.content;
      if (updates.is_active !== undefined) updateData.is_active = updates.is_active;
      if (updates.metadata !== undefined) updateData.metadata = updates.metadata;

      const { data, error } = await this.supabase
        .from('smart_links')
        .update(updateData)
        .eq('id', linkId)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      logger.info({ linkId, userId }, 'Smart link updated');
      return { data: data as SmartLink, error: null };
    } catch (error) {
      logger.error({ err: error, linkId, userId }, 'Failed to update smart link');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Delete a smart link (soft delete by setting is_active = false)
   */
  async delete(linkId: string, userId: string): Promise<SmartLinkRepositoryResult<void>> {
    try {
      /*
       * A real delete, not a deactivation.
       *
       * This used to set `is_active: false`, which spent the one flag the
       * product needs for switching a link on and off: "Delete" and
       * "Deactivate" became the same action under two names, and nothing could
       * actually remove a link. Activate/Deactivate now own `is_active`, and
       * this owns removal.
       *
       * `smart_link_clicks.smart_link_id` is ON DELETE CASCADE, so this also
       * removes that link's click history and the revenue attributed to it.
       * That is the point of a delete and it is not recoverable — the caller
       * must confirm before reaching here.
       */
      const { error } = await this.supabase
        .from('smart_links')
        .delete()
        .eq('id', linkId)
        .eq('user_id', userId);

      if (error) throw error;

      logger.info({ linkId, userId }, 'Smart link deleted');
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, linkId, userId }, 'Failed to delete smart link');
      return { data: null, error: error as Error };
    }
  }

  // ==================== CLICK TRACKING ====================

  /**
   * Record a click on a smart link
   * This is called by the public redirect endpoint
   */
  async recordClick(
    smartLinkId: string,
    clickData: {
      ipHash?: string;
      userAgent?: string;
      referer?: string;
      deviceType?: 'desktop' | 'mobile' | 'tablet';
      countryCode?: string;
      sessionId?: string;
    }
  ): Promise<SmartLinkRepositoryResult<SmartLinkClick>> {
    try {
      const { data, error } = await this.supabase
        .from('smart_link_clicks')
        .insert({
          smart_link_id: smartLinkId,
          ip_hash: clickData.ipHash || null,
          user_agent: clickData.userAgent || null,
          referer: clickData.referer || null,
          device_type: clickData.deviceType || null,
          country_code: clickData.countryCode || null,
          session_id: clickData.sessionId || null
        })
        .select()
        .single();

      if (error) throw error;

      // Note: click_count is auto-incremented by a trigger in the database
      logger.debug({ smartLinkId, clickId: data.id }, 'Click recorded');
      return { data: data as SmartLinkClick, error: null };
    } catch (error) {
      logger.error({ err: error, smartLinkId }, 'Failed to record click');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The smart link a visitor arrived through, from the session on their page.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * `/go/[code]` records a click against a session id and appends that id to
   * the destination as `_sid`. That session is the ONLY thing tying a later
   * form submission back to the link — nothing else about the submission names
   * it — and the CRM chooses the "Smart Link" chip purely on
   * `source_metadata.smart_link_id` (`components/crm/contactSources`).
   *
   * Without this lookup that id was never resolved, so a client who arrived
   * through a smart link and filled in the contact form was recorded as having
   * come from the Website.
   *
   * Most recent click wins: a session can legitimately touch more than one
   * link, and the last one is the one that produced the page they submitted
   * from.
   * ─────────────────────────────────────────────────────────────────────────
   */
  async findLinkBySession(
    sessionId: string
  ): Promise<SmartLinkRepositoryResult<{ id: string; code: string; name: string | null } | null>> {
    try {
      const { data, error } = await this.supabase
        .from('smart_link_clicks')
        /*
         * `clicked_at`, not `created_at`: this table records WHEN THE CLICK
         * HAPPENED and names the column for the event, not for the row.
         *
         * Naming a column that does not exist makes PostgREST reject the whole
         * query (42703), and the caller reads that as "no smart link for this
         * session". So every form submission logged
         * "Could not resolve a smart link from its session" and attribution was
         * silently lost -- the failure was total, and looked like an absence.
         */
        .select('smart_link_id, clicked_at, smart_links ( id, code, name )')
        .eq('session_id', sessionId)
        .order('clicked_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;

      const link = (data as { smart_links?: { id: string; code: string; name: string | null } } | null)
        ?.smart_links;

      return { data: link ?? null, error: null };
    } catch (error) {
      /*
       * Never throws to the caller. This is ENRICHMENT on a capture path: a
       * failure here must cost the chip's precision, never the lead itself.
       */
      logger.warn({ err: error }, 'Could not resolve a smart link from its session');
      return { data: null, error: null };
    }
  }

  /**
   * Mark a click as converted
   */
  async markConversion(
    sessionId: string,
    conversionType: 'booking' | 'form' | 'payment',
    revenueAmountCents?: number
  ): Promise<SmartLinkRepositoryResult<void>> {
    try {
      // Update the click record
      const { data: click, error: clickError } = await this.supabase
        .from('smart_link_clicks')
        .update({
          converted: true,
          conversion_type: conversionType,
          converted_at: new Date().toISOString()
        })
        .eq('session_id', sessionId)
        .select('smart_link_id')
        .single();

      if (clickError) {
        if (clickError.code === 'PGRST116') {
          // No click found with this session - not an error, might be direct traffic
          logger.debug({ sessionId }, 'No click found for session');
          return { data: null, error: null };
        }
        throw clickError;
      }

      /*
       * Counted, not incremented.
       *
       * This used to assign `this.supabase.rpc('increment', { x: 1 })` as the
       * COLUMN VALUE — a query builder object where a number belongs, which is
       * not an increment and cannot become one. It never showed up because
       * nothing called this method until the booking flow was wired to it; the
       * moment it ran, it would have written nonsense into a counter the
       * dashboard reads.
       *
       * Recounting is one extra query and is always right, including after a
       * replay, a backfill or a row deleted by hand. The clicks table is the
       * source of truth; this column is a convenience over it and should never
       * disagree with it.
       */
      const { count: converted } = await this.supabase
        .from('smart_link_clicks')
        .select('id', { count: 'exact', head: true })
        .eq('smart_link_id', click.smart_link_id)
        .eq('converted', true);

      await this.supabase
        .from('smart_links')
        .update({ conversion_count: converted ?? 0, updated_at: new Date().toISOString() })
        .eq('id', click.smart_link_id);

      if (revenueAmountCents) {
        await this.supabase.rpc('increment_revenue', {
          link_id: click.smart_link_id,
          amount: revenueAmountCents
        });
      }

      logger.info({ sessionId, smartLinkId: click.smart_link_id, conversionType }, 'Conversion marked');
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, sessionId }, 'Failed to mark conversion');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get click stats for a smart link
   */
  /**
   * Unique visitors per link, for a whole list in one query.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `getClickStats` answers this for ONE link, and the links list needs it for
   * every row — which would be a request per row. This asks once and folds the
   * rows here, because PostgREST offers no COUNT(DISTINCT) to push the work
   * into the database.
   *
   * Folding client-side means reading the click rows, so the read is capped.
   * When the cap is hit the count is a FLOOR and says so in the log rather than
   * being silently truncated into a number that looks exact.
   */
  async uniqueVisitorsByLink(
    userId: string,
    linkIds: string[],
    days = 30
  ): Promise<SmartLinkRepositoryResult<UniqueVisitorCounts>> {
    try {
      if (linkIds.length === 0) return { data: { counts: {}, atCap: false }, error: null };

      const since = new Date();
      since.setDate(since.getDate() - days);

      /*
       * FF-3 tranche A (finance follow-ups bundle, SA-WP-FU FU-C3): read in pages
       * of at most 1,000 rows. PostgREST returns at most `max-rows` (1,000) per
       * request and does not say it cut, so the single `.limit(20000)` this
       * replaced stopped at 1,000 and the floor warning below could never fire.
       * The ceiling is unchanged. Every page carries the same link scope and a
       * total order (`id` breaks clicked_at ties, SA-Q-FU-7); a page error
       * throws, so the catch below returns no figure, never a partial one.
       */
      const CLICK_SCAN_CEILING = 20000;
      const CLICK_PAGE = 1000;
      const data: Array<{ smart_link_id: unknown; ip_hash: unknown }> = [];
      for (let offset = 0; offset < CLICK_SCAN_CEILING; offset += CLICK_PAGE) {
        const size = Math.min(CLICK_PAGE, CLICK_SCAN_CEILING - offset);
        const { data: page, error } = await this.supabase
          .from('smart_link_clicks')
          .select('smart_link_id, ip_hash')
          .in('smart_link_id', linkIds)
          .gte('clicked_at', since.toISOString())
          .order('clicked_at', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + size - 1);

        if (error) throw error;

        data.push(...(page ?? []));
        if ((page?.length ?? 0) < size) break;
      }

      if (data.length >= CLICK_SCAN_CEILING) {
        logger.warn(
          { userId, cap: CLICK_SCAN_CEILING },
          'Unique visitor counts are a floor: the click read hit its cap'
        );
      }

      /*
       * Who a click belongs to, counted the way the WEBSITE counts it.
       *
       * `WebsiteAnalyticsRepository` does `view.ip_hash || 'unknown'` and adds
       * that to the set, so every click with no identifier collapses into ONE
       * bucket: a single visitor nobody can name. Two figures on the same
       * screen must not be arrived at differently.
       *
       * It is also the only answer that survives scrutiny. This got it wrong
       * twice first: skipping unidentified clicks reported zero visitors for a
       * link that had clicks, and counting each as its own visitor turned one
       * person clicking twice into two people. `session_id` is no help either —
       * `buildAttributionFromRequest` generates a fresh one per request, so
       * grouping by it makes uniques equal clicks exactly.
       *
       * `ip_hash` comes from the forwarded client address, which a local server
       * does not send — so in development everything lands in `unknown` and the
       * count is 1. Note also that the hash is salted with the DATE, so the
       * same visitor tomorrow counts again: this is distinct visitors per day.
       */
      const seen = new Map<string, Set<string>>();

      data.forEach(row => {
        const id = row.smart_link_id as string;
        if (!seen.has(id)) seen.set(id, new Set());
        seen.get(id)!.add((row.ip_hash as string | null) || 'unknown');
      });

      const counts: Record<string, number> = {};
      for (const id of linkIds) counts[id] = seen.get(id)?.size ?? 0;

      /*
       * `atCap` travels with the figures because the caller cannot work it out.
       * The ceiling is on ROWS SCANNED across every link at once, so hitting it
       * makes each count a floor — and which links were cut short is unknowable
       * from the counts themselves. The log line below has said this all along;
       * the screen could not hear it.
       */
      return { data: { counts, atCap: data.length >= CLICK_SCAN_CEILING }, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Could not count unique visitors for links');

      /*
       * ── NO FIGURE IS NOT A FIGURE OF ZERO ───────────────────────────────
       *
       * This returned `{ data: {}, error: null }`, which reads as "every link
       * had no visitors". The caller then wrote `?? 0` and the page printed a
       * confident, un-muted 0 against each one: a business owner was told
       * NOBODY CAME when the truth was WE COULD NOT COUNT. The two are
       * opposite advice — one says change the link, the other says look again
       * later — and the owner had no way to tell which they were reading.
       *
       * Still never fatal, which was the right half of the original intent:
       * the error is handed back so the caller can drop the figure and keep
       * the list. What changes is that the absence is now visible as an
       * absence.
       *
       * A business with NO LINKS is not this case and never reaches here: it
       * returns empty counts above, because "nothing to count" really is zero
       * visitors across zero links.
       */
      return { data: null, error: error as Error };
    }
  }

  async getClickStats(
    linkId: string,
    userId: string,
    days: number = 30
  ): Promise<SmartLinkRepositoryResult<{
    totalClicks: number;
    uniqueVisitors: number;
    conversions: number;
    conversionRate: number;
    clicksByDay: Array<{ date: string; clicks: number }>;
    clicksByDevice: Record<string, number>;
    clicksBySource: Record<string, number>;
  }>> {
    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);

      // Verify ownership
      const { data: link } = await this.supabase
        .from('smart_links')
        .select('id')
        .eq('id', linkId)
        .eq('user_id', userId)
        .single();

      if (!link) {
        return { data: null, error: new Error('Link not found') };
      }

      // Get all clicks for this link in the time range
      const { data: clicks, error } = await this.supabase
        .from('smart_link_clicks')
        .select('clicked_at, ip_hash, device_type, referer, converted')
        .eq('smart_link_id', linkId)
        .gte('clicked_at', startDate.toISOString());

      if (error) throw error;

      // Calculate stats
      const totalClicks = clicks?.length || 0;
      const uniqueIps = new Set(clicks?.map(c => c.ip_hash).filter(Boolean));
      const uniqueVisitors = uniqueIps.size;
      const conversions = clicks?.filter(c => c.converted).length || 0;
      const conversionRate = totalClicks > 0 ? (conversions / totalClicks) * 100 : 0;

      // Clicks by day
      const clicksByDayMap = new Map<string, number>();
      clicks?.forEach(c => {
        const date = c.clicked_at.split('T')[0];
        clicksByDayMap.set(date, (clicksByDayMap.get(date) || 0) + 1);
      });
      const clicksByDay = Array.from(clicksByDayMap.entries())
        .map(([date, clicks]) => ({ date, clicks }))
        .sort((a, b) => a.date.localeCompare(b.date));

      // Clicks by device
      const clicksByDevice: Record<string, number> = {};
      clicks?.forEach(c => {
        const device = c.device_type || 'unknown';
        clicksByDevice[device] = (clicksByDevice[device] || 0) + 1;
      });

      // Clicks by source (from referer domain)
      const clicksBySource: Record<string, number> = {};
      clicks?.forEach(c => {
        if (c.referer) {
          try {
            const domain = new URL(c.referer).hostname.replace('www.', '');
            clicksBySource[domain] = (clicksBySource[domain] || 0) + 1;
          } catch {
            clicksBySource['direct'] = (clicksBySource['direct'] || 0) + 1;
          }
        } else {
          clicksBySource['direct'] = (clicksBySource['direct'] || 0) + 1;
        }
      });

      return {
        data: {
          totalClicks,
          uniqueVisitors,
          conversions,
          conversionRate: Math.round(conversionRate * 100) / 100,
          clicksByDay,
          clicksByDevice,
          clicksBySource
        },
        error: null
      };
    } catch (error) {
      logger.error({ err: error, linkId, userId }, 'Failed to get click stats');
      return { data: null, error: error as Error };
    }
  }

  // ==================== DEFAULT LINKS ====================

  /**
   * Get or create default smart links for a user's conversion pages
   * These are auto-generated links for booking, contact, payment
   */
  async getOrCreateDefaultLinks(
    userId: string,
    userCode: string,
    options?: {
      /**
       * The journey the booking link should carry, from how this business
       * collects — so the link a business is handed on day one runs the flow
       * it described in onboarding rather than the page's generic default.
       * Applied only when the link is created; an existing one is left as the
       * business has since arranged it.
       */
      bookingFlow?: string[];
      /**
       * What to call the links, in the business's own language.
       *
       * The repository has no language of its own — it is called from a route
       * that does — so the words come in rather than being chosen here. Without
       * them a Hebrew account got a link named "Booking Link", in a list it
       * reads right-to-left.
       */
      names?: { booking?: string; contact?: string };
    }
  ): Promise<SmartLinkRepositoryResult<{
    booking: SmartLink | null;
    contact: SmartLink | null;
    payment: SmartLink | null;
  }>> {
    try {
      /*
       * Does a link of this type EXIST — not, is one currently live.
       *
       * This filtered on `is_active`, and the booking link is created inactive
       * by design a few lines below. So the lookup meant to stop this function
       * recreating a link could never see the one link it always creates off:
       * every call minted another. And it is called from onboarding AND from
       * `GET /api/smart-links`, so opening the smart-links page accumulated
       * duplicates, and any link an owner deliberately switched off came back
       * on their next visit.
       *
       * Deactivating is not deleting. A switched-off link still occupies its
       * slot, and the only question here is whether that slot is taken.
       */
      const { data: existing } = await this.supabase
        .from('smart_links')
        .select('*')
        .eq('user_id', userId)
        .in('destination_type', ['booking', 'form', 'payment']);

      const result: {
        booking: SmartLink | null;
        contact: SmartLink | null;
        payment: SmartLink | null;
      } = {
        booking: null,
        contact: null,
        payment: null
      };

      // Find existing links
      result.booking = existing?.find(l => l.destination_type === 'booking') as SmartLink || null;
      result.contact = existing?.find(l => l.destination_type === 'form') as SmartLink || null;
      result.payment = existing?.find(l => l.destination_type === 'payment') as SmartLink || null;

      /*
       * ───────────────────────────────────────────────────────────────────────
       * NO ORIGIN IN A STORED DESTINATION.
       *
       * This built the destination from the platform origin and stored it,
       * so the link
       * carried the environment it was CREATED in for the rest of its life. A
       * link made on localhost sent production visitors to localhost, and one
       * made on a preview deployment kept sending people to that preview after
       * it was replaced.
       *
       * The destination is a path now, and `/go/[code]` resolves it against
       * the request that arrives — which is the only origin that is correct by
       * construction, in every environment, without anything being configured.
       * ───────────────────────────────────────────────────────────────────────
       */

      /**
       * A link still addressed to this account.
       *
       * The account's `user_code` is what a public link resolves through, and
       * it is regenerated whenever the business profile is recreated — running
       * onboarding again, for instance. The links themselves survive that, so
       * a link built before the reset keeps pointing at a code the account no
       * longer answers to: it exists, this function reports it ready, and it
       * leads nowhere. Existence was never the property worth checking.
       */
      const addressesThisAccount = (link: SmartLink | null) =>
        !!link && link.destination_url.includes(`/c/${userCode}/`);

      const ensure = async (
        existingLink: SmartLink | null,
        name: string,
        destinationType: 'booking' | 'form',
        path: string
      ): Promise<SmartLink | null> => {
        const destinationUrl = `/c/${userCode}/${path}`;

        if (addressesThisAccount(existingLink)) return existingLink;

        // Repaired rather than replaced: the code in the URL is stale, but the
        // link's own short code may already be written down somewhere, and its
        // click history belongs to this business.
        if (existingLink) {
          // Only the account segment is wrong. A booking link can carry a
          // flow and a set of pre-selected services in its query, and
          // rebuilding the URL from scratch would throw all of that away to
          // fix six characters.
          const repointed = existingLink.destination_url.replace(
            /\/c\/[^/]+\//,
            `/c/${userCode}/`
          );
          const { data: repaired } = await this.update(existingLink.id, userId, {
            destination_url: repointed.includes(`/c/${userCode}/`) ? repointed : destinationUrl
          });
          logger.info(
            { userId, linkId: existingLink.id, destinationType },
            'Repointed a default link at the current user code'
          );
          return repaired || existingLink;
        }

        const flow = destinationType === 'booking' && options?.bookingFlow?.length
          ? `?flow=${options.bookingFlow.join(',')}`
          : '';

        const { data: created } = await this.create(userId, {
          name,
          destination_url: `${destinationUrl}${flow}`,
          destination_type: destinationType,
          /*
           * The booking link is born OFF.
           *
           * A smart link has no publish step — `/go/{code}` serves it the
           * moment it exists — so `is_active` is its only gate. Links made
           * through `POST /api/smart-links` are checked against `journeyGaps`;
           * these defaults call the repository directly and skip that, so
           * onboarding handed out a LIVE booking link with no working hours
           * behind it.
           *
           * Created off rather than gap-checked here: a repository has no
           * business reading profiles and Stripe accounts, and turning it on
           * should be the owner's decision rather than a default's.
           *
           * The contact form stays on — it sells nothing and cannot dead-end.
           */
          ...(destinationType === 'booking' ? { is_active: false } : {}),
          ...(flow ? { metadata: { flow: options!.bookingFlow } } : {})
        });
        return created;
      };

      result.booking = await ensure(result.booking, options?.names?.booking || 'Booking Link', 'booking', 'book');
      result.contact = await ensure(result.contact, options?.names?.contact || 'Contact Form', 'form', 'contact');

      // Payment link is optional - only created when requested
      // because it depends on having paid services

      logger.info({ userId, hasBooking: !!result.booking, hasContact: !!result.contact }, 'Default links ready');
      return { data: result, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to get or create default links');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Smart link clicks per channel per day, for the visits picture.
   *
   * Excludes destinations that are already counted somewhere else. A click
   * redirects to one of our own surfaces, so a link pointing at the public
   * website produces both a click here and a page view in
   * `website_page_views` — the same person arriving once. Booking, form and
   * payment destinations carry no page-view tracker, so a click is the only
   * record that the arrival happened.
   *
   * @param since ISO timestamp.
   */
  async getClickTotalsByChannelSince(
    userId: string,
    since: string
  ): Promise<SmartLinkRepositoryResult<SmartLinkVisitRow[]>> {
    try {
      const { data: links, error: linksError } = await this.supabase
        .from('smart_links')
        .select('id, source, medium, destination_type')
        .eq('user_id', userId);

      if (linksError) throw linksError;

      const counted = new Map<string, { source: string | null }>();
      for (const link of links || []) {
        if (TRACKED_ELSEWHERE.has(link.destination_type as string)) continue;
        counted.set(link.id, { source: link.source });
      }

      if (counted.size === 0) return { data: [], error: null };

      const { data: clicks, error: clicksError } = await this.supabase
        .from('smart_link_clicks')
        .select('smart_link_id, clicked_at, ip_hash')
        .in('smart_link_id', [...counted.keys()])
        .gte('clicked_at', since);

      if (clicksError) throw clicksError;

      // channel|date -> clicks, plus the distinct hashes seen for that bucket
      const buckets = new Map<
        string,
        { channel: string; date: string; views: number; visitors: Set<string> }
      >();

      for (const click of clicks || []) {
        const date = String(click.clicked_at || '').slice(0, 10);
        if (!date) continue;

        // A smart link carries its own utm_source, which is what the channel
        // vocabulary is built on. There is no referrer to fall back to: the
        // click is recorded at the redirect, before any destination is loaded.
        const source = counted.get(click.smart_link_id)?.source ?? null;
        /*
         * A link with no source of its own is still a SMART LINK, not an
         * unknown arrival. It resolved to `direct`, so on the channel card the
         * clicks fed an empty "Direct / unknown" tile while the Smart links
         * contacts sat in another: the visits and the contacts of the same
         * links could never be read side by side.
         */
        const resolved = resolveChannel(null, source).channel;
        const channel = resolved === 'direct' ? 'smart_link' : resolved;
        const key = `${channel}|${date}`;

        const bucket = buckets.get(key) ?? { channel, date, views: 0, visitors: new Set<string>() };
        bucket.views += 1;
        if (click.ip_hash) bucket.visitors.add(click.ip_hash);
        buckets.set(key, bucket);
      }

      const rows: SmartLinkVisitRow[] = [...buckets.values()].map(b => ({
        channel: b.channel,
        metric_date: b.date,
        views: b.views,
        visitors: b.visitors.size,
        visitorIds: [...b.visitors],
      }));

      return { data: rows, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to load smart link clicks by channel');
      return { data: null, error: error as Error };
    }
  }
}

// Singleton export
export const smartLinkRepository = new SmartLinkRepository();

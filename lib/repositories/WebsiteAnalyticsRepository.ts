/**
 * Website Analytics Repository
 * Handles page view tracking and analytics data access
 *
 * Following the repository pattern defined in REPOSITORY_STRATEGY.md
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { resolveChannel } from '@/lib/business-os/channel-insights/channelFromReferrer';
import crypto from 'crypto';

const logger = createLogger({ service: 'WebsiteAnalyticsRepository' });

// ==================== TYPES ====================

export interface PageView {
  id: string;
  page_id: string;
  user_id: string;
  subdomain: string;
  viewed_at: string;
  user_agent: string | null;
  referer: string | null;
  ip_hash: string | null;
  country_code: string | null;
  device_type: string | null;
  session_id: string | null;
  created_at: string;
}

/** One channel's visits on one day. */
export interface ChannelVisitRow {
  channel: string;
  metric_date: string;
  views: number;
  visitors: number;
  /**
   * The distinct visitor hashes in this bucket.
   *
   * Carried through so the caller can count unique people over a whole period
   * rather than adding up daily uniques — someone who visits on Monday and
   * again on Friday is one visitor, not two. Never leaves the server: the API
   * returns counts.
   */
  visitorIds: string[];
  /**
   * Which page the visit landed on. The dashboard breaks visits down by
   * surface, and a landing page built for one campaign is a different thing
   * from the main site even though both live in `website_pages`.
   */
  surface: 'website' | 'landing';
}

/** Bare hostname from a referrer URL, or null when there wasn't one. */
function hostOf(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).hostname;
  } catch {
    // Already a bare host, or unparseable — resolveChannel normalises either.
    return referer;
  }
}

export interface PageViewInsert {
  page_id: string;
  user_id: string;
  subdomain: string;
  user_agent?: string | null;
  referer?: string | null;
  ip_hash?: string | null;
  country_code?: string | null;
  device_type?: string | null;
  session_id?: string | null;
  /** From the landing URL. The referer cannot carry these — it is the PREVIOUS page. */
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  /** The owner viewing their own page. Excluded from every visitor metric. */
  is_owner_view?: boolean;
}

export interface AnalyticsSummary {
  total_views: number;
  unique_visitors: number;
  views_today: number;
  visitors_today: number;
  views_this_month: number;
  visitors_this_month: number;
  views_30d: number;
  visitors_30d: number;
  views_7d: number;
  visitors_7d: number;
}

export interface RepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

// ==================== HELPER FUNCTIONS ====================

/**
 * Set once the missing-salt error has been logged, so a misconfigured
 * deployment logs it once per process rather than on every page view.
 */
let missingSaltReported = false;

/** Test-only: lets each test see the first missing-salt error again. */
export function resetMissingIpHashSaltReportForTests(): void {
  missingSaltReported = false;
}

/** Blank (unset, empty or whitespace-only) counts as absent. */
function nonBlank(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

/**
 * Hash an IP address for privacy-safe unique visitor tracking.
 *
 * Returns `null` when no salt is configured, and the caller stores no hash.
 *
 * THERE IS NO FALLBACK SALT, ON PURPOSE. This used to fall back to a constant
 * when `IP_HASH_SALT` was unset. A constant in public source protects nothing:
 * the hash of any address can be recomputed with it. A missing salt now stores
 * no visitor hash and logs one error naming the variable, so the page view is
 * still recorded and the public site is never affected, while the gap is loud
 * (PROD-1 workplan D-8). `IP_HASH_SALT` is required on Production and Preview
 * in the environment catalogue.
 *
 * A blank explicit `salt` counts as absent, the same as a blank variable. A
 * non-blank salt is used exactly as given, so a given salt hashes as it did
 * before. No minimum length is enforced in code (SA B-7).
 */
export function hashIP(ip: string, salt?: string): string | null {
  const saltValue = nonBlank(salt) ?? nonBlank(process.env.IP_HASH_SALT);
  if (saltValue === undefined) {
    if (!missingSaltReported) {
      missingSaltReported = true;
      // The variable's NAME only: never a value, a length or a hash of one.
      logger.error({ variable: 'IP_HASH_SALT' }, 'IP hash salt not configured; storing no IP hash');
    }
    return null;
  }
  return crypto
    .createHash('sha256')
    .update(ip + saltValue)
    .digest('hex')
    .substring(0, 16); // Use first 16 chars for shorter storage
}

/**
 * Detect device type from user agent
 */
export function detectDeviceType(userAgent: string | null): string {
  if (!userAgent) return 'unknown';

  const ua = userAgent.toLowerCase();

  /*
   * Tablets are tested FIRST, and the order is the whole fix.
   *
   * This used to check mobile/android/iphone before tablet/ipad, which made the
   * tablet branch unreachable for the two most common tablets in existence:
   * every Android tablet's user agent contains "android", and an iPad's
   * contains "mobile". Both were recorded as phones.
   *
   * It matters because the one insight that reads this column compares mobile
   * conversion against desktop. A mobile bucket padded with tablets is not a
   * mobile bucket, and the gap it reports is not a mobile problem.
   */
  if (ua.includes('ipad') || ua.includes('tablet') || ua.includes('kindle') || ua.includes('playbook')) {
    return 'tablet';
  }

  // An Android device WITHOUT "mobile" is a tablet by Google's own convention:
  // Chrome puts "Mobile" in the token only on phones.
  if (ua.includes('android') && !ua.includes('mobile')) {
    return 'tablet';
  }

  if (ua.includes('mobile') || ua.includes('android') || ua.includes('iphone') || ua.includes('ipod')) {
    return 'mobile';
  }

  /*
   * KNOWN LIMIT: an iPad running iPadOS 13 or later reports itself as
   * "Macintosh" with no iPad token at all, so it is indistinguishable from a
   * Mac by user agent alone and lands here as desktop. Separating the two needs
   * a client-side touch-points check; until then this is a deliberate
   * under-count of tablets rather than a bug to hunt.
   */
  return 'desktop';
}

// ==================== REPOSITORY CLASS ====================

export class WebsiteAnalyticsRepository {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  // ==================== WRITE OPERATIONS ====================

  /**
   * Track a page view
   */
  async trackPageView(data: PageViewInsert): Promise<RepositoryResult<PageView>> {
    try {
      const { data: view, error } = await this.supabase
        .from('website_page_views')
        /*
         * Every field the type declares, written.
         *
         * This list used to stop at `session_id`, so four columns the caller
         * computed and passed were silently discarded on the way in: the three
         * UTM parameters and `is_owner_view`. All four read as 0 non-null
         * across every row ever recorded.
         *
         * `is_owner_view` mattered most. The track route works it out correctly
         * and nothing ever stored it, so no visitor metric could exclude the
         * owner — every page-view figure in the product counted the owner
         * previewing their own site as an audience. An insert that names its
         * columns by hand fails exactly this way: silently, and only for the
         * fields somebody forgot.
         */
        .insert({
          page_id: data.page_id,
          user_id: data.user_id,
          subdomain: data.subdomain,
          user_agent: data.user_agent || null,
          referer: data.referer || null,
          ip_hash: data.ip_hash || null,
          country_code: data.country_code || null,
          device_type: data.device_type || null,
          session_id: data.session_id || null,
          utm_source: data.utm_source || null,
          utm_medium: data.utm_medium || null,
          utm_campaign: data.utm_campaign || null,
          is_owner_view: data.is_owner_view ?? false,
        })
        .select()
        .single();

      if (error) throw error;

      logger.debug({ subdomain: data.subdomain, pageId: data.page_id }, 'Tracked page view');
      return { data: view, error: null };
    } catch (error) {
      logger.error({ err: error, subdomain: data.subdomain }, 'Failed to track page view');
      return { data: null, error: error as Error };
    }
  }

  // ==================== READ OPERATIONS ====================

  /**
   * Get analytics summary for a user's website
   * Queries the raw table directly to avoid RLS issues with views
   */
  async getSummary(userId: string, subdomain?: string): Promise<RepositoryResult<AnalyticsSummary>> {
    try {
      /*
       * Bounded to thirty days, and this one is free.
       *
       * The method returns ten figures, four of which are all-time. Its ONE
       * caller — the dashboard stats route — reads three: `visitors_today`,
       * `visitors_7d`, `visitors_30d`. Every one of those windows sits inside
       * thirty days, so a thirty-day floor cannot move any number that anybody
       * reads. The all-time figures it still returns are already unused.
       *
       * Without the floor this pulled every page view ever recorded for the
       * user and counted them in JavaScript. That cost grows with traffic and
       * with nothing else — the numbers it produced stopped changing long
       * before the query stopped getting slower.
       *
       * The predicate now matches `idx_page_views_user_viewed_real`
       * (user_id, viewed_at DESC) WHERE is_owner_view = false, so this becomes
       * a bounded index range scan without a new index.
       *
       * `now` is hoisted here rather than declared again below, so the cutoff
       * and the counters are measured from the same instant. Two `new Date()`
       * calls milliseconds apart could otherwise drop a view that arrived
       * between them.
       *
       * NOTE: this reasoning does NOT extend to `getPageSummary`. That one's
       * all-time totals ARE displayed — see the comment there.
       *
       * The owner previewing their own site is not an audience. Excluding this
       * is the difference between reporting customers and reporting the owner —
       * before the flag existed, every stored view was in fact a preview.
       */
      const now = new Date();
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

      let query = this.supabase
        .from('website_page_views')
        .select('viewed_at, ip_hash')
        .eq('user_id', userId)
        .eq('is_owner_view', false)
        .gte('viewed_at', thirtyDaysAgo.toISOString());

      if (subdomain) {
        query = query.eq('subdomain', subdomain);
      }

      const { data, error } = await query;

      // Log counts/ids only — never full row bodies (M4).
      logger.debug({ recordCount: data?.length ?? 0, userId, subdomain }, 'Analytics summary query result');

      if (error) throw error;

      if (!data || data.length === 0) {
        return {
          data: {
            total_views: 0,
            unique_visitors: 0,
            views_today: 0,
            visitors_today: 0,
            views_this_month: 0,
            visitors_this_month: 0,
            views_30d: 0,
            visitors_30d: 0,
            views_7d: 0,
            visitors_7d: 0
          },
          error: null
        };
      }

      // Calculate date boundaries. `now` and `thirtyDaysAgo` are the ones the
      // query above already used — see the note there on measuring the cutoff
      // and the counters from a single instant.
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      // Aggregate stats
      const allIpHashes = new Set<string>();
      const todayIpHashes = new Set<string>();
      const monthIpHashes = new Set<string>();
      const thirtyDayIpHashes = new Set<string>();
      const sevenDayIpHashes = new Set<string>();

      let viewsToday = 0;
      let viewsThisMonth = 0;
      let views30d = 0;
      let views7d = 0;

      for (const view of data) {
        const viewedAt = new Date(view.viewed_at);
        const ipHash = view.ip_hash || 'unknown';

        allIpHashes.add(ipHash);

        if (viewedAt >= todayStart) {
          viewsToday++;
          todayIpHashes.add(ipHash);
        }

        if (viewedAt >= monthStart) {
          viewsThisMonth++;
          monthIpHashes.add(ipHash);
        }

        if (viewedAt >= thirtyDaysAgo) {
          views30d++;
          thirtyDayIpHashes.add(ipHash);
        }

        if (viewedAt >= sevenDaysAgo) {
          views7d++;
          sevenDayIpHashes.add(ipHash);
        }
      }

      const result = {
        total_views: data.length,
        unique_visitors: allIpHashes.size,
        views_today: viewsToday,
        visitors_today: todayIpHashes.size,
        views_this_month: viewsThisMonth,
        visitors_this_month: monthIpHashes.size,
        views_30d: views30d,
        visitors_30d: thirtyDayIpHashes.size,
        views_7d: views7d,
        visitors_7d: sevenDayIpHashes.size
      };

      logger.debug(
        { userId, subdomain, totalViews: result.total_views, uniqueVisitors: result.unique_visitors },
        'Computed analytics summary stats'
      );

      return {
        data: result,
        error: null
      };
    } catch (error) {
      logger.error({ err: error, userId, subdomain }, 'Failed to get analytics summary');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get daily views for the last N days (for charts)
   */
  async getDailyViews(
    userId: string,
    subdomain: string,
    days: number = 30
  ): Promise<RepositoryResult<Array<{ date: string; views: number; visitors: number }>>> {
    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);

      const { data, error } = await this.supabase
        .from('website_page_views')
        .select('viewed_at, ip_hash')
        .eq('user_id', userId)
        .eq('subdomain', subdomain)
        .gte('viewed_at', startDate.toISOString())
        .order('viewed_at', { ascending: true });

      if (error) throw error;

      // Aggregate by date
      const dailyData: Record<string, { views: number; visitors: Set<string> }> = {};

      (data || []).forEach(view => {
        const date = new Date(view.viewed_at).toISOString().split('T')[0];
        if (!dailyData[date]) {
          dailyData[date] = { views: 0, visitors: new Set() };
        }
        dailyData[date].views++;
        if (view.ip_hash) {
          dailyData[date].visitors.add(view.ip_hash);
        }
      });

      // Convert to array with all dates
      const result: Array<{ date: string; views: number; visitors: number }> = [];
      const currentDate = new Date(startDate);
      const endDate = new Date();

      while (currentDate <= endDate) {
        const dateStr = currentDate.toISOString().split('T')[0];
        result.push({
          date: dateStr,
          views: dailyData[dateStr]?.views || 0,
          visitors: dailyData[dateStr]?.visitors.size || 0
        });
        currentDate.setDate(currentDate.getDate() + 1);
      }

      return { data: result, error: null };
    } catch (error) {
      logger.error({ err: error, userId, subdomain }, 'Failed to get daily views');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get top referrers
   */
  async getTopReferrers(
    userId: string,
    subdomain: string,
    limit: number = 10
  ): Promise<RepositoryResult<Array<{ referer: string; count: number }>>> {
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const { data, error } = await this.supabase
        .from('website_page_views')
        .select('referer')
        .eq('user_id', userId)
        .eq('subdomain', subdomain)
        .not('referer', 'is', null)
        .neq('referer', '')
        .gte('viewed_at', thirtyDaysAgo.toISOString());

      if (error) throw error;

      // Count referrers
      const refererCounts: Record<string, number> = {};
      (data || []).forEach(view => {
        if (view.referer) {
          try {
            const url = new URL(view.referer);
            const domain = url.hostname;
            refererCounts[domain] = (refererCounts[domain] || 0) + 1;
          } catch {
            refererCounts[view.referer] = (refererCounts[view.referer] || 0) + 1;
          }
        }
      });

      // Sort and limit
      const result = Object.entries(refererCounts)
        .map(([referer, count]) => ({ referer, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);

      return { data: result, error: null };
    } catch (error) {
      logger.error({ err: error, userId, subdomain }, 'Failed to get top referrers');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get device breakdown
   */
  async getDeviceBreakdown(
    userId: string,
    subdomain: string
  ): Promise<RepositoryResult<{ desktop: number; mobile: number; tablet: number; unknown: number }>> {
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const { data, error } = await this.supabase
        .from('website_page_views')
        .select('device_type')
        .eq('user_id', userId)
        .eq('subdomain', subdomain)
        .gte('viewed_at', thirtyDaysAgo.toISOString());

      if (error) throw error;

      const breakdown = { desktop: 0, mobile: 0, tablet: 0, unknown: 0 };

      (data || []).forEach(view => {
        const type = view.device_type as keyof typeof breakdown;
        if (type in breakdown) {
          breakdown[type]++;
        } else {
          breakdown.unknown++;
        }
      });

      return { data: breakdown, error: null };
    } catch (error) {
      logger.error({ err: error, userId, subdomain }, 'Failed to get device breakdown');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get analytics summary for a specific page
   *
   * ───────────────────────────────────────────────────────────────────────────
   * DELIBERATELY UNBOUNDED, and the known cost of this method.
   *
   * `getSummary` above takes a thirty-day floor because its only caller reads
   * three figures that all sit inside thirty days. This one cannot: the website
   * page renders `analytics.total_views` and `analytics.unique_visitors`, which
   * are ALL-TIME, and each landing page's row shows its own all-time total. A
   * date floor here would silently shrink numbers already on the screen.
   *
   * So it reads every view row for the page and counts them in JavaScript. At
   * present that is trivial. It grows linearly with traffic, and it is called
   * once per landing page on every load of the website builder, so the cost is
   * rows × pages × concurrent users.
   *
   * The fix is a SQL aggregate — `COUNT(*)` and `COUNT(DISTINCT …)` with
   * `FILTER (WHERE viewed_at >= …)` per window — returning one row instead of
   * thousands, with no change to any figure. Not a date floor. Four details
   * have to match exactly, or the numbers move: an empty `ip_hash` counts as
   * one 'unknown' visitor (see the `|| 'unknown'` below); today and month are
   * date-truncated while 7d and 30d are exact instants; there is no
   * `is_owner_view` filter here, unlike `getSummary`; and the existing
   * `website_analytics_summary` view is NOT a drop-in — it groups by subdomain
   * and uses different boundaries.
   *
   * An index will not help: `idx_website_page_views_page_id` already finds the
   * rows. The cost is the rows returned, not the rows found.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async getPageSummary(pageId: string, userId: string): Promise<RepositoryResult<AnalyticsSummary>> {
    try {
      const { data, error } = await this.supabase
        .from('website_page_views')
        .select('viewed_at, ip_hash')
        .eq('page_id', pageId)
        .eq('user_id', userId);

      if (error) throw error;

      if (!data || data.length === 0) {
        return {
          data: {
            total_views: 0,
            unique_visitors: 0,
            views_today: 0,
            visitors_today: 0,
            views_this_month: 0,
            visitors_this_month: 0,
            views_30d: 0,
            visitors_30d: 0,
            views_7d: 0,
            visitors_7d: 0
          },
          error: null
        };
      }

      // Calculate date boundaries
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      // Aggregate stats
      const allIpHashes = new Set<string>();
      const todayIpHashes = new Set<string>();
      const monthIpHashes = new Set<string>();
      const thirtyDayIpHashes = new Set<string>();
      const sevenDayIpHashes = new Set<string>();

      let viewsToday = 0;
      let viewsThisMonth = 0;
      let views30d = 0;
      let views7d = 0;

      for (const view of data) {
        const viewedAt = new Date(view.viewed_at);
        const ipHash = view.ip_hash || 'unknown';

        allIpHashes.add(ipHash);

        if (viewedAt >= todayStart) {
          viewsToday++;
          todayIpHashes.add(ipHash);
        }

        if (viewedAt >= monthStart) {
          viewsThisMonth++;
          monthIpHashes.add(ipHash);
        }

        if (viewedAt >= thirtyDaysAgo) {
          views30d++;
          thirtyDayIpHashes.add(ipHash);
        }

        if (viewedAt >= sevenDaysAgo) {
          views7d++;
          sevenDayIpHashes.add(ipHash);
        }
      }

      return {
        data: {
          total_views: data.length,
          unique_visitors: allIpHashes.size,
          views_today: viewsToday,
          visitors_today: todayIpHashes.size,
          views_this_month: viewsThisMonth,
          visitors_this_month: monthIpHashes.size,
          views_30d: views30d,
          visitors_30d: thirtyDayIpHashes.size,
          views_7d: views7d,
          visitors_7d: sevenDayIpHashes.size
        },
        error: null
      };
    } catch (error) {
      logger.error({ err: error, pageId, userId }, 'Failed to get page analytics summary');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Check if a page has activity (views)
   * Used to determine whether to warn user before deletion
   */
  async hasPageActivity(pageId: string, userId: string): Promise<RepositoryResult<{ hasActivity: boolean; viewCount: number }>> {
    try {
      const { count, error } = await this.supabase
        .from('website_page_views')
        .select('id', { count: 'exact', head: true })
        .eq('page_id', pageId)
        .eq('user_id', userId);

      if (error) throw error;

      const viewCount = count || 0;
      return {
        data: { hasActivity: viewCount > 0, viewCount },
        error: null
      };
    } catch (error) {
      logger.error({ err: error, pageId, userId }, 'Failed to check page activity');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Visits to this user's hosted pages, grouped by the channel that sent them.
   *
   * Uses the shared `resolveChannel` taxonomy rather than raw referrer hostnames,
   * so these numbers line up with lead attribution and with connector data
   * instead of forming a third vocabulary.
   *
   * Returns per-day rows because visit precedence against GA4 is decided a day
   * at a time — a window total could not express "GA4 covered Monday but not
   * Tuesday".
   */
  async getVisitTotalsByChannelSince(
    userId: string,
    since: string
  ): Promise<RepositoryResult<ChannelVisitRow[]>> {
    try {
      // page_type comes from the joined page: a landing page and the main site
      // are both rows in website_pages and are told apart only by that column.
      const { data, error } = await this.supabase
        .from('website_page_views')
        .select('viewed_at, referer, utm_source, ip_hash, website_pages(page_type)')
        .eq('user_id', userId)
        .eq('is_owner_view', false)
        .gte('viewed_at', since);

      if (error) throw error;

      // channel|date|surface -> views, plus the distinct hashes for that bucket
      const buckets = new Map<
        string,
        { channel: string; date: string; surface: 'website' | 'landing'; views: number; visitors: Set<string> }
      >();

      for (const row of (data as any[]) || []) {
        const date = String(row.viewed_at || '').slice(0, 10);
        if (!date) continue;

        const host = hostOf(row.referer);
        const resolved = resolveChannel(host, row.utm_source).channel;
        // Anything that isn't explicitly a landing page is the site itself —
        // including a view whose page row has gone, which is still a real
        // arrival and must not be dropped.
        const joined = row.website_pages;
        const pageType = Array.isArray(joined) ? joined[0]?.page_type : joined?.page_type;
        const surface: 'website' | 'landing' = pageType === 'landing' ? 'landing' : 'website';
        /*
         * A view nothing outside can be credited for is still a visit to THIS
         * page: the website, or a landing page. Filed under `direct`, the
         * visits sat in "Direct / unknown" while the contacts the same pages
         * produced sat under "Your website", and the card could not show the
         * two side by side. Same rule the contacts follow (`contactChannel`).
         */
        const channel =
          resolved === 'direct' ? (surface === 'landing' ? 'landing_page' : 'website') : resolved;
        const key = `${channel}|${date}|${surface}`;

        const bucket = buckets.get(key) ?? { channel, date, surface, views: 0, visitors: new Set<string>() };
        bucket.views += 1;
        // A null hash means the IP was unknown. Counted as a view but not as an
        // identifiable visitor, rather than collapsing every such view into one.
        if (row.ip_hash) bucket.visitors.add(row.ip_hash);
        buckets.set(key, bucket);
      }

      const rows: ChannelVisitRow[] = [...buckets.values()].map(b => ({
        channel: b.channel,
        metric_date: b.date,
        views: b.views,
        visitors: b.visitors.size,
        visitorIds: [...b.visitors],
        surface: b.surface,
      }));

      return { data: rows, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to load visits by channel');
      return { data: null, error: error as Error };
    }
  }

}

// Singleton export
let instance: WebsiteAnalyticsRepository | null = null;

export function getWebsiteAnalyticsRepository(supabase: SupabaseClient): WebsiteAnalyticsRepository {
  if (!instance) {
    instance = new WebsiteAnalyticsRepository(supabase);
  }
  return instance;
}

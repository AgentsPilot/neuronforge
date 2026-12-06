/**
 * Website Missing CTA Detector
 *
 * Detects live pages that lack clear calls-to-action.
 * Pages without booking widgets, CTAs, or contact forms lose conversions.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorCount, detectorRows } from '../detectorQuery';
import { createLogger } from '@/lib/logger';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

const logger = createLogger({ module: 'WebMissingCtaDetector' });

/**
 * The catalog's own cap on `sections` (100). Named here so the refusal below
 * reads as a deliberate boundary rather than a magic number -- and so it moves
 * with the catalog if that limit ever does.
 */
const CTA_BLOCK_CEILING = 100;

export class WebMissingCtaDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'web_missing_cta',
    name: 'Missing Call-to-Action',
    category: 'acquisition',
    description: 'Detects live pages without booking/contact/CTA blocks',

    watchedMetrics: ['acquisition.page_conversion'],
    documentsEventTypes: ['page.viewed'],

    baselineWindow: 'week',
    thresholdType: 'absolute',
    threshold: 0, // Any page missing CTA
    direction: 'above',
    minSamples: 1,

    /*
     * Severity here is decided by WHICH page is missing its call to action, not
     * by how far a number moved — so the shared `(delta, baseline)` shape does
     * not fit, and this declaration quietly contradicted it. The real logic
     * lives in `severityForPageType` below; this satisfies the interface every
     * detector shares and is not what runs.
     */
    severityFn: (): InsightSeverity => 'medium',

    /*

     * Advisory: nothing can run this yet.

     *

     * It used to name `add_cta_block`, a process that was never built — so the card

     * offered "handle it for me", the server answered 404 on the process, and the

     * insight was never marked acted. Whatever fixes this is a different KIND of

     * action from the four that exist, which all send a message.

     *

     * Declaring nothing is honest: the card shows the finding without a button

     * that cannot work.

     */
    /*
     * Runs even while this category's vector is dark, because a page with no way to get in touch is a fact about the page, not a
     * movement in a metric — and gating it on 25 visitors is circular: the CTA
     * is what turns visitors into enquiries, so the owner would be told why the
     * page does not convert only once it had started converting.
     */
    ignoresVectorMaturity: true,

    eligibleForAutomation: false,
    cooldownHours: 168, // 1 week
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  async evaluate(userId: string): Promise<DetectionResult | null> {
    // Check cooldown
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    /*
     * Live pages, asked as `published = true`.
     *
     * This read `.eq('status', 'live')`. `website_pages` carries BOTH columns
     * for one fact -- `status` text and `published` boolean -- and on every
     * live row they agree (verified 2026-12-04: 7 draft/false, 7 live/true,
     * nothing else). The catalog publishes `published`, so that is the one name
     * this asks by; declaring the second would put two spellings of one fact in
     * front of the planner, which is the drift this migration exists to end.
     */
    const pages = await detectorRows<{
      id: string;
      page_type: string;
      slug: string;
      title: string;
    }>(userId, {
      entity: 'pages',
      where: [{ field: 'published', op: 'eq', value: true }],
      select: ['id', 'page_type', 'slug', 'title'],
    });

    if (pages.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // CTA-type blocks that count as conversion opportunities
    const ctaBlockTypes = ['booking_widget', 'cta', 'contact_form', 'payment_button'];

    /*
     * ONE read for every page, where this ran a query per page.
     *
     * The loop was an N+1 -- a site with twelve live pages made twelve round
     * trips to answer one question -- and it was also the read with no owner
     * filter on it at all: `.eq('page_id', page.id)` was scoped only by where
     * that id came from. `sections` is declared `userScope: { kind: 'relation',
     * relation: 'page' }`, so the compiler scopes it through the page the block
     * belongs to, whether or not the caller passes ids it happens to own.
     */
    const ctaBlocks = await detectorRows<{ page_id: string }>(userId, {
      entity: 'sections',
      where: [
        { field: 'page_id', op: 'in', value: pages.map(page => page.id) },
        { field: 'enabled', op: 'eq', value: true },
        { field: 'block_type', op: 'in', value: ctaBlockTypes },
      ],
      select: ['page_id'],
      limit: CTA_BLOCK_CEILING,
    });

    /*
     * A truncated read cannot answer this question, and the wrong way round.
     *
     * The finding is about pages where a CTA is ABSENT, so a block that did not
     * come back reads as a page without one -- the ceiling would invent the
     * card rather than suppress it. `sections` caps at 100 by catalog, so
     * refuse instead: an unreadable site is not a site with no buttons.
     */
    if (ctaBlocks.length >= CTA_BLOCK_CEILING) {
      logger.warn(
        { userId, blocks: ctaBlocks.length },
        'Too many CTA blocks to tell which pages lack one; not reporting'
      );
      this.logDetection(userId, null);
      return null;
    }

    const pagesWithCta = new Set(ctaBlocks.map(block => block.page_id));
    const pagesWithoutCta = pages.filter(page => !pagesWithCta.has(page.id));

    if (pagesWithoutCta.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate severity based on most important page type missing CTA
    const pageTypes = pagesWithoutCta.map((p) => p.page_type);
    let highestSeverityType = 'other';
    if (pageTypes.includes('homepage')) highestSeverityType = 'homepage';
    else if (pageTypes.includes('landing')) highestSeverityType = 'landing';
    else if (pageTypes.includes('services')) highestSeverityType = 'services';

    const severity = severityForPageType(highestSeverityType);

    // Get page views for affected pages to estimate impact
    const pageIds = pagesWithoutCta.map((p) => p.id);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    /*
     * Also scoped only by proxy before this -- no `user_id` at all, just the id
     * list. `page_views` is a `user_id` column scope, so the compiler adds it.
     */
    const views = await detectorCount(userId, {
      entity: 'page_views',
      where: [
        { field: 'page_id', op: 'in', value: pageIds },
        { field: 'viewed_at', op: 'gte', value: thirtyDaysAgo.toISOString() },
      ],
    });

    /*
     * COUNTED, not collected. This read rows and reported `rows.length`, which
     * is the page size the moment a site passes it -- and `page_views` caps at
     * 1,000 by catalog, which a month of real traffic clears easily. The figure
     * reaches the card as `total_views_30d`, so a ceiling would have been shown
     * to the owner as their traffic.
     *
     * Null rather than a lower bound when even the aggregate was capped: the
     * card still stands without a view count, and "at least 5,000" presented as
     * a total is the honesty rule this module keeps everywhere else.
     */
    const totalViews = views.approximate ? null : views.value;

    // Estimate lost conversions: views × expected conversion rate × avg deal value
    /*
     * No money on this one.
     *
     * The figure was visitors x 2% x £300, and nothing in the platform measures
     * either factor: visitor-to-enquiry is not recorded, and £300 was invented.
     * A page with no way to get in touch is worth saying on its own; inventing
     * what it costs adds nothing the owner can check.
     */
    const estimatedLoss = undefined;

    // Group by page type
    const typeBreakdown = pagesWithoutCta.reduce((acc, p) => {
      acc[p.page_type] = (acc[p.page_type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'acquisition.page_conversion',
      currentValue: pagesWithoutCta.length,
      baselineValue: 0,
      thresholdValue: 0,
      /*
       * Nothing changed by a hundred per cent. This counts pages that have no
       * call to action; there is no before to compare it with, and the narrator
       * reads this field straight out to the owner as a movement. Same
       * fabricated-statistic fix already applied across the other detectors.
       */
      percentChange: 0,
      direction: 'above',
      affectedEntityType: 'page',
      affectedEntityIds: pagesWithoutCta.map((p) => p.id),
      affectedCount: pagesWithoutCta.length,
      estimatedImpactUsd: estimatedLoss,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        pages_without_cta: pagesWithoutCta.length,
        page_type_breakdown: typeBreakdown,
        total_views_30d: totalViews,
        pages: pagesWithoutCta.map((p) => ({
          id: p.id,
          type: p.page_type,
          slug: p.slug,
          title: p.title,
        })),
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}

/**
 * How bad a missing call to action is, by the page it is missing from.
 *
 * A homepage with no way to get in touch is a different problem from a blog
 * post with none, and that judgement is about a page type rather than a metric
 * — which is why it could never sit in the shared `severityFn` shape.
 */
function severityForPageType(pageType: string): InsightSeverity {
  if (pageType === 'homepage') return 'critical';
  if (pageType === 'landing' || pageType === 'services') return 'high';
  return 'medium';
}

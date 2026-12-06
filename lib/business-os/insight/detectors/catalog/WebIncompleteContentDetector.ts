/**
 * Website Incomplete Content Detector
 *
 * Detects pages with empty or incomplete key sections.
 * Missing hero headlines, empty service lists, etc. hurt credibility.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

interface ContentIssue {
  pageId: string;
  pageTitle: string;
  pageType: string;
  section: string;
  issue: string;
  importance: 'critical' | 'high' | 'medium';
}

/**
 * What to call this page on a card.
 *
 * `title || slug` was passed straight through, and both are nullable: a page
 * with neither would have put a literal `null` in front of an owner. The
 * fallback is the page's own TYPE — "homepage", "landing" — which is a fact
 * about the page rather than an invented name, and the field is owner-facing so
 * an empty one reads as a bug.
 */
function pageLabel(page: { title: string | null; slug: string | null; page_type: string }): string {
  return page.title?.trim() || page.slug?.trim() || page.page_type;
}

/** The catalog's own cap on `sections`. A truncated read under-reports here. */
const SECTION_CEILING = 100;

export class WebIncompleteContentDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'web_incomplete_content',
    name: 'Incomplete Website Content',
    category: 'acquisition',
    description: 'Detects empty or incomplete key sections on live pages',

    watchedMetrics: ['acquisition.incomplete_content'],
    documentsEventTypes: [],

    baselineWindow: 'week',
    thresholdType: 'absolute',
    threshold: 0, // Any incomplete critical section
    direction: 'above',
    minSamples: 1,

    severityFn: (criticalCount: number, highCount: number): InsightSeverity => {
      if (criticalCount >= 2) return 'critical';
      if (criticalCount >= 1 || highCount >= 3) return 'high';
      if (highCount >= 1) return 'medium';
      return 'low';
    },

    /*

     * Advisory: nothing can run this yet.

     *

     * It used to name `content_completion_wizard`, a process that was never built — so the card

     * offered "handle it for me", the server answered 404 on the process, and the

     * insight was never marked acted. Whatever fixes this is a different KIND of

     * action from the four that exist, which all send a message.

     *

     * Declaring nothing is honest: the card shows the finding without a button

     * that cannot work.

     */
    /*
     * Runs even while this category's vector is dark, because unfinished copy is true whether or not anybody has read it, and the `conv`
     * vector gates on visitors — so the page would be fixed only after the
     * traffic it was costing had already arrived and left.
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
     * This read `.eq('status', 'live')`. `website_pages` stores that fact
     * TWICE — `status` text and `published` boolean — and they agree on every
     * live row (7 draft/false, 7 live/true, measured 2026-12-04). The catalog
     * declares `published` and deliberately not `status`, so a reader has one
     * way to ask rather than two that can drift. `web_missing_cta` made the
     * same swap.
     */
    const pages = await detectorRows<{
      id: string;
      page_type: string;
      slug: string | null;
      title: string | null;
    }>(userId, {
      entity: 'pages',
      where: [{ field: 'published', op: 'eq', value: true }],
      select: ['id', 'page_type', 'slug', 'title'],
    });

    if (pages.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    /*
     * ONE read for every page's blocks, where this ran a query per page.
     *
     * The loop was an N+1 — a site with twelve live pages made twelve round
     * trips — and it was also the read with no owner filter on it at all:
     * `.eq('page_id', page.id)` was scoped only by where that id came from.
     * `sections` is declared `userScope: { kind: 'relation', relation: 'page' }`,
     * so the compiler reaches the owner through the page the block belongs to.
     *
     * `sections` caps at 100 by catalog, and a truncated read here UNDER-reports
     * — a block that did not come back is a block whose content is not checked,
     * so a page looks complete rather than incomplete. That is the safe
     * direction for this card, unlike `web_missing_cta`, where absence is the
     * finding and truncation had to refuse.
     */
    const allBlocks = await detectorRows<{
      page_id: string;
      block_type: string;
      content: Record<string, unknown> | null;
      enabled: boolean | null;
    }>(userId, {
      entity: 'sections',
      where: [
        { field: 'page_id', op: 'in', value: pages.map(page => page.id) },
        { field: 'enabled', op: 'eq', value: true },
      ],
      select: ['page_id', 'block_type', 'content', 'enabled'],
      limit: SECTION_CEILING,
    });

    const blocksByPage = new Map<string, typeof allBlocks>();
    for (const block of allBlocks) {
      const list = blocksByPage.get(block.page_id) ?? [];
      list.push(block);
      blocksByPage.set(block.page_id, list);
    }

    const issues: ContentIssue[] = [];

    // Check each page's blocks for content issues
    for (const page of pages) {
      const blocks = blocksByPage.get(page.id);
      if (!blocks) continue;

      for (const block of blocks) {
        const content = block.content as Record<string, unknown> | null;

        // Check hero block
        if (block.block_type === 'hero') {
          if (!content?.headline || (content.headline as string).trim() === '') {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'Hero',
              issue: 'Missing headline',
              importance: 'critical',
            });
          }
        }

        // Check services block
        if (block.block_type === 'services') {
          const items = content?.items as unknown[] | undefined;
          if (!items || items.length === 0) {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'Services',
              issue: 'No services listed',
              importance: 'critical',
            });
          }
        }

        // Check testimonials block
        if (block.block_type === 'testimonials') {
          const items = content?.items as unknown[] | undefined;
          if (!items || items.length === 0) {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'Testimonials',
              issue: 'No testimonials added',
              importance: 'high',
            });
          } else if (items.length === 1) {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'Testimonials',
              issue: 'Only 1 testimonial (add more for credibility)',
              importance: 'medium',
            });
          }
        }

        // Check pricing block
        if (block.block_type === 'pricing') {
          const items = content?.items as unknown[] | undefined;
          if (!items || items.length === 0) {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'Pricing',
              issue: 'No pricing plans defined',
              importance: 'high',
            });
          }
        }

        // Check about block
        if (block.block_type === 'about') {
          if (!content?.text || (content.text as string).trim().length < 50) {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'About',
              issue: 'About section is too short or empty',
              importance: 'medium',
            });
          }
        }

        // Check CTA block
        if (block.block_type === 'cta') {
          /*
           * The keys a CTA block actually stores its label under.
           *
           * This asked for `content.buttonText`, which nothing has ever
           * written: the generator stores `cta_text` and the renderer reads
           * `button_text || cta_text`. So the detector reported "CTA missing
           * button text" — at high importance — on every site ever generated,
           * including the ones whose button was perfectly fine.
           */
          const buttonText = content?.cta_text || content?.button_text;
          if (!content?.title || !buttonText) {
            issues.push({
              pageId: page.id,
              pageTitle: pageLabel(page),
              pageType: page.page_type,
              section: 'CTA',
              issue: 'CTA missing title or button text',
              importance: 'high',
            });
          }
        }
      }
    }

    if (issues.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Count by importance
    const criticalCount = issues.filter((i) => i.importance === 'critical').length;
    const highCount = issues.filter((i) => i.importance === 'high').length;

    // Calculate severity
    const severity = this.definition.severityFn(criticalCount, highCount);

    // Group by page
    const issuesByPage = issues.reduce((acc, issue) => {
      if (!acc[issue.pageId]) {
        acc[issue.pageId] = {
          pageTitle: issue.pageTitle,
          pageType: issue.pageType,
          issues: [],
        };
      }
      acc[issue.pageId].issues.push({
        section: issue.section,
        issue: issue.issue,
        importance: issue.importance,
      });
      return acc;
    }, {} as Record<string, { pageTitle: string; pageType: string; issues: Array<{ section: string; issue: string; importance: string }> }>);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'acquisition.incomplete_content',
      currentValue: issues.length,
      baselineValue: 0,
      thresholdValue: 0,
      /*
       * Nothing changed by a hundred per cent.
       *
       * This detector counts: there is no baseline to have moved from, and a
       * hardcoded 100 reached the narrator as a real measurement. It produced
       * sentences like "a 100% increase in risk compared to your usual client
       * retention" and "a 100% increase in your expected cash flow" — arithmetic
       * presented as a trend, about a base of zero.
       *
       * `hasRealBaseline` now keeps the figure out of the prompt, but that guard
       * reads `baselineValue`, so it is the second line of defence. This is the
       * first: a count reports no change, because none was measured.
       */
      percentChange: 0,
      direction: 'above',
      affectedEntityType: 'page',
      affectedEntityIds: [...new Set(issues.map((i) => i.pageId))],
      affectedCount: issues.length,
      /*
       * No money. This was `critical * 100 + high * 50`, described in its own
       * comment as a "rough impact estimate" — two invented prices per page
       * problem, summed and shown as the owner's currency. An unfinished page
       * is worth saying on its own; nothing here measures what it costs.
       */
      estimatedImpactUsd: undefined,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        total_issues: issues.length,
        critical_issues: criticalCount,
        high_issues: highCount,
        medium_issues: issues.filter((i) => i.importance === 'medium').length,
        issues_by_page: issuesByPage,
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}

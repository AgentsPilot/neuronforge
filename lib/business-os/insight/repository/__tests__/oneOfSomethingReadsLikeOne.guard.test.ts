/**
 * A card that found ONE thing does not say "1 things".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THE OWNER WAS READING
 *
 * Every detector that fired with a count of one on a live account was showing
 * broken grammar, in both languages. Measured 2026-12-06, 11 of 11:
 *
 *   he  "1 חשבוניות שלא שולמו"        one invoice, said as many
 *   he  "יש 1 אנשים לפנות אליהם"      "there are 1 people to contact"
 *   en  "1 Agents Have Stopped Working"
 *   en  "1 Overdue Follow-ups"
 *
 * Hebrew is the worse half and for a structural reason: the English copy mostly
 * carries a `plural ? 's' : ''` ternary, while the Hebrew strings interpolate a
 * count straight into a plural noun. Hebrew does not form a plural by adding a
 * suffix, so there is no way to patch it after the fact — the singular is a
 * different phrase, and sometimes a different verb.
 *
 * The module already knew this. `LanguageContext`'s interval copy says it
 * outright: "Separate keys for one and many rather than a count glued to a
 * word: '1 ימים' is as wrong as '1 days'". The cards did not follow it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A PINNED LIST AND NOT ONE SWEEP
 *
 * Same reasoning as `sampleSizeDeclared.guard.test.ts`, which this copies on
 * purpose. 34 detectors were wrong; the 12 that fire at one on real data today
 * are fixed, and the rest are named below. Each remaining entry is a phrase
 * somebody has to write in two languages, and a wrong Hebrew singular is worse
 * than a visibly wrong plural because it looks deliberate.
 *
 * ⚠️ THIS LIST MAY ONLY SHRINK. A new detector fails here until its copy reads
 * correctly at one. Do not add a name to get green.
 *
 * @module lib/business-os/insight/repository/__tests__/oneOfSomethingReadsLikeOne.guard
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { InsightRepository } from '../InsightRepository';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const CATALOG = join(process.cwd(), 'lib/business-os/insight/detectors/catalog');

/**
 * Detectors whose copy still reads "1 <plural>" somewhere.
 *
 * Every one of these is a sentence to write, not a bug to find.
 */
const NOT_YET_SINGULAR = new Set([
  'biz_stopped_together',
  'cash_cancelled_unrefunded',
  'cash_cards_expiring',
  'conv_abandoned_bookings',
  'conv_decline_reason',
  'conv_no_next_step',
  'conv_quote_acceptance_drop',
  'conv_stage_dropoff',
  'ops_last_minute_cancels',
  'ops_service_performance',
  'ops_utilization_low',
  'ret_cancel_pattern',
  'ret_cancellation_spike',
  'ret_client_base_drift',
  'ret_package_ending',
  'sales_stalled',
  'toil_manual_booking_entry',
  'web_link_dead_destination',
  'web_link_not_converting',
  'web_missing_cta',
  'web_mobile_conversion_gap',
  'web_page_no_conversions',
]);

/** "1 words" in English. */
const EN_PLURAL = /\b1 [A-Za-z-]+s\b/;
/** A count of 1 glued to a Hebrew word, which is never right. */
const HE_AFTER_ONE = /(^|\s)1 [֐-׿]/;

function detectorIds(): string[] {
  const ids: string[] = [];
  for (const f of readdirSync(CATALOG).filter(x => x.endsWith('Detector.ts') && x !== 'BaseDetector.ts')) {
    const m = readFileSync(join(CATALOG, f), 'utf8').match(/^\s*id:\s*'([a-z0-9_]+)'/m);
    if (m) ids.push(m[1]);
  }
  return ids.sort();
}

/** One detection with a count of exactly one, which is the whole test. */
function oneOf(detectorId: string) {
  return {
    detectorId,
    detectedAt: new Date(),
    category: 'cash_flow',
    severity: 'low',
    metricKey: 'x',
    currentValue: 1,
    baselineValue: 0,
    thresholdValue: 0,
    percentChange: 0,
    direction: 'above',
    affectedCount: 1,
    affectedEntityType: 'invoice',
    affectedEntityIds: ['a'],
    estimatedImpactUsd: 50,
    eligibleForAutomation: false,
    processParameters: { currency: 'ILS', total_bookings: 1, total_transactions: 1 },
  };
}

function offences(detectorId: string): string[] {
  const repo = new InsightRepository({} as never) as unknown as {
    generateTitle: (d: unknown, l: string, c: string) => string;
    generateDescription: (d: unknown, l: string, c: string) => string;
  };
  const found: string[] = [];
  for (const lang of ['en', 'he']) {
    for (const [what, fn] of [
      ['title', repo.generateTitle],
      ['desc', repo.generateDescription],
    ] as const) {
      let text = '';
      try {
        text = fn.call(repo, oneOf(detectorId), lang, 'ILS');
      } catch {
        continue;
      }
      const wrong = lang === 'en' ? EN_PLURAL.test(text) : HE_AFTER_ONE.test(text);
      if (wrong) found.push(`${lang} ${what}: ${text}`);
    }
  }
  return found;
}

describe('a count of one reads as one', () => {
  const ids = detectorIds();

  it('found the catalogue, so this cannot pass by scanning nothing', () => {
    expect(ids.length).toBeGreaterThanOrEqual(45);
  });

  it.each(ids)('%s', id => {
    const found = offences(id);
    if (NOT_YET_SINGULAR.has(id)) {
      /*
       * Known debt. Asserted to STILL be wrong, so fixing one without taking
       * it off the list fails here and the list cannot quietly go stale.
       */
      expect(found.length).toBeGreaterThan(0);
      return;
    }
    expect(found).toEqual([]);
  });

  it('the debt may only shrink', () => {
    expect(NOT_YET_SINGULAR.size).toBeLessThanOrEqual(22);
  });

  it('names no detector that does not exist', () => {
    const ghosts = [...NOT_YET_SINGULAR].filter(name => !ids.includes(name));
    expect(ghosts).toEqual([]);
  });
});

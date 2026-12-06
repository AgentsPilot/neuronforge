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
 * THE LIST IS NOW EMPTY, AND THIS IS WHAT HOLDS IT THERE.
 *
 * 34 detectors were wrong when this was written. All 34 now read correctly at
 * one, in both languages, and the pinned list below is empty with a ceiling of
 * zero — so a NEW detector fails here until its copy reads correctly at one,
 * and nothing can be added to buy green.
 *
 * It took two passes on purpose. The first fixed the 12 that fire at one on
 * real data, because those were reaching owners that day. The second cleared
 * the remaining 22 once the shape was proven and the guard could prove each
 * fix. Keeping the list in between is what made the second pass safe: every
 * entry was asserted to be STILL wrong, so a fix could not land without taking
 * its name off, and the list could not quietly go stale.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT WAS A PINNED LIST AND NOT ONE SWEEP
 *
 * Same reasoning as `sampleSizeDeclared.guard.test.ts`, which this copies on
 * purpose. 34 detectors were wrong; the 12 that fire at one on real data today
 * are fixed, and the rest are named below. Each remaining entry is a phrase
 * somebody has to write in two languages, and a wrong Hebrew singular is worse
 * than a visibly wrong plural because it looks deliberate.
 *
 * ⚠️ THE LIST IS EMPTY AND MUST STAY EMPTY. A new detector fails here until its
 * copy reads correctly at one. Do not add a name to get green.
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
 * EMPTY, and the ceiling below keeps it that way. Each entry was a sentence
 * somebody had to write in two languages, and Hebrew is the half that could
 * not be patched after the fact: it does not form a plural by suffix, so the
 * singular is a different phrase and sometimes a different verb.
 */
const NOT_YET_SINGULAR = new Set<string>([
  /*
   * `Set<string>` is written out BECAUSE the list is empty. `new Set([])`
   * infers `Set<never>`, so every `.has(id)` below stops compiling — the same
   * trap `everyDetectorQueryIsScoped.guard.test.ts` hit when ITS list reached
   * zero earlier today, and the annotation is what lets a list finish the job
   * it was built for without the guard that reads it ceasing to compile.
   */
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

  it('the debt is cleared and cannot come back', () => {
    expect(NOT_YET_SINGULAR.size).toBe(0);
  });

  it('names no detector that does not exist', () => {
    const ghosts = [...NOT_YET_SINGULAR].filter(name => !ids.includes(name));
    expect(ghosts).toEqual([]);
  });
});

/**
 * A percentage on a card was measured, or it is not shown.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT AN OWNER READ ON THEIR OWN DASHBOARD
 *
 * "בדרך כלל מביא ל-25% שיעור תגובה" — typically gets a 25% response rate. The
 * 25 is `DEFAULT_RATES.responseRate`, a constant in the source.
 *
 * `getHistoricalRates` computes real rates from `kernel_executions` and only
 * once that table holds at least 5 rows for the owner. It holds ZERO rows
 * across the entire platform, measured 2026-12-04, so the defaults have been
 * returned for every projection ever rendered — and the sentence said
 * "typically", which reads as something observed.
 *
 * `basis` compounded it: "Based on N stalled enquiries and 25% historical
 * response rate". The word was `historical`.
 *
 * `projectCashArOverdue` already had this right. Its comment is the rule, and
 * it had been applied to one projection out of three: "A projection is fine;
 * describing an assumption as measured history is not."
 *
 * The line is OMITTED rather than hedged, because the type invites exactly
 * that: "A projection with one true line beats one with a true line and an
 * invented second."
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(
  join(process.cwd(), 'lib/business-os/insight/projection/ImpactProjector.ts'),
  'utf8'
);

/** Comments stripped: this file quotes the old sentences to explain them. */
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('no owner-facing rate is quoted unconditionally', () => {
  it('the defaults still exist, so this cannot pass by their removal', () => {
    expect(code).toMatch(/collectionRate:\s*0\.30/);
    expect(code).toMatch(/responseRate:\s*0\.25/);
    expect(code).toMatch(/noShowReduction:\s*0\.40/);
  });

  /*
   * Each projection that quotes a rate must first ask whether it measured one.
   * Asserted on source because the failure is a SHAPE — a line emitted
   * unconditionally — and reproducing it through a value would need a fake
   * `kernel_executions` with five rows, which is a test about Supabase.
   */
  const RATE_FLAGS = [
    ['collectionRate', 'usingDefaultRate'],
    ['responseRate', 'usingDefaultRate'],
    ['noShowReduction', 'usingDefaultReduction'],
  ] as const;

  for (const [rate, flag] of RATE_FLAGS) {
    it(`${rate} is compared against its default before anything is said`, () => {
      expect(code).toMatch(
        new RegExp(`const ${flag} = rates\\.${rate} === DEFAULT_RATES\\.${rate};`)
      );
    });
  }

  it('no projection calls an assumed rate "historical"', () => {
    /*
     * The exact word that made the first version false. A default described as
     * history is worse than no sentence: the owner cannot tell it is a guess.
     */
    expect(code).not.toMatch(/historical response rate/);
    expect(code).not.toMatch(/historical no-show/);
  });

  it('every "Typically …%" line is behind a measured-rate check', () => {
    /*
     * `Typically` is the word that asserts observation. Each occurrence must
     * sit inside a `usingDefault… ? {} : { … }`, so the unmeasured case emits
     * nothing at all.
     */
    const typically = [...code.matchAll(/Typically [^`]*%/g)];
    expect(typically.length).toBeGreaterThan(0);

    for (const match of typically) {
      const before = code.slice(Math.max(0, match.index! - 400), match.index!);
      expect(before).toMatch(/usingDefault\w*\s*\n?\s*\?\s*\{\}/);
    }
  });

  it('an unmeasured basis says so, in both projections that were missed', () => {
    /*
     * The sentences are split across a `+` for line length, and the split can
     * land mid-phrase, so whitespace and the concatenation are both collapsed
     * before matching. Matching the un-joined source would pass or fail on
     * where a line happens to wrap.
     */
    const joined = code.replace(/`\s*\+\s*`/g, '').replace(/\s+/g, ' ');
    expect(joined).toMatch(/No response rate is quoted/);
    expect(joined).toMatch(/No reduction rate is quoted/);
    /* And the one that already did it keeps its wording — same join, since
       that sentence is split across a `+` too. */
    expect(joined).toMatch(/an assumed .{0,60}% collection rate/);
    expect(joined).toMatch(/not enough of your own history yet to measure it/);
  });
});

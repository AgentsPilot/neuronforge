/**
 * The deck is ordered by what she actually did, and lifted by what she wants.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PREFERENCE TERM READ 8 OF 71 ROWS
 *
 * `owner_insight_history` records five actions. `loadOwnerHistory` counted
 * three. On the reporting account that is 53 `viewed` rows across 24 detectors
 * and 10 `automated` across 4 going uncounted, against 5 `acted` and 3
 * `dismissed` that were.
 *
 * The two that were dropped are the two that matter most:
 *
 *   `automated`  the STRONGEST act she can take — she handed the work to an
 *                agent and it is still running. `conv_pipeline_stuck`, with 6
 *                of them, scored exactly as if she had never seen the card.
 *   `viewed`     the ONLY signal for a card she reads and leaves. Without it
 *                that was indistinguishable from a card never shown.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND THE SIGNAL FEEDS ITSELF
 *
 * A detector she leaves ranks lower, so it is shown less, so it is left more.
 * That is a demotion which makes itself true — the same shape as hiding work
 * from the sweep that was supposed to do it. Hence a floor, asserted below.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  CATEGORIES_FOR_CONCERN,
  CONCERN_LIFT,
  CONCERN_LIFT_BOTH,
  STATED_LIFT,
  categoriesFor,
  concernMultiplier,
} from '../whatSheCaresAbout';

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { createLogger: () => logger };
});

describe('what she is recorded as caring about can only lift', () => {
  const concerns = { painPoints: ['payment_collection'], goals: ['grow_clients'] };

  it('lifts a finding in a category she is recorded against', () => {
    expect(concernMultiplier('cash_flow', concerns)).toBe(CONCERN_LIFT);
  });

  it('lifts a little more when both lists point at it', () => {
    expect(
      concernMultiplier('cash_flow', {
        painPoints: ['payment_collection'],
        goals: ['get_paid_faster'],
      })
    ).toBe(CONCERN_LIFT_BOTH);
  });

  it('never drops a finding she did not mention', () => {
    /*
     * The reason the asymmetry exists: eight of nine live accounts have NO
     * recorded concerns, so a penalty for non-mention would demote nearly
     * every finding on nearly every account — and on the one account that
     * does carry them it would bury every real finding outside three
     * subjects.
     */
    expect(concernMultiplier('retention', concerns)).toBe(1);
    expect(concernMultiplier('pricing', concerns)).toBe(1);
  });

  it('costs nothing when nothing was recorded, which is the normal case', () => {
    expect(concernMultiplier('cash_flow', { painPoints: null, goals: null })).toBe(1);
    expect(concernMultiplier('cash_flow', { painPoints: [], goals: [] })).toBe(1);
  });

  it('cannot outweigh a severity band', () => {
    /*
     * `SEVERITY_WEIGHTS_MAP` steps 0.25 against a 30-point weight, so one band
     * is 7.5 points of 100. A lift large enough to put a `low` finding above a
     * `critical` one would mean a subject she once mentioned outranked money
     * going missing.
     */
    expect(CONCERN_LIFT_BOTH).toBeLessThan(1.3);
  });

  it('ignores a value the extraction invented', () => {
    /*
     * These come from a model under an instruction to "Be GENEROUS in
     * inference", not from an enum, so an unknown string is expected. A wrong
     * match is worse than no match.
     */
    expect(categoriesFor(['something_nobody_declared'])).toEqual(new Set());
    expect(concernMultiplier('cash_flow', { painPoints: ['nonsense'], goals: null })).toBe(1);
  });

  it('survives a non-string in the array', () => {
    expect(categoriesFor([null as never, 42 as never, 'payment_collection'])).toEqual(
      new Set(['cash_flow'])
    );
  });

  it('matches case and whitespace loosely, since a model wrote the value', () => {
    expect(categoriesFor([' Payment_Collection '])).toEqual(new Set(['cash_flow']));
  });

  it('maps every live-observed value to something', () => {
    /* The six seen on live accounts. A silent miss here is a dead feature. */
    for (const seen of [
      'no_shows',
      'payment_collection',
      'manual_reminders',
      'save_time',
      'grow_clients',
      'automation',
    ]) {
      expect({ seen, mapped: (CATEGORIES_FOR_CONCERN[seen] ?? []).length > 0 }).toEqual({
        seen,
        mapped: true,
      });
    }
  });

  it('points only at categories detectors actually declare', () => {
    /* A map entry naming a category no detector has is a line that never fires. */
    const real = new Set([
      'cash_flow',
      'conversion',
      'retention',
      'acquisition',
      'operations',
      'sales',
      'pricing',
    ]);
    for (const [concern, categories] of Object.entries(CATEGORIES_FOR_CONCERN)) {
      for (const category of categories) {
        expect({ concern, category, real: real.has(category) }).toEqual({
          concern,
          category,
          real: true,
        });
      }
    }
  });
});

describe('the preference term counts every disposition', () => {
  /** The private method, reached the way the existing suites reach it. */
  const scoreOf = async (
    actions: Partial<{
      acted: number;
      dismissed: number;
      snoozed: number;
      automated: number;
      viewed: number;
    }>
  ) => {
    const { InsightPrioritizer } = await import('../InsightPrioritizer');
    const prioritizer = new InsightPrioritizer({} as never);
    const history = {
      detectorActions: new Map([
        [
          'd1',
          { acted: 0, dismissed: 0, snoozed: 0, automated: 0, viewed: 0, ...actions },
        ],
      ]),
      monthlyRevenue: null,
      concerns: { painPoints: null, goals: null },
    };
    return (
      prioritizer as unknown as {
        calculatePreferenceScore: (id: string, h: typeof history) => number;
      }
    ).calculatePreferenceScore('d1', history);
  };

  it('counts handing it to an agent as the strongest act', async () => {
    /*
     * The live case: `conv_pipeline_stuck` with 6 automated and 5 viewed
     * scored the same as a detector she had never been shown.
     */
    const automated = await scoreOf({ automated: 6, viewed: 5 });
    const never = await scoreOf({});

    expect(automated).toBeGreaterThan(never);
  });

  it('ranks acting and automating the same, because both are acting', async () => {
    expect(await scoreOf({ acted: 4, viewed: 4 })).toBe(await scoreOf({ automated: 4, viewed: 4 }));
  });

  it('tells a card she read and left from one she never saw', async () => {
    const left = await scoreOf({ viewed: 6 });
    const never = await scoreOf({});

    expect(left).toBeLessThan(never);
  });

  it('weighs leaving a card less than dismissing one', async () => {
    /*
     * A dismissal is a decision. Reading and moving on may mean she had
     * already dealt with it elsewhere — the caution `learn/attention.ts`
     * records in the name `seenAndLeft`.
     */
    expect(await scoreOf({ viewed: 6 })).toBeGreaterThan(await scoreOf({ dismissed: 6 }));
  });

  it('never falls to zero, because this signal feeds itself', async () => {
    /*
     * Shown less because it was left, and left more because it was shown
     * less. The floor keeps her overdue invoices in the running even after
     * she has scrolled past them ten times.
     */
    const ignored = await scoreOf({ viewed: 50, dismissed: 20 });

    expect(ignored).toBeGreaterThanOrEqual(0.2);
  });

  it('is neutral for a detector she has never been shown', async () => {
    /*
     * Not a penalty. A card she has never seen has told us nothing, and
     * starting new detectors below old ones would make a finding's first
     * appearance its quietest.
     */
    expect(await scoreOf({})).toBe(0.5);
  });

  it('never reports a negative count of cards left', async () => {
    /*
     * The dispositions are not strictly subsets of `viewed`: a card acted on
     * from the daily email was never marked viewed.
     */
    const score = await scoreOf({ acted: 5, automated: 3, viewed: 1 });

    expect(Number.isFinite(score)).toBe(true);
    expect(score).toBeLessThanOrEqual(1);
    expect(score).toBeGreaterThan(0.5);
  });
});

describe('the lift is wired into the ranking, not just defined', () => {
  it('multiplies the score alongside coverage', () => {
    const src = require('fs')
      .readFileSync(require('path').join(__dirname, '..', 'InsightPrioritizer.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, (m: string) => m.replace(/[^\n]/g, ' '))
      .replace(/\/\/[^\n]*/g, (m: string) => ' '.repeat(m.length));

    expect(src).toMatch(/concernMultiplier\(detection\.category, history\.concerns\)/);
    /*
     * Since slice 1 of the learning loop the concerns come from the LEARN face
     * (`learned.onboarding`), not from a query of the prioritizer's own
     * (`loadRecordedConcerns`, removed by A0-R2).
     */
    expect(src).toContain('learned?.onboarding');
    expect(src).not.toContain('loadRecordedConcerns');
  });

  it('reads the two actions that were being dropped', () => {
    /*
     * The tally moved to the one interpreter, `learn/attention.ts` (A0-R1);
     * the prioritizer only carries its counts across. Both halves are pinned,
     * so neither can drop `automated` or `viewed` again.
     */
    const fs = require('fs');
    const path = require('path');
    const attention = fs.readFileSync(path.join(__dirname, '..', '..', 'learn', 'attention.ts'), 'utf8');
    /* Learning loop Phase B (SA SB-4): the action list moved to the shared
       meaning module, which `attention.ts` reads it through. */
    const meaning = fs.readFileSync(path.join(__dirname, '..', '..', 'learn', 'reactionMeaning.ts'), 'utf8');
    const prioritizer = fs.readFileSync(path.join(__dirname, '..', 'InsightPrioritizer.ts'), 'utf8');

    expect(meaning).toMatch(/const ACTIONS = \[[^\]]*'automated'[^\]]*\]/);
    expect(meaning).toMatch(/const ACTIONS = \[[^\]]*'viewed'[^\]]*\]/);
    expect(attention).toMatch(/asAction\(row\.action\)/);
    expect(prioritizer).toContain('automated: entry.automated');
    expect(prioritizer).toContain('viewed: entry.viewed');
  });
});

describe('what she SAID outranks what a model guessed', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THERE ARE TWO SOURCES AT ALL
   *
   * `pain_points` and `goals` are extraction output. The onboarding audit
   * found four of eleven extracted facts had no question feeding them, and all
   * three list fields came back `[]` on every real account measured, under an
   * instruction to "Be GENEROUS in inference". Live, ONE of nine accounts
   * carries any pain points.
   *
   * So V5 could not be demonstrated: the lift applied correctly and moved no
   * order, because three of four findings shared a category and a uniform
   * multiplier cannot reorder equals. The conclusion was that the lever is not
   * the multiplier but the INPUT — nobody had ever asked her.
   *
   * `user_preferences.help_priorities` is that answer, and
   * `help_priorities_confirmed_at` is the only proof on this platform that a
   * preference came from the owner rather than from a model.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it('lifts a stated priority further than an inferred one', () => {
    expect(concernMultiplier('cash_flow', { painPoints: null, goals: null, stated: ['payment_collection'] })).toBe(
      STATED_LIFT
    );
    expect(STATED_LIFT).toBeGreaterThan(CONCERN_LIFT_BOTH);
  });

  it('does not stack her answer on top of the guess', () => {
    /*
     * Where she has told us, the extraction is irrelevant. Combining them
     * would let a model's reading of one signup sentence move her cards
     * further than her own answer does.
     */
    expect(
      concernMultiplier('cash_flow', {
        painPoints: ['payment_collection'],
        goals: ['get_paid_faster'],
        stated: ['payment_collection'],
      })
    ).toBe(STATED_LIFT);
  });

  it('falls back to the extraction when she has not been asked', () => {
    expect(
      concernMultiplier('cash_flow', { painPoints: ['payment_collection'], goals: null, stated: null })
    ).toBe(CONCERN_LIFT);
  });

  it('treats "asked and chose nothing" as nothing, not as everything', () => {
    /*
     * `[]` is a real answer and must not read as a wildcard. NULL means never
     * asked; the two stay distinguishable, as `user_preferences.timezone`
     * keeps "not asked" apart from "chose UTC".
     */
    expect(concernMultiplier('cash_flow', { painPoints: null, goals: null, stated: [] })).toBe(1);
  });

  it('still cannot demote anything, and still sits under a severity band', () => {
    /* The asymmetry is unchanged: eight of nine accounts have said nothing. */
    expect(concernMultiplier('pricing', { painPoints: null, goals: null, stated: ['payment_collection'] })).toBe(1);
    /* Half a severity step on a 100-point score, so a named subject cannot
       outrank money going missing. */
    expect(STATED_LIFT).toBeLessThan(1.5);
  });

  it('is scoped to the categories the key maps to', () => {
    expect(concernMultiplier('operations', { painPoints: null, goals: null, stated: ['save_time'] })).toBe(
      STATED_LIFT
    );
    expect(concernMultiplier('cash_flow', { painPoints: null, goals: null, stated: ['save_time'] })).toBe(1);
  });

  it('ignores a key nobody mapped rather than defaulting it', () => {
    expect(concernMultiplier('cash_flow', { painPoints: null, goals: null, stated: ['something_new'] })).toBe(1);
  });
});

/**
 * An owner whose agent has died is told, whatever their website looks like.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BUG
 *
 * `agents_stopped` declares `category: 'conversion'`. `CATEGORY_VECTOR` maps
 * conversion to the `conv` vector, and that vector is gated on WEBSITE
 * VISITORS. So the card announcing a dead agent was withheld from any owner
 * without enough traffic — and on a business with no website it could never
 * appear at all.
 *
 * `gaps/coverage.ts` names this exact failure as the worst thing this module
 * can do: "An owner whose agent has finished its round, stalled, or been
 * switched off must be TOLD — silence there is the worst outcome this module
 * can produce, worse than a redundant card, because nobody ever discovers it."
 *
 * The gate itself is right and stays: it asks whether a business has enough
 * data for an INFERENCE to be sound. A dead agent is not an inference about the
 * business. That is the whole distinction under test.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { DetectorEngine } from '../DetectorEngine';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

type Detector = { definition: { id: string; category: string; claimType?: string } };

/** `shouldRun` is private and is the whole subject of this file. */
function shouldRun(
  engine: DetectorEngine,
  detector: Detector,
  states: Map<string, string> | null
): boolean {
  return (
    engine as unknown as {
      shouldRun: (d: Detector, s: Map<string, string> | null) => boolean;
    }
  ).shouldRun(detector, states);
}

const engine = () => new DetectorEngine({ from: () => ({}) } as never);

const detector = (id: string, category: string, claimType = 'rate'): Detector => ({
  definition: { id, category, claimType },
});

describe('the vector gate and a dead agent', () => {
  describe('platform-health findings are never withheld', () => {
    it.each(['agents_stopped', 'sys_automation_unadopted'])(
      '%s runs even when its vector is dark',
      id => {
        const dark = new Map([['conv', 'dark']]);
        expect(shouldRun(engine(), detector(id, 'conversion'), dark)).toBe(true);
      }
    );

    it('agents_stopped runs even when the vector states could not be read at all', () => {
      /*
       * A failed maturity read makes every inference-class detector stand
       * down. An agent that dead-lettered still dead-lettered.
       */
      expect(shouldRun(engine(), detector('agents_stopped', 'conversion'), null)).toBe(true);
    });

    it('and when the vector is merely learning rather than lit', () => {
      const learning = new Map([['conv', 'learn']]);
      expect(shouldRun(engine(), detector('agents_stopped', 'conversion'), learning)).toBe(true);
    });
  });

  describe('the gate still applies to everything that reasons about the business', () => {
    it('withholds a rate claim on a dark vector', () => {
      const dark = new Map([['conv', 'dark']]);
      expect(shouldRun(engine(), detector('conv_low_conversion', 'conversion', 'rate'), dark)).toBe(false);
    });

    it('withholds a rate claim on a vector that is only learning', () => {
      /* `learn` means one row of data. A rate needs more than that. */
      const learning = new Map([['conv', 'learn']]);
      expect(shouldRun(engine(), detector('conv_low_conversion', 'conversion', 'rate'), learning)).toBe(false);
    });

    it('allows a rate claim once its vector is lit', () => {
      const lit = new Map([['conv', 'lit']]);
      expect(shouldRun(engine(), detector('conv_low_conversion', 'conversion', 'rate'), lit)).toBe(true);
    });

    it('allows an instance claim on a learning vector, but not a dark one', () => {
      expect(
        shouldRun(engine(), detector('cash_ar_overdue', 'cash_flow', 'instance'), new Map([['cash', 'learn']]))
      ).toBe(true);
      expect(
        shouldRun(engine(), detector('cash_ar_overdue', 'cash_flow', 'instance'), new Map([['cash', 'dark']]))
      ).toBe(false);
    });
  });
});

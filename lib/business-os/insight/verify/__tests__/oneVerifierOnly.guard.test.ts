/**
 * One check between the reasoning layer and the owner. Exactly one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The plan's instruction about this was a single sentence: "This is the engine's
 * verifier. Generalise it; do not write a second one."
 *
 * The reason is not tidiness. A second verifier is a second set of bugs, and
 * worse than that it is two answers to "may this sentence be shown" — so a line
 * one checker rejected can reach an owner through the other, and the run log
 * will say it was checked. The original fault was itself a fusion of two true
 * halves into one false sentence; two checkers is the same shape one level up.
 *
 * So: the arithmetic lives in `verifyClaim` and nothing else reimplements it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

import { verifyClaim, figuresIn, matchesAnyFigure } from '../verifyClaim';

/** Every source file under the insight module. */
function insightSources(dir = 'lib/business-os/insight'): string[] {
  const out: string[] = [];

  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(process.cwd(), rel), { withFileTypes: true })) {
      const next = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === '__mocks__') continue;
        walk(next);
      } else if (entry.name.endsWith('.ts')) {
        out.push(next);
      }
    }
  };

  walk(dir);
  return out;
}

const sources = insightSources();

describe('the arithmetic has one home', () => {
  it('found the module to scan', () => {
    expect(sources.length).toBeGreaterThan(30);
  });

  it('only verifyClaim declares the figure helpers', () => {
    const declaring = sources.filter(file => {
      const src = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      return /function (figuresIn|matchesAnyFigure)\s*\(/.test(src);
    });

    expect(declaring).toEqual(['lib/business-os/insight/verify/verifyClaim.ts']);
  });

  it('nothing else re-derives the subject check', () => {
    /*
     * `mentionsPeople` + `isPeopleCount` together ARE the check that turned 29
     * empty hours into 29 clients. Reading them anywhere else means a second
     * opinion about the same question.
     */
    const pairing = sources.filter(file => {
      if (file.endsWith('verify/verifyClaim.ts')) return false;
      if (file.endsWith('health/countNouns.ts')) return false;
      const src = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      return src.includes('mentionsPeople(') && src.includes('isPeopleCount(');
    });

    expect(pairing).toEqual([]);
  });

  it('the priorities verifier delegates rather than deciding', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'lib/business-os/insight/health/verifyPriorities.ts'),
      'utf8'
    );

    expect(src).toMatch(/verifyClaim\(\{/);
    expect(src).not.toMatch(/function (figuresIn|matchesAnyFigure)\s*\(/);
  });
});

describe('the rules it enforces, stated once here too', () => {
  const source = { id: 'i1', figures: [6], entityType: 'contact' };

  it('a line with no figure passes untouched', () => {
    expect(verifyClaim({ text: 'Call the people who have not paid', language: 'en' }))
      .toEqual({ ok: true });
  });

  it('a figure with no cited finding is refused', () => {
    const verdict = verifyClaim({ text: 'Send reminders to 29 clients', language: 'en' });

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/names no issue/);
  });

  it("a figure that is not the finding's own is refused", () => {
    const verdict = verifyClaim({
      text: 'Send reminders to 29 clients',
      citedId: 'i1',
      source,
      language: 'en',
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/not one of this issue's own numbers/);
  });

  it('a count of something else, handed to people, is refused', () => {
    /* THE ORIGINAL FAULT: 29 empty hours reported as 29 clients. */
    const verdict = verifyClaim({
      text: 'Send reminders to 29 clients who missed meetings',
      citedId: 'i2',
      source: { id: 'i2', figures: [29], entityType: 'availability_slot' },
      language: 'en',
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/to people/);
  });

  it("the finding's own figure about its own people is allowed", () => {
    expect(
      verifyClaim({
        text: 'Call the 6 clients who have not paid',
        citedId: 'i1',
        source,
        language: 'en',
      })
    ).toEqual({ ok: true });
  });

  it('a rate handed over with the line is allowed', () => {
    expect(
      verifyClaim({
        text: 'Only 48% of invoices are paid on time',
        citedId: 'i1',
        source,
        allowedFigures: [48.4],
        language: 'en',
      })
    ).toEqual({ ok: true });
  });
});

describe('the helpers behave as the prompt rounds', () => {
  it('a thousands separator is one figure, not two', () => {
    expect(figuresIn('₪11,600 is owed')).toEqual([11600]);
  });

  it('a decimal floors, so 48.4 matches "48%"', () => {
    expect(figuresIn('48.4%')).toEqual([48]);
    expect(matchesAnyFigure(48, [48.4])).toBe(true);
  });

  it('a four-figure sum may be re-rendered within 2%', () => {
    expect(matchesAnyFigure(11800, [11600])).toBe(true);
    expect(matchesAnyFigure(14000, [11600])).toBe(false);
  });

  it('a small figure may not drift at all', () => {
    /* Six clients is not seven clients. */
    expect(matchesAnyFigure(7, [6])).toBe(false);
  });
});

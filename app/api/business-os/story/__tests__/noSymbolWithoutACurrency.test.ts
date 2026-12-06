/**
 * This route told an Israeli business its shekels were dollars.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `stats.payments.revenue_30d` arrived as a bare `z.number()` with no currency
 * anywhere in the schema, and both the prompt and the deterministic fallback
 * formatted it with a dollar sign. There is no FX rate on this platform by
 * policy (CLAUDE.md § Currency & Timezone), so a symbol asserted without a
 * currency is a claim nothing supports — INV-2, a number is what it is
 * labelled.
 *
 * The amount is measured; only the denomination was unknown. So the figure now
 * carries a currency where one is given and NO SYMBOL where none is.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A SOURCE GUARD, BECAUSE THE FAILURE IS A SHAPE
 *
 * A hardcoded symbol is correct-looking output on a dollar account and wrong on
 * every other, so inspecting one response cannot catch it. And this route has
 * NO CALLER in the repository — searched across `app/`, `components/`, `lib/`
 * and the marketing repo — so there is no response to inspect at all. It is
 * guarded rather than deleted because deleting it is a product decision, and an
 * unreachable route is one import away from being reachable.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const SOURCE = readFileSync(join(__dirname, '..', 'route.ts'), 'utf8');

/** Comments blanked, so assertions are about code and not about this history. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(
  /\/\/[^\n]*/g,
  m => ' '.repeat(m.length)
);

const DOLLAR = String.fromCharCode(36);

describe('no money figure wears a symbol nobody supplied', () => {
  it('interpolates no amount directly behind a currency symbol', () => {
    /* The exact defect: a dollar sign immediately followed by a template hole. */
    expect(CODE).not.toContain(DOLLAR + '${stats.payments');
    expect(CODE).not.toContain(DOLLAR + '${');
  });

  it('formats revenue through one helper, so there is one place to be wrong', () => {
    expect(CODE).toContain('function revenueFigure');
    /* Both the prompt and the fallback. */
    expect(CODE.split('revenueFigure(stats)').length - 1).toBeGreaterThanOrEqual(2);
  });

  it('omits the symbol rather than guessing one', () => {
    /*
     * A bare number is honest about what is known. Defaulting to USD is the
     * bug, not the fallback.
     */
    const helper = CODE.slice(
      CODE.indexOf('function revenueFigure'),
      CODE.indexOf('function revenueFigure') + 400
    );

    expect(helper).toContain('currency ?');
    expect(helper).not.toMatch(/'USD'|"USD"/);
  });

  it('accepts a currency on the request, optionally', () => {
    /*
     * Optional because no caller sends one yet. Required would reject every
     * call; defaulted would reintroduce the defect.
     */
    expect(CODE).toMatch(/currency: z\.string\(\)[\s\S]{0,80}\.optional\(\)/);
  });

  it('tells the model not to add a symbol of its own', () => {
    /*
     * The figure reaches the prompt pre-formatted. A model asked to describe
     * revenue warmly will reach for a symbol unless told the string is final —
     * and `dropUnsupportedLines`-style checking does not exist on this route.
     */
    expect(SOURCE).toMatch(/Do NOT add a currency symbol/);
  });
});

/**
 * Two readings are compared only when they describe the same thing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO WAYS THE OUTCOME LOOP COMPARED UNLIKE THINGS
 *
 * 1. ACROSS A DEFINITION CHANGE. `cashflow.ar_overdue_usd` has 244 daily rows
 *    going back to August written under a selection that disagreed with the
 *    card. Correcting it to one shared definition leaves a seam: a "before"
 *    from an August row against an "after" from a January one reports a
 *    movement that is partly the definition moving underneath it. On live
 *    account c22f6871 the old selection counted 514.04 where the new one counts
 *    222.04 — a 57% improvement nobody earned, stored as a verdict and learned
 *    from.
 *
 * 2. MONEY AGAINST A COUNT. The gap fallback took its baseline from
 *    `current_value`, on the strength of a note in `gapAsMeasure.ts` recording
 *    that `cash_ar_overdue` stores "16 invoices" there. It does not: 16 was its
 *    `affected_count`, and every live row holds money in `current_value`
 *    (222.04, 110.00, 4871.70), because the detector puts the total there
 *    whenever one currency makes a total honest. So ₪4,871.70 was compared
 *    against a gap count of 16 — the exact population error the allow-list was
 *    written to prevent, inside the one entry it was written around.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { comparableAcross, DEFINITION_CHANGED_AT } from '../definitionChanges';
import { OVERDUE_DEFINITION_CHANGED_AT } from '@/lib/payments/overdueReceivables';

const ROOT = join(__dirname, '..', '..', '..', '..', '..');

/** Comments blanked, so assertions are about code and not about prose. */
function code(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));
}

const KEY = 'cashflow.ar_overdue_usd';
const before = new Date('2026-11-01T00:00:00.000Z');
const after = new Date('2026-12-20T00:00:00.000Z');
const later = new Date('2027-02-01T00:00:00.000Z');

describe('a definition change is a seam, not a movement', () => {
  it('takes its date from the one place that defines the population', () => {
    /* Two dates that could drift apart is the same defect one level up. */
    expect(DEFINITION_CHANGED_AT[KEY]).toBe(OVERDUE_DEFINITION_CHANGED_AT);
  });

  it('refuses a pair that straddles it', () => {
    expect(comparableAcross(KEY, before, after)).toBe(false);
  });

  it('allows a pair wholly after it', () => {
    expect(comparableAcross(KEY, after, later)).toBe(true);
  });

  it('allows a pair wholly before it', () => {
    expect(comparableAcross(KEY, new Date('2026-09-01'), new Date('2026-10-01'))).toBe(true);
  });

  it('is indifferent to the order the two readings arrive in', () => {
    expect(comparableAcross(KEY, after, before)).toBe(false);
  });

  it('never blocks a metric whose definition has not changed', () => {
    /* Every key but one. A blanket refusal would silence the whole loop. */
    expect(comparableAcross('conversion.lead_to_booking', before, later)).toBe(true);
    expect(comparableAcross('retention.repeat_rate', before, later)).toBe(true);
  });

  it('is consulted by the sweep before it reads the series', () => {
    /*
     * A shape, not an output: a sweep that reads both ends and then compares
     * them anyway passes every behavioural test above.
     */
    const sweep = code('lib/business-os/insight/outcome/MeasurementService.ts');

    expect(sweep).toContain('comparableAcross(insight.metricKey');
    expect(sweep).toMatch(/if \(periodType && comparableAcross/);
  });
});

describe('the gap fallback compares a count with a count', () => {
  const sweep = code('lib/business-os/insight/outcome/MeasurementService.ts');

  it('takes its baseline from affectedCount, never from current_value', () => {
    /*
     * Scoped to the `baseline` declaration rather than the whole file. The
     * detector re-run reads `currentValue` legitimately, for a rate claim
     * where that IS the comparable figure, so a file-wide ban now forbids
     * something correct. See the twin assertion in
     * `theBaselineIsTakenWhenTheOwnerActs`.
     */
    expect(sweep).toContain('insight.affectedCount');
    const baseline = sweep.match(/const baseline =[\s\S]*?;/)?.[0] ?? '';
    expect(baseline).toContain('insight.affectedCount');
    expect(baseline).not.toContain('insight.currentValue');
  });

  it('lets the re-run read currentValue only when the claim is not an instance', () => {
    /*
     * The other half, and the reason the file-wide ban could be relaxed
     * safely. `cash_ar_overdue` stores MONEY in `currentValue`, so reading it
     * for an instance claim would compare money against a count. The field is
     * chosen by `effectiveClaimType` — the same function the vector gate uses,
     * so the two cannot disagree about what a detector claims.
     */
    const rerun = code('lib/business-os/insight/outcome/detectorRerun.ts');

    expect(rerun).toContain('effectiveClaimType');
    expect(rerun).toMatch(/effectiveClaimType\([^)]*\)\s*===\s*'instance'\s*\?\s*'affectedCount'/);
  });

  it('carries the count out of the database to do it', () => {
    const repo = code('lib/business-os/insight/outcome/MeasurementRepository.ts');

    expect(repo).toContain('affected_count');
    expect(repo).toContain('affectedCount:');
  });

  it('still prefers the reading taken when she acted, which is also a count', () => {
    /*
     * `gapAtAction.size` is a gap size. It stays the first choice: the card
     * fired on the night's run and she acted days later, and an overdue set
     * grows while it sits, so the older figure is biased against her action
     * having worked.
     */
    expect(sweep).toContain('insight.gapAtAction.size');
  });
});

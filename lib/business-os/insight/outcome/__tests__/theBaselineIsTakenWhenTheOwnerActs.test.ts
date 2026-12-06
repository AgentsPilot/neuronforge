/**
 * The "before" is read when the owner acts, not when the card fired.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A CORRECTNESS FIX AND NOT A FRESHNESS ONE
 *
 * The sweep compared `insights.current_value` — the figure from the night the
 * detection run raised the card — against the gap's size 30 and 90 days later.
 * An owner reads the card days after it appears, and in those days an overdue
 * set GROWS. So the baseline was systematically lower than the real starting
 * point, and every verdict was biased in one direction: against the action
 * having helped. A loop that learns from its own measurements would have
 * learned that chasing does not work.
 *
 * The reading is taken at the moment `acted_at` or `dismissed_at` is stamped,
 * stored on `insights.process_parameters` — because `insight_measurements`
 * refuses a horizon-0 row, `CHECK (horizon_days > 0)`, verified live — and the
 * sweep prefers it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IS ASSERTED HERE, AND WHY NOT MORE
 *
 * `readGapAtAction` is the whole trust boundary: the reading comes back out of
 * jsonb, where it has no type, and every way it can be wrong has to be refused
 * rather than coerced. That is behaviour over values, so it is tested as such.
 * The two wiring facts — that the reading is taken where the action is stamped,
 * and that the sweep prefers it — are facts about shape, and exercising them
 * for real would need an insights table, a gaps run and a 30-day wait.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

import { GAP_AT_ACTION_KEY, readGapAtAction } from '../gapAtAction';
import { GAP_MEASURABLE_DETECTORS } from '../gapAsMeasure';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

const reading = { gapId: 'invoice_unpaid', size: 19, at: '2026-12-01T09:00:00.000Z' };

describe('a reading out of jsonb is checked, never trusted', () => {
  it('accepts a well-formed one', () => {
    expect(readGapAtAction({ [GAP_AT_ACTION_KEY]: reading })).toEqual(reading);
  });

  it('accepts a size of zero, which is what success looks like', () => {
    /*
     * The one value most likely to be lost. `Number(null)` is 0 and 0 is
     * MEANINGFUL here — the problem went away — so null has to be rejected
     * before the finiteness check, not after it. Same trap as
     * `BusinessEventService.getTotalValue`.
     */
    expect(readGapAtAction({ [GAP_AT_ACTION_KEY]: { ...reading, size: 0 } })).toEqual({
      ...reading,
      size: 0,
    });
  });

  it('refuses a null size rather than reading it as zero', () => {
    expect(readGapAtAction({ [GAP_AT_ACTION_KEY]: { ...reading, size: null } })).toBeNull();
  });

  for (const [label, value] of [
    ['nothing at all', null],
    ['a string', 'invoice_unpaid'],
    ['an empty object', {}],
    ['the key missing', { coverage: {} }],
  ] as Array<[string, unknown]>) {
    it(`refuses ${label}`, () => {
      expect(readGapAtAction(value)).toBeNull();
    });
  }

  for (const [label, broken] of [
    ['no gap id', { size: 19, at: reading.at }],
    ['no timestamp', { gapId: 'invoice_unpaid', size: 19 }],
    ['a non-numeric size', { ...reading, size: 'nineteen' }],
    ['a negative size', { ...reading, size: -1 }],
    ['an infinite size', { ...reading, size: Infinity }],
  ] as Array<[string, unknown]>) {
    it(`refuses ${label}`, () => {
      expect(readGapAtAction({ [GAP_AT_ACTION_KEY]: broken })).toBeNull();
    });
  }

  it('refuses a reading of a DIFFERENT gap', () => {
    /*
     * The allow-list can change between the action and the sweep. Comparing a
     * reading of one gap against a count of another is the population error
     * this module's header exists to warn about — the same shape as the 275%
     * refund rate.
     */
    expect(readGapAtAction({ [GAP_AT_ACTION_KEY]: reading }, 'booking_unbilled')).toBeNull();
    expect(readGapAtAction({ [GAP_AT_ACTION_KEY]: reading }, 'invoice_unpaid')).toEqual(reading);
  });
});

describe('it is taken where the action is stamped', () => {
  const repo = read('lib/business-os/insight/repository/InsightRepository.ts');

  it('only for acted and dismissed, which are the two that stamp a time', () => {
    expect(repo).toMatch(/if \(status === 'acted' \|\| status === 'dismissed'\) \{/);
  });

  it('is awaited rather than fired and forgotten', () => {
    /*
     * An un-awaited promise in a serverless handler that returns immediately is
     * how payment reactions were dropped for months (D12). Awaited, inside its
     * own try/catch, so it also cannot fail the owner's click.
     */
    expect(repo).toMatch(/const reading = await measureGapAtAction\(/);
    expect(repo).toMatch(/Could not record the gap size at action time/);
  });

  it('merges into process_parameters rather than replacing it', () => {
    /* `coverage` is already stored there by the detection cron. */
    expect(repo).toMatch(/process_parameters: \{ \.\.\.existing, \[GAP_AT_ACTION_KEY\]: reading \}/);
  });

  it('is scoped to the owner on the way back in', () => {
    expect(repo).toMatch(
      /\[GAP_AT_ACTION_KEY\]: reading \}[\s\S]{0,200}?\.eq\('id', id\)[\s\S]{0,80}?\.eq\('user_id', userId\)/
    );
  });
});

describe('the sweep prefers it, and only when it matches', () => {
  const service = read('lib/business-os/insight/outcome/MeasurementService.ts');

  it('uses the action reading over the detection figure', () => {
    expect(service).toMatch(
      /insight\.gapAtAction && insight\.gapAtAction\.gapId === viaGap\?\.gapId/
    );
  });

  it('falls back to the stored COUNT, which is all there is for older rows', () => {
    /*
     * `affectedCount`, not `currentValue`. The fallback read `current_value` on
     * the strength of a note recording that `cash_ar_overdue` stores "16
     * invoices" there — it stores money (222.04, 110.00, 4871.70), and 16 was
     * its `affected_count`. A gap size is a count of rows, so the baseline
     * must be one too.
     */
    /*
     * ⚠️ SCOPED TO THE BASELINE STATEMENT, not to the whole file.
     *
     * This asserted that `insight.currentValue` appeared NOWHERE in the sweep,
     * which was a fair proxy while the field had no honest use there. The
     * detector re-run gave it one: for a RATE or TREND claim the comparable
     * figure IS `currentValue`, and `affectedCount` would be the wrong field.
     * The invariant was always narrower than the proxy, so it is now stated
     * directly against the `baseline` declaration the gap fallback uses.
     */
    const baseline = service.match(/const baseline =[\s\S]*?;/)?.[0] ?? '';
    expect(baseline).toContain('insight.affectedCount');
    expect(baseline).not.toContain('insight.currentValue');
  });

  it('reads it only for a detector whose pairing was verified', () => {
    /* Three, and each one is a claim somebody checked. */
    expect(Object.keys(GAP_MEASURABLE_DETECTORS).sort()).toEqual([
      'cash_ar_overdue',
      'cash_work_unbilled',
      'conv_followup_overdue',
    ]);
  });
});

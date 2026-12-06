/**
 * The outcome loop must not credit the owner with an agent's work.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEFECT
 *
 * `measureGapAtAction` records a gap's size when she acts; the sweep re-reads
 * the same gap days later and writes a verdict. Where one of her agents chases
 * the same queue, a fall between the two readings has two possible authors and
 * nothing in the data says which. The chaser clears five invoices, the count
 * drops, and "improved" is written against HER action: a lesson learned from
 * the wrong teacher, in the very table that later decides which cards are
 * worth her attention.
 *
 * So both readings stay unfiltered and agree with each other, and the loop
 * declines to measure where a second actor makes the answer unknowable.
 *
 * ⚠️ THE SHAPE IS THE FAILURE, so two of these assert on SOURCE. A third gap
 * read added later would compile, pass every behavioural test, and silently
 * reintroduce this. Comments are stripped before matching, or a sentence about
 * the check would satisfy a test looking for the check.
 *
 * @module lib/business-os/insight/outcome/__tests__/theLoopWillNotTakeCredit
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { attributableToOwner } from '../gapAsMeasure';
import { NO_COVERAGE, type AgentCoverage } from '@/lib/business-os/gaps/coverage';
import type { GapId } from '@/lib/business-os/gaps/types';

/** Source with comments and blank lines removed, so a comment cannot pass a test. */
function bareSource(file: string): string {
  const raw = readFileSync(join(process.cwd(), 'lib/business-os/insight/outcome', file), 'utf8');
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^\s*[\r\n]/gm, '');
}

function covering(...gaps: string[]): AgentCoverage {
  return new Map(gaps.map(gap => [gap as GapId, 7])) as AgentCoverage;
}

describe('attributableToOwner', () => {
  it('attributes the change to her when no agent works the gap', () => {
    expect(attributableToOwner(NO_COVERAGE, 'invoice_unpaid')).toBe(true);
  });

  it('refuses attribution when an agent works that very gap', () => {
    expect(attributableToOwner(covering('invoice_unpaid'), 'invoice_unpaid')).toBe(false);
  });

  it('is scoped to the gap in question, not to having any agent at all', () => {
    /*
     * An owner with a chaser on her invoices can still be measured on her
     * unbilled work. A blanket "she has agents, measure nothing" would throw
     * away every measurement the loop can honestly make.
     */
    expect(attributableToOwner(covering('invoice_unpaid'), 'booking_unbilled')).toBe(true);
  });

  it('treats an unreadable coverage map as nothing covered, so measuring continues', () => {
    /*
     * Fails OPEN, matching `findGaps`: a failed coverage read returns an empty
     * map there too. The alternative is that one bad query silently stops the
     * loop measuring anything, which is a worse failure than the one this
     * check prevents.
     */
    expect(attributableToOwner(NO_COVERAGE, 'invoice_unpaid')).toBe(true);
  });
});

describe('every gap read in the loop consults attribution first', () => {
  it('gapAtAction checks before it records a baseline', () => {
    const src = bareSource('gapAtAction.ts');

    expect(src).toContain('attributableToOwner');

    /*
     * Ordering matters, not just presence: a check AFTER the reading is taken
     * would still store the baseline it was meant to withhold.
     */
    const checkedAt = src.indexOf('attributableToOwner(coverage');
    const readAt = src.indexOf('findGaps(');
    expect(checkedAt).toBeGreaterThan(-1);
    expect(readAt).toBeGreaterThan(-1);
    expect(checkedAt).toBeLessThan(readAt);
  });

  it('the sweep checks before it uses the gap fallback', () => {
    const src = bareSource('MeasurementService.ts');

    expect(src).toContain('attributableToOwner');

    const checkedAt = src.indexOf('attributableToOwner(coverage');
    const readAt = src.indexOf('findGaps(');
    expect(checkedAt).toBeGreaterThan(-1);
    expect(readAt).toBeGreaterThan(-1);
    expect(checkedAt).toBeLessThan(readAt);
  });

  it('reads coverage once per owner rather than once per insight', () => {
    /*
     * `findDue` is global across users and the sweep walks it one insight at a
     * time. A read inside `measureOne` would cost two queries per insight and
     * would let two insights of the same owner disagree about what her agents
     * are doing.
     */
    const src = bareSource('MeasurementService.ts');
    expect(src).toContain('coverageByOwner');
    expect(src).toMatch(/coverageFor\s*=/);
  });

  it('does not filter either reading, so the two populations still agree', () => {
    /*
     * The plan asked for the later reading to be filtered to match the card.
     * That would compare the detector's unfiltered `affected_count` baseline
     * against a filtered count and report an improvement on a day nothing
     * happened. Neither call may pass `hideWhatAgentsHandle`.
     */
    for (const file of ['gapAtAction.ts', 'MeasurementService.ts']) {
      expect(bareSource(file)).not.toContain('hideWhatAgentsHandle');
    }
  });
});

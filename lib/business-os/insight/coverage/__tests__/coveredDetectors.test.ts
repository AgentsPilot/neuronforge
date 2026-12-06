/**
 * The detector-to-agent join, walked end to end against the real registries.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Deliberately NOT mocked. The whole value of this module is that the chain —
 * `DETECTOR_TO_PROCESS` to `answersProcess` to `coversGap` — is three registries
 * that have never been walked together, and a test with its own fixtures would
 * prove only that the walk compiles.
 *
 * So the live catalogue is the fixture. If somebody adds an automation, retires
 * a process, or renames a gap, these fail — which is the point: coverage silently
 * reporting nothing as covered is how an advisor starts telling an owner to do
 * work a robot is already doing.
 *
 * ⚠️ THE MAPS HERE ARE KEYED BY AUTOMATION ID, NOT GAP ID.
 *
 * They used to be gap-keyed, and that encoded the bug: an agent with no
 * `coversGap` could never be found, which is FOUR of the seven in the
 * catalogue and every single one that declares `answersDetectors`. Both key
 * types are `ReadonlyMap<string, number>`, so passing the wrong one still
 * compiles and silently covers nothing — these tests are the only thing that
 * catches it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  automationCoveringDetector,
  coveredDetectorIds,
  coveredToDayForDetector,
  gapCoveringDetector,
} from '../coveredDetectors';

describe('gapCoveringDetector', () => {
  it('resolves the AR detectors to the gap the invoice chaser covers', () => {
    /*
     * The three the owner reported as duplicates. All of them end at "money is
     * owed and nobody is asking for it", so all three resolve to one gap — which
     * is the structural reason they were one finding all along.
     */
    expect(gapCoveringDetector('cash_ar_overdue')).toBe('invoice_unpaid');
    expect(gapCoveringDetector('cash_ar_aging')).toBe('invoice_unpaid');
    expect(gapCoveringDetector('cash_revenue_at_risk')).toBe('invoice_unpaid');
  });

  it('returns null for a detector that is advice nothing can act on', () => {
    /* `acq_traffic_drop` declares `pairedProcessId: undefined` — "Advisory only". */
    expect(gapCoveringDetector('acq_traffic_drop')).toBeNull();
  });

  it('returns null for a detector nobody has heard of', () => {
    expect(gapCoveringDetector('not_a_detector')).toBeNull();
  });

  it('finds a gap for every detector the platform says has a process', () => {
    /*
     * Cannot pass vacuously: if the chain breaks anywhere, this drops to zero
     * and coverage silently stops demoting anything.
     */
    const resolved = [
      'cash_ar_overdue',
      'cash_ar_aging',
      'cash_revenue_at_risk',
    ].filter(id => gapCoveringDetector(id) !== null);

    expect(resolved).toHaveLength(3);
  });
});

describe('coveredDetectorIds', () => {
  const DETECTORS = ['cash_ar_overdue', 'cash_ar_aging', 'acq_traffic_drop'];

  it('names the detectors whose gap an agent is covering', () => {
    const covered = coveredDetectorIds(DETECTORS, new Map([['chase_overdue_invoices', 60]]) as never);

    expect([...covered].sort()).toEqual(['cash_ar_aging', 'cash_ar_overdue']);
  });

  it('leaves advice alone, since nothing can be covering it', () => {
    const covered = coveredDetectorIds(DETECTORS, new Map([['chase_overdue_invoices', 60]]) as never);

    expect(covered.has('acq_traffic_drop')).toBe(false);
  });

  it('covers nothing when the estate could not be read, so nothing is demoted', () => {
    /*
     * The open direction. An unreadable estate must never cost a finding its
     * rank: a demoted card can fall off the end of the list and never be seen.
     */
    const covered = coveredDetectorIds(DETECTORS, new Map() as never);

    expect(covered.size).toBe(0);
  });

  it('covers nothing when the agent covers a different kind of work', () => {
    const covered = coveredDetectorIds(DETECTORS, new Map([['follow_up_stalled_deals', 14]]) as never);

    expect(covered.size).toBe(0);
  });
});

describe('coveredToDayForDetector', () => {
  it('reports the owner’s own last day, which is what lets a card say "day 60"', () => {
    expect(coveredToDayForDetector('cash_ar_overdue', new Map([['chase_overdue_invoices', 60]]) as never)).toBe(60);
  });

  it('reports a different owner’s different setting, rather than a constant', () => {
    /* The figure comes from `stop_after_days` via `planInputs`, per account. */
    expect(coveredToDayForDetector('cash_ar_overdue', new Map([['chase_overdue_invoices', 21]]) as never)).toBe(21);
  });

  it('is null when no agent covers that work', () => {
    expect(coveredToDayForDetector('cash_ar_overdue', new Map() as never)).toBeNull();
  });

  it('is null for advice', () => {
    expect(coveredToDayForDetector('acq_traffic_drop', new Map([['chase_overdue_invoices', 60]]) as never)).toBeNull();
  });
});

describe('an agent that names detectors but claims no gap', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE BUG THIS WHOLE REKEY EXISTS FOR.
   *
   * `rebook_quiet_clients` is active and scheduled on the reporting account and
   * declares `answersDetectors: ['conv_pipeline_stuck', 'conv_no_next_step',
   * 'conv_stage_dropoff']`. It has NO `coversGap`.
   *
   * The resolver's "specific claim first" branch read
   * `if (named?.coversGap) return named.coversGap`, so it fell through for
   * exactly the agents it was written to serve, and the owner asked three times
   * why their cards never mention the agent that chases stuck contacts.
   *
   * Four of the seven catalogue agents are in this shape. Before the rekey this
   * whole describe block returned null, null and an empty set.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const STUCK = ['conv_pipeline_stuck', 'conv_no_next_step', 'conv_stage_dropoff'];

  it('is found by every detector it names', () => {
    for (const detectorId of STUCK) {
      expect(automationCoveringDetector(detectorId)?.id).toBe('rebook_quiet_clients');
    }
  });

  it('covers those detectors when it is live', () => {
    const covered = coveredDetectorIds(STUCK, new Map([['rebook_quiet_clients', 30]]) as never);

    expect([...covered].sort()).toEqual([...STUCK].sort());
  });

  it('reports its own last day, so the card can say how far it reaches', () => {
    expect(
      coveredToDayForDetector('conv_pipeline_stuck', new Map([['rebook_quiet_clients', 30]]) as never)
    ).toBe(30);
  });

  it('still resolves to no gap, because it genuinely claims none', () => {
    /*
     * `gapCoveringDetector` is now a view onto the automation lookup. Null here
     * is correct and is NOT the bug: the gaps registry has nothing to key on.
     * The bug was that the same null reached the DETECTOR side.
     */
    expect(gapCoveringDetector('conv_pipeline_stuck')).toBeNull();
  });

  it('covers the cold-leads card through its own gapless agent too', () => {
    expect(automationCoveringDetector('crm_cold_leads')?.id).toBe('follow_up_new_enquiries');

    const covered = coveredDetectorIds(
      ['crm_cold_leads'],
      new Map([['follow_up_new_enquiries', 14]]) as never
    );
    expect(covered.has('crm_cold_leads')).toBe(true);
  });
});

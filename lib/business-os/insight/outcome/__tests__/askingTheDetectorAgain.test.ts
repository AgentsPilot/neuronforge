/**
 * `rerunForReading`: the reading that cannot compare two populations.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT EXISTS
 *
 * Both earlier readings come from somewhere other than the thing that fired.
 * `derived_metrics` has a series for 2 of the 11 metric keys live insights
 * name, and the gap pairing covers three allow-listed detectors — a list that
 * exists because comparing a detection's count with a gap's count is only
 * valid where somebody checked they count the same rows.
 *
 * Re-running the detector has one population by construction: its own
 * selection, at both ends. These tests pin the three ways that could still go
 * wrong — the wrong field, a silence read as success, and a bypass left on.
 *
 * @module lib/business-os/insight/outcome/__tests__/askingTheDetectorAgain
 */

const detectors: unknown[] = [];

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../detectors/DetectorEngine', () => ({
  DetectorEngine: class {
    getDetectors() {
      return detectors;
    }
  },
}));

import { rerunForReading } from '../detectorRerun';

type Fake = {
  definition: { id: string; claimType?: string; minSamples: number };
  evaluate: jest.Mock;
  isOnCooldown: (userId: string) => Promise<boolean>;
};

function fake(over: Partial<Fake['definition']> = {}, evaluate?: jest.Mock): Fake {
  return {
    definition: { id: 'cash_ar_overdue', claimType: 'instance', minSamples: 1, ...over },
    evaluate: evaluate ?? jest.fn(async () => null),
    isOnCooldown: async () => true,
  };
}

function only(d: Fake) {
  detectors.length = 0;
  detectors.push(d);
  return d;
}

const run = (id = 'cash_ar_overdue') =>
  rerunForReading({} as never, 'u1', id);

describe('which field it compares', () => {
  it('reads affectedCount for an instance claim', async () => {
    /*
     * `cash_ar_overdue` stores MONEY in `currentValue` — every live row holds
     * 222.04, 110.00, 4871.70 — so reading that field for an instance claim
     * would compare money against a count, which is the error the gap
     * allow-list exists to prevent, one layer in.
     */
    only(
      fake({ claimType: 'instance' }, jest.fn(async () => ({ affectedCount: 3, currentValue: 4871.7 })))
    );

    await expect(run()).resolves.toEqual({ value: 3, field: 'affectedCount', resolved: false });
  });

  it('reads currentValue for a rate claim, where the rate IS the figure', async () => {
    only(
      fake(
        { id: 'ret_no_show_spike', claimType: 'rate' },
        jest.fn(async () => ({ affectedCount: 9, currentValue: 18.4 }))
      )
    );

    await expect(run('ret_no_show_spike')).resolves.toEqual({
      value: 18.4,
      field: 'currentValue',
      resolved: false,
    });
  });

  it('treats an undeclared claim as a rate, matching the vector gate', async () => {
    /*
     * `effectiveClaimType` defaults an undeclared detector to the strict side.
     * This must agree with it rather than guess, or the loop and the gate would
     * disagree about what a detector claims.
     */
    only(
      fake(
        { id: 'conv_stage_dropoff', claimType: undefined },
        jest.fn(async () => ({ affectedCount: 5, currentValue: 33 }))
      )
    );

    const reading = await run('conv_stage_dropoff');
    expect(reading?.field).toBe('currentValue');
  });
});

describe('silence, and what it is allowed to mean', () => {
  it('reads no finding as resolved, with a value of zero', async () => {
    only(fake({}, jest.fn(async () => null)));

    await expect(run()).resolves.toEqual({ value: 0, field: 'affectedCount', resolved: true });
  });

  it('never reads a THROW as resolved', async () => {
    /*
     * The whole value of this reading is that it cannot confuse "I could not
     * look" with "there is nothing there". A detector that throws must leave
     * the sweep on `unmeasurable`.
     */
    only(
      fake(
        {},
        jest.fn(async () => {
          throw new Error('column does not exist');
        })
      )
    );

    await expect(run()).resolves.toBeNull();
  });

  it('returns nothing for a detector that no longer exists', async () => {
    detectors.length = 0;

    await expect(run('retired_detector')).resolves.toBeNull();
  });

  it('refuses a result whose figure is not a number', async () => {
    only(fake({}, jest.fn(async () => ({ affectedCount: null, currentValue: 1 }))));

    await expect(run()).resolves.toBeNull();
  });
});

describe('the cooldown bypass', () => {
  it('asks even while the detector is on cooldown', async () => {
    /*
     * Left in place, every detection inside its own cooldown window would
     * re-read as null and be recorded as solved: the most flattering lie this
     * loop could tell itself. The cooldown exists so an owner is not shown the
     * same card nightly, and this is not showing her anything.
     */
    const evaluate = jest.fn(async () => ({ affectedCount: 2, currentValue: 2 }));
    const d = only(fake({}, evaluate));
    d.isOnCooldown = async () => true;

    const reading = await run();

    expect(evaluate).toHaveBeenCalledWith('u1');
    expect(reading?.value).toBe(2);
  });

  it('puts the real cooldown back, even when the detector throws', async () => {
    /*
     * The detector instances come from the engine and may be reused. A bypass
     * left switched on would silently disable the cooldown for whatever ran
     * next, which is a card shown nightly to an owner.
     */
    const d = only(
      fake(
        {},
        jest.fn(async () => {
          throw new Error('boom');
        })
      )
    );
    const original = d.isOnCooldown;

    await run();

    expect(d.isOnCooldown).toBe(original);
    await expect(d.isOnCooldown('u1')).resolves.toBe(true);
  });
});

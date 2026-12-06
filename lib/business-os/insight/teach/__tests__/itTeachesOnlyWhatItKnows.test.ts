/**
 * A card says where she stands only when her own history supports it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE TWO FAILURES THIS GUARDS
 *
 * 1. COMPARING UNLIKE THINGS. Step 0 of this plan found the detector and the
 *    metric writing `cashflow.ar_overdue_usd` selecting different invoices —
 *    2 and 222.04 against 4 and 514.04 on a live account. Comparing a
 *    detection's value with its metric's series assumes the two measure one
 *    thing, which was true for none of the 43 watched keys until somebody
 *    checked. Hence an allow-list, not a heuristic.
 *
 * 2. A FIGURE THAT MEANS NOTHING. The `₪0` impact line beside a `critical`
 *    severity, the 275% refund rate, the "100% increase" from a baseline of
 *    zero. Every one was arithmetically correct. So: no comparison against a
 *    series that never moved, no distance measured in a deviation of zero, and
 *    no completion rate off one booking.
 *
 * And throughout: FIGURES, NEVER PROSE. The last test asserts the module
 * produces no owner-facing string at all.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  COMPARABLE_METRIC_KEYS,
  HOP_FOR_DETECTOR,
  MIN_BOOKINGS_FOR_A_RATE,
  hasAnything,
  teachingFactsFor,
} from '../teachingFacts';
import type { LearnedFace, MetricNormal, ServiceEconomics } from '../../learn/types';

const ok = { state: 'ok', onUnknown: 'refuse' } as const;

function normal(over: Partial<MetricNormal> = {}): MetricNormal {
  return {
    metricKey: 'cashflow.ar_overdue_usd',
    periodType: 'daily',
    mean: 1950,
    stdDev: 1068,
    sampleSize: 119,
    nonZeroReadings: 78,
    latest: 4871.7,
    ...over,
  };
}

function service(over: Partial<ServiceEconomics> = {}): ServiceEconomics {
  return {
    serviceId: 's1',
    name: 'Session',
    price: 300,
    currency: 'ILS',
    durationMinutes: 60,
    bookings: 9,
    completed: 4,
    completionRate: 4 / 9,
    earningsPerHour: 300,
    ...over,
  };
}

function learnedWith(over: Partial<LearnedFace> = {}): LearnedFace {
  return {
    read: ok,
    normals: { read: ok, byMetric: [normal()], considered: 14, flat: 5 },
    services: { read: ok, services: [], incomplete: 0 },
    cycle: {
      read: ok,
      hops: [{ hop: 'invoice_to_payment', medianDays: 0, sampleSize: 29 }],
    },
    attention: { read: ok, byDetector: [], everShown: 71 },
    onboarding: { read: ok, painPoints: [], goals: [], revenueTier: null },
    ...over,
  };
}

const overdue = {
  detectorId: 'cash_ar_overdue',
  metricKey: 'cashflow.ar_overdue_usd',
  currentValue: 4871.7,
};

// ── the comparison ──────────────────────────────────────────────────────────

describe('where she stands against her own mean', () => {
  it('states it for a key whose detector and metric were verified to agree', () => {
    const facts = teachingFactsFor(overdue, learnedWith());

    expect(facts.againstYourNormal).toMatchObject({
      metricKey: 'cashflow.ar_overdue_usd',
      normal: 1950,
      now: 4871.7,
      readings: 119,
      side: 'above',
    });
  });

  it('measures the distance in HER deviations, never a benchmark', () => {
    /* (4871.7 - 1950) / 1068 = 2.7 of her own usual swings. */
    expect(teachingFactsFor(overdue, learnedWith()).againstYourNormal!.deviations).toBe(2.7);
  });

  it('refuses it for a key nobody has verified', () => {
    /*
     * The step-0 finding: unverified means the detector and the metric
     * disagree on at least one live account. `cashflow.ar_total` is the
     * nearest neighbour and is deliberately absent.
     */
    expect(COMPARABLE_METRIC_KEYS.has('cashflow.ar_total')).toBe(false);

    const facts = teachingFactsFor(
      { detectorId: 'cash_ar_overdue', metricKey: 'cashflow.ar_total', currentValue: 6946.69 },
      learnedWith({
        normals: {
          read: ok,
          byMetric: [normal({ metricKey: 'cashflow.ar_total' })],
          considered: 14,
          flat: 0,
        },
      })
    );

    expect(facts.againstYourNormal).toBeUndefined();
  });

  it('says nothing when she has no usable normal for the metric', () => {
    const facts = teachingFactsFor(
      overdue,
      learnedWith({ normals: { read: ok, byMetric: [], considered: 14, flat: 14 } })
    );

    expect(facts.againstYourNormal).toBeUndefined();
  });

  it('says nothing when the history could not be read', () => {
    const facts = teachingFactsFor(
      overdue,
      learnedWith({
        normals: {
          read: { state: 'unreadable', onUnknown: 'refuse', reason: 'boom' },
          byMetric: null,
          considered: null,
          flat: null,
        },
      })
    );

    expect(facts.againstYourNormal).toBeUndefined();
  });

  it('reports no distance rather than Infinity when every reading was identical', () => {
    /*
     * A deviation of zero is not a small one. `(now - mean) / 0` is `Infinity`,
     * and an infinity has reached a card on this platform before.
     */
    const facts = teachingFactsFor(
      { ...overdue, currentValue: 300 },
      learnedWith({
        normals: {
          read: ok,
          byMetric: [normal({ mean: 234.62, stdDev: 0 })],
          considered: 2,
          flat: 15,
        },
      })
    );

    expect(facts.againstYourNormal!.deviations).toBeNull();
    expect(facts.againstYourNormal!.side).toBe('above');
  });

  it('carries the unit, so the card never guesses money from a key name', () => {
    /* INV-2: a number is what it is labelled. */
    expect(teachingFactsFor(overdue, learnedWith()).againstYourNormal!.unit).toBe('usd');
  });

  it('says above or below, never better or worse', () => {
    /*
     * `ops_utilization_low` fires because a rate is too LOW and
     * `ret_no_show_spike` because one is too HIGH. Improvement has no fixed
     * sign on this platform, and a figure that judged itself would be wrong
     * for half the catalogue.
     */
    const below = teachingFactsFor({ ...overdue, currentValue: 100 }, learnedWith());

    expect(below.againstYourNormal!.side).toBe('below');
    expect(JSON.stringify(below)).not.toMatch(/better|worse|good|bad/i);
  });
});

// ── her cycle ───────────────────────────────────────────────────────────────

describe('how long this kind of work usually takes her', () => {
  it('attaches the hop the finding is actually about', () => {
    expect(HOP_FOR_DETECTOR.cash_ar_overdue).toBe('invoice_to_payment');
    expect(teachingFactsFor(overdue, learnedWith()).yourCycle).toEqual({
      hop: 'invoice_to_payment',
      medianDays: 0,
      journeys: 29,
    });
  });

  it('attaches nothing to a finding no hop belongs to', () => {
    /*
     * A cycle time under an unrelated finding reads as an explanation for it.
     * A broken web link is not about how fast her invoices are paid.
     */
    const facts = teachingFactsFor(
      { detectorId: 'web_link_dead_destination', metricKey: null, currentValue: 3 },
      learnedWith()
    );

    expect(facts.yourCycle).toBeUndefined();
  });

  it('keeps a median of zero, which is a measurement', () => {
    /* Her invoices really are settled the same day. */
    expect(teachingFactsFor(overdue, learnedWith()).yourCycle!.medianDays).toBe(0);
  });

  it('says nothing when the cycle could not be read', () => {
    const facts = teachingFactsFor(
      overdue,
      learnedWith({
        cycle: { read: { state: 'unreadable', onUnknown: 'refuse', reason: 'boom' }, hops: null },
      })
    );

    expect(facts.yourCycle).toBeUndefined();
  });
});

// ── her services ────────────────────────────────────────────────────────────

describe('what her clients actually turn up for', () => {
  const booking = {
    detectorId: 'ret_no_show_spike',
    metricKey: 'retention.no_show_rate',
    currentValue: 40,
  };

  const services = [
    service({ serviceId: 'a', name: 'Consult', bookings: 9, completed: 4, completionRate: 4 / 9 }),
    service({ serviceId: 'b', name: 'Plan check', bookings: 14, completed: 1, completionRate: 1 / 14 }),
  ];

  it('states her own rates side by side', () => {
    const facts = teachingFactsFor(booking, learnedWith({ services: { read: ok, services, incomplete: 0 } }));

    expect(facts.yourServices).toEqual([
      { name: 'Consult', bookings: 9, completed: 4, completionPercent: 44 },
      { name: 'Plan check', bookings: 14, completed: 1, completionPercent: 7 },
    ]);
  });

  it('drops a service too rarely booked for a rate to mean anything', () => {
    const thin = [
      services[0],
      service({ serviceId: 'c', name: 'Once', bookings: MIN_BOOKINGS_FOR_A_RATE - 1, completed: 0, completionRate: 0 }),
    ];
    const facts = teachingFactsFor(booking, learnedWith({ services: { read: ok, services: thin, incomplete: 0 } }));

    /* One survivor is not a comparison, so nothing is claimed at all. */
    expect(facts.yourServices).toBeUndefined();
  });

  it('attaches nothing to a finding that is not about bookings', () => {
    const facts = teachingFactsFor(overdue, learnedWith({ services: { read: ok, services, incomplete: 0 } }));

    expect(facts.yourServices).toBeUndefined();
  });

  it('never grows into a league table', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      service({ serviceId: `s${i}`, name: `S${i}`, bookings: 5 + i, completed: i, completionRate: i / (5 + i) })
    );
    const facts = teachingFactsFor(booking, learnedWith({ services: { read: ok, services: many, incomplete: 0 } }));

    expect(facts.yourServices!.length).toBeLessThanOrEqual(4);
  });
});

// ── why there may be nothing to compare with ────────────────────────────────

describe('saying why there is nothing to compare against', () => {
  it('reports it when most of what we watch has never happened', () => {
    /* On one live account 15 of 17 series are zeros end to end. */
    const facts = teachingFactsFor(
      { detectorId: 'web_missing_cta', metricKey: null, currentValue: 1 },
      learnedWith({ normals: { read: ok, byMetric: [], considered: 17, flat: 15 } })
    );

    expect(facts.metricsNeverSeen).toEqual({ never: 15, watched: 17 });
  });

  it('stays quiet when she has plenty of history', () => {
    const facts = teachingFactsFor(
      { detectorId: 'web_missing_cta', metricKey: null, currentValue: 1 },
      learnedWith({ normals: { read: ok, byMetric: [normal()], considered: 14, flat: 2 } })
    );

    expect(facts.metricsNeverSeen).toBeUndefined();
  });

  it('claims nothing at all for a brand new account', () => {
    const empty = learnedWith({
      normals: { read: ok, byMetric: [], considered: 0, flat: 0 },
      cycle: { read: ok, hops: [] },
      services: { read: ok, services: [], incomplete: 0 },
    });
    const facts = teachingFactsFor(overdue, empty);

    expect(facts).toEqual({});
    expect(hasAnything(facts)).toBe(false);
  });
});

// ── figures, never prose ────────────────────────────────────────────────────

describe('no owner-facing sentence is produced here', () => {
  it('the module writes no copy, so none can come from a model', () => {
    /*
     * The rule the whole plan turns on: every owner-facing sentence is either
     * authored copy or built from a figure the detection already carries. A
     * source assertion because the failure is a SHAPE — a sentence assembled
     * here would pass every behavioural test above.
     */
    const src = readFileSync(join(__dirname, '..', 'teachingFacts.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
      .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));

    /* No dictionary lookup, no interpolation into a sentence, no LLM. */
    expect(src).not.toMatch(/\bt\(/);
    expect(src).not.toContain('getProviderFactory');
    expect(src).not.toMatch(/\{\s*now\s*\}|\{\s*normal\s*\}/);
  });

  it('every value it emits is a number, a boolean or an identifier', () => {
    const facts = teachingFactsFor(
      { detectorId: 'ret_no_show_spike', metricKey: 'retention.no_show_rate', currentValue: 40 },
      learnedWith({
        services: {
          read: ok,
          services: [
            service({ serviceId: 'a', name: 'Consult', bookings: 9, completed: 4, completionRate: 4 / 9 }),
            service({ serviceId: 'b', name: 'Plan check', bookings: 14, completed: 1, completionRate: 1 / 14 }),
          ],
          incomplete: 0,
        },
      })
    );

    /*
     * A service NAME is her own text and the only string that travels. It is
     * hers, not ours: it is what she typed into her own catalogue.
     */
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(facts);

    /* No string contains a space-separated phrase that is not a name she set. */
    expect(strings.sort()).toEqual(['Consult', 'Plan check'].sort());
  });
});

/**
 * Nothing claims a normal the data does not support.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS GUARDS
 *
 * The LEARN face is the first thing on the platform that says what is usual for
 * a particular business, and every past defect in this module has been the same
 * shape: a figure that is arithmetically correct and means nothing. The ₪0
 * impact line beside a `critical` severity, the 275% refund rate, the "100%
 * increase" against a baseline of zero.
 *
 * So the tests here are almost all about REFUSAL: what the face declines to
 * claim, and the difference between "read it, there is nothing" and "could not
 * read it".
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { medianOf, MIN_CYCLE_SAMPLES } from '../cycleTimes';
import { MIN_NONZERO_READINGS } from '../normals';
import { onboardingFrom } from '../buildLearned';
import { LEARNED_PARTS } from '../types';
import { FACE_KEYS } from '../../state/BusinessState';

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { createLogger: () => logger };
});

/** A Supabase stub: one array of rows per table, or a thrown error. */
function clientOf(tables: Record<string, unknown[] | Error>) {
  return {
    from(table: string) {
      const held = tables[table];
      const result =
        held instanceof Error ? { data: null, error: held } : { data: held ?? [], error: null };
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'then') {
              return (resolve: (v: unknown) => unknown) => resolve(result);
            }
            return () => builder;
          },
        }
      );
      return builder;
    },
  } as never;
}

// ── her normals ─────────────────────────────────────────────────────────────

describe('a normal needs a series that moved, not just a long one', () => {
  const metric = (metric_key: string, value: number, day: number) => ({
    metric_key,
    period_type: 'daily',
    value,
    period_start: `2026-10-${String(day).padStart(2, '0')}T00:00:00Z`,
  });

  /** 20 readings, `nonZero` of them non-zero. */
  const series = (key: string, nonZero: number) =>
    Array.from({ length: 20 }, (_, i) => metric(key, i < nonZero ? 5 : 0, i + 1));

  it('drops a series of pure zeros and says how many it dropped', async () => {
    /*
     * The live case: on one account 11 of 13 series that clear the sample
     * minimum are zeros end to end. A mean of 0.00 is not something "today" can
     * be unusual against.
     */
    const { learnNormals } = await import('../normals');
    const part = await learnNormals(clientOf({ derived_metrics: series('flat.metric', 0) }), 'u1');

    expect(part.byMetric).toEqual([]);
    expect(part.flat).toBe(1);
    expect(part.considered).toBe(1);
    /* Not a failure: the read worked and the honest answer is nothing. */
    expect(part.read.state).toBe('ok');
  });

  it('drops one that moved only once or twice', async () => {
    const { learnNormals } = await import('../normals');
    const part = await learnNormals(
      clientOf({ derived_metrics: series('barely.metric', MIN_NONZERO_READINGS - 1) }),
      'u1'
    );

    expect(part.byMetric).toEqual([]);
    expect(part.flat).toBe(1);
  });

  it('counts a rate that sits at zero most days as a real normal', async () => {
    /*
     * 8 non-zero readings of `cancellation_rate` in 59 days is her normal:
     * she does cancel sometimes. The gate must not confuse "rarely" with
     * "never".
     */
    const { learnNormals } = await import('../normals');
    const part = await learnNormals(
      clientOf({ derived_metrics: series('retention.cancellation_rate', MIN_NONZERO_READINGS) }),
      'u1'
    );

    expect(part.byMetric).toHaveLength(1);
    expect(part.byMetric![0].nonZeroReadings).toBe(MIN_NONZERO_READINGS);
    expect(part.flat).toBe(0);
  });

  it('reports an unreadable history as unreadable, never as "no normal"', async () => {
    /*
     * The whole point of `FaceState` having four values. A card told the
     * second would say "this is unusual for you" about a business whose
     * history simply failed to load.
     */
    const { learnNormals } = await import('../normals');
    const part = await learnNormals(clientOf({ derived_metrics: new Error('boom') }), 'u1');

    expect(part.read.state).toBe('unreadable');
    expect(part.read.onUnknown).toBe('refuse');
    expect(part.byMetric).toBeNull();
    expect(part.flat).toBeNull();
  });

  it('reads the latest value off a numeric that arrived as a string', async () => {
    /*
     * `derived_metrics.value` is `numeric`, which supabase-js returns as a
     * STRING. The same trap hid a money line on a live card this week.
     */
    const { learnNormals } = await import('../normals');
    const rows = series('cashflow.ar_total', 20).map((r, i) => ({
      ...r,
      value: String(r.value) as unknown as number,
      period_start: `2026-10-${String(i + 1).padStart(2, '0')}T00:00:00Z`,
    }));
    const part = await learnNormals(clientOf({ derived_metrics: rows }), 'u1');

    expect(part.byMetric![0].latest).toBe(5);
  });
});

// ── what she sells ──────────────────────────────────────────────────────────

describe('no service figure is completed from a default', () => {
  const service = (over: Record<string, unknown>) => ({
    id: 's1',
    service_name: 'Session',
    price: null,
    currency: 'ILS',
    duration_minutes: null,
    ...over,
  });

  it('refuses an hourly rate when the price is missing', async () => {
    /*
     * Her MOST-BOOKED service, with 24 bookings, has no price. A rate computed
     * with a fallback would be fiction attached to her best-selling work.
     */
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({
        scheduling_services: [service({ duration_minutes: 60 })],
        scheduling_bookings: [],
      }),
      'u1'
    );

    expect(part.services![0].earningsPerHour).toBeNull();
    expect(part.incomplete).toBe(1);
  });

  it('refuses one when the duration is missing', async () => {
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({ scheduling_services: [service({ price: 800 })], scheduling_bookings: [] }),
      'u1'
    );

    expect(part.services![0].earningsPerHour).toBeNull();
    expect(part.incomplete).toBe(1);
  });

  it('computes it when both are genuinely set', async () => {
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({
        scheduling_services: [service({ price: '300.00', duration_minutes: 45 })],
        scheduling_bookings: [],
      }),
      'u1'
    );

    expect(part.services![0].earningsPerHour).toBe(400);
    expect(part.incomplete).toBe(0);
  });

  it('treats a price of zero as a real price, not a missing one', async () => {
    /* She has a free intro meeting. That is a decision, not an omission. */
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({
        scheduling_services: [service({ price: 0, duration_minutes: 60 })],
        scheduling_bookings: [],
      }),
      'u1'
    );

    expect(part.services![0].price).toBe(0);
    expect(part.services![0].earningsPerHour).toBe(0);
    expect(part.incomplete).toBe(0);
  });

  it('leaves the completion rate null for a service nobody booked', async () => {
    /* Zero of zero is not a rate. INV-1. */
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({ scheduling_services: [service({})], scheduling_bookings: [] }),
      'u1'
    );

    expect(part.services![0].completionRate).toBeNull();
    expect(part.services![0].bookings).toBe(0);
  });

  it('carries the service currency rather than a business default', async () => {
    /* `scheduling_services.currency` is the authority for what a client is charged. */
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({
        scheduling_services: [service({ currency: 'usd', price: 50, duration_minutes: 30 })],
        scheduling_bookings: [],
      }),
      'u1'
    );

    expect(part.services![0].currency).toBe('USD');
  });

  it('reports an unreadable catalogue as unreadable, never as an empty one', async () => {
    const { learnServiceEconomics } = await import('../serviceEconomics');
    const part = await learnServiceEconomics(
      clientOf({ scheduling_services: new Error('boom'), scheduling_bookings: [] }),
      'u1'
    );

    expect(part.read.state).toBe('unreadable');
    expect(part.services).toBeNull();
  });
});

// ── her cycle ───────────────────────────────────────────────────────────────

describe('a cycle time is a median of enough journeys', () => {
  it('takes the middle, not the mean', () => {
    /* One enquiry that sat for a year must not move the figure she recognises. */
    expect(medianOf([1, 2, 3, 4, 365])).toBe(3);
  });

  it('averages the two middles on an even count', () => {
    expect(medianOf([1, 2, 4, 5])).toBe(3);
  });

  it('has no answer for no journeys', () => {
    expect(medianOf([])).toBeNull();
  });

  it('treats zero as a measurement', async () => {
    /*
     * On the reporting account quotes are decided and invoices settled the
     * same day: median 0.0 over 19 and 29 journeys. Treating 0 as missing is
     * the fabricated-absence error pointed the other way.
     */
    expect(medianOf([0, 0, 0])).toBe(0);

    const { learnCycleTimes } = await import('../cycleTimes');
    const paidSameDay = Array.from({ length: MIN_CYCLE_SAMPLES }, () => ({
      created_at: '2026-11-01T09:00:00Z',
      paid_at: '2026-11-01T09:00:00Z',
    }));

    const part = await learnCycleTimes(
      clientOf({
        crm_contacts: [],
        proposals: [],
        scheduling_bookings: [],
        payment_invoices: paidSameDay,
      }),
      'u1'
    );

    expect(part.hops).toEqual([
      { hop: 'invoice_to_payment', medianDays: 0, sampleSize: MIN_CYCLE_SAMPLES },
    ]);
  });

  it('stays silent below the minimum rather than calling two journeys a habit', async () => {
    const { learnCycleTimes } = await import('../cycleTimes');
    const part = await learnCycleTimes(
      clientOf({
        crm_contacts: [],
        proposals: [],
        scheduling_bookings: [],
        payment_invoices: Array.from({ length: MIN_CYCLE_SAMPLES - 1 }, () => ({
          created_at: '2026-11-01T09:00:00Z',
          paid_at: '2026-11-03T09:00:00Z',
        })),
      }),
      'u1'
    );

    expect(part.hops).toEqual([]);
    expect(part.read.state).toBe('ok');
  });

  it('drops a span whose rows disagree about order rather than clamping it to zero', async () => {
    /*
     * A negative span means the two rows cannot both be right. A zero
     * substituted for it would read as "same day", which is a measurement.
     */
    const { learnCycleTimes } = await import('../cycleTimes');
    const backwards = Array.from({ length: MIN_CYCLE_SAMPLES }, () => ({
      created_at: '2026-11-10T09:00:00Z',
      paid_at: '2026-11-01T09:00:00Z',
    }));

    const part = await learnCycleTimes(
      clientOf({
        crm_contacts: [],
        proposals: [],
        scheduling_bookings: [],
        payment_invoices: backwards,
      }),
      'u1'
    );

    expect(part.hops).toEqual([]);
  });

  it('reports unreadable tables as unreadable, never as a fast cycle', async () => {
    const { learnCycleTimes } = await import('../cycleTimes');
    const part = await learnCycleTimes(
      clientOf({
        crm_contacts: new Error('boom'),
        proposals: [],
        scheduling_bookings: [],
        payment_invoices: [],
      }),
      'u1'
    );

    expect(part.read.state).toBe('unreadable');
    expect(part.hops).toBeNull();
  });
});

// ── what she engages with ───────────────────────────────────────────────────

describe('what she acts on, counted from what she did', () => {
  const row = (detector_id: string, action: string) => ({ detector_id, action });

  it('separates handing it to an agent from acting on it herself', async () => {
    const { learnAttention } = await import('../attention');
    const part = await learnAttention(
      clientOf({
        owner_insight_history: [
          row('cash_ar_overdue', 'viewed'),
          row('cash_ar_overdue', 'acted'),
          row('cash_ar_overdue', 'automated'),
        ],
      }),
      'u1'
    );

    const entry = part.byDetector!.find(d => d.detectorId === 'cash_ar_overdue')!;
    expect(entry.acted).toBe(1);
    expect(entry.automated).toBe(1);
  });

  it('never reports a negative seenAndLeft', async () => {
    /*
     * The dispositions are not strictly subsets of `viewed`: a card acted on
     * from the daily email was never marked viewed. Arithmetic must not leak
     * into a count she could read.
     */
    const { learnAttention } = await import('../attention');
    const part = await learnAttention(
      clientOf({
        owner_insight_history: [row('x', 'acted'), row('x', 'acted'), row('x', 'viewed')],
      }),
      'u1'
    );

    expect(part.byDetector![0].seenAndLeft).toBe(0);
  });

  it('reports an unreadable history as unreadable, never as "she ignored everything"', async () => {
    const { learnAttention } = await import('../attention');
    const part = await learnAttention(
      clientOf({ owner_insight_history: new Error('boom') }),
      'u1'
    );

    expect(part.read.state).toBe('unreadable');
    expect(part.byDetector).toBeNull();
    expect(part.everShown).toBeNull();
  });

  it('does not read was_helpful, which is null on every live row', async () => {
    /*
     * 0 of 109 rated. A null read as "not helpful" would quietly demote every
     * card on the platform.
     */
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '..', 'attention.ts'),
      'utf8'
    );
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');

    expect(code).not.toContain('was_helpful');
  });
});

// ── what she told us ────────────────────────────────────────────────────────

describe('what onboarding recorded, where null is not empty', () => {
  it('distinguishes "the extraction ran and found none" from "it never ran"', () => {
    /*
     * The same distinction `user_preferences.timezone` carries: NULL means
     * not recorded, `'UTC'` means chose UTC. Only the first is something a
     * readiness gate can act on.
     */
    const ran = onboardingFrom({ pain_points: [], goals: [] } as never);
    const never = onboardingFrom({} as never);

    expect(ran.painPoints).toEqual([]);
    expect(never.painPoints).toBeNull();
  });

  it('does not carry clients_per_week, which is a default or a guess', () => {
    /*
     * The audit in `OnboardingConversationManager`: it "was guessed from an
     * adjective ('busy' = 15) or defaulted to 5". Live, every non-null value
     * is one of those two, the column records no provenance, and settings
     * shows it to her as a plain fact without letting her correct it. A field
     * nothing may honestly use must not be on the type, or the next person
     * uses it.
     */
    const part = onboardingFrom({ clients_per_week: 15 } as never);

    expect('clientsPerWeek' in part).toBe(false);
  });

  it('treats a missing profile as not_built rather than unreadable', () => {
    const part = onboardingFrom(null);

    expect(part.read.state).toBe('not_built');
    expect(part.painPoints).toBeNull();
    expect(part.goals).toBeNull();
  });

  it('fails toward ignoring what was recorded, because it only ever reorders', () => {
    /*
     * These change no figure. On live data they are nearly always absent — one
     * of nine accounts has pain points and `revenue_tier` is null for every
     * one — so absent must be the ordinary path, not an error.
     */
    expect(onboardingFrom(null).read.onUnknown).toBe('assume_absent');
    expect(onboardingFrom({ goals: ['save_time'] } as never).read.onUnknown).toBe('assume_absent');
  });

  it('keeps an empty goals array rather than turning it into null', () => {
    expect(onboardingFrom({ goals: [] } as never).goals).toEqual([]);
  });
});

// ── the face ────────────────────────────────────────────────────────────────

describe('the face is declared like every other', () => {
  it('is one of the snapshot faces, so the INV-9 guard covers it', () => {
    expect(FACE_KEYS).toContain('learned');
  });

  it('one failing part does not take the others down', async () => {
    const { buildLearned } = await import('../buildLearned');
    const state = await buildLearned(
      clientOf({
        derived_metrics: new Error('boom'),
        scheduling_services: [],
        scheduling_bookings: [],
        crm_contacts: [],
        proposals: [],
        payment_invoices: [],
        owner_insight_history: [],
      }),
      'u1',
      { pain_points: ['no_shows'] } as never
    );

    expect(state.normals.read.state).toBe('unreadable');
    expect(state.services.read.state).toBe('ok');
    expect(state.attention.read.state).toBe('ok');
    expect(state.onboarding.painPoints).toEqual(['no_shows']);
    /* The face says SOME part failed, and the parts say which. */
    expect(state.read.state).toBe('partial');
  });

  it('every declared part is actually on the face', async () => {
    const { buildLearned } = await import('../buildLearned');
    const state = await buildLearned(clientOf({}), 'u1', null);

    for (const part of LEARNED_PARTS) {
      expect(state[part]).toBeDefined();
      /* INV-9: anything a conclusion depends on declares what its silence means. */
      expect(state[part].read.onUnknown).toBeDefined();
    }
  });
});

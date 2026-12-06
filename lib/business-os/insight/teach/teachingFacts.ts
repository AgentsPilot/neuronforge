/**
 * Turning what we learned about her into facts a card can state.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIGURES, NEVER PROSE
 *
 * Everything this module produces is a small object of NUMBERS. The sentence is
 * authored copy in `translations/{en,he,es}.ts` that takes them as parameters.
 * No explanatory string reaches an owner from a model: that is the rule the
 * whole session's guards exist to hold, and the reason this file has no
 * `string` field anywhere except an identifier.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HER OWN HISTORY IS THE ONLY YARDSTICK
 *
 * No industry figure exists on this platform and none is invented. Cohort
 * comparison was rejected as a product in 2026-10. `businessHealth.ts` refuses
 * a 0-100 grade because "'your retention scores 62/100' is an opinion wearing a
 * number's clothes". So every fact here is her own past, and where she has no
 * usable past the answer is silence plus the denominator she already carries.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ⚠️ THE NORMAL COMPARISON IS AN ALLOW-LIST, AND IT HAS TO BE
 *
 * Comparing a detection's `currentValue` with its metric's series assumes the
 * two are the SAME MEASUREMENT. Step 0 of this plan found they were not: the
 * detector and the metric writing `cashflow.ar_overdue_usd` selected different
 * invoices, 2 and 222.04 against 4 and 514.04 on a live account, and four other
 * accounts agreed only by coincidence of their data.
 *
 * That was one key of 43. The rest are unverified, and unverified here means
 * "wrong on at least one live account" until somebody checks. So a key earns a
 * place below only once its detector and its metric have been shown to measure
 * one thing. The list is short on purpose — the same discipline as
 * `GAP_MEASURABLE_DETECTORS`, which exists because the same error happened
 * there.
 *
 * Her CYCLE TIMES and her SERVICE figures need no such list: they are their own
 * measurement and are never compared with a detection's value.
 *
 * @module lib/business-os/insight/teach/teachingFacts
 */

import type { LearnedFace } from '../learn/types';
import type { CycleHop } from '../learn/types';
import { getMetricDefinition } from '../metrics/types';
import type { MetricKey, MetricUnit } from '../metrics/types';

/**
 * Metric keys whose detector value and `derived_metrics` series are one
 * measurement, each verified by hand.
 *
 * `cashflow.ar_overdue_usd` — verified 2026-12-05. Both now select through
 * `payments/overdueReceivables.ts`, and `oneOverdueDefinition.test.ts` asserts
 * neither re-derives it.
 *
 * Deliberately absent, with the reason:
 *   `cashflow.ar_total`     the detector's figure and the snapshot's differ in
 *                           which statuses count as owed; nobody has checked
 *   every other key         unverified. The step-0 finding is that unverified
 *                           disagrees on at least one live account
 */
export const COMPARABLE_METRIC_KEYS: ReadonlySet<string> = new Set([
  'cashflow.ar_overdue_usd',
]);

/**
 * Which hop of her own cycle is the one a finding is about.
 *
 * A mapping of meaning, not of data: an overdue invoice is about how long her
 * invoices take to be paid, and a stuck pipeline is about how long an enquiry
 * takes to become a booking. A detector absent from here gets no cycle line,
 * which is the right default — a cycle time attached to an unrelated finding
 * would read as an explanation for it.
 */
export const HOP_FOR_DETECTOR: Readonly<Record<string, CycleHop>> = {
  cash_ar_overdue: 'invoice_to_payment',
  cash_ar_aging: 'invoice_to_payment',
  cash_revenue_at_risk: 'invoice_to_payment',
  conv_pipeline_stuck: 'enquiry_to_booking',
  conv_no_next_step: 'enquiry_to_booking',
  crm_cold_leads: 'enquiry_to_booking',
  sales_stalled: 'enquiry_to_quote',
  conv_followup_overdue: 'enquiry_to_quote',
  conv_quote_acceptance_drop: 'quote_to_decision',
  conv_decline_reason: 'quote_to_decision',
};

/**
 * Detectors a service's own booking figures belong to.
 *
 * Only findings ABOUT bookings or services. Attaching "14 people booked this
 * and 1 turned up" to a finding about a broken web link would be a true fact in
 * a place that implies it is the cause.
 */
export const SERVICE_FACTS_FOR_DETECTOR: ReadonlySet<string> = new Set([
  'ret_no_show_spike',
  'ret_cancel_pattern',
  'ret_cancellation_spike',
  'ret_repeat_booking_low',
  'ops_service_performance',
  'conv_abandoned_bookings',
  'conv_service_rate_drop',
]);

/** Below this many deviations, "unusual" is noise. */
export const UNUSUAL_DEVIATIONS = 1.5;

/**
 * Below this many bookings a completion rate is one client's decision.
 *
 * Three, matching `MIN_NONZERO_READINGS`: the lowest count at which a pattern
 * is distinguishable from an instance.
 */
export const MIN_BOOKINGS_FOR_A_RATE = 3;


/** Where she stands against her own mean for this metric. */
export interface AgainstYourNormal {
  metricKey: string;
  /**
   * What the two figures ARE, so the renderer formats them as that.
   *
   * INV-2: a number is what it is labelled. Without this the card would have
   * to guess money from the key's namespace, and a count rendered with a
   * currency symbol is the `₪0` defect wearing different clothes.
   */
  unit: MetricUnit;
  periodType: 'daily' | 'weekly' | 'monthly';
  /** Her own mean. */
  normal: number;
  /** What the finding reports now. */
  now: number;
  /** How many of her own readings the mean rests on. */
  readings: number;
  /** How many of those were not zero, so a reader can weigh it. */
  nonZeroReadings: number;
  /**
   * Distance from her mean in her own deviations, rounded to one place.
   *
   * Null when her deviation is zero: every reading identical means there is no
   * spread to measure a distance in, and dividing by it would produce
   * `Infinity` on a card.
   */
  deviations: number | null;
  /** Whether `now` sits above or below her mean. Never "better" or "worse". */
  side: 'above' | 'below' | 'at';
}

/** How long this kind of work usually takes her. */
export interface YourCycle {
  hop: CycleHop;
  medianDays: number;
  /** How many of her own journeys that median rests on. */
  journeys: number;
}

/** One of her services, as her own bookings describe it. */
export interface YourService {
  name: string;
  bookings: number;
  completed: number;
  /** Rounded to whole percent. Absent where she has no bookings of it. */
  completionPercent: number | null;
}

/**
 * Everything learned that this one finding can honestly carry.
 *
 * Every field optional and absent rather than empty: a card renders the lines
 * it was given and says nothing where there is nothing. `null` is never used
 * to mean "none", because `process_parameters` is JSON and a stored null is
 * indistinguishable from a key somebody forgot to write.
 */
export interface TeachingFacts {
  againstYourNormal?: AgainstYourNormal;
  yourCycle?: YourCycle;
  /** Her two best and two worst by completion, at most. Never a league table. */
  yourServices?: YourService[];
  /**
   * How many of the things we watch have never happened on her account.
   *
   * Present only where it is most of them. "Nine of the fifteen things we watch
   * have never happened here" is why a card has no comparison to offer, and
   * saying so is better than silence that reads as an omission.
   */
  metricsNeverSeen?: { never: number; watched: number };
}

/** A detection, as much of it as this module reads. */
export interface DetectionForTeaching {
  detectorId: string;
  metricKey?: string | null;
  currentValue?: number | null;
}

/**
 * The facts this finding can state about her, or an empty object.
 *
 * Empty is the common and correct answer for a new account, and the caller
 * must store nothing rather than an empty block — see `hasAnything`.
 */
export function teachingFactsFor(
  detection: DetectionForTeaching,
  learned: LearnedFace
): TeachingFacts {
  const facts: TeachingFacts = {};

  /* ── where she stands against her own mean ─────────────────────────────── */
  const metricKey = detection.metricKey ?? null;
  const normals = learned.normals.read.state === 'unreadable' ? null : learned.normals.byMetric;

  if (metricKey && COMPARABLE_METRIC_KEYS.has(metricKey) && normals) {
    const normal = normals.find(candidate => candidate.metricKey === metricKey);
    const now = detection.currentValue;

    if (normal && typeof now === 'number' && Number.isFinite(now)) {
      /*
       * A zero deviation is not a small one. Every reading identical means
       * there is no spread to measure distance in, and `(now - mean) / 0` is
       * `Infinity` — which has reached a card on this platform before.
       */
      const deviations =
        normal.stdDev > 0 ? Math.round(((now - normal.mean) / normal.stdDev) * 10) / 10 : null;

      facts.againstYourNormal = {
        metricKey,
        /*
         * `count` where the metric is not in the catalogue. The conservative
         * direction: a plain number read as money is the worse error, and a
         * key reaching here that the catalogue does not know is already a
         * drift worth noticing rather than dressing up.
         */
        unit: getMetricDefinition(metricKey as MetricKey)?.unit ?? 'count',
        periodType: normal.periodType,
        normal: Math.round(normal.mean * 100) / 100,
        now: Math.round(now * 100) / 100,
        readings: normal.sampleSize,
        nonZeroReadings: normal.nonZeroReadings,
        deviations,
        side: now > normal.mean ? 'above' : now < normal.mean ? 'below' : 'at',
      };
    }
  }

  /* ── how long this kind of work usually takes her ──────────────────────── */
  const hop = HOP_FOR_DETECTOR[detection.detectorId];
  const hops = learned.cycle.read.state === 'unreadable' ? null : learned.cycle.hops;

  if (hop && hops) {
    const measured = hops.find(candidate => candidate.hop === hop);
    if (measured) {
      facts.yourCycle = {
        hop: measured.hop,
        medianDays: measured.medianDays,
        journeys: measured.sampleSize,
      };
    }
  }

  /* ── what her clients actually turn up for ─────────────────────────────── */
  if (SERVICE_FACTS_FOR_DETECTOR.has(detection.detectorId)) {
    const services = learned.services.read.state === 'unreadable' ? null : learned.services.services;

    /*
     * Only services with enough bookings for a rate to mean anything, and at
     * most four, ranked by completion. Her whole catalogue would be a league
     * table, which is a report rather than a thing to learn.
     */
    const ranked = (services ?? [])
      .filter(service => service.bookings >= MIN_BOOKINGS_FOR_A_RATE && service.completionRate !== null)
      .sort((a, b) => (b.completionRate ?? 0) - (a.completionRate ?? 0));

    if (ranked.length >= 2) {
      const picked = ranked.length <= 4 ? ranked : [...ranked.slice(0, 2), ...ranked.slice(-2)];

      facts.yourServices = picked.map(service => ({
        name: service.name,
        bookings: service.bookings,
        completed: service.completed,
        completionPercent:
          service.completionRate === null ? null : Math.round(service.completionRate * 100),
      }));
    }
  }

  /* ── why there may be nothing to compare with ──────────────────────────── */
  const { flat, considered } = learned.normals;
  if (
    typeof flat === 'number' &&
    typeof considered === 'number' &&
    considered > 0 &&
    flat * 2 > considered
  ) {
    facts.metricsNeverSeen = { never: flat, watched: considered };
  }

  return facts;
}

/** Whether there is anything worth storing. An empty block must not be written. */
export function hasAnything(facts: TeachingFacts): boolean {
  return Object.keys(facts).length > 0;
}

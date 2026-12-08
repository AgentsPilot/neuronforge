/**
 * The six learning-loop measures, per week, for one business (learning loop
 * Phase B, B2, requirement 6.3). Rows in, weekly figures out.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE, AND ONE INTERPRETATION
 *
 * The route reads; this computes (SA SB-4: "the measures computation itself is
 * a pure module"). Every reaction row is read through
 * `insight/learn/reactionMeaning.ts`, the same rules `learnAttention` uses, so
 * a dismissal means the same thing to the ranking and to the admin (B2-R9).
 *
 *   1  clean-approval rate   `approved` / every reaction, held items and
 *                            Needs-you sends (S-4: keyed on the stored job)
 *   2  edit rate             `edited` / (`approved` + `edited`), same population
 *   3  dismissals + expiries `dismissed` + `expired` + `ignored`, every surface,
 *                            split by item kind (S-5), a count
 *   4  hold precision        `released` / resolved holds (`released`,
 *                            `released_edited`, `rejected`, `expired`);
 *                            `superseded` apart, live holds out; by reason
 *   5  double contact        `doubleContact.ts` (keyed per account, WR-5)
 *   6  lead alert reach      alerted / (filed - legitimate skips), per SB-6,
 *                            each person judged by their first enquiry's own
 *                            outcome (alerts and records before their next
 *                            enquiry only, SA CR-B1-1)
 *
 * Plus "items shown" (Needs-you and held exposures) as context (B2-R14).
 *
 * WHAT A FIGURE CAN BE. `ok` with its n (numerator and denominator are always
 * returned; a rate with denominator 0 is `null`, shown as "no data", never 0%);
 * `error` when a source it needs could not be read (one failed read never
 * fails the others); `not_measured` for a week before its source existed
 * (`countedSince.ts`) or, for measure 6, before the audit archive cutoff.
 *
 * NO MONEY, NO PERSONAL CONTENT. No amount is read (B2-R12). Labels are static
 * ids only: recommendation types, job ids, reason codes. Never `insights.title`
 * (B2-R13, sharpened by SA).
 *
 * @module lib/business-os/learning-loop/weeklyMeasures
 */

import type { EmailEnquiryAlertReason } from '@/lib/business-os/leads/alertOwnerOfEmailEnquiry';
import type { MeasuredInterval } from '@/lib/business-os/jobs/minInterval';
import {
  isCleanApproval,
  isNeedsYouSend,
  isNegative,
  itemKindOf,
  readRow,
  recommendationTypeOf,
  type ReactionRowFacts,
} from '@/lib/business-os/insight/learn/reactionMeaning';
import { MEASURE_COUNTED_SINCE, isCounted, isCountedAt } from './countedSince';
import { bucketIndexOf, computeDoubleContact, type Bucket, type DecisionFacts } from './doubleContact';

// ── the G-1 reason table (SA ruling SB-6) ────────────────────────────────────

/** How measure 6 reads each reason a G-1 record can carry. */
export type LeadAlertReasonClass = 'legitimate_skip' | 'not_an_enquiry' | 'miss';

/**
 * THE one table (workplan §2.6). Typed against the exported union, so a new
 * reason added to `alertOwnerOfEmailEnquiry` fails to compile here until it is
 * classed.
 */
export const LEAD_ALERT_REASON_CLASS: Readonly<Record<EmailEnquiryAlertReason, LeadAlertReasonClass>> = {
  /* Out of the denominator: the alert was rightly not sent. */
  disabled: 'legitimate_skip',
  known_contact: 'legitimate_skip',
  no_owner_email: 'legitimate_skip',
  /* Reached by another door (a website lead). */
  already_alerted: 'legitimate_skip',
  /* Out entirely, counted apart. */
  no_enquiry: 'not_an_enquiry',
  no_contact: 'not_an_enquiry',
  access_denied: 'not_an_enquiry',
  /* Misses. `threw` keeps its claim activity, so it is subtracted from the numerator by this record. */
  send_failed: 'miss',
  unreadable: 'miss',
  claim_failed: 'miss',
  threw: 'miss',
};

function isAlertReason(value: unknown): value is EmailEnquiryAlertReason {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LEAD_ALERT_REASON_CLASS, value);
}

/** The misses, in the order one is named when a contact has several records. */
const MISS_REASONS = ['threw', 'send_failed', 'claim_failed', 'unreadable'] as const;
type MissReason = (typeof MISS_REASONS)[number] | 'no_record';

// ── shapes ───────────────────────────────────────────────────────────────────

/** A figure that could not be given, and why. */
export type NotGiven = { status: 'error' } | { status: 'not_measured' };

export interface RateLine {
  numerator: number;
  denominator: number;
  /** `numerator / denominator`, or null at denominator 0 ("no data", B2-R6). */
  rate: number | null;
}

export type RateMeasure = ({ status: 'ok'; perType: Array<RateLine & { type: string }> } & RateLine) | NotGiven;

export type DismissalsMeasure =
  | {
      status: 'ok';
      /** Per item kind; null for a kind whose source had not started that week. */
      byKind: { advisor: number | null; needsYou: number | null; held: number | null };
    }
  | NotGiven;

export type HoldPrecisionMeasure =
  | ({
      status: 'ok';
      /** Resolved `superseded` (the owner sent it another way): shown apart, not in the rate. */
      superseded: number;
      /** A hold with two reasons counts under each. */
      byReason: Array<RateLine & { reason: string }>;
    } & RateLine)
  | NotGiven;

export type DoubleContactMeasure =
  | {
      status: 'ok';
      doubles: number;
      ownerRepeats: number;
      prevented: number;
      byJob: Array<{ jobId: string; doubles: number; ownerRepeats: number; prevented: number }>;
    }
  | NotGiven;

export type LeadAlertMeasure =
  | ({
      status: 'ok';
      /** Email enquiries filed (distinct contacts, tagged `email-enquiry`). */
      filed: number;
      /** Filed but rightly not alerted (SB-6), out of the denominator. */
      legitimateSkips: number;
      /** G-1 records that were not an enquiry at all, counted apart. */
      notAnEnquiry: number;
      /** The misses (denominator minus numerator), by what explains them. */
      misses: Record<MissReason, number>;
      /** G-1 records whose reason is not one of the eleven (never expected). */
      unclassifiedRecords: number;
    } & RateLine)
  | NotGiven;

export type ItemsShown = { status: 'ok'; needsYou: number; held: number } | NotGiven;

export interface WeekMeasures {
  cleanApproval: RateMeasure;
  editRate: RateMeasure;
  dismissals: DismissalsMeasure;
  holdPrecision: HoldPrecisionMeasure;
  doubleContact: DoubleContactMeasure;
  leadAlertReach: LeadAlertMeasure;
  itemsShown: ItemsShown;
}

/** The reaction row fields read here: the shared module's, plus the id. */
export type MeasureReactionRow = ReactionRowFacts & { id: string };

/** The decision row fields read here (measures 4 and 5). */
export interface MeasureDecisionRow extends DecisionFacts {
  hold_status?: string | null;
  resolved_at?: string | null;
}

export interface LeadAlertInputs {
  /** `enquiry_received` and `lead_alert_sent` activities. */
  activities: ReadonlyArray<{ contact_id: string; activity_type: string; created_at: string }>;
  /** Contacts among those tagged `email-enquiry`. */
  taggedContactIds: readonly string[];
  /** G-1 records: the contact id (or null) and the reason only. */
  notSent: ReadonlyArray<{ created_at: string; entity_id: string | null; reason: string | null }>;
  /** The latest audit archive cutoff (ISO), or null when nothing was archived. */
  archiveCutoff: string | null;
}

export interface WeeklyMeasuresInput {
  buckets: readonly Bucket[];
  /** Null when the read failed: measures 1 to 3 and items shown are `error`. */
  reactions: readonly MeasureReactionRow[] | null;
  /** Null when the read failed: measures 4 and 5 are `error`. May include the lookback rows. */
  decisions: readonly MeasureDecisionRow[] | null;
  /** Null when the once-per-entity lookback failed: measure 5 is `error`. */
  lookback: readonly MeasureDecisionRow[] | null;
  intervals: Readonly<Record<string, MeasuredInterval>>;
  /** Null when any of measure 6's reads failed (incl. the archive cutoff). */
  leadAlert: LeadAlertInputs | null;
}

/*
 * The two activity types measure 6 reads. Spelled here rather than imported
 * from `CRMActivityRepository` (`ENQUIRY_RECEIVED_ACTIVITY`,
 * `LEAD_ALERT_SENT_ACTIVITY`) because this module is pure and that file builds
 * a service-role client at load; `weeklyMeasures.test.ts` pins that they agree.
 */
export const ENQUIRY_ACTIVITY = 'enquiry_received';
export const LEAD_ALERT_ACTIVITY = 'lead_alert_sent';

const RESOLVED_HOLD = new Set(['released', 'released_edited', 'rejected', 'expired']);

// ── helpers ──────────────────────────────────────────────────────────────────

function line(numerator: number, denominator: number): RateLine {
  return { numerator, denominator, rate: denominator === 0 ? null : numerator / denominator };
}

const ERROR = { status: 'error' } as const;
const NOT_MEASURED = { status: 'not_measured' } as const;

function counted(since: string | null, bucket: Bucket): boolean {
  return isCounted(since, bucket.end);
}

/** Group rows into their buckets by a time field. Rows outside every bucket are dropped. */
function byBucket<T>(rows: readonly T[], buckets: readonly Bucket[], at: (row: T) => string | null | undefined): T[][] {
  const out: T[][] = buckets.map(() => []);
  for (const row of rows) {
    const time = at(row);
    if (!time) continue;
    const index = bucketIndexOf(buckets, time);
    if (index >= 0) out[index].push(row);
  }
  return out;
}

// ── measures 1 to 3 and items shown ──────────────────────────────────────────

function approvalMeasures(rows: readonly MeasureReactionRow[], bucket: Bucket): Pick<WeekMeasures, 'cleanApproval' | 'editRate'> {
  const clean = { n: 0, d: 0 };
  const edit = { n: 0, d: 0 };
  const cleanByType = new Map<string, { n: number; d: number }>();
  const editByType = new Map<string, { n: number; d: number }>();

  for (const row of rows) {
    if (!(itemKindOf(row) === 'held' || isNeedsYouSend(row))) continue;
    const read = readRow(row);
    if (!read || 'exposure' in read) continue;
    const { reaction } = read.event;
    const type = recommendationTypeOf(row) || 'unknown';

    /* CR-B1-2: inside the week holding the date, only rows at or after it. */
    if (isCountedAt(MEASURE_COUNTED_SINCE.cleanApproval, row.created_at)) {
      const cleanType = cleanByType.get(type) ?? { n: 0, d: 0 };
      clean.d += 1;
      cleanType.d += 1;
      if (isCleanApproval(read.event)) {
        clean.n += 1;
        cleanType.n += 1;
      }
      cleanByType.set(type, cleanType);
    }

    if ((reaction === 'approved' || reaction === 'edited') && isCountedAt(MEASURE_COUNTED_SINCE.editRate, row.created_at)) {
      const editType = editByType.get(type) ?? { n: 0, d: 0 };
      edit.d += 1;
      editType.d += 1;
      if (reaction === 'edited') {
        edit.n += 1;
        editType.n += 1;
      }
      editByType.set(type, editType);
    }
  }

  const perType = (map: Map<string, { n: number; d: number }>) =>
    [...map].sort(([a], [b]) => a.localeCompare(b)).map(([type, c]) => ({ type, ...line(c.n, c.d) }));

  return {
    cleanApproval: counted(MEASURE_COUNTED_SINCE.cleanApproval, bucket)
      ? { status: 'ok', ...line(clean.n, clean.d), perType: perType(cleanByType) }
      : NOT_MEASURED,
    editRate: counted(MEASURE_COUNTED_SINCE.editRate, bucket)
      ? { status: 'ok', ...line(edit.n, edit.d), perType: perType(editByType) }
      : NOT_MEASURED,
  };
}

function dismissalsMeasure(rows: readonly MeasureReactionRow[], bucket: Bucket): DismissalsMeasure {
  const since = MEASURE_COUNTED_SINCE.dismissals;
  const sinceOfKind = { advisor: since.advisor, needs_you: since.needsYou, held: since.held };
  const tally = { advisor: 0, needs_you: 0, held: 0 };
  for (const row of rows) {
    const read = readRow(row);
    if (!read || 'exposure' in read || !isNegative(read.event.reaction)) continue;
    const kind = itemKindOf(row);
    /* Each kind from its own date (CR-B1-2). */
    if (kind && isCountedAt(sinceOfKind[kind], row.created_at)) tally[kind] += 1;
  }
  return {
    status: 'ok',
    byKind: {
      advisor: counted(since.advisor, bucket) ? tally.advisor : null,
      needsYou: counted(since.needsYou, bucket) ? tally.needs_you : null,
      held: counted(since.held, bucket) ? tally.held : null,
    },
  };
}

function itemsShownMeasure(rows: readonly MeasureReactionRow[], bucket: Bucket): ItemsShown {
  if (!counted(MEASURE_COUNTED_SINCE.itemsShown, bucket)) return NOT_MEASURED;
  let needsYou = 0;
  let held = 0;
  for (const row of rows) {
    const read = readRow(row);
    if (!read || !('exposure' in read) || !isCountedAt(MEASURE_COUNTED_SINCE.itemsShown, row.created_at)) continue;
    const kind = itemKindOf(row);
    if (kind === 'held') held += 1;
    else if (kind === 'needs_you') needsYou += 1;
  }
  return { status: 'ok', needsYou, held };
}

// ── measure 4 ────────────────────────────────────────────────────────────────

function holdPrecisionMeasure(holds: readonly MeasureDecisionRow[], bucket: Bucket): HoldPrecisionMeasure {
  if (!counted(MEASURE_COUNTED_SINCE.holdPrecision, bucket)) return NOT_MEASURED;
  let numerator = 0;
  let denominator = 0;
  let superseded = 0;
  const reasons = new Map<string, { n: number; d: number }>();

  for (const hold of holds) {
    /* Anchored on `resolved_at`, the field the hold is bucketed by (CR-B1-2). */
    if (!hold.resolved_at || !isCountedAt(MEASURE_COUNTED_SINCE.holdPrecision, hold.resolved_at)) continue;
    if (hold.hold_status === 'superseded') {
      superseded += 1;
      continue;
    }
    if (!hold.hold_status || !RESOLVED_HOLD.has(hold.hold_status)) continue;
    const released = hold.hold_status === 'released';
    denominator += 1;
    if (released) numerator += 1;
    for (const reason of new Set(hold.reasons ?? [])) {
      const tally = reasons.get(reason) ?? { n: 0, d: 0 };
      tally.d += 1;
      if (released) tally.n += 1;
      reasons.set(reason, tally);
    }
  }

  return {
    status: 'ok',
    ...line(numerator, denominator),
    superseded,
    byReason: [...reasons].sort(([a], [b]) => a.localeCompare(b)).map(([reason, c]) => ({ reason, ...line(c.n, c.d) })),
  };
}

// ── measure 6 ────────────────────────────────────────────────────────────────

function leadAlertMeasures(inputs: LeadAlertInputs, buckets: readonly Bucket[]): LeadAlertMeasure[] {
  const since = MEASURE_COUNTED_SINCE.leadAlertReach;
  const tagged = new Set(inputs.taggedContactIds);

  /* Every email enquiry of each tagged person, oldest first. */
  const enquiries = new Map<string, number[]>();
  for (const activity of inputs.activities) {
    if (activity.activity_type !== ENQUIRY_ACTIVITY || !tagged.has(activity.contact_id)) continue;
    const times = enquiries.get(activity.contact_id) ?? [];
    times.push(Date.parse(activity.created_at));
    enquiries.set(activity.contact_id, times);
  }

  const alertsByContact = new Map<string, number[]>();
  for (const activity of inputs.activities) {
    if (activity.activity_type !== LEAD_ALERT_ACTIVITY) continue;
    const times = alertsByContact.get(activity.contact_id) ?? [];
    times.push(Date.parse(activity.created_at));
    alertsByContact.set(activity.contact_id, times);
  }

  const recordsByContact = new Map<string, Array<{ at: number; reason: EmailEnquiryAlertReason }>>();
  const notAnEnquiryByBucket = buckets.map(() => 0);
  const unclassifiedByBucket = buckets.map(() => 0);
  for (const record of inputs.notSent) {
    const index = isCountedAt(since, record.created_at) ? bucketIndexOf(buckets, record.created_at) : -1;
    if (!isAlertReason(record.reason)) {
      if (index >= 0) unclassifiedByBucket[index] += 1;
      continue;
    }
    if (LEAD_ALERT_REASON_CLASS[record.reason] === 'not_an_enquiry' && index >= 0) notAnEnquiryByBucket[index] += 1;
    if (record.entity_id) {
      const list = recordsByContact.get(record.entity_id) ?? [];
      list.push({ at: Date.parse(record.created_at), reason: record.reason });
      recordsByContact.set(record.entity_id, list);
    }
  }

  const tallies = buckets.map(() => ({
    filed: 0,
    legitimateSkips: 0,
    numerator: 0,
    denominator: 0,
    misses: { threw: 0, send_failed: 0, claim_failed: 0, unreadable: 0, no_record: 0 } as Record<MissReason, number>,
  }));

  for (const [contactId, times] of enquiries) {
    times.sort((a, b) => a - b);
    const first = times[0];
    /* The person's next enquiry closes the window; none means no upper bound. */
    const next = times.find(time => time > first) ?? Infinity;
    /* Counted since: judged by the first enquiry's time (CR-B1-2). */
    if (!isCountedAt(since, new Date(first).toISOString())) continue;
    const index = bucketIndexOf(buckets, new Date(first).toISOString());
    if (index < 0) continue;
    const tally = tallies[index];

    /*
     * CR-B1-1: the outcome of THIS enquiry, from the run it started. Only the
     * alerts and G-1 records at or after the first enquiry and before the
     * next one count, so a later alerted enquiry cannot turn an earlier miss
     * into a reach, and a week's figure does not depend on later weeks. A
     * website-lead alert shortly BEFORE the email enquiry falls outside, and
     * the person reads as `already_alerted` (a legitimate skip), SB-6's meaning.
     */
    const inWindow = (at: number) => at >= first && at < next;
    const alerted = (alertsByContact.get(contactId) ?? []).some(inWindow);
    const reasons = new Set((recordsByContact.get(contactId) ?? []).filter(r => inWindow(r.at)).map(r => r.reason));
    const classes = new Set([...reasons].map(reason => LEAD_ALERT_REASON_CLASS[reason]));
    tally.filed += 1;

    /* A claim kept by `threw` is not an alert the owner received (SB-6). */
    if (alerted && !reasons.has('threw')) {
      tally.denominator += 1;
      tally.numerator += 1;
      continue;
    }
    if (classes.has('legitimate_skip')) {
      tally.legitimateSkips += 1;
      continue;
    }
    if (classes.has('not_an_enquiry')) continue; /* counted apart from its record */

    tally.denominator += 1;
    const named = MISS_REASONS.find(reason => reasons.has(reason));
    tally.misses[named ?? 'no_record'] += 1;
  }

  return buckets.map((bucket, index) => {
    const archived = inputs.archiveCutoff !== null && Date.parse(bucket.start) < Date.parse(inputs.archiveCutoff);
    if (!counted(since, bucket) || archived) return NOT_MEASURED;
    const tally = tallies[index];
    return {
      status: 'ok',
      ...line(tally.numerator, tally.denominator),
      filed: tally.filed,
      legitimateSkips: tally.legitimateSkips,
      notAnEnquiry: notAnEnquiryByBucket[index],
      misses: tally.misses,
      unclassifiedRecords: unclassifiedByBucket[index],
    };
  });
}

// ── the whole ────────────────────────────────────────────────────────────────

/** Every measure for every bucket, in bucket order. */
export function computeWeeklyMeasures(input: WeeklyMeasuresInput): WeekMeasures[] {
  const { buckets } = input;

  const reactionsByBucket = input.reactions ? byBucket(input.reactions, buckets, row => row.created_at) : null;
  const holdsByBucket = input.decisions
    ? byBucket(
        input.decisions.filter(row => row.decision === 'hold'),
        buckets,
        row => row.resolved_at
      )
    : null;
  const doubles =
    input.decisions && input.lookback
      ? computeDoubleContact(
          [...input.lookback, ...input.decisions],
          input.intervals,
          buckets,
          MEASURE_COUNTED_SINCE.doubleContact ? `${MEASURE_COUNTED_SINCE.doubleContact}T00:00:00.000Z` : null
        )
      : null;
  const leads = input.leadAlert ? leadAlertMeasures(input.leadAlert, buckets) : null;

  return buckets.map((bucket, index) => {
    const reactions = reactionsByBucket?.[index];
    const approvals = reactions ? approvalMeasures(reactions, bucket) : { cleanApproval: ERROR, editRate: ERROR };
    const double = doubles?.[index];

    return {
      ...approvals,
      dismissals: reactions ? dismissalsMeasure(reactions, bucket) : ERROR,
      holdPrecision: holdsByBucket ? holdPrecisionMeasure(holdsByBucket[index], bucket) : ERROR,
      doubleContact: !double
        ? ERROR
        : counted(MEASURE_COUNTED_SINCE.doubleContact, bucket)
          ? {
              status: 'ok',
              doubles: double.doubles,
              ownerRepeats: double.ownerRepeats,
              prevented: double.prevented,
              byJob: Object.entries(double.byJob)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([jobId, counts]) => ({ jobId, ...counts })),
            }
          : NOT_MEASURED,
      leadAlertReach: leads ? leads[index] : ERROR,
      itemsShown: reactions ? itemsShownMeasure(reactions, bucket) : ERROR,
    };
  });
}

/**
 * Which parts of the business changed at the SAME moment, and which did not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE QUESTION NO DETECTOR CAN ASK
 *
 * Every one of the 49 detectors looks at one domain and reports a level:
 * "revenue is down 74%", "30 hours are empty", "16 invoices are overdue". Each
 * is true and none can see another, so the deck reports a handful of separate
 * misfortunes and the owner is left to guess whether they are related.
 *
 * On the reporting account they were one event. Measured 2026-12-04:
 *
 *   bookings taken      last on 12 Nov, nothing for 22 days
 *   payments received   last on 12 Nov, nothing for 22 days
 *   invoices issued     still going, 10 in the last 21 days
 *   contacts added      still going, though barely
 *
 * Two series stopped on the SAME DAY while a third carried on. That is a
 * different statement from either card: not "revenue fell" and separately
 * "the calendar is empty", but "taking bookings and taking money stopped
 * together on 12 November, and you kept invoicing after it".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE CONTRAST IS REQUIRED, NOT DECORATION
 *
 * If EVERY series stops at once, the likely cause is that nobody is using the
 * system — a holiday, a closure, an integration that broke. That is worth
 * saying, but it is not a business finding and must not be dressed as one.
 *
 * A finding needs something that KEPT GOING. The contrast is what makes the
 * stop specific to a part of the business rather than to the records
 * themselves, and it is the difference between "your bookings stopped" and
 * "your data stopped".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DETERMINISTIC. NO MODEL.
 *
 * "Did these two series stop in the same week" is arithmetic. A model is not
 * needed to notice it and must not be trusted to, because it would be
 * inferring a date from numbers — exactly what INV-7 forbids. Phrasing can go
 * to a narrator afterwards; the FINDING is computed here.
 *
 * Pure: no clock, no database. The caller supplies the weeks.
 *
 * @module lib/business-os/insight/reason/togetherAt
 */

/** One named weekly series, oldest week first. */
export interface Series {
  /** Stable key, e.g. `bookings_taken`. Never shown to an owner. */
  key: string;
  /**
   * One value per week, oldest first, aligned with every other series in the
   * call. A null is "we could not read this week", which is NOT zero — INV-1 —
   * and makes the series unusable rather than quiet.
   */
  weekly: Array<number | null>;
}

export type SeriesState =
  /** Had activity, then nothing, for at least `quietWeeksNeeded`. */
  | { kind: 'stopped'; lastActiveIndex: number; quietWeeks: number }
  /** Still had activity in the most recent week. */
  | { kind: 'running' }
  /** Never had any activity in the window: nothing to have stopped. */
  | { kind: 'never' }
  /** A week could not be read, so no claim is possible. */
  | { kind: 'unreadable' };

export interface TogetherFinding {
  /** Series that went quiet in the same week. At least two. */
  stopped: string[];
  /** The index of that week in the supplied arrays. */
  weekIndex: number;
  /** How many whole weeks have passed with nothing. */
  quietWeeks: number;
  /** Series still running, which is what makes the stop specific. */
  stillRunning: string[];
}

/**
 * How long a series must be quiet before the silence means anything.
 *
 * One week of nothing is a slow week. Two is a pattern, and two is also long
 * enough that a weekly cadence has had a chance to appear.
 */
export const QUIET_WEEKS_NEEDED = 2;

/**
 * How many weeks of activity a series needs before its silence is a change.
 *
 * Without this, a series with one booking ever would "stop" the week after,
 * which is not a finding about the business.
 */
export const ACTIVE_WEEKS_NEEDED = 2;

/** What this one series is doing. */
export function stateOf(
  series: Series,
  quietWeeksNeeded = QUIET_WEEKS_NEEDED,
  activeWeeksNeeded = ACTIVE_WEEKS_NEEDED
): SeriesState {
  const { weekly } = series;
  if (weekly.length === 0) return { kind: 'never' };

  /*
   * An unreadable week poisons the whole series. A gap we cannot see into
   * might hold the activity that would disprove "it stopped", and reporting a
   * stop we cannot prove is the failure this module exists to avoid.
   */
  if (weekly.some(v => v === null || !Number.isFinite(v as number))) {
    return { kind: 'unreadable' };
  }

  const values = weekly as number[];
  const activeWeeks = values.filter(v => v > 0).length;
  if (activeWeeks === 0) return { kind: 'never' };
  if (activeWeeks < activeWeeksNeeded) return { kind: 'never' };

  let lastActiveIndex = -1;
  for (let i = values.length - 1; i >= 0; i -= 1) {
    if (values[i] > 0) {
      lastActiveIndex = i;
      break;
    }
  }

  const quietWeeks = values.length - 1 - lastActiveIndex;
  if (quietWeeks < quietWeeksNeeded) return { kind: 'running' };

  return { kind: 'stopped', lastActiveIndex, quietWeeks };
}

/**
 * Series that stopped together, where something else kept going.
 *
 * Returns null when there is nothing to say: fewer than two series stopped in
 * any one week, or nothing at all is still running.
 *
 * ALL OF THEM STOPPING RETURNS NULL, and that is deliberate. With no contrast
 * the honest reading is that the records stopped, not the business, and this
 * function refuses to dress one as the other. The caller may still want to
 * report "nothing has been recorded in three weeks" — but that is a different
 * sentence and it belongs to a different check.
 */
export function stoppedTogether(
  all: Series[],
  quietWeeksNeeded = QUIET_WEEKS_NEEDED
): TogetherFinding | null {
  const states = new Map<string, SeriesState>();
  for (const series of all) states.set(series.key, stateOf(series, quietWeeksNeeded));

  const stillRunning = [...states.entries()]
    .filter(([, s]) => s.kind === 'running')
    .map(([key]) => key)
    .sort();

  /* No contrast, no finding. See the note above. */
  if (stillRunning.length === 0) return null;

  /* Group the stopped ones by the week they last had anything. */
  const byWeek = new Map<number, string[]>();
  for (const [key, state] of states) {
    if (state.kind !== 'stopped') continue;
    const bucket = byWeek.get(state.lastActiveIndex) ?? [];
    bucket.push(key);
    byWeek.set(state.lastActiveIndex, bucket);
  }

  /*
   * The largest group, and the most recent among equals: a stop two series
   * share is a stronger claim than one, and a recent one is more actionable
   * than an old one.
   */
  let best: TogetherFinding | null = null;
  for (const [weekIndex, keys] of byWeek) {
    if (keys.length < 2) continue;
    const state = states.get(keys[0]);
    const quietWeeks = state?.kind === 'stopped' ? state.quietWeeks : 0;

    if (
      best === null ||
      keys.length > best.stopped.length ||
      (keys.length === best.stopped.length && weekIndex > best.weekIndex)
    ) {
      best = { stopped: [...keys].sort(), weekIndex, quietWeeks, stillRunning };
    }
  }

  return best;
}

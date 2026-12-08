/**
 * Which weeks the admin learning-loop measures cover (learning loop Phase B,
 * B2-R5, SA ruling W-Q6).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO WAYS TO ASK, ONE ANSWER SHAPE
 *
 *   `{ weeks: N }`  (1 to 12, default 12)  N complete UTC weeks, Monday 00:00
 *                   to Monday 00:00, ending with the last complete week, plus
 *                   "this week so far" kept apart.
 *   `{ from: D }`   7-day blocks starting at D 00:00 UTC, up to now, at most
 *                   12. When D is more than 12 weeks back, the FIRST 12 blocks
 *                   from D (W-Q6), so "week 2, 6, 12 from the pilot start"
 *                   reads directly. The last block may be partial and says so.
 *
 * Every block carries its number and its UTC dates (W-Q6). Nothing here is
 * stored: the chosen range is the admin's own reading (OB-4).
 *
 * Exposure days are business-local (W-Q10) while these weeks are UTC, so an
 * exposure recorded late on a Sunday in a timezone ahead of UTC can land in
 * the previous UTC week. The drawer's purpose line states that edge.
 *
 * Pure: no clock is read here; `now` is passed in.
 *
 * @module lib/business-os/learning-loop/weekRange
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** The most weeks one request covers (B2-R5). */
export const MAX_WEEKS = 12;
/** The default range (B2-R5). */
export const DEFAULT_WEEKS = 12;

export type WeekRangeRequest = { weeks: number } | { from: string };

export interface WeekBlock {
  /** 1-based position in the range (W-Q6). */
  index: number;
  /** ISO, inclusive. */
  start: string;
  /** ISO, exclusive. For a partial block, `now`. */
  end: string;
  /** "Week 2: 2026-12-14 to 2026-12-20 (UTC)". */
  label: string;
  /** True when the block has not ended yet. */
  partial: boolean;
}

export interface ResolvedWeeks {
  mode: 'weeks' | 'from';
  weeks: WeekBlock[];
  /** The current partial week, kept apart (weeks mode only). */
  thisWeekSoFar: WeekBlock | null;
  /** ISO: the earliest instant any block covers. */
  since: string;
  /** ISO: the latest instant any block covers (exclusive). */
  until: string;
}

/** `YYYY-MM-DD` of an instant, in UTC. */
export function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Monday 00:00 UTC of the week holding `at`. */
export function mondayOf(at: Date): Date {
  const midnight = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  /* getUTCDay: Sunday 0 ... Saturday 6; days since Monday: (day + 6) % 7. */
  const sinceMonday = (new Date(midnight).getUTCDay() + 6) % 7;
  return new Date(midnight - sinceMonday * DAY_MS);
}

/** Parse a strict `YYYY-MM-DD` as 00:00 UTC; null when it is not a real date. */
export function parseUtcDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  /* Date.UTC rolls 2026-02-30 over to March; a real date round-trips. */
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null;
  return at;
}

function block(index: number, start: Date, fullEnd: Date, now: Date, numbered: boolean): WeekBlock {
  const partial = fullEnd.getTime() > now.getTime();
  const end = partial ? now : fullEnd;
  /* The last DAY the block covers: the day before its exclusive end, or today when partial. */
  const lastDay = partial ? utcDate(now) : utcDate(new Date(fullEnd.getTime() - DAY_MS));
  const dates = `${utcDate(start)} to ${lastDay} (UTC)`;
  const label = `${numbered ? `Week ${index}: ` : ''}${dates}${partial ? ', so far' : ''}`;
  return { index, start: start.toISOString(), end: end.toISOString(), label, partial };
}

/**
 * The blocks of one request. The caller validates first (`weeks` 1 to 12,
 * `from` a real date not in the future); this function trusts its input but
 * still clamps, so a bad value cannot make it loop.
 */
export function resolveWeeks(request: WeekRangeRequest, now: Date): ResolvedWeeks {
  if ('from' in request) {
    const start = parseUtcDate(request.from) ?? mondayOf(now);
    const weeks: WeekBlock[] = [];
    for (let i = 0; i < MAX_WEEKS; i++) {
      const blockStart = new Date(start.getTime() + i * WEEK_MS);
      if (blockStart.getTime() > now.getTime()) break;
      weeks.push(block(i + 1, blockStart, new Date(blockStart.getTime() + WEEK_MS), now, true));
    }
    const since = weeks[0]?.start ?? start.toISOString();
    const until = weeks[weeks.length - 1]?.end ?? start.toISOString();
    return { mode: 'from', weeks, thisWeekSoFar: null, since, until };
  }

  const count = Math.min(Math.max(Math.trunc(request.weeks) || DEFAULT_WEEKS, 1), MAX_WEEKS);
  const thisMonday = mondayOf(now);
  const weeks: WeekBlock[] = [];
  for (let i = count; i >= 1; i--) {
    const start = new Date(thisMonday.getTime() - i * WEEK_MS);
    weeks.push(block(count - i + 1, start, new Date(start.getTime() + WEEK_MS), now, false));
  }
  const thisWeekSoFar = block(count + 1, thisMonday, new Date(thisMonday.getTime() + WEEK_MS), now, false);
  thisWeekSoFar.label = `This week so far: ${utcDate(thisMonday)} to ${utcDate(now)} (UTC)`;
  return {
    mode: 'weeks',
    weeks,
    thisWeekSoFar,
    since: weeks[0].start,
    until: thisWeekSoFar.end,
  };
}

/**
 * Double contact: was one client contacted twice for the same thing inside the
 * job's minimum interval? (Learning loop Phase B, B2 measure 5; the Health
 * tile in B-3 reuses it.)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULE (requirement 6.3, measure 5)
 *
 *   A MESSAGE is a `pass` or `owner` gate decision whose send did not
 *   definitely fail (`send_failed_at` null). A released hold sends with
 *   `sender: 'owner'`, so it leaves an `owner` row and needs no rule of its own.
 *
 *   A PAIR is two messages for the same (account, job, entity) where the later
 *   one falls inside the job's least interval (`jobs/minInterval.ts`, the
 *   gate's own number) after the earlier one. `once_per_entity` jobs pair with
 *   ANY earlier message. Jobs with no automatic interval (`owner_only`,
 *   `never_automatic`) are excluded.
 *
 *     later automatic (`pass`)            a DOUBLE CONTACT (target: zero)
 *     later `owner`, earlier automatic    an OWNER REPEAT, shown apart (J-R8
 *                                         allows the owner to press)
 *     later `owner`, earlier `owner`      nothing: the owner may write twice
 *
 *   A `refuse` row with a `duplicate_within:<job>` reason is a double the gate
 *   PREVENTED, counted apart.
 *
 * ⚠️ KEYED ON (user_id, job_id, entity_id), NEVER (job_id, entity_id) ALONE
 * (SA WR-5). The tile reads every account at once, and two businesses can hold
 * the same entity id (an `email:<address>` key for an abandoned checkout is the
 * plain case). Pairing them would report one business's message as another's
 * double.
 *
 * A pair belongs to the bucket (week) of its LATER message.
 *
 * Pure: rows and intervals in, counts out. No entity id leaves this module.
 *
 * @module lib/business-os/learning-loop/doubleContact
 */

import type { MeasuredInterval } from '@/lib/business-os/jobs/minInterval';

const MS_PER_HOUR = 3_600_000;

/** The reason prefix the gate writes when its claim refused a second send. */
export const DUPLICATE_WITHIN_PREFIX = 'duplicate_within:';

/** The fields of a decision row this module reads. */
export interface DecisionFacts {
  id: string;
  user_id: string;
  created_at: string;
  job_id: string;
  entity_id: string;
  decision: string;
  send_failed_at: string | null;
  reasons?: string[] | null;
}

/** One bucket (a week): `[start, end)`, ISO. */
export interface Bucket {
  start: string;
  end: string;
}

export interface DoubleContactCounts {
  doubles: number;
  ownerRepeats: number;
  prevented: number;
}

export interface DoubleContactBucket extends DoubleContactCounts {
  /** The same counts per job id (a static enum id, safe to show). Only jobs with a count appear. */
  byJob: Record<string, DoubleContactCounts>;
}

/** Is this row a client message (measure 5's population)? */
export function isMessage(row: Pick<DecisionFacts, 'decision' | 'send_failed_at'>): boolean {
  return (row.decision === 'pass' || row.decision === 'owner') && !row.send_failed_at;
}

/** The largest `hours` interval among these jobs: how far before a window the lookback read starts. */
export function maxIntervalHours(intervals: Readonly<Record<string, MeasuredInterval>>): number {
  let max = 0;
  for (const interval of Object.values(intervals)) {
    if (interval.kind === 'hours' && interval.hours > max) max = interval.hours;
  }
  return max;
}

/**
 * For each once-per-entity job, the entity ids of the messages at or after
 * `since`: the entities whose earlier history the lookback must read.
 */
export function onceEntitiesFrom(
  rows: readonly DecisionFacts[],
  intervals: Readonly<Record<string, MeasuredInterval>>,
  since: string
): Map<string, string[]> {
  const byJob = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!isMessage(row) || Date.parse(row.created_at) < Date.parse(since)) continue;
    if (intervals[row.job_id]?.kind !== 'once_per_entity') continue;
    const set = byJob.get(row.job_id) ?? new Set<string>();
    set.add(row.entity_id);
    byJob.set(row.job_id, set);
  }
  return new Map([...byJob].map(([job, set]) => [job, [...set]]));
}

function emptyCounts(): DoubleContactCounts {
  return { doubles: 0, ownerRepeats: 0, prevented: 0 };
}

/*
 * Times are compared as instants, never as strings: PostgREST answers
 * `2026-12-08T10:00:00.123456+00:00` while a bucket edge is
 * `2026-12-08T10:00:00.000Z`, and the two do not sort as text.
 */
export function bucketIndexOf(buckets: readonly Bucket[], at: string): number {
  const t = Date.parse(at);
  return buckets.findIndex(bucket => t >= Date.parse(bucket.start) && t < Date.parse(bucket.end));
}

function add(target: DoubleContactBucket, jobId: string, key: keyof DoubleContactCounts): void {
  target[key] += 1;
  const job = target.byJob[jobId] ?? emptyCounts();
  job[key] += 1;
  target.byJob[jobId] = job;
}

/**
 * The counts per bucket. `rows` may hold any decisions (they are filtered
 * here) and may include messages before the first bucket (the lookback):
 * those only serve as the earlier half of a pair. Rows with the same id are
 * read once, so the lookback may overlap the main read.
 */
export function computeDoubleContact(
  rows: readonly DecisionFacts[],
  intervals: Readonly<Record<string, MeasuredInterval>>,
  buckets: readonly Bucket[],
  /**
   * ISO. A pair (or a prevented double) whose LATER row is before this is not
   * counted (counted since, SA CR-B1-2); the earlier half may be older. Absent
   * means no start.
   */
  countFrom?: string | null
): DoubleContactBucket[] {
  const result: DoubleContactBucket[] = buckets.map(() => ({ ...emptyCounts(), byJob: {} }));
  const from = countFrom ? Date.parse(countFrom) : -Infinity;
  const seen = new Set<string>();
  const groups = new Map<string, DecisionFacts[]>();

  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);

    if (row.decision === 'refuse') {
      if ((row.reasons ?? []).some(reason => reason.startsWith(DUPLICATE_WITHIN_PREFIX))) {
        const index = bucketIndexOf(buckets, row.created_at);
        if (index >= 0 && Date.parse(row.created_at) >= from) add(result[index], row.job_id, 'prevented');
      }
      continue;
    }
    if (!isMessage(row)) continue;

    const interval = intervals[row.job_id];
    if (!interval || interval.kind === 'excluded') continue;

    /* WR-5: the account is part of the key. */
    const key = `${row.user_id}\u0000${row.job_id}\u0000${row.entity_id}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1));
    for (let i = 1; i < group.length; i++) {
      const later = group[i];
      const earlier = group[i - 1];
      const interval = intervals[later.job_id];

      const inside =
        interval.kind === 'once_per_entity' ||
        (interval.kind === 'hours' &&
          Date.parse(later.created_at) - Date.parse(earlier.created_at) < interval.hours * MS_PER_HOUR);
      if (!inside) continue;

      const index = bucketIndexOf(buckets, later.created_at);
      if (index < 0 || Date.parse(later.created_at) < from) continue;

      if (later.decision === 'pass') add(result[index], later.job_id, 'doubles');
      else if (earlier.decision === 'pass') add(result[index], later.job_id, 'ownerRepeats');
    }
  }

  return result;
}

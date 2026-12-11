/**
 * A job's least interval between two messages to the same client: ONE number,
 * read by the gate and by the admin measures.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE (learning loop Phase B, SA "Admin pieces": double contact)
 *
 * The pre-send gate claims "one message per job per entity inside the job's
 * interval". Phase B's double-contact measure (B2 measure 5, the Health tile)
 * checks that claim against what was actually sent. If the measure kept its
 * own copy of the intervals, a changed constant would move one and not the
 * other, and the measure would report the gate's own sends as doubles (or miss
 * real ones). So the resolver moved here from `preSendGate.ts`, where it was
 * private, unchanged in behaviour, and both import it.
 *
 * `minIntervalFor` is the gate's Postgres interval text (what the claim RPC
 * takes). `measuredIntervalFor` is the same number as data, for the measure.
 * Both resolve `hours` and `sender_constant` through one private function, so
 * they cannot disagree (pinned by `__tests__/minInterval.test.ts` for every
 * `JOB_KEYS` entry).
 *
 * SERVER ONLY in practice: a `sender_constant` is resolved by a dynamic import
 * of the sender's own module (so the send modules that import the gate never
 * form a load cycle with it). Not exported from `jobs/index.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/minInterval
 */

import { createLogger } from '@/lib/logger';
import { JOB_KEYS, type JobId, type JobInterval } from './jobs';

const logger = createLogger({ module: 'BusinessOS', service: 'JobMinInterval' });

const HOURS_PER_DAY = 24;
const MS_PER_HOUR = 3_600_000;

/** What the double-contact measure needs to know about a job's interval. */
export type MeasuredInterval =
  /** `hours` and `sender_constant` jobs: a later message inside this many hours is a double. */
  | { kind: 'hours'; hours: number }
  /** `booking_reminder`, `client_reply`: any earlier message for the entity makes a double. */
  | { kind: 'once_per_entity' }
  /** `owner_only`, `never_automatic`: no automatic interval, so never measured. */
  | { kind: 'excluded' };

/**
 * The hours of an `hours` or `sender_constant` interval, or null when a
 * `sender_constant` names a constant this resolver does not know. Null is read
 * as "once per entity" by both callers: the strictest reading, so a missed
 * name sends less, never more (and the measure counts more, never less).
 */
async function hoursOf(
  jobId: JobId,
  interval: Extract<JobInterval, { kind: 'hours' } | { kind: 'sender_constant' }>
): Promise<number | null> {
  if (interval.kind === 'hours') return interval.hours;

  if (interval.constant === 'QUOTE_REMINDER_COOLDOWN_DAYS') {
    const { QUOTE_REMINDER_COOLDOWN_DAYS } = await import('@/lib/services/ProposalSendService');
    return QUOTE_REMINDER_COOLDOWN_DAYS * HOURS_PER_DAY;
  }
  if (interval.constant === 'CHASE_AFTER_MS') {
    const { CHASE_AFTER_MS } = await import('@/lib/services/LeadResponseDispatchService');
    return Math.round(CHASE_AFTER_MS / MS_PER_HOUR);
  }
  if (interval.constant === 'ONE_PER_ADDRESS_DAYS') {
    const { ONE_PER_ADDRESS_DAYS } = await import('@/lib/scheduling/abandonedRecovery');
    return ONE_PER_ADDRESS_DAYS * HOURS_PER_DAY;
  }
  /* A constant this resolver cannot resolve is a wiring fault. */
  logger.error({ jobId, constant: interval.constant }, 'Unknown interval constant; claiming once per entity');
  return null;
}

/**
 * The job's least interval as Postgres interval text, or null for "once per
 * entity". Moved from `preSendGate.ts` unchanged (the gate imports it).
 */
export async function minIntervalFor(jobId: JobId): Promise<string | null> {
  const interval = JOB_KEYS[jobId].minInterval;
  switch (interval.kind) {
    case 'hours':
    case 'sender_constant': {
      const hours = await hoursOf(jobId, interval);
      return hours === null ? null : `${hours} hours`;
    }
    case 'once_per_entity':
      return null;
    case 'owner_only':
      /* Records the decision, conflicts with nothing. */
      return '0 seconds';
    case 'never_automatic':
      /* Only owner rows are ever written for it, and owner rows never conflict. */
      return null;
  }
}

/** The same interval, as the double-contact measure reads it. */
export async function measuredIntervalFor(jobId: JobId): Promise<MeasuredInterval> {
  const interval = JOB_KEYS[jobId].minInterval;
  switch (interval.kind) {
    case 'hours':
    case 'sender_constant': {
      const hours = await hoursOf(jobId, interval);
      return hours === null ? { kind: 'once_per_entity' } : { kind: 'hours', hours };
    }
    case 'once_per_entity':
      return { kind: 'once_per_entity' };
    case 'owner_only':
    case 'never_automatic':
      return { kind: 'excluded' };
  }
}

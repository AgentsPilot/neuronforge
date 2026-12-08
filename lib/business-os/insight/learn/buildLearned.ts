/**
 * Assemble what the platform knows about how this business runs.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIVE INDEPENDENT READS, FIVE INDEPENDENT FAILURES
 *
 * Same shape as `buildBusinessState` and for the same reason: one unreadable
 * part must cost that part and nothing else. A business whose service
 * catalogue fails to load can still be told where her collection times stand.
 *
 * Nothing here substitutes an empty array for an unreadable one. Each part
 * returns its own `read`, and `null` means "could not read" while `[]` means
 * "read it, there is nothing" — the distinction `FaceState` has four values for.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT COSTS
 *
 * Seven reads plus one per metric with history (about 14 on the busiest live
 * account), plus two since slice 1 of the learning loop: outcome verdicts and
 * her stated priorities. The second, with the history and the profile, used to
 * be read again by `InsightPrioritizer` per business, so the detect run as a
 * whole reads less than before. `insight-detect` runs once daily at 03:30 with a 240s budget, which
 * is the only cadence this is affordable at — the same judgement recorded on
 * `buildBusinessState`, which this is built beside and inside.
 *
 * @module lib/business-os/insight/learn/buildLearned
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { BusinessProfile } from '@/lib/repositories/BusinessProfileRepository';
import { UserPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { learnNormals } from './normals';
import { learnServiceEconomics } from './serviceEconomics';
import { learnCycleTimes } from './cycleTimes';
import { learnAttention } from './attention';
import type { LearnedFace, OnboardingPart, PartRead } from './types';

const logger = createLogger({ module: 'InsightLearn' });

/** A part that threw, rather than returning its own refusal. */
function partFailed<T extends PartRead>(reason: string, empty: Omit<T, 'read'>): T {
  return { read: { state: 'unreadable', onUnknown: 'refuse', reason }, ...empty } as T;
}

/**
 * What onboarding recorded about what she wants, read straight off the profile.
 *
 * ⚠️ A MISSING PROFILE IS `not_built`, NOT `unreadable`. "Nothing was ever
 * recorded" and "the read failed" are different facts about a business, and
 * only the first is something a readiness gate could act on. The same
 * distinction `user_preferences.timezone` carries between NULL and `'UTC'`.
 *
 * An empty array passes through as an empty array: the extraction ran and found
 * none. `null` is reserved for never recorded.
 *
 * `clients_per_week` is not read. See `OnboardingPart`: every live value is the
 * default or an adjective guess, and the column holds no provenance.
 *
 * `stated` is what she chose when actually asked (`help_priorities`), read by
 * `readStatedPriorities` and passed in. It is carried even when there is no
 * profile row: her answer lives in `user_preferences`, not in the profile, and
 * a missing profile must not erase it.
 */
export function onboardingFrom(
  profile: BusinessProfile | null,
  stated: string[] | null = null
): OnboardingPart {
  if (!profile) {
    return {
      read: { state: 'not_built', onUnknown: 'assume_absent', reason: 'no business profile' },
      painPoints: null,
      goals: null,
      revenueTier: null,
      stated,
    };
  }

  const row = profile as unknown as {
    pain_points?: string[] | null;
    goals?: string[] | null;
    revenue_tier?: string | null;
  };

  return {
    /*
     * Fails to ASSUME ABSENT. These only ever ORDER the deck; they change no
     * figure. A wrong order costs less than withholding every card because the
     * profile could not be read — and on live data this is nearly empty
     * anyway: one of nine accounts has pain points, `revenue_tier` is null for
     * every one, and the reporting account has neither. Absent is the normal
     * case here, not the edge case.
     */
    read: { state: 'ok', onUnknown: 'assume_absent' },
    painPoints: Array.isArray(row.pain_points) ? row.pain_points : null,
    goals: Array.isArray(row.goals) ? row.goals : null,
    revenueTier: typeof row.revenue_tier === 'string' && row.revenue_tier ? row.revenue_tier : null,
    stated,
  };
}

/**
 * What she chose when asked, or null if she never was (or it could not be read).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOVED HERE FROM THE PRIORITIZER (learning loop Phase A, slice 1, A0-R2).
 *
 * `InsightPrioritizer.loadStatedPriorities` read this beside its own copy of
 * the onboarding concerns. The prioritizer now reads concerns only from
 * `learned.onboarding`, so the one answer she actually gave travels on that
 * part, or the stated-priority lift (`STATED_LIFT`) would silently stop.
 *
 * Through the repository (rule 1), which derives "asked" from the timestamp:
 * priorities with no `help_priorities_confirmed_at` were not written by the
 * question and are not hers. `null` on a failed read, never `[]`: `[]` means
 * "asked and chose none", and an unreadable answer must not be mistaken for
 * one. Either way the lift only ever lifts, so a failure costs an ordering
 * nicety and buries nothing. The repository logs the failure itself.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function readStatedPriorities(
  supabase: SupabaseClient,
  userId: string
): Promise<string[] | null> {
  const result = await new UserPreferencesRepository(supabase).findHelpPriorities(userId);
  if (result.error || !result.data) return null;
  return result.data.asked ? result.data.priorities : null;
}

export async function buildLearned(
  supabase: SupabaseClient,
  userId: string,
  profile: BusinessProfile | null,
  now: Date = new Date()
): Promise<LearnedFace> {
  const [normals, services, cycle, attention, stated] = await Promise.all([
    learnNormals(supabase, userId).catch(err => {
      logger.warn({ err, userId, part: 'normals' }, 'Learn part threw');
      return partFailed<LearnedFace['normals']>('threw', {
        byMetric: null,
        considered: null,
        flat: null,
      });
    }),
    learnServiceEconomics(supabase, userId).catch(err => {
      logger.warn({ err, userId, part: 'services' }, 'Learn part threw');
      return partFailed<LearnedFace['services']>('threw', { services: null, incomplete: null });
    }),
    learnCycleTimes(supabase, userId, now).catch(err => {
      logger.warn({ err, userId, part: 'cycle' }, 'Learn part threw');
      return partFailed<LearnedFace['cycle']>('threw', { hops: null });
    }),
    learnAttention(supabase, userId, now).catch(err => {
      /*
       * `error`, not `warn` (learning loop slice 1): this part is the ranking's
       * only source of her history, and losing it changes every score.
       */
      logger.error({ err, userId, part: 'attention' }, 'Learn part threw');
      return partFailed<LearnedFace['attention']>('threw', {
        byDetector: null,
        everShown: null,
        outcomes: null,
      });
    }),
    readStatedPriorities(supabase, userId).catch(err => {
      logger.warn({ err, userId, part: 'onboarding.stated' }, 'Learn part threw');
      return null;
    }),
  ]);

  const onboarding = onboardingFrom(profile, stated);

  const parts = [normals, services, cycle, attention, onboarding];
  const unread = parts.filter(part => part.read.state !== 'ok').length;

  /*
   * The face-level read is a SUMMARY and never a substitute for the parts'.
   * A caller drawing a conclusion from her cycle must consult `cycle.read`,
   * because `partial` here does not say which part was the partial one. INV-9.
   */
  return {
    read:
      unread === 0
        ? { state: 'ok', onUnknown: 'refuse' }
        : {
            state: unread === parts.length ? 'unreadable' : 'partial',
            onUnknown: 'refuse',
            reason: `${unread} of ${parts.length} parts not ok`,
          },
    normals,
    services,
    cycle,
    attention,
    onboarding,
  };
}

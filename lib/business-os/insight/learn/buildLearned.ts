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
 * account). `insight-detect` runs once daily at 03:30 with a 240s budget, which
 * is the only cadence this is affordable at — the same judgement recorded on
 * `buildBusinessState`, which this is built beside and inside.
 *
 * @module lib/business-os/insight/learn/buildLearned
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { BusinessProfile } from '@/lib/repositories/BusinessProfileRepository';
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
 */
export function onboardingFrom(profile: BusinessProfile | null): OnboardingPart {
  if (!profile) {
    return {
      read: { state: 'not_built', onUnknown: 'assume_absent', reason: 'no business profile' },
      painPoints: null,
      goals: null,
      revenueTier: null,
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
  };
}

export async function buildLearned(
  supabase: SupabaseClient,
  userId: string,
  profile: BusinessProfile | null,
  now: Date = new Date()
): Promise<LearnedFace> {
  const [normals, services, cycle, attention] = await Promise.all([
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
    learnAttention(supabase, userId).catch(err => {
      logger.warn({ err, userId, part: 'attention' }, 'Learn part threw');
      return partFailed<LearnedFace['attention']>('threw', { byDetector: null, everShown: null });
    }),
  ]);

  const onboarding = onboardingFrom(profile);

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

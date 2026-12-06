/**
 * Lifting the findings that touch what onboarding recorded she wants.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A MATCH LIFTS; A NON-MATCH DOES NOTHING
 *
 * That asymmetry is the whole design, and it comes from the data. Eight of nine
 * live accounts have NO recorded pain points and `revenue_tier` is null on all
 * nine, so absence is the ordinary case. A penalty for "she did not mention
 * this" would therefore demote almost every finding on almost every account —
 * a no-op with extra steps — and on the one account that does carry pain points
 * it would bury every real finding outside those three subjects.
 *
 * So the multiplier is 1 by default and above 1 for a match. Nothing here can
 * push a finding DOWN, and nothing here can hide one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ⚠️ WHAT THESE VALUES ACTUALLY ARE
 *
 * Not her words. No question on this platform feeds `pain_points` or `goals`:
 * they are a model's inference from a sentence she typed, produced under an
 * instruction to "Be GENEROUS in inference" that has since been narrowed. See
 * `learn/types.ts` on `OnboardingPart`. They are good enough to ORDER a deck
 * and must never be quoted back to her.
 *
 * Because they come from a model and not an enum, UNKNOWN VALUES ARE EXPECTED
 * and are ignored rather than defaulted. A generous extraction can return any
 * string, and a wrong match is worse than no match.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * KEYED ON CATEGORY, NOT ON DETECTOR ID
 *
 * 50 detectors across 7 categories, and new detectors arrive. A per-detector
 * map would be 50 entries that go stale silently, which is the shape
 * CLAUDE.md's no-hardcoding rule exists to prevent. The category is already
 * declared on every detector definition.
 *
 * @module lib/business-os/insight/prioritizer/whatSheCaresAbout
 */

/** The categories a detector definition can declare. */
export type DetectorCategory =
  | 'cash_flow'
  | 'conversion'
  | 'retention'
  | 'acquisition'
  | 'operations'
  | 'sales'
  | 'pricing';

/**
 * What each recorded concern is about, in detector categories.
 *
 * The keys are the values seen on live accounts plus the obvious neighbours.
 * Anything else falls through and is ignored — see the header on why that is
 * the required behaviour rather than a gap.
 */
export const CATEGORIES_FOR_CONCERN: Readonly<Record<string, readonly DetectorCategory[]>> = {
  /* Pain points, as recorded live. */
  no_shows: ['retention', 'operations'],
  payment_collection: ['cash_flow'],
  late_payments: ['cash_flow'],
  manual_reminders: ['operations'],
  admin_time: ['operations'],
  finding_clients: ['acquisition', 'conversion'],
  client_retention: ['retention'],
  pricing: ['pricing'],

  /* Goals, as recorded live. */
  save_time: ['operations'],
  grow_clients: ['acquisition', 'conversion'],
  automation: ['operations'],
  get_paid_faster: ['cash_flow'],
  keep_clients: ['retention'],
  raise_prices: ['pricing'],
};

/**
 * How much a matching finding is lifted.
 *
 * 1.15 is deliberately smaller than the gap between two severity bands:
 * `SEVERITY_WEIGHTS_MAP` steps 0.25 at a time against a 30-point weight, so
 * one band is worth 7.5 points of a 100-point score. A lift large enough to
 * put a `low` finding above a `critical` one would mean a subject she once
 * mentioned outranked money going missing, and improvement has no fixed sign
 * on this platform — the ranking must not learn to bury the severe.
 */
export const CONCERN_LIFT = 1.15;

/** Both lists matching lifts a little more, and not twice as much. */
export const CONCERN_LIFT_BOTH = 1.25;

/** What onboarding recorded, as much of it as this reads. */
export interface RecordedConcerns {
  painPoints: string[] | null;
  goals: string[] | null;
}

/**
 * The categories a set of recorded concerns points at.
 *
 * Exported so a test can assert the mapping without going through a score.
 */
export function categoriesFor(concerns: readonly string[] | null): Set<DetectorCategory> {
  const categories = new Set<DetectorCategory>();
  for (const concern of concerns ?? []) {
    if (typeof concern !== 'string') continue;
    for (const category of CATEGORIES_FOR_CONCERN[concern.trim().toLowerCase()] ?? []) {
      categories.add(category);
    }
  }
  return categories;
}

/**
 * What to multiply this finding's score by, given what she is recorded as
 * caring about.
 *
 * 1 whenever nothing was recorded, nothing matched, or the category is
 * unreadable — which is the common path and must cost nothing.
 */
export function concernMultiplier(
  category: string | null | undefined,
  concerns: RecordedConcerns
): number {
  if (!category) return 1;

  const painCategories = categoriesFor(concerns.painPoints);
  const goalCategories = categoriesFor(concerns.goals);

  const matchesPain = painCategories.has(category as DetectorCategory);
  const matchesGoal = goalCategories.has(category as DetectorCategory);

  if (matchesPain && matchesGoal) return CONCERN_LIFT_BOTH;
  if (matchesPain || matchesGoal) return CONCERN_LIFT;
  return 1;
}

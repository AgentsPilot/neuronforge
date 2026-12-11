/**
 * What the platform has worked out about how THIS business runs.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE THING THAT DID NOT EXIST
 *
 * The module runs 50 fixed checks and reports which tripped. It has never held
 * an understanding of a particular business: not what a normal week looks like,
 * not what she sells or what an hour of it earns, not how long her own cycle
 * takes, not which findings she acts on and which she scrolls past, not what
 * she said she wanted when she signed up. A card could therefore state a fact
 * and never say whether it was unusual for her.
 *
 * Everything here is COMPUTED FROM HER OWN ROWS. There is no industry norm on
 * this platform and none is invented: `businessHealth.ts` refuses a 0-100 grade
 * because "'your retention scores 62/100' is an opinion wearing a number's
 * clothes", and cohort comparison was rejected as a product in 2026-10. Her own
 * past is the only yardstick, which is also the only one we can defend.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIVE PARTS, FIVE SILENCES
 *
 * Each part carries its own read, not just the face, because a conclusion
 * depends on ONE of them and INV-9 says anything a conclusion depends on must
 * declare what its silence means. A face-level read alone would say "partial"
 * and leave a caller unable to tell whether it was her normals or her services
 * that failed.
 *
 * ⚠️ `metric_baselines` IS NOT THE HOME FOR ANY OF THIS, despite its name. Its
 * columns are `total_executions`, `success_rate`, `total_time_saved_seconds`,
 * `avg_execution_duration_ms`: it records AGENT RUN statistics and belongs to
 * the AgentPilot agent system. Its emptiness is not a missing baseline store —
 * it is a different system's table with a confusingly similar name, the same
 * trap as the two things on this platform called "insights". Her normals come
 * from `derived_metrics`, which has real history.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TYPES ONLY, NO RUNTIME IMPORTS
 *
 * Same discipline as `BusinessState`: importable from a client component, a
 * pure test and the repository without dragging a Supabase client into the
 * browser bundle.
 *
 * @module lib/business-os/insight/learn/types
 */

import type { FaceRead } from '../state/BusinessState';

/** Every part declares how well it was read, exactly as a face does. */
export interface PartRead {
  read: FaceRead;
}

// ── her normal, per metric ──────────────────────────────────────────────────

/**
 * What this metric usually reads for her, and how sure we are.
 *
 * Present only for a metric with enough of her own history behind it.
 * `BaselineCalculator`'s minimums (7 daily, 4 weekly, 3 monthly samples) decide
 * that, and a metric short of them is ABSENT rather than present with a small
 * sample — a mean of two readings is not a normal, and a card that compared
 * against one would be inventing the very benchmark this module refuses.
 *
 * ⚠️ A LONG SERIES OF ZEROS IS NOT A NORMAL, and the sample count alone does
 * not catch it. On one live account 11 of 13 series that pass the sample
 * minimum are zeros end to end, and on the reporting account `page_views` has
 * ONE non-zero reading in 119 days: mean 0.008, deviation 0.09. "Today is
 * unusual for you" against a mean of 0.008 is arithmetic, not a comparison —
 * the same class as the 275% refund rate and the `₪0` impact line this module
 * has already corrected twice. So `nonZeroReadings` is carried and gated on.
 *
 * A RATE that sits at zero most days is different and is kept: 8 non-zero
 * readings of `cancellation_rate` in 59 days means she does cancel sometimes,
 * and that IS her normal.
 */
export interface MetricNormal {
  metricKey: string;
  periodType: 'daily' | 'weekly' | 'monthly';
  /** Her own mean over the lookback. */
  mean: number;
  /** How much it moves. A high deviation means "usual" is a wide range for her. */
  stdDev: number;
  /** How many of her own readings that is. Never hidden: it is the claim's weight. */
  sampleSize: number;
  /**
   * How many of those readings were not zero.
   *
   * The difference between "this is what usually happens to you" and "this has
   * essentially never happened". Carried rather than only gated on, so a
   * caller can say how thin the evidence is instead of implying it is solid.
   */
  nonZeroReadings: number;
  /** The most recent reading, so a caller can say where she is against her own mean. */
  latest: number | null;
}

export interface NormalsPart extends PartRead {
  /** One entry per metric with a usable normal. Empty is a real answer: new account. */
  byMetric: MetricNormal[] | null;
  /** How many metrics were looked at, so "10 of 24" can be said rather than "10". */
  considered: number | null;
  /**
   * How many were dropped for never having moved.
   *
   * Reported rather than silently subtracted. "Fourteen of the things we watch
   * have never happened on your account" is a true and useful statement about a
   * business, and it is a different fact from a read that failed.
   */
  flat: number | null;
}

// ── what she sells ──────────────────────────────────────────────────────────

/**
 * One service, as her own bookings describe it.
 *
 * `earningsPerHour` is present ONLY where both a price and a duration exist.
 * On the reporting account her most-booked service (24 bookings) carries no
 * price at all and three others carry no duration, so a figure computed with a
 * default for either would be fiction attached to her best-selling work.
 */
export interface ServiceEconomics {
  serviceId: string;
  name: string;
  /** Her list price, as stored. Null where she never set one. */
  price: number | null;
  /**
   * The currency of `price`. `scheduling_services.currency` is the authority
   * for what a client is charged (CLAUDE.md § Currency & Timezone), so it is
   * carried here and never replaced by the business default.
   */
  currency: string | null;
  durationMinutes: number | null;
  bookings: number;
  completed: number;
  /** Null rather than 0 when she has no bookings of it: there is no rate yet. */
  completionRate: number | null;
  /** Price per hour, in `currency`. Null unless price AND duration are both set. */
  earningsPerHour: number | null;
}

export interface ServicesPart extends PartRead {
  services: ServiceEconomics[] | null;
  /** Services with a price but no duration, or the reverse. Named, not hidden. */
  incomplete: number | null;
}

// ── how long her own cycle takes ────────────────────────────────────────────

/** The four hops a piece of work makes through her business. */
export type CycleHop =
  | 'enquiry_to_quote'
  | 'quote_to_decision'
  | 'enquiry_to_booking'
  | 'invoice_to_payment';

/**
 * One hop, measured on her own rows.
 *
 * The MEDIAN, not the mean: one enquiry that sat for a year would move a mean
 * and tell her nothing about a typical week. Zero is a legitimate median — on
 * the reporting account quotes are decided and invoices settled the same day —
 * and is reported as measured rather than treated as missing.
 */
export interface CycleTime {
  hop: CycleHop;
  medianDays: number;
  /** How many of her own journeys that is. Below `MIN_CYCLE_SAMPLES` is absent. */
  sampleSize: number;
}

export interface CyclePart extends PartRead {
  hops: CycleTime[] | null;
}

// ── what she acts on, and what she scrolls past ─────────────────────────────

/**
 * What she did with this detector's cards, across her whole history.
 *
 * The ignore signal is the useful one and it is the one nothing recorded:
 * `was_helpful` is null on all 109 live rows, so the thumbs were never pressed.
 * What she DID is on the rows regardless — 53 viewed across 24 detectors
 * against 5 acted across 3, on the reporting account.
 */
export interface DetectorAttention {
  detectorId: string;
  viewed: number;
  acted: number;
  /**
   * Dismissals, INCLUDING snoozes.
   *
   * One snooze rule, held in `learnAttention` (A0-R4, A1-R1): a snooze is a
   * `dismissed` reaction with the sub-reason `snoozed`. It is counted here and
   * ALSO in `snoozed` below, which is a subset of this figure, never added to it.
   */
  dismissed: number;
  /** The part of `dismissed` that was a snooze. A subset, not an extra count. */
  snoozed: number;
  /** She turned it over to an agent, which is the strongest kind of acting. */
  automated: number;
  /**
   * Seen and never acted on, dismissed or automated.
   *
   * Not called "ignored": a card she read and left is not necessarily one she
   * disagreed with, and the difference matters before anything ranks on it.
   */
  seenAndLeft: number;
  /**
   * Reactions recorded in the D-1 vocabulary on ADVISOR rows (Learning Loop
   * Phase A slice 6, A1-R1): the new `reaction` column, beside the legacy
   * `action` counted above. Absent when there are none. The prioritizer lets
   * them move the preference term only once there are at least three for the
   * detector (R-6, slice 1 D-3 as ruled), and never counts a row twice: a
   * row is counted here OR above, by which column it carries.
   */
  fromReactions?: ReactionCounts;
}

/** Counts per reaction in the D-1 vocabulary (A1-R1). */
export interface ReactionCounts {
  approved: number;
  edited: number;
  dismissed: number;
  ignored: number;
  expired: number;
}

/** One reaction, as `learnAttention` reads it, newest first in every list. */
export interface ReactionEvent {
  reaction: 'approved' | 'edited' | 'dismissed' | 'ignored' | 'expired';
  subReason: string | null;
  at: string;
}

/**
 * What she did with one recommendation TYPE, inside the window (A1-R4).
 *
 * The type is stable (A1-R2): the detector id for an advisor card, the J job
 * id plus action for a Needs-you item, the job id plus sender for a held send.
 * Legacy advisor rows are read through the A1-R1 mapping (OQ-4, no backfill):
 * `acted` and `automated` are `approved`, `dismissed` is `dismissed`, `snoozed`
 * is `dismissed` with the sub-reason `snoozed`, `viewed` is exposure only.
 *
 * Captured for every surface; RANKED only for advisor cards (R-6 scope).
 * Needs-you stats are exposed for Phase B and never reorder or hide a row.
 */
export interface RecommendationTypeStats {
  recommendationType: string;
  surface: 'advisor' | 'needs_you' | 'other';
  counts: ReactionCounts;
  /** Times shown (`viewed` rows). The denominator of every rate (W-Q10). */
  exposures: number;
  /** The most recent reactions, newest first, at most `RECENT_REACTIONS`. */
  recent: ReactionEvent[];
  /** The current run of consecutive `dismissed`, `expired` or `ignored`, from the newest. */
  negativeRun: number;
  /** The current run of consecutive clean `approved` (not edited), from the newest. */
  cleanApprovedRun: number;
}

/**
 * How her FOLLOWED advice on one detector's cards turned out, inside the window.
 *
 * One verdict per action (the newest horizon measured), and only for cards she
 * acted on or automated: see `MeasurementRepository.verdictCountsSince`.
 * `unmeasurable` is carried so "we looked and could not tell" stays visible,
 * and it moves no ranking (A0-R15).
 */
export interface DetectorOutcomes {
  detectorId: string;
  improved: number;
  worsened: number;
  unchanged: number;
  unmeasurable: number;
}

export interface AttentionPart extends PartRead {
  byDetector: DetectorAttention[] | null;
  /**
   * How many history rows fell inside the window, as the denominator for all of
   * it. Since slice 1 of the learning loop this is the 90-day window, not her
   * whole history (A0-R5).
   */
  everShown: number | null;
  /**
   * Outcome verdicts per detector, inside the same window (A0-R14).
   *
   * OPTIONAL and separately nullable, because it is a second read: `null` means
   * the measurements could not be read, which the ranking treats as no outcome
   * term (neutral), and it does not make the history itself unreadable.
   * `undefined` means this part was built without it (a failed part, a fixture).
   */
  outcomes?: DetectorOutcomes[] | null;
  /**
   * Per recommendation type, every surface (A1-R4, slice 6). Optional like
   * `outcomes`: `undefined` on a part built without it, `null` when the
   * history was unreadable.
   */
  byType?: RecommendationTypeStats[] | null;
  /**
   * Which advisor types are quiet, and the runs counted after each type's
   * `run_from` (Phase B, SB-3). PRESENT ONLY when the caller passed the quiet
   * reader (SA WR-3): `buildLearned` never does, so the detect cron, chat and
   * every other `buildBusinessState` caller carry no `quiet` and never read
   * the table. Only the advisor GET and the press read it, through `learnQuiet`.
   */
  quiet?: QuietPart;
}

// ── which advisor types are quiet (learning loop Phase B, B-4) ──────────────

/** The three quiet states (the fourth stored state, `shown`, is not quiet). */
export type QuietStateValue = 'quiet_not_now' | 'quiet_not_relevant' | 'quiet_unanswered';

/** One advisor type that is quiet at `now`. */
export interface QuietType {
  recommendationType: string;
  state: QuietStateValue;
  /** ISO; null with `quiet_not_relevant` means until the owner brings it back. */
  hiddenUntil: string | null;
  /** The card that triggered the spell, for the owner-view fallback title. */
  insightId: string | null;
}

/**
 * The `quiet` part (SB-3). Its read is its own (SA condition 3): an
 * unreadable quiet state never touches `byDetector`, `byType` or the ranking,
 * and an unreadable history never hides `active`.
 */
export interface QuietPart extends PartRead {
  /** Effective quiet types at `now`. Null when the quiet state was unreadable. */
  active: QuietType[] | null;
  /**
   * Per ADVISOR type, the negative run counted only over reactions after that
   * type's `run_from` (the whole 90-day window when it has no row, OB-9).
   * Null when the history or the quiet state was unreadable, or when the caller
   * asked for no runs.
   */
  runByType: Record<string, number> | null;
  /**
   * WR-2: per ADVISOR type with a run of at least one, the `created_at`
   * (database time, as read) of the newest reaction counted in `runByType`.
   * The press passes it to `startSpell` as `run_from`. Null exactly when
   * `runByType` is null.
   */
  runEndsAt: Record<string, string> | null;
}

// ── what onboarding recorded about what she wants ───────────────────────────

/**
 * What the ONBOARDING EXTRACTION recorded, which is not the same as what she
 * said.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ⚠️ NOT CALLED `stated`, AND THAT IS THE POINT
 *
 * No question on this platform feeds these fields. The audit recorded in
 * `OnboardingConversationManager` says so outright: of the eleven facts one
 * extraction produced, "FOUR had no question feeding them and no consumer
 * deciding anything. `pain_points`, `goals` and `tools` came back `[]` on every
 * real account measured." They are a model's inference from a sentence she
 * typed about her business, under an instruction to "Be GENEROUS in inference"
 * — and that extraction has since been narrowed.
 *
 * So `painPoints` and `goals` are a RECORD, usable for ordering a deck and not
 * to be quoted back to her as her own words.
 *
 * ⚠️ `clients_per_week` IS DELIBERATELY ABSENT. The same audit: it "was guessed
 * from an adjective ('busy' = 15) or defaulted to 5". Live, every non-null
 * value on the platform is one of those two — two accounts read 5 and one reads
 * 15 — and the column records no provenance, so nothing can tell a real answer
 * from the default. It is shown to her in settings as a plain fact and is NOT
 * editable there (`BusinessProfileSection` renders it in a `<p>`), so she
 * cannot correct it either. A field nothing may honestly use does not belong on
 * this type, because its presence invites the next person to use it.
 *
 * ⚠️ NULL MEANS NOT RECORDED, which is not an empty answer. The same
 * distinction `user_preferences.timezone` carries: NULL means "not asked",
 * `'UTC'` means "chose UTC". An empty `pain_points` array means the extraction
 * ran and found none; `null` means it never ran.
 *
 * On live data this is nearly empty: one of nine accounts has pain points,
 * `revenue_tier` is null for every one, and the reporting account has neither.
 * So anything that ORDERS by these must behave sensibly when they are absent,
 * which is the normal case and not the edge case.
 */
export interface OnboardingPart extends PartRead {
  painPoints: string[] | null;
  goals: string[] | null;
  revenueTier: string | null;
  /**
   * What she chose when actually ASKED (`user_preferences.help_priorities`,
   * stamped by `help_priorities_confirmed_at`), unlike the two fields above.
   *
   * Carried here since slice 1 of the learning loop (A0-R2), because the
   * prioritizer now reads concerns ONLY from this part; before that it read
   * them itself. `null` means never asked (or unreadable, which ranks the same
   * way: the lift only ever lifts), `[]` means asked and she chose none.
   * Optional so a part built before this field existed stays valid.
   */
  stated?: string[] | null;
}

// ── the face ────────────────────────────────────────────────────────────────

export interface LearnedFace extends PartRead {
  normals: NormalsPart;
  services: ServicesPart;
  cycle: CyclePart;
  attention: AttentionPart;
  onboarding: OnboardingPart;
}

/** Every part, for guards that must cover all of them. */
export const LEARNED_PARTS = [
  'normals',
  'services',
  'cycle',
  'attention',
  'onboarding',
] as const;

export type LearnedPartKey = (typeof LEARNED_PARTS)[number];

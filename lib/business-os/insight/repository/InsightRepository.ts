/**
 * Insight Repository
 *
 * Data access layer for insights and insight history.
 * Follows the repository pattern established in lib/repositories/.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 * @see docs/REPOSITORY_STRATEGY.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { OPEN_STATUSES, SAME_FINDING_STATUSES, isOpenStatus } from '@/lib/business-os/insight/openStatuses';
import { resolveUserLanguage } from '@/lib/business-os/userLanguage';
import { createLogger } from '@/lib/logger';
import { cancellationCost, type CancellationCost } from '@/lib/business-os/reports/cancellationCost';
import type { DetectionResult, InsightSeverity } from '../detectors/types';
import type { SegmentRate } from '../patterns/segmentRate';
import type { PrioritizedInsight } from '../prioritizer/InsightPrioritizer';
import type { BusinessEventCategory } from '../events/types';
import type { CorrelatedInsight, CorrelationSummary } from '../correlation/types';
import { ProviderFactory, PROVIDERS } from '@/lib/ai/providerFactory';
import { buildBosCallContext } from '@/lib/business-os/llm/callCatalog';
import { withModelFallback } from '@/lib/business-os/llm/modelFallback';
// One card per problem where two detectors found the same one. Pure, declared
// precedence, tested without fixtures.
import { dedupeOverlapping } from '../dedupe/overlappingInsights';
import { resolveBosLlmSettings } from '@/lib/business-os/llm/modelSettings';
import { getVerticalConfig, buildTerminologyInstruction, getVerticalDescriptor } from '../vertical-config';
import { OPERATIONAL_AUTOMATIONS } from '@/lib/business-os/gaps/automations';
import { resolveBusinessHealth } from '../health/resolveBusinessHealth';
import { GAP_AT_ACTION_KEY, measureGapAtAction } from '../outcome/gapAtAction';
import { healthScore, MEASURE_IN_PLAIN_WORDS } from '../health/businessHealth';
// What a count counts, in words, and the check that keeps it there.
import { countNoun, describeCount } from '../health/countNouns';
import {
  verifyPriorities,
  fallbackPriorities,
  type PriorityFact,
} from '../health/verifyPriorities';
import { getCurrencySymbol } from '@/lib/utils/currencyHelpers';
import type { BusinessHealth } from '../health/businessHealth';
import { automationApplies } from '@/lib/business-os/gaps/automationApplies';
/* Pure constants, both of them: the tag every installed automation agent
   carries, and the one every mailbox channel carries. Neither file imports a
   client, so neither drags anything into this one. */
import { AUTOMATION_AGENT_TAG } from '@/lib/business-os/automations/types';
import { INBOX_CHANNEL_TAG } from '@/lib/business-os/leads/inboxProviders';

import { verifyCardText } from '@/lib/business-os/insight/verify/verifyCardText';
import { correlatedDetectorId } from '../correlation/correlatedDetectorId';
// The one writer and selector of `owner_insight_history` (learning loop slice 1).
import { OwnerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';

/**
 * How long one viewing counts as the same viewing, for `surface_count`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `surface_count` COUNTED PAGE LOADS, NOT PEOPLE.
 *
 * Both counters incremented on every dashboard READ, so a card reached 400 to
 * 600 within days on the live account — a figure that measures refreshes, tab
 * switches and React re-renders, not how often an owner was shown something.
 * Two metrics were built on it and neither could mean anything: "cards shown
 * per week", and `time_to_action_seconds`, which is derived from
 * `last_surfaced_at` and therefore measured time since the last page load
 * rather than time since the owner first saw the card.
 *
 * Thirty minutes is not an attempt to detect a session; it is the smallest
 * window that makes repeated loads of one dashboard count once, which is all
 * the metric needs in order to stop lying. `last_surfaced_at` is still stamped
 * every time, because "when did they last see it" is a real question and it no
 * longer gates anything: both cooldown paths read `detected_at` now.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const SURFACE_DEBOUNCE_MS = 30 * 60 * 1000;

/**
 * Only real entity ids reach `affected_entity_ids`, which is `uuid[]`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE BAD VALUE LOSES THE WHOLE ROW, SILENTLY.
 *
 * The column is `uuid[]` in the live database. PostgREST rejects an entire
 * insert containing one non-UUID member with 22P02, and the error is
 * destructured away here — so a detector could report success while saving
 * nothing at all.
 *
 * Two did. `ops_peak_unutilized` passed `day-hour` strings such as `3-14`, and
 * `conv_source_underperform` passed lead-source names. Verified 2026-12-03:
 * both had written ZERO rows since the catalogue began on 2026-09-14. Built,
 * registered, and dead, with nothing anywhere saying so.
 *
 * Dropping the offenders and writing the row turns a total silent loss into a
 * partial success with a warning that names the detector. The guard lives here
 * rather than in `BaseDetector` because the constraint belongs to the column,
 * and because detector tests legitimately use short fixture ids like `c1`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function usableEntityIds(
  ids: string[] | null | undefined,
  context: { detectorId?: string; entityType?: string }
): string[] | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return undefined;

  const isUsable = (id: unknown) => typeof id === 'string' && UUID_PATTERN.test(id.trim());
  const usable = ids.filter(isUsable);
  if (usable.length === ids.length) return ids;

  logger.warn(
    {
      ...context,
      supplied: ids.length,
      usable: usable.length,
      examples: ids.filter(id => !isUsable(id)).slice(0, 3),
    },
    'Affected entity ids are not UUIDs and would lose the whole insert; dropping them so the insight is still written'
  );

  return usable.length > 0 ? usable : undefined;
}

/** Has long enough passed that this is a new showing rather than the same one? */
function isNewShowing(lastSurfacedAt: string | null | undefined, now: number): boolean {
  if (!lastSurfacedAt) return true;
  const previous = new Date(lastSurfacedAt).getTime();
  /* An unreadable stamp counts as a new showing: under-counting a real
     impression is the lesser error, and it is self-correcting. */
  if (Number.isNaN(previous)) return true;
  return now - previous >= SURFACE_DEBOUNCE_MS;
}
const logger = createLogger({ service: 'InsightRepository' });

// ===========================
// Types
// ===========================

/**
 * 'resolved' is set by the detection sweep, not by a person: the condition
 * stopped holding — the invoice was paid, the lead booked, the detector was
 * removed. Kept distinct from 'dismissed', which means somebody looked and
 * chose to close it, so "how much of what we surface sorts itself out" stays a
 * question with an answer.
 */
export type InsightStatus =
  | 'new' | 'viewed' | 'snoozed' | 'dismissed' | 'acted' | 'automated' | 'resolved';

export interface Insight {
  id: string;
  user_id: string;
  detector_id: string;
  detection_run_id?: string;
  category: BusinessEventCategory;
  severity: InsightSeverity;
  title: string;
  description: string;
  business_impact?: string;
  recommendation?: string;
  metric_key?: string;
  current_value?: number;
  baseline_value?: number;
  threshold_value?: number;
  percent_change?: number;
  direction?: 'above' | 'below';
  affected_entity_type?: string;
  affected_entity_ids?: string[];
  affected_count: number;
  estimated_impact_usd?: number;
  impact_direction?: 'loss' | 'opportunity' | 'savings';
  impact_period?: 'daily' | 'weekly' | 'monthly';
  paired_process_id?: string;
  process_parameters?: Record<string, unknown>;
  eligible_for_automation: boolean;
  priority_score: number;
  status: InsightStatus;
  snoozed_until?: string;
  dismissed_at?: string;
  dismiss_reason?: string;
  acted_at?: string;
  action_execution_id?: string;
  last_surfaced_at?: string;
  surface_count: number;
  detected_at: string;
  created_at: string;
  updated_at: string;
  // Correlation fields
  is_correlated?: boolean;
  correlation_parent_id?: string;
  correlation_pattern_id?: string;
  contributing_insight_ids?: string[];
  total_correlated_impact_usd?: number;
  story?: string;
  // Trend context
  trend_direction?: 'improving' | 'stable' | 'worsening';
  trend_percent_change?: number;
  previous_week_value?: number;
  language?: string;
  // Child insights for correlated insights
  contributing_insights?: ContributingInsight[];
}

export interface ContributingInsight {
  detector_id: string;
  detector_name: string;
  severity: InsightSeverity;
  summary: string;
  impact_usd: number;
  insight_id?: string;
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS ROW HOLDS TWO SCORE MODELS, AND ONLY ONE OF THEM MEASURES THE BUSINESS.
 *
 * `health_score` is the live one: `healthScore(health.categories)`, built from
 * rates `resolveBusinessHealth` reads out of the module tables and compares
 * with the SAME business's previous 28 days. 50 means nothing changed. It is
 * null until at least two categories can be compared, which is most of the
 * time at this volume — 6 of 46 live rows carry a value, measured 2026-12-04.
 *
 * The seven `*_score` columns are the RETIRED model and are still written on
 * every row (46 of 46). They are `calculateCategoryScores(allInsights)`: 80 for
 * a category with no insights, minus a penalty per detection. That counts OUR
 * OWN CATALOGUE, not the owner's business — an account with no data scored 81
 * and was told it was doing well, and shipping a detector lowered every
 * affected business's figure.
 *
 * Nothing reconciles the two, and nothing should: they are not the same
 * quantity and neither converts into the other.
 *
 * WHAT THEY MAY STILL BE USED FOR. Exactly one thing, and it is not a score:
 * the lowest of them names the category carrying the most open findings, which
 * `generateHealthNarrativeFallback` uses to say where attention is
 * concentrated. Its numeric value is never printed. Both narrators once read
 * them out as marks — "your acquisition score is impressive at 85" — a sentence
 * about our catalogue in the owner's own language, and the comments at those
 * two call sites record it.
 *
 * So: do not render these, do not average them, do not compare them across
 * businesses, and do not treat a fall in one as a fall in anything the owner
 * did. Read `health_measures` instead, which is the measured series.
 *
 * NOT DELETED HERE because dropping a column is a migration, and because the
 * 46 rows are the only history the measured model has to sit beside. Retiring
 * them is tracked as D15 in BUSINESS_OS_INSIGHT_HEART_PLAN.md.
 *
 * `cancellations` HAS NO COLUMN AT ALL, so the eighth measured category cannot
 * be persisted in this shape. It survives only inside `health_measures`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export interface BusinessHealthSummary {
  id: string;
  user_id: string;
  period_start: string;
  period_end: string;
  period_type: 'daily' | 'weekly' | 'monthly';
  /**
   * Measured against this business's own previous 28 days, or NULL.
   *
   * Typed nullable because it is: the writer passes `healthScore(...)`, which
   * returns null until two categories are comparable, and `number` here let a
   * null typecheck as a grade all the way to a renderer. Same class as the
   * phantom `timezone?: string | null` on `BusinessProfile`.
   */
  health_score: number | null;
  previous_health_score?: number | null;
  /** Null unless BOTH scores exist; subtracting from null produced a NaN the narrator read out. */
  score_change?: number | null;
  /**
   * The measured series — eight categories with a rate, a comparison and a
   * reason when either is missing. This is the model to read; see the block
   * above. Written on 45 of 46 live rows, and absent from this interface until
   * now, which is why the legacy columns still looked like the only answer.
   */
  health_measures?: BusinessHealth | null;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  acquisition_score: number;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  conversion_score: number;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  sales_score: number;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  cash_flow_score: number;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  retention_score: number;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  operations_score: number;
  /** @deprecated Counts our own detections, not the business. See the block above. */
  pricing_score: number;
  summary_title: string;
  summary_narrative: string;
  summary_language: string;
  highlights: Array<{ type: 'positive' | 'negative' | 'neutral'; text: string }>;
  priorities: Array<{ rank: number; category: string; title: string; insight_id?: string }>;
  insight_count: number;
  critical_count: number;
  high_count: number;
  total_impact_usd: number;
  detection_run_id?: string;
  created_at: string;
  updated_at: string;
}

export interface InsightHistoryEntry {
  id: string;
  user_id: string;
  insight_id: string;
  action: 'viewed' | 'acted' | 'dismissed' | 'snoozed' | 'automated';
  detector_id: string;
  category: string;
  severity: string;
  time_to_action_seconds?: number;
  was_helpful?: boolean;
  created_at: string;
}

export interface RepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

// ===========================
// Vector Maturity System (Progressive Data Revelation)
// ===========================

/*
 * Declared in `../vectorTypes`, and re-exported here so every existing
 * importer keeps working.
 *
 * They were declared here AND in `hooks/useInsights.ts`, because a
 * `'use client'` hook cannot import a repository — and the two had already
 * drifted (hazard H9): the client's `VectorStatus` was missing `also`. The
 * shared file carries no imports, so the client can reach it without reaching
 * the server.
 *
 * `VectorMaturityData` is deliberately NOT shared — the server always computes
 * `journeyAnchors` and the wire shape makes it optional for responses cached
 * before anchors shipped. See the note in `vectorTypes.ts`.
 */
import type {
  VectorKey,
  VectorState,
  MaturityLevel,
  VectorStatus,
} from '../vectorTypes';

export type { VectorKey, VectorState, MaturityLevel, VectorStatus };

/**
 * The dates the journey timeline counts from.
 *
 * Every vector below is already anchored to an event rather than to signup —
 * `days_with_bookings` runs from the first booking, `days_with_clients` from the
 * first client. Those anchors were computed here, reduced to an elapsed count,
 * and thrown away. The count alone cannot say WHEN a vector lights: only
 * `anchor + threshold` can, and that is the whole difference between a timeline
 * that predicts and one that states a date.
 */
export interface JourneyAnchors {
  /** `business_profiles.created_at` — day zero for every day number shown. */
  accountCreatedAt: string | null;
  /** First booking ever taken. Anchors the pricing vector. */
  firstBookingAt: string | null;
  /** First contact to reach the client stage. Anchors the retention vector. */
  firstClientAt: string | null;
  /**
   * When the conversion vector's visitor threshold was actually crossed.
   *
   * The only unlock measured in a count rather than in days, so it is the only
   * one whose date cannot be derived — the 25th visit has to be read. Fetched
   * once the count says the threshold is met, and null before that: there is no
   * arithmetic that can predict when a 25th visitor will arrive.
   */
  convCrossedAt: string | null;
  /**
   * The first standing automation the owner handed over.
   *
   * This is what the old "Day 90 · Automated / Takes over" node was reaching
   * for — the platform doing recurring work instead of the owner. It was
   * written as a date on the calendar, which it never was: handover happens
   * when there is something worth handing over and the owner agrees to it,
   * which can be week two or never. `insight_automations` records exactly that
   * moment, so the node can state it.
   */
  firstAutomationAt: string | null;
  /** Standing automations switched on right now. */
  runningAutomations: number;
}

export interface VectorMaturityData {
  vectors: VectorStatus[];
  maturityLevel: MaturityLevel;
  litCount: number;
  totalVectors: number;
  accountAgeDays: number;
  /** Event dates the journey timeline measures from. */
  journeyAnchors: JourneyAnchors;
  /**
   * English prose, kept as a fallback for any caller that has not been updated.
   * The UI should prefer `noteKey`.
   */
  note: string;
  /**
   * The note as a translation key, because this text is read by Hebrew and
   * Spanish businesses and was being assembled in English on the server, where
   * there is no reader to have a language.
   */
  noteKey: 'vecs.note.cold' | 'vecs.note.full' | 'vecs.note.partial';
  /**
   * Vector KEYS still learning, for the partial note. Keys rather than names:
   * the client already localises a vector name as `insight.vector.{key}`, and
   * sending the English name would put an untranslated word inside a translated
   * sentence.
   */
  noteLearning: string[];
  /**
   * Vector KEYS with NO data at all, for the same note.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `noteLearning` names the slow ones and said nothing about the empty ones,
   * so an owner reading "reading 4 of 7, still learning: conversion, retention"
   * could account for six vectors and had no way to find the seventh. The one
   * in the worst state was the one the sentence hid.
   *
   * A vector is `dark` when its metric is zero — not late, not nearly there,
   * simply nothing to read — and that is worth saying out loud, because the
   * owner's action differs: a learning vector needs time, a dark one needs them
   * to start doing the thing at all.
   *
   * Keys rather than names, for the same reason as above: the client localises
   * `insight.vector.{key}`, and an English name inside a Hebrew sentence is the
   * bug this field was created to avoid.
   * ───────────────────────────────────────────────────────────────────────────
   */
  noteDark: string[];
}

// Thresholds for each vector to become "lit" (active)
interface VectorThreshold {
  threshold: number;
  metric: string;
  note: string;
  /**
   * A second condition that must ALSO hold before the vector lights.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `price` and `ret` are the only vectors measured in elapsed time, and time
   * on its own is not evidence. `days_with_bookings` is `Date.now()` minus the
   * first booking — nothing about how many bookings there have been. So a
   * business that took ONE booking in January had "42 days of pricing data" by
   * mid-February, and pricing insights unlocked on a sample of one.
   *
   * transactions, `ret_cancellation_spike` wants 20 bookings — so the vector
   * said "lit, start reasoning" and the detector then declined on sample size.
   * The gate and the detector disagreed about what readiness means, and the
   * journey map showed the gate's answer.
   *
   * Time still matters for these two — a client cannot be LAPSED until enough
   * time has passed for lapsing to mean anything, however many you have. It is
   * necessary and it is not sufficient. Both conditions, or the vector waits.
   * ───────────────────────────────────────────────────────────────────────────
   */
  also?: { metric: string; threshold: number };
}

/**
 * How many page-view rows the visitor count will scan.
 *
 * Uniqueness cannot be pushed into the query — PostgREST offers no DISTINCT and
 * no COUNT(DISTINCT) — so the rows are folded here instead. The cap keeps a
 * busy site from pulling an unbounded table into memory to answer a question
 * whose threshold is 25; when it is hit the result is reported as a floor and
 * logged, never silently truncated into a number that looks exact.
 */
const VISITOR_SCAN_LIMIT = 5000;

/**
 * FF-3 tranche A (finance follow-ups bundle, SA-WP-FU FU-C3): the scan is read
 * in pages of at most 1,000 rows. PostgREST returns at most `max-rows` (1,000)
 * per request and does not say it cut, so the single `.limit(5000)` this
 * replaced stopped at 1,000 and the floor warning could never fire.
 */
const VISITOR_SCAN_PAGE = 1000;

/** One page-view row, reduced to what identifies the person who made it. */
interface VisitorIdentityRow {
  session_id?: string | null;
  ip_hash?: string | null;
  is_owner_view?: boolean | null;
}

/**
 * How many distinct PEOPLE are in a set of page views.
 *
 * Identity falls back through what the row actually has. `session_id` is the
 * real answer; `ip_hash` catches rows written before a session existed or by a
 * client that blocked storage. A row with neither cannot be attributed to
 * anyone, so it counts as one visitor each rather than collapsing every
 * anonymous row in the table into a single phantom person — undercounting a
 * real audience is the worse error of the two.
 *
 * Owner views are excluded in code rather than in the query because the column
 * is nullable: `neq('is_owner_view', true)` drops NULL rows in Postgres, and
 * NULL is what almost every row in this table currently holds — the filter
 * would have discarded the entire audience it was meant to clean.
 */
function countUniqueVisitors(rows: VisitorIdentityRow[] | null | undefined): number {
  if (!rows?.length) return 0;

  const identities = new Set<string>();
  let anonymous = 0;

  for (const row of rows) {
    if (row.is_owner_view === true) continue;

    const identity = row.session_id || row.ip_hash;
    if (identity) identities.add(identity);
    else anonymous += 1;
  }

  return identities.size + anonymous;
}

const VECTOR_THRESHOLDS: Record<VectorKey, VectorThreshold> = {
  wins: { threshold: 1, metric: 'positive_events', note: 'Lights immediately on any good news' },
  conv: { threshold: 25, metric: 'total_visitors', note: 'Need about 25 visitors before I\'d trust what the conversion rate is telling me' },
  ops: { threshold: 1, metric: 'total_bookings', note: 'Need at least one booking to understand your calendar' },
  cash: { threshold: 1, metric: 'total_invoices', note: 'Starts watching when you have invoices to track' },
  leads: { threshold: 10, metric: 'total_contacts', note: 'Need some leads to spot patterns' },
  ret: {
    threshold: 60,
    metric: 'days_with_clients',
    note: 'Retention needs clients old enough to lapse — about two months — and enough of them for a lapse to be a rate',
    also: { metric: 'total_clients', threshold: 10 },
  },
  price: {
    threshold: 42,
    metric: 'days_with_bookings',
    note: 'Pricing needs six weeks of your calendar, and enough bookings in it to say anything about price',
    also: { metric: 'total_bookings', threshold: 20 },
  },
};

/**
 * Money in an insight is the business's own money, in the currency it bills in.
 *
 * The column it lands in is called `estimated_impact_usd`, which is a lie the
 * schema tells: detectors put raw amounts in it, whatever the business charges.
 * So every figure shown to a user is formatted with that business's currency
 * rather than a hardcoded symbol — an Israeli therapist should never be told
 * they are owed "$5,066.61".
 */
const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  ILS: '₪',
  EUR: '€',
  GBP: '£',
};

/*
 * `currency` is widened to match what the body already tolerates.
 *
 * It was declared `string` while every line below reaches for it with `?.` and
 * falls back — so the implementation was always null-safe and only the
 * signature claimed otherwise. `describeCurrentValue` carries the currency as
 * `string | null | undefined`, because a business that has never been paid has
 * none, and passing that straight through is correct.
 */
function formatMoney(amount: number | null | undefined, currency: string | null | undefined): string {
  const value = Number(amount) || 0;
  /*
   * Normalised once, so there is a `string` to index with and to print.
   *
   * This read `CURRENCY_SYMBOLS[currency?.toUpperCase()]`, which is safe at
   * RUNTIME — an undefined key just misses — but is `string | undefined` going
   * into a `Record<string, string>`, which TypeScript refuses. Widening the
   * parameter to the `string | null | undefined` the caller actually passes
   * moved the error here rather than removing it.
   */
  const code = currency?.toUpperCase() ?? '';
  const symbol = CURRENCY_SYMBOLS[code];
  // An unmapped currency reads better as "1,200 CHF" than as a guessed symbol.
  return symbol ? `${symbol}${value.toLocaleString()}` : `${value.toLocaleString()} ${code}`.trim();
}

const VECTOR_NAMES: Record<VectorKey, string> = {
  wins: 'Wins',
  conv: 'Conversion',
  ops: 'Booking',
  cash: 'Cash flow',
  leads: 'Leads',
  ret: 'Retention',
  price: 'Pricing',
};

/** Who the business is, in the terms the generated content needs. */
interface BusinessContext {
  language: string;
  /** What the business bills in — every money figure is formatted with it. */
  currency: string;
  vertical: string | null;
  sub_vertical: string | null;
  company_size: string | null;
}

/**
 * The two ids one detection run carries for ONE business.
 *
 * They were a single `runId` doing both jobs, and that is what made the
 * cross-tenant attribution bug (F-13) possible: the cron minted one value per
 * RUN and handed it to every business, so one `token_usage.session_id` — and
 * one `audit_trail.entity_id` — spanned N tenants.
 *
 * Passing a bare string no longer compiles, which is the point. Mixing the two
 * up silently empties the usage scope: `usageScope.notifyUsage` drops a call
 * whose `sessionId` differs from the open scope's `groupId`, increments
 * `excluded`, logs one `warn` and never throws — so the only symptom of a
 * half-wired change would be audit entries that quietly describe no calls at
 * all. An object makes that a type error instead of a runtime whisper.
 */
export interface InsightRunIds {
  /**
   * The cron invocation. Run-level by design, shared by every business in the
   * run, and stored as `insights.detection_run_id` /
   * `business_health_summaries.detection_run_id`. NEVER an LLM grouping id.
   */
  runId: string;
  /**
   * This business's AI usage group: one per (run, business). It becomes the
   * ledger's `session_id` and the `ai_action` audit entry's `entity_id`, so two
   * businesses must never share one. Every `buildBosCallContext` in this file
   * is fed from THIS field.
   */
  groupId: string;
}

export interface CreateInsightParams {
  userId: string;
  detection: DetectionResult;
  priorityScore: number;
  /**
   * The cron run this insight came from. Stored as `detection_run_id`.
   *
   * Flattened rather than nesting an `InsightRunIds`, so a call site builds one
   * shape, not two (SA Q-3).
   */
  runId: string;
  /**
   * The grouping id every LLM call made for this insight is recorded under.
   * Per (run, business) — see `InsightRunIds.groupId`.
   */
  groupId: string;
  /**
   * Rewrite the sentence even though the figures have not moved.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * FOR A CHANGE TO THE WORDS, NOT TO THE DATA.
   *
   * A card's prose is written once and rewritten only when what it describes
   * has moved — the right rule, because a rewrite is an LLM call and an
   * unchanged finding does not need one. It has one consequence nobody wants:
   * an edit to a PROMPT can never reach a card already on a dashboard. The
   * owner who reported "צנרת" (the literal translation of pipeline, which means
   * plumbing) would have gone on reading it until their figures happened to
   * change.
   *
   * So this forces the rewrite, and the detection route only honours it in
   * development behind an explicit `?renarrate=1`. It is never set by the
   * nightly run: on a live account it would re-narrate every open card every
   * night, which is a bill and a churn of wording nobody asked for.
   * ───────────────────────────────────────────────────────────────────────────
   */
  forceRestate?: boolean;
}

// ===========================
// InsightRepository
// ===========================

/**
 * The earliest of several dates, ignoring the absent ones.
 *
 * Null when nothing is known, which the journey renders as "unknown" rather
 * than as "started this morning".
 */
function earliestOf(candidates: Array<string | null | undefined>): string | null {
  const times = candidates
    .filter((c): c is string => !!c)
    .map(c => ({ iso: c, ms: new Date(c).getTime() }))
    .filter(c => Number.isFinite(c.ms));

  if (times.length === 0) return null;
  return times.reduce((a, b) => (a.ms <= b.ms ? a : b)).iso;
}


/**
 * Whether this detection actually measured a change against something.
 *
 * Sixteen detectors report `percentChange: 100` beside `baselineValue: 0`, not
 * because anything doubled but because they are absolute counts — three
 * invoices overdue, one payout blocked — and the field had to be given a value.
 * Passing that to the model as "Change from baseline: 100%" is how an owner was
 * told a single unpaid invoice represented "a 100% increase in your expected
 * cash flow this period": a fabricated statistic, of the same kind as the
 * assumed payment rate this module has already had to remove once.
 *
 * A change needs something to have changed FROM. With no baseline the line is
 * omitted entirely, and the model has nothing to narrate — the same discipline
 * the daily briefing applies to absent facts.
 */
function hasRealBaseline(detection: {
  percentChange?: number | null;
  baselineValue?: number | null;
}): boolean {
  return (
    typeof detection.percentChange === 'number' &&
    typeof detection.baselineValue === 'number' &&
    detection.baselineValue !== 0
  );
}

/**
 * The money line, present only when there is money.
 *
 * `- Estimated impact: ${formatMoney(detection.estimatedImpactUsd, ...)}` was
 * unconditional, and `formatMoney` turns null into `0` by design -- it is given
 * `Number(amount) || 0` so a real zero and an absent figure print identically.
 * So a detector that reports no impact was described to the model as having an
 * impact of exactly nothing.
 *
 * The owner's dead-link card is what that produced: a title reading "קישור לא
 * פעיל - השפעה גבוהה על העסק" (high impact on the business) above a body
 * reading "ההשפעה הכספית היא ₪0". Both halves were invented, in opposite
 * directions, from the same absent number. Given "impact: ₪0" and a severity of
 * `high`, the model has two contradictory facts and no way to reconcile them.
 *
 * Absent and zero are different claims, and the same discipline already applies
 * to the baseline line below and to `describeCurrentValue` above: a figure
 * nobody supplied is not sent.
 */
function describeImpact(
  detection: { estimatedImpactUsd?: number | null },
  currency: string | null | undefined
): string {
  if (typeof detection.estimatedImpactUsd !== 'number') return '';
  return `- Estimated impact: ${formatMoney(detection.estimatedImpactUsd, currency)}\n`;
}

/**
 * One part of the business against the rest, present only when there is one.
 *
 * The line that turns a fact the owner already knows into one she cannot see:
 * "30% of your bookings are cancelled" is on her own calendar, "Thursday 43%,
 * everything else 8%" is not, and only the second names something to change.
 *
 * Absent far more often than present, and that is correct — `outlierSegment`
 * refuses whenever a sample is too thin or the slices are level, which on a
 * small account is most of the time. Same discipline as `describeImpact`
 * above: a comparison nobody computed is not sent, so the model cannot write
 * "compared to other days" with nothing after it.
 *
 * THE RAW SEGMENT KEY IS WITHHELD, AND THE DETECTOR NAMES THE SLICE INSTEAD.
 *
 * `comparison.segment` is a service UUID or a code like `'thu'`. Handing
 * either to the model gets the UUID printed on the card. But the slice cannot
 * simply be left out: "one group is four times worse" with no way to tell
 * WHICH is the dead-link card again, whose owner replied "which link?" — see
 * `narrationSubject` in `detectors/types.ts`.
 *
 * So the detector resolves it to a readable name and puts it in
 * `narrationSubject`, which is the field that exists for exactly this and is
 * already rendered into the prompt below. `process_parameters` cannot carry
 * it: the card components declare the field and no component reads it.
 *
 * This line therefore supplies only the SHAPE of the gap. The name comes from
 * the line above it.
 */
function describeComparison(detection: { comparison?: SegmentRate | null }): string {
  const c = detection.comparison;
  if (!c) return '';

  const pct = (rate: number) => `${Math.round(rate * 100)}%`;

  return (
    `- One group stands out: ${c.hits} of ${c.of} (${pct(c.rate)}), ` +
    `against ${c.rest.hits} of ${c.rest.of} (${pct(c.rest.rate)}) everywhere else ` +
    `— ${c.ratio}x, confidence ${c.confidence}\n`
  );
}

/**
 * How long a resolved insight stays visible before it goes.
 *
 * Long enough that somebody who looks at the dashboard once a day sees that the
 * thing they were told about sorted itself out, rather than finding the card
 * simply gone and wondering whether they imagined it. Short enough that the
 * advisor does not become a list of things not to worry about.
 */
const RESOLVED_VISIBLE_HOURS = 24;

/**
 * An insight still waiting on somebody.
 *
 * `viewed` belongs here: the advisor card stamps it the moment it renders one,
 * so treating it as closed meant an insight vanished the first time it was
 * looked at. Only a person closes an insight (dismiss, snooze, act, automate)
 * or the world does (`resolved`).
 *
 * The one list. `resolveStaleInsights` and the partial index in
 * 20260917_insight_resolution.sql must agree with it — they did before
 * `findActive` did.
 */
/**
 * The metric's own figure, labelled by what it measures, or nothing at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This line used to read `- Amount involved: ${formatMoney(currentValue)}` for
 * every detector. `currentValue` is whatever its metric counts — two services,
 * a 25% refund rate, two cancelled bookings — and the prompt asserted all three
 * were money. The model wrote them as money because it was told they were:
 *
 *   "₪2 עלולים להפסיד ₪340"            two underperforming services
 *   "שיעור החזרות גבוה של 25 ₪"        a twenty-five per cent rate
 *   "2 פגישות מבוטלות - ₪2 לא הוחזרו"  two bookings, beside a real ₪150
 *
 * A detector that has not declared `currentValueUnit` sends NOTHING here. An
 * unlabelled number whose unit the model must guess is worse than a number it
 * never saw, and the two quantities that are never ambiguous — `affectedCount`
 * and `estimatedImpactUsd` — are on the lines above and below.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function describeCurrentValue(
  detection: { currentValue: number; currentValueUnit?: string; metricKey: string },
  currency?: string | null
): string {
  const value = detection.currentValue;
  if (!Number.isFinite(value)) return '';

  switch (detection.currentValueUnit) {
    case 'money':
      return `- Amount involved: ${formatMoney(value, currency)}\n`;
    case 'percent':
      // Said as a rate, so the model cannot reach for a currency symbol.
      return `- Rate: ${value}% (this is a percentage, never an amount of money)\n`;
    case 'count':
      return `- ${detection.metricKey} count: ${value} (a number of things, not money)\n`;
    case 'days':
      return `- Days: ${value}\n`;
    default:
      return '';
  }
}

/**
 * What moved, as counts of things rather than a mark out of a hundred.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The one summary a platform holding no benchmark data can honestly make. It
 * replaces `healthScore` in every sentence a reader sees: "3 of 5 measures
 * improved" is checkable against the list printed underneath it, while "85 out
 * of 100" is not checkable against anything.
 *
 * Null when fewer than two categories could be compared, matching
 * `BusinessHealth.movingUp` — a summary built on one measure is a sentence
 * about one number wearing the clothes of an overview.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function movementOf(health: {
  improved: number;
  declined: number;
  steady: number;
  movingUp: number | null;
}): { compared: number; improved: number; declined: number; steady: number } | null {
  if (health.movingUp === null) return null;

  return {
    compared: health.improved + health.declined + health.steady,
    improved: health.improved,
    declined: health.declined,
    steady: health.steady,
  };
}

/* Moved to `lib/business-os/insight/openStatuses` so `BaseDetector` can ask the
   same question — a finding still on the dashboard is never on cooldown — from
   one definition rather than a second copy of this list. */

/** The figures an insight's own sentence is built from. */
interface StoredInsightFacts {
  id: string;
  current_value: number | string | null;
  affected_count: number | string | null;
  estimated_impact_usd: number | string | null;
  language?: string | null;
}

/**
 * Are these two figures the same number, allowing for the round trip?
 *
 * Numerics come back from PostgREST as strings or floats, so `===` would call
 * every unchanged insight changed and rewrite its prose daily at the price of
 * an LLM call. Absent on both sides counts as equal; absent on one does not.
 *
 * A cent of difference is not a new story, which is what the tolerance is for.
 */
function near(stored: number | string | null | undefined, fresh: number | null | undefined): boolean {
  const a = stored === null || stored === undefined ? null : Number(stored);
  const b = fresh === null || fresh === undefined ? null : Number(fresh);

  if (a === null || b === null) return a === b;
  if (Number.isNaN(a) || Number.isNaN(b)) return false;

  return Math.abs(a - b) < 0.01;
}


/**
 * The owner-readable name of a watched series, per language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `biz_stopped_together` is the one finding whose whole value is WHICH parts
 * stopped, and a template reading "2 parts of the business stopped" says
 * nothing an owner can act on. The model was asked and invented "2 leads who
 * did not reply", which `verifyCardText` then refused — correctly, and that
 * left the generic template on screen.
 *
 * So the sentence is built from the facts instead of hoped for. Deterministic,
 * always true, and no LLM call can degrade it.
 */
const SERIES_NAME: Record<string, Record<string, string>> = {
  he: {
    bookings_taken: 'קבלת הזמנות',
    payments_received: 'קבלת תשלומים',
    invoices_issued: 'הנפקת חשבוניות',
    contacts_added: 'הוספת אנשי קשר',
  },
  es: {
    bookings_taken: 'la toma de reservas',
    payments_received: 'el cobro de pagos',
    invoices_issued: 'la emisión de facturas',
    contacts_added: 'el alta de contactos',
  },
  en: {
    bookings_taken: 'taking bookings',
    payments_received: 'receiving payments',
    invoices_issued: 'issuing invoices',
    contacts_added: 'adding contacts',
  },
};

function seriesNames(keys: unknown, language: string): string {
  const dict = SERIES_NAME[language] ?? SERIES_NAME.en;
  const list = Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [];
  const joiner = language === 'he' ? ' ו' : language === 'es' ? ' y ' : ' and ';

  return list.map(k => dict[k] ?? k).join(joiner);
}

/**
 * The whole finding as one sentence, or null where the facts are missing.
 *
 * Null rather than a half-sentence: a card naming no parts is the generic line
 * this function exists to replace.
 */
function stoppedTogetherSentence(
  detection: { processParameters?: Record<string, unknown> },
  language: string
): string | null {
  const p = detection.processParameters ?? {};
  const stopped = seriesNames(p.stopped, language);
  const running = seriesNames(p.still_running, language);
  const week = typeof p.last_active_week === 'string' ? p.last_active_week : null;
  const quiet = Number(p.quiet_weeks);

  if (!stopped || !week || !Number.isFinite(quiet)) return null;

  if (language === 'he') {
    return `${stopped} נעצרו אחרי השבוע של ${week}, לפני ${quiet} שבועות, ולא היה מאז כלום.` +
      (running ? ` ${running} ממשיכות כרגיל.` : '');
  }
  if (language === 'es') {
    return `${stopped} se detuvieron tras la semana del ${week}, hace ${quiet} semanas, y no ha habido nada desde entonces.` +
      (running ? ` ${running} continúan con normalidad.` : '');
  }
  return `${stopped} stopped after the week of ${week}, ${quiet} weeks ago, and there has been none since.` +
    (running ? ` ${running} carried on as normal.` : '');
}

export class InsightRepository {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  /**
   * Re-narrate an existing insight when the figures its sentence quotes moved.
   *
   * Returns the fields to merge into the update, or an empty object to leave
   * the wording alone. Never throws: a narration that fails leaves the previous
   * words in place, which is worse than fresh prose and much better than a card
   * with no text at all.
   */
  private async restateIfChanged(
    existing: StoredInsightFacts,
    detection: DetectionResult,
    userId: string,
    // Required: a rewrite is an LLM call, so it must land in this business's
    // group like every other call in the run. `ids.groupId`, never `ids.runId`.
    ids: InsightRunIds,
    /** See `CreateInsightParams.forceRestate`. */
    force = false
  ): Promise<Partial<Pick<Insight, 'title' | 'description' | 'recommendation' | 'language'>>> {
    /*
     * The three figures a sentence is built from.
     *
     * `estimated_impact_usd` is included because it is the money in the title —
     * "$1,000 Impact" — and it can move while the count stays still.
     *
     * Compared with a tolerance rather than strict equality: these arrive as
     * numerics and come back from PostgREST as strings or floats, and a card
     * must not be rewritten because 300 came back as 300.0000001. A penny is
     * not a new story.
     */
    const moved =
      !near(existing.current_value, detection.currentValue) ||
      !near(existing.affected_count, detection.affectedCount) ||
      !near(existing.estimated_impact_usd, detection.estimatedImpactUsd);

    if (!moved && !force) return {};

    try {
      const businessContext = await this.getUserBusinessContext(userId);
      const { title, description, recommendation } = await this.generateLocalizedContent(
        detection,
        userId,
        businessContext,
        ids
      );

      logger.info(
        { userId, insightId: existing.id, detectorId: detection.detectorId },
        'Insight figures moved; sentence rewritten'
      );

      // The language travels with the words. A business that switched language
      // would otherwise carry a stale label over freshly translated prose.
      return { title, description, recommendation, language: businessContext.language };
    } catch (error) {
      logger.error(
        { err: error, userId, insightId: existing.id },
        'Could not rewrite insight text; keeping the previous wording'
      );
      return {};
    }
  }

  /**
   * Create a new insight from a detection result
   * If an active insight already exists for this detector, update it instead
   */
  async create(params: CreateInsightParams): Promise<RepositoryResult<Insight>> {
    try {
      const { userId, detection, priorityScore, runId, groupId, forceRestate } = params;

      /*
       * The row for this finding, open OR handed to an agent.
       *
       * `SAME_FINDING_STATUSES`, not `OPEN_STATUSES`: identity and openness
       * are different questions, and matching on the narrower list inserted a
       * sibling every time a detector fired while its work sat with an agent.
       * Three such pairs were live, each stale half frozen at whatever the
       * figures were when the owner pressed the button.
       *
       * Status is NOT changed by the update below, so a card handed to an
       * agent stays handed to it and simply carries current numbers.
       */
      const { data: existingInsights } = await this.supabase
        .from('insights')
        .select('id, current_value, affected_count, estimated_impact_usd, language, status')
        .eq('user_id', userId)
        .eq('detector_id', detection.detectorId)
        .in('status', SAME_FINDING_STATUSES)
        .order('created_at', { ascending: false });

      /*
       * THE OPEN ROW WINS, EVEN IF AN AUTOMATED ONE IS NEWER.
       *
       * Widening the lookup to include `automated` stopped new duplicates
       * being created, but the pairs already in the database stayed — and
       * `.limit(1)` on `created_at desc` then handed the update to whichever
       * was newer. On the reporting account that was the automated row, so
       * `cash_revenue_at_risk` got a corrected title while the card the owner
       * actually reads kept "שלוש הצעות לא נענו".
       *
       * The open row is the one on the deck, so it is the one that must carry
       * current figures. Its automated twin is dropped from the deck by
       * `automatedWithoutOpenTwin`, so leaving it stale costs nothing; a card
       * nobody can see going stale is not a defect worth a second write.
       *
       * Sorted in memory because the set is at most a handful of rows for one
       * detector, and PostgREST cannot express "open first" without a column
       * that does not exist.
       */
      const existingInsight = (existingInsights ?? [])
        .slice()
        .sort((a, b) => {
          const aOpen = isOpenStatus((a as { status?: string | null }).status) ? 0 : 1;
          const bOpen = isOpenStatus((b as { status?: string | null }).status) ? 0 : 1;
          return aOpen - bOpen;
        })[0];

      // If an active insight exists, update it instead of creating a new one
      if (existingInsight) {
        logger.info(
          { userId, insightId: existingInsight.id, detectorId: detection.detectorId },
          'Updating existing insight instead of creating duplicate'
        );

        /*
         * ───────────────────────────────────────────────────────────────────
         * REWRITE THE SENTENCE WHEN THE STORY CHANGED.
         *
         * This update refreshed every NUMBER and left `title`, `description`
         * and `recommendation` exactly as first written. So an insight raised
         * when one invoice was outstanding kept saying "$500 has not been
         * paid" while `current_value` underneath it climbed to 2,105 — the
         * card reading as a statement about a state that had passed.
         *
         * It also froze the prose against the PROMPT. Cards written on 17
         * September still said "a 100% increase in your expected cash flow"
         * days after the fabricated percentage behind that sentence was
         * removed, because nothing ever asked for the sentence again.
         *
         * WHY NOT EVERY RUN
         *
         * Narration is an LLM call. Detection runs daily for every business
         * with an open insight, and re-narrating an unchanged finding would
         * buy identical words at full price — and churn the wording of a card
         * the owner is mid-way through reading.
         *
         * So: only when a number the sentence actually quotes has moved.
         * A changed severity or priority score is not that — those affect
         * ordering and colour, not what the sentence says.
         * ───────────────────────────────────────────────────────────────────
         */
        const restated = await this.restateIfChanged(
          existingInsight as StoredInsightFacts,
          detection,
          userId,
          { runId, groupId },
          forceRestate
        );

        const { data: updated, error: updateError } = await this.supabase
          .from('insights')
          .update({
            ...restated,
            detection_run_id: runId,
            severity: detection.severity,
            current_value: detection.currentValue,
            baseline_value: detection.baselineValue,
            threshold_value: detection.thresholdValue,
            percent_change: detection.percentChange,
            /*
             * WHAT THE COUNT COUNTS, REFRESHED TOO.
             *
             * `affected_count` was refreshed here and its noun was not, so the
             * type only ever reached a row on INSERT. An open insight therefore
             * kept whatever it was created with for ever — and the detector
             * that had been raising a nounless count for months takes this
             * branch every night, because its row is already open.
             *
             * Measured on the reporting account: `ops_utilization_low` was
             * detected on 20 Oct with a NULL type, and no number of further
             * runs would have filled it in. The fix that records the noun would
             * have applied to new businesses only.
             *
             * Writes the same value the insert does, from the same detector.
             */
            affected_entity_type: detection.affectedEntityType,
            affected_entity_ids: usableEntityIds(detection.affectedEntityIds, {
              detectorId: detection.detectorId,
              entityType: detection.affectedEntityType,
            }),
            affected_count: detection.affectedCount,
            estimated_impact_usd: detection.estimatedImpactUsd,
            process_parameters: detection.processParameters,
            priority_score: priorityScore,
            detected_at: detection.detectedAt.toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingInsight.id)
          .eq('user_id', userId)
          .select()
          .single();

        if (updateError) throw updateError;
        return { data: updated, error: null };
      }

      // Get user's business context for personalized content
      const businessContext = await this.getUserBusinessContext(userId);

      // Generate title and description using LLM with vertical-aware personalization
      const { title, description, recommendation } = await this.generateLocalizedContent(
        detection,
        userId,
        businessContext,
        { runId, groupId }
      );

      const { data, error } = await this.supabase
        .from('insights')
        .insert({
          user_id: userId,
          detector_id: detection.detectorId,
          detection_run_id: runId,
          category: detection.category,
          severity: detection.severity,
          title,
          description,
          recommendation,
          metric_key: detection.metricKey,
          current_value: detection.currentValue,
          baseline_value: detection.baselineValue,
          threshold_value: detection.thresholdValue,
          percent_change: detection.percentChange,
          direction: detection.direction,
          affected_entity_type: detection.affectedEntityType,
          affected_entity_ids: usableEntityIds(detection.affectedEntityIds, {
            detectorId: detection.detectorId,
            entityType: detection.affectedEntityType,
          }),
          affected_count: detection.affectedCount,
          estimated_impact_usd: detection.estimatedImpactUsd,
          impact_direction: detection.impactDirection,
          impact_period: detection.impactPeriod,
          paired_process_id: detection.pairedProcessId,
          process_parameters: detection.processParameters,
          eligible_for_automation: detection.eligibleForAutomation,
          priority_score: priorityScore,
          status: 'new',
          // The column defaults to 'en' and was never set, so every row claimed
          // English whatever it held. Nothing could tell the two apart.
          language: businessContext.language,
          detected_at: detection.detectedAt.toISOString(),
        })
        .select()
        .single();

      if (error) throw error;

      logger.info(
        { userId, insightId: data.id, detectorId: detection.detectorId, language: businessContext.language, vertical: businessContext.vertical },
        'Insight created with personalized content'
      );

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error }, 'Failed to create insight');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get user's language preference from user_preferences or business_profiles
   */
  /**
   * Get user's business context for personalized insights
   * Returns language, vertical, sub_vertical, and company_size
   */
  private async getUserBusinessContext(userId: string): Promise<BusinessContext> {
    try {
      // First try user_preferences for language (primary source)
      const { data: prefs } = await this.supabase
        .from('user_preferences')
        .select('preferred_language')
        .eq('user_id', userId)
        .single();

      // Get business profile for vertical and other context
      const { data: profile } = await this.supabase
        .from('business_profiles')
        .select('language, vertical, sub_vertical, company_size')
        .eq('user_id', userId)
        .single();

      // The profile is preferred over the preference row: the preference row is
      // also created as a side effect of saving a timezone, which supplies no
      // language and leaves the column on its `en` default. That defaulted
      // value used to outrank a language the user had actually chosen, which is
      // how a Hebrew account generated English insights.
      const { language, source } = resolveUserLanguage({
        profileLanguage: profile?.language,
        preferredLanguage: prefs?.preferred_language,
      });

      logger.debug({ userId, language, source }, 'Resolved user language for insight content');

      return {
        language,
        currency: await this.getUserCurrency(userId),
        vertical: profile?.vertical || null,
        sub_vertical: profile?.sub_vertical || null,
        company_size: profile?.company_size || null,
      };
    } catch (error) {
      logger.warn({ userId, err: error }, 'Failed to fetch business context, using defaults');
      return {
        language: 'en',
        currency: 'USD',
        vertical: null,
        sub_vertical: null,
        company_size: null,
      };
    }
  }

  /**
   * The currency this business actually charges in.
   *
   * There is no currency on the profile, so it is read from what the business
   * bills: its services first, then its invoices. USD only as a last resort,
   * and it is a guess when it happens.
   */
  private async getUserCurrency(userId: string): Promise<string> {
    try {
      const { data: service } = await this.supabase
        .from('scheduling_services')
        .select('currency')
        .eq('user_id', userId)
        .not('currency', 'is', null)
        .limit(1)
        .maybeSingle();

      if (service?.currency) return service.currency;

      const { data: invoice } = await this.supabase
        .from('payment_invoices')
        .select('currency')
        .eq('user_id', userId)
        .not('currency', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      return invoice?.currency || 'USD';
    } catch (error) {
      logger.warn({ userId, err: error }, 'Failed to resolve business currency, assuming USD');
      return 'USD';
    }
  }

  /**
   * Legacy method for backward compatibility
   * @deprecated Use getUserBusinessContext() instead
   */
  private async getUserLanguage(userId: string): Promise<string> {
    const context = await this.getUserBusinessContext(userId);
    return context.language;
  }

  /**
   * Generate localized content using LLM with vertical-aware personalization
   */
  private async generateLocalizedContent(
    detection: DetectionResult,
    userId: string,
    businessContext: BusinessContext,
    ids: InsightRunIds
  ): Promise<{ title: string; description: string; recommendation: string }> {
    try {
      // Model, temperature and the on/off switch come from the insights area
      // row (Layer 2 FR-12). Off means the translated templates below, which
      // is what an LLM failure has always fallen back to.
      const settings = await resolveBosLlmSettings('insights', 'insight_content');
      if (!settings.enabled) {
        logger.info(
          { detectorId: detection.detectorId, language: businessContext.language, reason: 'disabled' },
          'Insight content AI is switched off; using the templates'
        );
        return {
          title: this.generateTitle(detection, businessContext.language, businessContext.currency),
          description: this.generateDescription(detection, businessContext.language, businessContext.currency),
          recommendation: this.generateRecommendation(detection, businessContext.language, businessContext.currency),
        };
      }

      const provider = ProviderFactory.getProvider(PROVIDERS.OPENAI);

      const languageNames: Record<string, string> = {
        en: 'English',
        he: 'Hebrew',
        es: 'Spanish',
      };
      const langName = languageNames[businessContext.language] || 'English';

      // Get vertical configuration
      const verticalConfig = getVerticalConfig(businessContext.vertical);
      const verticalDescriptor = getVerticalDescriptor(businessContext.vertical, businessContext.company_size);
      const terminologyInstruction = buildTerminologyInstruction(businessContext.vertical, businessContext.language);

      const detectorDescriptions: Record<string, string> = {
        // Original 6 detectors
        sys_automation_unadopted: 'work waiting that an existing automation could do unasked, where the owner has never been asked the question -- NOT a telling-off about settings, and never about money: switching it on saves their TIME. Name what is waiting and offer to take it, in one sentence',
        toil_manual_booking_entry: 'the owner keying in bookings by hand that their published booking page could have taken for them -- a cost in THEIR OWN TIME, never a loss of money, and never a mistake: taking a booking over the phone is legitimate. The point is that the self-serve route exists and is going unused',
        cash_ar_overdue: 'overdue invoices that need payment follow-up',
        cash_payment_issues: 'payment issues (failed, pending, or refunded payments)',
        ret_no_show_spike: 'increased no-show rate for appointments',
        sales_stalled: 'leads/enquiries waiting too long without a response',
        sales_reply_slow: 'slow response time to customer enquiries',
        ops_utilization_low: 'low calendar utilization (empty appointment slots)',
        // Phase 1: High Impact
        crm_cold_leads: 'leads that have gone cold with no contact in 7+ days',
        acq_traffic_drop: 'significant drop in website traffic',
        acq_low_conversion: 'low conversion rate from website visitors to leads',
        ret_cancellation_spike: 'spike in appointment cancellations',
        // Phase 2: CRM/Pipeline
        conv_pipeline_stuck: 'contacts stuck in the same pipeline stage for too long',
        conv_followup_overdue: 'overdue follow-up tasks that need attention',
        conv_source_underperform: 'lead sources with below-average conversion rates',
        conv_abandoned_bookings: 'clients who chose a time and reached the card without finishing',
        crm_engagement_decay: 'clients who have gone quiet, with how long each has been silent',
        // Phase 3: Booking/Operations
        ret_repeat_booking_low: 'low rate of clients rebooking after their first visit',
        ops_last_minute_cancels: 'last-minute cancellations (within 24 hours of appointment)',
        ops_service_performance: 'services that are underperforming compared to others',
        ops_peak_unutilized: 'peak hours that are not being fully utilized',
        // Phase 4: Website Content
        web_missing_cta: 'pages missing clear calls-to-action',
        web_incomplete_content: 'website sections with incomplete content',
        // Phase 5: Cash Flow Deep
        cash_ar_aging: 'invoices aging into harder-to-collect buckets (60+ days)',
        /* The rate is refunded PAYMENTS over paid PAYMENTS — `refundedTransactions`
           over `paidTransactions` in the detector. Said explicitly because the
           model otherwise reaches for "customers", which produced "9 of 24
           customers asked for a refund" on an account with five clients: the
           two numbers were real and the noun was invented, which reads as the
           platform not knowing the business at all. */
        cash_refund_pattern: 'a larger share of money given back than before. The counts are PAYMENTS (individual transactions), never customers or people — one client can account for several',
        cash_payout_blocked: 'Stripe payouts blocked - cannot receive money',
        /* The count is AGENTS, and the model has to be told so. "2" here is two
           pieces of automation that stopped, never two clients and never two
           missed enquiries — those numbers are unknown and must not be implied.
           `reason` is already written for an owner by the execution layer, so it
           can be quoted but never reworded into a diagnosis of its own. */
        agents_stopped: 'automation the owner switched on that has stopped working: its runs failed repeatedly and were given up on, so whatever it did is not happening. The count is AGENTS, not clients and not missed enquiries. Each entry carries the agent name and the reason it stopped, already in plain language',
        // Phase 6: Pricing
        pricing_intro_offer_stuck: 'customers using intro offers but not converting to full price',
        // MVP0: the three journey gaps
        cash_booking_unpaid: 'upcoming appointments that were supposed to be paid for in advance and have not been',
        cash_work_unbilled: 'completed appointments that were never invoiced and never paid for',
        biz_stopped_together:
          'TWO OR MORE parts of the business went quiet in the SAME week while something else kept running. ' +
          'The whole point is that they stopped TOGETHER — say which ones, say which week, and say what carried on, ' +
          'because the contrast is what makes it specific. Do NOT suggest a cause: we know they coincided, not why',
        cash_cancelled_unrefunded: 'cancelled appointments the client paid for where nothing has been given back',
        conv_decline_reason: 'the reason clients gave most often when turning a quote down, and the service it concentrates in',
        ret_cancel_pattern: 'the reason bookings get called off most often, and whether it is the client or the business calling them off',
        cash_income_drop: 'money received over the last four weeks falling well below the four weeks before',
        cash_client_concentration: 'a single client accounting for an outsized share of everything received',
        conv_quote_acceptance_drop: 'the share of answered quotes that were accepted falling against the previous quarter',
        web_mobile_conversion_gap: 'mobile visitors getting in touch far less often than desktop visitors',
        web_page_no_conversions: 'published pages with real traffic that produced no enquiries at all',
        cash_cards_expiring: 'saved client cards that expire within thirty days, so the next charge against them will fail',
        pricing_discount_abuse: 'a large share of what the business takes being charged below its list price',
        ret_reschedule_churn: 'clients who have moved their appointment three or more times, which usually comes before they stop',
        ret_package_ending: 'clients on the last instalment of a multi-part package with nothing booked to follow it',
        ret_client_base_drift: 'the whole client base turning up less, or paying later, than it did, which points at something the business changed rather than at any one client',
        web_link_not_converting: 'shared links that people click and that produced no bookings or enquiries behind any click',
        web_link_dead_destination: 'a link the owner is still sharing whose destination cannot open on anyone else\'s device',
        conv_no_next_step: 'people who had activity but now have nothing scheduled to happen next — no booking, no task, no movement',
        cash_revenue_at_risk: 'money that has been billed or quoted and has not arrived yet — invoices, plan instalments and unanswered quotes together',
        conv_stage_dropoff: 'a stage in the customer journey that people reach and never move past',
        conv_service_rate_drop: 'an entry service converting into paid work less often than it used to',
      };

      const issueType = detection.processParameters?.issue_type as string | undefined;
      let context = detectorDescriptions[detection.detectorId] || 'a business issue';

      if (detection.detectorId === 'cash_payment_issues' && issueType) {
        const issueDescriptions: Record<string, string> = {
          failed: 'failed payment transactions that need retry or follow-up',
          pending: 'pending payments awaiting confirmation (bank transfers, etc.)',
          refunded: 'refunds processed this month',
        };
        context = issueDescriptions[issueType] || context;
      }

      /*
       * `recommendation` is held to a tighter rule than it used to be.
       *
       * It is no longer only a suggestion inside a card. When the weekly
       * verdict's own "do this first" line fails its fact check, the verdict
       * falls back to THIS sentence (`fallbackPriorities`), so a woolly one now
       * reaches the most-read line in the product. The live example that
       * prompted the rule read "publish a special offer OR a discount on
       * upcoming appointments in order to fill your free slots today": two
       * actions, joined by "or", ending in filler.
       */
      const prompt = `You are a business insights assistant for a ${verticalDescriptor}.

Business Context:
- Type: ${businessContext.vertical || 'general business'}${businessContext.sub_vertical ? ` (${businessContext.sub_vertical})` : ''}
- Company size: ${businessContext.company_size || 'solo'}
- Language: ${langName}

Detection details:
- Issue type: ${context}
- Affected items: ${detection.affectedCount}${
        countNoun(detection.affectedEntityType)
          ? ` (these are ${countNoun(detection.affectedEntityType)} — NOT clients, NOT bookings, unless that is the word here)`
          : detection.affectedEntityType
            ? ` (these are ${detection.affectedEntityType}s — NOT clients, NOT bookings, unless that is the word here)`
            : ''
      }
${describeCurrentValue(detection, businessContext.currency)}${describeImpact(detection, businessContext.currency)}${describeComparison(detection)}- Severity: ${detection.severity}
${detection.narrationSubject ? `- Specifically: ${detection.narrationSubject}` : ''}
${hasRealBaseline(detection) ? `- Change from baseline: ${detection.percentChange!.toFixed(0)}%` : ''}
${issueType ? `- Specific issue: ${issueType}` : ''}

TONE & STYLE GUIDELINES:
${verticalConfig.toneGuidelines}

${terminologyInstruction}

WRITING STYLE:
- Use simple, conversational language appropriate for a solo business owner
- Avoid business jargon - explain numbers in plain terms
- Be specific with numbers and concrete actions
- Never use a dash in place of punctuation. No "—", no "–". A comma, a colon or
  a full stop says the same thing and reads as something a person wrote.

THE RECOMMENDATION, the line they act on:
- ONE action. Never two joined by "or" or "and". Choose the one you would do first.
- Start with the verb: send, call, ask, write, add, offer, check.
- Name who or what it is about, using the count above and the thing it counts.
- Under 70 characters. It has to fit on one line.
- Stop when the action is stated. No "in order to…", no "so that you can…",
  no "today" tacked on the end.
- Never: review, consider, monitor, evaluate, analyse, assess, explore,
  strategy, optimise, focus on, keep an eye on, make sure you.

Generate in ${langName} language. Respond with ONLY a JSON object (no markdown, no code blocks):
{
  "title": "A short, impactful title (max 50 chars, include key numbers)",
  "description": "1-2 sentences explaining the issue with specific numbers in plain language",
  "recommendation": "ONE action, starting with a verb, under 70 characters"
}`;

      // The request is built INSIDE the attempt, so a retry on the code
      // default carries the model that actually ran (FR-11, RC-W4).
      const { result: response } = await withModelFallback(settings, (model) =>
        provider.chatCompletion(
          {
            messages: [{ role: 'user' as const, content: prompt }],
            model,
            ...(settings.temperature !== undefined ? { temperature: settings.temperature } : {}),
            max_tokens: 300,
          },
          // Recorded against the business analysed, grouped by THIS business's
          // group for the run — never `ids.runId`, which every business shares.
          buildBosCallContext({
            userId,
            area: 'insights',
            callName: 'insight_content',
            groupId: ids.groupId,
          })
        )
      );

      const content = response.choices[0]?.message?.content?.trim() || '';
      // Remove markdown code blocks if present
      const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const parsed = JSON.parse(jsonStr);

      /*
       * ───────────────────────────────────────────────────────────────────
       * CHECKED BEFORE IT IS STORED, FIELD BY FIELD.
       *
       * Two defects the owner found on their own dashboard, both model
       * output, so neither could have been prevented by a type:
       *
       *   "3 לקוחות שזזו פגישה 3 פעמים או יותר" on a finding whose
       *   `affected_count` is 1. The 3 is `threshold_value`, the policy
       *   constant deciding when to fire, printed as a count of people.
       *
       *   "2 פגישות לא נ invoiced, ₪450 לא התקבלו" — an English participle
       *   welded into a Hebrew prefix. INV-4.
       *
       * Each field is judged alone so one bad sentence costs only itself:
       * a good title survives a title-shaped failure in the description.
       * Rejection falls back to the same translated template an LLM outage
       * already falls back to, which is duller and true.
       * ───────────────────────────────────────────────────────────────────
       */
      const vetted = (field: 'title' | 'description' | 'recommendation', value: unknown) => {
        const text = typeof value === 'string' ? value : '';
        if (text.trim() === '') return null;

        const verdict = verifyCardText({
          text,
          language: businessContext.language,
          insight: {
            affected_count: detection.affectedCount,
            current_value: detection.currentValue,
            estimated_impact_usd: detection.estimatedImpactUsd,
            percent_change: detection.percentChange,
            /* So a count of PEOPLE cannot be written as a count of invoices. */
            affected_entity_type: detection.affectedEntityType,
          },
        });

        if (verdict.ok) return text;

        logger.warn(
          {
            detectorId: detection.detectorId,
            language: businessContext.language,
            field,
            reason: verdict.reason,
          },
          'Generated card text refused; falling back to the template for this field'
        );
        return null;
      };

      return {
        title:
          vetted('title', parsed.title) ??
          this.generateTitle(detection, businessContext.language, businessContext.currency),
        description:
          vetted('description', parsed.description) ??
          this.generateDescription(detection, businessContext.language, businessContext.currency),
        recommendation:
          vetted('recommendation', parsed.recommendation) ??
          this.generateRecommendation(detection, businessContext.language, businessContext.currency),
      };
    } catch (error) {
      // Logged at error, not warn: this is the difference between an insight
      // written for this business and a filled-in template, and it was
      // previously indistinguishable from normal operation. The language is
      // included because the first question asked of a wrong-language insight
      // is which language generation actually used.
      //
      // The templates below are fully translated, so the fallback still lands
      // in the user's language — it just loses the personalised phrasing.
      logger.error(
        {
          err: error,
          detectorId: detection.detectorId,
          language: businessContext.language,
          vertical: businessContext.vertical,
        },
        'LLM insight generation failed — falling back to templates'
      );
      return {
        title: this.generateTitle(detection, businessContext.language, businessContext.currency),
        description: this.generateDescription(detection, businessContext.language, businessContext.currency),
        recommendation: this.generateRecommendation(detection, businessContext.language, businessContext.currency),
      };
    }
  }

  /**
   * Create multiple insights from prioritized results
   */
  async createBatch(
    userId: string,
    insights: PrioritizedInsight[],
    ids: InsightRunIds,
    /** See `CreateInsightParams.forceRestate`. */
    forceRestate = false
  ): Promise<RepositoryResult<Insight[]>> {
    try {
      const results: Insight[] = [];

      for (const insight of insights) {
        const result = await this.create({
          userId,
          detection: insight.detection,
          priorityScore: insight.score,
          runId: ids.runId,
          groupId: ids.groupId,
          forceRestate,
        });

        if (result.data) {
          results.push(result.data);
        }
      }

      return { data: results, error: null };
    } catch (error) {
      logger.error({ err: error }, 'Failed to create insight batch');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get insight by ID
   */
  async findById(id: string, userId: string): Promise<RepositoryResult<Insight>> {
    try {
      const { data, error } = await this.supabase
        .from('insights')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * The titles of some of this owner's insights, by id, in one read
   * (learning loop Phase B, B-6: the hidden list's fallback label).
   *
   * User-scoped on purpose (tenant-isolation-guard): the ids come from the
   * owner's quiet-state rows, whose `insight_id` foreign key proves only that
   * an insight exists, not whose it is. An id that is not hers simply returns
   * nothing, so another business's title can never reach this owner.
   *
   * `id, title` only. An empty id list reads nothing.
   */
  async findTitlesByIds(
    userId: string,
    ids: string[]
  ): Promise<RepositoryResult<Array<{ id: string; title: string | null }>>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return { data: [], error: null };

    try {
      const { data, error } = await this.supabase
        .from('insights')
        .select('id, title')
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .in('id', unique)
        .limit(unique.length);

      if (error) throw error;
      return { data: (data ?? []) as Array<{ id: string; title: string | null }>, error: null };
    } catch (error) {
      logger.error({ err: error, userId, idCount: unique.length }, 'Failed to read insight titles');
      return { data: null, error: error as Error };
    }
  }

/**
 * Get active insights for a user, plus the ones that have just resolved.
 *
 * Resolved rows are included deliberately. An insight that disappears the
 * instant its condition clears leaves the owner with a card they half remember
 * and no idea what happened to it — and the platform loses the one chance it
 * has to say "that sorted itself out", which is the most reassuring thing an
 * advisor ever gets to report. They carry `resolved_at`, and the dashboard
 * renders them read-only.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `viewed` IS OPEN. READING SOMETHING IS NOT DEALING WITH IT.
 *
 * This asked for `status = 'new'` alone, and the advisor card marks whatever it
 * is showing as `viewed` the moment it shows it. So an insight disappeared from
 * the dashboard the first time the owner laid eyes on it, for good: nothing
 * resets the status, and the re-detection path finds the row by
 * `('new','viewed')` and updates it in place. On the account this was found
 * from, a card reporting a genuinely broken booking link had already gone.
 *
 * Only a person can close an insight — dismiss, snooze, act — or the world can,
 * by the condition clearing. `new` and `viewed` are both "open, still true",
 * which is exactly how `resolveStaleInsights` and the partial index in
 * 20260917_insight_resolution.sql already treat them. This was the odd one out.
 * ─────────────────────────────────────────────────────────────────────────────
 */
  async findActive(
    userId: string,
    limit: number = 10
  ): Promise<RepositoryResult<Insight[]>> {
    try {
      const now = new Date().toISOString();
      const resolvedSince = new Date(Date.now() - RESOLVED_VISIBLE_HOURS * 3_600_000).toISOString();

      const [openResult, resolvedResult, automatedResult] = await Promise.all([
        this.supabase
          .from('insights')
          .select('*')
          .eq('user_id', userId)
          .in('status', OPEN_STATUSES)
          .or(`snoozed_until.is.null,snoozed_until.lt.${now}`)
          .order('priority_score', { ascending: false })
          .limit(limit),
        this.supabase
          .from('insights')
          .select('*')
          .eq('user_id', userId)
          .eq('status', 'resolved')
          .gte('resolved_at', resolvedSince)
          .order('resolved_at', { ascending: false })
          .limit(limit),
        /*
         * ─────────────────────────────────────────────────────────────────
         * WORK HANDED TO AN AGENT IS STILL WORK, AND THE CARD MUST SURVIVE.
         *
         * Reported by the owner: "I activated the chaser or agent and I do
         * not see it in the list of cards."
         *
         * Pressing "handle this for me" installs the agent and moves the
         * insight to `automated`. That status is in neither `OPEN_STATUSES`
         * nor the resolved half, so the card simply left the deck — at the
         * exact moment it finally had something worth saying. On the
         * reporting account `crm_cold_leads` vanished the second its agent
         * was installed, which is how this was found.
         *
         * It is not resolved: the leads are still cold and the agent has not
         * finished. It is not pending either: nothing is being asked of the
         * owner. It is the hand-off, and `gaps/coverage.ts` is explicit that
         * the hand-off must never be silent in either direction, because
         * nobody ever discovers a silence.
         *
         * No time window, unlike the resolved half. A resolved card is a
         * closing receipt and fades after a day; an automated one describes
         * something STILL HAPPENING, and hiding it after a day would put the
         * owner back to not knowing whether anything is running.
         * ─────────────────────────────────────────────────────────────────
         */
        this.supabase
          .from('insights')
          .select('*')
          .eq('user_id', userId)
          .eq('status', 'automated')
          .order('updated_at', { ascending: false })
          .limit(limit),
      ]);

      if (openResult.error) throw openResult.error;

      /*
       * A failure on the resolved half is not fatal.
       *
       * Until 20260917_insight_resolution.sql is applied there is no
       * `resolved_at` column, and PostgREST rejects the whole select for one
       * unknown name. Degrading to the open insights alone keeps the advisor
       * working through the window between deploy and migration, which this
       * repository has been caught out by before.
       */
      if (resolvedResult.error) {
        logger.warn(
          { err: resolvedResult.error, userId },
          'Could not read resolved insights; showing open ones only'
        );
        {
          const open = this.withoutDuplicates(openResult.data || [], userId);
          return {
            data: [...open, ...this.automatedWithoutOpenTwin(automatedResult.data || [], open)],
            error: null,
          };
        }
      }

      if (automatedResult.error) {
        /* Same degradation as the resolved half: one bucket must not sink the page. */
        logger.warn(
          { err: automatedResult.error, userId },
          'Could not read insights handed to agents; showing the rest'
        );
      }

      /*
       * Deduplicated across the OPEN set only.
       *
       * A resolved card is a record of something that got dealt with, so it is
       * not competing for the owner's attention with the open one beside it —
       * and hiding it would erase the history the carousel carries it for.
       */
      return {
        data: (() => {
          const open = this.withoutDuplicates(openResult.data || [], userId);
          return [
            ...open,
            /* Being worked on now, before the ones that are finished. */
            ...this.automatedWithoutOpenTwin(automatedResult.data || [], open),
            ...(resolvedResult.data || []),
          ];
        })(),
        error: null,
      };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * One card per problem, where two detectors found the same one.
   *
   * Applied at the READ rather than in the detectors: a detector that had to
   * know about the other forty-three would couple them all together, and
   * whichever ran first would win by accident. Here the precedence is declared
   * in `OVERLAP_GROUPS` and the same two cards resolve the same way every day.
   *
   * Logged when it fires. A card that never appears is a loss nobody can see,
   * so the one record that it was a deliberate choice is this line.
   */
  private withoutDuplicates(insights: Insight[], userId: string): Insight[] {
    const { kept, suppressed } = dedupeOverlapping(insights);

    if (suppressed.length > 0) {
      logger.info(
        { userId, suppressed },
        'Hid insights already covered by a more specific card'
      );
    }

    return kept;
  }

  /**
   * Get insights by status
   */
  async findByStatus(
    userId: string,
    status: InsightStatus,
    limit: number = 50
  ): Promise<RepositoryResult<Insight[]>> {
    try {
      const { data, error } = await this.supabase
        .from('insights')
        .select('*')
        .eq('user_id', userId)
        .eq('status', status)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update insight status
   */
  async updateStatus(
    id: string,
    userId: string,
    status: InsightStatus,
    additionalFields?: Partial<Insight>
  ): Promise<RepositoryResult<Insight>> {
    try {
      const updateData: Record<string, unknown> = {
        status,
        ...additionalFields,
      };

      // Set timestamp fields based on status
      if (status === 'dismissed') {
        updateData.dismissed_at = new Date().toISOString();
      } else if (status === 'acted') {
        updateData.acted_at = new Date().toISOString();
      }

      const { data, error } = await this.supabase
        .from('insights')
        .update(updateData)
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      // Log to history
      await this.logHistory(userId, id, status as InsightHistoryEntry['action'], data);

      /*
       * ───────────────────────────────────────────────────────────────────────
       * HOW BIG THE PROBLEM WAS AT THIS MOMENT — the outcome loop's baseline.
       *
       * The sweeps at 30 and 90 days compared against `current_value`, the
       * figure from the night the card fired. An owner acting four days later
       * has moved a different number, and the bias has a direction: overdue
       * sets GROW while they sit, so measuring from the earlier, lower figure
       * makes acting look less effective than it was. See `gapAtAction`.
       *
       * Awaited inside its own try/catch, not fired and forgotten. An
       * un-awaited promise in a serverless handler that returns immediately is
       * how payment reactions were silently dropped (D12), and a failure here
       * must not fail the owner's click either — so it is awaited AND it cannot
       * throw out of this method.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (status === 'acted' || status === 'dismissed') {
        try {
          const reading = await measureGapAtAction(
            this.supabase,
            userId,
            (data as Insight).detector_id,
            new Date((data as Insight).acted_at ?? (data as Insight).dismissed_at ?? Date.now())
          );

          if (reading) {
            const existing =
              ((data as Insight).process_parameters as Record<string, unknown> | null) ?? {};

            await this.supabase
              .from('insights')
              .update({
                process_parameters: { ...existing, [GAP_AT_ACTION_KEY]: reading },
              })
              .eq('id', id)
              .eq('user_id', userId);
          }
        } catch (err) {
          logger.warn(
            { err, userId, insightId: id },
            'Could not record the gap size at action time; the sweep will fall back'
          );
        }
      }

      logger.info({ userId, insightId: id, status }, 'Insight status updated');

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error }, 'Failed to update insight status');
      return { data: null, error: error as Error };
    }
  }

  /**
   * How many of the operational automations (the switch-style chasers) are on
   * AND able to act. The same set the team card (YourStaffCard) shows as Rule
   * duties: the gaps route sends only the chasers that apply to the business.
   *
   * Reads the profile once. Only the ones actually switched on are then asked
   * whether they could do anything, so a business that has enabled nothing pays
   * for a single row and no further queries.
   *
   * Never throws: this feeds a journey node on the dashboard, and an
   * unreadable profile should cost the number, not the page. Unreadable reports
   * zero, which understates rather than invents.
   */
  private async countOperationalAutomations(userId: string): Promise<number> {
    try {
      const columns = OPERATIONAL_AUTOMATIONS.map(a => a.column).join(', ');

      const { data, error } = await this.supabase
        .from('business_profiles')
        .select(columns)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;

      const approvals = (data ?? {}) as unknown as Record<string, unknown>;
      const enabled = OPERATIONAL_AUTOMATIONS.filter(a => Boolean(approvals[a.column]));

      if (enabled.length === 0) return 0;

      const verdicts = await Promise.all(
        enabled.map(automation => automationApplies(userId, automation))
      );

      return verdicts.filter(Boolean).length;
    } catch (error) {
      logger.warn({ err: error, userId }, 'Could not count operational automations; reporting none running');
      return 0;
    }
  }

  /**
   * The automations that are AGENTS rather than switches.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A THIRD PLACE AN AUTOMATION CAN LIVE, AND THE NODE WAS BLIND TO IT.
   *
   * `countOperationalAutomations` above fixed the second (the boolean columns
   * on `business_profiles`) and left the third untouched. Since then the
   * platform grew two more populations of standing work, and both are rows in
   * `agents`:
   *
   *   business-os-automation   a predefined automation agent the owner
   *                            installed from the catalogue — chase the
   *                            overdue tail, rebook quiet clients, win back
   *                            lapsed ones. Scheduled, and it runs itself.
   *
   *   inbox-enquiries          the mailbox channel, reading the owner's mail
   *                            every few minutes and filing each sender as a
   *                            lead.
   *
   * Both are exactly what the node's name claims — work the platform does
   * while nobody is watching — and neither reached the count. An owner with
   * the Gmail channel running saw a number that did not include it.
   *
   * STATUS, NOT EXISTENCE. `status = 'active'` is what both pause paths clear
   * (`agentRepository.pause`), so a paused automation stops counting the moment
   * it is paused — the same rule `is_active` enforces for `insight_automations`
   * and `automationApplies` for the switches. The milestone is not disturbed by
   * that: `firstAutomationAt` records the handover and stays set.
   *
   * Counted ALONGSIDE the operational switches rather than deduped against
   * them. An automation agent with `worksAlongside` set (the overdue chaser is
   * the case) works the tail the deterministic chaser leaves behind: two
   * separate things running, and the owner has switched on two.
   * ───────────────────────────────────────────────────────────────────────────
   *
   * Never throws, for the same reason as the method above: an unreadable table
   * should cost the number, not the page.
   */
  private async countAgentAutomations(userId: string): Promise<number> {
    try {
      const { count, error } = await this.supabase
        .from('agents')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('status', 'active')
        .is('deleted_at', null)
        /* `overlaps`, not `contains`: either tag qualifies, and one query
           answers for both populations. */
        .overlaps('tags', [AUTOMATION_AGENT_TAG, INBOX_CHANNEL_TAG]);

      if (error) throw error;

      return count ?? 0;
    } catch (error) {
      logger.warn(
        { err: error, userId },
        'Could not count agent-backed automations; reporting none running'
      );
      return 0;
    }
  }

  /**
   * Mark insight as surfaced (shown to user)
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Read, then write. Not an RPC.
   *
   * This used to assign a query builder as a column value —
   * `surface_count: this.supabase.rpc('increment_surface_count', …)` — which is
   * not an increment and never was. `increment_surface_count` does not exist in
   * the database, so the whole update failed on every call and the code fell
   * into a fallback that did the read-then-write properly. The fast path had
   * never once worked.
   *
   * The same shape was found and removed from `SmartLinkRepository.markConversion`
   * the day before this. If a third turns up, it is worth grepping for
   * `: this.supabase.rpc(` across the repositories.
   *
   * A read-then-write can lose a concurrent increment. That is accepted here:
   * this counts how many times a card has been shown to one person on one
   * dashboard, and two simultaneous loads of the same insight by the same owner
   * is not a case worth a stored procedure.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async markSurfaced(id: string, userId: string): Promise<RepositoryResult<Insight>> {
    try {
      const { data: current, error: readError } = await this.supabase
        .from('insights')
        .select('surface_count, last_surfaced_at')
        .eq('id', id)
        .eq('user_id', userId)
        .single();

      if (readError) throw readError;

      const now = Date.now();
      const counts = isNewShowing(current?.last_surfaced_at, now);

      const { data, error } = await this.supabase
        .from('insights')
        .update({
          /* Always stamped: it answers "when did they last see it". */
          last_surfaced_at: new Date(now).toISOString(),
          /* Only incremented when this is a new showing — see SURFACE_DEBOUNCE_MS. */
          ...(counts ? { surface_count: (current?.surface_count || 0) + 1 } : {}),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, insightId: id }, 'Failed to mark insight surfaced');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Mark a page of insights as surfaced in one go.
   *
   * ⚠️ THIS NO LONGER DRIVES COOLDOWNS. The header here used to say it was
   * "what makes detector cooldowns mean anything", because `isOnCooldown` read
   * `last_surfaced_at`. It does not: both `BaseDetector.isOnCooldown` and
   * `InsightPrioritizer.applyCooldowns` now measure from `detected_at`, through
   * the one shared `mayRaiseAgain` rule. That column had caused the same bug
   * twice in opposite directions — once null, letting a weekly detector re-fire
   * every fifteen minutes; once stamped, freezing a card the owner had looked
   * at — which is the argument for it not deciding anything.
   *
   * What it does now is record impressions, debounced, so the figure means
   * something. See SURFACE_DEBOUNCE_MS.
   *
   * Rows are grouped so the page is written in one or two statements rather than
   * one per insight. A concurrent view can lose an increment, which is accepted:
   * this counts how often one person was shown one card.
   */
  async markManySurfaced(
    insights: Array<{ id: string; surface_count?: number | null; last_surfaced_at?: string | null }>,
    userId: string
  ): Promise<RepositoryResult<number>> {
    if (insights.length === 0) return { data: 0, error: null };

    try {
      const now = Date.now();
      const surfacedAt = new Date(now).toISOString();

      /*
       * Split before grouping: a card shown twice inside the window gets its
       * stamp refreshed and its count left alone, so the two sets are written
       * with different update bodies.
       */
      const counting = insights.filter(i => isNewShowing(i.last_surfaced_at, now));
      const stampOnly = insights.filter(i => !isNewShowing(i.last_surfaced_at, now));

      if (stampOnly.length > 0) {
        const { error } = await this.supabase
          .from('insights')
          .update({ last_surfaced_at: surfacedAt })
          .in('id', stampOnly.map(i => i.id))
          .eq('user_id', userId);

        if (error) throw error;
      }

      const idsByCount = new Map<number, string[]>();
      for (const insight of counting) {
        const count = insight.surface_count ?? 0;
        idsByCount.set(count, [...(idsByCount.get(count) || []), insight.id]);
      }

      for (const [count, ids] of idsByCount) {
        const { error } = await this.supabase
          .from('insights')
          .update({ last_surfaced_at: surfacedAt, surface_count: count + 1 })
          .in('id', ids)
          .eq('user_id', userId);

        if (error) throw error;
      }

      return { data: insights.length, error: null };
    } catch (error) {
      logger.error({ err: error, userId, count: insights.length }, 'Failed to mark insights surfaced');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Snooze an insight
   */
  async snooze(
    id: string,
    userId: string,
    until: Date
  ): Promise<RepositoryResult<Insight>> {
    return this.updateStatus(id, userId, 'snoozed', {
      snoozed_until: until.toISOString(),
    });
  }

  /**
   * Dismiss an insight
   */
  async dismiss(
    id: string,
    userId: string,
    reason?: string
  ): Promise<RepositoryResult<Insight>> {
    return this.updateStatus(id, userId, 'dismissed', {
      dismiss_reason: reason,
    });
  }

  /**
   * Mark insight as acted upon
   */
  async markActed(
    id: string,
    userId: string,
    executionId?: string
  ): Promise<RepositoryResult<Insight>> {
    return this.updateStatus(id, userId, 'acted', {
      action_execution_id: executionId,
    });
  }

  /**
   * Close every open insight whose condition no longer holds.
   *
   * Called at the end of a detection run, which is the one moment the platform
   * knows the full answer: every detector has just been asked, so a detector
   * absent from `firedDetectorIds` either found nothing or no longer exists.
   * Both mean the same thing to the owner — whatever this card was about is not
   * true any more.
   *
   * This closes two failures with one sweep:
   *
   *   the world moved   an invoice was paid, a lead booked, a page was fixed
   *   the code moved    a detector was deleted and its rows outlived it
   *
   * Snoozed insights are left alone. A snooze is a person saying "not now", and
   * resolving it underneath them would answer a question they asked to be asked
   * again later.
   *
   * Returns how many were closed, so the cron can report it rather than sweep
   * silently.
   */
  async resolveStaleInsights(
    userId: string,
    firedDetectorIds: string[]
  ): Promise<RepositoryResult<number>> {
    try {
      const { data: open, error: readError } = await this.supabase
        .from('insights')
        .select('id, detector_id, status, snoozed_until')
        .eq('user_id', userId)
        .in('status', OPEN_STATUSES);

      if (readError) throw readError;

      const fired = new Set(firedDetectorIds);
      const now = Date.now();

      /*
       * A SNOOZE THAT HAS NOT RUN OUT IS A PERSON SAYING "NOT NOW".
       *
       * `snoozed` joined OPEN_STATUSES so that `create` updates the row instead
       * of inserting a sibling beside it, and so the row can eventually close at
       * all. The cost is that the sweep can now see it, and closing a card the
       * owner deliberately put off until Friday would answer them on their
       * behalf.
       *
       * So a live snooze is protected and an EXPIRED one is swept like anything
       * else: the finding came back, the detector did not confirm it, it closes.
       * An unparseable stamp is treated as protection, because the one thing
       * worse than a card that lingers is a card dismissed by a parse failure.
       */
      const snoozeStillRunning = (row: { status?: string | null; snoozed_until?: string | null }) => {
        if (row.status !== 'snoozed') return false;
        if (!row.snoozed_until) return true;
        const until = new Date(row.snoozed_until).getTime();
        return Number.isNaN(until) ? true : until > now;
      };

      const stale = (open ?? []).filter(
        row => !fired.has(String(row.detector_id)) && !snoozeStillRunning(row)
      );

      if (stale.length === 0) return { data: 0, error: null };

      const { error: writeError } = await this.supabase
        .from('insights')
        .update({
          status: 'resolved',
          resolved_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .in('id', stale.map(row => row.id))
        // Scoped again on the write: the ids came from this user's own read,
        // and a filter that is cheap to repeat is worth repeating on a
        // service-role update.
        .eq('user_id', userId);

      if (writeError) throw writeError;

      logger.info(
        { userId, resolved: stale.length, detectors: [...new Set(stale.map(r => r.detector_id))] },
        'Closed insights whose condition no longer holds'
      );
      return { data: stale.length, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to resolve stale insights');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Open insights that name this record among the ones they are about.
   *
   * For `recheckInsightsForEntity`: when a task is completed (or any record a
   * card names changes), the cards about it are the ones worth asking again.
   * A live snooze is left out, for the reason `resolveStaleInsights` gives.
   */
  async openInsightsNaming(
    userId: string,
    entityId: string
  ): Promise<RepositoryResult<Array<{ id: string; detector_id: string }>>> {
    try {
      const { data, error } = await this.supabase
        .from('insights')
        .select('id, detector_id, status, snoozed_until')
        .eq('user_id', userId)
        .in('status', OPEN_STATUSES)
        .contains('affected_entity_ids', [entityId]);

      if (error) throw error;

      const now = Date.now();
      const rows = (data ?? []).filter(row => {
        if (row.status !== 'snoozed') return true;
        if (!row.snoozed_until) return false;
        const until = new Date(row.snoozed_until).getTime();
        return !Number.isNaN(until) && until <= now;
      });
      return {
        data: rows.map(row => ({ id: String(row.id), detector_id: String(row.detector_id) })),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to read insights naming a record');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Close these insights: their detector, asked again just now, no longer
   * finds anything. The same write `resolveStaleInsights` makes, for a known
   * set of ids rather than a whole run.
   */
  async resolveByIds(userId: string, ids: string[]): Promise<RepositoryResult<number>> {
    if (ids.length === 0) return { data: 0, error: null };
    try {
      const at = new Date().toISOString();
      const { error } = await this.supabase
        .from('insights')
        .update({ status: 'resolved', resolved_at: at, updated_at: at })
        .in('id', ids)
        .eq('user_id', userId)
        .in('status', OPEN_STATUSES);

      if (error) throw error;
      return { data: ids.length, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to resolve insights by id');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Mark an insight as handed to a standing automation.
   */
  async markAutomated(id: string, userId: string): Promise<RepositoryResult<Insight>> {
    return this.updateStatus(id, userId, 'automated');
  }

  /**
   * Turn an insight into a standing rule.
   *
   * The row is what `AutomationManager.runDueAutomations` drains and what the
   * journey's "working on its own" count reads, so creating it is the whole of
   * turning an automation on. The API used to answer "coming in Phase 4" with
   * success: true, which showed the owner an automation that did not exist.
   *
   * `created_from_insight_id` keeps the provenance: months later, "why is the
   * platform emailing my clients" has an answer.
   */
  async createAutomation(input: {
    userId: string;
    detectorId: string;
    processId: string;
    parameters?: Record<string, unknown>;
    insightId?: string;
  }): Promise<RepositoryResult<{ id: string }>> {
    try {
      const { data, error } = await this.supabase
        .from('insight_automations')
        .insert({
          user_id: input.userId,
          detector_id: input.detectorId,
          kernel_process_id: input.processId,
          process_parameters: input.parameters ?? {},
          trigger_condition: {},
          is_active: true,
          /*
           * Checked on the same cadence as the drain that follows it. Left to
           * the column default would mean the owner turns something on and
           * nothing happens for however long that default is.
           */
          check_interval_minutes: 60,
          created_from_insight_id: input.insightId ?? null,
        })
        .select('id')
        .single();

      if (error) throw error;

      logger.info(
        { userId: input.userId, detectorId: input.detectorId, processId: input.processId },
        'Standing automation created'
      );
      return { data: { id: data.id as string }, error: null };
    } catch (error) {
      logger.error(
        { err: error, userId: input.userId, detectorId: input.detectorId },
        'Failed to create the standing automation'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Log insight interaction to history.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * DELEGATES TO THE ONE WRITER (learning loop Phase A, slice 1, A0-R9).
   *
   * This inserted into `owner_insight_history` itself, inside a try/catch that
   * could never fire for a database error: supabase-js returns `{ error }`
   * rather than throwing, so a rejected insert vanished and the learning signal
   * had holes nobody could see. `OwnerReactionRepository.logInsightAction` now
   * checks the error, logs it once with `{ err }` and returns it here.
   *
   * Still awaited by `updateStatus`, and still unable to throw: the owner's
   * click must never fail because history did not record (SA, SR-4), and an
   * un-awaited write can be dropped when the serverless function freezes after
   * the response. No second log line here on failure: the repository's is the
   * one (the A0-R9 acceptance test counts them).
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async logHistory(
    userId: string,
    insightId: string,
    action: InsightHistoryEntry['action'],
    insight: Insight
  ): Promise<RepositoryResult<true>> {
    // Calculate time to action if applicable
    let timeToAction: number | undefined;
    if (insight.last_surfaced_at && (action === 'acted' || action === 'dismissed')) {
      const surfacedAt = new Date(insight.last_surfaced_at);
      timeToAction = Math.round((Date.now() - surfacedAt.getTime()) / 1000);
    }

    return new OwnerReactionRepository(this.supabase).logInsightAction({
      userId,
      insightId,
      action,
      detectorId: insight.detector_id,
      category: insight.category,
      severity: insight.severity,
      timeToActionSeconds: timeToAction,
    });
  }

  /**
   * Generate a human-readable title for the insight (localized fallback)
   */
  private generateTitle(detection: DetectionResult, language: string = 'en', currency: string = 'USD'): string {
    const issueType = detection.processParameters?.issue_type as string | undefined;
    const count = detection.affectedCount || 0;
    const value = detection.currentValue || 0;
    const impact = detection.estimatedImpactUsd || 0;
    const rawPctChange = typeof detection.percentChange === 'number' ? detection.percentChange : parseFloat(String(detection.percentChange)) || 0;
    const pctChange = Math.abs(rawPctChange).toFixed(0);
    /* See the description builder: a landing page and a home page get named. */
    const titlePageKind = (detection.processParameters?.page_kind as string) || 'mixed';

    // Hebrew titles
    if (language === 'he') {
      const hebrewTitles: Record<string, string> = {
        sys_automation_unadopted: (() => {
          const job = this.automationTitle(detection.processParameters?.lead_automation, 'he');
          return job
            ? `אני יכול לקחת על עצמי: ${job}`
            : `${count === 1 ? 'דבר אחד שאפשר לטפל בו אוטומטית' : `${count} דברים שאפשר לטפל בהם אוטומטית`}`;
        })(),
        toil_manual_booking_entry: `דף ההזמנות שלך יכול לעשות יותר מזה`,
        cash_ar_overdue: `${count === 1 ? 'חשבונית אחת שלא שולמה' : `${count} חשבוניות שלא שולמו`} - ${formatMoney(value, currency)}`,
        cash_booking_unpaid: `${count === 1 ? 'פגישה אחת שטרם שולמה' : `${count} פגישות שטרם שולמו`} - ${formatMoney(impact, currency)}`,
        cash_work_unbilled: `${count === 1 ? 'פגישה אחת שהסתיימה ולא חויבה' : `${count} פגישות שהסתיימו ולא חויבו`} - ${formatMoney(impact, currency)}`,
        biz_stopped_together: `${count === 1 ? 'חלק אחד בעסק נעצר' : `${count} חלקים בעסק נעצרו`} באותו שבוע`,
        cash_cancelled_unrefunded: `${formatMoney(impact, currency)} אצלך על ${count === 1 ? 'פגישה אחת שבוטלה' : `${count} פגישות שבוטלו`}`,
        conv_decline_reason: `${count === 1 ? 'הצעת מחיר אחת נדחתה' : `${count} הצעות מחיר נדחו`} מאותה סיבה`,
        ret_cancel_pattern: `${count === 1 ? 'ביטול אחד חוזר' : `${count} ביטולים חוזרים`} על אותה סיבה`,
        cash_income_drop: `ההכנסות ירדו - ${formatMoney(impact, currency)}`,
        cash_client_concentration: `לקוח אחד מהווה חלק גדול מההכנסה - ${formatMoney(impact, currency)}`,
        conv_quote_acceptance_drop: `פחות הצעות מחיר מאושרות - ${formatMoney(impact, currency)}`,
        web_mobile_conversion_gap: `פחות פניות ממכשירים ניידים`,
        web_page_no_conversions: titlePageKind === 'landing'
          ? `${count} דפי נחיתה עם תנועה וללא פניות`
          : titlePageKind === 'homepage'
            ? `דף הבית מקבל תנועה ולא מביא פניות`
            : `${count === 1 ? 'עמוד אחד עם תנועה וללא פניות' : `${count} עמודים עם תנועה וללא פניות`}`,
        cash_cards_expiring: `${count === 1 ? 'כרטיס אחד עומד' : `${count} כרטיסים עומדים`} לפוג`,
        pricing_discount_abuse: `חלק גדול מההכנסות מגיע בהנחה`,
        ret_reschedule_churn: `${count === 1 ? 'לקוח אחד דוחה פגישות שוב ושוב' : `${count} לקוחות שדוחים פגישות שוב ושוב`}`,
        ret_package_ending: `${count === 1 ? 'לקוח אחד מסיים' : `${count} לקוחות מסיימים`} חבילה`,
        ret_client_base_drift: `כל בסיס הלקוחות השתנה, ${count === 1 ? 'לקוח אחד' : `${count} לקוחות`}`,
        web_link_not_converting: `${count === 1 ? 'קישור אחד שנלחץ ולא מביא' : `${count} קישורים שנלחצים ולא מביאים`} כלום`,
        web_link_dead_destination: `${count === 1 ? 'קישור אחד ששיתפת לא נפתח' : `${count} קישורים ששיתפת לא נפתחים`}`,
        conv_no_next_step: `${count === 1 ? 'אדם אחד בלי המשך' : `${count} אנשים בלי המשך`}`,
        cash_revenue_at_risk: `${formatMoney(impact, currency)} ממתינים בפייפליין`,
        conv_stage_dropoff: `${count === 1 ? 'אדם אחד נתקע' : `${count} אנשים נתקעו`} באותו שלב`,
        conv_service_rate_drop: `שיעור ההמרה ירד ב-${Math.abs(Number(pctChange))} נקודות`,
        cash_payment_issues: this.getPaymentIssueTitleHe(issueType, detection, currency),
        ret_no_show_spike: `עלייה של ${pctChange}% באי-הגעות`,
        sales_stalled: `${count === 1 ? 'פנייה אחת ממתינה' : `${count} פניות ממתינות`} לתגובה`,
        sales_reply_slow: `זמן תגובה איטי ב-${pctChange}%`,
        ops_utilization_low: `היומן מלא רק ב-${value.toFixed(0)}%`,
        crm_cold_leads: `${count === 1 ? 'ליד קר אחד דורש טיפול' : `${count} לידים קרים דורשים טיפול`}`,
        acq_traffic_drop: `ירידה של ${pctChange}% בתנועה לאתר`,
        acq_low_conversion: `שיעור המרה נמוך: ${value.toFixed(1)}%`,
        ret_cancellation_spike: `עלייה של ${pctChange}% בביטולים`,
        conv_pipeline_stuck: `${count === 1 ? 'איש קשר אחד תקוע' : `${count} אנשי קשר תקועים`} בפייפליין`,
        conv_followup_overdue: `${count === 1 ? 'מעקב אחד באיחור' : `${count} מעקבים באיחור`}`,
        conv_source_underperform: `מקור לידים בביצועים נמוכים`,
        conv_abandoned_bookings: `לקוחות שבחרו מועד והגיעו לתשלום בלי להשלים`,
        crm_engagement_decay: `${count === 1 ? 'לקוח אחד הפך שקט' : `${count} לקוחות הפכו שקטים`}`,
        ret_repeat_booking_low: `רק ${(100 - value).toFixed(0)}% מהלקוחות חוזרים`,
        ops_last_minute_cancels: `${count === 1 ? 'ביטול אחד ברגע האחרון' : `${count} ביטולים ברגע האחרון`}`,
        ops_service_performance: `${count === 1 ? 'שירות אחד בביצועים נמוכים' : `${count} שירותים בביצועים נמוכים`}`,
        ops_peak_unutilized: `שעות השיא ${(100 - value).toFixed(0)}% ריקות`,
        web_missing_cta: `${count === 1 ? 'עמוד אחד ללא קריאה לפעולה' : `${count} עמודים ללא קריאה לפעולה`}`,
        web_incomplete_content: `${count === 1 ? 'אזור תוכן אחד לא שלם' : `${count} אזורי תוכן לא שלמים`}`,
        cash_ar_aging: `${formatMoney(impact, currency)} בחשבוניות מזדקנות (60+ יום)`,
        cash_refund_pattern: `שיעור החזרים של ${value.toFixed(1)}%`,
        cash_payout_blocked: `העברות Stripe חסומות`,
        agents_stopped: (() => {
          const only = this.loneStoppedAgent(detection);
          return only
            ? `${only} הפסיק לעבוד`
            : `${count === 1 ? 'סוכן אחד הפסיק לעבוד' : `${count} סוכנים הפסיקו לעבוד`}`;
        })(),
        pricing_intro_offer_stuck: `רק ${value.toFixed(0)}% ממבצעי היכרות הומרו`,
      };
      return hebrewTitles[detection.detectorId] || `${count} בעיות זוהו`;
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * SPANISH: A LOOKUP, NOT A BRANCH.
     *
     * The tables here carry English and Hebrew, so a Spanish-speaking owner has
     * always read the English one. Opening a Spanish BRANCH would make that
     * worse rather than better: every detector with no Spanish entry would fall
     * to a Spanish generic, and "2 problemas detectados" says strictly less
     * than the English sentence it replaced.
     *
     * So Spanish is consulted and then falls THROUGH. Spanish where it exists,
     * English where it does not, which is exactly what is on screen today.
     * The same shape is used for the description and the recommendation.
     * ─────────────────────────────────────────────────────────────────────────
     */
    if (language === 'es') {
      const spanishTitles: Record<string, string> = {
        agents_stopped: (() => {
          const only = this.loneStoppedAgent(detection);
          return only ? `${only} ha dejado de funcionar` : `${count} agentes han dejado de funcionar`;
        })(),
      };

      const spanish = spanishTitles[detection.detectorId];
      if (spanish) return spanish;
    }

    // English titles (default)
    const titles: Record<string, string> = {
      sys_automation_unadopted: (() => {
        const job = this.automationTitle(detection.processParameters?.lead_automation, 'en');
        return job ? `I Can Take Over ${job}` : `${count} Thing${count === 1 ? '' : 's'} I Could Handle For You`;
      })(),
      toil_manual_booking_entry: `Your Booking Page Could Be Doing More Of This`,
      cash_ar_overdue: `${formatMoney(value, currency)} in Overdue Invoices`,
      cash_booking_unpaid: `${count} Appointment${count === 1 ? '' : 's'} Not Paid For`,
      cash_work_unbilled: `${count} Completed Session${count === 1 ? '' : 's'} Never Billed`,
      biz_stopped_together: `${count} Part${count === 1 ? '' : 's'} Of The Business Stopped In The Same Week`,
      cash_cancelled_unrefunded: `${formatMoney(impact, currency)} Held On ${count} Cancelled Appointment${count === 1 ? '' : 's'}`,
      conv_decline_reason: `${count} Quote${count === 1 ? '' : 's'} Turned Down For The Same Reason`,
      ret_cancel_pattern: `${count} Cancellation${count === 1 ? '' : 's'} With The Same Cause`,
      cash_income_drop: `Income Down ${formatMoney(impact, currency)} On Last Month`,
      cash_client_concentration: `One Client Is ${count}% Of Your Income`,
      conv_quote_acceptance_drop: `Fewer Quotes Are Being Accepted`,
      web_mobile_conversion_gap: `Your Site Works Less Well On Phones`,
      web_page_no_conversions: titlePageKind === 'landing'
        ? `${count} Landing Page${count === 1 ? '' : 's'} With Readers And No Enquiries`
        : titlePageKind === 'homepage'
          ? `Your Home Page Has Readers And No Enquiries`
          : `${count} Page${count === 1 ? '' : 's'} With Readers And No Enquiries`,
      cash_cards_expiring: `${count} Client Card${count === 1 ? '' : 's'} About To Expire`,
      pricing_discount_abuse: `More Is Going Out At A Discount Than It Looks`,
      ret_reschedule_churn: `${count} Client${count === 1 ? '' : 's'} Keep${count === 1 ? 's' : ''} Moving Their Appointment`,
      ret_package_ending: `${count} Client${count === 1 ? '' : 's'} About To Finish Their Package`,
      /* Names the cohort, not the people: the whole point of this detector is
         that it is not about particular clients. */
      ret_client_base_drift: `Your Clients As A Group Have Changed, Across ${count}`,
      web_link_not_converting: `${count} Shared Link${count === 1 ? '' : 's'} Nobody Books From`,
      web_link_dead_destination: `${count === 1 ? 'A Link You Share Does Not Open' : `${count} Links You Share Do Not Open`}`,
      conv_no_next_step: `${count} ${count === 1 ? 'Person' : 'People'} With No Next Step`,
      cash_revenue_at_risk: `${formatMoney(impact, currency)} Sitting In Your Pipeline`,
      conv_stage_dropoff: `${count} ${count === 1 ? 'Person' : 'People'} Stopped At The Same Step`,
      conv_service_rate_drop: `Conversion Fell ${Math.abs(Number(pctChange))} Points`,
      cash_payment_issues: this.getPaymentIssueTitle(issueType, detection, currency),
      ret_no_show_spike: `No-Show Rate Up ${pctChange}%`,
      sales_stalled: `${count} Enquir${count === 1 ? 'y' : 'ies'} Waiting for Reply`,
      sales_reply_slow: `Reply Time ${pctChange}% Slower`,
      ops_utilization_low: `Calendar Only ${value.toFixed(0)}% Filled`,
      crm_cold_leads: `${count} Cold Leads Need Attention`,
      acq_traffic_drop: `Website Traffic Down ${pctChange}%`,
      acq_low_conversion: `Low Conversion Rate: ${value.toFixed(1)}%`,
      ret_cancellation_spike: `Cancellations Up ${pctChange}%`,
      conv_pipeline_stuck: `${count} Contact${count === 1 ? '' : 's'} Stuck in Pipeline`,
      conv_followup_overdue: `${count} Overdue Follow-ups`,
      conv_source_underperform: `Lead Source Underperforming`,
      conv_abandoned_bookings: `Bookings Left Unfinished`,
      crm_engagement_decay: `${count} Client${count === 1 ? '' : 's'} Going Quiet`,
      ret_repeat_booking_low: `Only ${(100 - value).toFixed(0)}% Clients Rebooking`,
      ops_last_minute_cancels: `${count} Last-Minute Cancellation${count === 1 ? '' : 's'}`,
      ops_service_performance: `${count} Service${count === 1 ? '' : 's'} Underperforming`,
      ops_peak_unutilized: `Peak Hours ${(100 - value).toFixed(0)}% Empty`,
      web_missing_cta: `${count} Page${count === 1 ? '' : 's'} Missing Call-to-Action`,
      web_incomplete_content: `${count} Incomplete Content Sections`,
      cash_ar_aging: `${formatMoney(impact, currency)} in Aging Invoices (60+ Days)`,
      cash_refund_pattern: `Refund Rate at ${value.toFixed(1)}%`,
      cash_payout_blocked: `Stripe Payouts Blocked`,
      agents_stopped: (() => {
        const only = this.loneStoppedAgent(detection);
        return only
          ? `${only} Has Stopped Working`
          : `${count} Agent${count === 1 ? ' Has' : 's Have'} Stopped Working`;
      })(),
      pricing_intro_offer_stuck: `Only ${value.toFixed(0)}% Intro Offers Converting`,
    };

    return titles[detection.detectorId] || `${count} Issues Detected`;
  }

  /**
   * Get Hebrew title for payment issues
   */
  private getPaymentIssueTitleHe(issueType: string | undefined, detection: DetectionResult, currency: string = 'USD'): string {
    const amount = formatMoney(detection.currentValue, currency);
    const count = detection.affectedCount || 0;

    switch (issueType) {
      case 'failed':
        return `${count} תשלומים נכשלו (${amount})`;
      case 'pending':
        return `${count} תשלומים ממתינים לאישור`;
      case 'refunded':
        return `${count} החזרים החודש (${amount})`;
      default:
        return `בעיות תשלום זוהו`;
    }
  }

  /**
   * Get title for payment issues based on issue type
   */
  private getPaymentIssueTitle(issueType: string | undefined, detection: DetectionResult, currency: string = 'USD'): string {
    const amount = formatMoney(detection.currentValue, currency);
    const count = detection.affectedCount;

    switch (issueType) {
      case 'failed':
        return `${count} Failed Payment${count !== 1 ? 's' : ''} (${amount})`;
      case 'pending':
        return `${count} Pending Payment${count !== 1 ? 's' : ''} Awaiting Confirmation`;
      case 'refunded':
        return `${count} Refund${count !== 1 ? 's' : ''} This Month (${amount})`;
      default:
        return `Payment Issues Detected`;
    }
  }

  /**
   * Generate a description for the insight (localized fallback)
   */
  /**
   * What the offered automation actually DOES, in words the owner uses.
   *
   * `sys_automation_unadopted` shipped saying "2 things I could handle for
   * you" and never naming them, which is an offer nobody can accept: the owner
   * is asked to switch something on without being told what it is. The
   * automation id is already in `processParameters`; it was simply not read.
   *
   * Plain verbs rather than the labels on the settings screen ("Close off
   * meetings once they have happened", not "auto_complete_meetings"), because
   * the card is the first time most owners meet any of these.
   */
  private automationInWords(automationId: unknown, language: string): string | null {
    const id = typeof automationId === 'string' ? automationId : '';

    const words: Record<string, { en: string; he: string }> = {
      auto_complete_meetings: {
        en: 'mark meetings as done once they have happened',
        he: 'לסמן פגישות כהתקיימו אחרי שהן עברו',
      },
      chase_invoices: {
        en: 'remind clients about invoices they have not paid',
        he: 'להזכיר ללקוחות על חשבוניות שלא שולמו',
      },
      reply_to_enquiries: {
        en: 'reply to a new enquiry while they are still waiting',
        he: 'להשיב לפנייה חדשה בזמן שהלקוח עוד ממתין',
      },
      chase_intake: {
        en: 'chase the forms clients have not filled in',
        he: 'להזכיר על טפסים שלקוחות לא מילאו',
      },
    };

    const entry = words[id];
    if (!entry) return null;
    return language === 'he' ? entry.he : entry.en;
  }

  /**
   * The same job, short enough for a title.
   *
   * A title is the only line some owners read, so "2 Things I Could Handle For
   * You" wasted it on a number and a pronoun. Separate from the long form
   * because a title has a length budget the sentence does not.
   */
  private automationTitle(automationId: unknown, language: string): string | null {
    const id = typeof automationId === 'string' ? automationId : '';

    const titles: Record<string, { en: string; he: string }> = {
      auto_complete_meetings: { en: 'Closing Off Past Meetings', he: 'סגירת פגישות שהתקיימו' },
      chase_invoices: { en: 'Chasing Unpaid Invoices', he: 'תזכורות על חשבוניות' },
      reply_to_enquiries: { en: 'Replying To New Enquiries', he: 'מענה לפניות חדשות' },
      chase_intake: { en: 'Chasing Unfilled Forms', he: 'תזכורות על טפסים' },
    };

    const entry = titles[id];
    if (!entry) return null;
    return language === 'he' ? entry.he : entry.en;
  }

  /**
   * The name of the one stopped agent, when there is exactly one.
   *
   * Naming it is most of the value of the card: "Website enquiries from Gmail
   * has stopped" tells the owner which part of their business went quiet, and
   * "1 agent has stopped" does not. Null past one, because a title cannot
   * carry three names and a list belongs in the body.
   *
   * The name is the owner's own, in whatever language they wrote it, so it is
   * returned unchanged for every language table.
   */
  private loneStoppedAgent(detection: DetectionResult): string | null {
    const agents = detection.processParameters?.agents;
    if (!Array.isArray(agents) || agents.length !== 1) return null;

    const name = (agents[0] as { name?: unknown } | undefined)?.name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  }

  private generateDescription(detection: DetectionResult, language: string = 'en', currency: string = 'USD'): string {
    /*
     * The one finding whose value is WHICH parts stopped. Built from the
     * facts rather than from a count, so it is right even when the model's
     * version is refused. See `stoppedTogetherSentence`.
     */
    if (detection.detectorId === 'biz_stopped_together') {
      const sentence = stoppedTogetherSentence(detection, language);
      if (sentence) return sentence;
    }

    const issueType = detection.processParameters?.issue_type as string | undefined;
    const count = detection.affectedCount || 0;
    const value = detection.currentValue || 0;
    const baseline = detection.baselineValue || 0;
    const impact = detection.estimatedImpactUsd || 0;
    /*
     * The money, or nothing — never a zero.
     *
     * A detector that cannot price a business (no transactions, no priced
     * services) now reports no impact at all rather than a figure someone
     * picked. Passed through `|| 0` that becomes "$0.00", which reads as a
     * measurement meaning nothing is at stake — the opposite of what an absent
     * value means. Where this is null the sentence simply ends earlier.
     */
    const money = detection.estimatedImpactUsd && detection.estimatedImpactUsd > 0
      ? formatMoney(detection.estimatedImpactUsd, currency)
      : null;
    const rawPctChange = typeof detection.percentChange === 'number' ? detection.percentChange : parseFloat(String(detection.percentChange)) || 0;
    const pctChange = Math.abs(rawPctChange).toFixed(0);
    const avgDaysStuck = (detection.processParameters?.avg_days_stuck as number) || 14;
    const avgDaysSilent = (detection.processParameters?.avg_days_silent as number) || 30;
    /*
     * The clicks are the whole point of the link sentence: "3 links" is a
     * housekeeping note, "62 people clicked and none of them booked" is the
     * finding. No default worth inventing, so an absent value falls to 0 and
     * the caller reads the count instead.
     */
    const wastedClicks = (detection.processParameters?.wasted_clicks as number) || 0;
    /* People who already pressed a broken link and got an error page. */
    const lostClicks = (detection.processParameters?.lost_clicks as number) || 0;
    /*
     * What kind of page this is about. A landing page and a home page fail in
     * different ways and the owner fixes them in different places, so the
     * sentence names which one rather than saying "page" for both.
     *
     * 'mixed' when the finding spans more than one kind, which is the only
     * honest thing to call it.
     */
    const pageKind = (detection.processParameters?.page_kind as string) || 'mixed';

    // Hebrew descriptions
    if (language === 'he') {
      const hebrewDescriptions: Record<string, string> = {
        sys_automation_unadopted: (() => {
          const job = this.automationInWords(detection.processParameters?.lead_automation, 'he');
          return job
            ? `אני יכול ${job}. ${count} ממתינים לזה כרגע, ולא תצטרך לבקש שוב.`
            : `${count === 1 ? 'דבר אחד ממתין שאני יכול לטפל בו במקומך' : `${count} דברים ממתינים שאני יכול לטפל בהם במקומך`}.`;
        })(),
        toil_manual_booking_entry: `${count === 1 ? 'פגישה אחת מהאחרונות הוזנה על ידך ולא נקבעה על ידי הלקוח. ייתכן שהיא הגיעה בטלפון, וכך זה תמיד יהיה. אם לא, אלה כמה דקות שדף ההזמנות היה חוסך לך.' : `${count} מתוך ${Number(detection.processParameters?.total_bookings) || count} הפגישות האחרונות הוזנו על ידך ולא נקבעו על ידי הלקוח. חלק מהן הגיעו בטלפון ותמיד יגיעו כך. השאר הן כמה דקות כל אחת שדף ההזמנות היה חוסך לך.`}`,
        cash_ar_overdue: `${count === 1 ? `יש לך חשבונית אחת בסך ${formatMoney(value, currency)} שנמצאת בפיגור` : `יש לך ${count} חשבוניות בסך ${formatMoney(value, currency)} שנמצאות בפיגור`} של יותר מ-7 ימים.`,
        cash_booking_unpaid: `${count === 1 ? 'פגישה קרובה אחת הייתה אמורה להיות משולמת מראש והתשלום טרם הגיע' : `${count} פגישות קרובות היו אמורות להיות משולמות מראש והתשלום טרם הגיע`}. סה\"כ ${formatMoney(impact, currency)}.`,
        cash_work_unbilled: `${count === 1 ? 'פגישה אחת הסתיימה ומעולם לא נשלחה עליה חשבונית' : `${count} פגישות הסתיימו ומעולם לא נשלחה עליהן חשבונית`}. סה\"כ ${formatMoney(impact, currency)}.`,
        biz_stopped_together: `${count === 1 ? 'חלק אחד בעסק הפסיק' : `${count} חלקים בעסק הפסיקו`} באותו שבוע, בזמן שחלקים אחרים ממשיכים לפעול.`,
        cash_cancelled_unrefunded: `${count === 1 ? 'פגישה אחת בוטלה' : `${count} פגישות בוטלו`} אחרי שהלקוח שילם, ושום סכום לא הוחזר. ${formatMoney(impact, currency)} עדיין אצלך.`,
        conv_decline_reason: `${count === 1 ? 'הצעת מחיר אחת מתוך אלה שנדחו ברבעון האחרון ציינה' : `${count} מתוך הצעות המחיר שנדחו ברבעון האחרון ציינו`} את אותה סיבה.`,
        ret_cancel_pattern: `${count === 1 ? 'ביטול אחד מתוך אלה שברבעון האחרון חוזר' : `${count} מתוך הביטולים ברבעון האחרון חוזרים`} על אותה סיבה.`,
        cash_income_drop: `נכנס פחות כסף בארבעה השבועות האחרונים מאשר בארבעה שלפניהם, הפרש של ${formatMoney(impact, currency)}.`,
        cash_client_concentration: `לקוח אחד אחראי ל-${count}% מכל הכסף שנכנס בחצי השנה האחרונה, ${formatMoney(impact, currency)}.`,
        conv_quote_acceptance_drop: `${count === 1 ? 'הצעת מחיר אחת לא אושרה' : `${count} הצעות מחיר לא אושרו`} ברבעון האחרון, בשווי ${formatMoney(impact, currency)}.`,
        web_mobile_conversion_gap: `${count === 1 ? 'מבקר אחד הגיע מהנייד, והוא פונה' : `${count} מבקרים הגיעו מהנייד, והם פונים`} אליך בשיעור נמוך בהרבה מאשר ממחשב.`,
        web_page_no_conversions: pageKind === 'landing'
          ? `${count} דפי נחיתה קיבלו תנועה אמיתית בחודש האחרון ואיש לא יצר קשר דרכם. זו בדיוק המטרה היחידה של דף נחיתה.`
          : pageKind === 'homepage'
            ? `דף הבית שלך קיבל תנועה אמיתית בחודש האחרון ואיש לא יצר קשר ממנו.`
            : `${count === 1 ? 'עמוד אחד קיבל תנועה אמיתית בחודש האחרון ואיש לא יצר קשר דרכו' : `${count} עמודים קיבלו תנועה אמיתית בחודש האחרון ואיש לא יצר קשר דרכם`}.`,
        cash_cards_expiring: `${count === 1 ? 'כרטיס שמור אחד עומד לפוג בתוך חודש. החיוב הבא עליו ייכשל' : `${count} כרטיסים שמורים עומדים לפוג בתוך חודש. החיוב הבא עליהם ייכשל`}, ועדיף לבקש פרטים מעודכנים עכשיו ולא אחרי שהתשלום לא עבר.`,
        pricing_discount_abuse: `${value}% מהעסקאות בחודש האחרון נסגרו מתחת למחיר המחירון. כל אחת בנפרד היא טובה קטנה; ביחד הן מחירון המחירים האמיתי שלך.`,
        ret_reschedule_churn: `${count === 1 ? 'לקוח אחד דחה את הפגישה שלו' : `${count} לקוחות דחו את הפגישה שלהם`} שלוש פעמים או יותר בשלושת החודשים האחרונים. כל דחייה בנפרד סבירה; ביחד זה בדרך כלל מה שקורה לפני שמפסיקים להגיע.`,
        ret_package_ending: `${count === 1 ? 'לקוח אחד נמצא בתשלום האחרון של החבילה שלו' : `${count} לקוחות נמצאים בתשלום האחרון של החבילה שלהם`}, ואין עדיין חבילה הבאה. שווי החבילה: ${formatMoney(impact, currency)}.`,
        ret_client_base_drift: `${count === 1 ? 'לקוח אחד שאפשר למדוד אותו מגיע פחות, או משלם באיחור, יותר מבעבר' : `${count} לקוחות שאפשר למדוד אותם מגיעים פחות, או משלמים באיחור, יותר מבעבר`}. כשכל הקבוצה זזה יחד, זה כמעט תמיד משהו שהשתנה אצלך ולא אצלם.`,
        web_link_not_converting: `${wastedClicks} אנשים לחצו על ${count === 1 ? 'קישור אחד ששיתפת' : `${count} קישורים ששיתפת`}, ואף אחד מהם לא קבע פגישה או יצר קשר. הקישור עובד, מה שנמצא בצד השני שלו לא.`,
        web_link_dead_destination: `${count === 1 ? 'קישור פעיל שאתה משתף מוביל' : `${count} קישורים פעילים שאתה משתף מובילים`} לכתובת שלא נפתחת אצל אף אחד אחר. אצלך במחשב זה עובד, אצל הלקוח מופיעה שגיאה. ${lostClicks > 0 ? `${lostClicks} אנשים כבר לחצו והגיעו לשם.` : 'עדיין אף אחד לא לחץ.'}`,
        conv_no_next_step: `${count === 1 ? 'אדם אחד היה פעיל אצלך ועכשיו אין לו שום דבר מתוכנן' : `${count} אנשים היו פעילים אצלך ועכשיו אין להם שום דבר מתוכנן`} - לא פגישה, לא משימה, לא שלב הבא.`,
        cash_revenue_at_risk: `${formatMoney(impact, currency)} חויבו או הוצעו ועדיין לא התקבלו. ${count === 1 ? 'יש אדם אחד לפנות אליו' : `יש ${count} אנשים לפנות אליהם`}.`,
        conv_stage_dropoff: `${count === 1 ? 'אדם אחד הגיע לאותו שלב ולא התקדם' : `${count} אנשים הגיעו לאותו שלב ולא התקדמו`} ממנו. זו הנקודה שבה אתה מאבד הכי הרבה.`,
        conv_service_rate_drop: `שירות הכניסה שלך ממיר פחות מבעבר - ${value}% לעומת ${baseline}% בתקופה הקודמת.`,
        cash_payment_issues: this.getPaymentIssueDescriptionHe(issueType, detection, currency),
        ret_no_show_spike: `שיעור אי-ההגעות עלה מ-${baseline.toFixed(1)}% ל-${value.toFixed(1)}%, עלייה של ${pctChange}% מהבסיס.`,
        sales_stalled: `${count === 1 ? 'לקוח פוטנציאלי אחד ממתין' : `${count} לקוחות פוטנציאליים ממתינים`} לתגובה יותר מ-48 שעות.`,
        sales_reply_slow: `זמן התגובה הממוצע שלך הוא ${value.toFixed(1)} שעות, איטי ב-${pctChange}% מהבסיס של ${baseline.toFixed(1)} שעות.`,
        ops_utilization_low: `היומן שלך מלא רק ב-${value.toFixed(0)}%, עם ${count === 1 ? 'שעה אחת פנויה' : `כ-${count} שעות פנויות`} השבוע.`,
        crm_cold_leads: `${count === 1 ? 'ליד אחד לא קיבל קשר במשך 7+ ימים' : `${count} לידים לא קיבלו קשר במשך 7+ ימים`}.${money ? ` הזדמנות בסיכון: ${money}.` : ''}`,
        acq_traffic_drop: `הביקורים באתר ירדו ב-${pctChange}% בהשוואה לשבוע שעבר.`,
        acq_low_conversion: `${value.toFixed(1)}% מהמבקרים באתר יצרו קשר, לעומת ${baseline.toFixed(1)}% בתקופה הקודמת.`,
        ret_cancellation_spike: `${count === 1 ? 'פגישה אחת בוטלה' : `${count} פגישות בוטלו`} השבוע, ${pctChange}% יותר מהרגיל אצלך.`,
        conv_pipeline_stuck: `${count === 1 ? `איש קשר אחד תקוע באותו שלב ${avgDaysStuck} ימים` : `${count} אנשי קשר תקועים באותו שלב בממוצע ${avgDaysStuck} ימים`}.${money ? ` השפעה משוערת: ${money}.` : ''}`,
        conv_followup_overdue: `${count === 1 ? 'משימת מעקב אחת עברה את התאריך שקבעת לה' : `${count} משימות מעקב עברו את התאריך שקבעת להן`}.`,
        conv_source_underperform: `מקור לידים זה ממיר ב-${value.toFixed(1)}%, מתחת לממוצע של ${baseline.toFixed(1)}%.`,
        conv_abandoned_bookings: `${value === 1 ? 'לקוח אחד בחר מועד והגיע' : `${value} לקוחות בחרו מועד והגיעו`} לתשלום בלי להשלים את ההזמנה. בשבוע שעבר: ${baseline}.`,
        crm_engagement_decay: `${count === 1 ? `לקוח פעיל אחד שקט ${avgDaysSilent} ימים` : `${count} לקוחות פעילים שקטים בממוצע ${avgDaysSilent} ימים`}.`,
        ret_repeat_booking_low: `${(100 - value).toFixed(0)}% מהלקוחות החדשים הזמינו שוב, לעומת ${(100 - baseline).toFixed(0)}% בתקופה הקודמת.`,
        ops_last_minute_cancels: `${count === 1 ? 'הזמנה אחת בוטלה' : `${count} הזמנות בוטלו`} בתוך 24 שעות. הפסד הכנסות: ${formatMoney(impact, currency)}.`,
        ops_service_performance: `${count === 1 ? 'שירות אחד מציג ביצועים נמוכים משמעותית' : `${count} שירותים מציגים ביצועים נמוכים משמעותית`} בהשוואה לשירותים המובילים.`,
        ops_peak_unutilized: `שעות השיא ההיסטוריות שלך ${(100 - value).toFixed(0)}% ריקות.${money ? ` הזדמנות הכנסה: ${money}.` : ''}`,
        web_missing_cta: `${count === 1 ? 'עמוד אחד בלי דרך ברורה' : `${count} עמודים בלי דרך ברורה`} להזמין או ליצור קשר.`,
        web_incomplete_content: `${count === 1 ? 'אזור אחד עם תוכן שלא הושלם' : `${count} אזורים עם תוכן שלא הושלם`}.`,
        cash_ar_aging: `${formatMoney(impact, currency)} חייבים על חשבוניות שעברו 60 יום.`,
        cash_refund_pattern: `החזרת ${value.toFixed(1)}% ממה שנכנס, לעומת ${baseline.toFixed(1)}% בתקופה הקודמת.`,
        cash_payout_blocked: `חשבון ה-Stripe שלך לא יכול לקבל העברות. זה חוסם ${formatMoney(impact, currency)} בכספים ממתינים.`,
        agents_stopped: (() => {
          const only = this.loneStoppedAgent(detection);
          const leads = Number(detection.processParameters?.lead_channels_stopped) || 0;
          const who = only
            ? `${only} הפסיק לעבוד`
            : `${count === 1 ? 'סוכן אחד הפסיק לעבוד' : `${count} סוכנים הפסיקו לעבוד`}`;
          const quiet = only
            ? `ההרצות שלו נכשלו שוב ושוב עד שהמערכת הפסיקה לנסות, ומאז שום דבר ממה שהוא עושה לא קורה.`
            : `ההרצות שלהם נכשלו שוב ושוב עד שהמערכת הפסיקה לנסות, ומאז שום דבר ממה שהם עושים לא קורה.`;
          /* Said separately, because a stopped mailbox is the one case where
             the cost is a client who wrote in and heard nothing. */
          const cost = leads > 0
            ? ` פניות שמגיעות למייל לא נכנסות לרשימת הלקוחות שלך בזמן הזה.`
            : '';
          return `${who}. ${quiet}${cost}`;
        })(),
        pricing_intro_offer_stuck: `רק ${value.toFixed(0)}% מלקוחות מבצע ההיכרות עוברים למחיר מלא. הכנסה חסרה: ${formatMoney(impact, currency)}.`,
      };
      return hebrewDescriptions[detection.detectorId] || `${count} פריטים זוהו שדורשים תשומת לב. השפעה משוערת: ${formatMoney(impact, currency)}.`;
    }

    /* Spanish: consulted, then falls through to English. See the title builder
       for why this is a lookup and not a branch. */
    if (language === 'es') {
      const spanishDescriptions: Record<string, string> = {
        agents_stopped: (() => {
          const only = this.loneStoppedAgent(detection);
          const leads = Number(detection.processParameters?.lead_channels_stopped) || 0;
          const who = only
            ? `${only} ha dejado de funcionar`
            : `${count} agentes han dejado de funcionar`;
          const quiet = only
            ? `Sus ejecuciones fallaron una y otra vez hasta que el sistema dejó de intentarlo, así que nada de lo que hace está ocurriendo.`
            : `Sus ejecuciones fallaron una y otra vez hasta que el sistema dejó de intentarlo, así que nada de lo que hacen está ocurriendo.`;
          const cost = leads > 0
            ? ` Las consultas que llegan por correo no están entrando en tu lista de clientes mientras esto siga así.`
            : '';
          return `${who}. ${quiet}${cost}`;
        })(),
      };

      const spanish = spanishDescriptions[detection.detectorId];
      if (spanish) return spanish;
    }

    // English descriptions (default)
    const plural = count !== 1;
    const descriptions: Record<string, string> = {
      sys_automation_unadopted: (() => {
        const job = this.automationInWords(detection.processParameters?.lead_automation, 'en');
        // Never the vague version: an offer with no subject cannot be accepted.
        return job
          ? `I can ${job}. There ${count === 1 ? 'is' : 'are'} ${count} waiting for it right now, and you would not have to ask again.`
          : `${count} thing${count === 1 ? '' : 's'} ${count === 1 ? 'is' : 'are'} waiting that I could take care of for you.`;
      })(),
      toil_manual_booking_entry: `${count} of your last ${Number(detection.processParameters?.total_bookings) || count} booking${count === 1 ? ' was' : 's were'} added by you rather than booked by the client. Some of those will have come in by phone and always will. The rest are a few minutes each that your booking page would have saved you.`,
      cash_ar_overdue: `You have ${count} invoice${plural ? 's' : ''} totaling ${formatMoney(value, currency)} that ${plural ? 'are' : 'is'} more than 7 days overdue.`,
      cash_booking_unpaid: `${count} upcoming appointment${plural ? 's were' : ' was'} due to be paid for in advance and ${plural ? 'have' : 'has'} not been. ${formatMoney(impact, currency)} outstanding.`,
      cash_work_unbilled: `${count} completed appointment${plural ? 's were' : ' was'} never invoiced and never paid for. ${formatMoney(impact, currency)} never asked for.`,
      biz_stopped_together: `${count} part${count === 1 ? '' : 's'} of your business went quiet in the same week, while other parts carried on.`,
      cash_cancelled_unrefunded: `${count} cancelled appointment${plural ? 's were' : ' was'} paid for and nothing has been given back. ${formatMoney(impact, currency)} is still with you.`,
      conv_decline_reason: `${count} of the quotes turned down in the last quarter gave the same reason.`,
      ret_cancel_pattern: `${count} of the cancellations in the last quarter share the same cause.`,
      cash_income_drop: `Less money came in over the last four weeks than the four before, a difference of ${formatMoney(impact, currency)}.`,
      cash_client_concentration: `One client accounts for ${count}% of everything received in the last six months, ${formatMoney(impact, currency)}.`,
      conv_quote_acceptance_drop: `${count} quote${count === 1 ? ' was' : 's were'} turned down this quarter, worth ${formatMoney(impact, currency)}.`,
      web_mobile_conversion_gap: `${count} people visited on a phone, and they got in touch far less often than desktop visitors did.`,
      web_page_no_conversions: pageKind === 'landing'
        ? `${count} landing page${count === 1 ? ' had' : 's had'} real traffic this month and nobody got in touch from ${count === 1 ? 'it' : 'them'}. Getting in touch is the only thing a landing page is for.`
        : pageKind === 'homepage'
          ? `Your home page had real traffic this month and nobody got in touch from it.`
          : `${count} published page${count === 1 ? ' had' : 's had'} real traffic this month and nobody got in touch from ${count === 1 ? 'it' : 'them'}.`,
      cash_cards_expiring: `${count} saved card${count === 1 ? '' : 's'} expire${count === 1 ? 's' : ''} within the month. The next charge against ${count === 1 ? 'it' : 'them'} will fail, and asking for new details now is easier than after a payment bounces.`,
      pricing_discount_abuse: `${value}% of what you took last month was charged below list price. Each one is a favour; together they are your real price list.`,
      ret_reschedule_churn: `${count === 1 ? 'A client has' : `${count} clients have`} moved their appointment three or more times in the last three months. Each move is reasonable on its own; together it is usually what happens before somebody stops coming.`,
      ret_package_ending: `${count === 1 ? 'A client is on the last instalment of their package' : `${count} clients are on the last instalment of their packages`} with nothing booked to follow. The package ${count === 1 ? 'was' : 'were'} worth ${formatMoney(impact, currency)}.`,
      ret_client_base_drift: `Across ${count} client${count === 1 ? '' : 's'} measurable in both halves of the window, people are turning up less or paying later than they were. When a whole group moves together it is almost never the clients: it is something that changed around them.`,
      web_link_not_converting: `${wastedClicks} people clicked ${count === 1 ? 'a link you shared' : `${count} links you shared`} and not one of them booked or got in touch. The link is working: what sits on the other side of it is not.`,
      web_link_dead_destination: `${count === 1 ? 'A link you are still sharing points' : `${count} links you are still sharing point`} at an address that cannot open on anyone else's device. It works on your own computer, and shows an error on theirs. ${lostClicks > 0 ? `${lostClicks} ${lostClicks === 1 ? 'person has' : 'people have'} already clicked through to it.` : 'Nobody has clicked it yet.'}`,
      conv_no_next_step: `${count} ${plural ? 'people have' : 'person has'} had activity with you and now ${plural ? 'have' : 'has'} nothing scheduled next — no booking, no task, no stage to move to.`,
      cash_revenue_at_risk: `${formatMoney(impact, currency)} has been billed or quoted and has not arrived. ${count} ${plural ? 'people' : 'person'} worth following up.`,
      conv_stage_dropoff: `${count} ${plural ? 'people' : 'person'} reached the same step and went no further. This is where you lose the most.`,
      conv_service_rate_drop: `Your entry service is converting less than it was — ${value}% this period against ${baseline}% last.`,
      cash_payment_issues: this.getPaymentIssueDescription(issueType, detection, currency),
      ret_no_show_spike: `Your no-show rate has increased from ${baseline.toFixed(1)}% to ${value.toFixed(1)}%, which is ${pctChange}% above your normal baseline.`,
      sales_stalled: `${count} potential client${plural ? 's' : ''} ${plural ? 'have' : 'has'} been waiting 48+ hours without a response.`,
      sales_reply_slow: `Your average reply time is ${value.toFixed(1)} hours, which is ${pctChange}% slower than your baseline of ${baseline.toFixed(1)} hours.`,
      ops_utilization_low: `Your calendar is only ${value.toFixed(0)}% utilized, with approximately ${count} hour${count === 1 ? '' : 's'} available this week.`,
      crm_cold_leads: `${count} lead${plural ? 's have' : ' has'} had no contact in 7+ days.${money ? ` Estimated opportunity at risk: ${money}.` : ''}`,
      acq_traffic_drop: `Website visits dropped ${pctChange}% compared with last week.`,
      acq_low_conversion: `${value.toFixed(1)}% of the people who visited your website got in touch, against ${baseline.toFixed(1)}% before.`,
      ret_cancellation_spike: `${count} appointment${plural ? 's were' : ' was'} cancelled this week, ${pctChange}% more than your usual week.`,
      conv_pipeline_stuck: `${count} contact${plural ? 's are' : ' is'} stuck in the same pipeline stage for an average of ${avgDaysStuck} days.${money ? ` Estimated impact: ${money}.` : ''}`,
      conv_followup_overdue: `${count} follow-up task${plural ? 's are' : ' is'} past the date you set for ${plural ? 'them' : 'it'}.`,
      conv_source_underperform: `This lead source is converting at ${value.toFixed(1)}%, below your average of ${baseline.toFixed(1)}%.`,
      conv_abandoned_bookings: `${value} client${value === 1 ? '' : 's'} chose a time and reached the payment step without finishing. Last week: ${baseline}.`,
      crm_engagement_decay: `${count} active client${plural ? 's have' : ' has'} been silent for an average of ${avgDaysSilent} days.`,
      ret_repeat_booking_low: `${(100 - value).toFixed(0)}% of first-time clients booked again, against ${(100 - baseline).toFixed(0)}% before.`,
      ops_last_minute_cancels: `${count} booking${plural ? 's were' : ' was'} cancelled within 24 hours. Lost revenue: ${formatMoney(impact, currency)}.`,
      ops_service_performance: `${count} service${plural ? 's are' : ' is'} significantly underperforming compared to your top services.`,
      ops_peak_unutilized: `Your historically busy time slots are ${(100 - value).toFixed(0)}% empty.${money ? ` Potential revenue opportunity: ${money}.` : ''}`,
      web_missing_cta: `${count} page${plural ? 's have' : ' has'} no clear way to book or get in touch.`,
      web_incomplete_content: `${count} section${plural ? 's have' : ' has'} content that was never finished.`,
      cash_ar_aging: `${formatMoney(impact, currency)} is owed on invoices more than 60 days old.`,
      cash_refund_pattern: `You gave back ${value.toFixed(1)}% of what came in, against ${baseline.toFixed(1)}% before.`,
      cash_payout_blocked: `Your Stripe account cannot receive payouts. This is blocking ${formatMoney(impact, currency)} in pending funds.`,
      agents_stopped: (() => {
        const only = this.loneStoppedAgent(detection);
        const leads = Number(detection.processParameters?.lead_channels_stopped) || 0;
        const who = only
          ? `${only} has stopped working`
          : `${count} agent${count === 1 ? ' has' : 's have'} stopped working`;
        const quiet = only
          ? `Its runs failed over and over until the system gave up trying, so nothing it does is happening.`
          : `Their runs failed over and over until the system gave up trying, so nothing they do is happening.`;
        const cost = leads > 0
          ? ` Enquiries arriving by email are not reaching your client list while this lasts.`
          : '';
        return `${who}. ${quiet}${cost}`;
      })(),
      pricing_intro_offer_stuck: `Only ${value.toFixed(0)}% of intro offer customers convert to full price. Missing upsell revenue: ${formatMoney(impact, currency)}.`,
    };

    return descriptions[detection.detectorId] || `${count} item${plural ? 's' : ''} detected that may need attention. Estimated impact: ${formatMoney(impact, currency)}.`;
  }

  /**
   * Get Hebrew description for payment issues
   */
  private getPaymentIssueDescriptionHe(issueType: string | undefined, detection: DetectionResult, currency: string = 'USD'): string {
    const amount = formatMoney(detection.currentValue, currency);
    const count = detection.affectedCount || 0;
    const otherCount = detection.processParameters?.other_issues_count as number | undefined;

    let desc = '';
    switch (issueType) {
      case 'failed':
        desc = `${count} תשלומים בסך ${amount} נכשלו ב-14 הימים האחרונים. יש צורך במעקב עם הלקוחות.`;
        break;
      case 'pending':
        desc = `${count} תשלומים בסך ${amount} ממתינים יותר מיומיים.`;
        break;
      case 'refunded':
        desc = `${count} החזרים בסך ${amount} בוצעו החודש. בדוק כדי להבטיח שביעות רצון לקוחות.`;
        break;
      default:
        desc = `זוהו בעיות תשלום שדורשות תשומת לב.`;
    }

    if (otherCount && otherCount > 0) {
      desc += ` בנוסף, נמצאו ${otherCount} בעיות תשלום נוספות.`;
    }

    return desc;
  }

  /**
   * Get description for payment issues based on issue type
   */
  private getPaymentIssueDescription(issueType: string | undefined, detection: DetectionResult, currency: string = 'USD'): string {
    const amount = formatMoney(detection.currentValue, currency);
    const count = detection.affectedCount;
    const otherCount = detection.processParameters?.other_issues_count as number | undefined;

    let desc = '';
    switch (issueType) {
      case 'failed':
        desc = `${count} payment${count !== 1 ? 's' : ''} totaling ${amount} failed in the last 14 days. These may need follow-up with clients to retry.`;
        break;
      case 'pending':
        desc = `${count} payment${count !== 1 ? 's' : ''} totaling ${amount} ${count !== 1 ? 'have' : 'has'} been pending for more than 2 days.`;
        break;
      case 'refunded':
        desc = `${count} refund${count !== 1 ? 's' : ''} totaling ${amount} were processed this month. Review to ensure customer satisfaction.`;
        break;
      default:
        desc = `Payment issues detected that may need attention.`;
    }

    if (otherCount && otherCount > 0) {
      desc += ` Additionally, ${otherCount} other payment issue${otherCount !== 1 ? 's' : ''} were found.`;
    }

    return desc;
  }

  /**
   * Generate a recommendation for the insight (localized fallback)
   */
  private generateRecommendation(detection: DetectionResult, language: string = 'en', currency: string = 'USD'): string {
    const issueType = detection.processParameters?.issue_type as string | undefined;
    const impact = detection.estimatedImpactUsd || 0;
    /* See the description builder: a landing page is fixed differently. */
    const recPageKind = (detection.processParameters?.page_kind as string) || 'mixed';

    // Hebrew recommendations
    if (language === 'he') {
      const hebrewRecommendations: Record<string, string> = {
        sys_automation_unadopted: `הפעל את האוטומציה ואטפל בזה מעכשיו בעצמי. תמיד אפשר לכבות.`,
        toil_manual_booking_entry: (() => {
          const broken = Number(detection.processParameters?.broken_links) || 0;
          const usable = Number(detection.processParameters?.usable_links) || 0;
          if (broken > 0 && usable === 0) {
            return `פתח את עמוד האתר ותקן את הקישור שכבר יש לך — הוא לא נפתח לאף אחד חוץ ממך. אחרי שהוא יעבוד, שים אותו בחתימת המייל ובפרופיל הוואטסאפ.`;
          }
          if (usable > 0) {
            return `פתח את עמוד האתר, העתק את קישור ההזמנות, ושים אותו במקום שבו לקוחות כבר מחפשים אותך: חתימת המייל, פרופיל הוואטסאפ, והתשובה שאת שולחת כשמישהו מבקש תור.`;
          }
          return `פתח את עמוד האתר ופרסם קישור הזמנות, ואז שים אותו במקום שבו לקוחות כבר מחפשים אותך: חתימת המייל, פרופיל הוואטסאפ, והתשובה שאת שולחת כשמישהו מבקש תור.`;
        })(),
        cash_ar_overdue: `שלח תזכורות תשלום ללקוחות עם חשבוניות בפיגור. זה יכול לעזור לגבות עד ${formatMoney(impact, currency)}.`,
        cash_booking_unpaid: `בקש את התשלום לפני הפגישה. מומלץ להתחיל מהפגישה הקרובה ביותר.`,
        cash_work_unbilled: `שלח חשבונית על העבודה שכבר בוצעה, החל מהוותיקה ביותר.`,
        biz_stopped_together: `בדוק מה השתנה באותו שבוע.`,
        cash_cancelled_unrefunded: `עבור על כל אחת והחלט אם להחזיר את הכסף או להשאיר אותו לפי מדיניות הביטול שלך.`,
        conv_decline_reason: `עבור על ההצעות שנדחו וראה אם משהו בהצגת המחיר או בהיקף העבודה כדאי לבדוק.`,
        ret_cancel_pattern: `בדוק את הביטולים האחרונים וראה אם יש כאן דפוס שאפשר לשנות.`,
        cash_income_drop: `בדוק מה השתנה: פחות עבודה, פחות פניות, או תשלומים שטרם נגבו.`,
        cash_client_concentration: `שווה לחזק את הקשר איתם, ובמקביל להרחיב את בסיס הלקוחות.`,
        conv_quote_acceptance_drop: `בדוק מה השתנה: המחיר, ההיקף, או כמה מהר חוזרים ללקוח.`,
        web_mobile_conversion_gap: `פתח את האתר בטלפון שלך ובדוק את המסלול עד יצירת הקשר.`,
        web_page_no_conversions: recPageKind === 'landing'
          ? `דף נחיתה צריך לבקש דבר אחד. צמצם אותו לבקשה הזאת ושים אותה במקום שלא צריך לגלול כדי למצוא.`
          : `בדוק שיש בעמוד דרך ברורה ליצור קשר או לקבוע פגישה.`,
        cash_cards_expiring: `שלח להם בקשה לעדכן את פרטי התשלום לפני מועד החיוב הבא.`,
        pricing_discount_abuse: `עבור על ההנחות של החודש האחרון ובדוק אם המחירון עצמו צריך לעלות.`,
        ret_reschedule_churn: `שאל אותם אם השעה עדיין מתאימה. לפעמים זה רק צריך מועד קבוע אחר, ולפעמים זו ההזדמנות האחרונה לשמור עליהם.`,
        ret_package_ending: `דבר איתם על הבלוק הבא בפגישה הקרובה, בזמן שהם עדיין מגיעים. שלח הצעת מחיר להמשך.`,
        ret_client_base_drift: `אל תפנה ללקוחות אחד אחד. בדוק מה השתנה סביב הכסף והזמן: מתי יוצאות החשבוניות, כמה זמן אתה נותן לשלם, אם קישור התשלום עדיין עובד, ואם עליית מחיר נפלה לא טוב.`,
        web_link_not_converting: `לחץ בעצמך על הקישור ותראה מה הלקוח רואה: אם יש זמנים פנויים, אם המחיר ברור, וכמה פרטים אתה מבקש ממישהו שעוד לא מכיר אותך.`,
        web_link_dead_destination: `ערוך את הקישור ועדכן את כתובת היעד לכתובת הציבורית של העסק. הדרך לוודא: פתח את הקישור בטלפון עם אינטרנט סלולרי, לא ברשת המשרד.`,
        conv_no_next_step: `עבור על הרשימה וקבע לכל אחד צעד הבא - פגישה, משימה או פנייה.`,
        cash_revenue_at_risk: `התחל מהחשבוניות שכבר נשלחו - זה הכסף שכבר סוכם.`,
        conv_stage_dropoff: `פנה לאנשים שנתקעו בשלב הזה ובדוק מה עוצר אותם.`,
        conv_service_rate_drop: `בדוק מה השתנה - המחיר, ההצעה, או מה שקורה אחרי הפגישה הראשונה.`,
        cash_payment_issues: this.getPaymentIssueRecommendationHe(issueType, detection, currency),
        ret_no_show_spike: `הפעל תזכורת 24 שעות לפני כל פגישה.`,
        sales_stalled: `ענה קודם לפנייה הוותיקה ביותר, ואז המשך משם.`,
        sales_reply_slow: `הפעל התראות על פניות חדשות, ושמור תשובה שאפשר לשלוח בלחיצה אחת.`,
        ops_utilization_low: `הצע את המשבצות הפנויות השבוע ללקוחות קודמים, מהוותיקים שבהם.`,
        crm_cold_leads: `שלח לכל אחד מהם הודעה אישית קצרה, מהוותיק ביותר.`,
        acq_traffic_drop: `בדוק אם המודעות עדיין רצות, ואם פורסם משהו השבוע.`,
        acq_low_conversion: `בדוק כמה קל להזמין או לפנות מהאתר: כמה קליקים זה לוקח, ואם הכפתור בולט בעמוד הראשון.`,
        ret_cancellation_spike: `בקש מקדמה בעת ההזמנה, כך שביטול יעלה גם ללקוח ולא רק לך.`,
        conv_pipeline_stuck: `פנה לאנשים ברשימה ושאל מה הם מחכים לו.`,
        conv_followup_overdue: `נקה היום את המעקבים באיחור, מהוותיק ביותר.`,
        conv_source_underperform: `הפנה את ההוצאה הבאה למקום שבו פניות כבר הופכות לפגישות, לא לכאן.`,
        conv_abandoned_bookings: `בדקו את עמוד ההזמנה של השירות שחוזר על עצמו ברשימה: מחיר, אורך הטופס או שלב התשלום. כל מי שהשאיר פרטים כבר קיבל הודעה אחת עם קישור חזרה.`,
        crm_engagement_decay: `שלח לכל אחד מהלקוחות האלה הודעה אישית קצרה.`,
        ret_repeat_booking_low: `בקש מלקוחות חדשים להזמין את הפגישה הבאה לפני שהם עוזבים.`,
        ops_last_minute_cancels: `קבע חלון ביטול של 24 שעות, או בקש מקדמה בעת ההזמנה.`,
        ops_service_performance: `פתח את השירותים שחוזרים כאן והשווה את המחיר והאורך שלהם לאלה שנמכרים.`,
        ops_peak_unutilized: `שלח אימייל קידום מכירות המדגיש משבצות פנויות בשעות העמוסות שלך.`,
        web_missing_cta: `הוסף לעמודים האלה כפתור שכתוב בו הזמן עכשיו, או צור קשר.`,
        web_incomplete_content: `השלם את החלקים שעדיין ריקים.`,
        cash_ar_aging: `התקשר ללקוחות שהחשבוניות שלהם עברו 60 יום, מהגדולה ביותר.`,
        cash_refund_pattern: `קרא את הסיבה שנרשמה בכל החזר, והתקשר ללקוחות שנתנו את אותה סיבה.`,
        cash_payout_blocked: `השלם את הגדרת חשבון ה-Stripe מיד כדי לשחרר העברות ולהתחיל לקבל כספים.`,
        /*
         * It points at the agents list rather than repeating the reason.
         *
         * The reason the execution layer stored is English, because
         * `toUserFacing` writes one language. Pasting it into a Hebrew sentence
         * would hand a Hebrew-speaking owner a line half in another language,
         * which reads worse than a clear instruction about where to look. The
         * list shows the reason beside the agent, in the one place that can
         * also switch it back on.
         */
        agents_stopped: `פתח את רשימת הסוכנים בתחתית לוח הבקרה כדי לראות מה נכשל, תקן את מה שכתוב שם והפעל את הסוכן מחדש.`,
        pricing_intro_offer_stuck: `צור רצף מעקב למשתמשי מבצע היכרות. הצע תמריץ מוגבל בזמן להמרה למחיר מלא.`,
      };
      return hebrewRecommendations[detection.detectorId] || `לא נכתב צעד עבור התובנה הזאת.`;
    }

    /* Spanish: consulted, then falls through to English. See the title builder. */
    if (language === 'es') {
      const spanishRecommendations: Record<string, string> = {
        agents_stopped: `Abre la lista de agentes al final del panel para ver qué ha fallado, corrige lo que indique y vuelve a activarlo.`,
      };

      const spanish = spanishRecommendations[detection.detectorId];
      if (spanish) return spanish;
    }

    // English recommendations (default)
    const recommendations: Record<string, string> = {
      sys_automation_unadopted: `Switch the automation on and I will take this from here. You can turn it off any time.`,
      toil_manual_booking_entry: (() => {
        const broken = Number(detection.processParameters?.broken_links) || 0;
        const usable = Number(detection.processParameters?.usable_links) || 0;
        /*
         * Three different situations, three different instructions. Telling an
         * owner whose only link points at localhost to "share your link" is
         * worse than silence -- the dead-link card is warning her about that
         * same address.
         */
        if (broken > 0 && usable === 0) {
          return `Open your website page and fix the link you already have — it does not open for anyone but you. Once it works, put it in your email signature and your WhatsApp profile.`;
        }
        if (usable > 0) {
          return `Open your website page, copy your booking link, and put it where clients already look for you: your email signature, your WhatsApp profile, the reply you send when somebody asks for a time.`;
        }
        return `Open your website page and publish a booking link, then put it where clients already look for you: your email signature, your WhatsApp profile, the reply you send when somebody asks for a time.`;
      })(),
      cash_ar_overdue: `Send payment reminders to clients with overdue invoices. This could help recover up to ${formatMoney(impact, currency)}.`,
      cash_booking_unpaid: `Request payment before the appointment, starting with the soonest one.`,
      cash_work_unbilled: `Invoice the work you have already done, starting with the oldest.`,
      biz_stopped_together: `Check what changed that week.`,
      cash_cancelled_unrefunded: `Go through each one and decide whether to refund it or keep it under your cancellation policy.`,
      conv_decline_reason: `Look at the quotes that were turned down and see whether the pricing or the scope is worth revisiting.`,
      ret_cancel_pattern: `Look through the recent cancellations and see whether there is something here you can change.`,
      cash_income_drop: `Look at what changed: less work booked, fewer enquiries, or payments not yet collected.`,
      cash_client_concentration: `Worth looking after that relationship, and worth widening the base alongside it.`,
      conv_quote_acceptance_drop: `Look at what changed: the price, the scope, or how quickly you get back to people.`,
      web_mobile_conversion_gap: `Open your own site on your phone and walk through booking, start to finish.`,
      web_page_no_conversions: recPageKind === 'landing'
        ? `A landing page should ask for one thing. Cut it back to that one ask and put it where nobody has to scroll to find it.`
        : `Check each one has an obvious way to get in touch or book.`,
      cash_cards_expiring: `Send them a request to update their payment details before the next charge is due.`,
      pricing_discount_abuse: `Go through last month's discounts and ask whether the list price itself should move.`,
      ret_reschedule_churn: `Ask whether the time still suits them. Sometimes it just needs a different regular slot, and sometimes this is the last chance to keep them.`,
      ret_package_ending: `Raise the next block at their last session, while they are still coming. Send a proposal for it.`,
      /* Deliberately not "contact these clients": the finding is that this is
         not about them, and a chaser aimed at the cohort would be wrong. */
      ret_client_base_drift: `Do not chase people one by one. Look at what changed around the money and the time: when invoices go out, how long you give people to pay, whether the payment link still works, and whether a price rise landed badly.`,
      web_link_not_converting: `Click it yourself and see what a stranger sees: whether there are times free, whether the price is clear, and how much you are asking of someone who has not met you yet.`,
      web_link_dead_destination: `Edit the link and point it at your public address. The way to be sure it is fixed: open it on your phone over mobile data, not on your own network.`,
      conv_no_next_step: `Go through the list and give each person a next step — a booking, a task, or a message.`,
      cash_revenue_at_risk: `Start with what has already been invoiced — that money is agreed, only uncollected.`,
      conv_stage_dropoff: `Reach out to the people stuck at this step and find out what is holding them.`,
      conv_service_rate_drop: `Look at what changed — the price, the offer, or what happens after the first session.`,
      cash_payment_issues: this.getPaymentIssueRecommendation(issueType, detection, currency),
      ret_no_show_spike: `Turn on a reminder 24 hours before each appointment.`,
      sales_stalled: `Answer the oldest enquiry first, then work forward.`,
      sales_reply_slow: `Turn on notifications for new enquiries, and save a reply you can send in one tap.`,
      ops_utilization_low: `Offer this week's free slots to past clients, starting with the ones you have not seen longest.`,
      crm_cold_leads: `Send each of them a short personal message, starting with the oldest.`,
      acq_traffic_drop: `Check whether your ads are still running, and whether anything was published this week.`,
      acq_low_conversion: `Check how easily a visitor can book or get in touch: how many clicks it takes, and whether the button is visible without scrolling.`,
      ret_cancellation_spike: `Ask for a deposit at booking, so a cancelled slot costs the client something too.`,
      conv_pipeline_stuck: `Contact the people on this list and ask what they are waiting for.`,
      conv_followup_overdue: `Clear the overdue follow-ups today, oldest first.`,
      conv_source_underperform: `Put the next spend where enquiries already turn into bookings, not here.`,
      conv_abandoned_bookings: `Look at the booking page for the service that keeps appearing: its price, the length of the form, or the payment step itself. Everyone who left details has already had one message with a link back.`,
      crm_engagement_decay: `Send each of these clients a short personal message.`,
      ret_repeat_booking_low: `Ask first-time clients to book their next appointment before they leave.`,
      ops_last_minute_cancels: `Set a 24-hour cancellation window, or ask for a deposit at booking.`,
      ops_service_performance: `Open the services that keep appearing here and compare their price and length with the ones that sell.`,
      ops_peak_unutilized: `Send a promotional email highlighting available slots during your normally busy hours.`,
      web_missing_cta: `Add a button that says Book Now, or Contact Us, to these pages.`,
      web_incomplete_content: `Fill in the sections that are still empty.`,
      cash_ar_aging: `Call the clients whose invoices are past 60 days, starting with the largest.`,
      cash_refund_pattern: `Read the reason recorded on each refund, and call the clients who gave the same one.`,
      cash_payout_blocked: `Complete your Stripe account setup immediately to unblock payouts and start receiving funds.`,
      agents_stopped: `Open the agents list at the bottom of your dashboard to see what failed, fix what it names and switch the agent back on.`,
      pricing_intro_offer_stuck: `Message the people still on the intro price and offer them a date to start at your full price.`,
    };

    return recommendations[detection.detectorId] || `This one has no step written for it yet.`;
  }

  /**
   * Get Hebrew recommendation for payment issues
   */
  private getPaymentIssueRecommendationHe(issueType: string | undefined, detection: DetectionResult, currency: string = 'USD'): string {
    const impact = detection.estimatedImpactUsd || 0;

    switch (issueType) {
      case 'failed':
        return `צור קשר עם לקוחות עם תשלומים כושלים כדי לעדכן אמצעי תשלום או לנסות שוב. זה יכול לשחזר עד ${formatMoney(impact, currency)}.`;
      case 'pending':
        return `אשר את ההעברות הבנקאיות שהגיעו, ורדוף אחרי אלה שלא.`;
      case 'refunded':
        return `קרא את הסיבה שנרשמה בכל החזר, והתקשר ללקוחות שנתנו את אותה סיבה.`;
      default:
        return `פתח את רשימת התשלומים כדי לראות באילו מדובר.`;
    }
  }

  /**
   * Get recommendation for payment issues based on issue type
   */
  private getPaymentIssueRecommendation(issueType: string | undefined, detection: DetectionResult, currency: string = 'USD'): string {
    switch (issueType) {
      case 'failed':
        return `Contact clients with failed payments to update their payment method or retry the charge. This could recover up to ${formatMoney(detection.estimatedImpactUsd, currency)}.`;
      case 'pending':
        return `Confirm the bank transfers that have arrived, and chase the ones that have not.`;
      case 'refunded':
        return `Read the reason recorded on each refund, and call the clients who gave the same one.`;
      default:
        return `Open the payments list to see which ones these are.`;
    }
  }

  // ===========================
  // Correlated Insights Methods
  // ===========================

  /**
   * Create a correlated insight from correlation engine output
   * This creates a parent insight with the unified story and links child insights
   * If an active correlated insight for this pattern already exists, update it instead
   */
  async createCorrelatedInsight(
    userId: string,
    correlatedInsight: CorrelatedInsight,
    childInsightIds: string[],
    ids: InsightRunIds,
    /** Agents already doing this work — see `saveCorrelationResults`. */
    coveredBy: readonly string[] = [],
    /** See `CreateInsightParams.forceRestate`. */
    forceRestate = false
  ): Promise<RepositoryResult<Insight>> {
    try {
      const detectorId = correlatedDetectorId(correlatedInsight.patternId);

      // Check if there's already an active correlated insight for this pattern
      const { data: existingInsights } = await this.supabase
        .from('insights')
        /* The figures too, so the branch below can tell whether the words
           still describe them — see `restated` there. */
        .select('id, estimated_impact_usd, severity, contributing_insight_ids')
        .eq('user_id', userId)
        .eq('detector_id', detectorId)
        .eq('is_correlated', true)
        .in('status', OPEN_STATUSES)
        .order('created_at', { ascending: false })
        .limit(1);

      const existingInsight = existingInsights?.[0];

      // If an active correlated insight exists, update it instead of creating a new one
      if (existingInsight) {
        logger.info(
          { userId, insightId: existingInsight.id, patternId: correlatedInsight.patternId },
          'Updating existing correlated insight instead of creating duplicate'
        );

        /*
         * ───────────────────────────────────────────────────────────────────
         * THE WORDS FOLLOW THE FIGURES HERE TOO.
         *
         * This branch refreshed the numbers and never the sentence. A
         * correlated card's title, story and recommendation were written ONCE,
         * when it was first raised, and kept for as long as it stayed open —
         * so a card could read "7 leads have gone cold" beside an impact
         * figure recomputed from twelve, and no prompt fix could ever reach a
         * card already on a dashboard.
         *
         * The standalone path has had `restateIfChanged` for exactly this. The
         * correlated path is the same rule: rewrite when what the sentence
         * describes has moved, and otherwise leave the words alone, because a
         * rewrite is an LLM call and an unchanged finding does not need one.
         *
         * `contributing_insight_ids` is part of the comparison on purpose: the
         * pattern can keep its impact while a different detector joins or
         * leaves it, and the story names the contributors by what they found.
         * ───────────────────────────────────────────────────────────────────
         */
        const storedContributors = ((existingInsight as { contributing_insight_ids?: string[] | null })
          .contributing_insight_ids ?? []).slice().sort();
        const freshContributors = [...childInsightIds].sort();

        const moved =
          forceRestate ||
          (existingInsight as { severity?: string | null }).severity !== correlatedInsight.severity ||
          !near(
            (existingInsight as { estimated_impact_usd?: number | null }).estimated_impact_usd,
            correlatedInsight.totalImpactUsd
          ) ||
          storedContributors.join('|') !== freshContributors.join('|');

        let restated: Partial<Pick<Insight, 'title' | 'description' | 'recommendation'>> = {};

        /*
         * Hoisted above `moved` because the UPDATE below needs it too, not
         * only the narrator.
         *
         * Correlated rows were created with `affected_count: 0` and no entity
         * ids, and an existing row takes this update path forever, so fixing
         * only the insert would have left every card already on a dashboard
         * reading zero. A zero here is not cosmetic: `riskOfInaction` has
         * neither money nor a count to speak from, which is exactly why the
         * top card still said "the problem continues" while four contributing
         * findings sat underneath it.
         */
        const distinct = await this.distinctSubjectsOf(userId, childInsightIds);

        if (moved) {
          try {
            const businessContext = await this.getUserBusinessContext(userId);
            const { title, story, recommendation } = await this.generateCorrelatedContent(
              correlatedInsight,
              userId,
              businessContext,
              ids,
              coveredBy,
              distinct
            );
            restated = { title, description: story, recommendation };

            logger.info(
              { userId, insightId: existingInsight.id, patternId: correlatedInsight.patternId },
              'Correlated figures moved; sentence rewritten'
            );
          } catch (err) {
            /* Keeping the previous wording beats failing the card. */
            logger.error(
              { err, userId, insightId: existingInsight.id },
              'Could not rewrite the correlated sentence; keeping the previous wording'
            );
          }
        }

        const { data: updated, error: updateError } = await this.supabase
          .from('insights')
          .update({
            ...restated,
            detection_run_id: ids.runId,
            severity: correlatedInsight.severity,
            estimated_impact_usd: correlatedInsight.totalImpactUsd,
            total_correlated_impact_usd: correlatedInsight.totalImpactUsd,
            priority_score: correlatedInsight.priority,
            contributing_insight_ids: childInsightIds,
            /* The union, recounted every run: contributors come and go. */
            affected_count: distinct?.count ?? 0,
            affected_entity_ids: distinct?.ids ?? null,
            affected_entity_type: distinct?.entityType ?? null,
            /*
             * Inherited from the children, so the summary card cannot deny the
             * agent its own parts are crediting. See `distinctSubjectsOf`.
             */
            process_parameters: distinct?.handledBy
              ? { handled_by: distinct.handledBy }
              : {},
            detected_at: correlatedInsight.detectedAt.toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingInsight.id)
          .eq('user_id', userId)
          .select()
          .single();

        if (updateError) throw updateError;

        // Update child insights to link to parent
        if (childInsightIds.length > 0) {
          await this.supabase
            .from('insights')
            .update({ correlation_parent_id: existingInsight.id })
            .in('id', childInsightIds)
            .eq('user_id', userId);
        }

        return { data: updated, error: null };
      }

      const businessContext = await this.getUserBusinessContext(userId);

      logger.debug(
        {
          userId,
          patternId: correlatedInsight.patternId,
          vertical: businessContext.vertical,
          language: businessContext.language
        },
        'Generating correlated content with business context'
      );

      // Generate personalized story using LLM with vertical-aware language
      const distinct = await this.distinctSubjectsOf(userId, childInsightIds);
      const { story, title, recommendation } = await this.generateCorrelatedContent(
        correlatedInsight,
        userId,
        businessContext,
        ids,
        coveredBy,
        distinct
      );

      const { data, error } = await this.supabase
        .from('insights')
        .insert({
          user_id: userId,
          detector_id: correlatedDetectorId(correlatedInsight.patternId),
          detection_run_id: ids.runId,
          category: this.mapCorrelationCategoryToBusinessCategory(correlatedInsight.category),
          severity: correlatedInsight.severity,
          title,
          description: story,
          story,
          recommendation,
          estimated_impact_usd: correlatedInsight.totalImpactUsd,
          total_correlated_impact_usd: correlatedInsight.totalImpactUsd,
          impact_direction: correlatedInsight.impactDirection === 'gain' ? 'opportunity' : 'loss',
          priority_score: correlatedInsight.priority,
          status: 'new',
          is_correlated: true,
          /*
           * The UNION of the children's subjects, not the sum of their counts.
           *
           * These were left unset, so every correlated card stored
           * `affected_count: 0` and no entity ids. Three consequences, all
           * live: the card could state no risk at all (`riskOfInaction` has
           * neither money nor a count to work from, which is why the top card
           * still read "the problem continues"); the entity partition could
           * not see it, so it was exempt from the INV-5 overlap check it most
           * needed; and nothing contradicted a narrator adding 7 + 6 + 2 + 9.
           */
          affected_count: distinct?.count ?? 0,
          affected_entity_ids: distinct?.ids ?? null,
          affected_entity_type: distinct?.entityType ?? null,
          /*
           * Inherited from the children, so the summary card cannot deny the
           * agent its own parts are crediting. See `distinctSubjectsOf`.
           */
          process_parameters: distinct?.handledBy
            ? { handled_by: distinct.handledBy }
            : {},
          correlation_pattern_id: correlatedInsight.patternId,
          contributing_insight_ids: childInsightIds,
          // The language the story above was written in. This was a bare
          // `language` shorthand with no such variable in scope, so every
          // correlated insight save threw a ReferenceError before reaching the
          // database.
          language: businessContext.language,
          detected_at: correlatedInsight.detectedAt.toISOString(),
        })
        .select()
        .single();

      if (error) throw error;

      // Update child insights to link to parent
      if (childInsightIds.length > 0) {
        await this.supabase
          .from('insights')
          .update({ correlation_parent_id: data.id })
          .in('id', childInsightIds)
          .eq('user_id', userId);
      }

      // Attach contributing insights for UI display
      const enrichedData: Insight = {
        ...data,
        contributing_insights: correlatedInsight.contributingInsights.map((ci) => ({
          detector_id: ci.detectorId,
          detector_name: ci.detectorName,
          severity: ci.severity,
          summary: ci.summary,
          impact_usd: ci.impactUsd,
        })),
      };

      logger.info(
        {
          userId,
          insightId: data.id,
          patternId: correlatedInsight.patternId,
          childCount: childInsightIds.length,
          totalImpact: correlatedInsight.totalImpactUsd,
        },
        'Correlated insight created'
      );

      return { data: enrichedData, error: null };
    } catch (error) {
      logger.error({ err: error }, 'Failed to create correlated insight');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Generate localized content for correlated insight using LLM
   */

  /**
   * Agent-handled rows that no OPEN row already speaks for.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * `automated` is not in `OPEN_STATUSES`, so `create` does not find it when
   * the detector fires again and inserts a SIBLING beside it — the same
   * duplicate-generator shape that `snoozed` had before D5. Those duplicates
   * were invisible while the bucket was hidden, and surfacing the bucket
   * surfaced them: `cash_ar_overdue` appeared twice in one deck, once viewed
   * and once automated.
   *
   * Dropping the stale half is right rather than merely tidy: the open row is
   * the one this run refreshed, so it carries the current figures and the
   * current `handled_by`, and the automated row is a snapshot from whenever
   * the owner pressed the button.
   * ─────────────────────────────────────────────────────────────────────────
   */
  private automatedWithoutOpenTwin<T extends { detector_id?: string | null }>(
    automated: T[],
    open: Array<{ detector_id?: string | null }>
  ): T[] {
    const spokenFor = new Set(
      open.map(row => row.detector_id).filter((id): id is string => typeof id === 'string')
    );
    /*
     * Fails OPEN. A row whose `detector_id` is unreadable cannot be PROVED to
     * have a twin, and the direction that costs least is showing it: a
     * duplicate is visible and annoying, a hand-off silently dropped is the
     * thing nobody ever discovers.
     */
    return automated.filter(
      row => typeof row.detector_id !== 'string' || !spokenFor.has(row.detector_id)
    );
  }

  /**
   * How many DISTINCT subjects a correlated finding is really about.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE CARD THAT COUNTED EIGHT PEOPLE AS TWENTY-FOUR
   *
   * Reported by the owner, pointing at the top card on their own dashboard:
   * "we do not have 9 customers". The card read
   *
   *   "7 לידים שהפכו לקרים ו-6 אנשי קשר תקועים בפייפליין. בנוסף, יש 2 עסקאות
   *    שלא זזו כבר שבועות ו-9 אנשים שאין להם שום צעד הבא"
   *
   * 7 + 6 + 2 + 9 = 24 people. The account has EIGHT. Nothing was hallucinated:
   * the narrator was handed four contributing signals and faithfully reported
   * each one's own count. The error is that the four overlap almost entirely —
   * `crm_cold_leads`, `conv_pipeline_stuck`, `sales_stalled` and
   * `conv_no_next_step` are largely the same people seen four ways, which the
   * entity partition measured directly: 7 contacts named by more than one card.
   *
   * A correlated insight exists to say "these are one problem". Reciting its
   * parts as if they were separate populations is the opposite of that, and no
   * prompt rule can fix it, because every individual number it was given is
   * true. The narrator needs the UNION, as a fact, and an instruction not to
   * add the parts.
   *
   * Returns null when the children carry no entity ids at all — then we do not
   * know the distinct count, and INV-1 says an unknown may not be rendered as
   * a number. The prompt simply gets no union line.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async distinctSubjectsOf(
    userId: string,
    childInsightIds: readonly string[]
  ): Promise<{
    count: number;
    entityType: string | null;
    ids: string[];
    /**
     * The agents covering the CHILDREN, inherited by the parent.
     *
     * ─────────────────────────────────────────────────────────────────────
     * A CORRELATED CARD THAT CALLED ITS OWN AGENT A STRANGER.
     *
     * Reported by the owner on card 2. `correlated_cash_flow_warning` showed
     * "אף אחד לא מטפל בזה. זה דורש אותך." and, four lines below in its own
     * recommendation, "הסוכן שלך כבר מטפל בגבייה של החשבוניות באיחור".
     *
     * Coverage is resolved per DETECTOR, and `correlated_cash_flow_warning`
     * is not a detector any agent claims — it is a pattern over
     * `cash_ar_overdue` and `cash_ar_aging`, BOTH of which are covered by the
     * invoice chaser. The parent inherited none of it, so the one card that
     * summarises the covered work was the one card that denied it.
     *
     * Inherited rather than re-derived: the children's `handled_by` was
     * written by this same run from `agentCoverage`, so taking the union
     * cannot disagree with what the child cards say.
     * ─────────────────────────────────────────────────────────────────────
     */
    handledBy: { agents: string[]; covered_to_day: number | null } | null;
  } | null> {
    if (childInsightIds.length === 0) return null;

    const { data, error } = await this.supabase
      .from('insights')
      .select('affected_entity_ids, affected_entity_type, process_parameters')
      .in('id', [...childInsightIds])
      .eq('user_id', userId);

    if (error) {
      /*
       * Fails to SILENCE, not to a guess. An unreadable union means the card
       * states no combined figure, which is worse copy and honest; inventing
       * one would be the defect this method exists to remove.
       */
      logger.warn(
        { err: error, userId, children: childInsightIds.length },
        'Could not read contributing insights; correlated card will state no combined count'
      );
      return null;
    }

    const ids = new Set<string>();
    const types = new Set<string>();
    const agents = new Set<string>();
    let coveredToDay: number | null = null;

    for (const row of data ?? []) {
      const list = (row as { affected_entity_ids?: string[] | null }).affected_entity_ids;
      const type = (row as { affected_entity_type?: string | null }).affected_entity_type;

      const handled = (
        (row as { process_parameters?: Record<string, unknown> | null }).process_parameters ?? {}
      ).handled_by as { agents?: string[]; covered_to_day?: number | null } | undefined;
      if (Array.isArray(handled?.agents)) {
        for (const name of handled.agents) {
          if (typeof name === 'string' && name !== '') agents.add(name);
        }
      }
      /*
       * The FURTHEST any of them reaches. Two agents on one parent means
       * either acting is enough, so the longer window is the honest one —
       * the same rule `agentCoverage` uses when two agents share a gap.
       */
      if (typeof handled?.covered_to_day === 'number') {
        coveredToDay = coveredToDay === null
          ? handled.covered_to_day
          : Math.max(coveredToDay, handled.covered_to_day);
      }
      if (Array.isArray(list)) {
        for (const raw of list) {
          if (typeof raw !== 'string') continue;
          const id = raw.trim().toLowerCase();
          if (id !== '') ids.add(id);
        }
      }
      if (typeof type === 'string' && type !== '') types.add(type);
    }

    const handledBy = agents.size > 0
      ? { agents: [...agents].sort(), covered_to_day: coveredToDay }
      : null;

    /*
     * No subjects but a covered child still matters: the parent must not go
     * on claiming nobody is handling it just because it could not count the
     * people. Returning a zero-count record keeps the coverage.
     */
    if (ids.size === 0) {
      return handledBy ? { count: 0, entityType: null, ids: [], handledBy } : null;
    }

    return {
      count: ids.size,
      handledBy,
      /*
       * One type or none. Children of mixed types (invoices AND contacts) have
       * no single noun, and picking one would mislabel the other half — INV-2.
       */
      entityType: types.size === 1 ? [...types][0] : null,
      ids: [...ids],
    };
  }

  private async generateCorrelatedContent(
    correlatedInsight: CorrelatedInsight,
    userId: string,
    businessContext: BusinessContext,
    ids: InsightRunIds,
    coveredBy: readonly string[] = [],
    /** The distinct subjects behind the signals. See `distinctSubjectsOf`. */
    distinct: { count: number; entityType: string | null } | null = null
  ): Promise<{ story: string; title: string; recommendation: string }> {
    try {
      const settings = await resolveBosLlmSettings('insights', 'correlated_insight');
      if (!settings.enabled) {
        logger.info({ reason: 'disabled' }, 'Correlated insight AI is switched off; using the templates');
        return this.generateCorrelatedContentFallback(
          correlatedInsight,
          businessContext.language,
          businessContext.currency
        );
      }

      const provider = ProviderFactory.getProvider(PROVIDERS.OPENAI);

      const languageNames: Record<string, string> = {
        en: 'English',
        he: 'Hebrew',
        es: 'Spanish',
      };
      const langName = languageNames[businessContext.language] || 'English';

      // Get vertical configuration
      const verticalConfig = getVerticalConfig(businessContext.vertical);
      const verticalDescriptor = getVerticalDescriptor(businessContext.vertical, businessContext.company_size);
      const terminologyInstruction = buildTerminologyInstruction(businessContext.vertical, businessContext.language);

      // Build context from contributing insights
      const signals = correlatedInsight.contributingInsights
        .map((ci) => `- ${ci.detectorName}: ${ci.summary}`)
        .join('\n');

      const prompt = `You are a business advisor for a ${verticalDescriptor}, explaining connected business issues.

Business Context:
- Type: ${businessContext.vertical || 'general business'}${businessContext.sub_vertical ? ` (${businessContext.sub_vertical})` : ''}
- Company size: ${businessContext.company_size || 'solo'}
- Language: ${langName}

Pattern detected: ${correlatedInsight.patternName}
Category: ${correlatedInsight.category}
Severity: ${correlatedInsight.severity}
Total financial impact: ${formatMoney(correlatedInsight.totalImpactUsd, businessContext.currency)}

Individual signals detected:
${signals}
${
        distinct
          ? `
THESE SIGNALS ARE ABOUT THE SAME ${distinct.count} ${distinct.entityType ?? 'records'} SEEN SEVERAL WAYS.
That is the real number, counted once. The per-signal counts above OVERLAP:
adding them up gives a total this business does not have. An owner read
"7 leads, 6 contacts, 2 deals and 9 people" about ${distinct.count} people.
- State ${distinct.count} as the number affected, or state no total at all.
- NEVER add the signal counts together, and never present them as separate groups.
- You may name what is happening to them (gone cold, stuck, no next step) without
  implying each description is a different set of people.
`
          : `
The per-signal counts above may OVERLAP, so they may not be added together.
State no combined total: describe what is happening without a number for it.
`
      }

Original story template: "${correlatedInsight.story}"
Original action recommendation: "${correlatedInsight.action}"

TONE & STYLE GUIDELINES:
${verticalConfig.toneGuidelines}

${terminologyInstruction}

${
        coveredBy.length > 0
          ? `ALREADY BEING HANDLED BY THE OWNER'S OWN AGENTS:
${coveredBy.map((name) => `- ${name}`).join('\n')}

These agents are running on a schedule this owner set up. DO NOT tell them to do
this work by hand. Say that the agent is already on it, and recommend only what
the agent cannot do — a decision, a phone call to somebody it has already
written to, or switching on something that is off. A recommendation to "reach
out to each of them" when an agent is reaching out to each of them reads as
though we have not looked at their business.

`
          : ''
      }WRITING STYLE:
- Use simple, conversational language - like explaining to a friend over coffee
- Avoid business jargon - use plain everyday terms
- Tell a UNIFIED STORY that shows how these issues are connected
- Be empathetic and supportive, not alarming
- Give clear, achievable next steps

Generate compelling, personalized content that connects these signals into one coherent narrative.

Requirements:
- The title should be attention-grabbing and convey what's happening (max 60 chars)
- The story should explain HOW these issues are connected and WHY it matters in plain language
- The recommendation should give clear, prioritized next steps a busy owner can act on today
- Use specific numbers from the data, and only numbers that appear above
- ${langName === 'Hebrew' ? 'Use ₪ instead of $ for currency' : 'Use $ for currency'}
- Never write that the OWNER identified or detected something. We detected it

Generate in ${langName} language. Respond with ONLY a JSON object (no markdown, no code blocks):
{
  "title": "Short attention-grabbing title that explains the pattern",
  "story": "2-3 sentences in plain language connecting these issues into one story",
  "recommendation": "1-2 clear, actionable sentences with prioritized steps"
}`;

      const { result: response } = await withModelFallback(settings, (model) =>
        provider.chatCompletion(
          {
            messages: [{ role: 'user' as const, content: prompt }],
            model,
            ...(settings.temperature !== undefined ? { temperature: settings.temperature } : {}),
            max_tokens: 400,
          },
          buildBosCallContext({
            userId,
            area: 'insights',
            callName: 'correlated_insight',
            groupId: ids.groupId,
          })
        )
      );

      const content = response.choices[0]?.message?.content?.trim() || '';
      const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const parsed = JSON.parse(jsonStr);

      /*
       * A reply missing a field falls back to the LOCALISED text, not to the
       * raw pattern.
       *
       * `correlatedInsight.story`, `.patternName` and `.action` all come from
       * `patterns.ts` and are hardcoded English, so `parsed.story || story`
       * put an English sentence on a Hebrew card whenever the model returned
       * valid JSON with a field missing — which a JSON parse cannot catch,
       * because the reply is well formed. Reusing the fallback keeps one
       * localised answer per language instead of two half-translated paths.
       */
      const localised = this.generateCorrelatedContentFallback(
        correlatedInsight,
        businessContext.language,
        businessContext.currency
      );

      return {
        title: parsed.title || localised.title,
        story: parsed.story || localised.story,
        recommendation: parsed.recommendation || localised.recommendation,
      };
    } catch (error) {
      logger.warn({ err: error }, 'LLM correlated content generation failed, using fallback');
      return this.generateCorrelatedContentFallback(correlatedInsight, businessContext.language, businessContext.currency);
    }
  }

  /**
   * Fallback for correlated content generation
   */
  private generateCorrelatedContentFallback(
    correlatedInsight: CorrelatedInsight,
    language: string,
    currency: string = 'USD'
  ): { story: string; title: string; recommendation: string } {
    const impact = correlatedInsight.totalImpactUsd;
    const count = correlatedInsight.contributingInsights.length;

    if (language === 'he') {
      const patternTitles: Record<string, string> = {
        funnel_breakdown: `משפך הרכישה שלך שבור - ${formatMoney(impact, currency)} בסיכון`,
        revenue_at_risk: `הכנסה בסיכון מ-${count} בעיות - ${formatMoney(impact, currency)}`,
        retention_crisis: `משבר שימור לקוחות - ${count} סימני אזהרה`,
        pipeline_stall: `הפייפליין תקוע - ${formatMoney(impact, currency)} בסיכון`,
        capacity_mismatch: `יש לך קיבולת אבל אין ביקוש`,
        service_health: `בעיות באיכות השירות זוהו`,
        website_crisis: `האתר שלך לא ממיר מבקרים`,
        cash_flow_warning: `אזהרת תזרים מזומנים - פעל עכשיו`,
        pricing_issue: `אסטרטגיית התמחור דורשת תשומת לב`,
        ops_inefficiency: `התפעול רץ לא ביעילות`,
      };

      const patternStories: Record<string, string> = {
        /*
         * No `${correlatedInsight.story}` here, deliberately.
         *
         * That field holds `patterns.ts`'s `storyTemplate`, which is hardcoded
         * ENGLISH — so this line used to produce a Hebrew sentence with an
         * English one spliced onto the end of it, on the card of an owner who
         * does not read English. Every other entry in this map stands on its
         * own and this one now does too.
         */
        funnel_breakdown: `מספר בעיות במשפך הרכישה שלך עובדות יחד נגדך. ${count} בעיות מקושרות מונעות מפניות להפוך ללקוחות.`,
        revenue_at_risk: `ההכנסה שלך בסיכון ממספר זוויות. ${count} בעיות מקושרות יוצרות חשיפה כוללת של ${formatMoney(impact, currency)}.`,
        retention_crisis: `הלקוחות שלך מתנתקים. ${count} סימני אזהרה מצביעים על בעיית שימור שדורשת תשומת לב מיידית.`,
        pipeline_stall: `הפייפליין שלך עומד. לידים קרים ועסקאות תקועות יחד מסכנים ${formatMoney(impact, currency)}.`,
        capacity_mismatch: `יש לך זמן פנוי אבל אין מספיק הזמנות. התנועה ירדה והיומן שלך לא מלא.`,
        service_health: `מספר סימנים מצביעים על בעיית איכות שירות. בדוק סיבות ביטולים ומשוב לקוחות.`,
        website_crisis: `האתר שלך מקבל תנועה אבל לא ממיר אותה. עמודים חסרים קריאות לפעולה ומבקרים עוזבים.`,
        cash_flow_warning: `בעיות תזרים מזומנים מתפתחות ממספר מקורות. פעל עכשיו כדי למנוע שיבושי תשלום.`,
        pricing_issue: `אסטרטגיית התמחור שלך דורשת תשומת לב. הנחות יתר ו/או המרת מבצעי היכרות נמוכה שוחקים הכנסות.`,
        ops_inefficiency: `התפעול לא ממקסם את הקיבולת שלך. שעות שיא ריקות ושירותים בביצועים נמוכים.`,
      };

      return {
        title: patternTitles[correlatedInsight.patternId] || `${count} בעיות מקושרות - ${formatMoney(impact, currency)} בסיכון`,
        /*
         * A pattern with no Hebrew entry gets a GENERIC HEBREW sentence, not
         * the English template. `|| correlatedInsight.story` was the silent
         * leak: any pattern added to `patterns.ts` without a line in the map
         * above — which is every future one, since the two files are edited
         * separately — put English prose on a Hebrew card.
         */
        story:
          patternStories[correlatedInsight.patternId] ||
          `${count} בעיות מקושרות זוהו בעסק שלך. בדוק את הפרטים כדי לראות מה משפיע על מה.`,
        recommendation: 'בדוק את הפרטים ונקוט בפעולה על הבעיות הדחופות ביותר קודם.',
      };
    }

    if (language === 'es') {
      /*
       * Spanish, added 2026-10-07.
       *
       * There was no branch at all, so a Spanish business reading a correlated
       * card on the fallback path got English. The fallback runs when the
       * `correlated_insight` area is switched off or its call fails, which is
       * exactly when the owner is least able to shrug it off.
       *
       * Written to match the Hebrew block's register: plain trade language,
       * second person, no jargon. Figures come from `formatMoney`, so the
       * currency symbol is the business's own.
       */
      const patternTitles: Record<string, string> = {
        funnel_breakdown: `Tu embudo de captación está roto - ${formatMoney(impact, currency)} en riesgo`,
        revenue_at_risk: `Ingresos en riesgo por ${count} problemas - ${formatMoney(impact, currency)}`,
        retention_crisis: `Crisis de retención de clientes - ${count} señales de alerta`,
        pipeline_stall: `Tu cartera de ventas está detenida - ${formatMoney(impact, currency)} en riesgo`,
        capacity_mismatch: `Tienes capacidad pero no demanda`,
        service_health: `Problemas de calidad en el servicio`,
        website_crisis: `Tu web no convierte visitantes`,
        cash_flow_warning: `Aviso de flujo de caja - actúa ahora`,
        pricing_issue: `Tu estrategia de precios necesita atención`,
        ops_inefficiency: `La operativa no está rindiendo`,
      };

      const patternStories: Record<string, string> = {
        funnel_breakdown: `Varios problemas de tu embudo de captación se están sumando. ${count} problemas conectados impiden que las consultas lleguen a ser clientes.`,
        revenue_at_risk: `Tus ingresos están en riesgo por varios frentes. ${count} problemas conectados suman una exposición de ${formatMoney(impact, currency)}.`,
        retention_crisis: `Tus clientes se están desvinculando. ${count} señales apuntan a un problema de retención que necesita atención inmediata.`,
        pipeline_stall: `Tu cartera de ventas está parada. Contactos fríos y acuerdos atascados ponen en riesgo ${formatMoney(impact, currency)}.`,
        capacity_mismatch: `Tienes horas libres y no suficientes reservas. El tráfico ha bajado y tu agenda no se llena.`,
        service_health: `Varias señales apuntan a un problema de calidad en el servicio. Revisa los motivos de cancelación y los comentarios de tus clientes.`,
        website_crisis: `Tu web recibe tráfico pero no lo convierte. Hay páginas sin llamada a la acción y los visitantes se marchan.`,
        cash_flow_warning: `Están surgiendo problemas de flujo de caja desde varios frentes. Actúa ahora para evitar cortes de pago.`,
        pricing_issue: `Tu estrategia de precios necesita atención. Demasiados descuentos, o una conversión baja de las ofertas de bienvenida, están erosionando los ingresos.`,
        ops_inefficiency: `La operativa no está aprovechando tu capacidad. Hay horas punta vacías y servicios con bajo rendimiento.`,
      };

      return {
        title:
          patternTitles[correlatedInsight.patternId] ||
          `${count} problemas conectados - ${formatMoney(impact, currency)} en riesgo`,
        // Never `correlatedInsight.story`: that field holds the English
        // template from `patterns.ts`. Same leak the Hebrew branch had.
        story:
          patternStories[correlatedInsight.patternId] ||
          `Se han detectado ${count} problemas conectados en tu negocio. Revisa los detalles para ver qué está afectando a qué.`,
        recommendation: 'Revisa los detalles y actúa primero sobre los problemas más urgentes.',
      };
    }

    // English fallback
    const patternTitles: Record<string, string> = {
      funnel_breakdown: `Your Acquisition Funnel is Broken - ${formatMoney(impact, currency)} at Risk`,
      revenue_at_risk: `Revenue at Risk from ${count} Issues - ${formatMoney(impact, currency)}`,
      retention_crisis: `Client Retention Crisis - ${count} Warning Signs`,
      pipeline_stall: `Sales Pipeline Stalled - ${formatMoney(impact, currency)} at Risk`,
      capacity_mismatch: `You Have Capacity but No Demand`,
      service_health: `Service Quality Issues Detected`,
      website_crisis: `Your Website Isn't Converting Visitors`,
      cash_flow_warning: `Cash Flow Warning - Take Action Now`,
      pricing_issue: `Pricing Strategy Needs Attention`,
      ops_inefficiency: `Operations Running Inefficiently`,
    };

    return {
      title: patternTitles[correlatedInsight.patternId] || `${count} Connected Issues - ${formatMoney(impact, currency)} at Risk`,
      story: correlatedInsight.story,
      recommendation: correlatedInsight.action,
    };
  }

  /**
   * Map correlation category to business event category
   */
  private mapCorrelationCategoryToBusinessCategory(
    category: CorrelatedInsight['category']
  ): BusinessEventCategory {
    const mapping: Record<string, BusinessEventCategory> = {
      funnel: 'acquisition',
      revenue: 'cash_flow',
      retention: 'retention',
      pipeline: 'conversion',
      capacity: 'operations',
      service: 'operations',
    };
    return mapping[category] || 'operations';
  }

  // ===========================
  // Business Health Summary Methods
  // ===========================

  /**
   * Create or update business health summary for the current period
   */
  async createOrUpdateHealthSummary(
    userId: string,
    correlationSummary: CorrelationSummary,
    allInsights: Insight[],
    ids: InsightRunIds,
    /**
     * Rewrite the period's summary even though one already exists.
     *
     * The nightly run never passes this: see the early return below. It is for
     * an owner asking for a fresh read on demand, and for backfills.
     */
    options: { force?: boolean } = {}
  ): Promise<RepositoryResult<BusinessHealthSummary>> {
    try {
      const language = await this.getUserLanguage(userId);

      /*
       * The week this summary belongs to, IN UTC — the same Sunday for every
       * machine that computes it.
       *
       * ───────────────────────────────────────────────────────────────────────
       * THE DUPLICATE THIS FIXES, WHICH COST A SECOND LLM NARRATIVE EACH TIME.
       *
       * These were `setDate`/`setHours`, which work in the LOCAL zone of
       * whatever ran them. On Vercel that is UTC and the boundary is
       * `Sun 00:00Z`. Run from a laptop on US Eastern it is `Sun 04:00Z`, and
       * the guard below matches `period_start` EXACTLY — so the second runner
       * cannot see the first runner's row, decides the week has no summary,
       * and writes another one with a fresh narrative.
       *
       * Both rows then exist for one week. The dashboard shows the newer, so
       * the card's "worked out Sunday" line reads whatever weekday the second
       * run happened on. Two weeks on one live account are in this state:
       *
       *   2026-10-25T00:00:00Z  written Sun 03:30 by the nightly cron
       *   2026-10-25T04:00:00Z  written Wed 16:28 from a US-Eastern machine
       *
       * UTC rather than the business's own zone deliberately. This boundary is
       * a KEY — the measures themselves are rolling 28-day windows from `now`
       * and do not use it — so what matters is that every runner agrees, and a
       * business timezone would reintroduce exactly this bug for any code path
       * that did not resolve it.
       * ───────────────────────────────────────────────────────────────────────
       */
      const now = new Date();
      const periodStart = new Date(now);
      periodStart.setUTCDate(now.getUTCDate() - now.getUTCDay()); // Sunday
      periodStart.setUTCHours(0, 0, 0, 0);

      const periodEnd = new Date(periodStart);
      periodEnd.setUTCDate(periodStart.getUTCDate() + 6);
      periodEnd.setUTCHours(23, 59, 59, 999);

      /*
       * ONE SUMMARY PER PERIOD, NOT ONE PER NIGHT.
       *
       * ───────────────────────────────────────────────────────────────────────
       * `insight-detect` runs daily, and this used to recompute the six rates
       * and REGENERATE THE LLM NARRATIVE on every one of those runs, writing
       * seven summaries a week over the top of each other for a row whose period
       * is the week. Six of the seven were paid for and discarded.
       *
       * Daily made no sense for a rolling 28-day window. Consecutive days share
       * 27 of their 28 days of data, so yesterday's narrative and today's
       * describe a 96% identical measurement — and the prose changed anyway,
       * because the model is not deterministic. An owner who read the verdict on
       * Tuesday found it reworded on Wednesday about the same week. A week moves
       * 7 of 28 days, which is a quarter of the window and worth re-describing.
       *
       * It also keeps the narrative and the rates CONSISTENT. The narrative
       * quotes its figures ("48% of invoices were paid on time"), and band 3 of
       * the reports page renders `health_measures` from this same row. Freezing
       * one without the other would put a sentence beside a table that
       * contradicts it. Skipping the whole write freezes both together, so they
       * always agree and the row is a genuine snapshot.
       *
       * `force` is the way to ask for a fresh one inside the same period.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (!options.force) {
        const { data: existing } = await this.supabase
          .from('business_health_summaries')
          .select('*')
          .eq('user_id', userId)
          .eq('period_type', 'weekly')
          .eq('period_start', periodStart.toISOString())
          .maybeSingle();

        if (existing) {
          logger.debug(
            { userId, periodStart: periodStart.toISOString() },
            'Health summary already written for this period; skipping recompute and narrative'
          );
          return { data: existing as BusinessHealthSummary, error: null };
        }
      }

      // Get previous period's score for comparison
      const { data: previousSummary } = await this.supabase
        .from('business_health_summaries')
        .select('health_score')
        .eq('user_id', userId)
        .eq('period_type', 'weekly')
        .lt('period_start', periodStart.toISOString())
        .order('period_start', { ascending: false })
        .limit(1)
        .single();

      // Calculate category scores and overall health
      /*
       * ───────────────────────────────────────────────────────────────────
       * MEASURED FROM THE BUSINESS, NOT FROM OUR CATALOGUE.
       *
       * This was `calculateCategoryScores(allInsights)`: 80 for a category
       * with no insights, minus a severity penalty for each one. An account
       * with no data scored 81 and was told it was doing well, and shipping a
       * detector lowered every affected business's score.
       *
       * `resolveBusinessHealth` reads six rates from module tables and
       * compares each with the same business's previous 28 days. No benchmark
       * is involved, and a category with too little behind it reports null
       * rather than a number.
       * ───────────────────────────────────────────────────────────────────
       */
      const health = await resolveBusinessHealth(this.supabase, userId);

      /*
       * The score, measured against this business's own previous month.
       *
       * ───────────────────────────────────────────────────────────────────
       * 50 means nothing changed; above it the measured rates are improving,
       * below it they are slipping. `healthScore` is the one place that scale
       * is defined — see `businessHealth.ts` for why an absolute grade is not
       * available to a platform holding no benchmarks.
       *
       * This column briefly carried `movingUp`, the SHARE of comparable
       * categories that improved. Two of four moving up is not "50 out of a
       * hundred", and the narrator's prompt renders this number as a mark out
       * of 100 — so the column and the sentence disagreed about what the
       * figure was. See 20260923_health_measures.sql.
       * ───────────────────────────────────────────────────────────────────
       */
      const score = healthScore(health.categories);

      // Kept for the narrative, which still reads per-category context.
      const scores = this.calculateCategoryScores(allInsights);
      const previousHealthScore = previousSummary?.health_score ?? null;
      /*
       * Both sides must exist, and must be the same quantity. The score is null
       * until at least two categories can be compared, and subtracting from
       * null produced a change of "NaN" that the narrator would have read out.
       */
      const scoreChange =
        score !== null && previousHealthScore !== null
          ? score - previousHealthScore
          : null;

      // Count insights by severity
      const criticalCount = allInsights.filter((i) => i.severity === 'critical').length;
      const highCount = allInsights.filter((i) => i.severity === 'high').length;

      // Calculate total impact
      const totalImpactUsd = correlationSummary.totalImpactUsd;

      /*
       * What cancellations cost, over the SAME 28 days the rates above compare.
       *
       * Not the weekly `periodStart`/`periodEnd` either side of this: every
       * figure the note is allowed to quote is a 28-day rate, and a money
       * sentence measured over a different window would read as though it
       * belonged with them.
       *
       * Priced by the rules the orders page uses, so the note and the page can
       * never disagree about what a business earned or lost.
       */
      const HEALTH_WINDOW_DAYS = 28;
      const cancelMoney = await cancellationCost(
        this.supabase,
        userId,
        new Date(Date.now() - HEALTH_WINDOW_DAYS * 86_400_000).toISOString(),
        new Date().toISOString()
      );

      // Generate LLM narrative
      const { title, narrative, highlights, priorities } = await this.generateHealthNarrative(
        userId,
        /*
         * Null travels. It used to be coerced to 0 here, which on this scale is
         * not "unknown" but "every measure collapsed" — so a business with too
         * little history to compare was handed the worst possible mark. The
         * prompt now knows to write a title with no number when there is none.
         */
        score,
        scoreChange,
        scores,
        health,
        correlationSummary,
        allInsights,
        language,
        ids,
        cancelMoney
      );

      // Upsert the summary
      const summaryData = {
        user_id: userId,
        period_start: periodStart.toISOString(),
        period_end: periodEnd.toISOString(),
        period_type: 'weekly' as const,
        health_score: score,
        health_measures: health as unknown as Record<string, unknown>,
        previous_health_score: previousHealthScore,
        score_change: scoreChange,
        acquisition_score: scores.acquisition,
        conversion_score: scores.conversion,
        sales_score: scores.sales,
        cash_flow_score: scores.cash_flow,
        retention_score: scores.retention,
        operations_score: scores.operations,
        pricing_score: scores.pricing,
        summary_title: title,
        summary_narrative: narrative,
        summary_language: language,
        highlights,
        priorities,
        insight_count: allInsights.length,
        critical_count: criticalCount,
        high_count: highCount,
        total_impact_usd: totalImpactUsd,
        detection_run_id: ids.runId,
      };

      const { data, error } = await this.supabase
        .from('business_health_summaries')
        .upsert(summaryData, {
          onConflict: 'user_id,period_type,period_start',
        })
        .select()
        .single();

      /*
       * Degrade if `health_measures` has not been added yet.
       *
       * 20260923_health_measures.sql adds the column, and PostgREST rejects the
       * WHOLE upsert for one unknown name — so a deploy that lands before the
       * migration would stop writing weekly summaries altogether rather than
       * merely writing them without the new field.
       *
       * The same shape `findActive` already carries for `resolved_at`, for the
       * same reason: this repository has shipped ahead of its migrations before.
       *
       * ⚠️ THIS BRANCH DOES NOT CURRENTLY FIRE. Verified 2026-12-04:
       * `business_health_summaries.health_measures` is `jsonb` in the live
       * database, so the migration has landed and the retry is unreachable.
       *
       * Kept rather than deleted, and the distinction matters. A net that never
       * fires costs nothing; the `business_profiles.timezone` read removed on
       * the same day was the opposite — a "defensive" read taken 100% of the
       * time, which is not a fallback but the behaviour, and it printed
       * `Timezone: UTC` into every chat-v2 prompt on the platform. This one
       * guards a real hazard in a repo carrying 58 unapplied migrations, where
       * a reset environment would meet it again.
       */
      if (error && /health_measures/.test(error.message ?? '')) {
        logger.warn(
          { userId },
          'health_measures column missing; writing the summary without the measured rates'
        );

        const { health_measures: _omitted, ...withoutMeasures } = summaryData;
        const retry = await this.supabase
          .from('business_health_summaries')
          .upsert(withoutMeasures, { onConflict: 'user_id,period_type,period_start' })
          .select()
          .single();

        if (retry.error) throw retry.error;
        return { data: retry.data, error: null };
      }

      if (error) throw error;

      logger.info(
        {
          userId,
          // The VALUE. `healthScore` in this scope is now the imported
          // function, and logging it would serialise a function body.
          healthScore: score,
          scoreChange,
          insightCount: allInsights.length,
          criticalCount,
        },
        'Business health summary created/updated'
      );

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error }, 'Failed to create business health summary');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Calculate category scores based on insights
   */
  private calculateCategoryScores(insights: Insight[]): Record<string, number> {
    const categories = ['acquisition', 'conversion', 'sales', 'cash_flow', 'retention', 'operations', 'pricing'];
    const scores: Record<string, number> = {};

    /*
     * Only what is still open.
     *
     * `findActive` returns recently-RESOLVED insights too, so that the card can
     * say "this sorted itself out" — and they were being scored. A business
     * whose problem cleared kept its penalty for the next 24 hours, which is
     * the one moment the score should have gone up.
     *
     * The mirror-image half of the same bug is now fixed upstream: `viewed`
     * insights used to be excluded entirely, so merely reading the dashboard
     * raised the score.
     */
    const open = insights.filter(i => i.status !== 'resolved');

    for (const category of categories) {
      const categoryInsights = open.filter((i) => i.category === category);

      if (categoryInsights.length === 0) {
        scores[category] = 80; // Default healthy score when no issues
        continue;
      }

      // Calculate penalty based on severity
      let penalty = 0;
      for (const insight of categoryInsights) {
        switch (insight.severity) {
          case 'critical':
            penalty += 25;
            break;
          case 'high':
            penalty += 15;
            break;
          case 'medium':
            penalty += 8;
            break;
          case 'low':
            penalty += 3;
            break;
        }
      }

      // Score is 100 minus penalty, minimum 0
      scores[category] = Math.max(0, 100 - penalty);
    }

    return scores;
  }

  /**
   * Calculate overall health score from category scores
   */
  private calculateOverallHealthScore(categoryScores: Record<string, number>): number {
    // Weighted average - some categories matter more
    const weights: Record<string, number> = {
      cash_flow: 0.20,
      retention: 0.18,
      conversion: 0.15,
      sales: 0.15,
      operations: 0.12,
      acquisition: 0.10,
      pricing: 0.10,
    };

    let weightedSum = 0;
    let totalWeight = 0;

    for (const [category, weight] of Object.entries(weights)) {
      const score = categoryScores[category] ?? 80;
      weightedSum += score * weight;
      totalWeight += weight;
    }

    return Math.round(weightedSum / totalWeight);
  }

  /**
   * Generate LLM-powered executive narrative
   */
  private async generateHealthNarrative(
    userId: string,
    /**
     * Out of 100, where 50 is unchanged — or null when fewer than two
     * categories could be compared. Null must reach the prompt as null: on this
     * scale zero is the worst possible month, not an absent one.
     */
    healthScore: number | null,
    scoreChange: number | null,
    categoryScores: Record<string, number>,
    /** Measured rates, or null per category where there is too little to say. */
    health: BusinessHealth,
    correlationSummary: CorrelationSummary,
    allInsights: Insight[],
    language: string,
    ids: InsightRunIds,
    /**
     * Takings and write-offs over the same 28 days, for the money sentence.
     *
     * OPTIONAL on purpose. The money sentence is an enhancement to the note;
     * the note is the product. Making this required meant an absent figure
     * threw before the LLM call and the owner got no weekly note at all —
     * which is how the three `insights/health_summary` boundary tests started
     * failing. Absent now reads the same as "nothing was written off", which
     * is the honest thing to say when the figure cannot be priced.
     */
    cancelMoney?: CancellationCost
  ): Promise<{
    title: string;
    narrative: string;
    highlights: Array<{ type: 'positive' | 'negative' | 'neutral'; text: string }>;
    priorities: Array<{ rank: number; category: string; title: string; insight_id?: string }>;
  }> {
    /*
     * Whose trade this is, in their own words.
     *
     * ───────────────────────────────────────────────────────────────────────
     * The vertical config has existed since the module was built and this —
     * the longest piece of prose the owner reads all week — was the one place
     * that never consulted it. Insight TITLES were personalised; the weekly
     * narrative was written for a generic "solo entrepreneur".
     *
     * A gym has members, a clinic has patients, a groomer has pets and a tutor
     * has students. `buildTerminologyInstruction` already holds those mappings
     * per vertical, and `getVerticalDescriptor` names the trade. Both degrade
     * to something sensible for a business that has not said what it does.
     * ───────────────────────────────────────────────────────────────────────
     */
    const context = await this.getUserBusinessContext(userId);
    const whoTheyAre = getVerticalDescriptor(context.vertical, context.company_size);
    const theirWords = buildTerminologyInstruction(context.vertical, language);
    const theirTone = getVerticalConfig(context.vertical).toneGuidelines;

    try {
      const settings = await resolveBosLlmSettings('insights', 'health_summary');
      if (!settings.enabled) {
        logger.info({ reason: 'disabled' }, 'Health summary AI is switched off; using the templates');
        return this.generateHealthNarrativeFallback(
          movementOf(health),
          categoryScores,
          correlationSummary,
          language
        );
      }

      const provider = ProviderFactory.getProvider(PROVIDERS.OPENAI);

      /*
       * ───────────────────────────────────────────────────────────────────
       * THREE LANGUAGES, NOT TWO.
       *
       * This read `language === 'he' ? 'Hebrew' : 'English'`, so a Spanish
       * business had its weekly note written in English. The platform has
       * supported es since the LanguageContext was built, and every other
       * prompt in this file already uses the map below.
       *
       * AND THE MONEY IS NOT THE LANGUAGE.
       *
       * The symbol was `language === 'he' ? '₪' : '$'` — the exact fault
       * already removed from the correlation stories and the detect route:
       * an Israeli practice that works in English was told its money was
       * dollars, and a Spanish one billing euros saw `$`. `context.currency`
       * is the business's own, read from what its services actually charge.
       * ───────────────────────────────────────────────────────────────────
       */
      const languageNames: Record<string, string> = {
        en: 'English',
        he: 'Hebrew',
        es: 'Spanish',
      };
      const langName = languageNames[language] || 'English';
      const currencySymbol = getCurrencySymbol(context.currency);

      // Build context
      const trendEmoji = scoreChange === null ? '➡️' : scoreChange > 0 ? '📈' : scoreChange < 0 ? '📉' : '➡️';

      /*
       * ───────────────────────────────────────────────────────────────────
       * THE ISSUES, AS FACTS RATHER THAN AS PROSE.
       *
       * This was one line per issue: its TITLE and its money, nothing else.
       * A title is a sentence somebody already wrote, and handing the model a
       * sentence invites it to write a different one around the same figure —
       * which is exactly what happened. "29 empty hours in the calendar"
       * became, in the priority list, "send reminders to 29 clients who
       * missed meetings", on an account with six clients in total.
       *
       * The row always knew better. `affected_count` is a count OF something,
       * `affected_entity_type` records what, and `recommendation` is a usable
       * action already written in the owner's language. All three now travel,
       * with the insight's id, so a priority can cite the issue it came from
       * and `verifyPriorities` can check the arithmetic afterwards.
       * ───────────────────────────────────────────────────────────────────
       */
      /*
       * ───────────────────────────────────────────────────────────────────────
       * THE WEEKLY VERDICT MAY NOT ASK FOR WORK AN AGENT IS DOING.
       *
       * Reported by the owner as duplication, and it was worse than that. The
       * verdict's only priority was "שלח הודעה ל-6 לקוחות תקועים בשלב הנוכחי",
       * pointing at insight cf8ef249 — which is `conv_pipeline_stuck`, the very
       * card My Advisor shows as handled by קביעת הפגישה הבאה. Two surfaces,
       * one finding, opposite instructions: one says a robot has it, the other
       * tells the owner to do it by hand.
       *
       * This is the rule C3 states for the narration payload: never tell the
       * owner to do work the coverage face reports as covered. The advisor card
       * learned it; the weekly verdict never did, because it picks its
       * priorities from severity alone.
       *
       * FILTERED BEFORE GENERATION, not checked after. A covered finding that
       * reaches the prompt is a sentence the model has already written and we
       * then have to drop, and `verifyPriorities` can only check arithmetic —
       * "do this by hand" is perfectly well-formed and perfectly wrong.
       *
       * It is NOT hidden from the verdict's prose, only from its ACTIONS. The
       * narrative may still say the pipeline is stuck; what it may not do is
       * hand the owner a job that is already running.
       * ───────────────────────────────────────────────────────────────────────
       */
      const criticalInsights = allInsights
        .filter((i) => i.severity === 'critical')
        .filter((i) => {
          const handled = (i.process_parameters ?? {})['handled_by'] as
            | { agents?: string[] }
            | undefined;
          const covered = Array.isArray(handled?.agents) && handled.agents.length > 0;
          if (covered) {
            logger.info(
              { userId, insightId: i.id, detectorId: i.detector_id, agents: handled?.agents },
              'Weekly priority withheld: an agent already handles this finding'
            );
          }
          return !covered;
        })
        .slice(0, 3);
      const priorityFacts: PriorityFact[] = criticalInsights.map((i) => ({
        insightId: i.id,
        entityType: i.affected_entity_type ?? null,
        figures: [
          i.affected_count,
          ...(i.estimated_impact_usd !== undefined && i.estimated_impact_usd !== null
            ? [i.estimated_impact_usd]
            : []),
          ...(i.current_value !== undefined && i.current_value !== null ? [i.current_value] : []),
        ].filter((n): n is number => typeof n === 'number' && Number.isFinite(n)),
        recommendation: i.recommendation ?? null,
        category: i.category,
        detectorId: i.detector_id,
      }));

      const issuesList = criticalInsights
        .map((i, index) => {
          const fact = priorityFacts[index];
          const money =
            i.estimated_impact_usd !== undefined && i.estimated_impact_usd !== null
              ? `, worth about ${currencySymbol}${i.estimated_impact_usd.toLocaleString()}`
              : '';

          return [
            `[${index + 1}] insight_id: ${fact.insightId}`,
            `    what it is: ${i.title}`,
            `    the count: ${describeCount(i.affected_count, i.affected_entity_type)}${money}`,
            i.recommendation ? `    what we already suggested: ${i.recommendation}` : null,
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n');

      // Correlated patterns
      const patterns = correlationSummary.correlatedInsights
        .map((ci) => `- ${ci.patternName}: ${ci.story.substring(0, 100)}...`)
        .join('\n');

      /*
       * What was MEASURED, and what could not be.
       *
       * This listed `${cat}: ${score}/100` from scores that were counts of our
       * own detections — so the model dutifully narrated "your acquisition
       * score is strong at 85", a sentence about our catalogue in the language
       * of the owner's business.
       *
       * The unmeasured categories are listed too, and named as unmeasured. A
       * model given six rates and no mention of the seventh will assume the
       * seventh is fine; told plainly there is not enough data, it says so.
       */
      const measuredList = health.categories
        .filter(c => c.rate !== null)
        .map(c => {
          const movement = c.change === null
            ? 'no comparison yet — first period with enough data'
            : c.change > 0
              ? `up ${c.change} points from ${c.previousRate}%`
              : c.change < 0
                ? `down ${Math.abs(c.change)} points from ${c.previousRate}%`
                : 'unchanged';
          /*
           * Described, not named. This read `${c.category}: … (${c.measureKey})`
           * — so the model was handed the words `acquisition` and `cash_flow`
           * and a translation key, and wrote them straight back to a massage
           * therapist as "your acquisition score".
           */
          return `- ${MEASURE_IN_PLAIN_WORDS[c.category]}: ${c.rate}%, ${movement}, measured from ${c.sample}`;
        })
        .join('\n');

      const unmeasuredList = health.categories
        .filter(c => c.rate === null)
        .map(c => `- ${MEASURE_IN_PLAIN_WORDS[c.category]}: NOT ENOUGH DATA${c.unavailable === 'not_measurable' ? ' (nothing records this yet)' : ` (only ${c.sample} to go on)`}`)
        .join('\n');

      /*
       * The money sentence, or nothing at all.
       *
       * An owner reads "6,575 was written off" and files it away. "You took
       * 16,775 and lost 6,575, about 39% of what came in" is the same fact and
       * the one that makes somebody ask why. The ratio is what carries it, so
       * where there is no ratio there is no paragraph: a period that collected
       * nothing gets a sentence rather than a percentage of zero.
       *
       * Small losses are left out deliberately. Every business cancels
       * something, and a note that solemnly reports 2% every week teaches the
       * owner to skip the paragraph that matters when it reaches 40%.
       */
      /*
       * NOT MONEY THAT WENT OUT.
       *
       * `lost` is agreed work cancelled before it was paid: plan instalments
       * nobody was billed for, and cancelled invoices. None of it ever reached
       * the account. Handed to the model as "Lost to cancellations" beside "That
       * is 111% of what was collected", it wrote "you collected USD 813 but lost
       * USD 902 to cancellations, more than you brought in" — which an owner
       * reads as having paid back more than they took. Refunds are the money
       * that goes back, and they are a separate figure.
       *
       * So the block names what the figure is, says outright that it never came
       * in, and no longer prints the ratio: income that will not come, set as a
       * percentage of income that did, is the comparison that read as a loss.
       * The share still decides whether the note leads with it.
       */
      const MATERIAL_SHARE = 10;
      const cancelledLabel = cancelMoney
        ? `${cancelMoney.currency} ${cancelMoney.lost.toLocaleString()}`
        : '';
      const neverCameIn =
        '- This money NEVER came in and was NOT paid back. Never say it was lost, returned, refunded or paid back, and never compare it with what was collected as if one cancels the other. Say it as work that was agreed and then cancelled before it was paid. Refunds, if any, are a different thing.';
      const cancelMoneyBlock =
        !cancelMoney || cancelMoney.currency === null || cancelMoney.lost <= 0
          ? '- No agreed work was cancelled before it was paid in this period.'
          : cancelMoney.shareOfCollected === null
            ? [
                `- Agreed, then cancelled before it was paid: ${cancelledLabel}. Nothing at all was collected in these 28 days.`,
                neverCameIn,
              ].join('\n')
            : [
                `- Collected: ${cancelMoney.currency} ${cancelMoney.collected.toLocaleString()}`,
                `- Agreed, then cancelled before it was paid: ${cancelledLabel}`,
                neverCameIn,
                cancelMoney.shareOfCollected >= MATERIAL_SHARE
                  ? '- This is large next to what came in. Say it plainly, and early in the note.'
                  : '- This is small next to what came in. Mention it only if there is room; do not lead with it.',
                cancelMoney.mixedCurrency
                  ? `- This business also billed in other currencies. These figures are ${cancelMoney.currency} only, so say "in ${cancelMoney.currency}" rather than implying it is everything.`
                  : null,
              ]
                .filter(Boolean)
                .join('\n');

      const prompt = `You are writing a short weekly note to a ${whoTheyAre}.

They are very good at what they do. They are NOT a business person, they did not study business, and they do not think in business words. Write the way a friendly, practical person would talk to them over a coffee.

${theirTone}
${theirWords}

HOW THIS BUSINESS IS MOVING:
${health.movingUp === null
  ? '- Not enough measurable history yet to say whether things are improving overall.'
  : `- ${health.improved} of ${health.improved + health.declined + health.steady} measures improved, ${health.declined} declined, ${health.steady} held steady ${trendEmoji}`}
- Total Impact at Risk: ${currencySymbol}${correlationSummary.totalImpactUsd.toLocaleString()}
- Issues Found: ${allInsights.length} (${allInsights.filter(i => i.severity === 'critical').length} critical)

WHAT WAS MEASURED (each compared with this business's own previous 28 days):
${measuredList || 'Nothing yet — this business is too new to measure anything reliably.'}

WHAT COULD NOT BE MEASURED:
${unmeasuredList || 'Everything could be measured.'}

WORK THAT WAS AGREED AND THEN CANCELLED BEFORE IT WAS PAID, over the same 28 days:
${cancelMoneyBlock}

RULES ABOUT THESE NUMBERS — these matter more than the writing:
- Never invent a benchmark. There is no industry data here. "31% is low" is not
  something you can know; "31%, up from 22%" is.
- Never describe an unmeasured category as good, bad or fine. Say there is not
  enough data yet, or do not mention it.
- NEVER write a number out of 100. There is no score, for the business or for
  any part of it. The figures above are measured RATES — "92% of invoices were
  paid on time" — and writing one as "92/100" turns a fact somebody can check
  into a mark nobody can.
  This is not a style note. A stored weekly note from 2026-09-20 read "your
  business is in good shape at 85/100, with 80/100 in sales and 92/100 in cash
  flow": one real score and two the model made up, none of which named a thing
  that had happened.
- Every number you write must be one of the rates above, with the movement that
  came with it. "92%, up 4 points from 88%" is the shape. A number with no
  comparison beside it is a number the reader cannot use.

THE ISSUES YOU MAY WRITE ABOUT, and nothing outside this list:
${issuesList || 'None'}

RULES ABOUT THESE ISSUES:
- Each number above belongs ONLY to the thing named beside it. Never move a
  number onto a different subject. "29 empty hours" must never become "29
  clients", "29 appointments" or "29 reminders". Those are three different
  claims and all three would be false.
- A number says how many of ONE thing. If what it counts is not recorded, do
  not use that number at all; write the action without it.
- You may not add up, divide or compare these numbers. If you did not receive
  the figure, it does not exist.
- EVERY FIGURE HERE DESCRIBES A PERIOD THAT HAS ALREADY HAPPENED. Never place
  one in the future and never name a period you were not given: not "this
  coming week", not "next month", not "the days ahead". A live note turned "29
  empty hours in an average week" into "you have 29 empty hours in the coming
  week" — a forecast nothing measured, about a week that had not happened, and
  the one claim on the card the owner could not check.
- "what it is" is a HEADLINE WRITTEN EARLIER, and it can be older than the
  count beside it or name the wrong thing. "the count" is the authority. Where
  the two disagree about what is being counted, follow the count and ignore the
  headline's noun.

CONNECTED PATTERNS DETECTED:
${patterns || 'None'}

Write a short note that:
1. Opens with the one thing that matters most this week, in the first sentence.
   The reader sees ONLY THE FIRST THREE LINES unless they tap to read on, so
   anything that matters cannot wait until the second paragraph.
2. Says what changed and what needs attention, each with the figure beside it.
3. Ends with what to do, as ACTIONS, not topics. "Send a reminder to the three
   people who have not paid" is an action. "Review cash flow strategies to
   ensure stability" is a topic, and is the single most common failure here:
   it tells someone who is not a business person to go and do homework.
4. Is two short paragraphs at most. If it does not fit, you have included
   something that was not worth their Sunday evening.

THE "DO THIS FIRST" LIST, the one part they will act on:

This is the most-read line in the product. Someone with no business training
reads it between clients and decides whether to do something today. Write it
the way you would text a friend who is good at their job and busy.

Each one:
- ONE thing to do. Not a theme, not two things joined by "and".
- Finishable in one sitting, this week, by one person at a desk or on a phone.
- Starts with the verb: send, call, ask, write, add, offer, check.
- Names exactly who or what it is about. "The three people who have not paid"
  is specific. "Clients" is not.
- Under 70 characters. It renders on one line.
- Carries the insight_id of the issue it came from, copied exactly from the
  list above. ALWAYS include it: it is what lets them tap the line and see the
  issue behind it. A line that carries a NUMBER and no id is thrown away.
- A number may appear only if it is that issue's own number, counting the thing
  that issue counts. When in doubt, leave the number out: "call the clients who
  have not paid" is better than a wrong count.
- Never these words: review, consider, monitor, evaluate, analyse, assess,
  explore, strategy, optimise, focus on, keep an eye on, make sure you.
  Each of them hands the thinking back to someone who came here to be told.
- At most three, ordered by what costs them most if they do nothing.

HOW TO WRITE IT — this matters as much as the facts:

- Use the words THEY use for the people they serve and the work they do — the
  vocabulary above is theirs, not a suggestion. Whatever their trade, they do
  not have "acquisition", "conversion", "retention", "pipeline", "metrics",
  "KPIs", "revenue streams", "cash flow strategies", "momentum", "trends",
  "optimising" or anything "-driven".
- These are banned as CONCEPTS, in whatever language you are writing. Do not
  translate "acquisition" or "cash flow" into ${langName} and use it there —
  the business-school register is the problem, not the English words.
- BANNED, with what to write instead:
    "acquisition"            -> people finding you
    "conversion"             -> enquiries turning into bookings
    "retention"              -> clients coming back
    "cash flow"              -> money coming in / getting paid
    "review X strategies"    -> a specific thing to do on a specific day
    "stay proactive"         -> say what to actually do
    "leverage", "optimise", "streamline", "utilise" -> just say it simply
- Short sentences. If a sentence needs reading twice, rewrite it.
- Never use a dash in place of punctuation. No "—", no "–". A comma, a colon or
  a full stop says the same thing and reads as something a person wrote.
- Get the direction of money right. A refund is money THEY paid back to a
  client: refunds are "given", "paid back" or "issued", never "received". Only
  payments from clients are received.
- Be concrete. "Two people asked about massages last week and never heard back"
  beats "your response rate has declined".
- No pep talk and no filler. Do not open with "Hey there!" or "Great news!".
  Start with the thing that actually matters.
- Never tell them their business is doing well or badly overall. Say what
  changed, and what is worth doing about it.

Generate in ${langName}. Respond with ONLY a JSON object:
{
  "title": "One warm line naming WHAT MOVED this week, in their words. Never a score and never a number out of 100 — e.g. 'More invoices were paid on time this month' or 'Fewer enquiries got a reply than last month'. If nothing could be compared yet, say so plainly.",
  "narrative": "Two short paragraphs at most, conversational and specific. The first sentence is the whole point; the reader may never see the rest.",
  "highlights": [
    {"type": "positive", "text": "Something good"},
    {"type": "negative", "text": "Something concerning"},
    {"type": "neutral", "text": "Something informational"}
  ],
  "priorities": [
    {"rank": 1, "category": "cash_flow", "insight_id": "the id of the issue above this came from, copied exactly", "title": "One thing to do, starting with a verb, under 70 characters"}
  ]
}`;

      const { result: response } = await withModelFallback(settings, (model) =>
        provider.chatCompletion(
          {
            messages: [{ role: 'user' as const, content: prompt }],
            model,
            ...(settings.temperature !== undefined ? { temperature: settings.temperature } : {}),
            max_tokens: 800,
          },
          buildBosCallContext({
            userId,
            area: 'insights',
            callName: 'health_summary',
            groupId: ids.groupId,
          })
        )
      );

      const content = response.choices[0]?.message?.content?.trim() || '';
      const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const parsed = JSON.parse(jsonStr);

      /*
       * ───────────────────────────────────────────────────────────────────
       * CHECKED BEFORE IT IS STORED.
       *
       * `priorities: parsed.priorities || []` went straight into the table and
       * straight onto the dashboard. That is how "send reminders to 29 clients
       * who missed meetings" reached an owner with six clients: a figure
       * belonging to empty calendar hours, re-pointed at people, with nothing
       * between the model and the screen.
       *
       * `verifyPriorities` keeps only the lines whose figures belong to the
       * issue they cite. What it drops is logged with its reason, because a
       * pattern of drops is the signal the prompt needs work — silence here
       * would make the fix invisible the next time it is needed.
       * ───────────────────────────────────────────────────────────────────
       */
      const allowedRates = health.categories.flatMap(c =>
        [c.rate, c.previousRate, c.change === null ? null : Math.abs(c.change)].filter(
          (n): n is number => typeof n === 'number'
        )
      );

      const checked = verifyPriorities({
        priorities: Array.isArray(parsed.priorities) ? parsed.priorities : [],
        facts: priorityFacts,
        allowedRates,
        language,
      });

      if (checked.dropped.length > 0) {
        logger.warn(
          { userId, dropped: checked.dropped, kept: checked.kept.length },
          'Weekly priorities failed their fact check and were dropped'
        );
      }

      /*
       * Never an empty list where there is something to do. The insights' own
       * recommendations are written one per insight, in this language, already
       * naming a single action — blunter than the model's prose and true.
       */
      const priorities =
        checked.kept.length > 0 ? checked.kept : fallbackPriorities(priorityFacts);

      return {
        /*
         * No score here either. A model that returned no title must not be
         * rescued with the one sentence the prompt above forbids.
         */
        title: parsed.title || 'How your week went',
        narrative: parsed.narrative || 'Your business health summary is being generated.',
        highlights: parsed.highlights || [],
        priorities,
      };
    } catch (error) {
      logger.warn({ err: error }, 'LLM health narrative generation failed, using fallback');
      return this.generateHealthNarrativeFallback(
        movementOf(health),
        categoryScores,
        correlationSummary,
        language
      );
    }
  }

  /**
   * Fallback health narrative generation
   */
  /**
   * What the summary says when the narrator is off or has failed.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Rewritten because it was a second, unnoticed source of the fabrication the
   * measured health was built to remove. It printed `${weakest[1]}/100` from
   * `categoryScores` — counts of OUR OWN detections, 80 by default — so a
   * business with no insights in a category was told that category scored
   * eighty out of a hundred. "Your acquisition score is impressive at 85" was
   * this, in the owner's own language, about our catalogue.
   *
   * Now it states only what is true: a score against the business's own
   * previous month, and where the open items are concentrated. No category is
   * given a mark, and no number appears when there is no score to give.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /**
   * The weekly note without a model, and without a score.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `healthScore` and `scoreChange` used to be the whole opening sentence:
   * "בריאות העסק שלך: 85/100 (ירידה של 2 נקודות)". Two numbers an owner cannot
   * check, about nothing that happened.
   *
   * `moved` is the same comparison said as events: of the things we could
   * compare with last month, how many got better. It is the one summary a
   * platform holding no benchmarks can honestly make, and it survives being
   * read aloud — "3 of 5 measures improved" means something, "85 out of 100"
   * does not.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private generateHealthNarrativeFallback(
    moved: { compared: number; improved: number; declined: number; steady: number } | null,
    categoryScores: Record<string, number>,
    correlationSummary: CorrelationSummary,
    language: string
  ): {
    title: string;
    narrative: string;
    highlights: Array<{ type: 'positive' | 'negative' | 'neutral'; text: string }>;
    priorities: Array<{ rank: number; category: string; title: string }>;
  } {
    /*
     * Where the open items sit, NOT how each category scores.
     *
     * `categoryScores` counts detections, so the lowest is the category
     * carrying the most attention — a fact about our findings, which is what
     * the sentence below claims. Its numeric value is never printed.
     */
    const lowest = Object.entries(categoryScores).sort((a, b) => a[1] - b[1])[0]?.[0];
    /*
     * In words, not as a key. `lowest` is a category id — `cash_flow` — and
     * printing it put a database column in front of a massage therapist.
     */
    const needsAttention = lowest
      ? MEASURE_IN_PLAIN_WORDS[lowest as keyof typeof MEASURE_IN_PLAIN_WORDS] ?? lowest.replace(/_/g, ' ')
      : undefined;
    const connected = correlationSummary.correlatedInsights.length;

    if (language === 'he') {
      return {
        title: moved === null
          ? 'עדיין אין מספיק נתונים כדי לסכם את השבוע'
          : `${moved.improved} מתוך ${moved.compared} מהדברים שנמדדו השתפרו`,
        narrative: (moved === null
          ? 'עדיין אין מספיק היסטוריה כדי להשוות את החודש הזה לקודם. '
          : `מתוך ${moved.compared} דברים שאפשר להשוות לחודש שעבר, ${moved.improved} השתפרו, ${moved.declined} ירדו ו-${moved.steady} נשארו כמו שהיו. `) +
          (needsAttention ? `מה שהכי כדאי להסתכל עליו כרגע: ${needsAttention}. ` : '') +
          (connected > 0 ? `זיהינו ${connected} דפוסי בעיות מקושרות שכדאי לטפל בהן יחד.` : ''),
        highlights: needsAttention
          ? [{ type: 'negative' as const, text: `כדאי להסתכל על ${needsAttention}` }]
          : [],
        priorities: lowest && needsAttention
          // `category` stays the id — it is data. Only the title is read.
          ? [{ rank: 1, category: lowest, title: `כדאי להסתכל על ${needsAttention}` }]
          : [],
      };
    }

    if (language === 'es') {
      /*
       * Spanish was missing entirely: the branch above caught Hebrew and
       * everything else fell through to English, so a Spanish-speaking owner
       * whose narrator was switched off read their weekly note in English.
       */

      return {
        title: moved === null
          ? 'Aún no hay suficientes datos para resumir la semana'
          : `${moved.improved} de ${moved.compared} medidas mejoraron`,
        narrative: (moved === null
          ? 'Todavía no hay suficiente historial para comparar este mes con el anterior. '
          : `De ${moved.compared} cosas comparables con el mes pasado, ${moved.improved} mejoraron, ${moved.declined} empeoraron y ${moved.steady} siguieron igual. `) +
          (needsAttention ? `Lo que más conviene mirar ahora: ${needsAttention}. ` : '') +
          (connected > 0
            ? `Detectamos ${connected} problemas relacionados que conviene resolver juntos.`
            : ''),
        highlights: needsAttention
          ? [{ type: 'negative' as const, text: `Conviene mirar: ${needsAttention}` }]
          : [],
        priorities: lowest && needsAttention
          ? [{ rank: 1, category: lowest, title: `Echa un vistazo a ${needsAttention}` }]
          : [],
      };
    }

    return {
      title: moved === null
        ? 'Not enough yet to sum up the week'
        : `${moved.improved} of ${moved.compared} measures improved`,
      narrative: (moved === null
        ? 'There is not enough history yet to compare this month with the one before it. '
        : `Of ${moved.compared} things we can compare with last month, ${moved.improved} improved, ${moved.declined} slipped and ${moved.steady} stayed as they were. `) +
        (needsAttention ? `The thing most worth a look right now is ${needsAttention}. ` : '') +
        (connected > 0
          ? `We identified ${connected} connected issue patterns that are worth addressing together.`
          : ''),
      highlights: needsAttention
        ? [{ type: 'negative' as const, text: `Worth a look: ${needsAttention}` }]
        : [],
      priorities: lowest && needsAttention
        // `category` stays the id — it is data. Only the title is read.
        ? [{ rank: 1, category: lowest, title: `Take a look at ${needsAttention}` }]
        : [],
    };
  }

  /**
   * Get the latest business health summary for a user
   */
  async getLatestHealthSummary(userId: string): Promise<RepositoryResult<BusinessHealthSummary>> {
    try {
      const { data, error } = await this.supabase
        .from('business_health_summaries')
        .select('*')
        .eq('user_id', userId)
        .order('period_start', { ascending: false })
        .limit(1)
        .single();

      if (error && error.code !== 'PGRST116') throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get correlated insights for a user (top-level unified insights)
   */
  async getCorrelatedInsights(
    userId: string,
    status: InsightStatus[] = [...OPEN_STATUSES]
  ): Promise<RepositoryResult<Insight[]>> {
    try {
      /*
       * Open, and not snoozed into the future — the pairing every display read
       * needs now that `snoozed` is an open status. Without it, adding `snoozed`
       * to OPEN_STATUSES would have put cards the owner put off back on screen.
       * `findActive` already had this clause; this read did not.
       */
      const now = new Date().toISOString();
      const { data, error } = await this.supabase
        .from('insights')
        .select('*')
        .or(`snoozed_until.is.null,snoozed_until.lt.${now}`)
        .eq('user_id', userId)
        .eq('is_correlated', true)
        .in('status', status)
        .order('priority_score', { ascending: false })
        .limit(10);

      if (error) throw error;

      // Enrich with contributing insights
      const enriched = await Promise.all(
        (data || []).map(async (insight) => {
          if (insight.contributing_insight_ids?.length) {
            const { data: children } = await this.supabase
              .from('insights')
              .select('detector_id, severity, title, estimated_impact_usd')
              .in('id', insight.contributing_insight_ids)
              .eq('user_id', userId);

            return {
              ...insight,
              contributing_insights: (children || []).map((child) => ({
                detector_id: child.detector_id,
                detector_name: child.detector_id.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase()),
                severity: child.severity,
                summary: child.title,
                impact_usd: child.estimated_impact_usd || 0,
              })),
            };
          }
          return insight;
        })
      );

      return { data: enriched, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Save correlation results from engine
   * This processes the correlation summary and creates all necessary database records
   */
  async saveCorrelationResults(
    userId: string,
    correlationSummary: CorrelationSummary,
    standaloneInsightIds: Map<string, string>, // detectorId -> insightId
    ids: InsightRunIds,
    /**
     * Agents already doing this work, named in the owner's language.
     *
     * Passed in rather than read here, because the caller computed coverage
     * once for the whole run and a second read would be a second answer.
     * Empty is the normal case and means "nothing is covering this".
     */
    coveredBy: readonly string[] = [],
    /** See `CreateInsightParams.forceRestate`. */
    forceRestate = false
  ): Promise<RepositoryResult<{ correlatedInsights: Insight[]; healthSummary: BusinessHealthSummary | null }>> {
    try {
      const createdCorrelatedInsights: Insight[] = [];

      // Create correlated insights
      for (const correlatedInsight of correlationSummary.correlatedInsights) {
        // Get the insight IDs for contributing detectors
        const childInsightIds = correlatedInsight.contributingInsights
          .map((ci) => standaloneInsightIds.get(ci.detectorId))
          .filter((id): id is string => !!id);

        const result = await this.createCorrelatedInsight(
          userId,
          correlatedInsight,
          childInsightIds,
          ids,
          coveredBy,
          forceRestate
        );

        if (result.data) {
          createdCorrelatedInsights.push(result.data);
        } else {
          logger.error(
            {
              error: result.error?.message,
              patternId: correlatedInsight.patternId,
              childCount: childInsightIds.length,
              userId
            },
            'Failed to save correlated insight'
          );
        }
      }

      /*
       * INSIGHTS DO NOT DECIDE WHETHER A HEALTH SUMMARY IS WRITTEN.
       *
       * ───────────────────────────────────────────────────────────────────────
       * This guarded on `allInsights.length > 0`, from when the health score WAS
       * a function of our own detections: 100 minus severity penalties over
       * insight counts, so with no insights there was genuinely nothing to
       * score.
       *
       * `resolveBusinessHealth` replaced that model with six rates read straight
       * from the module tables. Its signature is `(supabase, userId, now)` — it
       * never sees an insight. So the guard was gating the new model on the old
       * model's input, and the symptom was the opposite of what anyone intended:
       * a business with nothing wrong got NO report at all. No verdict, no
       * measured rates, two empty bands on the reports page, precisely because
       * it was trading quietly.
       *
       * The insights are still passed in and still used — the narrative's
       * critical-items list, `critical_count`, `high_count`, `insight_count` —
       * and every one of those is correct on an empty array:
       * `calculateCategoryScores([])` returns the 80 default per category, and
       * the three filters return nothing.
       * ───────────────────────────────────────────────────────────────────────
       */
      const { data: allInsights } = await this.findActive(userId, 50);

      const healthResult = await this.createOrUpdateHealthSummary(
        userId,
        correlationSummary,
        allInsights ?? [],
        ids
      );
      const healthSummary: BusinessHealthSummary | null = healthResult.data;

      logger.info(
        {
          userId,
          correlatedCount: createdCorrelatedInsights.length,
          healthScore: healthSummary?.health_score,
        },
        'Correlation results saved'
      );

      return {
        data: {
          correlatedInsights: createdCorrelatedInsights,
          healthSummary,
        },
        error: null,
      };
    } catch (error) {
      logger.error({ err: error }, 'Failed to save correlation results');
      return { data: null, error: error as Error };
    }
  }

  // ===========================
  // Vector Maturity System
  // ===========================

  /**
   * The page-view identity rows of ONE account, up to `VISITOR_SCAN_LIMIT`, in
   * pages of at most 1,000 (FF-3 tranche A). Every page carries the same
   * `user_id` filter and a total order (`id`, SA-Q-FU-7). A page error returns
   * `{ data: null, error }`, exactly the shape the single read returned, so the
   * caller's "source query failed" path is unchanged and no partial count is
   * ever presented. `count` stays null, as the single read (no count option)
   * gave it; its one reader is left exactly as it was.
   */
  private async readVisitorIdentityRows(
    userId: string
  ): Promise<{ data: VisitorIdentityRow[] | null; error: { message: string } | null; count: number | null }> {
    const rows: VisitorIdentityRow[] = [];
    for (let offset = 0; offset < VISITOR_SCAN_LIMIT; offset += VISITOR_SCAN_PAGE) {
      const size = Math.min(VISITOR_SCAN_PAGE, VISITOR_SCAN_LIMIT - offset);
      const { data, error } = await this.supabase
        .from('website_page_views')
        .select('session_id, ip_hash, is_owner_view')
        .eq('user_id', userId)
        .order('id', { ascending: true })
        .range(offset, offset + size - 1);
      if (error) return { data: null, error, count: null };
      const page = (data ?? []) as VisitorIdentityRow[];
      rows.push(...page);
      if (page.length < size) break;
    }
    return { data: rows, error: null, count: null };
  }

  /**
   * Calculate the maturity state of all 7 business vectors
   * This drives the progressive disclosure UI - showing users what's being watched vs. active
   */
  async getVectorMaturity(userId: string): Promise<RepositoryResult<VectorMaturityData>> {
    try {
      // Fetch all metrics in parallel
      const [
        accountResult,
        visitorsResult,
        bookingsResult,
        invoicesResult,
        contactsResult,
        winsResult,
      ] = await Promise.all([
        // Account age - use business_profiles.created_at (when Business OS was set up)
        // Falls back to profiles.created_at if no business profile exists
        this.supabase
          .from('business_profiles')
          .select('created_at')
          .eq('user_id', userId)
          .maybeSingle(),

        /*
         * Visitors, meaning PEOPLE — not page views.
         *
         * `website_page_views` holds one row per view, and counting those rows
         * told a business opened this morning that 25 people had found it when
         * the owner had reloaded their own site twenty times. The vector is the
         * gate on whether a conversion rate is worth reading, so the number it
         * counts has to be the denominator of that rate: sessions, not hits.
         * Twenty views from one session is one visitor and no conversion
         * signal whatsoever.
         *
         * The rows come back rather than a `count`, because PostgREST has no
         * DISTINCT and the identity has to be resolved per row — see
         * `countUniqueVisitors`.
         */
        this.readVisitorIdentityRows(userId),

        // Total bookings
        this.supabase
          .from('scheduling_bookings')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId),

        // Total invoices
        this.supabase
          .from('payment_invoices')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId),

        // Total contacts
        this.supabase
          .from('crm_contacts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId),

        // Win events (completed bookings, payments received, etc.)
        this.supabase
          .from('insights')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('category', 'win'),
      ]);

      // Calculate account age in days from business_profiles.created_at
      // If no business profile, default to today (day 1)
      let accountCreatedAt = new Date();
      if (accountResult.data?.created_at) {
        accountCreatedAt = new Date(accountResult.data.created_at);
      }
      // Ensure minimum of 1 day (for newly created accounts)
      const accountAgeDays = Math.max(1, Math.floor((Date.now() - accountCreatedAt.getTime()) / (1000 * 60 * 60 * 24)));

      const visitorRows = (visitorsResult.data ?? []) as VisitorIdentityRow[];
      const uniqueVisitors = countUniqueVisitors(visitorRows);

      /*
       * A capped scan reports a floor, and says so. Silently returning the
       * uniques found in the first 5,000 rows would read as an exact audience
       * size while being an arbitrary fraction of one.
       */
      if (visitorRows.length >= VISITOR_SCAN_LIMIT) {
        logger.warn(
          { userId, scanned: visitorRows.length, uniqueVisitors },
          'Visitor scan hit its row cap; unique visitors is a floor, not a total'
        );
      }

      // A query against a table that doesn't exist fails silently into a zeroed
      // metric, which reads as "no data yet" and quietly holds a vector dark
      // forever. Say so instead.
      const sourceErrors = [
        { source: 'website_page_views', error: visitorsResult.error },
        { source: 'scheduling_bookings', error: bookingsResult.error },
        { source: 'payment_invoices', error: invoicesResult.error },
        { source: 'crm_contacts', error: contactsResult.error },
        { source: 'insights', error: winsResult.error },
        { source: 'business_profiles', error: accountResult.error },
      ].filter(s => s.error);
      if (sourceErrors.length > 0) {
        logger.error({
          userId,
          failures: sourceErrors.map(s => ({ source: s.source, message: s.error?.message }))
        }, 'Vector maturity source query failed; affected vectors will read as dark');
      }

      // Get first booking date to calculate days with bookings
      const { data: firstBooking, error: firstBookingError } = await this.supabase
        .from('scheduling_bookings')
        .select('created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (firstBookingError) {
        logger.error({ err: firstBookingError, userId }, 'Failed to read first booking for vector maturity');
      }

      const daysWithBookings = firstBooking?.created_at
        ? Math.floor((Date.now() - new Date(firstBooking.created_at).getTime()) / (1000 * 60 * 60 * 24))
        : 0;

      // Get first client date to calculate days with clients.
      // The date itself is kept, not just the elapsed count — see JourneyAnchors.
      /*
       * The first time anybody looked at this business online.
       *
       * Part of the journey's anchor: a business whose site had visitors in
       * June did not start today, whatever its profile row says.
       */
      /*
       * Automations the owner has switched on and not paused.
       *
       * `is_active` is the same flag `AutomationManager.pause()` clears, so a
       * paused automation stops counting the moment it is paused.
       */
      const { count: activeAutomations } = await this.supabase
        .from('insight_automations')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('is_active', true);

      /*
       * ...and the ones that do not live in that table at all.
       *
       * ───────────────────────────────────────────────────────────────────────
       * Automations exist in TWO places, and this node was only ever reading
       * one of them.
       *
       *   insight_automations   a standing rule attached to a detector, created
       *                         by "Set this up permanently" on an insight card
       *
       *   business_profiles     the three operational automations the advisor
       *                         asks about — reply to enquiries, chase invoices,
       *                         remind about the form — each a boolean column
       *
       * So the journey said "nothing is working on its own" to an owner with
       * two of the three switched on and demonstrably sending email on their
       * behalf. `insight_automations` is empty on every account in the
       * database; the operational ones are the only automations anybody has
       * actually turned on. Counting only the empty table made the node read
       * zero forever.
       *
       * An enabled automation that CANNOT act does not count. A business with
       * the intake reminder on but no published form has nothing running, and
       * saying otherwise is the same overstatement in a different place — so
       * each one is checked, and only the ones whose column is on are checked
       * at all, which costs nothing for a business that has enabled nothing.
       * ───────────────────────────────────────────────────────────────────────
       */
      const operationalRunning = await this.countOperationalAutomations(userId);

      /*
       * ...and the ones that are agents.
       *
       * The third population, added after the comment above was written: an
       * installed catalogue automation and the mailbox channel are both rows in
       * `agents`, both run on a schedule with nobody watching, and neither was
       * in the number. See `countAgentAutomations`.
       */
      const agentRunning = await this.countAgentAutomations(userId);

      const { data: firstView } = await this.supabase
        .from('website_page_views')
        .select('viewed_at')
        .eq('user_id', userId)
        .order('viewed_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      /*
       * Who counts as a client is per-vertical and configurable.
       *
       * Both queries below asked for `lifecycle_stage = 'client'`. THERE IS NO
       * `lifecycle_stage` COLUMN on `crm_contacts`. PostgREST rejects the whole
       * select for one unknown name, the error was destructured away, and both
       * reads fell through to their defaults -- so `clientCount` was 0 and
       * `firstClient` was null for EVERY account on the platform, which held
       * the retention vector permanently `dark` and silently.
       *
       * Stages are rows in `crm_pipeline_stages` with a `stage_type`, and this
       * account's are `family_enrolled` and `initial_consultation`: a therapist
       * vertical whose stage keys were never going to equal the string
       * 'client'. `buildClientStageFilter` is the existing resolver, already
       * used by `CrmEngagementDecayDetector`, and it carries the legacy
       * fallback for accounts whose `stage_type` is not populated.
       */
      const { buildClientStageFilter } = await import('@/lib/crm/StageTypeUtils');
      const clientStageKeys = await buildClientStageFilter(this.supabase, userId);

      const { data: firstClient } = clientStageKeys.length
        ? await this.supabase
            .from('crm_contacts')
            .select('created_at')
            .eq('user_id', userId)
            .in('stage', clientStageKeys)
            .order('created_at', { ascending: true })
            .limit(1)
            .maybeSingle()
        : { data: null };

      /*
       * How many clients, not just when the first one arrived.
       *
       * The retention vector needs both: two months of elapsed time so a lapse
       * is possible, and enough clients for a lapse rate to be a rate rather
       * than an anecdote about one person.
       */
      const { count: clientCount } = clientStageKeys.length
        ? await this.supabase
            .from('crm_contacts')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .in('stage', clientStageKeys)
        : { count: 0 };

      /*
       * The first job the owner handed over, for the journey's last node.
       *
       * A standing automation rather than a one-off kernel run: `run` is the
       * owner pressing a button, which is still the owner working. An entry in
       * `insight_automations` is the platform holding a recurring job on its
       * own — the thing the old day-90 node was pointing at.
       *
       * `status` is deliberately not filtered: an automation later paused was
       * still handed over on the day it was created, and a timeline records
       * what happened rather than what is currently switched on.
       */
      const { data: firstAutomation, error: firstAutomationError } = await this.supabase
        .from('insight_automations')
        .select('created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (firstAutomationError) {
        logger.error(
          { err: firstAutomationError, userId },
          'Failed to read first automation for the journey timeline'
        );
      }

      /*
       * AND THE FIRST AGENT, which is where standing work actually lives now.
       *
       * `insight_automations` above is a retired lane that has never held a row
       * (see the insight-automations cron), so read alone it left the handover
       * node unreachable for every owner, however much work they had handed
       * over. `runningAutomations` already counts the automation and mailbox
       * agents (`countAgentAutomations`); the date of the first one belongs
       * beside it.
       *
       * Paused and removed agents included, for the reason above: the timeline
       * records the day it happened. The switch-style chasers carry no date of
       * being switched on (their columns are booleans), so they cannot date
       * this node; an agent or a legacy row can.
       */
      const { data: firstAgent, error: firstAgentError } = await this.supabase
        .from('agents')
        .select('created_at')
        .eq('user_id', userId)
        .overlaps('tags', [AUTOMATION_AGENT_TAG, INBOX_CHANNEL_TAG])
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (firstAgentError) {
        logger.error({ err: firstAgentError, userId }, 'Failed to read first agent for the journey timeline');
      }
      const firstHandoverAt = earliestOf([firstAutomation?.created_at, firstAgent?.created_at]);

      const daysWithClients = firstClient?.created_at
        ? Math.floor((Date.now() - new Date(firstClient.created_at).getTime()) / (1000 * 60 * 60 * 24))
        : 0;

      // Build metrics map
      const metrics: Record<string, number> = {
        positive_events: winsResult.count || 0,
        // Contacts stand in for traffic when no page views are recorded — a
        // business can be reached without a website on this platform.
        total_visitors: uniqueVisitors || contactsResult.count || 0,
        total_bookings: bookingsResult.count || 0,
        total_invoices: invoicesResult.count || 0,
        total_contacts: contactsResult.count || 0,
        days_with_clients: daysWithClients,
        days_with_bookings: daysWithBookings,
        total_clients: clientCount || 0,
      };

      // Calculate state for each vector
      const vectors: VectorStatus[] = (Object.keys(VECTOR_THRESHOLDS) as VectorKey[]).map((key) => {
        const config = VECTOR_THRESHOLDS[key];
        const dataPoints = metrics[config.metric] || 0;
        const threshold = config.threshold;

        /*
         * Both conditions, where there are two.
         *
         * A vector with an `also` clause is one measured in elapsed time, and
         * the clause is the volume behind it. Lighting on the clock alone let
         * `price` unlock on six weeks and a single booking.
         */
        const alsoPoints = config.also ? metrics[config.also.metric] || 0 : null;
        const alsoMet = config.also ? alsoPoints! >= config.also.threshold : true;

        let state: VectorState;
        if (dataPoints >= threshold && alsoMet) {
          state = 'lit';
        } else if (dataPoints > 0) {
          state = 'learn';
        } else {
          state = 'dark';
        }

        return {
          key,
          name: VECTOR_NAMES[key],
          state,
          dataPoints,
          threshold,
          note: state !== 'lit' ? config.note : undefined,
          also: config.also
            ? {
                metric: config.also.metric,
                current: alsoPoints ?? 0,
                threshold: config.also.threshold,
              }
            : undefined,
        };
      });

      // Count lit vectors
      const litCount = vectors.filter(v => v.state === 'lit').length;

      /*
       * The date the conversion threshold was crossed, for the journey timeline.
       *
       * Read as the Nth row rather than counted, because "when did the 25th
       * visitor arrive" is a position in the log, not an elapsed time. Only run
       * once the count says it happened — before that the query would return
       * nothing and cost a round trip to learn what the count already said.
       *
       * `total_visitors` falls back to contacts where a business has no website,
       * so the crossing is read from whichever source the metric actually used.
       */
      const convVector = vectors.find(v => v.key === 'conv');
      let convCrossedAt: string | null = null;
      if (convVector?.state === 'lit') {
        const nth = convVector.threshold - 1;
        const usedPageViews = (visitorsResult.count || 0) >= convVector.threshold;
        const { data: crossing, error: crossingError } = await this.supabase
          .from(usedPageViews ? 'website_page_views' : 'crm_contacts')
          .select('created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: true })
          .range(nth, nth)
          .maybeSingle();
        if (crossingError) {
          logger.error({ err: crossingError, userId }, 'Failed to read conversion crossing date');
        }
        convCrossedAt = crossing?.created_at ?? null;
      }

      // Determine overall maturity level
      let maturityLevel: MaturityLevel;
      if (litCount === 0) {
        maturityLevel = 'cold_start';
      } else if (litCount <= 2) {
        maturityLevel = 'early';
      } else if (litCount <= 5) {
        maturityLevel = 'running';
      } else {
        maturityLevel = 'mature';
      }

      // Build note
      const learnCount = vectors.filter(v => v.state === 'learn').length;
      const darkCount = vectors.filter(v => v.state === 'dark').length;

      let note: string;
      let noteKey: VectorMaturityData['noteKey'];
      let noteLearning: string[] = [];
      let noteDark: string[] = [];

      if (litCount === 0 && learnCount === 0) {
        noteKey = 'vecs.note.cold';
        note = 'Reading 0 of 7. I start watching the moment you publish — there is genuinely nothing to read until someone visits.';
      } else if (litCount === 7) {
        noteKey = 'vecs.note.full';
        note = 'Reading 7 of 7. This is the whole business now — what brings people in, what stops them, what you\'re owed, who comes back, and what you charge for it.';
      } else {
        noteKey = 'vecs.note.partial';
        noteLearning = vectors.filter(v => v.state === 'learn').map(v => v.key);
        /* The ones with nothing at all. Named for the first time: see
           `noteDark` on the type for why their silence was the problem. */
        noteDark = vectors.filter(v => v.state === 'dark').map(v => v.key);
        const learningVectors = vectors.filter(v => v.state === 'learn').map(v => v.name.toLowerCase());
        const darkVectors = vectors.filter(v => v.state === 'dark').map(v => v.name.toLowerCase());
        const waitingNote = learningVectors.length > 0
          ? ` ${learningVectors.join(', ')} ${learningVectors.length === 1 ? 'needs' : 'need'} more data.`
          : '';
        /* English fallback only; the UI reads the keys. */
        const darkNote = darkVectors.length > 0 ? ` Nothing yet on ${darkVectors.join(', ')}.` : '';
        note = `Reading ${litCount} of 7.${waitingNote}${darkNote}`;
      }

      logger.debug(
        { userId, litCount, maturityLevel, accountAgeDays },
        'Calculated vector maturity'
      );

      return {
        data: {
          vectors,
          maturityLevel,
          litCount,
          totalVectors: 7,
          accountAgeDays,
          journeyAnchors: {
            /*
             * The EARLIEST evidence, not the profile row.
             *
             * This used to read `business_profiles.created_at`, which is not
             * when the business started — it is when its profile row was last
             * written. Deleting and recreating a business resets it to today,
             * and every milestone on the rail is then dated against an anchor
             * younger than the events it is measuring: a first booking from
             * last week lands before day zero, and "today" reads as day 0 on an
             * account that has been trading for months.
             *
             * It is the same trap the vector thresholds were moved off for,
             * documented in the module guidance as "count from the first
             * booking / first client, never from signup". The timeline was
             * missed at the time.
             *
             * The profile row is kept as the LAST resort, for an account with
             * no evidence at all — where it is the only date there is, and
             * where being wrong about it costs nothing because there are no
             * milestones to mis-date.
             */
            accountCreatedAt: earliestOf([
              firstBooking?.created_at,
              firstClient?.created_at,
              firstView?.viewed_at,
              accountResult.data?.created_at,
            ]),
            firstBookingAt: firstBooking?.created_at ?? null,
            firstClientAt: firstClient?.created_at ?? null,
            convCrossedAt,
            firstAutomationAt: firstHandoverAt,
            /*
             * How many are switched on RIGHT NOW.
             *
             * `firstAutomationAt` records that the owner once handed something
             * over and stays set forever; it cannot answer "is anything working
             * on its own today", which is what the journey node claims. An
             * account that turned one on in March and paused it in April has
             * reached the milestone and has nothing running.
             *
             * All THREE places an automation can live: the detector-bound rules
             * in `insight_automations`, the operational switches on the profile,
             * and the agents — installed catalogue automations and the mailbox
             * channel. The last group was missing, so an owner running the Gmail
             * channel was told about everything except it.
             */
            runningAutomations: (activeAutomations ?? 0) + operationalRunning + agentRunning,
          },
          note,
          noteKey,
          noteLearning,
          noteDark,
        },
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to calculate vector maturity');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get confidence threshold for a specific detector
   * Used to show "not enough data to judge" UI
   */
  async getConfidenceThreshold(
    userId: string,
    detectorId: string
  ): Promise<{ current: number; needed: number; isConfident: boolean } | null> {
    // Map detectors to their confidence requirements
    const detectorThresholds: Record<string, { metric: string; needed: number }> = {
      'cash_ar_overdue': { metric: 'total_invoices', needed: 1 },
      'ret_no_show_spike': { metric: 'total_bookings', needed: 10 },
      'sales_stalled': { metric: 'total_contacts', needed: 5 },
      'ops_utilization_low': { metric: 'days_with_bookings', needed: 14 },
      'conv_pipeline_stuck': { metric: 'total_contacts', needed: 10 },
      'crm_cold_leads': { metric: 'total_contacts', needed: 10 },
      'ret_cancellation_spike': { metric: 'total_bookings', needed: 20 },
    };

    const threshold = detectorThresholds[detectorId];
    if (!threshold) {
      return null; // No confidence threshold for this detector
    }

    try {
      let current = 0;

      switch (threshold.metric) {
        case 'total_invoices': {
          const { count } = await this.supabase
            .from('payment_invoices')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId);
          current = count || 0;
          break;
        }
        case 'total_bookings': {
          const { count } = await this.supabase
            .from('scheduling_bookings')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId);
          current = count || 0;
          break;
        }
        case 'total_contacts': {
          const { count } = await this.supabase
            .from('crm_contacts')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId);
          current = count || 0;
          break;
        }
        case 'total_transactions': {
          const { count } = await this.supabase
            .from('payment_transactions')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId);
          current = count || 0;
          break;
        }
        case 'days_with_bookings': {
          const { data: firstBooking } = await this.supabase
            .from('scheduling_bookings')
            .select('created_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: true })
            .limit(1)
            .maybeSingle();
          current = firstBooking?.created_at
            ? Math.floor((Date.now() - new Date(firstBooking.created_at).getTime()) / (1000 * 60 * 60 * 24))
            : 0;
          break;
        }
      }

      return {
        current,
        needed: threshold.needed,
        isConfident: current >= threshold.needed,
      };
    } catch (error) {
      logger.error({ err: error, userId, detectorId }, 'Failed to get confidence threshold');
      return null;
    }
  }
}

// Singleton export
export const insightRepository = (supabase: SupabaseClient) => new InsightRepository(supabase);

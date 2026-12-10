/**
 * Reading the same metric twice, months apart.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE TRAP THIS MODULE IS BUILT AROUND.
 *
 * `insights.current_value` is sitting right there, it is the figure that made
 * the card fire, and it is the WRONG "before". Detectors compute their own
 * numbers from module tables -- a manual-booking share, a cancellation rate
 * over a 60-day window -- while `derived_metrics` holds a separately computed
 * series under the same `metric_key`. The two are not the same measurement,
 * and dividing one by the other compares two populations. That is the error
 * `RetCancelPatternDetector` had to avoid this week by windowing both halves
 * of its rate on `start_time`, and it can exceed 100%.
 *
 * So BOTH readings come from `derived_metrics`, with the same `metric_key` and
 * the same `period_type`: one window ending when the owner acted, one ending
 * now. A metric with no series there is `unmeasurable` -- honestly, and
 * recorded as such -- rather than silently compared against a figure that
 * means something else.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY NOT RE-RUN THE DETECTOR INSTEAD
 *
 * It was the obvious idea and it does not work. A detector returning null is
 * ambiguous three ways -- the problem is fixed, the detector is on cooldown,
 * or the account went quiet -- and `isOnCooldown` is checked INSIDE each
 * `evaluate`, so a measuring job would read "cooled down" as "resolved" and
 * report success for advice nobody took.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CROSS-USER BY DESIGN
 *
 * `findDue` has no `.eq('user_id', …)` because it serves a cron that sweeps
 * every business, the same shape as the queue-drain claim methods -- see
 * CLAUDE.md rule 4 and the `PluginConnectionRepository` precedent. Every other
 * method here is scoped. ⟨unscoped-by-design⟩ marks the one that is not.
 *
 * @module lib/business-os/insight/outcome/MeasurementRepository
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { MovementVerdict } from './judgeMovement';
import { readGapAtAction, type GapAtAction } from './gapAtAction';
import { storedDefinitionVersion } from '@/lib/business-os/insight/detectors/definitionVersions';

const logger = createLogger({ module: 'InsightMeasurementRepository' });

/**
 * How much history each reading averages over.
 *
 * A single day's `derived_metrics` row is noisy -- the series recomputes daily
 * over windows that shift under it -- so a point reading at each end would
 * mostly measure which day of the week the cron happened to run. Two weeks
 * smooths that without reaching so far back that the "after" window overlaps
 * the action it is measuring.
 */
export const READING_WINDOW_DAYS = 14;

const DAY_MS = 86_400_000;

/**
 * Finest first: the tie-break when two series share their newest
 * `period_start`.
 *
 * Ties are routine, not rare. A monthly row starts on the 1st and a weekly one
 * on a Monday, so on those days the daily row has the same `period_start`.
 * Ordering by `period_start` alone then leaves the pick to Postgres, which
 * returns tied rows in no promised order. Daily wins because a 14-day reading
 * window holds about fourteen daily rows but at most one monthly row.
 */
const PERIOD_PREFERENCE = ['daily', 'weekly', 'monthly'] as const;

/** One insight waiting to be re-measured. */
export interface DueInsight {
  id: string;
  userId: string;
  detectorId: string;
  metricKey: string;
  direction: 'above' | 'below';
  outcomeOf: 'acted' | 'dismissed';
  actionAt: string;
  /**
   * The figure stored when the card fired.
   *
   * The only "before" that exists for a finding whose metric has no series:
   * `derived_metrics` has one for 2 of the 11 live keys, and a state has
   * nothing to re-read. Usable as a before ONLY where the detector is on the
   * `GAP_MEASURABLE_DETECTORS` list, because elsewhere it is money or days
   * rather than a count of the gap's rows.
   *
   * Preferred over only when `gapAtAction` is absent — see below.
   *
   * ⚠️ NOT RELIABLY A COUNT, even for a detector on that list.
   * `cash_ar_overdue` stores MONEY here whenever one currency makes a total
   * honest — every live row holds 222.04, 110.00, 4871.70 — and the count only
   * on a multi-currency account. Use `affectedCount` for a count.
   */
  currentValue: number | null;
  /**
   * How many rows the finding was about.
   *
   * Always a count, in every detector, which `currentValue` is not. This is the
   * baseline the gap fallback compares against a gap size, because a gap size
   * is a count of rows and nothing else.
   */
  affectedCount: number | null;
  /**
   * The gap's size AT THE MOMENT THE OWNER ACTED, where it was taken.
   *
   * A better baseline than `currentValue` and not merely a fresher one: the
   * card fired on the night's detection run, the owner acted days later, and
   * overdue sets grow while they sit. Measuring from the earlier figure biases
   * every verdict in one direction — against the action having helped.
   *
   * Stored in `insights.process_parameters` because `insight_measurements`
   * refuses a horizon-0 row (`CHECK (horizon_days > 0)`, verified live).
   */
  gapAtAction: GapAtAction | null;
  /**
   * The detector definition the stored figures were counted under (SA RR-2).
   *
   * From `process_parameters.definition_version`; a row without one is
   * version 1. The sweep refuses to compare these stored figures with a
   * reading taken under a different version.
   */
  definitionVersion: number;
}

export interface MeasurementRow {
  userId: string;
  insightId: string;
  detectorId: string;
  metricKey: string;
  outcomeOf: 'acted' | 'dismissed';
  actionAt: string;
  horizonDays: number;
  valueBefore: number | null;
  valueAfter: number | null;
  direction: 'above' | 'below';
  verdict: MovementVerdict;
  changePercent: number | null;
}

/** The newest measured outcome for one detector. Never `unmeasurable`. */
export interface LastVerdict {
  verdict: 'improved' | 'worsened' | 'unchanged';
  /** Whether the owner acted on that card or dismissed it. */
  outcomeOf: 'acted' | 'dismissed' | 'automated';
  horizonDays: number;
  changePercent: number | null;
  measuredAt: string | null;
}

/**
 * How many of the owner's followed actions on one detector's cards ended in
 * each verdict. See `verdictCountsSince`.
 */
export interface VerdictCounts {
  improved: number;
  worsened: number;
  unchanged: number;
  unmeasurable: number;
}

export class MeasurementRepository {
  constructor(private supabase: SupabaseClient) {}

  /**
   * Insights whose horizon has passed and that have not been measured at it.
   *
   * ⟨unscoped-by-design⟩ Cron-facing: sweeps every business.
   *
   * Two separate reads rather than one anti-join, because PostgREST cannot
   * express `NOT EXISTS` against another table. The candidate set is small --
   * insights acted on or dismissed, which on this platform is currently one --
   * so filtering in memory costs nothing and keeps the query readable.
   */
  async findDue(horizonDays: number, limit = 200): Promise<DueInsight[]> {
    const cutoff = new Date(Date.now() - horizonDays * DAY_MS).toISOString();

    const { data, error } = await this.supabase
      .from('insights')
      .select(
        'id, user_id, detector_id, metric_key, direction, acted_at, dismissed_at, current_value, affected_count, process_parameters'
      )
      .or(`acted_at.lte.${cutoff},dismissed_at.lte.${cutoff}`)
      .not('metric_key', 'is', null)
      .limit(limit);

    if (error) throw error;

    const candidates = (data ?? []) as Array<{
      id: string;
      user_id: string;
      detector_id: string;
      metric_key: string;
      direction: string | null;
      acted_at: string | null;
      dismissed_at: string | null;
      current_value: number | string | null;
      affected_count: number | string | null;
      process_parameters: Record<string, unknown> | null;
    }>;

    if (candidates.length === 0) return [];

    const { data: done, error: doneError } = await this.supabase
      .from('insight_measurements')
      .select('insight_id')
      .eq('horizon_days', horizonDays)
      .in(
        'insight_id',
        candidates.map(c => c.id)
      );

    if (doneError) throw doneError;

    const measured = new Set(
      ((done ?? []) as Array<{ insight_id: string }>).map(r => r.insight_id)
    );

    return candidates
      .filter(c => !measured.has(c.id))
      .map(c => {
        /*
         * Acting wins over dismissing when both are stamped. A card that was
         * dismissed and later acted on is an ACTED card -- the dismissal was
         * reconsidered, and counting it in the control group would put the
         * same insight on both sides of the comparison.
         */
        const acted = c.acted_at;
        const outcomeOf: 'acted' | 'dismissed' = acted ? 'acted' : 'dismissed';
        const actionAt = acted ?? c.dismissed_at;

        if (!actionAt) return null;

        /*
         * `direction` decides what "better" means, so a row without one cannot
         * be judged at all. Skipped rather than defaulted: guessing `above`
         * would report every utilisation recovery as a decline.
         */
        if (c.direction !== 'above' && c.direction !== 'below') {
          logger.debug(
            { insightId: c.id, detectorId: c.detector_id },
            'Insight has no breach direction; cannot judge improvement'
          );
          return null;
        }

        /*
         * Null rejected before Number, because `Number(null)` is 0 and 0 is a
         * meaningful reading here — it is what success looks like. Coercing an
         * absent stored value to zero would report every unmeasurable finding
         * as already solved.
         */
        const stored =
          c.current_value === null || c.current_value === undefined
            ? null
            : Number(c.current_value);

        /*
         * The same null-before-Number care as `current_value` above: a card
         * affecting zero rows is a real reading, and `Number(null)` is 0.
         */
        const affected =
          c.affected_count === null || c.affected_count === undefined
            ? null
            : Number(c.affected_count);

        return {
          id: c.id,
          userId: c.user_id,
          detectorId: c.detector_id,
          metricKey: c.metric_key,
          direction: c.direction,
          currentValue: stored !== null && Number.isFinite(stored) ? stored : null,
          affectedCount: affected !== null && Number.isFinite(affected) ? affected : null,
          /*
           * Shape-checked on the way out of jsonb rather than trusted. The gap
           * id travels with the size for the same reason: the allow-list could
           * have changed between the action and this sweep, and comparing a
           * reading of one gap against the count of another is the population
           * error this module exists to avoid.
           */
          gapAtAction: readGapAtAction(c.process_parameters),
          definitionVersion: storedDefinitionVersion(c.process_parameters),
          outcomeOf,
          actionAt,
        };
      })
      .filter((d): d is DueInsight => d !== null);
  }

  /**
   * The mean of a metric over the window ending at `endingAt`.
   *
   * `periodType` is passed in rather than chosen here, so both readings of a
   * pair are guaranteed to come from the same series — mixing a daily reading
   * with a monthly one is the population error this file exists to avoid.
   *
   * Null when the window holds no rows: "we do not know", which the caller
   * stores as `unmeasurable` rather than treating as zero.
   */
  async readMetricAt(
    userId: string,
    metricKey: string,
    periodType: string,
    endingAt: Date
  ): Promise<number | null> {
    const from = new Date(endingAt.getTime() - READING_WINDOW_DAYS * DAY_MS).toISOString();

    const { data, error } = await this.supabase
      .from('derived_metrics')
      .select('value')
      .eq('user_id', userId)
      .eq('metric_key', metricKey)
      .eq('period_type', periodType)
      .gte('period_start', from)
      .lte('period_start', endingAt.toISOString());

    if (error) throw error;

    const values = ((data ?? []) as Array<{ value: number | string | null }>)
      .map(r => Number(r.value))
      .filter(v => Number.isFinite(v));

    if (values.length === 0) return null;

    return values.reduce((sum, v) => sum + v, 0) / values.length;
  }

  /**
   * Which series this metric actually has, so both readings use one.
   *
   * The newest row's `period_type` wins, and a tie on `period_start` goes to
   * the finest series (`PERIOD_PREFERENCE`). Null when the metric has no
   * series at all, which is the common case for detectors that compute
   * straight from module tables — and the reason `unmeasurable` is a stored
   * verdict.
   *
   * `UNIQUE(user_id, metric_key, period_type, period_start)` means at most one
   * row per period type can share the newest start, so fetching that many rows
   * is enough to see every tied candidate.
   */
  async resolvePeriodType(userId: string, metricKey: string): Promise<string | null> {
    const { data, error } = await this.supabase
      .from('derived_metrics')
      .select('period_type, period_start')
      .eq('user_id', userId)
      .eq('metric_key', metricKey)
      .order('period_start', { ascending: false })
      .limit(PERIOD_PREFERENCE.length);

    if (error) throw error;

    const rows = (data ?? []) as Array<{ period_type: string | null; period_start: string }>;
    if (rows.length === 0) return null;

    const newest = rows[0].period_start;
    const tied = rows.filter(r => r.period_start === newest && r.period_type);
    const rank = (t: string) => {
      const i = (PERIOD_PREFERENCE as readonly string[]).indexOf(t);
      return i === -1 ? PERIOD_PREFERENCE.length : i;
    };
    tied.sort((a, b) => rank(a.period_type!) - rank(b.period_type!));

    return tied[0]?.period_type ?? null;
  }

  /**
   * Store one reading.
   *
   * The unique index on `(insight_id, horizon_days)` is the idempotency
   * guarantee: a re-run can only attempt rows that already exist, and the
   * conflict is swallowed here rather than failing the sweep. Nothing external
   * happens — no send, no charge — so this needs no claim/lease.
   */

  /**
   * What happened LAST time, per detector.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * THE HALF OF THE LOOP NOBODY COULD SEE.
   *
   * `insight_measurements` has been filling up correctly: on the reporting
   * account `cash_ar_overdue` was acted on twice and the figure WORSENED both
   * times (1450 → 1980, 1300 → 1542). The platform knew that and had no way
   * to say it, so the same card went on giving the same advice as though the
   * last two attempts had never happened.
   *
   * An advisor that cannot remember what its own advice did is a report.
   *
   * ONLY MEASURED VERDICTS COME BACK. `unmeasurable` is excluded on purpose:
   * three of the six rows on that account are unmeasurable, and "we looked and
   * could not tell" must never be rendered as a result. INV-1 — the absence of
   * a verdict is not a verdict.
   *
   * Newest per detector, because the owner acts on a card more than once and
   * the most recent attempt is the one worth recalling.
   * ─────────────────────────────────────────────────────────────────────────
   */
  async lastVerdicts(
    userId: string,
    detectorIds: readonly string[]
  ): Promise<Map<string, LastVerdict>> {
    const out = new Map<string, LastVerdict>();
    if (detectorIds.length === 0) return out;

    const { data, error } = await this.supabase
      .from('insight_measurements')
      .select('detector_id, verdict, outcome_of, horizon_days, change_percent, measured_at')
      .eq('user_id', userId)
      .in('detector_id', [...new Set(detectorIds)])
      .in('verdict', ['improved', 'worsened', 'unchanged'])
      .order('measured_at', { ascending: false });

    if (error) {
      /*
       * Silent on a failed read. A card that cannot recall its last outcome is
       * the card we have always had; one that invents a recollection is worse.
       */
      logger.warn({ err: error, userId }, 'Could not read past outcomes; cards will not recall them');
      return out;
    }

    for (const row of data ?? []) {
      const key = (row as { detector_id?: string | null }).detector_id;
      if (typeof key !== 'string' || out.has(key)) continue;

      const r = row as {
        verdict?: string | null;
        outcome_of?: string | null;
        horizon_days?: number | null;
        change_percent?: number | string | null;
        measured_at?: string | null;
      };

      out.set(key, {
        verdict: r.verdict as LastVerdict['verdict'],
        outcomeOf: (r.outcome_of ?? 'acted') as LastVerdict['outcomeOf'],
        horizonDays: Number(r.horizon_days) || 0,
        changePercent:
          r.change_percent === null || r.change_percent === undefined
            ? null
            : Number(r.change_percent),
        measuredAt: r.measured_at ?? null,
      });
    }

    return out;
  }

  /**
   * How the owner's FOLLOWED advice turned out, counted per detector, since a
   * date. Learning loop Phase A, slice 1 (A0-R14, R-6).
   *
   * ─────────────────────────────────────────────────────────────────────────
   * A SIBLING OF `lastVerdicts`, NOT A CHANGE TO IT.
   *
   * `lastVerdicts` keeps the newest verdict per detector because a CARD recalls
   * one attempt ("last time you did this, it worsened"). Ranking needs the
   * count: R-6 moves the preference term by 0.05 per verdict up to a cap, so
   * "improved three times" must be distinguishable from "improved once".
   * `lastVerdicts` and its card behaviour are untouched.
   *
   * ONE VERDICT PER ACTION, NOT PER HORIZON ROW. An insight is measured at
   * several horizons, and counting each row would let one click count two or
   * three times. The newest measurement per insight is the one counted.
   *
   * ONLY ADVICE SHE FOLLOWED. A verdict on an insight she DISMISSED says the
   * figure moved without her acting; "it improved after she ignored it" is not
   * evidence the advice works, and "it worsened after she ignored it" is, if
   * anything, a reason to raise it more, not less. So `outcome_of = 'dismissed'`
   * rows are excluded here. A null `outcome_of` reads as `acted`, the same
   * default `lastVerdicts` applies.
   *
   * `unmeasurable` IS COUNTED, and the ranking gives it no weight (A0-R15).
   * Counting it keeps "we looked and could not tell" visible to a caller
   * without letting it move anything.
   *
   * Returns `null` on a failed read, logged here once at `error`. Null is
   * "unknown", which the ranking treats as no outcome term at all: neutral,
   * never negative (A0-R3).
   * ─────────────────────────────────────────────────────────────────────────
   */
  async verdictCountsSince(
    userId: string,
    since: Date
  ): Promise<Map<string, VerdictCounts> | null> {
    /*
     * PAGED, AND DISMISSED ROWS LEFT OUT IN THE DATABASE.
     *
     * Supabase caps one response at 1,000 rows without saying so, so an
     * unpaged read would quietly drop the oldest verdicts on a busy account.
     * Pages of 1,000, at most 10 (the same bound `OwnerReactionRepository`
     * uses), logged if reached. `outcome_of` is null for older rows, and
     * `neq` alone would drop those too, hence the `or`. `insight_id` is the
     * second sort key so a page edge cannot read a row twice or skip one.
     */
    const PAGE = 1000;
    const MAX_PAGES = 10;
    const data: unknown[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const from = page * PAGE;
      const { data: rows, error } = await this.supabase
        .from('insight_measurements')
        .select('insight_id, detector_id, verdict, outcome_of, measured_at')
        .eq('user_id', userId)
        .gte('measured_at', since.toISOString())
        .or('outcome_of.is.null,outcome_of.neq.dismissed')
        .order('measured_at', { ascending: false })
        .order('insight_id', { ascending: true })
        .range(from, from + PAGE - 1);

      if (error) {
        logger.error(
          { err: error, userId },
          'Could not read past outcomes for ranking; ranking without them'
        );
        return null;
      }

      data.push(...(rows ?? []));
      if (!rows || rows.length < PAGE) break;
      if (page === MAX_PAGES - 1) {
        logger.warn({ userId, rows: data.length }, 'Past outcomes hit the page limit; counting the newest only');
      }
    }

    const counted = new Set<string>();
    const out = new Map<string, VerdictCounts>();

    for (const row of data) {
      const r = row as {
        insight_id?: string | null;
        detector_id?: string | null;
        verdict?: string | null;
        outcome_of?: string | null;
      };
      if (typeof r.detector_id !== 'string' || typeof r.insight_id !== 'string') continue;
      if ((r.outcome_of ?? 'acted') === 'dismissed') continue;

      /* Newest first, so the first row seen for an insight is its newest horizon. */
      if (counted.has(r.insight_id)) continue;
      counted.add(r.insight_id);

      const verdict = r.verdict;
      if (
        verdict !== 'improved' &&
        verdict !== 'worsened' &&
        verdict !== 'unchanged' &&
        verdict !== 'unmeasurable'
      ) {
        continue;
      }

      const held = out.get(r.detector_id) ?? {
        improved: 0,
        worsened: 0,
        unchanged: 0,
        unmeasurable: 0,
      };
      held[verdict] += 1;
      out.set(r.detector_id, held);
    }

    return out;
  }

  async record(row: MeasurementRow): Promise<'written' | 'already'> {
    const { error } = await this.supabase.from('insight_measurements').insert({
      user_id: row.userId,
      insight_id: row.insightId,
      detector_id: row.detectorId,
      metric_key: row.metricKey,
      outcome_of: row.outcomeOf,
      action_at: row.actionAt,
      horizon_days: row.horizonDays,
      value_before: row.valueBefore,
      value_after: row.valueAfter,
      direction: row.direction,
      verdict: row.verdict,
      change_percent: row.changePercent,
    });

    // 23505 = unique_violation: another run got there first.
    if (error?.code === '23505') return 'already';
    if (error) throw error;

    return 'written';
  }
}

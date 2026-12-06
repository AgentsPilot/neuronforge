/**
 * What the model is told about a business, and what it is deliberately not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The model's job is to notice a SHAPE worth asking about, then write the query
 * that would settle it. For that it needs to know what this business has enough
 * of to group by, and roughly how its numbers have moved. It does not need to
 * know who anybody is.
 *
 * SO NO PEOPLE, AND NO OWNER TEXT.
 *
 * No client names, no emails, no message bodies, no chat questions. Partly
 * privacy -- `bos-llm-call-standards` Standard 5 forbids owner text in logs and
 * the same reasoning applies to a prompt -- and partly quality: given a name,
 * a model reaches for it, and "David never rebooks" is a claim about one person
 * that the verifier will throw away for lack of a denominator. Shapes produce
 * answerable questions; names produce anecdotes.
 *
 * WHY COUNTS AND NOT ROWS
 *
 * A row dump would be larger, slower, more expensive, and would invite the
 * model to do arithmetic -- which is the one thing this design never lets it
 * do. Counts tell it what can be grouped; the query it writes does the rest.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { renderCatalogForPrompt } from '../../bizql/planner/catalogPrompt';
import { AuditTrailRepository } from '@/lib/repositories/AuditTrailRepository';
import { MIN_ROWS_FLOOR } from './verify';
import { installedAutomations } from '@/lib/business-os/automations/install';
import { automationById } from '@/lib/business-os/automations/catalog';
import { agentCoverage } from '@/lib/business-os/gaps/coverage';

const logger = createLogger({ module: 'hypothesisProfile' });

/** How far back the behaviour and metric history is summarised. */
const BEHAVIOUR_DAYS = 30;
const METRIC_PERIODS = 12;

/**
 * Entities worth telling the model it has.
 *
 * Each maps to a catalog entity the model can write a query against, so there
 * is no point reporting a count for something it cannot then group.
 */
const COUNTED_TABLES = [
  'scheduling_bookings',
  'payment_invoices',
  'payment_transactions',
  'proposals',
  'crm_contacts',
  'scheduling_services',
] as const;

/**
 * One table's weekly counts, with `table` keeping the literal type it has in
 * `COUNTED_TABLES`.
 *
 * Named rather than written inline at the `filter` below, because a type
 * predicate must be assignable to the type of the thing it narrows: widening
 * `table` to `string` there makes `r is { table: string; … }` illegal against
 * an array whose element type is the literal union. The declared return type
 * stays `string`, which this is assignable to.
 */
type WeeklySeries = { table: (typeof COUNTED_TABLES)[number]; perWeek: number[] };

/** How many weeks of activity the profile shows. Matches `BizStoppedTogetherDetector`. */
const PROFILE_WEEKS = 10;
const WEEK_MS = 7 * 86_400_000;

/**
 * Rows created per week per counted table.
 *
 * Counted in TypeScript rather than asked of the database: there is no
 * `date_trunc` available here, and a hand-written `group by` would be the raw
 * SQL this module is meant to keep out of the insight path.
 *
 * A table that cannot be read is OMITTED rather than reported as zeros. A row
 * of zeros is a claim that nothing happened, and INV-1 is that absence and
 * zero stay distinguishable — a model shown false zeros would ask why the
 * business stopped when the truth is that the read failed.
 */
async function weeklyActivity(
  supabase: SupabaseClient,
  userId: string
): Promise<Array<{ table: string; perWeek: number[] }>> {
  const now = Date.now();
  const since = new Date(now - PROFILE_WEEKS * WEEK_MS).toISOString();

  const reads = await Promise.all(
    COUNTED_TABLES.map(async table => {
      const { data, error } = await supabase
        .from(table)
        .select('created_at')
        .eq('user_id', userId)
        .gte('created_at', since);

      if (error) {
        logger.warn({ err: error, userId, table }, 'Could not read weekly activity for the profile');
        return null;
      }

      const perWeek = Array<number>(PROFILE_WEEKS).fill(0);
      for (const row of data ?? []) {
        const at = Date.parse((row as { created_at?: string | null }).created_at ?? '');
        if (!Number.isFinite(at)) continue;
        const weeksAgo = Math.floor((now - at) / WEEK_MS);
        if (weeksAgo < 0 || weeksAgo >= PROFILE_WEEKS) continue;
        perWeek[PROFILE_WEEKS - 1 - weeksAgo] += 1;
      }

      return { table, perWeek };
    })
  );

  return reads.filter((r): r is WeeklySeries => r !== null);
}

export interface BusinessProfile {
  /** Row counts, so the model knows what has enough behind it to group. */
  counts: Record<string, number>;
  /**
   * Rows created per week per table, oldest week first.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * THE SHAPE THE PROFILE WAS MISSING.
   *
   * `counts` are static totals and `metrics` are whatever `derived_metrics`
   * happens to hold, so the model could see HOW MUCH a business has and not
   * WHEN any of it happened. Given only that, the first question it asked on
   * the reporting account was "one of the services has significantly fewer
   * bookings than the others" — necessarily true of any set of services, and
   * duly rejected as a tautology.
   *
   * Timing is where the real question was. On that same account bookings and
   * payments both stopped after the week of 13 November while invoicing
   * carried on — visible in a weekly series and in nothing else the profile
   * held. A model cannot ask about a shape it has never been shown.
   * ─────────────────────────────────────────────────────────────────────────
   */
  weekly: Array<{ table: string; perWeek: number[] }>;
  /**
   * Recent metric history: key, period type, and the ordered values.
   *
   * The VALUES matter more than any average. The finding that prompted this
   * feature is visible only in the sequence: `[0,0,0,0,0,100,100]` is a
   * bimodal repeat rate, and a mean of 28.6 hides exactly the thing worth
   * saying about it.
   */
  metrics: Array<{ key: string; periodType: string; values: number[] }>;
  /** What the owner did by hand, by action, in the window. */
  behaviour: Array<{ action: string; count: number; days: number }>;
  /**
   * What is already running on the owner's behalf.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * CONTEXT ONLY. NOT QUERYABLE, AND THE PROMPT SAYS SO.
   *
   * There is no `agents` entity in the BizQL catalog — 25 entities, none
   * agent-related — so a question about an agent has no expressible query, and
   * the validator would discard any proposal naming one. Telling the model
   * about the estate without that caveat would invite exactly those wasted
   * proposals.
   *
   * It is here for the opposite purpose: so the model stops asking about work
   * something is already doing. "Why are so many invoices overdue" is a poor
   * question on an account whose chaser covers them to day 60, and the model
   * had no way to know that.
   * ─────────────────────────────────────────────────────────────────────────
   */
  automation: Array<{ id: string; covers: string | null; coveringToDay: number | null }>;
  /** The catalog, so a proposed query can name real entities and fields. */
  catalog: string;
  /** Stated so the prompt can say what window everything covers. */
  windowDays: number;
}

export async function buildProfile(
  supabase: SupabaseClient,
  userId: string
): Promise<BusinessProfile> {
  const since = new Date(Date.now() - BEHAVIOUR_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const counts: Record<string, number> = {};
  await Promise.all(
    COUNTED_TABLES.map(async table => {
      const { count, error } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId);

      /*
       * A table that cannot be read is OMITTED, not reported as zero.
       *
       * Zero would tell the model "you have no invoices", and it would then
       * propose nothing about invoices -- a silent narrowing caused by an
       * error. Absent at least cannot be reasoned from.
       */
      if (error) {
        logger.warn({ err: error, userId, table }, 'Count unavailable; omitted from the profile');
        return;
      }
      counts[table] = count ?? 0;
    })
  );

  /*
   * The metric history, ordered oldest first.
   *
   * Only non-trivial series: a key whose every value is zero says nothing
   * except that its event never fired, and sending dozens of flat zeros
   * crowds out the series that have something in them. `derived_metrics` on a
   * young account is mostly zeros.
   */
  const automation = await readAutomationContext(userId);

  const metrics: BusinessProfile['metrics'] = [];
  const { data: metricRows, error: metricError } = await supabase
    .from('derived_metrics')
    .select('metric_key, period_type, period_start, value')
    .eq('user_id', userId)
    .order('period_start', { ascending: true });

  if (metricError) {
    logger.warn({ err: metricError, userId }, 'Metric history unavailable');
  } else {
    const series = new Map<string, number[]>();
    for (const row of metricRows ?? []) {
      const key = `${row.metric_key}|${row.period_type}`;
      const list = series.get(key) ?? [];
      list.push(Number(row.value) || 0);
      series.set(key, list);
    }

    for (const [key, values] of series) {
      const recent = values.slice(-METRIC_PERIODS);
      if (recent.every(v => v === 0)) continue;

      const [metricKey, periodType] = key.split('|');
      metrics.push({ key: metricKey, periodType, values: recent });
    }
  }

  /*
   * What the owner did themselves.
   *
   * Through `AuditTrailRepository.countOwnerActionsSince`, which applies the
   * BD-26 owner exclusions and filters out the agent platform's telemetry --
   * `audit_trail` is shared, and the agent side outnumbers Business OS in it.
   * Counts only: the repository returns no `details` or `changes`, so no owner
   * text can reach a prompt through this path even by mistake.
   */
  const behaviour: BusinessProfile['behaviour'] = [];
  const auditRepo = new AuditTrailRepository(supabase);
  const { data: tallies, error: behaviourError } = await auditRepo.countOwnerActionsSince(
    userId,
    since
  );

  if (behaviourError) {
    logger.warn({ err: behaviourError, userId }, 'Owner behaviour unavailable');
  } else {
    for (const tally of tallies ?? []) {
      behaviour.push({ action: tally.action, count: tally.count, days: tally.days.size });
    }
  }

  const weekly = await weeklyActivity(supabase, userId);

  return {
    counts,
    weekly,
    metrics,
    behaviour,
    automation,
    /*
     * The whole catalog, read-only.
     *
     * `includeActions` stays false: a hypothesis is a question, and a model
     * offered write verbs in the same breath may propose one. The verifier only
     * runs `op: 'compute'`, so a write could never execute -- but not offering
     * it is cheaper than relying on that.
     */
    catalog: renderCatalogForPrompt({ includeActions: false }),
    windowDays: BEHAVIOUR_DAYS,
  };
}

/**
 * What is running on the owner's behalf, for context only.
 *
 * Degrades to an empty list, and that is the safe direction here: an empty
 * estate means the model is told nothing is covered, so it may ask about work
 * an agent is in fact handling. A wasted question is recoverable; claiming
 * coverage we could not read would steer the model AWAY from something real.
 */
async function readAutomationContext(
  userId: string
): Promise<BusinessProfile['automation']> {
  try {
    const [installed, coverage] = await Promise.all([
      /* Reading, for a model prompt. Not a person opening a list, so it does
         not install anything — see `installedAutomations`. */
      installedAutomations(userId, { ensureEssentials: false }),
      agentCoverage(userId),
    ]);

    return installed
      .filter(automation => Boolean(automation.automationId))
      .map(automation => {
        const covers = automationById(automation.automationId)?.coversGap ?? null;
        return {
          id: automation.automationId,
          covers,
          coveringToDay: covers ? coverage.get(covers as never) ?? null : null,
        };
      });
  } catch (error) {
    logger.warn({ err: error, userId }, 'Could not read the automation estate for the profile');
    return [];
  }
}

/**
 * The point at which asking a model is worth the call.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * Raised from `MIN_ROWS_FLOOR * 4` (20) after watching it run. 20 rows is the
 * arithmetic minimum for the VERIFIER -- four groups of five -- and at that
 * volume every proposal the model returned was a tautology: "some services have
 * more bookings than others", which is what five small numbers always look like.
 *
 * The verifier's floor answers "can this comparison be computed". This answers
 * a different question: "is there enough here that a comparison could SURPRISE
 * anybody". On a business with four clients the owner already knows everything
 * there is to know, so the honest answer is no, however well-evidenced the
 * arithmetic.
 *
 * It is written as a multiple of the floor so the two move together. Lower it
 * when a real account is producing findings worth reading and this is what
 * holds them back -- that is evidence. Raising it on a hunch is not.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * LOWERED FROM `* 30` (150) TO `* 8` (40) ON 2026-12-04, ON EVIDENCE.
 *
 * At 150 the gate admitted NOBODY. Measured across all 9 live accounts, the
 * largest single entity on each was: 63, 55, 29, 28, 6, 4, 3, 2, 2. So the
 * largest business on the platform missed the gate by 87 rows, and the loop was
 * switched off for everyone by arithmetic rather than by decision.
 *
 * `insight_hypotheses` bears that out: 8 rows ever, two businesses, every one
 * dated 2026-10-06 — before the raise. Nothing since.
 *
 * 40 admits two accounts (63 and 55), both of which also clear the two-series
 * requirement. It deliberately does NOT go back to 20, which would admit the
 * 29- and 28-row accounts as well: 20 is what produced "some services have more
 * bookings than others", and that finding stands. 40 is eight groups that each
 * clear the verifier's floor, double the arithmetic minimum.
 *
 * WHAT THIS DOES NOT YET KNOW. Whether the proposals at 40 are worth reading is
 * not established — that needs the loop to actually run, which it cannot do at
 * 150. The evidence here is only that the current value admits nobody, which is
 * a different and weaker claim than "40 is right". It is cheap to find out: one
 * call per business per week, `MAX_PROPOSALS = 6`, and `settings.enabled` turns
 * the whole thing off without a deploy if the output is noise.
 * ───────────────────────────────────────────────────────────────────────────
 *
 * This is also why the weekly cron stays SCHEDULED rather than switched off: the
 * gate decides, so an account that grows into it starts being asked without
 * anybody remembering to turn something on.
 * ───────────────────────────────────────────────────────────────────────────
 */
const MIN_ROWS_IN_ONE_ENTITY = MIN_ROWS_FLOOR * 8;

/**
 * Is there enough here to be worth asking a model about?
 *
 * Checked BEFORE the call, so a brand-new account costs nothing. The test is
 * per-entity, not total: a thousand rows spread across six tables with twenty
 * each is six entities nothing can be grouped within, while thirty bookings in
 * one is a real question waiting to be asked. A grouped query lives inside one
 * entity, so that is the unit.
 *
 * Two non-flat metric series as well, because a profile with no movement in it
 * gives the model nothing to notice.
 */
export function worthAsking(profile: BusinessProfile): boolean {
  const largest = Math.max(0, ...Object.values(profile.counts));
  return largest >= MIN_ROWS_IN_ONE_ENTITY && profile.metrics.length >= 2;
}

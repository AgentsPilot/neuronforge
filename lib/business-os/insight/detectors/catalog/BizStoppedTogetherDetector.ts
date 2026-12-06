/**
 * Two Parts Of The Business That Stopped On The Same Day
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FIRST DETECTOR THAT READS MORE THAN ONE DOMAIN
 *
 * The other 49 each watch one thing and report a level: revenue is down 74%,
 * 30 hours are empty, 16 invoices are overdue. Each is true, none can see
 * another, and the owner is left to guess whether they are the same trouble.
 *
 * Measured on the reporting account, 2026-12-04, they were:
 *
 *   bookings taken      last on 12 Nov, nothing for 22 days
 *   payments received   last on 12 Nov, nothing for 22 days
 *   invoices issued     still going, 10 in the last 21 days
 *
 * `cash_income_drop` saw the revenue fall. `ops_utilization_low` saw the empty
 * calendar. Neither could see that they ended on the same day, nor that the
 * invoicing carried on afterwards — which is what turns two complaints into
 * one statement an owner can act on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT WILL NOT SAY
 *
 * If EVERYTHING stops at once, this is silent. No contrast means the likeliest
 * explanation is that nobody is using the system — a holiday, a closure, a
 * broken integration — and announcing "your bookings collapsed" when the truth
 * is "your records stopped" would be the most damaging sentence on the
 * dashboard. `stoppedTogether` enforces that refusal; see its note.
 *
 * It is also silent on a single series stopping, because that is precisely
 * what a one-domain detector already reports, and on two series that stopped
 * in different weeks, because "together" is the entire claim.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO MODEL DECIDES ANYTHING HERE
 *
 * Whether two series went quiet in the same week is arithmetic. INV-7: the
 * model may propose questions, code computes every answer. A narrator may
 * phrase this afterwards from the figures below; it may not find it.
 *
 * @see lib/business-os/insight/reason/togetherAt.ts
 * @see docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import { stoppedTogether, type Series } from '../../reason/togetherAt';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import type { BusinessState } from '../../state/BusinessState';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'BizStoppedTogetherDetector' });

/** Ten weeks: long enough to show a habit, short enough to still be news. */
const WEEKS = 10;
const WEEK_MS = 7 * 86_400_000;

/**
 * The series this watches, and the entity each is counted from.
 *
 * Deliberately the four an owner would name if asked what their week consists
 * of: work coming in, money arriving, bills going out, people appearing. Each
 * is a COUNT of rows created, never a sum, because a sum would make this a
 * money claim and money claims belong to the cash detectors.
 */
const WATCHED = [
  { key: 'bookings_taken', entity: 'bookings', plain: 'taking bookings' },
  { key: 'payments_received', entity: 'transactions', plain: 'receiving payments' },
  { key: 'invoices_issued', entity: 'invoices', plain: 'issuing invoices' },
  { key: 'contacts_added', entity: 'contacts', plain: 'adding new contacts' },
] as const;

/** Which table each series is counted from, for matching the tempo face. */
const TABLE_FOR: Record<string, string> = {
  bookings_taken: 'scheduling_bookings',
  payments_received: 'payment_transactions',
  invoices_issued: 'payment_invoices',
  contacts_added: 'crm_contacts',
};

/** The owner-readable name of a series, for the narrator. */
function plainName(key: string): string {
  return WATCHED.find(w => w.key === key)?.plain ?? key;
}

export class BizStoppedTogetherDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'biz_stopped_together',
    name: 'Two Parts Of The Business Stopped Together',
    category: 'operations',
    description:
      'Finds two or more parts of the business that went quiet in the same week while something else kept running',

    watchedMetrics: [],
    documentsEventTypes: [],

    baselineWindow: 'week',
    thresholdType: 'absolute',
    threshold: 0,
    direction: 'above',
    /*
     * The sample is the WEEKS, not the rows, and `togetherAt` enforces its own
     * floor: a series needs real activity before its silence counts as a
     * change. One here keeps this detector's own gate out of that decision.
     */
    minSamples: 1,

    severityFn: (count: number): InsightSeverity => {
      /*
       * `count` is how many parts stopped. Three at once with something still
       * running is close to the whole business; two is serious either way.
       */
      if (count >= 3) return 'critical';
      return 'high';
    },

    /*
     * No automation. Nothing can be sent that would restart bookings, and the
     * answer depends entirely on WHY — a closure, a broken integration, a
     * channel that died. Offering a button here would be the fallback offer
     * `offeredFromInsight: false` exists to prevent.
     */
    pairedProcessId: undefined,

    /*
     * Runs regardless of vector maturity. This is a `pattern` claim about the
     * owner's own history and needs no comparison with anything else, and an
     * account quiet enough to trip it is exactly the one whose vectors are
     * dark.
     */
    ignoresVectorMaturity: true,

    eligibleForAutomation: false,
    /*
     * A week. The finding is about weeks, so re-raising it daily would be the
     * same sentence seven times about one event.
     */
    cooldownHours: 168,
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  async evaluate(userId: string, state?: BusinessState): Promise<DetectionResult | null> {
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    const now = Date.now();
    const windowStart = new Date(now - WEEKS * WEEK_MS);

    /*
     * One read per series, bounded, in parallel. Counting in TypeScript rather
     * than asking the database to group: BizQL has no date_trunc, and a
     * hand-written `group by` here would be the raw SQL the migration exists
     * to remove.
     */
    /*
     * ─────────────────────────────────────────────────────────────────────
     * THE SNAPSHOT FIRST, OUR OWN READS ONLY IF THERE ISN'T ONE.
     *
     * `BusinessState.tempo` carries exactly these series, built once for the
     * whole run. Reading them again here would be four more queries per
     * business for an answer already in hand — the duplication the snapshot
     * was built to remove, and the reason it existed with no consumer.
     *
     * The fallback is not defensive clutter: the dry-run harness and the
     * tests call `evaluate(userId)` with no state, and a detector that went
     * silent there would be untestable and invisible in the one tool that
     * has caught bugs no unit test could.
     *
     * A tempo face that REFUSES is honoured as a refusal. Its own rule is
     * that a partial picture is worse than none, because the series that
     * failed to read might be the one still running — and without it a stop
     * looks total when it is not.
     * ─────────────────────────────────────────────────────────────────────
     */
    const fromState = state?.tempo;
    if (fromState) {
      if (fromState.read.state !== 'ok' || !fromState.weekly) {
        logger.info(
          { userId, state: fromState.read.state },
          'Tempo face is not whole; making no cross-domain claim'
        );
        this.logDetection(userId, null);
        return null;
      }

      /*
       * `(w): Series | null` is declared rather than inferred. `WATCHED` is
       * `as const`, so an inferred `key` keeps its literal type and the
       * narrowing predicate below — whose `Series.key` is a plain `string` —
       * is then wider than the thing it narrows, which TypeScript refuses.
       */
      const named: Series[] = fromState.weekly
        .map((w): Series | null => {
          const watched = WATCHED.find(x => TABLE_FOR[x.key] === w.table);
          return watched ? { key: watched.key, weekly: w.perWeek as Array<number | null> } : null;
        })
        .filter((x): x is Series => x !== null);

      return this.conclude(userId, named, Date.now());
    }

    const series: Series[] = [];

    for (const watched of WATCHED) {
      let rows: Array<{ created_at?: string | null }> | null = null;

      try {
        rows = await detectorRows<{ created_at?: string | null }>(userId, {
          entity: watched.entity,
          select: ['created_at'],
          where: [{ field: 'created_at', op: 'gte', value: windowStart.toISOString() }],
          orderBy: [{ field: 'created_at', dir: 'desc' }],
        });
      } catch (err) {
        /*
         * An unreadable series makes the whole claim impossible, not weaker:
         * the week we cannot see might hold the activity that disproves a
         * stop. Marking it null lets `stateOf` return `unreadable` and the
         * finding is withheld. INV-1.
         */
        logger.warn(
          { err, userId, series: watched.key },
          'Could not read a series; no cross-domain claim will be made'
        );
        series.push({ key: watched.key, weekly: Array(WEEKS).fill(null) });
        continue;
      }

      series.push({ key: watched.key, weekly: this.intoWeeks(rows ?? [], now) });
    }

    return this.conclude(userId, series, now);
  }

  /** The finding, from series however they were obtained. */
  private conclude(userId: string, series: Series[], now: number): DetectionResult | null {
    const finding = stoppedTogether(series);
    if (!finding) {
      this.logDetection(userId, null);
      return null;
    }

    const lastActiveWeekStart = new Date(
      now - (WEEKS - 1 - finding.weekIndex) * WEEK_MS
    );

    /*
     * ─────────────────────────────────────────────────────────────────────
     * THE FACTS, IN WORDS, OR THE NARRATOR INVENTS SOME.
     *
     * The first run of this detector produced a perfect detection and a card
     * reading "2 לקוחות פוטנציאליים לא הגיבו" — two leads who did not reply.
     * There are no leads in this finding. The prompt receives a COUNT, a
     * category and a severity; `affectedCount` here is how many PARTS of the
     * business stopped, and handed a bare 2 the model wrote the most familiar
     * story that fits a 2.
     *
     * `narrationSubject` is the declared channel for exactly this: the
     * subject of the sentence, in words, so phrasing stays the model's job
     * and the content stays ours. INV-7.
     *
     * English because the narrator translates; it is the one thing it is for.
     * ─────────────────────────────────────────────────────────────────────
     */
    const stoppedPlain = finding.stopped.map(plainName).join(' and ');
    const runningPlain = finding.stillRunning.map(plainName).join(' and ');
    const weekLabel = lastActiveWeekStart.toISOString().slice(0, 10);

    const narrationSubject =
      `${stoppedPlain} both stopped after the week of ${weekLabel}, ` +
      `${finding.quietWeeks} weeks ago, and there has been none since. ` +
      `Meanwhile ${runningPlain} carried on as normal. ` +
      `This is about those parts of the business, NOT about leads, replies or clients.`;

    const result = this.createDetectionResult({
      narrationSubject,
      severity: this.definition.severityFn(finding.stopped.length, 0),
      /*
       * This watches no single series, which is the point of it: the finding is
       * a shape ACROSS four of them. `metricKey` is required all the same, so
       * the key names what was counted rather than borrowing one that nearly
       * fits — the defect recorded on `operations.automation_backlog`, where a
       * borrowed key made a card describe an intake form as a service.
       * Nothing writes a `derived_metrics` row under it, so the outcome loop
       * reports `unmeasurable`, which is true.
       */
      metricKey: 'operations.domains_stopped',
      /* How many parts stopped. The unit says so. */
      currentValue: finding.stopped.length,
      baselineValue: 0,
      thresholdValue: 0,
      percentChange: 0,
      direction: 'above',
      /*
       * No entity ids and no money. This is a claim about the SHAPE of the
       * weeks, not about particular records, and attaching a figure invented
       * from a count would be the INV-2 defect this module keeps relearning.
       */
      affectedCount: finding.stopped.length,
      /*
       * The denominator is the WEEKS, not the rows. H15: a claim that is not
       * about a single instance has to say what it was measured over, and
       * what this was measured over is ten weeks of the owner's own history.
       * Reporting a row count here would name a denominator nothing divided
       * by, which is the defect that guard exists for.
       */
      sampleSize: WEEKS,
      affectedEntityType: undefined,
      estimatedImpactUsd: undefined,
      processParameters: {
        stopped: finding.stopped,
        still_running: finding.stillRunning,
        quiet_weeks: finding.quietWeeks,
        last_active_week: lastActiveWeekStart.toISOString().slice(0, 10),
      },
    });

    logger.info(
      {
        userId,
        stopped: finding.stopped,
        stillRunning: finding.stillRunning,
        quietWeeks: finding.quietWeeks,
        lastActiveWeek: lastActiveWeekStart.toISOString().slice(0, 10),
      },
      'Parts of the business went quiet in the same week while others kept running'
    );

    this.logDetection(userId, result);
    return result;
  }

  /**
   * Rows into one count per week, oldest first.
   *
   * The last bucket is the current, partial week. That is correct for this
   * question: a week with nothing in it so far is quiet, and `togetherAt`
   * requires two whole quiet weeks before it will say anything, so a partial
   * week can never be the thing that triggers a finding.
   */
  private intoWeeks(rows: Array<{ created_at?: string | null }>, now: number): number[] {
    const weekly = Array<number>(WEEKS).fill(0);

    for (const row of rows) {
      const at = row.created_at ? Date.parse(row.created_at) : NaN;
      if (!Number.isFinite(at)) continue;

      const weeksAgo = Math.floor((now - at) / WEEK_MS);
      if (weeksAgo < 0 || weeksAgo >= WEEKS) continue;

      weekly[WEEKS - 1 - weeksAgo] += 1;
    }

    return weekly;
  }
}

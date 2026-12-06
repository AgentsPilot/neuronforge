/**
 * How a detector reads the business: through BizQL, in one place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A HELPER AND NOT `runBusinessQuery` AT EVERY CALL SITE
 *
 * 45 detectors, 99 reads. Each one needs the same four things, and each one is
 * a chance to forget one:
 *
 *   · `consumer: 'detector'`, so the compiler knows who is asking
 *   · narrowing `QueryResult` to `FindResult` — it is a union of four op
 *     results, and a cast at every read is 99 chances to cast to the wrong one
 *   · an explicit `limit`, because a reported count must never be a page size
 *   · the owner id in the CONTEXT and never in the query, which is the whole
 *     point: the compiler forces `user_id` from context, so a query cannot
 *     reach another tenant even if it tried to
 *
 * ⚠️ `numeric` COLUMNS COME BACK AS STRINGS. PostgREST returns `numeric` as a
 * string, and detectors have always relied on that — `parseFloat(inv.amount)`
 * is the normal shape. Type a row's money field as `number` and the compiler
 * will accept it while `parseFloat` silently receives something else. Rows are
 * returned loosely typed on purpose; narrow them at the call site to match what
 * the detector's own arithmetic already assumes.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/detectors/detectorQuery
 */

import { runBusinessQuery } from '@/lib/business-os/bizql';
import type {
  ComputeQuery,
  ComputeResult,
  FindQuery,
  FindResult,
  IncludeSpec,
  Predicate,
  QueryRow,
} from '@/lib/business-os/bizql/types';

/**
 * A detector's default ceiling.
 *
 * Not a page size. Far above any live account's row count, and the point of
 * having one at all is that a truncated read must never be reported as a total.
 * Pass a different one where a detector genuinely needs more.
 */
export const DETECTOR_ROW_CEILING = 500;

export interface DetectorFindOptions {
  entity: string;
  where?: Predicate[];
  select?: string[];
  orderBy?: FindQuery['order_by'];
  limit?: number;
  /**
   * Fields from a related row, alongside the main ones.
   *
   * The row comes back with the relation NESTED under its own key -- `include:
   * [{ relation: 'service', select: ['price'] }]` yields
   * `row.service = { price }` -- which is the same shape the hand-written
   * `select('…, service:scheduling_services(price)')` produced, so a migrated
   * read keeps its arithmetic.
   *
   * Worth preferring over a second read where the figures belong to one row:
   * the compiler also puts the owner filter on the EMBEDDED side, and a
   * hand-written embed had no scope on the child at all.
   */
  include?: IncludeSpec[];
}

/**
 * Read rows for one owner.
 *
 * Returns the rows directly: every detector that used this pattern checked
 * `if (!data || data.length === 0)` against a possibly-null array, and an empty
 * array says the same thing without the null branch. A FAILED read still
 * throws, which is what the engine's per-detector catch is for — a detector
 * that could not look must not be read as having looked and found nothing.
 */
export async function detectorFind(
  userId: string,
  options: DetectorFindOptions
): Promise<QueryRow[]> {
  const result = (await runBusinessQuery(
    {
      op: 'find',
      entity: options.entity,
      ...(options.where ? { where: options.where } : {}),
      ...(options.select ? { select: options.select } : {}),
      ...(options.include ? { include: options.include } : {}),
      ...(options.orderBy ? { order_by: options.orderBy } : {}),
      limit: options.limit ?? DETECTOR_ROW_CEILING,
    } as FindQuery,
    { userId, consumer: 'detector' }
  )) as FindResult;

  return result.rows ?? [];
}

/**
 * The same read, typed by the caller.
 *
 * A convenience over `detectorFind` so a call site reads as one expression
 * rather than a read plus a cast. The shape is the caller's claim about what it
 * asked for — see the note above about `numeric`.
 */
export async function detectorRows<T>(
  userId: string,
  options: DetectorFindOptions
): Promise<T[]> {
  return (await detectorFind(userId, options)) as unknown as T[];
}

/** A counted answer, and whether the count is the whole of it. */
export interface DetectorCount {
  /** Null when the aggregate could not be computed. */
  value: number | null;
  /**
   * The scan hit BizQL's aggregate cap (5,000 rows), so `value` is a FLOOR and
   * not a total.
   *
   * It exists because the alternative is what detectors did before: read rows
   * and report `rows.length`, which silently returns the page size the moment
   * the real figure passes it. A busy month of page views does pass it. A
   * detector that cannot tell the difference must refuse the finding rather
   * than publish a ceiling as a measurement.
   */
  approximate: boolean;
}

/**
 * How many — counted, not collected.
 *
 * `find` + `.length` is the wrong instrument for a count and the right one for
 * a list, and the two have been confused here before: every entity has a
 * `maxLimit` (1,000 on page views, 100 on website blocks), so a row count is
 * capped by the catalog whether or not the caller asked for a limit, and the
 * cap looks exactly like a smaller business.
 */
export async function detectorCount(
  userId: string,
  options: { entity: string; where?: Predicate[]; field?: string; distinct?: boolean }
): Promise<DetectorCount> {
  const result = (await runBusinessQuery(
    {
      op: 'compute',
      entity: options.entity,
      ...(options.where ? { where: options.where } : {}),
      agg: {
        fn: 'count',
        ...(options.field ? { field: options.field } : {}),
        ...(options.distinct ? { distinct: true } : {}),
      },
    } as ComputeQuery,
    { userId, consumer: 'detector' }
  )) as ComputeResult;

  return { value: result.value, approximate: result.approximate };
}

/**
 * The detector read seam, in memory.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 *
 * Every detector migrated onto BizQL stops reading through a `SupabaseClient`,
 * and its existing test -- which hand-rolled a chainable `from()` returning a
 * fixed array -- stops exercising anything. That happened to five cases in two
 * files on the first migration day, and there are ~13 detector files to go, so
 * the choice is one shared stub or thirteen more hand-rolled chains.
 *
 * It is also STRICTER than what it replaces, deliberately. The old mocks
 * honoured one `gte` and ignored every other clause, so a detector could filter
 * on the wrong field, or forget a filter entirely, and its test would still
 * pass on rows the production query would never have returned. This stub
 * applies the predicates the detector actually declared:
 *
 *   · `where`, including and/or/not nesting and the valueless null ops
 *   · `{ $semantic: 'unpaid' }`, resolved through the real catalog, so a test
 *     cannot disagree with `semanticTerms` about what a status means
 *   · `order_by` and `limit`, so a "top N" detector is tested on the N it
 *     would really have seen
 *   · `select`, projected -- a field the detector reads but forgot to ask for
 *     comes back `undefined` here exactly as it would in production
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AN UNSEEDED ENTITY THROWS
 *
 * Not `[]`. A detector reads two or three entities and a test that seeds one of
 * them would otherwise pass against silence from the others -- the "it only
 * passes because the call failed" shape this repo has been bitten by. Say it
 * out loud instead:
 *
 *     __setRows('invoices', []);   // there are none, and that is the case
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW A TEST USES IT
 *
 *     jest.mock('@/lib/business-os/insight/detectors/detectorQuery');
 *     import { __setRows, __reset, __queries } from '@/lib/business-os/insight/detectors/detectorQuery';
 *
 *     beforeEach(__reset);
 *     __setRows('proposals', [...]);
 *
 * `__queries()` returns what the detector asked for, for the rare assertion
 * that belongs on the request rather than on the answer.
 *
 * @module lib/business-os/insight/detectors/__mocks__/detectorQuery
 */

import { CATALOG, resolveSemanticTerm } from '@/lib/business-os/catalog';
import type { FindQuery, Predicate, QueryRow } from '@/lib/business-os/bizql/types';
import type { DetectorFindOptions } from '../detectorQuery';

export const DETECTOR_ROW_CEILING = 500;

type Row = Record<string, unknown>;

const seeded = new Map<string, Row[]>();
const semanticOverrides = new Map<string, string[]>();
const asked: DetectorFindOptions[] = [];

/**
 * Rows this entity holds for the owner under test. `[]` means "none".
 *
 * Generic over the fixture's own row type rather than demanding
 * `Record<string, unknown>`: a test's `interface Row { id: string; … }` has no
 * index signature, so it is not assignable to that, and every caller would
 * need a cast. The stub treats a row as a bag of fields either way.
 */
export function __setRows<T extends object>(entity: string, rows: readonly T[]): void {
  seeded.set(entity, rows as unknown as Row[]);
}

/**
 * A semantic term the catalog resolves per owner rather than statically.
 *
 * `semanticColumn` fields (`crm_stages.stage_type`, for one) resolve against
 * the owner's own configuration, which this stub has no access to. Declare the
 * expansion the test means instead of letting the stub guess one.
 */
export function __setSemantic(
  entity: string,
  field: string,
  term: string,
  values: string[]
): void {
  semanticOverrides.set(`${entity}.${field}.${term.toLowerCase()}`, values);
}

/** Every read the detector made, in order. */
export function __queries(): readonly DetectorFindOptions[] {
  return asked;
}

/** Call from `beforeEach`. Leaking rows between cases is its own bug. */
export function __reset(): void {
  seeded.clear();
  semanticOverrides.clear();
  asked.length = 0;
}

function expandSemantic(entity: string, field: string, term: string): string[] {
  const override = semanticOverrides.get(`${entity}.${field}.${term.toLowerCase()}`);
  if (override) return override;

  /*
   * A PER-OWNER FIELD MUST BE DECLARED, never taken from the static map.
   *
   * `contacts.stage` carries both: an `enumSource.semanticColumn` of
   * `stage_type`, which is what the compiler really resolves through, AND a
   * `semanticTerms` map whose entries name the stage_type values. For a field
   * like that the two give DIFFERENT answers -- production returns this
   * business's own stage keys (`customer`, `family_enrolled`, …), the static
   * map returns the term's own name. A stub that quietly used the map would
   * pass a fixture keyed `stage: 'client'` while production looked for
   * something else entirely, which is a test agreeing with nothing.
   */
  const resolvesPerOwner = Boolean(
    CATALOG.entities[entity]?.fields[field]?.enumSource?.semanticColumn
  );

  if (resolvesPerOwner) {
    throw new Error(
      `detectorQuery stub: ${entity}.${field} resolves { $semantic: '${term}' } against the OWNER's own ` +
        `configuration (enumSource.semanticColumn), which this stub cannot read. Say what it means for the ` +
        `business under test: __setSemantic('${entity}', '${field}', '${term}', ['...']).`
    );
  }

  const resolved = resolveSemanticTerm(entity, field, term);
  if (resolved) return resolved;

  throw new Error(
    `detectorQuery stub: { $semantic: '${term}' } on ${entity}.${field} is not declared in the catalog.`
  );
}

/** `{ $semantic: 'x' }` → its storage values; anything else unchanged. */
function literals(entity: string, field: string, value: unknown): unknown[] {
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((v) => {
    if (v && typeof v === 'object' && '$semantic' in (v as Record<string, unknown>)) {
      return expandSemantic(entity, field, String((v as { $semantic: unknown }).$semantic));
    }
    return [v];
  });
}

function compare(op: string, left: unknown, right: unknown): boolean {
  if (left === null || left === undefined) {
    /*
     * An absent value satisfies no comparison. Notably NOT `false` by accident:
     * `null >= '2026-01-01'` is false in JS but `null >= 0` is TRUE, and a
     * detector whose window bound is numeric would then count undated rows.
     */
    return false;
  }

  switch (op) {
    case 'gt':
      return (left as never) > (right as never);
    case 'gte':
      return (left as never) >= (right as never);
    case 'lt':
      return (left as never) < (right as never);
    case 'lte':
      return (left as never) <= (right as never);
    default:
      return false;
  }
}

function matches(entity: string, row: Row, predicate: Predicate): boolean {
  if ('and' in predicate) return predicate.and.every((p) => matches(entity, row, p));
  if ('or' in predicate) return predicate.or.some((p) => matches(entity, row, p));
  if ('not' in predicate) return !matches(entity, row, predicate.not);

  if ('relation' in predicate) {
    throw new Error(
      `detectorQuery stub: a relation predicate on '${predicate.relation}' needs the compiler's anti-join. ` +
        `Test that read against the database, or restate it as a field predicate.`
    );
  }

  const { field, op, value } = predicate;
  const actual = row[field];

  switch (op) {
    case 'is_null':
      return actual === null || actual === undefined;
    case 'is_not_null':
      return actual !== null && actual !== undefined;
    case 'eq':
      return literals(entity, field, value).some((v) => v === actual);
    case 'neq':
      return !literals(entity, field, value).some((v) => v === actual);
    case 'in':
      return literals(entity, field, value).some((v) => v === actual);
    case 'not_in':
      return !literals(entity, field, value).some((v) => v === actual);
    case 'contains':
      return (
        typeof actual === 'string' &&
        String(literals(entity, field, value)[0] ?? '').length > 0 &&
        actual.toLowerCase().includes(String(literals(entity, field, value)[0]).toLowerCase())
      );
    case 'starts_with':
      return (
        typeof actual === 'string' &&
        actual.toLowerCase().startsWith(String(literals(entity, field, value)[0] ?? '').toLowerCase())
      );
    case 'overlaps':
      return (
        Array.isArray(actual) &&
        literals(entity, field, value).some((v) => (actual as unknown[]).includes(v))
      );
    default:
      return compare(op, actual, literals(entity, field, value)[0]);
  }
}

function sort(rows: Row[], orderBy: FindQuery['order_by']): Row[] {
  if (!orderBy || orderBy.length === 0) return rows;

  return [...rows].sort((a, b) => {
    for (const term of orderBy) {
      const left = a[term.field];
      const right = b[term.field];
      if (left === right) continue;

      /*
       * NULLS FIRST on DESC, which is Postgres's own default and the behaviour
       * that produced a detector reporting 20,791 days. A stub that sorted
       * nulls last would have hidden that bug rather than reproduced it.
       */
      const descending = term.dir === 'desc';
      if (left === null || left === undefined) return descending ? -1 : 1;
      if (right === null || right === undefined) return descending ? 1 : -1;

      const order = (left as never) < (right as never) ? -1 : 1;
      return descending ? -order : order;
    }
    return 0;
  });
}

function project(
  rows: Row[],
  select: string[] | undefined,
  include: DetectorFindOptions['include']
): Row[] {
  if (!select || select.length === 0) return rows;
  /*
   * An included relation arrives NESTED under its own key, so a fixture carries
   * it the same way -- `{ payment_amount: '80', service: { price: '120' } }` --
   * and projection keeps it rather than dropping it for not being in `select`.
   */
  const relations = (include ?? []).map((i) => i.relation);
  return rows.map((row) => {
    const out: Row = {};
    for (const field of select) out[field] = row[field];
    for (const relation of relations) out[relation] = row[relation] ?? null;
    return out;
  });
}

export async function detectorFind(
  _userId: string,
  options: DetectorFindOptions
): Promise<QueryRow[]> {
  asked.push(options);

  if (!seeded.has(options.entity)) {
    throw new Error(
      `detectorQuery stub: nothing seeded for '${options.entity}'. ` +
        `Add __setRows('${options.entity}', [...]) -- or __setRows('${options.entity}', []) if the case is that it holds none.`
    );
  }

  const rows = seeded.get(options.entity)!;
  const kept = rows.filter((row) => (options.where ?? []).every((p) => matches(options.entity, row, p)));
  const ordered = sort(kept, options.orderBy);
  const limited = ordered.slice(0, options.limit ?? DETECTOR_ROW_CEILING);

  return project(limited, options.select, options.include) as unknown as QueryRow[];
}

export async function detectorRows<T>(
  userId: string,
  options: DetectorFindOptions
): Promise<T[]> {
  return (await detectorFind(userId, options)) as unknown as T[];
}

/** The stub's `compute` count: the same filtering, then the length. */
export async function detectorCount(
  _userId: string,
  options: { entity: string; where?: Predicate[]; field?: string; distinct?: boolean }
): Promise<{ value: number | null; approximate: boolean }> {
  asked.push({ entity: options.entity, where: options.where });

  if (!seeded.has(options.entity)) {
    throw new Error(
      `detectorQuery stub: nothing seeded for '${options.entity}'. ` +
        `Add __setRows('${options.entity}', [...]) -- or __setRows('${options.entity}', []) if the case is that it holds none.`
    );
  }

  const kept = seeded
    .get(options.entity)!
    .filter((row) => (options.where ?? []).every((p) => matches(options.entity, row, p)));

  if (!options.field) return { value: kept.length, approximate: false };

  const values = kept.map((row) => row[options.field!]).filter((v) => v !== null && v !== undefined);
  return {
    value: options.distinct ? new Set(values).size : values.length,
    approximate: false,
  };
}

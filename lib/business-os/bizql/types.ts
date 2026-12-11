/**
 * BizQL — the typed query IR for AgentsPilot's Business OS.
 *
 * A closed, serialisable, NON-Turing-complete description of a question about a
 * user's business. There is deliberately no raw-SQL escape hatch: every query
 * must be expressible in this structure, and everything in this structure is
 * validated against the Business Catalog before it touches the database. That
 * constraint is the entire safety argument, so resist adding `raw`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SHARED BY THREE CONSUMERS
 *
 *   Chat AI worker  — an LLM emits BizQL; nothing else. It never sees SQL, never
 *                     names a table it wasn't given, and needs no phrasing examples.
 *   Insight detectors — hand-authored BizQL replaces ~29 bespoke Supabase queries,
 *                     each of which currently re-implements `.eq('user_id', …)`.
 *   Automation kernel — a standing automation is a STORED BizQL query plus an
 *                     action. Because BizQL is plain JSON, it persists in a
 *                     jsonb column and survives restarts and redeploys.
 *
 * Because it is shared, an improvement to the compiler (a new operator, a better
 * date resolver) reaches all three at once.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/bizql
 */

// =============================================================================
// VALUES
// =============================================================================

/**
 * A relative date the caller can express without knowing today's date.
 *
 * Resolved server-side against the user's timezone, which is what removes the
 * need for separate `today` / `tomorrow` / `this week` handling per phrasing.
 */
/**
 * Every anchor a relative date may name.
 *
 * A runtime list, not just a union, because the union alone is erased at
 * compile time — and the values that reach here come from a language model, not
 * from TypeScript. Without something to check against, an invented anchor like
 * `last_7_days` passed every guard and resolved to "today", which is how a
 * weekly report can arrive saying "0 new leads" and read as a quiet week.
 *
 * A window is expressed as an anchor PLUS an offset — `{ $date: 'today',
 * offset: { days: -7 } }` — rather than as its own token, so the vocabulary
 * stays small and every combination is expressible.
 */
export const DATE_ANCHORS = [
  'now',
  'today',
  'tomorrow',
  'yesterday',
  'start_of_day',
  'end_of_day',
  'start_of_week',
  'end_of_week',
  'start_of_month',
  'end_of_month',
  /*
   * The two units that were missing, and the cost of their absence.
   *
   * An owner asks about every unit there is — a day, a week, a month, a
   * quarter, a year, a named date, a range. Day, week and month were
   * expressible and quarter and year simply were not, so a question about one
   * of them had no legal form and the model did the arithmetic itself: it wrote
   * an absolute YYYY-MM-DD, the date check correctly objected that no number in
   * the request could have produced it, and the owner was asked which day they
   * meant. A 300-probe sweep on 2026-12-10 counted 15 false asks from that one
   * cause — the most frequent defect in the product — against questions as
   * plain as "how many invoices did I have last month?".
   *
   * `end_of_*` is the EXCLUSIVE upper bound, matching end_of_week and
   * end_of_month: a period is `gte` its start and `lt` the start of the next
   * one, which is the only form that cannot double-count a boundary row.
   *
   * "Last quarter" composes as start_of_quarter with {offset:{months:-3}} and
   * "two years ago" as start_of_year with {offset:{years:-2}}, so no backwards
   * form of either is needed.
   */
  'start_of_quarter',
  'end_of_quarter',
  'start_of_year',
  'end_of_year',
  /*
   * A weekday the user named. Resolves to the next one — today if today is it.
   *
   * "כמה פגישות יש לי ביום רביעי?" had no way to be expressed, so the model did
   * the arithmetic itself: told the date was Monday 7 September it filtered on
   * the 14th, which is a Monday. Another run emitted no filter at all and
   * counted every booking the business had ever taken, then reported the total
   * as Wednesday's.
   *
   * Anchors exist so the model never computes a date. A weekday is exactly that
   * kind of date — spoken relative to now, resolved by the server against a real
   * calendar — and "last Wednesday" composes from it with an offset.
   */
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export type DateAnchor = (typeof DATE_ANCHORS)[number];

export function isDateAnchor(value: unknown): value is DateAnchor {
  return typeof value === 'string' && (DATE_ANCHORS as readonly string[]).includes(value);
}

/**
 * A specific calendar day, `YYYY-MM-DD`.
 *
 * The anchors above express every date that is relative to now, which is most
 * of what a question asks for. They cannot express a date the user simply
 * NAMES — "set the due date to 30 October" — and a due date is very often a
 * named day rather than an offset from today.
 *
 * Asked exactly that, the planner emitted `{"$date":"2023-10-30"}`: it broke the
 * rule telling it never to hardcode a calendar date, because the alternative was
 * being unable to answer at all. The write failed validation and the user got a
 * grammar error. The year it chose was also three years in the past — it was
 * never told what today is, which is fixed alongside this.
 *
 * So the shape it reached for is the shape that is now supported. Anchors stay
 * the way to say anything relative; this is only for a day the user named.
 */
export type IsoCalendarDate = `${number}-${number}-${number}`;

/**
 * Strict, because a near-miss must fail loudly rather than resolve to something
 * plausible. `2026-13-45` parses in JavaScript by rolling over into the next
 * year; a due date silently landing in a different month is the kind of wrong
 * nobody notices until it matters.
 */
export function isIsoCalendarDate(value: unknown): value is IsoCalendarDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1) return false;

  // Round-trip through UTC: the only reliable way to reject 31 February.
  const asDate = new Date(Date.UTC(year, month - 1, day));
  return (
    asDate.getUTCFullYear() === year &&
    asDate.getUTCMonth() === month - 1 &&
    asDate.getUTCDate() === day
  );
}

/**
 * A time of day on the business's own clock, `HH:MM` (seconds optional).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE UNIT THAT WAS MISSING, AND WHY IT IS A WALL CLOCK RATHER THAN AN OFFSET
 *
 * An anchor is a DAY and `IsoCalendarDate` is a DAY, so until this existed
 * nothing in the grammar carried an hour. "move my 10am booking tomorrow to
 * 2pm", "ביום חמישי ב-10", "a las 14:00" therefore had no legal form, and the
 * model did what it does when the right answer is unexpressible: it wrote a
 * full ISO datetime, `{"$date":"2026-12-11T14:00:00"}`, which the date check
 * correctly refuses. Measured 2026-12-10, 3 runs of 3: every reschedule and
 * every "book Thursday at ten" died in "I didn't quite follow that".
 *
 * `offset: { hours: 14 }` was the other candidate and is the bug this module
 * has already fixed twice. An offset is arithmetic on an INSTANT; `addDays` and
 * `startOfDayUtc` both carry notes about a civil day being 23 or 25 hours long
 * across a daylight-saving transition, so "local midnight + 14h" is 13:00 or
 * 15:00 on exactly the days nobody tests. A wall clock asks the zone what 14:00
 * IS on that day, which is what a person means by "2pm".
 *
 * It is also the only form a human can check at a glance — a plan that reads
 * back as what was asked — and writing `14:00` from "2pm" is transcription,
 * where `{hours: 14}` would be the model doing arithmetic on an anchor's base.
 * Anchors exist so it never has to.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const TIME_OF_DAY_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function isTimeOfDay(value: unknown): value is string {
  return typeof value === 'string' && TIME_OF_DAY_RE.test(value);
}

/** The hours, minutes and seconds of a well-formed time of day. */
export function timeOfDayParts(value: string): { h: number; mi: number; s: number } | undefined {
  const match = TIME_OF_DAY_RE.exec(value);
  if (!match) return undefined;

  return { h: Number(match[1]), mi: Number(match[2]), s: Number(match[3] ?? '0') };
}

export interface DateExpr {
  $date: DateAnchor | IsoCalendarDate;
  /**
   * Every unit the anchors themselves name, so any window is expressible.
   *
   * `years` is here rather than left to `{months: 12}` because a question says
   * "last year", and a plan that reads back as what was asked is one a human
   * can check. It is applied as 12 months in the SAME pass as `months` — see
   * `finishDate` — so the day-of-month clamp happens once.
   */
  offset?: { days?: number; weeks?: number; months?: number; years?: number };
  /**
   * The hour the user named, on the business's own clock. See `isTimeOfDay`.
   *
   * Applied AFTER the offset, so `{$date:'thursday', offset:{weeks:-1},
   * time:'10:00'}` is last Thursday at ten. Absent means the day's first
   * moment, which is every query this grammar could already express.
   */
  time?: string;
}

/**
 * An intent-level term resolved via the catalog, e.g. `{ $semantic: 'open' }` on
 * `invoices.status` becomes `['sent','overdue']`.
 *
 * The planner emits vocabulary, never storage values. This is what makes Hebrew,
 * Spanish and unseen English phrasings work with no per-language mapping table.
 */
export interface SemanticValue {
  $semantic: string;
}

/** A reference to an earlier step's output, e.g. `{ $: 's1.rows[].email' }`. */
export interface StepRef {
  $: string;
}

export type ScalarValue = string | number | boolean | null;

/**
 * Array members may themselves be semantic or date expressions — a planner
 * legitimately writes `status in [{$semantic:'unpaid'},{$semantic:'overdue'}]`.
 * The compiler expands and flattens them.
 */
export type ArrayMember = ScalarValue | DateExpr | SemanticValue;

export type QueryValue = ScalarValue | ArrayMember[] | DateExpr | SemanticValue | StepRef;

/**
 * Whether this is a date expression AT ALL — the shape, not the anchor.
 *
 * Deliberately still shape-only: a `{ $date: 'nonsense' }` must be recognised
 * as an attempted date so the resolver can reject it BY NAME. Narrowing here
 * instead would make it fall through as an ordinary literal and be compared
 * against the column as the string "nonsense", which fails just as silently.
 */
export function isDateExpr(v: unknown): v is DateExpr {
  return typeof v === 'object' && v !== null && '$date' in v;
}

export function isSemanticValue(v: unknown): v is SemanticValue {
  return typeof v === 'object' && v !== null && '$semantic' in v;
}

export function isStepRef(v: unknown): v is StepRef {
  return typeof v === 'object' && v !== null && '$' in v;
}

// =============================================================================
// PREDICATES
// =============================================================================

export type ComparisonOp =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_in'
  | 'contains'
  | 'starts_with'
  | 'is_null'
  | 'is_not_null'
  | 'overlaps';

/** Operators that take no `value`. Validated, so a malformed plan fails loudly. */
export const VALUELESS_OPS: ReadonlySet<string> = new Set(['is_null', 'is_not_null']);

export interface FieldPredicate {
  /** A catalog field key, or a declared derived-field key. */
  field: string;
  op: ComparisonOp;
  value?: QueryValue;
}

/**
 * A predicate over a relation — "has no bookings with a completed intake".
 *
 * `none` is why the compiler exists at all: PostgREST cannot express NOT EXISTS,
 * so the compiler lowers this to a two-pass anti-join. Callers never see that.
 */
export interface RelationPredicate {
  relation: string;
  quantifier: 'any' | 'none';
  where?: Predicate[];
}

export interface AndPredicate {
  and: Predicate[];
}
export interface OrPredicate {
  or: Predicate[];
}
export interface NotPredicate {
  not: Predicate;
}

export type Predicate =
  | FieldPredicate
  | RelationPredicate
  | AndPredicate
  | OrPredicate
  | NotPredicate;

export function isFieldPredicate(p: Predicate): p is FieldPredicate {
  return 'field' in p;
}
export function isRelationPredicate(p: Predicate): p is RelationPredicate {
  return 'relation' in p;
}
export function isAndPredicate(p: Predicate): p is AndPredicate {
  return 'and' in p;
}
export function isOrPredicate(p: Predicate): p is OrPredicate {
  return 'or' in p;
}
export function isNotPredicate(p: Predicate): p is NotPredicate {
  return 'not' in p;
}

// =============================================================================
// QUERIES
// =============================================================================

export interface SortSpec {
  field: string;
  dir: 'asc' | 'desc';
}

/** Pull fields from a related entity alongside the main rows. */
export interface IncludeSpec {
  relation: string;
  select?: string[];
}

/** A read. The only step type Phase 1 implements. */
export interface FindQuery {
  /** Step id within a plan ('s1'). Referenced by answer placeholders. */
  id?: string;
  op: 'find';
  entity: string;
  where?: Predicate[];
  /**
   * "The same rows as the previous answer."
   *
   * Resolved by the planner against the stored plan BEFORE validation, and
   * never seen by the compiler: by then the step carries a real entity and real
   * filters. See resolveSameRows.
   */
  same_rows?: boolean;
  select?: string[];
  include?: IncludeSpec[];
  order_by?: SortSpec[];
  limit?: number;
  offset?: number;
}

export type AggregateFn = 'count' | 'sum' | 'avg' | 'min' | 'max';

/** An aggregate. Computed in JS over a capped row set — see the compiler. */
export interface ComputeQuery {
  /** Step id within a plan ('s1'). Referenced by answer placeholders. */
  id?: string;
  op: 'compute';
  entity: string;
  where?: Predicate[];
  /** "The same rows as the previous answer" — see FindQuery.same_rows. */
  same_rows?: boolean;
  agg: {
    fn: AggregateFn;
    field?: string;
    /**
     * Count how many DIFFERENT values a field has, not how many rows.
     *
     * "כמה לקוחות יש חשבוניות פתוחות" counts clients, and the rows being counted
     * are invoices — one client with two invoices is one client. Without this
     * the only available answer was the row count, which silently answered a
     * different question with a bigger number.
     *
     * Only meaningful for `count`; ignored otherwise.
     */
    distinct?: boolean;
  };
  group_by?: string;
  /**
   * Aggregate the rows on the OTHER side of a relation, one group per row here.
   *
   * "Which service sells least" cannot be answered by grouping payments: a
   * service that has never sold produces no payment rows, so it is ABSENT from
   * the result rather than present at zero — and the lowest group returned is
   * the lowest NON-ZERO seller, which is the opposite of the answer. Aggregation
   * can only rank what exists in the rows it scans.
   *
   * Naming the relation instead starts from this entity: every service gets a
   * group, the ones with no payments get 0, and the ranking is complete. It also
   * removes the orphan bucket — a payment with no service has no parent to land
   * under, rather than appearing as a service called "—".
   *
   * `where` applies to the RELATED rows (only succeeded payments), not to the
   * parents.
   */
  over?: string;
  /**
   * Keep only the groups whose aggregate passes this test.
   *
   * The difference between "revenue per client" and "which clients are worth
   * chasing" — the second is the one a report is actually built on, and without
   * it the caller receives every group and filters them itself, which for a
   * long tail means shipping hundreds of rows to discard most of them.
   *
   * Applied AFTER the aggregate, to the computed value, and only meaningful
   * alongside `group_by`: a single total either passes or vanishes, which is not
   * a question anyone asks.
   */
  having?: {
    op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';
    value: number;
  };
}

/**
 * A write.
 *
 * `target` is deliberately restricted to an explicit id or a `find` spec — there
 * is no free-form "UPDATE ... WHERE" the planner can author. A selector-based
 * mutate is the most dangerous surface in the system, so it is opt-in per action
 * via the catalog's `allowBulk`, and every path through it is previewed and
 * confirmed before anything is written.
 */
export interface MutateQuery {
  /** Step id within a plan ('s1'). */
  id?: string;
  op: 'mutate';
  entity: string;
  /** Catalog action key: 'create' | 'update' | 'delete' | 'mark_paid' | … */
  action: string;
  /**
   * Which row. Omitted for `create`.
   *
   * Either a literal id, or a `find` describing the row in the user's own terms
   * ("invoice INV-00002"). A described target is resolved to exactly ONE id
   * server-side BEFORE anything is previewed or confirmed — see resolveTarget.ts.
   * The write itself only ever receives a literal id, so a set of rows remains
   * inexpressible however the target was written.
   */
  target?: { id: string } | { find: { where: Predicate[] } };
  /** Field values, keyed by catalog field name (not column name). */
  data?: Record<string, ScalarValue>;
  /**
   * Values that ride ALONGSIDE the write rather than into a column.
   *
   * Never set by a plan — the planner's schema has no way to express it for a
   * mutate — and never mapped to columns. It exists for a value the server
   * establishes after a write is parked and before it is approved: today, the
   * document a user attaches to a quote on the confirmation card.
   *
   * That id cannot travel in `data`, because a writable foreign key must
   * declare what it references so ownership can be verified, and
   * `contact_documents` is not a catalog entity. So it travels here, where no
   * plan can put it, and the handler proves ownership itself before using it.
   */
  params?: Record<string, unknown>;
}

/**
 * Apply one action to every row a previous step returned.
 *
 * This is the step that completes "find everyone without an intake form AND
 * SEND IT TO THEM" — the half that no previous version of this chat could
 * express at all.
 *
 * Deliberately constrained:
 *   - depth 1 only, and `body` is a single action, not a nested plan. Arbitrary
 *     nesting is where previewability and determinism break down.
 *   - the action must be declared `allowBulk` in the catalog, which defaults to
 *     false, so fan-out is opt-in per action rather than a general capability.
 *   - `max` is clamped to the catalog's `maxFanout`. Uncapped fan-out is never
 *     acceptable.
 */
export interface ForEachQuery {
  id?: string;
  op: 'for_each';
  /** Step id whose rows to iterate. */
  over: string;
  /** The action to apply to each row. */
  action: string;
  /** Entity the action belongs to. */
  entity: string;
  /**
   * Parameters. `{"$item":"email"}` reads a field from the current row — the
   * only form of interpolation allowed, so a body cannot reach outside its item.
   */
  params?: Record<string, unknown>;
  max?: number;
}

/**
 * "Now say something about those numbers."
 *
 * Carries no entity, no filter and no aggregate, because it fetches nothing —
 * it marks the turn as one whose answer is a RELATIONSHIP between the figures
 * the other steps produced, not a report of them.
 *
 * It exists because some wording cannot be chosen before the values are known.
 * Asked "how much did my revenue drop", the planner writes its sentence before
 * anything is fetched, so "dropped" is a guess about which way the numbers
 * went — and it guessed differently on consecutive runs, producing "ירדו ב-8.33$"
 * and then "ירדו ב--8.33$". Dropped by minus eight is not a sentence anyone
 * means. After execution that is a fact rather than a guess.
 *
 * A flag on the plan would have done the same job; a step does it better,
 * because the planner is already deciding step by step and because "at most
 * one, and last" is then something the validator can check.
 */
export interface AnalyseQuery {
  id?: string;
  op: 'analyse';
}

export type Query = FindQuery | ComputeQuery | MutateQuery | ForEachQuery | AnalyseQuery;

/** `{"$item":"email"}` — a field of the row currently being processed. */
export interface ItemRef {
  $item: string;
}

export function isItemRef(v: unknown): v is ItemRef {
  return typeof v === 'object' && v !== null && '$item' in v;
}

/** Queries that only read. Used to decide whether a plan needs confirmation. */
export function isReadOnly(query: Query): boolean {
  return query.op === 'find' || query.op === 'compute';
}

// =============================================================================
// RESULTS
// =============================================================================

export interface QueryRow {
  [key: string]: unknown;
}

/**
 * A filter that matched nothing because the THING NAMED does not exist.
 *
 * The distinction this preserves is the difference between two sentences that
 * look identical and mean opposite things:
 *
 *   "Gregory Fenwick owes you 0"      — there is no Gregory Fenwick.
 *   "Gregory Fenwick owes you 0"      — he is a client, and he is square with you.
 *
 * The first is a confident falsehood. An empty result is not the same fact as a
 * zero, and a system that renders them the same way will eventually state a
 * wrong financial figure to someone who believes it — which is exactly what
 * happened, in Hebrew, for ₪2,050.
 */
export interface UnmatchedFilter {
  /** The entity searched: 'contacts', 'services'. */
  entity: string;
  /** What the user called it, verbatim. */
  value: string;
  /**
   * How the row was looked for. Absent means by name — the original case.
   *
   * `'id'` is a lookup the USER never phrased: the planner carried an id over
   * from the previous turn. It reports the same fact — nothing matched — but it
   * must not be worded like a name, because the value is a uuid and quoting it
   * back ("No contact found matching 5a64ed7a-…") reads as a fault in the
   * product rather than an answer.
   */
  by?: 'id';
}

export interface FindResult {
  op: 'find';
  entity: string;
  rows: QueryRow[];
  /**
   * How many rows matched the filter, not how many are on this page.
   *
   * Absent for an entity that dedupes, where the stored-row count is not the
   * count the reader was shown. `{sN.count}` reads this first and falls back to
   * the page length only when it is genuinely unavailable.
   */
  total?: number;
  /**
   * The fields this step asked for by name, when it named any.
   *
   * Reported so the renderer can show a field that is deliberately absent from
   * `displayFields` — an intake form, say — on the turn that asked for it, and
   * only then.
   */
  select?: string[];
  /** Repeated rows collapsed by the entity's dedupe key. Reported, not hidden. */
  collapsed?: number;
  /** True when `limit` truncated the result — never hidden from the caller. */
  truncated: boolean;
  limit: number;
  /**
   * Filters that matched nothing because what they named does not exist.
   * Present only when non-empty, so callers can test truthiness.
   */
  unmatched?: UnmatchedFilter[];
  /**
   * Stored values that no configured option accounts for.
   *
   * A contact sitting in stage `customer` when this business's pipeline is
   * `inquiry / initial_consultation / family_enrolled / completed` belongs to
   * none of them — so `{ $semantic: 'lead' }` correctly returns nothing, and
   * that row is invisible to every semantic filter forever.
   *
   * Reported rather than silently tolerated, because a truthful empty answer
   * and a truthful empty answer over a misconfigured pipeline look identical to
   * the reader, and only one of them is worth acting on.
   */
  unclassified?: Array<{ field: string; values: string[] }>;
}

export interface ComputeResult {
  op: 'compute';
  entity: string;
  /**
   * What was aggregated.
   *
   * Carried on the RESULT, not just the query, because the renderer has to know
   * it: formatting was previously decided by asking "does this entity have any
   * money field at all?", so counting services rendered as "$4.00 services".
   * A count is dimensionless whatever the entity holds, and a sum takes its unit
   * from the field summed — neither is knowable from the entity alone.
   */
  agg: { fn: string; field?: string; distinct?: boolean };
  value: number | null;
  /**
   * What `value` is denominated in, when it is money.
   *
   * Present whenever the aggregated field is a money field and the rows carry a
   * currency. Absent for counts and for anything that is not money — a count is
   * dimensionless, and stamping a symbol on one is how "4 services" became
   * "$4.00 services".
   */
  currency?: string;
  /**
   * Present ONLY when the rows span more than one currency.
   *
   * There is no FX rate anywhere in the platform, so those totals cannot be
   * added: 300 USD + 300 ILS is not 600 of anything. When this is set, `value`
   * is the largest single currency's total — NOT the whole — and a caller that
   * presents `value` alone is under-reporting. Say the breakdown.
   *
   * Absent for the single-currency business, which is nearly all of them, so
   * the common path is unchanged and callers can treat its presence as the
   * signal that one number will not do.
   */
  currencyBreakdown?: Array<{ currency: string; value: number }>;
  /**
   * `key` is what the group is CALLED; `id` is what it is.
   *
   * A relation grouping resolves ids to labels so the reader sees "התמחות…"
   * rather than a uuid — and the id was then thrown away. That made a grouped
   * answer unfollowable: "your most profitable service is X" identified a
   * service that the next turn had no way to point at, so "how much from this
   * service" resolved against whatever rows happened to be remembered from an
   * earlier question. Keeping the id costs nothing; it is already in hand when
   * the label is looked up.
   */
  groups?: Array<{ key: string; value: number; id?: string }>;
  /**
   * Filters that matched nothing because what they named does not exist.
   *
   * This matters far more on an aggregate than on a list: an empty list looks
   * empty, whereas `sum` over no rows renders as a perfectly ordinary 0.
   */
  unmatched?: UnmatchedFilter[];
  /**
   * True when the aggregate ran over a capped scan and may therefore be
   * incomplete. Callers MUST surface this rather than presenting a wrong total.
   */
  approximate: boolean;
  /** Repeated rows collapsed by the entity's dedupe key before counting. */
  collapsed?: number;
  /**
   * Stored values that no configured option accounts for.
   *
   * A contact sitting in stage `customer` when this business's pipeline is
   * `inquiry / initial_consultation / family_enrolled / completed` belongs to
   * none of them — so `{ $semantic: 'lead' }` correctly returns nothing, and
   * that row is invisible to every semantic filter forever.
   *
   * Reported rather than silently tolerated, because a truthful empty answer
   * and a truthful empty answer over a misconfigured pipeline look identical to
   * the reader, and only one of them is worth acting on.
   */
  unclassified?: Array<{ field: string; values: string[] }>;
}

export interface MutateResult {
  op: 'mutate';
  entity: string;
  action: string;
  /** False when this was a dry run: nothing was written. */
  applied: boolean;
  /** The affected row, after the write (or as it would be, when previewing). */
  row?: QueryRow;
  /** Human-readable summary of the effect, for the confirmation card. */
  preview?: string;
}

export interface ForEachResult {
  op: 'for_each';
  entity: string;
  action: string;
  applied: boolean;
  attempted: number;
  succeeded: number;
  failed: number;
  skipped: number;
  /** Per-item outcomes. Partial failure must be reportable, never averaged away. */
  items: Array<{ id: string; target?: string; ok: boolean; error?: string }>;
  /** Set when the caller asked for more than the catalog permits. */
  cappedAt?: number;
  /**
   * Recipients dropped because they never agreed to marketing email.
   *
   * Counted inside `skipped`, and reported separately because it is the one
   * exclusion the owner can do something about — and the one that otherwise
   * reads as the feature being broken.
   */
  withheldForConsent?: number;
}

export type QueryResult = FindResult | ComputeResult | MutateResult | ForEachResult;

// =============================================================================
// ERRORS
// =============================================================================

/** A plan that does not typecheck against the catalog. Never reaches the DB. */
export class BizQLValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid BizQL query:\n  - ${problems.join('\n  - ')}`);
    this.name = 'BizQLValidationError';
  }
}

/**
 * A write that cannot proceed because the user has not said enough yet.
 *
 * Distinct from a generic validation failure because the correct response is a
 * QUESTION, not an error: "add a new service" is a perfectly reasonable thing to
 * say, it just does not yet contain a name or a duration.
 *
 * Catching this server-side rather than instructing the planner to ask is
 * deliberate. Told to ask, the model asked in English and fabricated blanks in
 * Hebrew — `{service_name:"", duration_minutes:0}` — and a rule it follows most
 * of the time is not a guarantee. The catalog already knows which fields an
 * action requires, so the server can decide this every time, in every language.
 */
export class MissingFieldsError extends BizQLValidationError {
  constructor(
    public readonly entity: string,
    public readonly action: string,
    /** Catalog field keys still needed, in the order the catalog declares them. */
    public readonly fields: string[]
  ) {
    super([
      `'${entity}.${action}' needs a real value for: ${fields.join(', ')}. ` +
        `Ask the user rather than filling in a blank.`,
    ]);
    this.name = 'MissingFieldsError';
  }
}

/** A query whose intermediate result set is too large to answer honestly. */
export class ResultSetTooLargeError extends Error {
  constructor(
    public readonly entity: string,
    public readonly count: number,
    public readonly cap: number
  ) {
    super(
      `Query over '${entity}' matched ${count} intermediate rows, above the ${cap} cap. ` +
        `Narrow the filter, or run this as a scheduled automation instead.`
    );
    this.name = 'ResultSetTooLargeError';
  }
}

/** Execution context. `userId` is mandatory and is never taken from the IR. */
export interface QueryContext {
  userId: string;
  /** IANA timezone used to resolve DateExpr. Defaults to UTC. */
  timezone?: string;
  /**
   * The reader's language, for the few places a HANDLER has to write words.
   *
   * Almost nothing here does: the planner writes the sentence, and the
   * preview is rendered by `describe` with the language passed as an option.
   * The exception is a fact a handler learns only by doing the work — the
   * hour a booking was given, which is chosen inside the write and so cannot
   * appear in a preview built before it. That reaches the owner through
   * `notice`, and a date is the one value whose formatting is language's
   * business.
   *
   * Optional: a caller that does not set it gets the same British English
   * every other date in this module falls back to.
   */
  language?: string;
  /** Identifies the caller for logging: which of the three consumers ran this. */
  consumer?: 'chat' | 'detector' | 'kernel' | 'test';

  /**
   * The agent row running this, when `consumer` is `kernel` (Learning Loop
   * Phase A slice 5a). Handed down from the run itself (`StepExecutor` →
   * `PluginExecuterV2` → the business-os executor), never from a plan's
   * parameters. The send verbs turn it into the gate's `sender`
   * (`agent:<catalogue id>`), so the gate can tell the job's own agent from any
   * other. Absent outside an agent run.
   */
  agentId?: string;

  /**
   * Internal, populated by the compiler's pre-pass. Maps
   * '<entity>.<field>' → classifier → this user's stored values, for fields
   * whose allowed values live in another table.
   */
  _enumCache?: Map<string, Map<string, string[]>>;
  /** Values found in rows that no configured option accounts for. */
  _enumOrphans?: Array<{ field: string; values: string[] }>;
  /**
   * Whether anything OTHER than an identifying name narrowed this query.
   *
   * A name filter that returns nothing means "no such person" only when the
   * name was the sole thing asked. Sitting here beside `_enumOrphans` because
   * both are facts the compiler learns while running and the result shape needs
   * on the way out.
   */
  _narrowedByOthers?: boolean;

  /**
   * Internal. This user's raw values for a data-driven field, used to build a
   * helpful error when the classifier column is unavailable.
   */
  _enumValues?: Map<string, string[]>;

  /**
   * Internal. '<entity>.<field>' → lowercased value OR label → stored value.
   * Lets a caller filter by the label a business actually uses ("לקוח") rather
   * than the internal key ("family_enrolled").
   */
  _enumLabels?: Map<string, Map<string, string>>;
}

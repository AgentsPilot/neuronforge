/**
 * Plan validation — catalog-aware, and deliberately verbose.
 *
 * Runs BEFORE anything touches the database. Two jobs:
 *
 *   1. Reject a plan that does not typecheck against the catalog.
 *   2. Produce problem strings precise enough to hand straight back to the model
 *      as a repair instruction. "unknown field 'invoices.total'. Known: amount,
 *      status, …" repairs reliably; "invalid plan" does not.
 *
 * The compiler validates again at execution time — it is the security boundary
 * and must never trust a caller. This layer exists to convert failures into
 * repairs before a round trip is wasted.
 *
 * @module lib/business-os/bizql/planner
 */

import { CATALOG, type FieldDef, type ResolvedEntity } from '@/lib/business-os/catalog';
import {
  VALUELESS_OPS,
  isSemanticValue,
  isIsoCalendarDate,
  isTimeOfDay,
  type Predicate,
  type Query,
} from '../types';
import type { Plan } from './Planner';
import { relationPredicateProblem } from '../predicateRules';
import { parseGroupBy } from '../groupBy';
import { containsCalendarDate } from '../dates';
import {
  askClassPrefixes,
  userLabelsFor,
  type AskDescriptor,
  type UserEnumLabels,
} from './askDescriptor';

/**
 * What a check may read about the turn that produced the plan.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE HAYSTACK, AND WHY IT ENDS WHERE IT DOES
 *
 * These checks all ask one question — "did the owner actually say this?" — so
 * what counts as having been said is the whole design. Too narrow and a correct
 * follow-up gets interrogated about a word the owner used two seconds ago; too
 * wide and a filter inherited from a question three turns back looks grounded,
 * which is the `carry-over-filter-not-inherited` failure.
 *
 * So: this message, the question we are awaiting an answer to, and the
 * IMMEDIATELY previous utterance. Nothing older. That boundary is not arbitrary:
 * "and the cancelled ones?" is grounded by the turn before it, while a `stage`
 * filter surviving from two turns back is not, and both readings have to come
 * out right.
 *
 * `lastAnswer` is the exception that proves the rule: it is used only to REFUSE
 * grounding. A figure we printed is ours, not the owner's datum, so finding it
 * in our own sentence must not make a filter on it legitimate.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export interface GroundingRequest {
  /** What the owner typed this turn. */
  message: string;
  /** The question we asked and are awaiting an answer to, if any. */
  pendingQuestion?: string;
  /** The immediately previous utterance. Nothing older. */
  previousUtterance?: string;
  /**
   * The sentence we last printed, set ONLY when the plan behind it aggregated
   * something — so the figures in it are totals we worked out rather than values
   * read off a row. Used to refuse grounding, never to grant it.
   */
  lastAnswer?: string;
  /**
   * This business's own words for its own enum values, already loaded by the
   * planner for its prompt. Keyed by source table and column — see
   * `userLabelsFor`. Absent for every caller that is not a live turn, and its
   * absence means "skip the field", never "ask about it".
   */
  userEnumLabels?: UserEnumLabels;
  /**
   * The steps behind the last answer, so a filter this turn inherited can be
   * told from one it asked for. Read only to find a predicate that is NOT this
   * turn's, never to ground anything.
   */
  lastPlanSteps?: unknown[];
}

/** The four step operations. Anything else is a slip, not a step. */
const KNOWN_OPS_SET = new Set(['find', 'compute', 'mutate', 'for_each']);

const KNOWN_OPS = new Set([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'not_in',
  'contains',
  'starts_with',
  'is_null',
  'is_not_null',
  'overlaps',
]);

/**
 * Maths symbols the planner reaches for instead of the named operators.
 *
 * OpenAI does not enforce a JSON-Schema `enum` on tool arguments unless strict
 * structured-output mode is on, so `>` and `>=` arrive regularly. The golden set
 * measured this as the single largest cause of repair passes.
 *
 * Normalising them is safe in a way that guessing never is: the mapping is a
 * closed set with exactly one correct reading each. Be liberal in what you
 * accept, strict in what you execute.
 */
const OPERATOR_ALIASES: Record<string, string> = {
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
  '=': 'eq',
  '==': 'eq',
  '===': 'eq',
  '!=': 'neq',
  '!==': 'neq',
  '<>': 'neq',
  equals: 'eq',
  not_equals: 'neq',
  greater_than: 'gt',
  less_than: 'lt',
  greater_than_or_equal: 'gte',
  less_than_or_equal: 'lte',
  like: 'contains',
  ilike: 'contains',
};

/**
 * Rewrite a plan into canonical form, in place, before validation.
 *
 * Only unambiguous normalisation belongs here — never anything that infers
 * intent. A missing operator alongside a value has exactly one coherent reading
 * (`eq`); a missing operator with no value does not, and is left to fail.
 */
export function normalizePlan(plan: Plan): void {
  const walk = (predicates: unknown[]) => {
    for (const predicate of predicates) {
      if (!predicate || typeof predicate !== 'object') continue;
      const p = predicate as Record<string, unknown>;

      for (const key of ['and', 'or', 'where'] as const) {
        if (Array.isArray(p[key])) walk(p[key] as unknown[]);
      }
      if (p.not) walk([p.not]);

      if (typeof p.op === 'string') {
        const alias = OPERATOR_ALIASES[p.op] ?? OPERATOR_ALIASES[p.op.toLowerCase()];
        if (alias) p.op = alias;
      } else if (p.op === undefined && typeof p.field === 'string') {
        // The operator sometimes arrives as a KEY rather than a value:
        //   {"field":"amount","gt":100}   instead of
        //   {"field":"amount","op":"gt","value":100}
        // Observed repeatedly from gpt-4o-mini, and it reads naturally enough
        // that it is worth accepting. Only a key that IS a known operator is
        // lifted, so nothing is inferred.
        const opKey = Object.keys(p).find(
          (k) => k !== 'field' && (KNOWN_OPS.has(k) || OPERATOR_ALIASES[k])
        );

        if (opKey) {
          p.value = p[opKey];
          p.op = OPERATOR_ALIASES[opKey] ?? opKey;
          delete p[opKey];
        } else if (p.value !== undefined) {
          // A field and a value but no operator has exactly one reading.
          p.op = 'eq';
        }
      }
    }
  };

  inlineStepReferencedLookups(plan);

  for (const step of plan.steps ?? []) {
    const s = step as unknown as Record<string, unknown>;

    // A key the schema declares as an array sometimes arrives as a lone object:
    //   "order_by": {"field":"amount","dir":"desc"}
    // instead of a one-element array. Validation then iterated a plain object and
    // threw `object is not iterable`, which escaped as a 500 — the user got a
    // server error for a plan that was one bracket away from correct.
    //
    // Wrapping has exactly one reading, so it belongs here with the operator
    // aliases rather than being inferred later.
    for (const key of ['where', 'select', 'include', 'order_by'] as const) {
      const value = s[key];
      if (value !== undefined && value !== null && !Array.isArray(value)) {
        s[key] = [value];
      }
    }

    walk((s.where as unknown[]) ?? []);
    /*
     * A WRITE'S TARGET IS A FILTER TOO, AND EVERY REWRITE ABOVE STOPPED SHORT
     * OF IT.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * Measured 2026-12-10, no model call needed: the SAME predicate is legal in
     * a read and illegal in a write.
     *
     *   {"field":"status","op":"eq","value":{"$semantic":"no_show"}}
     *     in step.where         -> unwrapped to "no_show", 0 problems
     *     in target.find.where  -> untouched, "'no_show' is not a semantic term
     *                              for 'bookings.status'. The only terms are:
     *                              upcoming."
     *
     * That is the second objection on "Tal Omer no se presentó a su cita", and
     * the maths operators are worse: {"field":"start_time",">=":"…"} in a
     * target refuses with "'undefined' is not a valid operator", quoting a
     * coercion of ours rather than anything the model wrote — the same defect
     * class as `target.id '[object Object]'`.
     *
     * Nothing here is new behaviour; it is the existing normalisation reaching
     * the one predicate list it never walked. A target describes a row in the
     * user's own terms, so holding it to a STRICTER grammar than a read is
     * backwards: it is the place the owner is least able to retry, because the
     * turn dies before the confirmation card is ever drawn.
     *
     * `data.*.$find.where` gets the same treatment for the same reason — it is
     * the other list the planner is told to describe a row in.
     * ─────────────────────────────────────────────────────────────────────────
     */
    for (const described of describedRowFilters(s)) {
      // A lone predicate object where an array belongs, same as above: one
      // reading, and iterating it unwrapped threw `object is not iterable`.
      if (described.where !== undefined && described.where !== null && !Array.isArray(described.where)) {
        described.where = [described.where];
      }
      walk((described.where as unknown[]) ?? []);
    }

    unwrapEnumValuesDressedAsTerms(s);
    collapseRepeatedEquals(s);
    groupByForeignKeyBecomesItsRelation(s);
  }

  aRankingCannotBeWonByNothing(plan);
}

/**
 * Every predicate list in a step that DESCRIBES A ROW rather than selecting a set.
 *
 * `target.find` for the row being written to, and each `{"$find":{…}}` the
 * planner put in `data` to stand in for an id it was told never to invent.
 *
 * Only the ENTITY-BLIND normalisations may use this list. A `$find` in `data`
 * describes a row of ANOTHER entity — `{"contact_id":{"$find":…}}` describes a
 * contact, not a booking — so an operator alias is safe there and an enum
 * unwrap keyed on `step.entity` would be a wrong answer dressed as a fix. That
 * is why `unwrapEnumValuesDressedAsTerms` takes `target.find` alone.
 */
function describedRowFilters(step: Record<string, unknown>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  const find = (step.target as { find?: unknown } | undefined)?.find;
  if (find && typeof find === 'object') out.push(find as Record<string, unknown>);

  const data = step.data as Record<string, unknown> | undefined;
  if (data && typeof data === 'object') {
    for (const value of Object.values(data)) {
      if (!value || typeof value !== 'object') continue;
      const inner = (value as { $find?: unknown }).$find;
      if (inner && typeof inner === 'object') out.push(inner as Record<string, unknown>);
    }
  }

  return out;
}

/**
 * `group_by: "payment_plan_id"` means `group_by: "payment_plan"`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The check at `validateSteps` has refused this since it was written, and the
 * refusal computes the relation in order to NAME it: "Group by the relation
 * 'payment_plan' instead — it groups by what the thing is called." Its own
 * comment says "the fix is mechanical". It was still asking.
 *
 * Measured 2026-12-10: "which payment plan has the most bookings?" and its
 * Hebrew form both died on exactly that message, after both repair rounds. The
 * model had the right shape — count(bookings) grouped and ranked — and named
 * the column instead of the relation, which is the one slip the grammar cannot
 * absorb and the one we can undo without inferring anything.
 *
 * ONE READING, which is the bar every rewrite in this file has to clear: a
 * foreign key and the relation declared over it identify the same thing, and
 * one of the two readings shows the owner a uuid. Grouping by `contact_id` and
 * grouping by `contact` put the same rows in the same buckets — only the LABEL
 * differs, and the label is the whole point of the question.
 *
 * Deliberately narrow. Only a bare field key (no `.` path, no `:month`
 * bucket), only one whose type or `references` says it is an id, only where a
 * single declared relation travels that column, and only when the relation
 * parses cleanly on its own — so a target with no readable label still reports
 * its real problem rather than a swapped one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function groupByForeignKeyBecomesItsRelation(step: Record<string, unknown>): void {
  const groupBy = step.group_by;
  if (typeof groupBy !== 'string' || groupBy.includes('.') || groupBy.includes(':')) return;

  const entity = CATALOG.entities[String(step.entity)];
  const field = entity?.fields[groupBy];
  if (!entity || !field) return;
  if (field.type !== 'uuid' && !field.references) return;

  const travelling = Object.entries(entity.relations ?? {}).filter(
    ([, relation]) => relation.via?.column === field.column
  );
  // Two relations over one column would make the rewrite a choice, not a reading.
  if (travelling.length !== 1) return;

  const [relationKey] = travelling[0];
  if (parseGroupBy(entity, relationKey).problem) return;

  step.group_by = relationKey;
}

/**
 * A superlative across a relation cannot be won by the rows that have no such thing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured 2026-12-10, and the sweep scored both of them a PASS:
 *
 *   which contact has the most invoices?             ->  "ID: —"
 *   which service has the most abandoned checkouts?  ->  "ID: —"
 *
 * The plans were right — `count(id) group_by 'contact'`, ranked, limit 1 — and
 * neither carried `contact_id is_not_null`. Grouping puts every row with no
 * contact into one bucket keyed '—', that bucket is usually the biggest, and
 * biggest-first ranking hands it the win. The owner is then told their most
 * invoiced client is nobody.
 *
 * The prompt has warned about this since the ranking rule was written, in those
 * words, and the warning is not working. So it is done rather than asked, on
 * the same test as every other rewrite here: is there exactly one reading?
 * There is. "Which contact has the most invoices" is a question about
 * CONTACTS. A bucket that is the absence of a contact is not a candidate for
 * it, and no owner has ever meant to include it.
 *
 * NARROW ON PURPOSE — a breakdown must keep its orphans. "Invoices by contact"
 * is a different question, and there the unassigned pile is something the owner
 * needs to see. So this fires only where the plan names a single WINNER:
 * `limit` of one, or an answer sentence citing `{sN.first…}` for this step.
 * Everything else is left exactly as planned.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function aRankingCannotBeWonByNothing(plan: Plan): void {
  const answerText = plan.answer?.text ?? '';

  for (const [index, step] of (plan.steps ?? []).entries()) {
    const s = step as unknown as Record<string, unknown>;
    if (s.op !== 'compute' || typeof s.group_by !== 'string') continue;

    const entity = CATALOG.entities[String(s.entity)];
    if (!entity) continue;

    const parsed = parseGroupBy(entity, s.group_by);
    /*
     * Hoisted so the narrowing survives. `GroupSpec` is a union and only its
     * `relation` member carries `fkColumn` and `relationKey`; reading them back
     * off `parsed.spec!` re-widens it, which the scoped typecheck caught as two
     * errors the Jest run could not see.
     */
    const spec = parsed.spec;
    if (spec?.kind !== 'relation') continue;

    const stepId = typeof s.id === 'string' ? s.id : `s${index + 1}`;
    const namesOneWinner =
      (typeof s.limit === 'number' && s.limit <= 1) || answerText.includes(`{${stepId}.first`);
    if (!namesOneWinner) continue;

    // The predicate has to name the field KEY the planner would write, not the
    // column the relation travels — they differ wherever the catalog renames.
    const fkFieldKey = Object.keys(entity.fields).find(
      (key) => entity.fields[key].column === spec.fkColumn
    );
    if (!fkFieldKey) continue;

    const where = Array.isArray(s.where) ? (s.where as Array<Record<string, unknown>>) : [];

    // Anything the planner already said about that link is left alone, whatever
    // it says: an owner who asked about a subset of the link meant the subset.
    const alreadySpoken = where.some(
      (predicate) =>
        predicate &&
        typeof predicate === 'object' &&
        (predicate.field === fkFieldKey || predicate.relation === spec.relationKey)
    );
    if (alreadySpoken) continue;

    s.where = [...where, { field: fkFieldKey, op: 'is_not_null' }];
  }
}

/**
 * `status eq draft AND status eq sent AND status eq viewed` — a contradiction.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `where` is a conjunction, so three equalities on one field can never all
 * hold: the query is guaranteed to return nothing, and nothing reads as a
 * truthful "you have none".
 *
 * It is exactly how gpt-4o-mini writes "quotes that are still open" in Hebrew —
 * the same question in English comes out as `status in [draft, sent, viewed]`,
 * which is the same intent correctly expressed. There is only one thing the
 * model can have meant, so it is written down rather than argued with.
 *
 * Deliberately narrow: only `eq` predicates, only at the same level, only on
 * one field, and only when they disagree. Two identical equalities are
 * redundant rather than contradictory and are left alone; anything involving
 * another operator is a real conjunction and stays untouched.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function collapseRepeatedEquals(step: Record<string, unknown>): void {
  const where = step.where;
  if (!Array.isArray(where)) return;

  const byField = new Map<string, Array<Record<string, unknown>>>();

  for (const predicate of where) {
    if (!predicate || typeof predicate !== 'object') continue;
    const p = predicate as Record<string, unknown>;
    if (p.op !== 'eq' || typeof p.field !== 'string') continue;
    if (p.value === null || typeof p.value === 'object') continue;

    byField.set(p.field, [...(byField.get(p.field) ?? []), p]);
  }

  for (const [, predicates] of byField) {
    const values = [...new Set(predicates.map((p) => p.value))];
    if (predicates.length < 2 || values.length < 2) continue;

    // The first one becomes the whole set; the rest are dropped from `where`.
    predicates[0].op = 'in';
    predicates[0].value = values;

    step.where = (step.where as unknown[]).filter((p) => !predicates.slice(1).includes(p as never));
  }
}

/**
 * `{"$semantic":"accepted"}` where `accepted` is simply an enum VALUE.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The most expensive small bug of the day, and every link in it was ours.
 *
 * The tool schema said: "If the field shows {..} semantic terms, you MUST use
 * {"$semantic":"..."}" — which reads as "every value of this field is a
 * semantic term". So asked how many quotes were accepted, the model wrapped a
 * perfectly good enum value: `{"$semantic":"accepted"}`.
 *
 * The validator then rejected it with "Known terms: open, awaiting_reply" — a
 * message that never mentions the value is fine as it stands — and the repair
 * round picked the first term it was offered. `open` is draft|sent|viewed, so
 * "how many were accepted" answered **3**, confidently, for a business with 4.
 *
 * Fixed at the source (the wording) and at the message (which now names the
 * values too), but fixed HERE first: the wrapper around a declared enum value
 * has exactly one reading, and undoing it costs no model call at all. The same
 * shape as putting a date anchor back — a fact we can compute rather than
 * argue about.
 *
 * Only when the inner string IS a declared value of that field. An unknown term
 * still fails validation, because that one might mean something we cannot
 * guess.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function unwrapEnumValuesDressedAsTerms(step: Record<string, unknown>): void {
  const entity = CATALOG.entities[String(step.entity)];
  if (!entity) return;

  const walk = (predicates: unknown[]): void => {
    for (const predicate of predicates) {
      if (!predicate || typeof predicate !== 'object') continue;
      const p = predicate as Record<string, unknown>;

      for (const key of ['and', 'or', 'where'] as const) {
        if (Array.isArray(p[key])) walk(p[key] as unknown[]);
      }
      if (p.not) walk([p.not]);

      const field = typeof p.field === 'string' ? entity.fields[p.field] : undefined;
      if (!field?.enumValues?.length) continue;

      const unwrap = (value: unknown): unknown => {
        if (!isSemanticValue(value)) return value;

        const term = value.$semantic;
        // A real term wins: `open` is declared, and means three values.
        if (field.semanticTerms?.[term.toLowerCase()]) return value;

        return field.enumValues?.includes(term) ? term : value;
      };

      p.value = Array.isArray(p.value) ? p.value.map(unwrap) : unwrap(p.value);
    }
  };

  walk((step.where as unknown[]) ?? []);

  // The write target describes a row of THIS entity, so the same unwrap holds
  // there. See `describedRowFilters` for why `data.*.$find` is excluded.
  const targetFind = (step.target as { find?: { where?: unknown } } | undefined)?.find;
  if (targetFind && typeof targetFind === 'object') {
    walk(Array.isArray(targetFind.where) ? targetFind.where : []);
  }
}

/**
 * Iterate a plan-supplied value that SHOULD be an array.
 *
 * Nothing in a validator may throw: its whole purpose is to convert a bad plan
 * into a repair instruction, and an exception converts it into a 500 instead.
 * normalizePlan wraps stray objects, but validate must hold on its own for any
 * caller that skips normalisation.
 */
function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value === undefined || value === null) return [];
  return [value as T];
}

/**
 * Rewrite "the contact step s1 found" into the filter s1 was going to use.
 *
 * Asked "הוסף משימה למשה", the planner reliably emits TWO steps — a find for the
 * contact, then a mutate whose reference points back at it:
 *
 *   s1: find contacts where first_name = "משה"
 *   s2: mutate tasks create data.contact_id = {$find:{where:[{field:"id",
 *                                              op:"eq", value:"$s1.id"}]}}
 *
 * Step references are banned in a write target for good reasons, so this was
 * refused — the user got an error for a request the system fully understood.
 *
 * The rewrite is NORMALISATION, not inference: "the row s1 finds" and "the row
 * matching s1's filter" are the same row, so substituting s1's filter has exactly
 * one correct reading. That is the same test the operator aliases had to pass.
 * The now-unused find step is dropped, but only when the answer sentence does not
 * refer to it — removing a step a placeholder points at would leave a hole in the
 * text the user reads.
 */
function inlineStepReferencedLookups(plan: Plan): void {
  const steps = plan.steps ?? [];
  const byId = new Map(steps.map((step) => [step.id, step]));
  const inlined = new Set<string>();

  const referencedStep = (value: unknown): string | undefined => {
    const raw =
      typeof value === 'string'
        ? value
        : typeof value === 'object' && value !== null && '$item' in value
          ? String((value as { $item: unknown }).$item)
          : undefined;

    // Accepts the bare form and the PLACEHOLDER form. The planner writes both:
    // `$s1.id` in a target, and `{s1.first.id}` — the same syntax it uses in
    // answer text — inside a filter. Only the first was recognised, so "change
    // the about section text" died on a reference the system could plainly read.
    const match = raw?.match(/^\{?\$?(s\d+)\./);
    return match?.[1];
  };

  const rewrite = (described: { where?: unknown[] } | undefined, sameEntityAs?: string): void => {
    const where = described?.where;
    if (!Array.isArray(where)) return;

    for (const predicate of where) {
      const p = predicate as { value?: unknown };
      const stepId = referencedStep(p.value);
      if (!stepId) continue;

      const source = byId.get(stepId);
      const sourceWhere = (source as { where?: unknown[] } | undefined)?.where;

      // Only a find with its own filter can stand in. Anything else and we would
      // be inventing a filter rather than moving one.
      if (!source || source.op !== 'find' || !Array.isArray(sourceWhere) || sourceWhere.length === 0) {
        continue;
      }
      if (sameEntityAs && source.entity !== sameEntityAs) continue;

      described!.where = sourceWhere;
      inlined.add(stepId);
      return;
    }
  };

  /*
   * A DESCRIBED ROW WRITTEN INTO THE `id` SLOT.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Asked "refund the 50 dollars Tal Omer paid", the planner produced a target
   * whose `id` held an OBJECT. `MutateQuery.target` types it `{ id: string }`,
   * so nothing narrowed it, the uuid test coerced it, and the refusal the owner
   * got back read:
   *
   *   steps[1]: target.id '[object Object]' is not a row id.
   *
   * The Spanish form of the same sentence planned `target.find` and worked, so
   * the grammar expresses this perfectly well and only the SLOT was wrong — the
   * schema offers `id` first and `data` uses `{"$find":…}` for exactly this
   * idea, so the two get conflated.
   *
   * Moving it has one correct reading, which is the bar every rewrite in this
   * function has to clear: a filter is a description of a row, `target.find` is
   * where a described row goes, and `resolveTarget` resolves it to exactly one
   * row and asks the user when several match. Both spellings of a description
   * are accepted — `{"$find":{"where":[…]}}` and a bare `{"where":[…]}` — and
   * nothing else is touched. An `id` that is an object of any other shape still
   * fails, and now says what it was.
   * ───────────────────────────────────────────────────────────────────────────
   */
  for (const step of steps) {
    if (step.op !== 'mutate') continue;
    const target = (step as unknown as { target?: { id?: unknown; find?: unknown } }).target;
    const id = target?.id;

    if (!id || typeof id !== 'object' || target?.find) continue;

    const described = ('$find' in id ? (id as { $find: unknown }).$find : id) as {
      where?: unknown;
    };

    if (!Array.isArray(described?.where) || described.where.length === 0) continue;

    delete target!.id;
    (target as { find?: unknown }).find = { where: described.where };
  }

  for (const step of steps) {
    if (step.op !== 'mutate') continue;
    const mutate = step as unknown as {
      entity: string;
      target?: { find?: { where?: unknown[] } };
      data?: Record<string, unknown>;
    };

    rewrite(mutate.target?.find, mutate.entity);

    for (const value of Object.values(mutate.data ?? {})) {
      if (value && typeof value === 'object' && '$find' in value) {
        rewrite((value as { $find: { where?: unknown[] } }).$find);
      }
    }
  }

  // Read steps: a foreign key compared against a nested lookup. The lookup may
  // itself reference an earlier step, so `rewrite` gets first refusal — exactly
  // as it does for a write target — and only then is the whole thing lifted to
  // the relation predicate that says the same thing properly.
  for (const step of steps) {
    if (step.op === 'mutate') continue;

    for (const predicate of asArray<{ value?: unknown }>((step as { where?: unknown[] }).where)) {
      if (!predicate) continue;

      // A BARE step reference — {"field":"contact_id","op":"eq",
      // "value":{"$item":"s1.id"}} — says the same thing as the nested-lookup
      // form, just more tersely. Normalising it INTO that form means one shape
      // to lift instead of two, and both end up as the relation predicate that
      // expresses it properly.
      const stepId = referencedStep(predicate.value);
      if (stepId) {
        const source = byId.get(stepId);
        const sourceWhere = (source as { where?: unknown[] } | undefined)?.where;
        if (source?.op === 'find' && Array.isArray(sourceWhere) && sourceWhere.length > 0) {
          predicate.value = { $find: { where: sourceWhere } };
          inlined.add(stepId);
        }
      }

      const nested = predicate.value as { $find?: { where?: unknown[] } } | undefined;
      if (nested && typeof nested === 'object' && nested.$find) rewrite(nested.$find);
    }
  }

  // A `where` nested inside `agg` is the STEP's filter, misplaced.
  //
  // Asked "כמה לקוחות יש חשבוניות פתוחות ומה הסך הכל", the planner emitted
  //   {op:'compute', agg:{fn:'count', field:'id', where:[…unpaid…]}}
  // The compiler only reads `step.where`, so the filter was silently DROPPED:
  // the count included cancelled invoices and the sum was ₪550 instead of ₪350,
  // under a sentence that said "unpaid". Validation missed it too — it checks
  // `step.where`, and there wasn't one.
  //
  // Lifting has exactly one reading: an aggregate has no filter of its own in
  // this grammar, so a `where` found there was always meant for the step. The
  // conflict case — both present and different — is left alone and fails
  // validation, because choosing between two filters IS inference.
  for (const step of plan.steps ?? []) {
    const raw = step as unknown as { where?: unknown[]; agg?: { where?: unknown[] } };
    const nested = raw.agg?.where;
    if (!Array.isArray(nested) || nested.length === 0) continue;

    if (!raw.where || (Array.isArray(raw.where) && raw.where.length === 0)) {
      raw.where = nested;
      delete raw.agg!.where;
    }
  }

  // An op that names an ACTION is a mutate that forgot to say so.
  //
  // "I don't work Fridays any more" produced {"op":"update", …}. There is no
  // `update` op — writes are `{"op":"mutate","action":"…"}` — and the request
  // died on a vocabulary slip while the intent was perfectly clear. Two shapes
  // are unambiguous and both are repaired here:
  //
  //   `action` already names a declared action → fix the op, keep the action
  //   op names a declared action, none given   → that action, as a mutate
  //
  // Anything else is left to fail. Guessing WHICH write was meant is exactly the
  // inference this normaliser refuses to do.
  //
  // ORDER MATTERS, and the wrong order cost an afternoon. "תפרסם את דף הנחיתה"
  // (publish the landing page) planned {"op":"update","action":"publish"} — the
  // op a vocabulary slip, the action exactly right. Reading the op first
  // OVERWROTE `publish` with `update`, because `pages` declares an `update`
  // action too, so the page was renamed instead of published and the model was
  // blamed for a rewrite this function performed. An action the planner already
  // named is a statement of intent; an op that happens to collide with an action
  // name is a guess about one. The statement wins.
  for (const step of plan.steps ?? []) {
    const raw = step as unknown as { op?: string; entity?: string; action?: string };
    if (!raw.op || KNOWN_OPS_SET.has(raw.op)) continue;

    const actions = CATALOG.entities[raw.entity ?? '']?.actions ?? {};

    if (raw.action && actions[raw.action]) {
      raw.op = 'mutate';
    } else if (actions[raw.op]) {
      raw.action = raw.op;
      raw.op = 'mutate';
    }
  }

  // "Find them all, then act on them" becomes "describe the one, and confirm it".
  //
  // Asked to "refund the payment from Ofir", the planner finds Ofir's payments
  // and points the mutate at that step — target.id "s1.rows.id". That is refused
  // outright, and rightly: applying a refund to many rows at once is not a thing
  // this system will do.
  //
  // But the refusal was the end of the road for a request that has a perfectly
  // good expression. A DESCRIBED target — the same filter, moved onto the mutate
  // — is resolved server-side to exactly one row, and asks the user to choose
  // when several match. So the filter is moved rather than the plan rejected,
  // and an impossible plan becomes the confirm-one-row flow the design already
  // has. The rewrite only fires when the source step is a find on the SAME
  // entity, so nothing is inferred about what the rows mean.
  for (const step of plan.steps ?? []) {
    if (step.op !== 'mutate') continue;
    const mutate = step as unknown as {
      entity?: string;
      target?: { id?: string; find?: unknown };
    };

    const id = mutate.target?.id;
    if (typeof id !== 'string' || mutate.target?.find) continue;
    if (!/^\$?s\d+\./.test(id) && !/rows/.test(id)) continue;

    const sourceId = id.match(/^\$?(s\d+)\./)?.[1];
    const source = sourceId ? byId.get(sourceId) : undefined;
    const sourceWhere = (source as { where?: unknown[] } | undefined)?.where;

    if (source?.op !== 'find' || !Array.isArray(sourceWhere) || sourceWhere.length === 0) {
      continue;
    }

    if (source.entity === mutate.entity) {
      mutate.target = { find: { where: sourceWhere } };
      inlined.add(sourceId!);
      continue;
    }

    // The lookup found a DIFFERENT entity — "refund the payment from Ofir"
    // finds the CONTACT and points a transaction mutate at it. That is not a
    // target, but it is not nonsense either: it describes the payment BY ITS
    // CONTACT, which a relation predicate says exactly.
    //
    // Only when this entity has a to-one relation to the one that was searched,
    // so the hop is read from the catalog rather than assumed.
    const entity = CATALOG.entities[mutate.entity ?? ''];
    const relationKey = Object.entries(entity?.relations ?? {}).find(
      ([, r]) => r.target === source.entity && r.cardinality === 'one' && r.via.side === 'local'
    )?.[0];

    if (relationKey) {
      mutate.target = {
        find: { where: [{ relation: relationKey, quantifier: 'any', where: sourceWhere }] },
      };
      inlined.add(sourceId!);
    }
  }

  // A fan-out of an action that cannot be fanned out becomes ONE confirmed write.
  //
  // Asked to "refund the payment from Ofir", the planner finds the payments and
  // emits a for_each over them. Refund is not bulk-capable — deliberately, it is
  // the one action that moves money out — so validation refuses it and says:
  // "show the user the matching rows and let them act on one."
  //
  // That is precisely what a DESCRIBED target does. The filter moves onto a
  // single mutate, the server resolves it to one row, and the user is asked to
  // choose when several match. So the advice in the error message is applied
  // rather than printed, and a dead end becomes the flow the design already has.
  //
  // Only for actions the catalog has NOT opted into bulk: a genuine bulk action
  // keeps its fan-out, with its caps and quota intact.
  for (let i = 0; i < (plan.steps ?? []).length; i++) {
    const step = plan.steps[i] as unknown as {
      op?: string;
      entity?: string;
      action?: string;
      over?: string;
      params?: Record<string, unknown>;
    };
    if (step.op !== 'for_each' || !step.action) continue;

    const declared = CATALOG.entities[step.entity ?? '']?.actions?.[step.action];
    if (!declared || declared.allowBulk) continue;

    const source = step.over ? byId.get(step.over) : undefined;
    const sourceWhere = (source as { where?: unknown[] } | undefined)?.where;

    if (
      source?.op === 'find' &&
      source.entity === step.entity &&
      Array.isArray(sourceWhere) &&
      sourceWhere.length > 0
    ) {
      plan.steps[i] = {
        id: (step as { id?: string }).id,
        op: 'mutate',
        entity: step.entity,
        action: step.action,
        target: { find: { where: sourceWhere } },
        // `{"$item":"amount"}` meant "this row's amount" while iterating. There
        // is no iteration now — the target IS the row — so such a param is at
        // best redundant and at worst an unresolvable object handed to a
        // handler. Literal params (a reason, an amount the user named) survive.
        data: Object.fromEntries(
          Object.entries(step.params ?? {}).filter(
            ([, value]) =>
              !(typeof value === 'object' && value !== null && '$item' in value)
          )
        ),
      } as unknown as (typeof plan.steps)[number];
      inlined.add(step.over!);
    }
  }

  // A target on a SINGLETON action is noise, so it is removed rather than
  // rejected.
  //
  // "Change Tuesday to 9-2" made the planner find the business profile and then
  // point the mutate at it — reasonable-looking, and refused, because a step
  // reference is not a legal target. But there is exactly one profile per user,
  // so a target here can carry no information: whatever it names, the row acted
  // on is the caller's own. Dropping it has one correct reading, which is the
  // same bar the operator aliases clear, and it turns a failed request into a
  // working one without a repair round trip.
  for (const step of plan.steps ?? []) {
    if (step.op !== 'mutate') continue;
    const mutate = step as unknown as { entity?: string; action?: string; target?: unknown };
    const declared = CATALOG.entities[mutate.entity ?? '']?.actions?.[mutate.action ?? ''];
    if (declared?.needsTarget === false && mutate.target) delete mutate.target;
  }

  liftForeignKeyLookupsToRelations(plan);

  if (inlined.size === 0) return;

  const answerText = plan.answer?.text ?? '';
  const stillNeeded = new Set(
    [...inlined].filter((id) => answerText.includes(`{${id}.`))
  );

  plan.steps = steps.filter((step) => !inlined.has(step.id ?? '') || stillNeeded.has(step.id ?? ''));
}


/**
 * Rewrite "the invoices whose contact_id is the contact called X" as
 * "the invoices that have a contact called X".
 *
 * Asked "how much does Ofir owe me", the planner reliably writes a foreign key
 * compared against a nested lookup:
 *
 *   {"field":"contact_id","op":"eq","value":{"$find":{"where":[
 *      {"field":"first_name","op":"contains","value":"Ofir"}]}}}
 *
 * BizQL has no sub-queries in filter values, so this used to be handed to
 * PostgREST as an object and came back
 *   invalid input syntax for type uuid: "[object Object]"
 * — a 500 for a question the system understood perfectly well. Rejecting it in
 * validation instead turned the crash into a refusal, which is more honest and
 * no more useful: the user still gets nothing.
 *
 * But BizQL DOES have the thing being asked for. A relation predicate says
 * exactly this, and says it better — one round trip, user-scoped on both sides,
 * and the compiler already reports when the inner lookup matches nobody, so
 * "Ofir owes you 0" cannot come back for an Ofir who does not exist.
 *
 * This is NORMALISATION, not inference. `fk = (the row matching W)` and `has a
 * related row matching W` select the same rows, so there is exactly one correct
 * reading — the same bar the operator aliases had to clear. The rewrite happens
 * only when the field declares what it references, so the relation is read from
 * the catalog rather than guessed from the column name.
 */
function liftForeignKeyLookupsToRelations(plan: Plan): void {
  for (const step of plan.steps ?? []) {
    const entity = CATALOG.entities[(step as { entity?: string }).entity ?? ''];
    const where = (step as { where?: unknown[] }).where;
    if (!entity || !Array.isArray(where)) continue;

    for (let i = 0; i < where.length; i++) {
      const p = where[i] as { field?: string; op?: string; value?: unknown };
      if (!p?.field || (p.op !== 'eq' && p.op !== 'in')) continue;

      const nested = p.value as { $find?: { where?: unknown[] } } | undefined;
      const innerWhere = nested?.$find?.where;
      if (!Array.isArray(innerWhere) || innerWhere.length === 0) continue;

      // `id in (the rows matching W)` is just `W`.
      //
      // Asked for "my five biggest clients by what they've paid", the planner
      // writes contacts filtered by their own id against a nested lookup of
      // contacts. Substituting the inner conditions is exact — "rows whose id is
      // among the rows matching W" and "rows matching W" are the same set — and
      // it costs a round trip less than the sub-query it replaces.
      if (p.field === 'id') {
        where.splice(i, 1, ...innerWhere);
        i += innerWhere.length - 1;
        continue;
      }

      const column = entity.fields[p.field]?.column;
      if (!column) continue;

      // Which declared relation travels this foreign key?
      //
      // Matched on the COLUMN alone. It used to also require the field to
      // declare `references`, but that is only present on WRITABLE foreign keys
      // — it exists to make a writable FK safe. So `transactions.contact_id`,
      // read-only and perfectly related, was skipped, and "refund the payment
      // from Ofir" failed for want of a lift that should have applied.
      const relationKey = Object.entries(entity.relations ?? {}).find(
        ([, r]) => r.via.side === 'local' && r.via.column === column
      )?.[0];

      if (!relationKey) continue;

      where[i] = { relation: relationKey, quantifier: 'any', where: innerWhere };
    }
  }
}

/** Does this field key name a real field or a declared derived field? */
function knownField(entity: ResolvedEntity, key: string): boolean {
  return Boolean(entity.fields[key] || entity.derived?.[key]);
}

function fieldSuggestions(entity: ResolvedEntity): string {
  const names = [
    ...Object.keys(entity.fields).filter((k) => entity.fields[k].readable !== false),
    ...Object.keys(entity.derived ?? {}),
  ];
  return names.join(', ');
}

/**
 * Does this filter point at another step's output instead of standing alone?
 *
 * Both places a row can be DESCRIBED — a write's target, and a described
 * reference in its data — hit this, and the planner reaches for it in both:
 * `{"field":"id","op":"eq","value":"$s1.id"}`. Defined once because the previous
 * time a rule lived in two places, the two drifted and a plan validated in one
 * and failed in the other.
 */
function referencesAnotherStep(where: Predicate[]): boolean {
  return where.some((predicate) => {
    const value = (predicate as { value?: unknown }).value;
    if (typeof value === 'string') return /^\$?s\d+\./.test(value);
    return typeof value === 'object' && value !== null && '$item' in value;
  });
}

function validatePredicate(
  entity: ResolvedEntity,
  predicate: Predicate,
  path: string,
  problems: string[]
): void {
  const p = predicate as unknown as Record<string, unknown>;

  // A predicate is EITHER about a field or about a relation, never both.
  //
  // The planner emitted {"field":"id","relation":"invoices","quantifier":"any"}.
  // This validator checked `relation` first and passed it; the compiler checked
  // `field` first and threw at query time. Two layers disagreeing on precedence
  // is how a plan validates and then fails in production, so the ambiguous shape
  // is rejected rather than silently resolved one way or the other.
  if (typeof p.relation === 'string' && typeof p.field === 'string') {
    problems.push(
      `${path}: a filter has BOTH "field" (${p.field}) and "relation" (${p.relation}). ` +
        `Use "field" to compare a column, or "relation" with a quantifier to ask about ` +
        `related rows — never both in one filter.`
    );
    return;
  }

  // --- relation predicate --------------------------------------------------
  if (typeof p.relation === 'string') {
    const relation = entity.relations?.[p.relation];
    if (!relation) {
      problems.push(
        `${path}: unknown relation '${entity.key}.${p.relation}'. ` +
          `Known relations: ${Object.keys(entity.relations ?? {}).join(', ') || 'none'}.`
      );
      return;
    }
    if (p.quantifier !== 'any' && p.quantifier !== 'none') {
      problems.push(`${path}: relation filter needs quantifier "any" or "none".`);
    }

    // Shared with the compiler on purpose — see predicateRules.ts.
    const shape = relationPredicateProblem(entity, p.relation, p.where);
    if (shape) problems.push(`${path}: ${shape}`);

    const target = CATALOG.entities[relation.target];
    if (target && Array.isArray(p.where)) {
      p.where.forEach((inner, i) =>
        validatePredicate(target, inner as Predicate, `${path}.where[${i}]`, problems)
      );
    }
    return;
  }

  // --- boolean combinators -------------------------------------------------
  for (const key of ['and', 'or'] as const) {
    if (Array.isArray(p[key])) {
      (p[key] as Predicate[]).forEach((inner, i) =>
        validatePredicate(entity, inner, `${path}.${key}[${i}]`, problems)
      );
      return;
    }
  }
  if (p.not) {
    validatePredicate(entity, p.not as Predicate, `${path}.not`, problems);
    return;
  }

  // --- field predicate -----------------------------------------------------
  if (typeof p.field !== 'string') {
    problems.push(`${path}: filter needs a 'field' (or 'relation').`);
    return;
  }

  if (!knownField(entity, p.field)) {
    problems.push(
      `${path}: unknown field '${entity.key}.${p.field}'. ` +
        `Known: ${fieldSuggestions(entity)}.`
    );
    return;
  }

  if (typeof p.op !== 'string' || !KNOWN_OPS.has(p.op)) {
    // Models reach for maths symbols. Name the replacement explicitly rather
    // than just rejecting, so one repair pass is enough.
    const SYMBOL_HINT: Record<string, string> = {
      '>': 'gt',
      '>=': 'gte',
      '<': 'lt',
      '<=': 'lte',
      '=': 'eq',
      '==': 'eq',
      '!=': 'neq',
      '<>': 'neq',
    };
    const hint = SYMBOL_HINT[String(p.op)];

    problems.push(
      `${path}: '${String(p.op)}' is not a valid operator. ` +
        (hint ? `Write "${hint}" instead. ` : '') +
        `Valid operators: ${[...KNOWN_OPS].join(', ')}.`
    );
    return;
  }

  if (!VALUELESS_OPS.has(p.op) && p.value === undefined) {
    problems.push(`${path}: operator '${p.op}' needs a value.`);
    return;
  }

  // A filter value is a literal, an array of literals, {"$semantic":…} or
  // {"$date":…}. Anything else object-shaped is a construct the model invented.
  //
  // The check used to name only {"$item":…}, and so caught only the invention
  // that had already been seen. Asked "how much does Gregory Fenwick owe me",
  // the planner wrote {"$find":{"where":[…]}} — a sub-query — which passed
  // validation, reached PostgREST, and returned
  //   invalid input syntax for type uuid: "[object Object]"
  //
  // Enumerating known-bad shapes is a losing game: there are infinitely many
  // plausible-looking constructs and the model will keep inventing new ones. So
  // the rule is inverted — only the declared forms are allowed — and every
  // future invention is caught by the repair pass on its first appearance
  // instead of taking a request down.
  const KNOWN_CONSTRUCTS = ['$semantic', '$date'];

  const invented = (Array.isArray(p.value) ? p.value : [p.value]).find(
    (v) =>
      typeof v === 'object' &&
      v !== null &&
      !Array.isArray(v) &&
      !KNOWN_CONSTRUCTS.some((key) => key in (v as object))
  );

  if (invented) {
    // {"$item":…} is real, just not here: it reads the current row inside a
    // for_each body, and a filter has no current row. Worth its own sentence,
    // because the fix is different.
    const isItem = '$item' in (invented as object);

    problems.push(
      isItem
        ? `${path}: {"$item":...} may only be used in for_each params, not in a filter. ` +
            `A filter cannot reference another step's rows — find the rows you want directly.`
        : `${path}: value ${JSON.stringify(invented).slice(0, 60)} is not a valid filter ` +
            `value. Use a literal, an array of literals, {"$semantic":"…"} or ` +
            `{"$date":"…"}. A filter cannot contain another query — find the rows you ` +
            `want in an earlier step, or filter this entity's own fields directly.`
    );
    return;
  }

  // A semantic term that isn't declared is the dangerous case: left alone it
  // would filter on a literal and return zero rows, which reads as a truthful
  // "you have none".
  // Semantic values may be bare OR inside an array; both must be checked, or an
  // undeclared term hidden in a list slips through to the compiler.
  const semanticCandidates = (Array.isArray(p.value) ? p.value : [p.value]).filter(
    isSemanticValue
  );

  if (semanticCandidates.length > 0) {
    const field = entity.fields[p.field];

    for (const candidate of semanticCandidates) {
      const term = candidate.$semantic.toLowerCase();

      if (!field) {
        problems.push(
          `${path}: '${p.field}' is a derived field and does not accept $semantic values.`
        );
      } else if (!field.semanticTerms?.[term]) {
        const known = Object.keys(field.semanticTerms ?? {});
        /*
         * Name the VALUES as well as the terms.
         *
         * "Known terms: open, awaiting_reply" is a true message that teaches the
         * wrong answer: asked for `accepted` — an ordinary enum value the model
         * had merely wrapped — the repair round picked the first term it was
         * offered, and a question about 4 accepted quotes was answered with the
         * 3 that were open. A rejection has to say what the right shape IS, or
         * it turns a near-miss into a confident miss.
         */
        const values = field.enumValues ?? [];

        problems.push(
          `${path}: '${candidate.$semantic}' is not a semantic term for ` +
            `'${entity.key}.${p.field}'. ` +
            (known.length
              ? `The only terms are: ${known.join(', ')}. `
              : `That field has no semantic terms. `) +
            (values.length
              ? `If you meant one of its ordinary values — ${values.join(', ')} — pass it as ` +
                `a plain string: {"field":"${p.field}","op":"eq","value":"${candidate.$semantic}"}.`
              : '')
        );
      }
    }
    return;
  }

  validateLiteralAgainstEnum(entity, p.field, p.value, path, problems);
  validateDateExpr(p.value, path, problems);
  validateUuidLiterals(entity, p.field, p.value, path, problems);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A uuid-typed field compared against a malformed id.
 *
 * Row ids are shown to the planner in the conversation context so it can refer
 * back to "the first one", and a model copying a 36-character hex string
 * sometimes drops a character. Observed:
 *
 *   b0c683cf-f098-4b-b984-012a577562fc     ("4c4b" became "4b")
 *
 * Postgres then rejects it as invalid syntax mid-query. Catching it here turns
 * an opaque database error into a repair the planner can act on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A NAME IN THE ID SLOT IS A DIFFERENT MISTAKE, AND THE ADVICE HAS TO DIFFER.
 *
 * Measured 2026-12-10: "marca mi reserva con Tal Omer como completada" planned
 * `bookings.complete` — the right action — with
 * `{"field":"contact_id","op":"eq","value":"Tal Omer"}` in its target, and died
 * on this message. "Or filter on something else instead" names nothing, so
 * there was nothing for the repair to act on; the model had already found the
 * right door and was stopped at it.
 *
 * A dropped character and a person's name both fail `UUID_RE` and have
 * opposite repairs. A value with no hex shape at all was never a copied id, and
 * the relation declared over that column is where its name belongs — a filter
 * form `target.find.where` already accepts (verified: a relation predicate on
 * `bookings.contact` validates with 0 problems, with one name field and with
 * two).
 *
 * So the relation is NAMED, with the predicate written out and the target's own
 * searchable fields listed, exactly as the `group_by` check names the relation
 * it wants. Read from the catalog — no entity, column or field is spelled in
 * code here — and not REWRITTEN, because a label spanning `first_name` and
 * `last_name` has to be split to be used and choosing that split is inference,
 * not normalisation.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateUuidLiterals(
  entity: ResolvedEntity,
  fieldKey: string,
  value: unknown,
  path: string,
  problems: string[]
): void {
  const field = entity.fields[fieldKey];
  if (field?.type !== 'uuid') return;

  for (const candidate of Array.isArray(value) ? value : [value]) {
    if (typeof candidate !== 'string') continue;
    if (UUID_RE.test(candidate)) continue;

    // When the value is plainly a name, the copying advice is the WRONG advice
    // and leads the repair back to inventing a uuid. Only one of the two is
    // offered, never both.
    const travel = travelTheRelationInstead(entity, field.column, candidate);

    problems.push(
      `${path}: '${candidate}' is not a valid id for '${entity.key}.${fieldKey}'. ` +
        (travel ||
          `Copy the id EXACTLY as it appears — 8-4-4-4-12 hex characters — or filter ` +
            `on something else instead.`)
    );
  }
}

/**
 * The sentence that turns "filter on something else" into something followable.
 *
 * Empty unless all three facts hold: the value cannot have been a mangled id
 * (no hex-and-dash shape at all), exactly one declared relation travels this
 * column, and its target has fields worth searching. Anything less and the
 * original message stands on its own rather than being padded with a guess.
 */
function travelTheRelationInstead(
  entity: ResolvedEntity,
  column: string,
  candidate: string
): string {
  // A near-miss uuid is a copying slip; the advice above is already the right
  // one and must not be competed with.
  if (/^[0-9a-f-]+$/i.test(candidate)) return '';

  const travelling = Object.entries(entity.relations ?? {}).filter(
    ([, relation]) =>
      relation.via?.column === column &&
      relation.cardinality === 'one' &&
      relation.via?.side === 'local'
  );
  if (travelling.length !== 1) return '';

  const [relationKey, relation] = travelling[0];
  const target = CATALOG.entities[relation.target];
  if (!target) return '';

  const searchable = (
    target.searchableFields?.length
      ? target.searchableFields
      : Array.isArray(target.labelField)
        ? target.labelField
        : [target.labelField]
  ).filter((key) => target.fields[key] && target.fields[key].readable !== false);

  if (searchable.length === 0) return '';

  return (
    `That is a NAME, and an id slot never holds one — do not look for a uuid to put ` +
    `there. Filter across the relation '${relationKey}' instead, which selects by what ` +
    `the related '${relation.target}' row is CALLED: ` +
    `{"relation":"${relationKey}","quantifier":"any","where":` +
    `[{"field":"${searchable[0]}","op":"eq","value":"…"}]} — using a field of ` +
    `'${relation.target}' such as ${searchable.join(', ')}. A name spanning two of them ` +
    `is two predicates in that list, one per field.`
  );
}

/**
 * Anchors accepted by the date resolver. Kept in sync with dates.ts.
 *
 * The FOURTH copy of this list, and the one a reader is least likely to think
 * of: a vocabulary added to types.ts, dates.ts and the tool schema but not here
 * is advertised to the planner and then refused by the validator, which reads
 * as the planner inventing an anchor. `date-anchors.test.ts` now drives a plan
 * through `validatePlan` for every anchor so that cannot pass.
 */
const DATE_ANCHORS = new Set([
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
  'start_of_quarter',
  'end_of_quarter',
  'start_of_year',
  'end_of_year',
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]);

/**
 * Reject an invented date anchor.
 *
 * Observed in testing: given a schema description mentioning "<anchor>", a model
 * emitted `{"$date":"anchor"}` literally. The resolver's switch would fall
 * through to `today`, quietly answering a different question than was asked.
 * Silent fallbacks on unrecognised input are how wrong answers look right.
 */
function validateDateExpr(value: unknown, path: string, problems: string[]): void {
  const candidates = Array.isArray(value) ? value : [value];

  for (const candidate of candidates) {
    if (typeof candidate !== 'object' || candidate === null || !('$date' in candidate)) continue;

    const anchor = (candidate as { $date: unknown }).$date;

    /*
     * The hour, which is a separate field and not part of the day.
     *
     * Checked before the anchor so a well-formed day with a malformed time is
     * told about the time rather than about the anchor it got right.
     */
    const time = (candidate as { time?: unknown }).time;
    if (time !== undefined && !isTimeOfDay(time)) {
      problems.push(
        `${path}: '${String(time)}' is not a time of day. Write an hour as HH:MM on a ` +
          `24-hour clock: {"$date":"tomorrow","time":"14:00"} for two in the afternoon.`
      );
    }

    /*
     * A FULL ISO DATETIME, AIMED AT THE FIELD THAT NOW EXISTS FOR IT.
     *
     * This is what the model wrote for "move my 10am booking tomorrow to 2pm"
     * on every measured run, because an hour had nowhere legal to go. The
     * generic anchor message below lists twenty-one day anchors and a
     * YYYY-MM-DD form, none of which carries an hour — so the repair round read
     * as "say it again without the part you were asked for", and three attempts
     * later the owner read "I didn't quite follow that".
     *
     * Named separately because the repair is mechanical and the message can say
     * it exactly: split the day from the hour. The day half keeps the rule that
     * a relative day is an anchor, which is why this does not simply accept the
     * timestamp.
     */
    if (typeof anchor === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(anchor)) {
      problems.push(
        `${path}: '${anchor}' puts an hour inside the day. Split them: the hour goes in ` +
          `'time' as HH:MM and the day stays a relative anchor — ` +
          `{"$date":"tomorrow","time":"${anchor.slice(11, 16)}"}. Use ` +
          `{"$date":"YYYY-MM-DD","time":"HH:MM"} only for a day the user named outright.`
      );
      continue;
    }

    // A day the user named is not an anchor and never will be — anchors are
    // relative to now. Accepted here as well as in the resolver: validating a
    // plan more strictly than the resolver executes it rejects writes that
    // would have worked, which is what happened to "change the due date to 30
    // October" — the value was legal by the time it reached the resolver, but
    // the plan never got that far.
    if (isIsoCalendarDate(anchor)) continue;

    if (typeof anchor !== 'string' || !DATE_ANCHORS.has(anchor)) {
      problems.push(
        `${path}: '${String(anchor)}' is not a valid $date anchor. ` +
          `Use one of: ${[...DATE_ANCHORS].join(', ')} — or a specific day as YYYY-MM-DD. ` +
          `An hour is not part of the day: it goes in 'time' as HH:MM.`
      );
    }
  }
}

/**
 * Catch a literal that should have been a semantic term.
 *
 * The failure this prevents, seen on the very first Hebrew test run:
 *
 *   {"field":"status","op":"in","value":["open","unpaid","outstanding","owed", …]}
 *
 * Those are the NAMES of semantic terms, not stored values. Postgres matches
 * none of them, the query returns zero rows, and "מי חייב לי כסף?" is answered
 * with "you have no unpaid invoices" — confidently, and wrongly.
 *
 * A filter that cannot possibly match is always a bug, so we refuse it and tell
 * the model exactly how to rewrite it.
 */
function validateLiteralAgainstEnum(
  entity: ResolvedEntity,
  fieldKey: string,
  value: unknown,
  path: string,
  problems: string[]
): void {
  const field = entity.fields[fieldKey];
  if (!field) return;

  const semanticTerms = field.semanticTerms ?? {};
  const literals = (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === 'string'
  );
  if (literals.length === 0) return;

  for (const literal of literals) {
    const lower = literal.toLowerCase();
    const isStoredValue = field.enumValues?.includes(literal) ?? false;
    const isSemanticName = Boolean(semanticTerms[lower]);

    // Names a semantic term but is not itself a stored value → certain no-match.
    if (isSemanticName && !isStoredValue) {
      problems.push(
        `${path}: "${literal}" is a semantic term, not a stored value, so this filter ` +
          `would match nothing. Write {"$semantic":"${lower}"} instead.`
      );
      continue;
    }

    // A fixed enum we can check outright.
    if (field.enumValues && !isStoredValue && !isSemanticName) {
      problems.push(
        `${path}: "${literal}" is not a valid value for '${entity.key}.${fieldKey}'. ` +
          `Allowed: ${field.enumValues.join(', ')}. ` +
          (Object.keys(semanticTerms).length
            ? `Or use {"$semantic":"…"} with one of: ${Object.keys(semanticTerms).join(', ')}.`
            : '')
      );
      continue;
    }

    // Values for this field live in another table and vary per user, so whether
    // a literal is valid CANNOT be known without a database read. Deciding here
    // would either reject correct values or demand a semantic term that may not
    // exist — an instruction the planner cannot satisfy. The compiler checks it
    // against the user's real values, where the answer is actually knowable.
    if (field.enumSource) continue;
  }
}

/** Step kinds. Distinct from KNOWN_OPS above, which is the comparison operators. */
const KNOWN_STEP_OPS = new Set(['find', 'compute', 'mutate', 'for_each', 'analyse']);

function validateStep(
  step: Query,
  index: number,
  problems: string[],
  /** The sentence this plan will produce — a count must agree with its noun. */
  answerText = ''
): void {
  const path = `steps[${index}]`;

  // Fail closed on an unrecognised op.
  //
  // This previously fell through: a step with op "create" passed validation and
  // was then filtered out as "not a mutate", so the plan silently became a
  // read-only no-op and the user was told nothing had gone wrong. An op we do
  // not understand must be an error, never an implicit skip.
  if (!KNOWN_STEP_OPS.has((step as { op?: string }).op ?? '')) {
    problems.push(
      `${path}: unknown op '${String((step as { op?: string }).op)}'. ` +
        `Use "find" to read, "compute" to aggregate, or "mutate" with an "action" to write ` +
        `(e.g. {"op":"mutate","action":"create"}).`
    );
    return;
  }

  /*
   * `analyse` names no entity — it fetches nothing. Everything below this point
   * is about a query against a table, so it stops here rather than reporting a
   * missing entity for a step that is not supposed to have one.
   */
  if (step.op === 'analyse') return;

  const entity = CATALOG.entities[step.entity];

  if (!entity) {
    problems.push(
      `${path}: unknown entity '${step.entity}'. ` +
        `Known entities: ${Object.keys(CATALOG.entities).join(', ')}.`
    );
    return;
  }

  /*
   * A configuration singleton cannot be queried, only acted on.
   *
   * Generic: the catalog says which entities these are, and this states the
   * consequence. Without it the planner had a plausible wrong option — `find
   * business_profile` returns a company name and a vertical, answers nothing,
   * and reads like an answer — and reliably took it for "how many hours are
   * still open on Wednesday". Making the action's label more inviting moved the
   * rate around without fixing it, because a wrong option that remains
   * available eventually gets picked.
   *
   * Naming the actions matters as much as the refusal: the repair round can act
   * on "use one of these", and cannot act on "no".
   */
  if ((step.op === 'find' || step.op === 'compute') && entity.queryable === false) {
    const actions = Object.keys(entity.actions ?? {});
    problems.push(
      `${path}: '${entity.key}' holds one row of configuration and cannot be read with ` +
        `${step.op}. Everything it knows is exposed as an action — use ` +
        `{"op":"mutate","entity":"${entity.key}","action":"..."} with one of: ` +
        `${actions.join(', ')}.`
    );
    return;
  }

  // Only reads carry filters. A mutate targets one explicit row, and a for_each
  // iterates rows a previous step already filtered.
  const filters =
    step.op === 'find' || step.op === 'compute'
      ? asArray<Predicate>((step as { where?: Predicate[] }).where)
      : [];
  for (const [i, predicate] of filters.entries()) {
    validatePredicate(entity, predicate, `${path}.where[${i}]`, problems);
  }

  if (step.op === 'find') {
    for (const key of asArray<string>(step.select)) {
      const field = entity.fields[key];
      if (!field) {
        problems.push(
          `${path}.select: unknown field '${entity.key}.${key}'. Known: ${fieldSuggestions(entity)}.`
        );
      } else if (field.readable === false) {
        problems.push(`${path}.select: field '${entity.key}.${key}' is not readable.`);
      }
    }

    for (const include of asArray<{ relation: string; select?: string[] }>(step.include)) {
      const relation = entity.relations?.[include.relation];
      if (!relation) {
        // Name the fix, not just the fault. The planner attaches a contact to
        // anything it reads as being "about people" — including `insights`,
        // which has no relations at all — and a bare "unknown relation" left it
        // guessing at another relation name instead of dropping the include.
        const known = Object.keys(entity.relations ?? {});
        problems.push(
          `${path}.include: '${entity.key}' has no relation '${include.relation}'. ` +
            (known.length
              ? `Its relations are: ${known.join(', ')}. Use one of those or remove the include.`
              : `'${entity.key}' has NO relations — DELETE the include entirely. ` +
                `Its own fields already carry everything it can show.`)
        );
        continue;
      }
      // Both directions are supported: the contact on an invoice (one) and a
      // contact's invoices (many). The compiler emits the right PostgREST embed
      // for each.
      const target = CATALOG.entities[relation.target];
      for (const key of asArray<string>(include.select)) {
        if (target && !target.fields[key]) {
          problems.push(
            `${path}.include.select: unknown field '${relation.target}.${key}'.`
          );
        }
      }
    }

    for (const sort of asArray<{ field: string }>(step.order_by)) {
      if (!entity.fields[sort.field]) {
        problems.push(`${path}.order_by: unknown field '${entity.key}.${sort.field}'.`);
      }
    }
  }

  if (step.op === 'mutate') {
    const mutate = step as unknown as {
      action?: string;
      target?: { id?: string };
      data?: Record<string, unknown>;
    };

    const action = mutate.action ? entity.actions?.[mutate.action] : undefined;

    if (!mutate.action) {
      problems.push(
        `${path}: a mutate step needs an "action". ` +
          `Available for ${entity.key}: ${Object.keys(entity.actions ?? {}).join(', ') || 'none'}.`
      );
    } else if (!action) {
      problems.push(
        `${path}: '${entity.key}' has no action '${mutate.action}'. ` +
          `Available: ${Object.keys(entity.actions ?? {}).join(', ') || 'none'}.`
      );
    }

    // A create has no row to target — it is making one. The planner reached for
    // `target.find` on a create anyway, trying to express "an invoice FOR Ofir",
    // and nothing objected: the invoice would have been created unattached. That
    // relationship belongs in `data` as a described reference.
    if (mutate.action === 'create' && mutate.target) {
      problems.push(
        `${path}: 'create' takes no target — there is no existing row to act on. ` +
          `To link the new record to something, set the reference field in "data", ` +
          `e.g. {"contact_id":{"$find":{"where":[…]}}}.`
      );
    }

    // Everything except create must name the row it touches — either by literal
    // id, or by describing it so the server can resolve it to exactly one row.
    if (mutate.action && mutate.action !== 'create') {
      const target = mutate.target as
        | { id?: string; find?: { where?: Predicate[] } }
        | undefined;
      /*
       * A REFUSAL HAS TO QUOTE WHAT WAS WRITTEN, NOT WHAT IT COERCES TO.
       *
       * `target.id` is typed `string`, so an object put there reached the uuid
       * test, coerced, and produced the unfollowable "target.id '[object
       * Object]' is not a row id" — a repair instruction about a value the
       * model cannot recognise as its own. Hence the deliberately `unknown`
       * read: the declared type is what stopped anyone narrowing it.
       *
       * Normalisation above already moves the one object shape that has a
       * correct reading (a described row). Anything still here is genuinely
       * wrong, and now says so in the form it was emitted.
       */
      const rawId: unknown = target?.id;
      const id = typeof rawId === 'string' ? rawId : undefined;
      const find = target?.find;

      if (rawId !== undefined && rawId !== null && id === undefined) {
        problems.push(
          `${path}: target.id was given ${JSON.stringify(rawId)}, which is not a row id. ` +
            `target.id takes a LITERAL id string you were actually given. To describe ` +
            `the row instead, use the other member: ` +
            `{"find":{"where":[…the filters identifying it…]}}.`
        );
      } else if (id && find) {
        // Both would mean two different answers to "which row", and whichever the
        // executor happened to read first would silently win.
        problems.push(
          `${path}: target has BOTH "id" and "find". Give one: a literal id when you ` +
            `already have it, or "find" to describe the row.`
        );
      } else if (find) {
        const where = asArray<Predicate>(find.where);

        if (referencesAnotherStep(where)) {
          // "update it", with no subject, planned find contacts -> update whose
          // target pointed at "$s1.id". A step reference cannot identify one row
          // here, and the honest output for a request with no subject is a
          // question, not a query aimed at whatever came back first.
          problems.push(
            `${path}: target.find cannot reference another step ('$sN.…'). Describe the ` +
              `row using what the USER said identified it. If the user did not say which ` +
              `row they meant, do not plan at all — set \`clarification\` and ask.`
          );
        } else if (where.length === 0) {
          // Without a filter this matches every row, and the resolver would take
          // whichever came back first — a write landing on an arbitrary row.
          problems.push(
            `${path}: target.find has no filter, so it would match every ` +
              `${entity.key}. Filter it by whatever the user said identified the row.`
          );
        }

        where.forEach((predicate, i) =>
          validatePredicate(entity, predicate, `${path}.target.find.where[${i}]`, problems)
        );
      } else if (!id) {
        // Nested rather than folded into the condition: `!id` is what narrows
        // `id` to a string for the branches below, and `!id && …` does not.
        if (action?.needsTarget !== false) {
          /*
           * The example is built from THIS entity, not from invoices.
           *
           * It used to read `{"field":"invoice_number","op":"eq","value":
           * "INV-00002"}` whatever was being written. Asked to publish a
           * landing page, the planner emitted `pages.publish` — correctly — and
           * the repair, shown an invoice, came back with a RENAME of a page
           * nobody had mentioned. A rejection that demonstrates the wrong shape
           * is how a near-miss becomes a confident miss; this is the third one
           * today.
           */
          const named = Array.isArray(entity.labelField)
            ? entity.labelField[0]
            : entity.labelField;
          const searchable = entity.searchableFields?.[0] ?? named;

          problems.push(
            `${path}: '${mutate.action}' needs a target — WHICH ${entity.key} to act on. ` +
              `Either target.id, a literal id you were actually given, or target.find ` +
              `describing it in the user's own words, e.g. ` +
              `{"find":{"where":[{"field":"${searchable}","op":"contains","value":"…"}]}}. ` +
              `Keep the action you chose: the target is what is missing, not the verb.`
          );
        }
      } else if (/^s\d+\./.test(id) || /\{|\$|rows/.test(id)) {
        // Asked to "delete all my contacts", the planner reached for
        // target.id = "s1.rows.id" — a reference to another step's output. There
        // is no such feature: fan-out (for_each) is not implemented, and a
        // fabricated reference would sail through confirmation and then fail, or
        // worse, match something unintended.
        //
        // Refusing here is what actually makes bulk deletion inexpressible,
        // rather than merely awkward.
        problems.push(
          `${path}: target.id must be a literal row id, not a reference to another step ` +
            `('${id}'). Applying an action to many rows at once is not supported — ` +
            `show the user the matching rows and let them choose one.`
        );
      } else if (
        action?.needsTarget !== false &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      ) {
        problems.push(
          `${path}: target.id '${id}' is not a row id. Use an id returned by a find step.`
        );
      }
    }

    // A described reference inside `data` gets the SAME scrutiny as any other
    // filter. Without this the planner emitted a redundant find step and then
    // pointed at it — {"contact_id":{"$find":{"where":[{"field":"id","op":"eq",
    // "value":{"$item":"s1.id"}}]}}} — and the unresolvable object reached the
    // database as the literal string "[object Object]". The filter belongs here
    // in the user's own terms ("first_name eq Ofir"), with no find step at all.
    for (const [key, value] of Object.entries(mutate.data ?? {})) {
      if (!value || typeof value !== 'object' || !('$find' in value)) continue;

      const field = entity.fields[key];
      if (field && !field.references) {
        problems.push(
          `${path}.data.${key}: only a reference field can be described with "$find". ` +
            `Give '${entity.key}.${key}' a literal value.`
        );
        continue;
      }



      const targetEntity = field?.references ? CATALOG.entities[field.references] : undefined;
      const described = (value as { $find?: { where?: Predicate[] } }).$find;
      const where = asArray<Predicate>(described?.where);

      if (where.length === 0) {
        problems.push(
          `${path}.data.${key}: "$find" has no filter, so it would match every ` +
            `${field?.references ?? 'row'}. Filter it by what the user actually said.`
        );
      }

      // The planner's instinct is to emit a find step and point this filter at
      // it — {"field":"id","op":"eq","value":{"$item":"s1.id"}}. The generic
      // errors that produced ("not a valid id", "$item may only be used in
      // for_each") describe the fault without naming the fix, and the repair pass
      // failed on both. Leading with the action is what converted the equivalent
      // case for relation filters, so the same applies here.
      if (referencesAnotherStep(where)) {
        problems.push(
          `${path}.data.${key}: DELETE the find step and describe the ` +
            `${field?.references ?? 'row'} directly here, using the words the user ` +
            `actually said — e.g. ` +
            `{"$find":{"where":[{"field":"first_name","op":"eq","value":"NAME"}]}}. ` +
            `This filter runs on its own; it cannot reference another step, and no ` +
            `separate find step is needed.`
        );
        continue;
      }

      if (targetEntity) {
        where.forEach((predicate, i) =>
          validatePredicate(
            targetEntity,
            predicate,
            `${path}.data.${key}.$find.where[${i}]`,
            problems
          )
        );
      }
    }

    // An action declaring PARAMETERS rather than columns carries a message or a
    // set of instructions in `data` — a subject, a weekday, a pair of times.
    // None is a field of anything, and checking them against the table reported
    // "unknown field 'business_profile.day'" for a perfectly formed request.
    //
    // The catalog build and the executor already make this exemption; this was
    // the third place that had to agree, and the one that actually blocked the
    // plan.
    if (action?.writesRow !== false) {
      for (const key of Object.keys(mutate.data ?? {})) {
        const field = entity.fields[key];
        if (!field) {
          problems.push(`${path}.data: unknown field '${entity.key}.${key}'.`);
        } else if (!field.writable) {
          problems.push(`${path}.data: field '${entity.key}.${key}' is not writable.`);
        }
      }
    }
  }

  if (step.op === 'for_each') {
    const fanOut = step as unknown as {
      over?: string;
      action?: string;
      params?: Record<string, unknown>;
      max?: number;
    };

    if (!fanOut.over) {
      problems.push(`${path}: for_each needs "over" — the id of an earlier find step.`);
    }

    const action = fanOut.action ? entity.actions?.[fanOut.action] : undefined;

    if (!fanOut.action) {
      problems.push(`${path}: for_each needs an "action".`);
    } else if (!action) {
      problems.push(
        `${path}: '${entity.key}' has no action '${fanOut.action}'. ` +
          `Available: ${Object.keys(entity.actions ?? {}).join(', ') || 'none'}.`
      );
    } else if (!action.allowBulk) {
      // The single most important check here. Bulk is opt-in per action, so a
      // destructive one can never be fanned out however the request is phrased.
      problems.push(
        `${path}: '${entity.key}.${fanOut.action}' cannot be applied to many rows. ` +
          `Show the user the matching rows and let them act on one.`
      );
    }

    // An {"$item":"…"} reference must name a real field, or the fan-out would
    // send to undefined for every row.
    for (const value of Object.values(fanOut.params ?? {})) {
      if (typeof value === 'object' && value !== null && '$item' in value) {
        const fieldKey = String((value as { $item: unknown }).$item);
        if (!entity.fields[fieldKey]) {
          problems.push(
            `${path}.params: {"$item":"${fieldKey}"} is not a field of '${entity.key}'.`
          );
        }
      }
    }
  }

  if (step.op === 'compute') {
    if (!step.agg?.fn) {
      problems.push(`${path}: compute step needs agg.fn.`);
    } else if (step.agg.fn !== 'count' && !step.agg.field) {
      problems.push(`${path}: agg '${step.agg.fn}' needs agg.field.`);
    }

    /*
     * Some fields are honest per row and ambiguous in a total.
     *
     * A payment's `amount` is what was charged — right on a row, and a trap to
     * sum, because the total means either what was billed or what was kept and
     * those differ by every refund. Rejected here rather than guessed, so the
     * planner names which total it wants and the answer says what it counted.
     */
    const aggregated = step.agg?.field ? entity.fields[step.agg.field] : undefined;

    if (step.agg?.fn && step.agg.fn !== 'count' && aggregated?.aggregateInstead?.length) {
      problems.push(
        `${path}: '${entity.key}.${step.agg.field}' cannot be aggregated — the total is ` +
          `ambiguous. Use ${aggregated.aggregateInstead.map((f) => `'${f}'`).join(' or ')} ` +
          `and say in the answer which one you counted.`
      );
    }

    // Normalisation lifts a misplaced `agg.where` when the step has none. If one
    // survives to here, the step had its OWN filter too — two different filters
    // for one query, and picking either would be a guess about which the user
    // meant.
    if (Array.isArray((step.agg as { where?: unknown[] } | undefined)?.where)) {
      problems.push(
        `${path}.agg: a filter belongs on the step, not inside "agg". This step ` +
          `already has its own "where" — move the conditions into it and remove ` +
          `"agg.where".`
      );
    }

    if (step.agg?.field && !entity.fields[step.agg.field]) {
      problems.push(`${path}.agg: unknown field '${entity.key}.${step.agg.field}'.`);
    }
    // Through the same parser the compiler uses. Validating `group_by` as a
    // plain field key here while the compiler read a grammar would let a plan
    // pass review and mean something else when it ran.
    const subjectProblem = countSubjectProblem(
      entity,
      (step as unknown as { id?: string }).id ?? `s${index + 1}`,
      step as { agg?: { fn?: string; field?: string; distinct?: boolean } },
      answerText
    );
    if (subjectProblem) problems.push(`${path}: ${subjectProblem}`);

    if (step.group_by) {
      const parsed = parseGroupBy(entity, step.group_by);
      /*
       * Grouping by a raw id shows the user a uuid.
       *
       * The prompt has always said not to, and asking was not enough: a
       * compound question grouped by `service_id`, so the group's key WAS the
       * uuid and the sentence read "the service with the most refund cases is
       * c700c2f0-1810-4ff5-9dbe-de78aa86345b". The renderer is not at fault —
       * it printed the label it was given, and the label was an id.
       *
       * Caught here because the fix is mechanical: a relation with the same
       * name minus `_id` groups by what the thing is CALLED, which is what the
       * question meant.
       */
      const groupedField =
        typeof step.group_by === 'string' ? entity.fields[step.group_by] : undefined;

      if (groupedField && (groupedField.type === 'uuid' || groupedField.references)) {
        const viaRelation = Object.entries(entity.relations ?? {}).find(
          ([, relation]) => relation.via?.column === groupedField.column
        );

        problems.push(
          `${path}.group_by: '${entity.key}.${step.group_by}' is an id, so every group would ` +
            `be named by a uuid the user cannot read.` +
            (viaRelation
              ? ` Group by the relation '${viaRelation[0]}' instead — it groups by what the ` +
                `thing is called.`
              : ` Group by a relation, or by a field that holds a name.`)
        );
      }

      if (parsed.problem) {
        problems.push(`${path}.group_by: ${parsed.problem}${inversionHint(entity, step.group_by)}`);
      }
    }
  }
}


/**
 * Refuse a count whose SENTENCE is about one thing and whose DATA is another.
 *
 * Asked "כמה לקוחות יש חשבוניות פתוחות", the planner counted invoices and wrote
 * "יש לך {s1.value} לקוחות" — two unpaid invoices from one person reported as two
 * clients. Nothing caught it: the plan typechecks, the filter is right, the
 * number is a real count of something. It is simply a count of the wrong noun.
 *
 * This is checkable without understanding language, because the catalog already
 * names every entity in all three: `contacts.labels.many.he` IS "לקוחות". So if
 * the sentence names another entity and never names the one being counted, the
 * two halves disagree and the number will be wrong.
 *
 * Deliberately narrow, because a false positive here blocks a correct plan:
 *   - only `count` — a sum of amounts is not a count of nouns
 *   - only when the queried entity is NOT named, so "2 invoices for 1 client"
 *     is left alone
 *   - only when the named entity is actually reachable, so there is a real
 *     alternative to point at
 *   - never when `distinct` already counts that thing, which is the other
 *     correct way to say it
 */
function countSubjectProblem(
  entity: ResolvedEntity,
  stepId: string,
  step: { agg?: { fn?: string; field?: string; distinct?: boolean } },
  answerText: string
): string | undefined {
  if (step.agg?.fn !== 'count' || !answerText) return undefined;

  // Labels AND aliases. Labels alone are not enough: `contacts` is labelled
  // "אנשי קשר" while every user calls them "לקוחות", so a labels-only match
  // could never fire for the one case this was written for.
  const names = (e: ResolvedEntity) =>
    [
      ...[e.labels.many, e.labels.one].flatMap((l) => [l.en, l.he, l.es]),
      ...(e.aliases ?? []),
    ].filter(Boolean) as string[];

  // WHAT THE NUMBER IS ATTACHED TO, not what the sentence mentions.
  //
  // "יש לך {s1.value} לקוחות עם חשבוניות פתוחות" names both nouns, and an
  // earlier version of this check saw "חשבוניות" and passed it. But the number
  // modifies the word that FOLLOWS it — in Hebrew, English and Spanish alike —
  // and that word is "לקוחות". So only the text after the placeholder is read.
  const placeholder = new RegExp(`\\{${stepId}\\.(value|count)\\}`).exec(answerText);
  if (!placeholder) return undefined;

  const after = answerText
    .slice(placeholder.index + placeholder[0].length)
    .toLowerCase();

  // The FIRST entity named after the number is the one being counted.
  let nearest: { entity: ResolvedEntity; at: number } | undefined;

  for (const candidate of [entity, ...Object.values(entity.relations ?? {})
    .filter((r) => r.cardinality === 'one' && r.via.side === 'local')
    .map((r) => CATALOG.entities[r.target])
    .filter(Boolean)]) {
    for (const name of names(candidate)) {
      const at = after.indexOf(name.toLowerCase());
      if (at !== -1 && (!nearest || at < nearest.at)) {
        nearest = { entity: candidate, at };
      }
    }
  }

  if (!nearest || nearest.entity.key === entity.key) return undefined;

  const relationKey = Object.entries(entity.relations ?? {}).find(
    ([, r]) => r.target === nearest!.entity.key
  )?.[0];

  // Already counting the distinct values of the field that identifies it —
  // which IS counting that thing, correctly.
  const distinctField = step.agg?.distinct ? entity.fields[step.agg.field ?? ''] : undefined;
  const relationColumn = relationKey ? entity.relations![relationKey].via.column : undefined;
  if (distinctField && distinctField.column === relationColumn) return undefined;

  return (
    `answer.text counts '${nearest.entity.key}' but the step counts '${entity.key}' rows. ` +
    `One ${nearest.entity.key} can have several ${entity.key}, so this reports the wrong ` +
    `number. Either query '${nearest.entity.key}' filtered by ` +
    `{"relation":"...","quantifier":"any"}, or count the distinct values that identify ` +
    `it: {"fn":"count","field":"${relationKey ?? 'contact'}_id","distinct":true}.`
  );
}

/**
 * Reject an answer sentence that asserts facts the model could not know.
 *
 * The model writes the sentence BEFORE any data is fetched, so a bare number in
 * it is necessarily invented. Placeholders are the only legitimate way to carry
 * data. This is the guardrail that makes "answer text lives in the plan" safe
 * enough to replace ~120 hand-written response templates.
 */
/**
 * A calendar date the user never gave a number for.
 *
 * "ביום רביעי" — on Wednesday — has no expressible date, so the planner used to
 * work one out itself and get it wrong: told it was Monday 7 September it
 * filtered on the 14th, which is a Monday; another run picked the 7th, which is
 * yesterday and not a Wednesday either. English resolved the weekday anchor
 * reliably; Hebrew reached for YYYY-MM-DD every time.
 *
 * The signal that separates the two cases needs no vocabulary, which is the
 * point — a per-language weekday table would be the first hardcoded word list
 * in a system built to avoid them, and every new language would then need one.
 *
 *   a day the user NUMBERED   "30 October", "‏30 באוקטובר", "on 3 March"   has a digit
 *   a day the user NAMED      "Wednesday", "ביום רביעי", "el miércoles"    has none
 *
 * So: an absolute date is only legitimate when the message carries a digit it
 * could have come from. The same technique `validateAnswer` already uses below
 * to catch an invented figure — compare against the user's own message rather
 * than banning digits outright.
 *
 * Fails toward permissive. An unrelated digit ("for בדיקה 1") lets an absolute
 * date through, which is a missed catch rather than a false rejection — and a
 * spelled-out "the thirtieth of October" costs one clarifying round trip, not a
 * wrong answer.
 */
/**
 * Problems worth one repair round, but not worth losing the answer over.
 *
 * A missing answer sentence is the case this exists for. Requiring one took
 * measured coverage from 69% to 81% — and pushed `valid` from 293/297 down to
 * 262, because a plan the model would not re-write became a hard failure. The
 * user then sees "I didn't quite follow that" where they used to see a bare
 * count: a different bad outcome, not an improvement.
 *
 * So the validator still says it, the repair round still acts on it, and if the
 * model will not comply the plan runs anyway and the renderer's fallback
 * carries the answer. Pressure without a cliff.
 *
 * Kept as a prefix match on the message rather than a separate return channel:
 * `validatePlan` has one contract — a list of strings — and four callers.
 */
const SOFT_PROBLEMS = [
  'answer.text is required.',
  'answer.text cites no step.',
  /*
   * SOFT, and the measurement is why.
   *
   * Made hard first. "Any invoices past their due date?" was planned as
   * `status neq "paid"`, refused three times, and the turn died — the user got
   * nothing where before they got a broader answer than ideal. A narrower
   * operator rule fixed that case, but the shape of the risk stays: this check
   * compares a plan against an utterance, and a comparison that cannot be
   * satisfied must not be able to cost the answer.
   *
   * So the repair round still acts on it, and a model that will not comply ships
   * the plan it had. Pressure without a cliff, exactly as the two above.
   *
   * The two entries this described — 'a declared grouping was bypassed.' and
   * 'a grouping was asked for and dropped.' — are still soft, for exactly that
   * reason, and they now arrive from the one table below rather than as literals
   * here. Both lists are derived from `ASK_CLASS_PREFIXES`, so the soft list and
   * the ask-instead list can no longer disagree about which classes those are:
   * a class soft but not askable would SHIP the plan it objects to, and a class
   * askable but not soft could never be reached.
   */
  ...askClassPrefixes(),
];

/**
 * Matched as a PREFIX, which is what keeps the two-read case hard.
 *
 * Both missing-sentence messages contain the words "answer.text is required",
 * but only one of them is safe to ship without. A one-read plan with no
 * sentence renders "contacts: 1" — thin, and still about the thing that was
 * asked. A two-read plan with no sentence renders ONE of the two numbers under
 * its own label, which is a confident answer to a question nobody asked; that
 * is the `מי חייב לי כסף וכמה` → `איש קשר: 1` failure, and an error is better
 * than it. The multi-read message opens with "this plan reads N things", so a
 * prefix match leaves it fatal on purpose.
 */
export function isSoftProblem(problem: string): boolean {
  return SOFT_PROBLEMS.some((prefix) => problem.startsWith(prefix));
}

/**
 * Soft problems whose right degradation is a QUESTION, not a thinner answer.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A THIRD CATEGORY
 *
 * The two categories were hard (refuse the turn) and soft (ship it anyway). Both
 * are wrong for a filter the user never asked for.
 *
 *   "show me invoices that are archived"  ->  status eq "cancelled"
 *                                         ->  "you have 1 invoices in the archive"
 *
 * `archived` is not a status this business has. Hard would kill the turn and give
 * the user nothing. Soft ships a real cancelled invoice under a label they are
 * about to act on, which is the worst of the three: confident, fluent and wrong.
 *
 * The planner has a third channel it is already allowed to use — `clarification`
 * — and for this class it is the honest one. The question the user gets back
 * names what could not be resolved, which is strictly more than either
 * alternative gives them.
 *
 * Only reached when every repair round has already failed to fix it. A model
 * that corrects itself never sees this path.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const ASK_INSTEAD_PROBLEMS = askClassPrefixes();

export function shouldAskInstead(problem: string): boolean {
  return ASK_INSTEAD_PROBLEMS.some((prefix) => problem.startsWith(prefix));
}

/**
 * Where an `analyse` step may appear, and how many.
 *
 * Last, because it speaks about results that do not exist until the steps
 * before it have run. At most one, because two sentences about the same figures
 * is two answers to one question.
 *
 * And never alone: interpretation needs something to interpret, and a plan that
 * is only an analyse step would send an empty payload to a model and get back a
 * sentence about nothing.
 */
/**
 * "Group these by something they cannot reach — try it from the other side."
 *
 * "Which service has the most refund cases" is a fair question with no direct
 * expression: `refunds` relates to `transaction` and `invoice`, the service
 * hangs off `transactions`, and relations are single-hop, so grouping refunds by
 * service is simply not available.
 *
 * It IS answerable by inverting the question — count transactions that have a
 * refund, grouped by service — and the planner has to think of that unaided,
 * which it will not do reliably. So the catalog is asked instead: is there an
 * entity that can see BOTH the thing being grouped and the thing being grouped
 * by? If there is, name it and the shape.
 *
 * Generic on purpose. Nothing here knows about refunds or services; it is a
 * search over declared relations, so a catalog change fixes the hint for free
 * and a new pair of entities gets the same help without anyone writing it.
 */
function inversionHint(entity: ResolvedEntity, groupBy: unknown): string {
  if (typeof groupBy !== 'string' || entity.relations?.[groupBy]) return '';

  /*
   * The entity's OWN relations first, in the order it declares them.
   *
   * A plain scan of the catalog picks whoever comes first alphabetically, which
   * offered `invoices` for a refund when `refunds.transaction` is the path the
   * data actually takes — a refund attaches to a transaction, and the invoice is
   * a step further out. Following the declared relations keeps the suggestion on
   * the join the schema itself describes.
   */
  const ownTargets = Object.values(entity.relations ?? {}).map((relation) => relation.target);
  const ordered = [
    ...ownTargets,
    ...Object.keys(CATALOG.entities).filter((key) => !ownTargets.includes(key)),
  ];

  for (const key of ordered) {
    if (key === entity.key) continue;
    const candidate = CATALOG.entities[key];
    if (!candidate) continue;

    const reachesTarget = Boolean(candidate.relations?.[groupBy]);
    const reachesUs = Object.values(candidate.relations ?? {}).some(
      (relation) => relation.target === entity.key
    );

    if (reachesTarget && reachesUs) {
      return (
        ` '${entity.key}' cannot reach '${groupBy}', but '${key}' can see both — ` +
        `ask it instead: {"op":"compute","entity":"${key}","group_by":"${groupBy}",` +
        `"where":[{"relation":"${entity.key}","quantifier":"any"}]}.`
      );
    }
  }

  return '';
}

function validateAnalyseStep(plan: Plan, problems: string[]): void {
  const indexes = plan.steps
    .map((step, index) => ((step as { op?: string }).op === 'analyse' ? index : -1))
    .filter((index) => index >= 0);

  if (indexes.length === 0) return;

  if (indexes.length > 1) {
    problems.push(
      `a plan may hold at most one "analyse" step; this one has ${indexes.length}. ` +
        `One question gets one answer.`
    );
  }

  if (indexes[indexes.length - 1] !== plan.steps.length - 1) {
    problems.push(
      `the "analyse" step must be LAST — it describes what the other steps found, ` +
        `so it cannot run before them.`
    );
  }

  if (plan.steps.length === 1) {
    problems.push(
      `an "analyse" step needs something to analyse. Add the find or compute steps ` +
        `whose figures the answer is about.`
    );
  }
}

/**
 * A declared semantic term may not be bypassed with a literal nobody said.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS TESTING, AND WHY IT IS ONE FIELD-SHAPED RULE RATHER THAN PROSE
 *
 * Asked "¿qué facturas están sin pagar?" the planner emitted
 * `status eq "overdue"`. Every existing check passed it: `overdue` IS a stored
 * value. But `unpaid` is declared as `['sent','overdue']`, so the answer silently
 * omitted every invoice that was sent and not yet late — a wrong figure about
 * money owed, produced confidently.
 *
 * The rule the planner already has, in prose, is "if it shows semantic terms you
 * MUST filter with {$semantic}". Measured twice this session: prose does not
 * carry this class. A rule naming a bug with its own example scored 0/3, and
 * typing the schema to forbid a wrong shape moved the repair rate from 45% to
 * 58%. What DOES work is a closed vocabulary the model picks from — `entity`,
 * `action` and `op` are enums and are almost always right.
 *
 * So this converts one prose rule into a check that names the term to use. It
 * does not forbid the literal: "show me overdue invoices" is a real request and
 * `overdue` is the right filter for it. It forbids the literal when the user did
 * not say it, which is exactly the case where the declared grouping was meant.
 *
 * SCOPE. Only fields that DECLARE semanticTerms, because only there has the
 * catalog said what the sanctioned grouping is. A field with no declared terms
 * has no better answer to offer, and refusing its literals would be refusing the
 * only vocabulary available.
 *
 * NOT `isGroundedIn`. That helper is the obvious candidate and it is wrong here:
 * it is a substring test, so "paid" is "grounded in" "unpaid invoices" — the
 * precise false positive this exists to catch — and its echo guard reports a
 * one-word utterance that IS the label as ungrounded. Token-prefix matching
 * instead, which handles "vencidas" for label "vencida" while still refusing
 * "paid" for "unpaid".
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * Every field predicate in a `where`, however it is nested.
 *
 * `and` / `or` / `not` group predicates, and a relation predicate carries its own
 * inner `where` about a DIFFERENT entity — so that one is not followed here, or a
 * contact's status would be checked against an invoice's field list.
 */
function flattenWhere(where: unknown[] | undefined): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  const walk = (list: unknown[] | undefined) => {
    for (const item of list ?? []) {
      if (typeof item !== 'object' || item === null) continue;
      const node = item as Record<string, unknown>;

      if (Array.isArray(node.and)) walk(node.and);
      else if (Array.isArray(node.or)) walk(node.or);
      else if (node.not) walk([node.not]);
      else if (typeof node.relation === 'string') continue;
      else out.push(node);
    }
  };

  walk(where);
  return out;
}

function saidIt(utterance: string, word: string): boolean {
  const normalise = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const needle = normalise(word);
  if (!needle) return false;

  /*
   * A LABEL OF TWO OR MORE WORDS IS A PHRASE, AND A TOKEN TEST CANNOT MATCH IT.
   *
   * The token loop below asks whether any single word of the utterance STARTS
   * WITH the needle, so a needle containing a space can never match anything:
   * the answer is always false, however plainly the user said it. Counted over
   * the catalog, 142 label strings across the three languages contain a space
   * once normalised — "partly refunded", "came back and booked",
   * "נשלחה וממתינה לתשובה". Every one of them is an owner naming their own
   * status in their own words, and every one of them would be reported as not
   * said.
   *
   * That direction is the expensive one. These checks fire when a value was NOT
   * said, so a failed match is a question about a word the owner used, and the
   * first time an owner meets this feature is the worst possible moment to be
   * asked something they just answered. A missed catch costs one wrong answer we
   * already live with; a false ask costs their trust in the feature.
   *
   * So: a multi-word needle is tested as a phrase. The single-word path below is
   * untouched, which is what keeps "paid" refused for "unpaid invoices".
   */
  if (needle.includes(' ')) return saidThePhrase(normalise(utterance), needle, saidIt);

  /*
   * PREFIX, not substring, and not equality.
   *
   * Equality refuses "facturas vencidas" for the label "vencida", which is the
   * user naming the status correctly in their own language. Substring accepts
   * "paid" inside "unpaid", which is the bug. A token that STARTS with the word
   * is the reading that gets both right.
   *
   * One leading Hebrew particle is dropped because it attaches to the word
   * rather than standing apart: "באיחור" is "in delay", and a user may write
   * "שבאיחור". Same rule the row resolver follows for "לאופיר".
   */
  return normalise(utterance)
    .split(' ')
    .some((token) => {
      if (token.startsWith(needle)) return true;
      const bare = /^[להבוש]/.test(token) ? token.slice(1) : '';
      if (bare.length > 1 && bare.startsWith(needle)) return true;
      return saidItInHebrew(token, needle);
    });
}

/**
 * A multi-word label: every word of it, by the same rule one word uses.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT A SUBSTRING TEST, AND NOT A CONTIGUOUS ONE EITHER.
 *
 * A raw `includes` is `isGroundedIn`'s mechanism, which the block above explains
 * is the wrong test: it accepts "partly refunded" inside a longer word. But
 * requiring the phrase CONTIGUOUSLY, at word boundaries, refuses every inflected
 * form of it — and a multi-word label is inflected on whichever word carries the
 * inflection. Three measured by the guard that asserts the inverse of this file:
 *
 *   en  "partly refunded"        said as  "partly refundeds"
 *   he  "הוחזרה חלקית"           said as  "שהוחזרה חלקית"
 *   es  "reembolsada en parte"   said as  "reembolsada en partes"
 *
 * All three are the owner naming their own status, and a contiguous test calls
 * all three unsaid — which is a question about a word they just used.
 *
 * So a phrase is said when EVERY word of it is said, each by the single-word
 * rule, which already understands a suffix added, a Hebrew clitic and a Hebrew
 * inflection. Adjacency is not required, which is permissive in the one
 * direction this family must fail in: it can suppress a question, never raise
 * one. "xpartly refundedy" is still refused, because no token matches "partly".
 *
 * Negation is NOT handled, here or in the token path: "not partly refunded" says
 * both words, and "לא שולמה" is two tokens. A missed catch costs one wrong
 * answer we already live with; a false ask costs the owner's trust.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function saidThePhrase(
  haystack: string,
  needle: string,
  oneWord: (utterance: string, word: string) => boolean
): boolean {
  return needle.split(' ').every((word) => word.length === 0 || oneWord(haystack, word));
}

/** Hebrew script. Nothing else takes the path below. */
const HEBREW_SCRIPT = /[֐-׿]/;

/**
 * Clitics that attach to the front of a Hebrew word rather than standing apart.
 *
 * ו and, ה the, ב in, ל to, מ from, כ as. Two may stack — "המבוטלות" is ה + מ +
 * the word — which is why the loop below strips up to two.
 */
const HEBREW_CLITICS = /^[והבלמכש]/;

/**
 * Did the owner say this word, in Hebrew, in a form Hebrew actually uses?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MEASURED, AND IT WAS INTERROGATING HEBREW OWNERS ABOUT THEIR OWN WORDS.
 *
 * The catalog's Hebrew enum labels are finite verb forms agreeing with a
 * singular feminine noun: sent is "נשלחה", paid is "שולמה", cancelled is
 * "בוטלה", urgent is "דחופה". An owner asking about several invoices writes the
 * plural or the adjectival form — "מבוטלות", "שבוטלו", "ששולמו", "שנשלחו" — and
 * an owner asking about one task writes "דחוף". Every one of those is the owner
 * naming the status correctly, and six measured sentences with correct filters
 * all produced a question, because:
 *
 *   a prefix test cannot bridge an inflection that changes the FINAL letter;
 *   only one clitic was stripped, and only from [להבוש], so מ and כ were not
 *     recognised and two stacked clitics were not either.
 *
 * Every verbatim label matched, which is exactly why the guards passed while
 * nothing an owner would type did.
 *
 * SO: strip up to two clitics, then accept when the shared prefix is at least
 * one character short of the whole needle. That is a transformation of the
 * script, not a vocabulary — nothing here lists a word, and a new label or a new
 * language works the day it lands.
 *
 * WHY IT STILL REFUSES THE INVERSION. "paid" against "unpaid" fails on a shared
 * prefix of ZERO, not on a suffix one letter different, so the rule cannot
 * accept it. The Hebrew equivalent is the same shape: "שולמה" against "לא
 * שולמה" is two tokens, and the negation is a separate word.
 *
 * Latin script never reaches here, so the Latin path is byte-identical.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function saidItInHebrew(token: string, needle: string): boolean {
  // Short needles would match far too much at one character of slack.
  if (needle.length < 3) return false;
  if (!HEBREW_SCRIPT.test(needle) || !HEBREW_SCRIPT.test(token)) return false;

  const required = needle.length - 1;
  let form = token;

  for (let stripped = 0; stripped <= 2; stripped++) {
    if (form.length >= required && sharedPrefixLength(form, needle) >= required) return true;
    if (!HEBREW_CLITICS.test(form) || form.length <= 2) break;
    form = form.slice(1);
  }

  return false;
}

function sharedPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let shared = 0;
  while (shared < limit && a[shared] === b[shared]) shared++;
  return shared;
}

/**
 * A question that ASKED for a grouping and got no filter at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE OTHER HALF OF THE BYPASS CHECK, AND THE MORE DANGEROUS ONE
 *
 *   "how much money am I owed in total?"  ->  sum(total) over invoices, where []
 *
 * Every invoice ever raised, paid and cancelled and refunded included, reported
 * as what the business is owed. The bypass check next door cannot see it: there
 * is no wrong literal to object to. The filter is simply absent, and an absent
 * filter looks like a plan about everything, which is sometimes exactly right.
 *
 * What distinguishes the two is the QUESTION, so the question is what this reads.
 * A field may declare cue words for a term (`semanticTermCues`), and those words
 * never reach the prompt — they exist only here. If the user used one and the
 * plan carries no predicate on that field, the grouping was asked for and
 * dropped.
 *
 * SOFT, for the reason the bypass check is: this compares a plan against an
 * utterance, and a comparison that cannot be satisfied must never cost the
 * answer. The repair round acts on it; a model that will not comply ships what
 * it had.
 *
 * Only `find` and `compute`. A write names its row by target, and a fan-out has
 * its own guard.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * The cue words for this field's declared terms, declared and derived.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Only ONE field in the catalog declares cues (`invoices.status`, for `unpaid`),
 * and those are in all three languages. For the other seven fields that declare
 * terms, nothing could be asked-for-and-dropped, because this check had no words
 * to read — so "how much am I owed" was caught and the same shape on any other
 * entity was not.
 *
 * DERIVED FROM THE CATALOG, never written by hand, and only where naming a value
 * unambiguously names the term: a term with exactly ONE member value. For
 * `bookings.status`, `upcoming` is `['confirmed']`, so an owner who says
 * "מאושרות" has asked for `upcoming` and nothing else. A term with two members
 * is deliberately left alone: `unpaid` is `['sent','overdue']`, and an owner who
 * says "sent" has asked about sent invoices, not about everything unpaid, so
 * generating cues from both labels would claim they asked for a grouping they
 * did not. That half of the generated-cues idea is the half that would have
 * produced false repairs.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function cuesFor(field: FieldDef): Record<string, string[]> | undefined {
  const declared = field.semanticTermCues;
  const terms = Object.entries(field.semanticTerms ?? {});
  if (!declared && terms.length === 0) return undefined;

  const derived: Record<string, string[]> = {};

  for (const [term, values] of terms) {
    if (values.length !== 1) continue;

    const labels = Object.values(
      (field.enumLabels?.[values[0]] ?? {}) as Record<string, string>
    ).filter((label) => typeof label === 'string' && label.trim().length > 0);

    if (labels.length > 0) derived[term] = labels;
  }

  if (Object.keys(derived).length === 0) return declared;

  // Declared wins: a hand-written cue list was chosen deliberately.
  return { ...derived, ...(declared ?? {}) };
}

function validateAskedGroupingNotDropped(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[],
  userMessage?: string
): void {
  if (userMessage === undefined) return;

  const said = (word: string) => saidIt(userMessage, word);

  plan.steps.forEach((step, index) => {
    const op = (step as { op?: string }).op;
    if (op !== 'find' && op !== 'compute') return;

    const entityKey = (step as { entity?: string }).entity;
    const entity = entityKey ? CATALOG.entities[entityKey] : undefined;
    if (!entity) return;

    const filtered = new Set(
      flattenWhere((step as { where?: unknown[] }).where)
        .map((p) => p.field)
        .filter((f): f is string => typeof f === 'string')
    );

    for (const [fieldKey, field] of Object.entries(entity.fields)) {
      if (filtered.has(fieldKey)) continue;

      const cues = cuesFor(field);
      if (!cues) continue;

      for (const [term, words] of Object.entries(cues)) {
        const cue = words.find(said);
        if (!cue) continue;

        const problem =
          `a grouping was asked for and dropped. steps[${index}]: the request asks about ` +
          `'${term}', but nothing filters '${entity.key}.${fieldKey}' — so this covers every ` +
          `${entity.key} regardless. Add {"field":"${fieldKey}","op":"eq","value":` +
          `{"$semantic":"${term}"}}.`;

        problems.push(problem);
        asks.push({
          askClass: 'dropped_grouping',
          entity: entity.key,
          field: fieldKey,
          // The cue they actually typed, so the question can use their word.
          saidWord: cue,
          term,
          problem,
        });
        break; // one term per field is enough to say
      }
    }
  });
}

function validateSemanticTermNotBypassed(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[],
  userMessage?: string
): void {
  // Nothing to compare against — the eval harness, a saved plan being
  // re-validated, or a tapped alternative. All three are legitimate callers and
  // none of them is a turn the user just typed.
  if (userMessage === undefined) return;

  plan.steps.forEach((step, index) => {
    const entityKey = (step as { entity?: string }).entity;
    const entity = entityKey ? CATALOG.entities[entityKey] : undefined;
    if (!entity) return;

    const predicates = flattenWhere((step as { where?: unknown[] }).where);

    for (const predicate of predicates) {
      const fieldKey = predicate.field;
      if (typeof fieldKey !== 'string') continue;

      const field = entity.fields[fieldKey];
      const terms = Object.keys(field?.semanticTerms ?? {});
      if (!field || terms.length === 0) continue;

      const literals = (Array.isArray(predicate.value) ? predicate.value : [predicate.value]).filter(
        (v): v is string => typeof v === 'string'
      );

      /*
       * POSITIVE membership only.
       *
       * `status neq "paid"` is not picking one value instead of the grouping, it
       * is excluding one — a different and often legitimate intent. Asked "any
       * invoices past their due date?" the planner wrote exactly that, and
       * refusing it exhausted the repair rounds and killed the turn: the user got
       * nothing instead of a slightly broader answer than ideal.
       */
      const op = typeof predicate.op === 'string' ? predicate.op : 'eq';
      if (op !== 'eq' && op !== 'in') continue;

      for (const literal of literals) {
        if (!field.enumValues?.includes(literal)) continue; // handled elsewhere

        // The stored value, or its label in any language the catalog carries —
        // a Hebrew user naming a status correctly must not be refused, and
        // input validation has never consulted enumLabels before.
        const labels = Object.values(field.enumLabels?.[literal] ?? {});
        if ([literal, ...labels].some((word) => saidIt(userMessage, word))) continue;

        const problem =
          `a declared grouping was bypassed. steps[${index}]: '${entity.key}.${fieldKey}' is ` +
          `filtered to "${literal}", which the request never mentions. This field declares ` +
          `${terms.map((t) => `{"$semantic":"${t}"}`).join(' ')} for exactly this — picking one ` +
          `stored value instead silently drops the others. Use the term, or filter by a value ` +
          `the user actually named.`;

        problems.push(problem);
        asks.push({
          askClass: 'ungrounded_filter_value',
          entity: entity.key,
          field: fieldKey,
          guessed: literal,
          problem,
        });
      }
    }
  });
}

/**
 * ═════════════════════════════════════════════════════════════════════════════
 * A MONEY TOTAL PRESENTED AS OWED, AND WHY IT NEEDS ITS OWN TWO CHECKS
 *
 * Measured on the owner's live account, 2026-12-10. Asked "how much Tal Omer owe
 * me in total" the chat answered "$1,089.04", which against the database is the
 * sum of every invoice whose status is not `paid`, to the cent:
 *
 *   genuinely unpaid (4 overdue invoices)                            534.04
 *   refunded, partially refunded and cancelled invoices              555.00
 *   ------------------------------------------------------------- ---------
 *   reported as owed                                               1,089.04
 *
 * So it counted as debt $165 of fully refunded invoices, $350 of partially
 * refunded ones AT FULL FACE VALUE (INV-00008 was $70 with $35 given back and
 * contributed $70), and a $40 cancelled invoice. It also OMITTED $352.04 of
 * pending plan periods that have never been invoiced. The defensible figure is
 * 886.08. Two errors in opposite directions, which is why the total looked
 * plausible, and why neither half of it would have been noticed from the answer.
 *
 * NOTHING OBJECTED, AND THE CHECK THAT SHOULD HAVE IS RIGHT NOT TO.
 * `validateSemanticTermNotBypassed` above reads POSITIVE membership only, and
 * its comment records what happened when it did not: refusing `status neq
 * "paid"` for "any invoices past their due date?" exhausted the repair rounds
 * and killed the turn, so the owner got nothing instead of a slightly broad
 * answer. That reasoning is sound and is deliberately left intact.
 *
 * THE DISTINCTION THESE TWO CHECKS ARE BUILT ON. For a LIST, a slightly broad
 * set is tolerable — a few extra rows on screen, under a heading the owner can
 * read. For a TOTAL it is a wrong number: a refunded invoice summed into "what
 * you are owed" reports money that is not owed, and there is nothing on screen
 * to notice it by. So the trigger is a MONEY AGGREGATE, not a filter shape, and
 * `find` keeps today's behaviour untouched.
 *
 * HARD, NOT ASKABLE, AND THAT IS THE CHOICE. Neither problem appears in
 * `ASK_CLASS_PREFIXES`, so both are fatal if three attempts cannot repair them.
 * The owner said "owe" plainly: there is no question to ask, only a plan to fix,
 * and both messages name the exact predicate to write. Where a failed turn is
 * normally the worse outcome, here it is not — "I didn't quite follow that"
 * costs a retry, and $1,089.04 costs the owner's belief in every figure this
 * product has ever shown them. Both messages open `steps[N]:`, which the ask
 * table's own guard forbids as a prefix, so they cannot be softened by accident.
 *
 * EVERYTHING BELOW READS THE CATALOG. No entity, status, term or cue word is
 * named in this file. The declarations these checks run on already existed and
 * already carry their reasoning: `invoices.status.semanticTerms.unpaid` (which
 * "deliberately excludes `refunded` AND `partially_refunded`"), its
 * `semanticTermCues`, `installments.status.semanticTerms.unpaid` ("the same
 * business rule as on invoices"), and `contacts.owes_money`, whose `expand`
 * declares BOTH routes as data after "who owes me money?" answered "0 contacts"
 * for a business whose client was two ₪333 periods behind.
 * ═════════════════════════════════════════════════════════════════════════════
 */

/**
 * The aggregate functions that ASSEMBLE a figure out of a set of rows.
 *
 * `min` and `max` are deliberately absent: they pick one row's value, so a
 * broader set changes which row wins rather than inventing money that nobody
 * owes. `count` is absent for the same reason — it is a number of rows, not an
 * amount — and a count that is slightly broad is the tolerable case this whole
 * design turns on.
 */
const MONEY_TOTAL_FNS: ReadonlySet<string> = new Set(['sum', 'avg']);

interface MoneyTotal {
  /** Whose rows are reduced — the relation's TARGET when the step uses `over`. */
  entity: ResolvedEntity;
  fieldKey: string;
  field: FieldDef;
}

/**
 * This step totals money, or it does not.
 *
 * `over` aggregates the rows on the far side of a relation, and the compiler
 * resolves `agg.field` against THAT entity (see `computeOverRelation`), so the
 * same resolution happens here — a check that read the parent would be asking a
 * different question from the one that will run.
 *
 * The money test is the compiler's own (`format === 'money' || type ===
 * 'money'`), the one it uses to decide a figure needs a currency beside it. An
 * unknown or non-money `agg.field` returns undefined and both checks stay
 * silent: `validateStep` already objects to the former, and the latter is not a
 * sum of money at all.
 */
function moneyTotal(step: unknown): MoneyTotal | undefined {
  const s = step as {
    op?: string;
    entity?: string;
    over?: string;
    agg?: { fn?: string; field?: string };
  };

  if (s.op !== 'compute') return undefined;
  if (!s.agg?.fn || !MONEY_TOTAL_FNS.has(s.agg.fn) || !s.agg.field) return undefined;

  const named = s.entity ? CATALOG.entities[s.entity] : undefined;
  if (!named) return undefined;

  const entity = s.over
    ? CATALOG.entities[named.relations?.[s.over]?.target ?? '']
    : named;
  if (!entity) return undefined;

  const field = entity.fields[s.agg.field];
  if (!field || (field.type !== 'money' && field.format !== 'money')) return undefined;

  return { entity, fieldKey: s.agg.field, field };
}

/**
 * Every cue word for a declared term, pooled by TERM NAME across the catalog.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY POOLED, WHEN `cuesFor` IS ALREADY PER-FIELD.
 *
 * `unpaid` is declared on `invoices.status` AND on `installments.status`, which
 * records it as "the same business rule as on invoices". Only the first of the
 * two declares cue words.
 *
 * Read per-field, the second check below would invite a plan step over
 * installments that the first check cannot see — so the model could satisfy one
 * instruction by writing `status neq "paid"` over plan periods and report
 * cancelled ones as owed: the measured bug, reproduced on the other route, by
 * our own repair message. Pooling by term name closes that, and it has exactly
 * one effect in today's catalog, because exactly one field declares cues.
 *
 * Only DECLARED cues are pooled. The derived ones `cuesFor` builds come from a
 * field's own `enumLabels`, which are about that field's values and belong to
 * nobody else.
 * ─────────────────────────────────────────────────────────────────────────────
 */
let pooledCuesByTerm: Map<string, string[]> | undefined;

function termCues(field: FieldDef, term: string): string[] {
  if (!pooledCuesByTerm) {
    pooledCuesByTerm = new Map();
    for (const entity of Object.values(CATALOG.entities)) {
      for (const candidate of Object.values(entity.fields)) {
        for (const [declared, words] of Object.entries(candidate.semanticTermCues ?? {})) {
          pooledCuesByTerm.set(declared, [
            ...(pooledCuesByTerm.get(declared) ?? []),
            ...words,
          ]);
        }
      }
    }
  }

  return [...(cuesFor(field)?.[term] ?? []), ...(pooledCuesByTerm.get(term) ?? [])];
}

/** The cue the owner actually typed for this term, so a message can quote it. */
function saidCueFor(field: FieldDef, term: string, userMessage: string): string | undefined {
  return termCues(field, term).find((word) => saidIt(userMessage, word));
}

/**
 * Every stored value a predicate value NAMES, declared terms expanded.
 *
 * undefined means "not readable as a set of this field's values" — an unknown
 * literal (another check owns that), an unknown term (likewise), or a number or
 * date where an enum was expected. Never treated as "no values".
 */
function enumMembersOf(field: FieldDef, value: unknown): Set<string> | undefined {
  const out = new Set<string>();

  for (const member of Array.isArray(value) ? value : [value]) {
    if (isSemanticValue(member)) {
      const resolved = field.semanticTerms?.[String(member.$semantic).toLowerCase()];
      if (!resolved) return undefined;
      for (const stored of resolved) out.add(stored);
      continue;
    }

    if (typeof member !== 'string') return undefined;
    if (!field.enumValues?.includes(member)) return undefined;
    out.add(member);
  }

  return out.size > 0 ? out : undefined;
}

/**
 * Which of a field's values these predicates leave selectable.
 *
 * `where` is a conjunction, so each predicate narrows the set: positive
 * membership intersects, negative membership subtracts. undefined means the set
 * cannot be read off the plan — a comparison, a null test, or a value that is
 * not a set of this field's values — and the checks below say NOTHING in that
 * case. Objecting to a shape we cannot see is how the first attempt at this
 * class ended up refusing correct plans until the turn died.
 */
function selectedEnumValues(
  field: FieldDef,
  predicates: Array<Record<string, unknown>>
): Set<string> | undefined {
  if (!field.enumValues?.length) return undefined;

  let selected = new Set(field.enumValues);

  for (const predicate of predicates) {
    const op = typeof predicate.op === 'string' ? predicate.op : 'eq';
    const members = enumMembersOf(field, predicate.value);
    if (!members) return undefined;

    if (op === 'eq' || op === 'in') {
      selected = new Set([...selected].filter((value) => members.has(value)));
    } else if (op === 'neq' || op === 'not_in') {
      selected = new Set([...selected].filter((value) => !members.has(value)));
    } else {
      return undefined;
    }
  }

  return selected;
}

const sameValues = (a: Set<string>, b: readonly string[]): boolean =>
  a.size === new Set(b).size && b.every((value) => a.has(value));

/**
 * The owner's own words for one stored value — the value itself, or its label in
 * any language the catalog carries.
 *
 * The same test `validateSemanticTermNotBypassed` uses, and for the same reason:
 * a Hebrew speaker naming a status correctly must not be refused.
 */
function saidThisValue(field: FieldDef, value: string, userMessage: string): boolean {
  const labels = Object.values(field.enumLabels?.[value] ?? {});
  return [value, ...labels].some((word) => typeof word === 'string' && saidIt(userMessage, word));
}

/**
 * A money total whose row set is not the one the catalog declares.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `status neq "paid"` over seven values selects six; `unpaid` is two. For a list
 * that is four extra rows; for a sum it is $555.00 of refunded and cancelled
 * money reported as debt.
 *
 * WHAT IT LEAVES ALONE, each for a reason that was paid for once already:
 *
 *   a `find`                      broad is tolerable in a list, and refusing
 *                                 `neq "paid"` there killed the due-date turn
 *   no cue in the message         "how much have I invoiced in total" is
 *                                 genuinely about every invoice
 *   no predicate on the field     that is `validateAskedGroupingNotDropped`,
 *                                 which asks rather than refuses
 *   a set we cannot read          a comparison or null test on the field; see
 *                                 `selectedEnumValues`
 *   a subset the owner NAMED      "how much of what he owes is overdue" is a
 *                                 narrower question they asked for — positive
 *                                 operators only, because the word beside a
 *                                 negative operator names the EXCLUDED value,
 *                                 and "what he owes that isn't paid" is the
 *                                 measured bug phrased as a request
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateMoneyTotalSelectsDeclaredSet(
  plan: Plan,
  problems: string[],
  userMessage?: string
): void {
  for (const finding of bypassedMoneyTotals(plan, userMessage)) {
    problems.push(bypassedMoneyTotalProblem(finding));
  }
}

/** One money total whose row set is not the one the catalog declares. */
interface BypassedMoneyTotal {
  index: number;
  step: unknown;
  money: MoneyTotal;
  fieldKey: string;
  field: FieldDef;
  /** The declared term the rows were supposed to be. */
  term: string;
  /** What that term stands for. */
  members: readonly string[];
  /** What the plan's filter selects instead. */
  selected: Set<string>;
  /** The cue the owner typed, quoted back in the message. */
  cue: string;
  /** The predicates on this field, as they appear in the step's own `where`. */
  onField: Array<Record<string, unknown>>;
}

/**
 * The finding, separated from the sentence about it.
 *
 * One condition, two consumers: the check below turns each finding into the
 * problem the repair round reads, and `groundMoneyTotalsInDeclaredTerms` applies
 * the substitution that problem prescribes. They cannot disagree about when a
 * total is wrong, which matters because the second one EDITS A PLAN: a grounding
 * pass that fired where the validator would not have objected would be changing
 * a plan that was right.
 */
function bypassedMoneyTotals(plan: Plan, userMessage?: string): BypassedMoneyTotal[] {
  if (userMessage === undefined) return [];

  const findings: BypassedMoneyTotal[] = [];

  plan.steps.forEach((step, index) => {
    const money = moneyTotal(step);
    if (!money) return;

    const predicates = flattenWhere((step as { where?: unknown[] }).where);

    for (const [fieldKey, field] of Object.entries(money.entity.fields)) {
      const terms = Object.entries(field.semanticTerms ?? {});
      if (terms.length === 0) continue;

      const onField = predicates.filter((predicate) => predicate.field === fieldKey);
      if (onField.length === 0) continue;

      for (const [term, members] of terms) {
        const cue = saidCueFor(field, term, userMessage);
        if (!cue) continue;

        const selected = selectedEnumValues(field, onField);
        if (!selected) break;
        if (sameValues(selected, members)) break;

        const positiveOnly = onField.every((predicate) => {
          const op = typeof predicate.op === 'string' ? predicate.op : 'eq';
          return op === 'eq' || op === 'in';
        });

        if (positiveOnly && [...selected].every((v) => saidThisValue(field, v, userMessage))) {
          break;
        }

        findings.push({
          index,
          step,
          money,
          fieldKey,
          field,
          term,
          members,
          selected,
          cue,
          onField,
        });
        break; // One term per field is enough to say.
      }
    }
  });

  return findings;
}

/** The message, verbatim as it was before the finding was extracted. */
function bypassedMoneyTotalProblem(finding: BypassedMoneyTotal): string {
  const { index, money, fieldKey, term, members, selected, cue } = finding;

  const extra = [...selected].filter((value) => !members.includes(value));
  const missing = members.filter((value) => !selected.has(value));

  return (
    `steps[${index}]: a money total over a set the catalog does not declare. This sums ` +
    `'${money.entity.key}.${money.fieldKey}' and the request says "${cue}", so the rows ` +
    `have to be EXACTLY what '${money.entity.key}.${fieldKey}' declares as '${term}' ` +
    `(${members.join(', ')}). This filter selects ${[...selected].join(', ') || 'nothing'}` +
    (extra.length ? ` — ${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not '${term}'` : '') +
    (missing.length ? `, and omits ${missing.join(', ')}` : '') +
    `. A total built from the wrong rows is a wrong figure about money, not a slightly ` +
    `broad list: replace the '${fieldKey}' filter with {"field":"${fieldKey}","op":"eq",` +
    `"value":{"$semantic":"${term}"}}. (A "find" may be broader than the term; a total ` +
    `may not.)`
  );
}

/**
 * ═════════════════════════════════════════════════════════════════════════════
 * APPLY THE REPAIR OUR OWN MESSAGE PRESCRIBES, INSTEAD OF ASKING FOR IT.
 *
 * `כמה כסף חייבים לי בסך הכל?` — "how much am I owed in total?" — died 3 runs
 * of 3 on 2026-12-10 where the English twin answered. The records show the
 * attempts being spent, not wasted on nothing:
 *
 *   attempt 0  sum(invoices.amount) over a status set that is not `unpaid`
 *   attempt 1  adds the second declared route, and writes
 *              `installments.status eq "pending"` on it
 *   attempt 2  out of attempts
 *
 * The repair had understood the hard part — the route objection was obeyed,
 * which is the frame fix from last round working — and then named one stored
 * value where the term was wanted. That trips `validateSemanticTermNotBypassed`
 * (soft) AND the check above (hard) on the same predicate, and one hard problem
 * on the last attempt is a dead end rather than a question.
 *
 * So the attempts were going on a substitution that has exactly ONE legal
 * answer, which our own problem string states outright: "replace the 'status'
 * filter with {"field":"status","op":"eq","value":{"$semantic":"TERM"}}". When a
 * repair message can name the fix completely, asking a model to retype it is a
 * round trip that can fail. `anchorizeInventedDates` settled this argument once
 * already, for dates: "the date is start_of_month on today's clock, which is a
 * fact rather than an opinion, so we substitute it and spend the repairs on
 * problems we cannot solve ourselves."
 *
 * GATED BY THE CHECK ITSELF, so this can only ever fire where the alternative is
 * a hard refusal — a money aggregate, a cue the owner typed, a readable set that
 * differs from the term's, and none of the selected values named by the owner.
 * A `find` is untouched, and so is every total about a set nobody called owed.
 *
 * ONE CONDITION THE CHECK DOES NOT NEED: every predicate on the field must sit
 * at the TOP LEVEL of `where`. Under `and`/`or`/`not` the substitution would
 * change what the plan means — a term inside a negation is the measured bug
 * inverted — so those are left to the repair round exactly as today.
 *
 * Nothing here names an entity, a status or a term. It reads the same catalog
 * declarations the check does.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * @returns how many filters were grounded, for logging.
 */
export function groundMoneyTotalsInDeclaredTerms(plan: Plan, userMessage?: string): number {
  let grounded = 0;

  for (const finding of bypassedMoneyTotals(plan, userMessage)) {
    const where = (finding.step as { where?: unknown[] }).where;
    if (!Array.isArray(where)) continue;

    const atTopLevel = where.filter(
      (node): node is Record<string, unknown> =>
        typeof node === 'object' &&
        node !== null &&
        (node as Record<string, unknown>).field === finding.fieldKey
    );

    // A predicate the walker found somewhere this cannot safely reach.
    if (atTopLevel.length !== finding.onField.length) continue;

    /*
     * Every matching predicate becomes the SAME term predicate, rather than one
     * being rewritten and the rest removed. Removal needs the parent list and
     * an index; a conjunction of a set with itself is the identical set, so
     * this is the same query with no structural surgery — and it stays correct
     * if a step somehow carries the field twice.
     */
    for (const predicate of atTopLevel) {
      for (const key of Object.keys(predicate)) delete predicate[key];
      predicate.field = finding.fieldKey;
      predicate.op = 'eq';
      predicate.value = { $semantic: finding.term };
    }

    grounded += 1;
  }

  return grounded;
}

/** One route to a fact, as a derived field's `expand` declares it. */
interface DeclaredRoute {
  /** The relation key on the entity that declares the derived field. */
  relation: string;
  /** The entity that relation reaches. */
  target: string;
  /** The declared terms this route filters by, with the field each is on. */
  terms: Array<{ fieldKey: string; field: FieldDef; term: string }>;
  /** The route's own predicates, quoted verbatim into the repair instruction. */
  where: unknown[];
}

interface MultiRouteFact {
  /** `contacts.owes_money` — named in the message so the model can look it up. */
  key: string;
  routes: DeclaredRoute[];
}

/**
 * Every fact the catalog says is reached by MORE THAN ONE route.
 *
 * Derived from `expand` alone, so a new multi-route derived field is covered the
 * day it is declared and nothing here lists an entity. A route is only usable
 * when its relation resolves to a real entity and it filters by a declared term:
 * the term is what ties the check to the owner's question, through the cue words
 * that term carries.
 */
let multiRouteFacts: MultiRouteFact[] | undefined;

function declaredMultiRouteFacts(): MultiRouteFact[] {
  if (multiRouteFacts) return multiRouteFacts;

  multiRouteFacts = [];

  for (const entity of Object.values(CATALOG.entities)) {
    for (const [key, derived] of Object.entries(entity.derived ?? {})) {
      const expansions = Array.isArray(derived.expand) ? derived.expand : [derived.expand];
      if (expansions.length < 2) continue;

      const routes: DeclaredRoute[] = [];

      for (const expansion of expansions) {
        const relationKey = expansion.relation;
        const target = relationKey ? entity.relations?.[relationKey]?.target : undefined;
        const targetEntity = target ? CATALOG.entities[target] : undefined;
        if (!relationKey || !targetEntity) continue;

        const terms: DeclaredRoute['terms'] = [];

        for (const predicate of expansion.where ?? []) {
          const field = targetEntity.fields[predicate.field];
          if (!field || !isSemanticValue(predicate.value)) continue;

          const term = String(predicate.value.$semantic).toLowerCase();
          if (!field.semanticTerms?.[term]) continue;

          terms.push({ fieldKey: predicate.field, field, term });
        }

        if (terms.length === 0) continue;

        routes.push({
          relation: relationKey,
          target: targetEntity.key,
          terms,
          where: expansion.where ?? [],
        });
      }

      if (routes.length > 1) {
        multiRouteFacts.push({ key: `${entity.key}.${key}`, routes });
      }
    }
  }

  return multiRouteFacts;
}

/** A money field on this entity to total, preferring the one already being summed. */
function moneyFieldOf(entity: ResolvedEntity, preferred: string): string | undefined {
  const isMoney = (field: FieldDef | undefined) =>
    Boolean(field) && (field!.type === 'money' || field!.format === 'money');

  if (isMoney(entity.fields[preferred])) return preferred;

  return Object.entries(entity.fields).find(([, field]) => isMoney(field))?.[0];
}

/**
 * A money total that covers one of the routes the catalog declares, not all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The other half of the same answer, and the half that reads as conservative.
 * The measured turn omitted $352.04 of pending plan periods — `invoice_id is
 * null`, so they appear on no invoice and no invoice filter can ever reach them.
 *
 * `contacts.owes_money` already declares both routes AS DATA, and its comment
 * records the twin incident: "Who owes me money?" answered "0 contacts" for a
 * business whose client was two ₪333 periods behind. `invoices.meaning` already
 * prescribes the shape — "sum each and add them with {= s1.value + s2.value }".
 * Both of those are published to the prompt and neither was enough, so this
 * states the same thing as a check the repair round cannot talk its way past.
 *
 * The routes are READ from `expand`; nothing here names an entity. The trigger
 * is the cue for a term the routes themselves filter by, which is what keeps it
 * on questions the owner asked — "what have I invoiced this month" totals the
 * same column over the same entity and says nothing about debt.
 *
 * "Appears in the plan" is deliberately lenient: any step reading the other
 * route satisfies it, including a `find` that lists the periods. The owner then
 * sees them, which is the thing that was missing. Demanding a second aggregate
 * would refuse a plan that answers honestly in a different shape.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateEveryDeclaredRouteIsTotalled(
  plan: Plan,
  problems: string[],
  userMessage?: string
): void {
  if (userMessage === undefined) return;

  const totals = plan.steps
    .map((step, index) => ({ index, step, money: moneyTotal(step) }))
    .filter((entry): entry is typeof entry & { money: MoneyTotal } => Boolean(entry.money));

  if (totals.length === 0) return;

  // Every entity this plan reads, by either route into a step.
  const read = new Set<string>();
  for (const step of plan.steps) {
    const s = step as { entity?: string; over?: string };
    if (typeof s.entity === 'string') read.add(s.entity);

    const named = s.entity ? CATALOG.entities[s.entity] : undefined;
    const target = s.over ? named?.relations?.[s.over]?.target : undefined;
    if (target) read.add(target);
  }

  for (const fact of declaredMultiRouteFacts()) {
    const cue = fact.routes
      .flatMap((route) => route.terms)
      .map(({ field, term }) => saidCueFor(field, term, userMessage))
      .find(Boolean);

    if (!cue) continue;

    const covered = totals.find((entry) =>
      fact.routes.some((route) => route.target === entry.money.entity.key)
    );
    if (!covered) continue;

    const missing = fact.routes.filter((route) => !read.has(route.target));
    if (missing.length === 0) continue;

    /*
     * The id of the step that HOLDS the total, not the plan's first step.
     * `{= s1.value + s2.value }` is only right when s1 is the aggregate; a plan
     * that finds the contact first and totals second would otherwise be told to
     * add a row set to a number.
     */
    const coveredId = (covered.step as { id?: string }).id ?? `s${covered.index + 1}`;

    for (const route of missing) {
      const target = CATALOG.entities[route.target]!;
      const field = moneyFieldOf(target, covered.money.fieldKey);
      const nextId = `s${plan.steps.length + 1}`;

      const suggestion = field
        ? `{"id":"${nextId}","op":"compute","entity":"${route.target}","agg":` +
          `{"fn":"${(covered.step as { agg?: { fn?: string } }).agg?.fn}","field":"${field}"},` +
          `"where":${JSON.stringify(route.where)}}`
        : `a compute step over '${route.target}' filtered by ${JSON.stringify(route.where)}`;

      const problem =
        `steps[${covered.index}]: a money total that covers one of ${fact.routes.length} ` +
        `declared routes. The request says "${cue}", and '${fact.key}' declares that this ` +
        `reaches a row by ${fact.routes.length} routes — ` +
        `${fact.routes.map((r) => `'${r.target}'`).join(' and ')}. This step totals ` +
        `'${covered.money.entity.key}' and NO step in this plan reads '${route.target}', so the ` +
        `figure is part of the answer presented as all of it. Add ${suggestion}, repeat this ` +
        `step's other filters on it, and add the two values in the answer sentence: ` +
        `{= ${coveredId}.value + ${nextId}.value }.`;

      problems.push(problem);
    }
  }
}

/**
 * Everything the owner could have said that would ground a filter on this field.
 *
 * Read entirely off the catalog, which is what keeps it generic: a new enum
 * value, a new label or a new declared term widens this for free, and nothing
 * here knows what an invoice or a booking is. The business's own words for its
 * own values count too — a tutor whose `family_enrolled` stage is labelled
 * "לקוח" has said it when they type "לקוח".
 */
function groundingWords(field: FieldDef, own?: Record<string, string>): string[] {
  const words: string[] = [];

  for (const value of field.enumValues ?? []) {
    words.push(value);
    const labels = field.enumLabels?.[value] as Record<string, string> | undefined;
    if (labels) words.push(...Object.values(labels));
  }

  for (const [value, label] of Object.entries(own ?? {})) {
    words.push(value, label);
  }

  // A declared term is a word the user may type verbatim ("unpaid"), and its
  // cues exist for exactly this comparison and never reach the model.
  words.push(...Object.keys(field.semanticTerms ?? {}));
  for (const cues of Object.values(field.semanticTermCues ?? {})) words.push(...cues);

  return words.filter((word) => typeof word === 'string' && word.trim().length > 0);
}

/** Said in this turn, in the question we asked, or in the turn immediately before. */
function saidInTurn(request: GroundingRequest, word: string): boolean {
  if (saidIt(request.message, word)) return true;
  if (request.pendingQuestion && saidIt(request.pendingQuestion, word)) return true;
  if (request.previousUtterance && saidIt(request.previousUtterance, word)) return true;
  return false;
}

/** How a predicate constrains its field, for a repair message and a log line. */
function describeConstraint(predicate: Record<string, unknown>): string {
  const op = typeof predicate.op === 'string' ? predicate.op : 'eq';
  return `${op} ${JSON.stringify(predicate.value)}`;
}

/**
 * The owner used a word this field does not have.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FLAGSHIP FAILURE, AND THE SIGNAL THAT IDENTIFIES IT PRECISELY.
 *
 * "show me invoices that are archived". There is no `archived` status. Measured
 * against the real planner, 2026-12-09:
 *
 *   attempt 0  status eq "archived"   -> refused: not a valid value for this field
 *   attempt 1  status neq "draft", neq "sent", neq "paid", neq "overdue",
 *              neq "cancelled", neq "refunded", neq "partially_refunded"
 *              answer: "You have {s1.count} archived invoices."
 *
 * The owner reads "You have 0 archived invoices" and concludes their archive is
 * empty.
 *
 * WHAT THIS CHECK IS, AND WHAT IT REPLACED. The first attempt at this fired when
 * the owner's sentence named none of the filtered field's declared vocabulary.
 * That premise was measured and it was wrong: it fires on "what did I earn last
 * month" with `status eq paid`, on "show me my bookings next week" with
 * `status neq cancelled`, on "המשימות הפתוחות שלי" with `status neq completed`,
 * and on four more ordinary, correct plans — because owners express a status
 * through a verb, through an implicature, or not at all, and `catalog.ts:752-756`
 * deliberately publishes no synonyms for exactly that reason ("Adding those
 * synonyms is what produced 230 dead example strings"). Worse, the only
 * satisfiable move its repair message offered was to DROP the filter, which
 * silences every check and ships the unfiltered sum: brief §1.2's own recorded
 * failure, reached by instruction.
 *
 * So the trigger is no longer the owner's sentence. It is THE MODEL'S OWN FIRST
 * ATTEMPT. The model transcribes the owner's real word into the filter, and
 * `validateLiteralAgainstEnum` already refuses exactly that and nothing else:
 * "archived" is refused, "late" never reaches it because the model correctly
 * emits `overdue`. That refusal carries the word, the entity and the field —
 * which is the descriptor, `saidWord` included — and it fires on the flagship
 * and on none of the seven measured false-ask sentences.
 *
 * AND THE OWNER MUST HAVE SAID THE WORD. A value the model invented from nowhere
 * is a repair the loop can make; a word the owner typed that the schema does not
 * have is a question only they can answer. Requiring it also means the question
 * can always quote their word back, which is the whole of Q-3.
 *
 * DELIBERATELY MIRRORS `validateLiteralAgainstEnum`'s unknown-value branch
 * (`:1055`) rather than extending it: that check is reached through
 * `validateStep` and `validatePredicate`, neither of which carries the message,
 * and threading a request through both would churn signatures across a file
 * whose comments are the architecture document. The two conditions are the same
 * condition and must stay that way — if one moves, move the other.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateUnknownEnumWord(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[],
  request?: GroundingRequest
): void {
  if (!request) return;

  plan.steps.forEach((step, index) => {
    const op = (step as { op?: string }).op;
    if (op !== 'find' && op !== 'compute') return;

    const entityKey = (step as { entity?: string }).entity;
    const entity = entityKey ? CATALOG.entities[entityKey] : undefined;
    if (!entity) return;

    for (const predicate of flattenWhere((step as { where?: unknown[] }).where)) {
      const fieldKey = typeof predicate.field === 'string' ? predicate.field : undefined;
      if (!fieldKey) continue;

      const field = entity.fields[fieldKey];
      // Only a FIXED enum can be known to lack a word. The values of an
      // `enumSource` field live in the business's own table, so what it does and
      // does not have is not knowable here — the same reason
      // `validateLiteralAgainstEnum` skips it.
      if (!field?.enumValues?.length || field.enumSource) continue;

      const literals = (Array.isArray(predicate.value) ? predicate.value : [predicate.value]).filter(
        (value): value is string => typeof value === 'string'
      );

      for (const literal of literals) {
        if (field.enumValues.includes(literal)) continue;
        // A declared term written as a plain string is a different mistake with
        // a different repair: write {"$semantic":"…"}. Left to the check that
        // says so.
        if (field.semanticTerms?.[literal.toLowerCase()]) continue;
        if (!saidIt(request.message, literal)) continue;

        const problem =
          `the request named a word this field does not have. steps[${index}]: ` +
          `the user said "${literal}", and '${entity.key}.${fieldKey}' has no such value ` +
          `(${field.enumValues.join(', ')}). There is nothing to filter on and nothing to ` +
          `repair to: picking a different value answers a question they did not ask, and ` +
          `dropping the filter answers about every ${entity.key} under their own word. The ` +
          `honest outcome is to ask which of the values they meant.`;

        problems.push(problem);
        asks.push({
          askClass: 'unknown_filter_word',
          entity: entity.key,
          field: fieldKey,
          saidWord: literal,
          problem,
        });
        return; // One word per step is enough to say.
      }
    }
  });
}

/**
 * A filter carried over from an earlier turn that this turn never restated.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPORTED. "do I have a customer named Yael?" correctly filtered `stage` to the
 * business's customer stage. The NEXT search, which said nothing about
 * customers, inherited that filter and reported a confident zero: the remembered
 * -rows block tells the model to copy the previous `where` verbatim and never
 * drop a filter, which beats its own qualifier about follow-ups that have no
 * subject of their own.
 *
 * FOUR CONDITIONS, because the obvious three are not enough. Inheriting a filter
 * is usually RIGHT — "and this month?" after "what did I earn last month" must
 * keep `status eq paid`, and a check that objected to that would be the
 * false-ask machine this one replaced. What distinguishes the failure is that the
 * owner was answering a QUESTION we had asked, and their answer named its own
 * subject, so the filter from before the question is not part of what they
 * asked for. So all four must hold:
 *
 *   1. a question of ours was outstanding (`pendingQuestion`);
 *   2. this predicate appears, identically, in the plan behind the last answer;
 *   3. nothing in this turn restates that field's vocabulary;
 *   4. the step carries another predicate whose value the owner DID just say,
 *      which is what makes their reply a subject of its own rather than "those
 *      ones again".
 *
 * Narrow on purpose, and the residue is recorded rather than guessed at: a
 * filter inherited with no question outstanding is not covered, and inheritance
 * is correct often enough there that the measurement has to come first.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateInheritedFilterRestated(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[],
  request?: GroundingRequest
): void {
  if (!request?.pendingQuestion) return;

  const inherited = flattenWhere(
    (request.lastPlanSteps ?? []).flatMap((step) => {
      const read = step as { entity?: string; where?: unknown[] };
      return (read.where ?? []).map((predicate) => predicate);
    })
  );
  if (inherited.length === 0) return;

  const sameConstraint = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    a.field === b.field &&
    (a.op ?? 'eq') === (b.op ?? 'eq') &&
    JSON.stringify(a.value) === JSON.stringify(b.value);

  plan.steps.forEach((step, index) => {
    const op = (step as { op?: string }).op;
    if (op !== 'find' && op !== 'compute') return;

    const entityKey = (step as { entity?: string }).entity;
    const entity = entityKey ? CATALOG.entities[entityKey] : undefined;
    if (!entity) return;

    const predicates = flattenWhere((step as { where?: unknown[] }).where);

    // Condition 4: something here is theirs, said in this turn.
    const ownSubject = predicates.some((predicate) => {
      const values = (Array.isArray(predicate.value) ? predicate.value : [predicate.value]).filter(
        (value): value is string => typeof value === 'string'
      );
      return values.some((value) => saidIt(request.message, value));
    });
    if (!ownSubject) return;

    for (const predicate of predicates) {
      const fieldKey = typeof predicate.field === 'string' ? predicate.field : undefined;
      if (!fieldKey) continue;

      const field = entity.fields[fieldKey];
      if (!field || (!field.enumValues?.length && !field.enumSource)) continue;

      const predicateOp = typeof predicate.op === 'string' ? predicate.op : 'eq';
      if (VALUELESS_OPS.has(predicateOp)) continue;

      // Condition 2.
      if (!inherited.some((old) => sameConstraint(old, predicate))) continue;

      const own = userLabelsFor(field, request.userEnumLabels);
      // No vocabulary means skip, never ask: an `enumSource` field whose labels
      // were not loaded has nothing to be traceable to, and this check fires on
      // the ABSENCE of grounding.
      if (field.enumSource && !own) continue;

      const vocabulary = groundingWords(field, own);
      if (vocabulary.length === 0) continue;
      // Condition 3.
      if (vocabulary.some((word) => saidInTurn(request, word))) continue;

      const problem =
        `a filter was carried over that nothing restated. steps[${index}]: ` +
        `'${entity.key}.${fieldKey}' is still constrained (${describeConstraint(predicate)}) ` +
        `from an earlier turn, and this turn names its own subject instead. Keeping it ` +
        `answers about a narrower set than was asked for, which reads as a real answer and ` +
        `is how "nobody by that name" gets reported for someone who exists. Drop it, or ` +
        `keep it only if this turn asked for it.`;

      problems.push(problem);
      asks.push({
        askClass: 'inherited_filter',
        entity: entity.key,
        field: fieldKey,
        guessed: describeConstraint(predicate),
        problem,
      });
      return;
    }
  });
}

/**
 * A filter that excludes every value the field can hold.
 *
 * The other half of the measured "archived" failure, and the half that needs no
 * message at all: seven `neq` predicates covering all seven legal statuses can
 * match nothing, whoever asked and however they phrased it. A plan that cannot
 * match is always a bug — the enum check above says so in its own comment — and
 * reporting zero as an answer is the worst version of it.
 *
 * TOP-LEVEL CONJUNCTION ONLY, and this is not a style choice. `flattenWhere`
 * walks `and` / `or` / `not` into one list and DISCARDS the connective, which is
 * right for its per-predicate callers and unsound here: `neq` over every value
 * is contradictory under AND and matches everything under OR. This check is
 * message-independent, so it also runs for the saved-plan and tapped-alternative
 * callers, which reject on any problem at all rather than on softness — a false
 * positive there is a legitimate plan refused outright.
 */
function validateFilterCannotMatch(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[]
): void {
  plan.steps.forEach((step, index) => {
    const where = (step as { where?: unknown[] }).where;
    if (!Array.isArray(where)) return;

    const entityKey = (step as { entity?: string }).entity;
    const entity = entityKey ? CATALOG.entities[entityKey] : undefined;
    if (!entity) return;

    const excluded = new Map<string, Set<string>>();

    for (const node of where) {
      if (typeof node !== 'object' || node === null) continue;
      const predicate = node as Record<string, unknown>;

      // A group or a relation says nothing about the top-level conjunction.
      if (predicate.and || predicate.or || predicate.not) continue;
      if (typeof predicate.relation === 'string') continue;

      const fieldKey = typeof predicate.field === 'string' ? predicate.field : undefined;
      const op = typeof predicate.op === 'string' ? predicate.op : 'eq';
      if (!fieldKey || (op !== 'neq' && op !== 'not_in')) continue;

      const values = (Array.isArray(predicate.value) ? predicate.value : [predicate.value]).filter(
        (value): value is string => typeof value === 'string'
      );
      if (values.length === 0) continue;

      const set = excluded.get(fieldKey) ?? new Set<string>();
      for (const value of values) set.add(value);
      excluded.set(fieldKey, set);
    }

    for (const [fieldKey, values] of excluded) {
      const enumValues = entity.fields[fieldKey]?.enumValues;
      if (!enumValues?.length) continue;
      if (!enumValues.every((value) => values.has(value))) continue;

      const problem =
        `this filter can never match. steps[${index}]: ` +
        `'${entity.key}.${fieldKey}' excludes every value it can hold ` +
        `(${enumValues.join(', ')}), so this matches nothing and the count it reports is ` +
        `zero by construction — which reads as a real answer. If the word the user used ` +
        `is not one of those values, ask with \`clarification\` instead of excluding them all.`;

      problems.push(problem);
      asks.push({
        askClass: 'impossible_filter',
        entity: entity.key,
        field: fieldKey,
        guessed: `excludes all of ${enumValues.join(', ')}`,
        problem,
      });
    }
  });
}

/** Figures of some size in a sentence, normalised: "1,000.00" -> "1000". */
function figuresIn(text: string): Set<string> {
  const found = new Set<string>();

  for (const match of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const written = match[0];
    const numeric = Number(written.replace(/,/g, ''));
    if (!Number.isFinite(numeric)) continue;

    /*
     * EXCLUDE COUNTS, INCLUDE MONEY, and these are two jobs rather than one.
     *
     * Our own sentences are full of small numbers that are counts, not totals —
     * "you have 3 unpaid invoices" — and a filter on 3 is far more likely to be
     * the user's own than an echo of ours. A single size threshold did that job
     * and then did a second one badly: a real money total under 100 ("You are
     * owed $95.00") was discarded with the counts, so quoting it back escaped
     * the check entirely.
     *
     * So the two jobs are asked separately. A figure WRITTEN as money — with a
     * decimal part or a thousands separator — is one we formatted, whatever its
     * size. A bare integer is only taken as a figure once it is too large to be
     * a plausible count of rows.
     */
    const writtenAsMoney = written.includes('.') || written.includes(',');
    if (!writtenAsMoney && numeric < 100) continue;

    found.add(String(numeric));
  }

  return found;
}

/**
 * A figure WE reported, used as a filter value.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPORTED, and the worst kind of failure because it answers instead of failing.
 *
 *   "what is my revenue"                        -> $1,000.00
 *   "which booking we have the $1000 revenue?"  -> bookings: 0
 *                                                  (list bookings where amount = 1000)
 *
 * $1,000 is a total over payments. No single booking need hold that figure, and
 * here none did, so a definite reference back to the previous answer was read as
 * a filter and answered with a confident zero.
 *
 * This is the one place where "the user said it" and "it is grounded" come
 * apart, which is why the haystack cannot simply be widened to include our own
 * sentences: the user DID type 1000, and they typed it because we printed it.
 * The figure is ours, so it grounds nothing.
 *
 * `lastAnswer` is supplied only when the plan behind it aggregated something,
 * which is what makes the figures in it totals rather than values read off rows.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateFigureFromOurAnswerNotAFilter(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[],
  request?: GroundingRequest
): void {
  if (!request?.lastAnswer) return;

  const reported = figuresIn(request.lastAnswer);
  if (reported.size === 0) return;

  plan.steps.forEach((step, index) => {
    const op = (step as { op?: string }).op;
    if (op !== 'find' && op !== 'compute') return;

    const entityKey = (step as { entity?: string }).entity;
    const entity = entityKey ? CATALOG.entities[entityKey] : undefined;
    if (!entity) return;

    for (const predicate of flattenWhere((step as { where?: unknown[] }).where)) {
      const fieldKey = typeof predicate.field === 'string' ? predicate.field : undefined;
      if (!fieldKey) continue;

      const field = entity.fields[fieldKey];
      // A number against a numeric column. A date or a name cannot be a total.
      if (!field || (field.type !== 'money' && field.type !== 'number')) continue;

      const value = predicate.value;
      if (typeof value !== 'number' && typeof value !== 'string') continue;

      const numeric = Number(value);
      if (!Number.isFinite(numeric) || !reported.has(String(numeric))) continue;

      /*
       * The FIGURE IS NOT IN THE MESSAGE, and that is deliberate.
       *
       * This string is logged, and the figure is a money amount out of the
       * owner's own books. The field name identifies the predicate for a repair
       * just as well, and the value itself rides on the descriptor, which is not
       * logged.
       */
      const problem =
        `a figure nobody gave was used as a filter. steps[${index}]: ` +
        `'${entity.key}.${fieldKey}' is filtered against a figure from the answer just given ` +
        `— a total worked out across rows, not a value any single ${entity.key} holds. ` +
        `Filtering on it reports zero and reads as a real answer. Answer from the rows the ` +
        `total was computed over, or ask what they meant.`;

      problems.push(problem);
      asks.push({
        askClass: 'invented_figure',
        entity: entity.key,
        field: fieldKey,
        guessed: String(value),
        problem,
      });
    }
  });
}

function validateNamedDateHasDigits(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[],
  userMessage?: string
): void {
  // No message to compare against — this is the eval harness or a stored plan
  // being re-validated, and there is nothing to be suspicious of.
  if (userMessage === undefined) return;
  if (/\d/.test(userMessage)) return;

  plan.steps.forEach((step, index) => {
    if (!containsCalendarDate(step)) return;

    /*
     * A STABLE LEADING CLAUSE, and it is load-bearing rather than cosmetic.
     *
     * This class is now a question rather than a dead turn, and the two lists
     * that decide that are matched with `startsWith`. The message below opens
     * `steps[${index}]:`, which is both unstable and shared: `path` heads around
     * forty unrelated structural problems in this file, so `steps[` as a prefix
     * would make every one of them soft AND askable, and invalid plans would
     * ship. Everything after the clause is the original instruction, verbatim.
     */
    const problem =
      `a date was worked out rather than read. ` +
      `steps[${index}]: this uses an absolute YYYY-MM-DD date, but the request names no ` +
      `number to take one from — so it was worked out rather than read, and that has ` +
      `produced the wrong day. If the user named a WEEKDAY use that anchor ` +
      `({"$date":"wednesday"}, which resolves to the next one); if they described a day ` +
      `relative to now use today/tomorrow/start_of_week and an offset.`;

    problems.push(problem);
    asks.push({
      askClass: 'invented_date',
      entity: (step as { entity?: string }).entity ?? '',
      problem,
    });
  });
}

/**
 * What KIND of quantity a step will produce: rows, or an amount.
 *
 * Only division cares. A `find` and a `count` aggregate both answer "how many";
 * every other aggregate answers "how much", in the unit of the field it summed.
 * Mixing them is the one arithmetic mistake this grammar can express, so it is
 * the one it has to refuse.
 */
/**
 * Words that ASK for a ratio, in the three languages the chat speaks.
 *
 * A deliberate exception to this file's rule against vocabulary, and narrow in
 * the direction that matters: it only ever ALLOWS a percentage that the
 * structural test would have refused. Nothing is inferred from its absence
 * except "say the two numbers plainly", which is never wrong.
 */
const RATIO_WORDS = [
  '%',
  'percent',
  'percentage',
  'share',
  'ratio',
  'rate',
  'proportion',
  'אחוז',
  'שיעור',
  'יחס',
  'חלק',
  'porcentaje',
  'por ciento',
  'proporción',
  'tasa',
];

function asksForARatio(message?: string): boolean {
  if (!message) return true; // A stored plan being re-validated; nothing to read.

  const said = message.toLowerCase();
  return RATIO_WORDS.some((word) => said.includes(word));
}

/**
 * Is the part genuinely a narrower slice of the whole?
 *
 * The same entity, and every one of the whole's predicates also present on the
 * part — so "accepted quotes" over "quotes" is a share, and "quotes" over
 * "payments" is two unrelated figures with a division sign between them.
 *
 * Compared as serialised predicates: an inherited filter is copied verbatim, so
 * equality is exact by construction, and anything cleverer would start guessing
 * about predicates that only look alike.
 */
function isASliceOf(plan: Plan, partId: string, wholeId: string): boolean {
  const stepOf = (id: string) =>
    plan.steps.find((s, i) => ((s as { id?: string }).id ?? `s${i + 1}`) === id) as
      | { entity?: string; where?: unknown[] }
      | undefined;

  const part = stepOf(partId);
  const whole = stepOf(wholeId);

  if (!part || !whole || part.entity !== whole.entity) return false;

  const partPredicates = new Set((part.where ?? []).map((p) => JSON.stringify(p)));

  return (
    (whole.where ?? []).every((p) => partPredicates.has(JSON.stringify(p))) &&
    (part.where ?? []).length > (whole.where ?? []).length
  );
}

function quantityKind(plan: Plan, stepId: string): 'count' | 'amount' | null {
  const step = plan.steps.find((s, i) => (s.id ?? `s${i + 1}`) === stepId) as
    | { op?: string; agg?: { fn?: string } }
    | undefined;

  if (!step) return null;
  if (step.op === 'find') return 'count';
  if (step.op === 'compute') return step.agg?.fn === 'count' ? 'count' : 'amount';

  return null;
}

function validateAnswer(plan: Plan, problems: string[], userMessage?: string): void {
  const text = plan.answer?.text;

  /*
   * A plan that reads more than one thing MUST say how they relate.
   *
   * With no sentence the renderer falls back to labelling the primary step, and
   * for a single read that is fine — "invoices: 3" answers "how many invoices".
   * Across two it silently drops the question. Asked "כמה אחוז זה מההכנסות"
   * the planner correctly computed refunds AND revenue, wrote no sentence, and
   * the user was shown "סכום שחויב: 931.33 $" — one of the two numbers, labelled
   * as something they had not asked about. A confident non-answer.
   *
   * Writes are exempt: a mutate describes itself on the confirmation card, and
   * demanding prose for "mark it paid" would reject a perfectly good plan.
   */
  const reads = plan.steps.filter((step) => {
    const op = (step as unknown as { op?: string }).op;
    return op === 'find' || op === 'compute';
  });

  /*
   * A read without a sentence is not an answer.
   *
   * The renderer falls back to labelling the primary step — "איש קשר: 1",
   * "תשלומים: 2" — which is a category and a count, not a reply to anything.
   * Measured over a catalog-generated corpus this was **30 of 39 failures**:
   * one defect causing three quarters of everything wrong, across every entity
   * and all three languages. The plans were right; there was nothing to say
   * them with.
   *
   * Gated on `userMessage` because that is what distinguishes a live turn from
   * a stored plan being re-validated. A saved plan has no question in hand, so
   * demanding a sentence for it would reject something that was already
   * answered once — and it is why the fixtures that call `validatePlan(plan)`
   * with no message are unaffected.
   */
  if (!text && reads.length > 0 && userMessage !== undefined) {
    problems.push(
      reads.length > 1
        ? `this plan reads ${reads.length} things, so answer.text is required — it is the ` +
          `only place their relationship is expressed. Without it only the first is shown ` +
          `and the question goes unanswered. Cite each step, e.g. ` +
          `"{s1.value} of {s2.value}, which is {s1.percent_of.s2}".`
        : `answer.text is required. Without it the reply is a bare label and a count — ` +
          `"contacts: 1" — which answers nothing. Write the sentence the user should read, ` +
          `using {s1.count}, {s1.value} or {s1.rows} for what this step found.`
    );
  }

  if (!text) return;

  /*
   * A read-only plan's sentence must cite something it read.
   *
   * At plan time the model has seen NO data — the steps have not run — so any
   * content-bearing claim it writes without a `{sN…}` reference is a statement
   * about results it cannot have. That is not a style preference; it is the
   * only moment in the pipeline where the distinction is knowable for certain.
   *
   * The case that found it: "תוסיף לדף הנחיתה סקשן של המלצות" (add a
   * testimonials section to the landing page) planned a single `find` on
   * `pages` and answered "הוספת סקשן של המלצות לדף הנחיתה." — "a testimonials
   * section was added to the landing page." Nothing was added. Nothing could
   * have been: the plan reads. The user was told a write had happened, the
   * plan cache stored the sentence alongside the plan, and the same false
   * claim was then served to that phrasing forever.
   *
   * Writes are exempt — "created the page" is legitimate prose for a mutate,
   * which really will have happened by the time it is read — and so is a plan
   * carrying an `analyse` step, whose sentence is written from results by a
   * later model call rather than by this one.
   *
   * SOFT, deliberately. Measured over the live plan cache, 25 of 26 read-only
   * plans already cite a step, and the 26th is the false claim above; so the
   * rule costs one repair round on a shape that is essentially always wrong,
   * and if the model will not comply the turn still answers rather than dying.
   */
  const hasWrite = plan.steps.some(
    (step) => (step as unknown as { op?: string }).op === 'mutate'
  );
  const hasAnalyse = plan.steps.some(
    (step) => (step as unknown as { op?: string }).op === 'analyse'
  );

  if (
    userMessage !== undefined &&
    reads.length > 0 &&
    !hasWrite &&
    !hasAnalyse &&
    /*
     * `{s1…}` OR `{= … s1 … }`.
     *
     * The bare form was the only one recognised, so every answer that used a
     * formula — `{= s1.value - s2.value }`, with an `=` and a space before the
     * step id — was rejected as citing nothing at all. Expressions were added
     * to the renderer and this check was never told, which made the whole
     * feature unusable on the live path while reading as a planning error.
     */
    !/\{=?[^}]*\bs\d/.test(text)
  ) {
    problems.push(
      `answer.text cites no step. This plan only READS, and the steps have not run yet — ` +
        `a sentence with no {s1...} reference states something you cannot know, and if it ` +
        `describes an action it claims one that will never happen. Cite what the plan found ` +
        `({s1.count}, {s1.value}, {s1.rows}), or plan the write that was actually asked for.`
    );
  }

  const withoutPlaceholders = text.replace(/\{[^}]*\}/g, '');

  // Echoing a threshold the user themselves supplied is fine and often reads
  // better ("...over $100"). Only numbers the user never mentioned could have
  // been invented, so compare against their message rather than banning digits
  // outright — the strict version rejected a perfectly good answer.
  const userNumbers = new Set((userMessage ?? '').match(/\d+/g) ?? []);
  const invented = (withoutPlaceholders.match(/\d+/g) ?? []).filter(
    (n) => !userNumbers.has(n)
  );

  if (invented.length > 0) {
    problems.push(
      `answer.text contains ${invented.map((n) => `"${n}"`).join(', ')}, which the user did ` +
        `not mention and you cannot know — you have not seen the data. Use a {placeholder} ` +
        `such as {s1.count}. Received: "${text}".`
    );
  }

  /*
   * A PERCENTAGE written as an expression, `{=% s1.value / s2.value }`.
   *
   * The same rule as `{sN.percent_of.sM}` and, until now, not the same check —
   * so the model simply used the other spelling: asked for a total it answered
   * "‏34,350.00 ‏₪ מתוך ‏4,350.00 ‏₪, שזה 790%", where nobody had asked for a
   * ratio and the two figures are not a part and its whole.
   *
   * Reading the two step ids out of the expression is enough: whatever
   * arithmetic surrounds them, a `%` sigil says the result is being presented
   * as a share, and a share needs a slice of something.
   */
  for (const match of text.matchAll(/\{=%\s*([^}]+)\}/g)) {
    const referenced = [...new Set([...match[1].matchAll(/\b(s\d+)\b/g)].map((m) => m[1]))];
    if (referenced.length !== 2) continue;

    const [part, whole] = referenced;

    if (!isASliceOf(plan, part, whole) && !asksForARatio(userMessage)) {
      problems.push(
        `answer.text presents {=% …} as a percentage, but ${part} is not a subset of ` +
          `${whole} and the request did not ask for one. A share needs a part and the whole ` +
          `it came out of — the same entity, with the whole's filters plus at least one ` +
          `more. State the two figures instead.`
      );
    }
  }

  const stepIds = new Set(plan.steps.map((s) => (s as unknown as { id?: string }).id ?? ''));

  // Only these paths resolve. Anything else renders as nothing, so it is caught
  // here rather than producing a sentence with a hole — or worse, the row count
  // standing in for a name ("owned by 1 1").
  const KNOWN_PATHS = new Set(['count', 'value', 'rows', 'groups', 'first']);

  for (const match of text.matchAll(/\{(\w+)\.([\w.]+)\}/g)) {
    const [, stepId, path] = match;

    if (!stepIds.has(stepId)) {
      problems.push(
        `answer.text references unknown step '${stepId}'. ` +
          `Known steps: ${[...stepIds].join(', ') || 'none'}.`
      );
      continue;
    }

    if (KNOWN_PATHS.has(path)) continue;

    /*
     * `{sN.result.FIELD}` — a value a READ ACTION gave back.
     *
     * Missing from the known paths, so the correct placeholder was rejected and
     * the error listed only row-shaped ones — which taught the planner to write
     * {sN.first.freeMinutes} instead, then rejected that too. The syntax existed
     * in the prompt and the renderer; the validator sat between them refusing
     * it, which is why no amount of prompting moved this.
     *
     * Checked against what the action DECLARED it returns, so a typo is still
     * caught by name.
     */
    /*
     * `{sN.groups.gK.label}` / `.value` — naming one group of a grouped result.
     *
     * The renderer resolves these; the validator did not, so the correct
     * placeholder was rejected. That is the SECOND instance of this class in a
     * day: the first, `{sN.result.…}`, defeated three prompt attempts because
     * the validator was refusing the right answer while its error message
     * taught the model to write the wrong one. The parity test added alongside
     * this is what makes a third impossible.
     */
    const groupMatch = /^groups\.g(\d+)\.(label|value)$/.exec(path);
    if (groupMatch) {
      const step = plan.steps.find(
        (candidate) => (candidate as { id?: string }).id === stepId
      ) as { op?: string; group_by?: unknown } | undefined;

      if (step?.op !== 'compute' || !step.group_by) {
        problems.push(
          `answer.text uses {${stepId}.groups.g${groupMatch[1]}.${groupMatch[2]}}, but step ` +
            `'${stepId}' is not grouped — only a compute with group_by has groups.`
        );
      }

      continue;
    }

    const resultMatch = /^result\.(\w+)$/.exec(path);
    if (resultMatch) {
      const step = plan.steps.find(
        (candidate) => (candidate as { id?: string }).id === stepId
      ) as { op?: string; entity?: string; action?: string } | undefined;

      const declared =
        step?.op === 'mutate' && step.entity && step.action
          ? CATALOG.entities[step.entity]?.actions?.[step.action]?.returns
          : undefined;

      if (!declared) {
        problems.push(
          `answer.text uses {${stepId}.result.${resultMatch[1]}}, but step '${stepId}' is ` +
            `not a read action that returns values.`
        );
      } else if (!declared[resultMatch[1]]) {
        problems.push(
          `answer.text uses {${stepId}.result.${resultMatch[1]}}, which that action does ` +
            `not return. It returns: ${Object.keys(declared).join(', ')}.`
        );
      }

      continue;
    }

    // `{sN.percent_of.sM}` — one number as a percentage of another.
    const percentMatch = /^percent_of\.(\w+)$/.exec(path);
    if (percentMatch) {
      if (!stepIds.has(percentMatch[1])) {
        problems.push(
          `answer.text uses {${stepId}.percent_of.${percentMatch[1]}}, but ` +
            `'${percentMatch[1]}' is not a step. Known steps: ${[...stepIds].join(', ')}.`
        );
      } else if (percentMatch[1] === stepId) {
        // Always 100%, so the plan does not mean what it says.
        problems.push(
          `answer.text uses {${stepId}.percent_of.${stepId}} — a step as a percentage ` +
            `of itself is always 100%. Name the step holding the total.`
        );
      } else {
        /*
         * A share is only a share of the SAME KIND of quantity.
         *
         * A money total divided by a row count produced "₪15,850 of 7 quotes,
         * which is 226,429%" — a figure with no meaning, formatted to the
         * decimal and stated as fact. Caught here rather than only at render
         * time so the repair round is told, and the turn comes back with a
         * sentence that says something true.
         */
        /*
         * A SHARE is a part of a whole — not any two numbers divided.
         *
         * "₪45,850 of ₪2,245, which is 2,042%" was the third unrequested
         * percentage in one evening: the quotes total over an unrelated
         * payments total, dimensionally valid and completely meaningless. The
         * user never asked for a ratio in any of the three.
         *
         * So one is allowed in exactly two situations, and the first is the
         * structural one: the part must be a NARROWER slice of the whole — the
         * same entity, with the whole's filters all present on the part. "4
         * accepted of 7 quotes" passes; quotes over payments does not.
         *
         * The second is that the user asked. That check reads the message for a
         * ratio word, which is vocabulary and therefore something this file
         * normally refuses to hold — justified here because it only ever GRANTS
         * permission. A missing word costs a percentage the user can ask for
         * again; the absence of this check cost three wrong numbers stated as
         * fact.
         */
        if (!isASliceOf(plan, stepId, percentMatch[1]) && !asksForARatio(userMessage)) {
          problems.push(
            `answer.text uses {${stepId}.percent_of.${percentMatch[1]}}, but ${stepId} is not ` +
              `a subset of ${percentMatch[1]} and the request did not ask for a percentage. ` +
              `A share needs a part and the whole it came out of — the same entity, with the ` +
              `whole's filters plus at least one more. State the two figures instead.`
          );
          continue;
        }

        const part = quantityKind(plan, stepId);
        const whole = quantityKind(plan, percentMatch[1]);

        if (part && whole && part !== whole) {
          problems.push(
            `answer.text uses {${stepId}.percent_of.${percentMatch[1]}}, but ${stepId} is ` +
              `${part === 'count' ? 'a number of rows' : 'an amount'} and ${percentMatch[1]} is ` +
              `${whole === 'count' ? 'a number of rows' : 'an amount'} — dividing one by the ` +
              `other is not a percentage of anything. Compare rows with rows, or amounts ` +
              `with amounts: for "what share of my quotes were accepted", count both.`
          );
        }
      }
      continue;
    }

    // `{sN.first.<field>}` — one named field of the first row.
    //
    // Every other field reference stays banned, and for a good reason: a bare
    // `{s1.first_name}` used to fall through to the row count and render "owned
    // by 1 1". But naming a field OF THE FIRST ROW is not that. It is filled
    // from the fetched row at render time, exactly like {sN.value}, and the
    // model can no more fabricate it than it can fabricate a total.
    //
    // Banning it outright cost real answers: "your best link is X with N clicks"
    // and "your biggest invoice is INV-0003" are the natural shapes for
    // superlative questions, and both failed validation and burned a repair pass
    // every single time they were asked.
    const fieldMatch = /^first\.(\w+)$/.exec(path);
    if (fieldMatch) {
      const step = plan.steps.find((s) => (s as unknown as { id?: string }).id === stepId);
      const stepEntity = step ? CATALOG.entities[(step as { entity?: string }).entity ?? ''] : undefined;

      /*
       * A GROUPED compute does not return rows of its entity.
       *
       * It returns one row per group — a label and a total — so its first row
       * has no `service_name` or `amount` to name. `{s1.first.key}` is the
       * label the rows were grouped under and `{s1.first.value}` is that
       * group's total, which is how a superlative question says its answer:
       * "your most profitable service is X".
       *
       * Checked before the field lookup below, which would otherwise reject
       * both against the source entity's columns and reject the only correct
       * reference a grouped result has.
       */
      const grouped = (step as { op?: string; group_by?: unknown } | undefined);
      if (grouped?.op === 'compute' && grouped.group_by) {
        if (fieldMatch[1] === 'key' || fieldMatch[1] === 'value') continue;

        problems.push(
          `answer.text uses {${stepId}.first.${fieldMatch[1]}}, but ${stepId} groups its ` +
            `rows — a group has only {${stepId}.first.key} (what it is) and ` +
            `{${stepId}.first.value} (its total).`
        );
        continue;
      }

      const field = stepEntity?.fields[fieldMatch[1]];

      if (!stepEntity) continue; // The step's entity is validated elsewhere.

      if (!field) {
        problems.push(
          `answer.text uses {${stepId}.first.${fieldMatch[1]}}, but '${fieldMatch[1]}' is ` +
            `not a field of '${stepEntity.key}'.`
        );
      } else if (field.readable === false) {
        problems.push(
          `answer.text uses {${stepId}.first.${fieldMatch[1]}}, which is not readable.`
        );
      }
      continue;
    }

    problems.push(
      `answer.text uses {${stepId}.${path}}, which is not available. ` +
        `Use one of: {${stepId}.count}, {${stepId}.value}, {${stepId}.rows}, ` +
        `{${stepId}.first}, or {${stepId}.first.<field>} for one field of the first row.`
    );
  }
}

/**
 * A for_each must iterate rows of the entity it claims to act on.
 *
 * The failure this catches, seen on "email everyone who owes me money": the
 * planner found INVOICES and then fanned out over `entity: contacts`, reading
 * {"$item":"email"}. Invoice rows have no `email`, so every recipient resolved
 * to undefined. It fails safe at send time — but as a plan it is incoherent, and
 * the user would have been shown a confirmation listing 13 row ids rather than
 * 13 people.
 *
 * Needs the whole plan rather than one step, so it lives outside validateStep.
 */
function validateFanOutSources(plan: Plan, problems: string[]): void {
  const byId = new Map<string, Query>();
  for (const step of plan.steps ?? []) {
    const id = (step as { id?: string }).id;
    if (id) byId.set(id, step);
  }

  plan.steps?.forEach((step, index) => {
    if (step.op !== 'for_each') return;

    const fanOut = step as unknown as { over?: string; entity?: string };
    if (!fanOut.over) return;

    const source = byId.get(fanOut.over);

    if (!source) {
      problems.push(
        `steps[${index}]: for_each over '${fanOut.over}', which is not a step in this plan.`
      );
      return;
    }

    if (source.op !== 'find') {
      problems.push(
        `steps[${index}]: for_each must iterate a find step; '${fanOut.over}' is a ` +
          `'${source.op}' step.`
      );
      return;
    }

    if (source.entity !== fanOut.entity) {
      problems.push(
        `steps[${index}]: for_each acts on '${fanOut.entity}' but iterates '${source.entity}' ` +
          `rows from '${fanOut.over}', so {"$item":...} would read fields that do not exist. ` +
          `Find '${fanOut.entity}' directly — filtered with a relation predicate on ` +
          `'${source.entity}' — and iterate that instead.`
      );
    }
  });
}

/**
 * ═════════════════════════════════════════════════════════════════════════════
 * A PLAN THAT RESOLVES THE SUBJECT AND THEN DOES NOTHING WITH IT
 *
 * Measured on the owner's live account, 2026-12-10, in all three languages:
 *
 *   "cancel my booking with Tal Omer tomorrow"  → find:contacts   → "contact: 1"
 *   "send Tal Omer a quote for a consult"       → find:contacts   → "I found 1
 *                                                  contact for Tal Omer."
 *   "stop Tal Omer's payment plan"              → find:plan_subscriptions
 *                                                 → "I found 2 payment plan…"
 *   "envía a Tal Omer un presupuesto…"          → find:contacts   → "He
 *                                                  encontrado 1 contacto…"
 *
 * Each of those plans is `[{op:"find", …, "select":["id"]}]` and nothing else.
 * The planner resolved WHO and emitted no `mutate` step at all. Every existing
 * check passes, because there is nothing wrong with the step: it typechecks, it
 * is filtered, and the answer sentence truthfully describes what it found. The
 * owner asked for something to be done and was told how many contacts match —
 * and the booking is still in the diary. Eight of the sweep's failures and six
 * more unreported ones are this one shape.
 *
 * THE PROMPT ALREADY SAYS SO, WHICH IS WHY THIS IS A CHECK.
 * `CALLING_RULES` carries "AN INSTRUCTION IS A WRITE … Planning a find instead
 * — looking Tal up and stopping — answers a question nobody asked and leaves
 * the work undone. Measured: every booking request produced a read of contacts
 * and no write at all." That paragraph was written for this failure, and the
 * failure is still here. A rule the model reads and does not follow has to
 * become something the repair round cannot talk its way past.
 *
 * ── THE SIGNAL, AND WHY IT READS NO INTENT ──────────────────────────────────
 *
 * Not a verb list. A list of imperatives cannot cover three languages, and
 * CLAUDE.md's Platform Design Principles rule out putting one in a prompt or in
 * this file. What is available without reading intent is the plan's own shape
 * and the catalog's own types:
 *
 *   PRESENTS NOTHING  a `find` whose `select` is non-empty and every selected
 *                     key is a field the CATALOG types `uuid`, with no
 *                     `include` to attach related rows. There is nothing in the
 *                     result a reader could be shown — `{sN.rows}` over ids
 *                     renders uuids, and `{sN.count}` is a tally of rows nobody
 *                     can see.
 *   FEEDS NOTHING     no OTHER step mentions this step's id, by any of the forms
 *                     the grammar has: `over`, `$sN.`, `{sN.`, `"sN"`.
 *
 * A plan has NO OUTPUT when every one of its steps is both. Then it computes
 * nothing, lists nothing readable, and writes nothing: whatever was asked, this
 * plan cannot answer it, and that conclusion needs no opinion about what was
 * asked.
 *
 * WHY SELECTING ONLY IDS IS THE TELL. In this grammar an id has exactly one
 * use: handing a row to a write. `resolveTarget` and `resolveWrites` exist to
 * turn a described row into a write target, and a write describes its own row
 * inline (`target.find`, `{"$find":…}`) — so a separate id-only `find` is only
 * ever a step something else was going to consume. When nothing consumes it the
 * resolution is dangling by construction. That is a fact about the plan, not a
 * guess about the sentence.
 *
 * ── MEASURED AGAINST ALL 564 PROBES ─────────────────────────────────────────
 *
 * It fires on the eight reported failures and six more of the same shape, and
 * on nothing that was passing. The near-misses are worth naming, because they
 * are what the two conditions are shaped around:
 *
 *   "how many installments do I have?"            compute + a dangling id-only
 *                                                 find. The compute is an
 *                                                 output, so SILENT.
 *   "muéstrame visitas con el nombre del página"  id-only select, but `include`
 *                                                 brings the page name. SILENT.
 *   "draft a quote for Tal Omer for the eight-
 *    week course"                                 two id-only finds AND a
 *                                                 mutate. The mutate is an
 *                                                 output, so SILENT.
 *
 * So a plan is never objected to for carrying a wasteful step — only for
 * carrying nothing else.
 *
 * AND ONE CASE IT DELIBERATELY MISSES. "send Tal Omer a link to book a time"
 * was re-measured as `find contacts select ["id","email"]`, and `email` is a
 * readable column, so this says nothing and the turn still ships a bare count.
 * Widening to "nothing a reader would WANT" is a judgement about the question,
 * which is the thing this check does not make. One missed shape costs a thin
 * answer; one false objection costs a correct one, and only the second is
 * unrecoverable.
 *
 * ── HARD, NOT ASKABLE ───────────────────────────────────────────────────────
 *
 * It opens `steps[N]:`, which the ask table's own guard forbids as a prefix, so
 * it cannot be softened by accident. Shipping is the outcome this exists to
 * prevent: "I found 1 contact for Tal Omer" in reply to "send Tal Omer a quote"
 * reads like the first half of a success, and nothing was sent. Three attempts,
 * and the message's third branch is `clarification` — so a request that no
 * declared action can satisfy has somewhere to go that is not a wrong answer.
 *
 * Gated on `userMessage`, which is what distinguishes a live turn from a stored
 * plan being re-validated: the saved-plan store, the saved-plan route and the
 * bench all call `validatePlan(plan)` with no message, and objecting there
 * would refuse a plan that was already answered once.
 * ═════════════════════════════════════════════════════════════════════════════
 */

/** Does this find return anything a reader could be shown? */
function presentsNothing(step: Query): boolean {
  if (step.op !== 'find') return false;

  const raw = step as unknown as { entity?: string; select?: unknown; include?: unknown };

  // Related rows carry their own readable columns, so an include is an output
  // whatever `select` holds.
  if (Array.isArray(raw.include) && raw.include.length > 0) return false;

  const select = Array.isArray(raw.select) ? raw.select : undefined;
  // No `select` means the compiler's sensible defaults — the entity's
  // displayFields — which are readable. Only an EXPLICIT id-only list is a
  // statement that nothing is to be shown.
  if (!select || select.length === 0) return false;

  const entity = CATALOG.entities[raw.entity ?? ''];
  if (!entity) return false;

  /*
   * `type === 'uuid'`, read off the catalog — not a list of field names.
   *
   * It covers the primary key and every foreign key, including the ones that
   * declare no `references` (`transactions.invoice_id`), and an unknown select
   * key is NOT an identity column: a derived field lives outside
   * `entity.fields`, so selecting one keeps this silent. Both directions fail
   * toward saying nothing.
   */
  return select.every((key) => entity.fields[String(key)]?.type === 'uuid');
}

/**
 * Does any OTHER step read this one?
 *
 * Deliberately a blunt over-approximation: every reference form the grammar has
 * — `over:"s1"`, `"$s1.id"`, `{"$item":"s1.id"}`, `{s1.first.id}` — contains the
 * step id as a word, so the whole step is serialised and searched. An
 * over-approximation here makes the check SILENT more often, which is the only
 * safe direction for a hard problem.
 *
 * `normalizePlan` has already run, so the lookups it could inline are gone and
 * the references that remain are the ones it could not resolve.
 */
function feedsAnotherStep(plan: Plan, stepId: string): boolean {
  if (!stepId) return true;

  const pattern = new RegExp(`(?:^|[^a-z0-9_])${stepId}(?![a-z0-9_])`, 'i');

  return (plan.steps ?? []).some((other) => {
    if ((other as { id?: string }).id === stepId) return false;
    return pattern.test(JSON.stringify(other));
  });
}

function validatePlanProducesSomething(
  plan: Plan,
  problems: string[],
  userMessage?: string
): void {
  if (userMessage === undefined) return;

  const steps = plan.steps ?? [];
  if (steps.length === 0) return;

  const dangling = steps.filter(
    (step) => presentsNothing(step) && !feedsAnotherStep(plan, (step as { id?: string }).id ?? '')
  );

  if (dangling.length !== steps.length) return;

  const first = dangling[0] as unknown as { id?: string; entity?: string; where?: unknown[] };
  const entity = CATALOG.entities[first.entity ?? ''];
  const actions = Object.keys(entity?.actions ?? {});

  /*
   * The entity's OWN actions, named so the model can check them off — and the
   * warning that the right one is often on a different entity. "Cancel my
   * booking with Tal Omer" resolves `contacts` and wants `bookings.cancel`, so
   * naming only what is in the plan would point the repair at the wrong table.
   * Keys only: the labels are in the prompt's `a:` line, in the reader's own
   * language, which is where the model should be reading them from.
   */
  const ownActions = actions.length
    ? `'${first.entity}' itself declares: ${actions.join(', ')}.`
    : `'${first.entity}' declares no actions at all, so the action is on another entity.`;

  problems.push(
    `steps[0]: this plan has no output. Every step is a find whose select holds only id ` +
      `columns, nothing includes related rows, and no step reads another — so this plan ` +
      `computes nothing, lists nothing the user can read, and writes nothing. Selecting ` +
      `only an id is how a row is handed to a WRITE, so one of three things is missing. ` +
      `(1) The request asked for something to be DONE: add the mutate step that does it, ` +
      `with target.find carrying the filters this step already has, and DELETE this find. ` +
      `Use an action listed after a: for the entity the request is ABOUT, which is often ` +
      `not the one looked up here — ${ownActions} ` +
      `(2) The request was a question: put the fields the user wants to see in select, or ` +
      `include the related rows that name them, or use op compute for a quantity. ` +
      `(3) No declared action does what was asked: set \`clarification\` and say so, ` +
      `rather than planning a lookup that answers nothing.`
  );
}


/**
 * Validate a plan against the catalog. Empty array means valid.
 *
 * `userMessage` is optional but recommended: it lets the answer-text check tell
 * a number the user supplied from one the model invented.
 */
/**
 * Reject a plan that lists several entire tables.
 *
 * Asked "update it" — a sentence with no subject — the planner emitted find
 * contacts, find invoices, find bookings, find tasks, every one unfiltered. It is
 * read-only so nothing is damaged, but it answers nothing, fetches the user's
 * whole business, and reads as a system that did not understand and would not say
 * so. The correct output for a request with no content is a question.
 *
 * The signal is structural, so it needs no language knowledge: THREE or more
 * unfiltered reads across different entities is flailing, not a query. Two is
 * left alone deliberately — "show me my contacts and my invoices" is a real
 * request, and a guard that blocks real requests gets removed.
 */
function validateNotAScattergun(plan: Plan, problems: string[]): void {
  const unfiltered = (plan.steps ?? []).filter((step) => {
    if (step.op !== 'find') return false;
    const where = (step as { where?: unknown[] }).where;
    return !Array.isArray(where) || where.length === 0;
  });

  const entities = new Set(
    unfiltered.filter((step) => step.op !== 'analyse').map((step) => step.entity)
  );

  if (entities.size >= 3) {
    problems.push(
      `this plan lists ${entities.size} entire tables (${[...entities].join(', ')}) with no ` +
        `filters, which answers nothing. If you could not tell what the user meant, ` +
        `set \`clarification\` and ask — do not fetch everything instead.`
    );
  }
}

/**
 * An email must be addressed to something that can receive email.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * "Call David urgently" has no calling capability behind it, so the planner
 * reached for the nearest thing it had — `contacts.send`, an action labelled
 * "send an email" — and addressed it to `{"$item":"phone"}`.
 *
 * The executor refused it correctly ("no email address") and reported one
 * failure. But by then the user had already been shown "1 recipient —
 * 2013643030" and asked to APPROVE it. Someone confirmed a send that could
 * never have worked, and learned it had failed only afterwards.
 *
 * Caught here instead, where the planner can repair it: a validation problem is
 * fed back and re-planned, so the model either addresses the email properly or
 * picks a different action — before anyone is asked to say yes.
 *
 * Driven by the field's declared FORMAT, not by a list of field names, so an
 * entity that calls its address something other than `email` works unchanged.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateSendAddress(plan: Plan, problems: string[]): void {
  for (const raw of plan.steps ?? []) {
    const step = raw as unknown as {
      op?: string;
      entity?: string;
      action?: string;
      params?: Record<string, unknown>;
    };

    if (step.action !== 'send' || !step.entity) continue;

    const entity = CATALOG.entities[step.entity];
    if (!entity) continue;

    const to = step.params?.to;
    const referenced =
      to && typeof to === 'object' && '$item' in (to as Record<string, unknown>)
        ? String((to as Record<string, unknown>).$item)
        : undefined;

    if (!referenced) continue;

    // `format`, not `type`: an address is a string whose FORMAT says what it is.
    // `contacts.email` is `{ type: 'string', format: 'email' }`, and there is no
    // 'email' member of FieldType to compare against.
    const field = entity.fields[referenced];
    const looksLikeAddress = field?.format === 'email';

    if (!looksLikeAddress) {
      problems.push(
        `${step.entity}.send is addressed to {"$item":"${referenced}"}, which is not ` +
          `an email address. A send delivers email — address it to the entity's ` +
          `email field, or choose an action that matches what was asked for.`
      );
    }
  }
}

/**
 * A literal standing in for a value the plan just computed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Asked for the most profitable service, the planner emitted:
 *
 *   s1: compute services max(price)
 *   s2: find services where price = 0        ← invented
 *   answer: "your most profitable service is {s2.first.service_name}"
 *
 * There is no way to reference `s1`'s result inside `s2`'s filter, so the model
 * had to write SOME number and wrote zero. The plan is structurally perfect and
 * every other check passes; it simply names the cheapest service as the most
 * profitable, with complete confidence.
 *
 * This is the worst failure shape in the system — not an error, an answer. A
 * wrong number is recoverable when it looks wrong; this one does not.
 *
 * Detected by its signature rather than by guessing intent: an earlier step
 * aggregates a field with min/max, and a later step filters THAT SAME FIELD on
 * the same entity against a plain literal. Nothing legitimate has that shape —
 * if you already know the value you want, you do not need to compute it first.
 * The fix is `order_by` + `limit`, which the grammar has and the prompt now
 * teaches, so this is reported as a problem the planner can repair.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateNoFabricatedThreshold(
  plan: Plan,
  problems: string[],
  asks: AskDescriptor[]
): void {
  const steps = (plan.steps ?? []) as unknown as Array<Record<string, unknown>>;

  /** Fields an earlier step reduced to a single number, per entity. */
  const reduced = new Map<string, Set<string>>();

  for (const step of steps) {
    const entity = typeof step.entity === 'string' ? step.entity : '';
    if (!entity) continue;

    if (step.op === 'compute') {
      const agg = step.agg as { fn?: string; field?: string } | undefined;
      // Only min/max: a sum or a count is not a value any row equals.
      if (agg?.field && (agg.fn === 'max' || agg.fn === 'min')) {
        if (!reduced.has(entity)) reduced.set(entity, new Set());
        reduced.get(entity)!.add(agg.field);
      }
      continue;
    }

    const suspect = reduced.get(entity);
    if (!suspect?.size) continue;

    for (const predicate of (step.where ?? []) as Array<Record<string, unknown>>) {
      const field = typeof predicate.field === 'string' ? predicate.field : '';
      if (!field || !suspect.has(field)) continue;

      // A `$semantic` or any object value is not a fabricated literal.
      const value = predicate.value;
      if (value === null || typeof value === 'object') continue;

      /*
       * A STABLE LEADING CLAUSE, for the reason spelled out on the date check:
       * this message opens with `${entity}.${field}`, which no prefix can match,
       * and the class is now a question rather than a dead turn. The original
       * instruction follows it verbatim.
       */
      const problem =
        `a figure nobody gave was used as a filter. ` +
        `${entity}.${field} is filtered against the literal ${JSON.stringify(value)} ` +
        `after an earlier step computed its ${[...suspect].includes(field) ? 'min/max' : 'value'}. ` +
        `A filter cannot reference another step's result, so that number is invented. ` +
        `Ask for the top row directly instead: one "find" with ` +
        `"order_by":{"field":"${field}","direction":"desc"} and "limit":1.`;

      problems.push(problem);
      asks.push({
        askClass: 'invented_figure',
        entity,
        field,
        guessed: JSON.stringify(value),
        problem,
      });
    }
  }
}

/**
 * Two steps that ask the database exactly the same thing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DIVERGENCE THIS CLOSES
 *
 * Three phrasings of one question — "how many proposals have I sent?" — were
 * planned three different ways, and all three sit in the production plan cache:
 *
 *   count(*) + count(* where sent)   correct: a figure and what it is out of
 *   count(*) + count(*)              the filter is GONE; answers a different question
 *   find where sent, {count}         the page size, not the count
 *
 * The second is this rule. Two identical steps cannot be answering two
 * questions, so one of them is a predicate the model dropped — and the sentence
 * built over them reads as a comparison while both halves are the same number.
 *
 * WHY IDENTITY, NOT "UNCITED" OR "UNFILTERED"
 *
 * An unfiltered sibling beside a filtered one is the CORRECT shape for "3 of
 * the 7" and must survive. A step the answer does not cite may still feed
 * another step. Byte-identical query shape is the one case that cannot be
 * legitimate, so it is the only one rejected — this narrows the grammar rather
 * than adding a judgement.
 *
 * Names no entity, no field and no language: it is a statement about plan
 * shape, so it holds for every question, including ones nobody has asked yet.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function validateNoDuplicateSteps(plan: Plan, problems: string[]): void {
  const seen = new Map<string, string>();

  plan.steps.forEach((step, index) => {
    const s = step as unknown as Record<string, unknown>;
    if (s.op !== 'find' && s.op !== 'compute') return;

    // Everything that decides what rows come back. `id` and the answer text are
    // deliberately excluded — two steps differing only by name are duplicates.
    const shape = JSON.stringify({
      op: s.op,
      entity: s.entity,
      where: s.where ?? null,
      agg: s.agg ?? null,
      group_by: s.group_by ?? null,
      order_by: s.order_by ?? null,
      limit: s.limit ?? null,
      include: s.include ?? null,
      same_rows: s.same_rows ?? null,
    });

    const id = (s.id as string) ?? `s${index + 1}`;
    const first = seen.get(shape);

    if (first) {
      problems.push(
        `step '${id}' asks exactly what step '${first}' already asked. Two identical ` +
          `steps cannot answer two questions — if one of them was meant to be narrowed, ` +
          `add the predicate; if not, emit a single step.`
      );
      return;
    }

    seen.set(shape, id);
  });
}

/**
 * Words that authorise contacting EVERYONE.
 *
 * A fan-out over an unfiltered find is how "send them a reminder" becomes an
 * email to every record a business owns. The prose rule has always said so —
 * "the find step MUST carry a filter saying who … never fall back to everyone"
 * — and nothing enforced it, so the planner produced exactly that shape and the
 * only thing standing between it and the send was the user reading a recipient
 * count on an approval card.
 *
 * But "email all my contacts" is a real, supported request: the send action is
 * bulk-capable with a ceiling of 100 precisely for it. So an unfiltered fan-out
 * is not wrong in itself — it is wrong when nobody asked for everyone.
 *
 * Hence a grounding check rather than a ban, the same shape as the one that
 * stops a write inventing a required value: the licence has to be traceable to
 * what the user actually said, in whichever language they said it.
 */
const EVERYONE = [
  // en
  'all', 'every', 'everyone', 'everybody', 'entire',
  // he — כולם, כל, לכל, כולן
  'כולם', 'כולן', 'כל',
  // es
  'todos', 'todas', 'todo el', 'cada',
];

function authorisesEveryone(message: string): boolean {
  const text = message.toLowerCase();
  return EVERYONE.some((word) => text.includes(word.toLowerCase()));
}

/**
 * Does anything the owner said name what this predicate is about?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WIDER THAN THE FILTER-VALUE CHECK, ON PURPOSE, AND ONLY FOR A FAN-OUT.
 *
 * The licence below used to ask whether a filter EXISTED. Measured: asked "send
 * them a reminder" with no referent, the planner emitted
 * `contacts where has_bookings = true` and fanned out over it — a filter, so the
 * licence passed, and an approval card went up for a group nobody had named.
 * "Them" was read as "the people who have booked", which is a guess wearing the
 * costume of an answer to "who".
 *
 * So for a fan-out the question is whether the owner named this group at all,
 * and any of the field's own label, a value they typed, or the field's declared
 * vocabulary will do. That is looser than the read-side check, which only
 * inspects fields with a declared vocabulary — and it is affordable here for a
 * reason specific to this path: the cost of being wrong is one question instead
 * of a send, and the cost of NOT asking is a business emailing a group it never
 * chose.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function predicateNamesItsGroup(
  predicate: Record<string, unknown>,
  entity: ResolvedEntity | undefined,
  request: GroundingRequest
): boolean {
  /*
   * A GROUP IS NOT A SHAPE TO PASS OVER: it is its members.
   *
   * This used to return true for any node with no `field`, on the reasoning that
   * a shape the check does not understand should not be objected to. An `and` /
   * `or` group is exactly such a node, so wrapping the one ungrounded predicate
   * in `{ and: [ … ] }` turned a question into silence — and the planner does
   * emit nested `where` groups, which is why `flattenWhere` exists. A group is
   * named when one of its members is.
   */
  for (const key of ['and', 'or'] as const) {
    const members = predicate[key];
    if (!Array.isArray(members)) continue;

    return members.some((member) => {
      if (typeof member !== 'object' || member === null) return false;
      return predicateNamesItsGroup(member as Record<string, unknown>, entity, request);
    });
  }

  if (predicate.not && typeof predicate.not === 'object') {
    return predicateNamesItsGroup(predicate.not as Record<string, unknown>, entity, request);
  }

  // A relation predicate is about another entity: its own label, or the label of
  // what it points at, is what the owner would have said.
  if (typeof predicate.relation === 'string') {
    const relation = entity?.relations?.[predicate.relation];
    const words = [
      predicate.relation,
      ...Object.values(relation?.labels ?? {}),
      ...Object.values(CATALOG.entities[relation?.target ?? '']?.labels.many ?? {}),
    ].filter((word): word is string => typeof word === 'string');

    return words.some((word) => saidInTurn(request, word));
  }

  const fieldKey = typeof predicate.field === 'string' ? predicate.field : undefined;
  if (!fieldKey) return true; // Not a shape this check understands: do not object.

  const field = entity?.fields[fieldKey];
  const derived = entity?.derived?.[fieldKey];

  const words = [
    ...Object.values(field?.labels ?? {}),
    ...Object.values(derived?.labels ?? {}),
    ...(field ? groundingWords(field, userLabelsFor(field, request.userEnumLabels)) : []),
  ].filter((word): word is string => typeof word === 'string');

  // A value they typed names the group as well as a label does: "the ones in
  // Haifa" grounds `city eq "Haifa"` without any catalog word being said.
  const values = (Array.isArray(predicate.value) ? predicate.value : [predicate.value]).filter(
    (value): value is string => typeof value === 'string'
  );

  return [...words, ...values].some((word) => saidInTurn(request, word));
}

/**
 * Validate a plan, and collect the questions it should ask instead of guessing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SECOND RETURN CHANNEL, AND WHY IT IS ADDITIVE RATHER THAN A NEW CONTRACT.
 *
 * `validatePlan` keeps its signature, its `string[]` return and all four of its
 * callers: the comment on `SOFT_PROBLEMS` about one contract and four callers is
 * still true, and this function is where the one contract is honoured from.
 *
 * What the strings cannot carry is a QUESTION. An owner-facing sentence needs
 * the owner's language and their own labels, neither of which exists here — this
 * function is synchronous, pure and language-free, and it must stay that way.
 * Recovering the entity, field and value by PARSING a problem string would make
 * the comment corpus load-bearing for behaviour and break on any rewording. So a
 * typed descriptor travels alongside, and the sentence is built in the render
 * layer from the catalog's own labels.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function validatePlanWithAsks(
  plan: Plan,
  request?: GroundingRequest
): { problems: string[]; asks: AskDescriptor[] } {
  const problems: string[] = [];
  const asks: AskDescriptor[] = [];
  const userMessage = request?.message;

  if (!Array.isArray(plan.steps) || plan.steps.length === 0) {
    problems.push('plan has no steps. Emit at least one find or compute step.');
    return { problems, asks };
  }

  if (plan.steps.length > 5) {
    problems.push(`plan has ${plan.steps.length} steps; at most 5 are allowed.`);
  }

  plan.steps.forEach((step, i) => validateStep(step, i, problems, plan.answer?.text ?? ''));

  /*
   * A FAN-OUT OVER EVERYONE NEEDS TO HAVE BEEN ASKED FOR.
   *
   * Enforces what the fan-out rule states in prose. Checked here rather than in
   * `validateStep` because it needs the whole plan: the filter in question is on
   * a DIFFERENT step, the one the for_each iterates.
   *
   * Only when a message was supplied. The eval and the plan cache both call this
   * without one, and refusing every fan-out in those paths would fail closed on
   * the wrong axis.
   */
  if (userMessage !== undefined) {
    const byId = new Map(
      // Through `unknown`: an analyse step has no index signature, so a direct
      // cast is refused.
      (plan.steps ?? []).map((step) => [
        (step as { id?: string }).id,
        step as unknown as Record<string, unknown>,
      ])
    );

    for (const step of plan.steps ?? []) {
      const fanOut = step as { op?: string; over?: string; entity?: string };
      if (fanOut.op !== 'for_each') continue;

      const source = fanOut.over ? byId.get(fanOut.over) : undefined;
      const where = (source?.where as unknown[] | undefined) ?? [];

      /*
       * `byId` holds the plan's steps read loosely, so `source.entity` widens to
       * `{}`. The descriptor's `entity` is a string the renderer puts in a
       * sentence, so narrow here rather than at the two `asks.push` sites below.
       */
      const subject = (source?.entity as string | undefined) ?? fanOut.entity ?? 'row';

      if (where.length === 0 && !authorisesEveryone(userMessage)) {
        // UNCHANGED MESSAGE. Its opening is already stable, so it is the prefix
        // that makes this class askable, and rewording it would break that.
        const problem =
          `steps: this fans out over EVERY ${subject}, and the ` +
          `request did not ask for everyone. Say who with a filter on '${fanOut.over}', or ask ` +
          `with \`clarification\` — reading a pronoun as "everyone" is how a business contacts ` +
          `its whole list by mistake.`;

        problems.push(problem);
        asks.push({
          askClass: 'unidentified_subject',
          entity: subject,
          problem,
        });
        continue;
      }

      /*
       * A FILTER IS ONLY AN ANSWER TO "WHO" IF SOMEBODY ASKED FOR IT.
       *
       * See `predicateNamesItsGroup`: the measured case is
       * `contacts where has_bookings = true` for "send them a reminder", which
       * passed the empty-filter test above and reached an approval card.
       *
       * `authorisesEveryone` is deliberately untouched and still licenses the
       * everyone case, so "email all my contacts" never reaches here.
       */
      if (where.length > 0 && !authorisesEveryone(userMessage) && request) {
        const sourceEntity = CATALOG.entities[String(source?.entity ?? '')];
        const named = where.some((node) => {
          if (typeof node !== 'object' || node === null) return false;
          return predicateNamesItsGroup(node as Record<string, unknown>, sourceEntity, request);
        });

        if (!named) {
          const problem =
            `nobody said who to act on. steps: this fans out over the ${subject} matched by ` +
            `'${fanOut.over}', but nothing in the request names that group — the filter was ` +
            `chosen rather than read, so this would contact people the user never picked. ` +
            `Filter on something the user actually said, or ask with \`clarification\` who they ` +
            `meant.`;

          problems.push(problem);
          asks.push({
            askClass: 'unidentified_subject',
            entity: subject,
            problem,
          });
        }
      }
    }
  }
  validateFanOutSources(plan, problems);
  validateSendAddress(plan, problems);
  validateNoFabricatedThreshold(plan, problems, asks);
  validateNotAScattergun(plan, problems);
  validateNoDuplicateSteps(plan, problems);
  validateAnalyseStep(plan, problems);
  validateNamedDateHasDigits(plan, problems, asks, userMessage);
  validateSemanticTermNotBypassed(plan, problems, asks, userMessage);
  validateAskedGroupingNotDropped(plan, problems, asks, userMessage);
  /*
   * The two money-total checks. No `asks`: both are repairable with a named
   * predicate, and neither is a question — "owe" was said plainly. See the
   * block comment above `MONEY_TOTAL_FNS` for why they are hard rather than soft.
   */
  validateMoneyTotalSelectsDeclaredSet(plan, problems, userMessage);
  validateEveryDeclaredRouteIsTotalled(plan, problems, userMessage);
  validateUnknownEnumWord(plan, problems, asks, request);
  validateInheritedFilterRestated(plan, problems, asks, request);
  validateFilterCannotMatch(plan, problems, asks);
  validateFigureFromOurAnswerNotAFilter(plan, problems, asks, request);
  validatePlanProducesSomething(plan, problems, userMessage);
  validateAnswer(plan, problems, userMessage);

  return { problems, asks };
}

/**
 * The original contract: a plan, an optional utterance, a list of problems.
 *
 * Four callers depend on exactly this shape — the saved-plan store, the
 * saved-plan route, the tapped-alternative path and the planner bench — and none
 * of them has a user to ask a question of. They keep this function.
 */
export function validatePlan(plan: Plan, userMessage?: string): string[] {
  return validatePlanWithAsks(plan, userMessage === undefined ? undefined : { message: userMessage })
    .problems;
}

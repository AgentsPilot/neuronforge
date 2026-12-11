/**
 * What the validator knows about a question it wants to ask the owner.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A TYPED DESCRIPTOR AND NOT THE PROBLEM STRING
 *
 * Until this existed the planner returned `askInstead[0]` — the raw problem
 * string — as the `clarification`, and the route stored that same string as the
 * question it was awaiting an answer to. So the owner read "a declared grouping
 * was bypassed." and the next prompt was told we had asked them that.
 *
 * The sentence they should read instead cannot be built where the problem is
 * found: `validatePlan` is synchronous, has no `language`, no database and a
 * deliberate one-contract-four-callers rule. And it must not be built by
 * PARSING the problem text, which would make the comment corpus load-bearing
 * for behaviour and break on any rewording.
 *
 * Hence this: an additive, typed descriptor that travels beside the existing
 * `string[]`, and is rendered into words in the render layer, from catalog
 * labels, in the owner's own language. One object serves four requirements at
 * once, which is why it is one object rather than four mechanisms:
 *
 *   the sentence          describeAsk() reads it
 *   "never twice"         askKey() is stable across rewordings of the sentence
 *   observability         askClass says which family fired
 *   the false-ask metric  askClass tags the count, suppressedSteps supplies the
 *                         plan the measurement compares
 *
 * @module lib/business-os/bizql/planner
 */

import type { FieldDef } from '@/lib/business-os/catalog';

/**
 * One class per problem class that may become a question.
 *
 * A STABLE KEY rather than prose, because three things need to recognise "the
 * same question" and none of them can do it from a sentence: the cap that
 * forbids asking twice, the per-family figure, and the false-ask count.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ORDERED BY HOW MUCH THE ANSWER CONSTRAINS THE PLAN, most first.
 *
 * One turn asks one question, so when several classes fire the order decides
 * which one the owner reads. Left to the order the checks happen to run in, that
 * was whichever validator was called first — so a write missing both its
 * recipients and its date asked about the date, whose answer is useless until
 * the recipients are known.
 *
 * Reading down: without a subject nothing else can be acted on; a word the
 * business does not have cannot be filtered on however the rest is settled; a
 * filter that can never match makes every other detail moot; then the narrower
 * value questions; then a date or a figure, which refine a plan that is
 * otherwise already right.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const ASK_CLASSES = [
  /** Rows a write would act on that nobody identified. */
  'unidentified_subject',
  /**
   * The owner used a word for a value this field does not have.
   *
   * The precise one, and the only class that carries their word: the model
   * transcribed it into the filter on its first attempt and the schema refused
   * it. No repair can be right, because there is no such value to repair to.
   */
  'unknown_filter_word',
  /** A filter that excludes every value its field can hold, so it matches nothing. */
  'impossible_filter',
  /** A filter carried over from an earlier turn that this turn never restated. */
  'inherited_filter',
  /** A declared grouping bypassed with a stored value nobody named. */
  'ungrounded_filter_value',
  /** A grouping the request asked for and the plan dropped. */
  'dropped_grouping',
  /** A calendar day or instant worked out rather than read. */
  'invented_date',
  /** A figure nobody gave, used as a filter value. */
  'invented_figure',
] as const;

/**
 * Classes a repair round cannot help, so the turn asks at once.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured: a plan call is ~1,687 ms at p50 and a repair ~1,882 ms, so a turn
 * that ends in a question after two repairs costs about 5.3 s before the owner
 * reads anything, and latency is this cycle's declared ceiling.
 *
 * Spending that is right when the model can act on what it is told. For these
 * two it cannot:
 *
 *   the owner's word is not a value this field has, so there is nothing to
 *     repair TO — and the measured repair shapes are all evasions: pick a
 *     different legal value, exclude every legal value, or drop the filter and
 *     answer about everything;
 *   nobody said who to act on, so no filter the model invents is the one the
 *     owner meant.
 *
 * Every other class keeps both repair rounds, which is what makes the two
 * scenarios that want a CORRECT PLAN rather than a question reachable at all:
 * the problem is named, the model fixes it, and the question is only the
 * fallback.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const NO_REPAIR_ASK_CLASSES: ReadonlySet<AskClass> = new Set<AskClass>([
  'unknown_filter_word',
  'unidentified_subject',
]);

export type AskClass = (typeof ASK_CLASSES)[number];

export interface AskDescriptor {
  askClass: AskClass;
  /** Catalog entity key. Resolved to a label before it is ever shown. */
  entity: string;
  /** Catalog field key, when the ask is about one field. */
  field?: string;
  /**
   * The owner's own word that could not be resolved, verbatim from their
   * message, when one is identifiable.
   *
   * "show me invoices that are archived" -> "archived". The question has to use
   * their word: a question about a word they did not use reads as a non-sequitur
   * and they cannot tell what it is about.
   */
  saidWord?: string;
  /** What the plan put there instead. For the log line and the question's framing. */
  guessed?: string;
  /**
   * A declared semantic term this ask is about, when it is about one.
   *
   * `unpaid`, not its values: the renderer resolves it to the values it stands
   * for and labels those, which is what `describePlan` already does, so a Hebrew
   * reader is asked about "ממתין או באיחור" and never about the English key.
   */
  term?: string;
  /*
   * NO `offerable` FIELD, deliberately.
   *
   * Which values may be offered depends on whether each one carries a label in
   * the OWNER'S language, and this file has no language. Putting a value list
   * here as well would give the decision two homes and let them disagree, so the
   * render layer derives it from `entity` + `field` + the language it was handed.
   */
  /**
   * The problem string this descriptor accompanies.
   *
   * Kept deliberately: it is useful in the log line and in the dev-only `debug`
   * payload, and only there. It must never reach the owner and must never be
   * stored as the pending question — that is what put validator vocabulary into
   * the next prompt.
   */
  problem: string;
}

export interface PlanAsk {
  descriptor: AskDescriptor;
  /**
   * True when this class was already asked in this turn-chain.
   *
   * The chat may ask again as often as it needs to, but never the same question
   * twice: when the only question left is one already asked, it stops and names
   * the page where the thing can be done.
   */
  exhausted: boolean;
  /**
   * The plan that existed at the moment the check fired.
   *
   * Carried HERE and not on `PlanOutcome.plan`, which stays empty on the ask
   * path on purpose — a plan beside a question would be a second answer to a
   * question nobody has answered yet. The route puts these steps in
   * `debug.suppressedPlan`, which is development-only, and NEVER in `debug.plan`:
   * the eval harness reads `debug.plan` as the plan that shipped, so a suppressed
   * plan placed there would be asserted as though it had run.
   *
   * Its only consumer is the false-ask measurement, which compares it against
   * the scenario's own expectation to decide whether the ask was worth raising.
   */
  suppressedSteps?: unknown[];
  /**
   * The business's own words for its own enum values, as loaded for this turn.
   *
   * Carried so the renderer can say a per-user value in the owner's own word
   * without reading the table a second time: the planner already loaded it for
   * the prompt, and an ask turn would otherwise pay for the same query twice.
   */
  userEnumLabels?: UserEnumLabels;
}

/**
 * `ungrounded_filter_value:invoices.status`.
 *
 * Stable across every rewording of the sentence, which is the point: a question
 * rephrased is not a new question, and the cap has to agree. Keyed per field
 * rather than per entity so two ungrounded fields on one entity produce two
 * consecutive asks, which is permitted — what is forbidden is asking the same
 * one twice.
 */
export function askKey(descriptor: AskDescriptor): string {
  const subject = descriptor.field
    ? `${descriptor.entity}.${descriptor.field}`
    : descriptor.entity;

  return `${descriptor.askClass}:${subject}`;
}

/**
 * Which question to ask, given what has already been asked this turn-chain.
 *
 * The whole of decision 8 — "it may ask again, but never the same question
 * twice" — and it lives here, pure, with no clock, no database and no model,
 * because a rule nobody can unit-test is a rule nobody will trust.
 *
 * `exhausted` means every candidate has been asked before. The caller must then
 * end the turn by naming the page, and must NOT ship the plan it was holding:
 * every ask class is soft, so shipping is what the planner's fall-through would
 * otherwise do, and for a fan-out that is a send nobody authorised.
 */
export function chooseAsk(
  asks: AskDescriptor[],
  alreadyAsked?: string[]
): { descriptor: AskDescriptor; exhausted: boolean } | undefined {
  if (asks.length === 0) return undefined;

  /*
   * Sorted by constraining power, not by which check ran first.
   *
   * `ASK_CLASSES` declares the order and says why. A stable sort, so two asks of
   * the same class keep the order their checks produced them in.
   */
  const ordered = [...asks].sort(
    (a, b) => ASK_CLASSES.indexOf(a.askClass) - ASK_CLASSES.indexOf(b.askClass)
  );

  const already = new Set(alreadyAsked ?? []);
  const fresh = ordered.find((descriptor) => !already.has(askKey(descriptor)));

  return { descriptor: fresh ?? ordered[0], exhausted: !fresh };
}

/**
 * The problem prefixes that become questions, and the class each one belongs to.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE TABLE, BECAUSE THE TWO LISTS MUST NOT DISAGREE
 *
 * The ask channel is gated twice: the planner reaches it only when every
 * outstanding problem is SOFT, and then only for the problems that are
 * ASK-INSTEAD. A class present in one list and missing from the other is either
 * never asked (it stays fatal, silently) or shipped as an answer — which for
 * this family means answering on a value the owner never said, the exact failure
 * the class exists to prevent. So both lists are derived from here and cannot
 * drift apart.
 *
 * EVERY PREFIX MUST BE UNIQUE, STABLE AND NARROW. These are matched with
 * `startsWith`, and most problems in this file open with `steps[${index}]:`,
 * which is neither stable nor narrow: `steps[` as a prefix would make roughly
 * forty unrelated structural problems soft AND askable, which would ship invalid
 * plans. Two messages below therefore carry a leading clause added for this
 * purpose, with their original instruction text following it verbatim.
 *
 * A guard test asserts both halves of the contract: every prefix here is
 * actually produced by some plan (so a class cannot be declared askable while
 * being unreachable), and no prefix here matches a problem that must stay fatal.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const ASK_CLASS_PREFIXES: ReadonlyArray<{ askClass: AskClass; prefix: string }> = [
  // Existing: the single original member of ASK_INSTEAD_PROBLEMS. Unchanged.
  { askClass: 'ungrounded_filter_value', prefix: 'a declared grouping was bypassed.' },
  /*
   * The owner's own word, refused by the schema on the model's first attempt.
   *
   * This replaced a check that asked whether the owner's sentence named any of
   * the field's declared vocabulary. That premise was measured and was wrong:
   * it fired on "what did I earn last month" with `status eq paid`, on "show me
   * my bookings next week" with `status neq cancelled`, and on five more
   * ordinary correct plans, because owners express a status through a verb or
   * an implicature and the catalog deliberately publishes no synonyms. Worse,
   * its repair message's only satisfiable move was to DROP the filter, which
   * silences every check and ships the unfiltered sum — the brief's own §1.2
   * failure. Replaced rather than widened: a word list would re-open the
   * 230-dead-strings decision the catalog records as measured and reversed.
   */
  { askClass: 'unknown_filter_word', prefix: 'the request named a word this field does not have.' },
  // A filter nothing restated, carried across a question we asked.
  { askClass: 'inherited_filter', prefix: 'a filter was carried over that nothing restated.' },
  // Message-independent: a filter that excludes every value it can hold.
  { askClass: 'impossible_filter', prefix: 'this filter can never match.' },
  // Existing, and the "nobody owes you anything" failure: soft until now, so it
  // shipped the answer.
  { askClass: 'dropped_grouping', prefix: 'a grouping was asked for and dropped.' },
  // Leading clause added: the message itself opens `steps[${index}]:`.
  { askClass: 'invented_date', prefix: 'a date was worked out rather than read.' },
  // Leading clause added: the message itself opens `${entity}.${field}`.
  { askClass: 'invented_figure', prefix: 'a figure nobody gave was used as a filter.' },
  // Existing and already stable, so it is NOT reworded.
  { askClass: 'unidentified_subject', prefix: 'steps: this fans out over EVERY' },
  // New: the licence used to test only whether a filter EXISTED.
  { askClass: 'unidentified_subject', prefix: 'nobody said who to act on.' },
];

/** The prefixes alone, for the two problem lists. */
export function askClassPrefixes(): string[] {
  return ASK_CLASS_PREFIXES.map((entry) => entry.prefix);
}

/** Which class a problem belongs to, or undefined when it is not askable. */
export function askClassFor(problem: string): AskClass | undefined {
  return ASK_CLASS_PREFIXES.find((entry) => problem.startsWith(entry.prefix))?.askClass;
}

/**
 * How many values a question may offer.
 *
 * Not a taste call. The chip path's reply parser understands exactly five
 * ordinal positions — first to fifth, in three languages — and its own comment
 * says the vocabulary is closed rather than a sample because `MAX_CANDIDATES` is
 * 5. A sixth chip would be unpickable by ordinal, so a sixth chip is not
 * offered. Pinned equal to `MAX_CANDIDATES` by a guard test.
 *
 * One constant for every family, so "few enough to offer" cannot come to mean
 * two different things in two questions.
 */
export const MAX_OFFERED_VALUES = 5;

/**
 * This business's own words for its own enum values, keyed the way
 * `loadUserEnumLabels` keys them: by SOURCE TABLE and column
 * (`crm_pipeline_stages.stage_key`), not by entity and field.
 *
 * Keyed that way because any field pointing at the same vocabulary resolves from
 * one entry, so a lookup needs only the field's own `enumSource`. Getting the
 * key shape wrong yields a silently empty map, which is read as "no vocabulary"
 * and therefore as "skip this field" — safe, but invisible.
 */
export type UserEnumLabels = Record<string, Record<string, string>>;

/** The business's own labels for one field, when it draws its values from a table. */
export function userLabelsFor(
  field: FieldDef,
  labels: UserEnumLabels | undefined
): Record<string, string> | undefined {
  const source = field.enumSource;
  if (!source) return undefined;

  return labels?.[`${source.table}.${source.valueColumn}`];
}

/*
 * `offerableValues` used to live here and now lives in `render/describeAsk.ts`.
 *
 * It takes a LANGUAGE and reads `enumLabels`, which is render-layer work, and
 * its only caller is the renderer. Keeping it in the planner layer meant a
 * planner-side module knew about languages, two lines under a doc comment
 * explaining that the planner has no language. Same single home for the
 * decision, correct layer.
 */

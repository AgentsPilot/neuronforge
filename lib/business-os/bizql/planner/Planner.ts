/**
 * The BizQL planner: natural language → one validated plan.
 *
 * This is the ONLY place an LLM is involved in answering a question. Everything
 * downstream — validation, compilation, execution, rendering — is deterministic.
 *
 * Cost shape, versus what came before:
 *
 *   chat-v2  1–11 gpt-4o calls per turn, each re-sending a ~285-line prompt,
 *            plus ~10 DB queries of unused context, plus a SECOND call to write
 *            the final message.       ≈ 20,000–30,000 input tokens/turn
 *   chat-v3  1 call, but all 33 capabilities serialised as tool schemas every
 *            turn.                    ≈ 2,900 input tokens/turn
 *   here     1 call, ~267-token compressed catalog, one small stable tool, and
 *            the answer sentence rides in the plan so there is NO second call.
 *
 * The model is resolved from configuration, never hardcoded — chat-v3 had
 * `gpt-4o-mini` inline at AIPlanner.ts:122, in violation of the project's own
 * provider-factory rule, which made comparing models a code change. Since
 * Layer 2 that configuration is the `chat` area row, read through
 * `resolveBosLlmSettings` (FR-12); the old `bizchat_planner_model` key was
 * copied into it by the seed migration and nothing reads it any more.
 *
 * The planner has NO switch of its own (`switchable: false`, DEC-5/D-27): the
 * chat area's switch is enforced at route entry, so a planner that runs at all
 * is a planner the owner is allowed to have. Its temperature is locked to 0 in
 * the policy for the reason spelled out beside the call below.
 *
 * @module lib/business-os/bizql/planner
 */

import { createLogger } from '@/lib/logger';
import { ProviderFactory } from '@/lib/ai/providerFactory';
import { buildBosCallContext } from '@/lib/business-os/llm/callCatalog';
import { withModelFallback } from '@/lib/business-os/llm/modelFallback';
import { resolveBosLlmSettings } from '@/lib/business-os/llm/modelSettings';
// Still ours: the stable-prompt-prefix switch below reads it. The provider and
// model no longer come from here — that is `resolveBosLlmSettings` now.
import { SystemConfigService } from '@/lib/services/SystemConfigService';
import { supabaseServer } from '@/lib/supabaseServer';
import { CATALOG, CATALOG_VERSION } from '@/lib/business-os/catalog';
import { anchorizeInventedDates } from '../dates';
import type { ComputeQuery, FindQuery, Query } from '../types';
import {
  groundMoneyTotalsInDeclaredTerms,
  isSoftProblem,
  normalizePlan,
  shouldAskInstead,
  validatePlanWithAsks,
  type GroundingRequest,
} from './validatePlan';
import {
  NO_REPAIR_ASK_CLASSES,
  askClassFor,
  askKey,
  chooseAsk,
  type AskDescriptor,
  type PlanAsk,
  type UserEnumLabels,
} from './askDescriptor';
import { resolveSameRows } from './resolveSameRows';
import {
  getVerifiedQuestions,
  renderExamplesForPrompt,
} from './VerifiedQuestions';
import { buildPlanTool, plannerSystemPrompt, plannerVersion } from './planTool';
import {
  guessRelevantEntities,
  loadUserEnumLabels,
  renderCatalogForPrompt,
  renderUserVocabulary,
} from './catalogPrompt';
import { getPlanCache, type CacheLayer } from '../cache/PlanCache';
import { recordCachedTurn } from '../telemetry/turnUsage';
import {
  renderContextForPrompt,
  type ConversationContext,
} from '../memory/ConversationMemory';

const logger = createLogger({ module: 'BizQLPlanner' });

/**
 * Output ceiling for a plan.
 *
 * A real plan is small — the failing Hebrew case that prompted this produces a
 * valid plan in 121 output tokens. The cap exists for the degenerate case: the
 * same request occasionally ran away to 16,384 tokens of invalid JSON, ~40x a
 * normal turn, and still failed.
 *
 * 900 turned out to be too tight (it truncated a legitimate plan into invalid
 * JSON, converting a rare runaway into a common failure). 1500 is generous for
 * anything real and still an order of magnitude below the model's maximum.
 */
const MAX_PLAN_TOKENS = 1500;

export interface AnswerSpec {
  text: string;
  primary_step?: string;
}

export interface Plan {
  steps: Query[];
  answer?: AnswerSpec;
  clarification?: string;
}

export interface PlanRequest {
  message: string;
  userId: string;
  /**
   * Plan from scratch, ignoring any cached plan for this question.
   *
   * For measurement only, and it exists because a measurement went wrong without
   * it. On a warm suite 63 of 81 scenarios are served from the cache and make no
   * model call at all, so a run mostly exercises the cache — and any change that
   * alters the prompt or tool schema invalidates it, making the NEXT run cold and
   * not comparable with the last. A tool-schema change was read as breaking four
   * scenarios on 2026-09-26 when most of the difference was warm against cold.
   *
   * Never set by the route. A user asking the same question twice should get the
   * cached plan; that is the whole point of having one.
   */
  skipCache?: boolean;
  /** Recent turns and last-shown rows, so pronouns and answers resolve. */
  context?: ConversationContext;
  /** BCP-47-ish language hint. Only used to tell the model which language to answer in. */
  language?: string;
  timezone?: string;
  /**
   * Identifies ONE question, across every call it takes to answer it.
   *
   * A turn can be a plan plus a repair, or a cache hit and no call at all.
   * Without this, usage rows are per-API-call and cost-per-question cannot be
   * computed — only cost-per-call, which hides both repair overhead and the
   * savings from a cache hit. The route passes its correlationId.
   */
  turnId?: string;
}

export interface PlanOutcome {
  ok: boolean;
  plan?: Plan;
  /** Set when the model asked for clarification instead of planning. */
  clarification?: string;
  /**
   * The cap key for a model-authored question, so decision 8 covers it too.
   *
   * Derived from the sentence, because the model gives us nothing else to key
   * on. Weaker than the deterministic path's class key — a reworded question
   * reads as new — and better than the nothing that was there.
   */
  modelAskKey?: string;
  /** True when that same model question was already asked this turn-chain. */
  modelAskRepeated?: boolean;
  /**
   * Set when a deterministic check found a guess and the turn should ask.
   *
   * Distinct from `clarification`, which is the MODEL's own sentence in the
   * owner's language. This one is a typed descriptor, and the sentence for it is
   * built in the render layer from catalog labels — the raw problem string must
   * never reach the owner, and until this existed it did.
   */
  ask?: PlanAsk;
  error?: string;
  /**
   * The provider itself refused the call — the planner never ran.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * REPORTED 2026-12-13, AND IT IS THE CALLER'S SENTENCE THAT WAS WRONG.
   *
   * The OpenAI account ran out of credit at 06:13 UTC. Every chat turn after
   * that got a 429 before a single token was spent, and the owner was told
   * "I didn't quite follow that. Could you say it another way?" — so two
   * perfectly ordinary Hebrew questions about this month's income looked like
   * the chat could not understand Hebrew. It had not read them at all.
   *
   * Everything on the failure path is a string by the time the route sees it,
   * and the route cannot tell a 429 from a planner that genuinely could not
   * plan. Classifying on the message text is what `isModelUnavailableError`
   * exists to avoid, so the fact is carried as a flag from the one place that
   * knows it: the catch around the provider call.
   * ───────────────────────────────────────────────────────────────────────────
   */
  providerFailed?: boolean;
  diagnostics: {
    model: string;
    catalogVersion: string;
    entitiesOffered: string[];
    promptTokens?: number;
    completionTokens?: number;
    repairAttempted: boolean;
    durationMs: number;
    /** Which layer answered: exact / semantic / miss. */
    cache: CacheLayer;
    /** Set on a cache hit, so the caller can report the outcome back. */
    cacheEntryId?: string;
  };
}


/**
 * Narrow raw tool arguments into our Query union, leaving real validation to
 * validatePlan.
 *
 * Structurally empty steps are dropped rather than passed on. Models
 * occasionally emit a trailing `{}` or a step with no entity alongside a
 * perfectly good one; failing the whole turn over that punishes the user for a
 * stray token. Anything with content is kept and validated strictly, so this
 * discards noise, never meaning.
 */
function coerceSteps(raw: unknown): {
  steps: Query[];
  dropped: number;
  /**
   * An `answer` the model put INSIDE `steps` instead of beside it.
   *
   * gpt-4o-mini does this on roughly a third of Hebrew aggregate questions:
   *
   *   [ {id:'s1', op:'compute', entity:'transactions', agg:{...}},
   *     {answer:{text:'יש לך סכום הכנסות של {s1.value}.', primary_step:'s1'}} ]
   *
   * The plan itself is perfect. Only its placement is wrong — and the element
   * has no `entity`, so it was silently discarded here while `raw.answer`
   * stayed undefined. The turn then rendered with NO SENTENCE, falling back to
   * a bare "תשלומים: 2" for a question that had asked for revenue.
   *
   * Salvaged rather than dropped: the model wrote a correct answer and we were
   * throwing it away over a misplacement we can see and undo.
   */
  salvagedAnswer?: Record<string, unknown>;
} {
  if (!Array.isArray(raw)) return { steps: [], dropped: 0 };

  let salvagedAnswer: Record<string, unknown> | undefined;

  const usable = raw.filter((step) => {
    const s = step as Record<string, unknown> | null;
    if (!s || typeof s !== 'object') return false;

    // A step-shaped object always names an entity. Anything else that carries
    // an `answer` is the answer spec in the wrong place.
    if (typeof s.entity !== 'string' || !s.entity) {
      if (!salvagedAnswer && s.answer && typeof s.answer === 'object') {
        salvagedAnswer = s.answer as Record<string, unknown>;
      }
      return false;
    }

    return true;
  });

  return {
    steps: usable.map((step) => {
      const s = step as Record<string, unknown>;
      liftNestedReferences(s);
      return s.op === 'compute'
        ? (s as unknown as ComputeQuery)
        : (s as unknown as FindQuery);
    }),
    dropped: raw.length - usable.length,
    salvagedAnswer,
  };
}

/**
 * A described reference the model nested inside its neighbour, put back.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured on the golden set, 2026-11-24. Asked to book a client for a service,
 * the planner described BOTH of them correctly and then closed a brace one
 * place early:
 *
 *   "data": { "contact_id": { "$find": {…}, "service_id": { "$find": {…} } } }
 *
 * `data.service_id` does not exist in that object, so the write asked the owner
 * for a service they had just named, on a plan whose every other part was
 * right. The same slip appeared with `id` nested the same way.
 *
 * REPAIRED HERE RATHER THAN REFUSED. Making it a validation problem was tried
 * first and was worse: it turned two plans that had been passing into hard
 * failures, because the stray key had been harmless in those and the repair
 * attempt did not reliably correct the brace. This is the same judgement
 * `salvagedAnswer` above makes — a misplacement we can see and undo, where
 * rejecting the plan costs the owner the work and teaches the model nothing.
 *
 * Only a DESCRIBED VALUE moves, and only into a slot that is empty. A key the
 * model deliberately put in `data` is never overwritten by one found nested.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND A `$date` IS ONE OF THOSE, WHICH COST AN HOUR NOBODY NOTICED.
 *
 * This moved `$find` values only. Measured 2026-12-10, on the first run of
 * "book Tal Omer a deep tissue massage on Thursday at 10am" once an hour was
 * expressible at all:
 *
 *   "data": { "contact_id": { "$find": {…},
 *                             "start_time": { "$date": "2026-12-15",
 *                                             "time": "10:00" } },
 *             "service_id": { "$find": {…} } }
 *
 * The same brace closed one place early, with a date inside it instead of a
 * reference. `data.start_time` therefore did not exist, `bookings.create` found
 * no hour, and the handler picked one from the diary and emailed the client
 * about it — so an appointment the owner asked for at ten could be confirmed for
 * another hour entirely, silently. A dropped reference asks a question; a
 * dropped hour does not.
 *
 * `{$date}` and `{$find}` are the two shapes `resolveWriteValue` understands, so
 * both are lifted and the "empty slot only" rule is unchanged. A lifted key that
 * is not a writable field is refused by `mapWritableData` as it would have been
 * had the model placed it correctly, which is a repair round rather than a
 * booking at the wrong time.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Exported for the test: the shape is a measured artefact of a model call, so
 * asserting the undo must not need one.
 */
const isDescribedValue = (value: unknown): boolean =>
  Boolean(value) && typeof value === 'object' && ('$find' in value! || '$date' in value!);

export function liftNestedReferences(step: Record<string, unknown>): void {
  const data = step.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return;

  for (const [key, value] of Object.entries(data)) {
    // Only a `$find` NESTS things: it is the member with a brace of its own.
    if (!value || typeof value !== 'object' || !('$find' in value)) continue;

    for (const [inner, nested] of Object.entries(value as Record<string, unknown>)) {
      if (inner === '$find') continue;
      if (!isDescribedValue(nested)) continue;
      if (data[inner] !== undefined) continue;

      data[inner] = nested;
      delete (value as Record<string, unknown>)[inner];
    }

    void key;
  }
}

/**
 * A REPAIR IS A WHOLE PLAN, NOT A PATCH — AND NOBODY HAD SAID SO.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FAILURE. "how much does Tal Omer owe me in total?" answered correctly in
 * English on 2026-12-10 and died in Hebrew and Spanish with "I didn't quite
 * follow that". The plan that came back after the repairs had ONE step where
 * the first attempt's objection had asked for a second — a money total
 * covering one of the two routes the catalog declares — so the turn failed on
 * the problem it had been told how to fix, in two languages out of three.
 *
 * THE REPRODUCTION, AND WHAT IT SHOWED. The repair round is replayable: the
 * real prompt, the first attempt's plan, the problem strings recorded verbatim.
 * Replayed with the SINGLE route objection, the repair lands 17 times out of 18
 * — every language, both frames. Replayed with the TWO objections the measured
 * plan actually drew (its filter was `status neq "paid"`, which trips the
 * declared-set check as well), the old frame drops the second step in 8 runs of
 * 9, in English as readily as in Hebrew:
 *
 *                     old frame          new frame
 *     en            1 step × 3         2 steps × 3
 *     he            1 step × 2         2 steps × 3
 *     es            1 step × 3         2 steps × 3
 *
 * So this is not a language defect and the sweep's English pass was luck. It is
 * what a model does with TWO objections at once: it fixes the one it can edit
 * in place and quietly drops the step the other was about. The frame invited
 * exactly that — "Fix these problems and call emit_plan again" never says that
 * `emit_plan` REPLACES the plan.
 *
 * NOT EVERYTHING IS EXPLAINED. The measured he and es failures ALSO arrived
 * with no `answer.text`; every run above kept its sentence. The dropped step is
 * reproduced and fixed, the missing sentence is not, so that half stays an open
 * question rather than a claim.
 *
 * Both frames carry it. A soft repair is the missing-sentence class, and a
 * "patch" there is a sentence with the steps it cites deleted.
 *
 * Exported so the sentence can be asserted without a model call: this is a
 * prompt, and a prompt's only testable surface is its text.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const REPAIR_WANTS_THE_WHOLE_PLAN =
  `emit_plan REPLACES the plan — it is not a patch. Send the COMPLETE plan: every step ` +
  `you already emitted that was not objected to, unchanged and with its id, plus the ` +
  `change, plus answer.text as one sentence in the user's own language citing every ` +
  `step. Dropping a step or the sentence while fixing something else is a new defect, ` +
  `not a repair.`;

/**
 * The repair turn's user message.
 *
 * `soft` distinguishes a plan that CANNOT RUN from one that may not be what was
 * asked: asserting invalidity about a correct plan teaches the loop to change a
 * plan that was right.
 */
export function repairInstruction(problems: string[], soft: boolean): string {
  return soft
    ? `That plan may not be what was asked:\n- ${problems.join('\n- ')}\n\n` +
        `Address these and call emit_plan again, or use \`clarification\` to ask the ` +
        `user what they meant. Use only catalog names.\n\n${REPAIR_WANTS_THE_WHOLE_PLAN}`
    : `That plan is invalid:\n- ${problems.join('\n- ')}\n\n` +
        `Fix these problems and call emit_plan again. Use only catalog ` +
        `names.\n\n${REPAIR_WANTS_THE_WHOLE_PLAN}`;
}

export class BizQLPlanner {
  /**
   * Plan a single turn.
   *
   * On a validation failure the model gets exactly ONE repair attempt, fed the
   * precise problems. One retry rather than a loop: repeated repair is a strong
   * signal that the catalog is missing a concept, and silently burning calls
   * hides that.
   */
  async plan(request: PlanRequest): Promise<PlanOutcome> {
    const started = Date.now();

    /*
     * Cache first — but never for a turn the conversation could have shaped.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * This test used to be "is there a pending question, or rows on screen",
     * and it let the worst cache entry this system has produced through.
     *
     * "מה הסך הכולל שלהם" — what is THEIR total — was planned once during a
     * window when the previous turn's context had not finished saving, so it
     * resolved "them" against a bookings question from two turns earlier. The
     * previous turn had been a COUNT, which leaves no rows on screen, so by the
     * old test the turn was not contextual: the wrong plan was stored under the
     * bare words, and served four more times without the conversation ever
     * being consulted again. Every later fix appeared not to work, because
     * nothing was being planned at all.
     *
     * The honest rule is that a plan is a function of everything in its prompt.
     * The conversation goes into that prompt, so a turn with ANY history behind
     * it cannot be keyed on its words alone. That costs cache hits on
     * follow-ups — which are exactly the turns where a stale plan is a wrong
     * answer rather than a saved call.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const context = request.context;
    const contextual = Boolean(
      context?.pendingQuestion ||
        context?.lastRows?.items.length ||
        context?.lastPlan ||
        context?.turns?.length
    );

    const cache = getPlanCache();
    // Measurement path: see PlanRequest.skipCache.
    const usableCache = request.skipCache ? null : cache;
    const cached = contextual || !usableCache
      ? { layer: 'miss' as const, literals: [], normalized: '' }
      : await usableCache.lookup(
          request.message,
          request.language ?? 'en',
          request.userId,
          request.turnId
        );

    if (cached.plan) {
      // A cached plan is still validated: the catalog may have changed in ways
      // the version hash did not capture, and serving a stale plan unchecked is
      // how a cache turns a saving into a wrong answer.
      //
      // Validated through the grounding checks too, so a plan cached for one
      // wording cannot be served for another that does not say the same things.
      // Any problem here means re-plan, so the asks are deliberately discarded:
      // the fresh plan below raises its own.
      const { problems } = validatePlanWithAsks(cached.plan, groundingRequestFor(request));

      if (problems.length === 0) {
        logger.debug({ layer: cached.layer }, 'Served plan from cache');

        // A turn that cost nothing still happened. Without a row here the cache
        // hit rate is unmeasurable and cost-per-turn divides by the wrong
        // denominator — see telemetry/turnUsage.ts.
        if (request.turnId) {
          void recordCachedTurn({
            userId: request.userId,
            turnId: request.turnId,
            servedBy: cached.layer as 'exact' | 'semantic',
            latencyMs: Date.now() - started,
          });
        }

        return {
          ok: true,
          plan: cached.plan,
          diagnostics: {
            model: 'cache',
            catalogVersion: CATALOG_VERSION,
            entitiesOffered: [],
            promptTokens: cached.embeddingTokens ?? 0,
            completionTokens: 0,
            repairAttempted: false,
            durationMs: Date.now() - started,
            cache: cached.layer,
            cacheEntryId: cached.entryId,
          },
        };
      }

      logger.warn({ problems, layer: cached.layer }, 'Cached plan failed validation; re-planning');
      if (cached.entryId) await cache.recordOutcome(cached.entryId, false);
    }

    /*
     * Scope the catalog when we can identify the subject, to save tokens.
     * A miss falls back to the whole catalog, so this never costs correctness.
     *
     * The guess reads the MESSAGE, and a follow-up does not name its subject —
     * it inherited it from the turn before. "שנה עדיפות לנמוכה" and "change the
     * due date to 30 October" both scope to nothing, so the whole catalog ships
     * on exactly the turns a conversation is mostly made of.
     *
     * The subject is not unknown though: `lastRows.entity` is what the user was
     * just shown, and it is the thing they are talking about. Seeding from it
     * costs nothing and is a better signal than the words in a short reply.
     *
     * It also buys correctness, which the message-only guess was quietly
     * costing: "set the priority to urgent" matched `insights` — whose severity
     * field publishes "urgent" — and NOT `tasks`, so the planner was handed the
     * wrong entity and produced `insights.confirm`, an action that does not
     * exist. Naming the real subject stops that.
     */
    const guessed = new Set(guessRelevantEntities(request.message));

    const subject = request.context?.lastRows?.entity;
    if (subject && CATALOG.entities[subject]) {
      guessed.add(subject);
      // Its relations too, matching what the message-based guess does: a reply
      // about a task may still need the contact it belongs to.
      for (const relation of Object.values(CATALOG.entities[subject].relations ?? {})) {
        guessed.add(relation.target);
      }
    }

    /*
     * Per-question scoping, or one stable prompt for this business.
     *
     * ───────────────────────────────────────────────────────────────────────
     * Scoping trims the catalog to what a keyword match thinks the question
     * needs. It also changes the prompt on EVERY turn, and a prompt that
     * changes cannot be cached — so the ~2,800-token tool schema sitting behind
     * it is re-billed at full price every time, along with everything else.
     *
     * Measured on this catalog (tokens billed, cached input at half rate):
     *
     *   scoping hits           3,768/2 + 1,151 + 2,715  =  5,750
     *   scoping misses         3,768/2 + 3,935 + 2,832  =  8,651
     *   stable, fully cached  (3,768 + 3,935 + 2,832)/2 =  5,268
     *
     * The stable prompt beats scoping's BEST case and halves its worst, and
     * production's median of 8,666 sent tokens says the miss case is the common
     * one. It also removes a live source of inconsistency: the catalog shown to
     * the planner currently depends on the previous turn's rows, so the same
     * sentence scopes differently depending on what was on screen before.
     *
     * Behind a switch because the saving depends on the provider actually
     * caching. `cached_input_tokens` is now recorded on every call, so this is
     * a measurement rather than a belief — and if it does not hold, this flips
     * back without a deploy.
     * ───────────────────────────────────────────────────────────────────────
     */
    const stablePrefix = await SystemConfigService.getBoolean(
      supabaseServer,
      'bizchat_stable_prompt_prefix',
      true
    );

    const entities = stablePrefix ? undefined : guessed.size > 0 ? [...guessed] : undefined;

    // Writes are now expressible, so the planner must see which actions exist
    // and which of them require confirmation.
    // In the reader's language: the enum values carry the words they actually
    // type, so "אושרו" matches `accepted=אושרה` instead of being translated.
    const catalogText = renderCatalogForPrompt({
      entities,
      includeActions: true,
      language: request.language,
    });
    /*
     * Enforce the plan schema, or merely describe it.
     *
     * Measured 2026-09-26: 14 of 32 validation problems across 19 planner turns
     * were `answer.text is required` — a field this schema has always listed in
     * `required`, which a provider treats as advisory unless asked to enforce
     * it. Each one bought a full repair round trip to obtain one sentence.
     *
     * Behind a switch and default OFF for the same reason the stable prefix is:
     * the benefit depends on the provider, the cost is a schema every member of
     * which becomes required-and-nullable, and `repairAttempted` is recorded on
     * every call — so this is a measurement rather than a belief, and it flips
     * back without a deploy.
     */
    const strictTool = await SystemConfigService.getBoolean(
      supabaseServer,
      'bizchat_strict_plan_tool',
      false
    );

    const tool = buildPlanTool(entities, { strict: strictTool });

    // Read this user's own configured values for any data-driven field, so the
    // planner never has to guess them and we never have to enumerate synonyms.
    const [settings, vocabulary, userEnumLabels] = await Promise.all([
      resolveBosLlmSettings('chat', 'planner'),
      renderUserVocabulary(request.userId, supabaseServer, entities).catch((err) => {
        logger.warn({ err }, 'Could not load user vocabulary; planning without it');
        return '';
      }),
      /*
       * The same per-user values, as a MAP, for the grounding checks.
       *
       * `renderUserVocabulary` above reads this table already and renders it into
       * prompt text, so the structured form is thrown away; the checks need it to
       * tell a filter the owner asked for from one nobody did, in the owner's own
       * words for their own pipeline. Concurrent with the two reads beside it, on
       * a table one of them already queries, so the latency ceiling is untouched.
       *
       * An empty map is read as "no vocabulary for that field", which means SKIP
       * the field rather than ask about it — a failed read must not turn into an
       * interrogation about the owner's own stages.
       */
      loadUserEnumLabels(request.userId, supabaseServer, entities).catch((err) => {
        logger.warn({ err }, 'Could not load user enum labels; grounding without them');
        return {} as UserEnumLabels;
      }),
    ]);

    /*
     * `let`, and reassigned from `modelUsed` after every attempt (RC-W6).
     *
     * The repair loop below is up to three calls for ONE question, and every
     * `fail(...)` and `diagnostics(...)` path reports this variable. If a
     * configured model is refused and the FR-11 fallback runs the call on the
     * code default, a repair must continue on the model that actually worked —
     * otherwise attempt 2 re-sends the model attempt 1 proved unavailable — and
     * the diagnostics must name it, or FR-13 reports a model that never ran.
     */
    let model = settings.model;

    /**
     * The model of the request most recently handed to the provider.
     *
     * Equal to `model` on every path that returns, and different from it on
     * exactly one: a throw from INSIDE `withModelFallback`'s fallback attempt,
     * where `model` has not been updated yet.
     */
    let lastModelOnWire = model;

    const conversation = request.context ? renderContextForPrompt(request.context) : '';

    /*
     * What this business has already had answered correctly, in their words.
     *
     * The only mechanism here that generalises to phrasings nobody wrote down:
     * a tenant who once corrected "תלוי באוויר" into the open-quote filter has
     * taught it, and "ממתינות להחלטה" arrives at the same plan without a label
     * for either. Costs one embedding, and only for a business that has
     * verified something — see VerifiedQuestions.has.
     */
    const examples = renderExamplesForPrompt(
      await getVerifiedQuestions().similar({
        userId: request.userId,
        question: request.message,
        language: request.language ?? 'he',
        turnId: request.turnId,
      })
    );

    /*
     * The action rules are sent only when an action is reachable.
     *
     * Rules 12, 13, 16 and 17 and ~920 tokens of tool schema describe naming a
     * target, acting on many rows and performing a write. If nothing offered to
     * this turn declares an action, none of it can be used — and it was going
     * out on every call regardless, on top of a prompt that is already 69% of
     * what a question costs.
     */
    // `undefined` means the whole catalog was shipped, which certainly includes
    // entities with actions.
    const canAct = (entities ?? Object.keys(CATALOG.entities)).some(
      (key) => Object.keys(CATALOG.entities[key]?.actions ?? {}).length > 0
    );

    const system =
      `${plannerSystemPrompt({ actions: canAct })}\n\nCATALOG\n${catalogText}` +
      (vocabulary ? `\n\nTHIS USER'S CONFIGURED VALUES\n${vocabulary}` : '') +
      (examples ? `\n\n${examples}` : '') +
      (conversation ? `\n\nCONVERSATION SO FAR\n${conversation}` : '');
    /*
     * Today, in the business's own timezone.
     *
     * Needed the moment a user names a day rather than describing one. Asked to
     * set a due date to "30 October" the planner answered 2023-10-30 — a year
     * three in the past, because nothing had ever told it what year it is.
     *
     * It goes in the USER message, not the system prompt, and that placement is
     * the point: `plannerVersion()` hashes the system prompt into the plan-cache
     * key, so a date up there would invalidate every cached plan at midnight,
     * every night.
     */
    const todayInZone = new Intl.DateTimeFormat('en-CA', {
      timeZone: request.timezone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    const user =
      `Today is ${todayInZone}.\n` +
      (request.language ? `Answer in language: ${request.language}\n` : '') +
      `\nRequest: ${request.message}`;

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];

    /*
     * The exact prompt, on demand.
     *
     * Added after an afternoon of a reproduction disagreeing with the product:
     * a hand-built copy of this prompt planned `pages.publish` every time while
     * the real one planned `pages.update`, and there is no way to settle that by
     * reading two files side by side. Off unless asked for, and it writes the
     * whole thing rather than a summary — the difference that mattered was
     * never going to be in the summary.
     */
    if (process.env.BIZQL_DUMP_PROMPT) {
      const { writeFileSync } = await import('fs');
      writeFileSync(process.env.BIZQL_DUMP_PROMPT, `${system}\n\n=== USER ===\n${user}`);
    }

    let repairAttempted = false;
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    /**
     * The questions the previous attempt would have asked.
     *
     * Turn-scoped, which is the whole point: a repair that leaves the identical
     * question outstanding has not moved it, and a second round spent on it buys
     * 1.9 s of nothing. Keyed, not stringly compared, so a reworded problem is
     * still the same question.
     */
    let askedLastAttempt = new Set<string>();

    /*
     * Three attempts: the first plan, then up to two repairs.
     *
     * It was one repair, and one was not enough for a failure mode the model
     * repeats. Asked to change a task's status it would emit a mutate step with
     * no `action`, be told exactly that, and do it again — so the user saw "I
     * didn't understand" for a request that succeeded on the very next try.
     *
     * Enumerating `action` in the tool schema took that from roughly half of
     * attempts to about one in eight. A second repair is the cheap half of the
     * remainder: a repair only runs when the turn has ALREADY failed, so this
     * costs nothing on the normal path and turns a visible failure into a
     * slightly slower success.
     */
    for (let attempt = 0; attempt < 3; attempt++) {
      let raw: Record<string, unknown>;

      try {
        const provider = ProviderFactory.getProvider(settings.provider);
        /*
         * The request is built INSIDE the attempt, so the retry carries the
         * model it is retrying on rather than the one that was refused
         * (FR-11, RC-W4). `modelUsed` then becomes this loop's model.
         */
        const { result: response, modelUsed } = await withModelFallback(
          { ...settings, model },
          (attemptModel) => {
            /*
             * Recorded BEFORE the call, not after it (SA, Step 3).
             *
             * `model` below is only updated once `withModelFallback` RETURNS.
             * If the fallback attempt throws — a timeout on the code default
             * after the configured model was refused — the catch would
             * otherwise report the configured model, which is the one that did
             * not run. Diagnostics that name the wrong model on a failure are
             * exactly what FR-13 exists to prevent, and a failure is when
             * someone actually reads them.
             */
            lastModelOnWire = attemptModel;
            return provider.chatCompletion(
            {
              model: attemptModel,
              messages,
              tools: [tool],
              tool_choice: 'required',
              /*
               * Route every planner call at the same cache.
               *
               * The prefix is identical across turns and across businesses, but
               * requests still land on different machines, and a cache is per
               * machine. This key asks the provider to keep them together.
               *
               * Stamped with `plannerVersion()` so a prompt change starts a new
               * cache rather than contending with the old one — the same reason
               * that hash is already in the plan-cache key.
               */
              prompt_cache_key: `bizchat-planner-${plannerVersion()}`,
              /*
               * Locked to 0 in the Layer 2 policy, and sent from the resolved
               * value so no temperature literal is left in this file (FR-15).
               * The reason it is locked is below; it is not an operator's choice.
               */
              ...(settings.temperature !== undefined ? { temperature: settings.temperature } : {}),
              /*
               * What stops the runaway the cap below only made cheap.
               *
               * Greedy decoding at temperature 0, under an instruction prompt this
               * long, collapses into a repetition loop. It emitted a perfectly
               * good `steps` array, reached `answer`, and then produced
               * `"  " , "  " , "  " ,` until it hit the cap — invalid JSON, so the
               * user was told "I couldn't understand the request" for something as
               * ordinary as "how many meetings do I have tomorrow".
               *
               * Deterministic per question, which is why it looked like a parsing
               * bug rather than a sampling one: count-plus-a-date failed every
               * time, while counting alone and listing with a date were fine.
               *
               * Neither temperature (0.3 recovered 1 run in 4) nor tool_choice nor
               * the schema made any difference. A frequency penalty did, because
               * this is exactly the failure it exists for: measured across eight
               * representative questions, 6/8 parsed without it and 8/8 with it,
               * with nothing that previously worked regressed. Kept low — JSON is
               * legitimately repetitive, and `"field"`/`"op"`/`"value"` must stay
               * cheap to re-emit.
               */
              frequency_penalty: 0.3,
              // A plan is small — a handful of steps and one sentence. Without a
              // cap the model can run away: one Hebrew case produced 16,384
              // output tokens of invalid JSON, costing ~40x a normal turn and
              // still failing. Capping makes a runaway fail fast and cheaply
              // instead of expensively — this is the belt to the penalty's braces.
              max_tokens: MAX_PLAN_TOKENS,
            },
            buildBosCallContext(
              {
                userId: request.userId,
                area: 'chat',
                callName: 'planner',
                groupId: request.turnId,
              },
              {
                // A repair is a SECOND full-prompt call for one question. Tagged so
                // its overhead is visible: repairs were the dominant cost driver at
                // several points during development and looked identical to first
                // attempts in the data.
                activity_type: repairAttempted ? 'repair' : 'plan',
              }
            )
          );
          }
        );

        // RC-W6. From here on — the repair calls, the cache entry, every
        // `fail(...)` and `diagnostics(...)` — this is the model that RAN.
        model = modelUsed;

        promptTokens = response.usage?.prompt_tokens ?? promptTokens;
        completionTokens = response.usage?.completion_tokens ?? completionTokens;

        const call = response.choices?.[0]?.message?.tool_calls?.[0];
        if (!call) {
          return this.fail('The planner did not return a plan.', {
            model,
            entities,
            repairAttempted,
            started,
            promptTokens,
            completionTokens,
          });
        }

        try {
          raw = JSON.parse(call.function.arguments) as Record<string, unknown>;
        } catch {
          // Truncated or malformed tool arguments. Worth one retry: it is
          // usually a transient generation artefact, not a real inability.
          if (attempt === 0) {
            repairAttempted = true;
            logger.warn(
              {
                length: call.function.arguments?.length,
                // Keep a prefix: "malformed JSON" alone is unactionable, and the
                // shape of the malformation is what identifies the cause.
                sample: call.function.arguments?.slice(0, 300),
              },
              'Tool arguments were not valid JSON; retrying once'
            );
            messages.push({
              role: 'user',
              content:
                'Your previous tool call was not valid JSON. Call emit_plan again with ' +
                'complete, valid arguments and the fewest possible steps.',
            });
            continue;
          }
          return this.fail('The planner returned malformed arguments twice.', {
            model,
            entities,
            repairAttempted,
            started,
            promptTokens,
            completionTokens,
          });
        }
      } catch (err) {
        logger.error({ err, attempt }, 'Planner call failed');
        return this.fail((err as Error).message, {
          // The model that was last put on the wire, which after a fallback is
          // the code default rather than the configured one.
          model: lastModelOnWire,
          entities,
          repairAttempted,
          started,
          promptTokens,
          completionTokens,
          /*
           * The provider threw, so nothing here is a judgement about the
           * question. The caller needs that distinction to pick its sentence —
           * see `providerFailed` on PlanOutcome.
           */
          providerFailed: true,
        });
      }

      // The model may legitimately decline to guess.
      if (typeof raw.clarification === 'string' && raw.clarification.trim()) {
        /*
         * THE SECOND QUESTION CHANNEL, now counted like the first.
         *
         * Several of the new checks' repair messages name `clarification` as a
         * legal move, so this path — which predates the cycle and is the model's
         * own sentence in the owner's language — becomes a likely outcome of
         * them. It had no class, no key and no measurement, which left two
         * holes: the false-ask figure could not see the channel the cycle pushes
         * volume into, and decision 8's "never the same question twice" did not
         * apply, so the model could ask the same thing on every turn.
         *
         * The sentence is NOT re-rendered — it is already owner-facing prose and
         * ours to leave alone. What is added is a key, so the cap covers it, and
         * a class name, so the counts have a line for it. The key is derived from
         * the sentence because the model gives us nothing else to key on; a
         * reworded question therefore reads as new, which is weaker than the
         * class key the deterministic path uses and is the best available here.
         */
        const sentence = raw.clarification.trim();
        const key = modelAskKey(sentence);

        const repeated = (request.context?.asked ?? []).includes(key);

        if (repeated) {
          logger.warn(
            { userId: request.userId },
            'The model asked a question it already asked this turn-chain; the route names the page instead'
          );
        }

        return {
          ok: true,
          clarification: sentence,
          modelAskKey: key,
          modelAskRepeated: repeated,
          diagnostics: this.diagnostics({
            model,
            entities,
            repairAttempted,
            started,
            promptTokens,
            completionTokens,
          }),
        };
      }

      const coerced = coerceSteps(raw.steps);
      if (coerced.dropped > 0) {
        logger.warn({ dropped: coerced.dropped }, 'Dropped structurally empty plan steps');
      }

      const plan: Plan = {
        steps: coerced.steps,
        // The model's own sentence, wherever it put it. `raw.answer` first —
        // that is the declared place — then one recovered from inside `steps`.
        answer: (raw.answer as AnswerSpec | undefined) ??
          (coerced.salvagedAnswer as AnswerSpec | undefined),
      };

      if (!raw.answer && coerced.salvagedAnswer) {
        logger.info(
          { userId: request.userId },
          'Recovered an answer the model placed inside steps'
        );
      }

      // Canonicalise unambiguous variations (`>` -> `gt`) before judging the
      // plan, so a repair pass is spent on real problems only.
      normalizePlan(plan);

      /*
       * "The same rows as last time", filled in from the stored plan.
       *
       * Before validation, because an inherited step arrives without an entity
       * — the model was told not to repeat one — and validation would refuse it
       * on the way past.
       */
      const inherited = resolveSameRows(plan, request.context);
      if (inherited > 0) {
        logger.info({ inherited, userId: request.userId }, 'Steps inherited the previous rows');
      }

      /*
       * Put back the anchor behind a date the model worked out for itself.
       *
       * Runs BEFORE validation, not as a repair of it: the digit rule would
       * reject "2026-09-01" for a request that says only "this month", and two
       * repair rounds do not change the model's mind — 18 of 40 measured
       * failures, and two wasted calls each. The date is `start_of_month` on
       * today's clock, which is a fact rather than an opinion, so we substitute
       * it and spend the repairs on problems we cannot solve ourselves.
       */
      const anchored = anchorizeInventedDates(plan, request.message, request.timezone);
      if (anchored > 0) {
        logger.info({ anchored, userId: request.userId }, 'Restored date anchors in a plan');
      }

      /*
       * Put the declared term behind a money total built from the wrong rows.
       *
       * The same judgement as the line above, for the same reason: the problem
       * string this replaces names the one legal predicate outright, so asking
       * the model to retype it is a round trip that can fail — and on
       * "כמה כסף חייבים לי בסך הכל?" it failed 3 runs of 3, after the repair had
       * already got the hard half right. See
       * `groundMoneyTotalsInDeclaredTerms` for the gate, which is the hard
       * check's own.
       *
       * Inside the attempt loop, not before it: the measured failure was a
       * REPAIR writing a stored value where the term belonged, so a pass that
       * ran once on the first attempt would have missed it.
       */
      const groundedTotals = groundMoneyTotalsInDeclaredTerms(plan, request.message);
      if (groundedTotals > 0) {
        logger.info(
          { groundedTotals, attempt, userId: request.userId },
          'Grounded a money total in the term the catalog declares'
        );
      }

      const { problems, asks } = validatePlanWithAsks(
        plan,
        groundingRequestFor(request, userEnumLabels)
      );

      if (problems.length === 0) {
        logger.info(
          {
            userId: request.userId,
            steps: plan.steps.length,
            entities: entities ?? 'all',
            promptTokens,
            repairAttempted,
          },
          'Plan produced'
        );

        // Store only a freshly planned, valid result. Writes are never cached:
        // a mutate carries a concrete target id, so it is tenant-specific by
        // construction and would be useless — or dangerous — to replay.
        const hasWrite = plan.steps.some((s) => s.op === 'mutate' || s.op === 'for_each');
        if (!hasWrite && !contextual) {
          void cache
            .store({
              normalized: cached.normalized,
              literals: cached.literals,
              language: request.language ?? 'en',
              userId: request.userId,
              // The store embedding belongs to the turn that produced the plan.
              turnId: request.turnId,
              plan,
              model,
            })
            .catch(() => {});
        }

        return {
          ok: true,
          plan,
          diagnostics: this.diagnostics({
            model,
            entities,
            repairAttempted,
            started,
            promptTokens,
            completionTokens,
          }),
        };
      }

      const askable = asks.filter((descriptor) => shouldAskInstead(descriptor.problem));

      /*
       * SOME QUESTIONS CANNOT BE REPAIRED, SO THEY ARE ASKED AT ONCE.
       *
       * A plan call is ~1,687 ms at p50 and a repair ~1,882 ms, so a question
       * that waits for both repair rounds costs the owner about 5.3 s of
       * nothing, and latency is this cycle's ceiling. Spending it is right when
       * the model can act on what it is told; for the two classes in
       * `NO_REPAIR_ASK_CLASSES` it cannot — there is no value to repair TO, and
       * every measured repair shape for them was an evasion that produced a
       * worse answer than the question would have.
       *
       * Every other class still gets both rounds, which is what keeps the two
       * scenarios that want a correct PLAN reachable: the problem is named, the
       * model fixes it, and the question is only the fallback.
       */
      const unrepairable = askable.filter((descriptor) =>
        NO_REPAIR_ASK_CLASSES.has(descriptor.askClass)
      );

      if (unrepairable.length > 0) {
        return this.askInstead({
          askable: unrepairable,
          plan,
          request,
          userEnumLabels,
          why: 'a question no repair could answer',
          model,
          entities,
          repairAttempted,
          started,
          promptTokens,
          completionTokens,
        });
      }

      /*
       * THE SAME QUESTION TWICE IN A ROW MEANS THE REPAIR DID NOT MOVE IT.
       *
       * The first repair is worth paying for even on a class that often cannot
       * be fixed, because when it works the owner gets an answer instead of a
       * question. The SECOND one, spent on a problem the first round left
       * identical, buys nothing but 1.9 s.
       */
      const repeatedAsk =
        attempt > 0 && askable.some((descriptor) => askedLastAttempt.has(askKey(descriptor)));

      if (repeatedAsk) {
        return this.askInstead({
          askable,
          plan,
          request,
          userEnumLabels,
          why: 'the repair left the same question outstanding',
          model,
          entities,
          repairAttempted,
          started,
          promptTokens,
          completionTokens,
        });
      }

      // Not `attempt === 0`: with a third iteration available, stopping the
      // repair after the first one would leave the extra attempt unused.
      if (attempt < 2) {
        // Feed the exact problems back. A machine-readable repair message is far
        // more effective than "that was wrong, try again".
        repairAttempted = true;
        logger.warn({ problems, attempt }, 'Plan failed validation; attempting a repair');

        askedLastAttempt = new Set(askable.map((descriptor) => askKey(descriptor)));

        messages.push({
          role: 'assistant',
          content: `emit_plan(${JSON.stringify(raw)})`,
        });
        /*
         * "INVALID" IS FOR A PLAN THAT CANNOT RUN, not for one that may not be
         * what was asked.
         *
         * Every problem used to arrive under "That plan is invalid", including
         * the soft ones, which are comparisons between a plan and a sentence
         * rather than defects — and asserting invalidity about a correct plan
         * teaches the loop to change a plan that was right. The problems
         * themselves are unchanged; only the frame around them distinguishes the
         * two kinds now.
         *
         * Both frames live in `repairInstruction`, which also asks for the
         * whole plan back — see its own note for the measurement.
         */
        messages.push({
          role: 'user',
          content: repairInstruction(problems, problems.every(isSoftProblem)),
        });
        continue;
      }

      /*
       * Repairs are spent. If everything still outstanding is SOFT, ship it.
       *
       * Soft problems are all about the answer SENTENCE, and the renderer has a
       * fallback for having none. Refusing here would replace a thin answer
       * with no answer — measured, that was 31 turns of 297 turning into "I
       * didn't quite follow that" where they had shown a bare count. The rule
       * is there to push the model, not to punish the user when it will not
       * move.
       *
       * One of them is not survivable as written, though: a sentence on a
       * read-only plan that cites no step is a claim about data nobody read,
       * and "הוספת סקשן של המלצות" — a section was added — shipped to the user
       * over a plan that added nothing. A MISSING sentence costs detail; a
       * FALSE one costs trust. So that sentence is dropped rather than shown,
       * and the renderer's fallback answers from what the plan really found.
       */
      if (problems.every(isSoftProblem)) {
        /*
         * A filter the user never asked for degrades to a QUESTION, not to a
         * thinner answer.
         *
         * "Show me invoices that are archived" survives every repair as
         * `status eq "cancelled"`, and shipping it answers "you have 1 invoices
         * in the archive" — a real cancelled invoice under a label the user is
         * about to act on. Refusing outright would give them nothing. Asking
         * names what could not be resolved, which is more than either.
         */
        const askInstead = problems.filter(shouldAskInstead);

        if (askInstead.length > 0) {
          /*
           * An askable problem with no descriptor to phrase it: ASK ANYWAY.
           *
           * It should be unreachable — every prefix in the ask table is pushed by
           * a check that also pushes a descriptor, and a guard asserts it — but
           * the failure mode decided what to do here. This branch used to log and
           * fall through, which SHIPS the plan, and since these five classes
           * became soft that meant an invented date, a fabricated threshold or an
           * unauthorised fan-out would reach the owner on a descriptor bug: the
           * exact inversion of the rule this cycle is built on. The renderer
           * already has a class-independent question for a sentence it cannot
           * compose, so the worst outcome is a vague question rather than a
           * confident wrong answer.
           *
           * It must still never return the problem string as the question: that
           * is what put "a declared grouping was bypassed." in front of an owner
           * and into the next prompt.
           */
          const synthesised: AskDescriptor[] = askable.length
            ? askable
            : askInstead.map((problem) => ({
                askClass: askClassFor(problem) ?? 'ungrounded_filter_value',
                entity: '',
                problem,
              }));

          if (askable.length === 0) {
            logger.error(
              { problems: askInstead },
              'Askable problem carried no ask descriptor; asking generically rather than shipping'
            );
          }

          return this.askInstead({
            askable: synthesised,
            plan,
            request,
            userEnumLabels,
            why: 'repairs spent on a value the user never said',
            model,
            entities,
            repairAttempted,
            started,
            promptTokens,
            completionTokens,
          });
        }

        if (problems.some((p) => p.startsWith('answer.text cites no step.')) && plan.answer) {
          logger.warn(
            { text: plan.answer.text },
            'Dropped an answer sentence that cited no step — it could only assert what was never read'
          );
          delete (plan as { answer?: unknown }).answer;
        }

        logger.warn({ problems }, 'Accepting a plan with soft problems after repairs');

        return {
          ok: true,
          plan,
          diagnostics: this.diagnostics({
            model,
            entities,
            repairAttempted,
            started,
            promptTokens,
            completionTokens,
          }),
        };
      }

      return this.fail(`Plan failed validation: ${problems.join('; ')}`, {
        model,
        entities,
        repairAttempted,
        started,
        promptTokens,
        completionTokens,
      });
    }

    return this.fail('Planner exhausted attempts.', {
      model,
      entities,
      repairAttempted,
      started,
      promptTokens,
      completionTokens,
    });
  }

  /**
   * End the turn with a question instead of an answer.
   *
   * One place, because three paths reach it and they must behave identically: a
   * class no repair could help (asked at once), a repair that left the same
   * question outstanding, and repairs exhausted. Each of them must return NO
   * PLAN — the route treats a question as the whole turn, and a plan beside it
   * would be a second answer to a question nobody has answered yet. That is also
   * what stops a write the owner never authorised from shipping: these classes
   * are soft, so the accept-soft-problems branch would ship the plan if this
   * returned anything else.
   */
  private askInstead(args: {
    askable: AskDescriptor[];
    plan: Plan;
    request: PlanRequest;
    userEnumLabels?: UserEnumLabels;
    why: string;
    model: string;
    entities?: string[];
    repairAttempted: boolean;
    started: number;
    promptTokens?: number;
    completionTokens?: number;
  }): PlanOutcome {
    /*
     * NEVER THE SAME QUESTION TWICE.
     *
     * The chat may ask as often as it needs to, with no cap — the failure to
     * prevent is repetition, not length. So the most constraining ask whose
     * CLASS has not already been asked this turn-chain wins; if every candidate
     * has been asked, the turn stops and names the page, which is a dead end the
     * owner can act on rather than a loop.
     */
    const chosen = chooseAsk(args.askable, args.request.context?.asked);

    if (!chosen) {
      // Unreachable: every caller filters a non-empty list. Fail rather than
      // ship, for the reason the generic-question branch exists.
      return this.fail('Planner asked with nothing to ask about.', args);
    }

    const { descriptor, exhausted } = chosen;

    logger.warn(
      {
        userId: args.request.userId,
        askClass: descriptor.askClass,
        askKey: askKey(descriptor),
        exhausted,
        why: args.why,
        problem: descriptor.problem,
      },
      exhausted
        ? 'Every question this turn could ask has already been asked; naming the page instead'
        : 'Asking the user instead of answering on a value they never said'
    );

    const ask: PlanAsk = {
      descriptor,
      exhausted,
      /*
       * The plan we are NOT running, for the false-ask measurement only.
       *
       * It rides on the ask rather than on `plan`, which stays empty on this
       * path on purpose, and the route puts it in the development-only
       * `debug.suppressedPlan` — never in `debug.plan`, which the eval harness
       * reads as the plan that shipped.
       */
      suppressedSteps: args.plan.steps,
      // Loaded once for this turn, for the prompt. The renderer needs the same
      // map to say a per-user value in the owner's own word, and the route would
      // otherwise read the same table again on every ask.
      userEnumLabels: args.userEnumLabels,
    };

    return {
      ok: true,
      ask,
      // `diagnostics` reports cache: 'miss' itself, which is what a turn that
      // reached the planner is.
      diagnostics: this.diagnostics(args),
    };
  }

  private diagnostics(args: {
    model: string;
    entities?: string[];
    repairAttempted: boolean;
    started: number;
    promptTokens?: number;
    completionTokens?: number;
  }): PlanOutcome['diagnostics'] {
    return {
      model: args.model,
      catalogVersion: CATALOG_VERSION,
      entitiesOffered: args.entities ?? ['<all>'],
      promptTokens: args.promptTokens,
      completionTokens: args.completionTokens,
      repairAttempted: args.repairAttempted,
      durationMs: Date.now() - args.started,
      cache: 'miss',
    };
  }

  private fail(
    error: string,
    args: {
      model: string;
      entities?: string[];
      repairAttempted: boolean;
      started: number;
      promptTokens?: number;
      completionTokens?: number;
      /** Set only where the provider call threw — see PlanOutcome. */
      providerFailed?: boolean;
    }
  ): PlanOutcome {
    return {
      ok: false,
      error,
      ...(args.providerFailed ? { providerFailed: true } : {}),
      diagnostics: this.diagnostics(args),
    };
  }
}

/**
 * A cap key for a question the model wrote itself.
 *
 * Normalised and truncated: the same sentence twice must produce the same key,
 * and the key is only ever compared with itself. Prefixed so it can never
 * collide with a deterministic class key, which is `class:entity.field`.
 */
function modelAskKey(sentence: string): string {
  const normalised = sentence
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

  return `model:${normalised}`;
}

/**
 * What the grounding checks may read about this turn.
 *
 * Assembled here rather than in the validator because only the planner holds the
 * conversation. The boundary is the interesting part and it is deliberate: this
 * message, the question we are awaiting an answer to, and the IMMEDIATELY
 * previous utterance. Two turns back is excluded, which is what lets an
 * inherited filter nobody restated be noticed.
 *
 * `context.turns` holds previous turns only — the route appends the current one
 * after planning — so the last element is the turn before this one.
 *
 * NOTE, so nobody reads it as a bug: a question we asked re-enters the haystack
 * through `pendingQuestion`, so any value word IN THAT SENTENCE counts as said
 * on the next turn. For most classes the sentence carries only a field label, so
 * nothing is widened; the one that does embed value labels is the dropped
 * grouping, whose question resolves a term into the values it stands for. The
 * values OFFERED as chips are not in the sentence — they ride in
 * `clarificationOptions` — but a tapped chip sends its label as the owner's own
 * next message, which is the point: their reply is then theirs.
 */
function groundingRequestFor(
  request: PlanRequest,
  userEnumLabels?: UserEnumLabels
): GroundingRequest {
  const context = request.context;
  const turns = context?.turns ?? [];

  /*
   * `lastAnswer` ONLY when the plan behind it aggregated something.
   *
   * It is used to REFUSE grounding — a figure we worked out is not a value any
   * row holds — and that reasoning only applies to a total. The figures in an
   * answer about rows are the rows' own values, and refusing those would be
   * refusing the user their own data.
   */
  const aggregated = (context?.lastPlan?.steps ?? []).some((step) => {
    const read = step as { op?: string; agg?: { fn?: string } };
    return read.op === 'compute' && Boolean(read.agg?.fn) && read.agg?.fn !== 'count';
  });

  return {
    message: request.message,
    pendingQuestion: context?.pendingQuestion,
    previousUtterance: turns.length > 0 ? turns[turns.length - 1]?.utterance : undefined,
    lastAnswer: aggregated ? context?.lastAnswer : undefined,
    userEnumLabels,
    // Read only to tell a filter this turn inherited from one it asked for.
    lastPlanSteps: context?.lastPlan?.steps,
  };
}

let singleton: BizQLPlanner | null = null;

export function getBizQLPlanner(): BizQLPlanner {
  if (!singleton) singleton = new BizQLPlanner();
  return singleton;
}

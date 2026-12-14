/**
 * Business OS chat — v4.
 *
 * POST /api/business-os/chat-v4
 *
 * The whole turn:
 *
 *   message → planner (1 small LLM call) → validate → compile → execute → render
 *
 * Only the first step involves a model. Everything after it is deterministic and
 * catalog-driven, which is what makes the turn cheap, testable and safe.
 *
 * Compared with what it replaces:
 *   chat-v2  1–11 gpt-4o calls/turn, ~285-line prompt re-sent each iteration,
 *            ~10 DB queries of unused context, plus a second call for prose.
 *   chat-v3  1 call, but 33 tool schemas serialised every turn, and a regex
 *            classifier backed by 230 canned sentences.
 *   v4       1 call, ~1,400 input tokens, no phrasing examples anywhere, and the
 *            answer sentence rides in the plan so there is no second call.
 *
 * @module app/api/business-os/chat-v4
 */

import { NextRequest, NextResponse } from 'next/server';
import { resolveUserCurrency } from '@/lib/business-os/userCurrency';
import { supabaseServer } from '@/lib/supabaseServer';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { getBizQLPlanner } from '@/lib/business-os/bizql/planner/Planner';
import { loadUserEnumLabels } from '@/lib/business-os/bizql/planner/catalogPrompt';
import { recipientSummary } from '@/lib/business-os/bizql/mutate/previewSummary';
import { parseSpokenDate } from '@/lib/business-os/bizql/mutate/spokenDate';
import { runBusinessQuery } from '@/lib/business-os/bizql';
import {
  BizQLValidationError,
  ResultSetTooLargeError,
  type QueryResult,
} from '@/lib/business-os/bizql/types';
import { renderAnswer, type RenderedAnswer } from '@/lib/business-os/bizql/render/AnswerRenderer';
import {
  describeFilters,
  ALTERNATIVE_KINDS,
  describePlan,
  isMoneyStep,
  type Alternative,
  type Understanding,
} from '@/lib/business-os/bizql/render/describePlan';
import { describeAsk, describeDeadEnd } from '@/lib/business-os/bizql/render/describeAsk';
import { askKey } from '@/lib/business-os/bizql/planner/askDescriptor';
import { applyAlternative } from '@/lib/business-os/bizql/render/applyAlternative';
import { defaultScopeFor } from '@/lib/business-os/bizql/defaultScope';
import { explainEmptyTotal, siblingCounts } from '@/lib/business-os/bizql/render/siblingCounts';
import { getVerifiedQuestions } from '@/lib/business-os/bizql/planner/VerifiedQuestions';
import { getPlanCache, type CacheLayer } from '@/lib/business-os/bizql/cache/PlanCache';
import { isUuid } from '@/lib/business-os/llm/callCatalog';
import { isBosLlmAreaEnabled } from '@/lib/business-os/llm/modelSettings';
import { chatUnavailableMessage } from '@/lib/business-os/llm/aiUnavailableMessages';
import { runAiAction, type AiActionHandle } from '@/lib/business-os/llm/aiActionAudit';
import {
  getConversationMemory,
  type ConversationContext,
  withoutRepeatedAnswer,
} from '@/lib/business-os/bizql/memory/ConversationMemory';
import { executeMutate, requiresConfirmation } from '@/lib/business-os/bizql/mutate/MutateExecutor';
import { MissingFieldsError } from '@/lib/business-os/bizql/types';
import { checkBudget } from '@/lib/business-os/bizql/telemetry/ChatBudget';
import { resolveBusinessTimezone } from '@/lib/business-os/businessDay';
import {
  getConfirmationStore,
  readConfirmationReply,
} from '@/lib/business-os/bizql/mutate/ConfirmationStore';
import {
  getPendingFillStore,
  isCancelMessage,
} from '@/lib/business-os/bizql/mutate/PendingFillStore';
import { analyse } from '@/lib/business-os/bizql/analyse/AnalysisService';
import { executeForEach } from '@/lib/business-os/bizql/mutate/ForEachExecutor';
import {
  applyClaimedMutate,
  applyFrozenWrites,
} from '@/lib/business-os/bizql/mutate/applyWrites';
import { resolveEmailBranding } from '@/lib/email/branding';
import {
  pinChoice,
  resolveWrites,
  type ResolvedWrite,
  type StepNames,
  type WriteResolution,
} from '@/lib/business-os/bizql/mutate/resolveWrites';
import {
  getPendingChoiceStore,
  readChoiceReply,
  shouldGiveUp,
  type PendingChoice,
} from '@/lib/business-os/bizql/mutate/PendingChoiceStore';
import type {
  FindQuery,
  FindResult,
  ForEachQuery,
  MutateQuery,
  QueryRow,
} from '@/lib/business-os/bizql/types';
import { CATALOG, CATALOG_VERSION } from '@/lib/business-os/catalog';
import type { Plan } from '@/lib/business-os/bizql/planner/Planner';
// Shadow-mode entitlements. Imports only the logger and the mode flag at module
// scope (RC-7), so a broken entitlement config cannot affect this route's cold
// start while the feature is off.
import { shadowChatPlan } from '@/lib/business-os/entitlements/shadow';

/**
 * What a completed write is called, in the reader's language.
 *
 * The planner writes its answers in the user's language, so a Hebrew
 * conversation ended in a Hebrew sentence — except after a confirmed write,
 * where this route composed "Done — …" itself and the one English word in the
 * thread was the one confirming money or records had changed.
 */
const WRITE_DONE: Record<string, string> = {
  en: 'Done',
  he: 'בוצע',
  es: 'Hecho',
};

/** And what DECLINING one is called — the other half of the same exchange. */
const WRITE_CANCELLED: Record<string, string> = {
  en: 'Cancelled — nothing was changed.',
  he: 'בוטל — שום דבר לא שונה.',
  es: 'Cancelado — no se cambió nada.',
};

function writeDone(language: string): string {
  return WRITE_DONE[language] ?? WRITE_DONE.en;
}

function writeCancelled(language: string): string {
  return WRITE_CANCELLED[language] ?? WRITE_CANCELLED.en;
}

/**
 * Name the fields a write is still missing, in the reader's language.
 *
 * The label is what the user is shown; the column is where the answer is
 * written. Both come from the catalog, so neither is spelled out here — asking
 * for "title" and then writing to `title` are the same fact, and keeping them
 * together is what stops a rename from silently breaking the fill.
 */
function describeFields(
  entityKey: string,
  keys: string[],
  language: string
): Array<{ key: string; label: string }> {
  const entity = CATALOG.entities[entityKey];

  return keys.map((key) => ({
    key,
    label: entity?.fields[key]?.labels[language as 'en'] ?? entity?.fields[key]?.labels.en ?? key,
  }));
}

/**
 * What the chat says when it cannot answer, in the reader's language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Every one of these was English, and two spliced the validator's own words
 * into the reply. A Hebrew conversation ended in:
 *
 *   "I can't do that yet — 'emails' has no action 'send'. Available: none."
 *
 * which names internal entities and actions the user has never heard of and
 * reads like the platform broke. It did not: the request was for something the
 * product genuinely cannot do yet, and saying so plainly is the whole job.
 *
 * The technical detail is not lost — it stays in the logs and in the dev-only
 * `debug` block, where the people who can act on it will look. What reaches the
 * user is one clear sentence about what happened and what to try.
 * ─────────────────────────────────────────────────────────────────────────────
 */
type ChatErrorKey = 'cannotYet' | 'notUnderstood' | 'tooMuchData' | 'unexpected';

const CHAT_ERRORS: Record<ChatErrorKey, Record<string, string>> = {
  /** The request was understood; the product cannot do it. */
  cannotYet: {
    en: "I can't do that yet. It isn't something I can handle at the moment — try asking for it a different way, or do it from the relevant screen.",
    he: 'זה עדיין לא משהו שאני יודע לעשות. אפשר לנסח את הבקשה אחרת, או לבצע את הפעולה מהמסך המתאים.',
    es: 'Todavía no puedo hacer eso. Prueba a pedirlo de otra forma, o hazlo desde la pantalla correspondiente.',
  },
  /** The request was not understood well enough to plan. */
  notUnderstood: {
    en: "I didn't quite follow that. Could you say it another way?",
    he: 'לא הצלחתי להבין את הבקשה. אפשר לנסח אותה אחרת?',
    es: 'No terminé de entenderlo. ¿Puedes decirlo de otra manera?',
  },
  /** Understood, but too broad to answer safely. */
  tooMuchData: {
    en: 'That covers too much data to answer in one go. Try narrowing it — a date range, or a specific status.',
    he: 'הבקשה מכסה יותר מדי נתונים לתשובה אחת. כדאי לצמצם — טווח תאריכים, או סטטוס מסוים.',
    es: 'Eso abarca demasiados datos para responder de una vez. Prueba a acotarlo — un rango de fechas, o un estado concreto.',
  },
  /**
   * Something actually went wrong on our side.
   *
   * Worded as a delay, not a fault. "Something went wrong" / "משהו השתבש"
   * reads as breakage to someone whose business records are in here, and
   * invites them to worry about their data rather than simply try again — a
   * transient failure should not sound like a lost invoice.
   */
  unexpected: {
    en: "I couldn't complete that just now. Please try again in a moment.",
    he: 'לא הצלחתי להשלים את הבקשה כרגע. אפשר לנסות שוב בעוד רגע.',
    es: 'No pude completarlo ahora mismo. Inténtalo de nuevo en un momento.',
  },
};

/**
 * Can a document belong to this write?
 *
 * True for a write that CREATES a row on an entity with a document field —
 * today, a quote. An update has whatever document it already had, and offering
 * to attach one there would be a different feature: replacing a file the client
 * may already be holding.
 */
function acceptsAttachment(steps: Array<{ entity: string; action: string }>): boolean {
  return steps.some((step) => {
    const entity = CATALOG.entities[step.entity];
    if (!entity?.fields.document_id?.writable) return false;

    return step.action === 'create' || step.action === 'create_and_send';
  });
}

function chatError(key: ChatErrorKey, language: string): string {
  return CHAT_ERRORS[key][language] ?? CHAT_ERRORS[key].en;
}

/** How the narrower reading is offered, in the reader's language. */
const ONLY: Record<string, string> = { en: 'only', he: 'רק', es: 'solo' };

const logger = createLogger({ module: 'BusinessChatV4' });
const auditTrail = AuditTrailService.getInstance();

const RequestSchema = z.object({
  message: z.string().min(1).max(2000),
  /** Optional override; otherwise taken from the user's business profile. */
  language: z.enum(['en', 'he', 'es']).optional(),
  /**
   * A tap on one of the alternatives offered beside the last answer.
   *
   * Deliberately tiny: which step, which field, which value. The PLAN it
   * applies to is the one this server stored for this user — never one posted
   * by the client — and every field here is checked against the catalog before
   * anything runs. See applyAlternative.
   */
  alternative: z
    .object({
      stepId: z.string().min(1).max(8),
      field: z.string().min(1).max(64),
      value: z.string().min(1).max(64),
      /*
       * Derived from the renderer's own list, never re-typed.
       *
       * This was `['enum','aggregate_field']` while the route itself built
       * chips of kind `previous_filters` — so the one affordance offered for
       * this system's most-documented ambiguity was rejected here, and every
       * user who tapped it got "Invalid request".
       */
      kind: z.enum(ALTERNATIVE_KINDS),
      label: z.string().max(120).optional(),
    })
    .optional(),
  /**
   * A tap on one of the rows offered in answer to "which one?".
   *
   * Tiny for the same reason `alternative` is: the client names WHICH row, never
   * what to do with it. The write it pins into is the one this server parked for
   * this user, and `rowId` is accepted only if it is one of the candidate ids
   * that server showed — so a posted id cannot reach a row the user was never
   * offered.
   */
  pick: z
    .object({
      choiceId: z.string().uuid(),
      rowId: z.string().min(1).max(64),
    })
    .optional(),
});

interface ChatV4Response {
  success: boolean;
  answer?: RenderedAnswer;
  /** Set when a write is parked awaiting an explicit yes. */
  confirmation?: {
    id: string;
    message: string;
    preview: string[];
    /**
     * Whether a document can be attached before approving.
     *
     * Decided here, from the catalog, because the client has no way to know
     * which writes have a document field — and reading it off the preview text
     * would break the first time the wording changed.
     */
    canAttach?: boolean;
  };
  /** Set when the request was too ambiguous to plan — ask, never guess. */
  clarification?: string;
  /**
   * The values a clarification offers, when there are few enough to show.
   *
   * Additive: a clarification without them renders exactly as it always has, as
   * a plain message. With them it renders through the same chip component the
   * "did you mean" and "which David" flows already use, and a tap sends the
   * LABEL back as an ordinary message — so the transcript stays in one language
   * and the reply resolves through the pending question like any other answer.
   */
  clarificationOptions?: Array<{ value: string; label: string }>;
  /**
   * What the query actually did, and how to correct it in one tap.
   *
   * Present only when it earns its place — there is something to correct, the
   * answer came back empty, or this turn WAS a correction. On a plainly
   * successful turn it would be noise beside an answer nobody doubts.
   */
  understood?: Understanding;
  /**
   * Set when a write named a row that resolved to none, or to more than one.
   *
   * Carries the FACTS only — which entity, how many matched — and no sentence.
   * The client owns the wording, because it already owns a translation
   * dictionary; a message written here would need one string per language per
   * outcome, which is the pattern this stack replaced.
   */
  choice?: {
    kind: 'none' | 'ambiguous';
    entity: string;
    total: number;
    /**
     * Present ONLY when the write was parked and a pick will resume it.
     *
     * Its absence is meaningful: it says this question costs the write, which is
     * what `kind: 'none'` still means — there is nothing to pick from.
     */
    choiceId?: string;
    /** Positionally aligned with `answer.rows`. The only ids a pick may name. */
    options?: Array<{ id: string; label: string }>;
    /** True when this is a re-ask after a reply that matched no candidate. */
    retry?: boolean;
  };
  /**
   * How much of today's allowance is left.
   *
   * Present on EVERY response, not only when the limit is hit — a wall the user
   * did not see coming reads as a broken product, so the client can warn early.
   * Counted in questions rather than tokens because cost per question is nearly
   * constant here, and a person can act on questions.
   */
  budget?: {
    used: number;
    limit: number;
    remaining: number;
    warn: boolean;
    blocked: boolean;
    resetsAt: string;
  };
  /**
   * Set when a write is missing values the action requires.
   *
   * Field labels are resolved from the catalog in the user's language, so the
   * client supplies one framing sentence and never a string per field.
   */
  needs?: {
    entity: string;
    action: string;
    fields: Array<{ key: string; label: string }>;
  };
  error?: string;
  debug?: {
    catalogVersion: string;
    model: string;
    promptTokens?: number;
    completionTokens?: number;
    repairAttempted: boolean;
    planningMs: number;
    executionMs: number;
    /** Which layer answered: exact / semantic / miss. */
    cache: CacheLayer;
    plan?: unknown;
    /**
     * The plan a clarification suppressed. Development only, and never `plan`.
     *
     * The eval harness reads `debug.plan` as the plan that SHIPPED, so putting a
     * suppressed plan there would be asserted as though it had run and would
     * invert every scenario that expects a question. It lives in its own field
     * for one consumer: the false-ask measurement, which compares it against the
     * scenario's own expectation to see whether the question was worth asking.
     */
    suppressedPlan?: unknown;
    /** Which family asked, so the false-ask figure can be read per family. */
    askClass?: string;
  };
}

/**
 * One chat turn is one AI action (Layer 3, FR-9): its LLM calls — planner,
 * analysis, repairs and embeddings — are summarised into ONE audit entry,
 * grouped by the turn id. The turn itself is `handleChatTurn`, unchanged; this
 * wrapper only opens the action and returns its response untouched.
 */
export async function POST(request: NextRequest): Promise<NextResponse<ChatV4Response>> {
  // `x-correlation-id` is supplied by the caller and need not be a uuid, but
  // `token_usage.session_id` is a uuid column — a free-form value is dropped, and
  // with it the ability to group a turn's cost. Keep the caller's id for log
  // correlation, and use a uuid for the turn.
  const incomingCorrelationId = request.headers.get('x-correlation-id');
  const turnId = isUuid(incomingCorrelationId) ? incomingCorrelationId : crypto.randomUUID();

  return runAiAction(
    {
      area: 'chat',
      actionType: 'chat_turn',
      groupId: turnId,
      trigger: 'user',
      correlationId: incomingCorrelationId ?? undefined,
    },
    (h) => handleChatTurn(request, turnId, h)
  );
}

async function handleChatTurn(
  request: NextRequest,
  turnId: string,
  h: AiActionHandle
): Promise<NextResponse<ChatV4Response>> {
  const incomingCorrelationId = request.headers.get('x-correlation-id');
  const correlationId = incomingCorrelationId ?? turnId;
  const requestLogger = logger.child({ correlationId });

  /*
   * The reader's language, reachable from the catch below.
   *
   * `language` is resolved inside the try, after the profile is read — so the
   * error paths that matter most, the unexpected ones, had no way to know what
   * language to apologise in. Held out here and assigned as soon as it is
   * known, defaulting to English only if the failure happened before that.
   */
  let resolvedLanguage = 'en';

  try {
    // 1. Authenticate. userId comes from the session and is the ONLY source of
    //    tenant scoping — the compiler injects it and never reads it from input.
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    // The turn's audit entry is recorded against the session user (FR-3).
    h.setAccount(user.id);

    // 2. Validate input
    const parsed = RequestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid request' },
        { status: 400 }
      );
    }
    const { message, alternative, pick } = parsed.data;

    // 3. Load presentation preferences. Language, currency and timezone drive
    //    the renderer, so no formatting is hardcoded per locale.
    /*
     * Three independent reads, together.
     *
     * They were sequential, and the middle one read a column that does not
     * exist. `business_profiles.timezone` has never been a column — so
     * `profile?.timezone ?? 'UTC'` was not a fallback for the unusual case, it
     * was the answer for EVERY business, on every turn. A business three hours
     * ahead asking "how many bookings today?" in the evening was answered about
     * yesterday, and the date machinery underneath is correct and tested, so
     * the symptom looked like intermittent planner flakiness.
     *
     * The clock lives on `user_preferences`, and `resolveBusinessTimezone` is
     * the same resolver the daily briefing uses — one business clock, rather
     * than a second opinion in the chat.
     *
     * Note the currency line below: the identical phantom-column bug was found
     * and fixed one field over, and this one was not.
     */
    const [profileResult, preferencesResult, currency] = await Promise.all([
      businessProfileRepository.findByUserId(user.id),
      supabaseServer
        .from('user_preferences')
        .select('timezone')
        .eq('user_id', user.id)
        .maybeSingle(),
      resolveUserCurrency(supabaseServer, user.id),
    ]);

    const profile = profileResult.data;
    const language = parsed.data.language ?? (profile?.language as 'en' | 'he' | 'es') ?? 'en';
    resolvedLanguage = language;
    const { timezone } = resolveBusinessTimezone({
      preferencesTimezone: preferencesResult.data?.timezone as string | null | undefined,
    });

    // 3b. Budget. Checked BEFORE planning, because planning is the cost — and
    //     before the pending-write branch, so a user at their limit can still
    //     confirm or cancel something already parked. Refusing a "yes" would
    //     leave a write in limbo through no fault of theirs.
    const budget = await checkBudget(user.id);

    const budgetPayload = {
      used: budget.turnsUsed,
      limit: budget.turnsLimit,
      remaining: budget.turnsRemaining,
      warn: budget.warn,
      blocked: !budget.allowed,
      resetsAt: budget.resetsAt,
    };

    const confirmations = getConfirmationStore();
    const choices = getPendingChoiceStore();

    /**
     * Ask which row was meant, and park the write while the user answers.
     *
     * Both halves matter. The FACTS go to the client, which owns the wording —
     * unchanged, and the reason there is still no sentence written here. What is
     * new is that the write itself is kept: before this, the resolved command was
     * dropped and the user's "the second one" was planned from scratch as a fresh
     * request, which is how answering a question could change what it was a
     * question about.
     *
     * `none` is deliberately NOT parked. There are no candidates to pick from, so
     * parking would leave the user inside a question they cannot answer, and the
     * store refuses it anyway.
     */
    const askChoice = async (
      resolution: Extract<WriteResolution, { status: 'choice' }>,
      args: {
        sources: FindQuery[];
        answerText?: string;
        utterance: string;
        debug?: ChatV4Response['debug'];
        /** Set when this is a re-ask after a reply that matched no candidate. */
        retry?: boolean;
        attempts?: number;
        onAsked?: (question: string) => Promise<void>;
      }
    ): Promise<NextResponse<ChatV4Response>> => {
      const rendered = renderAnswer(
        undefined,
        [{ id: 'r', op: 'find', entity: resolution.entity } as FindQuery],
        [
          {
            op: 'find',
            entity: resolution.entity,
            rows: resolution.rows,
            truncated: false,
          } as FindResult,
        ],
        { language, timezone, currency }
      );

      let parked: PendingChoice | undefined;

      if (resolution.kind === 'ambiguous' && resolution.candidates.length > 0) {
        parked = await choices.park({
          userId: user.id,
          entity: resolution.entity,
          kind: resolution.kind,
          total: resolution.total,
          candidates: resolution.candidates,
          slot: resolution.slot,
          steps: resolution.steps,
          names: resolution.names,
          sources: args.sources,
          answerText: args.answerText,
          utterance: args.utterance,
          language,
          attempts: args.attempts,
        });
      }

      // Recorded for the same reason the `clarification` branch does it: the
      // transcript should show a question was asked. The parked choice above is
      // what actually resolves the next turn — this is only the record.
      await args.onAsked?.(`asked which ${resolution.entity}`);

      return NextResponse.json({
        success: true,
        answer: { ...rendered, text: '' },
        choice: {
          kind: resolution.kind,
          entity: resolution.entity,
          total: resolution.total,
          choiceId: parked?.choiceId,
          /* The label, and the line that tells two of them apart. See
             `ResolvedCandidate.detail` — a choice exists because several rows
             answered to the same words, so the name alone cannot settle it. */
          options: parked?.candidates.map((c) => ({ id: c.id, label: c.label, detail: c.detail })),
          retry: args.retry,
        },
        budget: budgetPayload,
        debug: args.debug,
      });
    };

    /**
     * Preview a fully-resolved write, then park it for a yes or apply it.
     *
     * Called from two places that must behave identically: the turn that planned
     * the write, and the turn that finished resolving it after the user said
     * which row they meant. Anything decided here — the confirmation policy, the
     * missing-field question, the fan-out freeze — has to be the same on both, or
     * a write would be safer depending only on whether it needed a question.
     *
     * Takes `sources` and `answerText` rather than reading them off a plan: a
     * resume turn never had one.
     */
    /*
     * EVERY CALL TO THE TWO HELPERS BELOW MUST BE `return await`, NOT `return`.
     *
     * They are async functions called from inside this handler's try/catch, and
     * `return fn()` hands the caller the promise instead of awaiting it — so a
     * rejection sails straight past the catch, past `runAiAction`, and out to
     * Next, which answers with an HTML error page. The client then fails on
     * `response.json()` and shows "Sorry, I couldn't process that", which is the
     * one message that tells you nothing about what happened.
     *
     * It cost two bug reports. A write that named a contact by description
     * raised an ordinary `BizQLValidationError` — the kind this handler already
     * turns into a readable sentence — and the user got the generic client error
     * instead, with the real message visible only in the server log.
     *
     * Not a style preference: `return await` inside a try IS the semantic.
     */
    const completeWrites = async (args: {
      /** The planner's own steps — the confirmation policy is read off these. */
      writes: Array<MutateQuery | ForEachQuery>;
      resolved: ResolvedWrite[];
      /** The find steps a `for_each.over` names. */
      sources: FindQuery[];
      answerText?: string;
      utterance: string;
      debug?: ChatV4Response['debug'];
      onAsked?: (question: string) => Promise<void>;
      /**
       * The approval this write belongs to, when there is one — a parked choice
       * the user just answered.
       *
       * Its presence is what makes the direct-apply branch deduplicable. On the
       * turn that PLANNED the write there is no such id and deliberately no
       * substitute: the only per-request id is the turn id, which differs
       * between two submissions and so would protect nothing, and keying on the
       * message would stop a user legitimately saying "mark it done" twice.
       */
      planId?: string;
    }): Promise<NextResponse<ChatV4Response>> => {
      const previews: string[] = [];
      const frozenRows: Record<string, QueryRow[]> = {};

      for (const { step, targetName, referenceNames } of args.resolved) {
        if (step.op === 'for_each') {
          // Resolve the target rows NOW and freeze them. The user must confirm a
          // concrete set of people, not a query that might match a different set
          // by the time they say yes.
          const source = args.sources.find((s) => s.id === step.over);
          if (!source) {
            throw new BizQLValidationError([
              `for_each 'over' must reference an earlier find step; '${step.over}' is not one.`,
            ]);
          }

          const rows = await runBusinessQuery(source, {
            userId: user.id,
            timezone,
            language,
            consumer: 'chat',
          });
          if (rows.op !== 'find') continue;

          frozenRows[step.id ?? ''] = rows.rows;

          const preview = await executeForEach(
            step,
            rows.rows,
            { userId: user.id, timezone, language, consumer: 'chat' },
            { planId: 'preview', dryRun: true, language }
          );

          previews.push(
            recipientSummary(
              preview.attempted,
              preview.items.map((i) => i.target ?? i.id),
              language
            )
          );
          continue;
        }

        // Dry run validates and describes without touching anything.
        try {
          const result = await executeMutate(
            step,
            { userId: user.id, timezone, language, consumer: 'chat' },
            { dryRun: true, language, targetName, referenceNames, utterance: args.utterance }
          );
          previews.push(result.preview ?? `${step.entity}.${step.action}`);
        } catch (err) {
          // "add a new service" is a reasonable thing to say — it just does not
          // yet contain a name or a duration. Asking is the correct outcome, and
          // deciding it here rather than in the prompt is what makes it happen
          // every time instead of most of the time.
          if (!(err instanceof MissingFieldsError)) throw err;

          // Labelled from the catalog, in the user's language, so the client
          // needs one framing sentence rather than a string per field.
          const wanted = describeFields(err.entity, err.fields, language);

          /*
           * Park the write. This branch used to return `needs` and keep NOTHING
           * — not the question, not even the turn — which is the whole bug: the
           * user's answer came back as a fresh request and was planned instead
           * of filled. See PendingFillStore for why context in the prompt was
           * not enough to fix it.
           *
           * `step` is the right thing to park rather than the planner's original:
           * its target and references are already resolved, so finishing the
           * write later cannot re-resolve "דויד המלך" onto a different contact.
           */
          if (step.op === 'mutate') {
            await getPendingFillStore().park({
              userId: user.id,
              step,
              remaining: wanted,
              utterance: args.utterance,
              language,
              targetName,
              referenceNames,
            });
          }

          // Recorded for the same reason the `clarification` branch does it:
          // the transcript should show that a question was asked. The fill above
          // is what actually resolves the next turn.
          await args.onAsked?.(`asked for: ${wanted.map((f) => f.label).join(', ')}`);

          return NextResponse.json({
            success: true,
            answer: {
              text: '',
              rows: [],
              entity: err.entity,
              truncated: false,
              approximate: false,
              collapsed: 0,
            },
            needs: {
              entity: err.entity,
              action: err.action,
              fields: wanted,
            },
            budget: budgetPayload,
            debug: args.debug,
          });
        }
      }

      // Fan-out ALWAYS confirms, whatever the action's own policy says. Acting
      // on many rows at once is categorically different from acting on one.
      const needsConfirmation =
        args.writes.some((s) => s.op === 'for_each') ||
        args.writes.some((s) => s.op === 'mutate' && requiresConfirmation(s));

      if (needsConfirmation) {
        const parked = await confirmations.park({
          userId: user.id,
          steps: args.resolved.map((r) => r.step),
          preview: previews,
          utterance: args.utterance,
          language,
          frozenRows,
          // Positionally aligned with `steps` above — same array, same order.
          names: args.resolved.map((r) => ({
            targetName: r.targetName,
            referenceNames: r.referenceNames,
          })),
        });

        return NextResponse.json({
          success: true,
          confirmation: {
            id: parked.confirmationId,
            // Empty rather than an English fallback: the client asks in the
            // reader's language. A hardcoded sentence here is how a Hebrew
            // conversation ended with "Confirm this change?" in it.
            message: args.answerText || '',
            preview: previews,
            canAttach: acceptsAttachment(
              args.writes as Array<{ entity: string; action: string }>
            ),
          },
          budget: budgetPayload,
          debug: args.debug,
        });
      }

      // Low-risk and explicitly targeted: apply directly. Only single mutates
      // reach here — fan-out always went through confirmation above.
      //
      // Iterates the RESOLVED writes, not the originals. Iterating `writes` here
      // would hand the executor a target it had already refused to accept
      // unresolved, so every low-risk update naming its row — "change Yael's
      // phone number" — would have thrown after the preview had just succeeded.
      const applied: string[] = [];
      const actionResults: QueryResult[] = [];
      const actionSteps: Array<{ id?: string }> = [];

      for (const [index, { step, targetName, referenceNames }] of args.resolved.entries()) {
        if (step.op === 'for_each') continue;

        /* `language` so a handler that must write a date — the hour a booking
           was given — renders it in the reader's own. See `QueryContext`. */
        const ctx = { userId: user.id, timezone, language, consumer: 'chat' as const };
        const options = { language, targetName, referenceNames, utterance: args.utterance };

        /*
         * Claimed when the write answers something the user approved, so a
         * double-tapped chip cannot apply it twice. Unclaimed on the planning
         * turn, where there is no id that two submissions would share — see
         * `planId` above.
         *
         * A READ action is never claimed. It changes nothing, so there is no
         * duplicate to prevent, and claiming one would make asking the same
         * question twice answer only the first time.
         */
        const isRead = CATALOG.entities[step.entity]?.actions?.[step.action]?.risk === 'read';

        if (args.planId && !isRead) {
          const claimed = await applyClaimedMutate({
            step,
            ctx,
            planId: args.planId,
            stepId: step.id ?? `s${index}`,
            options,
          });
          applied.push(claimed.preview);
          actionSteps.push({ id: step.id });
          continue;
        }

        const result = await executeMutate(step, ctx, options);
        applied.push(result.preview ?? `${step.entity}.${step.action}`);
        actionResults.push(result as QueryResult);
        actionSteps.push({ id: step.id });
      }

      /*
       * A READ action answers a question; it does not confirm a change.
       *
       * Everything here previously ended as "בוצע — <the parameters it was
       * given>", which for `open_time` meant the user asked how many hours were
       * free tomorrow and was told, in effect, that a date had been supplied.
       * The figures were fetched and then thrown away.
       *
       * So when nothing was actually changed, the planner's own sentence is
       * rendered against the action's result — `{s1.result.freeMinutes}` and its
       * siblings, declared in the catalog under `returns`. Falls back to the
       * confirmation line if the sentence does not resolve, which is the same
       * rule every other answer follows.
       */
      const isReadOnly = args.resolved.every(
        ({ step }) =>
          step.op === 'mutate' &&
          CATALOG.entities[step.entity]?.actions?.[step.action]?.risk === 'read'
      );

      /*
       * Audited, like the confirmed path at the top of this file.
       *
       * This branch applied records with no audit entry at all, which was
       * survivable only because a write that reaches it is low-risk AND was
       * named outright. Neither is a reason for it to be invisible: "who
       * changed this, and when" is a question about the record, not about how
       * dangerous the change was thought to be. Skipped for a read action,
       * which changed nothing to ask about.
       */
      if (!isReadOnly && applied.length > 0) {
        auditTrail
          .log({
            action: 'BUSINESS_CHAT_WRITE',
            userId: user.id,
            entityType: 'system',
            entityId: turnId,
            resourceName: args.resolved
              .map((r) => `${r.step.entity}.${r.step.action}`)
              .join(','),
            severity: 'warning',
            request,
          })
          .catch((err) => requestLogger.error({ err }, 'Audit failed (non-blocking)'));
      }

      if (isReadOnly && args.answerText) {
        const rendered = renderAnswer(args.answerText, actionSteps, actionResults, {
          language,
          currency,
          timezone,
        });

        if (rendered.text) {
          return NextResponse.json({
            success: true,
            answer: rendered,
            budget: budgetPayload,
            debug: args.debug,
          });
        }
      }

      return NextResponse.json({
        success: true,
        answer: {
          text: `${writeDone(language)} — ${applied.join('; ')}.`,
          rows: [],
          truncated: false,
          approximate: false,
          collapsed: 0,
        },
        budget: budgetPayload,
        debug: args.debug,
      });
    };

    /*
     * 4a-0. A question about WHICH ROW takes precedence over everything, for the
     *       same reason a half-filled write does: mid-write, the next message is
     *       an answer.
     *
     * Before this branch existed, the resolved write was thrown away with the
     * question and "the second one" was planned as a brand new request. That is
     * the same class of bug PendingFillStore describes one field over, and it
     * cost more here: the re-plan could land on a different action or a different
     * value, and for any action whose risk is low enough to skip the confirmation
     * card, apply it without the user seeing what changed.
     *
     * Ordered before the fill and the confirmation because the three are stages
     * of ONE write — choice, then fill, then yes — and `command_sessions` holds
     * exactly one active session per user, so only one of them can ever be set.
     */
    const pendingChoice = await choices.take(user.id);

    if (pendingChoice) {
      const reply = isCancelMessage(message)
        ? ({ kind: 'cancel' } as const)
        : pick && pick.choiceId === pendingChoice.choiceId
          ? // A tap. The id is checked against the list the server itself showed,
            // so a posted row id cannot reach a row the user was never offered.
            pendingChoice.candidates.some((c) => c.id === pick.rowId)
            ? ({ kind: 'pick', id: pick.rowId } as const)
            : ({ kind: 'none' } as const)
          : readChoiceReply(message, pendingChoice.candidates);

      if (reply.kind === 'cancel') {
        await choices.clear(user.id);
        return NextResponse.json({
          success: true,
          answer: {
            text: writeCancelled(language),
            rows: [],
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
          budget: budgetPayload,
        });
      }

      if (reply.kind === 'none') {
        /*
         * Neither a row nor a cancellation.
         *
         * Re-ask once with the SAME candidates — never a fresh query, because
         * the rows must not move under someone who is halfway through choosing
         * between them — then let go. Staying parked forever traps a user who
         * changed the subject; dropping out immediately discards the write on
         * any phrasing the matcher merely failed to parse, which is the bug
         * this branch exists to remove. Two turns is the compromise.
         */
        if (shouldGiveUp(pendingChoice.attempts)) {
          await choices.clear(user.id);
          requestLogger.info(
            { userId: user.id, choiceId: pendingChoice.choiceId },
            'Choice abandoned after two unmatched replies; planning the message instead'
          );
        } else {
          return await askChoice(
            {
              status: 'choice',
              kind: pendingChoice.kind,
              entity: pendingChoice.entity,
              total: pendingChoice.total,
              rows: [],
              candidates: pendingChoice.candidates,
              slot: pendingChoice.slot,
              steps: pendingChoice.steps,
              names: pendingChoice.names,
            },
            {
              sources: pendingChoice.sources,
              answerText: pendingChoice.answerText,
              utterance: pendingChoice.utterance,
              retry: true,
              attempts: pendingChoice.attempts + 1,
            }
          );
        }
      }

      if (reply.kind === 'pick') {
        // Cleared BEFORE anything is applied, so a double-tapped chip finds
        // nothing parked rather than resolving the same write twice. That is a
        // mitigation, not idempotency — a single mutate still takes no claim in
        // the action log.
        await choices.clear(user.id);

        const pinned = pinChoice(pendingChoice.steps, pendingChoice.slot, reply.id);
        const picked = pendingChoice.candidates.find((c) => c.id === reply.id);

        // The label the user chose is part of what they asked for, and the
        // groundedness check downstream reads the utterance to decide whether a
        // required text value was invented. Accumulated for the same reason a
        // fill accumulates it.
        const utterance = picked ? `${pendingChoice.utterance} ${picked.label}`.trim()
          : pendingChoice.utterance;

        const resumed = await resolveWrites({
          steps: pinned,
          ctx: { userId: user.id, timezone, language, consumer: 'chat' },
          language,
          currency,
          names: pendingChoice.names as StepNames[],
        });

        // Another slot was ambiguous too — "which David" and then "which of his
        // meetings". Asked one at a time, each carrying everything pinned so far.
        if (resumed.status === 'choice') {
          return await askChoice(resumed, {
            sources: pendingChoice.sources,
            answerText: pendingChoice.answerText,
            utterance,
          });
        }

        return await completeWrites({
          writes: pinned as Array<MutateQuery | ForEachQuery>,
          resolved: resumed.writes,
          sources: pendingChoice.sources,
          answerText: pendingChoice.answerText,
          utterance,
          // The question the user just answered. Two taps on the same chip carry
          // the same id, which is what makes them one write rather than two.
          planId: pendingChoice.choiceId,
        });
      }
    }

    /*
     * 4a. A write already under way takes precedence over EVERYTHING, planning
     *     included. While one is parked, the next message is a value — not a
     *     request to be interpreted.
     *
     * This is the difference between a state machine and a guess, and the guess
     * lost: "הוסף משימה לדויד המלך" -> "which title?" -> "לוודא שהוחזר הכסף"
     * used to come back as a list of refunds, because that reply is also a
     * perfectly good question about refunds. Carrying the pending question into
     * the prompt and asking the model to combine the two was tried first and
     * failed every one of nine runs across three phrasings.
     *
     * So nothing is inferred here. Mid-write, a reply fills the field; the only
     * way out is to cancel, which is a thing the user does on purpose.
     */
    const fills = getPendingFillStore();
    const inProgress = await fills.take(user.id);

    if (inProgress) {
      if (isCancelMessage(message)) {
        await fills.clear(user.id);
        return NextResponse.json({
          success: true,
          answer: {
            text: writeCancelled(language),
            rows: [],
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
          budget: budgetPayload,
        });
      }

      const [answering, ...rest] = inProgress.remaining;
      const spoken = message.trim();

      /*
       * A date field takes a DATE, not the sentence someone answered with.
       *
       * "when is it due?" -> "9 בספטמבר" was stored as those five characters and
       * rejected by the column, so the same question was asked again for an
       * answer that could not have been clearer. `parseSpokenDate` reads it with
       * `Intl` month and weekday names in the reader's own language, and returns
       * null on anything ambiguous — where the old behaviour stands and the user
       * is asked again, which is the right outcome for a date nobody is sure of.
       */
      const answeringField =
        CATALOG.entities[inProgress.step.entity]?.fields[answering.key];
      const wantsDate =
        answeringField?.type === 'datetime' || answeringField?.format === 'date';

      const value: unknown =
        (wantsDate ? parseSpokenDate(spoken, language, timezone) : null) ?? spoken;

      /*
       * Keyed by FIELD KEY, not column.
       *
       * `executeMutate` runs `mapWritableData` over `data`, which looks every
       * key up in `entity.fields` and throws `unknown field` on a miss. A value
       * written under its column would therefore be rejected outright for any
       * field whose column differs from its key — invisible on `title`, where
       * the two match, and broken on the first field where they do not.
       */
      const filled = {
        ...inProgress.step,
        data: { ...(inProgress.step.data ?? {}), [answering.key]: value },
      } as MutateQuery;

      /*
       * The utterance ACCUMULATES, and it has to.
       *
       * `executeMutate` checks that a required text value is traceable to what
       * the user actually said — the guard that stops a model inventing a task
       * called "new task". Validating the completed write against only the
       * original request would find the title ungrounded, report it missing
       * again, and ask for the same field forever.
       *
       * The parked utterance is therefore the request as assembled so far, which
       * is also the honest thing to record in the audit trail.
       */
      // The words the user SAID, not the parsed value — this is what grounds a
      // written text field, and what the audit trail should read back as.
      const utterance = `${inProgress.utterance} ${spoken}`.trim();

      // Still more to ask for. Park the progress and ask for the next one by
      // name rather than trying to split one free-text answer across two fields.
      if (rest.length > 0) {
        await fills.park({
          userId: user.id,
          step: filled,
          remaining: rest,
          utterance,
          language,
          targetName: inProgress.targetName,
          referenceNames: inProgress.referenceNames,
        });

        return NextResponse.json({
          success: true,
          answer: {
            text: '',
            rows: [],
            entity: filled.entity,
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
          needs: {
            entity: filled.entity,
            action: filled.action,
            fields: rest.map((f) => ({ key: f.key, label: f.label })),
          },
          budget: budgetPayload,
        });
      }

      // Complete, as far as we know. Validate before claiming so.
      try {
        const dry = await executeMutate(
          filled,
          { userId: user.id, timezone, language, consumer: 'chat' },
          {
            dryRun: true,
            language,
            targetName: inProgress.targetName,
            referenceNames: inProgress.referenceNames,
            utterance,
          }
        );

        // A completed write still obeys the action's own confirmation policy.
        // Finishing a sentence is not the same as approving what it now says.
        if (requiresConfirmation(filled)) {
          await fills.clear(user.id);
          const parked = await confirmations.park({
            userId: user.id,
            steps: [filled],
            preview: [dry.preview ?? `${filled.entity}.${filled.action}`],
            utterance,
            language,
            names: [
              {
                targetName: inProgress.targetName,
                referenceNames: inProgress.referenceNames,
              },
            ],
          });

          return NextResponse.json({
            success: true,
            confirmation: {
              id: parked.confirmationId,
              // Deliberately blank, NOT the preview. The card renders the
              // message AND the preview list, so passing the same string to
              // both printed the change twice. The client supplies the asking
              // sentence from its own dictionary, which is also the only way it
              // comes out in the reader's language.
              message: '',
              preview: [dry.preview ?? `${filled.entity}.${filled.action}`],
              canAttach: acceptsAttachment([filled]),
            },
            budget: budgetPayload,
          });
        }

        await fills.clear(user.id);
        // Claimed against the fill the user just finished: two submissions of
        // the last answer carry the same id, so the write happens once.
        const result = await applyClaimedMutate({
          step: filled,
          ctx: { userId: user.id, timezone, language, consumer: 'chat' },
          planId: inProgress.fillId,
          stepId: filled.id ?? 's0',
          options: {
            language,
            targetName: inProgress.targetName,
            referenceNames: inProgress.referenceNames,
            utterance,
          },
        });

        /*
         * Audited, like the confirmed path below.
         *
         * A write finished by answering questions is still a write, and this
         * branch recorded nothing — so the only chat writes with an audit trail
         * were the ones that happened to need a yes. Which entry exists should
         * not depend on how the user got there.
         */
        auditTrail
          .log({
            action: 'BUSINESS_CHAT_WRITE',
            userId: user.id,
            entityType: 'system',
            entityId: turnId,
            resourceName: `${filled.entity}.${filled.action}`,
            severity: 'warning',
            request,
          })
          .catch((err) => requestLogger.error({ err }, 'Audit failed (non-blocking)'));

        return NextResponse.json({
          success: true,
          answer: {
            text: `${writeDone(language)} — ${result.preview}.`,
            rows: [],
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
          budget: budgetPayload,
        });
      } catch (err) {
        // Another field turned out to be missing — a value can be supplied and
        // still leave the write incomplete. Ask for that one; do not fall
        // through to the planner, which would drop the write on the floor.
        if (!(err instanceof MissingFieldsError)) {
          await fills.clear(user.id);
          throw err;
        }

        const next = describeFields(err.entity, err.fields, language);
        await fills.park({
          userId: user.id,
          step: filled,
          remaining: next,
          utterance,
          language,
          targetName: inProgress.targetName,
          referenceNames: inProgress.referenceNames,
        });

        return NextResponse.json({
          success: true,
          answer: {
            text: '',
            rows: [],
            entity: err.entity,
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
          needs: {
            entity: err.entity,
            action: err.action,
            fields: next.map((f) => ({ key: f.key, label: f.label })),
          },
          budget: budgetPayload,
        });
      }
    }

    // 4. A pending write takes precedence over planning.
    //
    // Checked first, and ONLY when something is actually parked, so a bare "yes"
    // can never be interpreted in isolation. An unrecognised reply falls through
    // to the planner rather than being read as approval.
    const pending = await confirmations.take(user.id);

    if (pending) {
      const reply = readConfirmationReply(message);

      if (reply === 'cancel') {
        await confirmations.clear(user.id);
        return NextResponse.json({
          success: true,
          answer: {
            text: writeCancelled(language),
            rows: [],
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
        });
      }

      if (reply === 'confirm') {
        await confirmations.clear(user.id);

        // Replay the FROZEN steps. Deliberately not re-planned: the user
        // approved these exact writes against these exact rows, and re-deriving
        // them could act on a set that changed in between.
        //
        // Shared with the saved-plan re-run path — see applyWrites.ts. The two
        // must never drift on whether rows are re-queried.
        const { applied } = await applyFrozenWrites({
          steps: pending.steps as Array<MutateQuery | ForEachQuery>,
          frozenRows: pending.frozenRows as Record<string, QueryRow[]> | undefined,
          userId: user.id,
          planId: pending.confirmationId,
          timezone,
          language,
          // Frozen at preview time. Re-rendering without them reports the id.
          names: pending.names,
        });

        auditTrail
          .log({
            action: 'BUSINESS_CHAT_WRITE',
            userId: user.id,
            entityType: 'system',
            entityId: pending.confirmationId,
            resourceName: pending.steps.map((s) => `${s.entity}.${s.action}`).join(','),
            severity: 'warning',
            request,
          })
          .catch((err) => requestLogger.error({ err }, 'Audit failed (non-blocking)'));

        requestLogger.info(
          { userId: user.id, steps: pending.steps.length },
          'Confirmed write applied'
        );

        return NextResponse.json({
          success: true,
          answer: {
            text: `${writeDone(language)} — ${applied.join('; ')}.`,
            rows: [],
            truncated: false,
            approximate: false,
            collapsed: 0,
          },
        });
      }

      // Anything else: drop the stale confirmation and treat this as a new
      // request. Leaving it parked would let a later "yes" apply to it.
      await confirmations.clear(user.id);
    }

    /*
     * 4a-bis. The chat area's AI is switched off (Layer 2 FR-14, RC-W2).
     *
     * Placed HERE, and the placement is the decision (SA ruling, Q-10):
     *
     *  - AFTER the in-progress fill (4a) and the confirm/cancel branch above,
     *    so a write the owner already started can still be confirmed or
     *    cancelled. Refusing those would strand a write over a setting the
     *    owner did not change.
     *  - BEFORE the budget refusal below, so chat-off wins over "you are out of
     *    allowance": the second sentence is about a limit that will reset, and
     *    it would send the owner to wait for something that is not the reason.
     *  - BEFORE any planner, analysis or embedding call, which is the point —
     *    this is a spend switch, so it must stop chat's spend.
     *
     * WHAT THIS DOES NOT STOP, SAID PLAINLY (SA, Step 3).
     *
     * The confirm branch above is not free. `applyFrozenWrites` replays the
     * frozen steps, and one of them — `pages.create` with `page_type:
     * 'landing'` (`MutateExecutor.ts`) — calls `generateWebsite`, which is a
     * full `website/full_site` LLM call. So a write the owner confirmed WHILE
     * CHAT IS OFF can still spend, on the website area.
     *
     * That is deliberate, not an oversight: it is website spend, it is stopped
     * by the WEBSITE switch (`full_site` is switchable since Step 3, and the
     * mutate path passes `onAiDisabled: 'fail'`), and the alternative is
     * refusing a write the owner already approved. But "chat off means no model
     * call from this route" is false, and a comment that says otherwise is the
     * kind of thing an operator later relies on. `modelSettings.off.chat.test.ts`
     * pins both halves: the confirm path still works with chat off, and it does
     * reach the provider when the confirmed write is a landing page.
     *
     * Past this point, no LLM call is made: no ledger row and no AI audit entry
     * are written (FR-14). The answer is the route's normal turn shape carrying
     * the translated sentence, so the client needs no new branch.
     */
    if (!(await isBosLlmAreaEnabled('chat'))) {
      requestLogger.info(
        { userId: user.id, area: 'chat', reason: 'disabled' },
        'Chat turn refused: the chat area AI is switched off'
      );

      return NextResponse.json({
        success: true,
        answer: {
          text: chatUnavailableMessage(language),
          rows: [],
          truncated: false,
          approximate: false,
          collapsed: 0,
        },
        budget: budgetPayload,
      });
    }

    // 4b. Out of allowance. Refused here, after the confirm/cancel branch above
    //     and before any model call — so nothing is charged, and the reply says
    //     what happened and when it comes back rather than failing vaguely.
    //
    //     The message is composed by the CLIENT from these facts: it owns the
    //     translation dictionary, and a sentence written here would need one
    //     string per language for an outcome the user meets rarely.
    if (!budget.allowed) {
      requestLogger.warn(
        {
          userId: user.id,
          exceeded: budget.exceeded,
          turnsUsed: budget.turnsUsed,
          tokensUsed: budget.tokensUsed,
        },
        'Chat turn refused: daily allowance exhausted'
      );

      return NextResponse.json({
        success: true,
        answer: {
          text: '',
          rows: [],
          truncated: false,
          approximate: false,
          collapsed: 0,
        },
        // No `debug` here: it is built from the planner's own outputs — model,
        // token counts, the plan — and on this path the planner never ran. It is
        // also declared further down, so naming it here threw a ReferenceError
        // and turned the one branch whose whole job is to refuse gracefully into
        // a 500.
        budget: budgetPayload,
      });
    }

    // 5. Plan, with whatever the conversation has established so far.
    const conversation = getConversationMemory();
    /* Asked the same thing again? Then the last answer is what they are
       objecting to, not what they want built on. See `withoutRepeatedAnswer`. */
    const context = withoutRepeatedAnswer(await conversation.load(user.id), message);

    /*
     * 5a. A tapped correction re-runs the stored plan. No model call at all.
     *
     * Falls through to normal planning on any mismatch — an expired context, a
     * value the catalog does not declare, a plan that no longer validates —
     * because answering the question again is always better than answering a
     * half-substituted one.
     */
    const corrected = alternative
      ? applyAlternative(context.lastPlan?.steps, alternative as Alternative, context.priorPlan?.steps)
      : null;

    if (alternative && !corrected) {
      requestLogger.warn(
        { userId: user.id, alternative },
        'Could not apply the tapped alternative; planning the turn instead'
      );
    }

    const planningStart = Date.now();
    const outcome = corrected
      ? {
          ok: true as const,
          plan: corrected.plan,
          clarification: undefined,
          diagnostics: {
            model: 'none (corrected)',
            catalogVersion: CATALOG_VERSION,
            entitiesOffered: [],
            repairAttempted: false,
            durationMs: 0,
            cache: 'miss' as CacheLayer,
          },
        }
      : await getBizQLPlanner().plan({
          message,
          userId: user.id,
          language,
          timezone,
          context,
          // Groups every usage row for this one question — the planner call, any
          // repair, and the zero-cost row written when the cache serves it.
          turnId,
        });

    /** Roll the window forward, keeping what the next turn will need. */
    /**
     * Roll the window forward, keeping what the next turn will need.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * AWAITED, and that is the fix for a race that looked like a planning bug.
     *
     * This used to be fire-and-forget. Asked "כמה אושרו" and then, seconds
     * later, "מה הסך הכולל שלהם", the second turn loaded the conversation
     * before the first had finished writing it — so "them" resolved against the
     * plan from TWO turns earlier, and a question about quotes was answered
     * about bookings: "‏0.00 ‏₪ על פני 3 הזמנות".
     *
     * Nothing was wrong with the planner or the follow-up mechanism. The
     * context simply was not there yet, and a person types the next question
     * far faster than a round trip to Postgres.
     *
     * The cost is one DB write on the response path — tens of milliseconds
     * against a planner call measured in seconds — and it buys the guarantee
     * the whole follow-up design rests on: the next turn sees this one.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const remember = async (summary: string, extra: Partial<ConversationContext> = {}) => {
      try {
        await conversation.save(user.id, {
          ...context,
          ...extra,
          turns: [...context.turns, { utterance: message, summary, at: new Date().toISOString() }],
        });
      } catch (err) {
        // Still not worth failing a turn over: an answer the user can read
        // beats a 500 because the next turn's context could not be stored.
        requestLogger.debug({ err }, 'Context save failed (non-blocking)');
      }
    };

    const plannerModel = outcome.diagnostics.model;
    const promptTokens = outcome.diagnostics.promptTokens ?? 0;
    const completionTokens = outcome.diagnostics.completionTokens ?? 0;
    const repairAttempted = outcome.diagnostics.repairAttempted;
    const cacheLayer = outcome.diagnostics.cache;
    const cacheEntryId = outcome.diagnostics.cacheEntryId;

    const clarification = outcome.clarification;
    const plan: Plan | undefined = outcome.plan;

    {
      if (!outcome.ok) {
        requestLogger.warn({ userId: user.id, error: outcome.error }, 'Planning failed');
        // Surface WHY when the planner named a missing capability. "I couldn't
        // work out how to answer that" is useless feedback for "add a service"
        // when the real answer is "I can't create services yet" — the user has
        // no way to tell a misunderstanding from an unimplemented feature.
        const detail = outcome.error ?? '';
        const capabilityGap =
          /has no action|not implemented yet|unknown entity|unknown field/i.test(detail);

        /*
         * The provider refused the call, so the question was never read.
         *
         * ─────────────────────────────────────────────────────────────────────
         * REPORTED 2026-12-13. The OpenAI account ran out of credit at 06:13
         * UTC and every turn from then on came back 429 with zero tokens spent.
         * The owner asked, twice, how much money came in this month, and twice
         * read "I didn't quite follow that" — which says the chat understood
         * nothing of two ordinary Hebrew sentences. It had not seen them.
         *
         * Saying "not understood" about a request we never looked at is the
         * worst available answer: it is untrue, it sends the owner off to
         * rephrase something that was already fine, and it hides an outage
         * behind what reads as a product that cannot follow its own language.
         * `unexpected` is the honest one — a delay, try again shortly — and it
         * is what every other provider failure on this route already says.
         *
         * Not read from the message text: `providerFailed` is set by the one
         * place that holds the exception.
         * ─────────────────────────────────────────────────────────────────────
         */
        const errorKey: ChatErrorKey = outcome.providerFailed
          ? 'unexpected'
          : capabilityGap
            ? 'cannotYet'
            : 'notUnderstood';

        return NextResponse.json(
          {
            success: false,
            // The detail names entities and actions, which is engineering
            // vocabulary. It stays in the log line above and in `debug`.
            error: chatError(errorKey, language),
            debug: process.env.NODE_ENV === 'development'
              ? {
                  catalogVersion: CATALOG_VERSION,
                  model: plannerModel,
                  promptTokens,
                  completionTokens,
                  repairAttempted,
                  planningMs: Date.now() - planningStart,
                  executionMs: 0,
                  cache: cacheLayer,
                }
              : undefined,
          },
          { status: 200 }
        );
      }
    }

    const planningMs = Date.now() - planningStart;

    const debug =
      process.env.NODE_ENV === 'development'
        ? {
            catalogVersion: CATALOG_VERSION,
            model: plannerModel,
            promptTokens,
            completionTokens,
            repairAttempted,
            planningMs,
            executionMs: 0,
            cache: cacheLayer,
            plan: plan?.steps,
          }
        : undefined;

    /*
     * A deterministic check found a guess, so the turn asks instead of answering.
     *
     * The question is BUILT here, from the descriptor the validator produced and
     * the catalog's labels in this owner's language. What used to happen is that
     * the raw problem string became the clarification and was then stored as the
     * pending question, so the owner read the software's note to itself and the
     * next prompt was told we had asked them that. The string stays in the log
     * line and in `debug`, which is the only place it is useful.
     */
    if (outcome.ask) {
      const ask = outcome.ask;

      /*
       * The labels the PLANNER already loaded for this turn.
       *
       * This used to read the table again here, for the one entity the question
       * is about, which was a second query for a map the turn already had: the
       * planner loads it in its own `Promise.all` to build the prompt and now
       * carries it on the ask. Still only ever needed for a field whose values
       * are the business's own; everything else is labelled in the catalog.
       */
      const rendered = describeAsk(ask, { language, enumLabels: ask.userEnumLabels });

      requestLogger.warn(
        {
          userId: user.id,
          askClass: ask.descriptor.askClass,
          entity: ask.descriptor.entity,
          field: ask.descriptor.field,
          exhausted: ask.exhausted,
          offered: rendered.options.length,
          // Kept for diagnosis, and this is where it belongs (AC-4).
          problem: ask.descriptor.problem,
        },
        'Asked the user instead of answering on a value they never said'
      );

      await remember(
        // The SUMMARY as well as the pending question: the summary is rendered
        // into the next prompt too, so a problem string here would re-enter the
        // conversation by the back door.
        rendered.question,
        {
          /*
           * An exhausted ask is a STATEMENT, not a question, so nothing is
           * pending: storing it would make the owner's next message read as an
           * answer to a dead end.
           */
          pendingQuestion: ask.exhausted ? undefined : rendered.question,
          /*
           * Recorded once. An exhausted ask is one whose key is already in the
           * list, so appending it again would burn a slot of a capped field on a
           * key that is already there.
           */
          asked: context.asked?.includes(askKey(ask.descriptor))
            ? context.asked
            : [...(context.asked ?? []), askKey(ask.descriptor)],
        }
      );

      return NextResponse.json({
        success: true,
        clarification: rendered.question,
        clarificationOptions: rendered.options.length > 0 ? rendered.options : undefined,
        debug: debug
          ? {
              ...debug,
              suppressedPlan: ask.suppressedSteps,
              askClass: ask.descriptor.askClass,
            }
          : undefined,
      });
    }

    /*
     * The planner may decline to guess — that is a feature, not a failure.
     *
     * This is the MODEL's own question, in its own words, and it is left alone:
     * it is already owner-facing prose. What it gained is the two things the
     * deterministic channel had and it did not. A key, so decision 8's
     * never-the-same-question-twice covers it — several of the new checks name
     * `clarification` as a legal move, so this path is now a likely outcome of
     * them, and without a key the model could ask the same thing every turn. And
     * a class name in `debug`, so the false-ask counts have a line for the
     * channel rather than being blind to it.
     */
    if (clarification) {
      if (outcome.modelAskRepeated) {
        /*
         * Asked and answered already, and still asking. A dead end the owner can
         * act on beats the same question a third time.
         */
        const deadEnd = describeDeadEnd(language);

        requestLogger.warn(
          { userId: user.id, askClass: 'model' },
          'The model repeated a question it had already asked; naming the dead end instead'
        );

        await remember(deadEnd, { pendingQuestion: undefined });

        return NextResponse.json({
          success: true,
          clarification: deadEnd,
          debug: debug ? { ...debug, askClass: 'model' } : undefined,
        });
      }

      // Record the question. Without this the user's reply arrives as a fresh,
      // context-free request and the assistant asks the same thing again —
      // exactly the loop that made this unusable.
      await remember(`asked: ${clarification}`, {
        pendingQuestion: clarification,
        asked: outcome.modelAskKey
          ? [...(context.asked ?? []), outcome.modelAskKey]
          : context.asked,
      });

      return NextResponse.json({
        success: true,
        clarification,
        debug: debug ? { ...debug, askClass: 'model' } : undefined,
      });
    }

    if (!plan) {
      return NextResponse.json(
        { success: false, error: chatError('notUnderstood', language), debug },
        { status: 200 }
      );
    }

    /*
     * 5b. Entitlements, in shadow: record what this turn WOULD have needed.
     *
     * Nothing is gated. The call returns immediately when
     * `BOS_ENTITLEMENTS_MODE` is unset. Production runs `shadow` on purpose, to
     * collect data first (2026-09-27), so there it records, and everything it
     * does happens in an un-awaited promise with its own
     * try/catch. It cannot throw into this request, cannot slow it down, and
     * cannot fail it. See lib/business-os/entitlements/shadow.ts.
     */
    shadowChatPlan({ userId: user.id, plan, correlationId });

    // 6. Writes: preview and park rather than execute.
    const writes = plan.steps.filter(
      (s): s is MutateQuery | ForEachQuery => s.op === 'mutate' || s.op === 'for_each'
    );

    if (writes.length > 0) {
      /*
       * Resolve any described row FIRST — "invoice INV-00002", "for David" — so
       * everything downstream works on a literal id the user was shown.
       *
       * Ambiguity is a question, never a guess: two matching invoices means we
       * ask which, not that we pick one or write to both. What changed is that
       * the question now CARRIES the write, so answering it finishes this
       * command instead of starting a new one.
       */
      const resolution = await resolveWrites({
        steps: writes,
        ctx: { userId: user.id, timezone, language, consumer: 'chat' },
        language,
        currency,
      });

      // Carried rather than looked up later: a resume turn has no plan to find
      // a fan-out's `over` step in.
      const sources = plan.steps.filter((s): s is FindQuery => s.op === 'find');

      if (resolution.status === 'choice') {
        return await askChoice(resolution, {
          sources,
          answerText: plan.answer?.text,
          utterance: message,
          debug,
          onAsked: remember,
        });
      }

      return await completeWrites({
        writes,
        resolved: resolution.writes,
        sources,
        answerText: plan.answer?.text,
        utterance: message,
        debug,
        onAsked: remember,
      });
    }

    // 7. Execute reads. Every step is compiled and user-scoped by the compiler.
    const executionStart = Date.now();
    const results: QueryResult[] = [];

    /*
     * ONE list, used for both executing and rendering.
     *
     * `results` was built from the steps minus mutates while `renderAnswer` was
     * handed the full list, so it paired result[i] with step[i] across two
     * different arrays: any plan with a write before a read mapped a result onto
     * the wrong step's id, and the sentence would quote the wrong number without
     * anything failing. Only the rule against mixing writes with unrelated reads
     * kept it from biting. An `analyse` step, which produces no result at all,
     * would have made the same misalignment ordinary.
     */
    const readSteps = plan.steps.filter((s) => s.op !== 'mutate' && s.op !== 'analyse');

    try {
      for (const step of readSteps) {
        results.push(
          await runBusinessQuery(step, { userId: user.id, timezone, language, consumer: 'chat' })
        );
      }
    } catch (err) {
      // A cached plan that no longer compiles must be demoted, or it is served
      // forever. Two failures with no successes and it stops being returned.
      if (cacheEntryId) {
        await getPlanCache()
          .recordOutcome(cacheEntryId, false)
          .catch(() => {});
      }
      throw err;
    }
    const executionMs = Date.now() - executionStart;

    /*
     * 8. Render — substitution into the planner's own sentence, no templates.
     *
     * The business's own enum words are loaded here rather than taken from the
     * planning step: a cache hit skips planning entirely, and that is exactly
     * the path most answers take. Loading it there would have left the labels
     * missing on every cached turn — the common case, not the rare one.
     *
     * Scoped to the entities actually being rendered, so it is one small query
     * for the vocabularies the answer can possibly show.
     */
    const enumLabels = await loadUserEnumLabels(
      user.id,
      supabaseServer,
      [...new Set(readSteps.map((step) => step.entity))]
    );

    /*
     * 7.5. Say something about the numbers, now that the numbers exist.
     *
     * The planner writes its sentence BEFORE anything is fetched, which is fine
     * for stating a figure and impossible for describing one. Asked "how much
     * did my revenue drop", it has to guess which way the numbers went — and it
     * showed, producing "ירדו ב-8.33$" on one run and "ירדו ב--8.33$" on the
     * next. Dropped by minus eight is not a sentence anyone means.
     *
     * This layer sees the values, so a direction is something it can check. It
     * still never computes: it composes `{= ... }` and the server evaluates,
     * which is why a figure here can only be wrong if our arithmetic is.
     *
     * Returns null on any failure, and the planner's sentence stands. An
     * improvement to an answer that already exists must never be able to remove
     * one.
     */
    /*
     * ONLY when the planner asked for it.
     *
     * It briefly triggered on any plan containing an aggregate, which meant
     * "how many bookings do I have" — a question whose answer is one number and
     * needs no interpretation — paid for a second model call on every turn.
     * The planner knows whether a question needs relating or merely reporting;
     * that judgement belongs in the plan, not in a guess made here.
     */
    const wantsAnalysis = plan.steps.some((step) => step.op === 'analyse');

    const analysed = wantsAnalysis
      ? await analyse({
          question: message,
          language,
          currency,
          userId: user.id,
          steps: readSteps,
          results,
          turnId,
        })
      : null;

    const answer = renderAnswer(analysed ?? plan.answer?.text, readSteps, results, {
      language,
      currency,
      timezone,
      enumLabels,
    });

    /*
     * 8a. Say what the query DID, and offer the one-tap corrections.
     *
     * Deterministic, free, and the only defence this system has against its
     * worst failure: a valid plan that answers a question nobody asked. See
     * describePlan for the argument.
     *
     * Shown only when it earns its place:
     *   - there is something to correct (a sibling status, a rival total)
     *   - the answer came back EMPTY, where "why zero" is the actual question.
     *     "עמודים: 0" for "show me my website" is technically true and reads as
     *     a bug; naming the filter that produced the zero answers it.
     *   - this turn WAS a correction, where the sentence is deliberately absent
     *     and this line is what says which query the number belongs to.
     */
    const understanding = describePlan(readSteps, { language, enumLabels });

    const emptyResult =
      answer.rows.length === 0 &&
      results.every(
        (r) =>
          (r.op === 'find' && (r.rows?.length ?? 0) === 0) ||
          (r.op === 'compute' && !r.groups?.length && !r.value)
      );

    /*
     * When the line earns its place.
     *
     * Started as "only when there is something to correct", which missed the
     * turns that have actually gone wrong: a MONEY total, where the cost of a
     * silently different filter is a decision made on the wrong number, and a
     * plan that reads TWO things, where the sentence is the only place their
     * relationship is stated. Both are now included.
     *
     * Still not every turn. "How many bookings tomorrow" needs no explaining,
     * and a reply that justifies itself every time reads as unsure of itself.
     */
    /*
     * A zero that says where the rows actually are.
     *
     * Only on an empty result, which is a turn that told the user nothing
     * anyway — so one extra grouped count buys an answer where there was none.
     * The chips it produces are the same ones a correction uses, so tapping
     * "טיוטה (3)" re-runs the question against drafts with no model call.
     */
    /*
     * "The total of THE quotes" — which quotes?
     *
     * A question that names its entity but adds no filter, arriving straight
     * after a filtered answer about that same entity, has two honest readings:
     * all of them, or the ones just discussed. Asked right after four accepted
     * quotes were listed, "מה הסך הכולל של ההצעות" answered ₪45,850 — all seven
     * — where the person meant ₪15,850.
     *
     * Neither reading can be proved from the words, and the shape is visible
     * without them: same entity, filters before, none now. So the turn answers
     * one way and offers the other as a tap.
     */
    /*
     * `lastPlan`, not `priorPlan` — the two differ by exactly one turn and I
     * had them the wrong way round.
     *
     * While THIS turn is being answered, `lastPlan` is still the previous
     * answer's plan: the save happens at the end. `priorPlan` is the one before
     * that, and is what the chip needs when it is TAPPED a turn later. Reading
     * the wrong one meant the chip was offered against a question two turns
     * back — bookings, when the user meant the accepted quotes just listed.
     */
    const priorRead = (context.lastPlan?.steps ?? []).find(
      (step) => (step as { entity?: string; where?: unknown[] }).where?.length
    ) as { entity?: string; where?: unknown[] } | undefined;

    const nowUnfiltered = readSteps.some((step) => {
      // `readSteps` is a union; a for_each has no `where` and is not a read the
      // user could have meant here anyway.
      const read = step as { entity?: string; where?: unknown[] };
      return read.entity === priorRead?.entity && !read.where?.length;
    });

    if (understanding && priorRead && nowUnfiltered) {
      const narrower = describeFilters(priorRead as never, { language, enumLabels });

      if (narrower) {
        understanding.alternatives = [
          {
            // The FILTER, framed as a choice. The aggregate belongs to the
            // previous question, not to the decision being offered here.
            label: `${ONLY[language] ?? ONLY.en} ${narrower}`,
            stepId: readSteps[0]?.id ?? 's1',
            field: 'previous',
            value: 'previous',
            kind: 'previous_filters' as const,
          },
          ...understanding.alternatives,
        ].slice(0, 6);
      }
    }

    if (emptyResult && understanding) {
      const siblings = await siblingCounts(readSteps, { userId: user.id, timezone }, language);

      if (siblings.length > 0) {
        understanding.alternatives = [
          ...siblings,
          ...understanding.alternatives.filter(
            (existing) => !siblings.some((s) => s.field === existing.field && s.value === existing.value)
          ),
        ].slice(0, 6);
      } else {
        /*
         * No sibling to offer — so the zero is either real, or it is a column
         * nobody filled. The second reads identically to the first and means
         * something completely different: "‏0.00 ‏₪ על פני 3 הזמנות" for three
         * bookings whose value was never recorded.
         */
        understanding.note = (await explainEmptyTotal(readSteps, { userId: user.id, timezone }, language)) ?? undefined;
      }
    }

    /*
     * Did anything get hidden from this answer without being asked for?
     *
     * `defaultScope` justifies itself on three conditions, the second being
     * "it is not hidden — describePlan says 'current versions only' in the line
     * shown next to the answer". That line is only SENT under the conditions
     * below, and a plain count satisfies none of them: no alternatives (they
     * need an enum predicate), not empty, not corrected, one step, no money
     * field. So the filter was applied and the disclosure suppressed — "how
     * many quotes do I have?" answered 4 from a table holding 11, and two turns
     * later a list showed more and the numbers did not reconcile.
     *
     * Asked of the same pure function the compiler and the answer line use, so
     * a third opinion about what was hidden cannot appear.
     */
    const scopeHidden = readSteps.some((step) => {
      const stepEntity = CATALOG.entities[(step as { entity?: string }).entity ?? ''];
      return stepEntity
        ? Boolean(defaultScopeFor(stepEntity, (step as { where?: never }).where))
        : false;
    });

    const understood =
      understanding &&
      (understanding.alternatives.length > 0 ||
        emptyResult ||
        Boolean(corrected) ||
        readSteps.length > 1 ||
        scopeHidden ||
        readSteps.some(isMoneyStep))
        ? understanding
        : undefined;

    // Remember what was shown, so "it" / "him" / "the second one" resolve next
    // turn. Ids and labels only — this is context, not a copy of the data.
    const primary = results.find((r) => r.op === 'find');

    /*
     * A GROUPED answer names its subject too.
     *
     * "Your most profitable service is X" identifies a service as surely as a
     * find does — but only `find` results were remembered, so the next turn had
     * nothing to point at and fell back to `context.lastRows`: whatever was
     * listed by some earlier question. Asked "how much have we earned from this
     * service", the chat answered about a service from a different question
     * thirteen minutes earlier, and returned 0 with complete confidence.
     *
     * Carrying the previous rows forward is right for a genuine follow-up. It
     * is wrong once a later turn has established a different subject, and a
     * grouped compute is exactly that.
     *
     * Only groups that carry an `id` qualify: a date bucket or a raw enum value
     * is not a row anything can be asked about.
     */
    const groupedSubject = results.find(
      (r): r is typeof r & { groups: Array<{ key: string; value: number; id?: string }> } =>
        r.op === 'compute' && Array.isArray((r as { groups?: unknown[] }).groups) &&
        ((r as { groups: Array<{ id?: string }> }).groups ?? []).some((g) => g.id)
    );

    const groupedEntity = (() => {
      if (!groupedSubject) return undefined;
      const step = plan.steps.find(
        (s) => s.op === 'compute' && s.entity === groupedSubject.entity
      );
      const relationKey = (step as { group_by?: unknown } | undefined)?.group_by;
      if (typeof relationKey !== 'string') return undefined;
      return CATALOG.entities[groupedSubject.entity]?.relations?.[relationKey]?.target;
    })();

    /*
     * Rows from an earlier turn survive only while they are still the subject.
     *
     * Asked "כמה הצעות שלחתי" and then "הצג אותם" — show them — the chat listed
     * CONTACTS. Nothing had gone wrong with either plan: the count was over
     * quotes, but `lastRows` still held the three contacts from two turns
     * earlier, and the prompt announces those as "you last showed these" — a
     * far louder signal than the one line saying the last question was about
     * quotes. The pronoun resolved to the loudest thing in the room.
     *
     * A read over a different entity is exactly the moment those rows stop
     * being what "them" means. Dropping them leaves the subject line to answer
     * the pronoun, which is the signal that is actually about this turn.
     *
     * The grouped-compute case above is the same rule from the other side: it
     * REPLACES the rows when a group identifies real ones.
     */
    const readEntities = new Set(readSteps.map((step) => step.entity));
    const staleRows =
      context.lastRows && !readEntities.has(context.lastRows.entity)
        ? undefined
        : context.lastRows;

    await remember(
      // An analyse step has no entity — it describes the others.
      plan.steps
        .map((step) => (step.op === 'analyse' ? step.op : `${step.op} ${step.entity}`))
        .join(', '),
      {
        pendingQuestion: undefined,
        /*
         * And the questions already asked, cleared for the same reason.
         *
         * `remember` spreads the loaded context first, so a field survives until
         * something overwrites it: without this line an owner who asked,
         * answered and got a correct answer would be handed "open the invoices
         * page" the next time that class legitimately fired, for up to the
         * 30-minute life of the context. A turn that produced an ANSWER ends the
         * chain; a turn that produced no answer deliberately does not, which is
         * what keeps the never-ask-twice rule intact.
         */
        asked: undefined,
        /*
         * The plan behind this answer, so a tapped correction costs no model
         * call. Reads only — ConversationMemory strips writes on the way in,
         * and applyAlternative refuses them again on the way out.
         */
        lastPlan: { steps: readSteps, answer: plan.answer, at: new Date().toISOString() },
        /*
         * The sentence as the user read it, figures and all.
         *
         * `plan.answer` above is the template — "{s1.value}" — so the next turn
         * had no way to know the figure was $1,000, and read the user quoting it
         * back as a filter. See ConversationContext.lastAnswer.
         */
        lastAnswer: answer.text || undefined,
        // One turn further back, for the "did you mean the ones we were just
        // talking about" chip — see ConversationContext.priorPlan.
        priorPlan: context.lastPlan,
        /*
         * A choice the user made by tapping, kept for the conversation.
         *
         * "When I say revenue I mean net" is a standing fact, and asking again
         * next turn would be the same ambiguity with extra steps. A status swap
         * establishes nothing of the kind, so only the aggregate choice is
         * remembered — see applyAlternative.
         */
        preferences: corrected?.preference
          ? { ...context.preferences, [corrected.preference.key]: corrected.preference.value }
          : context.preferences,
        lastRows:
          primary?.op === 'find' && answer.rows.length > 0
            ? {
                entity: primary.entity,
                // `refs` travels with the row: the ids it points at, so a
                // follow-up about its customer has the customer's id to use
                // rather than the row's own. See RememberedRows.
                items: answer.rows.map((r) => ({
                  id: r.id,
                  label: r.label,
                  ...(r.refs ? { refs: r.refs } : {}),
                })),
                at: new Date().toISOString(),
              }
            : groupedSubject && groupedEntity
              ? {
                  entity: groupedEntity,
                  items: groupedSubject.groups
                    .filter((g): g is { key: string; value: number; id: string } => Boolean(g.id))
                    .map((g) => ({ id: g.id, label: g.key })),
                  at: new Date().toISOString(),
                }
              : staleRows,
      }
    );

    /*
     * 8b. Learn from a correction.
     *
     * A tapped alternative is the user saying "that one, not the one you chose"
     * — the strongest signal this system can get, and until now it was spent on
     * one turn and thrown away. Stored against this tenant, it teaches the next
     * phrasing of the same intent, which is the thing no label table reaches.
     *
     * Only corrections, for now. An answer that merely went unchallenged is a
     * weaker signal and would fill the store with plans nobody actually
     * confirmed — the way a verified-query repository gets poisoned.
     *
     * Non-blocking: this is a lesson for next time, never a reason this turn is
     * slower or fails.
     */
    if (corrected) {
      void getVerifiedQuestions()
        .remember({
          userId: user.id,
          question: message,
          language,
          steps: readSteps,
          source: 'correction',
          turnId,
        })
        .catch((err) => requestLogger.debug({ err }, 'Verified question not stored'));
    }

    // 9. Confirm the served plan actually worked, so a bad entry gets demoted.
    // Storing happens inside the planner, on a fresh successful plan only.
    if (cacheEntryId) {
      getPlanCache()
        .recordOutcome(cacheEntryId, true)
        .catch((err) => requestLogger.debug({ err }, 'Outcome record failed (non-blocking)'));
    }

    // 10. Audit (non-blocking)
    auditTrail
      .log({
        action: 'BUSINESS_CHAT_QUERY',
        userId: user.id,
        entityType: 'system',
        entityId: correlationId,
        resourceName: answer.entity ?? 'query',
        request,
      })
      .catch((err) => requestLogger.error({ err }, 'Audit failed (non-blocking)'));

    requestLogger.info(
      {
        userId: user.id,
        cache: cacheLayer,
        steps: plan.steps.length,
        rows: answer.rows.length,
        promptTokens,
        planningMs,
        executionMs,
      },
      'Chat v4 turn completed'
    );

    return NextResponse.json({
      success: true,
      answer,
      understood,
      // The turn just consumed one, so report the state INCLUDING it rather
      // than the stale pre-turn count — otherwise the last question before the
      // limit still shows one remaining.
      budget: { ...budgetPayload, used: budget.turnsUsed + 1, remaining: Math.max(0, budget.turnsRemaining - 1) },
      debug: debug ? { ...debug, executionMs } : undefined,
    });
  } catch (error) {
    // A query the catalog rejects is the user's problem to rephrase, not a
    // server fault — and the message names what was wrong, so surface it.
    if (error instanceof BizQLValidationError) {
      requestLogger.warn({ problems: error.problems }, 'Query rejected by the catalog');
      return NextResponse.json(
        {
          success: false,
          error:
            process.env.NODE_ENV === 'development'
              ? error.message
              : chatError('notUnderstood', resolvedLanguage),
        },
        { status: 200 }
      );
    }

    // Refusing an over-large scan is deliberate: a truncated anti-join would
    // produce a confidently wrong answer.
    if (error instanceof ResultSetTooLargeError) {
      requestLogger.warn({ entity: error.entity, count: error.count }, 'Result set too large');
      return NextResponse.json(
        {
          success: false,
          error: chatError('tooMuchData', resolvedLanguage),
        },
        { status: 200 }
      );
    }

    requestLogger.error({ err: error }, 'Chat v4 turn failed');
    h.markFailed('chat_error');
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'development'
            ? (error as Error).message
            : chatError('unexpected', resolvedLanguage),
      },
      { status: 500 }
    );
  }
}

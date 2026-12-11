/**
 * The one server path a Needs-you press takes to record the owner's reaction
 * (Learning Loop Phase A, slice 6, A1-R3 to A1-R10).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW A ROUTE USES IT
 *
 *   1. Validate the request's optional `needsYou` field with
 *      `needsYouFieldSchema` (inside its own Zod schema) or `readNeedsYouContext`
 *      (for a route that took no body). A malformed field is a 400, like any
 *      other malformed input (CLAUDE.md rule 2).
 *   2. Do the work. Only AFTER it succeeded:
 *   3. `await recordNeedsYouReaction({...})`. It writes through
 *      `OwnerReactionRepository` (the one writer of the one store), is awaited
 *      because an un-awaited write can be dropped when the function freezes
 *      after the response (SA SR-4), and NEVER throws or changes the route's
 *      answer: a failure is one error line from the repository (A1-R10).
 *
 * No `needsYou` on the request means the press did not come from a Needs-you
 * row (the invoice page, the drawer, the chat), so nothing is recorded
 * (SA SR-9).
 *
 * TENANT ISOLATION. `userId` is the route's `getUser()`; the entity ids are
 * the ones the route has ALREADY authorised for this owner (its path id, the
 * row it read user-scoped), never ids re-read from the body
 * (`tenant-isolation-guard`, workplan section 3.5).
 *
 * SERVER ONLY.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/reactions/recordNeedsYouReaction
 */

import { z } from 'zod';
import type { Logger } from '@/lib/logger';
import {
  NEEDS_YOU_ACTIONS,
  NEEDS_YOU_HANDLER_REACTIONS,
  heldRecommendationType,
  needsYouRecommendationType,
  type NeedsYouHandlerAction,
} from '@/lib/business-os/gaps/actions';
import { CREATED_BY_SHAPE, GAP_IDS, type NeedsYouReactionContext } from '@/lib/business-os/gaps/reactionContext';
import type { GapAction } from '@/lib/business-os/gaps/types';
import { ownerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import type { OwnerReaction, OwnerReactionDraftOutcome } from '@/lib/repositories/types';

const GAP_ACTIONS = Object.keys(NEEDS_YOU_ACTIONS) as [NonNullable<GapAction>, ...NonNullable<GapAction>[]];

/** The `needsYou` field a press may carry. Strict: an unknown key is a 400, not a silent extra. */
export const needsYouContextSchema = z
  .object({
    surface: z.literal('needs_you'),
    gapId: z.enum(GAP_IDS),
    action: z.enum(GAP_ACTIONS).optional(),
    createdBy: z.string().max(80).regex(CREATED_BY_SHAPE).optional(),
  })
  .strict();

/** Spread into a route's own `z.object({...})`. */
export const needsYouFieldSchema = { needsYou: needsYouContextSchema.optional() };

/**
 * For a route that took no body before slice 6: read the body, validate only
 * the `needsYou` field (every other key stays ignored, as before), and say
 * whether it was malformed. An empty or unreadable body is "no context",
 * never an error, so every existing caller keeps working unchanged.
 */
export function readNeedsYouContext(
  body: unknown
): { ok: true; context: NeedsYouReactionContext | undefined } | { ok: false; error: z.ZodError } {
  if (!body || typeof body !== 'object' || !('needsYou' in body)) return { ok: true, context: undefined };
  const parsed = needsYouContextSchema.safeParse((body as { needsYou: unknown }).needsYou);
  return parsed.success ? { ok: true, context: parsed.data } : { ok: false, error: parsed.error };
}

/** `draftOutcome.ts` onto the reaction vocabulary (A1-R9). */
export function reactionForDraftOutcome(outcome: OwnerReactionDraftOutcome | undefined): OwnerReaction {
  return outcome === 'edited' ? 'edited' : 'approved';
}

export interface RecordNeedsYouReactionInput {
  userId: string;
  /** From the validated request; `undefined` records nothing (SR-9). */
  context: NeedsYouReactionContext | undefined;
  /** What this route did, as its action-map key. */
  pressed: NonNullable<GapAction> | NeedsYouHandlerAction;
  entityType: string;
  /** An id this route already authorised for `userId`. */
  entityId: string | null;
  contactId?: string | null;
  /** The reply routes only (A1-R9). */
  draftOutcome?: OwnerReactionDraftOutcome;
  /** The "Not now" route only (A1-R7). */
  hiddenUntil?: string;
  /**
   * The held-sends route only (slice 7). The DECISION row's own job and
   * sender, read user-scoped, never from the press (S6-D7): the type becomes
   * `<job>:<sender>` (A1-R2), the row names the decision, and the gap is
   * always `held_for_approval` (SR-2: a reaction to a held send carries its
   * gap id, so deleting the decision can never leave a row naming nothing).
   */
  heldSend?: { decisionId: string; jobId: string; sender: string };
  logger: Logger;
}

/**
 * Record one reaction, or nothing when the press did not come from Needs-you.
 * Awaited by the caller after its action succeeded; never throws.
 */
export async function recordNeedsYouReaction(input: RecordNeedsYouReactionInput): Promise<void> {
  const { context } = input;
  if (!context) return;

  try {
    const spec =
      input.pressed in NEEDS_YOU_ACTIONS
        ? NEEDS_YOU_ACTIONS[input.pressed as NonNullable<GapAction>].reaction
        : NEEDS_YOU_HANDLER_REACTIONS[input.pressed as NeedsYouHandlerAction].reaction;

    /* A navigation is not a decision; the card never posts one, but be explicit. */
    if (spec.kind !== 'recorded') return;

    /*
     * The ROW's type (A1-R2, SA CR6-1): the same `<jobId>:<action>` the gaps
     * GET recorded for this row's exposure, or `none:<gapId>`. The press itself
     * is only `action_id`; its own job fills `job_id` when the row has none.
     */
    const { recommendationType, jobId: rowJob } = needsYouRecommendationType(context.gapId, context.action);
    const pressJob =
      input.pressed in NEEDS_YOU_ACTIONS
        ? NEEDS_YOU_ACTIONS[input.pressed as NonNullable<GapAction>].jobId
        : NEEDS_YOU_HANDLER_REACTIONS[input.pressed as NeedsYouHandlerAction].jobId;
    const jobId = rowJob !== 'none' ? rowJob : pressJob;
    const reaction =
      spec.byDraftOutcome && input.draftOutcome ? reactionForDraftOutcome(input.draftOutcome) : spec.reaction;
    const held = input.heldSend;

    await ownerReactionRepository.recordReaction({
      userId: input.userId,
      reaction,
      recommendationType: held ? heldRecommendationType(held.jobId, held.sender) : recommendationType,
      gapId: held ? 'held_for_approval' : context.gapId,
      surface: 'needs_you',
      jobId: held ? held.jobId : jobId === 'none' ? null : jobId,
      actionId: input.pressed,
      subReason: spec.subReason ?? null,
      entityType: input.entityType,
      entityId: input.entityId,
      contactId: input.contactId ?? null,
      createdBySender: held ? held.sender : context.createdBy ?? null,
      draftOutcome: input.draftOutcome ?? null,
      ...(held ? { sendDecisionId: held.decisionId } : {}),
      hiddenUntil: input.hiddenUntil ?? null,
    });
    /* The repository logged a failed insert once; the route's answer does not change (A1-R10). */
  } catch (err) {
    /* Only reachable if the map itself is broken; still never the owner's problem. */
    input.logger.error({ err, gapId: context.gapId, pressed: input.pressed }, 'Could not build the Needs-you reaction');
  }
}

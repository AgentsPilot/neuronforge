/**
 * What a Needs-you press tells the server about the row it came from, so the
 * server can record the owner's reaction (Learning Loop Phase A, slice 6, A1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE PRESS CARRIES IT (SA ruling SR-9)
 *
 * The routes a Needs-you row presses (`mark-paid`, `cancel`, `refunds`,
 * `complete`, ...) are SHARED with the invoice page, the drawer and the chat.
 * A press from the invoice page is not an answer to a recommendation, and must
 * not feed the per-type stats Phase B will act on. So a route records a
 * reaction ONLY when the request names a Needs-you item: `surface` plus a
 * `gapId` from the closed list below. Anything else records nothing.
 *
 * The browser never WRITES a reaction (A1-R10): it names the row, and the
 * route that did the work records what happened, after it succeeded.
 *
 * PURE and client-safe: the card builds the context with these helpers, the
 * routes validate it with the Zod schema in `recordNeedsYouReaction.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/reactionContext
 */

import type { GapAction, GapId } from './types';

/**
 * Every gap id, as a value. A `Record<GapId, true>` rather than a hand list,
 * so a new gap id is a type error here until it is added (the Zod enum that
 * validates `gapId` is built from it).
 */
const GAP_ID_SET: Readonly<Record<GapId, true>> = {
  enquiry_unanswered: true,
  client_reply_waiting: true,
  meeting_upcoming: true,
  quote_unwritten: true,
  quote_unsent: true,
  quote_awaiting_client: true,
  invoice_unsent: true,
  booking_cancelled: true,
  booking_refunded: true,
  meeting_unmarked: true,
  intake_outstanding: true,
  invoice_unpaid: true,
  stage_awaiting_completion: true,
  client_needs_a_word: true,
  meeting_auto_completed: true,
  quote_deadline_unanswered: true,
  quote_expired: true,
  booking_unbilled: true,
  delivery_unconfirmed: true,
  refund_requested: true,
  held_for_approval: true,
  refund_not_completed: true,
  plan_ended_unclear: true,
};

export const GAP_IDS = Object.keys(GAP_ID_SET) as [GapId, ...GapId[]];

/**
 * The shape of a creating-sender label: `owner`, or `<kind>:<id>` with a
 * lower-case id. A LABEL on the owner's own learning data, never an
 * authorisation input: a wrong label can only mislabel her own rows.
 */
export const CREATED_BY_SHAPE = /^(owner|(system|chaser|agent|advisor|client):[a-z0-9_]{1,64})$/;

/** What the card sends beside a press. `action` is the row's own recommended action. */
export interface NeedsYouReactionContext {
  surface: 'needs_you';
  gapId: GapId;
  action?: NonNullable<GapAction>;
  createdBy?: string;
}

/** The body field a press adds: `{ needsYou: {...} }`, spread into the existing body. */
export function needsYouContext(
  gapId: GapId,
  action: GapAction | undefined,
  createdBy: string | null | undefined
): { needsYou: NeedsYouReactionContext } {
  return {
    needsYou: {
      surface: 'needs_you',
      gapId,
      ...(action ? { action } : {}),
      ...(createdBy && CREATED_BY_SHAPE.test(createdBy) ? { createdBy } : {}),
    },
  };
}

/** The facts of a row that say who put it on the list. */
export interface CreatedByFacts {
  draftId?: string | null;
  draftBody?: string | null;
  viaProvider?: string | null;
  refundRecommendedAmount?: number | null;
  chaserDone?: boolean | null;
  /** `held_for_approval` (slice 7): the decision row's own sender. */
  held?: { sender: string } | null;
}

/**
 * Which sender created this Needs-you item (A1-R6): the same recording path
 * whoever created it, tagged with the creator.
 *
 *   an agent's drafted reply   `agent:draft_client_replies` (or its Outlook twin)
 *   an assessed refund request `agent:assess_refund_requests`
 *   a late invoice the chaser  `chaser:chase_invoices`
 *   finished with
 *   everything else            `system:needs_you`: the gap finder noticed it
 *
 * Held sends (slice 7) carry the decision row's own sender instead. Pure.
 */
export function createdBySenderFor(gapId: GapId, facts: CreatedByFacts): string {
  if (gapId === 'client_reply_waiting' && (facts.draftId || facts.draftBody)) {
    return facts.viaProvider === 'outlook' ? 'agent:draft_client_replies_outlook' : 'agent:draft_client_replies';
  }
  if (gapId === 'refund_requested' && typeof facts.refundRecommendedAmount === 'number') {
    return 'agent:assess_refund_requests';
  }
  if (gapId === 'invoice_unpaid' && facts.chaserDone) return 'chaser:chase_invoices';
  /* The sender the gate recorded on the hold, never one from a press (S6-D7). */
  if (gapId === 'held_for_approval' && facts.held?.sender) return facts.held.sender;
  return 'system:needs_you';
}

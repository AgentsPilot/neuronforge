/**
 * The one server path a Needs-you press takes to record the owner's reaction
 * (Learning Loop Phase A, slice 6, A1-R1 to A1-R10, SA rulings SR-4, SR-9).
 *
 * What is pinned here, for every inventory action at once:
 *   - SR-9: a press records ONLY when the request names a Needs-you item; the
 *     same route pressed from the invoice page or the drawer records nothing;
 *   - each mapped action writes exactly one reaction of the right reaction
 *     and type (A1-R2: `<jobId>:<action>`, the row's own recommended action
 *     when the press names it);
 *   - A1-R8 discard and A1-R9 draft outcomes;
 *   - A1-R6 the creating sender is carried, whichever sender created the item;
 *   - A1-R10 a failed write never throws (the repository logged it once);
 *   - the context schema refuses a malformed field and accepts every gap id.
 */

const recordReaction = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordReaction: (...args: unknown[]) => recordReaction(...args) },
}));

import {
  needsYouContextSchema,
  readNeedsYouContext,
  recordNeedsYouReaction,
  reactionForDraftOutcome,
} from '../recordNeedsYouReaction';
import { NEEDS_YOU_ACTIONS, NEEDS_YOU_HANDLER_REACTIONS } from '@/lib/business-os/gaps/actions';
import { GAP_IDS, needsYouContext } from '@/lib/business-os/gaps/reactionContext';
import type { Logger } from '@/lib/logger';

const USER = 'user-1';
const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } as unknown as Logger;

beforeEach(() => {
  jest.clearAllMocks();
  recordReaction.mockResolvedValue({ data: true, error: null });
});

describe('SR-9: only a press from a Needs-you row is a reaction', () => {
  it('records nothing when the request names no Needs-you item (invoice page, drawer, chat)', async () => {
    await recordNeedsYouReaction({
      userId: USER,
      context: undefined,
      pressed: 'mark_paid',
      entityType: 'payment_invoice',
      entityId: 'inv-1',
      logger,
    });
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('records exactly one reaction when it does', async () => {
    await recordNeedsYouReaction({
      userId: USER,
      context: needsYouContext('invoice_unpaid', 'chase_payment', 'chaser:chase_invoices').needsYou,
      pressed: 'mark_paid',
      entityType: 'payment_invoice',
      entityId: 'inv-1',
      contactId: 'contact-1',
      logger,
    });
    expect(recordReaction).toHaveBeenCalledTimes(1);
    expect(recordReaction).toHaveBeenCalledWith({
      userId: USER,
      reaction: 'approved',
      /* The row's own recommendation, so every answer to it counts against one type. */
      recommendationType: 'invoice_chase:chase_payment',
      gapId: 'invoice_unpaid',
      surface: 'needs_you',
      jobId: 'invoice_chase',
      actionId: 'mark_paid',
      subReason: null,
      entityType: 'payment_invoice',
      entityId: 'inv-1',
      contactId: 'contact-1',
      createdBySender: 'chaser:chase_invoices',
      draftOutcome: null,
      hiddenUntil: null,
    });
  });
});

describe('every inventory action writes one reaction of the right kind (A1-R5)', () => {
  const recordedGapActions = Object.entries(NEEDS_YOU_ACTIONS).filter(([, spec]) => spec.reaction.kind === 'recorded');
  const handlers = Object.entries(NEEDS_YOU_HANDLER_REACTIONS);

  it.each(recordedGapActions)('%s', async (action, spec) => {
    await recordNeedsYouReaction({
      userId: USER,
      context: { surface: 'needs_you', gapId: 'quote_unsent' },
      pressed: action as keyof typeof NEEDS_YOU_ACTIONS,
      entityType: 'x',
      entityId: 'e-1',
      logger,
    });
    expect(recordReaction).toHaveBeenCalledTimes(1);
    const written = recordReaction.mock.calls[0][0];
    expect(written.reaction).toBe(spec.reaction.kind === 'recorded' ? spec.reaction.reaction : null);
    /* No row action named: the type is the gap's own `none:<gapId>` (CR6-1); the press is action_id only. */
    expect(written.recommendationType).toBe('none:quote_unsent');
    expect(written.actionId).toBe(action);
    expect(written.jobId).toBe(spec.jobId === 'none' ? null : spec.jobId);
  });

  it.each(handlers)('%s', async (action, spec) => {
    await recordNeedsYouReaction({
      userId: USER,
      context: { surface: 'needs_you', gapId: 'client_reply_waiting' },
      pressed: action as keyof typeof NEEDS_YOU_HANDLER_REACTIONS,
      entityType: 'x',
      entityId: 'e-1',
      logger,
    });
    expect(recordReaction).toHaveBeenCalledTimes(1);
    const written = recordReaction.mock.calls[0][0];
    expect(written.reaction).toBe(spec.reaction.reaction);
    expect(written.subReason).toBe(spec.reaction.subReason ?? null);
    expect(written.recommendationType).toBe('none:client_reply_waiting');
    expect(written.actionId).toBe(action);
  });

  it('a navigation records nothing, even with a context', async () => {
    await recordNeedsYouReaction({
      userId: USER,
      context: { surface: 'needs_you', gapId: 'stage_awaiting_completion' },
      pressed: 'bill_stage',
      entityType: 'x',
      entityId: 'e-1',
      logger,
    });
    expect(recordReaction).not.toHaveBeenCalled();
  });
});

describe('drafts (A1-R8, A1-R9)', () => {
  const context = needsYouContext('client_reply_waiting', 'answer_client', 'agent:draft_client_replies').needsYou;

  it.each([
    ['edited', 'edited'],
    ['sent_as_drafted', 'approved'],
    ['no_draft', 'approved'],
    ['unknown', 'approved'],
  ] as const)('a reply %s is recorded as %s, with the outcome kept as detail', async (outcome, reaction) => {
    await recordNeedsYouReaction({
      userId: USER,
      context,
      pressed: 'answer_client',
      entityType: 'mail_thread',
      entityId: 'thread-1',
      draftOutcome: outcome,
      logger,
    });
    const written = recordReaction.mock.calls[0][0];
    expect(written.reaction).toBe(reaction);
    expect(written.draftOutcome).toBe(outcome);
    expect(reactionForDraftOutcome(outcome)).toBe(reaction);
  });

  it('discarding the agent draft is dismissed / draft_discarded, tagged with the agent that drafted it (A1-R6)', async () => {
    await recordNeedsYouReaction({
      userId: USER,
      context,
      pressed: 'discard_draft',
      entityType: 'mail_thread',
      entityId: 'thread-1',
      logger,
    });
    const written = recordReaction.mock.calls[0][0];
    expect(written.reaction).toBe('dismissed');
    expect(written.subReason).toBe('draft_discarded');
    expect(written.createdBySender).toBe('agent:draft_client_replies');
    expect(written.recommendationType).toBe('client_reply:answer_client');
  });
});

describe('A1-R10: the owner action never depends on the write', () => {
  it('a failed write resolves; the repository already logged its one line', async () => {
    recordReaction.mockResolvedValue({ data: null, error: new Error('db down') });

    await expect(
      recordNeedsYouReaction({
        userId: USER,
        context: { surface: 'needs_you', gapId: 'invoice_unpaid' },
        pressed: 'mark_paid',
        entityType: 'payment_invoice',
        entityId: 'inv-1',
        logger,
      })
    ).resolves.toBeUndefined();
    /* No second line here: one failure, one error line (the repository's). */
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a throwing write still resolves, with one error line', async () => {
    recordReaction.mockRejectedValue(new Error('boom'));

    await expect(
      recordNeedsYouReaction({
        userId: USER,
        context: { surface: 'needs_you', gapId: 'invoice_unpaid' },
        pressed: 'mark_paid',
        entityType: 'payment_invoice',
        entityId: 'inv-1',
        logger,
      })
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('the context schema (CLAUDE.md rule 2)', () => {
  it('accepts every gap id', () => {
    for (const gapId of GAP_IDS) {
      expect(needsYouContextSchema.safeParse({ surface: 'needs_you', gapId }).success).toBe(true);
    }
  });

  it('refuses another surface, an unknown gap, a malformed sender and an extra key', () => {
    expect(needsYouContextSchema.safeParse({ surface: 'advisor', gapId: 'invoice_unpaid' }).success).toBe(false);
    expect(needsYouContextSchema.safeParse({ surface: 'needs_you', gapId: 'not_a_gap' }).success).toBe(false);
    expect(
      needsYouContextSchema.safeParse({ surface: 'needs_you', gapId: 'invoice_unpaid', createdBy: 'Robert; drop' }).success
    ).toBe(false);
    expect(
      needsYouContextSchema.safeParse({ surface: 'needs_you', gapId: 'invoice_unpaid', user_id: 'someone' }).success
    ).toBe(false);
  });

  it('readNeedsYouContext: no body or no field is "no context", a malformed field is an error', () => {
    expect(readNeedsYouContext(null)).toEqual({ ok: true, context: undefined });
    expect(readNeedsYouContext({})).toEqual({ ok: true, context: undefined });
    expect(readNeedsYouContext({ other: 1 })).toEqual({ ok: true, context: undefined });
    expect(readNeedsYouContext({ needsYou: { surface: 'needs_you', gapId: 'nope' } }).ok).toBe(false);
    expect(readNeedsYouContext({ needsYou: { surface: 'needs_you', gapId: 'invoice_unpaid' } })).toEqual({
      ok: true,
      context: { surface: 'needs_you', gapId: 'invoice_unpaid' },
    });
  });

  it('the card helper drops a creating sender that does not have the label shape', () => {
    expect(needsYouContext('invoice_unpaid', undefined, 'not a sender').needsYou).toEqual({
      surface: 'needs_you',
      gapId: 'invoice_unpaid',
    });
  });
});

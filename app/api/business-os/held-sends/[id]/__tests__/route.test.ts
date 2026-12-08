/**
 * POST /api/business-os/held-sends/[id]: the owner answers a held client
 * message (Learning Loop Phase A slice 7, A2-R5, A2-R9; SA R-4, SR-2, SR-6).
 *
 * Send, Edit and send and Don't send each give the expected result and exactly
 * one reaction (through the real `recordNeedsYouReaction`, the repository
 * stubbed); an invoice paid meanwhile sends nothing and says why; a decision
 * that is not this owner's is a 404 with no effect; 401 and 400; a release
 * that loses the race with the expiry sends nothing; a send that fails goes
 * back on hold with no reaction; the audit never blocks.
 *
 * No test here reaches the network (G8): the repositories, the release and the
 * audit are stubbed.
 */

import { NextRequest } from 'next/server';

const findById = jest.fn();
const startRelease = jest.fn();
const revertRelease = jest.fn();
const closeNotOpen = jest.fn();
const reject = jest.fn();
const recordReaction = jest.fn();
const isStillOpen = jest.fn();
const sendHeldAsOwner = jest.fn();
const auditLog = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/auth', () => ({ getUser: jest.fn() }));
jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    findById: (...a: unknown[]) => findById(...a),
    startRelease: (...a: unknown[]) => startRelease(...a),
    revertRelease: (...a: unknown[]) => revertRelease(...a),
    closeNotOpen: (...a: unknown[]) => closeNotOpen(...a),
    reject: (...a: unknown[]) => reject(...a),
  },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordReaction: (...a: unknown[]) => recordReaction(...a) },
}));
jest.mock('@/lib/business-os/held/releaseHeldSend', () => ({
  isStillOpen: (...a: unknown[]) => isStillOpen(...a),
  sendHeldAsOwner: (...a: unknown[]) => sendHeldAsOwner(...a),
}));
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: (...a: unknown[]) => auditLog(...a) }) },
}));

import { POST } from '../route';
import { getUser } from '@/lib/auth';

const USER = 'user-1';
const DECISION = '11111111-2222-3333-4444-555555555555';

function held(overrides: Record<string, unknown> = {}) {
  return {
    id: DECISION,
    user_id: USER,
    job_id: 'invoice_chase',
    entity_type: 'invoice',
    entity_id: 'inv-1',
    contact_id: 'contact-1',
    sender: 'chaser:chase_invoices',
    decision: 'hold',
    reasons: ['amount_over_normal'],
    inputs: { amount: 1200, currency: 'ILS' },
    origin: { queue: 'payment_reminders', rowId: 'r-1' },
    message: { kind: 'payment_reminder', channel: 'email' },
    hold_status: 'held',
    held_at: '2026-12-06T10:00:00.000Z',
    expires_at: '2026-12-09T10:00:00.000Z',
    resolved_at: null,
    briefed_at: null,
    send_failed_at: null,
    created_at: '2026-12-06T10:00:00.000Z',
    ...overrides,
  };
}

const NEEDS_YOU = { surface: 'needs_you', gapId: 'held_for_approval', createdBy: 'chaser:chase_invoices' };

function post(body: unknown, id = DECISION) {
  return POST(
    new NextRequest(`http://localhost/api/business-os/held-sends/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  (getUser as jest.Mock).mockResolvedValue({ id: USER });
  findById.mockResolvedValue({ data: held(), error: null });
  startRelease.mockResolvedValue({ data: true, error: null });
  revertRelease.mockResolvedValue({ data: true, error: null });
  closeNotOpen.mockResolvedValue({ data: true, error: null });
  reject.mockResolvedValue({ data: true, error: null });
  recordReaction.mockResolvedValue({ data: true, error: null });
  isStillOpen.mockResolvedValue({ open: true });
  sendHeldAsOwner.mockResolvedValue({ kind: 'sent' });
  auditLog.mockResolvedValue(undefined);
});

describe('Send', () => {
  it('releases first, re-checks, sends as the owner, and records one approved reaction for the held decision', async () => {
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ sent: true, state: 'released' });
    expect(findById).toHaveBeenCalledWith(DECISION, USER);
    expect(startRelease).toHaveBeenCalledWith(DECISION, USER, false);
    expect(isStillOpen.mock.invocationCallOrder[0]).toBeGreaterThan(startRelease.mock.invocationCallOrder[0]);
    expect(sendHeldAsOwner).toHaveBeenCalledWith(expect.objectContaining({ id: DECISION }), USER, undefined);
    expect(recordReaction).toHaveBeenCalledTimes(1);
    expect(recordReaction).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER,
        reaction: 'approved',
        /* A1-R2: a held send is typed by its job and sender, from the decision row. */
        recommendationType: 'invoice_chase:chaser:chase_invoices',
        /* SR-2: the gap id travels with the decision. */
        gapId: 'held_for_approval',
        sendDecisionId: DECISION,
        jobId: 'invoice_chase',
        actionId: 'send_held',
        createdBySender: 'chaser:chase_invoices',
        entityId: 'inv-1',
      })
    );
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'BOS_HELD_SEND_RELEASED', userId: USER }));
  });

  it('the sender recorded is the decision row\'s, never the press\'s (S6-D7)', async () => {
    await post({ action: 'send', needsYou: { ...NEEDS_YOU, createdBy: 'agent:forged' } });
    expect(recordReaction).toHaveBeenCalledWith(expect.objectContaining({ createdBySender: 'chaser:chase_invoices' }));
  });
});

describe('Edit and send', () => {
  it('sends with the owner note and records one edited reaction', async () => {
    const response = await post({ action: 'edit_and_send', ownerNote: '  Just a friendly nudge.  ', needsYou: NEEDS_YOU });

    expect(response.status).toBe(200);
    expect(startRelease).toHaveBeenCalledWith(DECISION, USER, true);
    expect(sendHeldAsOwner).toHaveBeenCalledWith(expect.anything(), USER, 'Just a friendly nudge.');
    expect(recordReaction).toHaveBeenCalledTimes(1);
    expect(recordReaction).toHaveBeenCalledWith(expect.objectContaining({ reaction: 'edited', actionId: 'edit_and_send_held' }));
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'BOS_HELD_SEND_RELEASED_EDITED' }));
  });

  it('refuses an SMS reminder: it cannot take a note (section 2.3), and nothing moves', async () => {
    findById.mockResolvedValue({ data: held({ message: { kind: 'payment_reminder', channel: 'sms' } }), error: null });
    const response = await post({ action: 'edit_and_send', ownerNote: 'Hi', needsYou: NEEDS_YOU });

    expect(response.status).toBe(409);
    expect(startRelease).not.toHaveBeenCalled();
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
    expect(recordReaction).not.toHaveBeenCalled();
  });
});

describe("Don't send", () => {
  it('rejects conditionally, sends nothing, records one dismissed reaction', async () => {
    const response = await post({ action: 'dont_send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ sent: false, state: 'rejected' });
    expect(reject).toHaveBeenCalledWith(DECISION, USER);
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
    expect(startRelease).not.toHaveBeenCalled();
    expect(recordReaction).toHaveBeenCalledTimes(1);
    expect(recordReaction).toHaveBeenCalledWith(
      expect.objectContaining({ reaction: 'dismissed', subReason: 'dont_send', sendDecisionId: DECISION, gapId: 'held_for_approval' })
    );
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'BOS_HELD_SEND_REJECTED' }));
  });

  it('a reject that loses the race (already expired or answered) is a 409 with no reaction', async () => {
    reject.mockResolvedValue({ data: false, error: null });
    const response = await post({ action: 'dont_send', needsYou: NEEDS_YOU });
    expect(response.status).toBe(409);
    expect(recordReaction).not.toHaveBeenCalled();
  });
});

describe('the invoice was paid meanwhile (A2-R5)', () => {
  it('sends nothing, closes the item, and says why', async () => {
    isStillOpen.mockResolvedValue({ open: false, reason: 'invoice_paid' });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe('not_open:invoice_paid');
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
    expect(closeNotOpen).toHaveBeenCalledWith(DECISION, USER);
    /* Her answer was still Send: one reaction. */
    expect(recordReaction).toHaveBeenCalledTimes(1);
  });
});

describe('races and failures (R-4, SR-6)', () => {
  it('a release that loses to the expiry sends nothing', async () => {
    startRelease.mockResolvedValue({ data: false, error: null });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });

    expect(response.status).toBe(409);
    expect(isStillOpen).not.toHaveBeenCalled();
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('an item no longer held is a 409 before anything moves', async () => {
    findById.mockResolvedValue({ data: held({ hold_status: 'expired' }), error: null });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe('not_held:expired');
    expect(startRelease).not.toHaveBeenCalled();
  });

  it('a send that DEFINITELY failed goes back on hold and records no reaction', async () => {
    sendHeldAsOwner.mockResolvedValue({ kind: 'failed', reason: 'provider 422', definite: true });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.code).toBe('not_sent');
    expect(revertRelease).toHaveBeenCalledWith(DECISION, USER);
    expect(recordReaction).not.toHaveBeenCalled();
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('a send with no confirmed outcome (timeout, throw) is NOT put back on hold, so it can never go twice (CR7-1)', async () => {
    sendHeldAsOwner.mockResolvedValue({ kind: 'failed', reason: 'timeout', definite: false });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.code).toBe('not_confirmed');
    expect(revertRelease).not.toHaveBeenCalled();
    expect(closeNotOpen).not.toHaveBeenCalled();
    expect(recordReaction).not.toHaveBeenCalled();

    /* The row stayed `released`: a second press finds it no longer held and sends nothing. */
    findById.mockResolvedValue({ data: held({ hold_status: 'released' }), error: null });
    sendHeldAsOwner.mockClear();
    const again = await post({ action: 'send', needsYou: NEEDS_YOU });
    expect(again.status).toBe(409);
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
  });

  it('a re-check that could not READ the record puts it back on hold and sends nothing (CR7-2)', async () => {
    isStillOpen.mockResolvedValue({ open: 'unknown' });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.code).toBe('unreadable');
    expect(revertRelease).toHaveBeenCalledWith(DECISION, USER);
    expect(closeNotOpen).not.toHaveBeenCalled();
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('a step that throws before the send puts it back on hold (CR7-2)', async () => {
    isStillOpen.mockRejectedValue(new Error('socket hang up'));
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });

    expect(response.status).toBe(503);
    expect(revertRelease).toHaveBeenCalledWith(DECISION, USER);
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
  });

  it('a failed audit write changes nothing the owner is told (non-blocking)', async () => {
    auditLog.mockRejectedValue(new Error('audit down'));
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    expect(response.status).toBe(200);
  });

  it('a failed reaction write changes nothing the owner is told (A1-R10)', async () => {
    recordReaction.mockResolvedValue({ data: null, error: new Error('insert failed') });
    const response = await post({ action: 'dont_send', needsYou: NEEDS_YOU });
    expect(response.status).toBe(200);
  });
});

describe('who may answer (A2-R9)', () => {
  it('refuses a caller who is not signed in, and touches nothing', async () => {
    (getUser as jest.Mock).mockResolvedValue(null);
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });

    expect(response.status).toBe(401);
    expect(findById).not.toHaveBeenCalled();
  });

  it("a decision that is not this owner's is a 404, with no effect", async () => {
    findById.mockResolvedValue({ data: null, error: null });
    for (const action of ['send', 'dont_send'] as const) {
      const response = await post({ action, needsYou: NEEDS_YOU });
      const body = await response.json();
      expect(response.status).toBe(404);
      expect(body.code).toBe('access_denied');
    }
    expect(startRelease).not.toHaveBeenCalled();
    expect(reject).not.toHaveBeenCalled();
    expect(sendHeldAsOwner).not.toHaveBeenCalled();
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('a decision that is not a hold is a 404 too', async () => {
    findById.mockResolvedValue({ data: held({ decision: 'pass', hold_status: null }), error: null });
    const response = await post({ action: 'send', needsYou: NEEDS_YOU });
    expect(response.status).toBe(404);
  });

  it.each([
    ['an unknown action', { action: 'approve' }],
    ['edit without a note', { action: 'edit_and_send' }],
    ['a note on a plain send', { action: 'send', ownerNote: 'hi' }],
    ['a note over 500 characters', { action: 'edit_and_send', ownerNote: 'x'.repeat(501) }],
    ['a caller-supplied user id', { action: 'send', user_id: 'someone-else' }],
    ['a malformed Needs-you field', { action: 'send', needsYou: { surface: 'advisor', gapId: 'held_for_approval' } }],
  ])('refuses %s with 400 and touches nothing', async (_label, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(findById).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a uuid', async () => {
    const response = await post({ action: 'send' }, 'not-a-uuid');
    expect(response.status).toBe(400);
    expect(findById).not.toHaveBeenCalled();
  });
});

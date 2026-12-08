/**
 * A release re-checks that the thing is still open, then sends through the
 * job's OWN send function as the owner (Learning Loop Phase A slice 7, A2-R5,
 * R-4, SR-6).
 *
 *   - an invoice paid, refunded or cancelled meanwhile: not open, nothing sent
 *   - a quote answered meanwhile: not open, nothing sent
 *   - a held payment reminder goes out as the same reminder, same channel and
 *     type, by `sendReminder`, as the owner, with her note, and supersedes
 *     what the chaser queued after it went
 *   - a held agent chase goes out by `sendInvoiceChase` as the owner (a person:
 *     `askedByAPerson`), with her note
 *   - a held quote reminder goes out by `sendQuoteReminder` with its variant
 *   - a job with no release path sends nothing
 *
 * Every send function and repository is stubbed: no test here reaches the
 * network (G8).
 */

const findInvoice = jest.fn();
const findProposal = jest.fn();
const sendReminder = jest.fn();
const sendInvoiceChase = jest.fn();
const sendQuoteReminder = jest.fn();
const supersedeAfterOwnerSend = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: { findById: (...a: unknown[]) => findInvoice(...a) },
}));
jest.mock('@/lib/repositories/ProposalRepository', () => ({
  proposalRepository: { findById: (...a: unknown[]) => findProposal(...a) },
}));
jest.mock('@/lib/services/PaymentReminderService', () => ({
  paymentReminderService: { sendReminder: (...a: unknown[]) => sendReminder(...a) },
}));
jest.mock('@/lib/services/InsightActionDispatchService', () => ({
  sendInvoiceChase: (...a: unknown[]) => sendInvoiceChase(...a),
}));
jest.mock('@/lib/services/ProposalSendService', () => ({
  sendQuoteReminder: (...a: unknown[]) => sendQuoteReminder(...a),
}));
jest.mock('@/lib/business-os/jobs/preSendGate', () => ({
  supersedeAfterOwnerSend: (...a: unknown[]) => supersedeAfterOwnerSend(...a),
}));

import { isStillOpen, sendHeldAsOwner } from '../releaseHeldSend';
import type { ClientSendDecisionRow } from '@/lib/repositories/types';

const USER = 'user-1';

function decision(overrides: Partial<ClientSendDecisionRow> = {}): ClientSendDecisionRow {
  return {
    id: 'decision-1',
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
    message: { kind: 'payment_reminder', channel: 'email', reminderType: 'overdue', includePaymentLink: true },
    hold_status: 'released',
    held_at: '2026-12-06T10:00:00.000Z',
    expires_at: '2026-12-09T10:00:00.000Z',
    resolved_at: null,
    briefed_at: null,
    send_failed_at: null,
    created_at: '2026-12-06T10:00:00.000Z',
    ...overrides,
  };
}

const unpaid = { id: 'inv-1', status: 'overdue', paid_at: null, refund_status: 'none', refunded_amount: 0, refunded_at: null };

beforeEach(() => {
  jest.clearAllMocks();
  findInvoice.mockResolvedValue({ data: unpaid, error: null });
  findProposal.mockResolvedValue({ data: { id: 'prop-1', status: 'sent' }, error: null });
  sendReminder.mockResolvedValue({ data: { sent: true, reminderId: 'r-2' }, error: null });
  sendInvoiceChase.mockResolvedValue({ sent: true });
  sendQuoteReminder.mockResolvedValue({ ok: true });
  supersedeAfterOwnerSend.mockResolvedValue(undefined);
});

describe('isStillOpen (A2-R5), read user-scoped', () => {
  it('an unpaid invoice is open', async () => {
    await expect(isStillOpen(decision(), USER)).resolves.toEqual({ open: true });
    expect(findInvoice).toHaveBeenCalledWith('inv-1', USER);
  });

  it.each([
    ['paid', { ...unpaid, status: 'paid', paid_at: '2026-12-07T09:00:00.000Z' }],
    ['carrying a payment time', { ...unpaid, paid_at: '2026-12-07T09:00:00.000Z' }],
    ['refunded', { ...unpaid, refund_status: 'full', refunded_amount: 1200, refunded_at: '2026-12-07T09:00:00.000Z' }],
    ['cancelled', { ...unpaid, status: 'cancelled' }],
  ])('an invoice %s meanwhile is not open: invoice_paid', async (_label, invoice) => {
    findInvoice.mockResolvedValue({ data: invoice, error: null });
    await expect(isStillOpen(decision(), USER)).resolves.toEqual({ open: false, reason: 'invoice_paid' });
  });

  it('an invoice that is not this owner\'s (or gone) is not open', async () => {
    findInvoice.mockResolvedValue({ data: null, error: null });
    await expect(isStillOpen(decision(), USER)).resolves.toEqual({ open: false, reason: 'gone' });
    /* `.single()` answers a missing row with PGRST116: still `gone`. */
    findInvoice.mockResolvedValue({ data: null, error: Object.assign(new Error('no rows'), { code: 'PGRST116' }) });
    await expect(isStillOpen(decision(), USER)).resolves.toEqual({ open: false, reason: 'gone' });
  });

  it('a read that FAILED is unknown, never "no longer open" (CR7-2)', async () => {
    findInvoice.mockResolvedValue({ data: null, error: Object.assign(new Error('timeout'), { code: '57014' }) });
    await expect(isStillOpen(decision(), USER)).resolves.toEqual({ open: 'unknown' });
    findProposal.mockResolvedValue({ data: null, error: new Error('connection reset') });
    await expect(
      isStillOpen(decision({ job_id: 'quote_follow_up', entity_id: 'prop-1', entity_type: 'proposal' }), USER)
    ).resolves.toEqual({ open: 'unknown' });
  });

  it('a quote answered meanwhile is not open: quote_answered', async () => {
    findProposal.mockResolvedValue({ data: { id: 'prop-1', status: 'accepted' }, error: null });
    await expect(
      isStillOpen(decision({ job_id: 'quote_follow_up', entity_id: 'prop-1', entity_type: 'proposal' }), USER)
    ).resolves.toEqual({ open: false, reason: 'quote_answered' });
    expect(findProposal).toHaveBeenCalledWith('prop-1', USER);
  });

  it('an instalment is re-checked inside its own reminder dispatch, so it reads open here', async () => {
    await expect(isStillOpen(decision({ entity_id: 'installment:inst-1' }), USER)).resolves.toEqual({ open: true });
    expect(findInvoice).not.toHaveBeenCalled();
  });
});

describe('sendHeldAsOwner: the job\'s own send function, as the owner', () => {
  it('a held payment reminder goes out as the same reminder, as the owner, and supersedes after it went', async () => {
    const outcome = await sendHeldAsOwner(decision(), USER, 'A note');

    expect(outcome).toEqual({ kind: 'sent' });
    expect(sendReminder).toHaveBeenCalledWith(USER, {
      invoiceId: 'inv-1',
      contactId: 'contact-1',
      channel: 'email',
      includePaymentLink: true,
      reminderType: 'overdue',
      metadata: { releasedFrom: 'decision-1', askedByAPerson: true, ownerNote: 'A note' },
      sender: 'owner',
    });
    expect(supersedeAfterOwnerSend).toHaveBeenCalledWith({ userId: USER, jobId: 'invoice_chase', entityId: 'inv-1', decisionId: null });
    expect(sendInvoiceChase).not.toHaveBeenCalled();
  });

  it('a reminder the dispatch skipped (settled meanwhile) is not open, and nothing is superseded', async () => {
    sendReminder.mockResolvedValue({ data: { sent: false, reminderId: 'r-2', skipped: true }, error: null });
    await expect(sendHeldAsOwner(decision(), USER, undefined)).resolves.toEqual({ kind: 'not_open', reason: 'invoice_paid' });
    expect(supersedeAfterOwnerSend).not.toHaveBeenCalled();
  });

  it('a reminder that definitely failed is a definite failure, and nothing is superseded (SR-6)', async () => {
    sendReminder.mockResolvedValue({ data: { sent: false, reminderId: 'r-2' }, error: null });
    await expect(sendHeldAsOwner(decision(), USER, undefined)).resolves.toEqual({ kind: 'failed', reason: 'send_failed', definite: true });
    expect(supersedeAfterOwnerSend).not.toHaveBeenCalled();
  });

  it('a reminder with no definite transport answer is unconfirmed (CR7-1)', async () => {
    sendReminder.mockResolvedValue({ data: { sent: false, reminderId: 'r-2', unconfirmed: true }, error: null });
    await expect(sendHeldAsOwner(decision(), USER, undefined)).resolves.toEqual({
      kind: 'failed',
      reason: 'send_unconfirmed',
      definite: false,
    });
    sendReminder.mockResolvedValue({ data: null, error: new Error('dispatch threw') });
    await expect(sendHeldAsOwner(decision(), USER, undefined)).resolves.toMatchObject({ definite: false });
  });

  it('a quote reminder: a definite rejection is definite, an unknown answer is not (CR7-1)', async () => {
    const quote = decision({ job_id: 'quote_follow_up', entity_id: 'prop-1', message: {} });
    sendQuoteReminder.mockResolvedValue({ ok: false, reason: 'no_email' });
    await expect(sendHeldAsOwner(quote, USER, undefined)).resolves.toEqual({ kind: 'failed', reason: 'no_email', definite: true });
    sendQuoteReminder.mockResolvedValue({ ok: false, reason: 'gateway timeout', unconfirmed: true });
    await expect(sendHeldAsOwner(quote, USER, undefined)).resolves.toEqual({
      kind: 'failed',
      reason: 'gateway timeout',
      definite: false,
    });
  });

  it('a chase that returned not sent is definite (refused before, or blocked at, the transport)', async () => {
    sendInvoiceChase.mockResolvedValue({ sent: false, reason: 'no email address for this invoice' });
    await expect(
      sendHeldAsOwner(decision({ origin: { action: 'invoices.remind' } }), USER, undefined)
    ).resolves.toEqual({ kind: 'failed', reason: 'no email address for this invoice', definite: true });
  });

  it('a held agent chase goes out by sendInvoiceChase as the owner, a person, with her note', async () => {
    const outcome = await sendHeldAsOwner(
      decision({ sender: 'agent:chase_overdue_invoices', origin: { action: 'invoices.remind', agentId: 'a-1' } }),
      USER,
      'Thanks for looking'
    );

    expect(outcome).toEqual({ kind: 'sent' });
    expect(sendInvoiceChase).toHaveBeenCalledWith('inv-1', USER, undefined, {
      askedByAPerson: true,
      sender: 'owner',
      origin: { route: 'business-os/held-sends/[id]', action: 'edit_and_send_held', releasedFrom: 'decision-1' },
      ownerNote: 'Thanks for looking',
    });
    expect(sendReminder).not.toHaveBeenCalled();
  });

  it('a held quote reminder goes out by sendQuoteReminder with its own variant, as the owner', async () => {
    const outcome = await sendHeldAsOwner(
      decision({
        job_id: 'quote_follow_up',
        entity_type: 'proposal',
        entity_id: 'prop-1',
        sender: 'chaser:chase_quotes',
        origin: { queue: 'lead_responses', rowId: 'l-1' },
        message: { kind: 'quote_reminder', variant: 'last_call' },
      }),
      USER,
      undefined
    );

    expect(outcome).toEqual({ kind: 'sent' });
    expect(sendQuoteReminder).toHaveBeenCalledWith('prop-1', USER, {
      variant: 'last_call',
      sender: 'owner',
      origin: { route: 'business-os/held-sends/[id]', action: 'send_held', releasedFrom: 'decision-1' },
    });
  });

  it('a quote answered by the time it sends is not open', async () => {
    sendQuoteReminder.mockResolvedValue({ ok: false, reason: 'already_answered' });
    await expect(
      sendHeldAsOwner(decision({ job_id: 'quote_follow_up', entity_id: 'prop-1', message: {} }), USER, undefined)
    ).resolves.toEqual({ kind: 'not_open', reason: 'quote_answered' });
  });

  it('a send function that throws is an UNCONFIRMED failure, never a throw (CR7-1: it may have gone)', async () => {
    sendInvoiceChase.mockRejectedValue(new Error('provider down'));
    await expect(
      sendHeldAsOwner(decision({ origin: { action: 'invoices.remind' } }), USER, undefined)
    ).resolves.toEqual({ kind: 'failed', reason: 'provider down', definite: false });
  });

  it('a job with no release path sends nothing', async () => {
    await expect(sendHeldAsOwner(decision({ job_id: 'lead_enquiry' }), USER, undefined)).resolves.toEqual({
      kind: 'failed',
      reason: 'not_releasable',
      definite: true,
    });
    expect(sendReminder).not.toHaveBeenCalled();
    expect(sendInvoiceChase).not.toHaveBeenCalled();
    expect(sendQuoteReminder).not.toHaveBeenCalled();
  });
});

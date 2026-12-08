/**
 * A held quote reminder sends nothing and reports itself held, never failed
 * (Learning Loop Phase A slice 7, A2-R3).
 *
 * `sendQuoteReminder` is the one function behind the `chase_quotes` queue
 * (S-8) and the `follow_up_stalled_deals` agent (S-9). With a gate that holds,
 * it must not build or send the email, must not write the weekly marker (the
 * client heard nothing), and must answer `{ skipped, held }` so the run that
 * asked is a success. Its owner note travels to the template only on a send.
 *
 * Everything outside the function is stubbed: no test reaches the network.
 */

const findById = jest.fn();
const findRecentForEntity = jest.fn();
const createActivity = jest.fn();
const sendEmail = jest.fn();
const recordEmailSend = jest.fn();
const generateQuoteReminderEmail = jest.fn(() => ({ subject: 'Still thinking it over?', html: '<p/>' }));
const gate = jest.fn();

jest.mock('@/lib/business-os/jobs/preSendGate', () => {
  const actual = jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule();
  return { ...actual, preSendGate: (...a: unknown[]) => gate(...a) };
});
jest.mock('@/lib/repositories/ProposalRepository', () => ({
  proposalRepository: { findById: (...a: unknown[]) => findById(...a) },
}));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: {
    findRecentForEntity: (...a: unknown[]) => findRecentForEntity(...a),
    create: (...a: unknown[]) => createActivity(...a),
  },
}));
jest.mock('@/lib/notifications/emailTransport', () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) }));
jest.mock('@/lib/notifications/recordEmailSend', () => ({ recordEmailSend: (...a: unknown[]) => recordEmailSend(...a) }));
jest.mock('@/lib/email/branding', () => ({ resolveEmailBranding: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/email/templates/proposal', () => ({
  generateProposalEmail: () => ({ subject: '', html: '' }),
  generateQuoteStoppedEmail: () => ({ subject: '', html: '' }),
  generateQuoteReminderEmail: (...a: unknown[]) => generateQuoteReminderEmail(...(a as [])),
}));
jest.mock('@/lib/supabaseServer', () => {
  const row = (table: string) =>
    table === 'crm_contacts' ? { first_name: 'Dana', email: 'client@example.com' } : { language: 'en' };
  return {
    supabaseServer: {
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: () => Promise.resolve({ data: row(table), error: null }),
          insert: () => Promise.resolve({ data: null, error: null }),
        };
        return chain;
      },
    },
  };
});

process.env.BOOKING_TOKEN_SECRET = 'test-secret-for-held-quote-reminders';

import { sendQuoteReminder } from '@/lib/services/ProposalSendService';

const USER = 'owner-1';
const QUOTE = 'proposal-1';

beforeEach(() => {
  jest.clearAllMocks();
  findById.mockResolvedValue({
    data: { id: QUOTE, status: 'sent', contact_id: 'contact-1', title: 'Kitchen refit', total: 1200, currency: 'ILS', valid_until: null, extended_at: null },
    error: null,
  });
  findRecentForEntity.mockResolvedValue({ data: [], error: null });
  createActivity.mockResolvedValue({ data: { id: 'a-1' }, error: null });
  sendEmail.mockResolvedValue({ sent: true, provider: 'resend' });
  recordEmailSend.mockResolvedValue(undefined);
});

describe('a held quote reminder', () => {
  it.each([
    ['the chase_quotes queue (S-8)', 'chaser:chase_quotes'],
    ['the follow_up_stalled_deals agent (S-9)', 'agent:follow_up_stalled_deals'],
  ])('from %s sends nothing, writes no marker, and is reported held', async (_label, sender) => {
    gate.mockResolvedValue({ verdict: 'hold', decisionId: 'd-hold', reasons: ['amount_over_normal'], defer: false });

    const outcome = await sendQuoteReminder(QUOTE, USER, { sender: sender as never });

    expect(outcome).toEqual({ ok: false, reason: 'held_for_approval', skipped: true, held: true });
    expect(generateQuoteReminderEmail).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(createActivity).not.toHaveBeenCalled();
  });

  it('hands the gate what the held card shows (A2-R1): the variant and the title, never an address', async () => {
    gate.mockResolvedValue({ verdict: 'hold', decisionId: 'd-hold', reasons: ['amount_over_normal'], defer: false });
    await sendQuoteReminder(QUOTE, USER, { sender: 'chaser:chase_quotes', variant: 'last_call' });

    const input = gate.mock.calls[0][0] as { message: Record<string, unknown>; amount: number; currency: string };
    expect(input.message).toEqual({ kind: 'quote_reminder', variant: 'last_call', title: 'Kitchen refit', validUntil: null });
    expect(JSON.stringify(input.message)).not.toMatch(/@/);
    expect(input.amount).toBe(1200);
    expect(input.currency).toBe('ILS');
  });

  it('released by the owner, it sends with her note above the fixed copy', async () => {
    gate.mockResolvedValue({ verdict: 'owner', decisionId: 'd-owner', reasons: ['owner_press'], defer: false });

    const outcome = await sendQuoteReminder(QUOTE, USER, { sender: 'owner', ownerNote: 'Happy to talk it through.' });

    expect(outcome.ok).toBe(true);
    expect(generateQuoteReminderEmail).toHaveBeenCalledWith(expect.objectContaining({ ownerNote: 'Happy to talk it through.' }));
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

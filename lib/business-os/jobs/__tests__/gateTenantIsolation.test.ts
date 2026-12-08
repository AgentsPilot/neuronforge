/**
 * The gate never acts on another business's row (Learning Loop Phase A slice
 * 5a, SA SR-12, `tenant-isolation-guard`).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The send functions run as the service role, so RLS does not protect them.
 * The rule: every id a send consumes is read USER-SCOPED before the gate, and a
 * foreign id fails closed there, so neither the gate nor the transport is ever
 * called for it. And the gate's `sender` comes from the run, never from a
 * plan's parameters: an agent id that is not this business's owns no job.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockGate = jest.fn();
const mockSendEmail = jest.fn();
const mockFindAgent = jest.fn();
const mockFindInvoice = jest.fn();
const mockFindProposal = jest.fn();

jest.mock('@/lib/business-os/jobs/preSendGate', () => ({
  ...jest.requireActual('@/lib/business-os/jobs/preSendGate'),
  preSendGate: (...a: unknown[]) => mockGate(...a),
}));
jest.mock('@/lib/notifications/emailTransport', () => ({ sendEmail: (...a: unknown[]) => mockSendEmail(...a) }));
jest.mock('@/lib/repositories/AgentRepository', () => ({
  agentRepository: { findById: (...a: unknown[]) => mockFindAgent(...a) },
}));
jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: { findById: (...a: unknown[]) => mockFindInvoice(...a), list: jest.fn() },
  stripeConnectRepository: { findByUserId: jest.fn() },
}));
jest.mock('@/lib/repositories/ProposalRepository', () => ({
  proposalRepository: { findById: (...a: unknown[]) => mockFindProposal(...a) },
}));
/* Consent granted, every contact foreign: the only reads these paths make before the gate. */
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const answer = table === 'business_profiles' ? { chase_invoices_enabled: true } : null;
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: answer, error: null }),
        single: async () => ({ data: answer, error: null }),
      };
      for (const m of ['select', 'eq', 'in', 'lt', 'gte', 'order', 'limit']) chain[m] = () => chain;
      return chain;
    },
  },
}));

import { senderForRun } from '../senderForRun';
import { sendInvoiceChase } from '@/lib/services/InsightActionDispatchService';
import { sendQuoteReminder } from '@/lib/services/ProposalSendService';
import { sendBookingLink } from '@/lib/services/LeadBookingLinkService';

const USER = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  mockGate.mockReset();
  mockSendEmail.mockReset();
  mockFindAgent.mockReset();
  mockFindInvoice.mockReset();
  mockFindProposal.mockReset();
});

describe('the sender comes from the run, never from the plan', () => {
  it('a person is the owner', async () => {
    expect(await senderForRun({ userId: USER, consumer: 'chat' })).toBe('owner');
    expect(mockFindAgent).not.toHaveBeenCalled();
  });

  it('a catalogue agent of this business is named by its catalogue id, read user-scoped', async () => {
    mockFindAgent.mockResolvedValue({ data: { agent_config: { business_os_automation: { id: 'chase_overdue_invoices' } } }, error: null });
    expect(await senderForRun({ userId: USER, consumer: 'kernel', agentId: 'a-1' })).toBe('agent:chase_overdue_invoices');
    expect(mockFindAgent).toHaveBeenCalledWith('a-1', USER);
  });

  it('an agent id that is not this business\'s resolves to its own id, and so owns no job', async () => {
    mockFindAgent.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
    expect(await senderForRun({ userId: USER, consumer: 'kernel', agentId: 'foreign-agent' })).toBe('agent:foreign-agent');
  });

  it('an agent run with no id is unidentified, which owns nothing', async () => {
    expect(await senderForRun({ userId: USER, consumer: 'kernel' })).toBe('agent:unidentified');
  });
});

describe('a foreign id fails closed before the gate and the transport', () => {
  it('sendInvoiceChase (S-3): a foreign invoice', async () => {
    mockFindInvoice.mockResolvedValue({ data: null, error: null });
    const outcome = await sendInvoiceChase('foreign-invoice', USER, undefined, { sender: 'agent:chase_overdue_invoices' });
    expect(outcome.sent).toBe(false);
    expect(mockFindInvoice).toHaveBeenCalledWith('foreign-invoice', USER);
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('sendQuoteReminder (S-9): a foreign proposal', async () => {
    mockFindProposal.mockResolvedValue({ data: null, error: null });
    const outcome = await sendQuoteReminder('foreign-quote', USER, { automated: true, sender: 'agent:follow_up_stalled_deals' });
    expect(outcome).toMatchObject({ ok: false, reason: 'not_found' });
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('sendBookingLink: a foreign contact, even from the owner\'s button', async () => {
    const outcome = await sendBookingLink('foreign-contact', USER, { trigger: 'owner', sender: 'owner', jobId: 'lead_enquiry' });
    expect(outcome).toEqual({ ok: false, reason: 'not_found' });
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

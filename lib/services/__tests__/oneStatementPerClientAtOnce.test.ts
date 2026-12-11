/**
 * Two invoice chases for one client at the same moment send ONE email.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * OWNER-REPORTED, PROVEN LIVE (2026-12-09). The collection agent ran at about
 * 23:30 Jerusalem on 22 November and again on 7 December, and each time wrote
 * 14 `payment_reminders` rows for 7 invoices in the same second: TWO statements
 * to one client. Its invoices for that client were chased concurrently; each
 * `sendInvoiceChase` consolidates all of the client's invoices, and both the
 * agent's 7-day cooldown read and the gate's 3-day spacing read happen before
 * either call records its send.
 *
 * The fix is an atomic client claim in the gate (step 3b). This runs the REAL
 * `sendInvoiceChase` through the REAL gate, with the decision store faked
 * rule for rule (`testing/decisionStoreFake`), and fires the calls together.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createDecisionStoreFake } from '@/lib/business-os/jobs/testing/decisionStoreFake';
import type { HandlerFacts } from '@/lib/business-os/jobs/whoHandles';
import type { GapId } from '@/lib/business-os/gaps/types';

const mockStore = createDecisionStoreFake();
const mockFindInvoice = jest.fn();
const mockSendEmail = jest.fn();
const mockCreateReminder = jest.fn();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: {
    findById: (...a: unknown[]) => mockFindInvoice(...a),
    list: async () => ({ data: [], error: null }),
  },
}));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({
  paymentReminderRepository: {
    findRecentByInvoice: async () => ({ data: [], error: null }),
    findRecentOverdueForClient: async () => ({ data: [], error: null }),
    create: (...a: unknown[]) => mockCreateReminder(...a),
    supersedePending: async () => ({ count: 0, error: null }),
  },
}));
jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    claim: (input: never) => mockStore.claim(input),
    markSendFailed: (id: string, userId: string) => mockStore.markSendFailed(id, userId),
    supersedeLiveHolds: () => mockStore.supersedeLiveHolds(),
    lastSendToContact: async () => ({ data: null, error: null }),
    findById: async () => ({ data: { created_at: new Date().toISOString() }, error: null }),
  },
}));
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: 'Asia/Jerusalem', error: null }) },
}));
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: () => {
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: { chase_invoices_enabled: true }, error: null }),
        single: async () => ({ data: { chase_invoices_enabled: true }, error: null }),
      };
      for (const m of ['select', 'eq', 'in', 'lt', 'gte', 'order', 'limit', 'is', 'not']) chain[m] = () => chain;
      return chain;
    },
  },
}));
jest.mock('@/lib/notifications/emailTransport', () => ({
  sendEmail: (...a: unknown[]) => mockSendEmail(...a),
}));
jest.mock('@/lib/email/templates/insight-actions', () => ({
  generateChaseInvoiceEmail: () => ({ subject: 'Your invoice', html: '<p/>' }),
  generateOutstandingStatementEmail: () => ({ subject: 'Unpaid invoices', html: '<p/>' }),
  generateFollowupNudgeEmail: () => ({ subject: '', html: '' }),
  generateBookingReminderEmail: () => ({ subject: '', html: '' }),
}));
jest.mock('@/lib/payments/invoicePayLink', () => ({
  invoicePayLink: jest.fn().mockResolvedValue('https://example/pay'),
}));
jest.mock('@/lib/business-os/jobs/holdChecks', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/noHoldChecks').noHoldChecksModule()
);

const mockFacts: HandlerFacts = {
  readState: 'ok',
  chasersOn: ['chase_invoices'],
  overdueMilestones: null,
  /* A long stop rule, so the agent owns these invoices whatever today is. */
  liveAgents: new Map([['chase_overdue_invoices', 3650]]),
  coverageByGap: new Map() as Map<GapId, number>,
  claims: [],
};
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({
  loadHandlerFacts: async () => mockFacts,
  createHandlerFactsCache: () => async () => mockFacts,
}));

import { sendInvoiceChase } from '../InsightActionDispatchService';

const USER = 'owner-1';
const CONTEXT = { businessName: 'A Business', branding: {}, locale: 'en', tone: 'warm' } as never;

/** Overdue (well past day 7, so the agent's), unpaid, one client. */
function invoiceRow(id: string) {
  return {
    data: {
      id,
      user_id: USER,
      status: 'sent',
      due_date: '2026-09-01',
      client_email: 'client@example.com',
      client_name: 'Client',
      contact_id: 'contact-1',
      invoice_number: id.toUpperCase(),
      amount: 100,
      currency: 'GBP',
    },
    error: null,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.rows.length = 0;
  mockFindInvoice.mockImplementation(async (id: string) => invoiceRow(id));
  mockSendEmail.mockResolvedValue({ sent: true });
  mockCreateReminder.mockResolvedValue({ data: { id: 'rem' }, error: null });
});

describe('the agent chases two invoices of one client at once', () => {
  it('exactly one email goes; the other call defers, never sends', async () => {
    const agent = { sender: 'agent:chase_overdue_invoices' as const };

    const outcomes = await Promise.all([
      sendInvoiceChase('inv-a', USER, CONTEXT, agent),
      sendInvoiceChase('inv-b', USER, CONTEXT, agent),
    ]);

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(outcomes.filter(o => o.sent)).toHaveLength(1);
    const loser = outcomes.find(o => !o.sent) as { deferred?: boolean } | undefined;
    expect(loser?.deferred).toBe(true);

    /* One client claim won; the loser's invoice claim was released, so it is not stuck. */
    const clientClaims = mockStore.rows.filter(r => r.jobId === 'invoice_chase_client');
    expect(clientClaims.filter(r => r.decision === 'pass')).toHaveLength(1);
    expect(clientClaims.filter(r => r.decision === 'refuse')).toHaveLength(1);
    const released = mockStore.rows.filter(r => r.jobId === 'invoice_chase' && r.decision === 'pass' && r.sendFailedAt !== null);
    expect(released).toHaveLength(1);
  });

  it('three at once: still one email', async () => {
    const agent = { sender: 'agent:chase_overdue_invoices' as const };
    await Promise.all(['inv-1', 'inv-2', 'inv-3'].map(id => sendInvoiceChase(id, USER, CONTEXT, agent)));
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });
});

/**
 * A duplicate-bill hold reaches the owner ONCE while it is live (money audit
 * 2026-12-11, #11; SA point 9).
 *
 * While the hold is live, the next milestone for the same invoice is refused,
 * not held a second time, and nothing is sent either time. Real gate, the
 * decision store faked by the rules of `claim_client_send`, the facts loader
 * stubbed to report the duplicate: no test reaches the network (G8).
 */

import { createDecisionStoreFake } from '../testing/decisionStoreFake';
import { ALL_MONEY_SENDERS_ON, FIXTURE_USER as USER, PAID_CLIENT, moneyFactsFrom } from '../testing/moneyCheckFixture';
import type { MoneyCheckRead } from '../sendCheckFacts';
import type { ClaimClientSendInput } from '@/lib/repositories/types';

const mockStore = createDecisionStoreFake();
/* A history around ₪300, so no money reason trips: only the duplicate holds. */
const mockBaseFacts = moneyFactsFrom([280, 290, 300, 310, 320].map(amount => ({ amount, currency: 'ILS' })));
const mockReads: MoneyCheckRead[] = [];

jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    claim: (input: ClaimClientSendInput) => mockStore.claim(input),
    markSendFailed: (id: string, userId: string) => mockStore.markSendFailed(id, userId),
    supersedeLiveHolds: () => mockStore.supersedeLiveHolds(),
    lastSendToContact: async () => ({ data: null, error: null }),
  },
}));
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: 'UTC', error: null }) },
}));
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({ leadResponseRepository: {} }));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({ paymentReminderRepository: {} }));
jest.mock('../loadHandlerFacts', () => ({ loadHandlerFacts: jest.fn() }));
jest.mock('../sendCheckFacts', () => ({
  loadMoneyCheckFacts: async (read: MoneyCheckRead) => {
    mockReads.push(read);
    return { ...(await mockBaseFacts(read)), bookingPaidElsewhere: true, duplicateOfInvoiceId: 'd40aa0a2' };
  },
}));
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
jest.mock('@/lib/services/LeadResponseDispatchService', () => ({ CHASE_AFTER_MS: 5 * 24 * 60 * 60 * 1000 }));

import { mayProceed, preSendGate, type PreSendGateInput } from '../preSendGate';

const OPEN = '50a7624c-0000-4000-8000-000000000000';

function milestone(overdueDays: number): PreSendGateInput {
  return {
    userId: USER,
    jobId: 'invoice_chase',
    entity: { type: 'invoice', id: OPEN, ageDays: overdueDays },
    contactId: PAID_CLIENT,
    sender: 'chaser:chase_invoices',
    origin: { queue: 'payment_reminders', rowId: `r-${overdueDays}` },
    amount: 300,
    currency: 'ILS',
    message: { kind: 'payment_reminder', channel: 'email', reminderType: 'overdue' },
    facts: ALL_MONEY_SENDERS_ON,
  };
}

beforeEach(() => {
  mockStore.rows.length = 0;
  mockReads.length = 0;
});

describe('two milestones back to back on a duplicate bill', () => {
  it('holds the first, refuses the second, and sends neither', async () => {
    const first = await preSendGate(milestone(3));
    expect(first.verdict).toBe('hold');
    expect(first.reasons).toEqual(['booking_paid_on_another_invoice']);
    expect(mayProceed(first)).toBe(false);
    /* The gate asked about THIS invoice. */
    expect(mockReads[0]).toMatchObject({ invoiceId: OPEN });

    mockStore.advanceHours(24 * 2);
    const second = await preSendGate(milestone(7));

    expect(second.verdict).toBe('refuse');
    expect(mayProceed(second)).toBe(false);
    expect(mockStore.rows.filter(row => row.decision === 'hold')).toHaveLength(1);
  });
});

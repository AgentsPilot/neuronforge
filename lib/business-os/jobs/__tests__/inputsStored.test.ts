/**
 * What the gate saw is stored on every decision (Learning Loop Phase A slice 8,
 * task 8.3; A3-R8: amount, currency, median, sample size, paid-before, the
 * job's owner, the sender). Phase C is calibrated from these rows.
 *
 *   pass       amount, currency, median, sample_size, paid_before, handler, sender
 *   hold       the same, plus the reasons and the message
 *   refuse     a duplicate (the claim refused it after the checks ran): the same
 *              full set; an ownership refusal (the checks were not this
 *              sender's to run): amount, currency, the job's owner, the sender,
 *              and `checks: 'not_reached'` (S8-D2)
 *   owner      never checked: amount and currency only (A3-R3)
 *
 * Real gate, stubbed store and facts: no test reaches the network (G8).
 */

import { createDecisionStoreFake } from '../testing/decisionStoreFake';
import {
  ALL_MONEY_SENDERS_ON,
  FIXTURE_HISTORY,
  FIXTURE_USER as USER,
  NEVER_PAID_CLIENT,
  PAID_CLIENT,
  moneyFactsFrom,
} from '../testing/moneyCheckFixture';
import type { MoneyCheckRead } from '../sendCheckFacts';
import type { ClaimClientSendInput } from '@/lib/repositories/types';

const mockStore = createDecisionStoreFake();
let mockMoneyFacts = moneyFactsFrom(FIXTURE_HISTORY);
const mockClaims: ClaimClientSendInput[] = [];

jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    claim: (input: ClaimClientSendInput) => {
      mockClaims.push(input);
      return mockStore.claim(input);
    },
    markSendFailed: (id: string, userId: string) => mockStore.markSendFailed(id, userId),
    supersedeLiveHolds: () => mockStore.supersedeLiveHolds(),
    /* The client spacing read (gate step 3a): nothing sent recently. */
    lastSendToContact: async () => ({ data: null, error: null }),
  },
}));
/* The client claim (gate step 3b) reads the business clock. */
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: 'UTC', error: null }) },
}));
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({ leadResponseRepository: {} }));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({ paymentReminderRepository: {} }));
jest.mock('../loadHandlerFacts', () => ({ loadHandlerFacts: jest.fn() }));
jest.mock('../sendCheckFacts', () => ({
  loadMoneyCheckFacts: (read: MoneyCheckRead) => mockMoneyFacts(read),
}));
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
jest.mock('@/lib/services/LeadResponseDispatchService', () => ({ CHASE_AFTER_MS: 5 * 24 * 60 * 60 * 1000 }));

import { preSendGate, type PreSendGateInput } from '../preSendGate';

beforeEach(() => {
  mockStore.rows.length = 0;
  mockClaims.length = 0;
  mockMoneyFacts = moneyFactsFrom(FIXTURE_HISTORY);
});

function invoiceReminder(id: string, amount: number, currency: string, contactId: string, ageDays = 7): PreSendGateInput {
  return {
    userId: USER,
    jobId: 'invoice_chase',
    entity: { type: 'invoice', id, ageDays },
    contactId,
    sender: 'chaser:chase_invoices',
    origin: { queue: 'payment_reminders', rowId: `r-${id}` },
    amount,
    currency,
    message: { kind: 'payment_reminder', channel: 'email' },
    facts: ALL_MONEY_SENDERS_ON,
  };
}

const FULL = {
  amount: expect.any(Number),
  currency: 'ILS',
  median: 500,
  sample_size: 5,
  checks: 'run',
  handler: 'chaser',
  handler_sender: 'chaser:chase_invoices',
};

describe('inputs on every decision (A3-R8)', () => {
  it('a pass carries the full set, and the sender is the row\'s own column', async () => {
    await preSendGate(invoiceReminder('inv-pass', 900, 'ILS', PAID_CLIENT));
    expect(mockClaims[0]).toMatchObject({ decision: 'pass', sender: 'chaser:chase_invoices' });
    expect(mockClaims[0].inputs).toMatchObject({ ...FULL, amount: 900, paid_before: true });
  });

  it('a hold carries the full set', async () => {
    await preSendGate(invoiceReminder('inv-hold', 1200, 'ILS', NEVER_PAID_CLIENT));
    expect(mockClaims[0].decision).toBe('hold');
    expect(mockClaims[0].inputs).toMatchObject({ ...FULL, amount: 1200, paid_before: false });
  });

  it('a duplicate refusal carries the full set (the checks ran before the claim refused it)', async () => {
    await preSendGate(invoiceReminder('inv-dup', 900, 'ILS', PAID_CLIENT));
    await preSendGate(invoiceReminder('inv-dup', 900, 'ILS', PAID_CLIENT));
    /* The first pass also wrote its client claim (gate step 3b), so the refusal is found, not indexed. */
    const refusal = mockStore.rows.find(row => row.decision === 'refuse');
    expect(refusal).toMatchObject({ decision: 'refuse', reasons: ['duplicate_within:invoice_chase'] });
    expect(refusal?.inputs).toMatchObject({ ...FULL, amount: 900, paid_before: true });
  });

  it('an ownership refusal carries the amount, the currency, the job\'s owner and the sender, and says the checks were not reached', async () => {
    await preSendGate({
      ...invoiceReminder('inv-owned', 1200, 'ILS', PAID_CLIENT, 20),
      sender: 'advisor:chase_overdue_invoices',
      origin: { queue: 'insight_actions', rowId: 'ia-1' },
    });
    expect(mockClaims[0]).toMatchObject({ decision: 'refuse', sender: 'advisor:chase_overdue_invoices' });
    expect(mockClaims[0].inputs).toMatchObject({
      amount: 1200,
      currency: 'ILS',
      handler: 'agent',
      handler_sender: 'agent:chase_overdue_invoices',
      checks: 'not_reached',
    });
    expect(mockMoneyFacts).not.toHaveBeenCalled();
  });

  it('an owner row carries the amount and currency and is never checked', async () => {
    await preSendGate({ ...invoiceReminder('inv-owner', 5000, 'ILS', NEVER_PAID_CLIENT), sender: 'owner' });
    expect(mockClaims[0]).toMatchObject({ decision: 'owner' });
    expect(mockClaims[0].inputs).toMatchObject({ amount: 5000, currency: 'ILS' });
    expect(mockClaims[0].inputs).not.toHaveProperty('median');
    expect(mockMoneyFacts).not.toHaveBeenCalled();
  });

  it('a job with no check (a lead reply) records no money inputs and reads no money fact', async () => {
    await preSendGate({
      userId: USER,
      jobId: 'lead_enquiry',
      entity: { type: 'contact', id: NEVER_PAID_CLIENT },
      contactId: NEVER_PAID_CLIENT,
      sender: 'chaser:reply_to_enquiries',
      origin: { queue: 'lead_responses', rowId: 'l-1' },
      facts: { ...ALL_MONEY_SENDERS_ON, chasersOn: ['reply_to_enquiries'] },
    });
    expect(mockClaims[0].inputs).not.toHaveProperty('median');
    expect(mockClaims[0].inputs).not.toHaveProperty('checks');
    expect(mockMoneyFacts).not.toHaveBeenCalled();
  });
});

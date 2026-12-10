/**
 * Both A3 checks trip: ONE held item with BOTH reasons (Learning Loop Phase A
 * slice 8, task 8.4; section 13 acceptance "Both checks trip").
 *
 * The checks run before the claim (slice 7 order), so the one decision row is
 * the hold, carrying both reasons, the message and three days; a second
 * automatic send for the same entity meets that live hold and is refused, so
 * there is never a second held item for the same thing.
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
import { HOLD_DAYS } from '../holdChecks';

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

describe('₪1,200 to a never-paid client', () => {
  it('one hold row, both reasons, the message, three days', async () => {
    const decision = await preSendGate(invoiceReminder('inv-both', 1200, 'ILS', NEVER_PAID_CLIENT));

    expect(decision.verdict).toBe('hold');
    expect(decision.reasons).toEqual(['amount_over_normal', 'never_paid']);
    expect(mockStore.rows).toHaveLength(1);
    expect(mockStore.rows[0]).toMatchObject({
      decision: 'hold',
      holdStatus: 'held',
      reasons: ['amount_over_normal', 'never_paid'],
    });
    expect(mockClaims[0]).toMatchObject({ decision: 'hold', holdDays: HOLD_DAYS });
    expect(mockClaims[0].message).toMatchObject({ kind: 'payment_reminder' });
  });

  it('the next automatic run for the same invoice adds no second held item', async () => {
    await preSendGate(invoiceReminder('inv-both2', 1200, 'ILS', NEVER_PAID_CLIENT));
    const again = await preSendGate(invoiceReminder('inv-both2', 1200, 'ILS', NEVER_PAID_CLIENT));
    expect(again).toMatchObject({ verdict: 'refuse', reasons: ['duplicate_within:invoice_chase'] });
    expect(mockStore.rows.filter(row => row.decision === 'hold')).toHaveLength(1);
  });

  it('a quote that trips both is one held item with both reasons too', async () => {
    const decision = await preSendGate({
      userId: USER,
      jobId: 'quote_follow_up',
      entity: { type: 'proposal', id: 'q-both' },
      contactId: NEVER_PAID_CLIENT,
      sender: 'chaser:chase_quotes',
      origin: { queue: 'lead_responses', rowId: 'l-q-both' },
      amount: 1200,
      currency: 'ILS',
      message: { kind: 'quote_reminder', variant: 'reminder' },
      facts: ALL_MONEY_SENDERS_ON,
    });
    expect(decision.reasons).toEqual(['amount_over_normal', 'never_paid']);
    expect(mockStore.rows.filter(row => row.decision === 'hold')).toHaveLength(1);
  });

  it('only one trips: only its reason', async () => {
    expect((await preSendGate(invoiceReminder('inv-one', 1200, 'ILS', PAID_CLIENT))).reasons).toEqual(['amount_over_normal']);
    expect((await preSendGate(invoiceReminder('inv-two', 500, 'ILS', NEVER_PAID_CLIENT))).reasons).toEqual(['never_paid']);
  });
});

describe('a check that cannot read its facts holds (never sends)', () => {
  it('the history read failed: held check_unreadable', async () => {
    mockMoneyFacts = moneyFactsFrom('unreadable');
    const decision = await preSendGate(invoiceReminder('inv-unread', 500, 'ILS', PAID_CLIENT));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['check_unreadable'] });
  });

  it('the paid-before read failed: held check_unreadable', async () => {
    mockMoneyFacts = moneyFactsFrom(FIXTURE_HISTORY, { paidBefore: { [PAID_CLIENT]: 'unreadable' } });
    const decision = await preSendGate(invoiceReminder('inv-unread2', 500, 'ILS', PAID_CLIENT));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['check_unreadable'] });
  });

  it('no currency on the message: held check_unreadable', async () => {
    const decision = await preSendGate({ ...invoiceReminder('inv-nocur', 500, 'ILS', PAID_CLIENT), currency: null });
    expect(decision.verdict).toBe('hold');
    expect(decision.reasons).toContain('check_unreadable');
  });

  it('a check that throws sends nothing either: deferred, no row', async () => {
    mockMoneyFacts = jest.fn(async () => {
      throw new Error('boom');
    }) as unknown as typeof mockMoneyFacts;
    const decision = await preSendGate(invoiceReminder('inv-throw', 500, 'ILS', PAID_CLIENT));
    expect(decision).toMatchObject({ verdict: 'refuse', reasons: ['checks_unavailable'], defer: true });
    expect(mockStore.rows).toHaveLength(0);
  });
});

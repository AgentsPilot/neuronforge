/**
 * Currency isolation in the A3 unusual-amount check (Learning Loop Phase A
 * slice 8, task 8.4; A3-R4, CLAUDE.md "Never sum money across currencies").
 *
 * The usual amount is the median of paid invoices IN THE MESSAGE'S CURRENCY.
 * A USD history says nothing about a EUR reminder: it has no history, so it is
 * held `not_enough_history`, never compared with a USD median. Proven twice:
 * with the read returning only the asked currency (as the repository does) and
 * with a read that leaked every currency (the pure check filters again).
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

const USD_ONLY = [100, 100, 100, 100, 100, 100, 100].map(amount => ({ amount, currency: 'USD' }));

describe('USD-only history, EUR reminder', () => {
  it('the EUR reminder does not use the USD median: held not_enough_history, median null, sample 0', async () => {
    mockMoneyFacts = moneyFactsFrom(USD_ONLY);
    const decision = await preSendGate(invoiceReminder('inv-eur', 150, 'EUR', PAID_CLIENT));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['not_enough_history'] });
    expect(mockClaims[0].inputs).toMatchObject({ currency: 'EUR', median: null, sample_size: 0 });
  });

  it('the history read is asked for the message currency only', async () => {
    mockMoneyFacts = moneyFactsFrom(USD_ONLY);
    await preSendGate(invoiceReminder('inv-eur2', 150, 'EUR', PAID_CLIENT));
    expect(mockMoneyFacts).toHaveBeenCalledWith(expect.objectContaining({ currencies: ['EUR'], userId: USER }));
  });

  it('even if the read leaked every currency, the check counts only EUR', async () => {
    mockMoneyFacts = moneyFactsFrom(USD_ONLY, { filterByCurrency: false });
    const decision = await preSendGate(invoiceReminder('inv-eur3', 150, 'EUR', PAID_CLIENT));
    expect(decision.reasons).toEqual(['not_enough_history']);
    expect(mockClaims[0].inputs).toMatchObject({ median: null, sample_size: 0 });
  });

  it('a USD reminder against the same history is compared with the USD median, and passes under 2x', async () => {
    mockMoneyFacts = moneyFactsFrom(USD_ONLY);
    const decision = await preSendGate(invoiceReminder('inv-usd', 150, 'USD', PAID_CLIENT));
    expect(decision.verdict).toBe('pass');
    expect(mockClaims[0].inputs).toMatchObject({ currency: 'USD', median: 100, sample_size: 7 });
  });
});

describe('a mixed history: the other currencies neither lift nor lower the usual amount', () => {
  it('₪1,200 is over 2x the ILS median of ₪500 even beside large USD invoices', async () => {
    mockMoneyFacts = moneyFactsFrom(
      [...FIXTURE_HISTORY, { amount: 50_000, currency: 'USD' }, { amount: 50_000, currency: 'USD' }],
      { filterByCurrency: false }
    );
    const decision = await preSendGate(invoiceReminder('inv-ils', 1200, 'ILS', PAID_CLIENT));
    expect(decision.reasons).toEqual(['amount_over_normal']);
    expect(mockClaims[0].inputs).toMatchObject({ median: 500, sample_size: 5 });
  });

  it('nothing is summed or converted: no exchange rate is read on this path (source)', () => {
    const { readFileSync } = jest.requireActual('fs') as typeof import('fs');
    const { join } = jest.requireActual('path') as typeof import('path');
    for (const file of ['lib/business-os/jobs/sendChecks.ts', 'lib/business-os/jobs/sendCheckFacts.ts', 'lib/business-os/jobs/holdChecks.ts']) {
      expect(readFileSync(join(process.cwd(), file), 'utf8')).not.toMatch(/exchange_?rates?|convert\w*\(/i);
    }
  });
});

describe('a never-paid client in another currency is still held never_paid', () => {
  it('both checks report per their own facts', async () => {
    mockMoneyFacts = moneyFactsFrom(USD_ONLY);
    const decision = await preSendGate(invoiceReminder('inv-eur4', 150, 'EUR', NEVER_PAID_CLIENT));
    expect(decision.reasons).toEqual(['not_enough_history', 'never_paid']);
  });
});

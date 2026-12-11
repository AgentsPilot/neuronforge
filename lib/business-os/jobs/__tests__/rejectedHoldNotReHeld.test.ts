/**
 * A hold the owner declined, or that expired, is not held again on the next
 * automatic run (Learning Loop Phase A slice 8, SA carry C7-1, migration
 * 20261150).
 *
 * Before 20261150 the claim counted only live holds, so once the checks ran
 * the next automatic run for the same invoice or quote held it again and the
 * owner who said Don't send was asked again the next day. Now a `rejected` or
 * `expired` hold claims the entity for the job's interval, counted from the
 * answer: the next automatic send inside it is refused `duplicate_within`, and
 * nothing new reaches the owner. After the interval the job may ask again.
 * The owner herself is never stopped by it.
 *
 * The store is the in-memory copy of `claim_client_send` as 20261150 writes it
 * (`testing/decisionStoreFake.ts`); the migration's own text test pins that the
 * SQL says the same. Real gate, stubbed facts: no test reaches the network (G8).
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

/** `invoice_chase` claims for 40 hours (`MIN_HOURS_BETWEEN_REMINDERS`); the quote job for a week. */
const INVOICE_INTERVAL_HOURS = 40;

function quoteReminder(id: string): PreSendGateInput {
  return {
    userId: USER,
    jobId: 'quote_follow_up',
    entity: { type: 'proposal', id },
    contactId: NEVER_PAID_CLIENT,
    sender: 'chaser:chase_quotes',
    origin: { queue: 'lead_responses', rowId: `l-${id}` },
    amount: 1200,
    currency: 'ILS',
    message: { kind: 'quote_reminder', variant: 'reminder' },
    facts: ALL_MONEY_SENDERS_ON,
  };
}

describe.each([['rejected' as const], ['expired' as const]])('a %s hold', status => {
  it('the next automatic run inside the interval is refused, not held again', async () => {
    const first = await preSendGate(invoiceReminder(`inv-${status}`, 1200, 'ILS', PAID_CLIENT));
    expect(first.verdict).toBe('hold');
    expect(mockStore.resolveHold(first.decisionId as string, status)).toBe(true);

    mockStore.advanceHours(24);
    const next = await preSendGate(invoiceReminder(`inv-${status}`, 1200, 'ILS', PAID_CLIENT));

    expect(next).toMatchObject({ verdict: 'refuse', reasons: ['duplicate_within:invoice_chase'], defer: false });
    expect(mockStore.rows.filter(row => row.decision === 'hold')).toHaveLength(1);
  });

  it('the interval counts from the answer, not from the hold', async () => {
    const first = await preSendGate(invoiceReminder(`inv-${status}-late`, 1200, 'ILS', PAID_CLIENT));
    /* Answered (or expired) three days after it was held: older than the interval from the hold itself. */
    mockStore.advanceHours(72);
    mockStore.resolveHold(first.decisionId as string, status);
    mockStore.advanceHours(INVOICE_INTERVAL_HOURS - 1);

    const next = await preSendGate(invoiceReminder(`inv-${status}-late`, 1200, 'ILS', PAID_CLIENT));
    expect(next.reasons).toEqual(['duplicate_within:invoice_chase']);
  });

  it('after the interval the job may ask again (a new hold, the owner decides again)', async () => {
    const first = await preSendGate(invoiceReminder(`inv-${status}-after`, 1200, 'ILS', PAID_CLIENT));
    mockStore.resolveHold(first.decisionId as string, status);
    mockStore.advanceHours(INVOICE_INTERVAL_HOURS + 1);

    const next = await preSendGate(invoiceReminder(`inv-${status}-after`, 1200, 'ILS', PAID_CLIENT));
    expect(next.verdict).toBe('hold');
  });

  it('a quote declined is not re-held by the chaser or the agent inside the week', async () => {
    const first = await preSendGate(quoteReminder(`q-${status}`));
    mockStore.resolveHold(first.decisionId as string, status);
    mockStore.advanceHours(24 * 6);

    for (const sender of ['chaser:chase_quotes', 'agent:follow_up_stalled_deals'] as const) {
      const next = await preSendGate({ ...quoteReminder(`q-${status}`), sender });
      expect(next.reasons).toEqual(['duplicate_within:quote_follow_up']);
    }
    expect(mockStore.rows.filter(row => row.decision === 'hold')).toHaveLength(1);
  });

  it('the owner is never stopped by a declined hold', async () => {
    const first = await preSendGate(invoiceReminder(`inv-${status}-owner`, 1200, 'ILS', PAID_CLIENT));
    mockStore.resolveHold(first.decisionId as string, status);
    const owner = await preSendGate({ ...invoiceReminder(`inv-${status}-owner`, 1200, 'ILS', PAID_CLIENT), sender: 'owner' });
    expect(owner.verdict).toBe('owner');
  });
});

describe('released and superseded holds are not counted (they end in an owner row or a closed thing)', () => {
  it('a superseded hold does not claim: the next run is checked afresh', async () => {
    const first = await preSendGate(invoiceReminder('inv-sup', 1200, 'ILS', PAID_CLIENT));
    mockStore.resolveHold(first.decisionId as string, 'superseded');
    const next = await preSendGate(invoiceReminder('inv-sup', 1200, 'ILS', PAID_CLIENT));
    expect(next.verdict).toBe('hold');
  });
});

describe('the fake follows the migration (C7-1 is in the SQL)', () => {
  it('20261150 carries the same rule', () => {
    const { readFileSync } = jest.requireActual('fs') as typeof import('fs');
    const { join } = jest.requireActual('path') as typeof import('path');
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261150_claim_declined_holds.sql'), 'utf8');
    expect(sql).toContain("AND d.hold_status IN ('rejected', 'expired')");
    expect(sql).toContain('coalesce(d.resolved_at, d.created_at) > now() - p_min_interval');
  });
});

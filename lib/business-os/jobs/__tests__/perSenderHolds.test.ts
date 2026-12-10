/**
 * The A3 checks, one block per automatic sender of the two money jobs
 * (Learning Loop Phase A slice 8, task 8.4; requirement A3-R1 to A3-R3, OQ-5,
 * section 13 acceptance).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The REAL gate, the decision store faked by the rules of `claim_client_send`
 * (20261145 + 20261150), and the shared fixture: a usual ILS invoice of ₪500,
 * a ₪1,200 invoice and quote, a client who has paid and one who never has.
 * Each sender is driven with the arguments its own send function passes the
 * gate (the invoice by its age on the timeline, the reminder queue row, the
 * agent's run, the quote), and a source block proves each of those functions
 * really passes the amount, the currency and the client.
 *
 *   chaser:chase_invoices          before-due and overdue reminders (S-1, S-2)
 *   agent:chase_overdue_invoices   the collection agent (S-3)
 *   advisor:chase_overdue_invoices refused, never held (W-Q11 replaces its line)
 *   chaser:chase_quotes            quote_chase and quote_last_call (S-8)
 *   agent:follow_up_stalled_deals  the deals agent (S-9)
 *   chaser:reply_to_enquiries      never checked (OQ-5)
 *   owner                          never held (A3-R3, J-R8)
 *
 * No test reaches the network (G8): the facts, the store and the queues are stubbed.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { createDecisionStoreFake } from '../testing/decisionStoreFake';
import {
  ALL_MONEY_SENDERS_ON,
  FIXTURE_HISTORY,
  FIXTURE_USER as USER,
  NEVER_PAID_CLIENT,
  PAID_CLIENT,
  handlerFacts,
  moneyFactsFrom,
} from '../testing/moneyCheckFixture';
import type { MoneyCheckRead } from '../sendCheckFacts';

const mockStore = createDecisionStoreFake();
let mockMoneyFacts = moneyFactsFrom(FIXTURE_HISTORY);

jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    claim: (input: never) => mockStore.claim(input),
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

import { isHeld, mayProceed, preSendGate, type PreSendGateInput } from '../preSendGate';

beforeEach(() => {
  mockStore.rows.length = 0;
  mockMoneyFacts = moneyFactsFrom(FIXTURE_HISTORY);
});

/** What `dispatchReminderRow` hands the gate for an invoice reminder row. */
function reminder(id: string, ageDays: number, amount: number, contactId: string, type: 'before_due' | 'overdue'): PreSendGateInput {
  return {
    userId: USER,
    jobId: 'invoice_chase',
    entity: { type: 'invoice', id, ageDays },
    contactId,
    sender: 'chaser:chase_invoices',
    origin: { queue: 'payment_reminders', rowId: `r-${id}` },
    amount,
    currency: 'ILS',
    message: { kind: 'payment_reminder', channel: 'email', reminderType: type },
    facts: ALL_MONEY_SENDERS_ON,
  };
}

/** What `sendInvoiceChase` hands the gate for the agent or the advisor. */
function chase(id: string, ageDays: number, amount: number, contactId: string, sender: PreSendGateInput['sender']): PreSendGateInput {
  return {
    userId: USER,
    jobId: 'invoice_chase',
    entity: { type: 'invoice', id, ageDays },
    contactId,
    sender,
    origin: sender.startsWith('agent:') ? { agentId: 'agent-1', action: 'invoices.remind' } : { queue: 'insight_actions', rowId: 'ia-1' },
    amount,
    currency: 'ILS',
    message: { kind: 'invoice_chase' },
    facts: ALL_MONEY_SENDERS_ON,
  };
}

/** What `sendQuoteReminder` hands the gate. */
function quote(id: string, amount: number, contactId: string, sender: PreSendGateInput['sender'], variant = 'reminder'): PreSendGateInput {
  return {
    userId: USER,
    jobId: 'quote_follow_up',
    entity: { type: 'proposal', id },
    contactId,
    sender,
    origin: sender.startsWith('agent:') ? { agentId: 'agent-2', action: 'proposals.remind' } : { queue: 'lead_responses', rowId: `l-${id}` },
    amount,
    currency: 'ILS',
    message: { kind: 'quote_reminder', variant },
    facts: ALL_MONEY_SENDERS_ON,
  };
}

describe('PaymentReminderService, before due (S-1)', () => {
  it('₪1,200 is held amount_over_normal; nothing proceeds', async () => {
    const decision = await preSendGate(reminder('inv-b1', -2, 1200, PAID_CLIENT, 'before_due'));
    expect(decision.verdict).toBe('hold');
    expect(decision.reasons).toEqual(['amount_over_normal']);
    expect(mayProceed(decision)).toBe(false);
    expect(mockStore.rows[0]).toMatchObject({ decision: 'hold', holdStatus: 'held', sender: 'chaser:chase_invoices' });
  });

  it('₪900 to a client who has paid before is sent', async () => {
    const decision = await preSendGate(reminder('inv-b2', -2, 900, PAID_CLIENT, 'before_due'));
    expect(decision.verdict).toBe('pass');
    expect(mockStore.rows[0].decision).toBe('pass');
  });
});

describe('PaymentReminderService, overdue milestones (S-2)', () => {
  it('₪1,200 on the day-7 milestone is held; ₪900 to a paying client is sent', async () => {
    expect((await preSendGate(reminder('inv-o1', 7, 1200, PAID_CLIENT, 'overdue'))).reasons).toEqual(['amount_over_normal']);
    expect((await preSendGate(reminder('inv-o2', 7, 900, PAID_CLIENT, 'overdue'))).verdict).toBe('pass');
  });

  it('a never-paid client is held never_paid even for an ordinary amount', async () => {
    const decision = await preSendGate(reminder('inv-o3', 3, 400, NEVER_PAID_CLIENT, 'overdue'));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['never_paid'] });
  });
});

describe('chase_overdue_invoices agent (S-3)', () => {
  it('₪1,200 past the last milestone is held, never an error: the run can report it as held', async () => {
    const decision = await preSendGate(chase('inv-a1', 20, 1200, PAID_CLIENT, 'agent:chase_overdue_invoices'));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['amount_over_normal'], defer: false });
    expect(isHeld(decision)).toBe(true);
  });

  it('₪900 to a paying client goes', async () => {
    expect((await preSendGate(chase('inv-a2', 20, 900, PAID_CLIENT, 'agent:chase_overdue_invoices'))).verdict).toBe('pass');
  });
  it('CR8-1: a statement whose ₪400 anchor has a ₪5,000 sibling is held; the card figure is the sibling', async () => {
    const decision = await preSendGate({
      ...chase('inv-a3', 20, 400, PAID_CLIENT, 'agent:chase_overdue_invoices'),
      amounts: [
        { amount: 400, currency: 'ILS' },
        { amount: 5000, currency: 'ILS' },
      ],
    });
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['amount_over_normal'] });
    expect(mockStore.rows[0].inputs).toMatchObject({ amount: 5000, currency: 'ILS', median: 500, invoices_named: 2 });
  });

  it('CR8-1: a statement whose items are all normal goes; they are never summed', async () => {
    const decision = await preSendGate({
      ...chase('inv-a4', 20, 600, PAID_CLIENT, 'agent:chase_overdue_invoices'),
      amounts: [
        { amount: 600, currency: 'ILS' },
        { amount: 600, currency: 'ILS' },
        { amount: 600, currency: 'ILS' },
      ],
    });
    expect(decision.verdict).toBe('pass');
  });

  it('CR8-1: a mixed-currency statement compares each item with its own currency, and reads each currency', async () => {
    mockMoneyFacts = moneyFactsFrom([...FIXTURE_HISTORY, ...[100, 100, 100, 100, 100].map(amount => ({ amount, currency: 'USD' }))]);
    const ok = await preSendGate({
      ...chase('inv-a5', 20, 500, PAID_CLIENT, 'agent:chase_overdue_invoices'),
      amounts: [
        { amount: 500, currency: 'ILS' },
        { amount: 150, currency: 'USD' },
      ],
    });
    expect(ok.verdict).toBe('pass');
    expect(mockMoneyFacts).toHaveBeenCalledWith(expect.objectContaining({ currencies: ['ILS', 'USD'] }));

    const held = await preSendGate({
      ...chase('inv-a6', 20, 500, PAID_CLIENT, 'agent:chase_overdue_invoices'),
      amounts: [
        { amount: 500, currency: 'ILS' },
        { amount: 900, currency: 'USD' },
      ],
    });
    expect(held).toMatchObject({ verdict: 'hold', reasons: ['amount_over_normal'] });
  });
});

describe('advisor chase_invoice (W-Q11: refused, never held)', () => {
  it('the advisor never owns the invoice job, so it is refused before any check runs', async () => {
    const decision = await preSendGate(chase('inv-v1', 20, 1200, NEVER_PAID_CLIENT, 'advisor:chase_overdue_invoices'));
    expect(decision.verdict).toBe('refuse');
    expect(decision.reasons[0]).toMatch(/^owned_by:/);
    expect(mockMoneyFacts).not.toHaveBeenCalled();
    expect(mockStore.rows.some(row => row.decision === 'hold')).toBe(false);
  });
});

describe('chase_quotes: quote_chase and quote_last_call (S-8)', () => {
  it.each([['reminder'], ['last_call']])('a ₪1,200 %s is held', async variant => {
    const decision = await preSendGate(quote(`q-c-${variant}`, 1200, PAID_CLIENT, 'chaser:chase_quotes', variant));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['amount_over_normal'] });
  });

  it('₪900 to a paying client goes', async () => {
    expect((await preSendGate(quote('q-c-ok', 900, PAID_CLIENT, 'chaser:chase_quotes'))).verdict).toBe('pass');
  });
});

describe('follow_up_stalled_deals agent (S-9)', () => {
  it('a ₪1,200 quote reminder is held, as data the run reports, never an error', async () => {
    const decision = await preSendGate(quote('q-a1', 1200, PAID_CLIENT, 'agent:follow_up_stalled_deals'));
    expect(decision).toMatchObject({ verdict: 'hold', reasons: ['amount_over_normal'], defer: false });
  });
});

describe('reply_to_enquiries: never held by either check (OQ-5)', () => {
  it('a first reply to a lead who has never paid passes and no money fact is read', async () => {
    const decision = await preSendGate({
      userId: USER,
      jobId: 'lead_enquiry',
      entity: { type: 'contact', id: NEVER_PAID_CLIENT },
      contactId: NEVER_PAID_CLIENT,
      sender: 'chaser:reply_to_enquiries',
      origin: { queue: 'lead_responses', rowId: 'l-lead' },
      facts: handlerFacts({ on: ['reply_to_enquiries'] }),
    });
    expect(decision.verdict).toBe('pass');
    expect(mockMoneyFacts).not.toHaveBeenCalled();
  });
});

describe('the owner is never held (A3-R3, J-R8)', () => {
  it.each([
    ['an invoice chase', chase('inv-own', 20, 5000, NEVER_PAID_CLIENT, 'owner')],
    ['a quote reminder', quote('q-own', 5000, NEVER_PAID_CLIENT, 'owner')],
  ])('%s of ₪5,000 to a never-paid client goes, and no check runs', async (_label, input) => {
    const decision = await preSendGate(input);
    expect(decision.verdict).toBe('owner');
    expect(mayProceed(decision)).toBe(true);
    expect(mockMoneyFacts).not.toHaveBeenCalled();
  });
});

describe('every money send function hands the gate the amount, the currency and the client (source)', () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
  /** The text of each `preSendGate({ ... })` call for the job, up to its closing `});`. */
  const gateCalls = (src: string, jobId: string) =>
    [...src.matchAll(/preSendGate\(\{([\s\S]*?)\n\s*\}\);/g)].map(match => match[1]).filter(call => call.includes(`'${jobId}'`));

  it('the collection agent\'s statement hands the gate every invoice it names (CR8-1)', () => {
    const [call] = gateCalls(read('lib/services/InsightActionDispatchService.ts'), 'invoice_chase');
    expect(call).toMatch(/amounts:\s*statementRows\.map\(/);
  });

  it.each([
    ['lib/services/PaymentReminderService.ts', 'invoice_chase'],
    ['lib/services/InsightActionDispatchService.ts', 'invoice_chase'],
    ['lib/services/ProposalSendService.ts', 'quote_follow_up'],
  ])('%s (%s)', (file, jobId) => {
    const calls = gateCalls(read(file), jobId);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).toMatch(/\bamount:/);
      expect(call).toMatch(/\bcurrency:/);
      expect(call).toMatch(/\bcontactId:/);
    }
  });
});

/**
 * A held send is never sent by any worker or agent run (Learning Loop Phase A
 * slice 7, A2-R3; workplan section 12 acceptance, first line).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Nothing triggers a hold until slice 8, so holds are created the way slice 8
 * will create them: a check registered in `HOLD_CHECKS` (`holdChecks.ts`).
 *
 * 1. THE GATE (real `preSendGate`, the decision store faked by the rules of
 *    `claim_client_send`): a check's reason turns the claim into ONE `hold`
 *    row carrying the message and three days to live; the verdict does not
 *    proceed; a queue row is told `held_for_approval`; a later automatic send
 *    for the same entity meets the live hold and is refused; the owner is never
 *    held; an `owner_only` job is never checked; a check that cannot answer
 *    defers (silence never means yes).
 *
 * 2. EVERY WORKER AND AGENT PATH stops on a verdict that does not proceed,
 *    before its transport, and closes its own row as `skipped` (the three
 *    drains) or reports success (the two agents). Read on source, the way the
 *    bypass guard reads it, for the five sender kinds the acceptance names.
 *    The two shared send functions are also driven with a holding gate in
 *    `heldSendFunctionsSendNothing.test.ts`.
 *
 * No test here reaches the network (G8).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { createDecisionStoreFake } from '@/lib/business-os/jobs/testing/decisionStoreFake';
import type { HandlerFacts } from '@/lib/business-os/jobs/whoHandles';
import type { GapId } from '@/lib/business-os/gaps/types';
import type { ClaimClientSendInput } from '@/lib/repositories/types';

const mockStore = createDecisionStoreFake();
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
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({ loadHandlerFacts: jest.fn() }));
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
/* Slice 8 fills HOLD_CHECKS with the money checks; each test here registers
   its own fixture check instead. The real checks' reads are stubbed anyway,
   so nothing can reach the network (G8). */
jest.mock('@/lib/business-os/jobs/sendCheckFacts', () => ({
  loadMoneyCheckFacts: jest.fn(async () => ({ paidInvoices: 'unreadable', paidBefore: 'unreadable' })),
}));

import { HELD_FOR_APPROVAL, isHeld, mayProceed, preSendGate, refusalReason } from '@/lib/business-os/jobs/preSendGate';
import { HOLD_CHECKS, HOLD_DAYS } from '@/lib/business-os/jobs/holdChecks';

const USER = '11111111-1111-4111-8111-111111111111';

function facts(on: HandlerFacts['chasersOn'], agents: Record<string, number> = {}): HandlerFacts {
  return {
    readState: 'ok',
    chasersOn: on,
    overdueMilestones: null,
    liveAgents: new Map(Object.entries(agents)),
    coverageByGap: new Map() as Map<GapId, number>,
    claims: [],
  };
}

const quoteChaser = {
  userId: USER,
  jobId: 'quote_follow_up' as const,
  entity: { type: 'proposal' as const, id: 'prop-1' },
  contactId: 'contact-1',
  sender: 'chaser:chase_quotes' as const,
  origin: { queue: 'lead_responses' as const, rowId: 'l-1' },
  amount: 1200,
  currency: 'ILS',
  message: { kind: 'quote_reminder', variant: 'reminder', title: 'Kitchen refit' },
  facts: facts(['chase_quotes']),
};

beforeEach(() => {
  mockStore.rows.length = 0;
  mockClaims.length = 0;
  delete HOLD_CHECKS.quote_follow_up;
  delete HOLD_CHECKS.invoice_chase;
  delete HOLD_CHECKS.invoice_delivery;
});

afterAll(() => {
  delete HOLD_CHECKS.quote_follow_up;
  delete HOLD_CHECKS.invoice_chase;
  delete HOLD_CHECKS.invoice_delivery;
});

describe('1. the gate can hold (slice 7 slot)', () => {
  it('slice 8 registers the money checks on the two money jobs only (OQ-5)', () => {
    const src = readFileSync(join(process.cwd(), 'lib/business-os/jobs/holdChecks.ts'), 'utf8');
    const registry = /export const HOLD_CHECKS: Partial<Record<JobId, HoldCheck>> = \{([^}]*)\};/.exec(src);
    expect(registry).not.toBeNull();
    const keys = [...(registry?.[1] ?? '').matchAll(/(\w+):\s*moneyCheck/g)].map(match => match[1]).sort();
    expect(keys).toEqual(['invoice_chase', 'quote_follow_up']);
  });

  it('a check\'s reason becomes ONE hold row with the message and three days; the send does not proceed', async () => {
    HOLD_CHECKS.quote_follow_up = async () => ['amount_over_normal'];

    const decision = await preSendGate(quoteChaser);

    expect(decision.verdict).toBe('hold');
    expect(isHeld(decision)).toBe(true);
    expect(mayProceed(decision)).toBe(false);
    expect(decision.defer).toBe(false);
    expect(decision.reasons).toEqual(['amount_over_normal']);
    expect(mockStore.rows).toHaveLength(1);
    expect(mockStore.rows[0]).toMatchObject({ decision: 'hold', holdStatus: 'held', sender: 'chaser:chase_quotes' });
    expect(mockClaims[0]).toMatchObject({
      decision: 'hold',
      reasons: ['amount_over_normal'],
      holdDays: HOLD_DAYS,
      message: { kind: 'quote_reminder', variant: 'reminder', title: 'Kitchen refit' },
    });
    expect(HOLD_DAYS).toBe(3);
  });

  it('a queue row the gate held is closed with one reason: held_for_approval', async () => {
    HOLD_CHECKS.quote_follow_up = async () => ['never_paid', 'amount_over_normal'];
    const decision = await preSendGate(quoteChaser);
    expect(refusalReason(decision)).toBe(HELD_FOR_APPROVAL);
  });

  it('a pass carries no message: only a hold stores what would be sent (A2-R1)', async () => {
    const decision = await preSendGate(quoteChaser);
    expect(decision.verdict).toBe('pass');
    expect(mockClaims[0]).toMatchObject({ decision: 'pass', message: null, holdDays: null });
  });

  it('while it is held, every automatic sender for the same entity is refused (the live hold)', async () => {
    HOLD_CHECKS.quote_follow_up = async () => ['amount_over_normal'];
    await preSendGate(quoteChaser);
    delete HOLD_CHECKS.quote_follow_up;

    const again = await preSendGate(quoteChaser);
    const agent = await preSendGate({
      ...quoteChaser,
      sender: 'agent:follow_up_stalled_deals',
      facts: facts([], { follow_up_stalled_deals: 45 }),
    });

    expect(again.verdict).toBe('refuse');
    expect(agent.verdict).toBe('refuse');
    expect(mayProceed(again) || mayProceed(agent)).toBe(false);
  });

  it('and the resolver says the held entity is the owner\'s, for every automatic sender (task 7.7)', async () => {
    const withHold: HandlerFacts = {
      ...facts(['chase_quotes']),
      claims: [{ kind: 'hold', jobId: 'quote_follow_up', entityId: 'prop-1' }],
    };
    const decision = await preSendGate({ ...quoteChaser, facts: withHold });
    expect(decision.verdict).toBe('refuse');
    expect(decision.reasons).toEqual(['owned_by:owner']);
  });

  it('the owner is never held: the press is the approval (J-R8)', async () => {
    HOLD_CHECKS.quote_follow_up = async () => ['amount_over_normal'];
    const decision = await preSendGate({ ...quoteChaser, sender: 'owner' });
    expect(decision.verdict).toBe('owner');
    expect(mayProceed(decision)).toBe(true);
  });

  it('an owner_only job is never checked', async () => {
    const check = jest.fn(async () => ['amount_over_normal']);
    HOLD_CHECKS.invoice_delivery = check;
    const decision = await preSendGate({
      ...quoteChaser,
      jobId: 'invoice_delivery',
      entity: { type: 'invoice', id: 'inv-9' },
      sender: 'system:accepted_quote' as never,
    });
    expect(check).not.toHaveBeenCalled();
    expect(decision.verdict).toBe('pass');
  });

  it('a check that cannot answer sends nothing and the row waits (D-4: silence never means yes)', async () => {
    HOLD_CHECKS.quote_follow_up = async () => {
      throw new Error('median unreadable');
    };
    const decision = await preSendGate(quoteChaser);
    expect(decision).toMatchObject({ verdict: 'refuse', defer: true, reasons: ['checks_unavailable'] });
    expect(mayProceed(decision)).toBe(false);
    expect(mockStore.rows).toHaveLength(0);
  });
});

describe('2. every worker and agent path stops on a held verdict, before its transport', () => {
  const read = (file: string) =>
    readFileSync(join(process.cwd(), file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');

  it('payment_reminders: the drain and the ad-hoc send close a stopped row as skipped and send nothing', () => {
    const src = read('lib/services/PaymentReminderService.ts');
    const dispatch = src.slice(src.indexOf('private async dispatchReminderRow('), src.indexOf('private async sendEmailReminder('));
    expect(dispatch.indexOf('if (!mayProceed(gate))')).toBeGreaterThan(dispatch.indexOf('await preSendGate('));
    expect(dispatch.indexOf('if (!mayProceed(gate))')).toBeLessThan(dispatch.indexOf('this.sendEmailReminder('));
    const drain = src.slice(src.indexOf('async processDueReminders('), src.indexOf('async processOverdueItems('));
    expect(drain).toMatch(/if \(gate && !mayProceed\(gate\)\) \{[\s\S]*?markSkipped\(reminder\.id, reminder\.user_id, refusalReason\(gate\), gate\.decisionId\)/);
  });

  it('lead_responses (chase_quotes): the quote chase goes through sendQuoteReminder, which stops before sendEmail', () => {
    const quote = read('lib/services/ProposalSendService.ts');
    const fn = quote.slice(quote.indexOf('export async function sendQuoteReminder('));
    expect(fn.indexOf('if (!mayProceed(gate))')).toBeLessThan(fn.indexOf('await sendEmail('));
    expect(fn).toMatch(/gate\.verdict === 'hold' \? \{ held: true as const \} : \{\}/);
    const lead = read('lib/services/LeadResponseDispatchService.ts');
    expect(lead).toMatch(/sendQuoteReminder\(/);
  });

  it('insight_actions and the collection agent: sendInvoiceChase stops before sendEmail and reports held', () => {
    const src = read('lib/services/InsightActionDispatchService.ts');
    const fn = src.slice(src.indexOf('export async function sendInvoiceChase('));
    expect(fn.indexOf('if (!mayProceed(gate))')).toBeLessThan(fn.indexOf('await sendEmail('));
    expect(fn).toMatch(/gate\.verdict === 'hold' \? \{ held: true as const \} : \{\}/);
  });

  it('the two agents (chase_overdue_invoices, follow_up_stalled_deals) report a held send as success, with held counted', () => {
    const src = read('lib/business-os/bizql/mutate/MutateExecutor.ts');
    /* The held flag is built beside the return so the skipped data stays on
       one line (aWorkingGuardIsNotAFailure reads it within a short window). */
    expect(src).toMatch(/const held = outcome\.held \? \{ held: true \} : \{\};/);
    expect(src).toMatch(/chased: false, skipped: true, invoiceId, reason: outcome\.reason \?\? null, \.\.\.held \},\s*error: null/);
    expect(src).toMatch(/reminded: false,\s*skipped: true,\s*proposalId,\s*reason: outcome\.reason \?\? null,\s*\.\.\.\(outcome\.held \? \{ held: true \} : \{\}\),\s*\},\s*error: null/);
  });
});

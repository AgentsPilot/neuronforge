/**
 * The one pre-send gate (Learning Loop Phase A slice 5a, J-R2, J-R3, J-R5,
 * J-R8, OQ-14, SA rulings W-Q5, W-Q11, SR-6, SR-11).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The order the gate promises, each step proven on its own:
 *
 *   1. owner      recorded, never refused, never stopped by a lost record
 *   2. ownership  `whoHandles` is the single answer; an unreadable answer is a
 *                 refusal the caller DEFERS (no send, not terminal)
 *   3. claim      a second automatic send inside the job's interval is refused
 *                 `duplicate_within:<job>`; a claim whose send definitely
 *                 failed does not block the retry (W-Q5)
 *   4. checks     not here: the registry is stubbed empty (`testing/noHoldChecks`);
 *                 the slice 8 checks have their own suites (`sendChecks`,
 *                 `perSenderHolds`, `currencyNeverMixed`, `bothReasons`,
 *                 `inputsStored`, `rejectedHoldNotReHeld`)
 *
 * plus the two job kinds that are not ordinary: `owner_only` (record only,
 * nothing that is sent today stops) and `never_automatic` (OQ-14: only the
 * owner ever answers a stranger who emailed in).
 *
 * The store is an in-memory copy of `claim_client_send`'s rules
 * (`testing/decisionStoreFake.ts`), so these are the decisions the database
 * would take.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createDecisionStoreFake } from '../testing/decisionStoreFake';
import type { HandlerFacts } from '../whoHandles';
import type { OperationalAutomationId } from '@/lib/business-os/gaps/automations';
import type { GapId } from '@/lib/business-os/gaps/types';

const mockStore = createDecisionStoreFake();
const mockSupersedeLead = jest.fn(async () => ({ count: 1, error: null }));
const mockSupersedeReminders = jest.fn(async () => ({ count: 1, error: null }));
const mockLoadFacts = jest.fn();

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
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({
  leadResponseRepository: { supersedePending: (...args: unknown[]) => mockSupersedeLead(...(args as [])) },
}));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({
  paymentReminderRepository: { supersedePending: (...args: unknown[]) => mockSupersedeReminders(...(args as [])) },
}));
jest.mock('../loadHandlerFacts', () => ({ loadHandlerFacts: (...args: unknown[]) => mockLoadFacts(...args) }));
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
/* Slice 8: these tests are about ownership and the claim. The A3 checks read
   paid history through repositories, so the registry is stubbed empty here
   and no test reaches the network (G8). */
jest.mock('../holdChecks', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/noHoldChecks').noHoldChecksModule()
);

import {
  isDefiniteRejection,
  mayProceed,
  preSendGate,
  recordSendFailed,
  supersedeAfterOwnerSend,
} from '../preSendGate';

const USER = '11111111-1111-4111-8111-111111111111';

function facts(over: { on?: OperationalAutomationId[]; agents?: Record<string, number> } = {}): HandlerFacts {
  return {
    readState: 'ok',
    chasersOn: over.on ?? [],
    overdueMilestones: null,
    liveAgents: new Map(Object.entries(over.agents ?? {})),
    coverageByGap: new Map() as Map<GapId, number>,
    claims: [],
  };
}

const unknown: HandlerFacts = { ...facts(), readState: 'unknown' };

const invoice = (id: string, ageDays: number) => ({ type: 'invoice' as const, id, ageDays });

beforeEach(() => {
  mockStore.rows.length = 0;
  mockSupersedeLead.mockClear();
  mockSupersedeReminders.mockClear();
  mockLoadFacts.mockReset();
});

describe('1. the owner', () => {
  it('is recorded as an owner row and never refused, even with every automatic sender on', async () => {
    const decision = await preSendGate({
      userId: USER,
      jobId: 'invoice_chase',
      entity: invoice('inv-1', 5),
      contactId: null,
      sender: 'owner',
      origin: { route: 'test' },
      facts: facts({ on: ['chase_invoices'], agents: { chase_overdue_invoices: 60 } }),
    });
    expect(decision.verdict).toBe('owner');
    expect(mayProceed(decision)).toBe(true);
    expect(mockStore.rows).toHaveLength(1);
    expect(mockStore.rows[0].decision).toBe('owner');
  });

  it('never reads the facts: the press is the approval (J-R8)', async () => {
    await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: { type: 'proposal', id: 'q-1' }, contactId: null, sender: 'owner', origin: {} });
    expect(mockLoadFacts).not.toHaveBeenCalled();
  });

  it('a later automatic send for the same invoice inside the interval loses at the claim', async () => {
    const f = facts({ on: ['chase_invoices'] });
    await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-1', 3), contactId: null, sender: 'owner', origin: {}, facts: f });
    const chaser = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-1', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    expect(chaser.verdict).toBe('refuse');
    expect(chaser.reasons).toEqual(['duplicate_within:invoice_chase']);
    expect(chaser.defer).toBe(false);
  });
});

describe('2. ownership (J-R2), the invoice timeline (W-Q8)', () => {
  const live = facts({ on: ['chase_invoices'], agents: { chase_overdue_invoices: 60 } });

  /* Default milestones [3, 7] (owner decision 2026-12-09): the chaser owns through day 7. */
  it('the chaser passes on its own milestone; the agent is refused there', async () => {
    const chaser = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-2', 7), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: live });
    expect(chaser.verdict).toBe('pass');

    const agent = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-3', 5), contactId: null, sender: 'agent:chase_overdue_invoices', origin: {}, facts: live });
    expect(agent.verdict).toBe('refuse');
    expect(agent.reasons).toEqual(['owned_by:chaser:chase_invoices']);
  });

  it('the agent passes after the last milestone, inside its stop rule', async () => {
    const agent = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-4', 20), contactId: null, sender: 'agent:chase_overdue_invoices', origin: {}, facts: live });
    expect(agent.verdict).toBe('pass');
  });

  it('past the stop rule nobody automatic owns it: refused owned_by:owner', async () => {
    const agent = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-5', 70), contactId: null, sender: 'agent:chase_overdue_invoices', origin: {}, facts: live });
    expect(agent.reasons).toEqual(['owned_by:owner']);
  });

  it('a gated agent (chase_invoices off) owns nothing (S2-D9)', async () => {
    const gated = facts({ agents: { chase_overdue_invoices: 60 } });
    const agent = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-6', 20), contactId: null, sender: 'agent:chase_overdue_invoices', origin: {}, facts: gated });
    expect(agent.verdict).toBe('refuse');
  });

  it('W-Q11: a queued advisor chase is refused owned_by:<handler>, never sent, never held', async () => {
    for (const day of [5, 20, 70]) {
      const advisor = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice(`inv-a${day}`, day), contactId: null, sender: 'advisor:chase_overdue_invoices', origin: { queue: 'insight_actions' }, facts: live });
      expect(advisor.verdict).toBe('refuse');
      expect(advisor.reasons[0]).toMatch(/^owned_by:/);
      expect(mockStore.rows.some(r => r.decision === 'hold')).toBe(false);
    }
  });

  it('quotes: the chaser and the agent each own their own reach, and the weekly claim keeps one nudge', async () => {
    const both = facts({ on: ['chase_quotes'], agents: { follow_up_stalled_deals: 30 } });
    const quote = { type: 'proposal' as const, id: 'q-2' };
    const chaser = await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: quote, contactId: null, sender: 'chaser:chase_quotes', origin: {}, facts: both });
    expect(chaser.verdict).toBe('pass');
    const agent = await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: quote, contactId: null, sender: 'agent:follow_up_stalled_deals', origin: {}, facts: both });
    expect(agent.reasons).toEqual(['duplicate_within:quote_follow_up']);
    mockStore.advanceHours(7 * 24 + 1);
    const nextWeek = await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: quote, contactId: null, sender: 'agent:follow_up_stalled_deals', origin: {}, facts: both });
    expect(nextWeek.verdict).toBe('pass');
  });

  it('a chaser whose switch is now off is refused, and so is a user-built agent that owns no job', async () => {
    const off = facts({});
    const chaser = await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: { type: 'proposal', id: 'q-3' }, contactId: null, sender: 'chaser:chase_quotes', origin: {}, facts: off });
    expect(chaser.reasons).toEqual(['owned_by:owner']);
    const own = await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: { type: 'proposal', id: 'q-3' }, contactId: null, sender: 'agent:9f1c', origin: {}, facts: facts({ on: ['chase_quotes'] }) });
    expect(own.verdict).toBe('refuse');
  });
});

describe('2a. cannot tell: refuse and DEFER (J-R5 send half, SR-11)', () => {
  it('records resolver_unreadable and asks the caller to defer, never a terminal refusal', async () => {
    const decision = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-7', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: unknown });
    expect(decision).toMatchObject({ verdict: 'refuse', reasons: ['resolver_unreadable'], defer: true });
    expect(mockStore.rows[0].decision).toBe('refuse');
    expect(mayProceed(decision)).toBe(false);
  });

  it('loads the facts itself when the caller has none, and the load failing is still a deferral', async () => {
    mockLoadFacts.mockResolvedValue(unknown);
    const decision = await preSendGate({ userId: USER, jobId: 'quote_follow_up', entity: { type: 'proposal', id: 'q-4' }, contactId: null, sender: 'chaser:chase_quotes', origin: {} });
    expect(mockLoadFacts).toHaveBeenCalledWith(USER);
    expect(decision.defer).toBe(true);
  });
});

describe('3. the claim (J-R3, W-Q5)', () => {
  const f = facts({ on: ['chase_invoices'] });

  it('a send that definitely failed releases its claim, so the retry passes', async () => {
    const first = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-8', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    await recordSendFailed(first, USER);
    const retry = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-8', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    expect(retry.verdict).toBe('pass');
  });

  it('an unknown outcome keeps the claim (a missed message beats a double one)', async () => {
    await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-9', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    const retry = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-9', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    expect(retry.reasons).toEqual(['duplicate_within:invoice_chase']);
  });

  it('the invoice interval is the 40 hours of MIN_HOURS_BETWEEN_REMINDERS, not a new number', async () => {
    await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-10', 3), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    mockStore.advanceHours(41);
    const later = await preSendGate({ userId: USER, jobId: 'invoice_chase', entity: invoice('inv-10', 7), contactId: null, sender: 'chaser:chase_invoices', origin: {}, facts: f });
    expect(later.verdict).toBe('pass');
  });

  it('isDefiniteRejection: blocked, no transport or a 4xx only', () => {
    expect(isDefiniteRejection({ sent: false, provider: 'resend', blocked: 'invalid_recipient' })).toBe(true);
    expect(isDefiniteRejection({ sent: false, provider: 'none' })).toBe(true);
    expect(isDefiniteRejection({ sent: false, provider: 'resend', providerStatus: 422 })).toBe(true);
    expect(isDefiniteRejection({ sent: false, provider: 'resend', providerStatus: 503 })).toBe(false);
    expect(isDefiniteRejection({ sent: false, provider: 'resend' })).toBe(false);
    expect(isDefiniteRejection({ sent: true, provider: 'resend' })).toBe(false);
  });
});

describe('owner_only jobs: record only, nothing sent today stops', () => {
  it('an agent and a system sender of invoice delivery pass, twice, with no interval', async () => {
    for (const sender of ['agent:custom', 'system:proposal_accepted', 'agent:custom'] as const) {
      const decision = await preSendGate({ userId: USER, jobId: 'invoice_delivery', entity: { type: 'invoice', id: 'inv-11' }, contactId: null, sender, origin: {} });
      expect(decision.verdict).toBe('pass');
    }
    expect(mockLoadFacts).not.toHaveBeenCalled();
  });
});

describe('never_automatic: a stranger who emailed in (OQ-14, owner fix 5a-X)', () => {
  it('refuses every automatic sender, records it, and never defers', async () => {
    for (const sender of ['chaser:reply_to_enquiries', 'agent:follow_up_new_enquiries', 'advisor:send_followup_nudge', 'agent:unidentified'] as const) {
      const decision = await preSendGate({ userId: USER, jobId: 'email_enquiry', entity: { type: 'contact', id: 'c-1' }, contactId: 'c-1', sender, origin: {} });
      expect(decision).toMatchObject({ verdict: 'refuse', reasons: ['owner_only:email_enquiry'], defer: false });
    }
    expect(mockStore.rows.every(r => r.decision === 'refuse')).toBe(true);
  });

  it('the owner pressing the button is an owner send, recorded, never held', async () => {
    const decision = await preSendGate({ userId: USER, jobId: 'email_enquiry', entity: { type: 'contact', id: 'c-2' }, contactId: 'c-2', sender: 'owner', origin: {} });
    expect(decision.verdict).toBe('owner');
    expect(mockStore.rows[0].decision).toBe('owner');
  });
});

describe('the owner path supersedes after success (SR-6), derived from the registry', () => {
  it('invoice chase: payment_reminders (carriedOutBy) and the legacy lead kind', async () => {
    await supersedeAfterOwnerSend({ userId: USER, jobId: 'invoice_chase', entityId: 'inv-12', decisionId: 'd-9' });
    expect(mockSupersedeReminders).toHaveBeenCalledWith({ userId: USER, invoiceId: 'inv-12', decisionId: 'd-9' });
    expect(mockSupersedeLead).toHaveBeenCalledWith(expect.objectContaining({ kinds: ['invoice_chase'], entityId: 'inv-12' }));
  });

  it('quote follow-up: the chaser chase and last call, never payment_reminders', async () => {
    await supersedeAfterOwnerSend({ userId: USER, jobId: 'quote_follow_up', entityId: 'q-5', decisionId: null });
    expect(mockSupersedeLead).toHaveBeenCalledWith(expect.objectContaining({ kinds: ['quote_chase', 'quote_last_call'], entityId: 'q-5' }));
    expect(mockSupersedeReminders).not.toHaveBeenCalled();
  });

  it('an instalment key is never treated as an invoice row', async () => {
    await supersedeAfterOwnerSend({ userId: USER, jobId: 'invoice_chase', entityId: 'installment:i-1', decisionId: null });
    expect(mockSupersedeReminders).not.toHaveBeenCalled();
  });
});

/**
 * Every other job, across every sender (Learning Loop Phase A slice 5b, task
 * 5.14, J-R2, J-R3, J-R7, J-R8, OQ-2).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The gate's decisions for the 5b jobs, through the real `preSendGate` and an
 * in-memory copy of `claim_client_send`'s rules (`decisionStoreFake`). One
 * describe per acceptance line of §10:
 *
 *   lead           the lead chaser, the follow-up agent and the advisor nudge
 *                  send at most one message per interval
 *   quiet clients  the advisor nudge sends nothing to a contact the rebook,
 *   and abandoned  win-back or abandoned senders own; it still sends where
 *                  nobody automatic works the job (nothing sent today stops)
 *   booking        the advisor reminder sends nothing for a booking the
 *   reminder       standing reminder covers; once per booking
 *   intake         the day-before reminder and the intake chaser never both
 *                  send inside a day (two chasers, one job: each its own row)
 *   owner          a press is recorded and never refused, and stops the next
 *                  automatic send inside the interval
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createDecisionStoreFake } from '../testing/decisionStoreFake';
import type { HandlerFacts } from '../whoHandles';
import type { OperationalAutomationId } from '@/lib/business-os/gaps/automations';
import type { GapId } from '@/lib/business-os/gaps/types';

const mockStore = createDecisionStoreFake();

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
  leadResponseRepository: { supersedePending: jest.fn(async () => ({ count: 0, error: null })) },
}));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({
  paymentReminderRepository: { supersedePending: jest.fn(async () => ({ count: 0, error: null })) },
}));
jest.mock('../loadHandlerFacts', () => ({ loadHandlerFacts: jest.fn() }));
/* The interval constants the gate resolves from their own modules. */
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
jest.mock('@/lib/services/LeadResponseDispatchService', () => ({ CHASE_AFTER_MS: 5 * 24 * 60 * 60 * 1000 }));
jest.mock('@/lib/scheduling/abandonedRecovery', () => ({ ONE_PER_ADDRESS_DAYS: 7 }));

import { preSendGate } from '../preSendGate';
import type { GateSender, JobId } from '../jobs';

const USER = '66666666-6666-4666-8666-666666666666';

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

const contact = (id: string) => ({ type: 'contact' as const, id });
const booking = (id: string) => ({ type: 'booking' as const, id });

function send(jobId: JobId, entity: { type: 'contact' | 'booking'; id: string }, sender: GateSender, f: HandlerFacts) {
  return preSendGate({ userId: USER, jobId, entity, contactId: entity.type === 'contact' ? entity.id : null, sender, origin: {}, facts: f });
}

beforeEach(() => {
  mockStore.rows.length = 0;
});

describe('lead (S-13, S-14, S-18): at most one message per interval', () => {
  const both = facts({ on: ['reply_to_enquiries'], agents: { follow_up_new_enquiries: 30 } });

  it('the chaser sends; the follow-up agent inside the interval loses at the claim', async () => {
    expect((await send('lead_enquiry', contact('c-1'), 'chaser:reply_to_enquiries', both)).verdict).toBe('pass');
    const agent = await send('lead_enquiry', contact('c-1'), 'agent:follow_up_new_enquiries', both);
    expect(agent).toMatchObject({ verdict: 'refuse', reasons: ['duplicate_within:lead_enquiry'], defer: false });
  });

  it('the agent passes for a contact nobody wrote to (each sender its own claimant)', async () => {
    expect((await send('lead_enquiry', contact('c-2'), 'agent:follow_up_new_enquiries', both)).verdict).toBe('pass');
  });

  it('J-R7: the advisor nudge is refused where the lead chaser works the job', async () => {
    const nudge = await send('lead_enquiry', contact('c-3'), 'advisor:send_followup_nudge', both);
    expect(nudge).toMatchObject({ verdict: 'refuse', reasons: ['owned_by:chaser:reply_to_enquiries'] });
  });

  it('the advisor nudge still goes where nobody automatic works the job (nothing sent today stops)', async () => {
    const nudge = await send('lead_enquiry', contact('c-4'), 'advisor:send_followup_nudge', facts());
    expect(nudge.verdict).toBe('pass');
    const again = await send('lead_enquiry', contact('c-4'), 'advisor:send_followup_nudge', facts());
    expect(again.reasons).toEqual(['duplicate_within:lead_enquiry']);
  });
});

describe('quiet clients and abandoned checkout (S-15, S-16, S-18, S-26, S-27)', () => {
  it.each([
    ['client_rebook', 'agent:rebook_quiet_clients', facts({ agents: { rebook_quiet_clients: 30 } })],
    ['client_win_back', 'agent:win_back_quiet_clients', facts({ agents: { win_back_quiet_clients: 30 } })],
    ['abandoned_checkout', 'chaser:abandoned_recovery', facts({ on: ['abandoned_recovery'] })],
  ] as const)('%s: the advisor nudge is refused owned_by the job\'s sender', async (jobId, owner, f) => {
    const nudge = await send(jobId, contact(`c-${jobId}`), 'advisor:send_followup_nudge', f);
    expect(nudge).toMatchObject({ verdict: 'refuse', reasons: [`owned_by:${owner}`] });
    expect((await send(jobId, contact(`c-${jobId}`), owner, f)).verdict).toBe('pass');
  });

  it('abandoned: the sweep and the agent never both write inside the week', async () => {
    const f = facts({ on: ['abandoned_recovery'], agents: { recover_abandoned_checkouts: 30 } });
    expect((await send('abandoned_checkout', contact('email:x@example.com'), 'chaser:abandoned_recovery', f)).verdict).toBe('pass');
    const agent = await send('abandoned_checkout', contact('email:x@example.com'), 'agent:recover_abandoned_checkouts', f);
    expect(agent.reasons).toEqual(['duplicate_within:abandoned_checkout']);
  });

  it('a starved agent (its chaser off) owns nothing (S2-D10)', async () => {
    const agent = await send('abandoned_checkout', contact('c-starved'), 'agent:recover_abandoned_checkouts', facts({ agents: { recover_abandoned_checkouts: 30 } }));
    expect(agent).toMatchObject({ verdict: 'refuse', reasons: ['owned_by:owner'] });
  });

  it('a user-built agent owns no job and is refused (S5a-D1)', async () => {
    const custom = await send('client_rebook', contact('c-custom'), 'agent:4f1d2b9e-0000-4000-8000-000000000000', facts({ agents: { rebook_quiet_clients: 30 } }));
    expect(custom.verdict).toBe('refuse');
  });
});

describe('booking reminder (S-19, S-20, S-21)', () => {
  const standing = facts({ on: ['remind_about_meeting'] });

  it('the advisor reminder is refused for a booking the standing reminder covers', async () => {
    const advisor = await send('booking_reminder', booking('b-1'), 'advisor:send_reminder_sequence', standing);
    expect(advisor).toMatchObject({ verdict: 'refuse', reasons: ['owned_by:chaser:remind_about_meeting'] });
  });

  it('SA CR5b-1: a resent confirmation (owner or agent) is its own job and never stops the meeting reminder', async () => {
    const owner = await send('booking_confirmation', booking('b-2'), 'owner', standing);
    expect(owner.verdict).toBe('owner');
    const agent = await send('booking_confirmation', booking('b-2'), 'agent:4f1d2b9e-0000-4000-8000-000000000001', standing);
    expect(agent.verdict).toBe('pass');
    expect(mockStore.rows.filter(r => r.jobId === 'booking_confirmation').map(r => r.decision)).toEqual(['owner', 'pass']);

    const chaser = await send('booking_reminder', booking('b-2'), 'chaser:remind_about_meeting', standing);
    expect(chaser.verdict).toBe('pass');
  });

  it('once per booking among the reminder\'s own senders: the standing reminder after the advisor\'s is refused', async () => {
    expect((await send('booking_reminder', booking('b-4'), 'advisor:send_reminder_sequence', facts())).verdict).toBe('pass');
    const chaser = await send('booking_reminder', booking('b-4'), 'chaser:remind_about_meeting', standing);
    expect(chaser.reasons).toEqual(['duplicate_within:booking_reminder']);
  });

  it('with the standing reminder off, the advisor stands in for the owner, once', async () => {
    expect((await send('booking_reminder', booking('b-3'), 'advisor:send_reminder_sequence', facts())).verdict).toBe('pass');
    expect((await send('booking_reminder', booking('b-3'), 'advisor:send_reminder_sequence', facts())).verdict).toBe('refuse');
  });
});

describe('intake (S-22, S-23, S-24, F-5): two chasers, one job', () => {
  const bothOn = facts({ on: ['chase_intake', 'intake_reminder'] });

  it('each chaser is its own claimant: the day-before reminder is not refused owned_by the chase', async () => {
    expect((await send('intake_chase', booking('b-10'), 'chaser:intake_reminder', bothOn)).verdict).toBe('pass');
  });

  it('and the two never both send inside a day', async () => {
    expect((await send('intake_chase', booking('b-11'), 'chaser:chase_intake', bothOn)).verdict).toBe('pass');
    const reminder = await send('intake_chase', booking('b-11'), 'chaser:intake_reminder', bothOn);
    expect(reminder.reasons).toEqual(['duplicate_within:intake_chase']);
  });

  it('F-5: two overlapping reminder runs on one booking give one pass and one refusal', async () => {
    const [a, b] = await Promise.all([
      send('intake_chase', booking('b-12'), 'chaser:intake_reminder', bothOn),
      send('intake_chase', booking('b-12'), 'chaser:intake_reminder', bothOn),
    ]);
    expect([a.verdict, b.verdict].sort()).toEqual(['pass', 'refuse']);
  });

  it('a switched-off chaser is refused for the one that is on', async () => {
    const off = await send('intake_chase', booking('b-13'), 'chaser:intake_reminder', facts({ on: ['chase_intake'] }));
    expect(off).toMatchObject({ verdict: 'refuse', reasons: ['owned_by:chaser:chase_intake'] });
  });

  it('SA CR5b-2: an owner booking made for tomorrow still gets its day-before reminder', async () => {
    /* The booking's FIRST request (no intake_sent_at): recorded as its own job. */
    expect((await send('intake_first_request', booking('b-15'), 'owner', bothOn)).verdict).toBe('owner');
    /* The same for an agent creating it, and for the first request of a chat booking. */
    expect((await send('intake_first_request', booking('b-15'), 'agent:anything', bothOn)).verdict).toBe('pass');
    /* The day-before reminder that night, as today. */
    expect((await send('intake_chase', booking('b-15'), 'chaser:intake_reminder', bothOn)).verdict).toBe('pass');
  });

  it('J-R8: the owner\'s press is recorded and stops the chase inside the day', async () => {
    expect((await send('intake_chase', booking('b-14'), 'owner', bothOn)).verdict).toBe('owner');
    expect((await send('intake_chase', booking('b-14'), 'chaser:chase_intake', bothOn)).reasons).toEqual(['duplicate_within:intake_chase']);
  });
});

describe('owner_only jobs of 5b are recorded and never refused (S5a-D2)', () => {
  it.each(['client_message', 'booking_cancel', 'refund'] as const)('%s', async jobId => {
    for (const sender of ['owner', 'agent:anything', 'system:account_closure'] as const) {
      const decision = await preSendGate({ userId: USER, jobId, entity: { type: 'contact', id: `e-${jobId}` }, contactId: null, sender, origin: {} });
      expect(['owner', 'pass']).toContain(decision.verdict);
    }
  });
});

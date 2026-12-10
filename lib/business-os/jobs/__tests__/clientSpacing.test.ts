/**
 * No two emails about invoices to the same client within 3 days, whichever sender (owner decision 2026-12-09).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Held once, at the one pre-send gate, for the `invoice_chase` job: the
 * milestone chaser, the collection agent and the owner's chase button all pass
 * it, and each leaves a `pass` or `owner` row the gate can read.
 *
 *   - an automatic send inside the window is refused `client_spacing` with
 *     `defer` and `notBefore` (08:00 on the first allowed business day): it
 *     waits, it is never dropped, and no claim is written;
 *   - the chaser's day-7 note puts the agent's first statement on day 10;
 *   - three calendar days apart passes, so the chaser's own -3, 0, 3 steps
 *     are never pushed by the hour their send window drifted;
 *   - the owner's own press is never blocked (and is counted afterwards);
 *   - a history that cannot be read defers rather than sends.
 *
 * The clock is pinned (only `Date` is faked). The business is in Jerusalem.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createDecisionStoreFake } from '../testing/decisionStoreFake';
import type { HandlerFacts } from '../whoHandles';
import type { GapId } from '@/lib/business-os/gaps/types';

const mockStore = createDecisionStoreFake();
const mockLastSend = jest.fn();

jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    claim: (input: never) => mockStore.claim(input),
    markSendFailed: (id: string, userId: string) => mockStore.markSendFailed(id, userId),
    supersedeLiveHolds: () => mockStore.supersedeLiveHolds(),
    lastSendToContact: (...args: unknown[]) => mockLastSend(...args),
  },
}));
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: 'Asia/Jerusalem', error: null }) },
}));
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({
  leadResponseRepository: { supersedePending: async () => ({ count: 0, error: null }) },
}));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({
  paymentReminderRepository: { supersedePending: async () => ({ count: 0, error: null }) },
}));
jest.mock('../loadHandlerFacts', () => ({ loadHandlerFacts: async () => ({}) }));
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
jest.mock('../holdChecks', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/noHoldChecks').noHoldChecksModule()
);

import { CLIENT_SPACING_REASON, mayProceed, preSendGate } from '../preSendGate';

const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';
/* 2026-12-17 07:00 UTC is 09:00 in Jerusalem. */
const NOW = new Date('2026-12-17T07:00:00.000Z');

const live: HandlerFacts = {
  readState: 'ok',
  chasersOn: ['chase_invoices'],
  overdueMilestones: null,
  liveAgents: new Map([['chase_overdue_invoices', 60]]),
  coverageByGap: new Map() as Map<GapId, number>,
  claims: [],
};

const invoice = (id: string, ageDays: number) => ({ type: 'invoice' as const, id, ageDays });

beforeEach(() => {
  mockStore.rows.length = 0;
  mockLastSend.mockReset();
  jest.useFakeTimers({
    now: NOW,
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
      'setInterval', 'clearInterval', 'queueMicrotask', 'performance'],
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('the client spacing at the gate', () => {
  it("the agent's first statement waits three days after the chaser's day-7 note", async () => {
    /* The chaser wrote yesterday morning (day 7 of invoice A); the agent now
       reaches invoice B, eight days late, for the same client. */
    mockLastSend.mockResolvedValue({ data: '2026-12-16T07:30:00.000Z', error: null });

    const agent = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-b', 8), contactId: CONTACT,
      sender: 'agent:chase_overdue_invoices', origin: {}, facts: live,
    });

    expect(mayProceed(agent)).toBe(false);
    expect(agent.reasons).toEqual([CLIENT_SPACING_REASON]);
    expect(agent.defer).toBe(true);
    /* Last email on the 16th (Jerusalem): the 19th at 08:00 Jerusalem, 06:00 UTC. */
    expect(agent.notBefore).toBe('2026-12-19T06:00:00.000Z');
    /* Deferred, not decided: no claim row was written. */
    expect(mockStore.rows).toHaveLength(0);
  });

  it('the chaser is held to it too: a pre-due note two days after another invoice email waits', async () => {
    mockLastSend.mockResolvedValue({ data: '2026-12-15T08:00:00.000Z', error: null });

    const chaser = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-c', -3), contactId: CONTACT,
      sender: 'chaser:chase_invoices', origin: {}, facts: live,
    });

    expect(chaser.reasons).toEqual([CLIENT_SPACING_REASON]);
    expect(chaser.notBefore).toBe('2026-12-18T06:00:00.000Z');
  });

  it('three calendar days apart passes, whatever the hour drifted', async () => {
    /* Sent at 10:40 Jerusalem on the 14th; now 09:00 on the 17th is under 72 hours, and allowed. */
    mockLastSend.mockResolvedValue({ data: '2026-12-14T08:40:00.000Z', error: null });

    const chaser = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-d', 3), contactId: CONTACT,
      sender: 'chaser:chase_invoices', origin: {}, facts: live,
    });

    expect(chaser.verdict).toBe('pass');
  });

  it('nothing sent recently: passes', async () => {
    mockLastSend.mockResolvedValue({ data: null, error: null });
    const chaser = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-e', 3), contactId: CONTACT,
      sender: 'chaser:chase_invoices', origin: {}, facts: live,
    });
    expect(chaser.verdict).toBe('pass');
  });

  it("the owner's own press is never blocked, and is not even asked", async () => {
    mockLastSend.mockResolvedValue({ data: '2026-12-17T06:00:00.000Z', error: null });
    const owner = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-f', 5), contactId: CONTACT,
      sender: 'owner', origin: {}, facts: live,
    });
    expect(owner.verdict).toBe('owner');
    expect(mockLastSend).not.toHaveBeenCalled();
  });

  it('a history that cannot be read defers the automatic send, it does not send', async () => {
    mockLastSend.mockResolvedValue({ data: null, error: new Error('read failed') });
    const chaser = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-g', 3), contactId: CONTACT,
      sender: 'chaser:chase_invoices', origin: {}, facts: live,
    });
    expect(chaser.verdict).toBe('refuse');
    expect(chaser.defer).toBe(true);
    expect(chaser.reasons).toEqual(['client_spacing_unreadable']);
  });

  it('a read that THROWS defers too: the spacing fails closed (SA R1)', async () => {
    mockLastSend.mockRejectedValue(new Error('wiring fault'));
    const agent = await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-t', 8), contactId: CONTACT,
      sender: 'agent:chase_overdue_invoices', origin: {}, facts: live,
    });
    expect(mayProceed(agent)).toBe(false);
    expect(agent.defer).toBe(true);
    expect(agent.reasons).toEqual(['client_spacing_unreadable']);
    expect(mockStore.rows).toHaveLength(0);
  });

  it('only the invoice job is spaced', async () => {
    mockLastSend.mockResolvedValue({ data: '2026-12-17T06:00:00.000Z', error: null });
    await preSendGate({
      userId: USER, jobId: 'quote_follow_up', entity: { type: 'proposal', id: 'q-1' }, contactId: CONTACT,
      sender: 'chaser:chase_quotes', origin: {}, facts: { ...live, chasersOn: ['chase_quotes'] },
    });
    expect(mockLastSend).not.toHaveBeenCalled();
  });

  it('it reads the invoice job for this client, sends that did not definitely fail', async () => {
    mockLastSend.mockResolvedValue({ data: null, error: null });
    await preSendGate({
      userId: USER, jobId: 'invoice_chase', entity: invoice('inv-h', 3), contactId: CONTACT,
      sender: 'chaser:chase_invoices', origin: {}, facts: live,
    });
    expect(mockLastSend).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER, jobId: 'invoice_chase', contactId: CONTACT })
    );
  });
});

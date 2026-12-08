/**
 * One "who handles this" answer per job and phase (J-R4, J-R5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * What every surface depends on:
 *
 *   · unknown facts → the owner, for every job (display fails open)
 *   · a chaser handles only when it is switched on
 *   · an agent handles only when it can act: live, not gated by its chaser's
 *     switch (S2-D9), not starved of the chaser's stamp (S2-D10), and inside
 *     the owner's stop rule
 *   · the invoice job follows the derived timeline across the owner's
 *     milestones and stop rule
 *   · a gap's own per-entity claim decides WHICH sender; the resolver decides
 *     whether that sender can act
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  agentHandlingGap,
  jobHandlers,
  senderLabelKey,
  unknownHandlerFacts,
  whoHandles,
  type HandlerFacts,
} from '../whoHandles';
import { JOB_IDS } from '../jobs';
import type { OperationalAutomationId } from '@/lib/business-os/gaps/automations';
import type { GapId } from '@/lib/business-os/gaps/types';

function facts(over: {
  on?: OperationalAutomationId[];
  agents?: Record<string, number>;
  milestones?: number[] | null;
  byGap?: Record<string, number>;
} = {}): HandlerFacts {
  return {
    readState: 'ok',
    chasersOn: over.on ?? [],
    overdueMilestones: over.milestones ?? null,
    liveAgents: new Map(Object.entries(over.agents ?? {})),
    coverageByGap: new Map(Object.entries(over.byGap ?? {})) as Map<GapId, number>,
    claims: [],
  };
}

describe('unknown facts', () => {
  it('make every job the owner, with nothing claimed as automatic', () => {
    for (const jobId of JOB_IDS) {
      expect(whoHandles(jobId, {}, unknownHandlerFacts())).toEqual({
        jobId,
        handler: 'owner',
        readState: 'unknown',
        automatic: {},
      });
    }
  });

  it('even when the caller passes a claim the gap made', () => {
    expect(whoHandles('invoice_chase', { claim: 'chaser' }, unknownHandlerFacts()).handler).toBe('owner');
  });
});

describe('invoice_chase', () => {
  it('chaser on: the chaser', () => {
    const who = whoHandles('invoice_chase', {}, facts({ on: ['chase_invoices'] }));
    expect(who.handler).toBe('chaser');
    expect(who.sender).toBe('chaser:chase_invoices');
  });

  it('agent installed while the chaser is off: the owner, because sendInvoiceChase refuses (S2-D9)', () => {
    const who = whoHandles('invoice_chase', {}, facts({ agents: { chase_overdue_invoices: 60 } }));
    expect(who.handler).toBe('owner');
    expect(who.automatic).toEqual({ chaser: undefined, agent: undefined });
  });

  it('follows the timeline across milestones and the stop rule', () => {
    const f = facts({ on: ['chase_invoices'], agents: { chase_overdue_invoices: 60 }, milestones: [3, 7, 14] });
    const at = (ageDays: number) => whoHandles('invoice_chase', { ageDays, since: '2026-11-01T00:00:00.000Z' }, f);

    expect(at(-3).handler).toBe('chaser');
    expect(at(7).handler).toBe('chaser');
    expect(at(14).handler).toBe('chaser');
    expect(at(15).handler).toBe('agent');
    expect(at(15).until).toBe('2026-12-31T00:00:00.000Z');
    expect(at(60).handler).toBe('agent');
    expect(at(61).handler).toBe('owner');
  });

  it('reads the owner own stop rule: extending it extends the agent window', () => {
    const f = facts({ on: ['chase_invoices'], agents: { chase_overdue_invoices: 120 } });
    expect(whoHandles('invoice_chase', { ageDays: 90 }, f).handler).toBe('agent');
  });

  it('a dead-lettered or paused agent is not live, so it handles nothing', () => {
    const f = facts({ on: ['chase_invoices'] });
    expect(whoHandles('invoice_chase', { ageDays: 30 }, f).handler).toBe('owner');
  });
});

describe('a gap claim', () => {
  const on = facts({ on: ['chase_invoices'], agents: { chase_overdue_invoices: 60 } });
  const off = facts({ agents: { chase_overdue_invoices: 60 } });

  it('chaser claim with the chaser on: the chaser', () => {
    expect(whoHandles('invoice_chase', { claim: 'chaser' }, on).handler).toBe('chaser');
  });

  it('chaser claim with the chaser off: the owner (the route used to drop it inline)', () => {
    expect(whoHandles('invoice_chase', { claim: 'chaser' }, off).handler).toBe('owner');
  });

  it('agent claim with the agent able to act: the agent', () => {
    expect(whoHandles('invoice_chase', { claim: 'agent' }, on).handler).toBe('agent');
  });

  it('agent claim with the gating chaser off: the owner (S2-D9)', () => {
    expect(whoHandles('invoice_chase', { claim: 'agent' }, off).handler).toBe('owner');
  });

  it('no claim: the owner, whatever is switched on', () => {
    expect(whoHandles('invoice_chase', { claim: null }, on).handler).toBe('owner');
  });
});

describe('abandoned_checkout (S2-D10)', () => {
  it('the agent goes quiet when the recovery sweep is off, so the owner', () => {
    const who = whoHandles(
      'abandoned_checkout',
      {},
      facts({ agents: { recover_abandoned_checkouts: 21 } })
    );
    expect(who.handler).toBe('owner');
    expect(who.automatic.agent).toBeUndefined();
  });

  it('with the sweep on: the sweep first, the agent able to act behind it', () => {
    const who = whoHandles(
      'abandoned_checkout',
      {},
      facts({ on: ['abandoned_recovery'], agents: { recover_abandoned_checkouts: 21 } })
    );
    expect(who.handler).toBe('chaser');
    expect(who.automatic).toEqual({ chaser: 'abandoned_recovery', agent: 'recover_abandoned_checkouts' });
  });
});

describe('agent-only jobs', () => {
  it('client_rebook: the live rebook agent', () => {
    const who = whoHandles('client_rebook', {}, facts({ agents: { rebook_quiet_clients: 180 } }));
    expect(who.handler).toBe('agent');
    expect(who.sender).toBe('agent:rebook_quiet_clients');
  });

  it('quote_follow_up with the chaser off: the agent, until past its stop rule', () => {
    const f = facts({ agents: { follow_up_stalled_deals: 45 } });
    expect(whoHandles('quote_follow_up', { ageDays: 30 }, f).handler).toBe('agent');
    expect(whoHandles('quote_follow_up', { ageDays: 46 }, f).handler).toBe('owner');
  });

  it('client_reply: either receptionist variant', () => {
    expect(whoHandles('client_reply', {}, facts({ agents: { draft_client_replies_outlook: 14 } })).sender).toBe(
      'agent:draft_client_replies_outlook'
    );
  });
});

describe('owner-only jobs', () => {
  it.each(['invoice_delivery', 'quote_first_send', 'client_message', 'booking_cancel', 'refund'] as const)(
    '%s is the owner even with everything on',
    jobId => {
      const everything = facts({
        on: ['reply_to_enquiries', 'chase_invoices', 'chase_quotes', 'remind_about_meeting'],
        agents: { chase_overdue_invoices: 60, follow_up_new_enquiries: 45 },
      });
      expect(whoHandles(jobId, {}, everything).handler).toBe('owner');
    }
  );
});

describe('jobHandlers', () => {
  it('answers every job, as plain JSON the browser can hold', () => {
    const answers = jobHandlers(facts({ on: ['remind_about_meeting'] }));
    expect(Object.keys(answers).sort()).toEqual([...JOB_IDS].sort());
    /* A round trip through JSON loses nothing (no Map, no Date). */
    expect(JSON.parse(JSON.stringify(answers))).toEqual(answers);
    expect(answers.booking_reminder?.handler).toBe('chaser');
  });
});

describe('agentHandlingGap (what findGaps withholds by)', () => {
  it('names the live agent that declares the gap', () => {
    expect(agentHandlingGap('quote_awaiting_client', facts({ agents: { follow_up_stalled_deals: 45 } }))).toBe(
      'follow_up_stalled_deals'
    );
  });

  it('withholds nothing for a gap in the same job that no agent declares', () => {
    expect(agentHandlingGap('quote_deadline_unanswered', facts({ agents: { follow_up_stalled_deals: 45 } }))).toBeNull();
  });

  it('keeps a non-sending agent: the refund assessor still takes its gap', () => {
    expect(agentHandlingGap('refund_requested', facts({ agents: { assess_refund_requests: 14 } }))).toBe(
      'assess_refund_requests'
    );
  });

  it('withholds nothing on unknown facts', () => {
    expect(agentHandlingGap('quote_awaiting_client', unknownHandlerFacts())).toBeNull();
  });
});

describe('senderLabelKey', () => {
  it('names a chaser by its card label and an agent by its name', () => {
    expect(senderLabelKey('chaser:remind_about_meeting')).toBe('automation.remind_about_meeting');
    expect(senderLabelKey('agent:rebook_quiet_clients')).toBe('automation.rebook_quiet_clients.name');
  });

  it('names nobody for the owner or an unknown id', () => {
    expect(senderLabelKey('owner')).toBeNull();
    expect(senderLabelKey(undefined)).toBeNull();
    expect(senderLabelKey('agent:not_a_real_agent')).toBeNull();
  });
});

/**
 * Senders and windows are DERIVED, never listed (J-R1, SA rulings R-2, W-Q8).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *   · each job's senders are the registry entries carrying its `jobId`
 *   · the invoice timeline comes from the owner's milestones and the agent's
 *     stop rule: chaser, then agent after max(last milestone, day 7) up to the
 *     stop rule, then the owner
 *   · an agent gated by the chaser's switch has no window (S2-D9)
 *   · the day-7 line is the one already in the agent's plan, read here so the
 *     two cannot drift
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  AGENT_TAIL_STARTS_AFTER_DAYS,
  gatingChaserOff,
  invoiceChaseOrder,
  sendersForJob,
  windowForDay,
} from '../senderOrder';
import { JOB_IDS } from '../jobs';
import chaseOverdueInvoicesSteps from '@/lib/business-os/automations/agents/chaseOverdueInvoices.steps.json';

describe('sendersForJob', () => {
  it('finds the invoice job across all three registries by jobId', () => {
    const senders = sendersForJob('invoice_chase');
    expect(senders.chasers.map(c => c.id)).toEqual(['chase_invoices']);
    expect(senders.agents.map(a => a.id)).toEqual(['chase_overdue_invoices']);
    expect(senders.processes.map(p => p.processId)).toEqual(['chase_overdue_invoices']);
  });

  it('finds the nudge under each job it serves per detector, and only those', () => {
    for (const jobId of ['lead_enquiry', 'client_rebook', 'client_win_back', 'abandoned_checkout'] as const) {
      expect(sendersForJob(jobId).processes.map(p => p.processId)).toContain('send_followup_nudge');
    }
    expect(sendersForJob('quote_follow_up').processes).toEqual([]);
  });

  it('finds both intake chasers, because they are one job at two moments', () => {
    expect(sendersForJob('intake_chase').chasers.map(c => c.id).sort()).toEqual([
      'chase_intake',
      'intake_reminder',
    ]);
  });

  it('answers for every job without throwing', () => {
    for (const jobId of JOB_IDS) expect(() => sendersForJob(jobId)).not.toThrow();
  });
});

describe('invoiceChaseOrder (W-Q8)', () => {
  /* Owner decision 2026-12-09: the chaser writes on days 3 and 7 and stops; the
     agent takes over from day 8. With [3, 7, 14] the agent was pushed to day 15
     while its plan still selected invoices from day 8. */
  it('default milestones [3, 7]: chaser through 7, agent from 8 to the stop rule', () => {
    const windows = invoiceChaseOrder({ milestones: null, chaserOn: true, agentThroughDay: 60 });

    expect(windows).toEqual([
      { sender: 'chaser:chase_invoices', afterDay: null, throughDay: 7 },
      { sender: 'agent:chase_overdue_invoices', afterDay: 7, throughDay: 60 },
    ]);
    expect(windowForDay(windows, -2)?.sender).toBe('chaser:chase_invoices');
    expect(windowForDay(windows, 7)?.sender).toBe('chaser:chase_invoices');
    expect(windowForDay(windows, 8)?.sender).toBe('agent:chase_overdue_invoices');
    expect(windowForDay(windows, 60)?.sender).toBe('agent:chase_overdue_invoices');
    /* Past the owner's stop rule nobody automatic reaches it: the owner. */
    expect(windowForDay(windows, 61)).toBeNull();
  });

  it('one early milestone never starts the agent before day 7', () => {
    const windows = invoiceChaseOrder({ milestones: [3], chaserOn: true, agentThroughDay: 60 });

    expect(windows[1]).toEqual({
      sender: 'agent:chase_overdue_invoices',
      afterDay: AGENT_TAIL_STARTS_AFTER_DAYS,
      throughDay: 60,
    });
    /* Days 4 to 7 sit between the two: the owner's, as the ruling says. */
    expect(windowForDay(windows, 5)).toBeNull();
  });

  it('uses the owner own milestones, unsorted as stored', () => {
    const windows = invoiceChaseOrder({ milestones: [10, 1, 5], chaserOn: true, agentThroughDay: 30 });
    expect(windows[0].throughDay).toBe(10);
    expect(windows[1].afterDay).toBe(10);
  });

  it('no agent window when the last milestone is on or after the stop rule', () => {
    const windows = invoiceChaseOrder({ milestones: [3, 30], chaserOn: true, agentThroughDay: 30 });
    expect(windows.map(w => w.sender)).toEqual(['chaser:chase_invoices']);
  });

  it('chaser off: no chaser window and no agent window, because the agent is gated (S2-D9)', () => {
    expect(invoiceChaseOrder({ milestones: null, chaserOn: false, agentThroughDay: 60 })).toEqual([]);
  });

  it('no live agent: the chaser only', () => {
    expect(
      invoiceChaseOrder({ milestones: null, chaserOn: true, agentThroughDay: null }).map(w => w.sender)
    ).toEqual(['chaser:chase_invoices']);
  });

  it('an unreadable day belongs to the owner', () => {
    const windows = invoiceChaseOrder({ milestones: null, chaserOn: true, agentThroughDay: 60 });
    expect(windowForDay(windows, Number.NaN)).toBeNull();
  });
});

describe('gatingChaserOff', () => {
  it('reads the gate from pairedAgentRelation, which only the invoice chaser carries', () => {
    expect(gatingChaserOff('invoice_chase', [])).toBe(true);
    expect(gatingChaserOff('invoice_chase', ['chase_invoices'])).toBe(false);
    /* No other job has a gating chaser, so it is never "off" there. */
    expect(gatingChaserOff('lead_enquiry', [])).toBe(false);
    expect(gatingChaserOff('abandoned_checkout', [])).toBe(false);
  });
});

describe('the day-7 line is the plan own line', () => {
  it('the collection agent find still starts after AGENT_TAIL_STARTS_AFTER_DAYS', () => {
    expect(JSON.stringify(chaseOverdueInvoicesSteps)).toContain(
      `"days":-${AGENT_TAIL_STARTS_AFTER_DAYS}`
    );
  });
});

/**
 * Which senders do a job, and in what order, DERIVED from the registries.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO SENDER IS LISTED HERE (J-R1, SA ruling R-2).
 *
 * A job's senders are whichever registry entries carry its `jobId`:
 * `OPERATIONAL_AUTOMATIONS` (chasers), `AUTOMATION_AGENTS` (agents) and
 * `TRIGGERABLE_PROCESSES` (the advisor). Their windows come from fields that
 * already exist and from the owner's own settings:
 *
 *   chaser window  the owner's late-reminder days (`overdueMilestones`)
 *   agent window   after the later of the chaser's last milestone and the
 *                  agent's day-7 line, up to the owner's stop rule
 *                  (`planInputs(...).stop_after_days`, resolved upstream by
 *                  `coverageByBoth` and handed in as a number)
 *   then           the owner
 *
 * PURE. The numbers are handed in by `loadHandlerFacts`; nothing is read here.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/senderOrder
 */

import {
  OPERATIONAL_AUTOMATIONS,
  type OperationalAutomation,
} from '@/lib/business-os/gaps/automations';
import { AUTOMATION_AGENTS } from '@/lib/business-os/automations/catalog';
import type { AutomationAgent } from '@/lib/business-os/automations/types';
import {
  TRIGGERABLE_PROCESSES,
  type TriggerableProcess,
} from '@/lib/business-os/insight/kernel/TriggerableProcesses';
import { DEFAULT_OVERDUE_DAYS, overdueMilestones } from '@/lib/payments/overdueMilestones';
import type { JobId, SenderId } from './jobs';

/** Every sender of one job, found by its `jobId` on the existing entries. */
export interface JobSenders {
  chasers: OperationalAutomation[];
  agents: AutomationAgent[];
  processes: TriggerableProcess[];
}

export function sendersForJob(jobId: JobId): JobSenders {
  return {
    chasers: OPERATIONAL_AUTOMATIONS.filter(automation => automation.jobId === jobId),
    agents: AUTOMATION_AGENTS.filter(agent => agent.jobId === jobId),
    processes: Object.values(TRIGGERABLE_PROCESSES).filter(
      process =>
        process.jobId === jobId ||
        (process.jobId === 'by_detector' &&
          Object.values(process.jobByDetector ?? {}).includes(jobId))
    ),
  };
}

/**
 * The day the collection agent's find starts, counted in days past due.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT A NEW NUMBER: THE ONE ALREADY IN TWO PLACES, NAMED.
 *
 * The `chase_overdue_invoices` plan finds invoices whose due date is more than
 * seven days gone (`agents/chaseOverdueInvoices.steps.json`, `"days": -7`), and
 * `sendInvoiceChase` draws the same line (`tailBoundary`). SA ruling W-Q8: the
 * agent window starts after the LATER of the chaser's last milestone and this
 * line, so an owner with one early milestone never gets the agent earlier than
 * today. `senderOrder.test.ts` reads the plan and fails if the find moves, so
 * this name and the plan cannot drift. Slice 5 moves `tailBoundary` onto it.
 *
 * THE CHASER'S LAST OVERDUE DAY, BY CONSTRUCTION (owner decision 2026-12-09:
 * the chaser writes on days 3 and 7 and stops; the agent takes over from day
 * 8). With a `[3,7,14]` default the agent's window was silently pushed to day
 * 15 by `max(lastMilestone, 7)` while its plan still selected from day 8.
 * Deriving it from `DEFAULT_OVERDUE_DAYS` makes that mismatch impossible in
 * code, and `reminderScheduleIsOneSchedule.guard.test.ts` pins the plan's
 * literal `"days": -7` and `tailBoundary` to the same number.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const AGENT_TAIL_STARTS_AFTER_DAYS = Math.max(...DEFAULT_OVERDUE_DAYS);

/** One sender's stretch of an invoice's life, in days past due. */
export interface SenderWindow {
  sender: SenderId;
  /** Exclusive lower bound; `null` means from before the due date. */
  afterDay: number | null;
  /** Inclusive upper bound; `null` means no end. */
  throughDay: number | null;
}

export interface InvoiceOrderFacts {
  /** The owner's `payment_overdue_reminder_days`, raw; null means default. */
  milestones: number[] | null;
  /** `chase_invoices_enabled`. */
  chaserOn: boolean;
  /** The live collection agent's stop rule in days, or null when none is live. */
  agentThroughDay: number | null;
}

/**
 * The invoice job's timeline: chaser, then agent, then the owner.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *   chaser  before the due date through the owner's last milestone, when
 *           `chase_invoices` is on (the switch gates every reminder type).
 *   agent   after max(last milestone, day 7) through the owner's stop rule,
 *           when the agent is live AND the chaser is on. The chaser's entry is
 *           the one `pairedAgentRelation: 'gates'` entry: `sendInvoiceChase`
 *           reads `chase_invoices_enabled` and refuses, so an agent installed
 *           with the switch off sends nothing (SA carry S2-D9). No window when
 *           the start is on or after the stop day (W-Q8).
 *   owner   everything after the last automatic window, and every day no
 *           window covers.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function invoiceChaseOrder(facts: InvoiceOrderFacts): SenderWindow[] {
  const days = overdueMilestones(facts.milestones);
  const lastMilestone = days[days.length - 1];
  const windows: SenderWindow[] = [];

  if (facts.chaserOn) {
    windows.push({ sender: 'chaser:chase_invoices', afterDay: null, throughDay: lastMilestone });
  }

  const gated = gatingChaserOff('invoice_chase', facts.chaserOn ? ['chase_invoices'] : []);
  if (facts.agentThroughDay !== null && !gated) {
    const start = Math.max(lastMilestone, AGENT_TAIL_STARTS_AFTER_DAYS);
    if (start < facts.agentThroughDay) {
      windows.push({
        sender: 'agent:chase_overdue_invoices',
        afterDay: start,
        throughDay: facts.agentThroughDay,
      });
    }
  }

  return windows;
}

/**
 * The window holding this day, or null when no automatic sender reaches it
 * (the owner's). A day we cannot read is the owner's: an item we cannot place
 * in time is one we must not hide.
 */
export function windowForDay(windows: readonly SenderWindow[], ageDays: number): SenderWindow | null {
  if (!Number.isFinite(ageDays)) return null;
  for (const window of windows) {
    const afterStart = window.afterDay === null || ageDays > window.afterDay;
    const beforeEnd = window.throughDay === null || ageDays <= window.throughDay;
    if (afterStart && beforeEnd) return window;
  }
  return null;
}

/**
 * Is the job's gating chaser switched off?
 *
 * Read from `pairedAgentRelation: 'gates'` on the job's chaser, never from a
 * job id written here: only the chaser whose column a sender reads may stop
 * the agent beside it.
 */
export function gatingChaserOff(jobId: JobId, chasersOn: readonly string[]): boolean {
  return OPERATIONAL_AUTOMATIONS.some(
    automation =>
      automation.jobId === jobId &&
      automation.pairedAgentRelation === 'gates' &&
      !chasersOn.includes(automation.id)
  );
}

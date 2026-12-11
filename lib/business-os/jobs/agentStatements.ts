/**
 * The collection agent's two invoice rules, in one pure place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Owner decision 2026-12-09: the chaser writes 3 days before, on the due day,
 * then 3 and 7 days overdue; the collection agent takes over AFTER the
 * chaser's last overdue milestone (day 8 on the default schedule) and sends
 * one statement per client a week; and no two invoice emails reach one client
 * within 3 days (the pre-send gate's spacing).
 *
 * Two readers need the same answers and must not drift: the agent's send
 * (`InsightActionDispatchService.sendInvoiceChase`) and the Needs-you card
 * (`invoice_unpaid` in `gaps/definitions.ts`), which says who is chasing an
 * invoice and when the next reminder goes. The card wrongly said "your agent is
 * chasing this" on days 3 and 5, and dated every invoice from the owner's own
 * press plus seven days, because it had its own copies of both rules.
 *
 * Pure, so the gaps layer can import it without the email stack.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/agentStatements
 */

import { AGENT_TAIL_STARTS_AFTER_DAYS } from '@/lib/business-os/jobs/senderOrder';
import { overdueMilestones } from '@/lib/payments/overdueMilestones';

/**
 * After how many days past due the agent may act on an invoice.
 *
 * `max(last overdue milestone of this business, AGENT_TAIL_STARTS_AFTER_DAYS)`:
 * the same start `invoiceChaseOrder` gives the agent's window, read from the
 * business's own chase days. With the default (3 and 7) that is 7, so the
 * agent works day 8 onward.
 */
export function agentStatementStartsAfter(milestones: number[] | null | undefined): number {
  const days = overdueMilestones(milestones);
  return Math.max(days[days.length - 1] ?? 0, AGENT_TAIL_STARTS_AFTER_DAYS);
}

/**
 * Is this `payment_reminders` row one of the agent's OWN statements?
 *
 * A row `sendInvoiceChase` wrote carries `metadata.via: 'invoice_chase'`; the
 * milestone chaser's rows do not. A person's press (`askedByAPerson`, or
 * `sender: 'owner'`) goes through the same function and is not the agent's
 * cadence. Only these hold the agent's weekly window.
 */
export function isAgentStatement(metadata: Record<string, unknown> | null | undefined): boolean {
  const meta = metadata ?? {};
  return meta.via === 'invoice_chase' && meta.askedByAPerson !== true && meta.sender !== 'owner';
}

/** How often the agent sends one statement to one client. */
export const AGENT_STATEMENT_CADENCE_DAYS = 7;

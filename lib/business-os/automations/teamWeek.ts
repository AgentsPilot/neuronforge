/**
 * How many things the owner's team (chasers and agents) did for them in the
 * last seven days. The figure behind "N tasks done for you this week" on
 * YourStaffCard.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EACH TASK COUNTED ONCE, FROM WHERE IT IS RECORDED
 *
 * The same act is often written in two places, so each source is chosen to
 * own one kind of work and the others are left out on purpose:
 *
 * | Work                                         | Counted from                          |
 * |----------------------------------------------|---------------------------------------|
 * | Chaser sends: booking link and its chase,    | `lead_responses` sent                 |
 * | meeting reminder, meeting marked done, form  | (NOT the `booking_link_*` or          |
 * | and quote chases                             | `booking_auto_completed` activities   |
 * |                                              | the same sends also write)            |
 * | Invoice reminders, chaser or agent           | `payment_reminders` sent, per EMAIL,  |
 * |                                              | minus those the owner pressed for     |
 * | Reply drafts                                 | `reply_drafted` activities            |
 * | Every other agent (refunds read, leads       | `workflow_executions`, items acted on |
 * | imported, mailbox enquiries, quote nudges,   |                                       |
 * | booking recovery, invitations)               |                                       |
 *
 * `booking_link_sent` activities are NOT counted: the owner's own "send booking
 * link" button writes the same activity, and that is their work, not the team's.
 *
 * A source that fails to read counts as zero and is logged. The total is a
 * reassurance on a dashboard, never a figure anything is charged by.
 */

import { createLogger } from '@/lib/logger';
import { leadResponseRepository } from '@/lib/repositories/LeadResponseRepository';
import { paymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { actedOnSince, recentRuns, type InstalledAutomation } from './install';

const logger = createLogger({ module: 'team-week' });

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Agents whose work is already counted where it is recorded. */
const COUNTED_ELSEWHERE = new Set([
  'chase_overdue_invoices', // payment_reminders
  'draft_client_replies', // reply_drafted
  'draft_client_replies_outlook',
]);

export async function tasksDoneThisWeek(
  userId: string,
  installed: Pick<InstalledAutomation, 'agentId' | 'automationId' | 'family'>[],
  now: Date = new Date()
): Promise<number> {
  const since = new Date(now.getTime() - WEEK_MS);

  /* The owner's own hand-built agents are not the team. */
  const counted = installed.filter(a => a.family !== 'own' && !COUNTED_ELSEWHERE.has(a.automationId));
  const agentIds = counted.map(a => a.agentId);

  const [sends, reminders, drafts, agentWork, refused] = await Promise.all([
    leadResponseRepository.countSentSince(userId, since),
    paymentReminderRepository.countAutomaticEmailsSince(userId, since),
    crmActivityRepository.countByTypesSince(userId, ['reply_drafted'], since),
    actedOnSince(agentIds, userId, since),
    /*
     * SKIPPED IS NOT DONE (Learning Loop Phase A 5b, task 5.11, A2-R3). An
     * agent's round counts every item it reached, and an item the gate refused
     * (someone else handles it) is one of them. Its run still succeeds, and
     * the team card shows the skips on their own line; here they are taken
     * back out, so "done for you" counts only what was done.
     */
    clientSendDecisionRepository.countRefusedBySendersSince(
      userId,
      counted.map(a => `agent:${a.automationId}`),
      since
    ),
  ]);
  const skipped = Object.values(refused.data ?? {}).reduce((sum, n) => sum + n, 0);

  for (const [source, result] of [
    ['lead_responses', sends],
    ['payment_reminders', reminders],
    ['crm_activities', drafts],
  ] as const) {
    if (result.error) logger.warn({ err: result.error, userId, source }, 'Weekly team count read failed');
  }

  return (sends.data ?? 0) + (reminders.data ?? 0) + (drafts.data ?? 0) + Math.max(0, agentWork - skipped);
}

/**
 * One line of the team's work log. `event` names the sentence (the client
 * says it in the owner's language, first person), `source` is the chaser or
 * agent id that did it, which is what places the line under an employee.
 */
export interface TeamLogEntry {
  at: string;
  kind: 'rule' | 'ai';
  source: string;
  agentId?: string;
  event: string;
  name?: string;
  found?: number | null;
  acted?: number | null;
}

/** Which chaser sends each queued kind, and the sentence for it. */
const QUEUE_KIND: Record<string, { source: string; event: string }> = {
  invite: { source: 'reply_to_enquiries', event: 'booking_link' },
  chase: { source: 'reply_to_enquiries', event: 'booking_link_chase' },
  intake_chase: { source: 'chase_intake', event: 'form_chase' },
  meeting_reminder: { source: 'remind_about_meeting', event: 'meeting_reminder' },
  meeting_complete: { source: 'auto_complete_meetings', event: 'meeting_done' },
  quote_chase: { source: 'chase_quotes', event: 'quote_chase' },
  quote_last_call: { source: 'chase_quotes', event: 'quote_last_call' },
};

/**
 * What the team did in the last seven days, newest first, one line per act.
 *
 * Built from the same records as `tasksDoneThisWeek`, so the log and the count
 * describe the same work: the send queue, the automatic reminder emails, and
 * the agents' settled rounds. Client first names are read in one query; a
 * name that cannot be read is simply left off the line.
 */
export async function teamLog(
  userId: string,
  installed: Pick<InstalledAutomation, 'agentId' | 'automationId' | 'family'>[],
  now: Date = new Date(),
  limit = 60
): Promise<TeamLogEntry[]> {
  const since = new Date(now.getTime() - WEEK_MS);
  const team = installed.filter(a => a.family !== 'own');
  const automationOf = new Map(team.map(a => [a.agentId, a.automationId]));

  const [sends, reminders, runs] = await Promise.all([
    leadResponseRepository.listSentSince(userId, since, limit),
    paymentReminderRepository.listAutomaticEmailsSince(userId, since, limit),
    recentRuns(team.map(a => a.agentId), userId, since, limit),
  ]);

  const contactIds = [
    ...new Set([
      ...(sends.data ?? []).map(s => s.contact_id).filter((id): id is string => Boolean(id)),
      ...(reminders.data ?? []).map(r => r.contact_id).filter(Boolean),
    ]),
  ];
  const names = new Map<string, string>();
  if (contactIds.length > 0) {
    const contacts = await crmContactRepository.listBasic(userId, { ids: contactIds });
    for (const c of contacts.data ?? []) {
      if (c.first_name) names.set(c.id, c.first_name);
    }
  }

  const entries: TeamLogEntry[] = [];
  for (const s of sends.data ?? []) {
    const mapped = QUEUE_KIND[s.kind];
    if (!mapped) continue;
    entries.push({
      at: s.sent_at,
      kind: 'rule',
      source: mapped.source,
      event: mapped.event,
      name: s.contact_id ? names.get(s.contact_id) : undefined,
    });
  }
  for (const r of reminders.data ?? []) {
    entries.push({ at: r.at, kind: 'rule', source: 'chase_invoices', event: 'invoice_reminder', name: names.get(r.contact_id) });
  }
  for (const run of runs) {
    const source = automationOf.get(run.agentId);
    if (!source) continue;
    entries.push({
      at: run.at,
      kind: 'ai',
      source,
      agentId: run.agentId,
      event: run.state === 'failed' ? 'round_failed' : (run.actedOn ?? 0) > 0 ? 'round_acted' : 'round_nothing',
      found: run.found,
      acted: run.actedOn,
    });
  }

  for (const [source, result] of [
    ['lead_responses', sends],
    ['payment_reminders', reminders],
  ] as const) {
    if (result.error) logger.warn({ err: result.error, userId, source }, 'Team log read failed');
  }

  return entries.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
}

/** A reminder counts when it went out up to this long before the payment. */
const CREDIT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Money paid this week on invoices the team had reminded about.
 *
 * An invoice counts when it was paid in the last seven days AND an automatic
 * reminder for it went out in the seven days before that payment. A reminder
 * the owner sent by hand does not count: that is their work.
 *
 * ONE FIGURE PER CURRENCY, NEVER A SUM ACROSS THEM (CLAUDE.md, Currency &
 * Timezone). A business paid in shekels and dollars gets two figures. An
 * invoice with no currency is left out rather than guessed.
 *
 * "After" is not "because of": the card says "paid after a reminder", and that
 * is all this measures.
 */
export async function paidAfterReminderThisWeek(
  userId: string,
  now: Date = new Date()
): Promise<{ currency: string; amount: number; invoices: number }[]> {
  const since = new Date(now.getTime() - WEEK_MS);

  const paid = await paymentInvoiceRepository.listPaidSince(userId, since);
  if (paid.error || !paid.data?.length) {
    if (paid.error) logger.warn({ err: paid.error, userId }, 'Paid-after-reminder: invoice read failed');
    return [];
  }

  const reminders = await paymentReminderRepository.automaticSendsForInvoices(
    userId,
    paid.data.map(i => i.id),
    new Date(since.getTime() - CREDIT_WINDOW_MS)
  );
  if (reminders.error) {
    logger.warn({ err: reminders.error, userId }, 'Paid-after-reminder: reminder read failed');
    return [];
  }

  const sendsByInvoice = new Map<string, number[]>();
  for (const r of reminders.data ?? []) {
    const at = new Date(r.at).getTime();
    if (Number.isNaN(at)) continue;
    sendsByInvoice.set(r.invoice_id, [...(sendsByInvoice.get(r.invoice_id) ?? []), at]);
  }

  const byCurrency = new Map<string, { amount: number; invoices: number }>();
  for (const invoice of paid.data) {
    if (!invoice.currency) continue;
    const paidAt = new Date(invoice.paid_at).getTime();
    const credited = (sendsByInvoice.get(invoice.id) ?? []).some(
      at => at <= paidAt && paidAt - at <= CREDIT_WINDOW_MS
    );
    if (!credited) continue;
    const key = invoice.currency.toUpperCase();
    const entry = byCurrency.get(key) ?? { amount: 0, invoices: 0 };
    entry.amount += invoice.amount;
    entry.invoices += 1;
    byCurrency.set(key, entry);
  }

  return [...byCurrency.entries()]
    .map(([currency, v]) => ({ currency, amount: Math.round(v.amount * 100) / 100, invoices: v.invoices }))
    .sort((a, b) => b.amount - a.amount);
}

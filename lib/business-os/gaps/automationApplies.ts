/**
 * Could this business use this automation at all?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Separate from the registry because the registry is pure data and this asks
 * the database. Separate from the advisor route because the dispatcher has to
 * ask the same question: an owner can say yes today and unpublish their intake
 * form tomorrow, and the sweep must not go on chasing clients about a form that
 * no longer reaches them.
 *
 * WHAT THIS IS NOT
 *
 * It is not "is there anything waiting". A business with an intake form and
 * nobody currently late is still a business that should be asked — the offer is
 * about what happens from now on, and `waiting: 0` already says the queue is
 * empty. This answers the prior question: is the machinery this automation
 * drives even present.
 *
 * FAILING TOWARDS NOT ASKING
 *
 * An unreadable settings row reports false — the automation is hidden rather
 * than offered. Hiding a usable automation costs the owner a feature they can
 * still turn on from the intake screen; offering an unusable one costs their
 * trust in every other thing this card asks them.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/automationApplies
 */

import { schedulingServiceRepository } from '@/lib/repositories/SchedulingRepository';
import { intakeRepository } from '@/lib/repositories/IntakeRepository';
import { intakeFormRepository } from '@/lib/repositories/IntakeFormRepository';
import { intakeReachesClient } from '@/lib/business-os/intakeReach';
import { auditTrailRepository } from '@/lib/repositories/AuditTrailRepository';
import { marketingConsentRepository } from '@/lib/repositories/MarketingConsentRepository';
import { MARKETING_SENDING_ENABLED } from '@/lib/consent/marketingGate';
import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import type { OperationalAutomation } from './automations';

const logger = createLogger({ module: 'AutomationApplies' });

/**
 * Answer `requires` for one business.
 *
 * One read per distinct requirement, cached for the life of the call so a
 * caller looping the whole registry pays for each fact once.
 */
export async function automationApplies(
  userId: string,
  automation: OperationalAutomation,
  cache: Map<string, Promise<boolean>> = new Map()
): Promise<boolean> {
  if (!automation.requires) return true;

  const key = automation.requires;
  if (!cache.has(key)) cache.set(key, resolve(userId, key));
  return cache.get(key)!;
}

/**
 * Every automation in the registry that this business could actually use.
 *
 * The cache is what makes this one read rather than one per entry.
 */
/*
 * Generic so a caller that narrowed its list (`hasGap`) gets the same narrowed
 * type back. Every existing caller passes `OperationalAutomation[]` and is
 * unchanged.
 */
export async function applicableAutomations<T extends OperationalAutomation>(
  userId: string,
  automations: T[]
): Promise<T[]> {
  const cache = new Map<string, Promise<boolean>>();
  const verdicts = await Promise.all(
    automations.map(automation => automationApplies(userId, automation, cache))
  );
  return automations.filter((_, index) => verdicts[index]);
}

/**
 * How often this owner has lately done the work each automation would take.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The database half of `offerOnEvidence`, kept here for the same reason
 * `requires` is: the registry is pure data and must not import a repository.
 *
 * Counted once per distinct ACTION rather than once per automation, so two
 * entries earning themselves on the same owner action cost one read. Returns a
 * count for every automation, zero for the ones that declare no evidence rule
 * — `offerIsEarned` ignores the number in that case, and a map with a hole in
 * it is a worse thing for a caller to hold.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function automationEvidence(
  userId: string,
  automations: OperationalAutomation[]
): Promise<Map<string, number>> {
  const wanted = new Map<string, { action: string; windowDays: number }>();
  for (const automation of automations) {
    if (automation.offerOnEvidence) wanted.set(automation.offerOnEvidence.action, automation.offerOnEvidence);
  }

  const counts = new Map<string, number>();
  await Promise.all(
    [...wanted.values()].map(async rule => {
      const since = new Date(Date.now() - rule.windowDays * 24 * 60 * 60 * 1000).toISOString();
      counts.set(rule.action, await auditTrailRepository.countActionSince(userId, rule.action, since));
    })
  );

  return new Map(
    automations.map(automation => [
      automation.id,
      automation.offerOnEvidence ? counts.get(automation.offerOnEvidence.action) ?? 0 : 0,
    ])
  );
}

async function resolve(
  userId: string,
  requirement: NonNullable<OperationalAutomation['requires']>
): Promise<boolean> {
  switch (requirement) {
    case 'intake_reaches_client':
      return intakeReaches(userId);
    case 'takes_bookings':
      return takesBookings(userId);
    case 'sends_quotes':
      return sendsQuotes(userId);
    case 'can_send_marketing':
      return canSendMarketing(userId);
    case 'bills_for_anything':
      return billsForAnything(userId);
    case 'takes_money':
      return takesMoney(userId);
    case 'mail_reaches_owner_inbox':
      return mailReachesOwnerInbox(userId);
    default:
      return true;
  }
}

/**
 * Is there anything anyone could book?
 *
 * Asked of the services, not of the diary. A business that published a service
 * last week and has no appointments yet is exactly the one that should be
 * offered this — the question is what happens from the first booking on, and
 * gating on existing bookings would hide the automation until it was too late
 * to have helped.
 *
 * `activeOnly` carries both halves of bookable — the Power toggle and the
 * draft/published status — from `SchedulingServiceRepository.BOOKABLE`, so a
 * business whose only service is switched off reads as taking no bookings.
 */
async function takesBookings(userId: string): Promise<boolean> {
  try {
    const { data, error } = await schedulingServiceRepository.listAll(userId, true);
    if (error) throw error;

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * A SERVICE IS NOT A BOOKING UNLESS A TIME IS HELD.
     *
     * This counted active services and stopped there, so a catalogue of one
     * quoted job — no appointment, no diary entry, nothing to be early or late
     * for — answered "yes, this business takes bookings". The owner was then
     * offered "Remind everyone before a meeting", with lead times and a
     * warning about their change deadline, for meetings that cannot exist.
     *
     * `is_scheduled` is the column that decides it, and it is the same one the
     * readiness graph reads for `takesAppointments` and the publish gate reads
     * before demanding a duration. Everything else about this requirement was
     * already right; it simply never asked.
     *
     * `!== false` rather than `=== true`: rows written before the flag existed
     * carry null, and those WERE bookings. Unknown stays bookable, which is the
     * direction that cannot take a working reminder away from somebody.
     * ─────────────────────────────────────────────────────────────────────────
     */
    return (data ?? []).some(service => service.is_scheduled !== false);
  } catch (err) {
    logger.warn({ err, userId }, 'Could not resolve bookable services; not offering the meeting reminder');
    return false;
  }
}

/**
 * Can a marketing email lawfully leave on this owner's behalf?
 *
 * The same three questions `marketingGate` asks per recipient, minus the
 * per-recipient one: the platform switch, and the postal address CAN-SPAM
 * requires in every commercial message. Consent itself is per contact and
 * cannot be answered here — the find inside each plan carries that.
 *
 * Asked BEFORE an automation is offered, because the gate's refusal is silent
 * from the owner's side: they would activate a follow-up, be told it is
 * running, and watch nothing happen. `MARKETING_SENDING_ENABLED` is `false`
 * today, so this returns false for everybody — deliberately, and the day it
 * flips these automations start being offered with no further change.
 */
async function canSendMarketing(userId: string): Promise<boolean> {
  if (!MARKETING_SENDING_ENABLED) return false;

  try {
    const { data, error } = await marketingConsentRepository.settings(userId);
    if (error) throw error;
    return Boolean(data?.postal_address?.trim());
  } catch (err) {
    /* Fail closed, like the gate itself: not offering an automation is
       recoverable, offering one that silently sends nothing is not. */
    logger.warn({ err, userId }, 'Could not resolve marketing readiness; not offering the automation');
    return false;
  }
}

/**
 * Intake is on AND a form has been published.
 *
 * Both halves, from `intakeReachesClient`, which is the one place that rule is
 * written. A generated-but-unapproved form does not count: it holds questions
 * the owner has never read, and the automation exists to send reminders about a
 * form the client has actually been given.
 */
async function intakeReaches(userId: string): Promise<boolean> {
  try {
    const [settings, published] = await Promise.all([
      intakeRepository.getSettings(userId),
      intakeFormRepository.getPublished(userId),
    ]);

    return intakeReachesClient({
      is_enabled: settings.data?.is_enabled ?? false,
      hasPublishedForm: !!published.data,
    });
  } catch (err) {
    logger.warn({ err, userId }, 'Could not resolve intake reach; not offering the intake chase');
    return false;
  }
}

/**
 * Has this business ever raised a bill?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Asked of the INVOICES, not of the services, for the same reason
 * `sendsQuotes` is asked of proposals: a service with a price on it says the
 * business could bill, while an invoice that exists is the only proof it does.
 * A practice whose catalogue is a single free consultation has nothing for an
 * invoice chaser to chase, and so does a business using the platform as a
 * website and a CRM with no catalogue at all.
 *
 * Any status counts, paid included. The question is whether billing is
 * something they do, not whether anything is outstanding right now —
 * `waiting: 0` already says the queue is empty, and the offer is about what
 * happens from here.
 *
 * Unreadable counts as no, hiding the offer: the same direction every gate in
 * this file fails in.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function billsForAnything(userId: string): Promise<boolean> {
  try {
    /*
     * `payment_invoices`, which is the table. There is no `invoices` table —
     * naming one returns an error rather than an empty count, and because this
     * fails closed that would have hidden the automation from every business
     * on the platform instead of from the ones with nothing to chase.
     * `invoice_unpaid` in `./definitions` reads the same table.
     */
    const { count, error } = await supabaseServer
      .from('payment_invoices')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);

    if (error) throw error;
    return (count ?? 0) > 0;
  } catch (err) {
    logger.warn({ err, userId }, 'Could not resolve whether this business bills; not offering the invoice chase');
    return false;
  }
}

/**
 * Has money ever actually reached this business?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AN INVOICE IS NOT THE ONLY WAY TO BE PAID, which is the whole reason this
 * exists beside `billsForAnything`.
 *
 * A service set to collect ONLINE charges the client's card and writes a
 * `payment_transactions` row. No invoice is raised, so a business running
 * entirely that way has zero rows in `payment_invoices` while taking money
 * every day. Gating a REFUND agent on invoices therefore refused it to exactly
 * the businesses most able to refund: the ones holding card payments.
 *
 * Measured on eomer3@gmail.com — one succeeded $50 card payment, zero
 * invoices, and a client's refund request for that payment sitting unassessed
 * because the agent read as "cannot run".
 *
 * Either proof counts, and an invoice of any status still counts: the question
 * is whether money has ever moved, not whether anything is outstanding now.
 *
 * Unreadable counts as no, hiding the offer: the same direction every gate in
 * this file fails in.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function takesMoney(userId: string): Promise<boolean> {
  try {
    if (await billsForAnything(userId)) return true;

    /*
     * `succeeded` only. A failed or pending attempt is not money that arrived,
     * and a business whose single card attempt was declined has nothing to
     * refund.
     */
    const { count, error } = await supabaseServer
      .from('payment_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'succeeded');

    if (error) throw error;
    return (count ?? 0) > 0;
  } catch (err) {
    logger.warn({ err, userId }, 'Could not resolve whether this business takes money; not offering the agent');
    return false;
  }
}

/**
 * Has this business ever put a price in front of anybody?
 *
 * Asked of the proposals themselves rather than of the services, and the
 * difference matters: `sale_mode: 'proposal'` says a service COULD be quoted,
 * while a quote that was actually sent is the only proof the business works
 * that way. A practice that priced one service as "on request" two years ago
 * and has never sent a quote has nothing for this automation to follow up.
 *
 * Any status counts, including declined and expired. The question is whether
 * quoting is something they do, not whether the last one went well.
 *
 * Unreadable counts as no, which hides the offer — the same direction the two
 * gates above fail in, and for the same reason.
 */
async function sendsQuotes(userId: string): Promise<boolean> {
  try {
    const { count, error } = await supabaseServer
      .from('proposals')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .not('sent_at', 'is', null);

    if (error) throw error;
    return (count ?? 0) > 0;
  } catch (err) {
    logger.warn({ err, userId }, 'Could not resolve whether this business sends quotes; not offering the quote chase');
    return false;
  }
}

/**
 * Would the mailbox we read be the one this owner's clients write to?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Compares two addresses the product already holds:
 *
 *   business_profiles.email        where this business receives its mail
 *   plugin_connections.email       the Google or Microsoft account the owner
 *                                  authorised, as the provider reported it
 *
 * Equal, and the agent reads the right inbox. Different, and it reads a mailbox
 * no client has written to, which is the state this exists to refuse. Found
 * live: an owner on `@walla.co.il` whose google-mail connection was
 * `@gmail.com`, with an agent running every five minutes against the wrong
 * inbox and completing without error every time.
 *
 * WHY NOT A LIST OF SUPPORTED DOMAINS. A business on Google Workspace has a
 * custom domain, is fully supported, and its connected mailbox is
 * `owner@theirfirm.com` — a domain check would block it. Comparing the two
 * addresses handles Workspace and walla.co.il with one rule.
 *
 * UNKNOWN MEANS YES, which is the direction every gate in this file takes. An
 * owner who has not filled in their business email, or a read that failed, must
 * not be locked out of an automation on a fact we could not establish.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function mailReachesOwnerInbox(userId: string): Promise<boolean> {
  try {
    const { supabaseServer } = await import('@/lib/supabaseServer');

    const { data: profile, error: profileError } = await supabaseServer
      .from('business_profiles')
      .select('email')
      .eq('user_id', userId)
      .maybeSingle();

    if (profileError) {
      logger.warn({ err: profileError, userId }, 'Could not read the business email; not blocking the mail automation');
      return true;
    }

    const ownerEmail = normaliseEmail((profile as { email?: string | null } | null)?.email);
    /* Nothing to compare against. See UNKNOWN MEANS YES above. */
    if (!ownerEmail) return true;

    const { pluginConnectionRepository } = await import('@/lib/repositories/PluginConnectionRepository');
    const { data: connections, error: connectionsError } = await pluginConnectionRepository.findActiveByUser(userId);

    if (connectionsError) {
      logger.warn({ err: connectionsError, userId }, 'Could not read the mail connections; not blocking the mail automation');
      return true;
    }

    const mailboxes = (connections || [])
      .filter(connection => MAIL_PLUGINS.has(String(connection.plugin_key ?? connection.plugin_name ?? '')))
      .map(connection => normaliseEmail((connection as { email?: string | null }).email))
      .filter((email): email is string => Boolean(email));

    /* No mailbox connected at all is `missingPluginConnections`' question, not
       this one, and answering it here would say the wrong thing. */
    if (mailboxes.length === 0) return true;

    return mailboxes.includes(ownerEmail);
  } catch (error) {
    logger.warn({ err: error, userId }, 'Could not compare the mailbox with the business email; not blocking');
    return true;
  }
}

/** The mail plugins the receptionist can actually read. */
const MAIL_PLUGINS = new Set(['google-mail', 'outlook']);

/** Case and surrounding space are not identity; everything else is. */
function normaliseEmail(value: unknown): string | null {
  const email = String(value ?? '').trim().toLowerCase();
  return email.includes('@') ? email : null;
}

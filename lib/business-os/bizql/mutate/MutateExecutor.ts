/**
 * Write execution for BizQL.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS DOES NOT USE THE QUERY COMPILER
 *
 * Reads go through a generic compiler because a generic read is safe: the worst
 * outcome is the wrong rows come back. A generic WRITE is a different animal —
 * an LLM-authored `UPDATE ... WHERE` with a missing predicate is unrecoverable.
 *
 * So writes route through the existing repositories instead. That buys their
 * validation, their soft-delete semantics, their cascade handling and their
 * `user_id` filtering, all of which are already reviewed and in production. The
 * cost is a small dispatch table per entity; the benefit is that the AI cannot
 * invent a write path that nobody has looked at.
 *
 * Everything here is also gated by the catalog: an action that is not declared
 * simply does not exist, and a field that is not `writable: true` cannot be set.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/bizql/mutate
 */

import { randomUUID } from 'crypto';
import { platformOrigin } from '@/lib/utils/origins';
import { createLogger } from '@/lib/logger';
import { STOP_REASONS, type StopReason } from '@/lib/business-os/cancellationReasons';
import { newBosGroupId } from '@/lib/business-os/llm/callCatalog';
import { runAiAction, markGenerationResult } from '@/lib/business-os/llm/aiActionAudit';
import { websiteWritingUnavailableMessage } from '@/lib/business-os/llm/aiUnavailableMessages';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { deleteContact as removeContact } from '@/lib/services/ContactLifecycleService';
import { crmTaskRepository } from '@/lib/repositories/CRMTaskRepository';
import { settleInvoicePaid } from '@/lib/payments/invoiceSettlement';
import {
  paymentInvoiceRepository,
  paymentTransactionRepository,
} from '@/lib/repositories/PaymentRepository';
import { smartLinkRepository } from '@/lib/repositories/SmartLinkRepository';
import {
  schedulingBookingRepository,
  schedulingServiceRepository,
} from '@/lib/repositories/SchedulingRepository';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { refundRequestRepository } from '@/lib/repositories/RefundRequestRepository';
import { senderForRun } from '@/lib/business-os/jobs/senderForRun';
import type { GateSender, JobId } from '@/lib/business-os/jobs/jobs';
import { automationById as catalogueAgentById } from '@/lib/business-os/automations/catalog';
import { isStrangerEmailEnquiry } from '@/lib/business-os/leads/emailEnquiry';
import { stillAStranger } from '@/lib/business-os/leads/stillAStranger';
import { cleanClientMessage } from '@/lib/business-os/mail/clientMessage';
import {
  cancelBooking,
  createBooking,
  rescheduleBooking,
} from '@/lib/services/BookingLifecycleService';
import {
  CATALOG,
  type ResolvedEntity,
  type ResolvedField,
} from '@/lib/business-os/catalog';
import { supabaseServer } from '@/lib/supabaseServer';
import { compileAndRunFind } from '../compiler';
import { resolveDateExpr } from '../dates';
import {
  BizQLValidationError,
  MissingFieldsError,
  isDateExpr,
  type MutateQuery,
  type MutateResult,
  type QueryContext,
  type QueryRow,
} from '../types';

const logger = createLogger({ module: 'BizQLMutate' });

/** Result shape shared by every repository in this codebase. */
type RepoResult<T> = { data: T | null; error: Error | null };

type Handler = (
  query: MutateQuery,
  data: Record<string, unknown>,
  ctx: QueryContext
) => Promise<RepoResult<unknown>>;

function requireTargetId(query: MutateQuery): string {
  const target = query.target as { id?: string; find?: unknown } | undefined;

  if (target?.find) {
    // A described target must be resolved to a concrete id BEFORE it reaches the
    // executor — that is what makes the user confirm a specific row. Reaching
    // here with one unresolved means a caller skipped resolveMutateTarget, and
    // executing it would mean writing to a row nobody was shown.
    throw new BizQLValidationError([
      `'${query.entity}.${query.action}' still has an unresolved target. ` +
        `Resolve it with resolveMutateTarget before executing.`,
    ]);
  }

  if (!target?.id) {
    throw new BizQLValidationError([
      `'${query.entity}.${query.action}' needs an explicit target id.`,
    ]);
  }
  return target.id;
}

/**
 * Dispatch table: catalog action → repository call.
 *
 * Adding an action means adding it to the catalog AND here. That is deliberate
 * friction: it forces a human to decide which reviewed repository method a new
 * write maps onto, rather than letting one be synthesised.
 */

/**
 * A stable key for a pipeline stage whose label may be in any script.
 *
 * Latin labels keep a readable key. Anything else — Hebrew, Arabic, Cyrillic —
 * gets a generated one, because a transliteration table would be a per-language
 * guess and a blank key is worse than an opaque one: `stage_key` is what
 * `contacts.stage` filters on, and two blanks are the same stage.
 */
function deriveStageKey(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  return slug || `stage_${randomUUID().slice(0, 8)}`;
}

/**
 * Turn dictated quote fields into an insert the repository will accept.
 *
 * Two things happen here that the catalog cannot express on its own.
 *
 * The CURRENCY falls back to the business's own — resolved the way every other
 * money surface resolves it, from a service price first and the last invoice
 * second — because a price said out loud carries no currency and asking for one
 * turns a sentence into a form.
 *
 * The PAYMENT SHAPE is validated against the same schema the quote builder
 * posts through. It is the one dictated field that is a structure rather than a
 * value, so it is the one that can arrive malformed: stages that do not add up
 * make a quote that is agreed and then unbillable. A shape that fails the check
 * is dropped rather than stored, and the quote falls back to a single payment —
 * visible on the confirmation card before anything is written.
 */
async function proposalInsertFrom(
  query: MutateQuery,
  data: Record<string, unknown>,
  ctx: QueryContext
): Promise<{ user_id: string; contact_id: string; title: string; total: number; currency: string }> {
  const { resolveUserCurrency } = await import('@/lib/business-os/userCurrency');
  const { paymentShapeSchema } = await import('@/lib/business-os/proposalShape');

  const { payment_shape: dictatedShape, ...fields } = data;

  const currency =
    typeof fields.currency === 'string' && fields.currency
      ? (fields.currency as string)
      : await resolveUserCurrency(supabaseServer, ctx.userId);

  const shape = dictatedShape ? paymentShapeSchema.safeParse(dictatedShape) : null;

  if (dictatedShape && !shape?.success) {
    logger.warn(
      { userId: ctx.userId, issues: shape?.error.issues },
      'Dictated payment shape was rejected; the quote falls back to a single payment'
    );
  }

  /*
   * The attached document, and the ownership proof that lets it be used.
   *
   * It arrives in `params` rather than `data` because a writable foreign key
   * must declare what it references, and `contact_documents` is not a catalog
   * entity — so the executor's generic check cannot run and this one takes its
   * place. Scoped to the OWNER and to the CLIENT the quote is for: a document
   * id from anywhere else fetches nothing and the quote is created without it,
   * rather than carrying someone else's file to a client.
   */
  const attachedId = query.params?.document_id;
  let documentId: string | undefined;

  if (typeof attachedId === 'string') {
    const { data: document } = await supabaseServer
      .from('contact_documents')
      .select('id')
      .eq('id', attachedId)
      .eq('user_id', ctx.userId)
      .eq('contact_id', String(fields.contact_id))
      .maybeSingle();

    if (document) {
      documentId = attachedId;
    } else {
      logger.warn(
        { userId: ctx.userId, documentId: attachedId },
        'Attached document does not belong to this quote; creating without it'
      );
    }
  }

  return {
    ...(fields as { contact_id: string; title: string; total: number }),
    user_id: ctx.userId,
    currency,
    ...(shape?.success ? { payment_shape: shape.data } : {}),
    ...(documentId ? { document_id: documentId } : {}),
  };
}

/**
 * The hour to book, or the honest reason there is none.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THREE ANSWERS, AND ONLY ONE OF THEM IS A TIME.
 *
 *  · a slot — the service needs an hour and one is free
 *  · no times at all — the service needs no hour (a course, a product, or a
 *    business with no diary). Not a failure: the booking is real without one.
 *  · a refusal — the service wants an hour and the diary has none inside the
 *    horizon. Booking it anyway would turn an appointment into a product and
 *    email the client a confirmation naming no day.
 *
 * THE HORIZON IS NINETY DAYS, and it is a backstop rather than a policy. The
 * owner's instruction is "whatever it takes to be efficient" — the
 * client-facing advance window does not bind them — but a search with no end
 * at all cannot report failure, it can only keep walking. Three months is long
 * enough that reaching the end is a real answer about the diary.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function findTheHour(
  userId: string,
  serviceId: string
): Promise<{ start?: string; end?: string; why?: string; refusal?: string }> {
  const { bookableSlots, bestSlot, needsAnHour } = await import('@/lib/scheduling/bookableSlots');

  const [{ data: service }, { data: profile }] = await Promise.all([
    supabaseServer
      .from('scheduling_services')
      .select('service_name, duration_minutes, is_scheduled')
      .eq('id', serviceId)
      .eq('user_id', userId)
      .maybeSingle(),
    supabaseServer
      .from('business_profiles')
      .select('scheduling_availability')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (!service) return {};

  const availability = (profile as { scheduling_availability?: unknown } | null)?.scheduling_availability;

  /* No hour wanted. The booking is made without one, deliberately. */
  if (!needsAnHour(service as never, availability)) return {};

  const HORIZON_DAYS = 90;
  const slots = await bookableSlots({ userId, serviceId, days: HORIZON_DAYS, policy: 'owner' });

  if (slots.length === 0) {
    return {
      refusal:
        `There is no free time for ${(service as { service_name?: string }).service_name ?? 'this service'} ` +
        `in the next ${HORIZON_DAYS} days. Your diary is full, or the hours it may be booked in are not set.`,
    };
  }

  /*
   * What the shortest thing on sale is, which is what makes "stranded" mean
   * anything. A twenty-minute gap is dead for a studio selling hours and is
   * inventory for a clinic selling quarter-hours.
   */
  const { data: services } = await supabaseServer
    .from('scheduling_services')
    .select('duration_minutes')
    .eq('user_id', userId)
    .eq('status', 'active');

  const durations = (services ?? [])
    .map(row => Number((row as { duration_minutes: number | null }).duration_minutes))
    .filter(n => Number.isFinite(n) && n > 0);

  const shortest = durations.length > 0 ? Math.min(...durations) : 30;

  /* The diary the scoring measures waste against, over the same horizon. */
  const { busyMeetings } = await import('@/lib/scheduling/busyMeetings');
  const busy = await busyMeetings(
    supabaseServer,
    userId,
    slots[0].start,
    slots[slots.length - 1].end
  ).catch(() => [] as Array<{ start_time: string; end_time: string }>);

  const chosen = bestSlot(slots, { busy, shortestServiceMinutes: shortest }) ?? slots[0];

  return {
    start: chosen.start,
    end: chosen.end,
    why: chosen.start === slots[0].start ? 'the first free slot' : 'the slot that leaves the fewest unusable gaps',
  };
}

/**
 * The job a `contacts.invite` does, from who is sending (`from_agent` in
 * `CATALOG_SEND_VERB_JOBS`, Learning Loop Phase A 5b). A catalogue agent's own
 * `jobId`; anything else (the owner from chat, a user-built agent) answers an
 * enquiry. A user-built agent owns no job, so the gate refuses it (S5a-D1).
 */
function inviteJobFor(sender: GateSender): JobId {
  if (sender.startsWith('agent:')) {
    const jobId = catalogueAgentById(sender.slice('agent:'.length))?.jobId;
    if (jobId) return jobId;
  }
  return 'lead_enquiry';
}

const HANDLERS: Record<string, Record<string, Handler>> = {
  contacts: {
    /**
     * File an enquiry that arrived as an email.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * Delegates to the one function every enquiry route uses, so a lead filed
     * by a mailbox agent is indistinguishable from one filed by the website
     * form — same parsing, same activity, same first message stored, and
     * therefore visible to the unanswered-enquiry chase fifteen minutes later.
     *
     * This exists so the mailbox plans can stop calling the CRM plugin. The
     * `business-os` plugin is the channel into this business's data and carries
     * tenant scoping through `connection.user_id`; a second plugin reaching the
     * same records is a second answer to who may touch the account.
     *
     * AN UNRESOLVED REFERENCE IS NOT CONTENT. Outlook returns one body per
     * message — `body` for text, `html` for HTML, never both — so the plan
     * passes both refs and one arrives as the literal `{{current_email.html}}`.
     * Left alone it becomes the message text, no address is found, and the
     * enquiry stays unread for ever: it fails safe but it fails. So a
     * `{{…}}` that did not substitute is read as the absence it is. The same
     * guard lives in the CRM executor, which is where this was learned.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /**
     * Send a client a link to a page where they decide.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * A GUARD THAT FIRED IS NOT A FAILURE — the lesson `remind` above learned
     * the hard way. Three of the four outcomes here are "nothing to send and
     * nothing wrong": the door already went, there is no booking to open, the
     * contact has no address. Returning an error for any of those would make a
     * daily agent that correctly declines report "all items failed", and the
     * owner would switch it off.
     *
     * So they come back as data. `sent: false` with a reason means the run's
     * output still says what it decided and why.
     *
     * ─────────────────────────────────────────────────────────────────────────
     */
    send_portal_door: async (_q, data, ctx) => {
      const { sendPortalDoor } = await import('@/lib/business-os/receptionist/sendPortalDoor');

      const row = (data ?? {}) as Record<string, unknown>;
      const contactId = typeof row.contact_id === 'string' ? row.contact_id : null;
      const door = typeof row.door === 'string' ? row.door : null;

      if (!contactId || !door) {
        return {
          data: null,
          error: new Error('A door needs a contact and which door to open.'),
        };
      }

      const result = await sendPortalDoor({
        userId: ctx.userId,
        contactId,
        door: door as Parameters<typeof sendPortalDoor>[0]['door'],
        bookingId: typeof row.booking_id === 'string' ? row.booking_id : null,
        threadId: typeof row.thread_id === 'string' ? row.thread_id : null,
        /* S-28 (Phase A 5b): the receptionist of the run, or the owner from chat. */
        sender: await senderForRun(ctx),
        ...(ctx.agentId ? { agentId: ctx.agentId } : {}),
      });

      if (!result.sent && result.reason === 'send_failed') {
        /* The one real fault: we tried and the mail did not go. Somebody has
           to know, so this is an error rather than a skip. */
        return { data: null, error: new Error('The link could not be sent.') };
      }

      return {
        data: {
          sent: result.sent,
          skipped: Boolean(result.skipped),
          reason: result.reason ?? null,
          door,
        },
        error: null,
      };
    },

    /**
     * Tell the owner about a new email enquiry this run just filed.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * Learning Loop Phase A, A4. Delegates to `alertOwnerOfEmailEnquiry`, which
     * checks the contact is this business's (`findById(contactId, ctx.userId)`)
     * before anything else, claims the one alert this person gets, and sends
     * the owner the website lead email with an "email enquiry" source row.
     * ALERT ONLY: no model call, no queued invite, nothing to the client.
     *
     * Every outcome comes back as data, as `send_portal_door`'s do: a skip
     * (already alerted, alerts switched off, a foreign id) is a decision the
     * run's output can show, never a failed step.
     * ─────────────────────────────────────────────────────────────────────────
     */
    alert_owner_of_enquiry: async (_q, data, ctx) => {
      const { alertOwnerOfEmailEnquiry } = await import(
        '@/lib/business-os/leads/alertOwnerOfEmailEnquiry'
      );

      const row = (data ?? {}) as Record<string, unknown>;
      const outcome = await alertOwnerOfEmailEnquiry({
        userId: ctx.userId,
        contactId: row.contact_id,
      });

      return {
        data: {
          alerted: outcome.alerted,
          skipped: outcome.skipped,
          reason: outcome.reason,
        },
        error: null,
      };
    },

    capture_enquiry: async (_q, data, ctx) => {
      const resolved = (value: unknown): string | null => {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        if (!trimmed || /^\{\{[^}]*\}\}$/.test(trimmed)) return null;
        return value;
      };

      const body = resolved(data.raw_body) ?? resolved(data.body);
      const html = resolved(data.raw_html) ?? resolved(data.html);

      /*
       * A message with nothing readable is a RESULT, not an error.
       *
       * This threw at first, and the cost is not small: neither mailbox plan
       * sets `continueOnError` on its scatter, and in production a failing
       * scatter item re-throws and aborts the whole run — so one odd message
       * would end the sweep and leave every message behind it unprocessed.
       *
       * Returning `filed: false` means the plan's guard does not mark it read,
       * so it stays in the inbox for a person while the rest of the batch
       * carries on. That is the same outcome as an unreadable address, and it
       * is what the comment above this handler already promised.
       */
      if (!body && !html) {
        return {
          data: { filed: false, reason: 'no_body', contact_id: null, is_new_contact: null },
          error: null,
        };
      }

      const { captureEnquiryFromEmail } = await import('@/lib/business-os/leads/captureEnquiry');

      const outcome = await captureEnquiryFromEmail({
        ownerId: ctx.userId,
        subject: resolved(data.subject),
        body,
        html,
        replyTo: resolved(data.reply_to),
        cc: resolved(data.cc),
        from: resolved(data.from),
        owner: resolved(data.to),
        provider: resolved(data.via),
        template: (data.template ?? null) as never,
        source: typeof data.source === 'string' ? data.source : undefined,
      });

      /*
       * Not filing is a RESULT, not an error.
       *
       * `parseEnquiry` returns an address only when it appears verbatim in the
       * message, so a message we cannot read files nothing — and the plan's
       * next step must then leave it UNREAD for a person. Returning an error
       * would abort the scatter item and, with `continueOnError` unset, the
       * whole run. The plan reads `filed` and decides.
       */
      return {
        data: outcome.filed
          ? {
              filed: true,
              reason: null,
              contact_id: outcome.contactId,
              is_new_contact: outcome.isNewContact,
            }
          : {
              filed: false,
              reason: outcome.reason,
              contact_id: null,
              is_new_contact: null,
            },
        error: null,
      };
    },

    create: async (_q, data, ctx) =>
      crmContactRepository.create({
        user_id: ctx.userId,
        ...data,
      } as Parameters<typeof crmContactRepository.create>[0]) as Promise<RepoResult<unknown>>,

    update: async (q, data, ctx) =>
      crmContactRepository.update(requireTargetId(q), ctx.userId, data) as Promise<
        RepoResult<unknown>
      >,

    /*
     * Via the service: a contact with any booking cannot be deleted directly
     * (NOT NULL `contact_id` against an ON DELETE SET NULL foreign key), and
     * the service is where the bookings and the money rule live. See
     * `ContactLifecycleService`.
     */
    delete: async (q, _data, ctx) =>
      (await removeContact({
        contactId: requireTargetId(q),
        userId: ctx.userId,
        /* Phase A 5b: each booking it removes tells the client through the gate. */
        sender: await senderForRun(ctx),
      })) as unknown as RepoResult<unknown>,

    /*
     * The statement: open invoices and payments for one client.
     *
     * Returns data and sends nothing — the caller composes the wording and, if
     * it wants, hands it to `send` afterwards. Keeping the two apart means the
     * figures can be fetched, checked and shown without anything leaving.
     */
    statement: async (q, _data, ctx) => {
      const contactId = requireTargetId(q);
      const { buildContactStatement } = await import('@/lib/payments/contactStatement');

      const statement = await buildContactStatement({ userId: ctx.userId, contactId });
      return { data: statement as unknown as Record<string, unknown>, error: null };
    },

    /**
     * Email one contact.
     *
     * The same sender the BULK path has always used. `contacts.send` was
     * declared with `allowBulk`, so "email everyone who owes me money" worked
     * through ForEachExecutor while "email Ofir" — the simpler thing — failed as
     * unimplemented. The capability was present and unreachable, differing only
     * in how many people it was aimed at.
     *
     * Branding is resolved so a one-off email looks like the business that sent
     * it, exactly as a fan-out does.
     */
    /**
     * The booking invite, as the chaser sends it.
     *
     * Delegates to `sendBookingLink` rather than composing anything: that
     * function already resolves the booking URL, picks the service, chooses the
     * client's language, applies branding and refuses when the business has no
     * booking page (`no_booking_url`). Reproducing any of it here would be a
     * second place to be wrong about the one email a stranger judges the
     * business by.
     *
     * `data.opening` is the only thing a caller contributes — the template's
     * `personalLine`, which renders nothing when absent. That is what lets an
     * automation put an AI-written sentence at the top of a reviewed email
     * without the model touching the link, the subject or the sign-off.
     */
    invite: async (q, data, ctx) => {
      const contactId = requireTargetId(q);

      const { sendBookingLink } = await import('@/lib/services/LeadBookingLinkService');

      /* Who is sending (Learning Loop Phase A 5a): an agent run's own agent,
         or the owner from chat. Read from the run, never from the plan. */
      const sender = await senderForRun(ctx);
      const outcome = await sendBookingLink(contactId, ctx.userId, {
        sender,
        /* The job the agent does (`contacts.invite` is `from_agent`): a lead
           follow-up, a rebook or a win-back, read from the catalogue entry of
           the sending agent. The owner from chat, or an agent with no catalogue
           entry, answers an enquiry (Phase A 5b, S-14 to S-16). */
        jobId: inviteJobFor(sender),
        origin: { action: 'contacts.invite', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
        opening: typeof data?.opening === 'string' ? data.opening : undefined,
        /*
         * The plan's claim that this message is about the same kind of work
         * the person came for — the caller's half of soft opt-in, for somebody
         * who never answered the consent question. The gate checks the sale or
         * enquiry behind the address itself, and a refusal still refuses.
         *
         * Off unless the plan says so: a claim nobody made is not one this
         * executor should invent.
         */
        softOptIn: data?.soft_opt_in === true,
        /* Not the first contact: this reaches people who have already had the
           invite once, so the template's follow-up wording is the honest one. */
        reminder: true,
        trigger: 'automated',
      });

      /* A stranger who emailed in is answered by the owner only (OQ-14). The
         refusal is data, not an error: the agent behaved, it simply may not
         write first to that person (A2-R3, Phase A 5a-X). */
      if (!outcome.ok && outcome.reason === 'owner_only') {
        return { data: { sent: false, skipped: true, contactId, reason: 'owner_only:email_enquiry' }, error: null };
      }

      /* The gate stopped it, or could not tell who handles it: data, not an
         error (A2-R3). Nothing is stamped, so a deferred one is asked again on
         the next run (SR-11). */
      if (!outcome.ok && (outcome.reason === 'gate_refused' || outcome.reason === 'gate_deferred')) {
        return {
          data: { sent: false, skipped: true, contactId, reason: outcome.detail ?? outcome.reason },
          error: null,
        };
      }

      if (!outcome.ok) {
        /* `detail` where there is one: `send_failed` alone names a category,
           not a cause, and an agent run that dies on it leaves whoever reads
           the failure with nothing to act on. See `sendPortalDoor`. */
        return {
          data: null,
          error: new Error(
            `Could not send the invite: ${outcome.detail ?? outcome.reason}`
          ),
        };
      }

      /* F-3 HONESTY (5b): the per-contact claim found an invitation already
         sent, so nothing went now. Reported as skipped, never as `sent: true`,
         so the run's own report does not count a send that did not happen. */
      if (outcome.alreadySent) {
        return { data: { sent: false, skipped: true, contactId, reason: 'already_sent' }, error: null };
      }

      return { data: { sent: true, contactId }, error: null };
    },

    send: async (q, data, ctx) => {
      const contactId = requireTargetId(q);

      const { data: contact, error } = await crmContactRepository.findById(contactId, ctx.userId);
      if (error) return { data: null, error };
      if (!contact) return { data: null, error: new Error('Contact not found') };

      if (!contact.email) {
        return {
          data: null,
          error: new Error(
            `${contact.first_name || 'That contact'} has no email address on file.`
          ),
        };
      }

      /*
       * OQ-14 (Learning Loop Phase A 5a-X): an agent never writes first to a
       * stranger who emailed in. The contact was read user-scoped just above;
       * the gate's `email_enquiry` job refuses every sender but the owner and
       * records it. The owner composing a message in chat is not refused here.
       * Every other send of this verb passes the job gate in `performEmail` (5b).
       */
      if (
        ctx.consumer === 'kernel' &&
        isStrangerEmailEnquiry({
          source: (contact as { source?: string | null }).source ?? null,
          tags: (contact as { tags?: string[] | null }).tags ?? null,
        }) &&
        /* Only while still a stranger (SA CR5a-2): a tagged contact who became
           a client is written to like any client. */
        (await stillAStranger(ctx.userId, contactId))
      ) {
        const { preSendGate } = await import('@/lib/business-os/jobs/preSendGate');
        const decision = await preSendGate({
          userId: ctx.userId,
          jobId: 'email_enquiry',
          entity: { type: 'contact', id: contactId },
          contactId,
          sender: await senderForRun(ctx),
          origin: { action: 'contacts.send', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
        });
        return {
          data: { sent: false, skipped: true, contactId, reason: decision.reasons[0] ?? 'owner_only:email_enquiry' },
          error: null,
        };
      }

      // Imported here, not at module scope: branding reaches the website
      // repositories, and a write dispatch table should stay cheap to load.
      const { resolveEmailBranding } = await import('@/lib/email/branding');
      const { performEmail } = await import('./emailSend');

      // QueryContext carries no locale, so branding resolves the business's own
      // default — which is the right language for mail the business is sending.
      const branding = await resolveEmailBranding(ctx.userId).catch(() => undefined);

      const outcome = await performEmail(
        {
          to: contact.email,
          subject: data.subject,
          body: data.body,
          // The sending business. Without it the mail goes out in the
          // platform's name, and a marketing send has no list to check.
          userId: ctx.userId,
          // Present only when the caller supplied files; `performEmail` refuses
          // malformed ones rather than dropping them silently.
          ...(data.attachments ? { attachments: data.attachments } : {}),
        },
        {
          branding,
          /*
           * MARKETING. The subject and body are whatever the owner typed into
           * the chat, so this could be anything — and the one thing it is not
           * is something the recipient asked for. Treated as a solicitation,
           * which means it needs a recorded opt-in.
           */
          kind: { kind: 'marketing', ownerUserId: ctx.userId, contactId },
          /* S-30 / S-31 (Phase A 5b): the contact was read user-scoped above. */
          gate: {
            userId: ctx.userId,
            sender: await senderForRun(ctx),
            contactId,
            origin: { action: 'contacts.send', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
          },
        }
      );

      if (!outcome.ok && outcome.skipped) {
        return { data: { sent: false, skipped: true, contactId, reason: outcome.error ?? null }, error: null };
      }

      if (!outcome.ok) {
        return { data: null, error: new Error(outcome.error || 'Email was not sent') };
      }

      // The contact's timeline should show it, the same way an invoice send does.
      crmActivityRepository
        .create({
          user_id: ctx.userId,
          contact_id: contactId,
          activity_type: 'email',
          title: String(data.subject),
          description: String(data.body).slice(0, 500),
          auto_logged: true,
          source_capability: 'chat',
          source_entity_id: contactId,
        } as Parameters<typeof crmActivityRepository.create>[0])
        .catch((err) =>
          logger.warn({ err, contactId }, 'Activity logging failed (non-blocking)')
        );

      return { data: contact, error: null };
    },
  },

  /**
   * CHECKOUTS NOBODY FINISHED.
   *
   * One action, and it sends the same email the twice-hourly sweep sends.
   * Delegating rather than composing is the point: a client must not be able
   * to tell whether the cron or an agent reached them.
   */
  abandoned_bookings: {
    remind: async (q, _data, ctx) => {
      const attemptId = requireTargetId(q);
      const { sendOneRecovery } = await import('@/lib/scheduling/abandonedRecovery');

      /* S-27 (Phase A 5b): the agent of the run, or the owner from chat. */
      const outcome = await sendOneRecovery(attemptId, ctx.userId, await senderForRun(ctx));

      /*
       * A GUARD THAT FIRED IS NOT A FAILURE — the same fix as the invoice
       * chase below, for the same reason and found by the same test. The
       * cooldown, or an attempt the client has since finished, means there is
       * nothing to send and nothing wrong. Reported as data so the run still
       * says what it decided; a real fault (no email, the attempt is gone, the
       * send failed) still errors.
       *
       * BEFORE the `!outcome.sent` check, which matches a skipped outcome too.
       */
      if (outcome.skipped) {
        return {
          data: { reminded: false, skipped: true, attemptId, reason: outcome.reason ?? null },
          error: null,
        };
      }

      if (!outcome.sent) {
        return {
          data: null,
          error: new Error(`Could not write to that checkout: ${outcome.reason ?? 'unknown'}`),
        };
      }

      return { data: { reminded: true, attemptId }, error: null };
    },
  },

  invoices: {
    // Declared in the catalog since day one but never wired, so "create an
    // invoice for Ofir" planned correctly and then failed as unimplemented.
    // Failing loudly was right; leaving it unimplemented was not.
    create: async (_q, data, ctx) => {
      // `invoice_number` is NOT NULL and nothing was generating it, so this
      // action failed on every single call — "תפתח חשבונית" planned perfectly and
      // died at the insert with a not-null violation. It was declared, tested by
      // dry run, and never once executed: a dry run validates the plan and never
      // reaches this handler, which is exactly how it shipped broken.
      //
      // The same sequence in createBookingInvoice has always been right; this is
      // the one place that skipped it.
      const numbered = await paymentInvoiceRepository.getNextInvoiceNumber(ctx.userId);
      if (numbered.error) return { data: null, error: numbered.error };

      // The client's own details, so the invoice can be rendered and sent
      // without a second lookup. A chat-raised invoice is a draft until somebody
      // sends it, which is a separate, deliberate act.
      let clientName: string | null = null;
      let clientEmail: string | null = null;

      if (typeof data.contact_id === 'string') {
        const contact = await crmContactRepository.findById(data.contact_id, ctx.userId);
        if (contact.data) {
          clientName =
            `${contact.data.first_name || ''} ${contact.data.last_name || ''}`.trim() || null;
          clientEmail = contact.data.email ?? null;
        }
      }

      return paymentInvoiceRepository.create({
        user_id: ctx.userId,
        invoice_number: numbered.data!,
        status: 'draft',
        currency: 'USD',
        client_name: clientName,
        client_email: clientEmail,
        ...data,
      } as Parameters<typeof paymentInvoiceRepository.create>[0]) as Promise<
        RepoResult<unknown>
      >;
    },

    /**
     * Marking an invoice paid records a PAYMENT, not just a status.
     *
     * This called `markAsPaid` alone, which set `payment_invoices.status` and
     * nothing else — so the invoice looked settled while no
     * `payment_transactions` row existed. Revenue reads transactions, so that
     * money was invisible; refunds read transactions, so it could never be
     * given back. The same hole was closed in the invoice PUT route and the
     * retry service; this was the third way in.
     *
     * `settleInvoicePaid` writes the payment first and the invoice second, so a
     * failure leaves the invoice unpaid rather than settled-with-nothing-behind-it.
     */
    mark_paid: async (q, data, ctx) => {
      const invoiceId = requireTargetId(q);

      const { data: invoice } = await supabaseServer
        .from('payment_invoices')
        .select('id, contact_id, amount, currency, invoice_number')
        .eq('id', invoiceId)
        .eq('user_id', ctx.userId)
        .maybeSingle();

      if (!invoice) {
        return { data: null, error: new Error('Invoice not found') } as RepoResult<unknown>;
      }

      try {
        const result = await settleInvoicePaid(supabaseServer, {
          invoiceId,
          userId: ctx.userId,
          contactId: invoice.contact_id,
          amount: invoice.amount,
          currency: invoice.currency,
          // A person marking an invoice paid in conversation is recording money
          // that arrived some other way, so there is no processor involved.
          // Claiming 'stripe' would make the refund path try to return it
          // through an account that never received it.
          paymentMethod: (data.payment_method as string) ?? 'bank_transfer',
          processorType: 'manual',
          accountContext: {
            stripe_connect_account_id: null,
            charge_account_kind: 'platform',
            account_resolution: 'recorded',
          },
          description: `Invoice ${invoice.invoice_number}`,
          metadata: { source: 'chat_mark_paid', notes: (data.notes as string) ?? null },
        });

        return { data: result, error: null } as RepoResult<unknown>;
      } catch (error) {
        return { data: null, error: error as Error } as RepoResult<unknown>;
      }
    },

    /*
     * There is deliberately no `update` here.
     *
     * One existed, undeclared in the catalog and therefore unreachable — dead
     * code with a live edge. It passed `data` straight to the repository, so
     * reaching it would have allowed `status: 'paid'` with no settlement, or an
     * `amount` change on an invoice a client is already looking at through a
     * Stripe hosted page.
     *
     * `mark_paid`, `void` and `send` exist precisely because those transitions
     * are not field writes. If editing a draft's notes or due date is wanted
     * later, it should be a declared action scoped to those fields and refused
     * on a paid invoice — not a passthrough that happens to work.
     *
     * Both of the following go through invoiceLifecycle, which refuses a paid
     * invoice and stops the Stripe hosted page being payable before the local
     * row changes.
     */
    void: async (q, _data, ctx) => {
      const { voidInvoice } = await import('@/lib/payments/invoiceLifecycle');
      const result = await voidInvoice({ invoiceId: requireTargetId(q), userId: ctx.userId });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    delete: async (q, _data, ctx) => {
      const { deleteInvoice } = await import('@/lib/payments/invoiceLifecycle');
      const result = await deleteInvoice({ invoiceId: requireTargetId(q), userId: ctx.userId });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    /**
     * Declared in the catalog from the start with no handler behind it, so
     * "send that invoice to Ofir" planned correctly and then failed every time
     * with "declared but not implemented yet". Failing loudly was right;
     * leaving it unimplemented for this long was not.
     *
     * Through the service, never `update({status:'sent'})` — an invoice marked
     * sent that nobody received is worse than one that was never sent, because
     * the owner stops chasing it.
     */
    /**
     * The chase, not the invoice.
     *
     * Delegates to the one function all three chase routes use, so the client
     * gets the same message whether the scheduled reminder, the insight queue
     * or an automation agent reached them. It re-checks the invoice is still
     * unpaid before anything leaves.
     */
    remind: async (q, _data, ctx) => {
      const invoiceId = requireTargetId(q);
      const { sendInvoiceChase } = await import('@/lib/services/InsightActionDispatchService');

      /* S-3 (agent) or the owner from chat: the run decides, never the plan
         (Learning Loop Phase A 5a). The gate's refusal comes back as `skipped`. */
      const sender = await senderForRun(ctx);
      const outcome = await sendInvoiceChase(invoiceId, ctx.userId, undefined, {
        sender,
        /* The owner's press from chat is a person asking (SA re-review): stored
           on the row as `askedByAPerson`, so the agent's weekly cadence never
           counts it as one of the agent's own statements. An agent run is not. */
        ...(sender === 'owner' ? { askedByAPerson: true } : {}),
        origin: { action: 'invoices.remind', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
      });

      /*
       * ───────────────────────────────────────────────────────────────────────
       * A GUARD THAT FIRED IS NOT A FAILURE.
       *
       * This returned an error for ANY `sent: false`, and that broke a live
       * agent. `chase_overdue_invoices` runs daily and most days finds nothing
       * new: it picked up two invoices already chased inside the seven-day
       * cooldown, both were correctly refused, and because each refusal was an
       * error the scatter reported "all 2 items failed", the run was recorded
       * as failed, the queue dead-lettered it, and the dashboard told the owner
       * the agent cannot run — quoting the cooldown message as the cause.
       *
       * An agent that reports itself broken for doing the right thing is worse
       * than one that is silent, because the owner's next move is to switch it
       * off. And it is the normal case, not an edge: a chaser that works is a
       * chaser that mostly declines to send.
       *
       * `skipped` is the service's own word for "nothing to send and nothing
       * wrong" — the cooldown, not due yet, already paid, a daily cap. A real
       * fault (no email address, the invoice is gone) still errors, because
       * those need somebody to act.
       *
       * Reported as data rather than swallowed: `chased: false` with the reason
       * means a run's output still says what it decided and why, which is what
       * an owner asking "it ran, so what did it do" needs.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (outcome.skipped) {
        /* `held`: waiting for the owner's OK in the app (slice 7, A2-R3). The
           run succeeds, and its output counts the held item. */
        const held = outcome.held ? { held: true } : {};
        return {
          data: { chased: false, skipped: true, invoiceId, reason: outcome.reason ?? null, ...held },
          error: null,
        };
      }

      if (!outcome.sent) {
        return {
          data: null,
          error: new Error(`Could not chase that invoice: ${outcome.reason ?? 'unknown'}`),
        };
      }

      return { data: { chased: true, invoiceId }, error: null };
    },

    send: async (q, _data, ctx) => {
      // Imported HERE, not at the top of the file.
      //
      // Invoice delivery reaches a React-PDF renderer that registers fonts as a
      // side effect of being imported. At module scope that cost lands on
      // everything importing this dispatch table — the chat route's cold start,
      // and every unit test of write safety, which hung outright. A write table
      // should be cheap to load; only actually sending an invoice should pay for
      // a PDF engine.
      const { sendInvoice } = await import('@/lib/services/InvoiceDeliveryService');

      const result = await sendInvoice({
        invoiceId: requireTargetId(q),
        userId: ctx.userId,
        // Stripe raises its own invoice and emails a hosted payment page. From
        // chat we prefer the branded PDF: it works for every business, whether
        // or not they have finished Stripe onboarding.
        useStripe: false,
        /* S-6 from chat (owner), S-7 from an agent run (Phase A 5a). */
        sender: await senderForRun(ctx),
        origin: { action: 'invoices.send', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
      });

      if (result.error) return { data: null, error: result.error };

      // The caller renders a row, so hand back the invoice as it now stands.
      return paymentInvoiceRepository.findById(
        result.data!.invoiceId,
        ctx.userId
      ) as Promise<RepoResult<unknown>>;
    },
  },

  /**
   * QUOTES.
   *
   * Three actions, deliberately separate: drafting, sending and withdrawing are
   * three different decisions, and a chat that drafts and sends in one breath
   * removes the moment where the owner reads back the number they just
   * dictated. Every one of them goes through the same repository and service
   * the quote builder uses, so the chat cannot reach a write path nobody has
   * reviewed.
   */
  proposals: {
    /*
     * Draft. Status and currency are the handler's to supply — a quote
     * dictated into a chat is in the business's own currency until someone says
     * otherwise, and asking would turn one sentence into two questions.
     */
    create: async (q, data, ctx) => {
      const { proposalRepository } = await import('@/lib/repositories/ProposalRepository');
      const input = await proposalInsertFrom(q, data, ctx);

      return proposalRepository.create(input) as Promise<RepoResult<unknown>>;
    },

    /**
     * Draft it and send it, as one instruction.
     *
     * The order matters and so does the failure. If the send fails — most often
     * because the client has no email address — the DRAFT STAYS. Rolling it
     * back would throw away a price the owner just dictated, and the honest
     * outcome is a quote sitting in the drawer with a reason it did not go,
     * which they can fix and send from either surface.
     *
     * The two halves are one handler because the plan grammar cannot chain
     * them: `target.id` must be a literal row id, so no step can point at a row
     * an earlier step created. See the catalog note on this action.
     */
    create_and_send: async (q, data, ctx) => {
      const { proposalRepository } = await import('@/lib/repositories/ProposalRepository');
      const { sendProposal } = await import('@/lib/services/ProposalSendService');

      const created = await proposalRepository.create(await proposalInsertFrom(q, data, ctx));

      if (created.error || !created.data) {
        return created as RepoResult<unknown>;
      }

      const outcome = await sendProposal(created.data.id, ctx.userId, {
        sender: await senderForRun(ctx),
        origin: { action: 'proposals.create_and_send', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
      });

      if (!outcome.ok) {
        return {
          data: null,
          error: new Error(
            outcome.reason === 'no_client_email'
              ? 'The quote was saved as a draft, but that client has no email address to send it to'
              : 'The quote was saved as a draft, but could not be sent'
          ),
        };
      }

      return {
        data: {
          proposalId: outcome.proposal.id,
          title: outcome.proposal.title,
          total: outcome.proposal.total,
          /* A gate refusal is data, never a claimed send (S5a-D15, 5b). */
          sent: !outcome.skipped,
          ...(outcome.skipped ? { skipped: true, reason: outcome.skipped } : {}),
        } as Record<string, unknown>,
        error: null,
      };
    },

    /*
     * Send it. The service claims the send first, so this cannot produce a
     * second email however many times it is asked.
     */
    /**
     * The nudge, not the send.
     *
     * `sendQuoteReminder` re-checks the quote is still `sent` or `viewed`
     * before writing to anybody, so an accepted or declined one is never
     * chased — the widest re-check on this path, and the reason an automation
     * can be pointed at a list that may have moved since it was built.
     */
    remind: async (q, _data, ctx) => {
      const proposalId = requireTargetId(q);
      const { sendQuoteReminder } = await import('@/lib/services/ProposalSendService');

      /* `kernel` is an agent run: held back after an extension, unlike the
         owner asking in chat. See `sendQuoteReminder`. */
      const outcome = await sendQuoteReminder(proposalId, ctx.userId, {
        automated: ctx.consumer === 'kernel',
        /* S-9 (agent) or the owner from chat (Learning Loop Phase A 5a). */
        sender: await senderForRun(ctx),
        origin: { action: 'proposals.remind', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
      });

      /* The gate stopped it, or could not tell who handles it: data, never an
         error, so an agent that behaved is not reported broken (A2-R3). A
         deferral leaves nothing stamped, so the next run asks again (SR-11). */
      if (!outcome.ok && outcome.skipped) {
        return {
          /* `held`: waiting for the owner's OK in the app (slice 7, A2-R3). */
          data: {
            reminded: false,
            skipped: true,
            proposalId,
            reason: outcome.reason ?? null,
            ...(outcome.held ? { held: true } : {}),
          },
          error: null,
        };
      }

      if (!outcome.ok) {
        return {
          data: null,
          error: new Error(`Could not nudge that quote: ${outcome.reason ?? 'unknown'}`),
        };
      }

      return { data: { reminded: true, proposalId }, error: null };
    },

    send: async (q, _data, ctx) => {
      const proposalId = requireTargetId(q);
      const { sendProposal } = await import('@/lib/services/ProposalSendService');

      const outcome = await sendProposal(proposalId, ctx.userId, {
        sender: await senderForRun(ctx),
        origin: { action: 'proposals.send', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
      });

      if (!outcome.ok) {
        return {
          data: null,
          error: new Error(
            outcome.reason === 'no_client_email'
              ? 'That client has no email address, so the quote cannot be sent'
              : 'That quote could not be found'
          ),
        };
      }

      return {
        data: {
          proposalId: outcome.proposal.id,
          title: outcome.proposal.title,
          // Surfaced rather than hidden: "it was already sent" is the honest
          // answer to a second attempt, and the confirmation line can say so.
          alreadySent: outcome.alreadySent,
          ...(outcome.skipped ? { skipped: true, reason: outcome.skipped } : {}),
        } as Record<string, unknown>,
        error: null,
      };
    },

    /*
     * Withdraw. Refuses anything already accepted or decided — money may have
     * been created against it, and a quote cannot be un-agreed by retracting the
     * document it was agreed on.
     */
    withdraw: async (q, _data, ctx) => {
      const proposalId = requireTargetId(q);
      const { proposalRepository } = await import('@/lib/repositories/ProposalRepository');

      const result = await proposalRepository.withdraw(proposalId, ctx.userId);
      if (result.error) return result as RepoResult<unknown>;

      if (!result.data) {
        return {
          data: null,
          error: new Error(
            'That quote can no longer be withdrawn — it has already been answered'
          ),
        };
      }

      return { data: result.data as unknown as Record<string, unknown>, error: null };
    },
  },

  tasks: {
    create: async (_q, data, ctx) =>
      crmTaskRepository.create({
        user_id: ctx.userId,
        ...data,
      } as Parameters<typeof crmTaskRepository.create>[0]) as Promise<RepoResult<unknown>>,

    update: async (q, data, ctx) =>
      crmTaskRepository.update(requireTargetId(q), ctx.userId, data) as Promise<
        RepoResult<unknown>
      >,

    delete: async (q, _data, ctx) =>
      crmTaskRepository.delete(requireTargetId(q), ctx.userId) as Promise<RepoResult<unknown>>,
  },

  transactions: {
    /**
     * Record money that arrived outside the system — cash, a bank transfer, a
     * card machine.
     *
     * `succeeded`, because a payment somebody is telling us about has already
     * happened; and `manual`, because no processor was involved. Claiming a
     * processor here would make the refund path try to return the money through
     * an account that never received it.
     */
    create: async (_q, data, ctx) =>
      paymentTransactionRepository.create({
        user_id: ctx.userId,
        status: 'succeeded',
        currency: 'USD',
        processor_type: 'manual',
        ...data,
      } as Parameters<typeof paymentTransactionRepository.create>[0]) as Promise<
        RepoResult<unknown>
      >,

    // Amount is not writable, so a correction cannot rewrite what a payment was
    // worth — that would desynchronise the business's revenue from the
    // processor's record of it.
    update: async (q, data, ctx) =>
      paymentTransactionRepository.update(requireTargetId(q), ctx.userId, data) as Promise<
        RepoResult<unknown>
      >,

    /**
     * Give money back.
     *
     * Straight to RefundService, which already owns everything that makes a
     * refund safe: which processor account the payment landed in, how much
     * remains unrefunded, and idempotency per client request so a repeated
     * confirmation cannot become a second refund.
     *
     * `source: 'app'` and `initiatedBy` record that a person asked for this in
     * conversation rather than a webhook or the reconciler replaying one.
     */
    refund: async (q, data, ctx) => {
      const { refund } = await import('@/lib/payments/RefundService');

      const result = await refund({
        userId: ctx.userId,
        transactionId: requireTargetId(q),
        amount: typeof data.amount === 'number' ? data.amount : undefined,
        reason: (data.reason as string) ?? undefined,
        source: 'app',
        initiatedBy: ctx.userId,
      });

      if (!result.ok) {
        return { data: null, error: new Error(result.message ?? 'The refund was refused.') };
      }

      /*
       * The same entry the two refund routes write.
       *
       * Without it a refund issued in chat appeared in the audit trail only as
       * `BUSINESS_CHAT_WRITE` — true, but it names the confirmation, not the
       * money. Anyone asking "show me every refund" keyed off `PAYMENT_REFUNDED`
       * and would have been shown the ones made from the dialog and not the ones
       * made by asking for them.
       *
       * Imported here rather than at the top of the file: this is the only
       * handler that needs it, and `RefundService` is already loaded the same
       * way for the same reason.
       *
       * Non-blocking, per CLAUDE.md. The money has already moved; a failure to
       * write the note about it must not turn a completed refund into an error.
       */
      void import('@/lib/services/AuditTrailService')
        .then(({ AuditTrailService }) =>
          AuditTrailService.getInstance().log({
            action: 'PAYMENT_REFUNDED',
            entityType: 'payment_transaction',
            entityId: requireTargetId(q),
            userId: ctx.userId,
            changes: {
              refundId: result.refundId,
              processorRefundId: result.processorRefundId,
              amount: result.amount,
              currency: result.currency,
              replayed: result.replayed,
              /* What the dialog cannot say: this one was asked for in words. */
              via: ctx.consumer ?? 'chat',
            },
          })
        )
        .catch((err) => logger.error({ err }, 'Audit failed (non-blocking)'));

      return { data: result as unknown as QueryRow, error: null };
    },
  },

  refund_requests: {
    /**
     * The refund agent's conclusion, and nothing else.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * THE ONE WRITE AN AUTOMATION GETS ON A CLIENT'S REFUND REQUEST.
     *
     * The catalogue declared `refund_requests.update` before anything was
     * wired to it, so the agent failed on its last step with "that action is
     * listed but not built" — after the model had already produced its
     * assessment. Loud, as that branch intends, but the work was thrown away
     * each run.
     *
     * It delegates to `recordAssessment`, which is deliberately NOT a generic
     * update:
     *   · it stamps `assessed_at` server-side, because a static plan cannot
     *     know the time — this is what `{{now}}` was failing to express;
     *   · it is scoped to the OPEN statuses, so an assessment can never
     *     overwrite a person's answer. The owner refunding, declining or
     *     marking it handled while the model thinks closes the row, and this
     *     then finds nothing.
     *
     * What it cannot do is the point: `transactions.refund` is `movesMoney`
     * and refused on every automation path, so the most an agent can achieve
     * here is a recommendation beside a button only a person can press.
     * ─────────────────────────────────────────────────────────────────────────
     */
    update: async (q, data, ctx) =>
      refundRequestRepository.recordAssessment(requireTargetId(q), ctx.userId, data) as Promise<
        RepoResult<unknown>
      >,
  },

  links: {
    // The short code is generated by the repository, never supplied: one that
    // collided with an existing link would quietly send people to somebody
    // else's destination.
    // Note the signature: this repository takes the user id as its FIRST
    // argument rather than inside the row, unlike every other one here.
    create: async (_q, data, ctx) =>
      smartLinkRepository.create(
        ctx.userId,
        data as unknown as Parameters<typeof smartLinkRepository.create>[1]
      ) as Promise<RepoResult<unknown>>,

    update: async (q, data, ctx) =>
      smartLinkRepository.update(requireTargetId(q), ctx.userId, data) as Promise<
        RepoResult<unknown>
      >,

    // OFF, not gone. A shared link is out in the world, and deleting the row
    // makes every copy of it a dead end while destroying the click history that
    // says whether the campaign worked.
    deactivate: async (q, _data, ctx) =>
      smartLinkRepository.update(requireTargetId(q), ctx.userId, {
        is_active: false,
      }) as Promise<RepoResult<unknown>>,
  },

  pages: {
    /*
     * Create a page, with its blocks.
     *
     * Mirrors `POST /api/website/pages`: a homepage gets the standard section
     * set, and both paths share `convertTemplateBlockToInsert` so "what a new
     * page contains" has one answer. A theme is applied when a template is
     * named; without one the page inherits the business's look downstream.
     */
    create: async (_q, data, ctx) => {
      const [{ WebsitePageRepository }, { WebsiteBlockRepository }, templates, { convertTemplateBlockToInsert }] =
        await Promise.all([
          import('@/lib/repositories/WebsitePageRepository'),
          import('@/lib/repositories/WebsiteBlockRepository'),
          import('@/lib/website-builder/templates'),
          import('@/lib/website-builder/blockInsert'),
        ]);

      const title = String(data.title ?? '').trim();
      if (!title) {
        return { data: null, error: new Error('A page needs a title.') };
      }

      const pageType = String(data.page_type ?? 'landing');
      const language = String(data.website_language ?? 'en');

      /*
       * The design, if the chat named one.
       *
       * Resolves an archetype id ('stone', 'bloom', …) as well as one of the
       * legacy template ids stored before the gallery changed — the catalogue
       * this used to look up no longer exists.
       */
      const templateId = data.template_id ? String(data.template_id) : null;
      const templateTheme = templateId ? templates.themeForTemplateId(templateId) : null;
      if (templateId && !templateTheme) {
        return { data: null, error: new Error(`No design called '${templateId}'.`) };
      }

      // The same slug rule the API uses, so a page made here and a page made
      /*
       * An address the title can actually produce.
       *
       * The rule copied from the pages API keeps `a-z0-9` only, and a Hebrew
       * title has none of it: "ניהול זמן להורים" reduced to the empty string
       * and the page was created at slug "/" — the HOME page's address, taken
       * by a landing page, for every Hebrew- or Arabic-named page anyone asks
       * the chat to build. The wizard hit the same bug and answers it by
       * leaving the field blank for a person to fill in; there is nobody to
       * fill it in here, so a generated address must always be a real one.
       *
       * No transliteration is invented — there is no honest one. A title with
       * usable ASCII keeps it, and a title without gets its type and a short
       * unique tail, which is unmistakable in a URL bar and cannot collide.
       */
      const fromTitle = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

      const slug =
        (data.slug ? String(data.slug) : '') ||
        `/${/[a-z]/.test(fromTitle) ? fromTitle : `${pageType}-${crypto.randomUUID().slice(0, 8)}`}`;

      const pageRepo = new WebsitePageRepository(supabaseServer);
      const created = await pageRepo.create({
        user_id: ctx.userId,
        page_type: pageType,
        slug,
        title,
        template_id: templateId,
        status: 'draft',
        theme: templateTheme ?? undefined,
        website_language: language,
      } as Parameters<typeof pageRepo.create>[0]);

      if (created.error || !created.data) {
        return { data: null, error: created.error ?? new Error('Could not create the page') };
      }

      /*
       * A LANDING PAGE is built, not left blank.
       *
       * It used to start empty on the reasoning that its sections depend on
       * what it is selling — which is true, and is an argument for asking what
       * it is selling rather than for handing back an empty page. The owner
       * said "build me a landing page for the summer course"; a slug and a
       * title is not that.
       *
       * So the same generator the onboarding build uses fills it: the theme
       * from the template, the voice and trade from the business profile, and
       * the OFFER from what was dictated. The page stays a draft and the reply
       * carries a link to look at it — publishing is a separate word, said
       * afterwards, once they have seen it.
       *
       * A generation failure is not fatal: the page exists and can be filled in
       * the builder, which is better than refusing to create it at all.
       */
      if (pageType === 'landing') {
        const { WebsiteGenerationService } = await import('@/lib/services/WebsiteGenerationService');

        // One usage group per chat website operation. The mutate context
        // carries no turn id, and threading one through is out of scope.
        const groupId = newBosGroupId();
        logger.info({ userId: ctx.userId, pageId: created.data.id, groupId }, 'Generating landing page content');

        // Its own AI action with its own group, nested inside the chat turn's:
        // its calls go to this entry, not the turn's (FR-9, innermost scope).
        const pageId = created.data.id;
        const generated = await runAiAction(
          { area: 'website', actionType: 'chat_website_operation', groupId, trigger: 'user', accountId: ctx.userId },
          async (h) => {
            const result = await new WebsiteGenerationService().generateWebsite(ctx.userId, {
              groupId,
              pageId,
              ...(templateId ? { templateId } : {}),
              focus: {
                title,
                ...(data.description ? { description: String(data.description) } : {}),
              },
              /*
               * `'fail'` (RC-W3, Q-7 reversed): the page is still CREATED above
               * — the owner confirmed that write and it must not be undone by a
               * setting — but nothing is written into it. Filling a page the
               * owner asked to have written for them with generic starter copy
               * would look like the model's work and they would never know.
               * They get the page, the preview link, and the sentence.
               */
              onAiDisabled: 'fail',
            });
            markGenerationResult(h, result);
            return result;
          }
        );

        const aiUnavailable = !generated.success && generated.code === 'ai_unavailable';

        if (aiUnavailable) {
          logger.info(
            { userId: ctx.userId, pageId: created.data.id, reason: 'disabled' },
            'Landing page created; its content was not generated because website AI is switched off'
          );
        } else if (!generated.success) {
          logger.warn(
            { userId: ctx.userId, pageId: created.data.id, error: generated.error },
            'Landing page created but its content could not be generated'
          );
        }

        return {
          data: {
            pageId: created.data.id,
            title,
            slug,
            blocks: generated.blocksCreated ?? 0,
            /*
             * Said out loud, in the owner's language, on the line they read.
             *
             * `notice` follows the same convention as `url` below: a handler
             * that has something to add to the confirmation line returns it and
             * `executeMutate` appends it. Without this the turn would say "I
             * created the page" and stop — and the owner would open an empty
             * page and conclude the write half-failed.
             */
            ...(aiUnavailable ? { notice: websiteWritingUnavailableMessage(language) } : {}),
            /*
             * The link, which is the point of the whole turn.
             *
             * A draft has no public address — `/site/[subdomain]` resolves
             * published pages — so this is the preview route the wizard uses.
             * `executeMutate` appends a `url` to the confirmation line, so the
             * owner is handed something to click rather than told a page now
             * exists somewhere.
             */
            url: `${platformOrigin()}/website-preview/${created.data.id}`,
          } as Record<string, unknown>,
          error: null,
        };
      }

      if (pageType === 'homepage') {
        const blockRepo = new WebsiteBlockRepository(supabaseServer);
        const blocks = templates
          .getStandardHomepageBlocks()
          .map((block, index) =>
            convertTemplateBlockToInsert(block, created.data!.id, index, language as never)
          );

        for (const block of blocks) {
          const result = await blockRepo.create(block);
          if (result.error) {
            logger.warn(
              { err: result.error, pageId: created.data.id },
              'A section could not be created (page kept)'
            );
          }
        }
      }

      return { data: created.data as unknown as Record<string, unknown>, error: null };
    },


    // Through the service: publishing checks the page has an address and
    // something on it, and refreshes the sections first. A bare status flip
    // would put a blank page live at no address and report success.
    publish: async (q, _data, ctx) => {
      const { publishPage } = await import('@/lib/services/WebsitePublishService');
      const result = await publishPage({ pageId: requireTargetId(q), userId: ctx.userId });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    update: async (q, data, ctx) => {
      const { WebsitePageRepository } = await import('@/lib/repositories/WebsitePageRepository');
      const repo = new WebsitePageRepository(supabaseServer);
      return repo.update(requireTargetId(q), ctx.userId, data) as Promise<RepoResult<unknown>>;
    },

    delete: async (q, _data, ctx) => {
      const { WebsitePageRepository } = await import('@/lib/repositories/WebsitePageRepository');
      const repo = new WebsitePageRepository(supabaseServer);
      return repo.delete(requireTargetId(q), ctx.userId) as Promise<RepoResult<unknown>>;
    },

    unpublish: async (q, _data, ctx) => {
      const { unpublishPage } = await import('@/lib/services/WebsitePublishService');
      const result = await unpublishPage({ pageId: requireTargetId(q), userId: ctx.userId });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },
  },

  sections: {
    // The words in one section of the site. Merged, never replaced — see
    // WebsiteSectionService for why writing the JSON wholesale would erase an
    // FAQ's questions while setting its heading.
    set_content: async (q, data, ctx) => {
      const { setSectionContent } = await import('@/lib/services/WebsiteSectionService');

      const result = await setSectionContent({
        blockId: requireTargetId(q),
        userId: ctx.userId,
        heading: data.heading,
        text: data.text,
      });

      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    // Every section write resolves ownership through the page first: the block
    // repository takes no user id, so a planner-supplied block id would
    // otherwise be acted on unchecked.
    add: async (_q, data, ctx) => {
      const { addSection } = await import('@/lib/services/WebsiteSectionService');
      const result = await addSection({
        pageId: data.page_id as string,
        userId: ctx.userId,
        blockType: data.block_type as string,
        heading: data.heading,
        text: data.text,
      });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    delete: async (q, _data, ctx) => {
      const { deleteSection } = await import('@/lib/services/WebsiteSectionService');
      const result = await deleteSection({ blockId: requireTargetId(q), userId: ctx.userId });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    regenerate: async (q, data, ctx) => {
      const { regenerateSectionField } = await import('@/lib/services/WebsiteSectionService');
      const result = await regenerateSectionField({
        blockId: requireTargetId(q),
        userId: ctx.userId,
        field: String(data.field ?? ''),
      });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    move: async (q, data, ctx) => {
      const { moveSection } = await import('@/lib/services/WebsiteSectionService');
      const result = await moveSection({
        blockId: requireTargetId(q),
        userId: ctx.userId,
        direction: data.direction === 'up' ? 'up' : 'down',
      });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    // Hidden, not deleted: reversible, and the words survive to be turned back on.
    hide: async (q, _data, ctx) => {
      const { setSectionEnabled } = await import('@/lib/services/WebsiteSectionService');
      const result = await setSectionEnabled({
        blockId: requireTargetId(q),
        userId: ctx.userId,
        enabled: false,
      });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    show: async (q, _data, ctx) => {
      const { setSectionEnabled } = await import('@/lib/services/WebsiteSectionService');
      const result = await setSectionEnabled({
        blockId: requireTargetId(q),
        userId: ctx.userId,
        enabled: true,
      });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },
  },

  channel_connections: {
    // Per USER, not per connection: the sync service refreshes every connected
    // account together, and refreshing one while the others went stale would
    // make the totals shown beside each other disagree.
    // Metrics FIRST. If the connection row went first and this then failed, the
    // owner would be left with orphaned data and no reconnect button to reach a
    // delete through.
    disconnect: async (q, _data, ctx) => {
      const connectionId = requireTargetId(q);

      const { data: connection } = await supabaseServer
        .from('channel_connections')
        .select('id, platform, account_id')
        .eq('id', connectionId)
        .eq('user_id', ctx.userId)
        .maybeSingle();

      if (!connection) {
        return { data: null, error: new Error('That connected account was not found.') };
      }

      const { channelMetricsRepository } = await import(
        '@/lib/repositories/ChannelMetricsRepository'
      );
      const { channelConnectionRepository } = await import(
        '@/lib/repositories/ChannelConnectionRepository'
      );

      const metrics = await channelMetricsRepository.deleteForAccount(
        ctx.userId,
        connection.platform as Parameters<typeof channelMetricsRepository.deleteForAccount>[1],
        String(connection.account_id)
      );
      if (metrics.error) return { data: null, error: metrics.error as Error };

      const removed = await channelConnectionRepository.remove(ctx.userId, connectionId);
      if (removed.error) return { data: null, error: removed.error as Error };

      return { data: { disconnected: connection.platform } as unknown as QueryRow, error: null };
    },

    sync: async (_q, _data, ctx) => {
      const { channelMetricsSyncService } = await import(
        '@/lib/business-os/channel-insights/ChannelMetricsSyncService'
      );
      const results = await channelMetricsSyncService.syncUser(ctx.userId);
      // A per-connection `error` is how this service reports failure; there is
      // no ok flag. Counting them separately keeps a partial sync honest rather
      // than reporting every account refreshed.
      const failed = results.filter((r) => r.error);

      return {
        data: {
          synced: results.length - failed.length,
          failed: failed.length,
        } as unknown as QueryRow,
        error: null,
      };
    },
  },

  pipeline_stages: {
    // `position` defaults to the end: a new stage belongs after the ones that
    // exist unless somebody says otherwise, and defaulting it to 0 would put
    // every new stage at the front of the funnel.
    create: async (_q, data, ctx) => {
      const { crmPipelineStagesRepository } = await import(
        '@/lib/repositories/CRMPipelineStagesRepository'
      );

      const label = String(data.stage_label ?? '').trim();

      // `vertical` is NOT NULL with no default, and nothing was setting it — so
      // this action could never have inserted a row. It is a property of the
      // business, not of the stage, so it comes from the profile rather than
      // from the user being asked a question they would find baffling.
      const { data: profile } = await supabaseServer
        .from('business_profiles')
        .select('vertical')
        .eq('user_id', ctx.userId)
        .maybeSingle();

      const existing = await crmPipelineStagesRepository.list(ctx.userId);
      const position =
        typeof data.position === 'number'
          ? data.position
          : (existing.data?.length ?? 0);

      return crmPipelineStagesRepository.create({
        user_id: ctx.userId,
        vertical: (profile?.vertical as string) ?? 'other',
        // Derived from the label, because a key is a storage detail nobody says
        // out loud — and the label is what the user actually gave us.
        //
        // With a fallback, because the derivation is ASCII-only and this product
        // is used in Hebrew: "בדיקה זמנית" reduces to the EMPTY STRING, which is
        // not null so it inserts happily, and every Hebrew-named stage then
        // shares the same blank key. Found by running it in the language the
        // business actually speaks.
        stage_key: (data.stage_key as string) || deriveStageKey(label),
        stage_label: label,
        stage_type: (data.stage_type as string) || 'prospect',
        position,
      } as Parameters<typeof crmPipelineStagesRepository.create>[0]) as Promise<
        RepoResult<unknown>
      >;
    },
  },

  plan_subscriptions: {
    /*
     * Stop the remaining charges on a client's plan.
     *
     * `cancelPlan` is the reviewed path the payments screen uses; it cancels
     * the Stripe subscription or schedule and records the outcome.
     *
     * Its refund options are deliberately NOT passed through. `cancelPlan` can
     * return everything collected so far, and folding that into "cancel" would
     * let one sentence both stop a plan and move money out of the business.
     * Refunding stays its own decision, with its own capability and its own
     * confirmation.
     */
    cancel: async (q, data, ctx) => {
      const planId = requireTargetId(q);

      if (!process.env.STRIPE_SECRET_KEY) {
        return { data: null, error: new Error('Payments are not configured.') };
      }

      const [{ cancelPlan }, StripeModule] = await Promise.all([
        import('@/lib/payments/cancelPlan'),
        import('stripe'),
      ]);

      const Stripe = StripeModule.default;
      const result = await cancelPlan({
        planId,
        userId: ctx.userId,
        stripe: new Stripe(process.env.STRIPE_SECRET_KEY),
        reason: typeof data.reason === 'string' ? data.reason : undefined,
        /*
         * The code, when the chat managed to extract one.
         *
         * Validated against the list rather than trusted: this value comes from a
         * planner's JSON, and an invented code would be a new reason in every
         * report that groups them. An unrecognised one is dropped to null, which
         * reads as "unknown" — honest, and the state the column already allows
         * for rows that predate it.
         *
         * NOT required here, unlike the API routes. There is no person waiting to
         * answer a follow-up, and refusing to stop a plan the owner asked to stop
         * because the sentence did not name a reason would be the wrong trade.
         */
        reasonCode:
          typeof data.reason_code === 'string' &&
          (STOP_REASONS as readonly string[]).includes(data.reason_code)
            ? (data.reason_code as StopReason)
            : null,
      });

      if (!result.ok) {
        // `message` is the field this result carries — it holds the reason a
        // human can act on ("This payment plan could not be found"), and
        // reaching for `.error` would have discarded it for a generic string.
        return {
          data: null,
          error: new Error(result.message ?? 'The plan could not be cancelled'),
        };
      }

      return { data: result as unknown as Record<string, unknown>, error: null };
    },
  },

  business_profile: {
    /*
     * The ledger for a period, as data.
     *
     * Returns the summary and the row count rather than a file: this is the
     * EXTRACTION half, and what a caller does with it — attach it to an email,
     * quote the totals back in chat, hand it to a scheduled digest — is the
     * caller's decision. The file is one call away via `ledgerToCsv` /
     * `ledgerToWorkbook` on the same report.
     *
     * A read, so no confirmation and nothing written. The send that usually
     * follows is a separate `contacts.send`, which keeps its own gate.
     */
    export_ledger: async (_q, data, ctx) => {
      const { buildLedgerReport } = await import('@/lib/payments/ledgerService');
      const { resolveLedgerPeriod, isLedgerPeriodId, ledgerPeriodLabel } = await import(
        '@/lib/payments/ledgerPeriod'
      );

      /*
       * A named period, explicit dates, or neither.
       *
       * Neither means the current month — the same default the export modal
       * opens on, so "export the ledger" means the same thing in both places.
       */
      const named = isLedgerPeriodId(data.period) ? data.period : null;
      const bounds = named ? resolveLedgerPeriod(named) : null;
      const fallback = resolveLedgerPeriod('this_month')!;

      const from = (data.from as string) || bounds?.from || fallback.from;
      const to = (data.to as string) || bounds?.to || fallback.to;

      // Absent means the modal's default, not "off" — a caller that says
      // nothing about refunds wants the refunds.
      const flag = (value: unknown, fallbackValue: boolean): boolean =>
        value === undefined || value === null ? fallbackValue : value === true || value === 'true';

      const report = await buildLedgerReport({
        userId: ctx.userId,
        from,
        to,
        options: {
          includePayments: flag(data.include_payments, true),
          includeRefunds: flag(data.include_refunds, true),
          includeInvoices: flag(data.include_invoices, false),
          includeFees: flag(data.include_fees, true),
          includeTax: flag(data.include_tax, true),
          includeReferences: flag(data.include_references, true),
        },
      });

      /*
       * What to hand back.
       *
       * The summary alone answers "how did last quarter go". It does NOT answer
       * "send my accountant the ledger", which needs the actual thing — so the
       * caller can ask for the rows, or for the rendered file, and the kernel
       * composes from there. Both are off by default: a ledger with thousands
       * of rows should not be inlined into every response that merely wanted a
       * total.
       */
      const wantRows = data.include_rows === true || data.include_rows === 'true';
      const wantFile = data.include_file === true || data.include_file === 'true';
      const format = (data.format as string) === 'csv' ? 'csv' : 'xlsx';

      // Enough for any real period; a bound so one call cannot return a table.
      const ROW_CAP = 500;

      let file: Record<string, unknown> | undefined;
      if (wantFile) {
        const { ledgerToCsv, ledgerToWorkbook, ledgerFilename } = await import(
          '@/lib/payments/ledgerService'
        );

        /*
         * base64, because that is what an attachment takes.
         *
         * `performEmail` accepts a base64 string for `content`, so the output of
         * this capability drops straight into the attachments of a send with no
         * conversion in between — which is the whole point of returning a file
         * rather than a download URL nothing on the server could fetch.
         */
        const content =
          format === 'csv'
            ? Buffer.from(ledgerToCsv(report), 'utf8').toString('base64')
            : (await ledgerToWorkbook(report)).toString('base64');

        file = {
          filename: ledgerFilename(report, format),
          contentType:
            format === 'csv'
              ? 'text/csv'
              : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          content,
          bytes: Buffer.from(content, 'base64').length,
        };
      }

      return {
        data: {
          period: ledgerPeriodLabel({ from, to }),
          from,
          to,
          format,
          rows: report.rows.length,
          invoices: report.invoiceRows.length,
          // Per currency, because summing two currencies invents a number.
          summary: report.summary,
          ...(wantRows
            ? {
                items: report.rows.slice(0, ROW_CAP),
                items_truncated: report.rows.length > ROW_CAP,
              }
            : {}),
          ...(file ? { file } : {}),
        },
        error: null,
      };
    },

    // "Change Tuesday to 9-2 only." One day replaced, the rest of the week
    // untouched — see AvailabilityService for why the map is never handed to a
    // planner to author.
    set_availability: async (_q, data, ctx) => {
      const { setDayAvailability } = await import('@/lib/services/AvailabilityService');

      const result = await setDayAvailability({
        userId: ctx.userId,
        day: data.day,
        start: data.start,
        end: data.end,
      });

      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    clear_availability: async (_q, data, ctx) => {
      const { setDayAvailability } = await import('@/lib/services/AvailabilityService');

      const result = await setDayAvailability({
        userId: ctx.userId,
        day: data.day,
        clear: true,
      });

      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    /*
     * What is still free on a day. Reads only.
     *
     * Two decisions live here rather than in the arithmetic, because both are
     * about THIS question rather than about time:
     *
     * 1. Only `confirmed` bookings occupy the day. A cancelled slot is free
     *    again — counting it was the original bug's cousin, since the chat had
     *    been listing cancelled bookings as if they answered "am I busy".
     *    Completed ones are excluded for the same reason a past appointment
     *    does not block a future hour; on a past date the answer is history
     *    either way.
     * 2. The service is optional. Without one the honest answer is an amount of
     *    time; with one it is a count of appointments, because a duration is
     *    what turns free minutes into slots.
     */
    open_time: async (_q, data, ctx) => {
      const { computeOpenTime } = await import('@/lib/scheduling/openTime');

      /*
       * A date parameter takes the SAME form as a date anywhere else.
       *
       * This accepted only a literal YYYY-MM-DD, while the planner — correctly,
       * following the grammar it is taught everywhere else — sends
       * {"$date":"wednesday"} or {"$date":"tomorrow"}. String() turned that into
       * "[object Object]" and the user was told "'[object Object]' is not a
       * date", so a well-formed plan failed at the last step.
       *
       * Resolving through `resolveDateExpr` also means "tomorrow" and "wednesday"
       * are worked out server-side against the business's own timezone, which is
       * the whole reason anchors exist.
       */
      const raw = data.date;
      const date = isDateExpr(raw)
        ? resolveDateExpr(raw, ctx.timezone, 'date').slice(0, 10)
        : String(raw ?? '').slice(0, 10);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return {
          data: null,
          error: new Error(
            `I could not read '${String(raw)}' as a day. Try "tomorrow", "Wednesday", or a date.`
          ),
        };
      }

      const { data: profile, error: profileError } = await supabaseServer
        .from('business_profiles')
        .select('scheduling_availability')
        .eq('user_id', ctx.userId)
        .maybeSingle();

      if (profileError) return { data: null, error: profileError as Error };

      // A named service sets the appointment length; without one we report time
      // rather than slots.
      let durationMinutes: number | undefined;
      if (data.service) {
        const { data: services } = await supabaseServer
          .from('scheduling_services')
          .select('name, duration_minutes')
          .eq('user_id', ctx.userId)
          .ilike('name', `%${String(data.service)}%`)
          .limit(1);

        durationMinutes = services?.[0]?.duration_minutes ?? undefined;
      }

      /*
       * A generous window either side of the day, then filtered precisely by the
       * computation in the business's own zone. Querying the exact day in UTC
       * would drop an early booking for a business east of it and include one
       * that belongs to the neighbouring day for a business west.
       */
      const { data: bookings, error: bookingsError } = await supabaseServer
        .from('scheduling_bookings')
        .select('start_time, end_time')
        .eq('user_id', ctx.userId)
        .eq('status', 'confirmed')
        .gte('start_time', `${date}T00:00:00Z`)
        .lt('start_time', `${date}T23:59:59Z`);

      if (bookingsError) return { data: null, error: bookingsError as Error };

      /*
       * The closed days for that one date. Unreadable leaves it empty, which
       * answers from the weekly hours — what this did before the table was read
       * by anything.
       */
      const { schedulingTimeOffRepository } = await import('@/lib/repositories/SchedulingTimeOffRepository');
      const timeOffResult = await schedulingTimeOffRepository.list(ctx.userId, { from: date, to: date });

      const result = computeOpenTime({
        availability: profile?.scheduling_availability,
        date,
        timeZone: ctx.timezone ?? 'UTC',
        timeOff: timeOffResult.data ?? [],
        bookings: (bookings ?? []).map((b) => ({
          start: b.start_time as string,
          end: (b.end_time as string | null) ?? null,
        })),
        durationMinutes,
      });

      return { data: result as unknown as QueryRow, error: null };
    },
  },

  activities: {
    // A pure data write: nothing leaves the building, so it can be declared
    // straight against the repository. `activity_date` defaults to now because
    // "log that I called Moshe" is almost always about what just happened.
    create: async (_q, data, ctx) => {
      /*
       * ───────────────────────────────────────────────────────────────────────
       * WHO WROTE THIS — THE CHAT OR AN AGENT. They are not the same author.
       *
       * Both reach this one function, and it used to stamp every row `chat` /
       * `auto_logged: false`, whose comment read "written by a person in
       * conversation". That is true of the chat and false of an agent: the
       * receptionist files `reply_needs_owner` and `reply_drafted` rows while
       * nobody is at the keyboard, and each one was recorded as something the
       * owner had typed.
       *
       * The cost is not cosmetic. `auto_logged` is what the contact timeline
       * uses to separate what a person did from what the system inferred, and
       * `source_capability` is the only field saying where a row came from —
       * so a card built from these could not tell the owner that an agent
       * found it, which is the single most reassuring thing it can say.
       *
       * Measured on the live account, 2026-11-10: every `chat` row in
       * `crm_activities` — both of them — was written by the receptionist.
       * The chat has never written one.
       *
       * `kernel` is the consumer the plugin executor passes (see
       * `business-os-plugin-executor.ts`), and it is the agent path: the chat
       * passes `chat`, detectors pass `detector`. Anything that is not the
       * kernel keeps exactly the behaviour it had.
       * ───────────────────────────────────────────────────────────────────────
       */
      const writtenByAnAgent = ctx.consumer === 'kernel';

      /*
       * THE CLIENT'S OWN MESSAGE, CLEANED ONCE, HERE (ClickUp 1gaepaw148e).
       *
       * The receptionist hands over the raw body it fetched. Trimmed of the
       * quoted thread and signature and capped, for every provider alike; an
       * empty body or an unresolved template becomes NULL rather than a blank
       * the card would show as a message. Only touched when supplied.
       */
      const written: Record<string, unknown> = { ...data };
      if ('client_message' in written) {
        /* AGENT PATH ONLY (SA review). It is the client's own words as fetched
           from the mailbox; a note typed in chat is not that, so the chat may
           read the field but never set it. */
        if (writtenByAnAgent) {
          written.client_message = cleanClientMessage(written.client_message);
        } else {
          delete written.client_message;
        }
      }

      return crmActivityRepository.create({
        user_id: ctx.userId,
        activity_type: 'note',
        activity_date: new Date().toISOString(),
        // What the contact's timeline uses to separate what a PERSON did from
        // what the system inferred on their behalf.
        auto_logged: writtenByAnAgent,
        source_capability: writtenByAnAgent ? 'agent' : 'chat',
        ...written,
      } as Parameters<typeof crmActivityRepository.create>[0]) as Promise<RepoResult<unknown>>;
    },
  },

  services: {
    create: async (_q, data, ctx) =>
      schedulingServiceRepository.create({
        user_id: ctx.userId,
        // NOT NULL columns the catalog does not expose. A service created from
        // chat starts as a draft: publishing it to the booking page is a
        // separate, deliberate act.
        status: 'draft',
        source: 'chat',
        ...data,
      } as unknown as Parameters<typeof schedulingServiceRepository.create>[0]) as Promise<
        RepoResult<unknown>
      >,

    update: async (q, data, ctx) =>
      schedulingServiceRepository.update(requireTargetId(q), ctx.userId, data) as Promise<
        RepoResult<unknown>
      >,

    deactivate: async (q, _data, ctx) =>
      schedulingServiceRepository.update(requireTargetId(q), ctx.userId, {
        is_active: false,
      }) as Promise<RepoResult<unknown>>,

    // Outright removal. `deactivate` is the reversible one and the usual verb;
    // past bookings keep their service_id, so deleting a service a client has
    // booked leaves those rows pointing at nothing.
    delete: async (q, _data, ctx) =>
      schedulingServiceRepository.delete(requireTargetId(q), ctx.userId) as Promise<
        RepoResult<unknown>
      >,

    // The repository's own publish, which refuses anything that is not a draft.
    // `create` starts services as drafts, so without this the chat could invent
    // a service and then have no way to open it for bookings.
    publish: async (q, _data, ctx) =>
      schedulingServiceRepository.publish(requireTargetId(q), ctx.userId) as Promise<
        RepoResult<unknown>
      >,
  },

  bookings: {

    /**
     * What is still refundable on this client's bookings.
     *
     * ───────────────────────────────────────────────────────────────────────
     * ONE FUNCTION, THREE READERS, NO DRIFT.
     *
     * `refundableBookingsFor` already answers this for the client's portal and
     * for the owner's refund dialog. The agent reading the same function is
     * the whole point: three different answers about the same money is how an
     * owner is told a booking was never paid for while the client is looking
     * at the receipt.
     *
     * A read on the mutate path, which looks odd and is correct: the plugin
     * executor routes only `find_` and `aggregate_` to the query side, and
     * this cannot be a table read — it is a join through `payment_invoices`
     * that BizQL has no way to express. `risk: 'read'`, `writesRow: false`,
     * and it touches nothing.
     * ───────────────────────────────────────────────────────────────────────
     */
    refundable: async (_q, data, ctx) => {
      const { refundableBookingsFor } = await import('@/lib/payments/refundableBookings');

      const contactId = typeof data?.contact_id === 'string' ? data.contact_id : '';
      if (!contactId) {
        return { data: null, error: new Error('refundable needs a contact_id') };
      }

      const all = await refundableBookingsFor({ userId: ctx.userId, contactId });

      /* Narrowed to one booking where the caller named one. The agent always
         does; the chat might reasonably ask about the whole client. */
      const bookingId = typeof data?.booking_id === 'string' ? data.booking_id : null;
      const bookings = bookingId ? all.filter(b => b.bookingId === bookingId) : all;

      /*
       * ───────────────────────────────────────────────────────────────────────
       * AND THE ONE CHARGE THE CLIENT NAMED, RESOLVED RATHER THAN SEARCHED.
       *
       * A booking paid in stages holds several charges and a refund comes out
       * of one. The client now says which on their request, and the first
       * attempt at using that told the agent to find the id among the
       * `paymentRows` below and treat THAT row's figure as its ceiling.
       *
       * It did not. On a live request it read the booking's own `refundable`,
       * $80, printed higher up the prompt with "never recommend more" beside
       * it, and wrote "$40, within the $80 still refundable" about a charge
       * that holds $40. The answer was right only because the client had asked
       * for exactly $40.
       *
       * So the search happens here. The prompt gets one number and one invoice
       * number, with nothing to choose between.
       *
       * Null when no charge was named, which is the ordinary case and means
       * the booking's own figure is the ceiling.
       * ───────────────────────────────────────────────────────────────────────
       */
      const chosenId = typeof data?.transaction_id === 'string' ? data.transaction_id : null;
      const chosen = chosenId
        ? bookings
            .flatMap(b => b.paymentRows ?? [])
            .find(p => p.transactionId === chosenId) ?? null
        : null;

      /*
       * `found: false` rather than an empty list with no explanation. The
       * model is being asked to decide something about money, and "we looked
       * and there is none" has to be distinguishable from "we did not look".
       */
      return { data: { found: bookings.length > 0, bookings, chosen }, error: null };
    },
    /*
     * Re-send the confirmation for a booking that already exists.
     *
     * `BookingEmailService.sendBookingConfirmation` does the work — the same
     * path the bookings screen uses — so the email a client receives on a
     * resend is byte-for-byte the one they were sent originally.
     */
    resend_confirmation: async (q, _data, ctx) => {
      const bookingId = requireTargetId(q);
      const { BookingEmailService } = await import('@/lib/services/BookingEmailService');

      /*
       * S-21 (Learning Loop Phase A 5b, SA CR5b-1: `booking_confirmation`, an
       * `owner_only` job). The booking is read user-scoped BEFORE the gate (SA
       * SR-12): a foreign id is `access_denied` and neither the gate nor the
       * transport is reached. The gate records the resend (owner or agent) and
       * refuses nothing, so an agent's resend goes out as today, and the
       * standing meeting reminder is neither blocked nor closed. No supersede.
       */
      const { data: owned } = await schedulingBookingRepository.findById(bookingId, ctx.userId);
      if (!owned) return { data: null, error: new Error('access_denied') };

      const { preSendGate, mayProceed, refusalReason } = await import('@/lib/business-os/jobs/preSendGate');
      const gate = await preSendGate({
        userId: ctx.userId,
        jobId: 'booking_confirmation',
        entity: { type: 'booking', id: bookingId },
        contactId: owned.contact_id ?? null,
        sender: await senderForRun(ctx),
        origin: { action: 'bookings.resend_confirmation', ...(ctx.agentId ? { agentId: ctx.agentId } : {}) },
      });
      if (!mayProceed(gate)) {
        /* A decision, not an error (A2-R3). */
        return { data: { bookingId, sent: false, skipped: true, reason: refusalReason(gate) }, error: null };
      }

      const result = await BookingEmailService.sendBookingConfirmation(bookingId, ctx.userId, {
        // A resend is about the appointment, not a fresh request for money.
        skipInvoice: true,
      });


      /*
       * `sent`, not `success` — and this was not merely a type error.
       *
       * `EmailResult` has no `success` field, so `!result?.success` was ALWAYS
       * true: every resend reported "the confirmation could not be sent" to the
       * user, including the ones that had just gone out. The only reason it was
       * never chased is that `next.config.js` ignores type errors at build time,
       * which is exactly the failure mode that argues for fixing them anyway.
       */
      if (!result?.sent) {
        return {
          data: null,
          error: new Error(result?.error || 'The confirmation could not be sent'),
        };
      }

      return { data: { bookingId, sent: true } as Record<string, unknown>, error: null };
    },


    // NOT the repository's `cancel`, which is only a status update.
    //
    // Cancelling from the chat used to call it directly, so the row said
    // cancelled while the appointment stayed in the owner's calendar and the
    // client was never told — a write that looked done and was not. The service
    // holds the whole sequence; the route uses the same one.
    cancel: async (q, data, ctx) => {
      const result = await cancelBooking({
        bookingId: requireTargetId(q),
        userId: ctx.userId,
        /* N-7 (Phase A 5b): the owner from chat, or the agent of the run. */
        sender: await senderForRun(ctx),
        reason: (data.cancellation_reason as string) ?? undefined,
      });

      // Unwrap to the booking row: the caller renders a row, and the extra
      // outcome flags are for the route's response, not the chat's.
      return { data: result.data?.booking ?? null, error: result.error };
    },

    complete: async (q, _data, ctx) => {
      const bookingId = requireTargetId(q);
      const result = (await schedulingBookingRepository.complete(bookingId, ctx.userId)) as RepoResult<unknown>;

      /*
       * A package session bills itself when it is held — the same wire the
       * owner's Complete button uses. Hung off that route alone, a session the
       * owner marked held FROM THE CHAT would be delivered and never invoiced.
       *
       * Only when the completion actually happened, and never fatal: the
       * meeting is recorded either way.
       */
      if (!result.error) {
        const { billSessionOnCompletion } = await import('@/lib/payments/billSessionOnCompletion');
        await billSessionOnCompletion(bookingId, ctx.userId);
      }

      return result;
    },

    // A no-show changes a status and nothing else — the slot was used up
    // either way, so there is no calendar event to remove and nobody to tell.
    // The route does exactly this, which is why it can go straight to the
    // repository while cancel and reschedule cannot.
    no_show: async (q, _data, ctx) =>
      schedulingBookingRepository.markNoShow(requireTargetId(q), ctx.userId) as Promise<
        RepoResult<unknown>
      >,

    // Moving an appointment: the calendar has to follow it and the client has
    // to be told the time changed. Changing start_time alone would leave the
    // old slot in the owner's calendar and the client arriving at the old hour.
    reschedule: async (q, data, ctx) => {
      const result = await rescheduleBooking({
        bookingId: requireTargetId(q),
        userId: ctx.userId,
        startTime: data.start_time as string,
        // Passed through as given: absent means "keep the same length", which
        // the service derives from the booking it loads anyway.
        endTime: data.end_time as string | undefined,
      });

      return { data: result.data?.booking ?? null, error: result.error };
    },

    // Refuses a booking that has been paid for, and takes its unpaid invoices
    // with it — an invoice left behind is an orphan that is still owed.
    delete: async (q, _data, ctx) => {
      const { deleteBooking } = await import('@/lib/services/BookingLifecycleService');
      const result = await deleteBooking({ bookingId: requireTargetId(q), userId: ctx.userId, sender: await senderForRun(ctx) });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    send_intake: async (q, _data, ctx) => {
      const { sendIntakeForm } = await import('@/lib/services/BookingLifecycleService');
      const result = await sendIntakeForm({ bookingId: requireTargetId(q), userId: ctx.userId, sender: await senderForRun(ctx) });
      return { data: result.data as unknown as QueryRow, error: result.error };
    },

    // Through the service, for the same reason as `cancel`: a booking row is
    // not an appointment until the slot has been checked, the calendar knows
    // about it and the client has been told.
    /**
     * ─────────────────────────────────────────────────────────────────────
     * THE HOUR IS OURS TO FIND, NOT THE PLANNER'S TO INVENT.
     *
     * `start_time` and `end_time` used to be required, which forced whoever
     * called this to produce a time. A model asked for one produces one: the
     * golden set measured a planner emitting the literal string
     * `"<start_time>"` into a date field, and that is the better outcome —
     * the worse one is a plausible hour chosen from nothing, on a write that
     * emails a client and raises an invoice.
     *
     * So the times are optional, and when they are absent THIS decides:
     * `bookableSlots` with the owner's policy, then `bestSlot` to choose the
     * one that strands the least of the diary. The same function the public
     * booking page uses, so the chat and the portal can never offer an hour
     * the other would refuse.
     *
     * A service that needs no hour — a course, a product, or a business that
     * keeps no diary at all — skips the search entirely and books with no
     * times, which `createBooking` has always supported: no overlap check, no
     * calendar check, and a booking that still carries the money, the intake
     * form and the client journey.
     *
     * An explicit time from the caller is honoured as given. Asking for four
     * o'clock and being booked at eleven because eleven is tidier would be
     * the agent overruling the person operating it.
     * ─────────────────────────────────────────────────────────────────────
     */
    create: async (_q, data, ctx) => {
      const serviceId = data.service_id as string;
      let startTime = data.start_time as string | undefined;
      let endTime = data.end_time as string | undefined;
      let chosenBecause: string | undefined;

      if (!startTime || !endTime) {
        const found = await findTheHour(ctx.userId, serviceId);
        startTime = found.start;
        endTime = found.end;
        chosenBecause = found.why;

        /*
         * A service that wants an hour and has none free in the horizon is
         * the one case this refuses outright. Booking it with no time would
         * quietly turn an appointment into a product, and the client would be
         * emailed a confirmation naming no day.
         */
        if (found.refusal) {
          return { data: null, error: new Error(found.refusal) };
        }
      }

      const result = await createBooking({
        userId: ctx.userId,
        serviceId,
        contactId: data.contact_id as string,
        startTime: startTime as string,
        endTime: endTime as string,
        timezone: ctx.timezone,
        notes: data.notes as string | undefined,
        // So a booking made from the chat is traceable to the chat.
        bookingSource: 'chat',
        /* N-7 (Phase A 5b): who is booking, for any intake request it sends. */
        sender: await senderForRun(ctx),
      });

      /*
       * ─────────────────────────────────────────────────────────────────
       * WHAT WAS BOOKED, IN THE LINE THE OWNER READS.
       *
       * The preview sentence is built BEFORE the write, from what was asked
       * for — so it can name the client and the service and cannot possibly
       * name the hour, because nothing had chosen one yet. The owner was
       * told "Done — book appointment" about an appointment whose time they
       * had never seen.
       *
       * That matters more here than anywhere else in the chat: there is no
       * confirmation step, so this sentence is the ONLY moment between an
       * hour being picked and a client being emailed about it. An agent that
       * chooses well and says nothing is indistinguishable from one that
       * chooses badly.
       *
       * `notice` is the existing convention for a handler adding something
       * the owner needs to know to that same line — see the note where it is
       * read. On the business's own clock, because the hour means nothing in
       * any other.
       * ─────────────────────────────────────────────────────────────────
       */
      const booking = result.data?.booking ?? null;

      if (!booking) return { data: null, error: result.error };

      const when = booking.start_time
        ? new Date(booking.start_time as string).toLocaleString(
            ctx.language === 'he' ? 'he-IL' : ctx.language === 'es' ? 'es-ES' : 'en-GB',
            {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              hour: '2-digit',
              minute: '2-digit',
              timeZone: ctx.timezone,
            }
          )
        : null;

      return {
        data: {
          ...booking,
          ...(chosenBecause ? { chosen_because: chosenBecause } : {}),
          /* No hour is a fact about the service, not a gap in the answer: a
             course or a product is booked without one, and saying so is what
             stops the owner looking for a time that was never meant to exist. */
          notice: when
            ? `${when}${chosenBecause ? ` — ${chosenBecause}` : ''}`
            : 'no appointment time — this service is not scheduled',
        },
        error: result.error,
      };
    },
  },
};

/**
 * Translate catalog field names to column names, rejecting anything not
 * declared writable.
 *
 * This is the check that stops a plan setting `stage` on an entity where it is
 * read-only, or writing to a column the catalog never exposed.
 */
function mapWritableData(
  entity: ResolvedEntity,
  data: Record<string, unknown> | undefined,
  timezone: string | undefined
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(data ?? {})) {
    const field = entity.fields[key];

    if (!field) {
      throw new BizQLValidationError([
        `unknown field '${entity.key}.${key}'. ` +
          `Writable: ${Object.keys(entity.fields)
            .filter((f) => entity.fields[f].writable)
            .join(', ')}.`,
      ]);
    }
    if (!field.writable) {
      throw new BizQLValidationError([`field '${entity.key}.${key}' is not writable.`]);
    }

    mapped[field.column] = resolveWriteValue(entity, field, value, timezone);
  }

  return mapped;
}

/**
 * Turn a plan-level value into something a repository can actually store.
 *
 * Reads went through the compiler, which resolves `{"$date":"tomorrow"}` against
 * the user's timezone. Writes did not, so the object was handed to the repository
 * verbatim: EVERY write carrying a relative date — "add a task to call Moshe
 * tomorrow", the single most ordinary thing to ask a task manager — was writing
 * an object into a timestamp column.
 *
 * The unknown-object case throws rather than stringifying. `[object Object]` in a
 * user's data is worse than a failed write, and it is what stringifying quietly
 * produces.
 */
/**
 * The value as a phone number, or null when it cannot be one.
 *
 * Permissive by design — see the note at the call site. `+`, spaces, dashes,
 * dots and brackets are formatting and are ignored; what must survive is seven
 * digits. A leading minus is not formatting: it is the signature of a
 * spreadsheet having done arithmetic on something that was never a sum.
 */
function usablePhoneOrNull(value: unknown): string | null {
  /* Only a string or a number can be a phone. A boolean, a symbol or anything
     else in a phone column is junk by construction, and `String()`-ing it would
     manufacture a plausible-looking one. */
  if (typeof value !== 'string' && typeof value !== 'number') return null;

  const text = String(value).trim();
  if (text === '') return null;

  /* Arithmetic, not a phone. `-7475` is what a sheet returns for a dash-
     separated number it decided to evaluate. */
  if (text.startsWith('-')) return null;

  const digits = text.replace(/\D/g, '');
  if (digits.length < 7) return null;

  return text;
}

function resolveWriteValue(
  entity: ResolvedEntity,
  field: ResolvedField,
  value: unknown,
  timezone: string | undefined
): unknown {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A PHONE COLUMN DOES NOT TAKE A NUMBER THAT CANNOT BE A PHONE.
   *
   * Measured on a live import, 2026-11-05: of 39 contacts filed from a
   * spreadsheet, THIRTY-ONE carried a phone like `-7475`, `-10022`, `-4022`.
   * Negative integers. They went from the cell, through the importer's
   * mapping, into the CRM unexamined, because nothing between the sheet and
   * the column ever asked whether the value could be a telephone number.
   *
   * Whatever produced them in the sheet — a dash-separated number the
   * spreadsheet evaluated as subtraction is the likeliest — is the owner's
   * data to fix. What is ours is that we wrote it down and showed it to them
   * as a client's phone number.
   *
   * The rule is deterministic and deliberately permissive, because the world's
   * phone formats are not ours to police: keep a leading `+`, ignore spaces,
   * dashes, dots and brackets, and require at least seven digits. Anything
   * else becomes NULL — the honest record of "we were not given a usable
   * number" — rather than junk that looks like one.
   *
   * NULL rather than a refusal on purpose. An unusable phone must not cost the
   * owner the contact: the name and the email are the valuable part, and an
   * import that threw away whole rows over a malformed phone would be the
   * worse failure.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * `field.column` is the physical column, which is the thing actually being
   * written. `undefined` is excluded deliberately and is NOT the same as null
   * here: it means the caller did not mention the field, and turning it into a
   * NULL would erase a phone the owner already had on every update that did not
   * happen to include one.
   */
  if (
    field.column === 'phone' &&
    value !== null &&
    value !== undefined &&
    typeof value !== 'object'
  ) {
    return usablePhoneOrNull(value);
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AN ADDRESS IS STORED WITHOUT THE SPACE SOMEBODY LEFT ROUND IT.
   *
   * Same shape of fault as the phone rule above, from the same source — a
   * spreadsheet cell. Measured on a live import, 2026-11-23: a cell held
   * `eomer3@walla.co.il ` with a trailing space. It was written down exactly
   * like that, and the importer's own dedupe then asked for
   * `email eq "eomer3@walla.co.il "`, found nothing, and filed a SECOND
   * contact for a client who was already there. The lookup could never match,
   * so every later run would have filed another.
   *
   * Trim only. `CRMContactRepository` lowercases when it MATCHES addresses and
   * that is right for a comparison, but this value is the one shown to the
   * owner and used to write to the client — rewriting its case in the name of
   * matching it would be a bigger fault than the one being fixed.
   *
   * The reading half of this rule lives in `resolveValue` in `../compiler.ts`.
   * Both seams or neither: trimming only what is written leaves the lookup
   * asking for a value that is no longer stored anywhere.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (field.column === 'email' && typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }

  if (value === null || typeof value !== 'object') return value;

  if (isDateExpr(value)) {
    const resolved = resolveDateExpr(value, timezone ?? 'UTC');
    // A date-only column must not be given a full timestamp.
    return field.type === 'date' ? resolved.slice(0, 10) : resolved;
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AN ARRAY, FOR A COLUMN THE CATALOGUE DECLARES AS ONE.
   *
   * `contacts.tags` is `type: 'string[]'` and is listed among the writable
   * fields of `create_contacts`. The compiler had no case for it, so every
   * write carrying tags was refused — a field the catalogue advertises as
   * writable that could not actually be written.
   *
   * It failed invisibly, which is why it survived. The spreadsheet importer
   * tags every contact it files, its scatter sets `continueOnError` so one bad
   * row cannot abort the import, and the run therefore reported COMPLETED
   * after failing on all 171 rows. The owner saw a healthy agent, a sensible
   * duration, and an empty CRM.
   *
   * Guarded two ways rather than accepting any array. The column type has to
   * say so — an array into a `string` or `money` column is still a mistake —
   * and every element has to be a scalar, because an array of objects is the
   * same `[object Object]` hazard the throw below exists to prevent, one level
   * down.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (Array.isArray(value) && field.type === 'string[]') {
    const bad = value.find(item => item !== null && typeof item === 'object');
    if (bad === undefined) {
      return value.map(item => (item === null ? item : String(item)));
    }
  }

  throw new BizQLValidationError([
    `'${entity.key}.${field.key}' was given a value the compiler cannot store ` +
      `(${JSON.stringify(value).slice(0, 60)}). Give a literal, or {"$date":"…"} ` +
      `for a relative date.`,
  ]);
}

/**
 * Refuse a write whose foreign key points at a row the caller does not own.
 *
 * THIS IS A TENANT BOUNDARY, and a different one from every other check here.
 *
 * `user_id` scoping protects the row being WRITTEN. It says nothing about the row
 * that row POINTS AT. Before `contact_id` became writable this could not arise;
 * now a plan carrying someone else's contact uuid — copied from a shared link, a
 * pasted id, a model that hallucinated a plausible one — would create an invoice
 * in this account referencing a stranger's contact. Nothing would leak on the
 * way in, but the row is corrupt and the FK becomes a probe: create, then read
 * back the embedded relation.
 *
 * So every writable FK declares what it references (enforced at catalog build)
 * and every write verifies ownership through the same compiler that scopes reads.
 * Verification is by SELECT rather than by trusting the plan, because the plan is
 * the untrusted input.
 */
async function assertReferencesOwned(
  entity: ResolvedEntity,
  data: Record<string, unknown>,
  ctx: QueryContext
): Promise<void> {
  for (const field of Object.values(entity.fields)) {
    if (!field.references) continue;

    const value = data[field.column];
    if (value === undefined || value === null || value === '') continue;

    if (typeof value !== 'string') {
      throw new BizQLValidationError([
        `'${entity.key}.${field.key}' must be a row id, got ${typeof value}.`,
      ]);
    }

    const target = CATALOG.entities[field.references];
    if (!target) continue;

    const found = await compileAndRunFind(
      supabaseServer,
      { op: 'find', entity: field.references, where: [{ field: 'id', op: 'eq', value }], limit: 1 },
      ctx
    );

    if (found.rows.length === 0) {
      throw new BizQLValidationError([
        `'${entity.key}.${field.key}' references a ${field.references} row that does ` +
          `not exist in this account. Find the ${field.references} first and use the ` +
          `id from that result — never a guessed or remembered id.`,
      ]);
    }
  }
}

/**
 * Did this value come from the user's own words?
 *
 * Every significant token of the value must appear somewhere in the request.
 * Token-wise rather than substring so that reordering and light rephrasing still
 * pass, while outright invention does not: "משימה חדשה" shares "משימה" with
 * "הוסף משימה למשה" but not "חדשה", so it fails — correctly.
 *
 * Deliberately no stemming, no synonyms, no per-language anything. This asks one
 * question — were these words present? — and a wrong answer costs a clarifying
 * question, never a fabricated record.
 */
export function isGroundedIn(value: string, utterance: string): boolean {
  const normalise = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const haystack = normalise(utterance);
  if (!haystack) return true; // No request to check against — do not block.

  const tokens = normalise(value)
    .split(' ')
    .filter((token) => token.length > 1);

  if (tokens.length === 0) return true;

  if (!tokens.every((token) => haystack.includes(token))) return false;

  // Grounded, but is it CONTENT or just an echo of the request?
  //
  // A task was created titled "הוסף משימה למשה משה" — the whole utterance,
  // command verb included. Every word was genuinely present, so the check above
  // passed it, and the user got a task whose title was their own instruction.
  //
  // The discriminator needs no language knowledge: a request to create something
  // always says more than the thing itself — "add", "create", "הוסף". So if the
  // value swallows every word of the request, nothing was extracted from it.
  const requestTokens = new Set(haystack.split(' ').filter((token) => token.length > 1));
  const valueTokens = new Set(tokens);

  return [...requestTokens].some((token) => !valueTokens.has(token));
}


/**
 * Confirmation text for an action carrying PARAMETERS rather than column values.
 *
 * `describe` renders each key by looking it up in `entity.fields` and drops
 * anything it cannot find — which is every parameter. So the card for "change
 * Tuesday to 9-2" read simply "set working hours": the user was asked to approve
 * a change without being shown WHICH DAY or WHAT HOURS, which is approving
 * blind, and is the exact failure `describe` was written to prevent.
 *
 * Parameters have no catalog labels, so the key is shown as written. That is
 * honest and readable — "day: Tuesday · start: 09:00 · end: 14:00" — and better
 * than a translated label that does not exist.
 */
function describeParams(
  entity: ResolvedEntity,
  query: MutateQuery,
  data: Record<string, unknown>,
  language: string
): string {
  const action = entity.actions?.[query.action];
  const label =
    action?.labels[language as 'en'] ?? action?.labels.en ?? `${query.action} ${entity.key}`;

  const parts = Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}: ${String(value)}`);

  return parts.length > 0 ? `${label} — ${parts.join(' · ')}` : label;
}

/** Short description of what a write will do, for the confirmation card. */
function describe(
  entity: ResolvedEntity,
  query: MutateQuery,
  data: Record<string, unknown>,
  language: string,
  names: { target?: string; references?: Record<string, string> } = {},
  timezone?: string
): string {
  const action = entity.actions?.[query.action];
  const label =
    action?.labels[language as 'en'] ?? action?.labels.en ?? `${query.action} ${entity.key}`;

  // VALUES, not field names.
  //
  // This string is the confirmation card — the last thing between a plan and the
  // user's real data. It read "add service (service_name, duration_minutes,
  // price)", which tells the user what KIND of thing is about to happen and
  // nothing about what will actually be written. Approving that is approving
  // blind, and it is the only backstop against a planner that fills a required
  // field with something plausible rather than something the user said.
  //
  // Labels come from the catalog in the user's language, and values through the
  // same formatter the result list uses, so a price reads "₪400.00" and a date
  // reads as a date — matching what they will see afterwards.
  const parts = Object.entries(data)
    .map(([column, value]) => {
      const field = Object.values(entity.fields).find((f) => f.column === column);
      if (!field) return null;

      const fieldLabel = field.labels[language as 'en'] ?? field.labels.en;

      /*
       * An enum shows its LABEL, not the value stored in the column.
       *
       * The catalog already carries these — the result card renders
       * "עדיפות: בינונית" from the same table — but this preview printed the raw
       * value, so a Hebrew conversation ended on "עדיפות: high" and
       * "סטטוס: completed". The one English word in the sentence was the word
       * saying what had just been done to the user's data.
       *
       * Falls back to the stored value: a value with no label is better shown
       * as itself than hidden.
       */
      const enumLabel =
        typeof value === 'string'
          ? (field.enumLabels?.[value]?.[language as 'en'] ?? field.enumLabels?.[value]?.en)
          : undefined;

      // A resolved reference shows the row's NAME. "contact: 36c2ab05-…" is not
      // something a user can check, which makes approving it meaningless.
      const shown =
        names.references?.[field.key] ??
        enumLabel ??
        formatForPreview(value, field.format, language, timezone);

      return `${fieldLabel}: ${shown}`;
    })
    .filter((part): part is string => part !== null);

  // An update or a delete carries little or no data, so without the target's
  // name the card read just "mark as paid" — which invoice? The one thing the
  // user most needs to check was the one thing missing.
  const head = names.target ? `${label}: ${names.target}` : label;

  return parts.length > 0 ? `${head} — ${parts.join(' · ')}` : head;
}

/**
 * Format one value for the confirmation card.
 *
 * Deliberately small and local rather than reusing the renderer: that one is
 * built around a fetched row and its currency column, and a write's data is not
 * a row yet. Getting a wrong currency symbol onto an approval card would be a
 * worse bug than a plain number.
 */
/**
 * One readable line for a structured value.
 *
 * Deliberately shallow and deliberately generic. It is a summary for a human
 * about to approve something, not a serialiser: two levels, values only for
 * arrays of objects, and a `percent` key rendered with its sign because a bare
 * "30" beside a stage name is ambiguous in the one way that matters.
 */
function summariseStructured(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(summariseStructured).join(', ');
  }

  if (value === null || typeof value !== 'object') {
    return String(value ?? '');
  }

  return Object.entries(value as Record<string, unknown>)
    .map(([key, inner]) => {
      // The discriminator names the shape; the label names the stage. Neither
      // reads better with its key printed in front of it.
      if (key === 'kind' || key === 'label') return String(inner);
      if (/percent$/i.test(key)) return `${inner}%`;
      if (inner !== null && typeof inner === 'object') return summariseStructured(inner);

      return `${key} ${String(inner)}`;
    })
    .filter(Boolean)
    .join(' ');
}

function formatForPreview(
  value: unknown,
  format: string | undefined,
  language: string,
  timezone: string | undefined
): string {
  if (value === null || value === undefined || value === '') return '—';

  /*
   * A STRUCTURED value, summarised rather than hidden.
   *
   * Date expressions are resolved before this point, so an object here is a
   * field that genuinely holds a structure — today that is a quote's payment
   * shape, and it is precisely the part of a dictated quote the owner most
   * needs to check: "אופן התשלום: …" tells them nothing, and the difference
   * between three stages and one payment is the difference between two
   * agreements.
   *
   * Summarised generically, by shape rather than by which field it is: no
   * knowledge of proposals lives here, and a new structured field renders
   * legibly the day it is declared.
   */
  if (typeof value === 'object') return summariseStructured(value);

  if (format === 'date' || format === 'datetime') {
    const date = new Date(String(value));
    if (!Number.isNaN(date.getTime())) {
      try {
        /*
         * In the BUSINESS's timezone, not the server's.
         *
         * A date field is stored as the instant of midnight where the business
         * is — "30 October" in Asia/Jerusalem is 2026-10-29T21:00:00Z. Formatted
         * with no timeZone this runs in the server's zone, which on Vercel is
         * UTC, so the confirmation said "29 באוק׳" for a task the dialog then
         * showed as the 30th. The value written was right the whole time; only
         * the sentence describing it was wrong, which is worse than it sounds —
         * this string is the last thing the user reads before approving.
         */
        return new Intl.DateTimeFormat(language || 'en', {
          dateStyle: 'medium',
          ...(format === 'datetime' ? { timeStyle: 'short' } : {}),
          ...(timezone ? { timeZone: timezone } : {}),
        }).format(date);
      } catch {
        return date.toISOString();
      }
    }
  }

  return String(value);
}

/**
 * Execute — or preview — a write.
 *
 * `dryRun` returns exactly what would happen without touching the database. The
 * confirmation flow depends on that being genuinely side-effect free, so no
 * handler is invoked on this path at all.
 */
export async function executeMutate(
  query: MutateQuery,
  ctx: QueryContext,
  options: {
    dryRun?: boolean;
    language?: string;
    /** Human name of the row being acted on, for the confirmation card. */
    targetName?: string;
    /** Field key → human name of each resolved reference, for the same reason. */
    referenceNames?: Record<string, string>;
    /**
     * What the user actually typed.
     *
     * Used to tell a supplied value from an invented one. Omit it and only blank
     * values are caught, which is the behaviour that let "add a task for Moshe"
     * create a task titled "new task".
     */
    utterance?: string;
  } = {}
): Promise<MutateResult> {
  const entity = CATALOG.entities[query.entity];
  if (!entity) {
    throw new BizQLValidationError([`unknown entity '${query.entity}'.`]);
  }

  const action = entity.actions?.[query.action];
  if (!action) {
    throw new BizQLValidationError([
      `'${query.entity}' has no action '${query.action}'. ` +
        `Available: ${Object.keys(entity.actions ?? {}).join(', ') || 'none'}.`,
    ]);
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AN AGENT MAY NOT MOVE MONEY.
   *
   * `transactions.refund` has always declared `requiresConfirmation: true`, and
   * its plugin definition says "Requires explicit confirmation". That flag is
   * read in exactly ONE place — the chat route, which parks the resolved write
   * in `ConfirmationStore` and replays it when the owner says yes.
   *
   * This path is the other one. `business-os-plugin-executor` calls us with
   * `consumer: 'kernel'`, and that value has only ever chosen how a CRM activity
   * is attributed (see `writtenByAnAgent` below). Nothing here read the flag. So
   * a committed `steps.json` with a refund step would have taken money out of a
   * business's Stripe balance on a cron, with nobody asked and no decision
   * recorded — while the declaration read like a guarantee.
   *
   * Nothing exploited it: the nine shipped automations' entire vocabulary is
   * `find_*`, `create_*`, `remind_*`, `invite_contacts`, `modify_email` and the
   * sheet range ops. The hole was unused, not absent, and the next person to
   * write an agent would reasonably have trusted the label.
   *
   * GATED ON `movesMoney`, NOT ON `requiresConfirmation`. That flag is also true
   * for every `risk: 'send'` action, and sending is what four live agents exist
   * to do. Refusing those to protect this one would break the mechanism to
   * secure it.
   *
   * Thrown, not skipped. A refund that silently does not happen is the worse
   * failure: the owner believes a client was repaid.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (action.movesMoney && ctx.consumer === 'kernel') {
    logger.warn(
      { userId: ctx.userId, entity: query.entity, action: query.action },
      'Refused: an automation tried to run an action that moves money'
    );
    throw new BizQLValidationError([
      `'${query.entity}.${query.action}' moves money and cannot be run by an automation. ` +
        'Money leaves this business only when a person asks for it: from the refund ' +
        'dialog, or by confirming it in chat.',
    ]);
  }

  const handler = HANDLERS[query.entity]?.[query.action];
  if (!handler) {
    // Declared in the catalog but not wired to a repository. Fail loudly: a
    // silent success here is the exact bug that made the old chat claim it had
    // sent emails it never sent.
    //
    // The message leads with what the USER needs to know and keeps the
    // developer's version after it. Previously it said only "declared but not
    // implemented yet", which is a statement about our dispatch table — true,
    // and of no use to someone who just asked to email a client.
    const label = action.labels.en ?? query.action;
    throw new BizQLValidationError([
      `I can't ${label} yet — that action is listed but not built. ` +
        `('${query.entity}.${query.action}' is declared but not implemented yet.)`,
    ]);
  }

  // Some actions carry PARAMETERS, not a row update.
  //
  // `mapWritableData` exists to stop a plan writing to a column the catalog
  // never exposed, and it rejects any key that is not a writable field. That is
  // exactly right for create/update — and wrong for send, whose payload is a
  // subject and a body that are not columns of anything. Routing send through it
  // would reject "email Ofir about the invoice" as an attempt to write an
  // unknown field.
  //
  // So a send's data is passed through as message content and validated on its
  // own terms below. Nothing is written to the row either way, which is what
  // makes the exemption safe rather than a hole.
  const takesParams = action.writesRow === false;
  const data = takesParams
    ? { ...(query.data ?? {}) }
    : mapWritableData(entity, query.data, ctx.timezone);

  if (takesParams) {
    // The required-field loop below resolves each name against `entity.fields`
    // and skips anything it cannot find — which is EVERY parameter, since they
    // are not columns. So a parameter action's required list was silently
    // unenforced: "change my hours" with no day was accepted here and blew up
    // in the handler, instead of asking which day.
    //
    // Checked against the raw data, which is where parameters live.
    const missing = (action.requiredFields ?? []).filter(
      (key) => String(data[key] ?? '').trim() === ''
    );
    if (missing.length > 0) {
      throw new MissingFieldsError(query.entity, query.action, missing);
    }
  }

  // A required field must be MEANINGFULLY present, not merely a key.
  //
  // Asked "add a new service" with no details, the planner filled in
  // {service_name: "", duration_minutes: 0} — every required key present, every
  // value a placeholder. The old `=== undefined` check passed it, and the user
  // would have got a nameless zero-minute service instead of being asked.
  //
  // A required number of 0 is treated as missing too: a service of zero minutes
  // is not a thing anyone asked for. Optional numerics are untouched, so a
  // genuine zero price still works.
  const missingFields: string[] = [];

  for (const required of action.requiredFields ?? []) {
    const field = entity.fields[required];
    if (!field) continue;

    const value = data[field.column];
    const blank =
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim() === '') ||
      (typeof value === 'number' && value === 0);

    // A blank is the easy case. The harder one is a value that LOOKS supplied.
    //
    // Asked "הוסף משימה למשה" ("add a task for Moshe"), the planner wrote
    // title: "משימה חדשה" — literally "new task". Non-empty, so the blank check
    // passed it, and a task nobody described got created. Checking for emptiness
    // catches a lazy model; it does not catch a confident one.
    //
    // So a required TEXT value must be traceable to what the user actually said.
    // Not a synonym table and not a language rule — just: if none of these words
    // appear in the request, the user did not supply them, whatever language they
    // were speaking. Numbers are excluded because "an hour and a half" is a real
    // way to say 90.
    //
    // AND SO ARE DATES AND TIMES, for a stronger version of the same reason.
    //
    // A datetime is not prose the model composed; it is what date resolution
    // produced from what the user said. "update start time to 11:00am" becomes
    // `2026-09-24T11:00:00.000Z`, whose tokens are 2026, 09, 24t11 — none of
    // which the user typed, and none of which they ever would. So the check
    // below said INVENTED for a value the user had supplied as clearly as it can
    // be supplied, and every required datetime was reported missing.
    //
    // That is worse than one bad answer: the fill loop then asks for the field,
    // the reply is parsed into another ISO string, and that one is ungrounded
    // too. Accumulating the reply into the utterance — the fix that stops this
    // loop for text — cannot help, because no phrasing of a time contains the
    // year. The same question comes back forever.
    //
    // Nothing is lost by exempting them. A date is either resolvable from what
    // the user said or it is not: `parseSpokenDate` returns null on anything
    // ambiguous, and an unresolvable date arrives here blank, which the check
    // above already catches.
    const isMoment = field.type === 'datetime' || field.format === 'date';

    /*
     * ───────────────────────────────────────────────────────────────────────
     * AND A RESOLVED REFERENCE, for exactly the reason the dates above are.
     *
     * `contact_id` is not prose the model composed either. The user said "Tal
     * Omer"; `resolveDescribedReferences` turned that into
     * `a683a1f6-8c0a-4f85-92a1-63b36830a55e`, and no uuid has ever appeared in
     * anything a person typed. So the check below called it INVENTED for a
     * value supplied as clearly as a name can be supplied.
     *
     * And then the same forever-loop the datetime note describes: the fill
     * loop asks which client, the reply resolves to another uuid, that one is
     * ungrounded too, and the question comes back unchanged.
     *
     * Measured on the golden set, 2026-11-24. "book Tal Omer for a deep tissue
     * massage" planned perfectly — one mutate, both references described by
     * name — resolved to two real ids, and was then reported as missing both
     * of them. It is the first write in the product whose REQUIRED fields are
     * references, which is why nothing had hit this: `tasks.create` requires
     * only a title, and every other create requires text.
     *
     * Nothing is lost by exempting them. A reference is either resolvable from
     * what the user said or it is not: resolution asks when several rows match
     * and reports nothing when none does, so an unresolvable one never reaches
     * here as a plausible value — it arrives blank, which the check above
     * already catches.
     * ───────────────────────────────────────────────────────────────────────
     */
    const isResolvedReference = Boolean(field.references);

    const invented =
      !blank &&
      !isMoment &&
      !isResolvedReference &&
      typeof value === 'string' &&
      options.utterance !== undefined &&
      !isGroundedIn(value, options.utterance);

    if (blank || invented) missingFields.push(required);
  }

  // ALL of them, not the first. Asking "what is the name?" and then, one turn
  // later, "and the duration?" is a worse conversation than asking once.
  if (missingFields.length > 0) {
    throw new MissingFieldsError(query.entity, query.action, missingFields);
  }

  // Runs BEFORE the dry-run branch: a preview that quietly accepts a foreign
  // reference, and only rejects it after the user confirms, would be a confirm
  // dialog for something that was never going to work.
  await assertReferencesOwned(entity, data, ctx);

  const preview = takesParams
    ? describeParams(entity, query, data, options.language ?? 'en')
    : describe(
        entity,
        query,
        data,
        options.language ?? 'en',
        { target: options.targetName, references: options.referenceNames },
        ctx.timezone
      );

  if (options.dryRun) {
    return { op: 'mutate', entity: query.entity, action: query.action, applied: false, preview };
  }

  const result = await handler(query, data, ctx);

  if (result.error) {
    logger.error(
      { err: result.error, entity: query.entity, action: query.action },
      'Write failed'
    );
    throw result.error;
  }

  logger.info(
    { userId: ctx.userId, entity: query.entity, action: query.action, consumer: ctx.consumer },
    'Write applied'
  );

  /*
   * A link the handler produced belongs in the line the user reads.
   *
   * The preview sentence is built BEFORE the write, from what was asked for —
   * which is right for approving one and useless for acting on the result. A
   * created landing page is only useful if you can open it, so a handler that
   * returns a `url` has it appended to the line the reply quotes.
   *
   * A convention rather than a grammar change: no other write returns one, and
   * the ones that do are saying "here is the thing you just made".
   */
  const produced = result.data as { url?: unknown; notice?: unknown } | null;
  const url = typeof produced?.url === 'string' ? produced.url : undefined;
  /*
   * And something the handler needs the owner to KNOW, by the same convention
   * (Layer 2 FR-14): the write succeeded, and part of what they expected to
   * happen did not. Today only the landing-page handler sets one, when website
   * AI is switched off and the page was created empty.
   */
  const notice = typeof produced?.notice === 'string' ? produced.notice : undefined;

  return {
    op: 'mutate',
    entity: query.entity,
    action: query.action,
    applied: true,
    row: (result.data as QueryRow) ?? undefined,
    preview: [preview, url, notice].filter(Boolean).join(' — '),
  };
}

/** Whether the catalog says this write must be confirmed before it runs. */
export function requiresConfirmation(query: MutateQuery): boolean {
  const action = CATALOG.entities[query.entity]?.actions?.[query.action];
  // Unknown actions default to requiring confirmation. Failing safe matters
  // more than convenience on a write path.
  if (!action) return true;
  return action.requiresConfirmation || action.risk === 'delete' || action.risk === 'send';
}

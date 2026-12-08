/**
 * The jobs a business has done for it, and the key each one is counted by.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE JOB, ONE ID, AND NO FOURTH LIST OF SENDERS (J-R1, SA ruling OQ-11 / R-2).
 *
 * The same piece of work was done by up to four kinds of sender: a chaser
 * (`OPERATIONAL_AUTOMATIONS`), an agent (`AUTOMATION_AGENTS`), the advisor's
 * dispatch (`TRIGGERABLE_PROCESSES`) and a Needs-you button. Each of those
 * registries already describes its own senders, so this module does NOT list
 * senders again. It holds the two facts no sender owns:
 *
 *   · the vocabulary: one `JobId` per job, written onto each existing entry as
 *     a required `jobId`, so "same job" is a comparison rather than a
 *     convention two finds have to agree on;
 *   · the key: what entity the job is counted on, and the least time between
 *     two automatic messages for the same job and entity (`JOB_KEYS`).
 *
 * The ORDER of senders and their windows are derived in `senderOrder.ts` from
 * fields that already exist (the owner's milestones, the agent's stop rule).
 * Nothing here says "chaser first, then agent".
 *
 * PURE DATA. No repository import, so the browser (the advisor card) and the
 * guards can read it, the same rule as `gaps/automations.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/jobs
 */

import type { OperationalAutomationId } from '@/lib/business-os/gaps/automations';
import { MIN_HOURS_BETWEEN_REMINDERS } from '@/lib/payments/overdueMilestones';

/**
 * Every job that contacts a client (the job matrix, requirement §6).
 *
 * Jobs that do not contact a client (assessing a refund request, importing
 * leads, marking a meeting complete) have no id: nothing can double-send them,
 * and the entries that do them carry `jobId: null` with a reason.
 */
export type JobId =
  | 'invoice_chase'
  | 'invoice_delivery'
  | 'quote_follow_up'
  | 'quote_first_send'
  | 'lead_enquiry'
  /* A stranger who wrote to the business by email and the receptionist filed
     (Learning Loop Phase A slice 5a, owner decision OQ-14). Only the owner may
     answer: no automatic sender may ever own it. */
  | 'email_enquiry'
  | 'client_rebook'
  | 'client_win_back'
  | 'abandoned_checkout'
  | 'booking_reminder'
  /* The confirmation of a booking, resent by the owner or a run (SA CR5b-1).
     A statement of the booking, never the reminder before the meeting. */
  | 'booking_confirmation'
  | 'intake_chase'
  /* A booking's FIRST intake request (SA CR5b-2). Asking is not chasing. */
  | 'intake_first_request'
  | 'client_reply'
  | 'client_message'
  | 'booking_cancel'
  | 'refund';

/** What a job is counted on. One message per job per one of these. */
export type JobEntityType = 'invoice' | 'proposal' | 'contact' | 'booking' | 'thread' | 'payment';

/**
 * The least time between two automatic messages for the same job and entity
 * (J-R3). Read by the gate's claim from slice 5; declared here so the number
 * has one home.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NEVER A NEW NUMBER WHERE AN OLD ONE EXISTS.
 *
 *   hours            the value, where its source is importable from a pure
 *                    module (`overdueMilestones`) or where the SA ruled it
 *                    (W-Q4: no constant existed, so it is declared here once
 *                    and named as the ruling).
 *   sender_constant  the constant lives inside a send module (a service that
 *                    imports the database), which this pure module may not
 *                    import. Named, not copied: the slice 5 gate is
 *                    server-side and resolves it from the module itself, so the
 *                    sender's own floor and the claim's floor cannot drift.
 *   once_per_entity  one message per entity, ever (the existing per-entity
 *                    rule of that sender).
 *   owner_only       no automatic sender is registered for this job, so there
 *                    is nobody to collide with. The gate RECORDS every send
 *                    (owner, agent, `system:`) and refuses none: no ownership
 *                    check, a zero interval, and a lost record does not stop
 *                    the send (S5a-D2, SA code review slice 5a).
 *   never_automatic  ONLY the owner may send it, ever. The gate refuses every
 *                    other sender, whoever it is (OQ-14: nothing is sent
 *                    automatically to a stranger who emailed in).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type JobInterval =
  | { kind: 'hours'; hours: number; source: string }
  | { kind: 'sender_constant'; constant: string; module: string }
  | { kind: 'once_per_entity' }
  | { kind: 'owner_only' }
  | { kind: 'never_automatic' };

export interface JobKey {
  entityType: JobEntityType;
  minInterval: JobInterval;
}

/** A week, in hours. W-Q4: rebook and win-back had their "last week" line only
    inside each agent's find JSON. Declared once here, as the SA ruled. */
const QUIET_CLIENT_FLOOR_HOURS = 7 * 24;

/** W-Q4: the intake chase had no constant either. A day, as ruled. */
const INTAKE_FLOOR_HOURS = 24;

export const JOB_KEYS: Readonly<Record<JobId, JobKey>> = {
  invoice_chase: {
    entityType: 'invoice',
    minInterval: {
      kind: 'hours',
      hours: MIN_HOURS_BETWEEN_REMINDERS,
      source: 'lib/payments/overdueMilestones.ts MIN_HOURS_BETWEEN_REMINDERS',
    },
  },
  invoice_delivery: { entityType: 'invoice', minInterval: { kind: 'owner_only' } },
  quote_follow_up: {
    entityType: 'proposal',
    minInterval: {
      kind: 'sender_constant',
      constant: 'QUOTE_REMINDER_COOLDOWN_DAYS',
      module: 'lib/services/ProposalSendService.ts',
    },
  },
  quote_first_send: { entityType: 'proposal', minInterval: { kind: 'owner_only' } },
  lead_enquiry: {
    entityType: 'contact',
    minInterval: {
      kind: 'sender_constant',
      constant: 'CHASE_AFTER_MS',
      module: 'lib/services/LeadResponseDispatchService.ts',
    },
  },
  /* OQ-14 (owner): the platform never writes first to somebody who emailed in.
     No registry entry carries this job, so `whoHandles` answers `owner`, and
     the gate refuses every sender that is not the owner. */
  email_enquiry: { entityType: 'contact', minInterval: { kind: 'never_automatic' } },
  client_rebook: {
    entityType: 'contact',
    minInterval: { kind: 'hours', hours: QUIET_CLIENT_FLOOR_HOURS, source: 'SA ruling W-Q4' },
  },
  client_win_back: {
    entityType: 'contact',
    minInterval: { kind: 'hours', hours: QUIET_CLIENT_FLOOR_HOURS, source: 'SA ruling W-Q4' },
  },
  /* Keyed on the contact where one exists, else on `email:<lowercased address>`
     (an abandoned checkout may have no contact row yet). */
  abandoned_checkout: {
    entityType: 'contact',
    minInterval: {
      kind: 'sender_constant',
      constant: 'ONE_PER_ADDRESS_DAYS',
      module: 'lib/scheduling/abandonedRecovery.ts',
    },
  },
  booking_reminder: { entityType: 'booking', minInterval: { kind: 'once_per_entity' } },
  /* SA CR5b-1: the confirmation of a booking, resent by the owner or a run.
     Recorded, refuses nothing, and never part of `booking_reminder`, so a
     resend can neither block nor close the standing meeting reminder. No job
     may be added to `booking_reminder` without SA. */
  booking_confirmation: { entityType: 'booking', minInterval: { kind: 'owner_only' } },
  intake_chase: {
    entityType: 'booking',
    minInterval: { kind: 'hours', hours: INTAKE_FLOOR_HOURS, source: 'SA ruling W-Q4' },
  },
  /* SA CR5b-2: the first intake request of a booking (no `intake_sent_at`
     yet), whoever sends it. Recorded, refuses nothing, and never a claim on
     `intake_chase`, so the day-before reminder still goes for a booking made
     for tomorrow. `sendIntakeFormRequest` picks the job from that fact. */
  intake_first_request: { entityType: 'booking', minInterval: { kind: 'owner_only' } },
  client_reply: { entityType: 'thread', minInterval: { kind: 'once_per_entity' } },
  client_message: { entityType: 'contact', minInterval: { kind: 'owner_only' } },
  booking_cancel: { entityType: 'booking', minInterval: { kind: 'owner_only' } },
  refund: { entityType: 'payment', minInterval: { kind: 'owner_only' } },
};

/** Every job id, in declaration order. */
export const JOB_IDS = Object.keys(JOB_KEYS) as JobId[];

export function isJobId(value: unknown): value is JobId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(JOB_KEYS, value);
}

/**
 * Who sent (or would send) a message, as the gate will record it (R-3, OQ-12).
 *
 * `chaser:<id>` an `OPERATIONAL_AUTOMATIONS` entry; `agent:<id>` an installed
 * catalogue agent; `advisor:<processId>` the advisor's dispatch; `owner` a
 * person pressing a button.
 */
export type SenderId =
  | `chaser:${OperationalAutomationId}`
  | `agent:${string}`
  | `advisor:${string}`
  | 'owner';

/**
 * The job each catalogue verb with `risk: 'send'` does.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS MAP IS HERE AND NOT ON THE CATALOGUE ACTION ITSELF.
 *
 * The owner's rule is "a jobId on the existing entry", and the catalogue
 * action is the existing entry. But every field of `SEMANTIC_CATALOG` that is
 * not a label goes into `CATALOG_VERSION` (`catalog/index.ts`
 * `computeVersion`), which the chat planner's tool schema, its plan cache and
 * a boundary snapshot all key on. A job id there would move the planner's
 * version for a fact the planner never reads. So the verb keeps its shape and
 * this map names its job, keyed by `<entity>.<verb>`.
 *
 * `from_agent`: the verb does whatever job the agent calling it does.
 * `contacts.invite` is a lead follow-up from `follow_up_new_enquiries`, a
 * rebook from `rebook_quiet_clients` and a win-back from
 * `win_back_quiet_clients`; the agent's own `jobId` says which.
 *
 * The J-R9 guard holds this map equal to the set of send verbs in the
 * catalogue, both ways, so a new send verb is a failing test until mapped.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const CATALOG_SEND_VERB_JOBS: Readonly<Record<string, JobId | 'from_agent'>> = {
  'contacts.send_portal_door': 'client_reply',
  'contacts.invite': 'from_agent',
  'contacts.send': 'client_message',
  'invoices.remind': 'invoice_chase',
  'invoices.send': 'invoice_delivery',
  'abandoned_bookings.remind': 'abandoned_checkout',
  'proposals.create_and_send': 'quote_first_send',
  'proposals.send': 'quote_first_send',
  'proposals.remind': 'quote_follow_up',
  'bookings.resend_confirmation': 'booking_confirmation',
  'bookings.send_intake': 'intake_chase',
};

/**
 * A send that no automatic sender of a job does and no person pressed for at
 * that moment: an invoice issued because the client accepted a quote, a stage
 * billed on its date, a quote's abandoned invoice re-sent by its own cron.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT IS A SENDER AT ALL (Learning Loop Phase A slice 5a).
 *
 * `sendInvoice` is the one shared function of the invoice-delivery job, so the
 * gate sits inside it with a required `sender` (OQ-12). Some of its callers are
 * neither the owner nor a registered chaser, agent or advisor process. They
 * pass a `system:` sender, so the gate still records what went out and why.
 * `invoice_delivery` is `owner_only`: there is no automatic owner to collide
 * with, so the gate refuses none of them, and nothing sent today stops.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type SystemSender =
  | 'system:proposal_accepted'
  | 'system:stage_billing'
  | 'system:abandoned_proposal_invoice'
  | 'system:legacy_invoice_chase'
  /* Learning Loop Phase A 5b: the account-closure path cancels every booking
     and tells each client (`cancelBookingsForClosure`). `booking_cancel` is
     `owner_only`, so it is recorded and refused nothing. */
  | 'system:account_closure';

/** Every value the gate's required `sender` argument accepts. */
export type GateSender = SenderId | SystemSender;

/**
 * The CLIENT's own act, answered at that moment (Learning Loop Phase A 5b).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A shared send function of a job is sometimes also reached by the client
 * themselves: a booking they just made on the website asks for its intake form
 * at once, a client cancelling from their own portal is told it is cancelled.
 * Those are the bypass guard's "answers the client's own action at that moment"
 * class: no job is done for the business, no automatic sender competes, and
 * recording them as a claim would refuse a chase that goes out today (the
 * day-before intake reminder inside 24 hours of a website booking).
 *
 * So the shared function still takes a REQUIRED sender (OQ-12, nobody can
 * forget to say who is sending), and this one value means "the gate is not
 * asked". It is never a `GateSender`: `preSendGate` cannot receive it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type ClientActSender = 'client:own_action';

/** A required `sender` on a shared function the client can also reach. */
export type SendFunctionSender = GateSender | ClientActSender;

/**
 * Catalogue verbs that are NOT `risk: 'send'` but still email a client as a
 * side effect, and the job each does (SA finding N-7, slice 4 carry C4-4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The J-R9 guard counts `risk: 'send'` verbs, so a verb that cancels a booking
 * and, in passing, emails the client was invisible to it. These verbs are run
 * from chat or, through the business-os plugin, by any agent a user builds.
 *
 *   JobId     the email does that job (the cancellation notice is the
 *             `booking_cancel` job, the invoice a completed session raises is
 *             `invoice_delivery`, the intake request a new booking sends is
 *             `intake_first_request`, SA CR5b-2).
 *   'notice'  a notice of the owner's own act that no automatic sender also
 *             does (the reschedule notice, the payment receipt). It enters the
 *             bypass guard's allow-list, not the gate (SA ruling on N-1 to N-6).
 *
 * Declared here beside `CATALOG_SEND_VERB_JOBS` for the same reason (S4-D2):
 * a field on the catalogue action would move `CATALOG_VERSION`. The J-R9 guard
 * holds this map equal, both ways, to the `MutateExecutor` handlers that reach
 * `BookingLifecycleService`, `BookingEmailService`, the email transport, the
 * session billing or the payment settlement. The declaration and its guard are
 * 5a; in 5b each verb hands `senderForRun(ctx)` to the shared function, whose
 * own gate records it (`cancelBooking`, `deleteBooking` and the intake request
 * inside `createBooking`; `bookings.complete` reaches `sendInvoice`).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const CATALOG_SIDE_EFFECT_SENDS: Readonly<Record<string, JobId | 'notice'>> = {
  'bookings.cancel': 'booking_cancel',
  'bookings.delete': 'booking_cancel',
  'bookings.complete': 'invoice_delivery',
  'bookings.create': 'intake_first_request',
  'bookings.reschedule': 'notice',
  'invoices.mark_paid': 'notice',
};

/**
 * The one pre-send gate (J-R2, J-R3, J-R5 send half, J-R8, A3-R1, SA ruling R-3).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EXACTLY ONE GATE, CALLED FROM INSIDE EACH JOB'S SHARED SEND FUNCTION.
 *
 * Every function that can reach a client with a job's message takes a REQUIRED
 * `sender` argument (OQ-12) and calls this immediately before the transport. It
 * answers, in order:
 *
 *   1. owner     `sender === 'owner'`: record an `owner` row and return. The
 *                press is the approval (J-R8); it is never held and never
 *                refused. After the owner's send SUCCEEDS, the caller runs
 *                `supersedeAfterOwnerSend` (SA SR-6); on a definite failure it
 *                runs `recordSendFailed` and supersedes nothing, so the
 *                automatic sender still owns the job.
 *   2. ownership `whoHandles` (slice 4) is the single answer. A sender that is
 *                not the job's current owner for this entity is refused
 *                `owned_by:<sender>` (J-R2). Facts that cannot be read are
 *                refused `resolver_unreadable` and the caller DEFERS the row:
 *                no send, not terminal, no attempt consumed (J-R5, SR-11).
 *   3. claim     `claim_client_send` (J-R3): a pass row written BEFORE the send.
 *                A live claim for the same job and entity inside the job's
 *                interval turns it into `refuse duplicate_within:<job>`.
 *   3a. spacing  `invoice_chase` only: no two emails about invoices to the same
 *                client within `CLIENT_INVOICE_EMAIL_SPACING_DAYS` calendar
 *                days, whichever sender (owner decision 2026-12-09). A send
 *                inside the window is refused `client_spacing` with `defer`
 *                and `notBefore`: the chaser moves its row to that day, the
 *                agent's next weekly run picks it up. Never dropped.
 *   4. checks    the A3 rule checks (`holdChecks.ts`, slice 8: the money jobs
 *                `invoice_chase` and `quote_follow_up` only, OQ-5). A check's
 *                reason turns the claim into a `hold` row (the held item,
 *                A2-R1/R2), carrying the message, three days to live, and the
 *                sender sends nothing. The checks run BEFORE the claim is
 *                written, so the claim row is the pass or the hold, never
 *                both. What a check saw (amount, currency, median, sample
 *                size, paid-before) is stored on the decision (A3-R8).
 *   5. pass
 *
 * A REJECTED OR EXPIRED HOLD STILL CLAIMS (C7-1, migration 20261150). Inside
 * the job's interval from the owner's answer (or the expiry), the claim RPC
 * refuses the next automatic send for the same entity `duplicate_within`, so
 * an owner who said Don't send is not asked again the next run.
 *
 * WHO OWNS AN ENTITY. Only the invoice job has a derived timeline
 * (`senderOrder.invoiceChaseOrder`), so the gate places an invoice by its age.
 * For every other job the sender's own queue row or find IS its claim on the
 * entity (the slice 4 resolver's `claim` input): the resolver then decides
 * whether that sender can act at all (switch on, agent live, not gated, not
 * starved), and the claim's interval keeps one message per interval. The
 * advisor never claims an entity, so it is refused wherever a chaser or an
 * agent owns the job (W-Q11, J-R6).
 *
 * `owner_only` JOBS (`invoice_delivery`, `quote_first_send`, ...). No automatic
 * sender is registered for them, so there is nobody to collide with: the gate
 * records the decision and refuses nothing, with no interval. An agent or a
 * `system:` sender of one of these sends exactly what it sends today.
 *
 * INPUT CONTRACT (SA SR-12). `entity` and `contactId` come from a USER-SCOPED
 * read the send function already made, never from a payload. `userId` is the
 * processed row's or `getUser()`'s. The gate never loads an entity by a bare id.
 *
 * SERVER ONLY: reads through repositories. Kept out of `jobs/index.ts` so the
 * browser can never pull it in.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/preSendGate
 */

import { createLogger } from '@/lib/logger';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { leadResponseRepository, type LeadResponseKind } from '@/lib/repositories/LeadResponseRepository';
import { paymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';
import type { SendEmailResult } from '@/lib/notifications/emailTransport';
import { JOB_KEYS, type GateSender, type JobEntityType, type JobId, type SenderId } from './jobs';
import { sendersForJob } from './senderOrder';
import { whoHandles, type HandlerEntity, type HandlerFacts } from './whoHandles';
import { loadHandlerFacts } from './loadHandlerFacts';
import { HOLD_DAYS, runHoldChecks } from './holdChecks';
import { minIntervalFor } from './minInterval';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { businessDateKey, businessInstant, safeTimezone, shiftBusinessDateKey } from '@/lib/scheduling/businessTime';
import { CLIENT_INVOICE_EMAIL_SPACING_DAYS, nextAllowedInvoiceEmailDay } from '@/lib/payments/reminderSchedule';

const logger = createLogger({ module: 'BusinessOS', service: 'PreSendGate' });

/** What the send function already read, user-scoped, about the thing it is sending about. */
export interface GateEntity {
  type: JobEntityType;
  /** The entity id, or a namespaced key (`installment:<id>`, `email:<address>`) where the job has no row. */
  id: string;
  /** Days into the job's clock (days past due for an invoice). Only the invoice timeline reads it. */
  ageDays?: number;
  /** When the job's clock started, for the resolver's `until`. */
  since?: string;
}

/** Where the send came from, stored on the decision (R-1 `origin`). Ids only, never a name. */
export interface SendOrigin {
  queue?: 'payment_reminders' | 'lead_responses' | 'insight_actions';
  rowId?: string;
  agentId?: string;
  action?: string;
  route?: string;
  /** A send the owner released from hold (slice 7): the held decision it answers. */
  releasedFrom?: string;
}

export interface PreSendGateInput {
  userId: string;
  jobId: JobId;
  entity: GateEntity;
  contactId: string | null;
  sender: GateSender;
  origin: SendOrigin;
  /**
   * What would be sent, stored only on a hold (A2-R1), so the held item can
   * show it. Ids, figures and the subject, never a client's address (the
   * card reads the contact user-scoped). The release rebuilds the message from
   * the live records at send time, so a figure that changed is never sent stale.
   */
  message?: Record<string, unknown> | null;
  amount?: number | null;
  currency?: string | null;
  /**
   * Every amount the message asks for, the anchor first, when it names more
   * than one (the collection agent's statement, SA CR8-1). The A3 check looks
   * at each in its own currency; they are never summed.
   */
  amounts?: ReadonlyArray<{ amount: number | null; currency: string | null }> | null;
  /** Loaded once per run by the caller (`createHandlerFactsCache`). Loaded here when absent. */
  facts?: HandlerFacts;
  /**
   * The address the message goes to, for the client claim when there is no CRM
   * contact (an ad-hoc invoice with only `client_email`, SA R5). Read
   * user-scoped by the send function, like `contactId`.
   */
  recipientEmail?: string | null;
}

export type GateVerdict = 'pass' | 'hold' | 'refuse' | 'owner';

export interface GateDecision {
  verdict: GateVerdict;
  /** The decision row, when one was recorded. */
  decisionId: string | null;
  reasons: string[];
  /**
   * Nothing is known to be wrong, the answer simply could not be had. The
   * caller must not send, must not close its row, and must not consume a send
   * attempt (SA SR-11): try again on a later run.
   */
  defer: boolean;
  /**
   * The earliest instant (ISO) a deferred send may be tried again, when the
   * gate knows it: the client-spacing refusal sets it to 08:00 on the first
   * allowed day on the business's calendar. Absent on every other answer.
   */
  notBefore?: string;
  /**
   * The client claim this pass also holds (`invoice_chase` only): released with
   * the entity claim when the provider definitely rejects the send.
   */
  clientClaimId?: string;
}

/** The reason a send waits for the client spacing. Deferred, never terminal. */
export const CLIENT_SPACING_REASON = 'client_spacing:invoice_chase';

/** The hour a deferred-by-spacing send becomes due, on the business's clock. */
const SPACING_RESUME_AT = '08:00';

/**
 * The client spacing (owner decision 2026-12-09): has this business written to
 * this client about an invoice within the last `CLIENT_INVOICE_EMAIL_SPACING_DAYS`
 * days on its own calendar? Returns the instant the next email may go, or null
 * when it may go now.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY HERE. Three senders write to a client about invoices: the milestone
 * chaser (`payment_reminders`), the collection agent and the owner's chase
 * button (`sendInvoiceChase`). Each deduped only against itself or one
 * invoice, so the chaser's day-7 note and the agent's first statement could
 * land a day apart. Every one of them passes this gate and leaves a `pass` or
 * `owner` row in `client_send_decisions`, so the gate is the one place that
 * sees them all.
 *
 * CALENDAR DAYS, NOT HOURS. The chaser's own steps are three days apart
 * (-3, 0, 3) and its send window drifts by an hour or two; a 72-hour floor
 * would push its own day-3 note by a day. Calendar days on the business's
 * clock keep the schedule and still stop "yesterday and today".
 *
 * A read that FAILS (the repository's `error`, or a throw) defers the send: a
 * history we cannot read is when a double contact is most likely. The owner's own press
 * never reaches this (it returns at step 1) but its row counts here, so an
 * automatic sender waits three days after the owner wrote too.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function clientSpacingBlocksUntil(
  userId: string,
  contactId: string
): Promise<{ until: string | null; unreadable: boolean }> {
  /* A day of slack on the lookback so no zone can put the last send outside it. */
  const since = new Date(Date.now() - (CLIENT_INVOICE_EMAIL_SPACING_DAYS + 1) * 86_400_000);
  const last = await clientSendDecisionRepository.lastSendToContact({
    userId,
    jobId: 'invoice_chase',
    contactId,
    since,
  });
  if (last.error) return { until: null, unreadable: true };
  if (!last.data) return { until: null, unreadable: false };

  const stored = await userPreferencesRepository.findTimezone(userId);
  const zone = safeTimezone(stored.data);
  const now = new Date();
  const allowedOn = nextAllowedInvoiceEmailDay(
    businessDateKey(new Date(last.data), zone),
    businessDateKey(now, zone)
  );
  if (!allowedOn) return { until: null, unreadable: false };
  return { until: businessInstant(allowedOn, SPACING_RESUME_AT, zone).toISOString(), unreadable: false };
}

/** The job id the client claims are written under: its own, so no per-entity measure pairs them. */
export const CLIENT_CLAIM_JOB = 'invoice_chase_client';

/** The client key of an invoice email: the CRM contact, or the address when there is none (SA R5). */
export function clientKeyFor(contactId: string | null, recipientEmail?: string | null): string | null {
  if (contactId) return `client:${contactId}`;
  const email = recipientEmail?.trim().toLowerCase();
  return email ? `email:${email}` : null;
}

type ClientSlot = { claimed: true; id: string } | { claimed: false; notBefore: string | null };

/**
 * Take the client claim (step 3b). The interval reaches back to 00:00 on the
 * business day `CLIENT_INVOICE_EMAIL_SPACING_DAYS - 1` days ago, so a claim
 * conflicts exactly when the last one fell inside the calendar window 3a uses.
 * A loser reads the winning row to name the first allowed day; if that read
 * fails it waits the full window from today, which is late, never early.
 */
async function claimClientSlot(params: {
  userId: string;
  clientKey: string;
  contactId: string | null;
  sender: GateSender;
  origin: SendOrigin;
  entityId: string;
}): Promise<ClientSlot> {
  const stored = await userPreferencesRepository.findTimezone(params.userId);
  const zone = safeTimezone(stored.data);
  const now = new Date();
  const todayKey = businessDateKey(now, zone);
  const windowStart = businessInstant(
    shiftBusinessDateKey(todayKey, -(CLIENT_INVOICE_EMAIL_SPACING_DAYS - 1)),
    '00:00',
    zone
  );
  const seconds = Math.max(1, Math.ceil((now.getTime() - windowStart.getTime()) / 1000));

  const result = await clientSendDecisionRepository.claim({
    userId: params.userId,
    jobId: CLIENT_CLAIM_JOB,
    entityType: 'contact',
    entityId: params.clientKey,
    contactId: params.contactId,
    sender: params.sender,
    decision: 'pass',
    reasons: [],
    inputs: { for_entity: params.entityId },
    origin: params.origin as Record<string, unknown>,
    message: null,
    minInterval: `${seconds} seconds`,
    holdDays: null,
  });
  if (result.error || !result.data) return { claimed: false, notBefore: null };
  if (result.data.claimed) return { claimed: true, id: result.data.decisionId };

  let lastKey = todayKey;
  if (result.data.conflictId) {
    const winner = await clientSendDecisionRepository.findById(result.data.conflictId, params.userId);
    const createdAt = (winner.data as { created_at?: string } | null)?.created_at;
    if (createdAt) lastKey = businessDateKey(new Date(createdAt), zone);
  }
  const allowedOn =
    nextAllowedInvoiceEmailDay(lastKey, todayKey) ?? shiftBusinessDateKey(todayKey, CLIENT_INVOICE_EMAIL_SPACING_DAYS);
  return { claimed: false, notBefore: businessInstant(allowedOn, SPACING_RESUME_AT, zone).toISOString() };
}

/** May the send go ahead? `owner` and `pass` only. */
export function mayProceed(decision: GateDecision): boolean {
  return decision.verdict === 'pass' || decision.verdict === 'owner';
}

/** The reason to put on a queue row the gate stopped. */
export function refusalReason(decision: GateDecision): string {
  /* A hold is one reason on the queue row, whatever tripped it: the decision
     row it points at carries the check's own reasons (A2-R3, slice 7). */
  if (decision.verdict === 'hold') return HELD_FOR_APPROVAL;
  return decision.reasons[0] ?? decision.verdict;
}

/** The queue row's reason when the gate held its send for the owner (slice 7). */
export const HELD_FOR_APPROVAL = 'held_for_approval';

/** Did the gate hold this send for the owner's OK? */
export function isHeld(decision: GateDecision): boolean {
  return decision.verdict === 'hold';
}

/** Jobs placed by their own timeline rather than by the sender's claim. */
const TIMELINE_JOBS: ReadonlySet<JobId> = new Set<JobId>(['invoice_chase']);

/*
 * `minIntervalFor` (the job's least interval as Postgres interval text) moved
 * to `./minInterval.ts` in learning loop Phase B, unchanged, so the admin
 * double-contact measure reads the same number the claim uses.
 */

/**
 * The advisor sending where NO automatic sender handles the job (Learning Loop
 * Phase A 5b, J-R7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The advisor's queue holds work the owner approved from an advisor card. In
 * 5a its only send was the invoice chase, which the SA ruled it never owns
 * (W-Q11). In 5b its nudge and booking reminder pass this gate, and those go
 * out today wherever no chaser or agent works the job: stopping them would
 * stop sends nobody else makes. So the advisor stands in for the owner, and
 * only there:
 *
 *   the resolver answers `owner`   nobody automatic can act on this job now
 *   the job has no timeline        the invoice job's order ends with the
 *                                  owner and never names the advisor (W-Q11)
 *   the advisor's process declares the job (`jobId` or `jobByDetector`)
 *
 * Wherever a chaser or an agent can act, the advisor is refused
 * `owned_by:<sender>`, as before (the 5b acceptance: no nudge to a contact the
 * rebook, win-back, lead or abandoned senders own; no reminder for a booking
 * `remind_about_meeting` covers). The claim below still keeps one message per
 * job per interval across every sender.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function advisorStandsInForTheOwner(jobId: JobId, sender: GateSender, handler: string): boolean {
  if (!sender.startsWith('advisor:') || handler !== 'owner' || TIMELINE_JOBS.has(jobId)) return false;
  const processId = sender.slice('advisor:'.length);
  return sendersForJob(jobId).processes.some(process => process.processId === processId);
}

/** The claim the sender makes on an entity by being the one that reached it. */
function claimOf(sender: GateSender): HandlerEntity['claim'] {
  if (sender.startsWith('chaser:')) return 'chaser';
  if (sender.startsWith('agent:')) return 'agent';
  return undefined;
}

export async function preSendGate(input: PreSendGateInput): Promise<GateDecision> {
  const { userId, jobId, entity, contactId, sender, origin } = input;
  const baseInputs: Record<string, unknown> = {
    ...(input.amount !== undefined && input.amount !== null ? { amount: input.amount } : {}),
    ...(input.currency ? { currency: input.currency } : {}),
    ...(entity.ageDays !== undefined ? { age_days: entity.ageDays } : {}),
  };
  const record = (
    decision: 'pass' | 'hold' | 'refuse' | 'owner',
    reasons: string[],
    inputs: Record<string, unknown>,
    minInterval: string | null
  ) =>
    clientSendDecisionRepository.claim({
      userId,
      jobId,
      entityType: entity.type,
      entityId: entity.id,
      contactId,
      sender,
      decision,
      reasons,
      inputs: { ...baseInputs, ...inputs },
      origin: origin as Record<string, unknown>,
      /* The message travels only on a hold (A2-R1); a pass is a claim, not a copy. */
      message: decision === 'hold' ? input.message ?? null : null,
      minInterval,
      holdDays: decision === 'hold' ? HOLD_DAYS : null,
    });

  /* 1. The owner acting (J-R8). Never held, never refused, and never stopped
        by the gate's own failure: a lost record costs a possible repeat, a
        refused press costs the owner's trust in every button. */
  if (sender === 'owner') {
    const owned = await record('owner', ['owner_press'], {}, null);
    if (owned.error || !owned.data) {
      return { verdict: 'owner', decisionId: null, reasons: ['owner_press', 'decision_unrecorded'], defer: false };
    }
    return { verdict: 'owner', decisionId: owned.data.decisionId, reasons: ['owner_press'], defer: false };
  }

  /* OQ-14: a job only the owner may ever do. Refused for every other sender,
     before the facts are even read, and never deferred: there is nothing to
     wait for. */
  if (JOB_KEYS[jobId].minInterval.kind === 'never_automatic') {
    const reason = `owner_only:${jobId}`;
    const refused = await record('refuse', [reason], { handler: 'owner' }, null);
    return { verdict: 'refuse', decisionId: refused.data?.decisionId ?? null, reasons: [reason], defer: false };
  }

  const ownerOnly = JOB_KEYS[jobId].minInterval.kind === 'owner_only';
  let ownershipInputs: Record<string, unknown> = {};

  if (!ownerOnly) {
    const facts = input.facts ?? (await loadHandlerFacts(userId));

    /* 2a. Cannot tell who handles it: no automatic send, and the row waits. */
    if (facts.readState !== 'ok') {
      /* The checks are not reached here either (S8-D2, SA): the row says so. */
      const refused = await record('refuse', ['resolver_unreadable'], { read_state: facts.readState, checks: 'not_reached' }, null);
      return {
        verdict: 'refuse',
        decisionId: refused.data?.decisionId ?? null,
        reasons: ['resolver_unreadable'],
        defer: true,
      };
    }

    /* `entityId` so a live hold on this entity makes it the owner's (slice 7, task 7.7). */
    const handlerEntity: HandlerEntity =
      TIMELINE_JOBS.has(jobId) && entity.ageDays !== undefined
        ? { ageDays: entity.ageDays, since: entity.since, entityId: entity.id }
        : {
            claim: claimOf(sender),
            claimant: sender.startsWith('system:') ? undefined : (sender as SenderId),
            ageDays: entity.ageDays,
            since: entity.since,
            entityId: entity.id,
          };

    const answer = whoHandles(jobId, handlerEntity, facts);
    ownershipInputs = { handler: answer.handler, handler_sender: answer.sender ?? null };

    /* 2b. J-R2: only the job's current owner for this entity sends. */
    const isTheOwner = (answer.handler === 'chaser' || answer.handler === 'agent') && answer.sender === sender;
    if (!isTheOwner && !advisorStandsInForTheOwner(jobId, sender, answer.handler)) {
      const reason = `owned_by:${answer.sender ?? 'owner'}`;
      /* The checks are not run for a send that is not this sender's to make:
         the row still carries the amount, currency, the job's owner and the
         sender (A3-R8), and says the checks were not reached. */
      const refused = await record('refuse', [reason], { ...ownershipInputs, checks: 'not_reached' }, null);
      return { verdict: 'refuse', decisionId: refused.data?.decisionId ?? null, reasons: [reason], defer: false };
    }
  } else {
    ownershipInputs = { handler: 'owner_only' };
  }

  /*
   * 3a. The client spacing, `invoice_chase` only (see `clientSpacingBlocksUntil`).
   *     After ownership, so only the sender that owns the send waits; before the
   *     checks and the claim, so a deferred send writes no claim and holds
   *     nothing. Nothing is recorded: the row's next attempt asks again.
   */
  if (jobId === 'invoice_chase' && contactId) {
    let spacing: { until: string | null; unreadable: boolean };
    try {
      spacing = await clientSpacingBlocksUntil(userId, contactId);
    } catch (err) {
      /* FAILS CLOSED (SA re-review R1). This is the one cross-sender guard for a
         promise printed in the owner's copy, and nothing else stands between the
         chaser's day-7 note and the agent's statement. A wiring fault that opened
         it would be invisible; one that closes it shows at once in the drain's
         `deferred` count and costs no client email. */
      logger.error({ err, userId, jobId, sender }, 'Client spacing could not be asked; the send waits');
      spacing = { until: null, unreadable: true };
    }

    if (spacing.unreadable) {
      return { verdict: 'refuse', decisionId: null, reasons: ['client_spacing_unreadable'], defer: true };
    }
    if (spacing.until) {
      logger.info({ userId, jobId, sender, notBefore: spacing.until }, 'Invoice email waits: this client was written to within the spacing');
      return { verdict: 'refuse', decisionId: null, reasons: [CLIENT_SPACING_REASON], defer: true, notBefore: spacing.until };
    }
  }

  /*
   * 4. The A3 checks (slice 8: the money jobs only), asked BEFORE the claim so
   *    the one row written is the pass or the hold. `owner_only` jobs have no
   *    automatic owner to check. A check that cannot READ its facts holds
   *    (`check_unreadable`, inside the check); one that THROWS sends nothing
   *    and the row waits (D-4: silence never means yes).
   */
  let holdReasons: string[] = [];
  let checkInputs: Record<string, unknown> = {};
  if (!ownerOnly) {
    try {
      ({ reasons: holdReasons, inputs: checkInputs } = await runHoldChecks({
        userId,
        jobId,
        entityId: entity.id,
        contactId,
        sender,
        amount: input.amount ?? null,
        currency: input.currency ?? null,
        amounts: input.amounts ?? null,
      }));
    } catch (err) {
      logger.error({ err, userId, jobId, sender }, 'A hold check could not answer; nothing is sent this run');
      return { verdict: 'refuse', decisionId: null, reasons: ['checks_unavailable'], defer: true };
    }
  }

  /* 3. J-R3: the claim, written before the send (a hold claims the entity too).
        The check's inputs ride on the row whatever it becomes: pass, hold, or
        the RPC's own `duplicate_within` refusal (A3-R8). */
  const claimed = await record(
    holdReasons.length > 0 ? 'hold' : 'pass',
    holdReasons.length > 0 ? holdReasons : ownerOnly ? ['no_automatic_owner'] : [],
    { ...ownershipInputs, ...checkInputs },
    await minIntervalFor(jobId)
  );

  if ((claimed.error || !claimed.data) && ownerOnly) {
    /* Record-only for an owner_only job: there is no automatic owner and no
       interval, so a lost record changes nothing that is sent. A send the
       client set off (an accepted quote's invoice) must not stop on it. */
    return { verdict: 'pass', decisionId: null, reasons: ['no_automatic_owner', 'decision_unrecorded'], defer: false };
  }

  if (claimed.error || !claimed.data) {
    /* The store could not answer, so a duplicate cannot be ruled out. Fail
       closed, and let the row try again: a transient error must not end a
       chase for good. */
    return { verdict: 'refuse', decisionId: null, reasons: ['gate_unavailable'], defer: true };
  }

  if (!claimed.data.claimed) {
    return {
      verdict: 'refuse',
      decisionId: claimed.data.decisionId,
      reasons: [`duplicate_within:${jobId}`],
      defer: false,
    };
  }

  /* 4 (recorded). Held: nothing is sent; the owner decides in the app (A2-R3, D-2). */
  if (holdReasons.length > 0) {
    return { verdict: 'hold', decisionId: claimed.data.decisionId, reasons: holdReasons, defer: false };
  }

  /*
   * 3b. THE CLIENT CLAIM, `invoice_chase` only: atomic, one winner per client.
   *
   * Step 3a READS when the client last heard from us; it cannot stop two senders
   * that read at the same moment. Live, 22 November and 7 December: the agent
   * sent one client TWO statements in the same second (14 rows for 7 invoices),
   * because its invoices for that client were chased concurrently and each call
   * passed both reads before either recorded its send (SA R4, proven). So the
   * pass also takes a claim on the CLIENT, through the same `claim_client_send`
   * (its advisory lock on user, job and entity serialises the callers), keyed
   * `client:<contact>` or `email:<address>` under its own job id, with an
   * interval that reaches back to the start of the business day
   * `CLIENT_INVOICE_EMAIL_SPACING_DAYS - 1` days ago, the calendar rule of 3a.
   * Exactly one caller wins; every other defers to the first allowed day and
   * releases the entity claim it took, so nothing is sent and nothing is stuck.
   * The chaser, the agent and the advisor all pass here; the owner returned at
   * step 1 and is never blocked.
   */
  if (jobId === 'invoice_chase') {
    const clientKey = clientKeyFor(contactId, input.recipientEmail);
    if (clientKey) {
      let slot: ClientSlot;
      try {
        slot = await claimClientSlot({ userId, clientKey, contactId, sender, origin, entityId: entity.id });
      } catch (err) {
        logger.error({ err, userId, jobId, sender }, 'The client claim could not be taken; the send waits');
        slot = { claimed: false, notBefore: null };
      }

      if (!slot.claimed) {
        /* Release the entity claim: this send is not happening now. */
        const { error: releaseError } = await clientSendDecisionRepository.markSendFailed(claimed.data.decisionId, userId);
        if (releaseError) {
          logger.error({ err: releaseError, userId, jobId }, 'A deferred send kept its invoice claim; it may wait out the interval');
        }
        return {
          verdict: 'refuse',
          decisionId: claimed.data.decisionId,
          reasons: [slot.notBefore ? CLIENT_SPACING_REASON : 'client_spacing_unreadable'],
          defer: true,
          ...(slot.notBefore ? { notBefore: slot.notBefore } : {}),
        };
      }

      return { verdict: 'pass', decisionId: claimed.data.decisionId, reasons: [], defer: false, clientClaimId: slot.id };
    }
  }

  /* 5. */
  return { verdict: 'pass', decisionId: claimed.data.decisionId, reasons: [], defer: false };
}

/**
 * Did the provider DEFINITELY not deliver? (SA ruling W-Q5.)
 *
 * Refused before any transport (`blocked`), no transport at all (`provider:
 * 'none'`), or a provider 4xx. A timeout, a network error or a 5xx with no
 * status is unknown, and an unknown outcome keeps the claim: a missed message
 * is better than a double one.
 */
export function isDefiniteRejection(result: Pick<SendEmailResult, 'sent' | 'blocked' | 'provider' | 'providerStatus'>): boolean {
  if (result.sent) return false;
  if (result.blocked) return true;
  if (result.provider === 'none') return true;
  return typeof result.providerStatus === 'number' && result.providerStatus >= 400 && result.providerStatus < 500;
}

/** Release a claim whose send definitely failed, so it does not block a retry (W-Q5). */
export async function recordSendFailed(decision: GateDecision, userId: string): Promise<void> {
  if (!decision.decisionId || !mayProceed(decision)) return;
  const { error } = await clientSendDecisionRepository.markSendFailed(decision.decisionId, userId);
  if (error) {
    logger.error({ err: error, decisionId: decision.decisionId, userId }, 'A failed send kept its claim; a retry may wait out the interval');
  }
  /* The client claim goes with it: nothing reached the client. */
  if (decision.clientClaimId) {
    const { error: clientError } = await clientSendDecisionRepository.markSendFailed(decision.clientClaimId, userId);
    if (clientError) {
      logger.error({ err: clientError, userId }, 'A failed send kept its client claim; the client waits out the spacing');
    }
  }
}

/**
 * The owner's send SUCCEEDED: close what the automatic senders had queued for
 * the same job and entity as `sent_by_owner`, and supersede live holds (J-R8,
 * SA SR-6). Never call it before the send, or on a failure: then the automatic
 * sender must still own the job.
 *
 * WHICH QUEUES, DERIVED. The job's chasers say where their rows live: a chaser
 * `carriedOutBy: 'payment_reminders'` queues there, keyed by invoice; every
 * chaser's `covers` names its `lead_responses` kinds. Nothing is listed here.
 * Only `pending` rows are touched: a row already claimed as `processing` loses
 * at its own gate call to the owner row inside the interval.
 *
 * Non-fatal by design: the email has gone, so a failure here is logged and the
 * owner is told it was sent. The owner row still stops the repeat at the claim.
 */
export async function supersedeAfterOwnerSend(params: {
  userId: string;
  jobId: JobId;
  entityId: string;
  decisionId: string | null;
}): Promise<void> {
  const { userId, jobId, entityId, decisionId } = params;
  const { chasers } = sendersForJob(jobId);
  const leadKinds = chasers.flatMap(chaser => chaser.covers) as LeadResponseKind[];
  const viaPaymentReminders = chasers.some(chaser => chaser.carriedOutBy === 'payment_reminders');

  const work: Array<Promise<{ error: Error | null }>> = [];

  if (leadKinds.length > 0) {
    work.push(
      leadResponseRepository.supersedePending({
        userId,
        kinds: leadKinds,
        entityId,
        decisionId,
        /* A contact-keyed job's rows carry the person in `contact_id` (5b). */
        ...(JOB_KEYS[jobId].entityType === 'contact' ? { matchOn: 'contact' as const } : {}),
      })
    );
  }
  /* Invoice rows only: an instalment's key is namespaced and has no invoice row. */
  if (viaPaymentReminders && !entityId.includes(':')) {
    work.push(paymentReminderRepository.supersedePending({ userId, invoiceId: entityId, decisionId }));
  }
  work.push(
    clientSendDecisionRepository.supersedeLiveHolds({ userId, jobId, entityId }).then(result => ({ error: result.error }))
  );

  const results = await Promise.all(work);
  for (const result of results) {
    if (result.error) {
      logger.error(
        { err: result.error, userId, jobId, entityId },
        'The owner sent it, but a queued automatic send could not be closed; the claim still stops a repeat'
      );
    }
  }
}

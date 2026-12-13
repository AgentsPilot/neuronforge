import type { AgentCoverage } from './coverage';
import type { JobId } from '@/lib/business-os/jobs/jobs';
/**
 * Work that started and stopped.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A REGISTRY AND NOT FIVE MORE QUERIES
 *
 * Every one of these began life as a one-off: the dashboard grew a query for
 * unanswered enquiries, the briefing grew another for unreturned intake forms,
 * and a third was about to be written for unanswered quotes. Each one then had
 * to be taught separately how stale is stale, whose fault it is, and what the
 * owner does about it — and each got it slightly differently, which is how a
 * briefing ends up nagging about work that was finished a week ago.
 *
 * They are all the same shape: SOMETHING ENTERED A STATE AND DID NOT ADVANCE.
 * Declaring that shape once means the dashboard, the briefing and the insight
 * read one list, and adding the next one — a quote accepted with no invoice
 * raised, a payment taken with nothing booked — is an entry rather than a
 * fourth place to remember to change.
 *
 * WHO IS BLOCKED IS THE MOST IMPORTANT FIELD
 *
 * It decides whether something is an ERRAND or merely NEWS, and the two belong
 * on different surfaces at different cadences. A quote nobody has written is
 * the owner's to do today. A quote sent and not yet answered is the client's,
 * and telling the owner about it every morning teaches them to stop reading.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/types
 */

/** Everything currently tracked. Adding one is an entry in `GAP_DEFINITIONS`. */
export type GapId =
  | 'enquiry_unanswered'
  | 'client_reply_waiting'
  /**
   * A confirmed appointment coming up.
   *
   * A gap in the registry's mechanical sense — something the platform can act
   * on, with a count the card can show — rather than something stuck. Nobody is
   * waiting on anybody; the work is reminding both sides before it happens.
   */
  | 'meeting_upcoming'
  | 'quote_unwritten'
  | 'quote_unsent'
  | 'quote_awaiting_client'
  /**
   * An invoice the platform raised whose email never went out, so it is still
   * a draft: owed, but the client was never asked. See `invoiceUnsent`.
   */
  | 'invoice_unsent'
  /**
   * A booking the CLIENT cancelled.
   *
   * The owner has something to do either way, which is why this is here rather
   * than only in the briefing: if money was paid it is owed back, and if it was
   * not, an hour just came free that could still be filled.
   *
   * Before this, a client cancellation reached the owner through one email that
   * never mentioned money and can be switched off, or a daily briefing covering
   * a single day that has never sent. A cancellation three weeks out reached
   * them through nothing at all.
   */
  | 'booking_cancelled'
  /**
   * A booking refunded in full that is STILL in the diary.
   *
   * Almost always a refund taken in the Stripe dashboard: the money side lands
   * correctly, and the appointment carries on as if nothing happened — so the
   * client is still sent "see you tomorrow" for a session they were refunded
   * for, and the owner is never told the two are out of step.
   *
   * Never resolved automatically. A refund is not a cancellation: money goes
   * back as goodwill while the session still happens, or a deposit is returned
   * while the job continues on new terms. The owner answers, either way.
   */
  | 'booking_refunded'
  /**
   * A meeting whose time has passed and which nobody has marked.
   *
   * The owner has to say what happened — it was held, they did not turn up, or
   * it was called off — and until they do, three separate things are stuck: a
   * quoted job cannot move to its price (the drawer's quote step now ASKS
   * rather than assuming the consultation happened), the no-show rate is
   * unknowable, and under per-session billing the session is never invoiced.
   *
   * It is the owner's move by definition: nobody else can know. The card is
   * what carries the question to an owner who has not opened the contact.
   */
  | 'meeting_unmarked'
  | 'intake_outstanding'
  | 'invoice_unpaid'
  /**
   * A phase of a quoted job, waiting on the owner to say the work happened.
   *
   * Has no due date and never will: `trigger: 'manual'` exists because no clock
   * can decide when a phase is done. See the definition for why nothing surfaced
   * it before.
   */
  | 'stage_awaiting_completion'
  /**
   * A client whose own record has crossed the line — missed sessions they
   * booked, or money past its date.
   *
   * The only gap that is not an errand the owner owes. Everything else here is
   * work left undone; this is the client's side, which nothing in the product
   * watched until 2026-11-16. Judged by `clientStanding`, which refuses to
   * judge on thin evidence and never counts a session the BUSINESS called off.
   */
  /**
   * A client whose record has MORE THAN ONE thing wrong with it.
   *
   * The only gap about the client's conduct rather than the owner's, and the
   * only one that needs a combination before it says anything: missing what
   * they book, paying late as a habit, and the whole thing having stayed true
   * across weeks. One of those alone is a person having a hard month — see
   * `clientConcerns` for why that bar exists.
   *
   * It never reports money outstanding today: `invoice_unpaid` has that, with
   * a chase button this cannot offer.
   */
  | 'client_needs_a_word'
  /**
   * A meeting the PLATFORM closed off, still open to being corrected.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `auto_complete_meetings` records every past meeting as having happened,
   * because `completed` is the only one of the three answers it can give. The
   * other two — no-show and called off — are judgements about a room it was
   * not in.
   *
   * Completing the booking also removes it from `meeting_unmarked`, so without
   * this the correction would have nowhere to be made: the row simply vanishes
   * and a no-show is silently on the books as attendance. That matters beyond
   * tidiness — a no-show is the basis for a fee, and it feeds the no-show rate
   * and its baseline.
   *
   * Seven days, then it settles. Long enough to survive a week away, short
   * enough that the card does not fill with history the owner has closed.
   * ───────────────────────────────────────────────────────────────────────────
   */
  | 'meeting_auto_completed'
  /**
   * A quote carrying a deadline, still unanswered.
   *
   * The dated subset of `quote_awaiting_client`, and the owner's move rather
   * than the client's: an offer that expires is the business's to protect,
   * because once the date passes the sale is gone at that price. An undated
   * quote stays where it was — the client has it, and nagging the owner about
   * it every morning is what `blocksOn` exists to prevent.
   */
  | 'quote_deadline_unanswered'
  /**
   * A quote whose date has passed, still unanswered.
   *
   * The far side of `quote_deadline_unanswered`, which watches the deadline
   * approach and stops matching the moment it arrives — so attention ended
   * exactly where the problem began, and the quote fell back to
   * `quote_awaiting_client`, which knows nothing of dates and chased it for
   * ever. That chase could only ever fail: the client's page is the one place
   * that checks, and it refuses them.
   *
   * `blocksOn: 'owner'` because there is nothing the client can now do. The
   * price lapsed, and only the business can put it back on the table.
   */
  | 'quote_expired'
  /**
   * A meeting that was held and never charged for.
   *
   * Distinct from `invoice_unpaid`, which reads `payment_invoices` and so
   * needs an invoice to exist: here one never did. Distinct from
   * `stage_awaiting_completion`, which reads plan installments, which a
   * direct-price booking has none of.
   */
  | 'booking_unbilled'
  /**
   * A dateless service that was paid for and never handed over.
   *
   * The obligation to `booking_unbilled`'s debt: there, work was done and
   * never charged; here, money arrived and the work has not been confirmed as
   * given.
   */
  | 'delivery_unconfirmed'
  /**
   * A client asked for their money back, and the agent has worked out what to
   * recommend.
   *
   * The only gap raised by a CLIENT filling in a form rather than by the
   * platform noticing something. It waits for the refund agent to finish:
   * `submitted` means nobody has thought about it yet, and a card raised then
   * would interrupt the owner with an empty recommendation panel.
   *
   * `blocksOn: 'owner'` without qualification. Only a person can answer
   * somebody asking for their money back, and the agent is explicitly barred
   * from doing it — `transactions.refund` is `movesMoney`, which no automated
   * path may reach.
   */
  | 'refund_requested'
  /**
   * A message to a client the pre-send gate HELD for the owner's OK
   * (Learning Loop Phase A slice 7, A2-R4, D-3).
   *
   * Every row is one `client_send_decisions` decision with `decision = 'hold'`:
   * a chaser, an agent or the advisor was about to send, and a check said the
   * owner should look first (slice 8's A3 checks). Approvals happen only here,
   * in the app (D-2): Send, Edit and send, or Don't send. Nothing is sent by
   * silence: after three days the item expires (D-4) and the row says "Not
   * sent: you didn't get to it" until the briefing has named it once, at most
   * a day (OQ-8). `blocksOn: 'owner'` without qualification.
   */
  | 'held_for_approval'
  /**
   * A refund whose end the owner was not shown (Money fix B #6A): still
   * unconfirmed by Stripe an hour on, or failed / canceled after the dialog
   * closed. Report only; see `refundNotCompleted`.
   */
  | 'refund_not_completed'
  /**
   * A card plan Stripe ended before it was paid up, for a reason that could
   * not be told (money fix A-F3). Its unpaid periods are neither billed nor
   * closed until the owner decides: stop the plan, or bill a period. Report
   * only; see `planEndedUnclear`.
   */
  | 'plan_ended_unclear';

/**
 * What the owner can do about a gap, if anything.
 *
 * `null` means there is nothing to press — the gap is reported and that is all.
 * Never invent an action for a gap whose fix is not a single step.
 */
export type GapAction =
  | 'send_booking_link'
  /** Call off an appointment the money has already left. */
  | 'cancel_booking'
  /** Give back money held for a booking that is not happening. */
  | 'refund'
  | 'write_quote'
  | 'send_quote'
  | 'chase_intake'
  | 'chase_payment'
  /** Send an invoice that was raised but never went out. POSTS: the bill exists. */
  | 'deliver_invoice'
  /** Ask a client whether they need more time or more information on a quote. */
  | 'chase_quote'
  /* Answer a client who wrote back: open their mail and send. */
  | 'answer_client'
  /**
   * Put a lapsed quote back on the table with a new date.
   *
   * Takes an ANSWER, so it cannot be a one-click post like its neighbours: the
   * owner is choosing how long to hold the price for, and a button that picked
   * that for them would be deciding the commercial question. It opens a small
   * dialog for the date, the way `refund` opens its own for the amount.
   */
  | 'extend_quote'
  /**
   * Mark a phase done so it can be invoiced.
   *
   * NAVIGATES rather than posts, like `write_quote`: the owner has to decide the
   * work happened, and a one-click button would be deciding it for them.
   */
  | 'bill_stage'
  /**
   * Say what happened to a meeting whose time has passed.
   *
   * NAVIGATES, like `bill_stage` and `write_quote`, and for a stronger reason
   * than either: the answer is one of three — held, no-show, called off — and a
   * single button cannot offer three answers. It opens the booking where all
   * three marks already are.
   */
  | 'mark_meeting'
  /**
   * Raise the invoice for work that was done and never charged for.
   *
   * NAVIGATES. An invoice carries an amount, a due date and tax, and raising
   * one from a dashboard button would decide all three on the owner's behalf.
   */
  | 'send_invoice'
  /**
   * Confirm that a dateless service was actually handed over.
   *
   * NAVIGATES, and for the reason `mark_meeting` does: only the owner knows
   * whether the work left their hands, and the booking is where that is
   * recorded.
   */
  | 'mark_delivered'
  /**
   * Keep billing a card plan Stripe ended without a clear reason (money fix
   * A-F3). POSTS: lifts the biller's hold on that plan's unpaid periods. The
   * other answer, close, is the existing Stop plan on the booking.
   */
  | 'keep_billing'
  | null;

/** One stuck thing, named the way a person would refer to it. */
export interface GapItem {
  /** Always present: every gap is ultimately about a person. */
  contactId: string;
  name: string;
  /** What it is about — the service, the amount, the appointment. */
  note?: string;
  /**
   * The SUBJECT of the message this row is about, where a message started it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Only the mail-driven gaps set it, and for them it is the single most
   * recognisable fact on the row: an owner identifies a waiting thread by its
   * subject long before they read anybody's summary of it.
   *
   * It was already being stored — the agent writes it to `crm_activities.title`
   * — and then thrown away, because `client_reply_waiting` collapsed title and
   * description into one field (`description || title`). Since the agent always
   * writes a description, the subject never once reached the card.
   *
   * Kept separate from `note` rather than concatenated: one is the client's own
   * words and the other is the agent's read of them, they are set in different
   * type and the card quotes only the first.
   * ───────────────────────────────────────────────────────────────────────────
   */
  subject?: string;
  /**
   * The client's OWN WORDS, where a message started this row.
   *
   * The one part of a mail row that is the client speaking rather than the
   * agent reporting, which is why it is carried separately and set in
   * quotation on the card. Absent on rows written before the agent began
   * recording it, and on every gap that is not about a message.
   */
  quote?: string;
  /**
   * The mail thread this row is about, in the provider's own id format.
   *
   * What lets the card open the exact conversation instead of the contact's
   * record, and — the part that matters — what lets a reply sent from the card
   * continue the client's thread rather than starting a second one beside it.
   * Absent on rows filed before `crm_activities.source_thread_id` existed.
   */
  threadId?: string;
  /**
   * The reply the agent already composed, on `reply_drafted` rows only.
   *
   * A SNAPSHOT of what was proposed, not a mirror of the live Gmail draft —
   * an owner who edits the draft in their mailbox does not change this. The
   * card labels it as the agent's draft for exactly that reason.
   */
  draftBody?: string;
  /** True on a `reply_drafted` row: the agent answered rather than handing the message over. */
  agentDrafted?: boolean;
  /**
   * The client's whole message, as the agent fetched it from their mailbox
   * (`crm_activities.client_message`, 20261158). Quoted thread and signature
   * removed, capped. Absent on older rows, where the card falls back to `quote`.
   */
  clientMessage?: string;
  /** When the agent drafted a reply or handed the message over (that row's `created_at`). */
  agentActedAt?: string;
  /** The provider's draft object, so sending can delete it. */
  draftId?: string;
  /**
   * When the owner last answered this person from the card.
   *
   * Present without the row being settled, which is the point: sending does
   * not finish a thread, but a row that shows no sign of the reply invites
   * the same client being answered twice.
   */
  answeredAt?: string;
  /**
   * How many separate conversations this person has open, when more than one.
   *
   * One card per person is right — three replies from one client is still one
   * person waiting. But when the owner clears one and the card returns with
   * the next, it reads as the same row refusing to go. The count is what tells
   * them it is a different conversation.
   */
  openThreads?: number;
  /** When it became stuck, so "how long" can be shown rather than a date. */
  since: string;

  /**
   * A count and what it is out of — "4 of 16 sessions", "3 of 11 payments".
   *
   * Only the two client-conduct gaps set them, and they exist because the
   * SENTENCE has to carry the numbers. `note` cannot: it renders beside the
   * line as the owner's own text, and these are the product's words about a
   * person, which have to be grammatical in three languages. The dictionary
   * owns the sentence; these fill its slots.
   */
  /**
   * What is wrong, as keys and counts rather than a sentence.
   *
   * Only `client_needs_a_word` sets them. They are rendered through the SAME
   * copy the drawer badge uses, so one set of words describes a client
   * wherever they appear — and because a row may carry any combination of
   * them, no single dictionary sentence could have said it.
   */
  /*
   * `drift` is in this list because `ScoreSignal` has it: a client can be
   * flagged for having got worse against their OWN history, with no single
   * count high enough to flag on its own. Omitting it here did not drop the
   * concern at runtime, it just failed to typecheck the gap that produces it.
   */
  concerns?: Array<{
    key: 'attendance' | 'lateness' | 'persistence' | 'drift';
    count: number;
    of?: number;
  }>;

  /**
   * How far past the line this client is, 0–100, with the line itself at 60.
   *
   * A rank, never a probability: it exists so two flagged clients can be put
   * in order, and so the owner can see at a glance whether this is a client
   * who just crossed or one who is far past. The counts beside it are what
   * makes it checkable.
   */
  score?: number;

  /** The word for that score — the one the drawer badge uses, not a second one. */
  band?: 'reliable' | 'watch' | 'at_risk';
  /**
   * When the question became ANSWERABLE, where that is not when it arose.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The staleness window measures from here; `since` stays what the row SAYS,
   * and for almost every gap they are the same instant, so this is omitted.
   *
   * A meeting is the exception, and it is why this exists. `since` is the START
   * time, because that is what an owner recognises: "the 10am on Tuesday". But
   * the question "did it happen" cannot be answered until the meeting has
   * ENDED, so measuring the wait from the start charges the delay to the wrong
   * moment — a long session is asked about while it is still running, and a
   * late-afternoon one is held back until the small hours.
   * ───────────────────────────────────────────────────────────────────────────
   */
  staleFrom?: string;
  /** The proposal, booking or invoice this is about, for the action. */
  entityId?: string;
  /**
   * The BOOKING to open, where that is not what `entityId` holds.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `entityId` is whatever the gap's action posts to — a proposal for
   * `send_quote`, an invoice for `send_invoice`, a payment stage for
   * `bill_stage`. The three NAVIGATING actions need something else entirely:
   * the booking to open in the drawer, which for a stage is its parent job and
   * not the stage itself.
   *
   * The card used to pass `entityId` straight into `&booking=`, so
   * `stage_awaiting_completion` named a `payment_plan_installments` id as a
   * booking. Nothing matched it, nothing expanded, and the owner landed on an
   * unexpanded list exactly as if no booking had been named at all — the
   * failure is silent, because an id that matches no row looks identical to no
   * id.
   *
   * Set it only where `entityId` is not already the booking. Absent means
   * `entityId` is the booking, which is true of most gaps that navigate.
   * ───────────────────────────────────────────────────────────────────────────
   */
  bookingId?: string;
  /**
   * The MEETING (`scheduling_meetings.id`) this row is about, where it is about
   * one appointment rather than the whole job.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `entityId` stays the booking, because that is what the actions post to.
   * But one booking can now be several rows (two unmarked sessions of one
   * package, a make-up session after a missed one), and those rows would
   * otherwise be indistinguishable: one React key, one queue row, one link.
   *
   * Three readers, all additive: the card's row key, "Open the booking" (the
   * drawer's focus already matches a meeting id, `holdsFocus`), and the
   * automation sweep, which queues `meeting_reminder` and `meeting_complete`
   * per meeting (`meetingQueue.ts`). Absent on a legacy booking with no meeting
   * rows, where the booking's own time is the appointment (ClickUp 1gaepaw0wjg).
   * ───────────────────────────────────────────────────────────────────────────
   */
  meetingId?: string;
  /**
   * Whether answering this row's meeting through the BOOKING is the same act
   * (`meetingFacts.answersThroughBooking`). Set on per-meeting rows of the
   * two meeting-outcome gaps only.
   *
   * The card's "It went ahead", confirm and "No-show" post to the BOOKING
   * routes. On a package session that closes the package or takes every later
   * session out of every chase, and on a make-up off the booking's hour it
   * moves the meeting back to that hour (SA B1, ClickUp 1gaepaw0wjg). So the
   * card hosts those buttons only when this is true or the row names no
   * meeting; otherwise it opens the drawer on the meeting, where a session is
   * answered on its own route.
   */
  answersThroughBooking?: boolean;
  /**
   * What this one is worth, where money is involved.
   *
   * Typed rather than folded into `note` as text. `invoice_unpaid` used to put
   * "250 ILS" into the note, which reads as a raw database value and cannot be
   * totalled — so the morning briefing could say five people were waiting and
   * never say what they were worth, which is the figure that decides which one
   * the owner starts with.
   */
  value?: number;
  currency?: string;
  /**
   * WHY this row exists, in one clause, where the fact alone does not say.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A row states a fact: "Ofir has not paid the invoice, ₪300, 36 days past
   * due." True, and it leaves out what the owner actually needs — that the
   * appointment was MISSED and charged for. They opened the booking to find
   * that out, which is the errand this card exists to save.
   *
   * A KEY, never a sentence. Gaps are built server-side and the card renders in
   * three languages, so a string composed here would be English on a Hebrew
   * dashboard — the defect the briefing's `toUserFacing` lines already have.
   * The card puts it through `t()` like every other word on it.
   *
   * Absent where the fact speaks for itself: an unanswered enquiry needs no
   * explaining, and a line restating the one above it is noise.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /**
   * A `note` that is a translation KEY rather than a sentence.
   *
   * Some notes are the client's own prose and travel as text; some are a code
   * from a fixed list, and `service_not_delivered` on a card is the database
   * talking to the owner in its own voice. Gaps are built server-side with no
   * language resolved — the same reason `contextKey` exists — so the key
   * travels and the card resolves it.
   *
   * Preferred over `note` where both are set. Every existing gap sets only
   * `note` and renders exactly as it did.
   */
  /**
   * The refund request this row is about, where the row IS one.
   *
   * Kept apart from `entityId` because that field is what the refund dialog
   * opens ON, and the dialog opens on a BOOKING. Putting the request's id
   * there would aim the owner's refund at a booking that does not exist —
   * which is what it did until this field existed.
   */
  requestId?: string;
  /**
   * What the refund agent would do, and why.
   *
   * All absent on a request nothing has looked at — because the owner never
   * installed the assessment, because it is switched off, or because it could
   * not answer. The card renders the request cold in every one of those cases,
   * which is the state this feature shipped in before the agent existed.
   *
   * A RECOMMENDATION. The owner presses the button, and `RefundService` caps
   * what actually moves against what was really paid.
   */
  refundRecommendation?: 'refund_full' | 'refund_partial' | 'decline' | 'needs_owner';
  /** The figure it would return, in the request's own currency. */
  refundRecommendedAmount?: number;
  /** Two or three sentences for the owner, in the owner's language. */
  refundReasoning?: string;
  /** The reply the agent drafted for the client, to seed the reply box. */
  refundClientDraft?: string;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE BOOKING A REFUND IS ABOUT, so the owner can answer without leaving.
   *
   * A refund card offers to move money. Deciding needs more than the ask: what
   * was bought, what was actually paid and when, and when the session is. Every
   * one of these comes off a lookup the refund gap already makes.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /** What the client actually paid on this booking, in `currency`. */
  paidAmount?: number;
  /** When that money left their account, ISO. */
  paidAt?: string;
  /**
   * The mail thread a refund request arrived in, where it arrived in one.
   *
   * Set only for `source: 'email'` requests — the receptionist records the
   * thread it read them out of. The card offers it as a door to the original
   * message; it deliberately is NOT `threadId`, which decides where a reply
   * goes.
   */
  sourceThreadId?: string;
  /**
   * Which mailbox that thread is in — `google-mail` or `outlook`.
   *
   * Read from the business's own live mail connection, not from the request:
   * the thread id alone does not say which provider issued it, and a link to
   * the wrong one sends an owner to a mailbox they may not have.
   */
  sourceThreadProvider?: string;
  /**
   * How it arrived — `card`, `cash`, `bank_transfer`.
   *
   * Said beside the amount because it decides what refunding MEANS here: card
   * money goes back through the processor in a click, cash has to be handed
   * over and the platform only records that it was.
   */
  paidMethod?: string;
  /** When the booking was made, ISO — not when the session is. */
  bookedAt?: string;
  /** How long the service runs, in minutes. */
  serviceMinutes?: number;
  /** The service's list price, which may differ from what was paid. */
  servicePrice?: number;

  /*
   * WHO IS ASKING, in one line rather than a panel. A count answers "is this a
   * pattern"; the list of past refunds belongs on a page of its own.
   */
  contactEmail?: string;
  /** When this person became a client, ISO. */
  clientSince?: string;
  /** Refunds they have had before this request. Absent when unreadable. */
  refundsBefore?: number;
  /** How many bookings they have made with this business. */
  bookingsWithYou?: number;
  /**
   * What the business's own diary says happened to the booking.
   *
   * A KEY — `gaps.refund.outcome.held` / `.no_show` / `.cancelled` — because
   * gaps carry keys, not sentences. ABSENT where nobody ever marked it, and
   * that absence is meaningful: the card says "nobody marked it" rather than
   * implying the session did not happen.
   *
   * It exists so the owner can answer a refund without going to find the
   * booking first. Whether the session took place is usually the decision.
   */
  bookingOutcomeKey?: string;
  /** When the booking was, raw ISO. The card formats it for the reader. */
  bookingWhen?: string;
  /**
   * The client's reason and the diary disagree.
   *
   * Set only for the case that actually decides something: they chose "did not
   * attend" and the session is marked as having taken place. Worked out in the
   * gap rather than the card, so the card does not have to re-derive it — and
   * flagged rather than left for the owner to notice, because two facts shown
   * quietly side by side are easy to read past.
   *
   * Not an accusation. Somebody may simply have marked the diary wrong, which
   * is why this says they disagree and never who is right.
   */
  bookingContradicts?: boolean;
  /**
   * What is really left to refund, in the request's currency.
   *
   * THE CEILING, and deliberately not `value`, which is what the client ASKED
   * for. A client may ask for less than they paid, and the owner may return
   * more as goodwill; a dialog opened on the ask can do neither.
   */
  refundableAmount?: number;
  /**
   * The money can go back the way it came.
   *
   * False means part of it was never through a processor, so a refund is the
   * business returning it by hand and the platform recording that. The button
   * must say "mark as returned" rather than "refund", and the client must not
   * be told their money is on its way when somebody still has to send it.
   */
  refundViaProcessor?: boolean;
  /**
   * How many settled payments sit behind the booking.
   *
   * More than one means no single-click refund: which payment the money comes
   * out of is a decision, and `RefundModal` is where it is made.
   */
  refundPaymentsCount?: number;
  /**
   * The payment the CLIENT named, where they named one.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A booking paid in stages holds several charges and a refund comes out of
   * one of them. The portal now lets the client say which, so the owner is no
   * longer left to telephone and ask — and the card is no longer left saying
   * "Tal wants $40 back" about a booking holding two $40 payments.
   *
   * Present together or not at all: an invoice number without its amount
   * describes half a payment. Absent means the client did not choose, which is
   * a real answer and the default, and the dialog then asks.
   * ───────────────────────────────────────────────────────────────────────────
   */
  refundChosenTransactionId?: string;
  refundChosenInvoice?: string;
  /** THAT payment's remainder, which is the ceiling once one is named. */
  refundChosenAmount?: number;
  refundChosenPaidAt?: string;
  refundChosenMethod?: string;
  noteKey?: string;
  contextKey?: string;
  /**
   * Which session of a package this row is about.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A NUMBER, not a sentence, and that is the whole point of the field.
   *
   * `stage_awaiting_completion` produces one row per session, and on a package
   * every one of them carries the same client, the same job and the same
   * amount — five rows identical to the character, with nothing to say which
   * had just been billed.
   *
   * It cannot be written into `note`: the gaps run server-side, the route
   * resolves no language, and the card renders `note` raw. A sentence composed
   * here would reach a Hebrew owner in English. So the figure travels and the
   * surface says it in the reader's own words.
   *
   * Absent on every other gap, and on a quote phase, which has no sessions.
   * ───────────────────────────────────────────────────────────────────────────
   */
  sessionNumber?: number;
  /**
   * This hour was closed by a CLOCK, not by a person.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `auto_complete_meetings` marks an overdue meeting held, because held is
   * the only answer available to it: no-show and called-off are judgements
   * about a room it was not in. A date going by is not evidence anyone
   * attended.
   *
   * It matters here because the row it decorates asks the owner to BILL. The
   * automation deliberately stops short of that, so the money on these rows is
   * waiting on a person agreeing the hour was real. The card says so in words
   * and makes its button a confirmation rather than a charge.
   *
   * Absent — not `false` — when a person answered, so the ordinary row is
   * shaped exactly as it was.
   * ───────────────────────────────────────────────────────────────────────────
   */
  autoHeld?: boolean;
  /**
   * The automation that owns this item has finished with it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A chaser works a finite schedule and then stops. Until it does, a row
   * telling the owner to chase would be asking them to duplicate a robot; once
   * it has, nobody is working the item at all and it belongs back on the card
   * — switched on or not.
   *
   * Set only where the answer is knowable and the stakes justify asking. Money
   * owed is the first: `payment_reminders` is a queue, so "nothing left
   * pending and something was sent" is the whole test. Absent elsewhere, which
   * the reader must treat as "still being worked" rather than "finished".
   * ───────────────────────────────────────────────────────────────────────────
   */
  chaserDone?: boolean;
  /** `invoice_unpaid`: the owner's chasing agent gives up after this many days
      late, and this invoice is past it. Absent when no agent, or still inside. */
  agentStoppedAfterDays?: number;
  /** `invoice_unpaid`: how late it is, set alongside `agentStoppedAfterDays`. */
  overdueDays?: number;
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE INVOICE, IN ENOUGH DETAIL TO DECIDE WITHOUT OPENING IT.
   *
   * `invoice_unpaid` carried a name, an amount and a due date, which is all a
   * one-line row needed. The card asks the owner to chase a client for money,
   * and the first three questions they have — which invoice, raised when, and
   * has anybody already asked — were all answers they had to leave the
   * dashboard to get. These are read on the same two queries the gap was
   * already making; see `invoice_unpaid.find`.
   *
   * Set by `invoice_unpaid` only. Any other gap about an invoice that wants
   * them sets them the same way rather than the card inferring them.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /** "INV-00025" — what the client sees on the document. */
  invoiceNumber?: string;
  /** When the invoice was raised, which is not when it fell due. */
  raisedAt?: string;
  /** The business's own terms, raw: "receipt", "net30", "Due on service date". */
  paymentTerms?: string;
  /** How many overdue reminders have actually GONE, not how many are queued. */
  remindersSent?: number;
  /** Of `remindersSent`, how many the owner sent by pressing "send a reminder". */
  ownerReminders?: number;
  /** When the owner last sent one by hand. The card reads it as "you reminded them". */
  lastOwnerReminderAt?: string;
  /** When each of those went, oldest first, so the card can show the trail. */
  reminderDates?: string[];
  /**
   * The next one the platform will send by itself.
   *
   * A queued reminder's own time where there is one, otherwise the date the
   * owner's next milestone falls on — see `nextChaseMilestone`. Absent means
   * nothing further is coming: the schedule is spent, or it is switched off.
   */
  nextReminderAt?: string;
  /** The owner's own milestone list, in days past the due date, when the
      chaser is switched on. Absent means it is off. */
  chaseDays?: number[];
  /**
   * An automation that would take this item over, and is not installed.
   *
   * Set only where nothing else is working the item and an agent exists for
   * exactly it — see `invoice_unpaid.find`. The card turns this into an offer,
   * which is the only place an owner can reach the agent before the insight
   * that advertises it has fired.
   */
  offerAgent?: string;
  /**
   * Who is still working this item for the owner, where someone is.
   *
   * `chaser`: the milestone chaser has a reminder queued, or a step ahead
   * that the spacing rule will let through. `agent`: a live agent's window
   * covers it. Absent means nobody is, and the owner has to act.
   *
   * The card lists the item either way and says it is being handled, so the
   * owner sees every late invoice without being told to do a robot's job.
   * The gaps route clears `chaser` when the chasing switch is off, because a
   * queued reminder under a switched-off chaser will not be sent.
   */
  handledBy?: 'chaser' | 'agent';
  /**
   * Which channel brought this one, as a KEY.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A mailbox lead and a website-form lead deliberately share a `source`:
   * `captureEnquiry` keeps both inside `FORM_SOURCES` because the
   * unanswered-enquiry chase matches on it, and a lead the chase cannot see is
   * worse than one labelled vaguely. `source_metadata.via` is the marker that
   * carries the difference, and nothing read it — so an email an agent found,
   * read and filed looked identical to a form somebody typed into.
   *
   * A key rather than a sentence, for the same reason as `sessionNumber`: the
   * gaps run server-side with no language resolved, and `note` is rendered
   * raw. The surface names the channel in the reader's own words.
   * ───────────────────────────────────────────────────────────────────────────
   */
  via?: string;
  /**
   * WHICH mailbox, where the channel was one — `google-mail` or `outlook`.
   *
   * Named separately from `via` because it answers a different question and is
   * often absent: a lead filed through the agent before the provider was
   * recorded has the channel and not the account it came from.
   */
  viaProvider?: string;
  /**
   * The job THIS row does, where it is not the job its gap's chaser does.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Learning Loop Phase A slice 5a (owner fix 5a-X, OQ-14). `enquiry_unanswered`
   * holds two kinds of enquiry: a form lead, which the `reply_to_enquiries`
   * chaser may answer (`lead_enquiry`), and a stranger who emailed in, which
   * only the owner may answer (`email_enquiry`). Absent means the gap's own
   * job. The sweep skips a row whose job is not its chaser's, and the gaps
   * route asks the resolver about the row's job, so an email enquiry is never
   * hidden behind a chaser that will not answer it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  jobId?: JobId;
  /**
   * A payment plan that is STILL CHARGING this client.
   *
   * Only `booking_cancelled` sets it. It is not a detail on the row so much as
   * the reason the row exists: the appointment is off and the card is still
   * being debited on schedule, and it stays that way until a person decides
   * otherwise — the platform deliberately does not end a payment arrangement
   * because an appointment was cancelled.
   *
   * Two consequences the surfaces must honour: a row carrying this NEVER ages
   * off, and it is worth saying out loud even when nothing is held right now.
   */
  planLive?: boolean;
  /**
   * When the thing this is about actually HAPPENS, where it is in the future.
   *
   * Every other gap is something already stuck, and its timing runs forward
   * from `since` — an invoice raised three days ago is chased today. An
   * appointment runs the other way: the reminder is due a chosen number of
   * hours BEFORE it, so the only date that can schedule it is the appointment's
   * own.
   *
   * Set only by `meeting_upcoming`. Absent everywhere else, where `since` is
   * the whole story.
   */
  eventAt?: string;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * PASS 2: WHAT THE CARD NEEDS TO SAY MORE THAN ITS QUERY USED TO CARRY.
   *
   * Filled by `itemEnrichment.ts` after a gap's own `find()` has decided which
   * rows exist, so none of these can add or remove a row. Each is ABSENT when
   * it could not be read, never guessed: the presenter drops the fact rather
   * than printing a placeholder. Money is always in the currency named beside
   * it and never summed across currencies.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /** The currency of `paidAmount`/`paidAt`, where the item has none of its own. */
  paidCurrency?: string;
  /** Everything this client has paid the business, net of refunds, in ONE currency. */
  clientPaidTotal?: number;
  clientPaidCurrency?: string;
  /** How many separate jobs (bookings or invoices) that total is spread over. */
  clientPaidJobs?: number;
  /** The client's most recent settled payment, in its own currency. */
  lastPaymentAmount?: number;
  lastPaymentAt?: string;
  lastPaymentCurrency?: string;
  /** When the work behind an invoice was marked done, ISO. */
  workDoneAt?: string;
  /** When a held meeting was marked held, ISO (`outcome_at`). */
  heldAt?: string;
  /** A quote's own `valid_until`, where the gap does not already use `eventAt` for it. */
  validUntil?: string;
  /** When the client first opened the quote. */
  viewedAt?: string;
  /** When the quote was sent, where `since` is something else. */
  sentAt?: string;
  /** Chases already sent on this quote, oldest first (`proposal_reminder`). */
  chaseDates?: string[];
  /** The `valid_until` an extended quote had before it was moved. */
  extendedFrom?: string;
  /** The client's most recent OTHER quote, for "their last quote". */
  lastQuoteStatus?: string;
  lastQuoteTotal?: number;
  lastQuoteCurrency?: string;
  lastQuoteAt?: string;
  /** A session reminder already sent, read off the booking's own flags. */
  reminderDayBeforeSent?: boolean;
  reminderHoursBeforeSent?: boolean;
  /** The intake form: sent, reminded, returned. */
  intakeSentAt?: string;
  intakeRemindedAt?: string;
  intakeReturnedAt?: string;
  /** A refund that already happened on this booking (`booking_refunded`). */
  refundedAmount?: number;
  refundedAt?: string;
  /** `payments.refund.reason.<code>`, a key the card translates. */
  refundReasonKey?: string;
  /** Why a booking was called off: `cancel.reason.<code>`, and any note typed. */
  cancelReasonKey?: string;
  cancelNote?: string;
  /** The meeting was marked held before the booking was called off. */
  heldFirst?: boolean;
  /** What is blocked until a meeting is marked. */
  waitingOn?: Array<'quote' | 'billing'>;
  /** An invoice already exists for this booking, and its state. */
  invoiceRaised?: boolean;
  invoiceStatus?: string;
  /** A payment plan: its total, how many stages, and the earlier ones. */
  planTotal?: number;
  planStages?: number;
  stageNumber?: number;
  priorStages?: Array<{ number: number; status: string; amount: number; at?: string }>;
  /** A card is saved on the plan behind this stage. */
  cardOnFile?: boolean;
  /** Money this client owes on issued invoices, in one currency. */
  openMoney?: number;
  openMoneyCurrency?: string;
  openInvoiceNumber?: string;
  openInvoiceDueDate?: string;
  /** The service an enquiry named, kept apart from what they wrote. */
  serviceInterest?: string;
  /** What they wrote in the enquiry form, in their own words. */
  enquiryMessage?: string;
  /** The run of trouble on `client_needs_a_word`, as counts. */
  clientRefunds?: number;
  clientCancellations?: number;
  lastCancellationAt?: string;
  clientUpcoming?: number;
  upcomingDates?: string[];
  /**
   * The held send this row is (only `held_for_approval`, slice 7). Read from
   * the decision row, never from a press (SA condition on S6-D7): the sender
   * here is the one the gate recorded.
   */
  held?: HeldItemFacts;
}

/**
 * One held send as the card shows it (A2-R4): who would have sent what, why
 * it waits, and what the owner may do. Every field comes from the decision row
 * (`client_send_decisions`), read user-scoped.
 */
export interface HeldItemFacts {
  /** The decision row: what the release route is posted to. */
  decisionId: string;
  jobId: JobId;
  /** Who was about to send it (`chaser:chase_invoices`, `agent:...`). */
  sender: string;
  /** Why it waits, as codes the card translates (`held.reason.<code>`). */
  reasons: string[];
  heldAt: string;
  expiresAt: string;
  /** `expired`: the three days ran out and nothing was sent (D-4). */
  state: 'held' | 'expired';
  /** Send is offered: the job has a release path (invoice chase, quote follow-up). */
  releasable: boolean;
  /** Edit and send is offered: the release path takes an owner note for this message (section 2.3). */
  editable: boolean;
  /** The channel a payment reminder would have gone by, where it has one. */
  channel?: string;
  /** What the message was about, as stored on the hold: its subject, an invoice number, a quote title. */
  subject?: string;
  /**
   * The usual amount the check compared with (the median of paid invoices in
   * the same currency, slice 8), when it held for `amount_over_normal`. In the
   * row's own currency: the check never compares across currencies.
   */
  usual?: number;
}

export interface GapDefinition {
  id: GapId;

  /**
   * Who everyone is waiting on.
   *
   * `owner` gaps are errands and belong on the dashboard. `client` gaps are
   * news and belong in the briefing at most — the owner has already done their
   * part, and a card telling them to do it again is wrong.
   */
  blocksOn: 'owner' | 'client';

  /**
   * How long before it counts as stuck.
   *
   * Zero for the ones that are stuck the moment they exist: a quote nobody has
   * written is overdue immediately, because the client is already waiting.
   */
  staleAfterHours: number;

  action: GapAction;

  /**
   * Find them. Always scoped to this owner; never throws.
   *
   * `coverage` says what this owner's living agents are currently taking care
   * of, read once per pass. A gap whose work an agent is doing right now must
   * leave it out — the dashboard telling somebody to chase an invoice a robot
   * is chasing is how the card becomes noise. Most gaps have no agent and
   * ignore the argument entirely.
   */
  find(userId: string, now: Date, coverage: AgentCoverage): Promise<GapItem[]>;
}

/** A gap and what is currently in it. */
export interface GapResult {
  id: GapId;
  blocksOn: 'owner' | 'client';
  action: GapAction;
  count: number;
  /** A few, for naming. `count` is the truth about how many. */
  items: GapItem[];
}

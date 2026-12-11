/**
 * The invariant: a claimed row is dispatched exactly once.
 *
 * This is the test the queue pattern exists for. Everything else in the
 * dispatcher is a judgement call about when not to send; this is the one
 * property that, if it breaks, sends a real email to a real client twice in the
 * owner's name.
 *
 * `FOR UPDATE SKIP LOCKED` is modelled rather than executed — the RPC is
 * Postgres, and a unit test has none. What is asserted is that the runner's
 * SHAPE cannot double-send given a claim that behaves as SKIP LOCKED does:
 * a second concurrent claim gets a disjoint batch, and a row already terminal
 * is never handed out again.
 */

import {
  agentsOwnStatements,
  agentStatementStartsAfter,
  drainInsightActions,
  LEASE_SECONDS,
  MAX_ATTEMPTS,
  sendInvoiceChase,
} from '../InsightActionDispatchService';
import { preSendGate } from '@/lib/business-os/jobs/preSendGate';
import { insightActionRepository } from '@/lib/repositories/InsightActionRepository';

/*
 * The chase email now signs the invoice link it offers, and signing is fatal
 * without a secret by design — see `bookingTokenSecret`. Without this every
 * dispatch threw and the queue reported nothing sent, which looked exactly
 * like a broken claim. Same line as `sendMeetingReminder.test.ts`.
 */
process.env.BOOKING_TOKEN_SECRET =
  process.env.BOOKING_TOKEN_SECRET || 'test-signing-key';

/*
 * The one pre-send gate (Learning Loop Phase A 5a) lets every send through
 * here: this file is about what the send function does once it may send. The
 * gate's own decisions (including W-Q11, the queued advisor chase refused) are
 * proven in `lib/business-os/jobs/__tests__/preSendGate.test.ts`.
 */
jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);
/* The drain loads the resolver's facts once per user (Phase A 5b); the gate is
   mocked above, so the load only has to answer without reaching a repository. */
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({
  createHandlerFactsCache: () => async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
  loadHandlerFacts: async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

type SendResult = { sent: boolean; provider: 'resend' | 'none'; error?: string };
// Typed explicitly: inferred from the happy path alone, the mock could not
// express the failure case the retry test needs.
const sendEmail = jest.fn<Promise<SendResult>, unknown[]>(async () => ({ sent: true, provider: 'resend' }));
jest.mock('@/lib/notifications/emailTransport', () => ({
  sendEmail: (...args: unknown[]) => sendEmail(...(args as [])),
}));

jest.mock('@/lib/email/branding', () => ({
  resolveEmailBranding: async () => ({
    businessName: 'Test', primaryColor: '#000', secondaryColor: '#fff',
  }),
}));

jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: {
    findByUserId: async () => ({ data: { company_name: 'Test', language: 'en' }, error: null }),
  },
}));

/*
 * The invoice's status is a mutable the mock reads, reset before each test.
 *
 * An earlier version reassigned `paymentInvoiceRepository.findById` inside one
 * test. `restoreAllMocks` does not undo a plain property assignment, so the
 * paid invoice leaked into the next test and its send never happened — the
 * failure looked like the dispatcher losing a retry when it was the fixture.
 */
/*
 * `dueDate` is part of the fixture now, and it was `null`.
 *
 * A chase is refused outright for an invoice with no due date, or one not yet
 * due: not-yet-due is not late, and five real clients were chased for money
 * they did not owe yet before that check existed. So a test about SENDING has
 * to use an invoice that is genuinely overdue, and the refusals get their own
 * cases below.
 */
const PAST_DUE = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);

const invoiceState: { status: string; dueDate: string | null } = {
  status: 'sent',
  dueDate: PAST_DUE,
};

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: {
    findById: async (id: string) => ({
      data: {
        id, status: invoiceState.status, invoice_number: 'INV-1', amount: 100, currency: 'GBP',
        client_email: 'client@example.com', client_name: 'A Client',
        due_date: invoiceState.dueDate,
      },
      error: null,
    }),
  },
}));

const contactState: { data: Record<string, unknown> | null } = { data: null };
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: { findById: async () => ({ data: contactState.data, error: null }) },
}));

/** Per-table overrides for list reads (see the Supabase double). */
const tableRows: Record<string, unknown[]> = {};

/** Rows the lead-response queue would return for this contact. */
const leadResponseState: { rows: Array<{ id: string; kind: string }> } = { rows: [] };

/** The one profile column the booking reminder asks about. */
/*
 * `chase_invoices_enabled` is granted here because these tests are about the
 * DRAIN: one send per row, no double dispatch, a failed send left retryable.
 * Whether the owner agreed to chasing at all is `paymentReminderConsent`'s
 * subject, and leaving it absent would make every invoice action skip for the
 * one reason none of these tests is checking.
 */
const profileState = { meeting_reminder_enabled: false, chase_invoices_enabled: true };

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from(table: string) {
      const chain: Record<string, unknown> = {
        /* A table named in `tableRows` answers with its own rows; every other
           list read keeps the shared `leadResponseState.rows`. */
        then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
          resolve({ data: table in tableRows ? tableRows[table] : leadResponseState.rows, error: null }),
        // Routed by table: the booking reminder reads one profile row, every
        // other caller here reads a list.
        maybeSingle: async () => ({
          data: table === 'business_profiles' ? { ...profileState } : null,
          error: null,
        }),
      };
      for (const m of ['select', 'eq', 'gte', 'lt', 'in', 'order', 'limit']) chain[m] = () => chain;
      return chain;
    },
  },
}));

/** What the scheduling tables hold for the booking under test. */
const bookingState: { data: Record<string, unknown> | null } = { data: null };
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { findById: async () => ({ data: bookingState.data, error: null }) },
  schedulingServiceRepository: {
    findById: async () => ({ data: { service_name: 'Assessment' }, error: null }),
  },
}));

/** Whether the standing reminder already has a row for this booking. */
const standingReminder: {
  hasRow: boolean;
  any: { ok: boolean; found: boolean };
  anyCalls: unknown[][];
} = { hasRow: false, any: { ok: true, found: false }, anyCalls: [] };
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({
  leadResponseRepository: {
    hasRowFor: async () => standingReminder.hasRow,
    /* Per-meeting stand-down (SA S2): the ids it was asked about are recorded. */
    hasRowForAny: async (...args: unknown[]) => {
      standingReminder.anyCalls.push(args);
      return standingReminder.any;
    },
  },
}));

/* The business's timezone for the not-yet-due refusal; null is UTC. */
const zoneState: { zone: string | null } = { zone: null };
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: zoneState.zone, error: null }) },
}));

/** A minimal queue that behaves the way the RPCs do. */
function fakeQueue(rows: Array<Record<string, unknown>>) {
  const state = new Map(rows.map(r => [r.id as string, { ...r, status: 'pending' }]));

  return {
    state,
    reapStale: jest.fn(async () => []),
    /** Claims only `pending` rows and flips them, exactly as the RPC does. */
    claimDue: jest.fn(async (_runner: string, batch: number) => {
      const taken = [...state.values()].filter(r => r.status === 'pending').slice(0, batch);
      for (const r of taken) r.status = 'processing';
      return taken.map(r => ({ ...r }));
    }),
    markSent: jest.fn(async (id: string) => { state.get(id)!.status = 'sent'; }),
    markSkipped: jest.fn(async (id: string) => { state.get(id)!.status = 'skipped'; }),
    markFailed: jest.fn(async (id: string) => { state.get(id)!.status = 'pending'; }),
    countSentSince: jest.fn(async () => 0),
  };
}

function nudgeRow(id: string) {
  return {
    id, user_id: 'u1', kind: 'followup_nudge', process_id: 'send_followup_nudge',
    contact_id: 'c1', invoice_id: null, booking_id: null,
    payload: { reason: 'new_enquiry' }, attempts: 1, dedupe_key: `n-${id}`,
  };
}

/** A confirmed appointment two days out — well inside any reminder window. */
function futureBooking(overrides: Record<string, unknown> = {}) {
  return {
    id: 'b1',
    status: 'confirmed',
    start_time: new Date(Date.now() + 48 * 3_600_000).toISOString(),
    timezone: 'UTC',
    contact_id: 'c1',
    service_id: 's1',
    ...overrides,
  };
}

function bookingReminderRow(id: string) {
  return {
    id, user_id: 'u1', kind: 'booking_reminder', process_id: 'send_booking_reminders',
    invoice_id: null, contact_id: 'c1', booking_id: 'b1',
    payload: {}, attempts: 1, dedupe_key: `b-${id}`,
  };
}

function invoiceRow(id: string) {
  return {
    id, user_id: 'u1', kind: 'chase_invoice', process_id: 'chase_overdue_invoices',
    invoice_id: `inv-${id}`, contact_id: null, booking_id: null,
    payload: {}, attempts: 1, dedupe_key: `k-${id}`,
  };
}

describe('drainInsightActions', () => {
  let queue: ReturnType<typeof fakeQueue>;

  function install(rows: Array<Record<string, unknown>>) {
    queue = fakeQueue(rows);
    for (const method of ['reapStale', 'claimDue', 'markSent', 'markSkipped', 'markFailed', 'countSentSince'] as const) {
      jest.spyOn(insightActionRepository, method).mockImplementation(queue[method] as never);
    }
  }

  beforeEach(() => {
    invoiceState.status = 'sent';
    invoiceState.dueDate = PAST_DUE;
    contactState.data = null;
    leadResponseState.rows = [];
    profileState.meeting_reminder_enabled = false;
    profileState.chase_invoices_enabled = true;
    bookingState.data = futureBooking();
    standingReminder.hasRow = false;
    standingReminder.any = { ok: true, found: false };
    standingReminder.anyCalls = [];
    zoneState.zone = null;
    (preSendGate as jest.Mock).mockClear();
    sendEmail.mockClear();
    sendEmail.mockImplementation(async () => ({ sent: true, provider: 'resend' }));
  });
  afterEach(() => jest.restoreAllMocks());

  /*
   * The drain mechanics run on `booking_reminder` rows, a kind slice 5a does not
   * gate (SA CR5a-1). A queued `chase_invoice` row now reaches the gate as the
   * advisor and is refused (W-Q11), so it can no longer prove a send.
   */
  it('sends once per row and closes each one', async () => {
    contactState.data = { email: 'client@example.com', first_name: 'Dana' };
    install([bookingReminderRow('a'), bookingReminderRow('b')]);

    const result = await drainInsightActions();

    expect(result.sent).toBe(2);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect([...queue.state.values()].every(r => r.status === 'sent')).toBe(true);
  });

  it('never dispatches the same row twice, even when two runners overlap', async () => {
    /*
     * THE invariant. Two drains race; the claim hands each row to exactly one
     * of them. Without the claim — a plain `select pending` — both runs would
     * pick up both rows and every client would be emailed twice.
     */
    contactState.data = { email: 'client@example.com', first_name: 'Dana' };
    install([bookingReminderRow('a'), bookingReminderRow('b')]);

    const [first, second] = await Promise.all([drainInsightActions(), drainInsightActions()]);

    expect(first.sent + second.sent).toBe(2);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('does not re-claim a row that is already terminal', async () => {
    contactState.data = { email: 'client@example.com', first_name: 'Dana' };
    install([bookingReminderRow('a')]);

    await drainInsightActions();
    sendEmail.mockClear();
    const second = await drainInsightActions();

    // The terminal status IS the dedupe marker: the claim only selects pending.
    expect(second.claimed).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('reaps before it claims', async () => {
    install([bookingReminderRow('a')]);
    await drainInsightActions();

    expect(queue.reapStale).toHaveBeenCalledWith(LEASE_SECONDS, MAX_ATTEMPTS);
    const reapOrder = queue.reapStale.mock.invocationCallOrder[0];
    const claimOrder = queue.claimDue.mock.invocationCallOrder[0];
    // A row abandoned by a dead runner has to be eligible for THIS pass, not
    // the next one.
    expect(reapOrder).toBeLessThan(claimOrder);
  });

  it('skips rather than sends when the invoice has been paid', async () => {
    /*
     * The world moves between queueing and sending. Chasing somebody for money
     * they have already paid is the worst thing this queue could do, so the
     * check lives here, at the moment of sending, not at enqueue.
     */
    invoiceState.status = 'paid';

    install([invoiceRow('a')]);
    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuses an invoice that is not due yet', async () => {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE ONE THAT ALREADY HAPPENED TO REAL CLIENTS.
     *
     * A business agrees terms — the proposal's own `payment_terms_days`, the
     * business default, or thirty days — and `dueDateFromTerms` turns that into
     * the due date. Chasing before it arrives asks for money the client does
     * not owe yet, in the owner's name.
     *
     * Five invoices went out that way, by up to NINETEEN days, every one of
     * them selected by `CashRevenueAtRiskDetector`, which ages invoices by
     * `created_at` — when the bill was RAISED — rather than by when it falls
     * due. The selector was wrong; this is the place that cannot be.
     * ─────────────────────────────────────────────────────────────────────────
     */
    invoiceState.dueDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

    install([invoiceRow('a')]);
    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuses one falling due TODAY, rather than chasing it this morning', async () => {
    /* Whole days, on the footing `dueDateFromTerms` writes them. Somebody has
       until the end of the day they were given. */
    invoiceState.dueDate = new Date().toISOString().slice(0, 10);

    install([invoiceRow('a')]);
    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuses one with no due date at all', async () => {
    /* Without a due date there is no day to be late on, and guessing one from
       the issue date is how the early chases started. */
    invoiceState.dueDate = null;

    install([invoiceRow('a')]);
    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('stops at the daily cap', async () => {
    install([invoiceRow('a')]);
    queue.countSentSince.mockResolvedValue(999);

    const result = await drainInsightActions();

    expect(result.skipped).toBe(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('does not repeat a follow-up the lead-response queue has already sent', async () => {
    /*
     * The two queues say the same thing and neither knows the other exists.
     * Without this the lead gets an invitation, a chase five days later, and
     * then this nudge a week after that — the same message twice from one
     * business.
     */
    contactState.data = { id: 'c1', first_name: 'A', last_name: 'Lead', email: 'lead@example.com' };
    leadResponseState.rows = [{ id: 'lr1', kind: 'chase' }];

    install([nudgeRow('a')]);
    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends the nudge when nothing has chased that contact', async () => {
    contactState.data = { id: 'c1', first_name: 'A', last_name: 'Lead', email: 'lead@example.com' };
    leadResponseState.rows = [];

    install([nudgeRow('a')]);
    const result = await drainInsightActions();

    expect(result.sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });


  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE TWO REMINDERS MUST NOT BOTH FIRE.
   *
   * The card off, this insight-triggered one is the safety net that wakes when
   * the no-show detector spots a spike. The card on, every confirmed
   * appointment already gets a reminder at the owner's chosen lead time. With
   * both running a client gets two emails about one appointment — the exact
   * collision invoice chasing had, where the card and the payment reminders
   * both fired on day three.
   * ───────────────────────────────────────────────────────────────────────────
   */
  describe('against the standing meeting reminder', () => {
    it('sends when the card is off and nothing else has reminded them', async () => {
      contactState.data = { email: 'client@example.com', first_name: 'Dana' };
      install([bookingReminderRow('a')]);

      const result = await drainInsightActions();

      expect(result.sent).toBe(1);
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it('stands down while the card is on', async () => {
      contactState.data = { email: 'client@example.com', first_name: 'Dana' };
      profileState.meeting_reminder_enabled = true;
      install([bookingReminderRow('a')]);

      const result = await drainInsightActions();

      expect(result.sent).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('stands down for a booking the standing reminder already handled', async () => {
      /*
       * The owner switched the card off after it had already queued this one.
       * Reminders do not unsend themselves, so the safety net must not send a
       * second about the same appointment.
       */
      contactState.data = { email: 'client@example.com', first_name: 'Dana' };
      profileState.meeting_reminder_enabled = false;
      standingReminder.hasRow = true;
      install([bookingReminderRow('a')]);

      const result = await drainInsightActions();

      expect(result.sent).toBe(0);
      expect(result.skipped).toBe(1);
    });

    it('closes the row rather than leaving it to be retried forever', async () => {
      // A stand-down is a decision, not a failure. Left pending it would be
      // claimed again every run until it hit the attempt cap.
      contactState.data = { email: 'client@example.com', first_name: 'Dana' };
      profileState.meeting_reminder_enabled = true;
      install([bookingReminderRow('a')]);

      await drainInsightActions();

      expect(queue.state.get('a')!.status).toBe('skipped');
    });

    it('does not remind anyone about an appointment that was cancelled', async () => {
      contactState.data = { email: 'client@example.com', first_name: 'Dana' };
      bookingState.data = futureBooking({ status: 'cancelled' });
      install([bookingReminderRow('a')]);

      const result = await drainInsightActions();

      expect(result.sent).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('does not remind anyone about an appointment that has passed', async () => {
      contactState.data = { email: 'client@example.com', first_name: 'Dana' };
      bookingState.data = futureBooking({
        start_time: new Date(Date.now() - 3_600_000).toISOString(),
      });
      install([bookingReminderRow('a')]);

      const result = await drainInsightActions();

      expect(result.sent).toBe(0);
    });
  });

  it('leaves a failed send retryable rather than losing it', async () => {
    contactState.data = { email: 'client@example.com', first_name: 'Dana' };
    install([bookingReminderRow('a')]);
    sendEmail.mockImplementation(async () => ({ sent: false, provider: 'none', error: 'provider down' }));

    const result = await drainInsightActions();

    expect(result.failed).toBe(1);
    // Back to pending: a provider blip must not permanently lose a message.
    expect(queue.state.get('a')!.status).toBe('pending');
  });

  it('W-Q11: a queued advisor chase_invoice row drains to skipped, owned by another sender, and nothing is sent', async () => {
    /* The test gate refuses advisor senders exactly as the real one does
       (CR5a-1); the real gate's own decision is proven in preSendGate.test.ts. */
    install([invoiceRow('a')]);

    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(queue.state.get('a')!.status).toBe('skipped');
    expect(queue.markSkipped).toHaveBeenCalledWith('a', expect.stringMatching(/^owned_by:/));
    expect(sendEmail).not.toHaveBeenCalled();
  });
});


/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAFETY NET NAMES THE NEXT MEETING, AND CLAIMS IT (SA S2, ClickUp
 * 1gaepaw0wjg).
 *
 * The standing reminder now claims the gate per meeting (`meeting:<id>`). The
 * safety net claimed the booking, so the two no longer excluded each other,
 * and a row for a PAST session silenced the net for the next one. The fake
 * hands the meeting rows back through `leadResponseState.rows`, which is what
 * the Supabase double answers every list read with.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('the safety-net reminder, per meeting', () => {
  let queue: ReturnType<typeof fakeQueue>;
  function install(rows: Array<Record<string, unknown>>) {
    queue = fakeQueue(rows);
    for (const method of ['reapStale', 'claimDue', 'markSent', 'markSkipped', 'markFailed', 'countSentSince'] as const) {
      jest.spyOn(insightActionRepository, method).mockImplementation(queue[method] as never);
    }
  }
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const meetingRow = (id: string, start: string, status: string | null = null) =>
    ({ id, kind: 'meeting', booking_id: 'b1', start_time: start, end_time: null, meeting_status: status, session_number: 1, occurrence_number: 1 });

  beforeEach(() => {
    contactState.data = { email: 'client@example.com', first_name: 'Dana' };
    profileState.meeting_reminder_enabled = false;
    /* The booking's own hour is long gone: a make-up is what is ahead. */
    bookingState.data = futureBooking({ start_time: at(-13 * 24) });
    standingReminder.hasRow = false;
    standingReminder.any = { ok: true, found: false };
    standingReminder.anyCalls = [];
    (preSendGate as jest.Mock).mockClear();
    sendEmail.mockClear();
    sendEmail.mockImplementation(async () => ({ sent: true, provider: 'resend' }));
  });
  afterEach(() => {
    leadResponseState.rows = [];
    jest.restoreAllMocks();
  });

  it('reminds about the next meeting and claims the gate on it', async () => {
    leadResponseState.rows = [meetingRow('m-old', at(-13 * 24), 'no_show'), meetingRow('m-next', at(30))] as never;
    install([bookingReminderRow('a')]);

    const result = await drainInsightActions();

    /* The booking-clock rule said "appointment has passed" and sent nothing. */
    expect(result.sent).toBe(1);
    const entities = (preSendGate as jest.Mock).mock.calls.map(call => (call[0] as { entity: { id: string } }).entity.id);
    expect(entities).toEqual(['meeting:m-next']);
  });

  it('stands down only for the booking id or THIS meeting, never for a past session', async () => {
    leadResponseState.rows = [meetingRow('m-old', at(-13 * 24), 'held'), meetingRow('m-next', at(30))] as never;
    install([bookingReminderRow('a')]);

    await drainInsightActions();

    expect(standingReminder.anyCalls).toHaveLength(1);
    expect(standingReminder.anyCalls[0][3]).toEqual(['b1', 'm-next']);
  });

  it('stands down when the standing reminder has this meeting', async () => {
    leadResponseState.rows = [meetingRow('m-next', at(30))] as never;
    standingReminder.any = { ok: true, found: true };
    install([bookingReminderRow('a')]);

    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('stands down when that check cannot be read (SA S3)', async () => {
    leadResponseState.rows = [meetingRow('m-next', at(30))] as never;
    standingReminder.any = { ok: false, found: false };
    install([bookingReminderRow('a')]);

    const result = await drainInsightActions();

    expect(result.sent).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

/*
 * The invoice chase reads the BUSINESS's calendar (invoice SA review). In UTC
 * the day turns hours away from the owner's midnight, so an owner's press
 * could call an invoice overdue on its own due day.
 */
describe('sendInvoiceChase, on the business calendar', () => {
  afterEach(() => {
    jest.useRealTimers();
    zoneState.zone = null;
  });

  it('refuses an invoice due today in Los Angeles though UTC has moved on', async () => {
    /* 03:00 UTC on the 29th is 20:00 on the 28th in Los Angeles. Only the
       clock is faked; the promise machinery runs as normal. */
    jest.useFakeTimers({
      now: new Date('2026-10-29T03:00:00.000Z'),
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'],
    });
    zoneState.zone = 'America/Los_Angeles';
    invoiceState.status = 'sent';
    invoiceState.dueDate = '2026-10-28';

    const outcome = await sendInvoiceChase('inv-1', 'u1', undefined, { askedByAPerson: true, sender: 'owner' });

    expect(outcome).toMatchObject({ sent: false, skipped: true, reason: 'not due until 2026-10-28' });
  });
});

describe('agentStatementStartsAfter', () => {
  it('is day 7 on the default schedule (overdue reminders on 3 and 7), so the agent lists day 8 on', () => {
    expect(agentStatementStartsAfter([3, 7])).toBe(7);
  });

  it('follows a business whose chaser runs later than the agent floor', () => {
    /* The old fixed seven would list a day-9 invoice the chaser still owns. */
    expect(agentStatementStartsAfter([3, 10])).toBe(10);
  });

  it('never starts before the agent floor', () => {
    expect(agentStatementStartsAfter([1, 3])).toBe(7);
  });
});


/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE AGENT'S WEEKLY CADENCE COUNTS ONLY ITS OWN STATEMENTS (owner decision
 * 2026-12-09: chaser on days 3 and 7, agent from day 8, never two invoice
 * emails to one client within 3 days, that spacing enforced by the pre-send
 * gate, which is mocked as passing here).
 *
 * It counted the chaser's reminders too, so the chaser's day-7 reminder pushed
 * the agent's first statement to day 14.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('the agent cadence', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

  beforeEach(() => {
    profileState.chase_invoices_enabled = true;
    invoiceState.status = 'sent';
    /* Ten days past due today. */
    invoiceState.dueDate = daysAgo(10).slice(0, 10);
    tableRows.payment_plan_installments = [];
    tableRows.payment_invoices = [];
  });
  afterEach(() => {
    for (const key of Object.keys(tableRows)) delete tableRows[key];
  });

  it('on day 10 the chaser\'s day-7 reminder does not hold the agent back', async () => {
    /* The chaser's day-7 reminder, three days ago: no `via: 'invoice_chase'`. */
    tableRows.payment_reminders = [{ id: 'r-chaser', metadata: { daysOverdue: 7 } }];

    const outcome = await sendInvoiceChase('inv-1', 'u1', undefined, { sender: 'agent:chase_overdue_invoices' });

    /* Whatever the send itself does in this double, the cadence did not stop it. */
    expect(String((outcome as { reason?: string }).reason ?? '')).not.toMatch(/already chased/);
  });

  it('on day 12, after the agent\'s own day-10 statement, it is refused', async () => {
    tableRows.payment_reminders = [
      { id: 'r-chaser', metadata: { daysOverdue: 7 } },
      { id: 'r-agent', metadata: { via: 'invoice_chase', daysOverdue: 10, sender: 'agent:chase_overdue_invoices' } },
    ];

    const outcome = await sendInvoiceChase('inv-1', 'u1', undefined, { sender: 'agent:chase_overdue_invoices' });

    expect(outcome).toMatchObject({ sent: false, skipped: true, reason: 'already chased within 7 days' });
  });

  it('an owner\'s press does not count toward the agent cadence', () => {
    expect(
      agentsOwnStatements([
        { metadata: { via: 'invoice_chase', askedByAPerson: true } },
        { metadata: { via: 'invoice_chase', sender: 'owner' } },
        { metadata: { daysOverdue: 7 } },
        { metadata: null },
      ])
    ).toHaveLength(0);
  });
});

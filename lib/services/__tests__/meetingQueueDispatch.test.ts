/**
 * Reminders and auto-completions are queued and resolved per MEETING.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ClickUp 1gaepaw0wjg. Both kinds were keyed on the BOOKING: one row per
 * booking per kind for ever, the booking's first hour as the clock, and the
 * completion closing the whole booking. So booking 122bde3a (reminded Nov 25
 * for Nov 26, a no-show, made up on Dec 10) could never be reminded about
 * Dec 10, a package's later sessions were never reminded at all, and one
 * session would have closed a package.
 *
 * Each case here would have failed under the old dispatcher. The database is a
 * small in-memory fake that applies `eq` / `in` / `is` filters, so a query that
 * stopped scoping by owner or by id would show up as a wrong answer.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({
  createHandlerFactsCache: () => async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
  loadHandlerFacts: async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
}));

type Row = Record<string, unknown>;

/** The fake database: table name to rows. */
const mockDb: Record<string, Row[]> = {};

jest.mock('@/lib/supabaseServer', () => {
  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    const rows = () => (mockDb[table] ?? []).filter(row => filters.every(test => test(row)));
    /* A chainable stand-in for the PostgREST builder; `any` because each
       method returns the same object and the real builder's generics add
       nothing to a fake. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api: any = {
      select: () => api,
      order: () => api,
      limit: () => api,
      not: () => api,
      eq: (col: string, value: unknown) => {
        filters.push(row => row[col] === value);
        return api;
      },
      in: (col: string, values: unknown[]) => {
        filters.push(row => values.includes(row[col]));
        return api;
      },
      is: (col: string, value: unknown) => {
        filters.push(row => (row[col] ?? null) === value);
        return api;
      },
      gte: (col: string, value: string) => {
        filters.push(row => String(row[col]) >= value);
        return api;
      },
      lt: (col: string, value: string) => {
        filters.push(row => String(row[col]) < value);
        return api;
      },
      lte: (col: string, value: string) => {
        filters.push(row => String(row[col]) <= value);
        return api;
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null }),
    };
    return api;
  }
  return { supabaseServer: { from: (table: string) => query(table) } };
});

const claimDue = jest.fn();
const markSent = jest.fn();
const markSkipped = jest.fn();
const defer = jest.fn();
const enqueue = jest.fn();
const findRowFor = jest.fn();
const hasRowFor = jest.fn();
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({
  leadResponseRepository: {
    reapStale: async () => 0,
    claimDue: (...a: unknown[]) => claimDue(...a),
    markSent: (...a: unknown[]) => markSent(...a),
    markSkipped: (...a: unknown[]) => markSkipped(...a),
    defer: (...a: unknown[]) => defer(...a),
    enqueue: (...a: unknown[]) => enqueue(...a),
    findRowFor: (...a: unknown[]) => findRowFor(...a),
    hasRowFor: (...a: unknown[]) => hasRowFor(...a),
  },
}));

/**
 * The queue as the dispatcher sees it within one run: claimed rows go
 * `processing`, and `markSent` / `markSkipped` settle them, so `findRowFor`
 * answers from live state the way the table would.
 */
const queueState = new Map<string, Row>();
function claim(rows: Row[]) {
  for (const row of rows) queueState.set(row.id as string, { ...row, status: 'processing' });
  claimDue.mockResolvedValue(rows.map(row => ({ ...row, status: 'processing' })));
}

const complete = jest.fn();
const setMeetingOutcome = jest.fn();
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: {
    complete: (...a: unknown[]) => complete(...a),
    setMeetingOutcome: (...a: unknown[]) => setMeetingOutcome(...a),
  },
}));

jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { create: jest.fn(async () => ({ data: { id: 'a1' }, error: null })) },
}));

const sendMeetingReminder = jest.fn();
jest.mock('@/lib/services/BookingEmailService', () => ({
  BookingEmailService: {
    sendMeetingReminder: (...a: unknown[]) => sendMeetingReminder(...a),
    sendIntakeFormRequest: jest.fn(),
  },
  getBusinessLocale: async () => 'en',
}));

jest.mock('@/lib/business-os/gaps/automationApplies', () => ({ automationApplies: async () => true }));
const findGaps = jest.fn();
jest.mock('@/lib/business-os/gaps/findGaps', () => ({ findGaps: (...a: unknown[]) => findGaps(...a) }));
jest.mock('@/lib/services/LeadBookingLinkService', () => ({ sendBookingLink: jest.fn() }));
jest.mock('@/lib/services/InvoiceDeliveryService', () => ({ sendInvoice: jest.fn() }));
jest.mock('@/lib/services/ProposalSendService', () => ({ sendQuoteReminder: jest.fn() }));

import { dispatchLeadResponses } from '../LeadResponseDispatchService';
import { preSendGate } from '@/lib/business-os/jobs/preSendGate';

const HOUR = 60 * 60 * 1000;
/* One base for the whole file, so `at(20)` is the same instant every time it
   is written: the dispatcher compares a booking's hour to a meeting's exactly. */
const BASE = Date.now();
const at = (offsetHours: number) => new Date(BASE + offsetHours * HOUR).toISOString();

const PROFILE: Row = {
  user_id: 'u1',
  meeting_reminder_enabled: true,
  auto_complete_meetings_enabled: true,
  meeting_reminder_notify_client: true,
  meeting_reminder_notify_owner: false,
  meeting_reminder_hours_before: 24,
};

function queueRow(kind: 'meeting_reminder' | 'meeting_complete', entityId: string, extra: Row = {}): Row {
  return {
    id: `row-${entityId}-${kind}`,
    user_id: 'u1',
    contact_id: 'c1',
    kind,
    status: 'processing',
    entity_id: entityId,
    attempts: 0,
    next_attempt_at: at(-1),
    created_at: at(-2),
    ...extra,
  };
}

function meeting(id: string, start: string, extra: Row = {}): Row {
  return {
    id,
    user_id: 'u1',
    booking_id: 'b1',
    start_time: start,
    end_time: null,
    meeting_status: null,
    session_number: null,
    occurrence_number: 1,
    outcome_by: null,
    outcome_at: null,
    ...extra,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.business_profiles = [PROFILE];
  mockDb.scheduling_bookings = [];
  mockDb.scheduling_meetings = [];
  queueState.clear();
  claimDue.mockResolvedValue([]);
  /* Tri-state, as the repository answers (SA S3): read from the live queue. */
  findRowFor.mockImplementation(async (_user: string, kind: string, contactId: string, entityId: string) => {
    const row = [...queueState.values()].find(
      r => r.kind === kind && r.contact_id === contactId && r.entity_id === entityId
    );
    return { ok: true, row: row ? { id: row.id, status: row.status, sent_at: row.sent_at ?? null, next_attempt_at: row.next_attempt_at ?? null, created_at: row.created_at ?? null } : null };
  });
  markSent.mockImplementation(async (id: string) => {
    const row = queueState.get(id);
    if (row) Object.assign(row, { status: 'sent', sent_at: new Date().toISOString() });
  });
  markSkipped.mockImplementation(async (id: string) => {
    const row = queueState.get(id);
    if (row) row.status = 'skipped';
  });
  hasRowFor.mockResolvedValue(false);
  enqueue.mockResolvedValue({ data: { id: 'new' }, error: null });
  sendMeetingReminder.mockResolvedValue({ sent: true });
  setMeetingOutcome.mockResolvedValue({ data: { bookingId: 'b1', sessionNumber: 2, startTime: null }, error: null });
  complete.mockResolvedValue({ data: { id: 'b1' }, error: null });
  findGaps.mockResolvedValue([]);
});

const gateEntities = () =>
  (preSendGate as jest.Mock).mock.calls.map(call => (call[0] as { entity: { id: string } }).entity.id);

describe('meeting_reminder, resolved per meeting', () => {
  it('a moved meeting gets its reminder at the new hour (booking 122bde3a)', async () => {
    /* Booked for 13 days ago, missed, moved once, made up tomorrow. */
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(-13 * 24), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [
      meeting('m1', at(-13 * 24), { meeting_status: 'no_show' }),
      meeting('m2', at(-9 * 24), { meeting_status: 'moved', session_number: 1 }),
      meeting('m3', at(20), { session_number: 1, occurrence_number: 2 }),
    ];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 'm3')]);

    await dispatchLeadResponses({ sweep: false });

    /* The old dispatcher read the booking's hour and stopped: `appointment_passed`. */
    expect(markSkipped).not.toHaveBeenCalled();
    expect(sendMeetingReminder).toHaveBeenCalledWith(
      'b1',
      'u1',
      expect.objectContaining({ meeting: expect.objectContaining({ id: 'm3', startTime: at(20) }) })
    );
    expect(markSent).toHaveBeenCalledTimes(1);
  });

  it('each session of a series gets its own reminder, claimed per meeting', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: null, contact_id: 'c1' }];
    mockDb.scheduling_meetings = [
      meeting('s2', at(10), { session_number: 2 }),
      meeting('s3', at(20), { session_number: 3 }),
    ];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 's2'), queueRow('meeting_reminder', 's3')]);

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).toHaveBeenCalledTimes(2);
    expect(sendMeetingReminder.mock.calls.map(call => (call[2] as { meeting: { id: string } }).meeting.id)).toEqual(['s2', 's3']);
    /* Keyed on the booking, session three would be refused as a double of two. */
    expect(gateEntities()).toEqual(['meeting:s2', 'meeting:s3']);
  });

  it('a meeting moved since it was queued sends nothing', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20), { meeting_status: 'moved' })];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 'm1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-m1-meeting_reminder', 'meeting_moved', undefined);
  });

  it('stands down where a booking-keyed row already SENT for this very hour', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20))];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 'm1', { next_attempt_at: at(-4) })]);
    findRowFor.mockResolvedValue({ ok: true, row: { id: 'old', status: 'sent', sent_at: at(-4), next_attempt_at: at(-4), created_at: at(-5) } });

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-m1-meeting_reminder', 'already_reminded', undefined);
  });
});

describe('meeting_reminder rows queued per BOOKING before the change', () => {
  it('still send for an ordinary booking, about the live meeting at its hour', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20))];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 'b1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).toHaveBeenCalledWith('b1', 'u1', expect.objectContaining({ meeting: expect.objectContaining({ id: 'm1', startTime: at(20) }) }));
    /* Claimed as it always was, on the booking. */
    expect(gateEntities()).toEqual(['b1']);
  });

  it('still send for a legacy booking with no meeting rows, on its own clock', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 'b1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).toHaveBeenCalledTimes(1);
    expect(sendMeetingReminder.mock.calls[0][2]).not.toHaveProperty('meeting');
  });

  it('send nothing when the booking hour was moved by its meeting (the meeting row will)', async () => {
    /* The booking says tomorrow 07:00; the live meeting is 09:00. Sending
       would name an hour nobody holds. */
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [
      meeting('m1', at(20), { meeting_status: 'moved' }),
      meeting('m2', at(22), { occurrence_number: 2 }),
    ];
    claimDue.mockResolvedValue([queueRow('meeting_reminder', 'b1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-b1-meeting_reminder', 'meeting_moved', undefined);
  });
});

describe('meeting_complete answers one meeting', () => {
  it('marks one session of a package, never the package', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: null, contact_id: 'c1', timezone: null }];
    mockDb.scheduling_meetings = [
      meeting('s1', at(-72), { meeting_status: 'held', session_number: 1 }),
      meeting('s2', at(-14), { session_number: 2 }),
      meeting('s3', at(150), { session_number: 3 }),
    ];
    claimDue.mockResolvedValue([queueRow('meeting_complete', 's2')]);

    await dispatchLeadResponses({ sweep: false });

    expect(setMeetingOutcome).toHaveBeenCalledWith('s2', 'u1', 'held', 'system');
    /* The old path: `complete(booking)`, which closes every session. */
    expect(complete).not.toHaveBeenCalled();
    expect(markSent).toHaveBeenCalledTimes(1);
  });

  it('never closes a meeting that has not happened yet', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(-13 * 24), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m3', at(20), { session_number: 1, occurrence_number: 2 })];
    claimDue.mockResolvedValue([queueRow('meeting_complete', 'm3')]);

    await dispatchLeadResponses({ sweep: false });

    expect(setMeetingOutcome).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-m3-meeting_complete', 'not_yet_past', undefined);
  });

  it('a single ordinary appointment still completes through the booking', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(-14), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(-14))];
    claimDue.mockResolvedValue([queueRow('meeting_complete', 'm1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(complete).toHaveBeenCalledWith('b1', 'u1', 'system');
    expect(setMeetingOutcome).not.toHaveBeenCalled();
  });

  it('an old booking-keyed row answers the earliest started session, not the booking', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: null, contact_id: 'c1' }];
    mockDb.scheduling_meetings = [
      meeting('s1', at(-30), { session_number: 1 }),
      meeting('s2', at(100), { session_number: 2 }),
    ];
    claimDue.mockResolvedValue([queueRow('meeting_complete', 'b1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(setMeetingOutcome).toHaveBeenCalledWith('s1', 'u1', 'held', 'system');
    expect(complete).not.toHaveBeenCalled();
  });

  it('an old booking-keyed row on a legacy booking completes the booking, as before', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(-14), contact_id: 'c1' }];
    claimDue.mockResolvedValue([queueRow('meeting_complete', 'b1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(complete).toHaveBeenCalledWith('b1', 'u1', 'system');
  });
});

describe('the sweep queues one row per meeting', () => {
  const upcoming = (items: Row[]) =>
    findGaps.mockImplementation(async (_user: string, options: { only: string[] }) =>
      options.only.includes('meeting_upcoming') ? [{ id: 'meeting_upcoming', count: items.length, items }] : []
    );

  it('two sessions of one booking are two queue rows', async () => {
    upcoming([
      { contactId: 'c1', name: 'Dana', since: at(-500), eventAt: at(10), entityId: 'b1', meetingId: 's2' },
      { contactId: 'c1', name: 'Dana', since: at(-500), eventAt: at(20), entityId: 'b1', meetingId: 's3' },
    ]);

    await dispatchLeadResponses();

    const queued = enqueue.mock.calls
      .map(call => call[0] as { kind: string; entityId: string })
      .filter(call => call.kind === 'meeting_reminder')
      .map(call => call.entityId);
    expect(queued).toEqual(['s2', 's3']);
  });

  it('does not queue a meeting an old booking-keyed reminder already covered', async () => {
    upcoming([{ contactId: 'c1', name: 'Dana', since: at(-500), eventAt: at(20), entityId: 'b1', meetingId: 'm1' }]);
    /* Sent four hours ago, for this hour, on a 24-hour lead. */
    findRowFor.mockResolvedValue({ ok: true, row: { id: 'old', status: 'sent', sent_at: at(-4), next_attempt_at: at(-4), created_at: at(-5) } });

    await dispatchLeadResponses();

    expect(enqueue.mock.calls.filter(call => (call[0] as { kind: string }).kind === 'meeting_reminder')).toHaveLength(0);
  });

  it('a legacy item with no meeting keeps the booking as the queue entity', async () => {
    upcoming([{ contactId: 'c1', name: 'Dana', since: at(-500), eventAt: at(20), entityId: 'b1' }]);

    await dispatchLeadResponses();

    const queued = enqueue.mock.calls.map(call => call[0] as { kind: string; entityId: string });
    expect(queued.filter(call => call.kind === 'meeting_reminder').map(call => call.entityId)).toEqual(['b1']);
  });
});

/*
 * SA S3: the two stand-down reads in front of a reminder are tri-state. A
 * legacy row and a meeting row for one appointment, drained together, send
 * exactly once whichever drains first; a read that fails defers the row.
 */
describe('the hand-over is exact', () => {
  it.each([
    ['legacy first', ['legacy', 'meeting']],
    ['meeting first', ['meeting', 'legacy']],
  ])('a legacy row and a meeting row drained in one batch send once (%s)', async (_label, order) => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20))];
    const rows: Record<string, Row> = {
      legacy: queueRow('meeting_reminder', 'b1'),
      meeting: queueRow('meeting_reminder', 'm1'),
    };
    claim(order.map(name => rows[name]));

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).toHaveBeenCalledTimes(1);
  });

  it('a read error on the old-row check defers rather than risking a second send', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20))];
    claim([queueRow('meeting_reminder', 'm1')]);
    findRowFor.mockResolvedValue({ ok: false });

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(defer).toHaveBeenCalledTimes(1);
  });

  it('a read error on the meeting-row check, for an old row, defers too', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20))];
    claim([queueRow('meeting_reminder', 'b1')]);
    findRowFor.mockResolvedValue({ ok: false });

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(defer).toHaveBeenCalledTimes(1);
  });
});

describe('what a queued id may reach', () => {
  it("another account's meeting id ends as booking_gone, touching nothing", async () => {
    mockDb.scheduling_bookings = [{ id: 'b9', user_id: 'u2', status: 'confirmed', start_time: at(-14), contact_id: 'c9' }];
    mockDb.scheduling_meetings = [meeting('m9', at(-14), { user_id: 'u2', booking_id: 'b9' })];
    claim([queueRow('meeting_complete', 'm9'), queueRow('meeting_reminder', 'm9')]);

    await dispatchLeadResponses({ sweep: false });

    expect(setMeetingOutcome).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-m9-meeting_complete', 'booking_gone', undefined);
    expect(markSkipped).toHaveBeenCalledWith('row-m9-meeting_reminder', 'booking_gone', undefined);
  });
});

describe('an old booking-keyed completion respects the wait (SA S4)', () => {
  it('does not mark a session that ended an hour ago', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: null, contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('s1', at(-2), { session_number: 1, end_time: at(-1) })];
    claim([queueRow('meeting_complete', 'b1')]);

    await dispatchLeadResponses({ sweep: false });

    expect(setMeetingOutcome).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-b1-meeting_complete', 'not_yet_past', undefined);
  });
});

/*
 * SA C1. The meeting's due moment is its start minus the owner's lead hours
 * (`whenDue`), never the row's `next_attempt_at`: a deferred or retried row has
 * a later one, which made an old reminder sent on time look too early.
 */
describe('the due moment is the meeting\'s, not the row\'s', () => {
  it('a meeting row pushed later by retries does not send when an old row already sent on time', async () => {
    mockDb.scheduling_bookings = [{ id: 'b1', user_id: 'u1', status: 'confirmed', start_time: at(20), contact_id: 'c1' }];
    mockDb.scheduling_meetings = [meeting('m1', at(20))];
    /* Due at -4h on a 24-hour lead; deferred twice, now next tried at -0.5h. */
    claim([queueRow('meeting_reminder', 'm1', { next_attempt_at: at(-0.5), attempts: 2 })]);
    /* The old booking-keyed reminder went out on time, four hours ago. */
    findRowFor.mockResolvedValue({ ok: true, row: { id: 'old', status: 'sent', sent_at: at(-4), next_attempt_at: at(-4), created_at: at(-5) } });

    await dispatchLeadResponses({ sweep: false });

    expect(sendMeetingReminder).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledWith('row-m1-meeting_reminder', 'already_reminded', undefined);
  });
});

/**
 * The gap for a meeting nobody has said happened.
 *
 * Marking a meeting was optional admin with no consequence, so most are never
 * marked — and three things depend on it, each failing silently: a quoted job
 * cannot move to its price, the no-show rate is unknowable, and under
 * per-session billing the session is never invoiced.
 *
 * What these assert is the two edges. It must not nag about a meeting the owner
 * may still be in, and it must stop asking the moment they answer — because a
 * card that keeps asking an answered question is the one owners learn to ignore.
 *
 * Everything outside the definition is mocked. No network, no DB.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {
  scheduling_bookings: [],
  crm_contacts: [],
  scheduling_meetings: [],
};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'then') {
              /* `tables.__fail` names tables whose read errors, for the
                 "a failed read never hides a question" cases. */
              const fails = (tables.__fail ?? []).some(row => row.table === table);
              return (resolve: (v: unknown) => unknown) =>
                resolve(fails ? { data: null, error: { message: 'read failed' } } : { data: tables[table] ?? [], error: null });
            }
            return () => builder;
          },
        }
      );
      return builder;
    },
  },
}));

import { readFileSync } from 'fs';
import { join } from 'path';

import { findGaps } from '../findGaps';

const NOW = new Date('2026-10-02T12:00:00.000Z');
/** Yesterday morning: past, and past the twelve-hour wait. */
const YESTERDAY = '2026-10-01T10:00:00.000Z';
/** Two hours ago: past, but the owner may have only just walked out. */
const JUST_NOW = '2026-10-02T10:00:00.000Z';

function booking(overrides: Row = {}): Row {
  return {
    id: 'b1',
    contact_id: 'c1',
    start_time: YESTERDAY,
    status: 'confirmed',
    service: { service_name: 'Consultation' },
    ...overrides,
  };
}

const CONTACT = { id: 'c1', first_name: 'Dana', last_name: 'Levi', email: 'dana@example.com' };

async function run() {
  const [gap] = await findGaps('user-1', { only: ['meeting_unmarked'], now: NOW });
  return gap;
}

beforeEach(() => {
  tables.scheduling_bookings = [];
  tables.crm_contacts = [CONTACT];
  tables.scheduling_meetings = [];
  tables.__fail = [];
});

describe('meeting_unmarked', () => {
  it('asks about a meeting whose time has passed', async () => {
    tables.scheduling_bookings = [booking()];

    const gap = await run();

    expect(gap.count).toBe(1);
    expect(gap.blocksOn).toBe('owner');
    expect(gap.action).toBe('mark_meeting');
    expect(gap.items[0]).toMatchObject({
      contactId: 'c1',
      name: 'Dana Levi',
      // The service, so the row says which meeting it is asking about.
      note: 'Consultation',
      // The START time: what the owner recognises, and what the wait measures.
      since: YESTERDAY,
      entityId: 'b1',
    });
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE WAIT RUNS FROM THE END OF THE MEETING, NOT ITS START.
   *
   * It used to be twelve hours from the start, which charged the delay to the
   * wrong moment twice: a long session was asked about while it was still
   * running, and a 15:30 appointment did not become a row until 03:30 the next
   * morning — so the evening glance at the card, which is when an owner closes
   * off the day, showed nothing about the day they had just worked.
   *
   * `since` is still the START, because that is what the row says and what the
   * owner recognises. `staleFrom` is what the window measures.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it('says nothing about a meeting that is still running', async () => {
    // Started an hour ago, ends an hour from now.
    tables.scheduling_bookings = [
      booking({ start_time: '2026-10-02T11:00:00.000Z', end_time: '2026-10-02T13:00:00.000Z' }),
    ];

    expect((await run())?.count ?? 0).toBe(0);
  });

  it('waits a short grace after it ends, so nobody is nagged on the way out', async () => {
    // Ended half an hour ago: past, but the owner may still be walking out.
    tables.scheduling_bookings = [
      booking({ start_time: JUST_NOW, end_time: '2026-10-02T11:30:00.000Z' }),
    ];

    expect((await run())?.count ?? 0).toBe(0);
  });

  /*
   * The case the change exists for. Under the old rule this meeting became a
   * row at 03:30 the following morning; it is now there for the evening.
   */
  it('asks about an afternoon meeting the same evening', async () => {
    tables.scheduling_bookings = [
      booking({ start_time: '2026-10-02T08:00:00.000Z', end_time: '2026-10-02T09:00:00.000Z' }),
    ];

    const gap = await run();
    expect(gap.count).toBe(1);
    // Still named by when it STARTED, which is how the owner refers to it.
    expect(gap.items[0]).toMatchObject({ since: '2026-10-02T08:00:00.000Z' });
  });

  /* A booking with no end recorded keeps the old basis rather than never
     becoming stale at all. */
  it('falls back to the start when no end was recorded', async () => {
    tables.scheduling_bookings = [booking({ start_time: YESTERDAY })];

    expect((await run()).count).toBe(1);
  });

  it('asks about a pending booking too — it can still be marked', async () => {
    tables.scheduling_bookings = [booking({ status: 'pending' })];

    expect((await run()).count).toBe(1);
  });

  it('one row per meeting, because two answers may differ', async () => {
    // One was held, one was missed; collapsing them would hide a decision.
    tables.scheduling_bookings = [
      booking({ id: 'b1' }),
      booking({ id: 'b2', start_time: '2026-09-28T10:00:00.000Z' }),
    ];

    const gap = await run();
    expect(gap.count).toBe(2);
    expect(gap.items.map(i => i.entityId)).toEqual(['b1', 'b2']);
  });

  it('survives a booking whose service could not be read', async () => {
    tables.scheduling_bookings = [booking({ service: null })];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0].note).toBeUndefined();
  });

  it('says nothing when there is nothing to ask about', async () => {
    expect(await run()).toBeUndefined();
  });
});

/*
 * The clauses above this harness cannot reach.
 *
 * The Supabase mock answers every builder call with the same rows, so a filter
 * applied IN THE QUERY is invisible to the tests above — they exercise the
 * mapping and the twelve-hour wait, which `findGaps` applies in JavaScript.
 * Three things that matter are query-level, so they are asserted at the source:
 * which statuses can still be marked, that a product with no time is not asked
 * about, and the age floor that stops a year of legacy rows becoming a count
 * that never moves.
 */
describe('the query, read at the source', () => {
  const source = readFileSync(
    join(process.cwd(), 'lib', 'business-os', 'gaps', 'definitions.ts'),
    'utf8'
  );
  const definition = source.slice(
    source.indexOf("id: 'meeting_unmarked'"),
    source.indexOf('export const GAP_DEFINITIONS')
  );

  it('asks only about bookings that can still be marked', () => {
    expect(definition).toContain(".in('status', ['confirmed', 'pending'])");
  });

  it('never asks about a sale with no meeting in it', () => {
    expect(definition).toContain(".not('start_time', 'is', null)");
  });

  it('stops asking once it is too old to answer', () => {
    expect(definition).toContain('UNMARKED_MAX_AGE_DAYS');
    expect(source).toContain('const UNMARKED_MAX_AGE_DAYS = 90');
  });
});

/*
 * ClickUp 1gaepaw0wjg. A paid booking for Nov 26; that hour was marked a
 * no-show, and the owner then moved the appointment to Dec 10. The move writes
 * the new hour as a MEETING and re-derives the booking's `meeting_status` to
 * null (something is still to come), but the booking's own `start_time` stays
 * on Nov 26. Read alone, that asked "Did it happen?" about Nov 26, the day
 * after the owner gave the client a new date.
 */
describe('the hour asked about is the next meeting nobody has answered', () => {
  const MISSED = '2026-09-20T08:00:00.000Z';
  const NEXT_WEEK = '2026-10-09T09:30:00.000Z';

  it('says nothing while the moved-to meeting is still ahead', async () => {
    tables.scheduling_bookings = [booking({ start_time: MISSED, end_time: '2026-09-20T09:00:00.000Z' })];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: MISSED, end_time: '2026-09-20T09:00:00.000Z', meeting_status: 'no_show' },
      { id: 'm2', booking_id: 'b1', start_time: '2026-09-24T07:00:00.000Z', end_time: '2026-09-24T08:00:00.000Z', meeting_status: 'moved' },
      { id: 'm3', booking_id: 'b1', start_time: NEXT_WEEK, end_time: '2026-10-09T10:30:00.000Z', meeting_status: null },
    ];

    expect((await run())?.count ?? 0).toBe(0);
  });

  it('asks about the moved-to meeting once it has passed, by its own time', async () => {
    tables.scheduling_bookings = [booking({ start_time: MISSED, end_time: '2026-09-20T09:00:00.000Z' })];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: MISSED, end_time: '2026-09-20T09:00:00.000Z', meeting_status: 'no_show' },
      { id: 'm2', booking_id: 'b1', start_time: YESTERDAY, end_time: '2026-10-01T11:00:00.000Z', meeting_status: null },
    ];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ since: YESTERDAY, entityId: 'b1', meetingId: 'm2' });
  });

  it('asks only about the package session that has passed, not the one ahead', async () => {
    tables.scheduling_bookings = [booking({ start_time: MISSED })];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: NEXT_WEEK, end_time: null, meeting_status: null },
      { id: 'm2', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null },
    ];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ since: YESTERDAY, meetingId: 'm2' });
  });

  /*
   * Changed with the per-meeting rule: where the booking HAS meetings, they are
   * the truth, so every one answered means nothing to ask. The booking's own
   * clock is only for a booking with no meeting rows (see the next describe).
   */
  it('asks nothing when every meeting of the booking is answered', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: 'held' },
    ];

    expect((await run())?.count ?? 0).toBe(0);
  });
});

/*
 * ONE ROW PER UNANSWERED PAST MEETING (owner decision, ClickUp 1gaepaw0wjg).
 *
 * Each case below would have been wrong under the booking-clock rule, which
 * asked once per booking about `start_time`.
 */
describe('one row per unanswered meeting', () => {
  const MONTHS_AGO = '2026-06-01T08:00:00.000Z';
  const LAST_WEEK = '2026-09-25T08:00:00.000Z';
  const THREE_DAYS_AGO = '2026-09-29T08:00:00.000Z';

  it('a single meeting is asked about once, with its meeting id', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: YESTERDAY, end_time: '2026-10-01T11:00:00.000Z', meeting_status: null },
    ];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ since: YESTERDAY, staleFrom: '2026-10-01T11:00:00.000Z', meetingId: 'm1' });
    /* Not a series: no "Session n" on a single appointment. */
    expect(gap.items[0].sessionNumber).toBeUndefined();
  });

  it('a series with sessions 2 and 3 unmarked is two rows, each at its own hour', async () => {
    /* The container: no hour of its own, which the booking-clock rule could
       never ask about at all. */
    tables.scheduling_bookings = [booking({ start_time: null })];
    tables.scheduling_meetings = [
      { id: 's1', booking_id: 'b1', start_time: LAST_WEEK, end_time: null, meeting_status: 'held', session_number: 1 },
      { id: 's2', booking_id: 'b1', start_time: THREE_DAYS_AGO, end_time: null, meeting_status: null, session_number: 2 },
      { id: 's3', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null, session_number: 3 },
      { id: 's4', booking_id: 'b1', start_time: '2026-10-09T08:00:00.000Z', end_time: null, meeting_status: null, session_number: 4 },
    ];

    const gap = await run();
    expect(gap.count).toBe(2);
    expect(gap.items.map(i => [i.meetingId, i.since, i.sessionNumber])).toEqual([
      ['s3', YESTERDAY, 3],
      ['s2', THREE_DAYS_AGO, 2],
    ]);
    /* Same booking, two rows: the entity is shared, the meeting is not. */
    expect(gap.items.every(i => i.entityId === 'b1')).toBe(true);
  });

  it('never asks about a moved attempt, only the attempt that replaced it', async () => {
    tables.scheduling_bookings = [booking({ start_time: THREE_DAYS_AGO })];
    tables.scheduling_meetings = [
      { id: 'old', booking_id: 'b1', start_time: THREE_DAYS_AGO, end_time: null, meeting_status: 'moved', session_number: 1, occurrence_number: 1 },
      { id: 'new', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null, session_number: 1, occurrence_number: 2 },
    ];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ meetingId: 'new', since: YESTERDAY });
  });

  it('applies the 90-day window to the MEETING: an old series with a recent session is still asked', async () => {
    tables.scheduling_bookings = [booking({ start_time: MONTHS_AGO })];
    tables.scheduling_meetings = [
      { id: 'early', booking_id: 'b1', start_time: MONTHS_AGO, end_time: null, meeting_status: null, session_number: 1 },
      { id: 'recent', booking_id: 'b1', start_time: LAST_WEEK, end_time: null, meeting_status: null, session_number: 2 },
    ];

    const gap = await run();
    /* The four-month-old session is a record now, not a question. */
    expect(gap.items.map(i => i.meetingId)).toEqual(['recent']);
  });

  it('a legacy booking with no meeting rows keeps the booking clock', async () => {
    tables.scheduling_bookings = [booking({ end_time: '2026-10-01T11:00:00.000Z' })];
    tables.scheduling_meetings = [];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ since: YESTERDAY, entityId: 'b1' });
    expect(gap.items[0].meetingId).toBeUndefined();
  });

  it('a failed meeting read falls back to the booking clock rather than hiding the question', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: '2026-10-09T08:00:00.000Z', end_time: null, meeting_status: null },
    ];
    tables.__fail = [{ table: 'scheduling_meetings' }];

    const gap = await run();
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ since: YESTERDAY, entityId: 'b1' });
  });

  it('keeps the money facts per row, for both rows of one booking', async () => {
    tables.scheduling_bookings = [booking({ start_time: null })];
    tables.scheduling_meetings = [
      { id: 's2', booking_id: 'b1', start_time: THREE_DAYS_AGO, end_time: null, meeting_status: null, session_number: 2 },
      { id: 's3', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null, session_number: 3 },
    ];

    const gap = await run();
    /* `waitingOn` is set on every row or on none: the reads are per booking
       and both rows name the same one. */
    const waits = gap.items.map(i => i.waitingOn === undefined);
    expect(new Set(waits).size).toBe(1);
  });
});

/*
 * SA B1: each per-meeting row says whether the card's booking-level buttons
 * answer THIS meeting (`answersThroughBooking`). Only the booking's own single
 * appointment does; a package session or a make-up off the booking's hour
 * must be answered on the meeting.
 */
describe('whether the booking route answers the row', () => {
  it("is true for the booking's own single appointment", async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null, session_number: null, occurrence_number: 1 },
    ];

    expect((await run()).items[0]).toMatchObject({ meetingId: 'm1', answersThroughBooking: true });
  });

  it('is false for a package session', async () => {
    tables.scheduling_bookings = [booking({ start_time: null })];
    tables.scheduling_meetings = [
      { id: 's2', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null, session_number: 2, occurrence_number: 1 },
    ];

    expect((await run()).items[0]).toMatchObject({ meetingId: 's2', answersThroughBooking: false });
  });

  it("is false for a make-up off the booking's hour (122bde3a)", async () => {
    tables.scheduling_bookings = [booking({ start_time: '2026-09-20T08:00:00.000Z' })];
    tables.scheduling_meetings = [
      { id: 'm1', booking_id: 'b1', start_time: '2026-09-20T08:00:00.000Z', end_time: null, meeting_status: 'no_show', session_number: null, occurrence_number: 1 },
      { id: 'm2', booking_id: 'b1', start_time: YESTERDAY, end_time: null, meeting_status: null, session_number: null, occurrence_number: 2 },
    ];

    expect((await run()).items[0]).toMatchObject({ meetingId: 'm2', answersThroughBooking: false });
  });

  it('is absent on a legacy row, which the card answers through the booking as before', async () => {
    tables.scheduling_bookings = [booking()];

    expect((await run()).items[0].answersThroughBooking).toBeUndefined();
  });
});

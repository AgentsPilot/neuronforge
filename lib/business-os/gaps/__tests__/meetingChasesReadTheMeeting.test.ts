/**
 * Every meeting chase reads the MEETING, not the booking's first hour.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ClickUp 1gaepaw0wjg. `scheduling_bookings.start_time` is the hour a booking
 * was first made for; a make-up after a missed session, a package session, or
 * any meeting-level move lives only in `scheduling_meetings`. Each gap below
 * read the booking's hour, and each case here would have come out wrong under
 * that rule. `meeting_unmarked` has its own suite (`meetingUnmarked.test.ts`).
 *
 * The Supabase fake answers every query with its whole table (filters are
 * ignored), the same harness the sibling suites use. `tables.__fail` names a
 * table whose read errors, for "a failed read falls back, never hides".
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'then') {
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

import { findGaps } from '../findGaps';
import type { GapId } from '../types';

const NOW = new Date('2026-10-02T12:00:00.000Z');
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

const CONTACT = { first_name: 'Dana', last_name: 'Levi', email: 'dana@example.com' };

function meeting(id: string, start: string, extra: Row = {}): Row {
  return {
    id,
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

async function run(gap: GapId) {
  const [found] = await findGaps('user-1', { only: [gap], now: NOW, named: 20 });
  return found;
}

beforeEach(() => {
  for (const key of Object.keys(tables)) delete tables[key];
  tables.crm_contacts = [{ id: 'c1', ...CONTACT }];
});

/* ─────────────────────────────────────────────────────────── meeting_upcoming */

describe('meeting_upcoming', () => {
  const booking = (extra: Row = {}): Row => ({
    id: 'b1',
    contact_id: 'c1',
    start_time: at(3),
    created_at: at(-30),
    status: 'confirmed',
    payment_status: 'pending',
    meeting_status: null,
    service: { service_name: 'Session' },
    contact: CONTACT,
    ...extra,
  });

  it('a make-up moved to next week is the upcoming meeting, at its own hour', async () => {
    /* Booked for 13 days ago; the old rule read that hour and saw nothing ahead. */
    tables.scheduling_bookings = [booking({ start_time: at(-13) })];
    tables.scheduling_meetings = [
      meeting('m1', at(-13), { meeting_status: 'no_show' }),
      meeting('m2', at(-9), { meeting_status: 'moved', session_number: 1 }),
      meeting('m3', at(8), { session_number: 1, occurrence_number: 2 }),
    ];

    const gap = await run('meeting_upcoming');
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ entityId: 'b1', meetingId: 'm3', eventAt: at(8) });
  });

  it('each upcoming session of a series is its own row, soonest first', async () => {
    tables.scheduling_bookings = [booking({ start_time: null })];
    tables.scheduling_meetings = [
      meeting('s1', at(-7), { meeting_status: 'held', session_number: 1 }),
      meeting('s3', at(14), { session_number: 3 }),
      meeting('s2', at(7), { session_number: 2 }),
    ];

    const gap = await run('meeting_upcoming');
    expect(gap.items.map(i => [i.meetingId, i.eventAt, i.sessionNumber])).toEqual([
      ['s2', at(7), 2],
      ['s3', at(14), 3],
    ]);
  });

  it('a legacy booking with no meeting rows keeps its own hour', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [];

    const gap = await run('meeting_upcoming');
    expect(gap.items[0]).toMatchObject({ entityId: 'b1', eventAt: at(3) });
    expect(gap.items[0].meetingId).toBeUndefined();
  });

  it('a failed meeting read falls back to the booking hour', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [meeting('m1', at(9))];
    tables.__fail = [{ table: 'scheduling_meetings' }];

    const gap = await run('meeting_upcoming');
    expect(gap.items[0]).toMatchObject({ entityId: 'b1', eventAt: at(3) });
  });
});

/* ───────────────────────────────────────────────────────── intake_outstanding */

describe('intake_outstanding', () => {
  const booking = (extra: Row = {}): Row => ({
    id: 'b1',
    contact_id: 'c1',
    start_time: at(3),
    status: 'confirmed',
    intake_sent_at: at(-5),
    intake_completed_at: null,
    intake_reminded_at: null,
    contact: CONTACT,
    ...extra,
  });

  it('is judged by the next unanswered meeting: a make-up in five days is chased', async () => {
    tables.scheduling_bookings = [booking({ start_time: at(-13) })];
    tables.scheduling_meetings = [
      meeting('m1', at(-13), { meeting_status: 'no_show' }),
      meeting('m2', at(5), { session_number: 1, occurrence_number: 2 }),
    ];

    const gap = await run('intake_outstanding');
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ entityId: 'b1', bookingWhen: at(5), meetingId: 'm2' });
  });

  it('a meeting moved out of the week is not chased for the hour it left', async () => {
    /* The booking still says in three days; the meeting is in three weeks. */
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [
      meeting('m1', at(3), { meeting_status: 'moved' }),
      meeting('m2', at(21), { occurrence_number: 2 }),
    ];

    expect((await run('intake_outstanding'))?.count ?? 0).toBe(0);
  });

  it('one row per booking even with two sessions in the week: there is one form', async () => {
    tables.scheduling_bookings = [booking({ start_time: null })];
    tables.scheduling_meetings = [
      meeting('s1', at(2), { session_number: 1 }),
      meeting('s2', at(6), { session_number: 2 }),
    ];

    const gap = await run('intake_outstanding');
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ bookingWhen: at(2), meetingId: 's1' });
  });

  it('a legacy booking keeps its own hour, and a failed read does too', async () => {
    tables.scheduling_bookings = [booking()];
    expect((await run('intake_outstanding')).items[0]).toMatchObject({ bookingWhen: at(3) });

    tables.scheduling_meetings = [meeting('m1', at(21))];
    tables.__fail = [{ table: 'scheduling_meetings' }];
    expect((await run('intake_outstanding')).items[0]).toMatchObject({ bookingWhen: at(3) });
  });
});

/* ───────────────────────────────────────────────────── meeting_auto_completed */

describe('meeting_auto_completed', () => {
  /* Real clock: the gap's own triage window reads `Date.now()`. */
  const recent = new Date(Date.now() - DAY).toISOString();

  beforeEach(() => {
    tables.crm_activities = [{ source_entity_id: 'b1', activity_type: 'booking_auto_completed', created_at: recent }];
  });

  it('names the SESSION the clock closed, at its own hour, though the package still runs', async () => {
    /* The booking's mirror is null (sessions remain): the old booking test
       found nothing and the correction row never appeared. */
    tables.scheduling_bookings = [
      { id: 'b1', contact_id: 'c1', start_time: null, created_at: at(-60), status: 'confirmed', meeting_status: null, outcome_by: null, service: null },
    ];
    tables.scheduling_meetings = [
      meeting('s1', at(-20), { meeting_status: 'held', session_number: 1, outcome_by: 'owner' }),
      meeting('s2', at(-1), { meeting_status: 'held', session_number: 2, outcome_by: 'system' }),
      meeting('s3', at(6), { session_number: 3 }),
    ];

    const gap = await run('meeting_auto_completed');
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ entityId: 'b1', meetingId: 's2', since: at(-1), sessionNumber: 2 });
  });

  it('drops a meeting a person has since answered', async () => {
    tables.scheduling_bookings = [
      { id: 'b1', contact_id: 'c1', start_time: at(-1), created_at: at(-60), status: 'confirmed', meeting_status: 'no_show', outcome_by: 'owner', service: null },
    ];
    tables.scheduling_meetings = [meeting('m1', at(-1), { meeting_status: 'no_show', outcome_by: 'owner' })];

    expect((await run('meeting_auto_completed'))?.count ?? 0).toBe(0);
  });

  it('a legacy booking with no meeting rows keeps the booking test', async () => {
    tables.scheduling_bookings = [
      { id: 'b1', contact_id: 'c1', start_time: at(-1), created_at: at(-60), status: 'confirmed', meeting_status: 'held', outcome_by: 'system', service: null },
    ];
    tables.scheduling_meetings = [];

    const gap = await run('meeting_auto_completed');
    expect(gap.items[0]).toMatchObject({ entityId: 'b1', since: at(-1), heldAt: recent });
    expect(gap.items[0].meetingId).toBeUndefined();
  });
});

/* ──────────────────────────────────────────────────────────── booking_unbilled */

describe('booking_unbilled', () => {
  const booking = (extra: Row = {}): Row => ({
    id: 'b1',
    contact_id: 'c1',
    start_time: at(-13),
    created_at: at(-30),
    status: 'confirmed',
    meeting_status: 'held',
    outcome_at: at(-12),
    service: { service_name: 'Session', price: 300, currency: 'ILS' },
    contact: CONTACT,
    ...extra,
  });

  it('dates the row by the meeting that was HELD, not the missed first hour', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [
      meeting('m1', at(-13), { meeting_status: 'no_show' }),
      meeting('m2', at(-2), { meeting_status: 'held', outcome_at: at(-2), session_number: 1, occurrence_number: 2 }),
    ];

    const gap = await run('booking_unbilled');
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ since: at(-2), heldAt: at(-2), meetingId: 'm2', value: 300 });
  });

  it('never asks to bill a meeting marked held whose hour is still ahead', async () => {
    /* The booking's hour passed; the held meeting (written early) has not. */
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [meeting('m1', at(2), { meeting_status: 'held' })];

    expect((await run('booking_unbilled'))?.count ?? 0).toBe(0);
  });

  it('a legacy booking keeps its own hour and outcome time', async () => {
    tables.scheduling_bookings = [booking()];
    tables.scheduling_meetings = [];

    expect((await run('booking_unbilled')).items[0]).toMatchObject({ since: at(-13), heldAt: at(-12) });
  });
});

/* ─────────────────────────────────────────────────────────── booking_cancelled */

describe('booking_cancelled', () => {
  /* Cancelled by the client two days ago: past the rebook grace, no money held. */
  const cancelled = (extra: Row = {}): Row => ({
    id: 'b1',
    contact_id: 'c1',
    start_time: at(-13),
    updated_at: at(-2),
    created_at: at(-30),
    status: 'cancelled',
    cancelled_by: 'client',
    cancellation_reason: null,
    meeting_status: null,
    service: { service_name: 'Session' },
    contact: CONTACT,
    ...extra,
  });

  it('keeps the empty-slot row while the FREED meeting is still ahead', async () => {
    /* The booking's first hour is long gone; the make-up it freed is next week. */
    tables.scheduling_bookings = [cancelled()];
    tables.scheduling_meetings = [
      meeting('m1', at(-13), { meeting_status: 'no_show' }),
      meeting('m2', at(6), { meeting_status: 'cancelled', occurrence_number: 2 }),
    ];

    const gap = await run('booking_cancelled');
    expect(gap.count).toBe(1);
    expect(gap.items[0]).toMatchObject({ entityId: 'b1' });
  });

  it('drops it once every freed meeting has passed', async () => {
    tables.scheduling_bookings = [cancelled({ start_time: at(5) })];
    /* The booking's hour says ahead; the meeting it was moved to is behind. */
    tables.scheduling_meetings = [
      meeting('m1', at(5), { meeting_status: 'moved' }),
      meeting('m2', at(-1), { meeting_status: 'cancelled', occurrence_number: 2 }),
    ];

    expect((await run('booking_cancelled'))?.count ?? 0).toBe(0);
  });

  it('a legacy booking keeps the booking hour', async () => {
    tables.scheduling_bookings = [cancelled({ start_time: at(5) })];
    tables.scheduling_meetings = [];

    expect((await run('booking_cancelled')).count).toBe(1);
  });
});

/**
 * @jest-environment node
 *
 * After a make-up is booked, a SINGLE booking's status follows the make-up;
 * a package's does not change (owner decision, ClickUp 1gaepaw0wjg follow-up).
 *
 * Booking 122bde3a: Nov 26 no-show, client picked a make-up. Before this the
 * booking kept `no_show`, so the reminder and the "did it happen?" chase (both
 * skip a booking whose own `meeting_status` is set) never fired for the make-up.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/business-os/insight/events/recordEvent', () => ({
  recordBusinessEvent: jest.fn(),
}));

import { SchedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';

interface MeetingRow {
  session_number: number | null;
  occurrence_number: number;
  meeting_status: string | null;
  replaces_meeting_id: string | null;
}

interface World {
  meetings: MeetingRow[];
  proposals?: unknown[];
  children?: unknown[];
  /** The booking's own `parent_booking_id` (set = a legacy package child). */
  parentBookingId?: string | null;
  failTable?: string;
  failSelf?: boolean;
}

/**
 * A Supabase double routed by table. `.not('session_number', 'is', null)` is
 * honoured because the mirror relies on it; everything else just chains.
 */
function fakeClient(world: World) {
  const bookingUpdates: Array<Record<string, unknown>> = [];

  const from = (table: string) => {
    let numberedOnly = false;
    let columns = '';
    const result = () => {
      /* The booking's own row: `select('parent_booking_id')…maybeSingle()`. */
      if (table === 'scheduling_bookings' && columns === 'parent_booking_id') {
        if (world.failSelf) return { data: null, error: { message: 'boom' } };
        return { data: { parent_booking_id: world.parentBookingId ?? null }, error: null };
      }
      if (world.failTable === table) return { data: null, error: { message: 'boom' } };
      if (table === 'scheduling_meetings') {
        const rows = numberedOnly
          ? world.meetings
              .filter(row => row.session_number !== null)
              .sort(
                (a, b) =>
                  Number(a.session_number) - Number(b.session_number) ||
                  a.occurrence_number - b.occurrence_number
              )
          : world.meetings;
        return { data: rows, error: null };
      }
      if (table === 'proposals') return { data: world.proposals ?? [], error: null };
      if (table === 'scheduling_bookings') return { data: world.children ?? [], error: null };
      return { data: [], error: null };
    };

    const chain: Record<string, unknown> = {
      select: (cols: string) => {
        columns = cols;
        return chain;
      },
      eq: () => chain,
      limit: () => chain,
      maybeSingle: async () => result(),
      order: () => chain,
      not: (column: string) => {
        if (column === 'session_number') numberedOnly = true;
        return chain;
      },
      update: (payload: Record<string, unknown>) => {
        if (table === 'scheduling_bookings') bookingUpdates.push(payload);
        return chain;
      },
      then: (resolve: (v: unknown) => unknown) => resolve(result()),
    };
    return chain;
  };

  return { client: { from } as unknown as SupabaseClient, bookingUpdates };
}

const MISSED: MeetingRow = {
  session_number: null,
  occurrence_number: 1,
  meeting_status: 'no_show',
  replaces_meeting_id: null,
};
const MAKE_UP: MeetingRow = {
  session_number: 1,
  occurrence_number: 1,
  meeting_status: null,
  replaces_meeting_id: 'df2fd540',
};

describe('single booking: the booking follows its make-up', () => {
  it('a fresh make-up sets the booking status to NULL (the make-up is current)', async () => {
    const { client, bookingUpdates } = fakeClient({ meetings: [MISSED, MAKE_UP] });
    const result = await new SchedulingBookingRepository(client).mirrorAfterMakeUp('122bde3a', 'user-1');

    expect(result.mirrored).toBe(true);
    expect(bookingUpdates).toEqual([{ meeting_status: null }]);
  });

  it('never clears a booking whose current attempt is answered', async () => {
    const { client, bookingUpdates } = fakeClient({
      meetings: [MISSED, { ...MAKE_UP, meeting_status: 'held' }],
    });
    await new SchedulingBookingRepository(client).mirrorAfterMakeUp('122bde3a', 'user-1');

    expect(bookingUpdates).toEqual([{ meeting_status: 'held' }]);
  });

  it('a make-up of a missed make-up: NULL while the newest is ahead', async () => {
    const { client, bookingUpdates } = fakeClient({
      meetings: [
        MISSED,
        { ...MAKE_UP, meeting_status: 'no_show' },
        { session_number: 2, occurrence_number: 1, meeting_status: null, replaces_meeting_id: 'make-up-1' },
      ],
    });
    await new SchedulingBookingRepository(client).mirrorAfterMakeUp('122bde3a', 'user-1');

    expect(bookingUpdates).toEqual([{ meeting_status: null }]);
  });
});

describe('packages: exactly as today (no write)', () => {
  const sold = (n: number, status: string | null = null): MeetingRow => ({
    session_number: n,
    occurrence_number: 1,
    meeting_status: status,
    replaces_meeting_id: null,
  });

  it('new shape with a make-up after a no-show', async () => {
    const { client, bookingUpdates } = fakeClient({
      meetings: [sold(1, 'held'), sold(2, 'no_show'), { ...sold(3), replaces_meeting_id: 's2' }],
      proposals: [{ id: 'p1' }],
    });
    const result = await new SchedulingBookingRepository(client).mirrorAfterMakeUp('pkg', 'user-1');

    expect(result.mirrored).toBe(false);
    expect(bookingUpdates).toEqual([]);
  });

  it('sold sessions alone, no proposal', async () => {
    const { client, bookingUpdates } = fakeClient({
      meetings: [sold(1, 'no_show'), { ...sold(2), replaces_meeting_id: 's1' }],
    });
    await new SchedulingBookingRepository(client).mirrorAfterMakeUp('pkg', 'user-1');
    expect(bookingUpdates).toEqual([]);
  });

  it('a proposal alone', async () => {
    const { client, bookingUpdates } = fakeClient({ meetings: [MISSED, MAKE_UP], proposals: [{ id: 'p1' }] });
    await new SchedulingBookingRepository(client).mirrorAfterMakeUp('pkg', 'user-1');
    expect(bookingUpdates).toEqual([]);
  });

  it('a legacy container with child bookings', async () => {
    const { client, bookingUpdates } = fakeClient({ meetings: [MISSED, MAKE_UP], children: [{ id: 'child' }] });
    await new SchedulingBookingRepository(client).mirrorAfterMakeUp('pkg', 'user-1');
    expect(bookingUpdates).toEqual([]);
  });
});

describe('a legacy package CHILD is never treated as single (SA item 1)', () => {
  it('a child booking with only a make-up row: no write', async () => {
    const { client, bookingUpdates } = fakeClient({
      meetings: [MISSED, MAKE_UP],
      parentBookingId: 'legacy-container',
    });
    const result = await new SchedulingBookingRepository(client).mirrorAfterMakeUp('child', 'user-1');

    expect(result.mirrored).toBe(false);
    expect(bookingUpdates).toEqual([]);
  });

  it('a failed read of the booking’s own row: no write', async () => {
    const { client, bookingUpdates } = fakeClient({ meetings: [MISSED, MAKE_UP], failSelf: true });
    const result = await new SchedulingBookingRepository(client).mirrorAfterMakeUp('122bde3a', 'user-1');

    expect(result.mirrored).toBe(false);
    expect(bookingUpdates).toEqual([]);
  });
});

describe('cannot classify: do what was done before', () => {
  it.each(['scheduling_meetings', 'proposals', 'scheduling_bookings'])(
    'a failed read of %s writes nothing',
    async table => {
      const { client, bookingUpdates } = fakeClient({ meetings: [MISSED, MAKE_UP], failTable: table });
      const result = await new SchedulingBookingRepository(client).mirrorAfterMakeUp('122bde3a', 'user-1');

      expect(result.mirrored).toBe(false);
      expect(bookingUpdates).toEqual([]);
    }
  );
});

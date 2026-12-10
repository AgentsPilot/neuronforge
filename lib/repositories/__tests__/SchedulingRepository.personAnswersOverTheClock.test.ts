/**
 * A person may answer over the clock's `held`, and over nothing else (SA B2).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ClickUp 1gaepaw0wjg. `auto_complete_meetings` now answers ONE session with
 * `setMeetingOutcome(meeting, 'held', 'system')`. Its write refused anything
 * already answered (`meeting_status IS NULL`), so the owner's later "it went
 * ahead" or "no-show" came back `alreadyRecorded` and changed nothing: the
 * no-show the triage row exists to catch could never be recorded, and the row
 * never cleared.
 *
 * Now an owner or client answer may replace exactly a `held` written by
 * `system`, in the same conditional UPDATE. The double below evaluates the
 * filter the repository sends against one stored row, so a filter that let a
 * person overwrite another person, or let the clock overwrite anyone, fails.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { SchedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});
jest.mock('@/lib/business-os/insight/events/recordEvent', () => ({ recordBusinessEvent: jest.fn() }));

type Meeting = {
  id: string;
  user_id: string;
  booking_id: string;
  session_number: number | null;
  start_time: string;
  meeting_status: string | null;
  outcome_by: string | null;
};

const PERSON_OVER_CLOCK = 'meeting_status.is.null,and(meeting_status.eq.held,outcome_by.eq.system)';

/**
 * One stored meeting, and a builder that applies the UPDATE only when the
 * filters it was given match that row. Reads of other tables (the mirror onto
 * the booking) answer with nothing.
 */
function fakeClient(stored: Meeting) {
  const client = {
    from(table: string) {
      const filters: Array<(row: Meeting) => boolean> = [];
      let patch: Partial<Meeting> | null = null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- chainable double; every method returns the same object
      const api: any = {
        update: (values: Partial<Meeting>) => {
          patch = values;
          return api;
        },
        select: () => api,
        order: () => api,
        limit: () => api,
        not: () => api,
        eq: (col: keyof Meeting, value: unknown) => {
          filters.push(row => row[col] === value);
          return api;
        },
        is: (col: keyof Meeting, value: unknown) => {
          filters.push(row => (row[col] ?? null) === value);
          return api;
        },
        or: (expression: string) => {
          if (expression !== PERSON_OVER_CLOCK) throw new Error(`unexpected filter ${expression}`);
          filters.push(row => row.meeting_status === null || (row.meeting_status === 'held' && row.outcome_by === 'system'));
          return api;
        },
        maybeSingle: async () => {
          if (table !== 'scheduling_meetings') return { data: null, error: null };
          const matches = filters.every(test => test(stored));
          if (!matches) return { data: null, error: null };
          if (patch) Object.assign(stored, patch);
          return { data: { ...stored }, error: null };
        },
        /*
         * An awaited UPDATE is the claim: `{ count: 'exact' }` and no
         * `.select()` (PostgREST refuses `.or` + `.select` on a mutation, see
         * mutationOrSelect.guard.test.ts). It applies the patch when every
         * filter matches and reports the rows it won, as PostgREST does.
         */
        then: (resolve: (v: unknown) => unknown) => {
          if (patch && table === 'scheduling_meetings') {
            const matches = filters.every(test => test(stored));
            if (matches) Object.assign(stored, patch);
            return resolve({ data: null, error: null, count: matches ? 1 : 0 });
          }
          return resolve({ data: [], error: null });
        },
      };
      return api;
    },
  };
  return client as unknown as SupabaseClient;
}

function meeting(overrides: Partial<Meeting>): Meeting {
  return {
    id: 'm1',
    user_id: 'u1',
    booking_id: 'b1',
    session_number: 2,
    start_time: '2026-10-01T09:00:00.000Z',
    meeting_status: null,
    outcome_by: null,
    ...overrides,
  };
}

describe('setMeetingOutcome over an earlier answer', () => {
  it('the owner confirms a session the clock marked held: it lands, as the owner', async () => {
    const stored = meeting({ meeting_status: 'held', outcome_by: 'system' });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    const result = await repo.setMeetingOutcome('m1', 'u1', 'held', 'owner');

    /* Data, not null: the route then bills it once, as for any owner `held`. */
    expect(result.data).toMatchObject({ bookingId: 'b1' });
    expect(stored).toMatchObject({ meeting_status: 'held', outcome_by: 'owner' });
  });

  it('the owner corrects the clock to a no-show: it lands', async () => {
    const stored = meeting({ meeting_status: 'held', outcome_by: 'system' });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    const result = await repo.setMeetingOutcome('m1', 'u1', 'no_show', 'owner');

    expect(result.data).not.toBeNull();
    expect(stored).toMatchObject({ meeting_status: 'no_show', outcome_by: 'owner' });
  });

  it('a client answer may also replace the clock', async () => {
    const stored = meeting({ meeting_status: 'held', outcome_by: 'system' });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    await repo.setMeetingOutcome('m1', 'u1', 'cancelled', 'client');

    expect(stored).toMatchObject({ meeting_status: 'cancelled', outcome_by: 'client' });
  });

  it('never overwrites an owner answer', async () => {
    const stored = meeting({ meeting_status: 'held', outcome_by: 'owner' });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    const result = await repo.setMeetingOutcome('m1', 'u1', 'no_show', 'owner');

    expect(result.data).toBeNull();
    expect(stored).toMatchObject({ meeting_status: 'held', outcome_by: 'owner' });
  });

  it('never overwrites a client answer', async () => {
    const stored = meeting({ meeting_status: 'no_show', outcome_by: 'client' });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    const result = await repo.setMeetingOutcome('m1', 'u1', 'held', 'owner');

    expect(result.data).toBeNull();
    expect(stored).toMatchObject({ meeting_status: 'no_show', outcome_by: 'client' });
  });

  it('never overwrites a moved attempt', async () => {
    const stored = meeting({ meeting_status: 'moved', outcome_by: null });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    expect((await repo.setMeetingOutcome('m1', 'u1', 'held', 'owner')).data).toBeNull();
    expect(stored.meeting_status).toBe('moved');
  });

  it('the clock itself never overwrites anything, its own answer included', async () => {
    const stored = meeting({ meeting_status: 'held', outcome_by: 'system' });
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    expect((await repo.setMeetingOutcome('m1', 'u1', 'held', 'system')).data).toBeNull();
  });

  it('an unanswered session still takes any first answer', async () => {
    const stored = meeting({});
    const repo = new SchedulingBookingRepository(fakeClient(stored));

    await repo.setMeetingOutcome('m1', 'u1', 'held', 'system');

    expect(stored).toMatchObject({ meeting_status: 'held', outcome_by: 'system' });
  });
});

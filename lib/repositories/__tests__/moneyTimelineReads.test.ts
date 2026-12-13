/**
 * The two reads behind the Money page's order timeline:
 *
 *   `BusinessProfileRepository.getReminderSchedule`  the reminder days AS STORED
 *                                                    and the chaser switch
 *   `SchedulingBookingRepository.findMeetingsByIds`  when each meeting is and
 *                                                    whether it was marked
 *   `ProposalRepository.findAcceptedQuoteDates`      which orders came from an
 *                                                    accepted quote, and when
 *
 * Both are owner-scoped. The chain is recorded on a fake client: no database,
 * no network.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/business-os/insight/events/recordEvent', () => ({ recordBusinessEvent: jest.fn() }));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn(), child: jest.fn() }),
}));

import { BusinessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { SchedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { ProposalRepository } from '@/lib/repositories/ProposalRepository';

const USER = '11111111-1111-4111-8111-111111111111';

function fakeClient(answer: { data: unknown; error: unknown }) {
  const calls: Array<[string, unknown[]]> = [];
  const tables: string[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'or']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, args]);
      return builder;
    };
  }
  builder.maybeSingle = () => Promise.resolve(answer);
  builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(answer).then(resolve, reject);
  return {
    calls,
    tables,
    client: {
      from(table: string) {
        tables.push(table);
        return builder;
      },
    } as unknown as SupabaseClient,
  };
}

describe('getReminderSchedule', () => {
  it('reads the two lists and the switch, scoped to the owner', async () => {
    const fake = fakeClient({
      data: { payment_reminder_days_before: [5], payment_overdue_reminder_days: [2, 9], chase_invoices_enabled: true },
      error: null,
    });
    const result = await new BusinessProfileRepository(fake.client).getReminderSchedule(USER);

    expect(fake.tables).toEqual(['business_profiles']);
    expect(fake.calls).toContainEqual([
      'select',
      ['payment_reminder_days_before, payment_overdue_reminder_days, chase_invoices_enabled'],
    ]);
    expect(fake.calls).toContainEqual(['eq', ['user_id', USER]]);
    expect(result).toEqual({ data: { daysBefore: [5], overdueDays: [2, 9], chaseOn: true }, error: null });
  });

  it('reads no row as nothing stored and the switch off, not as an error', async () => {
    const fake = fakeClient({ data: null, error: null });
    const result = await new BusinessProfileRepository(fake.client).getReminderSchedule(USER);
    expect(result).toEqual({ data: { daysBefore: null, overdueDays: null, chaseOn: false }, error: null });
  });

  it('never promises a reminder on a non-true switch, and returns an error when the read fails', async () => {
    const off = await new BusinessProfileRepository(
      fakeClient({ data: { chase_invoices_enabled: null }, error: null }).client
    ).getReminderSchedule(USER);
    expect(off.data?.chaseOn).toBe(false);

    const failed = await new BusinessProfileRepository(
      fakeClient({ data: null, error: { message: 'boom' } }).client
    ).getReminderSchedule(USER);
    expect(failed.data).toBeNull();
    expect(failed.error).toBeTruthy();
  });
});

describe('findMeetingsByIds', () => {
  it('asks nothing for an empty list', async () => {
    const fake = fakeClient({ data: [], error: null });
    const result = await new SchedulingBookingRepository(fake.client).findMeetingsByIds(USER, []);
    expect(result).toEqual({ data: [], error: null });
    expect(fake.tables).toEqual([]);
  });

  it('reads the meetings, owner-scoped, with only the columns the timeline needs', async () => {
    const rows = [{ id: 'm1', start_time: '2026-12-09T10:00:00Z', meeting_status: null, session_number: 1 }];
    const fake = fakeClient({ data: rows, error: null });
    const result = await new SchedulingBookingRepository(fake.client).findMeetingsByIds(USER, ['m1', 'm1']);

    expect(fake.tables).toEqual(['scheduling_meetings']);
    expect(fake.calls).toContainEqual(['select', ['id, booking_id, start_time, meeting_status, session_number, occurrence_number']]);
    expect(fake.calls).toContainEqual(['eq', ['user_id', USER]]);
    /* Deduplicated before asking. */
    expect(fake.calls).toContainEqual(['in', ['id', ['m1']]]);
    expect(result).toEqual({ data: rows.map(({ id, start_time, meeting_status, session_number }) => ({ id, start_time, meeting_status, session_number })), error: null });
  });

  it('answers a moved meeting with its current attempt, under the requested id', async () => {
    const calls: Array<[string, unknown[]]> = [];
    const answers = [
      /* The requested row: moved. */
      { data: [{ id: 'm1', booking_id: 'b1', start_time: '2026-12-09T10:00:00Z', meeting_status: 'moved', session_number: 1, occurrence_number: 1 }], error: null },
      /* Every attempt on that booking. */
      {
        data: [
          { id: 'm1', booking_id: 'b1', start_time: '2026-12-09T10:00:00Z', meeting_status: 'moved', session_number: 1, occurrence_number: 1 },
          { id: 'm2', booking_id: 'b1', start_time: '2026-12-16T10:00:00Z', meeting_status: null, session_number: 1, occurrence_number: 2 },
          { id: 'm9', booking_id: 'b1', start_time: '2026-12-30T10:00:00Z', meeting_status: null, session_number: 2, occurrence_number: 5 },
        ],
        error: null,
      },
    ];
    const client = {
      from() {
        const answer = answers.shift();
        const builder: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in']) {
          builder[method] = (...args: unknown[]) => {
            calls.push([method, args]);
            return builder;
          };
        }
        builder.then = (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) =>
          Promise.resolve(answer).then(resolve, reject);
        return builder;
      },
    } as unknown as SupabaseClient;

    const result = await new SchedulingBookingRepository(client).findMeetingsByIds(USER, ['m1']);

    expect(calls).toContainEqual(['in', ['booking_id', ['b1']]]);
    expect(calls.filter(([m, a]) => m === 'eq' && (a as unknown[])[0] === 'user_id')).toHaveLength(2);
    /* Same session only (not session 2), newest attempt, requested id kept. */
    expect(result.data).toEqual([
      { id: 'm1', start_time: '2026-12-16T10:00:00Z', meeting_status: null, session_number: 1 },
    ]);
  });

  it('returns the error as it came, never an empty list', async () => {
    const fake = fakeClient({ data: null, error: { message: 'boom' } });
    const result = await new SchedulingBookingRepository(fake.client).findMeetingsByIds(USER, ['m1']);
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

describe('findAcceptedQuoteDates', () => {
  it('asks nothing for an empty list', async () => {
    const fake = fakeClient({ data: [], error: null });
    const result = await new ProposalRepository(fake.client).findAcceptedQuoteDates(USER, []);
    expect(result.data?.size).toBe(0);
    expect(fake.tables).toEqual([]);
  });

  it('one owner-scoped read over both booking columns, accepted or stopped', async () => {
    const fake = fakeClient({
      data: [{ booking_id: 'job', package_booking_id: 'pkg', decided_at: '2026-11-20T09:00:00Z' }],
      error: null,
    });
    const result = await new ProposalRepository(fake.client).findAcceptedQuoteDates(USER, ['pkg', 'other']);

    expect(fake.tables).toEqual(['proposals']);
    expect(fake.calls).toContainEqual(['eq', ['user_id', USER]]);
    expect(fake.calls).toContainEqual(['in', ['status', ['accepted', 'stopped']]]);
    expect(fake.calls).toContainEqual(['or', ['booking_id.in.(pkg,other),package_booking_id.in.(pkg,other)']]);
    expect(result.data?.get('pkg')).toBe('2026-11-20T09:00:00Z');
    expect(result.data?.has('other')).toBe(false);
  });

  it('returns an error rather than "no quotes" when the read fails', async () => {
    const fake = fakeClient({ data: null, error: { message: 'boom' } });
    const result = await new ProposalRepository(fake.client).findAcceptedQuoteDates(USER, ['pkg']);
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

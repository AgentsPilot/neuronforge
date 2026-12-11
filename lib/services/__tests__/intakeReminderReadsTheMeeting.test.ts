/**
 * The day-before intake reminder is timed by the booking's next MEETING.
 *
 * ClickUp 1gaepaw0wjg. It selected bookings by their own `start_time`, so a
 * make-up moved to tomorrow on a booking made for last week was never
 * reminded, and a booking whose meeting moved out of tomorrow was reminded a
 * day before an hour nobody holds, with that hour in the email. The in-memory
 * fake applies `eq` / `in` / `is` and the time bounds, so the window is real.
 */

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({
  createHandlerFactsCache: () => async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
}));

type Row = Record<string, unknown>;
const mockDb: Record<string, Row[]> = {};

jest.mock('@/lib/supabaseServer', () => {
  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let updating = false;
    const rows = () => (mockDb[table] ?? []).filter(row => filters.every(test => test(row)));
    /* A chainable stand-in for the PostgREST builder; `any` because each
       method returns the same object. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api: any = {
      select: () => api,
      order: () => api,
      limit: () => api,
      update: () => {
        updating = true;
        return api;
      },
      not: (col: string, _op: string, value: unknown) => {
        filters.push(row => (row[col] ?? null) !== value);
        return api;
      },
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
        filters.push(row => row[col] !== null && row[col] !== undefined && String(row[col]) >= value);
        return api;
      },
      lte: (col: string, value: string) => {
        filters.push(row => row[col] !== null && row[col] !== undefined && String(row[col]) <= value);
        return api;
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: updating ? null : rows(), error: null }),
    };
    return api;
  }
  return { supabaseServer: { from: (table: string) => query(table) } };
});

jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { listUserIdsWithSwitchOn: async () => ({ data: ['u1'], error: null }) },
}));
const sendIntake = jest.fn();
jest.mock('@/lib/services/BookingEmailService', () => ({
  BookingEmailService: { sendIntakeFormRequest: (...a: unknown[]) => sendIntake(...a) },
}));
jest.mock('@/lib/business-os/intakeReach', () => ({ intakeAppliesToService: () => true }));

import { IntakeReminderService } from '../IntakeReminderService';

const HOUR = 60 * 60 * 1000;
const BASE = Date.now();
const at = (hours: number) => new Date(BASE + hours * HOUR).toISOString();

const booking = (extra: Row = {}): Row => ({
  id: 'b1',
  user_id: 'u1',
  status: 'confirmed',
  start_time: at(20),
  meeting_status: null,
  intake_sent_at: at(-100),
  intake_completed_at: null,
  intake_reminded_at: null,
  service: { sale_mode: null, is_scheduled: true },
  ...extra,
});

const meeting = (id: string, start: string, extra: Row = {}): Row => ({
  id,
  user_id: 'u1',
  booking_id: 'b1',
  start_time: start,
  end_time: null,
  meeting_status: null,
  session_number: null,
  occurrence_number: 1,
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  sendIntake.mockResolvedValue({ sent: true });
  mockDb.scheduling_bookings = [];
  mockDb.scheduling_meetings = [];
});

describe('IntakeReminderService, timed by the meeting', () => {
  it('reminds about a make-up moved to tomorrow, naming its hour', async () => {
    mockDb.scheduling_bookings = [booking({ start_time: at(-13 * 24) })];
    mockDb.scheduling_meetings = [
      meeting('m1', at(-13 * 24), { meeting_status: 'no_show' }),
      meeting('m2', at(20), { session_number: 1, occurrence_number: 2 }),
    ];

    await new IntakeReminderService().sendDue();

    expect(sendIntake).toHaveBeenCalledWith('b1', 'u1', expect.objectContaining({ slot: { start: at(20), end: null, meetingId: 'm2' } }));
  });

  it('does not remind a day before an hour the meeting has left', async () => {
    mockDb.scheduling_bookings = [booking()];
    mockDb.scheduling_meetings = [
      meeting('m1', at(20), { meeting_status: 'moved' }),
      meeting('m2', at(24 * 6), { occurrence_number: 2 }),
    ];

    await new IntakeReminderService().sendDue();

    expect(sendIntake).not.toHaveBeenCalled();
  });

  it('a legacy booking with no meeting rows is reminded on its own clock, as before', async () => {
    mockDb.scheduling_bookings = [booking()];

    await new IntakeReminderService().sendDue();

    expect(sendIntake).toHaveBeenCalledWith('b1', 'u1', expect.objectContaining({ slot: { start: at(20), end: null, meetingId: null } }));
  });
});

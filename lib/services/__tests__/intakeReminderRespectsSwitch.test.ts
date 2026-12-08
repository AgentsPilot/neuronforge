/**
 * The day-before intake reminder writes only for businesses that said yes.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (OQ-15, SA SR-7, SR-14).
 *
 * `IntakeReminderService.sendDue` reminded every business's clients with no
 * switch anywhere. `intake_reminder_enabled` (migration 20261144) is that
 * switch. The rules SR-7 sets, each pinned here:
 *
 *   switched on      the booking is reminded and stamped, as today
 *   switched off     nothing is sent and nothing is stamped
 *   no profile row   reads as off (it is simply not in the consent list)
 *   unreadable       nothing is sent this run, one `error` line, no stamp, so
 *                    the next hourly run tries again
 *   once per run     the switch is read once, never per booking
 *
 * ⚠️ No network: Supabase, the repository and the email service are mocked.
 * ─────────────────────────────────────────────────────────────────────────────
 */

type Row = Record<string, unknown>;

const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];

const inADay = new Date(Date.now() + 20 * 3600 * 1000).toISOString();

const BOOKINGS: Row[] = [
  { id: 'b-on', user_id: 'u-on', start_time: inADay, service: { sale_mode: null, is_scheduled: true } },
  { id: 'b-off', user_id: 'u-off', start_time: inADay, service: { sale_mode: null, is_scheduled: true } },
  /* A business with a booking and no profile row at all. */
  { id: 'b-norow', user_id: 'u-norow', start_time: inADay, service: { sale_mode: null, is_scheduled: true } },
];

/* Learning Loop Phase A 5b: the send now passes the one pre-send gate. This
   file is about what the send does once it may send; the gate's decisions are
   proven in lib/business-os/jobs/__tests__. */
jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);
jest.mock('@/lib/business-os/jobs/loadHandlerFacts', () => ({
  createHandlerFactsCache: () => async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
  loadHandlerFacts: async () => ({ readState: 'ok', chasersOn: [], overdueMilestones: null, liveAgents: new Map(), coverageByGap: new Map(), claims: [] }),
}));

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const record = { table, ops: [] as Array<[string, unknown[]]> };
      calls.push(record);
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === 'then') {
              return (resolve: (v: unknown) => unknown) => {
                const isUpdate = record.ops.some(([op]) => op === 'update');
                if (table === 'scheduling_bookings' && !isUpdate) {
                  const inOp = record.ops.find(([op]) => op === 'in');
                  const allowed = inOp ? (inOp[1][1] as string[]) : null;
                  const rows = BOOKINGS.filter(b => !allowed || allowed.includes(b.user_id as string));
                  return resolve({ data: rows, error: null });
                }
                return resolve({ data: null, error: null });
              };
            }
            return (...args: unknown[]) => {
              record.ops.push([prop, args]);
              return builder;
            };
          },
        }
      );
      return builder;
    },
  },
}));

const mockListOn = jest.fn();
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { listUserIdsWithSwitchOn: (...a: unknown[]) => mockListOn(...a) },
}));

const mockSendIntake = jest.fn();
jest.mock('@/lib/services/BookingEmailService', () => ({
  BookingEmailService: { sendIntakeFormRequest: (...a: unknown[]) => mockSendIntake(...a) },
}));

jest.mock('@/lib/business-os/intakeReach', () => ({ intakeAppliesToService: () => true }));

const mockLogError = jest.fn();
jest.mock('@/lib/logger', () => {
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: (...a: unknown[]) => mockLogError(...a),
    debug: jest.fn(),
    child: () => logger,
  };
  return { createLogger: () => logger };
});

import { IntakeReminderService } from '../IntakeReminderService';

const service = new IntakeReminderService();

const bookingReads = () =>
  calls.filter(c => c.table === 'scheduling_bookings' && !c.ops.some(([op]) => op === 'update'));

const stampedIds = () =>
  calls
    .filter(c => c.table === 'scheduling_bookings' && c.ops.some(([op]) => op === 'update'))
    .flatMap(c => c.ops.filter(([op, args]) => op === 'eq' && args[0] === 'id').map(([, args]) => args[1]));

beforeEach(() => {
  calls.length = 0;
  jest.clearAllMocks();
  mockSendIntake.mockResolvedValue({ sent: true });
});

describe('a business with the switch on', () => {
  it('has its booking reminded and stamped, as today', async () => {
    mockListOn.mockResolvedValue({ data: ['u-on'], error: null });

    const result = await service.sendDue();

    expect(result.sent).toBe(1);
    expect(mockSendIntake).toHaveBeenCalledTimes(1);
    /* 5b: the send also carries who is sending and what it is for, so the
       pre-send gate can judge it; the reminder flag is what this file pins. */
    expect(mockSendIntake).toHaveBeenCalledWith(
      'b-on',
      'u-on',
      expect.objectContaining({ reminder: true, sender: 'chaser:intake_reminder' })
    );
    expect(stampedIds()).toEqual(['b-on']);
  });

  it('the bookings read asks for consenting businesses only', async () => {
    mockListOn.mockResolvedValue({ data: ['u-on'], error: null });

    await service.sendDue();

    const reads = bookingReads();
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(read.ops).toContainEqual(['in', ['user_id', ['u-on']]]);
    }
  });
});

describe('a business with the switch off, or with no profile row', () => {
  it('is reminded of nothing and stamped with nothing', async () => {
    /* u-off has the column false; u-norow has no profile row. Neither is listed. */
    mockListOn.mockResolvedValue({ data: ['u-on'], error: null });

    await service.sendDue();

    const reminded = mockSendIntake.mock.calls.map(([bookingId]) => bookingId);
    expect(reminded).not.toContain('b-off');
    expect(reminded).not.toContain('b-norow');
    expect(stampedIds()).not.toContain('b-off');
    expect(stampedIds()).not.toContain('b-norow');
  });

  it('with nobody switched on, the bookings are not even read', async () => {
    mockListOn.mockResolvedValue({ data: [], error: null });

    const result = await service.sendDue();

    expect(result).toEqual({ considered: 0, sent: 0, skipped: 0, failed: 0 });
    expect(bookingReads()).toHaveLength(0);
    expect(mockSendIntake).not.toHaveBeenCalled();
  });
});

describe('an unreadable switch', () => {
  it('sends nothing this run, stamps nothing, and logs once at error', async () => {
    mockListOn.mockResolvedValue({ data: null, error: new Error('connection reset') });

    const result = await service.sendDue();

    expect(result).toEqual({ considered: 0, sent: 0, skipped: 0, failed: 0 });
    expect(mockSendIntake).not.toHaveBeenCalled();
    expect(calls.filter(c => c.table === 'scheduling_bookings')).toHaveLength(0);
    expect(mockLogError).toHaveBeenCalledTimes(1);
    expect(mockLogError.mock.calls[0][1]).toMatch(/switch unreadable/i);
  });
});

describe('read once per run', () => {
  it('asks for the consent list exactly once, for the right column', async () => {
    mockListOn.mockResolvedValue({ data: ['u-on', 'u-off', 'u-norow'], error: null });

    await service.sendDue();

    expect(mockListOn).toHaveBeenCalledTimes(1);
    expect(mockListOn).toHaveBeenCalledWith('intake_reminder_enabled');
  });
});

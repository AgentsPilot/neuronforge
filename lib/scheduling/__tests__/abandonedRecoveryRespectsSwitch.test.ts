/**
 * The abandoned-checkout sweep writes only for businesses that said yes.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (OQ-15, SA SR-7, SR-14).
 *
 * `sendAbandonedRecoveries` emailed every business's unfinished checkouts with
 * no switch anywhere. `abandoned_recovery_enabled` (migration 20261144) is that
 * switch. The rules SR-7 sets, each pinned here:
 *
 *   switched on      the business's attempts are mailed, as today
 *   switched off     nothing is sent, and the attempt is NOT stamped (the stamp
 *                    is the agent's hand-off; a stamp nobody earned would hand
 *                    the agent a person who was never contacted)
 *   no profile row   reads as off (it is simply not in the consent list)
 *   unreadable       nothing is sent this run, one `error` line, no stamp
 *   once per run     the switch is read once, never per attempt
 *
 * ⚠️ No network: Supabase, the repository and the transport are all mocked.
 * ─────────────────────────────────────────────────────────────────────────────
 */

type Row = Record<string, unknown>;

/** Every query the code made, so a test can say what was and was not asked. */
const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];

const ATTEMPTS: Row[] = [
  {
    id: 'a-on',
    user_id: 'u-on',
    service_id: null,
    first_name: 'Dana',
    email: 'dana@example.com',
    start_time: null,
    timezone: null,
    page_url: 'https://example.com/book',
    locale: 'en',
    created_at: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'a-off',
    user_id: 'u-off',
    service_id: null,
    first_name: 'Noa',
    email: 'noa@example.com',
    start_time: null,
    timezone: null,
    page_url: 'https://example.com/book',
    locale: 'en',
    created_at: '2026-11-30T10:00:00.000Z',
  },
  {
    /* A business with attempts and no profile row at all. */
    id: 'a-norow',
    user_id: 'u-norow',
    service_id: null,
    first_name: 'Avi',
    email: 'avi@example.com',
    start_time: null,
    timezone: null,
    page_url: 'https://example.com/book',
    locale: 'en',
    created_at: '2026-11-29T10:00:00.000Z',
  },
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
                if (table === 'abandoned_bookings' && !isUpdate) {
                  const inOp = record.ops.find(([op]) => op === 'in');
                  const allowed = inOp ? (inOp[1][1] as string[]) : null;
                  const rows = ATTEMPTS.filter(a => !allowed || allowed.includes(a.user_id as string));
                  return resolve({ data: rows, error: null });
                }
                return resolve({ data: null, error: null });
              };
            }
            if (prop === 'maybeSingle') {
              return () => Promise.resolve({ data: null, error: null });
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

const mockSendEmail = jest.fn();
jest.mock('@/lib/notifications/emailTransport', () => ({
  sendEmail: (...a: unknown[]) => mockSendEmail(...a),
}));
jest.mock('@/lib/notifications/recordEmailSend', () => ({ recordEmailSend: jest.fn() }));
jest.mock('@/lib/email/branding', () => ({ resolveEmailBranding: jest.fn(async () => ({})) }));
jest.mock('@/lib/email/templates/booking-recovery', () => ({
  generateBookingRecoveryEmail: () => ({ subject: 'Finish booking', html: '<p>hi</p>' }),
}));
jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import { sendAbandonedRecoveries } from '../abandonedRecovery';

const log = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  child: () => log,
};

const run = () => sendAbandonedRecoveries(log as never);

/*
 * The sweep's LIST read only. The per-attempt "was this person already
 * emailed recently" check also reads `abandoned_bookings`, but it is scoped
 * to the attempt's own `user_id` with `eq` and filters by `email` with
 * `ilike`, so it is told apart by that and left out here.
 */
const attemptReads = () =>
  calls.filter(
    c =>
      c.table === 'abandoned_bookings' &&
      !c.ops.some(([op]) => op === 'update') &&
      !c.ops.some(([op]) => op === 'ilike')
  );

const stampedIds = () =>
  calls
    .filter(c => c.table === 'abandoned_bookings' && c.ops.some(([op]) => op === 'update'))
    .flatMap(c => c.ops.filter(([op, args]) => op === 'eq' && args[0] === 'id').map(([, args]) => args[1]));

beforeEach(() => {
  calls.length = 0;
  jest.clearAllMocks();
  mockSendEmail.mockResolvedValue({ sent: true });
});

describe('a business with the switch on', () => {
  it('has its attempt mailed and stamped, as today', async () => {
    mockListOn.mockResolvedValue({ data: ['u-on'], error: null });

    const sent = await run();

    expect(sent).toBe(1);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0].to).toEqual(['dana@example.com']);
    expect(stampedIds()).toEqual(['a-on']);
  });

  it('the attempts read asks for consenting businesses only', async () => {
    mockListOn.mockResolvedValue({ data: ['u-on'], error: null });

    await run();

    const reads = attemptReads();
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(read.ops).toContainEqual(['in', ['user_id', ['u-on']]]);
    }
  });
});

describe('a business with the switch off, or with no profile row', () => {
  it('is sent nothing, and its attempts are not stamped', async () => {
    /* u-off has the column false; u-norow has no profile row. Neither is listed. */
    mockListOn.mockResolvedValue({ data: ['u-on'], error: null });

    await run();

    const recipients = mockSendEmail.mock.calls.map(([arg]) => (arg as { to: string[] }).to[0]);
    expect(recipients).not.toContain('noa@example.com');
    expect(recipients).not.toContain('avi@example.com');
    expect(stampedIds()).not.toContain('a-off');
    expect(stampedIds()).not.toContain('a-norow');
  });

  it('with nobody switched on, the attempts are not even read', async () => {
    mockListOn.mockResolvedValue({ data: [], error: null });

    const sent = await run();

    expect(sent).toBe(0);
    expect(attemptReads()).toHaveLength(0);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('an unreadable switch', () => {
  it('sends nothing this run, stamps nothing, and logs once at error', async () => {
    mockListOn.mockResolvedValue({ data: null, error: new Error('connection reset') });

    const sent = await run();

    expect(sent).toBe(0);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(calls.filter(c => c.table === 'abandoned_bookings')).toHaveLength(0);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0][1]).toMatch(/switch unreadable/i);
  });
});

describe('read once per run', () => {
  it('asks for the consent list exactly once, for the right column', async () => {
    mockListOn.mockResolvedValue({ data: ['u-on', 'u-off', 'u-norow'], error: null });

    await run();

    expect(mockListOn).toHaveBeenCalledTimes(1);
    expect(mockListOn).toHaveBeenCalledWith('abandoned_recovery_enabled');
  });
});

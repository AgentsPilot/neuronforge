/**
 * "Not now" hides a card for a bounded time, never for good and never backwards.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (A0-R10, SA ruling OQ-3).
 *
 * `snoozeUntil` was any datetime the client sent. A date in the past hid
 * nothing and still wrote a `snoozed` history row; a date years ahead buried a
 * card about money for good under a label that promised a deferral. The route
 * now accepts only the future, and at most 30 days ahead. The card asks for a
 * week.
 *
 * ⚠️ No network: Supabase and the repository are mocked.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockFindById = jest.fn();
const mockSnooze = jest.fn();

jest.mock('@/lib/business-os/insight/repository/InsightRepository', () => ({
  InsightRepository: class {
    findById = (...a: unknown[]) => mockFindById(...a);
    snooze = (...a: unknown[]) => mockSnooze(...a);
  },
}));

import { POST } from '../route';

const INSIGHT_ID = '22222222-2222-4222-8222-222222222222';
const DAY = 86_400_000;

function request(body: unknown) {
  return {
    json: async () => body,
    headers: new Headers(),
  } as unknown as Parameters<typeof POST>[0];
}

const snoozeFor = (offsetMs: number) =>
  POST(
    request({
      insightId: INSIGHT_ID,
      action: 'snooze',
      snoozeUntil: new Date(Date.now() + offsetMs).toISOString(),
    })
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ id: 'user-1' });
  mockFindById.mockResolvedValue({ data: { id: INSIGHT_ID, user_id: 'user-1', status: 'new' }, error: null });
  mockSnooze.mockResolvedValue({ data: null, error: null });
});

describe('the bounds', () => {
  it('a week ahead, what the card sends, is accepted and snoozes this user\'s insight', async () => {
    const res = await snoozeFor(7 * DAY);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.status).toBe('snoozed');
    expect(mockSnooze).toHaveBeenCalledTimes(1);
    expect(mockSnooze.mock.calls[0][0]).toBe(INSIGHT_ID);
    expect(mockSnooze.mock.calls[0][1]).toBe('user-1');
  });

  it('30 days ahead is the outer bound and is accepted', async () => {
    // A minute inside the bound, so the request's own travel time cannot tip it over.
    const res = await snoozeFor(30 * DAY - 60_000);
    expect(res.status).toBe(200);
  });

  it('31 days ahead is refused with 400, and nothing is written', async () => {
    const res = await snoozeFor(31 * DAY);

    expect(res.status).toBe(400);
    expect(mockSnooze).not.toHaveBeenCalled();
  });

  it('a date in the past is refused with 400, and nothing is written', async () => {
    const res = await snoozeFor(-DAY);

    expect(res.status).toBe(400);
    expect(mockSnooze).not.toHaveBeenCalled();
  });

  it('a value that is not a datetime is refused with 400', async () => {
    const res = await POST(request({ insightId: INSIGHT_ID, action: 'snooze', snoozeUntil: 'next week' }));

    expect(res.status).toBe(400);
    expect(mockSnooze).not.toHaveBeenCalled();
  });

  it('a snooze with no date is still refused, as before', async () => {
    const res = await POST(request({ insightId: INSIGHT_ID, action: 'snooze' }));

    expect(res.status).toBe(400);
    expect(mockSnooze).not.toHaveBeenCalled();
  });
});

describe('the ordinary refusals', () => {
  it('401 without a user', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await snoozeFor(7 * DAY);

    expect(res.status).toBe(401);
    expect(mockSnooze).not.toHaveBeenCalled();
  });

  it('404 for an insight that is not this user\'s', async () => {
    mockFindById.mockResolvedValue({ data: null, error: null });

    const res = await snoozeFor(7 * DAY);

    expect(res.status).toBe(404);
    expect(mockSnooze).not.toHaveBeenCalled();
  });
});

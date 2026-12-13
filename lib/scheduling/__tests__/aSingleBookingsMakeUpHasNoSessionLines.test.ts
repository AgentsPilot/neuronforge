/**
 * @jest-environment node
 *
 * A single booking's make-up is not listed as "Session 1" in the client's
 * emails (ClickUp 1gaepaw15h5).
 *
 * Every client email (confirmation, reschedule, cancellation, missed meeting,
 * receipt) prints `packageSessionLines`, and prints nothing when it returns
 * `[]`, the answer for an ordinary booking. A make-up on a single booking is
 * numbered, so the helper listed it as a package session. It now asks the
 * shared `isPackageBooking` first.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

/** What each table answers. Anything not listed answers no rows. */
let meetingRows: Array<Record<string, unknown>> = [];

jest.mock('@/lib/supabaseServer', () => {
  /*
   * One builder for every query: chainable on any method, and awaitable at any
   * point. The helper's later reads (stages, invoices, charges, the quote) only
   * have to not break; this file is about whether it lists anything at all.
   */
  const builder = (table: string): unknown => {
    const result = { data: table === 'scheduling_meetings' ? meetingRows : [], error: null };
    const target: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
    };
    const proxy: unknown = new Proxy(target, {
      get(obj, prop: string) {
        if (prop in obj) return obj[prop];
        return () => proxy;
      },
    });
    return proxy;
  };
  return { supabaseServer: { from: (table: string) => builder(table) } };
});

import { packageSessionLines } from '@/lib/scheduling/packageSessionLines';

beforeEach(() => {
  meetingRows = [];
});

describe('a single booking whose missed meeting was made up', () => {
  it('has no session lines, like any ordinary booking', async () => {
    meetingRows = [
      { id: 'mu1', start_time: '2026-12-03T09:00:00Z', meeting_status: 'no_show', session_number: 1, occurrence_number: 1, replaces_meeting_id: 'orig' },
      { id: 'mu2', start_time: '2026-12-10T09:00:00Z', meeting_status: null, session_number: 2, occurrence_number: 1, replaces_meeting_id: 'mu1' },
    ];

    await expect(packageSessionLines('b1', 'user-1')).resolves.toEqual([]);
  });
});

describe('a package (unchanged)', () => {
  it('still lists its sessions by number', async () => {
    meetingRows = [
      { id: 's1', start_time: '2026-12-03T09:00:00Z', meeting_status: 'held', session_number: 1, occurrence_number: 1, replaces_meeting_id: null },
      { id: 's2', start_time: '2026-12-10T09:00:00Z', meeting_status: null, session_number: 2, occurrence_number: 1, replaces_meeting_id: null },
    ];

    const lines = await packageSessionLines('p1', 'user-1');

    expect(lines.map(line => line.number)).toEqual([1, 2]);
  });

  it('still lists a package whose session was made up', async () => {
    meetingRows = [
      { id: 's1', start_time: '2026-12-03T09:00:00Z', meeting_status: 'no_show', session_number: 1, occurrence_number: 1, replaces_meeting_id: null },
      { id: 's2', start_time: '2026-12-10T09:00:00Z', meeting_status: null, session_number: 2, occurrence_number: 1, replaces_meeting_id: 's1' },
    ];

    const lines = await packageSessionLines('p1', 'user-1');

    expect(lines).toHaveLength(2);
  });
});

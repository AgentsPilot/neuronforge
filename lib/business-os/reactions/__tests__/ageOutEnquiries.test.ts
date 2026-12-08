/**
 * An enquiry that left the card unanswered becomes ONE `expired` record
 * (Learning Loop Phase A slice 7, A1-R11; SA ruling on S7-D10: enquiries yes,
 * meetings no).
 *
 *   - an enquiry past the window that was never sent a booking link and never
 *     booked is recorded once, keyed on the contact, typed as its exposure is
 *   - one answered (booking link or chase) or booked did not age out
 *   - the window, the filter and the "answered" list are the gap's own
 *   - every later read and the write are scoped to each row's own user; a
 *     read that fails records nothing; the step never throws
 *   - the cron runs it after the client-reply age-out; no meeting age-out
 *
 * Repositories are stubbed: no test here reaches the network (G8).
 */

const listEnquiriesCreatedBetween = jest.fn();
const contactIdsWithActivities = jest.fn();
const contactIdsWithBookings = jest.fn();
const recordAgedOut = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: { listEnquiriesCreatedBetween: (...a: unknown[]) => listEnquiriesCreatedBetween(...a) },
}));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { contactIdsWithActivities: (...a: unknown[]) => contactIdsWithActivities(...a) },
}));
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { contactIdsWithBookings: (...a: unknown[]) => contactIdsWithBookings(...a) },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordAgedOut: (...a: unknown[]) => recordAgedOut(...a) },
}));
/* Only the gap's constants are read from the gap module. */
jest.mock('@/lib/business-os/gaps/definitions', () => ({
  CLIENT_REPLY_WAITING_DAYS: 14,
  ENQUIRY_UNANSWERED_DAYS: 14,
  ANSWERED_ACTIVITIES: ['booking_link_sent', 'booking_link_chase'],
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { ageOutEnquiries, agedOutEnquiries } from '../ageOutEnquiries';
import { ENQUIRY_CONTACT_FILTER } from '@/lib/business-os/leads/emailEnquiry';
import type { Logger } from '@/lib/logger';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const now = new Date('2026-12-08T10:00:00.000Z');

describe('agedOutEnquiries (pure)', () => {
  it('an unanswered enquiry is one record keyed on the contact, typed as its exposure', () => {
    expect(agedOutEnquiries([{ id: 'c-1' }, { id: 'c-1' }], new Set())).toEqual([
      {
        gapId: 'enquiry_unanswered',
        recommendationType: 'lead_enquiry:send_booking_link',
        jobId: 'lead_enquiry',
        actionId: null,
        entityType: 'contact',
        entityId: 'c-1',
        contactId: 'c-1',
        createdBySender: 'system:needs_you',
      },
    ]);
  });

  it('an answered or booked enquiry did not age out', () => {
    expect(agedOutEnquiries([{ id: 'c-1' }, { id: 'c-2' }], new Set(['c-1']))).toHaveLength(1);
  });
});

describe('the cron step', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    contactIdsWithActivities.mockResolvedValue({ data: new Set(), error: null });
    contactIdsWithBookings.mockResolvedValue({ data: new Set(), error: null });
    recordAgedOut.mockImplementation(async (_u: string, rows: unknown[]) => ({ data: rows.length, error: null }));
  });

  it('sweeps the gap\'s own window with the gap\'s own filter', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({ data: [], error: null });
    await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });
    const [filter, , to] = listEnquiriesCreatedBetween.mock.calls[0] as [string, Date, Date];
    expect(filter).toBe(ENQUIRY_CONTACT_FILTER);
    expect(to.toISOString()).toBe('2026-11-24T10:00:00.000Z');
  });

  it('scopes the answered reads and the write to each row\'s own user', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({
      data: [
        { id: 'c-1', user_id: 'owner-a', created_at: '2026-11-23T09:00:00.000Z' },
        { id: 'c-9', user_id: 'owner-b', created_at: '2026-11-23T09:00:00.000Z' },
      ],
      error: null,
    });
    contactIdsWithBookings.mockImplementation(async (userId: string) => ({
      data: new Set(userId === 'owner-b' ? ['c-9'] : []),
      error: null,
    }));

    const result = await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });

    expect(contactIdsWithActivities).toHaveBeenCalledWith('owner-a', ['c-1'], ['booking_link_sent', 'booking_link_chase']);
    expect(contactIdsWithBookings).toHaveBeenCalledWith('owner-b', ['c-9']);
    expect(recordAgedOut).toHaveBeenCalledTimes(1);
    expect(recordAgedOut).toHaveBeenCalledWith('owner-a', [expect.objectContaining({ entityId: 'c-1' })]);
    expect(result).toEqual({ swept: 2, recorded: 1, failed: 0 });
  });

  it('records nothing when it cannot tell whether they were answered', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({ data: [{ id: 'c-1', user_id: 'owner-a', created_at: 'x' }], error: null });
    contactIdsWithActivities.mockResolvedValue({ data: null, error: new Error('timeout') });
    const result = await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });
    expect(recordAgedOut).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it('a failed sweep is reported, never thrown', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({ data: null, error: new Error('down') });
    await expect(ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger })).resolves.toMatchObject({ failed: 1 });
  });
});

describe('one definition, and only the ruled gaps', () => {
  it('the gap reads the exported window and answered list', () => {
    const gaps = readFileSync(join(process.cwd(), 'lib/business-os/gaps/definitions.ts'), 'utf8');
    expect(gaps).toMatch(/export const ENQUIRY_UNANSWERED_DAYS = 14;/);
    expect(gaps).toMatch(/\.gte\('created_at', daysAgo\(now, ENQUIRY_UNANSWERED_DAYS\)\)/);
    expect(gaps).toMatch(/export const ANSWERED_ACTIVITIES = \['booking_link_sent', 'booking_link_chase'\];/);
  });

  it('the cron runs it after the reply age-out, and runs no meeting age-out (S7-D10)', () => {
    const route = readFileSync(join(process.cwd(), 'app/api/cron/lead-response/route.ts'), 'utf8');
    expect(route.indexOf('await ageOutEnquiries({')).toBeGreaterThan(route.indexOf('await ageOutReplyWaits({'));
    expect(route).not.toMatch(/meeting_unmarked|meeting_auto_completed/);
  });
});

/**
 * An enquiry that left the card unanswered becomes ONE `expired` record
 * (Learning Loop Phase A slice 7, A1-R11; SA ruling on S7-D10: enquiries yes,
 * meetings no).
 *
 *   - an enquiry past the window that was never sent a booking link and never
 *     booked is recorded once, keyed on the contact, typed as its exposure is
 *   - one answered (an email, a call, a meeting or a quote after it arrived,
 *     OD-9) or booked did not age out; an arrival row never answers it
 *   - one the owner moved to a client, lost or archived stage did not age out
 *     (OD-10)
 *   - the window, the filter and the "answered" list are the gap's own
 *   - every later read and the write are scoped to each row's own user; a
 *     read that fails records nothing; the step never throws
 *   - the cron runs it after the client-reply age-out; no meeting age-out
 *
 * Repositories are stubbed: no test here reaches the network (G8).
 */

const listEnquiriesCreatedBetween = jest.fn();
const answerActivitiesFor = jest.fn();
const listStages = jest.fn();
const contactIdsWithBookings = jest.fn();
const recordAgedOut = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: { listEnquiriesCreatedBetween: (...a: unknown[]) => listEnquiriesCreatedBetween(...a) },
}));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { answerActivitiesFor: (...a: unknown[]) => answerActivitiesFor(...a) },
  ANSWER_ACTIVITIES_PAGE: 10,
}));
jest.mock('@/lib/repositories/CRMPipelineStagesRepository', () => ({
  crmPipelineStagesRepository: { list: (...a: unknown[]) => listStages(...a) },
}));
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { contactIdsWithBookings: (...a: unknown[]) => contactIdsWithBookings(...a) },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordAgedOut: (...a: unknown[]) => recordAgedOut(...a) },
}));
/* Only the gap's constants are read from the gap module; they are the shared ones. */
jest.mock('@/lib/business-os/gaps/definitions', () => {
  const shared = jest.requireActual('@/lib/business-os/leads/enquiryAnswered');
  return {
    CLIENT_REPLY_WAITING_DAYS: 14,
    ENQUIRY_UNANSWERED_DAYS: shared.ENQUIRY_WINDOW_DAYS,
    ANSWERED_ACTIVITIES: shared.ENQUIRY_ANSWER_ACTIVITIES,
  };
});

import { readFileSync } from 'fs';
import { join } from 'path';
import { ageOutEnquiries, agedOutEnquiries } from '../ageOutEnquiries';
import { ENQUIRY_CONTACT_FILTER } from '@/lib/business-os/leads/emailEnquiry';
import type { Logger } from '@/lib/logger';
import { ENQUIRY_ANSWER_ACTIVITIES } from '@/lib/business-os/leads/enquiryAnswered';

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
    answerActivitiesFor.mockResolvedValue({ data: [], error: null });
    contactIdsWithBookings.mockResolvedValue({ data: new Set(), error: null });
    listStages.mockResolvedValue({
      data: [
        { stage_key: 'inquiry', stage_type: 'lead' },
        { stage_key: 'active', stage_type: 'client' },
        { stage_key: 'gone', stage_type: 'lost' },
        { stage_key: 'shelved', stage_type: 'archived' },
        { stage_key: 'former', stage_type: 'past_client' },
      ],
      error: null,
    });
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

    expect(answerActivitiesFor).toHaveBeenCalledWith('owner-a', ['c-1'], ENQUIRY_ANSWER_ACTIVITIES);
    expect(listStages).toHaveBeenCalledWith('owner-a');
    expect(contactIdsWithBookings).toHaveBeenCalledWith('owner-b', ['c-9']);
    expect(recordAgedOut).toHaveBeenCalledTimes(1);
    expect(recordAgedOut).toHaveBeenCalledWith('owner-a', [expect.objectContaining({ entityId: 'c-1' })]);
    expect(result).toEqual({ swept: 2, recorded: 1, failed: 0 });
  });

  it('records nothing when it cannot tell whether they were answered', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({ data: [{ id: 'c-1', user_id: 'owner-a', created_at: 'x' }], error: null });
    answerActivitiesFor.mockResolvedValue({ data: null, error: new Error('timeout') });
    const result = await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });
    expect(recordAgedOut).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it('records nothing when the answers read hits its page cap: it may be truncated (SA F-2a comment 1)', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({
      data: [{ id: 'c-1', user_id: 'owner-a', created_at: '2026-11-23T09:00:00.000Z', stage: 'inquiry' }],
      error: null,
    });
    /* A full page (the mocked cap is 10), none of them about c-1: the cut-off row might have been. */
    answerActivitiesFor.mockResolvedValue({
      data: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(id => ({ contact_id: id, activity_type: 'call', activity_date: '2026-11-24T09:00:00.000Z' })),
      error: null,
    });
    const result = await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });
    expect(recordAgedOut).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('records nothing when the stage list cannot be read', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({ data: [{ id: 'c-1', user_id: 'owner-a', created_at: 'x' }], error: null });
    listStages.mockResolvedValue({ data: null, error: new Error('timeout') });
    const result = await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });
    expect(recordAgedOut).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it('a call, an email or a quote after the enquiry answered it; an arrival row did not (OD-9)', async () => {
    const arrived = '2026-11-23T09:00:00.000Z';
    const later = '2026-11-23T12:00:00.000Z';
    listEnquiriesCreatedBetween.mockResolvedValue({
      data: ['called', 'emailed', 'quoted', 'alerted'].map(id => ({ id, user_id: 'owner-a', created_at: arrived, stage: 'inquiry' })),
      error: null,
    });
    answerActivitiesFor.mockResolvedValue({
      data: [
        { contact_id: 'called', activity_type: 'call', activity_date: later },
        { contact_id: 'emailed', activity_type: 'email', activity_date: later },
        { contact_id: 'quoted', activity_type: 'proposal_sent', activity_date: later },
        /* Arrival rows, even if a reader passed them in, never answer. */
        { contact_id: 'alerted', activity_type: 'lead_alert_sent', activity_date: later },
        { contact_id: 'alerted', activity_type: 'enquiry_received', activity_date: arrived },
      ],
      error: null,
    });

    await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });

    expect(recordAgedOut).toHaveBeenCalledWith('owner-a', [expect.objectContaining({ entityId: 'alerted' })]);
  });

  it('a person moved to a client, lost or archived stage did not age out; a past client did (OD-10)', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({
      data: [
        { id: 'won', stage: 'active' },
        { id: 'lost', stage: 'gone' },
        { id: 'shelved', stage: 'shelved' },
        { id: 'former', stage: 'former' },
        { id: 'waiting', stage: 'inquiry' },
      ].map(r => ({ ...r, user_id: 'owner-a', created_at: '2026-11-23T09:00:00.000Z' })),
      error: null,
    });

    await ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger });

    const written = (recordAgedOut.mock.calls[0]?.[1] ?? []) as Array<{ entityId: string }>;
    expect(written.map(r => r.entityId).sort()).toEqual(['former', 'waiting']);
  });

  it('a failed sweep is reported, never thrown', async () => {
    listEnquiriesCreatedBetween.mockResolvedValue({ data: null, error: new Error('down') });
    await expect(ageOutEnquiries({ now, deadlineMs: Date.now() + 10_000, logger })).resolves.toMatchObject({ failed: 1 });
  });
});

describe('one definition, and only the ruled gaps', () => {
  it('the gap reads the exported window and answered list', () => {
    const gaps = readFileSync(join(process.cwd(), 'lib/business-os/gaps/definitions.ts'), 'utf8');
    /* Both now come from the one shared definition (OD-9, OD-11). */
    expect(gaps).toMatch(/export const ENQUIRY_UNANSWERED_DAYS = ENQUIRY_WINDOW_DAYS;/);
    expect(gaps).toMatch(/\.gte\('created_at', daysAgo\(now, ENQUIRY_UNANSWERED_DAYS\)\)/);
    expect(gaps).toMatch(/export const ANSWERED_ACTIVITIES = ENQUIRY_ANSWER_ACTIVITIES;/);
  });

  it('the cron runs it after the reply age-out, and runs no meeting age-out (S7-D10)', () => {
    const route = readFileSync(join(process.cwd(), 'app/api/cron/lead-response/route.ts'), 'utf8');
    expect(route.indexOf('await ageOutEnquiries({')).toBeGreaterThan(route.indexOf('await ageOutReplyWaits({'));
    expect(route).not.toMatch(/meeting_unmarked|meeting_auto_completed/);
  });
});

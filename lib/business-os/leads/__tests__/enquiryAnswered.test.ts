/**
 * One definition of "this enquiry has been answered", and of "it is no longer
 * an enquiry" (owner decisions OD-9, OD-10, OD-11, 2026-12-10).
 *
 * The Needs-you gap `enquiry_unanswered`, its age-out and the advisor detector
 * `sales_stalled` must give the same answer about the same person, so all
 * three read `leads/enquiryAnswered.ts`. The most dangerous mistake is counting
 * an ARRIVAL row as an answer: every enquiry would read as answered the moment
 * it landed and both cards would go silent for good.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import {
  ENQUIRY_ANSWER_ACTIVITIES,
  ENQUIRY_ARRIVAL_ACTIVITIES,
  ENQUIRY_CLOSED_STAGE_TYPES,
  ENQUIRY_WINDOW_DAYS,
  answeredEnquiryIds,
  enquiryClosedByStage,
} from '../enquiryAnswered';
import { ENQUIRY_RECEIVED_ACTIVITY, LEAD_ALERT_SENT_ACTIVITY } from '@/lib/repositories/CRMActivityRepository';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const ARRIVED = '2026-12-01T09:00:00.000Z';
const LATER = '2026-12-01T15:00:00.000Z';
const enquiry = (id: string, created_at: string | null = ARRIVED) => ({ id, created_at });
const activity = (contact_id: string, activity_type: string, activity_date: string | null = LATER) => ({
  contact_id,
  activity_type,
  activity_date,
});

describe('what answers an enquiry (OD-9)', () => {
  it.each([
    ['an email sent', 'email'],
    ['an email sent (timeline type)', 'email_sent'],
    ['a reply sent from the card', 'reply_sent'],
    ['a booking link', 'booking_link_sent'],
    ['a booking link chase', 'booking_link_chase'],
    ['a call logged', 'call'],
    ['a meeting logged', 'meeting'],
    ['a quote sent', 'proposal_sent'],
  ])('%s, after it arrived', (_label, type) => {
    expect(answeredEnquiryIds([enquiry('c1')], [activity('c1', type)], [])).toEqual(new Set(['c1']));
  });

  it('a booking, at any time', () => {
    expect(answeredEnquiryIds([enquiry('c1')], [], ['c1'])).toEqual(new Set(['c1']));
  });

  it('an answer with no date still counts, as it always has', () => {
    expect(answeredEnquiryIds([enquiry('c1')], [activity('c1', 'call', null)], [])).toEqual(new Set(['c1']));
  });

  it('an answer a minute "before" the arrival is a clock difference, and counts', () => {
    const justBefore = '2026-12-01T08:59:00.000Z';
    expect(answeredEnquiryIds([enquiry('c1')], [activity('c1', 'booking_link_sent', justBefore)], [])).toEqual(
      new Set(['c1'])
    );
  });

  it('an answer from well before the enquiry does not answer it', () => {
    const lastMonth = '2026-11-01T09:00:00.000Z';
    expect(answeredEnquiryIds([enquiry('c1')], [activity('c1', 'email', lastMonth)], []).size).toBe(0);
  });

  it('only answers the person it was about', () => {
    expect(answeredEnquiryIds([enquiry('c1'), enquiry('c2')], [activity('c2', 'call')], [])).toEqual(
      new Set(['c2'])
    );
  });
});

describe('what never answers an enquiry', () => {
  it.each(ENQUIRY_ARRIVAL_ACTIVITIES.map(t => [t]))('the arrival row %s', type => {
    expect(answeredEnquiryIds([enquiry('c1')], [activity('c1', type)], []).size).toBe(0);
  });

  it.each([['note'], ['contact_updated'], ['document_uploaded'], ['task_completed'], ['stage_changed']])(
    'the owner working rather than the person hearing back: %s',
    type => {
      expect(answeredEnquiryIds([enquiry('c1')], [activity('c1', type)], []).size).toBe(0);
    }
  );

  it('the answer list and the arrival list never meet', () => {
    const answers = new Set(ENQUIRY_ANSWER_ACTIVITIES);
    for (const arrival of ENQUIRY_ARRIVAL_ACTIVITIES) expect(answers.has(arrival)).toBe(false);
  });

  it('the arrival list names the repository\'s own arrival constants', () => {
    expect(ENQUIRY_ARRIVAL_ACTIVITIES).toEqual(
      expect.arrayContaining([ENQUIRY_RECEIVED_ACTIVITY, LEAD_ALERT_SENT_ACTIVITY, 'contact_created'])
    );
    /* Read from the source: importing the send service would load its whole mail stack. */
    const linkType = read('lib/services/LeadBookingLinkService.ts').match(
      /export const BOOKING_LINK_ACTIVITY = '([a-z_]+)';/
    )?.[1];
    expect(linkType).toBeTruthy();
    expect(ENQUIRY_ANSWER_ACTIVITIES).toContain(linkType);
  });
});

describe('when it stops being an enquiry (OD-10, OD-11)', () => {
  it('client, lost and archived close it; past_client does not', () => {
    expect([...ENQUIRY_CLOSED_STAGE_TYPES].sort()).toEqual(['archived', 'client', 'lost']);
  });

  it('a contact whose stage key has a closing type is closed', () => {
    const closed = new Set(['active', 'gone']);
    expect(enquiryClosedByStage('active', closed)).toBe(true);
    expect(enquiryClosedByStage('inquiry', closed)).toBe(false);
    expect(enquiryClosedByStage(null, closed)).toBe(false);
  });

  it('fourteen days, on both surfaces', () => {
    expect(ENQUIRY_WINDOW_DAYS).toBe(14);
  });
});

describe('the three readers share it, and none keeps its own copy', () => {
  it('the Needs-you gap takes its list and window from the shared definition', () => {
    const gaps = read('lib/business-os/gaps/definitions.ts');
    expect(gaps).toMatch(/export const ANSWERED_ACTIVITIES = ENQUIRY_ANSWER_ACTIVITIES;/);
    expect(gaps).toMatch(/export const ENQUIRY_UNANSWERED_DAYS = ENQUIRY_WINDOW_DAYS;/);
    expect(gaps).toMatch(/answeredEnquiryIds\(/);
    expect(gaps).toMatch(/enquiryClosedByStage\(/);
  });

  it('the age-out applies the same verdicts', () => {
    const ageOut = read('lib/business-os/reactions/ageOutEnquiries.ts');
    expect(ageOut).toMatch(/answeredEnquiryIds\(/);
    expect(ageOut).toMatch(/enquiryClosedByStage\(/);
  });

  it('sales_stalled reads the shared list, closed stages and window', () => {
    const detector = read('lib/business-os/insight/detectors/catalog/SalesStalledDetector.ts');
    expect(detector).toMatch(/ENQUIRY_ANSWER_ACTIVITIES/);
    expect(detector).toMatch(/answeredEnquiryIds\(/);
    expect(detector).toMatch(/enquiryClosedByStage\(/);
    expect(detector).toMatch(/ENQUIRY_WINDOW_DAYS/);
  });

  it('no reader holds a literal answered list any more', () => {
    for (const rel of [
      'lib/business-os/gaps/definitions.ts',
      'lib/business-os/reactions/ageOutEnquiries.ts',
      'lib/business-os/insight/detectors/catalog/SalesStalledDetector.ts',
    ]) {
      expect(read(rel)).not.toMatch(/\[\s*'booking_link_sent',\s*'booking_link_chase'\s*\]/);
    }
  });
});

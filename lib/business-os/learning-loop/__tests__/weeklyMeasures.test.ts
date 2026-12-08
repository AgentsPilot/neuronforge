/**
 * The six learning-loop measures per week (B2, requirement 6.3), on a
 * hand-counted fixture. Each expected figure is counted in the comment beside
 * the fixture row it comes from.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import type { MeasuredInterval } from '@/lib/business-os/jobs/minInterval';
import { ENQUIRY_RECEIVED_ACTIVITY, LEAD_ALERT_SENT_ACTIVITY } from '@/lib/repositories/CRMActivityRepository';
import {
  ENQUIRY_ACTIVITY,
  LEAD_ALERT_ACTIVITY,
  LEAD_ALERT_REASON_CLASS,
  computeWeeklyMeasures,
  type LeadAlertInputs,
  type MeasureDecisionRow,
  type MeasureReactionRow,
  type WeeklyMeasuresInput,
} from '../weeklyMeasures';

const ACCOUNT = '99999999-9999-4999-8999-999999999999';

/** Before every source started (counted since 2026-12-08), then two counted weeks. */
const BEFORE = { start: '2026-11-30T00:00:00.000Z', end: '2026-12-07T00:00:00.000Z' };
const WEEK_A = { start: '2026-12-14T00:00:00.000Z', end: '2026-12-21T00:00:00.000Z' };
const WEEK_B = { start: '2026-12-21T00:00:00.000Z', end: '2026-12-28T00:00:00.000Z' };
const BUCKETS = [BEFORE, WEEK_A, WEEK_B];
const IN_A = '2026-12-15T10:00:00.000Z';
const IN_BEFORE = '2026-12-01T10:00:00.000Z';

const INTERVALS: Record<string, MeasuredInterval> = {
  invoice_chase: { kind: 'hours', hours: 40 },
  booking_reminder: { kind: 'once_per_entity' },
  invoice_delivery: { kind: 'excluded' },
};

let n = 0;
function reaction(over: Partial<MeasureReactionRow>): MeasureReactionRow {
  n += 1;
  return { id: `r${n}`, created_at: IN_A, ...over };
}

const HELD = { gap_id: 'held_for_approval', job_id: 'invoice_chase', recommendation_type: 'invoice_chase:chaser:overdue' };
const SEND = { gap_id: 'quote_waiting', job_id: 'quote_follow_up', recommendation_type: 'quote_follow_up:remind' };

const REACTIONS: MeasureReactionRow[] = [
  reaction({ ...HELD, reaction: 'approved' }), //            m1 n+d, m2 d        (held)
  reaction({ ...HELD, reaction: 'edited' }), //              m1 d,   m2 n+d      (held)
  reaction({ ...HELD, reaction: 'dismissed' }), //           m1 d,   m3 held
  reaction({ ...SEND, reaction: 'approved' }), //            m1 n+d, m2 d        (no_draft is stored as approved)
  reaction({ ...SEND, reaction: 'dismissed', sub_reason: 'not_now' }), // m1 d, m3 Needs-you
  reaction({ gap_id: 'enquiry_unanswered', job_id: 'email_enquiry', recommendation_type: 'email_enquiry:reply', reaction: 'expired', sub_reason: 'aged_out' }), // m1 d, m3 Needs-you (aged out, surface system)
  reaction({ gap_id: 'quote_waiting', job_id: null, recommendation_type: 'write_quote', reaction: 'approved' }), // navigation: outside m1/m2 (G-4)
  reaction({ insight_id: 'ins-1', detector_id: 'rev_drop', action: 'snoozed' }), // m3 advisor (legacy, null surface)
  reaction({ insight_id: 'ins-1', detector_id: 'rev_drop', action: 'acted' }), //   not negative
  reaction({ gap_id: 'quote_waiting', job_id: 'quote_follow_up', action: 'viewed' }), // items shown Needs-you
  reaction({ gap_id: 'quote_waiting', job_id: 'quote_follow_up', action: 'viewed' }), // items shown Needs-you
  reaction({ gap_id: 'held_for_approval', job_id: 'invoice_chase', action: 'viewed' }), // items shown held
  reaction({ insight_id: 'ins-1', detector_id: 'rev_drop', action: 'viewed' }), //  advisor exposure: not "items shown"
  reaction({ ...HELD, reaction: 'approved', created_at: IN_BEFORE }), //             before counted-since
];

function decision(over: Partial<MeasureDecisionRow>): MeasureDecisionRow {
  n += 1;
  return {
    id: `d${String(n).padStart(4, '0')}`,
    user_id: ACCOUNT,
    created_at: IN_A,
    job_id: 'invoice_chase',
    entity_id: 'inv-1',
    decision: 'pass',
    send_failed_at: null,
    reasons: [],
    hold_status: null,
    resolved_at: null,
    ...over,
  };
}

const HOLD = { decision: 'hold', job_id: 'invoice_chase', entity_id: 'inv-h' } as const;
const DECISIONS: MeasureDecisionRow[] = [
  decision({ ...HOLD, hold_status: 'released', resolved_at: IN_A, reasons: ['amount_above_median'] }), // m4 n+d
  decision({ ...HOLD, hold_status: 'released_edited', resolved_at: IN_A, reasons: ['amount_above_median', 'first_invoice'] }), // m4 d, under both reasons
  /* Created before the range (the lookback), resolved inside it: counted in week A. */
  decision({ ...HOLD, created_at: '2026-12-12T10:00:00.000Z', hold_status: 'rejected', resolved_at: IN_A, reasons: ['first_invoice'] }), // m4 d
  decision({ ...HOLD, hold_status: 'expired', resolved_at: IN_A, reasons: [] }), //  m4 d
  decision({ ...HOLD, hold_status: 'superseded', resolved_at: IN_A, reasons: ['first_invoice'] }), // apart
  decision({ ...HOLD, hold_status: 'held', resolved_at: null, reasons: ['first_invoice'] }), // live: out
  decision({ created_at: '2026-12-15T10:00:00.000Z' }), // m5 earlier
  decision({ created_at: '2026-12-16T09:00:00.000Z' }), // m5 later, 23 h after: 1 double
];

const LEAD_ALERT: LeadAlertInputs = {
  activities: [
    { contact_id: 'c1', activity_type: 'enquiry_received', created_at: IN_A }, // alerted: numerator
    { contact_id: 'c1', activity_type: 'lead_alert_sent', created_at: IN_A },
    { contact_id: 'c2', activity_type: 'enquiry_received', created_at: IN_A }, // known_contact: legitimate skip
    { contact_id: 'c3', activity_type: 'enquiry_received', created_at: IN_A }, // send_failed: miss
    { contact_id: 'c4', activity_type: 'enquiry_received', created_at: IN_A }, // claim kept but threw: miss
    { contact_id: 'c4', activity_type: 'lead_alert_sent', created_at: IN_A },
    { contact_id: 'c5', activity_type: 'enquiry_received', created_at: IN_A }, // no alert, no record: miss
    { contact_id: 'c5', activity_type: 'enquiry_received', created_at: '2026-12-16T10:00:00.000Z' }, // the same person again: once
    { contact_id: 'c6', activity_type: 'enquiry_received', created_at: IN_A }, // not tagged: not an email enquiry
  ],
  taggedContactIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
  notSent: [
    { created_at: IN_A, entity_id: 'c2', reason: 'known_contact' },
    { created_at: IN_A, entity_id: 'c3', reason: 'send_failed' },
    { created_at: IN_A, entity_id: 'c4', reason: 'threw' },
    { created_at: IN_A, entity_id: null, reason: 'no_contact' }, // not an enquiry, counted apart
    { created_at: IN_A, entity_id: null, reason: 'mystery' }, //    unclassified
  ],
  archiveCutoff: null,
};

function input(over: Partial<WeeklyMeasuresInput> = {}): WeeklyMeasuresInput {
  return {
    buckets: BUCKETS,
    reactions: REACTIONS,
    decisions: DECISIONS,
    lookback: [],
    intervals: INTERVALS,
    leadAlert: LEAD_ALERT,
    ...over,
  };
}

describe('the hand-counted fixture, week A', () => {
  const [, weekA] = computeWeeklyMeasures(input());

  it('measure 1: clean approvals over every reaction on held items and Needs-you sends', () => {
    expect(weekA.cleanApproval).toMatchObject({ status: 'ok', numerator: 2, denominator: 6, rate: 2 / 6 });
    if (weekA.cleanApproval.status !== 'ok') throw new Error('expected ok');
    expect(weekA.cleanApproval.perType).toEqual([
      { type: 'email_enquiry:reply', numerator: 0, denominator: 1, rate: 0 },
      { type: 'invoice_chase:chaser:overdue', numerator: 1, denominator: 3, rate: 1 / 3 },
      { type: 'quote_follow_up:remind', numerator: 1, denominator: 2, rate: 0.5 },
    ]);
  });

  it('measure 2: edits over approved + edited, same population', () => {
    expect(weekA.editRate).toMatchObject({ status: 'ok', numerator: 1, denominator: 3, rate: 1 / 3 });
  });

  it('measure 3: negatives by item kind; exposures and approvals are not counted', () => {
    expect(weekA.dismissals).toEqual({ status: 'ok', byKind: { advisor: 1, needsYou: 2, held: 1 } });
  });

  it('measure 4: released over resolved; live holds out; superseded apart; a two-reason hold under each', () => {
    expect(weekA.holdPrecision).toEqual({
      status: 'ok',
      numerator: 1,
      denominator: 4,
      rate: 0.25,
      superseded: 1,
      byReason: [
        { reason: 'amount_above_median', numerator: 1, denominator: 2, rate: 0.5 },
        { reason: 'first_invoice', numerator: 0, denominator: 2, rate: 0 },
      ],
    });
  });

  it('measure 5: one double', () => {
    expect(weekA.doubleContact).toEqual({
      status: 'ok',
      doubles: 1,
      ownerRepeats: 0,
      prevented: 0,
      byJob: [{ jobId: 'invoice_chase', doubles: 1, ownerRepeats: 0, prevented: 0 }],
    });
  });

  it('measure 6: SB-6 classes; threw subtracted from the numerator; a person once', () => {
    expect(weekA.leadAlertReach).toEqual({
      status: 'ok',
      numerator: 1,
      denominator: 4,
      rate: 0.25,
      filed: 5,
      legitimateSkips: 1,
      notAnEnquiry: 1,
      misses: { threw: 1, send_failed: 1, claim_failed: 0, unreadable: 0, no_record: 1 },
      unclassifiedRecords: 1,
    });
  });

  it('items shown: Needs-you and held exposures only', () => {
    expect(weekA.itemsShown).toEqual({ status: 'ok', needsYou: 2, held: 1 });
  });
});

describe('weeks with no data, and weeks before a source existed', () => {
  const [before, , weekB] = computeWeeklyMeasures(input());

  it('denominator 0 is "no data" (rate null), never 0%', () => {
    expect(weekB.cleanApproval).toMatchObject({ status: 'ok', numerator: 0, denominator: 0, rate: null });
    expect(weekB.editRate).toMatchObject({ status: 'ok', numerator: 0, denominator: 0, rate: null });
    expect(weekB.holdPrecision).toMatchObject({ status: 'ok', denominator: 0, rate: null });
    expect(weekB.leadAlertReach).toMatchObject({ status: 'ok', denominator: 0, rate: null });
  });

  it('a week before the counted-since date is not measured, never zero; advisor dismissals still count', () => {
    expect(before.cleanApproval).toEqual({ status: 'not_measured' });
    expect(before.editRate).toEqual({ status: 'not_measured' });
    expect(before.holdPrecision).toEqual({ status: 'not_measured' });
    expect(before.doubleContact).toEqual({ status: 'not_measured' });
    expect(before.leadAlertReach).toEqual({ status: 'not_measured' });
    expect(before.itemsShown).toEqual({ status: 'not_measured' });
    expect(before.dismissals).toEqual({ status: 'ok', byKind: { advisor: 0, needsYou: null, held: null } });
  });

  it('measure 6 is not measured for a week that starts before the audit archive cutoff', () => {
    const [, weekA, weekB2] = computeWeeklyMeasures(
      input({ leadAlert: { ...LEAD_ALERT, archiveCutoff: '2026-12-15T00:00:00.000Z' } })
    );
    expect(weekA.leadAlertReach).toEqual({ status: 'not_measured' });
    expect(weekB2.leadAlertReach).toMatchObject({ status: 'ok' });
  });
});

describe('measure 6 judges each person by their first enquiry (SA CR-B1-1)', () => {
  const IN_B = '2026-12-22T10:00:00.000Z';
  const later = (minutes: number, base: string) => new Date(Date.parse(base) + minutes * 60_000).toISOString();
  const leads = (over: Partial<LeadAlertInputs>): LeadAlertInputs => ({
    activities: [],
    taggedContactIds: ['p1'],
    notSent: [],
    archiveCutoff: null,
    ...over,
  });
  const run = (leadAlert: LeadAlertInputs) => {
    const [, weekA, weekB] = computeWeeklyMeasures(input({ leadAlert }));
    return { weekA: weekA.leadAlertReach, weekB: weekB.leadAlertReach };
  };

  it('a send_failed first enquiry stays a miss when a later enquiry is alerted', () => {
    const { weekA, weekB } = run(
      leads({
        activities: [
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_A },
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_B },
          { contact_id: 'p1', activity_type: 'lead_alert_sent', created_at: later(1, IN_B) },
        ],
        notSent: [{ created_at: later(1, IN_A), entity_id: 'p1', reason: 'send_failed' }],
      })
    );
    expect(weekA).toMatchObject({ status: 'ok', numerator: 0, denominator: 1, filed: 1 });
    if (weekA.status !== 'ok') throw new Error('expected ok');
    expect(weekA.misses.send_failed).toBe(1);
    /* The person is counted once, in the week of their first enquiry. */
    expect(weekB).toMatchObject({ status: 'ok', filed: 0, denominator: 0 });
  });

  it('an alerted first enquiry followed by an already_alerted one is reached once, in the first week', () => {
    const { weekA, weekB } = run(
      leads({
        activities: [
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_A },
          { contact_id: 'p1', activity_type: 'lead_alert_sent', created_at: later(1, IN_A) },
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_B },
        ],
        notSent: [{ created_at: later(1, IN_B), entity_id: 'p1', reason: 'already_alerted' }],
      })
    );
    expect(weekA).toMatchObject({ status: 'ok', numerator: 1, denominator: 1, filed: 1, legitimateSkips: 0 });
    expect(weekB).toMatchObject({ status: 'ok', filed: 0 });
  });

  it("a threw in the second enquiry's window does not unmark an alerted first", () => {
    const { weekA } = run(
      leads({
        activities: [
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_A },
          { contact_id: 'p1', activity_type: 'lead_alert_sent', created_at: later(1, IN_A) },
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_B },
        ],
        notSent: [{ created_at: later(1, IN_B), entity_id: 'p1', reason: 'threw' }],
      })
    );
    expect(weekA).toMatchObject({ status: 'ok', numerator: 1, denominator: 1 });
  });

  it('an alert before the email enquiry (a website lead) is outside its window', () => {
    const { weekA } = run(
      leads({
        activities: [
          { contact_id: 'p1', activity_type: 'lead_alert_sent', created_at: later(-60, IN_A) },
          { contact_id: 'p1', activity_type: 'enquiry_received', created_at: IN_A },
        ],
        notSent: [{ created_at: later(1, IN_A), entity_id: 'p1', reason: 'already_alerted' }],
      })
    );
    expect(weekA).toMatchObject({ status: 'ok', numerator: 0, denominator: 0, legitimateSkips: 1 });
  });
});

describe('inside the week that holds the counted-since date, only rows at or after it count (SA CR-B1-2)', () => {
  /* The date is 2026-12-09; this week runs 2026-12-07 to 2026-12-14. */
  const HOLDS_DATE = { start: '2026-12-07T00:00:00.000Z', end: '2026-12-14T00:00:00.000Z' };
  const BEFORE_DATE = '2026-12-08T10:00:00.000Z';
  const AFTER_DATE = '2026-12-10T10:00:00.000Z';

  const [week] = computeWeeklyMeasures({
    buckets: [HOLDS_DATE],
    reactions: [
      reaction({ ...HELD, reaction: 'approved', created_at: BEFORE_DATE }),
      reaction({ ...HELD, reaction: 'edited', created_at: AFTER_DATE }),
      reaction({ ...HELD, reaction: 'dismissed', created_at: BEFORE_DATE }),
      reaction({ insight_id: 'ins-1', detector_id: 'rev_drop', action: 'dismissed', created_at: BEFORE_DATE }),
      reaction({ gap_id: 'quote_waiting', job_id: 'quote_follow_up', action: 'viewed', created_at: BEFORE_DATE }),
      reaction({ gap_id: 'quote_waiting', job_id: 'quote_follow_up', action: 'viewed', created_at: AFTER_DATE }),
    ],
    decisions: [
      decision({ ...HOLD, hold_status: 'released', resolved_at: BEFORE_DATE }),
      decision({ ...HOLD, hold_status: 'rejected', resolved_at: AFTER_DATE }),
      decision({ entity_id: 'inv-before', created_at: '2026-12-08T08:00:00.000Z' }),
      decision({ entity_id: 'inv-before', created_at: BEFORE_DATE }),
      decision({ entity_id: 'inv-after', created_at: '2026-12-08T20:00:00.000Z' }),
      decision({ entity_id: 'inv-after', created_at: AFTER_DATE.replace('10:00', '09:00') }),
    ],
    lookback: [],
    intervals: INTERVALS,
    leadAlert: {
      activities: [
        { contact_id: 'early', activity_type: 'enquiry_received', created_at: BEFORE_DATE }, // rightly skipped, no record
        { contact_id: 'late', activity_type: 'enquiry_received', created_at: AFTER_DATE },
        { contact_id: 'late', activity_type: 'lead_alert_sent', created_at: AFTER_DATE },
      ],
      taggedContactIds: ['early', 'late'],
      notSent: [],
      archiveCutoff: null,
    },
  });

  it('measure 6: the enquiry before the date is not a miss: 1 / 1, not 1 / 2', () => {
    expect(week.leadAlertReach).toMatchObject({ status: 'ok', numerator: 1, denominator: 1, filed: 1 });
  });

  it('measures 1 to 3 and items shown count only the reactions at or after the date; advisor has no start', () => {
    expect(week.cleanApproval).toMatchObject({ status: 'ok', numerator: 0, denominator: 1 });
    expect(week.editRate).toMatchObject({ status: 'ok', numerator: 1, denominator: 1 });
    expect(week.dismissals).toEqual({ status: 'ok', byKind: { advisor: 1, needsYou: 0, held: 0 } });
    expect(week.itemsShown).toEqual({ status: 'ok', needsYou: 1, held: 0 });
  });

  it('measure 4 by resolved_at and measure 5 by the later message', () => {
    expect(week.holdPrecision).toMatchObject({ status: 'ok', numerator: 0, denominator: 1 });
    /* inv-before pairs entirely before the date; inv-after's later message is after it (its earlier half may be older). */
    expect(week.doubleContact).toMatchObject({ status: 'ok', doubles: 1 });
  });
});

describe('one unreadable source affects only its measures', () => {
  it('reactions unreadable: measures 1 to 3 and items shown are errors; 4 to 6 still computed', () => {
    const [, weekA] = computeWeeklyMeasures(input({ reactions: null }));
    expect(weekA.cleanApproval).toEqual({ status: 'error' });
    expect(weekA.editRate).toEqual({ status: 'error' });
    expect(weekA.dismissals).toEqual({ status: 'error' });
    expect(weekA.itemsShown).toEqual({ status: 'error' });
    expect(weekA.holdPrecision.status).toBe('ok');
    expect(weekA.doubleContact.status).toBe('ok');
    expect(weekA.leadAlertReach.status).toBe('ok');
  });

  it('decisions unreadable: measures 4 and 5 are errors', () => {
    const [, weekA] = computeWeeklyMeasures(input({ decisions: null }));
    expect(weekA.holdPrecision).toEqual({ status: 'error' });
    expect(weekA.doubleContact).toEqual({ status: 'error' });
    expect(weekA.cleanApproval.status).toBe('ok');
  });

  it('the once-per-entity lookback unreadable: only measure 5 is an error', () => {
    const [, weekA] = computeWeeklyMeasures(input({ lookback: null }));
    expect(weekA.doubleContact).toEqual({ status: 'error' });
    expect(weekA.holdPrecision.status).toBe('ok');
  });

  it('a lead-alert read unreadable: only measure 6 is an error', () => {
    const [, weekA] = computeWeeklyMeasures(input({ leadAlert: null }));
    expect(weekA.leadAlertReach).toEqual({ status: 'error' });
    expect(weekA.cleanApproval.status).toBe('ok');
    expect(weekA.doubleContact.status).toBe('ok');
  });
});

describe('the G-1 reason table (SB-6)', () => {
  it('classes all eleven reasons as SA ruled', () => {
    expect(LEAD_ALERT_REASON_CLASS).toEqual({
      disabled: 'legitimate_skip',
      known_contact: 'legitimate_skip',
      no_owner_email: 'legitimate_skip',
      already_alerted: 'legitimate_skip',
      no_enquiry: 'not_an_enquiry',
      no_contact: 'not_an_enquiry',
      access_denied: 'not_an_enquiry',
      send_failed: 'miss',
      unreadable: 'miss',
      claim_failed: 'miss',
      threw: 'miss',
    });
  });

  it('the activity types agree with the repository constants', () => {
    expect(ENQUIRY_ACTIVITY).toBe(ENQUIRY_RECEIVED_ACTIVITY);
    expect(LEAD_ALERT_ACTIVITY).toBe(LEAD_ALERT_SENT_ACTIVITY);
  });
});

describe('no money, no personal content', () => {
  it('the output carries no amount, title, name or email field', () => {
    const json = JSON.stringify(computeWeeklyMeasures(input()));
    for (const word of ['amount', 'currency', 'title', 'name', 'email', 'message']) {
      expect(json).not.toMatch(new RegExp(`"${word}"`, 'i'));
    }
  });
});

/**
 * One undated activity row must not make a client silent since 1970.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BUG, AS MEASURED
 *
 * The last-activity read ordered `activity_date DESC` and took the first row
 * per contact as the newest. In Postgres, `ORDER BY ... DESC` sorts NULLS
 * FIRST — so a single undated activity row became "the latest activity", and
 * `new Date(null)` is the epoch.
 *
 * On the reporting account, 2026-12-04: one contact, 11 activities, exactly ONE
 * undated, real latest 2026-10-13 — about 52 days. The card reported
 * `avg_days_silent: 20791`. Fifty-seven years. And because the severity rule is
 * `avgDaysSilent >= 60 => critical`, that single null also escalated the card
 * from high to CRITICAL.
 *
 * Platform-wide at the time: 70 undated activity rows, 7 contacts, 3 accounts.
 *
 * Same family as the ₪0 impact line and the 275% refund rate — an absent value
 * rendered as a measurement — and like both of those it was found by looking at
 * real output, not by a test. Hence this test.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { CrmEngagementDecayDetector } from '../CrmEngagementDecayDetector';
import * as detectorQuery from '../../detectorQuery';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

/*
 * `buildClientStageFilter` IS NO LONGER CALLED, so its mock is gone.
 *
 * The detector asks the catalog `{ $semantic: 'client' }` instead, which
 * resolves against the owner's own `crm_pipeline_stages.stage_type`. The stub
 * cannot read a business's configuration, so the test states what a client is
 * for the business under test -- see `__setSemantic` below.
 *
 * Worth recording what the old mock was: `{ stageKeys: ['client'] }`, where the
 * real function returns `Promise<string[]>`. It went unnoticed for as long as
 * the chainable Supabase mock ignored `.in('stage', …)` and handed back its
 * rows whatever it was passed.
 */

jest.mock('../../detectorQuery');

const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');

beforeEach(stub.__reset);

const DAY = 24 * 60 * 60 * 1000;
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();

/**
 * A client with no recent activity, plus the activity rows the detector reads.
 *
 * `activityRows` is what the TABLE holds -- not what a given query returns, and
 * that is the difference from the mock this replaces.
 *
 * The detector reads activities TWICE and the two reads want different answers:
 *
 *   · the RECENCY read filters `activity_date >= 30 days ago` to decide who
 *     still counts as engaged. It has to come back empty, or the client is
 *     active and there is no silence to measure.
 *   · the LAST-ACTIVITY read filters `is_not_null` and is the one under test.
 *
 * The old mock told them apart by whether `.gte` had been called, because it
 * applied no filters of its own. The stub applies the real ones, so the rows
 * below separate themselves: an undated row and one 52 days old BOTH fail the
 * recency bound, and only the dated one survives `is_not_null`. The test now
 * demonstrates the filters rather than standing in for them.
 */
function detectorFor(rows: Array<{ contact_id: string; activity_date: string | null }>) {
  // What this business calls a client. Production reads it off `stage_type`.
  stub.__setSemantic('contacts', 'stage', 'client', ['client']);
  stub.__setRows('contacts', [
    { id: 'c1', created_at: iso(400), stage: 'client', first_name: 'Dana' },
  ]);
  stub.__setRows(
    'activities',
    rows.map(r => ({ ...r, activity_type: 'note' }))
  );
  // No recent bookings either, or the client is not silent.
  stub.__setRows('bookings', []);

  const detector = new CrmEngagementDecayDetector({} as never);
  /* Cooldown is not the subject; this asks what the detector would SAY. */
  (detector as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  return detector;
}

describe('crm_engagement_decay and an undated activity', () => {
  it('implements evaluate, which is the method the engine calls', () => {
    /*
     * Its sibling `conv_abandoned_bookings` named this method `detect` and
     * therefore threw on every run for every account, having written zero rows
     * ever. Cheap to assert, and it is the shape that went unnoticed.
     */
    const detector = detectorFor([]);
    expect(typeof (detector as unknown as { evaluate: unknown }).evaluate).toBe('function');
  });

  it('reports the real silence, not fifty-seven years, when one row is undated', async () => {
    const result = await detectorFor([
      { contact_id: 'c1', activity_date: null },
      { contact_id: 'c1', activity_date: iso(52) },
    ]).evaluate('08456106-aa50-4810-b12c-7ca84102da31');

    const days = result?.processParameters?.avg_days_silent as number | undefined;

    expect(days).toBeDefined();
    /* The real figure, give or take the clock. */
    expect(days).toBeGreaterThanOrEqual(51);
    expect(days).toBeLessThanOrEqual(53);
    /* And emphatically not the epoch. */
    expect(days).toBeLessThan(1000);
  });

  it('does not escalate to critical off the back of a null', async () => {
    const result = await detectorFor([
      { contact_id: 'c1', activity_date: null },
      { contact_id: 'c1', activity_date: iso(52) },
    ]).evaluate('08456106-aa50-4810-b12c-7ca84102da31');

    /* 52 days is `high`. 20,791 crossed the >= 60 rule and read `critical`. */
    expect(result?.severity).not.toBe('critical');
  });

  it('still reports a client who has never been contacted, from when they arrived', async () => {
    /* No activity at all is a real answer, and must not be dropped with the nulls. */
    const result = await detectorFor([]).evaluate('08456106-aa50-4810-b12c-7ca84102da31');

    const days = result?.processParameters?.avg_days_silent as number | undefined;
    expect(days).toBeGreaterThan(300);
  });

  it('says nothing at all when no date can be read, rather than reporting NaN', async () => {
    /*
     * Both halves unreadable leaves nothing to measure. Without the guard the
     * average divides by zero and the card reports NaN days — which renders as
     * "NaN" or coerces to 0 and reads as "contacted today".
     */
    stub.__setSemantic('contacts', 'stage', 'client', ['client']);
    stub.__setRows('contacts', [
      { id: 'c1', created_at: 'also not a date', stage: 'client', first_name: 'Dana' },
    ]);
    stub.__setRows('activities', [
      { contact_id: 'c1', activity_date: 'not a date', activity_type: 'note' },
    ]);
    stub.__setRows('bookings', []);

    const detector = new CrmEngagementDecayDetector({} as never);
    (detector as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;

    const result = await detector.evaluate('08456106-aa50-4810-b12c-7ca84102da31');

    expect(result).toBeNull();
  });
});

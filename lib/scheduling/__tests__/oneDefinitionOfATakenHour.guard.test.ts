import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

import {
  MEETING_HOLDS_SLOT_FILTER,
  MEETING_STATUSES_HOLDING_SLOT,
} from '@/lib/business-os/bookingStatus';

/**
 * The database and the application agree about which hours are taken.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS CAUGHT
 *
 * `scheduling_bookings_no_overlap` decided from `status` alone, which was the
 * whole truth only while every meeting outcome overwrote it. Once held,
 * no-show and cancelled started writing `meeting_status` and leaving `status`
 * alone, the two layers drifted apart on exactly one case:
 *
 *   · `busyMeetings()` says a cancelled meeting's hour is free, and offers it
 *   · the constraint says the booking still holds it, and refuses with 23P01
 *
 * So a client picked a time from the public calendar and was told it had gone.
 * The application half had been updated carefully, with comments explaining
 * why; the constraint was simply not part of that change.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT READS SQL AS TEXT
 *
 * There is no running database here, and the failure is not a behaviour one
 * side gets wrong — both are internally consistent. It is the two of them
 * describing different rules, which is only visible by reading them together.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('one definition of a taken hour', () => {
  const root = join(__dirname, '..', '..', '..');

  /** The constraint as it stands after the LAST migration that defines it. */
  const constraintSql = (() => {
    const dir = join(root, 'supabase', 'migrations');
    const defining = readdirSync(dir)
      .filter(f => f.endsWith('.sql'))
      .filter(f => readFileSync(join(dir, f), 'utf-8').includes('ADD CONSTRAINT scheduling_bookings_no_overlap'))
      .sort();

    expect(defining.length).toBeGreaterThan(0);
    /* Migrations are applied in filename order, so the last one that adds it
       is the one in force. A guard reading the first would go on passing
       against a definition nothing uses. */
    return readFileSync(join(dir, defining[defining.length - 1]), 'utf-8');
  })();

  const statusRules = readFileSync(
    join(root, 'lib', 'business-os', 'bookingStatus.ts'),
    'utf-8'
  );

  it('the constraint reads the meeting, not only the job', () => {
    const predicate = constraintSql.slice(constraintSql.indexOf('ADD CONSTRAINT'));
    expect(predicate).toContain("meeting_status IS NULL OR meeting_status IN ('held', 'no_show')");
  });

  it('and a missed hour is a taken hour on both sides', () => {
    /*
     * `no_show` used to free its slot, in all four places at once — so this was
     * agreement, not drift, and a guard comparing the halves could not see it.
     * It is pinned now because the hour was SPENT: the owner kept it clear and
     * waited, and the session is charged (`replacementCharge.ts`). Selling it
     * again describes a day the business did not have.
     *
     * The migration also carries a precheck for the hours already sold twice
     * while it read as free: scripts/precheck-no-show-holds-its-hour.sql.
     */
    const predicate = constraintSql.slice(constraintSql.indexOf('ADD CONSTRAINT'));
    expect(predicate).toContain("'no_show'");
    /*
     * Asserted on the VALUE, not on the source text.
     *
     * The filter is now BUILT from `MEETING_STATUSES_HOLDING_SLOT` rather than
     * written out, so that one list is the single source for both this
     * PostgREST string and the BizQL predicate in
     * `bookingStatusPredicates.ts`. A source match on the literal would have
     * failed on that change while the string it produces stayed byte-identical
     * — and the string is what PostgREST actually receives, which makes this
     * the stronger assertion of the two.
     */
    expect(MEETING_HOLDS_SLOT_FILTER).toContain('meeting_status.eq.no_show');
    expect([...MEETING_STATUSES_HOLDING_SLOT]).toContain('no_show');
    expect(statusRules).toMatch(/meetingStatus === 'held' \|\| meetingStatus === 'no_show'/);

    /* And the two that genuinely free an hour still do. */
    expect(statusRules).toMatch(/meetingStatus === 'cancelled' \|\| meetingStatus === 'moved'/);
  });

  it('and spells it the way SQL actually works', () => {
    /*
     * `NULL NOT IN (…)` is NULL, not true. The negated form would drop every
     * unmarked meeting — nearly all of them — and free hours that are taken.
     * `MEETING_HOLDS_SLOT_FILTER` carries the same note for the same reason.
     */
    const predicate = constraintSql.slice(constraintSql.indexOf('ADD CONSTRAINT'));
    expect(predicate).not.toMatch(/meeting_status\s+NOT\s+IN/i);
    /*
     * The exact string, as the value rather than as source. Byte-for-byte what
     * it has always been — the derivation was checked against this literal when
     * it was introduced, and this is what keeps it so.
     */
    expect(MEETING_HOLDS_SLOT_FILTER).toBe(
      'meeting_status.is.null,meeting_status.eq.held,meeting_status.eq.no_show'
    );
    /* And the null branch is a branch, not a value in the list: `NULL NOT IN
       (…)` is NULL rather than true, which would drop every unmarked meeting. */
    expect([...MEETING_STATUSES_HOLDING_SLOT]).toEqual(['held', 'no_show']);
  });

  it('and both still agree on which job statuses hold an hour', () => {
    const inCode = statusRules
      .slice(statusRules.indexOf('SLOT_HOLDING_STATUSES = ['))
      .slice(0, 200)
      .match(/'([a-z_]+)'/g)
      ?.map(s => s.replace(/'/g, ''))
      .sort();

    /*
     * ── THE BOOKINGS CONSTRAINT, NAMED ────────────────────────────────────
     *
     * This sliced from the FIRST `ADD CONSTRAINT`, which is the MEETINGS table
     * — and that one has no job status at all. `indexOf('status IN (')` then
     * matched inside `meeting_status IN ('held', 'no_show')`, so the test
     * compared the meeting outcomes against the job statuses and reported the
     * two halves as disagreeing when they do not.
     *
     * Only the bookings constraint carries `status IN (…)`, so it is named
     * rather than taken by position.
     */
    const predicate = constraintSql.slice(
      constraintSql.indexOf('scheduling_bookings_no_overlap\n  EXCLUDE')
    );
    const inSql = predicate
      .slice(predicate.indexOf(' status IN ('))
      .slice(0, 120)
      .match(/'([a-z_]+)'/g)
      ?.map(s => s.replace(/'/g, ''))
      .sort();

    expect(inCode).toEqual(['completed', 'confirmed', 'pending']);
    expect(inSql).toEqual(inCode);
  });
});

/**
 * And no surface answers the question its own way.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Three availability readers had hand-written queries that each disagreed with
 * the booking page: the smart-link route (`.neq('status','cancelled')`, reading
 * bookings not meetings, windowed by containment), and the chat's slot finder
 * (omitting `pending`, ignoring `meeting_status`, capped at 500). A client
 * reached the same business through three doors and was offered three different
 * sets of hours.
 */
describe('every availability surface asks the same question', () => {
  const root = join(__dirname, '..', '..', '..');
  const read = (p: string) => readFileSync(join(root, p), 'utf-8');

  const SURFACES = [
    'app/api/website/booking/availability/route.ts',
    'app/api/website/scheduling/availability/route.ts',
    'app/api/conversion/[userCode]/availability/route.ts',
    /*
     * `lib/business-os/ChatCommandExecutor.ts` was the fourth surface. It went
     * with chat v1 on 2026-12-09. The chat still asks this question, but
     * through BizQL's `business_profile.open_time` action, which reaches the
     * same shared helper by a different road.
     */
  ];

  it('delegates to the shared helper', () => {
    for (const path of SURFACES) {
      expect({ path, uses: read(path).includes('busyMeetings(') }).toEqual({ path, uses: true });
    }
  });

  it('and none keeps a private definition of busy', () => {
    /*
     * The tell that shipped: filtering bookings by status by hand instead of
     * asking `busyMeetings`.
     *
     * Comments stripped first. One of these files EXPLAINS the old query in
     * prose, quoting it — so a plain substring search finds the explanation
     * and reports the bug it describes as still present. The same trap the
     * drawer guards hit, where a comment quoting the code defeated the
     * assertion about it.
     */
    const code = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    for (const path of SURFACES) {
      expect({ path, own: code(read(path)).includes(".neq('status', 'cancelled')") }).toEqual({
        path,
        own: false,
      });
    }
  });
});

/**
 * @jest-environment node
 *
 * A single booking whose no-show was made up is still a single booking
 * (ClickUp 1gaepaw0wjg follow-up, booking 122bde3a).
 *
 * Two halves:
 *   · the drawer HEADER asks about the current attempt (Dec 10), not the
 *     booking's first hour (Nov 26), and says nothing while it is ahead;
 *   · packages are untouched: the header, the fold and the meetings route
 *     still treat every package shape as a package.
 *
 * The fold and the route are pinned at source level, the way the existing
 * drawer guards are (`packageSessionIsNotAJob.guard.test.ts`): rendering the
 * 8,000-line drawer or the route with its four reads is out of proportion to
 * one guard each.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import { madeUpSingleBookingAttempt, sessionNextStep } from '@/components/crm/contact-drawer/sessionNextStep';
import type { SessionCardData } from '@/components/crm/contact-drawer/types';

const root = join(__dirname, '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* ── fixtures ─────────────────────────────────────────────────────────────── */

const MISSED = {
  id: 'df2fd540',
  booking_id: '122bde3a',
  start_time: '2026-11-26T09:00:00Z',
  end_time: '2026-11-26T10:00:00Z',
  timezone: null,
  meeting_status: 'no_show',
  outcome_by: 'owner',
  session_number: null,
  occurrence_number: 1,
  replaces_meeting_id: null,
};
const MAKE_UP_MOVED = {
  id: 'b0d9104d',
  booking_id: '122bde3a',
  start_time: '2026-11-30T09:00:00Z',
  end_time: '2026-11-30T10:00:00Z',
  timezone: null,
  meeting_status: 'moved',
  moved_by: 'client',
  session_number: 1,
  occurrence_number: 1,
  replaces_meeting_id: 'df2fd540',
};
const MAKE_UP_LIVE = {
  id: 'a1418135',
  booking_id: '122bde3a',
  start_time: '2026-12-10T09:00:00Z',
  end_time: '2026-12-10T10:00:00Z',
  timezone: null,
  meeting_status: null,
  moved_by: 'owner',
  session_number: 1,
  occurrence_number: 2,
  replaces_meeting_id: 'df2fd540',
};

function card(
  attempts: unknown[],
  overrides: Record<string, unknown> = {},
  extra: Partial<SessionCardData> = {}
): SessionCardData {
  return {
    booking: {
      id: '122bde3a',
      status: 'confirmed',
      /* The booking's own clock: the FIRST hour, and the mirror's NULL. */
      start_time: '2026-11-26T09:00:00Z',
      end_time: '2026-11-26T10:00:00Z',
      meeting_status: null,
      outcome_by: 'owner',
      parent_booking_id: null,
      service: { sale_mode: 'direct', is_scheduled: true },
      attempts,
      ...overrides,
    },
    payment: null,
    ...extra,
  } as unknown as SessionCardData;
}

const DEC_9 = new Date('2026-12-09T12:00:00Z');
const DEC_11 = new Date('2026-12-11T12:00:00Z');

/* ── single booking with a make-up ────────────────────────────────────────── */

describe('122bde3a: the header asks about the make-up, not Nov 26', () => {
  const single = card([MISSED, MAKE_UP_MOVED, MAKE_UP_LIVE]);

  it('the current attempt is Dec 10', () => {
    expect(madeUpSingleBookingAttempt(single)).toEqual({
      start_time: '2026-12-10T09:00:00Z',
      meeting_status: null,
    });
  });

  it('says nothing while Dec 10 is still ahead', () => {
    /* Before the fix: "Needs an outcome" about Nov 26. */
    expect(sessionNextStep(single, DEC_9).labelKey).toBe('next.meeting_ahead');
  });

  it('asks what happened once Dec 10 has passed', () => {
    expect(sessionNextStep(single, DEC_11).labelKey).toBe('next.mark_meeting');
  });

  it('a fresh make-up still ahead does not read as missed, though the booking still says no_show', () => {
    /* Making a make-up does not mirror, so the booking keeps the missed hour's
       `no_show` until something else runs. The header must not believe it. */
    const fresh = card(
      /* moved_by null: nothing has moved it yet, so no "client moved it" line. */
      [MISSED, { ...MAKE_UP_MOVED, meeting_status: null, moved_by: null }],
      { meeting_status: 'no_show' }
    );
    expect(sessionNextStep(fresh, new Date('2026-11-28T12:00:00Z')).labelKey).toBe('next.meeting_ahead');
  });

  it('once the make-up is answered, the header stops asking', () => {
    const answered = card([MISSED, MAKE_UP_MOVED, { ...MAKE_UP_LIVE, meeting_status: 'held' }]);
    expect(sessionNextStep(answered, DEC_11).labelKey).not.toBe('next.mark_meeting');
  });
});

/* ── packages: unchanged ──────────────────────────────────────────────────── */

describe('packages keep reading their own booking', () => {
  const soldSession = (n: number, occurrence = 1, status: string | null = null) => ({
    id: `s${n}-${occurrence}`,
    booking_id: 'pkg',
    start_time: `2026-12-0${n}T09:00:00Z`,
    end_time: `2026-12-0${n}T10:00:00Z`,
    timezone: null,
    meeting_status: status,
    session_number: n,
    occurrence_number: occurrence,
    replaces_meeting_id: null,
  });

  it('new shape with a make-up after a no-show: not treated as a single booking', () => {
    const pkg = card(
      [
        soldSession(1, 1, 'held'),
        soldSession(2, 1, 'no_show'),
        { ...soldSession(3), replaces_meeting_id: 's2-1' },
      ],
      { id: 'pkg', start_time: null }
    );
    expect(madeUpSingleBookingAttempt(pkg)).toBeNull();
  });

  it('a session moved by the client (occurrence 2): not treated as a single booking', () => {
    const pkg = card(
      [soldSession(1), soldSession(2, 1, 'moved'), soldSession(2, 2)],
      { id: 'pkg', start_time: null }
    );
    expect(madeUpSingleBookingAttempt(pkg)).toBeNull();
  });

  it('a package session card (parent_booking_id) is never re-read', () => {
    const session = card([{ ...MAKE_UP_LIVE, session_number: 3 }], { parent_booking_id: 'pkg' });
    expect(madeUpSingleBookingAttempt(session)).toBeNull();
  });

  it('a package host card (meetings folded under it) is never re-read', () => {
    const host = card([MISSED, MAKE_UP_LIVE], {}, { meetings: [card([])] });
    expect(madeUpSingleBookingAttempt(host)).toBeNull();
  });

  it('an ordinary moved booking with no make-up is left alone', () => {
    const moved = card([
      { ...MISSED, meeting_status: 'moved' },
      { ...MAKE_UP_LIVE, session_number: null, replaces_meeting_id: null },
    ]);
    expect(madeUpSingleBookingAttempt(moved)).toBeNull();
  });
});

/* ── source guards: the drawer fold ───────────────────────────────────────── */

describe('the drawer fold', () => {
  const drawer = code(read('components/crm/contact-drawer/CRMContactDrawerV2.tsx'));
  const fold = drawer.slice(drawer.indexOf('function sessionCardsFromMeetings'));
  const upToFold = fold.slice(0, fold.indexOf('function foldPackageMeetings'));

  it('asks the shared predicate, with the selling quote, before building session cards', () => {
    expect(upToFold).toMatch(/!isPackageBooking\(\{\s*meetings: card\.booking\.attempts \?\? \[\],/);
    expect(upToFold).toContain('proposals.some(proposal => proposal.package_booking_id === card.booking.id)');
    /* A legacy CHILD card keeps the package path (SA item 1). */
    expect(upToFold).toContain('isLegacyChild: Boolean(card.booking.parent_booking_id),');
    /* Before the package work, so a single booking builds nothing. */
    expect(upToFold.indexOf('isPackageBooking(')).toBeLessThan(upToFold.indexOf('const soldBy'));
  });

  it('still groups legacy child bookings before asking about meetings', () => {
    const folding = drawer.slice(drawer.indexOf('function foldPackageMeetings'));
    expect(folding).toContain('if (meetingsByParent.has(card.booking.id)) continue;');
  });

  it('keeps the package step and its "Add another meeting" metadata', () => {
    expect(drawer).toContain("key: 'package',");
    expect(drawer).toContain('packageFull: (() => {');
    expect(drawer).toContain('if (sold?.sessions?.bill_per_session === true) return false;');
    expect(drawer).toContain('packageCalledOff,');
  });
});

/* ── source guards: the meetings route ────────────────────────────────────── */

describe('POST/GET /api/scheduling/bookings/[id]/meetings', () => {
  const route = code(read('app/api/scheduling/bookings/[id]/meetings/route.ts'));
  const post = route.slice(route.indexOf('export async function POST'));
  const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'));

  it('POST refuses not_a_package for a single booking, on the meeting shape only', () => {
    expect(post).toMatch(/asMeetings &&\s*!isPackageBooking\(\{/);
    expect(post).toContain('soldByProposal: Boolean(proposal),');
    /* A legacy child is refused earlier, on its own parent_booking_id. */
    expect(post.indexOf('if (container.parent_booking_id)')).toBeLessThan(post.indexOf('!isPackageBooking('));
    expect(post).toContain("code: 'not_a_package'");
  });

  it('POST reads replaces_meeting_id, so a make-up is told from a sold session', () => {
    expect(post).toContain(".select('id, session_number, meeting_status, replaces_meeting_id')");
  });

  it('POST keeps every package refusal, after the new guard', () => {
    const guard = post.indexOf('!isPackageBooking(');
    for (const refusal of [
      "code: 'cannot_charge_upfront_package'",
      "code: 'package_already_complete'",
    ]) {
      expect(post).toContain(refusal);
      expect(post.indexOf(refusal)).toBeGreaterThan(guard);
    }
    expect(post).toContain("code: 'package_cancelled'");
  });

  it('GET offers no replacement for a single booking, and reads the columns to tell', () => {
    expect(get).toContain("'id, start_time, end_time, meeting_status, session_number, replaces_meeting_id'");
    expect(get).toMatch(/!isPackageBooking\(\{\s*meetings: sessionRows,\s*soldByProposal: Boolean\(proposal\),\s*isLegacyChild: Boolean\(container\?\.parent_booking_id\),/);
    expect(get).toContain(".select('timezone, status, meeting_status, parent_booking_id')");
  });
});

/**
 * A pattern in one client's behaviour, which is what the advisor is for.
 *
 * Deliberately NOT a chaser. The platform already handles the deterministic,
 * stuck-item cases through the gap registry and card-activated automations —
 * an unanswered enquiry, an unreturned intake form, an unpaid invoice. Nothing
 * here is stuck: no reply is owed and nothing is overdue. The finding is the
 * repetition itself, which no chaser can see.
 */

import fs from 'fs';
import path from 'path';

import { RetRescheduleChurnDetector } from '../RetRescheduleChurnDetector';
import * as detectorQuery from '../../detectorQuery';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../detectorQuery');

const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');
const { __reset, __setRows, __queries } = stub;

beforeEach(__reset);

interface Activity { contact_id: string | null; activity_date: string }

/** `n` reschedules by one contact, `daysAgo` and counting forward. */
function moves(contactId: string | null, n: number, daysAgo = 30): Activity[] {
  return Array.from({ length: n }, (_, i) => ({
    contact_id: contactId,
    activity_date: new Date(Date.now() - (daysAgo - i) * 86_400_000).toISOString(),
  }));
}

/**
 * Seed the reschedule activities, and one contact to name.
 *
 * `activity_type` is on every fixture row because the detector's own `where`
 * filters on it and the stub applies that filter -- where the chainable mock
 * this replaces ignored `.eq` entirely and handed back whatever it was given.
 */
function detector(activities: Activity[]) {
  __setRows(
    'activities',
    activities.map(a => ({ ...a, activity_type: 'booking_rescheduled' }))
  );
  __setRows('contacts', [{ id: 'c1', first_name: 'Dana', last_name: 'Levi' }]);

  const d = new RetRescheduleChurnDetector({} as never);
  (d as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  (d as unknown as { logDetection: () => void }).logDetection = () => {};
  return d;
}

describe('RetRescheduleChurnDetector', () => {
  it('reports a client who has moved three times', async () => {
    const result = await detector(moves('c1', 3)).evaluate('user-1');

    expect(result).not.toBeNull();
    expect(result!.affectedCount).toBe(1);
    expect(result!.processParameters!.total_moves).toBe(3);
  });

  it('says nothing about two moves', async () => {
    // One is nothing and two is a bad month. Speaking at two would describe
    // ordinary rescheduling back to the owner as a problem.
    expect(await detector(moves('c1', 2)).evaluate('user-1')).toBeNull();
  });

  it('counts per client rather than in total', async () => {
    /*
     * Two people who each moved twice is not a churn signal; one person who
     * moved four times is. Summing across clients would report the first.
     */
    const result = await detector([...moves('c1', 2), ...moves('c2', 2)]).evaluate('user-1');

    expect(result).toBeNull();
  });

  it('is more severe the more one client moves', async () => {
    const three = await detector(moves('c1', 3)).evaluate('user-1');
    const six = await detector(moves('c1', 6)).evaluate('user-1');

    expect(three!.severity).toBe('low');
    expect(six!.severity).toBe('high');
  });

  it('names the client rather than only counting them', async () => {
    const result = await detector(moves('c1', 4)).evaluate('user-1');

    const clients = result!.processParameters!.clients as Array<{ client: string | null; moves: number }>;
    expect(clients[0].client).toBe('Dana Levi');
    expect(clients[0].moves).toBe(4);
  });

  it('ignores an activity with no contact', async () => {
    expect(await detector(moves(null, 5)).evaluate('user-1')).toBeNull();
  });

  it('names no money', async () => {
    /*
     * A rescheduled appointment was not lost — it moved, and was very often
     * kept. Pricing the moves would invent a cancellation that has not
     * happened.
     */
    const result = await detector(moves('c1', 4)).evaluate('user-1');

    expect(result!.estimatedImpactUsd).toBeUndefined();
  });

  it('reports no percentage change', async () => {
    const result = await detector(moves('c1', 4)).evaluate('user-1');

    expect(result!.percentChange).toBe(0);
  });

  it('does not scope the contact lookup itself, because it cannot', async () => {
    /*
     * THIS TEST USED TO ASSERT THE OPPOSITE MECHANISM, and the change is the
     * point.
     *
     * It watched for `.eq('user_id', …)` on the contact lookup, because
     * `.in('id', …)` alone IS a cross-tenant read under the service role and
     * the filter was this file's job to remember. It is not any more: the read
     * goes through the catalog, and the compiler puts `user_id` on the query
     * and every sub-query from the CONTEXT -- a value the query cannot name,
     * let alone get wrong.
     *
     * So what is worth pinning is that the lookup goes through that seam at
     * all. A reintroduced raw query would be scoped by whoever remembered, and
     * the guard against that is structural: no `.from(` left in the file.
     */
    await detector(moves('c1', 4)).evaluate('user-1');

    expect(__queries().map(q => q.entity)).toContain('contacts');

    const src = fs.readFileSync(
      path.join(process.cwd(), 'lib/business-os/insight/detectors/catalog/RetRescheduleChurnDetector.ts'),
      'utf8'
    );
    expect(src).not.toMatch(/\.from\(/);
  });

  it('offers no button, because the action is a conversation', async () => {
    /*
     * `send_followup_nudge` is the only contact-shaped process and it sends a
     * generic follow-up, which would read as a chase to somebody who has done
     * nothing wrong.
     */
    const result = await detector(moves('c1', 4)).evaluate('user-1');

    expect(result!.pairedProcessId).toBeUndefined();
  });
});

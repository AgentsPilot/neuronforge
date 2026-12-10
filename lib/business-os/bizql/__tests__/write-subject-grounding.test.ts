/**
 * A fan-out's recipients have to be a group somebody asked for.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THE LICENCE USED TO TEST, AND WHY THAT WAS NOT ENOUGH
 *
 * The rule was: an unfiltered fan-out needs the user to have said "everyone".
 * Measured 2026-12-09, asked "send them a reminder" with no referent, the
 * planner produced:
 *
 *   s1  find contacts where has_bookings = true
 *   s2  for_each over s1  send  "Reminder" / "This is a reminder for your
 *                                upcoming booking."
 *
 * A filter, so the licence passed, and an approval card went up for a group
 * nobody had named. "Them" had been read as "the people who have booked", which
 * is a guess wearing the costume of an answer to "who".
 *
 * So the question is no longer "is there a filter" but "did the owner name this
 * group": any of the field's own label, a value they typed, or the field's
 * declared vocabulary will do. That is looser than the read-side check on
 * purpose, and affordable for a reason specific to this path — being wrong costs
 * one question, while not asking costs a business emailing a group it never
 * chose.
 *
 * `authorisesEveryone` is untouched, and these pin that: the deliberate
 * everyone case still goes through in all three languages.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { validatePlanWithAsks } from '../planner/validatePlan';
import type { Plan } from '../planner/Planner';

const fanOut = (where: unknown[]): Plan =>
  ({
    steps: [
      { id: 's1', op: 'find', entity: 'contacts', where, select: ['id', 'email'] },
      {
        id: 's2',
        op: 'for_each',
        over: 's1',
        entity: 'contacts',
        action: 'send',
        params: { to: { $item: 'email' }, subject: 'Hello', body: 'Hello there' },
      },
    ],
    answer: { text: 'Sent to {s1.count} people.' },
  }) as unknown as Plan;

const unnamed = (problems: string[]) =>
  problems.filter((p) => p.startsWith('nobody said who to act on.'));
const everyone = (problems: string[]) => problems.filter((p) => /fans out over EVERY/.test(p));

const check = (message: string, plan: Plan) => validatePlanWithAsks(plan, { message });

describe('a filtered fan-out nobody asked for', () => {
  it('asks who, for the measured "send them a reminder" plan', () => {
    const { problems, asks } = check(
      'send them a reminder',
      fanOut([{ field: 'has_bookings', op: 'eq', value: true }])
    );

    expect(unnamed(problems)).toHaveLength(1);
    expect(asks.some((a) => a.askClass === 'unidentified_subject')).toBe(true);
  });

  it('is not defeated by one level of nesting', () => {
    /*
     * The guard returned true for any node without a `field`, on the reasoning
     * that an unrecognised shape should not be objected to — and an `and` group
     * is exactly such a node. So the measured plan, with its one ungrounded
     * predicate wrapped, produced zero problems and zero asks, while the
     * unwrapped version asked. `flattenWhere` exists in this file precisely
     * because the planner does emit nested `where` groups.
     */
    const wrapped = fanOut([{ and: [{ field: 'has_bookings', op: 'eq', value: true }] }]);

    expect(unnamed(check('send them a reminder', wrapped).problems)).toHaveLength(1);

    // And a group whose member IS named stays silent: a group is named when one
    // of its members is.
    const named = fanOut([
      { and: [{ field: 'source', op: 'eq', value: 'website' }] },
    ]);

    expect(unnamed(check('email the contacts from the website', named).problems)).toHaveLength(0);
  });

  it('still reports the unfiltered case under its original message', () => {
    // The existing licence message is NOT reworded: its opening is what makes
    // this class askable at all, and a prefix match cannot survive a rewrite.
    const { problems, asks } = check('send them a reminder', fanOut([]));

    expect(everyone(problems)).toHaveLength(1);
    expect(problems[0]).toMatch(/did not ask for everyone/);
    expect(asks.some((a) => a.askClass === 'unidentified_subject')).toBe(true);
  });
});

describe('a group the owner did name', () => {
  it('accepts a filter whose value they typed', () => {
    // A value names the group as well as a label does, and often better: the
    // owner says "from the website", not "where source equals website".
    const { problems } = check(
      'email the contacts from the website',
      fanOut([{ field: 'source', op: 'eq', value: 'website' }])
    );

    expect(unnamed(problems)).toHaveLength(0);
  });

  it('accepts a filter on a field whose label they used, including in Hebrew', () => {
    // The multi-word label path: "יש פגישות" is two words, so a token test
    // could never have matched it, and before `saidIt` learned to read a phrase
    // this was a question about a group the owner had just named.
    const { problems } = check(
      'שלח תזכורת לאנשי הקשר שיש פגישות',
      fanOut([{ field: 'has_bookings', op: 'eq', value: true }])
    );

    expect(unnamed(problems)).toHaveLength(0);
  });

  it('ASKS when the owner inflected the label, which is a false ask and is measured', () => {
    /*
     * Recorded rather than hidden, because it is the known cost of this check.
     *
     * The derived field's English label is "has bookings"; an owner naturally
     * writes "who HAVE bookings". `saidIt` matches a token that starts with the
     * needle, which covers a suffix added and not a word exchanged, and
     * morphology is deliberately not invented here — a hand-written word table
     * is what this system exists without.
     *
     * So this asks, and asking costs one extra turn rather than a send to the
     * wrong group. Whether it happens often enough to matter is what the
     * false-ask figure measures.
     */
    const { problems } = check(
      'remind the contacts who have bookings',
      fanOut([{ field: 'has_bookings', op: 'eq', value: true }])
    );

    expect(unnamed(problems)).toHaveLength(1);
  });

  it('accepts everyone, in all three languages, through the untouched licence', () => {
    expect(everyone(check('email all my contacts', fanOut([])).problems)).toHaveLength(0);
    expect(everyone(check('שלח לכולם מייל שנה טובה', fanOut([])).problems)).toHaveLength(0);
    expect(everyone(check('envía un correo a todos los clientes', fanOut([])).problems)).toHaveLength(0);
  });

  it('does not ask when the request authorised everyone, even with a filter present', () => {
    const { problems } = check(
      'email all my contacts with bookings',
      fanOut([{ field: 'has_bookings', op: 'eq', value: true }])
    );

    expect(unnamed(problems)).toHaveLength(0);
    expect(everyone(problems)).toHaveLength(0);
  });
});

describe('with no message to read', () => {
  it('says nothing at all, because there is no comparison to make', () => {
    // The plan cache and the saved-plan callers validate without an utterance.
    // Refusing every fan-out there would fail closed on the wrong axis.
    const { problems } = validatePlanWithAsks(fanOut([{ field: 'has_bookings', op: 'eq', value: true }]));

    expect(unnamed(problems)).toHaveLength(0);
    expect(everyone(problems)).toHaveLength(0);
  });
});

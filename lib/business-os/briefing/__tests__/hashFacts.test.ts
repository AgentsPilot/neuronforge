/**
 * The fingerprint has to move whenever the words would.
 *
 * The briefing is cached per business day, and the cached text is reused for
 * the whole day unless this hash changes. So a fact the narrator reads but the
 * hash ignores is invisible: the card keeps showing the version written this
 * morning, with no error anywhere to say why.
 *
 * That happened FOUR times on this file — `outlook`, the business type, the
 * day's takings, and then ten fields at once. The takings one was the clearest:
 * an invoice settled at 14:49 produced a "$500 came in today" line that no one
 * ever saw, because the fingerprint had not moved.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FOURTH TIME, AND WHY THE HASH NO LONGER LISTS FIELDS
 *
 * `hashFacts` enumerated fields of `BriefingFacts` by hand. Ten the narrator
 * reads were missing — `noShows`, `syncFailures`, `instalmentsDue`,
 * `retrying`, `unanswered`, `repliesWaiting`, `quotesAccepted`,
 * `quotesDeclined`, `refunded` and `connections.broken`, the last of which
 * LEADS the briefing ahead of the day itself, because a dead lead channel is
 * the product not working. Every one of them was verified to reach the prose
 * and to have left the fingerprint still.
 *
 * A list that has to be remembered on every change is not a rule, so the hash
 * now covers `buildStatements(facts, language)` — the narration input itself,
 * which `buildPrompt` joins under "TODAY:" and which is the only thing the
 * model is told about the business.
 *
 * ⚠️ THAT CHANGES WHAT THIS FILE CAN ASSERT. "Mutate any field and the hash
 * must move" was right for a field list and is wrong now: a field mutated in a
 * state where the prose cannot reflect it SHOULD leave the key still, and
 * busting the cache then would pay for a model call that could not say
 * anything new. `money.currency` with nothing owed and nothing received is the
 * clean example. So the backstop asserts the invariant that actually matters:
 * whenever the statements change, the hash changes.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Each case changes exactly ONE fact and asserts the hash follows. Anyone
 * adding a fact to the narrator should add a case; if they forget, the
 * backstop at the bottom is what catches it.
 */

import { hashFacts } from '../BriefingStore';
import { buildStatements } from '../BriefingNarrator';
import type { BriefingFacts } from '../BriefingFactsService';

const BASE: BriefingFacts = {
  day: {
    timezone: 'UTC',
    date: '2026-09-16',
    startUtc: '2026-09-16T00:00:00.000Z',
    endUtc: '2026-09-17T00:00:00.000Z',
    localHour: 9,
  },
  appointments: {
    total: 2,
    ready: 0,
    completed: 2,
    awaitingIntake: [],
    awaitingPayment: [],
    cancelled: [],
    /* The branches the old hash never looked at. Empty, so each case adds one. */
    noShows: [],
    syncFailures: 0,
    first: { name: 'John Dou', timeLocal: '14:30' },
  },
  money: {
    owed: [],
    totalOwed: 0,
    currency: 'USD',
    mixedCurrency: false,
    receivedToday: 0,
    receivedCount: 0,
    receivedMixedCurrency: false,
    instalmentsDue: [],
    retrying: 0,
  },
  outlook: {
    newLeads: { count: 0, people: [] },
    quotesWaiting: { count: 0, people: [] },
    quotesOut: { count: 0, people: [] },
    unanswered: { count: 0, people: [] },
    repliesWaiting: { count: 0, people: [] },
    refunded: { count: 0, people: [] },
    quotesAccepted: { count: 0, people: [] },
    quotesDeclined: { count: 0, people: [] },
    stagesToBill: { count: 0, people: [] },
  },
  connections: { broken: [] },
  isQuiet: false,
} as unknown as BriefingFacts;

/** The same facts with one branch swapped, so each test changes one thing. */
function withMoney(overrides: Partial<BriefingFacts['money']>): BriefingFacts {
  return { ...BASE, money: { ...BASE.money, ...overrides } };
}

function withAppointments(overrides: Partial<BriefingFacts['appointments']>): BriefingFacts {
  return { ...BASE, appointments: { ...BASE.appointments, ...overrides } };
}

function withOutlook(overrides: Partial<BriefingFacts['outlook']>): BriefingFacts {
  return { ...BASE, outlook: { ...BASE.outlook, ...overrides } };
}

/** What the narrator would say about `BASE`, for comparing a mutation against. */
const STATEMENTS = buildStatements(BASE, 'en').join('|');

const hash = (facts: BriefingFacts) => hashFacts(facts, 'en', {});

describe('hashFacts', () => {
  it('is stable for facts that have not moved', () => {
    // Without this the cache would never hit and every reload would pay for a
    // model call — the cost the cache exists to avoid.
    expect(hash(BASE)).toBe(hash({ ...BASE }));
  });

  it('moves when money arrives', () => {
    // The failure that prompted this file.
    expect(hash(withMoney({ receivedToday: 500, receivedCount: 1 }))).not.toBe(hash(BASE));
  });

  it('moves when the same total arrives across a different number of payments', () => {
    // "$500 came in today" and "$500 came in today, across 2 payments" are
    // different sentences, so the count is part of the text, not just the sum.
    const one = withMoney({ receivedToday: 500, receivedCount: 1 });
    const two = withMoney({ receivedToday: 500, receivedCount: 2 });
    expect(hash(one)).not.toBe(hash(two));
  });

  it('moves when an appointment completes', () => {
    expect(hash(withAppointments({ completed: 1 }))).not.toBe(hash(BASE));
  });

  it('moves when someone is newly waiting to pay', () => {
    const waiting = withAppointments({
      awaitingPayment: [{ name: 'John Dou', timeLocal: '14:30' }],
    } as Partial<BriefingFacts['appointments']>);
    expect(hash(waiting)).not.toBe(hash(BASE));
  });

  it('moves when an invoice goes unpaid', () => {
    const owed = withMoney({
      owed: [{ name: 'John Dou', amount: 500, currency: 'USD', overdue: false, dueDate: null }],
      totalOwed: 500,
    });
    expect(hash(owed)).not.toBe(hash(BASE));
  });

  it('moves when someone gets in touch', () => {
    const leads = {
      ...BASE,
      outlook: { ...BASE.outlook, newLeads: { count: 1, people: [{ name: 'Dana Levi' }] } },
    };
    expect(hash(leads)).not.toBe(hash(BASE));
  });

  it('separates languages', () => {
    // Same day told in two languages is two different pieces of text; a user
    // switching language must not be served the previous one.
    expect(hashFacts(BASE, 'en', {})).not.toBe(hashFacts(BASE, 'he', {}));
  });

  it('separates business types', () => {
    // The vertical decides the vocabulary — a trainer's "trainees" against a
    // clinic's "patients" — so a corrected profile has to re-narrate.
    expect(hashFacts(BASE, 'en', { vertical: 'fitness' })).not.toBe(
      hashFacts(BASE, 'en', { vertical: 'legal' })
    );
  });

  it('moves for every fact the old hand-written list had missed', () => {
    /*
     * The fourth failure, pinned case by case. Each of these was verified to
     * reach the prose AND to leave the old fingerprint untouched, so each one
     * was a line a reader could never see.
     */
    const cases: Array<[string, BriefingFacts]> = [
      ['noShows', withAppointments({ noShows: [{ name: 'Ann', timeLocal: '10:00' }] })],
      ['syncFailures', withAppointments({ syncFailures: 2 })],
      [
        'instalmentsDue',
        withMoney({
          instalmentsDue: [{ name: 'Bo', amount: 200, currency: 'USD', dueDate: '2026-09-10' }],
        }),
      ],
      ['retrying', withMoney({ retrying: 3 })],
      ['unanswered', withOutlook({ unanswered: { count: 2, people: [{ name: 'Cy' }] } })],
      ['repliesWaiting', withOutlook({ repliesWaiting: { count: 1, people: [{ name: 'Di' }] } })],
      [
        'quotesAccepted',
        withOutlook({
          quotesAccepted: { count: 1, people: [{ name: 'Ed' }], value: 8500, currency: 'ILS' },
        }),
      ],
      ['quotesDeclined', withOutlook({ quotesDeclined: { count: 1, people: [{ name: 'Fi' }] } })],
      [
        'refunded',
        withOutlook({ refunded: { count: 1, people: [{ name: 'Gu' }], value: 50, currency: 'USD' } }),
      ],
      ['connections.broken', { ...BASE, connections: { broken: [{ key: 'gmail', name: 'Gmail' }] } }],
    ];

    for (const [name, facts] of cases) {
      /* Both halves, so a case cannot pass by the prose quietly not changing. */
      expect({ name, prose: buildStatements(facts, 'en').join('|') !== STATEMENTS }).toEqual({
        name,
        prose: true,
      });
      expect({ name, moved: hash(facts) !== hash(BASE) }).toEqual({ name, moved: true });
    }
  });

  it('moves whenever the narration input moves, over every field', () => {
    /*
     * The backstop, rewritten for the hash it now guards.
     *
     * The old version required EVERY mutated field to move the key, which was
     * right for a hand-written list and is wrong for one derived from the
     * narration input: a field mutated in a state where the prose cannot
     * reflect it should leave the key still, and busting the cache then would
     * pay for a model call that could say nothing new. `money.currency` with
     * nothing owed and nothing received is exactly that.
     *
     * So this asserts the implication that actually matters, which is also
     * the one the three header bugs violated: if the statements changed, the
     * fingerprint changed.
     */
    const stuck: string[] = [];

    for (const branch of BRANCHES) {
      const source = BASE[branch] as Record<string, unknown>;

      for (const key of Object.keys(source)) {
        const flipped = flip(source[key]);
        if (flipped === undefined) continue; // nothing meaningful to change

        const mutated = {
          ...BASE,
          [branch]: { ...source, [key]: flipped },
        } as BriefingFacts;

        const proseMoved = buildStatements(mutated, 'en').join('|') !== STATEMENTS;
        if (proseMoved && hash(mutated) === hash(BASE)) stuck.push(`${branch}.${key}`);
      }
    }

    expect(stuck).toEqual([]);
  });

  it('does not re-narrate for a change the briefing cannot mention', () => {
    /*
     * The other direction, and the reason the old backstop had to go. A
     * narration costs a model call; paying for one when nothing it could say
     * has changed is waste, not safety.
     */
    const inert = withMoney({ currency: 'EUR' });

    expect(buildStatements(inert, 'en').join('|')).toBe(STATEMENTS);
    expect(hash(inert)).toBe(hash(BASE));
  });

  it('excuses only fields that cannot move on their own', () => {
    /*
     * A guard on the exemption list. Every name in `DERIVED` has to still be a
     * real field — otherwise a rename turns a deliberate exemption into a
     * silent hole, which is the same class of bug all over again.
     */
    const stale = [...DERIVED].filter(path => {
      const [branch, key] = path.split('.') as [keyof BriefingFacts, string];
      return !(key in (BASE[branch] as object));
    });

    expect(stale).toEqual([]);
  });
});

const BRANCHES: Array<keyof BriefingFacts> = ['appointments', 'money', 'outlook'];

/**
 * Fields computed from something else in the facts, so they cannot move on
 * their own.
 *
 * No longer a hash EXEMPTION list — the hash covers the narration input, which
 * needs no exemptions. Kept because the test below still checks these names
 * are real: a rename that left a stale entry here used to turn a deliberate
 * exemption into a silent hole, and the names are worth pinning for the next
 * reader even now that nothing depends on them for correctness.
 */
const DERIVED = new Set([
  // A sum of `money.owed`, which the statements render entry by entry.
  'money.totalOwed',
  // True exactly when `money.owed` holds more than one currency — same source.
  'money.mixedCurrency',
]);

/** A different value of the same shape, or undefined when there isn't one. */
function flip(value: unknown): unknown {
  if (typeof value === 'number') return value + 1;
  if (typeof value === 'string') return `${value}-changed`;
  if (typeof value === 'boolean') return !value;
  if (Array.isArray(value)) return [...value, { name: 'Probe', amount: 1, currency: 'USD', timeLocal: '10:00' }];
  // `name` rather than an invented key: the hash reads named sub-fields out of
  // these objects, so probing with something it never looks at would report a
  // covered field as a gap.
  if (value && typeof value === 'object') return { ...(value as object), name: 'Probe' };
  if (value === null) return { name: 'Probe', timeLocal: '10:00', dateLocal: 'Wednesday' };
  return undefined;
}

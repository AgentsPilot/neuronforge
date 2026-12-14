/**
 * The customer journey card's counting rules (pipeline diagram redesign,
 * 2026-12). Every figure a card shows must count the same people as its title.
 *
 * The reported faults these hold:
 *   · "6 dropped off" over wait buckets summing to 7 (title and bar counted
 *     two different sets);
 *   · the longest wait reading one day short of the owner's calendar;
 *   · people still in a stage being called "dropped off".
 */

import {
  computeEntryCohort,
  daysInStage,
  dayKeyInZone,
  entryStageOf,
  waitBuckets,
  type CensusRow,
  type StageMove,
  type StageRank,
} from '../stageFlow';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-13T10:00:00Z');

const RANKS: StageRank[] = [
  { stageKey: 'inquiry', position: 1, type: 'lead' },
  { stageKey: 'consult', position: 2, type: 'prospect' },
  { stageKey: 'client', position: 3, type: 'client' },
  { stageKey: 'done', position: 4, type: 'past_client' },
  { stageKey: 'lost', position: 99, type: 'lost' },
];

const created = (id: string, daysAgo: number): StageMove => ({
  contactId: id,
  from: null,
  to: 'inquiry',
  at: NOW - daysAgo * DAY,
});
const moved = (id: string, from: string, to: string, daysAgo: number): StageMove => ({
  contactId: id,
  from,
  to,
  at: NOW - daysAgo * DAY,
});
const row = (id: string, stage: string, days: number): CensusRow => ({ id, stage, days });

/** The approved mockup's account, rebuilt. */
function mockupAccount() {
  const waitingDays = [48, 45, 39, 39, 34, 20];
  const moves: StageMove[] = [
    ...waitingDays.map((d, i) => created(`w${i}`, d)),
    created('new', 6),
    created('c1', 40),
    created('c2', 30),
    created('c3', 25),
    moved('c1', 'inquiry', 'client', 35),
    moved('c2', 'inquiry', 'client', 20),
    moved('c3', 'inquiry', 'client', 15),
  ];
  const census: CensusRow[] = [
    ...waitingDays.map((d, i) => row(`w${i}`, 'inquiry', d)),
    row('new', 'inquiry', 6),
    row('c1', 'client', 35),
    row('c2', 'client', 20),
    row('c3', 'client', 15),
    row('old-client', 'client', 200),
    row('consult-1', 'consult', 95),
  ];
  return { moves, census };
}

describe('waitBuckets', () => {
  it('always sums to the number of people it was given', () => {
    for (const days of [[], [0], [13, 14, 29, 30], [1, 2, 3, 400, 15, 16, 31]]) {
      const b = waitBuckets(days);
      expect(b.recent + b.over14 + b.over30).toBe(days.length);
      expect(b.total).toBe(days.length);
    }
  });

  it('puts 14 in the middle bucket and 30 in the long one', () => {
    expect(waitBuckets([13, 14, 29, 30])).toEqual({ total: 4, recent: 1, over14: 2, over30: 1 });
  });
});

describe('daysInStage', () => {
  it('counts calendar days on the owner clock, not elapsed 24-hour blocks', () => {
    /* 23:30 yesterday in Jerusalem, 10:00 today: one calendar day, though
       fewer than 24 hours have passed. The old floor read 0. */
    const entered = Date.parse('2026-12-12T21:30:00Z'); // 23:30 in Asia/Jerusalem (UTC+2)
    const now = Date.parse('2026-12-13T08:00:00Z'); // 10:00 in Asia/Jerusalem
    expect(daysInStage(entered, now, 'Asia/Jerusalem')).toBe(1);
    expect(Math.floor((now - entered) / DAY)).toBe(0);
  });

  it('reads UTC when the zone was never asked, and never goes negative', () => {
    expect(dayKeyInZone(Date.parse('2026-12-13T23:30:00Z'), null)).toBe('2026-12-13');
    expect(daysInStage(NOW + DAY, NOW, 'UTC')).toBe(0);
    expect(daysInStage(Number.NaN, NOW, 'UTC')).toBe(0);
  });

  it('survives a zone name it does not know', () => {
    expect(daysInStage(NOW - 3 * DAY, NOW, 'Not/AZone')).toBe(3);
  });
});

describe('entryStageOf', () => {
  it('is the first stage someone can wait in', () => {
    expect(entryStageOf(RANKS)?.stageKey).toBe('inquiry');
  });

  it('refuses when the positions order nothing', () => {
    expect(entryStageOf(RANKS.map(r => ({ ...r, position: 0 })))).toBeNull();
  });
});

describe('computeEntryCohort', () => {
  it('reproduces the approved mockup: 9 counted, 3 clients, 6 still waiting', () => {
    const { moves, census } = mockupAccount();
    const cohort = computeEntryCohort(moves, census, RANKS, { now: NOW })!;

    expect(cohort.becameClients).toBe(3);
    expect(cohort.stillWaiting).toBe(6);
    expect(cohort.tooNew).toBe(1);
    expect(cohort.arrived - cohort.tooNew).toBe(9);
    expect(cohort.directToClient).toBe(3);
    expect(cohort.hasStagesBetween).toBe(true);
  });

  it('partitions everyone, so the parts always sum to arrived', () => {
    const { moves, census } = mockupAccount();
    const extra: StageMove[] = [created('l1', 10), moved('l1', 'inquiry', 'lost', 5), created('m1', 12), moved('m1', 'inquiry', 'consult', 8)];
    const extraCensus = [row('l1', 'lost', 5), row('m1', 'consult', 8)];
    const c = computeEntryCohort([...moves, ...extra], [...census, ...extraCensus], RANKS, { now: NOW })!;

    expect(c.becameClients + c.onTheWay + c.stillWaiting + c.tooNew + c.left).toBe(c.arrived);
    expect(c.left).toBe(1);
    expect(c.onTheWay).toBe(1);
  });

  it('the marker list is exactly the still-waiting count, longest first', () => {
    const { moves, census } = mockupAccount();
    const c = computeEntryCohort(moves, census, RANKS, { now: NOW })!;

    expect(c.stillWaitingIds).toHaveLength(c.stillWaiting);
    const days = c.stillWaitingIds.map(id => census.find(r => r.id === id)!.days);
    expect(days).toEqual([...days].sort((a, b) => b - a));
    /* The six-day-old arrival is not in it: the old drawer counted it. */
    expect(c.stillWaitingIds).not.toContain('new');
    /* Its wait bar, built from the same list, sums to the title. */
    const b = waitBuckets(days);
    expect(b.recent + b.over14 + b.over30).toBe(c.stillWaiting);
    expect([b.recent, b.over14, b.over30]).toEqual([0, 1, 5]);
  });

  it('someone who moved to Lost has left, and is never counted as waiting', () => {
    const c = computeEntryCohort(
      [created('x', 30), moved('x', 'inquiry', 'lost', 20)],
      [row('x', 'lost', 20)],
      RANKS,
      { now: NOW }
    )!;
    expect(c.left).toBe(1);
    expect(c.stillWaiting).toBe(0);
  });

  it('counts a person who went forward and came back by where they are now', () => {
    const c = computeEntryCohort(
      [created('b', 40), moved('b', 'inquiry', 'consult', 30), moved('b', 'consult', 'inquiry', 10)],
      [row('b', 'inquiry', 10)],
      RANKS,
      { now: NOW }
    )!;
    expect(c.stillWaiting).toBe(1);
    expect(c.onTheWay).toBe(0);
  });

  it('a deleted contact leaves the cohort', () => {
    const c = computeEntryCohort([created('gone', 20)], [], RANKS, { now: NOW })!;
    expect(c.arrived).toBe(0);
  });

  it('a client who passed through the middle stage is not "direct"', () => {
    const c = computeEntryCohort(
      [created('p', 40), moved('p', 'inquiry', 'consult', 30), moved('p', 'consult', 'client', 20)],
      [row('p', 'client', 20)],
      RANKS,
      { now: NOW }
    )!;
    expect(c.becameClients).toBe(1);
    expect(c.directToClient).toBe(0);
  });

  it('ignores arrivals older than the window', () => {
    const c = computeEntryCohort([created('old', 90)], [row('old', 'inquiry', 90)], RANKS, { now: NOW })!;
    expect(c.arrived).toBe(0);
  });

  it('holds the sum on any mix of people', () => {
    const stages = ['inquiry', 'consult', 'client', 'done', 'lost'];
    for (let seed = 1; seed <= 25; seed++) {
      const moves: StageMove[] = [];
      const census: CensusRow[] = [];
      for (let i = 0; i < 15; i++) {
        const id = `p${seed}-${i}`;
        const age = (seed * 7 + i * 13) % 70;
        moves.push(created(id, age));
        const where = stages[(seed + i) % stages.length];
        const daysHere = Math.min(age, (seed + i * 3) % 40);
        if (where !== 'inquiry') moves.push(moved(id, 'inquiry', where, daysHere));
        if ((seed + i) % 9 !== 0) census.push(row(id, where, daysHere));
      }
      const c = computeEntryCohort(moves, census, RANKS, { now: NOW })!;
      expect(c.becameClients + c.onTheWay + c.stillWaiting + c.tooNew + c.left).toBe(c.arrived);
      expect(c.stillWaitingIds).toHaveLength(c.stillWaiting);
      expect(c.directToClient).toBeLessThanOrEqual(c.becameClients);
    }
  });
});

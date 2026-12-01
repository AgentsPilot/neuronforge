import {
  computeStageFlow,
  parseStageMove,
  parseStageMoveFromEvent,
  type StageMove,
  type StageRank,
} from '../stageFlow';

const DAY = 86_400_000;
const NOW = Date.parse('2026-09-15T12:00:00Z');

const move = (contactId: string, from: string | null, to: string | null, daysAgo: number): StageMove => ({
  contactId,
  from,
  to,
  at: NOW - daysAgo * DAY,
});

const RANKS: StageRank[] = [
  { stageKey: 'lead', position: 1, type: 'lead' },
  { stageKey: 'consultation', position: 2, type: 'prospect' },
  { stageKey: 'client', position: 3, type: 'client' },
  { stageKey: 'lost', position: 99, type: 'lost' },
];

const flowFor = (moves: StageMove[], stage: string, ranks?: StageRank[]) =>
  computeStageFlow(moves, { now: NOW, ranks }).find(f => f.stageKey === stage);

describe('computeStageFlow', () => {
  it('measures a cohort, not the difference between two queue lengths', () => {
    /*
     * The case the funnel map got wrong: six people reached consultation, four
     * moved on, two are still there. The old maths divided the current
     * headcount of one stage by the next and reported the difference as people
     * who had dropped — which counted everyone still in flight as lost.
     */
    const moves = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => move(id, 'lead', 'consultation', 30)),
      ...['a', 'b', 'c', 'd'].map(id => move(id, 'consultation', 'client', 20)),
    ];

    const flow = flowFor(moves, 'consultation', RANKS)!;
    expect(flow.arrived).toBe(6);
    expect(flow.movedOn).toBe(4);
    expect(flow.stuck).toBe(2);
    expect(flow.stuckIds.sort()).toEqual(['e', 'f']);
  });

  it('does not count being lost as progress', () => {
    /*
     * Without this, a business losing people reads as a business with
     * throughput: they left the stage, so the connector above them turns green.
     */
    const moves = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => move(id, 'lead', 'consultation', 30)),
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => move(id, 'consultation', 'lost', 20)),
    ];

    const flow = flowFor(moves, 'consultation', RANKS)!;
    expect(flow.movedOn).toBe(0);
    expect(flow.stuck).toBe(6);
  });

  it('does not count going backwards as progress', () => {
    const moves = [
      ...['a', 'b', 'c'].map(id => move(id, 'lead', 'consultation', 30)),
      ...['a', 'b', 'c'].map(id => move(id, 'consultation', 'lead', 20)),
    ];

    expect(flowFor(moves, 'consultation', RANKS)!.movedOn).toBe(0);
  });

  it('gives new arrivals time before calling them stuck', () => {
    // Arrived yesterday. Not having moved on is normal, not a leak.
    const moves = ['a', 'b', 'c', 'd', 'e'].map(id => move(id, 'lead', 'consultation', 1));
    expect(flowFor(moves, 'consultation', RANKS)).toBeUndefined();
  });

  it('counts a person once however often they revisit a stage', () => {
    // Back and forth must not inflate the denominator and flatter the stage.
    const moves = [
      move('a', 'lead', 'consultation', 40),
      move('a', 'consultation', 'lead', 35),
      move('a', 'lead', 'consultation', 30),
    ];

    expect(flowFor(moves, 'consultation', RANKS)!.arrived).toBe(1);
  });

  it('falls back to counting any movement when the ordering orders nothing', () => {
    /*
     * Every stage at position 0 — unset, or never migrated. Comparing them
     * would make no move forward, so every cohort would report as entirely
     * stuck: a total failure that looks like a finding.
     */
    const flat: StageRank[] = [
      { stageKey: 'lead', position: 0, type: 'lead' },
      { stageKey: 'consultation', position: 0, type: 'prospect' },
      { stageKey: 'client', position: 0, type: 'client' },
    ];
    const moves = [
      ...['a', 'b', 'c', 'd', 'e'].map(id => move(id, 'lead', 'consultation', 30)),
      ...['a', 'b', 'c'].map(id => move(id, 'consultation', 'client', 20)),
    ];

    const flow = flowFor(moves, 'consultation', flat)!;
    expect(flow.movedOn).toBe(3);
    expect(flow.stuck).toBe(2);
  });

  it('counts any movement when no ordering is supplied', () => {
    // The honest fallback: told nothing about order, it cannot judge direction.
    const moves = [
      ...['a', 'b', 'c'].map(id => move(id, 'lead', 'consultation', 30)),
      move('a', 'consultation', 'lost', 20),
    ];

    expect(flowFor(moves, 'consultation')!.movedOn).toBe(1);
  });

  it('ignores arrivals older than the window', () => {
    const moves = ['a', 'b', 'c'].map(id => move(id, 'lead', 'consultation', 400));
    expect(flowFor(moves, 'consultation', RANKS)).toBeUndefined();
  });
});

describe('parseStageMove', () => {
  it('reads the from/to pair out of the CRM description blob', () => {
    const parsed = parseStageMove({
      contact_id: 'c1',
      activity_date: '2026-09-10T15:55:25.25+00:00',
      description: JSON.stringify({
        kind: 'contact_updated',
        changes: { stage: { from: 'family_enrolled', to: 'initial_consultation', field: 'stage' } },
      }),
    });

    expect(parsed).toMatchObject({ contactId: 'c1', from: 'family_enrolled', to: 'initial_consultation' });
  });

  it('skips rows it cannot read rather than guessing', () => {
    // A malformed row becoming a phantom cohort member would silently shift
    // every percentage drawn from it.
    expect(parseStageMove({ contact_id: 'c1', activity_date: '2026-09-10T00:00:00Z', description: 'not json' })).toBeNull();
    expect(parseStageMove({ contact_id: 'c1', activity_date: '2026-09-10T00:00:00Z', description: '{"changes":{}}' })).toBeNull();
    expect(parseStageMove({ contact_id: '', activity_date: '2026-09-10T00:00:00Z', description: '{}' })).toBeNull();
  });
});

describe('parseStageMoveFromEvent', () => {
  const AT = '2026-09-10T15:55:25.25+00:00';

  it('reads a stage change out of the trigger-written event', () => {
    expect(
      parseStageMoveFromEvent({
        event_type: 'contact.stage_changed',
        contact_id: 'c1',
        metadata: { from_stage: 'lead', to_stage: 'customer' },
        created_at: AT,
      })
    ).toMatchObject({ contactId: 'c1', from: 'lead', to: 'customer' });
  });

  it('treats a creation as an arrival with nothing behind it', () => {
    // `from: null` is what keeps a creation out of the "moved on" set while
    // still counting it into the cohort — without it the first stage has
    // departures and no arrivals, and can never be judged.
    expect(
      parseStageMoveFromEvent({
        event_type: 'contact.created',
        contact_id: 'c1',
        metadata: { stage: 'lead', source: 'website' },
        created_at: AT,
      })
    ).toMatchObject({ contactId: 'c1', from: null, to: 'lead' });
  });

  it('drops a contact that has been deleted', () => {
    /*
     * The foreign key nulls `contact_id` and leaves `entity_id` populated, so
     * reaching for `entity_id` as a fallback silently readmits people who no
     * longer exist — and since they can never record another move, each one
     * counts as stuck forever. A live funnel went from "5 dropped off" to "8"
     * on exactly this. The null is the signal.
     */
    expect(
      parseStageMoveFromEvent({
        event_type: 'contact.created',
        contact_id: null,
        entity_id: 'deleted-contact',
        metadata: { stage: 'lead' },
        created_at: AT,
      } as Parameters<typeof parseStageMoveFromEvent>[0])
    ).toBeNull();
  });

  it('skips anything it cannot read rather than guessing', () => {
    const base = { contact_id: 'c1', created_at: AT };
    // No stage pair in the metadata.
    expect(
      parseStageMoveFromEvent({ ...base, event_type: 'contact.stage_changed', metadata: {} })
    ).toBeNull();
    expect(
      parseStageMoveFromEvent({ ...base, event_type: 'contact.created', metadata: {} })
    ).toBeNull();
    // An event type this function does not own, even carrying a stage.
    expect(
      parseStageMoveFromEvent({
        ...base,
        event_type: 'payment.succeeded',
        metadata: { to_stage: 'customer' },
      })
    ).toBeNull();
    // An unparseable date must not become epoch zero and land in every window.
    expect(
      parseStageMoveFromEvent({
        event_type: 'contact.created',
        contact_id: 'c1',
        metadata: { stage: 'lead' },
        created_at: 'whenever',
      })
    ).toBeNull();
  });
});

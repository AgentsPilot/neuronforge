import { ConvStageDropoffDetector } from '../ConvStageDropoffDetector';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

const DAY = 86_400_000;

/**
 * A `contact.stage_changed` event, shaped exactly as `trg_contact_events`
 * writes one.
 *
 * These were `crm_activities` rows until the detector was found never to fire:
 * only the manual contact edit ever wrote one, so the table held fourteen rows
 * across the entire platform. The trigger cannot be bypassed by a code path
 * that forgot to log, which is the whole reason the source moved.
 */
function move(contactId: string | null, from: string | null, to: string, daysAgo: number) {
  return {
    event_type: 'contact.stage_changed',
    contact_id: contactId,
    metadata: { from_stage: from, to_stage: to },
    created_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
  };
}

/** A `contact.created` event: an arrival at the stage the contact was filed under. */
function created(contactId: string | null, stage: string, daysAgo: number) {
  return {
    event_type: 'contact.created',
    contact_id: contactId,
    metadata: { stage, source: 'manual' },
    created_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
  };
}

/**
 * The smallest client that satisfies the detector's call chain.
 *
 * Every builder method returns `this` and the object is awaited at the end, so
 * the chain can be any length in any order — which matters because the detector
 * is free to add a filter without this mock needing to know.
 */
function mockSupabase(tables: Record<string, unknown[]>) {
  return {
    from(table: string) {
      const rows = tables[table] ?? [];
      const chain: Record<string, unknown> = {
        then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
          resolve({ data: rows, error: null }),
        single: () => Promise.resolve({ data: null, error: null }),
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      for (const method of ['select', 'eq', 'neq', 'gte', 'lt', 'not', 'in', 'order', 'limit', 'range']) {
        chain[method] = () => chain;
      }
      return chain;
    },
  };
}

const STAGES = [
  // `position` is what makes "moved on" mean FORWARD rather than merely away.
  { stage_key: 'lead', stage_label: 'Lead', stage_type: 'lead', position: 1 },
  { stage_key: 'consultation', stage_label: 'Consultation', stage_type: 'prospect', position: 2 },
  { stage_key: 'package', stage_label: 'Package', stage_type: 'client', position: 3 },
  { stage_key: 'lost', stage_label: 'Lost', stage_type: 'lost', position: 99 },
  { stage_key: 'former', stage_label: 'Former client', stage_type: 'past_client', position: 100 },
];

const SERVICES = [{ price: 100 }];

describe('ConvStageDropoffDetector', () => {
  it('reports the stage a cohort reached and never moved past', async () => {
    /*
     * Six people reached the consultation stage five weeks ago. One went on to
     * a package; five did not. That is the brief's "11 stopped after the
     * consultation", at a size a test can assert on.
     */
    const events = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => move(id, 'lead', 'consultation', 35)),
      move('a', 'consultation', 'package', 20),
    ];

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    const result = await detector.evaluate('user-1');

    expect(result).not.toBeNull();
    expect(result!.processParameters!.stage_key).toBe('consultation');
    expect(result!.processParameters!.cohort_size).toBe(6);
    expect(result!.processParameters!.stuck_count).toBe(5);
    expect(result!.processParameters!.stuck_rate_percent).toBe(83);
    // The one who moved on must not be listed among the stuck.
    expect(result!.affectedEntityIds).not.toContain('a');
    expect(result!.affectedEntityIds).toHaveLength(5);
  });

  it('counts a contact created straight into a stage as having arrived there', async () => {
    /*
     * The top of the funnel has no "moved to lead" event, because nobody moves
     * INTO the first stage — they are typed in or captured there. Reading only
     * movements left that stage with departures and no arrivals, so its cohort
     * was zero and the one stage every business cares most about could never be
     * judged.
     */
    const events = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => created(id, 'lead', 35)),
      move('a', 'lead', 'consultation', 20),
    ];

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    const result = await detector.evaluate('user-1');

    expect(result!.processParameters!.stage_key).toBe('lead');
    expect(result!.processParameters!.cohort_size).toBe(6);
    expect(result!.processParameters!.stuck_count).toBe(5);
  });

  it('leaves out contacts that have since been deleted', async () => {
    /*
     * ── THE FAULT THIS TEST WAS WRITTEN FOR ──────────────────────────────────
     *
     * A deleted contact keeps its events; the foreign key only nulls
     * `contact_id`. Falling back to `entity_id` to "recover" the id readmits
     * people who no longer exist, and because a deleted row can never record
     * another move, every one of them counts as stuck forever.
     *
     * Seen live the first time this ran: a funnel claiming five people had
     * dropped off started claiming eight, six of the twelve arrivals being
     * deleted rows. Five live arrivals is below the floor, so the honest answer
     * here is silence.
     */
    const events = [
      ...['a', 'b', 'c', 'd', 'e'].map(id => created(id, 'consultation', 35)),
      ...[null, null, null].map(() => created(null, 'consultation', 35)),
    ];

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    const result = await detector.evaluate('user-1');
    // Five live arrivals, all stuck: above the floor, and the deleted three
    // must not have inflated it to eight.
    expect(result!.processParameters!.cohort_size).toBe(5);
    expect(result!.processParameters!.stuck_count).toBe(5);
  });

  it('does not count being marked a former client as having moved on', async () => {
    /*
     * `former` sits last in the pipeline, so by position alone a move into it
     * is forward — which made churn read as throughput and drew the connector
     * above it green. A past-client stage is a dead end, not a destination.
     */
    const events = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => created(id, 'consultation', 35)),
      ...['a', 'b', 'c', 'd', 'e'].map(id => move(id, 'consultation', 'former', 20)),
    ];

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    const result = await detector.evaluate('user-1');
    expect(result!.processParameters!.stage_key).toBe('consultation');
    expect(result!.processParameters!.stuck_count).toBe(6);
  });

  it('does not report a stage where stopping is the point', async () => {
    /*
     * Six people reached `package`, typed `client`, and stayed. They have
     * finished the journey. Reporting them would make every converted customer
     * look like a loss — which is why terminal stages are read by TYPE, not by
     * a hardcoded list of keys the product cannot know in advance.
     */
    const events = ['a', 'b', 'c', 'd', 'e', 'f'].map(id =>
      move(id, 'consultation', 'package', 35)
    );

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    expect(await detector.evaluate('user-1')).toBeNull();
  });

  it('gives new arrivals time before calling them stuck', async () => {
    // All six arrived yesterday. Not moving on yet is normal, not a leak.
    const events = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => move(id, 'lead', 'consultation', 1));

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    expect(await detector.evaluate('user-1')).toBeNull();
  });

  it('stays quiet below the cohort floor', async () => {
    // Four stuck people is not a rate, it is four people.
    const events = ['a', 'b', 'c', 'd'].map(id => move(id, 'lead', 'consultation', 35));

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    expect(await detector.evaluate('user-1')).toBeNull();
  });

  it('ignores an event whose metadata is not the shape it expects', async () => {
    /*
     * The stage pair lives in `metadata`, written by a trigger that can be
     * changed independently of this code. A row that does not carry it must be
     * skipped, never guessed at — a malformed row becoming a phantom cohort
     * member would quietly shift every percentage.
     */
    const stamp = new Date(Date.now() - 35 * DAY).toISOString();
    const events = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => move(id, 'lead', 'consultation', 35)),
      { event_type: 'contact.stage_changed', contact_id: 'g', metadata: {}, created_at: stamp },
      { event_type: 'contact.created', contact_id: 'h', metadata: {}, created_at: stamp },
      // Not a stage event at all: the query asks for two types, and anything
      // else arriving here must not be read as a movement.
      {
        event_type: 'payment.succeeded',
        contact_id: 'i',
        metadata: { to_stage: 'consultation' },
        created_at: stamp,
      },
    ];

    const detector = new ConvStageDropoffDetector(
      mockSupabase({
        business_events: events,
        crm_pipeline_stages: STAGES,
        scheduling_services: SERVICES,
      }) as never
    );

    const result = await detector.evaluate('user-1');
    expect(result!.processParameters!.cohort_size).toBe(6);
  });
});

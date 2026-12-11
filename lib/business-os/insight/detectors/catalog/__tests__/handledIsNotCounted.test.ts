/**
 * What the owner has visibly handled is not counted again (OD-6, 2026-12-10;
 * Advisor Freshness F-2a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE REPORT
 *
 * The owner moved a lead to "active" and the advisor's "12 Leads with No Next
 * Steps" stayed at 12. The owner's rule: when an issue raised a card and the
 * owner fixed it, it must not alert them again. One file per rule would hide
 * that these five changes are one decision, so they are pinned together:
 *
 *   conv_no_next_step      OD-1  a client-stage contact is not counted
 *   crm_cold_leads         FU-2  a lead with a next step is not cold
 *   conv_pipeline_stuck    FU-3  a contact with a next step is not stuck
 *   conv_followup_overdue  OD-8  a task on a lost / archived contact is not
 *                                counted; on an active client it still is
 *   sales_stalled          OD-9, OD-10, OD-11  the shared "answered", closed
 *                                stages, and the 14-day window
 *
 * Each case also proves the detector STILL FIRES when nothing was handled: a
 * narrowing that silenced a detector would pass every "excluded" assertion.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

/* `crm_cold_leads` reads its own two queries through BizQL directly. */
const runBusinessQuery = jest.fn();
jest.mock('@/lib/business-os/bizql', () => ({
  runBusinessQuery: (...args: unknown[]) => runBusinessQuery(...args),
}));

jest.mock('../../detectorQuery');

import * as detectorQuery from '../../detectorQuery';
import { ConvNoNextStepDetector } from '../ConvNoNextStepDetector';
import { CrmColdLeadsDetector } from '../CrmColdLeadsDetector';
import { ConvPipelineStuckDetector } from '../ConvPipelineStuckDetector';
import { ConvFollowupOverdueDetector } from '../ConvFollowupOverdueDetector';
import { SalesStalledDetector } from '../SalesStalledDetector';
import { DETECTOR_DEFINITION_VERSIONS, DEFINITION_VERSION_KEY } from '../../definitionVersions';
import type { BaseDetector } from '../BaseDetector';

const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');
const { __reset, __setRows } = stub;

const USER = '11111111-1111-4111-8111-111111111111';
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const daysAhead = (n: number) => new Date(Date.now() + n * DAY).toISOString();

const STAGES = [
  { stage_key: 'inquiry', stage_type: 'lead' },
  { stage_key: 'consult', stage_type: 'prospect' },
  { stage_key: 'active', stage_type: 'client' },
  { stage_key: 'former', stage_type: 'past_client' },
  { stage_key: 'gone', stage_type: 'lost' },
  { stage_key: 'shelved', stage_type: 'archived' },
];

/** A Supabase double for the few reads still made on the client (stage keys by type). */
function supabaseFor(stageTypes: Record<string, string>) {
  return {
    from() {
      let rows = Object.entries(stageTypes).map(([stage_key, stage_type]) => ({ stage_key, stage_type }));
      const c: Record<string, unknown> = {
        then: (resolve: (v: { data: unknown; error: null }) => unknown) => resolve({ data: rows, error: null }),
      };
      for (const m of ['select', 'eq', 'order', 'limit', 'not', 'gte', 'lte']) c[m] = () => c;
      c.in = (column: string, values: string[]) => {
        if (column === 'stage_type') rows = rows.filter(r => values.includes(r.stage_type));
        return c;
      };
      return c;
    },
  };
}

/** No cooldown, and no money figure: these tests are about who is counted. */
function prepare<T extends BaseDetector>(detector: T): T {
  const d = detector as unknown as Record<string, unknown>;
  d.isOnCooldown = async () => false;
  d.resolveAverageDealValue = async () => null;
  d.resolveLeadConversionRate = async () => null;
  return detector;
}

const STAGE_TYPES = Object.fromEntries(STAGES.map(s => [s.stage_key, s.stage_type]));

beforeEach(() => {
  __reset();
  runBusinessQuery.mockReset();
  __setRows('pipeline_stages', STAGES);
  __setRows('bookings', []);
  __setRows('tasks', []);
  __setRows('activities', []);
  __setRows('services', []);
});

const contact = (id: string, stage: string, over: Record<string, unknown> = {}) => ({
  id,
  first_name: id,
  last_name: null,
  email: `${id}@example.com`,
  stage,
  created_at: daysAgo(30),
  updated_at: daysAgo(30),
  stage_entered_at: daysAgo(30),
  ...over,
});

const futureBooking = (contact_id: string) => ({ contact_id, status: 'confirmed', start_time: daysAhead(3) });
const openTask = (contact_id: string) => ({ contact_id, status: 'pending' });

// ─────────────────────────────────────────────────────────────────────────────

describe('conv_no_next_step (OD-1)', () => {
  const run = () => prepare(new ConvNoNextStepDetector({} as never)).evaluate(USER);

  it('still counts leads and prospects with nothing planned', async () => {
    __setRows('contacts', [contact('a', 'inquiry'), contact('b', 'consult'), contact('c', 'inquiry')]);
    const result = await run();
    expect(result?.affectedEntityIds?.sort()).toEqual(['a', 'b', 'c']);
  });

  it('no longer counts a contact the owner moved to a client stage', async () => {
    __setRows('contacts', [
      contact('a', 'inquiry'),
      contact('b', 'consult'),
      contact('c', 'inquiry'),
      contact('won', 'active'),
    ]);
    const result = await run();
    expect(result?.affectedEntityIds).not.toContain('won');
    expect(result?.affectedCount).toBe(3);
  });

  it('still excludes terminal stages, and anyone with a next step', async () => {
    __setRows('contacts', [
      contact('a', 'inquiry'),
      contact('b', 'consult'),
      contact('c', 'inquiry'),
      contact('former', 'former'),
      contact('booked', 'inquiry'),
      contact('tasked', 'inquiry'),
    ]);
    __setRows('bookings', [futureBooking('booked')]);
    __setRows('tasks', [openTask('tasked')]);
    const result = await run();
    expect(result?.affectedEntityIds?.sort()).toEqual(['a', 'b', 'c']);
  });

  it('stamps its definition version on the finding', async () => {
    __setRows('contacts', [contact('a', 'inquiry'), contact('b', 'consult'), contact('c', 'inquiry')]);
    const result = await run();
    expect(result?.processParameters?.[DEFINITION_VERSION_KEY]).toBe(DETECTOR_DEFINITION_VERSIONS.conv_no_next_step);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('crm_cold_leads (FU-2)', () => {
  const leads = [contact('quiet', 'inquiry'), contact('booked', 'inquiry'), contact('tasked', 'consult')];

  beforeEach(() => {
    runBusinessQuery.mockImplementation(async (q: { entity: string }) => ({
      op: 'find',
      entity: q.entity,
      rows: q.entity === 'contacts' ? leads : [],
    }));
  });

  const run = () => prepare(new CrmColdLeadsDetector({} as never)).evaluate(USER);

  it('still reports a quiet lead with nothing planned', async () => {
    const result = await run();
    expect(result?.affectedEntityIds).toContain('quiet');
  });

  it('does not report a lead with a future booking or an open task', async () => {
    __setRows('bookings', [futureBooking('booked')]);
    __setRows('tasks', [openTask('tasked')]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['quiet']);
  });

  it('a cancelled or past booking is not a next step', async () => {
    __setRows('bookings', [
      { contact_id: 'booked', status: 'cancelled', start_time: daysAhead(3) },
      { contact_id: 'tasked', status: 'confirmed', start_time: daysAgo(3) },
    ]);
    const result = await run();
    expect(result?.affectedEntityIds?.sort()).toEqual(['booked', 'quiet', 'tasked']);
  });

  it('a completed task is not a next step', async () => {
    __setRows('tasks', [{ contact_id: 'tasked', status: 'completed' }]);
    const result = await run();
    expect(result?.affectedEntityIds).toContain('tasked');
  });

  it('goes quiet when every quiet lead has a next step', async () => {
    __setRows('bookings', [futureBooking('quiet'), futureBooking('booked')]);
    __setRows('tasks', [openTask('tasked')]);
    expect(await run()).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('conv_pipeline_stuck (FU-3)', () => {
  const run = () =>
    prepare(new ConvPipelineStuckDetector(supabaseFor(STAGE_TYPES) as never)).evaluate(USER);

  beforeEach(() => {
    __setRows('contacts', [
      contact('stuck', 'consult'),
      contact('booked', 'consult'),
      contact('tasked', 'inquiry'),
      contact('won', 'active'),
    ]);
  });

  it('still reports a contact parked in a stage with nothing planned', async () => {
    const result = await run();
    expect(result?.affectedEntityIds?.sort()).toEqual(['booked', 'stuck', 'tasked']);
  });

  it('does not report a contact with a future booking or an open task', async () => {
    __setRows('bookings', [futureBooking('booked')]);
    __setRows('tasks', [openTask('tasked')]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['stuck']);
  });

  it('still excludes clients, as it always has', async () => {
    const result = await run();
    expect(result?.affectedEntityIds).not.toContain('won');
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('conv_followup_overdue (OD-8)', () => {
  const run = () => prepare(new ConvFollowupOverdueDetector({} as never)).evaluate(USER);
  const task = (id: string, contact_id: string | null) => ({
    id,
    title: `Follow up ${id}`,
    due_date: daysAgo(2),
    contact_id,
    priority: null,
    created_at: daysAgo(10),
    status: 'pending',
  });

  beforeEach(() => {
    __setRows('contacts', [
      contact('lead', 'inquiry'),
      contact('client', 'active'),
      contact('former', 'former'),
      contact('lost', 'gone'),
      contact('shelved', 'shelved'),
    ]);
    __setRows('tasks', [
      task('t-lead', 'lead'),
      task('t-client', 'client'),
      task('t-former', 'former'),
      task('t-lost', 'lost'),
      task('t-shelved', 'shelved'),
      task('t-none', null),
    ]);
  });

  it('drops tasks on lost and archived contacts only', async () => {
    const result = await run();
    expect(result?.affectedEntityIds?.sort()).toEqual(['t-client', 't-former', 't-lead', 't-none']);
  });

  it('a task on an active client still counts: the task is not done', async () => {
    const result = await run();
    expect(result?.affectedEntityIds).toContain('t-client');
  });

  it('goes quiet when only closed contacts have overdue tasks', async () => {
    __setRows('tasks', [task('t-lost', 'lost'), task('t-shelved', 'shelved')]);
    expect(await run()).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('sales_stalled (OD-9, OD-10, OD-11)', () => {
  const run = () => prepare(new SalesStalledDetector({} as never)).evaluate(USER);
  const enquiry = (id: string, stage = 'inquiry', ageDays = 5) =>
    contact(id, stage, { source: 'website_form', created_at: daysAgo(ageDays) });

  it('still reports an enquiry nobody answered', async () => {
    __setRows('contacts', [enquiry('waiting')]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['waiting']);
  });

  it('a call, an email or a quote after they wrote answers it', async () => {
    __setRows('contacts', [enquiry('called'), enquiry('emailed'), enquiry('quoted'), enquiry('waiting')]);
    __setRows('activities', [
      { contact_id: 'called', activity_type: 'call', activity_date: daysAgo(4) },
      { contact_id: 'emailed', activity_type: 'email', activity_date: daysAgo(4) },
      { contact_id: 'quoted', activity_type: 'proposal_sent', activity_date: daysAgo(4) },
    ]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['waiting']);
  });

  it('an arrival row never answers it', async () => {
    __setRows('contacts', [enquiry('alerted')]);
    __setRows('activities', [
      { contact_id: 'alerted', activity_type: 'enquiry_received', activity_date: daysAgo(5) },
      { contact_id: 'alerted', activity_type: 'lead_alert_sent', activity_date: daysAgo(5) },
      { contact_id: 'alerted', activity_type: 'contact_created', activity_date: daysAgo(5) },
    ]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['alerted']);
  });

  it('a person moved to a client, lost or archived stage is not waiting; a past client is', async () => {
    __setRows('contacts', [
      enquiry('won', 'active'),
      enquiry('lost', 'gone'),
      enquiry('shelved', 'shelved'),
      enquiry('former', 'former'),
    ]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['former']);
  });

  it('older than fourteen days it has aged out, as on Needs-you', async () => {
    __setRows('contacts', [enquiry('old', 'inquiry', 20), enquiry('waiting')]);
    const result = await run();
    expect(result?.affectedEntityIds).toEqual(['waiting']);
  });

  it('younger than 48 hours it is not stalled yet', async () => {
    __setRows('contacts', [enquiry('fresh', 'inquiry', 1)]);
    expect(await run()).toBeNull();
  });
});

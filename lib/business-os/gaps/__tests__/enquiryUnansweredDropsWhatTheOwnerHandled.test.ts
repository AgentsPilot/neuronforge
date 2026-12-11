/**
 * The Needs-you row "somebody wrote in and nobody replied" leaves once the
 * owner has handled the person (OD-6, OD-9, OD-10, 2026-12-10).
 *
 * BEFORE: only a booking link (or its chase) or a booking cleared the row. An
 * owner who rang the person, emailed them or sent a quote still saw them as
 * waiting, and a person moved to a client stage stayed on the card.
 *
 * AFTER: an email, a call, a meeting or a quote after they wrote clears it, as
 * does moving them to a client, lost or archived stage. An arrival row never
 * clears it. A past client who wrote in is still somebody to answer.
 *
 * Supabase is a table-driven double; no test here reaches the network.
 */

type Rows = Array<Record<string, unknown>>;
const tables: Record<string, Rows> = {};
const asked: Array<{ table: string; inTypes?: unknown }> = [];
const failing = new Set<string>();
const mockWarn = jest.fn();

function chain(table: string) {
  let rows = tables[table] ?? [];
  const entry: { table: string; inTypes?: unknown } = { table };
  asked.push(entry);
  const c: Record<string, unknown> = {
    then: (resolve: (v: { data: Rows | null; error: { message: string } | null }) => unknown) =>
      resolve(failing.has(table) ? { data: null, error: { message: 'timeout' } } : { data: rows, error: null }),
  };
  for (const m of ['select', 'eq', 'or', 'gte', 'lt', 'lte', 'order', 'limit', 'not', 'neq', 'is']) {
    c[m] = () => c;
  }
  c.in = (column: string, values: unknown[]) => {
    if (column === 'activity_type') entry.inTypes = values;
    if (column === 'stage_type') rows = rows.filter(r => values.includes(r.stage_type));
    if (column === 'contact_id') rows = rows.filter(r => values.includes(r.contact_id));
    return c;
  };
  return c;
}

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: { from: (t: string) => chain(t) } }));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: mockWarn, info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import { GAP_DEFINITIONS } from '../definitions';
import { ENQUIRY_ARRIVAL_ACTIVITIES } from '@/lib/business-os/leads/enquiryAnswered';

const USER = '08456106-aa50-4810-b12c-7ca84102da31';
const NOW = new Date('2026-12-10T10:00:00.000Z');
const ARRIVED = '2026-12-05T09:00:00.000Z';
const LATER = '2026-12-06T09:00:00.000Z';

const gap = GAP_DEFINITIONS.find(g => g.id === 'enquiry_unanswered')!;

function person(id: string, stage = 'inquiry') {
  return { id, first_name: id, last_name: null, email: `${id}@example.com`, source: 'website_form', stage, created_at: ARRIVED };
}

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  asked.length = 0;
  failing.clear();
  mockWarn.mockClear();
  tables.crm_pipeline_stages = [
    { stage_key: 'inquiry', stage_type: 'lead' },
    { stage_key: 'active', stage_type: 'client' },
    { stage_key: 'gone', stage_type: 'lost' },
    { stage_key: 'shelved', stage_type: 'archived' },
    { stage_key: 'former', stage_type: 'past_client' },
  ];
  tables.crm_activities = [];
  tables.scheduling_bookings = [];
});

const ids = async () => (await gap.find(USER, NOW)).map(i => i.contactId).sort();

describe('enquiry_unanswered', () => {
  it('still shows somebody nobody has answered', async () => {
    tables.crm_contacts = [person('waiting')];
    expect(await ids()).toEqual(['waiting']);
  });

  it('clears on a call, an email or a quote after they wrote (OD-9)', async () => {
    tables.crm_contacts = [person('called'), person('emailed'), person('quoted'), person('waiting')];
    tables.crm_activities = [
      { contact_id: 'called', activity_type: 'call', activity_date: LATER },
      { contact_id: 'emailed', activity_type: 'email', activity_date: LATER },
      { contact_id: 'quoted', activity_type: 'proposal_sent', activity_date: LATER },
    ];
    expect(await ids()).toEqual(['waiting']);
  });

  it('still clears on a booking link or a booking, as before', async () => {
    tables.crm_contacts = [person('linked'), person('booked'), person('waiting')];
    tables.crm_activities = [{ contact_id: 'linked', activity_type: 'booking_link_sent', activity_date: LATER }];
    tables.scheduling_bookings = [{ contact_id: 'booked' }];
    expect(await ids()).toEqual(['waiting']);
  });

  it('asks only for answer types, so an arrival row can never clear it', async () => {
    tables.crm_contacts = [person('waiting')];
    await gap.find(USER, NOW);
    const read = asked.find(a => a.table === 'crm_activities');
    expect(read?.inTypes).toEqual(expect.arrayContaining(['call', 'email', 'proposal_sent', 'booking_link_sent']));
    for (const arrival of ENQUIRY_ARRIVAL_ACTIVITIES) expect(read?.inTypes).not.toContain(arrival);
  });

  it('drops a person moved to a client, lost or archived stage; keeps a past client (OD-10)', async () => {
    tables.crm_contacts = [
      person('won', 'active'),
      person('lost', 'gone'),
      person('shelved', 'shelved'),
      person('former', 'former'),
      person('waiting'),
    ];
    expect(await ids()).toEqual(['former', 'waiting']);
  });

  it('an unreadable answers read is logged and clears nobody (SA F-2a comment 3)', async () => {
    tables.crm_contacts = [person('called')];
    tables.crm_activities = [{ contact_id: 'called', activity_type: 'call', activity_date: LATER }];
    failing.add('crm_activities');
    expect(await ids()).toEqual(['called']);
    expect(mockWarn).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }), expect.stringMatching(/enquiry answers/));
  });

  it('an unreadable stage list drops nobody', async () => {
    tables.crm_contacts = [person('won', 'active')];
    tables.crm_pipeline_stages = [];
    expect(await ids()).toEqual(['won']);
  });
});

/**
 * `CRMActivityRepository.claimLeadAlert` and `CRMContactRepository.findIdsByEmail`
 * (Learning Loop Phase A, slice 3; CLAUDE.md asks for a unit test per new
 * repository method).
 *
 * The claim is select-then-insert on `crm_activities` (no unique index; SA
 * ruling W-Q7). Pinned: it is user-scoped, it asks about every contact row of
 * the person, an existing claim means no insert, a failed read means "could not
 * tell" (an error, never a fresh claim), and the insert is written from an
 * allow-list with the caller's `user_id`.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CRMActivityRepository,
  LEAD_ALERT_SENT_ACTIVITY,
} from '@/lib/repositories/CRMActivityRepository';
import { CRMContactRepository } from '@/lib/repositories/CRMContactRepository';

interface Recorded {
  eqs: Array<[string, unknown]>;
  ins: Array<[string, unknown]>;
  ilikes: Array<[string, unknown]>;
  inserts: unknown[];
  tables: string[];
}

/**
 * A fake client. Reads resolve to `readResult`; an insert resolves through
 * `.select().single()` to `insertResult`.
 */
function fakeClient(readResult: { data?: unknown; error?: unknown }, insertResult?: { data?: unknown; error?: unknown }) {
  const rec: Recorded = { eqs: [], ins: [], ilikes: [], inserts: [], tables: [] };
  let inserting = false;

  /* `any` (CLAUDE.md rule 6): self-referential builder, as in the sibling suites. */
  const builder: any = {
    select: jest.fn(() => builder),
    eq: jest.fn((c: string, v: unknown) => {
      rec.eqs.push([c, v]);
      return builder;
    }),
    in: jest.fn((c: string, v: unknown) => {
      rec.ins.push([c, v]);
      return builder;
    }),
    ilike: jest.fn((c: string, v: unknown) => {
      rec.ilikes.push([c, v]);
      return builder;
    }),
    order: jest.fn(() => builder),
    limit: jest.fn(() => builder),
    insert: jest.fn((row: unknown) => {
      inserting = true;
      rec.inserts.push(row);
      return builder;
    }),
    single: jest.fn(() =>
      Promise.resolve({ data: insertResult?.data ?? null, error: insertResult?.error ?? null })
    ),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(
        inserting
          ? { data: insertResult?.data ?? null, error: insertResult?.error ?? null }
          : { data: readResult.data ?? null, error: readResult.error ?? null }
      ).then(res, rej),
  };

  const client = {
    from: jest.fn((table: string) => {
      rec.tables.push(table);
      return builder;
    }),
  } as unknown as SupabaseClient;

  return { client, rec, builder };
}

const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';
const OTHER_ROW = '33333333-3333-4333-8333-333333333333';

describe('CRMActivityRepository.claimLeadAlert', () => {
  it('claims when no alert exists for any row of the person, user-scoped', async () => {
    const { client, rec } = fakeClient(
      { data: [] },
      { data: { id: 'act-1', user_id: USER, contact_id: CONTACT } }
    );

    const { data, error } = await new CRMActivityRepository(client).claimLeadAlert({
      userId: USER,
      contactId: CONTACT,
      personContactIds: [OTHER_ROW, CONTACT],
      channel: 'email',
      locale: 'he',
    });

    expect(error).toBeNull();
    expect(data).toEqual({ claimed: true, activityId: 'act-1' });
    expect(rec.tables.every(t => t === 'crm_activities')).toBe(true);
    expect(rec.eqs).toContainEqual(['user_id', USER]);
    expect(rec.eqs).toContainEqual(['activity_type', LEAD_ALERT_SENT_ACTIVITY]);
    /* Every row of the person, de-duplicated, the claimed row included. */
    const asked = rec.ins.find(([c]) => c === 'contact_id')?.[1] as string[];
    expect([...asked].sort()).toEqual([CONTACT, OTHER_ROW].sort());

    expect(rec.inserts).toHaveLength(1);
    const row = rec.inserts[0] as Record<string, unknown>;
    expect(row).toMatchObject({
      user_id: USER,
      contact_id: CONTACT,
      activity_type: LEAD_ALERT_SENT_ACTIVITY,
      auto_logged: true,
      source_entity_id: CONTACT,
    });
    /* The sentence is the owner's, in the business language, never client copy. */
    expect(String(row.title).length).toBeGreaterThan(0);
    expect(JSON.parse(String(row.description))).toEqual({ kind: LEAD_ALERT_SENT_ACTIVITY, channel: 'email' });
  });

  it('does not claim again when the person already has one, and returns that row', async () => {
    const { client, rec } = fakeClient({ data: [{ id: 'earlier' }] });

    const { data, error } = await new CRMActivityRepository(client).claimLeadAlert({
      userId: USER,
      contactId: CONTACT,
      channel: 'email',
    });

    expect(error).toBeNull();
    expect(data).toEqual({ claimed: false, activityId: 'earlier' });
    expect(rec.inserts).toHaveLength(0);
  });

  it('a failed read is "could not tell": an error, and nothing is written', async () => {
    const { client, rec } = fakeClient({ error: new Error('db down') });

    const { data, error } = await new CRMActivityRepository(client).claimLeadAlert({
      userId: USER,
      contactId: CONTACT,
      channel: 'website',
    });

    expect(data).toBeNull();
    expect(error).toBeInstanceOf(Error);
    expect(rec.inserts).toHaveLength(0);
  });

  it('a failed insert is an error, not a claim', async () => {
    const { client } = fakeClient({ data: [] }, { error: new Error('insert refused') });

    const { data, error } = await new CRMActivityRepository(client).claimLeadAlert({
      userId: USER,
      contactId: CONTACT,
      channel: 'email',
    });

    expect(data).toBeNull();
    expect(error).toBeInstanceOf(Error);
  });
});

describe('CRMContactRepository.findIdsByEmail', () => {
  it('returns every id for the address, scoped to the owner, case-insensitive', async () => {
    const { client, rec } = fakeClient({ data: [{ id: OTHER_ROW }, { id: CONTACT }] });

    const { data, error } = await new CRMContactRepository(client).findIdsByEmail('Dana@Example.com', USER);

    expect(error).toBeNull();
    expect(data).toEqual([OTHER_ROW, CONTACT]);
    expect(rec.tables).toEqual(['crm_contacts']);
    expect(rec.eqs).toContainEqual(['user_id', USER]);
    expect(rec.ilikes[0][0]).toBe('email');
  });

  it('no match is an empty list, not an error', async () => {
    const { client } = fakeClient({ data: [] });
    const { data, error } = await new CRMContactRepository(client).findIdsByEmail('x@y.z', USER);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('a failed read is an error', async () => {
    const { client } = fakeClient({ error: new Error('db down') });
    const { data, error } = await new CRMContactRepository(client).findIdsByEmail('x@y.z', USER);
    expect(data).toBeNull();
    expect(error).toBeInstanceOf(Error);
  });
});

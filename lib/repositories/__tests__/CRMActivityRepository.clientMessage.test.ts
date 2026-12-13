/**
 * `CRMActivityRepository.create` and the additive `client_message` column
 * (20261158, ClickUp 1gaepaw148e).
 *
 * Pinned: the column is written when supplied; if the code runs ahead of the
 * migration, the one "column not found" error retries once without it so the
 * activity (and the owner's card) is not lost; any other error still fails.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import type { SupabaseClient } from '@supabase/supabase-js';
import { CRMActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { isMissingColumnError } from '@/lib/repositories/supabaseErrorCodes';

type Result = { data: unknown; error: unknown };

/** A fake client whose successive inserts resolve to `results`, in order. */
function fakeClient(results: Result[]) {
  const inserts: Array<Record<string, unknown>> = [];
  let call = 0;
  /* `any` (CLAUDE.md rule 6): self-referential builder, as in the sibling suites. */
  const builder: any = {
    insert: jest.fn((row: Record<string, unknown>) => {
      inserts.push(row);
      return builder;
    }),
    select: jest.fn(() => builder),
    single: jest.fn(() => Promise.resolve(results[Math.min(call++, results.length - 1)])),
  };
  const client = { from: jest.fn(() => builder) } as unknown as SupabaseClient;
  return { client, inserts };
}

const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';
const BASE = { user_id: USER, contact_id: CONTACT, activity_type: 'reply_needs_owner', title: 'Tuesday' };
const MISSING = {
  code: 'PGRST204',
  message: "Could not find the 'client_message' column of 'crm_activities' in the schema cache",
};

describe('CRMActivityRepository.create with client_message', () => {
  it('writes client_message when supplied', async () => {
    const { client, inserts } = fakeClient([{ data: { id: 'a1' }, error: null }]);
    const { data, error } = await new CRMActivityRepository(client).create({
      ...BASE,
      client_message: 'Can we move it?',
    });
    expect(error).toBeNull();
    expect(data).toEqual({ id: 'a1' });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].client_message).toBe('Can we move it?');
  });

  it('retries once without it when the column does not exist yet', async () => {
    const { client, inserts } = fakeClient([
      { data: null, error: MISSING },
      { data: { id: 'a2' }, error: null },
    ]);
    const { data, error } = await new CRMActivityRepository(client).create({
      ...BASE,
      client_message: 'Can we move it?',
    });
    expect(error).toBeNull();
    expect(data).toEqual({ id: 'a2' });
    expect(inserts).toHaveLength(2);
    expect('client_message' in inserts[1]).toBe(false);
    expect(inserts[1].title).toBe('Tuesday');
  });

  it('does not retry on any other error', async () => {
    const { client, inserts } = fakeClient([
      { data: null, error: { code: '23503', message: 'violates foreign key constraint' } },
    ]);
    const { data, error } = await new CRMActivityRepository(client).create({
      ...BASE,
      client_message: 'Can we move it?',
    });
    expect(data).toBeNull();
    expect(error).toBeTruthy();
    expect(inserts).toHaveLength(1);
  });

  it('does not retry a missing-column error when no message was sent', async () => {
    const { client, inserts } = fakeClient([{ data: null, error: MISSING }]);
    const { error } = await new CRMActivityRepository(client).create(BASE);
    expect(error).toBeTruthy();
    expect(inserts).toHaveLength(1);
  });
});

describe('isMissingColumnError', () => {
  it('matches only the named column, on the two missing-column codes', () => {
    expect(isMissingColumnError(MISSING, 'client_message')).toBe(true);
    expect(isMissingColumnError({ code: '42703', message: 'column "client_message" does not exist' }, 'client_message')).toBe(true);
    expect(isMissingColumnError(MISSING, 'draft_body')).toBe(false);
    expect(isMissingColumnError({ code: '42P01', message: 'client_message' }, 'client_message')).toBe(false);
    expect(isMissingColumnError(null, 'client_message')).toBe(false);
  });
});

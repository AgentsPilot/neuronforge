/**
 * `ClientSendDecisionRepository` (Learning Loop Phase A slice 5a, migration
 * 20261145). One test per method, through an injected client, plus the
 * tenant-isolation invariants: every query names the caller's `userId`, the
 * RPC receives every parameter by name (nothing a caller adds reaches the row),
 * and a failure is returned, never thrown.
 */

import { ClientSendDecisionRepository } from '../ClientSendDecisionRepository';
import type { ClaimClientSendInput } from '../types';

type Call = { method: string; args: unknown[] };

function client(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'update', 'eq', 'in', 'is', 'maybeSingle']) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
  const rpc = jest.fn(async () => result);
  return { calls, supabase: { ...chain, rpc } as never, rpc };
}

const USER = '22222222-2222-4222-8222-222222222222';

const input: ClaimClientSendInput = {
  userId: USER,
  jobId: 'invoice_chase',
  entityType: 'invoice',
  entityId: 'inv-1',
  contactId: null,
  sender: 'chaser:chase_invoices',
  decision: 'pass',
  reasons: [],
  inputs: { amount: 500, currency: 'ILS' },
  origin: { queue: 'payment_reminders', rowId: 'r-1' },
  message: null,
  minInterval: '40 hours',
  holdDays: null,
};

describe('claim', () => {
  it('calls claim_client_send with every parameter named, and maps the row', async () => {
    const c = client({
      data: [{ result_id: 'd-1', result_decision: 'pass', claimed: true, conflict_id: null, conflict_sender: null }],
      error: null,
    });
    const result = await new ClientSendDecisionRepository(c.supabase).claim(input);
    expect(c.rpc).toHaveBeenCalledWith('claim_client_send', {
      p_user_id: USER,
      p_job_id: 'invoice_chase',
      p_entity_type: 'invoice',
      p_entity_id: 'inv-1',
      p_contact_id: null,
      p_sender: 'chaser:chase_invoices',
      p_decision: 'pass',
      p_reasons: [],
      p_inputs: { amount: 500, currency: 'ILS' },
      p_origin: { queue: 'payment_reminders', rowId: 'r-1' },
      p_message: null,
      p_min_interval: '40 hours',
      p_hold_days: null,
    });
    expect(result).toEqual({
      data: { decisionId: 'd-1', decision: 'pass', claimed: true, conflictId: null, conflictSender: null },
      error: null,
    });
  });

  it('a duplicate comes back as a refuse row, claimed false, naming the conflict', async () => {
    const c = client({
      data: [{ result_id: 'd-2', result_decision: 'refuse', claimed: false, conflict_id: 'd-1', conflict_sender: 'owner' }],
      error: null,
    });
    const result = await new ClientSendDecisionRepository(c.supabase).claim(input);
    expect(result.data).toMatchObject({ decision: 'refuse', claimed: false, conflictId: 'd-1', conflictSender: 'owner' });
  });

  it('an extra field a caller sneaks in never reaches the RPC (allow-list)', async () => {
    const c = client({ data: [{ result_id: 'd-3', result_decision: 'pass', claimed: true }], error: null });
    await new ClientSendDecisionRepository(c.supabase).claim({ ...input, user_id: 'ATTACKER' } as never);
    const params = (c.rpc.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(params.p_user_id).toBe(USER);
    expect(Object.keys(params)).not.toContain('user_id');
  });

  it('returns the error, never throws, on an RPC failure or an empty answer', async () => {
    const failing = client({ data: null, error: new Error('boom') });
    expect((await new ClientSendDecisionRepository(failing.supabase).claim(input)).error).toBeInstanceOf(Error);
    const empty = client({ data: [], error: null });
    expect((await new ClientSendDecisionRepository(empty.supabase).claim(input)).data).toBeNull();
  });

  it('refuses to claim without the processed row\'s user', async () => {
    const c = client({ data: [], error: null });
    const result = await new ClientSendDecisionRepository(c.supabase).claim({ ...input, userId: '' });
    expect(result.error).toBeInstanceOf(Error);
    expect(c.rpc).not.toHaveBeenCalled();
  });
});

describe('markSendFailed', () => {
  it('sets send_failed_at on this user\'s pass or owner row, once', async () => {
    const c = client({ data: [{ id: 'd-1' }], error: null });
    const result = await new ClientSendDecisionRepository(c.supabase).markSendFailed('d-1', USER);
    expect(result).toEqual({ data: true, error: null });
    expect(c.calls).toContainEqual({ method: 'eq', args: ['user_id', USER] });
    expect(c.calls).toContainEqual({ method: 'in', args: ['decision', ['pass', 'owner']] });
    expect(c.calls).toContainEqual({ method: 'is', args: ['send_failed_at', null] });
  });

  it('a foreign or unknown id updates nothing and says so', async () => {
    const c = client({ data: [], error: null });
    expect((await new ClientSendDecisionRepository(c.supabase).markSendFailed('d-x', USER)).data).toBe(false);
  });
});

describe('supersedeLiveHolds', () => {
  it('closes only this user\'s live holds for the job and entity', async () => {
    const c = client({ data: [{ id: 'd-4' }], error: null });
    const result = await new ClientSendDecisionRepository(c.supabase).supersedeLiveHolds({ userId: USER, jobId: 'invoice_chase', entityId: 'inv-1' });
    expect(result.data).toBe(1);
    expect(c.calls).toContainEqual({ method: 'eq', args: ['user_id', USER] });
    expect(c.calls).toContainEqual({ method: 'eq', args: ['hold_status', 'held'] });
  });
});

describe('findById', () => {
  it('is user-scoped and returns null for a row that is not this user\'s', async () => {
    const c = client({ data: null, error: null });
    const result = await new ClientSendDecisionRepository(c.supabase).findById('d-1', USER);
    expect(result).toEqual({ data: null, error: null });
    expect(c.calls).toContainEqual({ method: 'eq', args: ['user_id', USER] });
  });
});

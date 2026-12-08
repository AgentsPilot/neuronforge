/**
 * `countRefusedBySendersSince` (Learning Loop Phase A slice 5b, task 5.11,
 * A2-R3): the visible "{count} skipped: someone else handles it", and what the
 * weekly "done for you" count leaves out. User-scoped, refusals only, and a
 * deferral (the gate could not tell) is not "someone else".
 */

import { ClientSendDecisionRepository } from '../ClientSendDecisionRepository';

type Call = { method: string; args: unknown[] };

function client(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'in', 'gte', 'order', 'range']) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
  return { calls, supabase: chain as never };
}

const USER = '77777777-7777-4777-8777-777777777777';
const SINCE = new Date('2026-12-01T00:00:00Z');

it('counts refusals per sender, user-scoped, leaving deferrals out', async () => {
  const c = client({
    data: [
      { sender: 'agent:rebook_quiet_clients', reasons: ['owned_by:owner'] },
      { sender: 'agent:rebook_quiet_clients', reasons: ['duplicate_within:client_rebook'] },
      { sender: 'agent:rebook_quiet_clients', reasons: ['resolver_unreadable'] },
      { sender: 'agent:follow_up_new_enquiries', reasons: ['owned_by:chaser:reply_to_enquiries'] },
      { sender: 'agent:follow_up_new_enquiries', reasons: ['gate_unavailable'] },
    ],
    error: null,
  });
  const result = await new ClientSendDecisionRepository(c.supabase).countRefusedBySendersSince(
    USER,
    ['agent:rebook_quiet_clients', 'agent:follow_up_new_enquiries'],
    SINCE
  );
  expect(result).toEqual({ data: { 'agent:rebook_quiet_clients': 2, 'agent:follow_up_new_enquiries': 1 }, error: null });
  expect(c.calls).toContainEqual({ method: 'eq', args: ['user_id', USER] });
  expect(c.calls).toContainEqual({ method: 'eq', args: ['decision', 'refuse'] });
  expect(c.calls).toContainEqual({ method: 'gte', args: ['created_at', SINCE.toISOString()] });
  // Paged at 1,000 (FF-1d); a short first page ends the read.
  expect(c.calls.filter((x) => x.method === 'range')).toEqual([{ method: 'range', args: [0, 999] }]);
});

it('no senders: no read', async () => {
  const c = client({ data: [], error: null });
  const result = await new ClientSendDecisionRepository(c.supabase).countRefusedBySendersSince(USER, [], SINCE);
  expect(result).toEqual({ data: {}, error: null });
  expect(c.calls).toHaveLength(0);
});

it('a failed read is returned, never thrown', async () => {
  const c = client({ data: null, error: new Error('down') });
  const result = await new ClientSendDecisionRepository(c.supabase).countRefusedBySendersSince(USER, ['agent:x'], SINCE);
  expect(result.data).toBeNull();
  expect(result.error).toBeInstanceOf(Error);
});

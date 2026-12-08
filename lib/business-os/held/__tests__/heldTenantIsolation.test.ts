/**
 * Another business can never view, approve or expire a held send
 * (Learning Loop Phase A slice 7, A2-R9; `tenant-isolation-guard`).
 *
 * The decision store runs as the service role, so RLS does not protect it.
 * What does:
 *   - every lifecycle method names the caller's `user_id` and the row's own
 *     state (release, revert, close, reject, brief, list, live holds);
 *   - the only unscoped call is the cron's expiry claim, which takes no user
 *     id at all and writes each reaction with the held row's OWN user;
 *   - the release route reads the decision with `findById(id, user.id)` before
 *     anything else (the 404 path is in the route's own test).
 *
 * A recording client stands in for Supabase: no test here reaches the network.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { readFileSync } from 'fs';
import { join } from 'path';
import { ClientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';

type Call = { method: string; args: unknown[] };

function recordingClient(result: { data: unknown; error: unknown } = { data: [{ id: 'd-1' }], error: null }) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'update', 'eq', 'in', 'is', 'gt', 'or', 'order', 'limit', 'maybeSingle']) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }
  chain.rpc = (...args: unknown[]) => {
    calls.push({ method: 'rpc', args });
    return Promise.resolve(result);
  };
  chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
  return { calls, supabase: chain as never };
}

const eqs = (calls: Call[]) => calls.filter(c => c.method === 'eq').map(c => c.args);

describe('every user-facing lifecycle method is scoped to the caller', () => {
  const cases: Array<[string, (repo: ClientSendDecisionRepository) => Promise<unknown>]> = [
    ['findById', repo => repo.findById('d-1', 'owner-a')],
    ['listForNeedsYou', repo => repo.listForNeedsYou('owner-a', new Date('2026-12-08T10:00:00.000Z'))],
    ['listLiveHolds', repo => repo.listLiveHolds('owner-a')],
    ['startRelease', repo => repo.startRelease('d-1', 'owner-a', false)],
    ['revertRelease', repo => repo.revertRelease('d-1', 'owner-a')],
    ['closeNotOpen', repo => repo.closeNotOpen('d-1', 'owner-a')],
    ['reject', repo => repo.reject('d-1', 'owner-a')],
    ['markBriefed', repo => repo.markBriefed('owner-a', ['d-1'])],
  ];

  it.each(cases)('%s names user_id', async (_name, call) => {
    const client = recordingClient();
    await call(new ClientSendDecisionRepository(client.supabase));
    expect(eqs(client.calls)).toContainEqual(['user_id', 'owner-a']);
  });

  it('a release and a reject move only a LIVE hold (conditional on held), so a foreign or settled row is untouched', async () => {
    for (const call of [
      (repo: ClientSendDecisionRepository) => repo.startRelease('d-1', 'owner-a', true),
      (repo: ClientSendDecisionRepository) => repo.reject('d-1', 'owner-a'),
    ]) {
      const client = recordingClient();
      await call(new ClientSendDecisionRepository(client.supabase));
      expect(eqs(client.calls)).toContainEqual(['hold_status', 'held']);
      expect(eqs(client.calls)).toContainEqual(['decision', 'hold']);
      expect(eqs(client.calls)).toContainEqual(['id', 'd-1']);
    }
  });

  it('a release refuses an item whose three days are over (D-4)', async () => {
    const client = recordingClient();
    const now = new Date('2026-12-08T10:00:00.000Z');
    await new ClientSendDecisionRepository(client.supabase).startRelease('d-1', 'owner-a', false, now);
    expect(client.calls).toContainEqual({ method: 'gt', args: ['expires_at', now.toISOString()] });
  });

  it('a call that moved nothing says so (the race is visible, never a silent success)', async () => {
    const client = recordingClient({ data: [], error: null });
    const moved = await new ClientSendDecisionRepository(client.supabase).startRelease('d-1', 'owner-b', false);
    expect(moved).toEqual({ data: false, error: null });
  });

  it('marking briefed touches only expired rows not yet briefed', async () => {
    const client = recordingClient();
    await new ClientSendDecisionRepository(client.supabase).markBriefed('owner-a', ['d-1', 'd-2']);
    expect(eqs(client.calls)).toContainEqual(['hold_status', 'expired']);
    expect(client.calls).toContainEqual({ method: 'is', args: ['briefed_at', null] });
    expect(client.calls).toContainEqual({ method: 'in', args: ['id', ['d-1', 'd-2']] });
  });
});

describe('the one unscoped call is the expiry claim, and it takes no user id', () => {
  it('expireDue passes only the batch size', async () => {
    const client = recordingClient({ data: [], error: null });
    await new ClientSendDecisionRepository(client.supabase).expireDue(100);
    expect(client.calls).toEqual([{ method: 'rpc', args: ['expire_held_sends', { p_batch: 100 }] }]);
  });

  it('the RPC writes each reaction with the held row\'s own user (20261149)', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase', 'migrations', '20261149_expire_held_sends.sql'), 'utf8');
    expect(sql).not.toMatch(/p_user_id/);
    expect(sql.replace(/\s+/g, ' ')).toContain('SELECT e.user_id, ');
  });
});

describe('the release route checks ownership first (A2-R9)', () => {
  const route = readFileSync(join(process.cwd(), 'app', 'api', 'business-os', 'held-sends', '[id]', 'route.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  it('reads the decision with the signed-in user before any write or send', () => {
    const read = route.indexOf('clientSendDecisionRepository.findById(decisionId, user.id)');
    expect(read).toBeGreaterThan(route.indexOf('await getUser()'));
    for (const effect of ['.reject(', '.startRelease(', 'sendHeldAsOwner(', 'recordNeedsYouReaction(']) {
      const at = route.indexOf(effect, read);
      expect([effect, at > read]).toEqual([effect, true]);
    }
    expect(route).toMatch(/if \(!decision \|\| decision\.decision !== 'hold'\) \{\s*return refused\(404, 'access_denied'/);
  });

  it('takes the user id from the session only, never the body', () => {
    expect(route).toMatch(/\.strict\(\)/);
    expect(route).not.toMatch(/body\.user_?[iI]d|userId:\s*parsed/);
  });
});

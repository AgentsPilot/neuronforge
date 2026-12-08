/**
 * Expiry happens once (Learning Loop Phase A slice 7, A2-R6, D-4; SA R-4;
 * `durable-queue-drain`).
 *
 * The claim is Postgres (`expire_held_sends`, 20261149): `FOR UPDATE SKIP
 * LOCKED`, the status re-test, and ON CONFLICT against the one-reaction index.
 * Its text is pinned by the migration's own test. Here the cron step is driven
 * against a store that behaves as the RPC does:
 *
 *   - a due hold expires once, nothing is sent, one audit line;
 *   - a second run expires nothing and audits nothing (no second reaction);
 *   - two overlapping runs never take the same hold (SKIP LOCKED modelled);
 *   - a release that won first is never expired, and an expiry that won first
 *     makes the release lose (the conditional update, R-4);
 *   - the step batches, stops at its time budget, and never throws.
 *
 * No test here reaches the network (G8).
 */

const expireDue = jest.fn();
const auditLog = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: { expireDue: (...a: unknown[]) => expireDue(...a) },
}));
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: (...a: unknown[]) => auditLog(...a) }) },
}));

import { expireHeldSends, EXPIRY_BATCH, EXPIRY_MAX_BATCHES } from '../expireHeldSends';
import type { Logger } from '@/lib/logger';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn() } as unknown as Logger;

/** A store that behaves as the RPC does: SKIP LOCKED claims, a status re-test, one reaction per decision. */
function heldStore(rows: Array<{ id: string; userId: string; expiresAt: number }>) {
  const state = new Map(rows.map(row => [row.id, { ...row, status: 'held' as string }]));
  const reactions = new Map<string, number>();
  const locked = new Set<string>();
  const now = () => Date.parse('2026-12-10T00:00:00.000Z');

  /** Claim, expire and react, in one step, as one transaction would. */
  const claim = (batch: number) => {
    const due = [...state.values()]
      .filter(row => row.status === 'held' && row.expiresAt <= now() && !locked.has(row.id))
      .slice(0, batch);
    for (const row of due) locked.add(row.id);
    return due;
  };
  const commit = (due: ReturnType<typeof claim>) => {
    const expired = due.filter(row => row.status === 'held');
    for (const row of expired) {
      row.status = 'expired';
      /* ON CONFLICT DO NOTHING against the one-reaction-per-decision index. */
      if (!reactions.has(row.id)) reactions.set(row.id, 1);
      locked.delete(row.id);
    }
    return expired.map(row => ({
      id: row.id,
      userId: row.userId,
      jobId: 'invoice_chase',
      entityType: 'invoice',
      entityId: `inv-${row.id}`,
      sender: 'chaser:chase_invoices',
    }));
  };
  /** The owner's release: conditional on held, as `startRelease` is. */
  const release = (id: string) => {
    const row = state.get(id);
    if (!row || row.status !== 'held' || locked.has(id)) return false;
    row.status = 'released';
    return true;
  };
  return { state, reactions, claim, commit, release };
}

beforeEach(() => {
  jest.clearAllMocks();
  auditLog.mockResolvedValue(undefined);
});

describe('one expiry, one reaction, nothing sent', () => {
  it('a due hold expires once; a second run adds nothing', async () => {
    const store = heldStore([{ id: 'd-1', userId: 'owner-a', expiresAt: Date.parse('2026-12-09T00:00:00.000Z') }]);
    expireDue.mockImplementation(async (batch: number) => ({ data: store.commit(store.claim(batch)), error: null }));

    const first = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });
    const second = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });

    expect(first.expired).toBe(1);
    expect(second.expired).toBe(0);
    expect(store.reactions.get('d-1')).toBe(1);
    expect(store.state.get('d-1')!.status).toBe('expired');
    /* One audit line, with the held row's own user, never a caller's. */
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BOS_HELD_SEND_EXPIRED', userId: 'owner-a', entityType: 'payment_invoice', entityId: 'inv-d-1' })
    );
  });

  it('a hold not yet due is left alone', async () => {
    const store = heldStore([{ id: 'd-1', userId: 'owner-a', expiresAt: Date.parse('2026-12-11T00:00:00.000Z') }]);
    expireDue.mockImplementation(async (batch: number) => ({ data: store.commit(store.claim(batch)), error: null }));

    const result = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });

    expect(result.expired).toBe(0);
    expect(store.state.get('d-1')!.status).toBe('held');
  });
});

describe('the race with the owner (R-4)', () => {
  it('two overlapping claims never take the same hold (SKIP LOCKED)', () => {
    const store = heldStore([
      { id: 'd-1', userId: 'owner-a', expiresAt: 0 },
      { id: 'd-2', userId: 'owner-b', expiresAt: 0 },
    ]);
    const a = store.claim(1);
    const b = store.claim(1);
    expect(a.map(r => r.id)).toEqual(['d-1']);
    expect(b.map(r => r.id)).toEqual(['d-2']);
  });

  it('a release that won first is never expired', () => {
    const store = heldStore([{ id: 'd-1', userId: 'owner-a', expiresAt: 0 }]);
    expect(store.release('d-1')).toBe(true);
    expect(store.commit(store.claim(10))).toEqual([]);
    expect(store.reactions.has('d-1')).toBe(false);
  });

  it('an expiry that won first makes the release lose', () => {
    const store = heldStore([{ id: 'd-1', userId: 'owner-a', expiresAt: 0 }]);
    store.commit(store.claim(10));
    expect(store.release('d-1')).toBe(false);
    expect(store.state.get('d-1')!.status).toBe('expired');
  });
});

describe('the cron step', () => {
  it('batches until the store is empty, and no further', async () => {
    const rows = Array.from({ length: EXPIRY_BATCH + 5 }, (_, i) => ({ id: `d-${i}`, userId: 'owner-a', expiresAt: 0 }));
    const store = heldStore(rows);
    expireDue.mockImplementation(async (batch: number) => ({ data: store.commit(store.claim(batch)), error: null }));

    const result = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });

    expect(result).toEqual({ expired: EXPIRY_BATCH + 5, batches: 2, failed: false });
  });

  it('never runs more than its batch limit in one run', async () => {
    expireDue.mockResolvedValue({
      data: Array.from({ length: EXPIRY_BATCH }, (_, i) => ({
        id: `d-${i}`, userId: 'u', jobId: 'invoice_chase', entityType: 'invoice', entityId: 'i', sender: 'chaser:chase_invoices',
      })),
      error: null,
    });
    const result = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });
    expect(result.batches).toBe(EXPIRY_MAX_BATCHES);
  });

  it('starts nothing once the time budget is spent', async () => {
    const result = await expireHeldSends({ deadlineMs: Date.now() - 1, logger });
    expect(result.batches).toBe(0);
    expect(expireDue).not.toHaveBeenCalled();
  });

  it('a failed claim is reported, not thrown, and nothing is audited', async () => {
    expireDue.mockResolvedValue({ data: null, error: new Error('function missing') });
    const result = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });
    expect(result).toEqual({ expired: 0, batches: 1, failed: true });
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('a failed audit write never stops the run (non-blocking)', async () => {
    auditLog.mockRejectedValue(new Error('audit down'));
    expireDue.mockResolvedValueOnce({
      data: [{ id: 'd-1', userId: 'u', jobId: 'quote_follow_up', entityType: 'proposal', entityId: 'p-1', sender: 'agent:follow_up_stalled_deals' }],
      error: null,
    });
    const result = await expireHeldSends({ deadlineMs: Date.now() + 10_000, logger });
    expect(result.expired).toBe(1);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ event: 'BOS_HELD_SEND_EXPIRED' }), 'Audit failed');
  });
});

describe('the cron runs it after the drain, inside the existing schedule', () => {
  const route = require('fs').readFileSync(
    require('path').join(process.cwd(), 'app', 'api', 'cron', 'lead-response', 'route.ts'),
    'utf8'
  ) as string;

  it('calls the expiry and the age-out after dispatchLeadResponses, with a deadline', () => {
    const drain = route.indexOf('await dispatchLeadResponses()');
    expect(route.indexOf('await expireHeldSends({ deadlineMs')).toBeGreaterThan(drain);
    expect(route.indexOf('await ageOutReplyWaits({')).toBeGreaterThan(route.indexOf('await expireHeldSends('));
  });

  it('adds no new cron (vercel.json does not name an expiry route)', () => {
    const vercel = require('fs').readFileSync(require('path').join(process.cwd(), 'vercel.json'), 'utf8') as string;
    expect(vercel).not.toMatch(/expire|held-sends/);
  });
});

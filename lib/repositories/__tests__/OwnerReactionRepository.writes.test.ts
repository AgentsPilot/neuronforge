/**
 * OwnerReactionRepository, slice 6 methods (Learning Loop Phase A, A1; SA
 * rulings R-1, R-5, W-Q10, SR-4): the reaction writer, the exposure writer and
 * the "Not now" read of the one reaction store.
 *
 * What is pinned here:
 *   - `recordReaction` inserts an allow-list with `user_id` from the caller's
 *     context (a payload's `user_id` never reaches the row), CHECKS the insert
 *     error, logs it exactly once with `{ err }`, returns it and never throws;
 *   - `recordExposures` is ONE batched upsert that skips duplicates on
 *     (user, gap, entity, day), writes `viewed` rows with no reaction, and
 *     writes nothing for an empty batch (W-Q10);
 *   - `listActiveHides` is user-scoped, reads only rows still hidden at `now`,
 *     pages with a total order, and returns an error instead of a partial list.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockLogger: Record<string, jest.Mock | (() => unknown)> = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};
mockLogger.child = () => mockLogger;

jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));

import { OwnerReactionRepository } from '../OwnerReactionRepository';
import type { RecordReactionInput } from '../types';

type Call = { method: string; args: unknown[] };

function recordingClient(pages: Array<{ data?: unknown; error: unknown }>) {
  const calls: Call[] = [];
  let awaited = 0;
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'upsert', 'eq', 'gt', 'gte', 'order', 'range']) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => void) => {
    const result = pages[Math.min(awaited, pages.length - 1)];
    awaited += 1;
    resolve(result);
  };
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const USER = '11111111-1111-1111-1111-111111111111';
const NOW = new Date('2026-12-08T10:00:00.000Z');

beforeEach(() => {
  jest.clearAllMocks();
});

describe('recordReaction', () => {
  const input: RecordReactionInput = {
    userId: USER,
    reaction: 'dismissed',
    subReason: 'not_now',
    recommendationType: 'quote_first_send:send_quote',
    gapId: 'quote_unsent',
    surface: 'needs_you',
    jobId: 'quote_first_send',
    actionId: 'not_now',
    entityType: 'needs_you_item',
    entityId: 'prop-1',
    contactId: 'contact-1',
    createdBySender: 'system:needs_you',
    hiddenUntil: '2026-12-09T05:00:00.000Z',
  };

  it('inserts exactly the allow-listed fields, with the caller user_id set last', async () => {
    const { client, calls } = recordingClient([{ error: null }]);

    const result = await new OwnerReactionRepository(client).recordReaction({
      ...input,
      ...({ user_id: 'someone-else', insight_id: 'forged' } as object),
    } as RecordReactionInput);

    expect(result).toEqual({ data: true, error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['owner_insight_history'] });
    const row = calls.find(c => c.method === 'insert')?.args[0] as Record<string, unknown>;
    expect(row).toEqual({
      reaction: 'dismissed',
      recommendation_type: 'quote_first_send:send_quote',
      gap_id: 'quote_unsent',
      surface: 'needs_you',
      job_id: 'quote_first_send',
      action_id: 'not_now',
      sub_reason: 'not_now',
      entity_type: 'needs_you_item',
      entity_id: 'prop-1',
      contact_id: 'contact-1',
      created_by_sender: 'system:needs_you',
      draft_outcome: null,
      send_decision_id: null,
      hidden_until: '2026-12-09T05:00:00.000Z',
      user_id: USER,
    });
    expect(Object.keys(row).pop()).toBe('user_id');
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('a reaction carries no action, so the database reads it in the D-1 vocabulary only', async () => {
    const { client, calls } = recordingClient([{ error: null }]);
    await new OwnerReactionRepository(client).recordReaction(input);
    const row = calls.find(c => c.method === 'insert')?.args[0] as Record<string, unknown>;
    expect(row).not.toHaveProperty('action');
    expect(row).not.toHaveProperty('insight_id');
  });

  it('checks the insert error: an error result and exactly one error log line with err', async () => {
    const rejected = Object.assign(new Error('violates check constraint'), { code: '23514' });
    const { client } = recordingClient([{ error: rejected }]);

    const result = await new OwnerReactionRepository(client).recordReaction(input);

    expect(result.data).toBeNull();
    expect(result.error).toBe(rejected);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect((mockLogger.error as jest.Mock).mock.calls[0][0]).toEqual({ err: rejected });
  });

  it('never throws, even when the client itself throws', async () => {
    const client = {
      from: () => {
        throw new Error('network gone');
      },
    } as unknown as SupabaseClient;

    await expect(new OwnerReactionRepository(client).recordReaction(input)).resolves.toEqual({
      data: null,
      error: expect.any(Error),
    });
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});

describe('recordExposures (W-Q10)', () => {
  const rows = [
    {
      gapId: 'invoice_unpaid',
      recommendationType: 'invoice_chase:chase_payment',
      jobId: 'invoice_chase',
      actionId: 'chase_payment',
      entityType: 'needs_you_item',
      entityId: 'inv-1',
      contactId: 'contact-1',
      createdBySender: 'chaser:chase_invoices',
    },
    {
      gapId: 'enquiry_unanswered',
      recommendationType: 'lead_enquiry:send_booking_link',
      jobId: 'lead_enquiry',
      actionId: 'send_booking_link',
      entityType: 'contact',
      entityId: 'contact-2',
      contactId: 'contact-2',
      createdBySender: 'system:needs_you',
    },
  ];

  it('is ONE batched upsert that skips a row already recorded for that day', async () => {
    const { client, calls } = recordingClient([{ error: null }]);

    const result = await new OwnerReactionRepository(client).recordExposures(USER, '2026-12-08', rows);

    expect(result).toEqual({ data: 2, error: null });
    const upserts = calls.filter(c => c.method === 'upsert');
    expect(upserts).toHaveLength(1);
    expect(upserts[0].args[1]).toEqual({ onConflict: 'user_id,gap_id,entity_id,exposure_day', ignoreDuplicates: true });
    const payload = upserts[0].args[0] as Array<Record<string, unknown>>;
    expect(payload).toHaveLength(2);
    for (const written of payload) {
      expect(written.action).toBe('viewed');
      expect(written.exposure_day).toBe('2026-12-08');
      expect(written.surface).toBe('needs_you');
      expect(written.user_id).toBe(USER);
      expect(written).not.toHaveProperty('reaction');
    }
  });

  it('writes nothing for an empty batch', async () => {
    const { client, calls } = recordingClient([{ error: null }]);
    const result = await new OwnerReactionRepository(client).recordExposures(USER, '2026-12-08', []);
    expect(result).toEqual({ data: 0, error: null });
    expect(calls).toEqual([]);
  });

  it('a failed write is one error line and a returned error, never a throw', async () => {
    const failed = new Error('db down');
    const { client } = recordingClient([{ error: failed }]);

    const result = await new OwnerReactionRepository(client).recordExposures(USER, '2026-12-08', rows);

    expect(result).toEqual({ data: null, error: failed });
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect((mockLogger.error as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({ err: failed }));
  });
});

describe('listActiveHides (A1-R7, R-5 second read)', () => {
  const hide = { gap_id: 'quote_unsent', entity_id: 'prop-1', contact_id: 'contact-1', hidden_until: '2026-12-09T05:00:00.000Z' };

  it('reads only this owner, only rows still hidden at now, with a total order', async () => {
    const { client, calls } = recordingClient([{ data: [hide], error: null }]);

    const result = await new OwnerReactionRepository(client).listActiveHides(USER, NOW);

    expect(result).toEqual({ data: [hide], error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['owner_insight_history'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['user_id', USER] });
    expect(calls).toContainEqual({ method: 'gt', args: ['hidden_until', NOW.toISOString()] });
    expect(calls).toContainEqual({ method: 'order', args: ['id', { ascending: false }] });
    expect(calls.find(c => c.method === 'range')?.args).toEqual([0, 999]);
  });

  it('pages past 1000 rows rather than stopping at the silent cap', async () => {
    const full = Array.from({ length: 1000 }, () => hide);
    const { client, calls } = recordingClient([
      { data: full, error: null },
      { data: [hide], error: null },
    ]);

    const result = await new OwnerReactionRepository(client).listActiveHides(USER, NOW);

    expect(result.data).toHaveLength(1001);
    expect(calls.filter(c => c.method === 'range').map(c => c.args)).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it('returns the error and no rows on a failed read, and leaves logging to the caller', async () => {
    const failed = new Error('db down');
    const { client } = recordingClient([{ data: null, error: failed }]);

    const result = await new OwnerReactionRepository(client).listActiveHides(USER, NOW);

    expect(result).toEqual({ data: null, error: failed });
    expect(mockLogger.error).not.toHaveBeenCalled();
  });
});

describe('listSince reads the slice 6 reaction columns', () => {
  it('selects the reaction, the type, the gap and the sub-reason beside the legacy columns', async () => {
    const { client, calls } = recordingClient([{ data: [], error: null }]);
    await new OwnerReactionRepository(client).listSince(USER, NOW);
    const select = calls.find(c => c.method === 'select')?.args[0] as string;
    for (const column of ['detector_id', 'action', 'created_at', 'reaction', 'sub_reason', 'recommendation_type', 'gap_id', 'surface']) {
      expect(select).toContain(column);
    }
  });
});

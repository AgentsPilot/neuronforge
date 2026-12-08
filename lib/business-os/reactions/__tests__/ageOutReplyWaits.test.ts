/**
 * A client reply that left the card unanswered becomes ONE `expired` record
 * (Learning Loop Phase A slice 7, A1-R11; SA ruling SR-5).
 *
 *   - a row past the window, unanswered, is recorded once, keyed on its
 *     conversation (the thread, else the row), typed as the row's exposure is
 *   - a conversation the owner closed did not age out
 *   - a conversation with a newer row still inside the window is still on the
 *     card, so nothing left it
 *   - the window is the gap's own exported constant (one definition)
 *   - the cron step scopes every read and write to the row's own user, records
 *     through the one repository, and never throws
 *
 * Repositories are stubbed: no test here reaches the network (G8).
 */

const listRaisedRepliesBetween = jest.fn();
const listReplyClosures = jest.fn();
const listRaisedRepliesSince = jest.fn();
const recordAgedOut = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: {
    listRaisedRepliesBetween: (...a: unknown[]) => listRaisedRepliesBetween(...a),
    listReplyClosures: (...a: unknown[]) => listReplyClosures(...a),
    listRaisedRepliesSince: (...a: unknown[]) => listRaisedRepliesSince(...a),
  },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordAgedOut: (...a: unknown[]) => recordAgedOut(...a) },
}));
/* Only the constant is read from the gap module; the rest of it is not this test's. */
jest.mock('@/lib/business-os/gaps/definitions', () => ({ CLIENT_REPLY_WAITING_DAYS: 14 }));

import { readFileSync } from 'fs';
import { join } from 'path';
import { ageOutReplyWaits, agedOutReplies, AGE_OUT_LOOKBACK_DAYS } from '../ageOutReplyWaits';
import type { RaisedReplyRow } from '@/lib/repositories/CRMActivityRepository';
import type { Logger } from '@/lib/logger';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;

function raised(id: string, overrides: Partial<RaisedReplyRow> = {}): RaisedReplyRow {
  return {
    id,
    user_id: 'owner-a',
    contact_id: 'c-1',
    activity_type: 'reply_needs_owner',
    source_thread_id: `t-${id}`,
    source_capability: 'agent',
    created_at: '2026-11-23T09:00:00.000Z',
    ...overrides,
  };
}

describe('agedOutReplies (pure)', () => {
  it('an unanswered conversation past the window is one expired record, keyed on its thread', () => {
    const records = agedOutReplies([raised('a1')], [], []);
    expect(records).toEqual([
      {
        gapId: 'client_reply_waiting',
        /* The row's own type, the same one its exposure and every press carry (A1-R2). */
        recommendationType: 'client_reply:answer_client',
        jobId: 'client_reply',
        actionId: null,
        entityType: 'mail_thread',
        entityId: 't-a1',
        contactId: 'c-1',
        createdBySender: 'system:needs_you',
      },
    ]);
  });

  it('two rows of one thread are one record', () => {
    const records = agedOutReplies([raised('a1', { source_thread_id: 't-x' }), raised('a2', { source_thread_id: 't-x' })], [], []);
    expect(records).toHaveLength(1);
  });

  it('a row with no thread is keyed on itself', () => {
    expect(agedOutReplies([raised('a1', { source_thread_id: null })], [], [])[0]).toMatchObject({
      entityType: 'crm_activity',
      entityId: 'a1',
    });
  });

  it('a conversation the owner closed did not age out', () => {
    expect(agedOutReplies([raised('a1')], [{ contact_id: 'c-1', source_thread_id: 't-a1' }], [])).toEqual([]);
    /* A closure with no thread settles the whole contact, as the gap reads it. */
    expect(agedOutReplies([raised('a2')], [{ contact_id: 'c-1', source_thread_id: null }], [])).toEqual([]);
  });

  it('a newer row on the same conversation keeps it on the card', () => {
    expect(agedOutReplies([raised('a1', { source_thread_id: 't-x' })], [], [raised('a9', { source_thread_id: 't-x' })])).toEqual([]);
  });

  it('a drafted reply was put there by the receptionist (A1-R6)', () => {
    expect(agedOutReplies([raised('a1', { activity_type: 'reply_drafted' })], [], [])[0].createdBySender).toBe(
      'agent:draft_client_replies'
    );
    expect(
      agedOutReplies([raised('a1', { activity_type: 'reply_drafted', source_capability: 'outlook' })], [], [])[0].createdBySender
    ).toBe('agent:draft_client_replies_outlook');
  });
});

describe('the cron step', () => {
  const now = new Date('2026-12-08T10:00:00.000Z');

  beforeEach(() => {
    jest.clearAllMocks();
    listReplyClosures.mockResolvedValue({ data: [], error: null });
    listRaisedRepliesSince.mockResolvedValue({ data: [], error: null });
    recordAgedOut.mockImplementation(async (_userId: string, rows: unknown[]) => ({ data: rows.length, error: null }));
  });

  it('sweeps the window edge from the gap\'s own constant, with a lookback', async () => {
    listRaisedRepliesBetween.mockResolvedValue({ data: [], error: null });
    await ageOutReplyWaits({ now, deadlineMs: Date.now() + 10_000, logger });

    const [from, to] = listRaisedRepliesBetween.mock.calls[0] as [Date, Date];
    expect(to.toISOString()).toBe('2026-11-24T10:00:00.000Z');
    expect((to.getTime() - from.getTime()) / 86_400_000).toBe(AGE_OUT_LOOKBACK_DAYS);
  });

  it('scopes every later read and the write to each row\'s own user', async () => {
    listRaisedRepliesBetween.mockResolvedValue({
      data: [raised('a1'), raised('b1', { user_id: 'owner-b', contact_id: 'c-9' })],
      error: null,
    });

    const result = await ageOutReplyWaits({ now, deadlineMs: Date.now() + 10_000, logger });

    expect(listReplyClosures).toHaveBeenCalledWith('owner-a', ['c-1']);
    expect(listReplyClosures).toHaveBeenCalledWith('owner-b', ['c-9']);
    expect(recordAgedOut).toHaveBeenCalledWith('owner-a', [expect.objectContaining({ entityId: 't-a1' })]);
    expect(recordAgedOut).toHaveBeenCalledWith('owner-b', [expect.objectContaining({ entityId: 't-b1' })]);
    expect(result).toEqual({ swept: 2, recorded: 2, failed: 0 });
  });

  it('records nothing for a business whose closures cannot be read (no false "ignored")', async () => {
    listRaisedRepliesBetween.mockResolvedValue({ data: [raised('a1')], error: null });
    listReplyClosures.mockResolvedValue({ data: null, error: new Error('timeout') });

    const result = await ageOutReplyWaits({ now, deadlineMs: Date.now() + 10_000, logger });

    expect(recordAgedOut).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('a failed sweep is one error line and no throw', async () => {
    listRaisedRepliesBetween.mockResolvedValue({ data: null, error: new Error('down') });
    await expect(ageOutReplyWaits({ now, deadlineMs: Date.now() + 10_000, logger })).resolves.toMatchObject({ failed: 1 });
  });

  it('stops at its time budget', async () => {
    listRaisedRepliesBetween.mockResolvedValue({ data: [raised('a1')], error: null });
    await ageOutReplyWaits({ now, deadlineMs: Date.now() - 1, logger });
    expect(recordAgedOut).not.toHaveBeenCalled();
  });
});

describe('one definition of the fourteen days (SR-5)', () => {
  it('the gap reads the exported constant; the expiry RPC does not age replies out', () => {
    const gaps = readFileSync(join(process.cwd(), 'lib/business-os/gaps/definitions.ts'), 'utf8');
    expect(gaps).toMatch(/export const CLIENT_REPLY_WAITING_DAYS = 14;/);
    expect(gaps).toMatch(/\.gte\('created_at', daysAgo\(now, CLIENT_REPLY_WAITING_DAYS\)\)/);
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261149_expire_held_sends.sql'), 'utf8');
    expect(sql).not.toMatch(/crm_activities|aged_out/);
  });

  it('the record is written at most once: the repository skips keys already recorded and tolerates the UNIQUE', () => {
    const repo = readFileSync(join(process.cwd(), 'lib/repositories/OwnerReactionRepository.ts'), 'utf8');
    const method = repo.slice(repo.indexOf('async recordAgedOut('), repo.indexOf('async listActiveHides('));
    expect(method).toMatch(/\.eq\('sub_reason', 'aged_out'\)/);
    expect(method).toMatch(/\.eq\('user_id', userId\)/);
    expect(method).toContain('UNIQUE_VIOLATION');
    expect(method).toMatch(/user_id: userId, \/\/ last/);
  });
});

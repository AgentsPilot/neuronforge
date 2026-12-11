/**
 * POST /api/business-os/gaps/hide: "Not now" on a Needs-you row (Learning Loop
 * Phase A, slice 6, A1-R7; SA rulings R-6, SR-9).
 *
 * Happy path (one `dismissed` / `not_now` reaction, hidden until the start of
 * the next business-local day), the NULL-timezone 24 hours, auth failure,
 * invalid input, a foreign contact (404, nothing written), and a failed write
 * (the owner is told: the reaction IS the action here).
 */

import { NextRequest } from 'next/server';

const findContact = jest.fn();
const findTimezone = jest.fn();
const recordReaction = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/auth', () => ({ getUser: jest.fn() }));
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: { findById: (...args: unknown[]) => findContact(...args) },
}));
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: (...args: unknown[]) => findTimezone(...args) },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordReaction: (...args: unknown[]) => recordReaction(...args) },
}));

import { POST } from '../route';
import { getUser } from '@/lib/auth';

const CONTACT = '11111111-2222-3333-4444-555555555555';

function post(body: unknown) {
  return new NextRequest('http://localhost/api/business-os/gaps/hide', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const valid = {
  contactId: CONTACT,
  entityId: 'prop-1',
  needsYou: { surface: 'needs_you', gapId: 'quote_unsent', action: 'send_quote', createdBy: 'system:needs_you' },
};

beforeEach(() => {
  jest.clearAllMocks();
  /* Only the clock: promises and the request body stream must still run (repo precedent). */
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-12-08T10:00:00.000Z'));
  (getUser as jest.Mock).mockResolvedValue({ id: 'user-1' });
  findContact.mockResolvedValue({ data: { id: CONTACT }, error: null });
  findTimezone.mockResolvedValue({ data: 'Asia/Jerusalem', error: null });
  recordReaction.mockResolvedValue({ data: true, error: null });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('POST /api/business-os/gaps/hide', () => {
  it('records one dismissal with not_now, hidden until the next business-local midnight', async () => {
    const response = await POST(post(valid));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(findContact).toHaveBeenCalledWith(CONTACT, 'user-1');
    expect(recordReaction).toHaveBeenCalledTimes(1);
    /* 2026-12-09 00:00 in Jerusalem (UTC+2) is 2026-12-08 22:00 UTC. */
    expect(body.data.hiddenUntil).toBe('2026-12-08T22:00:00.000Z');
    expect(recordReaction).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        reaction: 'dismissed',
        subReason: 'not_now',
        recommendationType: 'quote_first_send:send_quote',
        gapId: 'quote_unsent',
        surface: 'needs_you',
        actionId: 'not_now',
        entityId: 'prop-1',
        contactId: CONTACT,
        createdBySender: 'system:needs_you',
        hiddenUntil: '2026-12-08T22:00:00.000Z',
      })
    );
  });

  it('hides for 24 hours when no timezone was ever set (R-6)', async () => {
    findTimezone.mockResolvedValue({ data: null, error: null });

    const body = await (await POST(post(valid))).json();

    expect(body.data.hiddenUntil).toBe('2026-12-09T10:00:00.000Z');
  });

  it('refuses a caller who is not signed in, and writes nothing', async () => {
    (getUser as jest.Mock).mockResolvedValue(null);

    const response = await POST(post(valid));

    expect(response.status).toBe(401);
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it.each([
    ['no context', { contactId: CONTACT }],
    ['an unknown gap', { ...valid, needsYou: { surface: 'needs_you', gapId: 'not_a_gap' } }],
    ['another surface', { ...valid, needsYou: { surface: 'advisor', gapId: 'quote_unsent' } }],
    ['a contact that is not a uuid', { ...valid, contactId: 'x' }],
    ['a caller-supplied user id', { ...valid, user_id: 'someone-else' }],
  ])('refuses %s with 400 and writes nothing', async (_label, body) => {
    const response = await POST(post(body));

    expect(response.status).toBe(400);
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('a contact that is not this owner is a 404 and nothing is written (SR-9, tenant isolation)', async () => {
    findContact.mockResolvedValue({ data: null, error: null });

    const response = await POST(post(valid));

    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe('access_denied');
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('tells the owner when the write failed, because here the reaction is the whole action', async () => {
    recordReaction.mockResolvedValue({ data: null, error: new Error('db down') });

    const response = await POST(post(valid));

    expect(response.status).toBe(500);
    expect((await response.json()).success).toBe(false);
  });
});

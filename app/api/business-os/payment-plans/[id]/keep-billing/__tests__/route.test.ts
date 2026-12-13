/**
 * POST /api/business-os/payment-plans/[id]/keep-billing (money fix A-F3, SA
 * code review finding 1).
 *
 * Stripe ended a card plan and it was not clear why, so the hourly biller holds
 * its unpaid periods and Needs-you asks the owner "keep billing or close?".
 * This is the "keep billing" answer: it lifts the hold on THIS plan, so the
 * biller invoices its periods as they fall due. Owner-initiated, user-scoped,
 * audited (non-blocking). "Close" stays on the existing Stop plan path.
 */

import { NextRequest } from 'next/server';

const mockRelease = jest.fn();
const mockAudit = jest.fn(() => Promise.resolve());
const mockRecordReaction = jest.fn(() => Promise.resolve());

jest.mock('@/lib/logger', () => {
  const l = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => l };
  return { createLogger: () => l };
});
jest.mock('@/lib/auth', () => ({ getUser: jest.fn() }));
jest.mock('@/lib/repositories/PaymentPlanSubscriptionRepository', () => ({
  paymentPlanSubscriptionRepository: { releaseEndedUnclearHold: (...a: unknown[]) => mockRelease(...a) },
}));
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: mockAudit }) },
}));
jest.mock('@/lib/business-os/reactions/recordNeedsYouReaction', () => ({
  needsYouFieldSchema: {},
  recordNeedsYouReaction: (...a: unknown[]) => mockRecordReaction(...(a as [])),
}));

import { getUser } from '@/lib/auth';
import { POST } from '../route';

const PLAN = '11111111-2222-4333-8444-555555555555';

function post(id: string, body: unknown = {}) {
  return POST(
    new NextRequest(`http://localhost/api/business-os/payment-plans/${id}/keep-billing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  (getUser as jest.Mock).mockResolvedValue({ id: 'user-1' });
  mockRelease.mockResolvedValue({ data: { id: PLAN, contact_id: 'contact-1' }, error: null });
});

describe('POST keep-billing', () => {
  it("lifts the hold on the owner's own plan, audits it, and records the Needs-you answer", async () => {
    const response = await post(PLAN);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(mockRelease).toHaveBeenCalledWith(PLAN, 'user-1');
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'payment_plan_subscription', entityId: PLAN, userId: 'user-1' })
    );
    expect(mockRecordReaction).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', pressed: 'keep_billing', entityId: PLAN, contactId: 'contact-1' })
    );
  });

  it('refuses a plan that is not waiting for this answer (not hers, or already decided): 409, nothing audited', async () => {
    mockRelease.mockResolvedValue({ data: null, error: null });

    const response = await post(PLAN);

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('not_waiting');
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it('refuses a caller who is not signed in', async () => {
    (getUser as jest.Mock).mockResolvedValue(null);

    expect((await post(PLAN)).status).toBe(401);
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a uuid', async () => {
    expect((await post('not-a-uuid')).status).toBe(400);
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it('a failed write is a 500, never a silent success', async () => {
    mockRelease.mockResolvedValue({ data: null, error: new Error('db down') });

    expect((await post(PLAN)).status).toBe(500);
    expect(mockAudit).not.toHaveBeenCalled();
  });
});

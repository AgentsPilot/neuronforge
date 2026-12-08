/**
 * Drain test for PaymentReminderService.processDueReminders (claim-based).
 *
 * Models SKIP LOCKED: the first drain claims a batch, a second concurrent drain
 * gets an empty (disjoint) set. Asserts each claimed reminder is dispatched exactly
 * once and that an already-drained row is never re-dispatched.
 *
 * PaymentEventService.emit is mocked (no DB); the repo claim/reap/update methods
 * and the private dispatch helper are spied so the test is hermetic.
 */

/*
 * The one pre-send gate (Learning Loop Phase A 5a) lets every send through
 * here: this file is about the claim drain. The gate's own decisions are
 * proven in `lib/business-os/jobs/__tests__/preSendGate.test.ts`.
 */
jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);

jest.mock('@/lib/services/PaymentEventService', () => ({
  emitPaymentEvent: jest.fn().mockResolvedValue({ data: null, error: null }),
}));

import { PaymentReminderService } from '@/lib/services/PaymentReminderService';
import { PaymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';

function makeReminder(id: string) {
  return {
    id,
    user_id: 'u1',
    invoice_id: null,
    installment_id: null,
    contact_id: 'c1',
    reminder_type: 'upcoming_due',
    scheduled_at: '2026-01-01T00:00:00.000Z',
    sent_at: null,
    channel: 'email',
    template_id: null,
    status: 'processing',
    metadata: {},
    error_message: null,
    created_at: '2026-01-01T00:00:00.000Z',
  } as any;
}

describe('PaymentReminderService.processDueReminders — claim drain', () => {
  let service: PaymentReminderService;
  let claimSpy: jest.SpyInstance;
  let updateSpy: jest.SpyInstance;
  let dispatchSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.restoreAllMocks();
    service = new PaymentReminderService({} as any);

    jest.spyOn(PaymentReminderRepository.prototype, 'reapStale').mockResolvedValue({ data: [], error: null });
    claimSpy = jest.spyOn(PaymentReminderRepository.prototype, 'claimDue');
    updateSpy = jest
      .spyOn(PaymentReminderRepository.prototype, 'updateStatus')
      .mockResolvedValue({ data: null, error: null });
    dispatchSpy = jest
      .spyOn(service as any, 'dispatchReminderRow')
      .mockResolvedValue({ sent: true, errorMessage: null });
  });

  it('dispatches each claimed reminder exactly once; a second (empty) drain re-dispatches nothing', async () => {
    // First drain claims two; second concurrent drain gets the disjoint empty set.
    claimSpy
      .mockResolvedValueOnce({ data: [makeReminder('r1'), makeReminder('r2')], error: null })
      .mockResolvedValueOnce({ data: [], error: null });

    const first = await service.processDueReminders();
    const second = await service.processDueReminders();

    expect(first).toEqual({ processed: 2, sent: 2, failed: 0, gated: 0, deferred: 0 });
    expect(second).toEqual({ processed: 0, sent: 0, failed: 0, gated: 0, deferred: 0 });

    // Exactly one dispatch per claimed row, never re-dispatched.
    expect(dispatchSpy).toHaveBeenCalledTimes(2);
    const dispatchedIds = dispatchSpy.mock.calls.map((c: any[]) => c[0].id).sort();
    expect(dispatchedIds).toEqual(['r1', 'r2']);

    // Each row persisted terminal 'sent' on its own id.
    expect(updateSpy).toHaveBeenCalledTimes(2);
    for (const call of updateSpy.mock.calls) {
      expect(call[1]).toBe('u1');
      expect(call[2]).toMatchObject({ status: 'sent' });
    }
  });

  it('marks a reminder failed when dispatch reports not sent', async () => {
    dispatchSpy.mockResolvedValue({ sent: false, errorMessage: 'Contact not found' });
    claimSpy.mockResolvedValueOnce({ data: [makeReminder('r1')], error: null });

    const stats = await service.processDueReminders();

    expect(stats).toEqual({ processed: 1, sent: 0, failed: 1, gated: 0, deferred: 0 });
    expect(updateSpy.mock.calls[0][2]).toMatchObject({ status: 'failed', error_message: 'Contact not found' });
  });

  it('a row the gate refused is closed skipped, not sent, not failed (Learning Loop Phase A 5a)', async () => {
    dispatchSpy.mockResolvedValue({
      sent: false,
      errorMessage: null,
      skipped: true,
      gate: { verdict: 'refuse', decisionId: 'd-1', reasons: ['owned_by:agent:chase_overdue_invoices'], defer: false },
    });
    const skipSpy = jest.spyOn(PaymentReminderRepository.prototype, 'markSkipped').mockResolvedValue({ data: null, error: null });
    claimSpy.mockResolvedValueOnce({ data: [makeReminder('r1')], error: null });

    const stats = await service.processDueReminders();

    expect(stats).toEqual({ processed: 1, sent: 0, failed: 0, gated: 1, deferred: 0 });
    expect(skipSpy).toHaveBeenCalledWith('r1', 'u1', 'owned_by:agent:chase_overdue_invoices', 'd-1');
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('a row the gate could not decide goes back to wait, with its attempt given back (SR-11)', async () => {
    dispatchSpy.mockResolvedValue({
      sent: false,
      errorMessage: null,
      skipped: true,
      gate: { verdict: 'refuse', decisionId: 'd-2', reasons: ['resolver_unreadable'], defer: true },
    });
    const deferSpy = jest.spyOn(PaymentReminderRepository.prototype, 'defer').mockResolvedValue({ data: null, error: null });
    claimSpy.mockResolvedValueOnce({ data: [{ ...makeReminder('r2'), attempts: 2 }], error: null });

    const stats = await service.processDueReminders();

    expect(stats).toEqual({ processed: 1, sent: 0, failed: 0, gated: 0, deferred: 1 });
    expect(deferSpy).toHaveBeenCalledWith('r2', 'u1', 2, expect.any(String));
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('dispatches as the invoice chaser, with the run\'s one facts cache', async () => {
    claimSpy.mockResolvedValueOnce({ data: [makeReminder('r3')], error: null });
    await service.processDueReminders();
    expect(dispatchSpy.mock.calls[0][1]).toBe('chaser:chase_invoices');
    expect(typeof dispatchSpy.mock.calls[0][2]).toBe('function');
  });
});

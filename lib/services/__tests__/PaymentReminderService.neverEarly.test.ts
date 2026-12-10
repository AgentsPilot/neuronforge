/**
 * A client is never chased about an invoice they still have days to pay.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Through the real `dispatchReminderRow`, the one point every reminder passes:
 *
 *   - a "due soon" row written for the OLD due date does not send after the
 *     owner moved the due date later, and comes back with the instant it now
 *     belongs at;
 *   - an overdue row does not send before the CURRENT due date has passed on
 *     the business's calendar;
 *   - the ordinary cases still send, so a check that refused everything fails;
 *   - the drain moves an early row back to `pending` on its day and sends
 *     nothing, rather than closing it.
 *
 * The clock is pinned (only `Date` is faked) to 2026-12-17 09:00 UTC. The
 * supabase double has no `timezone`, so the business zone resolves to UTC.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);

jest.mock('@/lib/services/PaymentEventService', () => ({
  emitPaymentEvent: jest.fn().mockResolvedValue({ data: null, error: null }),
}));

import { PaymentReminderService } from '@/lib/services/PaymentReminderService';
import { PaymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';

const NOW = new Date('2026-12-17T09:00:00.000Z');

/** One `payment_invoices` row for `.single()` / `.maybeSingle()`; no profile or timezone fields. */
function supabaseReturning(invoice: Record<string, unknown>) {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'order', 'limit', 'in', 'is', 'not']) {
    chain[method] = jest.fn(() => chain);
  }
  chain.single = jest.fn().mockResolvedValue({ data: invoice, error: null });
  chain.maybeSingle = jest.fn().mockResolvedValue({ data: invoice, error: null });
  // `any`: a chainable PostgREST double; typing every builder method would be the whole client (rule 6).
  return chain as any;
}

function invoiceDue(dueDate: string) {
  return {
    id: 'inv-1',
    user_id: 'u1',
    invoice_number: 'INV-00100',
    status: 'sent',
    amount: 300,
    currency: 'ILS',
    due_date: dueDate,
    paid_at: null,
    refunded_at: null,
    refund_status: 'none',
    refunded_amount: 0,
    contact_id: 'c1',
  };
}

function row(reminderType: string, metadata: Record<string, unknown> = {}) {
  return {
    id: 'rem-1',
    user_id: 'u1',
    invoice_id: 'inv-1',
    installment_id: null,
    contact_id: 'c1',
    reminder_type: reminderType,
    scheduled_at: '2026-12-17T08:00:00.000Z',
    sent_at: null,
    channel: 'email',
    template_id: null,
    status: 'processing',
    attempts: 1,
    metadata,
    error_message: null,
    created_at: '2026-12-01T10:00:00.000Z',
  } as any;
}

beforeEach(() => {
  jest.restoreAllMocks();
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'performance',
    ],
  });
  jest
    .spyOn(crmContactRepository, 'findById')
    .mockResolvedValue({ data: { id: 'c1', email: 'client@example.com', full_name: 'Client' }, error: null } as any);
});

afterEach(() => {
  jest.useRealTimers();
});

async function dispatch(dueDate: string, reminder: ReturnType<typeof row>, sender = 'chaser:chase_invoices') {
  const service = new PaymentReminderService(supabaseReturning(invoiceDue(dueDate)));
  const send = jest.spyOn(service as any, 'sendEmailReminder').mockResolvedValue(true);
  const result = await (service as any).dispatchReminderRow(reminder, sender);
  return { result, send };
}

describe('a "due soon" row after the due date moved later', () => {
  it('does not send, and carries the instant it now belongs at', async () => {
    // Written when the invoice was due 2026-12-20, so it drains on the 17th.
    // The owner has since moved the due date to 2027-01-05.
    const { result, send } = await dispatch('2027-01-05', row('upcoming_due', { daysBefore: 3 }));

    expect(send).not.toHaveBeenCalled();
    expect(result.sent).toBe(false);
    expect(result.skipped).toBe(true);
    expect(result.rescheduleTo).toBe('2027-01-02T08:00:00.000Z');
  });

  it('a late "due soon" row is dropped for the automatic sender, not sent two days out (SA S1)', async () => {
    const { result, send } = await dispatch('2026-12-19', row('upcoming_due', { daysBefore: 3 }));
    expect(send).not.toHaveBeenCalled();
    expect(result.skipped).toBe(true);
    expect(result.rescheduleTo).toBeUndefined();
  });

  it('still sends when the due date is where it was written for', async () => {
    const { result, send } = await dispatch('2026-12-20', row('upcoming_due', { daysBefore: 3 }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.sent).toBe(true);
    expect(result.rescheduleTo).toBeUndefined();
  });

  it('a row written for day -1 under the old list is closed, not sent', async () => {
    const { result, send } = await dispatch('2026-12-18', row('upcoming_due', { daysBefore: 1 }));

    expect(send).not.toHaveBeenCalled();
    expect(result.skipped).toBe(true);
    expect(result.rescheduleTo).toBeUndefined();
  });
});

describe('a "due today" row', () => {
  it('moved later: does not send, moved to the new due day', async () => {
    const { result, send } = await dispatch('2026-12-24', row('due_today'));

    expect(send).not.toHaveBeenCalled();
    expect(result.rescheduleTo).toBe('2026-12-24T08:00:00.000Z');
  });

  it('on the due day: sends', async () => {
    const { result, send } = await dispatch('2026-12-17', row('due_today'));

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.sent).toBe(true);
  });
});

describe('an overdue row', () => {
  it('on the due day itself: not late yet, not sent', async () => {
    const { result, send } = await dispatch('2026-12-17', row('overdue', { overdueDays: 3 }));

    expect(send).not.toHaveBeenCalled();
    expect(result.skipped).toBe(true);
    expect(result.rescheduleTo).toBeUndefined();
  });

  it('after the due date moved later: not sent', async () => {
    const { result, send } = await dispatch('2026-12-30', row('overdue', { overdueDays: 3 }));

    expect(send).not.toHaveBeenCalled();
    expect(result.skipped).toBe(true);
  });

  it("not even on the owner's own release", async () => {
    const { result, send } = await dispatch('2026-12-30', row('overdue'), 'owner');

    expect(send).not.toHaveBeenCalled();
    expect(result.skipped).toBe(true);
  });

  it('three days past due: sends', async () => {
    const { result, send } = await dispatch('2026-12-14', row('overdue', { overdueDays: 3 }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.sent).toBe(true);
  });
});

describe('the drain moves an early row instead of closing or sending it', () => {
  it('reschedules the claimed row, gives the attempt back, writes no terminal status', async () => {
    const service = new PaymentReminderService({} as any);
    jest.spyOn(PaymentReminderRepository.prototype, 'reapStale').mockResolvedValue({ data: [], error: null });
    jest
      .spyOn(PaymentReminderRepository.prototype, 'claimDue')
      .mockResolvedValue({ data: [row('upcoming_due', { daysBefore: 3 })], error: null });
    const update = jest
      .spyOn(PaymentReminderRepository.prototype, 'updateStatus')
      .mockResolvedValue({ data: null, error: null });
    const reschedule = jest
      .spyOn(PaymentReminderRepository.prototype, 'reschedule')
      .mockResolvedValue({ data: 1, error: null });
    jest.spyOn(service as any, 'dispatchReminderRow').mockResolvedValue({
      sent: false,
      errorMessage: 'Not sent: before its day',
      skipped: true,
      rescheduleTo: '2027-01-02T08:00:00.000Z',
    });

    const stats = await service.processDueReminders();

    expect(reschedule).toHaveBeenCalledWith('rem-1', 'u1', '2027-01-02T08:00:00.000Z', { claimedAttempts: 1 });
    expect(update).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ processed: 1, sent: 0, failed: 0, rescheduled: 1 });
  });

  it('a row another worker took meanwhile is not counted as moved (SA S5)', async () => {
    const service = new PaymentReminderService({} as any);
    jest.spyOn(PaymentReminderRepository.prototype, 'reapStale').mockResolvedValue({ data: [], error: null });
    jest
      .spyOn(PaymentReminderRepository.prototype, 'claimDue')
      .mockResolvedValue({ data: [row('upcoming_due', { daysBefore: 3 })], error: null });
    jest.spyOn(PaymentReminderRepository.prototype, 'reschedule').mockResolvedValue({ data: 0, error: null });
    jest.spyOn(service as any, 'dispatchReminderRow').mockResolvedValue({
      sent: false, errorMessage: null, skipped: true, rescheduleTo: '2027-01-02T08:00:00.000Z',
    });

    const stats = await service.processDueReminders();
    expect(stats.rescheduled).toBeUndefined();
  });
});

describe('the client spacing: a spaced row is moved to the first allowed day, never dropped', () => {
  it("moves the claimed row to the gate's notBefore and writes no terminal status", async () => {
    const service = new PaymentReminderService({} as any);
    jest.spyOn(PaymentReminderRepository.prototype, 'reapStale').mockResolvedValue({ data: [], error: null });
    jest
      .spyOn(PaymentReminderRepository.prototype, 'claimDue')
      .mockResolvedValue({ data: [row('overdue', { overdueDays: 7 })], error: null });
    const update = jest.spyOn(PaymentReminderRepository.prototype, 'updateStatus').mockResolvedValue({ data: null, error: null });
    const skipped = jest.spyOn(PaymentReminderRepository.prototype, 'markSkipped').mockResolvedValue({ data: null, error: null });
    const reschedule = jest.spyOn(PaymentReminderRepository.prototype, 'reschedule').mockResolvedValue({ data: 1, error: null });
    /* 08:00 on the first allowed day is inside the send window, so it is kept as is. */
    jest.spyOn(service as any, 'sendableAt').mockImplementation(async (d: unknown) => (d as Date).toISOString());
    jest.spyOn(service as any, 'dispatchReminderRow').mockResolvedValue({
      sent: false,
      errorMessage: null,
      skipped: true,
      gate: { verdict: 'refuse', decisionId: null, reasons: ['client_spacing:invoice_chase'], defer: true, notBefore: '2026-12-19T08:00:00.000Z' },
    });

    const stats = await service.processDueReminders();

    expect(reschedule).toHaveBeenCalledWith('rem-1', 'u1', '2026-12-19T08:00:00.000Z', { claimedAttempts: 1 });
    expect(update).not.toHaveBeenCalled();
    expect(skipped).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ processed: 1, sent: 0, deferred: 1 });
  });
});

describe('a timing refusal is reported as "not yet", not as settled (SA item c)', () => {
  it('dispatch marks it notYet', async () => {
    const { result } = await dispatch('2026-12-30', row('overdue'), 'owner');
    expect(result.notYet).toBe(true);
  });

  it('a settled invoice is skipped without notYet', async () => {
    const service = new PaymentReminderService(
      supabaseReturning({ ...invoiceDue('2026-12-14'), paid_at: '2026-12-15T10:00:00.000Z' })
    );
    jest.spyOn(service as any, 'sendEmailReminder').mockResolvedValue(true);
    const result = await (service as any).dispatchReminderRow(row('overdue'), 'owner');
    expect(result.skipped).toBe(true);
    expect(result.notYet).toBeUndefined();
  });
});

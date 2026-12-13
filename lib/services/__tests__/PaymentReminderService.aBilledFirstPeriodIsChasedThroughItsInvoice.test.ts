/**
 * A plan's first payment, once billed, is chased through its INVOICE only.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money audit 2026-12-11, item #9 (SA review point 4). `stampFirstPeriodInvoice`
 * used to leave period 1 `pending` beside its own invoice. The overdue cron then
 * read it in BOTH passes: the invoice pass chased the invoice, and the
 * instalment pass (`.eq('status', 'pending')`) wrote an instalment reminder and
 * an `installment.overdue` event for the same money, and then stamped it
 * `overdue`. The cron's own note says reading a row in both passes "would ask
 * one client twice for one period".
 *
 * Period 1 is now written `billed`. This pins what the cron does with that: the
 * instalment pass does not select it, and the invoice is still chased.
 *
 * A PIN, not the repro. The cron is unchanged; the fix is the status the stamp
 * writes, and its failing test is in
 * `lib/repositories/__tests__/PaymentPlanRepository.bookingWrites.test.ts`.
 * The stub below honours the status filter, so the contrast case (a `pending`
 * period 1, the old state) shows the double chase this removes.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('@/lib/services/PaymentEventService', () => ({
  ...jest.requireActual('@/lib/services/PaymentEventService'),
  emitPaymentEvent: async () => ({ data: null, error: null }),
}));

import { PaymentReminderService } from '../PaymentReminderService';

const DAY = 86_400_000;
const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = 'contact-on-a-plan';
const TODAY = '2026-11-26';
const DUE = '2026-11-19';

type Row = Record<string, unknown>;

/** A Supabase stub whose instalment scan honours `.eq('status', …)`. */
function supabaseStub(invoices: Row[], installments: Row[]) {
  const marked: Row[] = [];

  const from = (table: string) => {
    let updating = false;
    const statusEq: unknown[] = [];

    const api: Record<string, unknown> = {
      select: () => api,
      in: () => api,
      is: () => api,
      or: () => api,
      lt: () => api,
      eq: (col: string, value: unknown) => {
        if (col === 'status') statusEq.push(value);
        return api;
      },
      not: () => api,
      order: () => api,
      limit: () => api,
      single: () => api,
      maybeSingle: () => api,
      update: (patch: Row) => {
        updating = true;
        marked.push({ table, ...patch });
        return api;
      },
      then: (resolve: (value: unknown) => unknown) => {
        let data: Row[] | null = null;
        if (!updating) {
          if (table === 'payment_invoices') data = invoices;
          else if (table === 'payment_plan_installments') {
            data = installments.filter(row => statusEq.every(status => row.status === status));
          } else data = [];
        }
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return api;
  };

  return { client: { from } as never, marked };
}

function serviceFor(invoices: Row[], installments: Row[]) {
  const { client, marked } = supabaseStub(invoices, installments);
  const service = new PaymentReminderService(client);
  const scheduled: Row[] = [];

  jest.spyOn(service, 'getUserReminderConfig').mockResolvedValue({
    enabled: true,
    daysBefore: [3],
    overdueDays: [1, 3, 7],
    channels: ['email'],
    defaultChannel: 'email',
    chaseOverdue: true,
  } as never);

  jest.spyOn(service, 'scheduleReminder').mockImplementation(async (_userId, row) => {
    scheduled.push(row as unknown as Row);
    return { data: { id: `reminder-${scheduled.length}` }, error: null } as never;
  });

  (service as unknown as { reminderRepo: unknown }).reminderRepo = {
    findRecentByContact: jest.fn(async () => ({ data: [], error: null })),
    findRecentForInvoiceDebt: jest.fn(async () => ({ data: [], error: null })),
    findRecentByInvoice: jest.fn(async () => ({ data: [], error: null })),
    findRecentByInstallment: jest.fn(async () => ({ data: [], error: null })),
  };
  (service as unknown as { isSendHour: unknown }).isSendHour = async () => true;
  (service as unknown as { businessToday: unknown }).businessToday = async () => TODAY;
  (service as unknown as { businessZone: unknown }).businessZone = async () => 'UTC';

  return { service, scheduled, marked };
}

const firstPeriodInvoice: Row = {
  id: 'inv-period-1',
  user_id: USER,
  contact_id: CONTACT,
  due_date: DUE,
  booking_id: 'booking-1',
  payment_terms: null,
  created_at: new Date(Date.now() - 10 * DAY).toISOString(),
};

const firstPeriod = (status: string): Row => ({
  id: 'period-1',
  user_id: USER,
  contact_id: CONTACT,
  due_date: DUE,
  status,
  invoice_id: 'inv-period-1',
});

describe('period 1, billed by the booking path', () => {
  it('is not chased as an instalment', async () => {
    const { service, scheduled } = serviceFor([firstPeriodInvoice], [firstPeriod('billed')]);

    await service.processOverdueItems();

    expect(scheduled.filter(row => row.installmentId)).toEqual([]);
  });

  it('its invoice is still chased', async () => {
    const { service, scheduled } = serviceFor([firstPeriodInvoice], [firstPeriod('billed')]);

    await service.processOverdueItems();

    expect(scheduled.filter(row => row.invoiceId === 'inv-period-1')).toHaveLength(1);
  });

  it('and it is not stamped overdue as an instalment', async () => {
    const { service, marked } = serviceFor([firstPeriodInvoice], [firstPeriod('billed')]);

    await service.processOverdueItems();

    expect(marked.filter(row => row.table === 'payment_plan_installments')).toEqual([]);
  });
});

describe('the old state, for contrast: period 1 left pending', () => {
  it('was chased twice for one payment: as the invoice and as the instalment', async () => {
    const { service, scheduled } = serviceFor([firstPeriodInvoice], [firstPeriod('pending')]);

    await service.processOverdueItems();

    expect(scheduled.filter(row => row.invoiceId === 'inv-period-1')).toHaveLength(1);
    expect(scheduled.filter(row => row.installmentId === 'period-1')).toHaveLength(1);
  });
});

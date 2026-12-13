/**
 * A Money row with no booking behind it says so.
 *
 * Owner report 2026-12-11: INV-00013 (Tal Omer, "Clean4U office based card
 * pay") had no booking, yet its row led with the client and the service
 * exactly like a booking order, and read as one. It now carries
 * "Invoice · not part of a booking" on the row and in the order drawer.
 *
 * Not on: an invoice grouped under a booking, a plan charge grouped under its
 * booking by the Money route, or a loose card payment. A plan with no booking
 * at all gets its own wording.
 *
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PAYMENT_KEEPS_ITS_BOOKING_WORKPLAN.md
 */

import fs from 'fs';
import path from 'path';

import { buildMoneyItems, type MoneyInvoice, type MoneyTransaction } from '@/lib/payments/moneyItems';
import { lendPlanChargesTheirBooking } from '@/lib/payments/planChargeBooking';
import { notInBooking, NOT_IN_BOOKING_KEY } from '@/lib/payments/moneyRowOrigin';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

const BOOKING = 'booking-1';
const bookings = [{ id: BOOKING, title: 'Session', startTime: '2026-12-08T10:00:00.000Z', contactId: 'c-1' }];

const invoice = (overrides: Partial<MoneyInvoice> = {}): MoneyInvoice => ({
  id: 'inv-13',
  invoice_number: 'INV-00013',
  amount: 120,
  currency: 'USD',
  status: 'sent',
  created_at: '2026-12-01T09:00:00.000Z',
  contact_id: 'c-1',
  booking_id: null,
  client_name: 'Tal Omer',
  line_items: [{ description: 'Clean4U office based card pay' }],
  ...overrides,
} as MoneyInvoice);

const planCharge: MoneyTransaction = {
  id: 'tx-plan-1',
  amount: 100,
  currency: 'USD',
  status: 'succeeded',
  booking_id: null,
  invoice_id: null,
  created_at: '2026-12-07T07:28:40.370Z',
  paid_at: '2026-12-07T07:28:40.370Z',
  metadata: { source: 'payment_plan', installment_number: 1, installment_count: 2 },
};

const only = (items: ReturnType<typeof buildMoneyItems>) => {
  expect(items).toHaveLength(1);
  return items[0];
};

describe('notInBooking', () => {
  it('a standalone invoice: "invoice"', () => {
    const item = only(buildMoneyItems({ invoices: [invoice()], bookings }));
    expect(item.kind).toBe('standalone');
    expect(notInBooking(item)).toBe('invoice');
  });

  it('an invoice grouped under a booking order: nothing', () => {
    const item = only(buildMoneyItems({ invoices: [invoice({ booking_id: BOOKING })], bookings }));
    expect(item.kind).toBe('booking');
    expect(notInBooking(item)).toBeNull();
  });

  it('an invoice whose booking was not loaded still belongs to a booking: nothing', () => {
    const item = only(buildMoneyItems({ invoices: [invoice({ booking_id: 'booking-not-loaded' })], bookings }));
    expect(notInBooking(item)).toBeNull();
  });

  it('a plan charge grouped under its booking by the Money route: nothing', () => {
    const lent = lendPlanChargesTheirBooking([planCharge], [{ booking_id: BOOKING, transaction_id: 'tx-plan-1' }]);
    const item = only(buildMoneyItems({ transactions: lent, bookings }));
    expect(notInBooking(item)).toBeNull();
  });

  it('a plan with no booking at all: "plan", its own wording', () => {
    const item = only(buildMoneyItems({ transactions: [planCharge], bookings }));
    expect(notInBooking(item)).toBe('plan');
  });

  it('a loose card payment with no invoice: nothing', () => {
    const loose = { ...planCharge, id: 'tx-loose', metadata: null };
    const item = only(buildMoneyItems({ transactions: [loose], bookings }));
    expect(notInBooking(item)).toBeNull();
  });
});

describe('the words', () => {
  it('exist in all three languages, with no em dash', () => {
    for (const [lang, dict] of [['en', en], ['he', he], ['es', es]] as const) {
      for (const key of Object.values(NOT_IN_BOOKING_KEY)) {
        const text = (dict as Record<string, string>)[key];
        expect(`${lang}:${key}:${typeof text}`).toBe(`${lang}:${key}:string`);
        expect(text).not.toContain('—');
      }
    }
  });
});

describe('where they are shown', () => {
  const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

  it('under the client name on the Money row', () => {
    const page = read('components/business-os/money/MoneyFlowPage.tsx');
    expect(page).toContain("from '@/lib/payments/moneyRowOrigin'");
    expect(page).toMatch(/const origin = notInBooking\(item\)/);
    expect(page).toContain('data-testid="money-row-not-in-booking"');
  });

  it('near the top of the order drawer', () => {
    const drawer = read('components/business-os/money/MoneyOrderDrawer.tsx');
    expect(drawer).toContain("from '@/lib/payments/moneyRowOrigin'");
    const header = drawer.slice(drawer.indexOf('<SheetTitle'), drawer.indexOf('</header>'));
    expect(header).toContain('data-testid="money-drawer-not-in-booking"');
  });
});

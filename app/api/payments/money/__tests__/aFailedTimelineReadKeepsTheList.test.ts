/**
 * The order-timeline reads degrade; they never break the money list.
 *
 * `/api/payments/money` reads three extra things for the expanded order card:
 * the reminder settings (with agent coverage), the quotes behind orders and
 * the meetings behind per-meeting plans. Each failing, or throwing, must leave
 * the list exactly as it was and send `reminders: null`, so the card simply
 * leaves those steps out. And for one contact (`contact_id`, the CRM drawer)
 * the reminder and quote reads are not made at all.
 *
 * Every seam is mocked: no database, no network.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';

jest.mock('@/lib/auth', () => ({ getUser: async () => ({ id: USER }) }));

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { createLogger: () => ({ ...logger, child: () => logger }) };
});

/** A chain that answers every table: one invoice, nothing else. */
jest.mock('@/lib/supabaseServer', () => {
  const rows: Record<string, unknown[]> = {
    payment_invoices: [
      {
        id: 'inv-1',
        invoice_number: 'INV-00001',
        amount: 100,
        currency: 'USD',
        status: 'sent',
        due_date: '2099-01-01',
        paid_at: null,
        created_at: '2026-12-01T10:00:00Z',
        contact_id: null,
        booking_id: null,
        refunded_amount: 0,
        line_items: [{ description: 'Coaching' }],
      },
    ],
  };
  const chain = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'in', 'or']) builder[method] = () => builder;
    builder.maybeSingle = () => Promise.resolve({ data: null, error: null });
    builder.then = (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) =>
      Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve, reject);
    return builder;
  };
  return { supabaseServer: { from: (table: string) => chain(table) } };
});

const getReminderSchedule = jest.fn();
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { getReminderSchedule: (...a: unknown[]) => getReminderSchedule(...a) },
}));

const agentCoverage = jest.fn();
jest.mock('@/lib/business-os/gaps/coverage', () => ({ agentCoverage: (...a: unknown[]) => agentCoverage(...a) }));

const findAcceptedQuoteDates = jest.fn();
jest.mock('@/lib/repositories/ProposalRepository', () => ({
  proposalRepository: { findAcceptedQuoteDates: (...a: unknown[]) => findAcceptedQuoteDates(...a) },
}));

jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { findMeetingsByIds: async () => ({ data: null, error: new Error('boom') }) },
}));

/* The windows are not under test here; the real module pulls the registries in. */
jest.mock('@/lib/business-os/jobs/senderOrder', () => ({ invoiceChaseOrder: () => [] }));

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/payments/money/route';

beforeEach(() => {
  getReminderSchedule.mockReset();
  agentCoverage.mockReset();
  findAcceptedQuoteDates.mockReset();
});

describe('a failed timeline read keeps the money list', () => {
  it('a failed reminder read and a throwing coverage read: the list is intact, reminders null', async () => {
    getReminderSchedule.mockResolvedValue({ data: null, error: new Error('db down') });
    agentCoverage.mockRejectedValue(new Error('coverage down'));
    findAcceptedQuoteDates.mockRejectedValue(new Error('quotes down'));

    const response = await GET(new NextRequest('http://localhost/api/payments/money?filter=all'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0].entries[0].invoiceNumber).toBe('INV-00001');
    expect(body.data.reminders).toBeNull();
  });

  it('for one contact (the CRM drawer) the reminder and quote reads are not made', async () => {
    const response = await GET(new NextRequest(`http://localhost/api/payments/money?contact_id=${CONTACT}`));
    const body = await response.json();

    expect(body.success).toBe(true);
    expect(body.data.reminders).toBeNull();
    expect(getReminderSchedule).not.toHaveBeenCalled();
    expect(agentCoverage).not.toHaveBeenCalled();
    expect(findAcceptedQuoteDates).not.toHaveBeenCalled();
  });
});

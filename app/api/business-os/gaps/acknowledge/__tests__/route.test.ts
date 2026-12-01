/**
 * POST /api/business-os/gaps/acknowledge — "Understood" on a late invoice the
 * platform is still chasing.
 *
 * Records the owner's acknowledgement as a client activity on that invoice, so
 * the gaps route can hide the row while the invoice is still being chased.
 * Happy path, auth failure and invalid input, plus the two refusals that keep
 * an acknowledgement from landing on the wrong record.
 */

import { NextRequest } from 'next/server';
import { POST } from '../route';

const findInvoice = jest.fn();
const createActivity = jest.fn();
const findLanguage = jest.fn();

jest.mock('@/lib/auth', () => ({ getUser: jest.fn() }));
jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: { findById: (...args: unknown[]) => findInvoice(...args) },
}));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { create: (...args: unknown[]) => createActivity(...args) },
}));
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findLanguage: (...args: unknown[]) => findLanguage(...args) },
}));
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: jest.fn(() => Promise.resolve()) }) },
}));

import { getUser } from '@/lib/auth';

const INVOICE = '11111111-2222-3333-4444-555555555555';

function post(body: unknown) {
  return new NextRequest('http://localhost/api/business-os/gaps/acknowledge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  (getUser as jest.Mock).mockResolvedValue({ id: 'user-1' });
  findInvoice.mockResolvedValue({
    data: { id: INVOICE, contact_id: 'contact-1', invoice_number: 'INV-00027' },
    error: null,
  });
  findLanguage.mockResolvedValue({ data: 'en', error: null });
  createActivity.mockResolvedValue({ data: { id: 'act-1' }, error: null });
});

describe('POST /api/business-os/gaps/acknowledge', () => {
  it('records the acknowledgement on the invoice, for its client', async () => {
    const response = await POST(post({ invoiceId: INVOICE }));

    expect(response.status).toBe(200);
    expect(findInvoice).toHaveBeenCalledWith(INVOICE, 'user-1');
    expect(createActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        contact_id: 'contact-1',
        activity_type: 'invoice_chase_acknowledged',
        source_entity_id: INVOICE,
      })
    );
  });

  it('refuses a caller who is not signed in', async () => {
    (getUser as jest.Mock).mockResolvedValue(null);

    const response = await POST(post({ invoiceId: INVOICE }));

    expect(response.status).toBe(401);
    expect(createActivity).not.toHaveBeenCalled();
  });

  it('refuses a body without a valid invoice id', async () => {
    const response = await POST(post({ invoiceId: 'not-a-uuid' }));

    expect(response.status).toBe(400);
    expect(findInvoice).not.toHaveBeenCalled();
    expect(createActivity).not.toHaveBeenCalled();
  });

  it('refuses an invoice that is not this owner’s', async () => {
    /* The repository scopes by user, so another owner's invoice reads as absent. */
    findInvoice.mockResolvedValue({ data: null, error: null });

    const response = await POST(post({ invoiceId: INVOICE }));

    expect(response.status).toBe(404);
    expect(createActivity).not.toHaveBeenCalled();
  });

  it('refuses an invoice with no client, which has nowhere to record it', async () => {
    findInvoice.mockResolvedValue({
      data: { id: INVOICE, contact_id: null, invoice_number: 'INV-00027' },
      error: null,
    });

    const response = await POST(post({ invoiceId: INVOICE }));

    expect(response.status).toBe(400);
    expect(createActivity).not.toHaveBeenCalled();
  });
});

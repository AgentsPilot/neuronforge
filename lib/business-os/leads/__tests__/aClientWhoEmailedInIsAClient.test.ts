/**
 * Both sides of CR5a-2 at a real send-time call site (`sendBookingLink`, which
 * the lead chaser and every `contacts.invite` agent reach).
 *
 *   stranger  tagged `email-enquiry`, never booked, paid or written to: the
 *             automatic invite is refused `owner_only` through the gate (OQ-14)
 *   client    the same tag, but they have since booked: the rebook / win-back
 *             invite is NOT refused, and the gate's email-enquiry rule is not asked
 *   owner     the press is recorded through the gate as `owner`, stranger or not
 */

const mockGate = jest.fn();
const mockStillAStranger = jest.fn();

jest.mock('@/lib/business-os/jobs/preSendGate', () => ({
  ...jest.requireActual('@/lib/business-os/jobs/preSendGate'),
  preSendGate: (...a: unknown[]) => mockGate(...a),
}));
jest.mock('@/lib/business-os/leads/stillAStranger', () => ({
  stillAStranger: (...a: unknown[]) => mockStillAStranger(...a),
}));
jest.mock('@/lib/notifications/emailTransport', () => ({ sendEmail: jest.fn() }));
/* The tagged contact, read user-scoped; no stage, so the terminal-stage read is skipped. */
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: () => {
      const contact = { id: 'c-1', first_name: 'Noa', last_name: null, email: 'noa@example.com', stage: null, source: null, tags: ['email-enquiry'] };
      const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: contact, error: null }) };
      for (const m of ['select', 'eq']) chain[m] = () => chain;
      return chain;
    },
  },
}));
/* Past the email-enquiry rule, the send stops at "no booking page", which is enough to show it was not refused. */
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: async () => ({ data: null, error: null }) },
}));
jest.mock('@/lib/branding/platformSite', () => ({ resolveBookingUrl: async () => null }));

import { sendBookingLink } from '@/lib/services/LeadBookingLinkService';

const USER = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  mockGate.mockReset();
  mockStillAStranger.mockReset();
});

it('a stranger who emailed in is refused for an automatic invite (OQ-14)', async () => {
  mockStillAStranger.mockResolvedValue(true);
  mockGate.mockResolvedValue({ verdict: 'refuse', decisionId: 'd-1', reasons: ['owner_only:email_enquiry'], defer: false });

  const outcome = await sendBookingLink('c-1', USER, { trigger: 'automated', reminder: true, sender: 'agent:rebook_quiet_clients', jobId: 'client_rebook' });

  expect(outcome).toEqual({ ok: false, reason: 'owner_only' });
  expect(mockGate).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'email_enquiry', sender: 'agent:rebook_quiet_clients' }));
});

it('the same tagged contact, now a client, is invited like any client', async () => {
  mockStillAStranger.mockResolvedValue(false);

  const outcome = await sendBookingLink('c-1', USER, { trigger: 'automated', reminder: true, sender: 'agent:rebook_quiet_clients', jobId: 'client_rebook' });

  expect(mockStillAStranger).toHaveBeenCalledWith(USER, 'c-1');
  expect(mockGate).not.toHaveBeenCalled();
  expect(outcome).toEqual({ ok: false, reason: 'no_booking_url' });
});

it('the owner\'s press is an owner send, and is never asked whether they are a stranger', async () => {
  mockGate.mockResolvedValue({ verdict: 'owner', decisionId: 'd-2', reasons: ['owner_press'], defer: false });

  await sendBookingLink('c-1', USER, { trigger: 'owner', sender: 'owner', jobId: 'lead_enquiry' });

  expect(mockStillAStranger).not.toHaveBeenCalled();
  expect(mockGate).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'email_enquiry', sender: 'owner' }));
});

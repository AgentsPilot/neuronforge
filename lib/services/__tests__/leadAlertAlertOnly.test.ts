/**
 * The email-enquiry alert is ALERT ONLY (Learning Loop Phase A, slice 3;
 * requirement A4-R1, A4-R2, A4-R5; SA C-9 / R-8; owner decision OQ-14).
 *
 * `notifyOwnerOfEmailEnquiry` sends the owner the same new-enquiry email a
 * website lead gets, with one "Source: Email enquiry" row, and nothing else:
 * no model call (`recommendLeadReply`, `runAiAction`), no queued
 * `lead_responses` invite, no event-rail write. It respects
 * `lead_alert_email_enabled`. The website path is unchanged apart from now
 * also writing the one-alert-per-person claim (SA W-Q7).
 *
 * Everything outside the service is mocked: no network, no DB, no email.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

/* The switch read, configurable per test. Every other read resolves empty. */
let mockToggleRow: { lead_alert_email_enabled: boolean } | null = null;
jest.mock('@/lib/supabaseServer', () => {
  const chain = (table: string): Record<string, unknown> => {
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'maybeSingle') {
            return async () => ({ data: table === 'business_profiles' ? mockToggleRow : null, error: null });
          }
          if (prop === 'then') {
            return (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null });
          }
          return () => builder;
        },
      }
    );
    return builder;
  };
  return {
    supabaseServer: {
      from: (table: string) => chain(table),
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'owner@example.com' } } }) } },
    },
  };
});

const mockSendEmail = jest.fn(async (_args: unknown) => ({ sent: true, provider: 'test' }));
jest.mock('@/lib/notifications/emailTransport', () => ({
  sendEmail: (args: unknown) => mockSendEmail(args),
}));
jest.mock('@/lib/email/branding', () => ({ resolveEmailBranding: jest.fn(async () => ({})) }));
const mockTemplate = jest.fn((_data: Record<string, unknown>) => ({ subject: 's', html: 'h' }));
jest.mock('@/lib/email/templates/new-enquiry', () => ({
  generateNewEnquiryEmail: (data: Record<string, unknown>) => mockTemplate(data),
}));
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: jest.fn(async () => ({ data: { language: 'he' } })) },
}));
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingServiceRepository: { listAll: jest.fn(async () => ({ data: [] })) },
}));
const mockEnqueue = jest.fn(async () => ({ data: null, error: null }));
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({
  leadResponseRepository: { enqueue: () => mockEnqueue() },
}));
const mockClaim = jest.fn(async (_input: unknown) => ({ data: { claimed: true, activityId: 'a1' }, error: null }));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { claimLeadAlert: (input: unknown) => mockClaim(input) },
}));
const mockResolveBookingUrl = jest.fn(async () => 'https://example.com/book');
jest.mock('@/lib/branding/platformSite', () => ({
  resolveBookingUrl: () => mockResolveBookingUrl(),
}));
jest.mock('@/lib/business-os/leads/leadReplyCandidates', () => ({
  buildLeadReplyCandidates: jest.fn(() => [
    { kind: 'booking_page', label: 'Book a session', url: 'https://example.com/book' },
  ]),
}));
const mockRecommend = jest.fn(async () => null);
jest.mock('@/lib/business-os/leads/LeadReplyRecommender', () => ({
  recommendLeadReply: () => mockRecommend(),
}));
const mockRunAiAction = jest.fn(async (_ctx: unknown, fn: (h: { markFailed: () => void }) => unknown) =>
  fn({ markFailed: () => undefined })
);
jest.mock('@/lib/business-os/llm/aiActionAudit', () => ({
  runAiAction: (ctx: unknown, fn: (h: { markFailed: () => void }) => unknown) => mockRunAiAction(ctx, fn),
}));
jest.mock('@/lib/business-os/llm/callCatalog', () => ({ newBosGroupId: () => 'group-1' }));
const mockEmit = jest.fn(async () => undefined);
jest.mock('@/lib/business-os/insight/events/BusinessEventService', () => ({
  businessEventService: { emit: () => mockEmit() },
}));
jest.mock('@/lib/business-os/gaps/automations', () => ({ automationById: () => ({ delayHours: 0.25 }) }));

import { notifyOwnerOfEmailEnquiry, notifyOwnerOfLead } from '@/lib/services/LeadAlertService';

const OWNER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';

const enquiry = {
  ownerId: OWNER,
  contactId: CONTACT,
  contactName: 'Dana',
  contactEmail: 'dana@example.com',
  message: 'Do you have time next week?',
};

/** Let the non-awaited event-rail promises settle before asserting on them. */
const settle = () => new Promise(resolve => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
  mockToggleRow = null;
});

describe('the email path is alert only', () => {
  it('sends the owner exactly one email, to the account address', async () => {
    const result = await notifyOwnerOfEmailEnquiry(enquiry);
    await settle();

    expect(result).toEqual({ sent: true });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0]).toMatchObject({ to: ['owner@example.com'] });
  });

  it('makes no model call and queues no invite', async () => {
    await notifyOwnerOfEmailEnquiry(enquiry);
    await settle();

    expect(mockRecommend).not.toHaveBeenCalled();
    expect(mockRunAiAction).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
    /* Not even the preparation for one. */
    expect(mockResolveBookingUrl).not.toHaveBeenCalled();
  });

  it('writes nothing to the event rail and leaves the claim to its caller', async () => {
    await notifyOwnerOfEmailEnquiry(enquiry);
    await settle();

    expect(mockEmit).not.toHaveBeenCalled();
    expect(mockClaim).not.toHaveBeenCalled();
  });

  it('renders the enquiry email with the email source and a link to the contact', async () => {
    await notifyOwnerOfEmailEnquiry(enquiry);

    expect(mockTemplate).toHaveBeenCalledTimes(1);
    const data = mockTemplate.mock.calls[0][0];
    expect(data.kind).toBe('enquiry');
    expect(data.channel).toBe('email');
    expect(String(data.contactUrl)).toContain(CONTACT);
  });

  it('respects the switch: alerts off means nothing is sent', async () => {
    mockToggleRow = { lead_alert_email_enabled: false };

    const result = await notifyOwnerOfEmailEnquiry(enquiry);

    expect(result).toEqual({ sent: false, reason: 'disabled' });
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it('a failed send is reported as data, never thrown', async () => {
    mockSendEmail.mockResolvedValueOnce({ sent: false, provider: 'test' });
    await expect(notifyOwnerOfEmailEnquiry(enquiry)).resolves.toEqual({ sent: false, reason: 'send_failed' });
  });
});

describe('the website path keeps its behaviour', () => {
  it('still asks for a recommendation and renders with the website channel', async () => {
    await notifyOwnerOfLead({ ...enquiry, kind: 'enquiry' });
    await settle();

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockTemplate.mock.calls[0][0].channel).toBe('website');
    /* The reply path ran: the model was asked (it answered nothing here). */
    expect(mockRecommend).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalled();
  });

  it('writes the one-alert-per-person claim after sending (SA W-Q7)', async () => {
    await notifyOwnerOfLead({ ...enquiry, kind: 'enquiry' });

    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockClaim.mock.calls[0][0]).toMatchObject({
      userId: OWNER,
      contactId: CONTACT,
      channel: 'website',
      locale: 'he',
    });
  });

  it('a failing claim never changes the website result', async () => {
    mockClaim.mockResolvedValueOnce({ data: null, error: new Error('db down') } as never);
    await expect(notifyOwnerOfLead({ ...enquiry, kind: 'enquiry' })).resolves.toEqual({ sent: true });
  });

  it('writes no claim for a cancellation or a move', async () => {
    await notifyOwnerOfLead({ ...enquiry, kind: 'cancelled' });
    await notifyOwnerOfLead({ ...enquiry, kind: 'moved' });
    expect(mockClaim).not.toHaveBeenCalled();
  });
});

describe('the template: the email alert matches the website alert apart from the source label', () => {
  const { generateNewEnquiryEmail } = jest.requireActual('@/lib/email/templates/new-enquiry') as typeof import('@/lib/email/templates/new-enquiry');
  const { emailTranslations } = jest.requireActual('@/lib/email/templates/translations') as typeof import('@/lib/email/templates/translations');

  const base = {
    kind: 'enquiry' as const,
    contactName: 'Dana',
    contactEmail: 'dana@example.com',
    message: 'Hello',
    contactUrl: 'https://app.example/business-os/crm?contact=c1',
    settingsUrl: 'https://app.example/business-os',
    branding: { businessName: 'Test Practice', primaryColor: '#4F46E5', secondaryColor: '#818CF8' },
  };

  it.each([['en'], ['he'], ['es']] as const)('%s: same subject, one extra row naming the source', (locale) => {
    const web = generateNewEnquiryEmail({ ...base, locale });
    const mail = generateNewEnquiryEmail({ ...base, locale, channel: 'email' });
    const t = emailTranslations.newEnquiry;

    expect(mail.subject).toBe(web.subject);
    expect(mail.html).toContain(t.sourceEmail[locale]);
    expect(web.html).not.toContain(t.sourceEmail[locale]);
    /* The website alert is byte-for-byte what it was without a channel. */
    expect(generateNewEnquiryEmail({ ...base, locale, channel: 'website' }).html).toBe(web.html);
  });

  it('every new label speaks every language, with no em dash', () => {
    const t = emailTranslations.newEnquiry;
    for (const entry of [t.sourceLabel, t.sourceEmail]) {
      for (const locale of ['en', 'he', 'es'] as const) {
        expect(entry[locale].trim().length).toBeGreaterThan(0);
        expect(entry[locale]).not.toContain('—');
      }
    }
  });
});

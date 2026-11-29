/**
 * U-8: the plan-cancel email's "Questions?" line reads the `support_email`
 * setting through the production wiring (SUPPORT_EMAIL_CONFIG; product owner
 * 2026-11-28). The real deps, the real resolver and the real composer run;
 * every repository, the view, the audit and the transport are mocked, so no
 * test reaches the network.
 *
 * Proves: the configured value appears in the email, the default appears when
 * the value is missing (or unreadable, or invalid), and the
 * sender-not-configured refusal is unchanged (the setting is not even read).
 *
 * Reserved example domains only; the default is imported, never retyped.
 */

const mockGetByKey = jest.fn();
jest.mock('@/lib/repositories/SystemConfigRepository', () => ({
  systemConfigRepository: { getByKey: (...a: unknown[]) => mockGetByKey(...a) },
}));

// The identity read runs through the real repository, at the service-role
// client's auth admin seam (as route.d4a.qa.test.ts does), so this file never
// names that repository: its callers guard keeps an allow-list of who may.
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { id, email: 'owner@customer.example', created_at: '2026-01-01T00:00:00Z' } }, error: null }),
      },
    },
  },
}));
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findLanguage: async () => ({ data: 'en', error: null }) },
}));
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: {
    findPreferredLanguage: async () => ({ data: null, error: null }),
    findTimezone: async () => ({ data: 'UTC', error: null }),
  },
}));
jest.mock('@/lib/business-os/entitlements/planEndingView', () => ({
  readPlanEndingView: async (input: { endsAt: string }) => ({ kind: 'unknown', endsAt: input.endsAt }),
}));
jest.mock('@/lib/services/AuditTrailService', () => jest.requireActual('@/tests/helpers/silentAuditTrail'));

const mockSent: Array<{ text: string; html: string }> = [];
let mockSender: string | undefined = 'notifications@team.example';
jest.mock('@/lib/notifications/emailTransport', () => ({
  platformSenderAddress: () => mockSender,
  sendEmail: async (params: { text: string; html: string }) => {
    mockSent.push(params);
    return { sent: true, provider: 'resend' };
  },
}));

import { DEFAULT_SUPPORT_EMAIL, SUPPORT_EMAIL_CONFIG_KEY } from '@/lib/business-os/supportContact';
import { sendPlanCancelEmail, type PlanCancelEmailInput } from '../planCancelEmail';
import { buildPlanCancelReminderEmailDeps } from '../planCancelEmailDeps';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const CONFIGURED = 'name@team.example';

const lines: Array<{ level: string; context: Record<string, unknown>; message: string }> = [];
const logger = {
  debug: (context: Record<string, unknown>, message: string) => lines.push({ level: 'debug', context, message }),
  info: (context: Record<string, unknown>, message: string) => lines.push({ level: 'info', context, message }),
  warn: (context: Record<string, unknown>, message: string) => lines.push({ level: 'warn', context, message }),
  error: (context: Record<string, unknown>, message: string) => lines.push({ level: 'error', context, message }),
};

function input(overrides: Partial<PlanCancelEmailInput> = {}): PlanCancelEmailInput {
  return {
    event: 'cancelled',
    userId: ACCOUNT,
    date: '2026-12-30T12:00:00.000Z',
    subscriptionId: 'sub_own',
    livemode: false,
    correlationId: 'corr-1',
    ...overrides,
  };
}

/** The production wiring, with the switch read as on (the flag is an env read, out of scope here). */
function send(overrides: Partial<PlanCancelEmailInput> = {}) {
  const deps = { ...buildPlanCancelReminderEmailDeps({ accountId: ACCOUNT, logger }), isEnabled: () => true };
  return sendPlanCancelEmail(input(overrides), deps);
}

beforeEach(() => {
  lines.length = 0;
  mockSent.length = 0;
  mockSender = 'notifications@team.example';
  mockGetByKey.mockReset();
});

describe('U-8: the plan-cancel support line reads support_email', () => {
  it('the configured value appears in the email, text and HTML, and the sender does not', async () => {
    mockGetByKey.mockResolvedValue({ data: { key: SUPPORT_EMAIL_CONFIG_KEY, value: CONFIGURED }, error: null });

    expect(await send()).toEqual({ outcome: 'sent' });
    expect(mockSent).toHaveLength(1);
    expect(mockSent[0].text).toContain(CONFIGURED);
    expect(mockSent[0].html).toContain(CONFIGURED);
    expect(`${mockSent[0].text} ${mockSent[0].html}`).not.toContain('notifications@team.example');
    expect(mockGetByKey).toHaveBeenCalledTimes(1);
    expect(mockGetByKey).toHaveBeenCalledWith(SUPPORT_EMAIL_CONFIG_KEY);
  });

  it.each([
    ['missing', () => Promise.resolve({ data: null, error: null })],
    ['empty', () => Promise.resolve({ data: { key: SUPPORT_EMAIL_CONFIG_KEY, value: '' }, error: null })],
    ['invalid', () => Promise.resolve({ data: { key: SUPPORT_EMAIL_CONFIG_KEY, value: 'a@team.example, b@team.example' }, error: null })],
    ['read_error', () => Promise.reject(new Error('socket hang up'))],
  ])('the default appears when the value is %s, and the email is still sent', async (_label, impl) => {
    mockGetByKey.mockImplementation(impl);

    expect(await send()).toEqual({ outcome: 'sent' });
    expect(mockSent[0].text).toContain(DEFAULT_SUPPORT_EMAIL);
    expect(mockSent[0].html).toContain(DEFAULT_SUPPORT_EMAIL);
  });

  it('the sender-not-configured refusal is unchanged: not sent, one alert line, and the setting is never read', async () => {
    mockSender = undefined;
    mockGetByKey.mockResolvedValue({ data: { key: SUPPORT_EMAIL_CONFIG_KEY, value: CONFIGURED }, error: null });

    expect(await send()).toEqual({ outcome: 'not_sent', reason: 'sender_not_configured' });
    expect(mockSent).toEqual([]);
    expect(mockGetByKey).not.toHaveBeenCalled();
    const errors = lines.filter((line) => line.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].context).toMatchObject({ alert: true, reason: 'sender_not_configured' });
  });

  it('no support address reaches a log line', async () => {
    mockGetByKey.mockResolvedValue({ data: { key: SUPPORT_EMAIL_CONFIG_KEY, value: 'Team <name@team.example>' }, error: null });

    await send();
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('team.example');
    expect(logged).not.toContain(DEFAULT_SUPPORT_EMAIL);
    // The invalid value was refused with a warn line naming the key and the reason only.
    expect(lines.some((line) => line.level === 'warn' && line.context.reason === 'invalid' && line.context.key === SUPPORT_EMAIL_CONFIG_KEY)).toBe(true);
  });
});

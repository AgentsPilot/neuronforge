/**
 * U-1: the contact route's team notification goes to the `support_email`
 * config value, with `DEFAULT_SUPPORT_EMAIL` as the fallback
 * (SUPPORT_EMAIL_CONFIG SE-2, SE-4, SA C-7). The real route and the real
 * resolver run; the config read is mocked at the repository seam, and the
 * limiter, the message repository and the shared transport are mocked as in
 * route.test.ts. The recipient allow-list now lives in the shared transport
 * (contact inbox standard), so it is that module's tests, not these.
 *
 * Reserved example domains only; the default is imported, never retyped.
 */

import { NextRequest } from 'next/server';

const mockLogged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => mockLogged.push(args);
  logger.child = () => logger;
  return { createLogger: () => logger };
});

jest.mock('@/lib/security/rateLimit', () => ({
  RATE_LIMITS: { create: { limit: 10, failureLimit: 10, windowSeconds: 900 } },
  rateLimit: jest.fn().mockResolvedValue({ allowed: true, hits: 1, degraded: false }),
  tooManyRequests: () => new Response(null, { status: 429 }),
}));

const mockCreate = jest.fn();
const mockMarkSent = jest.fn();
jest.mock('@/lib/repositories/ContactMessagesRepository', () => ({
  contactMessagesRepository: {
    createFromContactForm: (...args: unknown[]) => mockCreate(...args),
    markEmailSent: (...args: unknown[]) => mockMarkSent(...args),
  },
}));

const mockSendEmail = jest.fn();
jest.mock('@/lib/notifications/emailTransport', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

const mockGetByKey = jest.fn();
jest.mock('@/lib/repositories/SystemConfigRepository', () => ({
  systemConfigRepository: { getByKey: (...args: unknown[]) => mockGetByKey(...args) },
}));

import { POST } from '../route';
import { DEFAULT_SUPPORT_EMAIL, SUPPORT_EMAIL_CONFIG_KEY } from '@/lib/business-os/supportContact';

const VISITOR = 'visitor.person@customer.example';
const CONFIGURED = 'name@team.example';

function configRow(value: unknown) {
  return { data: { key: SUPPORT_EMAIL_CONFIG_KEY, value }, error: null };
}

function post(): Promise<Response> {
  return POST(
    new NextRequest('http://localhost/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Visitor', email: VISITOR, message: 'Hello there' }),
    })
  );
}

const sentTo = (): string[][] => mockSendEmail.mock.calls.map((call) => (call[0] as { to: string[] }).to);

/** One read, for the fixed key, after the save; no address logged. */
function expectReadAfterSaveAndNoAddressLogged(): void {
  expect(mockGetByKey).toHaveBeenCalledTimes(1);
  expect(mockGetByKey).toHaveBeenCalledWith(SUPPORT_EMAIL_CONFIG_KEY);
  expect(mockGetByKey.mock.invocationCallOrder[0]).toBeGreaterThan(mockCreate.mock.invocationCallOrder[0]);
  const logged = JSON.stringify(mockLogged);
  expect(logged).not.toContain(CONFIGURED);
  expect(logged).not.toContain(DEFAULT_SUPPORT_EMAIL);
}

beforeEach(() => {
  mockLogged.length = 0;
  mockCreate.mockResolvedValue({ data: { id: 'msg-1' }, error: null });
  mockMarkSent.mockResolvedValue({ data: true, error: null });
  mockSendEmail.mockResolvedValue({ sent: true, provider: 'resend' });
});

afterEach(() => {
  jest.clearAllMocks();
  mockGetByKey.mockReset();
});

describe('POST /api/contact team notification goes to the support address from config (U-1)', () => {
  it('key set: the one notification goes to the configured address, reply-to unchanged', async () => {
    mockGetByKey.mockResolvedValue(configRow(CONFIGURED));

    const response = await post();

    expect(response.status).toBe(200);
    expect((await response.json()).emailSent).toBe(true);
    expect(sentTo()).toEqual([[CONFIGURED]]);
    expect(mockSendEmail.mock.calls[0][0]).toMatchObject({ replyTo: VISITOR });
    expectReadAfterSaveAndNoAddressLogged();
  });

  it('key missing: the notification goes to the default', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: null });

    await post();

    expect(sentTo()).toEqual([[DEFAULT_SUPPORT_EMAIL]]);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it.each([[''], ['   '], [null]])('key empty (%j): the notification goes to the default', async (value) => {
    mockGetByKey.mockResolvedValue(configRow(value));

    await post();

    expect(sentTo()).toEqual([[DEFAULT_SUPPORT_EMAIL]]);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it.each([
    ['returns an error', () => Promise.resolve({ data: null, error: new Error('connection refused') })],
    ['rejects', () => Promise.reject(new Error('socket hang up'))],
  ])('the read %s: saved, 200, notification to the default', async (_label, impl) => {
    mockGetByKey.mockImplementation(impl);

    const response = await post();

    expect(response.status).toBe(200);
    expect((await response.json()).emailSent).toBe(true);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(sentTo()).toEqual([[DEFAULT_SUPPORT_EMAIL]]);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it.each([
    ['a list', 'a@team.example, b@team.example'],
    ['a display name', 'Team <name@team.example>'],
    ['a line break', 'name@team.example\r\nBcc: x@team.example'],
    ['not a string', 42],
  ])('an invalid value (%s): the notification goes to the default', async (_label, value) => {
    mockGetByKey.mockResolvedValue(configRow(value));

    await post();

    expect(sentTo()).toEqual([[DEFAULT_SUPPORT_EMAIL]]);
    expectReadAfterSaveAndNoAddressLogged();
    expect(JSON.stringify(mockLogged)).not.toContain('team.example');
  });

  it('the save fails: no config read and nothing sent', async () => {
    mockCreate.mockResolvedValue({ data: null, error: new Error('db down') });

    const response = await post();

    expect(response.status).toBe(500);
    expect(mockGetByKey).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

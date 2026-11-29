/**
 * U-1: the contact route's team notification goes to the `support_email`
 * config value, with `DEFAULT_SUPPORT_EMAIL` as the fallback
 * (SUPPORT_EMAIL_CONFIG SE-2, SE-4, SE-11, SA C-7). The real route and the
 * real resolver run; the config read is mocked at the repository seam, the
 * transport and the message insert are mocked as in route.allowList.test.ts.
 *
 * Reserved example domains only; the default is imported, never retyped.
 */

import { NextRequest } from 'next/server';

const mockSendMail = jest.fn().mockResolvedValue({ messageId: 'g-1' });
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: { createTransport: jest.fn(() => ({ sendMail: mockSendMail })) },
}));

const mockInsertSingle = jest.fn();
const mockUpdateEq = jest.fn().mockResolvedValue({ error: null });
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      insert: () => ({ select: () => ({ single: mockInsertSingle }) }),
      update: () => ({ eq: mockUpdateEq }),
    }),
  }),
}));

const mockGetByKey = jest.fn();
jest.mock('@/lib/repositories/SystemConfigRepository', () => ({
  systemConfigRepository: { getByKey: (...args: unknown[]) => mockGetByKey(...args) },
}));

const mockCheck = jest.fn();
jest.mock('@/lib/email/recipientAllowList', () => {
  const actual = jest.requireActual('@/lib/email/recipientAllowList');
  return {
    ...actual,
    checkOutboundRecipients: (...args: unknown[]) => {
      mockCheck(...args);
      return actual.checkOutboundRecipients(...args);
    },
  };
});

const mockLogged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => mockLogged.push(args);
  logger.child = () => logger;
  return { createLogger: () => logger, logger };
});

import { POST } from '../route';
import { DEFAULT_SUPPORT_EMAIL, SUPPORT_EMAIL_CONFIG_KEY } from '@/lib/business-os/supportContact';

const ENV = { ...process.env };
const VISITOR = 'visitor.person@customer.example';
const CONFIGURED = 'name@team.example';

function setEnv(vercelEnv: string | undefined, list: string | undefined): void {
  process.env = { ...ENV };
  delete process.env.VERCEL_ENV;
  delete process.env.EMAIL_RECIPIENT_ALLOWLIST;
  if (vercelEnv !== undefined) process.env.VERCEL_ENV = vercelEnv;
  if (list !== undefined) process.env.EMAIL_RECIPIENT_ALLOWLIST = list;
}

function configRow(value: unknown) {
  return { data: { key: SUPPORT_EMAIL_CONFIG_KEY, value }, error: null };
}

function post(): Promise<Response> {
  return POST(
    new NextRequest('http://localhost/api/contact', {
      method: 'POST',
      body: JSON.stringify({ name: 'Visitor', email: VISITOR, message: 'Hello there' }),
    })
  );
}

const sent = () => mockSendMail.mock.calls.map((call) => call[0] as { to: string; replyTo?: string });
const recipientsSent = (): string[] => sent().map((mail) => mail.to);

/** One read, for the fixed key, after the insert; no address logged. */
function expectReadAfterSaveAndNoAddressLogged(): void {
  expect(mockGetByKey).toHaveBeenCalledTimes(1);
  expect(mockGetByKey).toHaveBeenCalledWith(SUPPORT_EMAIL_CONFIG_KEY);
  expect(mockGetByKey.mock.invocationCallOrder[0]).toBeGreaterThan(mockInsertSingle.mock.invocationCallOrder[0]);
  const logged = JSON.stringify(mockLogged);
  expect(logged).not.toContain(CONFIGURED);
  expect(logged).not.toContain(DEFAULT_SUPPORT_EMAIL);
}

/** SE-11: the guard runs once per send, and the notification check names the resolved address. */
function expectGuardOncePerSend(teamInbox: string): void {
  expect(mockCheck).toHaveBeenCalledTimes(2);
  expect(mockCheck.mock.calls.map((call) => call[0])).toEqual([[VISITOR], [teamInbox]]);
}

beforeEach(() => {
  mockLogged.length = 0;
  mockInsertSingle.mockResolvedValue({ data: { id: 'msg-1' }, error: null });
});

afterEach(() => {
  process.env = { ...ENV };
  jest.clearAllMocks();
  mockGetByKey.mockReset();
});

describe('POST /api/contact team notification goes to the support address from config (U-1)', () => {
  it('production, key set: the notification goes to the configured address; confirmation and reply-to unchanged', async () => {
    setEnv('production', undefined);
    mockGetByKey.mockResolvedValue(configRow(CONFIGURED));

    const response = await post();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, messageId: 'msg-1', emailSent: true });
    expect(recipientsSent()).toEqual([VISITOR, CONFIGURED]);
    expect(sent()[1].replyTo).toBe(VISITOR);
    expectGuardOncePerSend(CONFIGURED);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it('production, key missing: the notification goes to the default', async () => {
    setEnv('production', undefined);
    mockGetByKey.mockResolvedValue({ data: null, error: null });

    const response = await post();

    expect(response.status).toBe(200);
    expect(recipientsSent()).toEqual([VISITOR, DEFAULT_SUPPORT_EMAIL]);
    expectGuardOncePerSend(DEFAULT_SUPPORT_EMAIL);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it.each([[''], ['   '], [null]])('production, key empty (%j): the notification goes to the default', async (value) => {
    setEnv('production', undefined);
    mockGetByKey.mockResolvedValue(configRow(value));

    await post();

    expect(recipientsSent()).toEqual([VISITOR, DEFAULT_SUPPORT_EMAIL]);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it.each([
    ['returns an error', () => Promise.resolve({ data: null, error: new Error('connection refused') })],
    ['rejects', () => Promise.reject(new Error('socket hang up'))],
  ])('production, the read %s: saved, 200, notification to the default', async (_label, impl) => {
    setEnv('production', undefined);
    mockGetByKey.mockImplementation(impl);

    const response = await post();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, messageId: 'msg-1', emailSent: true });
    expect(mockInsertSingle).toHaveBeenCalledTimes(1);
    expect(recipientsSent()).toEqual([VISITOR, DEFAULT_SUPPORT_EMAIL]);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it.each([
    ['a list', 'a@team.example, b@team.example'],
    ['a display name', 'Team <name@team.example>'],
    ['not a string', 42],
  ])('production, an invalid value (%s): the notification goes to the default', async (_label, value) => {
    setEnv('production', undefined);
    mockGetByKey.mockResolvedValue(configRow(value));

    await post();

    expect(recipientsSent()).toEqual([VISITOR, DEFAULT_SUPPORT_EMAIL]);
    expectReadAfterSaveAndNoAddressLogged();
    expect(JSON.stringify(mockLogged)).not.toContain('team.example');
  });

  it('non-production, the configured address is allow-listed: the notification is sent to it', async () => {
    setEnv('preview', CONFIGURED);
    mockGetByKey.mockResolvedValue(configRow(CONFIGURED));

    const body = await (await post()).json();

    expect(recipientsSent()).toEqual([CONFIGURED]);
    expect(body.emailSent).toBe(false);
    expectGuardOncePerSend(CONFIGURED);
    expectReadAfterSaveAndNoAddressLogged();
  });

  it('non-production, the configured address is not allow-listed: refused as today, message saved, counts only', async () => {
    setEnv('preview', 'someone@other.example');
    mockGetByKey.mockResolvedValue(configRow(CONFIGURED));

    const response = await post();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, messageId: 'msg-1', emailSent: false });
    expect(mockInsertSingle).toHaveBeenCalledTimes(1);
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(mockLogged.filter((args) => args[1] === 'Email not sent: recipient not on the allow-list')).toHaveLength(2);
    expectGuardOncePerSend(CONFIGURED);
    expectReadAfterSaveAndNoAddressLogged();
  });
});

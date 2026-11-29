/**
 * The never-throwing server read of the support address
 * (SUPPORT_EMAIL_CONFIG SE-4, SE-12, SA C-2).
 *
 * The repository seam is mocked; no test reaches the network. Reserved example
 * domains only; the default is imported, never retyped.
 */

const mockGetByKey = jest.fn();
jest.mock('@/lib/repositories/SystemConfigRepository', () => ({
  systemConfigRepository: { getByKey: (...args: unknown[]) => mockGetByKey(...args) },
}));

import { DEFAULT_SUPPORT_EMAIL, SUPPORT_EMAIL_CONFIG_KEY } from '@/lib/business-os/supportContact';
import { resolveSupportEmail, type SupportEmailLogger } from '@/lib/business-os/supportEmail';

const CONFIGURED = 'name@team.example';

describe('resolveSupportEmail', () => {
  const lines: Array<{ level: string; ctx: Record<string, unknown>; msg: string }> = [];
  const logger: SupportEmailLogger & { info: SupportEmailLogger['debug'] } = {
    debug: (ctx, msg) => lines.push({ level: 'debug', ctx, msg }),
    info: (ctx, msg) => lines.push({ level: 'info', ctx, msg }),
    warn: (ctx, msg) => lines.push({ level: 'warn', ctx, msg }),
    error: (ctx, msg) => lines.push({ level: 'error', ctx, msg }),
  };
  const context = { requestId: 'req-1' };

  const levels = (): string[] => lines.map((line) => line.level);
  const row = (value: unknown) => ({ data: { key: SUPPORT_EMAIL_CONFIG_KEY, value }, error: null });

  /** No address, configured or default, in any line. */
  function expectNoAddressLogged(configured?: string): void {
    const text = JSON.stringify(lines, (_k, v: unknown) => (v instanceof Error ? v.message : v));
    expect(text).not.toContain(DEFAULT_SUPPORT_EMAIL);
    expect(text).not.toContain('@');
    if (configured) expect(text).not.toContain(configured.trim());
  }

  beforeEach(() => {
    lines.length = 0;
    mockGetByKey.mockReset();
  });

  /** Every case makes one read, always of the fixed key. */
  function expectOneReadOfTheKey(): void {
    expect(mockGetByKey).toHaveBeenCalledTimes(1);
    expect(mockGetByKey).toHaveBeenCalledWith(SUPPORT_EMAIL_CONFIG_KEY);
  }

  it('R-1 returns a valid configured address, with no info, warn or error line', async () => {
    mockGetByKey.mockResolvedValue(row(`  ${CONFIGURED} `));

    await expect(resolveSupportEmail(logger, context)).resolves.toEqual({ address: CONFIGURED, source: 'config' });
    expect(levels()).toEqual([]);
    expectOneReadOfTheKey();
  });

  it('R-2 falls back when the row is missing, one debug line with the key and the reason', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: null });

    await expect(resolveSupportEmail(logger, context)).resolves.toEqual({
      address: DEFAULT_SUPPORT_EMAIL,
      source: 'missing',
    });
    expect(levels()).toEqual(['debug']);
    expect(lines[0].ctx).toEqual({ requestId: 'req-1', key: SUPPORT_EMAIL_CONFIG_KEY, reason: 'missing' });
    expectNoAddressLogged();
    expectOneReadOfTheKey();
  });

  it.each([[''], ['   '], [null]])('R-3 falls back when the value is %j, at debug', async (value) => {
    mockGetByKey.mockResolvedValue(row(value));

    await expect(resolveSupportEmail(logger, context)).resolves.toEqual({
      address: DEFAULT_SUPPORT_EMAIL,
      source: 'empty',
    });
    expect(levels()).toEqual(['debug']);
    expect(lines[0].ctx).toEqual({ requestId: 'req-1', key: SUPPORT_EMAIL_CONFIG_KEY, reason: 'empty' });
    expectNoAddressLogged();
    expectOneReadOfTheKey();
  });

  it.each([
    ['a comma list', 'a@team.example, b@team.example'],
    ['a display name', 'Team <name@team.example>'],
    ['a number', 7],
    ['an object', { address: CONFIGURED }],
  ])('R-4 falls back when the value is %s, one warn line', async (_label, value) => {
    mockGetByKey.mockResolvedValue(row(value));

    await expect(resolveSupportEmail(logger, context)).resolves.toEqual({
      address: DEFAULT_SUPPORT_EMAIL,
      source: 'invalid',
    });
    expect(levels()).toEqual(['warn']);
    expect(lines[0].ctx).toEqual({ requestId: 'req-1', key: SUPPORT_EMAIL_CONFIG_KEY, reason: 'invalid' });
    expectNoAddressLogged(typeof value === 'string' ? value : undefined);
    expectOneReadOfTheKey();
  });

  it('R-5 falls back when the read returns an error, one error line with err', async () => {
    const err = new Error('connection refused');
    mockGetByKey.mockResolvedValue({ data: null, error: err });

    await expect(resolveSupportEmail(logger, context)).resolves.toEqual({
      address: DEFAULT_SUPPORT_EMAIL,
      source: 'read_error',
    });
    expect(levels()).toEqual(['error']);
    expect(lines[0].ctx).toEqual({ requestId: 'req-1', key: SUPPORT_EMAIL_CONFIG_KEY, err, reason: 'read_error' });
    expectNoAddressLogged();
    expectOneReadOfTheKey();
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('socket hang up'))],
    [
      'throws',
      () => {
        throw new Error('boom');
      },
    ],
  ])('R-6 never rejects when the read %s', async (_label, impl) => {
    mockGetByKey.mockImplementation(impl);

    await expect(resolveSupportEmail(logger, context)).resolves.toEqual({
      address: DEFAULT_SUPPORT_EMAIL,
      source: 'read_error',
    });
    expect(levels()).toEqual(['error']);
    expect(lines[0].ctx.err).toBeInstanceOf(Error);
    expectNoAddressLogged();
    expectOneReadOfTheKey();
  });

  it('works without a log context', async () => {
    mockGetByKey.mockResolvedValue({ data: null, error: null });

    await expect(resolveSupportEmail(logger)).resolves.toEqual({ address: DEFAULT_SUPPORT_EMAIL, source: 'missing' });
    expect(lines[0].ctx).toEqual({ key: SUPPORT_EMAIL_CONFIG_KEY, reason: 'missing' });
  });

  it('R-7 no cache: two calls make two reads, and a changed row shows on the second (SE-12)', async () => {
    mockGetByKey.mockResolvedValueOnce(row(CONFIGURED)).mockResolvedValueOnce(row('help@team.example'));

    expect((await resolveSupportEmail(logger, context)).address).toBe(CONFIGURED);
    expect((await resolveSupportEmail(logger, context)).address).toBe('help@team.example');
    expect(mockGetByKey).toHaveBeenCalledTimes(2);
  });
});

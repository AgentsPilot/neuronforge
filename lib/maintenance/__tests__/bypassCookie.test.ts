/**
 * The maintenance bypass cookie signs, verifies, and fails closed
 * (maintenance mode MM-1; SA R-2, D-4; workplan §6.2).
 *
 * Web Crypto only, so these run unchanged in Jest's Node environment. The
 * secrets are made up.
 */

import { BYPASS_TTL_SECONDS, signBypassCookie, verifyBypassCookie } from '@/lib/maintenance/bypassCookie';

const SECRET = 'test-bypass-secret-0123456789-abcdefghij';
const OTHER_SECRET = 'another-bypass-secret-9876543210-zyxwvut';
const NOW = 1_800_000_000;

const original = process.env.MAINTENANCE_BYPASS_SECRET;

beforeEach(() => {
  process.env.MAINTENANCE_BYPASS_SECRET = SECRET;
});

afterEach(() => {
  if (original === undefined) delete process.env.MAINTENANCE_BYPASS_SECRET;
  else process.env.MAINTENANCE_BYPASS_SECRET = original;
});

async function issued(): Promise<string> {
  const signed = await signBypassCookie(NOW);
  if (!signed) throw new Error('expected a cookie');
  return signed.value;
}

it('round trip: a fresh cookie verifies, and has the v1.<expiry>.<base64url> shape', async () => {
  const signed = await signBypassCookie(NOW);
  expect(signed).not.toBeNull();
  expect(signed?.expiresAt).toBe(NOW + BYPASS_TTL_SECONDS);
  expect(signed?.value).toMatch(/^v1\.[0-9]+\.[A-Za-z0-9_-]{43}$/);
  expect(await verifyBypassCookie(signed?.value, NOW)).toBe(true);
  expect(await verifyBypassCookie(signed?.value, NOW + BYPASS_TTL_SECONDS - 1)).toBe(true);
});

it('expired by one second: refused', async () => {
  expect(await verifyBypassCookie(await issued(), NOW + BYPASS_TTL_SECONDS)).toBe(false);
});

it('an expiry further ahead than the lifetime allows: refused, even when validly signed', async () => {
  // Signed "now" from a clock far in the future, then checked against the real one.
  const value = await issued();
  expect(await verifyBypassCookie(value, NOW - 61)).toBe(false);
  expect(await verifyBypassCookie(value, NOW - 60)).toBe(true);
});

it('a tampered signature or expiry: refused', async () => {
  const value = await issued();
  const [version, expiry, signature] = value.split('.');
  const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
  expect(await verifyBypassCookie(`${version}.${expiry}.${flipped}`, NOW)).toBe(false);
  expect(await verifyBypassCookie(`${version}.${Number(expiry) - 1}.${signature}`, NOW)).toBe(false);
});

it('a cookie signed with another secret: refused', async () => {
  process.env.MAINTENANCE_BYPASS_SECRET = OTHER_SECRET;
  const foreign = await issued();
  process.env.MAINTENANCE_BYPASS_SECRET = SECRET;
  expect(await verifyBypassCookie(foreign, NOW)).toBe(false);
});

it.each([
  ['missing', undefined],
  ['31 characters (D-4)', 'x'.repeat(31)],
])('a %s secret: nothing is signed and nothing verifies', async (_label, secret) => {
  const value = await issued();
  if (secret === undefined) delete process.env.MAINTENANCE_BYPASS_SECRET;
  else process.env.MAINTENANCE_BYPASS_SECRET = secret;
  expect(await signBypassCookie(NOW)).toBeNull();
  expect(await verifyBypassCookie(value, NOW)).toBe(false);
});

it('garbage is refused and never throws', async () => {
  const value = await issued();
  const [, expiry, signature] = value.split('.');
  const garbage = [
    undefined,
    '',
    `v2.${expiry}.${signature}`,
    `v1.${expiry}`,
    `v1.${expiry}.${signature}.extra`,
    `v1.soon.${signature}`,
    `v1.${expiry}.${signature.slice(0, 42)}=`,
    `v1.${expiry}.${signature.slice(0, 42)}+`,
    '...',
  ];
  for (const candidate of garbage) {
    await expect(verifyBypassCookie(candidate, NOW)).resolves.toBe(false);
  }
});

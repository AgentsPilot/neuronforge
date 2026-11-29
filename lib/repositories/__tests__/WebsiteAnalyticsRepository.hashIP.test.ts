/**
 * hashIP has no fallback salt (PROD-1 P1; workplan section 10.3, SA N-3, B-7).
 *
 * The salt used to fall back to a constant in public source when
 * IP_HASH_SALT was unset, which protects nothing. Now a missing salt stores
 * no hash (null) and logs one error naming the variable, never a value.
 */

import crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

const mockError = jest.fn();
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    error: (...args: unknown[]) => mockError(...args),
  };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { hashIP, resetMissingIpHashSaltReportForTests } from '../WebsiteAnalyticsRepository';

const IP = '203.0.113.9';
const SALT_SENTINEL = 'salt-sentinel-value-7f3a9c';

function expected(ip: string, salt: string): string {
  return crypto.createHash('sha256').update(ip + salt).digest('hex').substring(0, 16);
}

const saved = process.env.IP_HASH_SALT;

beforeEach(() => {
  mockError.mockReset();
  resetMissingIpHashSaltReportForTests();
  delete process.env.IP_HASH_SALT;
});

afterAll(() => {
  if (saved === undefined) delete process.env.IP_HASH_SALT;
  else process.env.IP_HASH_SALT = saved;
});

describe('hashIP with a configured salt', () => {
  it('hashes with IP_HASH_SALT: 16 lowercase hex characters, deterministic', () => {
    process.env.IP_HASH_SALT = SALT_SENTINEL;
    const first = hashIP(IP);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(hashIP(IP)).toBe(first);
    expect(first).toBe(expected(IP, SALT_SENTINEL));
    expect(mockError).not.toHaveBeenCalled();
  });

  it('a different salt gives a different hash', () => {
    process.env.IP_HASH_SALT = SALT_SENTINEL;
    const a = hashIP(IP);
    process.env.IP_HASH_SALT = `${SALT_SENTINEL}-other`;
    expect(hashIP(IP)).not.toBe(a);
  });

  it('an explicit salt argument wins over the variable', () => {
    process.env.IP_HASH_SALT = SALT_SENTINEL;
    expect(hashIP(IP, 'explicit-salt')).toBe(expected(IP, 'explicit-salt'));
  });

  it('a blank explicit salt counts as absent and the variable is used (SA N-3)', () => {
    process.env.IP_HASH_SALT = SALT_SENTINEL;
    expect(hashIP(IP, '')).toBe(expected(IP, SALT_SENTINEL));
    expect(hashIP(IP, '   ')).toBe(expected(IP, SALT_SENTINEL));
  });

  it('a short non-blank salt is accepted: no minimum length in code (SA B-7)', () => {
    process.env.IP_HASH_SALT = 'x';
    expect(hashIP(IP)).toBe(expected(IP, 'x'));
    expect(mockError).not.toHaveBeenCalled();
  });
});

describe('hashIP with no salt', () => {
  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['whitespace only', '   '],
  ])('IP_HASH_SALT %s: returns null and never the old constant-salt hash', (_label, value) => {
    if (value !== undefined) process.env.IP_HASH_SALT = value;
    const result = hashIP(IP);
    expect(result).toBeNull();
    expect(result).not.toBe(expected(IP, 'default-salt'));
  });

  it('a blank explicit salt with the variable unset also returns null (SA N-3)', () => {
    expect(hashIP(IP, '')).toBeNull();
    expect(hashIP(IP, '  ')).toBeNull();
  });

  it('logs one error naming the variable, once per process', () => {
    hashIP(IP);
    hashIP('198.51.100.7');
    hashIP(IP, '');
    expect(mockError).toHaveBeenCalledTimes(1);
    expect(mockError).toHaveBeenCalledWith({ variable: 'IP_HASH_SALT' }, expect.any(String));
  });

  it('the log carries no value: no IP, no salt-like value, no length', () => {
    process.env.IP_HASH_SALT = '   ';
    hashIP(IP);
    const serialised = JSON.stringify(mockError.mock.calls);
    expect(serialised).not.toContain(IP);
    expect(serialised).not.toMatch(/\d/);
  });
});

describe('source guard', () => {
  it('the repository has no constant fallback salt', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'WebsiteAnalyticsRepository.ts'), 'utf8');
    expect(source).not.toContain('default-salt');
  });
});

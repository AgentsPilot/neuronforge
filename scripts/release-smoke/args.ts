/**
 * Argument parsing for the release smoke (R10 SM-1). Pure: no network, no env
 * beyond the one value the caller passes in.
 *
 * A bad argument is a usage error (exit 2) and the run sends nothing (AC-7).
 * Error messages never echo the rejected VALUE — a base URL typed with
 * credentials in it must not be printed back — only the flag's name.
 */

import { DEPLOYMENT_ROLE_IDS } from '@/lib/validation/app-version-schema';

import {
  BOOKING_PATH_ENV,
  BOOKING_PATH_SHAPE,
  EXPECTABLE_ENVIRONMENTS,
  type ExpectableEnvironment,
} from './constants';

// Compile-time check: every environment the smoke accepts is one the stamp can report.
type ExpectableIsRole = ExpectableEnvironment extends (typeof DEPLOYMENT_ROLE_IDS)[number] ? true : never;
const EXPECTABLE_IS_ROLE: ExpectableIsRole = true;
void EXPECTABLE_IS_ROLE;

export interface SmokeOptions {
  /** Origin only, no trailing slash: `https://host` or `http://localhost:3000`. */
  readonly baseUrl: string;
  /** The SHA as given, lower-cased (7 to 40 hex characters). */
  readonly expectSha: string;
  /** Its first 7 characters: what the stamp reports. */
  readonly expectShortSha: string;
  readonly expectEnv: ExpectableEnvironment;
  /** P-4 path, or null when the operator supplied none (P-4 SKIPPED). */
  readonly bookingPath: string | null;
}

export type ParseResult = { ok: true; options: SmokeOptions } | { ok: false; error: string };

const KNOWN_FLAGS = ['base-url', 'expect-sha', 'expect-env', 'booking-path'] as const;
type KnownFlag = (typeof KNOWN_FLAGS)[number];

const SHA_SHAPE = /^[0-9a-f]{7,40}$/;

function isKnownFlag(name: string): name is KnownFlag {
  return (KNOWN_FLAGS as readonly string[]).includes(name);
}

/** Accepts `--flag=value` and `--flag value`. Anything else is an error. */
function collectFlags(argv: readonly string[]): { ok: true; flags: Map<KnownFlag, string> } | { ok: false; error: string } {
  const flags = new Map<KnownFlag, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      return { ok: false, error: 'Unexpected positional argument.' };
    }
    const eq = token.indexOf('=');
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
    if (!isKnownFlag(name)) {
      return { ok: false, error: `Unknown option --${name}.` };
    }
    let value: string | undefined;
    if (eq !== -1) {
      value = token.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        value = next;
        i += 1;
      }
    }
    if (value === undefined || value.trim() === '') {
      return { ok: false, error: `--${name} needs a value.` };
    }
    if (flags.has(name)) {
      return { ok: false, error: `--${name} was given more than once.` };
    }
    flags.set(name, value.trim());
  }
  return { ok: true, flags };
}

function isLocalhost(url: URL): boolean {
  return url.hostname === 'localhost';
}

/**
 * SM-FR4: https only, except http://localhost; no credentials, query, fragment
 * or path. A trailing slash is normalised away.
 */
export function parseBaseUrl(raw: string): { ok: true; origin: string; isLocalhost: boolean } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: '--base-url is not a valid URL.' };
  }
  const local = isLocalhost(url);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    return { ok: false, error: '--base-url must use https:// (http:// is allowed only for localhost).' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, error: '--base-url must not contain credentials.' };
  }
  if (url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) {
    return { ok: false, error: '--base-url must not contain a query or a fragment.' };
  }
  if (url.pathname !== '/') {
    return { ok: false, error: '--base-url must be an origin with no path.' };
  }
  return { ok: true, origin: url.origin, isLocalhost: local };
}

export function parseArgs(argv: readonly string[], env: { readonly [BOOKING_PATH_ENV]?: string }): ParseResult {
  const collected = collectFlags(argv);
  if (!collected.ok) return collected;
  const { flags } = collected;

  const rawBase = flags.get('base-url');
  const rawSha = flags.get('expect-sha');
  const rawEnv = flags.get('expect-env');
  // All three are required (AC-3a: --expect-env too, R10-SA5).
  if (rawBase === undefined) return { ok: false, error: '--base-url is required.' };
  if (rawSha === undefined) return { ok: false, error: '--expect-sha is required.' };
  if (rawEnv === undefined) return { ok: false, error: '--expect-env is required (staging or production).' };

  const base = parseBaseUrl(rawBase);
  if (!base.ok) return base;

  const sha = rawSha.toLowerCase();
  if (!SHA_SHAPE.test(sha)) {
    return { ok: false, error: '--expect-sha must be 7 to 40 hex characters.' };
  }

  if (!(EXPECTABLE_ENVIRONMENTS as readonly string[]).includes(rawEnv)) {
    return { ok: false, error: '--expect-env must be staging or production (or local, against http://localhost).' };
  }
  const expectEnv = rawEnv as ExpectableEnvironment;
  if (expectEnv === 'local' && !(base.isLocalhost && base.origin.startsWith('http://'))) {
    return { ok: false, error: '--expect-env=local is allowed only with an http://localhost base URL.' };
  }

  // The flag wins over the env var, so a one-off run can override a shell default.
  const rawBooking = flags.get('booking-path') ?? (env[BOOKING_PATH_ENV]?.trim() || undefined);
  if (rawBooking !== undefined && !BOOKING_PATH_SHAPE.test(rawBooking)) {
    return { ok: false, error: '--booking-path must look like /c/<code>/book.' };
  }

  return {
    ok: true,
    options: {
      baseUrl: base.origin,
      expectSha: sha,
      expectShortSha: sha.slice(0, 7),
      expectEnv,
      bookingPath: rawBooking ?? null,
    },
  };
}

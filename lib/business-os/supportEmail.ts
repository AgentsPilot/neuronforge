/**
 * The server read of the support address: the `system_settings_config` key
 * `support_email`, with `DEFAULT_SUPPORT_EMAIL` whenever that value is
 * missing, empty, invalid or unreadable.
 *
 * Requirement: docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md (SE-4,
 * SE-12, SA C-2, C-8).
 *
 * - Never throws. A thrown read is a `read_error` like a returned one.
 * - One fresh read per call, with no cache (SA OQ-2): a saved change shows on
 *   the next request or worker run.
 * - No address is ever logged: not the configured one, not the default, not a
 *   refused value. Fallback lines carry the key and the reason only.
 * - The check is `parseSupportEmail`, the same one the admin write uses.
 *
 * CLAUDE.md rule 4: the read carries no `.eq('user_id', …)` because
 * `system_settings_config` is a global setting with no `user_id` column, and
 * the key is a constant, never caller-supplied. The repository reaches it
 * through the service-role client, which is why this file is server-only.
 *
 * @module lib/business-os/supportEmail
 */

import 'server-only';
import {
  DEFAULT_SUPPORT_EMAIL,
  SUPPORT_EMAIL_CONFIG_KEY,
  parseSupportEmail,
} from '@/lib/business-os/supportContact';
import { systemConfigRepository } from '@/lib/repositories/SystemConfigRepository';

export type SupportEmailSource = 'config' | 'missing' | 'empty' | 'invalid' | 'read_error';

export interface ResolvedSupportEmail {
  address: string;
  source: SupportEmailSource;
}

/** Structural, so a Pino logger or child and the export worker's logger all fit. */
export interface SupportEmailLogger {
  debug: (context: Record<string, unknown>, message: string) => void;
  warn: (context: Record<string, unknown>, message: string) => void;
  error: (context: Record<string, unknown>, message: string) => void;
}

function fallback(source: Exclude<SupportEmailSource, 'config'>): ResolvedSupportEmail {
  return { address: DEFAULT_SUPPORT_EMAIL, source };
}

/**
 * One fresh read, never throws, falls back to `DEFAULT_SUPPORT_EMAIL`.
 *
 * Log levels (SA C-2): `missing` and `empty` are expected states, so debug;
 * `invalid` at warn; `read_error` at error with `{ err }`. A configured read is
 * not logged.
 */
export async function resolveSupportEmail(
  logger: SupportEmailLogger,
  logContext: Readonly<Record<string, unknown>> = {}
): Promise<ResolvedSupportEmail> {
  const base = { ...logContext, key: SUPPORT_EMAIL_CONFIG_KEY };
  try {
    const { data, error } = await systemConfigRepository.getByKey(SUPPORT_EMAIL_CONFIG_KEY);

    if (error) {
      logger.error(
        { ...base, err: error, reason: 'read_error' },
        'Support email config could not be read; using the default'
      );
      return fallback('read_error');
    }

    if (data === null || data === undefined) {
      logger.debug({ ...base, reason: 'missing' }, 'Support email config is not set; using the default');
      return fallback('missing');
    }

    const parsed = parseSupportEmail(data.value);
    if (parsed.ok) return { address: parsed.address, source: 'config' };

    if (parsed.reason === 'empty') {
      logger.debug({ ...base, reason: 'empty' }, 'Support email config is empty; using the default');
      return fallback('empty');
    }

    logger.warn(
      { ...base, reason: 'invalid' },
      'Support email config is not one valid address; using the default'
    );
    return fallback('invalid');
  } catch (err) {
    logger.error(
      { ...base, err, reason: 'read_error' },
      'Support email config could not be read; using the default'
    );
    return fallback('read_error');
  }
}

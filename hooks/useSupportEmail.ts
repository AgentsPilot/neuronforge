'use client';

/**
 * The support address for browser surfaces (SUPPORT_EMAIL_CONFIG SE-10, SA
 * OQ-1, C-5, W-1, W-2): the "Contact us" mailto in the Danger zone, the
 * `{support}` mailto of the account-deletion copy, and the Stripe Connect
 * refusal lines.
 *
 * - One fetch per page load, `GET /api/system-config?category=support`, shared
 *   by every caller on the page through a module-level holder and
 *   `useSyncExternalStore` (the `components/crm/usePhoneLib.ts` shape).
 * - The fetch starts from the store's `subscribe`, which React calls only in
 *   the browser after mount, never during render (W-1).
 * - `DEFAULT_SUPPORT_EMAIL` until a valid value arrives, and on every failure:
 *   no `fetch`, a rejected fetch, a non-2xx status, a body that is not JSON, the
 *   key absent, or a value `parseSupportEmail` refuses (W-2). Never an empty
 *   string, so a mailto is never empty. The server render and the first client
 *   render both give the default, so hydration matches.
 * - After a failure it does not try again until the next full page load.
 * - Logs a reason and a status only, never a value. A missing or empty setting
 *   is a normal state (the server falls back the same way), so it is debug; a
 *   real failure is warn.
 *
 * Imports only React, the logger and the pure `supportContact.ts` (CLAUDE.md
 * rule 1: no repository, no server resolver in a client file).
 */

import { useSyncExternalStore } from 'react';
import { createLogger } from '@/lib/logger';
import {
  DEFAULT_SUPPORT_EMAIL,
  SUPPORT_EMAIL_CONFIG_KEY,
  parseSupportEmail,
} from '@/lib/business-os/supportContact';

const logger = createLogger({ module: 'useSupportEmail' });

/** The one read this hook makes. */
export const SUPPORT_EMAIL_URL = '/api/system-config?category=support';

let address: string = DEFAULT_SUPPORT_EMAIL;
let started = false;
const listeners = new Set<() => void>();

function publish(next: string): void {
  address = next;
  listeners.forEach((listener) => listener());
}

function failed(reason: string, status?: number): void {
  logger.warn({ reason, ...(status !== undefined ? { status } : {}) }, 'Support email not loaded; showing the default');
}

/** Never rejects: every path ends in the default or the configured value. */
async function load(): Promise<void> {
  if (typeof fetch !== 'function') {
    failed('no_fetch');
    return;
  }
  let response: Response;
  try {
    response = await fetch(SUPPORT_EMAIL_URL, { credentials: 'same-origin' });
  } catch {
    failed('network');
    return;
  }
  if (!response.ok) {
    failed('status', response.status);
    return;
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    failed('not_json');
    return;
  }
  const value =
    body !== null && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)[SUPPORT_EMAIL_CONFIG_KEY]
      : undefined;
  if (value === undefined) {
    logger.debug({ reason: 'missing' }, 'Support email is not set; showing the default');
    return;
  }
  const parsed = parseSupportEmail(value);
  if (parsed.ok) {
    publish(parsed.address);
    return;
  }
  if (parsed.reason === 'empty') {
    logger.debug({ reason: 'empty' }, 'Support email is empty; showing the default');
    return;
  }
  failed('invalid');
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // W-1: the first subscriber starts the one fetch of the page load.
  if (!started) {
    started = true;
    void load().catch(() => failed('unexpected'));
  }
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = (): string => address;
const getServerSnapshot = (): string => DEFAULT_SUPPORT_EMAIL;

/** `DEFAULT_SUPPORT_EMAIL` until the one per-page fetch answers with a valid value; the default on any failure. */
export function useSupportEmail(): string {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

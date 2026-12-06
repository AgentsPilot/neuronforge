/**
 * The smoke's one network primitive: a single GET (R10 SM-1).
 *
 * Read-only by construction (R10-SA10): the method is fixed to GET, there is no
 * body, and the header set is fixed — never `Cookie`, never `Authorization`
 * (AC-8). Redirects are not followed (R10-SA4): Node's fetch returns the real
 * 3xx with `redirect: 'manual'`, and the judges fail it.
 *
 * Never throws. A transport failure (timeout, DNS, TLS, refused) comes back as a
 * value, because what it means depends on which check hit it (R10-SA13).
 *
 * The fetch implementation is injected, so the unit tests never reach the
 * network (R10-SA15).
 */

import { REQUEST_TIMEOUT_MS, SMOKE_USER_AGENT } from './constants';

/** The subset of the global `fetch` the smoke uses. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type HttpOutcome =
  | {
      readonly kind: 'response';
      readonly status: number;
      /** Lower-cased `content-type`, or '' when absent. Used to judge, never printed. */
      readonly contentType: string;
      /** The body text when the caller asked for it, else null. Never printed. */
      readonly body: string | null;
    }
  | { readonly kind: 'transport'; readonly reason: 'timeout' | 'network' };

export interface SmokeGetOptions {
  /** Read the body (version, health, pages) or discard it unread (refusal routes). */
  readonly readBody: boolean;
  readonly timeoutMs?: number;
}

/** The exact headers every smoke request carries — and the only ones. */
export function smokeHeaders(correlationId: string): Record<string, string> {
  return {
    'User-Agent': SMOKE_USER_AGENT,
    // Makes /book's locale-dependent body deterministic (R10-SA2).
    'Accept-Language': 'en',
    'x-correlation-id': correlationId,
  };
}

function isTimeout(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  const name = err instanceof Error ? err.name : (err as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

export async function smokeGet(
  fetchFn: FetchLike,
  url: string,
  correlationId: string,
  options: SmokeGetOptions,
): Promise<HttpOutcome> {
  // The signal also bounds reading the body, not just the headers.
  const signal = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: smokeHeaders(correlationId),
      redirect: 'manual',
      signal,
    });
  } catch (err) {
    return { kind: 'transport', reason: isTimeout(err, signal) ? 'timeout' : 'network' };
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

  if (!options.readBody) {
    // Release the connection without downloading what we will not look at.
    try {
      await response.body?.cancel();
    } catch {
      // Nothing to do: the status and content type are already in hand.
    }
    return { kind: 'response', status: response.status, contentType, body: null };
  }

  try {
    const body = await response.text();
    return { kind: 'response', status: response.status, contentType, body };
  } catch (err) {
    return { kind: 'transport', reason: isTimeout(err, signal) ? 'timeout' : 'network' };
  }
}

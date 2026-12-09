// lib/repositories/adminPagedRead.ts
//
// The paging rule of the learning loop's admin readers (Phase B, B2-R10, SA
// ruling SB-4): page at 1,000, stop at a stated ceiling, and ERROR at it.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY AN ERROR AT THE CEILING, NOT "THE NEWEST ROWS"
//
// PostgREST cuts every response at `max-rows` (1,000 here) without saying so,
// so a read wider than one page must page (FF-1d). And a paged read must stop
// somewhere. `OwnerReactionRepository.listSince` stops by returning the newest
// rows, which suits a ranking. A MEASURE cannot do that: a rate computed from
// a cut list is a wrong number that looks right. So these readers return an
// error at the ceiling, and the admin route shows that measure's error state
// (SB-4: "never partial").
//
// Shared by the five repositories' admin readers so the rule is written once.
// It touches no table itself: each caller builds its own user-scoped (or
// documented all-accounts) query per page.
// SERVER ONLY.
// ─────────────────────────────────────────────────────────────────────────────

import type { AgentRepositoryResult as RepositoryResult } from './types';

/** One page, at PostgREST's max-rows (FF-1d: no single read above 1,000). */
export const ADMIN_READ_PAGE_SIZE = 1000;

/**
 * The most pages one admin read fetches (20,000 rows). One business over 12
 * weeks is far below it; reaching it means the figure would be a guess.
 */
export const ADMIN_READ_MAX_PAGES = 20;

/** How many ids one `.in()` carries in a chunked admin read. */
export const ADMIN_READ_ID_CHUNK = 100;

/** The error a reader returns at its ceiling. A named class so the caller and tests can tell it apart. */
export class AdminReadCeilingError extends Error {
  constructor(method: string, rows: number) {
    super(`${method}: read ceiling reached at ${rows} rows; refusing a partial result`);
    this.name = 'AdminReadCeilingError';
  }
}

/** One page's answer, as supabase-js returns it. */
interface PageAnswer<T> {
  data: T[] | null;
  error: unknown;
}

/**
 * Read every page of a query, or fail.
 *
 * `page(from, to)` runs one query with `.range(from, to)` (inclusive) under a
 * TOTAL order (the caller orders by a time and then by `id`, so rows sharing a
 * time cannot straddle a page edge twice or never). Stops at the first short
 * page. Reaching `maxPages` full pages is an `AdminReadCeilingError`.
 *
 * `pagesUsed` lets a chunked caller hold one budget across its chunks.
 */
export async function readAllPages<T>(
  method: string,
  page: (from: number, to: number) => PromiseLike<PageAnswer<T>>,
  maxPages: number = ADMIN_READ_MAX_PAGES
): Promise<RepositoryResult<{ rows: T[]; pagesUsed: number }>> {
  try {
    const rows: T[] = [];
    for (let index = 0; index < maxPages; index++) {
      const from = index * ADMIN_READ_PAGE_SIZE;
      const { data, error } = await page(from, from + ADMIN_READ_PAGE_SIZE - 1);
      if (error) throw error;
      const batch = data ?? [];
      rows.push(...batch);
      if (batch.length < ADMIN_READ_PAGE_SIZE) return { data: { rows, pagesUsed: index + 1 }, error: null };
    }
    return { data: null, error: new AdminReadCeilingError(method, rows.length) };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error : new Error(String((error as { message?: unknown })?.message ?? error)) };
  }
}

/** Split ids into `.in()`-sized chunks, de-duplicated, order kept. */
export function chunkIds(ids: readonly string[], size: number = ADMIN_READ_ID_CHUNK): string[][] {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) chunks.push(unique.slice(i, i + size));
  return chunks;
}

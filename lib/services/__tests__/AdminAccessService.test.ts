/**
 * Unit tests for AdminAccessService — the admin authz gate surface.
 *
 * Covers the 2-step isAdmin resolution (bound user_id → email match + self-heal),
 * fail-closed behavior, listAdminEmails (table only) + degradation, and the 60s
 * cache (single fetch + invalidateCache).
 *
 * ADMIN_EMAILS_ENV_REMOVAL: the retired ADMIN_EMAILS setting must grant nothing.
 * The env-only cases set it in process.env for the WHOLE test (construction and
 * call), so a read anywhere in the service would be caught (requirement C-4).
 * The membership set is lowercased, never trimmed, exactly as the database
 * predicate compares (C-1 as amended by SA W-1).
 *
 * The repository is faked (only listActive + bindUserId are used by the service),
 * so these tests never touch Supabase.
 */

import { AdminAccessService } from '@/lib/services/AdminAccessService';
import type { AdminUserRepository } from '@/lib/repositories/AdminUserRepository';

function row(overrides: Partial<Record<string, any>> = {}) {
  return {
    id: 'r',
    user_id: null,
    email: 'a@example.com',
    granted_by: null,
    notes: null,
    is_active: true,
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-07-01T00:00:00Z',
    ...overrides,
  };
}

/** Build a fake repo exposing just the methods AdminAccessService calls. */
function fakeRepo(listResult: { data: any; error: any }) {
  return {
    listActive: jest.fn().mockResolvedValue(listResult),
    bindUserId: jest.fn().mockResolvedValue({ data: null, error: null }),
  } as unknown as AdminUserRepository & {
    listActive: jest.Mock;
    bindUserId: jest.Mock;
  };
}

function makeService(repo: AdminUserRepository) {
  return AdminAccessService.createForTest(repo);
}

/**
 * Run `fn` with the retired ADMIN_EMAILS setting present for its whole length
 * (construction and every call inside it), then restore the previous value.
 */
async function withRetiredEnv<T>(value: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = value;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = prev;
  }
}

/** A fresh copy of the service class bound to a logger that records every call. */
function loadWithRecordingLogger(): { Fresh: typeof AdminAccessService; logged: unknown[][] } {
  const logged: unknown[][] = [];
  let Fresh: typeof AdminAccessService | undefined;
  jest.isolateModules(() => {
    jest.doMock('@/lib/logger', () => {
      const make = (): Record<string, unknown> => {
        const l: Record<string, unknown> = {};
        for (const level of ['info', 'warn', 'error', 'debug']) {
          l[level] = (...args: unknown[]) => logged.push([level, ...args]);
        }
        l.child = () => l;
        return l;
      };
      return { createLogger: () => make() };
    });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    Fresh = require('@/lib/services/AdminAccessService').AdminAccessService;
  });
  return { Fresh: Fresh!, logged };
}

describe('AdminAccessService.isAdmin', () => {
  it('grants when the user_id is a bound admin (step 1, no email needed)', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.isAdmin({ id: 'u1' })).toBe(true);
  });

  it('grants by email and self-heals the user_id binding (step 2)', async () => {
    const repo = fakeRepo({ data: [row({ user_id: null, email: 'b@example.com' })], error: null });
    const svc = makeService(repo);

    const result = await svc.isAdmin({ id: 'u2', email: 'B@example.com' });

    expect(result).toBe(true);
    expect((repo as any).bindUserId).toHaveBeenCalledWith('b@example.com', 'u2');
  });

  it('AC-1 / AC-3: refuses an address that only the retired ADMIN_EMAILS setting names', async () => {
    await withRetiredEnv('env@example.com, other@example.com', async () => {
      const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
      const svc = makeService(repo);

      expect(await svc.isAdmin({ id: 'u3', email: 'env@example.com' })).toBe(false);
      expect(await svc.isAdmin({ id: 'u3', email: 'ENV@example.com' })).toBe(false);
      expect(repo.bindUserId).not.toHaveBeenCalled();
    });
  });

  it('C-1: a mixed-case active row passes by email and is never bound (no bind that would miss)', async () => {
    const repo = fakeRepo({ data: [row({ user_id: null, email: 'Mixed@Example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.isAdmin({ id: 'u5', email: 'mixed@example.com' })).toBe(true);
    expect(await svc.isAdmin({ id: 'u5', email: 'MIXED@example.com' })).toBe(true);
    expect(repo.bindUserId).not.toHaveBeenCalled();
  });

  it('W-1: a whitespace-padded active row does not pass (as in is_platform_admin, no trim)', async () => {
    const repo = fakeRepo({ data: [row({ user_id: null, email: ' padded@example.com ' })], error: null });
    const svc = makeService(repo);

    expect(await svc.isAdmin({ id: 'u6', email: 'padded@example.com' })).toBe(false);
    expect(repo.bindUserId).not.toHaveBeenCalled();
  });

  it('denies a user that matches none of the two paths', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.isAdmin({ id: 'nope', email: 'nope@example.com' })).toBe(false);
  });

  it('fails closed (denies) when the repository errors', async () => {
    const repo = fakeRepo({ data: null, error: new Error('db down') });
    const svc = makeService(repo);

    expect(await svc.isAdmin({ id: 'u1', email: 'a@example.com' })).toBe(false);
  });

  it('denies when no user id is provided', async () => {
    const repo = fakeRepo({ data: [], error: null });
    const svc = makeService(repo);

    expect(await svc.isAdmin({ id: '' })).toBe(false);
  });
});

describe('AdminAccessService.isAdminById', () => {
  it('true for a bound admin, false otherwise', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1' })], error: null });
    const svc = makeService(repo);

    expect(await svc.isAdminById('u1')).toBe(true);
    expect(await svc.isAdminById('u2')).toBe(false);
  });
});

describe('AdminAccessService.listAdminEmails', () => {
  it('AC-4: returns the table emails only, ignoring the retired ADMIN_EMAILS setting', async () => {
    await withRetiredEnv('env@example.com', async () => {
      const repo = fakeRepo({ data: [row({ email: 'a@example.com' })], error: null });
      const svc = makeService(repo);

      expect(await svc.listAdminEmails()).toEqual(['a@example.com']);
    });
  });

  it('C-1: returns a mixed-case row lowercased', async () => {
    const repo = fakeRepo({ data: [row({ email: 'Mixed@Example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.listAdminEmails()).toEqual(['mixed@example.com']);
  });

  it('AC-4: a first-ever failed read returns [] and logs an error (no env fallback)', async () => {
    const { Fresh, logged } = loadWithRecordingLogger();
    await withRetiredEnv('env@example.com', async () => {
      const svc = Fresh.createForTest(fakeRepo({ data: null, error: new Error('db down') }));

      expect(await svc.listAdminEmails()).toEqual([]);
    });
    const errors = logged.filter(([level]) => level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0][1]).toEqual(expect.objectContaining({ err: expect.any(Error) }));
    expect(errors[0][2]).toBe('Failed to list admin emails');
  });

  it('SA R-2: after a good read, a failing read serves the last good set', async () => {
    const repo = fakeRepo({ data: [row({ email: 'a@example.com' })], error: null });
    const svc = makeService(repo);
    expect(await svc.listAdminEmails()).toEqual(['a@example.com']); // warms the cache

    // The TTL lapses and the next read fails: the stale set is served.
    repo.listActive.mockResolvedValue({ data: null, error: new Error('db down') });
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start + 120_000);
    try {
      expect(await svc.listAdminEmails()).toEqual(['a@example.com']);
    } finally {
      clock.mockRestore();
    }
    expect(repo.listActive).toHaveBeenCalledTimes(2);
  });
});

describe('AdminAccessService caching', () => {
  it('loads the admin set once within the TTL and refetches after invalidateCache', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1' })], error: null });
    const svc = makeService(repo);

    await svc.isAdminById('u1');
    await svc.isAdminById('u1');
    expect((repo as any).listActive).toHaveBeenCalledTimes(1);

    svc.invalidateCache();
    await svc.isAdminById('u1');
    expect((repo as any).listActive).toHaveBeenCalledTimes(2);
  });
});

/**
 * Admin delete AD-1b (SA D-3): the read-only, tri-state check R-2 uses.
 * Shares isAdmin's resolver; the isAdmin tests above are unmodified, which is
 * the proof that the extraction changed nothing for requireAdmin.
 */
describe('AdminAccessService.checkAdminStatus', () => {
  it('true for a bound user_id, even with no email', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: 'u1', email: null })).toBe(true);
  });

  it('true on a DB email match, and NEVER self-heals (no bindUserId write)', async () => {
    const repo = fakeRepo({ data: [row({ user_id: null, email: 'b@example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: 'u2', email: 'B@example.com' })).toBe(true);
    expect(repo.bindUserId).not.toHaveBeenCalled();
  });

  it('C-4: false (not null) for an address only the retired ADMIN_EMAILS setting names', async () => {
    await withRetiredEnv('env@example.com', async () => {
      const repo = fakeRepo({ data: [], error: null });
      const svc = makeService(repo);

      expect(await svc.checkAdminStatus({ id: 'u3', email: 'env@example.com' })).toBe(false);
      expect(await svc.checkAdminStatus({ id: 'u3', email: 'env@example.com' }, { fresh: true })).toBe(false);
    });
  });

  it('C-1: true for a mixed-case row; W-1: false for a whitespace-padded row', async () => {
    const repo = fakeRepo({
      data: [row({ user_id: null, email: 'Mixed@Example.com' }), row({ user_id: null, email: ' padded@example.com ' })],
      error: null,
    });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: 'u5', email: 'mixed@example.com' })).toBe(true);
    expect(await svc.checkAdminStatus({ id: 'u5', email: 'mixed@example.com' }, { fresh: true })).toBe(true);
    expect(await svc.checkAdminStatus({ id: 'u6', email: 'padded@example.com' })).toBe(false);
    expect(repo.bindUserId).not.toHaveBeenCalled();
  });

  it('false when neither source matches', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: 'nope', email: 'nope@example.com' })).toBe(false);
    expect(await svc.checkAdminStatus({ id: 'nope', email: null })).toBe(false);
  });

  it('null (unknown), never false, when the admin set cannot be read', async () => {
    const repo = fakeRepo({ data: null, error: new Error('db down') });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: 'u1', email: 'a@example.com' })).toBeNull();
  });

  it('null when no id is given', async () => {
    const repo = fakeRepo({ data: [], error: null });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: '' })).toBeNull();
  });

  it('never logs the email it was asked about', async () => {
    // A fresh copy of the service bound to the recording logger.
    const { Fresh, logged } = loadWithRecordingLogger();
    const okRepo = fakeRepo({ data: [row({ user_id: null, email: 'secret-env@example.com' })], error: null });
    const svc = Fresh.createForTest(okRepo);
    const failing = Fresh.createForTest(fakeRepo({ data: null, error: new Error('db down') }));

    expect(await svc.checkAdminStatus({ id: 'u9', email: 'secret-env@example.com' })).toBe(true);
    expect(await failing.checkAdminStatus({ id: 'u9', email: 'secret-env@example.com' })).toBeNull();
    // Control: the recorder works (the failing read logged an error with the id).
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain('secret-env@example.com');
  });
});

/**
 * Admin delete AD-2 (SA T-8 / AC2-7): the fresh read a destructive caller
 * uses. It bypasses the cache AND the stale fallback, and never refills the
 * shared cache. The tests above are unmodified.
 */
describe('AdminAccessService.checkAdminStatus({ fresh: true })', () => {
  it('reads the repository every time, even with a warm cache', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);

    expect(await svc.checkAdminStatus({ id: 'u1' })).toBe(true); // warms the cache
    expect(repo.listActive).toHaveBeenCalledTimes(1);
    expect(await svc.checkAdminStatus({ id: 'u1' }, { fresh: true })).toBe(true);
    expect(await svc.checkAdminStatus({ id: 'u1' }, { fresh: true })).toBe(true);
    expect(repo.listActive).toHaveBeenCalledTimes(3);
  });

  it('sees a just-revoked admin that the cached path still reports', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);
    expect(await svc.checkAdminStatus({ id: 'u1' })).toBe(true);

    repo.listActive.mockResolvedValue({ data: [], error: null });
    expect(await svc.checkAdminStatus({ id: 'u1' })).toBe(true); // cached
    expect(await svc.checkAdminStatus({ id: 'u1' }, { fresh: true })).toBe(false);
  });

  it('a read error is null even when a stale cache exists (no stale fallback)', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);
    expect(await svc.checkAdminStatus({ id: 'u1' })).toBe(true); // a cache now exists

    repo.listActive.mockResolvedValue({ data: null, error: new Error('db down') });
    expect(await svc.checkAdminStatus({ id: 'u1' }, { fresh: true })).toBeNull();
  });

  it('does not refill the shared cache', async () => {
    const repo = fakeRepo({ data: [row({ user_id: 'u1', email: 'a@example.com' })], error: null });
    const svc = makeService(repo);
    expect(await svc.checkAdminStatus({ id: 'u1' }, { fresh: true })).toBe(true);
    expect(await svc.checkAdminStatus({ id: 'u1' })).toBe(true);
    // One fresh read + one cache fill: the fresh read did not populate the cache.
    expect(repo.listActive).toHaveBeenCalledTimes(2);
  });

  it('never self-heals on the fresh path either', async () => {
    const repo = fakeRepo({ data: [row({ user_id: null, email: 'b@example.com' })], error: null });
    const svc = makeService(repo);
    expect(await svc.checkAdminStatus({ id: 'u2', email: 'b@example.com' }, { fresh: true })).toBe(true);
    expect(repo.bindUserId).not.toHaveBeenCalled();
  });
});

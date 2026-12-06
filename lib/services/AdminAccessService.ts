// lib/services/AdminAccessService.ts
// The single surface other components use to answer "is this user an admin?" and
// "who are the admins?" (e.g. the admin authz gate on /api/admin/* routes and the
// failure-notification recipient list).
//
// Source of truth: the `admin_users` table (via AdminUserRepository), which is
// service-role write only. Do NOT read `profiles.role` for admin authz — it is
// user-writable and cannot be trusted (see AdminUserRepository's header note).
//
// The table is the ONLY source. No environment setting grants admin: the old
// env allow-list was removed (docs/requirements/ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md),
// so the app gate and the database predicate `public.is_platform_admin()` agree on
// who is an admin (the app side up to this service's 60 s cache).
// Bootstrap: insert an admin_users row by email with SQL (see
// docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md § Bootstrapping Admins); the
// user_id binds on that person's first admin request (self-heal, below).
//
// Usage (authz gate):
//   const svc = AdminAccessService.getInstance();
//   if (!(await svc.isAdmin({ id: user.id, email: user.email }))) return forbidden();
//
// Usage (notification recipients):
//   const emails = await svc.listAdminEmails();

import { createLogger } from '@/lib/logger';
import {
  AdminUserRepository,
  adminUserRepository,
  type AdminUser,
} from '@/lib/repositories/AdminUserRepository';

const logger = createLogger({ service: 'AdminAccessService' });

/** Trimmed, lower-cased email, or null when absent. */
function normaliseEmail(email: string | null | undefined): string | null {
  return email ? email.trim().toLowerCase() : null;
}

/** Minimal identity shape accepted by the gate — matches Supabase's auth user. */
export interface AdminCheckUser {
  id: string;
  email?: string | null;
}

// Cache the active-admin set briefly so the gate (which runs on every admin request)
// doesn't hit the DB each time. The admin set is tiny and changes rarely, so a short
// TTL is a safe trade-off between freshness and load.
const CACHE_TTL_MS = 60_000;

interface AdminCache {
  userIds: Set<string>;
  emails: Set<string>;
  admins: AdminUser[];
  fetchedAt: number;
}

export class AdminAccessService {
  private static instance: AdminAccessService | null = null;

  private repo: AdminUserRepository;
  private cache: AdminCache | null = null;

  private constructor(repo: AdminUserRepository = adminUserRepository) {
    this.repo = repo;
  }

  static getInstance(): AdminAccessService {
    if (!AdminAccessService.instance) {
      AdminAccessService.instance = new AdminAccessService();
    }
    return AdminAccessService.instance;
  }

  /** For tests / DI — build an isolated instance with a custom repository. */
  static createForTest(repo: AdminUserRepository): AdminAccessService {
    return new AdminAccessService(repo);
  }

  /**
   * Primary admin gate. Returns true if the user is an admin.
   *
   * Checks (in order):
   *   1. DB row bound to the user_id (fast path, cached).
   *   2. DB row matching the user's email — if found unbound, binds the user_id so
   *      subsequent checks hit the fast path (self-heals seeded-by-email rows).
   *
   * Pass the auth user's email when you have it (you almost always do from getUser())
   * — it enables the email match and its self-heal.
   */
  async isAdmin(user: AdminCheckUser): Promise<boolean> {
    if (!user?.id) return false;
    const email = normaliseEmail(user.email);

    try {
      const match = await this.resolveAdminMatch(user.id, email);
      if (!match) return false;

      if (match.source === 'db_email' && email) {
        // Self-heal: bind the user_id so future checks hit the fast path.
        const existing = match.cache.admins.find((a) => a.email === email);
        if (existing && existing.user_id !== user.id) {
          await this.repo.bindUserId(email, user.id);
          this.invalidateCache();
        }
      }

      return true;
    } catch (error) {
      // Fail closed: on any error, deny admin access (never grant on failure).
      logger.error({ err: error, userId: user.id }, 'Admin check failed — denying access');
      return false;
    }
  }

  /**
   * Read-only, tri-state admin status of ANY user — for a caller that must
   * refuse when the answer is unknown (admin delete AD-1b, R-2; SA D-3).
   *
   *   true   the user is an admin (same two sources, same order as isAdmin)
   *   false  definitely not an admin
   *   null   could not tell (the admin set could not be read, or no id) — the
   *          caller must treat this as "possibly an admin" and refuse
   *
   * Why not isAdmin: as a GATE, isAdmin fails closed by answering `false`, which
   * for a REFUSAL is fail-open ("not an admin, go ahead"). It also self-heals
   * with a write. This method shares the one
   * resolver with isAdmin, never writes, and logs ids only. `email` may be null:
   * the bound-id source still decides.
   *
   * By default it shares isAdmin's 60 s cache, so a just-added admin may read
   * `false` until it expires. Acceptable for a read-only preview.
   *
   * `{ fresh: true }` (admin delete AD-2, SA T-8 / AC2-7) is for a DESTRUCTIVE
   * caller: it reads the admin set straight from the repository, bypassing
   * BOTH the cache and its stale fallback, and never refills the shared cache.
   * A read error is `null` (unknown, which refuses), never a stale answer.
   * Not `invalidateCache()` + read: that races other requests on the shared
   * singleton and degrades every concurrent isAdmin caller.
   */
  async checkAdminStatus(user: AdminCheckUser, opts: { fresh?: boolean } = {}): Promise<boolean | null> {
    if (!user?.id) return null;
    try {
      const loader = opts.fresh === true ? () => this.readAdminSetFresh() : () => this.getCache();
      const match = await this.resolveAdminMatch(user.id, normaliseEmail(user.email), loader);
      return match !== null;
    } catch (error) {
      logger.error({ err: error, userId: user.id }, 'Admin status check failed — status unknown');
      return null;
    }
  }

  /** Convenience: gate by user id only (no email match, no self-heal). */
  async isAdminById(userId: string): Promise<boolean> {
    if (!userId) return false;
    try {
      const cache = await this.getCache();
      return cache.userIds.has(userId);
    } catch (error) {
      logger.error({ err: error, userId }, 'Admin check (by id) failed — denying access');
      return false;
    }
  }

  /** All active admins (DB rows). Use for management UIs / auditing. */
  async listAdmins(): Promise<AdminUser[]> {
    try {
      const cache = await this.getCache();
      return cache.admins;
    } catch (error) {
      logger.error({ err: error }, 'Failed to list admins');
      return [];
    }
  }

  /**
   * All active admin email addresses (lowercased), from the table only.
   * Use this for notification recipient resolution (failure emails, etc.).
   *
   * A failed read serves the last good set when this instance has one (the
   * stale fallback in getCache). Only a first-ever failed read gives `[]`, with
   * an error log; both callers handle an empty list (SA R-2).
   */
  async listAdminEmails(): Promise<string[]> {
    try {
      const cache = await this.getCache();
      return Array.from(cache.emails);
    } catch (error) {
      logger.error({ err: error }, 'Failed to list admin emails');
      return [];
    }
  }

  /** Drop the cache — call after seeding/granting/revoking so changes take effect now. */
  invalidateCache(): void {
    this.cache = null;
  }

  // --------------------------------------------------------------------------

  /**
   * The ONE admin rule (SA D-3 a): cache -> bound id -> DB email.
   * Returns which source matched (plus the cache it read), `null` when none
   * did, and THROWS when the admin set cannot be read. Pure decision: no write
   * and no log, so each public method adds its own behaviour on top.
   */
  private async resolveAdminMatch(
    userId: string,
    email: string | null,
    loader: () => Promise<AdminCache> = () => this.getCache()
  ): Promise<{ source: 'bound_id' | 'db_email'; cache: AdminCache } | null> {
    const cache = await loader();
    if (cache.userIds.has(userId)) return { source: 'bound_id', cache };
    if (email && cache.emails.has(email)) return { source: 'db_email', cache };
    return null;
  }

  /** Build an admin set from rows (shared by the cached and the fresh path). */
  private static toCache(admins: AdminUser[], fetchedAt: number): AdminCache {
    return {
      admins,
      userIds: new Set(admins.map((a) => a.user_id).filter((v): v is string => !!v)),
      // Lowercase only, never trim: exactly how `is_platform_admin()` compares
      // (lower(au.email) = lower(jwt email)), so the app gate and the database
      // agree on every row (requirement C-1 as amended by SA W-1). A mixed-case
      // row matches here but the self-heal in isAdmin compares the stored value,
      // so it stays unbound rather than attempting a bind that would miss.
      emails: new Set(admins.map((a) => a.email.toLowerCase())),
      fetchedAt,
    };
  }

  /**
   * The admin set read now, for a destructive caller (`checkAdminStatus` with
   * `fresh`). No cache read, no stale fallback, no cache refill: an error THROWS
   * (the caller maps it to `null`).
   */
  private async readAdminSetFresh(): Promise<AdminCache> {
    const { data, error } = await this.repo.listActive();
    if (error) throw error;
    return AdminAccessService.toCache(data ?? [], Date.now());
  }

  private async getCache(): Promise<AdminCache> {
    const now = Date.now();
    if (this.cache && now - this.cache.fetchedAt < CACHE_TTL_MS) {
      return this.cache;
    }

    const { data, error } = await this.repo.listActive();
    if (error) {
      // If we have a stale cache, prefer it over throwing (graceful degradation).
      if (this.cache) return this.cache;
      throw error;
    }

    this.cache = AdminAccessService.toCache(data ?? [], now);
    return this.cache;
  }
}

// Singleton instance for convenience.
export const adminAccessService = AdminAccessService.getInstance();

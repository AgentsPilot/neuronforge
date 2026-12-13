// lib/repositories/AdminAccountEmailsRepository.ts
// The live login emails of a page of accounts, for an admin list
// (issue reporting admin side, workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
// D-25; Offir 2026-12-13: show the reporter's email on /admin/issue-reports).
//
// ADMIN-ONLY, CROSS-ACCOUNT BY DESIGN (the AdminJobsQueuesRepository template):
//   - SERVICE-ROLE CLIENT, ON PURPOSE: emails live in `auth.users`, which only
//     the auth admin API reads. The ONLY permitted callers are app/api/admin/**
//     routes after `requireAdmin` (a source guard in the test enforces it), with
//     ids taken from rows the route read, never from a request.
//   - ONE BATCHED READ per page of rows, never one `getUserById` per row (no
//     N+1): the auth admin user list, the source the admin Users page already
//     uses, read `ADMIN_ACCOUNT_EMAIL_PAGE_SIZE` accounts at a time, stopping as
//     soon as every asked id is found or a page comes back short. On today's
//     platform that is one request.
//   - Kept OUT of the invite path's auth door on purpose: that repository is
//     narrowed to signup and pins "never pages through users" (L-3). Paging the user
//     list is the admin Users page's existing way to read emails in bulk; a
//     SECURITY DEFINER lookup by id would need a migration (noted for SA).
//   - Emails are returned, never logged: logs carry the admin id and counts.
//   - Never throws: `{ data, error }`.

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import type { AdminReadContext } from './AdminTokenUsageAnalyticsRepository';
import type { AgentRepositoryResult as RepositoryResult } from './types';

/** Accounts per auth list request (the auth admin API's maximum). */
export const ADMIN_ACCOUNT_EMAIL_PAGE_SIZE = 1000;
/** A ceiling, so a fault in the paging can never loop for ever (50,000 accounts). */
export const ADMIN_ACCOUNT_EMAIL_MAX_PAGES = 50;

export class AdminAccountEmailsRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    // Intentionally bypasses RLS: admin-only, cross-account (see header).
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'AdminAccountEmailsRepository' });
  }

  /** Account id -> live login email (null when the account has none). A deleted account is absent. */
  async findEmailsByIdsAllAccounts(
    context: AdminReadContext,
    ids: readonly string[],
  ): Promise<RepositoryResult<Map<string, string | null>>> {
    if (!context || !context.correlationId || !context.adminId) {
      return { data: null, error: new Error('An admin read context is required') };
    }
    const wanted = new Set(ids.filter((id) => typeof id === 'string' && id.length > 0));
    const found = new Map<string, string | null>();
    if (wanted.size === 0) return { data: found, error: null };
    let requests = 0;
    try {
      for (let page = 1; page <= ADMIN_ACCOUNT_EMAIL_MAX_PAGES; page += 1) {
        requests += 1;
        const { data, error } = await this.supabase.auth.admin.listUsers({ page, perPage: ADMIN_ACCOUNT_EMAIL_PAGE_SIZE });
        if (error) {
          this.logger.error(
            { correlationId: context.correlationId, adminUserId: context.adminId, requests },
            'Account email lookup failed',
          );
          return { data: null, error: new Error(typeof error.message === 'string' ? error.message : 'Auth lookup failed') };
        }
        const users = Array.isArray(data?.users) ? data.users : [];
        for (const user of users) {
          if (typeof user?.id !== 'string' || !wanted.has(user.id)) continue;
          found.set(user.id, typeof user.email === 'string' && user.email.length > 0 ? user.email : null);
        }
        if (found.size === wanted.size || users.length < ADMIN_ACCOUNT_EMAIL_PAGE_SIZE) break;
      }
      this.logger.info(
        { correlationId: context.correlationId, adminUserId: context.adminId, requested: wanted.size, found: found.size, requests },
        'Account emails read (all accounts)',
      );
      return { data: found, error: null };
    } catch (error) {
      this.logger.error({ correlationId: context.correlationId, adminUserId: context.adminId, requests }, 'Account email lookup threw');
      return { data: null, error: error instanceof Error ? error : new Error('Auth lookup threw') };
    }
  }
}

export const adminAccountEmailsRepository = new AdminAccountEmailsRepository();

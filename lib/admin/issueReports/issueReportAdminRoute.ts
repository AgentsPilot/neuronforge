// lib/admin/issueReports/issueReportAdminRoute.ts
//
// What the three /api/admin/issue-reports/[reference]/* handlers share
// (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-3, B-4; SA RC-8):
// the reference check, the fixed error bodies and the names of the people who
// handled a report. Every caller has already passed `requireAdmin`.
//
// SERVER-ONLY. The report id and its owner id always come from a server read by
// reference (tenant-isolation-guard Step 2); nothing here takes an id from a
// request body.

import 'server-only';

import { NextResponse } from 'next/server';
import { ISSUE_REPORT_REFERENCE_PATTERN } from '@/lib/business-os/issue-reports/issueReportModel';
import { pickAdminDisplayName, ADMIN_NAME_FALLBACK } from '@/app/admin/adminDisplayName';
import type { AdminProfileName } from '@/lib/repositories/UserProfileRepository';
import type { AgentRepositoryResult as RepositoryResult } from '@/lib/repositories/types';
import { issueReportAccountEmailState } from '@/lib/email/templates/issue-report-support';

/** SA RC-8: no admin issue-report response is ever cached. */
export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** The reference from the path, or null when it does not match the pattern (checked before any read). */
export function referenceOf(raw: string | undefined): string | null {
  return typeof raw === 'string' && ISSUE_REPORT_REFERENCE_PATTERN.test(raw) ? raw : null;
}

/** A refusal in the CLAUDE.md error format, never cached; `details` only in development and never a URL or path. */
export function adminIssueReportError(status: number, error: string, code: string, details?: string): NextResponse {
  return NextResponse.json(
    { success: false, error, code, details: process.env.NODE_ENV === 'development' ? details : undefined },
    { status, headers: NO_STORE },
  );
}

export const REPORT_NOT_FOUND = 'This report was not found. It may have been deleted with its account.';
export const BAD_REFERENCE = 'This is not a report reference.';

/**
 * The reporter's shown email (D-25): a usable address, or null for none or a
 * closed account's `.invalid` placeholder ("No email on record", as the
 * support email words it).
 */
export function shownAccountEmail(email: string | null | undefined): string | null {
  return issueReportAccountEmailState(email ?? null).kind === 'usable' ? (email as string) : null;
}

/**
 * Display names from `profiles.full_name` (the admin Users page's source), in
 * one batched read (SA RC-6, D-25), keyed ONLY on ids the route read from its
 * own rows: report owners and audit actors, never request data. A profile with
 * no name is left out, so an actor reads "by the team" and a reporter "No
 * name". Never throws; names are never logged.
 */
export async function namesForActors(
  actorIds: readonly string[],
  // The route passes `userProfileRepository.findAdminNamesByIds`: that admin
  // read may be CALLED only from app/api/admin/** (adminReadMethods guard).
  readNames: (ids: readonly string[]) => Promise<RepositoryResult<AdminProfileName[]>>,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = [...new Set(actorIds)];
  if (unique.length === 0) return names;
  try {
    const { data } = await readNames(unique);
    for (const profile of data ?? []) {
      const name = pickAdminDisplayName(profile.full_name, null);
      if (name !== ADMIN_NAME_FALLBACK) names.set(profile.id, name);
    }
  } catch {
    // A failed name read only means "by the team"; the repository logs it.
  }
  return names;
}

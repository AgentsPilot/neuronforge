// lib/repositories/IssueReportScreenshotStorageRepository.ts
//
// Business OS "Report an issue": the screenshot files in the private bucket
// `issue-report-screenshots` (migration 20261160; user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.2, D-19, SA RC-9,
// RC-14; requirement SG-11).
//
// SERVICE ROLE BY DESIGN (intentional RLS bypass). The bucket has no storage
// policy for anon or authenticated (RC-9), so only this server repository can
// read or write it. The tenant boundary is the path: it is built HERE, from
// the two ids the caller passes (the session user id and the stored report
// id), by `issueReportScreenshotPath`, and never taken from input
// (tenant-isolation-guard step 3). Exactly one object per report, at
// `{user_id}/{report_id}/screenshot.jpg`.
//
//   - `upload` writes with `upsert: false`, so a second picture for the same
//     report is a `conflict`, never an overwrite (one picture per report).
//   - `remove` deletes the one path. A missing object counts as removed, so a
//     delete can clean an orphan left by a crashed upload (RC-9).
//
// No signed URL here: the admin viewer is the admin side (2.4a). Logs carry
// ids, outcomes and byte sizes only, never the picture or a URL (SG-14).
// Every method returns { data, error } and never throws. Server-only.
//
// No backslash escape appears in this file: lib/ is scanned by Tailwind.

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import {
  ISSUE_REPORT_SCREENSHOT_BUCKET,
  issueReportScreenshotPath,
} from '@/lib/business-os/issue-reports/issueReportScreenshotFile';
import type { AgentRepositoryResult as RepositoryResult } from './types';

/** The typed error codes callers branch on. */
export const ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR = {
  INVALID: 'invalid_input',
  /** An object already sits at the path (another upload won). */
  CONFLICT: 'conflict',
} as const;

function coded(code: string, message: string): Error & { code: string } {
  const out = new Error(message) as Error & { code: string };
  out.code = code;
  return out;
}

/** True when the storage API answered "already exists". */
function isConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  const status = String(record.statusCode ?? record.status ?? '');
  const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return status === '409' || message.includes('already exists') || message.includes('duplicate');
}

function safe(error: unknown): Error & { code?: string } {
  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const out = new Error(typeof record.message === 'string' ? record.message : 'Storage error') as Error & { code?: string };
  const status = record.statusCode ?? record.status;
  if (status !== undefined) out.code = String(status);
  return out;
}

export class IssueReportScreenshotStorageRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  /** @param supabaseClient injected for tests; defaults to the service role (header). */
  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'IssueReportScreenshotStorageRepository' });
  }

  /** The path for these two ids, or null when either is not a uuid. */
  private pathFor(userId: string, reportId: string): string | null {
    try {
      return issueReportScreenshotPath(userId, reportId);
    } catch {
      return null;
    }
  }

  /**
   * Store the picture of one report. `upsert: false`: an existing object is a
   * `conflict` and is left untouched. Returns the path written.
   */
  async upload(userId: string, reportId: string, bytes: Uint8Array): Promise<RepositoryResult<{ path: string }>> {
    const path = this.pathFor(userId, reportId);
    if (!path || !(bytes instanceof Uint8Array) || bytes.length === 0) {
      return { data: null, error: coded(ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.INVALID, 'Invalid input: screenshot upload') };
    }
    try {
      const { error } = await this.supabase.storage
        .from(ISSUE_REPORT_SCREENSHOT_BUCKET)
        .upload(path, bytes, { contentType: 'image/jpeg', upsert: false, cacheControl: 'no-store' });
      if (error) {
        if (isConflict(error)) {
          this.logger.info({ method: 'upload', userId, reportId, outcome: 'conflict' }, 'Issue report screenshot already stored');
          return { data: null, error: coded(ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.CONFLICT, 'Screenshot already stored') };
        }
        throw error;
      }
      this.logger.info({ method: 'upload', userId, reportId, bytes: bytes.length, outcome: 'stored' }, 'Issue report screenshot stored');
      return { data: { path }, error: null };
    } catch (err) {
      const out = safe(err);
      this.logger.error({ err: out, method: 'upload', userId, reportId }, 'Failed to store the issue report screenshot');
      return { data: null, error: out };
    }
  }

  /**
   * Delete the picture of one report. A missing object counts as removed
   * (`removed: false`, no error), so the call is idempotent and can clean an
   * orphan (RC-9).
   */
  async remove(userId: string, reportId: string): Promise<RepositoryResult<{ removed: boolean }>> {
    const path = this.pathFor(userId, reportId);
    if (!path) {
      return { data: null, error: coded(ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.INVALID, 'Invalid input: screenshot remove') };
    }
    try {
      const { data, error } = await this.supabase.storage.from(ISSUE_REPORT_SCREENSHOT_BUCKET).remove([path]);
      if (error) {
        const status = String((error as { statusCode?: unknown }).statusCode ?? '');
        if (status === '404') return { data: { removed: false }, error: null };
        throw error;
      }
      const removed = Array.isArray(data) && data.length > 0;
      this.logger.info({ method: 'remove', userId, reportId, removed }, 'Issue report screenshot removed');
      return { data: { removed }, error: null };
    } catch (err) {
      const out = safe(err);
      this.logger.error({ err: out, method: 'remove', userId, reportId }, 'Failed to remove the issue report screenshot');
      return { data: null, error: out };
    }
  }

  /**
   * A short-lived signed URL for the picture of one report, for the admin
   * report page (admin side workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
   * C.1, D-13; requirement SG-12). Only the admin route calls it, after
   * `requireAdmin` and a server read of the owner id. The lifetime is capped at
   * ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS whatever the caller asks.
   * The URL is a bearer link: it is NEVER logged (SG-14, SA RC-8), here or by
   * the caller.
   */
  async createSignedUrl(
    userId: string,
    reportId: string,
    ttlSeconds: number = ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS,
  ): Promise<RepositoryResult<{ url: string; expiresInSeconds: number }>> {
    const path = this.pathFor(userId, reportId);
    if (!path || !Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      return { data: null, error: coded(ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.INVALID, 'Invalid input: screenshot signed URL') };
    }
    const expiresInSeconds = Math.min(ttlSeconds, ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS);
    try {
      const { data, error } = await this.supabase.storage
        .from(ISSUE_REPORT_SCREENSHOT_BUCKET)
        .createSignedUrl(path, expiresInSeconds);
      if (error) throw error;
      const url = data && typeof data.signedUrl === 'string' ? data.signedUrl : '';
      if (!url) throw new Error('Storage returned no signed URL');
      this.logger.info({ method: 'createSignedUrl', userId, reportId, expiresInSeconds, outcome: 'signed' }, 'Issue report screenshot link signed');
      return { data: { url, expiresInSeconds }, error: null };
    } catch (err) {
      const out = safe(err);
      this.logger.error({ err: out, method: 'createSignedUrl', userId, reportId }, 'Failed to sign the issue report screenshot link');
      return { data: null, error: out };
    }
  }
}

/** The longest life of a screenshot link: 5 minutes (requirement §4.5, SG-12). */
export const ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS = 300;

// Singleton instance for convenience
export const issueReportScreenshotStorageRepository = new IssueReportScreenshotStorageRepository();

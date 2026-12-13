// lib/admin/issueReports/issueReportDetailView.ts
//
// The admin report drawer's payload, built on the server from what the routes
// read (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-7, D-8,
// D-12, D-24; requirement 2.4a, section 15.5; SA RC-6, RC-8).
//
// PURE. No database, no clock. What it never puts in the payload: the storage
// path, a signed URL, the outbox error text, the idempotency key, the raw
// context JSON. Context is shown row by row; a part that does not parse shows
// "Could not read this detail" instead of raw data. A timezone of null reads
// "not set"; an absent one (the read failed) reads "Unknown" (user side RC-8).

import {
  issueReportBrowserContextSchema,
  issueReportDeviceSchema,
  issueReportErrorEntrySchema,
  issueReportRequestEntrySchema,
  issueReportUiSchema,
  type IssueReportRemovableKey,
} from '@/lib/business-os/issue-reports/issueReportContext';
import type {
  IssueReportCategoryHint,
  IssueReportClosedReason,
  IssueReportStatus,
} from '@/lib/business-os/issue-reports/issueReportModel';
import type {
  AdminIssueReportAuditRow,
  AdminIssueReportDetailRow,
  AdminIssueReportOutboxRow,
} from '@/lib/repositories/AdminIssueReportsRepository';

export const UNREADABLE_DETAIL = 'Could not read this detail';
export const BY_THE_TEAM = 'the team';

/** The words of a removable item, for "The user removed: …". */
export const REMOVED_ITEM_WORDS: Record<IssueReportRemovableKey, string> = {
  device: 'Browser and device',
  language: 'Language',
  timezone: 'Time zone',
  plan: 'Plan',
  errors: 'Recent app errors',
  requests: 'Failed requests',
};

/** `unread`: the auth lookup failed, so whether an email exists is unknown. */
export type AccountEmailState = 'usable' | 'none' | 'closed' | 'unread';

export interface IssueReportEventLine {
  kind: 'error' | 'request';
  what: string;
  result: string;
  at: string | null;
  correlationId: string | null;
}

export interface IssueReportEmailLine {
  kind: 'support_email' | 'acknowledgement' | 'other';
  state: 'sent' | 'waiting' | 'sending' | 'failed' | 'skipped_no_email' | 'skipped_closed' | 'skipped';
  sentAt: string | null;
  attempts: number;
}

export interface IssueReportHandlingLine {
  by: string;
  at: string | null;
  to: string | null;
  category: string | null;
  reason: string | null;
}

export interface IssueReportDetailView {
  reference: string;
  status: IssueReportStatus;
  category: IssueReportCategoryHint | null;
  categoryHint: IssueReportCategoryHint | null;
  closedReason: IssueReportClosedReason | null;
  message: string;
  createdAt: string;
  statusChangedAt: string | null;
  accountId: string;
  /** The reporter's name from their profile, or null ("No name") (D-25). */
  accountName: string | null;
  /** Shown only when usable (the support email's own classifier); "Reply by email" needs it (D-24). */
  accountEmail: string | null;
  accountEmailState: AccountEmailState;
  where: {
    page: string;
    area: string | null;
    environment: string;
    appVersion: string;
    browser: string;
    language: string;
    timezone: string;
    plan: string;
    removed: string[];
  };
  events: { collected: boolean; lines: IssueReportEventLine[] };
  screenshot: {
    state: 'none' | 'attached' | 'deleted';
    hidden: boolean | null;
    drawn: boolean | null;
    uploadedAt: string | null;
    deletedAt: string | null;
    deletedBy: string | null;
  };
  /** null: the outbox could not be read. */
  emails: IssueReportEmailLine[] | null;
  lastChange: IssueReportHandlingLine | null;
}

export interface BuildIssueReportDetailInput {
  row: AdminIssueReportDetailRow;
  /** The reporter's profile name, or null. */
  accountName: string | null;
  accountEmail: string | null;
  accountEmailState: AccountEmailState;
  /** null: the outbox read failed. */
  outbox: readonly AdminIssueReportOutboxRow[] | null;
  audit: readonly AdminIssueReportAuditRow[];
  /** actor id -> display name, from one batched profile read (SA RC-6). */
  names: ReadonlyMap<string, string>;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const LANGUAGE_WORDS = { en: 'English', he: 'Hebrew', es: 'Spanish' } as const;

/** One context field: absent -> fallback; present but unreadable -> UNREADABLE_DETAIL. */
type ContextRows = Pick<IssueReportDetailView['where'], 'appVersion' | 'browser' | 'language' | 'timezone' | 'plan' | 'removed'>;

function contextRows(context: unknown): ContextRows {
  const ctx = record(context);
  const out: ContextRows = { appVersion: 'Unknown', browser: 'Unknown', language: 'Unknown', timezone: 'Unknown', plan: 'Unknown', removed: [] };
  if (!ctx) return out;

  if ('appVersion' in ctx) out.appVersion = typeof ctx.appVersion === 'string' ? ctx.appVersion : UNREADABLE_DETAIL;
  if ('device' in ctx) {
    const parsed = issueReportDeviceSchema.safeParse(ctx.device);
    out.browser = parsed.success
      ? `${parsed.data.browser} ${parsed.data.browserVersion} · ${parsed.data.os} · ${parsed.data.deviceClass} · ${parsed.data.viewport.width}×${parsed.data.viewport.height}`
      : UNREADABLE_DETAIL;
  }
  if ('ui' in ctx) {
    const parsed = issueReportUiSchema.safeParse(ctx.ui);
    out.language = parsed.success
      ? `${LANGUAGE_WORDS[parsed.data.language]}, ${parsed.data.direction === 'rtl' ? 'right to left' : 'left to right'}`
      : UNREADABLE_DETAIL;
  }
  if ('timezone' in ctx) {
    out.timezone = ctx.timezone === null ? 'not set' : typeof ctx.timezone === 'string' ? ctx.timezone : UNREADABLE_DETAIL;
  }
  if ('plan' in ctx) {
    out.plan = ctx.plan === null ? 'No plan' : typeof ctx.plan === 'string' ? ctx.plan : UNREADABLE_DETAIL;
  }
  const removed = issueReportBrowserContextSchema.shape.removed.safeParse(ctx.removed);
  if (removed.success && removed.data) out.removed = removed.data.map((key) => REMOVED_ITEM_WORDS[key]);
  return out;
}

function eventLines(context: unknown): IssueReportDetailView['events'] {
  const ctx = record(context);
  if (!ctx || (!('errors' in ctx) && !('failedRequests' in ctx))) {
    return { collected: Boolean(ctx), lines: [] };
  }
  const lines: IssueReportEventLine[] = [];
  for (const entry of Array.isArray(ctx.errors) ? ctx.errors : []) {
    const parsed = issueReportErrorEntrySchema.safeParse(entry);
    lines.push(
      parsed.success
        ? { kind: 'error', what: `${parsed.data.type}: ${parsed.data.message}`, result: 'app error', at: parsed.data.at, correlationId: null }
        : { kind: 'error', what: UNREADABLE_DETAIL, result: 'app error', at: null, correlationId: null },
    );
  }
  for (const entry of Array.isArray(ctx.failedRequests) ? ctx.failedRequests : []) {
    const parsed = issueReportRequestEntrySchema.safeParse(entry);
    if (!parsed.success) {
      lines.push({ kind: 'request', what: UNREADABLE_DETAIL, result: 'failed', at: null, correlationId: null });
      continue;
    }
    const target = parsed.data.otherOrigin ? 'another site' : parsed.data.path ?? 'unknown path';
    lines.push({
      kind: 'request',
      what: `${parsed.data.method} ${target}`,
      result: parsed.data.status === null ? 'network error' : String(parsed.data.status),
      at: parsed.data.at,
      correlationId: parsed.data.correlationId,
    });
  }
  return { collected: true, lines };
}

function emailLine(row: AdminIssueReportOutboxRow): IssueReportEmailLine {
  const kind = row.kind === 'support_email' || row.kind === 'acknowledgement' ? row.kind : 'other';
  let state: IssueReportEmailLine['state'];
  switch (row.status) {
    case 'sent':
      state = 'sent';
      break;
    case 'processing':
      state = 'sending';
      break;
    case 'failed':
      state = 'failed';
      break;
    case 'skipped':
      state = row.skip_reason === 'no_account_email' ? 'skipped_no_email' : row.skip_reason === 'account_closed' ? 'skipped_closed' : 'skipped';
      break;
    default:
      state = 'waiting';
  }
  return { kind, state, sentAt: row.status === 'sent' ? row.sent_at : null, attempts: row.attempts };
}

function nameOf(actorId: string | null, names: ReadonlyMap<string, string>): string {
  return (actorId && names.get(actorId)) || BY_THE_TEAM;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function buildIssueReportDetailView(input: BuildIssueReportDetailInput): IssueReportDetailView {
  const { row, names } = input;
  const statusEvent = input.audit.find((entry) => entry.action === 'BOS_ISSUE_REPORT_STATUS_CHANGED') ?? null;
  const deleteEvent = input.audit.find((entry) => entry.action === 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED') ?? null;
  const details = record(statusEvent?.details);

  const lastChange: IssueReportHandlingLine | null = statusEvent
    ? {
        by: nameOf(statusEvent.actor_id, names),
        at: statusEvent.created_at || row.status_changed_at,
        to: text(details?.to),
        category: text(details?.category),
        reason: text(details?.reason),
      }
    : row.status_changed_at
      ? { by: BY_THE_TEAM, at: row.status_changed_at, to: row.status, category: row.category, reason: row.closed_reason }
      : null;

  const screenshotState: IssueReportDetailView['screenshot']['state'] = row.hasPicture
    ? 'attached'
    : row.screenshot_deleted_at
      ? 'deleted'
      : 'none';

  return {
    reference: row.reference,
    status: row.status,
    category: row.category,
    categoryHint: row.category_hint,
    closedReason: row.closed_reason,
    message: row.message,
    createdAt: row.created_at,
    statusChangedAt: row.status_changed_at,
    accountId: row.user_id,
    accountName: input.accountName,
    accountEmail: input.accountEmailState === 'usable' ? input.accountEmail : null,
    accountEmailState: input.accountEmailState,
    where: { page: row.page, area: row.area, environment: row.environment, ...contextRows(row.context) },
    events: eventLines(row.context),
    screenshot: {
      state: screenshotState,
      hidden: row.screenshot_hidden,
      drawn: row.screenshot_drawn,
      uploadedAt: row.screenshot_uploaded_at,
      deletedAt: row.screenshot_deleted_at,
      deletedBy: screenshotState === 'deleted' ? (deleteEvent ? nameOf(deleteEvent.actor_id, names) : BY_THE_TEAM) : null,
    },
    emails: input.outbox ? input.outbox.map(emailLine) : null,
    lastChange,
  };
}

/** The actor ids to name: only from the audit rows, never from a request (SA RC-6). */
export function actorIdsOf(audit: readonly AdminIssueReportAuditRow[]): string[] {
  return [...new Set(audit.map((entry) => entry.actor_id).filter((id): id is string => typeof id === 'string'))];
}

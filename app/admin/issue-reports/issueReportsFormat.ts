/**
 * Words, tones and sentences for the Issue reports page (workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md §5, D-24; SA RC-4).
 * Pure. Every category word comes from the one map in issueReportHandling.
 */

import type { StatusTone } from '@/app/admin/components/layout/StatusChip';
import { formatUtc } from '@/app/admin/components/layout/adminFormat';
import {
  ISSUE_REPORT_ADMIN_STATUS_WORDS,
  ISSUE_REPORT_CATEGORY_WORDS,
  ISSUE_REPORT_CLOSED_REASON_WORDS,
} from '@/lib/business-os/issue-reports/issueReportHandling';
import type {
  IssueReportCategoryHint,
  IssueReportClosedReason,
  IssueReportStatus,
} from '@/lib/business-os/issue-reports/issueReportModel';
import type { IssueReportDetailView } from './issueReportsTypes';

const MS_PER_HOUR = 60 * 60 * 1000;

/** D-25: a reporter with no profile name, and one with no usable email (the support email's words). */
export const NO_NAME = 'No name';
export const NO_EMAIL = 'No email on record';
/** SA CR-7: the lookup failed, so whether an email exists is unknown (the drawer's words). */
export const EMAIL_UNREAD = 'Could not read the email';

/** A secondary age hint beside the UTC time (§5.11: never alone). */
export function ageHint(iso: string, now: number): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  const hours = Math.floor((now - time) / MS_PER_HOUR);
  if (hours < 1) return 'Just now';
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const STATUS_TONES: Record<IssueReportStatus, StatusTone> = {
  submitted: 'info',
  in_review: 'warn',
  classified: 'neutral',
  actioned: 'warn',
  resolved: 'ok',
  closed: 'neutral',
};

export function statusChip(status: IssueReportStatus): { tone: StatusTone; label: string } {
  return { tone: STATUS_TONES[status], label: ISSUE_REPORT_ADMIN_STATUS_WORDS[status] };
}

export function categoryChip(category: IssueReportCategoryHint | null): { tone: StatusTone; label: string } {
  return category ? { tone: 'neutral', label: ISSUE_REPORT_CATEGORY_WORDS[category] } : { tone: 'neutral', label: 'Not set' };
}

export const HINT_WORDS: Record<IssueReportCategoryHint, string> = {
  bug: "Something's broken",
  support: 'I need help',
  feature: 'I have an idea',
};

/** "Set to Resolved by Offir, 2026-12-13 10:42 UTC." and its variants (§15.4). */
export function lastChangeSentence(change: IssueReportDetailView['lastChange']): string {
  if (!change) return 'Nobody has handled this report yet.';
  const when = change.at ? `, ${formatUtc(change.at)} UTC` : '';
  const by = `by ${change.by}${when}.`;
  const to = change.to as IssueReportStatus | null;
  if (to === 'closed' && change.reason && Object.hasOwn(ISSUE_REPORT_CLOSED_REASON_WORDS, change.reason)) {
    return `Closed as ${ISSUE_REPORT_CLOSED_REASON_WORDS[change.reason as IssueReportClosedReason].toLowerCase()} ${by}`;
  }
  if (to === 'classified' && change.category && Object.hasOwn(ISSUE_REPORT_CATEGORY_WORDS, change.category)) {
    return `Marked ${ISSUE_REPORT_CATEGORY_WORDS[change.category as IssueReportCategoryHint].toLowerCase()} ${by}`;
  }
  if (to && Object.hasOwn(ISSUE_REPORT_ADMIN_STATUS_WORDS, to)) return `Set to ${ISSUE_REPORT_ADMIN_STATUS_WORDS[to]} ${by}`;
  return `Changed ${by}`;
}

/** "Screenshot deleted by {name}, {when}." */
export function deletedSentence(by: string | null, at: string | null): string {
  return `Screenshot deleted by ${by ?? 'the team'}${at ? `, ${formatUtc(at)} UTC` : ''}.`;
}

/** The screenshot caption from the stored flags (§15.4, OQ-B17). */
export function screenshotCaption(hidden: boolean | null, drawn: boolean | null): string[] {
  const lines = ['Taken by the app when the report opened.'];
  if (hidden === true) lines.push('The user chose to hide their details before sending.');
  if (hidden === false) lines.push('The user chose to show the page as they saw it.');
  if (drawn === true) lines.push('The user circled the problem.');
  lines.push('Shown through a private link that expires in 5 minutes.');
  return lines;
}

type EmailLine = NonNullable<IssueReportDetailView['emails']>[number];

export function emailName(kind: EmailLine['kind']): string {
  if (kind === 'support_email') return 'Report to the support inbox';
  if (kind === 'acknowledgement') return '"We got it" to the customer';
  return 'Other email';
}

export function emailState(line: EmailLine): string {
  switch (line.state) {
    case 'sent':
      return `Sent once${line.sentAt ? `, ${formatUtc(line.sentAt)} UTC` : ''}${line.kind === 'support_email' ? ' · reply goes to the customer' : ''}`;
    case 'sending':
      return 'Sending';
    case 'failed':
      return `Failed after ${line.attempts} ${line.attempts === 1 ? 'try' : 'tries'}`;
    case 'skipped_no_email':
      return 'Not sent: no email on record';
    case 'skipped_closed':
      return 'Not sent: account closed';
    case 'skipped':
      return 'Not sent';
    default:
      return 'Waiting to send';
  }
}

/**
 * "Reply by email" (Offir G-17, D-24): a mailto with the reference as the only
 * subject. Null when the account has no usable email. Nothing is sent by us.
 */
export function replyMailto(email: string | null, reference: string): string | null {
  if (!email) return null;
  return `mailto:${encodeURIComponent(email).replace(/%40/g, '@')}?subject=${encodeURIComponent(reference)}`;
}

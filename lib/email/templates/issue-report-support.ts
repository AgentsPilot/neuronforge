/**
 * The support email of one problem report (Business OS issue reporting slice
 * 1.3b; workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §14 with
 * SA RC-3, RC-4, Q6, Q7; requirement CR-7, CR-9, CR-17, SR-9, SR-10, OQ-S10).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TO OUR OWN SUPPORT MAILBOX, NEVER TO A CUSTOMER
 *
 * A platform message, so the AgentPilot branding (`platformEmailBranding`),
 * never a business's name or logo. Fixed English (§14.1): the team's working
 * language. The customer's own message is shown as they wrote it, in any
 * language, inside a `dir="auto"` isolate.
 *
 * THE SUBJECT (CR-7, SR-9)
 *
 * `Problem report R-XXXXXXXX`, plus ` (bug)`, ` (support)` or ` (feature)`
 * when a hint was picked. Built from the format-checked reference and the enum
 * hint only (`buildIssueReportSupportSubject` takes nothing else), because the
 * transport logs the first 50 characters of every subject.
 *
 * OWNER TEXT IS ESCAPED (CR-17, SR-10)
 *
 * Every value is HTML-escaped once, where it enters the markup. The page also
 * has its invisible and direction-changing code points replaced by visible
 * `[U+XXXX]` markers first (§14.4), from the SAME table the submit route
 * refuses them with (`issueReportInvisibleCodePoints.ts`, RC-10), and sits in a
 * `dir="ltr"` isolate. The message keeps its characters (a right-to-left mark
 * is ordinary in Hebrew text); its `<bdi dir="auto">` isolate stops an
 * override inside it from leaking into the rest of the email.
 *
 * THE ACCOUNT EMAIL (OQ-S10, SA Q7, RC-3)
 *
 * The support mailbox may see it (CR-9). A usable address is shown and the
 * closing line says a reply reaches the customer. No address on record, or a
 * closed account's placeholder on the reserved `.invalid` domain, is shown as
 * a fixed sentence instead, with no reply line. The phone number is never
 * read or shown.
 *
 * DETERMINISTIC (RC-4)
 *
 * The provider compares the payload under a repeated idempotency key, so the
 * render is a pure function of its input: no clock (the time row is the
 * report's own `created_at`), no random value, no attempt number. The text part
 * is built here, not derived. Two renders of the same input are byte-equal.
 *
 * NO LINK (§14.3, OQ-S2): no admin page exists yet and a signed URL is never
 * put in an email.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * No regex and no backslash escape appear in this file: lib/ is scanned by
 * Tailwind. Line breaks are built with String.fromCharCode.
 *
 * @module lib/email/templates/issue-report-support
 */

import { escapeHtml } from '@/lib/email/escapeHtml';
import { platformEmailBranding } from '@/lib/email/platformBranding';
import { markIssueReportInvisibleCodePoints } from '@/lib/business-os/issue-reports/issueReportInvisibleCodePoints';
import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_REFERENCE_PATTERN,
  type IssueReportCategoryHint,
} from '@/lib/business-os/issue-reports/issueReportModel';
import { isInvalidDomainRecipient } from '@/lib/notifications/emailTransport';
import { emailDetailRow, emailDetailsTable, emailPalette, wrapInBrandedTemplate } from './base-template';

/** The stored report fields the email shows. Snake case, as the repository returns them. */
export interface IssueReportSupportEmailReport {
  reference: string;
  user_id: string;
  page: string;
  area: string | null;
  environment: string;
  category_hint: IssueReportCategoryHint | null;
  created_at: string;
  message: string;
}

export interface IssueReportSupportEmailData {
  report: IssueReportSupportEmailReport;
  /** The live login email of the reporter (`findUserIdentity`), or null when the account has none. */
  accountEmail: string | null;
}

/** How the account email reads (OQ-S10, RC-3). */
export type IssueReportAccountEmailState =
  | { kind: 'usable'; address: string }
  | { kind: 'none' }
  | { kind: 'closed' };

/** The fixed words of the email. */
export const ISSUE_REPORT_SUPPORT_COPY = {
  subjectPrefix: 'Problem report',
  heading: 'Problem report',
  lead: 'A Business OS user sent a problem report.',
  labels: {
    reference: 'Reference',
    accountId: 'Account ID',
    accountEmail: 'Account email',
    page: 'Page',
    area: 'Area',
    environment: 'Environment',
    categoryHint: 'Category hint',
    time: 'Time',
    message: 'Message',
  },
  areaNotMapped: 'Not mapped',
  hintNone: 'None',
  // SA Q7 wording.
  noEmail: 'No email address on record. Reply by email is not possible; reach the customer in the app.',
  // RC-3 wording.
  closedAccount: 'Account closed, or no email address on record',
  replyLine: 'Replying to this email answers the customer at the address above.',
} as const;

const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

/**
 * The account email's state (RC-3): `none` for null or blank, `closed` for an
 * address on the reserved `.invalid` domain (a closed account's placeholder),
 * otherwise `usable`. The drain (1.3c) sets `replyTo` only for `usable`.
 */
export function issueReportAccountEmailState(email: string | null): IssueReportAccountEmailState {
  const address = typeof email === 'string' ? email.trim() : '';
  if (address.length === 0) return { kind: 'none' };
  if (isInvalidDomainRecipient(address)) return { kind: 'closed' };
  return { kind: 'usable', address };
}

/** A fixed error: never carries a value of the report, so a log of it holds no owner text. */
function invalidInput(field: string): Error {
  return new Error(`Issue report support email: invalid ${field}`);
}

/**
 * The subject (CR-7, SR-9): the reference and the hint, nothing else. Throws
 * on a reference that is not `R-` + 8 characters of the alphabet, or a hint
 * outside the enum, so nothing but those two can ever reach it.
 */
export function buildIssueReportSupportSubject(reference: string, categoryHint: IssueReportCategoryHint | null): string {
  if (!ISSUE_REPORT_REFERENCE_PATTERN.test(reference)) throw invalidInput('reference');
  if (categoryHint !== null && !(ISSUE_REPORT_CATEGORY_HINTS as readonly string[]).includes(categoryHint)) {
    throw invalidInput('category hint');
  }
  const prefix = `${ISSUE_REPORT_SUPPORT_COPY.subjectPrefix} ${reference}`;
  return categoryHint === null ? prefix : `${prefix} (${categoryHint})`;
}

const two = (value: number) => String(value).padStart(2, '0');

/**
 * `YYYY-MM-DD HH:MM UTC` from the stored timestamp (§14.3). Throws on a value
 * that does not parse; never reads the clock.
 */
export function formatIssueReportTime(createdAt: string): string {
  const time = Date.parse(createdAt);
  if (!Number.isFinite(time)) throw invalidInput('time');
  const d = new Date(time);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/** The message's lines, any of CRLF, CR or LF counted as one break. */
function linesOf(text: string): string[] {
  return text.split(CR + LF).join(LF).split(CR).join(LF).split(LF);
}

/** The page, its invisible code points made visible (§14.4). Not yet escaped. */
function visiblePage(page: string): string {
  return markIssueReportInvisibleCodePoints(page);
}

/**
 * Render the support email (§14). Pure: the same input gives the same bytes
 * (RC-4). Throws a fixed error on a malformed reference, hint or time.
 */
export function renderIssueReportSupportEmail(data: IssueReportSupportEmailData): {
  subject: string;
  html: string;
  text: string;
} {
  const { report } = data;
  const copy = ISSUE_REPORT_SUPPORT_COPY;
  const subject = buildIssueReportSupportSubject(report.reference, report.category_hint);
  const time = formatIssueReportTime(report.created_at);
  const emailState = issueReportAccountEmailState(data.accountEmail);

  const branding = platformEmailBranding('en');
  const palette = emailPalette(branding);

  const page = visiblePage(report.page);
  const area = report.area ?? copy.areaNotMapped;
  const hint = report.category_hint ?? copy.hintNone;
  const emailWords =
    emailState.kind === 'usable' ? emailState.address : emailState.kind === 'closed' ? copy.closedAccount : copy.noEmail;

  // HTML: every value escaped once, here, where it enters the markup.
  const emailHtml =
    emailState.kind === 'usable'
      ? `<span dir="ltr">${escapeHtml(emailState.address)}</span>`
      : `<em>${escapeHtml(emailWords)}</em>`;
  const rows = [
    emailDetailRow(escapeHtml(copy.labels.reference), `<span dir="ltr">${escapeHtml(report.reference)}</span>`, branding),
    emailDetailRow(escapeHtml(copy.labels.accountId), `<span dir="ltr">${escapeHtml(report.user_id)}</span>`, branding),
    emailDetailRow(escapeHtml(copy.labels.accountEmail), emailHtml, branding),
    emailDetailRow(escapeHtml(copy.labels.page), `<bdi dir="ltr">${escapeHtml(page)}</bdi>`, branding),
    emailDetailRow(escapeHtml(copy.labels.area), escapeHtml(area), branding),
    emailDetailRow(escapeHtml(copy.labels.environment), escapeHtml(report.environment), branding),
    emailDetailRow(escapeHtml(copy.labels.categoryHint), escapeHtml(hint), branding),
    emailDetailRow(escapeHtml(copy.labels.time), escapeHtml(time), branding),
  ];
  const messageHtml = linesOf(report.message).map(escapeHtml).join('<br>');

  const content = `
    <div dir="ltr" style="text-align: left;">
      <h1 style="margin: 0 0 16px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${palette.ink};">${escapeHtml(copy.heading)} ${escapeHtml(report.reference)}</h1>
      <p style="margin: 0 0 8px; font-size: 15px; line-height: 1.6; color: ${palette.inkMuted};">${escapeHtml(copy.lead)}</p>
      ${emailDetailsTable(rows, branding)}
      <p style="margin: 16px 0 6px; font-size: 13px; font-weight: 600; color: ${palette.inkMuted};">${escapeHtml(copy.labels.message)}</p>
      <p style="margin: 0; font-size: 15px; line-height: 1.6; color: ${palette.ink}; white-space: normal;"><bdi dir="auto">${messageHtml}</bdi></p>
      ${
        emailState.kind === 'usable'
          ? `<p style="margin: 20px 0 0; padding-top: 16px; border-top: 1px solid ${palette.line}; font-size: 13px; line-height: 1.6; color: ${palette.inkFaint};">${escapeHtml(copy.replyLine)}</p>`
          : ''
      }
    </div>
  `;

  // Text: the same rows and the same page encoding (§14.3), built here.
  const text = [
    `${copy.heading} ${report.reference}`,
    '',
    copy.lead,
    '',
    `${copy.labels.reference}: ${report.reference}`,
    `${copy.labels.accountId}: ${report.user_id}`,
    `${copy.labels.accountEmail}: ${emailWords}`,
    `${copy.labels.page}: ${page}`,
    `${copy.labels.area}: ${area}`,
    `${copy.labels.environment}: ${report.environment}`,
    `${copy.labels.categoryHint}: ${hint}`,
    `${copy.labels.time}: ${time}`,
    '',
    `${copy.labels.message}:`,
    ...linesOf(report.message),
    ...(emailState.kind === 'usable' ? ['', copy.replyLine] : []),
  ].join(LF);

  return { subject, html: wrapInBrandedTemplate(content, branding), text };
}

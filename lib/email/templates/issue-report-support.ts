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
 * `Issue report R-XXXXXXXX`, led by `[Bug] `, `[Question] ` or `[Idea] ` when a
 * hint was picked (changed 2026-12-11, Offir). Built from the format-checked reference and the enum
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
 * ONE LINK, TO THE ADMIN REPORT PAGE (admin side workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-21, F.1; requirement
 * 2.4a, OQ-B20): "Open this report" points at /admin/issue-reports?report=R-…,
 * built by the drain from the reference alone, so the payload under one
 * idempotency key does not change between attempts. Optional: without it the
 * render is byte-identical to the email before the admin side. A signed URL,
 * the screenshot or any captured context is NEVER put in this email (SG-12).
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
import {
  emailDetailRow,
  emailDetailsTable,
  emailEyebrow,
  emailNoticeBox,
  emailPalette,
  emailQuote,
  wrapInBrandedTemplate,
} from './base-template';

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
  /**
   * The absolute link to this report on the admin page (D-21), or absent. Built
   * from the reference only; never a signed URL or a token.
   */
  adminReportUrl?: string | null;
}

/** How the account email reads (OQ-S10, RC-3). */
export type IssueReportAccountEmailState =
  | { kind: 'usable'; address: string }
  | { kind: 'none' }
  | { kind: 'closed' };

/** The fixed words of the email. */
export const ISSUE_REPORT_SUPPORT_COPY = {
  // Changed 2026-12-11 (Offir): clearer subject and layout. Was "Problem report R-XXXXXXXX (bug)".
  subjectPrefix: 'Issue report',
  heading: 'Issue report',
  lead: 'A Business OS user reported an issue.',
  labels: {
    reference: 'Reference',
    accountId: 'Account ID',
    accountEmail: 'Account email',
    page: 'Page',
    area: 'Area',
    environment: 'Environment',
    categoryHint: 'Type',
    time: 'Time',
    message: 'What they wrote',
  },
  /** The words for each hint: the subject tag and the label above the heading. */
  hintLabels: { bug: 'Bug', support: 'Question', feature: 'Idea' },
  areaNotMapped: 'Not mapped',
  hintNone: 'Not chosen',
  // SA Q7 wording.
  noEmail: 'No email address on record. Reply by email is not possible; reach the customer in the app.',
  // RC-3 wording.
  closedAccount: 'Account closed, or no email address on record',
  // Admin side D-21: the one link, to the admin report page.
  openReport: 'Open this report',
  replyLine: 'Reply to this email to answer the customer directly.',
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
  // `[Bug] Issue report R-XXXXXXXX`: the type first, so the inbox can be scanned by it.
  const prefix = `${ISSUE_REPORT_SUPPORT_COPY.subjectPrefix} ${reference}`;
  return categoryHint === null ? prefix : `[${ISSUE_REPORT_SUPPORT_COPY.hintLabels[categoryHint]}] ${prefix}`;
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

/** The admin page path for one report (D-21). The reference is the only input. */
export function issueReportAdminPath(reference: string): string {
  if (!ISSUE_REPORT_REFERENCE_PATTERN.test(reference)) throw new Error('Invalid issue report reference');
  return `/admin/issue-reports?report=${reference}`;
}

/**
 * The link to show, or null. Accepted only when it is an http(s) URL that ends
 * with this report's own admin path, so a wrong value can never put another
 * link (or a token) in the email.
 */
function adminReportUrlOf(url: string | null | undefined, reference: string): string | null {
  if (!url) return null;
  const lower = url.toLowerCase();
  if (!lower.startsWith('https://') && !lower.startsWith('http://')) return null;
  if (!url.endsWith(issueReportAdminPath(reference))) return null;
  return url;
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
  const hint = report.category_hint ? copy.hintLabels[report.category_hint] : copy.hintNone;
  const emailWords =
    emailState.kind === 'usable' ? emailState.address : emailState.kind === 'closed' ? copy.closedAccount : copy.noEmail;

  // HTML: every value escaped once, here, where it enters the markup.
  const emailHtml =
    emailState.kind === 'usable'
      ? `<span dir="ltr">${escapeHtml(emailState.address)}</span>`
      : `<em>${escapeHtml(emailWords)}</em>`;
  const rows = [
    emailDetailRow(escapeHtml(copy.labels.accountEmail), emailHtml, branding),
    emailDetailRow(escapeHtml(copy.labels.accountId), `<span dir="ltr">${escapeHtml(report.user_id)}</span>`, branding),
    emailDetailRow(escapeHtml(copy.labels.page), `<bdi dir="ltr">${escapeHtml(page)}</bdi>`, branding),
    emailDetailRow(escapeHtml(copy.labels.area), escapeHtml(area), branding),
    emailDetailRow(escapeHtml(copy.labels.environment), escapeHtml(report.environment), branding),
    emailDetailRow(escapeHtml(copy.labels.time), escapeHtml(time), branding),
  ];
  const adminUrl = adminReportUrlOf(data.adminReportUrl, report.reference);
  if (adminUrl) {
    rows.push(
      emailDetailRow(
        escapeHtml(copy.openReport),
        `<a href="${escapeHtml(adminUrl)}" dir="ltr" style="color: ${palette.brand};">${escapeHtml(report.reference)}</a>`,
        branding,
      ),
    );
  }
  const messageHtml = linesOf(report.message).map(escapeHtml).join('<br>');

  // Layout (2026-12-11): the type as a label, the reference as the heading,
  // the customer's own words first (what support reads first), then the facts,
  // then how to answer.
  const content = `
    <div dir="ltr" style="text-align: left;">
      ${emailEyebrow(escapeHtml(hint), branding)}
      <h1 style="margin: 0 0 6px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${palette.ink};">${escapeHtml(copy.heading)} <span dir="ltr">${escapeHtml(report.reference)}</span></h1>
      <p style="margin: 0 0 20px; font-size: 15px; line-height: 1.6; color: ${palette.inkMuted};">${escapeHtml(copy.lead)}</p>
      ${emailQuote(escapeHtml(copy.labels.message), `<bdi dir="auto">${messageHtml}</bdi>`, branding)}
      ${emailDetailsTable(rows, branding)}
      ${
        emailState.kind === 'usable'
          ? emailNoticeBox(escapeHtml(copy.replyLine), 'info', branding)
          : emailNoticeBox(escapeHtml(emailWords), 'warning', branding)
      }
    </div>
  `;

  // Text: the same rows and the same page encoding (§14.3), built here.
  const text = [
    `${copy.heading} ${report.reference} (${copy.labels.categoryHint}: ${hint})`,
    '',
    copy.lead,
    '',
    `${copy.labels.message}:`,
    ...linesOf(report.message),
    '',
    `${copy.labels.accountEmail}: ${emailWords}`,
    `${copy.labels.accountId}: ${report.user_id}`,
    `${copy.labels.page}: ${page}`,
    `${copy.labels.area}: ${area}`,
    `${copy.labels.environment}: ${report.environment}`,
    `${copy.labels.time}: ${time}`,
    ...(adminUrl ? [`${copy.openReport}: ${adminUrl}`] : []),
    ...(emailState.kind === 'usable' ? ['', copy.replyLine] : []),
  ].join(LF);

  return { subject, html: wrapInBrandedTemplate(content, branding), text };
}

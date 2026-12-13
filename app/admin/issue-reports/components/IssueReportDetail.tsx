'use client';

/**
 * The open report, inside the page's AdminDrawer (workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md §5a M-3 to M-11, D-7,
 * D-10, D-16, D-24; requirement 2.4a, 3.1, section 15.5).
 *
 * Every owner value is a React text node (escaped), never HTML. The "Handle
 * it" buttons are enabled from `isIssueReportMoveAllowed`, the same function
 * the status route uses, so the screen never offers a move the server refuses.
 * Close asks for the reason in the page's dialog (D-16); the other moves are
 * one click. "Reply by email" is a mailto with the reference as the subject
 * (Offir G-17), shown only when the account has a usable email.
 */

import { Mail } from 'lucide-react';

import { DrawerField, DrawerFields, DrawerSection } from '@/app/admin/components/layout/AdminDrawer';
import { formatShortId } from '@/app/admin/components/layout/adminTable';
import { formatUtc } from '@/app/admin/components/layout/adminFormat';
import { StatusChip } from '@/app/admin/components/layout/StatusChip';
import {
  ISSUE_REPORT_CATEGORY_WORDS,
  ISSUE_REPORT_HANDLING_CATEGORIES,
  isIssueReportMoveAllowed,
  type IssueReportHandlingAction,
  type IssueReportHandlingState,
} from '@/lib/business-os/issue-reports/issueReportHandling';

import {
  EMAIL_UNREAD,
  HINT_WORDS,
  NO_EMAIL,
  NO_NAME,
  emailName,
  emailState,
  lastChangeSentence,
  replyMailto,
  statusChip,
} from '../issueReportsFormat';
import type { IssueReportDetailView } from '../issueReportsTypes';
import { IssueReportScreenshotCard } from './IssueReportScreenshotCard';

const OPTION =
  'min-h-[34px] rounded-lg border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:cursor-not-allowed disabled:opacity-40';
const OPTION_OFF = `${OPTION} border-slate-600 bg-slate-800 text-slate-200 hover:border-purple-400`;
const OPTION_ON = `${OPTION} border-purple-500 bg-purple-500/30 text-white`;

export interface IssueReportDetailProps {
  report: IssueReportDetailView;
  /** A move in flight: every Handle it button is disabled. */
  busy: boolean;
  /** The fixed line under Handle it after a failed or stale change. */
  moveMessage: { tone: 'error' | 'stale'; text: string } | null;
  deleteFailed: boolean;
  onMove: (move: IssueReportHandlingAction) => void;
  onAskClose: (opener: HTMLButtonElement) => void;
  onReload: () => void;
  onAskDeleteScreenshot: (opener: HTMLButtonElement) => void;
}

export function IssueReportDetail({
  report,
  busy,
  moveMessage,
  deleteFailed,
  onMove,
  onAskClose,
  onReload,
  onAskDeleteScreenshot,
}: IssueReportDetailProps) {
  const current: IssueReportHandlingState = {
    status: report.status,
    category: report.category,
    closedReason: report.closedReason,
  };
  const allowed = (move: IssueReportHandlingAction) => !busy && isIssueReportMoveAllowed(current, move);
  const status = statusChip(report.status);
  const mailto = replyMailto(report.accountEmail, report.reference);
  const emailWords =
    report.accountEmailState === 'usable'
      ? report.accountEmail
      : report.accountEmailState === 'unread'
        ? EMAIL_UNREAD
        : NO_EMAIL;

  return (
    <div className="space-y-6">
      <DrawerSection title="Report" testId="report-header">
        <div className="mb-3" data-testid="drawer-reporter">
          <p className="text-base font-semibold text-white" dir="auto">{report.accountName ?? NO_NAME}</p>
          <p className="text-sm text-slate-300" dir="ltr">{emailWords}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={status.tone} testId="drawer-status">
            {status.label}
          </StatusChip>
          {mailto && (
            <a
              href={mailto}
              data-testid="reply-by-email"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              Reply by email
            </a>
          )}
        </div>
        <DrawerFields>
          <DrawerField label="Account">
            <span className="font-mono text-xs" title={report.accountId} dir="ltr">
              {formatShortId(report.accountId)}
            </span>
          </DrawerField>
          <DrawerField label="Received">{formatUtc(report.createdAt)} UTC</DrawerField>
          <DrawerField label="They picked">{report.categoryHint ? HINT_WORDS[report.categoryHint] : 'no chip'}</DrawerField>
        </DrawerFields>
        <p className="mt-3 whitespace-pre-wrap rounded-lg border border-slate-700 bg-slate-800/60 p-3 text-sm text-slate-100" dir="auto" data-testid="report-message">
          {report.message}
        </p>
      </DrawerSection>

      <DrawerSection title="Handle it" testId="handle-it">
        <p className="text-xs text-slate-400">Every change is saved to the audit log. The customer sees the status in My reports.</p>
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="It is a">
            <span className="w-20 text-sm text-slate-400">It is a</span>
            {ISSUE_REPORT_HANDLING_CATEGORIES.map((category) => {
              const pressed = report.category === category;
              const move: IssueReportHandlingAction = { action: 'set_category', category };
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={pressed}
                  data-testid={`category-${category}`}
                  className={pressed ? OPTION_ON : OPTION_OFF}
                  disabled={!allowed(move)}
                  onClick={() => onMove(move)}
                >
                  {ISSUE_REPORT_CATEGORY_WORDS[category]}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status">
            <span className="w-20 text-sm text-slate-400">Status</span>
            <button type="button" data-testid="start-review" className={OPTION_OFF} disabled={!allowed({ action: 'start_review' })} onClick={() => onMove({ action: 'start_review' })}>
              Start review
            </button>
            <button type="button" data-testid="mark-resolved" className={OPTION_OFF} disabled={!allowed({ action: 'resolve' })} onClick={() => onMove({ action: 'resolve' })}>
              Mark resolved
            </button>
            <button
              type="button"
              data-testid="close-report"
              className={OPTION_OFF}
              disabled={!allowed({ action: 'close', reason: 'duplicate' })}
              onClick={(event) => onAskClose(event.currentTarget)}
            >
              Close
            </button>
            <button type="button" data-testid="reopen" className={OPTION_OFF} disabled={!allowed({ action: 'reopen' })} onClick={() => onMove({ action: 'reopen' })}>
              Reopen
            </button>
          </div>
          <p className="text-sm text-slate-300" data-testid="last-change">
            {lastChangeSentence(report.lastChange)}
          </p>
          {moveMessage && (
            <p role="alert" data-testid="move-message" className={moveMessage.tone === 'stale' ? 'text-sm text-amber-200' : 'text-sm text-red-300'}>
              {moveMessage.text}{' '}
              {moveMessage.tone === 'stale' && (
                <button type="button" className="underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500" onClick={onReload}>
                  Reload
                </button>
              )}
            </p>
          )}
        </div>
      </DrawerSection>

      <DrawerSection title="Where and on what" testId="where">
        <DrawerFields>
          <DrawerField label="Page">
            <span className="font-mono text-xs" dir="ltr">{report.where.page}</span>
          </DrawerField>
          <DrawerField label="Area">{report.where.area ?? 'none (no map entry)'}</DrawerField>
          <DrawerField label="Environment">{report.where.environment}</DrawerField>
          <DrawerField label="App version">{report.where.appVersion}</DrawerField>
          <DrawerField label="Browser">{report.where.browser}</DrawerField>
          <DrawerField label="Language">{report.where.language}</DrawerField>
          <DrawerField label="Time zone">{report.where.timezone}</DrawerField>
          <DrawerField label="Plan">{report.where.plan}</DrawerField>
        </DrawerFields>
        <p className="mt-2 text-xs text-slate-400" data-testid="removed-items">
          {report.where.removed.length === 0 ? 'The user kept every detail.' : `The user removed: ${report.where.removed.join(', ')}.`}
        </p>
      </DrawerSection>

      <IssueReportScreenshotCard
        key={`${report.reference}:${report.screenshot.state}`}
        reference={report.reference}
        screenshot={report.screenshot}
        deleteFailed={deleteFailed}
        onAskDelete={onAskDeleteScreenshot}
      />

      <DrawerSection title="Recent errors and failed requests" testId="events">
        {!report.events.collected ? (
          <p className="text-sm text-slate-400">Not collected for this report.</p>
        ) : report.events.lines.length === 0 ? (
          <p className="text-sm text-slate-400">None in the 15 minutes before the report.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-700">
            <table className="min-w-full text-left text-xs text-slate-300" aria-label="Recent errors and failed requests">
              <thead className="bg-slate-800/60 text-[11px] uppercase tracking-wide text-slate-400">
                <tr>
                  <th scope="col" className="px-2 py-1.5">Request or error</th>
                  <th scope="col" className="px-2 py-1.5">Result</th>
                  <th scope="col" className="px-2 py-1.5">When (UTC)</th>
                  <th scope="col" className="px-2 py-1.5">Correlation ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {report.events.lines.map((line, index) => (
                  <tr key={`${line.kind}-${index}`}>
                    <td className="px-2 py-1.5 font-mono" dir="ltr">{line.what}</td>
                    <td className="px-2 py-1.5">{line.result}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">{line.at ? formatUtc(line.at) : 'Unknown'}</td>
                    <td className="px-2 py-1.5 font-mono" dir="ltr">{line.correlationId ?? 'None'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DrawerSection>

      <DrawerSection title="Emails sent" testId="emails">
        {report.emails === null ? (
          <p className="text-sm text-amber-200">Could not read the emails for this report.</p>
        ) : report.emails.length === 0 ? (
          <p className="text-sm text-slate-400">No email is queued for this report.</p>
        ) : (
          <DrawerFields>
            {report.emails.map((line, index) => (
              <DrawerField key={`${line.kind}-${index}`} label={emailName(line.kind)}>
                {emailState(line)}
              </DrawerField>
            ))}
          </DrawerFields>
        )}
      </DrawerSection>
    </div>
  );
}

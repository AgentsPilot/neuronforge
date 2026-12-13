'use client';

/**
 * Issue reports (Admin › Monitor; workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * B.4, B.5, C.4, D.3 to D.5; requirement 2.4a, 3.1; Admin Layout Standard).
 *
 * SA RC-1: a CLIENT page that receives nothing from the server: no server
 * props, no server fetch. The layout's `requireAdminPage` can be skipped with a
 * crafted router-state header, which is harmless only because of this; every
 * read and write goes through /api/admin/issue-reports/*, each gated by
 * `requireAdmin`. A source guard in __tests__ pins it. If this ever becomes a
 * server component it must call `requireAdminPage()` first.
 *
 * Header ("{n} waiting for a person", a link to Scheduled jobs & queues) →
 * filter bar (Status, Category, Picture in the URL; page in the URL) → content
 * (loading, error, empty, or the count line, the table and paging) → one
 * page-level drawer keyed by the open report → the confirm dialogs (Close with
 * a reason, delete the screenshot any time, and "Delete the screenshot?" after
 * Resolve or Close).
 *
 * The deep link `?report=R-…` (support email, D-2, SA RC-7) is read once,
 * opens that report's drawer even when it is not on the loaded page, and is
 * removed from the URL; it is never written back. An unknown reference closes
 * the drawer and shows a fixed notice.
 *
 * Status first, then the screenshot (RC-R7 d): the delete prompt is a second
 * request after the status change succeeded, and its failure never touches the
 * status. Logs carry ids, statuses and HTTP codes only, never owner text.
 */

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { clientLogger } from '@/lib/logger/client';
import { AdminConfirmDialog } from '@/app/admin/components/layout/AdminConfirmDialog';
import { AdminDrawer } from '@/app/admin/components/layout/AdminDrawer';
import { AdminPageHeader } from '@/app/admin/components/layout/AdminPageHeader';
import { AdminFilterBar, ADMIN_FIELD_CONTROL, ADMIN_FIELD_LABEL } from '@/app/admin/components/layout/AdminFilterBar';
import { AdminEmpty, AdminError, AdminLoading, AdminNotice } from '@/app/admin/components/layout/AdminStates';
import { ADMIN_BUTTON, ADMIN_COUNT_LINE } from '@/app/admin/components/layout/adminTable';
import { ADMIN_NETWORK_ERROR, readAdminResponse } from '@/app/admin/components/layout/readAdminResponse';
import { useAdminFilters } from '@/app/admin/components/layout/useAdminFilters';
import { useDrawerResource, type DrawerRead } from '@/app/admin/components/layout/useDrawerResource';
import {
  ISSUE_REPORT_CLOSED_REASON_WORDS,
  ISSUE_REPORT_HANDLING_REASONS,
  type IssueReportHandlingAction,
} from '@/lib/business-os/issue-reports/issueReportHandling';
import { ISSUE_REPORT_REFERENCE_PATTERN, type IssueReportClosedReason } from '@/lib/business-os/issue-reports/issueReportModel';

import { IssueReportDetail } from './components/IssueReportDetail';
import { IssueReportsTable } from './components/IssueReportsTable';
import {
  CATEGORY_FILTER_WORDS,
  DEEP_LINK_NOT_FOUND,
  DELETE_SCREENSHOT_FAILED,
  ISSUE_REPORTS_FILTER_SPEC,
  ISSUE_REPORTS_WHAT,
  ISSUE_REPORT_CATEGORY_FILTERS,
  ISSUE_REPORT_PICTURE_FILTERS,
  ISSUE_REPORT_STATUS_FILTERS,
  STATUS_CHANGE_FAILED,
  STATUS_FILTER_WORDS,
} from './issueReportsFilters';
import type { IssueReportDetailView, IssueReportListPayload, IssueReportListRow } from './issueReportsTypes';

const logger = clientLogger.child({ module: 'AdminIssueReportsPage' });

const PURPOSE = 'Problems Business OS customers reported, and where each one stands. Times are UTC.';

/** SA CR-2: the reference is stored when the prompt opens, so the delete never depends on the drawer's re-read. */
type DeleteAsk = { kind: 'any_time'; reference: string } | { kind: 'after_status'; reference: string; status: 'resolved' | 'closed' };

export default function AdminIssueReportsPage() {
  const { filters, setFilters, clear, isDefault } = useAdminFilters(ISSUE_REPORTS_FILTER_SPEC);
  const statusId = useId();
  const categoryId = useId();
  const pictureId = useId();

  const [list, setList] = useState<IssueReportListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const readSeq = useRef(0);
  const contentRef = useRef<HTMLDivElement | null>(null);

  // The drawer: `openReference` names the report; `isOpen` drives the panel.
  const [isOpen, setIsOpen] = useState(false);
  const [openReference, setOpenReference] = useState<string | null>(null);
  const [detailVersion, setDetailVersion] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const fromDeepLink = useRef(false);
  const [deepLinkMissing, setDeepLinkMissing] = useState(false);
  const lastDetailStatus = useRef<number | null>(null);

  const [moving, setMoving] = useState(false);
  const [moveMessage, setMoveMessage] = useState<{ tone: 'error' | 'stale'; text: string } | null>(null);
  const [closeAsk, setCloseAsk] = useState(false);
  const [closeReason, setCloseReason] = useState<IssueReportClosedReason | null>(null);
  const [deleteAsk, setDeleteAsk] = useState<DeleteAsk | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  /** SA CR-2: the error shown inside the delete dialog, which stays open on a failure. */
  const [deleteDialogError, setDeleteDialogError] = useState<string | null>(null);
  const dialogOpener = useRef<HTMLElement | null>(null);

  const fetchList = useCallback(async () => {
    readSeq.current += 1;
    const seq = readSeq.current;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      status: filters.status,
      category: filters.category,
      picture: filters.picture,
      page: filters.page,
    });
    let response: Response;
    try {
      response = await fetch(`/api/admin/issue-reports?${params}`, { cache: 'no-store' });
    } catch (err) {
      logger.error({ err }, 'Issue report list request failed');
      if (seq === readSeq.current) {
        setError(ADMIN_NETWORK_ERROR);
        setLoading(false);
      }
      return;
    }
    const result = await readAdminResponse<IssueReportListPayload>(response, { what: ISSUE_REPORTS_WHAT, sessionEndedCopy: true });
    if (seq !== readSeq.current) return;
    if (!result.ok || !Array.isArray(result.data?.rows)) {
      logger.warn({ httpStatus: response.status }, 'Issue report list read failed');
      setError(result.ok ? `Could not read ${ISSUE_REPORTS_WHAT}. Try again in a moment.` : result.message);
      setLoading(false);
      return;
    }
    setList(result.data);
    setReadAt(new Date().toISOString());
    setNow(Date.now());
    setLoading(false);
  }, [filters.status, filters.category, filters.picture, filters.page]);

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  // SA CR-6: a `report` key that is present but malformed is never fetched (the
  // hook ignores it and its first write removes it); it shows the same notice.
  const searchParams = useSearchParams();
  const rawReportChecked = useRef(false);
  useEffect(() => {
    if (rawReportChecked.current) return;
    rawReportChecked.current = true;
    const raw = searchParams?.get('report');
    if (raw !== null && raw !== undefined && !ISSUE_REPORT_REFERENCE_PATTERN.test(raw)) setDeepLinkMissing(true);
  }, [searchParams]);

  // SA RC-7: the one-shot deep link, read once; the hook has already removed it from the address bar.
  const pendingReport = filters.report;
  useEffect(() => {
    if (!pendingReport) return;
    fromDeepLink.current = true;
    opener.current = null;
    setOpenReference(pendingReport);
    setIsOpen(true);
    setFilters({ report: '' });
  }, [pendingReport, setFilters]);

  const readDetail = useCallback(async (key: string, signal: AbortSignal): Promise<DrawerRead<IssueReportDetailView>> => {
    const reference = key.split('|')[0];
    const response = await fetch(`/api/admin/issue-reports/${encodeURIComponent(reference)}`, { signal, cache: 'no-store' });
    lastDetailStatus.current = response.status;
    const result = await readAdminResponse<IssueReportDetailView>(response, { what: 'this report', sessionEndedCopy: true });
    if (!result.ok) {
      logger.warn({ httpStatus: response.status }, 'Issue report detail read failed');
      return { ok: false, message: result.message };
    }
    return { ok: true, data: result.data };
  }, []);

  const detail = useDrawerResource<IssueReportDetailView>(
    isOpen && openReference ? `${openReference}|${detailVersion}` : null,
    readDetail,
  );

  // SA RC-7: an unknown reference from the link closes the drawer and shows the notice.
  useEffect(() => {
    if (detail.kind === 'error' && fromDeepLink.current && lastDetailStatus.current === 404) {
      fromDeepLink.current = false;
      setIsOpen(false);
      setOpenReference(null);
      setDeepLinkMissing(true);
    }
    if (detail.kind === 'ready') fromDeepLink.current = false;
  }, [detail]);

  const openRow = (row: IssueReportListRow, button: HTMLButtonElement) => {
    opener.current = button;
    fromDeepLink.current = false;
    setMoveMessage(null);
    setDeleteFailed(false);
    setOpenReference(row.reference);
    setIsOpen(true);
  };

  const returnFocus = () => {
    if (opener.current?.isConnected) opener.current.focus();
    else contentRef.current?.focus();
  };
  const returnDialogFocus = () => {
    if (dialogOpener.current?.isConnected) dialogOpener.current.focus();
    else contentRef.current?.focus();
  };

  const report = detail.kind === 'ready' ? detail.data : null;

  /** One move; status first. Answers whether it went through. */
  const sendMove = async (move: IssueReportHandlingAction): Promise<boolean> => {
    if (!report) return false;
    setMoving(true);
    setMoveMessage(null);
    let response: Response;
    try {
      response = await fetch(`/api/admin/issue-reports/${encodeURIComponent(report.reference)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...move, expected: { status: report.status, category: report.category } }),
      });
    } catch (err) {
      logger.error({ err }, 'Issue report status request failed');
      setMoveMessage({ tone: 'error', text: ADMIN_NETWORK_ERROR });
      setMoving(false);
      return false;
    }
    const result = await readAdminResponse<{ status: string }>(response, { what: 'the change', sessionEndedCopy: true });
    setMoving(false);
    if (!result.ok) {
      logger.warn({ httpStatus: response.status, action: move.action }, 'Issue report status change refused');
      setMoveMessage({ tone: response.status === 409 ? 'stale' : 'error', text: result.message || STATUS_CHANGE_FAILED });
      return false;
    }
    setDetailVersion((v) => v + 1);
    void fetchList();
    // RC-R7 d: the screenshot question comes after the status change, as its own request.
    if ((move.action === 'resolve' || move.action === 'close') && report.screenshot.state === 'attached') {
      setDeleteDialogError(null);
      setDeleteAsk({ kind: 'after_status', reference: report.reference, status: move.action === 'resolve' ? 'resolved' : 'closed' });
    }
    return true;
  };

  /**
   * SA CR-2: deletes the screenshot of the reference stored when the prompt
   * opened, never the drawer's current `report` (which is null while it
   * re-reads after a status change). On failure the dialog stays open with
   * the error (resolve `false`), so the admin can try again or keep it.
   */
  const deleteScreenshot = async (reference: string): Promise<boolean> => {
    setDeleteFailed(false);
    setDeleteDialogError(null);
    let response: Response;
    try {
      response = await fetch(`/api/admin/issue-reports/${encodeURIComponent(reference)}/screenshot`, { method: 'DELETE' });
    } catch (err) {
      logger.error({ err }, 'Issue report screenshot delete request failed');
      setDeleteFailed(true);
      setDeleteDialogError(ADMIN_NETWORK_ERROR);
      return false;
    }
    const result = await readAdminResponse<{ alreadyGone: boolean }>(response, { what: 'the screenshot', sessionEndedCopy: true });
    if (!result.ok) {
      logger.warn({ httpStatus: response.status }, 'Issue report screenshot delete failed');
      setDeleteFailed(true);
      setDeleteDialogError(result.message || DELETE_SCREENSHOT_FAILED);
      return false;
    }
    setDetailVersion((v) => v + 1);
    void fetchList();
    return true;
  };

  const page = Number(filters.page) || 1;
  const pageCount = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  const isFiltered = !isDefault;

  const headerActions = (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {list && (
        <span data-testid="waiting-count" className="text-slate-200">
          {list.waiting} waiting for a person
        </span>
      )}
      <Link href="/admin/jobs-queues" className="text-purple-300 underline hover:text-purple-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500">
        Scheduled jobs &amp; queues
      </Link>
    </div>
  );

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Issue reports" purpose={PURPOSE} actions={headerActions} />

      <AdminFilterBar
        what={ISSUE_REPORTS_WHAT}
        busy={loading}
        onRefresh={() => void fetchList()}
        readAt={readAt}
        onClear={clear}
        canClear={!isDefault}
      >
        <div>
          <label htmlFor={statusId} className={ADMIN_FIELD_LABEL}>Status</label>
          <select id={statusId} value={filters.status} onChange={(e) => setFilters({ status: e.target.value, page: '1' })} className={ADMIN_FIELD_CONTROL}>
            {ISSUE_REPORT_STATUS_FILTERS.map((value) => (
              <option key={value} value={value}>{STATUS_FILTER_WORDS[value]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={categoryId} className={ADMIN_FIELD_LABEL}>Category</label>
          <select id={categoryId} value={filters.category} onChange={(e) => setFilters({ category: e.target.value, page: '1' })} className={ADMIN_FIELD_CONTROL}>
            {ISSUE_REPORT_CATEGORY_FILTERS.map((value) => (
              <option key={value} value={value}>{CATEGORY_FILTER_WORDS[value]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={pictureId} className={ADMIN_FIELD_LABEL}>Picture</label>
          <select id={pictureId} value={filters.picture} onChange={(e) => setFilters({ picture: e.target.value, page: '1' })} className={ADMIN_FIELD_CONTROL}>
            {ISSUE_REPORT_PICTURE_FILTERS.map((value) => (
              <option key={value} value={value}>{value === 'yes' ? 'Holds a picture' : 'All'}</option>
            ))}
          </select>
        </div>
      </AdminFilterBar>

      <div ref={contentRef} tabIndex={-1} aria-busy={loading} data-testid="issue-reports-content" className="space-y-4 focus:outline-none">
        {deepLinkMissing && (
          <AdminNotice testId="deep-link-missing">{DEEP_LINK_NOT_FOUND}</AdminNotice>
        )}
        {error && <AdminError message={error} testId="issue-reports-error" onRetry={() => void fetchList()} />}
        {!error && !list && <AdminLoading what={ISSUE_REPORTS_WHAT} />}
        {!error && list && list.rows.length === 0 && (
          <AdminEmpty
            testId="issue-reports-empty"
            message={isFiltered ? 'No reports match these filters.' : 'No reports yet.'}
            onClear={isFiltered ? clear : undefined}
          />
        )}
        {!error && list && list.rows.length > 0 && (
          <>
            <p data-testid="issue-reports-count" className={ADMIN_COUNT_LINE}>
              {list.total === 1 ? '1 report' : `${list.total} reports`}, newest first
            </p>
            <IssueReportsTable rows={list.rows} emailsRead={list.emailsRead !== false} openReference={isOpen ? openReference : null} now={now} onOpen={openRow} />
            {pageCount > 1 && (
              <div className="flex items-center gap-3 text-sm text-slate-300">
                <button type="button" className={ADMIN_BUTTON} disabled={page <= 1} onClick={() => setFilters({ page: String(page - 1) })}>
                  Previous
                </button>
                <span>Page {page} of {pageCount}</span>
                <button type="button" className={ADMIN_BUTTON} disabled={page >= pageCount} onClick={() => setFilters({ page: String(page + 1) })}>
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <AdminDrawer
        open={isOpen && openReference !== null}
        onClose={() => setIsOpen(false)}
        onReturnFocus={returnFocus}
        title={openReference ? `Report ${openReference}` : ''}
        titleSuffix={report ? report.createdAt.slice(0, 16).replace('T', ' ') : undefined}
        testId="issue-report-drawer"
      >
        {detail.kind === 'loading' && <AdminLoading what="this report" />}
        {detail.kind === 'error' && <AdminError message={detail.message} testId="issue-report-detail-error" onRetry={() => setDetailVersion((v) => v + 1)} />}
        {report && (
          <IssueReportDetail
            report={report}
            busy={moving}
            moveMessage={moveMessage}
            deleteFailed={deleteFailed}
            onMove={(move) => void sendMove(move)}
            onAskClose={(button) => {
              dialogOpener.current = button;
              setCloseReason(null);
              setCloseAsk(true);
            }}
            onReload={() => {
              setMoveMessage(null);
              setDetailVersion((v) => v + 1);
              void fetchList();
            }}
            onAskDeleteScreenshot={(button) => {
              dialogOpener.current = button;
              setDeleteDialogError(null);
              setDeleteAsk({ kind: 'any_time', reference: report.reference });
            }}
          />
        )}
      </AdminDrawer>

      {/* D-16: Close asks for the reason, one request with it. */}
      <AdminConfirmDialog
        open={closeAsk}
        title="Close this report?"
        confirmLabel="Close report"
        busyLabel="Closing…"
        testId="close-report-dialog"
        canConfirm={closeReason !== null}
        onConfirm={async () => {
          if (!closeReason) return false;
          await sendMove({ action: 'close', reason: closeReason });
        }}
        onClose={() => setCloseAsk(false)}
        onReturnFocus={returnDialogFocus}
      >
        <fieldset className="space-y-2">
          <legend className="text-sm text-slate-300">Why</legend>
          {ISSUE_REPORT_HANDLING_REASONS.map((reason) => (
            <label key={reason} className="flex items-center gap-2 text-sm text-slate-200">
              <input
                type="radio"
                name="close-reason"
                value={reason}
                checked={closeReason === reason}
                onChange={() => setCloseReason(reason)}
                data-testid={`close-reason-${reason}`}
              />
              {ISSUE_REPORT_CLOSED_REASON_WORDS[reason]}
            </label>
          ))}
        </fieldset>
      </AdminConfirmDialog>

      {/* D-14 any time, D-15 after Resolve or Close: the same delete, worded for when it is asked. */}
      <AdminConfirmDialog
        open={deleteAsk !== null}
        title={deleteAsk?.kind === 'after_status' ? 'Delete the screenshot?' : "Delete this screenshot? It can't be brought back."}
        description={
          deleteAsk?.kind === 'after_status'
            ? `The report is ${deleteAsk.status === 'resolved' ? 'Resolved' : 'Closed'}. The screenshot is no longer needed.`
            : undefined
        }
        cancelLabel={deleteAsk?.kind === 'after_status' ? 'Keep it' : 'Cancel'}
        confirmLabel="Delete"
        busyLabel="Deleting…"
        tone="danger"
        testId="delete-screenshot-dialog"
        onConfirm={() => (deleteAsk ? deleteScreenshot(deleteAsk.reference) : Promise.resolve(true))}
        onClose={() => {
          setDeleteAsk(null);
          setDeleteDialogError(null);
        }}
        onReturnFocus={returnDialogFocus}
      >
        {deleteDialogError && (
          <p role="alert" data-testid="delete-dialog-error" className="text-sm text-red-300">
            {deleteDialogError}
          </p>
        )}
      </AdminConfirmDialog>
    </div>
  );
}

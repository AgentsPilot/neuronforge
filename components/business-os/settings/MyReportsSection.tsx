'use client';

/**
 * Settings › Help › My reports (admin side workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-18, D-20, E.5;
 * requirement 3.2, section 7, section 15.6; Offir X-8).
 *
 * Renders nothing unless the server-evaluated access says My reports is open
 * for this account (`useIssueReportingAccess`, SA Q-S4). A "Help" group with
 * one row, "My reports", opening a SettingsDrawer (the plan row's pattern).
 * The list is read only when the drawer opens: no request on page load.
 * Columns Reference, Date, What you wrote, Status; newest first; the message
 * on one line with an ellipsis; dates in the account's time zone (the route
 * sends it; null uses the browser's, display only); the status words from the
 * one mapping function (RC-R9). References are isolated left to right in
 * Hebrew. No close reason, no who changed it, no picture.
 */

import { useCallback, useRef, useState } from 'react';
import { ChevronRight, LifeBuoy } from 'lucide-react';

import { clientLogger } from '@/lib/logger/client';
import { cn } from '@/lib/utils';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { useIssueReportingAccess } from '@/components/business-os/issue-report/IssueReportingAccessProvider';
import type { IssueReportCustomerStatusLabel } from '@/lib/business-os/issue-reports/issueReportModel';
import { SettingsDrawer } from './SettingsDrawer';

const logger = clientLogger.child({ module: 'MyReportsSection' });

export interface MyReportRow {
  reference: string;
  createdAt: string;
  excerpt: string;
  statusLabel: IssueReportCustomerStatusLabel;
}

type ReadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; rows: MyReportRow[]; timezone: string | null };

/** A date in the account's zone; an unknown zone falls back to the browser's. */
export function formatMyReportDate(iso: string, locale: string, timezone: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale, timezone ? { ...options, timeZone: timezone } : options).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(date);
  }
}

export function MyReportsSection() {
  const access = useIssueReportingAccess();
  const { t, isRTL, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ReadState>({ kind: 'idle' });
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    seq.current += 1;
    const mine = seq.current;
    setState({ kind: 'loading' });
    try {
      const response = await fetch('/api/business-os/issue-reports/mine', { cache: 'no-store' });
      const body = (await response.json().catch(() => null)) as
        | { success?: boolean; data?: { rows?: unknown; timezone?: unknown } }
        | null;
      if (mine !== seq.current) return;
      if (!response.ok || !body?.success || !Array.isArray(body.data?.rows)) {
        logger.warn({ httpStatus: response.status }, 'My reports read failed');
        setState({ kind: 'error' });
        return;
      }
      setState({
        kind: 'ready',
        rows: body.data.rows as MyReportRow[],
        timezone: typeof body.data.timezone === 'string' ? body.data.timezone : null,
      });
    } catch (err) {
      logger.error({ err }, 'My reports request failed');
      if (mine === seq.current) setState({ kind: 'error' });
    }
  }, []);

  if (!access.myReportsEnabled) return null;

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) void load();
  };

  return (
    <div id="settings-section-my-reports" data-testid="settings-help-group">
      <p className="px-4 pt-4 text-xs font-semibold uppercase tracking-wide text-[var(--v2-text-muted)]">{t('issueReport.helpGroup')}</p>
      <button
        ref={rowRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(true)}
        className="w-full flex items-center justify-between p-4 hover:bg-[var(--v2-bg)] transition-colors"
        data-testid="my-reports-row"
      >
        <div className="flex items-center gap-3 text-start">
          <LifeBuoy className="w-5 h-5 text-[var(--v2-text-muted)]" aria-hidden="true" />
          <span>
            <span className="block text-sm text-[var(--v2-text-primary)]">{t('issueReport.myReports.row')}</span>
            <span className="block text-xs text-[var(--v2-text-muted)]">{t('issueReport.myReports.rowHint')}</span>
          </span>
        </div>
        <ChevronRight className={cn('w-4 h-4 text-[var(--v2-text-muted)]', isRTL && 'scale-x-[-1]')} aria-hidden="true" />
      </button>
      <SettingsDrawer
        open={open}
        onOpenChange={onOpenChange}
        title={t('issueReport.myReports.title')}
        isRTL={isRTL}
        closeLabel={t('issueReport.close')}
        returnFocusRef={rowRef}
        testId="my-reports-drawer"
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--v2-text-secondary)]">{t('issueReport.myReports.intro')}</p>
          {(state.kind === 'loading' || state.kind === 'idle') && (
            <p role="status" className="text-sm text-[var(--v2-text-muted)]">{t('issueReport.myReports.loading')}</p>
          )}
          {state.kind === 'error' && (
            <div role="alert" className="text-sm text-[var(--v2-danger,#b91c1c)]">
              {t('issueReport.myReports.error')}{' '}
              <button type="button" className="underline" onClick={() => void load()}>
                {t('issueReport.myReports.retry')}
              </button>
            </div>
          )}
          {state.kind === 'ready' && state.rows.length === 0 && (
            <p className="text-sm text-[var(--v2-text-muted)]" data-testid="my-reports-empty">{t('issueReport.myReports.empty')}</p>
          )}
          {state.kind === 'ready' && state.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="my-reports-table">
                <thead>
                  <tr className="text-start text-xs text-[var(--v2-text-muted)]">
                    <th scope="col" className="py-2 pe-3 text-start font-medium">{t('issueReport.myReports.reference')}</th>
                    <th scope="col" className="py-2 pe-3 text-start font-medium">{t('issueReport.myReports.date')}</th>
                    <th scope="col" className="py-2 pe-3 text-start font-medium">{t('issueReport.myReports.wrote')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('issueReport.myReports.status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--v2-border)]">
                  {state.rows.map((row) => (
                    <tr key={row.reference}>
                      <td className="py-2 pe-3 font-mono text-xs whitespace-nowrap">
                        <bdi dir="ltr">{row.reference}</bdi>
                      </td>
                      <td className="py-2 pe-3 whitespace-nowrap">{formatMyReportDate(row.createdAt, language, state.timezone)}</td>
                      <td className="py-2 pe-3 max-w-[14rem] truncate" dir="auto" title={row.excerpt}>
                        {row.excerpt}
                      </td>
                      <td className="py-2">{t(`issueReport.status.${row.statusLabel}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-[var(--v2-text-muted)]">{t('issueReport.myReports.footer')}</p>
        </div>
      </SettingsDrawer>
    </div>
  );
}

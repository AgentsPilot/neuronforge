'use client';

/**
 * "Details we'll attach (n)": the collapsed list of what a report carries
 * (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md tasks
 * A.7, D.1, D.2; mockup M-14 to M-17; requirement §4.4, slice 2.3; SA RC-11,
 * Q-S14; deviations X-4, X-7, X-12).
 *
 * - "Always attached": Page, Time, Account ID, with the line that they hold no
 *   business data and that our server adds the app version and environment.
 * - "You can remove these" (only when M2 is open): six rows in a fixed order,
 *   each with Remove / Add back; a removed row is struck through and the
 *   count drops. Time zone and Plan are added by our server, so they show
 *   that instead of a value (a value would need a read on open, SA Q-S14).
 *   "Recent app errors" shows the exact lines that will be sent (RC-11).
 * - The closing line.
 *
 * Presentational: the drawer owns the state and passes it in.
 */

import { useLanguage } from '@/lib/business-os/LanguageContext';
import {
  ISSUE_REPORT_REMOVABLE_KEYS,
  type IssueReportRemovableKey,
} from '@/lib/business-os/issue-reports/issueReportContext';

export interface IssueReportDetailsProps {
  page: string;
  time: string;
  accountIdShort: string;
  contextEnabled: boolean;
  /** The value line(s) of each removable item, already worded. */
  values: Readonly<Record<IssueReportRemovableKey, string[]>>;
  removed: ReadonlySet<IssueReportRemovableKey>;
  onToggleRemoved: (key: IssueReportRemovableKey) => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  /** n of the heading (G-2). */
  count: number;
  /** A picture is kept: the closing line says "Apart from the picture above" (G-5). */
  pictureKept?: boolean;
}

const ROW = 'grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto] items-start gap-3 py-2 border-b border-[var(--v2-border)] last:border-b-0 text-sm';

export function IssueReportDetails(props: IssueReportDetailsProps) {
  const { t } = useLanguage();
  const { page, time, accountIdShort, contextEnabled, values, removed, onToggleRemoved, isOpen, onToggleOpen, count, pictureKept = false } = props;

  return (
    <div className="rounded-[10px] border border-[var(--v2-border)]" data-testid="issue-report-details">
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        aria-controls="issue-report-details-body"
        className="flex w-full min-h-[48px] items-center justify-between gap-3 px-3.5 text-start text-sm font-medium text-[var(--v2-text-primary)]"
      >
        <span>{t('issueReport.details.heading', { n: count })}</span>
        <span className="text-[13px] text-[var(--v2-primary)]">
          {isOpen ? t('issueReport.details.hide') : t('issueReport.details.show')}
        </span>
      </button>

      {isOpen && (
        <div id="issue-report-details-body" className="flex flex-col gap-3 px-3.5 pb-3.5">
          <div>
            <div className="mb-1 text-xs font-semibold text-[var(--v2-text-secondary)]">{t('issueReport.details.always')}</div>
            <div className={ROW}>
              <span className="text-[var(--v2-text-secondary)]">{t('issueReport.details.page')}</span>
              <span className="font-mono break-all text-[var(--v2-text-primary)]" dir="ltr">{page}</span>
              <span />
            </div>
            <div className={ROW}>
              <span className="text-[var(--v2-text-secondary)]">{t('issueReport.details.time')}</span>
              <span className="text-[var(--v2-text-primary)]">{time}</span>
              <span />
            </div>
            <div className={ROW}>
              <span className="text-[var(--v2-text-secondary)]">{t('issueReport.details.accountId')}</span>
              <span className="font-mono text-[var(--v2-text-primary)]" dir="ltr">{accountIdShort}</span>
              <span />
            </div>
            <p className="mt-1 text-xs text-[var(--v2-text-secondary)]">
              {t('issueReport.details.alwaysNote')} {t('issueReport.details.serverNote')}
            </p>
          </div>

          {contextEnabled && (
            <div>
              <div className="mb-1 text-xs font-semibold text-[var(--v2-text-secondary)]">{t('issueReport.details.removable')}</div>
              {ISSUE_REPORT_REMOVABLE_KEYS.map((key) => {
                const gone = removed.has(key);
                const name = t(`issueReport.details.item.${key}`);
                const lines = values[key];
                return (
                  <div key={key} className={ROW} data-testid={`issue-report-detail-${key}`} data-removed={gone ? 'true' : 'false'}>
                    <span className={`text-[var(--v2-text-secondary)] ${gone ? 'line-through opacity-60' : ''}`}>{name}</span>
                    <span className={`flex min-w-0 flex-col text-[var(--v2-text-primary)] ${gone ? 'line-through opacity-60' : ''}`}>
                      {lines.map((line, index) => (
                        <span key={index} className="break-words">
                          {line}
                        </span>
                      ))}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleRemoved(key)}
                      aria-label={gone ? t('issueReport.details.addBackNamed', { item: name }) : t('issueReport.details.removeNamed', { item: name })}
                      className="min-h-[32px] px-1.5 text-[13px] font-medium text-[var(--v2-primary)] hover:underline"
                    >
                      {gone ? t('issueReport.details.addBack') : t('issueReport.details.remove')}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-xs leading-relaxed text-[var(--v2-text-secondary)]">{pictureKept ? t('issueReport.details.closingWithPicture') : t('issueReport.details.closing')}</p>
        </div>
      )}
    </div>
  );
}

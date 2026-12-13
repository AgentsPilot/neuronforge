'use client';

/**
 * The Issue reports table (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * D-5; requirement 2.4a, 3.1, SA RC-R2; layout standard §5.7, §5.8 D-2).
 *
 * Reference, Reported by (name and live login email, Offir 2026-12-13, D-25),
 * Received (UTC) with an age hint, What they wrote (the server's
 * 120-character excerpt, one line, escaped by React), Category, Status, the
 * "holds a picture" mark, and the Open button in the narrow last column. A
 * click on the row opens it too (mouse only; the Open button is the keyboard
 * path), never when the click lands on a control or while text is selected.
 */

import type { MouseEvent } from 'react';
import { ImageIcon } from 'lucide-react';

import {
  ADMIN_TABLE,
  ADMIN_TABLE_WRAP,
  ADMIN_TBODY,
  ADMIN_TD,
  ADMIN_TD_OPEN,
  ADMIN_TH,
  ADMIN_TH_OPEN,
  ADMIN_THEAD,
} from '@/app/admin/components/layout/adminTable';
import { formatUtc } from '@/app/admin/components/layout/adminFormat';
import { OpenRowButton } from '@/app/admin/components/layout/OpenRowButton';
import { StatusChip } from '@/app/admin/components/layout/StatusChip';
import { rowOpenTarget } from '@/app/admin/components/layout/rowOpenClick';

import { EMAIL_UNREAD, NO_EMAIL, NO_NAME, ageHint, categoryChip, statusChip } from '../issueReportsFormat';
import type { IssueReportListRow } from '../issueReportsTypes';

export interface IssueReportsTableProps {
  rows: readonly IssueReportListRow[];
  /** SA CR-7: false when the email lookup failed; the rows then say so instead of "No email on record". */
  emailsRead: boolean;
  /** The report the drawer shows, if any (its row is tinted). */
  openReference: string | null;
  now: number;
  onOpen: (row: IssueReportListRow, opener: HTMLButtonElement) => void;
}

export function IssueReportsTable({ rows, emailsRead, openReference, now, onOpen }: IssueReportsTableProps) {
  const handleRowClick = (event: MouseEvent<HTMLTableRowElement>, row: IssueReportListRow) => {
    const button = rowOpenTarget(event);
    if (button) onOpen(row, button);
  };

  return (
    <div className={ADMIN_TABLE_WRAP}>
      <table className={ADMIN_TABLE} aria-label="Issue reports">
        <thead className={ADMIN_THEAD}>
          <tr>
            <th scope="col" className={ADMIN_TH}>Reference</th>
            <th scope="col" className={ADMIN_TH}>Reported by</th>
            <th scope="col" className={ADMIN_TH}>Received (UTC)</th>
            <th scope="col" className={ADMIN_TH}>What they wrote</th>
            <th scope="col" className={ADMIN_TH}>Category</th>
            <th scope="col" className={ADMIN_TH}>Status</th>
            <th scope="col" className={ADMIN_TH}>
              <span className="sr-only">Picture</span>
            </th>
            <th scope="col" className={ADMIN_TH_OPEN}>
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody className={ADMIN_TBODY}>
          {rows.map((row) => {
            const status = statusChip(row.status);
            const category = categoryChip(row.category);
            return (
              <tr
                key={row.id}
                data-reference={row.reference}
                className={`cursor-pointer transition-colors hover:bg-slate-700/30 ${
                  openReference === row.reference ? 'bg-slate-700/20' : ''
                }`}
                onClick={(event) => handleRowClick(event, row)}
              >
                <td className={`${ADMIN_TD} whitespace-nowrap font-mono text-xs text-slate-200`}>
                  <span dir="ltr">{row.reference}</span>
                </td>
                <td className={ADMIN_TD} data-testid="row-reporter">
                  <span className="block text-sm text-white" dir="auto">{row.reporterName ?? NO_NAME}</span>
                  <span className="block text-xs text-slate-400" dir="ltr">{row.reporterEmail ?? (emailsRead ? NO_EMAIL : EMAIL_UNREAD)}</span>
                </td>
                <td className={`${ADMIN_TD} whitespace-nowrap`}>
                  <span className="block">{formatUtc(row.createdAt)}</span>
                  <span className="block text-xs text-slate-400">{ageHint(row.createdAt, now)}</span>
                </td>
                <td className={ADMIN_TD}>
                  <p className="line-clamp-1 max-w-md text-sm text-slate-300" dir="auto">
                    {row.excerpt}
                  </p>
                </td>
                <td className={ADMIN_TD}>
                  <StatusChip tone={category.tone}>{category.label}</StatusChip>
                </td>
                <td className={ADMIN_TD}>
                  <StatusChip tone={status.tone} testId="report-status">
                    {status.label}
                  </StatusChip>
                </td>
                <td className={ADMIN_TD}>
                  {row.hasPicture && (
                    <span title="Holds a picture" data-testid="holds-picture" className="inline-flex items-center text-slate-300">
                      <ImageIcon className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Holds a picture</span>
                    </span>
                  )}
                </td>
                <td className={ADMIN_TD_OPEN}>
                  <OpenRowButton
                    label={`Open details for report ${row.reference}`}
                    onOpen={(button) => onOpen(row, button)}
                    testId="row-open"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

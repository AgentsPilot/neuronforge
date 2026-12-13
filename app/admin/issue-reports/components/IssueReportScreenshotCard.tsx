'use client';

/**
 * The drawer's screenshot card (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * C.4, D-13, D-14; requirement 2.4a, SG-12; SA RC-8).
 *
 * Attached: asks the screenshot route for a signed link (at most 5 minutes)
 * only now, shows the picture with the caption from the stored flags, and when
 * the server's `expiresAt` passes it shows "The private link expired." with
 * "Show again". The link lives in this component's state only; it is never
 * logged or put in the URL. "Delete screenshot" asks in the page's dialog.
 * Deleted: "Screenshot deleted by {name}, {when}." None: "No screenshot attached."
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { clientLogger } from '@/lib/logger/client';
import { DrawerSection } from '@/app/admin/components/layout/AdminDrawer';
import { ADMIN_BUTTON } from '@/app/admin/components/layout/adminTable';
import { ADMIN_NETWORK_ERROR, readAdminResponse } from '@/app/admin/components/layout/readAdminResponse';

import { deletedSentence, screenshotCaption } from '../issueReportsFormat';
import type { IssueReportDetailView } from '../issueReportsTypes';

const logger = clientLogger.child({ module: 'AdminIssueReportScreenshot' });

type LinkState =
  | { kind: 'loading' }
  | { kind: 'ready'; url: string; expiresAt: number }
  | { kind: 'expired' }
  | { kind: 'error'; message: string };

export interface IssueReportScreenshotCardProps {
  reference: string;
  screenshot: IssueReportDetailView['screenshot'];
  deleteFailed: boolean;
  onAskDelete: (opener: HTMLButtonElement) => void;
}

export function IssueReportScreenshotCard({ reference, screenshot, deleteFailed, onAskDelete }: IssueReportScreenshotCardProps) {
  const [link, setLink] = useState<LinkState>({ kind: 'loading' });
  const seq = useRef(0);

  const load = useCallback(async () => {
    seq.current += 1;
    const mine = seq.current;
    setLink({ kind: 'loading' });
    let response: Response;
    try {
      response = await fetch(`/api/admin/issue-reports/${encodeURIComponent(reference)}/screenshot`, { cache: 'no-store' });
    } catch (err) {
      logger.error({ err }, 'Screenshot link request failed');
      if (mine === seq.current) setLink({ kind: 'error', message: ADMIN_NETWORK_ERROR });
      return;
    }
    const result = await readAdminResponse<{ url: string; expiresAt: string }>(response, {
      what: 'the screenshot',
      sessionEndedCopy: true,
    });
    if (mine !== seq.current) return;
    if (!result.ok || typeof result.data?.url !== 'string') {
      logger.warn({ httpStatus: response.status }, 'Screenshot link refused');
      setLink({ kind: 'error', message: result.ok ? 'Could not open the screenshot. Try again.' : result.message });
      return;
    }
    const expiresAt = new Date(result.data.expiresAt).getTime();
    setLink({ kind: 'ready', url: result.data.url, expiresAt: Number.isNaN(expiresAt) ? Date.now() : expiresAt });
  }, [reference]);

  useEffect(() => {
    if (screenshot.state !== 'attached') return;
    void load();
    return () => {
      seq.current += 1;
    };
  }, [screenshot.state, load]);

  // The server's expiry, never a guess: past it the image link no longer works.
  useEffect(() => {
    if (link.kind !== 'ready') return;
    const left = link.expiresAt - Date.now();
    const timer = setTimeout(() => setLink({ kind: 'expired' }), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [link]);

  if (screenshot.state === 'none') {
    return (
      <DrawerSection title="Screenshot" testId="report-screenshot">
        <p className="text-sm text-slate-400">No screenshot attached.</p>
      </DrawerSection>
    );
  }

  if (screenshot.state === 'deleted') {
    return (
      <DrawerSection title="Screenshot" testId="report-screenshot">
        <p className="text-sm text-slate-300" data-testid="screenshot-deleted">
          {deletedSentence(screenshot.deletedBy, screenshot.deletedAt)}
        </p>
      </DrawerSection>
    );
  }

  return (
    <DrawerSection title="Screenshot" testId="report-screenshot">
      <div className="space-y-3">
        {link.kind === 'loading' && <p className="text-sm text-slate-400">Opening the screenshot…</p>}
        {link.kind === 'ready' && (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; next/image would proxy and cache it.
          <img
            src={link.url}
            alt={`Screenshot attached to report ${reference}`}
            className="max-h-[420px] w-full rounded-lg border border-slate-700 object-contain"
            referrerPolicy="no-referrer"
          />
        )}
        {link.kind === 'expired' && (
          <p className="text-sm text-slate-300">
            The private link expired.{' '}
            <button type="button" className="text-purple-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500" onClick={() => void load()}>
              Show again
            </button>
          </p>
        )}
        {link.kind === 'error' && (
          <p role="alert" className="text-sm text-red-300">
            {link.message}{' '}
            <button type="button" className="underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500" onClick={() => void load()}>
              Try again
            </button>
          </p>
        )}
        <ul className="space-y-0.5 text-xs text-slate-400">
          {screenshotCaption(screenshot.hidden, screenshot.drawn).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="delete-screenshot"
            className={ADMIN_BUTTON}
            onClick={(event) => onAskDelete(event.currentTarget)}
          >
            Delete screenshot
          </button>
          {deleteFailed && (
            <p role="alert" className="text-xs text-red-300" data-testid="delete-screenshot-failed">
              Could not delete the screenshot. Try again.
            </p>
          )}
        </div>
      </div>
    </DrawerSection>
  );
}

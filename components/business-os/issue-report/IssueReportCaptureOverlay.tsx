'use client';

/**
 * "Taking a picture of this page…" (user side workplan G.4; mockup M-2;
 * requirement §15.2 Opening, SG-8). A white flash over the page and a dark
 * pill, shown while the picture is taken. Rendered into <body> and marked
 * EXCLUDE, so it is never in the picture itself. `role="status"` announces it.
 */

import { createPortal } from 'react-dom';
import { Camera } from 'lucide-react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { ISSUE_REPORT_EXCLUDE } from '@/lib/business-os/issue-reports/capture/issueReportCaptureMarks';

export function IssueReportCaptureOverlay({ visible }: { visible: boolean }) {
  const { t } = useLanguage();
  if (!visible || typeof document === 'undefined') return null;
  return createPortal(
    <div {...ISSUE_REPORT_EXCLUDE} className="fixed inset-0 z-[60]" data-testid="issue-report-capture-overlay">
      <div className="absolute inset-0 bg-white opacity-60 animate-pulse" />
      <div
        role="status"
        className="absolute left-1/2 top-[45%] flex -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 rounded-xl bg-gray-900 px-5 py-3.5 text-[15px] font-medium text-white"
      >
        <Camera className="h-[18px] w-[18px]" aria-hidden="true" />
        {t('issueReport.shot.capturing')}
      </div>
    </div>,
    document.body,
  );
}

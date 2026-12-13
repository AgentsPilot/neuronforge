'use client';

// hooks/useIssueReportSubmit.ts
//
// Business OS "Report an issue": send one report and say what happened
// (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md tasks
// A.9, A.10; SA RC-3; requirement SR-8, §15.4).
//
// One POST, made only when the user presses Send (§9: opening the drawer makes
// no API request). The outcome is decided from the route's stable fields only:
//   201 with a reference         -> sent
//   429 with window 'daily'      -> the daily banner
//   429 otherwise                -> the hourly banner (window 'hourly', or an
//                                   older route without the field)
//   anything else, or no answer  -> the "couldn't send" banner
// `retryAfterSeconds` is never read (RC-3). The form keeps the text and chip
// on every failure, so the user can try again without retyping.
//
// Logs carry the status and outcome only, never the message (CR-7).

import { useCallback, useRef, useState } from 'react';
import { clientLogger } from '@/lib/logger';
import { ISSUE_REPORT_REFERENCE_PATTERN } from '@/lib/business-os/issue-reports/issueReportModel';
import type { IssueReportSubmitPayload } from '@/lib/business-os/issue-reports/issueReportPayload';

export const ISSUE_REPORT_SUBMIT_URL = '/api/business-os/issue-reports';

export type IssueReportSubmitOutcome =
  | { kind: 'sent'; reference: string }
  | { kind: 'rate_limited'; window: 'hourly' | 'daily' }
  | { kind: 'not_stored' };

/** The one request, and how its answer reads. Exported for tests. */
export async function postIssueReport(
  payload: IssueReportSubmitPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<IssueReportSubmitOutcome> {
  let response: Response;
  try {
    response = await fetchImpl(ISSUE_REPORT_SUBMIT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    clientLogger.warn({ err, outcome: 'not_stored' }, 'Issue report could not be sent: no answer');
    return { kind: 'not_stored' };
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  if (response.status === 201) {
    const data = (body.data ?? {}) as { reference?: unknown };
    if (typeof data.reference === 'string' && ISSUE_REPORT_REFERENCE_PATTERN.test(data.reference)) {
      return { kind: 'sent', reference: data.reference };
    }
    clientLogger.warn({ status: response.status, outcome: 'not_stored' }, 'Issue report answer had no reference');
    return { kind: 'not_stored' };
  }
  if (response.status === 429) {
    const window = body.window === 'daily' ? 'daily' : 'hourly';
    clientLogger.info({ status: 429, window }, 'Issue report refused: rate limit');
    return { kind: 'rate_limited', window };
  }
  clientLogger.warn({ status: response.status, code: typeof body.code === 'string' ? body.code : null }, 'Issue report not stored');
  return { kind: 'not_stored' };
}

export type IssueReportSubmitState =
  | { status: 'idle' }
  | { status: 'sending' }
  | { status: 'done'; outcome: IssueReportSubmitOutcome };

/** The form's send state. A second press while sending is ignored. */
export function useIssueReportSubmit(fetchImpl?: typeof fetch) {
  const [state, setState] = useState<IssueReportSubmitState>({ status: 'idle' });
  const inFlight = useRef(false);

  const submit = useCallback(
    async (payload: IssueReportSubmitPayload): Promise<IssueReportSubmitOutcome | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setState({ status: 'sending' });
      try {
        const outcome = await postIssueReport(payload, fetchImpl);
        setState({ status: 'done', outcome });
        return outcome;
      } finally {
        inFlight.current = false;
      }
    },
    [fetchImpl],
  );

  return { state, submit };
}

// app/api/business-os/issue-reports/[reference]/screenshot/route.ts
//
// Business OS "Report an issue": attach the picture of the page to a report
// just stored (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
// task F.4, D-19, D-20; SA RC-2, RC-8, RC-9, OQ-S15; requirement SG-11, SG-14).
// Two requests: the report is stored first by the 1.2 route; the picture
// follows here. A failed picture never touches the report.
//
// POST, multipart/form-data { file, hidden, drawn }, in this order:
//   0. correlation id, child logger;
//   1. the M1 or screenshot switch off -> 404, before the session is read;
//   2. getUser(): the account is `user.id` and nothing else -> 401;
//   2a. the account off the M1 or screenshot pilot list -> 404 (SA Q-S3);
//   3. the reference is not R- plus 8 Crockford characters -> 404;
//   4. a declared body over the cap -> 413, never parsed; a body that is not a
//      form -> 400; Zod on the fields (`hidden`, `drawn` are 'true' / 'false');
//   5. the file: over 1 MB -> 413; not FF D8 FF -> 400; a frame header that
//      cannot be read, or a side over 1,600 px -> 400. The declared type is
//      never trusted;
//   6. the report: the CALLER-SUPPLIED reference is resolved only together
//      with the session user id and a 15-minute window (tenant-isolation-guard).
//      Another account's, an older one or an unknown one -> 404. Already has a
//      picture, or one was deleted -> 409;
//   7. write (D-19): upload to the path built from the session user id and the
//      STORED report id (`upsert: false`). A storage conflict (another request
//      won) -> 409 and the object is NOT deleted (it is the winner's, RC-9).
//      Then one conditional update; if it matches nothing, only the object
//      THIS request wrote is removed -> 409;
//   8. BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED through logAndFlush, { reference } only;
//   9. 201 { success: true }.
//
// SERVICE-ROLE WRITE: the bucket has no client policy (RC-9) and the row
// update is server-only (SR-2). `user_id` and the path come from the session
// and the stored row, never from the body.
//
// Logs carry the outcome, the reference, ids and the byte size only (SG-14):
// never the picture, a path, a URL or the two flags.
//
// No backslash escape appears in this file: app/ is scanned by Tailwind.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { logAndFlush } from '@/lib/audit/boundedAuditFlush';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { isIssueReportScreenshotEnabled, isIssueReportingEnabled } from '@/lib/utils/featureFlags';
import { isIssueReportScreenshotOpenFor } from '@/lib/business-os/issue-reports/issueReportAccess';
import { issueReportRepository } from '@/lib/repositories/IssueReportRepository';
import {
  ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR,
  issueReportScreenshotStorageRepository,
} from '@/lib/repositories/IssueReportScreenshotStorageRepository';
import { ISSUE_REPORT_REFERENCE_PATTERN } from '@/lib/business-os/issue-reports/issueReportModel';
import {
  ISSUE_REPORT_SCREENSHOT_CODES,
  ISSUE_REPORT_SCREENSHOT_MAX_BODY_BYTES,
  ISSUE_REPORT_SCREENSHOT_MAX_BYTES,
  ISSUE_REPORT_SCREENSHOT_WINDOW_MS,
  checkIssueReportScreenshotFile,
} from '@/lib/business-os/issue-reports/issueReportScreenshotFile';

const logger = createLogger({ module: 'BusinessOsIssueReportScreenshotAPI' });

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const NO_STORE = 'no-store, no-cache, must-revalidate';

const CODES = ISSUE_REPORT_SCREENSHOT_CODES;

/** The two flags travel as form strings; anything else is a 400. */
const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const fieldsSchema = z.object({ hidden: flag, drawn: flag }).strict();

function json(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': NO_STORE } });
}

function devDetails(error: unknown): unknown {
  if (process.env.NODE_ENV !== 'development') return undefined;
  return error instanceof Error ? error.message : error;
}

/** POST: attach one picture to the caller's own, just-stored report. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });
  const notFound = () => json({ success: false, code: CODES.NOT_FOUND, error: 'Not found' }, 404);

  try {
    // 1. Off: the route does not exist, before the session is read.
    if (!isIssueReportingEnabled() || !isIssueReportScreenshotEnabled()) return notFound();

    // 2. The account comes from the verified session only.
    const user = await getUser();
    if (!user) return json({ success: false, code: CODES.UNAUTHORIZED, error: 'Unauthorized' }, 401);
    const userId = user.id;

    // 2a. Outside a pilot list: the same 404 as switched off.
    if (!isIssueReportScreenshotOpenFor(userId)) return notFound();

    // 3. A reference that cannot exist.
    const { reference } = await params;
    if (typeof reference !== 'string' || !ISSUE_REPORT_REFERENCE_PATTERN.test(reference)) return notFound();

    // 4. Size first, from the declared length, then the form and its fields.
    // SA code review 13, accepted explicitly: a chunked body with no
    // Content-Length is parsed by formData() in full, bounded only by the
    // platform's own request limit (4.5 MB on Vercel). The file rules below
    // still refuse anything over 1 MB, and only a signed-in pilot account can
    // reach this line, at most once per report within 15 minutes.
    const declared = Number(request.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > ISSUE_REPORT_SCREENSHOT_MAX_BODY_BYTES) {
      requestLogger.info({ userId, reference, code: CODES.PAYLOAD_TOO_LARGE, bytes: declared }, 'Screenshot refused: body too large');
      return json({ success: false, code: CODES.PAYLOAD_TOO_LARGE, error: 'Picture too large' }, 413);
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return json({ success: false, code: CODES.INVALID_INPUT, error: 'Invalid input' }, 400);
    }
    const file = form.get('file');
    const fields = fieldsSchema.safeParse({ hidden: form.get('hidden'), drawn: form.get('drawn') });
    const otherKeys = [...form.keys()].filter((key) => !['file', 'hidden', 'drawn'].includes(key));
    if (!(file instanceof Blob) || !fields.success || otherKeys.length > 0) {
      requestLogger.info({ userId, reference, code: CODES.INVALID_INPUT }, 'Screenshot refused: invalid input');
      return json(
        {
          success: false,
          code: CODES.INVALID_INPUT,
          error: 'Invalid input',
          details: process.env.NODE_ENV === 'development' && !fields.success ? fields.error.flatten() : undefined,
        },
        400,
      );
    }

    // 5. The file itself: size, magic bytes, frame size. Never the declared type.
    if (file.size > ISSUE_REPORT_SCREENSHOT_MAX_BYTES) {
      requestLogger.info({ userId, reference, code: CODES.PAYLOAD_TOO_LARGE, bytes: file.size }, 'Screenshot refused: file too large');
      return json({ success: false, code: CODES.PAYLOAD_TOO_LARGE, error: 'Picture too large' }, 413);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = checkIssueReportScreenshotFile(bytes);
    if (!check.ok) {
      const code = check.reason === 'too_large' ? CODES.PAYLOAD_TOO_LARGE : check.reason === 'too_wide' ? CODES.TOO_WIDE : CODES.NOT_JPEG;
      requestLogger.info({ userId, reference, code, bytes: bytes.length }, 'Screenshot refused: file rules');
      return json({ success: false, code, error: 'This picture cannot be attached' }, code === CODES.PAYLOAD_TOO_LARGE ? 413 : 400);
    }

    // 6. The caller's own report, stored in the last 15 minutes.
    const since = new Date(Date.now() - ISSUE_REPORT_SCREENSHOT_WINDOW_MS).toISOString();
    const found = await issueReportRepository.findRecentByReferenceForUser(reference, userId, since);
    if (found.error) {
      requestLogger.error({ userId, reference, code: CODES.NOT_STORED }, 'Screenshot: the report could not be read');
      return json({ success: false, code: CODES.NOT_STORED, error: 'Could not attach the picture', details: devDetails(found.error) }, 500);
    }
    if (!found.data) {
      requestLogger.info({ userId, reference, code: CODES.NOT_FOUND }, 'Screenshot refused: no such recent report for this account');
      return notFound();
    }
    const report = found.data;
    if (report.screenshot_path !== null || report.screenshot_deleted_at !== null) {
      requestLogger.info({ userId, reference, reportId: report.id, code: CODES.ALREADY_ATTACHED }, 'Screenshot refused: one per report');
      return json({ success: false, code: CODES.ALREADY_ATTACHED, error: 'This report already has a picture' }, 409);
    }

    // 7. Write: the object, then one conditional update (D-19, RC-9).
    const uploaded = await issueReportScreenshotStorageRepository.upload(userId, report.id, bytes);
    if (uploaded.error || !uploaded.data) {
      const conflict = (uploaded.error as { code?: string } | null)?.code === ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.CONFLICT;
      if (conflict) {
        // Another request won. Its object is never deleted here (RC-9).
        requestLogger.info({ userId, reference, reportId: report.id, code: CODES.ALREADY_ATTACHED }, 'Screenshot refused: another upload won');
        return json({ success: false, code: CODES.ALREADY_ATTACHED, error: 'This report already has a picture' }, 409);
      }
      requestLogger.error({ userId, reference, reportId: report.id, code: CODES.NOT_STORED }, 'Screenshot could not be stored');
      return json({ success: false, code: CODES.NOT_STORED, error: 'Could not attach the picture', details: devDetails(uploaded.error) }, 500);
    }

    const attached = await issueReportRepository.attachScreenshot({
      reportId: report.id,
      userId,
      path: uploaded.data.path,
      hidden: fields.data.hidden,
      drawn: fields.data.drawn,
    });
    if (attached.error) {
      // SA code review 4 (RC-9): after an ERROR nobody knows whether the update
      // ran (a timeout after the commit), so the object is LEFT: deleting it
      // could leave the row pointing at nothing. The delete by report id (F.8)
      // cleans a real orphan later.
      requestLogger.error(
        { userId, reference, reportId: report.id, code: 'screenshot_orphan_possible' },
        'Screenshot could not be recorded; the object is left in place',
      );
      return json({ success: false, code: CODES.NOT_STORED, error: 'Could not attach the picture', details: devDetails(attached.error) }, 500);
    }
    if (!attached.data?.attached) {
      // The update matched no row, so the object is certainly unused: remove
      // only the object THIS request wrote (RC-9).
      const cleanup = await issueReportScreenshotStorageRepository.remove(userId, report.id);
      if (cleanup.error) {
        requestLogger.error({ userId, reference, reportId: report.id, code: 'screenshot_orphan_left' }, 'Screenshot: the row was not updated and the object could not be removed');
      }
      requestLogger.info({ userId, reference, reportId: report.id, code: CODES.ALREADY_ATTACHED }, 'Screenshot refused: the report changed meanwhile');
      return json({ success: false, code: CODES.ALREADY_ATTACHED, error: 'This report already has a picture' }, 409);
    }

    // 8. Audit: bounded and never rejects, so the picture stands either way.
    await logAndFlush(
      {
        action: AUDIT_EVENTS.BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED,
        entityType: 'issue_report',
        entityId: report.id,
        userId,
        resourceName: report.reference,
        details: { reference: report.reference },
        severity: 'info',
      },
      requestLogger,
      { reason: 'issue report screenshot attached', continues: 'the picture stands' },
    );

    // 9. Stored.
    requestLogger.info({ userId, reference, reportId: report.id, bytes: bytes.length, outcome: 'attached' }, 'Issue report screenshot attached');
    return json({ success: true }, 201);
  } catch (error) {
    requestLogger.error({ err: error }, 'Issue report screenshot request failed');
    return json({ success: false, code: CODES.INTERNAL_ERROR, error: 'Internal server error', details: devDetails(error) }, 500);
  }
}

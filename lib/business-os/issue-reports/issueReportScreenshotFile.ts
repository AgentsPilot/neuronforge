// lib/business-os/issue-reports/issueReportScreenshotFile.ts
//
// Business OS "Report an issue": the rules a screenshot file must meet on the
// server (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
// task F.4; SA OQ-S15, RC-8; requirement SG-11).
//
//   - JPEG only, proved by the magic bytes FF D8 FF, never by the declared type;
//   - at most ISSUE_REPORT_SCREENSHOT_MAX_BYTES (1 MB);
//   - width and height read from the frame header (SOF marker), each at most
//     ISSUE_REPORT_SCREENSHOT_MAX_SIDE (1,600 px). A file whose header cannot
//     be read is refused.
// A picture drawn on a canvas carries no EXIF data, so there is no re-encode
// (OQ-S15) and no new image dependency.
//
// Also the one place the storage path is built (D-19): from the session user
// id and the stored report id, never from input.
//
// PURE and client-safe (the browser half reads the same limits). No backslash
// appears in this file (lib/ is scanned by Tailwind).

/** The private bucket (migration 20261160). */
export const ISSUE_REPORT_SCREENSHOT_BUCKET = 'issue-report-screenshots';

/** OQ-S15: at most 1 MB per picture (the bucket's own limit too). */
export const ISSUE_REPORT_SCREENSHOT_MAX_BYTES = 1048576;

/** OQ-S15: the longest side, in pixels. */
export const ISSUE_REPORT_SCREENSHOT_MAX_SIDE = 1600;

/** RC-8: a picture is accepted only this long after its report was stored. */
export const ISSUE_REPORT_SCREENSHOT_WINDOW_MS = 15 * 60 * 1000;

/** The whole multipart upload may carry the picture plus a little form overhead. */
export const ISSUE_REPORT_SCREENSHOT_MAX_BODY_BYTES = ISSUE_REPORT_SCREENSHOT_MAX_BYTES + 16384;

/** The stable `code` of every answer of the upload route; the browser half reads these. */
export const ISSUE_REPORT_SCREENSHOT_CODES = {
  NOT_FOUND: 'not_found',
  UNAUTHORIZED: 'unauthorized',
  INVALID_INPUT: 'invalid_input',
  PAYLOAD_TOO_LARGE: 'payload_too_large',
  NOT_JPEG: 'screenshot_not_jpeg',
  TOO_WIDE: 'screenshot_too_wide',
  ALREADY_ATTACHED: 'screenshot_already_attached',
  NOT_STORED: 'screenshot_not_stored',
  INTERNAL_ERROR: 'internal_error',
} as const;

/** The only file name a picture is stored under. */
export const ISSUE_REPORT_SCREENSHOT_FILE_NAME = 'screenshot.jpg';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `{user_id}/{report_id}/screenshot.jpg`, the shape the 20261137
 * `issue_reports_screenshot_path_shape` CHECK expects. Throws on a value that
 * is not a uuid, so a malformed id can never become a path.
 */
export function issueReportScreenshotPath(userId: string, reportId: string): string {
  if (!UUID.test(userId) || !UUID.test(reportId)) throw new Error('Issue report screenshot path: invalid id');
  return `${userId.toLowerCase()}/${reportId.toLowerCase()}/${ISSUE_REPORT_SCREENSHOT_FILE_NAME}`;
}

/** True when the bytes start with the JPEG magic number FF D8 FF. */
export function hasJpegMagicBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** The SOF markers that carry the frame size (baseline, progressive, lossless, arithmetic). */
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * Width and height from the first SOF segment, or null when the header cannot
 * be walked (truncated, not a JPEG, no frame header). Walks marker segments
 * only; never decodes the picture.
 */
export function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (!hasJpegMagicBytes(bytes)) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let marker = bytes[offset + 1];
    // Fill bytes: any number of FF before a marker.
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1];
    }
    // Markers with no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2) return null;
    if (SOF_MARKERS.has(marker)) {
      if (offset + 9 > bytes.length) return null;
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      if (width === 0 || height === 0) return null;
      return { width, height };
    }
    offset += 2 + length;
  }
  return null;
}

export type IssueReportScreenshotFileCheck =
  | { ok: true; width: number; height: number }
  | { ok: false; reason: 'too_large' | 'not_jpeg' | 'unreadable' | 'too_wide' };

/** Every server rule on the file, in order: size, magic bytes, header, dimensions. */
export function checkIssueReportScreenshotFile(bytes: Uint8Array): IssueReportScreenshotFileCheck {
  if (bytes.length > ISSUE_REPORT_SCREENSHOT_MAX_BYTES) return { ok: false, reason: 'too_large' };
  if (!hasJpegMagicBytes(bytes)) return { ok: false, reason: 'not_jpeg' };
  const size = readJpegDimensions(bytes);
  if (!size) return { ok: false, reason: 'unreadable' };
  if (size.width > ISSUE_REPORT_SCREENSHOT_MAX_SIDE || size.height > ISSUE_REPORT_SCREENSHOT_MAX_SIDE) {
    return { ok: false, reason: 'too_wide' };
  }
  return { ok: true, width: size.width, height: size.height };
}

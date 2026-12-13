/**
 * The server rules on a screenshot file and its path (user side workplan F.4,
 * D-19; SA OQ-S15, RC-8). Pure; JPEG headers are built byte by byte.
 */

import {
  ISSUE_REPORT_SCREENSHOT_MAX_BYTES,
  ISSUE_REPORT_SCREENSHOT_MAX_SIDE,
  checkIssueReportScreenshotFile,
  hasJpegMagicBytes,
  issueReportScreenshotPath,
  readJpegDimensions,
} from '../issueReportScreenshotFile';

const USER = 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D';
const REPORT = '33333333-3333-4333-8333-333333333333';

/** SOI, an APP0 segment, then a SOF segment with the given size and marker, then EOI. */
function jpeg(width: number, height: number, sof = 0xc0, padTo = 0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sofSeg = [0xff, sof, 0x00, 0x11, 0x08, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const bytes = [0xff, 0xd8, ...app0, ...sofSeg, 0xff, 0xd9];
  const out = new Uint8Array(Math.max(bytes.length, padTo));
  out.set(bytes);
  return out;
}

describe('issueReportScreenshotPath', () => {
  it('{user_id}/{report_id}/screenshot.jpg, lower case, matching the 20261137 CHECK prefix', () => {
    const path = issueReportScreenshotPath(USER, REPORT);
    expect(path).toBe(`${USER.toLowerCase()}/${REPORT}/screenshot.jpg`);
    expect(path.slice(0, 74)).toBe(`${USER.toLowerCase()}/${REPORT}/`);
  });
  it.each([['not-a-uuid', REPORT], [USER, '../x'], [USER, `${REPORT}/../other`]])('refuses %p / %p', (u, r) => {
    expect(() => issueReportScreenshotPath(u, r)).toThrow();
  });
});

describe('the file rules', () => {
  it('reads baseline and progressive frame sizes', () => {
    expect(readJpegDimensions(jpeg(1440, 900))).toEqual({ width: 1440, height: 900 });
    expect(readJpegDimensions(jpeg(800, 600, 0xc2))).toEqual({ width: 800, height: 600 });
  });

  it('accepts a 1,600 x 1,000 JPEG under 1 MB', () => {
    expect(checkIssueReportScreenshotFile(jpeg(ISSUE_REPORT_SCREENSHOT_MAX_SIDE, 1000))).toEqual({ ok: true, width: 1600, height: 1000 });
  });

  it('refuses a side over 1,600 px', () => {
    expect(checkIssueReportScreenshotFile(jpeg(1601, 900))).toEqual({ ok: false, reason: 'too_wide' });
    expect(checkIssueReportScreenshotFile(jpeg(900, 1601))).toEqual({ ok: false, reason: 'too_wide' });
  });

  it('refuses a file over 1 MB before anything else', () => {
    expect(checkIssueReportScreenshotFile(jpeg(100, 100, 0xc0, ISSUE_REPORT_SCREENSHOT_MAX_BYTES + 1))).toEqual({ ok: false, reason: 'too_large' });
  });

  it('refuses wrong magic bytes (a PNG, whatever it is called)', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(hasJpegMagicBytes(png)).toBe(false);
    expect(checkIssueReportScreenshotFile(png)).toEqual({ ok: false, reason: 'not_jpeg' });
  });

  it('refuses a truncated header or one with no frame', () => {
    expect(checkIssueReportScreenshotFile(new Uint8Array([0xff, 0xd8, 0xff]))).toEqual({ ok: false, reason: 'unreadable' });
    expect(checkIssueReportScreenshotFile(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]))).toEqual({ ok: false, reason: 'unreadable' });
  });
});

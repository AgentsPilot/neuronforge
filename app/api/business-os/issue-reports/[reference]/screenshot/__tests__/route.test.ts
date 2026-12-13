/**
 * POST /api/business-os/issue-reports/[reference]/screenshot (user side
 * workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md F.4, D-19; SA
 * RC-8, RC-9, Q-S3; requirement SG-11, SG-14). RC-8's list: happy path, 401,
 * another account's reference (404), second upload (409), wrong magic bytes
 * and oversize (400 / 413), flag off (404); plus the RC-9 conflict cases.
 *
 * Mocked at their seams: session, flags, pilot list, both repositories, the
 * audit flush and the logger. The file rules are the real module.
 * No backslash escape in this file (app/ is scanned by Tailwind).
 */

import { NextRequest } from 'next/server';

const USER = { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', email: 'owner@example.com' };
const REPORT_ID = '33333333-3333-4333-8333-333333333333';
const REFERENCE = 'R-7K3M9Q2X';
const PATH = `${USER.id}/${REPORT_ID}/screenshot.jpg`;

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
const mockFlags = { reporting: jest.fn(), screenshot: jest.fn() };
jest.mock('@/lib/utils/featureFlags', () => ({
  isIssueReportingEnabled: () => mockFlags.reporting(),
  isIssueReportScreenshotEnabled: () => mockFlags.screenshot(),
}));
const mockOpen = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportAccess', () => ({ isIssueReportScreenshotOpenFor: (id: string) => mockOpen(id) }));
const mockFind = jest.fn();
const mockAttach = jest.fn();
jest.mock('@/lib/repositories/IssueReportRepository', () => ({
  issueReportRepository: {
    findRecentByReferenceForUser: (...a: unknown[]) => mockFind(...a),
    attachScreenshot: (...a: unknown[]) => mockAttach(...a),
  },
}));
const mockUpload = jest.fn();
const mockRemove = jest.fn();
jest.mock('@/lib/repositories/IssueReportScreenshotStorageRepository', () => ({
  ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR: { INVALID: 'invalid_input', CONFLICT: 'conflict' },
  issueReportScreenshotStorageRepository: {
    upload: (...a: unknown[]) => mockUpload(...a),
    remove: (...a: unknown[]) => mockRemove(...a),
  },
}));
const mockLogAndFlush = jest.fn();
jest.mock('@/lib/audit/boundedAuditFlush', () => ({ logAndFlush: (...a: unknown[]) => mockLogAndFlush(...a) }));
const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const child: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) child[level] = (...a: unknown[]) => logged.push([level, ...a]);
  child.child = () => child;
  return { createLogger: () => ({ ...child, child: () => child }) };
});

import { POST } from '../route';

function jpeg(width: number, height: number, padTo = 0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const bytes = [0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9];
  const out = new Uint8Array(Math.max(bytes.length, padTo));
  out.set(bytes);
  return out;
}

function request(fields: { file?: Uint8Array | null; hidden?: string; drawn?: string; extra?: Record<string, string> } = {}, reference = REFERENCE) {
  const form = new FormData();
  const file = fields.file === undefined ? jpeg(1440, 900) : fields.file;
  if (file) form.append('file', new Blob([file], { type: 'image/png' }), 'shot.jpg');
  form.append('hidden', fields.hidden ?? 'true');
  form.append('drawn', fields.drawn ?? 'false');
  for (const [key, value] of Object.entries(fields.extra ?? {})) form.append(key, value);
  return {
    req: new NextRequest(`http://localhost/api/business-os/issue-reports/${reference}/screenshot`, { method: 'POST', body: form }),
    ctx: { params: Promise.resolve({ reference }) },
  };
}

async function call(fields?: Parameters<typeof request>[0], reference?: string) {
  const { req, ctx } = request(fields, reference);
  const response = await POST(req, ctx);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const recent = (over: Record<string, unknown> = {}) => ({
  data: { id: REPORT_ID, user_id: USER.id, reference: REFERENCE, created_at: '2026-12-11T10:00:00.000Z', screenshot_path: null, screenshot_deleted_at: null, ...over },
  error: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  logged.length = 0;
  mockFlags.reporting.mockReturnValue(true);
  mockFlags.screenshot.mockReturnValue(true);
  mockGetUser.mockResolvedValue(USER);
  mockOpen.mockReturnValue(true);
  mockFind.mockResolvedValue(recent());
  mockUpload.mockResolvedValue({ data: { path: PATH }, error: null });
  mockAttach.mockResolvedValue({ data: { attached: true }, error: null });
  mockRemove.mockResolvedValue({ data: { removed: true }, error: null });
  mockLogAndFlush.mockResolvedValue(undefined);
});

describe('happy path', () => {
  it('201; the report is looked up by reference, session user and a 15-minute window; the write uses the STORED id', async () => {
    const before = Date.now();
    const { status, body } = await call();
    expect(status).toBe(201);
    expect(body).toEqual({ success: true });
    const [reference, userId, since] = mockFind.mock.calls[0];
    expect([reference, userId]).toEqual([REFERENCE, USER.id]);
    const window = before - Date.parse(since as string);
    expect(window).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1000);
    expect(window).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
    expect(mockUpload.mock.calls[0][0]).toBe(USER.id);
    expect(mockUpload.mock.calls[0][1]).toBe(REPORT_ID);
    expect(mockAttach).toHaveBeenCalledWith({ reportId: REPORT_ID, userId: USER.id, path: PATH, hidden: true, drawn: false });
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('audits BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED with { reference } only', async () => {
    await call();
    expect(mockLogAndFlush.mock.calls[0][0]).toMatchObject({
      action: 'BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED',
      entityId: REPORT_ID,
      userId: USER.id,
      details: { reference: REFERENCE },
    });
  });

  it('SG-14: logs carry the outcome and size, never the path or the flags', async () => {
    await call();
    const text = JSON.stringify(logged);
    expect(text).not.toContain('screenshot.jpg');
    expect(text).not.toContain('"hidden"');
    expect(logged.some(([, fields]) => (fields as Record<string, unknown>).outcome === 'attached')).toBe(true);
  });
});

describe('gates', () => {
  it.each([['reporting'], ['screenshot']])('the %s switch off: 404 before the session is read', async (which) => {
    mockFlags[which as 'reporting' | 'screenshot'].mockReturnValue(false);
    expect((await call()).status).toBe(404);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('no session: 401', async () => {
    mockGetUser.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('off the pilot list: 404 after the session', async () => {
    mockOpen.mockReturnValue(false);
    expect((await call()).status).toBe(404);
    expect(mockOpen).toHaveBeenCalledWith(USER.id);
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('a malformed reference: 404, nothing read', async () => {
    expect((await call(undefined, 'R-1234')).status).toBe(404);
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('another account, an older report or an unknown reference: 404, nothing written', async () => {
    mockFind.mockResolvedValue({ data: null, error: null });
    expect((await call()).status).toBe(404);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});

describe('the file', () => {
  it('wrong magic bytes: 400, whatever the declared type', async () => {
    const { status, body } = await call({ file: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) });
    expect([status, body.code]).toEqual([400, 'screenshot_not_jpeg']);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('over 1 MB: 413', async () => {
    const { status } = await call({ file: jpeg(100, 100, 1048577) });
    expect(status).toBe(413);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('a side over 1,600 px: 400', async () => {
    const { status, body } = await call({ file: jpeg(1700, 900) });
    expect([status, body.code]).toEqual([400, 'screenshot_too_wide']);
  });

  it('no file, a bad flag or an extra field: 400', async () => {
    expect((await call({ file: null })).status).toBe(400);
    expect((await call({ hidden: 'yes' })).status).toBe(400);
    expect((await call({ extra: { userId: 'someone' } })).status).toBe(400);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});

describe('one picture per report (D-19, SA RC-9)', () => {
  it('the report already has a picture, or one was deleted: 409, nothing written', async () => {
    mockFind.mockResolvedValueOnce(recent({ screenshot_path: PATH }));
    expect((await call()).status).toBe(409);
    mockFind.mockResolvedValueOnce(recent({ screenshot_deleted_at: '2026-12-11T10:05:00.000Z' }));
    expect((await call()).status).toBe(409);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('a storage conflict (another upload won): 409 and the winner object is NOT deleted', async () => {
    mockUpload.mockResolvedValue({ data: null, error: Object.assign(new Error('exists'), { code: 'conflict' }) });
    const { status, body } = await call();
    expect([status, body.code]).toEqual([409, 'screenshot_already_attached']);
    expect(mockRemove).not.toHaveBeenCalled();
    expect(mockAttach).not.toHaveBeenCalled();
  });

  it('own upload succeeded but the row matched nothing: 409 and only this request object is removed', async () => {
    mockAttach.mockResolvedValue({ data: { attached: false }, error: null });
    expect((await call()).status).toBe(409);
    expect(mockRemove).toHaveBeenCalledWith(USER.id, REPORT_ID);
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('SA code review 4: the row update ERRORED (outcome unknown): 500, the object is LEFT, an orphan-possible line, no audit', async () => {
    mockAttach.mockResolvedValue({ data: null, error: new Error('db timeout') });
    expect((await call()).status).toBe(500);
    expect(mockRemove).not.toHaveBeenCalled();
    expect(logged.some(([, fields]) => (fields as Record<string, unknown>).code === 'screenshot_orphan_possible')).toBe(true);
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('another storage error: 500, no details outside development', async () => {
    mockUpload.mockResolvedValue({ data: null, error: new Error('secret internals') });
    const { status, body } = await call();
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret internals');
  });
});

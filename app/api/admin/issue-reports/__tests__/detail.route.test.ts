/**
 * The three /api/admin/issue-reports/[reference]/* handlers (admin side
 * workplan D-7, D-9, D-11, D-13, D-14, D-25; SA RC-3, RC-5, RC-8, RC-10).
 * Each: happy path, 401, 403, invalid input, and its own failure paths.
 */

import { NextRequest } from 'next/server';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
const mockIsAdmin = jest.fn();
jest.mock('@/lib/services/AdminAccessService', () => ({
  AdminAccessService: { getInstance: () => ({ isAdmin: (...args: unknown[]) => mockIsAdmin(...args) }) },
}));
jest.mock('@/lib/audit/recordRefusedAccess', () => ({ recordRefusedAccess: jest.fn(async () => undefined) }));

const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => logged.push([level, ...args]);
  logger.child = () => logger;
  return { createLogger: () => logger };
});
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockRead = jest.fn();
const mockOutbox = jest.fn();
const mockAudit = jest.fn();
const mockSetStatus = jest.fn();
jest.mock('@/lib/repositories/AdminIssueReportsRepository', () => ({
  adminIssueReportsRepository: {
    readReportByReferenceAllAccounts: (...args: unknown[]) => mockRead(...args),
    listOutboxForReportAllAccounts: (...args: unknown[]) => mockOutbox(...args),
    latestHandlingEventsAllAccounts: (...args: unknown[]) => mockAudit(...args),
    setStatusAllAccounts: (...args: unknown[]) => mockSetStatus(...args),
  },
}));
const mockIdentity = jest.fn();
jest.mock('@/lib/repositories/AuthAccountRepository', () => ({
  authAccountRepository: { findUserIdentity: (...args: unknown[]) => mockIdentity(...args) },
}));
const mockNames = jest.fn();
jest.mock('@/lib/repositories/UserProfileRepository', () => ({
  userProfileRepository: { findAdminNamesByIds: (...args: unknown[]) => mockNames(...args) },
}));
const mockSign = jest.fn();
jest.mock('@/lib/repositories/IssueReportScreenshotStorageRepository', () => ({
  ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS: 300,
  issueReportScreenshotStorageRepository: { createSignedUrl: (...args: unknown[]) => mockSign(...args) },
}));
const mockDelete = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportScreenshotService', () => ({
  deleteIssueReportScreenshot: (...args: unknown[]) => mockDelete(...args),
}));
const mockFlush = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({ AuditTrailService: { getInstance: () => ({ flush: () => mockFlush() }) } }));
const mockLogAndFlush = jest.fn();
jest.mock('@/lib/audit/boundedAuditFlush', () => ({ logAndFlush: (...args: unknown[]) => mockLogAndFlush(...args) }));

import { GET as getDetail } from '../[reference]/route';
import { DELETE as deleteShot, GET as getShot } from '../[reference]/screenshot/route';
import { POST as postStatus } from '../[reference]/status/route';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@example.com' };
const OWNER = '22222222-2222-4222-8222-222222222222';
const REPORT_ID = '44444444-4444-4444-8444-444444444444';
const REF = 'R-7K3M9Q2X';

const ROW = {
  id: REPORT_ID,
  user_id: OWNER,
  reference: REF,
  message: 'It did not save',
  category_hint: 'bug',
  page: '/business-os/money',
  area: 'payments',
  environment: 'production',
  status: 'classified',
  category: 'bug',
  closed_reason: null,
  context: { timezone: null, removed: ['plan'] },
  hasPicture: true,
  screenshot_hidden: true,
  screenshot_drawn: false,
  screenshot_uploaded_at: '2026-12-13T10:00:00.000Z',
  screenshot_deleted_at: null,
  status_changed_at: null,
  created_at: '2026-12-13T09:59:00.000Z',
};

const params = { params: { reference: REF } };
const req = (path: string, init?: { method?: string; body?: unknown }) =>
  new NextRequest(`http://localhost/api/admin/issue-reports/${path}`, {
    method: init?.method ?? 'GET',
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body), headers: { 'Content-Type': 'application/json' } } : {}),
  });

beforeEach(() => {
  jest.clearAllMocks();
  logged.length = 0;
  mockGetUser.mockResolvedValue(ADMIN);
  mockIsAdmin.mockResolvedValue(true);
  mockRead.mockResolvedValue({ data: { ...ROW }, error: null });
  mockOutbox.mockResolvedValue({ data: [{ kind: 'support_email', status: 'sent', attempts: 1, sent_at: '2026-12-13T10:01:00.000Z', skip_reason: null }], error: null });
  mockAudit.mockResolvedValue({ data: [], error: null });
  mockIdentity.mockResolvedValue({ data: { id: OWNER, email: 'dana@example.com', createdAt: null }, error: null });
  mockNames.mockResolvedValue({ data: [{ id: OWNER, full_name: 'Dana Levi' }], error: null });
  mockSign.mockResolvedValue({ data: { url: 'https://storage.test/x?token=secret', expiresInSeconds: 300 }, error: null });
  mockDelete.mockResolvedValue({ outcome: 'deleted' });
  mockFlush.mockResolvedValue(undefined);
  mockLogAndFlush.mockResolvedValue(undefined);
  mockSetStatus.mockResolvedValue({ data: { won: true }, error: null });
});

describe('GET [reference] (detail)', () => {
  it('happy path: the view with the reporter name and email, no path, no-store', async () => {
    const response = await getDetail(req(REF), params);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const { data } = await response.json();
    expect(data).toMatchObject({ reference: REF, accountName: 'Dana Levi', accountEmail: 'dana@example.com', accountEmailState: 'usable' });
    expect(data.where).toMatchObject({ timezone: 'not set', plan: 'Unknown', removed: ['Plan'] });
    expect(data.screenshot.state).toBe('attached');
    expect(JSON.stringify(data)).not.toContain('screenshot_path');
    expect(JSON.stringify(logged)).not.toContain('dana@example.com');
    expect(JSON.stringify(logged)).not.toContain('Dana Levi');
    // The owner id for the outbox and the identity came from the read, not the request.
    expect(mockOutbox.mock.calls[0].slice(1)).toEqual([REPORT_ID, OWNER]);
    expect(mockIdentity).toHaveBeenCalledWith(OWNER);
    expect(mockNames).toHaveBeenCalledTimes(1);
  });

  it('a closed account shows no email', async () => {
    mockIdentity.mockResolvedValue({ data: { id: OWNER, email: 'deleted-1@deleted.invalid', createdAt: null }, error: null });
    const { data } = await (await getDetail(req(REF), params)).json();
    expect(data).toMatchObject({ accountEmail: null, accountEmailState: 'closed' });
  });

  it('401, 403, 400 bad reference, 404 unknown', async () => {
    mockGetUser.mockResolvedValueOnce(null);
    expect((await getDetail(req(REF), params)).status).toBe(401);
    mockIsAdmin.mockResolvedValueOnce(false);
    expect((await getDetail(req(REF), params)).status).toBe(403);
    expect((await getDetail(req('nope'), { params: { reference: 'nope' } })).status).toBe(400);
    mockRead.mockResolvedValueOnce({ data: null, error: null });
    expect((await getDetail(req(REF), params)).status).toBe(404);
    expect(mockIdentity).not.toHaveBeenCalled();
  });
});

describe('GET [reference]/screenshot (D-13, SA RC-8, Q-S5)', () => {
  it('happy path: url and a server expiresAt, no-store, the URL never logged', async () => {
    const response = await getShot(req(`${REF}/screenshot`), params);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const { data } = await response.json();
    expect(data.url).toContain('storage.test');
    expect(new Date(data.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(mockSign).toHaveBeenCalledWith(OWNER, REPORT_ID, 300);
    expect(JSON.stringify(logged)).not.toContain('secret');
  });

  it('404 with no picture; 401; 403; 400', async () => {
    mockRead.mockResolvedValueOnce({ data: { ...ROW, hasPicture: false }, error: null });
    expect((await getShot(req(`${REF}/screenshot`), params)).status).toBe(404);
    mockGetUser.mockResolvedValueOnce(null);
    expect((await getShot(req(`${REF}/screenshot`), params)).status).toBe(401);
    mockIsAdmin.mockResolvedValueOnce(false);
    expect((await getShot(req(`${REF}/screenshot`), params)).status).toBe(403);
    expect((await getShot(req('x/screenshot'), { params: { reference: 'x' } })).status).toBe(400);
    expect(mockSign).not.toHaveBeenCalled();
  });
});

describe('DELETE [reference]/screenshot (D-14, SA RC-10)', () => {
  it('deleted: the service gets the owner from the read, the admin as actor, and an awaited logAndFlush (SA CR-4)', async () => {
    const response = await deleteShot(req(`${REF}/screenshot`, { method: 'DELETE' }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { alreadyGone: false } });
    expect(mockDelete.mock.calls[0][0]).toEqual({ reportId: REPORT_ID, ownerUserId: OWNER, actorUserId: ADMIN.id });
    const deps = mockDelete.mock.calls[0][1] as { audit: (entry: unknown) => Promise<unknown> };
    await deps.audit({ action: 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED' });
    expect(mockLogAndFlush).toHaveBeenCalledWith({ action: 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED' }, expect.anything(), expect.objectContaining({ continues: 'the delete stands' }));
    expect(mockFlush).not.toHaveBeenCalled();
  });

  it('already gone is 200; a storage failure is 502; 401 and 403 delete nothing', async () => {
    mockDelete.mockResolvedValueOnce({ outcome: 'not_attached' });
    expect(await (await deleteShot(req(`${REF}/screenshot`, { method: 'DELETE' }), params)).json()).toMatchObject({ data: { alreadyGone: true } });
    mockDelete.mockResolvedValueOnce({ outcome: 'storage_failed' });
    expect((await deleteShot(req(`${REF}/screenshot`, { method: 'DELETE' }), params)).status).toBe(502);
    mockDelete.mockClear();
    mockGetUser.mockResolvedValueOnce(null);
    expect((await deleteShot(req(`${REF}/screenshot`, { method: 'DELETE' }), params)).status).toBe(401);
    mockIsAdmin.mockResolvedValueOnce(false);
    expect((await deleteShot(req(`${REF}/screenshot`, { method: 'DELETE' }), params)).status).toBe(403);
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

describe('POST [reference]/status (D-9, D-11)', () => {
  const resolve = { action: 'resolve', expected: { status: 'classified', category: 'bug' } };

  it('happy path: one compare-and-set with the owner from the read, then the audit row, flushed', async () => {
    const response = await postStatus(req(`${REF}/status`, { method: 'POST', body: resolve }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { status: 'resolved', category: 'bug', closedReason: null } });
    expect(mockSetStatus.mock.calls[0][1]).toMatchObject({
      reportId: REPORT_ID,
      ownerUserId: OWNER,
      expected: { status: 'classified', category: 'bug' },
      next: { status: 'resolved', category: 'bug', closedReason: null },
    });
    expect(mockLogAndFlush.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        action: 'BOS_ISSUE_REPORT_STATUS_CHANGED',
        entityType: 'issue_report_admin',
        entityId: REPORT_ID,
        userId: OWNER,
        actorId: ADMIN.id,
        details: { reference: REF, from: 'classified', to: 'resolved', category: 'bug', reason: null },
      }),
    );
  });

  it('close carries the reason; reopen clears it', async () => {
    await postStatus(req(`${REF}/status`, { method: 'POST', body: { action: 'close', reason: 'spam', expected: { status: 'in_review', category: null } } }), params);
    expect(mockSetStatus.mock.calls[0][1].next).toEqual({ status: 'closed', category: null, closedReason: 'spam' });
    await postStatus(req(`${REF}/status`, { method: 'POST', body: { action: 'reopen', expected: { status: 'closed', category: null } } }), params);
    expect(mockSetStatus.mock.calls[1][1].next).toEqual({ status: 'in_review', category: null, closedReason: null });
  });

  it('409 when the row moved; 404 when it went away', async () => {
    mockSetStatus.mockResolvedValue({ data: { won: false }, error: null });
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: resolve }), params)).status).toBe(409);
    mockRead.mockResolvedValueOnce({ data: { ...ROW }, error: null }).mockResolvedValueOnce({ data: null, error: null });
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: resolve }), params)).status).toBe(404);
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('400 for a move not allowed and for the same category: nothing written (SA RC-3)', async () => {
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: { action: 'resolve', expected: { status: 'in_review', category: 'bug' } } }), params)).status).toBe(400);
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: { action: 'set_category', category: 'bug', expected: { status: 'classified', category: 'bug' } } }), params)).status).toBe(400);
    expect(mockSetStatus).not.toHaveBeenCalled();
  });

  it.each([
    { action: 'actioned', expected: { status: 'submitted', category: null } },
    { action: 'close', expected: { status: 'submitted', category: null } },
    { action: 'resolve', expected: { status: 'classified', category: 'bug' }, userId: OWNER },
    { action: 'set_category', category: 'other', expected: { status: 'submitted', category: null } },
    'not json',
  ])('400 invalid body %#, nothing read', async (body) => {
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body }), params)).status).toBe(400);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('401 and 403 before anything is read or written', async () => {
    mockGetUser.mockResolvedValueOnce(null);
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: resolve }), params)).status).toBe(401);
    mockIsAdmin.mockResolvedValueOnce(false);
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: resolve }), params)).status).toBe(403);
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockSetStatus).not.toHaveBeenCalled();
  });

  it('a rejected audit flush never fails the change, and is logged (RC-10, SA CR-11 c)', async () => {
    mockLogAndFlush.mockRejectedValue(new Error('audit down'));
    expect((await postStatus(req(`${REF}/status`, { method: 'POST', body: resolve }), params)).status).toBe(200);
    expect(logged.some((entry) => entry[0] === 'error' && String(entry[2]).includes('Audit failed'))).toBe(true);
  });
});

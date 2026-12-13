/**
 * GET /api/admin/issue-reports (admin side workplan D-5, D-6, D-25; SA RC-8).
 * Gate first; strict query; the reporter's name and email only to an admin,
 * each in ONE batched lookup for the page (no N+1); never logged; no-store.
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

const mockList = jest.fn();
const mockWaiting = jest.fn();
jest.mock('@/lib/repositories/AdminIssueReportsRepository', () => ({
  ADMIN_ISSUE_REPORTS_PAGE_SIZE: 50,
  adminIssueReportsRepository: {
    listReportsAllAccounts: (...args: unknown[]) => mockList(...args),
    countWaitingAllAccounts: (...args: unknown[]) => mockWaiting(...args),
  },
}));
const mockEmails = jest.fn();
jest.mock('@/lib/repositories/AdminAccountEmailsRepository', () => ({
  adminAccountEmailsRepository: { findEmailsByIdsAllAccounts: (...args: unknown[]) => mockEmails(...args) },
}));
const mockNames = jest.fn();
jest.mock('@/lib/repositories/UserProfileRepository', () => ({
  userProfileRepository: { findAdminNamesByIds: (...args: unknown[]) => mockNames(...args) },
}));

import { GET } from '../route';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@example.com' };
const OWNER_A = '22222222-2222-4222-8222-222222222222';
const OWNER_B = '33333333-3333-4333-8333-333333333333';

const row = (n: number, owner: string) => ({
  id: `4444444${n}-4444-4444-8444-444444444444`,
  user_id: owner,
  reference: `R-7K3M9Q2${n}`,
  created_at: '2026-12-13T10:00:00.000Z',
  message: 'x'.repeat(200),
  status: 'submitted',
  category: null,
  hasPicture: n === 1,
});

const request = (query = '') => new NextRequest(`http://localhost/api/admin/issue-reports${query}`);

beforeEach(() => {
  jest.clearAllMocks();
  logged.length = 0;
  mockGetUser.mockResolvedValue(ADMIN);
  mockIsAdmin.mockResolvedValue(true);
  mockList.mockResolvedValue({ data: { rows: [row(1, OWNER_A), row(2, OWNER_B), row(3, OWNER_A)], total: 3 }, error: null });
  mockWaiting.mockResolvedValue({ data: 2, error: null });
  mockNames.mockResolvedValue({ data: [{ id: OWNER_A, full_name: 'Dana Levi' }], error: null });
  mockEmails.mockResolvedValue({
    data: new Map<string, string | null>([[OWNER_A, 'dana@example.com'], [OWNER_B, 'deleted-1@deleted.invalid']]),
    error: null,
  });
});

describe('GET /api/admin/issue-reports', () => {
  it('happy path: rows with name and email, excerpt cut, waiting count, no-store', async () => {
    const response = await GET(request('?status=waiting&picture=yes'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json();
    expect(body.data.waiting).toBe(2);
    expect(body.data.rows[0]).toMatchObject({ reporterName: 'Dana Levi', reporterEmail: 'dana@example.com', hasPicture: true });
    // A closed account and a missing profile name read as null ("No email on record", "No name").
    expect(body.data.rows[1]).toMatchObject({ reporterName: null, reporterEmail: null });
    expect(Array.from(body.data.rows[0].excerpt as string)).toHaveLength(121);
    expect(JSON.stringify(body)).not.toContain('user_id');
    expect(mockList.mock.calls[0][1]).toEqual({ status: 'waiting', category: 'all', picture: 'yes', page: 1 });
  });

  it('one batched lookup each for names and emails, with the distinct owners of the page (no N+1)', async () => {
    await GET(request());
    expect(mockNames).toHaveBeenCalledTimes(1);
    expect(mockEmails).toHaveBeenCalledTimes(1);
    expect(mockEmails.mock.calls[0][0]).toMatchObject({ adminId: ADMIN.id });
    expect([...(mockEmails.mock.calls[0][1] as string[])].sort()).toEqual([OWNER_A, OWNER_B].sort());
    expect([...(mockNames.mock.calls[0][0] as string[])].sort()).toEqual([OWNER_A, OWNER_B].sort());
  });

  it('never logs a name or an email', async () => {
    await GET(request());
    const text = JSON.stringify(logged);
    expect(text).not.toContain('Dana Levi');
    expect(text).not.toContain('dana@example.com');
  });

  it('a failed email lookup still serves the list, with no emails', async () => {
    mockEmails.mockResolvedValue({ data: null, error: new Error('down') });
    const body = await (await GET(request())).json();
    expect(body.data.rows.every((r: { reporterEmail: unknown }) => r.reporterEmail === null)).toBe(true);
  });

  it('401 signed out, nothing read', async () => {
    mockGetUser.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockEmails).not.toHaveBeenCalled();
  });

  it('403 for a signed-in non-admin: no names or emails are read', async () => {
    mockIsAdmin.mockResolvedValue(false);
    expect((await GET(request())).status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockNames).not.toHaveBeenCalled();
    expect(mockEmails).not.toHaveBeenCalled();
  });

  it.each(['?status=actioned', '?category=other', '?page=0', '?owner=x', '?picture=no'])('400 for %s, nothing read', async (query) => {
    expect((await GET(request(query))).status).toBe(400);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('500 when the list read fails', async () => {
    mockList.mockResolvedValue({ data: null, error: new Error('db') });
    expect((await GET(request())).status).toBe(500);
  });
});

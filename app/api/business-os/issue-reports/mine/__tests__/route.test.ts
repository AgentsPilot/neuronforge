/**
 * GET /api/business-os/issue-reports/mine (admin side workplan D-20, E.4;
 * requirement 3.2; SA RC-R8 d, RC-R9). Happy path, auth failure, invalid
 * input, the switch and the pilot list, and the session-scoped read.
 */

import { NextRequest } from 'next/server';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
const mockFlags = { reporting: jest.fn(), myReports: jest.fn() };
jest.mock('@/lib/utils/featureFlags', () => ({
  isIssueReportingEnabled: () => mockFlags.reporting(),
  isIssueReportMyReportsEnabled: () => mockFlags.myReports(),
}));
const mockOpen = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportAccess', () => ({ isIssueReportMyReportsOpenFor: (id: string) => mockOpen(id) }));
const mockList = jest.fn();
jest.mock('@/lib/repositories/IssueReportRepository', () => ({
  issueReportRepository: { listMyReportsForUser: (...args: unknown[]) => mockList(...args) },
}));
const mockZone = jest.fn();
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: (...args: unknown[]) => mockZone(...args) },
}));
const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => logged.push([level, ...args]);
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { GET } from '../route';

const USER = { id: '22222222-2222-4222-8222-222222222222', email: 'dana@example.com' };
const request = (query = '') => new NextRequest(`http://localhost/api/business-os/issue-reports/mine${query}`);

beforeEach(() => {
  jest.clearAllMocks();
  logged.length = 0;
  mockFlags.reporting.mockReturnValue(true);
  mockFlags.myReports.mockReturnValue(true);
  mockOpen.mockReturnValue(true);
  mockGetUser.mockResolvedValue(USER);
  mockZone.mockResolvedValue({ data: 'Asia/Jerusalem', error: null });
  mockList.mockResolvedValue({
    data: [
      { reference: 'R-7K3M9Q2X', created_at: '2026-12-13T10:00:00.000Z', message: 'Mark paid fails', status: 'classified', category: 'bug' },
      { reference: 'R-0WJ6RC3P', created_at: '2026-12-01T10:00:00.000Z', message: 'y'.repeat(300), status: 'actioned', category: null },
    ],
    error: null,
  });
});

describe('GET my reports', () => {
  it('happy path: own rows only, the customer label, the zone, no-store', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const { data } = await response.json();
    expect(mockList).toHaveBeenCalledWith(USER.id);
    expect(data.timezone).toBe('Asia/Jerusalem');
    expect(data.rows[0]).toEqual({ reference: 'R-7K3M9Q2X', createdAt: '2026-12-13T10:00:00.000Z', excerpt: 'Mark paid fails', statusLabel: 'inReviewBug' });
    expect(data.rows[1].statusLabel).toBe('inReview');
    expect(Array.from(data.rows[1].excerpt as string)).toHaveLength(121);
    expect(JSON.stringify(data)).not.toMatch(/closed_reason|category|actor|changed_by/);
    expect(JSON.stringify(logged)).not.toContain('Mark paid');
  });

  it('switch off: 404 before the session', async () => {
    mockFlags.myReports.mockReturnValue(false);
    expect((await GET(request())).status).toBe(404);
    mockFlags.myReports.mockReturnValue(true);
    mockFlags.reporting.mockReturnValue(false);
    expect((await GET(request())).status).toBe(404);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('401 signed out; 404 off the list; nothing read', async () => {
    mockGetUser.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(401);
    mockOpen.mockReturnValueOnce(false);
    expect((await GET(request())).status).toBe(404);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('400 for any query key, nothing read', async () => {
    expect((await GET(request('?userId=x'))).status).toBe(400);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('500 when the read fails; a failed zone read only drops the zone', async () => {
    mockZone.mockResolvedValueOnce({ data: null, error: new Error('x') });
    expect((await (await GET(request())).json()).data.timezone).toBeNull();
    mockList.mockResolvedValueOnce({ data: null, error: new Error('db') });
    expect((await GET(request())).status).toBe(500);
  });
});

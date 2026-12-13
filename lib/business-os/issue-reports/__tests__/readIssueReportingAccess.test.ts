/**
 * The layout's one read for the header button (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-1, D-4; SA RC-2, Q-S2).
 * Never rejects; no session read while the switch is off; `canEmailCopy`
 * follows the drain's classifier (usable / none / closed).
 */


const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));
const mockEnabled = jest.fn();
jest.mock('@/lib/utils/featureFlags', () => ({ isIssueReportingEnabled: () => mockEnabled() }));
const mockOpen = { reporting: jest.fn(), context: jest.fn(), screenshot: jest.fn(), myReports: jest.fn() };
jest.mock('@/lib/business-os/issue-reports/issueReportAccess', () => ({
  isIssueReportingOpenFor: (id: string) => mockOpen.reporting(id),
  isIssueReportContextOpenFor: (id: string) => mockOpen.context(id),
  isIssueReportScreenshotOpenFor: (id: string) => mockOpen.screenshot(id),
  isIssueReportMyReportsOpenFor: (id: string) => mockOpen.myReports(id),
}));
// SA CR-11 d: the REAL email classifier (a pure function). Mocking it is what
// hid the `{ kind }` comparison bug that kept canEmailCopy false.
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { readIssueReportingAccess } from '../readIssueReportingAccess';
import { ISSUE_REPORTING_CLOSED, shortIssueReportAccountId } from '../issueReportAccessView';

const USER = { id: '3f9c1111-2222-4333-8444-55555555a12e', email: 'owner@example.com' };

beforeEach(() => {
  jest.clearAllMocks();
  mockEnabled.mockReturnValue(true);
  mockGetUser.mockResolvedValue(USER);
  mockOpen.reporting.mockReturnValue(true);
  mockOpen.context.mockReturnValue(false);
  mockOpen.screenshot.mockReturnValue(false);
  mockOpen.myReports.mockReturnValue(false);
});

describe('readIssueReportingAccess', () => {
  it('switch off: closed, and the session is never read', async () => {
    mockEnabled.mockReturnValue(false);
    await expect(readIssueReportingAccess()).resolves.toEqual(ISSUE_REPORTING_CLOSED);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('no session, or off the list: closed', async () => {
    mockGetUser.mockResolvedValueOnce(null);
    await expect(readIssueReportingAccess()).resolves.toEqual(ISSUE_REPORTING_CLOSED);
    mockOpen.reporting.mockReturnValue(false);
    await expect(readIssueReportingAccess()).resolves.toEqual(ISSUE_REPORTING_CLOSED);
  });

  it('open: the flags from the gates, the email promise and the shortened id', async () => {
    mockOpen.context.mockReturnValue(true);
    await expect(readIssueReportingAccess()).resolves.toEqual({
      enabled: true,
      contextEnabled: true,
      screenshotEnabled: false,
      myReportsEnabled: false,
      canEmailCopy: true,
      accountIdShort: '3f9c…a12e',
    });
  });

  it.each([
    [null, false],
    ['', false],
    ['deleted-123@closed.invalid', false],
    ['owner@example.com', true],
  ])('email %p: canEmailCopy %p (G-6)', async (email, expected) => {
    mockGetUser.mockResolvedValue({ ...USER, email });
    expect((await readIssueReportingAccess()).canEmailCopy).toBe(expected);
  });

  it('never rejects: a thrown session read is closed', async () => {
    mockGetUser.mockRejectedValue(new Error('ECONNRESET'));
    await expect(readIssueReportingAccess()).resolves.toEqual(ISSUE_REPORTING_CLOSED);
  });
});

describe('shortIssueReportAccountId', () => {
  it('first and last four characters', () => {
    expect(shortIssueReportAccountId(USER.id)).toBe('3f9c…a12e');
    expect(shortIssueReportAccountId('short')).toBe('short');
  });
});

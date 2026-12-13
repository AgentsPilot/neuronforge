/**
 * Who may use each part of "Report an issue" (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-2, D-3; SA Q-S3, Q-S4).
 * Three switches, three lists, one parser; context and screenshot are the
 * intersection with M1. Real featureFlags and the real boost parser; only the
 * environment changes. No network.
 */


import {
  ISSUE_REPORT_PILOT_LIST_VARIABLES,
  isIssueReportContextOpenFor,
  isIssueReportScreenshotOpenFor,
  isIssueReportingOpenFor,
  isOnIssueReportPilotList,
} from '../issueReportAccess';

const A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const B = '99999999-9999-4999-8999-999999999999';
const NAMES = [
  'BUSINESS_OS_ISSUE_REPORTING_ENABLED',
  'BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED',
  'BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED',
  ...Object.values(ISSUE_REPORT_PILOT_LIST_VARIABLES),
];
const env = process.env as Record<string, string | undefined>;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const name of NAMES) {
    saved[name] = env[name];
    delete env[name];
  }
});
afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete env[name];
    else env[name] = saved[name];
  }
});

describe('the pilot list parser', () => {
  it('unset or blank: everyone is on the list', () => {
    expect(isOnIssueReportPilotList('reporting', A)).toBe(true);
    env.BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS = '   ';
    expect(isOnIssueReportPilotList('reporting', A)).toBe(true);
  });
  it('set: only the listed accounts, case-insensitive', () => {
    env.BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS = ` ${A.toUpperCase()} , not-a-uuid`;
    expect(isOnIssueReportPilotList('reporting', A)).toBe(true);
    expect(isOnIssueReportPilotList('reporting', B)).toBe(false);
  });
  it('set but no valid id: nobody', () => {
    env.BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS = 'owner@example.com, nope';
    expect(isOnIssueReportPilotList('reporting', A)).toBe(false);
  });
  it('each feature reads its own variable', () => {
    env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS = B;
    expect(isOnIssueReportPilotList('screenshot', A)).toBe(false);
    expect(isOnIssueReportPilotList('context', A)).toBe(true);
  });
});

describe('the three gates', () => {
  it('everything is off by default', () => {
    expect(isIssueReportingOpenFor(A)).toBe(false);
    expect(isIssueReportContextOpenFor(A)).toBe(false);
    expect(isIssueReportScreenshotOpenFor(A)).toBe(false);
  });

  it('M1 on with no list: open for everyone', () => {
    env.BUSINESS_OS_ISSUE_REPORTING_ENABLED = 'true';
    expect(isIssueReportingOpenFor(A)).toBe(true);
  });

  it('context and screenshot never open while M1 is off, even with their own switches on (intersection)', () => {
    env.BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED = 'true';
    env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED = 'true';
    expect(isIssueReportContextOpenFor(A)).toBe(false);
    expect(isIssueReportScreenshotOpenFor(A)).toBe(false);
  });

  it('context and screenshot are closed to an account off the M1 list, even if on their own lists', () => {
    env.BUSINESS_OS_ISSUE_REPORTING_ENABLED = 'true';
    env.BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED = 'true';
    env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED = 'true';
    env.BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS = B;
    env.BUSINESS_OS_ISSUE_REPORT_CONTEXT_PILOT_ACCOUNTS = A;
    env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS = A;
    expect(isIssueReportContextOpenFor(A)).toBe(false);
    expect(isIssueReportScreenshotOpenFor(A)).toBe(false);
    expect(isIssueReportContextOpenFor(B)).toBe(false);
  });

  it('the screenshot list can be narrower than the M1 list', () => {
    env.BUSINESS_OS_ISSUE_REPORTING_ENABLED = 'true';
    env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED = 'true';
    env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS = A;
    expect(isIssueReportScreenshotOpenFor(A)).toBe(true);
    expect(isIssueReportScreenshotOpenFor(B)).toBe(false);
    expect(isIssueReportingOpenFor(B)).toBe(true);
  });
});

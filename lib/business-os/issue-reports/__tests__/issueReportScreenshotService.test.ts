/**
 * Delete a report's screenshot by report id, for the admin side (user side
 * workplan F.8, B-20; SA RC-9, Q-S15). Seams injected; no database, no storage.
 */

jest.mock('@/lib/repositories/IssueReportRepository', () => ({ issueReportRepository: {} }));
jest.mock('@/lib/repositories/IssueReportScreenshotStorageRepository', () => ({ issueReportScreenshotStorageRepository: {} }));
jest.mock('@/lib/services/AuditTrailService', () => ({ AuditTrailService: { getInstance: () => ({ log: jest.fn() }) } }));

import { deleteIssueReportScreenshot } from '../issueReportScreenshotService';
import type { Logger } from '@/lib/logger';

const OWNER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const ADMIN = '99999999-9999-4999-8999-999999999999';
const REPORT = '33333333-3333-4333-8333-333333333333';
const PATH = `${OWNER}/${REPORT}/screenshot.jpg`;
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;

function deps(over: { path?: string | null; found?: boolean; readError?: boolean; removeError?: boolean; clearError?: boolean; cleared?: boolean } = {}) {
  const order: string[] = [];
  const state = over.found === false ? null : { id: REPORT, user_id: OWNER, reference: 'R-7K3M9Q2X', created_at: 'x', screenshot_path: over.path === undefined ? PATH : over.path, screenshot_deleted_at: null };
  const reports = {
    findScreenshotStateForUser: jest.fn(async () => (order.push('read'), over.readError ? { data: null, error: new Error('x') } : { data: state, error: null })),
    clearScreenshot: jest.fn(async () => (order.push('clear'), over.clearError ? { data: null, error: new Error('x') } : { data: { cleared: over.cleared ?? true }, error: null })),
  };
  const storage = {
    remove: jest.fn(async () => (order.push('remove'), over.removeError ? { data: null, error: new Error('x') } : { data: { removed: true }, error: null })),
  };
  const audit = jest.fn(async () => undefined);
  return { order, reports, storage, audit, all: { reports, storage, audit, logger } as never };
}

const input = { reportId: REPORT, ownerUserId: OWNER, actorUserId: ADMIN };

describe('deleteIssueReportScreenshot', () => {
  it('reads by id and owner, removes the object FIRST, then clears the row, then audits { reference }', async () => {
    const d = deps();
    await expect(deleteIssueReportScreenshot(input, d.all)).resolves.toEqual({ outcome: 'deleted' });
    expect(d.order).toEqual(['read', 'remove', 'clear']);
    expect(d.reports.findScreenshotStateForUser).toHaveBeenCalledWith(REPORT, OWNER);
    expect(d.storage.remove).toHaveBeenCalledWith(OWNER, REPORT);
    expect(d.reports.clearScreenshot).toHaveBeenCalledWith({ reportId: REPORT, userId: OWNER, path: PATH });
    expect(d.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED', entityType: 'issue_report_admin', entityId: REPORT, userId: OWNER, actorId: ADMIN, details: { reference: 'R-7K3M9Q2X' } }));
  });

  it('a storage failure leaves the row untouched (never points at nothing, never hides a live object)', async () => {
    const d = deps({ removeError: true });
    await expect(deleteIssueReportScreenshot(input, d.all)).resolves.toEqual({ outcome: 'storage_failed' });
    expect(d.reports.clearScreenshot).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });

  it('nothing recorded: still tries the fixed path (orphan clean-up, RC-9), then not_attached with no audit', async () => {
    const d = deps({ path: null });
    await expect(deleteIssueReportScreenshot(input, d.all)).resolves.toEqual({ outcome: 'not_attached' });
    expect(d.storage.remove).toHaveBeenCalledTimes(1);
    expect(d.reports.clearScreenshot).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });

  it('a second call is idempotent: the row matched nothing, no audit', async () => {
    const d = deps({ cleared: false });
    await expect(deleteIssueReportScreenshot(input, d.all)).resolves.toEqual({ outcome: 'not_attached' });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it('another owner report is not_found and nothing is removed', async () => {
    const d = deps({ found: false });
    await expect(deleteIssueReportScreenshot(input, d.all)).resolves.toEqual({ outcome: 'not_found' });
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('ids that are not uuids never reach a seam', async () => {
    const d = deps();
    await expect(deleteIssueReportScreenshot({ ...input, reportId: '../x' }, d.all)).resolves.toEqual({ outcome: 'invalid_input' });
    expect(d.order).toEqual([]);
  });

  it('read and update failures are reported, never thrown; an audit failure never fails the delete', async () => {
    await expect(deleteIssueReportScreenshot(input, deps({ readError: true }).all)).resolves.toEqual({ outcome: 'read_failed' });
    await expect(deleteIssueReportScreenshot(input, deps({ clearError: true }).all)).resolves.toEqual({ outcome: 'update_failed' });
    const d = deps();
    d.audit.mockRejectedValue(new Error('audit down'));
    await expect(deleteIssueReportScreenshot(input, d.all)).resolves.toEqual({ outcome: 'deleted' });
  });
});

// Admin side SA CR-4: the delete waits for the audit, so a flushing audit (the
// admin route's logAndFlush) has written the "deleted by" row before it returns.
describe('the audit is awaited (SA CR-4)', () => {
  it('does not resolve before the audit settles', async () => {
    const d = deps();
    let release!: () => void;
    d.audit.mockImplementation(() => new Promise<undefined>((resolve) => (release = () => resolve(undefined))));
    let settled = false;
    const pending = deleteIssueReportScreenshot(input, d.all).then((outcome) => ((settled = true), outcome));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(d.audit).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
    release();
    await expect(pending).resolves.toEqual({ outcome: 'deleted' });
  });
});

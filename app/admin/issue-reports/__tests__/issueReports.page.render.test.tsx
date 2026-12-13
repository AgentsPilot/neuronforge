/**
 * @jest-environment jsdom
 */
/**
 * The Issue reports page, rendered (admin side workplan B.5, D-2, D-9, D-15;
 * SA CR-2, CR-6, CR-11 a). Fetch is a fake router; nothing reaches a network.
 *
 *   - the deep link opens the drawer; an unknown reference closes it and shows
 *     the notice; a malformed key shows the notice and is never fetched;
 *   - after Mark resolved on a report with a picture, "Delete the screenshot?"
 *     sends the DELETE for the stored reference even while the drawer is still
 *     re-reading (SA CR-2), and a failed delete keeps the dialog open with an error;
 *   - a 409 shows the stale banner with Reload.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

jest.mock('@/lib/logger/client', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn() };
  logger.child.mockReturnValue(logger);
  return { clientLogger: logger };
});

let mockSearch = '';
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

import AdminIssueReportsPage from '../page';

const REF = 'R-7K3M9Q2X';

const DETAIL = {
  reference: REF,
  status: 'classified',
  category: 'bug',
  categoryHint: null,
  closedReason: null,
  message: 'Mark paid fails',
  createdAt: '2026-12-13T09:00:00.000Z',
  statusChangedAt: null,
  accountId: '22222222-2222-4222-8222-222222222222',
  accountName: 'Dana Levi',
  accountEmail: 'dana@example.com',
  accountEmailState: 'usable',
  where: { page: '/business-os/money', area: null, environment: 'production', appVersion: 'Unknown', browser: 'Unknown', language: 'Unknown', timezone: 'Unknown', plan: 'Unknown', removed: [] },
  events: { collected: false, lines: [] },
  screenshot: { state: 'attached', hidden: true, drawn: false, uploadedAt: 't', deletedAt: null, deletedBy: null },
  emails: [],
  lastChange: null,
};

const LIST = {
  rows: [{ id: 'r1', reference: REF, reporterName: 'Dana Levi', reporterEmail: 'dana@example.com', createdAt: '2026-12-13T09:00:00.000Z', excerpt: 'Mark paid fails', status: 'classified', category: 'bug', hasPicture: true }],
  total: 1,
  page: 1,
  pageSize: 50,
  waiting: 0,
  emailsRead: true,
};

type Answer = { status: number; body: unknown };
const ok = (data: unknown): Answer => ({ status: 200, body: { success: true, data } });
const fail = (status: number, error: string): Answer => ({ status, body: { success: false, error } });

let detailAnswers: Array<Answer | 'never'>;
let statusAnswer: Answer;
let deleteAnswer: Answer;
const calls: Array<{ method: string; url: string }> = [];

function installFetch() {
  calls.length = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    let answer: Answer | 'never';
    if (method === 'GET' && url.startsWith('/api/admin/issue-reports?')) answer = ok(LIST);
    else if (method === 'GET' && url.endsWith('/screenshot')) answer = ok({ url: 'https://storage.test/p', expiresAt: '2999-01-01T00:00:00.000Z' });
    else if (method === 'GET') answer = detailAnswers.length > 1 ? detailAnswers.shift()! : detailAnswers[0];
    else if (method === 'POST') answer = statusAnswer;
    else answer = deleteAnswer;
    if (answer === 'never') return new Promise(() => undefined);
    const { status, body } = answer;
    return Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });
  });
}

beforeEach(() => {
  mockSearch = '';
  detailAnswers = [ok(DETAIL)];
  statusAnswer = ok({ status: 'resolved', category: 'bug', closedReason: null, statusChangedAt: 't' });
  deleteAnswer = ok({ alreadyGone: false });
  installFetch();
});

describe('the deep link (SA RC-7, CR-6)', () => {
  it('opens the drawer for the reference in the link', async () => {
    mockSearch = `report=${REF}`;
    render(<AdminIssueReportsPage />);
    expect(await screen.findByTestId('handle-it')).toBeTruthy();
    expect(calls.some((c) => c.method === 'GET' && c.url === `/api/admin/issue-reports/${REF}`)).toBe(true);
  });

  it('an unknown reference closes the drawer and shows the notice', async () => {
    mockSearch = `report=${REF}`;
    detailAnswers = [fail(404, 'This report was not found. It may have been deleted with its account.')];
    render(<AdminIssueReportsPage />);
    expect(await screen.findByTestId('deep-link-missing')).toBeTruthy();
  });

  it('a malformed key shows the notice and is never fetched', async () => {
    mockSearch = 'report=bad-key';
    render(<AdminIssueReportsPage />);
    expect(await screen.findByTestId('deep-link-missing')).toBeTruthy();
    expect(calls.some((c) => c.url.includes('bad-key'))).toBe(false);
  });
});

describe('Delete the screenshot? after Mark resolved (SA CR-2)', () => {
  it('sends the DELETE for the stored reference while the drawer is still re-reading', async () => {
    mockSearch = `report=${REF}`;
    // First read answers; the re-read after the status change never lands.
    detailAnswers = [ok(DETAIL), 'never'];
    const user = userEvent.setup();
    render(<AdminIssueReportsPage />);
    await user.click(await screen.findByTestId('mark-resolved'));
    const dialog = await screen.findByTestId('delete-screenshot-dialog');
    expect(within(dialog).getByText('Delete the screenshot?')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/admin/issue-reports/${REF}/screenshot`)).toBe(true),
    );
  });

  it('a failed delete keeps the dialog open with the error', async () => {
    mockSearch = `report=${REF}`;
    deleteAnswer = fail(502, 'Could not delete the screenshot. Try again.');
    const user = userEvent.setup();
    render(<AdminIssueReportsPage />);
    await user.click(await screen.findByTestId('mark-resolved'));
    const dialog = await screen.findByTestId('delete-screenshot-dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect((await within(dialog).findByTestId('delete-dialog-error')).textContent).toContain('Could not delete the screenshot. Try again.');
  });
});

describe('a stale page (D-9, RC-R7 a)', () => {
  it('a 409 shows the banner with Reload, and no delete prompt', async () => {
    mockSearch = `report=${REF}`;
    statusAnswer = fail(409, 'Someone else changed this report. Reload to see the latest.');
    const user = userEvent.setup();
    render(<AdminIssueReportsPage />);
    await user.click(await screen.findByTestId('mark-resolved'));
    const banner = await screen.findByTestId('move-message');
    expect((banner).textContent).toContain('Someone else changed this report.');
    expect(within(banner).getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.queryByTestId('delete-screenshot-dialog')).toBeNull();
  });
});

/**
 * buildIssueReportDetailView (admin side workplan D-7, D-8, D-12, D-25; SA RC-6).
 * Pure: the drawer payload from the rows the route read.
 */

import { buildIssueReportDetailView, actorIdsOf, BY_THE_TEAM, UNREADABLE_DETAIL } from '../issueReportDetailView';
import type { AdminIssueReportDetailRow } from '@/lib/repositories/AdminIssueReportsRepository';

const OWNER = '22222222-2222-4222-8222-222222222222';
const ADMIN = '11111111-1111-4111-8111-111111111111';

const row = (over: Partial<AdminIssueReportDetailRow> = {}): AdminIssueReportDetailRow => ({
  id: '44444444-4444-4444-8444-444444444444',
  user_id: OWNER,
  reference: 'R-7K3M9Q2X',
  message: 'Mark paid fails',
  category_hint: null,
  page: '/business-os/money',
  area: null,
  environment: 'production',
  status: 'classified',
  category: 'bug',
  closed_reason: null,
  context: null,
  hasPicture: false,
  screenshot_hidden: null,
  screenshot_drawn: null,
  screenshot_uploaded_at: null,
  screenshot_deleted_at: null,
  status_changed_at: null,
  created_at: '2026-12-13T09:00:00.000Z',
  ...over,
});

const build = (over: Partial<AdminIssueReportDetailRow> = {}, extra: Partial<Parameters<typeof buildIssueReportDetailView>[0]> = {}) =>
  buildIssueReportDetailView({
    row: row(over),
    accountName: 'Dana Levi',
    accountEmail: 'dana@example.com',
    accountEmailState: 'usable',
    outbox: [],
    audit: [],
    names: new Map(),
    ...extra,
  });

describe('context rows (D-8)', () => {
  it('absent context: Unknown everywhere, not collected', () => {
    const view = build();
    expect(view.where).toMatchObject({ browser: 'Unknown', timezone: 'Unknown', plan: 'Unknown', removed: [] });
    expect(view.events).toEqual({ collected: false, lines: [] });
  });

  it('timezone null reads "not set"; a malformed device reads the fixed words, never raw JSON', () => {
    const view = build({ context: { timezone: null, device: { browser: 1 }, appVersion: 'abc1234', removed: ['plan', 'errors'] } });
    expect(view.where).toMatchObject({ timezone: 'not set', browser: UNREADABLE_DETAIL, appVersion: 'abc1234', removed: ['Plan', 'Recent app errors'] });
  });

  it('errors and failed requests become lines; another origin shows no path', () => {
    const view = build({
      context: {
        errors: [{ type: 'TypeError', message: 'x is undefined', at: '2026-12-13T08:59:00.000Z' }],
        failedRequests: [
          { method: 'POST', path: '/api/payments/:id', otherOrigin: false, status: 500, correlationId: 'c-1', at: '2026-12-13T08:59:00.000Z' },
          { method: 'GET', path: null, otherOrigin: true, status: null, correlationId: null, at: '2026-12-13T08:59:00.000Z' },
        ],
      },
    });
    expect(view.events.collected).toBe(true);
    expect(view.events.lines.map((line) => [line.what, line.result])).toEqual([
      ['TypeError: x is undefined', 'app error'],
      ['POST /api/payments/:id', '500'],
      ['GET another site', 'network error'],
    ]);
  });
});

describe('reporter and email (D-25)', () => {
  it('shows the name and a usable email; hides an email that is not usable', () => {
    expect(build()).toMatchObject({ accountName: 'Dana Levi', accountEmail: 'dana@example.com' });
    expect(build({}, { accountEmailState: 'closed', accountEmail: 'x@deleted.invalid', accountName: null })).toMatchObject({ accountName: null, accountEmail: null });
  });
});

describe('by {name} (D-12, SA RC-6)', () => {
  it('names the actor of the newest status change; no row and no change reads nothing; no name reads "the team"', () => {
    const audit = [{ actor_id: ADMIN, created_at: '2026-12-13T10:00:00.000Z', action: 'BOS_ISSUE_REPORT_STATUS_CHANGED', details: { to: 'resolved', category: 'bug', reason: null } }];
    expect(build({}, { audit, names: new Map([[ADMIN, 'Offir']]) }).lastChange).toMatchObject({ by: 'Offir', to: 'resolved' });
    expect(build({}, { audit, names: new Map() }).lastChange?.by).toBe(BY_THE_TEAM);
    expect(build().lastChange).toBeNull();
    expect(build({ status_changed_at: '2026-12-13T10:00:00.000Z' }).lastChange).toMatchObject({ by: BY_THE_TEAM, to: 'classified' });
  });

  it('a deleted picture names who deleted it, or the team', () => {
    const audit = [{ actor_id: ADMIN, created_at: 't', action: 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED', details: {} }];
    expect(build({ screenshot_deleted_at: 't' }, { audit, names: new Map([[ADMIN, 'Offir']]) }).screenshot).toMatchObject({ state: 'deleted', deletedBy: 'Offir' });
    expect(build({ screenshot_deleted_at: 't' }).screenshot).toMatchObject({ state: 'deleted', deletedBy: BY_THE_TEAM });
  });

  it('actor ids come only from the audit rows', () => {
    expect(actorIdsOf([{ actor_id: ADMIN, created_at: '', action: '', details: null }, { actor_id: null, created_at: '', action: '', details: null }])).toEqual([ADMIN]);
  });
});

describe('emails', () => {
  it('maps outbox states to fixed labels; an unread outbox is null', () => {
    const view = build({}, {
      outbox: [
        { kind: 'support_email', status: 'sent', attempts: 1, sent_at: 't', skip_reason: null },
        { kind: 'acknowledgement', status: 'skipped', attempts: 0, sent_at: null, skip_reason: 'no_account_email' },
      ],
    });
    expect(view.emails?.map((line) => line.state)).toEqual(['sent', 'skipped_no_email']);
    expect(build({}, { outbox: null }).emails).toBeNull();
  });
});

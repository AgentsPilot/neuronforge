/**
 * AdminIssueReportsRepository (admin side workplan D-4, D-9, D-12; SA RC-3,
 * Q-S6): one test per method, plus the source guard: only app/api/admin/**
 * may import it. A recording client is injected; nothing reaches a network.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => logged.push([level, ...args]);
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import {
  ADMIN_ISSUE_REPORT_AUDIT_COLUMNS,
  ADMIN_ISSUE_REPORT_DETAIL_COLUMNS,
  ADMIN_ISSUE_REPORT_LIST_COLUMNS,
  ADMIN_ISSUE_REPORT_OUTBOX_COLUMNS,
  AdminIssueReportsRepository,
} from '../AdminIssueReportsRepository';

const CTX = { correlationId: 'c-1', adminId: '11111111-1111-4111-8111-111111111111' };
const OWNER = '22222222-2222-4222-8222-222222222222';
const REPORT = '44444444-4444-4444-8444-444444444444';

type Call = { method: string; args: unknown[] };

/** A chainable builder that records every call and resolves to `result`. */
function client(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'update', 'eq', 'is', 'in', 'not', 'order', 'range', 'limit', 'maybeSingle']) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) =>
    resolve({ data: result.data ?? null, error: result.error ?? null, count: result.count ?? null });
  const c = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { c, calls };
}

beforeEach(() => {
  logged.length = 0;
});

describe('every method requires the admin context', () => {
  it('a missing context makes no query', async () => {
    const { c, calls } = client({});
    const repo = new AdminIssueReportsRepository(c);
    const bad = undefined as unknown as typeof CTX;
    expect((await repo.countWaitingAllAccounts(bad)).error).toBeInstanceOf(Error);
    expect((await repo.readReportByReferenceAllAccounts(bad, 'R-7K3M9Q2X')).error).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });
});

describe('listReportsAllAccounts', () => {
  it('filters, pages, explicit columns; the path becomes a yes or no', async () => {
    const { c, calls } = client({
      data: [{ id: REPORT, user_id: OWNER, reference: 'R-7K3M9Q2X', created_at: 't', message: 'm', status: 'classified', category: 'bug', screenshot_path: `${OWNER}/${REPORT}/screenshot.jpg` }],
      count: 1,
    });
    const result = await new AdminIssueReportsRepository(c).listReportsAllAccounts(CTX, { status: 'waiting', category: 'none', picture: 'yes', page: 2 });
    expect(result.data?.total).toBe(1);
    expect(result.data?.rows[0]).toMatchObject({ hasPicture: true, user_id: OWNER, category: 'bug' });
    expect(JSON.stringify(result.data)).not.toContain('screenshot.jpg');
    expect(calls).toContainEqual({ method: 'select', args: [ADMIN_ISSUE_REPORT_LIST_COLUMNS, { count: 'exact' }] });
    expect(calls).toContainEqual({ method: 'in', args: ['status', ['submitted', 'in_review']] });
    expect(calls).toContainEqual({ method: 'is', args: ['category', null] });
    expect(calls).toContainEqual({ method: 'not', args: ['screenshot_path', 'is', null] });
    expect(calls).toContainEqual({ method: 'range', args: [50, 99] });
    expect(JSON.stringify(logged)).not.toContain('"m"');
  });
});

describe('countWaitingAllAccounts', () => {
  it('a head count of submitted and in review', async () => {
    const { c, calls } = client({ count: 4 });
    expect((await new AdminIssueReportsRepository(c).countWaitingAllAccounts(CTX)).data).toBe(4);
    expect(calls).toContainEqual({ method: 'select', args: ['id', { count: 'exact', head: true }] });
  });
});

describe('readReportByReferenceAllAccounts', () => {
  it('reads by reference with the detail columns; null when none; refuses a bad reference unread', async () => {
    const found = client({ data: { id: REPORT, user_id: OWNER, reference: 'R-7K3M9Q2X', status: 'submitted', screenshot_path: null } });
    const read = await new AdminIssueReportsRepository(found.c).readReportByReferenceAllAccounts(CTX, 'R-7K3M9Q2X');
    expect(read.data).toMatchObject({ id: REPORT, user_id: OWNER, hasPicture: false });
    expect(found.calls).toContainEqual({ method: 'select', args: [ADMIN_ISSUE_REPORT_DETAIL_COLUMNS] });
    expect(ADMIN_ISSUE_REPORT_DETAIL_COLUMNS).not.toContain('problem_id');

    const none = client({ data: null });
    expect((await new AdminIssueReportsRepository(none.c).readReportByReferenceAllAccounts(CTX, 'R-7K3M9Q2X')).data).toBeNull();

    const bad = client({});
    expect((await new AdminIssueReportsRepository(bad.c).readReportByReferenceAllAccounts(CTX, 'R-1')).error).toBeInstanceOf(Error);
    expect(bad.calls).toEqual([]);
  });
});

describe('listOutboxForReportAllAccounts', () => {
  it('scoped by report and owner; never the error text', async () => {
    const { c, calls } = client({ data: [{ kind: 'support_email', status: 'sent', attempts: 1, sent_at: 't', skip_reason: null }] });
    const result = await new AdminIssueReportsRepository(c).listOutboxForReportAllAccounts(CTX, REPORT, OWNER);
    expect(result.data).toHaveLength(1);
    expect(calls).toContainEqual({ method: 'eq', args: ['report_id', REPORT] });
    expect(calls).toContainEqual({ method: 'eq', args: ['user_id', OWNER] });
    expect(ADMIN_ISSUE_REPORT_OUTBOX_COLUMNS).not.toContain('error_message');
  });
});

describe('latestHandlingEventsAllAccounts (SA Q-S6)', () => {
  it('filters entity id, both entity types and the two actions; keeps the newest per action', async () => {
    const { c, calls } = client({
      data: [
        { actor_id: 'a', created_at: '3', action: 'BOS_ISSUE_REPORT_STATUS_CHANGED', details: {} },
        { actor_id: 'b', created_at: '2', action: 'BOS_ISSUE_REPORT_STATUS_CHANGED', details: {} },
        { actor_id: 'c', created_at: '1', action: 'BOS_ISSUE_REPORT_SCREENSHOT_DELETED', details: {} },
      ],
    });
    const result = await new AdminIssueReportsRepository(c).latestHandlingEventsAllAccounts(CTX, REPORT);
    expect(result.data?.map((row) => row.actor_id)).toEqual(['a', 'c']);
    expect(calls).toContainEqual({ method: 'from', args: ['audit_trail'] });
    expect(calls).toContainEqual({ method: 'select', args: [ADMIN_ISSUE_REPORT_AUDIT_COLUMNS] });
    expect(calls).toContainEqual({ method: 'eq', args: ['entity_id', REPORT] });
    expect(calls).toContainEqual({ method: 'in', args: ['entity_type', ['issue_report_admin', 'issue_report']] });
  });
});

describe('setStatusAllAccounts (D-9, SA RC-3)', () => {
  const base = {
    reportId: REPORT,
    ownerUserId: OWNER,
    next: { status: 'classified' as const, category: 'bug' as const, closedReason: null },
    at: '2026-12-13T10:00:00.000Z',
  };

  it('matches id, owner, status and a null category with IS NULL; never writes user_id', async () => {
    const { c, calls } = client({ count: 1 });
    const result = await new AdminIssueReportsRepository(c).setStatusAllAccounts(CTX, { ...base, expected: { status: 'submitted', category: null } });
    expect(result.data).toEqual({ won: true });
    const update = calls.find((call) => call.method === 'update');
    expect(update?.args[0]).toEqual({ status: 'classified', category: 'bug', closed_reason: null, status_changed_at: base.at, updated_at: base.at });
    expect(update?.args[1]).toEqual({ count: 'exact' });
    expect(Object.keys(update?.args[0] as object)).not.toContain('user_id');
    expect(calls).toContainEqual({ method: 'eq', args: ['id', REPORT] });
    expect(calls).toContainEqual({ method: 'eq', args: ['user_id', OWNER] });
    expect(calls).toContainEqual({ method: 'eq', args: ['status', 'submitted'] });
    expect(calls).toContainEqual({ method: 'is', args: ['category', null] });
  });

  it('matches a set category with eq; zero rows is a lost race', async () => {
    const { c, calls } = client({ count: 0 });
    const result = await new AdminIssueReportsRepository(c).setStatusAllAccounts(CTX, { ...base, expected: { status: 'classified', category: 'support' } });
    expect(result.data).toEqual({ won: false });
    expect(calls).toContainEqual({ method: 'eq', args: ['category', 'support'] });
  });

  it('refuses ids that are not uuids without a query', async () => {
    const { c, calls } = client({});
    expect((await new AdminIssueReportsRepository(c).setStatusAllAccounts(CTX, { ...base, ownerUserId: 'x', expected: { status: 'submitted', category: null } })).error).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
  });
});

describe('source guard: only app/api/admin/** imports it', () => {
  it('no other file under app, lib or components imports the repository', () => {
    const root = process.cwd();
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name)) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (rel.includes('__tests__')) continue;
          if (rel === 'lib/repositories/AdminIssueReportsRepository.ts') continue;
          const text = fs.readFileSync(full, 'utf8');
          // A value import (type-only imports carry no service-role client).
          if (/import\s+(?!type\b)[^;]*?from\s+['"][^'"]*AdminIssueReportsRepository['"]/.test(text) && !rel.startsWith('app/api/admin/')) {
            offenders.push(rel);
          }
        }
      }
    };
    for (const dir of ['app', 'lib', 'components']) walk(path.join(root, dir));
    expect(offenders).toEqual([]);
  });
});

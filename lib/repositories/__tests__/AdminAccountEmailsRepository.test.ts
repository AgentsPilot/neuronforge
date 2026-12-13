/**
 * AdminAccountEmailsRepository (admin side workplan D-25): the emails of one
 * page of reporters in ONE batched read, never one request per row; stops as
 * soon as every id is found; never logs an address; only app/api/admin/**
 * may import it.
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

import { ADMIN_ACCOUNT_EMAIL_PAGE_SIZE, AdminAccountEmailsRepository } from '../AdminAccountEmailsRepository';

const CTX = { correlationId: 'c-1', adminId: '11111111-1111-4111-8111-111111111111' };
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';

function client(pages: Array<{ users: Array<{ id: string; email?: string | null }> } | { error: { message: string } }>) {
  const listUsers = jest.fn(async () => {
    const next = pages.shift() ?? { users: [] };
    return 'error' in next ? { data: null, error: next.error } : { data: { users: next.users }, error: null };
  });
  const getUserById = jest.fn();
  const c = { auth: { admin: { listUsers, getUserById } } } as unknown as SupabaseClient;
  return { c, listUsers, getUserById };
}

beforeEach(() => {
  logged.length = 0;
});

describe('findEmailsByIdsAllAccounts', () => {
  it('one request for a page of reporters; never one per row; a missing email is null', async () => {
    const { c, listUsers, getUserById } = client([{ users: [{ id: A, email: 'dana@example.com' }, { id: B, email: '' }, { id: 'other', email: 'x@y.z' }] }]);
    const result = await new AdminAccountEmailsRepository(c).findEmailsByIdsAllAccounts(CTX, [A, B, A]);
    expect(listUsers).toHaveBeenCalledTimes(1);
    expect(listUsers).toHaveBeenCalledWith({ page: 1, perPage: ADMIN_ACCOUNT_EMAIL_PAGE_SIZE });
    expect(getUserById).not.toHaveBeenCalled();
    expect(result.data).toEqual(new Map([[A, 'dana@example.com'], [B, null]]));
    expect(JSON.stringify(logged)).not.toContain('dana@example.com');
  });

  it('an empty list makes no request; a missing context makes none either', async () => {
    const { c, listUsers } = client([]);
    expect((await new AdminAccountEmailsRepository(c).findEmailsByIdsAllAccounts(CTX, [])).data).toEqual(new Map());
    expect((await new AdminAccountEmailsRepository(c).findEmailsByIdsAllAccounts(undefined as unknown as typeof CTX, [A])).error).toBeInstanceOf(Error);
    expect(listUsers).not.toHaveBeenCalled();
  });

  it('an error is returned, never thrown', async () => {
    const { c } = client([{ error: { message: 'down' } }]);
    expect((await new AdminAccountEmailsRepository(c).findEmailsByIdsAllAccounts(CTX, [A])).error).toBeInstanceOf(Error);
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
          if (rel.includes('__tests__') || rel === 'lib/repositories/AdminAccountEmailsRepository.ts') continue;
          const text = fs.readFileSync(full, 'utf8');
          if (/import\s+(?!type\b)[^;]*?from\s+['"][^'"]*AdminAccountEmailsRepository['"]/.test(text) && !rel.startsWith('app/api/admin/')) {
            offenders.push(rel);
          }
        }
      }
    };
    for (const dir of ['app', 'lib', 'components']) walk(path.join(root, dir));
    expect(offenders).toEqual([]);
  });
});

/**
 * IssueReportScreenshotStorageRepository (user side workplan F.2, D-19; SA
 * RC-9, RC-14): one test per method. A recording storage client is injected;
 * `@/lib/supabaseServer` is mocked so the default reaches nothing.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...a: unknown[]) => logged.push([level, ...a]);
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import {
  ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS,
  ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR,
  IssueReportScreenshotStorageRepository,
} from '../IssueReportScreenshotStorageRepository';

const USER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const REPORT = '33333333-3333-4333-8333-333333333333';
const PATH = `${USER}/${REPORT}/screenshot.jpg`;
const BYTES = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);

function client(result: { upload?: unknown; remove?: unknown; sign?: unknown }) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const bucket = {
    upload: (...args: unknown[]) => (calls.push({ method: 'upload', args }), Promise.resolve(result.upload ?? { data: {}, error: null })),
    remove: (...args: unknown[]) => (calls.push({ method: 'remove', args }), Promise.resolve(result.remove ?? { data: [{}], error: null })),
    createSignedUrl: (...args: unknown[]) => (
      calls.push({ method: 'createSignedUrl', args }),
      Promise.resolve(result.sign ?? { data: { signedUrl: 'https://storage.test/signed?token=secret-token' }, error: null })
    ),
  };
  const c = { storage: { from: (name: string) => (calls.push({ method: 'from', args: [name] }), bucket) } } as unknown as SupabaseClient;
  return { c, calls };
}

beforeEach(() => {
  logged.length = 0;
});

describe('upload', () => {
  it('writes the one path built from the two ids, upsert false, image/jpeg, to the private bucket', async () => {
    const { c, calls } = client({});
    const result = await new IssueReportScreenshotStorageRepository(c).upload(USER, REPORT, BYTES);
    expect(result).toEqual({ data: { path: PATH }, error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['issue-report-screenshots'] });
    expect(calls[1].args[0]).toBe(PATH);
    expect(calls[1].args[2]).toMatchObject({ upsert: false, contentType: 'image/jpeg' });
  });

  it('an existing object is a conflict, never an overwrite', async () => {
    const { c } = client({ upload: { data: null, error: { statusCode: '409', message: 'The resource already exists' } } });
    const result = await new IssueReportScreenshotStorageRepository(c).upload(USER, REPORT, BYTES);
    expect(result.error).toMatchObject({ code: ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.CONFLICT });
  });

  it('a bad id or empty bytes never reaches storage', async () => {
    const { c, calls } = client({});
    for (const [u, r, b] of [['x', REPORT, BYTES], [USER, '../evil', BYTES], [USER, REPORT, new Uint8Array()]] as const) {
      const result = await new IssueReportScreenshotStorageRepository(c).upload(u, r, b);
      expect(result.error).toMatchObject({ code: ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.INVALID });
    }
    expect(calls).toEqual([]);
  });

  it('another storage error is returned, never thrown, and no log line holds the path', async () => {
    const { c } = client({ upload: { data: null, error: { statusCode: '500', message: 'boom' } } });
    const result = await new IssueReportScreenshotStorageRepository(c).upload(USER, REPORT, BYTES);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(JSON.stringify(logged)).not.toContain('screenshot.jpg');
  });
});

describe('remove', () => {
  it('removes exactly the one path', async () => {
    const { c, calls } = client({});
    expect(await new IssueReportScreenshotStorageRepository(c).remove(USER, REPORT)).toEqual({ data: { removed: true }, error: null });
    expect(calls[1]).toEqual({ method: 'remove', args: [[PATH]] });
  });

  it('a missing object counts as removed (idempotent, cleans orphans)', async () => {
    const empty = client({ remove: { data: [], error: null } });
    expect(await new IssueReportScreenshotStorageRepository(empty.c).remove(USER, REPORT)).toEqual({ data: { removed: false }, error: null });
    const notFound = client({ remove: { data: null, error: { statusCode: '404', message: 'not found' } } });
    expect(await new IssueReportScreenshotStorageRepository(notFound.c).remove(USER, REPORT)).toEqual({ data: { removed: false }, error: null });
  });

  it('a storage failure is an error', async () => {
    const { c } = client({ remove: { data: null, error: { statusCode: '500', message: 'down' } } });
    expect((await new IssueReportScreenshotStorageRepository(c).remove(USER, REPORT)).error).toBeInstanceOf(Error);
  });
});

// Admin side workplan C.1 (D-13; SA RC-8): the 5-minute link for the admin report page.
describe('createSignedUrl', () => {
  it('signs exactly the one path built from the two ids, for 300 s by default', async () => {
    const { c, calls } = client({});
    const result = await new IssueReportScreenshotStorageRepository(c).createSignedUrl(USER, REPORT);
    expect(result).toEqual({ data: { url: 'https://storage.test/signed?token=secret-token', expiresInSeconds: 300 }, error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['issue-report-screenshots'] });
    expect(calls[1]).toEqual({ method: 'createSignedUrl', args: [PATH, 300] });
    expect(ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS).toBe(300);
  });

  it('never signs for longer than 300 s', async () => {
    const { c, calls } = client({});
    const result = await new IssueReportScreenshotStorageRepository(c).createSignedUrl(USER, REPORT, 3600);
    expect(result.data?.expiresInSeconds).toBe(300);
    expect(calls[1]).toEqual({ method: 'createSignedUrl', args: [PATH, 300] });
  });

  it('a bad id or lifetime never reaches storage', async () => {
    for (const [user, report, ttl] of [['nope', REPORT, 300], [USER, 'nope', 300], [USER, REPORT, 0], [USER, REPORT, 1.5]] as const) {
      const { c, calls } = client({});
      const result = await new IssueReportScreenshotStorageRepository(c).createSignedUrl(user, report, ttl);
      expect((result.error as Error & { code?: string })?.code).toBe(ISSUE_REPORT_SCREENSHOT_STORAGE_ERROR.INVALID);
      expect(calls).toEqual([]);
    }
  });

  it('a storage error or an empty answer is returned, never thrown', async () => {
    const failed = client({ sign: { data: null, error: { statusCode: '500', message: 'down' } } });
    expect((await new IssueReportScreenshotStorageRepository(failed.c).createSignedUrl(USER, REPORT)).error).toBeInstanceOf(Error);
    const empty = client({ sign: { data: {}, error: null } });
    expect((await new IssueReportScreenshotStorageRepository(empty.c).createSignedUrl(USER, REPORT)).error).toBeInstanceOf(Error);
  });

  it('no log line holds the signed URL or its token (SG-14, SA RC-8)', async () => {
    const { c } = client({});
    await new IssueReportScreenshotStorageRepository(c).createSignedUrl(USER, REPORT);
    expect(JSON.stringify(logged)).not.toContain('secret-token');
    expect(JSON.stringify(logged)).not.toContain('storage.test');
  });
});

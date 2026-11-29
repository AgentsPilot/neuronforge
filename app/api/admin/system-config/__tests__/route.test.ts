/**
 * T0-1, T0-2, T0-3 (Layer 2 Step 0, AC-1) for GET / PUT /api/admin/system-config.
 *
 * The gate runs before any data access (401 → 403, fail closed), the body is
 * Zod-validated, `bos_llm_area_*` keys are refused, data access goes through the
 * repository, no internal error text leaves the server outside development, and
 * POST no longer exists (Next.js answers 405).
 */

import { NextRequest } from 'next/server';

const getUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => getUser() }));

const isAdmin = jest.fn();
jest.mock('@/lib/services/AdminAccessService', () => ({
  AdminAccessService: { getInstance: () => ({ isAdmin: (u: unknown) => isAdmin(u) }) },
}));

const logs: Array<{ level: string; ctx: unknown; msg: unknown }> = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {};
    for (const level of ['info', 'warn', 'error', 'debug']) {
      logger[level] = (ctx: unknown, msg: unknown) => logs.push({ level, ctx, msg });
    }
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

const getAll = jest.fn();
const setMultiple = jest.fn();
jest.mock('@/lib/repositories/SystemConfigRepository', () => ({
  systemConfigRepository: {
    getAll: (...a: unknown[]) => getAll(...a),
    setMultiple: (...a: unknown[]) => setMultiple(...a),
  },
}));

// Any direct database access from the route would land here.
const directDb = jest.fn(() => {
  throw new Error('direct database access');
});
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: () => directDb(), rpc: () => directDb() },
  createServerSupabaseClient: jest.fn(),
}));

import * as route from '../route';

/*
 * The audit write is non-blocking by mandate, so its failure is invisible —
 * and in this suite it was a real request to the placeholder Supabase URL.
 * `AuditTrailService` builds its own client with `createClient`, so mocking
 * `@/lib/supabaseServer` does not stop it. See tests/jest-no-network.ts.
 *
 * Since SUPPORT_EMAIL_CONFIG (SE-8, SA OQ-6) the route audits every key it
 * writes, so this suite asserts on the entries with its own `jest.fn()`s, as
 * tests/helpers/silentAuditTrail.ts directs (W-5). `log` returns a resolved
 * promise: a bare jest.fn() would make the route's `.catch` throw. The route
 * reaches only `getInstance().log`.
 */
const mockAuditLog = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: (...a: unknown[]) => mockAuditLog(...a) }) },
}));

const ADMIN = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'admin@example.com' };
const SETTINGS = [{ key: 'payment_grace_period_days', value: 7, category: 'billing' }];

function putRequest(body: unknown) {
  return new NextRequest('http://localhost/api/admin/system-config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'corr-test' },
    body: JSON.stringify(body),
  });
}

/** For payloads a JS object literal cannot express, such as an own `__proto__` key. */
function rawPutRequest(json: string) {
  return new NextRequest('http://localhost/api/admin/system-config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'corr-test' },
    body: json,
  });
}

function getRequest() {
  return new NextRequest('http://localhost/api/admin/system-config', {
    method: 'GET',
    headers: { 'x-correlation-id': 'corr-test' },
  });
}

function dataCalls() {
  return getAll.mock.calls.length + setMultiple.mock.calls.length;
}

beforeEach(() => {
  jest.clearAllMocks();
  logs.length = 0;
  getUser.mockResolvedValue(ADMIN);
  isAdmin.mockResolvedValue(true);
  getAll.mockResolvedValue({ data: SETTINGS, error: null });
  setMultiple.mockResolvedValue({ data: [], error: null });
  mockAuditLog.mockReset();
  mockAuditLog.mockResolvedValue(undefined);
});

describe('admin gate (T0-1)', () => {
  it('GET and PUT return 401 when signed out, and touch no data', async () => {
    getUser.mockResolvedValue(null);

    const get = await route.GET(getRequest());
    const put = await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }));

    expect(get.status).toBe(401);
    expect(put.status).toBe(401);
    expect(dataCalls()).toBe(0);
  });

  it('GET and PUT return 403 for a non-admin, and touch no data', async () => {
    isAdmin.mockResolvedValue(false);

    const get = await route.GET(getRequest());
    const put = await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }));

    expect(get.status).toBe(403);
    expect(put.status).toBe(403);
    expect(dataCalls()).toBe(0);
  });

  it('fails closed with 403 when the admin check throws', async () => {
    isAdmin.mockRejectedValue(new Error('admin_users unreachable'));

    const get = await route.GET(getRequest());
    const put = await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }));

    expect(get.status).toBe(403);
    expect(put.status).toBe(403);
    expect(dataCalls()).toBe(0);
  });

  it('GET returns the unchanged { success, data } shape for an admin', async () => {
    const response = await route.GET(getRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, data: SETTINGS });
    expect(getAll).toHaveBeenCalledTimes(1);
  });
});

describe('PUT validation and reserved keys (T0-2)', () => {
  it.each([
    ['no updates key', {}],
    ['updates is an array', { updates: [] }],
    ['updates is null', { updates: null }],
    ['zero keys', { updates: {} }],
    ['an empty key', { updates: { '': 1 } }],
    [
      '51 keys',
      { updates: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, i])) },
    ],
  ])('rejects %s with 400 and writes nothing', async (_label, body) => {
    const response = await route.PUT(putRequest(body));

    expect(response.status).toBe(400);
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it.each([
    ['the exact key', 'helpbot_embedding_model'],
    ['an upper-case variant', 'HELPBOT_EMBEDDING_MODEL'],
    ['a zero-width-space prefix', '​helpbot_embedding_model'],
  ])('refuses the locked helpbot_embedding_model key (%s) with 400 and writes nothing', async (_label, key) => {
    const response = await route.PUT(
      putRequest({ updates: { [key]: 'text-embedding-3-large' } })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('helpbot_embedding_model'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it.each([
    ['the exact key', 'v2_custom_tokens'],
    ['an upper-case variant', 'V2_CUSTOM_TOKENS'],
    ['a zero-width-space prefix', '​v2_custom_tokens'],
  ])('refuses the locked v2_custom_tokens key (%s) with 400 and writes nothing (F-1 R-1)', async (_label, key) => {
    const response = await route.PUT(
      putRequest({ updates: { [key]: { colors: { primary: 'red;}body{display:none' } } } })
    );

    expect(response.status).toBe(400);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      success: false,
      error: expect.stringContaining('/admin/ui-config'),
    });
    expect(text).not.toContain('red;}');
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it('refuses a body that mixes v2_custom_tokens with an allowed key', async () => {
    const response = await route.PUT(
      putRequest({ updates: { payment_grace_period_days: 7, v2_custom_tokens: {} } })
    );
    expect(response.status).toBe(400);
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it('refuses bos_llm_area_* keys with 400 and writes nothing', async () => {
    const response = await route.PUT(
      putRequest({ updates: { bos_llm_area_chat: { enabled: false } } })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('bos_llm_area_*'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it.each([
    ['an upper-case variant', 'BOS_LLM_AREA_chat'],
    ['a mixed-case variant', 'Bos_Llm_Area_Chat'],
    ['a padded key', ' bos_llm_area_chat'],
    ['a trailing-space key', 'bos_llm_area_chat '],
  ])('refuses %s of a reserved key with 400 and writes nothing (S-2)', async (_label, key) => {
    const response = await route.PUT(putRequest({ updates: { [key]: { enabled: false } } }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('bos_llm_area_*'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  // D-Q1: the ASCII-only check let invisible and look-alike variants through.
  it.each([
    ['a zero-width-space prefix', '\u200Bbos_llm_area_chat'],
    ['a full-width b', '\uFF42os_llm_area_chat'],
    ['a soft hyphen inside the prefix', 'bos_llm\u00AD_area_chat'],
  ])('refuses %s of a reserved key with 400 and writes nothing (D-Q1)', async (_label, key) => {
    const response = await route.PUT(putRequest({ updates: { [key]: { enabled: false } } }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('bos_llm_area_*'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it('refuses a Cyrillic look-alike key with 400 and writes nothing (D-Q1)', async () => {
    // `\u043E` does not fold to ASCII `o`, so the charset rule is what stops it.
    const response = await route.PUT(
      putRequest({ updates: { ['b\u043Es_llm_area_chat']: { enabled: false } } })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('letters, digits'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  // D-Q2: the key vanished into the object's prototype and the route said "saved".
  it('refuses a body whose key cannot be stored, instead of reporting success', async () => {
    // Written as raw JSON: a `{ __proto__: … }` object literal sets the prototype
    // instead of creating the key, so JSON.stringify would never emit it.
    const response = await route.PUT(
      rawPutRequest('{"updates":{"__proto__":1,"payment_grace_period_days":7}}')
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('__proto__'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it('refuses a padded non-reserved key with 400 and writes nothing (S-2)', async () => {
    const response = await route.PUT(putRequest({ updates: { ' payment_grace_period_days': 7 } }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('whitespace'),
    });
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it('refuses a mixed body that contains one reserved key', async () => {
    const response = await route.PUT(
      putRequest({ updates: { payment_grace_period_days: 7, bos_llm_area_leads: {} } })
    );

    expect(response.status).toBe(400);
    expect(setMultiple).not.toHaveBeenCalled();
  });

  it('passes a mixed-type billing body to the repository unchanged', async () => {
    const updates = {
      payment_grace_period_days: 7,
      some_flag: true,
      some_label: 'text',
      some_object: { a: 1 },
    };

    const response = await route.PUT(putRequest({ updates }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      message: 'Configuration updated successfully',
    });
    expect(setMultiple).toHaveBeenCalledWith(updates);
  });

  it('logs the keys but never the values', async () => {
    await route.PUT(putRequest({ updates: { some_secret_key: 'sk-live-do-not-log' } }));

    expect(JSON.stringify(logs)).not.toContain('sk-live-do-not-log');
  });

  it('returns 500 with no internal error text when the repository fails', async () => {
    setMultiple.mockResolvedValue({ data: null, error: new Error('relation does not exist') });

    const response = await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('relation does not exist');
    expect(body).toEqual({ success: false, error: 'Failed to update system configuration' });
  });

  it('returns 500 with no internal error text when the GET read fails', async () => {
    getAll.mockResolvedValue({ data: null, error: new Error('permission denied for table') });

    const response = await route.GET(getRequest());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('permission denied');
  });
});

describe('support_email value rule (SUPPORT_EMAIL_CONFIG SE-7, SA C-4, W-3)', () => {
  const CONFIGURED = 'name@team.example';

  it.each([
    ['a comma list', 'a@team.example, b@team.example'],
    ['a semicolon list', 'a@team.example;b@team.example'],
    ['a display name', 'Team <name@team.example>'],
    ['surrounding text', 'mail name@team.example please'],
    ['a number', 42],
    ['null', null],
    ['an object', { address: CONFIGURED }],
  ])('A-1 refuses %s with 400, names the key not the value, writes and audits nothing', async (_label, value) => {
    const response = await route.PUT(putRequest({ updates: { support_email: value } }));
    const text = await response.text();

    expect(response.status).toBe(400);
    expect(JSON.parse(text)).toEqual({
      success: false,
      error: 'support_email must be one email address, or empty to use the default.',
    });
    expect(text).not.toContain('@');
    expect(JSON.stringify(logs)).not.toContain('@');
    expect(setMultiple).not.toHaveBeenCalled();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('A-2 refuses the whole PUT when an invalid address is mixed with a valid other key', async () => {
    const response = await route.PUT(
      putRequest({ updates: { payment_grace_period_days: 7, support_email: 'not-an-address' } })
    );

    expect(response.status).toBe(400);
    expect(setMultiple).not.toHaveBeenCalled();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['whitespace-only', '   '],
  ])('A-3 saves an %s value as an empty string (returns to the default)', async (_label, value) => {
    const response = await route.PUT(putRequest({ updates: { support_email: value } }));

    expect(response.status).toBe(200);
    expect(setMultiple).toHaveBeenCalledWith({ support_email: '' });
  });

  it('A-4 saves a padded valid address trimmed, keeps the other keys, and logs no address', async () => {
    const response = await route.PUT(
      putRequest({ updates: { payment_grace_period_days: 7, support_email: `  ${CONFIGURED} ` } })
    );

    expect(response.status).toBe(200);
    expect(setMultiple).toHaveBeenCalledWith({ payment_grace_period_days: 7, support_email: CONFIGURED });
    expect(JSON.stringify(logs)).not.toContain('@');
  });

  it.each([
    ['a mixed-case variant, invalid value', { Support_Email: 'a@team.example; b@team.example' }],
    ['a mixed-case variant, valid value', { Support_Email: CONFIGURED }],
    ['an upper-case variant, valid value', { SUPPORT_EMAIL: CONFIGURED }],
    ['a variant beside the exact key', { support_email: CONFIGURED, SUPPORT_EMAIL: CONFIGURED }],
  ])('A-5 refuses %s of the key name (stored but never read)', async (_label, updates) => {
    const response = await route.PUT(putRequest({ updates }));
    const text = await response.text();

    expect(response.status).toBe(400);
    expect(JSON.parse(text)).toEqual({
      success: false,
      error: 'Write the support email key as exactly support_email.',
    });
    expect(text).not.toContain('@');
    expect(JSON.stringify(logs)).not.toContain('@');
    expect(setMultiple).not.toHaveBeenCalled();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('A-9 a non-admin PUT with support_email is refused by requireAdmin and writes nothing (SE-6)', async () => {
    isAdmin.mockResolvedValue(false);

    const response = await route.PUT(putRequest({ updates: { support_email: CONFIGURED } }));

    expect(response.status).toBe(403);
    expect(setMultiple).not.toHaveBeenCalled();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });
});

describe('audit of a successful PUT (SUPPORT_EMAIL_CONFIG SE-8, SA OQ-6)', () => {
  /** Lets the non-blocking audit chain (and any `.catch`) settle. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('A-6 records one SYSTEM_CONFIG_CHANGED entry per key written, key names only', async () => {
    const request = putRequest({
      updates: { payment_grace_period_days: 9, support_email: 'name@team.example' },
    });

    const response = await route.PUT(request);
    await settle();

    expect(response.status).toBe(200);
    expect(mockAuditLog).toHaveBeenCalledTimes(2);
    const entries = mockAuditLog.mock.calls.map((call) => call[0] as Record<string, unknown>);
    expect(entries.map((entry) => entry.entityId).sort()).toEqual(['payment_grace_period_days', 'support_email']);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        action: 'SYSTEM_CONFIG_CHANGED',
        entityType: 'settings',
        userId: ADMIN.id,
        actorId: ADMIN.id,
        resourceName: 'System configuration',
        severity: 'info',
        details: { operation: 'update' },
      });
      expect(entry.request).toBe(request);
    }
    const serialised = JSON.stringify(entries.map((entry) => ({ ...entry, request: undefined })));
    expect(serialised).not.toContain('@');
    expect(serialised).not.toMatch(/:9[,}]/);
  });

  it('A-7 still answers 200 when the audit write rejects, with one Pino error line', async () => {
    mockAuditLog.mockRejectedValue(new Error('audit_trail unreachable'));

    const response = await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }));
    await settle();

    expect(response.status).toBe(200);
    const auditErrors = logs.filter((line) => line.level === 'error' && line.msg === 'Audit failed (non-blocking)');
    expect(auditErrors).toHaveLength(1);
  });

  it('A-8 records nothing when the write fails', async () => {
    setMultiple.mockResolvedValue({ data: null, error: new Error('relation does not exist') });

    const response = await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }));
    await settle();

    expect(response.status).toBe(500);
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('A-8 records nothing when signed out (401) or not an admin (403)', async () => {
    getUser.mockResolvedValue(null);
    expect((await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }))).status).toBe(401);

    getUser.mockResolvedValue(ADMIN);
    isAdmin.mockResolvedValue(false);
    expect((await route.PUT(putRequest({ updates: { payment_grace_period_days: 7 } }))).status).toBe(403);

    await settle();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('A-8 records nothing on a 400', async () => {
    expect((await route.PUT(putRequest({ updates: { bos_llm_area_chat: {} } }))).status).toBe(400);
    await settle();
    expect(mockAuditLog).not.toHaveBeenCalled();
  });
});

describe('POST is gone (T0-3)', () => {
  it('exports no POST handler, so Next.js answers 405', () => {
    expect((route as Record<string, unknown>).POST).toBeUndefined();
    expect(Object.keys(route).sort()).toEqual(['GET', 'PUT', 'dynamic', 'runtime']);
  });
});

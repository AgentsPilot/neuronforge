/**
 * GET / PUT /api/admin/memory-config (incident 2026-12-12).
 *
 * On production a save meant to change Debug Mode wrote
 * `memory_global_enabled = "false"`: the PUT wrote all 55 rows from page state,
 * and Debug Mode itself was never loaded or saved. These tests run the REAL
 * SystemConfigRepository against an in-memory `system_settings_config` (the
 * `@/lib/supabaseServer` seam is mocked; nothing reaches the network) and pin:
 *
 * - the gate runs before any data access
 * - GET loads Debug Mode and Async Mode from the table
 * - a PUT writes only the fields in the body, and only when they changed
 * - the old save-everything body is refused
 * - GET → PUT of every value it returned writes nothing (lossless round trip)
 * - one audit entry per key written, with before → after
 */

import { NextRequest, NextResponse } from 'next/server';

// ─── Gate ───────────────────────────────────────────────────────────────────
const ADMIN = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'admin@example.com' };
const gate = jest.fn();
jest.mock('@/lib/admin/requireAdminRoute', () => ({ requireAdmin: (...a: unknown[]) => gate(...a) }));

// ─── Logger (silent, captured) ──────────────────────────────────────────────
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

// ─── Audit ──────────────────────────────────────────────────────────────────
const mockAuditLog = jest.fn();
const mockAuditFlush = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: {
    getInstance: () => ({
      log: (...a: unknown[]) => mockAuditLog(...a),
      flush: (...a: unknown[]) => mockAuditFlush(...a),
    }),
  },
}));

// ─── In-memory system_settings_config behind the supabaseServer seam ────────
type Row = { key: string; value: unknown; category: string; description: string | null; updated_by?: string };
const table = new Map<string, Row>();
const writes: Array<{ op: 'update' | 'insert'; row: Record<string, unknown> }> = [];
const tablesTouched: string[] = [];
let failWritesFor: string | null = null;

function makeBuilder(tableName: string) {
  tablesTouched.push(tableName);
  let op: 'select' | 'update' | 'insert' = 'select';
  let payload: Record<string, unknown> | null = null;
  let single = false;
  const filters: Array<(r: Row) => boolean> = [];

  const run = () => {
    if (op === 'insert') {
      const row = payload as unknown as Row;
      if (failWritesFor === row.key) return { data: null, error: { message: 'boom', code: 'XX000' } };
      writes.push({ op, row: { ...payload } });
      table.set(row.key, { ...row });
      return { data: { ...row }, error: null };
    }
    const matched = Array.from(table.values()).filter((r) => filters.every((f) => f(r)));
    if (op === 'update') {
      for (const r of matched) {
        if (failWritesFor === r.key) return { data: null, error: { message: 'boom', code: 'XX000' } };
        writes.push({ op, row: { key: r.key, ...payload } });
        Object.assign(r, payload);
      }
    }
    if (single) {
      return matched.length === 0
        ? { data: null, error: { code: 'PGRST116', message: 'no rows' } }
        : { data: { ...matched[0] }, error: null };
    }
    return { data: matched.map((r) => ({ ...r })), error: null };
  };

  const b: Record<string, unknown> = {
    select: () => b,
    order: () => b,
    in: (col: keyof Row, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), b),
    eq: (col: keyof Row, v: unknown) => (filters.push((r) => r[col] === v), b),
    update: (obj: Record<string, unknown>) => ((op = 'update'), (payload = obj), b),
    insert: (obj: Record<string, unknown>) => ((op = 'insert'), (payload = obj), b),
    single: () => ((single = true), b),
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (t: string) => makeBuilder(t) },
}));

import * as route from '../route';
import { MEMORY_CONFIG_FIELDS } from '@/lib/admin/memoryConfig/mapping';

// ─── Helpers ────────────────────────────────────────────────────────────────

/** The table as staging held it on 2026-12-12: every value a jsonb string. */
function seedStagingShape() {
  table.clear();
  for (const spec of MEMORY_CONFIG_FIELDS) {
    const value =
      spec.kind === 'boolean' ? 'true' : spec.kind === 'model' ? '"gpt-4o-mini"' : '5';
    table.set(spec.key, { key: spec.key, value, category: spec.category, description: spec.description });
  }
  table.get('memory_global_debug_mode')!.value = 'true';
  table.get('memory_summarization_async')!.value = 'false';
  table.get('memory_injection_max_tokens')!.value = '800';
  // A row the page does not edit, in the same category.
  table.set('memory_other_setting', { key: 'memory_other_setting', value: 'x', category: 'memory', description: null });
}

function putRequest(body: unknown) {
  return new NextRequest('http://localhost/api/admin/memory-config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'corr-test' },
    body: JSON.stringify(body),
  });
}

async function json(res: Response) {
  return (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test-only response reader
}

beforeEach(() => {
  jest.clearAllMocks();
  logs.length = 0;
  writes.length = 0;
  tablesTouched.length = 0;
  failWritesFor = null;
  seedStagingShape();
  gate.mockResolvedValue({ user: ADMIN });
  mockAuditLog.mockResolvedValue(undefined);
  mockAuditFlush.mockResolvedValue(undefined);
});

describe('admin gate', () => {
  it.each([401, 403])('GET and PUT return %i and touch no data', async (status) => {
    gate.mockResolvedValue(NextResponse.json({ success: false }, { status }));
    const get = await route.GET();
    const put = await route.PUT(putRequest({ changes: { global: { enabled: false } } }));
    expect(get.status).toBe(status);
    expect(put.status).toBe(status);
    expect(tablesTouched).toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe('GET', () => {
  it('loads Debug Mode and Async Mode from the table', async () => {
    const body = await json(await route.GET());
    expect(body.success).toBe(true);
    expect(body.config.global).toEqual({ enabled: true, debug_mode: true });
    expect(body.config.summarization.async).toBe(false);
    expect(body.config.injection.max_tokens).toBe(800);
    expect(body.config.summarization.model).toBe('gpt-4o-mini');
  });

  it('reads only system_settings_config, through the repository', async () => {
    await route.GET();
    expect(new Set(tablesTouched)).toEqual(new Set(['system_settings_config']));
  });

  it('shows the defaults for absent rows (debug off, async on)', async () => {
    table.delete('memory_global_debug_mode');
    table.delete('memory_summarization_async');
    const body = await json(await route.GET());
    expect(body.config.global.debug_mode).toBe(false);
    expect(body.config.summarization.async).toBe(true);
  });

  it('accepts jsonb booleans and numbers too', async () => {
    table.get('memory_global_enabled')!.value = false;
    table.get('memory_injection_max_tokens')!.value = 1200;
    const body = await json(await route.GET());
    expect(body.config.global.enabled).toBe(false);
    expect(body.config.injection.max_tokens).toBe(1200);
  });

  it('shows a flag the runtime reads as off (double-encoded) as off, and names it', async () => {
    table.get('memory_global_enabled')!.value = '"true"';
    const body = await json(await route.GET());
    expect(body.config.global.enabled).toBe(false);
    expect(body.unreadableKeys).toEqual(['memory_global_enabled']);
    expect(logs).toContainEqual(
      expect.objectContaining({ level: 'warn', ctx: { unreadableKeys: ['memory_global_enabled'] } })
    );
  });
});

describe('PUT', () => {
  it('turning Debug Mode off writes that one row and nothing else (the 2026-12-12 save)', async () => {
    const res = await route.PUT(putRequest({ changes: { global: { debug_mode: false } } }));
    const body = await json(res);

    expect(res.status).toBe(200);
    expect(body.written).toEqual(['memory_global_debug_mode']);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({
      op: 'update',
      row: expect.objectContaining({ key: 'memory_global_debug_mode', value: 'false', updated_by: ADMIN.id }),
    });
    // The master switch is untouched.
    expect(table.get('memory_global_enabled')!.value).toBe('true');

    // And the GET now shows what was saved.
    const after = await json(await route.GET());
    expect(after.config.global).toEqual({ enabled: true, debug_mode: false });
  });

  it('saves Async Mode, which was never saved before', async () => {
    await route.PUT(putRequest({ changes: { summarization: { async: true } } }));
    expect(table.get('memory_summarization_async')!.value).toBe('true');
  });

  it('keeps the stored formats: flag "true", number "0.5", model "\\"…\\""', async () => {
    await route.PUT(
      putRequest({
        changes: {
          baseline: { enabled: false },
          injection: { semantic_threshold: 0.5 },
          embedding: { model: 'text-embedding-3-large' },
        },
      })
    );
    expect(table.get('insights_baseline_enabled')!.value).toBe('false');
    expect(table.get('memory_injection_semantic_threshold')!.value).toBe('0.5');
    expect(table.get('memory_embedding_model')!.value).toBe('"text-embedding-3-large"');
  });

  it('writes nothing when the value is already stored', async () => {
    const res = await route.PUT(putRequest({ changes: { global: { enabled: true }, injection: { max_tokens: 800 } } }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.written).toEqual([]);
    expect(writes).toEqual([]);
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('repairs a row stored in an odd form even when its value reads the same', async () => {
    table.get('memory_global_enabled')!.value = '"true"'; // runtime: off
    await route.PUT(putRequest({ changes: { global: { enabled: true } } }));
    expect(table.get('memory_global_enabled')!.value).toBe('true');

    table.get('memory_injection_max_tokens')!.value = 800; // jsonb number
    await route.PUT(putRequest({ changes: { injection: { max_tokens: 800 } } }));
    expect(table.get('memory_injection_max_tokens')!.value).toBe('800');
  });

  it('flushes the audit once after writing, and not when nothing was written', async () => {
    await route.PUT(putRequest({ changes: { global: { debug_mode: false, enabled: false } } }));
    expect(mockAuditFlush).toHaveBeenCalledTimes(1);
    mockAuditFlush.mockClear();
    await route.PUT(putRequest({ changes: { global: { debug_mode: false } } }));
    expect(mockAuditFlush).not.toHaveBeenCalled();
  });

  it('a failed audit flush does not fail the save', async () => {
    mockAuditFlush.mockRejectedValue(new Error('flush down'));
    const res = await route.PUT(putRequest({ changes: { global: { debug_mode: false } } }));
    expect(res.status).toBe(200);
  });

  it('GET → PUT of every value GET returned writes nothing (lossless for all 57 keys)', async () => {
    const { config } = await json(await route.GET());
    const res = await route.PUT(putRequest({ changes: config }));
    expect(res.status).toBe(200);
    expect((await json(res)).written).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('inserts a missing row with its category and description', async () => {
    table.delete('memory_global_debug_mode');
    await route.PUT(putRequest({ changes: { global: { debug_mode: false } } }));
    expect(writes).toEqual([
      {
        op: 'insert',
        row: expect.objectContaining({
          key: 'memory_global_debug_mode',
          value: 'false',
          category: 'memory',
          updated_by: ADMIN.id,
        }),
      },
    ]);
  });

  it('refuses the old save-everything body and writes nothing', async () => {
    const { config } = await json(await route.GET());
    const res = await route.PUT(putRequest({ config }));
    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
  });

  it.each([
    ['a field the page does not have', { changes: { global: { debugMode: true } } }],
    ['a string for a flag', { changes: { global: { enabled: 'false' } } }],
    ['an emptied number input (null)', { changes: { injection: { max_tokens: null } } }],
  ])('refuses %s with 400 and writes nothing', async (_l, body) => {
    const res = await route.PUT(putRequest(body));
    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('refuses a body that is not JSON', async () => {
    const req = new NextRequest('http://localhost/api/admin/memory-config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect((await route.PUT(req)).status).toBe(400);
  });

  it('records one audit entry per key written, with before → after', async () => {
    await route.PUT(putRequest({ changes: { global: { enabled: false, debug_mode: false } } }));
    expect(mockAuditLog).toHaveBeenCalledTimes(2);
    expect(mockAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MEMORY_CONFIG_UPDATED',
        entityType: 'settings',
        entityId: 'memory_global_enabled',
        userId: ADMIN.id,
        actorId: ADMIN.id,
        details: { operation: 'update', from: 'on', to: 'off' },
      })
    );
  });

  it('an audit failure does not fail the save', async () => {
    mockAuditLog.mockRejectedValue(new Error('audit down'));
    const res = await route.PUT(putRequest({ changes: { global: { debug_mode: false } } }));
    expect(res.status).toBe(200);
  });

  it('a write failure returns 500, names what already landed, and leaks no internal text', async () => {
    failWritesFor = 'memory_global_debug_mode';
    const res = await route.PUT(putRequest({ changes: { global: { enabled: false, debug_mode: false } } }));
    const body = await json(res);
    expect(res.status).toBe(500);
    expect(body.written).toEqual(['memory_global_enabled']);
    expect(JSON.stringify(body)).not.toContain('boom');
  });
});

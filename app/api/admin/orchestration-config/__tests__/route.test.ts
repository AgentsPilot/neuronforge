/**
 * GET / PUT /api/admin/orchestration-config (save safety, 2026-12-12).
 *
 * The old PUT wrote all 52 rows (and the AIS complexity weights) from page
 * state on every save, and the GET turned a stored 0 into the default. These
 * tests run the REAL SystemConfigRepository against an in-memory
 * `system_settings_config` (the `@/lib/supabaseServer` seam is mocked; nothing
 * reaches the network), seeded exactly as staging held it, and pin:
 *
 * - the gate runs before any data access
 * - GET → PUT of every value it returned writes nothing (all 52 keys)
 * - a PUT writes only the keys in the body, only when changed, keeps category
 * - a saved 0 comes back as 0 (O-1)
 * - the old save-everything body is refused; ais_system_config is never touched
 * - one audit entry per key written, before → after, one flush
 */

import { NextRequest, NextResponse } from 'next/server';
import { STAGING_ROWS } from '@/tests/helpers/orchestrationConfigStagingRows';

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

// ─── Model catalogue (pricing) ──────────────────────────────────────────────
jest.mock('@/lib/ai/pricing', () => ({
  inCodeTokenPrices: () => ({
    openai: { 'gpt-5': {}, 'gpt-5-nano': {} },
    anthropic: { 'claude-sonnet-4-6': {}, 'claude-3-5-sonnet-retired': {} },
  }),
}));
jest.mock('@/lib/ai/providers/anthropicProvider', () => ({
  ANTHROPIC_MODELS: { CLAUDE_46_SONNET: 'claude-sonnet-4-6', CLAUDE_45_HAIKU: 'claude-haiku-4-5-20251001' },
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
import { ORCHESTRATION_CONFIG_FIELDS, getField } from '@/lib/admin/orchestrationConfig/mapping';

// ─── Helpers ────────────────────────────────────────────────────────────────

/** The table as staging held it on 2026-12-12 (all 52 rows category `orchestration`). */
function seedStagingShape() {
  table.clear();
  for (const [key, value] of Object.entries(STAGING_ROWS)) {
    table.set(key, { key, value, category: 'orchestration', description: null });
  }
  // A row this page does not edit, which the old GET's LIKE filter matched.
  table.set('orchestration_routing_provider_fast', {
    key: 'orchestration_routing_provider_fast',
    value: 'openai',
    category: 'orchestration_routing',
    description: null,
  });
}

function putRequest(body: unknown) {
  return new NextRequest('http://localhost/api/admin/orchestration-config', {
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
    const put = await route.PUT(putRequest({ changes: { pilot_enabled: false } }));
    expect(get.status).toBe(status);
    expect(put.status).toBe(status);
    expect(tablesTouched).toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe('GET', () => {
  it('loads the stored values, not the page defaults', async () => {
    const body = await json(await route.GET());
    expect(body.success).toBe(true);
    expect(body.unreadableKeys).toEqual([]);
    expect(body.config.enabled).toBe(true);
    expect(body.config.pilot.enabled).toBe(true);
    expect(body.config.agentkit.defaultModel).toBe('gpt-5.2');
    expect(body.config.modelFast).toBe('gpt-5-nano');
    expect(body.config.routingStrategy).toEqual({ aisWeight: 0.6, stepWeight: 0.4 });
    expect(body).not.toHaveProperty('complexityWeights');
  });

  it('reads only system_settings_config — never ais_system_config (O-8)', async () => {
    await route.GET();
    expect(new Set(tablesTouched)).toEqual(new Set(['system_settings_config']));
  });

  it('offers only callable Anthropic models from the catalogue', async () => {
    const body = await json(await route.GET());
    expect(body.availableModels).toEqual({
      openai: ['gpt-5', 'gpt-5-nano'],
      anthropic: ['claude-sonnet-4-6'],
    });
  });

  it('reads a jsonb-object strategy and a stored 0 (O-1, O-2)', async () => {
    table.get('orchestration_routing_strategy_balanced')!.value = { aisWeight: 0.8, stepWeight: 0.2 };
    table.get('agentkit_temperature')!.value = '0';
    const body = await json(await route.GET());
    expect(body.config.routingStrategy).toEqual({ aisWeight: 0.8, stepWeight: 0.2 });
    expect(body.config.agentkit.temperature).toBe(0);
  });

  it('names a row it cannot read and logs it', async () => {
    table.get('pilot_max_steps')!.value = 'lots';
    const body = await json(await route.GET());
    expect(body.unreadableKeys).toEqual(['pilot_max_steps']);
    expect(body.config.pilot.maxSteps).toBe(50);
    expect(logs).toContainEqual(expect.objectContaining({ level: 'warn', ctx: { unreadableKeys: ['pilot_max_steps'] } }));
  });

  it('a read failure is a 500 with no internal text', async () => {
    const original = table.values;
    table.values = () => {
      throw new Error('db exploded: secret detail');
    };
    try {
      const res = await route.GET();
      expect(res.status).toBe(500);
      expect(JSON.stringify(await json(res))).not.toContain('secret detail');
    } finally {
      table.values = original;
    }
  });
});

describe('PUT', () => {
  it('GET → PUT of every editable value GET returned writes nothing (lossless, all keys)', async () => {
    const { config } = await json(await route.GET());
    const changes: Record<string, unknown> = {};
    for (const spec of ORCHESTRATION_CONFIG_FIELDS) {
      if (spec.pageControl) changes[spec.key] = getField(config, spec);
    }
    expect(Object.keys(changes)).toHaveLength(49);
    const res = await route.PUT(putRequest({ changes }));
    expect(res.status).toBe(200);
    expect((await json(res)).written).toEqual([]);
    expect(writes).toEqual([]);
    expect(mockAuditLog).not.toHaveBeenCalled();
  });

  it('one toggle writes that one row and nothing else', async () => {
    const res = await route.PUT(putRequest({ changes: { pilot_enable_caching: true } }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.written).toEqual(['pilot_enable_caching']);
    expect(writes).toEqual([
      { op: 'update', row: expect.objectContaining({ key: 'pilot_enable_caching', value: true, updated_by: ADMIN.id }) },
    ]);
    // Nothing else moved, and the row kept its category (O-5).
    expect(table.get('pilot_enabled')!.value).toBe(true);
    expect(table.get('orchestration_enabled')!.value).toBe(true);
    expect(table.get('pilot_enable_caching')!.category).toBe('orchestration');
  });

  it('never re-categorises an existing row (O-5)', async () => {
    table.get('pilot_max_steps')!.category = 'pilot';
    await route.PUT(putRequest({ changes: { pilot_max_steps: 60 } }));
    expect(table.get('pilot_max_steps')).toEqual(expect.objectContaining({ value: '60', category: 'pilot' }));
  });

  it('a saved 0 is stored as "0" and comes back as 0 (O-1)', async () => {
    await route.PUT(putRequest({ changes: { agentkit_temperature: 0, pilot_default_retry_count: 0 } }));
    expect(table.get('agentkit_temperature')!.value).toBe('0');
    const body = await json(await route.GET());
    expect(body.config.agentkit.temperature).toBe(0);
    expect(body.config.pilot.defaultRetryCount).toBe(0);
  });

  it('keeps every stored format', async () => {
    await route.PUT(
      putRequest({
        changes: {
          orchestration_enabled: false,
          agentkit_temperature: 0.25,
          agentkit_default_model: 'gpt-5',
          orchestration_budget_allocation_strategy: 'equal',
          orchestration_routing_model_fast: 'gpt-5',
          orchestration_routing_strategy_balanced: { aisWeight: 0.7, stepWeight: 0.3 },
        },
      })
    );
    expect(table.get('orchestration_enabled')!.value).toBe(false);
    expect(table.get('agentkit_temperature')!.value).toBe('0.25');
    expect(table.get('agentkit_default_model')!.value).toBe('"gpt-5"');
    expect(table.get('orchestration_budget_allocation_strategy')!.value).toBe('"equal"');
    expect(table.get('orchestration_routing_model_fast')!.value).toBe('gpt-5');
    expect(table.get('orchestration_routing_strategy_balanced')!.value).toBe('{"aisWeight":0.7,"stepWeight":0.3}');
  });

  it('rewrites a row stored in another form when the admin changes it', async () => {
    table.get('orchestration_routing_strategy_balanced')!.value = { aisWeight: 0.6, stepWeight: 0.4 }; // jsonb object
    await route.PUT(putRequest({ changes: { orchestration_routing_strategy_balanced: { aisWeight: 0.6, stepWeight: 0.4 } } }));
    expect(table.get('orchestration_routing_strategy_balanced')!.value).toBe('{"aisWeight":0.6,"stepWeight":0.4}');
  });

  it('inserts a missing row with category orchestration', async () => {
    table.delete('pilot_cache_step_results');
    await route.PUT(putRequest({ changes: { pilot_cache_step_results: true } }));
    expect(writes).toEqual([
      {
        op: 'insert',
        row: expect.objectContaining({
          key: 'pilot_cache_step_results',
          value: true,
          category: 'orchestration',
          updated_by: ADMIN.id,
        }),
      },
    ]);
    expect(mockAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ details: { operation: 'create', from: null, to: 'on' } })
    );
  });

  it('never touches ais_system_config, even when the old fields are sent (O-8)', async () => {
    const res = await route.PUT(
      putRequest({ changes: { pilot_max_steps: 60 }, complexityWeights: { generate: {} } })
    );
    expect(res.status).toBe(400);
    await route.PUT(putRequest({ changes: { pilot_max_steps: 60 } }));
    expect(tablesTouched).not.toContain('ais_system_config');
  });

  it('refuses the old save-everything body and writes nothing', async () => {
    const { config } = await json(await route.GET());
    const res = await route.PUT(putRequest({ config }));
    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
  });

  it.each([
    ['a key the map does not have', { changes: { memory_global_enabled: false } }],
    ['a key the page has no control for', { changes: { orchestration_compression_target_ratio: 0.4 } }],
    ['a string for a flag', { changes: { pilot_enabled: 'false' } }],
    ['an emptied number input (null)', { changes: { pilot_max_steps: null } }],
    ['a fraction for a whole-number key', { changes: { pilot_max_steps: 1.5 } }],
  ])('refuses %s with 400 and writes nothing', async (_l, body) => {
    const res = await route.PUT(putRequest(body));
    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('refuses a body that is not JSON', async () => {
    const req = new NextRequest('http://localhost/api/admin/orchestration-config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect((await route.PUT(req)).status).toBe(400);
  });

  it('records one audit entry per key written, with before → after, and flushes once', async () => {
    await route.PUT(putRequest({ changes: { pilot_enabled: false, agentkit_temperature: 0 } }));
    expect(mockAuditLog).toHaveBeenCalledTimes(2);
    expect(mockAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ORCHESTRATION_CONFIG_UPDATED',
        entityType: 'settings',
        entityId: 'pilot_enabled',
        userId: ADMIN.id,
        actorId: ADMIN.id,
        details: { operation: 'update', from: 'on', to: 'off' },
      })
    );
    expect(mockAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: 'agentkit_temperature', details: { operation: 'update', from: '0.1', to: '0' } })
    );
    expect(mockAuditFlush).toHaveBeenCalledTimes(1);
  });

  it('no write, no audit, no flush when the value is already stored', async () => {
    const res = await route.PUT(putRequest({ changes: { pilot_enabled: true, pilot_max_steps: 50 } }));
    expect((await json(res)).written).toEqual([]);
    expect(writes).toEqual([]);
    expect(mockAuditLog).not.toHaveBeenCalled();
    expect(mockAuditFlush).not.toHaveBeenCalled();
  });

  it('an audit or flush failure does not fail the save', async () => {
    mockAuditLog.mockRejectedValue(new Error('audit down'));
    mockAuditFlush.mockRejectedValue(new Error('flush down'));
    const res = await route.PUT(putRequest({ changes: { pilot_enabled: false } }));
    expect(res.status).toBe(200);
  });

  it('a write failure returns 500, names what landed, flushes its audit, leaks no internal text (O-6)', async () => {
    failWritesFor = 'pilot_max_steps';
    const res = await route.PUT(putRequest({ changes: { pilot_enabled: false, pilot_max_steps: 60, pilot_retention_days: 30 } }));
    const body = await json(res);
    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.written).toEqual(['pilot_enabled']);
    expect(body.error).toBe('Failed to save Pilot › Max steps. Earlier changes in this save were kept.');
    expect(JSON.stringify(body)).not.toContain('boom');
    // Stopped at the failure: the later key was not written.
    expect(table.get('pilot_retention_days')!.value).toBe('90');
    expect(mockAuditLog).toHaveBeenCalledTimes(1);
    expect(mockAuditFlush).toHaveBeenCalledTimes(1);
  });
});

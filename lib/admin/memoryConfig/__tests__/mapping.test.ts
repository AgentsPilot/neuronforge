/**
 * The /admin/memory-config key map (incident 2026-12-12).
 *
 * Pins: the exact key list (debug mode and async included), that every control
 * on the page is in the map and nothing in the map is missing from the page,
 * that every key round-trips stored → page → stored unchanged in the formats the
 * table really holds, and that the PUT schema refuses the old save-everything
 * body and anything the map does not know.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  MEMORY_CONFIG_DEFAULTS,
  MEMORY_CONFIG_FIELDS,
  MEMORY_CONFIG_KEYS,
  buildMemoryConfig,
  changesToBody,
  diffMemoryConfig,
  flattenChanges,
  getField,
  memoryConfigPutSchema,
  parseStoredValue,
  serializeValue,
  type MemoryConfig,
} from '../mapping';

// The 57 rows the page edits. A rename or removal must change this list on purpose.
const EXPECTED_KEYS = [
  'memory_global_enabled',
  'memory_global_debug_mode',
  'memory_injection_max_tokens',
  'memory_injection_min_recent_runs',
  'memory_injection_max_recent_runs',
  'memory_injection_semantic_search_limit',
  'memory_injection_semantic_threshold',
  'memory_summarization_model',
  'memory_summarization_temperature',
  'memory_summarization_max_tokens',
  'memory_summarization_async',
  'memory_summarization_input_truncate_chars',
  'memory_summarization_output_truncate_chars',
  'memory_summarization_recent_history_count',
  'memory_summarization_recent_history_summary_chars',
  'memory_embedding_model',
  'memory_embedding_batch_size',
  'memory_embedding_dimensions',
  'memory_importance_base_score',
  'memory_importance_error_bonus',
  'memory_importance_pattern_bonus',
  'memory_importance_user_feedback_bonus',
  'memory_importance_first_run_bonus',
  'memory_importance_milestone_bonus',
  'memory_retention_run_memories_days',
  'memory_retention_low_importance_days',
  'memory_retention_consolidation_threshold',
  'memory_retention_consolidation_frequency_days',
  'memory_user_extraction_model',
  'memory_user_extraction_temperature',
  'memory_user_extraction_max_tokens',
  'memory_user_extraction_confidence_threshold',
  'insights_baseline_enabled',
  'insights_baseline_min_samples',
  'insights_baseline_zscore_threshold',
  'insights_baseline_zscore_warning',
  'insights_baseline_zscore_critical',
  'insights_baseline_step_deviation_threshold',
  'insights_baseline_retry_deviation_threshold',
  'insights_baseline_duration_spike_factor',
  'insights_error_learning_enabled',
  'insights_error_learning_min_occurrences',
  'insights_error_learning_min_success_rate',
  'insights_error_learning_min_attempts_for_evaluation',
  'insights_plugin_performance_enabled',
  'insights_plugin_performance_min_executions_agent',
  'insights_plugin_performance_min_executions_userwide',
  'insights_plugin_performance_success_drop_factor',
  'insights_plugin_performance_duration_spike_factor',
  'insights_plugin_performance_duration_critical_factor',
  'insights_plugin_performance_error_rate_threshold',
  'insights_pattern_learning_enabled',
  'insights_pattern_learning_min_executions',
  'insights_pattern_learning_min_success_rate',
  'insights_intent_examples_enabled',
  'insights_intent_examples_default_limit',
  'insights_intent_examples_max_limit',
];

function clone(c: Readonly<MemoryConfig>): MemoryConfig {
  return JSON.parse(JSON.stringify(c)) as MemoryConfig;
}

/** A value of the right kind that differs from the default. */
function nonDefault(kind: string, def: unknown): boolean | number | string {
  if (kind === 'boolean') return !def;
  if (kind === 'number') return (def as number) + 1.25;
  return `${def}-other`;
}

describe('key list', () => {
  it('is exactly the 57 expected rows, in categories memory and insights', () => {
    expect([...MEMORY_CONFIG_KEYS].sort()).toEqual([...EXPECTED_KEYS].sort());
    expect(new Set(MEMORY_CONFIG_KEYS).size).toBe(MEMORY_CONFIG_KEYS.length);
    for (const f of MEMORY_CONFIG_FIELDS) {
      expect(f.category).toBe(f.key.startsWith('memory_') ? 'memory' : 'insights');
    }
  });

  it('includes Debug Mode and Async Mode, the two controls that were never loaded or saved', () => {
    expect(MEMORY_CONFIG_KEYS).toContain('memory_global_debug_mode');
    expect(MEMORY_CONFIG_KEYS).toContain('memory_summarization_async');
  });

  it('has a default for every field and no default without a field', () => {
    const defaultPaths = Object.entries(MEMORY_CONFIG_DEFAULTS).flatMap(([section, fields]) =>
      Object.keys(fields as object).map((field) => `${section}.${field}`)
    );
    const fieldPaths = MEMORY_CONFIG_FIELDS.map((f) => `${f.section}.${f.field}`);
    expect(fieldPaths.sort()).toEqual(defaultPaths.sort());
  });
});

describe('the page', () => {
  // Source scan: every `config.<section>.<field>` the page reads or sets.
  const pageSource = fs.readFileSync(
    path.join(process.cwd(), 'app', 'admin', 'memory-config', 'page.tsx'),
    'utf8'
  );
  const pagePaths = Array.from(
    new Set(Array.from(pageSource.matchAll(/\bconfig\.([a-z_]+)\.([a-z_]+)\b/g), (m) => `${m[1]}.${m[2]}`))
  ).sort();
  const mapPaths = MEMORY_CONFIG_FIELDS.map((f) => `${f.section}.${f.field}`).sort();

  it('shows no control that the map does not load and save', () => {
    expect(pagePaths.filter((p) => !mapPaths.includes(p))).toEqual([]);
  });

  it('shows a control for every field the map writes', () => {
    expect(mapPaths.filter((p) => !pagePaths.includes(p))).toEqual([]);
  });

  it('sends only the changed fields, never the whole config', () => {
    expect(pageSource).toContain('changesToBody(changes)');
    expect(pageSource).not.toMatch(/JSON\.stringify\(\{\s*config\s*\}\)/);
  });
});

describe('reading stored values', () => {
  it.each([
    ['boolean', 'true', true],
    ['boolean', 'false', false],
    ['boolean', true, true],
    ['boolean', false, false],
    ['number', '0.7', 0.7],
    ['number', 4000, 4000],
    ['number', '0', 0],
    ['model', '"gpt-4o-mini"', 'gpt-4o-mini'],
    ['model', 'gpt-4o-mini', 'gpt-4o-mini'],
  ] as const)('%s %p → %p', (kind, raw, expected) => {
    expect(parseStoredValue(kind, raw)).toBe(expected);
  });

  it.each([
    ['boolean', 'yes'],
    // Double-encoded: MemoryConfigService reads this as OFF, so the page must not show it on.
    ['boolean', '"true"'],
    ['boolean', 1],
    ['boolean', null],
    ['number', 'abc'],
    ['number', ''],
    ['number', null],
    ['model', ''],
    ['model', 42],
  ] as const)('%s %p is unreadable', (kind, raw) => {
    expect(parseStoredValue(kind, raw)).toBeUndefined();
  });

  it('shows an unreadable flag as OFF — what the runtime does with it — and reports it', () => {
    const { config, unreadableKeys } = buildMemoryConfig([{ key: 'memory_global_enabled', value: '"true"' }]);
    expect(config.global.enabled).toBe(false);
    expect(unreadableKeys).toEqual(['memory_global_enabled']);
  });

  it('keeps the default for an unreadable number and reports it', () => {
    const { config, unreadableKeys } = buildMemoryConfig([{ key: 'memory_injection_max_tokens', value: 'abc' }]);
    expect(config.injection.max_tokens).toBe(4000);
    expect(unreadableKeys).toEqual(['memory_injection_max_tokens']);
  });

  it('ignores rows that are not on the page', () => {
    const { config, unreadableKeys } = buildMemoryConfig([{ key: 'memory_something_else', value: 'x' }]);
    expect(config).toEqual(MEMORY_CONFIG_DEFAULTS);
    expect(unreadableKeys).toEqual([]);
  });

  it('does not mutate the shared defaults', () => {
    buildMemoryConfig([{ key: 'memory_global_enabled', value: 'false' }]);
    expect(MEMORY_CONFIG_DEFAULTS.global.enabled).toBe(true);
  });
});

describe('writing', () => {
  it('keeps the stored formats the table already holds', () => {
    expect(serializeValue('boolean', true)).toBe('true');
    expect(serializeValue('boolean', false)).toBe('false');
    expect(serializeValue('number', 0.7)).toBe('0.7');
    expect(serializeValue('number', 4000)).toBe('4000');
    expect(serializeValue('model', 'gpt-4o-mini')).toBe('"gpt-4o-mini"');
  });

  it('round-trips EVERY key: page value → stored → page value', () => {
    const page = clone(MEMORY_CONFIG_DEFAULTS);
    for (const spec of MEMORY_CONFIG_FIELDS) {
      (page[spec.section] as unknown as Record<string, unknown>)[spec.field] = nonDefault(
        spec.kind,
        getField(MEMORY_CONFIG_DEFAULTS as MemoryConfig, spec)
      );
    }
    const rows = MEMORY_CONFIG_FIELDS.map((spec) => ({
      key: spec.key,
      value: serializeValue(spec.kind, getField(page, spec)),
    }));
    const { config, unreadableKeys } = buildMemoryConfig(rows);
    expect(unreadableKeys).toEqual([]);
    expect(config).toEqual(page);
  });

  it('round-trips EVERY key: stored → page → stored, from the formats staging holds', () => {
    // As read back by supabase-js from staging on 2026-12-12: all jsonb strings.
    const stored: Record<string, string> = Object.fromEntries(
      MEMORY_CONFIG_FIELDS.map((spec) => [
        spec.key,
        spec.kind === 'boolean' ? 'true' : spec.kind === 'model' ? '"some-model"' : '5',
      ])
    );
    stored.memory_global_debug_mode = 'false';
    stored.memory_injection_semantic_threshold = '0.7';
    const { config } = buildMemoryConfig(Object.entries(stored).map(([key, value]) => ({ key, value })));
    for (const spec of MEMORY_CONFIG_FIELDS) {
      expect([spec.key, serializeValue(spec.kind, getField(config, spec))]).toEqual([spec.key, stored[spec.key]]);
    }
  });
});

describe('PUT schema', () => {
  it('accepts a partial change', () => {
    const r = memoryConfigPutSchema.safeParse({ changes: { global: { debug_mode: true } } });
    expect(r.success).toBe(true);
    expect(flattenChanges((r as { data: { changes: Record<string, Record<string, unknown>> } }).data.changes)).toEqual([
      { spec: expect.objectContaining({ key: 'memory_global_debug_mode' }), value: true },
    ]);
  });

  it('refuses the old save-everything body', () => {
    expect(memoryConfigPutSchema.safeParse({ config: clone(MEMORY_CONFIG_DEFAULTS) }).success).toBe(false);
  });

  it.each([
    ['unknown field', { changes: { global: { debugMode: true } } }],
    ['unknown section', { changes: { nope: { x: 1 } } }],
    ['string for a flag', { changes: { global: { enabled: 'false' } } }],
    ['null number (NaN after JSON)', { changes: { injection: { max_tokens: null } } }],
    ['negative number', { changes: { injection: { max_tokens: -1 } } }],
    ['empty model', { changes: { summarization: { model: '  ' } } }],
    ['extra top-level key', { changes: {}, config: {} }],
    ['no changes key', {}],
  ])('refuses %s', (_label, body) => {
    expect(memoryConfigPutSchema.safeParse(body).success).toBe(false);
  });
});

describe('page diff', () => {
  it('a Debug Mode click produces exactly one change, and Enable Memory System is not in it', () => {
    const before = clone(MEMORY_CONFIG_DEFAULTS);
    const after = clone(before);
    after.global.debug_mode = true;
    const changes = diffMemoryConfig(before, after);
    expect(changes.map((c) => c.spec.key)).toEqual(['memory_global_debug_mode']);
    expect(changesToBody(changes)).toEqual({ changes: { global: { debug_mode: true } } });
  });

  it('no edits → no changes', () => {
    expect(diffMemoryConfig(clone(MEMORY_CONFIG_DEFAULTS), clone(MEMORY_CONFIG_DEFAULTS))).toEqual([]);
  });
});

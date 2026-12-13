/**
 * The /admin/orchestration-config key map (save safety, 2026-12-12).
 *
 * Pins: the exact key list; that every page control is in the map and every
 * mapped field with a control is on the page; that every key round-trips
 * (stored → GET → serialize gives the same stored value) for the formats
 * staging holds; that a stored 0 is 0 (O-1); that the strategy reads as a
 * jsonb string or object (O-2); and what the PUT schema refuses.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { ANTHROPIC_MODELS } from '@/lib/ai/providers/anthropicProvider';
import {
  ORCHESTRATION_CONFIG_DEFAULTS,
  ORCHESTRATION_CONFIG_FIELDS,
  ORCHESTRATION_CONFIG_KEYS,
  buildOrchestrationConfig,
  changeProblem,
  changesToBody,
  diffOrchestrationConfig,
  formatValue,
  getField,
  orchestrationConfigPutSchema,
  parseStoredValue,
  serializeValue,
  type OrchestrationConfig,
} from '../mapping';
import { STAGING_ROWS } from '@/tests/helpers/orchestrationConfigStagingRows';

const stagingRows = () => Object.entries(STAGING_ROWS).map(([key, value]) => ({ key, value }));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('the key map', () => {
  it('maps exactly the 52 keys the old PUT wrote, each once', () => {
    expect([...ORCHESTRATION_CONFIG_KEYS].sort()).toEqual(Object.keys(STAGING_ROWS).sort());
    expect(new Set(ORCHESTRATION_CONFIG_KEYS).size).toBe(52);
    expect(new Set(ORCHESTRATION_CONFIG_FIELDS.map((f) => f.path)).size).toBe(52);
  });

  it('marks only the three compression keys as having no page control', () => {
    expect(ORCHESTRATION_CONFIG_FIELDS.filter((f) => !f.pageControl).map((f) => f.key).sort()).toEqual([
      'orchestration_compression_aggressiveness',
      'orchestration_compression_min_quality',
      'orchestration_compression_target_ratio',
    ]);
  });

  it('kinds match the stored formats on staging', () => {
    const byKind = (k: string) => ORCHESTRATION_CONFIG_FIELDS.filter((f) => f.kind === k).map((f) => f.key).sort();
    expect(byKind('boolean')).toHaveLength(13);
    expect(byKind('number')).toHaveLength(32);
    expect(byKind('quotedText')).toEqual([
      'agentkit_default_model',
      'orchestration_budget_allocation_strategy',
      'orchestration_compression_aggressiveness',
    ]);
    expect(byKind('bareText')).toEqual([
      'orchestration_routing_model_balanced',
      'orchestration_routing_model_fast',
      'orchestration_routing_model_powerful',
    ]);
    expect(byKind('strategy')).toEqual(['orchestration_routing_strategy_balanced']);
  });

  it('every path resolves on the defaults', () => {
    for (const spec of ORCHESTRATION_CONFIG_FIELDS) {
      expect(getField(ORCHESTRATION_CONFIG_DEFAULTS as OrchestrationConfig, spec)).not.toBeUndefined();
    }
  });

  it('default Anthropic ids are the provider constants (the page cannot import them)', () => {
    expect(ORCHESTRATION_CONFIG_DEFAULTS.modelFast).toBe(ANTHROPIC_MODELS.CLAUDE_45_HAIKU);
    expect(ORCHESTRATION_CONFIG_DEFAULTS.modelPowerful).toBe(ANTHROPIC_MODELS.CLAUDE_46_SONNET);
  });

  it('every page control edits a mapped field with pageControl, and every such field has a control', () => {
    const page = readFileSync(join(process.cwd(), 'app/admin/orchestration-config/page.tsx'), 'utf8');
    // Controls edit state through `setConfig({ ...config, <field>: ... })`,
    // `{ ...config.<group>, <field>: ... }`, or the TierModelSelect `onChange`.
    const edited = new Set<string>();
    for (const m of page.matchAll(/\.\.\.config\.(\w+),\s*(\w+):/g)) edited.add(`${m[1]}.${m[2]}`);
    for (const m of page.matchAll(/setConfig\(\{\s*\.\.\.config,\s*(\w+):(?!\s*\{)/g)) edited.add(m[1]);
    // The strategy sliders replace the whole object.
    if (/routingStrategy:\s*\{\s*aisWeight/.test(page)) edited.add('routingStrategy');

    const withControl = ORCHESTRATION_CONFIG_FIELDS.filter((f) => f.pageControl).map((f) => f.path).sort();
    expect([...edited].sort()).toEqual(withControl);
  });
});

describe('reading and writing', () => {
  it('every key round-trips: stored → GET → serialize gives the same stored value', () => {
    const { config, unreadableKeys } = buildOrchestrationConfig(stagingRows());
    expect(unreadableKeys).toEqual([]);
    for (const spec of ORCHESTRATION_CONFIG_FIELDS) {
      expect({ key: spec.key, stored: serializeValue(spec.kind, getField(config, spec)) }).toEqual({
        key: spec.key,
        stored: STAGING_ROWS[spec.key],
      });
    }
  });

  it('reads the staging values (not the defaults)', () => {
    const { config } = buildOrchestrationConfig(stagingRows());
    expect(config.enabled).toBe(true);
    expect(config.pilot.enabled).toBe(true);
    expect(config.agentkit.defaultModel).toBe('gpt-5.2');
    expect(config.modelFast).toBe('gpt-5-nano');
    expect(config.compressionTargetRatio).toBe(0.6);
    expect(config.tokenBudgets.conditional).toBe(300);
    expect(config.routingStrategy).toEqual({ aisWeight: 0.6, stepWeight: 0.4 });
  });

  it('a stored 0 is read as 0, not the default (O-1)', () => {
    const rows = [
      { key: 'agentkit_temperature', value: '0' },
      { key: 'pilot_default_retry_count', value: '0' },
      { key: 'orchestration_token_budget_send', value: 0 },
      { key: 'orchestration_compression_target_ratio', value: '0' },
    ];
    const { config, unreadableKeys } = buildOrchestrationConfig(rows);
    expect(unreadableKeys).toEqual([]);
    expect(config.agentkit.temperature).toBe(0);
    expect(config.pilot.defaultRetryCount).toBe(0);
    expect(config.tokenBudgets.send).toBe(0);
    expect(config.compressionTargetRatio).toBe(0);
  });

  it('reads the strategy as a jsonb string, a jsonb object, or double-encoded (O-2)', () => {
    const want = { aisWeight: 0.7, stepWeight: 0.3 };
    expect(parseStoredValue('strategy', '{"aisWeight":0.7,"stepWeight":0.3}')).toEqual(want);
    expect(parseStoredValue('strategy', { aisWeight: 0.7, stepWeight: 0.3 })).toEqual(want);
    expect(parseStoredValue('strategy', JSON.stringify('{"aisWeight":0.7,"stepWeight":0.3}'))).toEqual(want);
    expect(parseStoredValue('strategy', '{"aisWeight":"x"}')).toBeUndefined();
    expect(parseStoredValue('strategy', 'nonsense')).toBeUndefined();
  });

  it('reads flags as the runtime does, and reports a flag it cannot read (shown off)', () => {
    expect(parseStoredValue('boolean', true)).toBe(true);
    expect(parseStoredValue('boolean', 'TRUE')).toBe(true);
    expect(parseStoredValue('boolean', 'false')).toBe(false);
    expect(parseStoredValue('boolean', '"true"')).toBeUndefined();
    const { config, unreadableKeys } = buildOrchestrationConfig([
      { key: 'pilot_enabled', value: 'yes' },
      { key: 'orchestration_enabled', value: ' true' }, // runtime does not trim: off
      { key: 'pilot_retry_enabled', value: 1 }, // runtime: Boolean(1) → on
    ]);
    expect(unreadableKeys).toEqual(['pilot_enabled', 'orchestration_enabled', 'pilot_retry_enabled']);
    // Shown exactly as the runtime reads them (SA F-3).
    expect(config.pilot.enabled).toBe(false);
    expect(config.enabled).toBe(false);
    expect(config.pilot.retryEnabled).toBe(true);
  });

  it('reads quoted and bare text either way, and reports empties', () => {
    expect(parseStoredValue('quotedText', '"gpt-5.2"')).toBe('gpt-5.2');
    expect(parseStoredValue('quotedText', 'gpt-5.2')).toBe('gpt-5.2');
    expect(parseStoredValue('bareText', '"gpt-5"')).toBe('gpt-5'); // legacy quoted row
    expect(parseStoredValue('bareText', '')).toBeUndefined();
    expect(parseStoredValue('number', 'abc')).toBeUndefined();
    expect(parseStoredValue('number', '')).toBeUndefined();
  });

  it('writes the stored formats unchanged', () => {
    expect(serializeValue('boolean', false)).toBe(false);
    expect(serializeValue('number', 0)).toBe('0');
    expect(serializeValue('number', 0.25)).toBe('0.25');
    expect(serializeValue('quotedText', 'gpt-5.2')).toBe('"gpt-5.2"');
    expect(serializeValue('bareText', 'gpt-5')).toBe('gpt-5');
    expect(serializeValue('strategy', { stepWeight: 0.3, aisWeight: 0.7 })).toBe('{"aisWeight":0.7,"stepWeight":0.3}');
  });

  it('ignores rows that are not in the map', () => {
    const { config, unreadableKeys } = buildOrchestrationConfig([{ key: 'orchestration_routing_provider_fast', value: 'x' }]);
    expect(unreadableKeys).toEqual([]);
    expect(config).toEqual(ORCHESTRATION_CONFIG_DEFAULTS);
  });
});

describe('the PUT schema', () => {
  const ok = (changes: unknown) => orchestrationConfigPutSchema.safeParse({ changes }).success;

  it('accepts one changed key of each kind', () => {
    expect(ok({ pilot_enabled: false })).toBe(true);
    expect(ok({ agentkit_temperature: 0 })).toBe(true);
    expect(ok({ pilot_default_retry_count: 0 })).toBe(true);
    expect(ok({ agentkit_default_model: 'gpt-5.2' })).toBe(true);
    expect(ok({ orchestration_routing_model_fast: 'claude-haiku-4-5-20251001' })).toBe(true);
    expect(ok({ orchestration_routing_strategy_balanced: { aisWeight: 0.7, stepWeight: 0.3 } })).toBe(true);
    expect(ok({})).toBe(true);
  });

  it('refuses the old save-everything body', () => {
    expect(orchestrationConfigPutSchema.safeParse({ config: ORCHESTRATION_CONFIG_DEFAULTS }).success).toBe(false);
    expect(
      orchestrationConfigPutSchema.safeParse({ changes: {}, complexityWeights: {} }).success
    ).toBe(false);
  });

  it('refuses unknown keys and keys the page has no control for (O-9)', () => {
    expect(ok({ memory_global_enabled: false })).toBe(false);
    expect(ok({ orchestration_compression_target_ratio: 0.5 })).toBe(false);
    expect(ok({ orchestration_compression_aggressiveness: 'high' })).toBe(false);
  });

  it('refuses wrong types, NaN, negatives, fractions for whole-number keys, null', () => {
    expect(ok({ pilot_enabled: 'false' })).toBe(false);
    expect(ok({ pilot_enabled: null })).toBe(false);
    expect(ok({ agentkit_temperature: Number.NaN })).toBe(false);
    expect(ok({ agentkit_temperature: -1 })).toBe(false);
    expect(ok({ pilot_max_steps: 1.5 })).toBe(false);
    expect(ok({ pilot_max_steps: '50' })).toBe(false);
    expect(ok({ pilot_max_steps: 1e21 })).toBe(false); // would store "1e+21" (SA F-2)
  });

  it('refuses values below a key\'s minimum, where they stop agent runs (F-1)', () => {
    const below: Record<string, number> = {
      pilot_max_parallel_steps: 0,
      agentkit_max_iterations: 0,
      orchestration_budget_overage_threshold: 0.9,
      agentkit_max_tool_response_chars: 0,
      agentkit_max_same_tool_repeats: 1,
      agentkit_max_tokens_per_iteration: 0,
      agentkit_max_total_execution_tokens: 0,
      orchestration_max_tokens_per_step: 0,
      orchestration_max_tokens_per_workflow: 0,
    };
    for (const [key, value] of Object.entries(below)) expect([key, ok({ [key]: value })]).toEqual([key, false]);
  });

  it('accepts each minimum itself, and 0 where 0 is a real choice', () => {
    expect(ok({ pilot_max_parallel_steps: 1 })).toBe(true);
    expect(ok({ agentkit_max_iterations: 1 })).toBe(true);
    expect(ok({ orchestration_budget_overage_threshold: 1 })).toBe(true);
    expect(ok({ agentkit_max_same_tool_repeats: 2 })).toBe(true);
    expect(ok({ agentkit_temperature: 0 })).toBe(true);
    expect(ok({ pilot_max_execution_time_ms: 0 })).toBe(true); // 0 = no time limit
    expect(ok({ agentkit_loop_detection_window: 0 })).toBe(true);
  });

  it('every minimum names a real numeric key', () => {
    const withMin = ORCHESTRATION_CONFIG_FIELDS.filter((f) => f.min !== 0);
    expect(withMin.map((f) => f.key).sort()).toEqual([
      'agentkit_max_iterations',
      'agentkit_max_same_tool_repeats',
      'agentkit_max_tokens_per_iteration',
      'agentkit_max_tool_response_chars',
      'agentkit_max_total_execution_tokens',
      'orchestration_budget_overage_threshold',
      'orchestration_max_tokens_per_step',
      'orchestration_max_tokens_per_workflow',
      'pilot_max_parallel_steps',
    ]);
    for (const f of withMin) expect([f.key, f.kind]).toEqual([f.key, 'number']);
  });

  it('refuses text that would break the stored format', () => {
    expect(ok({ agentkit_default_model: 'gpt"5' })).toBe(false);
    expect(ok({ agentkit_default_model: '' })).toBe(false);
    expect(ok({ orchestration_routing_model_fast: 'a b' })).toBe(false);
  });

  it('refuses strategy weights that do not add to 1, or extra fields', () => {
    expect(ok({ orchestration_routing_strategy_balanced: { aisWeight: 0.7, stepWeight: 0.7 } })).toBe(false);
    expect(ok({ orchestration_routing_strategy_balanced: { aisWeight: 1, stepWeight: 0, x: 1 } })).toBe(false);
  });
});

describe('page helpers', () => {
  it('one toggle diffs to exactly one change, and its body is that key only', () => {
    const { config: before } = buildOrchestrationConfig(stagingRows());
    const after = clone(before);
    after.pilot.enableCaching = true;
    const changes = diffOrchestrationConfig(before, after);
    expect(changes.map((c) => c.spec.key)).toEqual(['pilot_enable_caching']);
    expect(changesToBody(changes)).toEqual({ changes: { pilot_enable_caching: true } });
    expect(orchestrationConfigPutSchema.safeParse(changesToBody(changes)).success).toBe(true);
  });

  it('an unchanged page diffs to nothing (strategy compared by value)', () => {
    const { config } = buildOrchestrationConfig(stagingRows());
    expect(diffOrchestrationConfig(config, clone(config))).toEqual([]);
  });

  it('flags a cleared number box and a fraction for a whole-number key', () => {
    const { config: before } = buildOrchestrationConfig(stagingRows());
    const after = clone(before);
    after.pilot.maxSteps = Number.NaN;
    after.agentkit.timeoutMs = 1.5;
    const problems = diffOrchestrationConfig(before, after).map(changeProblem);
    // Map order: AgentKit keys come before Pilot keys.
    expect(problems).toEqual(['AgentKit › Timeout (ms) must be a whole number.', 'Pilot › Max steps needs a number.']);
  });

  it('explains a value below the minimum before the PUT (F-1)', () => {
    const { config: before } = buildOrchestrationConfig(stagingRows());
    const after = clone(before);
    after.pilot.maxParallelSteps = 0;
    after.pilot.maxSameToolRepeats = 1;
    const problems = diffOrchestrationConfig(before, after).map(changeProblem);
    expect(problems).toEqual([
      'AgentKit › Max same-tool repeats must be at least 2.',
      'Pilot › Max parallel steps must be at least 1.',
    ]);
  });

  it('formats values for the confirmation', () => {
    expect(formatValue(false)).toBe('off');
    expect(formatValue(0)).toBe('0');
    expect(formatValue({ aisWeight: 0.6, stepWeight: 0.4 })).toBe('AIS 60% / step 40%');
  });
});

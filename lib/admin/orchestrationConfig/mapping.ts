// lib/admin/orchestrationConfig/mapping.ts
//
// THE ONE MAP between the /admin/orchestration-config page and the
// `system_settings_config` rows it edits.
//
// Why this file exists (2026-12-12): the sibling page /admin/memory-config
// wrote every setting from page state and switched memory off for every user
// in production. This page had the same shape — every Save wrote all 52 keys,
// a stored 0 came back as the default (`parseFloat(v) || 0.1`), and a failed
// load left Save enabled over page defaults that turn orchestration and Pilot
// OFF. Now the GET reads, and the PUT writes, only through
// `ORCHESTRATION_CONFIG_FIELDS`; the page sends only what the admin changed
// (`diffOrchestrationConfig`), and the route writes only that.
//
// Pure module — no server imports — because the page uses it too.
//
// STORED FORMATS ARE UNCHANGED (SA review needed to change them). The table's
// `value` column is jsonb; on staging these rows hold:
//   boolean    → jsonb boolean           true
//   number     → jsonb string            "0.1"
//   quotedText → jsonb string of JSON    "\"gpt-5.2\""   (readers strip quotes)
//   bareText   → jsonb string            "gpt-5"         (RoutingService passes it as-is)
//   strategy   → jsonb string of JSON    "{\"aisWeight\":0.6,\"stepWeight\":0.4}"
//                                         (RoutingService JSON.parse()s it)
// The readers here also tolerate the other shapes (jsonb numbers, objects,
// quoted where bare is expected) so a legacy row is shown, not replaced.

import { z } from 'zod';

export interface RoutingStrategy {
  aisWeight: number;
  stepWeight: number;
}

export interface OrchestrationConfig {
  enabled: boolean;
  compressionEnabled: boolean;
  aisRoutingEnabled: boolean;
  modelFast: string;
  modelBalanced: string;
  modelPowerful: string;
  fastTierMaxScore: number;
  balancedTierMaxScore: number;
  routingStrategy: RoutingStrategy;
  agentkit: {
    defaultModel: string;
    temperature: number;
    maxIterations: number;
    timeoutMs: number;
  };
  pilot: {
    enabled: boolean;
    maxSteps: number;
    maxExecutionTimeMs: number;
    maxParallelSteps: number;
    retryEnabled: boolean;
    defaultRetryCount: number;
    circuitBreakerThreshold: number;
    checkpointEnabled: boolean;
    retentionDays: number;
    maxToolResponseChars: number;
    loopDetectionWindow: number;
    maxSameToolRepeats: number;
    maxTokensPerIteration: number;
    maxTotalExecutionTokens: number;
    enableCaching: boolean;
    continueOnError: boolean;
    enableProgressTracking: boolean;
    enableRealTimeUpdates: boolean;
    enableOptimizations: boolean;
    cacheStepResults: boolean;
  };
  tokenBudgets: {
    extract: number;
    summarize: number;
    generate: number;
    validate: number;
    send: number;
    transform: number;
    conditional: number;
    aggregate: number;
    filter: number;
    enrich: number;
  };
  compressionTargetRatio: number;
  compressionMinQuality: number;
  compressionAggressiveness: string;
  maxTokensPerStep: number;
  maxTokensPerWorkflow: number;
  budgetOverageAllowed: boolean;
  budgetOverageThreshold: number;
  budgetAllocationStrategy: string;
  criticalStepMultiplier: number;
}

export type OrchestrationValue = boolean | number | string | RoutingStrategy;
export type OrchestrationFieldKind = 'boolean' | 'number' | 'quotedText' | 'bareText' | 'strategy';

/**
 * Shown when a row is absent. The values the route used before (moved here,
 * not changed). The model names are pre-existing display defaults (CLAUDE.md
 * rule 5 — flagged in the workplan, not extended). The two Anthropic ids are
 * written out because `ANTHROPIC_MODELS` lives in the provider module, which
 * pulls the SDK and cannot be imported by the client page; a test pins them
 * to `ANTHROPIC_MODELS.CLAUDE_45_HAIKU` / `CLAUDE_46_SONNET`.
 *
 * NOTE: `enabled` and `pilot.enabled` default to false. That is why the page
 * must never save before a load succeeds — see the page's `loaded` state.
 */
export const ORCHESTRATION_CONFIG_DEFAULTS: Readonly<OrchestrationConfig> = Object.freeze({
  enabled: false,
  compressionEnabled: false,
  aisRoutingEnabled: false,
  modelFast: 'claude-haiku-4-5-20251001',
  modelBalanced: 'gpt-4o-mini',
  modelPowerful: 'claude-sonnet-4-6',
  fastTierMaxScore: 3.0,
  balancedTierMaxScore: 6.5,
  routingStrategy: { aisWeight: 0.6, stepWeight: 0.4 },
  agentkit: { defaultModel: 'gpt-4o-mini', temperature: 0.1, maxIterations: 10, timeoutMs: 120000 },
  pilot: {
    enabled: false,
    maxSteps: 50,
    maxExecutionTimeMs: 300000,
    maxParallelSteps: 3,
    retryEnabled: true,
    defaultRetryCount: 3,
    circuitBreakerThreshold: 5,
    checkpointEnabled: true,
    retentionDays: 90,
    maxToolResponseChars: 8000,
    loopDetectionWindow: 3,
    maxSameToolRepeats: 3,
    maxTokensPerIteration: 50000,
    maxTotalExecutionTokens: 200000,
    enableCaching: false,
    continueOnError: false,
    enableProgressTracking: true,
    enableRealTimeUpdates: false,
    enableOptimizations: true,
    cacheStepResults: false,
  },
  tokenBudgets: {
    extract: 1000,
    summarize: 2000,
    generate: 3000,
    validate: 1500,
    send: 500,
    transform: 2000,
    conditional: 1000,
    aggregate: 2500,
    filter: 1000,
    enrich: 2000,
  },
  compressionTargetRatio: 0.5,
  compressionMinQuality: 0.8,
  compressionAggressiveness: 'medium',
  maxTokensPerStep: 10000,
  maxTokensPerWorkflow: 50000,
  budgetOverageAllowed: true,
  budgetOverageThreshold: 1.2,
  budgetAllocationStrategy: 'proportional',
  criticalStepMultiplier: 1.5,
});

export interface OrchestrationFieldSpec {
  /** Row key in system_settings_config. */
  key: string;
  /** Dotted path into OrchestrationConfig, e.g. `pilot.maxSteps`. */
  path: string;
  kind: OrchestrationFieldKind;
  /** Numbers only: the old reader used parseInt, so the value is a whole number. */
  integer: boolean;
  /** Numbers only: the smallest value the PUT accepts. 0 unless `MINIMUMS` says otherwise. */
  min: number;
  /**
   * False when the page has NO control for this key. It is still loaded (so
   * the map is complete and the round trip is proven), but the PUT refuses it:
   * nobody on this page can choose its value, so this page must not write it.
   */
  pageControl: boolean;
  /** Used only when the row does not exist yet and is inserted. */
  description: string;
  /** Shown in the page's "you are about to change" confirmation and in errors. */
  label: string;
}

/** Category for a row this page inserts. An existing row's category is never changed. */
export const ORCHESTRATION_CONFIG_CATEGORY = 'orchestration';

type Row = [key: string, path: string, kind: OrchestrationFieldKind | 'int', label: string, pageControl?: false];

// 'int' is shorthand for a whole-number 'number'. Order = page order.
const FIELD_ROWS: ReadonlyArray<Row> = [
  ['orchestration_enabled', 'enabled', 'boolean', 'Enable Orchestration (all agents)'],
  ['orchestration_compression_enabled', 'compressionEnabled', 'boolean', 'Enable Compression'],
  ['orchestration_ais_routing_enabled', 'aisRoutingEnabled', 'boolean', 'Enable AIS Routing'],

  ['orchestration_routing_model_fast', 'modelFast', 'bareText', 'Fast tier model'],
  ['orchestration_routing_model_balanced', 'modelBalanced', 'bareText', 'Balanced tier model'],
  ['orchestration_routing_model_powerful', 'modelPowerful', 'bareText', 'Powerful tier model'],

  ['orchestration_routing_fast_tier_max_score', 'fastTierMaxScore', 'number', 'Fast tier max score'],
  ['orchestration_routing_balanced_tier_max_score', 'balancedTierMaxScore', 'number', 'Balanced tier max score'],
  ['orchestration_routing_strategy_balanced', 'routingStrategy', 'strategy', 'Routing strategy weights'],

  ['agentkit_default_model', 'agentkit.defaultModel', 'quotedText', 'AgentKit › Default model'],
  ['agentkit_temperature', 'agentkit.temperature', 'number', 'AgentKit › Temperature'],
  ['agentkit_max_iterations', 'agentkit.maxIterations', 'int', 'AgentKit › Max iterations'],
  ['agentkit_timeout_ms', 'agentkit.timeoutMs', 'int', 'AgentKit › Timeout (ms)'],
  ['agentkit_max_tool_response_chars', 'pilot.maxToolResponseChars', 'int', 'AgentKit › Max tool response chars'],
  ['agentkit_loop_detection_window', 'pilot.loopDetectionWindow', 'int', 'AgentKit › Loop detection window'],
  ['agentkit_max_same_tool_repeats', 'pilot.maxSameToolRepeats', 'int', 'AgentKit › Max same-tool repeats'],
  ['agentkit_max_tokens_per_iteration', 'pilot.maxTokensPerIteration', 'int', 'AgentKit › Max tokens per iteration'],
  ['agentkit_max_total_execution_tokens', 'pilot.maxTotalExecutionTokens', 'int', 'AgentKit › Max total execution tokens'],

  ['pilot_enabled', 'pilot.enabled', 'boolean', 'Enable Pilot (all workflows)'],
  ['pilot_max_steps', 'pilot.maxSteps', 'int', 'Pilot › Max steps'],
  ['pilot_max_execution_time_ms', 'pilot.maxExecutionTimeMs', 'int', 'Pilot › Max execution time (ms)'],
  ['pilot_max_parallel_steps', 'pilot.maxParallelSteps', 'int', 'Pilot › Max parallel steps'],
  ['pilot_retry_enabled', 'pilot.retryEnabled', 'boolean', 'Pilot › Retry enabled'],
  ['pilot_default_retry_count', 'pilot.defaultRetryCount', 'int', 'Pilot › Default retry count'],
  ['pilot_circuit_breaker_threshold', 'pilot.circuitBreakerThreshold', 'int', 'Pilot › Circuit breaker threshold'],
  ['pilot_checkpoint_enabled', 'pilot.checkpointEnabled', 'boolean', 'Pilot › Checkpoints enabled'],
  ['pilot_retention_days', 'pilot.retentionDays', 'int', 'Pilot › Retention days'],
  ['pilot_enable_caching', 'pilot.enableCaching', 'boolean', 'Pilot › Enable caching'],
  ['pilot_continue_on_error', 'pilot.continueOnError', 'boolean', 'Pilot › Continue on error'],
  ['pilot_enable_progress_tracking', 'pilot.enableProgressTracking', 'boolean', 'Pilot › Progress tracking'],
  ['pilot_enable_real_time_updates', 'pilot.enableRealTimeUpdates', 'boolean', 'Pilot › Real-time updates'],
  ['pilot_enable_optimizations', 'pilot.enableOptimizations', 'boolean', 'Pilot › Optimizations'],
  ['pilot_cache_step_results', 'pilot.cacheStepResults', 'boolean', 'Pilot › Cache step results'],

  ['orchestration_max_tokens_per_step', 'maxTokensPerStep', 'int', 'Budget › Max tokens per step'],
  ['orchestration_max_tokens_per_workflow', 'maxTokensPerWorkflow', 'int', 'Budget › Max tokens per workflow'],
  ['orchestration_budget_overage_threshold', 'budgetOverageThreshold', 'number', 'Budget › Overage threshold'],
  ['token_budget_critical_step_multiplier', 'criticalStepMultiplier', 'number', 'Budget › Critical step multiplier'],
  ['orchestration_budget_overage_allowed', 'budgetOverageAllowed', 'boolean', 'Budget › Overage allowed'],
  ['orchestration_budget_allocation_strategy', 'budgetAllocationStrategy', 'quotedText', 'Budget › Allocation strategy'],

  ['orchestration_token_budget_extract', 'tokenBudgets.extract', 'int', 'Token budget › extract'],
  ['orchestration_token_budget_summarize', 'tokenBudgets.summarize', 'int', 'Token budget › summarize'],
  ['orchestration_token_budget_generate', 'tokenBudgets.generate', 'int', 'Token budget › generate'],
  ['orchestration_token_budget_validate', 'tokenBudgets.validate', 'int', 'Token budget › validate'],
  ['orchestration_token_budget_send', 'tokenBudgets.send', 'int', 'Token budget › send'],
  ['orchestration_token_budget_transform', 'tokenBudgets.transform', 'int', 'Token budget › transform'],
  ['orchestration_token_budget_conditional', 'tokenBudgets.conditional', 'int', 'Token budget › conditional'],
  ['orchestration_token_budget_aggregate', 'tokenBudgets.aggregate', 'int', 'Token budget › aggregate'],
  ['orchestration_token_budget_filter', 'tokenBudgets.filter', 'int', 'Token budget › filter'],
  ['orchestration_token_budget_enrich', 'tokenBudgets.enrich', 'int', 'Token budget › enrich'],

  // No control on the page (finding O-9): loaded, never written from here.
  ['orchestration_compression_target_ratio', 'compressionTargetRatio', 'number', 'Compression › Target ratio', false],
  ['orchestration_compression_min_quality', 'compressionMinQuality', 'number', 'Compression › Min quality', false],
  ['orchestration_compression_aggressiveness', 'compressionAggressiveness', 'quotedText', 'Compression › Aggressiveness', false],
];

/**
 * Numbers where a smaller value stops or breaks agent runs, so the page must
 * not save it (2026-12-13, follow-up F-1 of the runtime zero-reads workplan).
 * The runtime uses what is stored, 0 included, so the guard belongs here.
 */
const MINIMUMS: Readonly<Record<string, number>> = {
  // ParallelExecutor.chunkArray never advances at 0 (the runtime keeps the default instead).
  pilot_max_parallel_steps: 1,
  // 0: every AgentKit run stops before doing any work.
  agentkit_max_iterations: 1,
  // Below 1 the overage allowance is negative (allocated × (threshold − 1)).
  orchestration_budget_overage_threshold: 1,
  // 0: every tool result reaches the model cut to nothing.
  agentkit_max_tool_response_chars: 1,
  // 0 or 1: the first tool call already counts as a loop and stops the run.
  agentkit_max_same_tool_repeats: 2,
  // 0: every run stops at its first model call.
  agentkit_max_tokens_per_iteration: 1,
  agentkit_max_total_execution_tokens: 1,
  // 0: every step's token budget is 0, so each orchestrated model call goes
  // out with max_tokens 0 (TokenBudgetManager → BaseHandler).
  orchestration_max_tokens_per_step: 1,
  orchestration_max_tokens_per_workflow: 1,
};

export const ORCHESTRATION_CONFIG_FIELDS: ReadonlyArray<OrchestrationFieldSpec> = FIELD_ROWS.map(
  ([key, path, kind, label, pageControl]) => ({
    key,
    path,
    kind: kind === 'int' ? 'number' : kind,
    integer: kind === 'int',
    min: MINIMUMS[key] ?? 0,
    pageControl: pageControl !== false,
    description: `${label} (set from /admin/orchestration-config)`,
    label,
  })
);

export const ORCHESTRATION_CONFIG_KEYS: ReadonlyArray<string> = ORCHESTRATION_CONFIG_FIELDS.map((f) => f.key);

const FIELD_BY_KEY: ReadonlyMap<string, OrchestrationFieldSpec> = new Map(
  ORCHESTRATION_CONFIG_FIELDS.map((f) => [f.key, f])
);

export function fieldByKey(key: string): OrchestrationFieldSpec | undefined {
  return FIELD_BY_KEY.get(key);
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** A jsonb string holding JSON text is parsed once; anything else is returned as it came. */
function unwrap(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function readText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let text = raw.trim();
  if (text.startsWith('"')) {
    const parsed = unwrap(text);
    if (typeof parsed !== 'string') return undefined;
    text = parsed.trim();
  }
  return text.length > 0 ? text : undefined;
}

function readStrategy(raw: unknown): RoutingStrategy | undefined {
  let v = unwrap(raw);
  if (typeof v === 'string') v = unwrap(v); // double-encoded
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const { aisWeight, stepWeight } = v as Record<string, unknown>;
  if (typeof aisWeight !== 'number' || !Number.isFinite(aisWeight)) return undefined;
  if (typeof stepWeight !== 'number' || !Number.isFinite(stepWeight)) return undefined;
  return { aisWeight, stepWeight };
}

/**
 * The typed value of one stored row, or `undefined` when it cannot be read as
 * its kind. `undefined` is deliberate: the caller reports the key rather than
 * silently showing a value the row does not hold.
 */
export function parseStoredValue(kind: OrchestrationFieldKind, raw: unknown): OrchestrationValue | undefined {
  switch (kind) {
    case 'boolean':
      // As the runtime reads it (SystemConfigService.getBoolean).
      if (typeof raw === 'boolean') return raw;
      if (typeof raw === 'string') {
        const s = raw.toLowerCase(); // no trim: the runtime does not trim
        if (s === 'true') return true;
        if (s === 'false') return false;
      }
      return undefined;
    case 'number': {
      // A stored 0 is 0 — never "falsy, use the default" (finding O-1).
      const v = unwrap(raw);
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
      return Number.isFinite(n) ? n : undefined;
    }
    case 'quotedText':
    case 'bareText':
      return readText(raw);
    case 'strategy':
      return readStrategy(raw);
  }
}

function cloneDefaults(): OrchestrationConfig {
  return JSON.parse(JSON.stringify(ORCHESTRATION_CONFIG_DEFAULTS)) as OrchestrationConfig;
}

export function getField(config: OrchestrationConfig, spec: OrchestrationFieldSpec): OrchestrationValue {
  let node: unknown = config;
  for (const part of spec.path.split('.')) node = (node as Record<string, unknown>)[part];
  return node as OrchestrationValue;
}

function setField(config: OrchestrationConfig, spec: OrchestrationFieldSpec, value: OrchestrationValue): void {
  const parts = spec.path.split('.');
  let node = config as unknown as Record<string, unknown>;
  for (const part of parts.slice(0, -1)) node = node[part] as Record<string, unknown>;
  node[parts[parts.length - 1]] = value;
}

export interface BuiltOrchestrationConfig {
  config: OrchestrationConfig;
  /** Keys present in the table whose value could not be read as its kind. */
  unreadableKeys: string[];
}

/** Defaults, overridden by every row that maps to a field. Other rows are ignored. */
export function buildOrchestrationConfig(
  rows: ReadonlyArray<{ key: string; value: unknown }>
): BuiltOrchestrationConfig {
  const config = cloneDefaults();
  const unreadableKeys: string[] = [];
  for (const row of rows) {
    const spec = FIELD_BY_KEY.get(row.key);
    if (!spec) continue;
    const value = parseStoredValue(spec.kind, row.value);
    if (value === undefined) {
      unreadableKeys.push(row.key);
      // An odd flag shows what the runtime makes of it
      // (SystemConfigService.getBoolean: a string is on only if it is "true"
      // in any case; anything else is Boolean(value)). Other kinds keep the
      // default. Either way the key is reported.
      if (spec.kind === 'boolean') {
        setField(config, spec, typeof row.value === 'string' ? row.value.toLowerCase() === 'true' : Boolean(row.value));
      }
      continue;
    }
    setField(config, spec, value);
  }
  return { config, unreadableKeys };
}

// ─── Writing ────────────────────────────────────────────────────────────────

/** The stored form, identical to what the PUT wrote before this change. */
export function serializeValue(kind: OrchestrationFieldKind, value: OrchestrationValue): boolean | string {
  switch (kind) {
    case 'boolean':
      return value as boolean;
    case 'number':
      return String(value);
    case 'quotedText':
      return JSON.stringify(value);
    case 'bareText':
      return value as string;
    case 'strategy': {
      const s = value as RoutingStrategy;
      return JSON.stringify({ aisWeight: s.aisWeight, stepWeight: s.stepWeight });
    }
  }
}

// Model ids and option values: no quotes or spaces, so the stored format
// (bare or JSON-quoted) cannot be broken by the value itself.
const TEXT = z.string().regex(/^[A-Za-z0-9._:/-]{1,200}$/);
const WEIGHT = z.number().finite().min(0).max(1);

function schemaFor(spec: OrchestrationFieldSpec): z.ZodTypeAny {
  switch (spec.kind) {
    case 'boolean':
      return z.boolean();
    case 'number':
      // Whole numbers stay below 2^53: a larger one is stored as "1e+21",
      // which the runtime's parseInt reads back as 1.
      return spec.integer
        ? z.number().int().min(spec.min).max(Number.MAX_SAFE_INTEGER)
        : z.number().finite().min(spec.min);
    case 'quotedText':
    case 'bareText':
      return TEXT;
    case 'strategy':
      return z
        .object({ aisWeight: WEIGHT, stepWeight: WEIGHT })
        .strict()
        .refine((s) => Math.abs(s.aisWeight + s.stepWeight - 1) < 0.001, {
          message: 'aisWeight + stepWeight must be 1',
        });
  }
}

/**
 * PUT body: `{ changes: { <row key>: value } }` — only the keys the admin
 * changed. `.strict()` at both levels, so a key this map does not know, a key
 * the page has no control for, and the old save-everything body `{ config }`
 * are all refused (400) rather than silently dropped.
 */
export const orchestrationConfigPutSchema = z
  .object({
    changes: z
      .object(
        Object.fromEntries(
          ORCHESTRATION_CONFIG_FIELDS.filter((f) => f.pageControl).map((f) => [f.key, schemaFor(f).optional()])
        )
      )
      .strict(),
  })
  .strict();

export interface RequestedChange {
  spec: OrchestrationFieldSpec;
  value: OrchestrationValue;
}

/** One entry per key in a validated `changes` object, in map order. */
export function flattenChanges(changes: Record<string, unknown>): RequestedChange[] {
  const out: RequestedChange[] = [];
  for (const spec of ORCHESTRATION_CONFIG_FIELDS) {
    const value = changes[spec.key];
    if (value === undefined) continue;
    out.push({ spec, value: value as OrchestrationValue });
  }
  return out;
}

// ─── Page helpers ───────────────────────────────────────────────────────────

export interface OrchestrationConfigChange {
  spec: OrchestrationFieldSpec;
  from: OrchestrationValue;
  to: OrchestrationValue;
}

function sameValue(a: OrchestrationValue, b: OrchestrationValue): boolean {
  if (typeof a === 'object' && typeof b === 'object') {
    return Object.is(a.aisWeight, b.aisWeight) && Object.is(a.stepWeight, b.stepWeight);
  }
  return Object.is(a, b);
}

/** Fields whose value in `after` differs from `before` (the last load). */
export function diffOrchestrationConfig(
  before: OrchestrationConfig,
  after: OrchestrationConfig
): OrchestrationConfigChange[] {
  const out: OrchestrationConfigChange[] = [];
  for (const spec of ORCHESTRATION_CONFIG_FIELDS) {
    const from = getField(before, spec);
    const to = getField(after, spec);
    if (!sameValue(from, to)) out.push({ spec, from, to });
  }
  return out;
}

/**
 * Why a change cannot be sent, or null. Checked on the page before the PUT so
 * a cleared number box (NaN) gets a plain message instead of a 400.
 */
export function changeProblem(change: OrchestrationConfigChange): string | null {
  const { spec, to } = change;
  if (!spec.pageControl) return `${spec.label} cannot be changed on this page.`;
  if (spec.kind === 'number') {
    if (typeof to !== 'number' || !Number.isFinite(to)) return `${spec.label} needs a number.`;
    if (to < spec.min) {
      return spec.min === 0 ? `${spec.label} cannot be negative.` : `${spec.label} must be at least ${spec.min}.`;
    }
    if (spec.integer && !Number.isInteger(to)) return `${spec.label} must be a whole number.`;
    if (spec.integer && to > Number.MAX_SAFE_INTEGER) return `${spec.label} is too large.`;
  }
  return null;
}

/** The PUT body for a list of changes. */
export function changesToBody(changes: ReadonlyArray<OrchestrationConfigChange>): {
  changes: Record<string, OrchestrationValue>;
} {
  const body: Record<string, OrchestrationValue> = {};
  for (const { spec, to } of changes) body[spec.key] = to;
  return { changes: body };
}

/** "on"/"off" for flags, "60% / 40%" for the strategy, the value otherwise. */
export function formatValue(value: OrchestrationValue): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'object') {
    return `AIS ${Math.round(value.aisWeight * 100)}% / step ${Math.round(value.stepWeight * 100)}%`;
  }
  return String(value);
}

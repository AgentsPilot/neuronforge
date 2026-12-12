// lib/admin/memoryConfig/mapping.ts
//
// THE ONE MAP between the /admin/memory-config page and the
// `system_settings_config` rows it edits (categories `memory` and `insights`).
//
// Why this file exists (incident 2026-12-12, production):
// - The GET and the PUT each kept their own hand-written key list. Two
//   controls on the page — Debug Mode and summarization Async Mode — were in
//   neither, so they showed a value unrelated to the database and saving
//   changed nothing.
// - Every Save wrote every key from page state. A save meant to change Debug
//   Mode wrote `memory_global_enabled = "false"` and switched the memory
//   system off for every user.
//
// Now the GET reads, and the PUT writes, only through `MEMORY_CONFIG_FIELDS`,
// so a control cannot be shown without being loaded and saved. The page sends
// only the fields the admin changed (`diffMemoryConfig`), and the route writes
// only those.
//
// Pure module — no server imports — because the page uses it too.
//
// STORED FORMATS ARE UNCHANGED (SA review needed to change them). The table's
// `value` column is jsonb and these rows hold jsonb STRINGS:
//   boolean → "true" / "false"
//   number  → "0.7"
//   model   → "\"gpt-4o-mini\""   (JSON-encoded inside the jsonb string;
//                                  MemoryConfigService JSON.parse()s it)
// Readers tolerate jsonb booleans and numbers too, and so does `parseStoredValue`.

import { z } from 'zod';

export interface MemoryConfig {
  global: {
    enabled: boolean;
    debug_mode: boolean;
  };
  injection: {
    max_tokens: number;
    min_recent_runs: number;
    max_recent_runs: number;
    semantic_search_limit: number;
    semantic_threshold: number;
  };
  summarization: {
    model: string;
    temperature: number;
    max_tokens: number;
    async: boolean;
    input_truncate_chars: number;
    output_truncate_chars: number;
    recent_history_count: number;
    recent_history_summary_chars: number;
  };
  embedding: {
    model: string;
    batch_size: number;
    dimensions: number;
  };
  importance: {
    base_score: number;
    error_bonus: number;
    pattern_bonus: number;
    user_feedback_bonus: number;
    first_run_bonus: number;
    milestone_bonus: number;
  };
  retention: {
    run_memories_days: number;
    low_importance_days: number;
    consolidation_threshold: number;
    consolidation_frequency_days: number;
  };
  user_extraction: {
    model: string;
    temperature: number;
    max_tokens: number;
    confidence_threshold: number;
  };
  baseline: {
    enabled: boolean;
    min_samples: number;
    zscore_threshold: number;
    zscore_warning: number;
    zscore_critical: number;
    step_deviation_threshold: number;
    retry_deviation_threshold: number;
    duration_spike_factor: number;
  };
  error_learning: {
    enabled: boolean;
    min_occurrences: number;
    min_success_rate: number;
    min_attempts_for_evaluation: number;
  };
  plugin_performance: {
    enabled: boolean;
    min_executions_agent: number;
    min_executions_userwide: number;
    success_drop_factor: number;
    duration_spike_factor: number;
    duration_critical_factor: number;
    error_rate_threshold: number;
  };
  pattern_learning: {
    enabled: boolean;
    min_executions: number;
    min_success_rate: number;
  };
  intent_examples: {
    enabled: boolean;
    default_limit: number;
    max_limit: number;
  };
}

export type MemoryConfigSection = keyof MemoryConfig;
export type MemoryConfigValue = boolean | number | string;
export type MemoryFieldKind = 'boolean' | 'number' | 'model';

/**
 * Shown when a row is absent. Same values the page and route used before
 * (moved here, not changed), plus `debug_mode` and `async`, which take
 * MemoryConfigService's own defaults so an absent row reads the same on the
 * page as at runtime.
 *
 * The model names below are pre-existing display defaults carried over
 * unchanged (CLAUDE.md rule 5 — flagged in the workplan, not extended).
 */
export const MEMORY_CONFIG_DEFAULTS: Readonly<MemoryConfig> = Object.freeze({
  global: { enabled: true, debug_mode: false },
  injection: {
    max_tokens: 4000,
    min_recent_runs: 2,
    max_recent_runs: 5,
    semantic_search_limit: 10,
    semantic_threshold: 0.7,
  },
  summarization: {
    model: 'gpt-4o-mini',
    temperature: 0.3,
    max_tokens: 1000,
    async: true,
    input_truncate_chars: 300,
    output_truncate_chars: 400,
    recent_history_count: 2,
    recent_history_summary_chars: 100,
  },
  embedding: { model: 'text-embedding-3-small', batch_size: 100, dimensions: 1536 },
  importance: {
    base_score: 0.5,
    error_bonus: 0.3,
    pattern_bonus: 0.2,
    user_feedback_bonus: 0.4,
    first_run_bonus: 0.1,
    milestone_bonus: 0.15,
  },
  retention: {
    run_memories_days: 90,
    low_importance_days: 30,
    consolidation_threshold: 100,
    consolidation_frequency_days: 7,
  },
  user_extraction: { model: 'gpt-4o-mini', temperature: 0.3, max_tokens: 1000, confidence_threshold: 0.7 },
  baseline: {
    enabled: true,
    min_samples: 5,
    zscore_threshold: 2.0,
    zscore_warning: 2.5,
    zscore_critical: 4.0,
    step_deviation_threshold: 50,
    retry_deviation_threshold: 100,
    duration_spike_factor: 2.0,
  },
  error_learning: { enabled: true, min_occurrences: 3, min_success_rate: 0.5, min_attempts_for_evaluation: 5 },
  plugin_performance: {
    enabled: true,
    min_executions_agent: 10,
    min_executions_userwide: 20,
    success_drop_factor: 0.7,
    duration_spike_factor: 2.0,
    duration_critical_factor: 3.0,
    error_rate_threshold: 0.1,
  },
  pattern_learning: { enabled: true, min_executions: 10, min_success_rate: 0.7 },
  intent_examples: { enabled: true, default_limit: 3, max_limit: 10 },
});

export interface MemoryConfigFieldSpec {
  /** Row key in system_settings_config. */
  key: string;
  section: MemoryConfigSection;
  field: string;
  kind: MemoryFieldKind;
  category: 'memory' | 'insights';
  /** Used only when the row does not exist yet and is inserted. */
  description: string;
  /** Shown in the page's "you are about to change" confirmation. */
  label: string;
}

const MEMORY_SECTIONS: ReadonlySet<MemoryConfigSection> = new Set<MemoryConfigSection>([
  'global',
  'injection',
  'summarization',
  'embedding',
  'importance',
  'retention',
  'user_extraction',
]);

const SECTION_LABELS: Record<MemoryConfigSection, string> = {
  global: 'Global',
  injection: 'Injection',
  summarization: 'Summarization',
  embedding: 'Embedding',
  importance: 'Importance',
  retention: 'Retention',
  user_extraction: 'User extraction',
  baseline: 'Baseline',
  error_learning: 'Error learning',
  plugin_performance: 'Plugin performance',
  pattern_learning: 'Pattern learning',
  intent_examples: 'Intent examples',
};

/** Labels that must match the page's own wording rather than the field name. */
const LABEL_OVERRIDES: Record<string, string> = {
  memory_global_enabled: 'Enable Memory System (all users)',
  memory_global_debug_mode: 'Debug Mode',
  memory_summarization_async: 'Summarization › Async Mode',
};

// [section, field, kind, description]. The key is `${prefix}${section}_${field}`
// with prefix `memory_` or `insights_`; the test file pins the resulting list.
const FIELD_ROWS: ReadonlyArray<[MemoryConfigSection, string, MemoryFieldKind, string]> = [
  ['global', 'enabled', 'boolean', 'Enable/disable entire memory system'],
  ['global', 'debug_mode', 'boolean', 'Verbose logging for memory operations'],

  ['injection', 'max_tokens', 'number', 'Maximum tokens to inject from memory'],
  ['injection', 'min_recent_runs', 'number', 'Minimum recent runs to include'],
  ['injection', 'max_recent_runs', 'number', 'Maximum recent runs to include'],
  ['injection', 'semantic_search_limit', 'number', 'Number of semantic search results'],
  ['injection', 'semantic_threshold', 'number', 'Minimum similarity score (0.0-1.0)'],

  ['summarization', 'model', 'model', 'Model to use for summarization'],
  ['summarization', 'temperature', 'number', 'Model temperature (0.0-2.0)'],
  ['summarization', 'max_tokens', 'number', 'Maximum tokens for summary'],
  ['summarization', 'async', 'boolean', 'Run summarization without blocking the agent response'],
  ['summarization', 'input_truncate_chars', 'number', 'Maximum characters of input to include in summarization'],
  ['summarization', 'output_truncate_chars', 'number', 'Maximum characters of output to include in summarization'],
  ['summarization', 'recent_history_count', 'number', 'Number of recent runs to include in history'],
  ['summarization', 'recent_history_summary_chars', 'number', 'Maximum characters of each historical summary'],

  ['embedding', 'model', 'model', 'Embedding model to use'],
  ['embedding', 'batch_size', 'number', 'Number of items to embed in one batch'],
  ['embedding', 'dimensions', 'number', 'Embedding vector dimensions'],

  ['importance', 'base_score', 'number', 'Base importance score (0.0-1.0)'],
  ['importance', 'error_bonus', 'number', 'Bonus for error-related memories (0.0-1.0)'],
  ['importance', 'pattern_bonus', 'number', 'Bonus for pattern-related memories (0.0-1.0)'],
  ['importance', 'user_feedback_bonus', 'number', 'Bonus for user feedback (0.0-1.0)'],
  ['importance', 'first_run_bonus', 'number', 'Bonus for first-time patterns (0.0-1.0)'],
  ['importance', 'milestone_bonus', 'number', 'Bonus for milestone achievements (0.0-1.0)'],

  ['retention', 'run_memories_days', 'number', 'Days to retain run memories'],
  ['retention', 'low_importance_days', 'number', 'Days to retain low-importance memories'],
  ['retention', 'consolidation_threshold', 'number', 'Number of memories before consolidation'],
  ['retention', 'consolidation_frequency_days', 'number', 'How often to run consolidation'],

  ['user_extraction', 'model', 'model', 'Model for user memory extraction'],
  ['user_extraction', 'temperature', 'number', 'Temperature for extraction'],
  ['user_extraction', 'max_tokens', 'number', 'Maximum tokens for extraction'],
  ['user_extraction', 'confidence_threshold', 'number', 'Minimum confidence to store memory'],

  ['baseline', 'enabled', 'boolean', 'Enable baseline & anomaly detection'],
  ['baseline', 'min_samples', 'number', 'Minimum samples before detection'],
  ['baseline', 'zscore_threshold', 'number', 'Z-score threshold for anomaly'],
  ['baseline', 'zscore_warning', 'number', 'Z-score for warning severity'],
  ['baseline', 'zscore_critical', 'number', 'Z-score for critical severity'],
  ['baseline', 'step_deviation_threshold', 'number', 'Step count deviation percent'],
  ['baseline', 'retry_deviation_threshold', 'number', 'Retry count deviation percent'],
  ['baseline', 'duration_spike_factor', 'number', 'Duration spike detection factor'],

  ['error_learning', 'enabled', 'boolean', 'Enable error pattern learning'],
  ['error_learning', 'min_occurrences', 'number', 'Min occurrences before suggesting fix'],
  ['error_learning', 'min_success_rate', 'number', 'Min success rate to keep auto-fix'],
  ['error_learning', 'min_attempts_for_evaluation', 'number', 'Min attempts before evaluating'],

  ['plugin_performance', 'enabled', 'boolean', 'Enable plugin performance tracking'],
  ['plugin_performance', 'min_executions_agent', 'number', 'Min executions per agent'],
  ['plugin_performance', 'min_executions_userwide', 'number', 'Min executions user-wide'],
  ['plugin_performance', 'success_drop_factor', 'number', 'Success rate drop detection'],
  ['plugin_performance', 'duration_spike_factor', 'number', 'Duration spike factor'],
  ['plugin_performance', 'duration_critical_factor', 'number', 'Critical duration spike factor'],
  ['plugin_performance', 'error_rate_threshold', 'number', 'Error rate alert threshold'],

  ['pattern_learning', 'enabled', 'boolean', 'Enable pattern learning'],
  ['pattern_learning', 'min_executions', 'number', 'Min executions for pattern'],
  ['pattern_learning', 'min_success_rate', 'number', 'Min success rate for pattern'],

  ['intent_examples', 'enabled', 'boolean', 'Enable V6 intent examples'],
  ['intent_examples', 'default_limit', 'number', 'Default examples to fetch'],
  ['intent_examples', 'max_limit', 'number', 'Max examples allowed'],
];

function humanize(field: string): string {
  return field.replace(/_/g, ' ');
}

export const MEMORY_CONFIG_FIELDS: ReadonlyArray<MemoryConfigFieldSpec> = FIELD_ROWS.map(
  ([section, field, kind, description]) => {
    const isMemory = MEMORY_SECTIONS.has(section);
    const key = `${isMemory ? 'memory' : 'insights'}_${section}_${field}`;
    return {
      key,
      section,
      field,
      kind,
      category: isMemory ? 'memory' : 'insights',
      description,
      label: LABEL_OVERRIDES[key] ?? `${SECTION_LABELS[section]} › ${humanize(field)}`,
    };
  }
);

export const MEMORY_CONFIG_KEYS: ReadonlyArray<string> = MEMORY_CONFIG_FIELDS.map((f) => f.key);

const FIELD_BY_KEY: ReadonlyMap<string, MemoryConfigFieldSpec> = new Map(
  MEMORY_CONFIG_FIELDS.map((f) => [f.key, f])
);

// ─── Reading ────────────────────────────────────────────────────────────────

/**
 * Unwrap one stored value. A jsonb string is JSON-parsed once if it can be
 * ("true" → true, "0.7" → 0.7, "\"gpt-4o-mini\"" → "gpt-4o-mini"); anything
 * else is returned as it came.
 */
function unwrap(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * The typed value of one stored row, or `undefined` when it cannot be read as
 * its kind. `undefined` is deliberate: the caller keeps the default AND reports
 * the key, rather than silently turning an unreadable flag into `false`.
 */
export function parseStoredValue(kind: MemoryFieldKind, raw: unknown): MemoryConfigValue | undefined {
  // Flags are read EXACTLY as the runtime reads them (MemoryConfigService:
  // `value === 'true' || value === true`), with no unwrapping — otherwise a
  // double-encoded "\"true\"" would show "on" while memory is off for everyone.
  if (kind === 'boolean') {
    if (raw === true || raw === 'true') return true;
    if (raw === false || raw === 'false') return false;
    return undefined;
  }
  const v = unwrap(raw);
  switch (kind) {
    case 'number': {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
      return Number.isFinite(n) ? n : undefined;
    }
    case 'model':
      return typeof v === 'string' && v.trim() !== '' ? v : undefined;
  }
}

function cloneDefaults(): MemoryConfig {
  return JSON.parse(JSON.stringify(MEMORY_CONFIG_DEFAULTS)) as MemoryConfig;
}

function setField(config: MemoryConfig, spec: MemoryConfigFieldSpec, value: MemoryConfigValue): void {
  (config[spec.section] as unknown as Record<string, MemoryConfigValue>)[spec.field] = value;
}

export function getField(config: MemoryConfig, spec: MemoryConfigFieldSpec): MemoryConfigValue {
  return (config[spec.section] as unknown as Record<string, MemoryConfigValue>)[spec.field];
}

export interface BuiltMemoryConfig {
  config: MemoryConfig;
  /** Keys present in the table whose value could not be read as its kind. */
  unreadableKeys: string[];
}

/** Defaults, overridden by every row that maps to a field. Other rows are ignored. */
export function buildMemoryConfig(rows: ReadonlyArray<{ key: string; value: unknown }>): BuiltMemoryConfig {
  const config = cloneDefaults();
  const unreadableKeys: string[] = [];
  for (const row of rows) {
    const spec = FIELD_BY_KEY.get(row.key);
    if (!spec) continue;
    const value = parseStoredValue(spec.kind, row.value);
    if (value === undefined) {
      unreadableKeys.push(row.key);
      // A flag row the runtime cannot read as 'true' is OFF at runtime, so the
      // page shows it off. Other kinds keep the default (and are reported).
      if (spec.kind === 'boolean') setField(config, spec, false);
      continue;
    }
    setField(config, spec, value);
  }
  return { config, unreadableKeys };
}

// ─── Writing ────────────────────────────────────────────────────────────────

/** The stored form, identical to what the PUT wrote before this change. */
export function serializeValue(kind: MemoryFieldKind, value: MemoryConfigValue): string {
  return kind === 'model' ? JSON.stringify(value) : String(value);
}

const KIND_SCHEMA: Record<MemoryFieldKind, z.ZodTypeAny> = {
  boolean: z.boolean(),
  number: z.number().finite().min(0),
  model: z.string().trim().min(1).max(200),
};

/**
 * PUT body: `{ changes: { <section>: { <field>: value } } }` — only the fields
 * the admin changed. Every level is `.strict()`, so a field this map does not
 * know is refused (400) rather than silently dropped, and the old
 * save-everything body `{ config: … }` is refused too.
 */
export const memoryConfigPutSchema = z
  .object({
    changes: z
      .object(
        Object.fromEntries(
          (Object.keys(SECTION_LABELS) as MemoryConfigSection[]).map((section) => [
            section,
            z
              .object(
                Object.fromEntries(
                  MEMORY_CONFIG_FIELDS.filter((f) => f.section === section).map((f) => [
                    f.field,
                    KIND_SCHEMA[f.kind].optional(),
                  ])
                )
              )
              .strict()
              .optional(),
          ])
        )
      )
      .strict(),
  })
  .strict();

export interface RequestedChange {
  spec: MemoryConfigFieldSpec;
  value: MemoryConfigValue;
}

/** Flatten a validated `changes` object to one entry per field, in map order. */
export function flattenChanges(changes: Record<string, Record<string, unknown> | undefined>): RequestedChange[] {
  const out: RequestedChange[] = [];
  for (const spec of MEMORY_CONFIG_FIELDS) {
    const section = changes[spec.section];
    if (!section || !(spec.field in section)) continue;
    const value = section[spec.field];
    if (value === undefined) continue;
    out.push({ spec, value: value as MemoryConfigValue });
  }
  return out;
}

// ─── Page helpers ───────────────────────────────────────────────────────────

export interface MemoryConfigChange {
  spec: MemoryConfigFieldSpec;
  from: MemoryConfigValue;
  to: MemoryConfigValue;
}

/** Fields whose value in `after` differs from `before` (the last load). */
export function diffMemoryConfig(before: MemoryConfig, after: MemoryConfig): MemoryConfigChange[] {
  const out: MemoryConfigChange[] = [];
  for (const spec of MEMORY_CONFIG_FIELDS) {
    const from = getField(before, spec);
    const to = getField(after, spec);
    if (!Object.is(from, to)) out.push({ spec, from, to });
  }
  return out;
}

/** The PUT body for a list of changes. */
export function changesToBody(changes: ReadonlyArray<MemoryConfigChange>): {
  changes: Partial<Record<MemoryConfigSection, Record<string, MemoryConfigValue>>>;
} {
  const body: Partial<Record<MemoryConfigSection, Record<string, MemoryConfigValue>>> = {};
  for (const { spec, to } of changes) {
    (body[spec.section] ??= {})[spec.field] = to;
  }
  return { changes: body };
}

/** "on"/"off" for flags, the value otherwise. */
export function formatValue(value: MemoryConfigValue): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  return String(value);
}

// lib/agentkit/agentkitLimits.ts
//
// AgentKit's safety limits, read from system_settings_config.
//
// Why this exists (2026-12-13): /admin/orchestration-config writes these
// limits as `agentkit_<name>`, but runAgentKit read the older bare names
// (`loop_detection_window`, …, category `agentkit_protection`). So a value
// saved on the page never reached an agent. The reader now asks for the
// page's key first, then the older key, then the in-code default — so a
// database that still holds only the older rows behaves exactly as before.

import type { SupabaseClient } from '@supabase/supabase-js';
import { SystemConfigService } from '@/lib/services/SystemConfigService';
import { numberOrDefault } from '@/lib/utils/numberOrDefault';

export interface AgentkitLimit {
  /** The key the admin page writes (`ORCHESTRATION_CONFIG_FIELDS`). Wins when present. */
  key: string;
  /** The key runAgentKit read before. Used only when the page's key is absent. */
  legacyKey: string;
  /** Used when neither row holds a number. */
  fallback: number;
}

export const AGENTKIT_LIMITS = {
  loopDetectionWindow: { key: 'agentkit_loop_detection_window', legacyKey: 'loop_detection_window', fallback: 3 },
  maxSameToolRepeats: { key: 'agentkit_max_same_tool_repeats', legacyKey: 'max_same_tool_repeats', fallback: 3 },
  maxTokensPerIteration: { key: 'agentkit_max_tokens_per_iteration', legacyKey: 'max_tokens_per_iteration', fallback: 50000 },
  maxTotalExecutionTokens: { key: 'agentkit_max_total_execution_tokens', legacyKey: 'max_total_execution_tokens', fallback: 200000 },
  maxToolResponseChars: { key: 'agentkit_max_tool_response_chars', legacyKey: 'max_tool_response_chars', fallback: 8000 },
} as const satisfies Record<string, AgentkitLimit>;

/**
 * The limit's value: the page's key, else the older key, else the default.
 * A stored value that is not a number (getNumber gives NaN) counts as absent.
 * Both reads go through SystemConfigService's cache.
 */
export async function readAgentkitLimit(supabase: SupabaseClient, limit: AgentkitLimit): Promise<number> {
  const legacy = numberOrDefault(
    await SystemConfigService.getNumber(supabase, limit.legacyKey, limit.fallback),
    limit.fallback
  );
  return numberOrDefault(await SystemConfigService.getNumber(supabase, limit.key, legacy), legacy);
}

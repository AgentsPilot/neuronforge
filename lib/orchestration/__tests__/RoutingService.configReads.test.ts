/**
 * RoutingService reads the routing strategy weights and the tier thresholds
 * from system_settings_config. A stored 0 must be used (it used to become the
 * default via `aisWeight || 0.6`); a missing or unparseable value keeps the
 * default.
 *
 * Rows are given in the stored shapes seen on staging: numbers as jsonb
 * strings ("3.0"), the strategy as a JSON-text string.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: {} }));
jest.mock('@/lib/ai/providers/anthropicProvider', () => ({
  ANTHROPIC_MODELS: { CLAUDE_45_HAIKU: 'haiku-test', CLAUDE_46_SONNET: 'sonnet-test' },
}));

import { RoutingService } from '@/lib/orchestration/RoutingService';

/** Only system_settings_config has rows; ais_system_config is empty. */
function fakeSupabase(rows: Record<string, unknown>): SupabaseClient {
  const result = (table: string, keys: string[]) =>
    Promise.resolve({
      data:
        table === 'system_settings_config'
          ? Object.entries(rows)
              .filter(([key]) => keys.includes(key))
              .map(([key, value]) => ({ key, value }))
          : [],
      error: null,
    });
  return {
    from: jest.fn((table: string) => ({
      select: jest.fn(() => ({
        in: jest.fn((_column: string, keys: string[]) => result(table, keys)),
        eq: jest.fn((_column: string, key: string) => result(table, [key])),
      })),
    })),
  } as unknown as SupabaseClient;
}

const STRATEGY = 'orchestration_routing_strategy_balanced';

// loadComplexityConfig is private; the test reads the strategy it loaded, which
// is what route() multiplies by. `any` because the members are private.
async function strategyFrom(rows: Record<string, unknown>) {
  const service = new RoutingService(fakeSupabase(rows));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- private member under test
  await (service as any).loadComplexityConfig();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- private member under test
  return (service as any).complexityConfig.routingStrategy as { aisWeight: number; stepWeight: number };
}

describe('RoutingService routing strategy weights', () => {
  it('keeps an AIS weight of 0', async () => {
    expect(await strategyFrom({ [STRATEGY]: '{"aisWeight":0,"stepWeight":1}' })).toEqual({
      aisWeight: 0,
      stepWeight: 1,
    });
  });

  it('keeps a step weight of 0', async () => {
    expect(await strategyFrom({ [STRATEGY]: '{"aisWeight":1,"stepWeight":0}' })).toEqual({
      aisWeight: 1,
      stepWeight: 0,
    });
  });

  it('uses the defaults when the row is missing', async () => {
    expect(await strategyFrom({})).toEqual({ aisWeight: 0.6, stepWeight: 0.4 });
  });

  it('uses the default for a weight that is missing or not a number', async () => {
    expect(await strategyFrom({ [STRATEGY]: '{"aisWeight":"x"}' })).toEqual({ aisWeight: 0.6, stepWeight: 0.4 });
  });

  it('uses the defaults when the row is not JSON', async () => {
    expect(await strategyFrom({ [STRATEGY]: 'not json' })).toEqual({ aisWeight: 0.6, stepWeight: 0.4 });
  });
});

describe('RoutingService tier thresholds', () => {
  const FAST = 'orchestration_routing_fast_tier_max_score';
  const BALANCED = 'orchestration_routing_balanced_tier_max_score';

  async function thresholdsFrom(rows: Record<string, unknown>) {
    const service = new RoutingService(fakeSupabase(rows));
    await service.getTierFromAIS(5); // loads the thresholds
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- private member under test
    return (service as any).tierThresholds as { fast: number; balanced: number };
  }

  it('keeps a stored 0 (jsonb number and jsonb string)', async () => {
    expect(await thresholdsFrom({ [FAST]: 0, [BALANCED]: '0' })).toEqual({ fast: 0, balanced: 0 });
  });

  it('a fast threshold of 0 means no score is fast', async () => {
    const service = new RoutingService(fakeSupabase({ [FAST]: 0, [BALANCED]: '6.5' }));
    expect(await service.getTierFromAIS(0)).toBe('balanced');
  });

  it('uses the defaults when the rows are missing', async () => {
    expect(await thresholdsFrom({})).toEqual({ fast: 3.0, balanced: 6.5 });
  });

  it('uses the default when a stored value cannot be read as a number', async () => {
    expect(await thresholdsFrom({ [FAST]: 'abc', [BALANCED]: '' })).toEqual({ fast: 3.0, balanced: 6.5 });
  });
});

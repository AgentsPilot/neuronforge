/**
 * PilotConfigService reads pilot_* from system_settings_config.
 *
 * - pilot_max_execution_time_ms: a stored 0 is used (WorkflowPilot applies the
 *   timeout only when > 0, so 0 means no limit). It used to become the default
 *   via `parseInt(v) || 300000`.
 * - pilot_max_parallel_steps: below 1 keeps the default, deliberately —
 *   ParallelExecutor.chunkArray would never advance with a chunk size of 0.
 * - Missing or unparseable → default for both.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { PilotConfigService } from '@/lib/pilot/PilotConfigService';

function fakeSupabase(rows: Record<string, unknown>): SupabaseClient {
  return {
    from: jest.fn(() => ({
      select: jest.fn(() => ({
        in: jest.fn((_column: string, keys: string[]) =>
          Promise.resolve({
            data: Object.entries(rows)
              .filter(([key]) => keys.includes(key))
              .map(([key, value]) => ({ key, value })),
            error: null,
          })
        ),
      })),
    })),
  } as unknown as SupabaseClient;
}

const load = (rows: Record<string, unknown>) => PilotConfigService.loadPilotConfig(fakeSupabase(rows));

describe('PilotConfigService config reads', () => {
  beforeEach(() => PilotConfigService.clearCache());

  it('keeps a stored execution time of 0 (jsonb string and jsonb number)', async () => {
    expect((await load({ pilot_max_execution_time_ms: '0' })).defaultTimeout).toBe(0);
    PilotConfigService.clearCache();
    expect((await load({ pilot_max_execution_time_ms: 0 })).defaultTimeout).toBe(0);
  });

  it('reads ordinary stored values', async () => {
    const config = await load({ pilot_max_execution_time_ms: '60000', pilot_max_parallel_steps: '5' });
    expect(config).toMatchObject({ defaultTimeout: 60000, maxParallelSteps: 5 });
  });

  it('uses the defaults when the rows are missing', async () => {
    expect(await load({})).toMatchObject({ defaultTimeout: 300000, maxParallelSteps: 3 });
  });

  it('uses the defaults when a stored value cannot be read as a number', async () => {
    const config = await load({ pilot_max_execution_time_ms: 'abc', pilot_max_parallel_steps: '' });
    expect(config).toMatchObject({ defaultTimeout: 300000, maxParallelSteps: 3 });
  });

  it('keeps the default for parallel steps below 1, which cannot run', async () => {
    expect((await load({ pilot_max_parallel_steps: '0' })).maxParallelSteps).toBe(3);
    PilotConfigService.clearCache();
    expect((await load({ pilot_max_parallel_steps: -2 })).maxParallelSteps).toBe(3);
  });
});

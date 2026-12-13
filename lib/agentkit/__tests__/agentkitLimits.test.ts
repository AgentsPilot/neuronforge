/**
 * AgentKit's safety limits: the admin page writes `agentkit_<name>`, older
 * databases hold the bare `<name>` (category agentkit_protection). The reader
 * uses the page's key, else the older key, else the default.
 *
 * Runs through the real SystemConfigService against a mocked Supabase seam.
 * Rows use the stored shapes seen on staging: page keys as jsonb strings
 * ("3"), older keys as jsonb numbers (3).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { SystemConfigService } from '@/lib/services/SystemConfigService';
import { AGENTKIT_LIMITS, readAgentkitLimit } from '@/lib/agentkit/agentkitLimits';
import { ORCHESTRATION_CONFIG_KEYS } from '@/lib/admin/orchestrationConfig/mapping';

/** `failing` keys answer with a read error, as a dropped connection would. */
function fakeSupabase(rows: Record<string, unknown>, failing: string[] = []): SupabaseClient {
  return {
    from: jest.fn(() => ({
      select: jest.fn(() => ({
        eq: jest.fn((_column: string, key: string) => ({
          maybeSingle: jest.fn(() =>
            Promise.resolve(
              failing.includes(key)
                ? { data: null, error: { message: 'connection reset' } }
                : { data: key in rows ? { value: rows[key] } : null, error: null }
            )
          ),
        })),
      })),
    })),
  } as unknown as SupabaseClient;
}

const WINDOW = AGENTKIT_LIMITS.loopDetectionWindow;

describe('readAgentkitLimit', () => {
  beforeEach(() => SystemConfigService.clearCache());

  it('uses the page key when it is present, over the older key', async () => {
    const supabase = fakeSupabase({ agentkit_loop_detection_window: '5', loop_detection_window: 3 });
    await expect(readAgentkitLimit(supabase, WINDOW)).resolves.toBe(5);
  });

  it('keeps a stored 0 on the page key', async () => {
    const supabase = fakeSupabase({ agentkit_loop_detection_window: '0', loop_detection_window: 3 });
    await expect(readAgentkitLimit(supabase, WINDOW)).resolves.toBe(0);
  });

  it('falls back to the older key when the page key is absent (no change for such databases)', async () => {
    const supabase = fakeSupabase({ loop_detection_window: 7 });
    await expect(readAgentkitLimit(supabase, WINDOW)).resolves.toBe(7);
  });

  it('falls back to the older key when reading the page key fails', async () => {
    const supabase = fakeSupabase({ agentkit_loop_detection_window: '5', loop_detection_window: 7 }, [
      'agentkit_loop_detection_window',
    ]);
    await expect(readAgentkitLimit(supabase, WINDOW)).resolves.toBe(7);
  });

  it('uses the default when neither row exists', async () => {
    await expect(readAgentkitLimit(fakeSupabase({}), WINDOW)).resolves.toBe(3);
  });

  it('treats an unparseable row as absent', async () => {
    const supabase = fakeSupabase({ agentkit_loop_detection_window: 'abc', loop_detection_window: 'x' });
    await expect(readAgentkitLimit(supabase, WINDOW)).resolves.toBe(3);
  });

  it('reads each of the five limits under its page key', async () => {
    const rows = {
      agentkit_loop_detection_window: '4',
      agentkit_max_same_tool_repeats: '5',
      agentkit_max_tokens_per_iteration: '60000',
      agentkit_max_total_execution_tokens: '250000',
      agentkit_max_tool_response_chars: '9000',
    };
    const supabase = fakeSupabase(rows);
    const read = async (l: (typeof AGENTKIT_LIMITS)[keyof typeof AGENTKIT_LIMITS]) => readAgentkitLimit(supabase, l);
    await expect(read(AGENTKIT_LIMITS.loopDetectionWindow)).resolves.toBe(4);
    await expect(read(AGENTKIT_LIMITS.maxSameToolRepeats)).resolves.toBe(5);
    await expect(read(AGENTKIT_LIMITS.maxTokensPerIteration)).resolves.toBe(60000);
    await expect(read(AGENTKIT_LIMITS.maxTotalExecutionTokens)).resolves.toBe(250000);
    await expect(read(AGENTKIT_LIMITS.maxToolResponseChars)).resolves.toBe(9000);
  });

  it('every page key is one the admin page writes', () => {
    for (const limit of Object.values(AGENTKIT_LIMITS)) {
      expect([limit.key, ORCHESTRATION_CONFIG_KEYS.includes(limit.key)]).toEqual([limit.key, true]);
    }
  });
});

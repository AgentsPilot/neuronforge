/**
 * A gathered array counts its items, on the path a real run takes.
 *
 * The bug this pins (ClickUp 1gaepaw0j74, 1gaepaw1dcz): the refund agent's
 * history read "I did a round: found 0, handled 1." every day. The find step
 * returned 0 requests and the scatter-gather returned an empty array. Before
 * the builder ever saw it, `sanitizeOutputForStorage` walked that array's
 * indexes as field names and stored `{}`, which the builder counted as one
 * "generic object". The owner saw work that never happened.
 *
 * So these tests run the sanitizer AND the builder together, exactly as
 * `StateManager.completeExecution` does. Testing the builder alone with a raw
 * array passed while the live path stayed broken (SA review, 2026-12-13).
 */

import { ExecutionResultsBuilder } from '@/lib/pilot/ExecutionResultsBuilder';
import { sanitizeOutputForStorage } from '@/lib/pilot/sanitizeOutputForStorage';
import type { ExecutionContext } from '@/lib/pilot/ExecutionContext';

function contextWith(steps: Array<{ stepId: string; plugin: string; action: string }>): ExecutionContext {
  // Only the members `build` reads; a full ExecutionContext needs an agent, a user and a run.
  return {
    getExecutionTrace: () => ({
      stepExecutions: steps.map((s) => ({ ...s, metadata: { success: true } })),
    }),
    totalExecutionTime: 0,
    completedSteps: [],
    totalTokensUsed: 0,
  } as unknown as ExecutionContext;
}

const SCATTER = [{ stepId: 'step2', plugin: 'system', action: 'scatter_gather' }];

/** What `StateManager.completeExecution` does: sanitize, then build. */
function runAsStored(steps: typeof SCATTER, finalOutput: Record<string, unknown>) {
  return ExecutionResultsBuilder.build(contextWith(steps), sanitizeOutputForStorage(finalOutput));
}

const countOf = (results: ReturnType<typeof ExecutionResultsBuilder.build>, stepId: string) =>
  results.items.find((i) => i.stepId === stepId)?.itemCount;

describe('a scatter-gather is counted by what it gathered', () => {
  it('an empty gather handled 0, not 1', () => {
    expect(countOf(runAsStored(SCATTER, { step2: [] }), 'step2')).toBe(0);
  });

  it('a gather over three items handled 3', () => {
    expect(countOf(runAsStored(SCATTER, { step2: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }), 'step2')).toBe(3);
  });

  it('a plain object step is still one item', () => {
    const steps = [{ stepId: 'step1', plugin: 'x', action: 'get_thing' }];
    expect(countOf(runAsStored(steps, { step1: { name: 'n' } }), 'step1')).toBe(1);
  });
});

describe('the stored output keeps no client values', () => {
  it('a top-level array of objects keeps field names only', () => {
    const stored = sanitizeOutputForStorage({ step2: [{ email: 'client@example.com', amount: 140 }] });

    expect(stored.step2).toEqual({ type: 'array', count: 1, sample_keys: ['email', 'amount'] });
    expect(JSON.stringify(stored)).not.toContain('client@example.com');
  });

  it('a top-level array of plain values stores none of them', () => {
    const stored = sanitizeOutputForStorage({ step2: ['client@example.com', 'other@example.com'] });

    expect(stored.step2).toEqual({ type: 'array', count: 2, sample_keys: [] });
    expect(JSON.stringify(stored)).not.toContain('@example.com');
  });

  it('a nested array is summarised as before', () => {
    const stored = sanitizeOutputForStorage({ step1: { emails: [{ id: 'x' }], total: 1 } });

    expect(stored.step1).toEqual({
      emails: { count: 1, type: 'array', sample_keys: ['id'] },
      total: 1,
    });
  });
});

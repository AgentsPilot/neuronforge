/**
 * TokenBudgetManager reads its budget limits and per-intent token budgets from
 * system_settings_config. A stored 0 must be used; a missing or unparseable
 * value keeps the default.
 *
 * Before the fix `config[k] || '4000'` kept a 0 stored as the string "0" but
 * replaced a jsonb number 0, and passed "abc" through as NaN.
 *
 * (The older TokenBudgetManager.test.ts is quarantined; this file only covers
 * the config reads.)
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { TokenBudgetManager } from '@/lib/orchestration/TokenBudgetManager';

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

// The loaders are private; `any` because the members are private.
/* eslint-disable @typescript-eslint/no-explicit-any -- private members under test */
const constraintsFrom = (rows: Record<string, unknown>) =>
  (new TokenBudgetManager(fakeSupabase(rows)) as any).loadBudgetConstraints();
const intentBudgetsFrom = (rows: Record<string, unknown>): Promise<Map<string, number>> =>
  (new TokenBudgetManager(fakeSupabase(rows)) as any).loadIntentBudgets();
/* eslint-enable @typescript-eslint/no-explicit-any */

describe('TokenBudgetManager budget constraints', () => {
  it('keeps a stored 0 given as a jsonb number', async () => {
    await expect(
      constraintsFrom({
        orchestration_max_tokens_per_step: 0,
        orchestration_max_tokens_per_workflow: 0,
        orchestration_budget_overage_threshold: 0,
        token_budget_critical_step_multiplier: 0,
      })
    ).resolves.toMatchObject({
      maxTokensPerStep: 0,
      maxTokensPerWorkflow: 0,
      overageThreshold: 0,
      criticalStepMultiplier: 0,
    });
  });

  it('keeps a stored 0 given as a jsonb string (the staging shape)', async () => {
    await expect(
      constraintsFrom({ orchestration_max_tokens_per_step: '0', orchestration_budget_overage_threshold: '0' })
    ).resolves.toMatchObject({ maxTokensPerStep: 0, overageThreshold: 0 });
  });

  it('uses the defaults when the rows are missing', async () => {
    await expect(constraintsFrom({})).resolves.toEqual({
      maxTokensPerStep: 4000,
      maxTokensPerWorkflow: 20000,
      allowOverage: false,
      overageThreshold: 1.2,
      criticalStepMultiplier: 1.5,
    });
  });

  it('uses the defaults when a stored value cannot be read as a number', async () => {
    await expect(
      constraintsFrom({
        orchestration_max_tokens_per_step: 'abc',
        orchestration_max_tokens_per_workflow: '',
        orchestration_budget_overage_threshold: 'x',
        token_budget_critical_step_multiplier: null,
      })
    ).resolves.toMatchObject({
      maxTokensPerStep: 4000,
      maxTokensPerWorkflow: 20000,
      overageThreshold: 1.2,
      criticalStepMultiplier: 1.5,
    });
  });
});

describe('TokenBudgetManager intent budgets', () => {
  it('keeps a stored 0', async () => {
    const budgets = await intentBudgetsFrom({
      orchestration_token_budget_send: '0',
      orchestration_token_budget_filter: 0,
    });
    expect(budgets.get('send')).toBe(0);
    expect(budgets.get('filter')).toBe(0);
  });

  // Runtime defaults (getDefaultIntentBudgets), not the admin page's display defaults.
  it('uses the default for a missing intent', async () => {
    const budgets = await intentBudgetsFrom({});
    expect(budgets.get('extract')).toBe(800);
    expect(budgets.get('enrich')).toBe(1000);
    expect(budgets.size).toBe(10);
  });

  it('uses the default when a stored value cannot be read as a number', async () => {
    const budgets = await intentBudgetsFrom({ orchestration_token_budget_generate: 'lots' });
    expect(budgets.get('generate')).toBe(2500);
  });
});

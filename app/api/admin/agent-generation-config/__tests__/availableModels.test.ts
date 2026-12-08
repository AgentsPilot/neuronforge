/**
 * GET /api/admin/agent-generation-config must not offer a retired Claude model.
 *
 * The three phase Model selects on /admin/agent-generation-config list
 * `available_models`, which the route reads from `ai_model_pricing` rows with
 * `retired_date IS NULL`. That table keeps retired Claude rows with the date
 * unset (so past calls can still be costed), but a retired id answers 404 on
 * every call — offering one lets an admin save a dead model into live V6
 * generation settings. For Anthropic the route therefore keeps only the rows
 * whose `model_name` is in `ANTHROPIC_MODELS`, the provider's callable list.
 * Every other provider is served unchanged.
 *
 * Kept out of `app/api/admin/__tests__/adminGate.writes.test.ts` on purpose:
 * that file proves the gate only and is used unchanged as a regression oracle.
 *
 * @see docs/workplans/RETIRED_CLAUDE_MODELS_WORKPLAN.md — QA Bug 1, S2-7 (R-2 pattern)
 */

jest.mock('@/lib/admin/requireAdminRoute', () => ({
  requireAdmin: jest.fn(async () => ({ user: { id: '11111111-1111-4111-8111-111111111111' } })),
}));

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

/** The anthropic rows production served before the fix (TL's read-only
 *  SELECT), plus the three callable ids, plus one row of another provider. */
const mockPricingRows = [
  'claude-3-5-haiku-20241022',
  'claude-3-5-sonnet-20241022',
  'claude-3-haiku-20240307',
  'claude-3-opus-20240229',
  'claude-3-sonnet-20240229',
  'claude-haiku-4-5-20251001',
  'claude-opus-4-1-20250805',
  'claude-opus-4-20250514',
  'claude-opus-4-5-20251101',
  'claude-opus-4-6',
  'claude-sonnet-4-20250514',
  'claude-sonnet-4-5-20250929',
  'claude-sonnet-4-6',
]
  .map((model_name) => ({
    provider: 'anthropic',
    model_name,
    input_cost_per_token: 0.000003,
    output_cost_per_token: 0.000015,
  }))
  .concat({
    provider: 'openai',
    model_name: 'gpt-4o-mini',
    input_cost_per_token: 0.00000015,
    output_cost_per_token: 0.0000006,
  });

/** A PostgREST-ish builder that accepts any chain and resolves to `rows`. */
const mockBuilder = (rows: unknown[]): unknown =>
  new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => void) => resolve({ data: rows, error: null });
        }
        return () => mockBuilder(rows);
      },
    }
  );

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => mockBuilder(table === 'ai_model_pricing' ? mockPricingRows : []),
  }),
}));

import { GET } from '../route';

/** Every family Anthropic has retired, as the requirement lists them, plus the
 *  deprecated Opus 4.5 that this fix also removes (Q5). */
const RETIRED_CLAUDE = /^claude-3-|^claude-sonnet-4-20250514$|^claude-opus-4-20250514$|^claude-opus-4-1-|^claude-sonnet-4-5|^claude-opus-4-5/;

interface ModelRow {
  provider: string;
  model_name: string;
}

async function availableModels(): Promise<ModelRow[]> {
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.success).toBe(true);
  return body.available_models;
}

describe('GET /api/admin/agent-generation-config — available_models', () => {
  it('the fixture holds retired Claude rows, so the filter is what removes them', () => {
    // Guards the fixture: if it ever loses its retired rows, the case below
    // would pass against an unfiltered route.
    expect(mockPricingRows.some((r) => r.provider === 'anthropic' && RETIRED_CLAUDE.test(r.model_name))).toBe(true);
  });

  it('offers the callable Claude models and no retired one', async () => {
    const anthropic = (await availableModels())
      .filter((m) => m.provider === 'anthropic')
      .map((m) => m.model_name);

    expect(anthropic).toEqual(
      expect.arrayContaining(['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5-20251001'])
    );
    expect(anthropic.filter((id) => RETIRED_CLAUDE.test(id))).toEqual([]);
  });

  it('passes every other provider through unchanged', async () => {
    const others = (await availableModels()).filter((m) => m.provider !== 'anthropic');

    expect(others).toEqual(mockPricingRows.filter((r) => r.provider !== 'anthropic'));
  });
});

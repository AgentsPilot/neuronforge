/**
 * GET /api/admin/orchestration-config must not offer a retired Claude model.
 *
 * The tier pickers on /admin/orchestration-config list `availableModels`, which
 * the route builds from the pricing catalogue. Pricing keeps retired Claude ids
 * as history (so past calls can still be costed), but a retired id answers 404
 * on every call — offering one lets an admin save a dead model into live
 * routing config. For Anthropic the route therefore keeps only the priced ids
 * that are also in `ANTHROPIC_MODELS`, the provider's callable list. Every
 * other provider is served unchanged.
 *
 * Kept out of `app/api/admin/__tests__/adminGate.writes.test.ts` on purpose:
 * that file proves the gate only and is used unchanged as a regression oracle.
 *
 * @see docs/workplans/RETIRED_CLAUDE_MODELS_WORKPLAN.md — SA ruling R-2 (S2-6)
 */

import { inCodeTokenPrices } from '@/lib/ai/pricing';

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

/** A PostgREST-ish builder that accepts any chain and resolves to no rows. */
const mockBuilder = (): unknown =>
  new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => void) => resolve({ data: [], error: null });
        }
        return () => mockBuilder();
      },
    }
  );

// The route reads through SystemConfigRepository, whose client is supabaseServer.
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: () => mockBuilder() },
}));

import { GET } from '../route';

/** Every family Anthropic has retired, as the requirement lists them, plus the
 *  deprecated Opus 4.5 that this fix also removes (Q5). */
const RETIRED_CLAUDE = /^claude-3-|^claude-sonnet-4-20250514$|^claude-opus-4-20250514$|^claude-opus-4-1-|^claude-sonnet-4-5|^claude-opus-4-5/;

async function availableModels(): Promise<Record<string, string[]>> {
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.success).toBe(true);
  return body.availableModels;
}

describe('GET /api/admin/orchestration-config — availableModels', () => {
  it('the pricing catalogue still holds retired Claude ids, so the filter is what removes them', () => {
    // If pricing ever drops them, this case goes red and the filter below
    // stops being load-bearing — re-read R-2 before deleting either.
    const priced = Object.keys(inCodeTokenPrices().anthropic ?? {});
    expect(priced.some((id) => RETIRED_CLAUDE.test(id))).toBe(true);
  });

  it('offers the callable Claude models and no retired one', async () => {
    const models = await availableModels();

    expect(models.anthropic).toEqual(
      expect.arrayContaining(['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5-20251001'])
    );
    expect(models.anthropic.filter((id) => RETIRED_CLAUDE.test(id))).toEqual([]);
  });

  it('leaves every other provider exactly as priced', async () => {
    const models = await availableModels();
    const prices = inCodeTokenPrices();

    for (const [provider, priced] of Object.entries(prices)) {
      if (provider === 'anthropic') continue;
      expect(models[provider]).toEqual(Object.keys(priced).sort());
    }
  });
});

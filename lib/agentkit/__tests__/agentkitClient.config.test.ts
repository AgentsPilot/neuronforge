/**
 * agentkitClient reads agentkit_* from system_settings_config.
 * A stored 0 must reach the runtime as 0 (it used to become the default via
 * `parseFloat(v) || 0.1`); a missing or unparseable value keeps the default.
 *
 * Rows are given in the stored shape seen on staging: jsonb strings ("0.1").
 */

const mockIn = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    from: jest.fn(() => ({ select: jest.fn(() => ({ in: mockIn })) })),
  })),
}));

jest.mock('@/lib/ai/providerFactory', () => ({
  ProviderFactory: { getProvider: jest.fn() },
  PROVIDERS: { OPENAI: 'openai' },
}));

type Rows = Record<string, unknown>;

/** A fresh module each time: the config is cached at module level. */
async function loadWith(rows: Rows) {
  mockIn.mockResolvedValue({
    data: Object.entries(rows).map(([key, value]) => ({ key, value })),
    error: null,
  });
  let mod: typeof import('@/lib/agentkit/agentkitClient') | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs a sync require for a fresh module cache
    mod = require('@/lib/agentkit/agentkitClient');
  });
  return mod!.getAgentkitConfig();
}

describe('agentkitClient config reads', () => {
  beforeEach(() => mockIn.mockReset());

  it('keeps a stored temperature of 0 (jsonb string "0")', async () => {
    const config = await loadWith({ agentkit_temperature: '0' });
    expect(config.temperature).toBe(0);
  });

  it('keeps a stored temperature of 0 (jsonb number 0)', async () => {
    const config = await loadWith({ agentkit_temperature: 0 });
    expect(config.temperature).toBe(0);
  });

  it('keeps stored 0 for max iterations and timeout', async () => {
    const config = await loadWith({ agentkit_max_iterations: '0', agentkit_timeout_ms: '0' });
    expect(config.maxIterations).toBe(0);
    expect(config.timeout).toBe(0);
  });

  it('reads ordinary stored values', async () => {
    const config = await loadWith({
      agentkit_temperature: '0.3',
      agentkit_max_iterations: '7',
      agentkit_timeout_ms: '60000',
    });
    expect(config).toMatchObject({ temperature: 0.3, maxIterations: 7, timeout: 60000 });
  });

  it('uses the defaults when the rows are missing', async () => {
    const config = await loadWith({});
    expect(config).toMatchObject({ temperature: 0.1, maxIterations: 10, timeout: 120000 });
  });

  it('uses the defaults when a stored value cannot be read as a number', async () => {
    const config = await loadWith({
      agentkit_temperature: 'abc',
      agentkit_max_iterations: '',
      agentkit_timeout_ms: null,
    });
    expect(config).toMatchObject({ temperature: 0.1, maxIterations: 10, timeout: 120000 });
  });
});

/**
 * The insight hypotheses run is paused unless switched on (Learning Loop
 * Phase A, slice 3; requirement A0-R12 / A0-R13, owner decision OQ-7).
 *
 * Pinned: with `INSIGHT_HYPOTHESES_ENABLED` absent (or off) an authorised run
 * answers 200 `{ success: true, paused: true }`, logs once at info, and reads
 * nothing, asks no model and writes nothing. Auth still runs first, and the
 * switch turned on reaches the work again (the code was kept, not removed).
 *
 * No regex in this file (app/ is scanned by Tailwind).
 */
import { NextRequest } from 'next/server';

const mockFrom = jest.fn();
/** A chain that answers `{ data: [], error: null }` to anything awaited. */
function emptyChain(): unknown {
  return new Proxy(function () {} as unknown as object, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      return () => emptyChain();
    },
    apply() {
      return emptyChain();
    },
  });
}
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (...args: unknown[]) => {
      mockFrom(...args);
      return emptyChain();
    },
  },
}));

const mockRunAiAction = jest.fn();
jest.mock('@/lib/business-os/llm/aiActionAudit', () => ({ runAiAction: (...a: unknown[]) => mockRunAiAction(...a) }));
const mockGenerate = jest.fn();
jest.mock('@/lib/business-os/insight/hypothesis/HypothesisService', () => ({
  generateHypotheses: (...a: unknown[]) => mockGenerate(...a),
}));
const mockRecordRun = jest.fn();
jest.mock('@/lib/repositories/InsightHypothesisRepository', () => ({
  insightHypothesisRepository: { recordRun: (...a: unknown[]) => mockRecordRun(...a) },
}));
jest.mock('@/lib/business-os/llm/callCatalog', () => ({ newBosGroupId: () => 'group-1' }));
const mockWithRecord = jest.fn((_id: string, handler: unknown) => handler);
jest.mock('@/lib/cron/cronRunRecorder', () => ({
  withCronRunRecord: (id: string, handler: unknown) => mockWithRecord(id, handler),
}));

const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => logged.push([level, ...args]);
  logger.child = () => logger;
  return { createLogger: () => logger };
});
jest.mock('@/lib/logger/client', () => ({ clientLogger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const env = process.env as Record<string, string | undefined>;
const saved = {
  NODE_ENV: env.NODE_ENV,
  CRON_SECRET: env.CRON_SECRET,
  VERCEL_ENV: env.VERCEL_ENV,
  INSIGHT_HYPOTHESES_ENABLED: env.INSIGHT_HYPOTHESES_ENABLED,
};

type RouteModule = { GET: (request: NextRequest) => Promise<Response> };
function load(): RouteModule {
  let mod: RouteModule | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded after the env is set
    mod = require('../route') as RouteModule;
  });
  return mod!;
}
const request = (authorization?: string) =>
  new NextRequest('http://localhost/api/cron/insight-hypotheses', {
    headers: authorization ? { authorization } : {},
  });

beforeEach(() => {
  jest.clearAllMocks();
  logged.length = 0;
  env.NODE_ENV = 'production';
  env.VERCEL_ENV = 'production';
  env.CRON_SECRET = 'cron-secret';
  delete env.INSIGHT_HYPOTHESES_ENABLED;
});

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
});

describe('paused (the switch is absent, the production state)', () => {
  it('answers 200 paused, with zero counts and paused set for the run record', async () => {
    const response = await load().GET(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.paused).toBe(true);
    expect(body.data).toEqual({
      asked: 0,
      confirmed: 0,
      rejected: 0,
      skipped: 0,
      failed: 0,
      usersRemaining: 0,
      paused: true,
    });
  });

  it('reads nothing, asks no model and writes nothing', async () => {
    await load().GET(request('Bearer cron-secret'));
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockRunAiAction).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockRecordRun).not.toHaveBeenCalled();
  });

  it('logs the pause once, at info', async () => {
    await load().GET(request('Bearer cron-secret'));
    const pauseLines = logged.filter(
      (entry) => entry[0] === 'info' && String(entry[1]).includes('paused')
    );
    expect(pauseLines).toHaveLength(1);
  });

  it.each([['false'], ['0'], [''], ['yes']])('stays paused for %p', async (value) => {
    env.INSIGHT_HYPOTHESES_ENABLED = value;
    const body = await (await load().GET(request('Bearer cron-secret'))).json();
    expect(body.paused).toBe(true);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('still refuses an unauthorised call first (401, nothing read)', async () => {
    const response = await load().GET(request('Bearer wrong'));
    expect(response.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('switched back on (the code was kept)', () => {
  it('reaches the candidate read again and is not reported paused', async () => {
    env.INSIGHT_HYPOTHESES_ENABLED = 'true';
    const response = await load().GET(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.paused).toBeUndefined();
    expect(mockFrom).toHaveBeenCalled();
  });
});

describe('the run record', () => {
  it("is still wrapped by withCronRunRecord('insight-hypotheses', ...)", () => {
    load();
    expect(mockWithRecord).toHaveBeenCalledWith('insight-hypotheses', expect.any(Function));
  });
});

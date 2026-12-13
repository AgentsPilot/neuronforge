/**
 * GET /api/cron/issue-reports (issue reporting slice 1.3c; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §12, §18.5 C-1 to C-3;
 * SA RC-11): fail-closed CRON_SECRET (also on a deployment, where the local
 * development bypass can never apply), the counts in the response, a fixed
 * 500, the exports, and the run record.
 *
 * The drain is mocked at its module; the real `isAuthorizedCronRequest` runs.
 * No regex in this file (app/ is scanned by Tailwind).
 */
import { NextRequest } from 'next/server';

const mockDrain = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportOutboxDrain', () => ({
  drainIssueReportOutbox: (...a: unknown[]) => mockDrain(...a),
}));
// Issue reporting user side, Phase I: the daily retention branch, mocked at its module.
const mockRetention = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportRetention', () => ({
  runIssueReportContextRetention: (...a: unknown[]) => mockRetention(...a),
}));
const mockWithRecord = jest.fn((_id: string, handler: unknown) => handler);
jest.mock('@/lib/cron/cronRunRecorder', () => ({ withCronRunRecord: (id: string, handler: unknown) => mockWithRecord(id, handler) }));
const logged: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = (...args: unknown[]) => logged.push([level, ...args]);
  logger.child = () => logger;
  return { createLogger: () => logger };
});

const env = process.env as Record<string, string | undefined>;
const saved = { NODE_ENV: env.NODE_ENV, CRON_SECRET: env.CRON_SECRET, VERCEL_ENV: env.VERCEL_ENV };

type RouteModule = { GET: (request: NextRequest) => Promise<Response>; maxDuration: number; runtime: string };
function load(): RouteModule {
  let mod: RouteModule | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded after the env is set
    mod = require('../route') as RouteModule;
  });
  return mod!;
}
const request = (authorization?: string) =>
  new NextRequest('http://localhost/api/cron/issue-reports', { headers: authorization ? { authorization } : {} });

const COUNTS = {
  reaped: 0,
  claimed: 2,
  sent: 1,
  retried: 1,
  failed: 0,
  deadLettered: 0,
  skipped: 0,
  leaseLost: 0,
  configured: 1,
  notConfigured: 0,
};

beforeEach(() => {
  jest.clearAllMocks();
  logged.length = 0;
  env.NODE_ENV = 'production';
  env.VERCEL_ENV = 'production';
  env.CRON_SECRET = 'cron-secret';
  mockDrain.mockResolvedValue(COUNTS);
  mockRetention.mockResolvedValue({ ran: false, cleared: 0, failed: false });
});

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
});

describe('C-1: auth fails closed (RC-11)', () => {
  it.each([['production'], ['preview']])('VERCEL_ENV=%s with CRON_SECRET unset: 401 and the drain never runs', async (vercelEnv) => {
    env.VERCEL_ENV = vercelEnv;
    delete env.CRON_SECRET;
    const response = await load().GET(request('Bearer anything'));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockDrain).not.toHaveBeenCalled();
  });

  it.each([['production'], ['preview']])('VERCEL_ENV=%s with a blank CRON_SECRET: 401', async (vercelEnv) => {
    env.VERCEL_ENV = vercelEnv;
    env.CRON_SECRET = '   ';
    const response = await load().GET(request('Bearer    '));
    expect(response.status).toBe(401);
    expect(mockDrain).not.toHaveBeenCalled();
  });

  it.each([['Bearer wrong'], ['cron-secret'], [undefined]])('a wrong or missing bearer (%s): 401', async (authorization) => {
    const response = await load().GET(request(authorization));
    expect(response.status).toBe(401);
    expect(mockDrain).not.toHaveBeenCalled();
  });

  it('even NODE_ENV=development is refused on a deployment (VERCEL_ENV set) without the secret', async () => {
    env.NODE_ENV = 'development';
    env.VERCEL_ENV = 'preview';
    delete env.CRON_SECRET;
    const response = await load().GET(request());
    expect(response.status).toBe(401);
    expect(mockDrain).not.toHaveBeenCalled();
  });

  it('the explicit expectation: local development (NODE_ENV=development, no VERCEL_ENV) is allowed without the secret', async () => {
    env.NODE_ENV = 'development';
    delete env.VERCEL_ENV;
    delete env.CRON_SECRET;
    const response = await load().GET(request());
    expect(response.status).toBe(200);
    expect(mockDrain).toHaveBeenCalledTimes(1);
  });
});

describe('C-2: an authorised run', () => {
  it('200 with the counts, drained once, counts logged at info', async () => {
    const response = await load().GET(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, ...COUNTS });
    expect(mockDrain).toHaveBeenCalledTimes(1);
    expect(mockDrain).toHaveBeenCalledWith();
    const info = logged.find((entry) => entry[0] === 'info');
    expect(info?.[1]).toMatchObject({ ...COUNTS });
  });

  it('a drain throw is a 500 with a fixed message and no details', async () => {
    mockDrain.mockRejectedValue(new Error('secret internals'));
    const response = await load().GET(request('Bearer cron-secret'));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({ success: false, error: 'Issue report outbox drain failed' });
    expect(JSON.stringify(body)).not.toContain('secret internals');
  });
});

describe('Phase I: the daily retention branch', () => {
  it('runs after the drain, once, and does not change the response', async () => {
    mockRetention.mockResolvedValue({ ran: true, cleared: 3, failed: false });
    const response = await load().GET(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, ...COUNTS });
    expect(mockRetention).toHaveBeenCalledTimes(1);
    expect(mockDrain.mock.invocationCallOrder[0]).toBeLessThan(mockRetention.mock.invocationCallOrder[0]);
  });

  it('never runs on an unauthorised request', async () => {
    await load().GET(request('Bearer wrong'));
    expect(mockRetention).not.toHaveBeenCalled();
  });
});

describe('C-3: exports', () => {
  it("runtime nodejs, maxDuration 60, GET wrapped by withCronRunRecord('issue-reports', ...)", () => {
    const mod = load();
    expect(mod.runtime).toBe('nodejs');
    expect(mod.maxDuration).toBe(60);
    expect(mockWithRecord).toHaveBeenCalledWith('issue-reports', expect.any(Function));
  });
});

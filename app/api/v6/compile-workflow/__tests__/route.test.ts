/**
 * Identity lock for POST /api/v6/compile-workflow (identity sweep row 17, SA Q2).
 *
 * The route requires a session, and the user id handed to the compiler is the
 * session user's. A `userId` in the body or an `x-user-id` header is ignored.
 * The file is also held to CLAUDE.md § Logging (no `console.*`).
 *
 * The compiler and plugin manager are mocked: this suite tests the HTTP
 * boundary, not compilation.
 */

import * as fs from 'fs';
import * as path from 'path';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockGetInstance = jest.fn();
jest.mock('@/lib/server/plugin-manager-v2', () => ({
  PluginManagerV2: { getInstance: () => mockGetInstance() },
}));

const mockValidate = jest.fn();
const mockCompile = jest.fn();
const mockCreateCompiler = jest.fn();
jest.mock('@/lib/agentkit/v6/compiler/LogicalIRCompiler', () => ({
  createCompiler: (...args: unknown[]) => mockCreateCompiler(...args),
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

// Every argument handed to any logger (module logger, child loggers, every
// level, and the bindings of each child) is captured, so T6 can check what
// reaches the logs.
const mockLogCalls: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => ({
    trace: (...a: unknown[]) => mockLogCalls.push(a),
    debug: (...a: unknown[]) => mockLogCalls.push(a),
    info: (...a: unknown[]) => mockLogCalls.push(a),
    warn: (...a: unknown[]) => mockLogCalls.push(a),
    error: (...a: unknown[]) => mockLogCalls.push(a),
    fatal: (...a: unknown[]) => mockLogCalls.push(a),
    child: (...a: unknown[]) => {
      mockLogCalls.push(a);
      return make();
    },
  });
  return {
    createLogger: (...a: unknown[]) => {
      mockLogCalls.push(a);
      return make();
    },
  };
});

import { NextRequest } from 'next/server';

import { POST } from '@/app/api/v6/compile-workflow/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const VALID_IR = {
  ir_version: '2.0',
  goal: 'Send a weekly summary',
  data_sources: [{ id: 'ds1' }],
  delivery: { method: 'email' },
};

const WORKFLOW = {
  workflow_steps: [{ id: 'step1', type: 'action' }],
  metadata: { ir_version: '2.0', goal: 'Send a weekly summary', compiled_at: 'now', compiler_version: '1.0.0' },
};

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/v6/compile-workflow', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const ORIGINAL_ENV = process.env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  mockLogCalls.length = 0;
  mockGetInstance.mockResolvedValue({ getAvailablePlugins: () => ({ 'google-mail': {} }) });
  mockValidate.mockResolvedValue({ valid: true, errors: [], warnings: [] });
  mockCompile.mockResolvedValue({
    success: true,
    workflow: WORKFLOW,
    metadata: { compilation_time_ms: 1, rule_used: 'r', step_count: 1, deterministic_step_percentage: 100 },
  });
  mockCreateCompiler.mockResolvedValue({
    getRules: () => [],
    validateBeforeCompilation: (...a: unknown[]) => mockValidate(...a),
    compile: (...a: unknown[]) => mockCompile(...a),
  });
});

afterEach(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = ORIGINAL_ENV;
});

describe('POST /api/v6/compile-workflow: identity is the session user', () => {
  it('T1: 401s with no session even when the body and header name a user, and never compiles', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(post({ ir: VALID_IR, userId: OTHER_USER_ID }, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockGetInstance).not.toHaveBeenCalled();
    expect(mockCreateCompiler).not.toHaveBeenCalled();
    expect(mockCompile).not.toHaveBeenCalled();
  });

  it('T1b: with no session, a missing IR, an invalid IR or a malformed body is still a 401, so the session check runs before validation (QA EC-2)', async () => {
    mockGetUser.mockResolvedValue(null);

    const missingIr = await POST(post({ userId: OTHER_USER_ID }));
    expect(missingIr.status).toBe(401);
    expect(await missingIr.json()).toEqual({ success: false, error: 'Unauthorized' });

    const invalidIr = await POST(post({ ir: { ir_version: '2.0' } }));
    expect(invalidIr.status).toBe(401);

    const malformed = await POST(
      new NextRequest('http://localhost/api/v6/compile-workflow', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      })
    );
    expect(malformed.status).toBe(401);

    expect(mockGetInstance).not.toHaveBeenCalled();
    expect(mockCreateCompiler).not.toHaveBeenCalled();
    expect(mockCompile).not.toHaveBeenCalled();
  });

  it('T2: compiles with the session user id, ignoring a userId in the body and header', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(
      post({ ir: VALID_IR, userId: OTHER_USER_ID, agentId: AGENT_ID }, { 'x-user-id': OTHER_USER_ID })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.workflow).toEqual(WORKFLOW);

    expect(mockCompile).toHaveBeenCalledTimes(1);
    const context = mockCompile.mock.calls[0][1] as { user_id?: string; agent_id?: string };
    expect(context.user_id).toBe(SESSION_USER_ID);
    expect(context.agent_id).toBe(AGENT_ID);
    expect(JSON.stringify(mockCompile.mock.calls[0])).not.toContain(OTHER_USER_ID);
  });

  it('T3a: 400s on a missing IR without compiling', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(post({ agentId: AGENT_ID }));

    expect(res.status).toBe(400);
    expect((await res.json()).errors).toEqual(['Logical IR is required']);
    expect(mockCompile).not.toHaveBeenCalled();
  });

  it('T3b: 400s on an IR missing required fields without compiling', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(post({ ir: { ir_version: '2.0', goal: 'x' } }));

    expect(res.status).toBe(400);
    expect((await res.json()).errors).toEqual(['Invalid IR structure - missing required fields']);
    expect(mockCompile).not.toHaveBeenCalled();
  });

  it('T4: a thrown error is a 500 with no internal detail outside development', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockCompile.mockRejectedValue(new Error('internal compiler detail'));

    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const prod = await POST(post({ ir: VALID_IR }));
    expect(prod.status).toBe(500);
    const prodJson = await prod.json();
    expect(JSON.stringify(prodJson)).not.toContain('internal compiler detail');
    expect(prodJson).toEqual({ success: false, errors: ['Internal server error'] });

    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    const dev = await POST(post({ ir: VALID_IR }));
    expect(dev.status).toBe(500);
    expect((await dev.json()).details).toBe('internal compiler detail');
  });

  describe('T6: no IR, workflow or compiler message content reaches the logs (QA EC-1)', () => {
    const M = {
      goal: 'MARKER-IR-GOAL',
      source: 'MARKER-IR-SOURCE',
      delivery: 'MARKER-IR-DELIVERY',
      step: 'MARKER-WORKFLOW-STEP',
      validationError: 'MARKER-VALIDATION-ERROR',
      validationWarning: 'MARKER-VALIDATION-WARNING',
      compileError: 'MARKER-COMPILE-ERROR',
      compileWarning: 'MARKER-COMPILE-WARNING',
    };

    const MARKED_IR = {
      ir_version: '2.0',
      goal: M.goal,
      data_sources: [{ id: 'ds1', location: M.source }],
      delivery: { method: 'email', recipient: M.delivery },
    };

    const MARKED_WORKFLOW = {
      workflow_steps: [{ id: 'step1', type: 'action', description: M.step }],
      metadata: { ir_version: '2.0', goal: M.goal, compiled_at: 'now', compiler_version: '1.0.0' },
    };

    // Every captured argument, serialised; an Error contributes its message and stack.
    const loggedText = () =>
      mockLogCalls
        .map((args) =>
          JSON.stringify(args, (_key, value) =>
            value instanceof Error ? { message: value.message, stack: value.stack } : value
          )
        )
        .join('\n');

    const expectNoMarkerLogged = () => {
      const text = loggedText();
      // Not vacuous: the capture is live and the route did log on this path.
      expect(text).toContain(SESSION_USER_ID);
      for (const marker of Object.values(M)) expect(text).not.toContain(marker);
    };

    beforeEach(() => {
      mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    });

    it('success path', async () => {
      mockValidate.mockResolvedValue({ valid: true, errors: [], warnings: [M.validationWarning] });
      mockCompile.mockResolvedValue({
        success: true,
        workflow: MARKED_WORKFLOW,
        warnings: [M.compileWarning],
        metadata: { compilation_time_ms: 1, rule_used: 'r', step_count: 1, deterministic_step_percentage: 100 },
      });

      const res = await POST(post({ ir: MARKED_IR, agentId: AGENT_ID }));

      expect(res.status).toBe(200);
      expectNoMarkerLogged();
    });

    it('pre-compilation validation failure', async () => {
      mockValidate.mockResolvedValue({
        valid: false,
        errors: [M.validationError],
        warnings: [M.validationWarning],
      });

      const res = await POST(post({ ir: MARKED_IR }));

      expect(res.status).toBe(400);
      expect(mockCompile).not.toHaveBeenCalled();
      expectNoMarkerLogged();
    });

    it('compilation failure', async () => {
      mockValidate.mockResolvedValue({ valid: true, errors: [], warnings: [M.validationWarning] });
      mockCompile.mockResolvedValue({
        success: false,
        errors: [M.compileError],
        warnings: [M.compileWarning],
      });

      const res = await POST(post({ ir: MARKED_IR }));

      expect(res.status).toBe(500);
      expectNoMarkerLogged();
    });

    it('invalid IR structure', async () => {
      const res = await POST(post({ ir: { ir_version: '2.0', goal: M.goal, data_sources: [{ location: M.source }] } }));

      expect(res.status).toBe(400);
      expectNoMarkerLogged();
    });
  });

  it('T5: the route file uses the structured logger, not console.*', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'app/api/v6/compile-workflow/route.ts'),
      'utf8'
    );
    expect(source).not.toMatch(/\bconsole\.(log|info|warn|error|debug)\(/);
    expect(source).toContain("createLogger(");
  });
});

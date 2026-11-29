/**
 * /api/run-agent takes a run's identity from the session only, and sends no raw
 * error text to the client outside development (PROD-1c F8-2).
 *
 *   B-1  No request value is an identity source. The route names none of
 *        `provided_user_id`, `executionUserId`, `parsed.data.user_id` or
 *        `body.user_id`.
 *   B-2  The queue job's user (the second argument of `addManualExecution`)
 *        is `user.id`.
 *   B-3  Every `user_id:` the route writes is `user.id`. One exception:
 *        `agent.user_id` on the agent handed to the engine, because that agent
 *        was loaded with `findById(agent_id, user.id)` and so is the session
 *        user's own.
 *   B-4  No `NextResponse.json` body puts `<x>.message` in `error`, `message`
 *        or `details` unless the value is behind the
 *        `process.env.NODE_ENV === 'development'` guard. One exception: the
 *        pilot catch's `error`, which shows only a `WorkflowError` (SA D-4).
 *   B-5  The execution-quota throw in `lib/pilot/StateManager.ts` is an
 *        `ExecutionError`. That is what lets B-4's exception show it, and the
 *        run page matches on its text to offer the billing link (SA RC-1).
 *
 * Why a source guard and not a route test (SA ruling D-6, RC-4): the queue
 * branch, where the body `user_id` used to be read, is unreachable. An executor
 * always returns a result, or the route returns 500 first. A test that forced
 * its way in would need repository methods that no longer exist, and would
 * exercise code that cannot run. What has to hold is a property of the source,
 * so it is pinned here. Any future rewiring of the queue keeps this guard.
 *
 * Mechanics: CRLF is normalised first (literal-newline scans break on Windows
 * checkouts), and comments are stripped with the shared `stripComments`.
 * Values are cut on the `blankStringLiterals` scaffold, so a comment or a
 * string can neither satisfy nor defeat a check.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import { blankStringLiterals, matchParen, stripComments } from '@/tests/helpers/source-scan';

const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const ROUTE = 'app/api/run-agent/route.ts';
const src = stripComments(read(ROUTE));
const scaffold = blankStringLiterals(src);

const DEV_GUARD = "process.env.NODE_ENV === 'development'";

/** The text between the `(` at `open` and its matching `)`. */
function parenContents(open: number): string {
  const end = matchParen(scaffold, open);
  if (end === -1) throw new Error(`unbalanced parentheses at offset ${open}`);
  return src.slice(open + 1, end - 1);
}

/**
 * Where the value of a property or argument that starts at `from` ends: the
 * next `,` or closing bracket at depth 0, found on the scaffold of `text`.
 */
function valueEnd(text: string, from: number): number {
  const shape = blankStringLiterals(text);
  let depth = 0;
  for (let i = from; i < shape.length; i++) {
    const c = shape[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') {
      if (depth === 0) return i;
      depth--;
    } else if (c === ',' && depth === 0) return i;
  }
  return shape.length;
}

/** The value that starts at `from` in `text`, trimmed. */
const valueAt = (text: string, from: number): string => text.slice(from, valueEnd(text, from)).trim();

/** Every top-level argument of the call whose `(` is at `open`. */
function argsOf(open: number): string[] {
  const inner = parenContents(open);
  const args: string[] = [];
  for (let at = 0; at < inner.length; ) {
    const end = valueEnd(inner, at);
    args.push(inner.slice(at, end).trim());
    at = end + 1;
  }
  return args.filter((a) => a !== '');
}

/** Each `NextResponse.json(` call's argument text. */
function responseBodies(): string[] {
  const bodies: string[] = [];
  let at = scaffold.indexOf('NextResponse.json(');
  while (at !== -1) {
    bodies.push(parenContents(scaffold.indexOf('(', at)));
    at = scaffold.indexOf('NextResponse.json(', at + 1);
  }
  return bodies;
}

describe(`${ROUTE}: a run's identity is the session user`, () => {
  it.each(['provided_user_id', 'executionUserId', 'parsed.data.user_id', 'body.user_id'])(
    'B-1 the route never names %s',
    (name) => {
      expect(src).not.toContain(name);
    }
  );

  it('B-2 the queue job is published for user.id', () => {
    const at = scaffold.indexOf('addManualExecution(');
    expect(at).toBeGreaterThan(-1);
    // One publish site, so a second one cannot slip past this check.
    expect(scaffold.indexOf('addManualExecution(', at + 1)).toBe(-1);
    const args = argsOf(scaffold.indexOf('(', at));
    expect(args[1]).toBe('user.id');
  });

  it('B-3 every user_id the route writes is the session user', () => {
    const values = [...scaffold.matchAll(/\buser_id\s*:/g)].map((m) =>
      valueAt(src, (m.index ?? 0) + m[0].length)
    );
    expect(values.length).toBeGreaterThan(0);
    const unexpected = values.filter((v) => v !== 'user.id' && v !== 'agent.user_id');
    expect(unexpected).toEqual([]);
    // The one `agent.user_id` is the engine's copy of an agent loaded as user.id.
    expect(values.filter((v) => v === 'agent.user_id')).toHaveLength(1);
    expect(src).toContain('agentRepository.findById(agent_id, user.id)');
  });
});

describe(`${ROUTE}: no raw error text outside development`, () => {
  const bodies = responseBodies();

  it('finds the response bodies it checks', () => {
    expect(bodies.length).toBeGreaterThan(10);
  });

  it('B-4 every error, message and details value that carries .message is development-only', () => {
    const offenders: string[] = [];
    for (const body of bodies) {
      const shape = blankStringLiterals(body);
      for (const m of shape.matchAll(/\b(error|message|details)\s*:/g)) {
        const key = m[1];
        const value = valueAt(body, (m.index ?? 0) + m[0].length);
        if (!/\.message\b/.test(blankStringLiterals(value))) continue;
        if (value.startsWith(DEV_GUARD)) continue;
        // SA D-4: the pilot catch shows the message of a WorkflowError only.
        if (key === 'error' && /^isEngineError && error\.message \? error\.message : '/.test(value)) continue;
        offenders.push(`${key}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('B-4 the one exception is bound to WorkflowError', () => {
    expect(src).toMatch(/const isEngineError = error instanceof WorkflowError;/);
    expect(src).toContain("import { WorkflowError } from '@/lib/pilot/types'");
  });

  it('the 401 has the standard shape', () => {
    expect(src).toContain("NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })");
  });
});

describe('lib/pilot/StateManager.ts: the execution-quota error', () => {
  it('B-5 is thrown as an ExecutionError, with the text the run page matches on', () => {
    const sm = stripComments(read('lib/pilot/StateManager.ts'));
    const at = sm.indexOf("You've reached your execution limit");
    expect(at).toBeGreaterThan(-1);
    const thrown = sm.slice(sm.lastIndexOf('throw new ', at), at);
    expect(thrown).toMatch(/^throw new ExecutionError\(\s*`$/);
    expect(sm.slice(at, sm.indexOf('`', at))).toContain('Upgrade your plan to continue running agents.');
    expect(sm).toContain("reason: 'execution_quota_exceeded'");
    expect(sm).toMatch(/import \{ ExecutionError \} from '\.\/types';/);
  });
});

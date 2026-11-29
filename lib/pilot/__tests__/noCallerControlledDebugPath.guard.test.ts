/**
 * The caller-controlled debug path stays gone (PROD-1c F8-1).
 *
 * `debugMode` / `debugRunId` used to travel from a request body into
 * `WorkflowPilot.execute()`, where they made the engine wait 5 seconds before
 * every step and keep a session under an id the caller chose. This guard pins
 * the removal as source, so it cannot come back quietly:
 *
 *   G-1  the engine and its types name neither `DebugSessionManager` nor
 *        `debugRunId`, have no 5-second wait, and no longer print the two
 *        lines that fired on every normal run and step;
 *   G-2  the module is deleted;
 *   G-3  neither run route names the fields, both parse their body with the
 *        Zod schema, and both pass nothing in execute() positions 7 and 8;
 *   G-4  execute() keeps 12 parameters, 7 and 8 are unused placeholders, and
 *        10 is still `runMode`.
 *
 * Why G-4 (SA ruling D-7, RC-2): positions 7 and 8 are kept, unused, so no
 * other argument moves. Deleting them would shift every later argument by
 * two, and `lib/execution/scheduledAgentRunner.ts` would then pass
 * 'production' as `calibrationOwnerEmail` with no tsc error (a string fits
 * there). The only safe way to remove them is the options-object slice, which
 * rewrites this check with it.
 *
 * Mechanics (RC-3): CRLF is normalised first, comments are stripped with the
 * shared `stripComments`, and parameter lists are cut with `matchParen` on the
 * `blankStringLiterals` scaffold, so neither a comment nor a string can satisfy
 * or defeat a check.
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import {
  blankStringLiterals,
  extractBracedBody,
  matchParen,
  stripComments,
} from '@/tests/helpers/source-scan';

const ROOT = join(__dirname, '..', '..', '..');

const raw = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (rel: string): string => stripComments(raw(rel));

const PILOT = 'lib/pilot/WorkflowPilot.ts';
const ENGINE_FILES = [PILOT, 'lib/pilot/types.ts', 'lib/pilot/ExecutionContext.ts'];
const ROUTES = ['app/api/run-agent/route.ts', 'app/api/run-agent-sandbox/route.ts'];

/** Split a parameter or argument list at its top-level commas. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (c === '<') depth++;
    // `=>` inside a function type is not a closing angle bracket.
    else if (c === '>' && list[i - 1] !== '=') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  const last = list.slice(start);
  if (last.trim() !== '') parts.push(last);
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/** The text between the parentheses that open at `open`, in `source`. */
function parenContents(source: string, open: number): string {
  const end = matchParen(blankStringLiterals(source), open);
  if (end === -1) throw new Error(`unbalanced parentheses at offset ${open}`);
  return source.slice(open + 1, end - 1);
}

/** The `(` of `async execute(`, the engine's public run method. */
function executeParen(source: string): number {
  // No word-boundary escape: a backslash before a hex digit in a scanned file
  // breaks the Tailwind build (app/__tests__/tailwind-css-escape.guard.test.ts).
  const match = /(^|[^\w$])async execute\(/.exec(source);
  if (!match) throw new Error('async execute( not found in WorkflowPilot.ts');
  return source.indexOf('(', match.index + match[1].length);
}

describe('PROD-1c F8-1: the caller-controlled debug path stays removed', () => {
  it.each(ENGINE_FILES)('G-1 %s names neither DebugSessionManager nor debugRunId', (rel) => {
    const src = code(rel);
    expect(src).not.toMatch(/DebugSessionManager/);
    expect(src).not.toMatch(/debugRunId/);
  });

  it('G-1 the engine has no 5-second per-step wait and no per-step debug log', () => {
    const src = raw(PILOT);
    expect(src).not.toMatch(/setTimeout\([^,]+,\s*5000\s*\)/);
    expect(src).not.toContain('Debug mode is NOT enabled');
    expect(src).not.toContain('debugRunId is NOT set');
    expect(src).not.toContain('[DEBUG]');
  });

  it('G-2 lib/debug/DebugSessionManager.ts is deleted', () => {
    expect(existsSync(join(ROOT, 'lib/debug/DebugSessionManager.ts'))).toBe(false);
  });

  it.each(ROUTES)('G-3 %s does not name debugMode or debugRunId', (rel) => {
    const src = code(rel);
    expect(src).not.toMatch(/debugMode/);
    expect(src).not.toMatch(/debugRunId/);
  });

  it.each([
    ['app/api/run-agent/route.ts', 'RunAgentRequestSchema'],
    ['app/api/run-agent-sandbox/route.ts', 'RunAgentSandboxRequestSchema'],
  ])('G-3 %s parses its body with %s', (rel, schema) => {
    expect(code(rel)).toContain(`${schema}.safeParse(`);
  });

  it.each(ROUTES)('G-3 %s passes nothing in execute() positions 7 and 8', (rel) => {
    const src = code(rel);
    const at = src.indexOf('pilot.execute(');
    expect(at).toBeGreaterThan(-1);
    const args = splitTopLevel(parenContents(src, src.indexOf('(', at)));
    // A missing argument and a literal `undefined` are the same thing here.
    for (const position of [7, 8]) {
      const arg = args[position - 1];
      if (arg !== undefined) expect(arg).toBe('undefined');
    }
  });

  describe('G-4 execute() keeps its positions', () => {
    const src = code(PILOT);
    const open = executeParen(src);
    const params = splitTopLevel(parenContents(src, open));
    const names = params.map((p) => p.match(/^([A-Za-z_$][\w$]*)/)?.[1]);

    it('has exactly 12 parameters', () => {
      expect(params).toHaveLength(12);
    });

    it('keeps the unused placeholders at 7 and 8, and runMode at 10', () => {
      expect(names[6]).toBe('_removedDebugMode');
      expect(names[7]).toBe('_removedDebugRunId');
      expect(names[8]).toBe('providedExecutionId');
      expect(names[9]).toBe('runMode');
      expect(names[10]).toBe('calibrationRound');
      expect(names[11]).toBe('calibrationOwnerEmail');
    });

    it.each(['_removedDebugMode', '_removedDebugRunId'])(
      '%s appears exactly once in the file, so nothing reads it',
      (placeholder) => {
        // The names are unique to this file, so a plain substring count is exact.
        expect(src.split(placeholder).length - 1).toBe(1);
        const body = extractBracedBody(src, open);
        expect(body).not.toBeNull();
        expect(body).not.toContain(placeholder);
      }
    );
  });
});

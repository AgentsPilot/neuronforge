/**
 * No route in the `/api/agents` family (or the retired `/api/shared-agents`)
 * takes the caller's id from the request (identity sweep B1).
 *
 *   S-1  No string literal is header-shaped for a user id (`x-…user[-_ ]id`, any
 *        case, any quote, any position). Matching the literal anywhere, not only
 *        as a `.get(` argument, closes `const H = 'x-user-id'; headers.get(H)`
 *        (SA C-5). No agents route has a reason to name that header at all.
 *   S-1q A `.get(` whose first argument is a literal naming a user id
 *        (`user[-_ ]?id`), across newlines: `searchParams.get('userId')`,
 *        `formData.get('user_id')`.
 *   S-2  `userId` / `user_id` is never destructured from `await <x>.json()` or
 *        from a `body` / `json` / `payload` variable, including the multi-line
 *        form (sweep RF1), and never read as `<body>.userId`.
 *   S-3  No function or const whose name has the helper shape `get…UserId`.
 *   Floor The scan read at least 10 route files, and the eight files this
 *        slice changed are among them by path, so a move or rename cannot make
 *        the guard pass by matching nothing.
 *
 * Mechanics: CRLF is normalised first (the Windows literal-newline trap), then
 * comments are removed with the shared `stripComments`, and code shapes are
 * matched on the shared `blankStringLiterals` scaffold so a string cannot fake
 * or hide code. String CONTENTS are read from the original text by offset,
 * because for S-1 the header name is the evidence.
 *
 * Kept beside the repo-wide guard (lib/security/__tests__/identity-surface.guard.test.ts),
 * decided in identity sweep Slice A, task A13. This file is STRICTER for its family:
 * S-2 has no session exemption, so a `body.userId` in an agents route fails even
 * when the file calls `getUser()`. The repo-wide I2 rule is file-level and would
 * pass that (its documented gap G4). S-3's helper-name check has no repo-wide
 * equivalent. Both run in `npm run test:security-guards`.
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

import { blankStringLiterals, literalSpanAt, stripComments } from '@/tests/helpers/source-scan';

const ROOT = join(__dirname, '..', '..', '..', '..');
const SCAN_DIRS = ['app/api/agents', 'app/api/shared-agents'];

const REQUIRED_FILES = [
  'app/api/agents/route.ts',
  'app/api/agents/[id]/route.ts',
  'app/api/agents/[id]/duplicate/route.ts',
  'app/api/agents/[id]/executions/route.ts',
  'app/api/agents/[id]/intensity/route.ts',
  'app/api/agents/[id]/memory/count/route.ts',
  'app/api/agents/[id]/status/route.ts',
  'app/api/agents/[id]/execution-status/route.ts',
];

interface Violation {
  rule: 'S-1' | 'S-1q' | 'S-2' | 'S-3';
  line: number;
  text: string;
}

const HEADER_SHAPED = /^x-.*user[-_ ]?id$/i;
const USER_ID_NAME = /user[-_ ]?id/i;

/** 1-based line of `offset` in `text`. */
const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

/** Every string literal's content, located on the scaffold and read from `src`. */
function literals(src: string, scaffold: string): Array<{ content: string; open: number }> {
  const out: Array<{ content: string; open: number }> = [];
  let i = 0;
  while (i < scaffold.length) {
    const c = scaffold[i];
    if (c === "'" || c === '"' || c === '`') {
      const span = literalSpanAt(scaffold, i);
      if (!span) break;
      out.push({ content: src.slice(span.open + 1, span.close), open: span.open });
      i = span.close + 1;
      continue;
    }
    i++;
  }
  return out;
}

/** The identity-source violations in one file's text. The fixtures below run through it too. */
function scan(raw: string): Violation[] {
  const src = stripComments(raw.replace(/\r\n/g, '\n'));
  const scaffold = blankStringLiterals(src);
  const found: Violation[] = [];

  // S-1: a header-shaped literal anywhere.
  for (const lit of literals(src, scaffold)) {
    if (HEADER_SHAPED.test(lit.content.trim())) {
      found.push({ rule: 'S-1', line: lineAt(src, lit.open), text: lit.content });
    }
  }

  // S-1q: `.get(` whose first argument is a user-id literal, across newlines.
  for (const m of scaffold.matchAll(/\.get\s*\(/g)) {
    const span = literalSpanAt(scaffold, m.index! + m[0].length);
    if (!span) continue;
    const content = src.slice(span.open + 1, span.close);
    // A header-shaped literal is already reported once, by S-1.
    if (USER_ID_NAME.test(content) && !HEADER_SHAPED.test(content.trim())) {
      found.push({ rule: 'S-1q', line: lineAt(src, m.index!), text: content });
    }
  }

  // S-2: destructured from a parsed body (multi-line included), or read off one.
  const destructure =
    /\{[^{}]*\b(?:userId|user_id)\b[^{}]*\}[\s}]*=\s*(?:await\s+[\w.]+\.json\s*\(\s*\)|(?:body|json|payload|requestBody|reqBody)\b)/g;
  for (const m of scaffold.matchAll(destructure)) {
    found.push({ rule: 'S-2', line: lineAt(src, m.index!), text: m[0] });
  }
  for (const m of scaffold.matchAll(/\b(?:body|json|payload|requestBody|reqBody)\s*\??\.\s*(?:userId|user_id)\b/g)) {
    found.push({ rule: 'S-2', line: lineAt(src, m.index!), text: m[0] });
  }
  for (const m of src.matchAll(/\b(?:body|json|payload|requestBody|reqBody)\s*\??\.?\[\s*['"`](?:userId|user_id)['"`]\s*\]/g)) {
    found.push({ rule: 'S-2', line: lineAt(src, m.index!), text: m[0] });
  }

  // S-3: the helper shape.
  for (const m of scaffold.matchAll(/\b(?:function\s*\*?\s*|(?:const|let|var)\s+)(get\w*UserId\w*)/gi)) {
    found.push({ rule: 'S-3', line: lineAt(src, m.index!), text: m[1] });
  }

  return found;
}

/** Every non-test `.ts` file under the scanned directories, as repo-relative posix paths. */
function routeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // `app/api/shared-agents` no longer exists; scanned if it comes back.
    }
    for (const name of entries) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name === '__tests__') continue;
        walk(full);
      } else if (name.endsWith('.ts') && !/\.test\.ts$/.test(name)) {
        out.push(relative(ROOT, full).split(sep).join('/'));
      }
    }
  };
  for (const d of SCAN_DIRS) walk(join(ROOT, d));
  return out.sort();
}

describe('app/api/agents/** takes no identity from the request', () => {
  const files = routeFiles();

  it('Floor: scans at least 10 route files, including every file this slice changed', () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const f of REQUIRED_FILES) expect(files).toContain(f);
  });

  it('S-1, S-1q, S-2, S-3: no file reads a user id from a header, query or body', () => {
    const report = files.flatMap(f =>
      scan(readFileSync(join(ROOT, f), 'utf8')).map(v => `${f}:${v.line} ${v.rule} ${JSON.stringify(v.text)}`)
    );
    expect(report).toEqual([]);
  });
});

describe('the scanner flags what it must and only that', () => {
  const PRE_FIX_HELPER = `
function getUserIdFromRequest(request: NextRequest): string | null {
  const userIdHeader = request.headers.get('x-user-id');
  const authHeader = request.headers.get('authorization');
  if (userIdHeader) {
    return userIdHeader;
  }
  return null;
}`;

  it.each<[string, string, Violation['rule']]>([
    ['the pre-fix helper (header read)', PRE_FIX_HELPER, 'S-1'],
    ['the pre-fix helper (name)', PRE_FIX_HELPER, 'S-3'],
    ['a multi-line .get', "const u = request.headers.get(\n  'x-user-id'\n);", 'S-1'],
    ['double quotes', 'const u = request.headers.get("x-user-id");', 'S-1'],
    ['a template literal', 'const u = request.headers.get(`x-user-id`);', 'S-1'],
    ['x-userid', "const u = headers.get('x-userid');", 'S-1'],
    ['X-User-Id', "const u = headers.get('X-User-Id');", 'S-1'],
    ['x_user_id', "const u = headers.get('x_user_id');", 'S-1q'],
    ['the header name held in a constant (C-5)', "const H = 'x-user-id';\nconst u = request.headers.get(H);", 'S-1'],
    ['headers.has on the header (C-5)', "if (request.headers.has('x-user-id')) {}", 'S-1'],
    ['a query read', "const u = searchParams.get('userId');", 'S-1q'],
    ['a snake-case query read across lines', "const u = url.searchParams.get(\n  'user_id'\n);", 'S-1q'],
    ['the RF1 multi-line destructure', 'const {\n  agentId,\n  userId,\n} = await request.json();', 'S-2'],
    ['a destructure from body', 'const { user_id: uid } = body;', 'S-2'],
    ['body.userId', 'const u = body.userId;', 'S-2'],
    ['body?.user_id', 'const u = body?.user_id;', 'S-2'],
    ["body['userId']", "const u = body['userId'];", 'S-2'],
    ['an arrow helper', 'const getCallerUserId = (r: Request) => r;', 'S-3'],
  ])('flags %s', (_label, code, rule) => {
    expect(scan(code).map(v => v.rule)).toContain(rule);
  });

  it.each<[string, string]>([
    ['the shape inside a line comment', "// const u = request.headers.get('x-user-id');"],
    ['the shape inside a block comment', "/* const u = request.headers.get('x-user-id'); body.userId */"],
    ['an owner filter', ".eq('user_id', user.id)"],
    ['a row column', 'if (agent.user_id !== user.id) {}'],
    ['a session-sourced insert', 'insert({ ...DEFAULT_INTENSITY_METRICS, agent_id: agent.id, user_id: user.id })'],
    ['a correlation header', "const c = request.headers.get('x-correlation-id');"],
    ['a destructure that names no user id', 'const { status } = await request.json();'],
    ['the session gate', 'const user = await getUser();'],
  ])('does not flag %s', (_label, code) => {
    expect(scan(code)).toEqual([]);
  });

  it('reports the line of the finding, CRLF included', () => {
    const v = scan("const a = 1;\r\nconst b = 2;\r\nconst u = request.headers.get('x-user-id');\r\n");
    expect(v).toEqual([{ rule: 'S-1', line: 3, text: 'x-user-id' }]);
  });
});

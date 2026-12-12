/**
 * Regression guard: every handler under app/api/v6 checks who is calling.
 *
 * Middleware does not authenticate `/api/*` (middleware.ts), so a route's own gate is
 * the only thing between the internet and our LLM bill. On 2026-12-12 eight v6 routes
 * had no gate at all: anyone could POST to them and run the generation pipeline on our
 * keys. They had no caller and were deleted
 * (docs/workplans/V6_UNAUTHENTICATED_ROUTES_WORKPLAN.md). This guard stops a new or
 * restored one from shipping without a gate.
 *
 * For each route file under app/api/v6 (route.ts, .tsx, .js, .mjs), every exported GET, POST, PUT, PATCH,
 * DELETE and HEAD handler must, in its OWN body (not in a nested callback), call one of:
 *
 *   - `getUser()`                 imported from '@/lib/auth'
 *   - `requireAdmin(...)`         imported from '@/lib/admin/requireAdminRoute'
 *   - `<c>.auth.getUser()`        where `<c>` is bound in the same handler to
 *                                 `await createAuthenticatedServerClient()`, imported
 *                                 from '@/lib/supabaseServerAuth'
 *
 * Gates are resolved by import binding, so an alias passes and a lookalike fails.
 * OPTIONS is exempt (preflight). Any export shape the guard cannot read — a wrapper
 * (`export const POST = wrap(fn)`), `export { h as POST }`, `export *`, `export default`,
 * `export import POST = ...`, CommonJS `exports.POST =` / `module.exports =` — fails,
 * rather than being skipped. A gate name redeclared inside the handler is not a gate, and
 * the cookie client must be a `const`.
 *
 * Not checked: that the handler acts on the gate's result, or that the gate runs before
 * the work (`await spend(); await getUser()` passes). Per-route tests cover the 401.
 *
 * Text-only: it parses the files with the TypeScript compiler and imports no route, so it
 * reaches no network.
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import * as ts from 'typescript';

const ROOT = join(__dirname, '..', '..', '..', '..');
const V6_DIR = join(ROOT, 'app', 'api', 'v6');

const CHECKED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const EXEMPT_METHODS = new Set(['OPTIONS']);
const ROUTE_FILE = /^route\.(ts|tsx|js|mjs)$/;

/** Gate functions, by the module they must be imported from. */
const GATE_IMPORTS: Record<string, string> = {
  getUser: '@/lib/auth',
  requireAdmin: '@/lib/admin/requireAdminRoute',
};
const AUTH_CLIENT_IMPORT = { name: 'createAuthenticatedServerClient', from: '@/lib/supabaseServerAuth' };

/**
 * Floor by name: every surviving v6 route must be found and scanned, so a moved
 * folder or a broken walk cannot turn this green by scanning nothing.
 */
const REQUIRED_FILES = [
  'app/api/v6/agents/[agentId]/executions/[executionId]/route.ts',
  'app/api/v6/behavior-rules/route.ts',
  'app/api/v6/compile-workflow/route.ts',
  'app/api/v6/data-decisions/[id]/respond/route.ts',
  'app/api/v6/data-decisions/route.ts',
  'app/api/v6/execute-test/route.ts',
  'app/api/v6/generate-ir-intent-contract/route.ts',
  'app/api/v6/generate-semantic-grounded/route.ts',
  'app/api/v6/insights/[id]/apply/route.ts',
  'app/api/v6/insights/[id]/route.ts',
  'app/api/v6/insights/route.ts',
];
const MIN_HANDLERS = 15; // 11 files: 1+2+1+1+2+1+1+1+1+3+1 on 2026-12-12

export interface RouteCheck {
  handlers: string[];
  violations: string[];
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node)
  );
}

/** Visit every node in the handler's own body, stopping at nested function-likes. */
function walkOwnBody(body: ts.Node, visit: (node: ts.Node) => void): void {
  const step = (node: ts.Node) => {
    if (isFunctionLike(node)) return;
    visit(node);
    ts.forEachChild(node, step);
  };
  ts.forEachChild(body, step);
  // A concise arrow body is itself an expression: visit it too.
  if (!ts.isBlock(body)) visit(body);
}

function collectBindingNames(name: ts.BindingName, into: Set<string>): void {
  if (ts.isIdentifier(name)) {
    into.add(name.text);
    return;
  }
  for (const el of name.elements) {
    if (!ts.isOmittedExpression(el)) collectBindingNames(el.name, into);
  }
}

/** Names the handler declares itself (params, locals, nested function/class names). */
function namesDeclaredIn(fn: ts.SignatureDeclaration & { body?: ts.Node }): Set<string> {
  const names = new Set<string>();
  for (const p of fn.parameters) collectBindingNames(p.name, names);
  if (!fn.body) return names;
  const step = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)) collectBindingNames(node.name, names);
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) names.add(node.name.text);
    if (isFunctionLike(node)) return;
    ts.forEachChild(node, step);
  };
  ts.forEachChild(fn.body, step);
  return names;
}

function isCommonJsExport(expr: ts.Expression): boolean {
  // exports.X / module.exports / module.exports.X
  if (!ts.isPropertyAccessExpression(expr)) return false;
  const target = expr.expression;
  if (ts.isIdentifier(target) && target.text === 'exports') return true;
  if (ts.isIdentifier(target) && target.text === 'module' && expr.name.text === 'exports') return true;
  return isCommonJsExport(target);
}

function hasExportModifier(node: ts.Node): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return !!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function hasDefaultModifier(node: ts.Node): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return !!mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
}

function unwrapAwait(expr: ts.Expression): ts.Expression | undefined {
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return ts.isAwaitExpression(e) ? e.expression : undefined;
}

/** Check one route file's source. Exported for the self-tests below. */
export function checkRouteSource(fileName: string, source: string): RouteCheck {
  const kind = /\.tsx$/.test(fileName) ? ts.ScriptKind.TSX : /\.m?js$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);

  // local name -> gate kind, from value imports of the right modules only.
  const gateLocals = new Map<string, string>();
  const authClientLocals = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const from = stmt.moduleSpecifier.text;
    const clause = stmt.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const named = clause.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue; // namespace / default: fail closed
    for (const spec of named.elements) {
      if (spec.isTypeOnly) continue;
      const imported = (spec.propertyName ?? spec.name).text;
      const local = spec.name.text;
      if (GATE_IMPORTS[imported] === from) gateLocals.set(local, imported);
      if (imported === AUTH_CLIENT_IMPORT.name && from === AUTH_CLIENT_IMPORT.from) authClientLocals.add(local);
    }
  }

  const handlers: string[] = [];
  const violations: string[] = [];

  const isGated = (fn: ts.SignatureDeclaration & { body?: ts.Node }): boolean => {
    const body = fn.body;
    if (!body) return false;
    // A gate name the handler redeclares (param, local) is not the imported gate.
    const shadowed = namesDeclaredIn(fn);
    // Pass 1: `const` identifiers bound in this handler to `await createAuthenticatedServerClient()`.
    const clients = new Set<string>();
    walkOwnBody(body, (node) => {
      if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) return;
      const list = node.parent;
      if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const)) return;
      const inner = unwrapAwait(node.initializer);
      if (
        inner &&
        ts.isCallExpression(inner) &&
        ts.isIdentifier(inner.expression) &&
        authClientLocals.has(inner.expression.text) &&
        !shadowed.has(inner.expression.text)
      ) {
        clients.add(node.name.text);
      }
    });
    // Pass 2: a gate call.
    let gated = false;
    walkOwnBody(body, (node) => {
      if (gated || !ts.isCallExpression(node)) return;
      const callee = node.expression;
      if (ts.isIdentifier(callee) && gateLocals.has(callee.text) && !shadowed.has(callee.text)) {
        gated = true;
        return;
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'getUser' &&
        ts.isPropertyAccessExpression(callee.expression) &&
        callee.expression.name.text === 'auth' &&
        ts.isIdentifier(callee.expression.expression) &&
        clients.has(callee.expression.expression.text)
      ) {
        gated = true;
      }
    });
    return gated;
  };

  const checkHandler = (name: string, fn: ts.SignatureDeclaration & { body?: ts.Node }) => {
    handlers.push(name);
    if (!fn.body) violations.push(`${name}: has no body to check`);
    else if (!isGated(fn)) violations.push(`${name}: no auth gate in the handler's own body`);
  };

  for (const stmt of sf.statements) {
    // export default ... / export = ...
    if (ts.isExportAssignment(stmt)) {
      violations.push('export default / export = : cannot verify a gate; export named handlers');
      continue;
    }
    if (hasExportModifier(stmt) && hasDefaultModifier(stmt)) {
      violations.push('export default: cannot verify a gate; export named handlers');
      continue;
    }

    // export import POST = impl.POST
    if (ts.isImportEqualsDeclaration(stmt) && hasExportModifier(stmt)) {
      violations.push(`export import ${stmt.name.text} = ... : cannot verify a gate; export named handlers`);
      continue;
    }

    // CommonJS: exports.POST = ... / module.exports = ... (a .js or .mjs route)
    if (
      ts.isExpressionStatement(stmt) &&
      ts.isBinaryExpression(stmt.expression) &&
      stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isCommonJsExport(stmt.expression.left)
    ) {
      violations.push('CommonJS export (exports.X / module.exports): cannot verify a gate; export named handlers');
      continue;
    }

    // export { a as POST } / export { POST } from '...' / export * from '...'
    if (ts.isExportDeclaration(stmt)) {
      if (stmt.isTypeOnly) continue;
      if (!stmt.exportClause) {
        violations.push('export * : cannot verify the handlers it re-exports');
        continue;
      }
      if (ts.isNamespaceExport(stmt.exportClause)) {
        violations.push('export * as ns : cannot verify the handlers it re-exports');
        continue;
      }
      for (const spec of stmt.exportClause.elements) {
        const exported = spec.name.text;
        if (CHECKED_METHODS.has(exported)) {
          handlers.push(exported);
          violations.push(`${exported}: exported via an export list — cannot verify; declare it as \`export async function ${exported}\``);
        }
      }
      continue;
    }

    if (!hasExportModifier(stmt)) continue;

    // export async function POST(...) { ... }
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const name = stmt.name.text;
      if (EXEMPT_METHODS.has(name) || !CHECKED_METHODS.has(name)) continue;
      checkHandler(name, stmt);
      continue;
    }

    // export const POST = async (...) => { ... }
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) {
          // export const { POST } = ... — cannot tell what it exports.
          violations.push('destructured export: cannot verify a gate');
          continue;
        }
        const name = decl.name.text;
        if (EXEMPT_METHODS.has(name) || !CHECKED_METHODS.has(name)) continue;
        const init = decl.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          checkHandler(name, init);
        } else {
          handlers.push(name);
          violations.push(`${name}: exported as a value that is not a function literal (a wrapper?) — cannot verify a gate`);
        }
      }
    }
  }

  return { handlers, violations };
}

function findRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      out.push(...findRouteFiles(full));
    } else if (ROUTE_FILE.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const toPosix = (p: string) => relative(ROOT, p).split(sep).join('/');

describe('every app/api/v6 handler has an auth gate', () => {
  const files = findRouteFiles(V6_DIR);
  const results = files.map((f) => ({ file: toPosix(f), ...checkRouteSource(f, readFileSync(f, 'utf8')) }));

  it('scans every surviving v6 route (floor by name)', () => {
    const scanned = new Set(results.map((r) => r.file));
    const missing = REQUIRED_FILES.filter((f) => !scanned.has(f));
    expect(missing).toEqual([]);
  });

  it('finds at least one handler in every required route', () => {
    const empty = results.filter((r) => REQUIRED_FILES.includes(r.file) && r.handlers.length === 0).map((r) => r.file);
    expect(empty).toEqual([]);
  });

  it(`finds at least ${MIN_HANDLERS} handlers`, () => {
    const total = results.reduce((n, r) => n + r.handlers.length, 0);
    expect(total).toBeGreaterThanOrEqual(MIN_HANDLERS);
  });

  it('has no ungated handler', () => {
    const failures = results.flatMap((r) => r.violations.map((v) => `${r.file} — ${v}`));
    expect(failures).toEqual([]);
  });
});

describe('the checker can fail (self-tests)', () => {
  const check = (src: string) => checkRouteSource('route.ts', src);
  const rejected = (src: string) => expect(check(src).violations.length).toBeGreaterThan(0);
  const accepted = (src: string) => {
    const r = check(src);
    expect(r.handlers.length).toBeGreaterThan(0);
    expect(r.violations).toEqual([]);
  };

  // ── must pass: one per gate shape, plus an alias ─────────────────────────
  it('accepts getUser() from @/lib/auth', () => {
    accepted(`import { getUser } from '@/lib/auth'
      export async function POST() { const u = await getUser(); if (!u) return 401 }`);
  });

  it('accepts an aliased getUser import', () => {
    accepted(`import { getUser as whoAmI } from '@/lib/auth'
      export async function POST() { try { await whoAmI() } catch {} }`);
  });

  it('accepts requireAdmin() from @/lib/admin/requireAdminRoute', () => {
    accepted(`import { requireAdmin } from '@/lib/admin/requireAdminRoute'
      export async function POST(req) { const gate = await requireAdmin(log); if (!gate.ok) return gate.response }`);
  });

  it('accepts the cookie client + .auth.getUser() shape', () => {
    accepted(`import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth'
      export async function GET() {
        const supabase = await createAuthenticatedServerClient();
        const { data: { user } } = await supabase.auth.getUser();
      }`);
  });

  it('accepts an arrow-function handler with a gate', () => {
    accepted(`import { getUser } from '@/lib/auth'
      export const POST = async () => { await getUser() }`);
  });

  it('does not count OPTIONS or non-handler exports', () => {
    const r = check(`export async function OPTIONS() { return 204 }
      export const dynamic = 'force-dynamic'
      export function helper() {}`);
    expect(r.handlers).toEqual([]);
    expect(r.violations).toEqual([]);
  });

  // ── must fail ────────────────────────────────────────────────────────────
  it('rejects a handler with no gate', () => {
    rejected(`export async function POST(req) { return run(await req.json()) }`);
  });

  it('rejects a gate that lives in a different function', () => {
    rejected(`import { getUser } from '@/lib/auth'
      async function check() { return getUser() }
      export async function POST() { await check() }`);
  });

  it('rejects getUser imported from the wrong module', () => {
    rejected(`import { getUser } from '@/lib/somewhere-else'
      export async function POST() { await getUser() }`);
  });

  it('rejects a locally declared lookalike getUser', () => {
    rejected(`function getUser() { return { id: 'x' } }
      export async function POST() { getUser() }`);
  });

  it('rejects a namespace import (fails closed)', () => {
    rejected(`import * as auth from '@/lib/auth'
      export async function POST() { await auth.getUser() }`);
  });

  it('rejects an ungated HEAD', () => {
    rejected(`export async function HEAD() { return spend() }`);
  });

  it('rejects a wrapper export', () => {
    rejected(`import { getUser } from '@/lib/auth'
      export const POST = wrap(async () => { await getUser() })`);
  });

  it('rejects service-role .auth.getUser() when the cookie client is imported but not used', () => {
    rejected(`import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth'
      import { supabaseServer } from '@/lib/supabaseServer'
      export async function GET() { await supabaseServer.auth.getUser() }`);
  });

  it('rejects a cookie client bound in a different function', () => {
    rejected(`import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth'
      let supabase
      async function init() { supabase = await createAuthenticatedServerClient() }
      export async function GET() { await supabase.auth.getUser() }`);
  });

  it('rejects a gate only inside a nested arrow function', () => {
    rejected(`import { getUser } from '@/lib/auth'
      export async function POST() { const later = async () => { await getUser() }; return spend() }`);
  });

  it('rejects an export list naming a handler', () => {
    rejected(`import { getUser } from '@/lib/auth'
      async function h() { await getUser() }
      export { h as POST }`);
  });

  it('rejects export import', () => {
    rejected(`import * as impl from './impl'
      export import POST = impl.POST`);
  });

  it('rejects CommonJS exports in a .js route', () => {
    const cjs = (src: string) => expect(checkRouteSource('route.js', src).violations.length).toBeGreaterThan(0);
    cjs(`exports.POST = async function () { return spend() }`);
    cjs(`module.exports = { POST: async () => spend() }`);
    cjs(`module.exports.POST = async () => spend()`);
  });

  it('rejects a gate name redeclared inside the handler', () => {
    rejected(`import { getUser } from '@/lib/auth'
      export async function POST() { const getUser = () => ({ id: 'x' }); getUser() }`);
    rejected(`import { getUser } from '@/lib/auth'
      export async function POST(getUser) { getUser() }`);
  });

  it('rejects a cookie client that is a let (can be reassigned)', () => {
    rejected(`import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth'
      import { supabaseServer } from '@/lib/supabaseServer'
      export async function GET() {
        let s = await createAuthenticatedServerClient();
        s = supabaseServer;
        await s.auth.getUser();
      }`);
  });

  it('rejects export * and export default', () => {
    rejected(`export * from './impl'`);
    rejected(`export default async function handler() {}`);
  });
});

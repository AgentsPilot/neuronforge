/**
 * No route under `app/api/stripe/` talks to the database directly.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY (legacy Stripe routes ruling, slice 2; CLAUDE.md rule 1)
 *
 * The four live legacy billing routes (cancel-subscription,
 * reactivate-subscription, invoices, create-portal) used to query
 * `user_subscriptions` and `ais_system_config` inline, three of them through a
 * module-level service-role client. They now go through
 * `UserSubscriptionRepository` and `ConfigRepository`; the webhook already did
 * (CF-5). This guard keeps every route in the folder that way: no `.from(`,
 * no `.rpc(` and no `createClient(` call in any `route.ts`.
 *
 * AST rather than regexes (the webhook's `routerPlacement.guard` precedent), so
 * a comment or a string naming those calls neither trips it nor satisfies it.
 * `Array.from(...)`, `Buffer.from(...)` and `Uint8Array.from(...)` are not
 * database calls and are exempt by their bare receiver.
 *
 * Local files only: no network, no Next, no Stripe.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';
import * as ts from 'typescript';

import { listSourceFiles } from '@/tests/helpers/guard-file-walk';

const ROOT = process.cwd();
const STRIPE_API = path.join(ROOT, 'app', 'api', 'stripe');
const ROUTE_FILE = /^route\.(ts|tsx|js|jsx|mjs|cjs)$/;

/** Receivers whose `.from(` builds a value, not a query. */
const NON_DB_FROM_RECEIVERS = new Set(['Array', 'Buffer', 'Uint8Array']);

/** Repo-relative, forward slashes, so a failure reads the same on Windows. */
const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');

/** Every direct-DB call in `source`, as `<call> (line N)`. */
function directDbCalls(fileName: string, source: string): string[] {
  const kind = /\.(tsx|jsx)$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];
  const at = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee)) {
        const name = callee.name.text;
        const receiver = callee.expression;
        const exempt =
          name === 'from' && ts.isIdentifier(receiver) && NON_DB_FROM_RECEIVERS.has(receiver.text);
        if ((name === 'from' || name === 'rpc' || name === 'createClient') && !exempt) {
          found.push(`.${name}( (line ${at(node)})`);
        }
      } else if (ts.isIdentifier(callee) && callee.text === 'createClient') {
        found.push(`createClient( (line ${at(node)})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('guard: app/api/stripe routes reach the database only through repositories', () => {
  it('self-test: catches each forbidden call, ignores comments, strings and value builders', () => {
    expect(directDbCalls('a.ts', "await db.from('user_subscriptions').select('*');")).toHaveLength(1);
    expect(directDbCalls('a.ts', "await supabase.rpc('increment');")).toHaveLength(1);
    expect(directDbCalls('a.ts', 'const c = createClient(url, key);')).toHaveLength(1);
    expect(directDbCalls('a.ts', 'const c = supabaseJs.createClient(url, key);')).toHaveLength(1);
    // Chained: `.from(` deeper in an expression is still a call.
    expect(directDbCalls('a.ts', "(await getClient()).from('t').update({});")).toHaveLength(1);

    // Comments and strings never count.
    expect(directDbCalls('a.ts', "// supabase.from('t') and .rpc( and createClient(\nconst x = 1;")).toEqual([]);
    expect(directDbCalls('a.ts', "const s = \"db.from('t') createClient()\";")).toEqual([]);

    // Value builders named `from` are not database calls.
    expect(directDbCalls('a.ts', 'const a = Array.from(items);')).toEqual([]);
    expect(directDbCalls('a.ts', "const b = Buffer.from('x', 'utf8');")).toEqual([]);
    expect(directDbCalls('a.ts', 'const u = Uint8Array.from([1, 2]);')).toEqual([]);
  });

  it('no route.ts under app/api/stripe/ calls .from(, .rpc( or createClient(', () => {
    const routes = listSourceFiles(ROOT, STRIPE_API, ROUTE_FILE);

    // Non-vacuous: a wrong cwd or a renamed folder must not pass on an empty
    // list. Eight route files exist today, the webhook among them.
    expect(routes.length).toBeGreaterThanOrEqual(8);
    expect(routes.map(rel)).toContain('app/api/stripe/webhook/route.ts');

    const offenders = routes.flatMap((file) =>
      directDbCalls(file, fs.readFileSync(file, 'utf8')).map((call) => `${rel(file)}: ${call}`)
    );
    expect(offenders).toEqual([]);
  });
});

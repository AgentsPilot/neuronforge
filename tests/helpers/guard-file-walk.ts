/**
 * The file walker shared by the repo's source-scanning guards.
 *
 * ── Why it lives here ─────────────────────────────────────────────────────
 * It used to be a private `walk` inside
 * `lib/admin/__tests__/admin-authz-surface.guard.test.ts`, and other guards
 * carried their own copies. One of those copies skipped `build`, `dist` and
 * `coverage` at EVERY depth, which is the admin guard's QA D3 bug: `build` is
 * an ordinary route segment, so `app/api/x/build/route.ts` was invisible.
 * Another copy of "which directories count" is how that class comes back, so
 * there is one, here (identity sweep Slice A, SA condition G2).
 *
 * ── The rule ──────────────────────────────────────────────────────────────
 * Tool output that can appear at any depth is skipped by name
 * (`SKIP_ANY_DEPTH`). Build output is skipped ONLY as a direct child of the
 * root the caller passes in (`SKIP_AT_ROOT_ONLY`). The root is a parameter, not
 * a module constant, so a guard can run the same walker over a temporary tree
 * in its negative control and get the same depth rule.
 *
 * ── The independent listing ───────────────────────────────────────────────
 * `listEveryFileUnconditionally` shares NO code with `listSourceFiles`. Guards
 * compare the two: if they shared code, a skip-list bug would move both sides
 * together and the equality would prove nothing. Keep it that way; the admin
 * guard asserts it on this function's source text.
 */

import fs from 'fs';
import path from 'path';

/** Tool directories, skipped wherever they appear. */
export const SKIP_ANY_DEPTH: ReadonlySet<string> = new Set(['node_modules', '.git', '.next', '.claude']);

/** Build output, skipped only as a direct child of the walk's root. */
export const SKIP_AT_ROOT_ONLY: ReadonlySet<string> = new Set(['dist', 'build', 'coverage', 'out', '.vercel']);

/**
 * Every file under `dir` whose NAME matches `exts`, as absolute paths.
 *
 * `root` decides where "root-only" applies: a `build` directory directly under
 * `root` is skipped, a `build` directory anywhere deeper is walked.
 */
export function listSourceFiles(root: string, dir: string, exts: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  const rootResolved = path.resolve(root);
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_ANY_DEPTH.has(e.name)) return [];
      const isRootChild = path.resolve(path.dirname(full)) === rootResolved;
      if (isRootChild && SKIP_AT_ROOT_ONLY.has(e.name)) return [];
      return listSourceFiles(root, full, exts);
    }
    return exts.test(e.name) ? [full] : [];
  });
}

/**
 * An INDEPENDENT enumeration of every file under `dir`, with no skip logic.
 *
 * Only point it at a directory that holds no `node_modules` (for example
 * `app/` or `app/admin`).
 */
export function listEveryFileUnconditionally(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const found: string[] = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else found.push(full);
    }
  }
  return found;
}

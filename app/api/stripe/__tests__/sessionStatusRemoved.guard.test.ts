/**
 * The legacy Stripe `session-status` route stays deleted.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT WAS DELETED (legacy Stripe routes ruling, slice 1, finding S-B)
 *
 * It took a checkout session id from the query string, with no auth check and
 * no Zod, retrieved that platform checkout session from Stripe, and returned
 * its status, the PAYER'S EMAIL and the payment status, putting raw error text
 * in the response on failure. Session ids show up in return URLs (browser
 * history, shared links), so anyone holding one could read who paid. Nothing
 * in the app called it.
 *
 * Nothing is lost: the Business OS checkout return marker, the bounded server
 * re-read and the nightly billing reconcile cover the "payment went through
 * but the app doesn't know" need (workplan
 * LEGACY_STRIPE_SLICE1_SESSION_STATUS_DELETE_WORKPLAN.md, L-7 check).
 *
 * WHAT THIS HOLDS
 *
 *   · no route file in that folder, under any extension Next would serve;
 *   · no file under app/, components/, hooks/ or lib/ names the old path, so
 *     a caller cannot be added that 404s, and a re-added route is caught by
 *     the first assertion.
 *
 * A source scan, local files only: no network, no Next, no Stripe. The needle
 * is built from parts so this file never matches itself.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const ROUTE_DIR = path.join(ROOT, 'app', 'api', 'stripe', 'session-status');
const NEEDLE = ['', 'api', 'stripe', 'session-status'].join('/');

const SCAN_DIRS = ['app', 'components', 'hooks', 'lib'];
const SKIP_DIRS = new Set(['node_modules', '.next', '.claude', '.git', 'coverage']);
const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']);

/** Every text source file under `dir`, skipping build output and worktrees. */
function walk(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // A missing top-level dir (e.g. no hooks/) cannot hold a reference.
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
}

/** Repo-relative, forward slashes, so a failure reads the same on Windows. */
const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');

describe('the session-status route stays deleted', () => {
  it('has no route file', () => {
    const routeFiles = ['route.ts', 'route.tsx', 'route.js', 'route.jsx', 'route.mjs', 'route.cjs']
      .map(name => path.join(ROUTE_DIR, name))
      .filter(file => fs.existsSync(file));
    expect(routeFiles.map(rel)).toEqual([]);
  });

  it('is named by no file under app/, components/, hooks/ or lib/', () => {
    const files: string[] = [];
    for (const dir of SCAN_DIRS) walk(path.join(ROOT, dir), files);

    // An empty walk (wrong cwd, renamed dirs) would pass vacuously. The
    // webhook route is a known file the walk must reach.
    expect(files.length).toBeGreaterThan(100);
    expect(files.map(rel)).toContain('app/api/stripe/webhook/route.ts');

    // Line endings do not matter to a substring search on a one-line needle,
    // so CRLF files need no normalising.
    const offenders = files.filter(file => fs.readFileSync(file, 'utf8').includes(NEEDLE)).map(rel);
    expect(offenders).toEqual([]);
  });
});

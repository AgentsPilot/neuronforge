/**
 * One writer per store (Learning Loop Phase A, workplan §3.7, SA R-1 and the
 * architectural-risk row "a second gate creeping back").
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Any `.from('client_send_decisions')` outside `ClientSendDecisionRepository`,
 * any `.from('owner_insight_history')` outside `OwnerReactionRepository`, or
 * (Phase B, B-4) any `.from('advisor_quiet_state')` outside
 * `AdvisorQuietStateRepository`, fails. A second writer of the decision store is how a second gate starts:
 * a path that records its own "already sent" and stops asking the claim.
 *
 * Product code only (lib, app, components, hooks). `scripts/` is allow-listed with
 * its reason: dev tooling and the generated cleanup SQL name the tables as
 * text, never through a client. Comments are stripped before the scan, so a
 * file explaining the rule does not break it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = process.cwd();

const STORES: Readonly<Record<string, string>> = {
  client_send_decisions: 'lib/repositories/ClientSendDecisionRepository.ts',
  owner_insight_history: 'lib/repositories/OwnerReactionRepository.ts',
  /* Learning Loop Phase B, B-4 (20261152): whether the advisor keeps quiet about a type. */
  advisor_quiet_state: 'lib/repositories/AdvisorQuietStateRepository.ts',
};

function productFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = join(dir, name);
      if (name === 'node_modules' || name === '__tests__' || name === '__mocks__') continue;
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(relative(ROOT, join(ROOT, path)));
    }
  };
  /* `hooks` too (SA B-4 suggestion): a table with an owner SELECT policy is readable from the browser client. */
  for (const root of ['lib', 'app', 'components', 'hooks']) walk(root);
  return out;
}

/** Comments out, so prose naming a table is not a query. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

function offenders(files: readonly string[], textOf: (file: string) => string): string[] {
  const found: string[] = [];
  for (const file of files) {
    const text = code(textOf(file));
    for (const [table, owner] of Object.entries(STORES)) {
      const query = new RegExp(`\\.from\\(\\s*['"\`]${table}['"\`]\\s*\\)`);
      if (query.test(text) && file !== owner) found.push(`${file} -> ${table}`);
    }
  }
  return found;
}

describe('one writer per store', () => {
  const files = productFiles();

  it('scans a non-trivial tree', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('each store is reached only through its repository', () => {
    expect(offenders(files, file => readFileSync(join(ROOT, file), 'utf8'))).toEqual([]);
  });

  it('each owning repository does reach its store (the check is not vacuous)', () => {
    for (const [table, owner] of Object.entries(STORES)) {
      expect([owner, readFileSync(join(ROOT, owner), 'utf8').includes(`.from('${table}')`)]).toEqual([owner, true]);
    }
  });

  it('fixture: a route writing a decision row directly fails', () => {
    const fixture = "await supabaseServer.from('client_send_decisions').insert({ decision: 'pass' });";
    expect(offenders(['app/api/some/route.ts'], () => fixture)).toEqual(['app/api/some/route.ts -> client_send_decisions']);
  });

  it('fixture: a route writing quiet state directly fails (Phase B, B-4)', () => {
    const fixture = "await supabaseServer.from('advisor_quiet_state').update({ state: 'shown' });";
    expect(offenders(['app/api/business-os/insights/quiet/route.ts'], () => fixture)).toEqual([
      'app/api/business-os/insights/quiet/route.ts -> advisor_quiet_state',
    ]);
  });

  it('fixture: a comment naming the table is not a query', () => {
    const fixture = "// never call .from('client_send_decisions') here\nexport const x = 1;";
    expect(offenders(['lib/x.ts'], () => fixture)).toEqual([]);
  });
});

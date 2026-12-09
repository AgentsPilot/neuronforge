/**
 * No product path deletes single `insights` rows (Learning Loop Phase B slice
 * B-0, risk G-5, SA ruling SB-8, SA WR-10).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY. `owner_insight_history.insight_id` is `ON DELETE CASCADE` to `insights`
 * (20260801). Deleting one insight would silently erase the owner's reactions
 * to it, which the learning loop and its admin measures read. SA checked the
 * tree: the only deletes of `insights` are whole-account ones (the purge
 * `reset` level, the operator test-account cleanup, account deletion through
 * the `auth.users` cascade), which erase the history anyway. Risk accepted, on
 * the condition that it stays true. This guard is that condition: a future
 * per-insight delete fails here and has to come back to SA.
 *
 * WHAT IT CHECKS. Every query CHAIN in `lib/`, `app/`, `components/` and
 * `hooks/` that starts at `.from(<insights>)` must not reach `.delete(`.
 * `<insights>` is the literal `'insights'` (any quote) or an identifier whose
 * value in the same file is that literal (`const TABLE = 'insights'`,
 * `tableName = 'insights'`, `INSIGHTS: 'insights'`).
 *
 * PER CHAIN, NOT PER FILE (WR-10). A chain runs from its `.from(` to the end
 * of its statement: the first `;` at its own nesting depth, a bracket that
 * closes the expression it sits in, or the next `.from(` at its own depth. So a file that reads
 * `insights` in one chain and deletes `insight_automations` in another
 * (`AutomationManager.ts` today) passes.
 *
 * OUT OF SCOPE, ON PURPOSE.
 *   · `lib/business-os/purge/`: the whole-account engine, its own guards.
 *   · Test files: a mock chain is not a deletion path (SB-8 says product code).
 *   · A table name computed at run time (`.from(table)` from a list): no source
 *     scan can resolve it; the purge descriptors and `no-deletion-paths` own
 *     the generic delete surface.
 *   · `owner_insight_history` itself: the cascade is the risk, not a direct
 *     history delete, and no such path exists either.
 *   · A builder split across statements (`const q = db.from('insights');`
 *     then `q.delete()`), and a delete inside SQL (an `.rpc()` function or a
 *     migration): neither is a `.from(` chain. None exists today (SA B-0 code
 *     review); a new one is a schema or pattern change and comes to SA anyway.
 *
 * Comments are stripped first (line comments before block comments, the
 * order `no-deletion-paths.guard.test.ts` proved), so documentation cannot
 * match. A primitive inside a string literal still counts. Fixtures below
 * prove every rule can fail.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');
const SCAN_ROOTS = ['lib', 'app', 'components', 'hooks'];
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'dist', 'build', 'coverage']);
const EXEMPT_PREFIX = 'lib/business-os/purge/';
const TABLE = 'insights';

const rel = (f: string) => path.relative(REPO_ROOT, f).split(path.sep).join('/');

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP_DIRS.has(e.name)) return [];
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

const isTestFile = (file: string) => /(^|\/)__tests__\//.test(file) || /\.test\.tsx?$/.test(file);

/** Line comments first, then block comments (see the header). */
function stripComments(source: string): string {
  return source.replace(/^[ \t]*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

const ESCAPE = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Identifiers that hold the table name as a literal in this file. */
function tableAliases(code: string, table: string): Set<string> {
  const aliases = new Set<string>();
  const re = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*(?::\\s*[\\w$<>\\[\\]| ]+)?\\s*[:=]\\s*['"\`]${ESCAPE(table)}['"\`]`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) aliases.add(m[1]);
  return aliases;
}

/**
 * Every `.from(` chain in `code`: the argument text and the chain body up to
 * the end of its statement (see the header for where a chain ends).
 */
export function chainsIn(code: string): Array<{ arg: string; body: string }> {
  const starts: Array<{ index: number; argStart: number }> = [];
  const fromRe = /\.from\s*(?:<[^>()]*>)?\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = fromRe.exec(code)) !== null) starts.push({ index: m.index, argStart: m.index + m[0].length });

  const startAt = new Set(starts.map((s) => s.index));

  return starts.map((start) => {
    // The argument: up to the paren that closes `.from(`.
    let depth = 1;
    let j = start.argStart;
    while (j < code.length && depth > 0) {
      const c = code[j];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      j++;
    }
    const arg = code.slice(start.argStart, j - 1).trim();
    // The rest of the chain, at the chain's own depth.
    let level = 0;
    let k = j;
    for (; k < code.length; k++) {
      // Another chain at this chain's own depth starts a new statement. One
      // nested deeper (`.in('id', Array.from(ids))`) is part of this chain.
      if (level === 0 && startAt.has(k)) break;
      const c = code[k];
      if (c === '(' || c === '{' || c === '[') level++;
      else if (c === ')' || c === '}' || c === ']') {
        if (level === 0) break; // closes the expression the chain sits in
        level--;
      } else if (c === ';' && level === 0) break;
    }
    return { arg, body: code.slice(j, k) };
  });
}

/** Does this `.from(` argument name the table (literally or through a same-file alias)? */
function namesTable(arg: string, aliases: ReadonlySet<string>, table: string): boolean {
  if (new RegExp(`^['"\`]${ESCAPE(table)}['"\`]$`).test(arg)) return true;
  const last = arg.split('.').pop() ?? '';
  return /^[A-Za-z_$][\w$]*$/.test(last) && aliases.has(last);
}

/** Chains in `code` that start at the table and reach `.delete(`. */
export function deletingChains(code: string, table: string = TABLE): string[] {
  const stripped = stripComments(code);
  const aliases = tableAliases(stripped, table);
  return chainsIn(stripped)
    .filter((c) => namesTable(c.arg, aliases, table) && /\.delete\s*\(/.test(c.body))
    .map((c) => `.from(${c.arg})${c.body.slice(0, 80)}`);
}

/** How many chains in `code` start at the table at all (for the "it ran" floor). */
function tableChainCount(code: string, table: string = TABLE): number {
  const stripped = stripComments(code);
  const aliases = tableAliases(stripped, table);
  return chainsIn(stripped).filter((c) => namesTable(c.arg, aliases, table)).length;
}

const SELF = 'lib/business-os/insight/__tests__/noPerInsightDelete.guard.test.ts';

const SCANNED = SCAN_ROOTS.flatMap((r) => walk(path.join(REPO_ROOT, r)))
  .map((f) => ({ file: rel(f), full: f }))
  .filter((f) => f.file !== SELF && !isTestFile(f.file) && !f.file.startsWith(EXEMPT_PREFIX))
  .map((f) => ({ file: f.file, code: fs.readFileSync(f.full, 'utf-8') }));

describe('G-5 (SB-8): no product path deletes single insights', () => {
  describe('the guard actually ran', () => {
    it('scanned a plausible number of files', () => {
      expect(SCANNED.length).toBeGreaterThan(1000);
    });

    it('found the known readers of insights (the table match works on the real tree)', () => {
      const readers = SCANNED.filter((s) => tableChainCount(s.code) > 0).map((s) => s.file);
      expect(readers).toEqual(
        expect.arrayContaining([
          'lib/business-os/insight/repository/InsightRepository.ts',
          'lib/business-os/insight/automation/AutomationManager.ts',
        ])
      );
      const chains = SCANNED.reduce((n, s) => n + tableChainCount(s.code), 0);
      expect(chains).toBeGreaterThan(10);
    });
  });

  it('no chain from insights reaches .delete( outside the purge engine', () => {
    const offenders = SCANNED.flatMap((s) => deletingChains(s.code).map((chain) => `${s.file}: ${chain}`));
    expect(offenders).toEqual([]);
  });

  it('AutomationManager.ts reads insights and deletes insight_automations, and passes (WR-10)', () => {
    const file = SCANNED.find((s) => s.file === 'lib/business-os/insight/automation/AutomationManager.ts');
    expect(file).toBeDefined();
    const code = stripComments(file!.code);
    expect(code).toMatch(/\.from\(\s*'insights'\s*\)/);
    expect(deletingChains(file!.code, 'insight_automations').length).toBeGreaterThan(0);
    expect(deletingChains(file!.code)).toEqual([]);
  });

  describe('the guard can actually fail (fixtures)', () => {
    it('a literal-table delete is caught', () => {
      const code = `await supabase.from('insights').delete().eq('id', id).eq('user_id', userId);`;
      expect(deletingChains(code)).toHaveLength(1);
    });

    it('a delete several lines down the same chain is caught', () => {
      const code = [
        'const { error } = await this.supabase',
        '  .from("insights")',
        '  .select("id")',
        '  .eq("user_id", userId)',
        '  .delete()',
        '  .in("id", ids.map((x) => { return x; }));',
      ].join('\n');
      expect(deletingChains(code)).toHaveLength(1);
    });

    it('a nested Array.from( inside the chain does not end it', () => {
      const code = "await supabase.from('insights').in('id', Array.from(ids)).delete();";
      expect(deletingChains(code)).toHaveLength(1);
    });

    it('the constant-table form is caught', () => {
      const code = [
        "const INSIGHTS_TABLE = 'insights';",
        'export async function drop(id: string) {',
        '  return supabase.from(INSIGHTS_TABLE).delete().eq("id", id);',
        '}',
      ].join('\n');
      expect(deletingChains(code)).toHaveLength(1);
    });

    it('the member-constant form is caught', () => {
      const code = [
        'class Repo {',
        "  private readonly tableName: string = 'insights';",
        '  drop(id: string) { return this.supabase.from(this.tableName).delete().eq("id", id); }',
        '}',
      ].join('\n');
      expect(deletingChains(code)).toHaveLength(1);
    });

    it('a delete inside a string literal still counts', () => {
      const code = "const q = \"supabase.from('insights').delete()\";";
      expect(deletingChains(code)).toHaveLength(1);
    });
  });

  describe('true negatives (WR-10: per chain, not per file)', () => {
    it('insights read in one chain, insight_automations deleted in another, passes', () => {
      const code = [
        "const { data } = await supabase.from('insights').select('id').eq('user_id', userId);",
        "await supabase.from('insight_automations').delete().eq('id', automationId).eq('user_id', userId);",
      ].join('\n');
      expect(deletingChains(code)).toEqual([]);
    });

    it('a read chain passed as an argument does not run into a later delete', () => {
      const code = [
        "const rows = await Promise.all([supabase.from('insights').select('id')]);",
        "other.delete(rows)",
      ].join('\n');
      expect(deletingChains(code)).toEqual([]);
    });

    it('a delete named only in a comment does not count', () => {
      const code = [
        "// supabase.from('insights').delete()",
        "/* supabase.from('insights').delete() */",
        "const x = supabase.from('insights').select('id');",
      ].join('\n');
      expect(deletingChains(code)).toEqual([]);
    });

    it('a different table whose name starts with insights does not count', () => {
      const code = "await supabase.from('insights_archive').delete().eq('id', id);";
      expect(deletingChains(code)).toEqual([]);
    });
  });
});

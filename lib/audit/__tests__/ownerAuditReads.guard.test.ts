/**
 * Owner-read guard for `audit_trail` (credit deduction BD-26; workplan
 * BUSINESS_OS_BD26_OWNER_AUDIT_HIDING_WORKPLAN.md §4, SA W26-6).
 *
 * Owner-hidden entries (lib/audit/ownerVisibility.ts) are left out by two
 * readers: the owner RLS policy and AuditTrailRepository.listOwnerEntries. The
 * data export routes (the zip routes since DE-9) read NO audit rows at all since DE-1
 * (BUSINESS_OS_DATA_EXPORT_DE1_WORKPLAN.md §3.6: activity left the export,
 * DX-1d), and its read method `listOwnerEntriesForExport` was deleted; a check
 * below keeps the route from reading them again. A NEW owner-facing reader of
 * the table would not know the rule, so this guard fails on any `'audit_trail'` / `"audit_trail"` /
 * `` `audit_trail` `` string literal in application code (comments do not
 * count) outside the allow-list below. It matches the literal, not only
 * `from('audit_trail')`, because ArchiveRepository reaches the table through a
 * constant and a future reader could do the same.
 *
 * Adding a file to the allow-list is a review decision: it must be an admin
 * read behind `requireAdmin`, a server-side write, or a reader that applies
 * both owner exclusions.
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

const ROOT = process.cwd();
const SCAN_DIRS = ['app', 'components', 'hooks', 'lib'];
const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

/** Files allowed to name the table (W26-6 b), with why. */
const ALLOWED_FILES: Record<string, string> = {
  'lib/repositories/AuditTrailRepository.ts': 'the owner read applies the BD-26 exclusions; admin methods are pinned to app/api/admin/**',
  'lib/services/AuditTrailService.ts': 'the server-side writer; query() / exportUserData() carry a CALLER CONTRACT and have no production caller',
  'lib/repositories/ArchiveRepository.ts': 'archives rows server-side; archived_records has no client policy',
  'lib/archiving/config.ts': 'archive source configuration, not a read',
  'lib/business-os/purge/descriptors.ts': 'purge descriptor, not an owner read',
  'hooks/useLatestArchiveCutoff.ts': 'an archive source key sent to an admin route, not a read',
  'lib/repositories/AdminIssueReportsRepository.ts': 'an ADMIN read (service role, cross-account), not an owner read: the "by {name}" lines of the admin Issue reports drawer; its only callers are app/api/admin/** behind requireAdmin, pinned by its own source guard (issue reporting admin side, SA Q-S6)',
  'lib/business-os/credits/aiActivity.ts': 'an archive source key passed to ArchiveRepository for the cutoff, not a read; its only caller is app/api/admin/business-os/ai-activity behind requireAdmin (admin AI Activity B1b)',
};

/**
 * The data export routes. NOT allow-listed, and since DE-1 the export reads no
 * audit rows at all (DX-1d): neither names the table nor calls
 * `auditTrailRepository`. Their own `DATA_EXPORT_*` entries are WRITES
 * (`AuditTrail.log` / `logAndFlush`), which do not count.
 *
 * Data export DE-9 (SA C-2): re-pointed from the retired JSON route
 * (app/api/user/data-export/route.ts) to the two zip routes that replaced it:
 * the start + "Last export" status route (POST and GET) and "Download again".
 *
 * MX-3.1 (2026-10-30): re-pointed from the deleted ZIP routes to the module
 * export request route (it writes DATA_EXPORT_REQUESTED) and, as its own case
 * below, its worker cron (SA MX-3.1 required change 2).
 */
const DATA_EXPORT_ROUTES = ['app/api/business-os/export-requests/route.ts'];

/**
 * The module export worker cron (MX-3b). It writes no audit row itself (the
 * worker does, and the module-wide rule below covers the worker), so its
 * non-vacuity is that it runs the worker.
 */
const DATA_EXPORT_WORKER_CRON = 'app/api/cron/data-export-modules/route.ts';

/**
 * Data export DE-2 (DE-1 SA S-1): the export's own module is held to the same
 * rule as the route, because since DE-1 the route only runs the sections in
 * lib/business-os/data-export/ and a reader added there would bypass a
 * route-only check. Every non-test file under it.
 */
const DATA_EXPORT_MODULE_DIR = 'lib/business-os/data-export/';

const isAdminApi = (file: string) => file.startsWith('app/api/admin/');

function walk(dir: string): string[] {
  let out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(walk(full));
    else if (CODE_FILE.test(name) && !/\.(test|spec)\.[jt]sx?$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * The string literals of a source file, comments skipped. A small scanner:
 * quotes, escapes, template literals with `${ … }` code inside, line and block
 * comments. Regex literals are not special-cased; a `//` inside one at worst
 * hides the rest of that line, which cannot turn a real literal into a miss of
 * `'audit_trail'` written on its own line.
 */
function stringLiteralsOf(source: string): string[] {
  const literals: string[] = [];
  // Stack of contexts: 'code' (with the brace depth that ends a template `${`) or 'template'.
  const stack: Array<{ kind: 'code'; depth: number } | { kind: 'template'; text: string }> = [{ kind: 'code', depth: 0 }];
  let i = 0;
  while (i < source.length) {
    const top = stack[stack.length - 1];
    const ch = source[i];
    if (top.kind === 'template') {
      if (ch === '\\') {
        top.text += source.slice(i, i + 2);
        i += 2;
      } else if (ch === '`') {
        literals.push(top.text);
        stack.pop();
        i += 1;
      } else if (ch === '$' && source[i + 1] === '{') {
        stack.push({ kind: 'code', depth: 0 });
        i += 2;
      } else {
        top.text += ch;
        i += 1;
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
    } else if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (ch === "'" || ch === '"') {
      let text = '';
      let j = i + 1;
      while (j < source.length && source[j] !== ch && source[j] !== '\n') {
        if (source[j] === '\\') {
          text += source.slice(j, j + 2);
          j += 2;
        } else {
          text += source[j];
          j += 1;
        }
      }
      literals.push(text);
      i = j + 1;
    } else if (ch === '`') {
      stack.push({ kind: 'template', text: '' });
      i += 1;
    } else if (ch === '{') {
      top.depth += 1;
      i += 1;
    } else if (ch === '}') {
      if (top.depth === 0 && stack.length > 1) stack.pop();
      else top.depth -= 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  return literals;
}

/** Source with comments removed (string contents kept), for the data-export check. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/**
 * The data export reads no audit rows: no repository call, no table name
 * (DE-1). DE-2 (SA-Q10) widens it to the ARCHIVED owner history too:
 * `archived_records` and `archiveRepository` hold the same activity (DX-1d,
 * BD-26).
 */
const AUDIT_READ_CALLS = ['auditTrailRepository', 'archiveRepository'];
const AUDIT_TABLES = ['audit_trail', 'archived_records'];
function readsNoAuditRows(source: string): boolean {
  const code = withoutComments(source);
  const literals = stringLiteralsOf(source);
  return !AUDIT_READ_CALLS.some((call) => code.includes(call)) && !AUDIT_TABLES.some((table) => literals.includes(table));
}

/** The guard's verdict for one file. */
function violation(file: string, source: string): string | null {
  if (!stringLiteralsOf(source).includes('audit_trail')) return null;
  if (isAdminApi(file) || file in ALLOWED_FILES) return null;
  return `${file} names audit_trail outside the owner-read allow-list (BD-26: an owner-facing read must exclude OWNER_HIDDEN_ENTITY_TYPES)`;
}

const files = SCAN_DIRS.flatMap((dir) => walk(join(ROOT, dir))).map((full) => ({
  file: relative(ROOT, full).split(sep).join('/'),
  source: readFileSync(full, 'utf8'),
}));

describe('owner reads of audit_trail (BD-26, W26-6)', () => {
  it('scans a meaningful number of files', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('no file outside the allow-list names the table in code', () => {
    const violations = files.map(({ file, source }) => violation(file, source)).filter((v): v is string => v !== null);
    expect(violations).toEqual([]);
  });

  it('every allow-listed file still names the table (no stale entry)', () => {
    for (const allowed of Object.keys(ALLOWED_FILES)) {
      const entry = files.find(({ file }) => file === allowed);
      expect({ allowed, found: Boolean(entry) }).toEqual({ allowed, found: true });
      expect({ allowed, names: stringLiteralsOf(entry!.source).includes('audit_trail') }).toEqual({ allowed, names: true });
    }
  });

  it('the scanner sees the known admin readers (it is not blind)', () => {
    const named = files.filter(({ source }) => stringLiteralsOf(source).includes('audit_trail')).map(({ file }) => file);
    for (const known of [
      'app/api/admin/audit-trail/route.ts',
      'app/api/admin/users/[id]/audit-logs/route.ts',
      'app/api/admin/users/[id]/login-stats/route.ts',
      'app/api/admin/archiving/route.ts',
    ]) {
      expect(named).toContain(known);
    }
  });

  it.each(DATA_EXPORT_ROUTES)('the data export route %s reads no audit rows at all (DE-1, DX-1d; DE-9 C-2)', (route) => {
    const entry = files.find(({ file }) => file === route);
    expect(entry).toBeDefined();
    expect(readsNoAuditRows(entry!.source)).toBe(true);
    // Non-vacuity: the scan sees the route's audit WRITES, which do not count.
    expect(entry!.source).toMatch(/AUDIT_EVENTS\.DATA_EXPORT_/);
  });

  it('the module export worker cron reads no audit rows at all (MX-3.1)', () => {
    const entry = files.find(({ file }) => file === DATA_EXPORT_WORKER_CRON);
    expect(entry).toBeDefined();
    expect(readsNoAuditRows(entry!.source)).toBe(true);
    // Non-vacuity: it is the cron that runs the worker.
    expect(entry!.source).toContain("from '@/lib/business-os/data-export/moduleExportWorker'");
  });

  it('the retired JSON route stays retired (DE-9)', () => {
    expect(files.find(({ file }) => file === 'app/api/user/data-export/route.ts')).toBeUndefined();
  });

  it('no file of the data export module reads audit or archived rows (DE-2, S-1 / SA-Q10)', () => {
    const moduleFiles = files.filter(({ file }) => file.startsWith(DATA_EXPORT_MODULE_DIR));
    // Non-vacuity, by name: the scan reaches the module's readers.
    expect(moduleFiles.map(({ file }) => file.slice(DATA_EXPORT_MODULE_DIR.length))).toEqual(
      expect.arrayContaining(['sections.ts', 'moduleExportWorker.ts', 'classification.ts'])
    );
    expect(moduleFiles.filter(({ source }) => !readsNoAuditRows(source)).map(({ file }) => file)).toEqual([]);
  });
});

describe('the guard itself (negative controls)', () => {
  it('flags a planted read outside the allow-list, in each quote style', () => {
    for (const planted of ["supabase.from('audit_trail')", 'supabase.from("audit_trail")', 'supabase.from(`audit_trail`)', "const TABLE = 'audit_trail';"]) {
      expect(violation('app/api/business-os/new-owner-reader/route.ts', planted)).not.toBeNull();
    }
    expect(violation('components/SomeWidget.tsx', "fetchRows({ table: 'audit_trail' })")).not.toBeNull();
  });

  it('ignores comments and other literals', () => {
    expect(violation('app/api/x/route.ts', "// reads from('audit_trail')\n/* 'audit_trail' */ const a = 'audit_trail_archive';")).toBeNull();
    expect(violation('app/api/x/route.ts', 'const url = `${base}/audit_trail/${id}`;')).toBeNull();
  });

  it('finds a literal inside a template expression', () => {
    expect(stringLiteralsOf('const q = `${client.from(\'audit_trail\')}`;')).toContain('audit_trail');
  });

  it('allows admin routes and the allow-listed files', () => {
    expect(violation('app/api/admin/anything/route.ts', "from('audit_trail')")).toBeNull();
    expect(violation('lib/repositories/AuditTrailRepository.ts', "from('audit_trail')")).toBeNull();
  });

  it('fails the data export route if it names audit_trail again, even with both exclusions (OP-3)', () => {
    const both =
      "from('audit_trail').select('*').not('entity_type', 'in', `(${OWNER_HIDDEN_ENTITY_TYPES.join(',')})`).not('action', 'like', `${AI_ACTION_EVENT_PREFIX}%`)";
    for (const route of [...DATA_EXPORT_ROUTES, DATA_EXPORT_WORKER_CRON]) expect(violation(route, both)).not.toBeNull();
  });

  it('flags a data export route that reads audit rows again (DE-1)', () => {
    // Through the repository, under any method name.
    expect(readsNoAuditRows('const { data } = await auditTrailRepository.listOwnerEntries(user.id, q);')).toBe(false);
    // By naming the table.
    expect(readsNoAuditRows("const { data } = await supabaseServer.from('audit_trail').select('id');")).toBe(false);
    // A comment that mentions either does not count.
    expect(readsNoAuditRows("// auditTrailRepository.listOwnerEntries / from('audit_trail')")).toBe(true);
    // The audit WRITE the route makes is not a read.
    expect(readsNoAuditRows('await logAndFlush({ action: AUDIT_EVENTS.DATA_EXPORTED }, requestLogger, ctx);')).toBe(true);
  });

  it('flags a data export file that reads archived history (DE-2, SA-Q10)', () => {
    expect(readsNoAuditRows('const rows = await archiveRepository.listArchived(userId);')).toBe(false);
    expect(readsNoAuditRows("const t = 'archived_records';")).toBe(false);
    expect(readsNoAuditRows("const t = 'audit_trail';")).toBe(false);
    // Comments mentioning either do not count.
    expect(readsNoAuditRows("// archiveRepository / 'archived_records'\n/* auditTrailRepository 'audit_trail' */ const a = 1;")).toBe(true);
  });
});

/**
 * Guard over migration 20261144: the two OQ-15 consent switches.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2. The abandoned-checkout recovery email and the
 * day-before intake reminder ran with no owner switch. The owner decided
 * (OQ-15) that each gets one: existing businesses keep today's behaviour (on),
 * new businesses start off, and a business with no profile row counts as off.
 *
 * The whole decision lives in two lines of DDL and their ORDER: add each column
 * `NOT NULL DEFAULT true` (every existing row reads true, no rewrite), then
 * `SET DEFAULT false` (rows created later read false), in ONE transaction. Swap
 * the order, split the transaction, or drop the `true`, and existing businesses
 * silently lose a send they get today. SA SR-14 asks for exactly this test.
 *
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration in the SQL editor by hand (supabase-ops section 4), so the text of
 * the four files is the only thing CI can hold still.
 *
 * Every "must NOT appear" assertion runs over `code()`, with comments and string
 * literals removed, because the headers explain what the files do not do.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261144_chaser_switches_abandoned_and_intake.sql');
const ROLLBACK = join(
  ROOT,
  'supabase',
  'SQL Scripts',
  '20261144_chaser_switches_abandoned_and_intake_rollback.sql'
);
const PRECHECK = join(ROOT, 'scripts', 'precheck-chaser-switches-abandoned-intake.sql');
const CHECKER = join(ROOT, 'scripts', 'check-chaser-switches-abandoned-intake-migration.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');

/** The SQL with `--` comments and single-quoted literals taken out. */
const code = (sql: string) =>
  sql
    .replace(/--[^\n]*/g, '')
    .replace(/'(?:[^']|'')*'/g, "''");

/** Collapse whitespace, so a test does not depend on line breaks. */
const flat = (sql: string) => code(sql).replace(/\s+/g, ' ');

const COLUMNS = ['abandoned_recovery_enabled', 'intake_reminder_enabled'] as const;

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

describe('20261144: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261144: paste safety (supabase-ops paste-safety.md)', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is ASCII, LF, with no "into" and no psql meta-command', (_label, file) => {
    const text = raw(file);
    expect(text).not.toMatch(/[^\x00-\x7F]/);
    expect(text).not.toContain('\r');
    // The SQL editor misreads the word inside literals and comments.
    expect(text).not.toMatch(/\binto\b/i);
    expect(text).not.toMatch(/^\s*\\(i|set|gexec)\b/m);
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain(
      'supabase/migrations/20261144_chaser_switches_abandoned_and_intake.sql text eol=lf'
    );
    expect(attributes).toContain(
      'supabase/SQL[[:space:]]Scripts/20261144_chaser_switches_abandoned_and_intake_rollback.sql text eol=lf'
    );
    expect(attributes).toContain('scripts/precheck-chaser-switches-abandoned-intake.sql text eol=lf');
    expect(attributes).toContain('scripts/check-chaser-switches-abandoned-intake-migration.sql text eol=lf');
  });
});

describe('20261144 migration text', () => {
  const migration = read(MIGRATION);
  const body = flat(migration);

  it('is ONE transaction, so both defaults land together or not at all', () => {
    expect(code(migration).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(migration).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(migration.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(body.indexOf('BEGIN;')).toBeLessThan(body.indexOf('ALTER TABLE'));
  });

  it.each(COLUMNS)('adds %s as boolean NOT NULL DEFAULT true, so existing businesses keep it on', column => {
    expect(body).toContain(`ADD COLUMN IF NOT EXISTS ${column} boolean NOT NULL DEFAULT true`);
  });

  it.each(COLUMNS)('then sets the %s default to false, so new businesses start off', column => {
    expect(body).toContain(`ALTER COLUMN ${column} SET DEFAULT false`);
  });

  it('adds BEFORE it changes the default; the other order would give existing rows false', () => {
    for (const column of COLUMNS) {
      const added = body.indexOf(`ADD COLUMN IF NOT EXISTS ${column}`);
      const flipped = body.indexOf(`ALTER COLUMN ${column} SET DEFAULT false`);
      expect(added).toBeGreaterThan(-1);
      expect(flipped).toBeGreaterThan(added);
    }
  });

  it('touches business_profiles only, and rewrites no data', () => {
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|REVOKE|CREATE)\b/);
    const tables = [...body.matchAll(/ALTER TABLE (\S+)/g)].map(m => m[1]);
    expect(new Set(tables)).toEqual(new Set(['public.business_profiles']));
  });

  it.each(COLUMNS)('comments %s with the consent reasoning and the migration number', column => {
    expect(migration).toContain(`COMMENT ON COLUMN public.business_profiles.${column} IS`);
    const comment = migration.slice(migration.indexOf(`COMMENT ON COLUMN public.business_profiles.${column}`));
    const literal = comment.slice(0, comment.indexOf("';") + 2);
    expect(literal).toContain('20261144');
    expect(literal).toMatch(/new businesses start false/);
    expect(literal).toMatch(/no profile row is treated as off/);
  });

  it('checks its own result before COMMIT, on shape and never on values owners change', () => {
    const post = body.slice(body.indexOf('DO $$'));
    expect(post).toContain('RAISE EXCEPTION');
    for (const column of COLUMNS) {
      expect(migration).toContain(`column_name = '${column}'`);
    }
    expect(migration).toContain("column_default = 'false'");
    expect(migration).toContain("is_nullable = 'NO'");
    // A value check ("every row is true") would fail a re-run after an owner turned one off.
    expect(post).not.toMatch(/FROM public\.business_profiles/);
  });

  it('states its timing: before merge, because the new code fails closed without the columns', () => {
    expect(migration).toMatch(/Apply BEFORE the slice 2 PR merges/);
    expect(migration).toMatch(/fails closed/);
  });
});

describe('20261144 rollback text', () => {
  const rollback = read(ROLLBACK);
  const body = flat(rollback);

  it('is one transaction that drops exactly the two columns', () => {
    expect(body).toContain('BEGIN;');
    expect(rollback.trimEnd().endsWith('COMMIT;')).toBe(true);
    for (const column of COLUMNS) {
      expect(body).toContain(`DROP COLUMN IF EXISTS ${column}`);
    }
    expect(body.match(/DROP COLUMN/g) ?? []).toHaveLength(2);
  });

  it('touches nothing else', () => {
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|GRANT|REVOKE|DROP TABLE)\b/);
  });

  it('warns that owners’ choices are lost and that the code must roll back first', () => {
    expect(rollback).toMatch(/No known undo for data/);
    expect(rollback).toMatch(/Roll the CODE back first/);
  });
});

describe('20261144 pre-check text', () => {
  const precheck = read(PRECHECK);

  it('is read-only', () => {
    expect(code(precheck)).not.toMatch(WRITE_WORDS);
  });

  it('proves the pre-apply shape: the table is there, neither column is', () => {
    expect(precheck).toContain("to_regclass('public.business_profiles')");
    for (const column of COLUMNS) {
      expect(precheck).toContain(`a.attname = '${column}'`);
    }
    expect(precheck).toMatch(/does not exist yet/);
  });

  it('carries SR-7: no recently active business may lack a profile row', () => {
    expect(precheck).toContain('public.abandoned_bookings');
    expect(precheck).toContain('public.scheduling_bookings');
    expect(precheck).toContain('intake_sent_at IS NOT NULL');
    expect((precheck.match(/interval '90 days'/g) ?? []).length).toBe(2);
    expect((precheck.match(/NOT EXISTS \(\s*SELECT 1 FROM public\.business_profiles/g) ?? []).length).toBe(2);
    expect(precheck).toMatch(/\.n FROM orphan_abandoned\) = 0/);
    expect(precheck).toMatch(/\.n FROM orphan_intake\) = 0/);
  });

  it('reports counts only, never an id', () => {
    expect(precheck).toContain('count(DISTINCT ab.user_id)');
    expect(precheck).toContain('count(DISTINCT sb.user_id)');
    expect(code(precheck)).not.toMatch(/SELECT\s+(ab|sb)\.user_id/);
  });

  it('reports ok or FAIL per row', () => {
    expect(precheck).toContain("THEN 'ok' ELSE 'FAIL' END");
  });
});

describe('20261144 checker text', () => {
  const checker = read(CHECKER);

  it('is read-only', () => {
    expect(code(checker)).not.toMatch(WRITE_WORDS);
  });

  it('cannot raise on the pre-apply state', () => {
    expect(checker).toContain("to_regclass('public.business_profiles')");
    expect(checker).not.toMatch(/'public\.business_profiles'::regclass/);
    // The one data read runs only when both columns exist.
    expect(checker).toMatch(/CASE WHEN \(SELECT count\(\*\) FROM cols\) < 2 THEN false/);
    expect(checker).toContain('query_to_xml');
  });

  it('can fail before the apply: every gate names a column the migration adds', () => {
    for (const column of COLUMNS) {
      expect(checker).toContain(`cols.attname = '${column}' AND cols.type_name = 'boolean' AND cols.attnotnull`);
      expect(checker).toContain(`cols.attname = '${column}' AND cols.def = 'false'`);
    }
    expect(checker).toContain("cols.note LIKE '%20261144%'");
  });

  it('has five gates and one information row', () => {
    const rows = checker.match(/^\s*SELECT \d+(?: AS ord)?,/gm) ?? [];
    expect(rows).toHaveLength(6);
    expect(checker).toMatch(/SELECT 6, 'information only, never a gate/);
  });

  it('reports ok or FAIL per row', () => {
    expect(checker).toContain("THEN 'ok' ELSE 'FAIL' END");
  });
});

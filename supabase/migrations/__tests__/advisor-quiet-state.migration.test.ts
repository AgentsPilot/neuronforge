/**
 * Guard over migration 20261152: the advisor quiet-state table.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase B, slice B-4 (SB-1). One row per owner and advisor type.
 * What the SA review asked to hold still: the four CHECKs that make "NULL means
 * until undone" a database fact, the UNIQUE key that makes "asked once per
 * spell" one, both foreign keys with their ON DELETE, RLS with exactly one
 * owner SELECT policy and no client write, and no definer function at all.
 *
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration in the SQL editor by hand (supabase-ops section 4), so the text of
 * the four files is the only thing CI can hold still. Shape follows the
 * 20261145 test (client-send-decisions.migration.test.ts).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261152_advisor_quiet_state.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261152_advisor_quiet_state_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-advisor-quiet-state.sql');
const CHECKER = join(ROOT, 'scripts', 'check-advisor-quiet-state-migration.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');
const OWNERSHIP = join(ROOT, 'supabase', 'migrations', '20260916_business_data_ownership.sql');

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');

/** The SQL with `--` comments and single-quoted literals taken out. */
const code = (sql: string) =>
  sql
    .replace(/--[^\n]*/g, '')
    .replace(/'(?:[^']|'')*'/g, "''");

/** Collapse whitespace, so a test does not depend on line breaks. */
const flat = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

describe('20261152: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261152: paste safety (supabase-ops paste-safety.md)', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is ASCII, LF, with no psql meta-command', (_label, file) => {
    const text = raw(file);
    expect(text).not.toMatch(/[^\x00-\x7F]/);
    expect(text).not.toContain('\r');
    expect(text).not.toMatch(/^\s*\\(i|set|gexec)\b/m);
  });

  it('the word "into" appears nowhere in any of the four files (no INSERT is needed)', () => {
    for (const file of [MIGRATION, ROLLBACK, PRECHECK, CHECKER]) expect([file, read(file).match(/\binto\b/gi)]).toEqual([file, null]);
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain('supabase/migrations/20261152_advisor_quiet_state.sql text eol=lf');
    expect(attributes).toContain('supabase/SQL[[:space:]]Scripts/20261152_advisor_quiet_state_rollback.sql text eol=lf');
    expect(attributes).toContain('scripts/precheck-advisor-quiet-state.sql text eol=lf');
    expect(attributes).toContain('scripts/check-advisor-quiet-state-migration.sql text eol=lf');
  });
});

describe('20261152 migration text', () => {
  const migration = read(MIGRATION);
  const body = flat(migration);

  it('is ONE transaction', () => {
    expect(code(migration).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(migration).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(migration.trimEnd().endsWith('COMMIT;')).toBe(true);
  });

  it('the header names its timing, order guard, pre-check, checker and rollback', () => {
    const header = migration.slice(0, migration.indexOf('\nBEGIN;\n'));
    expect(header).toContain('-- Timing (supabase-ops section 4, case 1).');
    expect(header).toContain('Apply BEFORE the B-4 PR merges');
    /* SA CR-B4-1: one sitting, the window named, and step 0. */
    expect(header).toContain('all in ONE sitting (SA CR-B4-1)');
    expect(header).toContain('self-service account deletion');
    expect(header).toContain('-- Step 0 (read-only, before this paste): run scripts/precheck-test-account-cleanup-advisor-quiet-state.sql.');
    expect(header).toContain('If row 1 fails, STOP and apply nothing');
    expect(header).toContain('-- Order guard:');
    expect(header).toContain('-- Pre-check  scripts/precheck-advisor-quiet-state.sql');
    expect(header).toContain('-- Checker    scripts/check-advisor-quiet-state-migration.sql, rows 1 to 16 ok after the apply');
    expect(header).toContain('-- Rollback   supabase/SQL Scripts/20261152_advisor_quiet_state_rollback.sql');
  });

  it('refuses before anything else when a dependency is missing (order guard)', () => {
    const guard = body.indexOf('DO $order_guard$');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(body.indexOf('CREATE TABLE'));
    expect(body).toContain("pg_catalog.to_regclass('public.insights') IS NULL");
    expect(body).toContain("pg_catalog.to_regclass('public.business_profiles') IS NULL");
    expect(body).toContain("pg_catalog.to_regclass('auth.users') IS NULL");
  });

  it('creates the table with the reviewed columns, guarded', () => {
    expect(body).toContain('CREATE TABLE IF NOT EXISTS public.advisor_quiet_state (');
    for (const column of [
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE',
      'recommendation_type text NOT NULL',
      'state text NOT NULL',
      'hidden_until timestamptz NULL',
      'run_from timestamptz NOT NULL',
      'insight_id uuid NULL REFERENCES public.insights(id) ON DELETE SET NULL',
      'created_at timestamptz NOT NULL DEFAULT now()',
      'updated_at timestamptz NOT NULL DEFAULT now()',
    ]) {
      expect(body).toContain(column);
    }
  });

  it('the four CHECKs and the UNIQUE key make the spell rules database facts', () => {
    expect(body).toContain('CONSTRAINT advisor_quiet_state_user_type_key UNIQUE (user_id, recommendation_type)');
    expect(body).toContain('CHECK (length(recommendation_type) BETWEEN 1 AND 200)');
    expect(body).toContain("CHECK (state IN ('quiet_not_now', 'quiet_not_relevant', 'quiet_unanswered', 'shown'))");
    expect(body).toContain("CHECK (state NOT IN ('quiet_not_now', 'quiet_unanswered') OR hidden_until IS NOT NULL)");
    expect(body).toContain("CHECK (state NOT IN ('quiet_not_relevant', 'shown') OR hidden_until IS NULL)");
    expect(code(migration).match(/\bCHECK\s*\(/g) ?? []).toHaveLength(4);
    /* No sentinel date for "until undone". */
    expect(body).not.toMatch(/infinity|9999-/i);
  });

  it('is business-owned: business_fk in its own guarded DO block and named in the 20260916 array for a fresh install', () => {
    expect(body).toContain(
      'ADD CONSTRAINT advisor_quiet_state_business_fk FOREIGN KEY (user_id) REFERENCES public.business_profiles(user_id) ON DELETE CASCADE NOT VALID;'
    );
    expect(body).toContain("WHERE conname = 'advisor_quiet_state_business_fk'");
    expect(read(OWNERSHIP)).toContain("    'advisor_quiet_state',\n");
  });

  it('the insight link has the name the cleanup review uses, and the post-condition refuses any other', () => {
    expect(body).toContain("WHERE conname = 'advisor_quiet_state_insight_id_fkey'");
    expect(body).toContain('the insight link must be named advisor_quiet_state_insight_id_fkey');
  });

  it('RLS: one SELECT policy for the owner, and no write grant to anon or authenticated', () => {
    expect(body).toContain('ALTER TABLE public.advisor_quiet_state ENABLE ROW LEVEL SECURITY;');
    /* SA CR-B4-2: wrapped, so the planner evaluates it once per statement (no auth_rls_initplan advisor finding). */
    expect(body).toContain('ON public.advisor_quiet_state FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);');
    expect(body).not.toMatch(/USING \(auth\.uid\(\)/);
    expect(code(migration).match(/CREATE POLICY/g) ?? []).toHaveLength(1);
    expect(body).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)\b/);
    expect(body).toContain('REVOKE ALL ON public.advisor_quiet_state FROM anon;');
    expect(body).toContain(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.advisor_quiet_state FROM authenticated;'
    );
    expect(body).toContain('GRANT ALL ON public.advisor_quiet_state TO service_role;');
    expect(body).not.toMatch(/GRANT [^;]*\b(anon|authenticated)\b/);
  });

  it('adds no function, no trigger and no definer surface: the phrase does not appear anywhere in the file', () => {
    expect(migration).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(code(migration)).not.toMatch(/CREATE (OR REPLACE )?FUNCTION/i);
    expect(code(migration)).not.toMatch(/CREATE (CONSTRAINT )?TRIGGER/i);
  });

  it('a post-condition aborts the apply on a wrong shape', () => {
    expect(body).toContain('DO $post$');
    expect(body).toContain("RAISE EXCEPTION '20261152: RLS is not enabled on public.advisor_quiet_state';");
    expect(body).toContain("RAISE EXCEPTION '20261152: public.advisor_quiet_state must carry exactly one policy';");
    expect(body).toContain("RAISE EXCEPTION '20261152: a client role can still read or write public.advisor_quiet_state';");
  });

  it('assigns nothing with SELECT ... INTO (SQL editor hazard)', () => {
    expect(code(migration)).not.toMatch(/\bINTO\b/i);
  });
});

describe('20261152 rollback, pre-check and checker', () => {
  it('the rollback drops exactly the policy and the table, in one transaction, with the WR-8 wording', () => {
    const rollbackText = read(ROLLBACK);
    const rollback = flat(rollbackText);
    expect(rollback).toContain('DROP POLICY IF EXISTS "Owners read their own advisor quiet state" ON public.advisor_quiet_state;');
    expect(rollback).toContain('DROP TABLE IF EXISTS public.advisor_quiet_state;');
    expect(code(rollbackText).match(/\bDROP\b/g) ?? []).toHaveLength(2);
    expect(code(rollbackText).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(rollbackText).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    /* WR-8 */
    expect(rollbackText).toContain('Before ENV-B4 the table is empty. After ENV-B4: no known undo for data.');
    expect(rollbackText).toContain('Dropping the table discards');
    expect(rollbackText).toContain('(their cards return, which is the fail-open direction)');
    expect(rollbackText).toContain('Switch the flag off (ENV-B4 rollback');
    expect(rollbackText).toContain('before any table rollback');
  });

  it.each([
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('the %s is one read-only SELECT', (_label, file) => {
    const sql = read(file);
    expect(code(sql)).not.toMatch(WRITE_WORDS);
    expect(code(sql).split(';').length - 1).toBe(1);
    expect(sql.trimEnd().endsWith('ORDER BY checks.ord;')).toBe(true);
    expect(sql).not.toMatch(/SECURITY\s+DEFINER/i);
  });

  it('the pre-check proves the absent table, the three link targets and the free names, with non-raising lookups', () => {
    const precheck = read(PRECHECK);
    expect(precheck).toContain('It returns 7 rows.');
    expect(precheck.match(/^\s*SELECT \d+(?: AS ord)?, /gm) ?? []).toHaveLength(7);
    expect(precheck).toContain("pg_catalog.to_regclass('public.advisor_quiet_state') IS NULL");
    expect(precheck).toContain("pg_catalog.to_regclass('public.insights') IS NOT NULL");
    expect(precheck).toContain("pg_catalog.to_regclass('auth.users') IS NOT NULL");
    expect(precheck).toContain("'business_profiles.user_id is unique (the business_fk target)'");
    expect(precheck).not.toMatch(/'public\.[a-z_]+'::regclass/);
  });

  it('the checker states its row count, uses non-raising lookups, and checks the shape, RLS, grants and no definer function', () => {
    const checker = read(CHECKER);
    expect(checker).toContain('It returns 17 rows. Rows 1 to 16 are gates');
    expect(checker).toContain('Rows 1 to 16 must read FAIL then');
    expect(checker.match(/^\s*SELECT \d+(?: AS ord)?, /gm) ?? []).toHaveLength(17);
    expect(checker).toContain("pg_catalog.to_regclass('public.advisor_quiet_state')");
    expect(checker).not.toMatch(/'public\.advisor_quiet_state'::regclass/);
    expect(checker).toContain('(SELECT count(*) FROM cols) = 9');
    for (const name of [
      'advisor_quiet_state_state_check',
      'advisor_quiet_state_type_length_check',
      'advisor_quiet_state_hidden_until_set_check',
      'advisor_quiet_state_hidden_until_null_check',
      'advisor_quiet_state_user_type_key',
      'advisor_quiet_state_business_fk',
      'advisor_quiet_state_insight_id_fkey',
    ]) {
      expect(checker).toContain(`'${name}'`);
    }
    expect(checker).toContain("cons.confdeltype = 'n'");
    expect(checker).toContain('(SELECT count(*) FROM pol) = 1');
    expect(checker).toContain("NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'INSERT')");
    expect(checker).toContain("pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'UPDATE')");
    expect(checker).toContain('WHERE p.prosecdef');
  });
});

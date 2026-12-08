/**
 * Guard over migration 20261151: the two configuration rows that named a
 * retired Claude model.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Retired Claude models, slice 3. `model_routing_config` tier `medium` named
 * `claude-3-5-haiku-20241022` and `system_settings_config`
 * `orchestrator_fallback_model` held the jsonb string `"claude-sonnet-4"`. Both
 * ids return 404 from the API. No deployed code reads either row, so the fix is
 * two scalar UPDATEs, each scoped by tier/key AND by the old value so a re-run
 * or a hand-fixed row changes nothing (SA R-4).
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
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261151_retired_claude_model_rows.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261151_retired_claude_model_rows_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-retired-claude-model-rows.sql');
const CHECKER = join(ROOT, 'scripts', 'check-retired-claude-model-rows-migration.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');

/** The SQL with `--` comments and single-quoted literals taken out. */
const code = (sql: string) =>
  sql
    .replace(/--[^\n]*/g, '')
    .replace(/'(?:[^']|'')*'/g, "''");

/** The SQL with `--` comments taken out and whitespace collapsed; literals kept. */
const flat = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

const OLD_HAIKU = 'claude-3-5-haiku-20241022';
const NEW_HAIKU = 'claude-haiku-4-5-20251001';
const OLD_FALLBACK = `'"claude-sonnet-4"'::jsonb`;
const NEW_FALLBACK = `'"claude-sonnet-4-6"'::jsonb`;

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

/** The retired-id pattern both read-only files share, and the ids it must and must not match. */
const RETIRED_PATTERN_LITERAL =
  "'claude-(3-|2[.-]|instant|sonnet-4-20250514|opus-4-20250514|opus-4-1-|sonnet-4-5|(sonnet|opus)-4($|[^-0-9.]))'";

describe('20261151: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261151: paste safety (supabase-ops paste-safety.md)', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is ASCII with no BOM, LF, with no "into" and no psql meta-command', (_label, file) => {
    const text = raw(file);
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text).not.toMatch(/[^\x00-\x7F]/);
    expect(text).not.toContain('\r');
    // The SQL editor misreads the word inside literals and comments.
    expect(text).not.toMatch(/\binto\b/i);
    expect(text).not.toMatch(/^\s*\\(i|set|gexec)\b/m);
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain('supabase/migrations/20261151_retired_claude_model_rows.sql text eol=lf');
    expect(attributes).toContain(
      'supabase/SQL[[:space:]]Scripts/20261151_retired_claude_model_rows_rollback.sql text eol=lf'
    );
    expect(attributes).toContain('scripts/precheck-retired-claude-model-rows.sql text eol=lf');
    expect(attributes).toContain('scripts/check-retired-claude-model-rows-migration.sql text eol=lf');
  });

  it('names no environment: no project ref, URL or email in any of the four files (public repo)', () => {
    for (const file of [MIGRATION, ROLLBACK, PRECHECK, CHECKER]) {
      const text = raw(file);
      expect(text).not.toMatch(/https?:\/\//i);
      expect(text).not.toMatch(/supabase\.co/i);
      expect(text).not.toMatch(/@[a-z0-9-]+\./i);
    }
  });
});

describe('20261151 migration text', () => {
  const migration = read(MIGRATION);
  const body = flat(migration);

  it('is ONE transaction, so both rows change together or not at all', () => {
    expect(code(migration).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(migration).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(migration.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(body.indexOf('BEGIN;')).toBeLessThan(body.indexOf('UPDATE'));
  });

  it('makes exactly two UPDATEs and nothing else: no insert, delete or DDL', () => {
    expect(code(migration).match(/\bUPDATE\b/g) ?? []).toHaveLength(2);
    expect(code(migration)).not.toMatch(/\b(INSERT|DELETE|TRUNCATE|CREATE|DROP|ALTER|GRANT|REVOKE)\b/);
  });

  it('scopes the routing UPDATE by tier, provider AND the old id, and writes Haiku 4.5', () => {
    expect(body).toContain(
      `UPDATE public.model_routing_config SET model_name = '${NEW_HAIKU}', updated_at = now() ` +
        `WHERE complexity_tier = 'medium' AND provider = 'anthropic' AND model_name = '${OLD_HAIKU}';`
    );
  });

  it('scopes the settings UPDATE by key AND the old jsonb value, and writes a jsonb string', () => {
    expect(body).toContain(
      `UPDATE public.system_settings_config SET value = ${NEW_FALLBACK}, updated_at = now() ` +
        `WHERE key = 'orchestrator_fallback_model' AND value = ${OLD_FALLBACK};`
    );
  });

  it('leaves updated_by alone and names no is_active column (R-4a, R-4d)', () => {
    expect(code(migration)).not.toMatch(/updated_by|is_active/);
  });

  it('checks its own result before COMMIT: neither old value may be left', () => {
    const post = body.slice(body.indexOf('DO $$'));
    expect(post.match(/RAISE EXCEPTION/g) ?? []).toHaveLength(2);
    expect(post).toContain(`model_name = '${OLD_HAIKU}'`);
    expect(post).toContain(`value = ${OLD_FALLBACK}`);
    // A direct boolean test, not select-and-assign (paste-safety rule 1).
    expect(post).toMatch(/IF EXISTS \(/);
    expect(body.indexOf('DO $$')).toBeLessThan(body.lastIndexOf('COMMIT;'));
  });

  it('states its timing: case 1, before the slice 3 PR merges, staging first', () => {
    expect(migration).toMatch(/supabase-ops section 4, case 1/);
    expect(migration).toMatch(/Apply BEFORE the slice 3 PR merges/);
    expect(migration).toMatch(/the staging project first, then the production project/);
    expect(migration).toMatch(/No deployed code reads either row/);
  });
});

describe('20261151 rollback text', () => {
  const rollback = read(ROLLBACK);
  const body = flat(rollback);

  it('is one transaction with exactly two UPDATEs', () => {
    expect(code(rollback).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(rollback).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(rollback.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(code(rollback).match(/\bUPDATE\b/g) ?? []).toHaveLength(2);
    expect(code(rollback)).not.toMatch(/\b(INSERT|DELETE|TRUNCATE|CREATE|DROP|ALTER|GRANT|REVOKE)\b/);
  });

  it('restores exactly the pre-check values, touching only rows that hold the new value', () => {
    expect(body).toContain(
      `UPDATE public.model_routing_config SET model_name = '${OLD_HAIKU}', updated_at = now() ` +
        `WHERE complexity_tier = 'medium' AND provider = 'anthropic' AND model_name = '${NEW_HAIKU}';`
    );
    expect(body).toContain(
      `UPDATE public.system_settings_config SET value = ${OLD_FALLBACK}, updated_at = now() ` +
        `WHERE key = 'orchestrator_fallback_model' AND value = ${NEW_FALLBACK};`
    );
  });

  it('the values it restores are the ones the pre-check gates on', () => {
    const precheck = read(PRECHECK);
    expect(precheck).toContain(`medium.model_name = '${OLD_HAIKU}'`);
    expect(precheck).toContain(`fallback.value = ${OLD_FALLBACK}`);
  });

  it('has a post-condition and calls itself a known undo', () => {
    expect(body).toMatch(/DO \$\$.*RAISE EXCEPTION.*RAISE EXCEPTION.*END \$\$;/);
    expect(rollback).toMatch(/Known undo/);
  });
});

describe('20261151 pre-check text', () => {
  const precheck = read(PRECHECK);

  it('is read-only', () => {
    expect(code(precheck)).not.toMatch(WRITE_WORDS);
  });

  it('finds the two tables with to_regclass, never a raising regclass cast', () => {
    expect(precheck).toContain("pg_catalog.to_regclass('public.model_routing_config')");
    expect(precheck).toContain("pg_catalog.to_regclass('public.system_settings_config')");
    expect(precheck).not.toMatch(/'[^']*'::regclass/);
  });

  it('has 8 gates and 5 information rows, and says so in its header', () => {
    const rows = precheck.match(/^\s*SELECT \d+(?: AS ord)?,/gm) ?? [];
    expect(rows).toHaveLength(13);
    expect(precheck).toMatch(/It returns 13 rows: rows 1 to 8 are gates, rows 9 to 13 are information only/);
    expect(precheck.match(/SELECT \d+, false, 'information only, never a gate/g) ?? []).toHaveLength(5);
  });

  it('gates the R-4c case: a non-medium routing row naming a retired id', () => {
    expect(precheck).toContain("m.complexity_tier <> 'medium' AND m.model_name ~ pat.retired");
    expect(precheck).toMatch(/return to SA/);
  });

  it('prints every routing row and the two history rows as information', () => {
    expect(precheck).toContain('every routing row (tier / provider / model_name)');
    expect(precheck).toContain('public.agent_prompt_workflow_generation_sessions');
    expect(precheck).toContain('public.ai_model_pricing');
  });

  it('uses the shared retired-id pattern', () => {
    expect(precheck).toContain(RETIRED_PATTERN_LITERAL);
  });

  it('reports ok, FAIL or info per row', () => {
    expect(precheck).toContain("CASE WHEN NOT checks.is_gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END");
  });
});

describe('20261151 checker text', () => {
  const checker = read(CHECKER);

  it('is read-only and uses no raising regclass cast', () => {
    expect(code(checker)).not.toMatch(WRITE_WORDS);
    expect(checker).not.toMatch(/'[^']*'::regclass/);
  });

  it('has 5 gates and 3 information rows, and says so in its header', () => {
    const rows = checker.match(/^\s*SELECT \d+(?: AS ord)?,/gm) ?? [];
    expect(rows).toHaveLength(8);
    expect(checker).toMatch(/It returns 8 rows\. Rows 1 to 5 are gates/);
    expect(checker.match(/SELECT \d+, false, 'information only, never a gate/g) ?? []).toHaveLength(3);
  });

  it('can fail before the apply: C1 and C3 name the NEW values, C2 scans the whole table (step 2b)', () => {
    expect(checker).toContain(`medium.provider = 'anthropic' AND medium.model_name = '${NEW_HAIKU}'`);
    expect(checker).toContain(`fallback.value = ${NEW_FALLBACK}`);
    expect(checker).toContain('NOT EXISTS (SELECT 1 FROM public.model_routing_config AS m, pat WHERE m.model_name ~ pat.retired)');
    expect(checker).toMatch(/Rows 1, 2 and 3 must read FAIL/);
  });

  it('C4 accepts an absent tier-2 row, and refuses one naming a retired id', () => {
    expect(checker).toContain("c.config_key = 'pilot_routing_tier2_model'");
    expect(checker).toContain('NOT EXISTS (SELECT 1 FROM tier2, pat WHERE tier2.config_value ~ pat.retired)');
  });

  it('uses the same retired-id pattern as the pre-check', () => {
    expect(checker).toContain(RETIRED_PATTERN_LITERAL);
  });

  it('reports ok, FAIL or info per row', () => {
    expect(checker).toContain("CASE WHEN NOT checks.is_gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END");
  });
});

describe('20261151 retired-id pattern behaviour', () => {
  // The SQL pattern is a POSIX ARE; for this pattern JS RegExp has the same meaning.
  const pattern = new RegExp(RETIRED_PATTERN_LITERAL.slice(1, -1));

  it.each([
    'claude-3-5-haiku-20241022',
    'claude-3-haiku-20240307',
    'claude-sonnet-4',
    '"claude-sonnet-4"',
    'claude-sonnet-4-20250514',
    'claude-opus-4-20250514',
    'claude-opus-4-1-20250805',
    'claude-sonnet-4-5-20250929',
    'claude-instant-1.2',
    'claude-2.1',
  ])('matches the retired id %s', id => {
    expect(pattern.test(id)).toBe(true);
  });

  it.each([
    'claude-sonnet-4-6',
    '"claude-sonnet-4-6"',
    'claude-opus-4-6',
    'claude-haiku-4-5-20251001',
    // Deprecated (retires 2027-01-22) but still callable: not this package's concern.
    'claude-opus-4-5-20251101',
    'gpt-4o-mini',
  ])('does not match the callable id %s', id => {
    expect(pattern.test(id)).toBe(false);
  });
});

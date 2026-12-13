/**
 * Guard over migration 20261159, the M2 context stored by the submit function
 * (Business OS issue reporting, user side; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task B.4, D-6, with SA
 * RC-6 (a) to (d)).
 *
 * There is no branch database: the user pastes the migration and the checks
 * run read-only. This pins the text so a later edit cannot drop the explicit
 * REVOKE, the NOTIFY, the DEFAULT that keeps the deployed call resolving, or
 * let a body hash stop matching the committed body. Each rule is a detector
 * returning its problems; the negative controls feed it broken copies.
 *
 * Pure: reads files. No database, no network.
 */

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const readRaw = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
const CR = String.fromCharCode(13);
const stripCr = (text: string) => text.split(CR).join('');

const migration = readRaw('supabase', 'migrations', '20261159_issue_report_submit_context.sql');
const rollback = readRaw('supabase', 'SQL Scripts', '20261159_issue_report_submit_context_rollback.sql');
const precheck = readRaw('scripts', 'precheck-issue-report-submit-context.sql');
const checker = readRaw('scripts', 'check-issue-report-submit-context-migration.sql');
const migration1141 = readRaw('supabase', 'migrations', '20261141_issue_report_acknowledgement.sql');

const OLD_HASH = 'b20239402f17982e4965ed3d44db68bf';
const NEW_SIGNATURE = 'public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)';
const OLD_SIGNATURE = 'public.issue_report_submit(uuid, text, text, text, text, text, text)';

const bodyOf = (sql: string) => sql.split('$submit$')[1] ?? '';
const codeOf = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const squash = (sql: string) => sql.replace(/\s+/g, ' ');

function lockdownProblems(sql: string): string[] {
  const code = squash(codeOf(sql));
  const problems: string[] = [];
  if (!code.includes(`REVOKE ALL ON FUNCTION ${NEW_SIGNATURE} FROM PUBLIC, anon, authenticated, service_role;`)) problems.push('no explicit REVOKE');
  if (!code.includes(`GRANT EXECUTE ON FUNCTION ${NEW_SIGNATURE} TO service_role;`)) problems.push('no GRANT to service_role');
  if (/GRANT [^;]* TO (anon|authenticated|PUBLIC)/i.test(code)) problems.push('a grant to a client role');
  if (/SECURITY DEFINER/i.test(code)) problems.push('SECURITY DEFINER');
  if (!code.includes('SECURITY INVOKER')) problems.push('not INVOKER');
  if (!code.includes('SET search_path = pg_catalog, public, pg_temp')) problems.push('search_path');
  return problems;
}

function shapeProblems(sql: string): string[] {
  const code = squash(codeOf(sql));
  const problems: string[] = [];
  if (!code.startsWith('BEGIN;') && !code.trimStart().startsWith('BEGIN;')) problems.push('not one transaction');
  if (!code.includes("SET LOCAL lock_timeout = '5s';")) problems.push('no lock timeout');
  if (!code.includes(`DROP FUNCTION ${OLD_SIGNATURE};`)) problems.push('old signature not dropped');
  if (!/p_context jsonb DEFAULT NULL/.test(code)) problems.push('p_context has no DEFAULT');
  const notify = code.lastIndexOf("NOTIFY pgrst, 'reload schema';");
  const commit = code.lastIndexOf('COMMIT;');
  if (notify < 0 || commit < notify) problems.push('NOTIFY not just before COMMIT');
  if (code.indexOf('$pre_guard$') > code.indexOf('DROP FUNCTION')) problems.push('pre-guard not first');
  if (code.indexOf('$post_condition$') < code.indexOf('CREATE FUNCTION')) problems.push('post-condition before the function');
  return problems;
}

describe('20261159 migration text', () => {
  it('one transaction, lock timeout, pre-guard first, old signature dropped, DEFAULT kept, NOTIFY last (RC-6 b, c)', () => {
    expect(shapeProblems(migration)).toEqual([]);
  });

  it('lockdown written out: REVOKE from PUBLIC, anon, authenticated, then GRANT to service_role (RC-6 a)', () => {
    expect(lockdownProblems(migration)).toEqual([]);
  });

  it('the new body inserts the context and both outbox rows, user_id from p_user_id only', () => {
    const body = squash(bodyOf(migration));
    expect(body).toContain('INSERT INTO public.issue_reports (id, user_id, reference, message, category_hint, page, area, environment, context)');
    expect(body).toContain('VALUES (v_report_id, p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment, p_context)');
    expect(body).toContain("'support_email'");
    expect(body).toContain("'acknowledgement'");
    expect(body.match(/'issue-report:'/g)?.length).toBe(2);
  });

  it('every hash written in the files is recomputed from the committed bodies, and a CRLF copy hashes equal', () => {
    const newHash = md5(stripCr(bodyOf(migration)));
    expect(md5(stripCr(bodyOf(migration1141)))).toBe(OLD_HASH);
    expect(migration).toContain(OLD_HASH);
    expect(migration).toContain(newHash);
    expect(checker).toContain(newHash);
    expect(rollback).toContain(newHash);
    expect(rollback).toContain(OLD_HASH);
    expect(precheck).toContain(OLD_HASH);
    expect(md5(stripCr(bodyOf(migration).split('\n').join(CR + '\n')))).toBe(newHash);
  });

  it('the rollback restores the 20261141 body byte for byte, and says it is valid only before the merge (RC-6 d)', () => {
    expect(bodyOf(rollback)).toBe(bodyOf(migration1141));
    expect(rollback).toMatch(/VALID ONLY BEFORE THE CODE MERGES/);
    expect(rollback).toMatch(/roll forward/);
    expect(squash(codeOf(rollback))).toContain(`DROP FUNCTION ${NEW_SIGNATURE};`);
  });

  it('the checker proves the deployed call resolves: eight arguments, one DEFAULT, the seven names first (RC-6 c)', () => {
    expect(checker).toContain('fn.pronargdefaults = 1');
    expect(checker).toContain("ARRAY['p_user_id', 'p_reference', 'p_message', 'p_category_hint', 'p_page', 'p_area', 'p_environment', 'p_context']");
    expect(checker).toMatch(/must read FAIL then/);
  });

  it('paste safety: no semicolon inside a string literal, no word into in a comment or literal', () => {
    for (const sql of [migration, rollback]) {
      const literals = sql.match(/'(?:[^']|'')*'/g) ?? [];
      expect(literals.filter((literal) => literal.includes(';'))).toEqual([]);
      expect(literals.filter((literal) => /into/i.test(literal))).toEqual([]);
      const comments = sql.split('\n').filter((line) => line.trimStart().startsWith('--'));
      expect(comments.filter((line) => /into/i.test(line))).toEqual([]);
    }
  });

  describe('negative controls: the detectors can fail', () => {
    // QA S-5: break the CODE, not the header comment (the first match of each phrase is in the comment).
    const code = codeOf(migration);
    it('a GRANT to authenticated, a missing REVOKE and DEFINER are caught', () => {
      const broken = code
        .replace(`REVOKE ALL ON FUNCTION ${NEW_SIGNATURE} FROM PUBLIC, anon, authenticated, service_role;`, '')
        .replace('SECURITY INVOKER', 'SECURITY DEFINER')
        .concat(`\nGRANT EXECUTE ON FUNCTION ${NEW_SIGNATURE} TO authenticated;\n`);
      expect(lockdownProblems(broken).length).toBeGreaterThanOrEqual(3);
    });
    it('a missing DEFAULT, a kept old signature and a missing NOTIFY are caught', () => {
      const broken = code
        .replace('p_context jsonb DEFAULT NULL', 'p_context jsonb')
        .replace(`DROP FUNCTION ${OLD_SIGNATURE};`, '')
        .replace("NOTIFY pgrst, 'reload schema';", '');
      expect(shapeProblems(broken)).toEqual(
        expect.arrayContaining(['p_context has no DEFAULT', 'old signature not dropped', 'NOTIFY not just before COMMIT']),
      );
    });
  });
});

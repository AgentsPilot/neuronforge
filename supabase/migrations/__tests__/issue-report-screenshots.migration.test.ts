/**
 * Guard over migration 20261160, the screenshot columns and private bucket
 * (issue reporting user side; workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
 * F.1, with SA RC-7, RC-9; requirement RC-R8 e). Pins the text so a later edit
 * cannot make the bucket public, add a storage policy, drop the RC-7 pre-guard
 * or the deletion CHECK. Pure: reads files.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), 'utf8');
const migration = read('supabase', 'migrations', '20261160_issue_report_screenshots.sql');
const rollback = read('supabase', 'SQL Scripts', '20261160_issue_report_screenshots_rollback.sql');
const precheck = read('scripts', 'precheck-issue-report-screenshots.sql');
const checker = read('scripts', 'check-issue-report-screenshots-migration.sql');

const codeOf = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const squash = (sql: string) => sql.replace(/\s+/g, ' ');

function bucketProblems(sql: string): string[] {
  const code = squash(codeOf(sql));
  const problems: string[] = [];
  if (!code.includes("VALUES ('issue-report-screenshots', 'issue-report-screenshots', false, 1048576, ARRAY['image/jpeg']::text[]);")) problems.push('bucket not private 1 MB jpeg');
  if (/CREATE POLICY/i.test(code)) problems.push('a policy is created');
  if (/GRANT /i.test(code)) problems.push('a grant');
  if (!code.includes("LIKE '%issue-report-screenshots%'")) problems.push('no zero-policy post-condition');
  return problems;
}

function columnProblems(sql: string): string[] {
  const code = squash(codeOf(sql));
  const problems: string[] = [];
  for (const column of ['screenshot_hidden boolean NULL', 'screenshot_drawn boolean NULL', 'screenshot_uploaded_at timestamptz NULL', 'screenshot_deleted_at timestamptz NULL']) {
    if (!code.includes(`ADD COLUMN ${column}`)) problems.push(`missing ${column}`);
  }
  if (!code.includes('CHECK ((screenshot_path IS NULL) = (screenshot_hidden IS NULL) AND (screenshot_path IS NULL) = (screenshot_drawn IS NULL) AND (screenshot_path IS NULL) = (screenshot_uploaded_at IS NULL))')) problems.push('meta CHECK');
  if (!code.includes('CHECK (screenshot_deleted_at IS NULL OR screenshot_path IS NULL)')) problems.push('deleted CHECK');
  if (!code.includes('WHERE report.screenshot_path IS NOT NULL')) problems.push('no RC-7 pre-guard');
  return problems;
}

describe('20261160 migration text', () => {
  it('one transaction, lock timeout, pre-guard first, NOTIFY last', () => {
    const code = squash(codeOf(migration)).trim();
    expect(code.startsWith('BEGIN;')).toBe(true);
    expect(code).toContain("SET LOCAL lock_timeout = '5s';");
    expect(code.indexOf('$pre_guard$')).toBeLessThan(code.indexOf('ALTER TABLE'));
    expect(code.indexOf("NOTIFY pgrst, 'reload schema';")).toBeLessThan(code.lastIndexOf('COMMIT;'));
  });

  it('the bucket is private, 1 MB, image/jpeg, with no policy and no grant (SA RC-9)', () => {
    expect(bucketProblems(migration)).toEqual([]);
  });

  it('the four columns, both CHECKs and the RC-7 pre-guard', () => {
    expect(columnProblems(migration)).toEqual([]);
  });

  it('no admin identity column (the owner can read every column; RC-R8 a)', () => {
    expect(codeOf(migration)).not.toMatch(/deleted_by|actor|admin_id/i);
  });

  it('the rollback refuses while a picture exists, drops what was added, and leaves the bucket', () => {
    const code = squash(codeOf(rollback));
    expect(code).toContain('LOCK TABLE public.issue_reports IN SHARE ROW EXCLUSIVE MODE;');
    expect(code).toContain("object.bucket_id = 'issue-report-screenshots'");
    expect(code).toContain('DROP COLUMN screenshot_deleted_at');
    expect(code).not.toMatch(/DELETE FROM storage/i);
  });

  it('the pre-check and the checker are read-only, one statement each, and the checker says it must FAIL before', () => {
    for (const sql of [precheck, checker]) {
      expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|REVOKE|DO|BEGIN)\b/im);
      expect(sql.split(';').length - 1).toBe(1);
    }
    expect(precheck).toContain("'no report holds a screenshot_path'");
    expect(checker).toMatch(/Rows 1, 2, 3, 4 and 5 must read FAIL then/);
    // SA code review 7: the blanket-policy row.
    expect(checker).toContain("NOT LIKE '%bucket_id%'");
    expect(checker).toContain("pol.roles && ARRAY['anon', 'authenticated', 'public']::name[]");
    expect(checker.match(/^[ ]*SELECT [0-9]+(?: AS ord)?, /gm) ?? []).toHaveLength(7);
  });

  it('paste safety: no semicolon in a literal, no word into in a comment or literal', () => {
    for (const sql of [migration, rollback, precheck, checker]) {
      const literals = sql.match(/'(?:[^']|'')*'/g) ?? [];
      expect(literals.filter((literal) => literal.includes(';'))).toEqual([]);
      expect(literals.filter((literal) => /into/i.test(literal))).toEqual([]);
      expect(sql.split('\n').filter((line) => line.trimStart().startsWith('--') && /into/i.test(line))).toEqual([]);
    }
  });

  describe('negative controls', () => {
    it('a public bucket and a policy are caught', () => {
      const broken = migration.replace("'issue-report-screenshots', false,", "'issue-report-screenshots', true,").concat('\nCREATE POLICY x ON storage.objects FOR SELECT USING (true);\n');
      expect(bucketProblems(broken).length).toBeGreaterThanOrEqual(2);
    });
    it('a missing deletion CHECK is caught', () => {
      expect(columnProblems(migration.replace('CHECK (screenshot_deleted_at IS NULL OR screenshot_path IS NULL)', 'CHECK (true)'))).toContain('deleted CHECK');
    });
  });
});

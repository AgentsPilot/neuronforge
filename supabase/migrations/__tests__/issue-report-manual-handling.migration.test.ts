/**
 * Guard over migration 20261162, manual status and category (issue reporting
 * admin side; workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * task A.1, SA RC-2, RC-4; requirement RC-R7 c, RC-R8 a, RC-R10). Pins the
 * text so a later edit cannot add an admin identity column, widen a grant,
 * drop the category-required CHECK or the pre-guard. Pure: reads files.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { ISSUE_REPORT_CATEGORY_HINTS } from '@/lib/business-os/issue-reports/issueReportModel';

const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), 'utf8');
const migration = read('supabase', 'migrations', '20261162_issue_report_manual_handling.sql');
const rollback = read('supabase', 'SQL Scripts', '20261162_issue_report_manual_handling_rollback.sql');
const precheck = read('scripts', 'precheck-issue-report-manual-handling.sql');
const checker = read('scripts', 'check-issue-report-manual-handling-migration.sql');

const codeOf = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const squash = (sql: string) => sql.replace(/\s+/g, ' ');

const CATEGORY_LIST = ISSUE_REPORT_CATEGORY_HINTS.map((value) => `'${value}'`).join(', ');

function columnProblems(sql: string): string[] {
  const code = squash(codeOf(sql));
  const problems: string[] = [];
  if (!code.includes('ADD COLUMN category text NULL')) problems.push('category column');
  if (!code.includes('ADD COLUMN status_changed_at timestamptz NULL')) problems.push('status_changed_at column');
  if (!code.includes(`CHECK (category IS NULL OR category IN (${CATEGORY_LIST}))`)) problems.push('category CHECK');
  if (!code.includes("CHECK (status NOT IN ('classified', 'resolved') OR category IS NOT NULL)")) problems.push('category required CHECK');
  if (!code.includes("WHERE report.status IN ('classified', 'resolved', 'actioned')")) problems.push('no status pre-guard');
  return problems;
}

describe('20261162 migration text', () => {
  it('one transaction, lock timeout, table lock and pre-guard before the ALTER, NOTIFY last', () => {
    const code = squash(codeOf(migration)).trim();
    expect(code.startsWith('BEGIN;')).toBe(true);
    expect(code.endsWith('COMMIT;')).toBe(true);
    expect(code.match(/\bBEGIN;/g)).toHaveLength(1);
    expect(code).toContain("SET LOCAL lock_timeout = '5s';");
    expect(code.indexOf('LOCK TABLE public.issue_reports IN SHARE ROW EXCLUSIVE MODE;')).toBeLessThan(code.indexOf('$pre_guard$'));
    expect(code.indexOf('$pre_guard$')).toBeLessThan(code.indexOf('ALTER TABLE'));
    expect(code.indexOf("NOTIFY pgrst, 'reload schema';")).toBeLessThan(code.lastIndexOf('COMMIT;'));
  });

  it('the two nullable columns and both CHECKs; the category values come from ISSUE_REPORT_CATEGORY_HINTS (SA RC-4)', () => {
    expect(columnProblems(migration)).toEqual([]);
  });

  it('the two unused-column comments (RC-R10)', () => {
    const code = squash(codeOf(migration));
    expect(code).toContain("COMMENT ON COLUMN public.issue_reports.problem_id IS 'unused since 2026-12-11, see requirement section 16';");
    expect(code).toContain("COMMENT ON COLUMN public.issue_report_outbox.external_ref IS 'unused since 2026-12-11, see requirement section 16';");
  });

  it('no admin identity column, no grant, policy, index, function or trigger (RC-R8 a, CR-5)', () => {
    const code = codeOf(migration);
    expect(code).not.toMatch(/changed_by|actor|admin_id|reviewer/i);
    expect(code).not.toMatch(/\b(GRANT|REVOKE|CREATE|DROP)\b/);
  });

  it('does not depend on 20261161 (SA RC-2)', () => {
    expect(codeOf(migration)).not.toMatch(/test_account_cleanup|operator_private/);
    expect(codeOf(precheck)).not.toMatch(/test_account_cleanup|operator_private/);
    expect(codeOf(checker)).not.toMatch(/test_account_cleanup|operator_private/);
  });

  it('the rollback refuses once a person set something, and drops what was added', () => {
    const code = squash(codeOf(rollback)).trim();
    expect(code.startsWith('BEGIN;')).toBe(true);
    expect(code).toContain('LOCK TABLE public.issue_reports IN SHARE ROW EXCLUSIVE MODE;');
    expect(code).toContain('WHERE report.category IS NOT NULL OR report.status_changed_at IS NOT NULL');
    expect(code).toContain('DROP CONSTRAINT issue_reports_category_required');
    expect(code).toContain('DROP CONSTRAINT issue_reports_category_check');
    expect(code).toContain('DROP COLUMN status_changed_at');
    expect(code).toContain('DROP COLUMN category');
    expect(code.indexOf('$rollback_guard$')).toBeLessThan(code.indexOf('ALTER TABLE'));
  });

  it('the pre-check and the checker are read-only, one statement each, and the checker says it must FAIL before', () => {
    for (const sql of [precheck, checker]) {
      expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|REVOKE|DO|BEGIN)\b/im);
      expect(sql.split(';').length - 1).toBe(1);
    }
    expect(precheck).toContain("'no report is classified, resolved or actioned'");
    expect(precheck.match(/^[ ]*SELECT [0-9]+(?: AS ord)?, /gm) ?? []).toHaveLength(6);
    expect(checker).toMatch(/Rows 1 to 6 must read FAIL then/);
    expect(checker.match(/^[ ]*SELECT [0-9]+(?: AS ord)?, /gm) ?? []).toHaveLength(8);
  });

  it('paste safety: ASCII only, no semicolon in a literal, no word into in a comment or literal', () => {
    for (const sql of [migration, rollback, precheck, checker]) {
      expect(/^[\x09\x0A\x0D\x20-\x7E]*$/.test(sql)).toBe(true);
      const literals = sql.match(/'(?:[^']|'')*'/g) ?? [];
      expect(literals.filter((literal) => literal.includes(';'))).toEqual([]);
      expect(literals.filter((literal) => /into/i.test(literal))).toEqual([]);
      expect(sql.split('\n').filter((line) => line.trimStart().startsWith('--') && /into/i.test(line))).toEqual([]);
    }
  });

  describe('negative controls', () => {
    it('a missing category-required CHECK is caught', () => {
      const broken = migration.replace("CHECK (status NOT IN ('classified', 'resolved') OR category IS NOT NULL)", 'CHECK (true)');
      expect(columnProblems(broken)).toContain('category required CHECK');
    });
    it('a fourth category value is caught', () => {
      const broken = migration.replace("('bug', 'support', 'feature')", "('bug', 'support', 'feature', 'other')");
      expect(columnProblems(broken)).toContain('category CHECK');
    });
  });
});

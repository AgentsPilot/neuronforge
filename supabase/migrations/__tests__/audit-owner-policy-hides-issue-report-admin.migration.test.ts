/**
 * Guard over migration 20261163: the owner policy on `audit_trail` also hides
 * `issue_report_admin` (issue reporting admin side; workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md task A.2, SA RC-5, RC-9;
 * requirement RC-R7 f).
 *
 * WHY. The admin's status changes and screenshot deletions are written
 * against the report owner's account (`user_id` = the owner, `actor_id` = the
 * admin), so the owner would read them back under BD-26 unless the entity
 * type is owner-hidden. The owner RLS policy holds a literal list that
 * changes only by migration. A copy of 20261035 with one literal added.
 *
 * THE FILES (no comments inside: pasted by hand in the Supabase SQL editor)
 *   supabase/migrations/20261163_audit_trail_owner_policy_hides_issue_report_admin.sql
 *   supabase/SQL Scripts/20261163_audit_trail_owner_policy_hides_issue_report_admin_rollback.sql
 *     Restores exactly the 20261035 USING expression. Rolling back SHOWS any
 *     issue_report_admin rows to owners again, so it is safe only before merge (SA RC-9).
 *
 * The registry (`OWNER_HIDDEN_ENTITY_TYPES`) holds `issue_report_admin` since
 * this migration was applied (2026-12-13); the 20261035 guard is pinned to its
 * own literal five since then.
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { OWNER_HIDDEN_ENTITY_TYPES } from '../../../lib/audit/ownerVisibility';

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, 'supabase', 'migrations');
const MIGRATION = join(MIGRATIONS_DIR, '20261163_audit_trail_owner_policy_hides_issue_report_admin.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261163_audit_trail_owner_policy_hides_issue_report_admin_rollback.sql');
const PREVIOUS = join(MIGRATIONS_DIR, '20261035_audit_trail_owner_policy_hides_queue_items.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-audit-owner-policy-issue-report-admin.sql');
const CHECKER = join(ROOT, 'scripts', 'check-audit-owner-policy-issue-report-admin-migration.sql');

const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const flatOf = (text: string) => text.replace(/\s+/g, ' ').trim();
const POLICY = '"Users can view their own audit logs"';
const EXPECTED_HIDDEN = [
  'ai_action',
  'bos_queue_item',
  'business_os_account_plan',
  'business_os_credit_lot',
  'business_os_credit_period',
  'issue_report_admin',
];

function literalsOf(sql: string): string[] {
  return [...sql.matchAll(/'([^']*)'/g)].map((match) => match[1]);
}

function usingOf(file: string): string {
  const match = flatOf(read(file)).match(/ALTER POLICY "Users can view their own audit logs" ON public\.audit_trail (USING \(.*\));/);
  expect(match).not.toBeNull();
  return match ? match[1] : '';
}

describe('SQL-editor safety (pasted by hand)', () => {
  const files: Array<[string, string]> = [
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
  ];

  it.each(files)('%s exists', (_name, file) => {
    expect(existsSync(file)).toBe(true);
  });

  it.each(files)('%s has no line comment and no block comment, and is ASCII', (_name, file) => {
    const text = read(file);
    expect(text).not.toContain('--');
    expect(text).not.toContain('/*');
    expect(/^[\x09\x0A\x20-\x7E]*$/.test(text)).toBe(true);
  });

  it.each(files)('%s holds only letters, digits, underscores and spaces inside string literals', (_name, file) => {
    for (const literal of literalsOf(read(file))) {
      expect({ literal, ok: /^[A-Za-z0-9_ ]*$/.test(literal) }).toEqual({ literal, ok: true });
    }
  });

  it('20261163 is used by exactly one migration file', () => {
    expect(readdirSync(MIGRATIONS_DIR).filter((name) => name.startsWith('20261163'))).toEqual([
      '20261163_audit_trail_owner_policy_hides_issue_report_admin.sql',
    ]);
  });
});

describe('the migration', () => {
  const flat = flatOf(read(MIGRATION));

  it('is one transaction with a local lock timeout', () => {
    expect(flat.startsWith("BEGIN; SET LOCAL lock_timeout = '5s';")).toBe(true);
    expect(flat.endsWith('COMMIT;')).toBe(true);
    expect(flat.match(/\bBEGIN;/g)).toHaveLength(1);
    expect(flat.match(/\bCOMMIT;/g)).toHaveLength(1);
  });

  it('alters exactly the owner policy, by name, and nothing else', () => {
    expect(flat.match(/ALTER POLICY/g)).toHaveLength(1);
    expect(flat).toContain(`ALTER POLICY ${POLICY} ON public.audit_trail USING (`);
    expect(flat).not.toMatch(/\b(DROP|CREATE|RENAME|DELETE|UPDATE|INSERT|TRUNCATE|GRANT|REVOKE)\b/);
    expect(flat).not.toMatch(/\b(?:TO|FOR)\b|WITH CHECK/);
    expect(flat).not.toContain('service_role_bypass_rls');
  });

  it('keeps the owner scope and the null arm; its NOT IN list is the six types, sorted', () => {
    expect(flat).toContain('auth.uid() = user_id AND (entity_type IS NULL OR entity_type NOT IN (');
    const listed = flat.match(/NOT IN \(([^)]*)\)/);
    const literals = literalsOf(listed ? listed[1] : '');
    expect(literals).toEqual([...literals].sort());
    expect(literals).toEqual(EXPECTED_HIDDEN);
  });

  it('its NOT IN list equals OWNER_HIDDEN_ENTITY_TYPES (the registry, SA RC-9)', () => {
    expect([...OWNER_HIDDEN_ENTITY_TYPES].sort()).toEqual(EXPECTED_HIDDEN);
  });

  it('differs from 20261035 (the latest owner-policy migration before it) by exactly the one added literal (SA RC-9)', () => {
    const previous = usingOf(PREVIOUS);
    const current = usingOf(MIGRATION);
    expect(current.replace(", 'issue_report_admin'", '')).toBe(previous);
    expect(current).not.toBe(previous);
  });

  it('no other migration altered the owner policy between 20261035 and 20261163', () => {
    const between = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql') && name.slice(0, 8) > '20261035' && name.slice(0, 8) < '20261163')
      .filter((name) => read(join(MIGRATIONS_DIR, name)).includes('ALTER POLICY "Users can view their own audit logs"'));
    expect(between).toEqual([]);
  });
});

describe('the rollback', () => {
  const flat = flatOf(read(ROLLBACK));

  it('is one transaction with a local lock timeout and one ALTER POLICY by name', () => {
    expect(flat.startsWith("BEGIN; SET LOCAL lock_timeout = '5s';")).toBe(true);
    expect(flat.endsWith('COMMIT;')).toBe(true);
    expect(flat.match(/ALTER POLICY/g)).toHaveLength(1);
    expect(flat).not.toMatch(/\b(DROP|CREATE|RENAME|DELETE|UPDATE|INSERT|TRUNCATE|GRANT|REVOKE)\b/);
  });

  it('restores exactly the 20261035 USING expression', () => {
    expect(usingOf(ROLLBACK)).toBe(usingOf(PREVIOUS));
    expect(flat).not.toContain('issue_report_admin');
  });
});

describe('the pre-check and the checker', () => {
  const precheck = read(PRECHECK);
  const checker = read(CHECKER);

  it('are read-only, one statement each', () => {
    for (const sql of [precheck, checker]) {
      expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|REVOKE|DO|BEGIN)\b/im);
      expect(sql.split(';').length - 1).toBe(1);
    }
  });

  it('the pre-check expects the five 20261035 types; the checker expects the six, and says row 3 must FAIL before', () => {
    expect(flatOf(precheck)).toContain(
      "ARRAY['ai_action', 'bos_queue_item', 'business_os_account_plan', 'business_os_credit_lot', 'business_os_credit_period']::text[]"
    );
    expect(flatOf(checker)).toContain(
      "ARRAY['ai_action', 'bos_queue_item', 'business_os_account_plan', 'business_os_credit_lot', 'business_os_credit_period', 'issue_report_admin']::text[]"
    );
    expect(checker).toMatch(/Row 3 must read FAIL then/);
    expect(precheck.match(/^[ ]*SELECT [0-9]+(?: AS ord)?, /gm) ?? []).toHaveLength(5);
    expect(checker.match(/^[ ]*SELECT [0-9]+(?: AS ord)?, /gm) ?? []).toHaveLength(5);
  });

  it('paste safety: no word into in a comment or literal', () => {
    for (const sql of [precheck, checker]) {
      const literals = sql.match(/'(?:[^']|'')*'/g) ?? [];
      expect(literals.filter((literal) => /into/i.test(literal))).toEqual([]);
      expect(sql.split('\n').filter((line) => line.trimStart().startsWith('--') && /into/i.test(line))).toEqual([]);
    }
  });
});

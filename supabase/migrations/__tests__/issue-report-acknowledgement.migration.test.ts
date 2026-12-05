/**
 * Guard over migration 20261141, the acknowledgement row of a problem report
 * (Business OS issue reporting slice 1.4a; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md §5, §15.1 with SA Review
 * 1.4 RC-1 to RC-4; requirement OQ-S5, CR-5, CR-6, SR-4, SR-5).
 *
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration in the Supabase SQL editor; the pre-check and the checker are run
 * read-only. This file pins the text so a later edit cannot widen a grant,
 * switch the submit function to SECURITY DEFINER, let a CHECK drift from the
 * constants of issueReportOutboxModel.ts, or let a body hash stop matching the
 * committed body.
 *
 * RC-2: every hash of a function body is md5 of `prosrc` with every carriage
 * return removed, because a paste can store the body with CRLF line ends. The
 * constants written in the SQL are RECOMPUTED here from the committed bodies
 * (the 20261139 one between its `$submit$` tags, and the 20261141 one), and a
 * CRLF control proves the normalisation makes the two forms hash equal.
 *
 * Each rule is a detector returning its problems ([] means it holds). The
 * negative controls feed planted, broken copies to the same detectors, so a
 * detector that cannot fail is caught here.
 *
 * Pure: reads files and imports constants. No database, no network.
 */

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISSUE_REPORT_OUTBOX_KEY_PREFIX,
  ISSUE_REPORT_OUTBOX_KINDS,
  ISSUE_REPORT_OUTBOX_SKIP_REASONS,
} from '@/lib/business-os/issue-reports/issueReportOutboxModel';

const ROOT = process.cwd();
const readRaw = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
const CR = String.fromCharCode(13);
const stripCr = (text: string) => text.split(CR).join('');

const FILE = {
  migration: ['supabase', 'migrations', '20261141_issue_report_acknowledgement.sql'],
  rollback: ['supabase', 'SQL Scripts', '20261141_issue_report_acknowledgement_rollback.sql'],
  precheck: ['scripts', 'precheck-issue-report-acknowledgement.sql'],
  checker: ['scripts', 'check-issue-report-acknowledgement-migration.sql'],
} as const;

const raw = Object.fromEntries(Object.entries(FILE).map(([name, parts]) => [name, readRaw(...parts)])) as Record<
  keyof typeof FILE,
  string
>;
const migration1139 = readRaw('supabase', 'migrations', '20261139_issue_report_outbox.sql');

const TABLE = 'public.issue_report_outbox';
const SUBMIT = 'public.issue_report_submit(uuid, text, text, text, text, text, text)';
const SEARCH_PATH = 'SET search_path = pg_catalog, public, pg_temp';
const HASH_EXPR = "pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), ''))";

/** The kinds and skip reasons 20261139 wrote (1.3a): what the pre-guard expects and the rollback restores. */
const KINDS_1_3A = ['support_email'] as const;
const SKIP_REASONS_1_3A = ['cancelled_by_admin', 'report_missing', 'account_missing'] as const;
const NEW_KINDS = ['acknowledgement'] as const;
const NEW_SKIP_REASONS = ['no_account_email', 'account_closed', 'recipient_not_allowlisted'] as const;

// ── Helpers ────────────────────────────────────────────────────────────────

const codeOf = (sql: string) => sql.split('\n').filter((line) => !line.startsWith('--')).join('\n');
const withoutLiterals = (sql: string) => sql.replace(/'(?:[^']|'')*'/g, "''");
const squash = (sql: string) => sql.replace(/\s+/g, ' ');
const quotedList = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

function between(sql: string, start: string, end: string): string {
  const from = sql.indexOf(start);
  if (from < 0) return '';
  const to = sql.indexOf(end, from + start.length);
  return to < 0 ? '' : sql.slice(from, to + end.length);
}

/** The text Postgres stores as `prosrc`: everything between `AS $submit$` and the closing `$submit$;`. */
function submitBodyOf(sql: string): string {
  const open = sql.indexOf('AS $submit$');
  if (open < 0) return '';
  const start = open + 'AS $submit$'.length;
  const close = sql.indexOf('$submit$;', start);
  return close < 0 ? '' : sql.slice(start, close);
}

/** The whole submit statement, from CREATE to the closing tag. */
function submitStatementOf(sql: string): string {
  const start = sql.search(/CREATE (OR REPLACE )?FUNCTION public\.issue_report_submit\(/);
  if (start < 0) return '';
  const close = sql.indexOf('$submit$;', start);
  return close < 0 ? '' : sql.slice(start, close + '$submit$;'.length);
}

/** How pg_get_constraintdef renders each CHECK, written as a SQL literal (quotes doubled). */
const kindDef = (kinds: readonly string[]) =>
  kinds.length === 1
    ? `'CHECK ((kind = ''${kinds[0]}''::text))'`
    : `'CHECK ((kind = ANY (ARRAY[${kinds.map((k) => `''${k}''::text`).join(', ')}])))'`;
const skipDef = (reasons: readonly string[]) =>
  `'CHECK (((skip_reason IS NULL) OR (skip_reason = ANY (ARRAY[${reasons.map((r) => `''${r}''::text`).join(', ')}]))))'`;

/** The ALTER TABLE that swaps both CHECKs, squashed, for a given pair of value lists. */
const alterFor = (kinds: readonly string[], reasons: readonly string[]) =>
  `ALTER TABLE ${TABLE} DROP CONSTRAINT issue_report_outbox_kind_check, ADD CONSTRAINT issue_report_outbox_kind_check ` +
  `CHECK (kind IN (${quotedList(kinds)})), DROP CONSTRAINT issue_report_outbox_skip_reason_check, ` +
  `ADD CONSTRAINT issue_report_outbox_skip_reason_check CHECK (skip_reason IS NULL OR skip_reason IN (${quotedList(reasons)}));`;

const OLD_BODY = submitBodyOf(migration1139);
const OLD_MD5 = md5(stripCr(OLD_BODY));
const NEW_BODY = submitBodyOf(raw.migration);
const NEW_MD5 = md5(stripCr(NEW_BODY));

interface Token {
  kind: 'comment' | 'string';
  text: string;
}

/** Comments and single-quoted literals, recursing into `$tag$` bodies. */
function scan(sql: string): { tokens: Token[]; unterminated: boolean } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < sql.length) {
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      tokens.push({ kind: 'comment', text: sql.slice(i, end === -1 ? sql.length : end) });
      i = end === -1 ? sql.length : end;
      continue;
    }
    if (sql.startsWith('/*', i)) {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) return { tokens, unterminated: true };
      tokens.push({ kind: 'comment', text: sql.slice(i, end + 2) });
      i = end + 2;
      continue;
    }
    const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
    if (tag) {
      const close = sql.indexOf(tag[0], i + tag[0].length);
      if (close === -1) return { tokens, unterminated: true };
      const inner = scan(sql.slice(i + tag[0].length, close));
      if (inner.unterminated) return { tokens, unterminated: true };
      tokens.push(...inner.tokens);
      i = close + tag[0].length;
      continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      let text = '';
      for (;;) {
        if (j >= sql.length) return { tokens, unterminated: true };
        if (sql[j] === "'" && sql[j + 1] === "'") {
          text += "''";
          j += 2;
          continue;
        }
        if (sql[j] === "'") break;
        text += sql[j];
        j += 1;
      }
      tokens.push({ kind: 'string', text });
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return { tokens, unterminated: false };
}

// ── Detectors ──────────────────────────────────────────────────────────────

/** RC-3 and the repo paste rules: ASCII, LF, header-only comments with no ; or ', no backslash, no "into" or ; in a literal or comment. */
function pasteProblems(sql: string): string[] {
  const problems: string[] = [];
  if (sql.includes(CR)) problems.push('CR found (must be LF)');
  if (/[^\x00-\x7f]/.test(sql)) problems.push('non-ASCII character');
  if (sql.includes('/*')) problems.push('a block comment');
  if (sql.includes(String.fromCharCode(92))) problems.push('a backslash');
  const lines = sql.split('\n');
  const firstCode = lines.findIndex((line) => line !== '' && !line.startsWith('--'));
  lines.forEach((line, index) => {
    if (line.includes('--') && !(line.startsWith('-- ') && index < firstCode && !/[;']/.test(line))) {
      problems.push(`comment at line ${index + 1} is not a clean header line`);
    }
  });
  const scanned = scan(sql);
  if (scanned.unterminated) problems.push('an unterminated literal or dollar quote');
  for (const token of scanned.tokens) {
    if (/\binto\b/i.test(token.text)) problems.push(`the word "into" in a ${token.kind}: ${token.text.slice(0, 60)}`);
    if (token.kind === 'string' && /;|--/.test(token.text)) problems.push(`a semicolon or -- in a literal: ${token.text.slice(0, 60)}`);
  }
  if (/^\s*\\/m.test(sql)) problems.push('a psql meta-command');
  if (/\bSELECT\b[^;]*?\bINTO\s+v_/i.test(sql) || /\bRETURNING\b[^;]*?\bINTO\b/i.test(sql)) problems.push('SELECT or RETURNING ... INTO');
  return problems;
}

/** "into" appears only as the given INSERT INTO keywords. */
function intoProblems(sql: string, inserts: readonly string[]): string[] {
  const problems: string[] = [];
  let rest = sql;
  for (const insert of new Set(inserts)) {
    const expected = inserts.filter((i) => i === insert).length;
    if (sql.split(insert).length - 1 !== expected) problems.push(`${insert} is not there ${expected} time(s)`);
    rest = rest.split(insert).join('');
  }
  if (/into/i.test(rest)) problems.push('"into" outside the INSERT INTO keywords');
  return problems;
}

/** One transaction: lock_timeout first, pre-guard before the ALTER, post-condition after the grants, NOTIFY last. */
function structureProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = codeOf(sql).trim();
  if (!code.startsWith("BEGIN;\n\nSET LOCAL lock_timeout = '5s';\n")) problems.push('does not open with BEGIN then lock_timeout');
  if ((code.match(/^BEGIN;$/gm) ?? []).length !== 1 || (code.match(/^COMMIT;$/gm) ?? []).length !== 1) {
    problems.push('not exactly one BEGIN and one COMMIT');
  }
  if (!code.endsWith("NOTIFY pgrst, 'reload schema';\n\nCOMMIT;")) problems.push('NOTIFY pgrst is not last before COMMIT');
  const guardEnd = code.indexOf('$pre_guard$;');
  const alter = code.indexOf(`ALTER TABLE ${TABLE}`);
  const fn = code.indexOf('CREATE OR REPLACE FUNCTION public.issue_report_submit(');
  const grant = code.lastIndexOf('\nGRANT ');
  const post = code.indexOf('DO $post_condition$');
  if (guardEnd < 0 || alter < 0 || guardEnd > alter) problems.push('the pre-guard does not come before the ALTER');
  if (fn < 0 || fn < alter) problems.push('the function is not replaced after the CHECKs are widened');
  if (post < 0 || post < grant || post < fn) problems.push('the post-condition does not come after the function and its grants');
  return problems;
}

/** Only the two CHECK swaps and the one function: nothing else is created, dropped or granted. */
function scopeProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = withoutLiterals(codeOf(sql));
  if (squash(code).split('ALTER TABLE').length - 1 !== 1) problems.push('not exactly one ALTER TABLE');
  if (!squash(code).includes(alterFor(ISSUE_REPORT_OUTBOX_KINDS, ISSUE_REPORT_OUTBOX_SKIP_REASONS).replace(/'[^']*'/g, "''"))) {
    problems.push('the ALTER TABLE is not exactly the two CHECK swaps');
  }
  for (const forbidden of [/CREATE TABLE/i, /CREATE (UNIQUE )?INDEX/i, /CREATE POLICY/i, /CREATE TRIGGER/i, /DROP (TABLE|FUNCTION|INDEX|POLICY|TRIGGER)/i, /REFERENCES/i, /SECURITY\s+DEFINER/i, /CASCADE/i, /COMMENT ON/i]) {
    if (forbidden.test(code)) problems.push(`forbidden: ${forbidden.source}`);
  }
  if ((code.match(/CREATE (OR REPLACE )?FUNCTION/g) ?? []).length !== 1) problems.push('not exactly one function');
  const revokes = code.match(/^REVOKE .*;$/gm) ?? [];
  const grants = code.match(/^GRANT .*;$/gm) ?? [];
  if (JSON.stringify(revokes) !== JSON.stringify([`REVOKE ALL ON FUNCTION ${SUBMIT} FROM PUBLIC, anon, authenticated, service_role;`])) {
    problems.push(`revokes differ: ${revokes.join(' | ')}`);
  }
  if (JSON.stringify(grants) !== JSON.stringify([`GRANT EXECUTE ON FUNCTION ${SUBMIT} TO service_role;`])) problems.push(`grants differ: ${grants.join(' | ')}`);
  if (code.indexOf(revokes[0] ?? '#') > code.indexOf(grants[0] ?? '#')) problems.push('the grant comes before its revoke');
  return problems;
}

/** M-2: the widened CHECKs are exactly the model's constants, in order, under the same names. */
function checkProblems(sql: string): string[] {
  const problems: string[] = [];
  if (!squash(codeOf(sql)).includes(alterFor(ISSUE_REPORT_OUTBOX_KINDS, ISSUE_REPORT_OUTBOX_SKIP_REASONS))) {
    problems.push('the widened CHECKs differ from issueReportOutboxModel.ts');
  }
  if (JSON.stringify(ISSUE_REPORT_OUTBOX_KINDS) !== JSON.stringify([...KINDS_1_3A, ...NEW_KINDS])) problems.push('the model kinds are not 1.3a plus acknowledgement');
  if (JSON.stringify(ISSUE_REPORT_OUTBOX_SKIP_REASONS) !== JSON.stringify([...SKIP_REASONS_1_3A, ...NEW_SKIP_REASONS])) {
    problems.push('the model skip reasons are not 1.3a plus the three D-3 reasons');
  }
  return problems;
}

/** M-3, M-4: the submit function keeps its signature and attributes, and stores the report then one row of each kind. */
function submitProblems(sql: string): string[] {
  const problems: string[] = [];
  const fn = submitStatementOf(sql);
  if (fn === '') return ['the submit function is missing'];
  if (!fn.startsWith('CREATE OR REPLACE FUNCTION public.issue_report_submit(')) problems.push('not CREATE OR REPLACE');
  const params = squash(between(fn, 'issue_report_submit(', ')'));
  const expected =
    'issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text, p_page text, p_area text, p_environment text)';
  if (params !== expected) problems.push(`parameters differ: ${params}`);
  const head = fn.slice(0, fn.indexOf('AS $submit$'));
  if (!head.includes('RETURNS SETOF public.issue_reports\n')) problems.push('does not return the report row');
  if (!/\nLANGUAGE plpgsql\nVOLATILE\nSECURITY INVOKER\n/.test(head)) problems.push('not plpgsql VOLATILE SECURITY INVOKER');
  if (!head.includes(`\n${SEARCH_PATH}\n`)) problems.push('lacks the fixed search_path');
  const flat = squash(fn);
  if (!flat.includes("IF p_user_id IS NULL THEN RAISE EXCEPTION USING ERRCODE = '22023'")) problems.push('does not refuse a NULL user');
  if (!flat.includes('v_report_id := gen_random_uuid(); v_outbox_id := gen_random_uuid(); v_acknowledgement_id := gen_random_uuid();')) {
    problems.push('the ids are not picked first');
  }
  const report =
    'INSERT INTO public.issue_reports (id, user_id, reference, message, category_hint, page, area, environment) ' +
    'VALUES (v_report_id, p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment);';
  const row = (id: string, kind: string) =>
    'INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key) ' +
    `VALUES (${id}, v_report_id, p_user_id, '${kind}', '${ISSUE_REPORT_OUTBOX_KEY_PREFIX}' || ${id}::text);`;
  const support = row('v_outbox_id', ISSUE_REPORT_OUTBOX_KINDS[0]);
  const acknowledgement = row('v_acknowledgement_id', ISSUE_REPORT_OUTBOX_KINDS[1]);
  for (const [name, statement] of [['report', report], ['support email', support], ['acknowledgement', acknowledgement]] as const) {
    if (!flat.includes(statement)) problems.push(`the ${name} insert differs`);
  }
  if (!(flat.indexOf(report) < flat.indexOf(support) && flat.indexOf(support) < flat.indexOf(acknowledgement))) {
    problems.push('the inserts are not report, support email, acknowledgement');
  }
  if ((fn.match(/INSERT INTO/g) ?? []).length !== 3) problems.push('not exactly three inserts');
  if (!flat.includes('RETURN QUERY SELECT report.* FROM public.issue_reports AS report WHERE report.id = v_report_id;')) {
    problems.push('does not return the stored report');
  }
  if (/\bEXCEPTION\s+WHEN\b/i.test(fn)) problems.push('swallows an error (a 23505 must reach the repository retry)');
  return problems;
}

/** RC-2: every body hash uses the one CR-stripping form, and no file renders a definition to hash it. */
function hashFormProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = codeOf(sql);
  if (/pg_get_functiondef/i.test(code)) problems.push('uses pg_get_functiondef');
  const prosrcMentions = (code.match(/prosrc/g) ?? []).length;
  const forms = code.split(HASH_EXPR).length - 1;
  if (prosrcMentions === 0) problems.push('no body hash');
  if (forms !== prosrcMentions) problems.push(`a prosrc read outside the RC-2 form (${forms} of ${prosrcMentions})`);
  return problems;
}

/** The pre-check and the checker: one read-only SELECT, numbered rows, stated count. */
function scriptProblems(sql: string): string[] {
  const problems: string[] = [...pasteProblems(sql)];
  if (/into/i.test(sql)) problems.push('the word "into"');
  if (/(?<![A-Za-z0-9_])SET(?![A-Za-z0-9_])/i.test(sql)) problems.push('a SET');
  const bare = withoutLiterals(codeOf(sql));
  const write = bare.match(
    /(?<![A-Za-z0-9_])(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|GRANT|REVOKE|TRUNCATE|COPY|COMMENT|DO|BEGIN|COMMIT|CALL|LOCK|VACUUM|REFRESH|NOTIFY)(?![A-Za-z0-9_])/i
  );
  if (write) problems.push(`write or control keyword ${write[1]}`);
  if ((sql.match(/;/g) ?? []).length !== 1) problems.push('not exactly one statement');
  if (!codeOf(sql).trimStart().startsWith('WITH\n')) problems.push('does not start with WITH');
  if (!sql.trimEnd().endsWith('ORDER BY checks.ord;')) problems.push('does not end ORDER BY checks.ord');
  if (!sql.includes("CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status")) problems.push('no ok / FAIL status column');
  if (/::regclass|::regprocedure/.test(bare)) problems.push('a raising cast (use to_regclass / to_regprocedure)');
  const ords = [...bare.matchAll(/SELECT ([0-9]+)(?: AS ord)?, ''/g)].map((m) => Number(m[1]));
  const stated = /It returns ([0-9]+) rows\./.exec(sql);
  if (!stated) problems.push('no stated row count');
  if (ords.length === 0 || ords.some((n, i) => n !== i + 1)) problems.push(`rows not numbered 1..n: ${ords.join(',')}`);
  if (stated && Number(stated[1]) !== ords.length) problems.push(`states ${stated[1]} rows, has ${ords.length}`);
  return problems;
}

/** One numbered row of a script, up to the next row or the end of the CTE. */
function rowOf(sql: string, n: number): string {
  const start = sql.indexOf(`  SELECT ${n}${n === 1 ? ' AS ord' : ''}, '`);
  if (start < 0) return '';
  const next = sql.indexOf('\n  UNION ALL\n', start);
  const end = sql.indexOf('\n)\n', start);
  return sql.slice(start, next > 0 && next < end ? next : end);
}

/** RC-4: lock, count and refuse, restore the body, narrow the CHECKs, md5-check, NOTIFY, in that order. */
function rollbackProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = codeOf(sql);
  if (!code.trim().startsWith("BEGIN;\n\nSET LOCAL lock_timeout = '5s';")) problems.push('does not open with BEGIN then lock_timeout');
  if (!code.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';\n\nCOMMIT;")) problems.push('NOTIFY pgrst is not last before COMMIT');
  const guard = squash(between(code, 'DO $rollback_guard$', '$rollback_guard$;'));
  const lock = guard.indexOf(`LOCK TABLE ${TABLE} IN SHARE ROW EXCLUSIVE MODE;`);
  const count = guard.indexOf(`v_rows := (SELECT count(*) FROM ${TABLE} AS outbox WHERE outbox.kind = 'acknowledgement' OR outbox.skip_reason IN (${quotedList(NEW_SKIP_REASONS)}));`);
  if (lock < 0) problems.push('no SHARE ROW EXCLUSIVE lock');
  if (count < 0) problems.push('does not count acknowledgement and new skip reason rows');
  if (lock > count) problems.push('the table is not locked before the count');
  if (!guard.includes('IF v_rows > 0 THEN RAISE')) problems.push('does not refuse when such rows exist');
  if (!guard.includes(`= '${NEW_MD5}') THEN RAISE`)) problems.push('does not refuse a live body other than the 20261141 one');
  const guardEnd = code.indexOf('$rollback_guard$;');
  const restore = code.indexOf('CREATE OR REPLACE FUNCTION public.issue_report_submit(');
  const narrow = code.indexOf(`ALTER TABLE ${TABLE}`);
  const check = code.indexOf('DO $restore_check$');
  const notify = code.indexOf("NOTIFY pgrst, 'reload schema';");
  if (!(guardEnd > 0 && guardEnd < restore && restore < narrow && narrow < check && check < notify)) {
    problems.push('the order is not guard, restore body, narrow CHECKs, md5 check, NOTIFY');
  }
  if (submitBodyOf(sql) !== OLD_BODY) problems.push('the restored body is not the 20261139 body byte for byte');
  const head = submitStatementOf(sql).slice(0, submitStatementOf(sql).indexOf('AS $submit$'));
  if (!/\nLANGUAGE plpgsql\nVOLATILE\nSECURITY INVOKER\n/.test(head) || !head.includes(`\n${SEARCH_PATH}\n`)) {
    problems.push('the restored function lost an attribute');
  }
  if (!squash(code).includes(alterFor(KINDS_1_3A, SKIP_REASONS_1_3A))) problems.push('the CHECKs are not narrowed to the 1.3a sets');
  const verify = between(code, 'DO $restore_check$', '$restore_check$;');
  if (!verify.includes(`= '${OLD_MD5}') THEN`)) problems.push('the restored body is not md5-checked');
  if (!verify.includes(kindDef(KINDS_1_3A)) || !verify.includes(skipDef(SKIP_REASONS_1_3A))) problems.push('the restored CHECKs are not checked');
  const revoke = code.indexOf(`REVOKE ALL ON FUNCTION ${SUBMIT} FROM PUBLIC, anon, authenticated, service_role;`);
  const grant = code.indexOf(`GRANT EXECUTE ON FUNCTION ${SUBMIT} TO service_role;`);
  if (revoke < 0 || grant < 0 || revoke > grant) problems.push('the restored function is not locked down');
  if (/(?<![A-Za-z0-9_])(CASCADE|DROP (TABLE|FUNCTION))(?![A-Za-z0-9_])/i.test(withoutLiterals(code))) problems.push('drops something');
  return problems;
}

// ── The rules over the real files ──────────────────────────────────────────

describe('20261141: the acknowledgement kind and the three-row submit (issue reporting 1.4a)', () => {
  it('M-1: one transaction; lock_timeout; pre-guard before the ALTER; post-condition after the function and grants; NOTIFY last', () => {
    expect(structureProblems(raw.migration)).toEqual([]);
  });

  it('M-1: only the two CHECK swaps and the one function; no table, index, policy, trigger, FK, comment or drop', () => {
    expect(scopeProblems(raw.migration)).toEqual([]);
  });

  it('M-2: the widened CHECKs are the model constants (1.3a values plus the new ones), names unchanged', () => {
    expect(checkProblems(raw.migration)).toEqual([]);
  });

  it('M-3, M-4: the submit function keeps its signature, INVOKER, search_path and lockdown, and inserts the report, then one row of each kind', () => {
    expect(submitProblems(raw.migration)).toEqual([]);
  });

  it('M-5: the pre-guard expects the 20261139 CHECKs and body; the post-condition the new ones, nine CHECKs, the ACL and the table rights', () => {
    const guard = squash(between(codeOf(raw.migration), 'DO $pre_guard$', '$pre_guard$;'));
    expect(guard).toContain(`pg_catalog.to_regclass('${TABLE}') IS NULL THEN RAISE`);
    expect(guard).toContain(`pg_get_constraintdef(con.oid) = ${kindDef(KINDS_1_3A)}) THEN RAISE`);
    expect(guard).toContain(`pg_get_constraintdef(con.oid) = ${skipDef(SKIP_REASONS_1_3A)}) THEN RAISE`);
    expect(guard).toContain(`${HASH_EXPR} = '${OLD_MD5}') THEN RAISE`);
    expect(guard).toContain("pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN RAISE");
    const post = squash(between(raw.migration, 'DO $post_condition$', '$post_condition$;'));
    expect(post).toContain(`pg_get_constraintdef(con.oid) = ${kindDef(ISSUE_REPORT_OUTBOX_KINDS)}) THEN RAISE`);
    expect(post).toContain(`pg_get_constraintdef(con.oid) = ${skipDef(ISSUE_REPORT_OUTBOX_SKIP_REASONS)}) THEN RAISE`);
    expect(post).toContain(`${HASH_EXPR} = '${NEW_MD5}') THEN RAISE`);
    expect(post).toContain('IF v_count <> 9 OR');
    expect(post).toContain('IF v_count <> 2 OR');
    expect(post).toContain("FOREACH v_role IN ARRAY ARRAY['public', 'anon', 'authenticated']");
    expect(post).toContain('AND NOT fn.prosecdef');
    expect(post).toContain("AND fn.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']::text[]");
    expect(post).toContain('AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(fn.proacl) AS acl WHERE acl.grantee = 0)');
    expect(post).toContain("OR NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN");
    expect(post).toContain("pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT')");
  });

  it('M-7: the header names the one-database timing (RC-1), both hashes, the pre-check, the checker and the rollback', () => {
    const header = raw.migration.slice(0, raw.migration.indexOf('\nBEGIN;\n'));
    expect(header).toContain('The development database and the Staging role database are ONE database. Apply once, there,');
    expect(header).toContain('BEFORE the 1.4a PR merges');
    expect(header).toContain('Hold Staging test reports from this apply until then');
    expect(header).toContain(`The 20261139 body is ${OLD_MD5}, the new body ${NEW_MD5}`);
    expect(header).toContain('-- Pre-check scripts/precheck-issue-report-acknowledgement.sql. Checker scripts/check-issue-report-acknowledgement-migration.sql\n');
    expect(header).toContain('-- Rollback supabase/SQL Scripts/20261141_issue_report_acknowledgement_rollback.sql');
  });
});

describe('RC-2: body hashes are recomputed from the committed files', () => {
  it('both bodies were found and differ (non-vacuous)', () => {
    expect(OLD_BODY.startsWith('\nDECLARE\n')).toBe(true);
    expect(NEW_BODY.startsWith('\nDECLARE\n')).toBe(true);
    expect(OLD_BODY.endsWith('\nEND;\n')).toBe(true);
    expect(NEW_BODY).toContain("'acknowledgement'");
    expect(OLD_MD5).not.toBe(NEW_MD5);
  });

  it('CRLF control: the same body with CRLF line ends hashes equal once carriage returns are removed, and differently before', () => {
    const crlf = OLD_BODY.split('\n').join(CR + '\n');
    expect(crlf).not.toBe(OLD_BODY);
    expect(md5(crlf)).not.toBe(OLD_MD5);
    expect(md5(stripCr(crlf))).toBe(OLD_MD5);
  });

  it('every file states the right constant in the right place', () => {
    expect(raw.precheck).toContain(`${HASH_EXPR} = '${OLD_MD5}')`);
    expect(raw.checker).toContain(`${HASH_EXPR} = '${NEW_MD5}')`);
    expect(raw.precheck).not.toContain(NEW_MD5);
    expect(raw.checker).not.toContain(OLD_MD5);
    expect(raw.rollback).toContain(`${HASH_EXPR} = '${NEW_MD5}')`);
    expect(raw.rollback).toContain(`${HASH_EXPR} = '${OLD_MD5}')`);
  });

  it.each(Object.keys(FILE) as Array<keyof typeof FILE>)('%s reads prosrc only through the one CR-stripping form and never renders a definition', (name) => {
    expect(hashFormProblems(raw[name])).toEqual([]);
  });
});

describe('20261141 rollback (RC-4)', () => {
  it('locks, counts and refuses, restores the 20261139 body byte for byte, narrows the CHECKs, md5-checks, then NOTIFY', () => {
    expect(rollbackProblems(raw.rollback)).toEqual([]);
  });

  it('the header says it is unusable once an acknowledgement row exists, and the undo is a 1.4b code revert', () => {
    expect(raw.rollback).toContain('-- Once any acknowledgement row exists this rollback is unusable by design, even for a cancelled row');
    expect(raw.rollback).toContain('-- a code revert of 1.4b, with the rows left in place. No known undo for data');
  });
});

describe('M-9 (RC-3): paste safety and the read-only scripts', () => {
  it.each(Object.keys(FILE) as Array<keyof typeof FILE>)('%s is ASCII, LF, header-only comments, no backslash, no "into" or ; in a literal or comment', (name) => {
    expect(pasteProblems(raw[name])).toEqual([]);
  });

  it('"into" appears only as INSERT INTO keywords: three in the migration, two in the rollback', () => {
    expect(intoProblems(raw.migration, ['INSERT INTO public.issue_reports (', 'INSERT INTO public.issue_report_outbox (', 'INSERT INTO public.issue_report_outbox ('])).toEqual([]);
    expect(intoProblems(raw.rollback, ['INSERT INTO public.issue_reports (', 'INSERT INTO public.issue_report_outbox ('])).toEqual([]);
  });

  it.each([
    ['precheck', 10],
    ['checker', 8],
  ] as const)('%s is one read-only SELECT with %i numbered rows and a stated count', (name, rows) => {
    expect(scriptProblems(raw[name])).toEqual([]);
    expect(raw[name]).toContain(`It returns ${rows} rows.`);
  });

  it('the pre-check gates on the 20261139 CHECKs, body and lockdown, and reports user_id uniqueness as information only (RC-6)', () => {
    expect(rowOf(raw.precheck, 2)).toContain(kindDef(KINDS_1_3A));
    expect(rowOf(raw.precheck, 3)).toContain(skipDef(SKIP_REASONS_1_3A));
    expect(rowOf(raw.precheck, 4)).toContain(OLD_MD5);
    expect(rowOf(raw.precheck, 5)).toContain('NOT fn.prosecdef');
    for (const [row, table] of [[9, 'business_profiles'], [10, 'user_preferences']] as const) {
      const text = rowOf(raw.precheck, row);
      expect(text).toContain("'information only, never a gate.");
      expect(text).toContain(`pg_catalog.to_regclass('public.${table}') AND idx.indisunique`);
      expect(text).toContain("att.attname = 'user_id'");
    }
    expect(raw.precheck).toContain('-- It returns 10 rows. Rows 1 to 8 must say ok.');
  });

  it('the checker rows 1 to 3 are the new facts (they must FAIL before the paste); rows 4 to 7 the kept ones; row 8 information', () => {
    expect(rowOf(raw.checker, 1)).toContain(kindDef(ISSUE_REPORT_OUTBOX_KINDS));
    expect(rowOf(raw.checker, 2)).toContain(skipDef(ISSUE_REPORT_OUTBOX_SKIP_REASONS));
    expect(rowOf(raw.checker, 3)).toContain(NEW_MD5);
    expect(rowOf(raw.checker, 4)).toContain('NOT fn.prosecdef');
    expect(rowOf(raw.checker, 5)).toContain("'UNIQUE (report_id, kind)'");
    expect(rowOf(raw.checker, 8)).toContain("'information only, never a gate.");
    expect(raw.checker).toContain('-- Run it once BEFORE the paste too. Rows 1, 2 and 3 must read FAIL then, which proves this checker can fail.');
  });

  it('.gitattributes keeps each of the four files LF', () => {
    const attributes = readRaw('.gitattributes').replace(/\r\n/g, '\n');
    for (const line of [
      'supabase/migrations/20261141_issue_report_acknowledgement.sql text eol=lf',
      'supabase/SQL[[:space:]]Scripts/20261141_issue_report_acknowledgement_rollback.sql text eol=lf',
      'scripts/precheck-issue-report-acknowledgement.sql text eol=lf',
      'scripts/check-issue-report-acknowledgement-migration.sql text eol=lf',
    ]) {
      expect([line, attributes.split('\n').includes(line)]).toEqual([line, true]);
    }
  });
});

// ── Negative controls: planted, broken copies fail their detector ─────────

describe('20261141 negative controls', () => {
  const plant = (sql: string, from: string, to: string) => {
    expect([from, sql.includes(from)]).toEqual([from, true]);
    return sql.replace(from, to);
  };

  it('a CHECK without acknowledgement, or with a reason the model lacks, fails the CHECK rule', () => {
    expect(checkProblems(plant(raw.migration, "CHECK (kind IN ('support_email', 'acknowledgement'))", "CHECK (kind IN ('support_email'))"))).toEqual([
      'the widened CHECKs differ from issueReportOutboxModel.ts',
    ]);
    expect(checkProblems(plant(raw.migration, "'recipient_not_allowlisted'));", "'recipient_not_allowlisted', 'other'));"))).toEqual([
      'the widened CHECKs differ from issueReportOutboxModel.ts',
    ]);
  });

  it('SECURITY DEFINER, a missing acknowledgement insert or a key from another id fails the submit rule', () => {
    expect(submitProblems(plant(raw.migration, '\nSECURITY INVOKER\n', '\nSECURITY DEFINER\n'))).toContain('not plpgsql VOLATILE SECURITY INVOKER');
    expect(submitProblems(plant(raw.migration, "'issue-report:' || v_acknowledgement_id::text", "'issue-report:' || v_outbox_id::text"))).toContain(
      'the acknowledgement insert differs'
    );
  });

  it('a wider grant fails the scope rule', () => {
    expect(scopeProblems(plant(raw.migration, `GRANT EXECUTE ON FUNCTION ${SUBMIT} TO service_role;`, `GRANT EXECUTE ON FUNCTION ${SUBMIT} TO service_role, authenticated;`))).toEqual([
      expect.stringContaining('grants differ'),
    ]);
  });

  it('a body hash without the CR strip, or a rendered definition, fails the RC-2 rule', () => {
    expect(hashFormProblems(plant(raw.migration, `${HASH_EXPR} = '${OLD_MD5}'`, `pg_catalog.md5(fn.prosrc) = '${OLD_MD5}'`))).toEqual([
      expect.stringContaining('a prosrc read outside the RC-2 form'),
    ]);
    const rendered = plant(raw.checker, '\nWITH\n', '\nWITH\nrendered AS (SELECT pg_catalog.pg_get_functiondef(0) AS d),\n');
    expect(hashFormProblems(rendered)).toContain('uses pg_get_functiondef');
  });

  it('the word into in a comment or a literal, or a semicolon in a literal, fails the paste rule (RC-3)', () => {
    expect(pasteProblems(plant(raw.migration, '-- The whole file is one transaction.', '-- The whole file goes into one transaction.'))).toEqual([
      expect.stringContaining('the word "into" in a comment'),
    ]);
    expect(pasteProblems(plant(raw.migration, "MESSAGE = 'issue report submit: invalid arguments'", "MESSAGE = 'issue report submit; invalid arguments'"))).toEqual([
      expect.stringContaining('a semicolon or -- in a literal'),
    ]);
  });

  it('a rollback that counts before it locks, or narrows before it restores, fails the rollback rule (RC-4)', () => {
    const lock = `  LOCK TABLE ${TABLE} IN SHARE ROW EXCLUSIVE MODE;\n`;
    const late = plant(raw.rollback, lock, '').replace("  IF v_rows > 0 THEN", `${lock}  IF v_rows > 0 THEN`);
    expect(rollbackProblems(late)).toContain('the table is not locked before the count');
    const alter = raw.rollback.slice(raw.rollback.indexOf(`ALTER TABLE ${TABLE}`), raw.rollback.indexOf('DO $restore_check$'));
    const swapped = raw.rollback.replace(alter, '').replace('CREATE OR REPLACE FUNCTION public.issue_report_submit(', `${alter}CREATE OR REPLACE FUNCTION public.issue_report_submit(`);
    expect(rollbackProblems(swapped)).toContain('the order is not guard, restore body, narrow CHECKs, md5 check, NOTIFY');
  });

  it('a restored body that is not byte-equal to 20261139 fails the rollback rule', () => {
    expect(rollbackProblems(plant(raw.rollback, '  v_report_id  uuid;\n  v_outbox_id  uuid;', '  v_report_id uuid;\n  v_outbox_id uuid;'))).toContain(
      'the restored body is not the 20261139 body byte for byte'
    );
  });
});

/**
 * Guard over migration 20261139, the `issue_report_outbox` table and its three
 * functions (Business OS issue reporting slice 1.3a; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §4 to §6, §18.1;
 * requirement OQ-S5, CR-5, CR-6, CR-19, SR-2, SR-4, SR-5; SA Workplan Review
 * 1.3 and Barak's decisions of 2026-11-29).
 *
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration in the Supabase SQL editor; the pre-check and the checkers are run
 * read-only. This file pins the text so a later edit cannot quietly widen a
 * grant, add a policy, switch a function to SECURITY DEFINER, let the claim
 * lose its SKIP LOCKED, let the reaper rewrite a key, or let a CHECK drift from
 * the constants of issueReportOutboxModel.ts.
 *
 * Slice 1.4a (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md F-12, SA RC
 * review): migration 20261141 widened the kind and skip-reason CHECKs, so the
 * model now holds more values than this file's text. This file's text never
 * changes, so its kind and skip-reason pins are the fixed 1.3a lists below;
 * the model is pinned to the 20261141 CHECKs in
 * issue-report-acknowledgement.migration.test.ts, and here only to start with
 * the 1.3a values.
 *
 * Each rule is a detector returning its problems ([] means it holds). The
 * negative controls feed planted, broken copies to the same detectors, so a
 * detector that cannot fail is caught here, not on the live database.
 *
 * The 20261140 cleanup function and its checker are pinned in
 * scripts/__tests__/testAccountCleanupSql.test.ts; this file checks the shape
 * of that checker as a read-only script only.
 *
 * Pure: reads files and imports constants. No database, no network.
 */

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISSUE_REPORT_OUTBOX_BACKOFF_BASE_SECONDS,
  ISSUE_REPORT_OUTBOX_BACKOFF_CEILING_SECONDS,
  ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER,
  ISSUE_REPORT_OUTBOX_ERROR_MESSAGE_PATTERN,
  ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH,
  ISSUE_REPORT_OUTBOX_INITIAL_STATUS,
  ISSUE_REPORT_OUTBOX_KEY_PREFIX,
  ISSUE_REPORT_OUTBOX_KINDS,
  ISSUE_REPORT_OUTBOX_MAX_ATTEMPTS_CEILING,
  ISSUE_REPORT_OUTBOX_MAX_BATCH,
  ISSUE_REPORT_OUTBOX_MIN_LEASE_SECONDS,
  ISSUE_REPORT_OUTBOX_REAPED_MARKER,
  ISSUE_REPORT_OUTBOX_SKIP_REASONS,
  ISSUE_REPORT_OUTBOX_STATUSES,
  isIssueReportOutboxErrorCode,
  issueReportOutboxIdempotencyKey,
} from '@/lib/business-os/issue-reports/issueReportOutboxModel';

const ROOT = process.cwd();
const readRaw = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const md5 = (text: string) => createHash('md5').update(text).digest('hex');

const FILE = {
  migration: ['supabase', 'migrations', '20261139_issue_report_outbox.sql'],
  rollback: ['supabase', 'SQL Scripts', '20261139_issue_report_outbox_rollback.sql'],
  precheck: ['scripts', 'precheck-issue-report-outbox.sql'],
  checker: ['scripts', 'check-issue-report-outbox-migration.sql'],
  checker140: ['scripts', 'check-test-account-cleanup-issue-report-outbox-migration.sql'],
} as const;

const raw = Object.fromEntries(Object.entries(FILE).map(([name, parts]) => [name, readRaw(...parts)])) as Record<
  keyof typeof FILE,
  string
>;

const TABLE = 'public.issue_report_outbox';

/** The kinds and skip reasons 20261139 itself wrote (1.3a), fixed: the file's text never changes (F-12). */
const KINDS_1_3A = ['support_email'] as const;
const SKIP_REASONS_1_3A = ['cancelled_by_admin', 'report_missing', 'account_missing'] as const;
const CLEANUP_8 = 'public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)';
const SEARCH_PATH = 'SET search_path = pg_catalog, public, pg_temp';

/** The three functions: signature as REVOKE / GRANT name it, and the dollar tag of its body. */
const FUNCTIONS = [
  { name: 'issue_report_submit', signature: 'public.issue_report_submit(uuid, text, text, text, text, text, text)', tag: '$submit$' },
  { name: 'claim_due_issue_report_outbox', signature: 'public.claim_due_issue_report_outbox(uuid, integer, text[])', tag: '$claim$' },
  { name: 'reap_stale_issue_report_outbox', signature: 'public.reap_stale_issue_report_outbox(integer, integer)', tag: '$reap$' },
] as const;

/** Workplan §4.1, in table order: name, type, NOT NULL. */
const COLUMNS: ReadonlyArray<readonly [string, string, boolean]> = [
  ['id', 'uuid', true],
  ['report_id', 'uuid', true],
  ['user_id', 'uuid', true],
  ['kind', 'text', true],
  ['status', 'text', true],
  ['idempotency_key', 'text', true],
  ['attempts', 'integer', true],
  ['claimed_by', 'uuid', false],
  ['claimed_at', 'timestamptz', false],
  ['next_attempt_at', 'timestamptz', false],
  ['error_message', 'text', false],
  ['skip_reason', 'text', false],
  ['external_ref', 'text', false],
  ['sent_at', 'timestamptz', false],
  ['created_at', 'timestamptz', true],
];

const CHECK_NAMES = [
  'issue_report_outbox_kind_check',
  'issue_report_outbox_status_check',
  'issue_report_outbox_idempotency_key_shape',
  'issue_report_outbox_attempts_check',
  'issue_report_outbox_error_message_shape',
  'issue_report_outbox_skip_reason_check',
  'issue_report_outbox_external_ref_length',
  'issue_report_outbox_sent_shape',
  'issue_report_outbox_skipped_shape',
];

const FK_REPORT = 'issue_report_outbox_report_id_fkey';
const FK_USER = 'issue_report_outbox_user_id_fkey';

/** The 20261047 comment, read from that migration so the rollback is compared with the real bytes. */
const OLD_COMMENT = (() => {
  const source = readRaw('supabase', 'migrations', '20261047_rate_limit_counters.sql').replace(/\r\n/g, '\n');
  const match = /COMMENT ON TABLE public\.rate_limit_counters IS\n {2}'([^']*)';/.exec(source);
  return match ? match[1] : '';
})();

// ── Helpers ────────────────────────────────────────────────────────────────

/** The SQL without its `--` comment lines. */
const codeOf = (sql: string) => sql.split('\n').filter((line) => !line.startsWith('--')).join('\n');
/** The SQL with every single-quoted literal emptied, so keywords inside messages and row names do not count. */
const withoutLiterals = (sql: string) => sql.replace(/'(?:[^']|'')*'/g, "''");
const squash = (sql: string) => sql.replace(/\s+/g, ' ');
const quotedList = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

function between(sql: string, start: string, end: string): string {
  const from = sql.indexOf(start);
  if (from < 0) return '';
  const to = sql.indexOf(end, from + start.length);
  return to < 0 ? '' : sql.slice(from, to + end.length);
}

/** The CREATE TABLE body, from its opening line to the closing `);`. */
const tableOf = (sql: string) => between(sql, `CREATE TABLE ${TABLE} (\n`, '\n);');

/** The body of one named constraint, whitespace squashed. */
function constraintOf(sql: string, name: string): string {
  const table = tableOf(sql).replace(/\n\);$/, '');
  const at = table.indexOf(`CONSTRAINT ${name}\n`);
  if (at < 0) return '';
  const next = table.indexOf('\n  CONSTRAINT ', at + 1);
  return squash(table.slice(at, next < 0 ? table.length : next)).trim().replace(/,$/, '');
}

/** One whole CREATE FUNCTION statement, from its name to the closing tag. */
function functionOf(sql: string, name: string, tag: string): string {
  const start = sql.indexOf(`CREATE FUNCTION public.${name}(`);
  if (start < 0) return '';
  const open = sql.indexOf(`AS ${tag}\n`, start);
  const close = open < 0 ? -1 : sql.indexOf(`\n${tag};`, open + tag.length);
  return close < 0 ? '' : sql.slice(start, close + tag.length + 2);
}

interface Token {
  kind: 'comment' | 'string';
  text: string;
}

/** Comments and single-quoted literals, recursing into `$tag$` bodies (a function or DO body is itself a literal). */
function scan(sql: string): { tokens: Token[]; code: string; unterminated: boolean } {
  const tokens: Token[] = [];
  let code = '';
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
      if (end === -1) return { tokens, code, unterminated: true };
      tokens.push({ kind: 'comment', text: sql.slice(i, end + 2) });
      i = end + 2;
      continue;
    }
    const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
    if (tag) {
      const close = sql.indexOf(tag[0], i + tag[0].length);
      if (close === -1) return { tokens, code, unterminated: true };
      const inner = scan(sql.slice(i + tag[0].length, close));
      if (inner.unterminated) return { tokens, code, unterminated: true };
      tokens.push(...inner.tokens);
      code += inner.code;
      i = close + tag[0].length;
      continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      let text = '';
      for (;;) {
        if (j >= sql.length) return { tokens, code, unterminated: true };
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
    code += sql[i];
    i += 1;
  }
  return { tokens, code, unterminated: false };
}

// ── Detectors ──────────────────────────────────────────────────────────────

/** One transaction; lock_timeout; pre-guard before the table; post-condition after the grants and the comment; NOTIFY last. */
function structureProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = codeOf(sql).trim();
  if (!code.startsWith("BEGIN;\n\nSET LOCAL lock_timeout = '5s';\n")) problems.push('does not open with BEGIN then lock_timeout');
  if ((code.match(/^BEGIN;$/gm) ?? []).length !== 1 || (code.match(/^COMMIT;$/gm) ?? []).length !== 1) {
    problems.push('not exactly one BEGIN and one COMMIT');
  }
  if (!code.endsWith("NOTIFY pgrst, 'reload schema';\n\nCOMMIT;")) problems.push('NOTIFY pgrst is not last before COMMIT');
  const guardEnd = code.indexOf('$pre_guard$;');
  const create = code.indexOf(`CREATE TABLE ${TABLE} (`);
  const comment = code.indexOf('COMMENT ON TABLE public.rate_limit_counters IS');
  const post = code.indexOf('DO $post_condition$');
  if (guardEnd < 0 || create < 0 || guardEnd > create) problems.push('the pre-guard does not come before the table');
  if (post < 0 || post < code.lastIndexOf('\nGRANT ') || post < comment) problems.push('the post-condition does not come after the grants and the comment');
  return problems;
}

/** The 15 columns, in order, with type and nullability; the four defaults; nothing else. */
function columnProblems(sql: string): string[] {
  const problems: string[] = [];
  const table = tableOf(sql);
  if (table === '') return ['no CREATE TABLE'];
  const columnLines = table.split('\n').slice(1).filter((line) => /^  [a-z_]+ +(uuid|text|integer|timestamptz) /.test(line));
  const found = columnLines.map((line) => {
    const m = /^  ([a-z_]+) +(uuid|text|integer|timestamptz) +(NOT NULL|NULL|PRIMARY KEY)/.exec(line);
    return m ? [m[1], m[2], m[3] !== 'NULL'] : [line];
  });
  if (JSON.stringify(found) !== JSON.stringify(COLUMNS)) problems.push(`columns differ: ${JSON.stringify(found)}`);
  const defaults = columnLines.filter((line) => line.includes(' DEFAULT ')).map((line) => squash(line).trim());
  const expected = [
    'id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
    `status text NOT NULL DEFAULT '${ISSUE_REPORT_OUTBOX_INITIAL_STATUS}',`,
    'attempts integer NOT NULL DEFAULT 0,',
    'created_at timestamptz NOT NULL DEFAULT now(),',
  ];
  if (JSON.stringify(defaults) !== JSON.stringify(expected)) problems.push(`defaults differ: ${JSON.stringify(defaults)}`);
  return problems;
}

/** The nine named CHECKs, in order, with the values of issueReportOutboxModel.ts. */
function checkConstraintProblems(sql: string): string[] {
  const problems: string[] = [];
  const named = [...tableOf(sql).matchAll(/CONSTRAINT (issue_report_outbox_\w+)\n\s+CHECK \(/g)].map((m) => m[1]);
  if (JSON.stringify(named) !== JSON.stringify(CHECK_NAMES)) problems.push(`named CHECKs differ: ${named.join(',')}`);
  const expect = (name: string, body: string) => {
    if (constraintOf(sql, name) !== `CONSTRAINT ${name} CHECK ${body}`) problems.push(`${name} differs: ${constraintOf(sql, name)}`);
  };
  expect('issue_report_outbox_kind_check', `(kind IN (${quotedList(KINDS_1_3A)}))`);
  expect('issue_report_outbox_status_check', `(status IN (${quotedList(ISSUE_REPORT_OUTBOX_STATUSES)}))`);
  expect('issue_report_outbox_idempotency_key_shape', `(idempotency_key = ('${ISSUE_REPORT_OUTBOX_KEY_PREFIX}' || id::text))`);
  expect('issue_report_outbox_attempts_check', '(attempts >= 0)');
  expect('issue_report_outbox_error_message_shape', `(error_message IS NULL OR error_message ~ '${ISSUE_REPORT_OUTBOX_ERROR_MESSAGE_PATTERN.source}')`);
  expect('issue_report_outbox_skip_reason_check', `(skip_reason IS NULL OR skip_reason IN (${quotedList(SKIP_REASONS_1_3A)}))`);
  expect('issue_report_outbox_external_ref_length', `(external_ref IS NULL OR char_length(external_ref) <= ${ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH})`);
  expect('issue_report_outbox_sent_shape', "((status = 'sent') = (sent_at IS NOT NULL))");
  expect('issue_report_outbox_skipped_shape', "(status <> 'skipped' OR skip_reason IS NOT NULL)");
  return problems;
}

/** Two named FKs, both ON DELETE CASCADE; the two unique keys; exactly the two indexes. */
function keyProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = withoutLiterals(codeOf(sql));
  if ((code.match(/REFERENCES/g) ?? []).length !== 2) problems.push('not exactly two REFERENCES');
  if (constraintOf(sql, FK_REPORT) !== `CONSTRAINT ${FK_REPORT} FOREIGN KEY (report_id) REFERENCES public.issue_reports (id) ON DELETE CASCADE`) {
    problems.push('the report_id foreign key is not issue_reports on delete cascade under its name');
  }
  if (constraintOf(sql, FK_USER) !== `CONSTRAINT ${FK_USER} FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE`) {
    problems.push('the user_id foreign key is not auth.users on delete cascade under its name');
  }
  if (constraintOf(sql, 'issue_report_outbox_idempotency_key_key') !== 'CONSTRAINT issue_report_outbox_idempotency_key_key UNIQUE (idempotency_key)') {
    problems.push('the idempotency key is not unique by name');
  }
  if (constraintOf(sql, 'issue_report_outbox_report_kind_key') !== 'CONSTRAINT issue_report_outbox_report_kind_key UNIQUE (report_id, kind)') {
    problems.push('(report_id, kind) is not unique by name');
  }
  const indexes = squash(code).match(/CREATE (UNIQUE )?INDEX [^;]*;/g) ?? [];
  const expected = [
    `CREATE INDEX issue_report_outbox_due ON ${TABLE} (created_at) WHERE status = '';`,
    `CREATE INDEX issue_report_outbox_user ON ${TABLE} (user_id);`,
  ];
  if (JSON.stringify(indexes) !== JSON.stringify(expected)) problems.push(`indexes differ: ${indexes.join(' | ')}`);
  if (!codeOf(sql).includes(`  ON ${TABLE} (created_at) WHERE status = 'pending';`)) problems.push('the due index is not for pending rows');
  return problems;
}

/** RLS on, no policy; table revoke from all four roles, then service_role S/I/U/D; per function the lockdown pair. */
function accessProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = withoutLiterals(codeOf(sql));
  if (!code.includes(`ALTER TABLE ${TABLE} ENABLE ROW LEVEL SECURITY;`)) problems.push('row level security is not enabled');
  if (/CREATE POLICY/i.test(code)) problems.push('creates a policy');
  if (/CREATE TRIGGER/i.test(code)) problems.push('creates a trigger');
  if (/SECURITY\s+DEFINER/i.test(code)) problems.push('says SECURITY DEFINER');
  const revokes = code.match(/^REVOKE .*;$/gm) ?? [];
  const grants = code.match(/^GRANT .*;$/gm) ?? [];
  const expectedRevokes = [
    `REVOKE ALL ON TABLE ${TABLE} FROM PUBLIC, anon, authenticated, service_role;`,
    ...FUNCTIONS.map((f) => `REVOKE ALL ON FUNCTION ${f.signature} FROM PUBLIC, anon, authenticated, service_role;`),
  ];
  const expectedGrants = [
    `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${TABLE} TO service_role;`,
    ...FUNCTIONS.map((f) => `GRANT EXECUTE ON FUNCTION ${f.signature} TO service_role;`),
  ];
  if (JSON.stringify(revokes) !== JSON.stringify(expectedRevokes)) problems.push(`revokes differ: ${revokes.join(' | ')}`);
  if (JSON.stringify(grants) !== JSON.stringify(expectedGrants)) problems.push(`grants differ: ${grants.join(' | ')}`);
  for (let i = 0; i < expectedGrants.length; i += 1) {
    if (code.indexOf(expectedRevokes[i]) < 0 || code.indexOf(expectedRevokes[i]) > code.indexOf(expectedGrants[i])) {
      problems.push(`grant ${i + 1} comes before its revoke`);
    }
  }
  for (const f of FUNCTIONS) {
    const fn = functionOf(sql, f.name, f.tag);
    if (fn === '') {
      problems.push(`${f.name} is missing`);
      continue;
    }
    const head = fn.slice(0, fn.indexOf(`AS ${f.tag}`));
    if (!/\nLANGUAGE plpgsql\nVOLATILE\nSECURITY INVOKER\n/.test(head)) problems.push(`${f.name} is not plpgsql VOLATILE SECURITY INVOKER`);
    if (!head.includes(`\n${SEARCH_PATH}\n`)) problems.push(`${f.name} lacks the fixed search_path`);
  }
  if ((code.match(/CREATE (OR REPLACE )?FUNCTION/g) ?? []).length !== 3) problems.push('not exactly three functions');
  if (/CREATE OR REPLACE/i.test(code)) problems.push('CREATE OR REPLACE');
  return problems;
}

/** The submit function: the allow-list signature, both inserts in one body, user_id and the key from the right places. */
function submitProblems(sql: string): string[] {
  const problems: string[] = [];
  const fn = functionOf(sql, 'issue_report_submit', '$submit$');
  const params = squash(between(fn, 'issue_report_submit(', ')'));
  const expected =
    'issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text, p_page text, p_area text, p_environment text)';
  if (params !== expected) problems.push(`parameters differ: ${params}`);
  if (/p_(status|id|context|screenshot|problem|recipient|to|kind)\b/.test(params)) problems.push('a parameter outside the allow-list');
  if (!fn.includes('RETURNS SETOF public.issue_reports\n')) problems.push('does not return the report row');
  if (!squash(fn).includes("IF p_user_id IS NULL THEN RAISE EXCEPTION USING ERRCODE = '22023'")) problems.push('does not refuse a NULL user');
  const report =
    'INSERT INTO public.issue_reports (id, user_id, reference, message, category_hint, page, area, environment) ' +
    'VALUES (v_report_id, p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment);';
  const outbox =
    'INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key) ' +
    `VALUES (v_outbox_id, v_report_id, p_user_id, '${KINDS_1_3A[0]}', '${ISSUE_REPORT_OUTBOX_KEY_PREFIX}' || v_outbox_id::text);`;
  const flat = squash(fn);
  if (!flat.includes(report)) problems.push('the report insert differs');
  if (!flat.includes(outbox)) problems.push('the outbox insert differs');
  if (flat.indexOf(report) > flat.indexOf(outbox)) problems.push('the outbox row is written before its report');
  if ((fn.match(/INSERT INTO/g) ?? []).length !== 2) problems.push('not exactly two inserts');
  if (!flat.includes('v_report_id := gen_random_uuid(); v_outbox_id := gen_random_uuid();')) problems.push('the ids are not picked first');
  if (!flat.includes('RETURN QUERY SELECT report.* FROM public.issue_reports AS report WHERE report.id = v_report_id;')) {
    problems.push('does not return the stored report');
  }
  if (/\bEXCEPTION\s+WHEN\b/i.test(fn)) problems.push('swallows an error (a 23505 must reach the repository retry)');
  return problems;
}

/** The claim: argument refusal, pending + due + kinds, SKIP LOCKED, attempts bumped, claim and read in one statement. */
function claimProblems(sql: string): string[] {
  const problems: string[] = [];
  const fn = functionOf(sql, 'claim_due_issue_report_outbox', '$claim$');
  const flat = squash(fn);
  if (!flat.includes('claim_due_issue_report_outbox(p_runner uuid, p_batch integer, p_kinds text[]) RETURNS SETOF public.issue_report_outbox')) {
    problems.push('the signature differs');
  }
  const refuse =
    `IF p_runner IS NULL OR p_batch IS NULL OR p_batch < 1 OR p_batch > ${ISSUE_REPORT_OUTBOX_MAX_BATCH} ` +
    'OR p_kinds IS NULL OR array_ndims(p_kinds) IS DISTINCT FROM 1 OR cardinality(p_kinds) < 1 ' +
    "OR array_position(p_kinds, NULL) IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE = '22023'";
  if (!flat.includes(refuse)) problems.push('does not refuse a NULL runner, a batch outside the bounds or an empty kind list');
  const statement =
    "RETURN QUERY UPDATE public.issue_report_outbox AS outbox SET status = 'processing', claimed_by = p_runner, claimed_at = now(), " +
    'attempts = outbox.attempts + 1 WHERE outbox.id IN ( SELECT due.id FROM public.issue_report_outbox AS due ' +
    "WHERE due.status = 'pending' AND (due.next_attempt_at IS NULL OR due.next_attempt_at <= now()) AND due.kind = ANY (p_kinds) " +
    'ORDER BY due.created_at LIMIT p_batch FOR UPDATE SKIP LOCKED ) RETURNING outbox.*;';
  if (!flat.includes(statement)) problems.push('the claim statement differs');
  if ((fn.match(/FOR UPDATE SKIP LOCKED/g) ?? []).length !== 1) problems.push('not exactly one FOR UPDATE SKIP LOCKED');
  if (/idempotency_key/.test(fn)) problems.push('names idempotency_key');
  return problems;
}

/** The reaper: never names the key; dead-letters at the max with the shared marker; otherwise back to pending with the backoff. */
function reaperProblems(sql: string): string[] {
  const problems: string[] = [];
  const fn = functionOf(sql, 'reap_stale_issue_report_outbox', '$reap$');
  const flat = squash(fn);
  if (!flat.includes('reap_stale_issue_report_outbox(p_lease_seconds integer, p_max_attempts integer) RETURNS integer')) problems.push('the signature differs');
  const refuse =
    `IF p_lease_seconds IS NULL OR p_lease_seconds < ${ISSUE_REPORT_OUTBOX_MIN_LEASE_SECONDS} ` +
    `OR p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > ${ISSUE_REPORT_OUTBOX_MAX_ATTEMPTS_CEILING} THEN RAISE EXCEPTION USING ERRCODE = '22023'`;
  if (!flat.includes(refuse)) problems.push('does not refuse a short lease or a maximum outside 1 to 10');
  if (/idempotency_key/.test(fn)) problems.push('names idempotency_key (a reaped row must keep its key)');
  const stale = "WHERE outbox.status = 'processing' AND outbox.claimed_at < now() - make_interval(secs => p_lease_seconds)";
  const dead =
    `UPDATE public.issue_report_outbox AS outbox SET status = 'failed', error_message = '${ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER}', ` +
    `claimed_by = NULL, claimed_at = NULL, next_attempt_at = NULL ${stale} AND outbox.attempts >= p_max_attempts;`;
  const back =
    `UPDATE public.issue_report_outbox AS outbox SET status = 'pending', error_message = '${ISSUE_REPORT_OUTBOX_REAPED_MARKER}', ` +
    'claimed_by = NULL, claimed_at = NULL, next_attempt_at = now() + make_interval(secs => ' +
    `least(${ISSUE_REPORT_OUTBOX_BACKOFF_CEILING_SECONDS}, ${ISSUE_REPORT_OUTBOX_BACKOFF_BASE_SECONDS} * power(2, least(outbox.attempts, 10)))) ` +
    `${stale} AND outbox.attempts < p_max_attempts;`;
  if (!flat.includes(dead)) problems.push('the dead-letter branch differs');
  if (!flat.includes(back)) problems.push('the return-to-pending branch differs');
  if (flat.indexOf(dead) > flat.indexOf(back)) problems.push('a row is returned before the dead letter runs');
  if (!flat.includes('RETURN v_dead + v_returned;')) problems.push('does not return the number of rows touched');
  return problems;
}

/** Every pasted or run file: ASCII, LF, no block comment, header-only comments without ; or ', no backslash, no meta-commands. */
function pasteProblems(sql: string): string[] {
  const problems: string[] = [];
  if (sql.includes('\r')) problems.push('CR found (must be LF)');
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

/** "into" appears only as the two INSERT INTO keywords of the submit body (paste-safety rule 1). */
function intoProblems(sql: string): string[] {
  const inserts = ['INSERT INTO public.issue_reports (', 'INSERT INTO public.issue_report_outbox ('];
  const problems: string[] = [];
  let rest = sql;
  for (const insert of inserts) {
    if (sql.split(insert).length - 1 !== 1) problems.push(`${insert} is not there exactly once`);
    rest = rest.split(insert).join('');
  }
  if (/into/i.test(rest)) problems.push('"into" outside the two INSERT INTO keywords');
  return problems;
}

/** The pre-check and the checkers: one read-only SELECT, numbered rows, stated count. */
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

/** The rollback: three refusals, the lock before the count, exact drops, no CASCADE, the 20261047 comment restored. */
function rollbackProblems(sql: string): string[] {
  const problems: string[] = [];
  const code = codeOf(sql);
  const guard = squash(between(code, 'DO $rollback_guard$', '$rollback_guard$;'));
  if (!guard.includes(`IF pg_catalog.to_regclass('${TABLE}') IS NULL THEN RAISE`)) problems.push('does not refuse a missing table');
  if (!guard.includes(`p.oid = pg_catalog.to_regprocedure('${CLEANUP_8}') AND position('issue_report_outbox' in p.prosrc) > 0) THEN RAISE`)) {
    problems.push('does not refuse while the cleanup function names the table');
  }
  const lock = guard.indexOf(`LOCK TABLE ${TABLE} IN ACCESS EXCLUSIVE MODE;`);
  const count = guard.indexOf(`v_rows := (SELECT count(*) FROM ${TABLE});`);
  if (lock < 0 || count < 0 || lock > count) problems.push('the table is not locked before the count');
  if (!guard.includes('IF v_rows > 0 THEN RAISE')) problems.push('does not refuse a table with rows');
  const drops = code.match(/^DROP .*;$/gm) ?? [];
  const expected = [...FUNCTIONS].reverse().map((f) => `DROP FUNCTION ${f.signature};`).concat(`DROP TABLE ${TABLE};`);
  if (JSON.stringify(drops) !== JSON.stringify(expected)) problems.push(`drops differ: ${drops.join(' | ')}`);
  if (/(?<![A-Za-z0-9_])CASCADE(?![A-Za-z0-9_])/i.test(code)) problems.push('CASCADE');
  if (code.indexOf('$rollback_guard$;') > code.indexOf('\nDROP ')) problems.push('a DROP comes before the guard');
  if (code.indexOf('DO $restore_comment$') < code.indexOf(`DROP TABLE ${TABLE};`)) problems.push('the comment is restored before the drop');
  if (!code.trim().startsWith("BEGIN;\n\nSET LOCAL lock_timeout = '5s';")) problems.push('does not open with BEGIN then lock_timeout');
  if (!code.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';\n\nCOMMIT;")) problems.push('NOTIFY pgrst is not last before COMMIT');
  return problems;
}

/** The comment text the rollback restores, rebuilt from its literal pieces and chr(59). */
function restoredComment(sql: string): string {
  const block = between(sql, 'DO $restore_comment$', '$restore_comment$;');
  const start = "IS %L',";
  const expr = between(block, start, ');').slice(start.length);
  const pieces = [...expr.matchAll(/'((?:[^']|'')*)'|pg_catalog\.chr\(([0-9]+)\)/g)].map((m) =>
    m[2] !== undefined ? String.fromCharCode(Number(m[2])) : m[1].replace(/''/g, "'")
  );
  return pieces.join('');
}

/** The new comment literal of the migration. */
function newComment(sql: string): string {
  const match = /COMMENT ON TABLE public\.rate_limit_counters IS\n {2}'([^']*)';/.exec(codeOf(sql));
  return match ? match[1] : '';
}

// ── The rules over the real files ──────────────────────────────────────────

describe('20261139: the issue_report_outbox table (issue reporting 1.3a)', () => {
  it('one transaction: lock_timeout, pre-guard before the table, post-condition after the grants and the comment, NOTIFY last', () => {
    expect(structureProblems(raw.migration)).toEqual([]);
  });

  it('the 15 columns of workplan §4.1, in order, with their types, nullability and defaults', () => {
    expect(columnProblems(raw.migration)).toEqual([]);
  });

  it('M-1: the nine named CHECKs, with the fixed 1.3a kinds and skip reasons and the other values of issueReportOutboxModel.ts', () => {
    expect(checkConstraintProblems(raw.migration)).toEqual([]);
  });

  it('F-12: the model still starts with the 1.3a kinds and skip reasons (later slices only add values)', () => {
    expect(ISSUE_REPORT_OUTBOX_KINDS.slice(0, KINDS_1_3A.length)).toEqual([...KINDS_1_3A]);
    expect(ISSUE_REPORT_OUTBOX_SKIP_REASONS.slice(0, SKIP_REASONS_1_3A.length)).toEqual([...SKIP_REASONS_1_3A]);
  });

  it('M-1: the error-message shape admits the two markers and plain codes, and refuses an address, upper case, a quote or an over-long code', () => {
    for (const code of [ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER, ISSUE_REPORT_OUTBOX_REAPED_MARKER, 'send_failed: 503', 'blocked: recipient_not_allowlisted', 'read_failed', 'send_failed: other']) {
      expect([code, isIssueReportOutboxErrorCode(code)]).toEqual([code, true]);
    }
    for (const code of ['', 'someone@example.com', 'Send failed', "it's", 'a'.repeat(121), 'line\nbreak']) {
      expect([code, isIssueReportOutboxErrorCode(code)]).toEqual([code, false]);
    }
  });

  it('M-1: the dead-letter marker is the one the admin Jobs and queues page counts', () => {
    const source = readRaw('lib', 'repositories', 'AdminJobsQueuesRepository.ts');
    expect(source).toContain(`export const DEAD_LETTER_MARKER = '${ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER}';`);
  });

  it('the idempotency key of a row is its prefix plus its own id, as the row CHECK requires', () => {
    expect(issueReportOutboxIdempotencyKey('00000000-0000-4000-8000-000000000001')).toBe('issue-report:00000000-0000-4000-8000-000000000001');
  });

  it('M-2: two named foreign keys (RC-7), both ON DELETE CASCADE; both unique keys; the two indexes', () => {
    expect(keyProblems(raw.migration)).toEqual([]);
  });

  it('M-2, M-3: RLS on and no policy, no trigger; revoke then grant for the table and each function; INVOKER with the fixed search_path (Q1)', () => {
    expect(accessProblems(raw.migration)).toEqual([]);
  });

  it('M-5: the submit function stores the report and its support email row together, from the allow-list parameters only', () => {
    expect(submitProblems(raw.migration)).toEqual([]);
  });

  it('M-4: the claim takes due pending rows of the given kinds with FOR UPDATE SKIP LOCKED and bumps attempts', () => {
    expect(claimProblems(raw.migration)).toEqual([]);
  });

  it('M-4: the reaper never names the key, dead-letters at the maximum with the shared marker, otherwise returns the row with the backoff', () => {
    expect(reaperProblems(raw.migration)).toEqual([]);
  });

  it('the pre-guard refuses an existing table or function, a writable public schema, a missing issue_reports, and a comment changed by hand', () => {
    const guard = squash(between(codeOf(raw.migration), 'DO $pre_guard$', '$pre_guard$;'));
    expect(guard).toContain(`IF pg_catalog.to_regclass('${TABLE}') IS NOT NULL THEN RAISE`);
    for (const f of FUNCTIONS) expect(guard).toContain(`pg_catalog.to_regprocedure('${f.signature}') IS NOT NULL`);
    expect(guard).toContain("pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN RAISE");
    expect(guard).toContain("con.conname = 'issue_reports_reference_key' AND con.contype = 'u'");
    expect(guard).toContain(`<> '${md5(OLD_COMMENT)}' THEN RAISE`);
  });

  it('the post-condition checks no policy, the browser roles, both FK names, nine CHECKs, the indexes, INVOKER and EXECUTE per function, and the comment', () => {
    const post = between(raw.migration, 'DO $post_condition$', '$post_condition$;');
    expect(post).toContain("FOREACH v_role IN ARRAY ARRAY['public', 'anon', 'authenticated']");
    expect(post).toContain(`con.conname = '${FK_REPORT}' AND att.attname = 'report_id'`);
    expect(post).toContain(`con.conname = '${FK_USER}' AND att.attname = 'user_id'`);
    expect(post).toContain('IF v_count <> 9 THEN');
    for (const name of CHECK_NAMES) expect([name, post.includes(`'${name}'`)]).toEqual([name, true]);
    expect(post).toContain('AND NOT fn.prosecdef');
    expect(post).toContain("AND fn.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']::text[]");
    expect(post).toContain("OR NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN");
    for (const f of FUNCTIONS) expect(post).toContain(`pg_catalog.to_regprocedure('${f.signature}')`);
    expect(post).toContain(`<> '${md5(newComment(raw.migration))}' THEN`);
    expect(post).toContain('NOT trg.tgisinternal');
  });

  it('the header names the apply order with 20261140, the pre-check, the checker, the rollback and the INVOKER decision', () => {
    const header = raw.migration.slice(0, raw.migration.indexOf('\nBEGIN;\n'));
    expect(header).toContain('-- Apply BEFORE 20261140_operator_test_account_cleanup_issue_report_outbox, in the same sitting.');
    expect(header).toContain('-- Pre-check scripts/precheck-issue-report-outbox.sql. Checker scripts/check-issue-report-outbox-migration.sql\n');
    expect(header).toContain('-- Rollback supabase/SQL Scripts/20261139_issue_report_outbox_rollback.sql, run only after the 20261140 rollback\n');
    expect(header).toContain('SECURITY INVOKER with a fixed search_path, EXECUTE for service_role only (Barak 2026-11-29, SA 1.3 Q1)');
  });
});

describe('M-6: the rate_limit_counters comment (carry-over CO-1)', () => {
  it('the 20261047 text was found (non-vacuous)', () => {
    expect(OLD_COMMENT).toContain('Holds no personal data');
  });

  it('the new text says pseudonym and no longer says no personal data', () => {
    const text = newComment(raw.migration);
    expect(text).toContain('pseudonym');
    expect(text).not.toMatch(/personal data/i);
    expect(text).not.toMatch(/unauthenticated/i);
  });

  it('the rollback restores the 20261047 text byte for byte, and checks it by md5', () => {
    expect(restoredComment(raw.rollback)).toBe(OLD_COMMENT);
    expect(raw.rollback).toContain(`<> '${md5(OLD_COMMENT)}' THEN`);
  });

  it('the checker and the pre-check read the comments by md5', () => {
    expect(raw.checker).toContain(`= '${md5(newComment(raw.migration))}'`);
    expect(raw.precheck).toContain(`= '${md5(OLD_COMMENT)}'`);
  });
});

describe('20261139 rollback', () => {
  it('refuses on a missing table, on the cleanup function still naming it, and on rows (locked first); then the exact drops', () => {
    expect(rollbackProblems(raw.rollback)).toEqual([]);
  });
});

describe('M-7, M-8: paste safety and the read-only scripts', () => {
  it.each(Object.keys(FILE) as Array<keyof typeof FILE>)('%s is ASCII, LF, header-only comments, no backslash, no "into" in a literal or comment', (name) => {
    expect(pasteProblems(raw[name])).toEqual([]);
  });

  it('"into" appears in the migration only as the two INSERT INTO keywords, and never in the rollback', () => {
    expect(intoProblems(raw.migration)).toEqual([]);
    expect(raw.rollback.match(/into/gi)).toBeNull();
  });

  it.each([
    ['precheck', 9],
    ['checker', 19],
    ['checker140', 10],
  ] as const)('%s is one read-only SELECT with %i numbered rows and a stated count', (name, rows) => {
    expect(scriptProblems(raw[name])).toEqual([]);
    expect(raw[name]).toContain(`It returns ${rows} rows.`);
  });

  it('checker A lists the 15 columns, the nine CHECKs and both FK names, asserts INVOKER, and says it must FAIL first', () => {
    for (const [name] of COLUMNS) expect([name, raw.checker.includes(`('${name}', `)]).toEqual([name, true]);
    expect((raw.checker.match(/^    \('[a-z_]+', '[a-z ]+', (true|false)\),?$/gm) ?? []).length).toBe(15);
    for (const name of CHECK_NAMES) expect([name, raw.checker.includes(`'${name}'`)]).toEqual([name, true]);
    expect(raw.checker).toContain(`AND con.conname = '${FK_REPORT}'`);
    expect(raw.checker).toContain(`AND con.conname = '${FK_USER}'`);
    expect(raw.checker).toContain('WHERE p.oid = fns.oid AND NOT p.prosecdef AND p.provolatile');
    expect(raw.checker).not.toMatch(/AND p\.prosecdef/);
    for (const f of FUNCTIONS) expect(raw.checker).toContain(`pg_catalog.to_regprocedure('${f.signature}')`);
    expect(raw.checker).toContain('acl.grantee = 0');
    expect(raw.checker).toContain("SELECT 19, 'information only, never a gate.");
    expect(raw.checker).toContain('-- Run it once BEFORE the paste too. Every row must read FAIL then');
  });

  it('the pre-check proves the outbox and functions are absent, the predecessor stamp, the old comment and that service_role bypasses RLS', () => {
    expect(raw.precheck).toContain(`pg_catalog.to_regclass('${TABLE}') IS NULL AS passed`);
    for (const f of FUNCTIONS) expect(raw.precheck).toContain(`pg_catalog.to_regprocedure('${f.signature}') IS NULL`);
    expect(raw.precheck).toContain("con.contype = 'f' AND con.confrelid = pg_catalog.to_regclass('public.issue_reports')");
    expect(raw.precheck).toContain("r.rolname = 'service_role' AND r.rolbypassrls");
    // SA F-1: under INVOKER the submit body also needs the caller's own rights on issue_reports, in the same row 9.
    const row9 = between(raw.precheck, '  SELECT 9, ', '\n)\n');
    for (const privilege of ['INSERT', 'SELECT']) {
      expect(row9).toContain(
        `AND coalesce(pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), '${privilege}'), false)`
      );
    }
    expect(row9).toContain("r.rolbypassrls)\n    AND pg_catalog.to_regclass('public.issue_reports') IS NOT NULL");
  });

  it('the post-condition proves service_role holds INSERT and SELECT on issue_reports, which the invoker submit body uses (SA F-1)', () => {
    const post = squash(between(raw.migration, 'DO $post_condition$', '$post_condition$;'));
    expect(post).toContain(
      "IF NOT pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT') " +
        "OR NOT pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'SELECT') THEN RAISE"
    );
  });

  it('the checker B header names every path that refuses until the new stamp is live (SA F-3)', () => {
    const header = raw.checker140.slice(0, raw.checker140.indexOf('\nWITH\n'));
    for (const path of ['the admin Danger Zone check and delete', 'runCleanupDelete, runAccountAnonymise', 'the self-service account deletion', 'function_out_of_date', '71c74095ae26b328']) {
      expect([path, header.includes(path)]).toEqual([path, true]);
    }
    expect(header).not.toContain('the Danger Zone check and delete refuse on the version stamp');
  });

  it('.gitattributes keeps each of the five files LF (paste-safety rule 3)', () => {
    const attributes = readRaw('.gitattributes').replace(/\r\n/g, '\n');
    for (const line of [
      'supabase/migrations/20261139_issue_report_outbox.sql text eol=lf',
      'supabase/SQL[[:space:]]Scripts/20261139_issue_report_outbox_rollback.sql text eol=lf',
      'scripts/precheck-issue-report-outbox.sql text eol=lf',
      'scripts/check-issue-report-outbox-migration.sql text eol=lf',
      'scripts/check-test-account-cleanup-issue-report-outbox-migration.sql text eol=lf',
    ]) {
      expect([line, attributes.split('\n').includes(line)]).toEqual([line, true]);
    }
  });

  it('the model file holds no backslash (lib/ is scanned by Tailwind)', () => {
    expect(readRaw('lib', 'business-os', 'issue-reports', 'issueReportOutboxModel.ts').includes(String.fromCharCode(92))).toBe(false);
  });
});

// ── Negative controls: planted, broken copies fail their detector ─────────

describe('20261139 negative controls', () => {
  const plant = (sql: string, from: string, to: string) => {
    expect([from, sql.includes(from)]).toEqual([from, true]);
    return sql.replace(from, to);
  };

  it('a status or kind the constants do not know, or a widened error shape, fails the CHECK rule', () => {
    expect(checkConstraintProblems(plant(raw.migration, "'skipped', 'failed'))", "'skipped', 'failed', 'held'))"))).toEqual([
      expect.stringContaining('issue_report_outbox_status_check differs'),
    ]);
    expect(checkConstraintProblems(plant(raw.migration, "CHECK (kind IN ('support_email'))", "CHECK (kind IN ('support_email', 'ack'))"))).toEqual([
      expect.stringContaining('issue_report_outbox_kind_check differs'),
    ]);
    expect(checkConstraintProblems(plant(raw.migration, '[a-z0-9 _:.-]{1,120}', '[a-z0-9 _:.@-]{1,500}'))).toEqual([
      expect.stringContaining('issue_report_outbox_error_message_shape differs'),
    ]);
  });

  it('a nullable user_id or an extra column fails the column rule', () => {
    expect(columnProblems(plant(raw.migration, '  user_id          uuid        NOT NULL,', '  user_id          uuid        NULL,'))).toEqual([
      expect.stringContaining('columns differ'),
    ]);
    expect(columnProblems(plant(raw.migration, '  sent_at          timestamptz NULL,\n', '  sent_at          timestamptz NULL,\n  message          text        NULL,\n'))).toEqual([
      expect.stringContaining('columns differ'),
    ]);
  });

  it('an unnamed or SET NULL foreign key fails the key rule', () => {
    expect(keyProblems(plant(raw.migration, `CONSTRAINT ${FK_REPORT}\n`, 'CONSTRAINT issue_report_outbox_report_fk\n'))).toContain(
      'the report_id foreign key is not issue_reports on delete cascade under its name'
    );
    expect(keyProblems(plant(raw.migration, 'REFERENCES auth.users (id) ON DELETE CASCADE', 'REFERENCES auth.users (id) ON DELETE SET NULL'))).toContain(
      'the user_id foreign key is not auth.users on delete cascade under its name'
    );
  });

  it('SECURITY DEFINER, a missing search_path, a wider grant or a policy fails the access rule', () => {
    expect(accessProblems(plant(raw.migration, 'VOLATILE\nSECURITY INVOKER\nSET search_path = pg_catalog, public, pg_temp\nAS $claim$', 'VOLATILE\nSECURITY DEFINER\nSET search_path = pg_catalog, public, pg_temp\nAS $claim$'))).toEqual(
      expect.arrayContaining(['says SECURITY DEFINER', 'claim_due_issue_report_outbox is not plpgsql VOLATILE SECURITY INVOKER'])
    );
    expect(accessProblems(plant(raw.migration, 'SECURITY INVOKER\nSET search_path = pg_catalog, public, pg_temp\nAS $reap$', 'SECURITY INVOKER\nAS $reap$'))).toContain(
      'reap_stale_issue_report_outbox lacks the fixed search_path'
    );
    expect(accessProblems(plant(raw.migration, `GRANT EXECUTE ON FUNCTION ${FUNCTIONS[0].signature} TO service_role;`, `GRANT EXECUTE ON FUNCTION ${FUNCTIONS[0].signature} TO service_role, authenticated;`))).toEqual(
      expect.arrayContaining([expect.stringContaining('grants differ')])
    );
    expect(accessProblems(`${raw.migration.replace('\nDO $post_condition$', `\nCREATE POLICY p ON ${TABLE} FOR SELECT TO authenticated USING (true);\n\nDO $post_condition$`)}`)).toContain('creates a policy');
  });

  it('a claim without SKIP LOCKED, or that does not bump attempts, fails the claim rule', () => {
    expect(claimProblems(plant(raw.migration, '      FOR UPDATE SKIP LOCKED\n', '      FOR UPDATE\n'))).toEqual(
      expect.arrayContaining(['the claim statement differs', 'not exactly one FOR UPDATE SKIP LOCKED'])
    );
    expect(claimProblems(plant(raw.migration, 'attempts   = outbox.attempts + 1', 'attempts   = outbox.attempts'))).toContain('the claim statement differs');
  });

  it('a reaper that rewrites the key, or uses another marker, fails the reaper rule', () => {
    expect(reaperProblems(plant(raw.migration, "         error_message   = 'reaped: lease expired',\n", "         error_message   = 'reaped: lease expired',\n         idempotency_key = 'x',\n"))).toContain(
      'names idempotency_key (a reaped row must keep its key)'
    );
    expect(reaperProblems(plant(raw.migration, "error_message   = 'dead-letter: max attempts'", "error_message   = 'dead letter'"))).toContain('the dead-letter branch differs');
  });

  it('a submit that takes a status, or writes the outbox user from elsewhere, fails the submit rule', () => {
    expect(submitProblems(plant(raw.migration, 'p_page text, p_area text, p_environment text)', 'p_page text, p_area text, p_environment text, p_status text)'))).toEqual(
      expect.arrayContaining([expect.stringContaining('parameters differ'), 'a parameter outside the allow-list'])
    );
    expect(submitProblems(plant(raw.migration, "VALUES (v_outbox_id, v_report_id, p_user_id, 'support_email'", "VALUES (v_outbox_id, v_report_id, gen_random_uuid(), 'support_email'"))).toContain(
      'the outbox insert differs'
    );
  });

  it('"into" in a comment or literal, a backslash, a CR, or a semicolon in a literal fail the paste rule', () => {
    expect(pasteProblems(`-- paste this into the editor\n${raw.migration}`)).toEqual(expect.arrayContaining([expect.stringContaining('the word "into" in a comment')]));
    expect(pasteProblems(raw.migration.replace("'issue report submit: invalid arguments'", "'issue report submit: turned into nothing'"))).toEqual(
      expect.arrayContaining([expect.stringContaining('the word "into" in a string')])
    );
    expect(pasteProblems(raw.migration.replace('\n', '\r\n'))).toContain('CR found (must be LF)');
    expect(pasteProblems(`${raw.migration}${String.fromCharCode(92)}\n`)).toContain('a backslash');
    expect(pasteProblems(raw.migration.replace('pruned by the queue cron.', 'pruned; by the queue cron.'))).toEqual(
      expect.arrayContaining([expect.stringContaining('a semicolon or -- in a literal')])
    );
    expect(intoProblems(raw.migration.replace('Nothing was applied', 'Nothing went into the table'))).toContain('"into" outside the two INSERT INTO keywords');
  });

  it('a CASCADE, a lost row refusal or a missing function drop fails the rollback rule', () => {
    expect(rollbackProblems(plant(raw.rollback, `DROP TABLE ${TABLE};`, `DROP TABLE ${TABLE} CASCADE;`))).toEqual(expect.arrayContaining(['CASCADE']));
    expect(rollbackProblems(plant(raw.rollback, 'IF v_rows > 0 THEN', 'IF false THEN'))).toContain('does not refuse a table with rows');
    expect(rollbackProblems(plant(raw.rollback, `DROP FUNCTION ${FUNCTIONS[1].signature};\n`, ''))).toEqual([expect.stringContaining('drops differ')]);
    expect(restoredComment(plant(raw.rollback, '|| pg_catalog.chr(59)', '|| pg_catalog.chr(44)'))).not.toBe(OLD_COMMENT);
  });

  it('a SET, a second statement, a skipped row number or a wrong count fail the script rule', () => {
    expect(scriptProblems(`SET statement_timeout = 0\n${raw.checker}`)).toContain('a SET');
    expect(scriptProblems(`${raw.checker}SELECT 1;\n`)).toContain('not exactly one statement');
    expect(scriptProblems(raw.checker.replace('It returns 19 rows.', 'It returns 18 rows.'))).toContain('states 18 rows, has 19');
    expect(scriptProblems(raw.precheck.replace('  SELECT 3, ', '  SELECT 5, '))).toContain('rows not numbered 1..n: 1,2,5,4,5,6,7,8,9');
  });
});

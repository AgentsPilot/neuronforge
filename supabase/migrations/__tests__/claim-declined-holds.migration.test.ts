/**
 * Guard over migration 20261150: a hold the owner declined, or that expired,
 * still claims its entity for the job's interval (Learning Loop Phase A,
 * slice 8, SA carry C7-1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * From slice 8 the gate holds unusual money chasers. Without this change the
 * claim counted only live holds, so the next automatic run held the same
 * invoice or quote again and an owner who said Don't send was asked again the
 * next day. The fix is one clause of `claim_client_send`, and everything else
 * in the function must stay exactly as 20261145 reviewed it. So this pins:
 * the one new clause, that the rest of the body is the 20261145 body, the
 * lockdown repeated after the replace, the rollback restoring the 20261145
 * body character for character, and the md5 pins in the pre-check (the body
 * being replaced) and the checker (the body pasted).
 *
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration by hand (supabase-ops section 4), so the text is what CI can hold.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261150_claim_declined_holds.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261150_claim_declined_holds_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-claim-declined-holds.sql');
const CHECKER = join(ROOT, 'scripts', 'check-claim-declined-holds-migration.sql');
const ORIGINAL = join(ROOT, 'supabase', 'migrations', '20261145_client_send_decisions.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');

const SIGNATURE =
  'public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)';

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');
/** Collapse whitespace and drop `--` comments. */
const flat = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
/** Comments and single-quoted literals removed. */
const code = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
const md5 = (text: string) => createHash('md5').update(text).digest('hex');

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

/** What Postgres stores as `prosrc`: the text between the dollar quotes. */
function functionBody(sql: string): string {
  const open = 'AS $claim$';
  const start = sql.indexOf(open) + open.length;
  return sql.slice(start, sql.indexOf('$claim$;', start));
}

/** The one clause 20261150 adds, as written in the body (comments included). */
const NEW_CLAUSE = `
          -- C7-1: the owner said no (rejected), or silence said no (expired). Inside the job's interval,
          -- counted from that answer, the next automatic send for the same entity is not held again.
          OR (d.decision = 'hold'
            AND d.hold_status IN ('rejected', 'expired')
            AND (p_min_interval IS NULL OR coalesce(d.resolved_at, d.created_at) > now() - p_min_interval))`;

describe('20261150: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261150: paste safety', () => {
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

  it('the word "into" appears only as the one INSERT INTO keyword of the body, and nowhere in the checks', () => {
    const allowed = 'INSERT INTO public.client_send_decisions (';
    for (const file of [MIGRATION, ROLLBACK]) {
      const text = read(file);
      expect(text.split(allowed).length - 1).toBe(1);
      expect(text.split(allowed).join('').match(/\binto\b/gi)).toBeNull();
    }
    for (const file of [PRECHECK, CHECKER]) expect(read(file).match(/\binto\b/gi)).toBeNull();
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain('supabase/migrations/20261150_claim_declined_holds.sql text eol=lf');
    expect(attributes).toContain('supabase/SQL[[:space:]]Scripts/20261150_claim_declined_holds_rollback.sql text eol=lf');
    expect(attributes).toContain('scripts/precheck-claim-declined-holds.sql text eol=lf');
    expect(attributes).toContain('scripts/check-claim-declined-holds-migration.sql text eol=lf');
  });

  it('the migration and the rollback are one transaction each', () => {
    for (const file of [MIGRATION, ROLLBACK]) {
      const text = code(read(file));
      expect(text.match(/^BEGIN;$/gm)).toHaveLength(1);
      expect(text.match(/^COMMIT;$/gm)).toHaveLength(1);
    }
  });

  it('no file names the definer property in quoted text (the surface guard reads prosecdef instead)', () => {
    for (const file of [MIGRATION, ROLLBACK, PRECHECK, CHECKER]) {
      /* Comments first: an apostrophe in a comment would pair with the next quote. */
      const quoted = read(file).replace(/--[^\n]*/g, '').match(/'(?:[^']|'')*'/g) ?? [];
      expect(quoted.filter(text => /SECURITY\s+DEFINER/i.test(text))).toEqual([]);
    }
    for (const file of [PRECHECK, CHECKER]) expect(read(file)).not.toMatch(/SECURITY\s+DEFINER/i);
  });
});

describe('20261150: the function', () => {
  const sql = flat(read(MIGRATION));
  const body = functionBody(read(MIGRATION));
  const original = functionBody(read(ORIGINAL));

  it('is the 20261145 body plus exactly the one declined-hold clause, nothing else', () => {
    expect(body).toContain(NEW_CLAUSE);
    expect(body.replace(NEW_CLAUSE, '')).toBe(original);
  });

  it('a declined hold counts inside the interval measured from its answer; NULL interval is once per entity', () => {
    const clause = flat(NEW_CLAUSE);
    expect(clause).toContain("d.decision = 'hold' AND d.hold_status IN ('rejected', 'expired')");
    expect(clause).toContain('p_min_interval IS NULL OR coalesce(d.resolved_at, d.created_at) > now() - p_min_interval');
    /* Released, edited and superseded holds are not counted: each ends in an owner row or a closed thing. */
    expect(clause).not.toMatch(/released|superseded/);
  });

  it('keeps every 20261145 rule: the lock, owner always recorded, send_failed_at, the live hold', () => {
    const flatBody = flat(body);
    expect(flatBody).toContain('pg_catalog.pg_advisory_xact_lock(');
    expect(flatBody).toContain("IF p_decision IN ('pass', 'hold') THEN");
    expect(flatBody).toContain('AND d.send_failed_at IS NULL');
    expect(flatBody).toContain("OR d.hold_status = 'held'");
    expect(flatBody).toContain("v_reasons := ARRAY['duplicate_within:' || p_job_id];");
  });

  it('is replaced with the same signature, a fixed search_path, and the lockdown repeated after it', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.claim_client_send(');
    expect(sql).toMatch(/LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS \$claim\$/);
    expect(sql).toContain(`REVOKE ALL ON FUNCTION ${SIGNATURE} FROM PUBLIC, anon, authenticated;`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO service_role;`);
    expect(sql.indexOf('REVOKE ALL ON FUNCTION public.claim_client_send')).toBeGreaterThan(
      sql.indexOf('CREATE OR REPLACE FUNCTION public.claim_client_send')
    );
    expect(code(read(MIGRATION))).not.toMatch(/GRANT\s+(EXECUTE|ALL)[^;]*claim_client_send[^;]*TO\s+(PUBLIC|anon|authenticated)/i);
  });

  it('changes no table, index or policy', () => {
    expect(code(read(MIGRATION))).not.toMatch(/\b(CREATE|ALTER|DROP)\s+(TABLE|INDEX|POLICY)\b/i);
    expect(code(read(MIGRATION))).not.toMatch(/\bDROP\b/i);
  });

  it('the post-condition refuses a missing 20261145, an unlocked function, or a body without the new rule', () => {
    expect(sql).toContain("RAISE EXCEPTION '20261150: public.client_send_decisions is missing (apply 20261145 first)'");
    expect(sql).toContain("RAISE EXCEPTION '20261150: public.claim_client_send does not carry the declined-hold rule'");
    expect(sql).toContain('prosecdef');
    expect(sql).toMatch(/has_function_privilege\('anon', fn, 'EXECUTE'\)/);
  });
});

describe('20261150: rollback, pre-check and checker', () => {
  it('the rollback restores the 20261145 body character for character, locked down again, and drops nothing', () => {
    const rollback = read(ROLLBACK);
    expect(functionBody(rollback)).toBe(functionBody(read(ORIGINAL)));
    const flatRollback = flat(rollback);
    expect(flatRollback).toContain(`REVOKE ALL ON FUNCTION ${SIGNATURE} FROM PUBLIC, anon, authenticated;`);
    expect(flatRollback).toContain(`GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO service_role;`);
    expect(code(rollback)).not.toMatch(/\b(DROP|DELETE|TRUNCATE|ALTER)\b/i);
  });

  it('the pre-check and the checker are one read-only SELECT', () => {
    for (const file of [PRECHECK, CHECKER]) {
      const text = code(read(file));
      expect(text).not.toMatch(WRITE_WORDS);
      expect(text.trim().endsWith(';')).toBe(true);
      expect(text.match(/;/g)).toHaveLength(1);
    }
  });

  it('the pre-check has 6 rows and pins the 20261145 body it replaces', () => {
    const text = read(PRECHECK);
    expect(text.match(/^\s*SELECT \d+(?: AS ord)?,/gm)).toHaveLength(6);
    expect(text).toContain(`'${md5(functionBody(read(ORIGINAL)))}'`);
  });

  it('the checker has 8 rows, its md5 pin is the body of the reviewed file, and it can fail before the apply', () => {
    const text = read(CHECKER);
    expect(text.match(/^\s*SELECT \d+(?: AS ord)?,/gm)).toHaveLength(8);
    expect(text).toContain(`'${md5(functionBody(read(MIGRATION)))}'`);
    /* Row 5 looks for the new clause, which the 20261145 body does not have: it reads FAIL before the apply. */
    expect(functionBody(read(ORIGINAL))).not.toContain("hold_status IN ('rejected', 'expired')");
    expect(functionBody(read(MIGRATION))).toContain("hold_status IN ('rejected', 'expired')");
    expect(functionBody(read(MIGRATION))).toContain('coalesce(d.resolved_at, d.created_at)');
  });
});

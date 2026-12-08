/**
 * Guard over migration 20261145: the pre-send gate's decision store and its claim.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 5a (M-1). One table records every decision the
 * gate takes, and one SECURITY DEFINER function is its only writer. The whole
 * J-R3 promise (no client gets two automatic messages for one job and entity
 * inside the interval) rests on four lines of that function: the advisory lock,
 * the conflict lookup that ignores claims whose send failed (W-Q5), the refuse
 * row it writes instead, and the revoke that keeps a browser from calling it.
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
import { JOB_IDS } from '@/lib/business-os/jobs/jobs';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261145_client_send_decisions.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261145_client_send_decisions_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-client-send-decisions.sql');
const CHECKER = join(ROOT, 'scripts', 'check-client-send-decisions-migration.sql');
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

const SIGNATURE =
  'public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)';

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

describe('20261145: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261145: paste safety (supabase-ops paste-safety.md)', () => {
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

  it('the word "into" appears only as the one INSERT INTO keyword in the migration, and nowhere in the other three', () => {
    const migration = read(MIGRATION);
    const allowed = 'INSERT INTO public.client_send_decisions (';
    expect(migration.split(allowed).length - 1).toBe(1);
    expect(migration.split(allowed).join('').match(/\binto\b/gi)).toBeNull();
    for (const file of [ROLLBACK, PRECHECK, CHECKER]) expect(read(file).match(/\binto\b/gi)).toBeNull();
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain('supabase/migrations/20261145_client_send_decisions.sql text eol=lf');
    expect(attributes).toContain('supabase/SQL[[:space:]]Scripts/20261145_client_send_decisions_rollback.sql text eol=lf');
    expect(attributes).toContain('scripts/precheck-client-send-decisions.sql text eol=lf');
    expect(attributes).toContain('scripts/check-client-send-decisions-migration.sql text eol=lf');
  });
});

describe('20261145 migration text', () => {
  const migration = read(MIGRATION);
  const body = flat(migration);

  it('is ONE transaction', () => {
    expect(code(migration).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(migration).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(migration.trimEnd().endsWith('COMMIT;')).toBe(true);
  });

  it('creates the table with the reviewed columns, send_failed_at included (W-Q5), and no hold_status value for a failed send', () => {
    for (const column of [
      'user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE',
      'job_id text NOT NULL',
      'entity_type text NOT NULL',
      'entity_id text NOT NULL',
      'contact_id uuid NULL',
      'sender text NOT NULL',
      'decision text NOT NULL',
      "reasons text[] NOT NULL DEFAULT '{}'",
      'origin jsonb NOT NULL',
      'message jsonb NULL',
      'briefed_at timestamptz NULL',
      'send_failed_at timestamptz NULL',
    ]) {
      expect(body).toContain(column);
    }
    expect(body).toContain("CHECK (decision IN ('pass', 'hold', 'refuse', 'owner'))");
    expect(body).toContain(
      "CHECK (hold_status IS NULL OR hold_status IN ('held', 'released', 'released_edited', 'rejected', 'expired', 'superseded'))"
    );
    expect(body).not.toMatch(/hold_status IN \([^)]*send_failed/);
    expect(body).toContain('CHECK ((decision = \'hold\') = (held_at IS NOT NULL AND expires_at IS NOT NULL))');
    expect(body).toContain("CHECK (send_failed_at IS NULL OR decision IN ('pass', 'owner'))");
  });

  it('indexes the claim lookup on pass and owner rows only', () => {
    expect(body).toContain(
      "ON public.client_send_decisions (user_id, job_id, entity_id, created_at DESC) WHERE decision IN ('pass', 'owner');"
    );
    expect(body).toContain("ON public.client_send_decisions (expires_at) WHERE hold_status = 'held';");
  });

  it('is business-owned: business_fk in its own migration and named in the 20260916 array for a fresh install', () => {
    expect(body).toContain(
      'ADD CONSTRAINT client_send_decisions_business_fk FOREIGN KEY (user_id) REFERENCES public.business_profiles(user_id) ON DELETE CASCADE NOT VALID;'
    );
    expect(read(OWNERSHIP)).toContain("    'client_send_decisions',\n");
  });

  it('RLS: one SELECT policy for the owner, and no write grant to anon or authenticated', () => {
    expect(body).toContain('ALTER TABLE public.client_send_decisions ENABLE ROW LEVEL SECURITY;');
    expect(body).toContain(
      'ON public.client_send_decisions FOR SELECT TO authenticated USING (auth.uid() = user_id);'
    );
    expect(code(migration).match(/CREATE POLICY/g) ?? []).toHaveLength(1);
    expect(body).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)\b/);
    expect(body).toContain('REVOKE ALL ON public.client_send_decisions FROM anon;');
    expect(body).toContain(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.client_send_decisions FROM authenticated;'
    );
  });

  it('the claim function is SECURITY DEFINER, pins search_path, and is revoked from PUBLIC, anon and authenticated', () => {
    expect(body).toContain('LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp');
    expect(body).toContain(`REVOKE ALL ON FUNCTION ${SIGNATURE} FROM PUBLIC, anon, authenticated;`);
    expect(body).toContain(`GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO service_role;`);
    expect(body).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_client_send[^;]*\b(anon|authenticated)\b/);
  });

  it('locks (user, job, entity) before it reads or writes, so an owner press and an automatic claim serialise', () => {
    const lock = body.indexOf('pg_catalog.pg_advisory_xact_lock(');
    expect(lock).toBeGreaterThan(-1);
    expect(body).toContain("pg_catalog.hashtextextended(p_user_id::text || '|' || p_job_id || '|' || p_entity_id, 0)");
    expect(lock).toBeLessThan(body.indexOf('v_conflict_id := ('));
    expect(lock).toBeLessThan(body.indexOf('INSERT INTO public.client_send_decisions'));
  });

  it('a pass or hold conflicts only with a live claim (send_failed_at IS NULL) inside the interval, or with any live hold', () => {
    expect(body).toContain("IF p_decision IN ('pass', 'hold') THEN");
    expect(body).toContain(
      "(d.decision IN ('pass', 'owner') AND d.send_failed_at IS NULL AND (p_min_interval IS NULL OR d.created_at > now() - p_min_interval)) OR d.hold_status = 'held'"
    );
    expect(body).toContain('d.user_id = p_user_id');
  });

  it('a conflict is recorded as a refuse row with duplicate_within:<job>, never dropped', () => {
    expect(body).toContain("v_decision := 'refuse';");
    expect(body).toContain("v_reasons := ARRAY['duplicate_within:' || p_job_id];");
    expect(body).toContain('(v_conflict_id IS NULL), v_conflict_id, v_conflict_sender');
  });

  it('an owner or refuse decision is always recorded: only pass and hold look for a conflict', () => {
    const lookup = body.slice(body.indexOf("IF p_decision IN ('pass', 'hold') THEN"), body.indexOf('RETURN QUERY'));
    expect(lookup).not.toContain("'owner' THEN");
    expect(body).toContain("IF p_decision NOT IN ('pass', 'hold', 'refuse', 'owner') THEN");
  });

  it('assigns with :=, never SELECT ... INTO (SQL editor hazard)', () => {
    expect(code(migration)).not.toMatch(/SELECT[^;]*\bINTO\b\s+v_/i);
  });

  it('a post-condition aborts the apply on a wrong shape', () => {
    expect(body).toContain('DO $post$');
    expect(body).toContain("RAISE EXCEPTION '20261145: RLS is not enabled on public.client_send_decisions';");
    expect(body).toContain("RAISE EXCEPTION '20261145: a client role can still execute public.claim_client_send';");
  });

  it('job_id is free text: the JobId vocabulary lives in code, and every current job fits the key check', () => {
    // No CHECK on job_id, so a new job needs no migration; the length check still refuses an empty key.
    expect(body).not.toMatch(/CHECK \(job_id IN/);
    expect(body).toContain('CHECK (length(job_id) > 0 AND length(entity_type) > 0 AND length(entity_id) > 0 AND length(sender) > 0)');
    expect(JOB_IDS.length).toBeGreaterThan(10);
  });
});

describe('20261145 rollback, pre-check and checker', () => {
  it('the rollback drops exactly the function and the table, in one transaction', () => {
    const rollback = flat(read(ROLLBACK));
    expect(rollback).toContain(`DROP FUNCTION IF EXISTS ${SIGNATURE};`);
    expect(rollback).toContain('DROP TABLE IF EXISTS public.client_send_decisions;');
    expect(code(read(ROLLBACK)).match(/\bDROP\b/g) ?? []).toHaveLength(2);
    expect(read(ROLLBACK)).toContain('No known undo for data');
  });

  it.each([
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('the %s is one read-only SELECT', (_label, file) => {
    const sql = read(file);
    expect(code(sql)).not.toMatch(WRITE_WORDS);
    /* Statements are counted over `code()`: the wrapper line in the header
       comment ("begin read only; <this>; commit;") and the check labels that
       contain a `;` are text, not statement ends. Counting the raw file failed on
       those while the file held one statement (QA run, 2026-12-08). */
    expect(code(sql).split(';').length - 1).toBe(1);
    expect(sql.trimEnd().endsWith('ORDER BY checks.ord;')).toBe(true);
  });

  it('the pre-check proves payment_reminders.status has no check (skipped needs no DDL) and the two queues allow skipped', () => {
    const precheck = read(PRECHECK);
    expect(precheck).toContain("'payment_reminders.status carries no check constraint (skipped needs no DDL)'");
    expect(precheck).toContain("'lead_responses.status check allows skipped'");
    expect(precheck).toContain("'insight_actions.status check allows skipped'");
    expect(precheck).toContain("pg_catalog.to_regclass('public.client_send_decisions') IS NULL");
  });

  it('the checker states its row count, uses non-raising lookups, and checks grants and the one policy', () => {
    const checker = read(CHECKER);
    expect(checker).toContain('It returns 20 rows. Rows 1 to 19 are gates');
    expect(checker).toContain("pg_catalog.to_regclass('public.client_send_decisions')");
    expect(checker).toContain(`pg_catalog.to_regprocedure('${SIGNATURE}')`);
    expect(checker).not.toMatch(/'public\.client_send_decisions'::regclass/);
    expect(checker).toContain("NOT pg_catalog.has_function_privilege('anon', (SELECT fn.oid FROM fn), 'EXECUTE')");
    expect(checker).toContain("(SELECT count(*) FROM pol) = 1");
    const rows = checker.match(/^\s*SELECT \d+(?: AS ord)?, /gm) ?? [];
    expect(rows).toHaveLength(20);
  });
});

/**
 * Guard over migration 20261149: the one expiry path for held client sends
 * (Learning Loop Phase A, slice 7, M-3; requirement A2-R2, A2-R6, D-4; SA SR-2, SR-5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Silence never means yes. A held send nobody answered expires, nothing is
 * sent, and exactly one `ignored` reaction is recorded. The promise rests on
 * a few lines of one function: the SKIP LOCKED claim, the re-test of
 * `hold_status = 'held'` (so a release racing it resolves to one), the reaction
 * carrying the gap id (SR-2, so a deleted decision row never leaves a reaction
 * naming nothing), and the ON CONFLICT against the one-reaction-per-decision
 * index (so a second run adds nothing). And the revoke that keeps a browser
 * from calling it.
 *
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration by hand (supabase-ops section 4), so the text is what CI can hold.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261149_expire_held_sends.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261149_expire_held_sends_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-expire-held-sends.sql');
const CHECKER = join(ROOT, 'scripts', 'check-expire-held-sends-migration.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');
const WIDEN = join(ROOT, 'supabase', 'migrations', '20261147_owner_reactions_widen_history.sql');

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');
/** Collapse whitespace and drop `--` comments. */
const flat = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
/** Comments and single-quoted literals removed. */
const code = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

/** What Postgres stores as `prosrc`: the text between the dollar quotes. */
function functionBody(sql: string): string {
  const open = 'AS $expire$';
  const start = sql.indexOf(open) + open.length;
  return sql.slice(start, sql.indexOf('$expire$;', start));
}

describe('20261149: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261149: paste safety', () => {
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
    const allowed = 'INSERT INTO public.owner_insight_history (';
    expect(migration.split(allowed).length - 1).toBe(1);
    expect(migration.split(allowed).join('').match(/\binto\b/gi)).toBeNull();
    for (const file of [ROLLBACK, PRECHECK, CHECKER]) expect(read(file).match(/\binto\b/gi)).toBeNull();
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain('supabase/migrations/20261149_expire_held_sends.sql text eol=lf');
    expect(attributes).toContain('supabase/SQL[[:space:]]Scripts/20261149_expire_held_sends_rollback.sql text eol=lf');
    expect(attributes).toContain('scripts/precheck-expire-held-sends.sql text eol=lf');
    expect(attributes).toContain('scripts/check-expire-held-sends-migration.sql text eol=lf');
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
    for (const file of [ROLLBACK, PRECHECK, CHECKER]) expect(read(file)).not.toMatch(/SECURITY\s+DEFINER/i);
  });
});

describe('20261149: the function', () => {
  const sql = flat(read(MIGRATION));
  const body = flat(functionBody(read(MIGRATION)));

  it('is created with a fixed search_path, revoked from every client role, granted to service_role', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.expire_held_sends(p_batch integer)');
    expect(sql).toMatch(/LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS \$expire\$/);
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.expire_held_sends(integer) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.expire_held_sends(integer) TO service_role;');
    /* The revoke comes after the create (a re-create gets fresh default grants). */
    expect(sql.indexOf('REVOKE ALL ON FUNCTION public.expire_held_sends')).toBeGreaterThan(
      sql.indexOf('CREATE OR REPLACE FUNCTION public.expire_held_sends')
    );
    expect(code(read(MIGRATION))).not.toMatch(/GRANT\s+(EXECUTE|ALL)[^;]*expire_held_sends[^;]*TO\s+(PUBLIC|anon|authenticated)/i);
  });

  it('claims due holds with SKIP LOCKED, in a bounded batch', () => {
    expect(body).toContain("WHERE d.hold_status = 'held' AND d.decision = 'hold' AND d.expires_at <= now()");
    expect(body).toContain('FOR UPDATE SKIP LOCKED');
    expect(body).toMatch(/least\(greatest\(coalesce\(p_batch, 50\), 1\), 500\)/);
    expect(body).toContain('LIMIT v_batch');
  });

  it('re-tests hold_status held on the row it locked, so a release racing it resolves to one', () => {
    expect(body).toMatch(/UPDATE public\.client_send_decisions AS d SET hold_status = 'expired', resolved_at = now\(\) FROM due WHERE d\.id = due\.id AND d\.hold_status = 'held'/);
  });

  it('sends nothing: the only effects are the status update and the reaction', () => {
    const effects = code(functionBody(read(MIGRATION))).match(/\b(INSERT|UPDATE|DELETE|PERFORM|EXECUTE)\b/gi) ?? [];
    /* The second UPDATE is the row lock of the claim (FOR UPDATE SKIP LOCKED). */
    expect(effects.map(word => word.toUpperCase()).sort()).toEqual(['INSERT', 'UPDATE', 'UPDATE']);
    expect(body).not.toMatch(/net\.|http_|pg_notify/i);
  });

  it('records ignored / expired with the gap id, the entity ids and the decision (SR-2, D-4)', () => {
    expect(body).toContain(
      'INSERT INTO public.owner_insight_history ( user_id, reaction, sub_reason, recommendation_type, gap_id, surface, job_id, action_id, entity_type, entity_id, contact_id, created_by_sender, send_decision_id )'
    );
    expect(body).toContain("e.user_id, 'ignored', 'expired', e.job_id || ':' || e.sender, 'held_for_approval', 'system',");
    expect(body).toContain('e.entity_type, e.entity_id, e.contact_id, e.sender, e.id FROM expired AS e');
  });

  it('a second run adds nothing: ON CONFLICT against the 20261147 one-reaction-per-decision index, predicate repeated', () => {
    expect(body).toContain(
      'ON CONFLICT (send_decision_id) WHERE send_decision_id IS NOT NULL AND reaction IS NOT NULL DO NOTHING'
    );
    /* The predicate is the index's own, character for character. */
    expect(flat(read(WIDEN))).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_reaction_per_decision ON public.owner_insight_history (send_decision_id) WHERE send_decision_id IS NOT NULL AND reaction IS NOT NULL;'
    );
  });

  it('every value the reaction row needs meets the 20261147 checks', () => {
    const widen = flat(read(WIDEN));
    /* ignored is in the vocabulary, system is a surface, gap_id is set (names an item, SR-2 CHECK). */
    expect(widen).toMatch(/reaction IN \('approved', 'edited', 'dismissed', 'ignored', 'expired'\)/);
    expect(widen).toMatch(/surface IN \('advisor', 'needs_you', 'briefing', 'system'\)/);
    expect(widen).toContain('CHECK (send_decision_id IS NULL OR gap_id IS NOT NULL)');
  });

  it('does not age out client replies (SR-5: that rule has one definition, in TypeScript)', () => {
    expect(body).not.toMatch(/client_reply_waiting|crm_activities|aged_out/);
  });

  it('the post-condition refuses a missing 20261145 or 20261147 and an unlocked function', () => {
    expect(sql).toContain("RAISE EXCEPTION '20261149: public.client_send_decisions is missing (apply 20261145 first)'");
    expect(sql).toContain("RAISE EXCEPTION '20261149: the one reaction per decision index is missing (apply 20261147 first)'");
    expect(sql).toContain('prosecdef');
    expect(sql).toMatch(/has_function_privilege\('anon', fn, 'EXECUTE'\)/);
  });
});

describe('20261149: rollback, pre-check and checker', () => {
  it('the rollback drops the function and nothing else', () => {
    const rollback = code(read(ROLLBACK));
    expect(flat(rollback)).toContain('DROP FUNCTION IF EXISTS public.expire_held_sends(integer);');
    expect(rollback.match(/\bDROP\b/g)).toHaveLength(1);
    expect(rollback).not.toMatch(/\b(DELETE|UPDATE|TRUNCATE|ALTER)\b/i);
  });

  it('the pre-check and the checker are one read-only SELECT', () => {
    for (const file of [PRECHECK, CHECKER]) {
      const text = code(read(file));
      expect(text).not.toMatch(WRITE_WORDS);
      expect(text.trim().endsWith(';')).toBe(true);
      expect(text.match(/;/g)).toHaveLength(1);
    }
  });

  it('the pre-check has 9 rows and proves the function is absent first', () => {
    const text = read(PRECHECK);
    expect(text.match(/^\s*SELECT \d+(?: AS ord)?,/gm)).toHaveLength(9);
    expect(text).toContain("pg_catalog.to_regprocedure('public.expire_held_sends(integer)') IS NULL");
  });

  it('the checker has 8 rows, and its md5 pin is the body of the reviewed file', () => {
    const text = read(CHECKER);
    expect(text.match(/^\s*SELECT \d+(?: AS ord)?,/gm)).toHaveLength(8);
    const md5 = createHash('md5').update(functionBody(read(MIGRATION))).digest('hex');
    expect(text).toContain(`'${md5}'`);
  });
});

/**
 * Guard over migration 20261147: owner_insight_history widened as the ONE
 * reaction store (Learning Loop Phase A, slice 6, M-2; SA ruling R-1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration in the SQL editor by hand (supabase-ops section 4), so the text of
 * the four files is the only thing CI can hold still.
 *
 * What it pins (SR-14): the five relaxed NOT NULLs (W-Q6 adds `action`), the
 * new columns, the reaction vocabulary, the one-of CHECK, SR-2 (a reaction to
 * a held send carries its gap id, so the ON DELETE SET NULL link can never
 * leave a row naming nothing, and a cascade delete of the decision succeeds),
 * the two partial UNIQUEs, the W-Q10 exposure UNIQUE (plain, S6-D1), the
 * rollback refusal (no known undo for data, risk R-9), paste safety.
 *
 * Every "must NOT appear" assertion runs over `code()`, with comments and
 * string literals removed, because the headers explain what the files do not do.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261147_owner_reactions_widen_history.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261147_owner_reactions_widen_history_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-owner-reactions-widen-history.sql');
const CHECKER = join(ROOT, 'scripts', 'check-owner-reactions-widen-history-migration.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');
const ORIGINAL = join(ROOT, 'supabase', 'migrations', '20260801_create_insights.sql');

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');

/** The SQL with `--` comments and single-quoted literals taken out. */
const code = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");

/** Collapse whitespace, so a test does not depend on line breaks. */
const flat = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT)\b/i;

const NEW_COLUMNS = [
  'recommendation_type text',
  'reaction text',
  'sub_reason text',
  'job_id text',
  'gap_id text',
  'action_id text',
  'entity_type text',
  'entity_id text',
  'contact_id uuid',
  'created_by_sender text',
  'draft_outcome text',
  'surface text',
  'send_decision_id uuid',
  'hidden_until timestamptz',
  'exposure_day date',
];

describe('20261147: every pasted file exists', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });
});

describe('20261147: paste safety (supabase-ops paste-safety.md)', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is ASCII, LF, with no psql meta-command and never the word "into"', (_label, file) => {
    const text = raw(file);
    expect(text).not.toMatch(/[^\x00-\x7F]/);
    expect(text).not.toContain('\r');
    expect(text).not.toMatch(/^\s*\\(i|set|gexec)\b/m);
    expect(text.match(/\binto\b/gi)).toBeNull();
  });

  it('each file has its own LF line in .gitattributes', () => {
    const attributes = read(GITATTRIBUTES);
    expect(attributes).toContain('supabase/migrations/20261147_owner_reactions_widen_history.sql text eol=lf');
    expect(attributes).toContain('supabase/SQL[[:space:]]Scripts/20261147_owner_reactions_widen_history_rollback.sql text eol=lf');
    expect(attributes).toContain('scripts/precheck-owner-reactions-widen-history.sql text eol=lf');
    expect(attributes).toContain('scripts/check-owner-reactions-widen-history-migration.sql text eol=lf');
  });

  it('names no definer function at all: it creates none', () => {
    expect(code(read(MIGRATION))).not.toMatch(/CREATE (OR REPLACE )?FUNCTION/i);
  });
});

describe('20261147 migration text', () => {
  const migration = read(MIGRATION);
  const body = flat(migration);

  it('is ONE transaction', () => {
    expect(code(migration).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(migration).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(migration.trimEnd().endsWith('COMMIT;')).toBe(true);
  });

  it('relaxes exactly the five NOT NULLs (W-Q6 adds action) and sets none', () => {
    for (const column of ['insight_id', 'action', 'detector_id', 'category', 'severity']) {
      expect(body).toContain(`ALTER TABLE public.owner_insight_history ALTER COLUMN ${column} DROP NOT NULL;`);
    }
    expect(code(migration)).not.toMatch(/SET NOT NULL/i);
  });

  it('adds the fifteen columns, all nullable and idempotent', () => {
    for (const column of NEW_COLUMNS) {
      expect(body).toContain(`ADD COLUMN IF NOT EXISTS ${column} NULL;`);
    }
  });

  it('the reaction vocabulary is D-1, and viewed is not a reaction', () => {
    expect(body).toContain("CHECK (reaction IS NULL OR reaction IN ('approved', 'edited', 'dismissed', 'ignored', 'expired'))");
  });

  it('leaves the 20260801 action CHECK alone', () => {
    expect(read(ORIGINAL)).toContain("action TEXT NOT NULL CHECK (action IN ('viewed', 'acted', 'dismissed', 'snoozed', 'automated'))");
    expect(code(migration)).not.toMatch(/DROP CONSTRAINT/i);
  });

  it('a row names an item and has an action or a reaction (R-1, W-Q6)', () => {
    expect(body).toContain('CHECK (num_nonnulls(insight_id, gap_id, send_decision_id) >= 1)');
    expect(body).toContain('CHECK (action IS NOT NULL OR reaction IS NOT NULL)');
  });

  it('SR-2: a reaction to a held send carries its gap id, so deleting the decision row cannot break the one-of CHECK', () => {
    expect(body).toContain('CHECK (send_decision_id IS NULL OR gap_id IS NOT NULL)');
    expect(body).toContain(
      'ADD CONSTRAINT owner_insight_history_send_decision_id_fkey FOREIGN KEY (send_decision_id) REFERENCES public.client_send_decisions(id) ON DELETE SET NULL;'
    );
    /*
     * The cascade, reasoned on the text: deleting a decision row sets
     * send_decision_id to NULL. num_nonnulls(insight_id, gap_id, NULL) is
     * still >= 1 because gap_id is set on every row that had the link (the
     * CHECK above), so the delete, a user deletion or a purge succeeds.
     */
    expect(body).not.toMatch(/send_decision_id uuid NOT NULL/);
  });

  it('hidden_until only on a dismissal, an exposure day only on a viewed Needs-you row', () => {
    expect(body).toContain("CHECK (hidden_until IS NULL OR reaction = 'dismissed')");
    expect(body).toContain(
      "CHECK (exposure_day IS NULL OR (action = 'viewed' AND reaction IS NULL AND gap_id IS NOT NULL AND entity_id IS NOT NULL))"
    );
  });

  it('one reaction per held decision, one aged_out record per gap and entity (partial UNIQUEs)', () => {
    expect(body).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_reaction_per_decision ON public.owner_insight_history (send_decision_id) WHERE send_decision_id IS NOT NULL AND reaction IS NOT NULL;'
    );
    expect(body).toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_aged_out ON public.owner_insight_history (user_id, gap_id, entity_id) WHERE sub_reason = 'aged_out';"
    );
  });

  it('W-Q10: one exposure row per user, gap, entity and day, as a PLAIN unique index PostgREST can name (S6-D1)', () => {
    expect(body).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_exposure_per_day ON public.owner_insight_history (user_id, gap_id, entity_id, exposure_day);'
    );
    /* The upsert in OwnerReactionRepository.recordExposures names exactly these columns. */
    const repository = read(join(ROOT, 'lib', 'repositories', 'OwnerReactionRepository.ts'));
    expect(repository).toContain("onConflict: 'user_id,gap_id,entity_id,exposure_day'");
    expect(repository).toContain('ignoreDuplicates: true');
  });

  it('indexes the active hides read', () => {
    expect(body).toContain(
      'CREATE INDEX IF NOT EXISTS idx_owner_insight_history_hidden_until ON public.owner_insight_history (user_id, hidden_until) WHERE hidden_until IS NOT NULL;'
    );
  });

  it('changes no RLS policy and no grant: writes stay with the service role', () => {
    expect(code(migration)).not.toMatch(/\b(CREATE|DROP|ALTER) POLICY\b/i);
    expect(code(migration)).not.toMatch(/\b(GRANT|REVOKE)\b/i);
  });

  it('ends with a post-condition that refuses a wrong shape', () => {
    expect(migration).toContain('DO $post$');
    expect(migration).toContain("RAISE EXCEPTION '20261147: a relaxed column is still NOT NULL'");
    expect(migration).toContain('c.confdeltype = \'n\'');
  });
});

describe('20261147 rollback', () => {
  const rollback = read(ROLLBACK);

  it('refuses while any row needs the widened shape: no known undo for data (R-9)', () => {
    const refuse = rollback.slice(rollback.indexOf('DO $refuse$'), rollback.indexOf('$refuse$;'));
    expect(refuse).toContain('h.insight_id IS NULL OR h.action IS NULL OR h.detector_id IS NULL OR h.category IS NULL OR h.severity IS NULL');
    expect(refuse).toContain('RAISE EXCEPTION');
    /* The refusal comes before anything is dropped. */
    expect(rollback.indexOf('DO $refuse$')).toBeLessThan(rollback.indexOf('DROP INDEX'));
    /* It never deletes a reaction to make itself pass. */
    expect(code(rollback)).not.toMatch(/\bDELETE\b/i);
  });

  it('is ONE transaction that restores the five NOT NULLs', () => {
    expect(code(rollback).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(rollback).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    for (const column of ['insight_id', 'action', 'detector_id', 'category', 'severity']) {
      expect(flat(rollback)).toContain(`ALTER COLUMN ${column} SET NOT NULL;`);
    }
  });
});

describe('20261147 pre-check and checker are read-only and can fail', () => {
  it.each([
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s writes nothing and is one statement', (_label, file) => {
    const sql = read(file);
    expect(code(sql)).not.toMatch(WRITE_WORDS);
    expect(code(sql).split(';').length - 1).toBe(1);
    expect(sql.trimEnd().endsWith('ORDER BY checks.ord;')).toBe(true);
  });

  it('the checker has 16 rows and uses no raising lookup', () => {
    const checker = read(CHECKER);
    expect(checker).toContain('It returns 16 rows');
    expect(checker.match(/^\s*SELECT \d+, /gm)?.length).toBe(15);
    expect(checker).toContain("SELECT 1 AS ord,");
    expect(code(checker)).not.toMatch(/::regclass/);
  });

  it('the pre-check proves the shape the migration expects', () => {
    const precheck = read(PRECHECK);
    expect(precheck).toContain('are still NOT NULL (the 20260801 shape)');
    expect(precheck).toContain('none of the 15 new columns exists yet');
    expect(precheck).toContain('public.client_send_decisions exists (20261145 was applied first)');
  });
});

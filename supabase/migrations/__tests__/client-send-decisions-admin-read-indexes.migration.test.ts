/**
 * Guard over migration 20261154: two indexes on client_send_decisions
 * for the Double contact tile's all-accounts reads (Learning Loop Phase B,
 * finalize round; workplan section 16, SA Code Review B-3 index follow-up).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A TEST OVER SQL TEXT: there is no branch database. The user pastes the
 * migration in the SQL editor by hand (supabase-ops section 4), so the text of
 * the four files is the only thing CI can hold still.
 *
 * What it pins: exactly two CREATE INDEX IF NOT EXISTS, no CONCURRENTLY, one
 * transaction, a lock wait of 1s set before the first CREATE, no function,
 * grant, policy, table change or write; SA Code Review: Finalize, ruling 1:
 * the window index has NO predicate, the lookback's is exactly
 * `send_failed_at IS NULL`, and no index predicate names `decision` (a cached
 * generic plan could not prove a parameter-valued `decision = ANY($1)`
 * implies it); the reader's filters are read back from
 * `ClientSendDecisionRepository.ts` so the two cannot drift; the rollback
 * drops exactly the two; the pre-check gates the
 * table size the "not CONCURRENTLY" choice rests on; the checker compares the
 * exact indexdef and is read-only; paste safety (ASCII, LF, no "into").
 *
 * Every "must NOT appear" assertion runs over `code()`, with comments and
 * string literals removed, because the headers explain what the files do not do.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import { basename, join } from 'path';

const ROOT = process.cwd();
const MIGRATION = join(ROOT, 'supabase', 'migrations', '20261154_client_send_decisions_admin_read_indexes.sql');
const ROLLBACK = join(ROOT, 'supabase', 'SQL Scripts', '20261154_client_send_decisions_admin_read_indexes_rollback.sql');
const PRECHECK = join(ROOT, 'scripts', 'precheck-client-send-decisions-admin-read-indexes.sql');
const CHECKER = join(ROOT, 'scripts', 'check-client-send-decisions-admin-read-indexes-migration.sql');
const GITATTRIBUTES = join(ROOT, '.gitattributes');
const REPOSITORY = join(ROOT, 'lib', 'repositories', 'ClientSendDecisionRepository.ts');

const raw = (file: string) => readFileSync(file, 'utf8');
const read = (file: string) => raw(file).replace(/\r\n/g, '\n');

/** The SQL with `--` comments and single-quoted literals taken out. */
const code = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");

/** Comments removed and whitespace collapsed, so a test does not depend on line breaks. */
const flat = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();

const WINDOW = 'idx_client_send_decisions_admin_window';
const LOOKBACK = 'idx_client_send_decisions_admin_lookback';

/** Each CREATE INDEX statement of a SQL text (comments removed), by index name. */
function indexStatements(sql: string): Record<string, string> {
  const out: Record<string, string> = {};
  const text = sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
  for (const m of text.matchAll(/CREATE INDEX IF NOT EXISTS (\w+) ON [^;]*;/g)) out[m[1]] = m[0];
  return out;
}

/** The WHERE clause of one CREATE INDEX statement, without the semicolon, or null. */
function predicateOf(statement: string | undefined): string | null {
  const m = /\bWHERE\b(.*);$/i.exec(statement ?? '');
  return m ? m[1].trim() : null;
}

/** The indexes whose predicate names `decision`. */
function predicatesNamingDecision(sql: string): string[] {
  return Object.entries(indexStatements(sql))
    .filter(([, statement]) => /\bdecision\b/i.test(predicateOf(statement) ?? ''))
    .map(([name]) => name);
}

/** A method's body in the repository source, from its name to the next method. */
function methodBody(source: string, name: string): string {
  const start = source.indexOf(`async ${name}(`);
  if (start < 0) return '';
  const next = source.indexOf('\n  async ', start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

describe('20261154: every pasted file exists, and the number is its own', () => {
  it.each([
    ['migration', MIGRATION],
    ['rollback', ROLLBACK],
    ['pre-check', PRECHECK],
    ['checker', CHECKER],
  ])('%s is on disk', (_label, file) => {
    expect(existsSync(file)).toBe(true);
  });

  it('no other migration uses 20261154', () => {
    const migrations = readdirSync(join(ROOT, 'supabase', 'migrations'));
    expect(migrations.filter((name) => name.startsWith('20261154'))).toEqual([basename(MIGRATION)]);
  });
});

describe('20261154: paste safety (supabase-ops paste-safety.md)', () => {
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
    expect(attributes).toContain('supabase/migrations/20261154_client_send_decisions_admin_read_indexes.sql text eol=lf');
    expect(attributes).toContain(
      'supabase/SQL[[:space:]]Scripts/20261154_client_send_decisions_admin_read_indexes_rollback.sql text eol=lf'
    );
    expect(attributes).toContain('scripts/precheck-client-send-decisions-admin-read-indexes.sql text eol=lf');
    expect(attributes).toContain('scripts/check-client-send-decisions-admin-read-indexes-migration.sql text eol=lf');
  });
});

describe('20261154 migration text', () => {
  const migration = read(MIGRATION);
  const body = flat(migration);

  it('is ONE transaction, ending in COMMIT', () => {
    expect(code(migration).match(/\bBEGIN;/g) ?? []).toHaveLength(1);
    expect(code(migration).match(/\bCOMMIT;/g) ?? []).toHaveLength(1);
    expect(migration.trimEnd().endsWith('COMMIT;')).toBe(true);
  });

  it('waits at most 1s for its lock, set before the first CREATE', () => {
    expect(body).toContain("SET LOCAL lock_timeout = '1s';");
    expect(body.indexOf('SET LOCAL lock_timeout')).toBeLessThan(body.indexOf('CREATE INDEX'));
  });

  it('creates exactly two indexes, both IF NOT EXISTS, never CONCURRENTLY, never UNIQUE', () => {
    expect(code(migration).match(/CREATE\s+(UNIQUE\s+)?INDEX/gi) ?? []).toHaveLength(2);
    expect(code(migration).match(/CREATE INDEX IF NOT EXISTS/g) ?? []).toHaveLength(2);
    expect(code(migration)).not.toMatch(/CONCURRENTLY|UNIQUE/i);
  });

  it('the window index is (created_at, id) with NO WHERE (ruling 1)', () => {
    expect(body).toContain(`CREATE INDEX IF NOT EXISTS ${WINDOW} ON public.client_send_decisions (created_at, id);`);
    expect(indexStatements(migration)[WINDOW]).not.toMatch(/\bWHERE\b/i);
  });

  it('the lookback index is (job_id, entity_id, created_at) WHERE send_failed_at IS NULL, exactly', () => {
    expect(body).toContain(
      `CREATE INDEX IF NOT EXISTS ${LOOKBACK} ON public.client_send_decisions (job_id, entity_id, created_at) WHERE send_failed_at IS NULL;`
    );
    expect(predicateOf(indexStatements(migration)[LOOKBACK])).toBe('send_failed_at IS NULL');
  });

  it('no 20261154 index predicate names decision (ruling 1)', () => {
    expect(Object.keys(indexStatements(migration)).sort()).toEqual([LOOKBACK, WINDOW]);
    expect(predicatesNamingDecision(migration)).toEqual([]);
  });

  it('the check can fail: a partial index on decision is caught', () => {
    const fixture = `CREATE INDEX IF NOT EXISTS ${WINDOW} ON public.client_send_decisions (created_at, id) WHERE decision IN ('pass', 'owner', 'refuse');
CREATE INDEX IF NOT EXISTS ${LOOKBACK} ON public.client_send_decisions (job_id, entity_id, created_at) WHERE decision IN ('pass', 'owner') AND send_failed_at IS NULL;`;
    expect(predicatesNamingDecision(fixture)).toEqual([WINDOW, LOOKBACK]);
    expect(predicateOf(indexStatements(fixture)[LOOKBACK])).not.toBe('send_failed_at IS NULL');
  });

  it('adds no function, grant, revoke, policy, trigger, table change, drop or write', () => {
    const statements = code(migration);
    for (const forbidden of [
      /CREATE (OR REPLACE )?FUNCTION/i,
      /\bGRANT\b/i,
      /\bREVOKE\b/i,
      /\bPOLICY\b/i,
      /\bTRIGGER\b/i,
      /\bALTER\b/i,
      /\bDROP\b/i,
      /\bINSERT\b/i,
      /\bUPDATE\b/i,
      /\bDELETE\b/i,
      /\bTRUNCATE\b/i,
      /SECURITY DEFINER/i,
    ]) {
      expect({ forbidden: String(forbidden), matched: forbidden.test(statements) }).toEqual({
        forbidden: String(forbidden),
        matched: false,
      });
    }
  });

  it('has an order guard and a post-condition that raise inside the transaction', () => {
    expect(body).toMatch(/DO \$order_guard\$.*to_regclass\('public\.client_send_decisions'\) IS NULL THEN RAISE EXCEPTION/);
    expect(body).toMatch(/DO \$post\$.*idx_client_send_decisions_admin_window.*RAISE EXCEPTION.*idx_client_send_decisions_admin_lookback.*RAISE EXCEPTION/);
  });

  it('the header names the timing, the pre-check, the checker and the rollback, and says it changes no behaviour', () => {
    expect(migration).toMatch(/Timing \(supabase-ops section 4, case 1\)/);
    expect(migration).toMatch(/BEFORE OR AFTER the\s*\n--\s*merge/);
    expect(migration).toContain('THIS CHANGES NO BEHAVIOUR');
    expect(migration).toContain('scripts/precheck-client-send-decisions-admin-read-indexes.sql');
    expect(migration).toContain('scripts/check-client-send-decisions-admin-read-indexes-migration.sql');
    expect(migration).toContain('supabase/SQL Scripts/20261154_client_send_decisions_admin_read_indexes_rollback.sql');
    expect(migration).toMatch(/not CONCURRENTLY/);
    expect(migration).toMatch(/100,000 rows/);
  });
});

describe('20261154: the indexes match the readers (they cannot drift)', () => {
  const repository = read(REPOSITORY);

  it('the window read filters decision on the heap and orders by created_at, id (the index columns)', () => {
    expect(repository).toMatch(/const ADMIN_WINDOW_DECISIONS = \['pass', 'owner', 'refuse'\] as const;/);
    const window = methodBody(repository, 'listAdminMessagesAllAccountsInWindow');
    expect(window).toContain(".in('decision', [...ADMIN_WINDOW_DECISIONS])");
    expect(window).toContain(".gte('created_at'");
    expect(window).toContain(".lt('created_at'");
    expect(window.indexOf(".order('created_at'")).toBeLessThan(window.indexOf(".order('id'"));
    /* No other row filter: decision is the only column the read filters on the heap; the window index has no predicate. */
    expect(window.match(/\.(eq|in|is|gte|lt|gt|lte|neq)\('/g)).toEqual(['.in(\'', '.gte(\'', '.lt(\'']);
  });

  it('the lookback filters on job_id, entity_id, send_failed_at IS NULL (the predicate) and created_at', () => {
    const lookback = methodBody(repository, 'listAdminEarlierMessagesForEntities');
    expect(lookback).toContain(".eq('job_id', jobId)");
    expect(lookback).toContain(".in('entity_id', chunk)");
    expect(lookback).toContain(".in('decision', ['pass', 'owner'])");
    expect(lookback).toContain(".is('send_failed_at', null)");
    expect(lookback).toContain(".lt('created_at'");
  });
});

describe('20261154 rollback', () => {
  const rollback = read(ROLLBACK);
  const body = flat(rollback);

  it('drops exactly the two indexes, IF EXISTS, in one transaction with a 1s lock wait first', () => {
    expect(body.startsWith('BEGIN;')).toBe(true);
    expect(body.endsWith('COMMIT;')).toBe(true);
    expect(body).toContain(`DROP INDEX IF EXISTS public.${WINDOW};`);
    expect(body).toContain(`DROP INDEX IF EXISTS public.${LOOKBACK};`);
    expect(code(rollback).match(/\bDROP\b/g) ?? []).toHaveLength(2);
    expect(body.indexOf("SET LOCAL lock_timeout = '1s';")).toBeGreaterThanOrEqual(0);
    expect(body.indexOf('SET LOCAL lock_timeout')).toBeLessThan(body.indexOf('DROP INDEX'));
  });

  it('touches nothing else', () => {
    expect(code(rollback)).not.toMatch(/DROP TABLE|DROP FUNCTION|\bALTER\b|\bDELETE\b|\bTRUNCATE\b|\bCREATE\b|idx_client_send_decisions_claim/i);
  });
});

describe('20261154 pre-check and checker are read-only and can fail', () => {
  const precheck = read(PRECHECK);
  const checker = read(CHECKER);
  const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|COMMENT|COMMIT|BEGIN|SET)\b/i;

  it('neither file writes, opens or closes a transaction (the wrapper does that)', () => {
    expect(code(precheck)).not.toMatch(WRITE_WORDS);
    expect(code(checker)).not.toMatch(WRITE_WORDS);
  });

  it('the pre-check has 6 gate rows and 2 info rows, frees both names, and gates the table size', () => {
    expect(precheck).toContain('It returns 6 gate rows and 2 info rows');
    /* Row 7, the decision CHECK, is info only: no index names decision any more. */
    expect(precheck).toMatch(/SELECT 7, 'info, never a gate\. the decision CHECK/);
    const ords = [...code(precheck).matchAll(/SELECT (\d+)(?: AS ord)?,/g)].map(([, n]) => Number(n));
    expect(ords).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(precheck).toContain(`pg_catalog.to_regclass('public.${WINDOW}') IS NULL`);
    expect(precheck).toContain(`pg_catalog.to_regclass('public.${LOOKBACK}') IS NULL`);
    expect(precheck).toMatch(/LIMIT 100000/);
    expect(precheck).toMatch(/< 100000/);
  });

  it('the checker has 7 gate rows and 2 info rows, and compares the exact indexdef of both', () => {
    expect(checker).toContain('It returns 7 gate rows and 2 info rows');
    const ords = [...code(checker).matchAll(/SELECT (\d+)(?: AS ord)?,/g)].map(([, n]) => Number(n));
    expect(ords).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(checker).toContain(
      `'CREATE INDEX ${WINDOW} ON public.client_send_decisions USING btree (created_at, id)'`
    );
    expect(checker).toContain(
      `'CREATE INDEX ${LOOKBACK} ON public.client_send_decisions USING btree (job_id, entity_id, created_at) WHERE (send_failed_at IS NULL)'`
    );
    expect(checker).toMatch(/idx\.def = expected\.expected_def/);
  });

  it('the checker says rows 1 to 4 must FAIL before the apply, and uses no raising lookup', () => {
    expect(checker).toMatch(/rows 1 to 4 must read FAIL then/);
    expect(code(checker)).not.toMatch(/::regclass/);
  });
});

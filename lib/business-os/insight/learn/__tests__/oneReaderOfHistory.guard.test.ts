/**
 * One reader of what the owner did with her cards. Exactly one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY (learning loop Phase A, slice 1: A0-R1, A0-R4, R-5, F-6)
 *
 * `owner_insight_history` had two readers that disagreed: `learnAttention`
 * (every row, no window, snoozes dropped) and the prioritizer's own
 * `loadOwnerHistory` (newest 100 rows, the error ignored, snoozes counted a
 * second way). The same owner therefore had two histories depending on which
 * file asked, and a failed read in one of them ranked as "she ignored
 * everything".
 *
 * The rule now, and what this guard holds:
 *   1. only `OwnerReactionRepository` touches the table (`.from(...)`), so
 *      selecting lives in one repository (CLAUDE.md rule 1);
 *   2. only `learn/attention.ts` calls its reader, `listSince`, so a row is
 *      given a meaning in exactly one place;
 *   3. the prioritizer reads no history and no onboarding concerns itself.
 *   4. (slice 6, R-5) the one other read, `listActiveHides`, is called only by
 *      the gaps route, which FILTERS "Not now" rows with it and interprets
 *      nothing; reaction writes go only through `recordReaction` /
 *      `recordExposures` on the same repository.
 *   5. (Phase B, SA SB-4) the admin measures' reader,
 *      `listAdminReactionsForAccount`, is called only from `app/api/admin/**`
 *      (behind `requireAdmin`), and selects for the admin route only;
 *   6. (Phase B, SA SB-4) a row is GIVEN A MEANING in one module:
 *      `learn/reactionMeaning.ts`. No other file maps a legacy action to a
 *      reaction (a `case 'snoozed'` / `'acted'` / `'automated'` beside a
 *      reaction literal), so `learnAttention` and the admin measures cannot
 *      drift apart.
 *   7. (Phase B, B-4) quiet state has one interpreter too: only
 *      `learn/attention.ts` reads `advisor_quiet_state`, through
 *      `AdvisorQuietStateRepository.listForUser`. A route that needs quiet
 *      state calls `learnQuiet`; it never reads the rows and decides for itself.
 *
 * Writes go through the same repository: `InsightRepository.logHistory`
 * delegates to `logInsightAction` (A0-R9), so no exception is needed for it.
 *
 * NOT SCANNED, with reasons:
 *   - `scripts/`: operator and dev tooling (`clear-insight-data.ts`,
 *     `seed-insight-test-data.ts`), not product code, and
 *     `generate-test-account-cleanup-sql.ts` names the table to EMIT SQL for
 *     the operator cleanup function, which is a different job;
 *   - `supabase/`: migrations define the table;
 *   - tests and mocks: fixtures name the table to stub it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const ROOTS = ['lib', 'app', 'components', 'hooks'];
const THE_REPOSITORY = 'lib/repositories/OwnerReactionRepository.ts';
const THE_INTERPRETER = 'lib/business-os/insight/learn/attention.ts';
/** Where a row's meaning lives (Phase B, SB-4). */
const THE_MEANING = 'lib/business-os/insight/learn/reactionMeaning.ts';

/** Every product source file under the scanned roots. */
function productSources(): string[] {
  const out: string[] = [];

  const walk = (rel: string) => {
    const abs = path.join(process.cwd(), rel);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === '__mocks__' || entry.name === 'node_modules') {
          continue;
        }
        walk(next);
      } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.test\.(ts|tsx|js)$/.test(entry.name)) {
        out.push(next);
      }
    }
  };

  for (const root of ROOTS) walk(root);
  return out;
}

/** Comments blanked, so a file explaining the history is not mistaken for one reading it. */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));
}

/** Does this source touch the table directly? Any quote style, any spacing. */
function touchesHistoryTable(src: string): boolean {
  return /\.from\(\s*['"`]owner_insight_history['"`]\s*\)/.test(code(src));
}

/** Does this source name the table at all, as a quoted literal? Catches `.from(TABLE)` too. */
function namesHistoryTable(src: string): boolean {
  return /['"`]owner_insight_history['"`]/.test(code(src));
}

/**
 * Files that name the table without reading it, each with its reason. A new
 * entry here needs the same: a reason it is not a second reader.
 */
const NAMES_WITHOUT_READING: Record<string, string> = {
  'lib/business-os/businessOwnedTables.ts': 'registry of tenant tables for ownership checks; no query',
  'lib/business-os/purge/descriptors.ts': 'purge and export descriptor; a reset deletes, it never interprets',
};

/** Does this source call the one reader? */
function callsTheReader(src: string): boolean {
  return /\.listSince\(/.test(code(src));
}

/** The quiet-state repository (rule 7). */
const THE_QUIET_REPOSITORY = 'lib/repositories/AdvisorQuietStateRepository.ts';

/**
 * Does this source read quiet state (rule 7)? A call of `.listForUser(` in a
 * file that also names the quiet repository, its singleton or its table.
 * `listForUser` is a common name (`UserMediaRepository` has one too), so the
 * call alone is not enough.
 */
function readsQuietState(src: string): boolean {
  const body = code(src);
  return (
    /\.listForUser\(/.test(body) &&
    /AdvisorQuietStateRepository|advisorQuietStateRepository|['"`]advisor_quiet_state['"`]|quietState/.test(body)
  );
}

/** Does this source call the admin measures' reader (rule 5)? */
function callsTheAdminReader(src: string): boolean {
  return /\.listAdminReactionsForAccount\(/.test(code(src));
}

/**
 * Does this source map a legacy action to a reaction (rule 6)? A `case` on one
 * of the legacy action names that only the A1-R1 mapping has reason to switch
 * on, in a file that also names a reaction of the D-1 vocabulary.
 */
function mapsLegacyActions(src: string): boolean {
  const body = code(src);
  return (
    /case\s+['"`](?:snoozed|acted|automated)['"`]\s*:/.test(body) &&
    /['"`](?:approved|edited|ignored|expired)['"`]/.test(body)
  );
}

const sources = productSources();
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

describe('the guard can fail', () => {
  /*
   * A guard that cannot fail is decoration. These fixtures are the two shapes
   * the old second reader took; each must be caught.
   */
  it('catches a select from the table outside the repository', () => {
    const fixture = `
      const { data } = await this.supabase
        .from('owner_insight_history')
        .select('detector_id, action')
        .eq('user_id', userId)
        .limit(100);
    `;
    expect(touchesHistoryTable(fixture)).toBe(true);
  });

  it('catches the other quote styles', () => {
    expect(touchesHistoryTable('supabase.from("owner_insight_history").select()')).toBe(true);
    expect(touchesHistoryTable('supabase.from( `owner_insight_history` ).select()')).toBe(true);
  });

  it('does not flag a comment that names the table', () => {
    expect(touchesHistoryTable("/* .from('owner_insight_history') used to live here */")).toBe(false);
    expect(touchesHistoryTable("// .from('owner_insight_history')")).toBe(false);
  });

  it('catches the table hidden behind a constant', () => {
    expect(namesHistoryTable("const TABLE = 'owner_insight_history'; db.from(TABLE).select()")).toBe(true);
    /* A log reason that merely contains the name is not the name. */
    expect(namesHistoryTable("reason: 'owner_insight_history unreadable'")).toBe(false);
  });

  it('catches a second caller of the reader', () => {
    expect(callsTheReader('await new OwnerReactionRepository(db).listSince(userId, since)')).toBe(true);
  });

  it('catches a caller of the admin reader (rule 5)', () => {
    expect(callsTheAdminReader('await ownerReactionRepository.listAdminReactionsForAccount(id, w)')).toBe(true);
    expect(callsTheAdminReader('// .listAdminReactionsForAccount( lives in the admin route')).toBe(false);
  });

  it('catches a second reader of quiet state (rule 7)', () => {
    expect(readsQuietState('const rows = await new AdvisorQuietStateRepository(db).listForUser(userId);')).toBe(true);
    expect(readsQuietState('await advisorQuietStateRepository.listForUser(user.id)')).toBe(true);
    /* Another repository's method of the same name is not quiet state. */
    expect(readsQuietState('await userMediaRepository.listForUser(user.id)')).toBe(false);
    /* A route that only writes through the repository reads nothing. */
    expect(readsQuietState('await new AdvisorQuietStateRepository(db).startSpell(u, t, i, r, now)')).toBe(false);
  });

  it('catches a second A1-R1 mapping (rule 6)', () => {
    const secondMapping = `
      switch (row.action) {
        case 'acted':
          return 'approved';
        case "snoozed": return 'dismissed';
      }
    `;
    expect(mapsLegacyActions(secondMapping)).toBe(true);
    /* A switch on the actions that never names a reaction maps nothing to one. */
    expect(mapsLegacyActions("switch (a) { case 'snoozed': held.snoozed += 1; }")).toBe(false);
    /* Nor does a comment explaining the mapping. */
    expect(mapsLegacyActions("/* case 'snoozed': 'expired' */")).toBe(false);
  });
});

describe('one selector, one interpreter', () => {
  it('found the code to scan', () => {
    expect(sources.length).toBeGreaterThan(200);
    expect(sources).toContain(THE_REPOSITORY);
    expect(sources).toContain(THE_INTERPRETER);
  });

  it('only OwnerReactionRepository touches owner_insight_history', () => {
    const touching = sources.filter(file => touchesHistoryTable(read(file)));

    expect(touching).toEqual([THE_REPOSITORY]);
  });

  it('nothing else even names the table, so a constant cannot hide a second reader', () => {
    const naming = sources.filter(
      file => file !== THE_REPOSITORY && !(file in NAMES_WITHOUT_READING) && namesHistoryTable(read(file))
    );

    expect(naming).toEqual([]);
  });

  it('only learnAttention calls the reader', () => {
    const calling = sources.filter(file => callsTheReader(read(file)));

    expect(calling).toEqual([THE_INTERPRETER]);
  });

  it('the prioritizer reads neither history nor onboarding concerns itself', () => {
    const src = code(read('lib/business-os/insight/prioritizer/InsightPrioritizer.ts'));

    expect(src).not.toMatch(/owner_insight_history/);
    expect(src).not.toMatch(/\.from\(\s*['"`]business_profiles['"`]/);
    expect(src).not.toMatch(/\.from\(\s*['"`]user_preferences['"`]/);
    expect(src).not.toMatch(/loadOwnerHistory|loadRecordedConcerns/);
  });

  it('only the gaps route calls the hides read, and only to filter (slice 6, R-5)', () => {
    const calling = sources.filter(file => /\.listActiveHides\(/.test(code(read(file))));

    expect(calling).toEqual(['app/api/business-os/gaps/route.ts']);
  });

  it('reactions are written only through the repository, never by a route of its own (A1-R10)', () => {
    const writing = sources.filter(
      file => file !== THE_REPOSITORY && /\.(recordReaction|recordExposures|recordAgedOut)\(/.test(code(read(file)))
    );

    /* The shared Needs-you path, the "Not now" route (whose reaction IS its action), the gaps read,
       and (slice 7, A1-R11) the cron's two age-out steps (client replies; enquiries, S7-D10 ruling). The held
       expiry writes its `ignored` reaction inside its RPC (20261149), not from TypeScript. */
    expect(writing.sort()).toEqual([
      'app/api/business-os/gaps/hide/route.ts',
      'app/api/business-os/gaps/route.ts',
      'lib/business-os/reactions/ageOutEnquiries.ts',
      'lib/business-os/reactions/ageOutReplyWaits.ts',
      'lib/business-os/reactions/recordNeedsYouReaction.ts',
    ]);
  });

  it('only app/api/admin/** calls the admin measures reader (rule 5, SB-4)', () => {
    const calling = sources.filter(file => callsTheAdminReader(read(file)));

    expect(calling).toEqual(['app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts']);
  });

  it('a legacy action is mapped to a reaction only in reactionMeaning.ts (rule 6, SB-4)', () => {
    expect(sources).toContain(THE_MEANING);
    const mapping = sources.filter(file => mapsLegacyActions(read(file)));

    expect(mapping).toEqual([THE_MEANING]);
  });

  it('only learnAttention reads quiet state (rule 7, Phase B B-4)', () => {
    expect(sources).toContain(THE_QUIET_REPOSITORY);
    const reading = sources.filter(file => file !== THE_QUIET_REPOSITORY && readsQuietState(read(file)));

    expect(reading).toEqual([THE_INTERPRETER]);
  });

  it('learnAttention and the admin measures both read rows through the shared module', () => {
    expect(code(read(THE_INTERPRETER))).toMatch(/from '\.\/reactionMeaning'/);
    expect(code(read('lib/business-os/learning-loop/weeklyMeasures.ts'))).toMatch(
      /from '@\/lib\/business-os\/insight\/learn\/reactionMeaning'/
    );
  });

  it('logHistory delegates to the one writer', () => {
    const src = code(read('lib/business-os/insight/repository/InsightRepository.ts'));

    expect(src).toMatch(/new OwnerReactionRepository\(this\.supabase\)\.logInsightAction\(/);
  });
});

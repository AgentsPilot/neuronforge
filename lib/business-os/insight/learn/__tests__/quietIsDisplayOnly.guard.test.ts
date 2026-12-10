/**
 * Quiet state is display-only: the detect run, chat and the briefing never
 * read it (learning loop Phase B, SB-5, SA WR-3).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY
 *
 * A quiet type keeps being detected, written and measured (B1-R5, DB-4). Only
 * the push surfaces leave its cards out, and only while the flag is on. If the
 * detect run read quiet state, `resolveStaleInsights` could close a quiet
 * type's findings and the outcome measurement would stop; if chat read it, a
 * question the owner asks would go unanswered. So:
 *
 *   - `buildLearned.ts` calls `learnAttention` WITHOUT the quiet reader, so
 *     `learned.attention.quiet` is absent from every `buildBusinessState`
 *     caller's state (detect cron, chat);
 *   - the state builder, the detector engine, the detect cron and every
 *     briefing file import none of `AdvisorQuietStateRepository`,
 *     `learnQuiet` or the B-5 display filter (`quietFilter`), and never name
 *     the table.
 *
 * Slice B-4 created this guard with the WR-3 rules; slice B-5 added the
 * display filter's own rules at the end (`quietFilter.ts` is pure, only the
 * dashboard GET applies it, only attention.ts and that route name
 * `learnQuiet`, My Day reads no quiet state and its query gains no clause).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();

/** The files that must never see quiet state, each a fixed path (a moved file fails `exists`). */
const NEVER_QUIET: readonly string[] = [
  'lib/business-os/insight/learn/buildLearned.ts',
  'lib/business-os/insight/state/buildBusinessState.ts',
  'lib/business-os/insight/detectors/DetectorEngine.ts',
  'lib/services/DailyBriefingDispatchService.ts',
  'lib/email/templates/daily-briefing.ts',
  'app/api/cron/daily-briefing/route.ts',
];

/** Whole folders that must never see quiet state (every non-test source in them). */
const NEVER_QUIET_DIRS: readonly string[] = [
  'app/api/cron/insight-detect',
  'lib/business-os/briefing',
  /*
   * SA CR-B4-3: chat directly, not only through buildLearned. B1-R5: a quiet
   * type is still answered when the owner asks, so the planner, BizQL and the
   * chat routes never read quiet state.
   */
  /* `lib/business-os/chat` was listed here. That directory was the un-landed
     redesign and was deleted on 2026-12-09; the live chat is covered by the
     BizQL entries in this list. */
  'lib/business-os/bizql',
  ...chatRouteDirs(),
];

/** Every `app/api/business-os/chat*` route folder (found, so a new one is covered). */
function chatRouteDirs(): string[] {
  const base = 'app/api/business-os';
  return fs
    .readdirSync(path.join(ROOT, base), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('chat'))
    .map((entry) => `${base}/${entry.name}`);
}

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const next = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === '__mocks__') continue;
        walk(next);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push(next);
      }
    }
  };
  walk(dir);
  return out;
}

/** Comments blanked, so a file explaining the rule is not mistaken for one breaking it. */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/** Does this source reach quiet state in any of the forms a reader would take? */
function seesQuietState(src: string): boolean {
  const body = code(src);
  return (
    /AdvisorQuietStateRepository|advisorQuietStateRepository/.test(body) ||
    /\blearnQuiet\b/.test(body) ||
    /quietFilter|\bwithoutQuiet\b/.test(body) ||
    /['"`]advisor_quiet_state['"`]/.test(body)
  );
}

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const files = [...NEVER_QUIET, ...NEVER_QUIET_DIRS.flatMap(sourcesUnder)];

describe('the guard can fail', () => {
  it('catches each form a reader would take', () => {
    expect(seesQuietState("import { AdvisorQuietStateRepository } from '@/lib/repositories/AdvisorQuietStateRepository';")).toBe(true);
    expect(seesQuietState("import { learnQuiet } from './attention';")).toBe(true);
    expect(seesQuietState("import { withoutQuiet } from '../visible/quietFilter';")).toBe(true);
    expect(seesQuietState("await supabase.from('advisor_quiet_state').select('*')")).toBe(true);
  });

  it('does not flag a comment that names them', () => {
    expect(seesQuietState('/* never import AdvisorQuietStateRepository or learnQuiet here */')).toBe(false);
    expect(seesQuietState("// .from('advisor_quiet_state') is the repository's job")).toBe(false);
  });

  it('catches a chat file that imports learnQuiet itself (CR-B4-3), even with no .listForUser( call', () => {
    const chatFixture = "import { learnQuiet } from '@/lib/business-os/insight/learn/attention';\nconst q = await learnQuiet(db, userId, now, { runs: false }, readers);";
    expect(seesQuietState(chatFixture)).toBe(true);
    expect(/\.listForUser\(/.test(chatFixture)).toBe(false);
  });

  it('catches learnAttention given the quiet reader', () => {
    expect(passesQuietReader('learnAttention(supabase, userId, now, { quietState: repo })')).toBe(true);
    expect(passesQuietReader('learnAttention(supabase, userId, now).catch(err => fallback)')).toBe(false);
  });
});

/** Does this source hand `learnAttention` a quiet reader? */
function passesQuietReader(src: string): boolean {
  return /\bquietState\b/.test(code(src));
}

describe('quiet state never reaches the detect run, chat or the briefing (WR-3)', () => {
  /*
   * This asked for at least FOUR chat route folders, from when chat v1, v2,
   * chat-command and v4 all existed. The first three were deleted on
   * 2026-12-09 and only `chat-v4` is left, so the floor is one. The discovery
   * is what matters and is kept: a chat v5 added tomorrow is covered without
   * anyone editing this list.
   */
  it('the chat folders are covered: every chat route folder is found (CR-B4-3)', () => {
    expect(chatRouteDirs()).toEqual(['app/api/business-os/chat-v4']);
    expect(NEVER_QUIET_DIRS).toEqual(expect.arrayContaining(['lib/business-os/bizql']));
  });

  it('every named file exists and every named folder has sources, so the guard is not vacuous', () => {
    for (const file of NEVER_QUIET) expect([file, fs.existsSync(path.join(ROOT, file))]).toEqual([file, true]);
    for (const dir of NEVER_QUIET_DIRS) expect([dir, sourcesUnder(dir).length > 0]).toEqual([dir, true]);
  });

  it('none of them imports the quiet repository, learnQuiet or the display filter, or names the table', () => {
    expect(files.filter((file) => seesQuietState(read(file)))).toEqual([]);
  });

  it('buildLearned calls learnAttention without the quiet reader, so learned.attention.quiet is absent', () => {
    const src = read('lib/business-os/insight/learn/buildLearned.ts');
    expect(code(src)).toMatch(/learnAttention\(supabase, userId, now\)/);
    expect(passesQuietReader(src)).toBe(false);
  });

  it('the quiet reader has no default inside learnAttention (it is built only from what the caller passed)', () => {
    const src = code(read('lib/business-os/insight/learn/attention.ts'));
    expect(src).not.toMatch(/readers\.quietState\s*\?\?/);
    expect(src).not.toMatch(/new AdvisorQuietStateRepository\(/);
  });
});

// ── Slice B-5: the display filter's own rules (SB-5, WR-4) ───────────────────

/** Every product source under lib, app, components and hooks (tests excluded). */
function productSources(): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const next = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === '__mocks__') continue;
        walk(next);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push(next);
      }
    }
  };
  for (const root of ['lib', 'app', 'components', 'hooks']) walk(root);
  return out;
}

/** The one display surface that applies the filter (B-5): the dashboard GET. */
const FILTER_USERS: readonly string[] = ['app/api/business-os/insights/route.ts'];
/** `learnQuiet` is defined in attention.ts and called only by the request paths (WR-3). */
const LEARN_QUIET_USERS: readonly string[] = [
  'lib/business-os/insight/learn/attention.ts',
  'app/api/business-os/insights/route.ts',
];

describe('the display filter stays display-only (B-5, SB-5)', () => {
  const sources = productSources();

  it('quietFilter.ts is pure: its only import is the roll-up rule', () => {
    const src = code(read('lib/business-os/insight/visible/quietFilter.ts'));
    const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(imports).toEqual(['./rollUp']);
    expect(src).not.toMatch(/supabase|Repository|createLogger|process\.env/);
  });

  it('only the dashboard GET applies the filter', () => {
    const users = sources.filter((file) => /quietFilter|\bwithoutQuiet\b/.test(code(read(file))));
    expect(users.filter((file) => file !== 'lib/business-os/insight/visible/quietFilter.ts').sort()).toEqual([...FILTER_USERS].sort());
  });

  it('only attention.ts and the dashboard route name learnQuiet', () => {
    const users = sources.filter((file) => /\blearnQuiet\b/.test(code(read(file))));
    expect(users.sort()).toEqual([...LEARN_QUIET_USERS].sort());
  });

  it('My Day reads no quiet state itself: the caller hands it the types (WR-4)', () => {
    const src = read('lib/business-os/insight/reporting/AutonomousWorkFeed.ts');
    expect(seesQuietState(src)).toBe(false);
  });

  it("My Day's exclusion adds no clause to its insights query (WR-4)", () => {
    const src = code(read('lib/business-os/insight/reporting/AutonomousWorkFeed.ts'));
    const query = src.match(/\.from\('insights'\)([\s\S]*?)\.limit\(limit\)/);
    expect(query).not.toBeNull();
    expect(query![1]).not.toMatch(/detector_id|excludeTypes|\.not\(|\.neq\(/);
  });

  it('the detect cron and the detector engine never see the filter (it cannot close a quiet finding)', () => {
    const cron = sourcesUnder('app/api/cron/insight-detect');
    for (const file of [...cron, 'lib/business-os/insight/detectors/DetectorEngine.ts']) {
      expect([file, /quietFilter|\bwithoutQuiet\b/.test(code(read(file)))]).toEqual([file, false]);
    }
  });
});

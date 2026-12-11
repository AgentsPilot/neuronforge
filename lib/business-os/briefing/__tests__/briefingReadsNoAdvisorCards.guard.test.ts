/**
 * The daily briefing carries no advisor lines (SA correction S-7, P-3;
 * learning loop Phase B, B-5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY
 *
 * Quieting a kind of advice (B1) leaves its cards off the push surfaces. The
 * push surfaces are the dashboard GET and My Day, and only because the
 * briefing, its email and the weekly digest carry NO advisor lines today:
 * `BriefingFactsService` reads no `insights` row and the digest reader has no
 * caller. If an advisor line is ever added to the briefing it must read the
 * quiet part, or a quiet type would come back by email. This guard makes that
 * addition fail here first, where the reason is written down.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();

const BRIEFING_FILES: readonly string[] = [
  'lib/services/DailyBriefingDispatchService.ts',
  'lib/email/templates/daily-briefing.ts',
  'app/api/cron/daily-briefing/route.ts',
  'app/api/business-os/my-day/route.ts',
];
const BRIEFING_DIRS: readonly string[] = ['lib/business-os/briefing'];

function sourcesUnder(dir: string): string[] {
  return fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => `${dir}/${entry.name}`);
}

function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/** Does this source read advisor cards, in any of the forms that would take? */
function readsAdvisorCards(src: string): boolean {
  const body = code(src);
  return (
    /\.from\(\s*['"`]insights['"`]\s*\)/.test(body) ||
    /insight\/repository|\bInsightRepository\b/.test(body) ||
    /\bAutonomousWorkFeed\b|getPendingInsights|getMyDayData/.test(body) ||
    /\bInsightPrioritizer\b|getDigestInsights/.test(body)
  );
}

const files = [...BRIEFING_FILES, ...BRIEFING_DIRS.flatMap(sourcesUnder)];

describe('the guard can fail', () => {
  it('catches each form an advisor read would take', () => {
    expect(readsAdvisorCards("await supabase.from('insights').select('*')")).toBe(true);
    expect(readsAdvisorCards("import { InsightRepository } from '@/lib/business-os/insight/repository';")).toBe(true);
    expect(readsAdvisorCards('const d = await new AutonomousWorkFeed(db).getMyDayData(userId);')).toBe(true);
    expect(readsAdvisorCards('const top = await prioritizer.getDigestInsights(userId);')).toBe(true);
    expect(readsAdvisorCards("/* reads no .from('insights') */")).toBe(false);
    /* Other tables whose names start with "insight" are not advisor cards. */
    expect(readsAdvisorCards("await supabase.from('insight_actions').select('*')")).toBe(false);
  });
});

describe('the briefing reads no advisor cards (S-7, P-3)', () => {
  it('every named file exists and the folder has sources (not vacuous)', () => {
    for (const file of BRIEFING_FILES) expect([file, fs.existsSync(path.join(ROOT, file))]).toEqual([file, true]);
    for (const dir of BRIEFING_DIRS) expect([dir, sourcesUnder(dir).length > 0]).toEqual([dir, true]);
  });

  it('none of them reads insights, the insight repository, My Day pending insights or the digest', () => {
    expect(files.filter((file) => readsAdvisorCards(fs.readFileSync(path.join(ROOT, file), 'utf8')))).toEqual([]);
  });
});

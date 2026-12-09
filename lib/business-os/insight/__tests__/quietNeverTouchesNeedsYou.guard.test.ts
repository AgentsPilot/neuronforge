/**
 * Quieting is for advisor advice only: Needs-you rows and held items are never
 * quieted (learning loop Phase B, B-5; owner decision OB-1, B1-R1, B1-R5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY
 *
 * Needs-you rows and held client messages are the owner's own work: money,
 * client replies, a message waiting for her OK. Hiding them because she said
 * "Not now" three times would hide work she still has to do. Two halves:
 *
 *   1. SOURCE: the Needs-you card, the gap modules and routes, and the held
 *      routes never import the quiet filter, `learnQuiet` or the quiet-state
 *      repository, and never name its table.
 *   2. BEHAVIOUR: three "Not now" on one Needs-you gap and three "Don't send"
 *      on held items of one type, read through the one interpreter, give that
 *      type no run at all, so no press can start a spell from them.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import fs from 'fs';
import path from 'path';
import { learnQuiet } from '@/lib/business-os/insight/learn/attention';
import type { OwnerReactionRow } from '@/lib/repositories/types';

const ROOT = process.cwd();

const NEEDS_YOU_FILES: readonly string[] = ['components/business-os/insight/NeedsYouCard.tsx'];
const NEEDS_YOU_DIRS: readonly string[] = ['lib/business-os/gaps', 'app/api/business-os/gaps', 'app/api/business-os/held-sends'];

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

function seesQuiet(src: string): boolean {
  const body = code(src);
  return (
    /AdvisorQuietStateRepository|advisorQuietStateRepository/.test(body) ||
    /\blearnQuiet\b/.test(body) ||
    /quietFilter|\bwithoutQuiet\b/.test(body) ||
    /['"`]advisor_quiet_state['"`]/.test(body)
  );
}

const files = [...NEEDS_YOU_FILES, ...NEEDS_YOU_DIRS.flatMap(sourcesUnder)];

describe('source: Needs-you and held never see quiet state (OB-1)', () => {
  it('the guard can fail', () => {
    expect(seesQuiet("import { withoutQuiet } from '@/lib/business-os/insight/visible/quietFilter';")).toBe(true);
    expect(seesQuiet("const q = await learnQuiet(db, userId, now, { runs: false }, readers);")).toBe(true);
    expect(seesQuiet("new AdvisorQuietStateRepository(supabaseServer)")).toBe(true);
    expect(seesQuiet("/* never withoutQuiet here */")).toBe(false);
  });

  it('every named file exists and every folder has sources (not vacuous)', () => {
    for (const file of NEEDS_YOU_FILES) expect([file, fs.existsSync(path.join(ROOT, file))]).toEqual([file, true]);
    for (const dir of NEEDS_YOU_DIRS) expect([dir, sourcesUnder(dir).length > 0]).toEqual([dir, true]);
  });

  it('none of them imports the filter, learnQuiet or the quiet repository, or names the table', () => {
    expect(files.filter((file) => seesQuiet(fs.readFileSync(path.join(ROOT, file), 'utf8')))).toEqual([]);
  });
});

describe('behaviour: Needs-you and held reactions start no run (OB-1)', () => {
  const NOW = new Date('2026-12-09T12:00:00.000Z');
  const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
  const quietState = { listForUser: async () => ({ data: [], error: null }) };

  const runFor = async (type: string, rows: OwnerReactionRow[]) => {
    const part = await learnQuiet({} as never, 'u1', NOW, { runsFor: type }, {
      quietState,
      reactions: { listSince: async () => ({ data: rows, error: null }) },
    });
    return part.runByType?.[type] ?? 0;
  };

  it('three "Not now" on one Needs-you gap: no run', async () => {
    const gap = 'client_reply_waiting';
    const notNow = (m: number): OwnerReactionRow => ({
      detector_id: null,
      action: null,
      created_at: at(m),
      reaction: 'dismissed',
      sub_reason: 'snoozed',
      recommendation_type: gap,
      gap_id: gap,
      surface: 'needs_you',
    });
    expect(await runFor(gap, [notNow(1), notNow(2), notNow(3)])).toBe(0);
  });

  it('three "Don\'t send" on held items of one type: no run', async () => {
    const type = 'invoice_chase';
    const dontSend = (m: number): OwnerReactionRow => ({
      detector_id: null,
      action: null,
      created_at: at(m),
      reaction: 'dismissed',
      recommendation_type: type,
      gap_id: 'held_for_approval',
      job_id: type,
      surface: 'needs_you',
    });
    expect(await runFor(type, [dontSend(1), dontSend(2), dontSend(3)])).toBe(0);
  });

  it('the same three on an advisor card DO make a run of 3 (the test can fail)', async () => {
    const type = 'web_slow_pages';
    const press = (m: number): OwnerReactionRow => ({ detector_id: type, action: 'dismissed', created_at: at(m) });
    expect(await runFor(type, [press(1), press(2), press(3)])).toBe(3);
  });
});

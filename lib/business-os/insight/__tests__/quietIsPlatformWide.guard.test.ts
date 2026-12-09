/**
 * Quieting is the same for every account; its only switch is one platform-wide
 * flag (learning loop Phase B, B-5; owner decision OB-4, B1-R12).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY
 *
 * The owner, verbatim: "Exactly as the platform work... no changes to the
 * pilot users". So no stored pilot list (the proposed `learning_loop_pilot`
 * key was dropped), no per-account switch, no pilot date. Pinned:
 *
 *   - no product file names `learning_loop_pilot`;
 *   - the quiet paths decide "on or off" only through `isAdvisorQuietingEnabled`,
 *     which takes no argument (so it cannot be asked about one account) and
 *     reads one environment variable;
 *   - the quiet paths read no environment variable of their own and no
 *     account list.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();

/** The files that carry quieting (B-4, B-5 and B-6). A moved file fails `exists`. */
const QUIET_PATHS: readonly string[] = [
  'app/api/business-os/insights/route.ts',
  'lib/business-os/insight/visible/quietFilter.ts',
  'lib/business-os/insight/learn/attention.ts',
  'lib/repositories/AdvisorQuietStateRepository.ts',
  'lib/business-os/insight/reporting/AutonomousWorkFeed.ts',
  'hooks/useInsights.ts',
  'components/business-os/insight/QuietQuestion.tsx',
  /* B-6: the undo route, the hidden list and the type shape / label module. */
  'app/api/business-os/insights/quiet/route.ts',
  'components/business-os/insight/QuietHiddenList.tsx',
  'lib/business-os/insight/visible/quietType.ts',
];

function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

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

/** A per-account or pilot switch, in the forms one would take. */
function namesAPilotSwitch(src: string): boolean {
  return /learning_loop_pilot|learningLoopPilot|pilotAccounts|PILOT_ACCOUNT|quietPilot/i.test(code(src));
}

describe('the guard can fail', () => {
  it('catches a pilot key or list', () => {
    expect(namesAPilotSwitch("const on = settings['learning_loop_pilot']?.includes(userId);")).toBe(true);
    expect(namesAPilotSwitch('if (PILOT_ACCOUNTS.has(userId)) {')).toBe(true);
    expect(namesAPilotSwitch('/* there is no learning_loop_pilot key */')).toBe(false);
  });
});

describe('quieting is platform-wide (OB-4)', () => {
  it('every quiet path exists (the guard is not vacuous)', () => {
    for (const file of QUIET_PATHS) expect([file, fs.existsSync(path.join(ROOT, file))]).toEqual([file, true]);
  });

  it('no product file names a learning-loop pilot key or account list', () => {
    expect(productSources().filter((file) => namesAPilotSwitch(read(file)))).toEqual([]);
  });

  it('the flag reader takes no argument and reads one environment variable', () => {
    const src = read('lib/utils/featureFlags.ts');
    const match = src.match(/export function isAdvisorQuietingEnabled\(([^)]*)\)[^{]*\{([\s\S]*?)\n\}/);
    expect(match).not.toBeNull();
    expect(match![1].trim()).toBe('');
    expect(match![2]).toMatch(/process\.env\.ADVISOR_QUIETING_ENABLED/);
    expect(match![2]).not.toMatch(/userId|accountId|user_id/);
  });

  it('the route switches quieting only on the flag, called with no argument', () => {
    const src = code(read('app/api/business-os/insights/route.ts'));
    const calls = src.match(/isAdvisorQuietingEnabled\(([^)]*)\)/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) expect(call).toBe('isAdvisorQuietingEnabled()');
  });

  it('the undo route (Show again) works with the flag off: it never reads the flag (W-Q10)', () => {
    const src = code(read('app/api/business-os/insights/quiet/route.ts'));
    expect(src).not.toMatch(/isAdvisorQuietingEnabled|ADVISOR_QUIETING_ENABLED/);
  });

  it('the quiet paths read no environment variable of their own and no account list', () => {
    for (const file of QUIET_PATHS) {
      const src = code(read(file));
      expect([file, /process\.env\.[A-Z_]*(QUIET|PILOT)/.test(src)]).toEqual([file, false]);
      expect([file, /\.in\(\s*['"]user_id['"]/.test(src)]).toEqual([file, false]);
    }
  });
});

/**
 * When the carousel is empty, the quiet question sits ABOVE the idle card and
 * the hidden list UNDER it (learning loop Phase B; SA B-5 ruling 3, SA B-6
 * ruling 4, QA B-6 edge case 5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY BOTH ARE THERE
 *
 * The third press on the LAST card starts a spell and empties the carousel, so
 * there is no advisor card left to carry the question: without this branch the
 * question would never show (B1-R6). And an owner who has quieted every kind of
 * advice sees only the idle card: without the list under it she would have no
 * way to bring one back (B1-R9).
 *
 * A SOURCE-LEVEL GUARD, the approach `funnelSaysWhyItIsQuiet.guard` takes:
 * `LiveDashboard` is a 4,000-line client component that would need the whole
 * dashboard (and its many fetches) mounted. What is pinned is the empty
 * branch's order and wiring; the two components' own behaviour is pinned by
 * their render tests.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const dashboard = readFileSync(join(__dirname, '..', 'LiveDashboard.tsx'), 'utf8');

/** The empty-carousel branch: from the advisor ternary's `: (` to its close. */
function emptyBranch(source: string): string {
  const ternary = source.indexOf('{(advisorInsights.length > 0 ? (');
  if (ternary < 0) return '';
  const otherwise = source.indexOf(') : (', ternary);
  const close = source.indexOf('))}', otherwise);
  if (otherwise < 0 || close < 0) return '';
  return source.slice(otherwise, close);
}

/** Question, then idle card, then list, each present. */
function inOrder(branch: string): boolean {
  const question = branch.indexOf('<QuietQuestion');
  const idle = branch.indexOf('<AdvisorIdleCard');
  const list = branch.indexOf('<QuietHiddenList');
  return question >= 0 && idle > question && list > idle;
}

describe('the empty carousel carries the question and the list', () => {
  const branch = emptyBranch(dashboard);

  it('the branch is found (the guard is not vacuous)', () => {
    expect(branch.length).toBeGreaterThan(0);
    expect(branch).toContain('<AdvisorIdleCard');
    expect(branch).not.toContain('<InsightAdvisorCard');
  });

  it('the question comes first, then the idle card, then the hidden list', () => {
    expect(inOrder(branch)).toBe(true);
  });

  it('the question renders only when the server opened one, keyed on its insight', () => {
    expect(branch).toMatch(/\{quietPrompt && \(\s*<QuietQuestion\s+key=\{quietPrompt\.insightId\}/);
    expect(branch).toMatch(/insightId=\{quietPrompt\.insightId\}/);
    expect(branch).toMatch(/onAnswer=\{answerQuiet\}/);
    expect(branch).toMatch(/onClose=\{closeQuietPrompt\}/);
  });

  it('the list is given the GET\'s quiet types and the hook\'s Show again', () => {
    expect(branch).toMatch(/<QuietHiddenList types=\{quiet\.types\} onShowAgain=\{showAgain\} \/>/);
  });

  it('the check can fail: the list above the idle card, or no question, is caught', () => {
    expect(inOrder('<QuietQuestion /><QuietHiddenList /><AdvisorIdleCard />')).toBe(false);
    expect(inOrder('<AdvisorIdleCard /><QuietHiddenList />')).toBe(false);
    expect(inOrder('<AdvisorIdleCard /><QuietQuestion /><QuietHiddenList />')).toBe(false);
    expect(emptyBranch('no advisor here')).toBe('');
  });
});

/**
 * The advisor card says only what will happen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (A0-R6, A0-R7, A0-R10, A0-R22; SA ruling W-Q11).
 *
 * At the paused rung (`AUTONOMY_IN_FORCE = 'act_on_approval'`) every standing
 * advisor rule is skipped on every run, so three things the card used to say
 * were untrue:
 *
 *   "Automation created / I'll handle this automatically"   after the old
 *        `automate` path wrote a rule the rung would never run
 *   "I'll keep watching this for you"                        after a one-off,
 *        where nothing watches anything afterwards
 *   "Done"                                                   after declining an
 *        agent offer that had run nothing
 *
 * And "Not now" dismissed the card for good. These are source guards plus one
 * unit fact (the real rung refuses), because the card is 3,800 lines and the
 * paths in question are reachable only through a sequence of presses.
 *
 * Every assertion reads the card with comments removed, so the explanations
 * left in the code cannot satisfy or break a check.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { standingRulesMayRun, AUTONOMY_IN_FORCE } from '@/lib/business-os/insight/act/actionCeilings';

const strip = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

const CARD = strip(
  readFileSync(join(process.cwd(), 'components', 'business-os', 'insight', 'InsightAdvisorCard.tsx'), 'utf8')
);

/** The body of one `useCallback` handler, from its name to the next handler. */
function handler(name: string): string {
  const start = CARD.indexOf(`const ${name} = useCallback(`);
  expect(start).toBeGreaterThan(-1);
  const next = CARD.indexOf('= useCallback(', start + name.length + 20);
  return CARD.slice(start, next === -1 ? undefined : next);
}

describe('the rung the card reads', () => {
  it('is paused today, so a standing rule would never run', () => {
    expect(AUTONOMY_IN_FORCE).toBe('act_on_approval');
    expect(standingRulesMayRun()).toBe(false);
  });

  it('is imported from the pure ceilings module the server route asks too', () => {
    expect(CARD).toContain("import { standingRulesMayRun } from '@/lib/business-os/insight/act/actionCeilings'");
  });
});

describe('no "automated" promise at the paused rung (A0-R7)', () => {
  it('the old automate offer requires the rung', () => {
    expect(CARD).toMatch(
      /const canAutomate = insight\?\.eligible_for_automation && automationConfig && standingRulesMayRun\(\);/
    );
  });

  it('the old path refuses in words before it posts, and never shows "automated" on a refusal', () => {
    const body = handler('handleAutomate');
    const oldPath = body.slice(body.indexOf('const pausedRefusal'));

    const guard = oldPath.indexOf('if (!standingRulesMayRun())');
    const post = oldPath.indexOf('await onAutomate(');
    const automated = oldPath.indexOf("setCardState('automated')");

    expect(guard).toBeGreaterThan(-1);
    expect(post).toBeGreaterThan(guard);
    expect(automated).toBeGreaterThan(post);

    // The guard sets the honest refusal and returns.
    expect(oldPath.slice(guard, post)).toMatch(/setInstallRefusal\(pausedRefusal\);\s*return;/);
    // A server refusal is said too, not swallowed.
    expect(oldPath.slice(post, automated)).toMatch(/if \(done === false\) \{\s*setInstallRefusal\(/);
    expect(body).toContain("t('insights.automate.refusedPaused')");
  });

  it('the agent path never posts the old automate action', () => {
    const body = handler('handleAutomate');
    const agentPath = body.slice(body.indexOf('if (offeredAgent) {'), body.indexOf('const pausedRefusal'));
    expect(agentPath).not.toContain('onAutomate(');
  });
});

describe('no "keep watching" after a one-off (A0-R6)', () => {
  it('the completed state does not render the keep-watching key', () => {
    expect(CARD).not.toContain("t('insight.completed.subtitle')");
    expect(CARD).toContain("t('insights.completed.queued')");
  });

  it('declining an offer that ran nothing goes back to the question, not to "Done"', () => {
    const body = handler('handleDeclineAutomate');
    expect(body).toMatch(/setCardState\(ranThisCard\.current \? 'completed' : 'default'\)/);

    const run = handler('handleRun');
    expect(run).toMatch(/if \(ran !== false\) ranThisCard\.current = true;/);
  });
});

describe('"Not now" snoozes for a week (A0-R10)', () => {
  it('posts the existing snooze action with a date a week ahead', () => {
    const body = handler('handleSnooze');
    expect(body).toMatch(/onAction\('snooze', insight\.id, \{ snoozeUntil \}\)/);
    expect(body).toContain('NOT_NOW_DAYS * 86_400_000');
    expect(CARD).toMatch(/const NOT_NOW_DAYS = 7;/);
  });

  it('the secondary button snoozes on an open card and dismisses only as "Got it"', () => {
    expect(CARD).toMatch(/onClick=\{isResolved \|\| !canRun \? handleDismiss : handleSnooze\}/);
  });
});

describe('no per-invoice chase from the advisor (A0-R22, W-Q11)', () => {
  it.each(['cash_ar_overdue', 'cash_ar_aging', 'cash_booking_unpaid', 'cash_revenue_at_risk'])(
    '%s is in the set the card will not run a chase for',
    detectorId => {
      const set = CARD.slice(CARD.indexOf('const ADVISOR_DOES_NOT_CHASE'), CARD.indexOf(']);', CARD.indexOf('const ADVISOR_DOES_NOT_CHASE')));
      expect(set).toContain(`'${detectorId}'`);
    }
  );

  it('the run button is withheld there when no agent is offered', () => {
    expect(CARD).toMatch(
      /const runWouldChaseAnInvoice =\s*!offeredAgent && ADVISOR_DOES_NOT_CHASE\.has\(insight\?\.detector_id \?\? ''\);/
    );
    expect(CARD).toMatch(/const canRun =\s*!isResolved && !runWouldChaseAnInvoice &&/);
  });
});

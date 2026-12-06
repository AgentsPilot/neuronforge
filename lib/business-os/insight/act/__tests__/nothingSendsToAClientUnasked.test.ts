/**
 * No path sends to a client without a person, and the ceiling is what says so.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS CAUGHT, WHICH WAS LIVE AND ONE ROW AWAY.
 *
 * `/api/cron/insight-automations` is scheduled every five minutes in
 * `vercel.json`. It called `AutomationManager.runDueAutomations`, which read
 * `insight_automations`, ran each due row's detector, and called
 * `enqueueInsightActions` — messages to named clients — with nobody present.
 *
 * Nothing had ever been sent, because the table holds 0 rows. An empty table is
 * not a policy: one INSERT and the platform would have begun writing to
 * clients unasked, on a five-minute cadence, while `ACTION_CEILINGS` declared
 * in writing that this exact action may never happen without an approval.
 *
 * `actionCeilings.ts` was already correct and consulted by nothing, which is
 * the failure this pins: not a wrong rule, an unenforced one.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

import {
  ACTION_CEILINGS,
  AUTONOMY_IN_FORCE,
  mayActUnprompted,
  permittedRung,
  scopeKeyFor,
} from '../actionCeilings';
import { refuseUnpromptedAction } from '../advisorAction';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the one action that reaches people', () => {
  it('is capped at approval, and nothing can raise it', () => {
    expect(ACTION_CEILINGS.enqueue_insight_actions.ceiling).toBe('act_on_approval');
    expect(ACTION_CEILINGS.enqueue_insight_actions.reachesClients).toBe(true);
    expect(mayActUnprompted('enqueue_insight_actions')).toBe(false);
  });

  it('is refused when nobody is present', () => {
    const refusal = refuseUnpromptedAction('enqueue_insight_actions');

    expect(refusal).not.toBeNull();
    expect(refusal!.code).toBe('beyond_autonomy_ceiling');
    expect(refusal!.permitted).toBe('act_on_approval');
  });

  it('every action that reaches a client is refused unprompted', () => {
    const reaching = Object.entries(ACTION_CEILINGS).filter(([, c]) => c.reachesClients);

    // There are some, or this passes by finding none.
    expect(reaching.length).toBeGreaterThan(0);

    for (const [action] of reaching) {
      expect(mayActUnprompted(action)).toBe(false);
      expect(refuseUnpromptedAction(action)).not.toBeNull();
    }
  });
});

describe('an action nobody reasoned about', () => {
  it('is refused rather than allowed', () => {
    /*
     * The fail direction here is the opposite of the rest of this module —
     * coverage fails open, offers fail toward not-asking — because the cost of
     * a missing card is a card nobody saw, and the cost of an unreasoned action
     * is a message a client did see.
     */
    expect(permittedRung('send_everything_to_everyone')).toBe('recommend');
    expect(mayActUnprompted('send_everything_to_everyone')).toBe(false);
    expect(refuseUnpromptedAction('send_everything_to_everyone')).not.toBeNull();
  });

  it('has no scope sentence to show, which is also a refusal', () => {
    expect(scopeKeyFor('send_everything_to_everyone')).toBeNull();
  });
});

describe('nothing acts unprompted at all in v1', () => {
  it('the rung in force is approval', () => {
    expect(AUTONOMY_IN_FORCE).toBe('act_on_approval');
  });

  it('so no declared action may act unprompted, whatever its own ceiling says', () => {
    /*
     * `update_agent_schedule` declares a ceiling of `act_within_limit` — a
     * statement about where it could go. It must still require a person today,
     * because the global rung is the lower of the two.
     */
    expect(ACTION_CEILINGS.update_agent_schedule.ceiling).toBe('act_within_limit');
    expect(mayActUnprompted('update_agent_schedule')).toBe(false);

    for (const action of Object.keys(ACTION_CEILINGS)) {
      expect(mayActUnprompted(action)).toBe(false);
    }
  });
});

describe('the standing-rule lane consults it', () => {
  const manager = code(read('lib/business-os/insight/automation/AutomationManager.ts'));

  it('refuses before it enqueues, not after', () => {
    const refusalAt = manager.indexOf("refuseUnpromptedAction('enqueue_insight_actions')");
    const enqueueAt = manager.indexOf('await enqueueInsightActions(');

    expect(refusalAt).toBeGreaterThan(-1);
    expect(enqueueAt).toBeGreaterThan(-1);
    expect(refusalAt).toBeLessThan(enqueueAt);
  });

  it('reports the refusal as a skip rather than a failure', () => {
    /* Nothing is broken: the action needs an approval no cron can give. */
    expect(manager).toMatch(/status: 'skipped', reason: refusal\.code/);
  });

  it('still advances the next check, so it cannot spin', () => {
    expect(manager).toMatch(
      /refusal\)[\s\S]{0,600}?await this\.updateNextCheck\(id, automation\.check_interval_minutes\)/
    );
  });
});

describe('every declared action can say what it will do', () => {
  it('each carries a scope key, because the scope is stated BEFORE the click', () => {
    for (const [action, ceiling] of Object.entries(ACTION_CEILINGS)) {
      expect(typeof ceiling.scopeKey).toBe('string');
      expect(ceiling.scopeKey.length).toBeGreaterThan(0);
      expect(scopeKeyFor(action)).toBe(ceiling.scopeKey);
    }
  });
});

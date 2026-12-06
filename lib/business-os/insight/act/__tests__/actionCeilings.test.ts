/**
 * Nothing the advisor can do may escape a declared ceiling.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The failure this guards is a single switch. Autonomy was always going to
 * arrive as "the advisor can now act", over a set of actions whose blast radii
 * differ by orders of magnitude: moving a chaser's stop day changes one column
 * on one row; `enqueueInsightActions` writes to named clients.
 *
 * So the tests below are mostly refusals, and the important one is that
 * `enqueue_insight_actions` can never be raised — not "is not raised today".
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  ACTION_CEILINGS,
  AUTONOMY_IN_FORCE,
  mayActUnprompted,
  permittedRung,
  scopeKeyFor,
} from '../actionCeilings';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

describe('action ceilings', () => {
  it('declares every action, so this cannot pass vacuously', () => {
    expect(Object.keys(ACTION_CEILINGS).length).toBeGreaterThanOrEqual(9);
  });

  it('nothing acts unprompted today', () => {
    /* v1 ships at act_on_approval. Every action, no exceptions. */
    for (const action of Object.keys(ACTION_CEILINGS)) {
      expect(mayActUnprompted(action)).toBe(false);
    }
    expect(AUTONOMY_IN_FORCE).toBe('act_on_approval');
  });

  it('writing to clients is capped at approval FOR EVER, not just today', () => {
    /*
     * The one ceiling that is a permanent statement rather than a current
     * setting. Raising AUTONOMY_IN_FORCE must not move this.
     */
    expect(ACTION_CEILINGS.enqueue_insight_actions.ceiling).toBe('act_on_approval');
    expect(ACTION_CEILINGS.set_operational_permission.ceiling).toBe('act_on_approval');
  });

  it('marks exactly the actions that reach a client', () => {
    const reaching = Object.entries(ACTION_CEILINGS)
      .filter(([, c]) => c.reachesClients)
      .map(([action]) => action)
      .sort();

    /*
     * `set_operational_permission` writes a boolean and is still marked: it
     * GATES `sendInvoiceChase`, so switching it on is consenting to client
     * messages. That is the subtlety the flag exists to record.
     */
    expect(reaching).toEqual(['enqueue_insight_actions', 'set_operational_permission']);
  });

  it('an unknown action may only be recommended', () => {
    /* The safe direction: nobody has reasoned about it, so nobody may run it. */
    expect(permittedRung('something_nobody_declared')).toBe('recommend');
    expect(mayActUnprompted('something_nobody_declared')).toBe(false);
  });

  it('caps a higher ceiling at what is switched on', () => {
    /* The schedule change could go further; today it does not. */
    expect(ACTION_CEILINGS.update_agent_schedule.ceiling).toBe('act_within_limit');
    expect(permittedRung('update_agent_schedule')).toBe('act_on_approval');
  });

  describe('the scope a person reads before approving', () => {
    it('every action declares one', () => {
      for (const [action, ceiling] of Object.entries(ACTION_CEILINGS)) {
        expect(ceiling.scopeKey).toMatch(/^advisor\.scope\./);
        expect(scopeKeyFor(action)).toBe(ceiling.scopeKey);
      }
    });

    it.each([
      ['en', en],
      ['he', he],
      ['es', es],
    ])('and it exists in %s, so no owner reads the English fallback', (_lang, dict) => {
      const table = dict as unknown as Record<string, string>;
      const missing = Object.values(ACTION_CEILINGS)
        .map(c => c.scopeKey)
        .filter(key => typeof table[key] !== 'string' || table[key].trim().length === 0);

      expect(missing).toEqual([]);
    });

    it('states the count where one is known, so the scope is concrete', () => {
      /* "This will write to 2 of your clients", not "this will write to clients". */
      const table = en as unknown as Record<string, string>;
      expect(table['advisor.scope.enqueue_insight_actions']).toContain('{n}');
    });
  });
});

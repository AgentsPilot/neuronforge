/**
 * @jest-environment jsdom
 *
 * What a HANDLED card actually puts on screen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The owner photographed card 5, `conv_no_next_step`, showing all of this at
 * once:
 *
 *   אם לא תעשה כלום    9 אנשים לא מתקדמים
 *                      הדפוס הזה יימשך כל עוד לא יטופל
 *   מה שאני עושה בזה   קביעת הפגישה הבאה · מצא 4 · טיפל ב-1
 *   ✓                  קביעת הפגישה הבאה כבר מטפל בזה
 *
 * "will continue until handled" beside that agent's own next run.
 *
 * The source guard beside this file proves the code paths exist. This proves
 * what RENDERS, with the real row shape the detection run writes — because
 * every previous attempt at this was verified by reading code and the owner
 * then found the contradiction on their screen.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import '@testing-library/jest-dom';
import { render } from '@testing-library/react';

import { InsightAdvisorCard } from '../InsightAdvisorCard';

const ROOT = join(__dirname, '..', '..', '..', '..');

const DICT: Record<string, string> = {
  'insight.status.handled': 'Being handled by {who}',
  'insight.status.split': '{who} is handling {chased}, {yours} need you',
  'insight.status.yours': 'Nothing is handling this. It needs you.',
  'insight.status.could_handle': 'Nobody is handling this yet. {who} can take it.',
  'automation.rebook_quiet_clients.name': 'Booking the next meeting',
  'insight.projection.do_nothing': 'If you do nothing',
  'insight.projection.if_you_leave_it': 'If you leave it to the agent',
  'insight.projection.agent_continues': 'The agent keeps working through these on its schedule',
  'insight.projection.residue_is_yours': '{n} of them are past the agent and still need you',
};

jest.mock('@/lib/business-os/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en',
    isRTL: false,
    formatCurrency: (n: number) => `₪${n}`,
    /*
     * Mirrors the REAL `t` in LanguageContext: placeholders are substituted
     * ONLY when vars are passed, and otherwise returned intact.
     *
     * The first draft substituted unconditionally, which blanked every
     * `{who}` before the card's own `.replace('{who}', name)` could fill it —
     * so the test reported "Being handled by " with no agent and looked like
     * a product bug. The product was right and the harness was lying.
     */
    t: (key: string, vars?: Record<string, string | number>) => {
      let text = DICT[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return text;
    },
  }),
}));

/** The row shape the detection run writes, with the fields that matter here. */
function insight(processParameters: Record<string, unknown>, detectorId = 'conv_no_next_step') {
  return {
    id: 'i1',
    detector_id: detectorId,
    category: 'conversion',
    severity: 'medium',
    title: '9 contacts with no next step',
    description: 'Nine people have nothing planned with them.',
    affected_count: 9,
    affected_entity_type: 'contact',
    status: 'new',
    priority_score: 60,
    process_parameters: processParameters,
  } as never;
}

/*
 * A projection, because the two-column block does not render without one and
 * that block is where the contradiction lived. `details` is the exact sentence
 * the owner photographed.
 */
const PROJECTION = {
  doNothing: {
    summary: '9 people are not progressing',
    details: 'This pattern will continue without intervention',
  },
  letMeHandleIt: {
    summary: 'I take these on',
    details: 'People who enquired and never booked',
    projectedOutcome: {},
  },
  confidence: 'low' as const,
  basis: 'Generic projection: specific impact unknown',
};

/*
 * `onAction` and `onAutomate` are declared returning `Promise<void | boolean>`
 * and the card awaits both, so the stubs are async. A `() => {}` returns void,
 * which is not assignable to the promise the component awaits.
 */
function draw(processParameters: Record<string, unknown>, detectorId?: string) {
  render(
    <InsightAdvisorCard
      insights={[insight(processParameters, detectorId)] as never}
      projection={PROJECTION as never}
      currentIndex={0}
      onIndexChange={() => {}}
      onAction={async () => {}}
      onAutomate={async () => {}}
      onDeclineAutomate={() => {}}
    />
  );
  return document.body.textContent ?? '';
}

describe('a card an agent is handling', () => {
  const HANDLED = {
    handled_by: { agents: ['Booking the next meeting'], covered_to_day: 90 },
  };

  it('says who has it, by name', () => {
    expect(draw(HANDLED)).toContain('Being handled by Booking the next meeting');
  });

  it('does not also say nothing is handling it', () => {
    expect(draw(HANDLED)).not.toContain('Nothing is handling this');
  });

  it('stops asking "if you do nothing" about work something else is doing', () => {
    const text = draw(HANDLED);

    expect(text).toContain('If you leave it to the agent');
    expect(text).not.toContain('If you do nothing');
  });

  it('never claims the pattern continues unhandled', () => {
    /* The exact sentence the owner photographed, in English. */
    expect(draw(HANDLED)).not.toContain('continue without intervention');
  });
});

describe('a card an agent only partly reaches', () => {
  const SPLIT = {
    handled_by: { agents: ['Overdue invoice collection'], covered_to_day: 60 },
    coverage: {
      covered_to_day: 60,
      being_chased: { count: 14 },
      needs_you: { count: 2 },
      past_the_agent: 2,
    },
  };

  it('gives both numbers, so half-done cannot read as done', () => {
    expect(draw(SPLIT)).toContain('Overdue invoice collection is handling 14, 2 need you');
  });

  it('names the leftover as the owner’s, rather than implying none', () => {
    expect(draw(SPLIT)).toContain('2 of them are past the agent and still need you');
  });
});

describe('a card nothing is handling', () => {
  it('says so out loud, rather than staying silent', () => {
    /*
     * The branch most easily dropped as "the empty case", and the one
     * `gaps/coverage.ts` calls the worst outcome the module can produce: an
     * owner told nothing assumes the robot has it.
     */
    /*
     * `cash_income_drop` is answered by no automation at all — the live shape
     * of `sales_stalled` too. `conv_no_next_step` would be the WRONG fixture
     * here: `rebook_quiet_clients` answers it, so the card correctly offers a
     * name instead. The first draft used it and this assertion failed, which
     * is the test learning the catalogue rather than the code being wrong.
     */
    const text = draw({}, 'cash_income_drop');

    expect(text).toContain('Nothing is handling this. It needs you.');
    expect(text).toContain('If you do nothing');
    expect(text).not.toContain('Being handled by');
  });
});

describe('a correlated card inherits the agent its own parts credit', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * CARD 2, PHOTOGRAPHED BY THE OWNER.
   *
   *   בעיות תזרים מזומנים: חשבוניות באיחור
   *   אף אחד לא מטפל בזה. זה דורש אותך.
   *   …
   *   הסוכן שלך כבר מטפל בגבייה של החשבוניות באיחור
   *
   * The same card denying and confirming the same agent, four lines apart.
   *
   * Coverage resolves per DETECTOR, and `correlated_cash_flow_warning` is not
   * a detector any agent claims — it is a pattern over `cash_ar_overdue` and
   * `cash_ar_aging`, both covered by the invoice chaser. So the one card that
   * exists to SUMMARISE covered work was the only one that denied it, and the
   * status line I added turned that silence into a false statement.
   *
   * `distinctSubjectsOf` now unions the children's `handled_by` onto the
   * parent, inherited rather than re-derived so it cannot disagree with what
   * the child cards say.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const INHERITED = {
    handled_by: { agents: ['Overdue invoice collection'], covered_to_day: 60 },
  };

  it('names the agent instead of calling it a stranger', () => {
    const text = draw(INHERITED);

    expect(text).toContain('Being handled by Overdue invoice collection');
    expect(text).not.toContain('Nothing is handling this');
  });

  it('names more than one agent when the parts are covered by several', () => {
    const text = draw({
      handled_by: {
        agents: ['Overdue invoice collection', 'Booking the next meeting'],
        covered_to_day: 90,
      },
    });

    expect(text).toContain('Overdue invoice collection');
    expect(text).toContain('Booking the next meeting');
  });
});

describe('when nobody has it, the card names who could', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * "WHO COVERS THIS? WHICH AGENT?"
   *
   * Asked on the cold-leads card, which read "אף אחד לא מטפל בזה. זה דורש
   * אותך." — true, and a dead end. The card already KNEW the answer: its right
   * column was rendering `follow_up_new_enquiries`'s own `watches` string
   * ("אנשים שפנו ולא קבעו פגישה") and its button would have installed exactly
   * that agent. It just never said the name.
   *
   * Named from `offeredAgent`, the same lookup the install button uses, so the
   * name shown and the thing installed cannot drift apart.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it('names the agent that could take an uncovered finding', () => {
    /* `rebook_quiet_clients` answers `conv_no_next_step` but is not installed. */
    expect(draw({})).toContain('Nobody is handling this yet. Booking the next meeting can take it.');
  });

  it('stays silent about a name where the catalogue offers none', () => {
    /*
     * `cash_income_drop` is answered by nothing, as is `sales_stalled` live.
     * Naming a plausible-sounding agent there is the wrong offer the
     * catalogue explicitly warns against: `offeredFromInsight: false` exists
     * to stop an agent becoming the fallback for work it does not do.
     */
    const text = draw({}, 'cash_income_drop');

    expect(text).toContain('Nothing is handling this. It needs you.');
    expect(text).not.toContain('can take it');
  });

  it('has the named-offer copy in every language', () => {
    for (const language of ['en', 'he', 'es'] as const) {
      const copy = readFileSync(
        join(ROOT, 'lib', 'business-os', 'translations', `${language}.ts`),
        'utf8'
      );
      const line = copy.split('\n').find(l => l.includes("'insight.status.could_handle'"));
      expect(line).toBeDefined();
      expect(line).toContain('{who}');
    }
  });
});

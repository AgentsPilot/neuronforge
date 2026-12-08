/**
 * Every card answers one question before any other: handled, or mine?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE COMPLAINT, VERBATIM
 *
 * "I asked for each insight card to show which agent or chaser is taking care
 * of this. How do you expect the user to understand if the issue is being
 * handled or the user needs to take action?"
 *
 * Asked three times, and each time the answer was built further from where it
 * could be read. The hand-off rail (`coverageNode`) is correct and detailed,
 * and it renders as the VALUE OF THE RIGHT COLUMN inside the two-column
 * "if you do nothing / if I handle it" block, two thirds down the card and
 * typographically equal to its surroundings. Worse, it draws nothing at all
 * unless the chain has steps — which was most cards — so a card an agent was
 * actively working looked identical to one nobody was touching.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY SOURCE AND NOT A RENDER
 *
 * The failure is a SHAPE: the status is absent, or it is conditional on
 * something that is usually false, or the "nothing is handling this" branch
 * quietly disappears in a refactor. A render test proves one fixture draws;
 * only reading the source proves there is no state in which the card says
 * nothing. This module's own rule: assert on source when the failure is a
 * shape, on output when it is a value.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
const CARD = readFileSync(
  join(ROOT, 'components', 'business-os', 'insight', 'InsightAdvisorCard.tsx'),
  'utf8'
);

/**
 * The same file with comments blanked, for assertions about CODE.
 *
 * This guard's first draft failed on its own prose: it asserted the status
 * block does not mention `coverageNode`, and the block's comment explains at
 * length why the status line exists SEPARATELY from `coverageNode`. The
 * explanation tripped the check. Line structure is preserved so offsets stay
 * comparable. (The identical mistake was made once already in
 * `everyDetectorQueryIsScoped`, which matched a table name quoted in a
 * comment.)
 */
const CODE = CARD.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));

const LANGUAGES = ['en', 'he', 'es'] as const;
const STATUS_KEYS = [
  'insight.status.handled',
  'insight.status.split',
  'insight.status.yours',
];

describe('the status line exists and has all three states', () => {
  it('emits a key for handled, part-handled, and nobody', () => {
    for (const key of STATUS_KEYS) {
      expect(CARD).toContain(`'${key}'`);
    }
  });

  it('says so out loud when nothing is handling the finding', () => {
    /*
     * The branch that matters most and is the easiest to drop as "the empty
     * case". `gaps/coverage.ts`: an owner who is told nothing is the owner who
     * assumes the robot has it, and silence there is the worst outcome this
     * module can produce because nobody ever discovers it.
     */
    expect(CARD).toContain("t('insight.status.yours')");
    expect(CARD).toContain('Nothing is handling this. It needs you.');
  });

  it('has copy for every state in every language', () => {
    for (const language of LANGUAGES) {
      const copy = readFileSync(
        join(ROOT, 'lib', 'business-os', 'translations', `${language}.ts`),
        'utf8'
      );
      for (const key of STATUS_KEYS) {
        expect(copy).toContain(`'${key}'`);
      }
    }
  });

  it('names the agent rather than saying something generic', () => {
    /*
     * "Being handled" without a name is the claim-without-evidence the chain
     * rail was built to replace. The owner has several agents and needs to
     * know WHICH.
     */
    for (const language of LANGUAGES) {
      const copy = readFileSync(
        join(ROOT, 'lib', 'business-os', 'translations', `${language}.ts`),
        'utf8'
      );
      const handled = copy
        .split('\n')
        .find(line => line.includes("'insight.status.handled'"));
      expect(handled).toBeDefined();
      expect(handled).toContain('{who}');
    }
  });

  it('gives the split state both numbers, so half-done cannot read as done', () => {
    for (const language of LANGUAGES) {
      const copy = readFileSync(
        join(ROOT, 'lib', 'business-os', 'translations', `${language}.ts`),
        'utf8'
      );
      const split = copy.split('\n').find(line => line.includes("'insight.status.split'"));
      expect(split).toBeDefined();
      expect(split).toContain('{chased}');
      expect(split).toContain('{yours}');
    }
  });
});

describe('it is not hidden behind the conditions that hid the rail', () => {
  it('does not require a coverage chain to render', () => {
    /*
     * `coverageNode` is `chainSteps.length > 0 ? ... : null`. If the status
     * line is ever placed inside that ternary it inherits the same silence.
     */
    /* CODE, not CARD: the block's own comment names `coverageNode`. */
    const statusCode = CODE.slice(
      CARD.indexOf('IS THIS BEING HANDLED, OR IS IT MINE?'),
      CARD.indexOf('Description — AND NOT THE PROBLEM AGAIN')
    );

    expect(statusCode.trim().length).toBeGreaterThan(200);
    expect(statusCode).not.toContain('chainSteps.length');
    expect(statusCode).not.toContain('coverageNode');
  });

  it('renders between the title and the description', () => {
    /*
     * Position IS the fix here: buried below the fold it is the same unread
     * line it was before, however well worded.
     *
     * Compared against the TITLE and the DESCRIPTION only, because those three
     * are adjacent in one JSX block so source order really is render order.
     * The first draft also compared against `t('insight.projection.do_nothing')`
     * and failed — that string sits in an object literal built far earlier in
     * the file and rendered far later, so its offset says nothing about where
     * it appears on screen.
     */
    const title = CARD.indexOf('{displayTitle}');
    const status = CARD.indexOf('IS THIS BEING HANDLED, OR IS IT MINE?');
    const description = CARD.indexOf('Description — AND NOT THE PROBLEM AGAIN');

    expect(title).toBeGreaterThan(-1);
    expect(status).toBeGreaterThan(title);
    expect(status).toBeLessThan(description);
  });

  it('reads the server-written facts, not a second client-side guess', () => {
    /*
     * `handled_by` is written by the detection run from the same
     * `agentCoverage` read that DEMOTES a covered card. Deriving the badge
     * from anything else would let the badge and the card's rank disagree.
     */
    const statusCode = CODE.slice(
      CARD.indexOf('IS THIS BEING HANDLED, OR IS IT MINE?'),
      CARD.indexOf('Description — AND NOT THE PROBLEM AGAIN')
    );

    expect(statusCode).toContain('handedOff');
    expect(CARD).toContain("process_parameters?.handled_by");
  });
});

describe('a card that is being handled does not also say nobody is handling it', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE CONTRADICTION THE OWNER PHOTOGRAPHED
   *
   * Card 5 of 17, `conv_no_next_step`, showed all three of these at once:
   *
   *   אם לא תעשה כלום    9 אנשים לא מתקדמים
   *                      הדפוס הזה יימשך כל עוד לא יטופל
   *   מה שאני עושה בזה   קביעת הפגישה הבאה · מצא 4 · טיפל ב-1
   *                      הרצה הבאה: 15 בדצמ'
   *   ✓                  קביעת הפגישה הבאה כבר מטפל בזה
   *
   * "will continue until handled" beside that agent's next run time. Three
   * parts of one card, three independent notions of whether anything was
   * covering it: the banner wanted `offeredAgent && agentAlreadyWorking`, the
   * rail wanted `chainSteps`, and the left column had never been told either
   * existed.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it('derives coverage once, from both the pressed button and the server fact', () => {
    expect(CODE).toContain('const isBeingHandled = Boolean(');
    /* Since SA CR4-1 (Learning Loop Phase A slice 4) the pressed button counts
       only when the resolver does not say that agent cannot act, and the
       server names are filtered the same way. Still both sources, once. */
    expect(CODE).toContain('(agentAlreadyWorking && !agentIdleByResolver) ||');
    expect(CODE).toContain('handedOffAgents.length > 0');
    expect(CODE).toContain("const handedOffAgents = (handedOff?.agents ?? [])");
  });

  it('changes the left heading away from "if you do nothing" when it is handled', () => {
    /*
     * The heading is half the contradiction: "if you do nothing" is false when
     * something else is doing it, whatever the line underneath says.
     */
    expect(CODE).toContain("isBeingHandled");
    expect(CODE).toContain("'insight.projection.if_you_leave_it'");
  });

  it('never claims the pattern continues unhandled while an agent is on it', () => {
    /*
     * `projection.doNothing.details` is "this pattern will continue without
     * intervention", written server-side with no knowledge of the estate.
     * Coverage is the stronger fact, so it has to win the line.
     */
    expect(CODE).toContain("'insight.projection.agent_continues'");
    expect(CODE).toContain("'insight.projection.residue_is_yours'");
  });

  it('distinguishes "nothing is left over" from "we could not split it"', () => {
    /*
     * INV-1. A null residue means the server could not split this finding; it
     * is not a promise that nothing remains. Only a number greater than zero
     * may name a leftover.
     */
    expect(CODE).toContain('handoffResidue !== null && handoffResidue > 0');
  });

  it('has copy for all three in every language', () => {
    for (const language of LANGUAGES) {
      const copy = readFileSync(
        join(ROOT, 'lib', 'business-os', 'translations', `${language}.ts`),
        'utf8'
      );
      for (const key of [
        'insight.projection.if_you_leave_it',
        'insight.projection.agent_continues',
        'insight.projection.residue_is_yours',
      ]) {
        expect(copy).toContain(`'${key}'`);
      }
    }
  });
});

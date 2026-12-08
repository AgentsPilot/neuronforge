/**
 * The receptionist writes as the owner, guesses nobody's gender, and answers
 * "what do you offer" from the service list.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Seen live on 2026-12-08, Hebrew, the Gmail plan. A known client asked "I'd be
 * glad to know a bit more about your services". The agent:
 *
 *   1. escalated it, though the service list it reads in step 2 answers it;
 *   2. wrote its note and its holding reply in the feminine, to a male client
 *      ("הלקוחה שואלת", "את מבקשת") — a guess from nothing;
 *   3. wrote "the owner will get back to you", in the third person, in a reply
 *      that is sent from the owner's own mailbox.
 *
 * All three came from the prompt: the holding-reply section literally said
 * "and that the owner will come back to them", nothing said a general question
 * about the business's offer is answerable, and nothing said not to guess.
 *
 * Both variants, because they are one job on two mailboxes and they drift
 * (see `theReceptionistKeepsItsFourAnswers.guard.test.ts`).
 *
 * What is pinned here is the INSTRUCTION, not model behaviour: Jest cannot
 * call the model. A change that removes one of these sentences brings back the
 * card the owner saw.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as fs from 'fs';
import * as path from 'path';

type Step = Record<string, unknown>;

const VARIANTS = ['draftClientReplies', 'draftClientRepliesOutlook'] as const;
type Variant = (typeof VARIANTS)[number];

function load(name: Variant): Step[] {
  const parsed = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'agents', `${name}.steps.json`), 'utf-8')
  ) as Step[] | { steps: Step[] };
  return Array.isArray(parsed) ? parsed : (parsed.steps as Step[]);
}

/** Depth-first, through branches and the scatter, by step id. */
function find(steps: Step[], id: string): Step | undefined {
  for (const s of steps) {
    if (s.step_id === id || s.id === id) return s;
    for (const key of ['steps', 'else_steps'] as const) {
      const inner = s[key];
      if (Array.isArray(inner)) {
        const hit = find(inner as Step[], id);
        if (hit) return hit;
      }
    }
    const scatter = s.scatter as { steps?: Step[] } | undefined;
    if (scatter?.steps) {
      const hit = find(scatter.steps, id);
      if (hit) return hit;
    }
  }
  return undefined;
}

const promptOf = (variant: Variant, id: string): string =>
  String(find(load(variant), id)?.prompt ?? '');

describe.each(VARIANTS)('%s: the receptionist speaks as the owner', variant => {
  const decide = promptOf(variant, 'step8');
  const triage = promptOf(variant, 'step5b');

  it('has both prompts to check', () => {
    expect(decide.length).toBeGreaterThan(0);
    expect(triage.length).toBeGreaterThan(0);
  });

  it('never guesses the gender of the client or the owner', () => {
    expect(decide).toContain("NEVER GUESS ANYBODY'S GENDER");
    expect(decide).toContain('gender-neutral phrasing');
    /* Covers every text it writes, not just the draft. */
    expect(decide).toContain("('reason', 'body', 'suggested_reply')");
    /* Hebrew and Spanish named as the languages where it bites. */
    expect(decide).toContain('such as Hebrew or Spanish');
    /* The stranger triage writes a note too. */
    expect(triage).toContain("Never guess the sender's gender");
  });

  it('writes every reply in the first person as the owner', () => {
    expect(decide).toContain('Write in the FIRST PERSON, as the owner');
    expect(decide).toContain('IT IS THE OWNER SPEAKING');
    expect(decide).toContain('never about the owner\nin the third person');
    /* The sentence that produced "the owner will get back to you". */
    expect(decide).not.toContain('and that the owner will come back to them');
    expect(decide).not.toContain('Write as the business, first person');
  });

  it('answers a general question about what the business offers from the service list', () => {
    expect(decide).toContain('A GENERAL QUESTION ABOUT WHAT THE BUSINESS OFFERS IS ANSWERABLE');
    expect(decide).toContain("this is a 'draft', not 'needs_owner'");
    /* Names always; duration and price only where the list has them. */
    expect(decide).toContain('ONLY where the list itself gives one');
    /* And still invents nothing the list does not hold. */
    expect(decide).toContain('Never add a service, price, duration, opening hours or availability');
    /* With no list there is nothing to answer from. */
    expect(decide).toContain("If the service list above is empty there is nothing to answer from, so choose 'needs_owner'");
  });

  it('still forbids links and still only drafts', () => {
    expect(decide).toContain('5. No links, no URLs.');
    expect(decide).toContain('You never send anything yourself');
  });
});

describe('the two variants carry the same instructions', () => {
  it.each(['step8', 'step5b'])('%s prompt is identical on Gmail and Outlook', id => {
    expect(promptOf('draftClientRepliesOutlook', id)).toBe(promptOf('draftClientReplies', id));
  });
});

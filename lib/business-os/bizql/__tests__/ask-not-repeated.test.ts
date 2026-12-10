/**
 * It may ask again, but never the same question twice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Decided with the user: there is no cap on how many clarifications a turn-chain
 * may take, because the failure to prevent is REPETITION, not length. A chat
 * that asks three different questions and then gets the answer right is doing
 * its job; a chat that asks the same question twice has stopped working, and
 * that loop is what made the old clarification path unusable.
 *
 * When the only question left is one already asked, the turn stops and names the
 * page. In words, for now: a dead end the owner can act on with one more action
 * beats a confident wrong answer they can act on with none.
 *
 * THREE THINGS HERE WOULD EACH BREAK IT SILENTLY.
 *
 *   the key          keyed on the class, so a reworded question is the same
 *                    question
 *   the whitelist    `save()` rebuilds the context field by field, so a field
 *                    not named there is dropped on every save and the cap never
 *                    fires
 *   the exhausted    with these classes soft, the planner's fall-through would
 *   path             SHIP the plan it was holding — for a fan-out, a send
 *                    nobody authorised
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const upserted: Array<Record<string, unknown>> = [];

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: () => ({
      upsert: (row: Record<string, unknown>) => {
        upserted.push(row);
        return Promise.resolve({ error: null });
      },
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
      }),
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  },
}));

import { askKey, chooseAsk, type AskDescriptor } from '../planner/askDescriptor';
import { ConversationMemory, renderContextForPrompt } from '../memory/ConversationMemory';
import { describeAsk } from '../render/describeAsk';

const status: AskDescriptor = {
  askClass: 'ungrounded_filter_value',
  entity: 'invoices',
  field: 'status',
  problem: 'nothing in the request grounds this filter. steps[0]: eq "cancelled"',
};

const dueDate: AskDescriptor = {
  askClass: 'invented_date',
  entity: 'invoices',
  problem: 'a date was worked out rather than read. steps[0]:',
};

describe('choosing which question to ask', () => {
  it('asks a question that has not been asked', () => {
    const chosen = chooseAsk([status], []);

    expect(chosen?.descriptor).toBe(status);
    expect(chosen?.exhausted).toBe(false);
  });

  it('moves on to a different question rather than repeating one', () => {
    // No cap: a second, different question is exactly what decision 8 allows.
    const chosen = chooseAsk([status, dueDate], [askKey(status)]);

    expect(chosen?.descriptor).toBe(dueDate);
    expect(chosen?.exhausted).toBe(false);
  });

  it('stops when the only question left has already been asked', () => {
    const chosen = chooseAsk([status], [askKey(status)]);

    expect(chosen?.descriptor).toBe(status);
    expect(chosen?.exhausted).toBe(true);
  });

  it('treats a reworded question as the same question', () => {
    // The key is the class and the field, never the sentence: a question we
    // phrase differently on the second attempt is still the same question to the
    // person being asked it.
    const reworded: AskDescriptor = { ...status, problem: 'an entirely different wording' };

    expect(chooseAsk([reworded], [askKey(status)])?.exhausted).toBe(true);
  });

  it('returns nothing when there is nothing to ask about', () => {
    // The signature used to promise a descriptor and hand back `undefined` from
    // an empty array, so a caller that forgot to check would have crashed in the
    // renderer rather than failing to compile.
    expect(chooseAsk([], [])).toBeUndefined();
  });

  it('asks the question whose answer constrains the plan most, not the one that ran first', () => {
    /*
     * The order used to be whichever validator happened to run first — the
     * threshold check, then dates, then the value checks — so a write missing
     * both its recipients and its date asked about the date, whose answer is
     * useless until the recipients are known. `ASK_CLASSES` declares the order
     * and `chooseAsk` sorts by it.
     */
    const subject: AskDescriptor = {
      askClass: 'unidentified_subject',
      entity: 'contacts',
      problem: 'nobody said who to act on.',
    };

    expect(chooseAsk([dueDate, subject], [])?.descriptor).toBe(subject);
    expect(chooseAsk([dueDate, status], [])?.descriptor).toBe(status);
  });
});

describe('the dead end is a sentence, not a repeat', () => {
  it('names the page instead of asking again', () => {
    const asked = describeAsk({ descriptor: status, exhausted: false }, { language: 'en' });
    const dead = describeAsk({ descriptor: status, exhausted: true }, { language: 'en' });

    expect(dead.question).not.toBe(asked.question);
    expect(dead.question).toMatch(/page/i);
    expect(dead.options).toHaveLength(0);
    // No route, no URL, no component name. A real link is a later slice, and
    // only this sentence has to change for it.
    expect(dead.question).not.toMatch(/\/|business-os|http/);
  });
});

describe('what the context carries between turns', () => {
  beforeEach(() => {
    upserted.length = 0;
  });

  it('round-trips the asked keys through save()', async () => {
    await new ConversationMemory().save('11111111-1111-4111-8111-111111111111', {
      turns: [],
      asked: [askKey(status)],
    });

    const saved = upserted[0]?.context as { asked?: string[] } | undefined;

    // `save` rebuilds the object field by field. A field it does not name is
    // dropped here, silently, and the cap would never fire again.
    expect(saved?.asked).toEqual([askKey(status)]);
  });

  it('keeps the keys out of the prompt', () => {
    // The model is told the QUESTION, because that is what makes the owner's
    // reply an answer. The keys are ours, for the cap, and are not conversation.
    const rendered = renderContextForPrompt({
      turns: [],
      pendingQuestion: 'Which invoice status did you mean?',
      asked: [askKey(status)],
    });

    expect(rendered).toContain('Which invoice status did you mean?');
    expect(rendered).not.toContain('ungrounded_filter_value');
  });

  it('never stores the problem string as the question', () => {
    const rendered = describeAsk({ descriptor: status, exhausted: false }, { language: 'en' });

    expect(rendered.question).not.toContain('nothing in the request grounds');
    expect(rendered.question).not.toContain('steps[');
  });
});

describe('an exhausted ask may not ship the plan it was holding', () => {
  /*
   * A SOURCE-LEVEL GUARD, and deliberately so.
   *
   * The property is about control flow: the ask branch must RETURN before the
   * branch that accepts a plan with soft problems, because every ask class is
   * now soft and the fall-through would ship the very plan the ask exists to
   * withhold. For a fan-out that is a send to a group nobody named.
   *
   * Reaching it through `plan()` would mean mocking a provider, a config store,
   * two catalog reads and an embedding store, and the test would then be about
   * the mocks. The order of two returns in one function is what matters, and it
   * is readable directly.
   */
  const source = fs.readFileSync(
    path.join(process.cwd(), 'lib/business-os/bizql/planner/Planner.ts'),
    'utf8'
  );

  it('returns the ask before the branch that accepts a soft plan', () => {
    const askBranch = source.indexOf('if (askInstead.length > 0)');
    const askReturn = source.indexOf('return this.askInstead(', askBranch);
    const shipSoft = source.indexOf("logger.warn({ problems }, 'Accepting a plan with soft problems");

    expect(askBranch).toBeGreaterThan(0);
    expect(shipSoft).toBeGreaterThan(0);
    expect(askReturn).toBeGreaterThan(askBranch);
    expect(askReturn).toBeLessThan(shipSoft);
  });

  it('never ships the plan on a descriptor bug, which is what it used to do', () => {
    /*
     * The branch for "an askable problem with no descriptor" logged an error and
     * FELL THROUGH, and since these classes became soft the fall-through ships
     * the plan — so an invented date, a fabricated threshold or an unauthorised
     * fan-out would have reached the owner on a bug in our own code. It now
     * synthesises a descriptor and asks generically, which the renderer already
     * has a sentence for.
     */
    const askBranch = source.indexOf('if (askInstead.length > 0)');
    const shipSoft = source.indexOf("logger.warn({ problems }, 'Accepting a plan with soft problems");
    const branch = source.slice(askBranch, shipSoft);

    expect(branch).toContain('askClassFor(problem)');
    expect(branch).toContain('asking generically rather than shipping');
    expect(branch).toContain('return this.askInstead(');
  });

  it('asks at once for the classes no repair can answer, before the repair branch', () => {
    // A question that waits for two repairs it cannot use costs the owner ~5.3 s
    // of nothing, and latency is the declared ceiling.
    const unrepairable = source.indexOf('NO_REPAIR_ASK_CLASSES.has(descriptor.askClass)');
    const repairBranch = source.indexOf('if (attempt < 2)');

    expect(unrepairable).toBeGreaterThan(0);
    expect(repairBranch).toBeGreaterThan(0);
    expect(unrepairable).toBeLessThan(repairBranch);
  });

  it('returns no plan on any ask path', () => {
    const helper = source.indexOf('private askInstead(');
    const end = source.indexOf('private diagnostics(', helper);
    const body = source.slice(helper, end);

    // `plan` appears only as the suppressed steps, never as the returned plan.
    expect(body).toContain('suppressedSteps: args.plan.steps');
    expect(body).not.toMatch(/^\s*plan,$/m);
  });
});

/**
 * Voiding an invoice asks before it acts, and says what will happen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS PREVENTS, AND WHY IT IS A SOURCE GUARD.
 *
 * Before 2026-12-08 the drawer's action row was icon-only: seven unlabelled
 * circles whose only name was a `title` tooltip, which does not exist on a
 * touch screen. Among them, separated by a thin orange ring, sat the two
 * actions that cannot be undone. ONE TAP ON AN UNLABELLED ICON VOIDED A LIVE
 * INVOICE, with no confirmation anywhere in the path.
 *
 * The platform's owners are not technical. "The difference between downloading
 * a PDF and voiding an invoice is a glyph shape" is not a thing to ask of them.
 *
 * Approved design B puts a name on every control, separates the irreversible
 * ones under a heading, and makes the destructive one ask in place with its
 * consequence written above the button that causes it.
 *
 * It is a SOURCE guard because the failure is a shape, not a return value: a
 * later tidy-up that "simplifies" the two-press flow back to one, or drops the
 * labels to save a line of wrapping, would pass every behavioural test. The
 * thing being protected is that the press does NOT act.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';

const root = join(__dirname, '..', '..', '..');
const actions = stripComments(
  readFileSync(join(root, 'components/payments/MoneyEntryActions.tsx'), 'utf8')
);

describe('an irreversible money action asks first', () => {
  it('voiding and recording a payment both ask before they run', () => {
    // The press opens the question; it does not call the handler.
    expect(actions).toMatch(/CONFIRMS_HERE\s*=\s*new Set\(\[[^\]]*'void'[^\]]*\]\)/);
    expect(actions).toMatch(/CONFIRMS_HERE\s*=\s*new Set\(\[[^\]]*'markPaid'[^\]]*\]\)/);
    expect(actions).toMatch(/if \(CONFIRMS_HERE\.has\(item\.key\)\) \{/);
    expect(actions).toMatch(/setConfirming\(item\.key\);\s*\n\s*return;/);
  });

  it('asks HOW the money arrived, and sends that answer', () => {
    /*
     * The row used to post `bank_transfer` for every payment recorded by
     * hand, so the ledger said "bank transfer" about cash. The contact
     * drawer's modal, posting to the same route, had always asked — the two
     * surfaces answered one question differently and one of them guessed.
     *
     * The chips come from the SHARED list so the two cannot drift again.
     */
    expect(actions).toMatch(/MANUAL_METHODS/);
    expect(actions).toMatch(/from '@\/lib\/payments\/manualMethods'/);
    expect(actions).toMatch(/run\(item\.key, item\.action, asksMethod \? manualMethod : undefined\)/);
  });

  it('refunding does NOT confirm here', () => {
    /*
     * `onRefund` opens `RefundModal`, which is itself a four-question flow
     * ending in a read-back. A confirmation in front of it would be two
     * prompts for one decision, and the weaker one would come second.
     */
    expect(actions).not.toMatch(/CONFIRMS_HERE[^)]*'refund'/);
  });

  it('the confirming press calls the same handler, unchanged', () => {
    // The whole point: only the number of presses changed, never the call.
    expect(actions).toMatch(/run\(item\.key, item\.action\)/);
  });

  it('says what will happen, in the owner s own figures', () => {
    expect(actions).toMatch(/consequenceOf/);
    expect(actions).toMatch(/payments\.confirm\.void_named/);
    expect(actions).toMatch(/payments\.confirm\.void'/);
  });
});

describe('every control carries its name', () => {
  it('renders the label as visible text, not only as a tooltip', () => {
    /*
     * Asserted on the inline ROW builder specifically. An earlier version of
     * this test matched `<span className="truncate">{item.label}</span>`,
     * which the ⋯ menu also contains — so it would have gone on passing with
     * the drawer back to icons.
     */
    expect(actions).toMatch(/const optionRow = \(item: \(typeof items\)\[number\]\) => \{/);
    expect(actions).toMatch(/\{item\.label\}\s*\n?\s*<\/span>/);
  });

  it('explains each option in a line under its name', () => {
    /*
     * The point of naming an action "the client paid another way" is lost if
     * the owner must still work out what the system will do about it. This is
     * the difference between a guided step and a menu, and it is why the
     * platform's non-technical owners are the ones it is for.
     */
    expect(actions).toMatch(/const hintFor = /);
    expect(actions).toMatch(/payments\.hint\.paid_elsewhere/);
    expect(actions).toMatch(/payments\.hint\.not_collecting/);
    expect(actions).toMatch(/\{hint\}/);
  });

  it('keeps the other options behind one door while a next step is offered', () => {
    expect(actions).toMatch(/payments\.something_else/);
    expect(actions).toMatch(/setShowMore\(true\)/);
    // Opening reveals controls and performs nothing.
    expect(actions).not.toMatch(/setShowMore\(true\);\s*\n\s*run\(/);
  });

  it('keeps the irreversible ones in their own group, under a heading', () => {
    expect(actions).toMatch(/const irreversible = items\.filter\(item => item\.danger\)/);
    expect(actions).toMatch(/payments\.cannot_be_undone/);
  });

  it('leaves the menu mode alone', () => {
    // The wide money list has no room for labels; only the drawer changed.
    expect(actions).toMatch(/if \(inline\) \{/);
  });
});

describe('exactly one control is prominent, and a rule picks it', () => {
  it('picks the next step from an explicit list, never by inference', () => {
    /*
     * A guided step that confidently points at the wrong action is worse for
     * a non-technical owner than no guidance. So the rule is written out:
     * send or chase on anything unsettled, nothing otherwise. No model, no
     * scoring, no "most likely" anything.
     */
    expect(actions).toMatch(/item\.key === 'send' \|\| item\.key === 'resend'/);
  });

  it('gives a settled row no primary at all', () => {
    // Paid, refunded or cancelled: there is no next step, so nothing shouts.
    expect(actions).toMatch(/const primary = settled\s*\n?\s*\?\s*null/);
  });

  it('draws the rest quietly, so the primary is the only filled control', () => {
    expect(actions).toMatch(/const quiet = safe\.filter\(item => item !== primary\)/);
    expect(actions).toMatch(/background: 'var\(--v2-primary\)'/);
  });
});

describe('the state sentence claims only what the entry knows', () => {
  it('is built from the due date and the status, nothing else', () => {
    expect(actions).toMatch(/const daysLate =/);
    expect(actions).toMatch(/payments\.next\.late_many/);
  });

  it('has a separate phrasing for one and for two', () => {
    /*
     * Hebrew has a DUAL form: "לפני יומיים", never "לפני 2 ימים". The same
     * rule the insight cards' plural guard enforces, and the reason a count
     * may not simply be interpolated into a plural noun.
     */
    expect(actions).toMatch(/payments\.next\.late_one/);
    expect(actions).toMatch(/payments\.next\.late_two/);
  });

  it('never claims a reminder was sent', () => {
    /*
     * `MoneyEntry` carries no reminder count and no last-reminded date. A
     * sentence that says "you sent one reminder on 24 Nov" would be invented,
     * and an invented fact in a money sentence is worse than no sentence.
     * If this ever becomes real, it comes from the entry, not from a guess.
     */
    expect(actions).not.toMatch(/reminder_sent|remindersSent|lastReminded/);
  });

  it('says nothing at all once the money is settled', () => {
    expect(actions).toMatch(/if \(settled \|\| entry\.status === 'cancelled'\) return null;/);
  });
});

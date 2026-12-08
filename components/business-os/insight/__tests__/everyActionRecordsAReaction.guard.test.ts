/**
 * Every Needs-you action records the owner's reaction, through one path
 * (Learning Loop Phase A, slice 6, A1-R5, A1-R10; SA rulings SR-9, SR-13).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT HOLDS
 *
 *   1. Every `GapAction` in the one action map (`gaps/actions.ts`, SR-13) says
 *      what it records: `recorded` by a named route, or `opens_a_screen` with
 *      a reason. A new action without a mapping is a type error (the Record),
 *      and an entry without one fails here at run time.
 *   2. Every `recorded` spec (GapActions and the handlers outside
 *      `endpointFor`) names a route file that exists, validates the Needs-you
 *      field, and records through the shared path with that action's key.
 *   3. The card names the row on every press that reaches one of those routes
 *      (`reactionOf(` / `needsYouContext(`), and so do the two components that
 *      post for it (`MailReplyBox`, `ExtendQuoteDialog`). Without that the
 *      route records nothing, by design (SR-9).
 *   4. No component writes a reaction itself (A1-R10: the browser never does).
 *
 * Fixtures prove each check can fail.
 *
 * Source guard: reads files as TEXT, with comments blanked.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';
import {
  NEEDS_YOU_ACTIONS,
  NEEDS_YOU_HANDLER_REACTIONS,
  type NeedsYouReactionSpec,
} from '@/lib/business-os/gaps/actions';

const ROOT = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const exists = (file: string) => fs.existsSync(path.join(ROOT, file));

/** Comments blanked, so a file explaining reactions is not mistaken for one recording them. */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));
}

/** The "Not now" route records its reaction directly: the reaction IS its action. */
const DIRECT_WRITERS: Record<string, string> = {
  'app/api/business-os/gaps/hide/route.ts': 'the reaction is the whole action, so it is the one route that writes it itself',
};

/** Problems with one action's spec, given a way to read files. */
function problemsFor(
  key: string,
  spec: NeedsYouReactionSpec | undefined,
  readFile: (file: string) => string | null
): string[] {
  if (!spec) return [`${key}: no reaction mapping`];
  if (spec.kind === 'opens_a_screen') return spec.reason.trim().length > 10 ? [] : [`${key}: navigation with no reason`];

  const src = readFile(spec.route);
  if (src === null) return [`${key}: route ${spec.route} does not exist`];
  const body = code(src);
  const problems: string[] = [];

  if (spec.route in DIRECT_WRITERS) {
    if (!/\.recordReaction\(/.test(body)) problems.push(`${key}: ${spec.route} does not record`);
    if (!body.includes(`'${key}'`)) problems.push(`${key}: ${spec.route} never names '${key}'`);
    if (!/needsYouContextSchema/.test(body)) problems.push(`${key}: ${spec.route} does not validate the context`);
    return problems;
  }

  if (!/recordNeedsYouReaction\(/.test(body)) problems.push(`${key}: ${spec.route} never calls recordNeedsYouReaction`);
  if (!body.includes(`'${key}'`)) problems.push(`${key}: ${spec.route} never presses '${key}'`);
  if (!/needsYouFieldSchema|readNeedsYouContext/.test(body)) {
    problems.push(`${key}: ${spec.route} does not validate the Needs-you field (SR-9)`);
  }
  return problems;
}

const realRead = (file: string) => (exists(file) ? read(file) : null);

describe('every Needs-you action records a reaction (A1-R5)', () => {
  it('every GapAction has a reaction mapping, and every recorded one is recorded by its route', () => {
    const problems = Object.entries(NEEDS_YOU_ACTIONS).flatMap(([key, spec]) =>
      problemsFor(key, spec.reaction, realRead)
    );
    expect(problems).toEqual([]);
  });

  it('every handler outside endpointFor is recorded by its route', () => {
    const problems = Object.entries(NEEDS_YOU_HANDLER_REACTIONS).flatMap(([key, spec]) =>
      problemsFor(key, spec.reaction, realRead)
    );
    expect(problems).toEqual([]);
  });

  it('the navigations are the only unrecorded actions, and each says why', () => {
    const navigations = Object.entries(NEEDS_YOU_ACTIONS)
      .filter(([, spec]) => spec.reaction.kind === 'opens_a_screen')
      .map(([key]) => key)
      .sort();
    expect(navigations).toEqual(['bill_stage', 'mark_delivered', 'mark_meeting', 'send_invoice', 'write_quote']);
  });
});

describe('the press names its row (SR-9)', () => {
  const card = code(read('components/business-os/insight/NeedsYouCard.tsx'));

  /** Every `fetch(` in the card with the text up to the end of its options. */
  const fetches = [...card.matchAll(/fetch\(/g)].map(m => card.slice(m.index!, card.indexOf('});', m.index!) + 3));

  /** The one post that records nothing and decides nothing: it only drafts a message. */
  const WRITES_NOTHING = ['/api/business-os/refund-requests/decline-draft'];

  it('found the card presses', () => {
    expect(fetches.length).toBeGreaterThanOrEqual(10);
  });

  it('every card fetch to a reaction route carries the row (reactionOf or needsYouContext)', () => {
    const missing = fetches.filter(
      text => !WRITES_NOTHING.some(url => text.includes(url)) && !/reactionOf\(|needsYouContext\(/.test(text)
    );
    expect(missing).toEqual([]);
  });

  it('MailReplyBox, ExtendQuoteDialog and RefundModal forward the row they were given', () => {
    expect(code(read('components/business-os/insight/MailReplyBox.tsx'))).toMatch(/\.\.\.\(needsYou \? \{ needsYou \} : \{\}\)/);
    expect(code(read('components/business-os/insight/ExtendQuoteDialog.tsx'))).toMatch(/\.\.\.\(needsYou \? \{ needsYou \} : \{\}\)/);
    /* SA carry C6-1 (slice 7): a refund made through the dialog from Needs-you records a reaction. */
    expect(code(read('components/payments/RefundModal.tsx'))).toMatch(/\.\.\.\(needsYou \? \{ needsYou \} : \{\}\)/);
    expect(card).toMatch(/needsYou=\{refunding\.needsYou\}/);
    /* Every place the card opens the dialog hands it the row. */
    const openings = [...card.matchAll(/setRefunding\(\{/g)].map(m => card.slice(m.index!, card.indexOf('});', m.index!) + 3));
    expect(openings.length).toBeGreaterThanOrEqual(3);
    expect(openings.filter(text => !text.includes('needsYou: reactionOf(gap, item).needsYou'))).toEqual([]);
    expect((card.match(/needsYou=\{/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it('"Not now" is offered on every row card and posts to the hide route', () => {
    expect(card).toMatch(/t\('needsYou\.notNow'\)/);
    expect(card).toMatch(/onCommit: \(\) => void notNow\(gap, item\)/);
    expect(card).toContain("fetch('/api/business-os/gaps/hide'");
  });

  it('the held card (slice 7) names its row on every press, and posts only to the held-sends route', () => {
    const held = code(read('components/business-os/insight/HeldSendCard.tsx'));
    const posts = [...held.matchAll(/fetch\(/g)].map(m => held.slice(m.index!, held.indexOf('});', m.index!) + 3));
    expect(posts.length).toBe(1);
    expect(posts[0]).toContain('/api/business-os/held-sends/');
    expect(posts[0]).toMatch(/needsYouContext\('held_for_approval'/);
    /* The host hands held rows to it, before any other control is built. */
    expect(card).toMatch(/if \(gap\.id === 'held_for_approval' && item\.held\) \{\s*return \(\s*<HeldSendCard/);
  });

  it('no component writes a reaction itself (A1-R10)', () => {
    for (const file of [
      'components/business-os/insight/NeedsYouCard.tsx',
      'components/business-os/insight/MailReplyBox.tsx',
      'components/business-os/insight/ExtendQuoteDialog.tsx',
      'components/business-os/insight/HeldSendCard.tsx',
      'components/payments/RefundModal.tsx',
    ]) {
      const src = code(read(file));
      expect([file, /OwnerReactionRepository|recordReaction|recordNeedsYouReaction/.test(src)]).toEqual([file, false]);
    }
  });
});

describe('the guard can fail (fixtures)', () => {
  const route = 'app/api/fixture/route.ts';

  it('an action with no mapping', () => {
    expect(problemsFor('new_action', undefined, () => '')).toEqual(['new_action: no reaction mapping']);
  });

  it('a route that does the work and records nothing', () => {
    const spec: NeedsYouReactionSpec = { kind: 'recorded', reaction: 'approved', route };
    const src = `const schema = z.object({ ...needsYouFieldSchema }); await doTheWork();`;
    expect(problemsFor('mark_paid', spec, () => src)).toEqual([
      `mark_paid: ${route} never calls recordNeedsYouReaction`,
      `mark_paid: ${route} never presses 'mark_paid'`,
    ]);
  });

  it('a route that records without validating the Needs-you field', () => {
    const spec: NeedsYouReactionSpec = { kind: 'recorded', reaction: 'approved', route };
    const src = `await recordNeedsYouReaction({ pressed: 'mark_paid', context: body.needsYou });`;
    expect(problemsFor('mark_paid', spec, () => src)).toEqual([
      `mark_paid: ${route} does not validate the Needs-you field (SR-9)`,
    ]);
  });

  it('a call that only appears in a comment does not count', () => {
    const spec: NeedsYouReactionSpec = { kind: 'recorded', reaction: 'approved', route };
    const src = `/* recordNeedsYouReaction({ pressed: 'mark_paid' }) */ const x = readNeedsYouContext(body);`;
    expect(problemsFor('mark_paid', spec, () => src)).toContain(`mark_paid: ${route} never calls recordNeedsYouReaction`);
  });

  it('a mapped route that does not exist', () => {
    const spec: NeedsYouReactionSpec = { kind: 'recorded', reaction: 'approved', route };
    expect(problemsFor('mark_paid', spec, () => null)).toEqual([`mark_paid: route ${route} does not exist`]);
  });
});

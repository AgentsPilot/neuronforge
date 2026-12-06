/**
 * Two words an owner told us never to use about their business.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BOTH WERE REPORTED BY THE OWNER OF THE REPORTING ACCOUNT, READING THEIR OWN
 * DASHBOARD.
 *
 *   "צנרת"   the literal translation of "pipeline", and it means PLUMBING.
 *            They read "6 אנשי קשר תקועים בצנרת" on their own card. The word
 *            for a sales pipeline in Hebrew business usage is "פייפליין".
 *
 *   לקוח/ליד  one card said "הלקוחות הפוטנציאליים האלה" and then "להציל את
 *            הלידים האלה" IN THE SAME SENTENCE: two different words for the
 *            same person, so the reader cannot tell whether we mean somebody
 *            who has bought or somebody who has not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A SOURCE GUARD AND NOT A RENDER TEST
 *
 * The first fix of "צנרת" changed the LLM prompt and one fallback string, and
 * left FOUR more hardcoded strings in `InsightRepository` plus two in the CRM
 * dictionary. The prompt rule only governs what the model writes; the fallback
 * strings run when the LLM area is disabled, which INV-4 names as the worst
 * moment for a copy defect because it is exactly when the owner can least
 * shrug it off. Only a scan of the source finds all of them.
 *
 * Asserting on source is also this module's own rule: the failure is a SHAPE
 * (the word exists in owner-facing copy at all), not a value.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');

/** The plumbing word. Never correct in owner-facing copy. */
const PLUMBING = 'צנרת'; // צנרת

/**
 * Lines that are allowed to contain it: the prompt rule that FORBIDS it, and
 * the comments recording why. A guard that cannot name its exceptions becomes
 * a guard somebody widens until it passes, so each is matched on the reason it
 * is there rather than on a file path.
 */
function isExplanatory(line: string): boolean {
  return (
    line.includes('NEVER') ||
    line.includes('plumbing') ||
    line.includes('owner who reported') ||
    /^\s*\*/.test(line) ||
    /^\s*\/\//.test(line)
  );
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === '.git') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const SCANNED = [
  join(ROOT, 'lib', 'business-os'),
  join(ROOT, 'components', 'business-os'),
].flatMap(dir => sourceFiles(dir));

describe('the plumbing word reaches no owner', () => {
  it('appears in no owner-facing string anywhere in Business OS', () => {
    const offenders: string[] = [];

    for (const file of SCANNED) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!line.includes(PLUMBING)) return;
        if (isExplanatory(line)) return;
        offenders.push(`${file.replace(ROOT + '/', '')}:${i + 1}`);
      });
    }

    /*
     * Six live offenders when this was written: four template strings in
     * `InsightRepository` (two detector summaries and two correlated-pattern
     * lines) and two in the Hebrew CRM dictionary.
     */
    expect(offenders).toEqual([]);
  });

  it('scanned a meaningful number of files, so a passing run means something', () => {
    /*
     * The failure mode of every source guard: the walk breaks, nothing is
     * read, and the assertion above passes vacuously. R9 in the plan — "a
     * verification that cannot fail" has already happened twice here.
     */
    expect(SCANNED.length).toBeGreaterThan(200);
  });
});

describe('one word per person, per card', () => {
  const HE = readFileSync(join(ROOT, 'lib', 'business-os', 'translations', 'he.ts'), 'utf8');
  const EN = readFileSync(join(ROOT, 'lib', 'business-os', 'translations', 'en.ts'), 'utf8');
  const ES = readFileSync(join(ROOT, 'lib', 'business-os', 'translations', 'es.ts'), 'utf8');

  it('never calls the same person a client and a lead in one Hebrew string', () => {
    const CLIENT = 'לקוח'; // לקוח
    const LEAD = 'ליד'; // ליד

    const both = HE.split('\n').filter(
      line => line.includes(CLIENT) && line.includes(LEAD) && line.includes("'insight.")
    );

    expect(both).toEqual([]);
  });

  it('never calls the same person a client and a lead in one English string', () => {
    const both = EN.split('\n').filter(
      line =>
        /'insight\./.test(line) &&
        /\bclients?\b/i.test(line) &&
        /\bleads?\b/i.test(line)
    );

    expect(both).toEqual([]);
  });

  it('never calls the same person a client and a prospect in one Spanish string', () => {
    const both = ES.split('\n').filter(
      line =>
        /'insight\./.test(line) &&
        /\bclientes?\b/i.test(line) &&
        /\bprospectos?\b/i.test(line)
    );

    expect(both).toEqual([]);
  });

  it('tells the narrator the rule, from the one place every prompt reads', () => {
    /*
     * The dictionary is only half of it: `crm_cold_leads` and
     * `conv_pipeline_stuck` have no copy of their own, so their wording comes
     * from the model and only the prompt can govern it.
     *
     * AND IT HAS TO BE THE SHARED PLACE. `InsightRepository` holds THREE
     * prompt blocks. Both rules were first added to the correlated-insight
     * prompt alone, so a forced re-narration fixed the correlated card's
     * "צנרת" and left five per-card titles still saying "לקוחות" about people
     * who have never bought anything. `buildTerminologyInstruction` is
     * interpolated into every narration prompt, so that is where a vocabulary
     * rule belongs — this assertion exists to stop the next one being written
     * into a single prompt again.
     */
    const shared = readFileSync(
      join(ROOT, 'lib', 'business-os', 'insight', 'vertical-config.ts'),
      'utf8'
    );

    expect(shared).toContain('has not bought yet is a');
    expect(shared).toContain('lead, not a client');
    expect(shared).toContain('פייפליין'); // פייפליין

    /*
     * Unconditional. The function used to return '' when the vertical had no
     * `terminologyMap`, which is most of them, so a rule after that early
     * return reached nobody.
     */
    expect(shared).not.toMatch(/terminologyMap\)\.length === 0\s*\)\s*\{\s*return '';/);
  });
});

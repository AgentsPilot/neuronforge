/**
 * The weekly verdict does not hand back work an agent is already doing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO SURFACES, ONE FINDING, OPPOSITE INSTRUCTIONS
 *
 * The owner asked whether the Weekly Verdict duplicates My Advisor. It did,
 * and the duplication contradicted itself. Measured on the reporting account:
 *
 *   Weekly Verdict  priority 1: "שלח הודעה ל-6 לקוחות תקועים בשלב הנוכחי",
 *                   insight_id cf8ef249
 *   My Advisor      that same insight, conv_pipeline_stuck, shown as
 *                   "מטופל על ידי קביעת הפגישה הבאה"
 *
 * One told the owner a robot had it; the other told them to do it by hand. The
 * advisor card learned the coverage rule; the verdict picks its priorities from
 * severity alone and never did.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY FILTERED RATHER THAN VERIFIED
 *
 * `verifyPriorities` is the gate between the model and the owner and it checks
 * ARITHMETIC — that a figure belongs to the insight it cites. "Send a message
 * to six people" is arithmetically perfect and still wrong when six people are
 * already being messaged. A covered finding has to be kept out of the prompt,
 * not caught on the way back.
 *
 * Source, not output: the failure is a shape, and the output depends on a
 * model.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..', '..');
const REPO = readFileSync(
  join(ROOT, 'lib', 'business-os', 'insight', 'repository', 'InsightRepository.ts'),
  'utf8'
);

/** Comments blanked, so assertions are about code and not about this prose. */
const CODE = REPO.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(
  /\/\/[^\n]*/g,
  m => ' '.repeat(m.length)
);

describe('weekly priorities respect the hand-off', () => {
  it('drops a candidate an agent already handles', () => {
    const block = CODE.slice(
      CODE.indexOf('const criticalInsights'),
      CODE.indexOf('const priorityFacts')
    );

    expect(block).toContain("'handled_by'");
    expect(block).toMatch(/return !covered/);
  });

  it('filters BEFORE the facts are built, not after the model answers', () => {
    /*
     * A covered finding that reaches the prompt is a sentence already written
     * and paid for, and the only gate behind it checks figures.
     */
    const selection = CODE.indexOf('const criticalInsights');
    const facts = CODE.indexOf('const priorityFacts');
    const verify = CODE.indexOf('verifyPriorities({');

    expect(selection).toBeLessThan(facts);
    expect(facts).toBeLessThan(verify);
  });

  it('reads the same field the advisor card reads', () => {
    /*
     * `process_parameters.handled_by` is written by the detection run from
     * `agentCoverage` — the same read that demotes a covered card. Deriving
     * coverage differently here is how two surfaces start disagreeing again.
     */
    expect(CODE).toContain("process_parameters ?? {})['handled_by']");
  });

  it('withholds the ACTION, not the finding', () => {
    /*
     * The verdict may still say the pipeline is stuck. What it may not do is
     * hand the owner a job that is already running, so only the priority list
     * is filtered — the narrative inputs are untouched.
     */
    const block = CODE.slice(
      CODE.indexOf('const criticalInsights'),
      CODE.indexOf('const priorityFacts')
    );

    expect(block).not.toMatch(/allInsights\s*=/);
  });
});

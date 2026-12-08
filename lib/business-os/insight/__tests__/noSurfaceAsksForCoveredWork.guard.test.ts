/**
 * No surface asks the owner to do work an agent is already doing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME DEFECT, FOUND FOUR TIMES IN ONE DAY
 *
 * The rule is one line and the platform already had it written down: never
 * tell the owner to do work the coverage face reports as covered. Four
 * surfaces broke it independently, each reading the same data through a
 * different door:
 *
 *   advisor card      fixed earlier — reads `process_parameters.handled_by`
 *   weekly verdict    proposed "message 6 stuck clients" for a finding an
 *                     installed agent was handling, citing its insight id
 *   daily briefing    called `findGaps` without `hideWhatAgentsHandle` and
 *                     imports neither coverage module
 *   My Day feed       same `insights` rows, and `PendingInsightEntry` has no
 *                     coverage field at all
 *
 * And underneath all of it, `hideWhatAgentsHandle` was nearly inert: of
 * fourteen gap definitions, exactly one declared the `coverage` parameter that
 * `findGaps` paid to compute.
 *
 * A rule that four independent surfaces can break is not a rule, it is a
 * convention. This is the test that makes it a rule.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SOURCE, NOT OUTPUT
 *
 * The failure is a shape: a surface that never consults coverage cannot be
 * caught by inspecting one account's output, because on an account with no
 * agents installed every surface looks correct.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');

/** Comments blanked so assertions are about code, not about this prose. */
function code(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));
}

describe('every owner-facing surface consults coverage', () => {
  it('the weekly verdict drops a covered finding before proposing it', () => {
    const repo = code('lib/business-os/insight/repository/InsightRepository.ts');
    const block = repo.slice(
      repo.indexOf('const criticalInsights'),
      repo.indexOf('const priorityFacts')
    );

    expect(block).toContain("'handled_by'");
  });

  it('the daily briefing asks for covered work to be hidden', () => {
    expect(code('lib/business-os/briefing/BriefingFactsService.ts')).toContain(
      'hideWhatAgentsHandle: true'
    );
  });

  it('the My Day feed does not offer covered work as pending', () => {
    expect(code('lib/business-os/insight/reporting/AutonomousWorkFeed.ts')).toContain(
      "'handled_by'"
    );
  });

  it('the advisor card reads the same field', () => {
    expect(code('components/business-os/insight/InsightAdvisorCard.tsx')).toContain(
      'process_parameters?.handled_by'
    );
  });
});

describe('the gap registry applies coverage for every gap, not one', () => {
  const findGaps = code('lib/business-os/gaps/findGaps.ts');

  it('decides centrally rather than per definition', () => {
    /*
     * Thirteen of fourteen definitions had silently opted out by not declaring
     * the parameter. The rule cannot depend on each one remembering.
     * (Since Learning Loop Phase A slice 4 it asks the resolver's agent half,
     * keyed on the same declared `coversGap`.)
     */
    expect(findGaps).toContain('agentHandlingGap(definition.id');
  });

  it('still defers to a definition that reasons about coverage itself', () => {
    /* `invoice_unpaid` annotates rather than drops, which is the better answer. */
    expect(findGaps).toContain('definition.find.length >= 3');
  });
});

describe('the one caller that must NOT hide covered work', () => {
  it('the automation sweep still sees everything', () => {
    /*
     * `LeadResponseDispatchService` builds the agent's own queue from
     * `findGaps`. Hiding work from the thing that does the work would starve
     * the agent of the very items it is credited with covering — the hiding
     * would make itself true.
     */
    const sweep = code('lib/services/LeadResponseDispatchService.ts');

    expect(sweep).toContain('findGaps(');
    expect(sweep).not.toContain('hideWhatAgentsHandle');
  });
});

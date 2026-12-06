/**
 * The morning email and the dashboard card describe one business, once.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS WRONG, AND WHAT THE FIX WAS NOT
 *
 * Six gap kinds are read by BOTH surfaces — `enquiry_unanswered`,
 * `client_reply_waiting`, `booking_refunded`, `quote_unwritten`/`quote_unsent`,
 * `quote_awaiting_client`, `stage_awaiting_completion` — so one item was
 * phrased twice: once as model prose in the briefing, once as a templated row
 * on the Needs-You card. And they could disagree, because the briefing called
 * `findGaps` with no coverage filter while the card passed
 * `hideWhatAgentsHandle: true`. An owner was told to chase work an agent was
 * already chasing.
 *
 * ⚠️ THE PLANNED FIX WAS TO STOP THE BRIEFING MENTIONING THEM, AND THAT WOULD
 * HAVE BEEN WORSE. All six of the briefing's outlook gap reads are in that
 * overlap, so filtering them out empties the outlook — and `isQuiet`, which
 * decides whether the morning EMAIL goes out at all, would then flip to quiet
 * on a day two people wrote in. `BriefingFacts.isQuiet` names that exact
 * failure as the thing the whole feature exists to prevent: "a silent day when
 * two clients wrote in is the business losing both."
 *
 * The briefing reaches someone who is NOT looking at the dashboard. Saying the
 * same true thing on both surfaces is not the defect; disagreeing about it was.
 *
 * So: both read one filter, and this pins that. Measured live on 2026-12-05 —
 * all six agree, `stage_awaiting_completion` at 2 on each.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');

/** Comments blanked, so assertions are about code and not about prose. */
function code(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));
}

const BRIEFING = code('lib/business-os/briefing/BriefingFactsService.ts');
const PRESENTER = code('lib/business-os/gaps/needsYouPresenter.ts');

/** The gaps the briefing narrates, each via its own `fromGaps` read. */
const SHARED_GAPS = [
  'enquiry_unanswered',
  'client_reply_waiting',
  'booking_refunded',
  'quote_unwritten',
  'quote_unsent',
  'quote_awaiting_client',
  'stage_awaiting_completion',
];

describe('the overlap is real, which is why the filter must match', () => {
  it.each(SHARED_GAPS)('%s is read by the briefing and presented by the card', gap => {
    expect(BRIEFING).toContain(`'${gap}'`);
    expect(PRESENTER).toContain(`case '${gap}'`);
  });
});

describe('both surfaces apply the same coverage filter', () => {
  it('the briefing hides what an agent handles', () => {
    /*
     * This was the disagreement. The card passed it; the briefing passed
     * nothing and imported neither coverage module, so the morning email asked
     * the owner to chase invoices her own chaser was chasing.
     */
    expect(BRIEFING).toContain('hideWhatAgentsHandle: true');
  });

  it('and the card still does, through the route that feeds it', () => {
    /*
     * The flag lives in the ROUTE, not the component: `NeedsYouCard` fetches
     * `/api/business-os/gaps` and renders what comes back. Asserting on the
     * component would pass on its comment and fail on its code.
     */
    const route = code('app/api/business-os/gaps/route.ts');

    expect(route).toContain('hideWhatAgentsHandle: true');
  });
});

describe('the briefing is NOT emptied of what the card shows', () => {
  it('still reads every shared gap', () => {
    /*
     * The planned fix, deliberately not taken. Filtering these out would leave
     * the outlook with nothing — all six of its gap reads are in the overlap.
     */
    for (const gap of SHARED_GAPS) {
      expect({ gap, read: BRIEFING.includes(`'${gap}'`) }).toEqual({ gap, read: true });
    }
  });

  it('does not consult the card when deciding what to narrate', () => {
    /*
     * A briefing that checked what the dashboard was showing would couple a
     * daily email to a live surface, and would go quiet on exactly the days it
     * matters. It reads `findGaps` and nothing about the card.
     */
    expect(BRIEFING).not.toContain('needsYouPresenter');
    expect(BRIEFING).not.toContain('presentGap');
  });

  it('counts new leads and a dead connection when deciding to stay quiet', () => {
    /*
     * The two exceptions `isQuiet` argues for by asymmetric cost: one more
     * email on a day somebody wrote in is an annoyance, while a silent day
     * with the lead channel dead is the business losing clients and never
     * being told. They live in `isQuietDay` inside the facts service.
     */
    const quiet = BRIEFING.slice(
      BRIEFING.indexOf('function isQuietDay'),
      BRIEFING.indexOf('function isQuietDay') + 2500
    );

    expect(quiet).toMatch(/newLeads/);
    expect(quiet).toMatch(/connections|broken/);
  });
});

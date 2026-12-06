/**
 * What does the advisor actually SEE about a business?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Sibling to `insight-dry-run.ts`, and the same argument for existing: that
 * script prints what each detector would SAY, and every insight bug ever found
 * in this module was found by a person reading output, never by a test. This one
 * prints the layer underneath — the business state, what the owner's agents are
 * covering, and the hand-off split that decides which items are really theirs.
 *
 * It runs exactly what `app/api/cron/insight-detect` now runs, in the same
 * order, so a difference between this output and the dashboard is a bug in one
 * of them rather than a difference of opinion.
 *
 * READ-ONLY, and now actually so.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS HEADER HAS BEEN WRONG IN BOTH DIRECTIONS. THE HISTORY IS THE POINT.
 *
 * It first said "READ-ONLY. It writes nothing". That was false:
 * `buildBusinessState` reached `installedAutomations`, which installs the
 * essential agents before its read, and a run of this script created a real
 * `assess_refund_requests` agent on a live account on 2026-12-04.
 *
 * The header was then corrected to warn that the script writes. That was true
 * for a few hours and is now false again: `buildBusinessState` passes
 * `ensureEssentials: false`, because assembling state must not write. The
 * agents list and the refund flow still install, which is where a person is
 * actually looking at a list.
 *
 * So the claim is true a third time, and the reason it kept moving is worth
 * keeping: a read-only claim is about every function in the call tree, not
 * about the lines in front of you.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   npx tsx --env-file=.env.local scripts/insight-state-check.ts <userId>
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { createClient } from '@supabase/supabase-js';
import { DetectorEngine } from '@/lib/business-os/insight/detectors/DetectorEngine';
import { agentCoverage } from '@/lib/business-os/gaps/coverage';
import { buildBusinessState } from '@/lib/business-os/insight/state/buildBusinessState';
import { coverageBandsFor } from '@/lib/business-os/insight/coverage/coverageBands';
import {
  coveredDetectorIds,
  coveredToDayForDetector,
} from '@/lib/business-os/insight/coverage/coveredDetectors';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const USER = process.argv[2];

const money = (lines: Array<{ currency: string; amount: number; items: number }>) =>
  lines.length === 0 ? '—' : lines.map(l => `${l.currency} ${l.amount.toLocaleString()}`).join(' + ');

(async () => {
  const engine = new DetectorEngine(supabase);
  const detections = await engine.runForUser(USER);
  const coverage = await agentCoverage(USER);
  const state = await buildBusinessState(supabase, USER, new Date());

  console.log('\n══════════ BUSINESS STATE ══════════');
  for (const key of ['work', 'money', 'automation', 'health'] as const) {
    const face = state[key];
    console.log(`  ${key.padEnd(11)} ${face.read.state}${face.read.reason ? `  (${face.read.reason})` : ''}`);
  }
  console.log(`  gaps open        ${state.work.gaps.length} (${state.work.ownerBlocked.length} need the owner)`);
  console.log(`  money            ${money(state.money.byCurrency.map(c => ({ currency: c.currency, amount: c.outstanding, items: c.invoices })))} across ${state.money.outstanding.length} invoices`);
  console.log(`  agents covering  ${[...coverage.entries()].map(([g, d]) => `${g} to day ${d}`).join(', ') || 'nothing'}`);
  console.log(`  agents stopped   ${state.automation.stopped.length}`);
  console.log(`  permissions on   ${[...state.automation.operationalEnabled].join(', ') || 'none'}`);

  const covered = coveredDetectorIds(detections.map(d => d.detectorId), coverage);
  console.log(`\n══════════ RANKING ══════════`);
  console.log(`  detections                 ${detections.length}`);
  console.log(`  an agent already handles   ${covered.size ? [...covered].join(', ') : 'none'}`);

  console.log('\n══════════ THE HAND-OFF ══════════');
  let printed = 0;
  for (const d of detections) {
    if (d.affectedEntityType !== 'invoice') continue;
    const bands = coverageBandsFor(
      d.affectedEntityIds,
      state.money.outstanding,
      coveredToDayForDetector(d.detectorId, coverage)
    );
    if (!bands) {
      console.log(`  ${d.detectorId.padEnd(26)} no bands (its invoices are not in the snapshot)`);
      continue;
    }
    printed++;
    /*
     * `affectedCount` and the band totals are NOT always the same unit, and
     * printing them side by side without saying so invites a false alarm.
     * `cash_revenue_at_risk` deliberately counts PEOPLE to chase — "one client
     * with three unpaid instalments is one call" — while its entity ids are the
     * invoices the chase can act on. So the count is labelled, not compared.
     */
    console.log(`\n  ${d.detectorId}`);
    console.log(`     detection count     ${d.affectedCount} (${d.affectedEntityType ?? 'unknown'}-level, may differ in unit from the ids)`);
    console.log(`     invoices in split   ${bands.needs_you.count + bands.being_chased.count}`);
    console.log(`     chaser window       ${bands.covered_to_day === null ? 'nothing covers this' : `to day ${bands.covered_to_day}`}`);
    console.log(`     NEEDS YOU           ${bands.needs_you.count}  ${money(bands.needs_you.by_currency)}`);
    console.log(`     being chased        ${bands.being_chased.count}  ${money(bands.being_chased.by_currency)}`);
    console.log(`     past the agent      ${bands.past_the_agent}`);
  }
  if (printed === 0) console.log('  (no invoice-subject detection produced bands)');
  console.log('');
})().catch(e => { console.error(e); process.exit(1); });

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
 * It creates no insight, sends nothing, and changes no insight row.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ⚠️ IT IS NOT READ-ONLY, AND THIS HEADER USED TO SAY IT WAS.
 *
 * `buildBusinessState` reads the automation face through
 * `installedAutomations`, which calls `ensureEssentialAutomations` BEFORE its
 * read, on purpose, so that an owner seeing the list for the first time sees
 * the essential agents in it. That installs any essential automation the
 * business can use and does not yet have.
 *
 * So running this against `.env.local` — the LIVE database — can create a real
 * agent on a real account. It did: `assess_refund_requests` ("Refund requests")
 * was installed on 2026-12-06 by a run of this script that was started on the
 * strength of the sentence this one replaces.
 *
 * It is the same write the insight-detect cron and every dashboard render
 * perform, so the agent was due and nothing was undone — the install is
 * idempotent, it respects a pause, and it refuses a business that cannot use
 * the automation. The defect was the CLAIM, which is the kind somebody acts on.
 *
 * Before running this, know that it may install an essential agent. If that is
 * not acceptable, read the state from the dashboard instead.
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
  /*
   * Said out loud, because the header is not what somebody reads at 4am.
   * `buildBusinessState` installs any essential agent this business can use
   * and does not have — see the header for why that is deliberate product
   * behaviour and still a surprise here.
   */
  console.log(
    '\n\u26a0  NOT READ-ONLY: building the state may INSTALL an essential agent on this account.'
  );
  console.log('   Same write the detect cron and every dashboard render perform.\n');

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

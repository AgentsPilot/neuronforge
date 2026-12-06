/**
 * Why was each detector silent for one business?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * READ-ONLY. It evaluates detectors and prints; it writes nothing.
 *
 * `insight:dry-run` answers "what would the detectors SAY", and it bypasses
 * cooldowns to do it — which is the right choice for that question and makes it
 * useless for this one. When a card on a live dashboard is not moving, the
 * question is the opposite: what stopped this detector TODAY, with every gate
 * in force?
 *
 * `DetectorEngine.getLastSilences()` has recorded exactly that since D6 — dark
 * vector, cooldown, threw, no detection — and nothing surfaced it, so the
 * instrument had no dial. This is the dial.
 *
 * It found its first real answer immediately: two money cards on the reporting
 * account had `detected_at` four days old while every other card had been
 * re-detected minutes earlier, so they could never gain the coverage split the
 * run attaches.
 *
 *   npx tsx --env-file=.env.local scripts/insight-why-silent.ts <userId>
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createClient } from '@supabase/supabase-js';
import { DetectorEngine } from '../lib/business-os/insight/detectors/DetectorEngine';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const USER = process.argv[2];

if (!USER) {
  console.error('Usage: insight-why-silent.ts <userId>');
  process.exit(1);
}

async function main() {
  const engine = new DetectorEngine(supabase);
  const detections = await engine.runForUser(USER);

  console.log(
    `\ndetections ${detections.length}   evaluated ${engine.getLastEvaluatedCount()}\n`
  );

  console.log('FIRED');
  for (const d of detections) {
    console.log(`   ${d.detectorId.padEnd(32)} n=${d.affectedCount}`);
  }

  /*
   * `getLastSilences()` returns an ARRAY of `{ detectorId, reason }`, not a
   * Map. Worth stating, because destructuring it as entries fails at runtime
   * with ".for is not iterable" rather than at compile time.
   */
  const silences = engine.getLastSilences();
  if (!silences || silences.length === 0) return;

  const byReason = new Map<string, string[]>();
  for (const { detectorId, reason } of silences) {
    const list = byReason.get(reason) ?? [];
    list.push(detectorId);
    byReason.set(reason, list);
  }

  console.log('\nSILENT, BY REASON');
  for (const [reason, ids] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`   ${reason}  (${ids.length})`);
    for (const id of ids.sort()) console.log(`      ${id}`);
  }

  await coverageDiagnosis(detections);
}

/** Would the detection cron attach a coverage split to this finding, and if not, why? */
async function coverageDiagnosis(detections: Awaited<ReturnType<DetectorEngine['runForUser']>>) {
  const { buildBusinessState } = await import('../lib/business-os/insight/state/buildBusinessState');
  const { agentCoverage } = await import('../lib/business-os/gaps/coverage');
  const { coveredToDayForDetector } = await import('../lib/business-os/insight/coverage/coveredDetectors');
  const { coverageBandsFor } = await import('../lib/business-os/insight/coverage/coverageBands');

  const state = await buildBusinessState(supabase, USER, new Date());
  const coverage = await agentCoverage(USER);

  console.log('\nCOVERAGE SPLIT — the same call the detection cron makes');
  console.log(`   money face: ${state.money.read.state}   outstanding rows: ${state.money.outstanding.length}`);

  for (const d of detections) {
    if (d.affectedEntityType !== 'invoice') {
      console.log(`   ${d.detectorId.padEnd(26)} skipped: entity type is ${d.affectedEntityType ?? 'null'}`);
      continue;
    }

    const toDay = coveredToDayForDetector(d.detectorId, coverage);
    const ids = d.affectedEntityIds ?? [];
    const matched = state.money.outstanding.filter(i => ids.includes(i.id)).length;
    const bands = coverageBandsFor(ids, state.money.outstanding, toDay);

    console.log(
      `   ${d.detectorId.padEnd(26)} ids=${ids.length} matchOutstanding=${matched} ` +
        `coveredToDay=${toDay ?? 'null'} -> ${bands ? `needsYou=${bands.needs_you.count} chased=${bands.being_chased.count}` : 'NO BANDS'}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

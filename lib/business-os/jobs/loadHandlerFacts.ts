/**
 * Read, once, everything the "who handles this" resolver needs for a business.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE BATCHED LOAD PER REQUEST OR RUN, NEVER PER CARD OR ROW (SA ruling R-3).
 *
 *   switches    which chasers are on, and the owner's late-reminder days, in
 *               one `business_profiles` read (`getChaserSwitches`)
 *   agents      which installed agents will run again and how far their stop
 *               rule reaches (`coverageByBothWithState`, the same pass the gap
 *               definitions and the advisor ranking already read)
 *   claims      the live HOLDS (slice 7), one (job, entity) per send waiting
 *               for the owner's OK (`ClientSendDecisionRepository`). A failed
 *               holds read is logged once and leaves the list empty rather
 *               than making the whole answer unknown: the claim RPC refuses
 *               a send that meets a live hold anyway, so an empty list never
 *               lets a held entity be sent, and an unknown answer would defer
 *               every send of the business
 *
 * Callers: the gaps route (Needs-you and, through its payload, the advisor
 * card), `findGaps` when an owner-facing surface asks it to withhold agent
 * work (the briefing), and `buildBusinessState` (the detect cron). Each loads
 * once and passes the facts down.
 *
 * FAILS TO `unknown`, NEVER TO "NOTHING IS ON". Either half failing makes the
 * whole answer unknown, logged once at `error`. For display that means the
 * owner sees the item (J-R5). From slice 5, for a send it means no automatic
 * send and the row is deferred.
 *
 * Server-only: reads through repositories.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/loadHandlerFacts
 */

import { createLogger } from '@/lib/logger';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import {
  OPERATIONAL_AUTOMATIONS,
  type OperationalAutomationId,
} from '@/lib/business-os/gaps/automations';
import { coverageByBothWithState } from '@/lib/business-os/gaps/coverage';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { isJobId } from './jobs';
import { unknownHandlerFacts, type HandlerClaim, type HandlerFacts } from './whoHandles';

const logger = createLogger({ module: 'BusinessOS', service: 'LoadHandlerFacts' });

export async function loadHandlerFacts(userId: string): Promise<HandlerFacts> {
  try {
    const columns = OPERATIONAL_AUTOMATIONS.map(automation => automation.column);

    const [switches, coverage, holds] = await Promise.all([
      businessProfileRepository.getChaserSwitches(userId, columns),
      coverageByBothWithState(userId),
      clientSendDecisionRepository.listLiveHolds(userId),
    ]);

    if (switches.error || !switches.data || !coverage.readable) {
      logger.error(
        {
          err: switches.error ?? undefined,
          userId,
          switchesReadable: !switches.error && Boolean(switches.data),
          coverageReadable: coverage.readable,
        },
        'Could not tell who handles this business’s jobs; every item goes to the owner'
      );
      return unknownHandlerFacts();
    }

    const onColumns = new Set<string>(switches.data.on);
    const chasersOn: OperationalAutomationId[] = OPERATIONAL_AUTOMATIONS.filter(automation =>
      onColumns.has(automation.column)
    ).map(automation => automation.id);

    return {
      readState: 'ok',
      chasersOn,
      overdueMilestones: switches.data.overdueReminderDays,
      liveAgents: coverage.coverage.byAutomation,
      coverageByGap: coverage.coverage.byGap,
      /* The repository logged a failed read once; see the header for why it is not `unknown`. */
      claims: (holds.data ?? [])
        .filter(hold => isJobId(hold.jobId))
        .map((hold): HandlerClaim => ({ kind: 'hold', jobId: hold.jobId as HandlerClaim['jobId'], entityId: hold.entityId })),
    };
  } catch (err) {
    logger.error({ err, userId }, 'Handler facts load threw; every item goes to the owner');
    return unknownHandlerFacts();
  }
}

/**
 * One load per user per run, for a sender that works through many rows.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The payment-reminder drain claims up to a hundred rows across many businesses,
 * and the gate asks "who handles this" for each. Loading the facts per row would
 * be two reads per row; the SA ruling (R-3) is one batched load per sender run
 * per user. So a drain makes one of these at the top of its run and hands
 * `facts(userId)` to the gate. The promise is cached, not the value, so two rows
 * of one business that arrive together still share one load. A failed load is
 * cached too: it already fails to `unknown`, logged once, which is the point.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function createHandlerFactsCache(): (userId: string) => Promise<HandlerFacts> {
  const loads = new Map<string, Promise<HandlerFacts>>();
  return (userId: string) => {
    let load = loads.get(userId);
    if (!load) {
      load = loadHandlerFacts(userId);
      loads.set(userId, load);
    }
    return load;
  };
}

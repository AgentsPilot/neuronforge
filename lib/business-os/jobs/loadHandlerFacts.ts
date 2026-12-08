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
 *   claims      live send claims and holds: none until slice 5 builds the
 *               decision store, so always empty here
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
import { unknownHandlerFacts, type HandlerFacts } from './whoHandles';

const logger = createLogger({ module: 'BusinessOS', service: 'LoadHandlerFacts' });

export async function loadHandlerFacts(userId: string): Promise<HandlerFacts> {
  try {
    const columns = OPERATIONAL_AUTOMATIONS.map(automation => automation.column);

    const [switches, coverage] = await Promise.all([
      businessProfileRepository.getChaserSwitches(userId, columns),
      coverageByBothWithState(userId),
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
      claims: [],
    };
  } catch (err) {
    logger.error({ err, userId }, 'Handler facts load threw; every item goes to the owner');
    return unknownHandlerFacts();
  }
}

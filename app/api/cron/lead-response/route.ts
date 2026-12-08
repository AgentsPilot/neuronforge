/**
 * Drain the queue of replies owed to people who got in touch.
 *
 * Every five minutes, because the two things this carries are a fifteen-minute
 * delay and a two-day chase — the first of which would be meaningless on an
 * hourly cadence.
 *
 * The happy path does not wait for this: the alert path kicks the dispatcher in
 * the same request. This is what makes the promise survive a lambda that dies
 * holding it, and both paths go through the same claim RPC so they can never
 * both send.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { isAuthorizedCronRequest } from '@/lib/cron/cronAuth';
import { withCronRunRecord } from '@/lib/cron/cronRunRecorder';
import { dispatchLeadResponses } from '@/lib/services/LeadResponseDispatchService';
/* Learning Loop Phase A slice 7: held sends expire, and aged-out client replies are recorded, here. */
import { expireHeldSends } from '@/lib/business-os/held/expireHeldSends';
import { ageOutReplyWaits } from '@/lib/business-os/reactions/ageOutReplyWaits';
import { ageOutEnquiries } from '@/lib/business-os/reactions/ageOutEnquiries';

const logger = createLogger({ module: 'LeadResponseCron' });

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * When the slice 7 steps stop starting work, measured from the start of the
 * run: well inside `maxDuration`, so a step never begins a batch it cannot
 * finish. The drain runs first and keeps its own budget.
 */
const FOLLOW_UP_BUDGET_MS = 45_000;

// Cron auth: lib/cron/cronAuth.ts, fail-closed (PROD-1b, A5).

async function runJob(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  if (!isAuthorizedCronRequest(request, logger)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const startedAt = Date.now();

  try {
    const result = await dispatchLeadResponses();

    // Logged at info even when nothing happened: a queue that silently stops
    // draining looks identical to a queue with nothing in it.
    requestLogger.info(result, 'Lead responses drained');

    /*
     * AFTER the drain (SA R-4, SR-5): held sends past their three days expire
     * (nothing sent, one `ignored` reaction each), then the client replies that
     * left the card unanswered are recorded. Neither can fail the drain's
     * answer: each never throws and logs its own failure once.
     */
    const deadlineMs = startedAt + FOLLOW_UP_BUDGET_MS;
    const held = await expireHeldSends({ deadlineMs, logger: requestLogger });
    const agedOut = await ageOutReplyWaits({ now: new Date(), deadlineMs, logger: requestLogger });
    /* SA ruling on S7-D10: unanswered enquiries that leave the card are recorded too. */
    const enquiriesAgedOut = await ageOutEnquiries({ now: new Date(), deadlineMs, logger: requestLogger });

    return NextResponse.json({
      success: true,
      ...result,
      heldExpired: held.expired,
      repliesAgedOut: agedOut.recorded,
      enquiriesAgedOut: enquiriesAgedOut.recorded,
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Lead response drain failed');
    return NextResponse.json(
      { success: false, error: 'Lead response drain failed' },
      { status: 500 }
    );
  }
}

/**
 * Every proven Vercel cron run is recorded (admin reorganisation slice 5): the
 * job body, its auth check and its response are unchanged; recording never
 * fails the job. See lib/cron/cronRunRecorder.ts.
 */
export const GET = withCronRunRecord('lead-response', runJob);

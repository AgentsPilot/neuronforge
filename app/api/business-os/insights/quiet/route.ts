/**
 * Show a kind of advice again (learning loop Phase B, slice B-6).
 *
 * POST /api/business-os/insights/quiet   body `{ recommendationType }`
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT DOES (SB-2 undo, B1-R9, B1-R10, B1-R11; SA W-Q3, W-Q10)
 *
 * The hidden list's "Show again": the owner's quiet state for this type goes
 * back to `shown`, with no date, and the next run counts from now, so the next
 * quiet needs three NEW passes (B1-R3).
 *
 * A sibling route, not a fourth shape of the insights POST (W-Q3): every
 * action there is keyed on an insight id looked up first; this one is keyed
 * on a type, and its "find the owner's row first" is the user-scoped update
 * itself.
 *
 * Order: auth (401) -> Zod (400) -> `showAgain(user.id, type, now)`:
 *   - no row of HERS for the type (including a type that exists only for
 *     another owner): 404, and nothing was written (the update is
 *     `.eq('user_id', user.id)`, tenant-isolation-guard);
 *   - a row already shown (a second press from a stale tab): 200, nothing
 *     changed, no second audit (SA B-4 suggestion);
 *   - otherwise: shown again, audited without blocking, 200.
 *
 * WORKS WITH THE FLAG OFF (W-Q10). It can only un-hide, so it never reads
 * `isAdvisorQuietingEnabled()`: an owner who quieted a type while the flag was
 * on can still bring it back after a rollback.
 *
 * The type must match `QUIET_TYPE_PATTERN`, which every detector id and every
 * story id matches (WR-9, pinned by a test), so no type can be hidden with no
 * way back.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { AdvisorQuietStateRepository } from '@/lib/repositories/AdvisorQuietStateRepository';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { QUIET_TYPE_MAX_LENGTH, QUIET_TYPE_PATTERN } from '@/lib/business-os/insight/visible/quietType';

const logger = createLogger({ module: 'InsightsQuietAPI' });

const showAgainSchema = z.object({
  recommendationType: z.string().min(1).max(QUIET_TYPE_MAX_LENGTH).regex(QUIET_TYPE_PATTERN),
});

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    /* A body that is not JSON is invalid input (400), not a server fault. */
    const body: unknown = await request.json().catch(() => undefined);
    const { recommendationType } = showAgainSchema.parse(body);

    requestLogger.info({ userId: user.id, recommendationType }, 'Show again requested');

    /*
     * Service role, on purpose: the table grants no write to `authenticated`
     * (20261152). Every statement is `.eq('user_id', user.id)`, and the id is
     * the session's, never the body's.
     */
    const quietRepo = new AdvisorQuietStateRepository(supabaseServer);
    const { data, error } = await quietRepo.showAgain(user.id, recommendationType, new Date());

    if (error || !data) {
      requestLogger.error({ err: error, userId: user.id, recommendationType }, 'Show again failed');
      return NextResponse.json(
        {
          success: false,
          error: 'Could not show this kind of advice again',
          details: process.env.NODE_ENV === 'development' ? error?.message : undefined,
        },
        { status: 500 }
      );
    }

    if (!data.found) {
      return NextResponse.json(
        { success: false, error: 'No hidden advice of this kind', code: 'not_found' },
        { status: 404 }
      );
    }

    if (data.changed) {
      /*
       * Non-blocking, the B-5 pattern: `log` is called inside a resolved
       * promise so even a synchronous throw lands in `.catch`. `settings`
       * because quiet is the owner's own display choice; no insight id here
       * (the undo is keyed on the type). The type only: never a title.
       */
      Promise.resolve()
        .then(() =>
          AuditTrailService.getInstance().log({
            action: AUDIT_EVENTS.BOS_ADVISOR_QUIET_UNDONE,
            entityType: 'settings',
            entityId: null,
            userId: user.id,
            details: { recommendationType },
            request,
          })
        )
        .catch(err =>
          requestLogger.error({ err, userId: user.id, action: AUDIT_EVENTS.BOS_ADVISOR_QUIET_UNDONE }, 'Audit failed (non-blocking)')
        );
    }

    requestLogger.info({ userId: user.id, recommendationType, changed: data.changed }, 'Show again done');
    return NextResponse.json({ success: true, data: { changed: data.changed } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: 'Invalid input', details: error.flatten() },
        { status: 400 }
      );
    }
    requestLogger.error({ err: error }, 'Show again request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development'
          ? (error instanceof Error ? error.message : String(error))
          : undefined,
      },
      { status: 500 }
    );
  }
}

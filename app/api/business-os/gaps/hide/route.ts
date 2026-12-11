/**
 * POST /api/business-os/gaps/hide
 *
 * "Not now" on a Needs-you row (Learning Loop Phase A, slice 6, A1-R7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT DOES
 *
 * Records the owner's answer as a `dismissed` reaction with the sub-reason
 * `not_now` in the one reaction store, carrying `hidden_until`: the start of
 * the next business-local day (`user_preferences.timezone`), or 24 hours when
 * no timezone was ever set (SA ruling R-6). The gaps route then leaves the row
 * out until that moment, and it comes back on its own. Nothing else changes:
 * no gap, queue, invoice or booking is touched, and the row is never hidden
 * for longer than a day (`coverage.ts`: never hide work).
 *
 * The reaction IS the hide: one row, one write, one store. If it fails, the
 * owner is told, because unlike every other reaction this one is the whole
 * action.
 *
 * TENANT ISOLATION (SA SR-9). The contact the row is about is read
 * user-scoped first; a contact that is not this owner's is a 404 and nothing
 * is written. The entity id is stored only as part of the key that filters
 * this owner's own list (see Slice 6 implementation notes, S6-D3).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { ownerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import { needsYouContextSchema } from '@/lib/business-os/reactions/recordNeedsYouReaction';
import { hiddenUntilFor } from '@/lib/business-os/reactions/notNow';
import { needsYouRecommendationType, NEEDS_YOU_HANDLER_REACTIONS } from '@/lib/business-os/gaps/actions';

const logger = createLogger({ module: 'NeedsYouHideAPI' });

const bodySchema = z
  .object({
    contactId: z.string().uuid(),
    /* The row's entity (booking, invoice, quote, thread...). Absent on contact-only rows. */
    entityId: z.string().trim().min(1).max(128).optional(),
    needsYou: needsYouContextSchema,
  })
  .strict();

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid request',
          details: process.env.NODE_ENV === 'development' ? parsed.error.flatten() : undefined,
        },
        { status: 400 }
      );
    }

    const { contactId, entityId, needsYou } = parsed.data;

    /* Ownership before any write (SR-9, tenant-isolation-guard). */
    const { data: contact } = await crmContactRepository.findById(contactId, user.id);
    if (!contact) {
      return NextResponse.json({ success: false, error: 'Not found', code: 'access_denied' }, { status: 404 });
    }

    /*
     * The business's clock. An unreadable timezone is treated as "not set":
     * a 24-hour hide is the conservative answer, never a longer one.
     */
    const { data: timezone } = await userPreferencesRepository.findTimezone(user.id);
    const hiddenUntil = hiddenUntilFor(new Date(), timezone ?? null);

    const spec = NEEDS_YOU_HANDLER_REACTIONS.not_now.reaction;
    /* The row's own type, the one its exposure carries (A1-R2, SA CR6-1). */
    const { recommendationType, jobId } = needsYouRecommendationType(needsYou.gapId, needsYou.action);

    const { error } = await ownerReactionRepository.recordReaction({
      userId: user.id,
      reaction: spec.reaction,
      subReason: spec.subReason ?? null,
      recommendationType,
      gapId: needsYou.gapId,
      surface: 'needs_you',
      jobId: jobId === 'none' ? null : jobId,
      actionId: 'not_now',
      entityType: entityId ? 'needs_you_item' : 'contact',
      entityId: entityId ?? null,
      contactId,
      createdBySender: needsYou.createdBy ?? null,
      hiddenUntil,
    });

    if (error) {
      /* Logged once by the repository. Here the reaction is the action, so the owner hears it. */
      return NextResponse.json({ success: false, error: 'Could not put this away' }, { status: 500 });
    }

    requestLogger.info({ userId: user.id, gapId: needsYou.gapId, hiddenUntil }, 'Needs-you row put away until tomorrow');

    return NextResponse.json({ success: true, data: { hiddenUntil } });
  } catch (error) {
    requestLogger.error({ err: error }, 'Not now request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details:
          process.env.NODE_ENV === 'development'
            ? error instanceof Error
              ? error.message
              : String(error)
            : undefined,
      },
      { status: 500 }
    );
  }
}

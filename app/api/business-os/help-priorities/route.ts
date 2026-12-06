/**
 * What she says she wants help with.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS ROUTE EXISTS AT ALL
 *
 * The ranking has lifted findings by what she "cares about" since 2026-12-05,
 * reading `business_profiles.pain_points` and `goals`. Those are EXTRACTION
 * output: the onboarding audit found four of eleven extracted facts had no
 * question feeding them, all three list fields came back `[]` on every real
 * account measured, and the instruction was to "Be GENEROUS in inference".
 * Live, one of nine accounts carries any pain points at all.
 *
 * So the lift was weighing a guess, and V5 could not demonstrate it changing
 * anything. The conclusion was that the missing part is the INPUT, not the
 * multiplier. This is the question.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * GET returns what she chose and whether she has ever been asked.
 * PUT stores her answer with the timestamp that proves it is hers.
 *
 * `asked: false` with `priorities: []` is NOT the same as `asked: true` with
 * `priorities: []`. The first means nobody has put the question to her; the
 * second means she answered "none of these". A surface that conflates them
 * will either nag her for ever or never ask at all.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { HELP_PRIORITY_OPTIONS } from '@/lib/business-os/insight/prioritizer/whatSheCaresAbout';

const logger = createLogger({ module: 'HelpPrioritiesAPI' });

/**
 * The body, and the two refusals that matter.
 *
 * An unknown key is REFUSED rather than dropped: a key the ranking cannot map
 * would be stored, read back, resolve to no category and lift nothing, so the
 * owner would have answered a question that did nothing. Better a 400 than a
 * setting that silently means nothing.
 *
 * An EMPTY array is accepted, because "none of these" is an answer and must be
 * storable. `max` is the option count, so a caller cannot pad the array.
 */
const Body = z.object({
  priorities: z
    .array(z.enum(HELP_PRIORITY_OPTIONS))
    .max(HELP_PRIORITY_OPTIONS.length)
    /* Two of the same key would double nothing, but it is still not an answer. */
    .refine(list => new Set(list).size === list.length, { message: 'Repeated priority' }),
});

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const result = await userPreferencesRepository.findHelpPriorities(user.id);
    if (result.error) throw result.error;

    return NextResponse.json({ success: true, data: result.data });
  } catch (error) {
    requestLogger.error({ err: error }, 'Could not read the help priorities');
    return NextResponse.json(
      {
        success: false,
        error: 'Could not read what you want help with',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'That is not one of the things we can help with',
          details:
            process.env.NODE_ENV === 'development' ? parsed.error.flatten() : undefined,
        },
        { status: 400 }
      );
    }

    /*
     * One stamp for the array and for `updated_at`, written in the same
     * statement by the repository. The timestamp is the provenance, so a row
     * with priorities and no stamp would be discarded by the reader.
     */
    const confirmedAt = new Date().toISOString();
    const saved = await userPreferencesRepository.saveHelpPriorities(
      user.id,
      parsed.data.priorities,
      { confirmedAt }
    );
    if (saved.error) throw saved.error;

    /*
     * Non-blocking, per CLAUDE.md: an audit failure must never fail the
     * request. The COUNT is logged, never the choices — what an owner says she
     * struggles with is hers, and an audit row is read by operators.
     */
    AuditTrailService.getInstance()
      .log({
        action: AUDIT_EVENTS.SETTINGS_PREFERENCES_UPDATED,
        /*
         * `user` and not `user_preferences`: the audited entity types are a
         * closed union and the preferences row has no identity of its own, it
         * is keyed by the user. `entityId` is the user id either way.
         */
        entityType: 'user',
        entityId: user.id,
        userId: user.id,
        details: { field: 'help_priorities', chosen: parsed.data.priorities.length },
      })
      .catch(err => requestLogger.error({ err }, 'Audit failed'));

    requestLogger.info(
      { userId: user.id, chosen: parsed.data.priorities.length },
      'Help priorities saved'
    );

    return NextResponse.json({
      success: true,
      data: { priorities: parsed.data.priorities, asked: true, confirmedAt },
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Could not save the help priorities');
    return NextResponse.json(
      {
        success: false,
        error: 'Could not save what you want help with',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}

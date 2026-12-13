/**
 * POST /api/business-os/payment-plans/[id]/keep-billing
 *
 * The owner's "keep billing" answer to a card plan Stripe ended without a
 * clear reason (money fix A-F3, owner decision 2026-12-13; SA code review
 * finding 1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * When Stripe ends a plan and we cannot tell whether the owner meant to stop
 * it, the webhook marks it `cancel_reason = 'ended_at_stripe_unclear'`, the
 * hourly biller holds its unpaid periods, and Needs-you asks her. Her two
 * answers:
 *
 *   keep billing   this route: the hold is lifted on THIS plan and the biller
 *                  invoices its periods as they fall due;
 *   close          the existing Stop plan on the booking, which closes them.
 *
 * Owner-initiated only (`getUser`), scoped to her plan by the repository's
 * conditional update, audited without blocking. It moves no money: it lets an
 * invoice be raised, which the client still pays by choice.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { paymentPlanSubscriptionRepository } from '@/lib/repositories/PaymentPlanSubscriptionRepository';
import { needsYouFieldSchema, recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';

const logger = createLogger({ module: 'API', service: 'KeepBillingPlan' });
const auditTrail = AuditTrailService.getInstance();

const paramsSchema = z.object({ id: z.string().uuid() });
const bodySchema = z.object({
  /* The Needs-you row this press answers (SR-9). */
  ...needsYouFieldSchema,
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsedParams = paramsSchema.safeParse(await params);
    const parsedBody = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsedParams.success || !parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid request',
          details:
            process.env.NODE_ENV === 'development'
              ? (parsedParams.success ? null : parsedParams.error.flatten()) ??
                (parsedBody.success ? null : parsedBody.error.flatten())
              : undefined,
        },
        { status: 400 }
      );
    }

    const planId = parsedParams.data.id;
    const { needsYou } = parsedBody.data;

    const { data: plan, error } = await paymentPlanSubscriptionRepository.releaseEndedUnclearHold(planId, user.id);

    if (error) {
      requestLogger.error({ err: error, planId }, 'Could not lift the hold on the plan');
      return NextResponse.json({ success: false, error: 'Could not record that' }, { status: 500 });
    }

    if (!plan) {
      /* Not hers, not held, or already answered: nothing to lift. */
      return NextResponse.json(
        { success: false, code: 'not_waiting', error: 'This plan is not waiting for that answer' },
        { status: 409 }
      );
    }

    auditTrail
      .log({
        action: 'PAYMENT_PLAN_KEEP_BILLING',
        entityType: 'payment_plan_subscription',
        entityId: planId,
        userId: user.id,
        severity: 'info',
        details: { decision: 'keep_billing', reason: 'stripe_ended_unclear' },
        request,
      })
      .catch(err => requestLogger.error({ err }, 'Audit failed (non-blocking)'));

    /* The owner's reaction (A1-R5), after the decision; never changes this answer (A1-R10). */
    await recordNeedsYouReaction({
      userId: user.id,
      context: needsYou,
      pressed: 'keep_billing',
      entityType: 'payment_plan_subscription',
      entityId: planId,
      contactId: plan.contact_id,
      logger: requestLogger,
    });

    requestLogger.info({ planId }, 'Owner chose to keep billing a plan Stripe ended');

    return NextResponse.json({ success: true });
  } catch (error) {
    requestLogger.error({ err: error }, 'Request failed');
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}

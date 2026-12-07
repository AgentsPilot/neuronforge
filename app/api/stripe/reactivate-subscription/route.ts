// app/api/stripe/reactivate-subscription/route.ts
// API route to reactivate user's Stripe subscription

import { NextRequest, NextResponse } from 'next/server';
import { AuditTrail as auditTrail } from '@/lib/services/AuditTrailService';
import { createLogger } from '@/lib/logger';
import { getUser } from '@/lib/auth';
import {
  UserSubscriptionRepository,
  userSubscriptionRepository,
} from '@/lib/repositories/UserSubscriptionRepository';
import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth';
import type Stripe from 'stripe';
import { getBusinessOsStripeClient } from '@/lib/business-os/billing/stripeClient';
import { subscriptionPeriodEnd } from '@/lib/stripe/subscriptionPeriod';

const logger = createLogger({ module: 'StripeReactivateSubscriptionAPI' });

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // The account is the verified session user, never a request value.
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    requestLogger.info({ userId: user.id }, 'Reactivate subscription requested');

    // Read on the caller's own RLS client: owner SELECT is still granted (S-6).
    const ownerSubscriptions = new UserSubscriptionRepository(await createAuthenticatedServerClient());
    const { data: userSub, error: readError } = await ownerSubscriptions.findStripeBillingRefs(user.id);

    // A failed read is a failure, not "no subscription" (D-4).
    if (readError) {
      requestLogger.error({ err: readError, userId: user.id }, 'Subscription reactivate: subscription read failed');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to reactivate subscription',
          details: process.env.NODE_ENV === 'development' ? readError.message : undefined
        },
        { status: 500 }
      );
    }

    if (!userSub?.stripe_subscription_id) {
      return NextResponse.json(
        { success: false, error: 'No subscription found' },
        { status: 404 }
      );
    }

    if (!userSub.cancel_at_period_end) {
      return NextResponse.json(
        { success: false, error: 'Subscription is not set to cancel' },
        { status: 400 }
      );
    }

    // Created here, not at module load: the SDK throws without a key, and
    // `next build` loads this module while production runs with no Stripe
    // settings (B-1). A missing key is a handled 503, never a crash.
    let stripe: Stripe;
    try {
      stripe = getBusinessOsStripeClient();
    } catch (err) {
      requestLogger.error({ err, userId: user.id }, 'Subscription reactivate: Stripe is not configured');
      return NextResponse.json(
        {
          success: false,
          error: 'Billing is not available right now. Please try again later.',
          details: process.env.NODE_ENV === 'development' ? String(err) : undefined
        },
        { status: 503 }
      );
    }

    // Reactivate subscription by removing cancel_at_period_end
    const subscription = await stripe.subscriptions.update(
      userSub.stripe_subscription_id,
      {
        cancel_at_period_end: false
      }
    );

    requestLogger.info({ userId: user.id, subscriptionId: subscription.id }, 'Subscription reactivated');
    // Basil moved the billing period onto subscription items.
    const currentPeriodEnd = subscriptionPeriodEnd(subscription);

    // SERVICE ROLE, ON PURPOSE: S-6 revoked UPDATE on user_subscriptions from
    // `authenticated`, so this write cannot run on the caller's client. The
    // repository scopes it to the session user and builds the payload itself.
    // A failure is logged and the request still succeeds (SA Q-6): Stripe
    // already applied the change, and the webhook mirror corrects the row.
    const { error: updateError } = await userSubscriptionRepository.clearCancelAtPeriodEnd(user.id);

    if (updateError) {
      requestLogger.error({ err: updateError, userId: user.id }, 'Subscription reactivate: database update failed');
    }

    // AUDIT TRAIL: Log subscription reactivation
    // In-process, not an HTTP call to /api/audit/log: that route now takes the
    // account from the session, which a server-to-server fetch does not carry.
    // Severity and flags come from EVENT_METADATA, set to exactly what this
    // route sent before (Layer 3 step 0, Q-1, WC-12). Not awaited; the WC-7
    // awaited flush is legacy Stripe follow-up Q-5 (due before P-12).
    void auditTrail
      .log({
        action: 'SUBSCRIPTION_REACTIVATED',
        entityType: 'subscription',
        entityId: subscription.id,
        resourceName: 'Subscription Reactivation',
        details: {
          subscription_id: subscription.id,
          cancel_at_period_end: false,
          current_period_end: currentPeriodEnd,
          timestamp: new Date().toISOString()
        },
        userId: user.id,
      })
      .catch((err: unknown) => requestLogger.error({ err, userId: user.id }, 'Audit entry could not be queued'));

    return NextResponse.json({
      success: true,
      message: 'Subscription reactivated successfully. Billing will continue as normal.',
      current_period_end: currentPeriodEnd
    });

  } catch (error: unknown) {
    requestLogger.error({ err: error }, 'Reactivate subscription failed');
    // The thrown message can carry Stripe or database internals, and the
    // billing page shows `error` to the user: development only (C-1).
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to reactivate subscription',
        details: process.env.NODE_ENV === 'development' ? message : undefined
      },
      { status: 500 }
    );
  }
}

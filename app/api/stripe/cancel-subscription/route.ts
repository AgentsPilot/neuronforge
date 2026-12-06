// app/api/stripe/cancel-subscription/route.ts
// API route to cancel user's Stripe subscription

import { NextRequest, NextResponse } from 'next/server';
import { AuditTrail as auditTrail } from '@/lib/services/AuditTrailService';
import { createLogger } from '@/lib/logger';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { getBusinessOsStripeClient } from '@/lib/business-os/billing/stripeClient';
import { subscriptionPeriodEnd } from '@/lib/stripe/subscriptionPeriod';

const logger = createLogger({ module: 'StripeCancelSubscriptionAPI' });

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

export async function POST(request: NextRequest) {
  try {
    // Create Supabase client with cookie handler
    const cookieStore = await cookies();
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          get: (name) => cookieStore.get(name)?.value,
          set: async () => {},
          remove: async () => {},
        },
      }
    );

    // Get authenticated user
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    logger.info({ userId: user.id }, 'Cancel subscription requested');

    // Get user's subscription
    const { data: userSub } = await supabaseAdmin
      .from('user_subscriptions')
      .select('stripe_subscription_id, stripe_customer_id')
      .eq('user_id', user.id)
      .single();

    if (!userSub?.stripe_subscription_id) {
      return NextResponse.json(
        { error: 'No active subscription found' },
        { status: 404 }
      );
    }

    // Created here, not at module load: the SDK throws without a key, and
    // `next build` loads this module while production runs with no Stripe
    // settings (B-1). A missing key is a handled 503, never a crash.
    let stripe: Stripe;
    try {
      stripe = getBusinessOsStripeClient();
    } catch (err) {
      logger.error({ err, userId: user.id }, 'Subscription cancel: Stripe is not configured');
      return NextResponse.json(
        {
          success: false,
          error: 'Billing is not available right now. Please try again later.',
          details: process.env.NODE_ENV === 'development' ? String(err) : undefined
        },
        { status: 503 }
      );
    }

    // Cancel subscription at period end (user keeps credits until then)
    const subscription = await stripe.subscriptions.update(
      userSub.stripe_subscription_id,
      {
        cancel_at_period_end: true
      }
    );

    logger.info({ userId: user.id, subscriptionId: subscription.id }, 'Subscription set to cancel at period end');
    // Basil moved the billing period onto subscription items.
    const currentPeriodEnd = subscriptionPeriodEnd(subscription);

    // Update database
    const { error: updateError } = await supabaseAdmin
      .from('user_subscriptions')
      .update({
        cancel_at_period_end: true,
        updated_at: new Date().toISOString()
      })
      .eq('user_id', user.id);

    if (updateError) {
      logger.error({ err: updateError, userId: user.id }, 'Subscription cancel: database update failed');
    }

    // AUDIT TRAIL: Log subscription cancellation
    // In-process, not an HTTP call to /api/audit/log: that route now takes the
    // account from the session, which a server-to-server fetch does not carry.
    // Severity and flags come from EVENT_METADATA, set to exactly what this
    // route sent before (Layer 3 step 0, Q-1, WC-12). Not awaited.
    void auditTrail
      .log({
        action: 'SUBSCRIPTION_CANCELED',
        entityType: 'subscription',
        entityId: subscription.id,
        resourceName: 'Subscription Cancellation',
        details: {
          subscription_id: subscription.id,
          cancel_at_period_end: true,
          current_period_end: currentPeriodEnd,
          timestamp: new Date().toISOString()
        },
        userId: user.id,
      })
      .catch((err: unknown) => logger.error({ err, userId: user.id }, 'Audit entry could not be queued'));

    return NextResponse.json({
      success: true,
      message: 'Subscription canceled successfully. You will retain access until the end of your billing period.',
      current_period_end: currentPeriodEnd
    });

  } catch (error: unknown) {
    logger.error({ err: error }, 'Cancel subscription failed');
    // The thrown message can carry Stripe or database internals, and the
    // billing page shows `error` to the user: development only (C-1).
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to cancel subscription',
        details: process.env.NODE_ENV === 'development' ? message : undefined
      },
      { status: 500 }
    );
  }
}

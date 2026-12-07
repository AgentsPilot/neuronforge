// app/api/stripe/create-portal/route.ts
// API route to create Stripe customer portal session for subscription management

import { NextRequest, NextResponse } from 'next/server';
import { platformOrigin } from '@/lib/utils/origins';
import { AuditTrail as auditTrail } from '@/lib/services/AuditTrailService';
import { createLogger } from '@/lib/logger';
import { getUser } from '@/lib/auth';
import { UserSubscriptionRepository } from '@/lib/repositories/UserSubscriptionRepository';
import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth';
import { getStripeService, type StripeService } from '@/lib/stripe/StripeService';

const logger = createLogger({ module: 'StripeCreatePortalAPI' });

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

    // Read on the caller's own RLS client; this route holds no service role.
    const ownerSubscriptions = new UserSubscriptionRepository(await createAuthenticatedServerClient());
    const { data: userSub, error: readError } = await ownerSubscriptions.findStripeBillingRefs(user.id);

    // A failed read is a failure, not "no subscription" (D-4).
    if (readError) {
      requestLogger.error({ err: readError, userId: user.id }, 'Portal session: subscription read failed');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to create portal session',
          details: process.env.NODE_ENV === 'development' ? readError.message : undefined
        },
        { status: 500 }
      );
    }

    if (!userSub?.stripe_customer_id) {
      return NextResponse.json(
        { success: false, error: 'No active subscription found' },
        { status: 404 }
      );
    }

    // A missing key is a handled 503 with the same text as the sibling routes
    // (B-1, SA Q-2), never the raw "STRIPE_SECRET_KEY ... is not set" message.
    let stripeService: StripeService;
    try {
      stripeService = getStripeService();
    } catch (err) {
      requestLogger.error({ err, userId: user.id }, 'Portal session: Stripe is not configured');
      return NextResponse.json(
        {
          success: false,
          error: 'Billing is not available right now. Please try again later.',
          details: process.env.NODE_ENV === 'development' ? String(err) : undefined
        },
        { status: 503 }
      );
    }

    // Construct return URL. The resolver, not the caller's `Origin` header: a
    // header the client sends must not decide where Stripe returns the owner
    // (PROD-1c, A-2 R-b).
    const baseUrl = platformOrigin();
    const returnUrl = `${baseUrl}/settings?tab=billing`;

    // Create portal session
    const session = await stripeService.createPortalSession(
      userSub.stripe_customer_id,
      returnUrl
    );

    // AUDIT TRAIL: Log portal session created
    // In-process, not an HTTP call to /api/audit/log: that route now takes the
    // account from the session, which a server-to-server fetch does not carry.
    // Severity and flags come from EVENT_METADATA, set to exactly what this
    // route sent before (Layer 3 step 0, Q-1, WC-12). Not awaited.
    void auditTrail
      .log({
        action: 'CUSTOMER_PORTAL_ACCESSED',
        entityType: 'subscription',
        entityId: userSub.stripe_customer_id,
        resourceName: 'Stripe Customer Portal',
        details: {
          session_id: session.id,
          timestamp: new Date().toISOString()
        },
        userId: user.id,
      })
      .catch((err: unknown) => requestLogger.error({ err, userId: user.id }, 'Audit entry could not be queued'));

    return NextResponse.json({
      url: session.url
    });

  } catch (error: unknown) {
    requestLogger.error({ err: error }, 'Creating the portal session failed');
    // The thrown message can carry Stripe internals, and the billing page shows
    // `error` to the user: development only (D-2, as C-1 did for the siblings).
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to create portal session',
        details: process.env.NODE_ENV === 'development' ? message : undefined
      },
      { status: 500 }
    );
  }
}

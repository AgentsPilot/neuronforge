// app/api/stripe/invoices/route.ts
// API route to fetch Stripe invoices for the authenticated user

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type Stripe from 'stripe';
import { getUser } from '@/lib/auth';
import { getBusinessOsStripeClient } from '@/lib/business-os/billing/stripeClient';
import { pilotCreditPricingFrom } from '@/lib/credits/pilotCreditPricing';
import { createLogger } from '@/lib/logger';
import { ConfigRepository } from '@/lib/repositories/ConfigRepository';
import { UserSubscriptionRepository } from '@/lib/repositories/UserSubscriptionRepository';
import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth';

const logger = createLogger({ module: 'StripeInvoicesAPI' });

// Force dynamic rendering
export const dynamic = 'force-dynamic';

/**
 * Pagination, from the query string (D-3). An empty parameter counts as absent,
 * as it always did: `limit=` still means 10.
 */
const InvoicesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(10),
  starting_after: z
    .string()
    .max(255)
    .regex(/^in_[A-Za-z0-9]+$/)
    .optional(),
});

export async function GET(request: NextRequest) {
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

    const { searchParams } = new URL(request.url);
    const parsed = InvoicesQuerySchema.safeParse({
      limit: searchParams.get('limit') || undefined,
      starting_after: searchParams.get('starting_after') || undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid request',
          details: process.env.NODE_ENV === 'development' ? parsed.error.flatten() : undefined
        },
        { status: 400 }
      );
    }
    const { limit, starting_after } = parsed.data;

    requestLogger.info({ userId: user.id, limit, startingAfter: starting_after ?? null }, 'Fetching invoices');

    // Every read on the caller's own RLS client; this route holds no service role.
    const ownerClient = await createAuthenticatedServerClient();
    const { data: userSub, error: readError } = await new UserSubscriptionRepository(ownerClient)
      .findStripeBillingRefs(user.id);

    // A failed read is a failure, not "no invoices" (D-4).
    if (readError) {
      requestLogger.error({ err: readError, userId: user.id }, 'Invoices: subscription read failed');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to fetch invoices',
          details: process.env.NODE_ENV === 'development' ? readError.message : undefined
        },
        { status: 500 }
      );
    }

    if (!userSub?.stripe_customer_id) {
      requestLogger.info({ userId: user.id }, 'No Stripe customer found; returning no invoices');
      return NextResponse.json({ invoices: [], has_more: false });
    }

    // The admin-set Pilot Credit price (D-1: the old read named the keys as
    // columns of this key/value table, failed, and always used the defaults).
    // `ais_system_config` is a GLOBAL table with no user_id, so this read is not
    // user-scoped (CLAUDE.md rule 4 does not apply). Constructed with the owner
    // client on purpose: ConfigRepository's default is the BROWSER client.
    // Non-fatal, as in GET /api/billing/summary: on error, the defaults.
    const configResult = await new ConfigRepository(ownerClient).getSystemConfigs([
      'pilot_credit_cost_usd',
      'tokens_per_pilot_credit',
    ]);
    if (configResult.error) {
      requestLogger.warn({ err: configResult.error, userId: user.id }, 'Invoices: pricing config read failed, using defaults');
    }
    const pilotCreditCostUsd = pilotCreditPricingFrom(configResult.data).pilot_credit_cost_usd;
    // Only a positive finite price can be divided by; otherwise no credit figure.
    const canPriceCredits = Number.isFinite(pilotCreditCostUsd) && pilotCreditCostUsd > 0;

    // Created here, not at module load: the SDK throws without a key, and
    // `next build` loads this module while production runs with no Stripe
    // settings (B-1). A missing key is a handled 503, never a crash.
    let stripe: Stripe;
    try {
      stripe = getBusinessOsStripeClient();
    } catch (err) {
      requestLogger.error({ err, userId: user.id }, 'Invoices: Stripe is not configured');
      return NextResponse.json(
        {
          success: false,
          error: 'Billing is not available right now. Please try again later.',
          details: process.env.NODE_ENV === 'development' ? String(err) : undefined
        },
        { status: 503 }
      );
    }

    // Fetch invoices from Stripe with pagination
    const invoices = await stripe.invoices.list({
      customer: userSub.stripe_customer_id,
      limit,
      starting_after
    });

    requestLogger.info({ userId: user.id, count: invoices.data.length, hasMore: invoices.has_more }, 'Invoices fetched');

    // Transform invoices for frontend
    const formattedInvoices = await Promise.all(invoices.data.map(async (invoice) => {
      let pilotCredits = null;

      // Try to get credits from subscription metadata.
      // `any` (CLAUDE.md rule 6): `invoice.subscription` does not exist on the
      // pinned Stripe API version, so this branch never runs today. Known bug,
      // left as is on purpose: legacy Stripe follow-up Q-3 (due before P-12)
      // replaces it with `subscriptionMetadataFromInvoice`
      // (lib/payments/invoiceSubscription.ts), with no Stripe call per invoice.
      if ((invoice as any).subscription) {
        try {
          const subscription = await stripe.subscriptions.retrieve((invoice as any).subscription as string);
          const creditsFromMetadata = parseInt(subscription.metadata?.credits || subscription.metadata?.pilot_credits || '0');
          if (creditsFromMetadata > 0) {
            pilotCredits = creditsFromMetadata;
          }
        } catch (err) {
          requestLogger.warn({ err, invoiceId: invoice.id }, 'Could not fetch the subscription for an invoice');
        }
      }

      // If no credits from subscription, calculate from amount paid
      if (!pilotCredits && invoice.amount_paid > 0 && canPriceCredits) {
        const amountPaidUsd = invoice.amount_paid / 100;
        pilotCredits = Math.floor(amountPaidUsd / pilotCreditCostUsd);
      }

      return {
        id: invoice.id,
        number: invoice.number,
        created: invoice.created,
        amount_paid: invoice.amount_paid,
        amount_due: invoice.amount_due,
        currency: invoice.currency,
        status: invoice.status,
        hosted_invoice_url: invoice.hosted_invoice_url,
        invoice_pdf: invoice.invoice_pdf,
        description: invoice.lines.data[0]?.description || 'Subscription',
        period_start: invoice.period_start,
        period_end: invoice.period_end,
        metadata: invoice.metadata,
        pilot_credits: pilotCredits
      };
    }));

    return NextResponse.json({
      invoices: formattedInvoices,
      has_more: invoices.has_more,
      last_invoice_id: invoices.data.length > 0 ? invoices.data[invoices.data.length - 1].id : null
    });

  } catch (error: unknown) {
    requestLogger.error({ err: error }, 'Fetching invoices failed');
    // The thrown message can carry Stripe or database internals, and the
    // billing page shows `error` to the user: development only (C-1).
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch invoices',
        details: process.env.NODE_ENV === 'development' ? message : undefined
      },
      { status: 500 }
    );
  }
}

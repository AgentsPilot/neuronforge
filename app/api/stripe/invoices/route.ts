// app/api/stripe/invoices/route.ts
// API route to fetch Stripe invoices for the authenticated user

import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { getBusinessOsStripeClient } from '@/lib/business-os/billing/stripeClient';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'StripeInvoicesAPI' });

// Force dynamic rendering
export const dynamic = 'force-dynamic';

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

export async function GET(request: NextRequest) {
  try {
    // Create Supabase client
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

    // Get pagination params
    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get('limit') || '10');
    const starting_after = searchParams.get('starting_after') || undefined;

    logger.info({ userId: user.id, limit, startingAfter: starting_after ?? null }, 'Fetching invoices');

    // Get user's Stripe customer ID
    const { data: userSub } = await supabaseAdmin
      .from('user_subscriptions')
      .select('stripe_customer_id')
      .eq('user_id', user.id)
      .single();

    if (!userSub?.stripe_customer_id) {
      logger.info({ userId: user.id }, 'No Stripe customer found; returning no invoices');
      return NextResponse.json({ invoices: [], has_more: false });
    }

    // Get pricing config for credit calculation
    const { data: configData } = await supabaseAdmin
      .from('ais_system_config')
      .select('pilot_credit_cost_usd, tokens_per_pilot_credit')
      .single();

    const pilotCreditCostUsd = configData?.pilot_credit_cost_usd || 0.00048;
    const tokensPerPilotCredit = configData?.tokens_per_pilot_credit || 10;

    // Created here, not at module load: the SDK throws without a key, and
    // `next build` loads this module while production runs with no Stripe
    // settings (B-1). A missing key is a handled 503, never a crash.
    let stripe: Stripe;
    try {
      stripe = getBusinessOsStripeClient();
    } catch (err) {
      logger.error({ err, userId: user.id }, 'Invoices: Stripe is not configured');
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

    logger.info({ userId: user.id, count: invoices.data.length, hasMore: invoices.has_more }, 'Invoices fetched');

    // Transform invoices for frontend
    const formattedInvoices = await Promise.all(invoices.data.map(async (invoice) => {
      let pilotCredits = null;

      // Try to get credits from subscription metadata
      if ((invoice as any).subscription) {
        try {
          const subscription = await stripe.subscriptions.retrieve((invoice as any).subscription as string);
          const creditsFromMetadata = parseInt(subscription.metadata?.credits || subscription.metadata?.pilot_credits || '0');
          if (creditsFromMetadata > 0) {
            pilotCredits = creditsFromMetadata;
          }
        } catch (err) {
          logger.warn({ err, invoiceId: invoice.id }, 'Could not fetch the subscription for an invoice');
        }
      }

      // If no credits from subscription, calculate from amount paid
      if (!pilotCredits && invoice.amount_paid > 0) {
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
    logger.error({ err: error }, 'Fetching invoices failed');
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

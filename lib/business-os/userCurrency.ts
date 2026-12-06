/**
 * The currency this business actually trades in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS DERIVED AND NOT READ FROM THE PROFILE
 *
 * `business_profiles.currency` DOES exist. This file previously said it did
 * not, which was wrong and was the sort of wrong that argues a future reader
 * back into a bug: anyone trusting the comment would "fix" this resolver by
 * pointing it at that column.
 *
 * It is still not read here, deliberately, and the reason is the project rule
 * rather than the column's absence: `scheduling_services.currency` is the
 * AUTHORITY for what a client is charged, while `business_profiles.currency`
 * is only a default for new services and a label for sums. A business may
 * price one client in another currency, so the profile field can disagree with
 * every invoice the business has ever raised — and on live data it does, for
 * 37 of 171 invoices.
 *
 * So the order below is an authority order, not a fallback chain: what the
 * business charges, then what it last billed, then a default.
 *
 * WHAT IT IS FOR
 *
 * Individual rows carry their own currency and render correctly. It is the
 * figures with no row behind them — a sum, an average — that need this. The
 * chat once answered an Israeli business "אופיר חייב לך 2,050.00 $ ש\"ח": a
 * dollar sign and a shekel label on one number.
 *
 * It names a currency; it never converts one. No caller may use it to combine
 * amounts that differ — see `everyMoneyFigureKnowsItsCurrency.guard.test.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'UserCurrency' });

export const DEFAULT_CURRENCY = 'USD';

export async function resolveUserCurrency(
  supabase: SupabaseClient,
  userId: string
): Promise<string> {
  try {
    // A service price is the business's own list price, so it is the better
    // signal — an invoice may have been raised in a client's currency.
    const { data: service } = await supabase
      .from('scheduling_services')
      .select('currency')
      .eq('user_id', userId)
      .not('currency', 'is', null)
      .limit(1)
      .maybeSingle();

    if (service?.currency) return service.currency as string;

    const { data: invoice } = await supabase
      .from('payment_invoices')
      .select('currency')
      .eq('user_id', userId)
      .not('currency', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    return (invoice?.currency as string) || DEFAULT_CURRENCY;
  } catch (error) {
    // Never fatal: a wrong symbol is bad, no answer at all is worse.
    logger.warn({ userId, err: error }, 'Failed to resolve business currency, assuming USD');
    return DEFAULT_CURRENCY;
  }
}

// lib/credits/pilotCreditPricing.ts
//
// The agent-platform Pilot Credit price, parsed from the two
// `ais_system_config` keys. Pure: no DB read, no logging. The caller reads the
// keys through `ConfigRepository.getSystemConfigs` and passes the map in.
//
// Moved verbatim out of `GET /api/billing/summary` (legacy Stripe slice 2,
// SA Q-4) so the invoices route uses the same defaults and parsing as the
// billing screen's summary instead of a second copy that could drift.

/** The defaults the billing screen has always fallen back to. */
export const DEFAULT_PILOT_CREDIT_COST_USD = 0.00048;
export const DEFAULT_TOKENS_PER_PILOT_CREDIT = 10;

/** The pricing the billing screen shows, already parsed to numbers. */
export interface PilotCreditPricing {
  pilot_credit_cost_usd: number;
  tokens_per_pilot_credit: number;
}

/**
 * Same parsing the browser did: a missing key falls back to the default.
 * A present but unparseable value yields `NaN`, exactly as before; a caller
 * that divides by the price must check it is a positive finite number.
 */
export function pilotCreditPricingFrom(config: Record<string, string> | null): PilotCreditPricing {
  return {
    pilot_credit_cost_usd: parseFloat(config?.pilot_credit_cost_usd || String(DEFAULT_PILOT_CREDIT_COST_USD)),
    tokens_per_pilot_credit: parseInt(config?.tokens_per_pilot_credit || String(DEFAULT_TOKENS_PER_PILOT_CREDIT)),
  };
}

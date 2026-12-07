/**
 * Pins the Pilot Credit pricing parser where it now lives (legacy Stripe
 * slice 2, SA suggestion). The billing summary and the invoices route both
 * read the price through it.
 */

import {
  DEFAULT_PILOT_CREDIT_COST_USD,
  DEFAULT_TOKENS_PER_PILOT_CREDIT,
  pilotCreditPricingFrom,
} from '@/lib/credits/pilotCreditPricing';

describe('pilotCreditPricingFrom', () => {
  it('parses both keys when both are present', () => {
    expect(pilotCreditPricingFrom({ pilot_credit_cost_usd: '0.001', tokens_per_pilot_credit: '25' })).toEqual({
      pilot_credit_cost_usd: 0.001,
      tokens_per_pilot_credit: 25,
    });
  });

  it('falls back to the default for a missing key, and for no config at all', () => {
    expect(pilotCreditPricingFrom({ pilot_credit_cost_usd: '0.002' })).toEqual({
      pilot_credit_cost_usd: 0.002,
      tokens_per_pilot_credit: DEFAULT_TOKENS_PER_PILOT_CREDIT,
    });
    expect(pilotCreditPricingFrom(null)).toEqual({
      pilot_credit_cost_usd: DEFAULT_PILOT_CREDIT_COST_USD,
      tokens_per_pilot_credit: DEFAULT_TOKENS_PER_PILOT_CREDIT,
    });
  });

  it("keeps a stored '0' as 0 (callers that divide by it must check)", () => {
    expect(pilotCreditPricingFrom({ pilot_credit_cost_usd: '0' }).pilot_credit_cost_usd).toBe(0);
  });
});

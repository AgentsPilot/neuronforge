/**
 * Saying an amount of the owner's money out loud.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO FILES ASSUMED OPPOSITE CURRENCIES FOR THE SAME TWO FIGURES
 *
 * A service price and an invoice amount were rendered with a hardcoded `$` in
 * `IntentParser` and a hardcoded `₪` in `chat/EntityResolver`. Both are live
 * and both are reached from `app/api/business-os/chat/route.ts`, so on any one
 * account at most one of them could be right, and for a business billing in
 * euros or pounds neither was.
 *
 * It is the same defect the story route carried: a symbol asserted over a
 * figure whose currency nobody passed. CLAUDE.md is explicit that
 * `scheduling_services.currency` is the authority for what a client is
 * charged, and that `business_profiles.currency` is only a default for new
 * services and a label for sums.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A BARE NUMBER IS THE HONEST FALLBACK, NOT USD
 *
 * Where no currency is in hand, this returns the number alone. That is
 * deliberate and it is the choice the story route settled on: defaulting to
 * dollars is the bug rather than the fallback, because a wrong symbol is a
 * false claim about what a client was charged while a bare number is merely
 * incomplete. The reader's own context supplies the rest; a `$` overrides it.
 *
 * ⚠️ NEVER ADD A DEFAULT CURRENCY PARAMETER TO THIS FUNCTION. The moment it
 * can be called with one, every call site that does not know the currency will
 * pass the business default and the figure becomes a claim again. If a caller
 * has the real currency it passes it; if it does not, it says less.
 *
 * ⚠️ AND NEVER SUM ACROSS CURRENCIES TO CALL THIS ONCE. There is no exchange
 * rate on this platform for owner-facing figures. Group by currency and say
 * each, or say the count instead of the total.
 *
 * @module lib/business-os/moneySaid
 */

/**
 * An amount with its currency where one is known, and the bare number where
 * it is not.
 *
 * `null` for an absent amount, so a caller can omit the clause entirely
 * rather than print a zero: absence is not zero (INV-1), and "₪0" beside a
 * real finding has already been shipped once and had to be removed.
 */
export function moneySaid(
  amount: number | null | undefined,
  currency?: string | null
): string | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;

  const code = currency?.trim().toUpperCase();
  if (!code || code.length !== 3) {
    /*
     * No currency, so no symbol. `toLocaleString` only groups the digits; it
     * asserts nothing about what kind of money this is.
     */
    return amount.toLocaleString('en-US', {
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    });
  }

  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    /*
     * A code Intl does not know. The code itself is still true, so it is said
     * beside the number rather than dropped for a symbol we would have to
     * invent.
     */
    return `${amount.toLocaleString('en-US')} ${code}`;
  }
}

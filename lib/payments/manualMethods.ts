/**
 * The ways money arrives without a processor.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The values are the SERVER's enum, verbatim, from `MarkPaidSchema` — anything
 * else is rejected by Zod before it reaches the ledger.
 *
 * `cheque` carries its label key explicitly because the two halves disagree:
 * the API spells it `cheque` and the translation files spell it `check`, in all
 * three languages. Mapping it here is why that mismatch cannot become a blank
 * option — and why neither side has to be renamed, which would mean either a
 * migration of stored values or a sweep of translation keys.
 *
 * `card` is last and deliberately present: a card machine that is not ours
 * produces no event we ever see, so from here it is as manual as cash.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HERE, RATHER THAN IN ONE OF THE TWO DIALOGS THAT DRAW IT.
 *
 * The contact drawer's payment modal asked the owner which method; the money
 * drawer's action row did not, and posted `bank_transfer` for every payment
 * recorded by hand. So the same question had two answers depending on which
 * screen the owner happened to be on, and one of them was a guess written into
 * the ledger as fact.
 *
 * One list, imported by both, so a method added or reworded cannot reach one
 * surface and miss the other.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const MANUAL_METHODS = [
  { value: 'bank_transfer', labelKey: 'payments.payment_method.bank_transfer', fallback: 'Bank transfer' },
  { value: 'cash', labelKey: 'payments.payment_method.cash', fallback: 'Cash' },
  { value: 'cheque', labelKey: 'payments.payment_method.check', fallback: 'Cheque' },
  { value: 'card', labelKey: 'payments.payment_method.card', fallback: 'Card' },
  { value: 'other', labelKey: 'payments.payment_method.other', fallback: 'Other' },
] as const;

/** What the ledger records when nobody was asked. The server's own default. */
export const DEFAULT_MANUAL_METHOD = 'bank_transfer';

export type ManualMethod = (typeof MANUAL_METHODS)[number]['value'];

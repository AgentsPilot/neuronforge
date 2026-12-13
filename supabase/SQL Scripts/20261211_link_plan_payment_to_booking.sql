/*
 * One-off data repair: link a plan payment that was saved without its booking
 * and client back to them.
 *
 * Why: the first card payment of a payment plan raced the step that links the
 * plan to its booking, so the transaction was written with booking_id and
 * contact_id NULL. The Money page then showed it as an order of its own
 * ("Payment 1 of 2", order value $30) instead of inside its booking's order.
 *
 * Scope: exactly one transaction. Its installment row (which always carries the
 * booking) is the source of truth. Refuses to touch anything if the row no
 * longer matches the expected before-state.
 *
 * Undo: set booking_id and contact_id back to NULL on the same id.
 */

BEGIN;

DO $$
DECLARE
  updated integer;
BEGIN
  UPDATE public.payment_transactions t
     SET booking_id = i.booking_id,
         contact_id = i.contact_id,
         updated_at = now()
    FROM public.payment_plan_installments i
   WHERE t.id = 'de02cd4a-655c-4a90-ba2f-e5e35ded0afe'
     AND i.transaction_id = t.id
     AND i.user_id = t.user_id
     AND t.booking_id IS NULL
     AND t.contact_id IS NULL
     AND i.booking_id = '342fbea6-0a16-4fae-847d-b9a55993ab5c'
     AND i.contact_id = 'bb7ce7ca-ac68-4a21-8196-15f8e76e1d8d';

  GET DIAGNOSTICS updated = ROW_COUNT;
  IF updated <> 1 THEN
    RAISE EXCEPTION 'Expected to repair exactly 1 payment, matched %. Nothing changed.', updated;
  END IF;
END $$;

COMMIT;

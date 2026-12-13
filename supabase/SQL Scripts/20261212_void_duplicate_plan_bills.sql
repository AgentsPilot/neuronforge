-- One-off data repair: cancel five duplicate plan bills (ClickUp follow-up to the Money card work).
--
-- WHAT HAPPENED
--   Stripe raised its own bill for payment 2 of five card payment plans. The nightly
--   sweep copied each one into payment_invoices (mirrorPlanBill) but never linked it
--   to its plan payment. When the subscriptions ended on schedule the next day, the
--   hourly stage biller saw payment 2 as "not billed" and billed it again locally.
--   Each client was left with two open bills for the same payment.
--
-- WHAT THIS DOES
--   Keeps our own bill (linked to the plan payment, already chased by reminders) and
--   marks the five copied Stripe bills 'cancelled'. No plan payment is touched: the
--   copied bills are linked to none. No reminders exist for them (checked read-only).
--
-- GUARDS
--   Only rows that are still open, carry a Stripe invoice id, and are linked to no
--   plan payment. Refuses (and rolls back) unless exactly five rows change.
--
-- NOT DONE HERE
--   The bills are still open at Stripe (test mode). Void them in the Stripe
--   dashboard of the connected account if you want Stripe to match.
--
-- Run once, in the SQL editor of the production Supabase project.

BEGIN;

DO $$
DECLARE
  changed integer;
BEGIN
  UPDATE public.payment_invoices pi
     SET status = 'cancelled',
         next_retry_at = NULL,
         updated_at = now()
   WHERE pi.user_id = '08456106-aa50-4810-b12c-7ca84102da31'
     AND pi.id IN (
       '2b9c3fb9-3ced-4c24-b337-9eb820f0c77e',  -- ZAQB5FXK-0017
       'f729a922-8903-4422-8ac9-9ae141bb420e',  -- ZAQB5FXK-0018
       '7c5bf9b2-444e-4eea-80fc-c4cadf66469c',  -- ZAQB5FXK-0019
       'ffc02e6e-8163-4ffe-bfcb-3b673ce06149',  -- ZAQB5FXK-0020
       'a9bb6840-d013-465a-bd88-b71f6b981d81'   -- ZAQB5FXK-0021
     )
     AND pi.status IN ('sent', 'overdue')
     AND pi.stripe_invoice_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.payment_plan_installments i
        WHERE i.invoice_id = pi.id
     );

  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 5 THEN
    RAISE EXCEPTION 'Expected to cancel 5 duplicate bills, would change %; nothing applied', changed;
  END IF;
END $$;

COMMIT;

-- TEMPLATE: settle ONE refund whose Stripe reply never came back (Money fix B #7a, SA C-4).
--
-- WHEN TO USE
--   The refund dialog refused a new refund with "An earlier refund of X on this
--   payment, from <date>, is not confirmed yet ... Look for it in your Stripe
--   dashboard". That earlier ledger row is `pending` with no Stripe id, and the
--   app could not reach Stripe to check it (for example the account was
--   disconnected). Until it is settled, no new refund on that payment goes out.
--
-- BEFORE RUNNING
--   1. Open the payment in the CONNECTED account's Stripe dashboard and look at
--      its refunds. Find any refund whose metadata `refund_row_id` equals the
--      row id below.
--   2. Then run ONE of the two blocks below, never both:
--      BLOCK A, if Stripe has NO such refund: the money never moved. Marks the
--        row `failed`, which releases it so a new refund can be made.
--      BLOCK B, if Stripe HAS such a refund with status Succeeded: the money
--        went back. Copy its id (starts with `re_`) from the dashboard. Marks
--        the row `succeeded` with that id.
--      If Stripe shows it as Pending, run neither; check again later.
--
-- WHAT THIS DOES
--   Block A: exactly one named row -> `failed`, failure_code
--   'not_created_at_stripe_manual'. A failed row counts for nothing, so the
--   payment's figures do not change.
--   Block B: exactly one named row -> `succeeded`, with the Stripe refund id
--   and succeeded_at = now(). The ledger triggers then recompute the payment,
--   its invoice and its booking, as they do when Stripe tells us itself.
--   Nothing else is touched by either block.
--
-- GUARDS (both blocks)
--   Only that row id, for that owner, and only while it is still `pending` with
--   no Stripe id. Refuses and rolls back unless exactly ONE row changes.
--   Block B also refuses a Stripe id that does not look like one (`re_...`).
--
-- FILL IN the values marked <...> in the ONE block you run, then run it once
-- in the SQL editor of the production Supabase project. Never run by the
-- developer.

-- ===================== BLOCK A: Stripe has NO such refund =====================

BEGIN;

DO $$
DECLARE
  changed integer;
BEGIN
  UPDATE public.payment_refunds
     SET status = 'failed',
         failure_code = 'not_created_at_stripe_manual',
         failure_message = 'Checked by hand in the Stripe dashboard: no such refund at Stripe',
         updated_at = now()
   WHERE id = '<refund row id>'::uuid
     AND user_id = '<owner user id>'::uuid
     AND status = 'pending'
     AND processor_refund_id IS NULL;

  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION 'Expected to settle exactly 1 refund row, would change %; nothing applied', changed;
  END IF;
END $$;

COMMIT;

-- ============ BLOCK B: Stripe HAS the refund, status Succeeded ===============

BEGIN;

DO $$
DECLARE
  changed integer;
  stripe_refund_id text := '<re_... copied from the Stripe dashboard>';
BEGIN
  IF stripe_refund_id !~ '^re_[A-Za-z0-9]+$' THEN
    RAISE EXCEPTION 'Not a Stripe refund id: %; nothing applied', stripe_refund_id;
  END IF;

  UPDATE public.payment_refunds
     SET status = 'succeeded',
         processor_refund_id = stripe_refund_id,
         succeeded_at = now(),
         updated_at = now()
   WHERE id = '<refund row id>'::uuid
     AND user_id = '<owner user id>'::uuid
     AND status = 'pending'
     AND processor_refund_id IS NULL;

  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION 'Expected to settle exactly 1 refund row, would change %; nothing applied', changed;
  END IF;
END $$;

COMMIT;

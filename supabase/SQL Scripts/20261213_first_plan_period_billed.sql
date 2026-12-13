-- One-off data repair: mark four first plan payments 'billed' (money audit 2026-12-11, item #9).
--
-- RUN ONLY AFTER BOTH Fix A (charging) AND Fix C (display) ARE DEPLOYED.
--   Fix C changes the booking path to write 'billed' itself. Run before it is live and a
--   new booking can create another 'pending' period with an invoice between the SELECT
--   and the UPDATE, and the count guard below refuses.
--
-- WHAT HAPPENED
--   When a booking on a payment plan raised the invoice for payment 1, the period was
--   linked to that invoice but left 'pending' (every other billing path writes 'billed').
--   So the chat's "how much does X owe" counted payment 1 twice: once as the unpaid
--   invoice and once as the unpaid period. The overnight sweep also moved some of these
--   periods to 'overdue' and chased them as instalments as well as invoices.
--
-- WHAT THIS DOES
--   Sets status = 'billed' on FIRST plan periods (installment_number = 1, the only ones
--   the booking path stamped) that are 'pending' or 'overdue', carry an
--   invoice, and whose invoice (same owner) is still open ('sent' or 'overdue').
--   Nothing else changes: no invoice, payment, booking or reminder row is written, no
--   'paid' or 'cancelled' period is touched, and nothing moves money. The invoice keeps
--   being chased as it is today; the period stops being counted and chased a second time.
--
-- GUARD
--   Refuses (and rolls back) unless exactly 4 rows change. The audit found 4 (all test
--   data). If the count differs, do not edit the number: re-run Step 1 and report it.
--
-- HOW TO RUN (production Supabase SQL editor)
--   1. Run Step 1 alone. Keep its output: it is the rollback record. Paste it into
--      docs/workplans/BUSINESS_OS_MONEY_FIX_C_DISPLAY_WORKPLAN.md.
--   2. Run Step 2.

-- ── Step 1: read only. The rows Step 2 will change, with their current status. ──
SELECT i.id            AS period_id,
       i.user_id,
       i.booking_id,
       i.installment_number,
       i.status        AS period_status_before,
       i.invoice_id,
       pi.status       AS invoice_status,
       pi.amount,
       pi.currency
  FROM public.payment_plan_installments i
  JOIN public.payment_invoices pi
    ON pi.id = i.invoice_id
   AND pi.user_id = i.user_id
 WHERE i.status IN ('pending', 'overdue')
   AND i.installment_number = 1
   AND i.invoice_id IS NOT NULL
   AND pi.status IN ('sent', 'overdue')
 ORDER BY i.user_id, i.booking_id, i.installment_number;

-- ── Step 2: the repair, all or nothing. ──
BEGIN;

DO $$
DECLARE
  changed integer;
BEGIN
  UPDATE public.payment_plan_installments i
     SET status = 'billed',
         updated_at = now()
    FROM public.payment_invoices pi
   WHERE pi.id = i.invoice_id
     AND pi.user_id = i.user_id
     AND i.status IN ('pending', 'overdue')
     AND i.installment_number = 1
     AND i.invoice_id IS NOT NULL
     AND pi.status IN ('sent', 'overdue');

  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 4 THEN
    RAISE EXCEPTION 'Expected to mark 4 first plan payments billed, would change %; nothing applied', changed;
  END IF;
END $$;

COMMIT;

-- ── Rollback (only if needed). Use the Step 1 output: one line per period, back to
--    the status it had. Example shape, ids from Step 1:
--
-- BEGIN;
-- UPDATE public.payment_plan_installments SET status = 'pending', updated_at = now()
--  WHERE id = '<period_id>' AND user_id = '<user_id>' AND status = 'billed';
-- UPDATE public.payment_plan_installments SET status = 'overdue', updated_at = now()
--  WHERE id = '<period_id>' AND user_id = '<user_id>' AND status = 'billed';
-- COMMIT;

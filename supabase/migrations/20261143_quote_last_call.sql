-- ============================================================================
-- The quote chaser's last call: one note the day before a dated quote runs out.
--
-- The quote chaser sends one reminder three days after a quote goes unanswered.
-- The owner asked for one more message: "your quote runs out tomorrow", the day
-- before the deadline, if the client still has not answered and nobody has
-- written to them about the quote in the last week. After that the quote lapses
-- and comes to the owner as an expired quote they can extend.
--
-- Covered by the SAME consent as the reminder (`chase_quotes_enabled`); no new
-- column. The queue only needs to accept the new kind.
--
-- IDEMPOTENT: the constraint is dropped and recreated by name, so applying this
-- twice is harmless. Same shape as 20261048_chase_quotes.sql.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lead_responses_kind_check'
      AND conrelid = 'public.lead_responses'::regclass
  ) THEN
    ALTER TABLE public.lead_responses DROP CONSTRAINT lead_responses_kind_check;
  END IF;

  ALTER TABLE public.lead_responses
    ADD CONSTRAINT lead_responses_kind_check
    CHECK (kind IN (
      'invite',
      'chase',
      'invoice_chase',
      'intake_chase',
      'meeting_reminder',
      'meeting_complete',
      'quote_chase',
      'quote_last_call'
    ));
END $$;

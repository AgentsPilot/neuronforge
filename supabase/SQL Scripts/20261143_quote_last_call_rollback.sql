-- ============================================================================
-- Rollback for 20261143_quote_last_call.sql
--
-- Puts the queue's kind list back to what 20261048_chase_quotes.sql set.
-- Any queued last-call rows are removed first, or the narrower CHECK would
-- refuse to be added. They are unsent notes; removing them sends nothing.
-- ============================================================================

BEGIN;

DELETE FROM public.lead_responses WHERE kind = 'quote_last_call';

ALTER TABLE public.lead_responses DROP CONSTRAINT IF EXISTS lead_responses_kind_check;

ALTER TABLE public.lead_responses
  ADD CONSTRAINT lead_responses_kind_check
  CHECK (kind IN (
    'invite',
    'chase',
    'invoice_chase',
    'intake_chase',
    'meeting_reminder',
    'meeting_complete',
    'quote_chase'
  ));

COMMIT;

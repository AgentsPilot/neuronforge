/*
 * An activity can carry the CLIENT'S OWN MESSAGE, verbatim.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS UNBLOCKS (ClickUp 1gaepaw148e)
 *
 * The "Client wrote back" card shows the client's words only when the
 * receptionist's model chose to copy them into `decision.quote`, an optional
 * field. It often does not: 8 of the 19 reply rows in the 30 days before this
 * had no quote, and one row's description was literally two newlines. The
 * owner then sees a subject and nothing the client actually wrote.
 *
 * The agent already fetches the whole message (step6, `full_message`). This
 * column stores that body as written, so the card can show it without trusting
 * a model to copy it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A COLUMN AND NOT `description`
 *
 * The card splits `description` on its first blank line: the client's quote,
 * then the agent's note. A whole email has blank lines in it, so putting it
 * there would break that split for every row.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IS STORED
 *
 * The body after the write path has cleaned it: the quoted earlier thread and
 * an obvious signature removed, capped at 2,000 characters
 * (`lib/business-os/mail/clientMessage.ts`). Never an LLM copy.
 *
 * NOTHING IS BACKFILLED. Older rows keep NULL and the card falls back to the
 * quote it always showed.
 *
 * REVERSIBLE by dropping the column. Additive only: no constraint, no index,
 * no policy change (crm_activities' existing RLS already covers new columns).
 * ─────────────────────────────────────────────────────────────────────────────
 */

BEGIN;

ALTER TABLE public.crm_activities
  ADD COLUMN IF NOT EXISTS client_message text;

COMMENT ON COLUMN public.crm_activities.client_message IS
  'The client''s own message this activity is about, as fetched from their mailbox by the receptionist agent (quoted history and obvious signature removed, at most 2000 characters). Shown on the needs-you card so the owner reads what was actually written. Never an LLM copy. NULL on rows that are not about an inbound message and on every row written before 20261158.';

COMMIT;

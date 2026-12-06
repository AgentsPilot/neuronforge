-- What the owner says she wants help with, and proof that she said it.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY NOT business_profiles.pain_points / goals, WHICH ALREADY EXIST
--
-- Those two columns are MODEL OUTPUT. The onboarding audit recorded that of
-- eleven facts one extraction produced, four had no question feeding them and
-- no consumer deciding anything, and that `pain_points`, `goals` and `tools`
-- came back `[]` on every real account measured, under an instruction to "Be
-- GENEROUS in inference". Live today, exactly one of nine accounts carries any
-- pain points at all.
--
-- So the ranking lift keyed on them is nearly always inert, and where it is not
-- it is weighing an inference rather than a preference. Nobody ever asked her.
--
-- These columns are the answer to an actual question, which is a different
-- fact and must be stored separately. `business_profiles.pain_points` is left
-- exactly as it is: it stays the fallback, and it stays labelled as extraction.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY user_preferences AND NOT business_profiles
--
-- `user_preferences` is already where a STATED preference lives, and it already
-- carries this exact pattern one column over: `timezone` beside
-- `timezone_confirmed_at`. `business_profiles` is where the extractions live.
-- Keeping the two apart is the whole point of this migration.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- NULL MEANS NOT ASKED. '{}' MEANS ASKED AND SHE CHOSE NOTHING.
--
-- The same distinction `timezone` carries, and it is load-bearing: a readiness
-- gate or a prompt has to be able to tell "we never asked" from "she said none
-- of these". A DEFAULT of '{}' would destroy that difference for every existing
-- row, so there is deliberately no default.
--
-- `help_priorities_confirmed_at` is the provenance. A non-null timestamp is the
-- only thing on this platform that proves a preference came from HER and not
-- from a model, which is the fault this migration exists to fix.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK
--
--   ALTER TABLE public.user_preferences DROP COLUMN IF EXISTS help_priorities;
--   ALTER TABLE public.user_preferences DROP COLUMN IF EXISTS help_priorities_confirmed_at;
--
-- Both are additive and nullable, so the rollback loses only what owners have
-- answered since the apply. Nothing reads these columns until it finds them:
-- the reader selects them and falls back to the extracted fields if PostgREST
-- rejects the select, because naming an absent column makes PostgREST refuse
-- the WHOLE query.
-- ─────────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────────
-- APPLIED 2026-12-06 to the live project, verified rather than assumed.
--
--   before   0 of 2 target columns, 23 columns, 14 rows
--   after    2 of 2 target columns, 25 columns, 14 rows
--
-- Both nullable with NO default, so all 14 existing rows read NULL, which means
-- "never asked" and not "asked and chose none". 0 rows carry priorities and 0
-- carry a confirmation timestamp, which is correct: nobody has been asked yet.
--
-- The real risk was never the DDL. It was PostgREST refusing the whole select
-- for an unknown column, so the app's own client was used to select both
-- columns after the apply: no error, both null. The reader is live rather than
-- degrading.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS help_priorities text[];

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS help_priorities_confirmed_at timestamptz;

COMMENT ON COLUMN public.user_preferences.help_priorities IS
  'What the owner said she wants help with, from the fixed key list in lib/business-os/insight/prioritizer/whatSheCaresAbout.ts. NULL means never asked; ''{}'' means asked and she chose none. Never written by a model: business_profiles.pain_points/goals remain the extracted fallback.';

COMMENT ON COLUMN public.user_preferences.help_priorities_confirmed_at IS
  'When she answered. A non-null value is the only proof on this platform that a stated preference came from the owner rather than from an extraction. Same pattern as timezone_confirmed_at.';

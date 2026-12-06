/**
 * One narration per business day, not one per page load.
 *
 * Without this the dashboard pays for a model call every time it is opened, and
 * a user who reloads ten times in a morning pays ten times for the same
 * sentences. The cache is keyed by the business's own local date.
 *
 * It is a cache, not a daily snapshot: the stored row carries a hash of the
 * facts it was written from, so a booking cancelled at 11am changes the hash
 * and the story is rewritten. An idle reload changes nothing and costs nothing.
 */

import { createHash } from 'crypto';
import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import {
  buildStatements,
  narrateBriefing,
  PROMPT_VERSION,
  type BriefingLanguage,
  type BriefingSource,
  type BusinessType,
} from './BriefingNarrator';
import { resolveBosLlmSettings } from '@/lib/business-os/llm/modelSettings';
import type { BriefingFacts } from './BriefingFactsService';
import { bosBriefingGroupId } from '@/lib/business-os/llm/callCatalog';
import { runAiAction, type AiTrigger } from '@/lib/business-os/llm/aiActionAudit';

/** Who asked for the briefing: the daily email job, or the owner on My Day (FR-11, RC-8). */
export type BriefingTrigger = Extract<AiTrigger, 'scheduled' | 'user'>;

const logger = createLogger({ service: 'BriefingStore' });

export interface StoredBriefing {
  narrative: string;
  source: BriefingSource;
  isQuiet: boolean;
}

/**
 * The briefing for this day, from cache when the facts have not moved.
 *
 * Never throws. Every storage failure falls through to narrating fresh, so a
 * missing table or a revoked grant degrades cost, not availability — which
 * matters here because this repo has shipped unapplied migrations before.
 */
export async function getBriefing(
  userId: string,
  facts: BriefingFacts,
  language: BriefingLanguage,
  /** Required, so the scheduled path and the My Day path cannot be confused (RC-8, WC-3). */
  trigger: BriefingTrigger,
  businessType: BusinessType = {}
): Promise<StoredBriefing> {
  /*
   * The CONFIGURED model, not the one that ran: this is a cache key computed
   * before any call, and it exists so that changing the area's model starts a
   * new cache rather than serving yesterday's phrasing from the old one.
   */
  const { model: configuredModel } = await resolveBosLlmSettings('briefing', 'daily_narration');
  const hash = hashFacts(facts, language, businessType, configuredModel);

  const cached = await readCached(userId, facts.day.date);
  if (cached && cached.facts_hash === hash) {
    return {
      narrative: cached.narrative,
      source: cached.source as BriefingSource,
      isQuiet: facts.isQuiet,
    };
  }

  // One narration, one AI action and audit entry, grouped by the briefing's
  // day (Layer 3, FR-11). A quiet day or a cached briefing makes no call, so it
  // writes none; a same-day re-narration writes a second entry in the same group.
  const narration = await runAiAction(
    {
      area: 'briefing',
      actionType: 'briefing_narration',
      groupId: bosBriefingGroupId(userId, facts.day.date),
      trigger,
      accountId: userId,
    },
    async (h) => {
      const narrated = await narrateBriefing(facts, language, userId, businessType);
      if (narrated.source === 'fallback') h.markFailed('briefing_fallback');
      return narrated;
    }
  );

  // Written after the fact so a storage outage cannot stop the card rendering.
  await writeCached(userId, facts, language, hash, narration.narrative, narration.source);

  return { narrative: narration.narrative, source: narration.source, isQuiet: facts.isQuiet };
}

/**
 * A fingerprint of everything the narration depends on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT HASHES THE NARRATION INPUT ITSELF, NOT A LIST OF FACTS
 *
 * This used to enumerate fields of `BriefingFacts` by hand, and the list went
 * stale every single time the facts grew. Its own comment recorded the pattern
 * three times over — "these three were added to the facts and not to this
 * hash", "the quotes are part of the fingerprint for the same reason the leads
 * are", "and the phases, for exactly the reason above" — and the rule it kept
 * restating was: "a fact the narrator may read is a fact this function must
 * hash. Adding one without the other is silent — no error, just yesterday's
 * sentence."
 *
 * A rule that has to be remembered on every change is not a rule. At the time
 * of this rewrite NINE fields the narrator can read were still missing:
 * `repliesWaiting`, `quotesAccepted`, `quotesDeclined`, `noShows`,
 * `syncFailures`, `instalmentsDue`, `retrying`, `unanswered` and
 * `connections` — the last of which leads the briefing, ahead of the day
 * itself, because a dead lead channel is the product not working.
 *
 * So the key is now `buildStatements(facts, language)`, which IS the narration
 * input: `buildPrompt` joins its output under "TODAY:" and the model sees
 * nothing else about the business. That makes the fingerprint correct by
 * construction in both directions — a new fact that reaches the prose changes
 * the key automatically, and a field the narrator never mentions does not bust
 * the cache for no reason.
 *
 * `composeFallback` needs no separate term: it is `todayStatements` plus
 * `outlookStatements`, two of the three sources `buildStatements` composes, so
 * the superset already covers the deterministic path.
 *
 * ⚠️ `isQuiet` IS HASHED SEPARATELY because it is not a statement. It decides
 * which path produces the stored text at all, so a day that stops being quiet
 * must not keep serving the quiet version.
 *
 * ⚠️ ONE CLOCK READ LIVES INSIDE `buildStatements`: the seven-day pressing
 * horizon on owed money. So this key can change without any fact changing —
 * when an invoice crosses that boundary. That is a real change in what the
 * model is shown, so re-narrating is correct rather than thrash; it can happen
 * at most once per invoice.
 *
 * Language, prompt version, model and business type stay in the key for the
 * reasons recorded below. They are not facts, so `buildStatements` cannot
 * carry them.
 */
export function hashFacts(
  facts: BriefingFacts,
  language: BriefingLanguage,
  businessType: BusinessType = {},
  /*
   * Passed in rather than read here.
   *
   * It used to come from `briefingModel()`, which read an env var — a model
   * name written at a call site, which `check:bos-llm-literals` rejects now
   * that the area row is the source of truth. The caller is async and resolves
   * the settings anyway; this function stays synchronous, which is what keeps
   * it cheap to test.
   *
   * Defaulted so the existing tests, which care about facts and language rather
   * than models, need no change.
   */
  model: string = 'default'
): string {
  const material = JSON.stringify({
    language,
    /*
     * The instructions are part of the output, so they are part of the key.
     * Without this a change to the narrator's rules reaches only users who
     * have no cached briefing yet — everyone else keeps the old wording until
     * the next day, with nothing to indicate why.
     */
    prompt: PROMPT_VERSION,
    /*
     * The model is part of the key for the same reason the prompt is: it
     * decides the words. Switching models would otherwise reach only users with
     * no cached briefing yet, and everyone else would keep yesterday's model's
     * phrasing until tomorrow with nothing to say why.
     */
    model,
    /*
     * The business type is part of the fingerprint because it now decides the
     * words. A trainer whose vertical is corrected from 'other' should not keep
     * being served the briefing that called their trainees "clients".
     */
    businessType: [businessType.vertical, businessType.subVertical, businessType.name],
    date: facts.day.date,
    /* See the header: the narration input itself, not a list of its parts. */
    statements: buildStatements(facts, language),
    /* Not a statement, and it decides which path writes the text. */
    isQuiet: facts.isQuiet,
  });

  return createHash('sha256').update(material).digest('hex').slice(0, 32);
}

/* ------------------------------------------------------------------ storage */

interface CachedRow {
  facts_hash: string;
  narrative: string;
  source: string;
}

async function readCached(userId: string, date: string): Promise<CachedRow | null> {
  try {
    const { data, error } = await supabaseServer
      .from('daily_briefings')
      .select('facts_hash, narrative, source')
      .eq('user_id', userId)
      .eq('briefing_date', date)
      .maybeSingle();

    if (error) throw error;
    return (data as CachedRow) ?? null;
  } catch (error) {
    // Most likely cause: 20260911_daily_briefing.sql has not been applied.
    logger.warn({ err: error, userId }, 'Briefing cache unreadable; narrating fresh');
    return null;
  }
}

async function writeCached(
  userId: string,
  facts: BriefingFacts,
  language: BriefingLanguage,
  hash: string,
  narrative: string,
  source: BriefingSource
): Promise<void> {
  try {
    const { error } = await supabaseServer.from('daily_briefings').upsert(
      {
        user_id: userId,
        briefing_date: facts.day.date,
        timezone: facts.day.timezone,
        facts_hash: hash,
        facts: facts as unknown as Record<string, unknown>,
        narrative,
        source,
        language,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,briefing_date' }
    );

    if (error) throw error;
  } catch (error) {
    logger.warn({ err: error, userId }, 'Could not cache briefing; it will be narrated again');
  }
}

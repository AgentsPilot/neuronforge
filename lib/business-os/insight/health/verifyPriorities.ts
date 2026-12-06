/**
 * The week's "do this first" list, checked before it is stored.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A CHECK AND NOT A BETTER PROMPT
 *
 * The prompt was already strict about numbers, and the narrative it produced
 * was correct: "there are 29 empty hours" in one paragraph, "send reminders to
 * clients who did not show up" in another, with no figure. The PRIORITY then
 * fused the two into "send reminders to 29 clients who missed meetings" — a
 * sentence assembled from two true halves, about a practice with six clients.
 *
 * A prompt cannot be relied on to never do that again: the same account got a
 * correctly worded version of the same figure a fortnight earlier, from the
 * same instructions. One call, one sample, no second opinion. So the line is
 * checked against the facts it was given, deterministically, in code.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT IS ALLOWED TO SAY
 *
 * A priority may carry a figure ONLY if:
 *   1. it names the insight it came from, and that insight was really offered;
 *   2. every figure in it is one of that insight's own figures, or a measured
 *      rate from the same summary;
 *   3. it does not pin a non-people count onto people.
 *
 * A line with no figures at all passes untouched. "Call the three people who
 * have not paid" is the shape this feature exists to produce, and most of the
 * value is in sentences like it; the rules above only police the arithmetic.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND WHAT HAPPENS WHEN EVERYTHING IS DROPPED
 *
 * Never an empty card. Each insight already carries a `recommendation` written
 * in the owner's language, one actionable sentence, generated beside the title
 * it belongs to. `fallbackPriorities` promotes those. They are blunter than the
 * model's prose and they are true, which is the right trade for the one line an
 * owner is most likely to act on.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { verifyClaim } from '../verify/verifyClaim';

/** One issue the narrator was shown, and the only figures it may be quoted with. */
export interface PriorityFact {
  insightId: string;
  /** `affected_entity_type` on the insight row. */
  entityType?: string | null;
  /** Figures this insight owns: its count, its money, its percentage. */
  figures: number[];
  /** The insight's own one-line action, in the owner's language. */
  recommendation?: string | null;
  /** For the fallback's ordering and for logging. */
  category: string;
  detectorId: string;
}

export interface CandidatePriority {
  rank?: number;
  category?: string;
  title?: string;
  insight_id?: string;
}

export interface VerifiedPriority {
  rank: number;
  category: string;
  title: string;
  insight_id?: string;
}

export interface VerifyResult {
  kept: VerifiedPriority[];
  /** Why each rejected line was rejected, for the run log. */
  dropped: Array<{ title: string; reason: string }>;
}

/*
 * `figuresIn`, `matchesAnyFigure` and the claim rules themselves MOVED to
 * `../verify/verifyClaim`, unchanged.
 *
 * Not because this file was wrong — it was the thing that worked — but because
 * the rule it encodes is not about priorities. "A sentence carrying a figure
 * must cite a finding whose own figures include it, and must not pin a
 * non-people count onto people" applies to every owner-facing line a model
 * writes, and the advisor's condition and prescription lines need it too. The
 * plan's instruction was to generalise this verifier rather than write a second
 * one, and a second one is exactly what the alternative was.
 *
 * What stays here is what IS about priorities: ranking, the category fallback,
 * and promoting the insights' own recommendations when nothing survives.
 */

/**
 * Keep the priorities that the facts support.
 *
 * `allowedRates` are the measured percentages from the same summary row (48.4%
 * of invoices paid on time, and so on). They are legal in a priority because
 * they are the one set of figures the prompt hands over with their own
 * comparison attached.
 */
export function verifyPriorities(input: {
  priorities: CandidatePriority[];
  facts: PriorityFact[];
  allowedRates: number[];
  language: string;
}): VerifyResult {
  const byId = new Map(input.facts.map(f => [f.insightId, f]));
  const kept: VerifiedPriority[] = [];
  const dropped: Array<{ title: string; reason: string }> = [];

  for (const candidate of input.priorities) {
    const title = (candidate.title ?? '').trim();
    const fact = candidate.insight_id ? byId.get(candidate.insight_id) : undefined;

    /*
     * The arithmetic rules, from the one place that holds them. An empty title
     * is one of its verdicts too, so the branch that used to stand here is
     * gone rather than duplicated — `verifyClaim` reports `no title`.
     */
    const verdict = verifyClaim({
      text: title,
      citedId: candidate.insight_id,
      source: fact
        ? { id: fact.insightId, figures: fact.figures, entityType: fact.entityType }
        : undefined,
      allowedFigures: input.allowedRates,
      language: input.language,
    });

    if (!verdict.ok) {
      dropped.push({ title: title || '(empty)', reason: verdict.reason });
      continue;
    }

    kept.push({
      rank: kept.length + 1,
      category: candidate.category || fact?.category || 'operations',
      title,
      // Only ever the id that was verified against the facts.
      ...(fact ? { insight_id: fact.insightId } : {}),
    });
  }

  return { kept, dropped };
}

/**
 * The priorities to show when the model's did not survive, built from the
 * insights' own recommendations.
 *
 * In the order the facts were given, which is the order the detectors were
 * prioritised in, so the first line is still the most important thing.
 */
export function fallbackPriorities(facts: PriorityFact[], limit = 3): VerifiedPriority[] {
  return facts
    .filter(f => (f.recommendation ?? '').trim().length > 0)
    .slice(0, limit)
    .map((f, index) => ({
      rank: index + 1,
      category: f.category,
      title: f.recommendation!.trim(),
      insight_id: f.insightId,
    }));
}

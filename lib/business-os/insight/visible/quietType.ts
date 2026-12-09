/**
 * What a quiet advisor type looks like, and what the hidden list calls it
 * (learning loop Phase B, slice B-6; B1-R9, SA condition 1, WR-9, WR-12, W-Q7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE SHAPE FOR A TYPE (WR-9)
 *
 * The undo route ("Show again") accepts a type only when it matches
 * `QUIET_TYPE_PATTERN`. A detector id or a story id (`correlated_<patternId>`)
 * that did not match could be hidden by a third Dismiss and then never be
 * brought back: Show again would answer 400. A test walks every detector the
 * engine runs and every correlation pattern against this pattern.
 *
 * ONE ORDER FOR A LABEL (SA condition 1, WR-12, W-Q7)
 *
 *   1. The static `insight.detector.<id>` label, in the owner's language.
 *   2. The title of the owner's own card that started the spell
 *      (`fallbackTitle`, read user-scoped by the GET; owner view only).
 *   3. The type id made readable (underscores to spaces). No new copy key;
 *      the GET logs one `warn` when it has to come to this.
 *
 * Since the Phase B finalize round every detector and every story has a
 * static label (WR-12, pinned by `quietType.test`), so steps 2 and 3 are
 * reached only by a type added after it that has no key yet.
 *
 * Pure: no repository, Supabase, logger or environment read. Safe in the
 * browser and on the server.
 *
 * @module lib/business-os/insight/visible/quietType
 */

import { en } from '@/lib/business-os/translations/en';

/** Lower-case letters, digits, underscore and colon: every detector and story id. */
export const QUIET_TYPE_PATTERN = /^[a-z0-9_:]+$/;

/** The longest type the undo route accepts: the table's own CHECK (1 to 200, 20261152). */
export const QUIET_TYPE_MAX_LENGTH = 200;

/** The dictionary key of a detector's static label. */
export function staticDetectorLabelKey(recommendationType: string): string {
  return `insight.detector.${recommendationType}`;
}

/**
 * Does this type have a static label? Read from the English dictionary: the
 * parity guard keeps he and es on the same key set, so one language answers
 * for all three.
 */
export function hasStaticDetectorLabel(recommendationType: string): boolean {
  return Object.prototype.hasOwnProperty.call(en, staticDetectorLabelKey(recommendationType));
}

/** The last resort (W-Q7): `crm_cold_leads` reads "crm cold leads". */
export function readableTypeId(recommendationType: string): string {
  return recommendationType.replace(/[_:]+/g, ' ').trim();
}

export type QuietLabelSource = 'static' | 'title' | 'type_id';

/**
 * The words the hidden list shows for a type, and where they came from.
 *
 * `t` is the owner's dictionary lookup, which answers the key itself when a
 * string is missing (LanguageContext), so "has a label" is "did not echo".
 */
export function quietTypeLabel(
  recommendationType: string,
  fallbackTitle: string | null | undefined,
  t: (key: string) => string
): { text: string; source: QuietLabelSource } {
  const key = staticDetectorLabelKey(recommendationType);
  const label = t(key);
  if (label && label !== key) return { text: label, source: 'static' };

  const title = typeof fallbackTitle === 'string' ? fallbackTitle.trim() : '';
  if (title) return { text: title, source: 'title' };

  return { text: readableTypeId(recommendationType), source: 'type_id' };
}

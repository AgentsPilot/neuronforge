/**
 * Which version of its definition each detector counts by (SA RR-2, Advisor
 * Freshness F-2a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A VERSION AND NOT A DATE
 *
 * The outcome loop measures an acted or dismissed card by comparing the figure
 * stored on the card with a fresh reading. When a detector's definition
 * narrows (OD-1 and OD-6: people the owner has handled stop being counted),
 * a card counted under the old definition and re-read under the new one shows
 * a fall the owner did not earn, which would then be stored and learned from.
 *
 * What decides that straddle is when the STORED figure was counted, not when
 * the owner acted: an acted card's figure is frozen at its last detection. A
 * deploy date compared with `acted_at` gets that wrong for a card counted at
 * 03:30 under the old code and acted on after a 10:00 deploy. So every
 * detection carries the version it was counted under
 * (`process_parameters.definition_version`, stamped by
 * `BaseDetector.createDetectionResult`), and a stored version different from
 * the current one means the pair is not comparable: `unmeasurable`.
 *
 * A detector absent from this map is on version 1 and stamps nothing; a row
 * with no stamp reads as version 1. Bump a detector's number in the same
 * change that alters what it counts.
 *
 * No imports, so the measurement sweep can read it without loading detectors.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/detectors/definitionVersions
 */

/** The version a row carries when it carries none. */
export const BASE_DEFINITION_VERSION = 1;

/** The key the version travels under in `insights.process_parameters`. */
export const DEFINITION_VERSION_KEY = 'definition_version';

export const DETECTOR_DEFINITION_VERSIONS: Readonly<Record<string, number>> = {
  /* OD-1: people in a client stage are no longer counted. */
  conv_no_next_step: 2,
  /* OD-6 FU-2: a lead with a future booking or an open task is not cold. */
  crm_cold_leads: 2,
  /* OD-6 FU-3: a contact with a future booking or an open task is not stuck. */
  conv_pipeline_stuck: 2,
  /* OD-8: tasks on a lost or archived contact are not overdue follow-ups. */
  conv_followup_overdue: 2,
  /* OD-9, OD-10, OD-11: the shared "answered", closed stages, 14 days. */
  sales_stalled: 2,
};

/** The current version of a detector's definition. */
export function definitionVersionOf(detectorId: string): number {
  return DETECTOR_DEFINITION_VERSIONS[detectorId] ?? BASE_DEFINITION_VERSION;
}

/** The version a stored row was counted under. Missing or malformed reads as 1. */
export function storedDefinitionVersion(processParameters: Record<string, unknown> | null | undefined): number {
  const raw = processParameters?.[DEFINITION_VERSION_KEY];
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : BASE_DEFINITION_VERSION;
}

/** Whether a stored figure was counted under the definition in force now. */
export function countedUnderCurrentDefinition(
  detectorId: string,
  processParameters: Record<string, unknown> | null | undefined
): boolean {
  return storedDefinitionVersion(processParameters) === definitionVersionOf(detectorId);
}

// lib/business-os/issue-reports/issueReportInvisibleCodePoints.ts
//
// Issue reporting slice 1.3b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
// §10 and §14.4, SA RC-10 and Q6 "both"; carry-over CO-2 / 1.2b QA EC-1): the
// invisible and direction-changing code points a report's `page` must not
// carry, in ONE table.
//
// Two readers, so they cannot drift:
//   - the submit route refuses a `page` holding any of them (a 400 before
//     anything is counted or stored, `issueReportSubmitBodySchema`);
//   - the support email replaces each one with a visible `[U+XXXX]` marker
//     (`lib/email/templates/issue-report-support.ts`), as defence in depth for a
//     page stored some other way.
//
// The route already refuses 0 to 31 and 127 (`hasControlCharacter`), so this
// table holds only what remains. A real `location.pathname` never contains any
// of these (the browser percent-encodes them), so refusing them costs no real
// user. The MESSAGE is not checked against this table: a right-to-left mark is
// ordinary in Hebrew text.
//
// PURE: no imports, nothing at runtime but constants and loops.
//
// No regex and no backslash escape appear in this file: lib/ is scanned by
// Tailwind, and a backslash + hex in a scanned file breaks the build. Every
// range is a pair of numbers, and text is walked one code point at a time.

/** One inclusive range of code points, as numbers. */
export type IssueReportCodePointRange = readonly [first: number, last: number];

/**
 * The refused and marked ranges (§14.4), ascending and not overlapping:
 *
 * - C1 controls U+0080 to U+009F;
 * - the Arabic letter mark U+061C;
 * - zero-width space, non-joiner and joiner U+200B to U+200D;
 * - left-to-right and right-to-left marks U+200E, U+200F;
 * - line and paragraph separators U+2028, U+2029;
 * - bidi embeddings and overrides U+202A to U+202E;
 * - word joiner U+2060;
 * - bidi isolates U+2066 to U+2069;
 * - zero-width no-break space (byte order mark) U+FEFF.
 */
export const ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES: readonly IssueReportCodePointRange[] = [
  [0x0080, 0x009f],
  [0x061c, 0x061c],
  [0x200b, 0x200d],
  [0x200e, 0x200f],
  [0x2028, 0x2029],
  [0x202a, 0x202e],
  [0x2060, 0x2060],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
] as const;

/** True when this code point is in one of the ranges above. */
export function isIssueReportInvisibleCodePoint(codePoint: number): boolean {
  for (const [first, last] of ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES) {
    if (codePoint >= first && codePoint <= last) return true;
  }
  return false;
}

/** True when the text holds at least one code point of the table (the route's refusal, RC-10). */
export function hasIssueReportInvisibleCodePoint(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && isIssueReportInvisibleCodePoint(codePoint)) return true;
  }
  return false;
}

/** The visible marker for one code point: `[U+` + at least four upper-case hex digits + `]`. */
export function issueReportCodePointMarker(codePoint: number): string {
  return `[U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}]`;
}

/**
 * The text with every code point of the table replaced by its visible marker
 * (the email's §14.4 encoding). Everything else is kept as it is; the caller
 * still HTML-escapes the result.
 */
export function markIssueReportInvisibleCodePoints(value: string): string {
  let out = '';
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    out += codePoint !== undefined && isIssueReportInvisibleCodePoint(codePoint) ? issueReportCodePointMarker(codePoint) : character;
  }
  return out;
}

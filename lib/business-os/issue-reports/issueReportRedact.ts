// lib/business-os/issue-reports/issueReportRedact.ts
//
// Business OS "Report an issue", M2 redaction (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-5, D-10; requirement
// §4.3). Run in the browser before sending AND again in the submit route
// before storing, so a client bug cannot store what the browser should have
// removed.
//
// What it replaces, in this order (an email is caught before its digits look
// like a phone number):
//   emails -> [email]; JWT-shaped tokens -> [token]; UUIDs -> [id];
//   long token-like runs (24+ letters and digits, mixed) -> [token];
//   phone-like numbers (7+ digits with separators) and digit runs of 8+
//   (card and ID numbers) -> [number].
// Control characters are removed (they would also bloat the stored JSON), and
// every string is capped in code points.
//
// It cannot catch a client's NAME inside an error message. That is why the
// form shows the user the exact error lines it will send, so they can remove
// them (SA RC-11).
//
// PURE and client-safe: no imports. No backslash appears in this file (lib/
// is scanned by Tailwind, and a backslash + hex breaks the build), so the
// patterns use character classes instead of escapes.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}/g;
const JWT = /eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+/g;
const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const LONG_TOKEN = /[A-Za-z0-9_-]{24,}/g;
const PHONE = /[+]?[0-9][0-9 ().-]{5,}[0-9]/g;
const DIGIT_RUN = /[0-9]{8,}/g;

/** Placeholders, exported so tests and the form name the same words. */
export const ISSUE_REPORT_REDACTED = {
  email: '[email]',
  token: '[token]',
  id: '[id]',
  number: '[number]',
} as const;

/** True for a code from 0 to 31, or 127. */
function isControl(code: number): boolean {
  return code < 32 || code === 127;
}

/** The text without control characters (line breaks become spaces). */
export function stripControlCharacters(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 10 || code === 13 || code === 9) out += ' ';
    else if (!isControl(code)) out += value.charAt(i);
  }
  return out;
}

/** At most `max` code points, never cutting a surrogate pair. */
export function capCodePoints(value: string, max: number): string {
  const points = Array.from(value);
  return points.length <= max ? value : points.slice(0, max).join('');
}

function countDigits(value: string): number {
  let n = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 48 && code <= 57) n += 1;
  }
  return n;
}

function hasLetterAndDigit(value: string): boolean {
  let letter = false;
  let digit = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 48 && code <= 57) digit = true;
    else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) letter = true;
  }
  return letter && digit;
}

/**
 * One captured string, redacted and capped. Never throws; anything that is
 * not a string becomes the empty string.
 */
export function redactIssueReportText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  let text = stripControlCharacters(value);
  text = text.replace(EMAIL, ISSUE_REPORT_REDACTED.email);
  text = text.replace(JWT, ISSUE_REPORT_REDACTED.token);
  text = text.replace(UUID, ISSUE_REPORT_REDACTED.id);
  text = text.replace(LONG_TOKEN, (match) => (hasLetterAndDigit(match) ? ISSUE_REPORT_REDACTED.token : match));
  text = text.replace(PHONE, (match) => (countDigits(match) >= 7 ? ISSUE_REPORT_REDACTED.number : match));
  text = text.replace(DIGIT_RUN, ISSUE_REPORT_REDACTED.number);
  return capCodePoints(text.trim(), max);
}

/** A path segment that is a record id: a UUID, all digits, or a long mixed token. */
function isIdSegment(segment: string): boolean {
  if (segment === '') return false;
  if (new RegExp('^' + UUID.source + '$').test(segment)) return true;
  if (/^[0-9]+$/.test(segment)) return true;
  if (segment.length >= 16 && /^[A-Za-z0-9_-]+$/.test(segment) && hasLetterAndDigit(segment)) return true;
  return false;
}

/** The placeholder an id segment becomes. */
export const ISSUE_REPORT_PATH_ID = ':id';

/**
 * A page or request path as it may be stored (§4.1, §4.3): path only (no
 * origin, query string or fragment), each id segment replaced by `:id`, no
 * control characters, capped. A value that is not a path becomes `/`.
 */
export function normaliseIssueReportPath(value: unknown, max: number): string {
  if (typeof value !== 'string') return '/';
  let path = value;
  const cut = Math.min(...['?', '#'].map((mark) => (path.includes(mark) ? path.indexOf(mark) : path.length)));
  path = path.slice(0, cut);
  path = stripControlCharacters(path);
  if (!path.startsWith('/')) return '/';
  const segments = path.split('/').map((segment) => (isIdSegment(segment) ? ISSUE_REPORT_PATH_ID : segment));
  return capCodePoints(segments.join('/'), max);
}

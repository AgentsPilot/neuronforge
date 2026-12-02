/**
 * The support address: its one code default, its config key, and the one check
 * a configured value must pass.
 *
 * Requirement: docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md (SE-1 to
 * SE-14, SA conditions C-1 to C-10, workplan conditions W-1 to W-8).
 *
 * Every use of the support address reads the `system_settings_config` key
 * `support_email`: server code through `resolveSupportEmail`
 * (`lib/business-os/supportEmail.ts`), browser code through `useSupportEmail`
 * (`hooks/useSupportEmail.ts`). `DEFAULT_SUPPORT_EMAIL` is only the fallback
 * those two give when the value is missing, empty, invalid or unreadable. No
 * other file imports it; the pin is
 * `components/business-os/purge/__tests__/DangerZonePanel.test.ts`.
 *
 * The address literal is written here and ONLY here, so changing the default
 * stays a one-line change.
 *
 * Pure: no imports, safe in any bundle (SA OQ-3).
 */

/** The code default. Read only by the resolver and the hook. */
export const DEFAULT_SUPPORT_EMAIL = 'support@agentspilot.ai';

/** The one `system_settings_config` key every use reads. Never request input. */
export const SUPPORT_EMAIL_CONFIG_KEY = 'support_email' as const;

/** The longest address a mail path accepts (RFC 5321 forward-path limit). */
export const SUPPORT_EMAIL_MAX_LENGTH = 254;

export type SupportEmailParse =
  | { ok: true; address: string }
  | { ok: false; reason: 'empty' | 'invalid' };

// A list, a display name, angle brackets, or a quoted (double-encoded) value.
const LIST_NAME_OR_QUOTE_CHARS = /[,;<>"']/;

// Whitespace, or an ASCII control character (code points 0 to 31, and 127).
// Built from code points so the source holds no escape a Tailwind scan could
// decode (see app/__tests__/tailwind-css-escape.guard.test.ts).
const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`
);
const WHITESPACE = /\s/;

// Printable ASCII only (space to tilde). Refuses non-ASCII letters and
// zero-width characters, which `\s` does not cover.
const PRINTABLE_ASCII_ONLY = /^[ -~]+$/;

// Adapted from Zod 3's own email pattern, minus the apostrophe (SA P-1): no
// leading or trailing dot and no `..` in the local part; domain labels of
// letters, digits and hyphens, not starting or ending with a hyphen; an
// alphabetic top-level label of at least two letters.
const LOCAL_PART = /^(?!\.)(?!.*\.\.)[A-Za-z0-9_+.-]*[A-Za-z0-9_+-]$/;
const DOMAIN = /^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

/**
 * Pure, never throws. The one check, shared by the server resolver, the client
 * hook and the admin write (SE-5, C-3), so what an admin may store and what a
 * use will show cannot disagree.
 *
 * Only a string can be valid (SA OQ-4). `null`, `undefined`, an empty string
 * or whitespace is `empty`; any other non-string is `invalid`. The address is
 * trimmed and its letter case kept. A value still wrapped in quotes is not
 * unwrapped: it is `invalid`.
 */
export function parseSupportEmail(value: unknown): SupportEmailParse {
  if (value === null || value === undefined) return { ok: false, reason: 'empty' };
  if (typeof value !== 'string') return { ok: false, reason: 'invalid' };
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'empty' };
  if (trimmed.length > SUPPORT_EMAIL_MAX_LENGTH) return { ok: false, reason: 'invalid' };
  if (LIST_NAME_OR_QUOTE_CHARS.test(trimmed)) return { ok: false, reason: 'invalid' };
  if (WHITESPACE.test(trimmed) || CONTROL_CHARS.test(trimmed)) return { ok: false, reason: 'invalid' };
  if (!PRINTABLE_ASCII_ONLY.test(trimmed)) return { ok: false, reason: 'invalid' };

  const parts = trimmed.split('@');
  if (parts.length !== 2) return { ok: false, reason: 'invalid' };
  const [local, domain] = parts;
  if (!LOCAL_PART.test(local) || !DOMAIN.test(domain)) return { ok: false, reason: 'invalid' };

  return { ok: true, address: trimmed };
}

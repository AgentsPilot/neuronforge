// lib/business-os/issue-reports/issueReportSupportConfig.ts
//
// Issue reporting slice 1.3b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
// §11.5, §15.1 with SA RC-1 and RC-2; requirement CR-2, CR-15, SR-11): where the
// support email of each problem report goes, and who it is from.
//
//   - The destination is `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` and nothing
//     else. NO CODE DEFAULT: unset, empty or anything but exactly one bare
//     address gives `{ ok: false, code }`, and the drain (1.3c) then claims
//     nothing, so every support-email row waits `pending` with its attempts
//     untouched and the run is reported (CR-2, "stays queued and is reported").
//   - The address must pass the transport's own recipient allow-list check
//     (`checkOutboundRecipients`, pure) BEFORE any claim (RC-2). A refusal is
//     `issue_report_support_address_not_allowlisted`, so rows wait instead of
//     being claimed and failed.
//   - The sender is `platformSenderAddress()` (`RESEND_FROM_EMAIL`), which fails
//     closed: unset is `issue_report_sender_unset`, never the transport's
//     built-in default sender.
//
// NOT the customer-facing support address (D-14). This module never imports
// `lib/business-os/supportContact.ts` or `lib/business-os/supportEmail.ts` and
// never reads the system setting they read: that one is the address shown to
// customers, and it has a code default, which a destination must not have. A
// source test pins this.
//
// Read at call time, never at import, so the value in effect is the one used.
// The address is never logged here, never returned to a client and never
// written to a row; the callers log the `code` only.
//
// SERVER-ONLY. No regex and no backslash escape appear in this file: lib/ is
// scanned by Tailwind. The address shape is checked with a character loop.

import 'server-only';

import { checkOutboundRecipients } from '@/lib/email/recipientAllowList';
import { isInvalidDomainRecipient, platformSenderAddress } from '@/lib/notifications/emailTransport';

/** The one variable the destination is read from (catalogued in `lib/admin/environment/catalogue.ts`). */
export const ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE = 'BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL';

/** The display name of the From header: the platform speaking as itself (§14.5). */
export const ISSUE_REPORT_SENDER_NAME = 'AgentPilot';

/** Why the configuration is not ready. Logged by the drain as `code`; never the value. */
export const ISSUE_REPORT_SUPPORT_CONFIG_CODES = {
  ADDRESS_UNSET: 'issue_report_support_address_unset',
  ADDRESS_INVALID: 'issue_report_support_address_invalid',
  ADDRESS_NOT_ALLOWLISTED: 'issue_report_support_address_not_allowlisted',
  SENDER_UNSET: 'issue_report_sender_unset',
} as const;

export type IssueReportSupportConfigCode =
  (typeof ISSUE_REPORT_SUPPORT_CONFIG_CODES)[keyof typeof ISSUE_REPORT_SUPPORT_CONFIG_CODES];

export type IssueReportSupportConfig =
  | {
      ok: true;
      /** The support mailbox: the email's only recipient. */
      address: string;
      /** The From header, `AgentPilot <platform sender>`. */
      from: string;
    }
  | { ok: false; code: IssueReportSupportConfigCode };

/** The longest address accepted (RFC 5321 path limit). */
const ADDRESS_MAX_LENGTH = 254;

/**
 * Characters that make a value something other than one bare address: a
 * display name (`<`, `>`, `(`, `)`, `"`), a list (`,`, `;`), a route or
 * quoting (`:`, `[`, `]`, and the backslash, code 92). Written as codes so no
 * backslash appears in the source.
 */
const REFUSED_CODES: ReadonlySet<number> = new Set([
  '<'.charCodeAt(0),
  '>'.charCodeAt(0),
  '('.charCodeAt(0),
  ')'.charCodeAt(0),
  '"'.charCodeAt(0),
  ','.charCodeAt(0),
  ';'.charCodeAt(0),
  ':'.charCodeAt(0),
  '['.charCodeAt(0),
  ']'.charCodeAt(0),
  92,
]);

/**
 * True for exactly one bare address: printable ASCII only (so no whitespace
 * inside, no control character), none of the refused characters, exactly one
 * `@` with something before it, and a dotted domain with no empty label. The
 * caller has already trimmed the value.
 */
export function isSingleBareAddress(value: string): boolean {
  if (value.length === 0 || value.length > ADDRESS_MAX_LENGTH) return false;
  let at = -1;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 32 || code >= 127) return false;
    if (REFUSED_CODES.has(code)) return false;
    if (code === 64) {
      if (at >= 0) return false;
      at = i;
    }
  }
  if (at <= 0) return false;
  const labels = value.slice(at + 1).split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length === 0 || label.startsWith('-') || label.endsWith('-')) return false;
  }
  return true;
}

/**
 * The support email's configuration, or why it is not ready (§11.5, §15.1).
 * Order: the address (unset, then shape), the allow-list, then the sender.
 * Never throws; never logs.
 */
export function supportEmailConfig(): IssueReportSupportConfig {
  const raw = process.env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL;
  const address = typeof raw === 'string' ? raw.trim() : '';
  if (address.length === 0) return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_UNSET };
  if (!isSingleBareAddress(address) || isInvalidDomainRecipient(address)) {
    return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_INVALID };
  }

  // RC-2: the transport's own pure check, before any claim, so a refused
  // address leaves the rows waiting instead of failing them one by one.
  const verdict = checkOutboundRecipients([address]);
  if (!verdict.allowed) return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_NOT_ALLOWLISTED };

  const sender = platformSenderAddress();
  if (!sender) return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.SENDER_UNSET };

  return { ok: true, address, from: `${ISSUE_REPORT_SENDER_NAME} <${sender}>` };
}

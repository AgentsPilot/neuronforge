// lib/business-os/issue-reports/issueReportSupportConfig.ts
//
// Issue reporting slice 1.3b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
// §11.5, §15.1 with SA RC-1 and RC-2; requirement CR-2, CR-15, SR-11), changed
// by slice 1.3d (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md, SA ruling
// A′ and RC-1): where the support email of each problem report goes, and who
// it is from.
//
//   - The destination is the `support_email` system setting (use U-9 of
//     SUPPORT_EMAIL_CONFIG_REQUIREMENT.md). The CALLER reads it, once per run,
//     through the setting's server resolver and passes the result in; this
//     module is a pure function of that result and does no I/O of its own.
//   - Source policy (A′): `config`, `missing`, `empty` and `invalid` send to
//     the resolved address (the setting's own fallback is our support inbox).
//     `read_error` WAITS (`issue_report_support_address_unreadable`): it is the
//     one source that would change the recipient with nobody changing anything,
//     and a changed recipient under a row's idempotency key ends that row failed.
//   - The resolved address is shape-checked again (one bare address, not the
//     reserved `.invalid` domain), then must pass the transport's own recipient
//     allow-list check (`checkOutboundRecipients`, pure) BEFORE any claim
//     (RC-2). A refusal is `issue_report_support_address_not_allowlisted`, so
//     rows wait instead of being claimed and failed.
//   - The sender is `platformSenderAddress()` (`RESEND_FROM_EMAIL`), which fails
//     closed: unset is `issue_report_sender_unset`, never the transport's
//     built-in default sender.
//
// CHANGING THE SETTING (1.3d K-3, SA RC-6). The recipient is part of the
// payload under a row's idempotency key. Change `support_email` only while
// this queue has no row between attempts. A row that ends `failed` with
// `idempotency_conflict` is recovered by restoring the previous value and
// Retrying it on Jobs & queues, or by Retrying after the provider's key window.
//
// The address is never logged here, never returned to a client and never
// written to a row; the callers log the `code` only. A source test pins that
// this file names no fallback constant and reads no setting itself.
//
// SERVER-ONLY. No regex and no backslash escape appear in this file: lib/ is
// scanned by Tailwind. The address shape is checked with a character loop.

import 'server-only';

import { checkOutboundRecipients } from '@/lib/email/recipientAllowList';
import { isInvalidDomainRecipient, platformSenderAddress } from '@/lib/notifications/emailTransport';
import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';

/** The display name of the From header: the platform speaking as itself (§14.5). */
export const ISSUE_REPORT_SENDER_NAME = 'AgentPilot';

/** Why the configuration is not ready. Logged by the drain as `code`; never the value. */
export const ISSUE_REPORT_SUPPORT_CONFIG_CODES = {
  ADDRESS_UNREADABLE: 'issue_report_support_address_unreadable',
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
 * The support email's configuration, or why it is not ready (§11.5, §15.1;
 * 1.3d A′). Order: the source policy, the shape, the allow-list, then the
 * sender. Pure: never throws, never logs, reads no setting.
 */
export function supportEmailConfig(resolved: ResolvedSupportEmail): IssueReportSupportConfig {
  // A′: an unreadable setting is an unknown recipient, not an absent one, so wait.
  if (resolved.source === 'read_error') {
    return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_UNREADABLE };
  }

  const address = typeof resolved.address === 'string' ? resolved.address.trim() : '';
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

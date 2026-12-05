// lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts
//
// Issue reporting slice 1.4b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md
// §6.2, D-7, §8 with SA Q-S1 Option W and RC-8; requirement OQ-S10): whether
// the customer's "We got it" acknowledgement can be sent this run, and with
// which Reply-To and From.
//
//   - The support address is the `support_email` setting (use U-10 of
//     SUPPORT_EMAIL_CONFIG_REQUIREMENT.md): the acknowledgement's Reply-To and
//     its "write to us at" line. The CALLER (the drain) reads the setting once
//     per run and passes the result in, the same result the support email's
//     config gets; this module is a pure function of it and does no I/O.
//   - Source policy, as the support email (A′): `config`, `missing`, `empty`
//     and `invalid` use the resolved address. `read_error` WAITS (SA Q-S1,
//     Option W): the address is printed in mail the customer keeps and is part
//     of the payload under the row's key, so an address that changes with
//     nobody changing anything must not be sent.
//   - The address is shape-checked again (one bare address, not the reserved
//     `.invalid` domain).
//   - NO recipient allow-list check on the support address (D-7): here it is a
//     Reply-To and a line of text, not a recipient. The real recipient, the
//     customer, is checked per row by the drain (D-5).
//   - The sender fails closed, as the support email's.
//
// So "the support email is ready" implies "the acknowledgement is ready"
// (support readiness checks all of this plus the allow-list). The drain's
// `configured` count relies on that; a table test pins it (RC-8).
//
// The codes are the support email's own: the drain's log line carries `kind`,
// which tells the two apart. The address is never logged here, never returned
// to a client and never written to a row.
//
// SERVER-ONLY. No regex and no backslash escape appear in this file: lib/ is
// scanned by Tailwind.

import 'server-only';

import { isInvalidDomainRecipient, platformSenderAddress } from '@/lib/notifications/emailTransport';
import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';
import {
  ISSUE_REPORT_SENDER_NAME,
  ISSUE_REPORT_SUPPORT_CONFIG_CODES,
  isSingleBareAddress,
} from '@/lib/business-os/issue-reports/issueReportSupportConfig';

/** Why the acknowledgement cannot be sent this run. The support email's codes, minus the allow-list one (D-7). */
export type IssueReportAcknowledgementConfigCode =
  | typeof ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_UNREADABLE
  | typeof ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_INVALID
  | typeof ISSUE_REPORT_SUPPORT_CONFIG_CODES.SENDER_UNSET;

export type IssueReportAcknowledgementConfig =
  | {
      ok: true;
      /** The support mailbox: the Reply-To and the "write to us at" line. Never a recipient. */
      supportAddress: string;
      /** The From header, `AgentPilot <platform sender>`. */
      from: string;
    }
  | { ok: false; code: IssueReportAcknowledgementConfigCode };

/**
 * The acknowledgement's configuration, or why it is not ready (§6.2). Order:
 * the source policy, the shape, then the sender. Pure: never throws, never
 * logs, reads no setting.
 */
export function acknowledgementConfig(resolved: ResolvedSupportEmail): IssueReportAcknowledgementConfig {
  // Option W (SA Q-S1): an unreadable setting is an unknown address, so wait.
  if (resolved.source === 'read_error') {
    return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_UNREADABLE };
  }

  const supportAddress = typeof resolved.address === 'string' ? resolved.address.trim() : '';
  if (!isSingleBareAddress(supportAddress) || isInvalidDomainRecipient(supportAddress)) {
    return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.ADDRESS_INVALID };
  }

  const sender = platformSenderAddress();
  if (!sender) return { ok: false, code: ISSUE_REPORT_SUPPORT_CONFIG_CODES.SENDER_UNSET };

  return { ok: true, supportAddress, from: `${ISSUE_REPORT_SENDER_NAME} <${sender}>` };
}

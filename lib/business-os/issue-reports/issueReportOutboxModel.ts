// lib/business-os/issue-reports/issueReportOutboxModel.ts
//
// Issue reporting slice 1.3a (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
// §4, §5; requirement OQ-S5, CR-6, SR-4, SR-5): the fixed values of the outbox
// `issue_report_outbox`, in one place.
//
// Migration 20261139_issue_report_outbox.sql wrote these values as CHECK
// constraints and as literals in its three functions; slice 1.4a
// (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md §5, D-1, D-3) widened the
// kind and skip-reason CHECKs in 20261141_issue_report_acknowledgement.sql.
// supabase/migrations/__tests__/issue-report-acknowledgement.migration.test.ts
// pins these constants to the 20261141 CHECKs, so a value changed here without
// a migration (or the reverse) fails CI. The 20261139 test pins its own 1.3a
// values as a fixed list, because that file's text never changes. The 1.3b
// store-first write and the 1.3c drain read them.
//
// PURE on purpose: no imports and nothing at runtime but constants and one
// shape check, like issueReportModel.ts.
//
// No backslash escape appears in this file: lib/ is scanned by Tailwind, and a
// backslash + hex in a scanned file breaks the build.

/**
 * What a row delivers. 1.3 shipped the support email. Slice 1.4a adds the
 * customer's acknowledgement ("we got it"), written in the same transaction as
 * the report by `issue_report_submit` (20261141). The drain claims only the
 * kinds in its own explicit list, so this constant widening alone sends nothing
 * (1.4b adds the acknowledgement to that list with its delivery branch).
 */
export const ISSUE_REPORT_OUTBOX_KINDS = ['support_email', 'acknowledgement'] as const;
export type IssueReportOutboxKind = (typeof ISSUE_REPORT_OUTBOX_KINDS)[number];

/**
 * The status set of the lead replies queue, so the admin Jobs and queues page
 * reads this queue with its existing logic (workplan §4.1).
 */
export const ISSUE_REPORT_OUTBOX_STATUSES = ['pending', 'processing', 'sent', 'skipped', 'failed'] as const;
export type IssueReportOutboxStatus = (typeof ISSUE_REPORT_OUTBOX_STATUSES)[number];

/** The status a new row is stored with (the column default). */
export const ISSUE_REPORT_OUTBOX_INITIAL_STATUS: IssueReportOutboxStatus = 'pending';

/**
 * Why a row was closed without a send. Set exactly when the status is `skipped`.
 * Slice 1.4a (D-3) adds the three acknowledgement reasons: the account has no
 * email on record (a phone-only account), the account is closed (its email is
 * the reserved placeholder), and, off production, the account's address is not
 * on the recipient allow-list.
 */
export const ISSUE_REPORT_OUTBOX_SKIP_REASONS = [
  'cancelled_by_admin',
  'report_missing',
  'account_missing',
  'no_account_email',
  'account_closed',
  'recipient_not_allowlisted',
] as const;
export type IssueReportOutboxSkipReason = (typeof ISSUE_REPORT_OUTBOX_SKIP_REASONS)[number];

/**
 * Every row's idempotency key is this prefix plus the row id, enforced by a
 * CHECK on the row itself (SR-5): the key can never be rebuilt or differ from
 * the id, so a reaped row is retried only with its own key.
 */
export const ISSUE_REPORT_OUTBOX_KEY_PREFIX = 'issue-report:';

/** The idempotency key of an outbox row. */
export function issueReportOutboxIdempotencyKey(outboxId: string): string {
  return `${ISSUE_REPORT_OUTBOX_KEY_PREFIX}${outboxId}`;
}

/**
 * The dead-letter marker the reaper writes at the maximum attempts. Equal to
 * DEAD_LETTER_MARKER of the admin Jobs and queues repository (pinned by the
 * migration text test), so the page counts this queue's dead letters too.
 */
export const ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER = 'dead-letter: max attempts';

/** What the reaper writes when it returns a row whose lease ran out. */
export const ISSUE_REPORT_OUTBOX_REAPED_MARKER = 'reaped: lease expired';

/**
 * The shape of `error_message`: codes only, never text from a provider, so no
 * address, subject or customer text can ever be stored there. Its `source` is
 * the migration's CHECK pattern byte for byte. A bracket expression with no
 * escape: the hyphen sits last, where it is a literal.
 */
export const ISSUE_REPORT_OUTBOX_ERROR_MESSAGE_PATTERN = /^[a-z0-9 _:.-]{1,120}$/;

/** Ceiling on the provider message id kept after a send. */
export const ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH = 200;

/**
 * The bounds the three functions refuse outside of (workplan §5). The values
 * the drain passes (lease 90 s, 5 attempts, batch 10) are the drain's own
 * constants in 1.3c and must sit inside these.
 */
export const ISSUE_REPORT_OUTBOX_MAX_BATCH = 50;
export const ISSUE_REPORT_OUTBOX_MIN_LEASE_SECONDS = 90;
export const ISSUE_REPORT_OUTBOX_MAX_ATTEMPTS_CEILING = 10;

/** The reaper's backoff before a returned row is due again: least(900, 30 * 2^attempts) seconds. */
export const ISSUE_REPORT_OUTBOX_BACKOFF_BASE_SECONDS = 30;
export const ISSUE_REPORT_OUTBOX_BACKOFF_CEILING_SECONDS = 900;

/** True when `code` fits the `error_message` CHECK. Used before any write, so a bad code never reaches the database. */
export function isIssueReportOutboxErrorCode(code: string): boolean {
  return ISSUE_REPORT_OUTBOX_ERROR_MESSAGE_PATTERN.test(code);
}

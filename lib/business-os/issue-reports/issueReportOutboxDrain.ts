// lib/business-os/issue-reports/issueReportOutboxDrain.ts
//
// Issue reporting slice 1.3c (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
// §11, §14.5, §16, §17 with SA RC-1, RC-2, RC-3, RC-5, RC-6, RC-9, RC-13, Q3, Q5,
// Q11; requirement CR-2, CR-6, CR-8, CR-9, SR-5, SR-11): one run of the drain
// of `public.issue_report_outbox`. It sends each stored problem report to the
// configured support mailbox, exactly once in the normal case and never lost.
// Slice 1.4b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md §6, D-2
// to D-7, SA RC-6, RC-7, RC-8, RC-9, RC-11, RC-12, Q-S1 Option W) adds the
// second kind, `acknowledgement`: the customer's "We got it" email, sent to
// the account's own login email in its language (THE ACKNOWLEDGEMENT below).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE RUN (durable-queue-drain step 5)
//
//   reap    rows whose runner died go back to `pending` with a backoff, or are
//           dead-lettered at MAX_ATTEMPTS (the SQL reaper)
//   config  the support address, read ONCE per run from the `support_email`
//           setting (slice 1.3d, SA ruling A′), on every run, before the due
//           check, so `configured` is probeable with an empty queue. From
//           that one result, one readiness check PER KIND (1.4b §6.1): the
//           support email needs the address, the allow-list and the sender
//           (RC-2); the acknowledgement needs the address and the sender, not
//           the allow-list, because there the address is a Reply-To (D-7). A
//           kind that is not ready is not claimed, so its rows wait with their
//           attempts untouched; per not-ready kind, an alert line (with its
//           `kind`) and `notConfigured: 1` only when a row of that kind is
//           due, a quiet info line otherwise (RC-1, RC-8). No kind ready: the
//           run ends there. `configured` keeps its 1.3 meaning, the support
//           email's readiness, which is also "every kind ready" (support
//           readiness checks everything the acknowledgement checks; RC-8 pins it)
//   claim   a batch of due rows of the READY kinds, FOR UPDATE SKIP LOCKED, so
//           two overlapping runs never take the same row
//   send    one row at a time, dispatched on its kind by an exhaustive
//           `switch` (RC-11); every write after it is a compare-and-set on the
//           claimed row (id, this runner, `processing`)
//   audit   one bounded flush at the end (`logAndFlush`, never rejects)
//
// TENANT ISOLATION (tenant-isolation-guard step 6, CO-5). The claim crosses
// every account; everything after it is keyed on the CLAIMED row's own
// `report_id` and `user_id`, never on anything else: the report is read with
// `findByIdForUser(row.report_id, row.user_id)` and the login email with
// `findUserIdentity(row.user_id)`. The acknowledgement reads the report FIRST
// (RC-7): that read binds the row to its report, so a row whose `user_id` is
// not its report's owner reads as `report_missing` and is skipped before any
// identity read. Its recipient is only ever the identity of `row.user_id`; its
// two language reads are keyed on `row.user_id` too.
//
// WHO MAY RUN THIS (RC-6). The reaper and the admin Retry are safe only while
// every runner is provably dead when the 90 s lease ends. So this function is
// called only by the cron route `app/api/cron/issue-reports/route.ts` and by
// `lib/admin/jobs/runQueueDrain.ts` (Drain now), both awaited inside routes
// that export `maxDuration = 60`. Never from the submit route, never fired and
// forgotten. `app/api/cron/__tests__/drainLeaseInvariant.guard.test.ts` pins it.
//
// THE SUPPORT EMAIL'S SEND (§11.3, §14.5). `kind: 'transactional'`, to the configured support
// address alone, from `AgentPilot <platform sender>`, `replyTo` the reporter's
// live login email only when it is usable (not null, not the `.invalid`
// placeholder of a closed account, RC-3), no `ownerUserId` (it would present
// the mail as sent by the business), the row's own idempotency key (read,
// never rebuilt), a 4 s timeout, and `redactRecipientInLogs: true` so the
// transport masks the address in its own lines.
//
// THE PAYLOAD UNDER ONE KEY MUST NOT CHANGE BETWEEN ATTEMPTS (RC-4, QA 1.3b
// EC-B). The provider compares the payload of a repeated idempotency key. The
// render is deterministic, but two inputs come from the environment: the logo
// URL in the HTML (`NEXT_PUBLIC_APP_URL`, through the platform branding) and
// the From header (`RESEND_FROM_EMAIL`). If either changes between two attempts
// of one row, the provider answers `invalid_idempotent_request`, mapped below to
// a final `failed` (`idempotency_conflict`). So change those two variables only
// while this queue is empty, or Retry the failed rows afterwards on Jobs &
// queues; a Retry after the key window ends sends a fresh copy. The same
// applies to the reporter changing their login email between two attempts
// (risk K-3).
//
// The recipient is in that payload too, and since slice 1.3d it comes from the
// admin-editable `support_email` setting (1.3d K-3, SA RC-6). Change it only
// while this queue has no row between attempts. A row that ends
// `idempotency_conflict` is recovered by restoring the previous value and
// Retrying, or by Retrying after the provider's key window: a Retry reuses the
// row's own key, so inside the window it conflicts again.
//
// THE ACKNOWLEDGEMENT (1.4b §6.3, §7). Per row, in this order: the report
// (RC-7, first), the login email (`none` → skipped `no_account_email`, a
// closed account's `.invalid` placeholder → skipped `account_closed`, D-2,
// D-3), then the recipient allow-list for that one address
// (`checkOutboundRecipients`, pure; refused → skipped
// `recipient_not_allowlisted`, logged at warn, RC-9, D-5), and only then the
// language (RC-6): `business_profiles.language` first, and
// `user_preferences.preferred_language` ONLY when the profile gives no usable
// value, through `resolveUserLanguage`; `he` is written in Hebrew, `en`, `es`
// and nothing stored in English (Q-B2). The send: `kind: 'transactional'`, to
// that address alone, from the platform sender, `replyTo` the support address,
// the row's own key, the same timeout, `redactRecipientInLogs: true`, no
// `ownerUserId`. Skips are not audited (SA Q-S5); the row keeps the reason.
//
// WHY A FAILED LANGUAGE READ RETRIES INSTEAD OF FALLING BACK TO ENGLISH (D-6).
// The language is part of the payload under the row's key. If the provider
// accepted an English attempt (a timeout after acceptance, say) and a retry
// then rendered Hebrew, the row would end `idempotency_conflict` with the
// customer already holding the email. So an error on a read that decides the
// language is a retryable `read_failed`, retried until the read succeeds or
// the dead letter. This deliberately differs from the plan-cancel email,
// which sends once with no idempotency key and may fall back.
//
// THE ACKNOWLEDGEMENT'S PAYLOAD UNDER ONE KEY (K-1, RC-12). Its inputs that can
// change between two attempts of one row: the customer's login email, the two
// language columns, the `support_email` setting (Reply-To and the write-to-us
// line), the sender (`RESEND_FROM_EMAIL`) and the logo URL
// (`NEXT_PUBLIC_APP_URL`). A change between attempts makes the provider refuse
// (`idempotency_conflict` → `failed`); it can never cause a second email.
// Recovery is the same as for the support email: Retry after the key window.
//
// AN UNREADABLE SETTING AND THE ACKNOWLEDGEMENT (SA Q-S1, Option W). The
// support address is printed in mail the customer keeps and is part of the
// payload, so on `read_error` acknowledgement rows wait too, attempts unspent,
// with their own alert line (`kind: 'acknowledgement'`) when one is due.
//
// ATTEMPTS AND THE DEAD LETTER (§5.4, §11.4, QA 1.3a EC-2). The claim bumps
// `attempts` and does not filter on it, so a row an admin Retried after it was
// dead-lettered is claimed with `attempts` above MAX_ATTEMPTS. That row gets
// exactly the one more try SA Q5 promised: it is sent, and a retryable failure
// on it, as on any try at or past MAX_ATTEMPTS, writes the dead-letter marker
// instead of going back to `pending`. So no row is ever retried past the
// maximum by the runner, and the reaper does the same for a crashed try.
//
// `blocked` BECOMES `failed`, NOT `skipped` (RC-2). The transport header asks
// callers to close a blocked send as skipped, because a retry gives the same
// answer. Here it is a backstop only (the allow-list is checked before any
// claim for the support email, and per row before the send for the
// acknowledgement), and a `failed` row can be Retried by an admin once the
// configuration is fixed, where a skipped one cannot.
//
// A THROW INSIDE ONE ROW leaves it `processing` for the reaper (the lead
// replies precedent) and the run goes on to the next row.
//
// LOGS AND AUDIT carry ids, the reference, codes and counts only: never the
// message, the page, an email address, the subject, or (audit) a delivery code
// (RC-9). The support address is never logged by this module. Acknowledgement
// lines also carry `language` (rendered: en / he), `languageResolved`
// (en / es / he) and `languageSource`, so a wrong language is traceable and
// the Spanish cases can be counted (RC-6).
// ─────────────────────────────────────────────────────────────────────────────
//
// SERVER-ONLY. No backslash escape appears in this file: lib/ is scanned by
// Tailwind.

import 'server-only';

import { randomUUID } from 'crypto';
import { AUDIT_EVENTS, EVENT_METADATA } from '@/lib/audit/events';
import type { AuditLogInput } from '@/lib/audit/types';
import { logAndFlush } from '@/lib/audit/boundedAuditFlush';
import { createLogger } from '@/lib/logger';
import { sendEmail, type SendEmailResult } from '@/lib/notifications/emailTransport';
import { issueReportRepository } from '@/lib/repositories/IssueReportRepository';
import { issueReportOutboxRepository } from '@/lib/repositories/IssueReportOutboxRepository';
import { authAccountRepository } from '@/lib/repositories/AuthAccountRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import type { IssueReport, IssueReportOutboxRow } from '@/lib/repositories/types';
import {
  issueReportAccountEmailState,
  issueReportAdminPath,
  renderIssueReportSupportEmail,
} from '@/lib/email/templates/issue-report-support';
import { platformUrl } from '@/lib/utils/origins';
import {
  issueReportAcknowledgementLanguageFor,
  renderIssueReportAcknowledgementEmail,
} from '@/lib/email/templates/issue-report-acknowledgement';
import { checkOutboundRecipients } from '@/lib/email/recipientAllowList';
import { supportEmailConfig } from '@/lib/business-os/issue-reports/issueReportSupportConfig';
import { acknowledgementConfig } from '@/lib/business-os/issue-reports/issueReportAcknowledgementConfig';
import { resolveSupportEmail } from '@/lib/business-os/supportEmail';
import { normalizeLanguage, resolveUserLanguage } from '@/lib/business-os/userLanguage';
import {
  ISSUE_REPORT_OUTBOX_BACKOFF_BASE_SECONDS,
  ISSUE_REPORT_OUTBOX_BACKOFF_CEILING_SECONDS,
  ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER,
  type IssueReportOutboxKind,
  type IssueReportOutboxSkipReason,
} from '@/lib/business-os/issue-reports/issueReportOutboxModel';

const logger = createLogger({ module: 'IssueReportOutboxDrain' });

/**
 * The run's constants (§11.1, SA Q11). The lease is above the routes' 60 s
 * `maxDuration` and is the lease Jobs & queues assumes; 10 sends at 4 s each
 * fit inside 60 s with room for the reads. Each sits inside the bounds the
 * SQL functions refuse outside of (issueReportOutboxModel.ts).
 */
export const ISSUE_REPORT_DRAIN_LEASE_SECONDS = 90;
export const ISSUE_REPORT_DRAIN_MAX_ATTEMPTS = 5;
export const ISSUE_REPORT_DRAIN_BATCH = 10;
export const ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS = 4_000;

/**
 * The kinds this drain sends, each with its own readiness check and delivery
 * branch (1.4b §6.1). Explicit, separate from the model's list: a kind enters
 * here only together with its branch in `deliver`.
 */
const DRAIN_KINDS: readonly IssueReportOutboxKind[] = ['support_email', 'acknowledgement'];

type AuditAction =
  | typeof AUDIT_EVENTS.BOS_ISSUE_REPORT_EMAILED
  | typeof AUDIT_EVENTS.BOS_ISSUE_REPORT_EMAIL_FAILED
  | typeof AUDIT_EVENTS.BOS_ISSUE_REPORT_ACKNOWLEDGED
  | typeof AUDIT_EVENTS.BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED;

/**
 * Per kind: the words of its log lines and its two audit events (§11, SA
 * Q-S3). The log messages of the support email are the 1.3 ones, unchanged.
 */
const KIND_WORDS: Readonly<Record<IssueReportOutboxKind, { noun: string; waiting: string; sent: AuditAction; failed: AuditAction }>> = {
  support_email: {
    noun: 'Issue report support email',
    waiting: 'due reports wait in the outbox',
    sent: AUDIT_EVENTS.BOS_ISSUE_REPORT_EMAILED,
    failed: AUDIT_EVENTS.BOS_ISSUE_REPORT_EMAIL_FAILED,
  },
  acknowledgement: {
    noun: 'Issue report acknowledgement',
    waiting: 'due acknowledgements wait in the outbox',
    sent: AUDIT_EVENTS.BOS_ISSUE_REPORT_ACKNOWLEDGED,
    failed: AUDIT_EVENTS.BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED,
  },
};

/**
 * The codes the drain writes to `error_message` (§11.4). Each fits the
 * column's shape; the repository replaces anything that does not (RC-8).
 */
export const ISSUE_REPORT_DRAIN_CODES = {
  READ_FAILED: 'read_failed',
  IDEMPOTENCY_CONFLICT: 'idempotency_conflict',
  SEND_FAILED_PREFIX: 'send_failed: ',
  BLOCKED_PREFIX: 'blocked: ',
  OTHER: 'other',
} as const;

/** Transport refusals that a retry would meet again: final for the drain (§11.4). */
const FINAL_TRANSPORT_ERRORS: ReadonlySet<string> = new Set([
  'idempotency_unsupported',
  'invalid_idempotency_key',
  'invalid_timeout_ms',
]);

/** The provider's answer to the same key with a different payload (§11.4, EC-B). */
const PROVIDER_IDEMPOTENCY_CONFLICT = 'invalid_idempotent_request';

/** What one run did. Every key is a §12 count of the job registry. */
export interface IssueReportDrainResult {
  reaped: number;
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  deadLettered: number;
  skipped: number;
  leaseLost: number;
  /** 1 when the configuration was ready this run, else 0 (RC-1). Never colours the job. */
  configured: number;
  /** 1 when the configuration was not ready AND a row was due (RC-1). Amber on Jobs & queues. */
  notConfigured: number;
}

const emptyResult = (): IssueReportDrainResult => ({
  reaped: 0,
  claimed: 0,
  sent: 0,
  retried: 0,
  failed: 0,
  deadLettered: 0,
  skipped: 0,
  leaseLost: 0,
  configured: 0,
  notConfigured: 0,
});

/** The backoff before a row is due again: min(900, 30 * 2^attempts) seconds (§11.1). */
export function issueReportRetryDelaySeconds(attempts: number, retryAfterSeconds?: number): number {
  const exponent = Math.min(Math.max(0, attempts), 10);
  const backoff = Math.min(
    ISSUE_REPORT_OUTBOX_BACKOFF_CEILING_SECONDS,
    ISSUE_REPORT_OUTBOX_BACKOFF_BASE_SECONDS * 2 ** exponent
  );
  // RC-5: the provider may lengthen a wait, but never past the ceiling, so the
  // whole retry span stays inside the hour the key may be relied on.
  const providerWait =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? Math.min(retryAfterSeconds, ISSUE_REPORT_OUTBOX_BACKOFF_CEILING_SECONDS)
      : 0;
  return Math.max(backoff, providerWait);
}

/** A reduced error for a log line: code and message only, never `details`. */
function reduced(err: unknown): { code?: string; message: string } {
  const record = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  return {
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
    message: typeof record.message === 'string' ? record.message : 'unknown error',
  };
}

/** How one transport result is closed (§11.4). */
type SendVerdict =
  | { kind: 'sent'; externalRef: string | null }
  | { kind: 'final'; code: string }
  | { kind: 'retryable'; code: string; retryAfterSeconds?: number };

export function classifyIssueReportSend(result: SendEmailResult): SendVerdict {
  if (result.sent) return { kind: 'sent', externalRef: result.providerMessageId ?? null };
  if (result.blocked) return { kind: 'final', code: `${ISSUE_REPORT_DRAIN_CODES.BLOCKED_PREFIX}${result.blocked}` };
  if (typeof result.error === 'string' && FINAL_TRANSPORT_ERRORS.has(result.error)) {
    return { kind: 'final', code: result.error };
  }
  if (result.providerErrorCode === PROVIDER_IDEMPOTENCY_CONFLICT) {
    return { kind: 'final', code: ISSUE_REPORT_DRAIN_CODES.IDEMPOTENCY_CONFLICT };
  }
  const detail =
    result.providerErrorCode === 'timeout'
      ? 'timeout'
      : typeof result.providerStatus === 'number'
        ? String(result.providerStatus)
        : result.providerErrorCode ?? ISSUE_REPORT_DRAIN_CODES.OTHER;
  return {
    kind: 'retryable',
    code: `${ISSUE_REPORT_DRAIN_CODES.SEND_FAILED_PREFIX}${detail}`,
    ...(typeof result.retryAfterSeconds === 'number' ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
  };
}

/**
 * Drain the issue report outbox once. Called with no arguments by the cron
 * route and by Drain now (RC-6). Resolves with the counts; rejects only when
 * the claim itself fails, so the run is recorded as failed rather than as an
 * empty success.
 */
export async function drainIssueReportOutbox(): Promise<IssueReportDrainResult> {
  const runnerId = randomUUID();
  const result = emptyResult();
  const auditEntries: AuditLogInput[] = [];

  // 1. Reap first, so a row a dead run held is eligible in this same run.
  const reap = await issueReportOutboxRepository.reapStale(
    ISSUE_REPORT_DRAIN_LEASE_SECONDS,
    ISSUE_REPORT_DRAIN_MAX_ATTEMPTS
  );
  if (reap.error) {
    // The reaper is a safety net: a failure is logged and the claim still runs.
    logger.error({ runnerId, err: reduced(reap.error), code: 'reap_failed' }, 'Issue report outbox reap failed');
  } else {
    result.reaped = reap.data ?? 0;
  }

  // 2. The configuration (RC-1, RC-2). One read of the setting per run, never
  // per row, and before the due check (1.3d). Never logged: only its code.
  // 1.4b §6.1: one readiness check per kind, both pure, from that one result.
  const resolved = await resolveSupportEmail(logger, { runnerId });
  const configs: DrainConfigs = {
    support_email: supportEmailConfig(resolved),
    acknowledgement: acknowledgementConfig(resolved),
  };
  // `configured` keeps its 1.3 meaning: the support email's readiness (RC-8).
  if (configs.support_email.ok) result.configured = 1;

  const readyKinds: IssueReportOutboxKind[] = [];
  for (const kind of DRAIN_KINDS) {
    const config = configs[kind];
    if (config.ok) {
      readyKinds.push(kind);
      continue;
    }
    // RC-8: the due check is per not-ready kind, so each alert line is accurate.
    const due = await issueReportOutboxRepository.hasDue([kind]);
    if (due.error || due.data) {
      // A failed due check is treated as "something may wait": alert rather than stay quiet.
      result.notConfigured = 1;
      logger.error(
        { runnerId, kind, code: config.code, alert: true, dueCheck: due.error ? 'failed' : 'due' },
        `${KIND_WORDS[kind].noun} is not configured; ${KIND_WORDS[kind].waiting}`
      );
    } else {
      logger.info({ runnerId, kind, code: config.code }, `${KIND_WORDS[kind].noun} is not configured; nothing waits`);
    }
  }
  if (readyKinds.length === 0) return result;

  // 3. Claim the ready kinds only.
  const claim = await issueReportOutboxRepository.claimDue(runnerId, ISSUE_REPORT_DRAIN_BATCH, readyKinds);
  if (claim.error || !claim.data) {
    logger.error({ runnerId, err: reduced(claim.error), code: 'claim_failed' }, 'Issue report outbox claim failed');
    throw new Error('Issue report outbox claim failed');
  }
  result.claimed = claim.data.length;

  // 4. One row at a time.
  for (const row of claim.data) {
    try {
      await deliver(row, runnerId, configs, result, auditEntries);
    } catch (err) {
      // Deliberately left `processing`: the reaper owns that decision.
      logger.error(
        { runnerId, outboxId: row.id, userId: row.user_id, err: reduced(err) },
        'Issue report outbox row threw; leaving it to the reaper'
      );
    }
  }

  // 5. One bounded flush; never rejects (an empty list does nothing).
  await logAndFlush(auditEntries, logger, {
    reason: 'issue report outbox drain',
    continues: 'the drain result stands',
  });

  return result;
}

type SupportConfig = ReturnType<typeof supportEmailConfig>;
type AcknowledgementConfig = ReturnType<typeof acknowledgementConfig>;
type ReadySupportConfig = Extract<SupportConfig, { ok: true }>;
type ReadyAcknowledgementConfig = Extract<AcknowledgementConfig, { ok: true }>;

/** One readiness result per kind, from the run's one read of the setting (§6.1). */
interface DrainConfigs {
  support_email: SupportConfig;
  acknowledgement: AcknowledgementConfig;
}

/**
 * Dispatch one claimed row on its kind (RC-11). The `never` check makes a kind
 * added to the model without a branch here fail the typecheck; at runtime an
 * impossible kind, or a kind claimed while not ready, throws, and the row is
 * left `processing` for the reaper.
 */
async function deliver(
  row: IssueReportOutboxRow,
  runnerId: string,
  configs: DrainConfigs,
  result: IssueReportDrainResult,
  auditEntries: AuditLogInput[]
): Promise<void> {
  switch (row.kind) {
    case 'support_email': {
      const config = configs.support_email;
      if (!config.ok) throw new Error('Issue report outbox: support_email row claimed while not ready');
      await deliverSupportEmail(row, runnerId, config, result, auditEntries);
      return;
    }
    case 'acknowledgement': {
      const config = configs.acknowledgement;
      if (!config.ok) throw new Error('Issue report outbox: acknowledgement row claimed while not ready');
      await deliverAcknowledgement(row, runnerId, config, result, auditEntries);
      return;
    }
    default: {
      const unhandled: never = row.kind;
      throw new Error(`Issue report outbox: no delivery branch for kind ${String(unhandled)}`);
    }
  }
}

/** The row's log fields: ids, the kind and the attempts, never a value. */
function rowLogOf(row: IssueReportOutboxRow, runnerId: string): Record<string, unknown> {
  return { runnerId, outboxId: row.id, reportId: row.report_id, userId: row.user_id, kind: row.kind, attempts: row.attempts };
}

/** The support email of one row (1.3c §11.3), unchanged by 1.4b apart from the shared closing. */
async function deliverSupportEmail(
  row: IssueReportOutboxRow,
  runnerId: string,
  config: ReadySupportConfig,
  result: IssueReportDrainResult,
  auditEntries: AuditLogInput[]
): Promise<void> {
  const rowLog = rowLogOf(row, runnerId);

  // CO-5: the claimed row's own ids, never anything else.
  const report = await issueReportRepository.findByIdForUser(row.report_id, row.user_id);
  if (report.error) {
    await closeRetryable(row, runnerId, ISSUE_REPORT_DRAIN_CODES.READ_FAILED, undefined, null, result, auditEntries, rowLog);
    return;
  }
  if (!report.data) {
    await closeSkipped(row, runnerId, 'report_missing', result, rowLog);
    return;
  }

  const identity = await authAccountRepository.findUserIdentity(row.user_id);
  if (identity.error) {
    await closeRetryable(row, runnerId, ISSUE_REPORT_DRAIN_CODES.READ_FAILED, undefined, report.data.reference, result, auditEntries, rowLog);
    return;
  }
  if (!identity.data) {
    await closeSkipped(row, runnerId, 'account_missing', result, rowLog);
    return;
  }

  const emailState = issueReportAccountEmailState(identity.data.email);
  // Admin side D-21: the one link, to this report on the admin page, built from
  // the reference alone so it is the same on every attempt of this row. The
  // origin is `platformUrl`, which already feeds the logo (see the payload note
  // at the top): change it only while this queue has no row between attempts.
  const email = renderIssueReportSupportEmail({
    report: emailReportOf(report.data),
    accountEmail: identity.data.email,
    adminReportUrl: platformUrl(issueReportAdminPath(report.data.reference)),
  });

  const sendResult = await sendEmail({
    kind: 'transactional',
    to: [config.address],
    from: config.from,
    ...(emailState.kind === 'usable' ? { replyTo: emailState.address } : {}),
    subject: email.subject,
    html: email.html,
    text: email.text,
    idempotencyKey: row.idempotency_key,
    timeoutMs: ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS,
    redactRecipientInLogs: true,
  });

  await closeSend(row, runnerId, sendResult, report.data.reference, result, auditEntries, rowLog);
}

/**
 * The customer's acknowledgement of one row (1.4b §6.3). The order is the
 * point: the report first (RC-7), the identity, the per-row allow-list, and
 * only then the language reads (RC-6), so a refused row costs no language read.
 */
async function deliverAcknowledgement(
  row: IssueReportOutboxRow,
  runnerId: string,
  config: ReadyAcknowledgementConfig,
  result: IssueReportDrainResult,
  auditEntries: AuditLogInput[]
): Promise<void> {
  const rowLog = rowLogOf(row, runnerId);

  // RC-7: this read binds the row to its report (both ids filter), so a row
  // whose user_id is not its report's owner stops here, before any identity read.
  const report = await issueReportRepository.findByIdForUser(row.report_id, row.user_id);
  if (report.error) {
    await closeRetryable(row, runnerId, ISSUE_REPORT_DRAIN_CODES.READ_FAILED, undefined, null, result, auditEntries, rowLog);
    return;
  }
  if (!report.data) {
    await closeSkipped(row, runnerId, 'report_missing', result, rowLog);
    return;
  }
  const reference = report.data.reference;

  // CR-2, D-4: the recipient is the live login email of the claimed row's own user_id, only.
  const identity = await authAccountRepository.findUserIdentity(row.user_id);
  if (identity.error) {
    await closeRetryable(row, runnerId, ISSUE_REPORT_DRAIN_CODES.READ_FAILED, undefined, reference, result, auditEntries, rowLog);
    return;
  }
  if (!identity.data) {
    await closeSkipped(row, runnerId, 'account_missing', result, rowLog);
    return;
  }

  // D-2, D-3: the same classifier the support email uses, so its "no email on record" and this skip agree.
  const emailState = issueReportAccountEmailState(identity.data.email);
  if (emailState.kind === 'none') {
    await closeSkipped(row, runnerId, 'no_account_email', result, rowLog);
    return;
  }
  if (emailState.kind === 'closed') {
    await closeSkipped(row, runnerId, 'account_closed', result, rowLog);
    return;
  }

  // D-5: the recipient differs per row, so the transport's own pure check runs per row,
  // before the send; a refusal is a skip (a retry gets the same answer), logged at warn (RC-9).
  if (!checkOutboundRecipients([emailState.address]).allowed) {
    await closeSkipped(row, runnerId, 'recipient_not_allowlisted', result, rowLog);
    return;
  }

  // RC-6: read only the column that decides the answer. D-6: a failed deciding read retries.
  const profileLanguage = await businessProfileRepository.findLanguage(row.user_id);
  if (profileLanguage.error) {
    await closeRetryable(row, runnerId, ISSUE_REPORT_DRAIN_CODES.READ_FAILED, undefined, reference, result, auditEntries, rowLog);
    return;
  }
  let preferredLanguage: string | null = null;
  if (normalizeLanguage(profileLanguage.data) === null) {
    const preference = await userPreferencesRepository.findPreferredLanguage(row.user_id);
    if (preference.error) {
      await closeRetryable(row, runnerId, ISSUE_REPORT_DRAIN_CODES.READ_FAILED, undefined, reference, result, auditEntries, rowLog);
      return;
    }
    preferredLanguage = preference.data;
  }
  const resolvedLanguage = resolveUserLanguage({ profileLanguage: profileLanguage.data, preferredLanguage });
  const language = issueReportAcknowledgementLanguageFor(resolvedLanguage.language);
  const languageLog = {
    ...rowLog,
    language,
    languageResolved: resolvedLanguage.language,
    languageSource: resolvedLanguage.source,
  };

  const email = renderIssueReportAcknowledgementEmail({ reference, supportEmail: config.supportAddress, language });

  const sendResult = await sendEmail({
    kind: 'transactional',
    to: [emailState.address],
    from: config.from,
    replyTo: config.supportAddress,
    subject: email.subject,
    html: email.html,
    text: email.text,
    idempotencyKey: row.idempotency_key,
    timeoutMs: ISSUE_REPORT_DRAIN_SEND_TIMEOUT_MS,
    redactRecipientInLogs: true,
  });

  await closeSend(row, runnerId, sendResult, reference, result, auditEntries, languageLog);
}

/** Close a row after its send, per §11.4, with the kind's own words and audit events. */
async function closeSend(
  row: IssueReportOutboxRow,
  runnerId: string,
  sendResult: SendEmailResult,
  reference: string,
  result: IssueReportDrainResult,
  auditEntries: AuditLogInput[],
  rowLog: Record<string, unknown>
): Promise<void> {
  const words = KIND_WORDS[row.kind];
  const verdict = classifyIssueReportSend(sendResult);
  const providerStatus = sendResult.providerStatus ?? null;

  if (verdict.kind === 'sent') {
    const write = await issueReportOutboxRepository.markSent(row.id, runnerId, verdict.externalRef);
    if (!recorded(write, rowLog, result, 'sent')) return;
    result.sent += 1;
    logger.info({ ...rowLog, reference, outcome: 'sent' }, `${words.noun} sent`);
    auditEntries.push(auditEntry(words.sent, row, reference));
    return;
  }

  if (verdict.kind === 'final') {
    const write = await issueReportOutboxRepository.markFailed(row.id, runnerId, verdict.code);
    if (!recorded(write, rowLog, result, 'failed')) return;
    result.failed += 1;
    logger.warn(
      { ...rowLog, reference, outcome: 'failed', errorCode: verdict.code, providerStatus },
      `${words.noun} refused; closed as failed`
    );
    auditEntries.push(auditEntry(words.failed, row, reference));
    return;
  }

  await closeRetryable(row, runnerId, verdict.code, verdict.retryAfterSeconds, reference, result, auditEntries, {
    ...rowLog,
    providerStatus,
  });
}

/**
 * A retryable failure: back to `pending` with the backoff, or, on a try at or
 * past MAX_ATTEMPTS, the dead-letter marker (§5.4, §11.4, QA 1.3a EC-2).
 */
async function closeRetryable(
  row: IssueReportOutboxRow,
  runnerId: string,
  code: string,
  retryAfterSeconds: number | undefined,
  reference: string | null,
  result: IssueReportDrainResult,
  auditEntries: AuditLogInput[],
  rowLog: Record<string, unknown>
): Promise<void> {
  const words = KIND_WORDS[row.kind];
  if (row.attempts >= ISSUE_REPORT_DRAIN_MAX_ATTEMPTS) {
    const write = await issueReportOutboxRepository.markFailed(row.id, runnerId, ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER);
    if (!recorded(write, rowLog, result, 'dead_lettered')) return;
    result.deadLettered += 1;
    logger.warn({ ...rowLog, reference, outcome: 'dead_lettered', errorCode: code }, `${words.noun} dead-lettered`);
    auditEntries.push(auditEntry(words.failed, row, reference));
    return;
  }
  const delaySeconds = issueReportRetryDelaySeconds(row.attempts, retryAfterSeconds);
  const nextAttemptAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
  const write = await issueReportOutboxRepository.markRetry(row.id, runnerId, code, nextAttemptAt);
  if (!recorded(write, rowLog, result, 'retried')) return;
  result.retried += 1;
  logger.warn({ ...rowLog, reference, outcome: 'retried', errorCode: code, delaySeconds }, `${words.noun} will be retried`);
}

/**
 * Closed with no send. Not audited (SA Q-S5): the row keeps the reason. RC-9:
 * `recipient_not_allowlisted` is logged at warn, because on a customer-facing
 * deployment it would be the only trace of a misconfigured allow-list.
 */
async function closeSkipped(
  row: IssueReportOutboxRow,
  runnerId: string,
  reason: IssueReportOutboxSkipReason,
  result: IssueReportDrainResult,
  rowLog: Record<string, unknown>
): Promise<void> {
  const write = await issueReportOutboxRepository.markSkipped(row.id, runnerId, reason);
  if (!recorded(write, rowLog, result, 'skipped')) return;
  result.skipped += 1;
  const line = { ...rowLog, outcome: 'skipped', errorCode: reason };
  const message = `${KIND_WORDS[row.kind].noun} skipped`;
  if (reason === 'recipient_not_allowlisted') logger.warn(line, message);
  else logger.info(line, message);
}

/**
 * True when the compare-and-set changed the row. A lost lease is counted and
 * logged at warn ("lease lost or row removed"): the row belongs to whoever
 * holds it now, or went with its report. A write error is logged and the row
 * stays `processing` for the reaper.
 */
function recorded(
  write: { data: boolean | null; error: Error | null },
  rowLog: Record<string, unknown>,
  result: IssueReportDrainResult,
  outcome: string
): boolean {
  if (write.error) {
    logger.error(
      { ...rowLog, outcome, err: reduced(write.error), code: 'write_failed' },
      'Issue report outbox write failed; the row is left to the reaper'
    );
    return false;
  }
  if (write.data !== true) {
    result.leaseLost += 1;
    logger.warn({ outboxId: rowLog.outboxId, runnerId: rowLog.runnerId, outcome }, 'Issue report outbox lease lost or row removed');
    return false;
  }
  return true;
}

/** The report fields the email shows, picked one by one. */
function emailReportOf(report: IssueReport) {
  return {
    reference: report.reference,
    user_id: report.user_id,
    page: report.page,
    area: report.area,
    environment: report.environment,
    category_hint: report.category_hint,
    created_at: report.created_at,
    message: report.message,
  };
}

/** §17 and 1.4b §11: ids, the reference, the kind and the attempts. Never a code (RC-9), an address or owner text. */
function auditEntry(action: AuditAction, row: IssueReportOutboxRow, reference: string | null): AuditLogInput {
  const meta = EVENT_METADATA[action];
  return {
    action,
    entityType: 'issue_report',
    entityId: row.report_id,
    userId: row.user_id,
    ...(reference ? { resourceName: reference } : {}),
    details: { reference, outbox_id: row.id, kind: row.kind, attempts: row.attempts },
    severity: meta?.severity,
  };
}

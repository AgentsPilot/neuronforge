// lib/business-os/issue-reports/issueReportContext.ts
//
// Business OS "Report an issue", M2 context (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-7, D-8, RC-8; SA OQ-S19 b;
// requirement §4.1, slices 2.1 to 2.3): the one shape of `issue_reports.context`.
//
// Two halves:
//   - the BROWSER part, sent in the submit body: device, ui, errors,
//     failedRequests, removed. Unknown keys are STRIPPED (2.1: "drops unknown
//     fields"); the outer body stays strict.
//   - the SERVER part, stamped by the route: appVersion, timezone, plan. A
//     browser cannot set them: the browser schema has no such keys, so a sent
//     value is stripped (D-7).
//
// `timezone: null` means "not set" (`user_preferences.timezone` is NULL). A
// timezone that could not be READ is left out entirely: unknown is not the
// same as not set (SA RC-8, the CLAUDE.md NULL-versus-unknown rule).
//
// SIZE: the caps below make the largest allowed context fit well under the
// 32 KiB CHECK of 20261137 (`ISSUE_REPORT_CONTEXT_MAX_BYTES`), even with
// four-byte characters everywhere: worst case about 27 KB of JSON, against a
// stored budget of ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES (leaving room for
// the spaces jsonb adds when it prints). A test builds that largest context.
//
// PURE and client-safe: zod and the model only. No backslash appears in this
// file (lib/ is scanned by Tailwind).

import { z } from 'zod';
import { ISSUE_REPORT_CONTEXT_MAX_BYTES } from '@/lib/business-os/issue-reports/issueReportModel';
import { stripControlCharacters } from '@/lib/business-os/issue-reports/issueReportRedact';

/** The six items the user may remove, in the form's order (2.3, mockup M-16). */
export const ISSUE_REPORT_REMOVABLE_KEYS = ['device', 'language', 'timezone', 'plan', 'errors', 'requests'] as const;
export type IssueReportRemovableKey = (typeof ISSUE_REPORT_REMOVABLE_KEYS)[number];

/** At most this many entries per buffer (OQ-S4, SR-18). */
export const ISSUE_REPORT_BUFFER_MAX = 10;

/** Only entries this recent are sent (§4.1: "within the last 15 minutes"). */
export const ISSUE_REPORT_BUFFER_WINDOW_MS = 15 * 60 * 1000;

/** Per-field caps, in code points. */
export const ISSUE_REPORT_CONTEXT_CAPS = {
  browser: 40,
  browserVersion: 16,
  os: 40,
  errorType: 40,
  errorMessage: 150,
  errorFrame: 80,
  errorFrames: 2,
  method: 8,
  path: 120,
  correlationId: 64,
  at: 24,
  appVersion: 40,
  timezone: 64,
  plan: 60,
} as const;

/**
 * The byte budget of the stored context, measured as UTF-8 JSON. Below the
 * table's 32 KiB CHECK so the spaces jsonb prints after `:` and `,` never
 * tip it over (RC-8).
 */
export const ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES = ISSUE_REPORT_CONTEXT_MAX_BYTES - 2768;

const codePoints = (value: string): number => Array.from(value).length;

/** A capped string with control characters removed (they would also bloat the JSON). */
const text = (max: number) =>
  z
    .string()
    .transform((value) => stripControlCharacters(value))
    .refine((value) => codePoints(value) <= max, { message: 'too_long' });

const isoTime = text(ISSUE_REPORT_CONTEXT_CAPS.at);

export const issueReportDeviceSchema = z.object({
  browser: text(ISSUE_REPORT_CONTEXT_CAPS.browser),
  browserVersion: text(ISSUE_REPORT_CONTEXT_CAPS.browserVersion),
  os: text(ISSUE_REPORT_CONTEXT_CAPS.os),
  deviceClass: z.enum(['desktop', 'tablet', 'mobile']),
  viewport: z.object({
    width: z.number().int().min(0).max(20000),
    height: z.number().int().min(0).max(20000),
  }),
});

export const issueReportUiSchema = z.object({
  language: z.enum(['en', 'he', 'es']),
  direction: z.enum(['ltr', 'rtl']),
});

export const issueReportErrorEntrySchema = z.object({
  type: text(ISSUE_REPORT_CONTEXT_CAPS.errorType),
  message: text(ISSUE_REPORT_CONTEXT_CAPS.errorMessage),
  frames: z.array(text(ISSUE_REPORT_CONTEXT_CAPS.errorFrame)).max(ISSUE_REPORT_CONTEXT_CAPS.errorFrames).optional(),
  at: isoTime,
});

export const issueReportRequestEntrySchema = z.object({
  method: text(ISSUE_REPORT_CONTEXT_CAPS.method),
  /** The path pattern, ids replaced; null for a request to another origin (SA RC-3 b). */
  path: text(ISSUE_REPORT_CONTEXT_CAPS.path).nullable(),
  otherOrigin: z.boolean(),
  /** null = a network error, no status. */
  status: z.number().int().min(0).max(999).nullable(),
  /** Only when the response already carried one (§4.1). */
  correlationId: text(ISSUE_REPORT_CONTEXT_CAPS.correlationId).nullable(),
  at: isoTime,
});

/** The browser half, as sent in the submit body. Unknown keys are stripped. */
export const issueReportBrowserContextSchema = z.object({
  device: issueReportDeviceSchema.optional(),
  ui: issueReportUiSchema.optional(),
  errors: z.array(issueReportErrorEntrySchema).max(ISSUE_REPORT_BUFFER_MAX).optional(),
  failedRequests: z.array(issueReportRequestEntrySchema).max(ISSUE_REPORT_BUFFER_MAX).optional(),
  removed: z
    .array(z.enum(ISSUE_REPORT_REMOVABLE_KEYS))
    .max(ISSUE_REPORT_REMOVABLE_KEYS.length)
    .refine((keys) => new Set(keys).size === keys.length, { message: 'duplicate' })
    .optional(),
});

export type IssueReportBrowserContext = z.infer<typeof issueReportBrowserContextSchema>;
export type IssueReportDevice = z.infer<typeof issueReportDeviceSchema>;
export type IssueReportErrorEntry = z.infer<typeof issueReportErrorEntrySchema>;
export type IssueReportRequestEntry = z.infer<typeof issueReportRequestEntrySchema>;

/** What the route stamps (never from the browser). Absent key = unknown (RC-8). */
export type IssueReportServerStamps = {
  appVersion?: string;
  /** null = "not set". */
  timezone?: string | null;
  /** null = no plan to name. */
  plan?: string | null;
};

/** The stored shape: the browser half plus the server stamps. */
export type IssueReportStoredContext = IssueReportBrowserContext & IssueReportServerStamps;

/** Which context key each removable item controls (D-8). */
export const ISSUE_REPORT_REMOVABLE_FIELD: Readonly<Record<IssueReportRemovableKey, keyof IssueReportStoredContext>> =
  Object.freeze({
    device: 'device',
    language: 'ui',
    timezone: 'timezone',
    plan: 'plan',
    errors: 'errors',
    requests: 'failedRequests',
  });

/**
 * Honour `removed` (D-8): every field whose item was removed is deleted. Run
 * by the browser before sending and by the route after stamping, so a removed
 * item is never stored even if one side forgets it. Returns a new object.
 */
export function applyIssueReportRemovals<T extends IssueReportStoredContext>(context: T): T {
  const out: Record<string, unknown> = { ...context };
  for (const key of context.removed ?? []) {
    delete out[ISSUE_REPORT_REMOVABLE_FIELD[key]];
  }
  if (Array.isArray(context.removed) && context.removed.length === 0) delete out.removed;
  return out as T;
}

/** UTF-8 bytes of the context as JSON. */
export function issueReportContextBytes(context: unknown): number {
  return new TextEncoder().encode(JSON.stringify(context)).length;
}

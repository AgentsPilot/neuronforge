# Workplan: Support Email Address from a System Parameter

> **Last Updated**: 2026-11-29

**Developer:** Dev
**Requirement:** [SUPPORT_EMAIL_CONFIG_REQUIREMENT.md](/docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md) (SE-1 to SE-14, SA conditions C-1 to C-10)
**Branch:** `feature/support-email-config`
**Date:** 2026-11-27
**Status:** Code Complete (awaiting SA code review)

## Overview

The support address is written in code today and used in seven places, U-1 to U-7. This workplan makes all seven read **one** `system_settings_config` key, `support_email`, through one pure parser. Server uses read through a resolver that never throws. Browser uses read through one client hook over the existing `GET /api/system-config`. The address stays in code as `DEFAULT_SUPPORT_EMAIL`, the fallback for a missing, empty, invalid or unreadable value. It is written in exactly one source file, and a rewritten pin proves it.

U-8, the plan-cancel email's support line, was added on 2026-11-28 by product owner decision, so eight uses read the parameter. No use is dropped. Every use is mapped in [Use Coverage](#use-coverage-u-1-to-u-8). One further finding, which is not the default address, is listed in [Open Points for SA and the User](#open-points-for-sa-and-the-user).

---

## Table of Contents

- [Analysis Summary](#analysis-summary)
- [Use Coverage (U-1 to U-8)](#use-coverage-u-1-to-u-8)
- [Callers Found](#callers-found)
- [Implementation Approach](#implementation-approach)
- [Signatures](#signatures)
- [Files to Create / Modify](#files-to-create--modify)
- [Test Plan](#test-plan)
- [Risks](#risks)
- [Open Points for SA and the User](#open-points-for-sa-and-the-user)
- [Estimate](#estimate)
- [Task List](#task-list)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## Analysis Summary

| Area | Finding (verified in code at `origin/main` 50033f89) |
|---|---|
| The literal | Only `lib/business-os/supportContact.ts` holds it, in `PLACEHOLDER_ERASURE_CONTACT` and `CONTACT_FORM_INBOX`. A repo-wide search outside `docs/` and test folders finds no other copy. |
| Importers of the two constants (non-test) | Exactly the seven U-files. |
| `{support}` placeholders | Rendered only by the U-files: `WithSupport` in `copyLine.tsx` (all `settings.account_delete.*` and `account_closure.*` keys), `stripeConnectExitCopy.ts` (`config.stripe.refused.*`) and the three email builders. Translations stay unchanged. |
| Read | `systemConfigRepository.getByKey` (`lib/repositories/SystemConfigRepository.ts`) returns `{ data: null, error: null }` for no row (PGRST116) and `{ data: null, error }` on failure. |
| Browser read route | `app/api/system-config/route.ts`, `CLIENT_READABLE_SYSTEM_CONFIG`, signed-in only, flat `{ [key]: value }` body. |
| Admin write | `app/api/admin/system-config/route.ts` PUT: `requireAdmin`, then the reserved, locked, padded, charset and dropped-key checks, then `setMultiple`. `setMultiple` writes one key at a time. There is no audit today. |
| Audit pattern | `audit()` helper in `app/api/admin/ui-config/route.ts`, non-blocking, `AUDIT_EVENTS.SYSTEM_CONFIG_CHANGED`. |
| Worker wiring | `runModuleExportWorker` takes injected ports (`ModuleExportWorkerDeps`). Production wiring is `moduleExportWorkerDeps.ts`, called only by `app/api/cron/data-export-modules/route.ts`. |
| `console.*` | None in any file this plan touches. No touched file imports from `lib/business-os/entitlements/`. |

---

## Use Coverage (U-1 to U-8)

Every use, its file, and the change that makes it read the parameter (SE-2, C-1).

| Use | File | Runs in | Change | Gets the address from |
|---|---|---|---|---|
| U-1 | `app/api/contact/route.ts` | Server | The import line and the `TEAM_INBOX` line only: `const TEAM_INBOX = (await resolveSupportEmail(logger, { messageId: savedMessage.id })).address;` The recipient guard stays inline and unchanged (C-7). | Resolver, once per submission |
| U-2 | `components/business-os/purge/DangerZonePanel.tsx` | Browser | `ErasureRequestContent` calls `useSupportEmail()` as its first statement, before the early returns (rules of hooks). The "Contact us" `href` uses it. The import and the `TEMP-ERASURE-CONTACT` comment are removed. | Hook |
| U-3 | `components/business-os/account-deletion/copyLine.tsx` | Browser | `WithSupport` calls `useSupportEmail()`. The mailto `href` and text use it, and `dir="ltr"` stays. The import and the marker comment are removed. `line()` is unchanged. | Hook |
| U-4 | `components/payments/stripeConnectExitCopy.ts` + caller `components/payments/StripeConnectStatus.tsx` | Browser | The file stays pure, with no imports left. `refusalLines(t, body, supportEmail)` and `contactLine(t, supportEmail)` take the address. `StripeConnectStatus` calls `useSupportEmail()` and passes it in. | Hook, via the caller |
| U-5 | `lib/business-os/account-deletion/deletionEmail.ts` | Server | `buildDeletionEmail(language, deletedAt, support)`: `support` becomes required, with no default. The import and the marker comment are removed. There is no production caller today. A future caller resolves the address. | Caller (test only today) |
| U-6 | `lib/business-os/data-export/exportRequestedEmail.ts` + caller `exportRequestedSend.ts` | Server | `ExportRequestedEmailInput.supportEmail: string` (required) feeds both the text and the HTML `notYou` line, for owner and admin. `exportRequestedSend.ts` adds `resolveSupportEmail(requestLogger, { requestId })` to its existing `Promise.all`. | Resolver, once per email |
| U-7 | `lib/business-os/data-export/moduleExportEmails.ts` (two uses: the part email's `notYou` and the `too_large` notice) + `moduleExportWorker.ts` + `moduleExportWorkerDeps.ts` | Server | `ModulePartEmailInput.supportEmail` and `ModuleNoticeEmailInput.supportEmail` are required, and `supportLink(address)` takes an argument. The worker gains a port, `supportEmail: () => Promise<string>`, resolved lazily **once per run** and shared by every email in the run. The deps file wires it to `resolveSupportEmail(log)`. | Resolver, once per run |
| U-8 | `lib/business-os/billing/planCancelEmail.ts` (the composer) + `planCancelEmailDeps.ts` (its wiring) + `lib/email/templates/plan-cancel.ts` (comment only) | Server | Added 2026-11-28 (product owner). `PlanCancelEmailDeps` gains a port, `supportEmail: () => Promise<string>`. The composer reads it beside its other lookups, under the same deadline, **only after** the unchanged sender gate passes, and passes it to the template as `supportAddress`. The sender gate and `sender_not_configured` are unchanged; the sender just no longer supplies the address shown. Both wirings (the routes and the reminder cron) set the port to `resolveSupportEmail(log)` through a small adapter, because the plan-cancel logger type has no `debug`. If the port ever broke its never-rejects contract, the line would keep the sender address it showed before, rather than failing the email. | Resolver, once per email |

No further use of the default address was found (SE-2, last sentence). U-8 is not a use of the default literal: it showed the platform sender. It was added to the scope by the product owner.

---

## Callers Found

Found with `git grep` across `app/`, `components/`, `lib/`, `hooks/`, `scripts/` and `tests/`.

| Function | Production callers | Test callers |
|---|---|---|
| `buildDeletionEmail` | **None** (SA confirmed: it stays in scope) | `lib/business-os/account-deletion/__tests__/deletionEmail.test.ts` |
| `buildExportRequestedEmail` | `lib/business-os/data-export/exportRequestedSend.ts:79`, which is called by `app/api/business-os/export-requests/route.ts:279` and `app/api/admin/users/[id]/export-sends/route.ts:333` | `lib/business-os/data-export/__tests__/exportRequestedEmail.test.ts`. Run indirectly by `exportRequestedSend.test.ts`, `app/api/business-os/export-requests/__tests__/route.test.ts`, `route.qa.test.ts` and `app/api/admin/users/[id]/export-sends/__tests__/route.test.ts` |
| `buildModulePartEmail` | `lib/business-os/data-export/moduleExportWorker.ts:641` | `moduleExportEmails.test.ts`, and `moduleExportWorker.test.ts` indirectly |
| `buildModuleNoticeEmail` | `lib/business-os/data-export/moduleExportWorker.ts:740` | Same as above |
| `runModuleExportWorker` / `moduleExportWorkerDeps` | `app/api/cron/data-export-modules/route.ts:60` (the only one, pinned by that route's suite) | `moduleExportWorker.test.ts` (fake deps); the cron route test mocks both |
| `refusalLines` | `components/payments/StripeConnectStatus.tsx:194`, `:198` | `components/payments/__tests__/stripeConnectExitCopy.test.ts` |
| `stripeExitLabel`, `removeMessageKey`, `STRIPE_REMOVE_BUTTON_KEY` | `StripeConnectStatus.tsx:422`, `:501`, `:504`, `:535`. **Unchanged:** they never use the address | `stripeConnectExitCopy.test.ts` |

`StripeConnectStatus` is mounted by `app/(protected)/payments/page.tsx` and by `components/business-os/settings/InvoiceSettingsSection.tsx`, which `ConfigurationDialog` renders under Business Setup, Payments. `ConfigurationDialog` itself does not import `stripeConnectExitCopy`, and its own disconnect-blocker list shows no address.

---

## Implementation Approach

### 1. One default, one parser: `lib/business-os/supportContact.ts` (SE-1, SE-3, SE-5, C-3, OQ-3, OQ-4)

- `PLACEHOLDER_ERASURE_CONTACT` and `CONTACT_FORM_INBOX` merge into `DEFAULT_SUPPORT_EMAIL`. The "separate on purpose" comment and the `TEMP-ERASURE-CONTACT` marker go. The header comment is rewritten: one default, read through the resolver (server) or the hook (browser) only.
- `SUPPORT_EMAIL_CONFIG_KEY = 'support_email'` lives here, not in the resolver, because the hook and the read route need it and the hook may not import server code.
- `parseSupportEmail(value)` is the one check, used by the resolver, the hook and the admin PUT. **The file keeps no imports** (OQ-3), so the parser cannot call Zod's `.email()` as the backed-up design did. It uses a hand-written pattern taken from Zod 3's own email pattern, minus the apostrophe, so it accepts the same set apart from apostrophes and quotes (see [Open Points](#open-points-for-sa-and-the-user), P-1). In order:
  1. `null` or `undefined` gives `empty`. Any other non-string (number, boolean, object, array) gives `invalid`.
  2. Trim. An empty or whitespace-only string gives `empty`.
  3. Longer than 254 characters gives `invalid`.
  4. Contains `,` `;` `<` `>` `"` `'`, or any whitespace or control character, gives `invalid` (lists, display names, double-encoded strings, inner spaces, line breaks).
  5. Not ASCII-only, or not exactly one `@`, gives `invalid`.
  6. Fails the address pattern (no leading or trailing dot, no `..` in the local part, domain labels of letters, digits and hyphens, an alphabetic top-level label of at least two letters) gives `invalid`.
  7. Otherwise `{ ok: true, address }`, trimmed, with letter case kept.
- **Tailwind hazard:** `lib/`, `components/` and `hooks/` are scanned by Tailwind. Regexes are written without backslash-plus-hex runs (character classes such as `[0-9]`, and control characters built from their code points), as `moduleExportEmails.ts` already does. `app/__tests__/tailwind-css-escape.guard.test.ts` is run.

### 2. Server resolver: `lib/business-os/supportEmail.ts` (SE-4, SE-12, C-2, OQ-2)

This adapts the backed-up `contactFormInbox.ts` (SA-approved, QA-passed), renamed to the support-email key:

- `import 'server-only'` (Jest maps it through `__mocks__/server-only.js`).
- One fresh `systemConfigRepository.getByKey(SUPPORT_EMAIL_CONFIG_KEY)` per call, with **no cache** (OQ-2).
- Never throws. `try`/`catch` around the whole read, so a thrown error is also `read_error`.
- Fallback reasons and levels: `missing` debug, `empty` debug, `invalid` warn, `read_error` error with `{ err }`. Every line carries `{ ...logContext, key: SUPPORT_EMAIL_CONFIG_KEY, reason }` and never an address. A configured read is not logged.
- The comment states the CLAUDE.md rule 4 bypass: `system_settings_config` is a global setting with no `user_id` column, and the key is a constant, never caller-supplied.
- Changed from the backup: the parser is imported from `supportContact.ts`, `null` reads as `empty` (OQ-4), and the logger is a structural type, so both a Pino child and the worker's structural logger fit.

### 3. Browser read: the existing GET (SE-10, C-5, C-6, OQ-1)

`app/api/system-config/route.ts` gains one category:

```typescript
const CLIENT_READABLE_SYSTEM_CONFIG = {
  agent_creation: ['agent_creation_ai_provider', 'agent_creation_ai_model'],
  support: [SUPPORT_EMAIL_CONFIG_KEY],
} as const;
```

`SUPPORT_EMAIL_CONFIG_KEY` is declared `as const` in `supportContact.ts`, so the tuple type holds. There is no new route and no change to the response shape.

### 4. Client hook: `hooks/useSupportEmail.ts` (SE-10, C-5)

- `'use client'`. It imports only `DEFAULT_SUPPORT_EMAIL`, `SUPPORT_EMAIL_CONFIG_KEY` and `parseSupportEmail` from the pure file, React, and `createLogger`.
- A module-level holder plus `useSyncExternalStore`, following `components/crm/usePhoneLib.ts`. The first mounted caller starts the one fetch, `GET /api/system-config?category=support`, and every caller on the page shares it. It runs **once per page load**: after a failure it does not try again until the next full page load.
- `getServerSnapshot` and the first client render return `DEFAULT_SUPPORT_EMAIL`, so hydration matches and a mailto is never empty.
- Any failure keeps the default: `fetch` missing or rejecting, a status other than 2xx (401, 500), a body that is not JSON, the key absent, or `parseSupportEmail` not `ok`. A failure is logged at warn with `{ reason, status? }`, never a value.

### 5. Admin PUT: validate on write and audit (SE-6, SE-7, SE-8, C-4, OQ-4, OQ-6)

This adapts the backed-up `tracked-changes.patch` hunk for `app/api/admin/system-config/route.ts`, renamed. The new checks go **after** the existing dropped-key check and **before** the deprecated-key warning and `setMultiple`, so every check still runs before any write:

1. **Case-variant key:** any key whose `canonicalKey(key) === SUPPORT_EMAIL_CONFIG_KEY` but `key !== SUPPORT_EMAIL_CONFIG_KEY` gets a 400, `Write the support email key as exactly support_email.` The log carries key names only.
2. **Value:** when `support_email` is present, `z.string().safeParse(value)` checks the shape (C-4). A non-string, `null` included, gets a 400. Otherwise `parseSupportEmail`: `invalid` gets a 400, `support_email must be one email address, or empty to use the default.` The message names the key and never the value.
3. **Normalise:** the saved value is the trimmed address, or `''` for `empty`, written through a copy, `{ ...updates, support_email: normalised }`.
4. **Audit after success:** a local `audit()` helper in the ui-config route's form. It writes one `SYSTEM_CONFIG_CHANGED` per saved key (**every** key, OQ-6) with `entityType: 'settings'`, `entityId: key`, `userId` and `actorId` set to the admin, `resourceName: 'System configuration'`, `details: { operation: 'update' }`, `severity: 'info'` and `request`. It is non-blocking, `.catch(err => requestLogger.error({ err, key }, 'Audit failed (non-blocking)'))`. It is not a WC-7 write, so it is not awaited and needs no flush. It writes nothing on 400, 401, 403 or a failed write.
5. The reserved, locked, padded, charset and dropped-key rules are **unchanged**. The header comment is updated to name `support_email`.

### 6. Email builders stay pure (SE-2, OQ-5)

The builders take the address as a required argument and import nothing from `supportContact.ts`. Their callers resolve it: `exportRequestedSend.ts` once per email, and the worker once per run through its port. Same input still gives the same bytes (T-M8), because the address is now part of the input.

### 7. The pin: `components/business-os/purge/__tests__/DangerZonePanel.test.ts` (SE-13, OQ-3)

The copy-equality tests (C-26) stay as they are. The address test is rewritten. Each check below has a planted negative control:

| Check | Proves |
|---|---|
| (a) | The literal in `export const DEFAULT_SUPPORT_EMAIL = '…'` is a usable address and appears in **no other** non-test source under `app/`, `components/`, `lib/` and `hooks/`. Exactly one `DEFAULT_SUPPORT_EMAIL =` definition exists. |
| (b) | Only `lib/business-os/supportEmail.ts` and `hooks/useSupportEmail.ts` import `DEFAULT_SUPPORT_EMAIL`. Any other import of the name from `supportContact` fails. Importing the key or the parser is allowed. |
| (c) | None of the U-files imports `DEFAULT_SUPPORT_EMAIL`. Dev proposal: each U-file also shows its read path (`resolveSupportEmail(` in U-1, `exportRequestedSend.ts` and `moduleExportWorkerDeps.ts`; `useSupportEmail(` in U-2, U-3 and `StripeConnectStatus.tsx`; a `supportEmail` parameter in U-4 to U-7). This is the "reads the resolved value" half of SE-13. |
| (d) | No `'use client'` file imports `@/lib/business-os/supportEmail`, and the resolver starts with `import 'server-only'`. |
| (e) | The old names `PLACEHOLDER_ERASURE_CONTACT`, `CONTACT_FORM_INBOX` and `TEMP-ERASURE-CONTACT` appear in no non-test source. |

The scan's not-vacuous test stays, and gains `hooks/` and the two new files. The marker assertion is removed (OQ-3).

---

## Signatures

**File:** `lib/business-os/supportContact.ts` (pure, no imports)

```typescript
export const DEFAULT_SUPPORT_EMAIL = '…'; // the one literal, unchanged value
export const SUPPORT_EMAIL_CONFIG_KEY = 'support_email' as const;
export const SUPPORT_EMAIL_MAX_LENGTH = 254;

export type SupportEmailParse =
  | { ok: true; address: string }
  | { ok: false; reason: 'empty' | 'invalid' };

/** Pure, never throws. Shared by the resolver, the hook and the admin PUT. */
export function parseSupportEmail(value: unknown): SupportEmailParse;
```

**File:** `lib/business-os/supportEmail.ts` (server-only)

```typescript
import 'server-only';

export type SupportEmailSource = 'config' | 'missing' | 'empty' | 'invalid' | 'read_error';

export interface ResolvedSupportEmail {
  address: string;
  source: SupportEmailSource;
}

/** Structural, so a Pino child and the export worker's logger both fit. */
export interface SupportEmailLogger {
  debug: (context: Record<string, unknown>, message: string) => void;
  warn: (context: Record<string, unknown>, message: string) => void;
  error: (context: Record<string, unknown>, message: string) => void;
}

/** One fresh read, never throws, falls back to DEFAULT_SUPPORT_EMAIL. */
export async function resolveSupportEmail(
  logger: SupportEmailLogger,
  logContext?: Readonly<Record<string, unknown>>
): Promise<ResolvedSupportEmail>;
```

**File:** `hooks/useSupportEmail.ts` (`'use client'`)

```typescript
/** DEFAULT_SUPPORT_EMAIL until the one per-page fetch answers with a valid value; the default on any failure. */
export function useSupportEmail(): string;
```

**Changed signatures**

```typescript
// components/payments/stripeConnectExitCopy.ts
export function refusalLines(t: Translate, body: unknown, supportEmail: string): string[];

// lib/business-os/account-deletion/deletionEmail.ts
export function buildDeletionEmail(language: StatementLanguage, deletedAt: Date, support: string): DeletionEmail;

// lib/business-os/data-export/exportRequestedEmail.ts
export interface ExportRequestedEmailInput { /* existing fields */ supportEmail: string }

// lib/business-os/data-export/moduleExportEmails.ts
export interface ModulePartEmailInput extends OwnerClockFacts { /* existing fields */ supportEmail: string }
export interface ModuleNoticeEmailInput extends OwnerClockFacts { /* existing fields */ supportEmail: string }

// lib/business-os/data-export/moduleExportWorker.ts
export interface ModuleExportWorkerDeps { /* existing ports */
  /** The resolved support address. Never rejects (resolveSupportEmail in production). Called at most once per run. */
  supportEmail: () => Promise<string>;
}

// lib/business-os/data-export/moduleExportWorkerDeps.ts
export function moduleExportWorkerDeps(log: WarnLogger & SupportEmailLogger): Omit<ModuleExportWorkerDeps, 'audit'>;
```

In `StripeConnectStatus`, the refusal state holds the route's body, not the finished lines: `useState<{ body: unknown } | null>`. The lines are built at render with the current `supportEmail`, so a value that arrives after a refusal still shows (see P-4).

---

## Files to Create / Modify

### Create (9)

| File | Reason | SE / C |
|---|---|---|
| `lib/business-os/supportEmail.ts` | Server resolver (adapted from the backup `contactFormInbox.ts`) | SE-4, SE-12, C-2, C-8 |
| `hooks/useSupportEmail.ts` | Client hook | SE-10, C-5 |
| `lib/business-os/__tests__/supportContact.test.ts` | Parser unit tests (adapted from the backup's parse section) | SE-5, SE-14, C-3 |
| `lib/business-os/__tests__/supportEmail.test.ts` | Resolver unit tests, one per reason (adapted from the backup) | SE-4, SE-14, C-2 |
| `hooks/useSupportEmail.test.tsx` | Hook: default, then the value, then each failure | SE-10, C-5 |
| `app/api/contact/__tests__/route.supportEmail.test.ts` | U-1 configured and fallback, guard unchanged (adapted from the backup `route.inbox.test.ts`) | SE-2, SE-4, SE-11, C-7 |
| `components/business-os/account-deletion/__tests__/copyLine.supportEmail.test.tsx` | U-3 render: configured, default, `dir="ltr"` | SE-2, SE-10 |
| `components/business-os/purge/__tests__/DangerZonePanel.supportEmail.test.tsx` | U-2 render: configured, default | SE-2, SE-10 |
| `lib/business-os/billing/__tests__/planCancelEmailDeps.supportEmail.test.ts` | U-8 through the production wiring and the real resolver: configured, default for each fallback reason, sender refusal unchanged | SE-2, SE-4, U-8 |

### Modify: source (17)

| File | Change | SE / C |
|---|---|---|
| `lib/business-os/supportContact.ts` | One `DEFAULT_SUPPORT_EMAIL`, the key, the parser. Remove both old names and the marker | SE-1, SE-3, SE-5, C-3 |
| `app/api/contact/route.ts` | The import and the `TEAM_INBOX` line only (U-1) | SE-2, SE-11, C-7 |
| `components/business-os/purge/DangerZonePanel.tsx` | Hook in `ErasureRequestContent`, drop the import and the marker (U-2) | SE-2, SE-10, C-5 |
| `components/business-os/account-deletion/copyLine.tsx` | Hook in `WithSupport`, drop the import and the marker (U-3) | SE-2, SE-10, C-5 |
| `components/payments/stripeConnectExitCopy.ts` | Address as an argument, no imports, header comment updated (U-4) | SE-2, OQ-1 |
| `components/payments/StripeConnectStatus.tsx` | Calls the hook, keeps the refusal body, builds the lines at render (U-4) | SE-10, C-5 |
| `lib/business-os/account-deletion/deletionEmail.ts` | `support` required, drop the import and the marker (U-5) | SE-2, OQ-5 |
| `lib/business-os/data-export/exportRequestedEmail.ts` | `supportEmail` input, drop the import (U-6) | SE-2, OQ-5 |
| `lib/business-os/data-export/exportRequestedSend.ts` | Resolve in the existing `Promise.all`, pass it in (U-6) | SE-2, SE-12 |
| `lib/business-os/data-export/moduleExportEmails.ts` | `supportEmail` on both inputs, `supportLink(address)`, drop the import (U-7, both uses) | SE-2, OQ-5 |
| `lib/business-os/data-export/moduleExportWorker.ts` | `supportEmail` port, lazy once per run, passed to both builders (U-7) | SE-2, OQ-5 |
| `lib/business-os/data-export/moduleExportWorkerDeps.ts` | Wire the port to `resolveSupportEmail(log)`, widen the `log` type (U-7) | SE-2, C-2 |
| `app/api/system-config/route.ts` | `support: [SUPPORT_EMAIL_CONFIG_KEY]` category | SE-10, OQ-1, C-6 |
| `app/api/admin/system-config/route.ts` | Case-variant and value checks before any write, normalise, audit per saved key, header comment (adapted from the backup patch) | SE-6, SE-7, SE-8, C-4 |
| `lib/business-os/billing/planCancelEmail.ts` | `supportEmail` port, read after the sender gate, passed as `supportAddress` (U-8) | SE-2, U-8 |
| `lib/business-os/billing/planCancelEmailDeps.ts` | Wire the port to `resolveSupportEmail` for both wirings (U-8) | SE-2, C-2, U-8 |
| `lib/email/templates/plan-cancel.ts` | Comment only: the support line is the setting, no longer the sender (U-8) | U-8 |

### Modify: tests (24, plus the conditional set in R-1)

| File | Change | SE / C |
|---|---|---|
| `components/business-os/purge/__tests__/DangerZonePanel.test.ts` | The pin, rewritten as (a) to (e) | SE-13 |
| `app/api/admin/system-config/__tests__/route.test.ts` | Support-email and audit cases. The audit mock becomes a `log` that returns a resolved promise | SE-6, SE-7, SE-8, SE-14 |
| `app/api/system-config/__tests__/route.test.ts` | The `support` category, and T15 over **every** category | SE-10, C-9 |
| `app/api/contact/__tests__/route.allowList.test.ts` | Mock the repository seam (`missing`). Replace the literal with the imported default | C-9, C-10 |
| `components/business-os/account-deletion/__tests__/DeleteAccountDrawer.dl2a.qa.roundtrip.test.tsx` | Rename to `DEFAULT_SUPPORT_EMAIL`. Mock the hook, since it counts fetches | C-9 |
| `components/business-os/account-deletion/__tests__/DeleteAccountDrawer.render.test.tsx` | Rename. Mock the hook, since it counts fetches | C-9 |
| `components/business-os/account-deletion/__tests__/deletionAnswers.dl2a.qa.screens.test.tsx` | Rename | C-9 |
| `components/business-os/purge/__tests__/DangerZonePanel.closure.test.tsx` | Rename. Mock the hook, since it counts fetches | C-9 |
| `components/business-os/purge/__tests__/DangerZonePanel.export.test.tsx` | Rename | C-9 |
| `components/payments/__tests__/StripeConnectStatus.rtl.d5.qa.test.tsx` | Rename. Add a configured-value case through a mocked hook | SE-2, C-9 |
| `components/payments/__tests__/stripeConnectExitCopy.test.ts` | Pass the address. Assert the passed address, never the default | SE-2, C-9 |
| `lib/business-os/account-deletion/__tests__/deletionEmail.test.ts` | Required argument, configured address | SE-2, C-9 |
| `lib/business-os/data-export/__tests__/exportRequestedEmail.test.ts` | `supportEmail` input, owner and admin | SE-2, C-9 |
| `lib/business-os/data-export/__tests__/moduleExportEmails.test.ts` | `supportEmail` input on part and notice; determinism | SE-2, C-9 |
| `lib/business-os/data-export/__tests__/exportRequestedSend.test.ts` | Mock the repository seam. Configured, missing and read_error | SE-2, SE-4 |
| `lib/business-os/data-export/__tests__/moduleExportWorker.test.ts` | Fake `supportEmail` port; once per run; reaches both emails | SE-2 |
| `app/api/business-os/export-requests/__tests__/route.test.ts` | Add the repository mock (`missing`), so the read does not fail by accident | C-9 |
| `app/api/business-os/export-requests/__tests__/route.qa.test.ts` | Same | C-9 |
| `app/api/admin/users/[id]/export-sends/__tests__/route.test.ts` | Same | C-9 |
| `lib/business-os/billing/__tests__/planCancelEmail.test.ts` | U-8: the fake port; the support line shows the port's address and not the sender; the sender refusal is unchanged and never reads the port | SE-2, U-8 |
| `lib/business-os/billing/__tests__/planCancelEmail.qa.test.ts` | U-8: the fake port in the harness | C-9, U-8 |
| `lib/business-os/billing/__tests__/planCancelEmail.d4b.test.ts` | U-8: the fake port in the harness | C-9, U-8 |
| `app/api/business-os/billing/plan/cancel/__tests__/route.d4a.qa.test.ts` | U-8: the repository mock (`missing`), so the read does not fail by accident | C-9, U-8 |
| `app/api/business-os/billing/plan/cancel/__tests__/route.d4b.qa.test.ts` | Same. Without it the read failed as `read_error`, whose error line broke this suite's "no error log" case | C-9, U-8 |

### Docs

| File | Change |
|---|---|
| `docs/workplans/SUPPORT_EMAIL_CONFIG_WORKPLAN.md` | This file |
| `docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` | Status line and Change History at each stage (owner: TL / BA) |

**No** migration, environment variable, table, column or new route (C-6). No translation change.

---

## Test Plan

All tests mock their seams. No test reaches the network (`tests/jest-no-network.ts`). Addresses in tests use reserved example domains only (`name@team.example`, `help@team.example`), or the imported default (C-10).

### Parser: `lib/business-os/__tests__/supportContact.test.ts`

| ID | Case |
|---|---|
| P-1 | Accepts `name@team.example` as is |
| P-2 | Trims surrounding spaces and tabs; keeps letter case |
| P-3 | `''`, `'   '`, `'\n\t '`, `null` and `undefined` give `empty` |
| P-4 | Refuses a comma list and a semicolon list |
| P-5 | Refuses `Name <name@team.example>` and bare angle brackets |
| P-6 | Refuses inner whitespace, a line break and a control character |
| P-7 | Refuses no `@`, two `@`, a leading dot, `..`, and no top-level label |
| P-8 | Refuses a quoted (double-encoded) value and an apostrophe |
| P-9 | Refuses a non-ASCII letter and a zero-width character |
| P-10 | Refuses a number, a boolean, an object and an array (`invalid`) |
| P-11 | Accepts 254 characters, refuses 255 |
| P-12 | The source file has no `import` statement (stays pure, OQ-3) |

### Resolver: `lib/business-os/__tests__/supportEmail.test.ts`

The repository seam is mocked. Every case asserts one read of exactly `support_email`, and no `@` in any log line.

| ID | Case |
|---|---|
| R-1 | A valid row gives `{ address, source: 'config' }` and no info, warn or error line |
| R-2 | `missing` (`data: null`): the default, one debug line with key and reason |
| R-3 | `empty` (`''`, spaces, JSON `null`): the default, debug |
| R-4 | `invalid` (comma list, display name, number, object): the default, warn |
| R-5 | `read_error` (returned error): the default, error with `err` |
| R-6 | `read_error` (thrown error): the default, error, and the call never rejects |
| R-7 | No cache: two calls make two reads, and a changed row shows on the second call (SE-12) |

### Uses: configured value and fallback for each

| Use | Test file | Configured | Fallback |
|---|---|---|---|
| U-1 | `app/api/contact/__tests__/route.supportEmail.test.ts` | Production, key set: the notification goes to `name@team.example` | `missing`, `empty`, `invalid`, `read_error`: each sends to the default. The message is saved, the guard is called once per send with the resolved address, and a refused address in non-production is skipped and logged with counts only (SE-11). The visitor's confirmation and the reply-to are unchanged. |
| U-2 | `components/business-os/purge/__tests__/DangerZonePanel.supportEmail.test.tsx` | `href` becomes `mailto:name@team.example` after the fetch | Default `href` before the fetch and after a 500 |
| U-3 | `components/business-os/account-deletion/__tests__/copyLine.supportEmail.test.tsx` | `href` and text show the configured value, with `dir="ltr"` | Default while loading and after a failure; never an empty `mailto:` |
| U-4 | `stripeConnectExitCopy.test.ts` + `StripeConnectStatus.rtl.d5.qa.test.tsx` | `not_available`, `record_not_removed` and the `contact_support` blocker carry the passed address; the status screen shows the hook's value | The screen shows the default when the hook returns the default |
| U-5 | `deletionEmail.test.ts` | Text and HTML mailto carry the passed address; `buildDeletionEmail.length === 3` | Not applicable: the builder takes what its caller resolved |
| U-6 | `exportRequestedEmail.test.ts` + `exportRequestedSend.test.ts` | Owner and admin emails carry the address; the send passes the resolved value | `missing` and `read_error` at the repository seam give the default in the sent email |
| U-7 | `moduleExportEmails.test.ts` + `moduleExportWorker.test.ts` | The part email and the `too_large` notice carry the address; same input gives the same bytes | The port is called **at most once per run**, and **not at all** when a run sends nothing; the fake port's value reaches every part and notice payload |
| U-8 | `planCancelEmail.test.ts` + `planCancelEmailDeps.supportEmail.test.ts` | Every event (cancelled, ended now, kept, reminder) shows the configured address in text and HTML, and not the sender | `missing`, `empty`, `invalid` and `read_error` through the real wiring give the default, and the email is still sent. The sender-not-configured refusal is unchanged (not sent, one `alert: true` error line, NOT_SENT audit) and never reads the setting. No address in any log line |

### Admin PUT: `app/api/admin/system-config/__tests__/route.test.ts`

| ID | Case |
|---|---|
| A-1 | Invalid values (comma list, semicolon list, display name, a number, `null`, an object): 400, the message names the key and not the value, nothing written, no audit |
| A-2 | An invalid `support_email` together with a valid other key: the whole request is refused and nothing is written (SE-7) |
| A-3 | `''` and `'   '`: 200, saved as `''` |
| A-4 | A valid address with padding: 200, saved trimmed; no address in any log line |
| A-5 | `Support_Email` and `SUPPORT_EMAIL`, with valid and invalid values: 400, nothing written, no audit |
| A-6 | Success writes one `SYSTEM_CONFIG_CHANGED` per saved key, with names only and no values |
| A-7 | An audit rejection still answers 200, with one Pino error line |
| A-8 | No audit on a failed write, 401 or 403 |
| A-9 | A non-admin PUT with `support_email` is refused by `requireAdmin` and writes nothing (SE-6) |
| — | The existing reserved, locked, padded, charset and dropped-key tests stay green, unchanged |

### Read route: `app/api/system-config/__tests__/route.test.ts`

| ID | Case |
|---|---|
| G-1 | `?category=support` queries exactly `['support_email']` and returns `{ support_email: value }` flat |
| G-2 | `?keys=support_email` returns it; it mixes with the agent-creation keys |
| G-3 | T15 runs over **every** category: keys mode accepts each category key, and no key is `success`, `error`, `details` or `data` |
| G-4 | T16 also covers the support sentinel: no value is logged |
| — | 401 for signed-out users and 400 for an unknown category, unchanged |

### Hook: `hooks/useSupportEmail.test.tsx` (jsdom; a fresh module per test through `jest.isolateModules`)

| ID | Case |
|---|---|
| H-1 | The first render returns the default, before the fetch resolves |
| H-2 | Then the configured value, after `{ support_email: 'name@team.example' }` |
| H-3 | Two consumers and a re-render share **one** fetch, to exactly `/api/system-config?category=support` |
| H-4 | Failures (401, 500, a rejected fetch, a non-JSON body, `{}`, an invalid value, no global `fetch`) each keep the default, with no second fetch |
| H-5 | The server render (`renderToString`) returns the default |
| H-6 | No log line contains `@` |

### The pin

(a) to (e) above, each with its planted negative control, and the not-vacuous scan check.

### Commands

```bash
npm test -- lib/business-os/__tests__/supportContact.test.ts lib/business-os/__tests__/supportEmail.test.ts hooks/useSupportEmail.test.tsx
npm test -- app/api/contact app/api/system-config app/api/admin/system-config app/api/business-os/export-requests "app/api/admin/users/\[id\]/export-sends" app/api/cron/data-export-modules
npm test -- components/business-os/purge components/business-os/account-deletion components/payments components/business-os/settings app/business-os/settings components/business-os/data-export lib/business-os/data-export lib/business-os/account-deletion lib/repositories/__tests__
npm test -- app/__tests__/tailwind-css-escape.guard.test.ts
npm run lint:hooks
npx tsc --noEmit -p . 2>&1 | grep -E "supportContact|supportEmail|useSupportEmail|contact/route|system-config|DangerZonePanel|copyLine|stripeConnectExitCopy|StripeConnectStatus|deletionEmail|exportRequested|moduleExport"
```

The typecheck output is filtered to the touched files. Dev confirms the run finished, with no V8 crash trace (CLAUDE.md ship drill step 1). `npm run test:bos-entitlements` is not needed: nothing imports from the entitlements module.

### Manual (QA, SE-14)

One browser surface: `/business-os/settings`, Danger zone "Contact us", with a value saved and then removed. Then the contact form, with the configured address on `EMAIL_RECIPIENT_ALLOWLIST` outside production (Operator Notes).

---

## Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | 🟡 Render suites that mock `fetch` now also see the hook's `/api/system-config` call. A suite that counts or sequences fetch calls could fail for an unrelated reason. Seen so far: `DeleteAccountDrawer.render`, `DeleteAccountDrawer.dl2a.qa.roundtrip`, `DangerZonePanel.closure`. To check: `DeleteAccountDrawer.qa.keyboard`, `deletionAnswers.dl2a.qa.screens`, `DangerZonePanel.qa.e1`, `DangerZonePanel.selfDelete`, `InvoiceSettingsSection.render`, `downloadMyData.render`, `ExportDrawer.stacking` | Those suites mock `@/hooks/useSupportEmail`, so they stay about their own behaviour. The real hook is proven in its own test and the two U render tests. Each such edit is listed in the QA report. |
| R-2 | 🟢 Hand-written parser: narrower than the full address grammar (no apostrophe, quoted local part, IP literal or non-ASCII domain) | An unusual address is refused at **write** with a clear 400, and the default keeps working. See P-1. |
| R-3 | 🟢 An export part re-sent in a **later** run, after an admin changed the address, carries a different body under the same send key and is classified `key_conflict` | Same-run retries reuse the payload by reference. A cross-run re-send needs an address change mid-job, which is rare, and lands on the existing `key_conflict` path. The notice path already treats `key_conflict` as sent. |
| R-4 | 🟢 Tailwind decodes backslash-plus-hex in scanned files | Regexes avoid such escapes. The guard test is in the command list. |
| R-5 | 🟢 Outside production the configured address must be on the recipient allow-list, or the team notification is skipped | By design (SE-11, Operator Notes). QA sets the list for the manual check. |
| R-6 | 🟢 The browser shows the default briefly before the configured value | Accepted by SE-10: the server snapshot is the default, so hydration does not mismatch. |
| R-7 | 🟢 One extra keyed read per contact submission, export-requested email and worker run (lazy, so none on an idle run). There is no read timeout | It sits beside reads already in flight (`Promise.all` in `exportRequestedSend.ts`). A failed read falls back. |
| R-8 | 🟢 Pre-existing: `setMultiple` writes key by key, so a database error mid-loop leaves a partial save, and SA's "after the save succeeds" rule then writes no audit row | Unchanged by this slice. Every new **validation** runs before the first write (C-4). Noted for a follow-up. |
| R-9 | 🟢 The signed-in GET answers 401 to a signed-out render | Every U-2 to U-4 surface is signed in, and a 401 keeps the default (H-4). |

---

## Open Points for SA and the User

None is a disagreement with SA. Each is a consequence of a ruling, or a small choice for SA to confirm.

| # | For | Point | Dev proposal |
|---|---|---|---|
| P-1 | SA | OQ-3 keeps `supportContact.ts` free of imports, so the shared parser cannot use Zod's `.email()` as the approved backup did. C-4's "checked with Zod" is met in the route by `z.string()` for the value shape. | Hand-written check from Zod 3's own pattern, minus apostrophes and quotes (R-2). |
| P-2 | SA | C-8 asks for a `correlationId` on routes. `app/api/contact/route.ts` has none today, and SA limited its change to the inbox line and its import. | Keep the narrow change. The resolver's lines carry `messageId`. Adding a `correlationId` there would be a follow-up. |
| P-3 | SA | Pin details: the stale `ADDRESS_ALLOWED_FILES` entry (`NaturalLanguageCorrectionHandler.ts`, which SA confirmed holds no address), plus the positive read-path controls in (c) and the old-name check (e). | Drop the stale entry along with its allow-list control, and add (c) positive and (e). |
| P-4 | SA | `StripeConnectStatus` keeps the refusal body and builds the lines at render, slightly more than "calls the hook and passes it in". | Do it, so a late value is never frozen into stored text. |
| P-5 | SA | The worker resolves lazily once per run, rather than at the start of every 5-minute run. | Do it: an idle run makes no read. |
| P-6 | User, through TL | `components/onboarding/Onboarding.tsx:281` and `Onboarding_old.tsx:271` hold a `mailto:` to a support mailbox on a **different domain** (`.com`). It is not the default address, and neither file has an importer. | Not changed in this slice, because it is not the address the request names. Listed so it is not lost: the user decides whether a follow-up points it at the parameter or removes the dead files. |

---

## Estimate

**2.5 days**, one slice. This is under SA's "a few days" threshold, so no split is needed.

| Part | Days |
|---|---|
| Parser, resolver, read-route category, admin PUT and audit, with their tests | 0.75 |
| Server uses U-1, U-5, U-6 and U-7, with their callers and tests | 0.75 |
| Hook, browser uses U-2, U-3 and U-4, render tests, the R-1 suite audit | 0.75 |
| The pin, full targeted runs, typecheck, workplan updates | 0.25 |

If SA prefers the split anyway, Slice 1 and Slice 2 map onto the rows above as SA described, and the pin stays green at the end of each.

---

## Task List

- ✅ 0. SA reviews this workplan; resolve P-1 to P-5 (and P-6 with the user via TL)
- ✅ 1. `supportContact.ts`: `DEFAULT_SUPPORT_EMAIL`, key, parser; remove the old names and the marker (SE-1, SE-3, SE-5)
- ✅ 2. `supportContact.test.ts`: P-1 to P-12
- ✅ 3. `supportEmail.ts` resolver (adapted from the backup) and `supportEmail.test.ts`: R-1 to R-7 (SE-4, C-2)
- ✅ 4. Admin PUT: case-variant and value checks before the write, normalise, audit per saved key; tests A-1 to A-9 (SE-6 to SE-8, C-4)
- ✅ 5. Read route: `support` category; tests G-1 to G-4 (SE-10, C-9)
- ✅ 6. U-1 contact route: two lines; `route.supportEmail.test.ts`; update `route.allowList.test.ts` (SE-11, C-7)
- ✅ 7. U-5 `deletionEmail.ts` required argument; update its test
- ✅ 8. U-6 `exportRequestedEmail.ts` input plus `exportRequestedSend.ts` resolve; update both tests and the three export route tests
- ✅ 9. U-7 `moduleExportEmails.ts` inputs, worker port (lazy, once per run), deps wiring; update both tests
- ✅ 9b. U-8 (added 2026-11-28): `planCancelEmail.ts` port read after the unchanged sender gate, `planCancelEmailDeps.ts` wiring, template comment; update the three composer suites and the two cancel-route QA suites; new `planCancelEmailDeps.supportEmail.test.ts`
- ✅ 10. `hooks/useSupportEmail.ts` and `useSupportEmail.test.tsx`: H-1 to H-6 (SE-10, C-5)
- ✅ 11. U-2 `DangerZonePanel.tsx` and U-3 `copyLine.tsx`: hook; new render tests; rename in the existing tests
- ✅ 12. U-4 `stripeConnectExitCopy.ts` argument plus `StripeConnectStatus.tsx` hook and render-time lines; update both tests
- ✅ 13. R-1 audit of the render suites; mock the hook where a suite counts or sequences fetches; list each in the QA report (see Dev notes for QA below)
- ✅ 14. The pin rewrite, (a) to (e), with negative controls (SE-13)
- ✅ 15. Targeted test runs, Tailwind guard, `lint:hooks`, filtered typecheck (check it finished, no OOM trace)
- ✅ 16. Confirm: no `console.*`, no entitlements import, no migration, no environment variable, no new route, no address in any log line
- ✅ 17. Workplan status set to Code Complete; hand to TL for SA code review

### Dev notes for QA and SA

- **R-1 suites that now mock `@/hooks/useSupportEmail`** (to the default; each keeps its own assertions, none deleted or skipped, W-7): `DeleteAccountDrawer.render.test.tsx` (it counts every fetch), `DeleteAccountDrawer.dl2a.qa.roundtrip.test.tsx`, `DangerZonePanel.closure.test.tsx` and `StripeConnectStatus.rtl.d5.qa.test.tsx` (which also gains configured-value cases through the mock). The other suites on the R-1 list pass with the real hook: they filter their fetch calls by URL, and an unknown URL answers without the key, which keeps the default.
- **Browser log levels.** The hook logs a missing or empty setting at debug, as the server resolver does, because a missing row is a normal state (SE-9). Real failures (status, network, not JSON, invalid) are warn. The plan said "a failure is logged at warn"; this keeps a normal state from warning on every page load.
- **Pin (b) is a name check.** Outside the definition, the resolver and the hook, no source file may contain the identifier `DEFAULT_SUPPORT_EMAIL` at all, so an import, an alias or a re-export are all caught. (c) covers all eight uses, U-8 included.
- **U-8 safety net.** If the support port ever rejects (it cannot in production), the line keeps the sender address rather than failing the email. Tested.
- **`planCancelEmailDeps.ts` is a declared entitlements importer.** Its entitlements import (`readPlanEndingView`) is unchanged; `npm run test:bos-entitlements` was run.

---

## SA Review Notes

*SA populates this section.*

---

## QA Testing Report

**QA — 2026-11-29**
**Test mode:** full
**Strategy used:** A (Jest unit: parser, resolver, hook, builders) and B (Jest route-level integration with mocked seams: admin PUT, read route, contact route, export and cancel routes, U-8 production wiring). Plus three temporary QA probe suites (written, run, then deleted) for the cases the brief named that the Dev suites did not cover explicitly, and a planted-literal check of the pin.
**Focus:** all (api, ui, schema, security)
**Skipped:** D, the manual browser check of SE-14. It needs a `support_email` value saved in a live database, which this pass did not do. It is still owed (see E-4).
**Input source:** prompt keywords (TL brief, items 1 to 8)

Tested on the uncommitted diff on `feature/support-email-config` (base 50033f89). Nothing was committed, stashed or pushed. No production code was changed.

### Test Coverage

| Acceptance Criterion | Tested? | Result | Notes |
|---|---|---|---|
| SE-1 one key | ✅ | Pass | Every use reads `SUPPORT_EMAIL_CONFIG_KEY`. Resolver tests assert one read of exactly `support_email`. |
| SE-2 happy path, U-1 to U-8 | ✅ | Pass | U-1 `route.supportEmail.test.ts`; U-2 `DangerZonePanel.supportEmail.test.tsx`; U-3 `copyLine.supportEmail.test.tsx`; U-4 `stripeConnectExitCopy.test.ts` + `StripeConnectStatus.rtl.d5.qa.test.tsx`; U-5 `deletionEmail.test.ts` (no live caller, F-1); U-6 `exportRequestedEmail.test.ts` + `exportRequestedSend.test.ts`; U-7 `moduleExportEmails.test.ts` + `moduleExportWorker.test.ts`, plus a QA probe through the real `moduleExportWorkerDeps` wiring (configured, and the default on a rejected read); U-8 `planCancelEmail.test.ts` + `planCancelEmailDeps.supportEmail.test.ts`. |
| SE-3 one literal | ✅ | Pass | Pin (a) green. |
| SE-4 fallbacks | ✅ | Pass | Missing row, `undefined` data, empty string, a returned read error, a synchronous throw and a rejection each give the default and never throw (Dev R-2 to R-6, plus a QA probe). The same holds per use: U-1 and U-8 route-level, and U-6 at the repository seam. |
| SE-5 invalid values | ✅ | Pass | QA probe, 30 values, every one `invalid` in the parser AND the default from the resolver, with no `@` logged: comma, semicolon and space lists; display names (plain and quoted); an inner CR, an inner LF, an inner CRLF with `Bcc:`; a CR in the local part; SOH and ESC; a non-ASCII local part; an IDN domain; a Cyrillic look-alike; a full-width `@`; 255+ characters; `?` (both as a mailto query and alone); `&` (both ways); `%0A`; a `mailto:` prefix; a trailing-dot domain; an IP literal; `\`, `/` and `#`; an array, a number and a boolean. Surrounding CR/LF is trimmed to the clean address, as SE-5 specifies. |
| SE-6 non-admin refused | ✅ | Pass | A-9 (403) and A-8 (401 and 403). QA probe: signed out with `support_email` gives 401, no write and no audit. |
| SE-7 validate on write | ✅ | Pass | A-1 to A-5. QA probe: list, display name, CR, LF, control char, non-ASCII, 255+, `?`, `&`, array and boolean, each sent beside a valid other key, each 400 with no write and no audit, and no value in the body or logs. Variant combinations: exact invalid + upper variant valid, exact valid + mixed variant invalid, both invalid, a zero-width variant beside the exact key, a full-width variant alone and a soft-hyphen variant alone are all 400 before any write. A padded exact key is refused by the padded-key rule. A valid mixed-case address is stored as given. |
| SE-8 audit, non-blocking | ✅ | Pass | A-6 and A-7. QA probe: an audit promise that never settles does not hold the 200 (it answers within 1 s), and a rejecting audit still answers 200. See E-2 for a synchronous-throw note. |
| SE-9 no row means the default | ✅ | Pass | `missing` covered per use. No migration in the diff. |
| SE-10 browser hook | ✅ | Pass | H-1 to H-6. QA probe: CR, `?`, `&`, a display name, non-ASCII, 255+, a control char and `null` each keep the default with one fetch. A 200 whose `json()` never settles keeps the default. `renderToString` with a fetch primed to succeed makes **no** fetch call and gives the default (W-1). No client file imports a repository (pin (d)). |
| SE-11 recipient guard | ✅ | Pass | `route.supportEmail.test.ts`: allow-listed and refused non-production cases. |
| SE-12 no cache | ✅ | Pass | R-7. |
| SE-13 pin | ✅ | Pass | Planted `hooks/zzQaPlant.ts` (literal): red, `filesNamingAddress` lists it. Planted `components/zzQaPlant.tsx` (`mailto:` + literal): red, the same. Both removed; the pin is green again (10/10), and `git status --short` is identical to the start (41 modified, 11 untracked). |
| SE-14 tests per CLAUDE.md | ⚠️ | Partial | The automated half passes. The manual browser check is not done (E-4). |
| U-8 sender gate unchanged | ✅ | Pass | `planCancelEmail.test.ts`: an undefined sender, and a sender that throws, each give `not_sent / sender_not_configured`, one `alert: true` error line and a NOT_SENT audit, and `supportReads` is 0. Through the real wiring: `planCancelEmailDeps.supportEmail.test.ts`. A rejecting port still sends, with the sender address (`planCancelEmail.test.ts:418`; the code is `settle(() => deps.supportEmail(), senderAddress)` at `planCancelEmail.ts:265`). |

### W-7: the four suites that now mock `@/hooks/useSupportEmail`

| Suite | `expect(` before → after | Test cases before → after | Removed assertion lines | skip / only |
|---|---|---|---|---|
| `components/business-os/account-deletion/__tests__/DeleteAccountDrawer.render.test.tsx` | 93 → 93 | 31 → 31 | 2, each re-added as a rename (`PLACEHOLDER_ERASURE_CONTACT` → `DEFAULT_SUPPORT_EMAIL`) | none |
| `components/business-os/account-deletion/__tests__/DeleteAccountDrawer.dl2a.qa.roundtrip.test.tsx` | 96 → 96 | 15 → 15 | 2, renames | none |
| `components/business-os/purge/__tests__/DangerZonePanel.closure.test.tsx` | 67 → 67 | 21 → 21 | 1, rename | none |
| `components/payments/__tests__/StripeConnectStatus.rtl.d5.qa.test.tsx` | 16 → 21 | 6 → 8 | 2, renames; 2 new U-4 cases added (configured value, late value built at render) | none |

These four are the only files that `jest.mock('@/hooks/useSupportEmail')`. No assertion was removed or skipped.

### Issues Found

#### Bugs (must fix before commit)

None.

#### Performance Issues (should fix)

None. The read is one keyed lookup per contact submission, per export-requested email and per worker run (none on an idle run).

#### Edge Cases (nice to fix)

1. **E-1, flake risk in a new suite** — `components/business-os/purge/__tests__/DangerZonePanel.supportEmail.test.tsx:73`, the first case ("shows the default before the answer, then the configured address"), failed once in 7 runs of a parallel set and passed in the other 6 and when run alone. The failure text was not captured on the one red run, and the failure did not recur. Alone, that case takes about 2.5 s, against Jest's 5 s default, because `jest.isolateModules` loads the whole `DangerZonePanel` graph cold for each case. Under parallel load this is the "slow first case times out" pattern, and this suite runs in the required Jest gate. Suggested: an explicit per-test timeout on that suite, or a warm-up `require` outside the timed case. — Severity: Low
2. **E-2, a synchronous audit throw answers 500 after a saved write** — `app/api/admin/system-config/route.ts:379-393`. A QA probe made `getInstance().log` throw synchronously: the route answered **500 after `setMultiple` had already written** (writes = 1). The real `log` is `async` (`AuditTrailService.ts:113`), so it cannot throw synchronously. Only a throw from the constructor on the first `getInstance()` could reach this. It uses the same `.catch` pattern CLAUDE.md prescribes, so it is not a defect of this slice. Wrapping the loop in `try` would close it. — Severity: Low
3. **E-3, pin (a) is an exact-case substring match** — `components/business-os/purge/__tests__/DangerZonePanel.test.ts:99-101`. A copy in different letter case, or one split across two strings, would not be caught. This goes beyond SE-13, which asks for a second copy of the literal. — Severity: Low
4. **E-4, the manual check (SE-14) is still owed** — `/business-os/settings`, Danger zone "Contact us", with a value saved and then removed; then the contact form, with the configured address on `EMAIL_RECIPIENT_ALLOWLIST` outside production. Needs a saved row in a non-production database. — Severity: Low (process)
5. SA F-4 confirmed by reading: the U-7 memo would cache a rejection. It is unreachable in production, because the probe showed the real wiring resolves to the default on a rejected read. No new action.

### Test Outputs / Logs

| Run | Result |
|---|---|
| Touched set: the 31 changed or new test files + `app/__tests__/tailwind-css-escape.guard.test.ts` + `app/api/cron/data-export-modules` | 32 suites, 894 tests: **pass** on 3 of 4 runs. Run 1: 893/894 (E-1, the U-2 first case). The U-2 suite alone: 5/5. |
| Browser suites loop (`components/business-os/purge`, `components/business-os/account-deletion`, `components/payments`) | 3 runs, 688/688 each |
| Wider run (adds `hooks`, `lib/business-os/__tests__`) | 98 suites, 1,668 tests. 3 failures, in 2 suites **unrelated** to the slice: `lib/business-os/__tests__/bookingNextStep.test.ts` (2: Hebrew labels and handler, from translation scans) and `lib/business-os/__tests__/LanguageContext.initialLanguage.render.test.tsx` (1: timezone T-1). Both fail the same way when run alone. Neither is in the module graph of any changed source file (`jest --listTests --findRelatedTests` on all 19 changed sources), and their file reads target untouched files. |
| QA probes (temporary, deleted) | 3 suites, 105 tests, all pass: parser + resolver + U-7 wiring (72), admin PUT (23), hook (10) |
| Pin plants | `hooks/` plant red, `components/` plant red; after removal 10/10 green; `git status` back to the start |
| `npm run test:bos-entitlements` | 350 suites, 10,127 tests, pass |
| `npm run lint:hooks` | exit 0 |
| `npx eslint` on all 52 touched or new `.ts`/`.tsx` files | exit 0, no output |
| `npx tsc --noEmit -p . --typeRoots ../../../node_modules/@types` (8 GB heap) | Ran to completion with no heap or V8 trace, and the semantic pass ran (TS2339, TS2322 and others present). 2,740 lines of pre-existing errors, **none in a touched file**. |

```text
SYNC-AUDIT-THROW status=500 writes=1          # E-2 probe (observation only)
Test Suites: 32 passed, 32 total / Tests: 894 passed, 894 total   # touched set, runs 2 to 4
Test Suites: 350 passed, 350 total / Tests: 10127 passed, 10127 total   # test:bos-entitlements
```

### Final Status
- [x] All acceptance criteria pass — ready for commit (automated). SE-14's manual browser check is owed (E-4). No High or Medium issue is open.
- [ ] Issues found — Dev must address before commit

---

## Commit Info

*RM populates this section.*

---

## SA Workplan Review

**Reviewed by SA — 2026-11-27**
**Verdict:** APPROVED WITH CONDITIONS (W-1 to W-8). One slice. The scope is unchanged: all seven uses, U-1 to U-7, read the one `support_email` parameter, and the code value stays the default.

### What SA verified at `origin/main` 50033f89

| Check | Result |
|---|---|
| Coverage of the literal | `git grep` over `app/`, `components/`, `lib/` and `hooks/`: the default address is written in non-test source only in `lib/business-os/supportContact.ts`. The one test copy, `app/api/contact/__tests__/route.allowList.test.ts`, is replaced by the imported default in the plan. `hooks/` holds no copy. |
| Coverage of the constants | `PLACEHOLDER_ERASURE_CONTACT` and `CONTACT_FORM_INBOX` are imported in non-test code by exactly the seven U-files, and by the 11 test files the plan lists. No other importer. |
| Coverage of `{support}` | The nine translation keys holding `{support}` are rendered only through `WithSupport` (from `DeleteAccountDrawer`, `ClosurePendingPanel` and `DangerZonePanel`) or through `stripeConnectExitCopy.ts`. No further use exists. **C-1 is met.** |
| Callers | Every line Dev cites is correct: `exportRequestedSend.ts:79`, `moduleExportWorker.ts:641` and `:740`, `StripeConnectStatus.tsx:194` and `:198`, the export-requests route `:279`, the export-sends route `:333`, the cron route `:60`. `buildDeletionEmail` has no production caller. `refusalLines` and `contactLine` have no other caller. |
| Paths and symbols | All 14 source files and 19 test files to modify exist, as do `canonicalKey`, `setMultiple`, `getByKey` (`PGRST116` gives `data: null`), `CLIENT_READABLE_SYSTEM_CONFIG`, the `audit()` helper in the ui-config route, `AUDIT_EVENTS.SYSTEM_CONFIG_CHANGED`, `ModuleExportWorkerDeps`, `moduleExportWorkerDeps(log: WarnLogger)`, `components/crm/usePhoneLib.ts`, `__mocks__/server-only.js` and the Tailwind guard test. `hooks/` already holds co-located `*.test.tsx` suites, and `lint:hooks` already lints `hooks`. |
| Read-route access | `GET /api/system-config` serves signed-in users only (`getUser`, 401 otherwise), is `force-dynamic`, carries a `correlationId`, and returns only allow-listed keys. Its header states that listing a key exposes it to every signed-in user. The support address is already shown to every signed-in customer on U-2 to U-4 and in their emails, so a `support` category holding only `support_email` is consistent with that list. The key is not an envelope name. Writes stay admin-only through `requireAdmin` (SE-6). |
| Caching (SE-12) | The shared server client's fetch requests `no-store`, so Next's data cache never holds the read, and it has its own timeout, so a stalled read ends as `read_error` (this bounds R-7). **Longest delay:** the next request or worker run on the server; the next full page load in the browser. |
| Admin PUT callers | The only in-repo caller of the PUT sends one unrelated key, so validate-on-write cannot block an unrelated save. |
| R-3 | A part is never re-sent in a later run once it reaches `sending` (XC-9), so R-3 is narrower than stated. |
| Domain skills | No entitlements import, no Business OS LLM call, no new drain, no new column or table. The resolver reads a constant key from a global table with no caller-supplied id; C-2's comment covers rule 4. |

### Rulings on P-1 to P-5

| # | Ruling |
|---|---|
| P-1 | **Approved.** One hand-written parser in the pure file, used by the resolver, the hook and the PUT. C-4's Zod requirement is met at the route: `z.string()` for the shape, then the shared parser. The narrower grammar (R-2) is accepted: an unusual address is refused at write with a clear 400, and the default keeps working. |
| P-2 | **Approved.** The contact route change stays the import and the `TEAM_INBOX` line; the resolver's lines carry `messageId`. C-8 holds for the two routes whose handlers this slice changes beyond that line, which both already log through a `correlationId` child. A `correlationId` for the contact route is a follow-up, recorded by Dev in this workplan, outside this slice. |
| P-3 | **Approved.** Drop the stale `ADDRESS_ALLOWED_FILES` entry with its control. Add the positive read-path checks in (c) and the old-name check (e). |
| P-4 | **Approved.** Keep the route's body in state and build the lines at render, so a late value is never frozen into stored text. |
| P-5 | **Approved**, under W-4. |

P-6 stays with the user, through TL. One more item for the user only, not a condition: the plan-cancel email's "Questions?" line shows the platform sender address by an earlier decision. It is not the default literal, and the requirement puts from-addresses out of scope, so it is not a use under SE-2.

### Conditions

- **W-1, hook start.** The fetch starts only in the browser, from the store's subscribe or an effect, never during render. H-5 also asserts that the server render makes no fetch call.
- **W-2, hook result.** The hook returns `DEFAULT_SUPPORT_EMAIL` before the answer and on every failure, never an empty string; a value the parser refuses is a failure. It imports only React, `createLogger` and the pure file. The pin's (d) also refuses any `@/lib/repositories` import in the hook file (CLAUDE.md rule 1).
- **W-3, admin PUT.** The new checks sit after the dropped-key check and before the deprecated-key warning and `setMultiple`, so no write happens before every check passes. A request carrying both the exact key and a case variant is refused. Every 400 uses the CLAUDE.md error format, and no message or log line holds a value.
- **W-4, worker.** The port is awaited before the first payload of the run is built, so before any part is marked `sending`. It is called at most once per run, shared by every part and notice email, and not at all on a run that sends nothing. The worker does not import the default.
- **W-5, audit test.** The admin PUT suite asserts on audit, so it mocks `AuditTrailService` with its own `jest.fn()`s, as `tests/helpers/silentAuditTrail.ts` directs. `getInstance().log` returns a promise, and every member the route path reaches exists on the mock.
- **W-6, pin.** One `SOURCES` walk, extended to `hooks/`; no second walk. Checks (a) to (e) each have a planted negative control, and the not-vacuous check covers both new files.
- **W-7, R-1 suites.** A suite that mocks the hook keeps asserting its own behaviour, and none is deleted or skipped. The QA report lists each suite that now mocks the hook.
- **W-8, estimate trigger.** If implementation passes 3 days, Dev stops at the end of the current task and reports to TL before going on (see the slice decision).

### Slice decision

**One slice, no split.** The 2.5-day estimate is credible, with up to 3 days allowed: the resolver, the PUT checks, the audit and their tests adapt the SA-approved design; most of the 19 test edits are renames; the one open-ended part, the R-1 audit, is bounded to the suites listed. A split would ship an interim release in which a saved value reaches some uses and not others, the partial coverage the product owner already rejected, and it would need throwaway alias constants and an interim pin.

If W-8 fires, the requirement's two-slice fallback applies and SA rules the interim pin at that point. Both slices then ship before the value is set in any environment, and together they still cover U-1 to U-7.

Suggestion, not a condition: RM may commit the slice as two logical commits in the one PR, the server half (tasks 1 to 9) and the browser half (tasks 10 to 14), so the user can read the diff in two blocks.

### CI time

Six new suites, all unit or jsdom, with Supabase and `fetch` mocked, no network and no real-time waits. The pin reuses its existing walk. The added gate time is negligible.

### Approval

[x] Workplan approved with conditions W-1 to W-8. Proceed to implementation.

---

## SA Code Review

**Code Review by SA — 2026-11-29**
**Status:** ✅ Code Approved (no fix required; four Low items, none blocking)

Reviewed: the uncommitted diff on `feature/support-email-config` against `origin/main` 50033f89, plus the 11 untracked files.

### Evidence

| Check | Result |
|---|---|
| Touched suites (31 changed or new, plus the Tailwind guard and the export cron route) | 32 suites, 894 tests, all pass |
| Wider run (`account-deletion`, `purge`, `payments`, `settings`, `data-export` components; `lib/repositories/__tests__` incl. the callers guards; `lib/business-os/billing`; `app/api/business-os/billing`) | 330 suites, 9,966 tests, all pass |
| `npm run test:bos-entitlements` | 350 suites, 10,127 tests, all pass |
| `tsc --noEmit` (full project, run to completion, no V8 or heap trace) | No error in any touched file. Hits near touched paths are in untouched files only (`.next/types` for the export-sends and export-requests routes, whose route files are not in this diff, and `app/admin/system-config/__tests__/pageLayout.render.test.tsx`) |
| `console.*`, implicit or explicit `any` in touched non-test files | None |

### The eight uses: does a production caller reach the resolved value?

| Use | Read path | Production caller | Verdict |
|---|---|---|---|
| U-1 | `resolveSupportEmail` in the handler, per submission (`app/api/contact/route.ts:75`), then `to:` at `:198` after the unchanged guard at `:195` | The route | ✅ |
| U-2 | `useSupportEmail()` first in `ErasureRequestContent` (`DangerZonePanel.tsx:246`) | Settings, Danger zone | ✅ |
| U-3 | `useSupportEmail()` in `WithSupport` (`copyLine.tsx:22`). Every importer is `'use client'` | Drawer, closure panel, keep button | ✅ |
| U-4 | `useSupportEmail()` in `StripeConnectStatus.tsx:34`. Lines are built at render (`:515`), so a value that arrives late is never frozen in | Payments page, Invoice settings | ✅ |
| U-5 | Required `support` argument, no default (`deletionEmail.ts:54`) | **None exists** (SA had already confirmed this) | ✅ ready, see F-1 |
| U-6 | `resolveSupportEmail` in the existing `Promise.all` (`exportRequestedSend.ts:79`) | Both export routes (`:279`, `:333`) | ✅ |
| U-7 | Port `deps.supportEmail()`, memoised per run (`moduleExportWorker.ts:268-272`), wired at `moduleExportWorkerDeps.ts:71` | Export cron (`app/api/cron/data-export-modules/route.ts:60`) | ✅ |
| U-8 | Port in the lookup `Promise.all`, after the unchanged sender gate (`planCancelEmail.ts:246-265`), wired once in `sharedPorts` for both wirings (`planCancelEmailDeps.ts:91`) | Cancel routes and the reminder pass (`planCancelReminderPassDeps.ts:58`) | ✅ |

### Focus checks

| # | Check | Result |
|---|---|---|
| 1 | Admin PUT: `requireAdmin` first | ✅ Still the first statement in the handler's `try`. The correlation lines above it are unchanged. |
| 1 | Admin PUT: all checks before any write (W-3) | ✅ The case-variant check, then `z.string()`, then `parseSupportEmail`, all sit after the dropped-key check and before `setMultiple`. Exact key plus a variant is refused. The trimmed value, or `''`, is written through a copy. |
| 1 | Admin PUT: audit, errors | ✅ One `SYSTEM_CONFIG_CHANGED` per key, after the write succeeds, `.catch` to Pino, not awaited, no value. 400s name the key only. The 500 keeps `devDetails`. |
| 2 | Read route | ✅ `support: [SUPPORT_EMAIL_CONFIG_KEY]` under the existing signed-in allow-list. Nothing else is exposed. |
| 2 | Hook (W-1, W-2) | ✅ The fetch starts in `subscribe` only, and H-5 asserts the server render makes no fetch. The default holds until a parsed value arrives and on every failure. It imports React, the logger and the pure file only. |
| 2 | Rule 1 | ✅ No `'use client'` file imports a repository or the resolver. Pin (d) enforces this. |
| 3 | Worker (W-4) | ✅ Awaited before the first payload is built and before `markPartSending` (`:628`, `:756`). At most one read per run, none on an idle run. |
| 4 | Pin (W-6) | ✅ One `SOURCES` walk over `app`, `components`, `lib` and `hooks`. `filesNamingAddress` excludes only `supportContact.ts`, so a literal in any other non-test file fails (a), `hooks/` included. The not-vacuous check proves `hooks/useSupportEmail.ts` is in the walk. Controls exist for (a) to (e). See F-2. |
| 5 | Audit mock hazard | ✅ The admin PUT suite mocks `getInstance().log` as a promise-returning `jest.fn` (W-5). The U-8 suite uses `tests/helpers/silentAuditTrail`. Neither path reaches `boundedAuditFlush` with a sink that has no `log`. |
| 5 | Entitlements | ✅ No new import from the module. `planCancelEmailDeps.ts` keeps its existing, registered `readPlanEndingView` import. The skill's suite is green. |
| 6 | Value safety | ✅ The parser refuses non-strings, more than 254 characters, `, ; < > " '`, all whitespace (CR and LF included), control characters, non-ASCII, anything other than exactly one `@`, and anything that fails the strict local and domain pattern. Neither `?` nor `&` can pass, so a mailto cannot carry headers, and a To or Reply-To cannot carry a list or a display name. The check runs on write (PUT), on server read (resolver) and on browser read (hook). HTML builders still `escapeHtml`, and JSX escapes. |

### Code Review Comments

1. **F-1** — `lib/business-os/account-deletion/deletionEmail.ts:54` — U-5 has no production caller, so the configured value reaches no customer through it today. The code makes the right thing the only path: a future caller must pass an address, the default cannot be imported (pin (b)), and a pasted literal fails pin (a). Record it in the requirement's U-5 row as "ready, no live caller". — Priority: Low
2. **F-2** — `components/business-os/purge/__tests__/DangerZonePanel.test.ts:264-270` — the planted controls for (a) use only `components/` paths. Coverage of `hooks/` is real (directory-agnostic filter, plus the not-vacuous check), but a planted `hooks/x.ts` row would make it explicit. — Priority: Low (optional)
3. **F-3** — `lib/business-os/billing/planCancelEmailDeps.ts:73` — `(logger as Partial<SupportEmailLogger>).debug?.(…)` is a type assertion to reach a level the declared type lacks. It is safe, because the method call keeps `this` and is a no-op when absent, and it is commented. An optional `debug?` on `PlanCancelEmailLogger` would remove the cast. — Priority: Low (optional)
4. **F-4** — `lib/business-os/data-export/moduleExportWorker.ts:268-272` — the memo would cache a rejection, so a port that broke its never-rejects contract would throw on every email of the run. U-8 has a safety net for that case and U-7 does not. It cannot happen in production, because `resolveSupportEmail` catches everything. Consistency only. — Priority: Low (optional)

### Rulings on Dev's deviations

| Deviation | Ruling |
|---|---|
| U-8: a rejected port keeps the sender address instead of failing the email | **Accepted.** It cannot be reached in production. Failing a transactional email over a display line would be worse. The default itself cannot be used there, because pin (b) forbids the composer from importing it, and the sender address was the approved line before U-8 (DR-10). Tested at `planCancelEmail.test.ts:418`. |
| The hook logs a missing or empty setting at debug, not warn | **Accepted.** It matches the server levels in C-2 and SE-9, which make a missing row a normal state. Real failures (status, network, non-JSON, invalid) stay warn. |
| Four suites mock the hook; none deleted | **Accepted, W-7 met.** The diffs are renames plus the mock. `expect` lines are equal or more (StripeConnectStatus 2 to 7), and none is removed, skipped or `.only`. QA must list the four suites in its report. |
| The U-8 test mocks below the auth and billing repositories; no allow-list changed | **Accepted.** It follows `route.d4a.qa.test.ts`, which mocks the service-role client's auth admin seam. Widening a callers guard for a test would weaken it. The guards are green. The real repository code runs over a mocked seam, and the no-network guard holds. |

### Optimisation Suggestions

- F-2, F-3 and F-4 above, at Dev's discretion. None blocks QA.
- Carried over, not this slice: a `correlationId` for the contact route (P-2), and the partial-save audit gap from `setMultiple` (R-8).

### Code Approved for QA: Yes

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-11-27 | Created | Dev workplan for SE-1 to SE-14 under SA conditions C-1 to C-10. All seven uses mapped; callers listed; parser, resolver and hook signatures; test plan; risks R-1 to R-9; open points P-1 to P-6. Reuses the SA-approved, rolled-back contact-inbox design for the resolver, the admin PUT checks and the audit, renamed to `support_email`. |
| 2026-11-27 | SA workplan review | Approved with conditions W-1 to W-8, one slice, scope unchanged (U-1 to U-7). Coverage, callers, paths and read-route access verified by grep. P-1 to P-5 approved; P-6 and one plan-cancel observation stay with the user. Split only if the W-8 trigger fires. |
| 2026-11-28 | U-8 added | product owner approved: the plan-cancel email's support line reads support_email; the sender gate is unchanged. |
| 2026-11-28 | Code complete | Tasks 1 to 17 done, plus 9b for U-8. Status set to Code Complete; Dev notes for QA and SA added. |
| 2026-11-29 | SA code review | Code Approved for QA. All eight uses read the resolved value (U-5 has no live caller, F-1). Admin PUT, read route, hook, worker, pin and value safety verified. Touched suites green (32 suites, 894 tests), plus the wider run and `test:bos-entitlements`. Full tsc has no error in any touched file. Four Low items F-1 to F-4, none blocking. All four Dev deviations accepted. |
| 2026-11-29 | QA testing report | PASS, no bugs. Touched set 32 suites / 894 tests (one U-2 flake in 7 runs, E-1); 105 temporary probe tests covering CR/LF, control, non-ASCII, >254, `?`, `&`, list and display-name values plus variant keys and the non-blocking audit; pin plants under `hooks/` and `components/` both red, tree restored; `test:bos-entitlements` 350 / 10,127; `lint:hooks`, eslint and filtered tsc clean. The four hook-mocking suites are listed, with no assertion removed. Edge cases E-1 to E-4; the SE-14 manual check is owed. |

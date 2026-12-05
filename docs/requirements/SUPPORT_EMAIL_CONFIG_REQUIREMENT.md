# Requirement: Support Email Address from a System Parameter

> **Last Updated**: 2026-12-04

**Created by:** BA
**Date:** 2026-11-27
**Status:** In implementation (U-8 added 2026-11-28; U-9 added 2026-12-02 by issue reporting slice 1.3d; U-10 added 2026-12-04 by issue reporting slice 1.4b)
**Branch:** `feature/support-email-config`
**Slice:** one slice (SE-1 to SE-14, uses U-1 to U-8); U-9 is delivered by issue reporting slice 1.3d, U-10 by slice 1.4b

## Overview

The support email address `support@agentspilot.ai` is written in code today and used in seven places: the contact form's team notification, three browser surfaces and three server emails. This slice moves it into **one system parameter** that every one of those places reads. The address in code stays as the default whenever the parameter is empty, missing, unreadable or not one valid address. An admin can then change the support address later without a code change or a deploy.

The scope comes from the product owner, in his words: *"my request was referring the hard coded email address: `support@agentspilot.ai` to be taken from a parameter vs hardcoded. while the hardcoded will stay the default in case the parameter is empty. this will allow use in the future to easily change email address if needed."* His decision is **one parameter for all uses**. It is not split into separate parameters per use, and no use is left out.

---

## Table of Contents

- [User Stories](#user-stories)
- [Today's Uses](#todays-uses)
- [Functional Requirements](#functional-requirements)
- [Non-Functional Requirements](#non-functional-requirements)
- [Acceptance Criteria](#acceptance-criteria)
- [Out of Scope / Future Roadmap](#out-of-scope--future-roadmap)
- [Open Questions](#open-questions)
- [Notes on Integration Points](#notes-on-integration-points)
- [Operator Notes](#operator-notes)
- [Change History](#change-history)

---

## User Stories

- As the product owner, I want the support address held in one parameter, so that I can change it later without a code change or a deploy.
- As a customer, I want every support line I see, in the product or in an email, to show the same, current support address.
- As a visitor using the contact form, I want my message to reach the current support mailbox.
- As an operator, I want a bad or missing value to fall back to the default address quietly, so that no page, email or form ever breaks because of this setting.
- As an admin, I want every change to the address recorded, so that I can see who changed it and when.

---

## Today's Uses

Both constants in `lib/business-os/supportContact.ts` hold `support@agentspilot.ai`. `PLACEHOLDER_ERASURE_CONTACT` is the support contact shown to customers. `CONTACT_FORM_INBOX` is where the contact form's team notification goes. Under this slice **both read the one parameter**. The code comment that keeps them apart "on purpose" is superseded by the product owner's one-parameter decision.

| # | File | Use | Runs in |
|---|------|-----|---------|
| U-1 | `app/api/contact/route.ts` | The "To" of the team notification for each contact-form submission (`CONTACT_FORM_INBOX`) | Server |
| U-2 | `components/business-os/purge/DangerZonePanel.tsx` | The "Contact us" mailto in the Danger zone on the settings surfaces | Browser |
| U-3 | `components/business-os/account-deletion/copyLine.tsx` | The `{support}` mailto in the account-deletion drawer, the pending view and Keep my account | Browser |
| U-4 | `components/payments/stripeConnectExitCopy.ts` | The `{support}` placeholder in the Stripe Connect remove and disconnect refusal messages | Browser |
| U-5 | `lib/business-os/account-deletion/deletionEmail.ts` | The "if this was not you" line of the account-deletion confirmation email. **Ready, no live caller:** no production code sends this email yet. The address is a required argument, so any future caller must pass the resolved value | Server |
| U-6 | `lib/business-os/data-export/exportRequestedEmail.ts` | The "not you?" support line of the export-requested email (owner and admin versions) | Server |
| U-7 | `lib/business-os/data-export/moduleExportEmails.ts` | The "too large, contact support" notice, and the "not you?" line of each part email | Server |
| U-8 | `lib/business-os/billing/planCancelEmail.ts` (wired in `planCancelEmailDeps.ts`) | The "Questions?" support line of the plan-cancellation emails (cancelled, ended now, kept, and the plan-ends reminder). Added 2026-11-28 by product owner decision. Today this line shows the platform sender address. The sender still gates the send exactly as before (`sender_not_configured`); only the address shown changes source | Server |
| U-9 | `lib/business-os/issue-reports/issueReportSupportConfig.ts` (wired in `issueReportOutboxDrain.ts`) | The recipient of each Business OS problem report email (the support mailbox). Added 2026-12-02 by product owner decision (issue reporting slice 1.3d, [workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md)); it replaces the `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` variable. Read once per drain run. Per SA ruling A′ the fallback is used when the setting is missing, empty or invalid; when the setting **cannot be read**, the reports wait in their queue for that run instead (attempts unspent). The address must also pass the recipient allow-list, and the sender must be set. ⚠️ **Before changing this setting:** change it only while the problem report queue on Jobs & queues has no row between attempts. The recipient is part of each email's idempotency key payload, so a row retried after the change ends `failed` (`idempotency_conflict`); recover it by restoring the previous value and Retrying, or by Retrying after the email provider's key window | Server |
| U-10 | `lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts` and `lib/email/templates/issue-report-acknowledgement.ts` (wired in `issueReportOutboxDrain.ts`) | The Reply-To and the "write to us at" line of the customer's "We got it" acknowledgement of a problem report. Added 2026-12-04 (issue reporting slice 1.4b, [workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md)). The drain's one read per run (U-9) serves both. The fallback is used when the setting is missing, empty or invalid; when the setting **cannot be read**, the acknowledgements wait in their queue for that run too (SA ruling Q-S1, Option W). The address is not checked against the recipient allow-list here: it is a Reply-To, not a recipient. ⚠️ The same warning as U-9 applies: the address is part of each acknowledgement's idempotency key payload | Server |

Any further use of the address that Dev finds when writing the workplan is in scope too, under SE-2. Dev lists it in the workplan.

---

## Functional Requirements

**SE-1: One parameter.** A single row in `system_settings_config` holds the support address. The proposed key is `support_email`. Its value is one email address, stored as a JSON string. There is one key for all uses. No key per use.

**SE-2: All uses read it.** All eight uses U-1 to U-8, and any further use found under [Today's Uses](#todays-uses), show or send to the resolved address. None of them uses the code value directly, except as the fallback described in SE-4.

**SE-3: The default stays in code.** `support@agentspilot.ai` stays in code as the default. The address is still written in exactly one source file, so that changing the default is still a one-line change. Whether the two constants are merged into one default or kept as names for it is for SA to decide (OQ-3).

**SE-4: The fallback never breaks anything.** Reading the parameter never throws. The default is used when the row is:

| Fallback reason | When |
|---|---|
| `missing` | No row exists for the key |
| `empty` | The value is empty or only whitespace |
| `invalid` | The value is not one valid address under SE-5 |
| `read_error` | The read failed |

Each fallback is logged with Pino, with the reason and the key name. **The address is never logged**, neither the configured value nor the default. A fallback never breaks a page, an email or the contact form, and never changes what they do apart from which address they show.

**SE-5: What counts as one valid address.** A strict single-address check. It accepts exactly one address, with surrounding whitespace trimmed. It refuses a list (commas or semicolons), a display name or angle brackets, inner whitespace, line breaks or control characters, a missing or repeated `@`, and anything longer than a normal address length limit. Reads (SE-4) and writes (SE-7) use the same check.

**SE-6: Only admins can change it.** The value is changed through the existing admin write, `PUT /api/admin/system-config`, which is gated with `requireAdmin`. No new write path is added. SA to review access to the config key.

**SE-7: Validate on write.** When a save includes `support_email`, the admin PUT checks the value with SE-5 before anything is written. An invalid value refuses the **whole** request with a clear 400 message, and nothing is saved. An empty value is accepted and means "use the default" (see OQ-4). A save that names the key in another case or spelling (for example `Support_Email`) is refused, so that a look-alike row can never sit beside the real one. The existing reserved-key and locked-key rules stay unchanged.

**SE-8: Every change is audited.** Each successful save writes one `SYSTEM_CONFIG_CHANGED` audit entry (from `lib/audit/events.ts`) per saved key. The entry records the key name and the admin who made the change. It holds names only, no values. The audit call is non-blocking: it is chained with `.catch(...)` and logged, and an audit failure never fails the save. Whether every key saved through the route is audited, or only this one, is for SA to decide (OQ-6).

**SE-9: Each environment has its own value.** Each environment's database holds its own row. No migration seeds a value. A missing row is a normal state, and it gives the default (SE-4). Nothing about this key is set by environment variables or at build time.

**SE-10: Browser surfaces get the value from the server.** U-2, U-3 and U-4 run in the browser and cannot read the repository (CLAUDE.md rule 1). They get the resolved address from the server. SA chooses how, for example passed down from the server page or fetched through a small read-only lookup (OQ-1). Until the value arrives, or if it cannot be had, the browser shows the default. The browser never shows an empty or broken mailto.

**SE-11: The recipient guard stays.** The contact form's team notification (U-1) still goes through `checkOutboundRecipients` in `lib/email/recipientAllowList.ts`, once per send, unchanged. The guard checks the resolved address. When the guard refuses it, today's behaviour stays: the send is skipped, the message is still saved, and the refusal is logged with counts only. The visitor's confirmation email, its guard check and the notification's reply-to are unchanged.

**SE-12: A change takes effect without a deploy.** After an admin saves a new value, every use picks it up without a deploy or a restart. SA rules on any caching and states the longest delay in the workplan (OQ-2).

**SE-13: The pin test is updated.** `components/business-os/purge/__tests__/DangerZonePanel.test.ts` requires today that the address is written in exactly one source file, and that the panel imports the constant. The pin is updated so that it still proves the address is written in one source file only, and so that it also proves every use reads the resolved value rather than the constant. SA rules on the new form of the pin, including the panel import check and the `TEMP-ERASURE-CONTACT` marker check (OQ-3).

**SE-14: Tests per CLAUDE.md.** See [Acceptance Criteria](#acceptance-criteria), SE-14.

**Design reuse.** An earlier, narrower attempt covered the contact form only. It built a strict single-address check, a resolver that never throws and gives fallback reasons (`missing`, `empty`, `invalid`, `read_error`) logged without the address, validate-on-write in the admin PUT that refuses case-variant key spellings, and one non-blocking audit entry per saved key, holding names only. That work was rolled back for scope, but its design was SA-approved. This slice may reuse that design for SE-4, SE-5, SE-7 and SE-8. SA decides.

---

## Non-Functional Requirements

- **Performance:** Reading the address adds at most one small keyed read per request or email batch, or none when SA's caching applies (SE-12). Page loads and email sends are not noticeably slower. A slow or failed read falls back (SE-4) and does not stall the page.
- **Security:** Only admins can write (SE-6). Values are checked with Zod and SE-5 before use. Logs and audit entries hold key names only, never the address. Error responses follow the CLAUDE.md format, with details in development only. SA to review access to the config key.
- **Reliability:** No path that shows or sends the address may fail because of the parameter (SE-4).
- **Accessibility:** No change to the existing copy or markup, apart from the address shown. Mailto links stay left to right (`dir="ltr"`) in right-to-left text, as today.
- **Logging:** Pino through `createLogger`, with a `correlationId` on routes (CLAUDE.md rule 3). Any touched file that still uses `console.*` is flagged and converted under the CLAUDE.md logging rule. `app/api/contact/route.ts` already uses Pino.
- **Standards:** Repository access only (CLAUDE.md rule 1). Strict TypeScript (rule 6). No new pattern without SA review (rule 7).

---

## Acceptance Criteria

- [ ] **SE-1:** One key (proposed `support_email`) is the only setting the uses read. There is no key per use.
- [ ] **SE-2:** With a valid address saved as `name@team.example`, each of U-1 to U-7 shows or sends to `name@team.example`. Tested per use.
- [ ] **SE-3:** `support@agentspilot.ai` is written in exactly one source file under `app/`, `components/` and `lib/`, apart from the existing pin allow-list.
- [ ] **SE-4:** For each of `missing`, `empty`, `invalid` and `read_error`, every use shows or sends to `support@agentspilot.ai`. Nothing throws. One log line carries the reason and no address.
- [ ] **SE-5:** The check accepts `name@team.example`, and `name@team.example` with surrounding spaces. It refuses a comma list, a semicolon list, `Name <name@team.example>`, inner whitespace, a line break, no `@`, two `@`, and an over-long value.
- [ ] **SE-6:** A non-admin PUT is refused by `requireAdmin` and writes nothing.
- [ ] **SE-7:** An admin PUT with an invalid address returns 400 and saves nothing, including the other keys in the same request. An admin PUT with a valid address saves it. An empty value saves and gives the default. A case-variant key spelling is refused with 400.
- [ ] **SE-8:** A successful save writes one `SYSTEM_CONFIG_CHANGED` entry per saved key, holding no values. A failing audit write does not fail the save.
- [ ] **SE-9:** With no row in an environment's database, every use gives the default. No migration in the slice inserts the row.
- [ ] **SE-10:** U-2, U-3 and U-4 show the configured address from the server, and show the default while it loads or when it cannot be read. No browser component imports a repository.
- [ ] **SE-11:** The notification still calls `checkOutboundRecipients` once, with the resolved address. When the address is not allowed, the send is skipped, the message is saved and the refusal is logged as today.
- [ ] **SE-12:** A saved change shows on every use within the delay SA states, with no deploy.
- [ ] **SE-13:** The updated pin passes, and its negative controls still catch a second copy of the address or a use that reads the constant directly.
- [ ] **SE-14:** Tests: unit tests for the check (SE-5) and the resolver (each SE-4 reason). Integration tests for the admin PUT covering the happy path, an auth failure, an invalid value, a case-variant key and an audit failure. A test per use for the configured value and the fallback. No test reaches the network: Supabase is mocked (`jest.mock('@/lib/supabaseServer', ...)`). QA records a manual check of one browser surface and the contact form in the workplan's QA report.

---

## Out of Scope / Future Roadmap

- The content of the visitor's confirmation email from the contact form.
- Any other email address: the sending account, from-addresses, reply-to, or addresses of other features.
- Any new config table, or a column on an existing table.
- Separate parameters per use. The product owner decided on one.
- Translation changes. The `{support}` placeholders in all languages stay as they are.
- A new admin screen field for the address, unless the user decides otherwise (OQ-7).

---

## Open Questions

- [ ] **OQ-1** (raised by: BA | owner: **SA** | status: open). How do the browser surfaces U-2 to U-4 get the address: passed down from the server page, or fetched through a small read-only lookup? SA to review access to the config key. *Suggested:* whichever needs the fewest changes to the surfaces, with the default shown until the value arrives (SE-10).
- [ ] **OQ-2** (raised by: BA | owner: **SA** | status: open). Caching. Is the value cached, where, and what is the longest delay before a change shows (SE-12)? *Suggested:* a short in-process cache, or none, with the delay stated in the workplan.
- [ ] **OQ-3** (raised by: BA | owner: **SA** | status: open). The pin and the constants. What form does the updated pin take (SE-13)? Are `PLACEHOLDER_ERASURE_CONTACT` and `CONTACT_FORM_INBOX` merged into one default, or kept as names for it? Is the `TEMP-ERASURE-CONTACT` marker check kept? *Suggested:* one default constant, and a pin that proves one literal and no direct reads by the uses.
- [ ] **OQ-4** (raised by: BA | owner: **SA** | status: open). The stored value form (a JSON string, read whether bare or quoted), and what an empty save does. *Suggested:* an empty value is accepted and means "use the default", which matches the product owner's wording. Deleting the row also gives the default.
- [ ] **OQ-5** (raised by: BA | owner: **SA** | status: open). The three email builders (U-5 to U-7) are pure, with no I/O. *Suggested:* the calling route or worker resolves the address once and passes it in, as `buildDeletionEmail` already allows through its `support` argument, so the builders stay pure.
- [ ] **OQ-6** (raised by: BA | owner: **SA** | status: open). Audit scope. Is a `SYSTEM_CONFIG_CHANGED` entry written for every key saved through the admin PUT, or only for `support_email`? *Suggested:* one entry per saved key, holding names only, as in the earlier SA-approved design.
- [x] **OQ-7** (raised by: BA | owner: **user** | status: **resolved 2026-11-27, product owner: the existing admin settings save is enough; no admin page field in this slice**). How would you like to change the address in practice? This slice adds no new admin screen. An admin changes it through the existing admin settings save, or an operator sets it in each environment. *Suggested:* that is enough for now, and a field on an admin page comes as a small follow-up slice if you want one.

---

## Notes on Integration Points

| Piece | Role in this slice |
|---|---|
| `system_settings_config` (`key` text, `value` jsonb) | Holds the one row (SE-1). No schema change. |
| `lib/repositories/SystemConfigRepository.ts` `getByKey` | The read. It returns `null` data when the row is missing (fallback reason `missing`) and an error when the read fails (`read_error`). |
| `app/api/admin/system-config/route.ts` (PUT) | The admin write. It gains validate-on-write for the key (SE-7) and the audit entry (SE-8). Its reserved-key and locked-key rules stay. |
| `lib/audit/events.ts` `SYSTEM_CONFIG_CHANGED` | The existing audit event (SE-8). No new event. |
| `lib/email/recipientAllowList.ts` | Unchanged. It still guards the contact-form notification (SE-11). |
| `lib/business-os/supportContact.ts` | Keeps the single code default (SE-3). |
| U-1 to U-7 files | Read the resolved address (SE-2, SE-10). |
| `components/business-os/purge/__tests__/DangerZonePanel.test.ts` | The pin, updated (SE-13). |

Settings surfaces that render U-2 and U-3 include `/business-os/settings`, `/v2/settings` and `/settings`. U-4 is rendered by Business Setup, Payments (`ConfigurationDialog`) and `StripeConnectStatus`.

---

## Operator Notes

- **Setting the value.** Each environment is set on its own (SE-9). With no row, the environment uses `support@agentspilot.ai`.
- **Testing the contact form.** Outside production, or whenever `EMAIL_RECIPIENT_ALLOWLIST` is set, the recipient guard is on. The configured support address **must be on the allow-list**, or the team notification is skipped. The message is still saved and the skip is logged with counts only. This is the guard working as designed, not a fault in this slice.
- **Checking a change.** After a save, allow for the delay SA states (SE-12) before checking a surface or an email.

---

## SA Review

**Reviewed by SA — 2026-11-27**
**Verdict:** ✅ Approved with conditions C-1 to C-10. One slice. The scope is unchanged: all seven uses, U-1 to U-7, read the one parameter.

### What SA checked in the code

- The literal is in `lib/business-os/supportContact.ts` only, in the two constants. Exactly the seven U-files import them. No other source file holds the address.
- `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts` does not contain the address. OQ-8 was based on that and has been removed.
- U-2, U-3 and U-4 render only inside client component trees. `app/business-os/settings/page.tsx` is a client page. `StripeConnectStatus` and the account-deletion panels are client components. No server page sits directly above any of them.
- `buildDeletionEmail` (U-5) has no production caller today. Only its test calls it. It stays in scope: it takes the resolved address from whatever caller sends it.
- The export-requested email is built in `lib/business-os/data-export/exportRequestedSend.ts`, and the module emails in `lib/business-os/data-export/moduleExportWorker.ts`. Both are server code.
- `GET /api/system-config` already serves allow-listed config keys to signed-in users. The agent creation page reads it.
- `app/api/admin/ui-config/route.ts` already writes a non-blocking `SYSTEM_CONFIG_CHANGED` entry holding names only. The admin system-config PUT writes none today.
- No file this slice touches uses `console.*`. Nothing imports from `lib/business-os/entitlements/`, and nothing in this slice may.

### Rulings

**OQ-1, browser surfaces.** Not passed down from a server page. There is no server page above these surfaces, and threading a prop through the client pages, the dialog provider and the lazy dialogs would touch far more files. Use the existing read route:
- Add a `support` category holding only `support_email` to `CLIENT_READABLE_SYSTEM_CONFIG` in `app/api/system-config/route.ts`. No new route. The address is shown to every customer, so it fits that list.
- One small client hook (for example `useSupportEmail()`) fetches `?category=support` once per page load, shared by every caller on the page. It checks the value with the shared parser. It returns the default until the value arrives, and on any failure (401, 500, network, invalid).
- `WithSupport` in `copyLine.tsx` and `DangerZonePanel` call the hook. `stripeConnectExitCopy.ts` stays pure: `refusalLines` takes the address as an argument, and `StripeConnectStatus` calls the hook and passes it in.

**OQ-2, caching.** No server-side cache. The reads are few (one per contact submission, one per export-requested email, one per worker run), and a cache would add invalidation for no gain. The browser fetches once per page load. Longest delay: the next request on the server, the next page load in the browser. The workplan states this.

**OQ-3, constants and pin.** Merge into one constant, `DEFAULT_SUPPORT_EMAIL`, in `lib/business-os/supportContact.ts`. Remove `PLACEHOLDER_ERASURE_CONTACT`, `CONTACT_FORM_INBOX` and the "separate on purpose" comment. The file stays pure (no imports, safe in any bundle) and also holds the shared parser. Retire the `TEMP-ERASURE-CONTACT` marker: its open item is closed. Drop the marker comments and the pin's check for it. The new pin proves, each with a negative control:
- (a) the literal is written in one source file under `app/`, `components/` and `lib/`;
- (b) only the server resolver and the client hook import the default;
- (c) none of the U-files imports it;
- (d) no `'use client'` file imports the server resolver.

**OQ-4, stored value.** The value is a JSON string. Anything else (a number, object or array, or a string that holds quotes) is `invalid`. JSON `null`, an empty string or whitespace is `empty`. On write, a string value is trimmed and saved. An empty string is saved and means "use the default". A non-string value is refused with 400. Deleting the row gives `missing`, which also gives the default. Letter case is kept as entered.

**OQ-5, email builders.** The builders stay pure and do not import the default. Each takes the address as a required argument. `exportRequestedSend.ts` resolves it alongside its other reads. `moduleExportWorker.ts` resolves it once per run and passes it to every email it builds. The contact route resolves it once per submission. The `support` argument of `buildDeletionEmail` becomes required, with no default.

**OQ-6, audit scope.** One `SYSTEM_CONFIG_CHANGED` entry per key saved through the admin PUT: every key, not only `support_email`. It is written only after the save succeeds, and holds names only, never values. Follow the `audit` helper in `app/api/admin/ui-config/route.ts` and the audit rule in the `new-api-route` skill.

**OQ-7** stays with the user.

**Design reuse.** The earlier SA-approved design is approved for SE-4, SE-5, SE-7 and SE-8, as set out in the conditions below.

### Conditions

- **C-1, scope.** All seven uses U-1 to U-7, plus any further use Dev finds. The workplan lists each one with its file and how it gets the address. No use is dropped. If Dev believes a use cannot be covered, it goes back to the user as an open question.
- **C-2, resolver.** A server-only file (for example `lib/business-os/supportEmail.ts`) reads through `systemConfigRepository.getByKey('support_email')` and never throws. Fallback reasons and log levels: `missing` debug, `empty` debug, `invalid` warn, `read_error` error. An error thrown inside the read also counts as `read_error`. Each log line carries the key and the reason, never an address. The table is a global setting with no `user_id` column and no caller-supplied id, and the resolver's comment says so (CLAUDE.md rule 4).
- **C-3, parser.** One parser, used by both read and write, in `supportContact.ts`. It follows SE-5, with a 254-character limit.
- **C-4, admin PUT.** Every check runs before any write. The repository writes keys one at a time, so a refusal after the first write would leave a partial save. Refuse a key whose canonical form (the route's existing `canonicalKey`) is `support_email` but is not spelled exactly that way. An invalid value refuses the whole request with 400. The message names the key, not the value. Errors use the CLAUDE.md format, with details in development only. The value shape is checked with Zod.
- **C-5, browser.** The hook lives in a `'use client'` file. No client file imports a repository or the resolver (CLAUDE.md rule 1). The default shows until the value arrives. A mailto is never empty. `dir="ltr"` stays.
- **C-6, no new surface.** No migration, environment variable, table, column or route.
- **C-7, recipient guard.** Unchanged, as SE-11 says.
- **C-8, logging.** Pino through `createLogger`, with a `correlationId` on the routes (CLAUDE.md rule 3).
- **C-9, tests.** Tests as SE-14 lists, with Supabase mocked. The `/api/system-config` route test gains the new category and keeps its flat-map invariant. Existing tests that import the old constant names are updated, not deleted.
- **C-10, public repo.** Tests and docs use example domains only.

### Slicing

One slice, SE-1 to SE-14. If the workplan estimate runs past a few days, split it in two:
- **Slice 1:** the parser, the resolver, the admin PUT checks and audit, and the server uses U-1, U-5, U-6 and U-7.
- **Slice 2:** the read-route category, the hook, the browser uses U-2, U-3 and U-4, and the final pin.

Together the two slices cover all seven uses. The pin stays green at the end of each slice.

### Approval

[x] Requirement approved with conditions C-1 to C-10. Proceed to the workplan.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-11-27 | Created | BA draft. SE-1 to SE-14, one slice, all seven uses read one parameter (product owner's decision). OQ-1 to OQ-6 for SA, OQ-7 and OQ-8 for the user. |
| 2026-11-27 | SA review | Approved with conditions C-1 to C-10, one slice. Rulings on OQ-1 to OQ-6; OQ-7 stays with the user. OQ-8 removed: `NaturalLanguageCorrectionHandler.ts` does not contain the address, so it was never a use. |
| 2026-11-27 | OQ-7 resolved | Product owner: changing the address through the existing admin settings save is enough. No admin page field. Requirement ready for the Dev workplan. |
| 2026-11-28 | U-8 added | product owner approved: the plan-cancel email's support line reads support_email; the sender gate is unchanged. |
| 2026-11-29 | SA code review | Code approved; four Low findings. F-1 applied here: U-5 recorded as "ready, no live caller". F-2 to F-4 are optional and not applied. |
| 2026-11-29 | Seed script + main sync | Product owner asked for a script that adds the setting: `supabase/SQL Scripts/20261139_support_email_config.sql` inserts `support_email` = the code default (category `support`), keeps an existing row (`ON CONFLICT DO NOTHING`), and has a rollback file. Main's contact-route rewrite (one `sendEmail` to the team inbox) merged; U-1 now passes the resolved address as that send's `to`. The new prod database has no `system_settings_config` table yet, so there every read falls back to the default and the script cannot run until the table exists. |
| 2026-12-02 | U-9 added | Product owner decision (2026-12-02): Business OS problem report emails are sent to `support_email`, replacing the `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` variable (issue reporting slice 1.3d). SA ruling A′: the fallback is used when the setting is missing, empty or invalid; an unreadable setting makes the reports wait for that run. The `DangerZonePanel` pin lists U-9 (the config reader and the drain). The U-9 row carries the warning to change this setting only while that queue has no row between attempts (1.3d K-3, SA RC-6). |
| 2026-12-04 | U-10 added | Issue reporting slice 1.4b: the customer's "We got it" acknowledgement uses `support_email` as its Reply-To and in its "write to us at" line, from the drain's one read per run. An unreadable setting makes the acknowledgements wait too (SA Q-S1, Option W); no allow-list check on the address there (it is not a recipient). The `DangerZonePanel` pin lists U-10 (the acknowledgement config and template). |

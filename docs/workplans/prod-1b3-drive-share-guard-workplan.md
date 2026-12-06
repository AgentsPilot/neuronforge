# Workplan: PROD-1b.3, Google Drive Share Notifications Behind the Recipient Allow-List (E-10)

> **Last Updated**: 2026-12-06

**Developer:** Dev
**Requirement:** Follow-up E-10 of [PROD-1b](/docs/workplans/prod-1b-email-guard-cron-auth-workplan.md) (section 3.2, row E-10), found by [PROD-1b.2](/docs/workplans/prod-1b2-outlook-calendar-guard-workplan.md) section 3.4 and approved as a separate slice by PROD-1b.2 SA ruling D-12 and SA condition 11. The approved scope is quoted in section 1
**Branch:** `fix/prod-1b3-drive-share-guard` (created by RM from `main` at `50033f89`; confirmed by Dev with `git branch --show-current` before writing this plan)
**Baseline read:** `50033f89`. Every file:line below is from that commit
**Date:** 2026-11-27
**Status:** QA passed (section 17), 2026-11-28. SA approved the code for QA with no fix required (section 16). Condition 4 (TL files O-1 and O-6) is done, so nothing in this workplan blocks merge

## Overview

PROD-1b (#678) put one recipient check, `checkOutboundRecipients` in `lib/email/recipientAllowList.ts`, in front of every outbound email path, and PROD-1b.2 (#690) extended it to Outlook calendar meeting mail. One more path still emails an arbitrary address from a guarded environment: the Google Drive plugin's `share_file`. For a `user` or `group` share it calls Drive's `permissions.create` once per address and does not pass `sendNotificationEmail`. Google defaults that parameter to true for users and groups, so Google emails every address a share notification. No G-7 source-guard pattern matches the call, so nothing in CI sees it.

This slice closes the gap with the **same switch and the same check**. No new variable, guard or module.

- **User and group shares:** the whole address list is checked once, before the first `permissions.create`. If any address is refused, **nothing is shared** and no Google call is made. The step gets a success-shaped result with `allowlist_suppressed: true`, the same as a refused `send_email`. If every address is allowed, the share runs exactly as today, including Google's notification to the listed people.
- **Anyone and domain shares** cannot notify anyone (Google's own documentation, section 3.2). They are unchanged and unchecked.
- **The address leaves the error path.** Today a failed share logs and throws the address and Google's raw error body, and Google's body can itself repeat the address. Both become counts, the HTTP status and Google's reason code.
- **With the guard off** (production, list unset), `share_file` makes exactly the calls it makes today. The only difference is the error text in (c), which is the approved privacy fix and applies everywhere.

G-7 gains a Drive permissions pattern, so a new `permissions` call in any file changes a pinned count and fails CI until it is registered.

**Gate (from the brief):** PROD-1b.3 is deployed before testers use the staging host (A-6), the same gate as PROD-1b.2 (PROD-1b section 12 step 5).

---

## Table of Contents

1. [Approved scope (verbatim)](#1-approved-scope-verbatim)
2. [Analysis summary](#2-analysis-summary)
3. [Inventory](#3-inventory)
4. [Design](#4-design)
5. [Source guard (G-7)](#5-source-guard-g-7)
6. [Decisions needed from SA](#6-decisions-needed-from-sa)
7. [Files to create / modify](#7-files-to-create--modify)
8. [`console.*` in touched files](#8-console-in-touched-files)
9. [Task list](#9-task-list)
10. [Test plan](#10-test-plan)
11. [Environment changes](#11-environment-changes)
12. [Risks](#12-risks)
13. [Rollback](#13-rollback)
14. [Out of scope](#14-out-of-scope)
15. [Observed, out of scope](#15-observed-out-of-scope)
16. [SA Review Notes](#16-sa-review-notes)
17. [QA Testing Report](#17-qa-testing-report)
18. [Commit Info](#18-commit-info)
19. [Change History](#change-history)

---

## 1. Approved scope (verbatim)

From the ClickUp task:

> **Gap:** the Google Drive plugin's `share_file` sends one `permissions.create` per address for user/group shares, with no `sendNotificationEmail`. Google defaults that parameter to true, so each address gets an email from Google. This happens from the guarded environment today. No PROD-1b source-guard pattern matches it.
> **Gate:** deployed **before testers use the staging host (A-6)**, the same gate as PROD-1b.2.
> **Design questions (from SA):** (a) Refuse the whole share, or share with the notification suppressed? (b) Drive rejects a silent share to an address with no Google account. Check this. (c) The existing error log and thrown error include the address. Remove it. (d) A failure partway through the loop leaves the earlier permissions in place.
> Same switch: `checkOutboundRecipients`. Same G-7 source-guard approach.

Brief constraints: answer (a) to (d) with a recommendation each, for SA to rule on. Cover every share type `share_file` supports. Keep the guard-off production behaviour identical when the allow-list variable is absent, as `checkOutboundRecipients` already defines it; no new variable and no new pattern. Remove the address from logs and thrown errors. Unit tests for allowed, refused and mixed recipients; a source-guard test so a new `permissions.create` that skips the check fails CI; a probe naming which line, if removed, turns which test red. PROD-1b.2 SA condition 11 adds: the inventory search covers provider-side notifications (`permissions`, `sendNotificationEmail`, `invite`, `collaborat`, `notify`) across every executor.

**Line numbers re-verified at `50033f89`.** They match PROD-1b.2's citation: `shareFile` starts at `:844`, the `user` / `group` `POST` is at `:889`, its error log and throw at `:901-902`, the `anyone` / `domain` `POST` at `:930`, its error log and throw at `:942-943`, and the revoke `DELETE` path at `:1271`.

---

## 2. Analysis summary

| Area | What this slice touches | Facts at `50033f89` |
|---|---|---|
| Drive executor | `lib/server/google-drive-plugin-executor.ts` | 15 actions. `shareFile` (`:844-966`) has two `permissions.create` calls: a loop over `email_addresses` for `user` / `group` (`:879-926`), and one call for everything else (`:929-965`). Neither passes `sendNotificationEmail` or `emailMessage`. The loop's error path logs and throws the address and Google's raw body (`:900-902`). The executor imports nothing from `lib/email/` today |
| The check | `lib/email/recipientAllowList.ts` | `isRecipientGuardOn()`, `checkOutboundRecipients(recipients)`, `recipientsOf(...)`, `refusalLogFields(verdict)`, and the message constants `RECIPIENT_REFUSED_MESSAGE`, `CALENDAR_NOTICE_SUPPRESSED_MESSAGE`, `CALENDAR_CHANGE_REFUSED_MESSAGE`. **An empty recipient list is refused** (`unparseable_recipient`, recipientCount 0), so a caller with no address must not call the check. With the guard off, the check returns `allowed` before it reads anything |
| Parameter handling before the executor | `lib/server/base-plugin-executor.ts:36-58`, `lib/server/param-constraint-guard.ts:161-181` | A string where the schema says array becomes a one-element array. An enum value outside the schema is replaced by the declared default: `permission_type` falls back to `anyone`, `role` to `reader`. So `role` is only ever `reader`, `commenter` or `writer`, and an ownership transfer cannot happen |
| Error mapping and retry | `base-plugin-executor.ts:279-289`, `:427-439`; `google-base-plugin-executor.ts` `mapPluginSpecificError` | A thrown error is logged at `error` with `{ err }` (so its message reaches the log) and mapped to the step's `message`. For a Google 400, the mapper extracts Google's own JSON `message` from the thrown text and returns it to the step. The base 401 refresh-and-retry runs only when `httpStatusOf` finds a status, which it reads from a `… failed: NNN` or `… API error: NNN` frame. Today's share errors (`Failed to share file with … : NNN`) have no such frame, so a share 401 is never retried |
| Callers | grep of `app/`, `lib/`, `components/`, `hooks/` | No first-party code calls `share_file`. It is reached only by agent workflows and the `/test-plugins-v2` harness. Nothing can break silently on a refusal |
| Source guard | `lib/__tests__/envConfigHardening.guard.test.ts` | G-7 dispatch patterns `:141-165`, prefilter `:175-176`, registry `:190-227`, pin test `:649-661`, self-tests `:884-947`. The Drive executor is not registered, and no pattern matches it |
| Plugin definition | `lib/plugins/definitions/google-drive-plugin-v2.json` `share_file` (`:1452-1598`) | `permission_type` enum `anyone`, `user`, `group`, `domain` (default `anyone`); `role` enum `reader`, `commenter`, `writer` (default `reader`); `email_addresses` an array of strings. Not changed (definitions are LLM-facing; PROD-1b and PROD-1b.2 did not add `allowlist_suppressed` to any output schema either) |
| Existing tests | `tests/plugins/unit-tests/google-drive.test.ts:217-244` | One `share_file` smoke case, type `anyone`, no addresses. It is unaffected: the guard is on under Jest, but the `anyone` path calls no check |

**Skills checked.** `tenant-isolation-guard`: not engaged. The executor acts on the connected Google account with its own token, and no write is added outside it. `business-os-schema-check`: no database claim. `business-os-entitlements`, `bos-llm-call-standards`, `durable-queue-drain`, `new-api-route`, `new-repository`: not engaged. `new-plugin`: no new action. `v6-pipeline`: this is V2 plugin executor code, not the V6 pipeline. No IntentContract, CapabilityBinderV2, IntentToIRConverter or ExecutionGraphCompiler change, and no plugin name in shared code. The only Drive-specific text is in the Drive executor itself and in the G-7 test patterns, where Gmail and Graph paths already live. `env-change-protocol`: no env change (section 11).

---

## 3. Inventory

### 3.1 Every Drive `permissions` call

| # | Line | Action | Method, path | Can Google email someone? | This slice |
|---|---|---|---|---|---|
| 1 | `:889` | `share_file`, type `user` or `group`, `email_addresses` an array | `POST …/drive/v3/files/{id}/permissions`, once per address, body `{type, role, emailAddress}` | **Yes: a share notification to each address** (to every member, for a group) | **E-10: checked, refused whole** |
| 2 | `:930` | `share_file`, every other case | `POST …/drive/v3/files/{id}/permissions`, body `{type, role}` | No (3.2) | None. Its body is built from `type` and `role` only, so it never carries an address |
| 3 | `:1271` | `revoke_access` | `DELETE …/permissions/{permissionId}` | No: removing access sends no notification (the `permissions.delete` reference has no notification parameter) | None |

`:256` (`get_file_metadata` with `include_permissions`) only names `permissions` as a returned field. It is not a call.

### 3.2 Share types: who can be notified

Google's documentation, as read on 2026-11-27:

- **Method: permissions.create** (Drive API v3 reference), parameter `sendNotificationEmail`: "Whether to send a notification email when sharing to users or groups. This defaults to true for users and groups, and is not allowed for other requests. It must not be disabled for ownership transfers."
- **Resolve errors** (Drive API guide), reason `sendNotificationEmail`: "For permissions of type domain or anyone, email notifications aren't sent." Setting the parameter on such a permission is a 403.
- **Share files, folders, and drives** (Drive API guide): `emailAddress` is "Required when type is user or group"; `domain` is "Required when type is domain".

| `permission_type` reaching the executor | Call | Notifies an address? | This slice |
|---|---|---|---|
| `user`, with a non-empty `email_addresses` array | #1 | **Yes**, each address (Google default true) | Checked |
| `group`, with a non-empty `email_addresses` array | #1 | **Yes**, the group address, which Google delivers to its members | Checked (the group's own address; R-2) |
| `user` or `group` with `email_addresses` an empty array | none (the loop runs zero times), then the metadata read | No: no permission is created | Unchanged, no check (an empty list is refused by the check, and there is nothing to mail) |
| `user` or `group` with `email_addresses` absent | #2, body `{type, role}` | No: Google rejects a `user` / `group` permission with no `emailAddress` | Unchanged |
| `anyone` (also the default) | #2 | No (documented) | Unchanged |
| `domain` | #2 | No (documented). The executor never sends the required `domain` field, so Google rejects it today (O-2) | Unchanged |
| A legacy value (`anyone_with_link`, `anyone_can_view`, `anyone_can_edit`, `specific_users`) | #2 | No. The constraint guard replaces it with the default `anyone` before the executor's legacy map can see it (O-1) | Unchanged |

`email_addresses` given as a single string is turned into a one-element array by the base executor before the executor runs, so it takes row 1 or 2. `role` cannot be `owner` (section 2), so the ownership-transfer case, where notification may not be disabled, cannot occur.

### 3.3 Other provider-side notifications (PROD-1b.2 SA condition 11)

Searched across every file in `lib/server/` (34 executor files), and the deployed scope (`lib/`, `app/`, `components/`, `hooks/`, `middleware.ts`), for `permissions`, `sendNotificationEmail`, `invite`, `collaborat`, `notify`, plus Graph `/invite`, Dropbox `add_file_member` / `add_folder_member` and Box `/collaborations`:

| Term | Hits outside the guarded files | Note |
|---|---|---|
| Drive `permissions` paths | Only the three calls in 3.1 | No other Google executor (Docs, Sheets, Calendar, Gmail) creates a permission |
| `sendNotificationEmail`, `emailMessage`, `transferOwnership` | None | |
| `invite` | Google Calendar and Outlook (already guarded, E-8, E-9); the Business OS invite code under `lib/business-os/invites/` and the `/invite` pages, which send through the shared transport (E-1) or are page paths | No provider-side invite call |
| `collaborat`, `notify` | None that calls a provider | |
| OneDrive | `create_share_link` (`onedrive-plugin-executor.ts:399`, Graph `createLink`) and a `$expand=permissions` read (`:148`) | A sharing link emails nobody. No `invite` call |
| Dropbox | `create_shared_link_with_settings` and `list_shared_links` (`dropbox-plugin-executor.ts:337-368`) | A shared link emails nobody. No `add_file_member` / `add_folder_member` |
| HubSpot, Salesforce and the rest | No send, invite or share endpoint found | |

**Count check:** 3 Drive permission calls = 1 in scope + 2 that cannot notify. No other provider-side notification exists in deployed code today.

---

## 4. Design

### 4.1 Common rules

- **The switch:** `isRecipientGuardOn()`, through `checkOutboundRecipients`, and nothing else. When the guard is off, the check returns `allowed` at once and reads nothing, so every share makes exactly today's calls with exactly today's bodies and URLs.
- **The check:** `checkOutboundRecipients(recipientsOf(parameters.email_addresses))`, called **inline, once**, in the `user` / `group` branch, before the loop and before any Google call. It is called only when `email_addresses` is a non-empty array, because an empty list is refused and there is nothing to mail.
- **What the check sees:** `recipientsOf` flattens the array. An element that is not a string becomes `''`, which the check refuses. An element holding several addresses separated by commas or semicolons is split by the check, so each is checked. A `Name <address>` form is read for the bracketed address.
- **No `sendNotificationEmail` is ever sent.** An allowed share keeps Google's default, so listed people get Google's notification exactly as they get any allowed email. A refused share makes no call at all.

### 4.2 `share_file`, type `user` or `group` (E-10)

| Guard | `email_addresses` | Action | Result |
|---|---|---|---|
| off | any | As today | As today |
| on | empty array | As today (no permission, then the metadata read) | As today |
| on | all allowed | As today: one `POST` per address, unchanged bodies, then the metadata read | As today |
| on | any refused, unparseable, or the list unset | **No Google call at all**: no `permissions.create`, no metadata read | Success-shaped, `allowlist_suppressed: true` (4.4); one `warn` line (4.5) |

The `anyone` / `domain` branch (#2) and `revoke_access` (#3) are not changed.

### 4.3 The error path, every environment (question c)

The loop's failure handling at `:899-903` is replaced:

- Google's body is parsed as JSON inside a `try`. The **reason code** is taken from `error.errors[0].reason` only when it is a plain word (letters and digits only, a short length cap); otherwise it is `unknown`. A word-only value cannot hold an address. The body itself is never logged or thrown.
- **SA condition 7:** the extractor parses from `unknown` and narrows each level, with no new `any` (rule 6). It keeps ASCII letters and digits only, with a cap of **64** characters, because Google's real reason codes run past 40. It is a non-exported function in the Drive executor, not a shared helper.
- **Log** (`error`, the executor's Pino logger): `{ action: 'share_file', permissionType, status, reason, position, recipientCount, createdCount }`. `position` is the 1-based index of the failing address and `createdCount` the permissions already created. No address, no body, and **no permission id**: Drive documents a permission's id as "a unique identifier for the grantee" (REST Resource: permissions), so it identifies the person across files.
- **Thrown message:** `Failed to share file with a recipient: <status> (<reason>).`, followed by ` Recipients earlier in the list keep their access.` **only when `createdCount > 0`** (SA condition 6; the sentence itself carries no number). It holds no address, no body and no count. The status stays in the text so the Google mapper still recognises 401, 403, 404, 429 and 400 as today. It holds no count because the mapper looks for those numbers anywhere in the text, and a count such as 401 would be misread.
- **The message is not framed as `… failed: NNN`.** That frame is what `httpStatusOf` reads, and a status there would switch on the base executor's 401 refresh-and-retry, which reruns the whole loop and re-creates the earlier permissions. Today no share error carries that frame, so this keeps the retry behaviour as it is. A code comment says why, and test E-3 pins it.
- Under a Google 400, the mapper today returns Google's own message to the step. Google's documented `invalidSharingRequest` example is a message that names the recipient's address (Resolve errors guide). With the body gone from the thrown text, the mapper finds no JSON and returns the address-free message above.

### 4.4 Result shape for a refusal (D-5)

Success-shaped, as with PROD-1b's D-5 and PROD-1b.2's D-7: an agent run completes and shows why, rather than failing and being re-run up to the dead-letter cap only to meet the same refusal.

| Field | Value |
|---|---|
| `allowlist_suppressed` | `true`: **the action was not done** (the meaning `send_email` and the Outlook calendar actions already give it) |
| `status` | `'not_shared'` |
| `note` | `Not shared: this environment only shares with addresses on its email allow-list.` |
| `file_id` / `fileId` | the requested file id |
| `permission_ids` / `permissionIds` | `[]` |
| `shared_with` / `sharedWith` | `[]` (not the refused addresses) |
| `web_view_link` / `webViewLink`, `shared_at` / `sharedAt` | `null` |

The camelCase keys mirror today's legacy format, so a workflow reading either form gets the same answer.

### 4.5 Logging (D-6)

Pino, with the executor's existing `this.logger`. Fields: `action: 'share_file'`, `permissionType`, plus `refusalLogFields(verdict)` (`reason`, `isProduction`, `recipientCount`, `refusedCount`). No address and no file name.

| Case | Level | Message |
|---|---|---|
| Share refused (4.2) | `warn` | New constant `SHARE_REFUSED_MESSAGE` in `recipientAllowList.ts`: `Not shared: recipient not on the email allow-list` |
| Google failure in the loop (4.3) | `error` | `Drive share failed for one recipient` |

`RECIPIENT_REFUSED_MESSAGE` ("Email not sent") understates a refused share: the share is not made either. This follows PROD-1b.2 D-8, which gave calendar its own constants for the same reason. The name is provider-neutral, so a future OneDrive or Dropbox guard uses the same search.

### 4.6 Answers to the design questions

**(a) Refuse the whole share, or share with the notification suppressed? Recommendation: refuse the whole share** (D-1).

*This departs on purpose from the PROD-1b.2 D-12 hint that (a) "should match E-8", and SA accepted the departure in this slice's review (section 16, D-1; SA condition 11).*

- **A share has no owner-side effect to keep.** E-8 writes a Google Calendar event with `sendUpdates=none` because the event is the owner's own diary entry and the invitation is a side effect. A permission's only effect is on the other person: they gain access. Sharing silently would still reach the unlisted person, who gains access to a file from a guarded environment. The guard exists to stop a guarded environment reaching real people.
- **It does not depend on Google's undocumented behaviour.** Sharing silently needs `sendNotificationEmail=false`, and what Drive does with that for an address with no Google account is not documented (b). Refusing never sends `false`.
- **It cannot leave a partial share** (d). The check runs on the whole list before the first call.
- **It matches PROD-1b D-2**: a list that mixes allowed and refused recipients is refused whole.
- **Its cost is small.** No first-party caller uses `share_file` (section 2). An agent that shares with an unlisted address on a guarded environment shares nothing, and is told so through `allowlist_suppressed`, the `note` and the `warn` line.

**(b) Drive and a silent share to an address with no Google account. Recommendation: no live check needed under (a)'s answer** (D-2).

- **What the documentation says:** the `permissions.create` reference and the Resolve errors guide say nothing about a silent share to an address with no Google account. The documented `invalidSharingRequest` cases are "Sharing succeeded, but the notification email wasn't correctly delivered" and "The ACL change isn't allowed for this user".
- **Unverified:** that Drive refuses such a share. It is widely reported by developers, not documented by Google, and was not checked live for this plan.
- **Why it does not matter here:** the recommended design never sends `sendNotificationEmail=false`. An allowed address with no Google account gets today's behaviour: Google emails an invitation to a listed address, which is allowed.
- **If SA chooses the silent share instead,** this becomes blocking. A mixed list would then fail at the first address with no Google account, after the earlier silent permissions were made, and Google's error text names that address. It would need a live check on a guarded environment with a test address, and its own refusal handling.

**(c) The address in the error log and thrown error. Recommendation: counts, status and a reason code only, on every environment** (D-3). Design in 4.3. Google's raw body is dropped too, not only our own interpolation: the documented `invalidSharingRequest` body names the address. Regex-redacting addresses out of Google's body was considered and rejected. It is a new redaction pattern, and the body can also carry other personal text (the documented `sharingRateLimitExceeded` message names the file).

**(d) A failure partway through the loop. Recommendation: no rollback; make it visible; file the rest** (D-4).

- **The guard adds no partial state:** a refusal happens before the first call.
- **What is left is a Google-side failure on a list that is entirely allowed, or on production.** Examples: a domain policy refusal, a rate limit, or Google's documented 400 "the items were successfully shared but emails could not be sent". That last one means the failing permission may exist too.
- **Behaviour is unchanged:** the loop still stops and throws. The log now records `position`, `recipientCount` and `createdCount`, and the thrown message tells the step that earlier recipients keep their access.
- **Revoking the earlier permissions was considered and rejected.** Those people have already been emailed, so a revoke leaves them a link that no longer works. A revoke can fail as well. It also changes production behaviour, which is outside this slice's goal.
- **A success-shaped partial result was rejected too.** It would report a failed step as a success in production.
- **A Drive batch request** is not documented as atomic, so it would not remove the problem.
- **Filed as O-6** for the plugin owner.

---

## 5. Source guard (G-7)

All changes are in `lib/__tests__/envConfigHardening.guard.test.ts`, in the existing one-pass scan. There is no new suite and no new CI job. Patterns are described in words, because the docs folder is scanned by Tailwind and must not hold backslash-escaped text.

| Item | Change |
|---|---|
| New dispatch pattern: Drive permissions paths | `/files/`, then one path segment (no slash, whitespace, quote or backtick, so a template id counts as one segment), then `/permissions`, followed by a quote, backtick, slash or `?`. Bounded by lookarounds only, with no newline, anchor or multiline flag. Every path is counted, the revoke too, so a future `permissions.update` (which can transfer ownership and mail the new owner) is counted as well. **Measured at `50033f89`:** across the deployed scope it matches only `lib/server/google-drive-plugin-executor.ts`, at `:889`, `:930` and `:1271`. It does not match the calibrate route's prose ending in `authentication/permissions` and a backtick (`app/api/v2/calibrate/batch/route.ts:2248`, no `/files/<id>/` before it), OneDrive's `$expand=permissions`, or the `permissions(id, …)` field list at `:256` |
| New dispatch pattern: the notification parameter | `sendNotificationEmail` as a whole word. Zero hits today. Any future code that sets it, to either value, changes a count and is reviewed |
| **New dispatch pattern: the SDK form (SA condition 2)** | `permissions` as a whole word (not preceded by a letter, digit or underscore), a dot, then `create` or `update`, then an opening parenthesis. The same shape as the existing `messages.send(` pattern. `googleapis` is a dependency, and `drive.permissions.create({...})` is the most natural new unguarded share, which no path pattern sees. **Measured: zero hits today**, so no pin changes |
| New dispatch patterns: person-sharing calls of the other storage plugins (D-7) | Graph's drive-item invite (`/items/`, one segment, `/invite`, followed by a quote, backtick or `?`) and Dropbox's `sharing/add_file_member` and `sharing/add_folder_member`. **Zero hits today.** OneDrive and Dropbox are installed plugins, and these are the calls that mail a person by default. Same precedent as PROD-1b.2's zero-hit Graph message send and reply patterns. Neither matches the `/invite` page paths or `lib/business-os/invites/`. **Kept isolated** (SA D-7): its own pattern constant, its own prefilter alternatives at the end of the literal, its own self-test block. Declining it removes those three items and nothing else |
| Prefilter | Narrow alternatives added to the existing latin1 regex: `/files/<segment>/permissions`, `sendNotificationEmail`, `permissions.create` or `permissions.update` (SA condition 2), and, for D-7, `/items/<segment>/invite` and `add_file_member` or `add_folder_member`. No bare word such as `permissions` or `invite` is added, so no extra file is decoded beyond the Drive executor (measured: the new alternatives admit that one file only). Dev records the suite time before and after. Budget: the existing +1 s on CI (PROD-1b SA condition 13) |
| New registry entry | `lib/server/google-drive-plugin-executor.ts`: **dispatch 3, checks 1**. Reason: `E-10 share_file (PROD-1b.3): user and group shares are refused whole when any address is refused, checked once before the first permissions call. Drive permission paths 3 (user/group create, anyone/domain create, which carries no address, revoke). Checks 1`. No new comment in the executor may name a Drive permissions path or write the check's name followed by a parenthesis (PROD-1b.2 SA condition 9), so the pin has no comment allowance. The import line does not count, because the check pattern needs the opening parenthesis |
| Pattern self-tests | Run in LF and CRLF forms. Counted once each: the template `/drive/v3/files/${fileId}/permissions`, `/files/${id}/permissions?fields=id`, `/files/${id}/permissions/${permissionId}`, a `sendNotificationEmail` query-parameter set, **`drive.permissions.create(` and `.permissions.update(` (SA condition 2)**, and for D-7 `/me/drive/items/${id}/invite`, `sharing/add_file_member`, `sharing/add_folder_member`. Not counted: the calibrate prose form, `include_permissions`, the `permissions(id, type` field list, `?$expand=permissions`, **`permissions.list(`, `permissions.delete(` and an identifier such as `createPermissions(` (SA condition 2)**, and for D-7 `'/invite'`, `platformUrl('/invite')`, `/api/business-os/invites`. A further self-test checks that the prefilter admits every new form |

**What fails CI afterwards:**
- a new Drive `permissions` call in the executor changes the pinned dispatch count;
- removing the check changes the pinned check count;
- a new file with a Drive permissions path, `sendNotificationEmail`, a `permissions.create(` / `permissions.update(` SDK call, a Graph drive-item invite or a Dropbox add-member call is not in the registry (mutations e and k, 10.2);
- the existing self-test fails if the new reason contains "PENDING".

**Residuals:**
- The one SA accepted for G-7. A check moved away from its call, at the same count, passes. The unit tests in 10.1 cover the behaviour (S-2 fails if the check runs after the first `POST`; mutation c).
- **A path built by string concatenation is not counted** (SA condition 2), for example `'/files/' + id + '/permissions'`. Every G-7 path pattern already has this residual.
- **D-7's Graph invite pattern does not count the path-addressed form** (SA condition 10): `root:`, then a path, then `:/invite`. It has zero hits, so this is a residual, not a gap.

---

## 6. Decisions needed from SA

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D-1 | (a) A user or group share with any address refused | **A: refuse the whole share, no Google call.** B: share with `sendNotificationEmail=false`. C: share with the allowed addresses only (notified), and the refused ones silently | **A** (4.6 a). B and C still give a real person access from a guarded environment, depend on undocumented Drive behaviour (D-2), and can fail partway. C also changes who the share is for |
| D-2 | (b) A silent share to an address with no Google account | **A: no live check, because D-1 A never sends `false`.** B: check it live on a guarded environment | **A.** The documentation is silent. Drive's refusal is unverified, and it is marked so in 4.6 b. It becomes blocking only if D-1 is B or C |
| D-3 | (c) The address in the error log and throw | **A: status, a word-only reason code and counts; no body, no permission id; on every environment (4.3).** B: redact addresses out of Google's body. C: change it only when the guard is on | **A.** B is a new redaction pattern and leaves other personal text, such as file names. C keeps the leak in production, and the brief says remove it |
| D-4 | (d) A Google failure partway through the loop | **A: no rollback; the log gains position and counts, the message says earlier recipients keep access; file O-6.** B: revoke the earlier permissions. C: return a success-shaped partial result | **A** (4.6 d) |
| D-5 | Refusal result | **Success-shaped with `allowlist_suppressed: true`, `status: 'not_shared'`, `note`, empty `permission_ids` and `shared_with` (4.4).** Throw | **Success-shaped**, as PROD-1b D-5 and PROD-1b.2 D-7: a thrown error fails the run and a scheduled run is re-run into the same refusal |
| D-6 | Refusal log line | **A new provider-neutral constant `SHARE_REFUSED_MESSAGE` (`warn`).** Reuse `RECIPIENT_REFUSED_MESSAGE` | **New constant**, the PROD-1b.2 D-8 reasoning: "Email not sent" understates it, because the share is not made either |
| D-7 | G-7 pattern scope | A: the Drive permissions path and `sendNotificationEmail` only. **B: also the zero-hit Graph drive-item invite and Dropbox add-member patterns** | **B.** It changes no count today, guards the next likely gap in two installed plugins, and touches neither plugin's code. A is the narrower option if SA wants this slice limited to Drive |
| D-8 | A group address on the list | **Accept as residual.** Refuse every group share while the guard is on | **Accept.** Google delivers a group share to its members, and the check can only see the group's address. This is the same residual PROD-1b accepted for a listed mailing-list address on email (R-2) |
| D-9 | `sendNotificationEmail` for an allowed share | **Leave it absent: today's request, byte for byte.** Always send `false` while the guard is on | **Absent.** Listed testers get Google's notification, as they get any allowed email. Sending `false` would change allowed behaviour and needs nothing the guard requires |

---

## 7. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `lib/server/google-drive-plugin-executor.ts` | modify | Inside `shareFile`: the inline check and the refusal (4.2, 4.4), and the address-free error path (4.3). Import `checkOutboundRecipients`, `recipientsOf`, `refusalLogFields` and `SHARE_REFUSED_MESSAGE`. Nothing else in the file changes |
| `lib/email/recipientAllowList.ts` | modify | One exported constant, `SHARE_REFUSED_MESSAGE` (D-6). No logic change |
| `tests/plugins/unit-tests/google-drive.test.ts` | modify | A new `PROD-1b.3 share guard` describe (10.1), with the logger recorded as in the Outlook suite and the environment set and restored per test. The existing `anyone` smoke case is not changed |
| `lib/__tests__/envConfigHardening.guard.test.ts` | modify | Section 5 |
| `docs/workplans/prod-1b-email-guard-cron-auth-workplan.md` | modify | The E-10 row (3.2) and the section 15 row point to this slice; a Change History row (the master doc records every slice stage) |
| this workplan | create | |

No migration, no plugin definition change, no new route and no env variable.

---

## 8. `console.*` in touched files

CLAUDE.md § Logging. Measured at `50033f89`:

| File | `console.*` calls |
|---|---|
| `lib/server/google-drive-plugin-executor.ts` | 0 |
| `lib/email/recipientAllowList.ts` | 0 |
| `tests/plugins/unit-tests/google-drive.test.ts` | 0 |
| `lib/__tests__/envConfigHardening.guard.test.ts` | 0 |
| **Total** | **0 in 4 files**: nothing to flag or convert |

The Drive executor does use Pino in a non-standard way in many places: a printf-style extra argument after the message, for example a `'DEBUG: … failed:'` message followed by the error body. Only the touched line at `:901` is corrected here (O-7).

---

## 9. Task list

- ✅ 0. Branch confirmed (`fix/prod-1b3-drive-share-guard`, from `50033f89`). Workplan written. SA reviewed it (approved with conditions); conditions 1 to 3 written into sections 5 and 10, and 5 to 11 folded into sections 4.3, 4.6, 5, 10 and 12, before any code.
- ✅ 1. `SHARE_REFUSED_MESSAGE` in `recipientAllowList.ts`.
- ✅ 2. Drive executor: the inline check and the refusal result in `shareFile` (4.2, 4.4); the error path (4.3) with a word-only reason extractor and an unframed message; a comment explaining the refusal and why the message has no `failed:` frame, which names no Drive path and does not write the check's name followed by a parenthesis. The loop header is unchanged: the failing position is `createdCount + 1`, since each success keeps one id.
- ✅ 3. Drive tests (10.1), including the log recorder and per-test environment: 24 new cases (S-1 to S-16, E-1 to E-7, E-5b).
- ✅ 4. G-7 patterns, prefilter, the Drive registry entry (dispatch 3, checks 1), and the self-tests (section 5): 23 new self-tests. Suite time recorded before and after (section 10.3).
- ✅ 5. Negative checks (10.2); results in 10.3. Each is applied by a script, runs only the test it should break, and restores the original bytes in a `finally`. sha256 of each file and of `git diff` are taken before and after.
- ✅ 6. Ship drill step 1 (Dev part): typecheck filtered to the touched files (check the run completed with no OOM); the `lint:hooks` config on the touched `lib/` files; the Drive, Google Calendar, Outlook, Gmail and `lib/email/__tests__` suites, `lib/server/__tests__` and the guard suite (10.3). Still open for QA: `npm run build` and `test:gate` diffed against `50033f89`.
- ✅ 7. Docs: the PROD-1b workplan rows (section 7): the E-10 and section 15 rows link this slice, and a Change History row. After deploy, TL updates the step 1b notice and marks the A-6 gate (section 11); that part is still open.

---

## 10. Test plan

All tests use mocked `fetch` (`tests/plugins/common/mock-fetch.ts`) and no network (`tests/jest-no-network.ts`). The guard is on under Jest (no `VERCEL_ENV`). Each case sets `EMAIL_RECIPIENT_ALLOWLIST` to one fixture domain and restores `process.env` afterwards. Fixtures use one address on that domain ("listed") and one on a reserved example domain that is not on the list ("unlisted"). Production is simulated with `VERCEL_ENV=production`, as in the Outlook suite.

### 10.1 `tests/plugins/unit-tests/google-drive.test.ts`, describe "PROD-1b.3 share guard"

| # | Case | Expectation |
|---|---|---|
| S-1 | `user`, two listed addresses | Two `POST …/permissions`, bodies `{type:'user', role, emailAddress}` in order, then the metadata `GET`; neither URL contains `sendNotificationEmail`; `permission_ids` has both ids; no `allowlist_suppressed` (**happy path**). **SA condition 8:** each URL is compared by equality with today's exact URL, and each body as the exact JSON string, never with a contains or partial match |
| S-2 | `user`, one listed and one unlisted (mixed) | **Zero fetch calls**; `allowlist_suppressed: true`, `status: 'not_shared'`, `permission_ids: []`, `shared_with: []`; one `warn` line with `SHARE_REFUSED_MESSAGE`, `recipientCount: 2`, `refusedCount: 1`, `reason: 'recipient_not_allowed'` (**failure path**) |
| S-3 | `user`, all unlisted | Zero calls; refused |
| S-4 | `user`, guard on and the list unset | Zero calls; `reason: 'allowlist_unset'` |
| S-5 | `group`, an unlisted group address | Zero calls; refused |
| S-6 | `group`, a listed group address | One `POST` with `type:'group'`, then the metadata `GET` |
| S-7 | `user`, an element that is not a string | Zero calls; `reason: 'unparseable_recipient'` (fail closed) |
| S-8 | `user`, one element holding a listed and an unlisted address joined by a comma | Zero calls; refused (the check splits it) |
| S-9 | `user`, `email_addresses` given as one unlisted string | Zero calls; refused (the base executor makes it an array first) |
| S-10 | `user`, an empty array | Today's behaviour: only the metadata `GET`; success with `permission_ids: []`; no `allowlist_suppressed` |
| S-11 | Production with the list absent, one listed and one unlisted address | Exactly today's calls: two `POST`s with byte-identical URLs and bodies, then the `GET`; no `allowlist_suppressed`. **SA condition 8:** URLs compared by equality, bodies as exact JSON strings, and **no `warn` line is logged** |
| S-12 | Production with the list set, an unlisted address | Zero calls; refused (same switch) |
| S-13 | `anyone`, with an unlisted address in `email_addresses` | One `POST`, body exactly `{type:'anyone', role:'reader'}` (no `emailAddress`, no `sendNotificationEmail`), then the `GET`; not refused |
| S-14 | `domain` | One `POST`, body exactly `{type:'domain', role:'reader'}`: the call carries no address (it fails at Google today, O-2; the mock answers success) |
| S-15 | `user` with no `email_addresses` | One `POST`, body exactly `{type:'user', role:'reader'}`, with no `emailAddress`: the second call never carries an address |
| S-16 | **SA condition 5.** `permission_type: 'specific_users'` with an unlisted address, through `executeAction`, guard on | No request body contains `emailAddress`, and no request URL or body carries the address. Pins today's behaviour (O-1: the constraint guard turns it into `anyone`), and still holds after an O-1 fix (the share is then refused with zero calls), so O-1 can never become a mail path. **O-1 itself is not fixed here** |
| E-1 | `user`, two listed addresses; the second `POST` answers 400 with a body modelled on Google's documented `invalidSharingRequest` example, naming that address | An error result. Neither `result.error` nor `result.message` contains either fixture address or any of Google's body text. One `error` line `Drive share failed for one recipient` with `status: 400`, `reason: 'invalidSharingRequest'`, `position: 2`, `recipientCount: 2`, `createdCount: 1` (**failure path, c**). **SA condition 6:** the message contains "Recipients earlier in the list keep their access." |
| E-2 | E-1, but production with the list absent | The same address-free result and log: the (c) change applies everywhere |
| E-3 | `user`, two listed addresses; the second `POST` answers 401. **SA condition 1: its own executor**, built with a user-connections mock whose `refreshToken` resolves a connection with a **different** access token, and which also provides `recordDeadGrant` (resolving). With the shared harness the refresh returns the refused token, so the base executor reports instead of retrying, and the test could not fail | **Exactly two fetch calls**, and `refreshToken` is never called: no refresh-and-retry rerun of the loop (d; pins the unframed message). The step's message is the plugin's `auth_failed` text, as today. Mutation (i) must turn it red, with the fetch count recorded |
| E-4 | The failing body is not JSON | `reason: 'unknown'`; no body text in the log or the message |
| E-5 | The failing body's reason is not a plain word (it holds an `@`) | `reason: 'unknown'` |
| E-5b | **SA condition 7.** The failing body's reason is a long real-shape code (`cannotShareTeamDriveTopFolderWithAnyoneOrDomains`, 48 characters) | The reason is kept as is: the cap is at least 64 |
| E-6 | The second `POST` answers 403 | The step's message is the plugin's `permission_denied` text, as today (the mapper still sees the status) |
| E-7 | **SA condition 6.** The **first** `POST` fails (position 1, nothing created) | `position: 1`, `createdCount: 0`, and the message does **not** contain "keep their access" |
| P-1 | S-2, S-5, S-8, E-1, E-2 | No logger call at `info`, `warn` or `error` carries a fixture address or Google body text. `createLogger` is replaced by a recorder, as in the Outlook suite. Each call's arguments are serialised, including an `Error`'s `message` and `stack`, which plain JSON drops, so the base executor's `{ err }` line is searched too. `debug` is left out because of the base executor's pre-existing normalisation line (O-5) |

The existing `[smoke]` `share_file` case (`anyone`, `:217-244`) stays as it is, and must still pass.

### 10.2 Negative checks and the probe (Dev, then QA; every file restored byte-exact)

**SA condition 3: every mutation is type-valid.** Jest runs through ts-jest, which reports type errors, so a mutation that does not compile turns the whole file red and proves nothing. Each mutation below is written to compile (for example, (a) replaces the call with a literal typed as `OutboundRecipientVerdict`, through an inline type import, so no import line changes). For each one, Dev records which tests went red and confirms that every other test in the same files stayed green. A whole-file failure counts as a failed mutation, not a red.

| # | Mutation | Expected red |
|---|---|---|
| a | **The probe:** replace the inline `checkOutboundRecipients(recipientsOf(parameters.email_addresses))` call in `shareFile` with an always-allowed literal typed as `OutboundRecipientVerdict` | G-7 pin (checks 1 to 0) **and** S-2 (two `POST`s are made) |
| b | Delete the refusal's early return | S-2, S-3, S-5 |
| c | Move the check to after the first `POST` (same count) | S-2 (the accepted G-7 residual, caught by the unit test) |
| d | Add a second `fetch` to a `/drive/v3/files/${id}/permissions` template in the executor, in a method nothing calls | G-7 pin (dispatch 3 to 4) |
| e | A new `lib/` file with a Drive permissions path | G-7 registry (unregistered file) |
| f | Add `sendNotificationEmail=false` to the loop's URL | G-7 pin (dispatch) and S-1 / S-11 (URL changed) |
| g | Put the address back into the thrown message | E-1 and P-1 |
| h | Log Google's raw body again | E-1 and P-1 |
| i | Frame the thrown message as `Drive share failed: <status>` | E-3 (the 401 retry reruns the loop: more than two calls, and `refreshToken` is called). **SA condition 1:** only red because E-3's own harness hands back a different token |
| j | Put "PENDING" in the Drive reason | The existing no-`PENDING` self-test |
| k | **SA condition 2.** A new `lib/` file with a `drive.permissions.create(` call (type-valid, against a local interface) | G-7 registry (unregistered file) |
| l | **SA condition 6.** Append "keep their access" whatever `createdCount` is | E-7 |
| m | **SA condition 7.** Lower the reason cap to 40 characters | E-5b |

### 10.3 Results (Dev, 2026-11-27)

**Suites, after the change.** Run on the branch worktree, no network:

| Run | Result |
|---|---|
| `tests/plugins/unit-tests/google-drive.test.ts` | 75 / 75 pass (24 new: S-1 to S-16, E-1 to E-7, E-5b; the existing `anyone` smoke case unchanged and passing) |
| `lib/__tests__/envConfigHardening.guard.test.ts` | 137 / 137 pass (114 before; 23 new self-tests). The G-7 pin holds with the Drive executor registered at dispatch 3, checks 1 |
| `lib/server/__tests__` + Drive, Google Calendar, Outlook + `lib/email/__tests__` + the guard suite, one run | 35 suites, 722 / 722 pass |
| `tests/plugins/unit-tests/google-mail.test.ts` | 54 / 54 pass |
| `lint:hooks` config on the touched `lib/` files | exit 0 |
| `npx tsc --noEmit -p .`, `NODE_OPTIONS=--max-old-space-size=8192` | Completed (exit 2 from the repo's pre-existing errors, 1,850 diagnostic lines). **0 diagnostics in the four touched code files.** No OOM or V8 trace. Semantic diagnostics (TS2339, TS2322 and others) were printed, so the semantic pass ran; the only two TS1xxx lines are pre-existing TS1501 in untouched test files |

**Guard suite time.** The only per-file work added is the prefilter (every new pattern only runs on files the prefilter admits). Over 5,403 files under `lib/`, `app/`, `components/`, `hooks/` (a superset of the deployed scope), best of 7: old prefilter 886 ms, new 965 ms, about +80 ms, measured while a full `tsc` ran alongside. The prefilter admits the same 122 files before and after, so no extra file is decoded. Within the +1 s CI budget. Whole-suite wall time is dominated by ts-jest's compile cache (31 s cold before, 15 s and 5.5 s warm after), so it is not a usable comparison.

**Mutations (10.2), all applied by a script.** Each was applied by an exact, unique string match. Both the Drive suite and the guard suite were run under every mutation (212 tests). The original bytes were restored in a `finally`. The sha256 of the four touched files was equal before and after every mutation and at the end. The two new-file mutations (e, k) were also compiled alone with `tsc --strict` (exit 0), and removed afterwards. **No mutation failed a whole file**: every run executed all 75 + 137 tests, so each red is an assertion, not a compile error.

| # | Red (every other test in both files stayed green) |
|---|---|
| a, the probe | G-7 pin; S-2, S-3, S-4, S-5, S-7, S-8, S-9, S-12 (9 of 212) |
| b | S-2, S-3, S-4, S-5, S-7, S-8, S-9, S-12 (8) |
| c | the same 8 refusal cases; G-7 stays green (the accepted residual, caught by the unit tests) |
| d | G-7 pin only (dispatch 3 to 4); the Drive suite green, so the added method compiles |
| e | G-7 registry only (unregistered file) |
| f | G-7 pin; S-1, S-11 (URL equality) (3) |
| g | E-1, E-2, E-4, E-5, E-7 (the address in the message, and in the base executor's `{ err }` line: P-1) (5) |
| h | E-1, E-2, E-4, E-7 (P-1: Google's body in the error line) (4) |
| i | **E-3 only: 3 fetch calls instead of 2.** The third is a re-share with the first recipient under the refreshed token, which is the rerun the unframed message prevents (SA condition 1) |
| j | The no-`PENDING` self-test only |
| k | G-7 registry only (an unregistered `drive.permissions.create(` file; SA condition 2) |
| l | E-7 only |
| m | E-5b only |

**The probe (named line, named red):** in `shareFile`, the line `const verdict = checkOutboundRecipients(recipientsOf(parameters.email_addresses));`. If it is replaced by an always-allowed verdict, the G-7 pin fails (checks 1 to 0) and S-2 fails (two `POST`s are made to a list holding an unlisted address).

---

## 11. Environment changes

**None.** No new variable: the slice reads `EMAIL_RECIPIENT_ALLOWLIST` and `VERCEL_ENV` only through the existing functions, so `catalogueDrift.guard` sees no new read. There is no catalogue row change, cron, setting or third-party configuration. Google Drive needs no new scope, because the refusal makes fewer calls, not more. Setting the allow-list itself is S3.3b, not this slice.

**After deploy (TL, not an env change):** PROD-1b section 12 step 1b's notice says the list does not stop Google Drive share notifications "until PROD-1b.3". Once this is deployed, TL tells the user that it now does. On a guarded environment, a user or group share that includes any unlisted address is not made at all. The A-6 gate in PROD-1b section 12 step 5 is then met for PROD-1b.3. Evidence: the deployment's commit SHA equals the merge commit. No click-through test is asked for. Behaviour is proved by 10.1 and 10.2.

---

## 12. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | A tester expects a share to an unlisted address to work on staging | `allowlist_suppressed`, `status`, the `note` in the result, and the `warn` line. TL's notice (section 11) |
| R-2 | A listed group address whose members include unlisted people: Google mails each member | Accepted residual (D-8), the same as a listed mailing-list address on email in PROD-1b |
| R-3 | The step no longer sees Google's own text for a failed person share, which helped diagnosis and the calibration "shadow" error detection | The status and Google's reason code are kept in the message and the log. The `anyone` / `domain` error path is unchanged |
| R-4 | The (c) change alters error text in production too | Intended and in scope. Requests are unchanged (S-11), and the mapper's status recognition is unchanged (E-3, E-6) |
| R-5 | While the list is set on today's Production target (the staging world, PROD-1b SA-E1), a live user's Drive shares to unlisted people stop | Intended, the same trade-off SA approved for E-3 to E-9. TL's notice |
| R-6 | G-7 residual: a check moved away from its call at the same count | Negative check (c) and S-2 |
| R-7 | Guard suite time | The patterns go into the one-pass scan. The prefilter alternatives are narrow (no bare word), and time is recorded before and after. +1 s CI budget |
| R-8 | (b) is unverified | Not relied on: the design never sends `sendNotificationEmail=false` (D-2) |
| R-9 | **SA condition 9.** A refused share's step `message` is the definition's success text, "Shared file", in the same way a refused Gmail send reads "Sent email" today | The result's `allowlist_suppressed`, `status` and `note` say what really happened. Not changed here: the fix belongs in the base executor for every guarded action, so it is a follow-up for TL to file |
| R-10 | Under a Google 403 whose body named a disabled API, the mapper used to find the "it is disabled" text in Google's body and return its `service_disabled` advice. That body is no longer in the thrown text, so such a 403 on a person share now gets the `permission_denied` text | Part of R-3's diagnostic cost. Google's reason code (for a disabled API, typically `accessNotConfigured`; not checked live) is still in the message and the log. The `anyone` / `domain` path keeps the old text (O-4) |

---

## 13. Rollback

| Situation | Steps |
|---|---|
| Anything in this slice misbehaves | Revert the single commit. Drive share notifications are then unguarded again on guarded environments, so **testers must stay off the staging host until a forward fix lands** (the A-6 gate). No data, migration or env change to undo |
| Env-only response | None specific to this slice. Removing the list from Production turns the whole guard off there (PROD-1b section 14), so TL decides |
| Fast path | Vercel Instant Rollback has the same effect as a revert. Never across the production cutover |

---

## 14. Out of scope

- The rest of the Drive plugin: every other action, the definition JSON (O-3), the `anyone` / `domain` error path (O-4), the legacy `permission_type` mapping (O-1), and the missing `domain` field (O-2).
- Every other plugin's code, including OneDrive and Dropbox. D-7 adds zero-hit **source-guard patterns** for them, and no code change.
- Setting the allow-list itself, which is S3.3b.
- The logger-redaction follow-up for parameter dumps at `debug` (O-5).
- A rollback or batching design for a partial share (O-6).

---

## 15. Observed, out of scope

| # | Observation | Where | Note |
|---|---|---|---|
| O-1 | **A legacy `specific_users` share becomes a public link.** The constraint guard replaces any `permission_type` outside the enum with the default `anyone` before the executor runs, so the executor's legacy map (`:857-866`) never sees `specific_users`, which it would have mapped to `user`. A workflow that asked to share with specific people instead creates an "anyone with the link" permission. This was found by reading the code and was not run. It widens access and sends no mail, so it is not A7 | `param-constraint-guard.ts:161-174`; `google-drive-plugin-executor.ts:854-866` | TL to file. A privacy issue in its own right. **Fixed by D-O1 ([workplan](/docs/workplans/d-o1-drive-share-scope-workplan.md), branch `fix/d-o1-drive-share-scope`), code complete 2026-12-06, awaiting SA code review, not merged.** The definition drops the `permission_type` default, so the guard passes `specific_users` through, and the executor resolves the type once and fails closed. `specific_users` now reaches this slice's check; S-16 now asserts the refusal with zero calls |
| O-2 | `domain` shares never work. Google requires `domain` for that type, and the executor never sends it | `:871-874`, `:930-937` | Every domain share is refused by Google today. No mail |
| O-3 | The definition lists `email`, `type` and `send_notification` under `optional_params`, but none is in the parameter schema and the executor reads none of them | `google-drive-plugin-v2.json:1472-1477` | LLM-facing drift. A model may believe it can turn notifications off. Owner of the definition to decide |
| O-4 | The `anyone` / `domain` error path logs and throws Google's raw body. No person's address is sent on that path, but the documented `sharingRateLimitExceeded` body names the file | `:940-944` | Unchanged here |
| O-5 | The base executor logs a string parameter it normalises to an array, value included, at `debug`. For `email_addresses` given as a string, that is an address | `base-plugin-executor.ts:40` | The same class as PROD-1b.2 O-5, already to be filed across the executors. Not changed here |
| O-6 | A Google-side failure partway through a person share leaves the earlier permissions, and their notifications, in place. A re-run creates them again. Whether Google re-sends a notification for an existing permission is not documented | `:882-907` | D-4. Candidate for the plugin owner: pre-validation or a clearer partial result |
| O-7 | Pino is called printf-style throughout the Drive executor (an extra argument after the message) | for example `:544`, `:614`, `:666`, `:721`, `:819`, `:942` | Not `console.*`. Only the touched `:901` line is corrected here |

---

## 16. SA Review Notes

**Reviewed by SA, 2026-11-27. Workplan review only; no code exists yet.**
**Status: Approved with conditions.** 4 blocking conditions (1 to 4) and 7 non-blocking ones (5 to 11). Dev may start once conditions 1 to 3 are written into sections 5 and 10. Condition 4 must be met before merge.

### How it was checked

Everything was read at `50033f89`, in this branch's worktree.

| Claim in the plan | Checked against | Result |
|---|---|---|
| `shareFile` lines: `:844`, loop `POST` `:889`, error `:900-902`, single `POST` `:930`, revoke `:1271` | `google-drive-plugin-executor.ts` | ✅ As stated. The loop's error line logs the address in the message text and the raw body twice |
| An out-of-enum value is replaced by the declared default before the executor runs | `param-constraint-guard.ts:161-174`; `base-plugin-executor.ts` step 0b | ✅ Applied for every action with a parameter schema, with no flag. `role` can only be `reader`, `commenter` or `writer`, so no ownership transfer |
| A string becomes a one-element array | `base-plugin-executor.ts:36-46` | ✅ |
| Guard off: the check returns before reading anything; an empty list is refused | `recipientAllowList.ts` | ✅ `recipientsOf` is pure, so evaluating its argument on production does no work that matters |
| A share 401 is never retried today | `httpStatusOf` | ✅ It reads a status only after `API error:` or `failed:`. Today's text is `Failed to share file with <address>: NNN`, which has no such frame, and Google's 401 body has none either |
| The Google mapper keys off substrings | `google-base-plugin-executor.ts:28-92` | ✅ It looks for `401`, `quota`, `429`, `rateLimitExceeded`, `403`, `404`, `400`, `invalid` anywhere in the text. Keeping Google's reason code in the new text keeps today's mapping for the rate-limit reasons, which arrive as 403s. Under a 400 it returns Google's JSON message when braces are present, else the error text |
| The new path pattern hits only the three Drive calls | SA grep over the deployed scope | ✅ Three hits, all in the Drive executor |
| No first-party caller of `share_file` | grep | ✅ Only the executor's own `switch` |
| The G-7 patterns catch a new unguarded `permissions.create` | `package.json`; section 5 | ❌ **Only the REST path form.** `googleapis` is a dependency, and an SDK call is counted by nothing. See condition 2 |
| E-3 pins the unframed message | `tests/plugins/common/test-helpers.ts`, `mock-user-connections.ts` | ❌ **E-3 cannot fail as written.** See condition 1 |

### Production with the list unset

**Requests are byte-for-byte unchanged.** With the guard off, the check returns allowed before it reads anything, the refusal branch is unreachable, and no `sendNotificationEmail` is ever added (D-9). URLs, bodies, headers and the metadata read are the same as today.

**What does change on production** is only the error path of a failed `user` or `group` share: the error log line, the thrown text, and the step's message under a Google 400 (now our address-free text instead of Google's own message). The 401 retry behaviour is unchanged, and so is the `anyone` / `domain` error path (O-4).

**That change is acceptable inside this slice.** The approved scope's (c) says "Remove it", and the brief says to remove the address from logs and thrown errors. Doing it only while the guard is on (D-3 C) would keep the leak on production, which is where real addresses are. "Production unchanged" in the brief is about what is sent to Google, and that holds. R-3 records the diagnostic cost. The status and the reason code are kept, which covers most of it.

### Rulings

| # | Ruling | Reason |
|---|---|---|
| D-1 | **Approve A** (refuse the whole share, no Google call) | PROD-1b.2 D-12 said (a) "should match E-8". This plan departs from that on purpose, and SA accepts the departure. E-8 still writes the event because the event is the owner's own diary entry. A permission has no owner-side effect: its only effect is that another person gets access. A silent share would still give a real person access from a guarded environment. A also avoids (b) altogether and cannot leave a partial share. Refusing a mixed list whole matches PROD-1b D-2 |
| D-2 | **Approve A** (no live check) | It is marked unverified, and the design does not rely on it. It becomes blocking only if a later change moves D-1 to B or C, or D-9 to "always send false" |
| D-3 | **Approve A**, with conditions 6 and 7 | Regex redaction (B) would be a new pattern and would still leave file names. C keeps the leak on production |
| D-4 | **Approve A** (no rollback; position and counts logged; O-6 filed) | A revoke after Google has already mailed people leaves them a dead link and can fail itself. A batch request is not documented as atomic. A success-shaped partial result would hide a failure on production |
| D-5 | **Approve** (success-shaped, `allowlist_suppressed: true`, `status: 'not_shared'`) | The same as the Gmail and Outlook refusals. See condition 9 for the step message |
| D-6 | **Approve** (`SHARE_REFUSED_MESSAGE`) | PROD-1b.2 D-8 reasoning. A new string constant in the module does not break its "pure, no logger" promise |
| D-7 | **Approve B, as an explicit scope addition** | It only touches the guard test, has zero hits, changes no count, and touches no OneDrive or Dropbox code. It follows the PROD-1b.2 zero-hit Graph patterns. It is still outside "Drive", so TL names it in the PR description. If the user declines it, fall back to A and change nothing else. Condition 2 (the SDK form) is not part of D-7. It is Drive, and in scope |
| D-8 | **Approve** (accept the group residual) | The same residual PROD-1b accepted for a listed mailing-list address |
| D-9 | **Approve** (leave it absent) | Allowed behaviour stays byte-identical, and an allowed tester gets Google's mail like any allowed email |

### O-1: real, and separate from this slice

**Confirmed from the code** (not run live, as Dev also says). `permission_type: 'specific_users'` is not in the enum, so the constraint guard swaps in the default `anyone` before `shareFile` runs. The executor's legacy map (`:857-866`) never sees that value. Because the person-share branch requires `user` or `group`, `email_addresses` is ignored, and `:930` creates an "anyone with the link" permission. A request to share with named people turns into a public link, with no error.

**It is likelier than "legacy" suggests.** The definition's own `email_addresses` description says "(for specific_users permission type)", and the sample output shows `anyone_with_link`. So the LLM-facing text points a model at the very value that triggers this.

**It does not belong in this slice.** It is not an A7 gap: the body carries no address, so Google mails nobody. It is an access-widening privacy bug, and fixing it is a plugin-definition and constraint-guard change with its own design question (add the value to the enum, or map it before the guard). It goes in a **separate ClickUp item**, filed as a privacy issue with higher priority than the other O-items. Its fix sends those shares into the person-share loop, so it must not merge before this slice is deployed (condition 4). Condition 5 adds a test that holds before and after that fix.

### Conditions

1. **(blocking) E-3 must be able to fail.** The shared test executor's `refreshToken` mock resolves the same connection. So even with a framed `failed: 401` message, the base executor sees the refused token come back, reports the original error, and does not retry. Under that harness both E-3 and mutation (i) pass, so neither proves anything. E-3 builds its own executor with a user-connections mock whose `refreshToken` resolves a connection with a **different** access token, and which also provides `recordDeadGrant` (resolving), so a retry would really run. Dev and QA each record mutation (i) red, with the fetch count they saw.
2. **(blocking) Count the SDK form.** `googleapis` is a dependency, and the most natural new unguarded share, a `drive.permissions.create({...})` call, matches no proposed pattern. Add a dispatch pattern: `permissions` as a whole word, a dot, then `create` or `update`, then an opening parenthesis. That is the same shape as the existing `messages.send(` pattern. SA grep: zero hits today, so no pin changes. Add:
   - the matching prefilter alternative;
   - self-tests counted once: `drive.permissions.create(` and `.permissions.update(`;
   - self-tests not counted: `permissions.list(`, `permissions.delete(` and an identifier such as `createPermissions(`;
   - mutation (k): a new `lib/` file with a `drive.permissions.create(` call fails the G-7 registry.

   Record the remaining residual in section 5: a path built by string concatenation is not counted. That is the same residual every G-7 path pattern already has.
3. **(blocking) Every mutation in 10.2 must be type-valid and red for the right reason.** Jest runs through ts-jest, so a mutation that does not compile turns the whole file red and proves nothing. For example, (a) replaces the call with a literal typed as `OutboundRecipientVerdict`. For each mutation, Dev records which tests went red and that the rest of the file stayed green.
4. **(blocking, before merge) TL files O-1 as its own ClickUp item.** Include the two constraints "do not merge before PROD-1b.3 is deployed" and "its tests include a refused-address case through the person-share branch". Include the definition text and sample output that steer a model to `specific_users`. TL also files O-6. O-2 to O-5 and O-7 are filed at TL's discretion.
   - ✅ **Done, 2026-11-27 (TL).** Filed in ClickUp: "D-O1" (O-1) under PROD-1, "O-6" under HARDEN, and also "R-9" (condition 9's follow-up) under HARDEN. Recorded by QA on 2026-11-28.
5. (non-blocking) Add S-16: `specific_users` with an unlisted address, through `executeAction`, guard on. No request body contains `emailAddress`, and no request carries the address. This is true today and stays true after an O-1 fix (the share is then refused with zero calls), so it pins that O-1 can never become a mail path.
6. (non-blocking) The sentence "Recipients earlier in the list keep their access." appears only when `createdCount > 0`. The sentence itself carries no number. E-1 (failure at position 2) asserts the sentence is there. Add E-7, a failure at position 1, which asserts it is not.
7. (non-blocking) The reason extractor parses Google's body from `unknown`, with no new `any` (rule 6). It keeps ASCII letters and digits only, with a cap of at least 64 characters, because Google's real reason codes run past 40. It stays private to the Drive executor, not a shared helper. Next to E-5, add a long real-shape reason that is kept.
8. (non-blocking) S-1 and S-11 compare each URL by equality and each request body as the exact JSON string, not with a contains or partial match. S-11 also asserts that no `warn` line is logged. That is what "byte-for-byte" means here.
9. (non-blocking) Add residual R-9. A refused share's step `message` is the definition's success text, "Shared file", in the same way a refused Gmail send reads "Sent email" today. The result's `allowlist_suppressed`, `status` and `note` say what really happened. It is not changed here: the fix belongs in the base executor for every guarded action, so it is a follow-up for TL to file.
10. (non-blocking) Section 5: record that D-7's Graph invite pattern does not count the path-addressed form (`root:` then a path then `:/invite`). This is a residual, not a gap, because there are zero hits.
11. (non-blocking) Section 4.6 (a): add one line saying this departs on purpose from the PROD-1b.2 D-12 hint ("should match E-8"), and that SA accepted the departure here.

### Environment changes

None proposed (section 11), and I agree. No new variable is read, no scope is added, and a refusal makes fewer Google calls, not more. The work after deploy is a notice and an evidence check (deployment SHA equals the merge commit), not a settings change.

### Approval

[x] Workplan approved with conditions 1 to 4 (blocking): proceed to implementation once 1 to 3 are written into sections 5 and 10.

### Code Review by SA, 2026-11-28

**Status: Code Approved for QA.** No fix required. Condition 4 (TL files O-1 and O-6) is still open and still blocks **merge**, not QA. Two non-blocking items below (CR-1, CR-2).

Read on the branch worktree against base `50033f89`: the full `shareFile`, `shareFailureReason`, the Google mapper (`google-base-plugin-executor.ts`), the base executor's `httpStatusOf`, retry and catch paths, `recipientsOf` and `checkOutboundRecipients`, the G-7 diff and the 24 new Drive cases. SA re-ran both suites (212 / 212 green) and two mutations itself, each applied by an exact unique match and restored from the original bytes in a `finally`; the sha256 of all four touched code files was equal before and after:

| Mutation | SA result |
|---|---|
| (i) the thrown message framed as `Drive share failed: <status>` | **E-3 only red, 3 fetch calls instead of 2.** The third is a re-share with the first recipient under the refreshed token. 74 / 75 green |
| (a) the probe: the check replaced by an always-allowed `OutboundRecipientVerdict` literal (inline type import, compiles) | **9 red:** the G-7 pin plus S-2, S-3, S-4, S-5, S-7, S-8, S-9, S-12. 203 / 212 green, so no whole-file failure. Matches 10.3 |

**The brief's checks:**

| Check | Result |
|---|---|
| Conditions 1 to 11 met in the code, not only in the text | ✅ 1: E-3 builds its own executor, `refreshToken` resolves a different token, `recordDeadGrant` resolves; confirmed red under (i) above. 2: the `permissions.create(` / `permissions.update(` pattern, its prefilter alternative, both counted forms and the three not-counted forms are in the guard file; the concatenation residual is in section 5 and the pattern comment. 3: no whole-file failure in either SA run. 4: open (TL). 5: S-16 present, asserts every call. 6: the sentence is conditional on `createdCount > 0`; E-1 asserts it, E-7 asserts its absence. 7: see the extractor row. 8: S-1 and S-11 compare all three URLs by equality (the metadata URL rebuilt the way `getFileMetadata` builds it) and both bodies as exact JSON strings; S-11 asserts no `warn`. 9: R-9. 10: the `root:` residual is in section 5 and in the D-7 constant's comment. 11: section 4.6 (a) |
| Production, list unset: byte-identical requests (S-11) | ✅ `checkOutboundRecipients` returns allowed before reading anything; `recipientsOf` is pure and cannot throw on any input. No `sendNotificationEmail`, no header, body or URL change; the loop and metadata read are untouched. The only production difference is the address-free error path, as SA accepted in the workplan review |
| The refusal is computed once, before any Google call | ✅ One call, after the legacy-type map and before the loop; `shareFile` makes no request before it. S-2 to S-9 and S-12 assert zero fetch calls |
| No address, raw Google body or permission id in a log or error | ✅ The `warn` line is `refusalLogFields` (counts and reason) plus `action` and `permissionType`. The `error` line is status, reason, position and counts. The thrown text is status, reason and the fixed sentence, and the base catch logs only that. Under a 400 the mapper finds no braces and returns our text, not Google's message. P-1 searches the serialised `Error` message and stack too |
| The reason extractor follows condition 7 | ✅ Parses from `unknown`, narrows each level with a local `isRecord`, no new `any`; ASCII letters and digits, 1 to 64, no case-insensitive or Unicode flag; module-private. E-4, E-5, E-5b cover non-JSON, an address-shaped reason and a 48-character real code |
| The G-7 patterns catch both the REST path and the SDK form | ✅ SA `git grep` over the deployed scope: the new alternatives admit only the Drive executor, and the path pattern hits exactly the three calls (create, create, revoke), so dispatch 3 is right. Checks 1: the import line has no parenthesis and no comment writes the check's name before one. The D-7 block is one constant, one spread, two prefilter alternatives at the end and its own self-test block, removable whole |
| No new `any`, no `console.*`, Pino style | ✅ None added. Both new log lines are context first, message second; the printf-style line at the old `:901` is gone (O-7 otherwise unchanged, as planned) |
| No new pattern (rule 7); public repo | ✅ Same switch, same check, same result shape and constant style as PROD-1b and PROD-1b.2; the logger recorder copies the Outlook suite. Fixtures use reserved `example.com` names only; the only hostnames are Google's public API and Drive hosts. No refs, project ids, real addresses or local paths in the diff or either workplan change |

**R-10 ruling: accepted as a residual.** Google's disabled-API advice keyed off text in Google's message (and its activation link), not off the reason code, so dropping the body loses it on the person-share path. That is the cost SA already accepted under D-3 (option B, redacting the body, was rejected), and it is small here: a disabled Drive API is project-wide, so the same workflow's earlier Drive calls (and the `anyone` / `domain` path) still return the advice, and the reason code stays in the message and the log. Not to be fixed inside this slice; changing the shared Google mapper would touch every Google executor. See CR-2.

### Code Review Comments

| # | Where | Comment | Priority |
|---|---|---|---|
| CR-1 | `envConfigHardening.guard.test.ts`, the Drive lookalike list, `rolePermissions.create(x)` | This case does not exercise the pattern's left boundary: the capital P already fails the case-sensitive match, so it would stay uncounted even with the lookbehind removed. A lowercase-joined identifier such as `user_permissions.create(` or `rolepermissions.create(` would prove it. Test-only, optional before QA | Low |
| CR-2 | Section 12, R-10 | Widen the wording slightly: the loss is any mapper branch that keyed off Google's **message** text rather than its reason code, of which the disabled-API advice is the visible one. Optional follow-up for TL, not this slice: the shared Google mapper could also recognise the `accessNotConfigured` reason, which would restore the advice for every Google executor whose error text keeps the reason | Low |

### Optimisation Suggestions

- None blocking. The refusal's `note` is an inline literal; if a second storage provider is guarded later, it can move next to `SHARE_REFUSED_MESSAGE` then, not now.

### Code Approved for QA: Yes

QA still owes, per section 9 task 6: `npm run build`, `test:gate` diffed against `50033f89`, and its own red run of mutation (i) with the fetch count (condition 1). Merge waits for condition 4.

---

## 17. QA Testing Report

**QA, 2026-11-28**
**Test mode:** full (the checks SA left for QA in section 16, plus the critical paths by test)
**Strategy used:** A (Jest, mocked `fetch`, no network) for the behaviour and the mutation. The full PR gate, diffed against the base, for regressions. `npm run build` for ship drill step 1
**Focus:** api, security
**Skipped:** D (manual browser check). There is no UI change, and no first-party caller of `share_file` exists (section 2)
**Input source:** the trigger brief (SA's open items for QA)

### Test Coverage

| Check | Tested? | Result | Notes |
|---|---|---|---|
| `npm run build` | ✅ | Pass | Run 1, with no env file in the worktree: compiled successfully, then stopped at page-data collection for an admin route ("supabaseUrl is required"). This is environmental: the worktree has no env file, and CI passes placeholders for this reason. Run 2, with exactly the placeholder variables from `.github/workflows/build.yml` (including `NODE_OPTIONS=--max-old-space-size=6144`): **exit 0**, "Compiled successfully", static pages 331 / 331, route table and shared First Load JS printed, about 8 minutes. No OOM and no V8 stack trace. No font-download failure in either run |
| Jest gate (`npm run test:gate -- --maxWorkers=4`, as CI) diffed against `50033f89` | ✅ | Pass: **0 new failing suites** | Branch: 21 failing suites, 2,114 passed, 2,135 total. Tests 52,914 total. Base (a `git archive` of `50033f89` in a scratch directory, shared `node_modules` linked in, nothing installed): 26 failing suites, 2,109 passed, 2,135 total. Tests 52,867 total. The difference of +47 tests is the 24 new Drive cases and the 23 new guard self-tests. FAIL lines were deduped. Every branch failure also fails on the base. The 5 suites that fail only on the base are caused by the base copy itself: 4 need git, which a `git archive` copy lacks (`tailwind-css-escape.guard`, `BusinessDataExportRepository`, `security-definer-surface.guard`, `jest-gate-check.g8`, each "not a git repository"). The fifth, `jest-no-network.guard`, failed on the base and passed on the branch, so it is no regression. The 21 shared failures include the two known Windows ones, `oneAddressPolicy.guard` and `publicEndpointsAreThrottled.guard`. All three touched suites pass in the gate: `google-drive.test.ts`, `envConfigHardening.guard.test.ts`, `recipientAllowList.test.ts` |
| Mutation (i), QA's own red run (SA condition 1) | ✅ | Red as expected | The thrown message was reframed as `Drive share failed: <status> …`, by an exact, unique string match. Drive suite: **1 failed, 74 passed. Only E-3 is red.** It recorded **3 fetch calls instead of 2**. The third is a `POST` re-sharing with the **first** recipient under the refreshed token (`mock-access-token-refreshed`), which is the loop rerun the unframed message prevents. No whole-file failure |
| Restore after the mutation | ✅ | Byte-exact | The original bytes were written back in a `finally`. The executor's sha256 was `74bfdfe5…01d7` before the mutation and after the restore. The `git diff` sha256 was unchanged across the run. The Drive suite was re-run clean afterwards: 75 / 75 |
| Allowed list: the shares are sent | ✅ | Pass | **S-1** (two listed users: two `POST`s with exact URLs and exact JSON bodies, then the metadata `GET`, both ids returned, no `allowlist_suppressed`). **S-6** (a listed group) |
| Mixed list: nothing is sent; `allowlist_suppressed: true`, `status: 'not_shared'` | ✅ | Pass | **S-2** (one listed and one unlisted: zero fetch calls, `allowlist_suppressed: true`, `status: 'not_shared'`, empty `permission_ids`, `shared_with` and `sharedWith`, counts-only `warn`). **S-8** (both addresses in one element, split by the check). S-3, S-4, S-5, S-7, S-9 and S-12 cover the other refusals |
| Production with the list unset: byte-identical requests | ✅ | Pass | **S-11** (`VERCEL_ENV=production`, list absent, a mixed list: the three URLs by equality, methods, and both bodies as exact JSON strings, no `allowlist_suppressed`, no `warn` line). S-11 does not compare headers, but the diff does not touch the header code, and the mutation run's recorded calls show today's header set |
| Failure mid-loop: no address in the log or the error | ✅ | Pass | **E-1** (a 400 whose body names the address: neither `result.error` nor `result.message` holds an address or Google's text; the exact counts-only `error` line; and P-1, which searches every info, warn and error log argument, including a serialised `Error`'s message and stack). **E-2** (the same on production). **E-4** (a body that is not JSON). **E-7** (a failure at position 1). **E-5** (an address-shaped reason becomes `unknown`) |
| Entitlements registration | ✅ | N/A | The diff imports nothing from `lib/business-os/entitlements/` and touches neither `catalog.ts` nor `tierMatrix.ts` |

No case was missing, so none was added.

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. The guard suite took 6.8 s in the branch gate and 6.4 s in the base gate, within noise and inside the +1 s CI budget.

#### Edge Cases (nice to fix)
1. **S-11 does not assert the request headers.** "Byte-identical" is proved for URL, method and body, not for headers. There is no risk today, because the change does not touch headers. Optional: add a header-equality line to S-11. Low.
2. SA's CR-1 (a lowercase lookalike such as `rolepermissions.create(` to exercise the lookbehind) is still open and optional. Not re-tested by QA.

### Test Outputs / Logs

```text
Branch gate: Test Suites: 21 failed, 2114 passed, 2135 total
             Tests:       31 failed, 29 skipped, 52854 passed, 52914 total
Base gate:   Test Suites: 26 failed, 2109 passed, 2135 total
             Tests:       38 failed, 29 skipped, 52800 passed, 52867 total
New failing suites on the branch (deduped, comm): none

Mutation (i): FAIL tests/plugins/unit-tests/google-drive.test.ts
  failed: ... a Google failure partway through the list E-3 a 401: no refresh-and-retry rerun of the loop
  Expected length: 2 / Received length: 3   (3rd call: POST, first recipient, refreshed token)
  Tests: 1 failed, 74 passed, 75 total
  executor sha256 before = after restore: 74bfdfe5...01d7 (RESTORED)

Build (CI placeholder env): Compiled successfully; Generating static pages (331/331); exit=0
```

### Final Status
- [x] All acceptance criteria pass, ready for commit
- [ ] Issues found, Dev must address before commit

SA condition 4 is done (section 16). No High or Medium issue is open.

---

## 18. Commit Info

*(RM to populate.)* Planned: one commit, `fix(email): Google Drive share notifications behind the recipient allow-list (PROD-1b.3)`, with the docs in the same commit or a following `docs:` commit.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-27 | Workplan created | Dev: E-10 lines re-verified at `50033f89`. Inventory: 3 Drive permission calls (1 in scope, 2 that cannot notify), and the PROD-1b.2 SA condition 11 search across every executor (no other provider-side notification). Share types mapped against Google's documentation. Design: the whole list is checked once before the first call and refused whole; an address-free error path on every environment; G-7 Drive permissions, `sendNotificationEmail`, and zero-hit Graph invite and Dropbox add-member patterns, with the Drive executor pinned at 3 / 1. Decisions D-1 to D-9 for SA, answering (a) to (d). (b) is marked unverified and is not relied on. Observations O-1 to O-7, including O-1: a legacy `specific_users` share becomes a public link |
| 2026-11-27 | SA workplan review | Approved with conditions: 4 blocking (E-3 harness must allow a real retry; count the `googleapis` SDK form; type-valid mutations; O-1 filed separately before merge) and 7 non-blocking. D-1 to D-9 approved, with D-7 approved as an explicit, guard-test-only scope addition. O-1 confirmed from the code, filed separately |
| 2026-11-27 | SA conditions folded in, then implemented | Dev: conditions 1 to 3 written into sections 5 and 10 before code (E-3's own retry-capable harness; the `permissions.create(` / `permissions.update(` client pattern with its prefilter alternative, self-tests and mutation k; every mutation type-valid, red per test recorded), and 5 to 11 into 4.3, 4.6, 5, 10 and 12 (S-16, E-7, E-5b, exact URL and body equality in S-1 and S-11, R-9, the Graph `root:` residual, the D-12 departure note; R-10 added). Implemented: `SHARE_REFUSED_MESSAGE`; the whole-list check and refusal in `shareFile`; the address-free failure path, with the "keep their access" sentence only when something was created; the G-7 Drive patterns, the D-7 block kept separate, and the registry entry at 3 / 1. Results (10.3): Drive 75 / 75, guard 137 / 137, related suites 722 / 722 and 54 / 54; 13 mutations each red as expected with every other test green and the files restored byte-exact; tsc shows 0 diagnostics in the touched files and no OOM. O-1 not fixed (S-16 pins today's behaviour) |
| 2026-11-28 | SA code review | Code Approved for QA, no fix required. Conditions 1 to 3 and 5 to 11 verified in the code; SA re-ran mutations (i) (E-3 red, 3 calls) and (a) (9 red) with the files restored byte-exact. R-10 accepted as a residual. Two low, non-blocking comments (CR-1 lookbehind self-test, CR-2 R-10 wording). Condition 4 still blocks merge |
| 2026-11-28 | QA | PASS. `npm run build` exit 0 with CI's placeholder env (331 / 331 pages, no OOM). Without an env file the build stopped at page-data collection, which is environmental. Gate diffed against `50033f89`: 0 new failing suites (branch 21, base 26; the 5 base-only ones come from the archive copy). QA mutation (i): E-3 only red, 3 fetch calls instead of 2, file restored byte-exact (sha256 equal). Critical paths mapped to S-1, S-2, S-11, E-1 and E-2, with no case missing. Condition 4 recorded as done (TL filed D-O1, O-6 and R-9 on 2026-11-27). One low edge case: S-11 does not assert headers |
| 2026-12-06 | O-1 fixed by D-O1 (code complete, not merged) | Dev, on `fix/d-o1-drive-share-scope` ([workplan](/docs/workplans/d-o1-drive-share-scope-workplan.md)): `share_file` declares no `permission_type` default, and the executor decides the type in one place, failing closed. `specific_users`, or addresses with no type, now go through this slice's check unchanged. S-13 (`anyone` with an address as a link share) is replaced by D-O1 T-6, which refuses it with zero calls. S-16 now also asserts the refusal with zero calls. Every other S and E case unchanged and green. Awaiting SA code review; merge gated on PROD-1b.3 being deployed |

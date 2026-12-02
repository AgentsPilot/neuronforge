# Workplan: Business OS Issue Reporting — Slice 1.3d Support Email Destination from the `support_email` Setting

> **Last Updated**: 2026-12-02

**Developer:** Dev
**Requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md) (CR-2 as amended 2026-12-02; SR-11; SA 1.3 RC-2)
**Parent workplan:** [BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md) (§15, §18.3 D-14, Environment Changes)
**Related:** [SUPPORT_EMAIL_CONFIG_REQUIREMENT.md](/docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md) (the `support_email` setting, uses U-1 to U-8)
**Branch:** `feature/bos-issue-reporting-1-3d` (cut from `origin/main` `4013b73e`, which includes 1.3c, #723)
**Date:** 2026-12-02
**Status:** Code Complete (2026-12-02); SA code review ✅ Code Approved (2026-12-02), awaiting QA. SA approved the plan with changes: CR-2 ruled A′, RC-1 to RC-9 (see [SA Review Notes](#sa-review-notes)), all applied

## Overview

Slice 1.3b gave problem reports their own destination variable, `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`, with no code default, and pinned (test D-14) that the reader never touches the `support_email` system setting. On 2026-12-02 Barak reversed that: "Use support_email setting"; "why do we need BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL, we already have the settings in the DB"; and, on dropping the variable, "Yes, record it". This slice makes the outbox drain take the support address from the `support_email` setting through the existing server resolver `resolveSupportEmail`, removes the variable from code and from the environment catalogue, keeps the recipient allow-list check before any claim (SA 1.3 RC-2), and marks the 1.3c DevOps steps that set the variable as superseded. One question is left to SA: whether CR-2's "no code default" still applies to the support mailbox now that the setting's resolver has one (§4). The slice is small: no migration, no new route, no environment change.

---

## Table of Contents

1. [Approved Scope](#1-approved-scope)
2. [Analysis Summary](#2-analysis-summary)
3. [Implementation Approach](#3-implementation-approach)
4. [Open Question for SA: Does CR-2's "No Code Default" Still Hold?](#4-open-question-for-sa-does-cr-2s-no-code-default-still-hold)
5. [Not-Configured Codes](#5-not-configured-codes)
6. [Logging, Tenant Isolation, One Read per Run](#6-logging-tenant-isolation-one-read-per-run)
7. [Files to Create / Modify](#7-files-to-create--modify)
8. [Every Reference to the Variable on origin/main](#8-every-reference-to-the-variable-on-originmain)
9. [Tests](#9-tests)
10. [Docs and the 1.3c Environment Plan](#10-docs-and-the-13c-environment-plan)
11. [Risks](#11-risks)
12. [Out of Scope](#12-out-of-scope)
13. [Task List](#13-task-list)
14. [SA Review Notes](#sa-review-notes)
15. [QA Testing Report](#qa-testing-report)
16. [Commit Info](#commit-info)
17. [Change History](#change-history)

---

## 1. Approved Scope

Barak's decision, 2026-12-02 (reverses D-14):

| # | Item |
|---|---|
| S-1 | Problem reports resolve their destination from the `support_email` setting (`system_settings_config`, category `support`, added by PR #710) through `resolveSupportEmail(logger)` in `lib/business-os/supportEmail.ts`. It never throws and returns `{ address, source }`, `source` one of `config`, `missing`, `empty`, `invalid`, `read_error` |
| S-2 | `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` is dropped: removed from code and from `lib/admin/environment/catalogue.ts`, and set nowhere |
| S-3 | The allow-list check before claiming (SA 1.3 RC-2) stays: a resolved address the recipient guard refuses still makes rows wait, attempts unspent |
| S-4 | Whether CR-2's "no code default" still holds is for SA to rule (§4). Dev does not decide it |

---

## 2. Analysis Summary

Facts checked in the code on this branch (`4013b73e`):

| # | Fact | Where |
|---|---|---|
| F-1 | `supportEmailConfig()` is synchronous, reads `process.env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` at call time, and checks: unset → shape (character loop plus the `.invalid` domain) → `checkOutboundRecipients` → `platformSenderAddress()`. It never logs and never returns the value on failure | `lib/business-os/issue-reports/issueReportSupportConfig.ts` |
| F-2 | It has exactly **one runtime caller**: `drainIssueReportOutbox()`, once per run, after the reaper and before `hasDue` / `claimDue`. The ready config is passed into `deliver()` for each row; `deliver()` uses `config.address` and `config.from` only | `lib/business-os/issue-reports/issueReportOutboxDrain.ts` lines 247 and 294 to 340 |
| F-3 | The submit route **does not use the config**. 1.3b's store-first write (`createWithSupportEmail` → `issue_report_submit`) stores the report and an outbox row with no recipient column; the address is chosen only at send time. So the route, the repository and the SQL function are untouched by this slice | `app/api/business-os/issue-reports/route.ts` step 7; `lib/repositories/IssueReportRepository.ts` |
| F-4 | `drainIssueReportOutbox()` is called only by the cron route and by `runQueueDrain` (Drain now), each once per run (1.3c D-15). Both tests mock the drain, so neither changes | `app/api/cron/issue-reports/route.ts`, `lib/admin/jobs/runQueueDrain.ts` |
| F-5 | `resolveSupportEmail` is async, does one fresh `systemConfigRepository.getByKey('support_email')` per call (no cache, by design: SUPPORT_EMAIL_CONFIG SA OQ-2), never logs an address, and logs `missing` / `empty` at debug, `invalid` at warn, `read_error` at error with `{ err }`. It accepts a log context, so the drain can pass `{ runnerId }` | `lib/business-os/supportEmail.ts` |
| F-6 | `getByKey` turns "no row" (`PGRST116`) into `{ data: null }` (source `missing`) and **any other error**, including a database where the `system_settings_config` table does not exist, into `{ error }` (source `read_error`). So on such a database the resolver returns the code default with `source: 'read_error'` and logs at error on every call | `lib/repositories/SystemConfigRepository.ts` `getByKey` |
| F-7 | The value the admin may save passes `parseSupportEmail`. That check does **not** refuse the reserved `.invalid` domain, which the 1.3b shape check does. So the 1.3b `.invalid` refusal remains reachable for a configured value | `lib/business-os/supportContact.ts` |
| F-8 | The `DangerZonePanel` source pin allows only three files to name the code default (`supportContact.ts`, `supportEmail.ts`, `useSupportEmail.ts`), **comments included**, and lists every use of the setting in `USE_READ_PATHS` (U-1 to U-8) | `components/business-os/purge/__tests__/DangerZonePanel.test.ts` |
| F-9 | The catalogue drift guard fails both ways: a read with no catalogue entry (G3-1a), and an entry no code reads (G3-1b). So the read and the entry must leave in the same change, and any later reintroduction of the read fails G3-1a | `lib/admin/environment/__tests__/catalogueDrift.guard.test.ts` |
| F-10 | The variable is in `.env.example`: **no** (only the flag is) | `.env.example` |
| F-11 | The 1.3c environment plan's steps 2 to 5 have no recorded evidence yet: the variable has not been set by this plan | 1.3 workplan, Environment Changes, EC-2 |

---

## 3. Implementation Approach

### 3.1 The config reader takes the resolved address (chosen), rather than becoming async

`supportEmailConfig` becomes a **pure, synchronous function of the resolved setting**:

```typescript
// lib/business-os/issue-reports/issueReportSupportConfig.ts (planned signature)
import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';
export function supportEmailConfig(resolved: ResolvedSupportEmail): IssueReportSupportConfig;
```

and the drain does the one read itself:

```typescript
// lib/business-os/issue-reports/issueReportOutboxDrain.ts (planned, step 2 of the run)
const resolved = await resolveSupportEmail(logger, { runnerId });
const config = supportEmailConfig(resolved);
```

Why this and not an async `supportEmailConfig(logger)` that calls the resolver inside:

| Reason | Detail |
|---|---|
| The CR-2 policy stays a pure table | Which `source` values may send (§4) is a pure decision on `{ address, source }`. Every case is a one-line table test with no repository mock |
| The one I/O point is visible in the drain | The read sits in the drain's run order next to the reaper and the claim, where SA and the 1.3c D-15 guard already look. The "once per run, never per row" property (§6) is pinned in the drain test |
| The config module keeps no I/O and no logger | It stays the "never logs" module it is today, so the address cannot leak through it |
| The `DangerZonePanel` pin fits naturally | The drain is the use that calls `resolveSupportEmail(` (U-9's wiring) and the config reader takes the address as an argument (U-9's builder), the same split as U-6 and U-7 |
| Only one caller changes | F-2: the drain is the only caller. `ReadyConfig` (`Extract<ReturnType<typeof supportEmailConfig>, { ok: true }>`) still type-checks unchanged |

The import is **type-only**, so the config module still pulls in no repository at runtime. The `server-only` import stays.

### 3.2 What the checks become

Order is unchanged apart from the first step: **source policy (§4) → shape (character loop + `.invalid`) → allow-list (RC-2) → sender**. The shape check stays as a second line behind `parseSupportEmail` (F-7): it is cheap, it refuses `.invalid`, and it costs nothing when the value is good. `ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE` is deleted. `ISSUE_REPORT_SENDER_NAME`, `isSingleBareAddress` and the `from` format are unchanged, so the payload under each idempotency key is unchanged for rows already queued (1.3 RC-4).

### 3.3 The header comments

The config reader's header loses the "NOT the customer-facing support address (D-14)" paragraph and states the new rule: the destination is the `support_email` setting, resolved by the caller; the policy on `source` (per the SA ruling); allow-list before claim; never logged. **It must not name the code default constant even in a comment** (F-8). The drain's header line "config: the support address, the allow-list and the sender (RC-2)" gains "read once per run from the `support_email` setting". Both cite this workplan.

---

## 4. Open Question for SA: Does CR-2's "No Code Default" Still Hold?

The resolver always returns an address: the configured one (`source: 'config'`) or the code default for `missing`, `empty`, `invalid` and `read_error`. The question is which of those sources the drain may send to.

| | **Option A — use the resolver's address for every source** | **Option B — only `config` sends; every fallback source means "not configured"** |
|---|---|---|
| Rule | CR-2's "no code default" is dropped for the support mailbox: the default is our own support inbox, which is where reports belong (Barak's view) | CR-2 stands: the code default is never a destination; `missing` / `empty` / `invalid` / `read_error` make rows wait, attempts unspent, with an alert when a row is due (1.3c RC-1) |
| Same as the other uses of the setting | Yes: U-1 (contact form notification) already sends to the resolver's address on every source | No: problem reports would be the one use that refuses the default |
| A database with no `system_settings_config` table (F-6) | Reports are sent to the default inbox; the resolver logs one error line per drain run (every 5 minutes on a deployment that runs crons), whether or not anything is due | Every report waits and the run is amber when one is due; nothing is sent until the table exists and holds a value |
| A transient read failure | That run sends to the default, even when an admin has configured a different address | That run claims nothing; the next run (5 minutes later) retries; no attempt is spent |
| A brand-new environment | Works with no setup beyond the sender and the allow-list | Needs the setting seeded before any report is sent; one more step in every environment plan |
| Allow-list (RC-2) | Still checked: off production the guard always applies, so the default inbox must be on the list there, or rows wait with `..._not_allowlisted` | Same |
| Codes (§5) | `ADDRESS_UNSET` disappears | `ADDRESS_UNSET` stays (missing or empty); a new code for `read_error` |

**Dev recommends Option A for `config`, `missing`, `empty` and `invalid`, with one narrowing: `read_error` makes rows wait for that run (call it A′).**

- `missing` and `empty` mean nobody has chosen another address. The default is the platform's support inbox, the same one every other use falls back to, so sending there is the configured behaviour, not a fallback in CR-2's sense. This is Barak's view and it matches U-1.
- `invalid` can only arise from a value written around the admin screen (the admin write uses the same `parseSupportEmail`). The resolver already logs it at warn; sending to the default inbox meanwhile loses nothing.
- `read_error` is different: the configured value is **unknown**, not absent. If an admin has set another address, sending to the default would put a report in the wrong inbox, and waiting costs only one run (5 minutes) and no attempt. On a database without the table, A′ adds the queue's existing amber "not configured" signal on Jobs & queues when a row is due, which names the problem where an admin looks. *(Corrected per SA RC-2: A′ does **not** remove the resolver's error line. The setting is read on every run by design, so on a database where it cannot be read that line is logged every 5 minutes whether or not anything is due; A′ only adds the amber run when a row is due.)*

If SA prefers plain Option A, the only change is that `read_error` joins the sending sources and the code in §5 is not added. If SA rules Option B, `ADDRESS_UNSET` survives with the meaning "setting missing or empty" and `invalid` also waits. In every option the allow-list and sender checks are unchanged.

---

## 5. Not-Configured Codes

The codes are logged by the drain as `code` (never the value) and read by DevOps probes; they are never written to an outbox row.

| Code | Today | A′ (recommended) | Option A | Option B |
|---|---|---|---|---|
| `issue_report_support_address_unset` | variable unset or blank | **removed** (missing and empty send to the default) | removed | kept: setting missing or empty |
| `issue_report_support_address_unreadable` (new) | — | **added**: `source: 'read_error'` | not added | added |
| `issue_report_support_address_invalid` | not one bare address, or `.invalid` | kept: the resolved address fails the shape check (a configured `.invalid` address, F-7) | kept | kept, and also `source: 'invalid'` |
| `issue_report_support_address_not_allowlisted` | refused by the recipient guard | kept (RC-2) | kept | kept |
| `issue_report_sender_unset` | no platform sender | kept | kept | kept |

`lib/admin/jobs/drainCounts.ts` labels ("support address ready", "reports waiting for a support address") stay true in every option and need no change.

---

## 6. Logging, Tenant Isolation, One Read per Run

- **The address is never logged.** The resolver logs only the key and a reason (F-5); the config reader does not log; the drain logs the code only. The drain test's D-12 sentinels gain the code default's address as well as the configured one, so a line holding either fails.
- **Log context.** The drain passes `{ runnerId }` to `resolveSupportEmail`, so a resolver line can be tied to its run. Under A′ a `read_error` produces the resolver's error line plus, when a row is due, the drain's existing alert line with `code: issue_report_support_address_unreadable`; with nothing due, the drain's info line.
- **One read per run, never per row.** The resolver is awaited once in `drainIssueReportOutbox()`, before `hasDue` and `claimDue`, and the ready config is passed to `deliver()` for every row (F-2). A new drain test pins `getByKey` called exactly once for a batch of three rows, and once for a run with nothing due. Drain now and the cron each call the drain once (F-4).
- **Tenant isolation.** The setting is platform-wide: `system_settings_config` has no `user_id` column, the key is the constant `support_email`, never caller-supplied, and the read is a service-role read through `SystemConfigRepository` (the resolver's own header documents the CLAUDE.md rule 4 exception). Nothing about the claimed row (its `user_id` or `report_id`) reaches the read, and the per-row keying on the claimed row's own ids (1.3c CO-5) is unchanged. No request field can reach the destination: the submit route still stores no recipient (F-3), so CR-2's "fixed server-side" still holds.

---

## 7. Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `lib/business-os/issue-reports/issueReportSupportConfig.ts` | modify | Take `ResolvedSupportEmail` (type-only import); source policy per the SA ruling (§4); drop the `process.env` read and `ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE`; codes per §5; header rewritten (§3.3) |
| `lib/business-os/issue-reports/issueReportOutboxDrain.ts` | modify | Await `resolveSupportEmail(logger, { runnerId })` once per run, pass it to `supportEmailConfig`; header comment |
| `lib/business-os/issue-reports/__tests__/issueReportSupportConfig.test.ts` | modify (rewrite the env and D-14 blocks) | §9.1 |
| `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts` | modify | Mock `SystemConfigRepository` instead of setting the variable; D-5 table, D-12 sentinels, D-14 source test flipped, new D-16 (§9.2) |
| `lib/admin/environment/catalogue.ts` | modify | Remove the `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` entry and its comment (F-9: same change as the read) |
| `components/business-os/purge/__tests__/DangerZonePanel.test.ts` | modify | Add problem reports as use U-9 in `USE_READ_PATHS`: the drain (`resolveSupportEmail(`) and the config reader (its `ResolvedSupportEmail` parameter). Keeps SUPPORT_EMAIL_CONFIG SE-2 ("any further use") honest |
| `app/admin/components/jobs/DrainNowDialog.tsx` | modify | The `issue_report_outbox` copy says "the support mailbox set for this environment" and "while the support address is not set up for this environment". Reword to the support address in system settings, and what makes rows wait under the ruled option. No test pins this copy (checked) |
| `docs/FEATURE_FLAGS.md` | modify | Remove the "problem report destination" row from Available Flags; Change History row and version bump; Last Updated |
| `docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` | modify | Add U-9 (problem report emails) to Today's Uses; Change History row |
| `docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md` | modify (targeted Edit only) | Superseded notes (§10); keep the uncommitted Environment Changes section carried on this branch |
| `docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md` | modify | Done at planning (D-14 reversal, CR-2 pending flag, status line, Change History); updated again with the SA ruling and at merge |

Not changed, and why: the submit route, `IssueReportRepository`, the SQL functions and migrations (F-3); `runQueueDrain.ts` and the cron route (F-4); `lib/business-os/supportEmail.ts` and `supportContact.ts` (reused as they are); `lib/admin/jobs/drainCounts.ts` (§5); `.env.example` (F-10). **No migration, no new pattern, no environment change.**

---

## 8. Every Reference to the Variable on origin/main

`git grep -n -e BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL -e ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE origin/main` at `4013b73e`, 2026-12-02:

| File | Lines | What | Action |
|---|---|---|---|
| `lib/business-os/issue-reports/issueReportSupportConfig.ts` | 7, 39, 121 | Header, the exported name constant, the read | Removed (§3) |
| `lib/business-os/issue-reports/__tests__/issueReportSupportConfig.test.ts` | 22, 29, 41, 60, 77, 88, 89, 114, 145, 153, 174, 175, 217 | Env setup per test, the catalogue test, the D-14 read pin | Rewritten (§9.1) |
| `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts` | 246, 267, 430, 431, 465 | `ENV_NAMES`, `beforeEach`, the D-5 table, EC-1 (a) | Replaced by the repository mock (§9.2) |
| `lib/admin/environment/catalogue.ts` | 347 | The catalogue entry | Removed |
| `docs/FEATURE_FLAGS.md` | 14, 81 | Change History row (kept, history), Available Flags row (removed) | §10 |
| `docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md` | 661 | 1.3b Change History row | Kept (history); the 2026-12-02 row records the reversal |
| `docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md` | 696, 701, 721, 1305, 1711 | §15.1 reader and catalogue, §15.3 step 1, SA code review row, Change History | §10. On this branch the uncommitted Environment Changes section adds more (working copy lines 1084, 1088, 1132, 1144 and the "support variable" wording of steps 3 to 5, EC-3 D-3, the SA EC rulings and E-1 / E-7) |

`ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE` appears only in the config reader and its test. No other code, test, script, workflow or `.env` template names either string.

---

## 9. Tests

### 9.1 `issueReportSupportConfig.test.ts` (pure; no environment variable for the address, no repository mock)

| # | Asserts |
|---|---|
| C-1 | `{ address: SUPPORT, source: 'config' }` with the sender set and the address allowed → `{ ok: true, address, from: 'AgentPilot <sender>' }` |
| C-2 | The source policy as a table, one row per source (`config`, `missing`, `empty`, `invalid`, `read_error`) against the ruled option: A′ sends for the first four and returns `issue_report_support_address_unreadable` for `read_error` |
| C-3 | A resolved address that fails the shape check (a `.invalid` domain, a display name, a list) → `..._invalid`, whatever the source |
| C-4 | RC-2: an address the allow-list refuses → `..._not_allowlisted`, including the fallback address under a sending source |
| C-5 | Sender unset → `issue_report_sender_unset`, checked after the allow-list (order kept) |
| C-6 | No failure result contains the address (JSON of the result) |
| C-7 | `isSingleBareAddress` cases kept as they are |
| C-8 | **Source test (replaces D-14, pins the new rule):** the imports are exactly `server-only`, `recipientAllowList`, `emailTransport` and a **type-only** import of `ResolvedSupportEmail` from `@/lib/business-os/supportEmail`; no `process.env` read at all; no `systemConfigRepository` / `SystemConfigRepository` / `resolveSupportEmail` call (the caller reads); never names the code default constant or `supportContact` (F-8); no address literal; no backslash; `server-only` present |
| C-9 | The catalogue has **no** entry named `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`, and the module no longer exports `ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE`. A later read of the variable would also fail the drift guard's G3-1a (F-9) |

### 9.2 `issueReportOutboxDrain.test.ts`

The test mocks `@/lib/repositories/SystemConfigRepository` (the precedent of `planCancelEmailDeps.supportEmail.test.ts` and `exportRequestedSend.test.ts`), so the real resolver runs. `beforeEach` returns `{ data: { value: SUPPORT }, error: null }`; `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` leaves `ENV_NAMES`.

| # | Change |
|---|---|
| D-5 | The not-ready table becomes: a read error (returned, and thrown) → `..._unreadable` (A′); a configured `.invalid` address → `..._invalid`; an address the allow-list refuses → `..._not_allowlisted`; sender unset → `..._sender_unset`. Each keeps both halves: due row (no claim, no send, `attempts` 0, one alert line, `notConfigured 1`) and nothing due (one info line, green) |
| D-5b (new) | Setting missing, and setting empty: the row is sent to the code default address, which the test imports from `supportContact` (tests are outside the F-8 pin); with the default not allow-listed, the row waits with `..._not_allowlisted` |
| D-7 | `to` is `[resolved address]`, unchanged otherwise |
| D-12 | Sentinels gain the code default address |
| EC-1 (a) | The "not configured plus a failed due check" case uses a read error instead of deleting the variable |
| D-14 | The drain's source test flips: it **must** import `resolveSupportEmail` from `@/lib/business-os/supportEmail` and call it once; it still has no `process.env`, no `supportContact`, no code default name and no address literal |
| D-16 (new) | One read per run: `getByKey` is called exactly once for a batch of three rows, once for a run with nothing due, always with `support_email`, and never with anything from a claimed row |

### 9.3 Elsewhere

- `DangerZonePanel.test.ts`: passes with the two U-9 entries; fails if the drain stops calling the resolver or the config names the default.
- `catalogue.test.ts` and `catalogueDrift.guard.test.ts`: pass unchanged once the read and the entry leave together.
- Run: `npm test -- lib/business-os/issue-reports lib/admin/environment components/business-os/purge app/api/cron app/api/admin/jobs-queues lib/admin/jobs`, then the typecheck filtered to touched files. No entitlements import, so `test:bos-entitlements` is not needed.

---

## 10. Docs and the 1.3c Environment Plan

**`docs/FEATURE_FLAGS.md`.** Remove the Available Flags row for `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`; add a Change History row (1.22.0) saying it was removed in 1.3d and the destination is now the `support_email` setting (system settings, category `support`), still checked against `EMAIL_RECIPIENT_ALLOWLIST` and still needing `RESEND_FROM_EMAIL`. The 1.21.0 row stays as history.

**The 1.3 workplan (targeted Edits only; the uncommitted Environment Changes section stays).**

| Place | Edit |
|---|---|
| §15.1 (the reader and catalogue bullets) | A "Superseded by slice 1.3d (2026-12-02)" note: the destination is the `support_email` setting; the variable and its catalogue entry are removed; link here |
| §15.3 outline rows 1, 5 and 8 | Note that the rows naming the variable are superseded; DO re-plans after 1.3d merges |
| §18.3 D-14 | "Superseded by 1.3d: see that workplan §9.1 C-8 and §9.2 D-14" |
| Environment Changes, status line | One line at the top: steps 3, 4 and 5, the EC-1 gate's "support variable absent" clause, EC-3 D-3, and the E-1 / E-7 references to the variable are **superseded by slice 1.3d**; DO re-plans the Staging window after 1.3d merges, with SA review. Step 2 (the flag) is not affected by this slice |
| Change History | A 2026-12-02 row |

What DO will need to re-plan (for information, not decided here): the destination becomes a database value on the Staging-role database, not a deployment variable, so there is no redeploy for it; the negative probe of step 3 can no longer be "address unset", and becomes either `..._not_allowlisted` or an unreadable setting depending on the ruled option; and see risk K-2.

**As done (SA RC-7).** Beyond the table above, the 1.3 workplan's §11.5 (the removed `..._unset` code), §15.3 rows 3 and 7, §19 S-3, S-4 and S-6, the S-2 to S-7 clearance, the EC-1 gate clause, steps 3 to 5, EC-3 D-3, E-1 / E-7 and the "Cleared:" line are all marked; SA's withdrawal of the clearance of steps 2 to 5 and S-2 to S-7 is recorded under "Cleared:". A factual note records, by role, that step 2 (the flag) was already executed on the production target on 2026-12-01 and its 404 → 401 probe passed on build `2dd1186`. The Environment Changes status note lists what the re-plan must carry: RC-2 (settings table and row readable on every database that runs the cron, before the release reaches it), K-2 (Barak's address choice before any send), the new negative probe, and the K-3 warning (RC-6).

---

## 11. Risks

| # | Risk | Mitigation |
|---|---|---|
| K-1 | On a database where the setting cannot be read (for example, no settings table), the resolver logs its error line on **every** drain run, every 5 minutes, whether or not anything is due: the read is on every run by design (1.3c RC-1's `configured` count). Under plain Option A every report there would also go to the default inbox | *(Corrected per SA RC-2.)* A′ (ruled) makes the rows wait and the run amber when a row is due; it does **not** remove the error line. So the DevOps re-plan confirms the settings table and the `support_email` row exist, readable, on **every database whose deployment runs this cron**, including the database the production role will use, **before** the release that carries 1.3d reaches it. If that cannot be done first, the noise is a known, recorded state, not a surprise. D-5 (nothing due) pins that the line is there |
| K-2 | The Staging-role database very likely already holds a configured `support_email` row (the setting's seed and the 1.3 migrations were applied to the same development database, which EC-1 shows serving the Staging role: **DO to confirm**). After 1.3d deploys, Staging test reports would go to that address, not to a Staging test mailbox as 1.3c's plan intended (CR-15) | Raised for SA and DO. Changing the setting on that database to a test mailbox would also change the address the other eight uses show on Staging. Barak's view is that reports belong in the support inbox; the re-plan states which address Staging sends to and gets Barak's OK. Nothing is sent until the flag step runs, and off production the allow-list must admit the address |
| K-3 | The payload under one idempotency key must not change between attempts (1.3 RC-4, QA 1.3b EC-B). The recipient is part of that payload, and it now comes from an admin-editable setting: changing `support_email` while a row is between attempts makes the provider refuse the repeat (`invalid_idempotent_request`), and the row ends `failed` (`idempotency_conflict`). The same already applies to `RESEND_FROM_EMAIL` and `NEXT_PUBLIC_APP_URL` | *(Corrected per SA RC-6.)* Change `support_email` only while this queue has no row between attempts. A row that ends `idempotency_conflict` is recovered by **restoring the previous value and Retrying**, or by **Retrying after the provider's key window**: a Retry reuses the row's own key, so inside the window with the new value it conflicts again; after the window it sends a fresh copy. The warning is in the config reader and drain headers, the U-9 entry of SUPPORT_EMAIL_CONFIG_REQUIREMENT.md (whoever edits the setting reads that document), and the re-plan note in the 1.3 workplan's Environment Changes. A note for the settings screen is out of scope |
| K-4 | Naming the code default constant in a comment in either issue-report file fails the `DangerZonePanel` pin (F-8) | Called out in §3.3; the pin runs in the slice's test set |
| K-5 | A transient read error under Option A sends one run's reports to the default inbox while an admin has configured another | A′ waits for that run instead |
| K-6 | The DrainNowDialog copy promises a per-environment address | Reworded in this slice |

---

## 12. Out of Scope

- Any change to the `support_email` setting, its resolver, its admin screen or its seed.
- Setting anything in any environment or database (DO re-plans after merge, under `env-change-protocol`).
- M4 destinations (team list, GitHub repository, ClickUp list): CR-2 still makes them per-environment variables with no code default.
- The acknowledgement email (1.4) and its `replyTo` (it will reuse the same resolver; decided in 1.4).

---

## 13. Task List

- [x] 0. SA reviews this workplan and rules on §4 (CR-2): A′, approved with changes RC-1 to RC-9 (2026-12-02)
- ✅ 1. `issueReportSupportConfig.ts`: `supportEmailConfig(resolved: ResolvedSupportEmail)` with a type-only import; A′ first (`read_error` → `issue_report_support_address_unreadable`), then shape, allow-list, sender; `ADDRESS_UNSET` and `ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE` removed; header gives the rule and SA's reason 2, plus the K-3 warning (RC-1, RC-6). Names no fallback constant, even in comments (RC-5)
- ✅ 2. `issueReportOutboxDrain.ts`: `supportEmailConfig(await resolveSupportEmail(logger, { runnerId }))` once per run, after the reaper and **before** `hasDue` and `claimDue` (SA: `configured` probeable with an empty queue); header lines for the run order and the K-3 warning (RC-6)
- ✅ 3. `catalogue.ts`: entry and its comment removed in the same change as the read (F-9)
- ✅ 4. Tests: config C-1 to C-9 with the five-row C-2 table, C-3 under `config` and `missing`, C-8 source matchers with negative controls (RC-1, RC-3); drain D-5 with the real resolver (returned and thrown read error, both log lines asserted, nothing-due case shows the resolver line), D-5b, D-12 scanning every line with the fallback as a sentinel, D-14 flipped with exactly-one-call / before `hasDue` and `claimDue` / outside `deliver` matchers and negative controls, D-16 (RC-3, RC-4); `DangerZonePanel` U-9 as two read paths, test (c) renamed "U-1 to U-9" (RC-5). Results below
- ✅ 5. `DrainNowDialog.tsx` copy: the support email address in system settings; waits while the setting cannot be read, the allow-list refuses the address, or the sender is not set up; no per-environment promise, no address (RC-9)
- ✅ 6. Docs: `FEATURE_FLAGS.md` 1.22.0 (row removed, history row added); `SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` U-9 with the K-3 warning; the 1.3 workplan marked superseded in full (RC-7, with the step 2 fact); the requirement's SR-11, 1.3 row note and status line (RC-8); K-1 and K-3 corrected here (RC-2, RC-6)
- ✅ 7. Grep: neither name is left in code outside the C-9 negative assertions; in docs only history rows and superseded notes

### Results (Dev, 2026-12-02)

| Check | Result |
|---|---|
| `issueReportSupportConfig.test.ts` | 53 / 53 |
| `issueReportOutboxDrain.test.ts` | 65 / 65 |
| `DangerZonePanel.test.ts` | 10 / 10 |
| `npx jest lib/business-os/issue-reports lib/admin/environment components/business-os/purge app/admin lib/admin/jobs lib/cron app/api/cron app/api/admin/jobs-queues` | 263 suites, 8,142 tests, all pass |
| Re-run after the docs edits: `lib/business-os/issue-reports`, `lib/admin/environment`, `components/business-os/purge`, plus the Tailwind escape guard, the `authAccountRepository` callers guard, `chargeSources` guard and the ui-config source guard | 26 suites, 553 tests, all pass |
| `npm run lint:hooks` | Clean (exit 0) |
| Typecheck, filtered to touched files | `tsc --noEmit` (8 GB heap) ran to completion: no OOM or fatal line, it printed diagnostics (1,834 pre-existing errors elsewhere in the repo, exit 2). **0 errors in the touched files** (both issue-report modules and their tests, `DangerZonePanel.test.ts`, `DrainNowDialog.tsx`, `catalogue.ts`) |
| Backslashes in the four touched issue-report files | 0 |
| `console.*` in touched source files | 0 |

**Deviations from the plan, with reasons:**
- §9.1 C-3: the empty and blank cases moved from "unset" to `..._invalid`. Under A′ the resolver never returns an empty address (missing and empty become the fallback), so for the pure function an empty string is just a value that is not one bare address.
- §9.2 D-5: the configured `.invalid` address is `support-desk@reports.invalid`, so the D-12 sentinel `support-desk` would catch a leak of it too.
- §9.2 D-16 gained "two runs read twice" (no cache across runs, SUPPORT_EMAIL_CONFIG SA OQ-2) and "an unreadable setting is not retried inside the run".
- The SA optimisation (the resolver's `source` on the per-row "sent" line) is not done: it is optional and would change a log shape QA already reviewed in 1.3c; left for SA to ask for.

---

## SA Review Notes

### SA Workplan Review (1.3d)

**Reviewed by SA — 2026-12-02**, against the branch tree (`4013b73e`, which includes 1.3c, #723)
**Status:** ✅ Approved with changes (RC-1 to RC-9 below). The design is right and proportionate. The changes make the tests able to fail, correct two risk statements, and widen the "superseded" marking in the 1.3 workplan. Dev makes them in this plan and in the code; SA checks them at code review. No second plan review is needed.

#### Claims checked in the code

| Claim | Verdict |
|---|---|
| F-1, F-2: `supportEmailConfig()` has exactly one runtime caller, the drain, called once per run; `deliver()` uses only `address` and `from` | ✅ `git grep` finds no other caller outside its own test. `ReadyConfig` still type-checks with the new signature |
| F-3, F-4: the submit route, the repository, the SQL, the cron route and `runQueueDrain` are unaffected | ✅ The route stores no recipient; both callers invoke the drain with no arguments |
| F-5: the resolver never throws, never logs an address, accepts a log context | ✅ `lib/business-os/supportEmail.ts`. The drain's Pino `logger` fits `SupportEmailLogger` (the contact route is the precedent) |
| F-6: any read error other than "no row" is `read_error`, logged at error on every call | ✅ Including a database with no settings table |
| F-8: the `DangerZonePanel` pin bans the default constant's name anywhere outside three files, comments included, and bans the address literal outside the definition | ✅ Test files are excluded from that scan, so the drain test may import the default from `supportContact` (§9.2 D-5b) |
| F-9: the drift guard fails in both directions | ✅ G3-1a / G3-1b. No count of catalogue entries is pinned elsewhere |
| §8: every reference to both names | ✅ Re-run on `origin/main`: code and tests as listed. **Missed in docs:** §19 S-3, S-4 and S-6 of the 1.3 workplan (see RC-7) |

#### Ruling on §4 (CR-2): Option A′

**Ruled: A′.** The support mailbox sends to the resolver's address for `config`, `missing`, `empty` and `invalid`; `read_error` makes the rows wait for that run with the new code `issue_report_support_address_unreadable`, attempts unspent. The codes are the A′ column of §5.

Why:

1. **Barak's decision makes the setting the destination, and the setting includes its default.** Every other use (U-1 to U-8) treats the platform's own support inbox as the setting's value when nothing else is chosen. The default is our own inbox, not a third party, so sending there is not the "fallback" CR-2 was written to forbid: that clause guarded against a report going somewhere nobody configured for this purpose.
2. **`read_error` is the one source that changes the recipient without anyone changing anything.** Under plain A, a transient read failure flips one run to the default while an admin has configured another address. Besides the wrong inbox (K-5), any row in that run whose earlier attempt reached the provider is repeated under the same idempotency key with a different `to`, which ends it `failed` (`idempotency_conflict`, K-3). A′ removes that involuntary case; the only way left to change the recipient mid-retry is a deliberate edit of the setting. This is the deciding reason and goes in the config reader's header.
3. **`invalid` sends, rather than waits.** It can only come from a value written around the admin screen; the resolver already logs it at warn, and every other use already shows the default in that state. Waiting would make problem reports the one use that disagrees, for no protection.
4. **"No code default" still holds for the M4 destinations** (team list, GitHub repository, ClickUp list). CR-2 is amended to say so; SR-11 must follow (RC-8).

#### Rulings on the points asked

| Point | Ruling |
|---|---|
| Design (§3.1): pure synchronous `supportEmailConfig(resolved)`, the drain reads once | ✅ Approved. One I/O point, in the drain's run order; the policy is a pure table; the type-only import keeps the config module free of the repository at runtime. The read stays **before** `hasDue` on every run (not only when something is due), because 1.3c RC-1's `configured` count must be probeable with an empty queue |
| Every caller | ✅ One runtime caller (the drain). The cron route and Drain now are untouched |
| Rewritten D-14 source test (C-8 / drain D-14) | ✅ in principle; as written it can pass vacuously or fail for the wrong reason. Made precise in RC-3 |
| `DangerZonePanel` pin | ✅ U-9 as two entries is right. Details in RC-5 |
| Catalogue removal and drift guard | ✅ The read and the entry leave in the same change; G3-1a then catches any reintroduction of the read. C-9's own catalogue assertion is fine as a direct pin |
| Logging never carries the address | ✅ with RC-4: the resolver's lines now land in the drain's log stream and must be inside D-12's sentinel scan |
| One resolver read per run (D-16) | ✅ Behavioural (`getByKey` once for three rows and once for none) plus the source count in RC-3 |
| K-2 (Staging sends to the configured setting) | **Barak's call, flagged below.** RC-7 withdraws the clearance of the 1.3c flag step until the re-plan records his answer |
| K-3 (changing the setting mid-retry) | **Acceptable**, with the wording corrected (RC-6). It is the same exposure 1.3 already accepted for the sender and the app URL; it touches only rows whose earlier attempt reached the provider; A′ removes the involuntary case. Storing the recipient on the row at first attempt would need a migration and is out of proportion for an internal mailbox. A note on the settings screen stays out of scope (a possible follow-up, not this slice) |
| Superseded 1.3c env steps | ✅ in principle, incomplete: RC-7 |

#### Required changes

1. **RC-1 — Implement A′** (§3.2, §5, §9). Source policy first: `read_error` → `issue_report_support_address_unreadable`; the other four continue to shape → allow-list → sender. `ADDRESS_UNSET` is removed (code, tests, and the 1.3 workplan's references to it marked superseded). The config reader's header states the rule and reason 2 above in one or two lines. C-2 is the five-row source table against A′; C-3 runs the shape refusals under a sending source other than `config` as well as under `config`. — Priority: High
2. **RC-2 — Correct the K-1 statement in §4 and §11.** Under A′ the resolver still logs its error line on every run on a database where the setting cannot be read, whether or not anything is due (the read is on every run, by design). A′ adds the amber run when a row is due; it does not remove the line. So: the DevOps re-plan confirms the settings table and the `support_email` row exist, readable, on **every database whose deployment runs this cron**, including the database the production role will use, **before** the release that carries 1.3d reaches it. If that cannot be done first, the noise is a known, recorded state, not a surprise. — Priority: Medium
3. **RC-3 — Make both source tests precise, and prove they can fail.**
   - **Config reader (C-8).** (a) The import lines equal exactly the three existing ones plus `import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';`, so a value import fails. (b) On code lines (comments stripped): no `process.env`, no `resolveSupportEmail`, no `parseSupportEmail`, no `systemConfigRepository` / `SystemConfigRepository`, no `support_email` literal and no `SUPPORT_EMAIL_CONFIG_KEY` (the header may name the setting in prose; the code may not read it). (c) On the whole source, comments included: no `DEFAULT_SUPPORT_EMAIL`, no `supportContact`, no backslash; `server-only` is the first import. (d) No address literal. The old `/supportEmail['"]/` ban is replaced by (a), since the type import now matches it.
   - **Drain (D-14).** Requires `import { resolveSupportEmail } from '@/lib/business-os/supportEmail'` and **exactly one** `resolveSupportEmail(` on code lines, located before `claimDue(` and outside `deliver`; still no `process.env`, `supportContact`, `DEFAULT_SUPPORT_EMAIL` (comments included) or address literal.
   - **Negative controls** (the `DangerZonePanel` pattern): run each matcher on planted strings and show it catches a value import of the resolver into the config reader, a `process.env.X` read, the default's name in a comment, and a second `resolveSupportEmail(` call in the drain. — Priority: High
4. **RC-4 — D-5 and D-12 with the real resolver logging.** For `read_error` with a due row, assert both lines: the resolver's error line (with `runnerId`, `key`, `reason: 'read_error'`) and exactly one drain line with `alert: true` and `code: issue_report_support_address_unreadable`; `notConfigured 1`, `attempts` 0, no send. With nothing due: green, `notConfigured 0`, the drain's info line, and the resolver's error line present (this documents RC-2). The returned-error case uses an error object holding no address. D-12's scan covers every captured line, resolver lines included, and its sentinels gain the default address. — Priority: Medium
5. **RC-5 — `DangerZonePanel` U-9.** The drain's read path is `resolveSupportEmail(`; the config reader's read path is a string only its signature holds (for example `resolved: ResolvedSupportEmail`). Rename test (c) to "U-1 to U-9". Neither issue-report file may hold the default's name, in code or comments, or the address. Add U-9 to `SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` Today's Uses in the same change. — Priority: Medium
6. **RC-6 — K-3 wording** (§11, the config reader and drain headers, the U-9 entry, the env re-plan). The remedy as written ("or Retry the failed rows afterwards") is incomplete: a Retry reuses the row's own key, so inside the provider's key window it conflicts again unless the previous value is restored; after the window it sends a fresh copy (the 1.3 drain header already says this for the sender). State: change `support_email` only while this queue has no row between attempts; a row that ends `idempotency_conflict` is recovered by restoring the previous value and Retrying, or by Retrying after the key window. Put the one-line warning in the U-9 entry, because whoever edits the setting reads that document, not the drain. — Priority: Medium
7. **RC-7 — Mark the superseded 1.3c environment plan completely** (targeted Edits only; keep the text, add notes, do not delete). Besides §10's list: §19 **S-3, S-4 and S-6** (they name the variable, its unset state and the test mailbox), and the **"Cleared:"** line at the end of *SA Review — Environment Changes (1.3c)*. **SA withdraws the clearance of steps 2 to 5 and S-2 to S-7.** Step 2 (the flag) is not changed by this slice, but it must **not** run before the re-plan: once 1.3d is deployed, the flag turns on sending to whatever the Staging-role database's setting holds, which is K-2's open question. Step 1 (snapshot) may be redone by DO as part of the re-plan. The re-plan comes back to SA under `env-change-protocol`. — Priority: High
8. **RC-8 — Requirement text.** SA has updated CR-2's pending note with this ruling. Dev also updates **SR-11** (it repeats "environment variables with no code default" for the support address) and the 1.3 row's italic note, in the same wording: support mailbox = the `support_email` setting with A′; the M4 destinations unchanged. — Priority: Medium
9. **RC-9 — `DrainNowDialog` copy** must say what is true under A′: reports go to the support address in system settings; they wait while that setting cannot be read, or the address is refused by the recipient allow-list, or the sender is not set up. It must not promise a per-environment address and must not show the address. — Priority: Low

#### For Barak to decide (flagged, not decided by SA)

- **K-2: which address Staging sends test reports to.** The Staging-role database most likely already holds a configured `support_email` value (DO to confirm by role, without recording the value). After 1.3d deploys and the flag is turned on, Staging test reports go to that address. The choices for the re-plan: (a) accept it: test reports go to the support inbox, marked by the environment row the email already carries; (b) change the setting on that database to a test mailbox: this also changes what the other eight uses show and send on every deployment that reads that database, and is itself a settings change under `env-change-protocol` with a before-state and an undo; (c) keep the address, and use the recipient allow-list for the negative probe only. SA has no objection to any of them; the re-plan must state the chosen one by role and record Barak's OK before the flag step. **Decided (Barak, 2026-12-02): (a)** — Staging test reports go to the configured support inbox, identified by the environment row the email carries. The re-plan states (a) by role.
- **RC-2's production timing**: whether the settings row is created on the production-role database before the release that carries 1.3d, or the error line is accepted until then.

#### Optimisation suggestions (not blocking)

- Add the resolver's `source` (the enum only, never the address) to the drain's existing per-row "sent" line, so a probe can tell "sent to the configured address" from "sent to the default" without opening the mailbox.

### Approval

[x] Workplan approved with changes RC-1 to RC-9: proceed to implementation. The 1.3c environment steps stay uncleared until DO's re-plan is reviewed.

### SA Code Review (1.3d)

**Code Review by SA — 2026-12-02**, against the uncommitted working tree on `feature/bos-issue-reporting-1-3d` (`git diff origin/main` plus this workplan)
**Status:** ✅ Code Approved. No required changes. Three Low notes below, none blocking; one item for Barak before merge (CR-B1).

#### RC-1 to RC-9 checked in the code

| RC | Verdict |
|---|---|
| RC-1 (A′) | ✅ `supportEmailConfig(resolved)` decides `read_error` first (`..._unreadable`), then shape, allow-list, sender. `ADDRESS_UNSET` and `ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE` are gone; a repo-wide grep finds both names only in C-9's negative assertions and in docs history / superseded notes. Header states the rule and reason 2. C-2 is the five-row table; C-3 runs every shape refusal under `config` and `missing` |
| RC-2 (K-1 wording) | ✅ §4, §11 K-1, the drain header and the 1.3 Environment Changes note all say the resolver's error line stays on every run where the setting is unreadable; D-5's nothing-due case pins it |
| RC-3 (source tests) | ✅ C-8 (a) to (d) and drain D-14 are written as functions of the source with negative controls (value import, inline `type` import, `process.env` in code vs comment, setting key, the default's name in a comment, `supportContact`, backslash, `server-only` order, a pasted address; a second call, the call moved into `deliver`, a commented-out call, the import removed). Resolve is pinned before `hasDue(` and `claimDue(` and outside `deliver`, exactly once |
| RC-4 (D-5 / D-12) | ✅ Real resolver behind a mocked `SystemConfigRepository`; returned and thrown read errors; both lines asserted with the same `runnerId`; the error object holds no address; D-12 scans every captured line with `DEFAULT_SUPPORT_EMAIL` as a sentinel |
| RC-5 (pin) | ✅ U-9 as two read paths (`resolved: ResolvedSupportEmail`, `resolveSupportEmail(`); test (c) renamed; neither file names the default or holds an address; U-9 row added to SUPPORT_EMAIL_CONFIG_REQUIREMENT.md |
| RC-6 (K-3 wording) | ✅ In both headers, §11 K-3, the U-9 row and the Environment Changes note: restore and Retry, or Retry after the key window |
| RC-7 (superseded marking) | ✅ §11.5, §15.1, §15.3 outline, §18.3 D-14, §19 S-3 / S-4 / S-6, the S-2 to S-7 note, the EC-1 gate, steps 3 to 5, EC-3 D-3, E-1 / E-7 and the "Cleared:" line are all marked; text kept. Step 2's prior execution recorded by role |
| RC-8 (requirement) | ✅ SR-11 amended, the 1.3 row's italic note, status line and Change History rows |
| RC-9 (dialog copy) | ✅ "the support email address in system settings"; waits on unreadable setting, refused address, or no sender; no per-environment promise, no address |

#### Verifications run by SA

| Check | Result |
|---|---|
| `npx jest lib/business-os/issue-reports lib/admin/environment components/business-os/purge app/admin/components/jobs lib/admin/jobs app/api/cron/issue-reports` | 35 suites, 954 tests, all pass. `catalogueDrift.guard.test.ts` and `catalogue.test.ts` pass with the entry and the read removed together |
| Mutation (applied to the two source files, run, then restored byte-for-byte and the diff stat re-checked): `read_error` branch disabled in the config reader, and `// DEFAULT_SUPPORT_EMAIL` appended to the drain | 12 tests fail across all three suites (`issueReportSupportConfig`, `issueReportOutboxDrain`, `DangerZonePanel`). The behavioural and source pins can fail |
| No address in any log | ✅ The config reader does not log; the drain logs `code` only; the resolver logs key and reason only, with `{ err }` on `read_error` (a repository error or thrown error, which carries no address). D-12 now covers the resolver's lines |
| Resolve placement | ✅ After the reaper, before `hasDue` and `claimDue`, once per run, outside `deliver`; `config` passed to every row. D-16 pins one `getByKey('support_email')` for three rows and for none, nothing from a claimed row in the call, and no cache across runs |
| CLAUDE.md rules | ✅ Pino only (0 `console.*` in touched files); no model names; no Supabase access outside repositories (the setting is read through `SystemConfigRepository`, the rule-4 exception documented in the resolver); no Zod boundary changed (no route touched); 0 backslashes in the touched `lib/` and `app/` files (Tailwind scan) |
| Public repo | ✅ No address, key, ID, domain or secret location in tracked text; environments named by role. The commit hashes recorded in the 1.3 Environment Changes are build identifiers, not secrets. Nothing new describes an open security weakness |
| Typecheck | Not re-run by SA (full `tsc` needs the 8 GB heap); Dev's filtered result (0 errors in touched files, run completed, not OOM) is accepted. The change is type-light: one parameter type and one import |

#### Rulings on Dev's deviations

| Deviation | Ruling |
|---|---|
| C-3: empty / blank address → `..._invalid` | ✅ Accepted. Under A′ the resolver never hands back an empty address (missing and empty become the default), so for the pure function an empty string is just "not one bare address". C-2 pins that `missing` / `empty` sources send |
| D-5: the configured `.invalid` value is `support-desk@reports.invalid` | ✅ Accepted, and better than planned: the existing `support-desk` sentinel catches a leak of it. It also proves F-7 live (the setting's own check admits it, the reader's second line refuses it) |
| D-16: "two runs read twice" and "no retry inside the run" | ✅ Accepted. Both pin stated properties (SUPPORT_EMAIL_CONFIG OQ-2; one read per run) |
| D-3 superseded note as its own EC-3 table row with empty cells | ✅ Accepted as is (it renders, and the text is kept). Optional tidy: move the note into D-3's "Why" cell. Not required |
| The optional `source` on the per-row "sent" line not done | ✅ Accepted. It was optional; leaving the 1.3c log shape QA reviewed unchanged is a fair reason. Not carried as a follow-up unless DO's re-plan needs a probe that tells "configured" from "default" without the mailbox; DO raises it there if so |

#### Code Review Comments

1. `lib/business-os/issue-reports/issueReportSupportConfig.ts` (`supportEmailConfig`) — `typeof resolved.address === 'string' ? … : ''` is redundant against the `ResolvedSupportEmail` type. Harmless defence at a module boundary; keep or drop. — Priority: Low
2. `issueReportSupportConfig.ts` shape check vs `parseSupportEmail` — a configured value the setting's parser accepts but `isSingleBareAddress` refuses (for example the reserved `.invalid` domain, or a label starting with a hyphen) makes problem reports wait with `..._invalid`, while U-1 to U-8 use that value. This is the second line approved in §3.2 and it is loud (amber run, alert line), so no change; recorded so the asymmetry is known. — Priority: Low
3. 1.3 workplan, EC-1 vs the step 2 note — EC-1 records the deployment on `37af8df`, the step 2 note says the probe passed on build `2dd1186`. Probably a later merge to `main`, but DO should state which build the re-plan's before-state is taken on. — Priority: Low

#### Optimisation Suggestions

- None beyond the notes above.

#### For Barak (CR-B1, before merge)

The flag (1.3c step 2) is already on for the Staging role, and that deployment runs this cron every five minutes. Today a stored report waits there (no variable set). **Once this slice merges and deploys, any stored report is sent on the next run** to whatever the Staging-role database's `support_email` setting holds (or its default if the row is missing), subject only to the recipient allow-list on that target and the sender. So K-2 (which address Staging sends to) is effectively decided at merge, not at the DevOps re-plan. Before merge, either: (a) accept that test reports go to the support inbox, or (b) have DO read, by role and as a count only, that the Staging-role outbox has no `pending` row and agree that no test report is submitted until the re-plan is reviewed. The RC-2 production-database timing (resolver error line every run where the settings table is missing) remains Barak's call as already flagged.

**Decided (Barak, 2026-12-02): (a).** Staging test reports go to the support inbox; no hold on sending is needed before the merge.

### Code Approved for QA: Yes

---

## QA Testing Report

### QA Report — 2026-12-02 (1.3d)

**Test mode:** full
**Strategy used:** A (Jest unit: the pure config reader) + B (Jest with mocked seams: the drain with the real resolver, `SystemConfigRepository` mocked), plus mutation probes on scratch copies
**Focus:** api, security (allow-list, address never logged, tenant isolation of the read), schema (source pins)
**Skipped:** e2e (no UI flow; the only UI change is `DrainNowDialog` copy, reviewed by reading); `test:bos-entitlements` (no entitlements import in the diff)
**Input source:** prompt (TL brief)

#### Results

| Check | Result |
|---|---|
| `npx jest lib/business-os/issue-reports lib/admin/environment components/business-os/purge lib/admin/jobs lib/cron app/api/cron app/api/admin/jobs-queues app/admin --ci` | **263 / 263 suites, 8,142 / 8,142 tests pass** (186 s). The mtimes of every touched file were hashed before and after the run: unchanged |
| `issueReportSupportConfig.test.ts` alone | 53 / 53 |
| Mutation harness baseline (scratch copies of the config, drain and `DangerZonePanel` tests against the unmutated modules) | 128 / 128 (53 + 65 + 10), so the harness is faithful |
| No network | `tests/jest-no-network.ts` is a `setupFiles` entry. Both 1.3d suites mock `@/lib/supabaseServer`; the drain suite mocks `SystemConfigRepository` at its seam and mocks `sendEmail`. The full run passes under the guard |
| Grep for `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` / `ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE` outside docs | Only C-9's two negative assertions. `issue_report_support_address_unset` appears only in C-2's negative assertion and in doc history |

**A note on the first run.** My first full run reported 3 failures in C-2: `read_error` returned `..._invalid`. The two source files' mtimes (01:11:19 to 01:11:20) fall inside that run, and the failures match a disabled `read_error` branch. That is SA's in-place mutation (SA Code Review, "Verifications run by SA"), applied and then restored while my run was going. The content now is byte-identical to my baseline copy. It is not a product defect. I discarded that run and repeated it with an mtime guard (result above). **Process note:** in-place mutation in a shared worktree poisons any concurrent test run. Use scratch copies.

#### Edge cases asked for

| Case | Covered by | Result |
|---|---|---|
| Happy path: configured address, allow-list ok → one send | C-1; D-7 (`to: [address]` exactly); D-16 (3 rows → 3 sends, one read) | ✅ Pass |
| Failure path: `read_error` → wait, attempts unspent, amber | D-5 "returned" and "thrown" rows: no claim, no send, row `pending` / `attempts 0`, `notConfigured 1`, one drain alert with `issue_report_support_address_unreadable`, plus the resolver's error line with the same `runnerId` | ✅ Pass |
| Invalid configured address | D-5 `.invalid` domain: the setting's check admits it, the reader refuses it (`..._invalid`), rows wait. D-5b `invalid` source: not one address, so the resolver falls back to the default, which is sent when allow-listed | ✅ Pass |
| Missing setting → default address | D-5b `missing` (and `empty`): sent to the default; resolver line at debug | ✅ Pass |
| Allow-list refusal | D-5: configured address refused → waits (`..._not_allowlisted`). D-5b: default not on the list → waits. C-4: guard on with the list unset refuses | ✅ Pass |
| Sender unset | D-5 `..._sender_unset`; C-5 (unset, blank, malformed; address checked first) | ✅ Pass |
| Empty queue still reports `configured` | D-5 "a ready configuration reports configured 1, even with an empty queue" (`hasDue` not called); D-16 "nothing due: getByKey once" | ✅ Pass |

#### Mutation probes (scratch copies only; no repo file edited)

The harness is a Jest config that extends the repo's. Its `moduleNameMapper` points both 1.3d modules at a mutant directory, and it runs copies of the three tests with their source reads redirected to the mutant. Every mutant compiled (0 suite errors), so every kill is a failed assertion, not a type error.

| # | Mutant | Killed by | Result |
|---|---|---|---|
| M01 | `read_error` guard removed (read_error sends) | C-1 purity, C-2 `read_error` row and "decided first", D-5 read-error rows (8 tests) | ✅ Killed |
| M02 | `read_error` returns `..._invalid` | C-2, D-5 (8) | ✅ Killed |
| M03 | Allow-list check dropped | C-4 (all), D-5, D-5b (13) | ✅ Killed |
| M04 | `.invalid` domain check dropped | C-3 reserved domain, D-5 (4) | ✅ Killed |
| M05 | Sender check dropped | C-5, D-5 (5) | ✅ Killed |
| M06 | Sender checked before the allow-list | C-5 order (1) | ✅ Killed |
| M07 | `invalid` source waits | C-2 `invalid`, C-4, D-5b (4) | ✅ Killed |
| M08 | `missing` and `empty` wait | C-2, C-3/C-4 under fallback, D-5b (26) | ✅ Killed |
| M09 | Option B (only `config` sends) | 30 tests | ✅ Killed |
| M10 | Address not trimmed | C-1 trim (1) | ✅ Killed |
| M11 | `process.env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` re-read in the reader | C-8 (b) (2). Source test only: behaviour is unchanged with the variable unset. In the repo, drift guard G3-1a would also fail (the harness does not exercise it) | ✅ Killed |
| M12 | Default constant named in a reader comment | C-8 (c); `DangerZonePanel` (b), (c) (4) | ✅ Killed |
| M13 | Default constant named in a drain comment | Drain D-14; `DangerZonePanel` (b), (c) (4) | ✅ Killed |
| M14 | `supportContact` named in a reader comment | C-8 (c) (2) | ✅ Killed |
| M15 | Address literal in the reader | C-8 (d) (2) | ✅ Killed |
| M16 | Resolver called again per row in `deliver` | D-16 three rows, D-5b, D-14 (6) | ✅ Killed |
| M17 | Resolve moved after `hasDue` | D-5 "configured 1 with an empty queue", D-14 order (2) | ✅ Killed |
| M18 | Resolve only when a row is due | D-5 nothing-due rows (9) | ✅ Killed |
| M19 | Drain logs `config.address` | D-12 sentinel scan (42) | ✅ Killed |
| M20 | Drain logs the resolved object on the not-ready alert | D-12 (10) | ✅ Killed |
| M21 | `process.env` override of the address in the drain | D-14 (1). Source test only; G3-1a would also fail in the repo | ✅ Killed |
| M22 | Resolver called without `{ runnerId }` | D-5 RC-4 `runnerId` on the resolver line (5) | ✅ Killed |
| M23 | `notConfigured = 1` with nothing due | D-5 nothing-due rows (5) | ✅ Killed |
| M24 | Claim despite not ready | D-5 (9) | ✅ Killed |
| M25 | Read retried in the run after `read_error` | D-5 (exactly one resolver error line), D-16 (7) | ✅ Killed |
| M26 | `configured = 1` when not ready | D-5 (14) | ✅ Killed |

**26 / 26 killed.**

#### Issues Found

**Bugs (must fix before commit):** none.

**Performance issues:** none. One settings read per run (D-16), before the due check by design (1.3c RC-1). Where the setting cannot be read, the resolver logs an error line every run. That is the recorded K-1 / RC-2 state, not a regression.

**Edge cases (nice to fix, not blocking):**
1. **Dialog copy under `invalid` / `missing`** — Low — `app/admin/components/jobs/DrainNowDialog.tsx`. It says reports go to "the support email address in system settings". Under A′, when the stored value is missing, empty or invalid, they go to the setting's default inbox. That is accurate if the settings screen shows the default as the effective value. If the screen shows the raw invalid value, an admin could be misled. No change needed in this slice; revisit it the next time the settings screen changes.
2. **Two mutants are killed only by source tests** (M11, M21: an environment variable override that does nothing while the variable is unset). Source tests are the right instrument for this, and drift guard G3-1a is a second line in the repo. Noted for completeness.
3. **Process (not code):** SA's in-place mutation overlapped my first run (see the note under Results). Mutation probes in a shared worktree should use scratch copies.

#### Final Status

**Pass.** Every requested case passes. The full touched and neighbouring set is green (263 suites, 8,142 tests). All 26 mutants were killed, and no bug was found. QA did not re-run Dev's filtered typecheck (0 errors in touched files) or `lint:hooks` (clean).

- [x] All acceptance criteria pass — ready for commit (subject to the user's diff review and CR-B1 above)
- [ ] Issues found — Dev must address before commit

---

## Commit Info

*(RM to populate)*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-02 | Created | Dev, from Barak's 2026-12-02 decision reversing D-14. Plan only: the config reader takes the resolved `support_email` setting, the drain reads it once per run, the variable leaves code and the catalogue, the allow-list check stays, CR-2's "no code default" is put to SA with a recommendation (A′). Every reference to the variable on `origin/main` listed (§8) |
| 2026-12-02 | SA workplan review | ✅ Approved with changes. CR-2 ruled **A′**: the setting's resolved address is the destination for `config`, `missing`, `empty` and `invalid`; `read_error` waits (`issue_report_support_address_unreadable`), chiefly because it is the one source that would change the recipient mid-retry with nobody changing anything. RC-1 to RC-9: implement A′; correct K-1 (the resolver's error line stays on every run where the setting is unreadable); precise source tests with negative controls; D-5 / D-12 with the resolver's lines; U-9 in the pin and the setting's requirement; K-3 remedy wording; the 1.3c environment plan marked superseded including §19 S-3, S-4, S-6, with the clearance of steps 2 to 5 and S-2 to S-7 withdrawn until DO re-plans; SR-11 and the 1.3 row; the dialog copy. K-2 (which address Staging sends to) and the production settings timing are flagged for Barak. CR-2's pending note in the requirement updated with the ruling |
| 2026-12-02 | Code complete | Dev applied RC-1 to RC-9: A′ in the pure config reader, one resolver read per drain run before the due check and the claim, the variable and its catalogue entry removed, the source tests made precise with negative controls, D-5 / D-12 with the real resolver, D-16, U-9 in the `DangerZonePanel` pin and in SUPPORT_EMAIL_CONFIG_REQUIREMENT.md, the K-1 and K-3 corrections, the 1.3 workplan marked superseded in full (with the step 2 fact by role), SR-11 and the 1.3 row note, the dialog copy and `FEATURE_FLAGS.md` 1.22.0. Results in §13 |
| 2026-12-02 | SA code review (1.3d) | ✅ Code Approved, no required changes. RC-1 to RC-9 verified in the code; SA re-ran the touched suites (35 suites, 954 tests, pass) and a two-point mutation (12 failures across the config, drain and `DangerZonePanel` suites, files restored). All five Dev deviations accepted. Three Low notes (a redundant `typeof`, the shape-check asymmetry with `parseSupportEmail`, the EC-1 vs step 2 build hash). CR-B1 for Barak: with the Staging-role flag already on, merging this slice starts sending stored reports to that database's `support_email` setting, so K-2 is decided at merge |
| 2026-12-02 | QA report (1.3d) | **Pass.** 263 suites and 8,142 tests green (touched and neighbouring set). The run was repeated with an mtime guard after the first one overlapped SA's in-place mutation. 26 / 26 mutation probes killed on scratch copies. Every requested edge case passes. No bugs. Low notes: the dialog copy under missing or invalid; two mutants killed by source tests only; in-place mutation in a shared worktree |
| 2026-12-02 | K-2 decided | Barak chose (a): Staging test reports go to the configured support inbox. PR #727 opened; a stale fixed date in the admin Finance route tests (a trial anchor past the 92-day cutoff) was fixed in the same PR. |

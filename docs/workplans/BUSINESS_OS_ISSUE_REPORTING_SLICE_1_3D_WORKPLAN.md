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
17. [Environment Changes — Staging re-plan (after 1.3d)](#environment-changes--staging-re-plan-after-13d)
18. [Change History](#change-history)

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

## Environment Changes — Staging re-plan (after 1.3d)

**Status:** plan written by DO on 2026-12-02, after 1.3d merged (#727, `3fdf09a`). **SA approved with changes SR-1 to SR-6 (applied 2026-12-02)**; see [SA Review — Staging re-plan (after 1.3d)](#sa-review--staging-re-plan-after-13d). R-1.1 to R-1.4 are cleared to run in order. R-1.6 runs only if Barak opts in. This section **replaces** the 1.3 workplan's Environment Changes steps 3 to 5 and §19 S-2 to S-7, which are superseded ([1.3 workplan, Environment Changes](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md#environment-changes)). Step 1 (snapshot) is redone below as R-0. Step 2 (the flag) is not repeated: it was executed on 2026-12-01 and stays. EC-0's rules carry over unchanged: where the Staging role is served, user-executes tier for every write, the wait rule, reading **both** run records, the test-report recipe and the evidence DO reads. Every environment is named by role. No address, domain, list entry, key or ID is written here, and none may be added when the steps run.

### R-0. Before-state (Read, DO, 2026-12-02 about 15:40 UTC)

| Fact | Read | How |
|---|---|---|
| Deployment serving the Staging role | The production target's newest deployment, built from `3fdf09a` (the merge of #727, slice 1.3d). It went READY at 14:11 UTC and is aliased to the Staging-role domain. The one before it is `4013b73` (#726) | Deployment record. This answers SA 1.3d code review note 3: the re-plan's before-state is taken on `3fdf09a` |
| `BUSINESS_OS_ISSUE_REPORTING_ENABLED` | **Present**, production target only, no Git-branch scope. Last updated 2026-12-01 21:26 UTC | Env names, no values |
| `EMAIL_RECIPIENT_ALLOWLIST` | **Present**, production target only, no Git-branch scope, sensitive type. Last updated **2026-12-02 13:39 UTC**, before the `3fdf09a` deployment was created, so that deployment carries it. Because the variable is present, **the recipient guard is on** for every email the Staging role sends. This settles the conflicting reports from 2026-12-01: whatever its state was then, the variable is present now | Env names, no values. Presence is proven because its entry came back whole. Absence on other targets is **not** proven: the listing cut 21 of 72 entries short |
| `RESEND_FROM_EMAIL` | Present, production target | Env names |
| `CRON_SECRET`, `NEXT_PUBLIC_APP_URL` | **Not read**: their entries are among the ones the listing cut short. Indirect evidence for `CRON_SECRET`: the cron runs below return 200 through the fail-closed check | — |
| `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` | No longer read by any code (1.3d). Its presence or absence does not matter | — |
| Settings table and `support_email` row, Staging-role database | Table present; **1 `support_email` row, non-empty** (count only; the value was never selected) | Read-only SQL |
| `issue_reports` / `issue_report_outbox` | 0 / 0 rows | Read-only SQL |
| `BOS_ISSUE_REPORT_EMAILED` / `_EMAIL_FAILED` audit rows | 0 | Read-only SQL, count by action |
| Crons on the Staging role | **They run.** `issue-reports` is declared in `vercel.json` at `*/5 * * * *`, and Vercel runs crons on production-target deployments. The Staging role is the production target (EC-0), so the job runs there. 226 scheduled runs are recorded in total, 18 of them since `3fdf09a` went READY (source `vercel_cron`, all 200, last at 15:40 UTC). CR-18's "crons do not run on Staging" is the target state, not today's. So **Drain now and a `CRON_SECRET` call both drain, and so does the scheduled run every five minutes** | Repo and run records |
| **The live configuration check** | Every one of the 18 runs since `3fdf09a` went READY records **`configured 1`, `notConfigured 0`**, with nothing claimed or sent. The 208 runs before it, on the old code with no variable, recorded `configured 0`. So in the deployed build, the address from the setting passes the shape check **and the recipient allow-list**, and the sender is set (1.3c RC-1). On that deployment, since READY, there are **0** resolver lines saying "Support email config … using the default" at warn or error. Over the same window the cron path wrote 36 lines, so the query was not looking at an empty window. Together with the non-empty row, this means the source is `config`, not a fallback | Run records (counts) and runtime log counts |

**What this means.** Sending is live on Staging. The next stored report is sent within five minutes to the support inbox in the setting (K-2 decision (a)), through a guard that already lets it through. **Nobody needs to compare the allow-list with the address.** The drain's own check in the deployed build already answered that question, and it is read as a count. If a later run shows `configured 0` with `notConfigured 1` and the code `issue_report_support_address_not_allowlisted`, Barak checks in the dashboard. He opens the setting and the list side by side. He reports only "covered: yes / no", and the entry count the admin Environment page shows. He never reads out an address, a domain or an entry. The list variable is the sensitive type, so its value cannot be read back in the dashboard. Do not edit it in order to check it.

### R-1. Steps

Every step runs **after deploy** (1.3d is live) and **before any test of slice 1.3 is signed off**. No step changes configuration. The only writes are one test report (two more if S-5 runs) and admin Drain now presses, all by Barak. **Hold still during the window.** No one changes `support_email`, `RESEND_FROM_EMAIL`, `NEXT_PUBLIC_APP_URL` or `EMAIL_RECIPIENT_ALLOWLIST` from R-1.1 until the last test row is `sent` (1.3d K-3; 1.3 task 16b).

#### Step R-1.1: Pre-send gate

| Field | Value |
|---|---|
| What | Re-confirm the before-state just before the report. No change |
| Where (by role) | Production target of the web app project (Staging role); the Staging-role database |
| Tier | Read |
| When | Immediately before R-1.2, on the same day |
| Before-state | R-0 |
| Exact action | DO: the deployment that serves the target is still `3fdf09a`, or a newer merge that contains it, READY and aliased. Outbox rows: 0. `issue_reports` rows: 0. Audit rows for `BOS_ISSUE_REPORT_EMAILED` and `BOS_ISSUE_REPORT_EMAIL_FAILED`: 0 (SA SR-1 (b)). The latest scheduled `issue-reports` run: `configured 1`, `notConfigured 0`. Main session or Barak: `GET /api/version` on the Staging-role domain (SA SR-1 (a)), and an unauthenticated `GET /api/cron/issue-reports` on the same domain (S-2) |
| How to undo | Nothing to undo |
| Probe | **Pass when all hold:** every DO fact holds; `/api/version` reports the role **`staging`** and commit `3fdf09a` or a newer merge that contains it; and the unauthenticated cron call answers **401**. `/api/version` checks the artifact the domain actually serves, not only the deployment record. It also checks, before any real email exists, the environment label that K-2 (a) relies on to mark test reports. **Stop and return to SA** if any of these happens: outbox rows, report rows or audit rows for the two events are above 0 (someone else submitted, or a report was already sent); the latest run shows `configured 0`, which means the allow-list or the sender changed since R-0; `/api/version` reports another role, or a commit without 1.3d; the deployment changed to one that does not contain 1.3d; or the cron call answers 200. A 401 or 403 from a deployment-protection page means "not probed" |
| Evidence | *(to record: time, deployment commit, `/api/version` role and commit, outbox / report / audit counts, latest run counts, status of the unauthenticated call)* |
| Executed by | DO (reads); main session or Barak (the HTTP call) |
| Date | — |

#### Step R-1.2: One test report, then drain

| Field | Value |
|---|---|
| What | One test report through the 1.3c EC-0 console recipe, then Drain now |
| Where (by role) | Staging role; signed in as the team's own test owner account, never a customer's |
| Tier | Production or irreversible (user executes): it sends one real email to the real support inbox (K-2 (a)) |
| When | After R-1.1 passed. Submit **just after** a scheduled run, about 30 seconds past a five-minute mark, so Drain now can act before the next one |
| Before-state | R-1.1: 0 reports, 0 outbox rows, 0 audit rows for the two events, `configured 1` |
| Exact action | Barak, in the browser console on the Staging-role domain: the EC-0 `fetch`, with the body `{ message: 'Staging test report for 1.3 re-plan R-1.2', page: '/v2/business-os/r12-probe', categoryHint: 'bug' }`. Expect `201`. Then, signed in as an admin: Jobs & queues, the problem report queue, **Drain now**. Note the dialog's counts. If the scheduled run claims the row first, that run's record counts instead (EC-0, D-4) |
| How to undo | The email cannot be unsent. Before it is sent, cancelling the row on Jobs & queues (Cancel, which marks it `skipped`) stops it. Removing the flag (1.3c step 2 undo) stops **new** reports only, because the drain does not read the flag |
| Probe | **Pass when all hold.** (1) The run that acted, whether the dialog or a scheduled run row, shows `configured 1`, `claimed 1`, `sent 1`, `notConfigured 0`, `failed 0`. (2) DO reads the outbox row as `sent`, `attempts 1`, provider reference present (count only), and `issue_reports` as 1 row. (3) DO reads **exactly 1** `BOS_ISSUE_REPORT_EMAILED` audit row and 0 `_EMAIL_FAILED`, created after the report time. (4) On that deployment, **1** "Issue report support email sent" line and **0** transport failure classes. (5) Jobs & queues lists the row as Sent. (6) Barak reports **exactly one** email in the support inbox. Its subject is the reference and `(bug)` only. Its environment row reads Staging, and its Reply-To is the test owner account. He reports yes / no for each, not the content. (7) **The body (1.3 workplan §14.3; SA SR-2 (a)).** Barak answers yes / no for each item, with no content: the reference row matches the subject; the account ID row is present; the account email row shows the test owner account; the page, area, environment (Staging), category hint, time and message rows are present; and the email contains **no link**. (8) **Store-first (SA SR-2 (b)).** DO reads that the one outbox row belongs to the one new report: a count of 1 from joining the outbox row's report id to `issue_reports` by id, with no values selected. **It fails** if anything stays `pending` (read the not-configured code on the alert line: `..._not_allowlisted` means the guard or the list changed after R-1.1; `..._unreadable` means the settings read failed; `issue_report_sender_unset` means the sender is missing). It also fails on any `failed` or `retried` outcome, or if no email or more than one arrives |
| Evidence | *(to record: report time, status 201; which run acted and its counts; row status and attempts; audit count; log class counts; inbox yes / no ×4; body yes / no per row and "no link"; outbox-to-report join count)* |
| Executed by | Barak (report, Drain now, inbox); DO (row, audit, logs, run row) |
| Date | — |

#### Step R-1.3: Duplicate drain sends nothing

| Field | Value |
|---|---|
| What | Drain again after the send, and let a scheduled run pass. No change |
| Where (by role) | Staging role |
| Tier | Read (an admin Drain now on an empty queue sends nothing) |
| When | After R-1.2 passed |
| Before-state | The R-1.2 row: `sent`, `attempts 1`; 1 audit row |
| Exact action | Barak: Drain now once more, then wait until at least one more scheduled run has passed (up to five minutes) |
| How to undo | Nothing to undo |
| Probe | **Pass:** the Drain now dialog and the next scheduled run row both show `claimed 0` and `sent 0`. The row is still `sent` with `attempts 1`. The audit count for `BOS_ISSUE_REPORT_EMAILED` is still **1**, and the "sent" log line count is still **1**. Ten minutes after R-1.2, Barak still sees **one** email in the support inbox, not two. **Fails** if any count moves |
| Evidence | *(to record: both runs' counts, row state, audit count, inbox count)* |
| Executed by | Barak (Drain now, inbox); DO (reads) |
| Date | — |

#### Step R-1.4: Logs for the window (S-7)

| Field | Value |
|---|---|
| What | Check that no log line in the window carries the message, the page, the reporter's login email or the full support address. No change |
| Where (by role) | The deployment that served R-1.2 and R-1.3 |
| Tier | Read |
| When | Right after R-1.3, well inside the plan's log retention window |
| Exact action | DO: runtime log counts on that deployment for the window, searching for the test message marker `r12-probe` and the phrase `Staging test report for 1.3 re-plan`. These are non-personal strings chosen so that a search can find them. **Positive control (SA SR-5 (a)):** using the same deployment, window and kind of query, DO also counts the line known to be there, "Issue report support email sent" (expect 1). Barak, in the Vercel dashboard's log view for the same window and the issue-report paths: does any line show the full support address or the test account's login email, yes / no |
| How to undo | Nothing to undo |
| Probe | **Pass:** 0 lines for both markers **and 1** for the positive control; Barak answers "no" for both addresses. **Fails** if any marker line matches. The markers are in the request body only, never in a path, so any hit is a body field reaching a log. If the control also counts 0, the window cannot be seen (out of retention, or a result cut short): R-1.4 is **"not probed"**, not passed, because an empty result cannot prove absence |
| Evidence | *(to record: the two marker counts and the control count; Barak's two answers)* |
| Executed by | DO; Barak |
| Date | — |

#### Step R-1.5: The negative probe (S-6), decided as "not run live"

The old probe ("address unset") has no state to run in any more. Its two possible replacements were weighed against what is safe on Staging without changing the shared setting:

| Candidate | What it would take on Staging | Verdict |
|---|---|---|
| `issue_report_support_address_not_allowlisted` | Making the guard refuse the address that R-0 shows it allows. That means removing an entry from `EMAIL_RECIPIENT_ALLOWLIST` on the production target, redeploying, and then restoring it and redeploying again. The other way is pointing `support_email` at an address the list refuses | **Not safe.** The list is sensitive and cannot be read back, so a restore depends on re-typing it from memory, and a lost entry silently stops other Staging mail. While the entry is out, the guard also refuses every other email the Staging role sends to that inbox. Changing `support_email` is ruled out by K-2 (a) and K-3, and it also changes what the other eight uses show and send |
| `issue_report_support_address_unreadable` | Making the settings read fail on the Staging-role database: a grant, policy or table change | **Not safe.** That database also serves the development role and other sessions. It breaks all nine uses of the setting, and the change is DDL, which the user would have to apply and then reverse |

**So neither is run live.** S-6 is recorded as **"Jest only (D-5, C-2, C-4, M01 to M03); the instrument shown live"** (SA SR-4). This is the same basis SA ruled acceptable for Branch B in the 1.3c EC review:
- **Jest:** 1.3d D-5 (a refused address and an unreadable setting, each with a due row: no claim, no send, `attempts 0`, `notConfigured 1`, the right code); C-2 and C-4; mutants M01 to M03 killed.
- **The instrument, live:** the R-0 run records show the `configured` count changing on this database at the 1.3d release, from 0 on 208 runs to 1 on 18. The 0 came from the **old** code's `..._unset` path (the variable that no longer exists). So it proves the count the positive steps read can change. It does **not** prove that the new refusal paths (`..._not_allowlisted`, `..._unreadable`) work live. Those rest on Jest.
- **If it happens live later:** any run that shows `configured 0` logs its `code` on the info line even with nothing due. That line is live refusal evidence, and R-1.1's stop condition already catches it.

A third route was considered and is **not** planned: draining from a Preview deployment, where the guard is always on. It needs a Preview built from 1.3d or later on the same database, an admin sign-in on a preview URL, and a race against the Staging cron. DO cannot confirm any of these: the Preview database variables are among the entries the listing cut short. If SA or Barak want it, it comes back as its own plan.

#### Step R-1.6: Two drains at once (S-5), optional

**Optional, pending Barak's choice (SA SR-5 (b)).** SA recommends running it, because it is the only exercise of the real claim function under real concurrency. Jest D-1 is enough for sign-off. If Barak declines, S-5 is recorded as "Jest D-1 only" and this step is not run.

| Field | Value |
|---|---|
| What | Two fresh test reports, then two drains started together: Drain now and a `CRON_SECRET` bearer call. No configuration change |
| Where (by role) | Staging role; the same test owner account as R-1.2 |
| Tier | Production or irreversible (user executes): it sends two more real emails to the real support inbox (K-2 (a)), and the bearer call needs a secret |
| When | After R-1.3 and R-1.4 passed, and only if Barak has opted in |
| Before-state | The queue is empty: 0 `pending` or `processing` outbox rows, and the R-1.2 row `sent`. Report budget: two more reports, three for the hour in all, under the limit of 5 |
| Exact action | Barak: just after a scheduled run (about 30 seconds past a five-minute mark), submit two reports with the EC-0 recipe and distinct non-personal messages; expect `201` twice. Then, at the same moment: Drain now on Jobs & queues, and from his own machine a `GET /api/cron/issue-reports` with the `CRON_SECRET` bearer. The secret is never pasted into chat or into this file. He reports the bearer call's status and counts only. DO and the main session never hold the secret |
| How to undo | **None.** These are two real emails |
| Probe | **Pass:** across the run records (the Drain now dialog and the bearer call's run row), `sent` totals **2**, not 4. DO reads both new rows `sent` with `attempts 1`, and exactly 2 new `BOS_ISSUE_REPORT_EMAILED` audit rows. Barak sees exactly **two** new emails in the support inbox. **Fails** on any third or fourth email, on any row with `attempts` above 1, or on a `failed` / `idempotency_conflict` outcome. **Not probed:** if the scheduled run claimed both rows first, so that neither manual drain claimed one. In that case retry once, then rest on Jest D-1 and record it so |
| Evidence | *(to record: report times; the counts from each run record; row status and attempts; audit count; inbox count)* |
| Executed by | Barak (reports, Drain now, bearer call, inbox); DO (rows, audit, run rows) |
| Date | — |

### R-2. Sign-off (replaces §19 S-2 to S-7)

| # | Check | Passes when |
|---|---|---|
| S-2 | The cron route on the Staging deployment | Unauthenticated: **401** (R-1.1). The bearer half (200 with counts) is optional, Barak only, while the queue is empty. Scheduled runs returning 200 (R-0) already show the route works with the real secret |
| S-3 | The live configuration check | Every scheduled run since 1.3d went READY shows `configured 1`, `notConfigured 0` (R-0, re-read at R-1.1) |
| S-4 | One report end to end | R-1.2 passes in full: one report, one email in the support inbox, subject the reference and hint only, environment row Staging, Reply-To the reporter, the §14.3 body rows and no link, and the outbox row tied to the report |
| S-5 | Two concurrent drains send once | R-1.6, or "Jest D-1 only" if Barak declines |
| S-6 | A refused or unreadable address sends nothing and spends no attempt | "Jest only (D-5, C-2, C-4, M01 to M03); the instrument shown live" (R-1.5). Not run live, and the reasons are recorded there |
| S-7 | Logs | R-1.4, with its positive control at 1 |
| S-8 | The flag is on for the Staging role only (slice 1.3 row; Q8; SA SR-3) | Barak confirms in the Vercel dashboard, by names and targets only: `BUSINESS_OS_ISSUE_REPORTING_ENABLED` has **no** entry on Preview or Development, and no separate Production deployment serves it. R-0 proves it present on the production target but cannot prove it absent elsewhere, because the listing was cut short |

**Precondition:** S-8 passes.

**M1-for-1.3 done when all five hold, read from the records above:**
1. One test report is submitted on Staging (R-1.2, `201`, 1 `issue_reports` row).
2. The support inbox receives it **exactly once** (R-1.2 (6), still one at R-1.3).
3. Jobs & queues shows it **Sent** (R-1.2 (5); outbox row `sent`, `attempts 1`).
4. The **`BOS_ISSUE_REPORT_EMAILED` audit event** is present, exactly one (R-1.2 (3)).
5. **A duplicate drain sends nothing** (R-1.3).

This covers 1.3's half of the requirement's "M1 done when": the support mailbox receives the report once. The acknowledgement in the user's language (1.4) and the sixth-report refusal from the form (1.5) are signed off in their own slices.

**End state.** The flag and the allow-list stay as they are on the production target. The test row stays `sent`. Nothing is undone after the window.

### R-3. Carried items

- **K-2:** decided (a) by Barak on 2026-12-02. Test reports go to the support inbox in the setting, and the email's environment row marks them as Staging. No test mailbox is used and the setting is not changed.
- **K-3 (changing the setting), and what the admin copy means.** The Drain now dialog says reports go to "the support email address in system settings". When no address is saved there, or the saved value fails the setting's own check, that is the **platform's default support inbox**, the same one the other eight uses fall back to. A saved value that the setting accepts but the problem-report check refuses (for example a reserved test domain) does **not** fall back: reports wait with `..._invalid` (SA SR-6 (a)). When the setting **cannot be read**, nothing is sent and the reports wait. On Staging today a saved address is in use (R-0), so the default is not involved. Change `support_email` only while this queue has no row between attempts. A row that ends `failed` with `idempotency_conflict` is recovered by restoring the previous value and Retrying, or by Retrying after the provider's key window. A Retry after the window sends a fresh copy, which is a **second email** if the first attempt was delivered (SA SR-6 (b)). If the dialog should spell out the default case, that is a copy change for Dev (QA 1.3d edge case 1), not an environment step.
- **RC-2, what is confirmed (SA SR-6 (c)).** Crons run only on the production target. So today the **Staging-role database is the only database whose deployment runs this cron**, and R-0 confirms the settings table and a non-empty `support_email` row there. The production-role database is the open half. Its table presence was **not read**: DO's read-only query was refused by the session's permission check on 2026-12-02. The main session can read it as a boolean, by role. If the table is absent, creating it belongs to the production release plan, not to this window.
- **RC-2, production timing:** the production-role database may not have the settings table or the `support_email` row yet. Whether they are created before the release that carries 1.3d reaches it, or the resolver's error line on every run is accepted until then, is Barak's call. It is not planned here.
- **Report budget:** one report (R-1.2), or three with S-5, inside the limit of 5 per hour for one account.

### R-4. Execution record (2026-12-04)

Run on the Staging role in one sitting. Counts, yes / no answers and times only (SA SR-6 rule for Evidence).

| Step | Result | Evidence |
|---|---|---|
| R-0 follow-up | ✅ | The 2026-12-02 13:39 UTC change to the recipient allow-list variable was made by Barak, deliberately; he confirmed the list is as intended for the current testing phase. Not changed during this run |
| R-1.1 | ✅ Pass | About 14:0x UTC. `/api/version`: role `staging`, commit `e28b477`, a newer merge that contains 1.3d (`3fdf09a`), checked by ancestry. Unauthenticated cron call: **401**. Outbox 0, reports 0, audit rows for the two email events 0. Latest scheduled run (14:00 UTC): `configured 1`, `notConfigured 0` |
| R-1.2 | ✅ Pass | Report submitted 14:08 UTC, status **201**. The scheduled run at 14:10 UTC acted before Drain now (allowed, EC-0 / D-4): `configured 1`, `claimed 1`, `sent 1`, `notConfigured 0`, `failed 0`. Outbox row `sent`, `attempts 1`, provider reference present. `issue_reports` 1; outbox-to-report join count 1. Audit: `BOS_ISSUE_REPORT_EMAILED` 1, `_EMAIL_FAILED` 0. Log: "Issue report support email sent" 1. Jobs & queues ("Problem report emails"): row Sent. Barak: exactly one email in the support inbox — yes; subject reference and `(bug)` only — yes; environment Staging — yes; Reply-To the test owner account — yes; §14.3 body rows present — yes; no link — yes |
| R-1.3 | ✅ Pass | Scheduled runs at 14:15, 14:20, 14:25 and 14:30 UTC: `claimed 0`, `sent 0` each. Row still `sent`, `attempts 1`; `BOS_ISSUE_REPORT_EMAILED` still 1; still one email (Barak) |
| R-1.4 | ✅ Pass | Production-target runtime logs from 14:00 UTC: the message marker 0 lines (14:05–14:15 window), the page marker 0 lines; positive control ("Issue report support email sent") **1**. Barak: no address seen in any log line |
| R-1.5 | — | Not run live, as decided: "Jest only (D-5, C-2, C-4, M01 to M03); the instrument shown live" |
| R-1.6 | — | Not run live; Barak did not opt in. S-5 recorded as "Jest D-1 only" |
| S-8 | ✅ | Barak: `BUSINESS_OS_ISSUE_REPORTING_ENABLED` is set for Production only, not Preview or Development |

**M1-for-1.3 done: ✅ (2026-12-04).** One report submitted, the support inbox received it exactly once, Jobs & queues shows it Sent, one `BOS_ISSUE_REPORT_EMAILED` audit event, and later drains sent nothing. Slice 1.3 (1.3a to 1.3d) is signed off on Staging.

### SA Review — Staging re-plan (after 1.3d)

**Reviewed by SA — 2026-12-02**, against `origin/main` `3fdf09a` (the deployed commit), the 1.3 workplan's §19, EC-0 and *SA Review — Environment Changes (1.3c)*, this workplan's RC-2, RC-6, RC-7, K-1 to K-3 and the A′ ruling, the requirement §8 slice 1.3 row and "M1 done when", and `env-change-protocol`.
**Status:** ✅ Approved with changes (SR-1 to SR-6 below). The plan is sound: no configuration changes, every write is Barak's, and the K-2 (a) decision is stated by role. The changes tighten three probes and two sign-off rows. DO or the main session makes them in the text before R-1.1. No second SA review is needed unless a probe fails or a stop condition in R-1.1 fires.

#### Claims checked in the code

| Claim | Verdict |
|---|---|
| The recipient guard is on for the Staging role because the list variable is present on the production target | ✅ `isRecipientGuardOn()`: on everywhere off production, and on production only when the variable is present |
| A not-ready configuration is visible with an empty queue | ✅ The drain sets `notConfigured 1` only when a row is due, but logs the `code` at info on every run when nothing waits, and sets `configured 1` only when ready. So R-0's `configured 1` on 18 runs, with 0 resolver warn or error lines, does mean "ready", and the R-1.1 stop on `configured 0` can fire |
| The unauthenticated cron call answers 401 | ✅ The route refuses before the drain runs. Scheduled runs returning 200 show the secret is set, so a 401 is not the fail-closed "no secret" case |
| The email's environment row reads Staging on the production target | ✅ The environment is the build's deployment role (the version-stamp classifier): a build of `main` is `staging` under either Vercel target. So R-1.2 (6) can fail, for example if the classifier sees the deployment as `production` |
| Cancel on Jobs & queues stops a `pending` row | ✅ `pending`, `failed` and an unclaimed `processing` row can be cancelled. In practice Drain now sends within seconds, so R-1.2 has no real undo once Drain now is pressed; the plan says so ("cannot be unsent") |

#### Rulings on the points asked

| # | Point | Ruling |
|---|---|---|
| 1 | Owner, probe that can fail, expected result and undo for every step | ✅ for R-1.1 to R-1.4: each names who acts, a pass and a fail, and the undo (or why there is none). R-1.2 is correctly user-executes: one real email to the real inbox cannot be undone. **R-1.5 is a recorded decision, not a step**, which is right. **R-1.6 is not in the template**: if Barak opts in, it is written as a template block first (SR-5). **The R-1.1 gate is nearly sufficient.** It misses two things: proof of what the domain is serving, and the other before-state counts R-1.2 relies on (SR-1) |
| 2 | S-6 not run live | **Accepted.** Both live refusals need a change to shared state on the production target or the shared database, for one reading the Jest suite already proves both ways (D-5, C-2, C-4, mutants M01 to M03 killed). The remove-and-restore of a sensitive list that cannot be read back is exactly what the 1.3c review ruled out. The Preview route is rightly not planned. One correction (SR-4): the "live boundary" shows that the `configured` count can change on this database. That was recorded by the **old** code's `..._unset` path, so it is evidence about the instrument, not about the new refusal paths. Record S-6 as "Jest only; the instrument shown live". This matches the 1.3c Branch B precedent |
| 3 | S-5 (two concurrent drains) | **Optional, Barak's call; Jest D-1 is sufficient for sign-off.** The requirement asks for "two concurrent drains send once (tested)", and D-1 tests it against a fake that models `SKIP LOCKED`. The live run is the only exercise of the real claim function under real concurrency, so SA **recommends** it if Barak accepts two more test emails in the support inbox. Either outcome is recorded as R-1.6 says |
| 4 | Does the sign-off cover "M1-for-1.3 done"? | **Nearly.** The five conditions match 1.3's half of "M1 done when" (the support mailbox receives the report once). The 1.4 acknowledgement and the 1.5 sixth-report refusal are rightly left to their own slices, and the console request stands in for the 1.5 form. Two acceptance criteria from the slice 1.3 row are not covered live. First, the email **contents** (§14.3 body rows): the old S-4 checked them and R-1.2 dropped them. Second, the **flag on Staging only**: R-0 reads the flag on the production target, but because the listing was cut short it cannot prove the flag is absent on Preview and Development. See SR-2 and SR-3. The store-first criterion also needs the outbox row tied to the report, not only counted (SR-2) |
| 5 | K-3 wording and the RC-2 line | **K-3: matches RC-6, with two fixes (SR-6).** (a) "the saved one is not a single valid address" → default is not quite true. A saved value that the setting's own check accepts but the reader's shape check refuses, such as a reserved `.invalid` domain, makes reports **wait** (`..._invalid`). It does not fall back to the default (SA code review comment 2). (b) "Retrying after the provider's key window" sends a fresh copy, which is a **second email** if the first attempt was delivered; say so, as RC-6 did. **RC-2: acceptable as a carried item, but it must say what was confirmed (SR-6 (c)).** Crons run only on the production target, so today the only database whose deployment runs this cron is the Staging-role database, and R-0 confirms the table and row there. The production-role database is the open half, and that half is Barak's timing call. DO may read the table's presence there (read-only, a boolean) and record it by role. If the table is absent, creating it belongs to the production release plan, not to this window |
| 6 | Public-repo hygiene | ✅ No address, domain, list entry, key, project ref, deployment ID or account ID in the added text. Environments are named by role, and the commit hashes are build identifiers (ruled at the 1.3d code review). Variable **names** are already in the repository. The "sensitive type, cannot be read back" remark describes a protection, not a weakness. Keep it that way when the Evidence rows are filled in: counts, yes / no answers and times only, never the reference number together with account details |

#### Required changes (in the text, before R-1.1)

1. **SR-1 — R-1.1 gate.** (a) Add: the main session (or Barak) calls `GET /api/version` on the Staging-role domain. Pass: it reports the role `staging` and `3fdf09a` or a newer merge that contains it. This checks the artifact the domain actually serves, not only the deployment record (`env-change-protocol` §3.4). It also checks, before a real email exists, the environment label that K-2 (a) relies on to mark test reports. (b) Add to DO's reads: `issue_reports` 0 rows, and 0 audit rows for the two events. R-1.2's "exactly 1" counts assume both, and the R-1.2 before-state already lists them. Either one above 0 is a stop. — Priority: Medium
2. **SR-2 — R-1.2 probe.** (a) Add a yes / no for each, from Barak, with no content: the body rows of §14.3 are present (reference matching the subject, account ID, account email row showing the test account, page, area, environment Staging, category, time, message), and there is no link. (b) DO reads that the one outbox row belongs to the one new report (a join count of 1, by id, no values). This covers the store-first criterion. — Priority: Medium
3. **SR-3 — R-2: add S-8 "The flag is on for the Staging role only"** (slice 1.3 row; Q8). Passes when Barak confirms in the dashboard, by names and targets only, that `BUSINESS_OS_ISSUE_REPORTING_ENABLED` has no entry on Preview or Development, and that no separate Production deployment serves it. Add it to the M1-for-1.3 list as a precondition. R-0 cannot prove absence because the listing was cut short. — Priority: Medium
4. **SR-4 — R-1.5 and S-6 wording.** Record S-6 as "Jest only (D-5, C-2, C-4, M01 to M03); the instrument shown live". State that the live `configured` change from 0 to 1 came from the old code's `..._unset` path, so it proves the count can change, not that the new refusal paths work. Optionally add: if any later run shows `configured 0`, its `code` on the info line is the live refusal evidence, and R-1.1's stop condition already catches it. — Priority: Low
5. **SR-5 — R-1.4 positive control, and R-1.6 template.** (a) R-1.4's two 0 counts can only fail if the same query can see the window. In the same query and window, also count a line known to be there, such as "Issue report support email sent" (expect 1) or the submit route's line. A 0 next to a 0 control is "not probed", not a pass, because a cut-short or empty log result cannot prove absence. Run R-1.4 promptly, inside the log retention window. (b) If Barak opts in to R-1.6, write it as a template block before it runs. It needs owner(s), before-state (queue empty, R-1.3 passed), the reports' timing, the bearer call by Barak only, the pass (two emails, not four, each row `attempts 1`), "not probed" on a scheduled-run claim, and the undo: none, two real emails. — Priority: Medium
6. **SR-6 — R-3 wording.** (a) In K-3, replace "or the saved one is not a single valid address" with: "or the saved value fails the setting's own check. A saved value the setting accepts but the problem-report check refuses (for example a reserved test domain) makes reports wait with `..._invalid`". (b) After "Retrying after the provider's key window", add: "which sends a fresh copy, a second email if the first attempt was delivered". (c) In RC-2, state that the Staging-role database is today the only database whose deployment runs this cron and is confirmed (R-0). Record the production-role database's table presence by role if DO reads it. — Priority: Low

#### For Barak to decide

- **S-5 live (R-1.6):** run it, at the cost of two more test emails in the support inbox, or record "Jest D-1 only". SA recommends running it, but either is acceptable.
- **RC-2 production timing** (unchanged): create the settings table and row on the production-role database before the release that carries 1.3d, or accept the resolver's error line on every run there until then.
- **The 2026-12-02 13:39 UTC change to the list variable** (R-0) was made outside this plan. Confirm who made it, and record it under `env-change-protocol`: what changed, and the entry count before and after, in the untracked private docs if it was a standalone change. The live `configured 1` shows the result works. It does not record the change.
- **Hold-still reach:** the settings row lives on a database that other roles and sessions also use. Tell anyone else with admin access not to edit the support email setting until the last test row is `sent`.

**Cleared to run: Yes**, once SR-1 to SR-3 and SR-5 (a) are in the text. SR-4 and SR-6 are wording and may follow. R-1.1 to R-1.4 are cleared for Barak and DO to execute in order. R-1.6 is cleared only once it is written per SR-5 (b) and Barak opts in. Step 6 of the 1.3 plan (the production support address) stays uncleared.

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
| 2026-12-02 | Staging re-plan (DO) | New section "Environment Changes — Staging re-plan (after 1.3d)", which replaces the 1.3 workplan's steps 3 to 5 and §19 S-2 to S-7. Before-state taken on `3fdf09a`. The flag is present. The allow-list variable is present on the production target, so the guard is on. The settings row is present and non-empty. 0 reports and 0 outbox rows. Crons run there, and every run since 1.3d went READY records `configured 1`. Steps R-1.1 to R-1.6. The negative probe is not run live (neither refusal is safe without changing shared config) and rests on Jest plus the live boundary. The sign-off ends at "M1-for-1.3 done". Awaits SA review |
| 2026-12-02 | SA review of the Staging re-plan | ✅ Approved with changes SR-1 to SR-6; cleared to run once SR-1 to SR-3 and SR-5 (a) are in the text. S-6 not run live is accepted as "Jest only; the instrument shown live". S-5 live is optional (Barak's call, SA recommends it), with Jest D-1 enough for sign-off. Required: `/api/version` and the report and audit zero counts in the R-1.1 gate; the §14.3 body rows and the outbox-to-report link in R-1.2; a new S-8 (flag on Staging only); a positive control in R-1.4; R-1.6 written as a template if run; corrected wording for K-3 and RC-2. For Barak: S-5 live, the RC-2 production timing, and recording the 13:39 UTC change to the list variable |
| 2026-12-02 | SA changes applied to the Staging re-plan (DO) | SR-1: the R-1.1 gate adds `/api/version` (role `staging`, `3fdf09a` or newer) and requires 0 reports and 0 audit rows for the two events. SR-2: R-1.2 adds Barak's yes / no on the §14.3 body rows and "no link", and the outbox-to-report join count. SR-3: new S-8 (flag on Staging only), a precondition of M1-for-1.3. SR-4: S-6 recorded as "Jest only; the instrument shown live", with the 0 → 1 change attributed to the old `..._unset` path. SR-5: R-1.4 gains a positive control; R-1.6 is written as a template block, optional and pending Barak's choice. SR-6: K-3 wording (the `..._invalid` wait, and the second email after the key window) and the RC-2 confirmed half. The production-role table presence was not read (DO's query was refused by the session's permission check). Status line updated |
| 2026-12-04 | Staging sign-off run | R-1.1 to R-1.4 passed on build `e28b477` (contains 1.3d); S-5 Jest D-1 only, S-6 Jest only, S-8 confirmed. One report sent exactly once. M1-for-1.3 done; slice 1.3 signed off on Staging. Execution record R-4 added. |

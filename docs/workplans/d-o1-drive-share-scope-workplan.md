# Workplan: D-O1, a Drive "Share With Named People" Request Must Never Become a Public Link

> **Last Updated**: 2026-12-06

**Developer:** Dev
**Requirement:** ClickUp D-O1 (approved scope quoted in section 1). It began as observation O-1 in [PROD-1b.3](/docs/workplans/prod-1b3-drive-share-guard-workplan.md), sections 15 and 16, and SA condition 4 there
**Branch:** `fix/d-o1-drive-share-scope`, created by the main session from `origin/main` at `efd55987`. Dev confirmed it with `git branch --show-current` before writing this plan
**Baseline read:** `efd55987`. Every file:line below is from that commit
**Date:** 2026-12-05
**Status:** QA: PASS WITH NOTES (2026-12-06, section 16). Build green, gate 0 new failures, ready for the user's diff review. The direct Vercel read for the merge gate is still owed before merge. SA code review: CODE APPROVED (2026-12-06). SA approved the plan with changes (section 15); B-1 to B-3 are folded into sections 4 and 10, and N-1 to N-5 are applied. Results in 10.3 and 10.4. Three low, non-blocking comments (CR-1 to CR-3). Not committed

## Overview

A `share_file` request with `permission_type: 'specific_users'` is meant to share a file with named people. Today it creates an "anyone with the link" permission and ignores the addresses. The cause is the generic runtime parameter guard. That value is not in the definition's enum, so the guard swaps in the declared default, `anyone`, before the Drive executor runs. The Drive definition's own text points the model at that value, so the bug is likelier to fire than its "legacy" label suggests.

The fix has two parts, both inside the Drive plugin. The definition stops supplying a default that the guard can swap in, and its text stops pointing at the bad value. The executor becomes the one place that decides the share type, and it fails closed. A request that names people goes through the person-share branch, where the PROD-1b.3 allow-list check already runs. It is never turned into a link share. The generic guard is not changed.

## Table of Contents

1. [Approved scope (verbatim)](#1-approved-scope-verbatim)
2. [The bug path, re-verified](#2-the-bug-path-re-verified)
3. [Fix options and recommendation](#3-fix-options-and-recommendation)
4. [Design](#4-design)
5. [Other callers](#5-other-callers)
6. [Decisions needed from SA](#6-decisions-needed-from-sa)
7. [Files to create / modify](#7-files-to-create--modify)
8. [CLAUDE.md compliance](#8-claudemd-compliance)
9. [Task list](#9-task-list)
10. [Test plan](#10-test-plan)
11. [Risks](#11-risks)
12. [Rollback](#12-rollback)
13. [Merge gate](#13-merge-gate)
14. [Named, out of scope](#14-named-out-of-scope)
15. [SA Review Notes](#15-sa-review-notes)
16. [QA Testing Report](#16-qa-testing-report)
17. [Commit Info](#17-commit-info)

---

## 1. Approved scope (verbatim)

From the ClickUp task. Barak wrote it, and SA confirmed it from the code on 2026-11-27:

> **Bug:** `permission_type: 'specific_users'` is not in the Drive plugin definition's enum. The param-constraint guard (`lib/server/param-constraint-guard.ts`, around lines 161-174, which runs in every `executeAction`) replaces it with the default `anyone` before `shareFile` runs. As a result:
> * the executor's legacy mapping (`google-drive-plugin-executor.ts`, around lines 857-866) never sees the value;
> * `email_addresses` is ignored;
> * an **"anyone with the link"** permission is created.
>
> A request to share with named people therefore makes the file public to anyone with the link.
>
> **Likelier than "legacy" suggests:** the definition's own `email_addresses` description says "(for specific_users permission type)", and its sample output shows `anyone_with_link`. Both steer the model toward the value that triggers the bug.
>
> **Not an email leak.** No address is sent and Google emails nobody, so this is outside A7. It widens access to files, which makes it a privacy bug.
>
> **Constraints (SA, PROD-1b.3 condition 4):**
> * Do **not** merge before PROD-1b.3 is deployed. The fix sends these shares through the person-share branch, which only PROD-1b.3 guards.
> * Its tests must include a refused-address case.

Brief additions: route person shares through the PROD-1b.3 check and do not weaken it. Fail closed: a request that names people, or carries `email_addresses`, must never become an `anyone` permission. Keep the plugin schema as the source of truth, with no plugin-specific code in the generic guard. If the guard's "out-of-enum becomes the default" behaviour is a fail-open pattern, name it as a separate finding without widening this slice.

---

## 2. The bug path, re-verified

The ticket's executor line numbers predate PROD-1b.3, which added about 30 lines above them. Current lines at `efd55987`:

| Step | Where | What happens to `{ permission_type: 'specific_users', email_addresses: [...] }` |
|---|---|---|
| 1 | `lib/server/base-plugin-executor.ts:36-43` (step 0) | `email_addresses` given as one string becomes a one-element array. Otherwise nothing changes |
| 2 | `base-plugin-executor.ts:51-59` (step 0b) | Calls `applyParamConstraintGuard` with the action's own `parameters` schema. It runs for every action that has a schema, with no flag |
| 3 | `lib/server/param-constraint-guard.ts:161-164` | `permission_type` has an enum, and the value is a string that is not in it |
| 4 | `param-constraint-guard.ts:166-173` | The schema declares `default: 'anyone'`, so the value is **replaced with `anyone`** and a `warn` is logged. If no default were declared, `:174-181` would leave the value unchanged and only warn |
| 5 | `lib/server/plugin-manager-v2.ts:851-898` (`validateParametersAgainstSchema`, called from `base-plugin-executor.ts:62`) | Checks only `required` and the JSON type. It never checks an enum, so it passes the rewritten value, and it would pass the original value too |
| 6 | `lib/plugins/definitions/google-drive-plugin-v2.json:1497-1507` | The enum is `anyone`, `user`, `group`, `domain`, with **`"default": "anyone"` at `:1505`** |
| 7 | `lib/server/google-drive-plugin-executor.ts:888` | `permissionType = parameters.permission_type \|\| 'anyone'` reads `anyone` |
| 8 | `google-drive-plugin-executor.ts:891-900` | The legacy map (`'specific_users': 'user'` at `:895`) is never reached with that value |
| 9 | `google-drive-plugin-executor.ts:911-913` | `email_addresses` is an array, but the person-share branch requires `user` or `group`, so it is skipped. The PROD-1b.3 check at `:925` never runs |
| 10 | `google-drive-plugin-executor.ts:1022-1031` | A single `POST …/permissions` with body `{type:'anyone', role}` creates **an "anyone with the link" permission**. The addresses are dropped |

**The definition text that steers a model to the bad value:**

| Where | Text |
|---|---|
| `google-drive-plugin-v2.json:1523` | `email_addresses` description: "Email addresses to share with (for specific_users permission type)" |
| `:1584` | `output_guidance.sample_output.permission_type`: `"anyone_with_link"`, a value that is not in the enum either |
| `:1506` | The `permission_type` description is correct ("user/group = specific people"), but it does not say that `email_addresses` needs `user` or `group` |

**Two more fail-open paths in the same function**, found during the re-read. Both are covered by the same fix:

| Input | Today | Why it matters |
|---|---|---|
| `email_addresses` given, `permission_type` absent | `:888` defaults to `anyone`, so a public link, with the addresses ignored | Same outcome as the ticket, with no out-of-enum value involved |
| `email_addresses` given, `permission_type: 'anyone'` or `'domain'` | A link share, with the addresses ignored. PROD-1b.3 test S-13 pins this as "unchanged" | A request that names people becomes a public link |
| Any out-of-enum value, such as `private` or `public` | The guard rewrites it to `anyone`, so a public link | "private" becoming public is the worst case of the same pattern |

Also observed, as a code defect on the same lines: `:898` uses `if (permissionTypeMap[permissionType])` on a plain object literal. An inherited key such as `constructor` would read a function. The rewrite uses an own-key lookup (4.2).

---

## 3. Fix options and recommendation

| # | Option | Generic guard | Effect | Verdict |
|---|---|---|---|---|
| **A** | **Definition:** drop `"default": "anyone"` from `permission_type` and fix the three texts in section 2. **Executor:** resolve the type in one place, failing closed (4.2) | Unchanged. With no default declared, its own existing rule passes an out-of-enum value through unchanged and logs a warning | `specific_users` reaches the legacy map and becomes `user`, so the PROD-1b.3 check runs. Every other value the executor does not know is refused instead of becoming public | **Recommended** |
| B | Add `specific_users` (and the other legacy names) to the enum, and keep the default | Unchanged | Fixes `specific_users` only. `private`, `public` or any new wrong value still becomes `anyone` before the executor sees it. It also tells the model that two names mean one thing | Rejected: still fails open for every other value |
| C | A plugin hook that runs before the guard and maps legacy values | Unchanged, but the base executor gains a new extension point | Works, but it is a new pattern (CLAUDE.md rule 7) for a problem the schema can solve | Rejected |
| D | Change the generic guard so it never defaults an enum | Changed for every plugin | Out of this slice. It is the separate finding F-1 (section 14) | Not in this slice |

**Why A is the root-cause fix.** Two layers decide the share type today: the definition's default, applied by the guard, and the executor's own `|| 'anyone'`. The first acts before the plugin's own legacy map can see the value. A removes the first, so the plugin schema stays the source of truth for valid values. It also leaves the plugin code as the only place that interprets them, and that code refuses anything it cannot place safely. Nothing Drive-specific enters the generic guard, the base executor or the V6 pipeline.

**Platform Design Principles, phase named.** The defect sits in the **plugin definition**, the LLM-facing schema, and in the **plugin executor**. No V6 phase (IntentContract, CapabilityBinderV2, IntentToIRConverter, ExecutionGraphCompiler) is involved or changed. No system prompt is touched.

**Who else reads the `default`:** checked, and none needs it.

| Reader | Effect of removing it |
|---|---|
| `lib/agentkit/v6/vocabulary/PluginVocabularyExtractor.ts:339`, `semantic-plan/IRFormalizer.ts:1316`, `intent/intent-system-prompt-v2.ts:1956` | The model no longer reads "(default: anyone)". The new `permission_type` description states the no-people case in words (4.1) |
| `lib/pilot/StepExecutor.ts:1386-1397` and `lib/pilot/shadow/StructuralRepairEngine.ts:1960-2040` | These fill defaults only for **required** parameters. `permission_type` is optional, so they never touch it |
| `lib/plugins/tester/schema-to-form.ts:71` (the `/test-plugins-v2` form) | The field is no longer pre-filled. An empty field sends no type, which the executor resolves as in 4.2 |

---

## 4. Design

### 4.1 Definition (`google-drive-plugin-v2.json`, `share_file` only)

| Line | Change |
|---|---|
| `:1505` | Remove `"default": "anyone"`. The enum is unchanged |
| `:1506` | Description (114 characters, rule first, B-1): "user or group = only the people in email_addresses; anyone = anyone with the link; domain = the whole organisation" |
| `:1523` | Description (107 characters): "Email addresses to share with. Requires permission_type user or group; never combine with anyone or domain." |
| `:1584` | `sample_output.permission_type`: `"anyone"`, a value that is in the enum. `shared_with` stays as it is |

**Length limit (SA B-1).** `PluginVocabularyExtractor.ts:326-329` cuts any parameter description over 120 characters to 117 plus `...`, and that vocabulary feeds the IntentContract prompt. Both descriptions above fit, so the model reads them whole. The earlier 287-character draft would have lost both instructions that replace "(default: anyone)". The extractor is not changed (a V6 change, out of this slice). T-15 pins both lengths at 120 or fewer.

No other action and no other field changes. `optional_params` (`:1472-1477`) also drifts from the schema (PROD-1b.3 O-3), but only the plugin tester route reads it, not the model. It is named in section 14 and left alone.

### 4.2 Executor (`shareFile`, replacing the type resolution at `:885-900`)

One resolution step, before `role`, before any request, and before the PROD-1b.3 check:

1. `carriesAddresses` = `email_addresses` is an array (the base executor has already turned a string into an array). An empty array counts as carrying it (D-4).
2. Read `permission_type` as `unknown`. If it is a string, map it through the legacy table using an own-key lookup (`Object.prototype.hasOwnProperty.call`). The table is unchanged: the three `anyone_*` names become `anyone`, and `specific_users` becomes `user`.
3. If it is **absent, meaning exactly `undefined` or `''`** (SA N-1): use **`user` when `carriesAddresses`** (D-2), otherwise `anyone`. A link share with no people keeps its documented behaviour (D-5). Every other value goes to step 4, a non-string included, so the executor stays closed even if validation upstream changes.
4. If the result is not one of `anyone`, `user`, `group` or `domain` (a `const` tuple with a type guard, SA N-2): **throw** "share_file needs permission_type anyone, user, group or domain; the value given is not one of them." (D-3). The value itself is never echoed, because a model can put anything in that field, an address included.
5. If the result is `anyone` or `domain` and `carriesAddresses`: **throw** "share_file was given email_addresses with a link-type permission. Use permission_type user or group to share with named people, or remove email_addresses for a link share." (D-1).

After this step, the existing code runs unchanged. A `user` or `group` share with a non-empty list reaches the **PROD-1b.3 check at `:925` unchanged**, with its refusal result, its counts-only `warn` and its address-free error path. The `anyone` and `domain` call at `:1022-1031` can now be reached only with no `email_addresses`.

**Thrown-message rules**, so the error mapping stays predictable (SA B-3). Every pattern a mapper on this path tests, and each message is checked against all of them **in any letter case**:

| Mapper | Patterns |
|---|---|
| Google (`google-base-plugin-executor.ts:28-94`, case-sensitive `includes`) | `401`, `unauthorized`, `quota`, `quotaExceeded`, `429`, `rateLimitExceeded`, `403`, `forbidden` (and, inside that branch, `SERVICE_DISABLED`, "has not been used in project", "it is disabled"), `404`, `notFound`, `400`, `invalid` |
| Drive override (`google-drive-plugin-executor.ts:1483-1494`, case-sensitive) | `too large`, `export`, `unsupported` |
| Base (`base-plugin-executor.ts:319-387`) | `\bunauthorized\b` with any case; a status from `httpStatusOf` (`:419-431`): an explicit numeric `status` field, or `NNN` straight after `API error:` or `failed:` (any case) |

Neither message holds an address, a digit, any of those words in any case, or either frame, and neither starts with "Unsupported" (the first draft did, and passed only because `includes` is case-sensitive). So no mapper reclassifies it: the result message is the base default, `google-drive share_file failed: <the thrown sentence>`, and the base executor's 401 refresh-and-retry does not run. T-6 and T-9 assert the thrown sentence appears **word for word** in the result message, which proves no mapper touched it. Both are thrown before any `fetch`, as `file_id is required` already is at `:883`. No new log line: the base executor already logs the thrown error, and the text is address-free.

**What is not touched:** the PROD-1b.3 check, its refusal shape and constant, the person-share loop and its error path, the metadata read, `role`, and `revoke_access`.

**G-7 source guard** (`lib/__tests__/envConfigHardening.guard.test.ts:265-271`): no Drive permissions path and no recipient-check call is added or removed. So the Drive executor's pin stays at **dispatch 3, checks 1**, and its reason text stays accurate. No change to that file. Dev runs the suite to confirm.

### 4.3 Behaviour table, after the fix

| `permission_type` sent | `email_addresses` | Guard on (list set, some listed) | Production, list unset |
|---|---|---|---|
| `specific_users` | listed only | **user shares**, one per address | user shares |
| `specific_users` | any unlisted | **refused whole, zero calls** (PROD-1b.3) | user shares (Google emails them; R-1) |
| absent | non-empty | as `user`: checked, as above | user shares |
| absent | `[]` | as `user`: no permission, metadata read only (PROD-1b.3 S-10 path) | same |
| absent | absent | `anyone` link (unchanged) | unchanged |
| `anyone` / `domain` | present (empty or not) | **thrown, zero calls** | thrown, zero calls |
| `anyone`, or a legacy `anyone_*` name | absent | `anyone` link (unchanged) | unchanged |
| `user` / `group` | as today | unchanged (PROD-1b.3) | unchanged |
| unknown (`private`, `public`, …) | any | **thrown, zero calls** (was a public link) | thrown, zero calls |

---

## 5. Other callers

`git grep` for `share_file`, `shareFile`, `specific_users` and `anyone_with_link` over the repo, excluding `docs/`:

| Hit | Effect |
|---|---|
| `google-drive-plugin-executor.ts:90` | The executor's own switch. The only code path into `shareFile` |
| `tests/plugins/unit-tests/google-drive.test.ts:241-268` (smoke: `anyone`, no addresses) | Unchanged and still passes |
| `google-drive.test.ts` PROD-1b.3 S-13 (`anyone` with an unlisted address, expects a link share) and S-16 (`specific_users`, pins today's behaviour) | **Changed on purpose** (10.2). S-16's own comment expects this: "after an O-1 fix the share is then refused with zero calls" |
| `tests/plugins/integration-tests/google-drive.integration.test.ts:226` | `anyone`, no addresses. Unchanged. Not run (it needs live credentials) |
| `lib/agentkit/v6/semantic-plan/prompts/formalization-system.md:493-498` | An example `share_file` step with `permission_type: "anyone"` and no addresses. Unchanged behaviour. Its `:395` `anyone_with_link` belongs to an `upload_destination` example, not to `share_file` |
| `lib/pilot/shadow/HardcodeDetector.ts:68,98` | Lists `anyone_with_link` and `permission_type` as workflow constants. Not a caller |
| `scripts/test-dsl-execution-simulator/stub-data-generator.ts:227` | The simulator stubs `permission_type` as `anyone_with_link`, which the legacy map still turns into `anyone`. Not a runtime caller |
| `scripts/test-v4-invoice-workflow.ts:141-148`, `scripts/enhance-google-drive-metadata.js:118` | One-off scripts, not deployed |
| `lib/plugins/pluginRegistry.ts:245` | Deprecated V1 registry (CLAUDE.md "Deprecated"). Its enum includes `private` and `public`. Not used by V2 and not touched |

No first-party application code calls `share_file`. It is reached only through agent workflows and the `/test-plugins-v2` harness. Stored agents may still carry `specific_users` in their saved steps. They are what this fix changes (R-1, F-2).

---

## 6. Decisions needed from SA

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D-0 | Root fix | **A** (definition default removed, executor fails closed), B, C, D (section 3) | **A** |
| D-1 | `anyone` or `domain` with `email_addresses` present | **A: throw, zero calls.** B: treat it as `user`. C: today's link share | **A.** An explicit link type alongside named people is a contradiction, and the brief rules out the public outcome. B would override an explicit instruction. A thrown error is the existing pattern for a malformed request (`file_id is required`), not the success-shaped refusal PROD-1b.3 uses for environment policy |
| D-2 | Type absent, `email_addresses` present | **A: resolve to `user`, so the PROD-1b.3 check runs.** B: throw | **A.** The intent, "these people", is clear, and the check still applies. B is the stricter fallback if SA prefers no inference. A group address shared as `user` may be refused by Google. That outcome is a visible error, not a public link (R-4) |
| D-3 | A type the executor does not know, after the legacy map | **A: throw, zero calls.** B: `anyone` (today, via the guard) | **A.** Today `private` becomes public. Refusing is the fail-closed reading |
| D-4 | An empty `email_addresses` array | **A: it counts as carrying the field.** With no type it resolves to `user` (nothing is created); with `anyone` or `domain` it throws. B: only a non-empty list counts | **A**, the brief's literal rule ("carries `email_addresses`"). B allows `anyone` with `[]`. That is less strict and would keep any workflow that always sends an empty list working. SA to choose: A may break such a workflow (R-3) |
| D-5 | Type absent and no `email_addresses` | **A: `anyone`, as today.** B: throw | **A.** No person is named, so a link share is the only reading. It is the action's documented purpose ("get a shareable link"), and refusing it would break workflows that never named a type |
| D-6 | Definition text | **The four edits in 4.1.** Also fix `optional_params` | **4.1 only.** `optional_params` is not read by the model (only the tester route reads it), so it is named (F-3), not widened |

---

## 7. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `lib/plugins/definitions/google-drive-plugin-v2.json` | modify | `share_file` only: remove the `permission_type` default, the two descriptions, and the sample output value (4.1) |
| `lib/server/google-drive-plugin-executor.ts` | modify | `shareFile` type resolution, `:885-900` (4.2), now one call to a module-level `resolveShareType` defined beside the existing PROD-1b.3 helper `shareFailureReason`. Nothing else in the file |
| `tests/plugins/unit-tests/google-drive.test.ts` | modify | A new nested describe inside the PROD-1b.3 suite, reusing its harness. S-13 and S-16 are updated (10.1, 10.2) |
| `docs/workplans/prod-1b3-drive-share-guard-workplan.md` | modify | O-1 row: "fixed by D-O1", with a link. One Change History row. The master doc records every stage |
| `docs/workplans/d-o1-drive-share-scope-workplan.md` | create | This plan |

No migration, no environment variable, no new route, no generic guard change, no G-7 pin change.

---

## 8. CLAUDE.md compliance

**`console.*` in the files to be touched**, counted at `efd55987`:

| File | `console.*` |
|---|---|
| `lib/server/google-drive-plugin-executor.ts` | 0 |
| `lib/plugins/definitions/google-drive-plugin-v2.json` | 0 (JSON) |
| `tests/plugins/unit-tests/google-drive.test.ts` | 0 |
| Read only, not touched: `lib/server/param-constraint-guard.ts`, `lib/__tests__/envConfigHardening.guard.test.ts` | 0, 0 |

Nothing to flag or convert. The executor's printf-style Pino calls (PROD-1b.3 O-7, including the `anyone`/`domain` error line at `:1035`) are outside the lines this slice touches, so they stay as they are.

**Logging:** no new log line. Both new refusals are thrown before any request, and their text holds no address and no parameter value. The generic guard's existing `warn` for a passed-through enum logs the offending `permission_type` value, as its default branch already does today. Every value in section 2 is a plain word. A model that put an address in that field would see it logged by the generic guard, which is unchanged here and is recorded under F-1.

**Other rules:** no new `any` (the executor's existing `parameters: any` signature is untouched, and the new code narrows with `typeof` and `Array.isArray`). No model names, no DB access and no Supabase calls. Skills checked: `tenant-isolation-guard` (not engaged: the call uses the connected account's own token, and no write is added), `business-os-schema-check` (no DB claim), `business-os-entitlements` (no import), `new-plugin` (no new action), `v6-pipeline` (no V6 phase touched; section 3 names the phase).

**Public repo:** this plan holds no project refs, secrets, addresses, hostnames other than Google's public API host, or local paths. Test fixtures stay on reserved example domains, as in PROD-1b.3.

---

## 9. Task list

- [x] 0. Branch confirmed (`fix/d-o1-drive-share-scope`, at `efd55987`). PROD-1b.3 workplan read. Bug path re-verified (section 2). Workplan written.
- [x] 1. SA reviews this workplan and rules on D-0 to D-6. ✅ 2026-12-06, approved with changes (section 15). B-1 to B-3 folded into 4.1, 4.2, 10.1 and 10.3 before code.
- [x] 2. Definition edits (4.1). ✅ Default removed; both descriptions at most 120 characters (114 and 107); sample output `anyone`.
- [x] 3. Executor type resolution (4.2). ✅ A module-level `resolveShareType` (with `SHARE_TYPES`, `isShareType`, `LEGACY_SHARE_TYPES` and the two message constants), called once in `shareFile` where the old resolution was. Comments say why the schema has no default and why the messages hold no digit and no mapper word.
- [x] 4. Tests (10.1), the S-13 and S-16 updates (10.2), and the negative checks (10.3). ✅ T-1 to T-16 (T-16 included under N-3), S-13 replaced by a pointer comment, S-16 asserts the refusal. Six mutations, red recorded in 10.3, all files restored byte-exact (sha256).
- [x] 5. Ship drill step 1 (Dev part): the suites in 10.4, plus the filtered typecheck. ✅ Results in 10.4.
- [x] 6. Docs: the PROD-1b.3 O-1 row and its Change History row (section 7). This plan's Change History. ✅
- [x] 6a. SA code review. ✅ 2026-12-06, code approved (section 15, "Code review").
- [x] 7. QA: `npm run build` and `test:gate` diffed against `efd55987`. ✅ 2026-12-06, PASS WITH NOTES (section 16).

---

## 10. Test plan

All cases run through `executor.executeAction`, so the real definition, the real base-executor steps and the real generic guard run, with mocked `fetch` (`tests/plugins/common/mock-fetch.ts`). No network (`tests/jest-no-network.ts`). They sit inside the existing `PROD-1b.3 share guard` describe, so they reuse its allow-list environment (the guard is on under Jest; the list is one fixture domain), its listed and unlisted fixtures, its URL constants, its logger recorder and `expectNothingPersonalLogged`.

### 10.1 New cases: describe "D-O1 share type"

| # | Case | Expectation |
|---|---|---|
| T-1 | `specific_users`, two listed addresses (**happy path**) | Two `POST`s to the permissions URL, bodies exactly `{"type":"user","role":"reader","emailAddress":…}` in order, then the metadata `GET`. No request body contains `"anyone"`. `permission_ids` holds both ids. `expectNothingPersonalLogged` (SA N-4) |
| T-2 | `specific_users`, one listed and one unlisted (**the SA refused-address case**) | **Zero fetch calls.** `allowlist_suppressed: true`, `status: 'not_shared'`. One `SHARE_REFUSED_MESSAGE` warn with `permissionType: 'user'`, `recipientCount: 2`, `refusedCount: 1`. `expectNothingPersonalLogged` |
| T-3 | Type absent, one listed address | One `POST` with `type: 'user'`, then the `GET`. Never an `anyone` body. `expectNothingPersonalLogged` (SA N-4) |
| T-4 | Type absent, one unlisted address | Zero calls, refused as in T-2 (`permissionType: 'user'`) |
| T-5 | Type absent, `email_addresses: []` | Only the metadata `GET`; `permission_ids: []`. No permission is created, and no `anyone` body |
| T-6 | `anyone`, one listed address (replaces S-13) | Error result, **zero calls**. The result message contains the link-with-addresses sentence **word for word** (SA B-3: no mapper reclassified it), and holds no address. Nothing personal logged |
| T-7 | `domain`, one listed address | Error result, zero calls. `expectNothingPersonalLogged` (SA N-4) |
| T-8 | `anyone`, `email_addresses: []` | Error result, zero calls (D-4 A; flips if SA picks D-4 B) |
| T-9 | `private`, no addresses | Error result, zero calls (was a public link). The result message contains the unknown-type sentence **word for word** (SA B-3), and does not echo `private` |
| T-10 | `anyone`, no addresses (**the plain link share still works**) | One `POST`, body exactly `{"type":"anyone","role":"reader"}`, then the `GET`; `permission_id` returned |
| T-11 | Type absent, no addresses | As T-10 (D-5) |
| T-12 | `anyone_with_link`, no addresses | As T-10: the legacy map still works now that the guard passes the value through |
| T-13 | Production with the list unset, `specific_users`, one listed and one unlisted | Two `user` `POST`s with exact bodies, then the `GET`. No refusal warn (the generic guard's passthrough warn for the out-of-enum legacy name is expected, R-6, so "no warn at all" would be wrong). This pins the intended production change (R-1): named people, not a link |
| T-14 | `constructor` as the type, no addresses | Error result, zero calls (own-key lookup) |
| T-15 | Definition pin (reads the JSON, as the suite already does for `common_errors`) | `share_file.parameters.properties.permission_type` has no `default`. Its enum is exactly `anyone`, `user`, `group`, `domain` (SA N-5, so the fix cannot drift into option B). Neither description contains `specific_users`, and **both are at most 120 characters** (SA B-1). `sample_output.permission_type` is in the enum. This stops someone re-adding the default unnoticed |
| T-16 | An address-shaped `permission_type`, no addresses (SA N-3, optional, included) | Error result, zero calls, and the result message does not contain the address. `expectNothingPersonalLogged` is deliberately **not** asserted: the generic guard's passthrough warn logs `offendingValue`, as its default branch does today (F-1). The test says so in a comment |

### 10.2 Existing cases changed on purpose

| Case | Before | After |
|---|---|---|
| S-13 | `anyone` with an unlisted address: a link share | Replaced by T-6 (zero calls, error). Its name says what it checks |
| S-16 | `specific_users` with an unlisted address: no request carries the address | Its assertions stay (still true, and stronger), plus zero fetch calls and `allowlist_suppressed: true`. Its title loses "(O-1 pinned, not fixed)" |

Every other PROD-1b.3 case (S-1 to S-12, S-14, S-15, E-1 to E-7, E-5b) and the smoke case must pass unchanged.

### 10.3 Negative checks (type-valid, each restored byte-exact, red recorded per test)

| # | Mutation | Expected red |
|---|---|---|
| a | **The probe:** put `"default": "anyone"` back in the definition | T-15. T-1 and T-2 too: the guard rewrites the type, and the executor now throws on `anyone` with addresses, so it fails closed even here |
| b | Remove the "link type with addresses" throw | T-6, T-7, T-8 (a link share is created) |
| c | Resolve an absent type to `anyone` even when `email_addresses` is present | T-3, T-4, T-5 |
| d | Replace the unknown-type throw with today's fallback, `anyone` | T-9, T-14 (a link share is created) |
| e | Drop `specific_users` from the legacy map | T-1, T-2, T-13 (it becomes an unknown type and is thrown) |
| f | Implement step 4's valid-type check as a plain-object truthiness lookup (SA B-2. The earlier mutation, "legacy map back to truthiness", could not go red: step 4 throws on the `Object` function anyway) | T-14: `constructor` passes the check and a `{"type":"constructor"}` POST is made |

**Results, 2026-12-06 (Dev).** Each mutation was made with Edit, the whole Drive file run (90 tests), and the file restored. After all six, `sha256sum -c` against hashes taken before the first mutation showed all three touched files byte-exact. Every test not listed stayed green in every run.

| # | Exact mutation | Red (every other test green) | vs expected |
|---|---|---|---|
| a | `"default": "anyone",` re-added above the `permission_type` description | 8: S-16, T-1, T-2, T-9, T-13, T-14, T-15, T-16 | Wider than planned, all for the same reason: the guard rewrites every out-of-enum value to `anyone`. `specific_users` with addresses then throws (S-16, T-1, T-2, T-13: fails closed), and `private`, `constructor` or an address with no addresses becomes a link share (T-9, T-14, T-16: the original bug) |
| b | The `anyone`/`domain` with addresses `if … throw` removed | 3: T-6, T-7, T-8 | As planned |
| c | `return carriesAddresses ? 'user' : 'anyone'` became `return 'anyone'` | 3: T-3, T-4, T-5 | As planned |
| d | The unknown-type `throw` became `return 'anyone'` | 3: T-9, T-14, T-16 | As planned, plus T-16 (added under N-3) |
| e | `specific_users: 'user'` removed from `LEGACY_SHARE_TYPES` | 4: S-16, T-1, T-2, T-13 | As planned, plus S-16, which now asserts the refusal |
| f | `isShareType` reimplemented as `Boolean(SHARE_TYPE_LOOKUP[value])` over a plain `{ anyone: true, … }` object | 1: T-14 (a success result: the `constructor` POST was made) | As planned (B-2) |

### 10.4 Suites to run once dependencies are linked

- `npx jest tests/plugins/unit-tests/google-drive.test.ts` (all, including PROD-1b.3)
- `npx jest lib/server/__tests__/param-constraint-guard.test.ts` (unchanged, a regression check on the generic guard)
- `npx jest lib/__tests__/envConfigHardening.guard.test.ts` (the G-7 Drive pin stays 3 / 1)
- `npx jest lib/agentkit/v6/capability-binding/__tests__/CapabilityBinderV2.wp57.test.ts lib/plugins/tester/schema-to-form.test.ts` (both read the Drive definition)
- `npx jest lib/email/__tests__ lib/server/__tests__`
- The typecheck filtered to the touched files. QA: `npm run build` and `test:gate` diffed against `efd55987`

**Results, 2026-12-06 (Dev).**

| Run | Result |
|---|---|
| `tests/plugins/unit-tests/google-drive.test.ts` | **90 / 90** (75 before: 16 added, S-13 removed). Every PROD-1b.3 S and E case and the smoke case green |
| The four targeted suites above, with the Drive file (`param-constraint-guard`, `envConfigHardening.guard` with the G-7 Drive pin at 3 / 1, `CapabilityBinderV2.wp57`, `schema-to-form`) | 5 suites, **305 / 305** |
| `lib/email/__tests__` + `lib/server/__tests__` | 34 suites, **444 / 444** |
| Extra, because they read every plugin definition: `tests/plugins/plugin-definitions`, `plugin-registry-integrity`, `CapabilityBinderV2.coverage`, `ExtractionCoverage`, `IntentToIRConverter.coverage` | 5 suites, **139 / 139** |
| `npx tsc --noEmit -p tsconfig.json` (8 GB heap) | Completed, exit 2, 1,833 pre-existing diagnostics repo-wide, semantic codes among them (TS2339, TS2322, TS7006 …), so the semantic pass ran. No heap, OOM or V8 trace. **0 diagnostics** in `google-drive-plugin-executor.ts` and `google-drive.test.ts` (and none under `tests/plugins/`) |
| `npx eslint` on the two touched `.ts` files | Nothing on the changed lines. The file carries 3 pre-existing `prefer-const` errors and `no-explicit-any` warnings elsewhere, left alone |
| `git diff --check` | Clean. Line endings unchanged: LF in the index, CRLF in the worktree under autocrlf |

---

## 11. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | **A production behaviour change.** A stored agent that sends `specific_users`, or addresses with no type, now shares with those people, and Google emails them (with the list unset, the PROD-1b.3 check allows). Before, it silently made a public link | This is the outcome the request asked for, and it narrows access. On any environment where the list is set, the PROD-1b.3 check refuses unlisted people (T-2, T-4). This is why the merge gate (section 13) exists. TL tells the user before merge |
| R-2 | A workflow that sent an unknown type with no people (for example `public`) used to get a link and now fails | A visible error naming the valid values. A silent public link for `private` was worse |
| R-3 | A workflow that sends `anyone` with `email_addresses` (an empty list included, under D-4 A) now fails | Visible error. D-4 B narrows this to non-empty lists if SA prefers |
| R-4 | A group address with no type resolves to `user`, and Google may refuse it | A Google error on the PROD-1b.3 address-free path, never a public link. Setting `group` explicitly works as today |
| R-5 | The model no longer reads "(default: anyone)" | The new description says it in words, and the executor still resolves an absent type with no people to `anyone` |
| R-6 | The generic guard now logs a `passthrough` warn instead of a `default` warn for an out-of-enum Drive share type | The same log volume, with a more accurate message. No address in the value for any case in section 2 |

---

## 12. Rollback

| Situation | Steps |
|---|---|
| Anything misbehaves | Revert the single commit. Shares return to today's behaviour, including the public-link bug. No data, migration or environment change to undo |
| Fast path | Vercel Instant Rollback to the previous deployment has the same effect |

---

## 13. Merge gate

- **Code ancestry, checked in git:** the PR #707 merge commit, `8a6eba5e` ("refuse Drive shares to addresses outside the email allow-list", merged 2026-11-29), is an ancestor of `origin/main` and of this branch's base `efd55987` (`git merge-base --is-ancestor`, both true).
- **Deployment, not provable from git:** `main` deploys to the Vercel Production target, and the remote has no separate release branch today. Before merge, TL or DevOps confirms that the current Production deployment's commit contains `8a6eba5e` (a deployment of `efd55987` or later qualifies), using the `vercel-ops` read path. If the release-branch flow lands first, the gate becomes "the release containing #707 is deployed".
- **Refused-address test:** T-2 (and T-4) through the person-share branch, as SA's condition requires.
- Per the standing preference, the user sees the diff and approves both the PR opening and the merge. No auto-merge.

---

## 14. Named, out of scope

Not fixed here. Each needs the user's yes before any work.

| # | Finding | Note |
|---|---|---|
| F-1 | **The generic guard's "out-of-enum becomes the declared default" can fail open.** `param-constraint-guard.ts:166-173` silently changes a value's meaning whenever the default is the widest-access option. Here, any wrong sharing value became "anyone with the link". It applies to every plugin with an access, visibility or privacy enum that declares a permissive default | Suggested follow-up: an audit of definitions whose enum default widens access, or a schema marker that tells the guard to pass the value through rather than default it. Either is a generic change and needs SA |
| F-2 | **Links already created by this bug stay public.** Any past run that asked for named people made an "anyone with the link" permission, and that permission is still in place | Finding them needs a read-only look at stored agent steps that carry `specific_users`, or addresses with a link type, and then the owners' Drive sharing. Not run here; TL to decide |
| F-3 | `optional_params` in `share_file` lists `email`, `type` and `send_notification`, none of which is in the schema (PROD-1b.3 O-3) | Only the tester route reads it. A definition tidy-up |
| F-4 | The deprecated V1 `pluginRegistry.ts:245` enum offers `private` and `public` | Deprecated, unused by V2 |

---

## 15. SA Review Notes

**Reviewed by SA, 2026-12-06**
**Status:** APPROVED WITH CHANGES. Three blocking items (B-1 to B-3) go into sections 4 and 10 before any code. No new review round is needed: SA checks them in the code review.

### Bug path, verified independently at `efd55987`

Every row of section 2 was checked against the code, not taken from the plan.

| Step | Verified |
|---|---|
| 1, 2 | `base-plugin-executor.ts:36-43` turns a string into an array for an array-typed parameter. `:51-59` runs `applyParamConstraintGuard` for every action with a `parameters` schema, with no flag |
| 3, 4 | `param-constraint-guard.ts:161-164`: an object value is skipped and an in-enum value is left alone. `:166-173` replaces the value with the declared default. **`:174-181`, the no-default branch, records `passthrough` and leaves `safeParams[key]` unchanged.** So once the default is removed, `specific_users` reaches the executor as sent. `''` also takes this branch (it is not in the enum) |
| 5 | `plugin-manager-v2.ts:851-898` checks only `required` and the JSON type, never an enum. One point the plan does not state: through `executeAction`, a non-string `permission_type` (including `null`) and a non-array `email_addresses` (including `null` or an object) are **blocked here** ("should be string / array"). So the executor only ever sees a string or `undefined` for the type, and an array or `undefined` for the addresses |
| 6 | Definition `:1497-1507`, `"default": "anyone"` at `:1505`. The texts at `:1506`, `:1523` and `:1584` are as quoted |
| 7 to 10 | Executor `:888` (`\|\| 'anyone'`), `:891-900` (legacy map, truthiness lookup at `:898`), `:911-913` (the person branch needs `user` or `group`), the PROD-1b.3 check at `:925`, the single `anyone`/`domain` POST at `:1022-1031`. Confirmed. `:90` is the only path into `shareFile`; no first-party code calls `share_file` outside the executor and tests |

The two extra fail-open inputs in section 2 (no type with addresses; a link type with addresses) are real and follow from the same lines.

### Rulings on D-0 to D-6

| # | Ruling | Reason |
|---|---|---|
| D-0 | **A, approved** | It removes the layer that acts before the plugin can see the value, keeps the schema as the source of truth, and adds nothing Drive-specific to the generic guard, the base executor or V6. B still fails open for every other value. C is a new extension point (rule 7) for a problem the schema already solves. D is F-1 |
| D-1 | **A, approved** (throw, zero calls) | An explicit link type alongside named people is contradictory, and the public outcome is what the brief forbids. A thrown error before any `fetch` matches the existing `file_id is required` pattern |
| D-2 | **A, approved** (no type with addresses resolves to `user`) | The intent is unambiguous and the PROD-1b.3 check still runs, so nothing is widened. The worst outcome (a group address refused by Google as `user`) is a visible, address-free error, not a public link |
| D-3 | **A, approved** (unknown type throws) | Fail closed. Today `private` becomes public |
| D-4 | **A, approved** (an empty array counts as carrying addresses) | An `anyone` request with `[]` is often a list from an earlier step that came back empty, which is exactly the "named people became a link" mismatch. A visible error (R-3) is the right cost. With no type, `[]` creates nothing (PROD-1b.3 S-10 path) |
| D-5 | **A, approved** (no type and no addresses gives `anyone`) | No person is named, and it is the action's documented purpose. Refusing it would break working link-share workflows for no privacy gain |
| D-6 | **The 4.1 edits, approved subject to B-1.** `optional_params` stays out (F-3) | Only the tester route reads `optional_params`. See B-1 for the description length |

### Readers of the `default` (section 3), verified

| Reader | Finding |
|---|---|
| `PluginVocabularyExtractor.ts:339`, `intent-system-prompt-v2.ts:1956`, vocabulary formatter `:260` | Read the default only to print "(default: …)". Nothing executes it. **But see B-1:** the same extractor truncates every parameter description to 120 characters (`:326-329`) |
| `IRFormalizer.ts:1316` | Prints only query/search/filter or required parameters. `permission_type` is neither, so it was never shown there |
| `StepExecutor.ts:1386-1397` (`getDefaultValueForParameter`, `:1572`) and `StructuralRepairEngine.ts:1960-2040` | Fill only **required** parameters. `permission_type` is optional. Confirmed |
| `schema-to-form.ts:71` | The tester field is no longer pre-filled; an empty field sends no type, which 4.2 resolves. Acceptable |
| Repo-wide search for other readers of a parameter-schema `default` (`ExecutionGraphCompiler.ts:165-178`, `IntentToIRConverter.ts:194`, `app/v2/agents/new/page.tsx:1517`, `CalibrationSetup.tsx:761`) | These read workflow-config or input-schema defaults, not plugin parameter schemas. No compile-time enum repair uses the default either. Nothing else depends on it |

### Error mapping and retry, verified

- **Retry.** `httpStatusOf` (`base-plugin-executor.ts:419-431`) reads only an explicit numeric status field or a `NNN` right after `API error:` / `failed:`. Neither proposed message has either, so the 401 refresh-and-retry (`:160-167`) cannot run. Both throws happen before any `fetch`.
- **Mapping.** The Google mapper (`google-base-plugin-executor.ts:28-92`) tests case-sensitive substrings. Neither proposed message contains any of them, so the result falls through to the base default, `<plugin> share_file failed: <message>`. **But the plan's trigger list in 4.2 is incomplete** (B-3).

### PROD-1b.3 check, verified

After the resolution step, every `user` or `group` request that carries a non-empty array enters the unchanged branch at `:911-913` and reaches `checkOutboundRecipients` at `:925`. `anyone` and `domain` can no longer reach `:1022` with addresses. The check, its refusal shape, its counts-only warn and its address-free error path are untouched. The G-7 pin (`envConfigHardening.guard.test.ts:265-271`, dispatch 3, checks 1) is unaffected, because no permissions call and no check call is added or removed. Negative check (a) also shows defence in depth: if the default ever comes back, the guard turns `specific_users` into `anyone`, and the new link-with-addresses throw still refuses it. It fails closed.

### Blocking items (fold into the plan before code)

| # | Item | Where |
|---|---|---|
| **B-1** | **The new `permission_type` description is cut off before the model reads it.** `PluginVocabularyExtractor.ts:326-329` truncates any parameter description over 120 characters to 117 plus `...`, and that vocabulary feeds the IntentContract prompt. The proposed text is 287 characters. The model would see "…user or group = only the people or groups in email_addresses; domain ..." and lose both instructions that replace "(default: anyone)", so R-5's mitigation does not hold. Rewrite it to **120 characters or fewer**, with the rule up front. For example: "user or group = only the people in email_addresses; anyone = anyone with the link; domain = the whole organisation" (about 110). The "leave unset only for a link share" rule already sits in the 107-character `email_addresses` text, which fits. **Do not change the extractor**: that is a V6 change, out of this slice. **Add a pin to T-15:** both `share_file` descriptions are at most 120 characters | 4.1 `:1506`; 10.1 T-15; R-5 |
| **B-2** | **Negative check (f) cannot go red.** If the legacy lookup goes back to plain-object truthiness, `permissionTypeMap['constructor']` returns the `Object` function. That is not one of the four valid types, so step 4 throws anyway and T-14 stays green. The own-key lookup is belt and braces behind step 4, and T-14 is already pinned by (d). Either replace (f) with a mutation that does go red (for example, implement step 4's valid-type check as a plain-object truthiness lookup: `constructor` then passes, a `{"type":"constructor"}` POST is made, and T-14 goes red), or drop (f) and say that (d) pins T-14. Do not record a check that cannot fail as a red | 10.3 (f) |
| **B-3** | **Complete the mapper trigger list, and pin it.** The rule in 4.2 names `400`, `401`, `403`, `404`, `429`, `invalid`, `quota` and `notFound`. The Google mapper also matches `unauthorized`, `forbidden`, `rateLimitExceeded` and `quotaExceeded`. The base mapper matches `\bunauthorized\b` with any case. The Drive override (`google-drive-plugin-executor.ts:1483-1494`) matches `too large`, `export` and `unsupported`. Proposed message 1 starts with "Unsupported": it passes only because `includes` is case-sensitive, and a lower-case rewording would route it through the Drive override. List every trigger in 4.2, and make T-6 and T-9 assert that the result `message` contains the thrown sentence **verbatim**. That proves no mapper reclassified it, which "holds no `400`" alone does not | 4.2 "Thrown-message rules"; 10.1 T-6, T-9 |

### Non-blocking (Dev's call; SA checks at code review)

1. **N-1, define "absent" exactly.** In 4.2, treat only `undefined` and `''` as absent. Every other value that is not one of the four types after the legacy map throws, a non-string included. Validation already blocks non-strings through `executeAction` (step 5 above), but the executor should not depend on that to stay closed.
2. **N-2, typing.** Keep the valid types as a `const` tuple with a type guard (for example `type ShareType = 'anyone' \| 'user' \| 'group' \| 'domain'`), and narrow `permission_type` from `unknown` with `typeof`. No new `any` (rule 6).
3. **N-3, an address in the type field.** Optional T-16: `permission_type` set to an address-shaped string with no addresses. Expect an error, zero calls, and a result message that does not contain the address. Do not assert `expectNothingPersonalLogged` here: the generic guard's passthrough warn logs `offendingValue`, as its default branch does today. That is F-1 territory, and the test should say so in a comment.
4. **N-4, more log assertions.** Add `expectNothingPersonalLogged` to T-1, T-3 and T-7, not only to T-2 and T-6. On the guard-on path no info, warn or error line should carry an address.
5. **N-5, enum pin.** T-15 also asserts the `permission_type` enum is still exactly `anyone`, `user`, `group`, `domain`, so the fix cannot drift into option B later.

### CLAUDE.md compliance

| Check | Result |
|---|---|
| Platform Design Principles | Met. The changes sit in the Drive definition and the Drive executor. The generic guard, the base executor, V6 prompts and the compiler are untouched. Phase named in section 3 |
| Rule 6 typing | Met, with N-2. The existing `parameters: any` signature is untouched |
| Logging | No new log line. `console.*` count is 0 in all three touched files (re-counted). The printf-style Pino at `:1035` (PROD-1b.3 O-7) is outside the touched lines, so leaving it is correct |
| Public-repo rule | Met. Only commit hashes, Google's public API host and reserved `example.com` fixtures. No project refs, keys or local paths |
| Tests | No network (mocked `fetch`, `jest-no-network`). The SA refused-address case is present (T-2, and T-4), through the person-share branch with the guard on, which meets PROD-1b.3 condition 4. Negative checks (a) to (e) are meaningful as traced. (f) is not (B-2) |
| Skills | `tenant-isolation-guard`, `business-os-*`, `new-plugin`: correctly not engaged. `v6-pipeline`: no phase touched, but see B-1, which is a V6-facing constraint the definition must respect |
| Proportionality | Two files of code and one test file. Proportionate. No env, migration or route |

### Scope

- **F-1 to F-4 are correctly out of scope.** F-1 is a generic-guard change that needs its own SA review across all plugins. F-2 is a data and remediation question, not code. F-3 is LLM-irrelevant drift. F-4 is the deprecated V1 registry.
- **Nothing in scope is missing** beyond B-1 to B-3. PROD-1b.3 O-2 (no `domain` field for a `domain` share) stays where PROD-1b.3 filed it. It fails at Google with a visible error, so it is not fail-open.
- **Merge gate (section 13): correct.** `8a6eba5e` is an ancestor of this branch (re-checked). The deployed-commit check is still owed by TL or DO before merge.

### For the user (via TL)

1. **R-1, production behaviour change.** After merge, a stored agent that asked for named people shares the file with them, and Google emails them, wherever the allow-list is unset. Before, it silently made a public link. Wherever the list is set, unlisted people are refused. TL should confirm which state Production is in and tell the user before merge.
2. **F-2, links this bug already made public stay public.** Finding them needs a read-only search of stored agent steps (`specific_users`, or addresses with a link type) and then each owner's Drive sharing. The user decides whether to file and run it. SA recommends filing it as a privacy follow-up.

### Approval

[x] Workplan approved. Proceed to implementation once B-1 to B-3 are folded into sections 4.1, 4.2 and 10.

### Code review

**Code Review by SA, 2026-12-06**
**Status:** CODE APPROVED. No blocking item. Three low, non-blocking comments (CR-1 to CR-3).

Reviewed `git diff efd55987` (the Drive definition, the Drive executor, the Drive test file, the PROD-1b.3 workplan) and this plan, as untracked. Dev's claims were checked, not taken.

#### Re-run by SA

| Check | Result |
|---|---|
| `npx jest tests/plugins/unit-tests/google-drive.test.ts` | **90 / 90**, matching Dev. Every PROD-1b.3 S and E case and the smoke case green |
| Negative check (f), the B-2 replacement: `isShareType` as a plain-object truthiness lookup | **Red: T-14 only**, 89 green. File restored, `sha256sum -c` OK |
| Negative check (a), the probe: `"default": "anyone"` back in the definition | **Red: S-16, T-1, T-2, T-9, T-13, T-14, T-15, T-16**, exactly the 8 in 10.3. File restored, `sha256sum -c` OK |
| Typecheck: `tsc` with the project `tsconfig.json` (strict), narrowed to the two touched `.ts` files and what they import | **0 diagnostics in the touched files.** The run did reach the semantic pass: 6 pre-existing semantic errors elsewhere (TS2322, TS2339, TS2741, TS2769, TS18047). No OOM |
| `git diff --check efd55987` | Clean |

#### Blocking items from the plan review

| # | Verified in the code |
|---|---|
| B-1 | `permission_type` description is **114** characters, `email_addresses` **107** (measured from the parsed JSON). Rule first. The default is gone and the enum is unchanged. T-15 pins both lengths at 120 or fewer, the exact enum (N-5) and the sample value |
| B-2 | Check (f) now goes red (re-run above). The own-key lookup in the legacy map stays as a second layer |
| B-3 | Both thrown sentences were tested in lower case against every pattern: the Google mapper (`401`, `unauthorized`, `quota`, `quotaExceeded`, `429`, `rateLimitExceeded`, `403`, `forbidden`, `SERVICE_DISABLED`, "has not been used in project", "it is disabled", `404`, `notFound`, `400`, `invalid`), the Drive override (`too large`, `export`, `unsupported`), the base mapper (`\bunauthorized\b` with any case), and `httpStatusOf`'s `(?:API error\|failed):\s*\d{3}`, including after the base default prefix `… share_file failed: `. **No match, no digit, no `@`.** So no mapper reclassifies them, and the 401 refresh-and-retry cannot run. T-6 and T-9 assert the sentence word for word in `result.message`, and the test copies are byte-equal to the executor constants |

#### Non-blocking items

| # | Verified |
|---|---|
| N-1 | Only `undefined` and `''` count as absent. `null` or any other value falls through to the valid-type check and throws |
| N-2 | `SHARE_TYPES` is a `const` tuple, `ShareType` comes from it, `isShareType` is a type guard, and `permission_type` is narrowed from `unknown`. **No new `any`**: every added match for the word `any` is English prose. The existing `parameters: any` signature is untouched |
| N-3 | T-16 present, with the comment naming F-1 |
| N-4 | `expectNothingPersonalLogged` in T-1, T-2, T-3, T-4, T-6, T-7 |
| N-5 | In T-15 |

#### The PROD-1b.3 check

The executor diff touches only the old resolution lines (`:885-900` at the base), plus the new module-level helpers above the class. From `const role` onwards, `shareFile` is byte-unchanged: the person branch, `checkOutboundRecipients`, the refusal result, the counts-only warn, the loop and its address-free error path. `resolveShareType` returns only one of the four types. Every `user` or `group` request that carries an array enters the unchanged branch, and a non-empty array reaches the check. An `anyone` or `domain` request carrying addresses now throws before it, so the link POST can no longer be reached with addresses. G-7 pin unaffected (no permissions call or check call added or removed).

#### Other checks

| Check | Result |
|---|---|
| Own-key lookup | `Object.prototype.hasOwnProperty.call(LEGACY_SHARE_TYPES, …)`, guarded by `typeof === 'string'`. `constructor` and `__proto__` map to nothing and then fail `isShareType` (array `includes`, no prototype read). T-14 pins it |
| Addresses in logs or error text | Neither sentence holds an address or echoes the value. The throws happen before any request and add no log line. T-6 and T-16 assert the result text holds no address. The one remaining path is the generic guard's passthrough warn logging an address put in the type field, which is F-1 and is commented in T-16 |
| Deviations 1 to 5 | All acceptable. (1) A module-level pure function is the right home and is what 7 now says. (2) T-13 asserting no refusal warn is correct: the generic guard's passthrough warn is expected (R-6). (3) The (d) wording matches the code. (4) The wider red under (a) is explained in 10.3 and re-run here. (5) Extra suites are a bonus |
| Line endings | All four tracked files are LF in the index and CRLF in this worktree (`core.autocrlf=true`). No line has a lone LF, there is no new end-of-file change, and `git diff --check` is clean. The commit stays LF |
| Logging | No new log line. `console.*` is 0 in the touched files |
| Public-repo rule | Tracked text holds only commit hashes, PR numbers, Google's public API host and fixtures on reserved `example.com` domains. No project refs, keys, real addresses, hostnames or local paths |
| PROD-1b.3 doc | The O-1 row, Last Updated and Change History row are accurate for the current state ("code complete, not merged"). The row must be updated again at merge |
| Removed S-13 | Replaced by an explanatory comment that points to T-6, not by commented-out code. Acceptable |

#### Code review comments (non-blocking)

1. **CR-1, this plan, 4.1, Low.** The "Length limit (SA B-1)" paragraph sits between two table rows. So the `:1584` row below it no longer belongs to the table and renders as a loose line. Move the paragraph below the table.
2. **CR-2, this plan, 10.4 last row, Low.** "LF in the JSON" is not what the worktree holds. All four files are CRLF in the worktree and LF in the index. Suggest: "line endings unchanged: LF in the index, CRLF in the worktree under autocrlf".
3. **CR-3, the definition, Low, no action.** `email_addresses` says "Requires permission_type user or group", but the executor also accepts addresses with no type (D-2, as `user`). The text is stricter than the code and steers the model to an explicit type, so it is the right way round. Noted only so nobody later "fixes" the code to match the text.

#### For the user (via TL), unchanged from the plan review

1. **R-1, production behaviour change.** Wherever the allow-list is unset, a stored agent that asked for named people now shares the file with them, and Google emails them. Before, it made a public link. T-13 pins this.
2. **Merge gate (section 13) still owed.** TL or DevOps must confirm that the Production deployment contains `8a6eba5e` before merge.
3. **F-2.** Links this bug already made public stay public until someone looks for them.

### Code Approved for QA: Yes

---

## 16. QA Testing Report

**QA — 2026-12-06**
**Test mode:** full
**Strategy used:** A (Jest unit, through the real `executeAction` with mocked `fetch`) for the Drive behaviour, plus the full Jest gate diffed against a baseline, plus ship drill step 1 (`npm run build` and a filtered typecheck). No UI, so no browser check
**Focus:** api, security, schema
**Skipped:** none. Live Drive calls were not made (unit tests only; the integration suite needs credentials)
**Input source:** TL trigger message (build, gate diff, named happy and failure tests, four edge cases, merge gate read)

### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| `specific_users` with named people shares with those people, never a link (happy path) | ✅ | Pass | **T-1**: two `user` POSTs with exact bodies, then the metadata GET; no `"anyone"` body; nothing personal logged. T-13 pins the same on production with the list unset |
| Refused-address case through the person-share branch (SA, PROD-1b.3 condition 4) | ✅ | Pass | **T-2**: `specific_users` with one unlisted address, refused whole, zero fetch calls, one counts-only refusal warn with `permissionType: 'user'`. T-4 and S-16 also |
| Fail closed: a request carrying `email_addresses` never becomes `anyone` | ✅ | Pass | **T-6** (`anyone` + address) and T-7 (`domain`): thrown before any request, the sentence word for word in the result, no address in it. T-8 (`anyone` + `[]`) also thrown |
| An unknown type is refused, not turned into a public link | ✅ | Pass | **T-9** (`private`) and T-14 (`constructor`): thrown, zero calls, value not echoed |
| A plain link share still works | ✅ | Pass | **T-10**, T-11 (no type, no addresses), T-12 (legacy `anyone_with_link`): one POST with body exactly `{"type":"anyone","role":"reader"}` |
| Schema stays the source of truth; nothing plugin-specific in the generic guard | ✅ | Pass | T-15 pins no `default`, the exact enum, both descriptions at most 120 characters (114, 107). `param-constraint-guard.ts` is not in the diff; its own suite is green |
| PROD-1b.3 check not weakened | ✅ | Pass | All S-1 to S-12, S-14 to S-16, E-1 to E-7 and E-5b green. S-13 replaced by T-6 on purpose |
| No regression elsewhere | ✅ | Pass | Gate diff below: 0 new failures |
| Merge gate: Production contains `8a6eba5e` | ⚠️ | Partial | Read indirectly from GitHub's deployment records, not from Vercel. See "Merge gate" below |

**Drive suite, run by QA:** `npx jest tests/plugins/unit-tests/google-drive.test.ts` gives **90 / 90**. The same file at `efd55987` gives 75 / 75 (run from the baseline snapshot), so the 15 net new cases match the plan (16 added, S-13 removed).

**Related suites, run by QA:** `param-constraint-guard`, `envConfigHardening.guard` (G-7 Drive pin), `CapabilityBinderV2.wp57`, `schema-to-form`, `plugin-definitions`: 5 suites, **300 / 300**. In the gate run, `plugin-registry-integrity`, `CapabilityBinderV2.coverage` and `CapabilityBinderV2.wp63` also passed.

### Edge cases looked at

| Case | Covered by | Result |
|---|---|---|
| Legacy `anyone_with_link`, no addresses | T-12 | Link share, exact body. The legacy map still works now that the guard passes the value through |
| Empty list | T-5 (no type, `[]`), T-8 (`anyone`, `[]`) | T-5: metadata GET only, `permission_ids: []`, no `anyone` body. T-8: thrown, zero calls (D-4 A) |
| `group` share | S-5 (unlisted group address), S-6 (listed group address) | Both now pass through `resolveShareType`. S-5 refused, S-6 one POST with `type: group`. By code reading, `group` with `[]` returns `group` and takes the S-10 path (metadata read only) |
| An address in `permission_type` (F-1) | T-16 | Thrown, zero calls, the address not in the result text. The generic guard's warn still logs it as `offendingValue`. **Not new:** QA read `param-constraint-guard.ts:166-181`, and both the old `default` branch and the new `passthrough` branch log `originalValue`. Before this change the same input was logged and then also became a public link. F-1 stays the right home |

### Ship drill step 1

| Check | Result |
|---|---|
| `npm run build`, first attempt (8 GB heap, no env) | Exit 1 at "Collecting page data" (`/api/admin/chat-usage`: "supabaseUrl is required"). The worktree has no `.env.local`. **Environment, not code:** compile had already succeeded |
| `npm run build` with CI's placeholder env (the exact values in `.github/workflows/build.yml`'s Build step, 8 GB heap) | **Exit 0.** Compiled successfully (pre-existing Edge-runtime warnings from `@supabase/realtime-js`), 331 / 331 static pages, build traces collected, route table printed. No V8 trace, no heap or OOM text. The "Dynamic server usage" log lines are the usual static-render probes |
| `tsc --noEmit -p tsconfig.json` (8 GB heap) | Exit 2, 1,841 diagnostics repo-wide, semantic codes among them (TS2339 628, TS2322 176, TS7006 169), so the semantic pass ran. 1,833 of them are the count Dev recorded; the other 8 are in the `.next/types` the build just generated. **0 diagnostics** in `google-drive-plugin-executor.ts` and `google-drive.test.ts`. No OOM |
| `git diff --check efd55987` | Clean. `console.*` in the executor: 0. No new import in the executor |

### Jest gate diff (`npm run test:gate`, i.e. `jest --config jest.gate.config.js --ci`)

Baseline: `git archive efd55987` extracted into a scratch directory (not a worktree, no junction). It was run with the same Jest binary and `NODE_PATH` set to the shared `node_modules`, so no junction was created. The gate config files and `jest-no-network.ts` are byte-identical between base and branch. Both runs used `--maxWorkers=3`. Failures were stripped of ANSI and timings, separators normalised, and de-duplicated as a set.

| Run | Suites collected | Failed suites | Failed tests |
|---|---|---|---|
| Base `efd55987` (scratch snapshot) | 2,207 | 28 | 57 |
| Branch (worktree) | 2,229 (8 skipped) | 31 | 150 |

- **Collection difference, 22 suites:** exactly the 11 quarantined suites (`.github/ci/jest-quarantine.json`) plus the 11 `tests/plugins/integration-tests/` files. It is the known Windows-worktree trap (the `.claude` path segment breaks the gate's ignore patterns), confirmed with `--listTests` on both trees. CI on Linux excludes them. All 11 quarantined suites failed on the branch run, as expected. No integration suite failed (8 skipped for lack of credentials, the rest passed).
- **Branch failures outside the quarantine and integration set: 20. All 20 also fail on base. New failures: 0.**
- **Base-only failures, 8**, all artifacts of the scratch snapshot, and all pass on the branch: 4 need a `.git` directory (`tailwind-css-escape.guard`, `BusinessDataExportRepository`, `security-definer-surface.guard`, `jest-gate-check.g8`, each printing "not a git repository"). 3 need the `<rootDir>/node_modules/lib-address` mapping, which the snapshot has no folder for (`AdminAreaField.render`, `AdminAreaField.search`, `addressFormat`). 1 is `stripePlanPriceScripts`. None is a Drive suite.
- The 20 common failures are in Business OS, CRM, scheduling, Stripe Connect, pricing research and `supabaseFetch`. None imports the Drive executor or reads the Drive definition's `share_file`. They are the pre-existing red on `main`.

### Merge gate (section 13)

- **Code:** `git merge-base --is-ancestor 8a6eba5e efd55987` is true (re-checked by QA).
- **Deployment: read indirectly, not from Vercel.** QA has no Vercel tool in this session (no Vercel CLI on the machine and no Vercel API tool exposed). GitHub's deployment records for this repo, which `vercel[bot]` writes, show the most recent `Production` deployment is ref `efd55987` (created 2026-12-05 20:43 UTC, status `success`). The ones before it are `8997b974` and `b2a9d4fd`. `efd55987` contains `8a6eba5e`, so on that record the gate is met. **Limit:** a Vercel Instant Rollback or a manual promotion made in Vercel after that time would not show in GitHub's records. A direct read of the current Production deployment through the `vercel-ops` path by TL or DO is still owed before merge.

### Issues Found

#### Bugs (must fix before commit)

None.

#### Performance Issues (should fix)

None. Both new refusals are thrown before any request.

#### Edge Cases (nice to fix)

1. **F-1 address logging, pre-existing.** An address put in `permission_type` is logged by the generic guard's warn (`offendingValue`). It was logged before this change too, so this is not a regression. It stays under F-1, outside this slice.
2. **Build needs env in a fresh worktree.** A local `npm run build` in a worktree without `.env.local` fails at page-data collection. That is how the repo is today, not this change. CI supplies placeholders. Noted so the next QA does not read it as a regression.

### Test Outputs / Logs

```text
tests/plugins/unit-tests/google-drive.test.ts   Tests: 90 passed, 90 total   (base: 75 passed, 75 total)
related suites (5)                              Tests: 300 passed, 300 total
next build (CI placeholder env)                 ✓ Compiled successfully · ✓ Generating static pages (331/331) · EXIT=0
gate, base   efd55987                           Test Suites: 28 failed, 2179 passed, 2207 total
gate, branch                                    Test Suites: 31 failed, 8 skipped, 2190 passed, 2221 of 2229 total
branch-only failures (minus quarantine 11, integration 0)   0
```

### Final Status

- [x] All acceptance criteria pass. Ready for commit. **Verdict: PASS WITH NOTES.** The notes: the direct Vercel read for the merge gate is still owed (above). R-1, the production behaviour change, and F-2, the links already made public, go to the user via TL, as SA said.
- [ ] Issues found — Dev must address before commit

---

## 17. Commit Info

| Field | Value |
|---|---|
| Branch | `fix/d-o1-drive-share-scope`, from `efd55987` |
| Commit | `a36202a2` (`a36202a2da72053198f07cf3bd1b1513c5186cf7`), `fix(plugins): a Drive share that names people never becomes a public link (D-O1)` |
| Files | The five in section 7 |
| PR | #740, into `main`. Opened 2026-12-06. Not merged; auto-merge not enabled. The user sees the PR before merge |
| Merge gate | Still owed before merge: a direct Vercel read that Production contains `8a6eba5e` (section 13) |
| Merge commit | *(pending)* |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-05 | Workplan created | Dev: bug path re-verified at `efd55987`, with current line numbers. Two more fail-open inputs found in the same function (no type with addresses; a link type with addresses). Recommended option A: the definition drops the `permission_type` default, so the generic guard passes values through, and the executor resolves the type once and fails closed. The PROD-1b.3 check is unchanged and now covers `specific_users`. Decisions D-0 to D-6 for SA. Generic-guard finding F-1 named only. #707 confirmed as an ancestor of `origin/main` |
| 2026-12-06 | SA workplan review | APPROVED WITH CHANGES. Bug path re-verified independently at `efd55987`. D-0 to D-6 approved as recommended. Blocking: B-1, the `permission_type` description must fit the V6 vocabulary's 120-character cut (pin it in T-15); B-2, negative check (f) cannot go red, so replace or drop it; B-3, complete the mapper trigger list and assert the thrown sentence reaches the result verbatim. Non-blocking N-1 to N-5. F-1 to F-4 correctly out of scope. R-1 and F-2 go to the user via TL |
| 2026-12-06 | SA changes folded in, then implemented | Dev, after the user approved writing the code. B-1: `permission_type` description rewritten to 114 characters, rule first; T-15 pins both descriptions at 120 or fewer and the enum exactly (N-5). B-2: negative check (f) is now the valid-type check as a plain-object truthiness lookup, which turns T-14 red. B-3: every mapper pattern listed in 4.2; the unknown-type sentence reworded so it no longer starts with "Unsupported"; T-6 and T-9 assert the sentence word for word in the result. N-1 to N-5 applied, T-16 included. Code: the definition edits (4.1) and a module-level `resolveShareType` in the Drive executor (4.2). Results: Drive 90 / 90; related suites 305 / 305, 444 / 444 and 139 / 139; six mutations red as recorded in 10.3, files restored byte-exact; tsc completed with 0 diagnostics in the touched files. Status: code complete, awaiting SA code review |
| 2026-12-06 | SA code review | CODE APPROVED, no blocking item. SA re-ran the Drive suite (90 / 90), negative check (f) (T-14 only red) and (a) (the same 8 red as 10.3), restoring both files byte-exact (sha256), and a strict tsc narrowed to the touched files (0 diagnostics; semantic pass reached). B-1 (114 and 107 characters, rule first), B-2 and B-3 (both sentences match no mapper pattern in any case, including the base mapper and `httpStatusOf`) verified, and N-1 to N-5 too. The PROD-1b.3 check is byte-unchanged and reached by every person share. No new `any`, no address in logs or error text, line endings unchanged. Low CR-1 (4.1 table split by a paragraph), CR-2 (10.4 line-ending wording), CR-3 (no action). R-1, the deployed-commit merge gate and F-2 still go to the user via TL |
| 2026-12-06 | QA | PASS WITH NOTES. Drive suite 90 / 90 (base 75 / 75); related suites 300 / 300. Happy path T-1 (and T-10); failure path T-2 (the refused address), T-6 and T-9. Edge cases checked: T-12, T-5 and T-8, S-5 and S-6, T-16 (its address logging predates this change, F-1). `npm run build` exit 0 with CI's placeholder env (a first run with no env stopped at page data, which is an environment issue); tsc 0 diagnostics in the touched files. Jest gate vs a `git archive efd55987` snapshot: base 28 failed, branch 31 failed, of which 11 are the quarantine run because of the Windows-worktree trap; **0 new failures**. The 8 base-only failures are snapshot artifacts (no `.git`, no `lib-address` folder). Merge gate: GitHub's deployment records show Production at `efd55987`, which contains `8a6eba5e`; a direct Vercel read is still owed |
| 2026-12-06 | RM commit and PR | RM: fix commit `a36202a2` on `fix/d-o1-drive-share-scope`, pushed; PR #740 opened into `main`, not merged, no auto-merge. Section 17 filled in |

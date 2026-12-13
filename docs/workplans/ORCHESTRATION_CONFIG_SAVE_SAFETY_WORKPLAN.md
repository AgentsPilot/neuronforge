# Orchestration Config Save Safety — Workplan

> **Last Updated**: 2026-12-12

## Overview

On production (2026-12-12) a save on `/admin/memory-config` switched memory off for every user, because that page wrote every setting from page state. The fix for that page is PR #794 (`fix/memory-config-save-safety`, workplan `MEMORY_CONFIG_SAVE_SAFETY_WORKPLAN.md`, whose §2 holds the audit of this page). This workplan applies the same fix to `/admin/orchestration-config`, so a save can no longer write a value nobody chose.

---

## 1. Findings

From the 2026-12-12 audit (O-1…O-6), re-checked against staging (`AgentsPilot-dev`, read-only) and the page source for this work.

| # | Finding | Effect |
|---|---|---|
| O-1 | Every numeric key read as `parseInt(v) \|\| default` / `parseFloat(v) \|\| default` | A stored **0** loads as the default and the next save writes the default (`agentkit_temperature` 0 → 0.1; also retry count, token budgets) |
| O-2 | `orchestration_routing_strategy_balanced` is `JSON.parse`d | A jsonb **object** row fails to parse; the default `{0.6, 0.4}` is shown and saved back |
| O-3 | Save enabled after a failed load | Page defaults have `enabled: false`, `pilot.enabled: false` → one click turns orchestration and Pilot off |
| O-4 | Save writes all 52 keys from page state | A stale tab or second admin overwrites everything |
| O-5 | PUT forces `category = 'orchestration'` | Re-categorises any row seeded otherwise (harmless on staging today) |
| O-6 | 52 sequential upserts; AIS weight/threshold errors logged, PUT still returns success | Partial saves reported as success |
| O-8 *(new)* | **AIS complexity weights and thresholds** (`ais_system_config.pilot_complexity_*`) have **no control on the page**, yet every save wrote them back from page state | After a failed load, a save wrote the page's hard-coded weights into `ais_system_config`, which `RoutingService` reads. Staging holds no such rows today. Owned by `/admin/ais-config` |
| O-9 *(new)* | `orchestration_compression_target_ratio`, `_min_quality`, `_aggressiveness` have **no control on the page**, yet every save wrote them | Same as O-8: values nobody on this page can choose |
| R | Direct `createClient` service-role calls (rule 1), no Zod (rule 2), no audit, raw DB error text returned to the client | CLAUDE.md rules 1–2, Security Rules |

**Staging formats (2026-12-12)** — kept unchanged by this fix:

| Kind | Keys | Stored as (jsonb) |
|---|---|---|
| boolean | 13 flags (`orchestration_enabled`, `pilot_enabled`, …) | jsonb boolean `true` / `false` |
| number | 32 numeric keys (24 whole numbers) | jsonb string `"3"`, `"0.1"` |
| quoted text | `agentkit_default_model`, `orchestration_compression_aggressiveness`, `orchestration_budget_allocation_strategy` | jsonb string holding JSON text: `"\"gpt-5.2\""` |
| bare text | `orchestration_routing_model_fast/_balanced/_powerful` | jsonb string `"gpt-5"` |
| JSON text | `orchestration_routing_strategy_balanced` | jsonb string `"{\"aisWeight\":0.6,\"stepWeight\":0.4}"` |

All 52 rows are category `orchestration` on staging.

---

## 2. Fix

| Change | File |
|---|---|
| One key map: 52 fields with path, kind, integer flag, description, label, and `pageControl` (false for the 3 compression keys). GET reader (`buildOrchestrationConfig`), stored-format writer (`serializeValue`), strict Zod PUT schema (only fields with a page control), page diff (`diffOrchestrationConfig`) | `lib/admin/orchestrationConfig/mapping.ts` (new) |
| GET reads via `SystemConfigRepository.getByKeys`; unreadable rows keep the default (flags: off, as the runtime reads them) and are returned as `unreadableKeys`; no longer reads `ais_system_config` (O-8) | `app/api/admin/orchestration-config/route.ts` |
| PUT body `{ changes: { <key>: value } }`, strict Zod (old `{ config }` body → 400); writes only changed keys, skips a key only when the row already holds the exact value that would be written; `SystemConfigRepository.set` with `actorId` (category used only on insert — O-5); stops at the first failed write and returns 500 naming what landed (O-6); never writes `ais_system_config` (O-8); one `ORCHESTRATION_CONFIG_UPDATED` audit per key written (before → after), one awaited flush | same |
| Page: shared type + defaults; AgentKit default-model dropdown shows a stored model that is not in its list as itself (staging holds `gpt-5.2`, which it showed as "Claude Sonnet 4.6"); strategy sliders rounded to 2 decimals; keeps the last loaded values; Save disabled until a load succeeds (O-3); sends only the diff (O-4); refuses a blank/non-number field before sending; confirm lists every change and calls out "turns orchestration / Pilot OFF"; re-reads after save; warns on unreadable rows; drops the unused complexity state (O-8) | `app/admin/orchestration-config/page.tsx` |
| New audit event `ORCHESTRATION_CONFIG_UPDATED` (warning, SOC2, audience `agentspilot`) | `lib/audit/events.ts`, `lib/audit/eventAudience.ts`, its test's pinned count |

**Not changed (flagged):**

- Not atomic across keys (O-6, residual): writes are still one row at a time through the repository. A failure stops the save and names what landed. Making it atomic needs an RPC (migration) — out of scope.
- Model-name defaults on the page and in the map (`gpt-4o-mini`, Anthropic ids from `ANTHROPIC_MODELS`) are pre-existing display defaults (rule 5), moved unchanged.
- **Runtime readers have the same `|| default` bug as O-1** (follow-up): `agentkitClient.ts` reads `parseFloat(temperature) || 0.1`, and `RoutingService` reads `aisWeight || 0.6`. So after this fix a saved 0 survives the page, but the runtime still uses the default. Separate fix, separate owner.
- `/admin/ais-config` owns the complexity weights; its own save path was not audited here.

---

## 3. Tests

| File | Covers |
|---|---|
| `tests/helpers/orchestrationConfigStagingRows.ts` | Fixture: the 52 rows exactly as staging held them on 2026-12-12 |
| `lib/admin/orchestrationConfig/__tests__/mapping.test.ts` | Exact 52-key list; every page control's field is in the map and vice versa (source scan); every key round-trips (stored → GET → serialize gives the same stored value) for staging formats; 0 survives (O-1); strategy as jsonb string AND object (O-2); unreadable values reported; schema refuses old body, unknown key, no-control key, wrong type, NaN, non-integer for integer keys, quotes in text; diff of one toggle = one change |
| `app/api/admin/orchestration-config/__tests__/route.test.ts` | Real repository over an in-memory table (`@/lib/supabaseServer` mocked, no network): gate before data; GET of staging-shaped rows; GET→PUT of everything writes nothing; one-field PUT writes one row, keeps category; 0 stored and reloaded; insert of a missing row; old body → 400; no `ais_system_config` access; audit before → after + one flush; write failure → 500 with `written`, no internal text |

---

**Dev run (2026-12-12):** `npx jest lib/audit lib/admin/orchestrationConfig app/api/admin/orchestration-config` → 19 suites, 248/248 pass (24 mapping, 27 route, the existing availableModels test, audit suites incl. the pinned event count).

---

## 4. Reviews

_SA and QA notes go below._

### SA code review — 2026-12-12

**Verdict: APPROVED WITH CONDITIONS.** Fix F-1 (one-line type fix), then proceed to QA. No second SA pass is needed for F-1 alone; Dev re-runs the scoped typecheck and the three suites and records the result here.

**What I checked.** The full diff against the #794 pattern (`origin/fix/memory-config-save-safety`, `lib/admin/memoryConfig/mapping.ts` and the memory route). I re-ran `npx jest lib/admin/orchestrationConfig app/api/admin/orchestration-config lib/audit`: 19 suites, 248/248 pass. I ran a scoped `tsc` over the 10 touched files (project tsconfig, shared `@types`): the only errors are F-1. I compared the old route's per-key reader (`parseInt`/`parseFloat` per key) with the map's `int` flags (all 24 match) and the old PUT's 52 keys and stored forms with `serializeValue` (all match). I checked every id in the pricing catalogue (`FALLBACK_PRICING`) against the D-7 text pattern: none is refused.

**CLAUDE.md compliance**

| Rule | Result |
|---|---|
| 1 Repository | ✅ GET/PUT only via `systemConfigRepository`; service-role default documented in the route (lines 33–36); the page only calls `fetch` |
| 2 Zod first | ✅ `requireAdmin` → JSON parse → `orchestrationConfigPutSchema.safeParse` before any read; strict at both levels |
| 3 Pino | ✅ No `console.*` in any touched file; `correlationId` on both handlers; errors as `{ err }` |
| 5 Model names | Pre-existing display defaults moved unchanged, flagged in §2. Accepted |
| 6 No implicit `any` | ✅ None added (the test's one `any` is commented). **But see F-1: a real type error** |
| Admin gate | ✅ `requireAdmin` is the first data-touching statement in both handlers (same shape as the current route and #794); the gate test proves no table is touched on 401/403 |
| No internal text to client | ✅ 400 `issues` and 500 `details` are development-only; the write-failure 500 carries only the static label and `written` key names (test asserts `boom` absent) |
| Audit | ✅ `.log(...).catch(...)` per key after the write succeeded; one awaited `flush()` that cannot fail the save, **also on the write-failure path** (an improvement over #794) |
| Tests / network | ✅ `@/lib/supabaseServer` mocked with an in-memory table under the REAL repository; audit mocks return promises (no hand-rolled-mock `.catch` crash); nothing reaches the network |

**Rulings on the decisions**

| # | Ruling | Reason |
|---|---|---|
| D-1 | **Approved** | Writing a value nobody on this page can choose is exactly the O-3/O-4 class of fault, and it fed `RoutingService`. The page has no control for these rows (the dropped `complexityWeights`/`complexityThresholds` state had no remaining reference; the page typechecks). `/admin/ais-config` is the owner; one writer per row is the right shape. The test pins that `ais_system_config` is never touched, even when the old fields are sent |
| D-2 | **Approved** | Keeping the three compression keys in the map keeps the 52-key list and the round-trip proof complete, and `pageControl: false` refuses them in the schema (not silently dropping them), with `changeProblem` refusing them on the page too. If a control is added later, flipping the flag is the only change, and the source-scan test will force it |
| D-3 | **Approved** | One entry per key with before → after mirrors `MEMORY_CONFIG_UPDATED` and is what an investigator needs. `PILOT_CONFIG_UPDATED` would mislabel AgentKit/routing/budget changes. Warning + SOC2 is right for a switch that can stop every user's workflows. Audience `agentspilot` is correct (platform setting, not a Business OS owner event). Pinned count updated; #794 does not touch `lib/audit`, so no count clash on merge |
| D-4 | **Approved as a residual** | Stop at the first failure, return 500 naming `written`, flush the audit of what landed, and re-read on the page: the admin sees the truth. An atomic RPC needs a migration and an env-change step, which is not proportionate for an admin page that writes one or a few keys. Keep it in §2 "Not changed" |
| D-5 | **Approved** | Formats verified byte-for-byte against the old PUT. `raw === stored` is the right test: equal strings or booleans skip, while a row in another jsonb shape (an object strategy, a jsonb number, a quoted bare model) is rewritten **only when the admin changed that key**. That repairs the row and never touches an unrequested one |
| D-6 | **Approved** | The provider module pulls the SDK and cannot go into a client bundle. A literal plus a test pinning it to `ANTHROPIC_MODELS` (the mapping test uses the real constant, not a mock) is the proportionate guard |
| D-7 | **Approved** | `.int()` matches the old `parseInt` reader for all 24 whole-number keys. The text pattern stops a value from breaking either the bare or the JSON-quoted stored format. All current catalogue ids pass. A future id containing `@` or a space would be refused with a 400. That is safe (it fails closed) and is the moment to widen the pattern on purpose |

**Findings**

| # | Where | Finding | Blocking? |
|---|---|---|---|
| F-1 | `app/api/admin/orchestration-config/route.ts:272` (called at :211 and :247) | **Type error (TS2345) in a touched file.** `requestLogger: ReturnType<typeof logger.child>` resolves pino's child generic to `Logger<string>`, but the real `logger.child({ correlationId })` is `Logger<never>`, so both calls fail to typecheck. `next build` ignores it and no required CI job typechecks this path, so it would land silently. Ship drill step 1 and Common Gotchas ("fix them anyway") apply. The codebase already names this trap and its fix in `app/api/business-os/insights/route.ts:455-458`: type the parameter as `Pick<typeof logger, 'error'>` (or inline the flush as #794 does). Re-run the scoped typecheck after the fix | **Blocking** (trivial) |
| F-2 | `lib/admin/orchestrationConfig/mapping.ts:415` | Integer keys have no upper bound. `z.number().int()` accepts `1e21`, which `String()` stores as `"1e+21"`, and the runtime's `parseInt` reads that back as **1**. It needs a deliberate admin, so it is not a save-safety regression. Suggest `.max(Number.MAX_SAFE_INTEGER)` (or per-key sane caps in a later slice) | Non-blocking |
| F-3 | `lib/admin/orchestrationConfig/mapping.ts:320-323` | The page reader trims flags (`' true'` → on), but the runtime `SystemConfigService.getBoolean` does not (`' true'` → **off**). A jsonb number `1` is the reverse: the runtime reads it on, the page reports it unreadable and shows it off. In those rare shapes the page and runtime disagree. Suggest matching the runtime exactly (lower-case, no trim; treat non-string, non-boolean values as `Boolean(v)`, or keep them unreadable but say "runtime reads this as on/off" in the banner) | Non-blocking |
| F-4 | `app/admin/orchestration-config/page.tsx:229-233` | A failed refresh clears `loaded` (correct: Save goes off) but leaves the previous `unreadableKeys` banner up, and the form keeps showing the last values (or, on a first-load failure, the defaults with orchestration and Pilot **off**). Save cannot write them, so it is safe. But an admin reading the page may believe orchestration is off. Suggest clearing `unreadableKeys` in the catch, and dimming or overlaying the form while `!loaded` | Non-blocking |
| F-5 | `app/admin/orchestration-config/page.tsx:304-305` | After a failed save, the re-read discards the admin's edits that were not written, and if that re-read also fails, its error is overwritten by the save error (the status line still says "did not load"). The re-read is the right call for safety. Suggest one combined message, and naming the not-yet-saved fields from `changes` minus `data.written` so the admin knows what to redo | Non-blocking |
| F-6 | `lib/admin/orchestrationConfig/mapping.ts:373-378` | An unreadable row shows a stand-in. Writing that same stand-in value (e.g. repairing an unreadable flag to off) needs two toggles, because no diff means nothing is sent. The banner text says "only written if you change them", so this is honest. Note it for QA; no change needed now | Non-blocking |
| F-7 | `lib/audit/events.ts:804` (observation) | `PILOT_CONFIG_UPDATED` has no emitter anywhere in `app/` or `lib/`. Not in scope; worth a note for whoever next tidies the catalogue | Non-blocking |

**Correctness questions asked in the brief**

- **Can a save still write a value nobody chose?** No. The page sends only `diff(loaded, config)`. Save is disabled until a load succeeds. The server refuses keys outside the editable map, skips keys already stored exactly, and never writes `ais_system_config` or the compression keys.
- **Lossy round trip?** None for the staging formats. All 52 keys are proven by the mapping test, and GET → PUT of every editable value writes nothing in the route test. F-2 is the only lossy edge (absurd integers).
- **Can the page send a key that was not changed?** No. No `setConfig` runs outside user handlers and the load. Unknown stored models render as their own option in both model pickers, so no select silently shifts. The slider rounding makes 0.6 → 0.7 → 0.6 diff back to nothing.
- **After a failed refresh?** `loaded` becomes null, Save is disabled at both buttons, and the status line says so. See F-4 for display-only polish.

### Dev response to SA — 2026-12-12

| Finding | Action |
|---|---|
| F-1 (blocking) | Fixed: `flushAudit` takes `Pick<typeof logger, 'error'>` (`route.ts`). Scoped `tsc` over the 10 touched files (project tsconfig, shared `@types`, 8 GB heap): exit 0, **0 errors**, no crash |
| F-2 | Fixed: whole-number keys capped at `Number.MAX_SAFE_INTEGER` in the schema and in `changeProblem`; test added (`1e21` refused) |
| F-3 | Fixed: flags parsed without trim (as the runtime), and an unreadable flag is shown as the runtime reads it (`"true"` in any case → on; other strings off; non-strings `Boolean(v)`); test added; banner wording updated |
| F-4 | Partly fixed: a failed refresh clears the unreadable-rows banner. Dimming the form while not loaded is left as polish (Save is already off and the status line says so) |
| F-5, F-6 | Not changed — re-read after a failed save is the safe choice; F-6 is honest per the banner. Listed as follow-ups |
| F-7 | Observation only, out of scope |

Re-run after fixes: `npx jest lib/admin/orchestrationConfig app/api/admin/orchestration-config` → 54/54 pass.

### QA report — 2026-12-12

**Verdict: PASS WITH NOTES.** Nothing blocks commit. Every requested mutation turned a test red. The notes below are non-blocking.

| | |
|---|---|
| **Test mode** | full, focus api + ui (code read) + security |
| **Strategy** | A + B (Jest: pure map, plus the real repository over an in-memory table, `@/lib/supabaseServer` mocked) and mutation checks. D (browser) not possible in this session, so the page was code-read instead |
| **Skipped** | Browser click-through (none available). No database touched. No scoped `tsc` re-run (SA/Dev recorded 0 errors after F-1) |
| **Input source** | Prompt from TL |

**Run results** (uncommitted worktree, after the Dev fixes)

| Command | Result |
|---|---|
| `npx jest lib/admin/orchestrationConfig app/api/admin/orchestration-config lib/audit` | 19 suites, **248/248 pass** |
| Same, first two paths only (`--verbose`) | 3 suites, **54/54 pass**: route 27, availableModels 3, mapping 24 |
| `console.*` grep across every touched file (page, route, mapping, audit files, tests, fixture) | none |
| Entitlements imports in the diff | none, so `test:bos-entitlements` is not required |

**Mutation checks.** Each mutation was applied by exact text replacement and reverted the same way. The md5 of both product files matched the pre-test value after every revert, and on the final check (`mapping.ts` 170eae59…, `route.ts` 033ebc84…).

| # | Mutation | Turned red? | Tests that failed |
|---|---|---|---|
| a | `parseStoredValue` number: `n \|\| undefined` (a stored 0 falls back) | ✅ 3 failed | mapping "a stored 0 is read as 0" (O-1); route GET "jsonb-object strategy and a stored 0"; route PUT "a saved 0 is stored as "0" and comes back as 0" |
| b | Route: drop the `alreadyStored` filter | ✅ 2 failed | "GET → PUT of every editable value … writes nothing (lossless)"; "no write, no audit, no flush when the value is already stored" |
| c | Mapping: remove `.strict()` on the `changes` object | ✅ 3 failed | route "refuses a key the map does not have"; route "refuses a key the page has no control for"; schema "refuses unknown keys and keys the page has no control for (O-9)" |
| d | `serializeValue` `quotedText` returns the bare value | ✅ 4 failed | round-trip "every key round-trips"; "writes the stored formats unchanged"; route "keeps every stored format"; route lossless GET → PUT |
| e | Route: `continue` after a failed write instead of returning | ✅ 1 failed | "a write failure returns 500, names what landed … (O-6)" |
| f *(extra)* | Schema built from every field, not only `pageControl` ones | ✅ 2 failed | the no-control-key refusals (route + schema) |

No mutation stayed green. In (c), the old-body refusal stays green because the outer `.strict()` still catches it. That is correct; it is not a gap.

**Page code read** (`app/admin/orchestration-config/page.tsx`)

| Critical-path step | Result | Where |
|---|---|---|
| Load succeeds, toggle one switch, Save sends exactly that key | ✅ `handleSave` diffs `loaded` against `config` and PUTs `changesToBody(changes)` only. Every `setConfig` sits in a user handler or the load. The mapping test proves that one toggle produces one change and one body key | 239–285 |
| Load fails, both Save buttons disabled | ✅ The catch sets `loaded` to null. Both buttons use `disabled={saving \|\| !loaded}`, and `handleSave` also returns early on `!loaded`. The status line says "Settings did not load — Save is off" | 229–233, 240, 410–418, 1578–1579 |
| Cleared number box gives a plain error and sends no request | ✅ `parseInt('')`/`parseFloat('')` give NaN. The diff flags it (`Object.is`), `changeProblem` returns "… needs a number.", the error is shown, and the code returns before `confirm` and `fetch` | 250–255 |
| Confirm names orchestration / Pilot being turned off | ✅ When `orchestration_enabled` or `pilot_enabled` changes to `false`, the confirm adds "turns orchestration OFF for every agent" or "turns Pilot OFF: workflows will not run for any user". Every change is listed as before → after | 259–274 |
| Pino only | ✅ `clientLogger.child`, no `console.*` | 23, 33 |
| Unknown stored model shown as itself | ✅ The tier pickers and the AgentKit default-model select both show it as its own option | 106–108, 848–853 |

**CLAUDE.md "before commit" minimum:** ✅ Happy path: a one-toggle PUT writes one row, and the audit records before → after with one flush. Failure paths: 401/403 touch no data, invalid bodies get 400 with nothing written, and a write failure returns 500 with `written` and no internal text.

**Gaps / notes** (none blocking)

| # | Type | Note |
|---|---|---|
| Q-1 | Edge case | The **Budget Allocation Strategy** `<select>` has no "configured, not in this list" option, unlike the model pickers. If a stored value is not one of the 4 options, the browser shows the first option ("Equal"). This affects the display only: state keeps the stored value, so nothing is sent unless the admin picks again. It is the same display trap the model pickers were fixed for. Suggest the same stand-in option |
| Q-2 | Edge case | There is no optimistic-concurrency check. If two admins change the **same** key, the last save wins. Different keys no longer clobber each other, which was O-4. Acceptable for an admin page; noted only |
| Q-3 | Coverage | The page's UI behaviour (both Save buttons disabled, confirm text) is covered only by this code read, not by a Jest guard. The pure helpers it uses (`diffOrchestrationConfig`, `changeProblem`, `changesToBody`) are tested. A small source-scan guard on `disabled={saving \|\| !loaded}` appearing twice would back it up. Optional |
| Q-4 | Carried | SA F-4 (dim the form while not loaded) and F-5 (the message after a failed save plus a failed re-read) are still open as follow-ups. Also carried: the runtime `\|\| default` readers listed in §2 |
| Q-5 | Process | Manual browser check of the critical path is **owed** on staging before the user signs off. Steps: load → toggle → confirm lists one change → Save → re-read shows it. Then a forced load failure → both Save buttons off |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | Created | Findings, fix plan, tests |
| 2026-12-12 | SA code review | Approved with conditions: F-1 (route type error) blocking; D-1…D-7 approved; F-2…F-7 non-blocking |
| 2026-12-12 | Dev response | F-1, F-2, F-3 fixed; F-4 partly; scoped typecheck clean |
| 2026-12-12 | QA report | PASS WITH NOTES: 248/248 (54/54 scoped); 6/6 mutations red, files byte-identical after revert; page critical path code-read OK; Q-1…Q-5 non-blocking, browser check owed |

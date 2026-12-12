# Memory Config Save Safety — Workplan

> **Last Updated**: 2026-12-12

## Overview

On production (2026-12-12) the admin page `/admin/memory-config` showed a Debug Mode toggle that was never loaded from or saved to the database, and a save meant to change Debug Mode wrote `memory_global_enabled = "false"`, switching memory off for every user. The admin fixed it by SQL. This workplan records the audit of both "save everything" admin config pages and the fix to the memory page.

---

## 1. Findings — memory config (`/admin/memory-config`)

| # | Finding | Effect |
|---|---|---|
| M-1 | **Debug Mode** (`memory_global_debug_mode`) not read by the GET, not written by the PUT, not in the page's type | Toggle showed "off" whatever the DB held; saving changed nothing. `MemoryConfigService` reads the key and `WorkflowPilot` acts on it, so the DB value is live |
| M-2 | **Async Mode** (`memory_summarization_async`) — same as M-1 | Checkbox showed blank; saving changed nothing. `MemoryConfigService` reads the key |
| M-3 | The PUT wrote all 55 mapped keys from page state on every save | Any toggle on the page, a stale tab, or a second admin's earlier change could be overwritten by an unrelated save |
| M-4 | Save stayed enabled when the load failed | A failed load left the page on code defaults (e.g. injection max tokens 4000 vs 800 stored) and Save would write them all |
| M-5 | The PUT recorded no audit entry | No record of who changed what — the 2026-12-12 save cannot be reconstructed |
| M-6 | 3 `console.error` calls in the route; body not Zod-validated; direct `createClient` service-role calls instead of the repository | CLAUDE.md rules 1–3 |

**Round-trip audit of the 55 keys the PUT wrote:** all 55 are read back by the GET to the same field, and each value round-trips to the same stored string for the formats staging holds (all jsonb strings: `"true"`, `"5"`, `"\"gpt-4o-mini\""`). No PUT key was written from a page default without being loaded. The only unmapped controls were M-1 and M-2, and they were not written at all.

**Cause of `memory_global_enabled = "false"`:** the code has no path that turns a loaded `"true"` into `"false"`. GET parses `"true"`, `true` and `"\"true\""` all as on, and the Debug Mode click changes only `debug_mode` in page state. So the false came from page state — the Enable Memory System toggle (directly above Debug Mode) was flipped, or the page was stale. With no audit entry (M-5) it cannot be told apart from the data. Production was not read for this work.

## 2. Findings — orchestration config (`/admin/orchestration-config`)

Report only; not changed in this work. All 52 PUT keys are loaded by the GET, and the page shows no field the GET does not map. The round trip is **not** lossless in these cases:

| # | Key(s) | Not lossless because |
|---|---|---|
| O-1 | Every numeric key (`parseInt(value) \|\| default`, `parseFloat(value) \|\| default`) | A stored **0** loads as the default and the next save writes the default. Reachable today: `agentkit_temperature` (input allows 0) → saved 0 reloads as 0.1. Also `pilot_default_retry_count`, `orchestration_compression_target_ratio`, every token budget |
| O-2 | `orchestration_routing_strategy_balanced` | GET `JSON.parse`s the value; if the row is ever a jsonb **object** (not the jsonb string it is on staging), parsing fails and the default `{aisWeight:0.6, stepWeight:0.4}` is saved back |
| O-3 | All 52 | Save is enabled after a failed load; page defaults have `enabled: false` and `pilot.enabled: false`, so one click would turn orchestration and Pilot off |
| O-4 | All 52 | Same save-everything pattern as M-3 (stale tab / second admin overwrites) |
| O-5 | All 52 | PUT forces `category = 'orchestration'`; harmless today (all 52 already are on staging) but re-categorises any row seeded otherwise |
| O-6 | All 52 + AIS weights | 52 sequential upserts, not atomic; AIS weight/threshold write errors are logged and the PUT still returns success |
| O-7 | Numeric keys | A numeric row stored as a jsonb number is rewritten as a jsonb string on save (readers tolerate both) |

Also: direct `createClient` service-role calls (rule 1), body not Zod-validated (rule 2), no audit on save.

---

## 3. Fix (memory config only)

| Change | File |
|---|---|
| One key map: 57 fields (55 + Debug Mode + Async Mode) with kind, category, description, label; GET reader, stored-format writer, Zod PUT schema, page diff | `lib/admin/memoryConfig/mapping.ts` (new) |
| GET reads via `SystemConfigRepository.getByKeys`; unreadable rows keep the default and are logged | `app/api/admin/memory-config/route.ts` |
| PUT body is `{ changes: { section: { field: value } } }`, strict Zod (old `{ config }` body → 400); writes only changed fields, skips values already stored, via `SystemConfigRepository.set` with `actorId`; one `MEMORY_CONFIG_UPDATED` audit per key with before → after | same |
| Page: uses the shared type/defaults; keeps the last loaded values; Save disabled until a load succeeds; sends only the diff; confirm lists every change and calls out "turns memory OFF for every user"; re-reads after save | `app/admin/memory-config/page.tsx` |
| `console.*` → Pino in the route | same |

**Stored formats are unchanged:** flags `"true"/"false"`, numbers `"0.7"`, models `"\"gpt-4o-mini\""` (jsonb strings).

**Flagged, not changed:** model-name defaults (`gpt-4o-mini`, `text-embedding-3-small`) are pre-existing display defaults (rule 5), moved into the map unchanged. `MemoryConfigService` reads the same table with direct Supabase calls (rule 1).

---

## 4. Tests

| File | Covers |
|---|---|
| `lib/admin/memoryConfig/__tests__/mapping.test.ts` | Exact 57-key list; every page control is in the map and vice versa (source scan); every key round-trips both ways; stored formats; schema refuses old body / unknown / wrong-typed / null / negative; a Debug Mode click diffs to one field |
| `app/api/admin/memory-config/__tests__/route.test.ts` | Real repository over an in-memory table (`@/lib/supabaseServer` mocked, no network): gate before data; GET loads Debug/Async; Debug-off save writes one row and leaves `memory_global_enabled`; no-op skip; GET→PUT of everything writes nothing; insert of a missing row; 400s; audit before → after; write failure → 500 with `written`, no internal text |

---

## 5. Reviews

_SA and QA notes go below._

### QA report

**QA — 2026-12-12** · Mode: full · Strategy: A + B (Jest, in-memory table, no DB, no network) + code reading for the page · Skipped: browser check (no DB access allowed in this pass)

**Run:** `npx jest app/api/admin/memory-config lib/admin/memoryConfig` → 2 suites, **62/62 pass**.

**Mutation checks** (each edit reverted after; files byte-identical to the start by md5, `git status` / `git diff --stat` unchanged):

| Mutation | Result |
|---|---|
| (a) remove the `debug_mode` row from `FIELD_ROWS` | 27 fail (GET, PUT, schema, key list) ✅ |
| (b) remove the "already stored" `.filter` in the PUT | 2 fail (no-op skip; GET→PUT writes nothing) ✅ |
| (c) store models without `JSON.stringify` | 3 fail (stored formats, round-trip) ✅ |
| (d) page body back to `JSON.stringify({ config })` | 1 fails (page source scan) ✅ |

**CLAUDE.md minimum:** happy path (Debug-off save writes one row) and failure paths (401/403 gate, 400 old body / non-JSON, 500 on write failure) are covered ✅.

**Edge cases (read from code):**

| Case | Finding |
|---|---|
| Emptied number input (NaN) | Box shows empty; Save stops with "<field> needs a number." and nothing is sent ✅ |
| Load fails | Save disabled (with tooltip) and `handleSave` also refuses; nothing can be written ✅ |
| Stale tab / two admins | A stale tab can now overwrite only the fields its admin changed. For those fields there is no "still the value I loaded" check, and the confirm shows the stale "from" value. Low |
| Unreadable stored value (`"yes"`) | GET shows the default and logs a warning; nothing is written. See E-1 |

**Bugs:** none blocking.

**Edge case E-1 (Medium)** — the page reads flags more leniently than the runtime. `parseStoredValue` (`lib/admin/memoryConfig/mapping.ts:357`) reads `"yes"` (default) and a double-encoded `"\"true\""` as **on**. `MemoryConfigService` (`lib/memory/MemoryConfigService.ts:95`) reads both as **off**. So for `memory_global_enabled` the page can say "on" while memory is off for everyone. Saving "on" cannot repair it: the diff is empty, and the route's no-op skip (`route.ts:145`) would also skip a double-encoded value. The page also never tells the admin which rows were unreadable, because GET logs `unreadableKeys` but does not return them. Suggested fix: return `unreadableKeys` to the page and flag those fields, or always write a field whose stored form differs from `serializeValue`.

**Final status:** ✅ ready for commit; E-1 is for Dev/SA to decide.

### SA code review

**Code Review by SA — 2026-12-12**
**Status:** ✅ Code Approved with nits

**What was checked**

| Check | Result |
|---|---|
| Stored formats | Unchanged. `serializeValue` gives `String(v)` for flags and numbers and `JSON.stringify` for models, the same as the old upsert. `SystemConfigRepository.set` passes `value` through untouched. `MemoryConfigService` still reads `=== 'true'`, `parseInt`/`parseFloat` and `JSON.parse(model)` correctly ✅ |
| Field regression against the old 55 keys | None. Same keys, categories and descriptions, plus Debug Mode and Async Mode. GET parsing matches the old `JSON.parse`, and an unreadable flag now keeps its default instead of reading as off ✅ |
| Category and description | An update now writes only `value`, `updated_at` and `updated_by`. The old upsert rewrote category and description every time, so this is better. An insert uses the spec's category and description ✅ |
| Rules 1–6 and security | Repository only, strict Zod, Pino, `requireAdmin` before any data access (same layout as before), dev-only `details`, no internal text in the 500, audit non-blocking ✅ |
| Client import safety | `mapping.ts` imports only `zod`, with no server modules ✅ |
| Sequential writes (not atomic) | Acceptable. A save is usually 1–3 keys, a failure names the keys in `written`, and a retry skips the keys that already landed ✅ |
| `window.confirm` | Not a new pattern: `executions-config`, `storage-config` and `reward-config` already use it. The admin Messages screen has replaced it with an in-page dialog. That is a follow-up, not a blocker ✅ |
| Tests | Old code fails them: it used `createClient`, not the mocked `supabaseServer`, and took a `{config}` body. QA's mutation runs (a)–(d) show the guards are real. They pin the incident on the route (a Debug-only save cannot touch `memory_global_enabled`) and on the page (a Debug click diffs to one field) ✅ |

### Code Review Comments
1. `app/api/admin/memory-config/route.ts:139-145`: the no-op skip compares *parsed* values, so a stored value in a non-standard form is never repaired. One example is `"\"true\""`, which the runtime reads as off. This is QA's E-1, and the old page could not repair it either, so it is not a regression. **Ruling:** skip only when the stored value is exactly `serializeValue(kind, value)`. It is a one-line change, recommended in this cycle. Showing `unreadableKeys` on the page is a follow-up. Priority: Medium
2. `route.ts:174-191`: the audit is queued with no flush, so a frozen serverless instance can drop the row, and that row is the record M-5 asked for. `updated_by` now records who made the change, so this does not block. Suggest one `await auditTrail.flush().catch(...)` after the loop. Priority: Low
3. `app/admin/memory-config/page.tsx:142`: the success message counts the changes sent, not the changes written. Use `data.written.length`. Priority: Low
4. `lib/admin/memoryConfig/mapping.ts:413`: whole-number fields accept decimals, and the runtime cuts them down with `parseInt`. This was already true before. Priority: Low

### Code Approved for QA: Yes. Comment 1 is recommended before commit. Comments 2–4 are optional.

### Dev response

| Finding | Done |
|---|---|
| QA E-1 / SA 1 | ✅ Flags are now read exactly as `MemoryConfigService` reads them (`'true'` or `true`, no unwrapping); any other stored form shows **off**, as at runtime. The skip compares the exact stored text, so a save rewrites an odd-form row. GET returns `unreadableKeys`; the page shows a warning naming them, and Save rewrites them in the correct form |
| SA 2 | ✅ One awaited `flush()` after the loop when something was written; a flush failure does not fail the save |
| SA 3 | ✅ Success message uses `data.written.length`; "Nothing needed saving" when 0 |
| SA 4 | ⬜ Not changed (was already true before; out of scope) |
| QA: stale tab | ⬜ Not changed: a stale tab can overwrite only the fields its admin changed. No compare-and-set |

Tests: 67/67. Typecheck: 0 errors in touched files. Lint: 0 errors.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | Created | Audit of memory + orchestration config pages; memory page fix |
| 2026-12-12 | SA + QA fixes | Runtime-exact flag reading, exact-text skip, audit flush, unreadable-row warning |

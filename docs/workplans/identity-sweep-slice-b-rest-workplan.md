# Workplan: Identity Sweep Slice B, Rows 16–19 (input-schema, two V6 routes, booking intake POST)

> **Last Updated**: 2026-12-04

**Developer:** Dev
**Requirement:** Task list items **B4** (row 16 only; row 15 was done in Slice 0) and **B5** (rows 17–19) of [IDENTITY_SWEEP_WORKPLAN.md](/docs/workplans/IDENTITY_SWEEP_WORKPLAN.md), decided by SA under *Decisions on the open questions* (Q1, Q2, Q4).
**Branch:** `fix/identity-sweep-b-rest`
**Baseline read:** `0f585b30`. Every file:line below is on that commit.
**Date:** 2026-12-04
**Status:** SA approved with changes; QA passed. C1–C3 and QA's EC-1/EC-2 applied 2026-12-04 (see [Post-review changes](#post-review-changes-dev-2026-12-04)); awaiting confirmation that C1–C3 are met, then the user's diff review and RM.

## Overview

Four API handlers took a user id from the request body, and none of them checked the session.
This slice makes each of them follow the rule the rest of the sweep follows: the caller is whoever
the session says it is, and a request-supplied `userId` is ignored. Three handlers are gated behind
a session (401 without one). The fourth, the in-flow booking intake POST, is a public route whose
flow was already retired: it now refuses before any database read, instead of after one. Its public
GET is not changed. One touched file (`v6/compile-workflow`) is converted from `console.*` to Pino
in the same change, per CLAUDE.md § Logging.

**Phase being fixed (CLAUDE.md rule 8):** none of the V6 phases. Only the HTTP boundary of two V6
routes changes (authentication, where the user id comes from, logging, the error envelope). No file
in `lib/agentkit/` or `lib/pilot/` is touched, and the compiler, the semantic-plan generator and the
grounding engine are called exactly as before. No WP entry or V6_OPEN_ITEMS change is needed.

## Table of Contents

- [1. Scope](#1-scope)
- [2. Decisions (SA, verbatim)](#2-decisions-sa-verbatim)
- [3. Re-verified facts on this base](#3-re-verified-facts-on-this-base)
- [4. Per-route change](#4-per-route-change)
- [5. Files to create / modify](#5-files-to-create--modify)
- [6. Test plan](#6-test-plan)
- [7. Task list](#7-task-list)
- [8. Not in this slice / follow-ups](#8-not-in-this-slice--follow-ups)
- [Implementation Notes](#implementation-notes)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## 1. Scope

| Row | Route | Method | Identity source (on `0f585b30`) | Classification | Fix |
|---|---|---|---|---|---|
| 16 | `app/api/generate/input-schema/route.ts` | POST | `body.userId` (`:19`), used only as AI-analytics attribution (`:57`, `userId \|\| 'anonymous'`) | Attribution | Gate; attribution becomes `user.id` |
| 17 | `app/api/v6/compile-workflow/route.ts` | POST | `body.userId` (`:130`), passed to the compiler context as `user_id` | Ambiguous | Gate; `user_id` from the session |
| 18 | `app/api/v6/generate-semantic-grounded/route.ts` | POST | `body.userId` (`:208`), required, then never used | Ambiguous | Gate; delete the field |
| 19 | `app/api/website/booking/intake/route.ts` | POST | `body.userId` or `subdomain` (`:188`), then a `scheduling_bookings` lookup (`:203`), then an unconditional 410 (`:236`) | Ambiguous | Refuse before any lookup |
| 20 | `app/api/website/booking/intake/route.ts` | GET | `?userId=` / `?subdomain=` / `?user_code=` | Public | **Not changed** |

Also in scope: the `console.*` → Pino conversion of `v6/compile-workflow/route.ts` (19 calls), and
the V6 API reference entry for `compile-workflow`, which listed `userId` as a body field.

---

## 2. Decisions (SA, verbatim)

From [IDENTITY_SWEEP_WORKPLAN.md](/docs/workplans/IDENTITY_SWEEP_WORKPLAN.md) § *Decisions on the open questions*:

| Q | Ruling |
|---|---|
| **Q1** | "`generate/input-schema`: gate, normal priority. Attribution switches to `user.id`." |
| **Q2** | "Fix both as proposed. Do not delete either. Row 17 `compile-workflow`: gate, and take `user_id` from the session — the stamped id is load-bearing precisely because `execute-test` executes the emitted artefact. Row 18 `generate-semantic-grounded`: delete the required-but-unused field **and** gate. Deletion is wrong for these two because both are documented as the review-mode split-flow API in V6_API_REFERENCE.md / V6_DEVELOPER_GUIDE.md and referenced from lib/utils/featureFlags.ts:63." |
| **Q4** | "Yes, in scope. Three lines, no behaviour change for any caller. One condition: the reordering must be **asserted in that route's auth test** (refusal reached with the `supabaseServer` mock never called), or it silently reverts the first time someone tidies the handler." |

---

## 3. Re-verified facts on this base

| # | Fact | Bearing |
|---|---|---|
| F-1 | `generate/input-schema` has one in-app caller, `components/wizard/Step4Schemas.tsx:276`, a signed-in wizard step. It sends `prompt` and `plugins` only, never `userId`. A same-origin `fetch` carries the session cookie. `app/test-plugins-v2/page.tsx:672` lists a sample body. | Gating costs no real caller anything. |
| F-2 | `v6/compile-workflow` and `v6/generate-semantic-grounded` have **no in-repo caller** (`.ts`/`.tsx`/`.js`/`.json`). | Gating breaks nothing in the tree. |
| F-3 | In `LogicalIRCompiler.compile`, `user_id` is copied into the `CompilerContext` (`:123`). No compiler rule under `lib/agentkit/v6/compiler/` reads it, and the returned `workflow` (steps + metadata) does not contain it. | The ruling (gate, session id) is implemented as written. The id is no longer request-supplied wherever a rule may read it later. Recorded so SA can correct the inventory wording "embedded in the emitted workflow". |
| F-4 | `generate-semantic-grounded` is documented as split-flow API 1 in `docs/v6/V6_AGENT_CREATION_INTEGRATION_PLAN.md` §18.2, `docs/FEATURE_FLAGS.md` and `docs/V2_TEST_PAGE_SCOPE.md`, and referenced from `lib/utils/featureFlags.ts:63`. It does not appear in `V6_API_REFERENCE.md` or `V6_DEVELOPER_GUIDE.md`. `compile-workflow` is in `V6_API_REFERENCE.md` only. | The "do not delete" ruling stands on featureFlags + the integration plan. Doc updates follow where `userId` was listed as a body field. |
| F-5 | The intake POST's live callers (`app/site/[subdomain]/book/BookingWidget.tsx:906`, `components/website/blocks/ProcessFlowSection.tsx:3018`) are behind a step the GET no longer offers (it always returns `hasIntake: false`). Both read only `data.success` and `data.error`, never the status code. | No caller reaches the POST today. *(Corrected per SA C3.)* A caller whose booking matches the named owner gets the same 410 as before. A request naming an unknown site, or a booking that is not the named owner's, used to get a 404 ("Website not found" / "Booking not found") and now gets that same 410. No caller branches on the status. |
| F-6 | `app/api/website/__tests__/subdomainOwnerLookup.guard.test.ts` requires the intake route file to contain `findBySubdomainAny(`. The GET still calls it. | Removing the POST's subdomain resolution keeps that guard green. |

---

## 4. Per-route change

### Row 16, `generate/input-schema`

`getUser()` is the first await in the `try`; no session returns
`401 { success: false, error: 'Unauthorized' }` before the body is read. `userId` is no longer
destructured from the body; the analytics attribution is `user.id`. The debug log no longer
carries the prompt text (field counts only). The existing prompt check (400) and response shape
are unchanged, because the wizard reads `input_schema` from it.

### Row 17, `v6/compile-workflow`

Gate as above. The body type loses `userId`; the compiler receives `user_id: user.id`. The existing
IR checks (400) are unchanged. The 500 for a thrown error no longer returns the raw message outside
development (it returns `errors: ['Internal server error']`, with `details` in development only).
All 19 `console.*` calls become a module logger plus a `correlationId` child; logs carry ids,
counts, rule names and field names, never the IR goal or workflow content.

### Row 18, `v6/generate-semantic-grounded`

Gate as above. The `userId` field is deleted from the request type and the "Missing required field:
userId" 400 is removed; a body that still sends `userId` is accepted and the field is ignored. The
`enhanced_prompt` 400 is unchanged. The catch's `details` is now development-only (it already was
for `stack`). The `x-user-id` entry in the OPTIONS allow-headers is removed, since nothing reads it.

### Row 19, `website/booking/intake` POST

After body validation (400 unchanged), the handler returns the existing 410 refusal immediately.
The subdomain-to-owner resolution and the `scheduling_bookings` lookup that used to precede the
refusal are removed, because once the refusal sits above them they can never run. The log line
records `bookingId`, `templateId` and whether a subdomain was supplied. The GET is not touched.

**Status codes (corrected per SA C3).** For a booking that matches the named owner the answer is
unchanged: `410` with the same body. Two answers change: an unknown site used to get `404 'Website not
found'` and a booking that is not the named owner's used to get `404 'Booking not found'`; both now
get the same `410`. The answer no longer depends on any stored record. Neither caller reads the
status code (F-5). The unused `intakeRepository` import is also removed (SA optional suggestion).

---

## 5. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `app/api/generate/input-schema/route.ts` | modify | Row 16: gate, session attribution |
| `app/api/generate/input-schema/__tests__/route.test.ts` | create | Row 16 identity tests |
| `app/api/v6/compile-workflow/route.ts` | modify | Row 17: gate, session `user_id`, Pino conversion, dev-only error details |
| `app/api/v6/compile-workflow/__tests__/route.test.ts` | create | Row 17 identity tests |
| `app/api/v6/generate-semantic-grounded/route.ts` | modify | Row 18: gate, delete the unused field |
| `app/api/v6/generate-semantic-grounded/__tests__/route.test.ts` | create | Row 18 identity tests |
| `app/api/website/booking/intake/route.ts` | modify | Row 19: refusal before any lookup |
| `app/api/website/booking/intake/__tests__/route.test.ts` | create | Row 19 ordering test (SA Q4 condition) + GET unchanged |
| `docs/v6/V6_API_REFERENCE.md` | modify | `compile-workflow` request: real body, identity from the session |
| `docs/v6/V6_AGENT_CREATION_INTEGRATION_PLAN.md` | modify | §18.2 API 1 request spec: `userId` removed, identity from the session |
| `docs/V2_TEST_PAGE_SCOPE.md` | modify | API Call 1 input line: `userId` removed |
| `docs/workplans/IDENTITY_SWEEP_WORKPLAN.md` | modify (Edit only) | B1/B2 merged (PR #725); this slice's status; B4/B5 in progress |
| `docs/workplans/identity-sweep-slice-b-rest-workplan.md` | create | This workplan |

### Test commands (exact, run from the repository root)

None of these paths contains brackets, so no escaping is needed.

```bash
# The four slice suites
npx jest app/api/generate/input-schema app/api/v6/compile-workflow app/api/v6/generate-semantic-grounded app/api/website/booking/intake/__tests__

# The slice suites plus every related existing suite
npx jest app/api/generate/input-schema app/api/v6 app/api/website/booking app/api/website/__tests__ app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts lib/business-os/__tests__/publicBookingIdentity.guard.test.ts lib/business-os/__tests__/everyClientFacingSurfaceAsksReadiness.guard.test.ts lib/business-os/__tests__/theGatesDoNotContradict.guard.test.ts lib/security/__tests__/testSurfaceRoutes.test.ts scripts/__tests__/check-bos-llm-literals.test.ts

# Typecheck (filter the output to the eight touched route and test files)
rm -rf .next/types && NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json
```

---

## 6. Test plan

One co-located suite per route. Every seam is mocked (`@/lib/auth`, `@/lib/logger`, the provider or
pipeline classes, `@/lib/supabaseServer`), so no test reaches the network.

| Route | Test | Asserts |
|---|---|---|
| 16 | T1 no session | 401 envelope; body never parsed into a provider call (provider mock not called) even with `userId` in the body |
| 16 | T2 signed in, body names another user | 200; analytics attribution `userId` is the session id |
| 16 | T3 invalid prompt | 400; provider not called |
| 17 | T1 no session | 401; `PluginManagerV2.getInstance` and the compiler never called |
| 17 | T2 signed in, body names another user | 200; compiler context `user_id` is the session id; the response workflow is the compiler's |
| 17 | T3 missing IR / invalid IR | 400 each; compiler not called |
| 17 | T4 thrown error in production | 500 with no raw message; development includes `details` |
| 17 | T5 source | no `console.` left in the route file |
| 18 | T1 no session | 401; pathway detection and plugin manager never called |
| 18 | T2 signed in, no `userId` in the body | proceeds (fast-path 200) — the deleted field is no longer required |
| 18 | T3 missing `enhanced_prompt` | 400 |
| 16, 17, 18 | T1b no session + invalid or malformed body (QA EC-2) | 401, nothing downstream called — the session check runs before validation |
| 17 | T6 log content (QA EC-1) | markers planted in the IR goal, data sources, delivery, workflow steps, validation errors/warnings and compile errors/warnings appear in no argument passed to any logger (every level, child loggers and their bindings), on the success, validation-failure, compile-failure and invalid-IR paths |
| 18 | T5 thrown error (SA C1) | 500; production body has neither `details` nor `stack`; development has both |
| 19 | T1 valid body naming a booking, owner and subdomain | 410 refusal; `supabaseServer.from` and the website-page repository never called (SA Q4 condition) |
| 19 | T2 invalid body | 400; no database call |
| 19 | T3 GET by `userId` | 200 `{ success: true, hasIntake: false, template: null }`, no session needed |

Each test that guards a change is mutation-proved: break the route, watch the test go red, restore the
file byte-identically (`cp` + `cmp`), watch it go green.

---

## 7. Task list

- ✅ 1. Workplan (this file)
- ✅ 2. Row 16 route + suite
- ✅ 3. Row 17 route + Pino conversion + suite
- ✅ 4. Row 18 route + suite
- ✅ 5. Row 19 route + suite
- ✅ 6. Docs: V6 API reference, integration plan §18.2, V2 test page scope
- ✅ 7. Sweep workplan status lines (Edit only)
- ✅ 8. Mutation proof, typecheck filtered to touched files, `lint:hooks`, suites
- ✅ 9. SA C1–C3, QA EC-1/EC-2 and the SA optional import removal, with mutation proof (post-review)

---

## 8. Not in this slice / follow-ups

| # | Item | Why not here |
|---|---|---|
| FU-1 | `generate/input-schema` calls `OpenAIProvider` directly with a literal model name (CLAUDE.md rule 5 and § AI Provider Factory) | Model routing change, not identity. Belongs to a provider-factory migration. |
| FU-2 | `generate/input-schema`, `v6/compile-workflow` and `v6/generate-semantic-grounded` validate by hand rather than with Zod (rule 2) | The sweep's non-goals exclude Zod conversion on a security branch; the existing checks are kept unchanged. |
| FU-3 | `LogicalIRCompiler.ts` and `createCompiler` still use `console.*` | Not touched by this slice. |
| FU-4 | `v6/generate-semantic-grounded` passes `config.model` from the body straight to the generator, and the route is `@deprecated` Pipeline B. Its LLM calls are still not attributed to the caller: the session id is now available but is not passed to the generator (SA finding 6). | Pipeline B retirement is tracked in `V6_OPEN_ITEMS.md`; SA ruled not to delete now. |
| FU-5 | The intake POST's remaining body fields (`templateKey`, `responses`) are validated and then unused | The schema is left as it is so an invalid body is still a 400 as before. Deleting the route is the retirement follow-up already named in its comment. |
| FU-6 | `generate/input-schema` logs the raw model reply (`responseText`) when it fails to parse as JSON | Pre-existing, unrelated to identity; a logging-content follow-up. |
| FU-7 | `app/test-plugins-v2/page.tsx:672` still shows a `userId` in the sample body for `generate/input-schema` | Inert: the server ignores it. Client-side sends are a sweep non-goal. |
| FU-8 | `v6/generate-semantic-grounded` debug-logs the full response (`:530`) | Pre-existing; not emitted in production (`info` level). Folded into FU-4 / the Pipeline B deletion (SA finding 6). |

---

## Implementation Notes

**Dev, 2026-12-04.** Implemented as in §4. Points for SA:

| # | Note |
|---|---|
| IN-1 | **Row 19 goes one step past "three lines".** The refusal sits directly after body validation, so it is above the subdomain resolution as well as the booking lookup. Both became unreachable once the refusal moved above them, so they are deleted rather than left as dead code. Without this, a body naming a subdomain would still reach the website-page repository before the refusal, and the SA Q4 test condition (no database call) would hold only for half the inputs. The 400 for an invalid body is unchanged. |
| IN-2 | **F-3:** the compiler context carries `user_id`, but no compiler rule reads it and the emitted workflow does not contain it. The ruling is implemented as written (session id, gate); the T2 test asserts the id the compiler receives, which is where a future rule would read it. The inventory's phrase "embedded in the emitted workflow" can be corrected. |
| IN-3 | **F-4:** `generate-semantic-grounded` is not in `V6_API_REFERENCE.md` or `V6_DEVELOPER_GUIDE.md`; it is documented in the integration plan, `FEATURE_FLAGS.md` and `V2_TEST_PAGE_SCOPE.md`. The two places that listed `userId` as an input were updated. Neither V6 guide documents `userId` for this route. |
| IN-4 | `v6/compile-workflow`: 19 `console.*` calls converted (0 left). Logs carry the user id, agent id, counts, rule name and duration; the IR goal and the validation/compilation error strings are no longer logged (counts only). The 500 for a thrown error now returns `errors: ['Internal server error']` with `details` only in development, instead of the raw message. |
| IN-5 | `v6/generate-semantic-grounded`: the catch's `details` (the raw error message) is now development-only, matching the existing `stack` guard. The OPTIONS allow-headers no longer list `x-user-id`. |
| IN-6 | `generate/input-schema`: the debug log no longer carries the prompt text; it carries the user id and a plugin count. |
| IN-7 | `v6/compile-workflow` imported `WorkflowStep` from `@/lib/agentkit/v4/types/pilot-dsl-types`, a path that no longer exists (a pre-existing TS2307, the only typecheck error in the touched files). It now imports from `@/lib/pilot/types/pilot-dsl-types`, the type `LogicalIRCompiler` itself returns. Type-only; no runtime change. |

### Mutation proof

Each mutation was applied to the route, the suite run, then the route restored with `cp` from a scratch copy and checked with `cmp` (byte-identical every time), and the suite re-run green.

| Mutation | Route | Red | Green (expected) |
|---|---|---|---|
| m16 route reverted to `0f585b30` | input-schema | T1, T2 | T3 (pre-existing check) |
| m16b attribution → `'anonymous'` | input-schema | T2 | T1, T3 |
| m16c gate disabled (`user === undefined`) | input-schema | T1 | T2, T3 |
| m16d prompt check disabled | input-schema | T3 | T1, T2 |
| m17 route reverted to `0f585b30` | compile-workflow | T1, T2, T4, T5 | T3a, T3b (pre-existing checks) |
| m17b `user_id` from `body.userId` | compile-workflow | T2 | the rest |
| m17c `details` unguarded | compile-workflow | T4 | the rest |
| m17d raw message in `errors` | compile-workflow | T4 | the rest |
| m17e missing-IR check disabled | compile-workflow | T3a | the rest |
| m18 route reverted to `0f585b30` | generate-semantic-grounded | T1, T2a, T4 | T2b, T3 |
| m18b gate disabled | generate-semantic-grounded | T1 | the rest |
| m18c required-`userId` check reinstated | generate-semantic-grounded | T2a | the rest |
| m18d `enhanced_prompt` check disabled | generate-semantic-grounded | T3 | the rest |
| m19 route reverted to `0f585b30` (refusal below the lookup) | intake | T1a, T1b | T2, T3, T4, T5 (the GET tests pass on the old route, so the GET is unchanged) |
| m19b a `scheduling_bookings` read reinstated above the refusal | intake | T1a, T1b | the rest |
| m19c subdomain resolution reinstated above the refusal | intake | T1b | the rest |
| m19d a read placed before validation | intake | T1a, T1b, T2 | the rest |
| **Post-review (2026-12-04)** | | | |
| m16e session check moved below the prompt check (EC-2) | input-schema | T1b | T1, T2, T3 |
| m17f session check moved below the IR checks (EC-2) | compile-workflow | T1b; also T6 "invalid IR structure", whose non-vacuity check needs the session-id log line the 400 path no longer emits | the rest |
| m17g `requestLogger.info({ ir: body.ir })` after the body parse (EC-1) | compile-workflow | T6 all four paths | T1–T5 |
| m17h `requestLogger.debug({ workflow })` before the success response (EC-1) | compile-workflow | T6 success path | the rest |
| m17i validation `errors` logged instead of their count (EC-1) | compile-workflow | T6 validation-failure path | the rest |
| m17j compilation `errors` logged instead of their count (EC-1) | compile-workflow | T6 compile-failure path | the rest |
| m18e session check moved below the `enhanced_prompt` check (EC-2) | generate-semantic-grounded | T1b | the rest |
| m18f `details` returned outside development (C1) | generate-semantic-grounded | T5 | the rest |
| m18g `stack` returned outside development (C1) | generate-semantic-grounded | T5 | the rest |

Not mutation-proved, by nature: intake T3 (POST never consults a session) and T4/T5 (GET), which pin unchanged behaviour and are green on the old route by design.

### Verification

| Check | Result |
|---|---|
| New suites | 4 suites, 20 tests, all pass |
| New + related existing suites | 20 suites, 382 tests, all pass (command in the Dev report) |
| `npm run lint:hooks` | exit 0 |
| `tsc --noEmit` (full project, `.next/types` cleared, 8 GB heap) | Ran to completion with diagnostics (no OOM): **1,833** errors in total, **0** in the eight touched route and test files. The first run showed 1,834 / 1 (the pre-existing import fixed in IN-7). |

### Post-review changes (Dev, 2026-12-04)

| Item | Change |
|---|---|
| **C1** | `generate-semantic-grounded` suite T5: `PluginManagerV2.getInstance` rejects; in production the 500 body is exactly `{ success: false, error: 'Failed to generate semantic grounded plan' }` (no `details`, no `stack`, no raw message); in development `details` is the message and `stack` is present. Mutation-proved by m18f (`details` unguarded) and m18g (`stack` unguarded). |
| **C2** | `IDENTITY_SWEEP_WORKPLAN.md`, Edit only: a dated erratum under *Decisions on the open questions* covering the corrected Q2 reasoning, the row-17 "embedded in / stamped into the emitted workflow" wording, and Q4's 404 → 410 change, plus a Change History row. The stale `Status: Planning` line now reads "In progress — see the slice lines below" (SA optional). |
| **C3** | F-5 and §4 Row 19 now state the 404 → 410 change for an unknown site or a booking that is not the named owner's. |
| **EC-2** | T1b in the input-schema, compile-workflow and generate-semantic-grounded suites: no session plus a missing or invalid field, and a malformed JSON body, each return 401 with nothing downstream called. Mutation-proved by m16e, m17f, m18e (the session check moved below the body checks). |
| **EC-1** | compile-workflow T6 (four cases): the logger mock now captures every argument to every level, every `child` call and `createLogger` itself. Markers planted in the IR goal, data sources, delivery, workflow steps, validation errors and warnings, and compile errors and warnings appear in none of them on the success, validation-failure, compile-failure and invalid-IR paths. Each case also asserts the session id IS in the captured text, so an empty capture cannot pass. Mutation-proved by m17g–m17j. |
| SA optional | Unused `intakeRepository` import removed from the intake route, and its now-pointless mock removed from the intake suite. |
| FU-4 / FU-8 | FU-4 now records that row 18's LLM calls are not attributed to the caller; FU-8 added (SA finding 6). |

| Check | Result |
|---|---|
| The four slice suites (command in §5) | 4 suites, **28** tests, all pass (was 20: +1 row 16, +5 row 17, +2 row 18) |
| Slice + related suites (command in §5) | **20 suites, 390 tests, all pass** (was 382) |
| New mutations | 9, all red as expected, every route restored byte-identically (`cp` + `cmp`) and re-run green |
| `tsc --noEmit` (full project, `.next/types` cleared, 8 GB heap) | Completed with diagnostics, no OOM: **1,833** total, **0** in the eight touched route and test files. A scoped run over just those eight files reports 10 errors, all in pre-existing imported files, none in the eight. |
| ESLint, hooks config, on the four route folders | exit 0 |
| ESLint, default config, on the four route folders | 0 errors, 13 warnings, all on unchanged lines (QA counted 14; the removed import was one) |

---

## SA Review Notes

### SA review

**Plan + code review by SA, 2026-12-04** (one pass, on the uncommitted worktree against `0f585b30`)
**Status:** APPROVED WITH CHANGES. QA may proceed in parallel; C1–C3 below must land before RM commits.

The four new suites plus `subdomainOwnerLookup.guard.test.ts` were re-run by SA: 5 suites, 45 tests, all green.

#### Rulings on the questions put to SA

1. **IN-1 (row 19): accepted.** Moving the refusal above *both* lookups is the correct reading of Q4, not scope creep. Q4's condition was "refusal reached with the `supabaseServer` mock never called"; with only the booking lookup moved, the subdomain branch would still reach the website-page repository first, so the condition would hold for half the inputs. Once both lookups sit below an unconditional return they are dead code, and deleting them is required (rule: no dead code), not optional. `templateKey` and `responses` are no longer destructured, so no unused variable is left.
   - **Status code and body, corrected.** For a caller whose booking id matched the named owner, the answer is the same as before: `410 { success: false, error: 'Intake is now completed from the link we email after booking.' }`. It was **not** the same for every caller. An unknown subdomain used to get `404 'Website not found'`, and a booking id not owned by the named owner used to get `404 'Booking not found'`. Both now get the same 410. This is an intended improvement: the answer no longer depends on any stored record. But Q4's phrase "no behaviour change for any caller" and F-5's "changes nothing anyone sees" are not accurate as written (see C3).
   - **No client branches on the status.** Both POST callers (`BookingWidget.tsx:906`, `ProcessFlowSection.tsx:3018`) read only `data.success` and show `data.error`. Neither checks `response.status` or matches the error text, and both are behind a step the GET no longer offers.
   - **GET (row 20): unchanged in behaviour.** The diff on the GET is the file header comment only; the handler body is byte-identical. T4/T5 pass on both the old and the new route (m19), which is the right shape for a "pinned unchanged" test.
   - The 400 envelope (validation `details` included) is unchanged, and validation still happens before the refusal, so a malformed body is still a 400.

2. **Q2 still stands; its reasoning is corrected here.** F-3 and F-4 are verified. `LogicalIRCompiler.compile` copies `user_id` into `CompilerContext` (`:123`); nothing under `lib/agentkit/v6/compiler/` reads it, and the returned `workflow_steps` + `metadata` do not contain it. The compiler is deterministic (no provider call on this path). `generate-semantic-grounded` is not in `V6_API_REFERENCE.md` or `V6_DEVELOPER_GUIDE.md`. **Corrected reasoning, which replaces the reasons in the Q2 row of the sweep workplan (and the Q2 question row's "both are unauthenticated LLM pipelines"):**
   - *Row 17, gate + session id.* The id is not embedded in the output, so this is not an artefact-integrity fix. It is gated because (a) the sweep's invariant is that no request-supplied identity reaches a server-side context object, and `CompilerContext.user_id` is exactly the seam a future rule would read without re-checking where it came from; (b) the route does anonymous server work (plugin manager start-up plus compilation) for any caller on the internet, with no caller to preserve (F-2: zero in-repo callers). It is not an LLM-spend route; the `execute-test` argument is withdrawn.
   - *Row 18, gate + delete the field.* Unchanged: every call runs a multi-phase LLM pipeline, and a required-but-unused identity field is how the next author reinstates it as real.
   - *Why not delete either.* Row 18 is documented as split-flow API 1 in `V6_AGENT_CREATION_INTEGRATION_PLAN.md` §18.2, `FEATURE_FLAGS.md` and `V2_TEST_PAGE_SCOPE.md`, and named in `lib/utils/featureFlags.ts:63`; its deletion is already owned by the `V6_OPEN_ITEMS.md` item "Delete Pipeline B HTTP endpoints", which is the right place for it, not a security sweep. Row 17 is documented in `V6_API_REFERENCE.md` only; it is not on the Pipeline B list, and whether it should exist at all is a V6 question, not an identity one.

3. **Gates: correct in all three routes.**
   - `getUser()` (the remote `auth.getUser()` check in `lib/auth.ts`, not a cookie-only session read) is the first await inside the `try`, before `request.json()`, in `input-schema`, `compile-workflow` and `generate-semantic-grounded`.
   - 401 envelope `{ success: false, error: 'Unauthorized' }` in all three, matching the B1 routes.
   - The session id is the only id used: analytics attribution in row 16, `CompilerContext.user_id` in row 17; row 18 uses none. Body `userId` and `x-user-id` are read nowhere (T2 in rows 16/17 asserts the foreign id appears nowhere in the downstream call).
   - Error details are dev-only in rows 17 and 18. Row 16's 500 never returned details and still does not.
   - **`x-user-id` removal from the CORS allow-list and the `userId` field: breaks no caller.** A search across `app/`, `components/`, `lib/`, `hooks/`, `scripts/`, `public/` and every `.ts/.tsx/.js/.mjs/.json/.sh` in the repo finds no caller of either V6 route; the only hit outside docs is the comment at `featureFlags.ts:63`. The `test-plugins-v2` caller that `V6_PIPELINE_A_MIGRATION.md` Q6 recorded is gone. `archive/public/test-v6.html` is under `archive/`, so it is not served. A cross-origin caller sending `x-user-id` would now fail the preflight, which is intended: no such caller exists, and the header is ignored anyway.

4. **`compile-workflow` Pino conversion: approved.** 0 `console.*` left (T5 pins it). The 19 calls became a module logger plus a `correlationId` child. Logged fields are user id, agent id, plugin/rule/error/warning counts, rule name, step count, deterministic percentage and duration. The IR goal, the IR itself, validation and compilation error strings and the workflow are not logged. Errors are logged as `{ err }`. **IN-7 is type-only and correct:** `lib/agentkit/v4/types/` does not exist on this base, `lib/pilot/types/pilot-dsl-types.ts` exports `WorkflowStep`, and `LogicalIRCompiler.ts:22` imports the same type, so the response type now matches what the compiler returns. It is `import type`, so it has no runtime effect. Note for FU-3: `LogicalIRCompiler.compile` itself still `console.log`s the IR goal. The route no longer does, but the goal still reaches logs through the compiler until FU-3 lands.

5. **Tests and mutation table: good, with one missing failure path (C1).** Every seam is mocked; no test reaches the network. The intake suite's design is right: the booking chain is primed to *find* a booking, so a lookup moved back above the refusal still produces a 410 and is caught only by the never-called assertions, which is exactly what Q4 asked to pin. The mutation set covers the gate, the identity source, the error-detail guard, the reorder (both branches separately: m19b, m19c) and validation order (m19d). Missing: see C1. Minor and not required: no test sends a malformed JSON body without a session to prove 401 precedes the parse. The gate's position makes this true today, and m16c/m18b would not catch a reorder, but T1's "provider/pipeline never called" assertions cover the security-relevant half.

6. **Scope: FU-1 to FU-7 are correctly deferred.** None of them is an identity defect, and the sweep's non-goals exclude Zod conversion (FU-2). FU-2 is a pre-existing gap: the slice adds no new unvalidated input, and it removes one field. **The debug log of the full response in `generate-semantic-grounded` (`:530`) does not belong in this slice.** It is pre-existing; production runs at `info` (`lib/logger.ts:26`), so it is not emitted there; and the route is on the Pipeline B deletion list. Record it as **FU-8**, folded into FU-4 / the Pipeline B deletion. Add to FU-4 that the route's LLM calls are still not attributed to the caller: the session id is now available but is not passed to the generator. These follow-ups currently live only in this workplan. Before this cycle closes, TL should file FU-1, FU-2 and FU-4 (with FU-8) as tracked issues, so they do not become rows that live only here.

7. **Public-repo rule: clean.** Across the diff, the four test files and this workplan there are no project refs, hostnames, local paths, real user ids, key prefixes or emails. The test ids are synthetic (`aaaaaaaa-…`). Nothing describes how to exploit the old behaviour; the intake comment states the outcome ("every well-formed request gets the same answer"). Keep it that way in the PR body and commit messages: describe only the new behaviour.

8. **Doc edits: approved, with one correction (C2).**
   - `IDENTITY_SWEEP_WORKPLAN.md`: B1/B2 → MERGED (PR #725) is verified on `0f585b30` (merge commit `2dd1186e`), and ticking B1/B2 is correct. The new status line and the B4/B5 "in progress" notes are accurate. The existing `**Status:** Planning — not yet SA-reviewed, no code written` line above them is stale (pre-existing); optionally reword it to "In progress — see slice lines below".
   - `V6_API_REFERENCE.md`: the old entry described a different route (`workflow`/`dryRun`/execute); the new request and response match `CompileWorkflowRequest`/`CompileWorkflowResponse` exactly, and "does not execute" is correct.
   - `V6_AGENT_CREATION_INTEGRATION_PLAN.md` §18.2 and `V2_TEST_PAGE_SCOPE.md`: correct and minimal. The note that older samples in the plan still send `userId` is the right way to handle them without a wider rewrite.

#### Changes required before commit

| # | Change | Priority |
|---|---|---|
| C1 | `generate-semantic-grounded` suite: add a test that a thrown pipeline error (e.g. `PluginManagerV2.getInstance` rejecting) returns 500 with neither `details` nor `stack` in production, and with `details` in development, like compile-workflow T4. IN-5 is the only behaviour change in the slice with no test, and nothing in the table goes red if `details` is unguarded again. Mutation-prove it (unguard `details` → red). | Medium |
| C2 | `IDENTITY_SWEEP_WORKPLAN.md`: add a dated erratum pointing to this review. It must cover (i) the corrected Q2 reasoning (finding 2), (ii) inventory row 17 and the `:212` / `:1521` notes, which say the id is "embedded in / stamped into the emitted workflow", and (iii) Q4's "no behaviour change for any caller", which should read "no change for any caller that reaches it; unknown-booking/unknown-site answers move from 404 to the same 410" (finding 1). Use a Change History row plus a one-line note under the Q2/Q4 table. Edit only; do not rewrite the file. | Low |
| C3 | This workplan: correct F-5 ("changes nothing anyone sees") and §4 Row 19 so that they state the 404 → 410 change for unknown subdomain / non-matching booking, as in finding 1. | Low |

#### Optimisation suggestions (non-blocking)

- `app/api/website/booking/intake/route.ts:11` imports `intakeRepository` and never uses it (pre-existing). Remove it while you are in the file.
- `generate-semantic-grounded` never logs the session user id after the gate. Adding `userId: user.id` to one info line would make its runs attributable in logs, as compile-workflow's are.
- `V6_API_REFERENCE.md` and `V6_AGENT_CREATION_INTEGRATION_PLAN.md` have no `Last Updated` header (pre-existing). Not for this slice.

**Code approved for QA: Yes** (conditions C1–C3 before RM).

---

## QA Testing Report

### QA report

**QA, 2026-12-04.** Uncommitted worktree, compared against the base commit.
**Verdict: PASS.** No bug found. Two test gaps recorded as edge cases (EC-1, EC-2), not blocking. SA's C1 to C3 are still owed before RM. QA's run started before C1 landed, so C1's new test is not in these counts.
**Test mode:** full · **Strategy:** A/B (Jest, every seam mocked) plus a QA behaviour probe run on both the branch and the base · **Focus:** api, security · **Skipped:** e2e (no UI change), live server (none of the four routes has a signed-in browser caller that can be clicked through; see the callers row) · **Input source:** TL prompt.

**How base was measured.** The base commit was extracted with `git archive` into a scratch folder outside every worktree (not a git checkout), with `node_modules` linked through a temporary junction. The junction was deleted afterwards, and the shared `node_modules` was confirmed intact. QA's mutations ran on a byte-identical scratch copy of the branch, so SA's parallel runs never saw a mutated file. Each file was restored with `cp` and checked with `cmp`, and all four route files were finally `cmp`-identical to the worktree. The worktree was not modified, apart from this section.

#### Counts

| Run | Result |
|---|---|
| The four new suites | 4 suites, **20 / 20** pass |
| Related (`app/api/website`, `app/api/v6`, `app/api/generate*`, `app/api/agents`) | **30 suites, 392 tests, all pass** |
| Wide, branch (`app/api`, `lib/agentkit/v6`, `lib/business-os/__tests__`, `lib/security`, `components`, `hooks`) | 682 suites: 15 failed / 667 passed · 13,370 tests: 59 failed |
| Wide, base, same paths | 678 suites: 15 failed / 663 passed · 13,350 tests: 59 failed |
| Delta | **0 new failures.** The failing-suite set and the failing-test names are identical by `diff` (15 / 15 suites, 60 / 60 `●` lines). The whole delta is +4 suites and +20 tests, all passing. The 15 are pre-existing: the quarantine/guard class, `publicEndpointsAreThrottled` (Windows), and three `lib/agentkit/v6` compiler/IR suites that fail on base too. |
| `eslint` on the 8 touched route and test files | 0 errors. 14 warnings, all on unchanged lines (`any`, the unused `intakeRepository` import SA already flagged) |
| `console.*` in `v6/compile-workflow` | **0** (base: 19). The other three routes: 0 before and 0 after |

#### Behaviour checks (QA probe, the same inputs run on the branch and on base)

| Check | Branch | Base | Result |
|---|---|---|---|
| 16 `input-schema`: no session, victim id in the body **and** `x-user-id` | 401 `{success:false,error:'Unauthorized'}`. Provider, prompt loader and analytics were never constructed | 200, LLM called, attribution = victim id | ✅ |
| 16: signed in, victim id in the body and the header | 200. Attribution = session id; no log carries the prompt or the victim id | attribution = victim id; prompt logged | ✅ |
| 16: signed in, no `userId` | attribution = session id | `'anonymous'` | ✅ |
| 17 `compile-workflow`: no session, victim id in the body and the header | 401. Plugin manager, `createCompiler` and `compile` never called; 0 log lines | 200, compiled, `user_id` = victim id | ✅ |
| 17: signed in, victim id in the body and the header | 200. Compiler `user_id` = session id | victim id | ✅ |
| 17: log content (sentinels planted in the IR goal, data sources, delivery, workflow step, validation errors, warnings, compile errors) | **No sentinel in any log line** on the success, validation-failure, compile-failure, thrown-error and bad-IR paths; 0 `console` calls | goal, warnings and errors logged via `console` | ✅ |
| 17: thrown error in production | 500 `{success:false,errors:['Internal server error']}` | raw message | ✅ |
| 17: missing / invalid IR | 400, same bodies as base | same | ✅ unchanged |
| 18 `generate-semantic-grounded`: no session, victim id in the body and the header | 401. Plugin manager and pathway detection never called | 200, pipeline ran | ✅ |
| 18: signed in, body **without** `userId` | 200, fast path | 400 "Missing required field: userId" | ✅ |
| 18: signed in, body with a foreign `userId` | 200, id absent from the response | same | ✅ |
| 18: thrown error in production | 500 with no `details` and no `stack` | `details` = raw message | ✅ (the behaviour is right. The test for it is SA's C1) |
| 18: OPTIONS allow-headers | `Content-Type, Authorization` | `…, x-user-id` | ✅ |
| 19 intake POST, owner-id shape and subdomain shape (the BookingWidget body), booking found | 410, body **byte-identical to base**, **0** database, repository or owner-resolver calls | 410 after 1–2 lookups | ✅ |
| 19: unknown booking / unknown site | 410 (same body) and 0 database calls | 404 "Booking not found" / "Website not found" | ✅ intended. This is SA finding 1 / C3. Neither caller reads the status |
| 19: invalid body / malformed JSON / ProcessFlowSection shape (`userCode` with an empty `subdomain`) | 400 / 500 / 400, identical to base, 0 database calls | same | ✅ unchanged (the last one is a pre-existing 400 on both) |
| 19: POST consults a session | never | never | ✅ |
| 20 intake GET: 12 inputs (`userId` valid and invalid, none, subdomain with services-only on, off and no block, unknown owner, page missing, `user_code` found and missing, resolver throws, subdomain plus `userId`) | **All 12 identical to base**: status, body, and every repository and query argument | — | ✅ |

#### QA mutations (beyond Dev's table)

| # | Mutation | Suite result | Verdict |
|---|---|---|---|
| q1 | row 16: fall back to the `x-user-id` header when there is no session | T1 red | caught |
| q2 | row 16: attribution from the body `userId` | T2 red | caught |
| q3 | row 16: gate moved after body parsing and the prompt check | **all green** | **survives**. The probe shows a no-session missing prompt now gets 400 instead of 401, and malformed JSON gets 500 (EC-2) |
| q4 | row 17: compiler `user_id` from the `x-user-id` header | T2 red | caught |
| q5 | row 17: log the IR (goal, IR) after the gate | **all green** | **survives**. The probe shows the goal, data sources and delivery in the logs (EC-1) |
| q5b | row 17: debug-log the compiled workflow | **all green** | **survives**. The probe shows the goal and step content in the logs (EC-1) |
| q6 | row 17: reintroduce one `console.debug` | T5 red | caught |
| q7 | row 17: gate moved after the IR checks | **all green** | **survives**. No-session missing IR gets 400 instead of 401 (EC-2) |
| q8 | row 18: header fallback | T1 red | caught |
| q9 | row 18: `X-User-Id` back in the allow-headers (mixed case) | T4 red | caught |
| q10 | row 18: gate moved after the `enhanced_prompt` check | **all green** | **survives**. No-session missing prompt gets 400 instead of 401 (EC-2) |
| q11 | row 19: a booking read placed after the log line, before the 410 | T1a, T1b red | caught |
| q12 | row 19: 404 when a subdomain is supplied | T1b red | caught |
| q13 | row 20 GET: `hasIntake: true` for an owner id | T4 red | caught |
| q14 | row 20 GET: unknown site gets 400 instead of 404 | T5 red | caught |

#### Callers

No dependency on what was removed. Searched `app/`, `components/`, `lib/`, `hooks/`, `scripts/`, `tests/`, `.github/` and `supabase/`:
- **Row 16 `userId`:** the only in-app caller, the wizard step, sends `prompt` and `plugins` from a signed-in page. The test-page sample body still lists a `userId` (FU-7); it is ignored by the server.
- **Rows 17 and 18 `userId` and `x-user-id`:** no in-repo caller. The only mention is a comment in the feature-flags module. No middleware or allow-list names any of the four routes.
- **Row 19 POST:** both callers read only `data.success` and `data.error`. Neither checks the status code or the error text, and both sit behind a step the unchanged GET never offers.
- **Guard tests:** the subdomain-owner guard still passes; the GET keeps its `findBySubdomainAny(` call.
- **Entitlements:** the diff imports nothing from the entitlements module, so `test:bos-entitlements` is not triggered.

#### Issues found

**Bugs (must fix before commit):** none.

**Edge cases (nice to fix, non-blocking):**
1. **EC-1. Log content in `v6/compile-workflow` is not pinned.** IN-4 and SA finding 4 state that the IR and the workflow are never logged, and QA's probe confirms it today. But nothing in the suite fails if someone logs them: q5 and q5b survive, and T5 only bans `console.*`. Suggested test: capture the mocked logger's calls on the success, validation-failure and compile-failure paths, and assert that a sentinel planted in the IR goal, the step content and the error strings appears in none of them. Severity: Low.
2. **EC-2. Gate-before-parse is not pinned in rows 16–18.** §4 says the gate runs "before the body is read", and that is true today. But q3, q7 and q10 move the gate below the body checks and every suite stays green, because each T1 sends a *valid* body. The effect of such a regression: a caller with no session and a bad body gets a 400 or 500 instead of a 401. There is no downstream call and no spend. SA noted the same gap as minor (finding 5). Suggested fix: in each T1, add a case with no session and an invalid body (missing prompt, missing IR, missing `enhanced_prompt`), and assert 401. Severity: Low.

**Performance issues:** none. The gate adds one session verification, which is cached per cookie, before work that is already far more expensive.

#### Final status

- [x] All acceptance criteria tested and passing. The happy path and the failure paths (401, 400, 500, 410) are covered on every route.
- [ ] Ready for commit, **pending SA's C1 to C3**. EC-1 and EC-2 are optional and may be folded into C1's pass.

---

## Commit Info

*(RM)*

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-04 | Created | Scope rows 16–19, SA rulings Q1/Q2/Q4 quoted, re-verified facts F-1 to F-6, files, test plan. |
| 2026-12-04 | Code complete | Rows 16–19 implemented; 19 `console.*` converted in `v6/compile-workflow`; 4 suites / 20 tests added, 17 mutations recorded; docs updated. Awaiting SA code review. |
| 2026-12-04 | SA review | APPROVED WITH CHANGES. IN-1 accepted (404→410 for unknown site/booking recorded); Q2 stands with corrected reasoning; gates, Pino conversion and IN-7 approved; FU-8 added. C1 (row 18 error-detail test), C2 (sweep-workplan erratum), C3 (F-5/§4 wording) before commit. |
| 2026-12-04 | QA | PASS, no bug. New suites 20/20; related 30 suites / 392 tests green; wide regression branch vs base: identical failure set (15 suites, 59 tests), delta +4 suites / +20 tests, all passing. Behaviour probe on branch and base: rows 16–18 401 with no downstream call; session id used for row 16 attribution and the row 17 compiler `user_id`; row 18 accepts a body without `userId`; row 19 POST refuses with 0 database calls on both body shapes, with a 410 body byte-identical to base; all 12 GET inputs identical to base. 15 QA mutations: 10 caught, 5 survive, recorded as EC-1 (compile-workflow log content not pinned) and EC-2 (gate-before-parse not pinned). Both Low and non-blocking. |
| 2026-12-04 | Post-review changes (Dev) | SA C1 (row 18 error-detail test T5), C2 (sweep-workplan erratum + Change History row), C3 (F-5 and §4 Row 19 state the 404 → 410 change); QA EC-2 (T1b in rows 16–18: no session + invalid or malformed body → 401) and EC-1 (compile-workflow T6: no IR, workflow or compiler-message content in any logger argument on four paths); unused `intakeRepository` import removed; FU-4 extended, FU-8 added. 9 new mutations, all caught. Slice suites 4 / 28 tests; slice + related 20 suites / 390 tests, all pass. Full `tsc`: 1,833 total, 0 in touched files. |

# Workplan: The client's own message on the "Client wrote back" card

> **Last Updated**: 2026-12-11

**Developer:** Dev
**Requirement:** Owner request, ClickUp 1gaepaw148e (no separate requirement MD; scope from TL brief)
**Branch:** `fix/chat-coverage-batch` (current folder branch, by instruction)
**Date:** 2026-12-11
**Status:** Code Complete (not typechecked, not built, tests written but not run, by instruction)

## Overview

The `client_reply_waiting` card shows the client's words only when the receptionist's
optional `decision.quote` was filled. 8 of 19 rows in the last 30 days had none, so the
owner saw a subject and no message. This change stores the client's actual email body
(already fetched at step6) in a new nullable column and shows it on the card. A second
part, added mid-task, makes the card tell the whole story and the one next step.

## Analysis Summary

| Area | What it touches |
|---|---|
| Agent plans | `draftClientReplies.steps.json`, `draftClientRepliesOutlook.steps.json`: step11 and step13 write `client_message` from `{{full_message.emails.0.body}}`; step8 makes `quote` required |
| DB | `crm_activities.client_message text NULL`, additive |
| Write path | Catalog field `activities.client_message` (writable, optional on create); `MutateExecutor` `activities.create` cleans it (quoted history, signature, 2000-char cap) |
| Read path | `definitions.ts` `client_reply_waiting` selects it into `GapItem.clientMessage`, plus `agentActedAt` (the newest row's `created_at`) |
| Route | `app/api/business-os/gaps/route.ts` passes both fields through (the list is written field by field) |
| Card | `needsYouPresenter.ts` (words, next step, story, hint), `NeedsYouItemCard.tsx` (next-step line, clamped words with "Show all", reply band that can stay open), `NeedsYouCard.tsx` (primary "Send the reply" on a waiting draft) |
| Copy | en / he / es, no em dash, Hebrew gender-neutral |

## Implementation Approach

**Why a column and not `description`.** `definitions.ts` splits `description` on the first
blank line (quote, then note). A full email body has blank lines, so it would break the split.
A separate nullable column needs no parsing and leaves every old row exactly as it was: the
card falls back to `quote` when `client_message` is NULL.

**Verbatim, not an LLM copy.** The value is the step6 fetch itself. Gmail already strips the
quoted thread at fetch (`strip_quoted_reply: true`); Outlook does not, so the write path cleans
it for both, generically (no plugin name in shared code). Cleaning lives in one pure helper,
`lib/business-os/mail/clientMessage.ts`.

**Deploy-order safety.** Both the read and the write tolerate the column being absent
(PostgREST `PGRST204` / `42703`): the gap read retries without `client_message`, and the
repository insert retries without it. Without this, deploying the code before the migration
would hide every client-reply card and fail every receptionist write.

**Reaching live agents.** Installed agents run `agents.pilot_steps`. `planVersion` is an FNV
hash of the whole steps JSON, so any edit (including the new field) marks every install stale.
`install.ts`'s `refreshPlan` rewrites it when the owner next opens the agents list, and
`scripts/refresh-installed-agent-plans.ts` (via `refreshInstalledPlans` in
`lib/business-os/automations/planRefresh.ts`) rewrites all installs after the deploy is Ready.

**"Quote required" does less than it looks.** The pilot validator (`lib/pilot/AIOutputValidator.ts`)
checks only a per-property `required: true`, never the top-level `required` array, and the
prompt builder (`StepExecutor` I3) shows the model property descriptions, not that array. So
`quote` was added to the array as asked, and its description now opens with "REQUIRED", which
is the part the model actually reads. A per-property `required: true` was deliberately NOT
used: after one failed repair it throws, the scatter's `continueOnError` drops the message,
and the owner gets no card at all.

**Card states (`client_reply_waiting`).**

| State | Next step | Primary | Reply hint |
|---|---|---|---|
| Answered from the card | "You replied {date}. Mark it handled when the conversation is done." | none | unchanged |
| Agent drafted, not answered | "The agent wrote a reply to {name}. Check it and send it." | "Check and send" (SA review: it opens the draft, it does not send), opens the reply band, which stays visible | "Written by the agent from your service list. Check it before sending." |
| Agent handed over | "The agent could not answer this. {reason}. Reply to {name} yourself." | none (the box sends) | "A suggested start" only when a holding reply exists |
| Old row, no agent | no next-step line | none | unchanged |

Story: "{name} wrote {date} → the agent drafted a reply {date} / passed it to you {date} → you replied {date}", only the steps that happened.

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `supabase/migrations/20261158_crm_activity_client_message.sql` | create | additive column |
| `supabase/SQL Scripts/20261158_crm_activity_client_message_rollback.sql` | create | rollback |
| `scripts/precheck-crm-activity-client-message.sql` | create | pre-check |
| `scripts/check-crm-activity-client-message-migration.sql` | create | checker |
| `lib/business-os/mail/clientMessage.ts` | create | cleaning helper |
| `lib/business-os/catalog/catalog.ts` | modify | field + optionalFields |
| `lib/business-os/catalog/catalog.generated.ts` | modify | column entry (hand-added; regenerate after apply) |
| `lib/plugins/definitions/business-os-plugin-v2.json` | modify | advertised field (generator) |
| `lib/business-os/bizql/mutate/MutateExecutor.ts` | modify | clean on create |
| `lib/repositories/CRMActivityRepository.ts` | modify | insert type + absent-column retry |
| `lib/business-os/automations/agents/draftClientReplies*.steps.json` | modify | write field, quote required |
| `lib/business-os/gaps/types.ts`, `definitions.ts` | modify | read into GapItem |
| `app/api/business-os/gaps/route.ts` | modify | pass-through |
| `lib/business-os/gaps/needsYouPresenter.ts` | modify | card copy and states |
| `components/business-os/insight/NeedsYouItemCard.tsx`, `NeedsYouCard.tsx` | modify | render |
| `lib/business-os/translations/{en,he,es}.ts` | modify | copy |
| tests (see below) | create | focused Jest, not run |

## Task List

- ✅ Step 1: Migration, rollback, pre-check, checker (not applied)
- ✅ Step 2: Cleaning helper
- ✅ Step 3: Catalog, generated column list, plugin definition
- ✅ Step 4: Write path (MutateExecutor, repository fallback)
- ✅ Step 5: Agent plans (both providers)
- ✅ Step 6: Read path (definitions, types, route)
- ✅ Step 7: Presenter, card components, translations
- ✅ Step 8: Jest tests (written, not run)

## Deploy order

1. Apply 20261158 (pre-check, apply, checker).
2. Merge and deploy.
3. Run `scripts/refresh-installed-agent-plans.ts` (dry run, then `--apply`).
4. Regenerate `catalog.generated.ts` from the live schema to confirm the hand-added entry.

## SA Review Notes

## SA Code Review

**Code Review by SA — 2026-12-11**
**Status:** Approved with conditions (deploy items 1 and 2). Covers fix 2 (client message on the card) and, in its own subsection, fix 1 (Gmail reply goes to the owner).

### Deploy order: code ahead of the migration
- Card read (`definitions.ts`, `client_reply_waiting`): retries without `client_message` on that column's 42703/PGRST204 only. Cards keep showing. OK.
- Activity insert (`CRMActivityRepository.create`): same narrow retry; the receptionist row is not lost. OK.
- Chat defaults: `activities.displayFields` does not include `client_message`, so ordinary chat reads never name it. OK.

### Code Review Comments
1. `lib/business-os/catalog/catalog.generated.ts:748` — hand-added ahead of the live column. Anyone running `npm run catalog:generate` before 20261158 is applied will silently drop it and leave the semantic catalog naming a column the physical catalog lacks. Condition: apply 20261158 before (or in the same sitting as) the merge, as the Deploy order above says, then regenerate and confirm no diff. — Priority: Medium (condition)
2. `lib/plugins/definitions/business-os-plugin-v2.json` — hand-edited generated file. The edits match the generator's pattern and the catalog field order (after `source_draft_id`), but the only proof is `lib/business-os/catalog/__tests__/plugin-drift.test.ts`. Condition: QA runs it; if it fails, regenerate with `scripts/generate-business-os-plugin.ts` rather than patching by hand. — Priority: Medium (condition)
3. `lib/business-os/catalog/catalog.ts:4265` — `client_message` is now a chat-selectable and chat-filterable field. Before the migration, a planner that explicitly selects it fails that one query (no retry on the BizQL path). Closed by item 1's apply order; no code change needed if that order holds. — Priority: Low
4. `lib/business-os/catalog/catalog.ts:4265` — `writable: true` and listed in `activities.create.optionalFields`, so a chat user can write a "client message" on a manual note that the card will then present as the client's words. Consider keeping it agent-only (kernel consumer) in a later pass. — Priority: Low
5. `components/business-os/insight/NeedsYouCard.tsx:2619` — with a waiting draft, the primary reads "Send the reply" but only scrolls to the reply band. Matches the plan and the comment; a label like "Check and send" would say what the press does. Style only, not blocking. — Priority: Low

### Checked and fine
- Agent plans: `client_message` is passed on both `reply_drafted` and `reply_needs_owner` writes, Gmail and Outlook alike; `{{full_message.emails.0.body}}` is the field the prompt already reads (Outlook converts HTML to text in the executor). An unresolved template or an empty body becomes NULL (`cleanClientMessage`). `quote` added to `required` is consistent across both plans. Plans reach production through the deploy plus `refresh-installed-agent-plans.ts`, as listed.
- `cleanClientMessage` names no provider; bottom-post safety rule kept; capped at 2000.
- `isMissingColumnError` names the column, so other missing-column errors stay real failures.
- i18n: all 10 new keys present in en, he and es. No em dash in the new copy.
- Pino only, `user_id` on every read, no new entitlements import, no LLM call added.
- Migration is additive, nullable, no default, no RLS change; rollback, pre-check and checker are read-only and able to fail. Number 20261158 is free on `main`.

### Fix 1: Gmail reply addressed to the owner (ClickUp 1gaepaw148e)

**Verdict:** Approved.

- `lib/server/gmail-plugin-executor.ts:1033-1037` — skips `DRAFT`, prefers non-`SENT`, falls back to the newest non-draft. `format=minimal` does return `labelIds`.
- Other callers: the only in-repo caller of `reply_to_email` by thread is `app/api/business-os/gaps/reply/route.ts`. Neither receptionist plan uses `reply_to_email` (they use `create_draft`). User-built agents that reply by thread change only where the newest message was the owner's own `SENT` mail, which used to address the reply back to the owner (`threadedReplyParts` replies to Reply-To/From with no self-exclusion). So the change is a fix for every caller, not a regression.
- Leftover, Low: a thread holding only the owner's own sent mail still falls back to it and so still replies to the owner. Pre-existing; consider refusing in that case in a later pass. A test for that fallback would also be worth adding.

### Code Approved for QA: Yes, with conditions 1 and 2 above handled at deploy and test time.

## QA Testing Report

**QA — 2026-12-11**
**Test mode:** full
**Strategy used:** A (Jest unit + source guards) and B (Jest with mocked Supabase for the repository fallback). Option D not done: this session has no browser tool.
**Focus:** api, ui, schema
**Skipped:** manual browser check (no browser available to QA; dev servers were listening on :3000 and :3001). `npm run build` not run, by instruction.
**Input source:** TL prompt
**Covers:** fix 1 (Gmail reply to the client) and fix 2 (client message on the card). Migration 20261158 is NOT applied.

### Test Coverage
| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| Fix 1: reply by thread skips the agent's DRAFT | ✅ | Pass | `google-mail.test.ts` "answers the client, never the agent draft" |
| Fix 1: skips the owner's own SENT mail | ✅ | Pass | "skips the owner own sent reply" |
| Fix 1: draft-only thread refuses | ✅ | Pass | "a thread holding only a draft has nothing to answer" |
| Fix 2: body cleaned (quoted history, signature, 2000 cap, unresolved template -> NULL) | ✅ | Pass | `clientMessage.test.ts` |
| Fix 2: both agent plans write `client_message`, `quote` required | ✅ | Pass | `theReceptionistStoresTheClientsMessage.guard.test.ts` |
| Fix 2: insert works without the column (PGRST204/42703 retry, other columns stay errors) | ✅ | Pass | `CRMActivityRepository.clientMessage.test.ts` |
| Fix 2: card read works without the column | ⚠️ | Not tested | `definitions.ts` retry exists, but no test drives it (see Edge Cases) |
| Fix 2: story line, next step, "Check and send", hint per state | ✅ | Pass | `theReplyCardTellsTheWholeStory.test.ts` + existing NeedsYou card render/guard suites |
| Fix 2: plugin JSON matches generator (SA condition 2) | ✅ | Pass | `plugin-drift.test.ts` green; `catalog-drift.test.ts` green |
| Copy: en/he/es keys, no em dash | ✅ | Pass | 0 em dashes in added lines; gaps/insight copy guards green |
| Live card for Tal Omer | ❌ | Not done | no browser |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **No test for the card read fallback** — `lib/business-os/gaps/definitions.ts` `client_reply_waiting` retries without `client_message` on a missing column, but no test proves it. Since the code is meant to ship ahead of the migration, this is the path most likely to matter. — Severity: Low
2. **Owner-only thread still replies to the owner** (SA leftover) — no test for the "only SENT mail left" fallback in `gmail-plugin-executor.ts`. Pre-existing behaviour. — Severity: Low

### Test Outputs / Logs
- New tests (9 suites incl. google-mail): `Test Suites: 9 passed, 9 total; Tests: 149 passed`
- Related suites (gaps, insight components, gaps routes incl. reply, contact drawer, scheduling, automations, mail, repositories, plugin-drift, mutationOrSelect, everySenderPassesTheGate, sessionStages): `Test Suites: 225 passed; Tests: 3116 passed`
- Catalog, bizql, leads, i18n, business-os root, lib/server: `Test Suites: 174 passed; Tests: 3316 passed, 34 skipped`
- Typecheck: full `tsc --noEmit` with an 8 GB heap finished (1717 pre-existing errors repo-wide, no V8 crash); **0 errors in the touched/new files**.
- `npm run lint:hooks`: clean (exit 0).
- Entitlements suite not run: the diff imports nothing from `lib/business-os/entitlements/`.

### Final Status
- [x] All tested criteria pass — ready for commit, subject to SA deploy conditions (apply 20261158 before or with the merge, then regenerate the catalog) and the manual card check not done here
- [ ] Issues found — Dev must address before commit

## Commit Info

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Plan and implementation in one pass, per TL brief |
| 2026-12-11 | SA conditions | Waiting-draft primary renamed "Check and send"; `client_message` set only on the agent write path (chat writes are dropped) |

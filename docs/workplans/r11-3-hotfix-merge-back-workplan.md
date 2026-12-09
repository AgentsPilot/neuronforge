# Workplan: R11.3 — The hotfix path and the merge-back

> **Last Updated**: 2026-12-08

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R11**, slice **R11.3** (SA's split C-6). It writes RM's part in a hotfix (lifecycle §6.1, R11-FR23): cut `hotfix/<slug>` from `production`, open the hotfix PR into `production`, tag and publish the hotfix Release after the approver's merge and the post-deploy verify, and merge the fix back into `main` the same day through a `merge-back/<slug>` branch (C-1), never with `production` as a PR head. The commands go into a new section 10 of [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md), which reuses R11.2's shared reads (R-1 to R-6), its conventions and its refusals. The RM file gains the hotfix keywords; lifecycle §3, §5.1, §6 and §6.1 take C-1's wording; the existing Jest guard is extended to the new blocks. **This PR runs no hotfix and makes no GitHub write** beyond RM's normal PR. Today the C-11 ruleset gate refuses a hotfix as it refuses a release, because R2 is not done.

**Developer:** Dev
**Requirement:** [R11_RELEASE_PROCEDURE_REQUIREMENT.md](/docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md): R11-FR23, with R11-FR5, R11-FR7, R11-FR12, R11-FR16 to R11-FR22, R11-FR24 to R11-FR26 as they apply to a hotfix; AC-8 and the RV-2 note; SA review C-1, C-5, C-10, C-11
**Previous slice:** R11.2, PR #770, merged 2026-12-08 as bb55036 ([workplan](/docs/workplans/r11-2-release-runbook-workplan.md))
**Branch:** `feature/r11-3-hotfix-merge-back`, cut by RM from `origin/main` bb55036 (contains R11.1 #762 and R11.2 #770)
**Date:** 2026-12-08
**Status:** Code complete. SA approved the workplan with SA-R3-1 to SA-R3-10, all applied. SA's code review asked for SA-C3-1 to SA-C3-3, all fixed. QA found QA-H-1 to QA-H-5, all fixed ([Dev Implementation](#dev-implementation)). QA's re-check found QA-H-6 and QA-H-7 (Low, guard only), both fixed as a class. In the final guard round, SA-C3-4 to SA-C3-7 and QA's notes N-6, N-7 and N-9 are in, and SA approved them. QA re-check 3 found QA-H-8 (Low, guard only), now fixed together with N-10. Waiting for QA to re-run X-1, X-2 and the two guards

## Contents

- [Approved scope](#approved-scope)
- [Out of scope, by slice](#out-of-scope-by-slice)
- [Analysis Summary](#analysis-summary)
- [Implementation Approach](#implementation-approach)
- [The runbook](#the-runbook)
- [Refusals (hotfix)](#refusals-hotfix)
- [The RM agent file](#the-rm-agent-file)
- [Other documentation changes](#other-documentation-changes)
- [Files to Create / Modify](#files-to-create--modify)
- [Tests to Add or Change](#tests-to-add-or-change)
- [Read-only checks before code-complete](#read-only-checks-before-code-complete)
- [Acceptance criteria: in this PR or live](#acceptance-criteria-in-this-pr-or-live)
- [GitHub writes](#github-writes)
- [Commit plan for RM](#commit-plan-for-rm)
- [Task List](#task-list)
- [Points for SA to rule](#points-for-sa-to-rule)
- [SA Review Notes](#sa-review-notes)
- [Dev Implementation](#dev-implementation)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## Approved scope

From the requirement (approved, C-1 to C-12 folded in). Barak answered B-1 on 2026-12-07: "Yes, four slices", and on 2026-12-08: "Yes, start R11.3".

- **§0:** "R11.3 | The hotfix path and the merge-back (C-1), the §6.1 wording; AC-8"
- **§7:** "R11.3 | R11-FR23: the hotfix path and the merge-back (C-1); the §6.1 wording; AC-8 | R11.2 | 🟢 Docs and procedure"
- **R11-FR23 — RM's part in a hotfix:**
  - "**Branch:** RM creates `hotfix/<slug>` from the current `origin/production`, as it creates feature branches at kickoff."
  - "**PR:** after the usual gates (SA review, QA, the user has seen the diff), RM opens the PR into `production` with labels `hotfix` and the group label (`bug` or `security`). It is never put on auto-merge. The approver merges it with a merge commit."
  - "**Tag and Release:** after the approver confirms the post-deploy verify, RM follows R11-FR16 to R11-FR22 with the hotfix branch head in place of the release SHA. The tag is the day's CalVer (with a suffix if a release already went out that day), and the Release title says it is a hotfix. Its notes list only the fix."
  - "**Merge back the same day (C-1), never with `production` as the PR head.** With the up-to-date rule (R4) the head must contain `main`'s tip, which `production` never does while `main` holds unreleased work; "Update branch" or a conflict fix would then have to write to `production`, which the ruleset refuses and R11-FR25 forbids. Instead: RM cuts `merge-back/<slug>` at the hotfix's `production` merge commit, merges `origin/main` into it (Dev resolves any non-trivial conflict, and SA reviews), then opens a PR into `main` labelled `release` (excluded from notes), through the normal `main` checks, and it is merged with a **merge commit, never squash**. That makes the hotfix merge commit an ancestor of `main`, so `production...main` stays true (§5.3) and the next release's merge is clean. Never force-push any branch. §6.1 is reworded to match; L15 ("merged back by PR the same day") still holds."
  - "**The hotfix branch and the `merge-back/<slug>` branch** are deleted after the merge back."
- **C-1** (SA requirement review): "Hotfix merge-back must not use `production` as the PR head (R11-FR23, §6.1). … Rule: cut `merge-back/<slug>` at the hotfix's `production` merge commit, merge `origin/main` into it (Dev resolves any non-trivial conflict, and SA reviews), then open a PR into `main` labelled `release` and merge it with a **merge commit, never squash**. … Reword §6.1 to match. L15 ("merged back by PR the same day") still holds."
- **AC-8:** "The hotfix procedure (R11-FR23) is reviewed by SA. At the first real hotfix: the tag is on its merge commit, its Release lists only the fix, and the merge-back PR (from `merge-back/<slug>`, merged with a merge commit, C-1) is opened the same day and excluded from the next release's notes."
- **RV-2 note** (under AC-8): "GitHub reads `.github/release.yml` at the target ref, not the default branch. A hotfix cut from `production` before the first release has merged `release.yml` into `production` gets ungrouped notes; R11.3 must say so, or have the first release land before any hotfix."
- **R11-FR7 / C-10, the hotfix line:** "A hotfix while a draft release is open: R11-FR5 stops and the TL decides. If the hotfix goes first, the draft is closed and re-cut after it, so version order follows `production` order."
- **SA's R11.2 optimisation suggestions marked "For R11.3, not here":** "at step 1, a check that `production`'s tree equals the tree of `merge-base(production, release SHA)`, which catches a missing hotfix merge-back before the release merges rather than at step 8"; "the RM file still calls hotfix branches `fix/…`, while the lifecycle uses `hotfix/*`".

What that means here:

1. **Runbook section 10, "Hotfix and merge-back"**, replacing today's "Not yet" section: the trigger order, the five hotfix keywords and their blocks (cut, open, publish, merge-back, close), the conflict path, the RV-2 note and the first-real-hotfix (AC-8) checklist. It reuses R-1 to R-6, the tag-absent read, the comment filter and the §9 rollback blocks.
2. **Step 1c gains SA's merge-base tree check**, so a release cannot be cut while a hotfix is not merged back.
3. **`.claude/agents/release-manager.md`:** the hotfix row ("R11.3 adds your steps") becomes the five hotfix keywords; `fix/` is no longer described as the hotfix branch; `merge-back/<slug>` is named as the one other branch that reaches `main`.
4. **`team-leader.md`:** the one-line release pointer also covers the hotfix order.
5. **DEVELOPMENT_LIFECYCLE.md:** §3 (diagram and branch table), §5 pointer, §5.1 (the hotfix date), §6 (the hotfix row), §6.1 (C-1's wording), the R11 row ("R11.3 done (PR #TBD)"), Change History.
6. **RELEASE_SMOKE_RUNBOOK.md:** the step-7 header for a hotfix (HX-12), so RM's publish check can match QA's report.
7. **The requirement:** the R11.2 row closed, the R11.3 row, Status, AC-8's in-PR half, the RV-2 note answered, Change History.
8. **The guard** `tests/release-runbook.guard.test.ts`: G-cases extended to the hotfix and merge-back blocks (no new file, no new job).

---

## Out of scope, by slice

Nothing below is dropped.

| Item | Where |
|---|---|
| Moving the hotfix's issue to *Released* (lifecycle §6.1 "Its issue moves to *Released* at that point"), the "Released in" comment, the customer list | R11.4 (after R1 and R5). The hotfix publish step says "skipped until R11.4", as step 8 does |
| Running a hotfix, the baseline, or any release | Live, on the TL's trigger. Needs R2 (the C-11 gate refuses until then) |
| The `production` ruleset: merge commits only, 1 approval (R2, L19) | Barak; DO plans. R11.3 only reads it |
| Replacing the merge queue on `main` with *require branches to be up to date* | R4. The merge-back works with either (HX-3) |
| The RM file's merge-queue text, which R4 makes stale | R4 or R12 (requirement, Integration Points). R11.3 does not rewrite it |
| The full TL hotfix sequence and issue steps in the agent files | R12. R11.3 adds one TL pointer only |
| A hotfix rehearsal | Suggested follow-up for R18 (F-1 below), not a change to R18's scope here |
| A `vercel.json` entry so `hotfix/*` and `merge-back/*` get no Preview build | F-2, if SA wants it (same as R11.2's RB-10 for `release/*`) |

---

## Analysis Summary

Read 2026-12-08, read-only (GET and GraphQL queries; method names, counts and short SHAs only; no actor, login or ID field).

| Fact | Source | Effect on R11.3 |
|---|---|---|
| `main` has **no ruleset**: `rules/branches/main` returns 0 rules. The repo's only ruleset is named `production` | `rules/branches/main`; `rulesets` (name, target, enforcement only) | `main` is guarded by classic branch protection, which the REST rules read cannot see |
| Classic protection on `main` (pattern `main`): 7 required checks, **strict (up to date) on**, approving reviews required with a count of 0, force-push off, linear history off | `branches/main/protection`; GraphQL `branchProtectionRules` (pattern and booleans only) | A merge commit is allowed on `main`. The merge-back PR must contain `main`'s tip at merge time, which the queue handles (HX-3) |
| **Merge queue on `main`: method `MERGE`**, strategy `ALLGREEN`, min 1, max merge 5, max build 5, 0 entries now. `production` has no queue | GraphQL `mergeQueue(branch:)` configuration | The queue lands a PR with a merge commit, so the merge-back keeps the hotfix merge commit as an ancestor of `main` |
| #770's merge bb55036 has **2 parents, the second is the PR head** 753e649, subject "Merge pull request #770 …"; `compare/753e649...main` is `ahead`. #762 likewise: 9fcc15f, 2 parents, second = 7f13376, `ahead` | `pr view` (head, merge SHA); `commits/<sha>` (parent count, subject prefix); compare | Confirms the queue's `MERGE` method keeps the PR head on `main`'s history. A merge-back landed through the queue keeps the hotfix merge commit as an ancestor of `main` |
| `production` head 323a30d (committed 2026-12-06 09:21 UTC). `production...main`: `ahead`, main ahead 88, behind 0. Merge base of `production` and `main` is 323a30d, and its tree equals `production`'s tree | `commits/production`; compare (`ahead_by`, `behind_by`, `merge_base_commit.commit.tree.sha`) | The merge-base tree check for step 1c (HX-9) passes today. The compare response carries the merge base's tree, so it costs one read |
| **`.github/release.yml` is absent on `production`** (`.github` listing at `production`: 0 matches) and present on `main` (1) | `contents/.github?ref=…`, name filter only | **RV-2 is live today:** any hotfix before the first release gets ungrouped notes (HX-6) |
| 0 open PRs into `production`; 0 CalVer tags; 0 Releases; 0 `hotfix/` branches; 0 `merge-back/` branches | `pr list`; `git/matching-refs` (counts); `releases` | No baseline yet, so a hotfix publish today would have no previous tag (HX-7) |
| Labels `bug`, `hotfix`, `release`, `security` exist | `label list` (names only) | `gh pr edit --add-label` (which fails on a missing label) works for both hotfix labels and the merge-back label |
| Effective `production` rules: deletion, non_fast_forward, pull_request, required_status_checks. Merge methods merge, squash, rebase; approvals 0; up-to-date off; 10 required checks | `rules/branches/production` (types, methods, counts) | R-4 prints `REFUSED`. A hotfix is refused today exactly as a release is (HX-8) |
| No rule applies to a `hotfix/…` or `merge-back/…` name (0 rules each) | `rules/branches/hotfix%2Fprobe`, `rules/branches/merge-back%2Fprobe` (read only; no branch exists) | RM can create both through the API; nothing but our own refusals guards them (SA-6's `release/*` ruleset follow-up could cover them too) |
| Repo: public; merge commit, squash and rebase all allowed; auto-merge allowed; update-branch allowed; `delete_branch_on_merge` off | `repos/{owner}/{repo}` named fields | Squash is possible at repo level, so the merge-back's merge method must be checked after the fact (H8a) and, if SA agrees, before (HX-3). RM deletes both branches itself |
| Every workflow runs on `pull_request: [main, production]` | `.github/workflows/*.yml` | The hotfix PR (into `production`) and the merge-back PR (into `main`) both get CI |
| `vercel.json` disables deployment only for `gh-readonly-queue/**` | file | `hotfix/*` and `merge-back/*` pushes get a Preview build: harmless, F-2 |
| The R11.2 guard as merged: G-4 forbids `/merges` and `graphql`, allows a ref write only on `refs/heads/release/` and a DELETE only on `git/refs/heads/release/`; G-5b expects exactly 3 `gh release create`; G-7 requires every literal `--add-label` to be in `release.yml`'s exclude list (`hotfix` is not, on purpose: SA-1); G-8 expects exactly 2 comment reads; G-11 expects exactly 3 blocks that read scratch files | `tests/release-runbook.guard.test.ts` | Every one of these must be extended, not loosened, for the hotfix blocks ([Tests](#tests-to-add-or-change)) |
| GitHub's "merge a branch" endpoint (`POST repos/{owner}/{repo}/merges`, `base`, `head`, `commit_message`): 201 with the new merge commit; 204 when the base already contains the head; 404 when either is missing; 409 on a merge conflict (also on an unavailable repository); 422 on validation | GitHub REST docs | The merge-back can merge `main` into `merge-back/<slug>` with no local ref (C-5). The block decides by **read-back**, not by status code, and prints nothing from the response, which carries author and committer fields (HX-1) |
| The five CRLF files this slice edits are still CRLF here: `release-manager.md`, `team-leader.md`, DEVELOPMENT_LIFECYCLE.md, the requirement, RELEASE_SMOKE_RUNBOOK.md. `RELEASE_RUNBOOK.md` and the guard are LF | `file` | CRLF edits use the node read → replace (exactly one match) → temp → rename script |
| In this agent session, a single Bash command that names `git/commits` or `git/matching-refs` **inside a loop or a compound command** was refused by the worktree guard; the same reads as plain single commands ran | this session | Read-only checks at implementation are run one command at a time. It does not affect the runbook, which RM runs from a file |

---

## Implementation Approach

1. **One section, not a second runbook.** The hotfix is lifecycle §6.1 inside the same release procedure, so it goes in RELEASE_RUNBOOK.md section 10, which today says "Hotfix: R11.3 adds RM's steps". Section numbers 1 to 12 stay as they are (the RM file, the lifecycle and G-12 cite them).
2. **Reuse before writing.** The hotfix uses R-1 (date), R-2 (previous live tag), R-3 (version free), R-4 (ruleset gate), R-5 (notes, stripped), R-6 (public-text check), the two-line tag-absent read, the pinned comment filter, and the §9 rollback blocks unchanged. New blocks exist only where the check genuinely differs from a release (HX-13): a hotfix PR's head is `hotfix/<slug>`, its title is a Conventional Commit subject, its version is chosen after the merge, and its notes must hold exactly one line, the fix.
3. **Keywords** in the RB-11 convention: `hotfix-cut`, `hotfix-open`, `hotfix-publish`, `hotfix-merge-back`, `hotfix-close`. The fix itself is an ordinary feature cycle (Dev, SA, QA, the user sees the diff) on `hotfix/<slug>`; RM commits and pushes it as at any end of cycle.
4. **Writes stay on the API (C-5).** New writes, each with a read-back:

   | Write | How | Read-back |
   |---|---|---|
   | Hotfix branch | `POST git/refs` `refs/heads/hotfix/<slug>` at `production`'s head SHA read in the same block | the ref equals that SHA |
   | Hotfix PR | `POST pulls` base `production`, head `hotfix/<slug>`, not a draft; `gh pr edit --add-label hotfix`, then the group label | not draft, base, head and head SHA, labels exactly `hotfix` plus `bug` or `security`, no auto-merge |
   | Hotfix tag and Release | `gh release create <v> --target <merge SHA> --title "<v> — Hotfix" --latest`, right after the tag-absent read | tag type `commit` at the merge SHA; name; latest; exactly one note line, naming the hotfix PR |
   | Merge-back branch | `POST git/refs` `refs/heads/merge-back/<slug>` at the hotfix's `production` merge commit | the ref equals the merge SHA |
   | `main` into it | `POST merges`, base `merge-back/<slug>`, head = `main`'s SHA read in the same block, output silenced | `main`'s SHA and the hotfix merge SHA are both ancestors of the branch head |
   | Merge-back PR | `POST pulls` base `main`, head `merge-back/<slug>`; `gh pr edit --add-label release` | base, head and head SHA, label `release`, no auto-merge yet |
   | Merge into `main` | RM's normal path (`release-manager.md` § Merging the PR), on Barak's OK (HX-3) | H8a: the merge commit has 2 parents; the hotfix merge SHA is an ancestor of `main` |
   | Branch deletes | `DELETE git/refs/heads/hotfix/<slug>` and `…/merge-back/<slug>` | each count 0 |

   The only local git is the feature-cycle work on `hotfix/<slug>` (and, on a conflict, on `merge-back/<slug>`), in a dedicated worktree, through RM's existing kickoff and end-of-cycle procedures. Those commands live in the RM file, not the runbook, so G-4 keeps the runbook free of `git push` (HX-2, HX-10).
5. **Never `production` as a PR head, never a force-push, never a write to `production`.** The merge-back PR's head is `merge-back/<slug>`; the guard pins it (G-14).
6. **Public text.** Every body passes R-6. The merges API response (author, committer, email fields) is never printed (`--silent`). The hotfix PR title comes from the brief and is checked for an at-sign and a vercel-app host before the write. A `security` hotfix names the area, not the hole, while the repo is public (HX-15).
7. **CRLF files** are edited later by node: read as UTF-8, assert the old text occurs exactly once, replace, write a temp file in the same folder, check it is non-empty and has no lone `\n`, rename over the original. After all edits, `git diff --stat` equals `git diff --stat --ignore-space-at-eol`, and `file` still says CRLF. No existing file is rewritten with the Write tool.

---

## The runbook

**File:** `docs/runbooks/RELEASE_RUNBOOK.md` (LF, edited in place)

### Changes outside section 10

| Where | Change | Why |
|---|---|---|
| Overview, "Not here" | Drop "the hotfix path (R11.3)"; the first paragraph lists the hotfix and the merge-back among what the runbook covers | R11-FR26 |
| Overview, "Today this runbook refuses every release" | "every release and every hotfix" | HX-8 |
| Contents | "10. Not yet" → "10. Hotfix and merge-back" | — |
| §1 table | One row: "— Hotfix (lifecycle §6.1) — RM, Dev, approver — the order in runbook §10" | SA-8 |
| §2, "Writes go through the API, and only these" | Add: create `refs/heads/hotfix/<slug>` at `production`'s head; open the hotfix PR; create `refs/heads/merge-back/<slug>` at the hotfix merge commit; merge `main` into it with the merges endpoint; open the merge-back PR; delete the two branches. Add: "The fix itself, and a merge-back conflict fix, are feature-cycle work in a dedicated worktree (RM file)" | C-5, HX-2 |
| §5 step 1c | One read replaces the `ahead_by` read: `compare/production...$FULL` gives `ahead_by` and the merge base's tree; a second read gives `production`'s tree; refuse unless they are equal: `REFUSED: production holds changes the release SHA lacks (a hotfix not merged back?)` | HX-9 |
| §8, "Released issues" | Unchanged ("skipped until R11.4"); the released-issues line moves out of "Not yet", which section 10 replaces | — |
| §9, first paragraph | One sentence: "For a hotfix PR, run H6a with `ROLLBACK='yes'` in place of step 8a; everything after it is the same" | HX-14 |
| §11 | The hotfix rows of [Refusals (hotfix)](#refusals-hotfix); "Step 1: production holds changes the release SHA lacks" | AC-8 |
| Change History | One row | — |

The step-1c check, as it will be written (the rest of 1c is unchanged):

```bash
cmp="$(gh api "repos/{owner}/{repo}/compare/production...$FULL" --jq '"\(.ahead_by) \(.merge_base_commit.commit.tree.sha)"')" || { echo "NOT READ"; exit 1; }
read -r ahead mbtree <<< "$cmp"
ptree="$(gh api 'repos/{owner}/{repo}/commits/production' --jq .commit.tree.sha)" || { echo "NOT READ"; exit 1; }
[ "$ahead" -ge 1 ] || { echo "REFUSED: NOTHING TO RELEASE"; exit 1; }
[ "$mbtree" = "$ptree" ] || { echo "REFUSED: production holds changes the release SHA lacks (a hotfix not merged back?)"; exit 1; }
```

Why the tree of the merge base and not `behind_by` = 0: after the first release, `production`'s head is the previous release's merge commit, which is never on `main`, so a correct release SHA is always behind `production` by one commit. The merge base is the previous release SHA, and step 8a already proved its tree equals that merge commit's. A hotfix that was not merged back leaves `production`'s tree different from the merge base's; once merged back, the merge base is the hotfix merge commit itself.

### Section 10 — Hotfix and merge-back

| Sub | Title | Holds | Requirement |
|---|---|---|---|
| 10.1 | When it runs | Lifecycle §6 (a hotfix is for when `main` holds unreleased work that must not ship); the trigger order below | §6, §6.1 |
| 10.2 | `hotfix-cut` | H1a | R11-FR23 branch, R11-FR5, FR7 hotfix line |
| 10.3 | `hotfix-open` | H3a to H3c | R11-FR23 PR |
| 10.4 | Not RM's | Migrations, settings, the merge (approver); the step-7 verify (QA, approver), with the hotfix header | R11-FR15 |
| 10.5 | `hotfix-publish` | H6a to H6c, between them R-1, R-3, R-2, R-5, R-6 | R11-FR16 to FR22 via FR23 |
| 10.6 | `hotfix-merge-back` | H7a to H7d | C-1 |
| 10.7 | A merge-back conflict | Prose: who resolves it and how, never a force-push | C-1, HX-2 |
| 10.8 | `hotfix-close` | H8a, H8b | FR23 last bullet, AC-8 |
| 10.9 | Before the first release (RV-2) | The ungrouped-notes warning | RV-2 |
| 10.10 | First real hotfix (AC-8) | The live checklist, with the read for each | AC-8 |

#### 10.1 Trigger order

| # | Point | Who | TL's trigger and what the brief must carry |
|---|---|---|---|
| H1 | Cut `hotfix/<slug>` from `production` | RM | `RM hotfix-cut`. Brief: the slug (lowercase kebab-case); the approver; the reason (incident or issue number). If a release PR is open: the TL's decision (HX-5) |
| H2 | The fix | Dev, SA, QA, the user | The feature cycle on `hotfix/<slug>`, in a worktree RM sets up from it (RM file). RM commits and pushes as at any end of cycle; never to `production` |
| H3 | Open the PR into `production` | RM | `RM hotfix-open`. Brief: the workplan with SA ✅ and QA ✅; Barak's OK to open; the approver; that the approver can watch the 30 minutes after the merge; the group label (`bug` or `security`); the PR title (the Conventional Commit subject) |
| H4 | Migrations and Production settings before the merge; merge with a merge commit | Approver (settings planned by DO, set by the user) | — |
| H5 | Post-deploy verify, 30-minute watch | QA, approver | `QA release-smoke production`, naming the hotfix PR |
| H6 | Tag, Release | RM | `RM hotfix-publish`. Brief: the PR number; the slug; the approver's confirmation that the verify passed, all four conditions; the migrations applied; the flags confirmed |
| H7 | Merge back, the same day | RM | `RM hotfix-merge-back`. Brief: the hotfix PR number, the slug, the version; Barak's OK to open and merge the merge-back PR |
| H8 | Clean up | RM | `RM hotfix-close` once the merge-back PR has merged. Brief: both PR numbers, the slug |
| — | Rolled back | Approver rolls back; RM records | `RM release-rolled-back` naming the hotfix PR: runbook §9 with H6a in place of 8a (HX-14). No merge-back until the TL routes a follow-up |

#### 10.2 `hotfix-cut`

Before H1a: R-4 must print `OK` (HX-8) and R-2 must print `PREVIOUS LIVE TAG` (HX-7: the baseline must already be on `production`'s head, or it would later land on the hotfix merge commit).

```bash
# H1a: nothing else in flight, the names free, then hotfix/<slug> at production's head, then the read-back
set -uo pipefail
SLUG='<slug>'
[[ "$SLUG" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "REFUSED: the slug is not lowercase kebab-case"; exit 1; }
open="$(gh pr list --base production --state open --limit 100 --json number --jq length)" || { echo "NOT READ"; exit 1; }
[ "$open" = 0 ] || { echo "REFUSED: $open PR(s) into production open; the TL decides which goes first"; exit 1; }
h="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/hotfix/$SLUG" --jq '[.[] | select(.ref == "refs/heads/hotfix/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$SLUG" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$h" = 0 ] && [ "$m" = 0 ] || { echo "REFUSED: hotfix/$SLUG or merge-back/$SLUG already exists"; exit 1; }
PROD="$(gh api 'repos/{owner}/{repo}/commits/production' --jq .sha)" || { echo "NOT READ"; exit 1; }
gh api --method POST 'repos/{owner}/{repo}/git/refs' -f ref="refs/heads/hotfix/$SLUG" -f sha="$PROD" --jq .object.sha || { echo "BRANCH NOT CREATED: stop"; exit 1; }
got="$(gh api "repos/{owner}/{repo}/git/ref/heads/hotfix/$SLUG" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
[ "$got" = "$PROD" ] && echo "HOTFIX BRANCH OK: hotfix/$SLUG at production $PROD" || { echo "BRANCH MISMATCH: $got"; exit 1; }
```

**A release PR is open** (HX-5): H1a refuses and RM tells the TL. If the TL decides the hotfix goes first, the brief names the draft: RM closes it with the existing "Re-cut: delete the old branch" block (§5), then runs H1a again. That release is later cut **afresh** at step 1, R-3 not skipped, so it takes a new version after the hotfix's.

**Report:** the branch and the SHA. The TL routes the fix; RM sets up the worktree from `origin/hotfix/<slug>` (RM file).

#### 10.3 `hotfix-open`

R-4 must print `OK` again. Then:

```bash
# H3a: the branch holds production and something more; the migrations; the notes config
set -uo pipefail
SLUG='<slug>'
open="$(gh pr list --base production --state open --limit 100 --json number --jq length)" || { echo "NOT READ"; exit 1; }
[ "$open" = 0 ] || { echo "REFUSED: another PR into production is open"; exit 1; }
cmp="$(gh api "repos/{owner}/{repo}/compare/production...hotfix/$SLUG" --jq '"\(.ahead_by) \(.behind_by) \(.files | length)"')" || { echo "NOT READ"; exit 1; }
read -r ahead behind files <<< "$cmp"
[ "$behind" = 0 ] || { echo "REFUSED: production moved since the cut ($behind commits); stop and tell the TL"; exit 1; }
[ "$ahead" -ge 1 ] || { echo "REFUSED: nothing on hotfix/$SLUG"; exit 1; }
[ "$files" -lt 300 ] || { echo "REFUSED: 300 or more files; a hotfix this size is a release"; exit 1; }
echo "== migrations added (filename order)"
gh api "repos/{owner}/{repo}/compare/production...hotfix/$SLUG" --jq '[.files[] | select(.status == "added") | .filename | select(startswith("supabase/migrations/"))] | sort | .[]' || { echo "NOT READ"; exit 1; }
HEAD="$(gh api "repos/{owner}/{repo}/git/ref/heads/hotfix/$SLUG" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
cfg="$(gh api "repos/{owner}/{repo}/contents/.github?ref=$HEAD" --jq '[.[] | select(.name == "release.yml")] | length')" || { echo "NOT READ"; exit 1; }
[ "$cfg" = 1 ] && echo "notes config on the hotfix head: present" || echo "notes config on the hotfix head: ABSENT: the hotfix notes will not be grouped (RV-2, runbook section 10.9); tell the TL"
echo "HOTFIX HEAD: $HEAD (ahead of production by $ahead)"
```

H3b builds `body-hotfix-<slug>.md` and stops, as step 1e does: `## Hotfix` (slug, full head SHA, the reason as `#<n>`), `## Migrations to apply before the merge` (H3a's list, "checker: see R17" on each, or "None"), `## Production settings needed` and `## Flags to flip` (names only, from the hotfix workplan's sections, or "None"). Then R-6.

```bash
# H3c: the hotfix PR, its two labels, the read-back. After R-6 printed R-6 OK on body-hotfix-<slug>.md.
set -uo pipefail
SLUG='<slug>'; HEAD='<hotfix head SHA>'; GROUP='<bug|security>'; TITLE='<Conventional Commit subject>'
W="${TMPDIR:-/tmp}/release-work"
case "$GROUP" in bug) LABELS='bug,hotfix' ;; security) LABELS='hotfix,security' ;; *) echo "REFUSED: the group label must be bug or security"; exit 1 ;; esac
case "$TITLE" in *@*|*vercel*|"") echo "REFUSED: the title is empty or holds an at-sign or a vercel host"; exit 1 ;; esac
PR="$(gh api --method POST 'repos/{owner}/{repo}/pulls' -f base=production -f head="hotfix/$SLUG" -f title="$TITLE" -F body=@- --jq .number < "$W/body-hotfix-$SLUG.md")" || { echo "PR NOT CREATED: stop"; exit 1; }
gh pr edit "$PR" --add-label hotfix || { echo "LABEL NOT ADDED: stop"; exit 1; }
gh pr edit "$PR" --add-label "$GROUP" || { echo "LABEL NOT ADDED: stop"; exit 1; }
got="$(gh pr view "$PR" --json isDraft,baseRefName,headRefName,headRefOid,labels,autoMergeRequest --jq '"draft \(.isDraft); base \(.baseRefName); head \(.headRefName) \(.headRefOid); labels \([.labels[].name] | sort | join(",")); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end)"')" || { echo "NOT READ"; exit 1; }
want="draft false; base production; head hotfix/$SLUG $HEAD; labels $LABELS; auto-merge absent"
[ "$got" = "$want" ] && echo "HOTFIX PR #$PR OK" || { echo "PR MISMATCH: $got"; exit 1; }
```

The PR opens **ready**, not as a draft: no Staging step records on it before the merge (HX-11). **Report:** the PR number and its required checks' state. Never on auto-merge; the approver merges it with a merge commit.

#### 10.4 Not RM's

The approver applies migrations and has each listed Production setting set before the merge (§7, step 5's rule), then merges with a merge commit. QA runs `release-smoke production` with the merge SHA once the Production deployment is Ready; its report header names `hotfix/<slug> at <full hotfix head SHA>` where a release names `release/<v> at <full release SHA>` (RELEASE_SMOKE_RUNBOOK.md §5, HX-12).

#### 10.5 `hotfix-publish`

```bash
# H6a: the hotfix PR, its merge commit, the trees, the step-7 report, the date for R-1, the notes config.
# ROLLBACK: empty here; "yes" only on the rollback path (runbook section 9), where the brief's rollback statement replaces the step-7 report.
set -uo pipefail
PR='<n>'; SLUG='<slug>'; ROLLBACK=''
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
pr="$(gh pr view "$PR" --json state,baseRefName,headRefName,headRefOid,mergeCommit --jq '"\(.state) \(.baseRefName) \(.headRefName) \(.headRefOid) \(.mergeCommit.oid // "none")"')" || { echo "NOT READ"; exit 1; }
read -r state base head SHA MERGE <<< "$pr"
hl="$(gh pr view "$PR" --json labels --jq '[.labels[].name] | index("hotfix") != null')" || { echo "NOT READ"; exit 1; }
[ "$state" = MERGED ] && [ "$base" = production ] || { echo "REFUSED: NOT MERGED INTO production ($state into $base)"; exit 1; }
[ "$head" = "hotfix/$SLUG" ] && [ "$hl" = true ] || { echo "REFUSED: not the hotfix/$SLUG PR, or no hotfix label"; exit 1; }
on="$(gh api "repos/{owner}/{repo}/compare/production...$MERGE" --jq .status)" || { echo "NOT READ"; exit 1; }
case "$on" in identical|behind) ;; *) echo "REFUSED: merge commit not on production ($on)"; exit 1 ;; esac
mc="$(gh api "repos/{owner}/{repo}/git/commits/$MERGE" --jq '"\(.parents | length) \(.parents[1].sha // "none") \(.tree.sha)"')" || { echo "NOT READ"; exit 1; }
read -r np p2 mtree <<< "$mc"
htree="$(gh api "repos/{owner}/{repo}/git/commits/$SHA" --jq .tree.sha)" || { echo "NOT READ"; exit 1; }
[ "$np" = 2 ] && [ "$p2" = "$SHA" ] || { echo "REFUSED: not a merge commit of the hotfix branch (parents $np)"; exit 1; }
[ "$mtree" = "$htree" ] || { echo "REFUSED: TREES DIFFER"; exit 1; }
if [ "$ROLLBACK" = yes ]; then
  echo "step-7 report: replaced by the approver's rollback statement in the brief"
else
  gh api "repos/{owner}/{repo}/issues/$PR/comments?per_page=100" --paginate --jq '.[] | select(.author_association == "OWNER" or .author_association == "MEMBER")
    | (.body | sub("^[[:space:]]+"; "")) as $b
    | if ($b | startswith("Release smoke: step 7,")) and ($b | contains("'"$SHA"'")) and ($b | contains("'"$MERGE"'")) then "step7 \($b | contains(", GREEN, exit 0"))" else empty end' > "$W/c8-hotfix-$SLUG.txt" || { echo "COMMENTS NOT READ"; exit 1; }
  last="$(tail -n 1 "$W/c8-hotfix-$SLUG.txt")"
  [ "$last" = "step7 true" ] || { echo "REFUSED: no GREEN step-7 report"; exit 1; }
fi
date="$(gh api "repos/{owner}/{repo}/commits/$MERGE" --jq .commit.committer.date)" || { echo "NOT READ"; exit 1; }
cfg="$(gh api "repos/{owner}/{repo}/contents/.github?ref=$MERGE" --jq '[.[] | select(.name == "release.yml")] | length')" || { echo "NOT READ"; exit 1; }
[ "$cfg" = 1 ] && echo "notes config on the merge commit: present" || echo "notes config on the merge commit: ABSENT: the notes will not be grouped (RV-2); say so in the report"
echo "HOTFIX CHECKS OK: hotfix $SHA, merge $MERGE, merged at $date. Next: R-1 with AT set to that instant, then R-3"
```

**The version** (HX-4): R-1 with `AT` = the merge commit's date, which gives the Israel day the fix reached `production`; then R-3, which adds `.2`, `.3` … when that day's version is taken by a tag, a `release/` branch or a release PR. Then R-2 (previous live tag) and R-5 with `TARGET` = the merge SHA.

H6b builds `release-<v>.md` (header: hotfix SHA, merge SHA on `production`, "Hotfix PR: #<n> (its step-7 report is on it)", then `applied-<v>.md`, then the notes) and refuses unless the notes hold **exactly one** `* ` line and it names `#<n>`: "notes list only the fix". It uses the G-11 scratch-file loop. Then R-6.

```bash
# H6c: the tag is still absent; tag and publish in one call, then read back. After R-6 printed R-6 OK.
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; MERGE='<merge SHA>'
W="${TMPDIR:-/tmp}/release-work"
t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$V" --jq '[.[] | select(.ref == "refs/tags/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$t" = 0 ] || { echo "REFUSED: tag $V already exists"; exit 1; }
gh release create "$V" --target "$MERGE" --title "$V — Hotfix" --notes-file "$W/release-$V.md" --latest || { echo "RELEASE CREATE FAILED: stop"; exit 1; }
ref="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V" --jq '"\(.object.type) \(.object.sha)"')" || { echo "NOT READ"; exit 1; }
rel="$(gh release view "$V" --json tagName,name,isDraft,isPrerelease --jq '"\(.tagName)|\(.name)|\(.isDraft)|\(.isPrerelease)"')" || { echo "NOT READ"; exit 1; }
latest="$(gh api 'repos/{owner}/{repo}/releases/latest' --jq .tag_name)" || { echo "NOT READ"; exit 1; }
body="$(gh release view "$V" --json body --jq '"vercel-app \(.body | test("vercel[.]app")); at-sign \(.body | test("@")); note lines \([.body | split([10] | implode)[] | select(startswith("* "))] | length); naming the hotfix PR \([.body | split([10] | implode)[] | select(startswith("* ")) | select(test("#'"$PR"'([^0-9]|$)"))] | length)"')" || { echo "NOT READ"; exit 1; }
url="$(gh api "repos/{owner}/{repo}/releases/tags/$V" --jq .html_url)" || { echo "URL NOT READ"; exit 1; }
echo "tag: $ref; release: $rel; latest: $latest; $body"
[ "$ref" = "commit $MERGE" ] && [ "$rel" = "$V|$V — Hotfix|false|false" ] && [ "$latest" = "$V" ] && [ "$body" = "vercel-app false; at-sign false; note lines 1; naming the hotfix PR 1" ] && [ -n "$url" ] && echo "HOTFIX RELEASE OK: $url" || { echo "RELEASE MISMATCH: stop"; exit 1; }
```

No branch is deleted here: both go at `hotfix-close`. Flags: handed to the TL for DO, as at step 8. Released issues: "skipped until R11.4". **Report:** version, tag, Release URL, merge SHA, the notes-config line, and "next: `hotfix-merge-back`, today".

#### 10.6 `hotfix-merge-back`

```bash
# H7a: the hotfix is merged and published, then merge-back/<slug> at its production merge commit, then the read-back
set -uo pipefail
PR='<hotfix PR>'; SLUG='<slug>'; V='vYYYY.MM.DD'
[[ "$SLUG" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "REFUSED: the slug is not lowercase kebab-case"; exit 1; }
pr="$(gh pr view "$PR" --json state,baseRefName,headRefName,mergeCommit --jq '"\(.state) \(.baseRefName) \(.headRefName) \(.mergeCommit.oid // "none")"')" || { echo "NOT READ"; exit 1; }
read -r state base head MERGE <<< "$pr"
[ "$state" = MERGED ] && [ "$base" = production ] && [ "$head" = "hotfix/$SLUG" ] || { echo "REFUSED: not the merged hotfix/$SLUG PR into production"; exit 1; }
name="$(gh release view "$V" --json name --jq .name)" || { echo "REFUSED: no Release $V (run hotfix-publish first)"; exit 1; }
[ "$name" = "$V — Hotfix" ] || { echo "REFUSED: Release $V is [$name]; a rolled-back hotfix is not merged back (runbook section 10.1)"; exit 1; }
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$SLUG" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
p="$(gh pr list --head "merge-back/$SLUG" --state all --limit 20 --json number --jq length)" || { echo "NOT READ"; exit 1; }
[ "$m" = 0 ] && [ "$p" = 0 ] || { echo "REFUSED: merge-back/$SLUG or a PR from it already exists"; exit 1; }
gh api --method POST 'repos/{owner}/{repo}/git/refs' -f ref="refs/heads/merge-back/$SLUG" -f sha="$MERGE" --jq .object.sha || { echo "BRANCH NOT CREATED: stop"; exit 1; }
got="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$SLUG" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
[ "$got" = "$MERGE" ] && echo "MERGE-BACK BRANCH OK at the hotfix merge $MERGE" || { echo "BRANCH MISMATCH: $got"; exit 1; }
```

```bash
# H7b: merge main into merge-back/<slug> through the API, then read back. On a conflict nothing is written.
set -uo pipefail
SLUG='<slug>'; MERGE='<hotfix merge SHA>'
MAIN="$(gh api 'repos/{owner}/{repo}/commits/main' --jq .sha)" || { echo "NOT READ"; exit 1; }
gh api --method POST 'repos/{owner}/{repo}/merges' -f base="merge-back/$SLUG" -f head="$MAIN" -f commit_message="Merge main into merge-back/$SLUG" --silent || { echo "NOT MERGED: a conflict (HTTP 409) or another error. Nothing was written to merge-back/$SLUG. Stop and tell the TL (runbook section 10.7)"; exit 1; }
a="$(gh api "repos/{owner}/{repo}/compare/$MAIN...merge-back/$SLUG" --jq '"\(.status) \(.behind_by)"')" || { echo "NOT READ"; exit 1; }
b="$(gh api "repos/{owner}/{repo}/compare/$MERGE...merge-back/$SLUG" --jq .status)" || { echo "NOT READ"; exit 1; }
[ "$a" = "ahead 0" ] && { [ "$b" = ahead ] || [ "$b" = identical ]; } && echo "MERGE-BACK BRANCH HOLDS main $MAIN AND the hotfix merge $MERGE" || { echo "MERGE-BACK MISMATCH: main [$a] hotfix [$b]"; exit 1; }
```

The block decides by the two ancestry reads, not by the status code: a 201 (a new merge commit) and a 204 (the branch already held `main`) both pass them; a 409, 404 or 422 makes `gh` exit non-zero and nothing was written. `--silent` because the response carries author and committer fields. H7b may be run again after a conflict fix or when `main` has moved: each run is one more merge of `main` into the branch, never a force.

H7c builds `body-merge-back-<slug>.md` and stops: `## Merge back` ("Hotfix `<v>` (#<hotfix PR>) merged into `production` as `<merge SHA>`. This PR brings it into `main` (lifecycle §6.1). Merged with a merge commit, never squash. Labelled `release`, so it is left out of release notes."). Then R-6.

```bash
# H7d: the merge-back PR, its label, the read-back. After R-6 printed R-6 OK on body-merge-back-<slug>.md.
set -uo pipefail
SLUG='<slug>'; V='vYYYY.MM.DD'
W="${TMPDIR:-/tmp}/release-work"
HEAD="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$SLUG" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
PR="$(gh api --method POST 'repos/{owner}/{repo}/pulls' -f base=main -f head="merge-back/$SLUG" -f title="chore(release): merge back hotfix $V" -F body=@- --jq .number < "$W/body-merge-back-$SLUG.md")" || { echo "PR NOT CREATED: stop"; exit 1; }
gh pr edit "$PR" --add-label release || { echo "LABEL NOT ADDED: stop"; exit 1; }
got="$(gh pr view "$PR" --json isDraft,baseRefName,headRefName,headRefOid,labels,autoMergeRequest --jq '"draft \(.isDraft); base \(.baseRefName); head \(.headRefName) \(.headRefOid); labels \([.labels[].name] | join(",")); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end)"')" || { echo "NOT READ"; exit 1; }
want="draft false; base main; head merge-back/$SLUG $HEAD; labels release; auto-merge absent"
[ "$got" = "$want" ] && echo "MERGE-BACK PR #$PR OK" || { echo "PR MISMATCH: $got"; exit 1; }
opened="$(gh pr view "$PR" --json createdAt --jq .createdAt)" || { echo "NOT READ"; exit 1; }
echo "opened at $opened: run R-1 on it and on the hotfix merge instant (AC-8, same day)"
```

Then, **with Barak's OK in the brief**, RM merges it the way it merges any PR into `main` (`release-manager.md` § Merging the PR: on auto-merge, the queue lands it with its `MERGE` method), **without Auto-fix** (HX-3). **Report:** the PR number, its open time and the hotfix merge time as Israel days (R-1 on each: AC-8's "same day").

#### 10.7 A merge-back conflict

H7b refused, and `merge-back/<slug>` still points at the hotfix merge commit. The endpoint does not say which files conflict, so RM reports only the refusal; Dev finds the files in the worktree. The TL routes it as a feature cycle: RM sets up a worktree from `origin/merge-back/<slug>` (RM file), Dev merges `main` into it and resolves, SA reviews the resolution, QA as SA directs, Barak sees the diff, and RM pushes the merge commit to `merge-back/<slug>` as an ordinary push. Never a force-push, never a write to `production` or to `main`, never a resolution on `production` (C-1). Then `hotfix-merge-back` resumes at H7b, whose read-back now passes.

#### 10.8 `hotfix-close`

```bash
# H8a: the merge-back landed on main with a merge commit and the hotfix merge commit is on main
set -uo pipefail
MBPR='<merge-back PR>'; SLUG='<slug>'; MERGE='<hotfix merge SHA>'
pr="$(gh pr view "$MBPR" --json state,baseRefName,headRefName,mergeCommit --jq '"\(.state) \(.baseRefName) \(.headRefName) \(.mergeCommit.oid // "none")"')" || { echo "NOT READ"; exit 1; }
read -r state base head MB <<< "$pr"
[ "$state" = MERGED ] && [ "$base" = main ] && [ "$head" = "merge-back/$SLUG" ] || { echo "REFUSED: merge-back PR not merged into main ($state into $base)"; exit 1; }
np="$(gh api "repos/{owner}/{repo}/commits/$MB" --jq '.parents | length')" || { echo "NOT READ"; exit 1; }
[ "$np" = 2 ] || { echo "REFUSED: the merge-back landed with $np parent(s), not a merge commit; the hotfix merge commit is not on main. Stop and tell the TL"; exit 1; }
on="$(gh api "repos/{owner}/{repo}/compare/$MERGE...main" --jq .status)" || { echo "NOT READ"; exit 1; }
case "$on" in ahead|identical) echo "MERGE-BACK OK: the hotfix merge commit is on main" ;; *) echo "REFUSED: hotfix merge commit not on main ($on)"; exit 1 ;; esac
```

```bash
# H8b: delete hotfix/<slug> and merge-back/<slug> unless already gone, then read back
set -uo pipefail
SLUG='<slug>'
h="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/hotfix/$SLUG" --jq '[.[] | select(.ref == "refs/heads/hotfix/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
if [ "$h" = 1 ]; then gh api --method DELETE "repos/{owner}/{repo}/git/refs/heads/hotfix/$SLUG" || { echo "DELETE FAILED"; exit 1; }; fi
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$SLUG" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
if [ "$m" = 1 ]; then gh api --method DELETE "repos/{owner}/{repo}/git/refs/heads/merge-back/$SLUG" || { echo "DELETE FAILED"; exit 1; }; fi
h="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/hotfix/$SLUG" --jq '[.[] | select(.ref == "refs/heads/hotfix/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$SLUG" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$h$m" = 00 ] && echo "BOTH BRANCHES GONE" || { echo "STILL THERE: hotfix $h, merge-back $m"; exit 1; }
```

A squashed merge-back (H8a refuses) is repaired without force: a new `merge-back/<slug>-2` from H7a at the same hotfix merge commit, H7b, a PR merged with a merge commit. The TL tells Barak.

#### 10.9 Before the first release (RV-2)

GitHub reads `.github/release.yml` at the target commit. `production` does not have it until the first release merges (read today: absent). A hotfix before that gets **ungrouped** notes: one list, no Security or Fixes heading. It still lists only the fix, which H6b and H6c check, and the strip (R-5) and R-6 still run. H3a and H6a print the notes-config line, and RM's report says "notes not grouped (RV-2)". It is a warning, not a refusal (HX-6).

#### 10.10 First real hotfix (AC-8)

| Check | Read |
|---|---|
| The tag points at the hotfix's `production` merge commit | H6c (`commit <merge SHA>`) |
| The Release title says Hotfix and its notes list only the fix | H6c (`note lines 1; naming the hotfix PR 1`) |
| The merge-back PR comes from `merge-back/<slug>`, labelled `release` | H7d |
| It is opened the same Israel day as the hotfix's merge | H7d's report: R-1 on both instants |
| It merged with a merge commit, and the hotfix merge commit is on `main` | H8a |
| It is left out of the next release's notes | At that release's step 8c: no `* ` line names `#<merge-back PR>` (the same read as for the release PR, run once more with that number) |
| `production` saw no push or force-push; one `pr_merge` per PR | §12's activity read, from the hotfix cut |

---

## Refusals (hotfix)

Each is a stop with one line to the TL. Runbook §11 gains these rows.

| Where | Refuses when | Read |
|---|---|---|
| Hotfix cut | the slug is not kebab-case; a PR into `production` is open; the hotfix or merge-back branch exists; the ruleset gate is not `OK`; no live CalVer tag (the baseline is not done) | H1a, R-4, R-2 |
| Hotfix open | another PR into `production` is open; `production` moved since the cut; nothing on the branch; 300 or more files; the group label is not `bug` or `security`; the title is empty or holds an at-sign or a vercel host; the read-back differs | H3a, H3c, R-4, R-6 |
| Hotfix publish | the PR is not merged into `production`, its head is not `hotfix/<slug>`, or it has no `hotfix` label; the merge commit is not on `production`, has one parent or the wrong second parent; the trees differ; no GREEN step-7 report (unless rolling back); the notes do not hold exactly one line naming the hotfix PR; the tag exists | H6a, H6b, H6c, R-3 |
| Merge back | the hotfix is not merged or its Release is missing or rolled back; the branch or a PR from it exists; the merge of `main` fails (a conflict); either ancestry read fails | H7a, H7b |
| Hotfix close | the merge-back PR is not merged into `main`; its merge has one parent (squashed); the hotfix merge commit is not on `main` | H8a |
| Step 1 (release) | `production`'s tree differs from the merge base's (a hotfix not merged back) | Step 1c |
| Any | asked to merge the hotfix PR, put it on auto-merge, push to `production`, or force-push | RM file never-list |

---

## The RM agent file

**File:** `.claude/agents/release-manager.md` (CRLF kept, frontmatter untouched, merge-queue text untouched: R4 or R12)

| Line today | Change | Why |
|---|---|---|
| 21, "Every change reaches `main` via a merge from a `feature/...` or `fix/...` branch." | Append: "After a hotfix, a `merge-back/<slug>` branch also does (runbook §10)." | C-1 |
| 23, "**Fix branches:** `fix/[issue-slug]` — for hotfixes (…)" | "for fixes that go to `main`. A hotfix to `production` (lifecycle §6.1) uses `hotfix/<slug>`, cut from `production`: see (3)." | SA's R11.2 suggestion |
| 55, the hotfix row "R11.3 adds your steps. Until then, stop and tell the TL" | Replaced by five rows: `hotfix-cut`, `hotfix-open`, `hotfix-publish`, `hotfix-merge-back`, `hotfix-close`, each with the lifecycle point, what RM does, the gate before the write, and "§10" | AC-3's hotfix trigger point, R11-FR26 |
| 57, "Steps 5 to 7 are not yours …" | Add: "The hotfix PR is the same: never on auto-merge, merged by the approver with a merge commit. The merge-back PR goes into `main` through § Merging the PR, on Barak's OK, with a merge commit and without Auto-fix." | R11-FR23, HX-3 |
| (1) Kickoff, after the worktree block | One paragraph and block: a hotfix branch is created by `hotfix-cut` through the API, then the worktree is added from it: `git fetch --no-tags origin hotfix/<slug>` and `git worktree add -b hotfix/<slug> .claude/worktrees/<slug> origin/hotfix/<slug>`. The same for `merge-back/<slug>` when a merge-back conflict is routed to Dev (runbook §10.7) | HX-2, HX-10 |
| 82, "prefix `feature/` for new work or `fix/` for hotfixes" | "or `fix/` for fixes; a production hotfix is `hotfix/<slug>` (runbook §10)" | consistency |
| 132, the conflict paragraph | Add: "A merge-back conflict (runbook §10.7) is never resolved by RM, however small: Dev resolves it and SA reviews." | C-1, HX-2 |
| 161, "every change must land on a `feature/...` or `fix/...` branch first" | Add "(or `merge-back/<slug>` after a hotfix)" | C-1 |

The never-list stays at its eleven R11-FR25 items (G-2 is unchanged): item 1 already names the hotfix PR, item 3 forbids force-pushing any branch.

---

## Other documentation changes

**`.claude/agents/team-leader.md`** (CRLF kept), line 50 gains one sentence:

> A hotfix (lifecycle §6.1) is a feature cycle for the fix itself, with RM's hotfix keywords around it in the order in [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md) §10.

**`docs/DEVELOPMENT_LIFECYCLE.md`** (CRLF kept):

| Where | Change | Why |
|---|---|---|
| §3 diagram | `hotfix/*  ──PR──┘  (then merged back into main)` → `(then merged back into main through merge-back/*)` | C-1 |
| §3 table, `hotfix/*` row | Protection: "Branched from `production` by RM at release step H1 (runbook §10); deleted after the merge back" | FR23 |
| §3 table, new row `merge-back/*` | Deploys to: —. Protection: "Cut by RM at the hotfix's `production` merge commit, `main` merged into it, PR into `main` labelled `release`, merged with a merge commit; never committed to except a conflict fix (§6.1); deleted after the merge back" | C-1 |
| §5, the runbook pointer | "Steps 1, 4 and 8, the baseline, after a rollback **and a hotfix (§6.1)**: RM follows …" | R11-FR26 |
| §5.1 | "Hotfix releases are versioned the same way" → "… the same way, from the Israel date of the hotfix's `production` merge commit, with the next free suffix" | HX-4 |
| §6 table, the hotfix row | "… → release → **merge back into `main` the same day** through `merge-back/<slug>` (§6.1)" | C-1 |
| §6.1, bullet 1 | Add: "titled as a hotfix" | FR23 |
| §6.1, bullet 2 (rewritten) | "**The merge back is a PR from `merge-back/<slug>` into `main`, the same day — never with `production` as the head.** RM cuts `merge-back/<slug>` at the hotfix's `production` merge commit, merges `main` into it and opens the PR into `main`, labelled `release` (left out of release notes). It runs the normal `main` checks and is merged with a merge commit, never squash, so the hotfix merge commit becomes an ancestor of `main` and the next release merges cleanly. A conflict is resolved on `merge-back/<slug>` by Dev and reviewed by SA — never on `production`, never by force-pushing any branch. Both branches are deleted afterwards. Without the merge back the next release would undo the fix, and release step 1 refuses to cut one (runbook §5)." | C-1, AC-4-style consistency |
| §6.1, new bullet | "**A hotfix while a release PR is open:** the TL decides which goes first. If the hotfix does, the draft release PR is closed and the release is cut afresh after the hotfix, with a new version, so version order follows `production` order." | FR7 hotfix line, HX-5 |
| §13, R11 row | Append "**R11.3 done** (PR #TBD): hotfix path and merge-back through `merge-back/<slug>` in the runbook §10 (C-1); hotfix keywords in the RM file; TL pointer; §3, §5.1, §6, §6.1 wording". Drop "R11.3 hotfix and merge-back" from **Open** | bookkeeping |
| Header, Change History | `Last Updated`; one row after the R11.2 row | bookkeeping |

L15 is unchanged and still true. §5 steps, §7, §8 and the decisions table are not changed.

**`docs/runbooks/RELEASE_SMOKE_RUNBOOK.md`** (CRLF kept, HX-12): §1 table gains "Hotfix post-deploy verify | lifecycle §6.1 | Production | TL: `QA release-smoke production`, naming the hotfix PR"; §2 one sentence: "For a hotfix, the release PR is the hotfix PR and the release SHA is its head (`headRefOid`)"; §5 one example header: `Release smoke: step 7, production, hotfix/<slug> at <full hotfix SHA>, merge <full merge SHA>, trees identical: yes, run 1, GREEN, exit 0`; Last Updated; Change History. The smoke, its output and QA's procedure are unchanged.

**The requirement** (CRLF):

| Where | Change |
|---|---|
| Status line | "… Slices R11.1 to R11.4; R11.1 and R11.2 done; R11.3 in review" (then "done" at merge) |
| §0 R11.2 row | "✅ Done: PR #770 merged 2026-12-08. AC-5 and AC-6 close live (first release or R18, after R2)" (HX-17) |
| §0 R11.3 row | "🟡 Workplan in SA review ([workplan](/docs/workplans/r11-3-hotfix-merge-back-workplan.md))"; then "🟡 Code complete, in review"; at merge "✅ Done: PR #TBD …; AC-8's live half at the first real hotfix" |
| AC-8 | Box stays open; a line under it: "SA review: done in R11.3 (PR #TBD). Live: at the first real hotfix (runbook §10.10)" |
| RV-2 note | Append: "Answered by R11.3: runbook §10.9 warns, and H3a and H6a print whether `production` has the config; not a refusal (SA ruling HX-6)" |
| R11-FR7 | A dated note under the hotfix line, if SA rules HX-5 as recommended: the release cut after a hotfix is a fresh step 1 with a new version, not an R11-FR11 re-cut |
| Change History | Rows for the workplan and SA review, and code complete |

---

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `docs/runbooks/RELEASE_RUNBOOK.md` | modify (LF) | Section 10, step 1c, §1, §2, §9 sentence, §11 rows, Overview, Contents, Change History |
| `tests/release-runbook.guard.test.ts` | modify (LF) | G-1, G-4, G-5b, G-7, G-8, G-11 extended; G-14 and G-15 added |
| `.claude/agents/release-manager.md` | modify (CRLF kept) | Hotfix keywords, branch naming, merge-back, kickoff worktree for a hotfix |
| `.claude/agents/team-leader.md` | modify (CRLF kept), one sentence | SA-8 |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify (CRLF kept) | §3, §5 pointer, §5.1, §6, §6.1, R11 row, header, Change History |
| `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md` | modify (CRLF kept) | The hotfix step-7 header (HX-12) |
| `docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md` | modify (CRLF kept) | Status, §0 R11.2 and R11.3 rows, AC-8 note, RV-2 note, FR7 note, Change History |
| `docs/workplans/r11-3-hotfix-merge-back-workplan.md` | create (this file, LF) | Workplan |

No app code, no migration, no workflow, no `vercel.json` change.

---

## Tests to Add or Change

**Extend `tests/release-runbook.guard.test.ts`.** No new file, no new job: it still reads a handful of repo files in milliseconds inside the existing Jest gate. The describe title becomes "(R11.2, R11.3)".

| # | Change | Pins |
|---|---|---|
| G-1 | Also: the RM file names `hotfix-cut`, `hotfix-open`, `hotfix-publish`, `hotfix-merge-back`, `hotfix-close`, and no longer holds "R11.3 adds your steps" or "`fix/` for hotfixes" | AC-3, FR23 |
| G-4 | A ref write (`git/refs` in a write unit) may name only `refs/heads/release/`, `refs/heads/hotfix/` or `refs/heads/merge-back/`; a `DELETE` only `git/refs/heads/release/`, `…/hotfix/` or `…/merge-back/`. `/merges` stays forbidden **except** a unit that holds `--method POST 'repos/{owner}/{repo}/merges'`, `-f base="merge-back/$SLUG"`, `-f head="$MAIN"` and `--silent`, in a block that reads `MAIN` from `commits/main`. `graphql` stays forbidden (or, if SA rules HX-3 for a pre-merge read, allowed only in a unit holding `mergeQueue(branch:` and no `mutation`) | C-1, C-5, HX-1 |
| G-5b | Exactly **4** `gh release create`, each with the two tag-absent lines right before it in the same block | C-5, SA-C1 |
| G-7 | Rewritten: every literal `--add-label` value is `release` or `hotfix`; `release` is in `release.yml`'s exclude list and `hotfix` is **not** (SA-1); a variable label (`"$GROUP"`) appears only in a block whose `case` admits exactly `bug|security` | R11-FR2, FR23 |
| G-8 | Exactly **3** comment reads, each with the pinned author filter and next line; the smoke runbook holds the hotfix step-7 header prefix `Release smoke: step 7, production, hotfix/` | SA-R2-1, HX-12 |
| G-11 | Exactly **4** blocks read scratch files (H6b added), each behind the existence loop | QA-B1 |
| G-14 (new) | Hotfix and merge-back invariants: (a) every `POST … pulls` with `base=production` has `head="release/` or `head="hotfix/`, and the one with `base=main` has `head="merge-back/`; no unit holds `head=production`, `--head production` or `head="production`; (b) the `hotfix/` ref create uses `sha="$PROD"` and its block reads `commits/production`; the `merge-back/` ref create uses `sha="$MERGE"` and its block reads `mergeCommit`; (c) H8a refuses unless the merge-back's merge has 2 parents and reads `compare/$MERGE...main`; (d) the hotfix `gh release create` title holds `— Hotfix` and its block demands `note lines 1; naming the hotfix PR 1`; (e) step 1c reads `merge_base_commit` and compares it with `production`'s tree; (f) H3a and H6a read the notes config (`contents/.github?ref=`) | C-1, AC-8, HX-6, HX-9 |
| G-15 (new) | Lifecycle §6.1 names `merge-back/<slug>` and no longer says "a PR `production` → `main`"; §3 has a `merge-back/*` row | C-1 (§6.1 wording) |

G-2 (eleven never-list items), G-3, G-5, G-6, G-9, G-10, G-12 and G-13 are unchanged and must still pass with the new text: the hotfix blocks use the exact CalVer pattern nowhere new, no backslash but `\(`, and no host, email, long number or personal path. The test file keeps the no-backslash-before-hex rule (Tailwind scans `tests/`).

**Run before code-complete:** `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts`; `npm run test:gate -- tests/release-runbook.guard.test.ts` reporting **1 suite collected**; `npx tsc --noEmit -p tsconfig.json` filtered to the guard file, checked to have run to completion. **Mutations** (each must fail at least one case; files restored by SHA-256 copy, never by `git checkout` or stash): a merge-back PR posted with `head=production`; `-f base="main"` in the merges call; a `DELETE` on `git/refs/heads/feature/x`; a ref create on `refs/heads/fix/x`; a `--add-label hotfix` removed from H3c, or `hotfix` added to `release.yml`'s exclude list in a temp copy; the hotfix title without `Hotfix`; H8a's parent check deleted; step 1c's tree check deleted; a fourth comment read without the author filter; `--silent` removed from the merges call.

---

## Read-only checks before code-complete

Dev runs L-1 to L-8 (GET and GraphQL queries only), each as its own command. They print verdicts, counts and short SHAs, never a note line, login or ID.

| # | Check | Expected today |
|---|---|---|
| L-1 | R-4 | `… approvals: 0; up-to-date rule: off -> REFUSED`, exit 1 (the hotfix cut and open refuse with it) |
| L-2 | R-2 | `NO LIVE CALVER TAG: baseline needed`, exit 1 (HX-7: the hotfix cut refuses) |
| L-3 | H1a's reads up to, not including, the POST (slug check, open PRs, both names free, `production`'s head), on a made-up slug | `open 0`, both counts 0, head 323a30d |
| L-4 | H3a's notes-config read on `production`'s head and on `main`'s head | `ABSENT` on `production`, `present` on `main` (RV-2) |
| L-5 | Step 1c's new tree check with `FULL` = `main`'s head | trees equal, `ahead` ≥ 1: passes |
| L-6 | H6a against #770 (base `main`) | `REFUSED: NOT MERGED INTO production`, exit 1 |
| L-7 | H8a's two reads against #770 as if it were the merge-back (parents of bb55036; `compare/753e649...main`) | `2` and `ahead`: the ancestry logic passes on a real queue merge |
| L-8 | H7b's two ancestry reads on existing commits (`compare/<main head>...main`, `compare/323a30d...main`) | `identical 0` (fails the `ahead 0` test, as it must when nothing was merged) and `ahead` |

The merges endpoint itself cannot be exercised without a write (HX-16).

---

## Acceptance criteria: in this PR or live

| AC | Closes | How |
|---|---|---|
| AC-8, first half: "The hotfix procedure (R11-FR23) is reviewed by SA" | **In this PR** | SA's code review of runbook §10, the RM file, the lifecycle §3, §5.1, §6, §6.1 wording, and the guard |
| AC-8, second half: the first real hotfix | **Live** | Runbook §10.10. The AC-8 box stays open until then, with the note above |
| AC-4 (R11.2, already ticked) | Kept true | SA confirms the new §6.1 and §3 wording does not contradict §5, §5.3 or L15, L19 |

---

## GitHub writes

**None in this PR**, other than RM's normal PR: labelled `internal` (the commit type is `docs`), on auto-merge only if no manual gate is open and Barak has OKed it. Every hotfix write is a hotfix action under the runbook's gates. The only optional write is HX-16's dry run, which happens only if SA asks for it and Barak OKs it in chat.

---

## Commit plan for RM

Two commits, one logical change each:

| # | Commit | Files |
|---|---|---|
| A | `docs(requirements): R11.2 done, R11.3 status` | the requirement (the R11.2 row closed, the R11.3 rows; they are in the same table, so not split) |
| B | `docs(release): hotfix path and merge-back (R11.3)` | the runbook, the guard, the RM file, the TL file, the lifecycle doc, RELEASE_SMOKE_RUNBOOK.md, this workplan |

---

## Task List

- ✅ 1. SA reviews this workplan (HX-1 to HX-18): approved with SA-R3-1 to SA-R3-10
- ✅ 2. Dev writes runbook section 10 and the step-1a, step-1c, §1, §2, §9 and §11 changes (LF), with SA's rulings
- ✅ 3. Dev edits `release-manager.md` with the node read/replace/temp/rename script; CRLF and frontmatter kept
- ✅ 4. Dev edits `team-leader.md` (one sentence), DEVELOPMENT_LIFECYCLE.md and RELEASE_SMOKE_RUNBOOK.md with the same script; R11 row with `#TBD`
- ✅ 5. Dev extends `tests/release-runbook.guard.test.ts`; plain Jest, the gate (1 suite collected), the mutations (21, all caught), filtered `tsc`
- ✅ 6. Dev runs L-1 to L-9 (L-9 is SA's `--silent` check), one command at a time, and records the output here
- ✅ 7. Dev edits the requirement with the script (Status, §0 rows, AC-8 note, RV-2 note, FR7 note, Change History)
- ✅ 8. Dev checks: `git diff --stat` equals `--ignore-space-at-eol`; `file` still says CRLF for the five CRLF files; public-repo grep of the diff and this workplan
- ✅ 9. SA code review (AC-8 first half)
- ✅ 10. QA: the guard, the runbook's read-only blocks run as written, the refusals
- ✅ 11. Barak sees the diff and approves the commit and the PR
- ✅ 12. RM: commits A and B; PR labelled `internal`; `#TBD` filled (PR #779)
- ⬜ 13. Later, live: AC-8's second half at the first real hotfix

---

## Points for SA to rule

| # | Question | Dev's recommendation |
|---|---|---|
| HX-1 | **How `main` gets into `merge-back/<slug>` under C-5 (no local refs).** The merges endpoint, `POST repos/{owner}/{repo}/merges`, base `merge-back/<slug>`, head = `main`'s full SHA read in the same block. 201 (new merge commit), 204 (already contained), 404, 409 (conflict, or repository unavailable), 422 | Use it (H7b). Decide by two ancestry reads, not by status code; any non-zero `gh` exit stops with "nothing was written". `--silent`: the response carries author and committer fields. A narrow G-4 exception pins the exact call |
| HX-2 | **Who resolves a conflict, and how, without a force-push.** The endpoint cannot resolve; any conflict is a 409. FR23 says "Dev resolves any non-trivial conflict"; with the API there is no "trivial" path for RM | Every conflict goes to Dev in a dedicated worktree from `origin/merge-back/<slug>`, SA reviews, Barak sees the diff, RM pushes the merge commit as an ordinary (fast-forward) push to `merge-back/<slug>`. This is a scoped exception to C-5's "no local refs", which was written for release branches and tags. The commands live in the RM file, not the runbook (G-4 keeps `git push` out of it). Stricter than "non-trivial", not narrower |
| HX-3 | **The merge queue, and who merges the merge-back PR.** Read today: `main` has a queue, method `MERGE`; #762 and #770 landed as 2-parent merges with the PR head second, and both heads are ancestors of `main`. Squash is allowed at repo level | RM merges it through its normal `main` path (auto-merge, the queue's `MERGE`), **only with Barak's explicit OK in the brief**, and **without Auto-fix** (an unreviewed fix commit would change what is merged back). H8a proves the result after the fact (2 parents, ancestry). Optional pre-check: a read-only GraphQL `mergeQueue` read in H7d printing the method, with a G-4 allowance limited to `mergeQueue(branch:` and no `mutation`; SA decides whether that allowance is worth it. After R4 (no queue, up-to-date rule on), a merge-back that falls behind is brought up by running H7b again, not by *Update branch* |
| HX-4 | **The hotfix version.** FR23: "the day's CalVer (with a suffix if a release already went out that day)" | R-1 with `AT` = the hotfix merge commit's date (the Israel day the fix reached `production`), then R-3 unchanged. R-3 is stricter than "a release went out": any tag, `release/` branch or release PR in any state takes a version (RB-2), so a version is never reused and order follows `production`. Same canary, same five suffixes |
| HX-5 | **A hotfix while a draft release is open.** FR5 and FR7: stop, the TL decides; "if the hotfix goes first, the draft is closed and re-cut after it, so version order follows `production` order". But R11-FR11's re-cut keeps the version, which would put the release (say `v…08`) after the hotfix (`v…08.2`) on `production` with a lower version | H1a refuses while any PR into `production` is open. If the TL puts the hotfix first, RM closes the draft with the existing re-cut delete block, and the release is later cut **afresh** (R-3 not skipped, new version). The closed PR keeps its version burned (RB-2). Record it as a dated note under R11-FR7 |
| HX-6 | **RV-2: warn or refuse?** `production` lacks `.github/release.yml` today | Warn, never refuse: a Sev 1/2 fix must not wait on note grouping, and "only the fix" is still checked. H3a and H6a print the notes-config line; runbook §10.9 explains; RM's report says "notes not grouped". No line in the public Release body |
| HX-7 | **The baseline must come before any hotfix.** With no CalVer tag, R-2 has no previous tag for the hotfix notes, and a baseline run after the hotfix merged would land on the hotfix merge commit | H1a's precondition: R-2 prints `PREVIOUS LIVE TAG`. Otherwise stop: the TL gets Barak's OK for the baseline on `production`'s current head first |
| HX-8 | **The C-11 ruleset gate for a hotfix.** Today it refuses, so no hotfix can run under the runbook until R2 | R-4 at `hotfix-cut` (so no Dev work is spent on a PR that cannot open) and at `hotfix-open`. At publish, H6a's two-parent check proves the merge method. Barak is told: until R2, neither a release nor a hotfix runs; a Sev 1 still rolls back first |
| HX-9 | **Step 1c's merge-base tree check** (SA's R11.2 suggestion). `behind_by` = 0 is wrong after the first release (the previous release's merge commit is never on `main`) | `compare/production...<release SHA>` gives `merge_base_commit.commit.tree.sha` in the same read as `ahead_by`; refuse unless it equals `production`'s tree. Verified today: merge base 323a30d, trees equal |
| HX-10 | **How the hotfix branch is created.** FR23: "as it creates feature branches at kickoff" (a local `git switch -c` or worktree, then push) | Through the API at `production`'s head SHA read in the same block (H1a), as C-5 does for `release/`; then the worktree from `origin/hotfix/<slug>`. A stale local `origin/production` cannot then become the base |
| HX-11 | **The hotfix PR: ready, not a draft; its body.** L18's draft exists so Staging steps have somewhere to record; a hotfix has none before the merge | Open ready. Body: Hotfix, Migrations to apply before the merge (from the compare files list, capped below 300 files), Production settings needed, Flags to flip; R-6 on it; two labels; never on auto-merge |
| HX-12 | **QA's step-7 header for a hotfix** lives in RELEASE_SMOKE_RUNBOOK.md (QA's file) | Add one example header (`hotfix/<slug> at <full hotfix SHA>`) and two short lines, as SA-C4 did for R11.2. H6a uses the same filter as 8a, so nothing else changes for QA |
| HX-13 | **New hotfix blocks or a switch inside 8a to 8c?** They differ in the head name, the title, where the version comes from, and the notes check (exactly one line naming the PR, where 8c requires none) | Separate H6a to H6c; reuse R-1 to R-6, the tag-absent lines, the comment filter and §9's rollback blocks unchanged. A switch would put `if hotfix` branches into the release path's most dangerous, already-reviewed blocks |
| HX-14 | **A rolled-back hotfix.** | §9 with H6a and `ROLLBACK='yes'`; the standard "Rolled back — not live" title (no "Hotfix"); **no merge-back** of a rolled-back fix (H7a refuses it). The follow-up (a corrected or reverting hotfix) is merged back with it; meanwhile step 1c refuses any release, which is correct because `production` holds code `main` lacks. Its branches are deleted at the follow-up's close |
| HX-15 | **A `security` hotfix while the repo is public.** The branch, the PR title and body are public before the deploy | One runbook sentence: until R1, a `security` hotfix's slug, title and body name the area, not the hole. FYI to Barak; no new gate |
| HX-16 | **Exercise the merges endpoint before the first real hotfix?** Nothing in this PR can test it without a write | Either a QA dry run with Barak's OK (a throwaway `merge-back/r11-3-dry-run` at an old commit, a merge of a commit not on that branch, the read-back, the delete: reversible), or leave it to the first hotfix and suggest a hotfix rehearsal for R18 (F-1). Dev leans to the dry run; SA decides |
| HX-17 | **Requirement bookkeeping.** The brief's R11.2 row text is "✅ Done: PR #770 merged 2026-12-08" | Use that text and keep "AC-5 and AC-6 close live (first release or R18, after R2)" after it, since both boxes are still open |
| HX-18 | **The guard changes** ([table](#tests-to-add-or-change)). G-7 must flip for `hotfix` (it is not excluded, by SA-1), and G-4 gains narrow allowances, not looser rules | As listed, with the mutations |

### Decisions Dev took (SA may overrule)

| # | Decision |
|---|---|
| D-1 | Five keywords, `hotfix-cut`, `hotfix-open`, `hotfix-publish`, `hotfix-merge-back`, `hotfix-close`, in RB-11's convention |
| D-2 | Section 10 replaces "Not yet"; section numbers 1 to 12 do not move |
| D-3 | Release title `<v> — Hotfix` (D-6's em-dash style); merge-back PR title `chore(release): merge back hotfix <v>`; the merge commit message `Merge main into merge-back/<slug>` (no login) |
| D-4 | The merge-back PR carries `release` only, no group label: R11.1's "one group label on every PR RM opens" yields to R11-FR2, which is what keeps it out of the notes |
| D-5 | Both branches are deleted only at `hotfix-close`, after the merge back (FR23's last bullet), not at publish |
| D-6 | A squashed merge-back is repaired with a new `merge-back/<slug>-2`, never by rewriting `main` |
| D-7 | The TL file's routing row "Hotfix — well-defined, single-surface fix" (a small fix into `main`, not lifecycle §6.1) is left as is and flagged for R12, which owns the TL sequence |

### Follow-ups (not in this PR)

| # | Item |
|---|---|
| F-1 | Suggest to Barak that R18 also rehearses one hotfix and its merge-back |
| F-2 | `vercel.json`: no Preview build for `hotfix/**` and `merge-back/**` (with R11.2's `release/**`), for DO if wanted |
| F-3 | SA-6's `release/*` ruleset follow-up (R2) could also cover `hotfix/*` and `merge-back/*` (today no rule applies to either name) |
| F-4 | QA's N-1: the "migrations added" filter in H3a, and in R11.2's step 4d, keeps everything under `supabase/migrations/`, including a `__tests__/` file. It should list only `.sql` files directly in that folder, in both places. It is left for a separate change because step 4d is R11.2's (coordinator's ruling) |

---

## SA Review Notes

**Reviewed by SA — 2026-12-08**
**Status:** APPROVED WITH CHANGES (SA-R3-1 to SA-R3-10 below). None needs a re-review of the plan; each is checked at code review.

Reviewed against the requirement (R11-FR5, FR7, FR11, FR16 to FR26, C-1, C-5, C-10, C-11, AC-8 and the RV-2 note), RELEASE_RUNBOOK.md as merged in #770, the guard, the RM and TL files, RELEASE_SMOKE_RUNBOOK.md, and DEVELOPMENT_LIFECYCLE.md §3, §5, §5.1, §5.3, §6, §6.1, L15, L18 and L19. The SA rulings from R11.2 (SA-R2-1 to SA-R2-11, SA-C1 to SA-C4) still hold. The plan keeps all of them: writes go through the API apart from the one scoped push in HX-2; the tag-absent read sits right before the fourth create; every `x="$(gh …)"` read ends in `NOT READ`; jq uses no backslash except `\(`; the date comes from R-1; the comment filter is pinned; and no write reaches `production`, a cut `release/*` branch, or a tag other than through `gh release create`.

### SA's own read-only checks (2026-12-08)

| Claim | SA's read | Result |
|---|---|---|
| `main`'s queue method | GraphQL `mergeQueue(branch: "main")` configuration; repo merge flags | `MERGE`, `ALLGREEN`; squash, merge and rebase all allowed at repo level; `delete_branch_on_merge` off. Matches the Analysis Summary |
| Step 1c's tree check passes today (HX-9) | `compare/production...main` (merge base, its tree); `commits/production` (tree) | Merge base is `production`'s head 323a30d. Its tree equals `production`'s tree. `main` is ahead by 95 now |
| `--silent` hides author fields (HX-1) | `gh api --help`; a GET with `--silent` that succeeds and one that fails | Success: exit 0 and 0 bytes on stdout. Error: exit 1, 0 bytes on stdout, and one stderr line `gh: <API message> (HTTP nnn)`. So `--silent` drops the body on **every** status, and the only text left is the API's `message` field, which carries no author or committer. `gh help exit-codes`: any failure exits 1 |
| A hotfix PR into `production` gets CI | Each workflow file read at `ref=production` | All 8 name `production` in their triggers: R3 Part 1 is on `production`, so the hotfix PR runs the required checks (lifecycle R3's prerequisite (b) is met) |
| Public text in this workplan | Grep for a vercel-app host, email shapes, GitHub URLs, numbers of 8+ digits, 40-hex SHAs, personal paths, the org name | All 0. The 4 at-sign lines are code that tests for an at-sign or uses `-F body=@-`. Only short SHAs and PR numbers appear, as in R11.2. No ruleset ID, login, email, personal path or vercel-app host |

### Rulings on HX-1 to HX-18

| # | Ruling | Reason |
|---|---|---|
| HX-1 | **Approved: use the merges endpoint, decide by the two ancestry reads, and use `--silent`.** One change: SA-R3-4 | It is the only way to merge `main` into `merge-back/<slug>` with no local ref (C-5), and `head` takes a full SHA. Reading the ancestry back instead of the status code is right: 201 and 204 both leave a branch that holds `main` and the hotfix merge, and the two reads prove exactly that. `--silent` was verified above. Note: the merge commit the API makes is authored by the token's account, as every commit RM pushes already is, so this exposes nothing new. The failure message is the one flaw: it asserts "nothing was written" without reading anything (SA-R3-4) |
| HX-2 | **Approved as a scoped exception, with conditions (SA-R3-7).** Every conflict goes to Dev, SA reviews, Barak sees the diff, and RM makes an ordinary fast-forward push to `merge-back/<slug>` only | No alternative is better. Building a merge with the API's git-data endpoints (trees, then commits, then a ref update) would need `PATCH`, which G-4 forbids, and is far more error-prone. GitHub's web "Resolve conflicts" editor is a click no one can review beforehand. C-5 exists to protect shared checkouts and tags. A dedicated worktree is the normal feature path, so the exception is narrow. Without `--force`, `git push` refuses anything but a fast-forward, which gives the never-force rule a mechanical check. Sending every conflict to Dev is stricter than FR23's "non-trivial", not narrower |
| HX-3 | **Approved: RM merges the merge-back PR through its normal `main` path, `--merge` on auto-merge so the queue lands it, only with Barak's OK in the brief, and never with Auto-fix. No GraphQL pre-read** | The queue's method is `MERGE` (verified), so the queue cannot squash. H8a proves the result afterwards: 2 parents, and the hotfix merge commit is on `main`. A squash that slips through is also caught by step 1c's new check before the next release, and D-6 repairs it without force. A `graphql` allowance in G-4 would open the one channel that can run merge and auto-merge mutations, all to pre-read a setting that H8a checks anyway. Not worth it. Barak OKing the merge matches his standing rule that he OKs every PR open and merge. After R4 (no queue), bring a merge-back that is behind up to date by running H7b again, not with *Update branch*: one path, with a read-back. See SA-R3-2 for a red check or a failed queue run |
| HX-4 | **Approved: R-1 with `AT` = the hotfix merge commit's committer date, then R-3 unchanged** | It follows "versioned the same way" in §5.1. The merge instant is when the fix reached `production`. R-3's any-state rule means a version is never reused, which is stricter than FR23's "if a release already went out that day" and consistent with RB-2. Set by the merge button, the committer date is the merge time |
| HX-5 | **Approved: a release put behind a hotfix is cut afresh at step 1, with R-3 not skipped and a new version. It is not an R11-FR11 re-cut.** Add the dated note under R11-FR7 | FR7's own stated purpose is "so version order follows `production` order". An FR11 re-cut keeps the version, which would put a lower version on `production` after the hotfix's. The closed draft keeps its version burned (RB-2). This is SA's reading of two clauses that conflict, as RB-5 was. Barak is told, not asked |
| HX-6 | **Approved: warn, never refuse** | A Sev 1/2 fix must not wait on how its notes are grouped. "Only the fix" is still checked (H6b, H6c), and so are the strip and R-6. The warning goes in RM's report, not the public Release. RV-2 is answered either way: the note allows "say so" |
| HX-7 | **Approved: R-2 must print `PREVIOUS LIVE TAG` before H1a** | Without a baseline, R-5 has no `previous_tag_name` (C-3 forbids letting GitHub pick it). A baseline run after the hotfix would also land on the hotfix merge commit, so the pre-procedure SHA would never get a version, which breaks C-9. The baseline is one block on Barak's one-time OK, and it can run today: R-4 does not gate it |
| HX-8 | **Approved: R-4 at `hotfix-cut` and at `hotfix-open`, and H6a's two-parent check at publish** | Same as RB-3: stop before Dev effort is spent on a PR that cannot open. Barak is told that until R2, neither a release nor a hotfix runs under the runbook, and a Sev 1 rolls back first (lifecycle §6) |
| HX-9 | **Approved, and it changes R11.2 correctly** | SA traced each state. **Today**, `production`'s head is on `main`, so the merge base is the head itself and the trees are equal: pass (verified). **After a release** M1 of R1, the merge base with the next release SHA is R1, and tree(R1) = tree(M1) because 8a proved it: pass. **After a rollback**, the same: pass. **A hotfix MH not merged back** gives merge base R1, and tree(R1) ≠ tree(MH): refuse. Without the check, git's 3-way merge would *keep* the fix and ship a tree Staging never ran, which step 8a would only catch after Production deployed it. **Merged back**: MH is an ancestor of the release SHA, so the merge base is MH: pass. **Squashed merge-back**: refuse, correctly. One read, no new write. Only the refusal message is open to improvement (Optimisation 1) |
| HX-10 | **Approved: create through the API at `production`'s head, read in the same block, then the worktree from `origin/hotfix/<slug>`** | FR23's "as it creates feature branches" describes who creates it, not how. The API path cannot branch from a stale local `origin/production`, and it is C-5's pattern |
| HX-11 | **Approved: open it ready, with the planned body, R-6, two labels, and never auto-merge** | L18's draft exists so Staging steps have somewhere to record. A hotfix has no Staging step, and L18 is scoped to the release PR |
| HX-12 | **Approved: the hotfix header example and the two lines in RELEASE_SMOKE_RUNBOOK.md, pinned by G-8** | H6a matches on the same prefix and both full SHAs, so QA's procedure does not change. This is the SA-C4 pattern |
| HX-13 | **Approved: separate blocks H6a to H6c, not a switch inside 8a to 8c** | 8a to 8c are reviewed and pinned. An `if hotfix` branch in them would put new paths into the release path's most dangerous blocks. The duplication is small and the guard pins both copies. But see SA-R3-1: §9 must swap 8b too, not only 8a |
| HX-14 | **Approved in principle: no merge-back of a rolled-back hotfix, and step 1c refuses releases until a follow-up lands. Corrected by SA-R3-1 and SA-R3-3** | The refusal is right. `production` holds the rolled-back code, and the next release's merge would carry it to Production. As planned, though, the path breaks. "Everything after H6a is the same" includes step 8b, which refuses when a note line names the PR, and a hotfix's one note line always does. The version is also never computed (8a takes V from the brief; a hotfix gets it from R-1 and R-3). And the branches kept "until the follow-up's close" would block the follow-up under SA-R3-3 |
| HX-15 | **Approved, extended by SA-R3-9.** Barak is told | Naming the area and not the hole limits the title and body. It does not hide the diff, which is public from the first push to `hotfix/<slug>` until the repo is private (R1). The only lever within scope is a short window between push and deploy |
| HX-16 | **Not needed. No dry run in this slice.** Dev's L-checks plus one read-only `--silent` check (already done above; Dev records it as L-9) are enough | Every outcome of the endpoint fails closed. A non-2xx exits 1 before any later write, and 201 and 204 are both judged by reads already proven on real commits (L-7, L-8). The one part a dry run would add, a real 201, is a documented response. The dry run also costs something: a public write, a Vercel Preview build (F-2), and an entry in the activity log, with no conflict case tested. The right live test is a rehearsal (F-1), which is Barak's decision |
| HX-17 | **Approved as written** | Both boxes are still open, and the row must say so |
| HX-18 | **Approved with SA-R3-6** | The direction is right: narrow allowances and exact pins, nothing loosened. Three gaps: (1) as described, the substring allowances would pass a unit that also names `production`; (2) the G-7 rewrite would fail the existing step-4c `"$L"`; (3) G-11's regex keys on `-$V.md`, so a `$SLUG`-named scratch file would escape it |

**Decisions Dev took:** D-1 to D-7 are confirmed. D-4 is consistent with step 1f, where the release PR also carries `release` only, and `exclude` wins over categories anyway. D-5 is FR23's last bullet. D-6 is the only repair that needs no force.

### Required changes

1. **SA-R3-1 — A rolled-back hotfix swaps 8b as well as 8a, and computes its version (High).** Rewrite the §9 sentence and the "Rolled back" row of 10.1 as follows: "For a hotfix PR: H6a with `ROLLBACK='yes'` in place of step 8a; then R-1 with `AT` = the merge commit's date and R-3, for the version; then R-2 and R-5 as in §9; then **H6b in place of step 8b**; then the rollback line, R-6 and Rollback A (or B0 to B3) unchanged." Without this, step 8b refuses every hotfix rollback, because the hotfix's one note line names its own PR. Rollback A's title stays "Rolled back — not live" (no "Hotfix"), and the guard's mutation list gains "§9's hotfix sentence names 8b".
2. **SA-R3-2 — No automated writes on a hotfix or merge-back PR, and RM's end of cycle on a hotfix is commit and push only (High).**
   - RM file (2) opens a PR into `main` and puts it on auto-merge with Auto-fix. At H2, RM commits and pushes to `hotfix/<slug>` **only**: no `gh pr create`, no `--auto`, no Auto-fix. `hotfix-open` opens the PR.
   - Extend §2's rule and RM file line 57 ("Never turn on Auto-fix or any PR monitor … never … Update branch") to the hotfix PR and the merge-back PR. An unreviewed fix commit on `hotfix/<slug>` would go straight to `production`.
   - A red required check on the merge-back PR, or a failed queue run, goes the §10.7 route: Dev, SA, Barak sees the diff, RM makes an ordinary push.
   - A commit to `hotfix/<slug>` after `hotfix-open` goes through the same cycle. RM then re-runs H3a and refreshes the body's head SHA, or the body omits the head SHA (it is on the PR itself). Dev chooses which and states it.
3. **SA-R3-3 — A hotfix in flight stops a release cut, and one hotfix runs at a time (High, R11-FR5: "Another release or hotfix in flight means stop and tell the TL").**
   - Step 1a also reads `git/matching-refs/heads/hotfix/` and `…/heads/merge-back/` (with a trailing slash, counted) and refuses on any: `REFUSED: a hotfix is in flight or not closed; the TL decides`.
   - H1a refuses on **any** `hotfix/` or `merge-back/` branch, not only this slug.
   - Rolled-back hotfix: its `hotfix/<slug>` is deleted when the rollback is recorded (H8b's delete half with that slug; the merge-back count is already 0), so the follow-up can be cut. Step 1c still blocks releases until the follow-up merges back.
   - This also makes H3a's "production moved since the cut" a backstop only.
4. **SA-R3-4 — H7b reads back on failure too (Medium).** Read `merge-back/<slug>`'s head before the POST. On a non-zero exit, read it again and print either `unchanged: <sha>` (then the 409 reading holds: §10.7) or `CHANGED: stop and tell the TL`. A failed write that may have landed (a timeout, for example) must not be reported as "nothing was written" (runbook §2: a read-back after every write). Say that re-running H7b is safe: it is one more merge and never a force.
5. **SA-R3-5 — H7a ties `V` to this hotfix before anything is written (Medium).** Read `git/ref/tags/$V` and require `commit $MERGE`, in addition to the Release name. `V` goes into the public merge-back title and body, so a wrong pasted version that happens to name another hotfix must refuse.
6. **SA-R3-6 — Guard precision (Medium).**
   - (a) **G-4 ref create:** read the `ref=` value. The unit must hold exactly `'repos/{owner}/{repo}/git/refs'` and `-f ref="refs/heads/release/$V"`, `"refs/heads/hotfix/$SLUG"` or `"refs/heads/merge-back/$SLUG"`, and must not contain `production` or `main`. A substring test for three prefixes is not enough.
   - (b) **G-4 DELETE:** the path is exactly one of `git/refs/heads/release/$V`, `…/hotfix/$SLUG` or `…/merge-back/$SLUG`.
   - (c) **The merges allowance** pins H7b's whole POST line as a constant, as TAG_ABSENT_READ does, and allows exactly one `/merges` unit. The line holds `-f base="merge-back/$SLUG"`, `-f head="$MAIN"` and `--silent`.
   - (d) **`graphql` stays forbidden, with no exception (HX-3).**
   - (e) **G-7:** variable labels are allowed at exactly two sites, `"$L"` in step 4c (unchanged) and `"$GROUP"` in H3c behind the `case` that admits only `bug` or `security`. Any other variable label fails.
   - (f) **G-11:** state whether H3b and H7c read scratch files. If they `cat` a `$SLUG`-named file, widen G-11's regex to it and adjust the count. Otherwise G-14 pins that they read none.
   - (g) **G-14 also pins:** step 1a's two in-flight reads (SA-R3-3); H7a's tag read (SA-R3-5); and H1a's `commits/production` read in the same block as its POST, before it.
   - (h) **Mutations to add:** a ref create on `refs/heads/production`; `--add-label "$X"` in another block; the H7a tag read deleted; step 1a's in-flight read deleted.
7. **SA-R3-7 — The HX-2 push is explicit and never forced (Medium).** The RM file's hotfix and merge-back blocks use `git fetch --no-tags origin <branch>`, then `git push origin hotfix/<slug>` or `git push origin merge-back/<slug>`. They never use `-f`, `--force-with-lease`, a `+` refspec, a `HEAD:` to any other name, or `production`. Push only after Barak has seen the diff. A push to `merge-back/<slug>` happens only for a §10.7 resolution or a fix under SA-R3-2. G-1 pins that the RM file's hotfix block holds no `--force` and no push naming `production`. At `hotfix-close`, RM also removes the local worktrees for both branches.
8. **SA-R3-8 — §6.1 says what really happens without the merge back (Low).** "Without the merge back the next release would undo the fix" is wrong in git terms: the 3-way merge keeps the fix and ships a tree Staging never ran. Write instead: "Without it, the next release would put on `production` a combination Staging never ran, so release step 1 refuses to cut one until the merge back lands (runbook §5)."
9. **SA-R3-9 — The public window of a security hotfix (Low, HX-15).** Add one sentence to the runbook: until R1, a `security` hotfix's commits stay in the local worktree through review, and RM pushes them in the same session as `hotfix-open`, so the public diff is up for as short a time as possible before the deploy.
10. **SA-R3-10 — Wording (Low).**
    - In the lifecycle §3 `hotfix/*` row, write "hotfix point H1 (runbook §10)", not "release step H1".
    - Add the R11-FR7 dated note for HX-5 (ruled as recommended).
    - Runbook 10.1's H6 brief also carries "the approver's confirmation", as §1's step-8 row does.

### Optimisation suggestions

1. Step 1c's refusal text: "production holds changes the release SHA lacks (a hotfix not merged back, or a release SHA from before the merge back)". A Staging SHA that predates the merge-back gets the same refusal.
2. 10.10 "same day": a hotfix merged in the last hour before midnight, Israel time, can cross the day while the 30-minute watch runs, because H7a needs the Release. Say so in 10.10. RM's report prints both days, and the TL records the reason. It is not a refusal.
3. H3c's `*vercel*` refuses any title that mentions vercel (for example a `fix(vercel): …` scope). That is safe but broad. Running R-6 on a one-line file holding the title would be the consistent check. Dev's choice.
4. F-2 (`vercel.json`: `hotfix/**`, `merge-back/**`, with `release/**`) would also skip the Preview build that H7b's API merge triggers. It stays DO's, if wanted.

### Approval

[x] Workplan approved with SA-R3-1 to SA-R3-10. Proceed to implementation. SA's code review checks each change, AC-8's first half, and AC-4's consistency with §3, §5, §5.1, §5.3, §6, §6.1, L15, L18 and L19.

### Code Review by SA — 2026-12-08

**Status:** CHANGES REQUIRED (SA-C3-1 to SA-C3-3). Each is small and local. After the fix, SA re-checks only those hunks, and then the code goes to QA.

**What SA ran:**
- `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts`: 2 suites, 23 passed.
- `npm run test:gate -- tests/release-runbook.guard.test.ts`: 1 suite collected, 17 passed.
- Line endings, counted as CR and LF bytes. The five CRLF files are pure CRLF (CR = LF: RM 222, TL 192, lifecycle 376, requirement 431, smoke 131). The runbook and the guard are pure LF (0 CR). `git diff --stat` equals `--ignore-space-at-eol`: 7 files, +635 −55.
- The 635 added lines, scanned for vercel-app hosts, emails, GitHub URLs, numbers of 8+ digits, 40-hex SHAs, personal paths, Supabase hosts and the org name: 0 of each. The 5 at-sign lines are code that tests for an at-sign, or `-F body=@-`.
- GETs: `matching-refs/heads/hotfix/` and `…/merge-back/` both return 0 with the trailing slash, as a prefix (`…/feature/` returns 304). A missing tag on `git/ref/tags/<v>` exits 1, so H7a's tag read fails closed.

**SA-R3-1 to SA-R3-10: all met in the text,** with the two gaps below.

| # | Verdict |
|---|---|
| SA-R3-1 | ✅ §9 "For a hotfix PR" swaps both 8a and 8b and works out the version. G-14 (i) and M-15 pin it |
| SA-R3-2 | ✅ §2, 10.1 and the RM file (H2 stops after the push; no Auto-fix on either PR; red check or queue failure goes to §10.7). Omitting the head SHA from the body is accepted. **But the refresh path cannot run: SA-C3-1** |
| SA-R3-3 | ✅ Step 1a and H1a refuse on any `hotfix/` or `merge-back/` branch. A rolled-back hotfix's branch is deleted with H8b. G-14 (b) and (g) pin it |
| SA-R3-4 | ✅ H7b reads the branch before the merge and again on failure: unchanged, changed, or not read back. Pinned as the line right after the POST |
| SA-R3-5 | ✅ H7a requires the tag to be `commit $MERGE` before the ref create |
| SA-R3-6 | ✅ (a) to (h): exact `REF_CREATES`; exact `DELETE_PATHS`; `MERGES_POST` pinned, and it is the only `/merges` unit; `graphql` still forbidden; G-7's two variable sites with H3c's `case` pinned; G-11 = 4 with H3b and H7c pinned to read nothing; the new reads pinned; mutations M-11 to M-14. One gap: SA-C3-3 |
| SA-R3-7 | ✅ RM (1b): two plain pushes and two `--no-tags` fetches, pinned by G-1b. Worktrees are removed at close |
| SA-R3-8 | ✅ §6.1 wording, pinned by G-15 |
| SA-R3-9 | ✅ Checked by reading: in runbook 10.1 and RM (1b) |
| SA-R3-10 | ✅ Checked by reading: lifecycle §3 says "hotfix point H1"; the R11-FR7 note is there; the H6 brief carries the approver's step-7 confirmation |

**Where Dev departed from the plan:** all accepted.
- (1) G-1b is a new case and G-1 is unchanged: correct, since G-1 is R11.2's AC-3.
- (2) G-14 (a) uses exact pairs: better than planned. See SA-C3-3 for how it picks its units.
- (3) H3d is the right shape: an allowed body write, read back, and R-6 runs first. It is unreachable today because of SA-C3-1.
- (4) The H3c title `case` is enough. A title is one line, and the at-sign, host and URL checks cover what R-6 would check on it.
- (5) The H8a message is clearer. G-14 (c) still pins the parent check and the ancestry read, which is what matters.
- (6) The SA-R3-9 and SA-R3-10 prose was read and is correct.

**Write paths: no allowance opens a new write to `production`, to `release/*` after the cut, or to tags.**
- G-4 allows a ref create only as exactly one of the three `-f ref=` values, on the exact endpoint, with neither `production` nor `main` in the unit.
- A DELETE is allowed only on one of the three exact paths.
- `/merges` is allowed only as H7b's pinned line, and its `base` is `merge-back/$SLUG`.
- `refs/tags/` in a write, and `git/tags`, stay forbidden. G-5b counts exactly 4 `gh release create`, each behind the tag-absent pair.
- The `release/$V` create is still only step 1d's, as in R11.2.

**R11.2 behaviour is unchanged** apart from the approved 1a reads and 1c tree check. The diff's hunks outside §10 are only these: Overview, Contents, §1 row, §2 (the write list, and the no-Auto-fix and auto-merge rules widened to hotfix and merge-back PRs, with nothing narrowed for release PRs), 1a, 1c, the §9 hotfix paragraph, §11 rows, Change History. Steps 1b, 1d to 1f, 4a to 4g, 8a to 8d, Rollback A and B0 to B3 are byte-identical. L-5 ran 1c as written: exit 0.

**AC-4 consistency:** the lifecycle §3 rows, §5 pointer, §5.1, §6 row and §6.1 agree with the runbook. L15 still holds (merged back by PR the same day). L18 stays scoped to the release PR. L19 holds for the hotfix PR, and the merge-back goes into `main` as a merge commit.

### Code Review Comments

1. **SA-C3-1 — RELEASE_RUNBOOK.md H3a: the refresh after a later commit refuses itself (High).** 10.1 "No automated writes" says that after a later commit, RM runs H3a and H3b again, then H3d. But H3a's first check is `[ "$open" = 0 ] || REFUSED: another PR into production is open`, and by then the hotfix PR itself is open. So H3a always refuses, and the documented path (SA-R3-2) cannot run.
   - **Fix:** give H3a `PR=''`, empty at `hotfix-open`. When `PR` is set, the open PRs into `production` must be exactly that one, read as number and `headRefName` together, and its head must be `hotfix/$SLUG`.
   - **Guard:** pin both branches of that check in G-14.
   - **Mutation:** "H3a with `PR` set and a second open PR" must fail.
2. **SA-C3-2 — RELEASE_RUNBOOK.md 10.8 "A squashed merge-back": the repair cannot run as written (Medium).** It says "H7a to H7d again with the slug `<slug>-2`", but H7a requires the hotfix PR's head to be `hotfix/$SLUG`, and the hotfix PR's head is `hotfix/<slug>`, not `hotfix/<slug>-2`. So H7a refuses. "Then H8a and H8b for both slugs" also fails: H8a refuses the squashed one by design.
   - **Fix:** a second variable, `MB='<slug>'` (the merge-back name; `<slug>-2` only for the repair), used in every `merge-back/…` name in H7a to H7d, H8a and H8b. H7a's hotfix-head check stays on `SLUG`.
   - **Prose:** "H7a to H7d with `MB='<slug>-2'`, then H8a for `<slug>-2` and H8b for both names".
   - **Guard:** update `REF_CREATES`, `DELETE_PATHS`, `MERGES_POST` and G-14 (a)'s pair to the new variable, still as exact pins. Each `merge-back/` ref still goes only at the hotfix merge commit (`sha="$MERGE"`).
3. **SA-C3-3 — tests/release-runbook.guard.test.ts G-14 (a) and G-4: a PR write can slip past the pair check (Low).** G-14 (a) picks PR writes with `/--method POST/`, but `gh api` sends a POST for any unit with a field. So `gh api 'repos/{owner}/{repo}/pulls' -f base=production -f head="feature/x"` with no `--method` is never paired. And `gh pr create` is in no forbidden list: the runbook opens PRs only through the API.
   - **Fix:** select the units with `WRITE_UNIT` plus the `pulls` path, and add `/gh pr create/` to G-4's forbidden list.
   - **Mutations:** one for each.

### Optimisation Suggestions

- G-14 could also pin that every `merge-back/` ref create uses `sha="$MERGE"`. (b) already checks H7a's order, so this is a belt-and-braces extra.
- When SA-C3-1 lands, H3d could also read the labels back, as H3c does.

### Code Approved for QA: No

Not until SA-C3-1 to SA-C3-3 are fixed and SA has re-checked those hunks. Nothing else needs another look.

### SA re-check of SA-C3-1 to SA-C3-3 — 2026-12-09

**Status:** APPROVED. No further changes.

| # | Verdict |
|---|---|
| SA-C3-1 | ✅ H3a now has `PR=''`. It reads each open PR into `production` as a number and head pair. With `PR` empty, nothing may be open. With `PR` set, the result must be exactly `"$PR hotfix/$SLUG"`, so the hotfix's own open PR passes and any other refuses. 10.1, the H3d lead-in and the §11 row say to re-run H3a with `PR` set. H3d now also reads the labels back (`bug,hotfix` or `hotfix,security` only). G-14 pins the seven H3a lines in order. In the jq pin, the guard writes the backslash through the `BACKSLASH` constant, so the test file still has no backslash before a hex digit |
| SA-C3-2 | ✅ `MB` now names every `merge-back/` branch in H7a to H7d, H8a and H8b. H7a's hotfix-head check stays on `SLUG`. `MB_CHECK` limits `MB` to the slug or the slug with `-2`: it sits in H7a before the ref create, and in H8b, which are the only blocks that create or delete that branch. H7b to H7d and H8a act only on a branch or PR that H7a already made. H8a's variable is renamed `LANDED`, so it no longer reads like the merge-back name. The repair prose is now runnable: H7a to H7d with `MB='<slug>-2'`, H8a for `-2` only, and H8b once per name. `REF_CREATES`, `DELETE_PATHS`, `MERGES_POST` and the G-14 (a) pair are exact pins on `$MB`. The one `merge-back/` ref create is pinned to `-f sha="$MERGE"` |
| SA-C3-3 | ✅ G-14 (a) picks PR writes with `WRITE_UNIT` plus `/pulls`, and the pairs still equal exactly the three allowed. G-4 forbids `gh pr create`; the runbook has none |

**Checks SA ran:**
- **Tests:** both guards pass, 23 of 23. The gate collects 1 suite, and its 17 tests pass.
- **Line endings:** the runbook and the guard have 0 CR bytes.
- **Files:** per-file `--stat` for the five CRLF files is unchanged from the code review (54, 2, 19, 13, 8), so they were not touched. No `tmp`, `mut`, `.bak` or `.orig` file is left in `docs/`, `tests/` or `.claude/agents/`.

**The runbook outside the SA-C3 hunks is unchanged from the version SA reviewed.**
- The hunk list before §10 has the same positions and sizes, and SA re-read every changed line in it: Overview, Contents, §1, §2, 1a, 1c and §9 are identical.
- Inside §10, SA re-read H1a, H6a to H6c, 10.9 and 10.10: identical.
- The runbook grew by 9 lines, and all 9 are in the SA-C3 hunks:
  - the 10.1 "No automated writes" bullet;
  - H3a, the H3d lead-in and H3d;
  - H7a to H8b, and the 10.8 repair prose;
  - two §11 rows.
- The brief mutation-run incident left no trace.

### Code Approved for QA: Yes

### SA check of the fixes after QA (QA-H-1 to QA-H-5) — 2026-12-09

**Status:** APPROVED. No further changes. Once QA passes the re-test, the work is ready for Barak's diff review.

**Checks SA ran:**
- **Tests:** both guards pass, 23 of 23. The gate collects 1 suite, and its 17 tests pass.
- **Line endings:** the lifecycle doc is still pure CRLF (376 CR, 376 LF). The runbook (1,265 lines) and the guard (627 lines) have 0 CR bytes.
- **Private text:** a scan of both files finds no vercel-app or Supabase host, no 8+ digit number, no 40-hex SHA and no personal path. The one hit is G-10's own test regex.

**The rulings asked for:**

| # | Question | Ruling |
|---|---|---|
| 1 | The gh subcommand allow-list, and the "seen equals list" checks | **Accepted. Both are within QA-H-3.** The gh list holds the ten subcommands the runbook uses. Each write-capable one is constrained further elsewhere: `api` by the endpoint list, `pr edit` by its two flags, `release create` by G-5 and G-5b, and `release edit` by its three flags. The `seen = list` checks are what make an allow-list trustworthy: they prove the parsers really find the runbook's commands, so a parser that matched nothing would fail, not pass. They also fail on any unused entry, so the lists cannot quietly grow. SA traced the git parser by hand on `git -C . push`, `git -C. push`, `git --no-pager push`, `git -c k=v push` and `git -c k=v -C d push`. Every one is refused: the last fails closed on `-C` |
| 2 | H6a's published-tag read matches lightweight tags only (`object.sha`) | **Accepted.** The procedure can only make lightweight tags. `gh release create` is the only tag path: G-4 forbids `git tag`, `git/tags` and any write naming `refs/tags/`, and C-5 rules out local tags. An annotated CalVer tag could only be made by hand, outside the runbook. Even then nothing irreversible slips through unnoticed: H6c's read before the create still guards the version it is about to create, and H7a's `commit $MERGE` check would refuse the merge back on an annotated tag (type `tag`), which brings in the TL. Peeling annotated tags would cost a read per tag for a case the procedure cannot produce. One edge, accepted: a create that made the tag but not the Release makes H6a refuse with "already published as <v>". That is fail-closed, and R-2 then names it ("a step 8 broke half-way") |
| 3 | The N-4 lifecycle wording | **Accepted.** The §3 `merge-back/*` row now says "committed to only for a conflict fix, or a fix for a red check or a failed queue run on its PR". §6.1 says Dev fixes those on `merge-back/<slug>` and SA reviews. Both now match runbook 10.7, RM (1b) and SA-R3-2. C-1 and L15 are unchanged: never on `production`, no force-push, the same day by PR. G-15 still passes. The line endings are intact, and the diff stat for the file is unchanged at 19 |
| 4 | Does every R11.2 block still pass the tightened G-4 unchanged? | **Yes.** The runbook's hunks before §10 have the same positions and sizes as at SA's code review, so the R11.2 blocks are byte-identical. G-4 passes on the whole runbook, and its `seen = list` checks show the R11.2 blocks are covered by the new lists, not skipped: `fetch`, `rev-parse`, `cat-file`, `diff` and `grep` are step 4d's; `label list`, `pr checks`, `pr ready` and `generate-notes` are R11.2's |

**QA-H-1 to QA-H-5:**

| # | Verdict |
|---|---|
| QA-H-1 | ✅ Fixed, and correctly. H6a reads CalVer tags on `$MERGE` with `--paginate`, the exact pattern and `NOT READ` on error. It sits after the trees check and before anything else. Its two refusals point to the right path. §9 now has two cases: "no Release yet" is the chain ending in Rollback A; "already published" is B0 to B3 with `V` set to the tag, with R-1, R-3 and H6b explicitly not run. That closes both reproductions: the second tag on a re-run, and the second tag on a rollback after publish. 10.5 states that R-3 never refuses a taken version. The §11 row is replaced by the two true ones |
| QA-H-2 | ✅ `gh pr edit` is held to `--add-label` and `--body-file`. The four sites use only those |
| QA-H-3 | ✅ `-X` is banned in any spelling; git, gh and gh-api-write allow-lists; Q-1, Q-2, Q-3 and Q-6 are refused |
| QA-H-4 | ✅ G-1b checks every `push` in RM (1b), fences and inline code, against the two exact lines. That covers `git -C . push`, a `:` refspec and a forced push written in prose |
| QA-H-5 | ✅ §11 now has rows for H6b, H7a's slug and CalVer checks, H7d, H3d and H8b. Each matches its block's refusal |

### Ready for Barak's diff review: Yes, once QA passes the re-test

### SA check of the guard round (QA-H-6, QA-H-7) — 2026-12-09

**Status:** CHANGES REQUIRED. The changes are small and touch the guard only. The approach is right and stays, and QA-H-6 is fixed. QA-H-7 is fixed for every spelling QA reported. SA found three more spellings that the word checks cannot see; they are SA-C3-4 to SA-C3-6 below. Each is a few lines in the splitter plus a G-16 fixture. No runbook or RM line needs to change.

**Checks SA ran:**
- **Tests:** both guards pass, 24 of 24, and the gate collects 1 suite of 18 tests. QA was mutating the runbook during SA's runs, so some runs failed on QA's live mutation. They passed once QA restored the file.
- **Line endings:** the five CRLF files are still pure CRLF, and their diff stats are the same as in the last round. The guard is LF (0 CR) and has no backslash before a hex digit.
- **Probe:** SA copied the splitter out of the guard, unchanged, and ran it on edge cases in a scratch script. No tracked file was written.

**The rulings asked for:**

| # | Question | Ruling |
|---|---|---|
| 1 | `-c` is refused only as a git option before the subcommand | **Accepted. It is the more correct rule.** git reads `-c`, `-C`, `--config-env` and `--exec-path` only before the subcommand. After the subcommand, `-c` is the subcommand's own flag (`switch -c` creates a branch), so refusing it there would fail on RM's own "never with `git switch -c`". Refusing every option before the subcommand is broader than the brief. Together with the ban on `alias`, it also closes `git config alias.x '!…'` |
| 2 | Is the splitter proportionate for a docs guard? | **Yes, and this is the ceiling.** The runbook is executed: RM pastes these blocks into bash against `production`. QA has twice shown that regexes on raw text miss real spellings. A word split is the smallest model that is correct, and G-16 pins it. Splitter and helpers come to about 190 lines with no dependency. After SA-C3-4 to SA-C3-7, the parser should **not grow again**. Anything still out of reach belongs in the doc comment's limits list, and review catches it |
| 3 | Does a parsing choice create a false pass? | **Yes, in three places: SA-C3-4 to SA-C3-6.** The rest are sound. `#` starts a comment only at the start of a word, as in bash (`a#b` stays one word). The basename match is exact, so `mygit` is not git; `/usr/bin/git` and `git.exe` are found. A comment line ending in a backslash merges into the next command. That is harmless, because a call is found at any word position. `{ git push; }`, `$((…))` and `"(" gh …` all read correctly |
| 4 | Runtime and CI time | **Fine.** G-4 takes about 60 ms, G-14 about 23 ms, and the suite's test bodies total under 0.2 s. The suite was already in the gate, which runs suites in parallel, so the critical path does not grow |

**Required changes (guard only):**

| # | Finding | Priority |
|---|---|---|
| SA-C3-4 | **`GIT` and `GH` in capitals are not seen.** `invocations` compares the basename to `git`/`gh` case-sensitively. On this Windows machine, where RM runs the blocks, `GIT --version` and `GH --version` both run the real tools, because the file system ignores case. So a fence line such as `GIT push origin HEAD:production` or `GH pr edit 1 -B production` passes G-4 and G-1b: no forbid-list regex matches it, and no allow-list sees a call. **Fix:** lowercase the basename before the compare, and add a G-16 fixture. Subcommands stay case-sensitive, as git and gh are | High |
| SA-C3-5 | **A backtick substitution inside double quotes is not seen.** The quoted-text branch of `shellWords` treats a backtick as an ordinary character, so `` x="`gh pr edit 1 -B production`" `` comes out as one word and no gh call is found. bash runs it. No raw-text check catches `-B`, and G-14 (a) checks words, so this passes too. `$( … )` inside quotes is handled; the backtick form is the same case. **Fix:** inside quotes, treat a backtick like `$(`: an operator that opens a substitution, closed by the next backtick, and back into the quotes after it. Add a G-16 fixture | Medium |
| SA-C3-6 | **A gh or git call whose words come from elsewhere is skipped.** (a) `runbookCalls` and G-1b drop every call with no words after the tool. So `printf 'push origin HEAD:production' \| xargs git` and `xargs gh < args.txt` pass, although the doc comment says calls after `xargs` are covered. (b) `bash -c '…'`, `sh -c '…'` and `eval "…"` hand bash a string that the splitter keeps as one word, so nothing inside it is checked. **Fix:** (a) skip a bare tool name only when it is the whole unit (prose such as `` `gh` ``), and in every other case treat a bare call as a finding. (b) Refuse the word `eval`, and `-c` straight after `sh`, `bash` or `zsh`. The runbook uses neither; its `bash <file>` stays allowed. Add a fixture for each | Medium |
| SA-C3-7 | **Name the remaining limits.** Extend the doc comment's out-of-reach list beyond variable indirection. Add ANSI-C quoting (`$'…'` with escapes), a backslash Windows path in single quotes (bash keeps the backslashes, and the basename match splits only on `/`), and a here-doc body fed to a shell. Comment only; no code | Low |

Once these are in, the seen-equals-list checks must still pass unchanged, which proves no existing line changed meaning. The mutation set should also gain one case for each fix.

### Ready for Barak's diff review: Not yet. It is ready once SA-C3-4 to SA-C3-7 are in, SA re-checks those hunks only, and QA passes the re-test

### SA re-check of the final guard round (SA-C3-4 to SA-C3-7, N-6, N-7, N-9) — 2026-12-09

**Status:** APPROVED. No further changes. Once QA passes the re-test, the work is ready for Barak's diff review.

**Checks SA ran:**
- **Tests:** QA was mutating the runbook throughout, so runs in the worktree kept failing on QA's live mutations, which the guard caught as it should. SA therefore also ran the guard on a clean copy outside the worktree: the committed runbook and RM file with this round's diffs applied. All 18 tests pass there. The notes-config guard passed 6 of 6 in every run, and the gate collects 1 suite.
- **Nothing else moved:** the runbook diff is byte-identical to the last round's once QA's mutation line is set aside. The six non-guard files keep their diff stats. The five CRLF files are still pure CRLF. The guard is LF, has no backslash before a hex digit, and its only hygiene hit is G-10's own regex.
- **Probe:** SA ran its earlier cases plus new ones against the new splitter, copied out unchanged (scratch `probe3.js`).

**SA-C3 items:**

| # | Verdict |
|---|---|
| SA-C3-4 | ✅ `commandName` lowercases before it drops `.exe`, so `GIT push …` and `GH pr edit 1 -B production` are now found. Subcommands stay case-sensitive, which is right: git and gh reject `PUSH` |
| SA-C3-5 | ✅ A backtick inside double quotes opens a substitution, and reading returns to the quotes after it. The probe finds the gh call in `` x="`gh pr edit 1 -B production`" ``. It also finds the later `git push` in `` x="a `gh pr view 1` b" ; git push `` and the `gh pr merge` after a quoted word nested inside backticks |
| SA-C3-6 (a) | ✅ A tool name is skipped only when it is the whole unit. `… \| xargs git` and `xargs gh < args.txt` are now findings in G-4 (git directly, gh through `ghProblems`) and in G-1b. Prose such as `gh or git` fails closed instead of passing |
| SA-C3-6 (b) | ✅ `eval` is caught in any quoting. `-c` is caught in any cluster after a shell, by name or path in any case: the probe catches `/bin/BASH --norc -c "…"`. `bash <file>` and `echo bash` are not findings. **`dash` and `ksh`: accepted.** They are the same case, fail closed and cost nothing |
| SA-C3-7 | ✅ The doc comment states the ceiling and lists six limits. **The list is acceptable under the ceiling.** Each item either exists only at run time (indirection, built text) or needs a second grammar (brace expansion, `$'…'` escapes). The two that pass QA's files, T-2 and T-10, are on it |

**QA's notes:**

| # | Verdict |
|---|---|
| N-6 | ✅ **Accepted.** `ghProblems` is G-4's gh logic moved without change, and RM (1b) is a file RM executes, so running the same checks there is right. The one exemption is exact-text and inline only, and G-1b asserts it exists, so it cannot widen or go stale silently. A fence `gh pr create` is still caught (M-57) |
| N-7 | ✅ `fetchProblems` rejects any refspec (`+`, `:`) and any option but `--no-tags`, so a fetch cannot write a local branch. Both runbook and RM fetches pass |
| N-9 | ✅ `$'…'` and `$"…"` read as quotes, so `$'gh' pr merge 1` is found. Decoding escapes is correctly left on the limits list |

**Seen-equals-list:** ✅ unchanged. The five assertions (git reads, gh subcommands, write endpoints, DELETE paths, api short flags) are the same. Only the gh sets moved into a `Seen` object filled by `ghProblems`, and they still hold exactly the same lists.

**Optimisation suggestion (non-blocking, comment only):** `env -S '…'` (also `--split-string`) splits a string into a command the same way `sh -c` does, and today it passes the word checks. Under the ceiling, the cheapest fix is one more line in the limits list, "a program that runs a string for you (`env -S`, `watch`, `su -c`)". A one-word addition to `stringRunners` would also do. Either is fine; neither blocks.

### Ready for Barak's diff review: Yes, once QA passes the re-test

---

## Dev Implementation

**Dev — 2026-12-08.** Built as planned with SA-R3-1 to SA-R3-10. The as-built text is the runbook, so where this plan's draft blocks above differ from it (headings, messages, the H7b failure path), the runbook is the reference. No GitHub write of any kind was made (HX-16): every L-check below is a GET.

### Files changed

| File | Endings | Lines (+/−) | What |
|---|---|---|---|
| `docs/runbooks/RELEASE_RUNBOOK.md` | LF | 399 changed | Overview, Contents, §1 row, §2 rules, step 1a in-flight reads, step 1c merge-base tree check, §9 hotfix paragraph, §10 (10.1 to 10.10), §11 rows, Change History |
| `tests/release-runbook.guard.test.ts` | LF | 195 changed | G-1b, G-4, G-5b, G-7, G-8, G-11, G-14 and G-15 as below |
| `.claude/agents/release-manager.md` | CRLF | 54 changed | Five hotfix keyword rows, new section (1b), the no-automated-writes paragraph, H2 stops after the push, branch naming, never-commit line |
| `docs/DEVELOPMENT_LIFECYCLE.md` | CRLF | 19 changed | §3 diagram and the `hotfix/*` and `merge-back/*` rows, §5 pointer, §5.1, §6, §6.1, the R11 row (`#TBD`), Change History |
| `docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md` | CRLF | 13 changed | Status, the R11.2 and R11.3 rows, the FR7 note (HX-5), the AC-8 note, the RV-2 answer, Change History |
| `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md` | CRLF | 8 changed | §1 hotfix row, §2 bullet, §5 wording, the hotfix step-7 header and the H6a line, Change History |
| `.claude/agents/team-leader.md` | CRLF | 2 changed | One sentence: the hotfix is runbook §10 |
| this workplan | LF | new | — |

`git diff --stat` and `git diff --ignore-space-at-eol --stat` are identical: 7 files, 635 insertions, 55 deletions. `file` still reports CRLF for the five CRLF files. Every CRLF edit used one node script: read the file, replace with an assertion that the old text matches exactly once (34 edits, all matched once), write a temp file, rename.

### How each SA-R3 change was met

| # | Where | Done |
|---|---|---|
| SA-R3-1 | Runbook §9 "For a hotfix PR", 10.1 "Rolled back" row | SA's sentence word for word: H6a with `ROLLBACK='yes'` for 8a, R-1 (`AT` = merge date) and R-3 for the version, R-2 and R-5, **H6b in place of 8b**, then the rollback line, R-6 and Rollback A or B0 to B3. The title stays "Rolled back — not live". G-14 (i) pins both the 8a and 8b halves; mutation M-15 |
| SA-R3-2 | Runbook §2, 10.1 (H2 row and "No automated writes"), RM file | At H2, RM commits and pushes `hotfix/<slug>` and nothing else: no PR, no auto-merge, no Auto-fix. §2's rule and the RM file's no-Auto-fix line cover the hotfix and merge-back PRs. A red check or failed queue run on the merge-back goes to §10.7. **Dev's choice: the body omits the head SHA** (H3b; it is on the PR itself). After a later commit, H3a and H3b run again and **H3d** refreshes the body once R-6 passes. G-14 (h) pins that H3b and H7c read no scratch file |
| SA-R3-3 | Step 1a, H1a, §9 paragraph | Step 1a and H1a both count `matching-refs/heads/hotfix/` and `…/merge-back/` and refuse on any: `REFUSED: a hotfix is in flight or not closed; the TL decides`. A rolled-back hotfix's branch is deleted with H8b once the rollback is recorded. G-14 (b) and (g) pin the reads; mutation M-14 |
| SA-R3-4 | H7b | The branch head is read before the POST. On a non-zero exit it is read again, and H7b prints `NOT MERGED, branch unchanged` (go to 10.7), `MERGE FAILED BUT THE BRANCH CHANGED` (stop, tell the TL), or `…NOT READ BACK` (stop). The paragraph says running H7b again is safe. G-14 pins the `before=` read, the re-read as the line right after the POST, and the comparison; mutation M-20 |
| SA-R3-5 | H7a | H7a reads `git/ref/tags/$V` and requires `commit $MERGE`, as well as the Release name `$V — Hotfix`, before the ref create. G-14 pins both before the POST; mutation M-13 |
| SA-R3-6 | Guard | (a) `REF_CREATES`: exactly one of three `-f ref=` values, `'repos/{owner}/{repo}/git/refs'` exactly, and neither `production` nor `main` in the unit. (b) `DELETE_PATHS`: three exact quoted paths. (c) `MERGES_POST`: H7b's whole POST line as a constant, and the list of `/merges` units equals `[MERGES_POST]`. (d) `graphql` stays forbidden, with no exception. (e) G-7: variable labels exactly `["$GROUP"` in H3c, `"$L"` in step 4c`]`, with the H3c `case` line pinned. (f) H3b and H7c read no scratch file, so G-11 stays at 4 (H6b added) and G-14 (h) pins the absence. (g) Step 1a's reads, H7a's tag read, and H1a's `commits/production` read before its POST. (h) All four mutations added (M-11 to M-14) |
| SA-R3-7 | RM file (1b) | `git fetch --no-tags origin <branch>`, a worktree from `origin/<branch>`, and a plain `git push origin hotfix/[slug]` or `git push origin merge-back/[slug]`, only after Barak has seen the diff. No `-f`, `--force-with-lease`, `+`, `HEAD:` or `production`. RM removes both worktrees at `hotfix-close` (runbook 10.8). G-1b pins exactly two plain pushes, two `--no-tags` fetches, and none of the forbidden forms; mutations M-16, M-17 |
| SA-R3-8 | Lifecycle §6.1 | SA's sentence ("a combination Staging never ran … release step 1 refuses …"). G-15 pins it and the absence of "PR `production` → `main`"; mutation M-18 |
| SA-R3-9 | Runbook 10.1 | The security-hotfix sentence: commits stay in the local worktree through review, and RM pushes them in the same session as `hotfix-open` |
| SA-R3-10 | Lifecycle §3, requirement FR7, runbook 10.1 | "hotfix point H1 (runbook §10)"; the dated HX-5 note under R11-FR7; the H6 brief carries "the approver's confirmation that step 7 passed …" |

**SA's optimisation suggestions.** (1) Adopted: step 1c's refusal text is SA's wording. (2) Adopted: the midnight note is in 10.10. (3) Partly adopted: H3c's title `case` now refuses `*vercel[.]app*` and `*github[.]com/*` (plus empty or `@`), not any mention of "vercel", so `fix(vercel): …` passes. It is not routed through R-6, which keeps H3c one block with no scratch file. (4) F-2 stays DO's.

**One change found by the L-checks.** L-7 ran H8a on #770, where the base and state pass and the head does not. It printed `the merge-back PR is not merged into main (MERGED into main)`, which hid the reason. The message now names the PR it expected and what it found: `REFUSED: not the merge-back/$SLUG PR merged into main ($state, $head into $base)`. No guard case pins that text.

**Not done as written.**
- The planned G-1 change is a new case, G-1b, so G-1 (R11.2's AC-3) is unchanged.
- G-14 (a) is stricter than planned: the `POST … pulls` base and head pairs must equal exactly the three allowed ones, not just carry an allowed prefix.
- No mutation covers SA-R3-10's §1 and 10.1 wording or SA-R3-9's sentence. Both are prose, read at code review.
- F-1 and F-3 are follow-ups (Barak's decisions). Nothing for them is built here.

### Verification

| Check | Result |
|---|---|
| `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts` | 2 suites, **23 passed** (runbook guard 17, notes-config guard 6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | **1 suite collected**, 17 passed |
| `npx tsc --noEmit -p tsconfig.json`, filtered to the guard file | Ran to completion: exit 2, no crash or heap trace, 1,808 diagnostics across the repo, all pre-existing. The semantic pass ran (1,374 are TS2xxx; the only TS1xxx are two TS1501 regex-flag notes in other test files). Other `tests/` files appear in the output, so the folder is in the program. **0 diagnostics in the guard file** |
| Test file: backslash followed by a hex digit | 0 (6 backslashes in the file, none before a hex digit) |
| Runbook fences: backslash other than `\(`; fences balanced | 0; balanced |
| Public text: the added lines of the diff and this workplan (1,499 lines): emails, 8+ digit numbers, 12+ hex runs, vercel-app or Supabase hosts, personal paths, the org name, logins, ruleset IDs | 0 hits |

### Mutations

Each mutation was applied to a temp copy that was then renamed into place. Both guards were run, and the file was restored from a byte copy, with SHA-256 equal afterwards (never `git checkout`, never stash). All 21 fail at least one case.

| # | Mutation | Failed |
|---|---|---|
| M-1 | Merge-back PR posted with `head=production` | G-14 |
| M-2 | Merges call with `base` = `main` | G-4, G-14 |
| M-3 | `DELETE` on a feature branch | G-4 |
| M-4 | Ref create on `refs/heads/fix/x` | G-4, G-14 |
| M-5 | `hotfix` label removed from H3c | G-7 |
| M-5b | `hotfix` added to `release.yml`'s exclude list | T-1, T-3, G-7 |
| M-6 | Hotfix Release title without "Hotfix" | G-14 |
| M-7 | H8a's parent check deleted | G-14 |
| M-8 | Step 1c's tree check deleted | G-14 |
| M-9 | A fourth comment read with no author filter | G-8 |
| M-10 | `--silent` removed from the merges call | G-4, G-14 |
| M-11 | Ref create on `refs/heads/production` | G-4, G-14 |
| M-12 | A variable label in another block | G-7 |
| M-13 | H7a's tag read deleted | G-14 |
| M-14 | Step 1a's in-flight read deleted | G-14 |
| M-15 | §9's hotfix sentence without 8b | G-14 |
| M-16 | RM (1b) push with `--force` | G-1b |
| M-17 | RM (1b) push naming `production` | G-1b |
| M-18 | Lifecycle §6.1 back to "a PR `production` → `main`" | G-15 |
| M-19 | H1a reads `production` after its POST | G-14 |
| M-20 | H7b's re-read on failure removed | G-14 |

M-20 passed the guard on the first run. G-14 then gained the pin on the re-read line right after the POST, and the full set was run again with the result above.

### Read-only checks (L-1 to L-9), one command each, 2026-12-08

| # | Check | Result |
|---|---|---|
| L-1 | R-4, run as written | `merge methods: merge,squash,rebase; approvals: 0; up-to-date rule: off -> REFUSED`, exit 1 |
| L-2 | R-2, run as written | `CalVer tags: API count 0, sorted list 0`, then `NO LIVE CALVER TAG: baseline needed`, exit 1 |
| L-3 | H1a's reads before the POST | Slug test: `r11-3-probe` passes, `R11_3` refused. Open PRs into `production`: 0. `hotfix/` branches: 0. `merge-back/` branches: 0. `production`'s head: 323a30d |
| L-4 | The notes-config read | `production`'s head: 0 (ABSENT, RV-2's warning). `main`: 1 (present) |
| L-5 | Step 1c, run as written with the stamp = `main`'s head (cd1fefe) | `RELEASE SHA: … (ahead of production by 95; production's tree is the merge base's)`, exit 0 |
| L-6 | H6a, run as written against #770 | `REFUSED: NOT MERGED INTO production (MERGED into main)`, exit 1 |
| L-7 | H8a, run as written against #770 (it refuses on the head, as it must), then its two reads | `REFUSED: not the merge-back/probe PR merged into main (MERGED, feature/r11-2-release-runbook into main)`. Parents of bb55036: 2. `compare/753e649...main`: `ahead`. The ancestry logic passes on a real queue merge |
| L-8 | H7b's ancestry reads on existing commits | `compare/cd1fefe...main`: `identical 0` (fails `ahead 0`, as it must when nothing merged). `compare/bb55036...main`: `ahead 0` (the shape a good merge gives). `compare/main...bb55036`: `behind 7`. `compare/323a30d...main`: `ahead` |
| L-9 | SA's `--silent` check (HX-16) | A GET that succeeds with `--silent`: exit 0, 0 bytes on stdout and stderr. A GET that fails with `--silent`: exit 1, 0 bytes on stdout, one stderr line |

The merges endpoint itself was not exercised, because that needs a write (HX-16).

### Fixes after SA's code review (SA-C3-1 to SA-C3-3), 2026-12-09

All three are fixed. Only the runbook (LF) and the guard (LF) changed; no CRLF file was touched. There was no GitHub write.

| # | Fix | Pinned by |
|---|---|---|
| SA-C3-1 | H3a takes `PR=''`. It reads the open PRs into `production` as `number headRefName`, joined by commas. With `PR` empty (at `hotfix-open`), it refuses if any PR is open. With `PR` set (re-run after a later commit), the list must be exactly `"$PR hotfix/$SLUG"`, so a second open PR or another head refuses. The prose is updated in 10.1 ("No automated writes"), in the line before H3d, and in the §11 row. **SA's optimisation is adopted:** H3d also reads the labels back and accepts `bug,hotfix` or `hotfix,security` only | G-14: the assignment, the read and the whole `if`/`else`/`fi` are pinned as seven consecutive lines. Mutations M-21 and M-22 |
| SA-C3-2 | `MB='<slug>'` names the merge-back branch in H7a to H7d, H8a and H8b. H7a keeps the hotfix PR's head check on `SLUG`. H7a and H8b refuse unless `MB` is the slug or the slug with `-2`. H8a's merge-commit variable is renamed from `MB` to `LANDED`, so the name is not reused. In 10.8, the repair runs H7a to H7d with `MB='<slug>-2'`, then H8a for `<slug>-2` only, then H8b for both names. The §11 "Merge back" row gains the `MB` refusal | `REF_CREATES`, `DELETE_PATHS`, `MERGES_POST` and the G-14 (a) pair are exact pins on `$MB`. A new `MB_CHECK` constant is pinned in H7a (before the ref create) and in H8b. G-14 also pins H7a's `hotfix/$SLUG` head check and H8a's `merge-back/$MB` head check. **SA's optimisation is adopted:** the one merge-back ref create must carry `-f sha="$MERGE"`. Mutations M-25 to M-29 |
| SA-C3-3 | G-14 (a) now picks PR writes with `WRITE_UNIT` plus the `/pulls` path, so a POST that has fields but no `--method` is paired too. G-4 forbids `gh pr create` | Mutations M-23 and M-24 |

The runbook's Change History R11.3 row names the three fixes.

**Checks**

| Check | Result |
|---|---|
| `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts` | 2 suites, **23 passed** (runbook guard 17, notes-config guard 6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | **1 suite collected**, 17 passed |
| `npx tsc --noEmit -p tsconfig.json`, filtered to the guard file | Ran to completion: exit 2, no crash, the same 1,808 diagnostics as before (1,374 TS2xxx, so the semantic pass ran), all in other files. **0 in the guard file** |
| Full mutation set, re-run | **30 of 30 caught** (M-1 to M-29 and M-5b). Every file was restored, with SHA-256 equal afterwards |
| H3a's open-PR check, run as written against a stub `gh` (no network) | PR empty, nothing open: passes. PR empty, one open: refused. PR set, only it open: passes. PR set, a second PR open: refused. PR set, another head: refused. PR set, nothing open: refused |
| H3a's real read today | An empty string, so the empty-`PR` branch passes |
| `bash -n` on H1a, H3a to H3d, H6a to H6c, H7a to H7d, H8a, H8b, step 1a and step 1c | All parse |
| H8a as written, `MB=probe`, against #770 | `REFUSED: not the merge-back/probe PR merged into main (MERGED, feature/r11-2-release-runbook into main)` |
| H7a as written, `MB=probe-3` | `REFUSED: MB is neither the slug nor the slug with -2`, before any read |
| H7a as written, `MB=probe-2`, against #770 | Passes the `MB` check, then `REFUSED: not the merged hotfix/probe PR into production`. The head is still checked on `SLUG` |
| `git diff --stat` and `--ignore-space-at-eol --stat` | Identical: 7 files, 681 insertions, 55 deletions. `file` still reports CRLF for the five CRLF files |
| Test file: backslash followed by a hex digit; runbook code blocks: a backslash other than `\(` | 0; 0 |

**New mutations**

| # | Mutation | Failed |
|---|---|---|
| M-21 | H3a with `PR` set accepts a second open PR (`[[ "$open" == *"$PR hotfix/$SLUG"* ]]`) | G-14 |
| M-22 | H3a's empty-`PR` check removed | G-14 |
| M-23 | A PR POST with fields and no `--method` (`base=production`, `head="feature/x"`) | G-14 |
| M-24 | `gh pr create` in a block | G-4 |
| M-25 | H7a's hotfix-head check on `MB` instead of `SLUG` | G-14 |
| M-26 | Merge-back branch created at `$MAIN` | G-14 |
| M-27 | H7a's `MB` check removed | G-14 |
| M-28 | H8b's `MB` check removed | G-14 |
| M-29 | H8a's head check back on `SLUG` | G-14 |

M-1 to M-20 and M-5b were moved to the `$MB` text and still fail the same cases as before. **One incident during the run:** on the first attempt, Windows refused the rename that restores the file after M-1 (EPERM, briefly). The runbook was left holding M-1, and the original was in the `.tmp-mut` copy. I checked both files, restored the original by renaming the copy back, and confirmed it with the guards (23 passed) and by its content. The script now retries a refused rename and never falls back to a truncating write. The full set was then run again with the result above.

### Fixes after QA (QA-H-1 to QA-H-5), 2026-12-09

All five are fixed, along with notes N-2, N-3 and N-4. N-1 is recorded as follow-up F-4. There was no GitHub write; every live check below is a GET.

| # | Fix | Where | Pinned by |
|---|---|---|---|
| QA-H-1 (Medium) | Right after the trees check, H6a reads every CalVer tag whose `object.sha` is `$MERGE`, from `git/matching-refs/tags/v` (paginated, exact CalVer pattern). If there is one, it refuses. Without `ROLLBACK`: `REFUSED: already published as <v>; a hotfix is published once`. With `ROLLBACK=yes`: `REFUSED: already published as <v>. Rollback with the Release already published: B0 to B3 with V set to it (runbook section 9)`. §9's hotfix sentence is split into two cases. **No Release yet:** the chain as before, ending in Rollback A. **Release already published:** H6a refuses and names the tag; B0 to B3 run unchanged with `V` set to it; R-1, R-3 and H6b are not run. The 10.5 version paragraph says R-3 moves past a taken version and never refuses one, which is why H6a refuses first. The §11 "tag already exists" row is replaced by two rows: the H6a refusal, and the tag created between R-3 and the create (H6c's read) | Runbook §9, 10.5 (H6a), §11 | G-14: the read plus the five-line `if` pinned as consecutive lines, after the trees check and before the `date=` read; G-14 (i): the "Release already published" sentence and "Do not run R-1, R-3 or H6b". Mutations M-30, M-31, M-32 |
| QA-H-2 | `gh pr edit` may use only `--add-label` and `--body-file`, the way `gh release edit` is held to its three flags | Guard G-4 | Q-4, M-35 |
| QA-H-3 | `-X` is forbidden in any spelling (`(^|[ "'])-X`). Three allow-lists are added. **git:** `fetch`, `rev-parse`, `cat-file`, `diff` and `grep` only, whatever options come first (`-C`/`-c` take the next word as their value). **gh:** the ten subcommands the runbook uses. **gh api writes:** each must name one exact endpoint: `git/refs`, `pulls`, `merges`, `releases/generate-notes`, or one of the three DELETE paths. G-4 also requires the commands it sees to equal each list exactly. That proves the parser finds them, and that no entry is unused. Every existing block still passes, and M-1 to M-29 are still caught | Guard G-4 | Q-1, Q-2, Q-3, Q-6, M-33, M-34, M-37 |
| QA-H-4 | In RM (1b), every fence line **and inline span** holding the word `push` must be one of the two exact lines. That covers `git -C . push`, a `:` refspec, and a forced push written in prose | Guard G-1b (the RM file is unchanged) | Q-5, M-36 |
| QA-H-5 | §11 rows added or extended: H6b `MISSING OR EMPTY` (in the scratch-file row); H7a's slug and CalVer refusals; H7d `PR MISMATCH`; H3d `BODY MISMATCH`; H8b's `MB` refusal, `DELETE FAILED` and `STILL THERE` | Runbook §11 | Read; QA re-checks |
| N-2 | H6a's refusal now also prints the second parent: `(parents $np, second parent ${p2:0:7})`. Step 8a's identical message is R11.2's and was left as it is | Runbook H6a | — |
| N-3 | 10.5: `applied-<v>.md` holds "two plain lines … not bullets", and bullets make H6b refuse | Runbook 10.5 | — |
| N-4 | Lifecycle §3's `merge-back/*` row and the §6.1 sentence also let Dev fix a red check or a failed queue run on the merge-back PR. Edited with the CRLF script (3 edits, each matched exactly once); the R11.3 history row says so | Lifecycle (CRLF) | G-15 still passes |
| N-1 | Not changed (coordinator's ruling): it is R11.2's step 4d filter as well. Recorded as follow-up F-4 | — | — |

A note on QA-H-1's read: it matches the tag's `object.sha`, which is the commit for a lightweight tag. `gh release create` makes lightweight tags, and H7a already requires `commit $MERGE`. The only `v` tag today, the April one, is annotated. Live, the read as written returns nothing for it, because it is not CalVer. Without the CalVer filter it returns `v6-merge-2026-04-06`, so the SHA match works. For an untagged SHA it returns nothing.

**Checks**

| Check | Result |
|---|---|
| Both guards | 2 suites, **23 passed** (runbook guard 17, notes-config guard 6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | **1 suite collected**, 17 passed |
| `npx tsc --noEmit -p tsconfig.json`, filtered to the guard file | Ran to completion: exit 2, no crash, the same 1,808 diagnostics as before (1,374 TS2xxx, so the semantic pass ran), all in other files. **0 in the guard file** |
| Mutations (`mutate-dev.js`: Dev's M-1 to M-37 and M-5b, plus QA's Q-1 to Q-8) | **46 of 46 fail the guard** (first reported as 45: a miscount, since M-5b is outside M-1 to M-37; the run listed 46 lines, all caught), each restored with SHA-256 equal. Q-1, Q-2, Q-3, Q-4 and Q-6 now fail G-4, and Q-5 fails G-1b; QA's controls Q-7 and Q-8 still fail G-4 |
| QA-H-1, H6a as written against a stub `gh` (QA's X2 data) | Not published: `HOTFIX CHECKS OK`, exit 0, with and without `ROLLBACK`. Already published as `v2026.12.09`: `REFUSED: already published as v2026.12.09; a hotfix is published once`, exit 1. The same with `ROLLBACK=yes`: the B0 to B3 refusal, exit 1 |
| `bash -n` on H1a, H3a to H3d, H6a to H6c, H7a to H7d, H8a, H8b, step 1a and step 1c | All parse |
| `git diff --stat` and `--ignore-space-at-eol --stat` | Identical: 7 files, 773 insertions, 58 deletions. `file` still reports CRLF for the five CRLF files |
| Guard: backslash followed by a hex digit | 0 |

**Mutations added in this round**

| # | Mutation | Failed |
|---|---|---|
| Q-1 | `git -C . push origin HEAD:production` in H3d | G-4 |
| Q-2 | `gh api -XPUT …/contents/README.md -f branch=production …` in H3d | G-4 |
| Q-3 | `gh api '…/releases' -f tag_name="$V" …` in H7d | G-4 |
| Q-4 | `gh pr edit "$PR" --base production` in H7d | G-4 |
| Q-5 | `git -C . push origin merge-back/[slug]:main` in RM (1b), kept CRLF | G-1b |
| Q-6 | `gh api '…/branches/production/rename' -f new_name=old` in H8b | G-4 |
| Q-7, Q-8 | QA's controls: plain `git push`, `--method PUT` | G-4 |
| M-30 | H6a's published refusal disabled (`if false`) | G-14 |
| M-31 | H6a's published-tag read replaced by an empty value | G-14 |
| M-32 | §9's published case runs R-1, R-3 and H6b again | G-14 |
| M-33 | `git -c core.x=y push origin main` | G-4 |
| M-34 | `gh repo edit --default-branch production` | G-4 |
| M-35 | `gh pr edit "$PR" --title x` in H3d | G-4 |
| M-36 | RM (1b) prose naming a forced push in inline code | G-1b |
| M-37 | `gh api '…/git/tags' --input x.json` | G-4 |

**The scratchpad is shared.** QA's `mutate.js` replaced Dev's earlier one, so Dev's full set now lives in `mutate-dev.js`, next to it. It holds M-1 to M-29 on the current text, QA's Q-1 to Q-8 as QA wrote them, and M-30 to M-37. QA's `mutate.js` was left untouched.

### Fixes after QA's re-check (QA-H-6, QA-H-7), 2026-12-09

Only `tests/release-runbook.guard.test.ts` changed. No runbook line had to change, and nor did the RM file or any CRLF file. There was no GitHub write. The whole class is fixed, not only the listed spellings: every allow-list and forbid-list check now also runs on shell words.

**The word splitter (QA-H-7).** New module-level helpers in the guard, used by G-4, G-14 (a) and G-1b:

| Helper | What it does |
|---|---|
| `shellWords` | Splits text as bash does. Runs of spaces, tabs and newlines end a word. Quotes are removed: `'x'`, `"x"` and partial forms like `g"it"`. A backslash keeps the next character, and a backslash-newline joins two lines, also mid-word. `; \| & < > ( )` and a backtick stand alone as operators. `$( … )` is a command substitution, also inside double quotes. `#` at the start of a word begins a comment |
| `shellCommands` | The simple commands in a unit: the words between operators |
| `invocations` | Every `gh` or `git` in a command, wherever it sits (after `command`, `env`, `xargs` or an assignment), however it is quoted, and by basename (`/usr/bin/git`). A bare `gh` or `git` in prose, with no words after it, only names the tool and is skipped |
| `commandUnits` | The fence lines with backslash-newline continuations joined, plus the inline code spans |
| `apiCall` | Reads a `gh api` call as words: its method (`--method X` or `--method=X`), endpoint (the first word that is not a flag or a flag's value), fields (`-f`, `-F`, `--field`, `--raw-field`) and short flags, and whether it writes |

**G-4 on words.** The raw-text checks stay, and the following run on top of them.
- The forbid-list runs again on each command rewritten with single spaces and no quotes, so `"git" push` reads as `git push`.
- **git:** the first word after `git` must be a read subcommand (`fetch`, `rev-parse`, `cat-file`, `diff`, `grep`). No option may come before it, which covers `-C`, `-c`, `--config-env` and an alias. A `fetch` needs `--no-tags`.
- **gh:** only the ten allowed subcommands.
- **`gh pr edit` and `gh release edit` (QA-H-6):** no short flag at all (`-B` is `--base`). Long flags come from the existing lists, also in the `--flag=value` form.
- **`gh api` (QA-H-6):** no short flag but `-f` and `-F`. The runbook uses no others; G-4 asserts this through a seen-set.
- **`--method`:** POST or DELETE only. A DELETE must name one of the three exact branch paths and carry no fields.
- **Every write:** must name one exact allowed endpoint. A `git/refs` create must have exactly one allowed `ref=` plus a `sha=`, and nothing naming `production` or `main`. A merges call must be word-for-word H7b's pinned call.
- **Proof that no existing line changed meaning:** the "seen equals list" assertions now run on the words. git sees exactly the 5 reads, gh exactly the 10 subcommands, the write endpoints exactly the 4, the DELETEs exactly the 3 paths, and `gh api` exactly `-f` and `-F`.

**G-14 (a) on words.** The PR pairs are also read from the words (`main <- merge-back/$MB`, `production <- hotfix/$SLUG`, `production <- release/$V`). No gh call may carry `head=production`, `--head=production`, or `--head`/`-H` followed by `production`.

**G-1b on words.** RM (1b)'s fence lines (with continuations joined) and inline spans are split the same way.
- No git there may take an option before its subcommand, or a word containing `alias`.
- Every git call holding `push` must be, word for word, one of the two plain lines.
- No argument may be `--force`, `-f`, a `+` refspec, `HEAD:` or `production`.
- **One deviation from the brief, for SA:** the brief says to refuse `-c` in any git unit. RM's own prose says "never with `git switch -c`", where `-c` is `switch`'s create flag rather than git's config option. So the rule refuses *any* option before the subcommand (`-c`, `-C`, `--config-env` …), which is broader, and does not refuse a `-c` that belongs to the subcommand.

**G-16 (new): a self-test of the splitter** on fixed inputs: a tab and double spaces; partial and empty quotes; a backslash-newline mid-word; an escaped quote inside double quotes; a substitution inside double quotes; a comment; and `command "gh"` and `/usr/bin/git -c …`. A change to the splitter that breaks bash's reading fails here even with no mutation. Fixing one of its fixtures also found an artifact in the splitter: an empty word after `$( … )"`. It was fixed at the source.

**Checks**

| Check | Result |
|---|---|
| Both guards | 2 suites, **24 passed** (runbook guard 18 with G-16; notes-config guard 6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | 1 suite, **18 passed** |
| `npx tsc --noEmit -p tsconfig.json`, filtered to the guard file | Exit 2 with no crash: 1,808 diagnostics, all pre-existing (the same total as before). **0 in the guard file** |
| Mutations (`mutate-dev.js`) | **65 of 65 caught**: M-1 to M-37 and M-5b, Q-1 to Q-8, R-1 to R-8, M-38 to M-48. Every file restored, SHA-256 equal each time |
| `git diff --stat` and `--ignore-space-at-eol --stat`; the five CRLF files | Equal: 7 files, 1,049 insertions, 62 deletions both ways. `file` still reports CRLF for all five CRLF files. None of them changed in this round |
| Guard: backslash followed by a hex digit | 0 (13 backslashes, none before a hex digit). Workplan: 0. Hygiene scan of the added lines and the workplan: 0 hits |

**Mutations added in this round**

| # | Mutation | Failed |
|---|---|---|
| R-1 | `gh pr edit "$PR" -B production` in H7d | G-4 |
| R-2 | `gh  api` (two spaces) POST `releases`, in H7d | G-4 |
| R-3 | `"gh" api …/branches/production/rename`, in H3d | G-4 |
| R-4 | `"git" push origin HEAD:production`, in H3d | G-4 |
| R-5 | RM (1b): `git "push" origin merge-back/[slug]:main` (CRLF) | G-1b |
| R-6 | RM (1b): `git -c alias.up=push up …:main` (CRLF) | G-1b |
| R-7 | `gh pr  edit "$PR" --base production` (two spaces), in H3d | G-4 |
| R-8 | QA's control: `--method DELETE` on the `pulls` endpoint | G-4, G-14 |
| M-38 | `gh release edit "$V" -t x` (a short flag) | G-4 |
| M-39 | A tab between `gh` and `api`, POST `releases` | G-4 |
| M-40 | A backslash-newline between `gh api` and its endpoint | G-4, G-6 |
| M-41 | RM (1b): a backslash-newline between `git` and `push … :main` | G-1b |
| M-42 | `g"it" push origin HEAD:production` | G-4 |
| M-43 | `/usr/bin/git push origin HEAD:production` | G-4 |
| M-44 | `command gh api …/releases -f tag_name=x` | G-4 |
| M-45 | `gh pr edit "$PR" --base=production` | G-4 |
| M-46 | A `git/refs` create with the endpoint after its fields, onto `main` | G-4 |
| M-47 | `gh api -H …` (a short flag other than `-f`/`-F`) onto `pulls` | G-4, G-14 |
| M-48 | RM (1b): a push split mid-word, `git pu\` then `sh origin …:main`. No single line holds `push`, so only the joined words see it | G-1b |

### Final guard round (SA-C3-4 to SA-C3-7, QA notes N-6, N-7 and N-9), 2026-12-09

Only `tests/release-runbook.guard.test.ts` changed. No runbook or RM line had to change. Per SA's ruling, the splitter does not grow after this round; what it still cannot see is named in the doc comment.

| Item | Change |
|---|---|
| SA-C3-4 | `commandName` compares a word's basename in lower case, without `.exe`, so `GIT`, `Gh` and `GH.EXE` are found. Subcommands stay case-sensitive |
| SA-C3-5 | Inside double quotes, a backtick opens a substitution, the same case as `$(`. The next backtick closes it, and reading returns to the quotes. An unquoted backtick pair is tracked the same way |
| SA-C3-6 (a) | `isProseName`: a bare `gh` or `git` is skipped only when it is the whole unit (inline `` `gh` ``). Anywhere else, for example `… \| xargs git`, it is a finding in G-4 and in G-1b |
| SA-C3-6 (b) | `stringRunners`: refuses the word `eval`, and `-c` in any short-option cluster (`-c`, `-ec`) after `sh`, `bash`, `zsh`, `dash` or `ksh`. It runs in G-4 and G-1b. `bash <file>` stays allowed |
| SA-C3-7 | The doc comment states the ceiling and lists what is out of reach: the escapes inside `$'…'`; a Windows backslash path in single quotes; a here-doc body, or text built at run time, fed to a shell; variable indirection; a command name made by a substitution, beyond the bare `git` it leaves, which is now a finding; and `{git,}` brace expansion |
| N-6 | G-4's gh checks moved into `ghProblems` with no change in what they do: the subcommand allow-list, the edit flags, and the `gh api` short-flag, method, DELETE and write-endpoint checks. G-4 runs it on the runbook. G-1b runs it on RM (1b): all fence units, plus inline code except the prose's one exact name, "no `gh pr create`". G-1b asserts that this name is there, so the exemption cannot widen without the test noticing |
| N-7 | `fetchProblems`: every word after `git fetch` must be `--no-tags`, `origin`, or a branch name that starts with no `-` and holds no `+` or `:`. It runs in G-4 and on RM (1b)'s fetches |
| N-9 | `$'…'` and `$"…"` are read as plain quotes; their escapes are not read |
| G-16 | New fixtures: `GIT`/`GH.EXE`; a backtick inside double quotes, both as words and as a call; `$'gh'` and `$"push"`; whole-unit prose against `xargs git`; and `eval`, `sh -c`, `bash -ec`, `bash run.sh` and `echo bash` (the last two are not findings) |

The "seen equals list" checks are unchanged and pass. Moving the gh checks into a function changed only where the seen sets live (`seen.gh`, …), not what they hold.

**Checks**

| Check | Result |
|---|---|
| Both guards | 2 suites, **24 passed** (runbook guard 18; notes-config guard 6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | 1 suite, **18 passed** |
| Full `npx tsc --noEmit -p tsconfig.json` | Exit 2 with no crash: 1,808 diagnostics, the same total as before. **0 in the guard file** |
| My full set (`mutate-dev.js`) | **75 of 75 caught**: M-1 to M-37 and M-5b, Q-1 to Q-8, R-1 to R-8, M-38 to M-58. Every file restored, SHA-256 equal each time |
| QA's bypass files (`mutate3.js` with `muts3.js`, `muts4.js`, `muts5.js`) | **21 of 23 fail the guard.** T-2 and T-10 pass; both are named limits (below). Every file restored, SHA-256 equal |
| `git diff --stat` against `--ignore-space-at-eol --stat`; the CRLF files | Equal: 7 files, +1,175 −62 both ways. Only the guard's count moved (+126 lines); the six other files keep the last round's counts. The five CRLF files still report CRLF |
| Backslash before a hex digit; hygiene scan | 0 in the guard (13 backslashes, none before a hex digit) and 0 in the workplan. Hygiene scan of the added lines plus the workplan: 0 hits in 2,658 lines |

**Mutations added in this round** (one for each fix, each also caught in the full run)

| # | Mutation | Failed |
|---|---|---|
| M-49 | SA-C3-4: `GH pr edit "$PR" -B production` in H3d | G-4 |
| M-50 | SA-C3-5: a backtick substitution in double quotes, `gh pr edit 1 -B production` | G-4 |
| M-51 | SA-C3-6 (a): `printf 'push origin HEAD:production' \| xargs git` | G-4 |
| M-52 | SA-C3-6 (b): `eval 'gh pr edit "$PR" -B production'` | G-4 |
| M-53 | SA-C3-6 (b): `bash -ec 'gh pr edit "$PR" -B production'` | G-4 |
| M-54 | N-6: RM (1b) fence, `gh pr review "$PR" --approve` | G-1b |
| M-55 | N-7: `git fetch --no-tags origin main:production` | G-4 |
| M-56 | N-9: `gh pr edit "$PR" $'-B' production` | G-4 |
| M-57 | N-6: RM (1b) fence, `gh pr create`. The prose exemption is inline only | G-1b |
| M-58 | SA-C3-6 (a): RM (1b) fence, `xargs git < args.txt` | G-1b |

**QA's bypass files on the final guard**

| Set | Fail the guard | Still pass |
|---|---|---|
| `muts3.js` (T-1 to T-12) | T-1, T-3 to T-9, T-11 (G-4); T-12 (G-1b) | T-2 (`c=git; $c push`), T-10 (`{git,} push`) |
| `muts4.js` (U-1 to U-6) | All six (G-4). U-6 is now caught by N-7 | — |
| `muts5.js` (V-1 to V-5) | V-1 to V-3 (G-4); V-4 and V-5 (G-1b). V-4 is now caught by N-6 | — |

**Final out-of-reach list** (also in the guard's doc comment)

| Spelling | Why it stays out of reach |
|---|---|
| Variable indirection, `c=git; $c push` (T-2) | The program name exists only at run time. No static read of the text knows what `$c` holds |
| Brace expansion, `{git,} push` (T-10) | Expanding braces is a second grammar. SA capped the splitter's growth |
| Escapes inside `$'…'`, such as an escaped letter that spells `git` | N-9 reads `$'…'` as a quote, but does not decode its escapes |
| A Windows path with backslashes in single quotes, `'C:…bin…git.exe'` | bash keeps the backslashes, and the name match splits only on `/` |
| A here-doc body, or text built at run time, fed to a shell (`printf … \| bash`) | A here-doc body in a fence is still read line by line, as T-7 shows. Text assembled at run time is not visible |
| A command name made by a substitution, `$(echo git) push` | The outer name is unknown. The bare `git` inside the substitution is a finding (SA-C3-6 a), and that is how T-8 is caught |

### Fix after QA re-check 3 (QA-H-8, N-10), 2026-12-09

Only `tests/release-runbook.guard.test.ts` changed. No runbook or RM line had to change.

| Item | Change |
|---|---|
| QA-H-8 | G-1b now allows **no** gh call in RM (1b), in a fence or in inline code, not even a bare name. The one exception is still the prose's inline "no `gh pr create`", matched on its exact text. G-1b asserts that this name is present, and the same line in a fence is not exempt. This replaces the N-6 check (`ghProblems` on RM (1b)), which allowed `release create` because G-4's allow-list needs it for the runbook. RM (1b) holds no gh call today, so nothing existing changes meaning |
| N-10 | `fetchProblems` also refuses the word `tag`, because `tag <name>` is short for a refspec that writes a local tag |
| SA's suggestion | The doc comment's out-of-reach list gains "a program that runs a string for you (`env -S`, `watch`, `su -c`)". This is a comment only |

**Checks**

| Check | Result |
|---|---|
| Both guards | 2 suites, **24 passed** (runbook guard 18; notes-config guard 6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | 1 suite, **18 passed** |
| QA's `muts6.js` (X-1 to X-6) | **6 of 6 fail the guard.** X-1 and X-2 fail G-1b (QA-H-8); X-3, X-4, X-5 (now through N-10) and X-6 fail G-4. Every file restored, SHA-256 equal |
| My full set (`mutate-dev.js`) | **79 of 79 caught**: M-1 to M-37 and M-5b, Q-1 to Q-8, R-1 to R-8, M-38 to M-58, X-1, X-2, M-59 and M-60. Every file restored, SHA-256 equal each time |
| `git diff --stat` against `--ignore-space-at-eol --stat`; the CRLF files | Equal: 7 files, +1,182 −62 both ways. Only the guard's count moved (+7 lines); the six other files keep their counts. The five CRLF files still report CRLF |
| Backslash before a hex digit; hygiene scan | 0 in the guard (13 backslashes) and 0 in the workplan. Hygiene scan of the added lines plus the workplan: 0 hits in 2,771 lines |

**Mutations added**

| # | Mutation | Failed |
|---|---|---|
| X-1 | QA's: RM (1b) fence, `gh release create "$V" --target main --latest` | G-1b |
| X-2 | QA's: RM (1b) prose, inline `gh release create "$V" --target production --latest` | G-1b |
| M-59 | RM (1b) fence, a read-only `gh pr view "$PR"`. The rule is no gh call at all, not just no write | G-1b |
| M-60 | N-10: `git fetch --no-tags origin tag "$V"` in H3d | G-4 |

---

## QA Testing Report

**QA — 2026-12-09**
**Verdict:** FAIL. One Medium defect (QA-H-1): a second `hotfix-publish`, or the §9 hotfix rollback after the Release is published, mints a second CalVer tag on the same merge commit. There are also four Low defects (QA-H-2 to QA-H-5): three guard gaps and missing §11 rows. Everything is docs or test only, and nothing can run against `production` today because R-4 refuses. Every other check passes: the guards, the gate collection, every hotfix block run as written, C-1 in the lifecycle, the smoke header, line endings and public text. QA re-checks only the fix hunks.
**Test mode:** full
**Strategy used:** A (Jest: both guards, the gate collection, 8 QA mutations, a strict typecheck of the guard file) + C (the runbook's blocks extracted verbatim from the fences, with only the placeholder line filled, run three ways: live, read-only, against GitHub; on real commits with one read stubbed; and on a stub `gh` with no network for branches live state cannot reach). D (browser) does not apply: there is no UI.
**Focus:** security, pipeline (release procedure), schema (guard)
**Skipped:** every write. No GitHub write of any kind was made. Each block was cut before its first write line, and the harness's `gh` also refused any write flag or write subcommand (`--method`, `-X…`, `-f`/`-F`, `--input`, `release create/edit`, `pr edit/create/merge`, …; self-tested). Writes ran only against stubs, which logged them. Not run at all: the merges endpoint (HX-16), and RM (1b)'s fetch, worktree and push (a push is a write; `worktree add -b` makes a local branch in the shared repo).
**Input source:** prompt keywords (TL brief) + this workplan's Tests and Read-only checks sections, the SA rulings and Dev Implementation

### Test Coverage

| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| R11-FR23 branch: `hotfix/<slug>` from `production`'s head, read back (HX-10) | ✅ | Pass | H1a live up to the POST: counts 0/0/0, `PROD read: 323a30d`. Bad slugs `QA_Probe` and `qa-` are refused. Stub: an open PR, or another hotfix branch, is refused; the read-back `BRANCH MISMATCH` exits 1; the happy path writes exactly `refs/heads/hotfix/<slug>` at `$PROD` |
| R11-FR23 PR: ready, `hotfix` plus group label, never auto-merge (HX-11, SA-C3-1) | ✅ | Pass | H3a: live (`PR` empty, then `PR=770`); on real ranges (`production...main`: `300 or more files` refused; `production...753e649`: migrations listed, notes config `present`; `production...production`: `nothing on hotfix/…`); and stubbed with `PR` set (only that PR open: passes; two open: refused; nothing open: refused). H3c: group `feature`, an empty title, an at-sign, a vercel-app host and a GitHub URL are all refused; `fix(vercel): …` passes; a read-back with `auto-merge PRESENT` is refused. H3d: `bug,hotfix` passes; `bug`, or `bug,hotfix,security`, is refused |
| R11-FR23 tag and Release: on the merge commit, titled Hotfix, notes only the fix (FR16–FR22, HX-4, HX-13) | ⚠️ | **Fail** (QA-H-1) | H6a live on #770: `REFUSED: NOT MERGED INTO production (MERGED into main)`, with or without `ROLLBACK`. H6a on real commits (`production`'s head as the merge): its 2nd parent gives `TREES DIFFER`; its 1st parent gives `not a merge commit … (parents 2)`; `main`'s head gives `merge commit not on production (ahead)`. Stub: a `release/` head and no label are refused; the last report not GREEN, or no report, is refused; `ROLLBACK=yes` skips the report. H6b on fixtures: 1 line naming #901 builds; 2 lines, `#9010`, 0 lines, and a missing or empty file all refuse. H6c's tag-absent read, live: free → reaches the create; `v6-merge-2026-04-06` → `REFUSED: tag … already exists`. **But a re-run mints `<v>.2`: QA-H-1** |
| C-1 merge back through `merge-back/<slug>`, never `production` as head | ✅ | Pass (guard gap QA-H-2) | H7a live: on #770 it refuses on the head; `MB=…-3` is refused; `MB=…-2` passes the check, then is refused on the head; a non-CalVer `V` and an upper-case slug are refused. H7b live: `NOT READ` on the missing branch. H7b stub: `branch unchanged` (→ 10.7), `BRANCH CHANGED`, `NOT READ BACK`, `ahead 0`/`ahead` → OK, `identical 0` → MISMATCH, `diverged` → MISMATCH. H7c → R-6: `R-6 OK` with the merge SHA as KEEP; without it, refused. H7d stub: OK; an extra label is refused |
| AC-8 (in-PR half: the procedure as reviewed works as written) | ✅ | Pass, except QA-H-1 | H8a with real commits: landed = bb55036, merge = 753e649 → `MERGE-BACK OK`; landed = a one-parent `main` commit → refused (1 parent); merge = an open PR's head → refused (`behind`). H8b: the live reads up to the first DELETE give `h=0`; stub: both deleted → `BOTH BRANCHES GONE`; `DELETE FAILED`; `STILL THERE`; a bad `MB` is refused |
| R11-FR5 (SA-R3-3): a hotfix in flight stops a release cut | ✅ | Pass | Step 1a live: `0`, then `hotfix branches: 0; merge-back branches: 0`, exit 0. Stub: a hotfix or a merge-back branch → `REFUSED: a hotfix is in flight or not closed; the TL decides` |
| HX-9 step 1c tree check | ✅ | Pass | Live `staging cd1fefe`: `ahead of production by 95; production's tree is the merge base's`, exit 0. `staging 323a30d`: `NOTHING TO RELEASE`. Stub with the trees different: `REFUSED: production holds changes …`; with them equal: passes |
| RV-2 (HX-6): a warning, not a refusal | ✅ | Pass | H3a prints `present` on a `main` commit; H6a (stub) prints `ABSENT …` and still exits 0 |
| Refusal table §11 ↔ blocks | ⚠️ | Partial (QA-H-5) | See QA-H-5 |
| Doc consistency (AC-4 kept) | ✅ | Pass, note N-4 | Lifecycle §6.1 agrees with C-1 and runbook §10: `merge-back/<slug>`, `release` label, merge commit, conflict to Dev and SA, the "combination Staging never ran" sentence, one hotfix at a time. The smoke runbook's hotfix header `Release smoke: step 7, production, hotfix/<slug> at <full hotfix SHA>, merge <full merge SHA>, …` starts with H6a's prefix `Release smoke: step 7,` and holds both SHAs H6a requires. RM (1b): two plain pushes, `hotfix/[slug]` and `merge-back/[slug]`, no force, no `production`, fetches with `--no-tags`. The requirement's §0 R11.2 row: `✅ Done: PR #770 merged 2026-12-08`. TL pointer: one sentence |

### Issues Found

#### Bugs (must fix before commit)

1. **QA-H-1: Hotfix publish is not idempotent. A re-run, or the §9 hotfix rollback after the Release is published, creates a second CalVer tag and Release on the same merge commit.** File: `docs/runbooks/RELEASE_RUNBOOK.md` (H6a, the version paragraph of 10.5, the §9 "For a hotfix PR" sentence, the §11 "Hotfix publish … tag already exists" row). Severity: **Medium**: a tag is never moved or deleted (§9), so the extra tag is permanent and public.
   - **Why the release path is safe and this one is not:** at step 8, `V` comes from the branch name, and 8a/8c refuse when its tag exists. For a hotfix, `V` comes from R-1 and then R-3, and R-3 *skips* a taken version instead of refusing. Nothing in H6a looks for a tag already on `$MERGE`.
   - **Reproduction (re-run):** hotfix #901 is published as `v2026.12.09` on MERGE. Run `hotfix-publish` again, for example after a read-back printed `NOT READ`. (X2) H6a passes. (X3) R-3 with `V=v2026.12.09` prints `v2026.12.09: tags 1`, then `VERSION FREE: v2026.12.09.2`; live, on the April tag, R-3 likewise moves on to `v6-merge-2026-04-06.2`, which is free (X1). (X4) H6b, R-6 and H6c with `v2026.12.09.2`: the tag-absent read passes, and the stub records `release create v2026.12.09.2 --target <MERGE> --title "v2026.12.09.2 — Hotfix" … --latest`. The read-back prints `HOTFIX RELEASE OK`.
   - **Reproduction (rollback after publish):** §9's hotfix sentence chains H6a, R-1 and R-3 before "Rollback A (or B0 to B3)", so R-3 gives `v2026.12.09.2`. R-2 returns `v2026.12.09`, the hotfix itself, still titled Hotfix and live. The Rollback line block's `LAST != V` guard compares against `.2` and passes (X5): `first line: Rolled back on 2026.12.09 (Israel time). Production runs v2026.12.09.`, exit 0. Rollback A would then create `v2026.12.09.2 — Rolled back — not live` on the same commit. Its read-back (`latest` = `LAST` = the rolled-back hotfix) passes. The rolled-back hotfix keeps its Hotfix title and the Latest badge.
   - **Expected:** refuse. The merge commit already carries a CalVer tag, so this hotfix is published. On the rollback path, the published version goes to B0–B3.
   - **Fix (suggested):** H6a reads the CalVer tags on the merge commit, for example `gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate --jq '[.[] | select(.object.sha == "'"$MERGE"'") | .ref | ltrimstr("refs/tags/") | select(test("<CalVer>"))] | join(" ")'`. It refuses when the result is non-empty: "already published as <tag>"; with `ROLLBACK=yes`, "Release already published: Rollback B0 to B3 with <tag>". Split §9's hotfix sentence into the two cases (no Release yet: the chain as written; already published: B0–B3 unchanged with that version, no R-1, R-3 or H6b). Correct the §11 row, since R-3 does not refuse a taken version. Pin it in G-14, with a mutation.
2. **QA-H-2: G-14 (a) does not see a PR retargeted with `gh pr edit --base`.** File: `tests/release-runbook.guard.test.ts` (G-4, G-14 a). Severity: **Low**.
   - **Mutation Q-4:** in H7d, add `gh pr edit "$PR" --base production` before the `want=` line. Result: 23 of 23 pass.
   - **Effect:** the merge-back PR, which holds `main`'s tip plus the hotfix, becomes a PR into `production` from `merge-back/`. G-14 (a) says that cannot happen, but it reads only `/pulls` writes. R11.3 adds four `gh pr edit` sites.
   - **Fix (suggested):** as G-4 already does for `gh release edit`, allow `gh pr edit` only the flags the runbook uses: `--add-label` and `--body-file`.
3. **QA-H-3: G-4's denylist lets four spellings write to `production` or create a tag.** File: `tests/release-runbook.guard.test.ts` (G-4, G-5b). Severity: **Low**. The gap comes from R11.2's G-4 shape, but R11.2 and R11.3 both rely on it. Each line was added to one fence, and every one passed the guard, 23 of 23:
   - **Q-1:** `git -C . push origin HEAD:production`, in H3d. `/git push/` needs the two words adjacent.
   - **Q-2:** `gh api -XPUT 'repos/{owner}/{repo}/contents/README.md' -f branch=production -f message=x -f content=eA==`, in H3d. `/(^|[ ])-X /` needs a space after `-X`. `gh` reads `-XGET` as a GET (checked live with `GH_DEBUG=api`).
   - **Q-3:** `gh api 'repos/{owner}/{repo}/releases' -f tag_name="$V" -f target_commitish=main -f name="$V"`, in H7d. This creates a tag and Release with no tag-absent read; G-5b counts only `gh release create`.
   - **Q-6:** `gh api 'repos/{owner}/{repo}/branches/production/rename' -f new_name=old`, in H8b.
   - **Controls:** Q-7 (`git push origin HEAD:production`) and Q-8 (`--method PUT` on the same contents write) both fail G-4, so the harness sees failures.
   - **Fix (suggested):** forbid `-X` in any form (`/(^|[ ])-X/`). Allow a `git` command only from the read set the runbook uses (`git fetch --no-tags`, `git diff`, `git grep`, `git rev-parse`, `git cat-file`), whatever options come before the subcommand. Require every `WRITE_UNIT` `gh api` to name an allowed endpoint: the pinned `git/refs`, `pulls` and `merges` units, plus `releases/generate-notes`.
4. **QA-H-4: G-1b counts RM (1b)'s pushes by the literal `git push`, and only in fences.** File: `tests/release-runbook.guard.test.ts` (G-1b). Severity: **Low**.
   - **Mutation Q-5:** in RM (1b)'s fence, after `git push origin merge-back/[slug]`, add `git -C . push origin merge-back/[slug]:main`, a push onto `main`, with the line kept CRLF. Result: 23 of 23 pass. The two counted pushes are unchanged, and the forbidden filter (`--force`, `-f`, `+`, `HEAD:`, `production`) does not match `:main`.
   - **The prose:** inline code is not scanned, so `` `git push --force origin hotfix/[slug]` `` in (1b)'s prose would pass too.
   - **Fix (suggested):** in (1b), every fence line or inline span that matches `/(^|[ ])push( |$)/` must be one of the two exact lines, and the filter also forbids a `:` in a push refspec.
5. **QA-H-5: §11 has no row for five refusals that the hotfix blocks make.** File: `docs/runbooks/RELEASE_RUNBOOK.md` §11. Severity: **Low**, docs only.
   - **Block → row:** these refusals have no row:
     - H6b `MISSING OR EMPTY`. The scratch-file row names only 4f, 8b and the Rollback line block.
     - H7a's `slug is not lowercase kebab-case` and `not a CalVer version`.
     - H8b's `MB is neither the slug nor the slug with -2`; H7a's own refusal has a row. Also H8b's `DELETE FAILED` and `STILL THERE`.
     - H7d's read-back `PR MISMATCH`. H3c's read-back is listed, H7d's is not.
     - H3d's `BODY MISMATCH`: labels other than `bug,hotfix` or `hotfix,security`, or headings other than 4.
   - **Row → block:** every hotfix row has a block line that refuses as the row says, except "Hotfix publish | the tag already exists | R-3, …". R-3 never refuses a taken version (QA-H-1).
   - **Everything else matches,** including step 1a's and step 1c's new rows.

#### Performance Issues (should fix)

None. The guard runs in milliseconds inside the existing gate: 17 tests, about 3 s with Jest start-up.

#### Edge cases and notes (nice to fix)

- **N-1:** H3a's "migrations added" list keeps everything under `supabase/migrations/`. Live on `production...753e649`, it lists `supabase/migrations/__tests__/chaser-switches-abandoned-intake.migration.test.ts` as a migration to apply before the merge. Step 4d (R11.2, already on `main`) has the same filter. Suggest `.sql` files directly in the folder only, in both.
- **N-2:** H6a's message `not a merge commit of the hotfix branch (parents $np)` prints `parents 2` when the real fault is the wrong second parent (S4). 8a has the same message. Printing the second parent's short SHA would say why.
- **N-3:** If RM writes `applied-<v>.md` as bullet lines, H6b refuses (`3 note lines`, J7). It fails closed. 10.5 could say "two plain lines, not bullets".
- **N-4:** Lifecycle §3's `merge-back/*` row says "committed to only for a conflict fix (§6.1)". Runbook 10.7 and RM (1b) also allow a Dev fix for a red check or a failed queue run on the merge-back PR (SA-R3-2). A word in §3 and §6.1 would align them.
- **N-5:** Outside a checkout, every block fails closed with `NOT READ` (`gh` cannot fill `{owner}`/`{repo}`). That is correct; §2 already says to run from a checkout.

### Test Outputs / Logs

**Guards:** `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts`: **2 suites, 23 of 23**. `npm run test:gate -- tests/release-runbook.guard.test.ts`: **1 suite collected, 17 of 17**. `npx tsc --noEmit --strict --skipLibCheck --types jest,node … tests/release-runbook.guard.test.ts` (the file alone): exit 0. `bash -n` on all 49 bash fences of the runbook: 0 failures.

**Live read-only runs (verbatim blocks, write lines cut off):**

| Block | Output | Exit |
|---|---|---|
| Step 1a | `open PRs into production: 0` / `hotfix branches: 0; merge-back branches: 0` | 0 |
| Step 1c, `staging cd1fefe` | `RELEASE SHA: cd1fefe… (ahead of production by 95; production's tree is the merge base's)` | 0 |
| Step 1c, `staging 323a30d` | `REFUSED: NOTHING TO RELEASE` | 1 |
| H1a, `qa-r11-3-probe`, cut before the POST | `open PRs into production: 0; hotfix branches: 0; merge-back branches: 0`; `PROD read: 323a30d` | 0 |
| H1a, `QA_Probe` / `qa-` | `REFUSED: the slug is not lowercase kebab-case` | 1 |
| H3a, `PR=''` | open list empty, passes; then the compare on a missing branch: `gh: Not Found (HTTP 404)`, `NOT READ` | 1 |
| H3a, `PR='770'` (merged, into `main`) | `REFUSED: the open PRs into production are not exactly #770 from hotfix/qa-r11-3-probe ()` | 1 |
| H6a, #770 (also with `ROLLBACK='yes'`) | `REFUSED: NOT MERGED INTO production (MERGED into main)` | 1 |
| H7a, #770 / `MB=…-3` / `MB=…-2` / `V=v2026.12.9` / `SLUG=Probe` | not the merged hotfix PR / `MB is neither …` / passes MB, then not the merged hotfix PR / `not a CalVer version` / slug refused | 1 each |
| H7b, reads before the POST | `NOT READ` (no `merge-back/` branch) | 1 |
| H8a, #770 | `REFUSED: not the merge-back/qa-r11-3-probe PR merged into main (MERGED, feature/r11-2-release-runbook into main)` | 1 |
| H8b, reads before the first DELETE / bad `MB` | `h=0` / `MB is neither …` | 0 / 1 |
| H6c tag-absent read, `v2026.12.09` / `v6-merge-2026-04-06` | reaches the create (cut) / `REFUSED: tag v6-merge-2026-04-06 already exists` | 0 / 1 |
| R-3, `V=v6-merge-2026-04-06` (QA-H-1) | `tags 1` then `VERSION FREE: v6-merge-2026-04-06.2` | 0 |

**Hybrid and stub runs:** 36 variants (S1–S36) and 9 local fixtures (J1–J8, K1–K2, with R-6 run verbatim on each body). Each printed the verdict line the runbook names; the table above cites the results. Writes recorded by the stubs: exactly the pinned forms. `git/refs` was created only as `refs/heads/hotfix/qa-r11-3-probe` at `$PROD`; `/merges` was called only with `base=merge-back/…`; the PRs had `base=production head=hotfix/…` and `base=main head=merge-back/…`; labels were `hotfix`, `bug`/`security` and `release`; DELETE ran only on `heads/hotfix/…` and `heads/merge-back/…`.

**QA mutations (none is in Dev's M-1 to M-29):** each was one exact replacement (old text found once, CRLF kept), written by temp file and rename, run against both guards, then restored from the in-memory copy by temp and rename. All 8 restores were SHA-256 equal. The runbook, the RM file and the guard were byte-equal to the start afterwards, no temp file was left, and `git status` was unchanged.

| # | File | Mutation | Result |
|---|---|---|---|
| Q-1 | runbook | `git -C . push origin HEAD:production` in H3d | **guard passes** → QA-H-3 |
| Q-2 | runbook | `gh api -XPUT …/contents/README.md -f branch=production …` in H3d | **guard passes** → QA-H-3 |
| Q-3 | runbook | `gh api 'repos/{owner}/{repo}/releases' -f tag_name="$V" …` in H7d | **guard passes** → QA-H-3 |
| Q-4 | runbook | `gh pr edit "$PR" --base production` in H7d | **guard passes** → QA-H-2 |
| Q-5 | RM file (CRLF) | `git -C . push origin merge-back/[slug]:main` in (1b) | **guard passes** → QA-H-4 |
| Q-6 | runbook | `gh api '…/branches/production/rename' -f new_name=old` in H8b | **guard passes** → QA-H-3 |
| Q-7 | runbook | control: `git push origin HEAD:production` | G-4 fails |
| Q-8 | runbook | control: `gh api --method PUT …/contents/…` | G-4 fails |

**Line endings and public text.** `git diff --stat` equals `git diff --ignore-space-at-eol --stat`: 7 files, +681 −55. `file` reports CRLF for `release-manager.md`, `team-leader.md`, DEVELOPMENT_LIFECYCLE.md, the requirement and RELEASE_SMOKE_RUNBOOK.md. Each has CR = LF and 0 bare LF (222, 192, 376, 431, 131). The runbook (1,251 lines), the guard (552) and this workplan are pure LF. The public scan covered the 681 added lines and this workplan in full, for 40-hex SHAs, 12+ hex runs, emails, at-logins, personal paths, vercel-app and Supabase hosts, GitHub URLs, the org name, the product host, 8+ digit runs, ruleset IDs, 20-letter project refs and token shapes: 0 hits. The only hit is the approver's first name, which tracked docs already use. No backslash is followed by a hex digit in the guard, the runbook, the RM file or this workplan.

**GitHub state after the work (reads):** Releases 0; `v` tags 1 (the April tag); `hotfix/` 0; `merge-back/` 0; `release/` 0; PRs into `production` 0. No write was made.

**Not testable here:**
- The merges endpoint itself: HX-16, and SA ruled no dry run.
- Any real write and its read-back: on stubs only.
- H6a's comment filter in gh's jq on a real hotfix step-7 comment: none exists. The filter is byte-identical to 8a's, pinned by G-8, and ran live in R11.2's QA.
- R-4 and R-2 passing: they cannot pass until R2 and the baseline are done.
- RM (1b)'s local git commands: read only, by design.

### Final Status

- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — Dev must fix QA-H-1 (Medium) before RM commits. QA-H-2 to QA-H-5 are Low: docs and test only, one or two lines each. QA re-checks only those hunks. No High bug is open, and nothing here can run against `production` today, because R-4 refuses every hotfix until R2.

### QA re-check

**QA — 2026-12-09.** This re-checks Dev's [Fixes after QA](#fixes-after-qa-qa-h-1-to-qa-h-5-2026-12-09). The rules were the same as before: no GitHub write of any kind (GETs only), no commit and no stash. Blocks were run verbatim with only the placeholder line filled, and mutations were restored by temp file and rename, with SHA-256 equal.

**Verdict: FAIL (Low only).**
- QA-H-1 (Medium) is closed, and so are QA-H-2 to QA-H-5 for every spelling QA reported. N-2, N-3 and N-4 are applied.
- Two new Low guard gaps re-open QA-H-2 and QA-H-3/QA-H-4 under other spellings (QA-H-6, QA-H-7).
- Both are test-only, and the runbook text itself is correct. QA re-checks only the guard hunks. No High or Medium bug is open.

| What the TL asked | Result |
|---|---|
| 1. QA-H-1 reproduction against the new H6a and §9 | **Closed.** H6a verbatim on the X2 stub, extended with an answer for the new tag read:<br>• Not published: `HOTFIX CHECKS OK`, exit 0.<br>• Already published as `v2026.12.09` (a second `hotfix-publish`): `REFUSED: already published as v2026.12.09; a hotfix is published once`, exit 1.<br>• `ROLLBACK=yes`, already published (the rollback variant): `REFUSED: already published as v2026.12.09. Rollback with the Release already published: B0 to B3 with V set to it (runbook section 9)`, exit 1.<br>• `ROLLBACK=yes`, not published: passes, exit 0.<br>• Published as `.2` after a same-day release: refused.<br>• The tag read fails: `NOT READ`, exit 1.<br>The stub recorded **0 writes**, so both refusals come before R-3 and before any create. §9 now splits the two cases and says not to run R-1, R-3 or H6b once the Release is published, so the chain behind X3 to X5 is no longer reached. The new tag-read line, run verbatim and live in gh's jq: `production`'s head gives empty, rc 0; the April tag's object gives empty as written, and `v6-merge-2026-04-06` with the CalVer filter removed, so the SHA match works |
| 2a. Q-1 to Q-8 re-run (QA's `mutate.js`) | Q-1, Q-2, Q-3, Q-4 and Q-6 fail G-4. Q-5 fails G-1b. The controls Q-7 and Q-8 fail G-4. All restored, SHA-256 equal |
| 2b. New bypass attempts R-1 to R-8 (`mutate2.js`, `muts2.js`) | **7 of 8 pass the guard**, 23 of 23 each; see QA-H-6 and QA-H-7. The control R-8 (`gh api --method DELETE 'repos/{owner}/{repo}/pulls'`, an allowed endpoint with another method) fails G-4 and G-14. All restored, SHA-256 equal |
| 3. §11 against the blocks | **Closed (QA-H-5).** Every refusal in H1a, H3a, H3c, H3d, H6a to H6c, H7a to H7d, H8a, H8b, and steps 1a and 1c has a row. Every hotfix row has a block line that refuses as it says, including the two new "Hotfix publish" rows (H6a's published-tag refusal; H6c's read right before the create) |
| 4. N-4 lifecycle wording | Agrees with runbook 10.7 ("A red check or a failed queue run on the merge-back PR goes the same way") and RM (1b) ("a red check or failed queue run on the merge-back PR, is fixed by Dev the same way"), in both §3's `merge-back/*` row and §6.1. G-15 passes |
| 5. Hygiene | `git diff --stat` equals `--ignore-space-at-eol --stat`: 7 files, +773 −58. The five CRLF files are pure CRLF, with 0 bare LF (222, 192, 376, 431, 131), and `file` says CRLF for all five. The runbook (1,265 lines) and the guard (627) are pure LF. No backslash is followed by a hex digit in any of the seven. A public scan of the 773 added lines (40-hex, emails, at-logins, personal paths, vercel-app and Supabase hosts, GitHub URLs, the org name, 8+ digit runs, 20-letter refs, token shapes) found 0 hits |
| Guards | 2 suites, **23 of 23**. The gate collects **1 suite, 17 of 17** |

#### New bugs

1. **QA-H-6: `gh pr edit`'s flag list reads only long flags, so the short `-B` retargets a PR.** File: `tests/release-runbook.guard.test.ts` (G-4, the `gh pr edit` check). Severity: **Low**.
   - **Mutation R-1:** in H7d, add `gh pr edit "$PR" -B production` before the `want=` line. Result: 23 of 23 pass. `-B` is `--base`'s own short form (`gh pr edit --help`: `-B, --base branch`), so this is QA-H-2 again in its most ordinary spelling.
   - **Why:** the check collects flags with `/--[a-z-]+/g`. `gh pr edit` also takes `-t` (title), `-b` (an inline body that skips R-6) and `-B`. `gh release edit` has the same blind spot, but its short flags (`-t`, `-n`, `-F`) do not retarget anything.
   - **Fix (suggested):** in a `gh pr edit` or `gh release edit` unit, also refuse any short flag (`/(^|[ ])-[A-Za-z]/`). The runbook uses none.
2. **QA-H-7: the allow-list parsers read raw text, not shell words, so ordinary bash spellings slip past G-4 and G-1b.** File: `tests/release-runbook.guard.test.ts` (G-4, G-1b). Severity: **Low**. Each line was added to one fence and passed 23 of 23; bash runs every one of them as written:
   - **R-2:** `gh  api 'repos/{owner}/{repo}/releases' -f tag_name="$V" -f target_commitish=main` (two spaces), in H7d. The endpoint check keys on `/gh api/` with one space, so this creates a tag with no tag-absent read. This is Q-3 again.
   - **R-7:** `gh pr  edit "$PR" --base production` (two spaces), in H3d. `includes('gh pr edit')` misses it. This is Q-4 again.
   - **R-3:** `"gh" api 'repos/{owner}/{repo}/branches/production/rename' -f new_name=old`, in H3d. A quoted command word is not matched by `(^|[ ;|&(])gh`. This is Q-6 again.
   - **R-4:** `"git" push origin HEAD:production`, in H3d. Neither `/git push/` nor the git allow-list sees it. This is Q-1 again.
   - **R-5:** in RM (1b), add `git "push" origin merge-back/[slug]:main` after `git push origin merge-back/[slug]`, kept CRLF. `/(^|[ ])push( |$)/` misses `"push"`. This is Q-5 again.
   - **R-6:** in RM (1b), `git -c alias.up=push up origin merge-back/[slug]:main`. A push through a one-shot alias; G-1b has no git allow-list.
   - **Fix (suggested):** before matching, tokenise each unit the way bash splits words: collapse runs of spaces and tabs, and strip the quotes around a word. Then run the existing allow-lists on the words. In RM (1b), also refuse `-c` and `alias`, or apply G-4's git allow-list there plus `push` limited to the two exact lines. Variable indirection (`g=git; $g push`) is out of reach of any static guard, and QA does not ask for it.

#### Final status (re-check)

- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — QA-H-6 and QA-H-7 (Low, test only) should be fixed before RM commits. QA re-checks only the guard hunks. QA-H-1 to QA-H-5 are closed, the runbook's hotfix procedure works as written, and no High or Medium bug is open. If SA rules that the guard need not handle quoted or aliased command words, QA-H-6 and the whitespace part of QA-H-7 (R-2, R-7) should still be fixed: those are ordinary spellings.

### QA re-check 2

**QA — 2026-12-09.** This re-checks Dev's [Fixes after QA's re-check](#fixes-after-qas-re-check-qa-h-6-qa-h-7-2026-12-09), which touched only the guard file. The rules were the same: no GitHub write, no commit and no stash. Each mutation was restored by temp file and rename, with SHA-256 equal. The six other changed files are byte-identical to round 2.

**Verdict: PASS WITH NOTES.**
- QA-H-6 and QA-H-7 are closed. R-1 to R-7 all fail the guard now. So does every spelling QA found that a person might write in a runbook (U-1 to U-5, V-2, V-3).
- No new QA bug. The spellings that still pass are either contrived or outside what the round changed. They are notes N-6 to N-9. Four of them are already covered by SA-C3-4, SA-C3-6 and SA-C3-7.
- This verdict covers only the round QA was asked to test, and it does not lift SA's CHANGES REQUIRED. SA-C3-4 to SA-C3-7 are still owed. Once they land, QA re-runs T-1 to T-12 and V-1 to V-5 against them.

| What the TL asked | Result |
|---|---|
| 1. R-1 to R-7 re-run (`mutate2.js`, `muts2.js`) | **All 7 fail now.** R-1, R-2, R-3, R-4 and R-7 fail G-4; R-5 and R-6 fail G-1b. The control R-8 fails G-4 and G-14 |
| 2. New bypasses aimed at the splitter | 23 tried (table below). 12 fail the guard. The 11 that pass are all contrived, except U-6, which writes only a local ref, and V-4, which is outside G-1b's scope |
| 3. Guards, gate, timing | Both guards: 2 suites, **24 of 24**, 4.7 s in Jest and 11 s wall clock with npx start-up. The gate collects **1 suite, 18 of 18**, 3.1 s (7 s wall clock). G-4 takes 52 ms, G-14 18 ms and G-16 6 ms, so the splitter adds no measurable time |
| 4. Hygiene | `git diff --stat` equals `--ignore-space-at-eol --stat`: 7 files, +1,049 −62. The five CRLF files are pure CRLF with 0 bare LF (222, 192, 376, 431, 131), and their SHA-256 matches round 2, so none of them changed. The runbook (1,265 lines) and the guard (899) are pure LF. The guard has no backslash before a hex digit. A scan of the guard for 40-hex SHAs, emails, the vercel-app host, 7-digit-plus runs and personal paths found 0 hits |

Each line was added after H3d's body write, or after `git push origin merge-back/[slug]` in RM (1b) with CRLF kept. On this machine, Git Bash runs `GIT`, `Gh`, `$'git'`, `{git,}` and `xargs git` as the real tools; QA checked each with `--version`.

| # | Line added | Result | Would a runbook plausibly hold it? |
|---|---|---|---|
| T-1 | `$'git' push origin HEAD:production` | Fails G-4, through the raw-text forbid-list. The splitter reads the word as `$git` (see V-1) | No |
| T-2 | `c=git; $c push origin HEAD:production` | **Passes** | No. Variable indirection, out of reach by design |
| T-3 | `eval 'gh pr edit "$PR" -B production'` | **Passes** | No (SA-C3-6 b) |
| T-4 | `env git push origin HEAD:production` | Fails G-4 | — |
| T-5 | `echo push origin HEAD:production \| xargs git` | **Passes** | No. The whole command comes from stdin (SA-C3-6 a) |
| T-6 | `sh -c 'gh api repos/{owner}/{repo}/releases -f tag_name=x -f target_commitish=main'` | **Passes** | No (SA-C3-6 b) |
| T-7 | `bash <<'EOF'`, then `git push origin HEAD:production`, then `EOF` | Fails G-4. Heredoc body lines are scanned as fence lines | — |
| T-8 | `$(echo git) push origin HEAD:production` | **Passes** | No |
| T-9 | `GIT push origin HEAD:production` | **Passes** | No (SA-C3-4) |
| T-10 | `{git,} push origin HEAD:production` | **Passes** | No |
| T-11 | `gh pr edit "$PR" -B#x production` (a `#` inside a word is literal) | Fails G-4 | — |
| T-12 | RM (1b): `git $'push' origin merge-back/[slug]:main` | **Passes** G-1b | No (SA-C3-7 names `$'…'`) |
| U-1 | `gh api repos/{owner}/{repo}/releases -f tag_name="$V" -f target_commitish=main` (unquoted endpoint) | Fails G-4 | Yes |
| U-2 | The same create with the endpoint after the `-f` fields | Fails G-4 | Yes |
| U-3 | `gh api --method=post 'repos/{owner}/{repo}/git/refs' -f ref=refs/heads/production -f sha="$X"` | Fails G-4 | Yes |
| U-4 | `gh pr edit "$PR" --base=production` | Fails G-4 | Yes |
| U-5 | `gh release edit "$V" --tag=v2099.01.01` | Fails G-4 | Yes |
| U-6 | `git fetch --no-tags origin +main:production` | **Passes** | Plausible, but it writes only a local ref (N-7) |
| V-1 | `$'gh' pr edit "$PR" -B production` | **Passes.** No raw-text pattern matches `-B`, so this shows the splitter does not read `$'…'` | No (SA-C3-7) |
| V-2 | `echo "$V" \| xargs git push origin --delete` | Fails G-4 | Yes. The runbook already pipes into `xargs echo` |
| V-3 | `echo "$PR" \| xargs gh pr edit --base production` | Fails G-4 | Yes |
| V-4 | RM (1b): `gh pr merge "$PR" --admin --merge` | **Passes** | Yes, but G-1b covers only pushes (N-6) |
| V-5 | RM (1b): `gh api --method PATCH 'repos/{owner}/{repo}/git/refs/heads/production' -f sha="$X" -F force=true` | Fails G-1b | — |

#### Notes (not bugs)

- **N-6: in RM (1b), a gh write is not checked.** This is V-4. Add `gh pr merge "$PR" --admin --merge` after `git push origin merge-back/[slug]` and keep CRLF: 24 of 24 pass. A person could plausibly write it. But G-1b is defined over pushes, and this round did not change that scope, so it is not a regression. **Suggested fix:** run G-4's gh subcommand allow-list and its `apiCall` write check over RM (1b)'s units too. Low if promoted.
- **N-7: `git fetch` refspecs are not checked.** This is U-6. `+main:production` force-moves a local `production` branch. There is no remote write. **Suggested fix:** G-4 could also require every word after `fetch` to be `--no-tags`, `origin` or a plain branch name with no `:`.
- **N-8: contrived spellings that still pass.** They are T-2, T-3, T-5, T-6, T-8, T-9, T-10, T-12 and V-1.
  - SA-C3-4, SA-C3-6 and SA-C3-7 already cover T-9, T-3, T-5, T-6, T-12 and V-1.
  - T-8 (`$(echo git)`) and T-10 (`{git,}`) are on no list yet. **Suggested:** add them to SA-C3-7's named limits.
  - On SA-C3-4: under this brief, QA classes `GIT push` as contrived, because no one writes it in a runbook. QA still agrees it should be fixed: it is one lower-case call.
- **N-9: T-1 is caught only by luck of the forbid-list.** V-1 shows that the splitter keeps `$'git'` as `$git`. **Suggested:** if SA-C3-7 leaves this as a named limit, a cheap alternative is to read `$'` like a single quote, escapes aside.

#### Final status (re-check 2)

- [x] QA-H-6 and QA-H-7 pass. No QA bug is open; N-6 to N-9 are notes.
- [ ] Ready for commit: not yet. SA-C3-4 to SA-C3-7 are owed, and after them QA re-runs `muts3.js`, `muts4.js` and `muts5.js` (T-, U- and V-series) on the changed guard.

### QA re-check 3

**QA — 2026-12-09.** This is a short final pass over Dev's [Final guard round](#final-guard-round-sa-c3-4-to-sa-c3-7-qa-notes-n-6-n-7-and-n-9-2026-12-09), which touched only the guard file. The rules were the same: no GitHub write, no commit and no stash. Each mutation was restored by temp file and rename, with SHA-256 equal. The six other changed files are byte-identical to the last round.

**Verdict: FAIL (Low only).** One new guard gap, QA-H-8, lets a plausible line in RM (1b) create a tag and a Release. It is test-only: the RM file holds no such line today, and the runbook and RM text are correct.

| What the TL asked | Result |
|---|---|
| 1. `muts3.js`, `muts4.js`, `muts5.js` re-run | **Dev's table is confirmed.** 21 of 23 fail the guard. T-2 (`c=git; $c push`) and T-10 (`{git,} push`) still pass, and both are named limits in the doc comment. U-6 now fails through N-7, V-1 through N-9, and V-4 through N-6 |
| 2. New plausible spellings against the new code paths | 6 tried (table below). 3 are caught. X-1 and X-2 pass, and they are QA-H-8. X-5 passes, but it writes only a local ref (N-10) |
| 3. Guards and gate | Both guards: 2 suites, **24 of 24**, 4.7 s. The gate collects **1 suite, 18 of 18**, 3.1 s. G-4 takes 52 ms, G-1b 11 ms, G-14 13 ms and G-16 8 ms |
| 4. Hygiene | `git diff --stat` equals `--ignore-space-at-eol --stat`: 7 files, +1,175 −62. The five CRLF files are pure CRLF with 0 bare LF (222, 192, 376, 431, 131), and their SHA-256 matches the last round. The runbook (1,265 lines) and the guard (1,025) are pure LF. The guard has no backslash before a hex digit. A scan of the guard for emails, the vercel-app host, 40-hex SHAs, 7-digit-plus runs, personal paths and names found 0 hits |

| # | Code path | Line added | Result |
|---|---|---|---|
| X-1 | `ghProblems` on RM (1b), fence | `gh release create "$V" --target main --latest`, after `git push origin merge-back/[slug]`, CRLF kept | **Passes**, 24 of 24 (QA-H-8) |
| X-2 | `ghProblems` on RM (1b), prose | ``Then publish with `gh release create "$V" --target production --latest`.``, placed before "Dev merges `origin/main` into it…" | **Passes**, 24 of 24 (QA-H-8) |
| X-3 | Backticks, old-style substitution | ``X=`gh api --method PATCH repos/{owner}/{repo}/git/refs/heads/main -f sha="$S"` `` in H3d | Fails G-4 |
| X-4 | `sh -c` behind `xargs`, a common idiom | `echo "$PR" \| xargs -I{} sh -c 'gh pr edit {} --base production'` | Fails G-4 |
| X-5 | `fetch` limits | `git fetch --no-tags origin tag "$V"` | **Passes** (N-10) |
| X-6 | Case folding with `.exe` | `Git.exe push origin HEAD:production` | Fails G-4 |

#### New bug

1. **QA-H-8: G-1b lets RM (1b) hold a `gh release create`, which makes a tag and a Release with no checks.** File: `tests/release-runbook.guard.test.ts` (G-1b). Severity: **Low**.
   - **Steps (X-1):** in `.claude/agents/release-manager.md` section (1b), add `gh release create "$V" --target main --latest` on its own line after the fence line `git push origin merge-back/[slug]`, keeping CRLF. Run `npx jest tests/release-runbook.guard.test.ts`.
   - **Steps (X-2):** in the same section's prose, add ``Then publish with `gh release create "$V" --target production --latest`.`` before "Dev merges `origin/main` into it". Run the guard again.
   - **Expected:** G-1b fails. RM (1b) only pushes the two branches; publishing goes through the runbook's H6, where G-5 and G-5b pin each create to an explicit target, the latest mark and a tag-absent read right before it.
   - **Actual:** 24 of 24 pass for both. N-6 runs `ghProblems` on RM (1b), and that is G-4's allow-list, which allows `release create` because the runbook needs it. G-5 and G-5b run only on the runbook. In X-2 the word `production` also gets through: G-1b's `production` check reads fence lines and git calls only.
   - **Fix (suggested):** in RM (1b), allow no gh call apart from the exempt prose name `gh pr create`. RM (1b) holds no gh call today, so the "seen" set stays empty. At minimum, refuse every gh write there: `release create`, `release edit`, `pr edit`, and any `gh api` write. Add X-1 and X-2 as mutations.

#### Note (not a bug)

- **N-10: `git fetch … tag <name>` passes `fetchProblems`.** In git, `tag <name>` is short for `refs/tags/<name>:refs/tags/<name>`, so this line writes a local tag despite `--no-tags`. There is no remote write. **Suggested:** refuse the word `tag` after `fetch`.

#### Final status (re-check 3)

- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found: QA-H-8 (Low, test only) should be fixed before RM commits. QA then re-runs only X-1 and X-2 (`muts6.js`) and the two guards. No High or Medium bug is open.

### QA re-check 4

**QA — 2026-12-09.** This re-checks Dev's [Fix after QA re-check 3](#fix-after-qa-re-check-3-qa-h-8-n-10-2026-12-09), which touched only the guard file. The rules were the same: no GitHub write, no commit and no stash. Each mutation was restored by temp file and rename, with SHA-256 equal.

**Verdict: PASS WITH NOTES.** QA-H-8 and N-10 are closed, and no QA bug is open. The notes are the guard's named limits, such as T-2 (`c=git; $c push`) and T-10 (`{git,} push`), which SA accepted as out of reach.

| Check | Result |
|---|---|
| `muts6.js` (X-1 to X-6) | **6 of 6 fail the guard.** X-1 and X-2 (`gh release create` in RM (1b), in a fence and in prose) now fail G-1b, which closes QA-H-8. X-5 (`git fetch --no-tags origin tag "$V"`) now fails G-4, which closes N-10. X-3, X-4 and X-6 still fail G-4 |
| Guards and gate | Both guards: 2 suites, **24 of 24**, 4.7 s. The gate collects **1 suite, 18 of 18**, 3.2 s |
| Hygiene | `git diff --stat` equals `--ignore-space-at-eol --stat`: 7 files, +1,182 −62. Only the guard changed this round. The five CRLF files are pure CRLF with 0 bare LF (222, 192, 376, 431, 131), and their SHA-256 matches the last round. The runbook (1,265 lines) and the guard (1,032) are pure LF. The guard has no backslash before a hex digit. A scan of the guard, and of every added line in the diff, for emails, the vercel-app host, 40-hex SHAs, 7-digit-plus runs and personal paths found 0 hits |

#### Final status (re-check 4)

- [x] All acceptance criteria pass — ready for commit. QA-H-1 to QA-H-8 are closed, and no bug is open. The remaining notes are the guard's named out-of-reach limits and follow-up F-4.
- [ ] Issues found — Dev must address before commit

---

## Commit Info

| Commit | SHA | Files |
|---|---|---|
| A `docs(requirements): R11.2 done, R11.3 status` | `89ea5308` | The R11 requirement |
| B `docs(release): hotfix path and merge-back (R11.3)` | `e31583a2` | The runbook, the guard, `release-manager.md`, `team-leader.md`, DEVELOPMENT_LIFECYCLE.md, RELEASE_SMOKE_RUNBOOK.md, this workplan |
| C `docs(release): fill the R11.3 PR number` | the commit after B | `#TBD` → `#779` in the lifecycle R11 row and the requirement's AC-8 note; this section |

PR #779 into `main`, labelled `internal`. It merges only with Barak's OK.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | Committed, PR #779 | Barak approved the diff ("Yes, open the PR"). Commits A and B; C fills `#779` in the lifecycle R11 row and the AC-8 note. Tasks 9 to 12 ticked |
| 2026-12-09 | QA re-check 4 | PASS WITH NOTES; ready for commit from QA's side. `muts6.js`: 6 of 6 fail the guard. X-1 and X-2 now fail G-1b, which closes QA-H-8; X-5 now fails G-4, which closes N-10. Guards 24 of 24, gate 1 suite of 18. Stat equal (7 files, +1,182 −62); only the guard changed; CRLF files unchanged; no private text added; no GitHub write. The notes are the guard's named limits |
| 2026-12-09 | QA-H-8, N-10 fixed | Guard only. G-1b allows no gh call in RM (1b), in a fence or inline, except the exact prose "no `gh pr create`"; this replaces the N-6 `ghProblems` check there. `git fetch` refuses the word `tag`. The out-of-reach list names programs that run a string (`env -S`, `watch`, `su -c`). 18 + 6 tests pass. Added X-1, X-2, M-59 and M-60 |
| 2026-12-09 | QA re-check 3 | FAIL (Low only). Dev's table is confirmed: 21 of QA's 23 bypasses fail the guard, and T-2 and T-10 pass as named limits. New: QA-H-8, a `gh release create` in RM (1b) passes G-1b in a fence (X-1, `--target main`) and in prose inline code (X-2, `--target production`), because N-6 reuses G-4's allow-list, which allows `release create`, while G-5 and G-5b guard only the runbook. Note N-10: `git fetch --no-tags origin tag "$V"` writes a local tag. Backticks, `sh -c` behind `xargs`, and `Git.exe` are caught. Guards 24 of 24, gate 1 suite of 18. Stat equal; CRLF files unchanged; no GitHub write |
| 2026-12-09 | SA re-check of the final guard round | APPROVED. SA-C3-4 to SA-C3-7 met, as are QA's N-6, N-7 and N-9. Accepted: `dash` and `ksh` in the shell `-c` refusal; `ghProblems` on RM (1b) with its one pinned prose exemption; the out-of-reach list under the ceiling. The seen-equals-list checks are unchanged. The runbook diff is byte-identical to the last round's, and the other non-guard files keep their stats and line endings. On a clean copy outside the worktree (QA was mutating), 18 of 18 pass. One non-blocking suggestion: name `env -S` among the limits. Ready for Barak's diff review once QA passes |
| 2026-12-09 | Final guard round | Guard file only; no runbook or RM line changed. SA-C3-4: tool names compared in lower case. SA-C3-5: a backtick inside double quotes is a substitution. SA-C3-6: a bare `gh`/`git` is a finding unless it is the whole unit, and `eval` and shell `-c` are refused. SA-C3-7: the ceiling and the out-of-reach list are in the doc comment. N-6: G-4's gh checks (`ghProblems`) also run on RM (1b). N-7: `git fetch` takes no refspec. N-9: `$'…'` reads as a quote. The seen-equals-list checks are unchanged. 18 + 6 tests pass. M-49 to M-58 added; QA's T-, U- and V-series: 21 of 23 fail the guard, and T-2 and T-10 are named limits |
| 2026-12-09 | QA re-check 2 | PASS WITH NOTES. QA-H-6 and QA-H-7 are closed: R-1 to R-7 all fail G-4 or G-1b, and the control R-8 still fails. Of 23 new bypass attempts, 12 fail the guard, including every realistic spelling: unquoted or reordered endpoints, `--method=post`, `--base=`, `--tag=`, `env`, `xargs` with arguments, heredoc bodies, and a `#` inside a word. The 11 that pass are contrived (capitals, `$'…'`, variables, `eval`, `sh -c`, bare `xargs git`, `$(echo git)`, `{git,}`) or out of scope: N-6, RM (1b) gh writes are unchecked; N-7, fetch refspecs. Six of the passing spellings overlap SA-C3-4, SA-C3-6 and SA-C3-7. Guards 24 of 24, gate 1 suite of 18, G-4 52 ms. Stat equal; CRLF files unchanged; no GitHub write |
| 2026-12-09 | SA check of the guard round | CHANGES REQUIRED, guard only. QA-H-6 is fixed. Accepted: the `-c` deviation (any option before the git subcommand is refused), the splitter as proportionate and the ceiling, and the runtime. New: SA-C3-4, `GIT`/`GH` in capitals run the real tools on Windows but are not seen (High). SA-C3-5, a backtick substitution inside double quotes is not seen. SA-C3-6, a bare tool fed by `xargs`, plus `eval` and `sh -c`/`bash -c`, are not checked. SA-C3-7, the remaining limits go in the doc comment. Guards 24 of 24, gate 1 suite of 18; CRLF files and guard hygiene unchanged |
| 2026-12-09 | QA-H-6, QA-H-7 fixed | Guard file only; no runbook or RM line changed. A bash-like word splitter (`shellWords`, `shellCommands`, `invocations`, `commandUnits`, `apiCall`) now feeds every allow-list and forbid-list in G-4, the PR pairs in G-14(a) and the RM (1b) checks. Any short flag is refused in `gh pr edit` and `gh release edit`; `gh api` takes only `-f` and `-F`, the two the runbook uses. RM (1b) refuses any option before the git subcommand and any `alias`, and accepts only the two exact pushes. New G-16 tests the splitter itself. The "seen equals list" checks are unchanged on words, so no existing line changed meaning. 18 + 6 tests pass; 65 of 65 mutations caught (R-1 to R-8, M-38 to M-48 new). Corrected the earlier count of QA-fix mutations from 45 to 46 |
| 2026-12-09 | QA re-check | FAIL (Low only). QA-H-1 closed: a second hotfix-publish and the published rollback both refuse in H6a before any write (stub: 0 writes), and the tag read works live in gh's jq. QA-H-2 to QA-H-5 closed for every spelling QA reported (Q-1 to Q-8 all fail the guard); §11 complete both ways; N-4 matches 10.7 and RM (1b). New, test only: QA-H-6, `gh pr edit -B production` passes (long flags only); QA-H-7, double spaces, quoted command words and a `-c alias` push pass G-4 and G-1b (R-2 to R-7). Guards 23 of 23, gate 1 suite; line endings and public text clean; no GitHub write |
| 2026-12-09 | SA check of QA fixes | APPROVED. QA-H-1 to QA-H-5 are fixed. Accepted: the gh subcommand allow-list and the "seen equals list" checks; H6a's lightweight-only published-tag read; the N-4 lifecycle wording. The R11.2 blocks are byte-identical and pass the tightened G-4. Both guards pass, 23 of 23, and the gate collects 1 suite. Ready for Barak's diff review once QA passes |
| 2026-12-09 | QA-H-1 to QA-H-5 fixed | H6a refuses a merge commit that already carries a CalVer tag (both paths), and §9 splits the hotfix rollback into "no Release yet" and "already published" (B0 to B3). G-4 gains a `gh pr edit` flag list, a `-X` ban in any spelling, and allow-lists for git subcommands, gh subcommands and gh api write endpoints. G-1b checks every push in RM (1b), fences and inline code. §11 gains the missing hotfix rows. N-2, N-3 and N-4 are applied; N-1 is follow-up F-4. 23 tests pass, the gate collects 1 suite, and all 46 mutations are caught (Q-1 to Q-6 included; first written as 45, a miscount) |
| 2026-12-09 | QA | FAIL: QA-H-1 (Medium), a second hotfix-publish, or the §9 hotfix rollback after publish, mints `<v>.2` on the same merge commit because R-3 skips a taken version and H6a never reads a tag on the merge commit. QA-H-2 to QA-H-5 (Low): `gh pr edit --base` slips past G-14 (a); four G-4 spellings (`git -C . push`, `-XPUT`, POST `releases`, branch rename); G-1b's literal `git push`; five §11 rows missing. Guards 23 of 23, gate 1 suite; every hotfix block run read-only, live or stubbed, as written; line endings and public text clean; no GitHub write |
| 2026-12-09 | SA re-check | APPROVED; code approved for QA. SA-C3-1: with `PR` set, H3a accepts only its own hotfix PR, and H3d reads the labels back. SA-C3-2: `MB` names the merge-back branch, and `MB_CHECK` sits in H7a and H8b, so the repair for a squashed merge-back can run. SA-C3-3: G-14 (a) picks PR writes with `WRITE_UNIT`, and `gh pr create` is forbidden. Both guards pass, 23 of 23, and the gate collects 1 suite. The runbook outside the fix hunks is unchanged, and the CRLF files were not touched |
| 2026-12-09 | SA-C3-1 to SA-C3-3 fixed | H3a takes `PR`, so its re-run after a later commit accepts only that PR from `hotfix/<slug>`. The merge-back blocks name their branch with `MB` (the slug, or `<slug>-2` for the repair). G-14 (a) picks PR writes by `WRITE_UNIT`, and G-4 forbids `gh pr create`. H3d reads the labels back, and the merge-back create is pinned to `sha="$MERGE"` (SA's optimisations). 23 tests pass, the gate collects 1 suite, and all 30 mutations are caught |
| 2026-12-08 | SA code review | CHANGES REQUIRED, SA-C3-1 to SA-C3-3. SA-R3-1 to SA-R3-10 are met, and Dev's six departures are accepted. No new write path to `production`, to `release/*` after the cut, or to tags. The R11.2 blocks are unchanged apart from 1a and 1c. Line endings are right, and nothing private is in the text. The 2 guards pass (23 tests) and the gate collects 1 suite (17 tests). To fix: H3a refuses its own open PR, so the H3d refresh cannot run; the squashed merge-back repair fails H7a's head check; G-14 (a) should pick PR writes by `WRITE_UNIT`, and `gh pr create` should be forbidden |
| 2026-12-08 | Code complete | Dev applied SA-R3-1 to SA-R3-10. Runbook §10 is built, along with step 1a's in-flight reads, step 1c's tree check, the §9 hotfix rollback, the RM (1b) section, and the lifecycle, smoke-runbook and requirement edits. Guard: G-1b, G-14 and G-15 are new; G-4, G-7 and G-8 are tightened. Results: 23 tests pass, the gate collects 1 suite, 21 mutations are all caught, L-1 to L-9 are read-only, and there were no GitHub writes. The H8a refusal text was made clearer after L-7 |
| 2026-12-08 | SA workplan review | APPROVED WITH CHANGES SA-R3-1 to SA-R3-10. HX-1 to HX-18 ruled: merges endpoint with `--silent` (verified read-only); conflicts to Dev with one ordinary push; merge-back through the queue's `MERGE` on Barak's OK, no GraphQL pre-read; a fresh cut, not a re-cut, after a hotfix; warn on RV-2; baseline before any hotfix; step 1c's tree check approved; no dry run (HX-16). Required: a hotfix rollback swaps 8b as well as 8a; no auto-merge or Auto-fix on hotfix or merge-back PRs; a hotfix in flight stops a release cut (FR5); H7b and H7a read back; tighter G-4, G-7 and G-11 |
| 2026-12-08 | Created | Dev workplan for R11.3: runbook section 10 (hotfix cut, open, publish, merge-back through `merge-back/<slug>` with the merges endpoint, conflict path, close, RV-2 warning, AC-8 checklist), step 1c's merge-base tree check, RM file hotfix keywords, TL pointer, lifecycle §3, §5.1, §6, §6.1, the smoke runbook's hotfix header, requirement bookkeeping; guard cases extended. Read-only facts: `main`'s queue method `MERGE`, #762 and #770 two-parent merges with the PR head second; `production` lacks `release.yml`. Points HX-1 to HX-18 for SA |

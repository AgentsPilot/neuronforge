# Requirement: R11 — Release Procedure (RM agent + grouped release notes)

> **Last Updated**: 2026-12-09

**Created by:** BA
**Date:** 2026-12-07
**Status:** SA APPROVED WITH CHANGES (C-1 to C-12, folded into the body on 2026-12-07); Barak answered B-1 and B-5 on 2026-12-07. Slices R11.1 to R11.4; R11.1, R11.2 and R11.3 done
**Tracks:** [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) R11 (PROD-4, ClickUp: New)

## Overview

R11 turns the release flow in [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) §5 into a procedure the Release Manager (RM) agent follows step by step, and an approver can follow by hand. RM cuts `release/vYYYY.MM.DD` at the commit Staging reports, opens the release PR as a draft, marks it ready with a complete body, and, after the approver has merged it and Production is verified, tags the CalVer version on the merge commit, publishes a GitHub Release with notes grouped by `.github/release.yml`, and moves the released issues. It also covers RM's part in a hotfix (§6.1) and after a rollback (§6). RM never merges a release PR and never pushes to `production`. Moving issues depends on the GitHub Issues setup (R5) and a private repo (R1), so the work is split into four slices (R11.1 to R11.4, §7) rather than dropping anything.

---

## Table of Contents

1. [Status](#0-status)
2. [Scope](#1-scope)
3. [User Stories](#2-user-stories)
4. [Functional Requirements](#3-functional-requirements)
5. [Non-Functional Requirements](#4-non-functional-requirements)
6. [Acceptance Criteria](#5-acceptance-criteria)
7. [Dependencies and Overlaps](#6-dependencies-and-overlaps)
8. [Proposed Slices](#7-proposed-slices)
9. [Open Questions](#8-open-questions)
10. [Notes on Integration Points](#notes-on-integration-points)
11. [SA Requirement Review](#sa-requirement-review)
12. [Change History](#change-history)

---

## 0. Status

| Slice | Scope | Status |
|---|---|---|
| R11.1 | `.github/release.yml`, the five new PR labels (`bug` reused), §8.3 as one label scheme, RM labels every PR it opens; AC-1, AC-2 ([workplan](/docs/workplans/r11-1-release-notes-config-workplan.md)) | ✅ Done: PR #762 merged 2026-12-08; AC-1 and AC-2 passed live |
| R11.2 | The release runbook for §5 steps 1, 4 and 8, after a rollback (C-4), the baseline (C-9), the RM file, the §5 pointer and B-3 wording, a one-line TL pointer, the step-4 label backfill; AC-3 to AC-7 ([workplan](/docs/workplans/r11-2-release-runbook-workplan.md)) | ✅ Done: PR #770 merged 2026-12-08. AC-5 and AC-6 close live (first release or R18, after R2) |
| R11.3 | The hotfix path and the merge-back (C-1), the §6.1 wording; AC-8 ([workplan](/docs/workplans/r11-3-hotfix-merge-back-workplan.md)) | ✅ Done: PR #779 merged 2026-12-09. AC-8's live half at the first real hotfix |
| R11.4 | Move released issues to *Released* on the Project board, and hand the list of customer-reported issues that shipped to the on-duty person; AC-9, AC-10 | ⬜ Waits on R1 and R5 |

---

## 1. Scope

### In scope

- `.github/release.yml`: the groups for GitHub's generated release notes (§5.2), tied to PR labels.
- The PR labels the groups need, and how a PR gets one.
- RM's work at each §5 step it owns: step 1 (cut the branch, open the draft PR), step 4 (body, mark ready) and step 8 (tag, publish the Release, delete the release branch, move issues, hand off flags).
- RM's part in a hotfix (§6.1): the `hotfix/*` branch, the PR into `production`, the hotfix tag and Release, and the merge-back PR into `main` from a `merge-back/<slug>` branch (C-1).
- RM's part after a rollback (§6).
- What RM must never do on `production`.
- Updating `.claude/agents/release-manager.md`, replacing the line "R11 adds the full release procedure here", and adding a pointer from DEVELOPMENT_LIFECYCLE.md §5.

### Out of scope

- The smoke test and how QA runs it (R10; [RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md)).
- Applying migrations to Production, and the migration ledger and checker (approver at step 5; R17). R11 only lists the migrations in the PR body.
- The `production` ruleset, required checks on it, and any tag or branch ruleset (R2, R3 Part 2; settings changes owned by DO and executed by Barak).
- Creating the §8.3 issue labels, the issue forms and the Project board (R5). R11 creates only the PR labels it needs (R11-FR3), and writes them into the §8.3 table that R5 extends (C-7).
- Filing issues, `Fixes #<n>` and agent-file changes about issues (R12).
- A customer-facing changelog (L11).
- Changing who approves or merges a release (L4, L8).
- Rewriting the RM file's merge-queue text, which R4 makes stale (see [Integration Points](#notes-on-integration-points)).

### Future roadmap

- An automatic PR labeller (a small workflow that labels a PR from its Conventional Commit title) if RM-applied labels prove unreliable. It is a new CI workflow, so it needs SA review and must add no time to the PR critical path.
- A customer-facing changelog once L11 is revisited.

---

## 2. User Stories

- As the **release approver**, I want RM to cut the release branch at exactly what Staging runs and open a draft PR, so the smoke reports and my "checked on Staging" have somewhere to go and nothing untested slips in.
- As the **release approver**, I want the release PR body to list the notes, the migrations I must apply at step 5 and the flags to flip, so I can merge without reading every PR.
- As a **team member reading a bug report**, I want every Production SHA to map to a CalVer version and a Release, so I know which release a customer is on.
- As the **on-duty person**, I want to know which customer-reported bugs shipped in a release, so I can tell those customers.
- As **Barak**, I want RM to be unable to merge, auto-merge or push to `production`, so only an approver can put code on Production.

---

## 3. Functional Requirements

Requirement IDs are `R11-FRn`. "Approver" means Barak or Offir (L4). "The brief" means the TL's message invoking RM. Every `gh` read follows the [github-ops](/.claude/skills/github-ops/SKILL.md) named-fields rule: no actor, login or email field is printed.

### 3.1 Release notes configuration

- **R11-FR1 — `.github/release.yml` exists** and groups the generated notes by PR label into the four groups of §5.2, plus a catch-all:

  | Group | PR label(s) | Typical Conventional Commit type |
  |---|---|---|
  | Security | `security` | a `fix:` or `feat:` that closes a security hole |
  | Features | `feature` | `feat:` |
  | Fixes | `bug` | `fix:` |
  | Internal | `internal` | `docs:`, `chore:`, `refactor:`, `test:`, `ci:`, `build:`, `perf:` |
  | Other changes | any (`*`) | a PR with none of the labels above |

  Security is listed first because GitHub puts a PR in the **first** group it matches: a security fix that also carries `bug` must show under Security. This changes only the display order of §5.2's list, not its groups.

- **R11-FR2 — Excluded from the notes:** PRs labelled `release`, which RM puts on every release PR (`release/*` → `production`) and every merge-back PR (`production` → `main`). Without it, each release's notes would list the release PR itself and the next release would list the merge-back.

- **R11-FR3 — Labels.** Five new labels exist on the repo, each with a one-line description: `feature`, `security`, `internal`, `release`, `hotfix`. The sixth, `bug`, already exists (a GitHub default) and is reused as it is, never duplicated or edited. `bug` is the same label as §8.3's issue type, so a fixing PR and its issue share it.
  - **One label scheme (C-7).** The labels are written into DEVELOPMENT_LIFECYCLE.md §8.3: the Type row gains `feature`, `security` and `internal` as PR types, and a new Release row holds `release` and `hotfix`. R5 extends that one table and adds no `type:*` duplicates. `release.yml` does not map GitHub's default `enhancement` and `documentation`; pruning them is R5's.
  - **Who creates them (C-8).** Creating labels is a reversible GitHub write: Barak approves the list in chat, RM applies it with that approval quoted in its brief, then verifies it with `gh label list`.

- **R11-FR4 — How a PR gets its label.**
  - RM puts the group label on every PR it opens, from the commit type and the workplan (`security` when the requirement or workplan is a security fix). The mapping is in §8.3. *(R11.1, one line in the RM file, SA ruling RV-6.)*
  - At release step 4 *(R11.2)*, RM lists the PRs in the release range that have none of the group labels, labels each one from its title's Conventional Commit prefix, and asks the TL about any whose prefix is missing or misleading.
  - A PR left unlabelled appears under *Other changes*. It is never dropped from the notes.

### 3.2 Step 1: cut the release branch and open the draft PR

- **R11-FR5 — Before cutting, RM checks and reports. It does not decide:**
  - No PR into `production` is open. Another release or hotfix in flight means stop and tell the TL.
  - The brief names the approver, and states that the approver can watch the 30 minutes after the merge and that there is no known Sev 1/2 on Staging (§5 "Do not release"). If not, RM asks the TL.
  - `production...<release SHA>` contains at least one commit. If there is nothing to release, stop.
  - **First run only: the baseline (C-9, rules B-7).** At R11.2's first live run, before step 1, RM tags `production`'s current head with the CalVer date of that head commit, and publishes a short Release for it ("Baseline: Production before the release procedure. No notes.") marked *latest*, so the SHA Production runs today maps to a version. The first real release's notes then start there. The baseline tag and Release are irreversible by our rule, so Barak OKs them once in chat (C-8).

- **R11-FR6 — Read the release SHA from Staging.** `GET /api/version` on the Staging origin given in the brief (never written into a file, PR or Release). The stamp must report `environment: staging` and a non-null `commit`. RM resolves the 7-character stamp to the full SHA on `origin/main`. It must resolve to exactly one commit, and that commit must be on `main`. Any other result: stop and tell the TL.

- **R11-FR7 — Pick the version (C-10, rules B-2).** `vYYYY.MM.DD` from the date the branch is cut, in Israel time, computed in the `Asia/Jerusalem` zone with node `Intl` and never the machine's zone (SA ruling RB-1 on the R11.2 workplan: Git Bash's `TZ` falls back to UTC silently), plus `.2`, `.3`, … when that version is taken (§5.1). The version chosen at step 1 is used for the branch, the PR title, the tag and the Release, even if the merge happens on a later day.
  - A version is taken if a tag, a remote branch or a release PR in **any** state has it (SA ruling RB-2 on the R11.2 workplan). A closed, unmerged one leaves a gap, and a version is never reused.
  - A hotfix while a draft release is open: R11-FR5 stops and the TL decides. If the hotfix goes first, the draft is closed and re-cut after it, so version order follows `production` order. *(Note, 2026-12-08, SA ruling HX-5 on the R11.3 workplan: "re-cut" here means a fresh step 1, with R-3 not skipped and a new version. It is not an R11-FR11 re-cut, which keeps the version and would put a lower version on `production` after the hotfix's. The closed draft's version stays taken, RB-2.)*

- **R11-FR8 — Create the branch without touching a shared checkout (C-5):** create `refs/heads/release/vYYYY.MM.DD` through the API (`POST git/refs` at the full SHA), with no local ref, then confirm that the remote branch head equals the release SHA. No branch switch, stash or reset of a shared checkout. Nobody ever commits to the release branch (§3).

- **R11-FR9 — Open the release PR as a draft** (L18): base `production`, head the release branch, title `Release vYYYY.MM.DD[.n]`, label `release`. The opening body gives the version, the full release SHA, the step-1 stamp reading (environment and short SHA only) and empty headings that steps 2–4 fill in. **Never** with `--auto`, and never put on auto-merge later.

- **R11-FR10 — Report to the TL:** PR number, version and release SHA, so the TL can trigger `QA release-smoke staging`.

- **R11-FR11 — Re-cut (the §5 hold rule was broken).** When the TL relays that Staging moved during steps 2–3: delete the release branch (this closes its draft PR), read the new SHA (R11-FR6), cut a branch with the **same name** at the new SHA, and open a new draft PR whose body links the closed one. The version does not change.

### 3.3 Step 4: complete the body and mark ready

- **R11-FR12 — Preconditions** RM confirms on the draft PR before marking it ready:
  - a GREEN step-2 smoke report and a GREEN step-3 close report (QA's comments, runbook §5);
  - the approver's "checked on Staging" comment;
  - the release branch head still equals the release SHA;
  - **the `production` ruleset is in place (C-11):** a read-only read of the `production` ruleset. If it allows squash or rebase, or requires no approval, stop, because R2 is not done. It also stops when "require branches to be up to date" is on (SA-R2-3 on the R11.2 workplan): from the second release on, only a commit on the release branch could meet it. Only the merge methods, the approval count and that setting are printed, never ruleset ids.

  Any missing item: stop and tell the TL. How RM confirms *who* wrote the approver comment without printing an actor field is SA-4.

- **R11-FR13 — The ready body has these sections, in this order:**
  1. **Release**: version, full release SHA, compare link `production...<release SHA>`.
  2. **Notes**: GitHub's generated notes for the range (previous CalVer tag on `production` → release SHA), produced without creating a tag or a Release (`POST releases/generate-notes`, SA-3), grouped by R11-FR1.
     - **The previous tag is always named (C-3)** as `previous_tag_name`; GitHub never picks it. It is the newest **live** CalVer tag reachable from `production` (after a rollback, the last live one, C-4), matched by `^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$`, never `v*` (that matches `v6-merge-…`). Tags are ordered by date and suffix, never lexically (`.10` sorts before `.2`).
     - **Logins are stripped (C-2).** GitHub writes every line as `… by @<login> in #<n>` and adds a *New Contributors* section. RM takes `.body` inside a pipe that removes ` by @…` and the *New Contributors* section before anything is printed or written. The raw output is never echoed.
  3. **Migrations to apply at step 5**: every file added under `supabase/migrations/` in the range, in filename order, or "None". Each line leaves room for its checker. R17 defines the ledger and checker; until R17 lands, the line says "checker: see R17".
  4. **Flags to flip**: each flag's name, the environment and the target stage (§11), drafted by RM from the PRs in the range and from changes to `lib/utils/featureFlags.ts` and [feature_flags.md](/docs/feature_flags.md). Marked "draft — approver confirms". Or "None".
  5. **Production settings needed** (C-12, rules B-6): names of new environment variables or settings the code in the range needs on Production. Names only, never values. DO plans each one under `env-change-protocol`, and each is set **before step 6**, next to the step-5 migrations, because `NEXT_PUBLIC_*` values are baked in at build time. Or "None".
  6. **Checks**: required checks and their state. An expected red Jest gate from the quarantine ratchet (§5, R2, R3) is named as such, for the approver to review.
  7. **Smoke reports**: links to the step-2 and step-3 comments.

- **R11-FR14 — Mark ready** (`gh pr ready`). Report the checks' state to the TL. RM never bypasses a check, never merges, and never turns on auto-merge.

### 3.4 Steps 5–7: RM has no action

- **R11-FR15 —** RM does not apply migrations (step 5, approver), does not merge (step 6, approver, merge commit, L19), and does not run the post-deploy verify (step 7, QA and approver). If asked to do any of these, RM refuses and tells the TL.

### 3.5 Step 8: tag, publish, clean up

- **R11-FR16 — Preconditions** RM confirms before tagging:
  - the release PR is `MERGED` with base `production`, and its merge commit is on `production` (github-ops §6 compare read);
  - the merge commit's tree equals the release SHA's tree (the same check as runbook §2);
  - the TL relays the approver's confirmation that step 7 passed, all four conditions including the 30-minute error watch. A GREEN smoke alone is not enough. If step 7 failed, see R11-FR24.

- **R11-FR17 — Tag** `vYYYY.MM.DD[.n]` on the **merge commit**, never on the release SHA and never on any commit not on `production`. The tag must not exist yet. A tag, once pushed, is never moved or deleted. If one is wrong, stop and tell the TL.
  - **Through the API only (C-5, rules SA-5).** The tag is created only by `gh release create <version> --target <merge SHA>`, after a read confirms the tag does **not** exist, because `gh release create` quietly reuses an existing tag. No local `git tag`: tags are shared by every worktree of this checkout. The result is a lightweight tag, which is enough because the Release holds the record.

- **R11-FR18 — Publish the GitHub Release**: named after the version, on that tag, marked *latest*, not a draft and not a pre-release. The body is the generated notes for previous tag → new tag (grouped, R11-FR1; the previous tag named as in R11-FR13 item 2, C-3; logins and *New Contributors* stripped before anything is printed or written, C-2), headed by the release SHA, the merge SHA, the migrations applied and the flags flipped as confirmed by the approver, and links to the release PR and its smoke reports.

- **R11-FR19 — Delete the release branch** once the Release is published, unless GitHub already deleted it. Confirm it is gone.

- **R11-FR20 — Flags (C-12, rules B-3).** RM hands the "Flags to flip" list to the TL, who routes it to DO under the `env-change-protocol` skill. DO plans each change, and the user executes it (a Production environment variable is user-executed under env-change-protocol §1). RM never sets an environment variable or flag itself. §5 step 8 is reworded to match.

- **R11-FR21 — Move released issues (R11.4).** For each PR in the release range, RM reads the issues it closes and sets each one's board status to *Released* (§8.4). It also comments "Released in vYYYY.MM.DD" on the issue. The list of `source:customer` issues that shipped (issue numbers only) goes to the TL for the on-duty person, who tells those customers (§5 step 8). Until R11.4 is live, this step is skipped and the report says so.

- **R11-FR22 — Report to the TL:** version, tag, Release URL, merge SHA, whether the release branch was deleted, and the issues moved (R11.4).

### 3.6 Hotfix (§6.1)

- **R11-FR23 — RM's part in a hotfix:**
  - **Branch:** RM creates `hotfix/<slug>` from the current `origin/production`, as it creates feature branches at kickoff.
  - **PR:** after the usual gates (SA review, QA, the user has seen the diff), RM opens the PR into `production` with labels `hotfix` and the group label (`bug` or `security`). It is never put on auto-merge. The approver merges it with a merge commit.
  - **Tag and Release:** after the approver confirms the post-deploy verify, RM follows R11-FR16 to R11-FR22 with the hotfix branch head in place of the release SHA. The tag is the day's CalVer (with a suffix if a release already went out that day), and the Release title says it is a hotfix. Its notes list only the fix.
  - **Merge back the same day (C-1), never with `production` as the PR head.** With the up-to-date rule (R4) the head must contain `main`'s tip, which `production` never does while `main` holds unreleased work; "Update branch" or a conflict fix would then have to write to `production`, which the ruleset refuses and R11-FR25 forbids. Instead: RM cuts `merge-back/<slug>` at the hotfix's `production` merge commit, merges `origin/main` into it (Dev resolves any non-trivial conflict, and SA reviews), then opens a PR into `main` labelled `release` (excluded from notes), through the normal `main` checks, and it is merged with a **merge commit, never squash**. That makes the hotfix merge commit an ancestor of `main`, so `production...main` stays true (§5.3) and the next release's merge is clean. Never force-push any branch. §6.1 is reworded to match; L15 ("merged back by PR the same day") still holds.
  - **The hotfix branch and the `merge-back/<slug>` branch** are deleted after the merge back.

### 3.7 After a rollback (§6)

- **R11-FR24 —** Rolling back is the approver's action (Vercel Instant Rollback). RM never runs a rollback, a promote or a redeploy. After one, RM records it as SA ruled B-4 (C-4):
  - Tag the merge commit and publish the Release titled "Rolled back — not live" with `make_latest=false`, so the SHA that ran briefly still maps to a version.
  - If the rollback comes after the Release was published, edit only its title and body (the tag never moves), and mark the last live Release *latest* again.
  - The **next** release's notes start from the last **live** tag (R11-FR13 item 2), so PRs that are now going live for real are listed.
  - Move no issues.

### 3.8 What RM must never do

- **R11-FR25 —** RM never:
  1. merges a release or hotfix PR, or runs `gh pr merge` on any PR into `production`;
  2. puts a PR into `production` on auto-merge;
  3. pushes to `production`, force-pushes any branch, or deletes `production`;
  4. creates a tag before the release PR has merged, or on any commit other than the `production` merge commit;
  5. moves or deletes a pushed tag;
  6. commits to a release branch, or cuts one at any SHA other than the one Staging reports;
  7. cherry-picks into `production` or a release branch (§5.3);
  8. applies a migration, or sets an environment variable or flag;
  9. uses Vercel "Promote to Production", a rollback or a redeploy;
  10. writes a Staging origin, an owner, ruleset, app or installation ID, an actor login or a customer's personal data into a PR, a comment, a tag message or a Release;
  11. moves an issue to *Released* before step 7 has passed.

### 3.9 Where the procedure lives

- **R11-FR26 —** The step-by-step procedure, with its exact commands, lives in one runbook that the RM agent file points to, the same way `release-smoke` points to RELEASE_SMOKE_RUNBOOK.md. The approver follows the same runbook when releasing by hand (§1, "RM agent (or the approver by hand)"). The RM agent file holds the trigger points, the gates and the R11-FR25 list. The file name and the split are SA-8. DEVELOPMENT_LIFECYCLE.md §5 gains a one-line pointer, as it did for the smoke runbook.

---

## 4. Non-Functional Requirements

- **Security:** the repo is public. Release PR bodies, comments, tags and Releases are readable by anyone. They follow R11-FR25 item 10, and are checked with the same `vercel.app` grep as the smoke report (runbook §5).
- **Safety:** every RM write against `production` is a read-only check except the tag and the Release, and both happen only after the approver's merge and confirmation.
- **CI time:** R11 adds no CI job and nothing to the PR critical path. `release.yml` is read only when notes are generated; R11.1's file-only Jest guard runs inside the existing Jest gate.
- **PR pacing:** a release adds one PR (two for a hotfix, with the merge back) and a few API calls. Moving issues is paced, never a tight loop (github-ops §7).
- **Portability:** the commands run in Git Bash on Windows and on Linux, with `git`, `gh` and `node` (SA ruling RB-1 on the R11.2 workplan: node computes the Israel date, because Git Bash's `TZ` falls back to UTC silently).

---

## 5. Acceptance Criteria

### R11.1

- [x] AC-1. `.github/release.yml` exists with the R11-FR1 groups and the R11-FR2 exclusion. A generate-notes dry run over a range ending at `main` shows Security, Features, Fixes, Internal and Other, with no `release`-labelled PR. The dry run creates no tag and no Release.
- [x] AC-2. The five new R11-FR3 labels exist with descriptions, and `bug` exists unchanged. `bug` is not duplicated.

### R11.2

- [x] AC-3. `.claude/agents/release-manager.md` no longer says "R11 adds the full release procedure here". It names RM's trigger points at §5 steps 1, 4 and 8, the hotfix and the rollback, points to the runbook, and contains the R11-FR25 list.
- [x] AC-4. SA confirms the runbook does not contradict DEVELOPMENT_LIFECYCLE.md §3, §5, §5.1–§5.4, §6, §6.1, §7 or decisions L8, L10, L13, L15, L17, L18 or L19. Any change those sections need (B-3 at least) is made in the lifecycle doc in the same slice.
- [ ] AC-5. **Live, at the first release or the R18 rehearsal, whichever comes first:**
  - the release branch head equals the SHA Staging reported at step 1;
  - the draft PR is titled with the version, labelled `release`, and has no auto-merge request at any point;
  - at step 4 the body has the R11-FR13 sections and the PR is ready;
  - after the merge, the tag points at the merge commit, not the release SHA;
  - the Release is published with grouped notes and does not list the release PR;
  - the release branch is deleted;
  - RM made no push to `production`.
- [ ] AC-6. `grep -c vercel.app` over the final release PR body and the Release text prints `0`. Neither contains an ID, login or email, and neither contains an `@` (C-2).
- [x] AC-7. Negative paths are in the runbook and SA has checked them: RM refuses to tag when the PR is not merged, when step 7 is not confirmed, or when the trees differ. It refuses to cut when another PR into `production` is open or the stamp is not `staging`.

### R11.3

- [ ] AC-8. The hotfix procedure (R11-FR23) is reviewed by SA. At the first real hotfix: the tag is on its merge commit, its Release lists only the fix, and the merge-back PR (from `merge-back/<slug>`, merged with a merge commit, C-1) is opened the same day and excluded from the next release's notes.
  - SA review: R11.3 (PR #779), [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md) §10. Live: at the first real hotfix (runbook §10.10).
- **Note from R11.1's dry run D-1 (RV-2, 2026-12-07):** GitHub reads `.github/release.yml` at the target ref, not the default branch. A hotfix cut from `production` before the first release has merged `release.yml` into `production` gets ungrouped notes; R11.3 must say so, or have the first release land before any hotfix. *Answered by R11.3 (SA ruling HX-6): runbook §10.9 says so, and H3a and H6a print whether the config is on the target. A warning, never a refusal.*

### R11.4

- [ ] AC-9. After a release whose range holds a PR with `Fixes #<n>`, issue `<n>` shows *Released* on the board and carries a "Released in vX" comment, and the TL report lists any `source:customer` issues that shipped.
- [ ] AC-10. No issue moves to *Released* for a rolled-back release (B-4).

---

## 6. Dependencies and Overlaps

| Item | Relationship to R11 | Effect |
|---|---|---|
| **R2** `production` branch + ruleset (merge commits only, L19) | AC-5 needs a real `production` branch and its ruleset | R11.1 to R11.3 can be written and reviewed now; the live criterion waits on R2, and R11-FR12's ruleset gate (C-11) stops a release until R2 is set |
| **R3** CI on PRs into `production` | Part 1 is done (PR #742); Part 2 (required checks on `production`) is Barak's, after R2 | Step 4's "checks green" means something only after Part 2 |
| **R10** smoke (SM-1 merged #748, SM-2 PR #757) | Steps 2, 3 and 7 are QA's. R11 reads their reports at steps 4 and 8 | R11 builds on #757's draft-PR and merge-commit wording; #757 should merge first |
| **R19** version stamp (done) | Step 1 reads it | None |
| **R1** repo private | Issues hold no bug data until then (§2 warning) | Blocks R11.4 |
| **R5** issue forms, §8.3 labels, Project board with *Released* | "Move issues" needs the board; label grouping needs `bug` | Blocks R11.4. R11.1 creates its own PR labels (R11-FR3), reuses the existing `bug`, and writes them into §8.3, which R5 extends (C-7) |
| **R12** agent definitions (TL, QA, RM, Dev) for issues | Also edits `release-manager.md` | Sequence the two: R11.1 (one line) and R11.2 edit the RM file first, and R12 then adds the issue steps around it. Never both in flight on the same file |
| **R17** migration ledger + checker | R11-FR13 lists migration files; R17 adds the checker and ledger | R11.2 ships with "checker: see R17"; R17 fills the line in |
| **R18** rehearse a release and a rollback | Uses this procedure | R11.1 and R11.2 must be merged before R18; the rehearsal is likely AC-5's live run |
| **R4** `main` ruleset, merge queue off | RM's file still describes the merge queue | Not R11 scope; flagged for R4 or R12 |
| GitHub token scope for Projects | Setting board status needs a `gh` token with project scope | A user action (`gh auth` is Barak's), before R11.4 |

---

## 7. Proposed Slices

| Slice | Delivers | Depends on | Size |
|---|---|---|---|
| **R11.1** | R11-FR1 to R11-FR3 and R11-FR4's first bullet: `.github/release.yml`; the five new labels (`bug` reused); §8.3 updated as one label scheme (C-7) and §5.2's order; one `--label` line in the RM file; AC-1 (dry run) and AC-2 | SA review of this requirement; Barak's approval of the GitHub writes (C-8) | 🟢 Config, labels and docs; no app code |
| **R11.2** | The release runbook for steps 1, 4 and 8 (R11-FR4's backfill, R11-FR5 to R11-FR20, R11-FR22, R11-FR24 to R11-FR26), after a rollback (C-4), the baseline (C-9); the RM file update; the §5 pointer and the B-3 wording change in DEVELOPMENT_LIFECYCLE.md; a one-line TL pointer; AC-3 to AC-7 | R11.1; for AC-5, R2 and the first release or R18 | 🟡 Docs and procedure |
| **R11.3** | R11-FR23: the hotfix path and the merge-back (C-1); the §6.1 wording; AC-8 | R11.2 | 🟢 Docs and procedure |
| **R11.4** | R11-FR21: issues to *Released*, the "Released in" comment, the customer-issue list for the on-duty person; added to the runbook and RM file; AC-9 and AC-10 | R1, R5, R12's `Fixes #<n>` convention, the token scope | 🟢 Procedure only |

Nothing in R11's readiness row is cut. R11.4 is deferred only because what it moves does not exist yet (B-1, answered: four slices).

---

## 8. Open Questions

### 8.1 For Barak (business decisions)

- [x] **B-1 — Slice order.** Ship R11a now and R11b after R1 and R5, or hold all of R11 until R5 exists? *Recommended: R11a now.* The first release needs the branch, PR, tag and Release, and moving issues has nothing to move until the repo is private. *(raised by: BA · status: answered)* **Answered 2026-12-07 — Barak: "Yes, four slices"** (SA's R11.1 to R11.4 plan; R11.4 waits for R1 and R5).
- [x] **B-2 — Which date is the version.** **Ruled by SA: C-10, now in R11-FR7.** If a release is cut one day and merged the next, does it keep the cut date? And whose calendar decides the date near midnight? *Recommended: the date the branch is cut, in Israel time (the working-hours clock, §9), fixed for the branch, PR, tag and Release.* *(raised by: BA · status: ruled by SA)*
- [x] **B-3 — Who flips flags at step 8.** **Ruled by SA: C-12, now in R11-FR20.** §5 step 8 gives flag flipping to RM. But RM's own boundary gives environment config to DevOps, and on Production a flag change is user-executed under `env-change-protocol`. *Recommended: RM lists the flags on the PR and the Release and hands them to DO, who plans each change, and the approver (or Barak) executes it. RM never sets one. §5 step 8 is reworded to match.* *(raised by: BA · status: ruled by SA)*
- [x] **B-4 — A release that is rolled back.** **Ruled by SA: C-4, now in R11-FR24.** If step 7 fails and the approver rolls back, does the version still get a tag and a Release? *Recommended: yes, tag the merge commit and publish the Release marked "Rolled back — not live", and move no issues.* The code is on the `production` branch either way, and a bug report quoting that SHA must map to a version. *(raised by: BA · status: ruled by SA)*
- [x] **B-5 — Releases while the repo is public.** GitHub Releases are public until R1. Publish them anyway? *Recommended: yes.* Every line in the notes is a PR title that is already public. The extra text follows the public-repo rules (R11-FR25 item 10), and bug issues are not filed until the repo is private. *(raised by: BA · status: answered)* **Answered 2026-12-07 — Barak: "Yes, publish".**
- [x] **B-6 — Production settings in the release PR.** **Ruled by SA: C-12, now in R11-FR13 item 5.** §5 step 4 lists migrations and flags, but not new environment variables or settings the release's code needs on Production. A missing one breaks Production like a missing migration does. Should the step-4 body also list them, by name only, to be set before the merge? *Recommended: yes*, as a "Production settings needed" section; DO plans each one under `env-change-protocol`. *(raised by: BA · status: ruled by SA)*
- [x] **B-7 — The first Release's notes.** **Ruled by SA: C-9, now in R11-FR5.** With no earlier tag, the first Release's generated notes would list every PR the repo ever merged, which is hundreds. *Recommended: tag the `main` commit that `production` is first created from as a baseline (for example `v2026.12.00-baseline`; SA names it), with no Release published for it, so the first real Release lists only what changed since.* *(raised by: BA · status: ruled by SA)*

### 8.2 For SA (technical)

All nine are ruled in [Rulings on SA-1 to SA-9](#rulings-on-sa-1-to-sa-9); the rulings that change a requirement are folded into the FRs named there.

- [x] **SA-1 — Groups and labels.** Confirm R11-FR1 to R11-FR3: label names, Security matched first, the `*` catch-all, and `release` as the single exclusion label. Should Dependabot or bot PRs be excluded by author? *(suggested: as written; no author exclusion)*
- [x] **SA-2 — Which PRs GitHub puts in the notes.** Confirm how generated notes choose PRs for a range between two tags on `production`: that the release PR itself and the merge-back PRs are in range (so R11-FR2 is needed), and that a hotfix's PR is not repeated in the next release (§6.1). *(suggested: verify with a generate-notes dry run, which creates nothing)*
- [x] **SA-3 — Notes at step 4 without a tag.** Is the generate-notes API, with the release SHA as target and the previous tag named, the right way to fill R11-FR13 section 2 without creating anything? *(suggested: yes)*
- [x] **SA-4 — Confirming the approver's comment.** RM must know the "checked on Staging" comment came from Barak or Offir. github-ops forbids printing actor fields. *(suggested: a `--jq` filter that returns only true or false for "a comment with this text by one of the approvers", with no login in the output; or the TL relays the approver's confirmation and RM checks only that the comment exists)*
- [x] **SA-5 — Creating the tag.** A lightweight tag created by publishing the Release with the merge SHA as target, or an annotated tag pushed first? Does pushing a `v*` tag trigger any workflow (they trigger on `push: branches: [main]`) or a Vercel build? *(suggested: create it through the Release with an explicit target; confirm no workflow or build fires)*
- [x] **SA-6 — Protecting `release/*` and `v*` tags.** Should a ruleset stop pushes to `release/*` after the branch is created, and stop anyone but the approvers or RM's account from creating, moving or deleting `v*` tags? These are settings changes: DO plans them and Barak executes. *(suggested: yes to both, as a follow-up under R2; not a blocker for R11a)*
- [x] **SA-7 — Resolving the stamp.** The stamp is a 7-character SHA. Confirm the resolution rule in R11-FR6: unique on `origin/main` after a fresh fetch, and an ancestor of `origin/main`. *(suggested: as written)*
- [x] **SA-8 — Where the procedure lives.** One runbook (for example `docs/runbooks/RELEASE_RUNBOOK.md`) plus a short RM section, mirroring SM-2? Should `team-leader.md` gain the order of triggers (RM step 1, QA step 2, …), or is that R12's? *(suggested: runbook plus RM pointer in R11a; the TL sequence goes in R12, with a one-line pointer from TL in R11a if SA prefers)*
- [x] **SA-9 — Board automation for R11b.** Set *Released* with `gh project item-edit` from RM, or with a Project workflow? Either way the token needs project scope. *(suggested: decide when R11b starts, after R5 has built the board)*

---

## Notes on Integration Points

- **`.claude/agents/release-manager.md`:** the "Release PRs" paragraph under § When Triggered is replaced (R11-FR26). Its § Merging the PR and its rules still describe a merge queue, which R4 removes (§3, L16). R11 does not rewrite that text. It is flagged for R4 or R12, so the RM file does not hold two contradicting merge rules for long.
- **`.claude/agents/quality-assurance.md` and RELEASE_SMOKE_RUNBOOK.md:** QA's procedure is unchanged; the report header's SHA format is pinned (R11.2 SA-C4). QA posts every smoke report on the release PR; RM only reads them at steps 4 and 8. QA's step-7 tree check and RM's step-8 tree check are the same check, run by each for its own step.
- **`.claude/skills/github-ops/SKILL.md`:** RM's reads follow its named-fields rule (§1) and its "did it land" check (§6). It owns no release procedure and needs no change.
- **DEVELOPMENT_LIFECYCLE.md:** §5 gains a pointer to the runbook. §5 step 8 is reworded per B-3. §5.2's list order follows R11-FR1. The R11 row records the slices.
- **`.github/`:** before R11.1 there was no `release.yml` and no labels config; R11.1 adds `release.yml`, pinned by `tests/release-notes-config.guard.test.ts`. The workflows trigger on `pull_request: [main, production]` and `push: [main]` (R3 Part 1).
- **`supabase/migrations/`:** the source of the step-4 migration list.
- **`lib/utils/featureFlags.ts` and docs/feature_flags.md:** the source of the step-4 flag list draft.
- **`GET /api/version`:** read at step 1 (R19).

---

## SA Requirement Review

**Reviewed by SA — 2026-12-07**
**Status:** APPROVED WITH CHANGES (C-1 to C-12 go into the requirement before any workplan)

Read: DEVELOPMENT_LIFECYCLE.md (with #757's changes), release-manager.md, RELEASE_SMOKE_RUNBOOK.md, `.github/workflows/`, the env-change-protocol skill, and the live repo state through `gh` (read-only).

### Live repo state that changes the requirement

| Fact (read 2026-12-07) | Effect |
|---|---|
| A `production` branch **already exists**, created 2026-12-06 from a `main` merge commit, 0 ahead of `main`, and it already contains R3 Part 1 | B-7's "when production is created" is past (C-9). R3 prerequisite (b) holds |
| The `production` ruleset is active but allows **merge, squash and rebase** and requires **0 approvals** | L19 and R2's "1 approval from Barak or Offir" are **not live yet**. R2 is Barak's; the first release cannot run until it is set (C-11) |
| Labels: only GitHub's defaults. **`bug` already exists**; `enhancement` and `documentation` too | R11-FR3 reuses `bug`. No collision with §8.3 (C-7) |
| One tag exists, `v6-merge-2026-04-06`, and no Release | A `v*` glob matches a non-CalVer tag (C-3). With no Release, GitHub's own "previous tag" detection has nothing to use |
| No workflow triggers on `push: tags`, `release` or `workflow_run`. Every one is `push: [main]` + `pull_request: [main, production]` | A tag or a Release fires no workflow (SA-5) |
| `delete_branch_on_merge` is off | R11-FR19 has RM delete the release branch. Correct |
| RM merges PRs into `main` with a **merge commit** (`--merge`) | The hotfix merge-back can keep ancestry (C-1) |

### Required changes

1. **C-1 — Hotfix merge-back must not use `production` as the PR head (R11-FR23, §6.1).** With the up-to-date rule (R4), the head must contain `main`'s tip. `production` never does while `main` holds unreleased work, which is exactly when the hotfix path is used. "Update branch" or a conflict fix would then have to write to `production`, which the ruleset refuses and FR25 forbids. So the PR can never merge. Rule: cut `merge-back/<slug>` at the hotfix's `production` merge commit, merge `origin/main` into it (Dev resolves any non-trivial conflict, and SA reviews), then open a PR into `main` labelled `release` and merge it with a **merge commit, never squash**. That makes the hotfix merge commit an ancestor of `main`, so `production...main` stays true (§5.3) and the next release's merge is clean. Reword §6.1 to match. L15 ("merged back by PR the same day") still holds.
2. **C-2 — Generated notes print logins.** GitHub writes every line as `… by @<login> in #<n>` and adds a *New Contributors* section. That breaks R11-FR25 item 10, the github-ops named-fields rule and AC-6 as written. Rule: RM takes `.body` from generate-notes inside a pipe that removes ` by @…` and the *New Contributors* section before anything is printed or written. The raw output is never echoed. Add to AC-6: the final PR body and Release text contain no `@`.
3. **C-3 — Always name the previous tag; never let GitHub pick it.** Pass `previous_tag_name` every time. The previous tag is the newest **live** CalVer tag reachable from `production`, matched by `^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$`, never `v*` (that matches `v6-merge-…`). Order the tags by date and suffix, never lexically (`.10` sorts before `.2`).
4. **C-4 — Rollback (rules B-4).** Tag the merge commit and publish the Release titled "Rolled back — not live" with `make_latest=false`. If the rollback comes after the Release was published, edit only its title and body (the tag never moves) and mark the last live Release *latest* again. The **next** release's notes start from the last **live** tag, so PRs that are now going live for real are listed. Move no issues.
5. **C-5 — Writes go through the API, with no local refs (SA-5, R11-FR8).** Create the branch with `POST git/refs` at the full SHA. Create the tag only through `gh release create <version> --target <merge SHA>`, after a read confirms the tag does **not** exist, because `gh release create` quietly reuses an existing tag. No local `git tag`: tags are shared by every worktree of this checkout. The result is a lightweight tag, which is enough because the Release holds the record.
6. **C-6 — Split R11a (small numbered slices):**
   - **R11.1:** `release.yml`, the five new labels, §8.3 updated (C-7), the AC-1 dry run and AC-2.
   - **R11.2:** the release runbook for steps 1, 4 and 8, after a rollback (C-4), the baseline (C-9), the RM file, the §5 pointer and B-3 wording, and a one-line TL pointer. AC-3 to AC-7.
   - **R11.3:** the hotfix path and merge-back (C-1) and the §6.1 wording. AC-8.
   - **R11.4:** today's R11b.

   R11.1 is worth shipping first: PRs can be labelled from then on, so the first release's notes are already grouped.
7. **C-7 — One label scheme (answers the R5 question).** The labels can exist before R5 without colliding: §8.3 has no `feature`, `security`, `internal`, `release` or `hotfix`, and `bug` is shared on purpose. R11.1 writes them into the §8.3 table: the Type row gains `feature`, `security` and `internal` (PR types), and a new Release row holds `release` and `hotfix`. R5 then extends that one table and adds no `type:*` duplicates. Pruning `enhancement` and `documentation` belongs to R5. `release.yml` does not map them.
8. **C-8 — Who runs each GitHub write (env-change-protocol).**
   - `release.yml` is a file, so it goes through a normal PR.
   - Labels are a **reversible write**. Barak approves the list in chat, and RM applies it with that approval quoted in its brief, then verifies with `gh label list`.
   - The baseline tag and Release (C-9) are irreversible by our rule, so Barak OKs them once in chat.
   - The per-release tags, Releases and branches are release actions under the runbook's gates, not environment changes.
   - Rulesets for `release/*` and tags (SA-6) are branch-protection changes: DO plans them, SA reviews, Barak executes.
9. **C-9 — Baseline (rules B-7).** At R11.2's first live run, before step 1, tag `production`'s current head with the CalVer date of that head commit. Publish a short Release for it ("Baseline: Production before the release procedure. No notes.") marked *latest*, so the SHA Production runs today maps to a version. The first real release's notes then start there.
10. **C-10 — CalVer details (rules B-2; R11-FR7).**
    - Use the cut date in Israel time, computed with `TZ=Asia/Jerusalem` and never the machine's clock. The version is fixed for the branch, PR, tag and Release. *(Method amended by SA ruling RB-1 on the R11.2 workplan, 2026-12-08: node `Intl` in the `Asia/Jerusalem` zone, see R11-FR7.)*
    - A version is taken if a tag, a remote branch or an **open** release PR has it. A closed, unmerged one leaves a gap, and a version is never reused. *(Note, 2026-12-08, R11.2 QA: SA ruling RB-2 counts a release PR in **any** state, closed and unmerged included, as "never reused" intends. The runbook's R-3 reads it that way, and R11-FR7 says so.)*
    - A hotfix while a draft release is open: R11-FR5 stops and the TL decides. If the hotfix goes first, the draft is closed and re-cut after it, so version order follows `production` order.
11. **C-11 — R11-FR12 adds a read-only gate.** Read the `production` ruleset. If it allows squash or rebase, or requires no approval, stop, because R2 is not done. Print only the merge methods and the count, never ruleset ids.
12. **C-12 — Rules B-3 and B-6.**
    - **B-3:** RM lists the flags, DO plans each change, and the user executes it (a Production env var is user-executed under env-change-protocol §1). Reword §5 step 8.
    - **B-6:** add the "Production settings needed" section, names only. Each setting is set **before step 6**, next to the step-5 migrations, because `NEXT_PUBLIC_*` values are baked in at build time.

### Rulings on SA-1 to SA-9

| # | Ruling |
|---|---|
| SA-1 | As written: Security first (GitHub puts a PR in the first category it matches), a `*` catch-all, and `release` as the only exclusion. `hotfix` must **not** be excluded, or a hotfix's own Release would be empty. No author exclusion: there is no Dependabot config |
| SA-2 | Notes list the PRs whose commits are in `previous tag...target`. Because `production` takes merge commits, that range holds every `main` commit since the last release SHA, so **every `main` PR is listed**, plus the release PR itself (hence the exclusion). A hotfix PR sits behind the hotfix tag and is not repeated. The merge-back PR is in the next range and is excluded by `release`. AC-1 checks grouping; the topology is checked live at AC-5 |
| SA-3 | Yes: `POST releases/generate-notes` with `tag_name` = the new version (not yet a tag), `target_commitish` = the full release SHA and `previous_tag_name` named (C-3). It creates nothing. The merge base resolves through the previous merge commit's second parent |
| SA-4 | The TL relays the approver's confirmation, and RM checks with a `--jq` that returns only true or false that a "checked on Staging" comment exists with `author_association` OWNER or MEMBER. No login appears in the runbook or the output. Identity is truly enforced by the `production` ruleset at step 6 |
| SA-5 | See C-5. No workflow fires on a tag or a Release (verified). Vercel builds on branch pushes, not tags. Confirm at the first live run |
| SA-6 | Yes to both, as an R2 follow-up and not an R11 blocker. The tag pattern must match CalVer only, not `v*` (C-3) |
| SA-7 | Resolve through the API: `commits/<short>` gives the full SHA (an ambiguous prefix errors, so stop), and `compare/<sha>...main` must be `identical` or `ahead`. No local fetch of a shared checkout is needed |
| SA-8 | `docs/runbooks/RELEASE_RUNBOOK.md`, holding the commands and the trigger order. The RM file keeps the triggers, gates and never-list. A one-line pointer in `team-leader.md` ships in R11.2, because the TL is who triggers RM. The full TL sequence goes in R12 |
| SA-9 | Defer to R11.4, after R5 builds the board |

### Business questions

- **For Barak:**
  - **B-1** becomes: approve the slice plan R11.1 to R11.4. Deferring R11.4 is a dependency wait, not a scope cut. *Recommend yes.*
  - **B-5:** publish Releases while the repo is public. *Recommend yes.* The notes are already-public PR titles with logins stripped (C-2), and tags are made only after the deploy, so the holes they name are closed. It is still a disclosure call: the Security group lists the holes just fixed.
- **Ruled by SA:** B-2 (C-10), B-3 and B-6 (C-12), B-4 (C-4), B-7 (C-9). These follow from L10, L17, L19 and env-change-protocol; Barak is told, not asked.
- **Not a question, an action for Barak:** finish R2 (C-11) before the first release or the R18 rehearsal.

### Approval

[x] Requirement approved, with C-1 to C-12 folded in by Dev (RV-7) during R11.1, before the R11.2 workplan

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | R11.3 merged | PR #779 merged into `main`; Status line and the §0 R11.3 row updated. AC-8 stays open until the first real hotfix (runbook §10.10). PR #780 renamed the Troubleshooter and TL routing path "hotfix" to "quick fix", so it is not confused with the production hotfix |
| 2026-12-08 | R11.3 code complete | [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md) §10 (hotfix cut, open, publish, merge-back, conflict path, close, notes-config warning, first-hotfix checklist); step 1a refuses while a hotfix is in flight (R11-FR5); step 1c's merge-base tree check; RM file hotfix keywords and (1b); TL pointer; lifecycle §3, §5, §5.1, §6, §6.1; smoke runbook hotfix header; guard extended. §0: R11.2 done (PR #770), R11.3 in review |
| 2026-12-08 | R11.3 workplan and SA review | [Workplan](/docs/workplans/r11-3-hotfix-merge-back-workplan.md) APPROVED WITH CHANGES SA-R3-1 to SA-R3-10. SA rulings that read this text: **HX-2**, every merge-back conflict, however small, goes to Dev and SA (R11-FR23 says "non-trivial"; the API cannot resolve any); **HX-5**, the release after a hotfix is cut afresh with a new version (note under R11-FR7); **HX-6**, RV-2 is a warning (note under AC-8); **HX-10**, `hotfix/<slug>` is created through the API at `production`'s head, then the worktree as at kickoff |
| 2026-12-08 | R11.2 QA fixes | QA PASS WITH NOTES. R11-FR7: a release PR in any state takes a version (RB-2); a dated note under C-10, SA's text unchanged. The runbook fails closed on a missing scratch file (QA-B1) and G-8 pins the author filter closed (QA-B2); the RM never-list names the baseline as item 4's one exception |
| 2026-12-08 | R11.2 SA-C4: smoke report header pinned | RELEASE_SMOKE_RUNBOOK.md §5: the header carries the full 40-character release SHA, and at step 7 the full merge SHA; example headers added for the step-3 close and step 7. Steps 4a and 8a match on them; at step 7 the release SHA is only in the header. The smoke, its output and QA's procedure are unchanged. Guard G-8 asserts both new headers |
| 2026-12-08 | R11.2 workplan, SA review, code complete | [Workplan](/docs/workplans/r11-2-release-runbook-workplan.md) APPROVED WITH CHANGES SA-R2-1 to SA-R2-11. New [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md); RM file (keywords, gates, never-list); TL pointer; lifecycle §5, §5.1, §6; guard `tests/release-runbook.guard.test.ts`. SA rulings that change this text: **RB-1**, the Israel date is computed with node `Intl` (R11-FR7, the NFR portability line, a note on C-10); **RB-5**, "link" in R11-FR13 items 1 and 7 and R11-FR18 is read as `#<n>`, a plain `base...head` range and the smoke reports named by step and date, because AC-6 and R11-FR25 item 10 forbid IDs and owner names and a URL carries them; **SA-R2-3**, the C-11 gate also refuses the up-to-date rule (R11-FR12), and nothing writes to a release branch after the cut (no Auto-fix, no Update branch). AC-3, AC-4 and AC-7 are ticked after SA's code review and QA; AC-5 and AC-6 stay open for the first live run |
| 2026-12-08 | R11.1 merged and verified | PR #762 merged to `main`. D-2 on `main`'s head passed all six checks: config comment names `.github/release.yml`; Security, Features, Fixes, Internal, Other changes in order, each at least 1; #736 under Security only; #739 (temporary `release`) left out; Full Changelog line present; no Release or tag created. AC-1 and AC-2 ticked. The temporary `release` label removed from #739 (W-4, read-back: no labels) |
| 2026-12-07 | R11.1 pre-merge dry run | D-1 on PR #762: all groups present, #736 under Security only, #739 (temporary `release`) left out, Full Changelog line present, nothing created. RV-2: `release.yml` is read at the target ref; the R11.3 hotfix note above follows from it |
| 2026-12-07 | R11.1 code complete | `.github/release.yml` (Security, Features, Fixes, Internal, Other changes; `release` excluded), the guard `tests/release-notes-config.guard.test.ts` (T-1 to T-6), §5.2 and §8.3 of DEVELOPMENT_LIFECYCLE.md, one `--label` line in the RM file ([workplan](/docs/workplans/r11-1-release-notes-config-workplan.md)). The GitHub writes (labels, sample-PR labels) wait on Barak's approval. RV-2 (which ref GitHub reads `release.yml` from) is recorded here after QA's pre-merge dry run. AC-1 and AC-2 are ticked after the live checks |
| 2026-12-07 | C-1 to C-12 folded in | By Dev, with SA's ruling RV-7 / SA-W6 on the R11.1 workplan (BA has no Edit tool). §0 and §7 are R11.1 to R11.4; FR3 five new labels plus `bug` reused, one scheme (C-7) and who writes them (C-8); FR4 split by slice; C-9 into FR5; C-10 into FR7; C-5 into FR8 and FR17; C-11 into FR12; C-2 and C-3 into FR13 and FR18; C-12 into FR13 item 5 and FR20; C-1 into FR23; C-4 into FR24; AC-1 "a range ending at `main`", AC-2 five plus `bug`, AC-6 no `@`, AC-8 merge-back branch; ACs grouped by slice. B-2, B-3, B-4, B-6, B-7 and SA-1 to SA-9 marked ruled. No other content change |
| 2026-12-07 | R11.1 workplan | [r11-1-release-notes-config-workplan.md](/docs/workplans/r11-1-release-notes-config-workplan.md): SA APPROVED WITH CHANGES SA-W1 to SA-W8 (pre-merge dry run mandatory, sample labels before the PR opens, no scratch tag, RM labels every PR it opens) |
| 2026-12-07 | Barak's answers | B-1: yes, the four-slice plan R11.1 to R11.4. B-5: yes, publish Releases while the repo is public |
| 2026-12-07 | SA requirement review | APPROVED WITH CHANGES C-1 to C-12: merge-back through a `merge-back/<slug>` branch, logins stripped from the notes, previous tag always named, rollback and baseline ruled, API-only writes, split into R11.1–R11.4, one label scheme, a read-only gate for R2's ruleset. SA-1 to SA-9 ruled; B-2, B-3, B-4, B-6 and B-7 ruled by SA; B-1 (slice plan) and B-5 stay with Barak |
| 2026-12-07 | Created | BA draft from DEVELOPMENT_LIFECYCLE.md §3, §5 to §8, §12 and rows R1 to R19, the RM and QA agent files, and RELEASE_SMOKE_RUNBOOK.md as of R10 SM-2 (PR #757). Slices R11a and R11b; R11-FR1 to R11-FR26; AC-1 to AC-10; Barak's questions B-1 to B-7; SA questions SA-1 to SA-9 |

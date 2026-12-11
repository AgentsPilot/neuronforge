# Workplan: R3 — CI runs on PRs into `production` (Part 1: workflow triggers)

> **Last Updated**: 2026-12-07

## Overview

ClickUp **R3** ([DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) §13): *"CI runs on PRs into `production` — every workflow triggers on `branches: [main]` only today, so a release or hotfix PR would get no checks. Add `production` to `pull_request` (and the required checks to its ruleset)."* Release PRs come from `release/vYYYY.MM.DD` and hotfix PRs from `hotfix/*`, both into `production` (§3); a hotfix gets the "same checks" (§6). There is no merge queue on GitHub Team (§3, "No merge queue").

Ticket Done-when: *"each required workflow also triggers on pull_request into production (merge_group handling reviewed), the production ruleset requires the same checks, and a test PR into production shows them reporting. Mind the docs-only skip (non-deploying-change.sh) and the 'no added CI time' rule — SA rules on runtime."*

No `production` branch exists on origin yet (R2 / S7.2 creates it). This slice is **Part 1 only**: the trigger change. It does nothing until the branch exists.

**Developer:** Dev
**Branch:** `fix/r3-ci-on-production-prs` (cut from `origin/main` 41bdbf96)
**Status:** ✅ Part 1 merged (PR #742, merge commit a570e63f, 2026-12-06). Part 2 (the `production` ruleset and a test PR) waits for R2

---

## Out of this slice (Part 2 — owner: Barak, after R2)

| Item | Owner | Why not here |
|---|---|---|
| Create the `production` branch and its ruleset (R2 / S7.2) | Barak | GitHub setting, production tier |
| Add the required checks to the `production` ruleset — the same names `main` requires, read at the time per the `github-ops` skill, never copied from this doc | Barak (DO plans, SA reviews) | Settings change. The order follows `github-ops` §"Adding a required check": this workflow change merges first and reports on a real PR, then the setting changes |
| Test PR into `production` showing the checks report | Barak | Needs the branch. Prefer the first real release PR or the R18 rehearsal. A probe PR into `production`, if one is used, is **closed unmerged**: nothing reaches `production` except a release or a hotfix (§5.3). A docs-only probe proves each check reports (green through the in-job skip), which is what the done-when asks for; it does not exercise the jobs' work (C7) |
| R2 prerequisites from this slice | Barak (R2 plan) | (a) Barak and Offir as *pull-requests-only* bypass actors on `production` (SA-Q3); (b) `production` created from a `main` commit that already contains this change. A `pull_request` run uses the merge ref's workflow files, so a hotfix cut from an older `production` would get no checks. Strict up-to-date stays **off** (SA-Q2) |

---

## Analysis

### 1. Edit per workflow

All 8 workflows get the same one-line trigger change and a short comment. Nothing else in the jobs changes.

| Workflow | `pull_request` | `push` | `merge_group` | Other |
|---|---|---|---|---|
| `admin-authz-guard.yml` | `[main]` → `[main, production]` | unchanged `[main]` | unchanged | — |
| `bos-entitlements.yml` | same | unchanged | unchanged | — |
| `bos-llm-typecheck.yml` | same | unchanged | unchanged | — |
| `build.yml` | same | unchanged | unchanged | — |
| `claude-description-guard.yml` | same | unchanged | unchanged | — |
| `react-hooks-guard.yml` | same | unchanged | unchanged | — |
| `tests.yml` | same | unchanged | unchanged | — |
| `plugin-tests.yml` | same; **`paths:` kept** | unchanged | none today, none added | header line "On push/PR to main" → "On push to main / PR to main or production". Not required, and cannot become required as written (`github-ops` rule 4). R3 says "every workflow", so it is included — see SA-Q1 |

Comment added above each `pull_request:` (one line, identical in all 8 files, ASCII so the ASCII-only files stay ASCII; C3): `# production: release and hotfix PRs. Not on push - see docs/workplans/r3-ci-on-production-prs-workplan.md (DEVELOPMENT_LIFECYCLE.md R3).`

**`push` stays `[main]`.** Reasons:
- Production only ever takes one PR at a time (a release or a hotfix), so two PRs cannot pass separately and then break the branch together. The tree a PR run tested equals the merged tree unless `production` moved while the PR was open, and only another Barak/Offir PR into `production` (a hotfix) can move it. If that happens, the approver presses **Update branch** or re-cuts the release before merging (SA-Q2). This does not rely on a strict up-to-date rule, which SA ruled against for `production`.
- Every merge into `production` triggers Vercel's production build, which runs the same `next build`. A broken build therefore fails the deploy, and Vercel keeps the previous build live.
- A push run doubles the CI minutes of every release for no new signal, which breaks the "no added CI time" rule.

**`merge_group`: no change.** These workflows list no branches under `merge_group`, so if a queue ever comes back it already covers `production`. On Team there is no queue, so the trigger does nothing either way. Removing it is R4's business, not R3's, and `github-ops` rule 3 still expects it on every required workflow.

### 2. BASE / HEAD^ / scope when the base is `production`

Every scope computation is relative to the commit, not to a branch name. Nothing hardcodes `main` or `origin/main` in executable code. `main` appears only in comments, in the `merge_group` comment, and in the `push` filter.

| Mechanism | PR into `production` | Verdict |
|---|---|---|
| `BASE` env expression (6 workflows plus both `tests.yml` jobs) | `''` on `pull_request`, so the script falls back to `HEAD^` | OK |
| `non-deploying-change.sh` default `HEAD^..HEAD` | On `refs/pull/N/merge`, HEAD^1 is the **`production` tip**, which resolves at fetch-depth 2. The diff is the whole release (everything on `main` since the last release) or the whole hotfix | OK. A docs-only release or hotfix still skips inside the job and still reports green, which is correct because the diff covers the entire change |
| `jest-gate-scope.sh` | Same range, plus the `scripts/` rule | OK |
| `MQ_BASE` fetch | Empty on `pull_request` | OK, does not run |
| Concurrency groups `…-${{ github.ref }}` | `refs/pull/N/merge` is unique per PR | OK, no collision with runs on `main` |
| `claude-description-guard` | No scope step, scans every file | OK |
| `tests.yml` G3 ratchet, `G3_BASE = HEAD^1` | Compares the quarantine file against the **`production` tip's copy** | **Changes behaviour.** Any quarantine entry added on `main` since the last release, or any raise of `maxRefusedConnections`, is new relative to `production`, so G3 fails on the release PR and the Jest gate goes red. Each such addition already needed SA review and a visible override on its `main` PR. See SA-Q3 |
| Merge-back PR `production` → `main` (§6.1) | Base is `main`, so it is already covered today | No change |

No job misbehaves because of a hardcoded `main`. The G3 ratchet is the only behaviour difference, and it comes from what the ratchet compares against, not from a branch name.

### 3. CI-time impact

- **PRs into `main`: zero.** No job, step or matrix leg is added. GitHub matches a branch filter before it starts any runner.
- **Release PR:** one full PR run, the same set of jobs and the same critical path as any PR into `main`. `plugin-tests` probably runs too, because a release diff nearly always touches `lib/server/**` or `lib/plugins/**`. It runs in parallel, so the critical path is unchanged. The release branch is never committed to (§3), so a release triggers one run, plus a re-run if **Update branch** is pressed.
- **Hotfix PR:** the same as a normal PR into `main`.
- Releases are on demand (S7.8), so the added minutes scale with releases, not with PRs. SA rules on runtime.

### 4. Docs, skills and guards

| File | Change |
|---|---|
| `docs/DEVELOPMENT_LIFECYCLE.md` §13 R3 row | Record Part 1 done and Part 2 (ruleset + test PR) owned by Barak after R2. Bump `Last Updated`. Add a Change History row |
| `.claude/skills/github-ops/SKILL.md` rule 3 | One clause: the trigger must cover **every protected branch the check gates** (`pull_request: [main, production]`), not only `main` |
| `.github/ci/non-deploying-change.sh` | No change needed. Its usage comment says "landing on main", but the PR case it describes is the same for any base. Leave it as is, so the skip rule is not re-reviewed for a comment |
| Guards that scan workflows | `lib/__tests__/envConfigHardening.guard.test.ts` walks `.github/workflows/` for env and secret rules, not triggers. A trigger edit cannot trip it, but QA runs it. No test or guard asserts trigger branches today |

### Observation, not in scope

Vercel's `ignoreCommand` is the same script. A **docs-only release** merged into `production` would skip the production build, so the version stamp (§5.4) keeps the previous SHA, and release step 7's SHA check would show a mismatch. Flagged for TL to file. Not changed here.

---

## Files to Modify

| File | Action | Reason |
|---|---|---|
| `.github/workflows/{admin-authz-guard,bos-entitlements,bos-llm-typecheck,build,claude-description-guard,react-hooks-guard,tests,plugin-tests}.yml` | modify | Add `production` to `pull_request.branches`, plus the one-line comment |
| `.github/workflows/tests.yml` | modify | One comment line at `G3_BASE` about release PRs (C2); expression unchanged |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify | R3 row status + R2 prerequisites, one sentence at §5 step 4, Last Updated, Change History (C4) |
| `.claude/skills/github-ops/SKILL.md` | modify | Rule 3 clause (C5) |

Line endings (C6): the workflows are LF, pinned by `.gitattributes` (`.github/workflows/*.yml text eol=lf`). `docs/DEVELOPMENT_LIFECYCLE.md` and `.claude/skills/github-ops/SKILL.md` are CRLF in this checkout and stay CRLF: they are edited by exact-string replacement in a small node script (temp file + rename), because the Edit tool would convert them to LF. No file is rewritten whole.

## Task List

- [x] 1. SA reviews this workplan and rules on SA-Q1 to SA-Q4 — approved with changes C1–C8, applied
- [x] 2. Edit the 8 `pull_request` triggers and comments, plus the `tests.yml` G3 comment
- [x] 3. Update the DEVELOPMENT_LIFECYCLE R3 row, §5 step 4 sentence and the `github-ops` rule 3 (per SA)
- [x] 4. Self-verify with the QA checks below, then hand over to SA code review

**Dev implementation notes (2026-12-06)**

- Edits were made by count-checked exact-string replacement (each `from` string had to match exactly once; temp file + rename). The workflows stay LF. `DEVELOPMENT_LIFECYCLE.md` (356/356 lines) and `github-ops/SKILL.md` (133/133 lines) are still CRLF after the edit. `git diff --stat`: 10 files, +27 / −12.
- **One wording deviation from C4:** the §5 sentence says "the Jest gate", not the verdict check's name. The `github-ops` checklist says required check names are read at the time and never listed in tracked text.
- The R3 row puts the status in the Preparation cell. The last column stays "New" because that column is the ClickUp mapping, and ClickUp owns status. The PR number is left as `#___` for RM.
- **Self-check results:**
  1. **js-yaml (QA step 1):** 8/8 pass. Every `on` block parsed as a mapping. Each whole document equals `origin/main`'s once `pull_request.branches` is set back to `[main]`.
  2. **Diff (step 2):** `git diff origin/main -- .github/` shows only the trigger lines, the comment lines, the `plugin-tests` header line and the 4-line G3 comment in `tests.yml`.
  3. **Scope scripts (step 3), run from the worktree root:**
     - `non-deploying-change.sh b06052b7^1 b06052b7` gives SKIP. That is a docs-only merge commit diffed against its first parent, the same shape as a PR merge ref.
     - `non-deploying-change.sh 9642e5c8 HEAD` gives BUILD.
     - `jest-gate-scope.sh 9642e5c8` gives `skip=false`.
     - The docs-only case for `jest-gate-scope.sh` cannot be run here: its head is always `HEAD`, and `HEAD`'s range is not docs-only.
  4. **Guard test (step 4):** `envConfigHardening.guard.test.ts` passes, 162/162.

## QA verification (no `production` branch needed)

1. **Trigger check.** Parse each workflow with `js-yaml`, which resolves from the shared `node_modules`; nothing is installed. Assert:
   - every workflow with `pull_request` lists exactly `[main, production]`;
   - `push.branches` is still `[main]` everywhere;
   - `merge_group`, `schedule` and `workflow_dispatch` are deep-equal to `origin/main`'s, read with `git show origin/main:<file>`;
   - `plugin-tests` still has its 3 `paths:` entries.

   Compare each whole parsed document against `origin/main`'s with `on.pull_request.branches` set back to `[main]`: they must be deep-equal, which also proves no job body changed. Note: `js-yaml` reads the `on` key as the string `on`, not as a boolean, so check it does not come back as `true`.
2. **Diff check.** `git diff origin/main -- .github/` touches only `pull_request` branch lines, comment lines, and the `plugin-tests` header comment.
3. **Scope scripts are ref-agnostic.** From the worktree root (both scripts resolve `.github/ci/…` relative to the cwd), run `bash .github/ci/non-deploying-change.sh <older main SHA> HEAD` and `bash .github/ci/jest-gate-scope.sh <older main SHA>`. `jest-gate-scope.sh` takes only `[BASE]` and ignores a second argument (C8). The older commit stands in for the `production` tip. Expect BUILD / `skip=false` for a code range and SKIP / `skip=true` for a docs-only range. These are read-only git commands: no branch or ref is created.
4. **Workflow-scanning guard.** `npm test -- lib/__tests__/envConfigHardening.guard.test.ts` stays green.
5. **actionlint:** not installed locally, and is not to be installed. Step 1 replaces it for this change. After the push, the PR's own run is the live parse check: GitHub rejects an invalid workflow file at run time.
6. **Recorded as owed** (Part 2, Barak): the first PR into `production` shows every required check reporting.

---

## Open questions for SA

| # | Question | Dev recommendation |
|---|---|---|
| SA-Q1 | R3 says "every workflow"; the ticket says "each required workflow". Include the non-required, path-filtered `plugin-tests`? | Include it. It costs no critical-path time, and it keeps "every workflow" true |
| SA-Q2 | Confirm `push` stays `[main]` only. Should Part 2 (R2 ruleset) also require "branches up to date" on `production`, so the tested merge ref equals the merged tree? | `push` stays `[main]`: yes. Strict up-to-date on `production`: **superseded by the SA ruling below** (strict off; a hotfix that moves `production` under an open release PR is handled by Update branch or a re-cut) |
| SA-Q3 | G3 on a release PR compares against `production`, so quarantine additions or ceiling raises made on `main` since the last release show up again and turn the release's Jest gate red. Accept as-is, so the approver sees and overrides them as on `main`? Or treat it as a follow-up? The R2 ruleset as written names no bypass actors, so as things stand an override may not be possible | Accept the behaviour; it is arguably right for a release to show what it ships. Make sure R2's bypass list allows the override, or the release blocks. No code change here: a production-specific `G3_BASE` would be a new pattern |
| SA-Q4 | Doc touches: the DEVELOPMENT_LIFECYCLE R3 row and the `github-ops` rule 3 clause — in this PR or separately? | In this PR. One logical change, and docs-only edits are skipped by the gates anyway |

---

## SA Review Notes

**Reviewed by SA — 2026-12-06 (workplan review)**
**Status:** Approved with changes — implement once items C1–C8 below are applied to this workplan and the diff

### What SA verified independently

- All 8 files in `.github/workflows/` read in full. The only branch literals in executable YAML are the `push` and `pull_request` `branches: [main]` filters; every other `main` is in a comment. No `github.base_ref`, `head_ref`, `ref_name` or `origin/…` anywhere in a job.
- `.github/ci/non-deploying-change.sh` and `jest-gate-scope.sh` take a base sha or default to `HEAD^`; neither names a branch. On `refs/pull/N/merge` at fetch-depth 2, `HEAD^1` is the base tip whatever the base is called, so on a release PR the range is the whole release. A docs-only release skipping the gates is correct: the diff proves the code is identical to `production`.
- Everything those workflows execute (`test:authz-guard`, `test:bos-entitlements`, `typecheck:bos-llm`, `check:bos-llm-literals`, `test:bos-llm`, `lint:hooks`, `test:gate`, `next build`, the plugin unit and smoke suites): the tests that shell out to git use only `ls-files` / `grep` on the working tree, and `next.config.js` uses `rev-parse HEAD`. The ratchets in the authz guard (equality caps), the SECURITY DEFINER frozen baseline, the BOS LLM type baseline and the entitlement drift snapshot all compare against files in the head tree, not the base. **The G3 block in `.github/ci/jest-gate-check.mjs` is the only base-relative check**, and it covers three things: quarantine additions (fail), `maxRefusedConnections` raised or removed (fail), `minSuites`/`minTests` lowered (a note only). G7 floors and the G8 count are head-tree only.
- `envConfigHardening.guard.test.ts` walks the workflows for env and secret rules only. No test asserts trigger branches.
- Workflows are LF and pinned by `.gitattributes` (`.github/workflows/*.yml text eol=lf`). `docs/DEVELOPMENT_LIFECYCLE.md` and `.claude/skills/github-ops/SKILL.md` are **CRLF** in this checkout.

### Rulings

| # | Ruling |
|---|---|
| SA-Q1 | **Include `plugin-tests.yml`**, with `paths:` kept and its header line updated. It is not required and runs in parallel, so it adds no critical-path time. Its PR job holds no secrets: integration and full-suite are gated to schedule and dispatch |
| SA-Q2 | **`push` stays `[main]`**: approved. **Do not recommend strict up-to-date for the `production` ruleset.** Each release lands as a merge commit on `production` that never reaches `main` (only hotfixes are merged back, §6.1). So every later release branch would be "behind", would need **Update branch** (a commit on the release branch, which §3 forbids) and a second full CI run. SA's recommendation for R2: strict **off**. The one way `production` moves under an open release PR is a hotfix. If that happens, press **Update branch** or re-cut the release before merging. R2's own plan (DO plans, SA reviews) records this; it is not built here |
| SA-Q3 | **Accept the behaviour, no code change.** The release PR is where the approver should see a quarantine addition or ceiling raise that ships. A production-only `G3_BASE` would be a new pattern and is rejected. **Condition, owned by R2:** the `production` ruleset needs Barak and Offir as bypass actors in *pull requests only* mode. Without it, a G3-red release cannot merge. R2 needs it anyway: a release PR opened under an approver's own account cannot be approved by that same person, which is why `main` has the same bypass (§4). The "visible override" the quarantine file asks for is that bypass merge, recorded on the release PR. Frequency is low: additions need SA review, and the ceiling is pinned at 0 |
| SA-Q4 | **Yes, in this PR.** Docs-only edits to the lifecycle doc and the skill are part of this one logical change. Exact edits are in C5 and C6 |
| Runtime | **Approved under "no added CI time".** PRs into `main` gain zero jobs, steps or matrix legs, because the branch filter is matched before any runner starts. A release or hotfix PR runs the same jobs with the same critical path (the build job) as any PR into `main`. Releases are on demand, so added minutes scale with releases, not with PRs |
| `merge_group` | **Reviewed: no change.** No queue exists on Team (L16). The trigger has no branch filter, so it would cover `production` too. Removing it is R4's business, and `github-ops` rule 3 still expects it |
| Out-of-scope note (docs-only release skips the Vercel production build, so §5 step 7's SHA check mismatches) | **Real, and not R3.** R3 is the CI checks on PRs. This is deploy and runbook behaviour: §5 step 7, §5.4, R10 and R18. **TL files it separately**, linked to R18 (the rehearsal would hit it). It is not fixed or decided here, and `non-deploying-change.sh` stays untouched |

### Changes Dev must make (C1–C8)

1. **C1 — §1, the first `push` bullet.** Remove the dependence on SA-Q2's strict rule. Restate it: the tested merge ref equals the merged tree unless `production` moved while the PR was open, and only another Barak/Offir PR (a hotfix) can move it. Also fix the SA-Q2 row's "Dev recommendation" to point at the SA ruling above.
2. **C2 — tests.yml, comment only.** Add one line to the `G3_BASE` comment: on a PR into `production`, `HEAD^1` is `production`'s tip, so a quarantine addition or ceiling raise merged to `main` since the last release fails G3 again on the release PR. That is expected; the approver merges with the pull-request bypass (R3 workplan, SA-Q3). No change to the expression.
3. **C3 — the trigger comment.** Make it name a findable file: replace "see the R3 workplan" with `see docs/workplans/r3-ci-on-production-prs-workplan.md`, or point at `DEVELOPMENT_LIFECYCLE.md §13 R3`. Keep it identical in all 8 files.
4. **C4 — the R3 row in `DEVELOPMENT_LIFECYCLE.md` §13.** Record:
   - Part 1 done (this PR; RM fills in the number) and `merge_group` reviewed with no change.
   - Part 2 (ruleset checks + reporting proof) is owned by Barak after R2.
   - Two R2 prerequisites: (a) Barak and Offir as pull-request-only bypass actors (SA-Q3); (b) **`production` is created from a `main` commit that already contains this change.** A `pull_request` run uses the workflow files of the merge ref. A hotfix branch cut from a `production` that predates R3 would carry the old `[main]` trigger and get no checks. The first release would fix that, but a hotfix could come before it.

   Add one sentence to §5 at step 4 or right after the table: a quarantine addition or refusal-ceiling raise merged to `main` since the last release turns the Jest gate verdict check red on the release PR; the approver reviews it and merges through the bypass. Bump `Last Updated` and add a Change History row. **The file is CRLF: preserve CRLF.**
5. **C5 — `github-ops` rule 3.** Minimal clause only, for example: "Its workflow triggers on `pull_request` **for every branch the check gates** (`[main, production]`) and on `merge_group`." Do not touch the section's other `main` wording or the stale merge-queue text in §5; that is R4's. **The file is CRLF: preserve CRLF.**
6. **C6 — "Files to Modify" line endings.** Correct "Line endings stay LF" to: workflows LF (pinned by `.gitattributes`); the two `.md` files CRLF in this checkout, preserved.
7. **C7 — the Part 2 test PR.** Prefer the first real release PR or the R18 rehearsal. If a probe PR into `production` is used, it is **closed unmerged**, because nothing reaches `production` except a release or a hotfix (§5.3). A docs-only probe proves that the checks report (each job still reports, green via the in-job skip), which is what the done-when asks for. It does not exercise the jobs.
8. **C8 — QA step 3.** `jest-gate-scope.sh` takes only `[BASE]` and ignores a second argument. Call it with one sha. Run both scripts from the worktree root, since they resolve `.github/ci/…` relative to the cwd.

### Approval

[x] Workplan approved — proceed to implementation once C1–C8 are applied. No scope was narrowed. Everything in R3 Part 1 is in, and Part 2 stays Barak's after R2, as the brief stated.

### Notes for TL (not Dev tasks)

- Add the SA-Q2 (strict off) and SA-Q3 (pull-request-only bypass) points as a comment on the R2 ticket, so R2's plan carries them.
- File the docs-only-release / Vercel skip / step 7 SHA mismatch as its own item, linked to R18.

---

**Code Review by SA — 2026-12-06**
**Status:** Code approved, with two conditions for RM (no Dev change required)

### What SA checked against the working tree

- `git diff`, read hunk by hunk: 10 tracked files, +27 / −12.
- The 8 workflows each gain the same ASCII comment and `pull_request: branches: [main, production]`. `push`, `merge_group`, `schedule`, `workflow_dispatch`, every job body, and the `plugin-tests` `paths:` are unchanged.
- The `tests.yml` G3 change is comment only; the `G3_BASE` expression is byte-identical.
- An independent `js-yaml` parse of all 8 workflows: every `on` is a mapping, `pull_request.branches` is `[main, production]`, `push.branches` is `[main]`, and `plugin-tests` keeps its 3 paths.
- Line endings, counted by SA:
  - Every workflow is 0 CRLF.
  - `DEVELOPMENT_LIFECYCLE.md` is 356/356 CRLF, which is +3 net lines, matching the diff.
  - `github-ops/SKILL.md` is 133/133 CRLF.
  - Each file ends with a newline, and no file shrank unexpectedly.
- `41bdbf96..origin/main` touches nothing under `.github/`, `.claude/skills/` or `DEVELOPMENT_LIFECYCLE.md`, so RM's update from `main` cannot conflict on these files.
- Public-repo rule: no IDs, logins, emails, secret locations or settings state were added.
- C1–C8 are applied as ruled. C2 says what a reader hitting a red release gate needs to know. C4 records both R2 prerequisites. C5 is the minimal clause only.

### Rulings on Dev's deviations

1. **"the Jest gate" instead of the check name in §5: accepted.** Check names are not secret, but the skill's checklist keeps the required set out of tracked text, and the wording loses nothing.
2. **Status in the Preparation cell, ClickUp column left as "New": accepted.** R19 put its status in the ClickUp column, so the doc is not uniform. Either placement is readable, and Dev's matches the doc's own "ClickUp owns status" rule.
3. **`PR #___` placeholder: accepted on condition R-1 below.**

### Code Review Comments

1. Conditions for RM:
   - **R-1:** fill in `PR #___` in the R3 row once the PR is open, as a follow-up commit on the branch, before merge. If that does not happen, delete `(PR #___)` instead. The placeholder must not reach `main`. Priority: Medium.
   - **R-2:** commit this workplan in the same PR. The 8 workflow comments, the `tests.yml` G3 comment and the R3 row all link to it, and it is untracked today. Priority: High.
2. Nothing else. There is no `console.*`, and no code, route, repository or entitlements import in the diff.

### Optimisation Suggestions

- None blocking. The 8 copies of the trigger comment are about 140 characters long; that is acceptable and matches what the workplan pins.

### Code Approved for QA: Yes

## QA Testing Report

**QA — 2026-12-06**
**Test mode:** full (YAML and docs only)
**Strategy used:** C (test scripts): node + `js-yaml` assertions, the two `.github/ci` scope scripts, line-ending and public-repo scans. Also A: the one Jest guard that reads `.github/workflows/`. No `production` branch exists on origin, so the trigger cannot run live. Verified statically.
**Focus:** pipeline (CI triggers), security (public-repo text)
**Skipped:** `npm run build`, because the change is YAML and docs only and no compiled source changed. actionlint is not installed and was not installed; the step 1 parse replaces it. The PR's own run is the live parse check. No browser check: there is no UI.
**Input source:** prompt keywords (TL brief steps 1–7) plus the workplan's "QA verification" steps (C8 applied to step 3)

`origin/main` has moved since the branch was cut (`41bdbf96` → `9807257d`, PR #740). `git diff --stat 41bdbf96 origin/main -- .github/ .claude/skills/ docs/DEVELOPMENT_LIFECYCLE.md` is empty, so every comparison below against `origin/main` is clean.

### Test Coverage

| Acceptance criterion / QA step | Tested? | Result | Notes |
|---|---|---|---|
| 1. Each workflow's `pull_request.branches` is `[main, production]` | ✅ | Pass | 8/8. Each `on` parsed as a mapping (keys `push,pull_request,merge_group,workflow_dispatch`; `plugin-tests`: `push,pull_request,schedule,workflow_dispatch`). None came back as boolean `true` |
| 1. `push.branches` is still `[main]` | ✅ | Pass | 8/8 |
| 1. `merge_group`, `schedule` and `workflow_dispatch` deep-equal `origin/main`'s | ✅ | Pass | 8/8 |
| 1. `plugin-tests` keeps its `paths:` on both triggers | ✅ | Pass | 3/3 on `push` and 3/3 on `pull_request`, deep-equal `origin/main`'s |
| 1. Whole parsed document equals `origin/main`'s once `pull_request.branches` is reset to `[main]` (proves no job body changed) | ✅ | Pass | 8/8. The workflow file set is also identical to `origin/main`'s (8 files) |
| 2. The `.github/` diff holds only trigger and comment lines | ✅ | Pass | 21 added and 9 removed lines. Filtering out comment lines and `branches: [main]` / `[main, production]` lines leaves nothing |
| 3. `non-deploying-change.sh` on a docs-only merge range gives SKIP | ✅ | Pass | Two independent ranges, both exit 0 |
| 3. `non-deploying-change.sh` on a code range gives BUILD | ✅ | Pass | Exit 1 |
| 3. `jest-gate-scope.sh` with one argument on a code base gives `skip=false` | ✅ | Pass | One argument only (C8) |
| 3. `jest-gate-scope.sh` gives `skip=true` on a docs-only range | ⚠️ | Not run | The script's head is always `HEAD`. Producing a docs-only `HEAD` would need a checkout or worktree, which the brief rules out. Its `skip=true` path is the shared script's SKIP plus a `scripts/` scan, and the shared SKIP path is covered above |
| 3. No executable CI line depends on a branch name | ✅ | Pass | No `base_ref`, `head_ref`, `ref_name`, `origin/` or `refs/heads` outside comments in workflows or `.github/ci`. The only `main` literals outside comments are the 16 `branches:` filter lines |
| 4. Workflows are LF only | ✅ | Pass | 0 CRLF in all 8 |
| 4. The two `.md` files are CRLF on every line | ✅ | Pass | `DEVELOPMENT_LIFECYCLE.md` 356/356, `github-ops/SKILL.md` 133/133. The blobs are LF on `origin/main`. Git normalises them because `core.autocrlf=true` and no eol attribute is set, so the diff is line-level, not whole-file |
| 4. Every file ends with a newline, with no lone CR | ✅ | Pass | All 10 files plus this workplan |
| 4. No file lost lines beyond the diff | ✅ | Pass | For every file, the line count equals `origin/main`'s count + added − removed (numstat). The workflows that were ASCII on `main` (`bos-llm-typecheck`, `build`, `plugin-tests`) are still ASCII |
| 5. Workflow-reading tests stay green | ✅ | Pass | `envConfigHardening.guard.test.ts` passes 162/162. It is the only test under `tests/`, `lib/`, `scripts/` or `app/` that reads `.github/workflows` (searched for `workflows`, `.github` and `.yml` literals). Also run: `check-claude-descriptions.mjs` exits 0, because `github-ops/SKILL.md` was edited; `issueReportArea.test.ts` passes 31/31 (it cites the lifecycle doc in a comment only) |
| 6. Public-repo scan of the diff | ✅ | Pass | 27 added lines, 0 hits for emails, absolute or home paths, Supabase refs, Vercel/GitHub/connector IDs, tokens, ClickUp URLs, `@` mentions and job/check names |
| 6. Public-repo scan of this workplan (to be committed, R-2) | ⚠️ | Partial | 0 hits for every pattern except check names. 3 lines name a CI check; see Bug 1 |
| 7. Failure path: the step 1 check catches a wrong edit | ✅ | Pass | In-memory mutations only, real files untouched. All 5 fail with exit 1: branches reset to `[main]` (8/8 FAIL), `runs-on` altered in a job (8/8 FAIL), `push` given `production` (8/8 FAIL), `plugin-tests` `pull_request.paths` deleted (1/1 FAIL), `on` re-keyed as boolean `true` (8/8 FAIL) |
| Build | ⬜ | Not run | Not needed: YAML and docs only (see Skipped) |
| Live: a PR into `production` shows every required check reporting | ⬜ | Owed | Part 2, Barak, after R2. Cannot run until the branch exists |

### Issues Found

#### Bugs (must fix before commit)
1. **The workplan names CI checks, and SA's R-2 commits it** — File: `docs/workplans/r3-ci-on-production-prs-workplan.md` — Severity: Low
   - Steps to reproduce: search the workplan for the job `name:` values in `.github/workflows/`.
   - Expected: the `github-ops` checklist ("Required checks read at the time of the job; none assumed, none listed in tracked text"), which Dev followed for the §5 sentence. The brief's step 6 lists "required check names" as forbidden.
   - Actual: line 116 (Dev note) and line 191 (SA C4) quote the Jest gate's verdict check name, and line 68 calls that gate "required". Line 177 (SA runtime ruling) quotes the build job's check name as the critical path.
   - Resolved 2026-12-06 (main session, before commit): the quoted names on lines 68, 116, 177 and 191 were reworded to "the Jest gate verdict check" / "the build job". Wording only.
   - Fix: replace the three quoted names with "the Jest gate verdict check" and "the build job". This is a wording change only. The names are not secret: `github-ops` §3 says they are in the public workflow files. The issue is that tracked text then carries a required-check list that can go stale. SA may instead rule this acceptable for a workplan. Either way, record the decision before RM commits.

#### Performance Issues (should fix)
None. Adding `production` to a branch filter adds no job, step or matrix leg to PRs into `main`.

#### Edge Cases (nice to fix)
1. **`PR #___` placeholder** in the `DEVELOPMENT_LIFECYCLE.md` R3 row. This is SA's condition R-1 for RM, repeated here so it is not lost: it must not reach `main`.
2. **The workplan is still untracked.** This is SA's condition R-2 for RM: 8 workflow comments, the `tests.yml` G3 comment and the R3 row all link to it.
3. **Observation only:** the new R3 row and the workplan name Barak and Offir as planned bypass actors on `production`, and the workplan records "strict up-to-date stays off" as the R2 recommendation. These are first names and a planned design, not logins, IDs or current setting state, and the same pattern already exists in the doc (§4, R4 row). Not a finding under `github-ops` §9. Noted so RM's commit check sees it was considered.

### Test Outputs / Logs

Scripts are in the session scratchpad and are not committed: `qa-step1.js` (steps 1 and 7), `qa-eol.js` (step 4) and `qa-scan.js` (step 6). All were run from the worktree root. Each reads files with `fs` and calls git only as `git show`, `git ls-tree` or `git diff`. Nothing is written to the repo.

```text
# Step 1: node qa-step1.js  -> exit 0
PASS admin-authz-guard.yml :: on keys=push,pull_request,merge_group,workflow_dispatch pr=["main","production"] push=["main"]
PASS bos-entitlements.yml / bos-llm-typecheck.yml / build.yml / claude-description-guard.yml / react-hooks-guard.yml / tests.yml :: (same)
PASS plugin-tests.yml :: on keys=push,pull_request,schedule,workflow_dispatch pr=["main","production"] push=["main"] paths(pr/push)=3/3
mode=real files=8 failed=0

# Step 7: in-memory mutations (all exit 1)
mutate-branches  failed=8  e.g. FAIL admin-authz-guard.yml :: pull_request.branches=["main"]
mutate-job       failed=8  e.g. FAIL ... :: whole doc (pull_request reset to [main]) differs from origin/main
mutate-push      failed=8  e.g. FAIL ... :: push.branches=["main","production"]; whole doc ... differs
mutate-paths     failed=1  FAIL plugin-tests.yml :: pull_request.paths not 3: undefined; paths differ from origin/main; ...
mutate-on-bool   failed=8  FAIL ... :: "on" parsed as boolean true; on is not a mapping; ...

# Step 2: git diff -U0 origin/main -- .github/ | (drop comment lines and branches: lines) -> empty; 30 changed lines total (+21/-9)

# Step 3 (worktree root; the older main merge commits stand in for the production tip; no ref created)
$ bash .github/ci/non-deploying-change.sh 0f585b30^1 0f585b30   -> SKIP (2 docs/ files), exit 0
$ bash .github/ci/non-deploying-change.sh 9642e5c8^1 9642e5c8   -> SKIP (2 docs/workplans files), exit 0
$ bash .github/ci/non-deploying-change.sh 8d5a7621 HEAD         -> BUILD: .env.example, exit 1
$ bash .github/ci/jest-gate-scope.sh 8d5a7621                   -> BUILD: .env.example / skip=false, exit 0

# Step 4: node qa-eol.js -> failed=0
8 workflows: crlf=0, endsNL=true, lines = main + added - removed (e.g. tests.yml 251 + 6 - 1 = 256)
docs/DEVELOPMENT_LIFECYCLE.md lines=356 crlf=356 (main 353, +5/-2)
.claude/skills/github-ops/SKILL.md lines=133 crlf=133 (main 133, +1/-1)

# Step 5
$ npm test -- lib/__tests__/envConfigHardening.guard.test.ts   -> Tests: 162 passed, 162 total
$ npm test -- lib/business-os/issue-reports/__tests__/issueReportArea.test.ts -> Tests: 31 passed, 31 total
$ node .github/ci/check-claude-descriptions.mjs   -> exit 0 (github-ops/SKILL.md description 939 chars)

# Step 6: node qa-scan.js
diff+: 27 lines scanned, 0 hits
workplan: 262 lines scanned, 3 hits (check names at lines 116, 177, 191; see Bug 1)
```

### Final Status
- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — Dev must address before commit (Bug 1, Low: three check-name mentions in this workplan, or an SA ruling that they may stay). No High or Medium bug is open. Every Part 1 criterion that can be tested without a `production` branch passes. **Verdict: PASS WITH NOTES.**

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/r3-ci-on-production-prs` (rebased onto `origin/main` 9807257d before the first push) |
| Commit | `ccbc9c9f` — `ci: run the checks on PRs into production too (R3)` (11 files, this workplan included per SA R-2) |
| Follow-up commit | `docs(workplans): record the R3 commit and PR` — fills `PR #742` in the DEVELOPMENT_LIFECYCLE R3 row (SA R-1) and this section |
| PR | #742, into `main`. Not on auto-merge, no reviewers requested: Barak reviews before any merge |
| Merge commit | `a570e63f`, 2026-12-06, through the merge queue |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Workplan for R3 Part 1 (trigger change). Part 2 (ruleset + test PR) is out of scope, owned by Barak after R2 |
| 2026-12-06 | SA workplan review | Approved with changes C1–C8. Rulings: SA-Q1 include `plugin-tests`; SA-Q2 `push` stays `[main]`, strict off recommended for R2; SA-Q3 accept, with a pull-request-only bypass required in R2; SA-Q4 in this PR. Runtime approved. Vercel docs-only release note filed separately |
| 2026-12-06 | C1–C8 applied, Part 1 implemented (Dev) | 8 workflow triggers plus comments, the `tests.yml` G3 comment, the DEVELOPMENT_LIFECYCLE R3 row, §5 sentence and Change History, and the `github-ops` rule 3 clause. Self-checks pass; see the Dev implementation notes under Task List |
| 2026-12-06 | QA report (QA) | PASS WITH NOTES: steps 1–7 pass statically (YAML triggers, diff, scope scripts, line endings, guard 162/162, failure path). One Low finding: three check-name mentions in this workplan. `production` live check owed (Part 2) |
| 2026-12-06 | Committed, PR opened (RM) | Commit `ccbc9c9f` on `fix/r3-ci-on-production-prs`, rebased onto `main`; PR #742 opened without auto-merge. R3 row placeholder filled with PR #742 (SA R-1) |
| 2026-12-07 | Merge recorded | Part 1 merged as `a570e63f` on 2026-12-06; status and merge-commit line updated. Part 2 still waits for R2 |

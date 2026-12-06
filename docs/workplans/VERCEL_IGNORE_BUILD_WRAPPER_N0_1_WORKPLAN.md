# Workplan: Vercel ignore-build wrapper (N0.1)

> **Last Updated**: 2026-12-06

**Developer:** Dev
**Branch:** `fix/vercel-ignore-build-wrapper`
**Design source:** SA-approved spec R-2 (new pattern, approved under CLAUDE.md rule 7; no separate workplan-review round)
**Status:** Code Complete

## Overview

Two Vercel projects will build from the same repo and share `vercel.json`. The staging project deploys `main` to its Production target and serves PR previews from its Preview target. The production project deploys only the `production` branch. Because `vercel.json`'s `ignoreCommand` overrides each project's dashboard Ignored Build Step, the projects can only be told apart by a repo-side discriminator: the project env var `DEPLOY_ONLY_BRANCH`, set on the production project only. This slice adds a wrapper script that reads it and otherwise delegates to the existing docs-only rule.

---

## Design (SA spec R-2)

`.github/ci/vercel-ignore-build.sh`, `set -uo pipefail`. Exit 0 = SKIP the build, anything else = BUILD (Vercel's convention).

1. Read `DEPLOY_ONLY_BRANCH`, `VERCEL_GIT_COMMIT_REF` and `VERCEL_ENV`, each defaulting to empty.
2. If `DEPLOY_ONLY_BRANCH` is non-empty: unless the ref equals it **and** `VERCEL_ENV` is `production`, print `SKIP: this project deploys only <branch> to production (ref '<ref>', env '<env>')` and exit 0. An empty ref skips.
3. Else, if `VERCEL_ENV` is `preview` and the ref is `production`: print `SKIP: the release branch is built only by the production project` and exit 0.
4. Otherwise `exec bash .github/ci/non-deploying-change.sh "$@"`. The arguments pass through unchanged, and `VERCEL_GIT_PREVIOUS_SHA` is inherited, so the delegate measures the same range as before.

There is no other early exit. Anything unexpected falls through to the delegate, which fails open to BUILD.

`DEPLOY_ONLY_BRANCH` is set on the production project only (non-Sensitive, all three targets) and **never on the staging project**. That a project variable is visible to the Ignored Build Step is unproven; the live check P-9 settles it.

---

## Files

| File | Action | Reason |
|------|--------|--------|
| `.github/ci/vercel-ignore-build.sh` | create | The wrapper. Under `.github/` so a change to it is never skippable. LF, mode 100755 (matches `non-deploying-change.sh`; covered by `*.sh text eol=lf`). |
| `vercel.json` | modify | `ignoreCommand` → `bash .github/ci/vercel-ignore-build.sh`. Nothing else changes. |
| `.claude/skills/vercel-ops/SKILL.md` | modify | §5: the `ignoreCommand` line now names the wrapper and its per-project rule; the CANCELED rule accepts a `SKIP:` line from either script. |
| `.claude/skills/vercel-ops/dashboard-settings.md` | modify | Notes that `ignoreCommand` (the wrapper) overrides the dashboard's Ignored Build Step, and that the per-project difference is the env var. |

Unchanged on purpose: `.github/ci/non-deploying-change.sh` and every file under `.github/workflows/`. The workflows keep calling the docs-only script directly, so required checks are untouched.

---

## Task List

- ✅ Read `non-deploying-change.sh` (range from `$1`/`$2`, else `VERCEL_GIT_PREVIOUS_SHA`, else `HEAD^`)
- ✅ Create the wrapper with the header comment R-2 asks for
- ✅ Point `vercel.json` `ignoreCommand` at the wrapper
- ✅ Update the two `vercel-ops` skill files
- ✅ Stage the script with mode 100755; confirm LF in index and worktree
- ✅ Run the R-2 matrix locally (below)
- ⬜ SA code review
- ⬜ QA re-run of the matrix
- ⬜ Live checks (below)

---

## Matrix (run 2026-12-06)

Runner: a scratch script outside the repo that takes the worktree path, runs each row with `env -i` (only `PATH`/`HOME` plus the variables under test) and translates exit 0 → SKIP, non-zero → BUILD. Real ranges from `main`:

- **code range:** one merged commit, parent to commit, touching app, lib and test files
- **docs range:** one merged commit, parent to commit, touching one file under `docs/workplans/`

The exact commits are pinned in the runner, which QA re-runs.

Every delegated row ran twice: once with BASE and HEAD as positional args through the wrapper (proves `"$@"` passthrough), once with BASE in `VERCEL_GIT_PREVIOUS_SHA` (how Vercel supplies it). Both modes gave the same result.

| Row | Setup | Expected | Result |
|---|---|---|---|
| a | only=production, ref main, env production | SKIP | ✅ SKIP |
| b | only=production, ref feature, env preview | SKIP | ✅ SKIP |
| c | only=production, ref production, env preview | SKIP | ✅ SKIP |
| d | only=production, ref production, env production, code range | BUILD | ✅ BUILD |
| e | as d, docs range | SKIP | ✅ SKIP |
| f | only unset, ref production, env preview | SKIP | ✅ SKIP |
| g | only unset, ref main, env production | BUILD on code, SKIP on docs | ✅ BUILD / SKIP |
| h | only unset, feature preview | BUILD on code, SKIP on docs | ✅ BUILD / SKIP |
| i | all variables unset, code range | BUILD | ✅ BUILD |
| j | only=production, empty ref (set empty, and unset) | SKIP | ✅ SKIP |

Extra edge rows, all as expected: `DEPLOY_ONLY_BRANCH` set but empty behaves as unset (BUILD on code); only unset with ref `production` on the Production target is delegated (BUILD on code); an unresolvable base still builds after the wrapper passes, with and without the variable.

---

## Live checks still owed

| # | Check | Done when |
|---|---|---|
| 1 | The wrapper PR's own staging preview | The staging project builds the PR's preview (it changes `vercel.json` and `.github/`, so it must BUILD). |
| 2 | The next docs-only PR on staging | Its staging preview is CANCELED with the delegate's `SKIP:` line in its build events. |
| 3 | P-9, after the production project exists | With `DEPLOY_ONLY_BRANCH` set there, a non-release push is CANCELED with the wrapper's `SKIP: this project deploys only ...` line. That proves the project variable reaches the Ignored Build Step. |

---

## SA code review

**Code Review by SA — 2026-12-06**
**Status:** ✅ Code Approved, with one nit to fix before QA

### Against spec R-2

| Check | Result |
|---|---|
| Logic steps 1–4 match R-2, including both `SKIP:` messages | ✅ Matches line by line. The only early exits are the two `exit 0` branches. |
| Every unexpected input reaches the delegate | ✅ The comparisons are exact and case-sensitive, so an unexpected `VERCEL_ENV` (e.g. `Preview`) or ref is not a skip and falls through to the delegate, which fails open. A set-but-empty `DEPLOY_ONLY_BRANCH` acts as unset, which is fail-open too. `set -u` cannot trip because every read has a `:-` default. SA spot-checked rows a, j, f, d, and a mixed-case env. |
| `"$@"` and `VERCEL_GIT_PREVIOUS_SHA` reach the delegate | ✅ `exec bash … "$@"` passes the arguments through unchanged, and `exec` keeps the environment, so the delegate's `${1:-${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}}` sees the same inputs as before. |
| `vercel.json` | ✅ Only `ignoreCommand` changed. |
| `non-deploying-change.sh` and `.github/workflows/` | ✅ Neither is in the diff. |
| Script file | ✅ Mode 100755 in the index, LF (no CR), under `.github/` so a change to it is never skippable. The header covers the exit codes, that the variable exists only on the production project (never on staging) and that P-9 has not yet proven it is visible to the ignore step. |
| Public repo | ✅ No project names, `*.vercel.app` hosts, IDs, refs, emails or personal paths in the diff or this workplan. The branch name `production` is allowed under R-2. The commit IDs were left out of the workplan, which is correct. |
| Workplan format | ✅ It has the header block, Overview, Files, Task List, matrix, live checks and Change History. |

### Rulings on the reported deviations

1. **`dashboard-settings.md` sentence added:** accepted. The file had no `ignoreCommand` line to update, and the new sentence carries the fact that matters: the repo setting overrides the dashboard, and the env var is what tells the projects apart.
2. **Commit IDs left out of the workplan:** accepted, and required in a public repo. They stay pinned in the QA runner, outside the repo.
3. **Extra edge rows:** accepted. They cover the fail-open cases that the R-2 rows did not.
4. **The stale `rewrites` key in `dashboard-settings.md`:** **in scope, fix it here.** `vercel.json`'s keys today are `ignoreCommand`, `git` and `crons`; it has no `rewrites`. That key list sits in the same sentence this slice edits, so leaving it would ship a false statement in a line that was just reviewed. It is a one-word deletion.

### Code Review Comments

1. `.claude/skills/vercel-ops/dashboard-settings.md:20`: remove `rewrites` from the key list, so it reads `crons`, `ignoreCommand` and `git.deploymentEnabled`. Priority: Low (required before QA).

### Optimisation Suggestions (non-blocking)

- `.claude/skills/vercel-ops/SKILL.md:79`: "**The script fails open**" now follows two scripts. Writing "The docs-only script fails open" would remove the ambiguity. Optional.
- Follow-up, not this slice: some comments still say the docs-only script is "shared with" Vercel's `ignoreCommand`. They are in the header of `non-deploying-change.sh` and in four workflow files. That is now true only indirectly, through the wrapper. R-2 keeps those files unchanged, so leave them until the next slice that touches them anyway.

### Code Approved for QA: Yes, once comment 1 is fixed (SA does not need to look again)

---

## QA report

**QA — 2026-12-06**
**Test mode:** full (proportionate: a shell script with no app code)
**Strategy used:** C (test script). Dev's matrix runner plus independent hand runs under `env -i` in Git Bash with `MSYS_NO_PATHCONV=1`. Ranges are two real commits on `main`, one code-only and one docs-only, pinned in the runner outside the repo.
**Focus:** the R-2 decision logic, the passthrough to the delegate, and file hygiene
**Skipped:** the live Vercel checks (still owed, see "Live checks still owed"). They cannot be run locally.
**Input source:** TL brief

### The runner can fail

QA made a throwaway copy of the runner outside the repo with row f's expectation flipped to BUILD. The copy printed `f FAIL exp=BUILD got=SKIP` and `1 ROW(S) FAILED`, and exited 1. A wrong expectation is caught.

### Test Coverage

| Row | Setup | Expected | Runner | Hand run |
|---|---|---|---|---|
| a | only=production, ref main, env production | SKIP | ✅ SKIP (wrapper message) | — |
| b | only=production, ref feature, env preview | SKIP | ✅ SKIP | — |
| c | only=production, ref production, env preview | SKIP | ✅ SKIP | — |
| d | only=production, ref production, env production, code range | BUILD | ✅ BUILD (args and env modes) | ✅ BUILD, rc 1, the delegate named a code file |
| e | as d, docs-only range | SKIP | ✅ SKIP (args and env modes) | — |
| f | only unset, ref production, env preview | SKIP | ✅ SKIP | ✅ SKIP, rc 0, "release branch is built only by the production project" |
| g | only unset, ref main, env production | BUILD on code, SKIP on docs | ✅ both, in both modes | — |
| h | only unset, feature preview | BUILD on code, SKIP on docs | ✅ both, in both modes | — |
| i | all variables unset, code range | BUILD | ✅ BUILD (both modes) | — |
| j | only=production, empty ref | SKIP | ✅ SKIP (empty and unset ref) | ✅ SKIP, rc 0, even with a code range given |
| x1–x4 | set-but-empty variable; release branch on Production without the variable; unresolvable base, with and without the variable | BUILD | ✅ BUILD (fail-open) | — |

Runner result: all 26 runs PASS, exit 0. "Both modes" means the range was passed as arguments and, separately, as `VERCEL_GIT_PREVIOUS_SHA`.

### File checks

| Check | Result |
|---|---|
| `git ls-files -s --eol .github/ci/` | ✅ `vercel-ignore-build.sh` is 100755, `i/lf w/lf`, `attr/text eol=lf`. No CR bytes in the working file. |
| No `.github/workflows/` file in `git diff HEAD --stat` | ✅ The diff is the new script, `vercel.json` (the `ignoreCommand` line only) and two skill docs. |
| `non-deploying-change.sh` unchanged | ✅ `git diff HEAD --quiet` on it is clean. |

### Issues Found

#### Bugs (must fix before commit)
None in the script.

#### Edge Cases (nice to fix)
1. **SA comment 1 is not applied yet.** `.claude/skills/vercel-ops/dashboard-settings.md` line 20 still lists `rewrites` among `vercel.json`'s keys. SA marked it Low but required. It is a doc change outside the script, and QA did not touch it. Dev should delete the word before commit.

### Final Status
- [x] All acceptance criteria pass for the script — ready for commit once SA comment 1 is applied
- [ ] Issues found — Dev must address before commit

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Wrapper implemented and the R-2 matrix run locally; awaiting SA code review. |

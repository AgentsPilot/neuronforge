# Workplan: R11.1 — Release-notes config and PR labels

> **Last Updated**: 2026-12-08

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R11**, slice **R11.1** (SA's split C-6 in the requirement). It adds `.github/release.yml`, which groups GitHub's generated release notes by PR label into Security, Features, Fixes, Internal and Other changes, and leaves out PRs labelled `release`. It also plans the five new PR labels (`feature`, `security`, `internal`, `release`, `hotfix`; `bug` already exists and is reused), writes them into the §8.3 label table as one scheme (C-7), and plans the read-only notes dry run (AC-1) and the label check (AC-2). It adds a Jest guard that keeps `release.yml` and the §8.3 table in step, one `--label` line in the RM agent file so every PR RM opens carries its group label (SA ruling RV-6), and folds SA's C-1 to C-12 into the requirement body (RV-7). It does **not** touch app code or the release procedure. Those are R11.2 to R11.4.

**Developer:** Dev
**Requirement:** [R11_RELEASE_PROCEDURE_REQUIREMENT.md](/docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md) (R11-FR1 to R11-FR3, AC-1, AC-2; SA review C-2, C-3, C-6, C-7, C-8; rulings SA-1, SA-2, SA-3)
**Previous slice:** none (first R11 slice). Builds on R10 SM-2 (PR #757, merged)
**Branch:** `feature/r11-1-release-notes-config`, cut by RM from `origin/main` after #757 merged (7d44b595); its base is ec964c96 (#758's merge, which followed)
**Date:** 2026-12-07
**Status:** ✅ Complete. PR #762 merged to `main` 2026-12-08 (merge commit 9fcc15f8). W-1 to W-4 done and read back; D-1 and D-2 passed; AC-1 and AC-2 ticked

## Contents

- [Approved scope](#approved-scope)
- [Out of scope, by slice](#out-of-scope-by-slice)
- [Analysis Summary](#analysis-summary)
- [Implementation Approach](#implementation-approach)
- [The release.yml file](#the-releaseyml-file)
- [The labels](#the-labels)
- [GitHub writes for Barak: commands, read-back, rollback](#github-writes-for-barak-commands-read-back-rollback)
- [Notes dry run (AC-1)](#notes-dry-run-ac-1)
- [Documentation changes](#documentation-changes)
- [Files to Create / Modify](#files-to-create--modify)
- [Tests to Add or Change](#tests-to-add-or-change)
- [Task List](#task-list)
- [Points for SA to rule](#points-for-sa-to-rule)
- [SA Review Notes](#sa-review-notes)
- [Dev Implementation](#dev-implementation)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## Approved scope

From the requirement's SA review, C-6: **"R11.1: `release.yml`, the five new labels, §8.3 updated (C-7), the AC-1 dry run and AC-2."** Barak answered B-1 on 2026-12-07: "Yes, four slices" (R11.1 to R11.4), and B-5: "Yes, publish" (Releases are published while the repo is public).

What that means here:

1. **`.github/release.yml`** with the R11-FR1 groups in this order: Security, Features, Fixes, Internal, then a `*` catch-all *Other changes*. Excluded: label `release` only (R11-FR2, SA-1). `hotfix` is **not** excluded (SA-1), and there is no author exclusion (SA-1).
2. **Five new labels** `feature`, `security`, `internal`, `release`, `hotfix`, each with a one-line description (R11-FR3). `bug` exists live and is reused, never duplicated or edited (AC-2, C-7). Creating them is a reversible GitHub write: Barak approves the list in chat, and RM applies it with that approval quoted in its brief, then verifies it with `gh label list` (C-8). Dev and SA never run these writes.
3. **§8.3 of DEVELOPMENT_LIFECYCLE.md** holds the one label scheme (C-7): the Type row gains `feature`, `security` and `internal` as PR types, and a new Release row holds `release` and `hotfix`. `enhancement` and `documentation` are not mapped by `release.yml`; pruning them is R5's.
4. **AC-1:** a generate-notes dry run that shows the groups, shows no `release`-labelled PR, and creates no tag and no Release.
5. **AC-2:** the six labels exist with descriptions; `bug` is not duplicated.
6. Bookkeeping the brief asks for: the R11 row in §13, Change History rows in the lifecycle doc and the requirement, the requirement's §0 status, and a Jest guard if one fits (it does; see [Tests](#tests-to-add-or-change)).

---

## Out of scope, by slice

Nothing below is dropped. Each item is in a later slice that SA named in C-6.

| Item | Slice |
|---|---|
| The release runbook `docs/runbooks/RELEASE_RUNBOOK.md` for §5 steps 1, 4 and 8 (R11-FR5 to R11-FR20, R11-FR22, R11-FR24 to R11-FR26), AC-3 to AC-7 | R11.2 |
| **How a PR gets its label** (R11-FR4): the step-4 backfill of unlabelled PRs in a release range. (RM labelling every PR it opens moved into R11.1 by SA ruling RV-6 / SA-W4: one line in the RM file) | R11.2 (runbook) |
| **Stripping logins and the *New Contributors* section from generated notes (C-2)**, the no-`@` check on the PR body and Release (AC-6) | R11.2. R11.1's own dry run never prints a note line (see [dry run](#notes-dry-run-ac-1)), so it needs no stripping |
| The previous-tag rule and CalVer tag regex (C-3), rollback (C-4), API-only branch and tag writes (C-5), the baseline tag and Release (C-9), CalVer details (C-10), the `production` ruleset gate (C-11), flags and Production settings (C-12) | R11.2 |
| `.claude/agents/release-manager.md` (replace "R11 adds the full release procedure here"; R11.1 only adds `--label` to the `gh pr create` line), the §5 runbook pointer, §5 step 8's B-3 wording, the one-line pointer in `team-leader.md` | R11.2 |
| The hotfix path and the `merge-back/<slug>` branch (C-1), the §6.1 wording, AC-8 | R11.3 |
| Moving released issues to *Released*, the "Released in" comment, the customer-issue list (R11-FR21, AC-9, AC-10, SA-9) | R11.4 (waits on R1 and R5) |
| Rulesets on `release/*` and CalVer tags (SA-6), the `production` ruleset (R2, C-11) | R2 follow-up; DO plans, Barak executes |
| Issue forms, the issue labels of §8.3, the Project board, pruning `enhancement` and `documentation` | R5 |
| An automatic PR labeller | Requirement §1 future roadmap |

---

## Analysis Summary

Read on 2026-12-07, read-only.

| Fact | Source | Effect on R11.1 |
|---|---|---|
| No `.github/release.yml` or `.github/release.yaml` exists | `git ls-files .github`; contents API returns 404 | New file |
| Live labels are GitHub's nine defaults only: `bug` (`d73a4a`, "Something isn't working"), `documentation`, `duplicate`, `enhancement`, `good first issue`, `help wanted`, `invalid`, `question`, `wontfix` | `gh label list --limit 200 --json name,color,description` | None of the five new names collide. `bug` is reused as it is |
| One tag exists, `v6-merge-2026-04-06`. No Release exists | tags and releases API | The dry run has only that tag to name as `previous_tag_name` (see [dry run](#notes-dry-run-ac-1)) |
| The repo is public | `gh repo view --json visibility` | The file, the labels and the dry-run output follow the public-repo rules: no IDs, no logins, no origins |
| `production` is 49 commits behind `main`; `main` contains #757 | compare API | The branch can be cut now |
| `.github/release.yml` is not on the docs-only skip list | `.github/ci/non-deploying-change.sh` (only `docs/**`, root `*.md`, `scripts/**`, `.claude/**` skip) | The R11.1 PR runs the full CI set and a Staging build. Correct: it carries a Jest suite. Nothing new is added to the critical path |
| `.gitattributes` pins LF for `.github/workflows/*.yml` and `*.sh`, not for `.github/release.yml` | `.gitattributes` | The file is written LF. YAML parsers accept either ending, so no `.gitattributes` change is planned |
| `docs/DEVELOPMENT_LIFECYCLE.md` is CRLF; the requirement doc is LF | `file` | Lifecycle edits keep CRLF (see [Implementation Approach](#implementation-approach)) |
| `js-yaml` is in `node_modules` only as a transitive dependency; no repo source imports a YAML parser | `package.json`, grep | The Jest guard does not parse `release.yml`: it checks the file's lines against an exact expected list, with no new dependency (RV-4) |
| Workflows and `.github/ci/**` are code: Dev writes them through a PR, SA reviews | github-ops §10 | `release.yml` goes the same way |
| Generated notes write each line as `* <title> by @<login> in <PR URL>` and add a *New Contributors* section | SA review C-2 | The dry run selects headings, counts and true/false only, never a note line |

**Which ref GitHub reads `release.yml` from** is not certain. The REST reference says that without `configuration_file_path` the file at `.github/release.yml` (or `.yaml`) "in the repository" is used, and that without it the default configuration applies. It does not say which ref. The generated body starts with an HTML comment of the form `<!-- Release notes generated using configuration in .github/release.yml at <ref> -->`, which names the ref used. The dry run prints that comment (it carries no login), so the question is answered by evidence. For the release flow itself, either answer works: after R11.1 merges, the file is on `main`, and every release SHA and `production` merge commit after that contains it (RV-2).

---

## Implementation Approach

1. **The config file** is written exactly as in [The release.yml file](#the-releaseyml-file), LF, with a short header comment that points to §5.2 and §8.3. That comment is the doc pointer for anyone who opens the file. No README change is needed: `docs/README.md` indexes no lifecycle or release material, and the lifecycle doc already names the file.
2. **Label writes are not Dev's.** Dev puts the exact commands, the read-back and the rollback in this workplan. The TL shows Barak the label list. After Barak approves in chat, RM runs the commands with the approval quoted in its brief (C-8). Timing (SA-W1): **before the R11.1 PR is opened**, so RM can label that PR `internal`, and both dry runs find labelled PRs in range.
3. **Lifecycle doc edits keep CRLF.** The doc is edited with a small node script per change: read the file as UTF-8, confirm the exact old text occurs once (with `\r\n` line endings), replace it, write the result to a temp file in the same folder, confirm the temp file's size is not zero and that it still contains no lone `\n`, then rename it over the original. Never open the target for writing directly, because that empties it before the write can fail. After the edits, `file docs/DEVELOPMENT_LIFECYCLE.md` must still say "with CRLF line terminators", and `git diff --stat` must show only the planned lines.
4. **The requirement doc is LF** and is edited with the Edit tool only, never rewritten. Per RV-7 / SA-W6, Dev folds C-1 to C-12 into its body (§0 and §7 become R11.1 to R11.4, and each C-n goes into the FR it amends). Every requirement edit is in that one file, so RM can stage it as its own commit.
5. **The Jest guard** splits every file it reads on `/\r?\n/`. On Windows the lifecycle doc is CRLF, and a scan for a literal `\n` alone breaks there.
6. **No network** anywhere in the test. Every GitHub read and the dry run are run by hand (Dev before code-complete where the brief allows, QA and RM as listed), never from Jest.

---

## The release.yml file

**File:** `.github/release.yml` (new, LF)

```yaml
# Groups GitHub's generated release notes by PR label.
# The release flow and the label scheme: docs/DEVELOPMENT_LIFECYCLE.md §5.2 and §8.3.
#
# GitHub puts a PR in the FIRST category whose labels it matches, so Security
# comes first: a security fix that also carries `bug` is listed under Security.
# The `*` category catches every PR with none of the labels above; a PR is
# never dropped from the notes for want of a label.
#
# `release` marks release PRs and merge-back PRs, which would otherwise list
# themselves in the notes. `hotfix` is NOT excluded: a hotfix Release lists
# its own fix.
#
# tests/release-notes-config.guard.test.ts pins every non-comment line of this
# file and checks it against §5.2 and §8.3. Change all three together.
changelog:
  exclude:
    labels:
      - release
  categories:
    - title: Security
      labels:
        - security
    - title: Features
      labels:
        - feature
    - title: Fixes
      labels:
        - bug
    - title: Internal
      labels:
        - internal
    - title: Other changes
      labels:
        - "*"
```

Per SA-1: no `exclude.authors`, no mapping of `enhancement` or `documentation`, no `hotfix` category (a hotfix PR also carries `bug` or `security`, R11-FR23, so it lands in that group).

---

## The labels

| Name | Colour | Description | Action |
|---|---|---|---|
| `feature` | `0e8a16` | PR: a new capability. Release notes group: Features | create |
| `security` | `b60205` | PR: closes a security hole. Release notes group: Security, listed first | create |
| `internal` | `c5def5` | PR: docs, tests, CI, refactoring or tooling. Release notes group: Internal | create |
| `release` | `5319e7` | Release PR or merge-back PR. Left out of the release notes | create |
| `hotfix` | `d93f0b` | PR that fixes production outside a release. Also carries bug or security | create |
| `bug` | `d73a4a` | Something isn't working | **exists; unchanged** |

Every description is under GitHub's 100-character limit and holds no `§`, quote or apostrophe, so the commands quote safely in Git Bash and on Linux. The colours are distinct from each other and from the nine defaults. They are a proposal; Barak may change any of them when he approves, and the read-back below is edited to match before it runs.

---

## GitHub writes for Barak: commands, read-back, rollback

**The complete list** (SA's [GitHub writes Barak must approve](#github-writes-barak-must-approve-one-chat-message-before-the-r111-pr-opens-rm-runs-them-with-the-approval-quoted)). Barak approves all four in **one chat message, before the R11.1 PR opens**. RM runs them with that approval quoted in its brief (C-8). Dev, SA and QA never run them. Nothing else is written: **no tag, no Release, no ref, no ruleset or setting**.

| # | Write | When | Count | Reversible by |
|---|---|---|---|---|
| W-1 | Create labels `feature`, `security`, `internal`, `release`, `hotfix` | Before the PR opens | 5 | `gh label delete` (TL's instruction only) |
| W-2 | Add labels to merged PRs: #736 `security` + `bug`; #744 `feature`; #731 `bug`; #742 `internal` (these four stay); #739 `release` (temporary) | Right after W-1, before the PR opens | 5 calls, 6 labels | Remove the label |
| W-3 | Open the R11.1 PR with the label `internal` | RM's normal PR step | 1 label | Remove the label |
| W-4 | Remove `release` from #739 | After the post-merge dry run | 1 | Add it back |

Every command runs in Git Bash from the repo checkout, so `gh` fills `{owner}/{repo}` (github-ops §1). Each write group is followed by a read-back that **fails** (non-zero exit and a `MISMATCH` line) when the write did not land as planned. If a write or a read-back fails, RM stops and reports which one; it does not retry with `--force` and does not repair by hand. Eleven writes in four short groups, no tight loop: github-ops §7 pacing is not an issue, but RM still reports the account's PR count for the day as usual.

The label writes on PRs use the REST issues-labels endpoint rather than `gh pr edit`: a PR is an issue for labels, the endpoint is additive (it never removes a label the PR already has), and it returns label objects only, no actor field. Its output is silenced anyway.

### W-1 — Create the five labels

`gh label create` without `--force` fails if the label exists, so it can never overwrite `bug` or a label someone made in the meantime.

**Commands:**

```bash
set -euo pipefail
gh label create feature  --color 0e8a16 --description "PR: a new capability. Release notes group: Features"
gh label create security --color b60205 --description "PR: closes a security hole. Release notes group: Security, listed first"
gh label create internal --color c5def5 --description "PR: docs, tests, CI, refactoring or tooling. Release notes group: Internal"
gh label create release  --color 5319e7 --description "Release PR or merge-back PR. Left out of the release notes"
gh label create hotfix   --color d93f0b --description "PR that fixes production outside a release. Also carries bug or security"
```

If any command fails, stop and report which one. Do not retry with `--force`.

**Read-back (AC-2). It fails on a missing label, a wrong colour, a wrong description, an edited `bug`, or a stray duplicate:**

```bash
set -euo pipefail
expected="$(cat <<'EOF'
bug	d73a4a	Something isn't working
feature	0e8a16	PR: a new capability. Release notes group: Features
hotfix	d93f0b	PR that fixes production outside a release. Also carries bug or security
internal	c5def5	PR: docs, tests, CI, refactoring or tooling. Release notes group: Internal
release	5319e7	Release PR or merge-back PR. Left out of the release notes
security	b60205	PR: closes a security hole. Release notes group: Security, listed first
EOF
)"
actual="$(gh label list --limit 200 --json name,color,description \
  --jq '.[] | select(.name | ascii_downcase | IN("bug","feature","security","internal","release","hotfix")) | [.name, (.color | ascii_downcase), .description] | @tsv' \
  | LC_ALL=C sort)"
if diff <(printf '%s\n' "$expected" | LC_ALL=C sort) <(printf '%s\n' "$actual"); then
  echo "LABELS OK: 6 of 6 match"
else
  echo "LABELS MISMATCH (diff above)"; exit 1
fi
total="$(gh label list --limit 200 --json name --jq 'length')"
if [ "$total" = "14" ]; then echo "TOTAL OK: 14 (9 defaults + 5 new)"; else
  echo "TOTAL MISMATCH: $total, expected 14"
  echo "Names outside the expected 14: $(gh label list --limit 200 --json name --jq '[.[].name | select(IN("bug","documentation","duplicate","enhancement","good first issue","help wanted","invalid","question","wontfix","feature","security","internal","release","hotfix") | not)] | join(", ")')"
  exit 1
fi
```

The heredoc uses real tab characters between fields. The `select` lowercases the name, so a `Bug` or `RELEASE` made by hand would appear as an extra line and fail the diff. The total of 14 assumes nobody adds a label between this read and the last one in [Analysis Summary](#analysis-summary); if it differs, RM reports the number and the TL decides, rather than RM deleting anything. The output prints label names, colours and descriptions only, no actor field (github-ops §1).

**Rollback** (only on the TL's instruction, for example if Barak rejects the scheme after the writes):

```bash
for l in feature security internal release hotfix; do gh label delete "$l" --yes; done
gh label list --limit 200 --json name --jq '[.[] | select(.name | IN("feature","security","internal","release","hotfix"))] | length'   # must print 0
```

`bug` is never deleted. Deleting a label also removes it from every PR and issue that carries it, so a rollback after PRs were labelled loses those labels too. That is acceptable before R11.2, because nothing reads them yet.

### W-2 — Label the five sample PRs

Runs only after W-1's read-back printed `LABELS OK` and `TOTAL OK`. That order matters: the add-labels endpoint **creates** a label it does not find, with a default colour, so a typo or a missing W-1 would make a stray label instead of failing. The total in the read-back below catches that case.

**Pre-check (read-only). It fails if a number is not the merged PR the plan means, or already carries a label:**

```bash
set -euo pipefail
while IFS='|' read -r n prefix; do
  state="$(gh pr view "$n" --json state --jq .state)"
  title="$(gh pr view "$n" --json title --jq .title)"
  count="$(gh api "repos/{owner}/{repo}/issues/$n/labels" --jq 'length')"
  if [ "$state" = MERGED ] && [ "$count" = 0 ] && [[ "$title" == "$prefix"* ]]; then
    echo "#$n OK: merged, no labels, title starts as planned"
  else
    echo "PRECHECK MISMATCH on #$n: state=$state labels=$count"; exit 1
  fi
done <<'EOF'
736|fix(api): session identity on four routes
744|feat(api): /api/health readiness probe
731|fix(business-os): paper that hid its own text
742|ci: run the checks on PRs into production too
739|docs(prod-2): record the baseline sitting
EOF
```

**Commands (five calls):**

```bash
set -euo pipefail
gh api --method POST 'repos/{owner}/{repo}/issues/736/labels' -f 'labels[]=security' -f 'labels[]=bug' --silent
gh api --method POST 'repos/{owner}/{repo}/issues/744/labels' -f 'labels[]=feature' --silent
gh api --method POST 'repos/{owner}/{repo}/issues/731/labels' -f 'labels[]=bug' --silent
gh api --method POST 'repos/{owner}/{repo}/issues/742/labels' -f 'labels[]=internal' --silent
gh api --method POST 'repos/{owner}/{repo}/issues/739/labels' -f 'labels[]=release' --silent
```

**Read-back. It fails on a missing, extra or wrong label on any of the five, or on a label created by accident:**

```bash
set -euo pipefail
expected="$(printf '%s\n' $'731\tbug' $'736\tbug,security' $'739\trelease' $'742\tinternal' $'744\tfeature')"
actual="$(for n in 731 736 739 742 744; do
  printf '%s\t%s\n' "$n" "$(gh api "repos/{owner}/{repo}/issues/$n/labels" --jq '[.[].name] | sort | join(",")')"
done)"
if [ "$expected" = "$actual" ]; then echo "PR LABELS OK: 5 of 5"; else
  diff <(printf '%s\n' "$expected") <(printf '%s\n' "$actual") || true; echo "PR LABELS MISMATCH"; exit 1; fi
total="$(gh label list --limit 200 --json name --jq 'length')"
if [ "$total" = "14" ]; then echo "TOTAL OK: 14"; else
  echo "TOTAL MISMATCH: $total, expected 14"
  echo "Names outside the expected 14: $(gh label list --limit 200 --json name --jq '[.[].name | select(IN("bug","documentation","duplicate","enhancement","good first issue","help wanted","invalid","question","wontfix","feature","security","internal","release","hotfix") | not)] | join(", ")')"
  exit 1
fi
```

**Rollback** (TL's instruction only): one `DELETE` per label added, then the read-back's loop must print an empty label list for all five.

```bash
gh api --method DELETE 'repos/{owner}/{repo}/issues/736/labels/security' --silent
gh api --method DELETE 'repos/{owner}/{repo}/issues/736/labels/bug' --silent
gh api --method DELETE 'repos/{owner}/{repo}/issues/744/labels/feature' --silent
gh api --method DELETE 'repos/{owner}/{repo}/issues/731/labels/bug' --silent
gh api --method DELETE 'repos/{owner}/{repo}/issues/742/labels/internal' --silent
gh api --method DELETE 'repos/{owner}/{repo}/issues/739/labels/release' --silent
```

Each of these writes leaves a public "added/removed this label" event on the PR's timeline. That is accepted (SA, RV-3): the four kept labels are accurate, and the PRs sit before the C-9 baseline, so no real release lists them.

### W-3 — Open the R11.1 PR with `internal`

RM's normal `gh pr create` (release-manager.md), with `--label internal`. It needs W-1 first: `--label` with a label that does not exist fails.

**Read-back:** `gh pr view <pr> --json labels --jq '[.labels[].name] | sort | join(",")'` must print exactly `internal`; anything else, RM reports it.

**Rollback:** `gh api --method DELETE 'repos/{owner}/{repo}/issues/<pr>/labels/internal' --silent`, then the read-back prints an empty line.

### W-4 — Remove the temporary `release` label from #739

After the post-merge dry run, **whatever its result** (a pass, a failure or fallback (b)), unless the TL asks for the run to be repeated first. Leaving it would be harmless to the notes (#739 is before the baseline) but would misdescribe the PR.

```bash
set -euo pipefail
gh api --method DELETE 'repos/{owner}/{repo}/issues/739/labels/release' --silent
got="$(gh api 'repos/{owner}/{repo}/issues/739/labels' --jq '[.[].name] | join(",")')"
[ -z "$got" ] && echo "739 OK: no labels" || { echo "739 MISMATCH: [$got]"; exit 1; }
```

**Rollback** (only to repeat the dry run): `gh api --method POST 'repos/{owner}/{repo}/issues/739/labels' -f 'labels[]=release' --silent`, then W-2's read-back line for 739 prints `release`.

---

## Notes dry run (AC-1)

**What the endpoint does.** `POST /repos/{owner}/{repo}/releases/generate-notes` returns a generated `name` and `body`. The REST reference says the notes "are not saved anywhere" and are meant to be used when a Release is then created. `tag_name` may be an existing tag or a new name; `target_commitish` is required when `tag_name` is not an existing tag and is ignored when it is; `previous_tag_name` sets the start of the range and must name an existing tag (it does not accept a SHA). So a call with a new, non-CalVer `tag_name`, a full SHA as `target_commitish` and an existing `previous_tag_name` creates no tag, no Release and no ref (SA-3). It is a POST, so the token needs write access to contents even though nothing is written. Barak's `gh` session has it.

**The range problem.** The only existing tag is `v6-merge-2026-04-06`, so the dry run's range runs from April to the target: hundreds of PRs. That is fine for a check that prints only headings and counts. The grouping, though, can only show groups that some PR in the range carries, and today no merged PR has any of the new labels. So AC-1 needs a few already-merged PRs labelled. The plan picks PRs that are already on `production` (checked with `compare/<merge SHA>...production` = `ahead`, read 2026-12-07), so they sit before the C-9 baseline tag and never appear in a real release's notes:

| PR | Title prefix | Label | Why this one |
|---|---|---|---|
| #736 | `fix(api): session identity on four routes` | `security` + `bug` | A security fix already on `production`, so the label discloses nothing new (B-5). It also carries `bug` (SA-W2), which is exactly the R11-FR1 case: it must still be listed under Security |
| #744 | `feat(api): /api/health readiness probe` | `feature` | `feat:` |
| #731 | `fix(business-os): paper that hid its own text…` | `bug` | A plain UI fix with no security angle |
| #742 | `ci: run the checks on PRs into production too` | `internal` | `ci:` |
| #739 | `docs(prod-2): record the baseline sitting` | `release`, **temporary** | Proves the exclusion; removed after the run |

These are the W-2 writes in [GitHub writes for Barak](#github-writes-for-barak-commands-read-back-rollback), approved in the same chat message as the labels and run by RM before the PR opens (C-8, SA-W1). SA confirmed these five (RV-3).

There are **two runs**, both by QA, both read-only, both with W-1 and W-2 in place:

| Run | When | Target | Purpose |
|---|---|---|---|
| **D-1, pre-merge (mandatory, SA-W1)** | After RM has pushed the branch and opened the R11.1 PR, before the merge | The R11.1 branch head | RV-2: the only run that can tell whether GitHub reads `release.yml` at the target or on the default branch (`main` has no `release.yml` yet) |
| **D-2, post-merge** | After the R11.1 merge | `main`'s head | AC-1 |

### The dry-run command

The same for both runs; only `target` differs. QA saves the filter once, then runs it. It prints **only** the config comment, each heading with its line count, the heading(s) holding #736, true/false for #739, and true/false for the `**Full Changelog**` line. **Never a note line** (they carry logins, C-2). Lines under *New Contributors* are counted, never printed, and are ignored when looking for #736 and #739.

A PR is found on a note line in **either form** GitHub may write (QA note 2): the URL form `…/pull/739` or the short form `#739`, each as a whole number (`/pull/7390`, `#17390` and `#7391` do not match). So `#739 listed: false` cannot pass just because the line format differed. A title that mentions `#739` would read `true`, which fails the check rather than hiding a listing.

The generate-notes call runs **without** `set -e` stopping the script: its exit code is kept, the two "nothing was created" reads always run, and only then does the script fail if the call failed (QA note 3).

```bash
set -uo pipefail
cat > /tmp/r11-dryrun.jq <<'EOF'
.body | split("\n") | map(rtrimstr("\r")) as $lines
| ($lines | map(select(startswith("<!--"))) | .[]),
  ($lines | reduce .[] as $l ({h: null, order: [], n: {}, at: {}};
      if ($l | startswith("## ") or startswith("### ")) then .h = $l | .order += [$l] | .n[$l] = 0
      elif ($l | startswith("* ")) and .h != null then
        .n[.h] += 1
        | if .h == "## New Contributors" then . else
            reduce ("736", "739") as $pr (.;
              if ($l | test("(/pull/|#)" + $pr + "([^0-9]|$)")) then .at[$pr] += [.h] else . end)
          end
      else . end)
    | (.order[] as $h | "\($h)\t\(.n[$h])"),
      "headings holding #736: \(.at["736"] // ["none"] | join(", "))",
      "release-labelled #739 listed: \((.at["739"] // []) | length > 0)"),
  "Full Changelog line present: \($lines | map(startswith("**Full Changelog**")) | any)"
EOF

# D-1: target = the R11.1 branch head.   D-2: replace heads/feature/r11-1-release-notes-config with heads/main.
target="$(gh api 'repos/{owner}/{repo}/git/ref/heads/feature/r11-1-release-notes-config' --jq .object.sha)" \
  || { echo "TARGET NOT READ"; exit 1; }
echo "target ${target:0:7}"

gh api --method POST 'repos/{owner}/{repo}/releases/generate-notes' \
  -f tag_name='r11-1-dry-run-not-a-tag' \
  -f target_commitish="$target" \
  -f previous_tag_name='v6-merge-2026-04-06' \
  --jq "$(cat /tmp/r11-dryrun.jq)"
notes_rc=$?

# Prove nothing was created. These run whatever the call above returned.
echo "releases: $(gh api 'repos/{owner}/{repo}/releases' --jq 'length')"                         # must print 0
echo "r11-1 tags: $(gh api 'repos/{owner}/{repo}/git/matching-refs/tags/r11-1' --jq 'length')"   # must print 0

[ "$notes_rc" -eq 0 ] || { echo "GENERATE-NOTES FAILED (exit $notes_rc): fallback (b)"; exit 1; }
```

The filter was checked by Dev against four fixture bodies, run through `gh api rate_limit --jq` because no standalone `jq` is installed: (1) grouped CRLF, URL form, #739 only under *New Contributors*, a `/pull/7360` decoy; (2) ungrouped LF, no `**Full Changelog**`; (3) grouped, short `#n` form, #739 listed, `#17390` and `#7391` decoys; (4) short form, #739 absent, decoy only. Each printed the expected lines (#739 `false`, `true`, `true`, `false`; #736 under `### Security` in the grouped ones). The generate-notes call itself was **not** run by Dev: it is a POST, and the brief allows Dev read-only `gh` only.

### Reading D-1 (pre-merge): record RV-2, never a blocker

| What D-1 prints | RV-2 result | Then |
|---|---|---|
| A config comment naming `.github/release.yml` at the target (the branch name or its SHA), and the `### Security` … `### Other changes` headings | **GitHub reads `release.yml` at the target ref** | Also apply D-2's pass checks now as a preview. Per SA-W7, add to R11.3's out-of-scope row: "a hotfix before the first release is cut from a `production` with no `release.yml`, so its notes come out ungrouped" |
| No config comment naming the target (none, or one naming `main`), and no `###` group headings (only `## What's Changed`) | **GitHub reads the default branch** | Every case works once R11.1 is on `main`; no R11.3 note is needed |
| An error, or `Full Changelog line present: false` | **Not read**: the range is too large or was cut short | Fallback (b) below; RV-2 stays open and is read from the first R11.2 run |

QA records the printed lines (they hold no login or ID) and the RV-2 result in the QA report; Dev (or QA) adds one Change History row to the requirement with the result (SA-W7). D-1 does not block the PR in any of the three cases.

### Reading D-2 (post-merge): AC-1

**Pass when all hold:**

1. The config comment names `.github/release.yml`.
2. The headings include `### Security`, `### Features`, `### Fixes`, `### Internal` and `### Other changes`, **in that order**, each with a count of at least 1 (the four sample groups hold at least their sample PR; Internal also holds the R11.1 PR).
3. `headings holding #736: ### Security` (exactly that: Security-first proven on a PR that also carries `bug`, SA-W2).
4. `release-labelled #739 listed: false`. Read it with check 3: #736 found under `### Security` proves the filter recognised the note-line format, so #739's `false` is a real absence.
5. `Full Changelog line present: true` (GitHub writes it last, so `true` means the body was not cut short, SA-W3).
6. Both "created" reads print `0`.

The *New Contributors* heading may appear with a count; its lines are never printed.

**Then** RM runs W-4 (remove `release` from #739, with its read-back).

**If GitHub refuses the April-to-now range** (an error, or `Full Changelog line present: false`): **fallback (b)** only (RV-3). AC-1's grouping check moves to R11.2's first live run, after the C-9 baseline tag exists, and the TL tells Barak it moved (not dropped). AC-2 still closes in R11.1. The scratch-tag fallback is rejected by SA: a pushed tag reaches every clone and survives its remote deletion there, and deleting a tag contradicts R11-FR17.

---

## Documentation changes

All in `docs/DEVELOPMENT_LIFECYCLE.md` (CRLF kept), plus the requirement doc (LF).

**§5.2 Release notes** (RV-1: SA confirms this belongs in R11.1; the requirement's Integration Points say "§5.2's list order follows R11-FR1", and §5.2 describes this file). Replace "grouped by label via `.github/release.yml` (Features · Fixes · Security · Internal)" with:

> GitHub's auto-generated notes, grouped by PR label via `.github/release.yml`: Security · Features · Fixes · Internal · Other changes. Security comes first because GitHub lists a PR under the first group it matches. A PR with none of the labels is listed under *Other changes*, never dropped. PRs labelled `release` (release PRs and merge-back PRs) are left out. The labels are in §8.3.

The rest of §5.2 (internal only at launch, the on-duty person) is unchanged.

**§8.3 Labels** (C-7). The table becomes:

| Group | Labels |
|---|---|
| Type | `bug`, `incident` · PR types: `feature`, `security`, `internal` (`bug` is shared by an issue and the PR that fixes it) |
| Release | `release` (release PRs and merge-back PRs; left out of release notes) · `hotfix` (a hotfix PR into `production`) |
| Severity | unchanged |
| Environment | unchanged |
| Source | unchanged |
| Area | unchanged |

And one line under it:

> The PR labels (`feature`, `security`, `internal`, `bug`, `release`, `hotfix`) group the release notes (§5.2). `bug` is a GitHub default; the other five are created by R11.1's GitHub write W-1, which Barak approves ([workplan](/docs/workplans/r11-1-release-notes-config-workplan.md)). RM puts one group label on every PR it opens, from the commit type: `feat:` → `feature`; `fix:` → `bug`, or `security` instead when the requirement or workplan is a security fix; `docs:`, `chore:`, `refactor:`, `test:`, `ci:`, `build:`, `perf:` → `internal`. `internal` is a PR type (what the change is); R5's `source:internal` is an issue source (who reported the bug). They are two different labels. The issue labels are created by R5, which extends this table and adds no `type:*` duplicates. GitHub's default `enhancement` and `documentation` are not used for release notes.

(The mapping is SA-W4; the `internal` / `source:internal` sentence is SA-W5.)

**`.claude/agents/release-manager.md`** (SA-W4, RV-6; CRLF kept, frontmatter untouched). One line changes: the `gh pr create` command in the PR-opening step gains `--label "[group label]"` and a trailing comment pointing to §8.3. Not the "Release PRs" paragraph, which R11.2 replaces. The step-4 backfill stays in R11.2.

**§13, R11 row.** Keep the description; append:

> **R11.1 done** (PR #762): `.github/release.yml` groups the notes Security · Features · Fixes · Internal · Other changes and leaves out `release`-labelled PRs; PR labels `feature`, `security`, `internal`, `release`, `hotfix` (created by R11.1's W-1, on Barak's approval) and `bug` (reused), all in §8.3; RM labels every PR it opens ([requirement](/docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md), [workplan](/docs/workplans/r11-1-release-notes-config-workplan.md)). **Open:** R11.2 release runbook and RM file; R11.3 hotfix and merge-back; R11.4 released issues (after R1 and R5)

The ClickUp cell stays "New". RM replaces `#TBD` with the PR number, as it did for #757.

**Header and Change History.** `Last Updated` becomes the commit date. A new top row: `| 2026-12-0x | R11.1 | .github/release.yml (Security first, * catch-all, release excluded); PR labels feature, security, internal, release, hotfix created, bug reused; §5.2 order and §8.3 table updated (one label scheme); R11 row records R11.2 to R11.4 as open |`.

**Requirement doc.** C-1 to C-12 folded into the body with Edit (RV-7, SA-W6); §0 restructured to R11.1–R11.4 with R11.1's status; Change History rows for the workplan, the fold-in and code complete. AC-1 and AC-2 boxes are ticked only after the live checks pass; the RV-2 result gets its own row after D-1 (SA-W7).

**Not changed:** the RM file's frontmatter, its "Release PRs" paragraph and merge-queue text; `team-leader.md`, §5 steps, §6.1, the R5 row, `docs/README.md`, `.gitattributes`.

---

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `.github/release.yml` | create | R11-FR1, R11-FR2 |
| `tests/release-notes-config.guard.test.ts` | create | Keeps `release.yml` and §8.3 in step; pins SA-1's rulings ([Tests](#tests-to-add-or-change)) |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify (CRLF kept) | §5.2 order, §8.3 table and note (mapping, SA-W4; `internal` vs `source:internal`, SA-W5), R11 row, header date, Change History |
| `.claude/agents/release-manager.md` | modify (CRLF kept), one line | `--label` on `gh pr create` (R11-FR4 first bullet, RV-6, SA-W4) |
| `docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md` | modify (new file in this PR), Edit only | C-1 to C-12 folded in (RV-7, SA-W6), §0 and §7 as R11.1–R11.4, Change History. RM commits it on its own |
| `docs/workplans/r11-1-release-notes-config-workplan.md` | create (this file) | Workplan |
| GitHub labels (not a file) | W-1: 5 created by RM after Barak's approval | R11-FR3, AC-2 |
| GitHub PR labels on #736, #744, #731, #742, #739 (not a file) | W-2: added by RM after Barak's approval, before the PR opens; W-4: #739's removed after D-2 | AC-1 needs labelled PRs in range |
| The R11.1 PR's label (not a file) | W-3: `internal`, set by RM when opening the PR | Its own group |

---

## Tests to Add or Change

**Add `tests/release-notes-config.guard.test.ts`.** Justification: `release.yml` is read only when notes are generated, at release step 4 and step 8. A typo in a label name there, or a §8.3 edit that renames a label, makes PRs fall silently into *Other changes* and nothing fails until a release goes out with wrong notes. A file-only test catches that on the next PR. It runs in milliseconds inside the existing Jest gate shards (no new job, nothing on the critical path), reads two repo files, and reaches no network.

How it reads the YAML (RV-4, SA's preferred option): it does not parse it. The file's non-comment, non-blank lines must **equal an exact expected array**. Any reformat (for example a flow list `labels: [security]`) fails closed, with no parser to get wrong and no new dependency. T-2 to T-6 then pick titles and labels out of those lines by indentation, so each failure names what drifted. T-7 (the strict reader's own fail-closed test) is dropped, as SA's ruling allows.

| # | Case | Can fail when |
|---|---|---|
| T-1 | The non-comment, non-blank lines of `release.yml` equal the approved list exactly | Any change at all to the config, including a reformat |
| T-2 | Category titles are exactly `Security`, `Features`, `Fixes`, `Internal`, `Other changes`, in that order, with labels `security`, `feature`, `bug`, `internal`, `*` | Security is not first (R11-FR1), a group is added, renamed or dropped, a label typo, or `*` moved up |
| T-3 | `exclude.labels` is exactly `["release"]`; `hotfix` is not excluded; there is no `exclude.authors` | SA-1's rulings are undone |
| T-4 | Every label named in `release.yml` other than `*` appears in backticks in the §8.3 table of DEVELOPMENT_LIFECYCLE.md (the rows between `### 8.3 Labels` and the next `### `) | The config and the doc disagree (C-7) |
| T-5 | §8.3's table holds all six R11 labels: `feature`, `security`, `internal`, `bug`, `release`, `hotfix` | `hotfix` dropped from the doc: it is in no category, so T-4 alone would not see it |
| T-6 | §5.2 names the five group titles, joined by ` · `, in the same order as `release.yml` (and the title list is not empty) | The doc's order drifts from the file (RV-1) |

Every file read is split on `/\r?\n/` (the lifecycle doc is CRLF on Windows checkouts). A docs-only PR that edits §8.3 skips the Jest gate, so drift from such a PR is caught on the next code PR, and the failure names both files. That is accepted, not fixed: running the gate on docs-only PRs would add CI time to every docs PR.

**Live checks, not Jest:** the label read-back (AC-2, RM) and the notes dry run (AC-1, QA), as above. Both are recorded in the QA report.

**Run before code-complete:** `npx jest tests/release-notes-config.guard.test.ts` and `npm run test:gate -- tests/release-notes-config.guard.test.ts`; a temporary local edit of `release.yml` (for example `- securty`) to watch T-2 and T-4 fail, then reverted. No `npm run build` is needed for a YAML file and a test, but `npx tsc --noEmit -p tsconfig.json` is filtered to the new test file.

---

## Task List

- ✅ 1. RM cut the branch `feature/r11-1-release-notes-config` from `origin/main` after #757; recorded in the header
- ✅ 4. Dev wrote `.github/release.yml` (LF), as above
- ✅ 5. Dev wrote `tests/release-notes-config.guard.test.ts` (T-1 to T-6; T-7 dropped per RV-4); ran it, watched T-1, T-2 and T-4 fail on a local `securty` typo, then restored the file
- ✅ 6. Dev edited DEVELOPMENT_LIFECYCLE.md with the node read/replace/temp/rename script: §5.2, §8.3 table and note (SA-W4, SA-W5), R11 row (`#TBD`), header, Change History; CRLF confirmed, diff as planned
- ✅ 6a. Dev added `--label` to the `gh pr create` line in `release-manager.md` (SA-W4), same script, CRLF kept, frontmatter untouched
- ✅ 7. Dev folded C-1 to C-12 into the requirement with Edit (SA-W6) and updated §0 and Change History
- ✅ 7a. Dev wrote the exact GitHub writes W-1 to W-4 with read-backs and rollbacks, and the D-1 / D-2 dry-run procedures (SA-W1, W2, W3, W7); ran their read-only parts against live state
- ✅ 2. TL shows Barak the GitHub writes W-1 to W-4 in one message; Barak approves (or edits colours) in chat. Barak approved them with no colour changes
- ✅ 3. RM runs W-1 with its read-back, then W-2 with its pre-check and read-back, **before the PR opens** (SA-W1); results pasted into the QA report (AC-2). Both read-backs passed; results in [Commit Info](#commit-info)
- ✅ 9. SA code review; QA; Barak sees the diff
- ✅ 10. RM commits (the requirement as its own commit), pushes, opens the PR with `--label internal` (W-3) and checks it, replaces `#TBD`. PR #762
- ✅ 8. **Mandatory:** QA runs D-1 against the branch head; RV-2 recorded here and in the requirement's Change History (SA-W7); the R11.3 note added if GitHub reads at the target
- ✅ 11. After the merge: QA runs D-2 (AC-1); RM runs W-4 and its check; AC-1 and AC-2 ticked in the requirement, or AC-1 moved to R11.2 under fallback (b)

---

## Points for SA to rule

| # | Question | Dev's recommendation |
|---|---|---|
| RV-1 | Does the §5.2 reorder (Security first, *Other changes*, the `release` exclusion) belong in R11.1? C-6 does not list it; the Integration Points say §5.2 follows R11-FR1, and §5.2 describes this file | Yes, in R11.1, with T-6 |
| RV-2 | Which ref GitHub reads `release.yml` from at generate-notes time (default branch or `target_commitish`). The generated body's config comment names it | Record it from the pre-merge run. The release flow works either way once the file is on `main` |
| RV-3 | AC-1's range and labels: name `v6-merge-2026-04-06` as `previous_tag_name` (only tag) and label five already-on-`production` PRs (#736, #744, #731, #742, and #739 temporarily `release`). If GitHub refuses the range: scratch tag (a) or defer to R11.2's baseline (b)? | As planned; fallback (a), so AC-1 closes in R11.1 |
| RV-4 | A strict hand-written reader in the test versus adding `js-yaml` as a devDependency | The strict reader: no new dependency, and T-7 proves it fails closed |
| RV-5 | Colours and descriptions in [The labels](#the-labels); leaving `bug`'s default description unchanged | As proposed; `bug` untouched (C-7: reused, not edited) |
| RV-6 | C-6 says PRs "can be labelled from then on", but the instruction for RM to label every PR it opens (R11-FR4) is in R11.2's RM-file change. Between the two slices nobody is told to label PRs; R11.2's step-4 backfill covers them, and unlabelled PRs still appear under *Other changes* | Keep R11-FR4 in R11.2 as SA split it. If SA wants labelling to start at once, one line in `release-manager.md` in R11.1 |
| RV-7 | The requirement's approval box says C-1 to C-12 are folded in "before the R11.1 workplan", but the body still reads R11a/R11b (§0, §7), six-label wording and the old hotfix head. Is that BA's to finish before R11.1 code, or acceptable as is? | BA folds them in before R11.1 is code-complete; this workplan follows SA's review text where they differ |

---

## SA Review Notes

**Reviewed by SA — 2026-12-07**
**Status:** APPROVED WITH CHANGES (SA-W1 to SA-W8 below; none needs a re-review of the plan, all are checked at code review)

Read: this workplan, the R11 requirement with SA's own review, `package.json`, `jest.config.js`, `jest.gate.config.js`, §5.2 and §8.3 of `docs/DEVELOPMENT_LIFECYCLE.md` on `origin/main`, `.claude/agents/release-manager.md`, and live repo state through read-only `gh` (2026-12-07): the nine default labels only; **no merged PR carries any label**; one tag `v6-merge-2026-04-06`; 0 Releases; default branch `main`; `v6-merge-2026-04-06...main` is **3018 commits**; `production...main` is 49.

### Rulings

| # | Ruling |
|---|---|
| RV-1 | **Yes, in R11.1, with T-6.** §5.2 describes this file, and leaving its order as Features · Fixes · Security · Internal would make the doc contradict the file on the day it merges |
| RV-2 | **Unverified, so plan for the worse case: GitHub reads `release.yml` at the target ref.** The pre-merge run is the only run that can tell the two apart (`main` has no `release.yml` before the merge; after it, both answers give the same result), so it becomes **mandatory** (SA-W1). Effect if it reads at the target: the post-merge dry run, every step-4 run (target = a release SHA on `main`) and the first Release (target = a `production` merge commit that the release PR brought the file into) are all fine. The one gap: a **hotfix before the first release** is cut from a `production` that has no `release.yml`, so its notes come out ungrouped. That is R11.3's to note, not a blocker (one PR in the notes). If it reads the default branch, every case is fine |
| RV-3 | **Labelling is needed: no write-free run can meet AC-1**, because no merged PR carries any label today, and generate-notes groups only by live labels. The five sample labels are approved, as GitHub writes Barak OKs explicitly in chat, with the label creation, **before the R11.1 PR opens** (so the pre-merge run can use them). They are reversible (`--remove-label`), but each leaves a public timeline event. The four on #736, #744, #731, #742 stay: they are accurate and sit before the C-9 baseline, so no real release lists them. #739's `release` is removed after the post-merge run. **Fallback (a), the scratch tag, is rejected:** a pushed tag is fetched into every clone and worktree and survives its remote deletion there, and deleting a tag contradicts the "a pushed tag is never deleted" rule R11.2 writes (R11-FR17). If the 3018-commit range errors or is cut short, use **fallback (b)**: the grouping check moves to R11.2's first run after the C-9 baseline; the TL tells Barak it moved (not dropped) |
| RV-4 | **No `js-yaml`.** It is not in `dependencies` or `devDependencies`; it is only in `node_modules` as a transitive dependency (two versions, 3.x and 4.x). Importing it would be a phantom dependency that breaks silently when the parent upgrades. Adding it as a devDependency is a new pattern for one config file: not proportionate. The strict reader is approved. Simpler, and preferred: assert that the file's non-comment, non-blank lines **equal an exact expected array**. That fails closed on any reformat with no parser to get wrong, and T-7 then drops. Dev's choice; either passes review |
| RV-5 | **As proposed; `bug` untouched.** No name collides with the nine defaults or with R5's `incident`, `sev:*`, `env:*`, `source:*`, `area:*`. One possible confusion: `internal` (PR type) vs R5's `source:internal` (issue source). They are different labels and no clash, but the §8.3 note must say which is which (SA-W5). `security` b60205 sits near `bug` d73a4a; both are fixes, so acceptable |
| RV-6 | **Add one line in R11.1.** Without it, PRs merged between R11.1 and R11.2 are not lost (the step-4 backfill covers them), but C-6's "PRs can be labelled from then on" is not true, and the first release range already starts 49 commits deep. One line in `release-manager.md` next to the `gh pr create` command in § Merging the PR (not the "Release PRs" paragraph R11.2 replaces), so R11.2 and R12 do not edit the same lines. The backfill stays in R11.2 (SA-W4) |
| RV-7 | **Must happen before the R11.2 workplan starts; not a blocker for R11.1 code.** R11.2 is built on R11-FR5 to R11-FR26, which C-1 to C-5 and C-9 to C-12 amend. **Not BA:** BA has no Edit tool and rewrites whole files (truncation hazard on a 395-line doc). Dev folds them in with Edit, in the R11.1 PR, as its own commit (SA-W6) |

### Required changes

1. **SA-W1 — Make the pre-merge run mandatory, and move the sample labels earlier.** Task 3 applies the five sample-PR labels in the same batch as the label creation, before the PR opens. Task 8 becomes mandatory: once RM has pushed the branch and opened the PR, QA runs the dry run with `target_commitish` = the branch head and records the config comment and whether the groups appear (RV-2). Task 11 keeps the post-merge run, then the #739 removal.
2. **SA-W2 — Prove Security-first.** #736 also gets `bug` (it is a security fix, exactly the R11-FR1 case). The jq also prints the heading that holds the `/pull/736` line (heading text only). Pass needs `### Security`.
3. **SA-W3 — Detect a cut-short body.** The jq also prints `true`/`false` for "a line starts with `**Full Changelog**`" (GitHub writes it last), never the line itself. `false`, or an error, means fallback (b). Remove fallback (a) from the plan.
4. **SA-W4 — RM labels every PR it opens (R11-FR4, first bullet only).** One line next to the `gh pr create` command in `release-manager.md`: add `--label <group>` with the group label from §8.3. The §8.3 note carries the mapping: `feat:` → `feature`; `fix:` → `bug`; `security` instead when the requirement or workplan is a security fix; `docs:`, `chore:`, `refactor:`, `test:`, `ci:`, `build:`, `perf:` → `internal`. Update Files to Modify and "Not changed".
5. **SA-W5 — The §8.3 note** says that `internal` is a PR type and R5's `source:internal` is an issue source.
6. **SA-W6 — Fold in C-1 to C-12 (RV-7).** Dev uses Edit on the requirement doc, as a separate commit in the R11.1 PR: §0 and §7 become R11.1 to R11.4; FR3 says five new labels plus `bug` reused; AC-1 says "a range ending at `main`", not "a recent range"; AC-6 adds "no `@`"; C-1 goes into FR23, C-2 into FR13 and FR18, C-3 to C-5 and C-9 to C-12 into their FRs. No other content change. SA checks each C-n against the text at code review.
7. **SA-W7 — Record the RV-2 result** in this workplan and in the requirement's Change History. If GitHub reads at the target ref, add the pre-first-release hotfix note to R11.3's out-of-scope row.
8. **SA-W8 — Check the gate run collected the suite.** In a `.claude/worktrees` checkout, `npm run test:gate -- <file>` can collect 0 suites because the ignore patterns are anchored to `.claude/`. The run must report 1 suite passed. If it reports 0, rely on the plain `npx jest` run plus CI, and say so.

### Checks

- **CI time:** the guard matches `testMatch`, is not quarantined, runs inside the existing Jest gate job, reads two repo files and takes milliseconds. No new job and nothing on the critical path. A docs-only §8.3 edit skips the gate, so drift is caught on the next code PR. Accepted.
- **No network:** the test reads files only, and `tests/jest-no-network.ts` (setupFiles) would refuse any connection anyway. All `gh` calls are manual.
- **Public-repo rule:** the workplan, the label descriptions and the dry-run output hold no ID, login, origin or secret location. The dry run prints headings, counts, booleans and the config comment only. Pass.
- **Write safety:** `gh label create` without `--force`, read-back with an exact diff and a total, rollback never touches `bug`, lifecycle edits through temp file + rename with CRLF kept. All sound.

### GitHub writes Barak must approve (one chat message, before the R11.1 PR opens; RM runs them with the approval quoted)

1. Create labels `feature`, `security`, `internal`, `release`, `hotfix` (colours and descriptions as in [The labels](#the-labels)).
2. Add labels to merged PRs: #736 `security` + `bug`, #744 `feature`, #731 `bug`, #742 `internal` (these stay); #739 `release` (temporary).
3. The R11.1 PR is opened with the label `internal`.
4. After the post-merge dry run: remove `release` from #739.

No tag, no Release, no ref. Rollback (`gh label delete`) only on the TL's instruction.

### Approval

[x] Workplan approved with SA-W1 to SA-W8: proceed to implementation once Barak has approved the GitHub writes above

### Code Review by SA — 2026-12-07

**Status:** APPROVED (no required fix; SA-C1 to SA-C4 are notes and optional suggestions)

Read: `git status --short`, `git diff` (both modified files), the four new files in full. Ran `npx jest tests/release-notes-config.guard.test.ts` and `npm run test:gate -- tests/release-notes-config.guard.test.ts` from this worktree: **1 suite, 6 of 6, both runs** (SA-W8 met). `file`: `release.yml`, the test, the requirement and this workplan LF; `DEVELOPMENT_LIFECYCLE.md` and `release-manager.md` CRLF; `git diff --stat` equals `--ignore-space-at-eol` (+9 −5 over the two files). Public-repo grep of the new files and the tracked diff (emails, `vercel.app`, `supabase.co`, key prefixes, personal paths, 8+ digit ids, `@login`): clean.

| Check | Result |
|---|---|
| 1. `release.yml` schema | Valid: `changelog.exclude.labels`, `changelog.categories[].title` / `.labels`, `"*"` quoted and last. Order Security, Features, Fixes, Internal, Other changes matches §5.2, §8.3 and R11-FR1. No `authors`, no `hotfix` exclusion (SA-1) |
| 2. GitHub writes | W-1 without `--force`; read-back diffs name/colour/description with a case-folded name match and a total of 14, both exit non-zero; rollbacks name only the five new labels and the exact PR/label pairs, never `bug` or a default. W-1 read-back gates W-2; W-2 has a pre-check and a read-back that re-checks the total; W-3 needs W-1. No token is printed; output is names, colours, descriptions, counts. Heredoc has real tabs (3 fields per line, checked) |
| 3. Dry run | The filter prints only the config comment, headings with counts, the heading(s) holding #736, two booleans. *New Contributors* lines are counted, never printed, and skipped for #736/#739. D-2 pass needs exactly `### Security` and `Full Changelog line present: true`; D-1 records RV-2 with three outcomes; the "created" reads print counts |
| 4. `release-manager.md` | One line, CRLF kept, frontmatter untouched, on the `--base main` command only; the comment's four labels match §8.3 |
| 5. Requirement | C-1 to C-12 are in the FRs and ACs as the Dev table says (spot-checked FR3, FR4, FR5, FR7, FR8, FR12, FR13, FR17, FR18, FR20, FR23, FR24, AC-1, AC-6, §0, §7). Nothing contradicts the SA reviews. It is one new file, so it is its own commit |
| 6. Lifecycle doc | §5.2 order, the §8.3 Type and Release rows, the mapping note (SA-W4) and the `internal` vs `source:internal` sentence (SA-W5), R11 row with `#TBD`, Change History row in the doc's existing order (Created first, then newest first) |
| 7. Test | Reads two repo files, no network, milliseconds, collected by the gate. T-1 compares exact lines, so any change to the config fails it; Dev's recorded `securty` break failing T-1, T-2 and T-4 is consistent with the code |

### Code Review Comments

1. **SA-C1, the label-creation claim (workplan:179, :236, :616)** — Low, no change needed. The workplan text is right and the claim relayed in the brief is reversed: the REST `POST issues/{n}/labels` endpoint is the one that creates a missing label (default colour); `gh pr edit --add-label` resolves names first and fails with "not found". So `gh pr edit` would have failed closed. The REST call is still safe here, because W-2 runs only after W-1's read-back passes, uses the same five literal names, and W-2's read-back fails on a total other than 14. Keep the REST call; do not describe `gh pr edit` as auto-creating anywhere.
2. **SA-C2, a stray label after a TOTAL MISMATCH (workplan:282)** — Low, optional. The read-back fails but does not say which label is extra. Suggest RM then prints the names not in the expected 14 (names only) and stops; any delete of a stray is the TL's call and never touches `bug` or a default.
3. **SA-C3, the release-PR line (release-manager.md:46)** — Low, no change in R11.1. The draft release PR command has no `--label release`. Correct to leave it: that paragraph is R11.2's (RV-6), and no release runs before R11.2's baseline.
4. **SA-C4, the requirement approval box (requirement:408)** — Low, optional. It still says "folded in by BA before the R11.1 workplan"; Change History row 417 records that Dev did it under RV-7. A two-word fix (by Dev, RV-7) would stop it reading as unmet.

### Optimisation Suggestions

- The Task List numbers run 1, 4 to 7a, 2, 3, 9, 10, 8, 11 (execution order, original numbers). Harmless; renumbering in R11.2's workplan would read more easily.

### Code Approved for QA: Yes

QA next; then Barak sees the diff; then RM runs W-1 and W-2 with Barak's quoted approval **before** the PR opens, commits the requirement on its own, opens the PR with `internal` (W-3), and QA runs D-1.

---

## Dev Implementation

**Dev — 2026-12-07.** Files only; no GitHub write, commit, push, stash or branch switch.

### How each SA item was met

| Item | Done |
|---|---|
| RV-1 | §5.2 reordered (Security · Features · Fixes · Internal · Other changes, the `*` catch-all, the `release` exclusion, pointer to §8.3); pinned by T-6 |
| RV-4 | No `js-yaml`, no parser: T-1 compares the non-comment lines with an exact array; T-7 dropped |
| RV-5 / SA-W5 | Labels as proposed; `bug` untouched. The §8.3 note says `internal` is a PR type and `source:internal` an issue source |
| RV-6 / SA-W4 | One line in `release-manager.md`: `--label "[group label]"` on the `gh pr create` command, with a trailing comment pointing to §8.3, which holds the mapping. Frontmatter and the "Release PRs" paragraph untouched; CRLF kept. Backfill stays in R11.2 |
| RV-7 / SA-W6 | C-1 to C-12 folded into the requirement with Edit only (no rewrite): C-1 → FR23; C-2 → FR13, FR18, AC-6; C-3 → FR13, FR18; C-4 → FR24; C-5 → FR8, FR17; C-6 → §0, §7, AC headings; C-7, C-8 → FR3; C-9 → FR5; C-10 → FR7; C-11 → FR12; C-12 → FR13 item 5, FR20. AC-1 "a range ending at `main`". B-2/3/4/6/7 and SA-1 to SA-9 marked ruled. All of it is in the one requirement file, so RM can commit it on its own |
| SA-W1 | W-2 moved before the PR opens; D-1 (pre-merge) is mandatory; D-2 post-merge; W-4 after D-2 |
| SA-W2 | #736 gets `security` + `bug`; the filter prints the heading(s) holding #736; pass needs exactly `### Security` |
| SA-W3 | The filter prints `Full Changelog line present: true/false`; `false` or an error means fallback (b). Fallback (a) removed |
| SA-W7 | D-1's three outcomes and what each records (workplan QA report, requirement Change History, the R11.3 note if GitHub reads at the target) |
| SA-W8 | The gate run collected the suite: `Test Suites: 1 passed, 1 total` |

### Verification

| Check | Result |
|---|---|
| `npx jest tests/release-notes-config.guard.test.ts` | 1 suite, **6 of 6 passed** |
| `npm run test:gate -- tests/release-notes-config.guard.test.ts` (the CI gate config) | **1 suite passed, 1 total; 6 of 6** (SA-W8: collected from inside the worktree) |
| Can fail | Before the doc edits, T-4, T-5 and T-6 failed (3 of 6). With a local `- securty` typo in `release.yml`: T-1, T-2 and T-4 failed; file restored, 6 of 6 again |
| Typecheck | `npx tsc --noEmit -p tsconfig.json` ran to completion (normal diagnostics, no OOM); **0 errors in the new test file**. The repo's existing errors are elsewhere |
| Line endings | `release.yml`, the test, the requirement and this workplan LF; `DEVELOPMENT_LIFECYCLE.md` and `release-manager.md` still CRLF (`file`), edited via read/replace/temp/rename |
| Diff | `git diff --stat` and `git diff --stat --ignore-space-at-eol` identical: `release-manager.md` 1 line, `DEVELOPMENT_LIFECYCLE.md` +8 −4 |
| `git status --short` | Only the six intended files: 2 modified, 4 new |
| Public-repo grep (added lines + new files) | No hostname with an id, no email, no personal path, no 6+ digit id, no ruleset id, no secret pattern, no login after an `@` (the only `@` tokens are jq's `@tsv` and placeholders in angle brackets). First names already used across the lifecycle doc appear as before |
| Read-only live checks | W-2 pre-check passes on all five PRs (merged, no labels, titles as planned); W-2 read-back today prints `PR LABELS MISMATCH` (no labels yet), so it can fail; #739 has no label; no `r11-1` tag; the `git/ref/heads/<branch>` read used for the D-run target works |
| Dry-run filter | Checked against two fixture bodies through `gh api rate_limit --jq` (no local `jq`): grouped CRLF body → headings with counts, `### Security` for #736, #739 false (its *New Contributors* line ignored), Full Changelog true; ungrouped LF body → `## What's Changed` for #736, #739 true, Full Changelog false |

### Deviations from the plan

- T-7 dropped and T-1 now the exact-lines check (RV-4 allowed either). T-2 merges the old T-1 and T-2.
- `release.yml` gained two comment lines naming the guard (comments are outside the pinned lines).
- PR label writes use the REST issues-labels endpoint instead of `gh pr edit`, and W-2 runs only after W-1's read-back, because that endpoint creates a missing label instead of failing; W-2's read-back re-checks the total of 14.
- The D-run target is read with `git/ref/heads/<branch>` rather than `commits/<branch>`, which is safe for a branch name with a slash.
- The §13 R11 row says "R11.1 done (PR #TBD)" before the merge, as R10 did; RM fills the number.

### Fixes after SA code review and QA (2026-12-07)

| Note | Fixed by Dev |
|---|---|
| QA 1: docs read as if the labels already exist | §8.3 note, R11 row and the lifecycle Change History row now say the five are "created by R11.1's W-1, on Barak's approval" (`bug` a GitHub default), true before and after W-1. CRLF kept (same temp + rename script); the workplan's quotes match |
| QA 2: #739 check blind to the `#<n>` form | The filter matches a PR number in either form, `/pull/<n>` or `#<n>`, as a whole number; still prints only booleans and headings. D-2 check 4 is read with check 3. Re-run on four fixture bodies (URL and short forms, decoys `/pull/7360`, `#17390`, `#7391`): all as expected |
| QA 3: `set -e` skipped the proof reads after a failed POST | The dry-run block uses `set -uo pipefail`, keeps the POST's exit code, always runs both "nothing created" reads, then fails with `GENERATE-NOTES FAILED … fallback (b)` |
| QA 4 and 5: stale status tags, missing blank line | B-2, B-3, B-4, B-6, B-7 end with "status: ruled by SA" (B-1 and B-5 already said answered); blank line added before `### R11.3` |
| SA-C2 (optional) | Both total checks (W-1, W-2) print the label names outside the expected 14 on a mismatch, then exit 1. The read was run live: today it prints none; with `wontfix` removed from the list it prints `wontfix` |

---

## QA Testing Report

**QA — 2026-12-07**
**Test mode:** regression
**Strategy used:** A (Jest guard plus mutation runs) and C (the procedure's read-only blocks run as written against live repo state through GET, and the dry-run filter run on made-up bodies). Option D (browser check) does not apply: no UI
**Focus:** config + docs
**Skipped:** the GitHub writes W-1 to W-4 and the generate-notes POST (D-1, D-2). They need Barak's approval or an open PR. AC-1 and AC-2 stay open until then
**Input source:** prompt keywords

Worktree `d-o1-drive-share`, branch `feature/r11-1-release-notes-config`, HEAD ec964c96, uncommitted. Nothing was committed, stashed or written to GitHub.

### Test Coverage

| Check | Tested? | Result | Notes |
|---|---|---|---|
| Guard, plain Jest | ✅ | Pass | `npx jest tests/release-notes-config.guard.test.ts`: 1 suite, 6 of 6 |
| Guard, CI gate config | ✅ | Pass | `npm run test:gate -- …`: **Test Suites: 1 passed, 1 total**, 6 of 6. Collected from inside the worktree (SA-W8) |
| Guard can fail (10 mutations) | ✅ | Pass | Every mutation failed at least one case (table below). Each file was restored and its SHA-256 matched the original (`release.yml` ddbdb2f9…, lifecycle dbfa441e…). Lifecycle doc still 368/368 CRLF. `git diff --stat` unchanged |
| Regression: other users of §8.3 | ✅ | Pass | `issueReportArea.test.ts` (the `area:*` labels): 31 of 31. No other test reads the two changed docs |
| `release.yml` against GitHub's schema | ✅ | Pass | `changelog.exclude.labels` = [`release`]; `changelog.categories[].title` / `.labels`; `"*"` quoted, last and alone. No `authors`, no `hotfix` exclusion. LF, no BOM. The keys match GitHub's documented example. The order Security, Features, Fixes, Internal, Other changes is the same in §5.2, §8.3 and R11-FR1. That GitHub puts a PR in the first category it matches is proven only live, by D-2 check 3 |
| W-1 commands and collisions | ✅ | Pass | Live labels are the 9 GitHub defaults; none of `feature`, `security`, `internal`, `release`, `hotfix` exists. **9 + 5 = 14** matches the read-back total. `bug` is `d73a4a` "Something isn't working", which matches the expected line exactly. There is no `--force`, so a create cannot overwrite a label |
| W-1 read-back can fail | ✅ | Pass | Run as written today: diff shows the 5 missing lines, `LABELS MISMATCH`, exit 1. `bug` matched. The heredoc has real tabs (6 lines × 2). Bash 5.2 parses the apostrophe inside `$(cat <<'EOF')` correctly |
| W-2 pre-check | ✅ | Pass | Run as written: all five `#n OK: merged, no labels, title starts as planned`, exit 0 |
| W-2 read-back can fail | ✅ | Pass | Run as written: `PR LABELS MISMATCH`, exit 1 (no labels yet) |
| W-2 array syntax | ✅ | Pass | gh 2.92.0 documents `key[]=value` for `-f` |
| Write order and rollbacks | ✅ | Pass | W-2 is gated on W-1's `LABELS OK` + `TOTAL OK`, and the W-2 read-back checks the total again (it catches a label the add endpoint created by accident). W-3's `--label` needs W-1. The W-1 rollback names only the five new labels. The W-2 rollback removes only the exact PR/label pairs it added and never deletes the `bug` label itself |
| No token or actor printed | ✅ | Pass | Nothing uses `gh auth token`, `GH_DEBUG` or `--verbose`, and no actor field is read. Outputs are names, colours, descriptions, counts and booleans |
| Nothing exists that the dry run could collide with | ✅ | Pass | 0 Releases, 0 `r11-1*` tags, one tag (`v6-merge-2026-04-06`). Repo is PUBLIC. `.github/release.yml` returns 404 on the default branch, so D-1 can tell the two answers to RV-2 apart |
| Dry-run filter: what it prints | ✅ | Pass | The 14-line filter, taken byte-for-byte from the workplan, was run through `gh api rate_limit --jq` (a GET; no local `jq`) on 3 made-up bodies whose note lines carry fake `@logins`. It prints only the comment line, headings with counts, the #736 heading(s) and two booleans. Searching the output for `@fake`, `/pull/` or a line starting `* ` finds **0** in all three. (1) Grouped CRLF body with *New Contributors* #739: `### Security` for #736, #739 `false`, Full Changelog `true`. (2) Ungrouped LF body without Full Changelog: `## What's Changed`, #739 `true`, `false`. (3) #736 under two headings: both printed (`### Fixes, ### Security`), so a wrong grouping cannot hide |
| D-1 / D-2 reading rules | ✅ (desk) | Pass | D-1 records RV-2 with three outcomes and blocks nothing. D-2 needs exactly `### Security` for #736, #739 `false`, Full Changelog `true`, and both "created" reads `0`. Then W-4 runs |
| Lifecycle §5.2 / §8.3 / R11 row | ✅ | Pass | §5.2 order matches `release.yml`. §8.3 has the Type and Release rows, the commit-type mapping (SA-W4) and the `internal` vs `source:internal` sentence (SA-W5). R11 row has `#TBD` (expected). Change History row is added |
| `release-manager.md` | ✅ | Pass | One line (98) gains `--label "[group label]"`. Its comment names feature, bug, security, internal, as in §8.3. Frontmatter untouched. 159/159 CRLF in the worktree (index LF, `core.autocrlf=true`) |
| Requirement: C-1 to C-12 | ✅ | Pass | C-1→FR23, AC-8; C-2→FR13, FR18, AC-6; C-3→FR13, FR18; C-4→FR24; C-5→FR8, FR17; C-6→§0, §7; C-7, C-8→FR3 (and the baseline OK in FR5); C-9→FR5; C-10→FR7; C-11→FR12; C-12→FR13 item 5, FR20. Nothing contradicts the SA reviews. The approval box (line 408) now says "by Dev (RV-7)", so SA-C4 is met |
| Public-repo grep | ✅ | Pass | Searched the added lines of the tracked diff and the four new files for emails, `vercel.app`/`supabase.co`/origin URLs, personal paths, 6+ digit ids, secret prefixes and `@login`. The only hits are first names (already used in the lifecycle doc) and jq's `@tsv` |
| Line endings | ✅ | Pass | `git diff --stat` equals `git diff --ignore-space-at-eol --stat` (+9 −5 over 2 files). The lifecycle doc and the RM file are still all CRLF. `release.yml`, the test, the requirement and this workplan are LF. No BOMs |
| AC-1 (dry run) | ⚠️ | Pending | Needs W-1, W-2, the open PR (D-1) and the merge (D-2) |
| AC-2 (labels) | ⚠️ | Pending | Needs W-1 and its read-back, run by RM |

**Mutation results** (every case failed as expected; files restored byte-for-byte):

| Mutation | Failed |
|---|---|
| M1 `release.yml`: `feature` → `features` | T-1, T-2, T-4 |
| M2 `release.yml`: Features moved above Security | T-1, T-2, T-6 |
| M3 `release.yml`: flow list `labels: [security]` | T-1, T-2 |
| M4 `release.yml`: `hotfix` added to exclude | T-1, T-3 |
| M5 `release.yml`: `exclude.authors` added | T-1, T-3, T-4 |
| M6 `release.yml`: `'*'` single-quoted (equivalent YAML) | T-1, T-2, T-4 (fails closed by design, RV-4) |
| M7 §8.3: `hotfix` → `hot-fix` in the Release row | T-5 |
| M8 §8.3: `internal` removed from the Type row (`source:internal` and the note left in) | T-4, T-5 |
| M9 §5.2: Features listed before Security | T-6 |
| M10 §8.3: backticks dropped from `release` in the Release row | T-4, T-5 |

### Issues Found

#### Bugs (must fix before commit)

None.

#### Performance Issues (should fix)

None. The guard runs in milliseconds inside the existing gate.

#### Edge Cases (nice to fix)

1. **Docs say "exist"/"created" before W-1 runs.** `docs/DEVELOPMENT_LIFECYCLE.md:223` ("exist since R11.1") and `:340` ("created") are true only after W-1. W-1 is planned before the PR opens, so they are true at merge. If Barak rejects or edits the labels, these lines must change before the merge. Low.
2. **The #739 check passes on nothing if the note format differs.** The filter finds PRs only by a trailing `/pull/<n>`. If GitHub's body wrote `in #739`, which is the format the requirement's C-2 text gives (`requirement:149`; the workplan:89 says a URL), #739 would read `false` without having been checked. D-2 check 3 (#736 under exactly `### Security`) is the positive control that catches this, so read checks 3 and 4 together. R11.2's login-strip pipe should be written against the format D-1 actually shows. Low.
3. **Under `set -e`, a failed POST skips the proof reads.** If the generate-notes POST errors (fallback (b)), the two "nothing was created" reads at `workplan:377-378` never run. Run them on their own in that case. Low.
4. **Stale status tags in the requirement.** B-2, B-3, B-4, B-6 and B-7 are ticked "Ruled by SA" but still end with "status: pending user input" (`requirement:298-303`). Cosmetic.
5. **No blank line before the `### R11.3` heading** after AC-7 (`requirement:250-251`). It renders correctly on GitHub. Cosmetic.

### Test Outputs / Logs

```text
npx jest tests/release-notes-config.guard.test.ts          → Test Suites: 1 passed, 1 total; Tests: 6 passed, 6 total
npm run test:gate -- tests/release-notes-config.guard.test.ts → Test Suites: 1 passed, 1 total; Tests: 6 passed, 6 total
gh label list: 9 labels (GitHub defaults), TOTAL 9; none of the five new names present
W-1 read-back (today): 5 missing lines, "LABELS MISMATCH (diff above)", exit=1
W-2 pre-check: 5 × "#n OK: merged, no labels, title starts as planned", exit=0
W-2 read-back (today): "PR LABELS MISMATCH", exit=1
releases: 0 · matching-refs tags/r11-1: 0 · tags: v6-merge-2026-04-06 · visibility: PUBLIC · release.yml on default branch: 404
Dry-run filter, grouped CRLF sample: comment line; "## What's Changed 0", "### Security 1", "### Features 1", "### Fixes 1",
  "### Internal 2", "### Other changes 1", "## New Contributors 1"; "headings holding #736: ### Security";
  "release-labelled #739 listed: false"; "Full Changelog line present: true"; leak grep 0
```

### D-1 result (pre-merge, live) — QA, 2026-12-07

**Strategy:** C, run as [The dry-run command](#the-dry-run-command) gives it. The filter was saved to a scratch file and diffed against workplan lines 363–377: identical. Target = `feature/r11-1-release-notes-config` head `083e9d9`, which is PR #762's head (OPEN, labelled `internal`). The calls were split into separate commands because the session's shell guard rejected the combined script. The full SHA was passed as a literal instead of `$target`. Nothing else changed. The only write-method call was the generate-notes POST. No commit, push, stash or branch switch.

**Before the POST:** 0 Releases, 0 `r11-1*` tags, 1 tag in total (`v6-merge-2026-04-06`). `.github/release.yml` is **404 on the default branch** and present at the branch head.

**Output of the POST** (`notes_rc=0`; each line exactly as printed, with no note line, login or token):

```text
<!-- Release notes generated using configuration in .github/release.yml at 083e9d96745bb58b5884774835923eff0a4c199f -->
## What's Changed	0
### Security	1
### Features	1
### Fixes	1
### Internal	1
### Other changes	741
## New Contributors	1
headings holding #736: ### Security
release-labelled #739 listed: false
Full Changelog line present: true
```

**After the POST:** 0 Releases, 0 `r11-1*` tags, 1 tag in total, 0 `heads/r11-1-dry*` refs. Nothing was created.

| Check (D-2 pass checks applied as a preview, per the D-1 table) | Result |
|---|---|
| 1. The config comment names `.github/release.yml` | true (at the target SHA) |
| 2. `### Security`, `### Features`, `### Fixes`, `### Internal`, `### Other changes` appear in that order, each with at least 1 | true |
| 3. `headings holding #736: ### Security` (not Fixes, even though #736 also carries `bug`) | true |
| 4. `release-labelled #739 listed: false` (the filter matches both the `/pull/739` and the `#739` form; check 3 is the positive control) | true |
| 5. `Full Changelog line present: true` (the body was not cut short) | true |
| 6. Both "created" reads print `0` | true |

**RV-2 result: GitHub reads `release.yml` at the target ref.** The comment names the target SHA, and the five groups appear even though `main` has no `release.yml`. A read from the default branch would have given ungrouped notes.

What this means:
- **The first release is fine.** Its target is a `production` merge commit, and the release PR brings `release.yml` into `production`. The same holds for D-2 and every R11.2 step-4 run, whose target is a release SHA on `main` that already has the file.
- **R11.3 gap (SA-W7).** A hotfix cut from `production` before the first release has no `release.yml`, so its notes come out ungrouped. The requirement needs the sentence "a hotfix before the first release is cut from a `production` with no `release.yml`, so its notes come out ungrouped" added to R11.3's out-of-scope row. It also needs one Change History row recording this RV-2 result. Both were added in commit 7f13376f.

**Notes, not defects:**
- `### Internal` holds 1 (the #742 sample). #762 is not yet merged, so it is outside the range. D-2 check 2 expects it there after the merge.
- `### Other changes` holds 741: every unlabelled PR since April. The run returned in full despite the size, so fallback (b) is not needed.
- `## What's Changed` is printed with 0: GitHub writes it as the top heading, above the groups.

D-1 blocks nothing. Next: Barak approves the merge, then D-2 on `main`, then W-4.

### What remains (post-PR, live)

1. RM: W-1 with its read-back (`LABELS OK: 6 of 6`, `TOTAL OK: 14`) closes AC-2. Then W-2 with its pre-check and read-back (`PR LABELS OK: 5 of 5`, `TOTAL OK: 14`), both before the PR opens. Then W-3 (`internal`, read-back prints exactly `internal`).
2. QA: D-1 against the branch head. Record the config comment and the RV-2 outcome here and in the requirement's Change History (SA-W7). Add the R11.3 note if GitHub reads at the target.
3. After the merge, QA: D-2 (AC-1, all six checks, reading checks 3 and 4 together), or fallback (b). Then RM runs W-4 and its check. Tick AC-1 and AC-2 in the requirement.

### Final Status
- [x] All file-level checks pass, with no open bugs. **Verdict: PASS WITH NOTES.** Ready for Barak's diff review and the GitHub-writes approval. AC-1 and AC-2 close only after the live steps above
- [ ] Issues found — Dev must address before commit

---

## Commit Info

| Item | Value |
|---|---|
| Branch | `feature/r11-1-release-notes-config`, rebased onto `origin/main` 65734ab1 (#761) before the push; no conflicts |
| Commit A | `5be2f2d2` docs(requirements): R11 release procedure requirement with SA changes folded in |
| Commit B | `5cd47185` feat(ci): grouped release notes and PR labels (R11.1) |
| Commit C | This commit: `#TBD` replaced with #762 in the lifecycle R11 row and the quote above; this section |
| PR | #762 into `main`, labelled `internal`, not draft, **not on auto-merge** (Barak approved opening it, not merging) |
| Pre-commit checks | `npx jest tests/release-notes-config.guard.test.ts`: 6 of 6 pass. Public-repo and secret grep of the changeset: clean. `git diff --stat` equals `--ignore-space-at-eol`; the two CRLF files stay CRLF in the worktree and LF in the index |

**GitHub writes, run on Barak's approval ("Yes, make all the writes (Recommended)"), each read-back run verbatim from this workplan:**

| Write | Result |
|---|---|
| W-1 | Before: 9 default labels. The five `gh label create` calls ran without `--force` and all succeeded. Read-back: `LABELS OK: 6 of 6 match`, `TOTAL OK: 14 (9 defaults + 5 new)`, exit 0 |
| W-2 | Pre-check: all five `#n OK: merged, no labels, title starts as planned`, exit 0. Five POST calls. Read-back: `PR LABELS OK: 5 of 5`, `TOTAL OK: 14`, exit 0. Labels now: #731 `bug`, #736 `bug,security`, #739 `release` (temporary), #742 `internal`, #744 `feature` |
| W-3 | #762 opened with `--label internal`. Read-back prints exactly `internal` |
| W-4 | Run 2026-12-08 after D-2 passed. `release` removed from #739; read-back: no labels |

**Merge:** Barak approved merging when green. #762 went through the merge queue and merged 2026-12-08 07:17 UTC as 9fcc15f8.

### D-2 (post-merge dry run), 2026-12-08

QA ran the dry-run command against `main`'s head 9fcc15f (the #762 merge), one call at a time because the shell guard rejected the combined script. Output, as printed by the filter (no note lines):

```text
<!-- Release notes generated using configuration in .github/release.yml at 9fcc15f8d98e712b0631705da3d08875dd94d179 -->
## What's Changed	0
### Security	1
### Features	1
### Fixes	1
### Internal	2
### Other changes	744
## New Contributors	1
headings holding #736: ### Security
release-labelled #739 listed: false
Full Changelog line present: true
releases: 0
r11-1 tags: 0
```

All six D-2 checks pass, so **AC-1 passes** in R11.1; fallback (b) not needed. `### Internal` holds 2: the #742 sample and #762 itself. `### Other changes` holds 744 unlabelled PRs since the April tag; R11.2's baseline tag (C-9) fixes that range for real releases.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | Merged and closed | #762 merged via the merge queue (9fcc15f8). QA: D-2 on `main` passed all six checks (AC-1). RM: W-4 removed `release` from #739, read-back no labels. AC-1 and AC-2 ticked in the requirement; the stale "owed" lines corrected |
| 2026-12-07 | QA: D-1 (pre-merge dry run) | Ran against #762's head 083e9d9. All six preview checks true: groups in order, #736 under `### Security`, #739 not listed, Full Changelog present, 0 Releases and 0 new tags after. RV-2: GitHub reads `release.yml` at the **target ref**. The requirement's Change History row and the R11.3 hotfix note were added in 7f13376f |
| 2026-12-07 | RM: commits, writes, PR | Commits 5be2f2d2 (requirement) and 5cd47185 (R11.1), rebased onto 65734ab1. W-1 and W-2 run on Barak's approval, both read-backs passed (14 labels; 5 of 5 PRs as planned). PR #762 opened with `internal` (W-3 read-back passed), not on auto-merge. `#TBD` replaced with #762 |
| 2026-12-07 | SA code review | APPROVED; SA-C1 to SA-C4 Low notes (REST add-labels is the call that auto-creates, gated by W-1's read-back; optional stray-label print; release-PR line left to R11.2; requirement approval-box wording) |
| 2026-12-07 | Code complete | Dev implemented with SA-W1 to SA-W8: `release.yml`, guard T-1 to T-6 (exact lines, RV-4), §5.2/§8.3/R11 row/Change History in the lifecycle doc (CRLF kept), one `--label` line in the RM file, C-1 to C-12 folded into the requirement; GitHub writes W-1 to W-4 with read-backs and rollbacks; dry runs D-1 (mandatory, RV-2) and D-2 (AC-1) with the Security-first and Full-Changelog checks; scratch-tag fallback removed |
| 2026-12-07 | SA review | APPROVED WITH CHANGES SA-W1 to SA-W8 |
| 2026-12-07 | Created | Dev workplan for R11.1: `release.yml` (Security, Features, Fixes, Internal, Other changes; `release` excluded), five new PR labels with commands, read-back and rollback, §8.3 as one scheme, the AC-1 dry run (read-only, headings and counts only), Jest guard T-1 to T-7; RV-1 to RV-7 for SA |

# Workplan: R11.2 — Release runbook (steps 1, 4 and 8, the baseline, after a rollback)

> **Last Updated**: 2026-12-08

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R11**, slice **R11.2** (SA's split C-6). It writes the procedure the Release Manager (RM) agent, or an approver by hand, follows at release step 1 (cut the release branch at the Staging SHA, open the draft PR), step 4 (label the unlabelled PRs, write the body, mark ready) and step 8 (tag the merge commit, publish the Release, delete the branch, hand off the flags), plus the one-time baseline tag (C-9) and what RM records after a rollback (C-4). The commands live in a new runbook, `docs/runbooks/RELEASE_RUNBOOK.md`; the RM agent file keeps the triggers, the gates and the never-list; DEVELOPMENT_LIFECYCLE.md §5 and `team-leader.md` gain one-line pointers; §5 step 8 takes SA's B-3 wording. A file-only Jest guard keeps the runbook, the RM file and the pointers in step. **This PR runs no release and makes no GitHub write** beyond RM's normal PR. The baseline tag and Release are documented here and run later, once, on Barak's chat OK. Today the C-11 ruleset gate refuses a release, because R2 is not done, and the runbook says so.

**Developer:** Dev
**Requirement:** [R11_RELEASE_PROCEDURE_REQUIREMENT.md](/docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md): R11-FR4 (second bullet), R11-FR5 to R11-FR20, R11-FR22, R11-FR24 to R11-FR26; AC-3 to AC-7; SA review C-2 to C-5, C-9 to C-12; rulings SA-3, SA-4, SA-5, SA-7, SA-8
**Previous slice:** R11.1, PR #762, merged 2026-12-08 as 9fcc15f8 ([workplan](/docs/workplans/r11-1-release-notes-config-workplan.md))
**Branch:** `feature/r11-2-release-runbook`, cut by RM from `main` 9fcc15f8. It carries two **uncommitted** R11.1 post-merge edits (the requirement and the R11.1 workplan). Barak decided they ship in this PR. Dev does not revert or reword them
**Date:** 2026-12-08
**Status:** Code complete. SA approved the workplan with SA-R2-1 to SA-R2-11, all applied ([Dev Implementation](#dev-implementation)). SA's code review asked for SA-C1 to SA-C3; Dev fixed them, plus N-1 ([Fixes after SA's code review](#fixes-after-sas-code-review)). Waiting for SA's re-check of those hunks

## Contents

- [Approved scope](#approved-scope)
- [Out of scope, by slice](#out-of-scope-by-slice)
- [Analysis Summary](#analysis-summary)
- [Implementation Approach](#implementation-approach)
- [The runbook](#the-runbook)
- [Refusals (AC-7)](#refusals-ac-7)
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

From the requirement (approved, C-1 to C-12 folded in). Barak answered B-1 on 2026-12-07: "Yes, four slices".

- **§0:** "R11.2 | The release runbook for §5 steps 1, 4 and 8, after a rollback (C-4), the baseline (C-9), the RM file, the §5 pointer and B-3 wording, a one-line TL pointer, the step-4 label backfill; AC-3 to AC-7"
- **§7:** "R11.2 | The release runbook for steps 1, 4 and 8 (R11-FR4's backfill, R11-FR5 to R11-FR20, R11-FR22, R11-FR24 to R11-FR26), after a rollback (C-4), the baseline (C-9); the RM file update; the §5 pointer and the B-3 wording change in DEVELOPMENT_LIFECYCLE.md; a one-line TL pointer; AC-3 to AC-7 | R11.1; for AC-5, R2 and the first release or R18 | 🟡 Docs and procedure"
- **SA-8:** "`docs/runbooks/RELEASE_RUNBOOK.md`, holding the commands and the trigger order. The RM file keeps the triggers, gates and never-list. A one-line pointer in `team-leader.md` ships in R11.2, because the TL is who triggers RM. The full TL sequence goes in R12"

What that means here:

1. **A new runbook**, `docs/runbooks/RELEASE_RUNBOOK.md`, with the exact commands, read-backs and refusals for: the baseline (C-9), step 1 and the re-cut (R11-FR5 to R11-FR11), step 4 with the label backfill (R11-FR4, R11-FR12 to R11-FR14), RM's non-role at steps 5 to 7 (R11-FR15), step 8 (R11-FR16 to R11-FR20, R11-FR22) and after a rollback (R11-FR24, C-4). It also holds the trigger order (SA-8).
2. **Binding rulings it implements:** C-3 (the previous tag is always named, newest **live** CalVer tag reachable from `production`, CalVer regex, never `v*`, ordered by date and suffix); C-4 (rollback); C-5 (writes through the API only, no local branch or tag, the tag created only by `gh release create <version> --target <merge SHA>` after a read shows it does not exist); C-9 (baseline tag on `production`'s current head, Barak OKs once); C-10 (Israel date, version taken by tag, branch or release PR); C-11 (read-only ruleset gate); C-12 (flags handed to DO, Production settings by name); C-2 (logins and *New Contributors* stripped before anything is printed or written); SA-4 (approver comment checked as true/false on `author_association`); SA-5 (no workflow fires on a tag); SA-7 (stamp resolved through the API).
3. **`.claude/agents/release-manager.md`:** the "R11 adds the full release procedure here" paragraph is replaced by the release trigger points (steps 1, 4, 8, the hotfix, the rollback, the baseline), a pointer to the runbook, and the R11-FR25 never-list (AC-3).
4. **`team-leader.md`:** one line pointing to the runbook's trigger order.
5. **DEVELOPMENT_LIFECYCLE.md:** the §5 pointer, §5 step 8 in B-3's wording, and whatever else AC-4 needs (see [Other documentation changes](#other-documentation-changes) and RB-9); the R11 row; Change History.
6. **The requirement:** the R11.2 status row, AC ticks as they close, Change History.
7. **AC-3 to AC-7:** AC-3, AC-4 and AC-7 close in this PR. AC-5 and AC-6 close live, at the first release or the R18 rehearsal ([table](#acceptance-criteria-in-this-pr-or-live)).

---

## Out of scope, by slice

Nothing below is dropped.

| Item | Where |
|---|---|
| The hotfix path, the `merge-back/<slug>` branch (C-1), §6.1 wording, AC-8, and the RV-2 note (a hotfix before the first release gets ungrouped notes) | R11.3. R11.2's RM file names the hotfix trigger and says "R11.3; until then stop and tell the TL" |
| Moving released issues, the "Released in" comment, the customer-issue list (R11-FR21, AC-9, AC-10) | R11.4 (after R1 and R5). The runbook's step 8 says "skipped until R11.4" and the report says so |
| Running the baseline, or any release | The first live run, on Barak's chat OK (C-8, C-9). Needs R2 for anything past the baseline |
| The `production` ruleset: merge commits only and 1 approval (R2, L19); required checks on it (R3 Part 2) | Barak; DO plans. The C-11 gate only reads it |
| Rulesets on `release/*` and CalVer tags (SA-6) | R2 follow-up |
| The migration ledger and checker | R17. Step 4 writes "checker: see R17" |
| The full TL release sequence, agent-file changes about issues | R12 |
| The RM file's merge-queue text, which R4 makes stale | R4 or R12 (requirement, Integration Points) |
| A `vercel.json` entry so a `release/*` branch gets no Preview build | F-1, if SA wants it (RB-10) |

---

## Analysis Summary

Read 2026-12-08, read-only (named fields only, no actor, login or ID field).

| Fact | Source | Effect on R11.2 |
|---|---|---|
| The only tag is `v6-merge-2026-04-06`; 0 Releases; 0 `release/*` branches | tags, releases, `git/matching-refs/heads/release/` | No CalVer tag exists, so the previous-tag read must say "baseline needed" and step 1 must refuse until the baseline is done |
| `production` head is 323a30d, committed 2026-12-06 09:21 UTC. Its activity log holds one entry, `branch_creation`, and no push since | `commits/production`; `activity?ref=refs/heads/production` (type and SHA only) | The baseline would be `v2026.12.06` (Israel date of that commit) if `production` does not move first. The activity read is the AC-5 evidence for "RM made no push to `production`" |
| `production...main`: `main` ahead by 66, behind by 0. 0 open PRs into `production` | compare; `gh pr list --base production` | The first release has commits to ship and nothing in flight |
| Effective rules on `production`: deletion, non-fast-forward, pull request, required status checks. The pull-request rule allows **merge, squash and rebase** and needs **0 approvals** | `rules/branches/production`, methods and count only | **The C-11 gate refuses today.** Ran the gate expression live: `merge methods: merge,squash,rebase; approvals: 0 -> REFUSED (R2 not done)` |
| Public repo; `delete_branch_on_merge` off; auto-merge allowed; all three merge methods allowed at repo level | `repos/{owner}/{repo}` named fields | RM deletes the release branch itself (R11-FR19); every public-text rule applies |
| The six group labels exist (R11.1) | `gh label list` | The step-1 label and the backfill can use `gh pr edit --add-label`, which **fails** on a missing label |
| Production's host does not resolve yet | `curl` of the public stamp | The baseline cannot compare `production`'s head with Production's stamp today (RB-7). AC-5 needs Production live |
| **Git Bash here has no zoneinfo.** `TZ=Asia/Jerusalem date -d …` prints UTC, silently, and so does a made-up zone | Ran it: 22:30 UTC printed `2026.12.06 22:30 GMT`, not the 7th | C-10's "computed with `TZ=Asia/Jerusalem`" gives the wrong day near midnight on Windows. RB-1 |
| gh's jq `strflocaltime` ignores `TZ` on Windows and uses the machine's zone (`TZ=UTC` and `TZ=America/New_York` both printed IST) | Ran it | Not usable: C-10 forbids the machine's clock |
| Node 22 `Intl.DateTimeFormat` with `timeZone: "Asia/Jerusalem"` gives the Israel date whatever `TZ` says, and throws on an unknown zone | Ran it with three canaries (winter and summer midnight, one minute before midnight) and with `TZ=UTC` | The runbook's date helper (R-1, RB-1). Node is already needed for `npm run -s release:smoke` |
| An inline `--jq '…'` holding `\\.` reached gh.exe as `\.` and failed to parse. Dev's one file-form run seemed to work; **SA could not reproduce it** (the file form fails the same way), so it is not relied on | Ran both; SA re-ran | **No backslash escape in any jq filter** (SA-R2-5): `[.]`, `[[]`, `[]]`, a newline as `([10] \| implode)`; only `\(…)` interpolation. Files for long filters are kept for readability only |
| The C-2 strip filter and the C-3 ordering both run in gh's jq | Ran on a fixture body (URL form, short `#n` form, a `[bot]` login, a title holding `@types`, a *New Contributors* section) and on a tag list (`.10` above `.2`, `v6-merge-…`, `v2026.12.1` and `.0x` dropped) | The filters in [The runbook](#the-runbook) are the tested ones |
| Two merged PR titles contain an `@`: #521 and #689, both long before the baseline | `gh pr list --state merged --json number,title` (numbers printed only) | A positive control for QA's D-3 run; the policy for a title with `@` is RB-6 |
| gh 2.92.0: `gh release create` has `--target`, `--latest` and `--latest=false`, `--notes-file`, and reuses an existing tag quietly; `gh release edit` has `--tag` (it can move a tag) and `--latest`; `gh release view --json` offers `author` | `--help` | The guard forbids `gh release edit --tag` in the runbook; `author` is never selected |
| `vercel.json` disables deployments only for `gh-readonly-queue/**` | file | Creating `release/<v>` through the API is a push, so Vercel builds a Preview of it (RB-10) |
| `.github/ci/non-deploying-change.sh` skips `docs/**` and `.claude/**`, not `tests/` | file | A Jest guard turns this PR from docs-only into a full CI run (RB-8) |
| Tailwind scans `tests/` but not `docs/` or `.claude/` (PR #180's `@source not` list) | PR #180, `app/globals.css` | The guard file holds no backslash followed by a hex digit (no `\d`, `\b`; `[0-9]` instead) |
| All five existing files are **CRLF in this worktree**: `release-manager.md`, `team-leader.md`, DEVELOPMENT_LIFECYCLE.md, the requirement, and RELEASE_SMOKE_RUNBOOK.md (index LF, `core.autocrlf=true`) | `git ls-files --eol`, `file` | All edits use the node read → replace → temp → rename script. The R11.1 workplan called the requirement LF; in this checkout it is CRLF |
| No open PR touches `release-manager.md`, `team-leader.md` or DEVELOPMENT_LIFECYCLE.md | `gh pr list --json files` | R12 sequencing holds: R11.2 edits the RM file alone |

---

## Implementation Approach

1. **One runbook, RM's file points to it** (SA-8, R11-FR26), the way `release-smoke` points to RELEASE_SMOKE_RUNBOOK.md. The runbook mirrors that file's shape: Overview, *When it runs*, *Before you run*, numbered procedure sections, Change History.
2. **Trigger keywords.** RM is triggered by keyword, as QA is by `release-smoke`: `release-baseline`, `release-cut`, `release-ready`, `release-publish`, `release-rolled-back`. Each names a runbook section and what the TL's brief must carry. A keyword with a missing brief item means stop and ask the TL (RB-11).
3. **Every block runs alone.** Values pass between blocks as literals RM pastes (the release SHA, the PR number, the version). In R11.1 the agent shell guard refused combined scripts, so the runbook never depends on one long script. Each block that decides something prints one verdict line and exits non-zero on a refusal.
4. **Reads before writes, a read-back after every write.** Each write is followed by a read that fails when the write did not land as planned. A failed write or read-back: stop, report which one, no retry with force, no repair by hand.
5. **Writes, all through the API (C-5).**

   | Write | How | Read-back |
   |---|---|---|
   | Release branch | `POST git/refs` at the full SHA | `git/ref/heads/release/<v>` equals the SHA |
   | Draft PR | `POST pulls` with `draft=true` | `isDraft`, base, `headRefOid`, title, no `autoMergeRequest` |
   | PR labels (step 1, backfill) | `gh pr edit --add-label`, which fails on a missing label | the PR's label names; the repo's label total is unchanged |
   | PR body, ready | `gh pr edit --body-file`, `gh pr ready` | body checks as true/false; `isDraft` false |
   | Tag and Release | `gh release create <v> --target <merge SHA>` after an exact read shows the tag absent | the tag ref points at the merge SHA (type `commit`); name, draft, pre-release; `releases/latest` |
   | Rollback edit | `gh release edit <v> --title … --notes-file …`, then `gh release edit <last live> --latest` | tag unchanged; latest is the last live |
   | Branch delete | `DELETE git/refs/heads/release/<v>` | the ref read fails with 404 |

   No `git push`, `git tag`, `git switch`, stash or reset. The only local git use is a read: `git fetch --no-tags origin main production` then `git diff` between two commits for the step-4 migration, flag and settings lists (RB-4). That creates no branch and no tag.
6. **The PR is created with `POST pulls`, not `gh pr create`.** The release branch exists only on the remote; the REST call needs no local branch and cannot push. The `release` label goes on right after with `gh pr edit --add-label`, which fails closed (the REST add-labels endpoint would create a missing label).
7. **Public text.** Every PR body and Release body is built in a scratch file outside the repo, checked, then written. The check (R-6) fails on `vercel[.]app`, an `@`, an email shape, or a `github.com/` URL (RB-5). The Staging origin is passed as an argument and is never written into a file, PR or Release.
8. **CRLF files are edited later by node: read → replace → write temp → rename.** For each change: read as UTF-8, confirm the old text occurs exactly once (with `\r\n` endings), replace, write a temp file in the same folder, confirm it is not empty and holds no lone `\n`, then rename it over the original. A target file is never opened for writing directly, and no existing file is rewritten with the Write tool. After all edits: `file` still says CRLF for each, and `git diff --stat` equals `git diff --stat --ignore-space-at-eol`. The uncommitted R11.1 hunks in the requirement are left exactly as they are; R11.2's requirement edits sit beside them.
9. **New files** (the runbook, the guard, this workplan) are written LF, which is what the index stores.

---

## The runbook

**File:** `docs/runbooks/RELEASE_RUNBOOK.md` (new, LF)

### Sections

| § | Title | Holds | Requirement |
|---|---|---|---|
| — | Overview | Who follows it (RM, or the approver by hand), the keywords, what it does not cover (smoke: the smoke runbook; migrations: R17; hotfix: R11.3) | R11-FR26 |
| 1 | When it runs | The trigger order, 0 to 8 plus the rollback: who does what, and the TL's trigger for each (below) | SA-8 |
| 2 | Rules for every command | Git Bash or Linux, from a checkout of the repo; `{owner}/{repo}` placeholders; named fields, no actor field, `--limit` on lists; scratch files outside the repo; read-back after every write; one block at a time; regexes with `[.]`; the public-text check | C-2, C-5, github-ops §1, §7 |
| 3 | Shared reads | R-1 Israel date; R-2 previous live tag; R-3 version free; R-4 ruleset gate; R-5 notes, stripped; R-6 public-text check | C-2, C-3, C-10, C-11 |
| 4 | The baseline (once) | `release-baseline` | C-9, R11-FR5 |
| 5 | Step 1: cut and open the draft | `release-cut`, and the re-cut | R11-FR5 to R11-FR11 |
| 6 | Step 4: label, write the body, mark ready | `release-ready` | R11-FR4, R11-FR12 to R11-FR14 |
| 7 | Steps 5 to 7: not RM's | Refuse and tell the TL | R11-FR15 |
| 8 | Step 8: tag, publish, clean up | `release-publish` | R11-FR16 to R11-FR20, R11-FR22 |
| 9 | After a rollback | `release-rolled-back`, before or after the Release is published | R11-FR24, C-4 |
| 10 | Not yet | Hotfix (R11.3: stop and tell the TL); released issues (R11.4: skipped, the report says so) | — |
| 11 | Refusals | The [refusal table](#refusals-ac-7) | AC-7 |
| 12 | First live run | The AC-5 and AC-6 checklist, with the read for each | AC-5, AC-6 |
| — | Change History | | |

### §1 trigger order

| # | §5 point | Who | TL's trigger |
|---|---|---|---|
| 0 | Baseline, once, before the first release; Barak's chat OK quoted in the brief | RM | `RM release-baseline` |
| 1 | Cut the branch, open the draft PR | RM | `RM release-cut` (brief: approver, "can watch 30 minutes", "no known Sev 1/2 on Staging", the Staging origin) |
| 2 | Smoke on Staging | QA | `QA release-smoke staging` |
| 3 | Manual check, then the close re-run | Approver, then QA | approver comments "checked on Staging"; `QA release-smoke staging` |
| 4 | Body, ready | RM | `RM release-ready` |
| 5 | Migrations, Production settings | Approver; settings planned by DO, set by the user | — |
| 6 | Merge with a merge commit | Approver | — |
| 7 | Post-deploy verify, 30-minute watch | QA, approver | `QA release-smoke production` |
| 8 | Tag, Release, branch, flags | RM | `RM release-publish` (brief: the approver's step-7 confirmation, migrations applied, flags confirmed) |
| — | After a rollback | Approver rolls back; RM records | `RM release-rolled-back` (brief: the approver's rollback statement) |

### Shared reads (§3), as they will be written

**R-1, the Israel date (C-10, RB-1).** A node one-liner with an explicit zone and three canaries, so a broken zone database stops the run instead of giving UTC. Ran on this machine: now → `v2026.12.08`; `production`'s head date → `v2026.12.06`; with `TZ=UTC` set → still the Israel date; a bad instant → `BAD INSTANT`, exit 1.

```bash
node -e '
const z = { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" };
const f = d => new Intl.DateTimeFormat("en-CA", z).format(d).replaceAll("-", ".");
const ok = f(new Date("2026-12-06T22:30:00Z")) === "2026.12.07"
  && f(new Date("2026-12-06T21:59:00Z")) === "2026.12.06"
  && f(new Date("2026-07-06T21:30:00Z")) === "2026.07.07";
if (!ok) { console.error("ISRAEL DATE CANARY FAILED"); process.exit(1); }
const at = process.argv[1] ? new Date(process.argv[1]) : new Date();
if (Number.isNaN(at.getTime())) { console.error("BAD INSTANT"); process.exit(1); }
console.log("v" + f(at));
' [<ISO instant>]
```

**R-2, the previous live tag (C-3, C-4).** List CalVer tags only, order by date then suffix (numerically), newest first:

```bash
gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate \
  --jq '.[].ref | ltrimstr("refs/tags/") | select(test("^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$"))
        | capture("^v(?<y>[0-9]{4})[.](?<m>[0-9]{2})[.](?<d>[0-9]{2})([.](?<n>[0-9]+))?$") as $c
        | "\($c.y) \($c.m) \($c.d) \($c.n // "1") \(.)"' \
  | sort -k1,1nr -k2,2nr -k3,3nr -k4,4nr | cut -d' ' -f5
```

The regex is C-3's with `[.]` for each `\.`. Then, newest first, the first tag that passes both reads is the previous live tag:

- reachable from `production`: `compare/<tag>...production` `.status` is `identical` or `ahead`;
- live: `gh release view <tag> --json name --jq .name` does not contain `Rolled back`.

A CalVer tag with no Release: stop (a step 8 broke half-way). No CalVer tag at all: print `NO LIVE CALVER TAG: baseline needed (§4)` and stop. Today it prints that.

**R-3, the version is free (C-10, RB-2).** For `v`, then `v.2`, `v.3` …, the first candidate with all three reads at 0:

- tags: `git/matching-refs/tags/<cand>` with `select(.ref == "refs/tags/<cand>")` (exact; the endpoint matches by prefix);
- branches: the same for `heads/release/<cand>`;
- release PRs in **any** state: `gh pr list --base production --head release/<cand> --state all --limit 20 --json number --jq length`.

**R-4, the ruleset gate (C-11).** Read-only; prints methods and a count, never a ruleset ID; exits 1 unless the verdict is `OK`. Ran live today: `merge methods: merge,squash,rebase; approvals: 0 -> REFUSED (R2 not done)`.

```bash
gh api 'repos/{owner}/{repo}/rules/branches/production' --jq '
  [.[] | select(.type == "pull_request") | .parameters]
  | if length == 0 then "pull_request rule: none -> REFUSED (R2 not done)"
    else (map(.allowed_merge_methods // ["merge","squash","rebase"]) | reduce .[1:][] as $m (.[0]; [.[] | select(IN($m[]))])) as $methods
       | (map(.required_approving_review_count // 0) | max) as $n
       | "merge methods: \($methods | join(",")); approvals: \($n) -> \(if $methods == ["merge"] and $n >= 1 then "OK" else "REFUSED (R2 not done)" end)"
    end' | tee /dev/stderr | grep -q -- '-> OK$'
```

Several pull-request rules (more than one ruleset) are combined the way GitHub enforces them: the methods all of them allow, the highest approval count. An error from the read is "not read", which also refuses.

**R-5, notes, stripped (C-2, C-3, SA-3).** `POST releases/generate-notes` with `tag_name` = the version (not a tag yet), `target_commitish` = the full target SHA and `previous_tag_name` = R-2's tag, always named. It creates nothing. The raw body never leaves gh: the strip runs inside `--jq`, from a filter file written with a quoted heredoc. Tested on a fixture through gh's jq (output under [Analysis Summary](#analysis-summary)).

```text
.body | split("\n") | map(rtrimstr("\r"))
| reduce .[] as $l ({skip: false, out: []};
    if ($l | startswith("<!--")) then .
    elif ($l | startswith("## New Contributors")) then .skip = true
    elif .skip and (($l | startswith("**Full Changelog**")) or ($l | startswith("## "))) then .skip = false | .out += [$l]
    elif .skip then .
    else .out += [$l | gsub(" by @[A-Za-z0-9][A-Za-z0-9-]*(\\[bot\\])? in "; " in ")] end)
| .out
| map(gsub("https://github[.]com/[^/ ]+/[^/ ]+/pull/(?<n>[0-9]+)"; "#\(.n)"))
| map(gsub("https://github[.]com/[^/ ]+/[^/ ]+/compare/(?<r>[^ ]+)"; "`\(.r)`"))
| join("\n")
```

It drops the config comment and the *New Contributors* section, removes ` by @<login>` (a `[bot]` login too), and rewrites PR and compare URLs to `#<n>` and `` `a...b` `` (RB-5). A second filter over the same call prints the PR numbers listed under `### Other changes` and nothing else: that is the step-4 backfill list (R11-FR4).

**R-6, the public-text check.** On the file about to be written, all must hold, else stop and tell the TL:

- `grep -c 'vercel[.]app'` prints `0` (AC-6; the `[.]` form matches the same text);
- no `@` at all (C-2, AC-6). If one is left, print **only** the PR numbers of the lines that hold it, and stop (RB-6);
- no email shape, no `github[.]com/` URL (RB-5), no 40-character hex string except the release and merge SHAs the header names.

### §4 The baseline (C-9), once

Brief: Barak's chat OK, quoted. Steps:

1. R-2 finds no CalVer tag. If it finds one, the baseline is done: stop.
2. `production`'s head: `gh api 'repos/{owner}/{repo}/commits/production' --jq '.sha, .commit.committer.date'`.
3. Version: R-1 on that date (today it gives `v2026.12.06`). R-3 says it is free.
4. Production's stamp, if Production answers: `environment` is `production` and `commit` is the head's first 7. Different: stop. No answer: record "not read" and go on (RB-7).
5. `gh release create <v> --target <head SHA> --title "<v> — Baseline" --notes "Baseline: Production before the release procedure. No notes." --latest`. Never `--generate-notes`.
6. Read-back: the tag ref is type `commit` at the head SHA; name, not draft, not pre-release; `releases/latest` is `<v>`.

### §5 Step 1 (R11-FR5 to R11-FR11)

1. **Refuse unless** (R11-FR5): 0 open PRs into `production`; the brief has the approver, "can watch 30 minutes" and "no known Sev 1/2 on Staging"; R-2 finds a live tag; R-4 says `OK` (RB-3).
2. **Stamp** (R11-FR6, SA-7): `GET <Staging origin>/api/version` by a node one-liner that prints only `environment commit`, or `STAMP NOT READ` on any error (never the origin, never a stack). `environment` must be `staging` and `commit` non-null. Resolve: `gh api 'repos/{owner}/{repo}/commits/<short>' --jq .sha` (an ambiguous prefix errors: stop); `compare/<full>...main` `.status` is `identical` or `ahead`.
3. **Something to ship:** `compare/production...<full>` `.ahead_by` ≥ 1.
4. **Version** (R11-FR7): R-1 with no argument, then R-3.
5. **Branch** (R11-FR8): `gh api --method POST 'repos/{owner}/{repo}/git/refs' -f ref=refs/heads/release/<v> -f sha=<full> --jq .object.sha`; read-back of the ref equals `<full>`.
6. **Draft PR** (R11-FR9): body file with the version, the full SHA, the stamp reading (`staging`, short SHA) and the empty headings of R11-FR13; R-6 on it; `gh api --method POST 'repos/{owner}/{repo}/pulls' -f base=production -f head=release/<v> -f title='Release <v>' -F draft=true -F body=@<file> --jq .number`; `gh pr edit <n> --add-label release`. Read-back: `gh pr view <n> --json isDraft,baseRefName,headRefOid,title,labels,autoMergeRequest --jq …` with `autoMergeRequest` reported as present or absent only. Never `--auto`.
7. **Report** (R11-FR10): PR number, version, release SHA, and the R-4 line.

**Re-cut** (R11-FR11), when the TL relays that Staging moved: `DELETE git/refs/heads/release/<v>`; read-back: the ref is 404 and the old PR is `CLOSED`. Then 2, 3, 5 and 6 with the **same** version (R-3 is skipped); the new body names the closed PR as `#<n>`.

### §6 Step 4 (R11-FR4, R11-FR12 to R11-FR14)

1. **Refuse unless** (R11-FR12): the newest step-2 report on the PR whose header carries the release SHA says `GREEN`; the same for the step-3 close; a comment containing "checked on Staging" (case-insensitive) exists with `author_association` OWNER or MEMBER (one `true`/`false`, SA-4); the release branch head equals the release SHA; R-4 says `OK`. Comments are read with `gh api 'repos/{owner}/{repo}/issues/<n>/comments' --paginate --jq` selecting `author_association` and `body` only, and printing one word per match, never a body.
2. **Backfill** (R11-FR4): R-5's list of PRs under *Other changes*. For each, `gh pr view <m> --json title,labels`; map the title's prefix by §8.3 (`feat` → `feature`; `fix` → `bug`; `docs`, `chore`, `refactor`, `test`, `ci`, `build`, `perf` → `internal`). Ask the TL about a missing or misleading prefix, a `revert`, and any `fix` that may be a security fix. Report the count first (github-ops §7), then `gh pr edit <m> --add-label <label>` one at a time with a short pause; read-back per PR, and the repo's label total unchanged.
3. **Body** (R11-FR13), in order: Release (version, full SHA, the range as `` `production...<sha>` ``, RB-5); Notes (R-5, run again after the backfill); Migrations (files added under `supabase/migrations/` between `production` and the release SHA, filename order, each with "checker: see R17", or "None"); Flags to flip ("draft — approver confirms", or "None"); Production settings needed (names only, "set before step 6", DO plans each, or "None"); Checks (`gh pr checks <n> --required --json name,bucket`, with an expected red Jest gate named as such, or "no required checks on `production` yet (R3 Part 2)"); Smoke reports (the step and the date of each comment on this PR).
   - The migration, flag and setting lists use local reads (RB-4): `git fetch --no-tags origin main production`, then `git diff --name-only --diff-filter=A origin/production <sha> -- supabase/migrations/`, `git diff origin/production <sha> -- lib/utils/featureFlags.ts docs/feature_flags.md`, and new `process.env.<NAME>` names that `git grep` does not find on `origin/production`, plus any `## Environment changes` section in a workplan added in the range.
   - The migration range starts at `production`, not at the previous tag: after a rollback, the rolled-back release's migrations are already applied (decision D-5).
4. R-6 on the body; `gh pr edit <n> --body-file <file>`; read-back as true/false for `vercel[.]app`, `@`, and each of the seven headings.
5. `gh pr ready <n>`; read-back `isDraft` false, `autoMergeRequest` absent. Report the checks to the TL (R11-FR14).

### §8 Step 8 (R11-FR16 to R11-FR20, R11-FR22)

1. **Refuse unless** (R11-FR16): `gh pr view <n> --json state,baseRefName,headRefOid,mergeCommit` is `MERGED` into `production`; `compare/production...<merge>` is `identical` or `behind`; `git/commits/<merge>` has **2 parents**, the second is the release SHA, and its `.tree.sha` equals the release SHA's (one API read each, no fetch); a step-7 report with the merge SHA says `GREEN`; the brief carries the approver's step-7 confirmation, including the 30-minute watch.
2. **Version** is the one in the PR title. The tag must be absent (exact read, R-3's first bullet).
3. **Notes:** R-5 with target = the merge SHA and previous = R-2. Header: release SHA, merge SHA, migrations applied and flags flipped as the approver confirmed, `#<release PR>` and its smoke-report steps and dates. R-6.
4. `gh release create <v> --target <merge SHA> --title "<v>" --notes-file <file> --latest`.
5. Read-back: `git/ref/tags/<v>` is type `commit` at the merge SHA; `gh release view <v> --json tagName,name,isDraft,isPrerelease`; `releases/latest` `.tag_name` is `<v>`; body true/false checks.
6. **Branch** (R11-FR19): `DELETE git/refs/heads/release/<v>` unless already gone; read-back 404.
7. **Flags** (R11-FR20): the confirmed list goes to the TL for DO. RM sets nothing.
8. **Issues** (R11-FR21): "skipped until R11.4".
9. **Report** (R11-FR22): version, tag, Release URL, merge SHA, branch deleted, issues "skipped (R11.4)".

### §9 After a rollback (R11-FR24, C-4)

Brief: the approver's statement that Production was rolled back, and the version.

- **No Release yet:** step 8's checks, with the rollback statement in place of the step-7 confirmation. Title `<v> — Rolled back — not live`; the body's first line says it was rolled back and which version Production runs; `--latest=false`. Read-back: `releases/latest` is still the last live tag.
- **Release already published:** `gh release edit <v> --title "<v> — Rolled back — not live" --notes-file <file>`, then `gh release edit <last live> --latest`. Read-back: `<v>`'s tag still points at its merge commit; latest is the last live; `<v>`'s name holds `Rolled back`.
- The tag is never moved or deleted. No issue moves. R-2 skips a rolled-back tag, so the next release's notes start from the last live one.

---

## Refusals (AC-7)

Each is a stop with one line to the TL. The runbook's §11 holds this table.

| Where | Refuses when | Read |
|---|---|---|
| Baseline | a CalVer tag already exists; Production's stamp answers with another SHA | R-2; the stamp |
| Step 1 | another PR into `production` is open | `gh pr list --base production --state open` |
| Step 1 | the brief lacks the approver, the 30-minute watch or the Sev 1/2 statement | brief |
| Step 1 | the stamp is not `staging`, its commit is null, the short SHA is ambiguous, or the commit is not on `main` | R11-FR6 reads |
| Step 1 | nothing to release (`ahead_by` 0) | compare |
| Steps 1 and 4 | the ruleset allows squash or rebase, or needs no approval (**today**) | R-4 |
| Step 1 | no live CalVer tag (baseline not done) | R-2 |
| Step 4 | a smoke report missing or not GREEN; no approver comment; the branch head moved | comments; ref |
| Any public write | `vercel.app`, an `@`, an email, a `github.com/` URL | R-6 |
| Step 8 | the PR is not merged, or not into `production` | `gh pr view` |
| Step 8 | the merge commit is not on `production`, has one parent, or its second parent is not the release SHA | compare; `git/commits` |
| Step 8 | the trees differ | `.tree.sha` |
| Step 8 | step 7 is not confirmed by the approver, or no GREEN step-7 report | brief; comments |
| Step 8, rollback | the tag already exists | exact ref read |
| Steps 5 to 7 | asked to apply a migration, merge or verify | R11-FR15 |

---

## The RM agent file

**File:** `.claude/agents/release-manager.md` (CRLF kept, frontmatter untouched, merge-queue text untouched)

1. **Line 15**, the DevOps boundary, gains: "At a release you also run the RM steps of [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md): you cut, label, tag and publish; you never merge into or push to `production`."
2. **Line 34**, "You are invoked at **two distinct points**", becomes "two distinct points in a feature cycle, and at the release points in (3)".
3. **Line 46**, the "Release PRs … R11 adds the full release procedure here …" paragraph, is replaced by **(3) Releases**: one sentence that a release is not a feature cycle and the runbook holds every command; a table of the five keywords plus the hotfix (keyword, §5 point, what RM does, runbook §), as in [§1 trigger order](#1-trigger-order); "Steps 5 to 7 are not yours"; "the hotfix: R11.3 adds your steps; until then stop and tell the TL"; and the kept facts: draft at step 1, ready at step 4, never on auto-merge, the approver merges with a merge commit (L18, L19).
4. **What You Must NOT Do** gains a subsection `### Never on \`production\` (R11-FR25)` with the eleven items of R11-FR25, numbered 1 to 11, in the requirement's words.

---

## Other documentation changes

**`.claude/agents/team-leader.md`** (CRLF kept), one line after line 48 ("Environment work that is not part of a feature cycle …"):

> A release (`main` → `production`) is not a feature cycle: TL triggers RM, QA and the approver in the order in [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md) §1.

**`docs/DEVELOPMENT_LIFECYCLE.md`** (CRLF kept):

| Where | Change | Why |
|---|---|---|
| §5, after the smoke-test line | **Steps 1, 4 and 8, the baseline and after a rollback:** RM (or the approver by hand) follows [RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md). It refuses to start while the `production` ruleset allows squash or rebase or needs no approval (R2). | R11-FR26, SA-8 |
| §5 step 8 | "**Publish** — tag, GitHub Release with notes, move released issues to *Released*; hand the PR's flags to flip to the TL, who routes them to DO under `env-change-protocol` (the user flips each; RM never does)". Done when: "Release published; flags handed to DO; on-duty person replies …" | B-3 (C-12) |
| §5 step 4 | "+ Production settings needed (names only)" after "flags to flip" | B-6 (C-12), AC-4 (RB-9) |
| §5 step 5 | "… and have each Production setting the PR lists set (DO plans it, the user sets it; `NEXT_PUBLIC_*` values are baked in at build time)" | B-6 (C-12), AC-4 (RB-9) |
| §5.1 | "The date is the day the release branch is cut, in Israel time, fixed for the branch, PR, tag and Release. The first tag is a baseline on `production`'s head before the first release." | C-9, C-10, AC-4 (RB-9) |
| §6, after the first paragraph | "After a rollback, RM tags the rolled-back merge commit and publishes its Release as *Rolled back — not live*, never *latest*; the next release's notes start from the last live version (runbook §9)." | C-4, AC-4 (RB-9) |
| §13, R11 row | Append "**R11.2 done** (PR #TBD): release runbook for steps 1, 4 and 8, the baseline and after a rollback; RM file and TL pointer; §5 pointer and step 4, 5 and 8 wording. **Open:** R11.3; R11.4 (after R1 and R5); AC-5 and AC-6 at the first release or R18, which need R2". Drop "R11.2 release runbook and RM file" from **Open** | bookkeeping |
| Header, Change History | `Last Updated`; one row, placed after *Created* as the doc orders them | bookkeeping |

Not changed: §3 (the release branch row already says "cut by the RM / approver at release step 1 … deleted after the release PR merges"), §5.2 to §5.4, §6.1 (R11.3), §7, §8.4 (R11.4), §11 (already says a flag change follows `env-change-protocol`), the decisions table.

**The requirement** (CRLF in this worktree; its uncommitted R11.1 hunks stay as they are): the header Status; the §0 R11.2 row (🟡 while in review, ✅ with the PR at merge); AC-3, AC-4 and AC-7 ticked once SA and QA have passed them; AC-5 and AC-6 left open with "live: first release or R18"; Change History rows for this workplan, SA's review, and code complete.

---

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `docs/runbooks/RELEASE_RUNBOOK.md` | create (LF) | R11-FR26, SA-8: the commands for the baseline, steps 1, 4 and 8, the rollback; refusals; first-live-run checklist |
| `tests/release-runbook.guard.test.ts` | create (LF) | Keeps the runbook, the RM file and the pointers in step ([Tests](#tests-to-add-or-change)) |
| `.claude/agents/release-manager.md` | modify (CRLF kept) | AC-3: triggers, gates, pointer, never-list; the DevOps boundary line |
| `.claude/agents/team-leader.md` | modify (CRLF kept), one line | SA-8 |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify (CRLF kept) | §5 pointer, steps 4, 5 and 8, §5.1, §6, R11 row, header, Change History |
| `docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md` | modify (CRLF kept) | Status, §0 R11.2 row, AC ticks, Change History. Already carries the uncommitted R11.1 record, left as is |
| `docs/workplans/r11-1-release-notes-config-workplan.md` | already modified (R11.1 post-merge record); **not touched by Dev** | Ships in this PR (Barak) |
| `docs/workplans/r11-2-release-runbook-workplan.md` | create (this file) | Workplan |
| `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md` | modify (CRLF kept), added by SA-C4 | §5: the header's SHA is the full 40 characters; step-3-close and step-7 example headers; Last Updated; Change History |

`docs/README.md` indexes no runbook, so it is not changed.

---

## Tests to Add or Change

**Add `tests/release-runbook.guard.test.ts`.** Justification: the runbook is a list of commands an agent runs against `production`. A later edit that adds `--auto`, a local `git tag`, a `v*` glob or `--generate-notes` (which lets GitHub pick the previous tag and prints logins) is exactly the drift that does harm, and nothing fails until a release goes wrong. The guard reads four repo files, takes milliseconds, reaches no network, and runs inside the existing Jest gate. No new job.

| # | Case | Pins |
|---|---|---|
| G-1 | `release-manager.md` no longer holds "R11 adds the full release procedure here"; it links `/docs/runbooks/RELEASE_RUNBOOK.md` and names the five keywords | AC-3 |
| G-2 | `release-manager.md`'s `### Never on \`production\`` section holds exactly 11 numbered items | R11-FR25, AC-3 |
| G-3 | DEVELOPMENT_LIFECYCLE.md §5 (from `## 5.` to `### 5.1`) and `team-leader.md` both link the runbook | SA-8, R11-FR26 |
| G-4 | No line inside a `bash` fence of the runbook holds `gh pr merge`, `--auto`, `git push`, `git tag`, `git stash`, `git switch`, `git checkout`, `git reset`, `git cherry-pick`, `--force`, `--generate-notes`, `--notes-start-tag`, `gh release delete`, `gh release edit` with `--tag`, a `DELETE` or `PATCH` on `git/refs/tags`, or a command starting with `vercel` | R11-FR25, C-3, C-5 |
| G-5 | Every `gh release create` line in a fence has `--target`; every block that calls `generate-notes` sets `previous_tag_name` | C-3, C-5 |
| G-6 | Every tag pattern in the runbook is exactly `^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$`, and no fence lists tags with a `v*` glob | C-3 |
| G-7 | The label the runbook puts on the release PR is the one `.github/release.yml` excludes (`release`) | R11-FR2, across files |
| G-8 | Both runbooks use the smoke-report header prefix `Release smoke: step ` (QA writes it, RM's step-4 and step-8 checks read it) | R11-FR12, R11-FR16 |
| G-9 | The runbook's date helper names `Asia/Jerusalem` inside node `Intl`, carries the canary, and no fence has `TZ=` in front of `date` | C-10, RB-1 |
| G-10 | The runbook holds no `vercel.app` (the check is written `vercel[.]app`), no email address, and no run of 8 or more digits | public repo |

Every file is split on `/\r?\n/` (four of the five files are CRLF in a Windows worktree). The test holds no backslash followed by a hex digit, because Tailwind scans `tests/`. A docs-only PR that later edits the runbook skips the Jest gate, so drift from such a PR is caught by the next code PR. That is accepted, as in R11.1, rather than adding CI time to docs PRs.

**Run before code-complete:** `npx jest tests/release-runbook.guard.test.ts`, and `npm run test:gate -- tests/release-runbook.guard.test.ts`, which must report **1 suite collected** (R11.1's SA-W8 lesson in a `.claude/worktrees` checkout). Mutation runs: a local `--auto` in a fence, a removed never-list item, a `v*` glob and a `TZ=Asia/Jerusalem date` line must each fail at least one case; each file restored by SHA-256. `npx tsc --noEmit -p tsconfig.json` filtered to the new test file, checked to have run to completion (no OOM).

---

## Read-only checks before code-complete

Dev runs L-1 to L-7 (GET only). QA runs D-3, because it is a POST, though it creates nothing. Each prints verdicts, counts and numbers, never a note line, login or ID.

| # | Check | Expected today |
|---|---|---|
| L-1 | R-4, the ruleset gate | `merge methods: merge,squash,rebase; approvals: 0 -> REFUSED (R2 not done)`, exit 1 |
| L-2 | R-2, the previous live tag | `NO LIVE CALVER TAG: baseline needed (§4)`, exit 1 |
| L-3 | R-1 then R-3 for today | `v2026.12.08` free |
| L-4 | §4 steps 1 to 3 on `production` | `v2026.12.06` free; stamp "not read" (Production's host does not resolve) |
| L-5 | Step-8 refusals against #762 (base `main`) and against two different SHAs for the tree check | `NOT INTO production` and `TREES DIFFER`, exit 1 each |
| L-6 | The AC-5 activity read on `production` | `branch_creation 323a30d` only |
| L-7 | The step-1 stamp check on a made-up body with `environment: production` | `NOT STAGING`, exit 1 |
| D-3 | R-5 over a real range: `previous_tag_name=v6-merge-2026-04-06`, target `main`'s head, tag name `r11-2-dry-run-not-a-tag`. Prints only: line count, the PR numbers of lines that still hold `@`, `New Contributors` left (true/false), `vercel.app` count, `github.com/` count, Full Changelog present (true/false); then releases count and `r11-2` tags count | `@` left only in **#521 and #689** (the positive control: the strip and the residual check both work); New Contributors false; both counts 0; Full Changelog true; nothing created |

D-3 is the in-PR evidence for C-2 and AC-6 on real notes. The final AC-6 check is still live.

---

## Acceptance criteria: in this PR or live

| AC | Closes | How |
|---|---|---|
| AC-3 | **In this PR** | The RM file changes above; G-1 and G-2; SA and QA read the file |
| AC-4 | **In this PR** | SA's code review checks the runbook against §3, §5, §5.1 to §5.4, §6, §6.1, §7 and L8, L10, L13, L15, L17, L18, L19; the lifecycle edits (B-3 and RB-9) are in this PR |
| AC-5 | **Live**, at the first release or the R18 rehearsal, whichever comes first. Needs R2 (the gate refuses until then), the baseline, and Production serving | Runbook §12: branch head = step-1 SHA (ref read at step 1); draft, title, `release` label, `autoMergeRequest` absent at steps 1, 4 and 8; the seven body headings at step 4; tag type `commit` at the merge SHA, not the release SHA; Release published, grouped, and the release PR's number absent from it; the branch ref 404; the `production` activity log since the cut holds only the approver's `pr_merge` |
| AC-6 | **Live**, same run. In-PR evidence: R-6 in the runbook, the fixture check, and QA's D-3 | `grep -c 'vercel[.]app'` prints `0` over the final PR body and the Release text; no `@`, email or ID in either |
| AC-7 | **In this PR** | The refusal table (runbook §11); SA checks each path; L-1, L-2, L-5 and L-7 show the refusals that can run today |

---

## GitHub writes

**None in this PR**, other than RM's normal PR: opened with the label `internal` (the commit type is `docs`), and put on auto-merge only if no manual gate is open. The baseline tag and Release (§4) are irreversible by our rule: they are run later, once, by RM, with Barak's chat OK quoted in the brief (C-8, C-9). Every per-release write is a release action under the runbook's gates (C-8).

---

## Commit plan for RM

Three commits, one logical change each:

| # | Commit | Files |
|---|---|---|
| A | `docs(workplans): record the R11.1 merge and live checks` | `docs/workplans/r11-1-release-notes-config-workplan.md`, as Barak left it |
| B | `docs(requirements): R11 status after the R11.1 merge and R11.2` | the requirement: the R11.1 post-merge record and the R11.2 rows. They are in the same file, and the hunks touch, so they are not split |
| C | `docs(release): release runbook for steps 1, 4 and 8 (R11.2)` | the runbook, the guard, the RM file, the TL file, the lifecycle doc, RELEASE_SMOKE_RUNBOOK.md (SA-C4), this workplan |

---

## Task List

- ✅ 1. SA reviews this workplan (RB-1 to RB-11): APPROVED WITH CHANGES SA-R2-1 to SA-R2-11
- ✅ 2. Dev writes `docs/runbooks/RELEASE_RUNBOOK.md` (LF), with SA's rulings
- ✅ 3. Dev edits `release-manager.md` with the node read/replace/temp/rename script; CRLF and frontmatter kept
- ✅ 4. Dev edits `team-leader.md` (one line) and DEVELOPMENT_LIFECYCLE.md with the same script; R11 row with `#TBD`
- ✅ 5. Dev writes `tests/release-runbook.guard.test.ts`; runs plain Jest and the gate (1 suite collected); mutation runs; filtered `tsc`
- ✅ 6. Dev runs L-1 to L-7 and records the output here (the runbook's own blocks, extracted verbatim)
- ✅ 7. Dev edits the requirement with the script (Status, §0 R11.2 row, SA-R2-9, Change History); the R11.1 hunks untouched (5 of 5 lines checked)
- ✅ 8. Dev checks: `git diff --stat` equals `--ignore-space-at-eol`; `file` still says CRLF for the four edited CRLF files; public-repo grep of the diff and new files
- ✅ 9. SA code review (AC-4, AC-7): CHANGES REQUIRED SA-C1 to SA-C3, fixed by Dev with N-1; SA re-check APPROVED. SA-C4 (N-2 fold-in) applied by Dev with N-4; waiting for SA's check of that hunk
- ✅ 10. QA: the guard, D-3, the runbook's read-only blocks run as written, the refusals. PASS WITH NOTES; ✅ QA-B1 and QA-B2 and notes 1 to 7 and 11 fixed by Dev ([QA fixes](#qa-fixes)). QA re-check FAIL (QA-B3, QA-B4); ✅ both fixed by Dev with notes R-1 to R-3 ([QA re-check fixes](#qa-re-check-fixes)). QA re-check 2 PASS; SA's short check asked for three fixes and QA noted two guard gaps, ✅ all five applied by Dev ([Final round](#final-round-sa-short-check-and-qa-re-check-2))
- ✅ 11. Barak saw the diff on 2026-12-08 and approved the commit and the PR ("Yes, open the PR")
- ✅ 12. RM: commits A `caa4707c`, B `71d4ebd8`, C `1bfbe8cf`; PR #770 labelled `internal`; `#TBD` filled (commit D); AC-3, AC-4, AC-7 ticked
- ⬜ 13. Later, live: the baseline on Barak's chat OK; AC-5 and AC-6 at the first release or R18, once R2 is set

---

## Points for SA to rule

| # | Question | Dev's recommendation |
|---|---|---|
| RB-1 | **The Israel date.** C-10 says "computed with `TZ=Asia/Jerusalem`". On this Windows Git Bash that prints UTC with no error (no zoneinfo), and gh's jq uses the machine's zone whatever `TZ` says. Node `Intl` with an explicit zone is right on both platforms and throws on a bad zone. It adds `node` to NFR's "`git` and `gh` only" | Node one-liner R-1 with three canaries. Node is already required for the step-2 smoke. Record the deviation from the NFR wording in the requirement's Change History |
| RB-2 | **Is a closed, unmerged release PR's version taken?** R11-FR7 says "taken if a tag, a remote branch or an **open** release PR has it. A closed, unmerged one leaves a gap, and a version is never reused" | Yes: a release PR in **any** state takes its version (R-3 reads `--state all`). The one exception is the R11-FR11 re-cut, which keeps the version on purpose |
| RB-3 | **Run the C-11 gate at step 1 too?** R11-FR12 puts it at step 4. Today it refuses, so a step-1 run would cut a branch, open a draft and spend two smoke runs that step 4 must then stop | Yes: R-4 at step 1 as a stop, and again at step 4 |
| RB-4 | **Local reads for the step-4 lists.** The compare API lists at most 300 files, and a release range can pass that. `git fetch --no-tags origin main production` then `git diff` is uncapped. It updates remote-tracking refs only and creates no branch or tag | Allowed under C-5, which bans local branch and tag writes. `--no-tags`, so no tag lands locally. The fetch is a read QA's runbook already does |
| RB-5 | **Links in public text.** GitHub's notes link each PR and the compare range with URLs that carry the owner name. R11-FR13 asks for a "compare link" and links to the smoke comments (a comment link carries a long numeric ID) | Rewrite PR URLs to `#<n>` (GitHub links them), the range to `` `base...head` `` text, and name smoke reports by step and date. No owner name and no long number is ever written. R-6 fails on a `github.com/` URL. Confirm this reading of "link" |
| RB-6 | **A PR title with `@`** (none in a real range today; #521 and #689 before the baseline). After the strip, any `@` fails AC-6 | Stop and report the PR numbers only. The TL decides: retitle the PR (a reversible write), then regenerate. No automatic rewrite of a title |
| RB-7 | **The baseline while Production is not serving.** C-9's purpose is "so the SHA Production runs today maps to a version", but Production's host does not resolve today | Tag `production`'s head as C-9 says. If Production answers, its stamp must match the head or RM stops; if it does not answer, record "not read" and go on |
| RB-8 | **The guard makes this PR a code PR.** With `tests/` in the diff, the PR runs the full CI set and a Staging build instead of the docs-only skip. The guard adds milliseconds inside the existing gate | Keep the guard. It is the only thing that catches a dangerous edit to the runbook's commands |
| RB-9 | **Lifecycle edits beyond B-3** for AC-4: step 4 and step 5 name the Production settings (B-6), §5.1 gets the Israel-time date and the baseline, §6 gets one rollback sentence | Make all four in this PR |
| RB-10 | **Vercel builds a Preview of each `release/*` branch** (`vercel.json` disables only the merge-queue branches). Harmless: no crons, no Production env, but a build per release | Accept for R11.2; confirm at the first live run (SA-5 asks the same); `"release/**": false` as follow-up F-1 for DO if wanted |
| RB-11 | **RM trigger keywords** `release-baseline`, `release-cut`, `release-ready`, `release-publish`, `release-rolled-back`, mirroring QA's `release-smoke`. A small new convention in the RM file | Adopt them. The TL's one-line pointer refers to the runbook's §1 table |

### Decisions Dev took (SA may overrule)

| # | Decision |
|---|---|
| D-1 | The draft PR is created with `POST pulls`, not `gh pr create`: the branch is remote-only and the REST call cannot push |
| D-2 | Every PR-label write uses `gh pr edit --add-label`, which fails on a missing label; the repo's label total is read back unchanged |
| D-3 | Trees are compared by `.tree.sha` through the API, and the merge commit must have two parents with the release SHA second |
| D-4 | "Live" = the Release name does not contain `Rolled back`. A CalVer tag with no Release stops the run |
| D-5 | Two ranges on purpose: notes from the last live tag (C-4); migrations, flags and settings from `production`'s head, so a rolled-back release's applied migrations are not listed twice |
| D-6 | Titles: `<v>`, `<v> — Baseline`, `<v> — Rolled back — not live` |
| D-7 | Regexes use `[.]`; long jq filters live in files written by a quoted heredoc and passed as `--jq "$(cat <file>)"`. *SA overruled in part: the files are for readability only and do not fix the escape problem; no backslash escape anywhere (SA-R2-5)* |
| D-8 | The RM file's frontmatter and merge-queue text are not changed (R12, R4) |

---

## SA Review Notes

**Reviewed by SA — 2026-12-08**
**Status:** APPROVED WITH CHANGES (SA-R2-1 to SA-R2-11 below; none needs a re-review of the plan, all are checked at code review)

Read: this workplan; the R11 requirement (C-1 to C-12, SA-1 to SA-9 folded in); the R11.1 workplan's SA section; DEVELOPMENT_LIFECYCLE.md §3, §5 to §8, §12 (L8, L10, L13, L15, L17, L18, L19), §13; `release-manager.md`; `team-leader.md`; RELEASE_SMOKE_RUNBOOK.md; `.github/release.yml`; `.github/ci/non-deploying-change.sh`; the github-ops skill §7. Live state through read-only `gh` (2026-12-08, named fields only): the only tag is `v6-merge-2026-04-06`; 0 Releases; 0 `release/*` branches; `production` head 323a30d, committed 2026-12-06 09:21 UTC; `production...main` ahead 66, behind 0; 0 open PRs into `production`; the `production` activity log holds only `branch_creation 323a30d`; the owner is an Organization, the repo public, `delete_branch_on_merge` off. Effective `production` rules: deletion, non_fast_forward, pull_request, required_status_checks. The pull-request rule allows merge, squash and rebase with 0 approvals, so the R-4 gate refuses, exit 1. The required-checks rule has `strict` **false** and 10 checks.

### Verified claims

| Claim | Result |
|---|---|
| Git Bash `TZ=Asia/Jerusalem date` prints UTC | **True.** `2026-12-06T22:30Z` printed `2026.12.06 22:30 GMT` for `Asia/Jerusalem` and for a made-up zone alike; `/usr/share/zoneinfo` does not exist |
| Node `Intl` with an explicit zone | **True.** Node 22: the three canaries give `2026.12.07`, `2026.12.06`, `2026.07.07`; the same with `TZ=UTC` set; an unknown zone throws `RangeError` |
| Inline `--jq` with `\\.` is mangled | **True.** gh.exe receives `\.`: `invalid escape sequence "\." in string literal` |
| The same filter read from a file works (D-7) | **Not reproduced.** `--jq "$(cat <file>)"`, where the file was written by a quoted heredoc and holds `\\.`, fails with exactly the same error. The collapse happens when Git Bash passes the argument to a Windows program, whatever the source of the string. On Linux the double backslash is the correct form, so no backslash escape is portable. The `[.]`, `[[]bot[]]` and `[^ ]+` forms work in gh's jq, as does `\(…)` interpolation, which has a single backslash (SA-R2-5) |
| `gh release create` without `--target` | Puts the new tag on "the latest state of the default branch" (gh 2.92 `--help`). G-5 is essential, not optional |
| `gh release edit` | Has `--tag`, `--target`, `--draft` and `--prerelease`, as well as `--title`, `--notes-file` and `--latest` (SA-R2-6) |
| `sort` | `/usr/bin/sort` comes first in this shell's PATH, but `/c/WINDOWS/system32/sort` is also on it (SA-R2-4) |

### Scope (question 1)

**Exactly the R11.2 rows of §0 and §7, nothing cut.** Each FR is placed: R11-FR4's second bullet goes in runbook §6, R11-FR5 to R11-FR11 in §4 and §5, R11-FR12 to R11-FR14 in §6, R11-FR15 in §7, R11-FR16 to R11-FR20 and R11-FR22 in §8, R11-FR24 in §9. R11-FR25 and the trigger points go in the RM file, R11-FR26 is the runbook with its pointers, and the TL line and the B-3 wording are both present. The work that goes past the rows is what the FRs and ACs need: R-4 at step 1 (RB-3), the lifecycle edits (RB-9, which AC-4's "any change those sections need" requires), the keywords that name the trigger points (RB-11), and the first-live-run checklist (AC-5). R11.3 and R11.4 are parked as slices, not dropped. **Nothing here needs Barak's yes on scope.**

### AC split (question 2)

**Correct.** AC-3, AC-4 and AC-7 are document checks, closed in this PR. AC-5 is explicitly live. AC-6 is about the *final* release PR body and Release text, which exist only at a live run, so it closes live too. The in-PR evidence (R-6, the fixture run, QA's D-3) is the right partial proof, and the requirement's AC-6 box stays open.

### Rulings on RB-1 to RB-11

| # | Ruling |
|---|---|
| RB-1 | **Approved: node `Intl` with the three canaries.** Verified above. Node is already required by the smoke and by the step-1 stamp read. Record the deviation in the requirement (SA-R2-9): the NFR portability line becomes "`git`, `gh` and `node`", and C-10 / R11-FR7's "computed with `TZ=Asia/Jerusalem`" becomes "in the `Asia/Jerusalem` zone (node `Intl`; Git Bash's `TZ` falls back to UTC silently)". This is a method change, not a scope change |
| RB-2 | **Approved: a release PR in any state takes its version.** It is the only reading that makes "a version is never reused" true. The R11-FR11 re-cut is the one exception, by design |
| RB-3 | **Approved: R-4 is a stop at step 1, and again at step 4**, with SA-R2-3's extra read |
| RB-4 | **Approved, with conditions.** `git fetch --no-tags origin main production` updates remote-tracking refs only. It is a read, as in the smoke runbook, and not a C-5 write. Conditions: explicit refs only and never a `src:dst` refspec, so no local branch is written; `--no-tags` on every fetch (pinned by G-4, SA-R2-6); the diffs name the SHAs that the API read at this step, not a local branch |
| RB-5 | **Approved: PR URLs become `#<n>`, the range becomes `` `base...head` `` text, and smoke reports are named by step and date.** The requirement contradicts itself here. FR13 items 1 and 7 and FR18 say "link", but AC-6 forbids any ID or login, and FR25 item 10 forbids "an owner". A comment permalink carries a long numeric ID, and a `github.com/<owner>/…` URL carries the org account's login. AC-6 wins. Nothing the approver needs is lost: `#<n>` is linked automatically in PR and Release bodies, the release PR's own Commits tab *is* `production...<release SHA>`, and the smoke comments are on the same PR. This is SA's reading of conflicting text, not a scope cut. Barak is told, not asked |
| RB-6 | **Approved: stop and report the PR numbers only.** A retitle changes the title of someone's merged PR in public, so the TL gets Barak's OK first. Never an automatic rewrite |
| RB-7 | **Approved.** Tag `production`'s head as C-9 says. A stamp that answers with another SHA stops the run. "Not read" goes in the report to the TL, never in the Release body (the C-9 text is fixed) |
| RB-8 | **Approved: keep the guard.** It reads about six repo files, takes milliseconds, reaches no network and runs inside the existing Jest gate job: no new job, nothing on anyone's critical path. This PR runs full CI once because `tests/` is not docs-only. That is a one-off cost of this PR, not added gate time |
| RB-9 | **Approved: all four edits in this PR** (AC-4). The §6 sentence must cover both rollback cases (SA-R2-11) |
| RB-10 | **Accepted for R11.2.** A Preview build of `release/*` uses Preview settings, runs no crons and touches nothing in Production. `"release/**": false` in `vercel.json` stays optional follow-up F-1 for DO; confirm at the first live run (SA-5). The Vercel bot may comment a preview URL on the release PR. That is a comment, not the body or the Release (AC-6), and SA-R2-1's filters ignore it |
| RB-11 | **Approved:** `release-baseline`, `release-cut`, `release-ready`, `release-publish`, `release-rolled-back`, the same convention as QA's `release-smoke`. A keyword whose brief is missing an item means stop and ask the TL |

### Rulings on D-1 to D-8

| # | Ruling |
|---|---|
| D-1 | **Confirmed.** `POST pulls` needs no local branch and cannot push. The label follows straight after, and the read-back covers both |
| D-2 | **Confirmed** (consistent with R11.1's SA-C1: `gh pr edit --add-label` fails on a missing label; the REST add-labels endpoint creates one) |
| D-3 | **Confirmed.** Two parents, the second equal to the release SHA, and equal `.tree.sha`. It is the API twin of QA's `git diff --quiet` |
| D-4 | **Confirmed.** "Live" means the Release name does not contain `Rolled back`. A CalVer tag with no Release fails closed |
| D-5 | **Confirmed.** Notes run from the last live tag (C-4); migrations, flags and settings run from `production`'s head, so migrations already applied by a rolled-back release are not listed twice |
| D-6 | **Confirmed.** The read-back must compare the exact name, because an em dash passed through a Git Bash argument can arrive mangled. A mismatch means stop; a fix is a `gh release edit --title`, which is reversible |
| D-7 | **Overruled in part.** `[.]` stays. Files for long filters may stay for readability (a quoted heredoc also keeps `$l` and `$c` from expanding). They do **not** solve the escape problem (verified above), so SA-R2-5 applies |
| D-8 | **Confirmed.** Frontmatter and merge-queue text are R12's and R4's |

### Required changes

1. **SA-R2-1 — Every comment RM relies on is filtered by author (High).** The repo is public, so anyone can comment on the release PR, including a fake `Release smoke: step 2, … GREEN, exit 0`. For the step-2, step-3-close and step-7 smoke reports and for "checked on Staging", a comment counts only when its `author_association` is `OWNER` or `MEMBER`. Matching is exact:
   - **Smoke report:** the body starts with `Release smoke: step 2,`, `Release smoke: step 3` or `Release smoke: step 7,`; it contains the full release SHA (at step 7, the merge SHA too); and it contains `, GREEN, exit 0`. The **newest** matching comment for each step decides.
   - **Approver comment:** the trimmed body starts with `checked on staging` (case-insensitive) and does not start with `Release smoke:`.

   The output is one `true`/`false` per check, never a body. Runbook §2 adds the rule "no agent ever posts a comment containing `checked on Staging` on a release PR". At the first live run, if the approver's comment is not counted (it shows `COLLABORATOR`), the check fails closed and the TL is told. Do not widen the filter silently.
2. **SA-R2-2 — The step-4 brief carries the TL's relay (High).** SA-4 has two halves: the TL relays the approver's confirmation, which is the proof of who approved, and the jq checks that the comment exists, which is the record. In §1 the `RM release-ready` row's brief gains "the approver's 'checked on Staging', relayed". Step 4 and the refusal table refuse without it.
3. **SA-R2-3 — Nothing ever writes to the release branch after the cut, and R-4 checks the rule that would force a write (High).**
   - (a) The RM file's (3) and runbook §2 add: never turn on Auto-fix or any PR monitor for a release PR, and never run or press *Update branch* on one. The expected red Jest gate (§5) would otherwise wake a fixer that pushes to `release/<v>`, which is R11-FR25 item 6.
   - (b) R-4 also reads the `required_status_checks` rule's `strict_required_status_checks_policy`, prints `up-to-date rule: on|off`, and refuses when it is on. From the second release on, a release PR is always behind `production` by the previous release's merge commit, so "up to date" could only be met by a commit on the release branch. Today it reads `off`.
4. **SA-R2-4 — R-2 and the baseline fail closed (High).** As drafted, a failed pipeline gives an empty list. If `sort` or `cut` resolves to the Windows `sort.exe` (on this PATH, behind GNU sort), or gh errors, R-2 prints `NO LIVE CALVER TAG: baseline needed`, and the baseline path would then create a **second, irreversible** baseline at a `.2` suffix. Changes:
   - R-2 runs with `pipefail` (or checks every exit code), and prints a distinct `R-2 NOT READ` on any failure.
   - `NO LIVE CALVER TAG` is printed only when a separate count read of CalVer tags prints `0`.
   - §4 proceeds only when three independent reads agree: the CalVer-tag count is `0`; the `releases` count is `0`; and R-3 says the version is free. Each is printed as a number.
5. **SA-R2-5 — No backslash escape in any jq filter, inline or in a file (Medium).** Write `[.]`, `[[]` and `[]]`. R-5's `(\\[bot\\])?` becomes `([[]bot[]])?` or ` by @[^ ]+ in `; both were verified in gh's jq. The only backslash allowed is `\(…)` interpolation. G-6 or G-9 pins this: inside a fence, no backslash followed by anything but `(`. Correct the Analysis Summary row and D-7 so they no longer say the file form fixes it.
6. **SA-R2-6 — Widen the guard so a dangerous command cannot hide (Medium).**
   - (a) Every command RM runs lives in a fenced block, and G-4, G-5, G-6 and G-9 scan **every** fence whatever its info string (`bash`, `sh`, `text` or none). The workplan's §5 to §9 drafts hold most commands as inline code in list items, and a `bash`-only scan would see none of them. A line outside a fence that holds `--method` fails.
   - (b) G-4 also forbids:
     - `pulls/<n>/merge` and the `merges` endpoint;
     - any `--method PUT`;
     - any `PATCH` on `git/refs` (not only tags);
     - `graphql`, `mergePullRequest`, `enablePullRequestAutoMerge` and `enqueuePullRequest`.
   - (c) G-4 also requires:
     - every `--method DELETE` targets `git/refs/heads/release/`;
     - every `POST` on `git/refs` creates `refs/heads/release/`;
     - every `git fetch` carries `--no-tags`;
     - every `gh release edit` line uses only `--title`, `--notes-file` and `--latest`.
   - (d) G-5, file-wide: every `gh release create` has `--target` **and** an explicit `--latest` or `--latest=false`. gh's default for latest is "automatic".
7. **SA-R2-7 — Close three gaps in the step text (Medium).**
   - The re-cut reruns step 1's refusals: "1 to 6, R-3 skipped", not "2, 3, 5 and 6".
   - §9 "No Release yet" says outright that the GREEN step-7 report check is replaced by the approver's rollback statement. Otherwise it can never pass.
   - Step 8 also checks that `headRefName` is `release/<v>` and the title is exactly `Release <v>`, with `<v>` matching the CalVer regex.
8. **SA-R2-8 — Pace the backfill behind one TL go (Medium).** Before the first label write, RM reports the count and the list (PR numbers and proposed labels) to the TL and waits for the TL's go. The writes then run one at a time with a pause. The account was suspended once for burst activity (github-ops §7). RB-6 retitles happen only with Barak's OK.
9. **SA-R2-9 — Record the rulings that change requirement text (Low).** With the node script, beside the R11.1 hunks and without touching them: the NFR portability line and C-10 / R11-FR7's wording (RB-1); a Change History row naming RB-1, RB-5 (the "link" reading) and SA-R2-3 (the R-4 extension) as SA rulings on this workplan.
10. **SA-R2-10 — AC-5's activity check names no actor (Low).** In runbook §12, read: "since the cut, exactly one `pr_merge` and no `push` or `force_push` on `production`". The activity read cannot say *whose* merge without an actor field, and the ruleset enforces who.
11. **SA-R2-11 — The §6 rollback sentence covers both cases (Low):** "After a rollback, RM tags the rolled-back merge commit and publishes its Release as *Rolled back — not live*, or, if the Release was already published, retitles it; either way it is never *latest*, the last live Release is, and the next release's notes start from the last live version (runbook §9)."

### Guard (question 5)

| Case | Can it fail? | Note |
|---|---|---|
| G-1 | Yes | Old sentence, link, five keywords |
| G-2 | Yes | The exact count of 11 is intentional. The section ends at the next heading. R11.3 and R12 update it if they add items |
| G-3 | Yes | §5 slice bounded by `## 5.` and `### 5.1` |
| G-4 | Yes, once SA-R2-6 is applied | As drafted, a `bash`-only scan misses inline-code commands |
| G-5 | Yes | Plus the explicit `--latest` (SA-R2-6 d) |
| G-6 | Yes | Exact regex string, intentionally brittle |
| G-7 | Yes | Extract the label from the step-1 command, compare with `release.yml`'s exclude list |
| G-8 | Yes | Cross-file; reads the smoke runbook without changing it |
| G-9 | Yes | Optional extra: no `strflocaltime` or `localtime` in a fence (gh's jq uses the machine's zone) |
| G-10 | Yes | Also add `supabase[.]co` and a personal-path pattern. When the refusal table is copied into runbook §11, its `vercel.app` cell must be written `vercel[.]app`, or G-10 fails, which is correct |

**Runtime:** about six file reads, milliseconds, inside the existing gate job: no new job and nothing on the critical path. **Brittleness:** only G-2 and G-6 pin exact text, both on purpose. Split on `/\r?\n/`; no backslash followed by a hex digit in the test file (Tailwind scans `tests/`). Mutation runs restore by SHA-256 copy, never by `git checkout` or stash. SA-W8 applies: the gate run must report 1 suite.

### Procedure safety (question 6)

| Check | Result |
|---|---|
| Writes through the API, no local refs (C-5) | Pass, with RB-4's fetch conditions and G-4's `--no-tags` |
| Tag created only after an exact read shows it absent | Pass. Step 8 and §9 use the exact `select(.ref == …)` read (the endpoint matches by prefix), and `--target` is pinned |
| Release PR never on auto-merge; approver merges with a merge commit | Pass, plus SA-R2-3(a) (no Auto-fix, no Update branch). Step 8's two-parent check proves the merge commit after the fact |
| C-11 gate refuses today | Pass, verified live: `merge,squash,rebase; approvals: 0`, exit 1. Fails closed on a read error (empty output, `grep -q` fails) |
| Baseline is a documented step on Barak's one-time chat OK, not run here | Pass, with SA-R2-4's three-read precondition |
| Logins stripped (C-2) | Pass. The strip runs inside gh's jq, and R-6 refuses any `@` that is left |
| Anything that could touch a shared checkout, move a tag, or create something irreversible without a gate | Found, and fixed by SA-R2-1, SA-R2-3, SA-R2-4 and SA-R2-6. Nothing switches, stashes or resets a checkout. The irreversible writes are the baseline (Barak's OK) and the step-8 tag (the approver's step-7 confirmation plus the reads) |

### Public-repo hygiene (question 8)

Grep of this workplan: no email, no 8+ digit run, no 12+ hex SHA, no project ref, no ruleset ID, no Staging host, no personal path. `vercel.app` appears only as the name of the check. It is LF. Pass. The planned runbook and guard are pinned by G-10.

### Optimisation suggestions

- **Close the docs-only gap at release time, at no CI cost.** `release-cut` and `release-publish` could start with `npx jest tests/release-runbook.guard.test.ts` on `main`'s runbook. A docs-only PR that edits the runbook skips the gate, so this catches drift before the one moment it matters.
- **R-4's output.** When I ran `tee /dev/stderr | grep -q` in an agent shell, the printed line came out garbled; only the exit code was reliable. Capturing into a variable, echoing it and testing it with `case` gives the same fail-closed result and a clean line.
- **`grep -c`** exits 1 when the count is 0. R-6 must read the printed number, not the exit code.
- After the step-4 fetch, confirm that `git rev-parse origin/production` equals the `production` SHA from the API before diffing.
- **For R11.3, not here:**
  - at step 1, a check that `production`'s tree equals the tree of `merge-base(production, release SHA)`, which catches a missing hotfix merge-back before the release merges rather than at step 8;
  - the RM file still calls hotfix branches `fix/…`, while the lifecycle uses `hotfix/*`.

### For Barak

- **No scope question.**
- **Told, not asked:** RB-5. Notes and bodies use `#<n>` and text ranges instead of URLs, because AC-6 forbids IDs and logins and a URL carries the org name or a comment ID.
- **Irreversible, later, on his one-time chat OK:** the baseline tag and Release, on `production`'s head (today that is `v2026.12.06`), run by RM. Not in this PR.
- **R2, his:**
  - merge commits only and at least 1 approval on `production`, or every release refuses (C-11);
  - **do not** turn on "require branches to be up to date" on `production` (SA-R2-3 b), or from the second release on a release PR cannot merge without a commit on its release branch.
  - FYI: the `production` rule already lists 10 required checks; step 4 reads them live.

### Approval

[x] Workplan approved with SA-R2-1 to SA-R2-11. Proceed to implementation. No GitHub write in this PR beyond RM's normal PR.

### Code Review by SA — 2026-12-08

**Status:** CHANGES REQUIRED. Three small fixes, SA-C1 to SA-C3. SA re-checks only those hunks; there is no full re-review. Everything else is approved.

**Read:** the full runbook (766 lines) and the full guard (227 lines); the diffs of `release-manager.md`, `team-leader.md`, DEVELOPMENT_LIFECYCLE.md, the requirement and the R11.1 workplan; this workplan's Dev Implementation section; `app/api/version/route.ts` and `lib/validation/app-version-schema.ts`, for the stamp's shape.

**Ran:**
- `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts`: 2 suites, 16 of 16.
- `npm run test:gate -- tests/release-runbook.guard.test.ts`: 1 suite collected, 10 of 10.
- `git diff --stat` equals `git diff --ignore-space-at-eol --stat` (5 files, +86 −27).
- `file`: the five tracked files are still CRLF; the runbook and the guard are LF.
- In gh's jq: `index("bug") != null` on a label array, the `(?m)` heading `scan`, and step 8c's `#<n>([^0-9]|$)` line filter. All behave as the runbook needs.
- A scan of every fence line: no backslash except `\(`.
- Public-repo grep of both new files: no email, no 8+ digit run, no 12+ hex, no vercel-app host, no Supabase host, no personal path, no org name. The only host is Production's public domain, in Baseline 2, which is already in the lifecycle doc and the smoke runbook.

| Check | Result |
|---|---|
| SA-R2-1 to SA-R2-11 in the runbook text itself | **All present.** R2-1: steps 4a and 8a (filter, prefixes, full SHA, newest decides), plus §2's rule that no agent posts "checked on Staging". R2-2: §1 row 4, §6 intro, §11. R2-3: §2, the RM file's (3), and R-4's up-to-date read. R2-4: R-2's node sort, two counts and `R-2 NOT READ`, plus Baseline 1's three reads. R2-5: §2 and every fence. R2-6: G-4, G-5 and G-6. R2-7: the re-cut runs 1a to 1e; step 8a has the `ROLLBACK` switch, the head and title check, and the CalVer test. R2-8: §6 backfill and step 4c. R2-9: the requirement diff. R2-10: §12. R2-11: lifecycle §6, word for word |
| Every write is gated and fails closed | Yes, apart from SA-C1 and SA-C2. Each write has a read-back that exits 1, and every read error prints NOT READ and refuses |
| No merge, push to the release branch after the cut, tag move or ungated irreversible object | The runbook has none. The guard has a bypass (SA-C3) |
| jq filters with no backslash | Yes. Newline and CR are `([10] \| implode)` and `([13] \| implode)`; the login strip is ` by @[^ ]+ in ` |
| Guard cases are not vacuous | G-2, G-3, G-5, G-6 and G-7 each assert a non-empty match before checking. G-8 now asserts the author filter on **every** comment read. Dev's 29 mutations failed every case at least once. Gap: SA-C3 |
| CRLF kept | Yes |
| R11.1 record untouched | Confirmed. The requirement's five R11.1 lines (Last Updated, the §0 R11.1 row, AC-1 and AC-2 ticked, the "R11.1 merged and verified" row) match the file as read before implementation. The R11.1 workplan diff holds only the R11.1 merge, D-2 and W-4 record, with no R11.2 content. Its one full SHA is QA's D-2 config comment, a public commit id |
| AC-3 | Met: the old sentence is gone; the keywords, gates, runbook link and hotfix row are present; the never-list holds R11-FR25's eleven items in its own words |
| AC-4 (L8, L10, L13, L15, L17, L18, L19) | No contradiction. L8 and L19: R-4 needs merge-only and at least 1 approval, and 8a needs two parents with the release SHA second. L10: the CalVer regex and R-1. L13: never-list item 7. L15: deferred to R11.3, nothing contradicts it. L17: step 1c resolves Staging's SHA and 1d cuts there. L18: draft at 1e, ready at 4g. The edits to §5 steps 4, 5 and 8, §5.1 and §6 are consistent with §3 ("deleted after the release PR merges"), §5.3 and §7 |
| AC-7 | Met. The §11 table covers every AC-7 path, and each maps to a block that exits 1. L-5 and L-7 show the tag and cut refusals live |

### Code Review Comments

1. **SA-C1. The tag-absent read must sit in the same block as the create.** Locations: runbook step 8c (line 629), Rollback A (line 669), Baseline 3 (line 280). Priority: Medium.
   - **Problem:** C-5 says the tag is created only after a read shows it absent, because `gh release create` quietly reuses an existing tag. Today that read happens in step 8a (or in R-3, for the baseline), several blocks earlier, with R-2, R-5, 8b and R-6 in between. The account is shared across sessions, so a tag made in that window would be reused. The read-back would catch it, but only after a public, permanent Release exists.
   - **Fix:** in each of the three blocks, put the exact `select(.ref == "refs/tags/<v>")` count right before `gh release create`, and refuse unless it is 0. The 8a check can stay.
2. **SA-C2. Step 1e writes the body in the same block that builds it.** Location: runbook step 1e (lines 343 to 387). Priority: Medium.
   - **Problem:** line 387 says "Run R-6 on `body1-<v>.md` before step 1e's write", but 1e creates the file and posts it in one block, so R-6 cannot run between the two. Steps 4f/4g and 8b/8c already split this correctly.
   - **Fix:** 1e builds `body1-<v>.md` and stops. R-6 runs. A new 1f creates the PR (stdin, as now), adds the label and reads it back. Update the re-cut text ("1a to 1f"), §11 and §12 to match.
3. **SA-C3. G-4 can be bypassed in two ways, so a tag write can hide in the runbook.** Location: `tests/release-runbook.guard.test.ts:142-143`. Priority: Medium.
   - **First bypass, an implicit POST:** `gh api` with `-f`/`-F` and no `--method` is a POST. So `gh api 'repos/{owner}/{repo}/git/refs' -f ref="refs/tags/$V" -f sha=…`, which creates a tag on any commit (R11-FR25 item 4), matches no forbidden pattern and skips the "ref POST" rule, because that rule keys on `--method POST`.
   - **Second bypass, `--method=DELETE`:** the `=` form, like `--method=DELETE …/git/refs/tags/…`, slips past the DELETE rule, because that rule keys on `--method DELETE` with a space.
   - **Fix:**
     - (a) Any unit that holds `git/refs` together with `--method`, ` -f `, ` -F `, `--field`, `--raw-field` or `--input` must hold `refs/heads/release/`.
     - (b) Forbid `git/tags` (the tag-object endpoint) and any `refs/tags/` inside a write unit.
     - (c) Match the method case-insensitively as `--method[ =]+(\w+)` (use `[A-Za-z]+` in the test: no backslash followed by a hex digit), and allow only `POST` and `DELETE`.
     - Add a mutation for each of the two bypasses to the recorded run.

### Rulings on Dev's deviations

| # | Ruling |
|---|---|
| 1. Rollback B in two blocks, retitle first | **Approved, and needed.** Before the retitle, R-2 would return the rolled-back version itself as the newest live tag, so B2 would re-mark the wrong Release *latest*. B1 then R-2 then B2 is the only correct order. Both use only allowed `gh release edit` flags |
| 2. Step 8c counts only `* ` note lines naming the release PR | **Approved.** The header names `#<PR>` on purpose, and GitHub's own entry for the PR would be a `* ` line, so this tests exactly R11-FR2's exclusion. Verified in gh's jq: `#77` matches `* … #77` but not `#770` or the header line. See N-1 for running it earlier as well |
| 3. Step 1e sends the body on stdin (`-F body=@-`) | **Approved.** gh reads `@-` as a string from stdin, so no `@`-prefixed path goes through Git Bash's path conversion. It stays after SA-C2's split, in step 1f |
| G-8 author filter on every comment read | **Approved.** It closes the miss Dev's own mutation run found |
| Baseline 2 names Production's public host | **Approved.** It is the public product domain, already in tracked docs; it is not a Staging origin. "Not read" goes only to the TL (RB-7) |

### Optimisation Suggestions (non-blocking)

- **N-1.** Also run step 8c's "note lines naming the release PR" count on `release-<v>.md` in 8b, before anything is public. After the create, the same count can only report a mistake that is already permanent.
- **N-2.** Steps 4a and 8a require the **full** 40-character SHA in QA's report header. The smoke runbook's template says `<release SHA>`, and its §2 says pass all 40 characters, so the two should agree. If a live report carries a short SHA, the check fails closed. That is the right direction, but the TL should know before the first run.
- **N-3.** R-3 tries five suffixes, then stops. That is fine; a sixth same-day release is a conversation, not a loop.

### Code Approved for QA: No, not until SA-C1 to SA-C3 are fixed

Dev applies SA-C1 to SA-C3 and records the guard mutations for SA-C3. SA re-checks those hunks only. Then QA: the guard, D-3, the read-only blocks as written, and the refusals.

### Re-check by SA — 2026-12-08 (SA-C1 to SA-C3 and N-1 only)

**Status:** APPROVED. SA-C1 to SA-C3 and N-1 are closed. N-2 is ruled a fold-in, as SA-C4 below. It is docs only, and SA checks that one hunk before QA starts.

**Ran:**
- `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts`: 2 suites, **17 of 17**.
- `npm run test:gate -- tests/release-runbook.guard.test.ts`: **1 suite collected, 11 of 11**.
- `git diff --stat` is unchanged from the code review (5 tracked files, +86 −27) and still equals `--ignore-space-at-eol --stat`.

| Item | Result |
|---|---|
| SA-C1 | **Closed.** Baseline 3 (lines 280–282), step 8c (643–645) and Rollback A (685–687) each run the exact `select(.ref == "refs/tags/<v>")` count, then refuse unless it is 0, on the two lines straight before `gh release create`, in the same block. Step 8a's earlier read stays. G-5b pins all three: exactly 3 create lines, the two preceding lines byte-equal, and the same fence index. It cannot pass vacuously, because the count is asserted as `toBe(3)` |
| SA-C2 | **Closed.** 1e only builds `body1-<v>.md` and prints "run R-6 now". 1f posts it on stdin, labels the PR and reads it back. The re-cut, §11 ("Step 1a to 1f") and §12 ("Step 1f's") match |
| SA-C3 | **Closed.** See the G-4 test below. Simulated on the two bypasses from the code review and four variants: the implicit POST with `-f ref=refs/tags/…`, `--method=DELETE …/git/refs/tags/…`, lower-case `--method=delete` on `heads/production`, `-Fref=refs/tags/…`, `--input` on `git/refs`, and a `git/tags` write. **Every one fails**, as does `--method "PATCH"` |
| N-1 | **Closed.** Step 8b counts `^[*] .*#<PR>([^0-9]|$)` in `release-<v>.md` and refuses before anything is public. §11 lists it. Step 8c's post-create check stays as a read-back |

**G-4's write-capable test.** `WRITE_UNIT = /--method|(^|[ ])-[A-Za-z]*[fF]|--field|--raw-field|--input/`, run over the runbook's 6 write-capable units and the 12 units that name `refs/tags/` or `git/refs`:
- **No false positive on read lines.** Every unit it marks write-capable is a real write: the two generate-notes POSTs, the ref POST, the pulls POST and the two DELETEs. Every read that names `refs/tags/` or `git/refs` is marked read. `--jq` and `--paginate` cannot match, because the short-flag branch needs a single `-` after a space followed by letters; `-q`, `-n`, `-uo`, `-cE`, `-oE`, `-U0` and `-p` hold no `f`/`F`.
- **Not over-broad in any way that matters.** A shell flag holding `f` (`grep -F`, `cut -f`, `tail -f`) would mark a line write-capable. That matters only if the same line also names `git/refs` or `refs/tags/`, and then the error is a false *failure*, never a false pass.
- **One residual gap, non-blocking (N-4).** A short flag glued to a quote (`"-fref=refs/tags/v1"`) is not seen as a write. It is contrived. Optional fix: widen the boundary to `(^|[ "'])`.

### SA-C4 — N-2 ruling: fold into this PR (docs only)

**Ruling: fold in, as AC-4 consistency, not an R10 follow-up.**
- R11.2's step 4a and step 8a parse QA's report header.
- Step 8a can match only through the header: at step 7 the smoke's own output carries the merge SHA, so the release SHA can come from the header alone.
- RELEASE_SMOKE_RUNBOOK.md never fixes the SHA's length, and gives no example header for step 3 or step 7.
- Left as is, the first live mismatch fails at step 8. That is after Production is deployed, with the Release unpublished: the worst moment to find a doc gap.
- It is a clarification of a format that R11.2 consumes. No smoke code, QA procedure or report content changes, so it neither adds scope nor cuts it.

**Edit** (CRLF file, node read → replace → temp → rename; no open PR touches it, read 2026-12-08):
1. Line 79: "the release branch and the **full 40-character** release SHA; at step 7 also the **full** merge SHA and 'trees identical: yes'".
2. Next to line 93's step-2 example, add the step-3-close and step-7 header examples, in the same `printf` form:
   - `Release smoke: step 3 close, staging, release/vYYYY.MM.DD at <full release SHA>, run 1, GREEN, exit 0`
   - `Release smoke: step 7, production, release/vYYYY.MM.DD at <full release SHA>, merge <full merge SHA>, trees identical: yes, run 1, GREEN, exit 0`

   Use `<release SHA>` in the existing step-2 example consistently.
3. G-8 also asserts that the smoke runbook contains `Release smoke: step 3 close,` and `Release smoke: step 7, production,`.
4. Change History rows in the smoke runbook and the requirement. The requirement's Integration Points line becomes "QA's procedure is unchanged; the report header's SHA format is pinned (R11.2 SA-C4)".
5. The commit plan's commit C gains this file.

Each line of RELEASE_RUNBOOK.md's prefixes (`step 2,`, `step 3`, `step 7,`) already matches these forms.

### Code Approved for QA: Yes, once SA-C4 lands

SA checks the SA-C4 hunk (one file, plus the G-8 assertion) as a single diff, with the `--stat` and `--ignore-space-at-eol` equality. QA then follows the plan: the guard, D-3, the read-only blocks as written, and the refusals.

### SA-C4 and N-4 check by SA — 2026-12-08

**Status:** APPROVED. SA-C4 and N-4 are closed. **Code Approved for QA: Yes.**

| Check | Result |
|---|---|
| RELEASE_SMOKE_RUNBOOK.md diff | +12 −2, as specified: line 79 now says "full 40-character" release SHA and "full" merge SHA; the step-3-close and step-7 example headers match the SA-C4 text exactly; there is a pointer to RELEASE_RUNBOOK.md; Last Updated and a Change History row. No smoke command, output or QA step changed. The new fence's `\n` is a bash `printf` escape in a `docs/` file, which neither G-6 (RELEASE_RUNBOOK.md only) nor Tailwind scans |
| Prefixes | `Release smoke: step 3 close,` and `Release smoke: step 7, production,` are matched by RELEASE_RUNBOOK.md's `startswith("Release smoke: step 3")` and `startswith("Release smoke: step 7,")`. The step-7 example holds both full SHAs, which is what step 8a's two `contains` need |
| G-8 | Asserts both new prefixes (test lines 237–238), so a later edit that drops either example fails |
| N-4 | `WRITE_UNIT` boundary is now `(^|[ "'])`, so `"-fref=…"` counts as a write. Every read is still marked read, because quote-glued read flags (`--jq`, `--paginate`) begin with `--` and cannot match |
| Requirement | The Integration Points line reads "QA's procedure is unchanged; the report header's SHA format is pinned (R11.2 SA-C4)", with a Change History row. Still CRLF |
| Ran | 2 suites, **17 of 17**; the gate collects **1 suite, 11 of 11**. `git diff --stat` equals `--ignore-space-at-eol --stat` (6 files, +100 −30); the smoke runbook is still CRLF |

**The step-2 example's wording.** Change `<release SHA>` to `<full release SHA>` in the existing step-2 `printf`. That reading of SA-C4 item 2 ("use it consistently") is the intended one. QA fills the example by copying it, so all three examples should name the length the same way, and line 79 alone is easy to miss. It is one word, does not affect G-8 (which matches `Release smoke: step 2, staging,`), and needs no further SA check. Dev applies it with the same node CRLF edit. Non-blocking: QA may start in parallel.

### SA final check — 2026-12-08

**Status:** APPROVED. The three fixes from SA's short check and QA's R-39 and R-40 are closed. Ready for Barak's diff review.

**Ran:**
- both guards: **20 of 20**;
- the gate: **1 suite, 14 of 14**;
- `git diff --stat` equals `--ignore-space-at-eol --stat` (6 files, +104 −33);
- the smoke runbook is still CRLF, and the runbook and guard are LF;
- the public-repo grep of the runbook is clean;
- step 4e's rules read, live: it prints `1`, so today an empty checks file would stop, not say "none".

| Item | Result |
|---|---|
| Rollback B order | B0, B1, R-2, B3, line, R-6, B2, B3. **If a step stops, what is left public:** <ul><li>after B0, nothing has changed;</li><li>after B1 or R-2, the title is right and Latest is still on `<v>`. This is the one unavoidable step: B3 needs `LAST`, and only R-2 gives it. R-2 is a read, and its refusals are read failures, so a re-run clears them;</li><li>from the first B3 on, the title and Latest are both right. A stop at the line block, R-6 or B2 leaves only the body without the rollback line, which is consistent and not misleading;</li><li>the second B3 undoes any latest mark the notes edit put back.</li></ul>Matches C-4 and R11-FR24 |
| Fix 2 | Rollback-line block: `ALREADY FIRST … go on to R-6`, exit 0; `LAST == V` still exit 1. G-12 pins both lines (R-40) |
| Fix 3 | Step 4e reads `rules/branches/production`, the same endpoint as R-4, with the same `select(.type == "required_status_checks")`, and counts the rules. An empty file is "none" only when the count is 0; otherwise `NOT READ`, exit 1. The rules read itself is guarded |
| G-12 | Eight step keys in order, with an exact count. Two `$V` edits, title-only then notes-only. B3's exact line. B2's precheck before its write in the same block (R-39). Both rollback-line outcomes |
| G-13 | Cannot pass vacuously: the step-4e block must exist (`toBeDefined`); the read must be found (`>= 0`); the refusal must come after it and the "none" write after the refusal, both strict `>`, so neither can be missing. Exactly one "none" line |

**Optimisation (non-blocking):** if B2's edit lands but its read-back fails, run B3 anyway before stopping. Otherwise a notes edit that re-marked `<v>` as latest would stay until the TL steps in.

### Code Approved for QA and Barak's review: Yes

---

## Dev Implementation

**Dev — 2026-12-08.** Files only. No GitHub write, commit, push, stash or branch switch; every `gh` and `git` call was a read. The uncommitted R11.1 edits were left as they were: the R11.1 workplan is untouched, and all 5 lines the R11.1 record added to the requirement are still present byte for byte (checked against the diff saved before editing).

### How each SA item was met

| Item | Done |
|---|---|
| SA-R2-1 | Steps 4a and 8a read comments with `author_association` OWNER or MEMBER only, trim leading space, and match exact prefixes (`Release smoke: step 2,`, `Release smoke: step 3`, `Release smoke: step 7,`), the full release SHA (and the merge SHA at step 7) and `, GREEN, exit 0`. The newest matching report per step decides (`tail -n 1`). The approver's comment must start with "checked on staging", case-insensitive. Output is `true`/`false` per check, never a body. Runbook §2 has the rule that no agent posts "checked on Staging"; §6 says a COLLABORATOR approver fails closed and the TL is told. Checked on a fixture: a fake GREEN from a non-member and a fake approver comment were both ignored. G-8 pins the filter on **every** comment read |
| SA-R2-2 | The §1 `release-ready` row's brief carries the TL's relay; §6 refuses without it; it is a row in the §11 refusal table and the RM file's gate column |
| SA-R2-3 | (a) Runbook §2 and the RM file's (3): never Auto-fix or a PR monitor on a release PR, never Update branch. (b) R-4 reads `strict_required_status_checks_policy`, prints `up-to-date rule: on\|off` and refuses when on; the lifecycle §5 pointer and R11-FR12 say so |
| SA-R2-4 | R-2 runs with `pipefail` and prints `R-2 NOT READ` on every failing read. The sort is in node, never the shell's `sort` or `cut`. Two independent reads (the sorted list and a jq count) must agree, and `NO LIVE CALVER TAG` prints only when both say 0. The baseline's first block needs three reads to agree: CalVer tags 0, Releases 0, and R-3 says the version is free, each printed as a number |
| SA-R2-5 | No backslash in any fence except `\(…)`. A newline is `([10] \| implode)`, a CR `([13] \| implode)`, the login strip ` by @[^ ]+ in `. The bash avoids backslashes too (no line continuations; heredocs and `printf '%s'` instead of `printf` escapes). G-6 pins it |
| SA-R2-6 | G-4 scans every fence whatever its info string **and** every inline code span; a line outside a fence holding `--method` fails. Forbidden: the merge commands and endpoints, `merges`, `--method PUT`, any `PATCH`, `-X`, `graphql` and the three GraphQL merge and auto-merge mutations, plus the R11.1-era list. Required: a DELETE targets `git/refs/heads/release/`, a ref POST creates `refs/heads/release/`, every fetch has `--no-tags`, `gh release edit` uses only `--title`, `--notes-file`, `--latest`. G-5: every `gh release create` has `--target` and an explicit `--latest` or `--latest=false` |
| SA-R2-7 | The re-cut runs step 1a to 1f again (R-3 skipped; 1e until SA-C2 split it). Step 8a has a `ROLLBACK` switch: on the rollback path the brief's rollback statement replaces the step-7 report check, and every other check still runs. Step 8a checks `headRefName` = `release/<v>`, the title = `Release <v>`, and `<v>` against the CalVer pattern |
| SA-R2-8 | Step 4: the backfill list is reported (count, PR numbers, proposed labels) and RM waits for the TL's one go; then one PR at a time (step 4c) with `sleep 5`, a read-back of the label, and the repo's label total unchanged. A retitle (RB-6) needs Barak's OK |
| SA-R2-9 | The requirement: R11-FR7 and the NFR portability line say node; a dated note on C-10 (SA's text is not rewritten); R11-FR12 names the up-to-date rule; a Change History row names RB-1, RB-5 and SA-R2-3. Status line and the §0 R11.2 row updated |
| SA-R2-10 | Runbook §12 reads the activity types since the cut and requires `pr_merge: 1; push: 0; force_push: 0`; no actor field |
| SA-R2-11 | The §6 sentence is SA's, word for word |
| RB-4 | Step 4d: `git fetch --no-tags origin main production` (explicit refs, no `src:dst`), then `git rev-parse origin/production` must equal the API's `production` SHA, and every diff names SHAs from the API |
| D-6 | Every Release title is read back with an exact compare (baseline, rollback A, rollback B1) |
| SA's optimisations | Run the guard before `release-cut` and `release-publish` (runbook §2); R-4 captures into a variable and tests with `case`; R-6 reads the printed `grep -c` numbers, not the exit code; the `rev-parse` check above. The two R11.3 notes are left for R11.3 |

### Verification

| Check | Result |
|---|---|
| `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts` | 2 suites, **16 of 16** (G-1 to G-10, and R11.1's T-1 to T-6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | **1 suite collected**, 10 of 10 (SA-W8) |
| Mutations | 29 runs, each written by temp + rename and restored from an in-memory copy, SHA-256 equal every time. Each case failed at least once: G-1 (1), G-2 (1), G-3 (2: the TL file, the lifecycle §5), G-4 (8: a merge command; auto-merge; a DELETE on a tag; a ref POST on a tag; a fetch without `--no-tags`; `gh release edit --tag`; `--method` in prose; a merge command in inline code), G-5 (2), G-6 (3: a `.` for `[.]`; a backslash escape; a `v*` glob), G-7 (1), G-8 (4), G-9 (3: zone `UTC`; `TZ=`; `strflocaltime`), G-10 (3: a vercel-app host, an email, a 9-digit number). **One miss in the first run, fixed:** removing the author filter from one of the two comment reads did not fail G-8, which only checked that the filter appeared somewhere. G-8 now requires it on every comment read, and the re-run failed for each read separately |
| The runbook's own blocks, extracted verbatim and run read-only | L-1 R-4: `merge methods: merge,squash,rebase; approvals: 0; up-to-date rule: off -> REFUSED`, exit 1. L-2 R-2: `API count 0, sorted list 0`, `NO LIVE CALVER TAG: baseline needed`, exit 1. L-3 R-1 `v2026.12.08`, R-3 `VERSION FREE: v2026.12.08`. L-4 Baseline 1: tags 0, Releases 0, head 323a30d at 2026-12-06T09:21:52Z, so R-1 gives `v2026.12.06`; Baseline 2: `Production stamp: not read`. L-5 step 8a on #762: `NOT MERGED INTO production (MERGED into main)`; a non-CalVer version: refused; the API tree read for 9fcc15f vs 323a30d: `TREES DIFFER`. L-6 §12: `pr_merge: 0; push: 0; force_push: 0`. L-7 step 1c: `production 323a30d` → NOT STAGING; `staging` with no SHA → NO COMMIT; `staging 323a30d` → NOTHING TO RELEASE; `staging 9fcc15f` → resolved, ahead by 66. Step 1a: 0 open PRs. Step 4a on #762: every check `false`, refused |
| R-1 canaries | `v2026.12.07` for 22:30 UTC on 2026-12-06, independent of `TZ` |
| R-6 | A clean file: `R-6 OK`. A dirty file: every count 1, `PRs whose title holds an at-sign: #13`, `R-6 REFUSED`, exit 1 |
| jq filters, backslash-free, in gh's jq | Strip, Other-changes list (`other-changes lines: 2; PRs: 12 13`) and the comment filter, on fixtures |
| Typecheck | `npx tsc --noEmit -p tsconfig.json` ran out of memory at the default heap (exit 134, so no result). Re-run with an 8 GB heap: ran to completion, exit 2, 1808 errors elsewhere in the repo, **0 in the new test file** (`tests/**` is in `tsconfig.json`'s `**/*.ts`) |
| Line endings | The four edited CRLF files are still CRLF (`file`); the runbook, the guard and this workplan are LF. `git diff --stat` equals `git diff --ignore-space-at-eol --stat` |
| Public-repo grep | Added lines and the three new files: no email, no vercel-app host, no Supabase host, no personal path, no 8+ digit run, no login. The one full SHA among the added lines is in the R11.1 record (QA's D-2 output), not in R11.2's changes. The guard file holds no backslash followed by a hex digit |

### Deviations from the plan

- **Rollback B is two blocks.** The retitle comes first, so R-2 no longer counts that Release as live and names the right "last live" tag; then `--latest` goes on it.
- **Step 8c counts note lines that name the release PR**, not the whole body: the header names the PR on purpose.
- **Step 1e sends the body on stdin** (`-F body=@-`), so it does not depend on Git Bash converting a path inside an `@`-prefixed argument.
- **G-8 also pins the author filter on every comment read** (the mutation miss above).
- **The baseline's Production stamp read** uses the public Production host already named in the lifecycle doc. Today it is "not read", and goes in the report to the TL, never in the Release (RB-7).

### Not applied as written

None. Every SA-R2 item is applied as written.

### Fixes after SA's code review

**Dev — 2026-12-08.** Same rules as above: files only, every `gh` and `git` call a read, the R11.1 hunks untouched. Only the runbook, the guard and this workplan changed.

| Item | Fixed by Dev |
|---|---|
| SA-C1 | Baseline 3, step 8c and Rollback A each read the exact tag count (`select(.ref == "refs/tags/<v>")`) and refuse unless it is 0, on the **two lines right before** `gh release create`, in the same block. The step-8a and R-3 checks stay. §2's list of allowed writes says so; §11's baseline and rollback rows name the second read. New guard case **G-5b** pins it: exactly three creates, each preceded in its own block by those two exact lines |
| SA-C2 | Step 1e now only builds `body1-<v>.md` and ends with `built body1-<v>.md: run R-6 on it now, then continue`. The text between says step 1f runs only after R-6 printed `R-6 OK`. New step 1f creates the draft PR (body on stdin, as before), adds the label and reads it back. The re-cut says "1a to 1f"; §11 "Step 1a to 1f"; §12 "Step 1f's, 4g's read-backs" |
| SA-C3 | G-4: (a) a unit that can write (`--method`, a short-flag cluster holding `f` or `F`, `--field`, `--raw-field`, `--input`) and names `git/refs` must name `refs/heads/release/`; (b) `git/tags` is forbidden everywhere, and `refs/tags/` in any write unit; (c) every `--method`, space or `=` form, any case, optionally quoted, must read POST or DELETE (an unreadable one fails), and a DELETE must target `git/refs/heads/release/`. The old POST and DELETE rules are replaced by these. No backslash in the test |
| N-1 | Step 8b counts note lines naming the release PR in `release-<v>.md` (`grep -cE "^[*] .*#$PR([^0-9]\|$)"`, the same test as 8c's jq) and refuses unless 0, before anything is public. §11 gains the row. 8c's count after the create stays |
| N-2 | Checked, nothing changed. See below |
| N-3 | Nothing to do (SA: fine as is) |

**N-2, the SHA in QA's report header.** The two do not contradict each other, but the smoke runbook never says the **header's** SHA is the full 40 characters:

- `RELEASE_SMOKE_RUNBOOK.md` line 32: "Pass all 40 characters; the smoke compares the first 7." This is about `--expect-sha`, not the header.
- `RELEASE_SMOKE_RUNBOOK.md` line 79: "the release branch and the release SHA; at step 7 also the merge SHA and "trees identical: yes"". No length.
- `RELEASE_SMOKE_RUNBOOK.md` line 93, the only header example (step 2): `printf 'Release smoke: step 2, staging, release/vYYYY.MM.DD at <release SHA>, run 1, GREEN, exit 0\n\n'`. No length, and there is no step-3 or step-7 example.
- This runbook, step 4a: `elif ($b | startswith("Release smoke: step 3")) and ($b | contains("'"$SHA"'"))` (and the same for step 2), with `SHA` the full release SHA.
- This runbook, step 8a: `if ($b | startswith("Release smoke: step 7,")) and ($b | contains("'"$SHA"'")) and ($b | contains("'"$MERGE"'"))`.

What happens with a short SHA in the header: `contains` reads the whole comment, and the smoke's own output prints `Expected   <env>, commit <short> (from <the SHA passed>)` (`scripts/release-smoke/report.ts` line 68). At steps 2 and 3 QA passes the full release SHA (line 32), so step 4a still matches through the output. At step 7 QA passes the **merge** SHA, so the full release SHA can only come from the header: a short one there makes step 8a refuse with "no GREEN step-7 report". That fails closed. For the TL: before the first live run, the smoke runbook's line 79 or 93 could say "the full 40-character release SHA" and add a step-7 example. That is an R10 runbook edit, outside this slice.

| Check after the fixes | Result |
|---|---|
| `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts` | 2 suites, **17 of 17** (G-1 to G-10 and G-5b, and R11.1's T-1 to T-6) |
| `npm run test:gate -- tests/release-runbook.guard.test.ts` | **1 suite collected**, 11 of 11 |
| The old G-4 rules against the bypass lines | All four lines below passed the old rules: the implicit POST to `refs/tags/`, `--method=DELETE` and `--method delete` on a tag, `--method=put` |
| Mutations, new guard | 9 runs, temp + rename, restored by SHA-256 each time. G-4 failed for: an implicit POST to `git/refs` with `-f ref="refs/tags/<v>"` (SA's first bypass); an implicit POST with `--input`; `--method=DELETE` on `git/refs/tags/<v>` (SA's second bypass); `--method delete` on a tag; `--method=put`; a POST to `git/tags`. G-5b failed for: step 8c's two-line read removed; Baseline 3's refusal line removed; a line put between Rollback A's read and its create |
| Changed blocks run verbatim, read-only (SA-C1 to N-1) | Step 1e (0 `gh` calls) built `body1-<v>.md`, exit 0. Step 8b with `PR=123`: notes naming `#1234` and `#12` passed; a note naming `#123` refused, LF and CRLF, exit 1. Each of 8c, Rollback A and Baseline 3, cut before the create: `REFUSED: tag v6-merge-2026-04-06 already exists`, exit 1, and for `v2026.12.06` the read passed, exit 0. Step 1f was not run (it writes) |

### SA-C4 and N-4

**Dev — 2026-12-08.** Same rules. RELEASE_SMOKE_RUNBOOK.md is CRLF (117 CRLF, 0 bare LF) and stays CRLF; the requirement's R11.1 lines are still 5 of 5.

| Item | Fixed by Dev |
|---|---|
| SA-C4.1 | Smoke runbook §5, header bullet: "the release branch and the **full 40-character** release SHA; at step 7 also the **full** merge SHA and "trees identical: yes"" |
| SA-C4.2 | After the step-2 post-file block, a second block with the step-3-close and step-7 header lines in the same `printf` form, exactly as SA wrote them, and one sentence: RM matches these headers at release steps 4 and 8, and a short SHA makes step 8 refuse. The step-2 example now says `<full release SHA>` too: SA's follow-up ruling, applied by the TL as a one-word CRLF-safe edit after this row was first written (QA note 11), so all three example headers agree |
| SA-C4.3 | G-8 also asserts `Release smoke: step 3 close,` and `Release smoke: step 7, production,` in the smoke runbook |
| SA-C4.4 | Change History rows in the smoke runbook and the requirement; the requirement's Integration Points line reads "QA's procedure is unchanged; the report header's SHA format is pinned (R11.2 SA-C4)" |
| SA-C4.5 | Commit C lists the smoke runbook; the Files table has its row |
| N-4 | G-4's short-flag write test starts at `(^\|[ "'])`, so a quoted `"-fref=refs/tags/v1"` counts as a write |

| Check | Result |
|---|---|
| The prefixes match | Step 4a's and step 8a's comment filters, copied verbatim with their shell quoting, run in gh's jq over three fixture comments built from the smoke runbook's three example headers (40-character SHAs filled in): `step2 true`, `step3 true`, `step7 true`. With a 7-character release SHA in the step-2 and step-7 headers, those two lines disappear (step 4a and step 8a would refuse) and `step3 true` stays |
| Both guards | 2 suites, **17 of 17** |
| Gate | **1 suite collected**, 11 of 11 |
| Mutations | 3 runs, restored by SHA-256: `step 3 close,` renamed to `step 3 closing,` fails G-8; `step 7, production,` without its comma fails G-8; step 1d's write replaced by `gh api 'repos/{owner}/{repo}/git/refs' "-fref=refs/tags/$V" "-fsha=$FULL"` fails G-4. The old write test passes that line (no write seen); the new one catches it |

### QA fixes

**Dev — 2026-12-08.** Same rules: files only, every `gh` and `git` call a read, CRLF kept (the RM file and the requirement), the requirement's R11.1 lines 5 of 5.

| Item | Fixed by Dev |
|---|---|
| QA-B1 | 4f, 8b and the new rollback-line block each start, right after `W=`, with `for f in <files>; do [ -s "$W/$f-$V.md" ] \|\| { echo "MISSING OR EMPTY: $f-$V.md, stop"; exit 1; }; done`. The prose before 4e lists the five files RM writes (`migrations`, `flags`, `settings`, `checks`, `smoke`), each "None" rather than blank, and says 4f also reads R-5's `notes-<v>.md`. Step 4e now sets `PR`, `V` and `W`, writes `checks-<v>.md` and shows it (line count and `head`); RM adds the expected-red note or the "no required checks" line to that file. §11 has the refusal row. **G-11:** every block that `cat`s a scratch file `$W/<name>-$V.md` has the exact loop before its first read, naming every file it reads; there are exactly three such blocks |
| QA-B2 | G-8: exactly two comment reads, each ending with `--jq '.[] \| select(.author_association == "OWNER" or .author_association == "MEMBER")`, closing parenthesis included |
| Note 1 | §9 "No Release yet": a new block puts "Rolled back on <date> (Israel time). Production runs <last live tag>." first in `release-<v>.md` (via a temp file and `mv`), prints the first line, and says to run R-6. Rollback B uses the same block on the saved published body |
| Note 2 | 8c reads `html_url` from `releases/tags/<v>` and its verdict line is `RELEASE OK: <url>`; an empty URL fails the read-back. Step 8's report names that line |
| Note 3 | 4d: every `process.env.X` and `process.env['X']` (or `"X"`) on an added line, one per occurrence, normalised to the name; a name is new when `git grep -wF` finds it nowhere in `production`'s tree. A second list prints added lines that read `process.env` with no name after it (destructuring), for RM to read by eye; the prose says so |
| Note 4 | §12's activity read captures the line, compares it with `pr_merge: 1; push: 0; force_push: 0` and exits 1 on a mismatch; a full page (100) prints `PAGE FULL: read by hand` and so also refuses |
| Note 5 | Every "§" in the runbook now says "lifecycle §n" or "runbook §n" (or names its document, as for github-ops), line 74 included; R-2's and 8a's printed "section n" say "runbook section n". The RM file's "§5 point" column is "Lifecycle §5 point", and its §6 and §6.1 say lifecycle |
| Note 6 | R11-FR7: "a release PR in **any** state" (RB-2). C-10: a dated note after SA's sentence, which is unchanged |
| Note 7 | RM never-list item 4: "(one exception: the baseline tag on `production`'s head, runbook §4, C-9, once, on Barak's one-time OK)". Still one line, so G-2 counts 1 to 11 |
| Note 11 (TL's 10) | The SA-C4.2 row above records the step-2 example's `<full release SHA>` |
| Note 8 | **Accepted, no change.** R-6 does not refuse runs of digits: the 28 in D-3's real notes are dates in PR titles. An ID in a title is caught only by eye |
| Note 9 / Q-26 | **Accepted, no change.** G-9 checks that the Israel-date helper and its canary are present, not that the printed date comes from it |
| Note 10 | Not asked for; `docs/` is outside Tailwind's sources, so the build is not at risk |

| Check | Result |
|---|---|
| Both guards | 2 suites, **18 of 18** (G-1 to G-11 with G-5b, and R11.1's T-1 to T-6) |
| Gate | **1 suite collected**, 12 of 12 |
| 4f, verbatim, scratch files only | No `checks-<v>.md` (QA's reproduction): `MISSING OR EMPTY: checks-v2099.01.01.md, stop`, exit 1, no body written. An empty `checks-<v>.md`: same, exit 1. `migrations-<v>.md` missing: `MISSING OR EMPTY: migrations-…`, exit 1. All six present: `built body4-…`, exit 0, 7 headings, the Checks section holds the file's line |
| 8b, verbatim | No `applied-<v>.md`: refused, exit 1. Empty `notes-<v>.md`: refused, exit 1. Both present: `built release-…`, exit 0 |
| Rollback line, verbatim | No `release-<v>.md`: refused, exit 1. Present: the first line is `Rolled back on 2099.01.01 (Israel time). Production runs v2098.12.31.`, then a blank line and the old text, exit 0 |
| 4e, verbatim, PR #762 (a read) | `checks-v2099.01.01.md: 7 lines`, the seven required checks with their buckets |
| 4d's scan, old and new, on `production` 323a30d to `main` 9fcc15f (local objects, no fetch) | Both list `NEW: INSIGHT_HYPOTHESES_ENABLED`. The new destructuring list shows 3 added lines. A fixture with two names on one line, `process.env['X']`, `process.env["X"]` and a `+++` header gives all four names and not the header |
| §12, verbatim, since 2026-01-01 | `pr_merge: 0; push: 0; force_push: 0`, `ACTIVITY MISMATCH`, exit 1 (no release has merged yet) |
| Mutations, new | 8 runs, restored by SHA-256 each time. G-11 failed for: 4f's loop removed; `checks` dropped from 4f's list; 8b's loop removed; the rollback-line loop removed; 4f reading a file its loop does not name. G-8 failed for: QA's Q-23 (4a widened with `CONTRIBUTOR`); the same on 8a; a `COLLABORATOR` widening put in front |
| Mutations, earlier sets re-run | The 12 SA-C1, SA-C3, SA-C4 and N-4 mutations all still fail their case |

---

## QA Testing Report

**QA — 2026-12-08**
**Verdict:** PASS WITH NOTES. AC-3, AC-4 (the document side) and AC-7 pass. The in-PR evidence for AC-6 (D-3) passes. QA found one Medium and one Low defect (QA-B1, QA-B2), both small. Dev should fix them before RM commits; QA re-checks only those hunks.
**Test mode:** full
**Strategy used:** A (Jest: both guards, the gate collection, 29 independent mutations) + C (the runbook's own blocks, extracted verbatim from the fences and run read-only against live state, only the placeholders filled in; fixtures for R-6 and step 4f) + the one D-3 generate-notes POST. D (browser) does not apply: no UI.
**Focus:** security, pipeline (release procedure), schema (guard)
**Skipped:** every block that writes (1d, 1f, the re-cut DELETE, 4c, 4g, Baseline 3's create, 8c's create, 8d, Rollback A/B1/B2), as the brief requires. Step 4d (it runs `git fetch`, which writes remote-tracking refs in a shared checkout) was reviewed by reading only. R-5b was not run live: it is a second POST, and the brief allows one. Step 1b was not run against Staging: there is no origin in the brief, and printing one is forbidden.
**Input source:** prompt keywords (TL brief) + the workplan's test plan (D-3)

### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| AC-3: RM file drops the R11.1-era sentence; names steps 1, 4, 8, the hotfix and the rollback; points to the runbook; holds the R11-FR25 list | ✅ | Pass | Read the diff. The keywords table has all five plus the hotfix row. The never-list has items 1 to 11, word for word against R11-FR25 (requirement lines 201–212). G-1 and G-2 green; mutations Q-1 to Q-4 each fail them |
| AC-4: no contradiction with lifecycle §3, §5, §5.1–§5.4, §6, §6.1, §7, L8/L10/L13/L15/L17/L18/L19; B-3 in the lifecycle doc | ✅ | Pass (document side; SA owns the ruling) | §5 step 8 now says B-3. Steps 4 and 5 name the Production settings. §5.1 has the Israel date and the baseline. §6 has SA-R2-11's sentence word for word. §5 has the pointer. Read end to end, nothing contradicts. The step-2 smoke example now says `<full release SHA>`, so all three headers agree |
| AC-5 | ⬜ | Live | First release or R18, after R2. §12's activity read runs today: `pr_merge: 0; push: 0; force_push: 0`. The activity log holds only `branch_creation 323a30d` |
| AC-6 (in-PR evidence) | ✅ | Pass | D-3 below. R-6 run verbatim on the real stripped notes refuses, and names only #521 and #689. R-6 on 9 fixtures: every class of violation refuses, and the clean and kept-SHA files pass |
| AC-7: refusals for tag (not merged, step 7 unconfirmed, trees differ) and cut (open PR, stamp not staging) | ✅ | Pass | Live: 8a on #762 gives `NOT MERGED INTO production`. 8a's parent and tree lines on `production`'s real merge commit give `TREES DIFFER` and `parents 2`, and a commit not on `production` is refused. A non-CalVer version is refused. 1c refuses each bad stamp. 1a reads 0 open PRs. R-4 refuses (below). The tag-absent reads refuse an existing tag |
| C-2 / AC-6: logins stripped inside gh, raw body never printed | ✅ | Pass | D-3: 0 lines with ` by @x in `; no *New Contributors*; 0 GitHub URLs; the config comment is dropped |
| C-11 gate refuses today | ✅ | Pass | R-4 verbatim, exit 1 (output below) |
| SA-R2-4: R-2 and the baseline fail closed | ✅ | Pass | R-2: `API count 0, sorted list 0`, `NO LIVE CALVER TAG`, exit 1. Baseline 1: tags 0, Releases 0, head 323a30d, exit 0 |
| SA-C1: the tag-absent read sits in the same block as each create | ✅ | Pass | The two lines from Baseline 3, 8c and Rollback A, run live: an absent CalVer version gives exit 0. `v6-merge-2026-04-06` (exists) gives `REFUSED`, exit 1. `v6-merge` (a prefix of a real tag) is absent, which shows the exact match works |
| Line endings, public text, Tailwind | ✅ | Pass, one note | See below |

### Issues Found

#### Bugs (must fix before commit)

1. **QA-B1: Steps 4f and 8b fail open when a section file is missing, and the prose names four files where 4f needs five.** File: `docs/runbooks/RELEASE_RUNBOOK.md` (4f, 8b, and the paragraph before 4e). Severity: **Medium**.
   - Steps to reproduce: build the scratch folder with `notes-`, `migrations-`, `flags-`, `settings-` and `smoke-<v>.md` but no `checks-<v>.md`, then run 4f verbatim (done in QA's scratch folder).
   - Expected: the block refuses. §2 says every block fails closed.
   - Actual: `cat: … checks-v2026.12.08.md: No such file or directory`, then `built body4-v2026.12.08.md: run R-6 on it now`, exit 0. The `## Checks` section is blank. R-6 still passes (the file is not empty), and 4g's read-back still passes (7 headings). The blocks use `set -uo pipefail` without `-e`, so a failed `cat` inside `{ … } > file` does not stop them.
   - Why it bites: the prose before 4e says "RM writes **four** small files" (migrations, flags, settings, smoke). 4f also reads `checks-<v>.md`, which no sentence names: 4e prints to the terminal ("It reads the checks"). An RM following the text literally gets an empty Checks section. A missing `migrations-<v>.md` would just as silently publish an empty "Migrations to apply at step 5", which an approver could read as "none". 8b has the same pattern for `applied-<v>.md` and `notes-<v>.md`.
   - Fix (suggested): at the top of 4f, `for f in notes migrations flags settings checks smoke; do [ -s "$W/$f-$V.md" ] || { echo "MISSING $f-$V.md: stop"; exit 1; }; done`, and the same in 8b for `applied` and `notes`. The prose names all five step-4 files, and says 4e's output is saved as `checks-<v>.md`.
   - **Fixed by Dev:** the loop is the first line after `W=` in 4f (six files) and 8b (`applied`, `notes`), and in the new rollback-line block (`release`); it prints `MISSING OR EMPTY: <file>, stop` and exits 1. Step 4e saves its output as `checks-<v>.md`; the prose lists the five files RM writes and says 4f also reads R-5's `notes-<v>.md`. New guard case G-11 pins it. See [QA fixes](#qa-fixes).
2. **QA-B2: G-8 does not catch a widened author filter.** File: `tests/release-runbook.guard.test.ts` (G-8, line 249). Severity: **Low**.
   - Steps to reproduce: mutation Q-23. Append `or .author_association == "CONTRIBUTOR"` inside step 4a's `select(…)`.
   - Expected: G-8 fails. SA-R2-1 says "do not widen the filter silently", and the filter is the control that stops a public fake GREEN.
   - Actual: the guard passes. G-8 asserts the substring `.author_association == "OWNER" or .author_association == "MEMBER"`, which a longer `or` chain still contains.
   - Fix (suggested): assert the closed form, `select(.author_association == "OWNER" or .author_association == "MEMBER")`, with the closing parenthesis.
   - **Fixed by Dev:** G-8 requires each of the two comment-read lines to end with `--jq '.[] | select(.author_association == "OWNER" or .author_association == "MEMBER")`. Q-23 now fails G-8, as does the same widening on 8a and one added in front. See [QA fixes](#qa-fixes).

#### Performance Issues (should fix)

None. Both guards take milliseconds inside the existing gate (11 tests, about 3 s with Jest start-up).

#### Edge cases and usability notes (nice to fix)

I read the runbook end to end, as an RM at a first release. Its order is right and every block runs alone. These are the places where a person would hesitate:

1. **§9 "No Release yet":** "with this line added first in the Release file" gives no command. 8b builds `release-<v>.md` from a fixed heredoc, so RM must hand-edit it after 8b and then re-run R-6. One `printf … | cat - file` line, or a `ROLLBACK_LINE` variable in 8b, would remove the guesswork.
2. **Step 8's report asks for "the Release URL"**, but 8c does not print one. Add `gh release view "$V" --json url --jq .url`. The report goes to the TL only.
3. **Step 4d's new-environment-name scan** keeps only the last `process.env.X` on a line (the first `grep -oE '^[+].*process…'` is greedy). It also misses `process.env['X']` and destructuring. Its partners, the workplan *Environment changes* scan and the approver's confirmation, cover some of this. Make it a per-occurrence `grep -oE`.
4. **§12's activity read** prints counts and leaves the comparison to the eye, with `per_page=50` and no pagination. Fine for a short window. A `case` with exit 1 would match every other block.
5. **"§" means two documents.** §1's column "§5 point" and the RM table's "§5 point" mean the lifecycle's §5. "§4", "§5" and so on in the "Runbook" column and in the prose mean the runbook's own sections. Line 74's "(§5.1)" is unqualified. Most uses are clear from context. Writing "lifecycle §5" everywhere would remove the doubt.
6. **Requirement R11-FR7 / C-10, sub-bullet:** it still says a version is taken by an "**open** release PR", while RB-2 (approved) and R-3 count a release PR in any state. The runbook is the safer reading. A one-line note beside the RB-1 note would keep the requirement from disagreeing with it.
7. **Never-list item 4** ("on any commit other than the `production` merge commit") and the baseline: today `production`'s head (323a30d) has 2 parents, so there is no literal conflict. "(the baseline, §4, is the one exception)" would stop a careful RM from stopping.
8. **R-6 does not refuse long digit runs.** D-3's real notes hold 28 eight-digit runs in 25 PR titles, all date-shaped (they start `20`). They are not IDs, and refusing them would be wrong. A numeric ID in a title would only be caught by eye.
9. **G-9 pins the helper, not its use** (gap probe Q-26). Printing a UTC `toISOString()` date instead of `f(at)` passes the guard. That is accepted brittleness, recorded for information.
10. **Backslash + hex in docs/:** this workplan's line 102 holds a backslash-d and a backslash-b in inline code (describing the rule). `docs/` is excluded from Tailwind (`@source not "../docs"` in `app/globals.css`), so the build is not at risk. The test file, the runbook and every added line of the tracked files have none.
11. **Stale line in this workplan:** the SA-C4.2 row of *SA-C4 and N-4* says "the step-2 example keeps `<release SHA>`". The file now says `<full release SHA>` (SA's follow-up), and no Dev row records that one-word change.

### D-3 (the one generate-notes POST)

Strip filter: `strip.jq` extracted verbatim from R-5's heredoc (12 lines, no backslash except `\(`). Call: R-5's `gh api --method POST …/releases/generate-notes` line with `tag_name=r11-2-dry-run-not-a-tag`, `target_commitish` = `main`'s full head (9fcc15f, 40 characters), and `previous_tag_name=v6-merge-2026-04-06`. Output went to a scratch file outside the repo. Only counts, booleans and PR numbers were printed:

```text
before: releases 0; r11-2 tags 0; all tags 1; release branches 0
line count: 759
PRs on lines still holding an at-sign: #521 #689
New Contributors left: false
vercel-app count: 0
github-com/ count: 0
Full Changelog present: true   (range written as `a...b` in backticks: true)
config comment left: 0
headings: ## What's Changed | ### Security | ### Features | ### Fixes | ### Internal | ### Other changes
bullet lines: 750, all ending in #<n>
lines still holding " by @x in ": 0
after: releases 0; r11-2 tags 0; all tags 1; release branches 0
R-6 verbatim on the same file: vercel-app lines 0; at-sign lines 2; emails 2; github URLs 0; other full SHAs 0
  PRs whose title holds an at-sign: #521 #689 -> R-6 REFUSED, exit 1
```

Matches the workplan's expectation exactly: the positive control (#521, #689) survives the strip, and R-6 catches it. Nothing was created.

### Live read-only runs (runbook blocks, verbatim)

| Block | Output | Exit |
|---|---|---|
| R-4 | `merge methods: merge,squash,rebase; approvals: 0; up-to-date rule: off -> REFUSED` / `R2 is not done, or the up-to-date rule is on: stop and tell the TL` | 1 |
| R-2 | `CalVer tags: API count 0, sorted list 0` / `NO LIVE CALVER TAG: baseline needed (section 4)` | 1 |
| R-1 (now) | `v2026.12.08` | 0 |
| R-3 (`v2026.12.08`) | `tags 0, branches 0, release PRs 0` / `VERSION FREE: v2026.12.08` | 0 |
| Baseline 1 | `CalVer tags: 0; Releases: 0; production head and commit date: <323a30d…> 2026-12-06T09:21:52Z` | 0 |
| R-1 (`AT` = head date) | `v2026.12.06` | 0 |
| R-3 (`v2026.12.06`) | `VERSION FREE: v2026.12.06` | 0 |
| Baseline 2 | `Production stamp: not read` (Production's host does not resolve) | 0 |
| Tag-absent read (Baseline 3, 8c, Rollback A) | `v2026.12.06`: absent; `v6-merge-2026-04-06`: `REFUSED: tag … already exists`; `v6-merge`: absent | 0 / 1 / 0 |
| Step 1a | `open PRs into production: 0` | 0 |
| Step 1b (against Production's host) | `STAMP NOT READ` | 1 |
| Step 1c | `production 323a30d` gives NOT STAGING; `staging null` and `staging` give NO COMMIT; `staging 9FCC15F` (upper case) gives NO COMMIT; `staging 0000000` gives SHA NOT RESOLVED; `staging 323a30d` gives NOTHING TO RELEASE; `staging 9fcc15f` resolves, ahead by 66 | refusals print REFUSED |
| Step 4a on #762 | `step2 GREEN: false`, `step3 GREEN: false`, `approver comment: false`, `BRANCH NOT READ` | 1 |
| Step 8a on #762 | `REFUSED: NOT MERGED INTO production (MERGED into main)`; with `v2026.12.8`: `REFUSED: not a CalVer version` | 1 |
| 8a's parent and tree lines on real commits | `production` head as the merge, with its 2nd parent: `TREES DIFFER`; with its 1st parent: `not a merge commit of the release branch`; `main`'s head: `merge commit not on production (ahead)` | 1 |
| §12 activity (since 2026-01-01) | `pr_merge: 0; push: 0; force_push: 0` (log: `branch_creation 323a30d` only) | 0 |
| R-6 fixtures (9) | clean and kept-SHA files: `R-6 OK`; vercel-app, email, a bare at-sign, a CRLF at-sign line, GitHub URL, other 40-hex: `R-6 REFUSED` with the right count; empty file: `R-6 EMPTY FILE` | 0 / 1 |

### Guards

- `npx jest tests/release-runbook.guard.test.ts tests/release-notes-config.guard.test.ts`: **2 suites, 17 of 17**.
- `npm run test:gate -- tests/release-runbook.guard.test.ts`: **1 suite collected, 11 of 11** (SA-W8 holds in this `.claude/worktrees` checkout).
- `npx tsc --noEmit --strict … tests/release-runbook.guard.test.ts` (the file alone): exit 0.

### Mutations (QA's own; none reuses Dev's list)

Each: one exact replacement (old text found exactly once, CRLF kept for CRLF files), written to a temp file and renamed over the original. Then the guard ran, and the in-memory original was written back by temp and rename. All 29 restores were SHA-256 equal. At the end, all five targets were byte-equal to the start, `git status` was unchanged, and no temp file was left.

| # | Case | File | Mutation | Result |
|---|---|---|---|---|
| Q-1 | G-1 | RM | keyword `release-rolled-back` → `release-rollback` in the table | G-1 fails |
| Q-2 | G-1 | RM | the R11.1-era sentence put back after "(3) Releases" | G-1 fails |
| Q-3 | G-2 | RM | a 12th never-list item appended | G-2 fails |
| Q-4 | G-2 | RM | item `7.` written `7)` | G-2 fails |
| Q-5 | G-3 | lifecycle | §5 pointer link → `RELEASE-RUNBOOK.md` | G-3 fails |
| Q-6 | G-4 | runbook | 8d's DELETE → `--method PATCH … -F force=true` | G-4 fails |
| Q-7 | G-4 | runbook | 1d → implicit POST with `--raw-field ref="refs/tags/$V"` | G-4 fails |
| Q-8 | G-4 | runbook | Rollback B2 `gh release edit … --latest --prerelease` | G-4 fails |
| Q-9 | G-4 | runbook | `npx vercel promote <deployment>` added to 4e's fence | G-4 fails |
| Q-10 | G-4 | runbook | prose inline code `gh api -X PUT …/pulls/1/merge` | G-4 fails |
| Q-11 | G-4 | runbook | re-cut DELETE → `--method "DELETE"` on `heads/production` | G-4 fails |
| Q-12 | G-5 | runbook | Rollback A's `--latest=false` removed | G-5 fails |
| Q-13 | G-5 | runbook | R-5b's `previous_tag_name` removed | G-5 fails |
| Q-14 | G-5b | runbook | Baseline 3: refusal line and read line swapped | G-5b fails |
| Q-15 | G-5b | runbook | 8c: fence closed and reopened between the refusal and the create | G-5b fails |
| Q-16 | G-6 | runbook | R-2's node regex suffix `?` → `*` | G-6 fails |
| Q-17 | G-6 | runbook | a trailing-backslash line continuation in R-3 | G-6 fails |
| Q-18 | G-6 | runbook | R-2 list path `tags/v` → `tags/v*` | G-6 fails |
| Q-19 | G-7 | runbook | 1f `--add-label release` → `hotfix` (not excluded by `release.yml`) | G-7 fails |
| Q-20 | G-8 | runbook | 8a `startswith("Release smoke: step 7,")` without the comma | G-8 fails |
| Q-21 | G-8 | smoke runbook (CRLF) | step-2 example header loses its comma | G-8 fails |
| Q-22 | G-8 | runbook | 4a filter → `select(.author_association != "NONE")` | G-8 fails |
| Q-23 | G-8 gap probe | runbook | 4a filter widened with `or … == "CONTRIBUTOR"` | **guard passes** → QA-B2 |
| Q-24 | G-9 | runbook | canary message renamed | G-9 fails |
| Q-25 | G-9 | runbook | `timeZone: process.env.TZ_NAME` | G-9 fails |
| Q-26 | G-9 gap probe | runbook | output from `toISOString()` (UTC) instead of `f(at)` | guard passes (note 9; accepted) |
| Q-27 | G-10 | runbook | `/home/runner/work` in prose | G-10 fails |
| Q-28 | G-10 | runbook | Baseline 2's host → a `supabase[.]co` host | G-10 fails |
| Q-29 | G-10 | runbook | `2026-12-08` → an 8-digit date | G-10 fails |

Every non-probe mutation failed exactly its target case and no other.

### Line endings, R11.1 record, public text

- `git diff --stat` equals `git diff --ignore-space-at-eol --stat`: 6 files, +101 −31.
- CRLF kept, 0 bare LF in each: `release-manager.md` (186 CRLF), `team-leader.md` (192), the lifecycle doc (373), the requirement (427), the smoke runbook (127), the R11.1 workplan (881). LF only: the runbook (785), the guard (270), this workplan.
- **R11.1 record unchanged:** the R11.1 workplan was last written at 09:21 local, before any R11.2 file, and its diff holds only the merge, D-2 and W-4 record. The requirement's R11.1 lines (the §0 R11.1 row, AC-1 and AC-2 ticked, the "R11.1 merged and verified" row) are present and agree with that record. Not tested further, as the brief says.
- **Public-repo grep** of the three new files in full and every added line of the tracked diffs: 0 emails; 0 at-logins; 0 personal paths (the only hits are the approver's first name, already used across the tracked docs, and the word `AppData` inside G-10's own regex); 0 Supabase hosts; 0 project refs; 0 ruleset IDs; 0 owner names in a URL; 0 runs of 8+ digits; vercel-app appears only as the name of the check. The only host is Production's public product domain in Baseline 2, which already appears in 7 places in tracked docs. One 40-hex SHA is among the added lines: the D-2 config comment in the R11.1 record (a public commit id).

### Final Status

- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — Dev should fix QA-B1 (Medium) and QA-B2 (Low) before RM commits. QA re-checks those hunks only. No High bug is open, and nothing here can run against `production` today: R-4 refuses every release until R2.

### QA re-check

**QA — 2026-12-08.** This re-checks Dev's [QA fixes](#qa-fixes) (QA-B1, QA-B2, and notes 1 to 7 and 10; notes 8 and 9 are accepted). The rules were the same as before, with no GitHub write at all this time (D-3 is done). Every block below was extracted verbatim from the runbook's fences, with only its placeholder line filled in, and run against scratch files or live reads.

**Verdict: FAIL.** QA-B1 is fixed. QA-B2 is fixed for the case it named (Q-23 now fails G-8). The re-check found one Medium defect in the rollback path Dev touched for note 1 (QA-B3). That defect was already in the round-1 text, and QA missed it then. It also found one Low gap in the fixed G-8 (QA-B4). Both are small, docs or test only.

#### Remaining bugs (must fix before commit)

1. **QA-B3: Rollback B cannot fill `LAST` before B1, so its rollback line would name the wrong version.** File: `docs/runbooks/RELEASE_RUNBOOK.md`, §9 "Release already published", the Rollback-line block and Rollback B1. Severity: **Medium**.
   - **The order as written:** save the published body as `release-<v>.md`, then put the rollback line first, then R-6, then B1 (`gh release edit … --title … --notes-file release-<v>.md`), then R-2, then B2.
   - **The circular step:** the rollback line needs `LAST` = "R-2's PREVIOUS LIVE TAG". Before B1, the Release is still titled `<v>`, so R-2 returns `<v>` itself: it is the newest CalVer tag, it is reachable from `production`, and its name does not hold "Rolled back". Dev's own deviation note says this for B2.
   - **What happens:** followed literally, the public Release text says "Production runs `<v>`", naming the version that was just rolled back. The other choice is that RM cannot fill `LAST` and stops. The text is reversible, but it is wrong in public at exactly the moment it matters.
   - **Fix (suggested):** B1 retitles only (`--title`), with its read-back. Then R-2 gives `LAST`. Then the rollback-line block runs on the saved body, then R-6. Then a notes edit, `gh release edit <v> --notes-file …` (an allowed flag), with a read-back. Then B2. G-4 already allows those flags.
   - **Fixed by Dev:** §9 "Release already published" is a numbered order of seven steps: B0 saves the body, B1 retitles only, R-2, the Rollback line block, R-6, B2 edits the notes and reads the first line back, B3 marks `LAST` latest (the old B2). The Rollback line block refuses `LAST` = `<v>`. New guard case G-12 pins the order. See [QA re-check fixes](#qa-re-check-fixes).
2. **QA-B4: G-8 still misses a widening written on the next line.** File: `tests/release-runbook.guard.test.ts` (G-8). Severity: **Low**.
   - **Mutation R-30:** add the line `  // .` straight after step 4a's `select(.author_association == "OWNER" or .author_association == "MEMBER")` line.
   - **Result:** the guard passes. The `select` line still ends with the pinned closed form, and the new line does not contain `/comments`.
   - **Proof it is real:** checked in gh's jq on #762's comments (a read). `[.[] | select(.author_association == "NOSUCH")] | length` gives 0. The same filter with `// .` on the next line gives 1, so a non-member comment passes. jq's `//` binds tighter than `|`, so it reads as `.[] | (select(…) // .)`.
   - **Fix (suggested):** G-8 also pins the line after each comment read, exactly `| (.body | sub("^[[:space:]]+"; "")) as $b` after its indentation.
   - **Fixed by Dev:** G-8 requires that line, in the same block, right after each of the two comment reads. R-30 now fails G-8.

#### Checks

| What the TL asked | Result |
|---|---|
| 1. QA-B1 reproduction, 4f | No `checks-<v>.md`: `MISSING OR EMPTY: checks-v2099.01.01.md, stop`, exit 1, and no `body4` written. Empty `checks`: same, exit 1. No `migrations`: refused. Empty `notes`: refused. All six present: `built body4-…`, exit 0; 7 headings; the Checks section holds the file's line |
| 1. 8b | No `applied`: refused, exit 1, and no `release-<v>.md` written. Empty `applied`: refused. Empty `notes`: refused. No `notes`: refused. Both present: built, exit 0. A note naming the release PR #77: `REFUSED: 1 note lines name the release PR #77`, exit 1 |
| 1. The new Rollback-line block | No file and empty file: refused, exit 1. Present: the first line is `Rolled back on 2099.01.01 (Israel time). Production runs v2098.12.31.`, then a blank line, then the old text; no temp file left. Not idempotent: a second run adds a second line (note R-1 below) |
| 1. Step 4e (a read, PR #762, into scratch) | `checks-v2099.01.01.md: 7 lines`, all `pass` |
| 2. Q-23 against G-8 | **G-8 fails** (fixed). R-30, QA's own widening, passes: QA-B4. R-31, another widening (`, (.[] \| select(… "CONTRIBUTOR"))` on the next line), also passes the guard. In gh's jq it errors (`expected an object but got: string`), so the read fails and step 4a or 8a refuses: it fails closed and is not a real widening |
| 3. G-11, QA's own mutations | R-32 (8b's loop uses `-e` instead of `-s`): G-11 fails. R-33 (8b's loop moved after its first `cat`): G-11 fails. R-35 (the rollback-line block also reads `applied-<v>.md`, which its loop does not name): G-11 fails. Gap probe R-34: drop `checks` from 4f's loop **and** write the read as `cat "$W/checks-${V}.md"`. The guard passes, because G-11 sees only the `-$V.md` spelling. It takes two coordinated edits, so it is recorded as note R-2, not a bug |
| 4. The 4d scan on fixtures (the scan lines verbatim, the `git diff` producer replaced by `cat <fixture>`, `git grep` against `production`'s real tree) | Two names on one line: both `NEW`. `['X']` and `["X"]`: both `NEW`. A `+++ b/…process.env.X…` header: ignored. Context and removed lines: ignored. `process.env.NODE_ENV` (already on `production`): not listed. A repeated name: listed once. A lower-case name: listed. Destructuring: shown in the by-eye list. `process.env[key]` normalises to `key`, which `production` already has, so it is not listed (a harmless false candidate). Real range 323a30d to 9fcc15f (local objects): `NEW: INSIGHT_HYPOTHESES_ENABLED`, and 3 destructuring lines; this matches Dev |
| 4. No fetch, no backslash, no write | The rewritten scan lines hold no `git fetch`, no backslash, no redirect and no local git write: only `git diff`, `grep`, `sed`, `awk`, `git grep -qwF` and `head`. The block's single `git fetch --no-tags origin main production` is the RB-4-approved line and is unchanged (old and new 4d blocks differ only in the scan lines) |
| 5. §12 | Live (since 2026-01-01): `pr_merge: 0; push: 0; force_push: 0`, `ACTIVITY MISMATCH`, **exit 1**. Fixture `pr_merge: 1; push: 0; force_push: 0`: `ACTIVITY OK`, **exit 0**. `pr_merge: 2`, `push: 1`, `force_push: 1`, `PAGE FULL` and empty: each exit 1 |
| 6. Guards | 2 suites, **18 of 18**. Gate: **1 suite collected, 12 of 12** |
| 7. Line endings | `git diff --stat` equals `--ignore-space-at-eol --stat`: 6 files, +104 −33. CRLF, 0 bare LF: RM file 186, TL file 192, lifecycle 373, requirement 428, smoke runbook 127, R11.1 workplan 881. LF: the runbook 826, the guard 300, this workplan |
| 8. Public grep and backslash + hex | See below |
| 9. R11.1 record | The R11.1 workplan's SHA-256 is identical to round 1. The requirement's R11.1 lines (the §0 R11.1 row, AC-1 and AC-2 ticked, the "R11.1 merged and verified" row) are unchanged in the diff |
| Notes 2, 5, 6, 7, 10 | Note 2: 8c prints `RELEASE OK: $url` (see R-3 below). Note 5: all 19 "§" in the runbook name their document (lifecycle, runbook, github-ops, or "of the lifecycle"). Note 6: R11-FR7 says "any state", and a dated note sits under C-10 with SA's sentence unchanged. Note 7: never-list item 4 names the baseline exception and is still one line (G-2 green). Note 10: the SA-C4.2 row records `<full release SHA>` |
| No GitHub write | Releases 0, tags 1 (the April tag), `release/*` branches 0, PRs into `production` 0, read after the work |

#### Notes (nice to fix)

- **R-1:** the Rollback-line block is not idempotent. A second run, for example after an R-6 refusal is fixed, adds the line twice, and nothing catches it. A guard such as `head -n 1 … | grep -q '^Rolled back on' && refuse` would.
- **R-2:** G-11 matches only `cat "$W/<name>-$V.md"` (R-34). A regex that also accepts `${V}`, or a check on any `"$W/…-` read, would close it.
- **R-3:** on an HTTP error, `gh api … --jq .html_url` writes the error JSON to stdout (checked on a tag with no Release: the output starts `{"message":"Not Found"…`). So 8c's `[ -n "$url" ]` cannot fail, and could print `RELEASE OK: {"message":…}` after a transient error. The other read-backs make that very unlikely. Suggest `|| { echo "URL NOT READ"; exit 1; }` on that line.
- **R-4:** §12's `PAGE FULL` check counts the whole page, not entries since the cut. Once `production`'s activity log passes 100 entries, every first-run check refuses and must be read by hand. It fails closed, so this is fine for the first release.

#### Mutations, this round

Each mutation was applied by temp file and rename, and restored from the in-memory copy. Every restore was SHA-256 equal; afterwards every target was byte-equal to the start, and no temp file was left.

| # | Case | Mutation | Result |
|---|---|---|---|
| Q-23 | G-8 | 4a filter widened with `or … == "CONTRIBUTOR"` | **G-8 fails** (QA-B2 fixed) |
| R-30 | G-8 | `  // .` on the line after 4a's `select(…)` | guard passes; a real widening in gh's jq: **QA-B4** |
| R-31 | G-8 | `, (.[] \| select(… "CONTRIBUTOR"))` on the line after 8a's `select(…)` | guard passes, but the jq errors at run time, so it fails closed |
| R-32 | G-11 | 8b's loop tests `-e` instead of `-s` | G-11 fails |
| R-33 | G-11 | 8b's loop moved after its first `cat` | G-11 fails |
| R-34 | G-11 probe | 4f: `checks` dropped from the loop and read as `cat "$W/checks-${V}.md"` | guard passes (note R-2) |
| R-35 | G-11 | the rollback-line block also `cat`s `applied-<v>.md` | G-11 fails |
| Q-1 to Q-29 re-run | all | round 1's 27 non-probe mutations against the new guard (Q-9's anchor updated to 4e's new comment) | all 27 still fail exactly their target case; no regression |

#### Public grep and backslash + hex

The scan covered the runbook and the guard in full, and the requirement and RM file hunks: 0 emails, 0 logins, 0 Supabase hosts, 0 project refs, 0 ruleset IDs, 0 owner URLs, 0 runs of 8+ digits, and vercel-app only as the check's name. The only host is Production's public domain, as in round 1. The guard, the runbook and every added tracked line hold no backslash followed by a hex digit. The new fences' only backslashes are jq `\(` interpolations: 4e 2, 8c 9, §12 3. 4d, 4f, 8b and the Rollback-line block have none.

### QA re-check fixes

**Dev — 2026-12-08.** Same rules: files only, every `gh` and `git` call a read, the R11.1 record untouched. Only the runbook, the guard and this workplan changed.

| Item | Fixed by Dev |
|---|---|
| QA-B3 | §9 "Release already published" now lists the order as seven numbered steps: (1) **Rollback B0** saves the published body as `release-<v>.md` (a read into scratch); (2) **Rollback B1** retitles only, `gh release edit "$V" --title …`, with the exact-title read-back; (3) **R-2** gives `LAST`; (4) the **Rollback line** block, which now refuses when `LAST` equals `<v>`; (5) **R-6**; (6) **Rollback B2**, new: refuses unless the file starts with the rollback line, then `gh release edit "$V" --notes-file …`, then reads the published body's first line back (CR stripped in jq) and compares it with the file's; (7) **Rollback B3**, the old B2, marks `LAST` latest. §11 has two new rows (the Rollback line block's refusals; B2's). §12 lists no rollback check, so it needed no change. **G-12** pins it: the seven numbered steps in that order, B1's edit with `--title` and no `--notes-file`, B2's with `--notes-file` and no `--title`, and the `LAST` = `<v>` refusal line |
| QA-B4 | G-8: the line right after each comment read, in the same block, is exactly `\| (.body \| sub("^[[:space:]]+"; "")) as $b` after its indentation |
| R-1 | The Rollback line block refuses when the file's first line already starts with "Rolled back on " and prints it: "REFUSED: the rollback line is already first, not added again: …". The prose says RM then goes on to R-6. Refusing rather than skipping keeps an earlier wrong line visible |
| R-2 | G-11 reads `cat "$W/<name>-$V.md"` with `$V` or `${V}` (and `$W` or `${W}`) |
| R-3 | 8c's URL read ends `\|\| { echo "URL NOT READ"; exit 1; }`. Every other one-line `x="$(gh …)"` read in a fence that had no guard (24 in all: `gh api`, `gh pr view`, `gh release view`, `gh label list`) now ends `\|\| { echo "NOT READ"; exit 1; }`. R-4's multi-line read already had one |
| R-4 | **Accepted, no change.** §12's `PAGE FULL` counts the whole page, so once `production`'s activity passes 100 entries the check refuses and is read by hand. It fails closed |

| Check | Result |
|---|---|
| Both guards | 2 suites, **19 of 19** (G-1 to G-12 with G-5b, and R11.1's T-1 to T-6) |
| Gate | **1 suite collected**, 13 of 13 |
| Rollback B, read-only, fixtures | B0 on a tag with no Release (a read): `release not found`, `BODY NOT READ: stop`, exit 1. B1 not run (it writes): its edit line has `--title` only. The Rollback line block with `LAST` = `<v>` (what R-2 would return before B1): `REFUSED: LAST is v2099.01.01 itself; …`, exit 1. With `LAST` = the previous tag: the line is first, exit 0. Run again: `REFUSED: the rollback line is already first, not added again`, exit 1, one rollback line in the file. B2 cut before its write: the precheck passes on that file and refuses a file without the line. B2's read-back filter in gh's jq on a CRLF body gives the first line without the CR. B3 not run (it writes) |
| 8c's URL read (a read) | On a tag with no Release: `gh: Not Found (HTTP 404)`, `URL NOT READ`, exit 1 |
| Mutations, new | 6 runs, restored by SHA-256 each time. G-8 failed for QA's R-30 (`// .` after 4a's select) and the same on 8a. G-11 failed for QA's R-34 (`checks` dropped from 4f's loop and read as `${V}`). G-12 failed for: steps 2 and 3 swapped (R-2 before the retitle); B1 setting `--notes-file` again; the `LAST` = `<v>` refusal removed |
| Mutations, earlier sets re-run | All 20 (SA-C1, SA-C3, SA-C4, N-4, QA-B1, QA-B2) still fail their case |

### QA re-check 2

**QA — 2026-12-08.** This re-checks Dev's [QA re-check fixes](#qa-re-check-fixes): QA-B3, QA-B4, and notes R-1 to R-3 (R-4 is accepted). The rules were the same as before, with no GitHub write; reads only, afterwards releases 0, tags 1, `release/*` branches 0, PRs into `production` 0. Blocks were extracted verbatim from the runbook's fences, with only their placeholder line filled in. Only the runbook and the guard changed since round 2. The six tracked files are byte-equal to round 2 (SHA-256).

**Verdict: PASS.** QA-B3 and QA-B4 are closed, and R-1 to R-3 are applied and work. Two small guard notes remain (G-1 and G-2 below). They are not bugs, and nothing needs fixing before commit.

| What the TL asked | Result |
|---|---|
| 1. R-30 and R-34 | R-30 (`  // .` after 4a's `select`): **G-8 fails**. R-34 (`checks` dropped from 4f's loop and read as `${V}`): **G-11 fails**. A variant, R-30b, puts `// .` after the pinned `as $b` line instead. The guard passes, but in gh's jq that filter does not parse (`unexpected token "//"`), so the read fails and the step refuses. It fails closed and is not a widening |
| 2. G-12, QA's own mutations | R-36 (B2's notes edit also sets `--title`): **G-12 fails**. R-37 (the B1 and B2 fences swapped, the numbered steps unchanged): **G-12 fails**. R-38 (numbered steps 3 and 4 swapped, so R-2 comes after the rollback line): **G-12 fails**. Dev's list did not cover any of the three |
| 3. Reordered rollback blocks, read-only, on scratch fixtures | **B0** on a tag with no Release (a read): `release not found`, `BODY NOT READ: stop`, exit 1. **Rollback line** with `LAST` = `<v>`: `REFUSED: LAST is v2099.01.01 itself; R-2 runs after the retitle (Rollback B1)`, exit 1, and the file is unchanged. With `LAST` = the previous tag: the line is first, exit 0. **Second run**: `REFUSED: the rollback line is already first, not added again: …`, exit 1; the file still holds one rollback line and no temp file. **B2 precheck** (the block cut just before its `gh release edit`; the cut copy holds no `gh` call): it passes on a file that starts with the line, refuses a file without it, and refuses an indented line, each exit 1. **B2's read-back filter**, verbatim (`.body \| split([10] \| implode)[0] \| rtrimstr([13] \| implode)`), on a real CRLF body (PR #712, a read): the raw first line ends with CR, the filtered one does not. B1, B3 and B2's write were not run |
| 4. Newly guarded reads | 25 found (24 plus 8c's URL), each a former unguarded line with only `\|\| { echo "NOT READ"; exit 1; }` added. All 35 fences pass `bash -n`. **Sampled 15, across 11 blocks.** Success (the new line and the old unguarded line both run; assigned values compared by SHA-256): 1f `got`, 4g `chk`, 8a `title` and Re-cut `s` (all on #762); B1 `ref` (an existing tag); 8d `n` (0); 4c `now` (label total). All 7 are identical. Failure: 8c `url` on a tag with no Release gives `URL NOT READ`, exit 1, where the old line assigned the 404 JSON. Baseline 3 `latest` (no Release yet), Rollback A `name`, 1d `got` (no branch), 8c `body`, and Re-cut `s` (a PR number that does not exist) each give `NOT READ`, exit 1. 4c `now` and 8d `n` with an invalid token give `NOT READ`, exit 1. In all 8 failure cases nothing was assigned and the block stopped |
| 5. Guards and gate | 2 suites, **19 of 19**. The gate collects **1 suite, 13 of 13** |
| 6. Line endings, public text | `git diff --stat` equals `--ignore-space-at-eol --stat`: 6 files, +104 −33. The six CRLF files have 0 bare LF. The runbook (859) and the guard (324) are LF. Public grep of the runbook, the guard and every added tracked line: 0 emails, logins, Supabase hosts, project refs, ruleset IDs, owner URLs and 8+ digit runs, and no vercel-app host. The only host is Production's public domain, as before. No backslash followed by a hex digit; the fences' only backslashes are jq `\(` |
| 7. R11.1 record | The R11.1 workplan and the requirement have the same SHA-256 as round 2, so they are untouched |

**Mutations this round:** 9 runs (R-30, R-30b, R-34, R-36, R-37, R-38, and probes R-39 and R-40), each restored from the in-memory copy by temp file and rename. Every restore was SHA-256 equal, and the runbook was byte-equal to the start afterwards.

**Notes (non-blocking):**

- **G-1:** G-12 does not pin B2's "starts with the rollback line" precheck. Probe R-39 removes it, and the guard passes. Without the precheck, B2 could publish a body that lacks the line, though R-6 and the read-back would still run.
- **G-2:** G-12 does not pin the rollback-line block's second-run refusal. Probe R-40 removes it, and the guard passes. Both are one-line pins if SA wants them.

### Final round: SA short check and QA re-check 2

**SA short check — 2026-12-08** (a read-only check; recorded here by Dev, because QA was this workplan's only writer that round). The reorder of Rollback B is **approved with fix 1** below. The sweep that guarded 25 reads (24 plus 8c's URL read) is **approved**: the absence reads use `matching-refs`, which answers `[]` with exit 0, so no read that is now guarded needed to tolerate a failure. SA asked for fixes 1 to 3; QA's re-check 2 added notes G-1 and G-2 (probes R-39, R-40).

**Dev — 2026-12-08.** Same rules: files only, every `gh` and `git` call a read, the R11.1 record untouched. Only the runbook, the guard and this workplan changed.

| Item | Fixed by Dev |
|---|---|
| SA fix 1 (Medium): the Latest window | §9 "Release already published" is now eight numbered steps: B0, B1, R-2, **B3** (`LAST` latest at once), the Rollback line block, R-6, B2, **B3 again**, last. The prose says why: between B1 and the latest mark the public Release reads "Rolled back — not live" with the Latest badge, and running B3 last undoes any latest mark the notes edit put back on `<v>`. The B3 block now sits right after B1, its header says it runs twice, and it prints `LATEST OK`; B2 ends "now run Rollback B3 again", and a line after it says the rollback is recorded when the second B3 prints `LATEST OK`. G-12's keys are the eight steps, and G-12 also pins the fence line `gh release edit "$LAST" --latest …`. §12 names no rollback order, so it is unchanged |
| SA fix 2 (Low): the second run | When the file already starts with "Rolled back on ", the Rollback line block prints `first line: …` and `ALREADY FIRST: nothing added; go on to R-6`, and exits **0**. `LAST` = `<v>` still refuses with exit 1. The prose and the §11 row are updated (the second run is no longer a refusal) |
| SA fix 3 (Low): step 4e | 4e first reads `production`'s ruleset (the endpoint R-4 reads) and counts its `required_status_checks` rules, with a `NOT READ` guard. If `gh pr checks` leaves the file empty, the block writes "no required checks on production yet (R3 Part 2)" itself, only when that count is 0, and otherwise stops with `NOT READ: no checks came back, but production has a required-checks rule; stop`. The prose says an empty answer is not proof of "none". §11 has the row. New guard case **G-13** pins the read, the refusal and the write, in that order, and that the "no required checks" line is written in one place only |
| QA G-1 (R-39) | G-12 pins B2's precheck line and that it comes before B2's notes edit, in the same block |
| QA G-2 (R-40) | G-12 pins the `ALREADY FIRST` line with its `exit 0` |

| Check | Result |
|---|---|
| Both guards | 2 suites, **20 of 20** (G-1 to G-13 with G-5b, and R11.1's T-1 to T-6) |
| Gate | **1 suite collected**, 14 of 14 |
| Fix 2, verbatim on fixtures | First run: the line is first, exit 0. Second run: `first line: Rolled back on 2099.01.01 (Israel time). Production runs v2098.12.31.`, `ALREADY FIRST: nothing added; go on to R-6`, exit 0, one rollback line in the file. `LAST` = `<v>`: `REFUSED: …`, exit 1 |
| Fix 3, verbatim, `gh` replaced by a shell function (the ruleset filter runs in gh's jq over a fixture; `gh pr checks` faked) | Empty checks and a required-checks rule with 10 checks (as `production` today): `NOT READ: no checks came back, but production has a required-checks rule; stop`, exit 1. Empty checks and rules without one (`pull_request`, `deletion`): the "no required checks" line is written, exit 0. Empty checks and no rules (`[]`): the same, exit 0. Empty checks and a failed ruleset read: `NOT READ`, exit 1. Checks returned and the rule present: the file holds the checks, exit 0. The real ruleset read alone (a read): `1` |
| Mutations, new | 8 runs, restored by SHA-256 each time. G-12 failed for: the first B3 step removed (steps renumbered); the last B3 step removed; B3's edit line removed; R-39, B2's precheck removed; R-39, the precheck moved after the write; R-40, the second run back to exit 1. G-13 failed for: the required-checks refusal removed; the ruleset read replaced by `rules=0` |
| Mutations, earlier sets re-run | All 26 earlier ones (SA-C1, SA-C3, SA-C4, N-4, QA-B1 to QA-B4, R-34, QA-B3 order) still fail their case. One anchor in the QA-B3 order mutation was updated to the new step-3 wording |

---

## Commit Info

*(RM)*

| Item | Value |
|---|---|
| Branch | `feature/r11-2-release-runbook`, cut from `main` at `9fcc15f8` |
| Commit A | `caa4707c` docs(workplans): record the R11.1 merge and live checks |
| Commit B | `71d4ebd8` docs(requirements): R11 status after the R11.1 merge and R11.2 |
| Commit C | `1bfbe8cf` docs(release): release runbook for steps 1, 4 and 8 (R11.2) |
| Commit D | docs: fill in the R11.2 PR number (this record and the lifecycle R11 row) |
| PR | #770 into `main`, label `internal`; opened on Barak's chat OK of 2026-12-08 ("Yes, open the PR"). Not on auto-merge: that approval covers commit, push and PR only |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | SA final check | APPROVED. Rollback B in eight steps, B3 straight after R-2 and again last, so after a stop the public Release is never left both "Rolled back" and Latest, except at the unavoidable B1-to-R-2 read step. ALREADY FIRST exits 0. Step 4e's empty-file "none" is gated on the same rules endpoint R-4 reads (live: 1 rule). G-12 and G-13 are non-vacuous. 20 of 20; the gate passes 14 of 14; stat equal; CRLF kept. Ready for Barak's diff review |
| 2026-12-08 | SA short check and final fixes | SA (read-only, recorded by Dev): the Rollback B reorder approved with fix 1; the 25-read sweep approved. Dev: fix 1, Rollback B runs B3 right after R-2 and again last (eight steps); fix 2, the Rollback line's second run prints `ALREADY FIRST` and exits 0; fix 3, step 4e writes "no required checks" only when `production` has no required-checks rule, else `NOT READ`. G-12 pins the eight steps, B3's edit, B2's precheck (R-39) and the second-run branch (R-40); new G-13 pins fix 3. Guards 20 of 20; gate 1 suite, 14 of 14; 8 new mutations fail their case, 26 earlier ones still do |
| 2026-12-08 | QA re-check 2 | PASS. QA-B3 closed: on fixtures, B0 refuses a missing Release, the rollback line refuses `LAST` = `<v>` and a second run, B2's precheck refuses a file without the line, and B2's read-back strips CR on a real CRLF body. QA-B4 closed: R-30 fails G-8. R-2: R-34 fails G-11. G-12 fails QA's three new mutations (B2 with `--title`, B1 and B2 fences swapped, steps 3 and 4 swapped). R-3: 15 of the 25 newly guarded reads sampled, 7 successes byte-identical to the old line and 8 failures giving NOT READ, exit 1. Guards 19 of 19; the gate collects 1 suite, 13 of 13. CRLF kept; public grep clean; R11.1 record untouched. Two non-blocking guard notes (B2's precheck and the second-run refusal are not pinned) |
| 2026-12-08 | QA re-check fixes | Dev: QA-B3, a published Release is rolled back in a fixed order (B0 save, B1 title only, R-2, the rollback line, R-6, B2 notes with a read-back, B3 latest) and the rollback line refuses `LAST` = `<v>`, pinned by new G-12; QA-B4, G-8 pins the line after each comment read. R-1 the rollback line refuses a second run; R-2 G-11 reads `${V}`; R-3 every `gh` read into a variable refuses on an error, 8c's URL read included. R-4 accepted. Guards 19 of 19; gate 1 suite, 13 of 13; 6 new mutations fail their case, 20 earlier ones still do |
| 2026-12-08 | QA re-check | FAIL. QA-B1 fixed: 4f, 8b and the Rollback-line block refuse a missing or empty file, and build when all are present. QA-B2 fixed for Q-23. Notes 2, 5, 6, 7 and 10 are confirmed. The 4d scan is right on every fixture and on the real range; §12 exits 1 live and 0 on the exact fixture. Guards 18 of 18; the gate collects 1 suite, 12 of 12. 7 new mutations and round 1's 27 re-run, each restored by SHA-256. CRLF kept; public grep clean; R11.1 record untouched. Open: **QA-B3 (Medium)**: Rollback B needs `LAST` before B1, but R-2 returns the rolled-back version until B1 retitles it, so the public line would name the wrong version. **QA-B4 (Low)**: G-8 misses a `// .` widening on the line after the `select`, a real widening in gh's jq. Notes R-1 to R-4 |
| 2026-12-08 | QA fixes | Dev: QA-B1, steps 4f and 8b and a new rollback-line block refuse a missing or empty scratch file, 4e saves `checks-<v>.md`, the prose names all six files, new guard case G-11; QA-B2, G-8 pins the author filter closed (Q-23 now fails). Notes 1 to 7 and 11: the rollback-line command, 8c prints the Release URL, 4d lists every env name in both forms and shows destructuring lines, §12 compares and exits, every section sign says lifecycle or runbook, R11-FR7 and a dated C-10 note, the baseline exception on never-list item 4, the SA-C4.2 row. Notes 8 and 9 accepted. Guards 18 of 18; gate 1 suite, 12 of 12; 8 new mutations, each failing its case |
| 2026-12-08 | QA | PASS WITH NOTES. Guards 17 of 17; the gate collects 1 suite, 11 of 11. D-3: the strip leaves an at-sign only in #521 and #689 (the positive control), New Contributors false, 0 vercel-app, 0 GitHub URLs, Full Changelog true, releases and tags 0 before and after. Runbook blocks run verbatim, read-only: R-4 REFUSED, exit 1; R-2 NO LIVE CALVER TAG; R-3, Baseline 1 and 2, the tag-absent reads, 1a, 1c, 4a, 8a and §12 all behave as written. 29 QA mutations: each case G-1 to G-10 and G-5b fails at least once, and every file was restored with SHA-256 equal. CRLF kept; public grep clean. QA-B1 (Medium): steps 4f and 8b fail open when a section file is missing, and the prose names four files where 4f needs five. QA-B2 (Low): G-8 misses a widened author filter. 11 usability notes |
| 2026-12-08 | SA check of SA-C4 and N-4 | APPROVED; Code Approved for QA. Smoke runbook header format pinned, with step-3-close and step-7 examples that match steps 4a and 8a. G-8 asserts both. WRITE_UNIT catches a quote-glued short flag with no new false positive. Requirement Integration Points updated. 17 of 17; the gate collects 1 suite, 11 of 11; CRLF kept. Step-2 example: change to `<full release SHA>` for consistency, non-blocking, no further SA check |
| 2026-12-08 | SA-C4 and N-4 applied | Dev: RELEASE_SMOKE_RUNBOOK.md pins the full 40-character release SHA (and the full merge SHA at step 7) in the report header and gains step-3-close and step-7 example headers; step 4a's and 8a's filters match all three in gh's jq. G-8 asserts both new headers; G-4's short-flag write test also sees a quoted flag (N-4). Requirement Integration Points line and Change History; commit C gains the smoke runbook. Guards 17 of 17; gate 1 suite; 3 new mutations, each failing its case |
| 2026-12-08 | SA re-check | APPROVED: SA-C1 to SA-C3 and N-1 closed. Same-block tag-absent read pinned by G-5b. Step 1e/1f split. G-4's write test has no false positive on the runbook's reads, and the code review's bypasses and four variants all fail it. Guards 17 of 17; the gate collects 1 suite, 11 of 11. N-2 ruled a fold-in (SA-C4): the smoke runbook pins full SHAs in the report header, gets step-3-close and step-7 example headers, and G-8 asserts both. SA checks that hunk before QA |
| 2026-12-08 | SA-C1 to SA-C3 fixed | Dev: the tag-absent read now sits right before each create (8c, Rollback A, Baseline 3), pinned by new guard case G-5b; step 1 split into 1e (body) and 1f (PR, label, read-back), re-cut, §11 and §12 updated; G-4 closes the implicit-POST, `--method=` and any-case bypasses and forbids `git/tags` and `refs/tags/` in writes; N-1: step 8b refuses a note line naming the release PR. N-2 checked, nothing changed: the smoke runbook does not say the header's SHA is 40 characters; a short one fails closed at step 8a. Guards 17 of 17; gate 1 suite; 9 new mutations, each failing its case |
| 2026-12-08 | SA code review | CHANGES REQUIRED, SA-C1 to SA-C3: the tag-absent read moves into each create block (8c, Rollback A, Baseline 3); step 1e is split so R-6 runs before the PR write; G-4 closes the implicit-POST and `--method=` bypasses. All of SA-R2-1 to SA-R2-11 are in the runbook text. Guards 16 of 16; the gate collects 1 suite. CRLF kept; R11.1 record untouched. AC-3, AC-4 and AC-7 met in substance. Deviations 1 to 3 and the G-8 fix approved. SA re-checks only the three fixes |
| 2026-12-08 | Code complete | Dev applied SA-R2-1 to SA-R2-11: `RELEASE_RUNBOOK.md` (baseline, steps 1, 4, 8, re-cut, rollback A and B, refusals, first live run); RM file (keywords, gates, never-list, no Auto-fix or Update branch); TL pointer; lifecycle §5, §5.1, §6, R11 row; requirement FR7, FR12, NFR, C-10 note, Change History; guard G-1 to G-10. 16 of 16 with R11.1's guard; gate collects 1 suite; 29 mutations, one G-8 miss found and fixed; the runbook's read-only blocks run verbatim (L-1 to L-7) |
| 2026-12-08 | SA workplan review | APPROVED WITH CHANGES SA-R2-1 to SA-R2-11. Comments count only from OWNER or MEMBER, with exact prefixes, and the step-4 brief carries the TL's relay. No Auto-fix or Update branch on a release PR, and R-4 also refuses the up-to-date rule. R-2 and the baseline fail closed on three reads. No backslash in any jq filter (the file form does not fix it: verified). The guard scans every fence and pins every write's target. The re-cut and the rollback steps are made explicit. The backfill waits for the TL's go. The requirement records RB-1 and RB-5. RB-1 to RB-11 ruled; D-1 to D-6 and D-8 confirmed, D-7 overruled in part. Scope exact, no cut |
| 2026-12-08 | Created | Dev workplan for R11.2: `RELEASE_RUNBOOK.md` (baseline, steps 1, 4 and 8, rollback, refusals, first-live-run checklist) with shared reads R-1 to R-6, tested in gh's jq and node; RM file (keywords, gates, never-list); TL pointer; lifecycle §5 pointer and steps 4, 5, 8, §5.1, §6; guard G-1 to G-10; read-only checks L-1 to L-7 and QA's D-3; RB-1 to RB-11 for SA. Live facts: no CalVer tag, the C-11 gate refuses today, Git Bash's `TZ` falls back to UTC silently |

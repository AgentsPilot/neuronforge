# Release Runbook

> **Last Updated**: 2026-12-08

## Overview

How the Release Manager (RM) agent, or an approver by hand, runs its part of a release ([DEVELOPMENT_LIFECYCLE.md §5](/docs/DEVELOPMENT_LIFECYCLE.md#5-release-flow--main-to-production)): the one-time baseline tag, step 1 (cut `release/vYYYY.MM.DD` at the commit Staging runs and open the draft release PR), step 4 (label the unlabelled PRs, write the body, mark the PR ready), step 8 (tag the merge commit, publish the GitHub Release, delete the release branch, hand off the flags), what RM records after a rollback, and RM's part in a hotfix and its merge back into `main` (runbook §10). It holds every command, read-back and refusal. [release-manager.md](/.claude/agents/release-manager.md) holds the trigger keywords, the gates and the never-list; the requirement is [R11](/docs/requirements/R11_RELEASE_PROCEDURE_REQUIREMENT.md).

Not here: the smoke test at steps 2, 3 and 7 ([RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md), QA's), applying migrations (the approver, step 5; the ledger and checker are R17), merging (the approver, step 6, and the hotfix PR's merge), the fix itself on a hotfix branch (a feature cycle) and moving released issues (R11.4).

**Today this runbook refuses every release and every hotfix.** The `production` ruleset still allows squash and rebase and needs no approval, so R-4 stops at step 1 and at the hotfix cut (runbook §3). R2 sets the ruleset; until then only the baseline (runbook §4) can run.

---

## Contents

1. [When it runs](#1-when-it-runs)
2. [Rules for every command](#2-rules-for-every-command)
3. [Shared reads](#3-shared-reads)
4. [The baseline (once)](#4-the-baseline-once)
5. [Step 1: cut the branch, open the draft](#5-step-1-cut-the-branch-open-the-draft)
6. [Step 4: label, write the body, mark ready](#6-step-4-label-write-the-body-mark-ready)
7. [Steps 5 to 7: not RM's](#7-steps-5-to-7-not-rms)
8. [Step 8: tag, publish, clean up](#8-step-8-tag-publish-clean-up)
9. [After a rollback](#9-after-a-rollback)
10. [Hotfix and merge-back](#10-hotfix-and-merge-back)
11. [Refusals](#11-refusals)
12. [First live run](#12-first-live-run)
13. [Change History](#change-history)

---

## 1. When it runs

| # | Lifecycle §5 point | Who | TL's trigger and what the brief must carry |
|---|---|---|---|
| 0 | Baseline, once, before the first release | RM | `RM release-baseline`. Brief: Barak's chat OK, quoted |
| 1 | Cut the branch, open the draft PR | RM | `RM release-cut`. Brief: the approver's name; that the approver can watch the 30 minutes after the merge; that there is no known Sev 1/2 on Staging; the Staging origin |
| 2 | Smoke on Staging | QA | `QA release-smoke staging` |
| 3 | Manual check, then the close re-run | Approver, then QA | The approver comments "checked on Staging" on the PR; then `QA release-smoke staging` |
| 4 | Body, ready | RM | `RM release-ready`. Brief: the PR number; the approver's "checked on Staging", relayed by the TL |
| 5 | Migrations; Production settings | Approver; each setting planned by DO and set by the user | — |
| 6 | Merge, with a merge commit | Approver | — |
| 7 | Post-deploy verify, 30-minute watch | QA, approver | `QA release-smoke production` |
| 8 | Tag, Release, branch, flags | RM | `RM release-publish`. Brief: the PR number; the approver's confirmation that step 7 passed, all four conditions including the 30-minute watch; the migrations applied; the flags confirmed |
| — | After a rollback | Approver rolls back; RM records | `RM release-rolled-back`. Brief: the PR number; the approver's statement that Production was rolled back |
| — | Re-cut, when Staging moved during steps 2–3 | RM | `RM release-cut` again, naming the draft PR to replace |
| — | Hotfix (lifecycle §6.1) and its merge back | RM, Dev, SA, QA, approver | The order and the briefs in runbook §10.1 |

A keyword whose brief is missing an item: stop and ask the TL. A keyword with no environment or PR where one is needed: never guess.

---

## 2. Rules for every command

- **Where.** Git Bash on Windows or a Linux shell, from a checkout of this repo, with `git`, `gh` and `node` (the same node the smoke uses). `gh` fills `{owner}` and `{repo}` in every API path; nobody types an owner name.
- **One block, one script.** Each block below is saved to a file in the scratch folder and run with `bash <file>`, on its own. Blocks call `exit`. Values pass between blocks as literals RM pastes at the top of the next block (the version, the full SHA, the PR number). Every block that decides prints one verdict line and exits non-zero on a refusal.
- **Scratch folder.** `"${TMPDIR:-/tmp}/release-work"`, outside the repo. Bodies and notes are built there, checked (R-6), then written. They are never the only copy of anything: the PR and the Release are.
- **Reads print named fields only** ([github-ops](/.claude/skills/github-ops/SKILL.md) §1): no actor, login, email or ID field, a list always with a limit, an error is "not read" and refuses.
- **Writes go through the API, and only these:** create `refs/heads/release/<v>`; create the draft PR; add a label to a PR; edit the PR body; mark it ready; create the tag and Release with one call, on the line right after a read in the same block confirms the tag does not exist (the create call quietly reuses an existing tag); edit a Release's title, notes or latest mark; delete `refs/heads/release/<v>`. For a hotfix (runbook §10), also: create `refs/heads/hotfix/<slug>` at `production`'s head; open the hotfix PR into `production` and add its two labels; create `refs/heads/merge-back/<slug>` at the hotfix's merge commit; merge `main` into it with the merges endpoint; open the merge-back PR into `main` and add its label; delete the two branches. No local branch or tag is ever made by this runbook, and no checkout is switched, stashed or reset. The one local git command is a fetch of `main` and `production`, always without tags (runbook §6), which is a read. The fix on a hotfix branch, and a merge-back conflict fix, are feature-cycle work in a dedicated worktree ([release-manager.md](/.claude/agents/release-manager.md) (1b)), not commands in this runbook.
- **A read-back after every write.** It fails when the write did not land as planned. A failed write or read-back: stop, report which one, never retry by force, never repair by hand.
- **Nothing automated ever writes to a release, hotfix or merge-back PR's branch.** Never turn on Auto-fix or any PR monitor for one, and never run or press *Update branch* on one. The expected red Jest gate (§5 of the lifecycle) would otherwise wake a fixer that commits to `release/<v>`, and an unreviewed commit on `hotfix/<slug>` would go straight to `production`.
- **Never on auto-merge into `production`.** A release or hotfix PR is merged by the approver, by hand, with a merge commit.
- **No agent ever posts a comment containing "checked on Staging"** on a release PR. Only the approver does.
- **jq filters hold no backslash escape.** Git Bash collapses a double backslash on its way to `gh`, so a dot is `[.]`, a bracket is `[[]` or `[]]`, and a newline is `([10] | implode)`. The only backslash in any block is jq's `\(…)` interpolation.
- **Before `release-cut` and `release-publish`,** run `npx jest tests/release-runbook.guard.test.ts` on the checkout whose runbook you follow. A docs-only PR that edits this file skips the Jest gate; this catches it.
- **Pacing.** A release is a few dozen API calls. The step-4 label backfill waits for the TL's go and runs one write at a time with a pause (github-ops §7).

---

## 3. Shared reads

### R-1 — The Israel date

The version is the date in the `Asia/Jerusalem` zone (lifecycle §5.1). Git Bash has no zone database, so setting the zone for the `date` command prints UTC with no error, and gh's jq uses the machine's zone. Node's `Intl` with an explicit zone is right on both platforms. Three canaries stop the run if the zone data is wrong.

```bash
# R-1. AT: an ISO instant, or empty for now.
AT=''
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
' "$AT"
```

### R-2 — The previous live tag

The newest CalVer tag, by date then suffix as numbers, that is reachable from `production` and whose Release is not rolled back. Only names matching `^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$` count. Two independent reads must agree on how many CalVer tags exist; any failure prints `R-2 NOT READ`. `NO LIVE CALVER TAG` is printed only when both reads say 0.

```bash
# R-2
set -uo pipefail
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W" || { echo "R-2 NOT READ"; exit 1; }
gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate --jq '.[].ref' > "$W/r2-refs.txt" || { echo "R-2 NOT READ"; exit 1; }
node -e '
const fs = require("fs");
const re = /^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$/;
const key = t => { const p = t.slice(1).split(".").map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
const tags = fs.readFileSync(process.argv[1], "utf8").split(String.fromCharCode(10))
  .map(s => s.trim().replace("refs/tags/", "")).filter(t => re.test(t));
tags.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 4; i++) { if (x[i] !== y[i]) return y[i] - x[i]; } return 0; });
console.log(tags.join(" "));
' "$W/r2-refs.txt" > "$W/r2-calver.txt" || { echo "R-2 NOT READ"; exit 1; }
counts="$(gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate --jq '[.[].ref | ltrimstr("refs/tags/") | select(test("^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$"))] | length')" || { echo "R-2 NOT READ"; exit 1; }
api_count=0; for c in $counts; do api_count=$((api_count + c)); done
list_count=0; for t in $(cat "$W/r2-calver.txt"); do list_count=$((list_count + 1)); done
echo "CalVer tags: API count $api_count, sorted list $list_count"
[ "$api_count" = "$list_count" ] || { echo "R-2 NOT READ (counts differ)"; exit 1; }
if [ "$api_count" = 0 ]; then echo "NO LIVE CALVER TAG: baseline needed (runbook section 4)"; exit 1; fi
for t in $(cat "$W/r2-calver.txt"); do
  st="$(gh api "repos/{owner}/{repo}/compare/$t...production" --jq .status)" || { echo "R-2 NOT READ"; exit 1; }
  case "$st" in identical|ahead) ;; *) continue ;; esac
  nm="$(gh release view "$t" --json name --jq .name)" || { echo "R-2 STOP: $t has no Release (a step 8 broke half-way)"; exit 1; }
  case "$nm" in *"Rolled back"*) continue ;; esac
  echo "PREVIOUS LIVE TAG: $t"; exit 0
done
echo "NO LIVE CALVER TAG REACHABLE FROM production: stop and tell the TL"; exit 1
```

The sort runs in node, never in the shell: Windows puts its own `sort.exe` on the same PATH.

### R-3 — The version is free

A version is taken by a tag, a branch `release/<v>`, or a release PR in **any** state: an abandoned release leaves a gap and its version is never reused. The re-cut (runbook §5) is the one case that keeps a version on purpose, and it skips R-3. The ref reads use an exact match, because the endpoint matches by prefix.

```bash
# R-3. V: R-1's output.
set -uo pipefail
V='vYYYY.MM.DD'
for cand in "$V" "$V.2" "$V.3" "$V.4" "$V.5"; do
  t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$cand" --jq '[.[] | select(.ref == "refs/tags/'"$cand"'")] | length')" || { echo "R-3 NOT READ"; exit 1; }
  b="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/release/$cand" --jq '[.[] | select(.ref == "refs/heads/release/'"$cand"'")] | length')" || { echo "R-3 NOT READ"; exit 1; }
  p="$(gh pr list --base production --head "release/$cand" --state all --limit 20 --json number --jq length)" || { echo "R-3 NOT READ"; exit 1; }
  echo "$cand: tags $t, branches $b, release PRs $p"
  if [ "$t" = 0 ] && [ "$b" = 0 ] && [ "$p" = 0 ]; then echo "VERSION FREE: $cand"; exit 0; fi
done
echo "NO FREE VERSION in five tries: stop and tell the TL"; exit 1
```

### R-4 — The `production` ruleset gate

Read-only. It prints the merge methods every pull-request rule allows together, the highest approval count, and whether "require branches to be up to date" is on, never a ruleset ID. `OK` needs merge commits only, at least 1 approval, and the up-to-date rule **off**: from the second release on, a release PR is always behind `production` by the previous release's merge commit, so "up to date" could only be met by a commit on the release branch. A read error refuses.

```bash
# R-4
set -uo pipefail
out="$(gh api 'repos/{owner}/{repo}/rules/branches/production' --jq '
  ([.[] | select(.type == "pull_request") | .parameters]) as $pr
  | ([.[] | select(.type == "required_status_checks") | .parameters.strict_required_status_checks_policy] | any) as $strict
  | (if $strict then "on" else "off" end) as $up
  | if ($pr | length) == 0 then "pull_request rule: none; up-to-date rule: \($up) -> REFUSED"
    else ($pr | map(.allowed_merge_methods // ["merge","squash","rebase"]) | reduce .[1:][] as $m (.[0]; [.[] | select(IN($m[]))])) as $methods
    | ($pr | map(.required_approving_review_count // 0) | max) as $n
    | "merge methods: \($methods | join(",")); approvals: \($n); up-to-date rule: \($up) -> \(if $methods == ["merge"] and $n >= 1 and ($strict | not) then "OK" else "REFUSED" end)"
    end')" || { echo "R-4 NOT READ -> REFUSED"; exit 1; }
echo "$out"
case "$out" in
  *"-> OK") exit 0 ;;
  *) echo "R2 is not done, or the up-to-date rule is on: stop and tell the TL"; exit 1 ;;
esac
```

On 2026-12-08 it printed `merge methods: merge,squash,rebase; approvals: 0; up-to-date rule: off -> REFUSED`.

### R-5 — Notes, stripped

GitHub's generated notes for a range, without creating a tag or a Release: `tag_name` is the new version (not a tag yet), `target_commitish` the full target SHA, and `previous_tag_name` is **always** R-2's tag, so GitHub never picks it. The raw body never leaves `gh`: the strip runs inside its jq. It drops the config comment and the *New Contributors* section, removes ` by @<login>`, and turns PR and compare URLs into `#<n>` and a plain range, so no owner name is written.

```bash
# R-5. TARGET: the release SHA at step 4, the merge SHA at step 8. PREV: R-2's tag.
set -uo pipefail
V='vYYYY.MM.DD'; TARGET='<full SHA>'; PREV='<previous live tag>'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
cat > "$W/strip.jq" <<'EOF'
([10] | implode) as $nl | ([13] | implode) as $cr
| .body | split($nl) | map(rtrimstr($cr))
| reduce .[] as $l ({skip: false, out: []};
    if ($l | startswith("<!--")) then .
    elif ($l | startswith("## New Contributors")) then .skip = true
    elif .skip and (($l | startswith("**Full Changelog**")) or ($l | startswith("## "))) then .skip = false | .out += [$l]
    elif .skip then .
    else .out += [$l | gsub(" by @[^ ]+ in "; " in ")] end)
| .out
| map(gsub("https://github[.]com/[^/ ]+/[^/ ]+/pull/(?<n>[0-9]+)"; "#\(.n)"))
| map(gsub("https://github[.]com/[^/ ]+/[^/ ]+/compare/(?<r>[^ ]+)"; "`\(.r)`"))
| join($nl)
EOF
gh api --method POST 'repos/{owner}/{repo}/releases/generate-notes' -f tag_name="$V" -f target_commitish="$TARGET" -f previous_tag_name="$PREV" --jq "$(cat "$W/strip.jq")" > "$W/notes-$V.md" || { echo "NOTES NOT READ"; exit 1; }
echo "notes: $(wc -l < "$W/notes-$V.md") lines in notes-$V.md"
```

The same call with the filter below prints only the PR numbers listed under *Other changes*, which is the step-4 backfill list. The two counts must be equal; a line whose number it cannot read makes them differ.

```bash
# R-5b
set -uo pipefail
V='vYYYY.MM.DD'; TARGET='<release SHA>'; PREV='<previous live tag>'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
cat > "$W/other.jq" <<'EOF'
([10] | implode) as $nl | ([13] | implode) as $cr
| .body | split($nl) | map(rtrimstr($cr))
| reduce .[] as $l ({h: null, n: 0, out: []};
    if ($l | (startswith("## ") or startswith("### "))) then .h = $l
    elif .h == "### Other changes" and ($l | startswith("* ")) then .n += 1 | .out += [($l | capture("/pull/(?<n>[0-9]+)$").n // ($l | capture("#(?<n>[0-9]+)$").n))]
    else . end)
| "other-changes lines: \(.n); PRs read: \(.out | length); PRs: \(.out | join(" "))"
EOF
gh api --method POST 'repos/{owner}/{repo}/releases/generate-notes' -f tag_name="$V" -f target_commitish="$TARGET" -f previous_tag_name="$PREV" --jq "$(cat "$W/other.jq")" || { echo "NOTES NOT READ"; exit 1; }
```

### R-6 — The public-text check

Run on every file before it is written to a PR or a Release. All counts must be 0. `grep -c` exits 1 on a count of 0, so the block reads the printed number, never the exit code. A line that still holds an at-sign is reported by its PR number only; then stop and tell the TL, who gets Barak's OK before anyone retitles a merged PR. Nothing rewrites a title automatically.

```bash
# R-6. F: the file about to be written. KEEP: the SHAs its header may name, separated by |
set -uo pipefail
F='<file>'; KEEP='<release SHA>|<merge SHA>'
[ -s "$F" ] || { echo "R-6 EMPTY FILE"; exit 1; }
v="$(grep -c 'vercel[.]app' "$F")"
a="$(grep -c '@' "$F")"
e="$(grep -cE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}' "$F")"
u="$(grep -c 'github[.]com/' "$F")"
h="$(grep -oE '[0-9a-f]{40}' "$F" | grep -cvE "^($KEEP)$")"
echo "vercel-app lines $v; at-sign lines $a; emails $e; github URLs $u; other full SHAs $h"
[ "$a" = 0 ] || grep '@' "$F" | grep -oE '#[0-9]+$' | xargs echo "PRs whose title holds an at-sign:"
if [ "$v$a$e$u$h" = "00000" ]; then echo "R-6 OK"; else echo "R-6 REFUSED"; exit 1; fi
```

---

## 4. The baseline (once)

`RM release-baseline`, run once, before the first release (C-9). It tags `production`'s current head with the Israel date of that commit and publishes a short Release for it, so the SHA Production runs before the procedure maps to a version and the first release's notes start there. The tag and Release are irreversible by our rule: the brief must quote Barak's chat OK.

**It proceeds only when three independent reads agree:** CalVer tags 0, Releases 0, and R-3 says the version is free. Any other reading means the baseline was already made or the reads are broken: stop.

```bash
# Baseline 1: the three reads, and production's head
set -uo pipefail
counts="$(gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate --jq '[.[].ref | ltrimstr("refs/tags/") | select(test("^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$"))] | length')" || { echo "BASELINE NOT READ"; exit 1; }
tags=0; for c in $counts; do tags=$((tags + c)); done
rcounts="$(gh api 'repos/{owner}/{repo}/releases?per_page=100' --paginate --jq 'length')" || { echo "BASELINE NOT READ"; exit 1; }
rels=0; for c in $rcounts; do rels=$((rels + c)); done
head="$(gh api 'repos/{owner}/{repo}/commits/production' --jq '"\(.sha) \(.commit.committer.date)"')" || { echo "BASELINE NOT READ"; exit 1; }
echo "CalVer tags: $tags; Releases: $rels; production head and commit date: $head"
[ "$tags" = 0 ] && [ "$rels" = 0 ] || { echo "BASELINE REFUSED: a CalVer tag or a Release already exists"; exit 1; }
```

Then R-1 with `AT` = the head's commit date, then R-3 with that version; both must pass.

**Production's stamp.** If Production answers, its stamp must name the head; another SHA stops the run. If it does not answer, write "Production stamp: not read" in the report to the TL (never in the Release) and go on.

```bash
# Baseline 2: Production's stamp. HEAD: the full head SHA from Baseline 1.
HEAD='<full SHA>'
stamp="$(node -e '
fetch(process.argv[1] + "/api/version", { signal: AbortSignal.timeout(15000) })
  .then(r => r.json())
  .then(j => console.log(String(j.data.environment) + " " + String(j.data.commit)))
  .catch(() => console.log("not-read"));
' 'https://app.agentspilot.ai')"
case "$stamp" in
  not-read) echo "Production stamp: not read" ;;
  "production ${HEAD:0:7}") echo "Production stamp: matches the head" ;;
  *) echo "BASELINE REFUSED: Production reports $stamp"; exit 1 ;;
esac
```

```bash
# Baseline 3: tag and Release, then the read-back
set -uo pipefail
V='vYYYY.MM.DD'; HEAD='<full SHA>'
t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$V" --jq '[.[] | select(.ref == "refs/tags/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$t" = 0 ] || { echo "REFUSED: tag $V already exists"; exit 1; }
gh release create "$V" --target "$HEAD" --title "$V — Baseline" --notes "Baseline: Production before the release procedure. No notes." --latest || { echo "BASELINE CREATE FAILED: stop"; exit 1; }
ref="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V" --jq '"\(.object.type) \(.object.sha)"')" || { echo "NOT READ"; exit 1; }
rel="$(gh release view "$V" --json tagName,name,isDraft,isPrerelease --jq '"\(.tagName)|\(.name)|\(.isDraft)|\(.isPrerelease)"')" || { echo "NOT READ"; exit 1; }
latest="$(gh api 'repos/{owner}/{repo}/releases/latest' --jq .tag_name)" || { echo "NOT READ"; exit 1; }
[ "$ref" = "commit $HEAD" ] && [ "$rel" = "$V|$V — Baseline|false|false" ] && [ "$latest" = "$V" ] && echo "BASELINE OK" || { echo "BASELINE MISMATCH: tag [$ref] release [$rel] latest [$latest]"; exit 1; }
```

A title mismatch (an em dash can arrive mangled through a Git Bash argument) is fixed with a title edit, which is reversible. The tag is never moved.

---

## 5. Step 1: cut the branch, open the draft

`RM release-cut`. Refuse unless the brief carries all four items in runbook §1.

```bash
# Step 1a: nothing in flight, the ruleset, a previous live tag
set -uo pipefail
open="$(gh pr list --base production --state open --limit 100 --json number --jq length)" || { echo "NOT READ"; exit 1; }
echo "open PRs into production: $open"
[ "$open" = 0 ] || { echo "REFUSED: another PR into production is open"; exit 1; }
hf="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/hotfix/' --jq length)" || { echo "NOT READ"; exit 1; }
mb="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/merge-back/' --jq length)" || { echo "NOT READ"; exit 1; }
echo "hotfix branches: $hf; merge-back branches: $mb"
[ "$hf" = 0 ] && [ "$mb" = 0 ] || { echo "REFUSED: a hotfix is in flight or not closed; the TL decides"; exit 1; }
```

A hotfix branch or a merge-back branch means a hotfix is in flight or not yet closed (runbook §10.8): R11-FR5 stops the cut until it is.

Then R-4 (it must say `OK`) and R-2 (it must print `PREVIOUS LIVE TAG`).

**The release SHA comes from Staging's stamp.** The origin is passed as an argument and never written into a file, a PR or a Release; the one-liner prints only the environment and the short SHA.

```bash
# Step 1b: read the stamp
node -e '
fetch(process.argv[1] + "/api/version", { signal: AbortSignal.timeout(15000) })
  .then(r => r.json())
  .then(j => console.log(String(j.data.environment) + " " + String(j.data.commit)))
  .catch(() => { console.log("STAMP NOT READ"); process.exit(1); });
' '<Staging origin from the brief>'
```

```bash
# Step 1c: check and resolve it. STAMP: the line step 1b printed.
set -uo pipefail
STAMP='staging abc1234'
env="${STAMP%% *}"; short="${STAMP#* }"
[ "$env" = staging ] || { echo "REFUSED: NOT STAGING ($env)"; exit 1; }
case "$short" in [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;; *) echo "REFUSED: NO COMMIT IN STAMP"; exit 1 ;; esac
FULL="$(gh api "repos/{owner}/{repo}/commits/$short" --jq .sha)" || { echo "REFUSED: SHA NOT RESOLVED (ambiguous or unknown)"; exit 1; }
st="$(gh api "repos/{owner}/{repo}/compare/$FULL...main" --jq .status)" || { echo "NOT READ"; exit 1; }
case "$st" in identical|ahead) ;; *) echo "REFUSED: NOT ON main ($st)"; exit 1 ;; esac
cmp="$(gh api "repos/{owner}/{repo}/compare/production...$FULL" --jq '"\(.ahead_by) \(.merge_base_commit.commit.tree.sha)"')" || { echo "NOT READ"; exit 1; }
read -r ahead mbtree <<< "$cmp"
ptree="$(gh api 'repos/{owner}/{repo}/commits/production' --jq .commit.tree.sha)" || { echo "NOT READ"; exit 1; }
[ "$ahead" -ge 1 ] || { echo "REFUSED: NOTHING TO RELEASE"; exit 1; }
[ "$mbtree" = "$ptree" ] || { echo "REFUSED: production holds changes the release SHA lacks (a hotfix not merged back, or a release SHA from before the merge back)"; exit 1; }
echo "RELEASE SHA: $FULL (ahead of production by $ahead; production's tree is the merge base's)"
```

**Why the merge base's tree.** After the first release, `production`'s head is the previous release's merge commit, which is never on `main`, so a correct release SHA is always one commit behind `production`. Its merge base with `production` is the previous release SHA, whose tree step 8a proved equal to that merge commit's. A hotfix that is not merged back leaves `production`'s tree different from the merge base's, and the release would put on `production` a combination Staging never ran. Once the hotfix is merged back, the merge base is the hotfix's merge commit itself.

**The version:** R-1 with `AT` empty, then R-3. It is fixed from now on for the branch, the PR, the tag and the Release, even if the merge is on a later day.

```bash
# Step 1d: create the branch through the API, then read it back
set -uo pipefail
V='vYYYY.MM.DD'; FULL='<release SHA>'
gh api --method POST 'repos/{owner}/{repo}/git/refs' -f ref="refs/heads/release/$V" -f sha="$FULL" --jq .object.sha || { echo "BRANCH NOT CREATED: stop"; exit 1; }
got="$(gh api "repos/{owner}/{repo}/git/ref/heads/release/$V" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
[ "$got" = "$FULL" ] && echo "BRANCH OK" || { echo "BRANCH MISMATCH: $got"; exit 1; }
```

```bash
# Step 1e: build the draft PR's body only. CLOSED: the replaced draft's number on a re-cut, else empty.
set -uo pipefail
V='vYYYY.MM.DD'; FULL='<release SHA>'; SHORT='<stamp short SHA>'; CLOSED=''
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
cat > "$W/body1-$V.md" <<EOF
## Release

Version: $V
Release SHA: $FULL
Staging stamp at step 1: staging $SHORT
${CLOSED:+Replaces the closed draft #$CLOSED (Staging moved during steps 2 and 3).}

## Notes

Filled at step 4.

## Migrations to apply at step 5

Filled at step 4.

## Flags to flip

Filled at step 4.

## Production settings needed

Filled at step 4.

## Checks

Filled at step 4.

## Smoke reports

Posted on this PR by QA at steps 2 and 3.
EOF
echo "built body1-$V.md: run R-6 on it now, then continue"
```

Run R-6 on `body1-<v>.md` now. Step 1f runs only after R-6 printed `R-6 OK`.

```bash
# Step 1f: the draft PR, its label, the read-back. After R-6 printed R-6 OK on body1-<v>.md.
set -uo pipefail
V='vYYYY.MM.DD'; FULL='<release SHA>'
W="${TMPDIR:-/tmp}/release-work"
PR="$(gh api --method POST 'repos/{owner}/{repo}/pulls' -f base=production -f head="release/$V" -f title="Release $V" -F draft=true -F body=@- --jq .number < "$W/body1-$V.md")" || { echo "PR NOT CREATED: stop"; exit 1; }
gh pr edit "$PR" --add-label release || { echo "LABEL NOT ADDED: stop"; exit 1; }
got="$(gh pr view "$PR" --json isDraft,baseRefName,headRefName,headRefOid,title,labels,autoMergeRequest --jq '"draft \(.isDraft); base \(.baseRefName); head \(.headRefName) \(.headRefOid); title \(.title); labels \([.labels[].name] | join(",")); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end)"')" || { echo "NOT READ"; exit 1; }
want="draft true; base production; head release/$V $FULL; title Release $V; labels release; auto-merge absent"
[ "$got" = "$want" ] && echo "PR #$PR OK" || { echo "PR MISMATCH: $got"; exit 1; }
```

**Report** to the TL: the PR number, the version, the release SHA and the R-4 line, so the TL can trigger `QA release-smoke staging`.

**Re-cut**, when the TL relays that Staging moved during steps 2–3: delete the branch (this closes its draft PR), check both, then run **all of step 1 again (1a to 1f)** with the same version, skipping R-3, and `CLOSED` set to the old PR's number.

```bash
# Re-cut: delete the old branch and confirm the old draft closed
set -uo pipefail
V='vYYYY.MM.DD'; OLD='<old PR number>'
gh api --method DELETE "repos/{owner}/{repo}/git/refs/heads/release/$V" || { echo "DELETE FAILED: stop"; exit 1; }
n="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/release/$V" --jq '[.[] | select(.ref == "refs/heads/release/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
s="$(gh pr view "$OLD" --json state --jq .state)" || { echo "NOT READ"; exit 1; }
[ "$n" = 0 ] && [ "$s" = CLOSED ] && echo "RE-CUT READY" || { echo "RE-CUT MISMATCH: branches $n, old PR $s"; exit 1; }
```

---

## 6. Step 4: label, write the body, mark ready

`RM release-ready`. The brief must carry the TL's relay of the approver's "checked on Staging": that relay is the proof of who approved, and the comment read below is the record (SA-4). Without the relay, refuse.

**The reports and the approver's comment.** The repo is public, so anyone can comment. A comment counts only when its author is the repo's owner or a member. A smoke report matches only when it starts with QA's exact prefix and names the full release SHA, and the **newest** matching report for each step decides. The block prints `true` or `false` per check, never a comment body.

```bash
# Step 4a: preconditions
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; SHA='<release SHA>'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
gh api "repos/{owner}/{repo}/issues/$PR/comments?per_page=100" --paginate --jq '.[] | select(.author_association == "OWNER" or .author_association == "MEMBER")
  | (.body | sub("^[[:space:]]+"; "")) as $b
  | if ($b | startswith("Release smoke: step 2,")) and ($b | contains("'"$SHA"'")) then "step2 \($b | contains(", GREEN, exit 0"))"
    elif ($b | startswith("Release smoke: step 3")) and ($b | contains("'"$SHA"'")) then "step3 \($b | contains(", GREEN, exit 0"))"
    elif ($b | ascii_downcase | startswith("checked on staging")) then "approver true"
    else empty end' > "$W/c4-$V.txt" || { echo "COMMENTS NOT READ"; exit 1; }
bad=0
for s in step2 step3; do
  last="$(grep "^$s " "$W/c4-$V.txt" | tail -n 1)"
  case "$last" in *" true") echo "$s GREEN: true" ;; *) echo "$s GREEN: false"; bad=1 ;; esac
done
if grep -q '^approver true' "$W/c4-$V.txt"; then echo "approver comment: true"; else echo "approver comment: false"; bad=1; fi
head="$(gh api "repos/{owner}/{repo}/git/ref/heads/release/$V" --jq .object.sha)" || { echo "BRANCH NOT READ"; exit 1; }
[ "$head" = "$SHA" ] && echo "branch head unchanged: true" || { echo "branch head unchanged: false"; bad=1; }
[ "$bad" = 0 ] || { echo "STEP 4 REFUSED"; exit 1; }
```

Then R-4 (it must say `OK`). If the approver's comment is not counted at the first live run (for example because GitHub shows the approver as a collaborator rather than a member), the check fails closed: tell the TL. Never widen the filter quietly.

**Label backfill.** R-2 for the previous live tag, then R-5b with `TARGET` = the release SHA. For each PR it lists, read its title and labels:

```bash
# Step 4b: read one PR from the backfill list
gh pr view '<m>' --json number,title,labels --jq '"#\(.number) \(.title) [\([.labels[].name] | join(","))]"'
```

Map the title's prefix by §8.3 of the lifecycle: `feat` → `feature`; `fix` → `bug`; `docs`, `chore`, `refactor`, `test`, `ci`, `build`, `perf` → `internal`. A missing or misleading prefix, a `revert`, a breaking-change mark, or a `fix` that may be a security fix goes to the TL. **Before the first label write,** report to the TL the count and the list (PR numbers and the proposed labels), and wait for the TL's one go. Then, one at a time:

```bash
# Step 4c: label one PR, pause, read back. TOTAL: the repo's label count read before the batch.
set -uo pipefail
M='<m>'; L='<feature|bug|internal|security>'; TOTAL='<n>'
gh pr edit "$M" --add-label "$L" || { echo "LABEL FAILED on #$M: stop"; exit 1; }
sleep 5
has="$(gh pr view "$M" --json labels --jq '[.labels[].name] | index("'"$L"'") != null')" || { echo "NOT READ"; exit 1; }
now="$(gh label list --limit 200 --json name --jq length)" || { echo "NOT READ"; exit 1; }
[ "$has" = true ] && [ "$now" = "$TOTAL" ] && echo "#$M labelled $L" || { echo "LABEL MISMATCH on #$M: has $has, labels $now"; exit 1; }
```

The label total before the batch is `gh label list --limit 200 --json name --jq length`. `gh pr edit` fails on a label that does not exist, and the total catches one made by accident.

**The body.** Run R-5 again with `TARGET` = the release SHA, now that the labels are on. Then read the step-4 lists. The migration, flag and settings lists run from `production`'s head, not from the previous tag: after a rollback, the rolled-back release's migrations are already applied and must not be listed again. The fetch is a read, of explicit refs, without tags; the diffs name the SHAs the API returned.

```bash
# Step 4d: the lists
set -uo pipefail
SHA='<release SHA>'
PROD="$(gh api 'repos/{owner}/{repo}/commits/production' --jq .sha)" || { echo "NOT READ"; exit 1; }
git fetch --no-tags origin main production || { echo "FETCH FAILED"; exit 1; }
[ "$(git rev-parse origin/production)" = "$PROD" ] || { echo "FETCH STALE: production moved; stop"; exit 1; }
git cat-file -e "$SHA" || { echo "RELEASE SHA NOT FETCHED"; exit 1; }
echo "== migrations added (filename order)"
git diff --name-only --diff-filter=A "$PROD" "$SHA" -- supabase/migrations/
echo "== flag files changed"
git diff --stat "$PROD" "$SHA" -- lib/utils/featureFlags.ts docs/feature_flags.md
echo "== environment names new in the range (every process.env.X and process.env['X'] on an added line)"
for name in $(git diff -U0 "$PROD" "$SHA" -- app lib components middleware.ts next.config.js | grep -E '^[+]' | grep -vE '^[+]{3} ' | grep -oE 'process[.]env([.][A-Za-z0-9_]+|[[].[A-Za-z0-9_]+.[]])' | sed -E 's/^process[.]env//; s/[^A-Za-z0-9_]//g' | awk '!seen[$0]++'); do
  git grep -qwF "$name" "$PROD" -- app lib components middleware.ts next.config.js || echo "NEW: $name"
done
echo "== added lines that read process.env with no name after it (destructuring): check these by eye"
git diff -U0 "$PROD" "$SHA" -- app lib components middleware.ts next.config.js | grep -E '^[+]' | grep -vE '^[+]{3} ' | grep -E 'process[.]env' | grep -vE 'process[.]env([.]|[[])' | head -n 50
echo "== workplans added in the range with an Environment changes section"
for f in $(git diff --name-only --diff-filter=A "$PROD" "$SHA" -- docs/workplans/); do
  git grep -q '^## Environment changes' "$SHA" -- "$f" && echo "$f"
done
```

A name is new when it appears nowhere in `production`'s tree, in any form. A name read by destructuring (`const { X } = process.env`) has no name after `process.env`, so the scan cannot list it: RM reads the lines in the last list by eye and adds any new name it finds.

From these, RM writes five small files in the scratch folder, each with "None" rather than left blank:

- `migrations-<v>.md`: each line the file name and "checker: see R17", or "None";
- `flags-<v>.md`: name, environment, target stage per lifecycle §11, marked "draft — approver confirms", or "None";
- `settings-<v>.md`: the Production settings needed, names only, "set before step 6, DO plans each", or "None";
- `checks-<v>.md`: step 4e saves it (below);
- `smoke-<v>.md`: step and date of each GREEN report on this PR.

Step 4f also reads `notes-<v>.md`, which R-5 wrote. It refuses unless all six exist and are not empty. Step 4e reads the checks and saves them:

```bash
# Step 4e: required checks, names and buckets only, saved as checks-<v>.md
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
rules="$(gh api 'repos/{owner}/{repo}/rules/branches/production' --jq '[.[] | select(.type == "required_status_checks")] | length')" || { echo "NOT READ"; exit 1; }
gh pr checks "$PR" --required --json name,bucket --jq '.[] | "\(.name): \(.bucket)"' > "$W/checks-$V.md"
if [ ! -s "$W/checks-$V.md" ]; then
  [ "$rules" = 0 ] || { echo "NOT READ: no checks came back, but production has a required-checks rule; stop"; exit 1; }
  echo "no required checks on production yet (R3 Part 2)" > "$W/checks-$V.md"
fi
echo "required-checks rules on production: $rules"
echo "checks-$V.md: $(wc -l < "$W/checks-$V.md") lines"; head -n 100 "$W/checks-$V.md"
```

An expected red Jest gate (the quarantine ratchet, lifecycle §5) is named as such for the approver: RM adds "(expected red: the quarantine ratchet)" to its line in `checks-<v>.md`. An empty answer is not proof of "none": an HTTP error leaves the file empty too. So the block writes "no required checks on production yet (R3 Part 2)" only when `production`'s ruleset (the read R-4 makes) has no required-checks rule, and otherwise stops with `NOT READ`. Step 4f refuses an empty file, so the Checks section is never blank.

```bash
# Step 4f: assemble, check, write, mark ready, read back
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; SHA='<release SHA>'
W="${TMPDIR:-/tmp}/release-work"
for f in notes migrations flags settings checks smoke; do [ -s "$W/$f-$V.md" ] || { echo "MISSING OR EMPTY: $f-$V.md, stop"; exit 1; }; done
{
cat <<EOF
## Release

Version: $V
Release SHA: $SHA
Range: production...$SHA (this PR's Commits tab)

## Notes

EOF
cat "$W/notes-$V.md"
printf '%s' "

## Migrations to apply at step 5

"
cat "$W/migrations-$V.md"
printf '%s' "

## Flags to flip

"
cat "$W/flags-$V.md"
printf '%s' "

## Production settings needed

"
cat "$W/settings-$V.md"
printf '%s' "

## Checks

"
cat "$W/checks-$V.md"
printf '%s' "

## Smoke reports

"
cat "$W/smoke-$V.md"
} > "$W/body4-$V.md"
echo "built body4-$V.md: run R-6 on it now, then continue"
```

```bash
# Step 4g: after R-6 printed R-6 OK
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'
W="${TMPDIR:-/tmp}/release-work"
gh pr edit "$PR" --body-file "$W/body4-$V.md" || { echo "BODY NOT WRITTEN: stop"; exit 1; }
chk="$(gh pr view "$PR" --json body --jq '"vercel-app \(.body | test("vercel[.]app")); at-sign \(.body | test("@")); headings \([.body | scan("(?m)^## (Release|Notes|Migrations to apply at step 5|Flags to flip|Production settings needed|Checks|Smoke reports)$")] | length)"')" || { echo "NOT READ"; exit 1; }
[ "$chk" = "vercel-app false; at-sign false; headings 7" ] && echo "BODY OK" || { echo "BODY MISMATCH: $chk"; exit 1; }
gh pr ready "$PR" || { echo "READY FAILED: stop"; exit 1; }
got="$(gh pr view "$PR" --json isDraft,autoMergeRequest --jq '"draft \(.isDraft); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end)"')" || { echo "NOT READ"; exit 1; }
[ "$got" = "draft false; auto-merge absent" ] && echo "PR #$PR READY" || { echo "READY MISMATCH: $got"; exit 1; }
```

**Report** to the TL: ready, and the state of each required check. RM never bypasses a check, never merges, and never turns on auto-merge.

---

## 7. Steps 5 to 7: not RM's

RM does not apply migrations or set Production settings (step 5: the approver; settings planned by DO and set by the user), does not merge (step 6: the approver, with a merge commit), and does not run the post-deploy verify (step 7: QA and the approver). Asked to do any of these: refuse and tell the TL.

---

## 8. Step 8: tag, publish, clean up

`RM release-publish`. The brief must carry the approver's confirmation that step 7 passed, all four conditions including the 30-minute error watch; a GREEN smoke alone is not enough. If step 7 failed, this is runbook §9, not runbook §8.

```bash
# Step 8a: the PR, the merge commit, the trees, the step-7 report.
# ROLLBACK: empty at step 8; "yes" only on the rollback path (runbook section 9), where the brief's rollback statement replaces the step-7 report.
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; ROLLBACK=''
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
[[ "$V" =~ ^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$ ]] || { echo "REFUSED: not a CalVer version"; exit 1; }
pr="$(gh pr view "$PR" --json state,baseRefName,headRefName,headRefOid,mergeCommit --jq '"\(.state) \(.baseRefName) \(.headRefName) \(.headRefOid) \(.mergeCommit.oid // "none")"')" || { echo "NOT READ"; exit 1; }
read -r state base head SHA MERGE <<< "$pr"
title="$(gh pr view "$PR" --json title --jq .title)" || { echo "NOT READ"; exit 1; }
[ "$state" = MERGED ] && [ "$base" = production ] || { echo "REFUSED: NOT MERGED INTO production ($state into $base)"; exit 1; }
[ "$head" = "release/$V" ] && [ "$title" = "Release $V" ] || { echo "REFUSED: branch or title does not match $V"; exit 1; }
on="$(gh api "repos/{owner}/{repo}/compare/production...$MERGE" --jq .status)" || { echo "NOT READ"; exit 1; }
case "$on" in identical|behind) ;; *) echo "REFUSED: merge commit not on production ($on)"; exit 1 ;; esac
mc="$(gh api "repos/{owner}/{repo}/git/commits/$MERGE" --jq '"\(.parents | length) \(.parents[1].sha // "none") \(.tree.sha)"')" || { echo "NOT READ"; exit 1; }
read -r np p2 mtree <<< "$mc"
rtree="$(gh api "repos/{owner}/{repo}/git/commits/$SHA" --jq .tree.sha)" || { echo "NOT READ"; exit 1; }
[ "$np" = 2 ] && [ "$p2" = "$SHA" ] || { echo "REFUSED: not a merge commit of the release branch (parents $np)"; exit 1; }
[ "$mtree" = "$rtree" ] || { echo "REFUSED: TREES DIFFER"; exit 1; }
if [ "$ROLLBACK" = yes ]; then
  echo "step-7 report: replaced by the approver's rollback statement in the brief"
else
  gh api "repos/{owner}/{repo}/issues/$PR/comments?per_page=100" --paginate --jq '.[] | select(.author_association == "OWNER" or .author_association == "MEMBER")
    | (.body | sub("^[[:space:]]+"; "")) as $b
    | if ($b | startswith("Release smoke: step 7,")) and ($b | contains("'"$SHA"'")) and ($b | contains("'"$MERGE"'")) then "step7 \($b | contains(", GREEN, exit 0"))" else empty end' > "$W/c8-$V.txt" || { echo "COMMENTS NOT READ"; exit 1; }
  last="$(tail -n 1 "$W/c8-$V.txt")"
  [ "$last" = "step7 true" ] || { echo "REFUSED: no GREEN step-7 report"; exit 1; }
fi
t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$V" --jq '[.[] | select(.ref == "refs/tags/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$t" = 0 ] || { echo "REFUSED: tag $V already exists"; exit 1; }
echo "STEP 8 CHECKS OK: release $SHA, merge $MERGE"
```

**The notes:** R-2 for the previous live tag, then R-5 with `TARGET` = the merge SHA. The Release file starts with a short header, then the notes:

```bash
# Step 8b: the Release text
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; SHA='<release SHA>'; MERGE='<merge SHA>'
W="${TMPDIR:-/tmp}/release-work"
for f in applied notes; do [ -s "$W/$f-$V.md" ] || { echo "MISSING OR EMPTY: $f-$V.md, stop"; exit 1; }; done
{
cat <<EOF
Release SHA: $SHA
Merge SHA on production: $MERGE
Release PR: #$PR (smoke reports for steps 2, 3 and 7 are on it)

EOF
cat "$W/applied-$V.md"
printf '%s' "

"
cat "$W/notes-$V.md"
} > "$W/release-$V.md"
n="$(grep -cE "^[*] .*#$PR([^0-9]|$)" "$W/release-$V.md")"
[ "$n" = 0 ] || { echo "REFUSED: $n note lines name the release PR #$PR (is its release label missing?)"; exit 1; }
echo "built release-$V.md: run R-6 on it now, then continue"
```

`applied-<v>.md` holds two lines RM writes from the brief: the migrations applied and the flags flipped, as the approver confirmed them, or "None".

```bash
# Step 8c: the tag is still absent; tag and publish in one call, then read back. After R-6 printed R-6 OK.
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; MERGE='<merge SHA>'
W="${TMPDIR:-/tmp}/release-work"
t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$V" --jq '[.[] | select(.ref == "refs/tags/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$t" = 0 ] || { echo "REFUSED: tag $V already exists"; exit 1; }
gh release create "$V" --target "$MERGE" --title "$V" --notes-file "$W/release-$V.md" --latest || { echo "RELEASE CREATE FAILED: stop"; exit 1; }
ref="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V" --jq '"\(.object.type) \(.object.sha)"')" || { echo "NOT READ"; exit 1; }
rel="$(gh release view "$V" --json tagName,name,isDraft,isPrerelease --jq '"\(.tagName)|\(.name)|\(.isDraft)|\(.isPrerelease)"')" || { echo "NOT READ"; exit 1; }
latest="$(gh api 'repos/{owner}/{repo}/releases/latest' --jq .tag_name)" || { echo "NOT READ"; exit 1; }
body="$(gh release view "$V" --json body --jq '"vercel-app \(.body | test("vercel[.]app")); at-sign \(.body | test("@")); note lines naming the release PR \([.body | split([10] | implode)[] | select(startswith("* ")) | select(test("#'"$PR"'([^0-9]|$)"))] | length)"')" || { echo "NOT READ"; exit 1; }
url="$(gh api "repos/{owner}/{repo}/releases/tags/$V" --jq .html_url)" || { echo "URL NOT READ"; exit 1; }
echo "tag: $ref; release: $rel; latest: $latest; $body"
[ "$ref" = "commit $MERGE" ] && [ "$rel" = "$V|$V|false|false" ] && [ "$latest" = "$V" ] && [ "$body" = "vercel-app false; at-sign false; note lines naming the release PR 0" ] && [ -n "$url" ] && echo "RELEASE OK: $url" || { echo "RELEASE MISMATCH: stop"; exit 1; }
```

The tag is lightweight, on the merge commit, and is never moved or deleted. A tag that is wrong: stop and tell the TL.

```bash
# Step 8d: delete the release branch unless it is already gone
set -uo pipefail
V='vYYYY.MM.DD'
n="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/release/$V" --jq '[.[] | select(.ref == "refs/heads/release/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
if [ "$n" = 1 ]; then gh api --method DELETE "repos/{owner}/{repo}/git/refs/heads/release/$V" || { echo "DELETE FAILED"; exit 1; }; fi
n="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/release/$V" --jq '[.[] | select(.ref == "refs/heads/release/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$n" = 0 ] && echo "BRANCH GONE" || { echo "BRANCH STILL THERE"; exit 1; }
```

**Flags.** RM hands the confirmed "Flags to flip" list to the TL, who routes it to DO under the `env-change-protocol` skill. DO plans each change and the user flips it. RM never sets an environment variable or a flag.

**Released issues:** skipped until R11.4; the report says so.

**Report** to the TL: the version, the tag, the Release URL (step 8c's `RELEASE OK` line), the merge SHA, whether the release branch was deleted, and "issues: skipped (R11.4)".

---

## 9. After a rollback

`RM release-rolled-back`. Rolling back is the approver's action (Vercel Instant Rollback); RM never runs a rollback, a promote or a redeploy. RM records it so the SHA that ran briefly still maps to a version, and so the next release's notes start from the last **live** version. The tag is never moved or deleted. No issue moves.

**For a hotfix PR** (runbook §10), two cases:

- **No Release yet** (H6 never ran): H6a with `ROLLBACK='yes'` in place of step 8a; then R-1 with `AT` = the merge commit's date and R-3, for the version; then R-2 and R-5 as in §9; then **H6b in place of step 8b**; then the rollback line, R-6 and Rollback A unchanged. Rollback A's title stays "Rolled back — not live". Step 8b would refuse here, because a hotfix's one note line always names its own PR.
- **Release already published** (H6 ran): H6a with `ROLLBACK='yes'` refuses and names the CalVer tag already on the merge commit. That tag is `<v>`: run B0 to B3 below unchanged, with `V` set to it and `MERGE` the hotfix's merge commit. Do not run R-1, R-3 or H6b; R-3 would give a new version, and Rollback A would put a second tag on the same commit.

A rolled-back hotfix is **not merged back**: once the rollback is recorded, RM deletes `hotfix/<slug>` with H8b (its merge-back count is already 0), so the follow-up hotfix can be cut. Step 1c refuses every release until that follow-up is merged back.

**No Release yet** (step 7 failed, step 8 never ran): run step 8a with `ROLLBACK='yes'`: **the approver's rollback statement in the brief replaces the GREEN step-7 report check**, which a failed step 7 can never pass. Every other step-8a check still runs. Then R-2 (it returns the last live tag, the one Production runs again), R-5 and step 8b. Then the block below puts the line "Rolled back on <date> (Israel time). Production runs <last live tag>." first in the Release file:

```bash
# Rollback line: first in release-<v>.md. DAY: R-1's version without the v. LAST: R-2's PREVIOUS LIVE TAG.
set -uo pipefail
V='vYYYY.MM.DD'; DAY='YYYY.MM.DD'; LAST='<last live tag>'
W="${TMPDIR:-/tmp}/release-work"
for f in release; do [ -s "$W/$f-$V.md" ] || { echo "MISSING OR EMPTY: $f-$V.md, stop"; exit 1; }; done
[ "$LAST" != "$V" ] || { echo "REFUSED: LAST is $V itself; R-2 runs after the retitle (Rollback B1)"; exit 1; }
first="$(head -n 1 "$W/release-$V.md")"
case "$first" in "Rolled back on "*) echo "first line: $first"; echo "ALREADY FIRST: nothing added; go on to R-6"; exit 0 ;; esac
{
printf '%s' "Rolled back on $DAY (Israel time). Production runs $LAST.

"
cat "$W/release-$V.md"
} > "$W/release-$V.md.new" || { echo "NOT BUILT: stop"; exit 1; }
mv "$W/release-$V.md.new" "$W/release-$V.md" || { echo "NOT MOVED: stop"; exit 1; }
echo "first line: $(head -n 1 "$W/release-$V.md")"
echo "run R-6 on release-$V.md now, then continue"
```

The block refuses (exit 1) when `LAST` is the rolled-back version itself. When the file already starts with a rollback line (the block ran before), it adds nothing, prints the line and `ALREADY FIRST`, and exits 0: RM checks the printed line names `LAST` and goes on to R-6. Then R-6 on `release-<v>.md`, then:

```bash
# Rollback A: the tag is still absent; tag and publish as not live, then read back
set -uo pipefail
V='vYYYY.MM.DD'; MERGE='<merge SHA>'; LAST='<last live tag from R-2>'
W="${TMPDIR:-/tmp}/release-work"
t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$V" --jq '[.[] | select(.ref == "refs/tags/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$t" = 0 ] || { echo "REFUSED: tag $V already exists"; exit 1; }
gh release create "$V" --target "$MERGE" --title "$V — Rolled back — not live" --notes-file "$W/release-$V.md" --latest=false || { echo "RELEASE CREATE FAILED: stop"; exit 1; }
ref="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V" --jq '"\(.object.type) \(.object.sha)"')" || { echo "NOT READ"; exit 1; }
name="$(gh release view "$V" --json name --jq .name)" || { echo "NOT READ"; exit 1; }
latest="$(gh api 'repos/{owner}/{repo}/releases/latest' --jq .tag_name)" || { echo "NOT READ"; exit 1; }
[ "$ref" = "commit $MERGE" ] && [ "$name" = "$V — Rolled back — not live" ] && [ "$latest" = "$LAST" ] && echo "ROLLBACK RECORDED" || { echo "ROLLBACK MISMATCH: tag [$ref] name [$name] latest [$latest]"; exit 1; }
```

**Release already published** (step 8 ran). The rollback line names the last live tag, and R-2 returns `<v>` itself until the Release is retitled. Between the retitle and the latest mark, the public Release says "Rolled back — not live" and still carries the Latest badge, so that window is kept to one step. The order is fixed:

1. **Rollback B0** saves the published body as `release-<v>.md`.
2. **Rollback B1** retitles the Release, the title only, and reads it back. R-2 now skips it.
3. **R-2**: its PREVIOUS LIVE TAG is `LAST`. It is never `<v>`; the Rollback line block refuses if it is.
4. **Rollback B3** marks `LAST` *latest* at once.
5. The **Rollback line** block (above) puts the line first in the saved body.
6. **R-6** on `release-<v>.md`.
7. **Rollback B2** replaces the published notes with it, and reads the first line back.
8. **Rollback B3** again, last: marking `LAST` latest is reversible and the same each time, and running it last undoes any latest mark the notes edit put back on `<v>`.

```bash
# Rollback B0: save the published body as release-<v>.md
set -uo pipefail
V='vYYYY.MM.DD'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
gh release view "$V" --json body --jq .body > "$W/release-$V.md" || { echo "BODY NOT READ: stop"; exit 1; }
echo "saved release-$V.md: $(wc -l < "$W/release-$V.md") lines; next: Rollback B1"
```

```bash
# Rollback B1: retitle only, then read back
set -uo pipefail
V='vYYYY.MM.DD'; MERGE='<merge SHA>'
gh release edit "$V" --title "$V — Rolled back — not live" || { echo "EDIT FAILED: stop"; exit 1; }
ref="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V" --jq '"\(.object.type) \(.object.sha)"')" || { echo "NOT READ"; exit 1; }
name="$(gh release view "$V" --json name --jq .name)" || { echo "NOT READ"; exit 1; }
[ "$ref" = "commit $MERGE" ] && [ "$name" = "$V — Rolled back — not live" ] && echo "RETITLED; now run R-2" || { echo "RETITLE MISMATCH: tag [$ref] name [$name]"; exit 1; }
```

```bash
# Rollback B3: mark LAST latest, then read back. LAST is R-2's PREVIOUS LIVE TAG, read after B1. Runs twice: right after R-2, and last.
set -uo pipefail
LAST='<last live tag>'
gh release edit "$LAST" --latest || { echo "LATEST NOT RESTORED: stop"; exit 1; }
latest="$(gh api 'repos/{owner}/{repo}/releases/latest' --jq .tag_name)" || { echo "NOT READ"; exit 1; }
[ "$latest" = "$LAST" ] && echo "LATEST OK: latest is $LAST" || { echo "LATEST MISMATCH: $latest"; exit 1; }
```

```bash
# Rollback B2: the notes, after R-6 printed R-6 OK on release-<v>.md, then read back
set -uo pipefail
V='vYYYY.MM.DD'
W="${TMPDIR:-/tmp}/release-work"
want="$(head -n 1 "$W/release-$V.md")"
case "$want" in "Rolled back on "*) ;; *) echo "REFUSED: release-$V.md does not start with the rollback line"; exit 1 ;; esac
gh release edit "$V" --notes-file "$W/release-$V.md" || { echo "NOTES EDIT FAILED: stop"; exit 1; }
got="$(gh release view "$V" --json body --jq '.body | split([10] | implode)[0] | rtrimstr([13] | implode)')" || { echo "NOT READ"; exit 1; }
[ "$got" = "$want" ] && echo "NOTES OK: $got; now run Rollback B3 again" || { echo "NOTES MISMATCH: [$got]"; exit 1; }
```

The rollback is recorded when the second Rollback B3 prints `LATEST OK`.

---

## 10. Hotfix and merge-back

A hotfix is for when Production needs a fix and `main` holds unreleased work that must not ship yet (lifecycle §6). It is a release in its own right (lifecycle §6.1): `hotfix/<slug>` is cut from `production`, its PR goes into `production`, the approver merges it with a merge commit, RM tags that merge commit and publishes a Release titled as a hotfix whose notes list only the fix, and the same day RM merges it back into `main` through `merge-back/<slug>`, never with `production` as a PR head (C-1). The fix itself is an ordinary feature cycle (Dev, SA, QA, the user sees the diff). This section holds RM's part. It reuses R-1 to R-6, the tag-absent read and the comment filter; every refusal is in runbook §11.

### 10.1 When it runs

| # | Point | Who | TL's trigger and what the brief must carry |
|---|---|---|---|
| H1 | Cut `hotfix/<slug>` from `production` | RM | `RM hotfix-cut`. Brief: the slug (lowercase kebab-case); the approver; the reason (incident or issue number). If a release PR is open: the TL's decision |
| H2 | The fix | Dev, SA, QA, the user | The feature cycle on `hotfix/<slug>`, in a worktree RM sets up from it ([release-manager.md](/.claude/agents/release-manager.md) (1b)). At its end RM commits and pushes the branch **and nothing else**: no PR, no auto-merge, no Auto-fix |
| H3 | Open the PR into `production` | RM | `RM hotfix-open`. Brief: the workplan with SA ✅ and QA ✅; Barak's OK to open; the approver; that the approver can watch the 30 minutes after the merge; the group label (`bug` or `security`); the PR title (the Conventional Commit subject) |
| H4 | Migrations and Production settings before the merge; merge with a merge commit | Approver (each setting planned by DO, set by the user) | — |
| H5 | Post-deploy verify, 30-minute watch | QA, approver | `QA release-smoke production`, naming the hotfix PR |
| H6 | Tag, Release | RM | `RM hotfix-publish`. Brief: the PR number; the slug; the approver's confirmation that step 7 passed, all four conditions including the 30-minute watch; the migrations applied; the flags confirmed |
| H7 | Merge back, the same day | RM | `RM hotfix-merge-back`. Brief: the hotfix PR number; the slug; the version; Barak's OK to open and merge the merge-back PR |
| H8 | Clean up | RM | `RM hotfix-close` once the merge-back PR has merged. Brief: both PR numbers; the slug |
| — | Rolled back | Approver rolls back; RM records | `RM release-rolled-back` naming the hotfix PR: runbook §9, "For a hotfix PR". No merge back; the TL routes a follow-up hotfix |

Rules for a hotfix, on top of runbook §2:

- **One hotfix at a time, and none while a release is in flight.** H1a refuses while any PR into `production` is open or any `hotfix/` or `merge-back/` branch exists; step 1a refuses a release cut while either exists.
- **A hotfix while a release PR is open:** H1a refuses and RM tells the TL. If the TL puts the hotfix first, the brief names the draft: RM closes it with the "Re-cut: delete the old branch" block (runbook §5), then runs H1a again. That release is later cut **afresh** at step 1, with R-3 not skipped and a new version, so version order follows `production` order. It is not a re-cut: a re-cut keeps its version, which would put a lower version on `production` after the hotfix's. The closed draft's version stays taken.
- **No automated writes.** Never put the hotfix PR on auto-merge. Never turn on Auto-fix or a PR monitor for the hotfix PR or the merge-back PR, and never run *Update branch* on either. A commit on `hotfix/<slug>` after `hotfix-open` goes through the same cycle (Dev, SA, QA, the user sees the diff, RM pushes); then RM runs H3a again with `PR` set to the hotfix PR, then H3b and, if the body changed, H3d.
- **A `security` hotfix while the repo is public:** its slug, PR title and body name the area, not the hole. Its commits stay in the local worktree through review, and RM pushes them in the same session as `hotfix-open`, so the public diff is up for as short a time as possible before the deploy.

### 10.2 `hotfix-cut`

Before H1a: R-4 must print `OK`, so no fix is written for a PR that cannot open, and R-2 must print `PREVIOUS LIVE TAG`. Without a live tag the baseline (runbook §4) runs first, on `production`'s current head: run after the hotfix, it would land on the hotfix's merge commit.

```bash
# H1a: nothing else in flight, then hotfix/<slug> at production's head, then the read-back
set -uo pipefail
SLUG='<slug>'
[[ "$SLUG" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "REFUSED: the slug is not lowercase kebab-case"; exit 1; }
open="$(gh pr list --base production --state open --limit 100 --json number --jq length)" || { echo "NOT READ"; exit 1; }
hf="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/hotfix/' --jq length)" || { echo "NOT READ"; exit 1; }
mb="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/merge-back/' --jq length)" || { echo "NOT READ"; exit 1; }
echo "open PRs into production: $open; hotfix branches: $hf; merge-back branches: $mb"
[ "$open" = 0 ] || { echo "REFUSED: a PR into production is open; the TL decides which goes first"; exit 1; }
[ "$hf" = 0 ] && [ "$mb" = 0 ] || { echo "REFUSED: another hotfix is in flight or not closed"; exit 1; }
PROD="$(gh api 'repos/{owner}/{repo}/commits/production' --jq .sha)" || { echo "NOT READ"; exit 1; }
gh api --method POST 'repos/{owner}/{repo}/git/refs' -f ref="refs/heads/hotfix/$SLUG" -f sha="$PROD" --jq .object.sha || { echo "BRANCH NOT CREATED: stop"; exit 1; }
got="$(gh api "repos/{owner}/{repo}/git/ref/heads/hotfix/$SLUG" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
[ "$got" = "$PROD" ] && echo "HOTFIX BRANCH OK: hotfix/$SLUG at production $PROD" || { echo "BRANCH MISMATCH: $got"; exit 1; }
```

**Report** to the TL: the branch and the SHA. The TL routes the fix; RM sets up the worktree from `origin/hotfix/<slug>` ([release-manager.md](/.claude/agents/release-manager.md) (1b)).

### 10.3 `hotfix-open`

R-4 must print `OK` again. Then:

```bash
# H3a: nothing else open, the branch holds production and something more; the migrations; the notes config
# PR: empty at hotfix-open; the hotfix PR's number when H3a runs again after a later commit.
set -uo pipefail
SLUG='<slug>'; PR=''
open="$(gh pr list --base production --state open --limit 100 --json number,headRefName --jq '[.[] | "\(.number) \(.headRefName)"] | join(",")')" || { echo "NOT READ"; exit 1; }
if [ -z "$PR" ]; then
  [ -z "$open" ] || { echo "REFUSED: another PR into production is open ($open)"; exit 1; }
else
  [ "$open" = "$PR hotfix/$SLUG" ] || { echo "REFUSED: the open PRs into production are not exactly #$PR from hotfix/$SLUG ($open)"; exit 1; }
fi
cmp="$(gh api "repos/{owner}/{repo}/compare/production...hotfix/$SLUG" --jq '"\(.ahead_by) \(.behind_by) \(.files | length)"')" || { echo "NOT READ"; exit 1; }
read -r ahead behind files <<< "$cmp"
[ "$behind" = 0 ] || { echo "REFUSED: production moved since the cut ($behind commits); stop and tell the TL"; exit 1; }
[ "$ahead" -ge 1 ] || { echo "REFUSED: nothing on hotfix/$SLUG"; exit 1; }
[ "$files" -lt 300 ] || { echo "REFUSED: 300 or more files; a hotfix this size is a release"; exit 1; }
echo "== migrations added (filename order)"
gh api "repos/{owner}/{repo}/compare/production...hotfix/$SLUG" --jq '[.files[] | select(.status == "added") | .filename | select(startswith("supabase/migrations/"))] | sort | .[]' || { echo "NOT READ"; exit 1; }
HEAD="$(gh api "repos/{owner}/{repo}/git/ref/heads/hotfix/$SLUG" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
cfg="$(gh api "repos/{owner}/{repo}/contents/.github?ref=$HEAD" --jq '[.[] | select(.name == "release.yml")] | length')" || { echo "NOT READ"; exit 1; }
[ "$cfg" = 1 ] && echo "notes config on the hotfix head: present" || echo "notes config on the hotfix head: ABSENT: the notes will not be grouped (runbook section 10.9); tell the TL"
echo "HOTFIX HEAD: $HEAD (ahead of production by $ahead)"
```

H3b builds the body and stops. The body does not name the head SHA, which is on the PR itself and changes with any later commit. `MIG`, `SET` and `FLG` are what H3a printed and what the hotfix workplan lists (names only), or `None`.

```bash
# H3b: build the hotfix PR's body only. REASON: the incident or issue number from the brief, or empty.
set -uo pipefail
SLUG='<slug>'; REASON=''
MIG='None'; SET='None'; FLG='None'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
cat > "$W/body-hotfix-$SLUG.md" <<EOF
## Hotfix

Branch: hotfix/$SLUG, cut from production (lifecycle section 6.1). Merged by the approver with a merge commit; never on auto-merge.
${REASON:+Reason: #$REASON.}

## Migrations to apply before the merge

$MIG

## Production settings needed

$SET

## Flags to flip

$FLG
EOF
echo "built body-hotfix-$SLUG.md: run R-6 on it now, then continue"
```

Each migration line carries "checker: see R17"; settings and flags are names only, never values. Then R-6 on `body-hotfix-<slug>.md`.

```bash
# H3c: the hotfix PR, its two labels, the read-back. After R-6 printed R-6 OK on body-hotfix-<slug>.md.
set -uo pipefail
SLUG='<slug>'; HEAD='<hotfix head SHA>'; GROUP='<bug|security>'; TITLE='<Conventional Commit subject>'
W="${TMPDIR:-/tmp}/release-work"
case "$GROUP" in bug) LABELS='bug,hotfix' ;; security) LABELS='hotfix,security' ;; *) echo "REFUSED: the group label must be bug or security"; exit 1 ;; esac
case "$TITLE" in ""|*@*|*vercel[.]app*|*github[.]com/*) echo "REFUSED: the title is empty or holds an at-sign, a vercel-app host or a GitHub URL"; exit 1 ;; esac
PR="$(gh api --method POST 'repos/{owner}/{repo}/pulls' -f base=production -f head="hotfix/$SLUG" -f title="$TITLE" -F body=@- --jq .number < "$W/body-hotfix-$SLUG.md")" || { echo "PR NOT CREATED: stop"; exit 1; }
gh pr edit "$PR" --add-label hotfix || { echo "LABEL NOT ADDED: stop"; exit 1; }
gh pr edit "$PR" --add-label "$GROUP" || { echo "LABEL NOT ADDED: stop"; exit 1; }
got="$(gh pr view "$PR" --json isDraft,baseRefName,headRefName,headRefOid,labels,autoMergeRequest --jq '"draft \(.isDraft); base \(.baseRefName); head \(.headRefName) \(.headRefOid); labels \([.labels[].name] | sort | join(",")); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end)"')" || { echo "NOT READ"; exit 1; }
want="draft false; base production; head hotfix/$SLUG $HEAD; labels $LABELS; auto-merge absent"
[ "$got" = "$want" ] && echo "HOTFIX PR #$PR OK" || { echo "PR MISMATCH: $got"; exit 1; }
```

The PR opens **ready**, not as a draft: no Staging step records on it before the merge. **Report** to the TL: the PR number and the state of its required checks. It is never put on auto-merge; the approver merges it with a merge commit.

**After a later commit on the branch** (runbook §10.1, "No automated writes"): H3a again with `PR` set to the hotfix PR, so the one open PR into `production` must be that PR from `hotfix/<slug>`; then H3b and R-6 again, then:

```bash
# H3d: only after a later commit on hotfix/<slug>, once H3a and H3b ran again and R-6 printed R-6 OK
set -uo pipefail
PR='<n>'; SLUG='<slug>'
W="${TMPDIR:-/tmp}/release-work"
gh pr edit "$PR" --body-file "$W/body-hotfix-$SLUG.md" || { echo "BODY NOT WRITTEN: stop"; exit 1; }
chk="$(gh pr view "$PR" --json body,isDraft,autoMergeRequest,labels --jq '"vercel-app \(.body | test("vercel[.]app")); at-sign \(.body | test("@")); headings \([.body | scan("(?m)^## (Hotfix|Migrations to apply before the merge|Production settings needed|Flags to flip)$")] | length); draft \(.isDraft); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end); labels \([.labels[].name] | sort | join(","))"')" || { echo "NOT READ"; exit 1; }
ok='vercel-app false; at-sign false; headings 4; draft false; auto-merge absent; labels'
case "$chk" in "$ok bug,hotfix"|"$ok hotfix,security") echo "BODY OK" ;; *) echo "BODY MISMATCH: $chk"; exit 1 ;; esac
```

### 10.4 Not RM's

The approver applies the listed migrations and has each listed Production setting set before the merge (lifecycle §7, step 5's rule), then merges with a merge commit. QA runs `release-smoke production` with the merge SHA once the Production deployment is Ready ([RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md)). For a hotfix its report header names `hotfix/<slug> at <full hotfix head SHA>` where a release names `release/<v> at <full release SHA>`. Asked to merge, apply a migration or verify: refuse and tell the TL.

### 10.5 `hotfix-publish`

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
[ "$np" = 2 ] && [ "$p2" = "$SHA" ] || { echo "REFUSED: not a merge commit of the hotfix branch (parents $np, second parent ${p2:0:7})"; exit 1; }
[ "$mtree" = "$htree" ] || { echo "REFUSED: TREES DIFFER"; exit 1; }
pub="$(gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate --jq '.[] | select(.object.sha == "'"$MERGE"'") | .ref | ltrimstr("refs/tags/") | select(test("^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$"))')" || { echo "NOT READ"; exit 1; }
if [ -n "$pub" ]; then
  if [ "$ROLLBACK" = yes ]; then echo "REFUSED: already published as $pub. Rollback with the Release already published: B0 to B3 with V set to it (runbook section 9)"; else echo "REFUSED: already published as $pub; a hotfix is published once"; fi
  exit 1
fi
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
[ "$cfg" = 1 ] && echo "notes config on the merge commit: present" || echo "notes config on the merge commit: ABSENT: the notes will not be grouped (runbook section 10.9); say so in the report"
echo "HOTFIX CHECKS OK: hotfix $SHA, merge $MERGE, merged at $date. Next: R-1 with AT set to that instant, then R-3"
```

**The version:** R-1 with `AT` = the merge commit's date, which gives the Israel day the fix reached `production`; then R-3, which adds `.2`, `.3` … when that day's version is taken by a tag, a `release/` branch or a release PR in any state. A version is never reused, so version order follows `production` order. R-3 moves past a taken version; it never refuses one. So H6a refuses first if the merge commit already carries a CalVer tag: a hotfix is published once, and a second run of `hotfix-publish` would otherwise put a second tag and Release on the same commit. Then R-2 for the previous live tag and R-5 with `TARGET` = the merge SHA. `applied-<v>.md` holds two plain lines RM writes from the brief, not bullets: the migrations applied and the flags flipped, as the approver confirmed them, or "None". H6b counts bullet lines as note lines, so bullets make it refuse.

```bash
# H6b: the hotfix Release text; its notes must list only the fix
set -uo pipefail
PR='<n>'; V='vYYYY.MM.DD'; SHA='<hotfix head SHA>'; MERGE='<merge SHA>'
W="${TMPDIR:-/tmp}/release-work"
for f in applied notes; do [ -s "$W/$f-$V.md" ] || { echo "MISSING OR EMPTY: $f-$V.md, stop"; exit 1; }; done
{
cat <<EOF
Hotfix SHA: $SHA
Merge SHA on production: $MERGE
Hotfix PR: #$PR (its step-7 smoke report is on it)

EOF
cat "$W/applied-$V.md"
printf '%s' "

"
cat "$W/notes-$V.md"
} > "$W/release-$V.md"
all="$(grep -c '^[*] ' "$W/release-$V.md")"
named="$(grep -cE "^[*] .*#$PR([^0-9]|$)" "$W/release-$V.md")"
[ "$all" = 1 ] && [ "$named" = 1 ] || { echo "REFUSED: the notes hold $all note lines, $named naming #$PR; a hotfix lists only the fix"; exit 1; }
echo "built release-$V.md: run R-6 on it now, then continue"
```

Then R-6 on `release-<v>.md`, with the hotfix and merge SHAs as `KEEP`.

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

No branch is deleted here: both go at `hotfix-close`. **Flags:** the confirmed list goes to the TL for DO, as at step 8; RM never sets one. **Released issues:** skipped until R11.4. **Report** to the TL: the version, the tag, the Release URL, the merge SHA, the notes-config line, and "next: `hotfix-merge-back`, today".

### 10.6 `hotfix-merge-back`

```bash
# H7a: the hotfix is merged, tagged on its merge commit and published; then merge-back/<MB> at that merge commit, then the read-back
# MB: the merge-back name, the slug itself; <slug>-2 only for the repair of a squashed merge-back (runbook section 10.8).
set -uo pipefail
PR='<hotfix PR>'; SLUG='<slug>'; MB='<slug>'; V='vYYYY.MM.DD'
[[ "$SLUG" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "REFUSED: the slug is not lowercase kebab-case"; exit 1; }
[ "$MB" = "$SLUG" ] || [ "$MB" = "$SLUG-2" ] || { echo "REFUSED: MB is neither the slug nor the slug with -2"; exit 1; }
[[ "$V" =~ ^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$ ]] || { echo "REFUSED: not a CalVer version"; exit 1; }
pr="$(gh pr view "$PR" --json state,baseRefName,headRefName,mergeCommit --jq '"\(.state) \(.baseRefName) \(.headRefName) \(.mergeCommit.oid // "none")"')" || { echo "NOT READ"; exit 1; }
read -r state base head MERGE <<< "$pr"
[ "$state" = MERGED ] && [ "$base" = production ] && [ "$head" = "hotfix/$SLUG" ] || { echo "REFUSED: not the merged hotfix/$SLUG PR into production"; exit 1; }
tag="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V" --jq '"\(.object.type) \(.object.sha)"')" || { echo "REFUSED: no tag $V (run hotfix-publish first)"; exit 1; }
[ "$tag" = "commit $MERGE" ] || { echo "REFUSED: tag $V is not on this hotfix's merge commit ($tag)"; exit 1; }
name="$(gh release view "$V" --json name --jq .name)" || { echo "REFUSED: no Release $V (run hotfix-publish first)"; exit 1; }
[ "$name" = "$V — Hotfix" ] || { echo "REFUSED: Release $V is [$name]; a rolled-back hotfix is not merged back"; exit 1; }
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$MB" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$MB"'")] | length')" || { echo "NOT READ"; exit 1; }
p="$(gh pr list --head "merge-back/$MB" --state all --limit 20 --json number --jq length)" || { echo "NOT READ"; exit 1; }
[ "$m" = 0 ] && [ "$p" = 0 ] || { echo "REFUSED: merge-back/$MB or a PR from it already exists"; exit 1; }
gh api --method POST 'repos/{owner}/{repo}/git/refs' -f ref="refs/heads/merge-back/$MB" -f sha="$MERGE" --jq .object.sha || { echo "BRANCH NOT CREATED: stop"; exit 1; }
got="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$MB" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
[ "$got" = "$MERGE" ] && echo "MERGE-BACK BRANCH OK: merge-back/$MB at the hotfix merge $MERGE" || { echo "BRANCH MISMATCH: $got"; exit 1; }
```

`V` goes into the public title and body of the merge-back PR, so it is tied to this hotfix before anything is written: its tag must point at this hotfix's merge commit.

H7b merges `main` into the branch with GitHub's merges endpoint, so no local ref is made (C-5). It decides by two ancestry reads, not by the status code: a new merge commit and "already contained" both leave a branch that holds `main` and the hotfix merge, and the reads prove exactly that. `--silent` prints nothing of the response, which carries author and committer fields. On a failure it reads the branch again, so a write that may have landed is never reported as "nothing was written". Running H7b again is safe: each run is one more merge of `main` into the branch, never a force.

```bash
# H7b: merge main into merge-back/<MB> through the API, then read back. On a failure, read the branch again.
set -uo pipefail
MB='<slug>'; MERGE='<hotfix merge SHA>'
before="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$MB" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
MAIN="$(gh api 'repos/{owner}/{repo}/commits/main' --jq .sha)" || { echo "NOT READ"; exit 1; }
if ! gh api --method POST 'repos/{owner}/{repo}/merges' -f base="merge-back/$MB" -f head="$MAIN" -f commit_message="Merge main into merge-back/$MB" --silent; then
  after="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$MB" --jq .object.sha)" || { echo "MERGE FAILED AND THE BRANCH NOT READ BACK: stop and tell the TL"; exit 1; }
  if [ "$after" = "$before" ]; then echo "NOT MERGED, branch unchanged: $after. A conflict or another error: runbook section 10.7"; else echo "MERGE FAILED BUT THE BRANCH CHANGED: $before to $after. Stop and tell the TL"; fi
  exit 1
fi
a="$(gh api "repos/{owner}/{repo}/compare/$MAIN...merge-back/$MB" --jq '"\(.status) \(.behind_by)"')" || { echo "NOT READ"; exit 1; }
b="$(gh api "repos/{owner}/{repo}/compare/$MERGE...merge-back/$MB" --jq .status)" || { echo "NOT READ"; exit 1; }
[ "$a" = "ahead 0" ] && { [ "$b" = ahead ] || [ "$b" = identical ]; } && echo "MERGE-BACK BRANCH HOLDS main $MAIN AND the hotfix merge $MERGE" || { echo "MERGE-BACK MISMATCH: main [$a] hotfix [$b]"; exit 1; }
```

```bash
# H7c: build the merge-back PR's body only
set -uo pipefail
PR='<hotfix PR>'; V='vYYYY.MM.DD'; MERGE='<hotfix merge SHA>'; MB='<slug>'
W="${TMPDIR:-/tmp}/release-work"; mkdir -p "$W"
cat > "$W/body-merge-back-$MB.md" <<EOF
## Merge back

Hotfix $V (#$PR) merged into production as $MERGE. This PR brings it into main (lifecycle section 6.1), so the next release merges cleanly.

Merged with a merge commit, never squash. Labelled release, so it is left out of release notes.
EOF
echo "built body-merge-back-$MB.md: run R-6 on it now, with the merge SHA as KEEP, then continue"
```

```bash
# H7d: the merge-back PR, its label, the read-back. After R-6 printed R-6 OK on body-merge-back-<MB>.md.
set -uo pipefail
MB='<slug>'; V='vYYYY.MM.DD'
W="${TMPDIR:-/tmp}/release-work"
HEAD="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$MB" --jq .object.sha)" || { echo "NOT READ"; exit 1; }
PR="$(gh api --method POST 'repos/{owner}/{repo}/pulls' -f base=main -f head="merge-back/$MB" -f title="chore(release): merge back hotfix $V" -F body=@- --jq .number < "$W/body-merge-back-$MB.md")" || { echo "PR NOT CREATED: stop"; exit 1; }
gh pr edit "$PR" --add-label release || { echo "LABEL NOT ADDED: stop"; exit 1; }
got="$(gh pr view "$PR" --json isDraft,baseRefName,headRefName,headRefOid,labels,autoMergeRequest --jq '"draft \(.isDraft); base \(.baseRefName); head \(.headRefName) \(.headRefOid); labels \([.labels[].name] | join(",")); auto-merge \(if .autoMergeRequest == null then "absent" else "PRESENT" end)"')" || { echo "NOT READ"; exit 1; }
want="draft false; base main; head merge-back/$MB $HEAD; labels release; auto-merge absent"
[ "$got" = "$want" ] && echo "MERGE-BACK PR #$PR OK" || { echo "PR MISMATCH: $got"; exit 1; }
opened="$(gh pr view "$PR" --json createdAt --jq .createdAt)" || { echo "NOT READ"; exit 1; }
echo "opened at $opened: run R-1 on it and on the hotfix merge instant (AC-8, same day)"
```

**The merge.** With Barak's OK in the brief, RM puts the merge-back PR on auto-merge with a merge commit, exactly as for any PR into `main` ([release-manager.md](/.claude/agents/release-manager.md) § Merging the PR); the merge queue lands it with its merge method, which is a merge commit, never squash. **Never Auto-fix** on this PR: an unreviewed fix commit would change what is merged back. A red required check or a failed queue run goes the runbook §10.7 route. If `main` has no queue (R4) and the PR falls behind, run H7b again, never *Update branch*. **Report** to the TL: the PR number and both Israel days.

### 10.7 A merge-back conflict

H7b refused and printed `branch unchanged`: `merge-back/<slug>` still points at the hotfix's merge commit. The endpoint does not say which files conflict, so RM reports only the refusal. The TL routes it as a feature cycle: RM sets up a worktree from `origin/merge-back/<slug>` ([release-manager.md](/.claude/agents/release-manager.md) (1b)); Dev merges `main` into it and resolves **every** conflict, however small; SA reviews the resolution; QA as SA directs; Barak sees the diff; RM pushes the merge commit to `merge-back/<slug>`, a plain push that git refuses unless it is a fast-forward. Never a force-push, never a write to `production` or `main`, never a resolution on `production` (C-1). Then `hotfix-merge-back` resumes at H7b, which is safe to run again. A red check or a failed queue run on the merge-back PR goes the same way.

### 10.8 `hotfix-close`

```bash
# H8a: the merge-back landed on main as a merge commit, and the hotfix merge commit is on main
set -uo pipefail
MBPR='<merge-back PR>'; MB='<slug>'; MERGE='<hotfix merge SHA>'
pr="$(gh pr view "$MBPR" --json state,baseRefName,headRefName,mergeCommit --jq '"\(.state) \(.baseRefName) \(.headRefName) \(.mergeCommit.oid // "none")"')" || { echo "NOT READ"; exit 1; }
read -r state base head LANDED <<< "$pr"
[ "$state" = MERGED ] && [ "$base" = main ] && [ "$head" = "merge-back/$MB" ] || { echo "REFUSED: not the merge-back/$MB PR merged into main ($state, $head into $base)"; exit 1; }
np="$(gh api "repos/{owner}/{repo}/commits/$LANDED" --jq '.parents | length')" || { echo "NOT READ"; exit 1; }
[ "$np" = 2 ] || { echo "REFUSED: the merge-back landed with $np parent(s), not as a merge commit; the hotfix merge commit is not on main. Stop and tell the TL"; exit 1; }
on="$(gh api "repos/{owner}/{repo}/compare/$MERGE...main" --jq .status)" || { echo "NOT READ"; exit 1; }
case "$on" in ahead|identical) echo "MERGE-BACK OK: the hotfix merge commit is on main" ;; *) echo "REFUSED: the hotfix merge commit is not on main ($on)"; exit 1 ;; esac
```

```bash
# H8b: delete hotfix/<slug> and merge-back/<MB> unless already gone, then read back
set -uo pipefail
SLUG='<slug>'; MB='<slug>'
[ "$MB" = "$SLUG" ] || [ "$MB" = "$SLUG-2" ] || { echo "REFUSED: MB is neither the slug nor the slug with -2"; exit 1; }
h="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/hotfix/$SLUG" --jq '[.[] | select(.ref == "refs/heads/hotfix/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
if [ "$h" = 1 ]; then gh api --method DELETE "repos/{owner}/{repo}/git/refs/heads/hotfix/$SLUG" || { echo "DELETE FAILED"; exit 1; }; fi
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$MB" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$MB"'")] | length')" || { echo "NOT READ"; exit 1; }
if [ "$m" = 1 ]; then gh api --method DELETE "repos/{owner}/{repo}/git/refs/heads/merge-back/$MB" || { echo "DELETE FAILED"; exit 1; }; fi
h="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/hotfix/$SLUG" --jq '[.[] | select(.ref == "refs/heads/hotfix/'"$SLUG"'")] | length')" || { echo "NOT READ"; exit 1; }
m="$(gh api "repos/{owner}/{repo}/git/matching-refs/heads/merge-back/$MB" --jq '[.[] | select(.ref == "refs/heads/merge-back/'"$MB"'")] | length')" || { echo "NOT READ"; exit 1; }
[ "$h$m" = 00 ] && echo "BOTH BRANCHES GONE: hotfix/$SLUG, merge-back/$MB" || { echo "STILL THERE: hotfix $h, merge-back $m"; exit 1; }
```

RM then removes the local worktrees of both branches ([release-manager.md](/.claude/agents/release-manager.md) (1b)). **Report** to the TL: the hotfix is closed, and a release can be cut again.

**A squashed merge-back** (H8a refuses) is repaired without force. Run H7a to H7d with `MB='<slug>-2'` (`SLUG` stays the slug, so H7a still checks the hotfix PR's head `hotfix/<slug>`); this cuts `merge-back/<slug>-2` at the same hotfix merge commit, and it is merged with a merge commit. Then run H8a for `<slug>-2` only (it refuses the squashed one by design), and H8b for both names: once with `MB='<slug>-2'` and once with `MB='<slug>'`. The TL tells Barak.

### 10.9 Before the first release

GitHub reads `.github/release.yml` at the target commit, and `production` does not have it until the first release merges. A hotfix before that gets **ungrouped** notes: one list, no Security or Fixes heading. It still lists only the fix, which H6b and H6c check, and the strip (R-5) and R-6 still run. H3a and H6a print whether the config is there; RM's report then says "notes not grouped". It is a warning, never a refusal: a Sev 1 or Sev 2 fix does not wait on how its notes are grouped. Nothing about it goes into the public Release.

### 10.10 First real hotfix

AC-8 closes at the first real hotfix. Record each line in the requirement.

| Check | Read |
|---|---|
| The tag points at the hotfix's `production` merge commit | H6c (`commit <merge SHA>`) |
| The Release title says Hotfix, and its notes list only the fix | H6c (`note lines 1; naming the hotfix PR 1`) |
| The merge-back PR comes from `merge-back/<slug>` and is labelled `release` | H7d |
| It is opened the same Israel day as the hotfix's merge | H7d's report: R-1 on both instants |
| It merged as a merge commit, and the hotfix merge commit is on `main` | H8a |
| It is left out of the next release's notes | At that release's step 8b: no note line names the merge-back PR (the same count as for the release PR, run once more with its number) |
| `production` saw no push or force-push | runbook §12's activity read, from the hotfix cut |

A hotfix merged in the last hour before midnight, Israel time, can cross into the next day while the 30-minute watch runs, because H7a needs the published Release. That is not a refusal: RM's report prints both days, and the TL records the reason.

---

## 11. Refusals

Each is a stop with one line to the TL.

| Where | Refuses when | Read |
|---|---|---|
| Baseline | a CalVer tag or a Release already exists, or the version is taken | Baseline 1, R-3, and the tag again just before the create in Baseline 3 |
| Baseline | Production answers with another SHA | Baseline 2 |
| Step 1 | another PR into `production` is open, or a hotfix or merge-back branch exists (a hotfix in flight or not closed) | Step 1a |
| Step 1 | `production`'s tree differs from the merge base's (a hotfix not merged back, or a release SHA from before the merge back) | Step 1c |
| Step 1 | the brief lacks the approver, the 30-minute watch or the Sev 1/2 statement | brief |
| Step 1 | the stamp is not `staging`, its commit is missing, the short SHA is ambiguous or unknown, or the commit is not on `main` | Step 1c |
| Step 1 | nothing to release | Step 1c |
| Steps 1 and 4 | the ruleset allows squash or rebase, needs no approval, or has the up-to-date rule on (**today**) | R-4 |
| Step 1 | no live CalVer tag (the baseline is not done) | R-2 |
| Re-cut | everything step 1 refuses on | Step 1a to 1f |
| Step 4 | no relay of the approver's comment in the brief | brief |
| Step 4 | the newest step-2 or step-3 report is missing or not GREEN, the approver's comment is missing, or the branch head moved | Step 4a |
| Any write to a PR or a Release | a vercel-app host, an at-sign, an email, a GitHub URL, or a full SHA not named in the header | R-6 |
| Step 8 | the PR is not merged, or not into `production` | Step 8a |
| Step 8 | the branch is not `release/<v>` or the title is not `Release <v>` | Step 8a |
| Step 8 | the merge commit is not on `production`, has one parent, or its second parent is not the release SHA | Step 8a |
| Step 8 | the trees differ | Step 8a |
| Step 8 | step 7 is not confirmed by the approver in the brief, or no GREEN step-7 report | brief, Step 8a |
| Step 8 | a note line names the release PR | Step 8b, Step 8c |
| Step 8, rollback | the tag already exists | Step 8a, and again just before the create in Step 8c or Rollback A |
| Steps 4 and 8, rollback, hotfix publish | a scratch file the block reads is missing or empty (`MISSING OR EMPTY`) | Step 4f, Step 8b, the Rollback line block, H6b |
| Rollback | `LAST` is the rolled-back version itself | the Rollback line block |
| Step 4 | the checks came back empty while `production` has a required-checks rule (`NOT READ`) | Step 4e |
| Rollback, Release already published | the saved body does not start with the rollback line | Rollback B2 |
| Steps 5 to 7 | asked to apply a migration, set a setting, merge, or verify | runbook §7 |
| Hotfix cut | the ruleset gate is not `OK`; no live CalVer tag (the baseline is not done) | R-4, R-2 |
| Hotfix cut | the slug is not kebab-case; a PR into `production` is open; any hotfix or merge-back branch exists | H1a |
| Hotfix open | another PR into `production` is open (with `PR` set, after a later commit: the open PRs are not exactly that PR from `hotfix/<slug>`); `production` moved since the cut; nothing on the branch; 300 or more files; the ruleset gate is not `OK` | H3a, R-4 |
| Hotfix open | the group label is not `bug` or `security`; the title is empty or holds an at-sign, a vercel-app host or a GitHub URL; the read-back differs | H3c, R-6 |
| Hotfix open, after a later commit | the refreshed body's read-back differs (`BODY MISMATCH`): a vercel-app host or an at-sign in it, not exactly the four headings, a draft, auto-merge on, or labels other than `bug,hotfix` or `hotfix,security` | H3d |
| Hotfix publish | the PR is not merged into `production`, its head is not `hotfix/<slug>`, or it has no `hotfix` label | H6a |
| Hotfix publish | the merge commit is not on `production`, has one parent, or its second parent is not the hotfix head; the trees differ | H6a |
| Hotfix publish | no GREEN step-7 report (unless rolling back) | H6a |
| Hotfix publish | the notes do not hold exactly one note line, naming the hotfix PR | H6b, H6c |
| Hotfix publish | the merge commit already carries a CalVer tag: the hotfix is already published (on the rollback path: run B0 to B3 with that tag, runbook §9) | H6a |
| Hotfix publish | the tag was created between R-3 and the create (R-3 itself never refuses a taken version; it moves to the next suffix) | H6c, the read just before the create |
| Merge back | the slug is not lowercase kebab-case; `V` is not a CalVer version; `MB` is neither the slug nor the slug with `-2`; not the merged hotfix PR; the tag is not on its merge commit; its Release is missing or rolled back; the branch or a PR from it already exists | H7a |
| Merge back | the merge of `main` fails (branch unchanged: runbook §10.7; branch changed: stop); either ancestry read fails | H7b |
| Merge back | the merge-back PR's read-back differs (`PR MISMATCH`): a draft, another base, head or head SHA, labels other than `release`, or auto-merge on | H7d |
| Hotfix close | the merge-back PR is not merged into `main`; its merge has one parent (squashed); the hotfix merge commit is not on `main` | H8a |
| Hotfix close | `MB` is neither the slug nor the slug with `-2`; a delete fails (`DELETE FAILED`); a branch is still there after the deletes (`STILL THERE`) | H8b |
| Any hotfix step | asked to merge the hotfix PR, put it on auto-merge, push to `production`, or force-push | RM never-list |
| Any read | an error | "not read" refuses |

---

## 12. First live run

AC-5 and AC-6 close at the first release or the R18 rehearsal, whichever comes first. They need R2 (R-4 refuses until then), the baseline, and Production serving. Record each line in the requirement.

| Check | Read |
|---|---|
| The branch head equals the SHA Staging reported | Step 1d's read-back |
| The draft is titled with the version, labelled `release`, with no auto-merge request at any point | Step 1f's, 4g's read-backs, and the same read at step 8 |
| At step 4 the body has the seven sections and the PR is ready | Step 4g |
| The tag points at the merge commit, not the release SHA | Step 8c (`commit <merge SHA>`) |
| The Release is published, grouped, and does not list the release PR | Step 8c |
| The release branch is deleted | Step 8d |
| Since the cut, `production` has **exactly one** `pr_merge` and no `push` or `force_push` | The read below |
| No vercel-app host, at-sign, ID, login or email in the final PR body and the Release text | R-6 on each, saved with `--jq .body` |

```bash
# First live run: production's activity since the cut, types only, no actor
set -uo pipefail
SINCE='<the cut time, ISO>'
got="$(gh api 'repos/{owner}/{repo}/activity?ref=refs/heads/production&per_page=100' --jq 'if length == 100 then "PAGE FULL: read by hand" else [.[] | select(.timestamp >= "'"$SINCE"'") | .activity_type] | "pr_merge: \(map(select(. == "pr_merge")) | length); push: \(map(select(. == "push")) | length); force_push: \(map(select(. == "force_push")) | length)" end')" || { echo "NOT READ"; exit 1; }
echo "$got"
[ "$got" = "pr_merge: 1; push: 0; force_push: 0" ] && echo "ACTIVITY OK" || { echo "ACTIVITY MISMATCH: stop and tell the TL"; exit 1; }
```

It exits 1 unless it prints `pr_merge: 1; push: 0; force_push: 0`. The read cannot say whose merge it was without an actor field; the ruleset enforces who.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | R11.3: hotfix and merge-back | Section 10 replaces "Not yet": `hotfix-cut` (H1a), `hotfix-open` (H3a to H3d), `hotfix-publish` (H6a to H6c), `hotfix-merge-back` (H7a to H7d, `main` merged into `merge-back/<slug>` with the merges endpoint, read back on failure too), the conflict path, `hotfix-close` (H8a, H8b), the notes-config warning and the first-hotfix checklist. Step 1a refuses while a hotfix or merge-back branch exists; step 1c refuses unless `production`'s tree is the merge base's. §9 names the hotfix rollback path (H6a and H6b in place of 8a and 8b). §2 extends the writes and the no-Auto-fix rule to hotfix and merge-back PRs. Refusals added to §11. After SA's code review: H3a takes `PR`, so the refresh after a later commit can run; the merge-back blocks name their branch with `MB`, so a squashed merge-back can be repaired as `<slug>-2`; H3d reads the labels back. After QA: H6a refuses a merge commit that already carries a CalVer tag, so a hotfix is published once; §9 splits the hotfix rollback into "no Release yet" and "already published" (B0 to B3 with that tag); 10.5 asks for plain lines in `applied-<v>.md`; §11 gains the missing hotfix rows. Pinned by `tests/release-runbook.guard.test.ts` |
| 2026-12-08 | Created | R11.2: the baseline, steps 1, 4 and 8, the re-cut, after a rollback; shared reads R-1 (Israel date in node) to R-6 (public-text check); the ruleset gate also refuses the up-to-date rule; comments count only from the owner or a member; refusals; first-live-run checklist. After SA's code review: the tag-absent read sits on the two lines before every Release create call, in the same block; step 1 builds the body (1e) apart from the PR write (1f) so R-6 runs between them; step 8b refuses a note line naming the release PR before anything is public. After QA: steps 4f and 8b and the new rollback-line block refuse a missing or empty scratch file, and the prose names all six step-4 files; step 4e saves `checks-<v>.md`; step 4d lists every environment name on a line, in the dot and bracket forms, and shows destructuring lines to read by eye; step 8c prints the Release URL; the first-live-run activity read compares and exits 1 itself; every section sign says lifecycle or runbook. After QA's re-check: a published Release is rolled back as B0 (save the body), B1 (title only), R-2, B3 (latest, at once), the rollback line (it refuses `LAST` = the rolled-back version; a second run adds nothing and exits 0), R-6, B2 (notes, read back), B3 again; step 4e writes "no required checks" only when the ruleset has no required-checks rule; every `gh` read into a variable refuses on an error. Pinned by `tests/release-runbook.guard.test.ts` |

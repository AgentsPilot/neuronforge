# Workplan: R5.1 — Issue labels

> **Last Updated**: 2026-12-12

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R5**, slice **R5.1**. It creates the issue labels of §8.3 that do not exist yet: `incident`, `sev:1` to `sev:4`, `env:prod`, `env:staging`, the four `source:*` labels and the 14 `area:*` labels Barak approved in B-1, each with a description. It deletes the six GitHub default labels Barak's B-2 answer removes, each only after its count is read again immediately before. It makes §8.3's Area row concrete (no "…") and records R5.1 in the lifecycle R5 row. Every GitHub write is listed here with its exact command, a read-back that fails when the write did not land, and a rollback; RM runs them only after Barak approves them in chat. It does **not** add the issue forms (R5.2), the Project board (R5.3) or anything that waits on R1 (R5.4), and touches no app code.

**Developer:** Dev
**Requirement:** [R5_GITHUB_ISSUES_SETUP_REQUIREMENT.md](/docs/requirements/R5_GITHUB_ISSUES_SETUP_REQUIREMENT.md) (R5-FR1 to R5-FR5, AC-1 to AC-4; SA review C-1, C-9; Barak's B-1, B-2, B-4)
**Previous slice:** none (first R5 slice). Builds on R11.1 (PR #762, merged), which wrote the one §8.3 label scheme
**Branch:** `feature/r5-github-issues-setup`, cut by RM from `main` at 73e6f04b (#791's merge)
**Date:** 2026-12-12
**Status:** In Progress. SA approved with R-1 to R-4 (folded); lifecycle edits E-1 to E-5 made and AC-4 OK. No GitHub write run yet: W-1 to W-3 await Barak's one approval in chat

## Contents

- [Approved scope](#approved-scope)
- [Out of scope, by slice](#out-of-scope-by-slice)
- [Analysis Summary](#analysis-summary)
- [Implementation Approach](#implementation-approach)
- [The labels](#the-labels)
- [GitHub writes for Barak: commands, read-back, rollback](#github-writes-for-barak-commands-read-back-rollback)
- [AC-4 check: the issue-reporting area map](#ac-4-check-the-issue-reporting-area-map)
- [Documentation changes](#documentation-changes)
- [Files to Create / Modify](#files-to-create--modify)
- [Tests](#tests)
- [Task List](#task-list)
- [Points for SA to rule](#points-for-sa-to-rule)
- [SA Review Notes](#sa-review-notes)
- [Dev Implementation](#dev-implementation)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## Approved scope

The requirement's R5.1 row, §0:

> | R5.1 | The issue labels (§8.3): `incident`, `sev:*`, `env:*`, `source:*`, the 14 `area:*` of B-1; the six default labels deleted per B-2; §8.3's Area row made concrete; AC-1 to AC-4. May be applied before R1 (C-1) |

And §7:

> | **R5.1** | R5-FR1 to R5-FR5: the labels (Barak's approval in chat, applied by RM and read back, C-9), the B-2 default-label deletions after their counts; a docs PR making §8.3's Area row concrete; AC-1 to AC-4 | B-1, B-2 (answered); may be applied before R1 (C-1) | 🟢 GitHub writes and docs |

**The rulings that bind it:**

| Source | Ruling, as worded |
|---|---|
| SA C-1 (SA-1) | "**Before R1:** R5.1 (the labels) and R5.3 (the board, empty and private, with its workflows on) may be built and switched on. Neither exposes anything. A label name says nothing about a customer" |
| SA C-9 (SA-7) | "**Labels:** RM applies them, with Barak's approval of the exact list quoted in its brief, paced, then read back (R11 C-8). Each default-label deletion is its own line in that approval, after its count has been read." |
| SA, B-2 | "*recommend BA's answer*, on one condition: before deleting any label whose count is not zero, RM names it back to Barak." |
| SA C-7 | The R5.2 Jest guard checks "every value of `ISSUE_REPORT_AREA_BY_SEGMENT` is in §8.3's Area row (AC-4)". Until it exists, R5.1 checks AC-4 by hand ([below](#ac-4-check-the-issue-reporting-area-map)) |
| R5-FR2 (R11 C-7) | One label scheme: no `type:*` label; `bug`, `feature`, `security`, `internal`, `release`, `hotfix` never created, renamed or edited; `.github/release.yml` not changed |
| R5-FR3 | The seven areas already named in §8.3 are kept as named; R5 may add areas, never rename or drop one |
| Barak, B-1 (2026-12-12) | The 14 areas: `crm`, `scheduling`, `payments`, `billing`, `insights`, `chat`, `website`, `email`, `onboarding`, `auth`, `plugins`, `agents`, `admin`, `platform` |
| Barak, B-2 (2026-12-12) | Keep `duplicate` and `wontfix`; delete `enhancement`, `documentation`, `good first issue`, `help wanted`, `question`, `invalid`. Counts read 2026-12-12: `enhancement` 3, the other five 0 |
| Barak, B-4 (2026-12-12) | Slices R5.1 to R5.4 approved. "Each GitHub write in it is approved again in chat when it is run" |

What that means here:

1. **25 new labels** ([The labels](#the-labels)), created by RM with `gh label create` (no `--force`) after Barak approves the exact list in chat (W-1).
2. **Six default labels deleted**, each its own line in the approval, each only after its count is read again immediately before (W-2 for the five at 0; W-3 for `enhancement`, named back to Barak first because its count is not 0).
3. **§8.3 of DEVELOPMENT_LIFECYCLE.md:** the Area row lists the 14 areas with no "…"; the note under the table records who created the issue labels and the default-label outcome. **The §13 R5 row** records R5.1. Header date and a Change History row.
4. **AC-4** checked by a read-only script against `lib/business-os/issue-reports/issueReportArea.ts`.
5. The requirement doc (new on this branch, with C-1 to C-11 folded in) is committed in the R5.1 PR as its own commit.

---

## Out of scope, by slice

Nothing below is dropped. Each item is in a later slice of the approved plan (B-4).

| Item | Slice |
|---|---|
| `.github/ISSUE_TEMPLATE/bug.yml`, `incident.yml`, `config.yml`; the C-7 Jest guard (which then pins AC-4); §8.2 field list; §10 step 2 wording (C-11) | R5.2: built now, PR opened only once the repo reads private (C-1) |
| The Project board, its Status options and workflows, Barak's read-back; §8.4 "how it moves" (C-3 to C-6) | R5.3 |
| `gh` Projects access, the forms going live, the two probe issues, the three existing issues added to *Triage* (B-3), the R5 row closed | R5.4 (after R1) |
| Applying `sev:*`, `env:*`, `area:*`, `source:*` to the three existing issues | R5.4, at their triage (B-3). R5.1 labels no issue and no PR |
| An auto-labeller | Requirement §1 future roadmap |
| Moving issues to *Released* | R11.4 |

---

## Analysis Summary

Read on 2026-12-12, read-only (`gh` with named fields only).

| Fact | Source | Effect on R5.1 |
|---|---|---|
| The repo is public | `gh repo view --json visibility` | Labels are allowed before R1 (C-1). Label names and descriptions hold no customer data, ID, login or host |
| 14 labels live: GitHub's nine defaults (`bug`, `documentation`, `duplicate`, `enhancement`, `good first issue`, `help wanted`, `invalid`, `question`, `wontfix`) and R11.1's five (`feature`, `security`, `internal`, `release`, `hotfix`). Colours and descriptions as in [W-0](#w-0--prepare-and-pre-check-read-only) | `gh label list --limit 200 --json name,color,description` | None of the 25 new names exists or collides, case-insensitively |
| `enhancement` is on 3 issues and 0 PRs; `documentation`, `good first issue`, `help wanted`, `question`, `invalid` on 0 issues and 0 PRs; `duplicate` and `wontfix` on 0 | `gh issue list` / `gh pr list --label <l> --state all --limit 1000 --json number --jq length` | Matches B-2's count. Deleting `enhancement` removes it from those 3 issues, so it is named back first (SA, B-2) |
| Three issues exist, all open | `gh issue list --state all` | B-3, R5.4. Untouched by R5.1 except losing `enhancement` |
| `ISSUE_REPORT_AREA_BY_SEGMENT` produces `crm`, `payments`, `insights` | `issueReportArea.ts` | All three are in the 14 (checked with the [AC-4 script](#ac-4-check-the-issue-reporting-area-map) against the planned row) |
| Nothing under `.github/` names a default label | grep of `.github/` | Deleting the six breaks no workflow or `release.yml` |
| `tests/release-notes-config.guard.test.ts` reads the §8.3 table rows (T-4, T-5) and needs the six R11 PR labels there | The test | The Area row edit leaves the Type and Release rows untouched, so T-4 and T-5 still pass |
| `docs/DEVELOPMENT_LIFECYCLE.md` is CRLF; the requirement and this workplan are LF | `file` | Lifecycle edits keep CRLF ([Implementation Approach](#implementation-approach)) |
| `docs/**` is on the non-deploying list in `.github/ci/non-deploying-change.sh` | The script | The R5.1 PR is docs-only and skips the build and Jest gate. No CI time is added |

---

## Implementation Approach

1. **GitHub writes are not Dev's.** Dev puts the exact commands, read-backs and rollbacks here. The TL shows Barak the list; after Barak approves in chat, RM runs them with that approval quoted in its brief (C-9). Dev, SA and QA never run them. Timing: **before the R5.1 PR is opened**, so the doc's "created by W-1" and "deleted" are true when the PR opens, as R11.1 did.
2. **One session, paced.** Roughly 31 writes: `sleep 2` between each, no parallel session writing to GitHub meanwhile, and RM reports the account's PRs opened today before the batch (github-ops §7; the count read is in its `read-commands.md`).
3. **The label lists live in three files under `/tmp/r5-1/`** in RM's Git Bash, written once by W-0 and read by every later step, so the create, the read-backs and the rollbacks use the same text. They are scratch files outside the repo and are never committed. Every loop reads its list on file descriptor 3 (`done 3< file`, `read <&3`), because `gh` inside a `while read` loop would otherwise swallow the rest of standard input.
4. **Every read-back is an exact diff** of `name|colour|description` for the whole label set against the expected set, plus a stop on any difference. A case variant made by hand (`Bug`) shows as an extra line and fails it.
5. **Lifecycle doc edits keep CRLF.** After SA approves this workplan, Dev edits `docs/DEVELOPMENT_LIFECYCLE.md` with one small node script, kept outside the repo: read the file as UTF-8; fail if it already holds a lone `\n`; for each planned replacement, confirm the exact old text occurs **exactly once**, then replace it (with a replacer function, so no `$` pattern is interpreted); fail if the result holds a lone `\n`; write it to a temp file in the same folder; confirm the temp file is not empty; rename it over the original. The target is never opened for writing directly, because that empties it before the write can fail. Afterwards `file` must still say "with CRLF line terminators", the line count must be the old count plus one (the new Change History row), and `git diff --stat` must show only the planned lines.
6. **The requirement doc is LF** and is edited with the Edit tool only, never rewritten.

---

## The labels

Colours are consistent per group: severity runs dark red to pale yellow; environment is blue, dark for Production and light for Staging; all four sources share one lavender; all 14 areas share one teal, so the eye groups them on a card. None repeats an existing label's colour. Descriptions are under GitHub's 100-character limit and hold no quote, apostrophe, `§`, backtick or `$`, so they quote safely in Git Bash. They are a proposal; Barak may change any colour or description when he approves, and W-0's `new.txt` is edited to match before anything runs.

| Name | Colour | Description |
|---|---|---|
| `incident` | `e11d21` | A Sev 1, or a Sev 2 hitting many customers at once. Follow the incident response steps |
| `sev:1` | `a2000c` | Production down, data lost or leaked, money wrong, security hole |
| `sev:2` | `e4572e` | A core flow broken for some customers, no workaround |
| `sev:3` | `f9c513` | Broken with a workaround, or minor |
| `sev:4` | `fef2c0` | Cosmetic or annoying |
| `env:prod` | `1d76db` | Seen on Production |
| `env:staging` | `bfd4f2` | Seen on Staging |
| `source:customer` | `d4c5f9` | Reported by a customer through support |
| `source:internal` | `d4c5f9` | Reported by a team member. An issue source, not the internal PR type |
| `source:qa-agent` | `d4c5f9` | Filed by the QA agent, a failed smoke run or a failed test |
| `source:monitoring` | `d4c5f9` | Found by an error-tracking or uptime alert |
| `area:crm` | `006b75` | Contacts, pipeline, the CRM page |
| `area:scheduling` | `006b75` | Services, bookings, availability, calendar |
| `area:payments` | `006b75` | Money our customers take from their clients: invoices, orders, the Money page, payment links |
| `area:billing` | `006b75` | What we charge our customers: plans, credits, top-ups, subscriptions |
| `area:insights` | `006b75` | Reports page and insights |
| `area:chat` | `006b75` | The Business OS chat assistant |
| `area:website` | `006b75` | Website, online presence, booking and capture pages |
| `area:email` | `006b75` | Email automation and the emails the platform sends |
| `area:onboarding` | `006b75` | Sign-up, invite, setup and settings |
| `area:auth` | `006b75` | Sign-in, sessions, access |
| `area:plugins` | `006b75` | Connected apps (Google, Outlook, Stripe and others) |
| `area:agents` | `006b75` | The agent builder and agent runs |
| `area:admin` | `006b75` | The admin area |
| `area:platform` | `006b75` | Deploys, background jobs, performance, outages with no single area |

The severity descriptions are §9's meanings in a few words (R5-FR1); the area descriptions are B-1's "Covers" column; the source descriptions follow §8.1's intake table. `source:internal` says it is not the `internal` PR type, as §8.3's note already does (R11 SA-W5).

**Unchanged:** `bug`, `feature`, `security`, `internal`, `release`, `hotfix` (AC-2), `duplicate`, `wontfix` (B-2).
**Deleted:** `enhancement`, `documentation`, `good first issue`, `help wanted`, `question`, `invalid` (B-2).

After R5.1 the repo has **33 labels**: 8 kept and 25 new.

---

## GitHub writes for Barak: commands, read-back, rollback

**The complete list.** Barak approves them in **one chat message, before the R5.1 PR opens**, with each deletion on its own line (C-9). RM runs them with that approval quoted in its brief. Nothing else is written: no issue or PR is labelled, no setting, no Project.

| # | Write | Count | Gate before it | Reversible by |
|---|---|---|---|---|
| W-1 | Create the 25 labels of [The labels](#the-labels) | 25 | W-0's pre-check passed | Delete the 25 (TL's instruction only) |
| W-2a | Delete `documentation` | 1 | Its count, read immediately before, is 0 | Recreate with its original colour and description |
| W-2b | Delete `good first issue` | 1 | Same | Same |
| W-2c | Delete `help wanted` | 1 | Same | Same |
| W-2d | Delete `question` | 1 | Same | Same |
| W-2e | Delete `invalid` | 1 | Same | Same |
| W-3 | Delete `enhancement` | 1 | Named back inside the one approval: W-3 step a (read-only) runs with W-0 just before the TL writes the approval message, and the W-3 line quotes the fresh count and issue numbers (SA, B-2; R-1). Step b runs W-2's read-back first (R-2), then deletes only if the issue numbers read just before equal the approved list and there are 0 PRs | Recreate it and add it back to the recorded issues |

**One approval (R-1).** RM runs W-0 and W-3 step a, both read-only, immediately before the TL composes the approval message. The message's W-3 line reads: "W-3: delete `enhancement`. It is on <n> issues (<#a, #b, #c>) and 0 PRs, read <time>. Deleting it removes it from them." There is no second stop: within that approval, step b compares the list and stops on any difference.

If a W-2 label's count is **not 0** when read, RM does not delete it: it stops, and that label goes back to Barak in a new approval line with its count and issue numbers. If any write or read-back fails, RM stops and reports which one; it does not retry with `--force` and does not repair by hand.

Every command runs in Git Bash from the repo checkout, so `gh` fills `{owner}/{repo}` (github-ops §1). Output is label names, colours, descriptions, counts and issue numbers only: no login, actor or ID.

### W-0 — Prepare and pre-check (read-only)

Writes the three list files, then fails unless the live labels are exactly the 14 read on 2026-12-12 and none of the 25 exists. Also prints the counts and the account's PRs opened today.

```bash
set -euo pipefail
mkdir -p /tmp/r5-1
cat > /tmp/r5-1/new.txt <<'EOF'
incident|e11d21|A Sev 1, or a Sev 2 hitting many customers at once. Follow the incident response steps
sev:1|a2000c|Production down, data lost or leaked, money wrong, security hole
sev:2|e4572e|A core flow broken for some customers, no workaround
sev:3|f9c513|Broken with a workaround, or minor
sev:4|fef2c0|Cosmetic or annoying
env:prod|1d76db|Seen on Production
env:staging|bfd4f2|Seen on Staging
source:customer|d4c5f9|Reported by a customer through support
source:internal|d4c5f9|Reported by a team member. An issue source, not the internal PR type
source:qa-agent|d4c5f9|Filed by the QA agent, a failed smoke run or a failed test
source:monitoring|d4c5f9|Found by an error-tracking or uptime alert
area:crm|006b75|Contacts, pipeline, the CRM page
area:scheduling|006b75|Services, bookings, availability, calendar
area:payments|006b75|Money our customers take from their clients: invoices, orders, the Money page, payment links
area:billing|006b75|What we charge our customers: plans, credits, top-ups, subscriptions
area:insights|006b75|Reports page and insights
area:chat|006b75|The Business OS chat assistant
area:website|006b75|Website, online presence, booking and capture pages
area:email|006b75|Email automation and the emails the platform sends
area:onboarding|006b75|Sign-up, invite, setup and settings
area:auth|006b75|Sign-in, sessions, access
area:plugins|006b75|Connected apps (Google, Outlook, Stripe and others)
area:agents|006b75|The agent builder and agent runs
area:admin|006b75|The admin area
area:platform|006b75|Deploys, background jobs, performance, outages with no single area
EOF
cat > /tmp/r5-1/keep.txt <<'EOF'
bug|d73a4a|Something isn't working
duplicate|cfd3d7|This issue or pull request already exists
feature|0e8a16|PR: a new capability. Release notes group: Features
hotfix|d93f0b|PR that fixes production outside a release. Also carries bug or security
internal|c5def5|PR: docs, tests, CI, refactoring or tooling. Release notes group: Internal
release|5319e7|Release PR or merge-back PR. Left out of the release notes
security|b60205|PR: closes a security hole. Release notes group: Security, listed first
wontfix|ffffff|This will not be worked on
EOF
cat > /tmp/r5-1/delete.txt <<'EOF'
documentation|0075ca|Improvements or additions to documentation
enhancement|a2eeef|New feature or request
good first issue|7057ff|Good for newcomers
help wanted|008672|Extra attention is needed
invalid|e4e669|This doesn't seem right
question|d876e3|Further information is requested
EOF
[ "$(wc -l < /tmp/r5-1/new.txt)" = 25 ] && [ "$(wc -l < /tmp/r5-1/keep.txt)" = 8 ] && [ "$(wc -l < /tmp/r5-1/delete.txt)" = 6 ] \
  || { echo "LIST FILES WRONG"; exit 1; }

labels_now() { gh label list --limit 200 --json name,color,description \
  --jq '.[] | [.name, (.color | ascii_downcase), .description] | join("|")' | LC_ALL=C sort; }
if diff <(cat /tmp/r5-1/keep.txt /tmp/r5-1/delete.txt | LC_ALL=C sort) <(labels_now); then
  echo "PRECHECK OK: the 14 labels read on 2026-12-12, unchanged"
else echo "PRECHECK MISMATCH (diff above): labels changed since the plan"; exit 1; fi

# None of the 25 exists in any case (a case variant would make gh label create fail half-way)
clash="$(gh label list --limit 200 --json name --jq '.[].name | ascii_downcase' \
  | grep -Fxf <(cut -d'|' -f1 /tmp/r5-1/new.txt) || true)"
[ -z "$clash" ] && echo "NO CLASH: none of the 25 exists" || { echo "CLASH: $clash"; exit 1; }

while IFS='|' read -r l _ _ <&3; do
  printf '%s: issues=%s prs=%s\n' "$l" \
    "$(gh issue list --label "$l" --state all --limit 1000 --json number --jq length)" \
    "$(gh pr list --label "$l" --state all --limit 1000 --json number --jq length)"
done 3< /tmp/r5-1/delete.txt
```

Expected: `PRECHECK OK`, `NO CLASH`, `enhancement: issues=3 prs=0` and the other five at `issues=0 prs=0` (any other number goes back to the TL before W-1). If Barak changed a colour or description at approval, `new.txt` is edited to match **before** this runs. RM also reports the account's PRs opened today with the count read in github-ops `read-commands.md` (§7), before W-1.

Dev ran W-0 on 2026-12-12 (it writes only the local scratch files and reads GitHub): `PRECHECK OK`, `NO CLASH`, `enhancement: issues=3 prs=0`, the other five `issues=0 prs=0`.

### W-1 — Create the 25 labels

`gh label create` without `--force` fails if the label exists, so it can never overwrite one.

```bash
set -euo pipefail
while IFS='|' read -r name color desc <&3; do
  gh label create "$name" --color "$color" --description "$desc"
  sleep 2
done 3< /tmp/r5-1/new.txt
```

If a create fails, the loop stops there. RM reports which label, runs the read-back to show what landed, and waits for the TL; it does not retry.

**Read-back (AC-1, AC-2). Fails on a missing label, a wrong colour or description, an edited existing label, or any extra label:**

```bash
set -euo pipefail
labels_now() { gh label list --limit 200 --json name,color,description \
  --jq '.[] | [.name, (.color | ascii_downcase), .description] | join("|")' | LC_ALL=C sort; }
if diff <(cat /tmp/r5-1/keep.txt /tmp/r5-1/delete.txt /tmp/r5-1/new.txt | LC_ALL=C sort) <(labels_now); then
  echo "W-1 OK: 39 labels (14 before + 25 new), all exact"
else echo "W-1 MISMATCH (diff above)"; exit 1; fi
```

**Rollback** (TL's instruction only): deletes only labels from `new.txt` that exist, then the W-0 pre-check diff must pass again.

```bash
set -uo pipefail
while IFS='|' read -r name _ _ <&3; do
  if gh label list --limit 200 --json name --jq '.[].name' | grep -Fxq "$name"; then
    gh label delete "$name" --yes; sleep 2
  fi
done 3< /tmp/r5-1/new.txt
```

Nothing carries the new labels yet, so the rollback loses no assignment.

### W-2 — Delete the five labels at count 0 (W-2a to W-2e)

The script opens with W-1's read-back (39 exact), so a failed or partial create can never be followed by a delete (R-2). Each label's count is read **immediately before** its own delete; a non-zero count stops the run for that label (it goes back to Barak with its count and issue numbers).

```bash
set -euo pipefail
labels_now() { gh label list --limit 200 --json name,color,description \
  --jq '.[] | [.name, (.color | ascii_downcase), .description] | join("|")' | LC_ALL=C sort; }
if ! diff <(cat /tmp/r5-1/keep.txt /tmp/r5-1/delete.txt /tmp/r5-1/new.txt | LC_ALL=C sort) <(labels_now); then
  echo "W-1 NOT COMPLETE: no delete run"; exit 1; fi
for l in "documentation" "good first issue" "help wanted" "question" "invalid"; do
  i="$(gh issue list --label "$l" --state all --limit 1000 --json number --jq length)"
  p="$(gh pr list --label "$l" --state all --limit 1000 --json number --jq length)"
  if [ "$i" = 0 ] && [ "$p" = 0 ]; then
    gh label delete "$l" --yes
    echo "deleted: $l (count read just before: 0)"
  else
    echo "NAME BACK, NOT DELETED: $l is on $i issues and $p PRs"; exit 1
  fi
  sleep 2
done
```

**Read-back (AC-3, part one). The five are gone and nothing else moved:**

```bash
set -euo pipefail
labels_now() { gh label list --limit 200 --json name,color,description \
  --jq '.[] | [.name, (.color | ascii_downcase), .description] | join("|")' | LC_ALL=C sort; }
if diff <( { cat /tmp/r5-1/keep.txt /tmp/r5-1/new.txt; grep '^enhancement|' /tmp/r5-1/delete.txt; } | LC_ALL=C sort) <(labels_now); then
  echo "W-2 OK: 34 labels, the five deleted"
else echo "W-2 MISMATCH (diff above)"; exit 1; fi
```

**Rollback** (TL's instruction only), per label, with its original colour and description from `delete.txt`; each had no assignment, so nothing else is lost. It recreates only a label that is absent, so it also works after a partial W-2 (R-3):

```bash
set -euo pipefail
while IFS='|' read -r name color desc <&3; do
  [ "$name" = enhancement ] && continue
  if ! gh label list --limit 200 --json name --jq '.[].name' | grep -Fxq "$name"; then
    gh label create "$name" --color "$color" --description "$desc"; sleep 2
  fi
done 3< /tmp/r5-1/delete.txt
```

### W-3 — Delete `enhancement`, after naming it back

**Step a, read-only: the name-back, run with W-0 before the approval message (R-1).** RM records the issue numbers (for step b's comparison and for the rollback) and gives the line it prints to the TL, who quotes it as the W-3 line of the one approval message:

```bash
set -euo pipefail
gh issue list --label enhancement --state all --limit 1000 --json number --jq '.[].number' | sort -n > /tmp/r5-1/enhancement-issues.txt
p="$(gh pr list --label enhancement --state all --limit 1000 --json number --jq length)"
echo "enhancement is on $(wc -l < /tmp/r5-1/enhancement-issues.txt) issues ($(sed 's/^/#/' /tmp/r5-1/enhancement-issues.txt | paste -sd, -)) and $p PRs. Deleting it removes it from them."
```

Issue numbers are public and carry no customer data; no title is printed.

**Step b, inside the approval, after W-2:** it first proves W-2 landed (34 exact, R-2), then re-reads the issue numbers and compares the **list** with the one Barak approved; any difference, or any PR, stops it with nothing deleted (R-1).

```bash
set -euo pipefail
labels_now() { gh label list --limit 200 --json name,color,description \
  --jq '.[] | [.name, (.color | ascii_downcase), .description] | join("|")' | LC_ALL=C sort; }
if ! diff <( { cat /tmp/r5-1/keep.txt /tmp/r5-1/new.txt; grep '^enhancement|' /tmp/r5-1/delete.txt; } | LC_ALL=C sort) <(labels_now); then
  echo "W-2 NOT COMPLETE: no delete run"; exit 1; fi
now_p="$(gh pr list --label enhancement --state all --limit 1000 --json number --jq length)"
if diff /tmp/r5-1/enhancement-issues.txt \
     <(gh issue list --label enhancement --state all --limit 1000 --json number --jq '.[].number' | sort -n) \
   && [ "$now_p" = 0 ]; then
  gh label delete enhancement --yes
  echo "deleted: enhancement (issues read just before: $(sed 's/^/#/' /tmp/r5-1/enhancement-issues.txt | paste -sd, -); 0 PRs)"
else echo "LIST CHANGED (diff above, or $now_p PRs): the approved list no longer holds. Not deleted"; exit 1; fi
```

On `LIST CHANGED`, the label goes back to Barak with the new list; it is never deleted on the old approval.

**Final read-back (AC-1, AC-2, AC-3). The whole label set is exactly the 33 planned:**

```bash
set -euo pipefail
labels_now() { gh label list --limit 200 --json name,color,description \
  --jq '.[] | [.name, (.color | ascii_downcase), .description] | join("|")' | LC_ALL=C sort; }
if diff <(cat /tmp/r5-1/keep.txt /tmp/r5-1/new.txt | LC_ALL=C sort) <(labels_now); then
  echo "FINAL OK: 33 labels = 8 kept + 25 new; the six B-2 defaults gone; R11 labels and bug unchanged"
else echo "FINAL MISMATCH (diff above)"; exit 1; fi
echo "type:* labels: $(gh label list --limit 200 --json name --jq '[.[].name | select(startswith("type:"))] | length')"   # must print 0
```

**Rollback** (TL's instruction only): recreate the label, then add it back to the recorded issues. The REST add-labels call is additive and never removes another label. The read-back is the step-a line again, which must name the same issues.

```bash
set -euo pipefail
gh label create enhancement --color a2eeef --description "New feature or request"
while read -r n <&3; do
  gh api --method POST "repos/{owner}/{repo}/issues/$n/labels" -f 'labels[]=enhancement' --silent; sleep 2
done 3< /tmp/r5-1/enhancement-issues.txt
```

Each delete and re-add leaves a public "removed / added this label" event on those issues' timelines. That is accepted: the label is a GitHub default and carries no information.

### What RM puts in the QA report

The printed lines of W-0, each W read-back, W-3 step a, and the final read-back. They hold label names, colours, descriptions, counts and issue numbers only.

---

## AC-4 check: the issue-reporting area map

Read-only, run by Dev after the lifecycle edit and again by QA. It reads the map's values and the §8.3 Area row, and fails unless every entry line of the map was read (R-4: the non-blank, non-`//` lines after the block's first line must equal the regex matches before de-duplication; the R5.2 C-7 guard carries the same check), every map value is in the row, the row has exactly the 14 planned areas, and no "…" is left. The script is saved outside the repo (a scratch folder) and run from the repo root with `node <script>`.

```js
const fs = require('fs');
const src = fs.readFileSync('lib/business-os/issue-reports/issueReportArea.ts', 'utf8');
const start = src.indexOf('ISSUE_REPORT_AREA_BY_SEGMENT = Object.freeze({');
const block = src.slice(start, src.indexOf('} as const);', start));
const matches = [...block.matchAll(/^\s*[a-z-]+:\s*'([a-z-]+)',/gm)].map(m => m[1]);
// R-4: every entry line of the map must be one the regex read, or the check could pass on a skipped entry.
const entryLines = block.split(/\r?\n/).slice(1).map(l => l.trim()).filter(l => l && !l.startsWith('//'));
if (start < 0 || entryLines.length !== matches.length) {
  console.log(`AC-4 FAIL: unparsed map entry (${entryLines.length} entry lines, ${matches.length} read)`); process.exit(1);
}
const values = [...new Set(matches)];
const rows = fs.readFileSync('docs/DEVELOPMENT_LIFECYCLE.md', 'utf8').split(/\r?\n/).filter(l => l.startsWith('| Area |'));
if (rows.length !== 1) throw new Error(`expected one Area row, found ${rows.length}`);
const areas = [...rows[0].matchAll(/`area:([a-z-]+)`/g)].map(m => m[1]);
const planned = ['crm', 'scheduling', 'payments', 'billing', 'insights', 'chat', 'website', 'email',
  'onboarding', 'auth', 'plugins', 'agents', 'admin', 'platform'];
const missing = values.filter(v => !areas.includes(v));
const ok = values.length > 0 && missing.length === 0 && !rows[0].includes('…')
  && areas.length === planned.length && planned.every(a => areas.includes(a));
console.log(`map values: ${values.join(', ')}; missing from §8.3: ${missing.join(', ') || 'none'}; areas in row: ${areas.length}`);
if (!ok) { console.log('AC-4 FAIL'); process.exit(1); }
console.log('AC-4 OK');
```

Dev ran this script on 2026-12-12: against today's doc it prints `areas in row: 7` and `AC-4 FAIL` (the "…" and the seven areas), and against a scratch copy with E-2 applied it prints map values `crm, payments, insights`, missing none, 14 areas, `AC-4 OK`. Each E-n old text below was also confirmed to occur exactly once. From R5.2 on, the C-7 Jest guard holds this check permanently.

---

## Documentation changes

All in `docs/DEVELOPMENT_LIFECYCLE.md` (CRLF kept), made by Dev **after SA approves this workplan**, with the script of [Implementation Approach](#implementation-approach) step 5. Each old text below occurs exactly once today (checked 2026-12-12). `<date>` is the commit date, Israel time, `YYYY-MM-DD`.

**E-1, header.**
Old: `> **Last Updated**: 2026-12-08`
New: `> **Last Updated**: <date>`

**E-2, §8.3 Area row (AC-4).**
Old:

```markdown
| Area | `area:crm` · `area:scheduling` · `area:payments` · `area:insights` · `area:auth` · `area:plugins` · `area:admin` · … |
```

New:

```markdown
| Area | `area:crm` · `area:scheduling` · `area:payments` · `area:billing` · `area:insights` · `area:chat` · `area:website` · `area:email` · `area:onboarding` · `area:auth` · `area:plugins` · `area:agents` · `area:admin` · `area:platform` |
```

The seven existing areas keep their names (R5-FR3); the order follows B-1's table.

**E-3, §8.3 note: the last two sentences of the paragraph under the table.**
Old:

```markdown
The issue labels are created by R5, which extends this table and adds no `type:*` duplicates. GitHub's default `enhancement` and `documentation` are not used for release notes.
```

New:

```markdown
The issue labels (`incident`, `sev:*`, `env:*`, `source:*`, `area:*`) are created by R5.1's GitHub write W-1, which Barak approves ([workplan](/docs/workplans/r5-1-labels-workplan.md)); R5 extends this table and adds no `type:*` duplicates. Each label's GitHub description says what it covers. An area is added when one is needed; an area in use is never renamed or dropped (the issue-reporting area map uses `crm`, `payments` and `insights`). Of GitHub's default labels, `duplicate` and `wontfix` are kept for *Won't fix / Duplicate*; `enhancement`, `documentation`, `good first issue`, `help wanted`, `question` and `invalid` were deleted by R5.1 (feature requests live in ClickUp).
```

If Barak declines a deletion at run time, the last sentence lists only what was deleted, and the kept label is named with `duplicate` and `wontfix`.

**E-4, §13 R5 row.**
Old:

```markdown
| **R5** | GitHub Issues setup: `bug.yml` + `incident.yml` issue forms, the §8.3 labels, the Project board with the §8.4 columns and automations | PROD-4 | New |
```

New:

```markdown
| **R5** | GitHub Issues setup: `bug.yml` + `incident.yml` issue forms, the §8.3 labels, the Project board with the §8.4 columns and automations ([requirement](/docs/requirements/R5_GITHUB_ISSUES_SETUP_REQUIREMENT.md)). **R5.1 done** (PR #TBD): issue labels `incident`, `sev:1` to `sev:4`, `env:prod`, `env:staging`, four `source:*` and 14 `area:*` (created by R5.1's W-1, on Barak's approval); six unused GitHub default labels deleted, `duplicate` and `wontfix` kept; §8.3's Area row made concrete ([workplan](/docs/workplans/r5-1-labels-workplan.md)). **Open:** R5.2 issue forms (built now, PR opened only once the repo is private); R5.3 Project board; R5.4 go-live after R1 | PROD-4 | New |
```

The ClickUp cell stays "New" (ClickUp owns status). RM replaces `#TBD` with the PR number, as for R11.

**E-5, Change History.** A new row directly under the `Created` row (the doc's order: Created first, then newest first):

```markdown
| <date> | R5.1 | Issue labels `incident`, `sev:*`, `env:*`, `source:*` and 14 `area:*` created (R5.1's W-1, on Barak's approval); `enhancement`, `documentation`, `good first issue`, `help wanted`, `question`, `invalid` deleted (B-2), `duplicate` and `wontfix` kept; §8.3 Area row lists the 14 areas and its note records the outcome; R5 row records R5.1, with R5.2 to R5.4 open |
```

The script inserts it by replacing the whole `Created` row with that row, CRLF, and the new row.

**Expected result:** `git diff --stat docs/DEVELOPMENT_LIFECYCLE.md` shows 5 insertions and 4 deletions; the file stays CRLF; the line count goes from 376 to 377.

**Requirement doc (LF, Edit only):** §0 R5.1 status, AC-1 to AC-4 ticked only after the final read-back and the AC-4 check pass, and Change History rows for code complete and for the writes.

**Not changed:** §8.1, §8.2, §8.4, §10, the Type, Release, Severity, Environment and Source rows of §8.3, `.github/release.yml`, `tests/release-notes-config.guard.test.ts`, `issueReportArea.ts`, every agent file.

---

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify (CRLF kept): E-1 to E-5 | AC-4, R5 row, the §8.3 note |
| `docs/requirements/R5_GITHUB_ISSUES_SETUP_REQUIREMENT.md` | create on this branch (new, LF; C-1 to C-11 folded in 2026-12-12); later rows with Edit | The requirement. RM commits it as its own commit |
| `docs/workplans/r5-1-labels-workplan.md` | create (this file) | Workplan |
| GitHub labels (not a file) | W-1: 25 created; W-2a to W-2e and W-3: six deleted. RM, after Barak's approval | R5-FR1, R5-FR4, AC-1 to AC-3 |

---

## Tests

**No Jest test in R5.1.** The only code-adjacent check is AC-4, and SA's C-7 puts it in the R5.2 guard, which reads the forms too. Adding a one-off test now would put a code file in a docs-only PR, so the PR would run the build and the gate for a check that R5.2 subsumes. The AC-4 script above is run by hand in R5.1, as are the label read-backs. `tests/release-notes-config.guard.test.ts` still passes, since its T-4 and T-5 read the §8.3 rows this slice does not touch; QA runs it once to confirm (`npx jest tests/release-notes-config.guard.test.ts`).

**Live checks:** W-0 to W-3's read-backs (RM), the AC-4 script (Dev, then QA), the public-repo grep of the diff (QA): no `vercel.app`, no `@`, no email, no personal path, no 8-plus-digit ID.

---

## Task List

- ✅ 1. SA reviews this workplan (colours, descriptions, write order, the points below). Approved with R-1 to R-4, 2026-12-12
- ✅ 1a. Dev folds R-1 to R-4 into this workplan (writes table, W-2 and W-3 step b open with the previous read-back, W-2 rollback recreates only absent labels, AC-4 fails on an unparsed map entry)
- ✅ 2. RM runs W-0 and W-3 step a (both read-only) immediately before the TL composes the approval message (R-1). TL shows Barak the GitHub writes W-1, W-2a to W-2e and W-3 in **one** message, each deletion on its own line, the W-3 line quoting step a's fresh count and issue numbers; Barak approves, or edits colours or descriptions (then `new.txt` is edited to match and W-0 rerun)
- ✅ 3. RM runs W-1 with its read-back, then W-2 (which opens with W-1's read-back) and its read-back, pasting the output into the QA report
- ✅ 4. RM runs W-3 step b within the same approval (it opens with W-2's read-back and compares the issue-number list; on any difference it stops, nothing deleted, back to Barak), then the final read-back (AC-1, AC-2, AC-3)
- ✅ 5. Dev edits DEVELOPMENT_LIFECYCLE.md E-1 to E-5 with the node script; CRLF, line count 377 and `git diff --stat` (+5 −4) confirmed. E-3 is adjusted afterwards only if Barak declines a deletion
- ✅ 6. Dev runs the AC-4 script: `AC-4 OK` (and the R-4 negative test fails closed). Dev also ran W-0 and W-3 step a, read-only, as a dry check (see [Dev Implementation](#dev-implementation)); RM reruns both for the approval
- ✅ 7. Dev updates the requirement (§0 R5.1 status, Change History) with Edit
- ✅ 8. SA code review of the docs diff; QA (read-backs re-run read-only, AC-4 script, release-notes guard, public-repo grep); Barak sees the diff
- ✅ 9. RM commits (the requirement as its own commit), pushes, opens the PR with `--label internal` on Barak's OK, replaces `#TBD`; AC-1 to AC-4 ticked in the requirement

---

## Points for SA to rule

| # | Question | Dev's recommendation |
|---|---|---|
| LW-1 | Colours and descriptions in [The labels](#the-labels): one colour per group for `source:*` and `area:*`, a gradient for `sev:*`, two blues for `env:*` | As proposed |
| LW-2 | W-3's name-back: the B-2 condition says RM "names it back to Barak". Does that need Barak's fresh go before the delete (as planned: RM stops after step a), or does the original approval with the 2026-12-12 count of 3 suffice when the fresh count still reads 3? | Stop and wait for Barak's go; one extra chat line, and the deletion is the one write here that loses assignments |
| LW-3 | `duplicate` and `wontfix` are recorded in the §8.3 note (E-3), not as a new table row. A row would make §8.3 list every live label, but they are GitHub defaults that no form or process step applies yet | The note, as planned. A row can be added in R5.3 when §8.4 says when on duty applies them, if SA wants one |
| LW-4 | No Jest test in R5.1: AC-4 is checked by a read-only script until R5.2's C-7 guard pins it, so the PR stays docs-only and adds no CI time | As planned |
| LW-5 | All the writes run before the R5.1 PR opens, so its text is true when opened, as R11.1 did. The alternative is opening the PR first and running the writes before the merge | Before the PR opens |
| LW-6 | E-3 and E-4 point at this workplan and the requirement from the lifecycle doc. The requirement is new in this PR | As planned; both files are in the same PR |

---

## SA Review Notes

**Reviewed by SA — 2026-12-12**
**Status:** ✅ Approved with conditions. Dev folds R-1 to R-4 below into this workplan before the TL shows Barak the writes. No second workplan review: SA checks the fold at the docs code review (task 8).

Read: this workplan; the requirement (C-1 to C-11 fold, B-1 to B-5); `issueReportArea.ts`; `docs/DEVELOPMENT_LIFECYCLE.md` §8.3, §13 and Change History (CRLF, 376 lines, every E-n anchor present once); `tests/release-notes-config.guard.test.ts`; `.github/ci/non-deploying-change.sh`; github-ops §1, §7, §9. Live, read-only on 2026-12-12: the repo reads public; `gh label list` equals `keep.txt` + `delete.txt` exactly (14 labels, colours and descriptions); the AC-4 script, extracted from this file and run against today's doc, prints map values `crm, payments, insights` and `AC-4 FAIL` (7 areas, "…"), as Dev reported.

### Requirement fold (C-1 to C-11)

✅ **Verified.** Each C-n is in the body in SA's wording, at the places its tick names: C-1 in R5-FR18 and §0/§7; C-2's replacement text in R5-FR12; C-3's table in R5-FR14; C-4's four steps; C-5's AC-15 verbatim; C-6's hotfix rule, with R5.3 named as writer of §8.4; C-7 as R5-FR19 (numbering after R5-FR18 accepted, earlier IDs stable) with AC-8 reworded to the three layers; C-8 plus B-5's answer in R5-FR12; C-9 in R5-FR5, R5-FR15, R5-FR17; C-10's second probe in AC-14; C-11 in R5-FR6, R5-FR7, R5-FR10. B-1 and B-2 answers and SA's B-2 condition are in R5-FR1, R5-FR3, R5-FR4, AC-1, AC-3. No change required.

### Rulings on LW-1 to LW-6

| # | Ruling |
|---|---|
| LW-1 | **As proposed.** No new colour repeats a live one; every description is at most 92 characters, holds no quote, `$` or backtick, and names nothing private (no ref, email, login, ID or host; Google, Outlook and Stripe are public product names) |
| LW-2 | **One approval, not two.** B-4 already makes every write approved in chat when it is run, so a second stop adds a gate without adding information, provided the approval itself carries the fresh count. See R-1: W-3 step a (read-only) runs with W-0 just before the TL writes the approval message, and the W-3 line quotes the fresh count and issue numbers. That satisfies SA's B-2 condition: the label is named back with its count before it is deleted. Step b deletes without a further stop **only if** the issue numbers read just before equal the approved list; any difference stops it, not deleted, back to Barak |
| LW-3 | **The note (E-3), not a row.** §8.3's table lists labels a process step applies; `duplicate` and `wontfix` get a step only at R5.3's §8.4. R5.3 decides whether to add a row then |
| LW-4 | **No Jest test in R5.1.** The PR is `docs/**` only, so it skips build and gate and adds no CI time; R5.2's C-7 guard pins AC-4 permanently. QA's one local run of the release-notes guard stands (E-2/E-3 leave the table's Type and Release rows alone; the guard reads only table rows, so dropping the "not used for release notes" sentence cannot break it) |
| LW-5 | **Writes before the PR opens**, as R11.1 did, so the doc is true when the PR opens. If the writes stop part-way, the PR is not opened; the TL decides between rollback and fixing forward |
| LW-6 | **Accepted.** The requirement and this workplan land in the same PR as the lifecycle edits, so the links resolve at merge. E-3's "which Barak approves" matches R11.1's wording in the same paragraph |

### Required changes

1. **R-1 — One approval carries the name-back (LW-2). Priority: Medium.**
   - Move W-3 step a into the pre-approval read: RM runs W-0 and W-3 step a, read-only, immediately before the TL composes the approval message.
   - The approval message's W-3 line reads: "W-3: delete `enhancement`. It is on <n> issues (<#a, #b, #c>) and 0 PRs, read <time>. Deleting it removes it from them."
   - Step b replaces its count comparison with a list comparison: re-read the issue numbers sorted, `diff` them against `/tmp/r5-1/enhancement-issues.txt`, and require 0 PRs; on any difference print "LIST CHANGED … Not deleted" and exit 1. Delete the sentence "RM then **stops** until the TL relays Barak's go".
   - The [writes table](#github-writes-for-barak-commands-read-back-rollback) W-3 gate and Task List items 2 to 4 are reworded to match: one approval, step a before it, step b inside it.

2. **R-2 — Each delete step proves the previous step landed (failed create stops before any delete). Priority: Medium.** Today the "only after `W-1 OK`" gate is a sentence, and W-2 runs in a fresh shell. Open the W-2 script with W-1's read-back diff (39 exact; on mismatch print "W-1 NOT COMPLETE: no delete run" and exit 1). Open W-3 step b with W-2's read-back diff (34 exact) the same way.

3. **R-3 — W-2's rollback works after a partial W-2. Priority: Low.** It recreates all five unconditionally, so with `set -e` it stops at the first label that was never deleted. Add W-1 rollback's existence check: create only a label that is absent.

4. **R-4 — The AC-4 script cannot silently skip a map entry. Priority: Low.** It covers every value `issueReportAreaOf` can return today (the function returns a map value or null; all four entry lines match). But the regex would skip an entry written another way (quoted key, no trailing comma, a digit or `_`, which `ISSUE_REPORT_AREA_PATTERN` allows). Add: the non-blank, non-`//` lines of the block after its first line must equal the number of regex matches (before de-duplication), or `AC-4 FAIL: unparsed map entry`. The R5.2 C-7 guard must carry the same check.

### Other checks (no change required)

- **Delete order:** creates first, deletes after an exact read-back, `enhancement` last. W-1 has no `--force` and stops on the first failure. After R-2, a failed create can never be followed by a delete.
- **No added CI time:** the PR touches `docs/**` only and is on the non-deploying list.
- **Public repo:** label text, read-back output (names, colours, descriptions, counts, issue numbers) and E-1 to E-5 hold nothing private. QA's grep of the diff stands.
- **CRLF edit:** the exact-one-match, temp-file-then-rename script is the right method (never-truncate rule). Expected +5 −4 and 376 → 377 lines check out against today's file.

### Optimisation Suggestions

- W-0's count loop could also print the `enhancement` issue numbers, so W-0 and step a become a single read (fits R-1).

### Approval

[x] Workplan approved. Proceed once Dev has folded R-1 to R-4. The writes still need Barak's approval in chat (B-4, C-9); SA approval clears no write.

**Code Review by SA — 2026-12-12**
**Status:** ✅ Code Approved (docs), with one condition below.

Checked: `git diff docs/DEVELOPMENT_LIFECYCLE.md` is +5 −4, identical under `--ignore-space-at-eol`, the file still CRLF, 377 lines. E-1 to E-5 match the approved blocks word for word; the Area row lists the 14 B-1 areas in B-1's order, no "…"; E-3 records B-2 (`duplicate`, `wontfix` kept, six deleted); the three links (`/docs/workplans/r5-1-labels-workplan.md`, `/docs/requirements/R5_GITHUB_ISSUES_SETUP_REQUIREMENT.md`, the existing R11.1 workplan) are root-relative and resolve. R-1 to R-4 are folded as required: W-2 opens with W-1's 39-exact read-back, W-3 step b with W-2's 34-exact read-back and a sorted issue-number list diff plus 0 PRs; W-2 rollback recreates only absent labels; the AC-4 script fails on an unparsed map line. Re-run by SA: the 11 bash blocks pass `bash -n`; the AC-4 block, extracted from this file, prints `AC-4 OK` (crm, payments, insights; 14 areas). Public repo: the lifecycle diff, this workplan and the requirement hold no host, email, login, ID, ref or personal path (issue numbers #782 to #784 are public). Each file has its Change History row.

### Code Review Comments
1. `docs/requirements/R5_GITHUB_ISSUES_SETUP_REQUIREMENT.md` §0 and Change History — task 7 is still open: §0's R5.1 cell reads "Workplan written" and there is no row for the docs being code complete. Dev does task 7 (Edit only) before QA. Priority: Low (condition, not a re-review).

### Code Approved for QA: Yes, once task 7 is done. The GitHub writes W-1 to W-3 still need Barak's one approval in chat; this review clears none of them.

---

## Dev Implementation

**2026-12-12, Dev.** No commit and no GitHub write. Every `gh` call below is a read.

**R-1 to R-4 folded:**

| # | Where |
|---|---|
| R-1 | The writes table (W-3 gate) and the "One approval" paragraph under it; W-3 step a runs before the approval message; step b compares the sorted issue-number list against `enhancement-issues.txt`, requires 0 PRs, and on any difference prints `LIST CHANGED … Not deleted` and exits 1; the "RM then stops" sentence is gone; Task List items 2 to 4 |
| R-2 | W-2 opens with W-1's read-back (39 exact, else `W-1 NOT COMPLETE: no delete run`); W-3 step b opens with W-2's (34 exact, else `W-2 NOT COMPLETE: no delete run`) |
| R-3 | W-2's rollback recreates a label only if it is absent |
| R-4 | The AC-4 script counts the map's entry lines (non-blank, non-`//`, after the block's first line) and fails with `AC-4 FAIL: unparsed map entry` unless they equal the regex matches. Negative test on a scratch copy with the key written `'reports':`: `AC-4 FAIL: unparsed map entry (4 entry lines, 3 read)` |

All 11 bash blocks pass `bash -n`; the AC-4 block was extracted from this file and run as written.

**Lifecycle edit (E-1 to E-5).** Applied with a node script kept outside the repo that reads the old and new texts from this file's `markdown` blocks (so they match the approved text exactly), confirms each old text occurs once, refuses a lone LF before and after, writes a temp file in `docs/`, checks it is not empty and renames it over the original. `<date>` = 2026-12-12.

| Check | Result |
|---|---|
| `git diff --stat` | `docs/DEVELOPMENT_LIFECYCLE.md \| 9 +++++----`, 5 insertions, 4 deletions |
| `git diff --ignore-space-at-eol --stat` | Identical: no line-ending change |
| `file` | "with CRLF line terminators" |
| Line count | 376 → 377 |
| Diff lines | Header date; Area row (14 areas, no "…"); the §8.3 note's last two sentences; R5 row (`#TBD`); one Change History row under *Created*. Nothing else |
| Temp file left behind | None |

**AC-4:** `map values: crm, payments, insights; missing from §8.3: none; areas in row: 14` → `AC-4 OK`.

**W-0 (read-only):** `PRECHECK OK: the 14 labels read on 2026-12-12, unchanged`; `NO CLASH: none of the 25 exists`; `documentation`, `good first issue`, `help wanted`, `invalid`, `question`: `issues=0 prs=0`; `enhancement: issues=3 prs=0`.

**W-3 step a (read-only):** `enhancement is on 3 issues (#782,#783,#784) and 0 PRs. Deleting it removes it from them.` That is the same count Barak was given for B-2. RM reruns W-0 and step a immediately before the approval message (R-1), and that run's numbers are the ones quoted.

---

## QA Testing Report

**2026-12-12.** Barak approved W-1, W-2a to W-2e and W-3 in one chat message and ran the four scripts himself, in order, from a repo checkout. Each script is this workplan's blocks copied unchanged: (1) W-0 + W-3 step a, (2) W-1 + its read-back, (3) W-2 + its read-back, (4) W-3 step b + the final read-back.

| Check | Result |
|---|---|
| W-0 and W-3 step a, read just before the approval | `PRECHECK OK`; `NO CLASH`; the five at `issues=0 prs=0`; `enhancement is on 3 issues (#782,#783,#784) and 0 PRs` |
| W-1 read-back | `W-1 OK: 39 labels` |
| W-2 read-back | `W-2 OK: 34 labels` |
| W-3 step b and final read-back (AC-1, AC-2, AC-3) | `FINAL OK: 33 labels = 8 kept + 25 new`; `type:* labels: 0` |
| Independent re-read after the run | 33 labels, names exactly the 8 kept + 25 new; #782, #783, #784 open with no label |
| AC-4 script | `map values: crm, payments, insights; missing from §8.3: none; areas in row: 14` → `AC-4 OK` |
| `npx jest tests/release-notes-config.guard.test.ts` | 6 of 6 pass |
| Public-repo grep of the diff and the two new files | No host, email, login, ID, ref or personal path in any added line |

No rollback was needed. **Verdict: pass.**

---

## Commit Info

Branch `feature/r5-github-issues-setup`, PR #795 (label `internal`), opened 2026-12-12 on Barak's OK.

| Commit | What |
|---|---|
| f8ad2077 | `docs(requirements): R5 GitHub Issues setup requirement`, on its own |
| d2af0f0d | `docs(lifecycle): R5.1 issue labels`, the lifecycle edits E-1 to E-5 and this workplan |
| Follow-up | `#TBD` replaced with #795 in the lifecycle R5 row and the requirement; task 9 and this section filled |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | PR #795 opened | RM committed and pushed, opened PR #795 with `--label internal`, filled `#TBD`; task 9 ticked |
| 2026-12-12 | Writes run; QA pass | Barak approved and ran W-1, W-2a to W-2e and W-3: 33 labels, final read-back exact. QA: AC-4 OK, release-notes guard 6/6, public-repo grep clean. Tasks 2 to 4, 7 and 8 ticked |
| 2026-12-12 | SA code review (docs) | Code Approved. E-1 to E-5 match the approved blocks (+5 −4, CRLF, 377 lines, 14 areas, links resolve); R-1 to R-4 folded as required; 11 bash blocks pass `bash -n`; AC-4 OK re-run by SA; nothing private. Condition: Dev does task 7 (requirement §0 status and Change History row) before QA |
| 2026-12-12 | R-1 to R-4 folded; lifecycle edited | Dev. R-1 one approval (step a before it, a list comparison in step b); R-2 W-2 and W-3 step b open with the previous read-back; R-3 W-2 rollback recreates only absent labels; R-4 AC-4 fails on an unparsed map entry (negative test fails closed). E-1 to E-5 applied: +5 −4, CRLF kept, 377 lines. AC-4 OK; W-0 OK; W-3 step a: `enhancement` on 3 issues (#782, #783, #784), 0 PRs. No commit, no GitHub write. Status: Code Complete for the docs; the writes await Barak's approval |
| 2026-12-12 | SA workplan review | Approved with conditions R-1 to R-4. The C-1 to C-11 fold in the requirement is verified. LW-1: as proposed. LW-2: one approval that carries the fresh name-back (step a before the approval, a list comparison in step b), no second stop. LW-3: the note. LW-4: no Jest test until R5.2. LW-5: writes before the PR opens. LW-6: accepted. R-2: each delete script first asserts that the previous step's read-back is exact. R-3: W-2 rollback skips labels that exist. R-4: the AC-4 script fails on an unparsed map entry |
| 2026-12-12 | Created | Dev workplan for R5.1 after C-1 to C-11 were folded into the requirement. Live facts read 2026-12-12, read-only: the repo is public; 14 labels (nine GitHub defaults, R11.1's five); `enhancement` on 3 issues and 0 PRs, the other five defaults on none; three open issues; the issue-reporting map gives `crm`, `payments`, `insights`. 25 labels planned (W-1), six deletions (W-2a to W-2e, W-3 with a name-back), lifecycle edits E-1 to E-5, the AC-4 script; LW-1 to LW-6 for SA |

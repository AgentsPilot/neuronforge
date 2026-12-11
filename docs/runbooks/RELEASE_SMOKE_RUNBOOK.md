# Release Smoke Runbook

> **Last Updated**: 2026-12-08

## Overview

How the QA agent runs the release smoke (`npm run release:smoke`, [R10](/docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md)) during a release ([DEVELOPMENT_LIFECYCLE.md §5](/docs/DEVELOPMENT_LIFECYCLE.md#5-release-flow--main-to-production)): which SHA, environment and base URL to pass, when to re-run, what to do on each result, and how each report is posted on the release PR. It is the `release-smoke` procedure keyword in [quality-assurance.md](/.claude/agents/quality-assurance.md). An approver who runs the smoke by hand follows the same steps.

What each verdict *means*, the checks and the flags are in the tool's manual, [scripts/release-smoke/README.md](/scripts/release-smoke/README.md). This runbook does not repeat them.

`release-smoke` is unrelated to the QA `smoke` scope keyword. Under it, `npm run release:smoke` is the **only** thing QA runs against Production. None of the `scripts/*-smoke.ts` files may be used: they write.

---

## 1. When it runs

| Point | §5 | Environment | Trigger |
|---|---|---|---|
| Release smoke | Step 2, right after the release branch is cut | Staging | TL: `QA release-smoke staging` |
| Hold-rule close | End of step 3, when the approver says the manual check is done | Staging | TL: `QA release-smoke staging` |
| Post-deploy verify | Step 7, once the Production deployment of the merge is Ready | Production | TL: `QA release-smoke production` |
| Hotfix post-deploy verify | Lifecycle §6.1, once the Production deployment of the hotfix's merge is Ready | Production | TL: `QA release-smoke production`, naming the hotfix PR |

`QA release-smoke` with no environment: **ask the TL which one, and send nothing until told.** Never guess.

The step-3 close is a **full re-run**, the same command as step 2. It is 10 GETs, and the smoke has no version-only mode. One run at the end of step 3 also covers the *start* of step 3: `main` only moves forward, and a revert is a new SHA, so any move after step 2's closing check still shows at the end of step 3 as WRONG BUILD at check 01.

---

## 2. Before you run

- **Release PR.** RM opens it as a **draft at step 1** (§5, L18), so it exists before the first smoke run. Take its number from the TL's brief, or `gh pr list --base production --head release/vYYYY.MM.DD --state open`. Every report in this runbook goes on it.
- **Release SHA**: read it from the release PR, not the branch, because the branch can be deleted after the step-6 merge: `gh pr view <release PR> --json headRefOid --jq .headRefOid`. Pass all 40 characters; the smoke compares the first 7.
- **A hotfix** has no Staging run, only step 7. Its "release PR" is the hotfix PR and its "release SHA" is that PR's head (`headRefOid`); everything else in this runbook is the same.
- **Step 7 SHA: the merge commit, not the release SHA.** Production's stamp is the commit Vercel built on `production`. The release PR is merged with a merge commit (the `production` ruleset accepts nothing else, L19), and that merge commit is a new SHA, so Production never reports the release-branch SHA.
  1. `git fetch origin production`: this brings the merge commit and, as its second parent, the release SHA.
  2. From the same PR: `gh pr view <release PR> --json headRefOid,mergeCommit --jq '.headRefOid, .mergeCommit.oid'` prints the release SHA, then the merge SHA.
  3. `git diff --quiet <release SHA> <merge SHA>`: exit 0 means the trees are identical, so Production runs exactly what Staging tested.
  4. If the trees differ, **stop and tell the approver. Do not run step 7.** The usual cause is a hotfix on `production` that is not on the release branch.
- **Base URL.**
  - Production: `https://app.agentspilot.ai`.
  - Staging: the origin given in the TL's brief. Never write it into a tracked file, an issue or a PR. The report does not print it, for any environment.
- **P-4** (optional, Staging only). Pass `--booking-path` (or set `SMOKE_BOOKING_PATH`) only when the TL's brief gives a Staging test business; otherwise leave it out and P-4 is SKIPPED. **Never at step 7.** In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1`.
- **The smoke code must be the release's.** Run from a checkout where `git diff --quiet <release SHA> -- scripts/release-smoke lib/validation/app-version-schema.ts` exits 0. A newer smoke can look for a marker the release build does not have yet. If it does not hold, use a dedicated `git worktree add --detach <path> <release SHA>` outside the shared checkout. Never switch branches, stash or reset a shared checkout.
- **Step 7 starts only when** the Vercel Production deployment for the merge commit shows **Ready**. Waiting for Ready is not a re-run.

---

## 3. The command

```bash
npm run -s release:smoke -- --base-url=<staging origin> --expect-sha=<release SHA> --expect-env=staging > <scratch file> ; echo "exit $?"
npm run -s release:smoke -- --base-url=https://app.agentspilot.ai --expect-sha=<merge SHA> --expect-env=production > <scratch file> ; echo "exit $?"
```

- **Keep `-s`.** Without it npm echoes the whole command line, origin included, at the top of stdout, and the Staging origin ends up in the report file.
- The scratch file goes outside the repo, one file per run. Record the exit code. Section 5 turns it into the post file.

---

## 4. Reading the outcome

| Result | Re-run? | Step 2 / step-3 close | Step 7 |
|---|---|---|---|
| GREEN, exit 0 | No | Post the report. The step may proceed | Post the report. GREEN covers **three of step 7's four conditions**: Production reports the release, health is green, the smoke passed. The **approver still owns the 30-minute error-tracking watch**, and the rollback decision. Say so when reporting |
| RED, exit 1 | **Once**, by hand: the whole command, same arguments, straight away. No loop, no per-check retry | A second RED is real: the release stops. Tell the TL and the approver, with both reports | A second RED is real: tell the approver at once, with both reports. **Rollback is the approver's call** (§6); QA never rolls back |
| RED with a `CRITICAL` line | Once, but **tell the approver before re-running**: possible data exposure | As RED, flagged CRITICAL | As RED, flagged CRITICAL: a Sev 1 candidate (§9) for the approver |
| WRONG BUILD at check 01 | **No** blind re-run: diagnose first | A wrong SHA, environment or URL in the command: fix it and run again. Otherwise Staging moved and the hold rule is broken: tell the TL. Per §5 the release branch is deleted (closing its draft PR) and re-cut, RM opens a new draft, and steps 2–3 repeat | Deployment not Ready yet: wait for Ready, then run (not a re-run). Ready but another SHA: stop and tell the approver |
| WRONG BUILD at check 11, "build changed during run" | No | Staging moved mid-run: hold rule broken, as above | Production changed mid-run: stop and tell the approver |
| WRONG BUILD at check 11, "build not re-proven" | Once, like RED | A second time: tell the TL | A second time: tell the approver |
| Exit 2, usage message | Not a run: fix the command | — | — |
| Exit 2, target unreachable | Once | A second time: stop and tell the TL | A second time: tell the approver at once (Production unreachable, §9, §10) |

---

## 5. The report

**What is posted: a post file, built from the run's scratch file.** It holds a one-line header, a blank line, then the smoke output unchanged inside a fenced code block. The header gives:

- the §5 step (2, 3 close or 7) and the environment
- the release branch and the **full 40-character** release SHA; at step 7 also the **full** merge SHA and "trees identical: yes"
- the run number (1 or 2), the verdict and the exit code

The fence is required: without it GitHub renders the report's `#   Check …` column line as a heading and collapses the columns. The header never names the Staging origin.

**Who posts it, and when.** QA posts **every** report itself, on the release PR, as soon as the run is read: step 2 and the step-3 re-run on the draft, step 7 after the merge. A re-run is posted as its own comment. The PR comment is the record. The scratch file is not: it lives in a temporary folder that can be deleted at any time, so it must never be the only copy. QA's handback also carries the full text.

**For every post, in this order:**

1. Check the run used `npm run -s` (section 3), so no npm banner echoed the command line.
2. Build the post file, outside the repo:

   ````bash
   {
     printf 'Release smoke: step 2, staging, release/vYYYY.MM.DD at <full release SHA>, run 1, GREEN, exit 0\n\n'
     printf '```text\n'
     cat <scratch file>
     printf '```\n'
   } > <post file>
   ````

   For the step-3 close, for step 7 and for a hotfix's step 7, only the header line differs, in the same form:

   ```bash
   printf 'Release smoke: step 3 close, staging, release/vYYYY.MM.DD at <full release SHA>, run 1, GREEN, exit 0\n\n'
   printf 'Release smoke: step 7, production, release/vYYYY.MM.DD at <full release SHA>, merge <full merge SHA>, trees identical: yes, run 1, GREEN, exit 0\n\n'
   printf 'Release smoke: step 7, production, hotfix/<slug> at <full hotfix SHA>, merge <full merge SHA>, trees identical: yes, run 1, GREEN, exit 0\n\n'
   ```

   RM matches these headers at release steps 4 and 8 and at the hotfix publish ([RELEASE_RUNBOOK.md](/docs/runbooks/RELEASE_RUNBOOK.md) §10): a short SHA makes step 8 or H6a refuse.

3. Grep **the post file**, header included: `grep -c vercel.app <post file>` must print `0`. If it prints anything else, do not post; tell the TL.
4. Post it: `gh pr comment <release PR> --body-file <post file>`.

The smoke never prints the origin, a body, a header, a cookie or the P-4 code, so its output can be posted verbatim. Steps 1 and 3 catch a header or a banner that slipped in. A posted comment cannot be taken back: its edit history stays visible and notification emails go out at once.

---

## 6. Filing an issue

A real red (the second run) is a §8.1 intake with the label `source:qa-agent`, filed only once the repo is private. Until then it is reported to the TL and the approver in the session and on the release PR. R12 adds the `gh issue` step here.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | Hotfix step 7 | R11.3: the hotfix post-deploy verify in §1, a hotfix's PR and SHA in §2, and the hotfix step-7 header in §5, which RM's hotfix publish (H6a) matches. The smoke, its output and QA's procedure are unchanged. Pinned by `tests/release-runbook.guard.test.ts` G-8 |
| 2026-12-08 | Header SHA format pinned | R11.2 SA-C4: the report header carries the full 40-character release SHA, and at step 7 the full merge SHA too; example headers for the step-3 close and step 7. RM's release steps 4 and 8 match on them. The smoke, its output and QA's procedure are unchanged. Pinned by `tests/release-runbook.guard.test.ts` G-8 |
| 2026-12-06 | Created | R10 SM-2: the `release-smoke` procedure for §5 steps 2, 3 (close) and 7. Step 7 passes the merge commit after a tree-equality check; the report no longer prints the origin; QA posts every report on the release PR, which opens as a draft at step 1 (L18); `production` takes merge commits only (L19) |

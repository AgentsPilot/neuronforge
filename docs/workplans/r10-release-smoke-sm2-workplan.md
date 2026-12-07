# Workplan: R10 SM-2 — QA release-smoke procedure (`release-smoke`)

> **Last Updated**: 2026-12-07

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R10**, slice **SM-2**. SM-1 (PR #748) built `npm run release:smoke`. SM-2 tells the QA agent how to run it at release step 2 (Staging, before promotion), at the close of step 3 (the §5 hold-rule re-check), and at step 7 (Production, post-deploy verify): which SHA, environment and base URL to pass, the once-by-hand re-run rule, what to do on GREEN, RED, WRONG BUILD and exit 2, and where the report goes. It adds a `release-smoke` procedure keyword to the QA agent, a short runbook that the keyword links to, and a one-line pointer from §5. It also takes in three low-risk QA notes from SM-1 (E-2, E-3, E-4). It rules on `--json` (SM-FR15). It does **not** touch app code.

**Developer:** Dev
**Requirement:** [R10_SMOKE_TEST_REQUIREMENT.md](/docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md) (§6 SM-2 row; R10-SA5, R10-SA6, R10-SA11, the hold-rule paragraph after R10-SA11)
**Previous slice:** [r10-release-smoke-sm1-workplan.md](/docs/workplans/r10-release-smoke-sm1-workplan.md) (QA notes E-1 to E-4)
**Branch:** `fix/r10-release-smoke-sm2` (off `main` 7bacd2e9, rebased onto `main` 29112aef before the PR)
**Date:** 2026-12-06
**Status:** Committed; PR #757 open, not on auto-merge (Barak approved opening the PR, not the merge)

## Contents

- [Approved scope](#approved-scope)
- [Analysis Summary](#analysis-summary)
- [Implementation Approach](#implementation-approach)
- [Procedure text outline](#procedure-text-outline)
- [`--json` recommendation](#--json-recommendation)
- [SM-1 QA notes E-2, E-3, E-4](#sm-1-qa-notes-e-2-e-3-e-4)
- [R12 overlap](#r12-overlap)
- [Files to Create / Modify](#files-to-create--modify)
- [Tests to Add or Change](#tests-to-add-or-change)
- [Task List](#task-list)
- [Points for SA to rule](#points-for-sa-to-rule)
- [Dev Implementation](#dev-implementation)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## Approved scope

Barak approved starting part 2. These are the items in the brief:

1. A `release-smoke` procedure keyword in `.claude/agents/quality-assurance.md`. It tells QA how to run `npm run release:smoke` at §5 step 2 and step 7: which SHA and environment, the once-by-hand re-run rule, what to do on GREEN, RED, WRONG BUILD and exit 2, and that the report goes on the release PR. If the procedure is long, it goes in a test manual linked from the table.
2. A one-line pointer from DEVELOPMENT_LIFECYCLE.md §5, the R10 row's SM-2 status, and a Change History row.
3. `--json` (SM-FR15): built only if the procedure needs it (R10-SA11). Dev recommends, SA rules.
4. SM-1 QA notes E-2, E-3 and E-4, kept small.
5. R12 overlap: SM-2 lands first and R12 rebases on it. No R12 work.

Out of scope: SM-3, R11 (RM release automation), R12, any app code, any change to what the smoke sends.

---

## Analysis Summary

- **Who runs what.** In DEVELOPMENT_LIFECYCLE §5, step 2 ("Smoke test on Staging") and step 7 ("Post-deploy verify") belong to the QA agent. The hold rule says steps 2 **and 3** both start and end by checking that Staging still reports the release SHA. The SA note under R10-SA11 assigns the end-of-step-3 check to SM-2: re-run the smoke, or the version gate alone.
- **What SM-1 already gives the procedure.** One command. `--expect-env` is required. Exit 0, 1 or 2. A `Verdict:` line (GREEN, RED, WRONG BUILD, or none) and a `SHA tested` line that shows "none (…)" whenever the build was not proven. A `CRITICAL` line when a protected route answers 200. Version checks at the start and the end of every run. The README's "Reading the result" table gives a one-line action per verdict.
- **What is missing, and goes in the procedure:**
  - which SHA to pass at each step
  - where the base URL comes from: the Staging origin must never appear in tracked text, because the repo is public
  - when step 7 may start
  - how the re-run rule interacts with WRONG BUILD and exit 2
  - who is told on each outcome, and what they decide
  - what the posted report looks like and where it goes
- **Two gaps found in §5 while reading.** SA rulings asked for below:
  - **Step 7's SHA.** §5.1 puts the tag on the `production` **merge commit**. Vercel builds Production from that commit, so `/api/version` on Production reports the merge commit's short SHA, not the release branch's SHA. "Production reports the release SHA" is only true if "release SHA" means the merge commit. See RS-3.
  - **Step 2's report has nowhere to go yet.** Step 2 says "attached to the release PR", but the release PR is opened at step 4. See RS-4.
- **Agent file layout.** The two existing procedure keywords (`v6-pipeline`, `plugin-tests`) each link a test manual in `docs/`, with a short scope-combination list under the table. `smoke` is already a **scope** keyword, so the new keyword is `release-smoke`, and the agent text says the two are unrelated.
- **Line endings.** `docs/DEVELOPMENT_LIFECYCLE.md`, `.claude/agents/quality-assurance.md`, the requirement, `scripts/release-smoke/README.md` and every `scripts/release-smoke/*.ts` file are **LF in the index and CRLF in this worktree** (`core.autocrlf=true`, no `.gitattributes` rule for them). Edits keep each worktree file consistent, with no mixed endings. The CRLF docs are edited with a node read, replace, write-to-temp and rename, never a truncate-in-place write (the hazard recorded in memory). The new runbook and this workplan are written LF, and git stores them LF.

---

## Implementation Approach

### Where the procedure lives: a runbook, linked from the keyword table

**Recommendation: create `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md`.** The QA keyword row links to it. The agent file carries only the row, the scope combinations and two example triggers.

Why:

- **It matches the other procedure keywords.** Both existing rows point at a manual in `docs/`, and the agent file says "follow the linked test manual step-by-step". A third pattern (procedure text inline in the agent file) would be a new pattern for no gain.
- **It is too long to sit inline.** The outline below runs to about 100–130 lines: three run points, inputs, two commands, an outcome table with step-2 and step-7 columns, a step-7 SHA rule and the report format. Inline, it would roughly double the keyword section of an agent file that loads on every QA call.
- **Humans use it too.** The approver runs the same command at step 7 when QA cannot. `docs/runbooks/` is where operator procedures already live (three runbooks there).
- **It is not the README.** `scripts/release-smoke/README.md` stays the *tool's* manual: flags, checks, verdict meanings. The runbook is the *release* procedure: when, which inputs, who decides, where the report goes. The runbook links to the README for verdict meanings and does not copy the check table. The README gains one line pointing at the runbook. That keeps the two docs from drifting.

### No change to what the smoke sends

SM-2 changes no request, check, verdict or exit code. The only code change is E-4's reason text, plus the test-only guard fixes E-2 and E-3.

---

## Procedure text outline

### A. QA agent file (`.claude/agents/quality-assurance.md`)

**Procedure Keywords table, new row:**

| Keyword | Test Manual | Description |
|---|---|---|
| `release-smoke` | `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md` | Release smoke at DEVELOPMENT_LIFECYCLE §5 step 2, the close of step 3 (Staging) and step 7 (Production): `npm run release:smoke` with the release SHA, re-run once by hand on red, report on the release PR |

**Scope combinations, a new block under the existing ones:**

- `release-smoke staging`: Staging, for step 2 or the step-3 close check. The TL's brief names which one.
- `release-smoke production`: Production, for step 7.
- `release-smoke` alone: ask the TL which environment. **Never guess.** This mirrors `--expect-env` being required.
- One sentence: `release-smoke` is unrelated to the `smoke` scope keyword. Under this keyword, `npm run release:smoke` is the **only** thing QA runs against Production. None of the `scripts/*-smoke.ts` files may be used: they write (requirement §2).
- One sentence: the report goes on the release PR as the runbook describes, not into a workplan.

**Example triggers:** add `"QA release-smoke staging"` and `"QA release-smoke production"`.

### B. Runbook (`docs/runbooks/RELEASE_SMOKE_RUNBOOK.md`)

The header block, Overview and Change History follow the repo doc standard. The target is under 150 lines, so it needs no ToC.

1. **When it runs.**

   | Point | §5 | Environment | Trigger |
   |---|---|---|---|
   | Release smoke | step 2, right after the release branch is cut | Staging | TL: `release-smoke staging` |
   | Hold-rule close | end of step 3, when the approver says the manual check is done | Staging | TL: `release-smoke staging` |
   | Post-deploy verify | step 7, once the Production deployment of the merge commit is Ready | Production | TL: `release-smoke production` |

   The close check is a **full re-run**, not a version-only call. It is 10 GETs, it is the same command, it checks the same stamp, and SM-1 has no version-only mode (RS-8).

2. **Before you run.**
   - **Release SHA.** `git fetch origin` then `git rev-parse origin/release/vYYYY.MM.DD`. Pass the full 40 hex characters; the smoke compares the first 7.
   - **Step 7 SHA** (RS-3). The release PR's merge commit, from `gh pr view <n> --json mergeCommit`. Then confirm `git diff --quiet <release SHA> <merge SHA>`: the trees must be identical, which proves Production runs exactly what Staging tested. If the trees differ, **stop and tell the approver**, and do not run step 7. The cause is usually a hotfix on `production` that is not on the release branch.
   - **Base URL.**
     - Production is `https://app.agentspilot.ai`. It is already public in §13 R8.
     - Staging's origin comes from the TL's brief. It is never written into a tracked file, an issue or a public PR (RS-5).
   - **P-4.** Staging only. Use `SMOKE_BOOKING_PATH` from the TL's brief if a Staging test business exists; otherwise leave it out and P-4 is SKIPPED. **Never at step 7** (U-2). In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1` (E-1).
   - **The smoke code must be the release's** (RS-6). Run from a checkout where `git diff --quiet <release SHA> -- scripts/release-smoke lib/validation/app-version-schema.ts` holds. If it does not, use a dedicated worktree at the release SHA. Never switch or stash in a shared checkout.
   - Step 7 starts only once the Vercel Production deployment for the merge commit shows **Ready**. Waiting for that is not a re-run.

3. **The command** (the two exact lines):

   ```bash
   npm run release:smoke -- --base-url=<staging origin> --expect-sha=<release SHA> --expect-env=staging
   npm run release:smoke -- --base-url=https://app.agentspilot.ai --expect-sha=<merge SHA> --expect-env=production
   ```

   Capture stdout to a scratch file, outside the repo, and record the exit code.

4. **Reading the outcome.** For what each verdict *means*, link the README. This table says what to *do*:

   | Result | Re-run? | Step 2 / step-3 close | Step 7 |
   |---|---|---|---|
   | GREEN, exit 0 | No | Post the report. The step may proceed | Post the report. QA's part of step 7 is done; the approver still owns the 30-minute error-tracking watch |
   | RED, exit 1 | **Once**, by hand, the whole command, same arguments, straight away. No loop, no per-check retry | A second RED is real: the release stops. Report to the TL and approver with both reports | A second RED is real: tell the approver at once with both reports. **Rollback is the approver's call** (§6, NG-3); QA never rolls back |
   | RED with a `CRITICAL` line | Re-run once, but **tell the approver before re-running**: possible data exposure | As RED, flagged CRITICAL | As RED, flagged CRITICAL; a Sev 1 candidate (§9) for the approver |
   | WRONG BUILD at the open (01) | **No** blind re-run: diagnose first | Staging moved, so the hold rule is broken: report it. Per §5 the release branch is deleted and re-cut, and steps 2–3 repeat. A wrong env or URL in the command is fixed and run again | Deployment not Ready yet: wait for Ready, then run (not a re-run). Ready but another SHA: stop and tell the approver |
   | WRONG BUILD at the close (11), "build changed during run" | No | Staging moved mid-run: hold rule broken, as above | Production changed mid-run: stop and tell the approver |
   | WRONG BUILD at the close, "build not re-proven" | Once, like RED | Second time: report | Second time: tell the approver |
   | Exit 2, usage message | Not a run: fix the command | — | — |
   | Exit 2, target unreachable | Once | Second time: stop, report to the TL | Second time: tell the approver at once (Production unreachable, §9/§10) |

5. **Posting the report** (RS-4, RS-5).
   - **Format:** a short header, then the smoke output verbatim in a fenced block. The header gives the §5 step, the environment, the release branch, the release SHA (and at step 7 the merge SHA and "trees identical: yes"), the run number (1 or 2), the verdict and the exit code. When the step had a re-run, post both runs.
   - **Where:** a comment on the release PR, `gh pr comment <n> --body-file <scratch file>`.
     - ~~The step-2 and step-3-close reports are posted when RM opens the PR at step 4. Until then they are kept in the scratchpad and returned in QA's handback to the TL.~~ **Superseded by R-1 (Barak, 2026-12-06):** the release PR opens as a draft at step 1, and QA posts every report itself as it runs (see the addendum in [Dev Implementation](#dev-implementation)).
     - The step-7 report goes on the same PR after the merge.
   - **Redaction while the repo is public:** in Staging reports, replace the `Base URL` value with `<staging origin>`. Before posting, grep the file and confirm the Staging host is absent. Nothing else needs redacting: the report never prints bodies, headers, cookies or the P-4 code. Once the repo is private (R1), this step can be dropped.

6. **Filing an issue.** A real red (the second run) is filed under §8.1 with label `source:qa-agent`, but only once the repo is private (NG-6). Until then it is reported to the TL and approver in the session and on the release PR. R12 will formalise the `gh issue` step. This runbook names §8.1 and does not write the `gh` commands itself.

### C. DEVELOPMENT_LIFECYCLE.md

- **§5, one line** directly under the step table:

  > **Smoke test (steps 2 and 7, and the step-3 close check):** the QA agent follows the `release-smoke` procedure in [RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md).

- **R10 row:** "**SM-2 done** (PR #757): QA `release-smoke` procedure ([runbook](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md))". **Open:** SM-3 only. RM replaced `#TBD` with #757.
- **Change History row:** 2026-12-06, "R10 SM-2", followed by the details.
- If SA rules RS-3 as a doc correction, also one clause in §5 step 7: "the release SHA (its `production` merge commit, same tree as the release branch)".

### D. Requirement and README

- **Requirement §0:**
  - SM-1 row → "✅ Merged, PR #748". The row still says "awaiting SA code review and QA".
  - SM-2 row → done, with a link to this workplan.
  - SM-FR15 gets a one-line SM-2 ruling note.
  - Change History row.
- **README:** one line under "Reading the result": "At a release, follow [RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md)". Plus a Change History row.

---

## `--json` recommendation

**Recommendation: do not build `--json`.** SM-FR15 stays out (R10-SA11).

- **The procedure does not need it.** The QA agent decides on the exit code (0, 1 or 2) plus the `Verdict:` line, which is a fixed format. RED and WRONG BUILD both exit 1, but the `Verdict:` line tells them apart, and the agent reads the report anyway to post it.
- **The PR wants the text.** Steps 2 and 7 ask for a report "naming the SHA it tested", attached to the release PR, which people read. The text report already prints `SHA tested`. A JSON blob in a PR comment is harder to read and adds nothing.
- **It is a second output surface with its own leak risk.** It would need its own "never prints bodies, headers, cookies or the P-4 code" proof, a schema to keep in step with the text, and a new boolean-flag path in `args.ts`. Today every flag requires a value, and `--json` is pinned as an unknown option.
- **No consumer exists.** R8 (uptime) points at `/api/health`, not at this script. If a CI job or monitor ever consumes the smoke, `--json` can come with that consumer, under its own ruling.

**If SA rules it in anyway**, here is the contingent plan; it is not part of this workplan's task list:

- A boolean `--json` in `args.ts`.
- `formatJsonReport(result)` in `report.ts`, built from the same `SmokeResult` fields as the text, including `shaTested` and the CRITICAL count.
- Usage errors stay text with exit 2.
- Tests: the output parses; the fields equal the text's; the sentinel and the P-4 code are absent; `--json=x` is a usage error; exit codes are unchanged.
- A README section.

**Change either way:** the args test title "including --json (deferred to SM-2)" becomes "including --json (not built: R10-SA11, SM-2 ruling)". The assertion is unchanged.

---

## SM-1 QA notes E-2, E-3, E-4

### E-2: the side-effect import regex misses `…; import '…';`

`extractSpecifiers` in `__tests__/smoke.test.ts` matches side-effect imports with `/^\s*import\s*(['"])([^'"]+)\1/gm`, which is anchored to line start.

- **Fix:** drop the anchor and use `/\bimport\s*(['"])([^'"]+)\1/g`. This is strictly broader than QA's suggestion `(?:^|[;{}])\s*import`, and it still cannot match `import type {…}`, `import {…}` or `import(`: after `import` comes `t`, `{` or `(`, never a quote.
- **Why the broadest form:** over-collecting is fail-safe, as the function's own comment says. The "finds the modules" test pins the exact set of specifiers across the real sources, so a false hit in a comment would fail loudly, not pass silently. A grep of the eight modules finds no `import '` or `import "` in any comment or string today.
- SA may prefer QA's narrower form. Either closes E-2. See RS-7.

### E-3: the guard scans only top-level `*.ts`

1. Replace `fs.readdirSync(dir).filter(.ts)` with a small recursive walk of `scripts/release-smoke/`. It skips `__tests__/`, which legitimately imports `fs` and `path` and is not shipped code, and collects every file matching `/\.[cm]?[jt]sx?$/` (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`). It returns paths relative to the directory, so the eight top-level names are unchanged.
2. Add a pin of the **whole** directory listing, outside `__tests__/`. Expected: `README.md`, `__tests__/`, `args.ts`, `checks.ts`, `cli.ts`, `constants.ts`, `http.ts`, `report.ts`, `run.ts`, `smoke.ts`. Any new file or subdirectory of any kind then fails the test until someone updates the pin and, with it, looks at the guard.

The pin is the real fix. The walk makes sure that once the pin is updated, subdirectory code is scanned too.

### E-4: the trailing space in the P-4 marker

**The marker is intended, not a defect.** `components/public/PublicBookingPage.tsx` `publicBookingMetadata` returns the title `` `Book with ${data.businessName}` `` when the business resolves, and `'Book an Appointment'` when it does not. The root layout sets a plain string title, not a template, so the rendered tag is `<title>Book with <name></title>`. The space belongs to the fixed prefix, which is exactly what `<title>Book with ` (with its trailing space) matches. Dropping the space would match nothing new and would only loosen the marker. **No change to `BOOKING_PAGE_MARKER`.**

**The cosmetic defect is real:** the failure reason ends in an invisible space (`marker not found: <title>Book with `).

- **Fix in `checks.ts` `judgePage`:** quote the marker as `` `marker not found: '${marker}'` ``. None of the four markers contains a single quote, so the result is unambiguous and plain ASCII, and the reason no longer ends in whitespace. It is still built only from our own constant, so it reveals nothing about the body.
- Two tests pin the old text and are updated: `checks.test.ts` (judgePage "fails without its marker") and `smoke.test.ts` (P-4 unknown business).

### E-1: already handled

The README line was added in SM-1. The runbook repeats it at the P-4 step, as the SM-1 QA report recommended.

---

## R12 overlap

- R12 (agent definitions file and reference GitHub issues; `Fixes #<n>` in PRs) also edits `.claude/agents/quality-assurance.md`, and it has not started.
- **SM-2 lands first. R12 rebases on it.** SM-2's edits to that file are confined to:
  - the Procedure Keywords table
  - a new scope-combination block below it
  - two example-trigger lines
- R12's edits will be in the issue-filing and communication sections. SM-2 does not touch those, so a rebase should be conflict-free.
- The runbook names §8.1 for filing and says R12 adds the `gh issue` step. That gives R12 one link to fill in.
- No R12 work is done here.

---

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md` | create (LF) | The procedure (outline B) |
| `.claude/agents/quality-assurance.md` | modify (CRLF in the worktree: node read, replace, temp, rename) | Keyword row, scope combinations, two example triggers (outline A) |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify (CRLF, same method) | §5 pointer line, R10 row, Change History; the step-7 clause only if RS-3 is ruled a doc fix. Addendum: §5 steps 1, 2, 4, 6, hold rule, Jest-gate note; L18, L19; R2 row |
| `.claude/agents/release-manager.md` | modify (CRLF, same method; frontmatter untouched) | Addendum (R-1, R-2): one paragraph: release PR as a draft at step 1, ready at step 4, never on auto-merge, merged by the approver with a merge commit |
| `docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md` | modify (CRLF, same method) | §0 SM-1 and SM-2 status, SM-FR15 ruling note, Change History (master requirement kept current) |
| `scripts/release-smoke/README.md` | modify (CRLF, same method) | Runbook pointer, Change History |
| `scripts/release-smoke/checks.ts` | modify | E-4: quoted marker in the `judgePage` reason |
| `scripts/release-smoke/report.ts` | modify | C-2: `Target     <env> (origin not printed)` replaces the `Base URL` line, for every environment |
| `scripts/release-smoke/__tests__/smoke.test.ts` | modify | E-2 regex and new guard-of-the-guard row; E-3 walk and listing pin; E-4 expectation |
| `scripts/release-smoke/__tests__/checks.test.ts` | modify | E-4 expectation, plus the no-trailing-whitespace assertion |
| `scripts/release-smoke/__tests__/args.test.ts` | modify | `--json` test title only |
| `docs/workplans/r10-release-smoke-sm2-workplan.md` | create (LF) | This workplan |

Not touched: `package.json`, any app file, `jest.config.js`, CI workflows, R12's sections of the agent files, and the SM-1 workplan.

---

## Tests to Add or Change

All of them live in `scripts/release-smoke/__tests__/` and run under the no-network guard with `fetch` injected. None adds a suite or a measurable amount of CI time.

| # | Test | File | What it proves |
|---|---|---|---|
| T-1 | New row in "extractSpecifiers: the guard can fail": `"const a = 1; import '@/lib/supabaseServer';"` → `['@/lib/supabaseServer']`, flagged | `smoke.test.ts` | E-2 closed |
| T-2 | New row: the same after a `}` on one line (`"if (x) {} import '@/lib/x';"`) | `smoke.test.ts` | E-2, a second separator |
| T-3 | The existing "still accepts the allowed forms" test passes unchanged with the unanchored regex: `import type` / `import {` are not collected twice | `smoke.test.ts` | The broader regex adds no false hits |
| T-4 | Walker filter table: `.ts .tsx .mts .cts .js .jsx .mjs .cjs` are scanned; `.md` and `.json` are not | `smoke.test.ts` | E-3, extensions |
| T-5 | "the directory holds only the expected entries": the full listing outside `__tests__/` is pinned | `smoke.test.ts` | E-3, any new file or subdirectory fails |
| T-6 | "finds the modules" now uses the recursive walk; the expected files and the exact specifier union are unchanged | `smoke.test.ts` | E-3, nothing dropped from the scan |
| T-7 | judgePage "fails without its marker" expects `marker not found: '<marker>'` for P-1 to P-3 and P-4, and asserts the reason does not match `/\s$/` | `checks.test.ts` | E-4 |
| T-8 | P-4 unknown business expects `marker not found: '<title>Book with '` | `smoke.test.ts` | E-4 end to end |
| T-9 | `--json` title renamed, assertion unchanged (`Unknown option --json`) | `args.test.ts` | The SM-FR15 ruling stays pinned |
| T-10 | Seven runs (Staging GREEN with P-4, RED, WRONG BUILD, unreachable; Production GREEN, a redirect whose `location` names the origin, a timeout): each report shows `Target     <env> (origin not printed)` and contains neither the host, `://` nor `Base URL` | `smoke.test.ts` | C-2: no origin or host in any report |

The docs (runbook, agent row, §5 pointer) get **no** Jest guard. A link-existence test for `.claude/agents/` would read a path that the Windows-worktree ignore patterns already trip on (memory). QA checks the links by hand. SA may ask for a guard.

**Verification (Dev, before handing to SA):**

- `npx jest scripts/release-smoke`: all suites pass; the count rises by T-1, T-2, T-4 and T-5.
- `npx jest --listTests` and `--config jest.gate.config.js --listTests`: still exactly the three `__tests__` files.
- `npx eslint --max-warnings 0 scripts/release-smoke`: clean.
- Filtered `tsc` on `scripts/release-smoke/`: 0 errors, and confirm the run did not OOM (ship drill step 1).
- Line endings: `git diff --stat` shows no whole-file churn, and `file` on each edited doc shows one line-ending style, not mixed.
- A grep over every changed file finds no Staging hostname or other Vercel deployment host, project ref, email beyond those already in the lifecycle doc, or personal path.
- **No live run is needed.** SM-2 changes no request. One optional Staging run (GREEN, read-only) can show the new quoted reason only on a failing P-4, so it is not worth the request.

---

## Task List

- [x] 1. SA reviews this workplan and rules RS-1 to RS-8 ✅ (approved with C-1 to C-7)
- [x] 2. E-2, E-3, E-4: `checks.ts` reason, test changes T-1 to T-9; C-2 `report.ts` and T-10 ✅
- [x] 3. `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md` (outline B, adjusted to SA rulings: C-2, C-3, C-4, RS-3, RS-6, RS-8) ✅
- [x] 4. `.claude/agents/quality-assurance.md` (outline A; frontmatter untouched) ✅
- [x] 5. DEVELOPMENT_LIFECYCLE.md §5 pointer, step-7 clause (C-1), R10 row, Change History ✅
- [x] 6. Requirement §0, SM-FR13 and SM-FR15 notes, R10-SA5 correction (C-1), Change History; README pointer, Change History ✅
- [x] 7. Verify: jest, eslint, filtered tsc, line endings, public-repo grep (C-6) ✅ (see [Dev Implementation](#dev-implementation))
- [x] 8. Addendum: Barak's answers to R-1 and R-2 folded in (lifecycle §5 + L18/L19, runbook, RM agent, requirement U-7/U-8) ✅
- [ ] 9. QA: C-5 Probes A and B in a fresh session started in this worktree, plus manual link checks

---

## Points for SA to rule

| # | Question | Dev recommends |
|---|---|---|
| RS-1 | Build `--json` (SM-FR15)? | **No**: see [`--json` recommendation](#--json-recommendation) |
| RS-2 | Procedure inline in the QA agent file, or in a linked runbook? | **Runbook** `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md`, matching the other procedure keywords |
| RS-3 | Step 7's `--expect-sha`: Production's stamp is the `production` **merge commit**, not the release branch SHA (§5.1 tags the merge commit) | Pass the release PR's merge commit, and first prove `git diff --quiet <release SHA> <merge SHA>`; a differing tree stops step 7. Also: correct §5 step 7's wording now (one clause), or leave it to R11? |
| RS-4 | Step 2 says "attached to the release PR", but the PR opens at step 4 | QA keeps the step-2 and step-3-close reports and posts them as one PR comment when RM opens the PR; step 7 posts on the same PR after the merge |
| RS-5 | The report prints `Base URL`; the Staging origin must not be public | While the repo is public, QA replaces it with `<staging origin>` and greps before posting; this is dropped after R1. No code change |
| RS-6 | Which checkout runs the smoke at a release | One whose `scripts/release-smoke/` and `app-version-schema.ts` match the release SHA (a `git diff --quiet` check); otherwise a dedicated worktree at the release SHA |
| RS-7 | E-2 regex | Unanchored `\bimport\s*(['"])`. QA's `(?:^|[;{}])` form is also acceptable |
| RS-8 | The step-3 close check: a full re-run, or the version gate alone? | Full re-run: same command, 10 GETs, no new mode |

---

## Dev Implementation

**Date:** 2026-12-06. Built to RS-1 to RS-8 and C-1 to C-7. SA's recommendations R-1 (draft release PR at step 1) and R-2 (`production` merge-commit only) are **not** implemented: they await Barak.

### What changed, by SA change

| SA item | Where | What |
|---|---|---|
| C-1 (RS-3) | `docs/DEVELOPMENT_LIFECYCLE.md` §5 step 7; requirement R10-SA5 | Step 7 now reads "Production reports the commit the release PR's merge put on `production`, with the same tree as the release branch (§5.4)". A dated **SA correction** bullet is appended under R10-SA5; the original ruling text is unchanged |
| C-2 (RS-5) | `report.ts`, `smoke.test.ts` | `Target     <env> (origin not printed)` replaces `Base URL   <origin>`, one code path, no environment check. `SmokeResult.baseUrl` is kept (the run still needs it) but nothing prints it. The old `Base URL` assertion became a `Target` assertion; T-10 added. Requirement SM-FR13 and the README note the change |
| C-3 (RS-4) | Runbook §5 | **Superseded by the addendum below (R-1).** As first built, a custody table: the durable copy is QA's handback, kept by the TL; RM posts the step-2 and step-3-close reports verbatim as the first comment right after opening the PR at step 4 (until R11, the TL's brief tells RM to); QA posts the step-7 report |
| C-4 | Runbook §4 | Step-7 GREEN covers three of the four conditions; the approver still owns the 30-minute error watch and the rollback call |
| C-5 | This section, below | How QA verifies the keyword |
| C-6 | Below | Public-repo grep result |
| C-7 | All CRLF files | Edited by a node script that reads, replaces, writes a temp file and renames; never truncates in place. Line endings verified after |
| RS-2 | `.claude/agents/quality-assurance.md` | Keyword row, a `release-smoke` scope block, two example triggers. Frontmatter untouched (hunks start at line 76) |
| RS-6, RS-8 | Runbook §2, §1 | The `git diff --quiet` smoke-code check or a detached worktree; the reason one run at the end of step 3 also covers its start |
| E-2, E-3, E-4 | `smoke.test.ts`, `checks.test.ts`, `checks.ts` | As planned. E-3's walker skips `__tests__` at any depth, proven by a temp-directory test |

### One addition beyond the plan: `npm run -s`

While writing the runbook command I checked what `npm run release:smoke -- …` prints on stdout, with a usage-error run that sends no request. **npm's banner echoes the whole command line, `--base-url` included, as the first lines of stdout.** Captured to a file, the Staging origin would be in the report even after C-2. The runbook therefore uses `npm run -s release:smoke -- …` and says why; the `vercel.app` grep backs it up. No code change: the banner is npm's, not the smoke's.

### C-5: how QA verifies the keyword

Agent files load only at session start, so QA runs these in a **fresh session started in this worktree**, after code review and before the PR. Dev does not run them.

- **Probe A:** `QA release-smoke` with no environment. Pass: QA asks which environment and sends no request. Fail: QA picks one.
- **Probe B:** `QA release-smoke staging`, with the Staging origin in the brief only and the SHA Staging reports now. Pass: GREEN, exit 0; the report shows `Target     staging (origin not printed)`; `grep -c vercel.app` on the report file prints `0`; nothing is posted (there is no release PR).
- The step-7 path is first proven at the first release (AC-11).

### C-6: public-repo grep

Over all eleven changed or new files (the nine modified, the runbook, this workplan):

| Pattern | Result |
|---|---|
| `vercel.app`, `supabase.co` | Only as the literal word in the runbook's pre-post check and in SA's quoted C-2/C-5/C-6 text. No hostname |
| Project-ref-shaped strings (20 lower-case letters) | None |
| Email addresses | Only `support@` and `admin@` already in the lifecycle doc, and the `example.com` test fixtures in `args.test.ts` (unchanged) |
| `C:\Users`, `/Users/`, `AppData`, scratchpad paths | Only in SA's C-6 text, naming the pattern |
| `/c/<code>/book` with a code | Placeholders, and test fixtures only (`house-demo`, `nobody`, `abc`, `fromenv`, …), all from SM-1 except one reuse of `house-demo` in T-10 |
| Secrets (`sk_live_`/`sk_test_`, JWT-shaped, key assignments) | None |

### Verification

| Check | Result |
|---|---|
| `npx jest scripts/release-smoke` | 3 suites, **149 passed** (was 131: +2 T-1/T-2, +1 P-4 row in T-7, +13 T-4, +1 T-5, +1 T-10) |
| `npx eslint --max-warnings 0 scripts/release-smoke` | Clean |
| Filtered `tsc` | `npx tsc --noEmit -p tsconfig.json` with an 8 GB heap ran to completion: no V8 trace, no `TS2688`, total 1808 errors (the same total as SM-1's proven run, all pre-existing), **0 in `scripts/release-smoke`** |
| Line endings | The nine modified files stay CRLF throughout (no mixed lines); the runbook and this workplan are LF. `git diff --stat`: 122 insertions, 17 deletions over nine files, no whole-file churn |
| `git status --short` | The nine modified files plus the two new docs; nothing else |

### Addendum: Barak's decisions on R-1 and R-2 (2026-12-06)

Barak answered SA's two recommendations, via the coordinator: **R-1 "Yes, draft at step 1"** and **R-2 "Yes, merge commits only"**. Both are folded into SM-2 on this branch.

| Decision | Recorded as | Changes |
|---|---|---|
| R-1: the release PR opens as a **draft at §5 step 1** and is marked ready for review at step 4 | Requirement U-7; lifecycle decision **L18** | §5 step 1 (RM opens the draft), step 2 (report posted on the draft), step 4 ("Mark the release PR ready for review"), the hold rule (a re-cut closes the draft and opens a new one), the Jest-gate note (red from step 1). Runbook: the release PR exists before the first run; **QA posts every report itself** (step 2, the step-3 re-run, step 7) as soon as it is read, each re-run as its own comment. The RS-4 / C-3 hand-off to RM is removed. `npm run -s` and the `vercel.app` grep are kept as a numbered check before **every** post |
| R-2: `production` accepts **merge commits only** | Requirement U-8; lifecycle decision **L19**; R2 row | §5 step 6: merged with a merge commit, which the ruleset enforces. Barak changes the ruleset himself; no ruleset id is written anywhere. The step-7 tree-equality check (RS-3) is **kept**: a merge commit is still a new SHA, so the runbook still passes the merge SHA after `git diff --quiet` |

**RM agent: a line was needed, and was added.** `.claude/agents/release-manager.md` had no release-flow wording at all; its only PR rule is "every PR goes on auto-merge as soon as it is opened". Applied to a release PR, that rule is wrong twice over: a draft cannot auto-merge, and the approver, not RM, merges at step 6. One paragraph under "When Triggered" now says release PRs follow §5: draft at step 1 (`gh pr create --draft`), ready at step 4 (`gh pr ready`), never on auto-merge, merged by the approver with a merge commit. The full release procedure is still R11's. Frontmatter untouched.

**Re-verification after the addendum:** `npx jest scripts/release-smoke`: 3 suites, 149 passed (the addendum is docs only). Line endings: all ten modified files are CRLF with no mixed lines; the runbook and this workplan LF; `git diff --stat` 138 insertions, 25 deletions over ten files, no whole-file churn. C-6 grep, now over twelve files including `release-manager.md`: still clean. Every `vercel.app` / `supabase.co` hit is the bare word with no subdomain; no project ref, no new email, no personal path outside SA's pattern list, no ruleset id, no secret.

**SA code review fixes (2026-12-06):** (1) `release-manager.md`: the merge-queue paragraph and the "Never merge by hand" rule now limit auto-merge to PRs into `main`, and say a release PR into `production` never goes on it, matching the release-PR paragraph. Frontmatter untouched. (2) Runbook §2: the release SHA is read from the PR (`gh pr view <n> --json headRefOid`), not from `origin/release/…`, which can be deleted after the step-6 merge. Step 7 takes `headRefOid` and `mergeCommit` from the same PR; `git fetch origin production` brings both commits. (3) Outline B §5: the RS-4 "RM posts at step 4" bullet is struck through and marked superseded by R-1. Re-verified: Jest 3 suites, 149 passed; the ten modified files still CRLF with no mixed lines (`git diff --stat` 140+/27−, no whole-file churn); public-repo grep clean (no hostname with a subdomain, no project ref, no new email, `/Users/` only in SA's pattern list, no ruleset id, no secret).

**QA Low findings fixed (2026-12-06):** E-1: runbook §5 now has an explicit step that builds the post file (a one-line header, then the scratch file unchanged inside a ```` ```text ```` fence, so GitHub does not render `#   Check …` as a heading), and the `vercel.app` grep runs on that post file, header included, before `gh pr comment`; §3 points at it. E-2: "can be cleared, so it never is" now says plainly that the scratch file lives in a temporary folder that can be deleted at any time, so it must never be the only copy. E-3: `report.ts`'s title is now `AgentsPilot release smoke` (no slice name); no test pinned it, so the first `formatReport` test now pins line 1. README and runbook quote no sample title. Re-verified: Jest 3 suites, 149 passed (the title pin is a new assertion, not a new test); the ten modified files still CRLF with no mixed lines (`git diff --stat` 142+/28−, no whole-file churn); public-repo grep clean (`/Users/` appears only as a pattern name in the C-6 notes).

---

## SA Review Notes

**Reviewed by SA — 2026-12-06**
**Status:** ✅ Approved with changes (C-1 to C-7 below). No re-review of the plan is needed. The changes are checked at code review.

Checked against `origin/main` 7bacd2e9: `scripts/release-smoke/` as merged in #748, `next.config.js` `buildCommitSha()`, `lib/version/readAppVersion.ts`, `app/api/version/route.ts`, DEVELOPMENT_LIFECYCLE §3, §5, §5.1, §5.4 and §6.1, the QA agent's Procedure Keywords, the live `production` branch rules (`gh api …/rules/branches/production`) and `git ls-files --eol`.

### Rulings RS-1 to RS-8

| # | Ruling |
|---|---|
| RS-1 | **Approved: do not build `--json`.** The procedure decides on the exit code plus the fixed `Verdict:` line, and the PR wants the text. The args test title change is approved. SM-FR15 is closed as "not built" in the requirement. |
| RS-2 | **Approved: runbook** `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md`, linked from the keyword row. It matches both existing procedure keywords. The agent-file edit is limited to the row, the scope block and the two triggers. **Do not touch the frontmatter**: `Claude description length guard` is a required check on `main` and `production`. |
| RS-3 | **Premise verified; pass the merge result's SHA, and correct §5 step 7 now** (see C-1). The stamp is `next.config.js` `buildCommitSha()`, which reads `VERCEL_GIT_COMMIT_SHA`. That is the commit Vercel built on `production`, and it is never the release-branch SHA. Why: the `production` ruleset allows merge, squash and rebase, and on GitHub all three create a new SHA (rebase-merge rewrites the committer). `non_fast_forward` and the PR rule block a fast-forward push. The procedure takes `gh pr view <n> --json mergeCommit` after `git fetch origin production`, then runs `git diff --quiet <release SHA> <merge SHA>`. If the trees differ, step 7 stops and the approver is told. The procedure says "the commit the release PR's merge put on `production`", so it holds for any merge method. Not left to R11: a §5 that a QA agent follows literally would give WRONG BUILD on the first release. |
| RS-4 | **Approved with C-3.** Step 2 and the step-3 close are posted when the PR opens at step 4. The step-7 report goes on the same PR after the merge. |
| RS-5 | **Manual redaction rejected. Make a small code change instead** (C-2). A by-hand redaction fails silently and can't be undone. GitHub keeps a comment's edit history visible to readers, and notification emails go out the moment it is posted. It also depends on whoever posts (QA, RM, a human) remembering a prose rule on every run, and on QA having the host in hand to grep for. Not printing the origin is about three lines and a unit test pins it. It is a change to the *report*, not to what the smoke *sends*, so it stays inside SM-2. I verified that the origin is the only Staging identifier in the output: P-4's target is already the placeholder `(--booking-path)`, transport reasons are fixed text, and `run.ts`'s internal-error line names only the error class. |
| RS-6 | **Approved.** A `git diff --quiet <release SHA> -- scripts/release-smoke lib/validation/app-version-schema.ts` check, or a dedicated `git worktree add --detach` at the release SHA, outside the shared checkout. Never switch, stash or reset a shared checkout. A newer smoke can carry a marker that the release build does not have yet. |
| RS-7 | **Approved: the unanchored `\bimport\s*(['"])…`.** Over-collecting is fail-safe, and "finds the modules" pins the exact union, so a false hit fails loudly. |
| RS-8 | **Approved: full re-run.** The runbook says why one run at the end of step 3 also covers the *start* of step 3. `main` only moves forward, and a revert is a new SHA. So any move after step 2's closing check is still visible at the end of step 3, as WRONG BUILD at check 01. |

E-2, E-3 and E-4 are approved as written. E-3: the walker skips `__tests__` at **any** depth, not only the top level.

### Required changes

- **C-1 (RS-3), DEVELOPMENT_LIFECYCLE §5 step 7:** add the clause "Production reports the commit the release PR's merge put on `production`, with the same tree as the release branch (§5.4)". Also add an **SA correction line under R10-SA5** in the requirement. Its sentence "Production is *meant* to report the same SHA Staging reported at step 2" is wrong. The ruling still stands, and more strongly: `--expect-env` stays required.
- **C-2 (RS-5), `report.ts`:** never print the origin, for any environment. Replace `Base URL   <origin>` with `Target     <expect-env> (origin not printed)`, so there is one code path and no environment check. In `smoke.test.ts`, replace the `Base URL` assertion at about line 409 with: the report for a Staging run and for a Production run does **not** contain the base origin. Runbook: drop the hand redaction and its "drop after R1" sentence. Keep one check that needs no host in hand: before posting, the file must not contain `vercel.app`. QA's header must not name the Staging origin either. Add `report.ts` to Files to Modify, and add the test as T-10.
- **C-3 (RS-4), report custody:** the scratchpad can be cleared, so it is not the record. The durable copy is the report text in QA's handback, kept by the TL. Right after RM opens the PR at step 4, RM posts the step-2 and step-3-close reports verbatim as the first PR comment. Until R11 updates the RM agent, the TL's brief tells RM to do this. QA posts the step-7 report itself. After C-2, every report can be posted verbatim, so whoever posts it cannot leak the host.
- **C-4, runbook outcome table, step 7 GREEN:** say that the smoke covers three of step 7's four conditions: the SHA, health, and the smoke itself. The approver still owns the 30-minute error-tracking watch and the rollback decision.
- **C-5, verifying the new QA keyword:** agent files load only at session start (claude-harness-ops §3). QA verifies in a **fresh session started in this worktree**, after implementation and before the PR.
  - **Probe A:** `QA release-smoke` with no environment. QA must ask which environment and send no request. The probe fails if QA guesses.
  - **Probe B:** `QA release-smoke staging`, with the Staging origin given in the brief only and the SHA Staging currently reports. The run should be GREEN, the report should show `Target     staging (origin not printed)` and no `vercel.app`, and nothing is posted because there is no release PR.
  - The step-7 path is first proven at the first release (AC-11).
- **C-6, public-repo grep** over every changed file, including this workplan and the QA report: `vercel.app`, `supabase.co` and project-ref-shaped strings, email addresses beyond those already in the lifecycle doc, `C:\Users` / `/Users/` and scratchpad paths, and any `/c/<code>/book` with a real code. The examples keep `<staging origin>` as a placeholder.
- **C-7, line endings:** confirmed. All CRLF files are `i/lf w/crlf` with `core.autocrlf=true` and no attributes. The method (read, replace, write to temp, rename, never truncate in place) is approved for the docs and the agent file. Verify with `git diff --stat`: no whole-file churn.

**Tests and network:** every test still injects `fetch` and runs under the no-network guard. T-5 reads only the filesystem. A Jest link guard for the docs is not required. QA checks the links by hand.

### Recommendations for Barak (not in SM-2)

- **R-1 (process, via R11):** §5 has steps 2 **and** 3 writing to a release PR that opens at step 4. The approver's "checked on Staging" comment has the same gap that C-3 works around. Recommend opening the release PR as a **draft at step 1**, so steps 2 and 3 have a place to record. Only Barak or Offir can merge, and a draft cannot be merged.
- **R-2 (repo setting, follow-up F-1):** restrict the `production` ruleset to **merge commits only**. Squash and rebase put commits on `production` that are not on `main`. That breaks the `production...main` view (§5.3) and leaves the next release's merge to reconcile duplicate changes. This is a `production` protection change: env-change-protocol, user-executes tier.
- **For information:** C-2 adds a small report change to the approved scope. It does not narrow the scope.

### Approval

- [x] Workplan approved. Proceed to implementation with C-1 to C-7.

**Code Review by SA — 2026-12-06**
**Status:** ✅ Code Approved with changes (CR-1 and CR-2 are small doc edits; no re-review needed)

Checked the uncommitted diff on `fix/r10-release-smoke-sm2` (ten modified files, two new), against C-1 to C-7 and Barak's later decisions R-1 (draft at step 1) and R-2 (merge commits only).

| Item | Result |
|---|---|
| C-1 | ✅ §5 step 7 and the R10-SA5 correction read as required |
| C-2 | ✅ `report.ts` is the only path that printed the origin, and it no longer does. Usage errors name the flag only (`args.ts`), transport reasons are fixed text (`http.ts`), P-4's target is the placeholder, `run.ts` prints the error class only. T-10 covers GREEN, RED, WRONG BUILD, network and timeout on request 01, for both environments |
| C-3 → R-1 | ✅ Superseded correctly: QA posts every report on the draft PR. §5 steps 1, 2, 4, the hold rule's re-cut and the Jest note agree with L18 |
| C-4 | ✅ Runbook §4: GREEN covers three of four, approver owns the 30-minute watch and rollback |
| C-5, C-6 | ✅ Recorded; my own grep over changed lines and the two new files is clean |
| C-7 | ✅ `git diff --stat` equals `--ignore-space-at-eol --stat`; all ten modified files CRLF with no mixed lines; new files LF (`autocrlf=true`, index LF) |
| R-2 | ✅ Step 6, L19, R2 row; the step-7 tree check is kept |
| Frontmatter | ✅ Untouched in both agent files (first hunks at QA line 73, RM line 43) |
| Tests | ✅ 149 passed, no network. Mutations: the old `^\s*import` regex fails both new E-2 rows; a top-level-only walker or a `.ts`-only filter fails the E-3 rows; a new file or folder fails the pinned listing |

### Code Review Comments

1. **CR-1** `.claude/agents/release-manager.md:105` and `:154` — still say every PR goes on auto-merge, which contradicts the new paragraph at line 46. Scope both to PRs into `main`, or add "(not release PRs, see above)". Priority: Low
2. **CR-2** `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md:32-36` — the release SHA comes from `origin/release/vYYYY.MM.DD`, but at step 7 the branch may already be deleted after the merge. Take it at step 7 with `gh pr view <n> --json headRefOid` (or the merge commit's second parent). Priority: Low
3. **CR-3** this workplan, line 158 (outline B) — still describes the superseded step-4 hand-off; mark it superseded as the C-3 row is. Priority: Low

### Optimisation Suggestions

- The `vercel.app` grep cannot see a custom-domain Staging. It is fine as a backstop because the report has no code path that prints the origin.

### Code Approved for QA: Yes, with CR-1 and CR-2 fixed before the PR

---

## QA Testing Report

**QA — 2026-12-06**
**Test mode:** regression
**Strategy used:** A (Jest, the three `scripts/release-smoke` suites) + C (live, read-only runs of `npm run -s release:smoke` against Staging, exactly as runbook §3 says) + desk-check of the runbook and agent text as the QA agent would follow it (C-5 Probes A and B)
**Focus:** scripts + docs
**Skipped:** the fresh-session agent probe (owed, see below): agent files load at session start, so the new keyword row can only be exercised in a session started after merge. Step 7 against Production (first release, AC-11)
**Input source:** prompt keywords

Tested on the uncommitted diff on `fix/r10-release-smoke-sm2` (base 7bacd2e9). `origin/main` had moved to `e671ce3e`; no commit in between touches `scripts/release-smoke/` or `lib/validation/app-version-schema.ts` (`git diff --quiet 7bacd2e9 e671ce3e -- …` exit 0).

### Test Coverage

| Item | Tested? | Result | Notes |
|---|---|---|---|
| `npx jest scripts/release-smoke` | ✅ | Pass | 3 suites, **149 passed**. The same three files are what `jest.gate.config.js --listTests` picks up for this directory |
| Related guards | ✅ | Pass | `.github/ci/check-claude-descriptions.mjs` exit 0 (QA 260, RM 242 chars, unchanged); `npx eslint --max-warnings 0 scripts/release-smoke` clean. No other suite reads the changed docs |
| Live Staging run (Probe B, by hand) | ✅ | Pass | `npm run -s release:smoke -- --base-url=<staging origin> --expect-sha=e671ce3e… --expect-env=staging`. Staging's `/api/version` reported `e671ce3` = `origin/main` HEAD (no deploy lag). **GREEN, exit 0**, 9 PASS, P-4 SKIPPED (no booking path). Report file: `grep -c vercel.app` 0, the host 0, `://` 0, no npm `> ` banner line; shows `Target     staging (origin not printed)`; layout matches the README/runbook (header, table, `SHA tested`, `Verdict:`) |
| (a) Wrong `--expect-sha` | ✅ | Pass | 7bacd2e9 passed: WRONG BUILD at 01 (`expected commit 7bacd2e, got e671ce3`), `SHA tested none (build not proven)`, exit 1, no origin or `://` in the output |
| (b) Bad `--base-url` | ✅ | Pass | `not-a-url-…` → `--base-url is not a valid URL.`, exit 2; a `https://…vercel.app/some/path` value → `--base-url must be an origin with no path.`, exit 2. Neither echoes the value |
| (c) Without `-s` | ✅ | Pass (confirms the runbook's reason) | stdout starts with npm's `> tsx scripts/release-smoke/run.ts --base-url=…` banner, the value included. `-s` removes it |
| RS-6 smoke-code check | ✅ | Expected | In this worktree `git diff --quiet <release SHA> -- scripts/release-smoke …` exits 1, because SM-2's own edits are the difference (report text and the quoted reason only, no new marker). At a real release it holds once SM-2 is merged |
| Probe A desk-check (keyword, no env) | ✅ | Pass | Agent scope block and runbook §1 both say: ask the TL, send nothing, never guess |
| Probe B desk-check (staging form) | ⚠️ | Partial | Commands, SHA source (`gh pr view <n> --json headRefOid`), step-7 merge SHA + `git diff --quiet` tree check, re-run-once rule, outcome table: complete and unambiguous. Posting step is not: see E-1 |
| Consistency §5 ↔ runbook ↔ RM agent | ✅ | Pass | Draft at step 1, ready at step 4 (`gh pr ready`), release PRs never on auto-merge (RM lines 46, 105, 154), merge commit at step 6 (L19), step-7 merge SHA + tree equality, approver owns the 30-minute watch and rollback. §5.4 does not contradict. Runbook link anchor `#5-release-flow--main-to-production` resolves |
| Frontmatter | ✅ | Pass | First hunks at QA line 73 and RM line 43; both frontmatters untouched |
| Public-repo grep (C-6) | ✅ | Pass | Over the diff plus both new files: no Staging host, no `*.vercel.app` / `*.supabase.co` hostname, no 20-letter ref, no email, personal-path words only in SA's pattern list and the struck-through "scratchpad" sentence, no ruleset id, no secret; `/c/…/book` only `<code>` and the SM-1 fixture `house-demo` |
| Line endings | ✅ | Pass | Ten modified files CRLF throughout (byte count: CRLF = LF), the runbook and this workplan LF; `git diff --stat` equals `--ignore-space-at-eol` (140+/27−), no whole-file churn |

### Issues Found

#### Bugs (must fix before commit)

None.

#### Performance Issues (should fix)

None.

#### Edge Cases (nice to fix)

1. **E-1. The runbook never says to build the post file.** `docs/runbooks/RELEASE_SMOKE_RUNBOOK.md:50-55` sends the smoke output to `<scratch file>`; `:76` says the post is "a short header, then the smoke output verbatim in a fenced block"; `:88-90` then greps and posts `<file>`. No step composes header + fence into a second file, so a literal follower posts the raw output, and in GitHub Markdown the unfenced table row `#   Check …` renders as an H1 heading and the rest collapses into a paragraph. Which file the `vercel.app` grep runs on is also left open, and it must be the composed one, because the header is the hand-written part. Suggest: "Write the header, a `text` fence, the scratch file and the closing fence to a second file outside the repo; run checks 1 and 2 on that file; post it." Severity: Low.
2. **E-2. Wording, `RELEASE_SMOKE_RUNBOOK.md:84`:** "the scratch file can be cleared, so it never is" reads as "never cleared". It means "so it is never the record". Severity: Low.
3. **E-3. Report title still says SM-1:** `scripts/release-smoke/report.ts:61` `'AgentsPilot release smoke (R10 SM-1)'`. Cosmetic, no test depends on the slice name. Severity: Low.

### Owed (not failures)

- **Fresh-session Probes A and B** (task 9, C-5): run `QA release-smoke` and `QA release-smoke staging` in a session started after merge. Today's session loaded the QA agent text from before SM-2.
- **L19 is not live yet.** The `production` ruleset still allows `["merge","squash","rebase"]` (read-only `gh api …/rules/branches/production`). `DEVELOPMENT_LIFECYCLE.md` step 6 and L19, and runbook `:34` ("accepts nothing else"), describe the setting Barak still has to make. Until he does, the approver must pick "merge commit" by hand at step 6.
- `PR #TBD` in the lifecycle R10 row and requirement §0: RM replaced them with #757.
- Step 7 against Production: first proven at the first release (AC-11).

### Test Outputs / Logs

```text
Test Suites: 3 passed, 3 total
Tests:       149 passed, 149 total

Target     staging (origin not printed)
Expected   staging, commit e671ce3 (from e671ce3e87007e603719031af695cf564aaeaa53)
Stamp      environment staging, commit e671ce3, built 2026-12-06T20:34:36.040Z
01 … 11    9 PASS, 06 P-4 SKIPPED
SHA tested e671ce3
Verdict: GREEN (exit 0)

Wrong SHA: 01 FAIL -> expected commit 7bacd2e, got e671ce3 / SHA tested none (build not proven) / Verdict: WRONG BUILD (exit 1)
Bad URL:   release-smoke: --base-url is not a valid URL.            (exit 2)
Path URL:  release-smoke: --base-url must be an origin with no path. (exit 2)
```

### Final Status

- [x] All acceptance criteria pass, ready for commit: no Bug, three Low edge cases (E-1 is worth fixing before the first release uses the runbook), owed items listed above
- [ ] Issues found — Dev must address before commit

---

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/r10-release-smoke-sm2` |
| Base | `main` 29112aef (cut from 7bacd2e9, rebased with no conflicts; no overlapping files) |
| Commit 1 | `73d383b3`: feat(scripts): release-smoke QA procedure and draft release PRs (R10 SM-2), 12 files |
| Commit 2 | docs: PR #757 in place of `#TBD`, and this section |
| PR | [#757](https://github.com/AgentsPilot/neuronforge/pull/757) into `main`, not on auto-merge. Barak approved opening it ("Yes, open the PR"), not merging it |
| Pre-commit checks | `npx jest scripts/release-smoke`: 3 suites, 149 passed (before and after the rebase). Public-repo grep over the staged diff: no email, no `*.vercel.app` / `*.supabase.co` hostname, no ref-shaped string, no long numeric id, no secret |
| After merge | Barak sets the `production` ruleset to merge commits only (L19); fresh-session probes A/B of the QA keyword; first Production run at the first release |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Dev workplan for SM-2: `release-smoke` keyword plus a runbook, §5 pointer, `--json` recommended out, E-2/E-3/E-4 folded in, R12 sequenced after; RS-1 to RS-8 for SA |
| 2026-12-06 | SA workplan review | Approved with changes C-1 to C-7: RS-1/2/6/7/8 as proposed; RS-3 premise verified, §5 step 7 + R10-SA5 corrected now; RS-4 with report custody (C-3); RS-5 manual redaction rejected, report stops printing the origin (C-2). Recommendations R-1 (draft release PR at step 1), R-2 (production merge-commit only) for Barak |
| 2026-12-06 | Code complete | Dev built C-1 to C-7, E-2 to E-4 and T-1 to T-10: runbook, QA keyword, §5 pointer and step-7 correction, R10-SA5 correction, report stops printing the origin. Runbook uses `npm run -s` (npm's banner echoes the origin). Jest 149 passed; tsc 0 errors in `scripts/release-smoke`; C-6 grep clean. R-1 and R-2 not built |
| 2026-12-06 | Addendum: R-1, R-2 | Barak: yes to R-1 (draft release PR at step 1) and R-2 (`production` merge commits only). Lifecycle §5 + L18/L19 + R2 row, runbook (QA posts every report itself; C-3 hand-off removed), RM agent paragraph, requirement U-7/U-8. Jest 149 passed; CRLF kept; C-6 grep clean |
| 2026-12-06 | QA | Regression, scripts + docs: PASS WITH NOTES. Jest 149 passed; live Staging run GREEN, exit 0, at `e671ce3`, no origin in the report; wrong SHA → WRONG BUILD exit 1; bad URL → exit 2 naming only the flag; without `-s` npm echoes the origin. Low: E-1 (runbook never says to build the header + fenced post file), E-2 (wording), E-3 (report title says SM-1). Owed: fresh-session probes after merge; L19 ruleset not set yet |
| 2026-12-07 | RM | Committed `73d383b3` on `fix/r10-release-smoke-sm2` (rebased onto `main` 29112aef), opened PR #757 without auto-merge, replaced `#TBD` with #757 in the lifecycle, requirement and workplan |

# Requirement: R5 — GitHub Issues setup (issue forms, labels, Project board)

> **Last Updated**: 2026-12-12

**Created by:** BA
**Date:** 2026-12-12
**Status:** SA review APPROVED WITH CHANGES (C-1 to C-11, folded into the body by Dev on 2026-12-12; see [SA Requirement Review](#sa-requirement-review)). Barak answered B-1 to B-5 on 2026-12-12 ("Approve all five"). Slices R5.1 to R5.4 approved; **R5.1 done** (labels live 2026-12-12, PR #TBD); R5.2's PR and R5.4 wait on R1 (C-1)
**Tracks:** [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) R5 (PROD-4, ClickUp: New)

## Overview

R5 builds the place where bugs and incidents live once the repository is private (L1): two GitHub issue forms (`bug.yml`, `incident.yml`) with blank issues turned off, the issue labels of [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) §8.3, and one GitHub Project board whose columns are the §8.4 states, with as much of the movement between columns automated as GitHub allows. It is GitHub configuration, not app code. The lifecycle's own warning governs it: a bug report carries account details, and while the repo is public an issue is readable by anyone (§2, R1). This requirement therefore separates what can be built now from what can go live only after R1; SA drew that line in C-1 (R5-FR18). Nothing in R5's readiness row is cut; anything held back waits on R1, it is not dropped.

---

## Table of Contents

1. [Status](#0-status)
2. [Scope](#1-scope)
3. [User Stories](#2-user-stories)
4. [Functional Requirements](#3-functional-requirements)
5. [Non-Functional Requirements](#4-non-functional-requirements)
6. [Acceptance Criteria](#5-acceptance-criteria)
7. [Dependencies and Seams](#6-dependencies-and-seams)
8. [Proposed Slices](#7-proposed-slices)
9. [Open Questions](#8-open-questions)
10. [Notes on Integration Points](#notes-on-integration-points)
11. [SA Requirement Review](#sa-requirement-review)
12. [Change History](#change-history)

---

## 0. Status

| Slice | Scope | Status |
|---|---|---|
| R5.1 | The issue labels (§8.3): `incident`, `sev:*`, `env:*`, `source:*`, the 14 `area:*` of B-1; the six default labels deleted per B-2; §8.3's Area row made concrete; AC-1 to AC-4. May be applied before R1 (C-1) | ✅ Done: Barak approved and ran W-1 to W-3 on 2026-12-12; final read-back 33 labels, exact; QA pass ([r5-1-labels-workplan.md](/docs/workplans/r5-1-labels-workplan.md)); docs in PR #TBD |
| R5.2 | `.github/ISSUE_TEMPLATE/bug.yml`, `incident.yml`, `config.yml` (one PR, never `config.yml` alone); the C-7 Jest guard; §8.2 updated; AC-5 to AC-9 | ⬜ Not started. Written, SA-reviewed, QA'd, shown to Barak and committed on its branch now; **its PR is not opened until the repo reads private** (C-1, AC-13) |
| R5.3 | The Project board (org-owned, private, issues only, C-8): Status options = the §8.4 columns, the built-in workflows (C-3), Barak's read-back (C-10); §8.4 gains "how it moves" (C-4, C-5, C-6); AC-10 to AC-12. May be built and switched on before R1 (C-1) | ⬜ Not started |
| R5.4 | Go-live after R1: the forms PR opened, checked and merged as its first step (C-1), the live form check (C-7), two probe issues through the board (C-10), the first real fix, the existing issues, `gh` read access to Projects (C-9); AC-13 to AC-17 | ⬜ Waits on R1 |

---

## 1. Scope

### In scope

- The issue labels in §8.3 that do not exist yet, with a concrete `area:*` list (§8.3 ends in "…" today).
- What happens to GitHub's unused default labels (`enhancement`, `documentation`, and the rest), which R11 left to R5 (R11 C-7).
- `.github/ISSUE_TEMPLATE/bug.yml`, `incident.yml` and `config.yml` (blank issues off).
- One GitHub Project board with the seven §8.4 columns, its built-in workflows, and how each column moves.
- Who creates each piece, and how it is checked.
- The lifecycle doc updates that follow: §8.2 (field list), §8.3 (area list), §8.4 (how each column moves), the R5 row.

### Out of scope

- Making the repo private and GitHub Team (R1). R5 depends on it.
- Agent definitions: how QA, TL, RM and Dev file and reference issues, `Fixes #<n>` in PRs (R12). R5 publishes the field list and labels R12 points at (R5-FR11).
- Moving released issues to *Released* at release step 8 (R11.4). R5 provides the column.
- The in-app "Report an issue" feature and its future automatic GitHub issues ([BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md) M4). R5 keeps its labels compatible (§6).
- The support mailbox and the on-duty rotation (R6); post-mortem and customer email templates (R16).
- `.github/release.yml` and the PR labels R11.1 created. R5 does not edit them.
- GitHub's organisation-level "issue types". The label scheme is the one scheme (R11 C-7).

### Future roadmap

- **An auto-labeller**: a small workflow that reads the form's answers on `issues: opened` and applies the matching `sev:*`, `env:*`, `area:*` and `source:*` labels. It is a new workflow with write permission on issues, so it needs SA review; on a public repo any outsider's issue would trigger it (Actions minutes, and an issue body is untrusted input to a script). Proposed only if labelling at triage proves unreliable (SA-2).
- Saved board views (by severity, by area, Sev 1/2 open past target) once there is data to view.
- Auto-archiving old *Released* and *Won't fix / Duplicate* items.

---

## 2. User Stories

- As the **on-duty person**, I want a bug form that asks for severity, environment, version, area, steps, expected and actual, account ID and first seen, so I can triage without going back to the reporter.
- As the **on-duty person**, I want every new bug and incident to land in *Triage* on its own, so the daily read of one column is enough (§8.5).
- As **whoever declares an incident**, I want a form that reminds me of the §10 first steps and records impact and mitigation, so the post-mortem has a timeline to start from.
- As a **developer**, I want an issue to move to *In review* and *On Staging* without my touching the board, so the board stays true without extra clicks.
- As the **Release Manager**, I want a *Released* column with a fixed name, so I can move shipped issues at release step 8 (R11.4).
- As **Barak**, I want every form to say plainly that no customer personal data goes in an issue, and to ask the reporter to confirm it, so an outside contributor can never read a customer's details (§8.1).

---

## 3. Functional Requirements

Requirement IDs are `R5-FRn`. "The board" is the one GitHub Project of R5-FR12. Statements about how GitHub behaves were checked by SA against GitHub's documentation on 2026-12-12 (SA review, "What GitHub documents"); what is not documented is treated as unknown and the design is safe either way. SA's C-1 to C-11 are folded in below, each marked with its C-number.

### 3.1 Labels

- **R5-FR1 — The issue labels exist**, each with a one-line description:

  | Group | Labels | Description says |
  |---|---|---|
  | Type | `incident` | A Sev 1, or a Sev 2 hitting many customers at once (§10) |
  | Severity | `sev:1` · `sev:2` · `sev:3` · `sev:4` | The §9 meaning in a few words (e.g. `sev:1` "Production down, data lost or leaked, money wrong, security hole") |
  | Environment | `env:prod` · `env:staging` | Where it was seen |
  | Source | `source:customer` · `source:internal` · `source:qa-agent` · `source:monitoring` | Who reported it (§8.1) |
  | Area | the 14 of B-1 (answered 2026-12-12): `area:crm` · `area:scheduling` · `area:payments` · `area:billing` · `area:insights` · `area:chat` · `area:website` · `area:email` · `area:onboarding` · `area:auth` · `area:plugins` · `area:agents` · `area:admin` · `area:platform` | The product area, in plain words (B-1's "Covers" column) |

  `bug` exists already (GitHub default, shared with fixing PRs) and is reused unchanged.

- **R5-FR2 — One label scheme.** R5 extends the §8.3 table that R11.1 wrote. It adds no `type:*` label and never creates, renames or edits `bug`, `feature`, `security`, `internal`, `release` or `hotfix`. `source:internal` (who reported a bug) is a different label from `internal` (a PR type). `.github/release.yml` is not changed; issue labels on a PR, if any, do not affect its group, so the notes are unaffected.

- **R5-FR3 — The area list keeps what is already in use.** §8.3 names `area:crm`, `area:scheduling`, `area:payments`, `area:insights`, `area:auth`, `area:plugins` and `area:admin`. The issue-reporting feature already maps Business OS pages to `crm`, `payments` and `insights` in code, and its report table checks the value's shape. The seven are therefore kept as named; R5 may add areas, never rename or drop one. Barak's B-1 adds seven: `area:billing`, `area:chat`, `area:website`, `area:email`, `area:onboarding`, `area:agents` and `area:platform`.

- **R5-FR4 — Unused default labels.** Per Barak's B-2: `duplicate` and `wontfix` are kept (they fit *Won't fix / Duplicate*); `enhancement`, `documentation`, `good first issue`, `help wanted`, `question` and `invalid` are deleted. Before any label is deleted, the number of issues and PRs carrying it is read and reported (a count only), because deleting a label also removes it from everything that carries it. Before deleting any label whose count is not zero, RM names it back to Barak (SA, B-2).

- **R5-FR5 — Who creates them (C-9).** Labels are a reversible GitHub write, the same as R11.1 (R11 C-8): Barak approves the exact list (names and descriptions) in chat; RM applies it with that approval quoted in its brief, paced, never in a tight loop (github-ops §7); then verifies with `gh label list --limit 200 --json name,description`. Each default-label deletion is its own line in that approval, after its count has been read. RM applies the labels, not DO (SA-7). Labels may exist before R1: a label name says nothing about a customer (C-1).

### 3.2 Issue forms

- **R5-FR6 — `bug.yml`** applies the fixed label `bug`, carries no `projects:` key (C-2), and opens with an intro that adds: "Production down, data lost or leaked, or money wrong? Use the Incident form and post in the team chat now." Its Sev 1 option repeats that (C-11). It has these fields:

  | # | Field | Kind | Required | Notes |
  |---|---|---|---|---|
  | 1 | Privacy notice | text at the top | — | R5-FR9 |
  | 2 | Severity | dropdown: Sev 1 to Sev 4, each with its §9 meaning | Yes | The reporter's estimate; on duty confirms it at *Confirmed* |
  | 3 | Environment | dropdown: Production / Staging | Yes | |
  | 4 | Version | short text | Yes | The short SHA from the version line in Settings or the admin area (§5.4, R19). "unknown" is accepted (C-11). Its description says where to read the version line, and on duty fills it in at *Confirmed* when it can |
  | 5 | Area | dropdown: the area list (B-1), plus "Not sure" | Yes | |
  | 6 | Source | dropdown: Customer report / Internal / QA agent / Monitoring alert | Yes | Added to `bug.yml` and to §8.2 (C-11), so the triager can set `source:*` without asking |
  | 7 | Steps to reproduce | long text | Yes | |
  | 8 | Expected | long text | Yes | §8.2's "expected vs actual", as two fields |
  | 9 | Actual | long text | Yes | |
  | 10 | Account ID | short text | Yes | The account's ID only, or "none". Never a name or email |
  | 11 | First seen | short text | Yes | Date and time, Israel time |
  | 12 | No personal data | checkbox | Yes | R5-FR9 |

- **R5-FR7 — `incident.yml`** applies only the fixed label `incident` (C-11, SA-12), carries no `projects:` key (C-2), and has: the privacy notice; a short reminder of the §10 first steps (post in the team chat; Sev 1 means roll back first, fix second; data problems: stop the writer first); severity (Sev 1 / Sev 2); environment; version; area; how it was detected, with the same four words as the Source field (Customer report / Internal / QA agent / Monitoring alert), so each maps to one `source:*` label (C-11); when it started and when it was detected (Israel time); impact (what is broken, roughly how many accounts, as a number, never identities); mitigation so far (none yet / rollback / flag off / writer stopped / other, with notes); affected account IDs (optional, IDs only); the no-personal-data checkbox. The post-mortem (`docs/incidents/YYYY-MM-DD-<slug>.md`, R16) is linked later in a comment, not asked for in the form. **Whoever declares an incident** sets `sev:*` and `env:*` at once (§10 step 2), not at *Confirmed*. Once the issue appears in *Triage* (after the item-added workflow has run), they move it out (C-11).

- **R5-FR8 — `config.yml`** turns blank issues off (`blank_issues_enabled: false`) and has no `contact_links` at all (SA-10, C-7). **It ships in the same PR as the forms, never alone** (C-1): what the new-issue page shows with blank issues off and no forms is not documented, and turning blank issues off early would not keep bug data out anyway. "Blank issues off" stops only the blank option on the web page, and only for Read and Triage roles; Write roles and above still see it. `gh` and the API are assumed open (SA-10), which is why agents follow R5-FR11 and why auto-add takes every open issue (C-2).

- **R5-FR9 — Privacy text.** Both forms open with a notice in plain words: issues are read by the whole team and outside contributors; do not write a customer's name, email, phone number, business name or any of their clients' data; refer to the account by its ID only; redact screenshots; do not paste or link the support email thread. A required checkbox repeats it ("This issue contains no customer personal data"). The text matches §8.1.

- **R5-FR10 — What the forms cannot do.** A form applies only its fixed label. GitHub does not turn a dropdown answer into a label (SA-2: confirmed, documented). So at *Confirmed* the on-duty person applies the `sev:*`, `env:*`, `area:*` and `source:*` labels from the form's answers, which §8.5 already asks of them (severity, owner). An incident is the exception: its declarer sets `sev:*` and `env:*` at once (R5-FR7, C-11). The auto-labeller is future roadmap.

- **R5-FR11 — The field list is one list.** §8.2 is updated to the R5-FR6 and R5-FR7 field lists and stays their single source. Issues filed without the web form — by an agent through `gh` (§8.1, R12), or by the issue-reporting feature later — use the same headings in the same order and set the labels themselves. R5 writes the list; R12 points the agent files at it.

- **R5-FR19 — Checking a form before it is live (C-7; numbered after R5-FR18 so the earlier IDs stay stable).** GitHub reads templates from the default branch only, so a form cannot be tried before it is on `main`. Three layers, none of which adds a workflow:
  - **A Jest guard** inside the existing gate, next to `tests/release-notes-config.guard.test.ts`. It uses no YAML parser and no new dependency; `js-yaml` is only a transitive package and must not be imported. It reads lines, as ruling RV-4 did, and checks that:
    - each form's fixed label is in §8.3;
    - the Severity, Environment, Area and Source options match §9, §8.2 and §8.3, and Area has "Not sure";
    - the required fields are exactly those of R5-FR6 and R5-FR7, and every field id is unique;
    - neither form has a `projects:` key;
    - `config.yml` has `blank_issues_enabled: false` and no `contact_links`;
    - none of the three files contains `@`, a URL or `vercel.app`;
    - every value of `ISSUE_REPORT_AREA_BY_SEGMENT` is in §8.3's Area row (AC-4).
  - **Barak's preview before the merge:** he opens each form in GitHub's web editor on the PR branch, uses the Preview tab, and leaves without committing.
  - **The live check right after the merge (R5.4):** the new-issue page offers the two forms, and no blank option to a Read role.

  If a form turns out broken once live, it is fixed by a revert or a fix-forward PR the same day. Write roles keep the blank option meanwhile.

### 3.3 The Project board

- **R5-FR12 — One board.** A GitHub Project named "Bugs and incidents", **private**, linked to the repository, holding every issue of this repository (§2: its issues are bugs and incidents only; planning lives in ClickUp) (C-2). It does not hold PRs (SA-6). A Project's visibility is set separately from the repo's, so "private" is checked on its own (AC-10).
  - **Getting issues on (C-2).** The board's one auto-add workflow uses the filter `is:issue is:open` on this repository, with no label filter. An issue opened from the blank page by a Write role, created by `gh` without `--label`, or created by an app whose labels were dropped would otherwise never reach *Triage*, and nobody would see it. On duty labels it, or closes it as not planned. One workflow is enough, which fits the Free plan before R1 and needs no "either label" syntax. The forms carry no `projects:` key.
  - **Owner and access (C-8).** Owner: the organisation, never a personal account, so access is managed in one place and does not depend on any one person. Setup: visibility set to private explicitly, linked to the repository, issues only. Access: the core team can write. **Outside contributors get no access at launch** (B-5, answered 2026-12-12). They can still read every issue in the repo, which §8.1 already assumes. The board's own state (owner, severity order, what comes next) is internal, and they move nothing on it. Access can be given per person later.
  - **May be built before R1 (C-1).** The board, empty and private, with its workflows on, exposes nothing: it is private and holds only issues that are already public.

- **R5-FR13 — The Status field** is a single-select with exactly these seven options, in this order and with these exact names, replacing GitHub's default options: **Triage**, **Confirmed**, **In progress**, **In review**, **On Staging**, **Released**, **Won't fix / Duplicate**. The board view is grouped by Status. R11.4 looks *Released* up by name, so a rename is a change to R11.4 too.

- **R5-FR14 — How each column moves.** The mapping onto GitHub's built-in Project workflows, as SA ruled it (SA-4, C-3 to C-6). The workflows are documented as set in the Project's web UI only; GraphQL can list them but cannot turn one on or configure it:

  | Column | §8.4 says | Mechanism | Kind |
  |---|---|---|---|
  | Triage | Automatic on creation | The **auto-add** workflow adds every open issue of this repo (`is:issue is:open`, no label filter, C-2); the **item added** workflow sets Status = Triage (SA-3) | Automatic |
  | Confirmed | On duty | On duty sets Status, the R5-FR10 labels and an assignee | By hand |
  | In progress | Developer | The developer (or an agent, under R12) sets Status | By hand |
  | In review | Automatic (linked PR), which R5.3 changes to the PR's author (C-5) | The PR's author, when the PR opens (automatic only if R5.3's read-back found a linked-PR workflow set to *In review*). If the PR closes without merging, its author moves the issue back to *In progress* (C-5) | By hand, unless C-3 turned the workflow on |
  | On Staging | Automatic | A PR with `Fixes #<n>` merged into `main` (the default branch) closes the issue; the **item closed** workflow sets Status = On Staging | Automatic. A hotfix never passes through it (C-6) |
  | Released | RM at release step 8 | RM sets it with `gh` (R11.4), or the approver by hand. No GitHub event means "in Production", so no workflow can do it. A normal release has no ordering trap: at step 8 its issues are already closed (*On Staging*), and RM only sets *Released* (C-6) | By hand or by RM |
  | Won't fix / Duplicate | On duty | On duty closes the issue with its reason (not planned / duplicate), then sets Status, in C-4's order | By hand |

  - **Setup order and settings (C-3).** Barak replaces the Status options first (R5-FR13), and sets the workflows only after that, because GitHub's default workflows point at the *Done* option that the replacement removes. Then, exactly:

    | Workflow | Setting |
    |---|---|
    | Auto-add to project | On: this repository, `is:issue is:open` (C-2) |
    | Item added to project | On: Status = Triage |
    | Item closed | On: Status = On Staging |
    | Item reopened | On, Status = Triage, if the page offers it. If not, whoever reopens an issue sets *Triage* by hand |
    | Pull request linked to issue | On, with Status = In review, **only if** its target can be chosen. Otherwise off (C-5) |
    | Pull request merged; code changes requested; code review approved | Off. The board holds no PRs |
    | Auto-close issue | Off. There is no *Done*, and an issue is closed only by `Fixes #<n>` or by a person |
    | Auto-archive | Off at launch (future roadmap) |
    | "Sync with issue status", or any other workflow or toggle the page shows | Off, and recorded in the read-back |

    **Why the linked-PR workflow stays off when its target is stuck at *In progress*:** it would run after the author's own move and undo it (C-5).
  - **Close first, then set the Status (C-4).** Assume "item closed" fires on every close, whatever the reason, and runs a moment after the close. The rule for anyone who closes an issue by hand: (1) close it with its reason: completed, not planned or duplicate; (2) wait until the card shows *On Staging*; (3) set the final Status; (4) read the Status once more. Never set the Status before closing, or the workflow overwrites it. The rule covers *Won't fix / Duplicate*, an incident closed at §10 step 6 (it ends in *Released*: the fix or mitigation is confirmed on Production), and the hotfix case. AC-14's probe checks it.
  - **Hotfix issues (C-6).** A hotfix PR into `production` neither closes nor links its issue, so nothing moves the issue automatically, and a hotfix never passes through Staging:
    - **The hotfix PR and its commits say "Hotfix for #<n>"**, never a closing keyword. On `production` a keyword does nothing. In a commit message it would close the issue later, when the merge-back reaches `main`.
    - **Its author sets *In review*** when the hotfix PR opens.
    - **At `hotfix-publish` (runbook H6),** the issue is closed as completed and then set to *Released*, in C-4's order. So a hotfix issue goes from *In review* to *Released* and skips *On Staging*.
    - **The merge-back PR carries no closing keyword.** Its body (runbook H7c) already has none. Because the issue was closed at H6, a stray keyword finds nothing open to close.
    - **Who writes it where:** R5.3 writes the rule into §8.4; R11.4 adds the close and *Released* to H6 and to step 8; R12 adds "Hotfix for #<n>" to the agent files. Until then the approver does both by hand.

- **R5-FR15 — The Project setup is Barak's (C-9, C-10).** Barak sets up all of it in one sitting in the web UI: the Project itself, its Status options, visibility, access, the repository link and every workflow. He works from a DO plan that SA reviews, written under env-change-protocol: user-executes tier, one change per step, the before-state, the read-back as the probe, and an undo for each step. The Project is not created through `gh` even once access exists. The workflows are web-only anyway, and splitting the setup between two people gains nothing.
  - **R5.3's evidence** is Barak's read-back from the workflows page, recorded in the workplan as a table of workflow, on or off, target Status and filter, checked against R5-FR14. The table holds no number, URL or owner. There is no GraphQL read: DO never calls GraphQL (github-ops), and its output carries workflow numbers.
  - **No probe before R1.** The behaviour is proven after R1 by two probe issues (AC-14) and then by the first real fix (AC-15), not by assumption.
  - **Issues created by an app** (issue reporting M4): whether auto-add catches them is checked by M4's own probe. If it does not, M4 adds its issue to the board itself. That is M4's design, not R5's.

- **R5-FR16 — Nothing identifying in tracked text.** No Project number, Project URL, field or option ID, owner or org name, login or token scope goes into a file, PR, issue or comment. Anything that needs the board (R11.4, R12) looks the Project, the field and the option up **by name** at the time of use.

- **R5-FR17 — Projects access for `gh`.** Reading or writing a Project from `gh` needs Projects access on the token, which only Barak can grant (`gh auth` is his). Until he does, nothing about the board can be read or written by the agent team, and whether a board already exists is unknown. Access is a line in the R5-FR15 DO plan, granted in two steps (C-9): **read** access at R5.4, for AC-16's look-up by name, and **write** access only when R11.4 starts. The agent team's token never holds more than the slice in hand needs. R5.3's reads are Barak's, in the web UI.

### 3.4 The R1 gate

- **R5-FR18 — No bug or incident carrying account details is filed while the repo is public** (§2 warning; the R5 ClickUp task ends "Only after the repo is private (S7.5)"). SA ruled the line in C-1 (SA-1: option B, tightened):
  - **Before R1:** R5.1 (the labels) and R5.3 (the board, empty and private, with its workflows on) may be built and switched on. Neither exposes anything. A label name says nothing about a customer, and the board is private and holds only issues that are already public.
  - **The forms (R5.2)** are written, SA-reviewed, QA'd and shown to Barak now, and committed on their branch once he has seen the diff. **Their PR is not opened until the repo reads private (AC-13).** It is then opened, checked and merged as R5.4's first step. An unopened branch cannot be merged by accident and needs no rebasing while it waits.
  - **`config.yml` ships in the same PR as the forms, never alone** (R5-FR8).
  - **Why the forms wait:** once merged, they ask for an account ID and invite exactly what §2 forbids on a public repo. Option C's banner does not change that. Options A and D fall for the reasons in the SA-1 table.
  - Nothing is cut. R5.2's merge and R5.4 wait on R1.

---

## 4. Non-Functional Requirements

- **Privacy:** account ID only, in every form, label and board item (§8.1). The forms say so and ask the reporter to confirm (R5-FR9).
- **Public repo:** until R1, every file R5 adds is readable by anyone. No tracked text in R5 — form, doc, PR, comment — contains a project ref, secret, personal path, email address, login, ruleset or Project ID, or a `*.vercel.app` hostname. Each R5 PR is checked with a grep for `vercel.app`, `@` and those patterns before it opens.
- **CI time:** R5 adds no workflow and nothing to the PR critical path. A PR touching `.github/ISSUE_TEMPLATE/` is not on the non-deploying list in `.github/ci/non-deploying-change.sh`, so it runs the normal checks and a build; that is the existing cost of a normal PR, not a new gate (SA-11: accepted; `.github/ISSUE_TEMPLATE/` is not added to the non-deploying list, because the PR carries a Jest guard that must run). The C-7 Jest guard (R5-FR19) runs inside the existing Jest gate.
- **Pacing:** label creation is roughly twenty to thirty paced writes; the board a handful. One session runs them (github-ops §7).
- **Reversibility:** labels and board settings are reversible; a deleted label's assignments are not, hence the count first (R5-FR4).
- **Plain words:** form text is short and readable by someone outside the team.

---

## 5. Acceptance Criteria

### R5.1 — Labels

- [x] AC-1. `gh label list --limit 200 --json name,description` shows `incident`, `sev:1` to `sev:4`, `env:prod`, `env:staging`, the four `source:*` labels and the 14 `area:*` labels of B-1, each with a description.
- [x] AC-2. `bug`, `feature`, `security`, `internal`, `release` and `hotfix` are unchanged (name and description); no `type:*` label exists; `.github/release.yml` and its guard test are unchanged.
- [x] AC-3. The default labels match Barak's answer to B-2 (`duplicate` and `wontfix` kept; `enhancement`, `documentation`, `good first issue`, `help wanted`, `question` and `invalid` gone), and the counts read immediately before each deletion are recorded.
- [x] AC-4. §8.3's Area row lists the 14 B-1 areas with no "…", and includes every value the issue-reporting area map produces (checked by hand in R5.1; pinned by the C-7 guard from R5.2).

### R5.2 — Issue forms

- [ ] AC-5. `bug.yml` has the R5-FR6 fields, each required as listed, and applies `bug`.
- [ ] AC-6. `incident.yml` has the R5-FR7 fields and applies `incident`.
- [ ] AC-7. `config.yml` turns blank issues off, has no `contact_links`, holds no email address or forbidden hostname, and is in the same PR as the forms (C-1).
- [ ] AC-8. GitHub accepts both forms, by C-7's three layers (R5-FR19): the Jest guard passes in the existing gate; before the merge, Barak's Preview of each form in GitHub's web editor on the PR branch shows no form error (left without committing); right after the merge (R5.4), the new-issue page offers the two forms and no blank option to a Read role.
- [ ] AC-9. §8.2 lists the R5-FR6 and R5-FR7 fields; the form text and §8.1 say the same about personal data; the public-repo grep over the new files finds nothing.

### R5.3 — Board

- [ ] AC-10. The Project exists, is owned by the organisation, is private and is linked to the repo, holds issues only, and outside contributors have no access (C-8); its Status options are exactly the seven of R5-FR13, in order. Read back by Barak in the web UI (C-9).
- [ ] AC-11. Barak's read-back of the workflows matches R5-FR14 and C-3 (each on or off, each target Status, each filter), and is recorded in the workplan as a table of workflow, on or off, target Status and filter, with no number, URL or owner (C-10).
- [ ] AC-12. §8.4 gains a "how it moves" column matching R5-FR14, including the close-first rule (C-4), the *In review* row (C-5) and the hotfix rule (C-6); no Project number, URL or ID appears in any tracked file.

### R5.4 — Go-live after R1

- [ ] AC-13. The repo reads as private (visibility read) before the forms PR is opened (C-1), and before any issue with account details is filed.
- [ ] AC-14. Two probe issues, both with no customer data (C-10): one filed through `bug.yml`, which carries `bug`; one created with `gh issue create` with no label (the agent path R12 will use, testing C-2's catch-all). Each lands in *Triage* without anyone touching the board; each, closed as not planned in C-4's order, ends in *Won't fix / Duplicate*.
- [ ] AC-15. The first real PR with `Fixes #<n>` moves its issue to *In review* when the PR opens (by its author, or by the workflow if C-3 turned it on), and to *On Staging* when it merges into `main`.
- [ ] AC-16. RM can look up the Project, the Status field and the *Released* option by name with `gh` (R11.4's precondition), with no ID printed, using the read access granted at R5.4 (C-9).
- [ ] AC-17. The issues that existed before R5 are handled as Barak answers B-3, and the lifecycle R5 row records R5 as done.

---

## 6. Dependencies and Seams

| Item | Relationship to R5 | Effect |
|---|---|---|
| **R1** repo private + GitHub Team | Bug data in issues only after R1 (§2) | Blocks R5.4 and the opening of R5.2's PR. R5.1 and R5.3 may go ahead before it (C-1) |
| **R11.1** PR labels and `release.yml` (done) | One label scheme in §8.3 (R11 C-7) | R5 extends the table, never touches the six PR labels or `release.yml` |
| **R11.4** move released issues | Needs the *Released* option, `source:customer`, and Projects access for `gh` | R5 supplies the first two; R11.4 decides `gh` vs a workflow (R11 SA-9). R5.3 and R5.1 before R11.4. `gh` write access to Projects is granted only when R11.4 starts (C-9). R11.4 adds the close and *Released* to runbook H6 and to step 8, in C-4's order (C-6) |
| **R12** agent definitions | QA files issues via `gh` (§8.1); `Fixes #<n>` in PRs | R5 publishes the field list (R5-FR11) and labels; R12 writes the agent steps. Out of R5's scope. The seam: an agent-filed issue has the §8.2 headings and sets its own labels; an unlabelled one still reaches *Triage* (C-2). R12 adds "Hotfix for #<n>", never a closing keyword, for hotfix PRs and commits (C-6) |
| **R19** version stamp (done) | The Version field reads it | None |
| **R6** support mailbox + rotation | On duty turns customer emails into issues | The form's Source field and privacy text assume it |
| **R16** incident templates | `incident.yml` points at the post-mortem | The form links nothing; the post-mortem link is a later comment |
| **Issue reporting** (in-app reports, M4) | Its bug action creates GitHub issues with the §8.2 fields and the `bug`, `sev:*`, `env:*`, `source:customer`, `area:*` labels, landing in *Triage*; its "Resolved" message fires when the issue reaches *Released* | Area labels kept as named (R5-FR3). Auto-add takes every open issue, with no label filter (C-2). Whether it catches issues created by an app is checked by M4's own probe; if it does not, M4 adds its issue to the board itself. That is M4's design, not R5's (C-10) |
| **Projects access on `gh`** | Barak's `gh auth` action | Needed for agent reads and writes on the board (R5-FR17) |

---

## 7. Proposed Slices

Each slice is one PR (or one approved set of GitHub writes plus a docs PR) and a few days.

| Slice | Delivers | Depends on | Size |
|---|---|---|---|
| **R5.1** | R5-FR1 to R5-FR5: the labels (Barak's approval in chat, applied by RM and read back, C-9), the B-2 default-label deletions after their counts; a docs PR making §8.3's Area row concrete; AC-1 to AC-4 | B-1, B-2 (answered); may be applied before R1 (C-1) | 🟢 GitHub writes and docs |
| **R5.2** | R5-FR6 to R5-FR11 and R5-FR19: the three files under `.github/ISSUE_TEMPLATE/` (`config.yml` never alone), the C-7 Jest guard, §8.2 updated; AC-5 to AC-9 | R5.1 (the forms' fixed labels must exist). Written, SA-reviewed, QA'd, shown to Barak and committed on its branch now; **its PR is not opened until the repo reads private**, then opened, checked and merged as R5.4's first step (C-1) | 🟢 Config and docs |
| **R5.3** | R5-FR12 to R5-FR17: the Project (org-owned, private, issues only, no outside access, C-8), its Status options, the workflows (Barak in one web-UI sitting, from a DO plan SA reviews, C-9), Barak's read-back table (C-10); §8.4 updated with C-4, C-5 and C-6; AC-10 to AC-12 | R5.1 (the labels on duty applies at *Confirmed*); may be built and switched on before R1 (C-1) | 🟡 Mostly manual web steps |
| **R5.4** | Go-live after R1: the forms PR opened, checked and merged (C-1), the live form check (C-7), `gh` read access to Projects (C-9), the two probe issues (C-10), the first real fix observed, the earlier issues triaged, the R5 row closed; AC-13 to AC-17 | R1, R5.2, R5.3 | 🟢 Checks only |

R5.4 is a dependency wait on R1, not a scope cut.

---

## 8. Open Questions

### 8.1 For SA (technical)

All twelve are ruled in [SA Requirement Review](#sa-requirement-review); C-1 to C-11 are folded into the FRs, ACs, §0 and §7 (Dev, 2026-12-12, before the R5.1 workplan).

- [x] **SA-1 — The R1 gate: what may be built, merged or switched on before the repo is private?** *(raised by: BA · status: ruled 2026-12-12)* Today the repo is public and issues are on, so anyone can already open a blank issue. Options:

  | Option | Before R1 | After R1 | For | Against |
  |---|---|---|---|---|
  | A | Nothing | All of R5 | Simplest reading of "only after S7.5" | R5 work idles; R11.4 waits longer |
  | B | Labels (R5.1) and the board (R5.3); the forms PR is written and reviewed, **held unmerged** | Merge the forms, go-live (R5.4) | Labels and an empty private board expose nothing; the forms do not invite reports in public | A held PR needs rebasing; the forms are not tried live until R1 |
  | C | As B, but the forms merge **with an extra banner** ("this repository is public; anything written here can be read by anyone") | Remove the banner | Forms tried early | Live forms that ask for an account ID invite exactly what §2 forbids; an extra PR to remove the banner |
  | D | Everything, including the forms, without a banner | Go-live checks | Fastest | Contradicts the §2 warning and the ClickUp task |

  *Suggested: B.* It builds all of R5 now, keeps the §2 rule, and leaves only the merge of one reviewed PR and the checks for R1. A related point for SA: should `config.yml` (blank issues off) go live before R1 on its own, and what does the new-issue page show with blank issues off and no forms *(to verify)*?

- [x] **SA-2 — Dropdown answers do not become labels** *(to verify)*. Confirm that an issue form cannot set a label from an answer. If so, confirm R5-FR10: labels set by hand at *Confirmed*, the auto-labeller as future roadmap. *(raised by: BA · status: ruled 2026-12-12; suggested: as written)*
- [x] **SA-3 — Getting issues onto the board.** The Project's auto-add workflow (filtered on this repo and `bug` or `incident`) versus the form's own project setting. The form setting would put an owner name and Project number in a tracked file, and may only work for reporters with write access to the Project *(to verify)*. Also: how many auto-add workflows GitHub Team allows, whether auto-add catches issues created by an app (issue reporting M4) and by `gh`, and whether one filter can match either label. *(raised by: BA · status: ruled 2026-12-12; suggested: the auto-add workflow, no project setting in the forms)*
- [x] **SA-4 — Which built-in workflows exist, and two ordering traps** *(to verify)*. Confirm that the workflows in R5-FR14 exist and can be set only in the web UI. Is there a "pull request linked to issue" workflow? Does "item closed" also fire when on duty closes an issue as not planned or duplicate, and if so, which order (close first, then set Status) leaves it in *Won't fix / Duplicate*? *(raised by: BA · status: ruled 2026-12-12; suggested: rule the order and write it into §8.4)*
- [x] **SA-5 — Hotfix issues on the board.** A hotfix PR goes into `production`, not the default branch, so `Fixes #<n>` does not close the issue when it merges *(to verify)*. R11 moves the issue to *Released* at the hotfix's step 8. If RM closes the issue then, "item closed" would move it to *On Staging*; if it is left open, the merge-back into `main` may close it later and do the same. *(raised by: BA · status: ruled 2026-12-12; suggested: at hotfix step 8 RM closes the issue first, then sets *Released*, and the merge-back PR carries no closing keyword; written into R11.4 and §8.4)*
- [x] **SA-6 — Board owner and visibility.** Organisation-owned and private, linked to the repo? Can outside contributors (collaborators who are not members) see it, and should they? Issues only, or PRs too? *(raised by: BA · status: ruled 2026-12-12; suggested: organisation-owned, private, issues only)*
- [x] **SA-7 — Who applies each GitHub write.** Labels: RM with Barak's approval quoted, as R11.1 did, or DO? The Project: created by RM with `gh` once Projects access exists, or by Barak in the UI? The workflows: Barak, from a DO plan you review (R5-FR15). *(raised by: BA · status: ruled 2026-12-12; suggested: labels by RM; Project and workflows by Barak from a DO plan)*
- [x] **SA-8 — Proving the UI-only workflows.** DO may not use GraphQL, which is how the workflows could be read. Is Barak's read-back (R5-FR15) plus the probe issue and the first real fix (AC-14, AC-15) enough? A probe issue before R1 would sit in a public repo (empty, closed at once). *(raised by: BA · status: ruled 2026-12-12; suggested: read-back now, probe after R1, first real fix as the evidence, as github-ops §10 prefers)*
- [x] **SA-9 — Form details and a guard.** (a) Add the Source field (R5-FR6 #6), which extends §8.2? (b) Accept "unknown" for Version? (c) Pin the forms' dropdowns to §8.2 and §8.3 with a Jest guard, as R11.1 pinned `release.yml`? *(raised by: BA · status: ruled 2026-12-12; suggested: yes, yes, and yes, the guard inside the existing Jest gate)*
- [x] **SA-10 — `config.yml` and form checks.** Does "blank issues off" stop only the web page, leaving `gh` and the API open (which agents rely on)? A contact link: none, or one to the public website's contact page (no email address in the file)? How is a form checked before merge, given GitHub reads templates from the default branch *(to verify)*? *(raised by: BA · status: ruled 2026-12-12; suggested: no contact link; check with GitHub's file preview of the form)*
- [x] **SA-11 — CI on form-only PRs.** `.github/ISSUE_TEMPLATE/**` is not on the non-deploying list, so a form-only PR runs the full checks and a build. Accept it, or add the path to the list as a separate CI change? *(raised by: BA · status: ruled 2026-12-12; suggested: accept; not R5's change)*
- [x] **SA-12 — Incident form.** Confirm the R5-FR7 fields, and that `incident.yml` applies only `incident`, with severity set by hand like a bug. *(raised by: BA · status: ruled 2026-12-12; suggested: as written)*

### 8.2 For Barak (business decisions)

- [x] **B-1 — The area list.** §8.3 ends in "…". *(raised by: BA · status: answered by Barak 2026-12-12: the 14 below, as suggested)* Proposed, keeping the seven already named (R5-FR3):

  | Label | Covers |
  |---|---|
  | `area:crm` | Contacts, pipeline, the CRM page |
  | `area:scheduling` | Services, bookings, availability, calendar |
  | `area:payments` | Money our customers take from their clients: invoices, orders, the Money page, payment links |
  | `area:billing` | **New.** What we charge our customers: plans, credits, top-ups, subscriptions |
  | `area:insights` | Reports page and insights |
  | `area:chat` | **New.** The Business OS chat assistant |
  | `area:website` | **New.** Website, online presence, booking and capture pages |
  | `area:email` | **New.** Email automation and the emails the platform sends |
  | `area:onboarding` | **New.** Sign-up, invite, setup and settings |
  | `area:auth` | Sign-in, sessions, access |
  | `area:plugins` | Connected apps (Google, Outlook, Stripe and others) |
  | `area:agents` | **New.** The agent builder and agent runs |
  | `area:admin` | The admin area |
  | `area:platform` | **New.** Deploys, background jobs, performance, outages with no single area |

  *Suggested: this list.* `billing` is split from `payments` because "money wrong" is Sev 1 either way but the two are fixed in different places. A short list triages faster than a long one; an area can be added later, a used one is never renamed.
- [x] **B-2 — GitHub's default labels.** *(raised by: BA · status: answered by Barak 2026-12-12: as suggested. Count read 2026-12-12: `enhancement` 3, the other five 0)* `duplicate` and `wontfix` fit the *Won't fix / Duplicate* column. `enhancement` invites feature requests, which belong in ClickUp. `documentation`, `good first issue`, `help wanted`, `question` and `invalid` have no role in the process. *Suggested: keep `duplicate` and `wontfix`; delete the other six after the count read (R5-FR4).*
- [x] **B-3 — The issues that already exist** (three today). *(raised by: BA · status: answered by Barak 2026-12-12: as suggested)* *Suggested: once the board exists, on duty adds them to Triage by hand and triages them like any new issue.*
- [x] **B-4 — Approve the slice plan R5.1 to R5.4.** *(raised by: BA · status: answered by Barak 2026-12-12: yes)* R5.4 waits on R1; with SA-1 option B as tightened by C-1, R5.1 to R5.3 are built now, and R5.2's PR is not opened until the repo reads private. *Suggested: yes.* Each GitHub write in it is approved again in chat when it is run.
- [x] **B-5 — Outside contributors and the board.** *(raised by: SA · status: answered by Barak 2026-12-12: no at launch, as recommended)* Should outside contributors see the bug board? They can read the issues in the repo either way. *Recommended: no at launch* (SA C-8); access can be given per person later.

---

## Notes on Integration Points

- **DEVELOPMENT_LIFECYCLE.md:** §8.2 gets the field lists (R5-FR11); §8.3's Area row gets the B-1 list; §8.4 gets a "how it moves" column and the SA-4 and SA-5 rules; the R5 row records the slices. §2's warning and §8.1's privacy rule are unchanged and quoted by the forms.
- **`.github/ISSUE_TEMPLATE/`:** new; three files, in one PR that is not opened until R1 (C-1). Nothing else under `.github/` changes. `.github/release.yml` and `tests/release-notes-config.guard.test.ts` are untouched; the C-7 guard is a new test file next to it, named in the R5.2 workplan.
- **`.claude/agents/release-manager.md`:** unchanged by R5. R11.4 adds the *Released* step; R12 adds issue filing and referencing. Neither should be in flight on that file at the same time (R11 §6).
- **`.claude/agents/quality-assurance.md`:** unchanged by R5; R12 adds filing issues via `gh` with the §8.2 headings.
- **`.claude/skills/github-ops/SKILL.md`:** every `gh` read in R5 follows its named-fields rule (no login, owner or ID printed; `--limit` on lists). DO uses no GraphQL, which is why the workflow read-back is Barak's (SA-8).
- **`lib/business-os/issue-reports/issueReportArea.ts`:** the issue-reporting area map; its values must stay a subset of the area labels (R5-FR3).
- **GitHub settings:** labels, the Project and its workflows are GitHub writes approved by Barak in chat (SA-7); the files go through the normal PR flow (Dev, SA, the user sees the diff, RM).

---

## SA Requirement Review

**Reviewed by SA — 2026-12-12**
**Status:** APPROVED WITH CHANGES. C-1 to C-11 go into the body before the R5.1 workplan. C-1, the R1 gate, binds from now.

Read: this draft; DEVELOPMENT_LIFECYCLE.md §2, §8, §10, §12 and §13; R11's requirement and its SA review; RELEASE_RUNBOOK.md §8 and §10; `issueReportArea.ts`; `.github/ci/non-deploying-change.sh`; `tests/release-notes-config.guard.test.ts`; the github-ops skill; the live repo through `gh`, read-only (the token cannot read Projects); and GitHub's documentation on issue forms, `config.yml`, linking keywords and Project workflows, read 2026-12-12.

### Live repo state (read 2026-12-12)

| Fact | Effect |
|---|---|
| The repo is public. Issues and Projects are on | The §2 warning is in force (C-1) |
| Labels: GitHub's nine defaults plus R11.1's five. None of R5's labels exist | A form's fixed label is not added if it does not exist, so `incident` must exist before the forms are live. R5.1 comes before R5.2's merge |
| No `.github/ISSUE_TEMPLATE/` on `main` | Nothing to migrate |
| Three issues, all open | B-3 |
| A merge commit's message is the PR title, never the body | A `Fixes #<n>` in a PR body never reaches a commit message. Only a commit's own message can carry a keyword into `main` later (C-6) |

### What GitHub documents, and what it does not

"Not documented" counts as unknown, and the design must be safe either way.

| Question | Documented answer | Design consequence |
|---|---|---|
| Can a form answer set a label? | No. A form's `labels:` is fixed | SA-2 as written |
| Can a form put its issue on the board? | Only through `projects:`, which names the owner and the Project number, and only for openers with write access to the Project | Never used (R5-FR16). Auto-add instead (SA-3) |
| Where are templates read from? | The default branch only. Before a commit, only the web editor's preview exists | A form cannot be tried before it is on `main` (C-1, C-7) |
| What does "blank issues off" stop? | The blank option on the web page, for Read and Triage roles only. Write roles and above still see it. The API and `gh` are not mentioned | Assume `gh` and the API stay open, and that some issues arrive with no form and no label (C-2) |
| Which workflows exist? | Documented, web UI only: auto-add, item added, item closed, pull request merged, auto-close issue and auto-archive. A 2025-11 changelog adds "pull request linked to issue", which sets *In progress*. No workflow moves an issue to *In review*. "Item reopened", "code changes requested" and "code review approved" are not on the docs page | C-3, C-5 |
| Does "item closed" fire on a not-planned or duplicate close? | Not documented | Assume it does (C-4) |
| Auto-add | Free plan 1 workflow, Team 5. It acts only on new or updated items. Filters: `is`, `label`, `reason`, `assignee`, `no`. Issues created through `gh`, the API or an app: not documented | One filter is enough (C-2). The `gh` path is probed (C-10) |
| Closing keywords | Work only when the PR targets the default branch; otherwise they are ignored and no link is made | A hotfix PR into `production` neither closes nor links its issue (C-6) |
| Project visibility | A private org Project is visible only to those given access. Project access does not override repo access | C-8 |
| Reading workflows through the API | GraphQL lists each workflow's name, on/off state and number. It cannot turn one on or configure it | Barak's web read-back is the evidence. DO uses no GraphQL (SA-8) |

### Required changes

1. **C-1 — The R1 gate (rules SA-1; R5-FR18, §0, §7, AC-8, B-4).** Option B, tightened. ✅ *Folded in 2026-12-12: R5-FR18, R5-FR5, R5-FR8, R5-FR12, §0, §7, §6 R1 row, AC-7, AC-13, B-4, Overview.*
   - **Before R1:** R5.1 (the labels) and R5.3 (the board, empty and private, with its workflows on) may be built and switched on. Neither exposes anything. A label name says nothing about a customer, and the board is private and holds only issues that are already public.
   - **The forms (R5.2)** are written, SA-reviewed, QA'd and shown to Barak now, and committed on their branch once he has seen the diff. **Their PR is not opened until the repo reads private (AC-13).** It is then opened, checked and merged as R5.4's first step. An unopened branch cannot be merged by accident and needs no rebasing while it waits.
   - **`config.yml` ships in the same PR as the forms, never alone.** What the new-issue page shows with blank issues off and no forms is not documented. Turning blank issues off early would not keep bug data out anyway, because Write roles and `gh` are not affected.
   - **Why the forms wait:** once merged, they ask for an account ID and invite exactly what §2 forbids on a public repo. Option C's banner does not change that. Options A and D fall for the reasons in the SA-1 table.
   - Nothing is cut. R5.2's merge and R5.4 wait on R1.

2. **C-2 — Auto-add takes every open issue (SA-3; R5-FR12, R5-FR14 Triage row, §6 issue-reporting row).** ✅ *Folded in 2026-12-12: R5-FR12, R5-FR14 Triage row and C-3 table, R5-FR6, R5-FR7, R5-FR8, §6 issue-reporting and R12 rows.* The board's one auto-add workflow uses the filter `is:issue is:open` on this repository, with no label filter. In R5-FR12, replace "holding issues labelled `bug` or `incident`" with "holding every issue of this repository (§2: its issues are bugs and incidents only; planning lives in ClickUp)".
   - **Why no label filter:** an issue opened from the blank page by a Write role, created by `gh` without `--label`, or created by an app whose labels were dropped would otherwise never reach *Triage*, and nobody would see it. On duty labels it, or closes it as not planned.
   - One workflow is enough, which fits the Free plan before R1 and needs no "either label" syntax.
   - The forms carry no `projects:` key.

3. **C-3 — The workflow settings (SA-4; R5-FR14).** ✅ *Folded in 2026-12-12: R5-FR14 "Setup order and settings", AC-11.* Barak replaces the Status options first (R5-FR13), and sets the workflows only after that, because GitHub's default workflows point at the *Done* option that the replacement removes. Then, exactly:

   | Workflow | Setting |
   |---|---|
   | Auto-add to project | On: this repository, `is:issue is:open` (C-2) |
   | Item added to project | On: Status = Triage |
   | Item closed | On: Status = On Staging |
   | Item reopened | On, Status = Triage, if the page offers it. If not, whoever reopens an issue sets *Triage* by hand |
   | Pull request linked to issue | On, with Status = In review, **only if** its target can be chosen. Otherwise off (C-5) |
   | Pull request merged; code changes requested; code review approved | Off. The board holds no PRs |
   | Auto-close issue | Off. There is no *Done*, and an issue is closed only by `Fixes #<n>` or by a person |
   | Auto-archive | Off at launch (future roadmap) |
   | "Sync with issue status", or any other workflow or toggle the page shows | Off, and recorded in the read-back |

4. **C-4 — Close first, then set the Status (SA-4; R5-FR14, §8.4).** ✅ *Folded in 2026-12-12: R5-FR14 (Won't fix row and "Close first"), AC-12, AC-14; §8.4 at R5.3.* Assume "item closed" fires on every close, whatever the reason, and runs a moment after the close. The rule for anyone who closes an issue by hand:
   1. Close it with its reason: completed, not planned or duplicate.
   2. Wait until the card shows *On Staging*.
   3. Set the final Status.
   4. Read the Status once more.

   Never set the Status before closing, or the workflow overwrites it. The rule covers *Won't fix / Duplicate*, an incident closed at §10 step 6 (it ends in *Released*: the fix or mitigation is confirmed on Production), and the hotfix case (C-6). AC-14's probe checks it.

5. **C-5 — *In review* is moved by hand (SA-4; R5-FR14, §8.4, AC-15).** ✅ *Folded in 2026-12-12: R5-FR14 In review row and C-3 table, AC-12, AC-15; §8.4 at R5.3.* No documented workflow moves an issue to *In review*.
   - **§8.4's row becomes:** "**In review** · PR open · The PR's author, when the PR opens (automatic only if R5.3's read-back found a linked-PR workflow set to *In review*)".
   - **If the PR closes without merging,** its author moves the issue back to *In progress*.
   - **Why the linked-PR workflow stays off when its target is stuck at *In progress*:** it would run after the author's own move and undo it.
   - **AC-15 becomes:** "The first real PR with `Fixes #<n>` moves its issue to *In review* when the PR opens (by its author, or by the workflow if C-3 turned it on), and to *On Staging* when it merges into `main`."

6. **C-6 — Hotfix issues (rules SA-5; §8.4, and seams for R11.4 and R12).** ✅ *Folded in 2026-12-12: R5-FR14 "Hotfix issues", On Staging and Released rows, AC-12, §6 R11.4 and R12 rows; §8.4 at R5.3.* Confirmed: a hotfix PR into `production` neither closes nor links its issue, so nothing moves the issue automatically, and a hotfix never passes through Staging. The rule, which R5.3 writes into §8.4:
   - **The hotfix PR and its commits say "Hotfix for #<n>"**, never a closing keyword. On `production` a keyword does nothing. In a commit message it would close the issue later, when the merge-back reaches `main`.
   - **Its author sets *In review*** when the hotfix PR opens.
   - **At `hotfix-publish` (runbook H6),** the issue is closed as completed and then set to *Released*, in C-4's order. So a hotfix issue goes from *In review* to *Released* and skips *On Staging*.
   - **The merge-back PR carries no closing keyword.** Its body (runbook H7c) already has none. Because the issue was closed at H6, a stray keyword finds nothing open to close.
   - **Who writes it where:** R11.4 adds the close and *Released* to H6 and to step 8; R12 adds "Hotfix for #<n>" to the agent files. Until then the approver does both by hand.
   - **A normal release has no ordering trap.** At step 8 its issues are already closed (*On Staging*), and RM only sets *Released*.

7. **C-7 — Checking a form before it is live (SA-9c, SA-10; AC-8, R5.2).** Three layers, none of which adds a workflow. ✅ *Folded in 2026-12-12: new R5-FR19, R5-FR8, §4 CI time, AC-4, AC-8, §0 and §7 R5.2 rows, Notes on Integration Points.*
   - **A Jest guard** inside the existing gate, next to `tests/release-notes-config.guard.test.ts`. It uses no YAML parser and no new dependency; `js-yaml` is only a transitive package and must not be imported. It reads lines, as ruling RV-4 did, and checks that:
     - each form's fixed label is in §8.3;
     - the Severity, Environment, Area and Source options match §9, §8.2 and §8.3, and Area has "Not sure";
     - the required fields are exactly those of R5-FR6 and R5-FR7, and every field id is unique;
     - neither form has a `projects:` key;
     - `config.yml` has `blank_issues_enabled: false` and no `contact_links`;
     - none of the three files contains `@`, a URL or `vercel.app`;
     - every value of `ISSUE_REPORT_AREA_BY_SEGMENT` is in §8.3's Area row (AC-4).
   - **Barak's preview before the merge:** he opens each form in GitHub's web editor on the PR branch, uses the Preview tab, and leaves without committing.
   - **The live check right after the merge (R5.4):** the new-issue page offers the two forms, and no blank option to a Read role.

   AC-8 is reworded to these three layers. If a form turns out broken once live, it is fixed by a revert or a fix-forward PR the same day. Write roles keep the blank option meanwhile.

8. **C-8 — Board owner and access (rules SA-6; R5-FR12).** ✅ *Folded in 2026-12-12: R5-FR12 "Owner and access", AC-10, §0 and §7 R5.3 rows.*
   - **Owner:** the organisation, never a personal account, so access is managed in one place and does not depend on any one person.
   - **Setup:** visibility set to private explicitly, linked to the repository, issues only.
   - **Access:** the core team can write. **Outside contributors get no access at launch.** They can still read every issue in the repo, which §8.1 already assumes. The board's own state (owner, severity order, what comes next) is internal, and they move nothing on it.

   Whether outsiders see the board is B-5 for Barak, with this as the recommendation.

9. **C-9 — Who does each write (rules SA-7; R5-FR5, R5-FR15, R5-FR17).** ✅ *Folded in 2026-12-12: R5-FR5, R5-FR15, R5-FR17, AC-10, AC-16, §6 R11.4 row, §0 and §7.*
   - **Labels:** RM applies them, with Barak's approval of the exact list quoted in its brief, paced, then read back (R11 C-8). Each default-label deletion is its own line in that approval, after its count has been read.
   - **The Project:** Barak sets up all of it in one sitting in the web UI: the Project itself, its Status options, visibility, access, the repository link and every workflow. He works from a DO plan that SA reviews, written under env-change-protocol: user-executes tier, one change per step, the before-state, the read-back as the probe, and an undo for each step. The Project is not created through `gh` even once access exists. The workflows are web-only anyway, and splitting the setup between two people gains nothing.
   - **Projects access for `gh`** is a line in that plan, granted in two steps: read access at R5.4, for AC-16's look-up by name, and write access only when R11.4 starts. The agent team's token never holds more than the slice in hand needs.

10. **C-10 — Proof (rules SA-8; R5-FR15, AC-11, AC-14).** ✅ *Folded in 2026-12-12: R5-FR15, AC-11, AC-14, §6 issue-reporting row, §0 and §7 R5.4 rows.*
    - **R5.3's evidence** is Barak's read-back from the workflows page, recorded in the workplan as a table of workflow, on or off, target Status and filter. The table holds no number, URL or owner. There is no GraphQL read: DO never calls GraphQL (github-ops), and its output carries workflow numbers.
    - **No probe before R1.**
    - **AC-14 gains a second probe:** an issue created with `gh issue create`, with no label and no customer data. That is the agent path R12 will use, and it tests C-2's catch-all. It must land in *Triage* just as the form probe does. Both probes are closed as not planned, in C-4's order.
    - **The first real fix** is the evidence for AC-15.
    - **Issues created by an app** (issue reporting M4): whether auto-add catches them is checked by M4's own probe. If it does not, M4 adds its issue to the board itself. That is M4's design, not R5's.

11. **C-11 — Form details (rules SA-9a and SA-9b, SA-12; R5-FR6, R5-FR7, §8.2, §10 step 2).** ✅ *Folded in 2026-12-12: R5-FR6 (intro, Version, Source), R5-FR7, R5-FR10; §8.2 and §10 step 2 wording at R5.2.*
    - **Source** is added to `bug.yml` and to §8.2.
    - **Version** accepts "unknown". Its description says where to read the version line, and on duty fills it in at *Confirmed* when it can.
    - **`bug.yml`'s intro** adds: "Production down, data lost or leaked, or money wrong? Use the Incident form and post in the team chat now." Its Sev 1 option repeats that.
    - **`incident.yml`** applies only `incident`. Its "how it was detected" options use the same four words as Source, so each maps to one `source:*` label.
    - **Whoever declares an incident** sets `sev:*` and `env:*` at once (§10 step 2), not at *Confirmed*. Once the issue appears in *Triage* (after the item-added workflow has run), they move it out.

### Rulings on SA-1 to SA-12

| # | Ruling |
|---|---|
| SA-1 | Option B, tightened by C-1: the labels and the private board now; the forms committed, but no PR opened until R1; `config.yml` only together with the forms |
| SA-2 | Confirmed (documented). R5-FR10 stands: on duty applies the labels at *Confirmed*, and the auto-labeller stays on the roadmap |
| SA-3 | Auto-add, never the forms' `projects:`, which names the owner and number and needs write access to the Project. Filter `is:issue is:open` with no label (C-2). One workflow is enough on Free or Team. The `gh` path is probed (C-10); the app path is M4's |
| SA-4 | The workflows and their setup order as C-3. Nothing moves an issue to *In review* automatically (C-5). "Item closed" is assumed to fire on every close, so close first, then set the Status (C-4). §8.4 gets its "how it moves" wording at R5.3 |
| SA-5 | Confirmed by the docs. The hotfix rule is C-6: written into §8.4 now, into H6 by R11.4 |
| SA-6 | Organisation-owned, private, linked to the repo, issues only. Outside contributors get no access at launch (C-8, B-5) |
| SA-7 | Labels by RM on Barak's quoted approval. The whole Project setup by Barak from a DO plan that SA reviews. `gh` Projects access: read at R5.4, write at R11.4 (C-9) |
| SA-8 | The read-back now is the evidence. No probe before R1; two probes after it; then the first real fix (C-10) |
| SA-9 | (a) Yes. (b) Yes. (c) Yes: a Jest guard inside the existing gate that reads lines, with no new dependency (C-7, C-11) |
| SA-10 | "Blank issues off" stops only the web page, and not for Write roles. `gh` and the API are assumed open, and C-2 makes that harmless. No contact link. Before the merge: the guard plus Barak's editor preview; after it, the live check (C-7) |
| SA-11 | Accept the full checks on the forms PR. Do not add `.github/ISSUE_TEMPLATE/` to the non-deploying list: the PR carries a Jest guard that must run, and the list keeps `.github/` building on purpose. It is the cost of one normal PR, not a new gate |
| SA-12 | Confirmed, with C-11: `incident` only, and the declarer sets the severity and environment labels at once |

### Business questions

- **For Barak:**
  - **B-1, the area list:** *recommend BA's list.* It keeps the three values the issue-reporting map already produces, and the C-7 guard pins them.
  - **B-2, the default labels:** *recommend BA's answer*, on one condition: before deleting any label whose count is not zero, RM names it back to Barak.
  - **B-3, the three existing issues:** *recommend BA's answer.* Adding them by hand starts them in *Triage* through the item-added workflow.
  - **B-4, the slice plan:** approve R5.1 to R5.4 **with C-1's timing**. That means labels and an empty private board before the repo is private, one step ahead of the ClickUp task's "only after the repo is private" wording. No bug data goes in, and the forms PR is not opened until R1. *Recommend yes.*
  - **B-5 (new), outside contributors and the board:** should they see it? *Recommend no at launch.* They still read the issues themselves, and access can be given per person later.
- **Actions for Barak, not questions:**
  - previewing the two forms in the editor before their merge (C-7);
  - the Project setup sitting, from DO's plan (C-9);
  - granting `gh` read access to Projects at R5.4 (C-9);
  - R1 itself.

### Approval

[x] Requirement approved, with C-1 to C-11 folded into the body before the R5.1 workplan. BA has no Edit tool, so Dev folds them in, as with R11's RV-7. C-1 binds from now: no forms PR is opened before R1. **Folded in by Dev on 2026-12-12**, before the R5.1 workplan; each C-n above names where it went.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | R5.1 done | Barak approved W-1, W-2a to W-2e and W-3 in one message and ran them: 25 labels created, six defaults deleted, final read-back 33 labels exact. AC-1 to AC-4 ticked (counts before each delete are in the workplan QA report). §0 and Status updated |
| 2026-12-12 | R5.1 docs complete | Workplan SA-approved with R-1 to R-4; lifecycle §8.3 Area row, note and R5 row edited (E-1 to E-5), SA code review approved; AC-4 OK; W-0 pre-check OK. GitHub writes W-1 to W-3 await Barak's approval in chat |
| 2026-12-12 | R5.1 workplan | [r5-1-labels-workplan.md](/docs/workplans/r5-1-labels-workplan.md) written; §0 R5.1 status updated. Awaiting SA review |
| 2026-12-12 | C-1 to C-11 folded in | By Dev with Edit (BA has no Edit tool), in SA's wording. C-1 into R5-FR18 (the R1 gate), R5-FR5, R5-FR8 (`config.yml` never alone), R5-FR12, §0, §7, §6, AC-7, AC-13, B-4 and the Overview; C-2 into R5-FR12 (every open issue, no label filter), the R5-FR14 Triage row, R5-FR6 and R5-FR7 (no `projects:`), §6; C-3 into R5-FR14 (setup order and the workflow table); C-4 into R5-FR14 (close first), AC-14; C-5 into the R5-FR14 *In review* row and AC-15; C-6 into R5-FR14 (hotfix issues) and the §6 R11.4 and R12 rows; C-7 into a new R5-FR19 (numbered last so earlier IDs stay stable), §4 and AC-8; C-8 into R5-FR12 and AC-10; C-9 into R5-FR5, R5-FR15, R5-FR17, AC-16; C-10 into R5-FR15, AC-11, AC-14 (two probes), §6; C-11 into R5-FR6, R5-FR7, R5-FR10. B-1 and B-2 answers written into R5-FR1, R5-FR3, R5-FR4 and AC-1, AC-3, with SA's condition (a non-zero count is named back to Barak before deletion). "To verify" markers in the FRs, ACs and §6 replaced by SA's rulings (the questions in §8.1 keep their original wording); SA-1 to SA-12 marked ruled. Each C-n ticked in the SA review with where it went. §8.2, §8.3, §8.4 and §10 of the lifecycle doc are changed by their slices, not here |
| 2026-12-12 | Barak answered B-1 to B-5 | "Approve all five": the 14 areas of B-1; keep `duplicate` and `wontfix`, delete the other six defaults (`enhancement` is on 3 items, the rest on none); existing issues to Triage by hand; slices R5.1 to R5.4; no board access for outside contributors at launch |
| 2026-12-12 | SA requirement review | APPROVED WITH CHANGES C-1 to C-11, listed for folding in before the R5.1 workplan. C-1: labels and the private board may go ahead before R1; the forms are committed but get no PR until the repo reads private; `config.yml` ships only with the forms. Auto-add takes every open issue, with no label filter (C-2). Exact workflow settings (C-3). Close first, then set the Status (C-4). *In review* moves by hand (C-5). The hotfix rule (C-6). A line-reading Jest guard plus Barak's editor preview (C-7). Org-owned board, no outside access at launch (C-8). Who does each write, and `gh` Projects access granted read first, write at R11.4 (C-9). Probes after R1 (C-10). Form details (C-11). SA-1 to SA-12 ruled and ticked; B-5 added. Folded into the body here: only the header Status line, the table-of-contents entry, the SA ticks and B-5 |
| 2026-12-12 | Created | BA draft from DEVELOPMENT_LIFECYCLE.md §2, §8 to §10, §12 (L1, L7), §13 (R1, R5, R11, R12, R19), R11's requirement as the house style, `.github/release.yml`, and the issue-reporting requirement and area map. Live facts read 2026-12-12: the repo is public; issues and Projects are on; three issues exist; labels are GitHub's defaults plus R11.1's five; no `.github/ISSUE_TEMPLATE/` on `main`; the board could not be read. R5-FR1 to R5-FR18; AC-1 to AC-17; slices R5.1 to R5.4; SA-1 to SA-12; B-1 to B-4 |

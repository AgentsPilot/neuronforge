# Maintenance Window Runbook

> **Last Updated**: 2026-12-13

## Overview

How to take the owners' app down for maintenance and bring it back: take the admin pass, flip the switch, probe, do the work, switch off, probe and smoke. It implements [MAINTENANCE_MODE_REQUIREMENT.md](/docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md) §6. The design is in that requirement (§3, §4 R-1 to R-6); the setup of each environment is in [the MM-1 workplan §8](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#8-environment-changes).

**Who:** only Barak or Offir flip the switch, because only they hold Vercel access (Q3). Every Vercel write in this runbook is theirs. Anyone may run the probe.

**Owner notice:** for a planned window over 15 minutes, the emails in [MAINTENANCE_NOTICE_EMAILS.md](/docs/runbooks/MAINTENANCE_NOTICE_EMAILS.md) go out 3 days before and 1 hour before. Emergencies get no notice.

---

## 1. What the switch does

| | With the switch on |
|---|---|
| **Goes down** | Owner pages (`/`, `/business-os`, `/v2`, `/admin`, onboarding, and any page not on the exempt list): a maintenance page, **503**, `Retry-After: 1800`, `Cache-Control: no-store`, `noindex`. Owner API calls made with a signed-in session: **503 JSON** `{ success: false, error }` |
| **Stays up** | Customer surfaces (booking, business sites and subdomains, `/go/`, invoices, proposals, consent, invite and payment pages). Sign-in (`/auth/*`, `/reset-password`, the marketing handoff). Crons and queue drains. Inbound webhooks (Stripe, Resend, QStash). Any API call with no session |
| **Gets in anyway** | An admin holding the bypass pass (section 3) |
| **Never happens** | Nobody is signed out. No auth cookie is set or cleared |

Two Vercel projects, each with its **own** Global Config store and its **own** `MAINTENANCE_BYPASS_SECRET`. Flipping one never touches the other.

| Environment | Vercel project | Store connected to |
|---|---|---|
| Staging | `neuronforge` | Production and Preview, so PR previews' owner pages go down with staging |
| Production | `agentspilot-prod` | Production only |

The switch is the item `maintenance` in that project's store. **Only the JSON boolean `true` turns it on.** The string `"true"`, `1`, a missing item or an unreadable store all read as off (R-1, fail open).

---

## 2. Before production: has it been deployed since 2026-12-13?

Production's store and secret were set on 2026-12-13, but a deployment only reads the env vars it was built with. **A production deployment made before that date cannot see the switch at all:** flipping it does nothing, and the probe would still pass `--expect=off`. Before the first production window, confirm all four:

| # | Check | Pass |
|---|---|---|
| P-1 | Vercel, `agentspilot-prod`, Deployments: the current Production deployment | Created after the store and secret were set on 2026-12-13 |
| P-2 | `/admin/environment` on production, signed in as an admin | `GLOBAL_CONFIG` and `MAINTENANCE_BYPASS_SECRET` both **Set** |
| P-3 | Vercel runtime logs for that deployment, after opening an owner page | No "Maintenance switch not configured" and no "unreadable" error |
| P-4 | Take the pass (section 3) on production | A 303 to `/admin`. A 503 "not configured" means the secret is not in the running deployment |

If any fails, the fix is a production deploy (the next release, or a redeploy of the same commit, which is a Vercel write: Barak). Do not switch production on until all four pass.

**SA ruling (SR-1):** production is never switched on before MM-2 has passed: this runbook, the probe and the notice emails reviewed, the staging rehearsal recorded, and the probe run once on staging with `--expect=off` and once with `--expect=on`, both PASS, recorded in the workplan §8.4.

---

## 3. The admin pass (before switching on)

The pass is a cookie that lets one admin's browser past the maintenance page for 12 hours. Take it **before** switching on: it works with the switch on or off, and having it already means you can check the fix without signing in again.

1. In the browser you will use during the window, sign in as an admin on the environment's app host.
2. Open `/api/admin/maintenance/bypass` on that host. You land on `/admin`. The browser now holds `ap_maintenance_bypass` (HttpOnly).
3. Each admin who will check the fix does this on their own browser.

Notes:

- The pass is per host. On staging, each PR preview host needs its own visit.
- It lasts 12 hours. For a longer window, open the route again.
- It only lifts the maintenance gate. Every page still runs its own sign-in and admin checks.
- Forgot to take it? Sign-in stays up during a window, so sign in, then open the route.
- To revoke every pass at once, rotate `MAINTENANCE_BYPASS_SECRET` on that project and redeploy.

---

## 4. The window

Keep a window note: who flipped, on or off, and the time of each flip (R-5: Vercel's Activity Log records that an item changed, but may not record the value).

| Step | Who | Do | Pass |
|---|---|---|---|
| 1. Baseline | Anyone | Run the probe with `--expect=off` (section 5), with the environment's real customer paths | `RESULT: PASS` |
| 2. Notice | Barak | Planned window over 15 minutes: the reminder email went out 1 hour before | Sent |
| 3. Pass | Each admin | Take the pass (section 3) | On `/admin` |
| 4. Switch on | Barak or Offir | Vercel, the project's store, Items: set `maintenance` to `true` (boolean). Note the time | Saved |
| 5. Probe on | Anyone | Wait 30 s, then run the probe with `--expect=on --wait=120` | `RESULT: PASS`. A 200 or a redirect on the owner page means the switch is not on: check the value is the boolean, not the string |
| 6. Admin check | An admin | With the pass, open `/admin` and `/business-os` | They load |
| 7. Work | | Do the work. Check the fix through the pass | |
| 8. Switch off | Barak or Offir | Set `maintenance` to `false`. Note the time | Saved |
| 9. Probe off | Anyone | Wait 30 s, then run the probe with `--expect=off --wait=120` | `RESULT: PASS` |
| 10. Smoke | QA or Barak | The R10 release smoke (section 6) | Exit 0 |
| 11. Close | Barak | Record the window note and any follow-ups | |

**Timing:** a change reaches every region within about 10 seconds. Wait 30 s, then probe; `--wait` keeps re-checking for you. A probe run the instant after a flip can race the change and proves nothing.

---

## 5. The probe

`scripts/maintenance-probe/` (manual: [README](/scripts/maintenance-probe/README.md)). GETs only, no real cookie, no secret, safe against production at any time.

```bash
npm run -s maintenance:probe -- --base-url=<origin> --expect=on --wait=120 --customer-path=<booking page> --customer-path=<go link>
```

- `<origin>`: production is `https://app.agentspilot.ai`. The staging origin comes from the team's notes; never write it into a tracked file, an issue or a PR.
- `--customer-path`: give at least one real booking page (`/c/<code>/book`) and, if the business has one, its site page (`/site/...`) for that environment. They are never printed. Without them the probe checks only its built-in customer page. The probe refuses `/go/` links (opening one records a click in the owner's analytics) and invoice, proposal and consent pages (they carry a token).
- Exit 0 is a pass, 1 is a failed check, 2 is a usage error.
- In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1`, or Git Bash rewrites `--customer-path=/...` into a Windows path and the probe refuses it (exit 2, nothing sent). PowerShell needs nothing.

| Check | Switch on | Switch off |
|---|---|---|
| MP-1 owner page, signed out | 503, `Retry-After: 1800`, `no-store`, `noindex`, HTML, no redirect, no cookie set | Not 503 |
| MP-2 owner API call with a session | 503 JSON, exactly `{ success: false, error }`, `Retry-After: 1800`, `no-store` | Not 503 |
| MP-3 API call without a session (how crons and webhooks arrive) | Not 503 | Not 503 |
| MP-4 sign-in page | 200 | 200 |
| MP-5, MP-6.n customer pages | 200 | 200 |

The probe does not test the admin pass (step 6 does, by hand) or a signed Stripe event.

---

## 6. The R10 smoke after switching off

Run the release smoke ([RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md)) against the environment, with the SHA the current deployment runs (Vercel, the deployment's commit), to prove the whole app is back:

```bash
npm run -s release:smoke -- --base-url=<origin> --expect-sha=<deployed SHA> --expect-env=<staging|production> > <scratch file> ; echo "exit $?"
```

Do not run it while the switch is on: its first page check is `/`, which is an owner page and answers 503 by design.

---

## 7. If something goes wrong

| Symptom | Do |
|---|---|
| Owner page still 200 after 2 minutes on | Check the value is the boolean `true`, in the right project's store. Production: re-check section 2 |
| Customer page or webhook is down | Switch off first, then investigate. Customer surfaces must never go down (Q2) |
| An admin cannot get past the page | Take the pass again (section 3). A 503 "not configured" from the route means the secret is missing on that deployment |
| Owner page still 503 after switching off | Check the value saved as `false`, then wait and re-probe |
| The switch itself cannot be changed | Disconnect the store from the project (this removes `GLOBAL_CONFIG`) and redeploy: the gate then reads off and owners get back in. Instant Rollback helps only if its target was built before the store was connected; a later deployment reads the same store and stays on. Or ask Offir |
| The work itself failed | Leave the switch on, roll back the change (Vercel Instant Rollback for code; the migration's own rollback for the database), probe off only when the app is sound. The rollback target must be a deployment built after the switch was set up (section 2), or the window ends at once and owners land on half-done work |

**Rollback of the switch** is just switching it off: nothing else changes, no deploy is needed, and nobody is signed out.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | MM-2: the admin pass before switching on, the two-project setup, the production deploy check (deployed since 2026-12-13), the 11-step window with timing, the probe and its checks, the R10 smoke after switching off, and what to do when something goes wrong |

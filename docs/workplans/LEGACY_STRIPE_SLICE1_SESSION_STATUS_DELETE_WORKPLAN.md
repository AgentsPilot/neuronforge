# Workplan: Legacy Stripe Routes, Slice 1 (Delete `session-status`)

> **Last Updated**: 2026-12-06

**Developer:** Dev
**Ruling:** [LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md](/docs/workplans/LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md) §1, §4 row 1, §5 S-B
**Branch:** `fix/legacy-stripe-session-status-delete` (from `da535b53`)
**Status:** Committed, PR open (merge after the 2026-12-07 production launch)

## Overview

`GET /api/stripe/session-status` takes a `session_id` from the query string, with no auth check and no Zod, retrieves that platform checkout session from Stripe, and returns its status, the payer's email and the payment status. On failure it puts the raw error text in the response. Nothing in the app calls it. The ruling (S-B, Medium) deletes it. This slice removes the route, adds a guard so it does not come back, and records the deletion in the two docs that list it.

---

## L-7 check: is anything lost?

The reuse plan's row L-7 marked "`session-status` and the manual `sync-subscription` fallback" as ADAPT, for a "payment went through but the app doesn't know" escape hatch. The ruling asked Dev to confirm that the Business OS checkout return path covers that need.

**Finding: it is covered, and `session-status` was never the part that did the recovering.**

| Need | Where Business OS covers it |
|---|---|
| Show "payment processing" when the buyer comes back from Stripe | The checkout return marker (`lib/business-os/billing/checkoutReturnMarker.ts`, `?checkout=<session id>`). Pattern-checked, display only. Used by Settings > Plan (`usePlanFlow.ts`, `usePlanSurface.ts`, `PlanSection.tsx`) and the invite holding screen (`app/invite/awaiting-payment/page.tsx`) |
| Find out whether the payment landed | A bounded server re-read: `PaymentProcessingRefresher` (every 4 s, at most 15 times) and the plan section's "Check again". Success comes only from the server's own record, never from Stripe's session status read in the browser |
| Recover when the webhook was missed | The nightly `bos-billing-reconcile` cron (`vercel.json`). Its plan pass (`planReconcilePass.ts`) replays missed plan webhook events through the same claim table and handler, and flags Stripe-vs-record mismatches; its boost pass settles stuck boost purchases from Stripe's answer. Boost returns have their own owner-scoped status read (`/api/business-os/credits/boost/purchases`) |

`session-status` only read a session's status; it wrote nothing. The recovery half of L-7 was `sync-subscription`, which P-10 already turned into an authenticated 410 stub (reuse plan §4.6 *Dies*). So deleting `session-status` removes no recovery path, for either product.

---

## Files

| File | Action | Reason |
|---|---|---|
| `app/api/stripe/session-status/route.ts` | delete | S-B: unauthenticated payer-email read, no caller |
| `app/api/stripe/__tests__/sessionStatusRemoved.guard.test.ts` | create | Guard: route absent, no reference under `app/`, `components/`, `hooks/`, `lib/` |
| `docs/requirements/BUSINESS_OS_TIER_BILLING_REUSE_PLAN.md` | modify | L-7 row note + Change History row |
| `docs/workplans/BUSINESS_OS_PLAN_PAYMENTS_P10_WORKPLAN.md` | modify | §2.2 "Not touched" row note + Change History row |
| `docs/workplans/LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md` | modify | Slice 1 marked built, not merged + Change History row |

Re-grep on `origin/main` (`git grep -n "session-status\|session_status"`): the route file itself and the two docs above. No reference in `middleware.ts`, `next.config.js`, `vercel.json`, `.github/`, tests or any route allow-list.

---

## Task List

- ✅ 1. Re-grep for every reference to the route (code, config, CI, docs)
- ✅ 2. Confirm the L-7 point (above)
- ✅ 3. Delete `app/api/stripe/session-status/route.ts` and its folder
- ✅ 4. Add the guard test `sessionStatusRemoved.guard.test.ts`
- ✅ 5. Note the deletion in the reuse plan (L-7) and the P-10 workplan (§2.2), each with a Change History row
- ✅ 6. Mark slice 1 built, not merged, in the ruling
- ✅ 7. Run the guard, the `app/api/stripe` suites, and the typecheck filtered to touched files
- ⬜ 8. SA review, QA, Barak sees the diff, RM branch + commit + PR

**Results (2026-12-06):** guard 2/2 pass (scan about 2 s); negative control with the route restored from `HEAD`: both assertions fail, then removed again. `npx jest app/api/stripe`: 24 suites, 598 tests, all pass. Full `tsc --noEmit -p .` (with `--typeRoots` pointed at the parent checkout's `@types`, since a worktree has no `node_modules`) completed its semantic pass with no crash: 0 errors in touched files and 0 under `app/api/stripe/`; the repo's pre-existing errors are elsewhere.

---

## SA Review Notes

**Code Review + QA by SA — 2026-12-06** (one combined pass, proportionate to a deletion slice)
**Status:** ✅ Code Approved

### Code Review Comments
None blocking.

1. References — `git grep -n "session-status"` over the whole tree finds only the two edited doc rows and their Change History rows. Nothing in `middleware.ts`, `next.config.js`, `vercel.json`, `.github/` or any test. No `success_url` / return URL leads to a page that called the route. — resolved
2. L-7 claim — checked. `checkoutReturnMarker.ts` is a display-only pattern check, `bos-billing-reconcile` is scheduled in `vercel.json`, and `planReconcilePass.ts` exists. The old route only read and wrote nothing, so no recovery path is lost. — resolved
3. Guard test — reads local files only (no network, no Next, no Stripe). The needle is built from parts so the test never matches itself. A minimum file count plus a known file it must reach stop it passing on an empty scan. The CI gate collects it (it appears in `npx jest -c jest.gate.config.js --listTests`), and it is not in `.github/ci/jest-quarantine.json`. — resolved
4. Docs — the two edited docs are each exactly +1 line against `origin/main` (708→709, 1011→1012), so nothing was cut off. The edits are the L-7 / §2.2 note, one Change History row and Last Updated. No project refs, keys or emails. — resolved

### Optimisation Suggestions
- RM: `LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md` is untracked. It ships in this slice's PR along with this workplan.

### Code Approved for QA: Yes

## QA Testing Report

**QA by SA — 2026-12-06**

| Case | Result |
|---|---|
| Happy path: guard on the slice | ✅ 2/2 pass. Ran together with the `app/api/stripe/__tests__` suites and `billingSettingsReadOnly.guard`: 5 suites, 35 tests, all pass |
| Failure path A: route restored from `origin/main` | ✅ Both assertions fail. The route file is reported by both the existence check and the reference scan. Removed again afterwards |
| Failure path B: a new caller in `lib/` naming the path (temp probe file) | ✅ The reference assertion fails and the existence assertion passes, as it should. Probe deleted |
| Tree after QA | ✅ `git status --short` is the same as before the review |

**Verdict: APPROVED** — ready for Barak to see the diff, then RM.

## Commit Info

**Release:** branch `fix/legacy-stripe-session-status-delete`; commits `2344834a` (ruling doc) and `bd9b4399` (slice 1); [PR #747](https://github.com/AgentsPilot/neuronforge/pull/747). Not on auto-merge: merges after the 2026-12-07 production launch, on Barak's OK.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created; slice 1 built (Dev) | Route deleted, guard added, L-7 confirmed covered by the Business OS return marker, server re-read and nightly reconcile; reuse plan, P-10 workplan and ruling updated. Uncommitted |
| 2026-12-06 | Committed, PR opened (RM) | Commits `2344834a` and `bd9b4399` on `fix/legacy-stripe-session-status-delete`; [PR #747](https://github.com/AgentsPilot/neuronforge/pull/747). Merge held until after the 2026-12-07 launch |

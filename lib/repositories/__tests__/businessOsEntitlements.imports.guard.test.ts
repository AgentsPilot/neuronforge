/**
 * RC-15 — who is allowed to reach the entitlement repositories.
 *
 * The workplan (§3, §13.2) requires this guard in component 1, with an **empty**
 * allowed-referrer set: nothing outside the repositories themselves may touch
 * these tables yet. It exists now rather than later because `lib/repositories/
 * index.ts` re-exports the WRITE methods through the barrel, so from the moment
 * component 1 lands, any module could import `businessOsAccountPlanRepository`
 * and change an account's plan — bypassing the admin gate, the Zod validation
 * and the audit trail that component 5 will put in front of it.
 *
 * Symbol-level rather than import-path-level (QA/SA note): a barrel import
 * (`from '@/lib/repositories'`) names no file, so matching import paths would
 * miss exactly the case the barrel creates. This scans for the symbols.
 *
 * ── What that precision actually is (SA S0-2, 2026-09-26) ────────────────
 * **It is symbol-level for a value import and path-level for a type-only
 * import**, and this header used to claim the first for both.
 *
 * The scan is a plain text match over the whole file, so a guarded symbol
 * matches wherever its name appears — including inside the module PATH of
 * `import type { BusinessOsAccountPlan } from '@/lib/repositories/BusinessOs`
 * `AccountPlanRepository'`. That import erases at compile time: it brings in no
 * value, calls nothing, and cannot reach a table. Only the path survives to be
 * matched, so the file is reported as a referrer when nothing is referred to.
 *
 * It **fails safe** — it over-reports, never under-reports — and the remedy is
 * to declare the file in `ALLOWED` with the reason, as `dormantChampions.test.ts`
 * does below. Do **not** re-route the type through the barrel to make the match
 * go away: that passes by hiding a referrer, which is the evasion this guard
 * exists to prevent. A declared referrer is auditable; a hidden one is not.
 *
 * Refining the match to distinguish a type-only import is tracked **outside
 * S-0** — see `docs/workplans/business-os-s0-unblock.md` §10.3. Widening a
 * security guard is not a change to make inside a slice that is not about it.
 *
 * When component 5 adds the admin routes, add their paths to ALLOWED — that edit
 * is the point at which someone states, in a reviewable diff, who may write
 * entitlement state.
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

const ROOT = process.cwd();
const SCANNED_DIRS = ['app', 'lib', 'components', 'hooks', 'scripts'];

/** Symbols that reach the entitlement tables. */
const GUARDED_SYMBOLS = [
  'BusinessOsAccountPlanRepository',
  'businessOsAccountPlanRepository',
  'BusinessOsEntitlementShadowRepository',
  'businessOsEntitlementShadowRepository',
];

/**
 * Files allowed to name them.
 *
 * The repositories themselves, the barrel that exports them, and their tests.
 * **No application code.** Component 5's admin routes join this list when they
 * are written.
 */
const ALLOWED = new Set(
  [
    'lib/repositories/BusinessOsAccountPlanRepository.ts',
    'lib/repositories/BusinessOsEntitlementShadowRepository.ts',
    'lib/repositories/index.ts',
    'lib/repositories/__tests__/BusinessOsAccountPlanRepository.test.ts',
    'lib/repositories/__tests__/BusinessOsEntitlementShadowRepository.test.ts',
    'lib/repositories/__tests__/businessOsEntitlements.imports.guard.test.ts',
    // ── Component 3, 2026-09-22 — the READ path, stated deliberately ────────
    // `EntitlementService` is the module's only reader (§4.9): every surface
    // goes through `check()`, which is what gives the module one cache policy
    // and one failure policy instead of one per call site. It is added here
    // rather than the guard being weakened, and the test below pins the reason:
    // it may READ entitlement inputs and may not write anything.
    'lib/business-os/entitlements/EntitlementService.ts',
    // Types only: `fromPlanRow` maps a row to the resolver's vocabulary.
    'lib/business-os/entitlements/account.ts',
    'lib/business-os/entitlements/__tests__/entitlementService.test.ts',
    // ── Component 4, 2026-09-22 — shadow mode and the report ───────────────
    // `shadow.ts` records OBSERVATIONS (`recordEvents`); `report.ts` reads plan
    // rows and observations. Neither may change plan state, which is what the
    // check below enforces for everything in NO_STATE_WRITE_REFERRERS.
    'lib/business-os/entitlements/shadow.ts',
    'lib/business-os/entitlements/report.ts',
    'lib/business-os/entitlements/__tests__/shadow.test.ts',
    'lib/business-os/entitlements/__tests__/report.test.ts',
    // ── Component 5, 2026-09-22 — the admin surface ────────────────────────
    // These ARE the code that may write entitlement state, which is why they
    // are the only files here that do NOT belong in NO_STATE_WRITE_REFERRERS.
    // Each one gates with `requireAdmin` as its first statement, validates with
    // Zod, and writes an audit entry that is flushed before it responds.
    'app/api/admin/business-os/entitlements/accounts/[accountId]/route.ts',
    'app/api/admin/business-os/entitlements/launch/route.ts',
    'lib/business-os/entitlements/adminOps.ts',
    'lib/business-os/entitlements/__tests__/adminOps.test.ts',
    // Plan payments P-3b.1 (SA-P3 a): the pure pre-write checks moved out of
    // adminOps.ts so the webhook's plan write can share them. TYPES ONLY (the
    // plan row and its patch); it calls nothing, so it is a reader below.
    'lib/business-os/entitlements/planWriteChecks.ts',
    'lib/business-os/entitlements/__tests__/planWriteChecks.test.ts',
    'app/api/admin/business-os/entitlements/__tests__/routes.test.ts',
    // ── S-0, 2026-09-26 ─ the trim-list section test ────────────────────
    // A test of `report.ts` (already allowed). It names the repository only in
    // the PATH of an `import type` — it imports no value and calls nothing.
    // Declared here rather than routed through the barrel to dodge the match:
    // hiding a referrer is worse than declaring one. See the header.
    'lib/business-os/entitlements/__tests__/dormantChampions.test.ts',
    // ── Invite-only signup Slice 1b, 2026-09-28 ────────────────────────────
    // The account summary route passes the plan repository to the widened
    // tenant check (L-4: "any plan row" makes a tenant). READ ONLY: it calls
    // `findEntitlementInputs` through `isBusinessOsTenant` and nothing else
    // (SA R-8). An admin route, gated by `requireAdmin`.
    'app/api/admin/business-os/accounts/[accountId]/summary/route.ts',
    'app/api/admin/business-os/accounts/[accountId]/summary/__tests__/route.test.ts',
    // ── Learning loop Phase B slice B-1, 2026-12-08 — the per-business measures ─
    // Same as the summary route: passes the plan repository to `isBusinessOsTenant`
    // and nothing else, READ ONLY. An admin route, gated by `requireAdmin`. Its
    // test replaces the repository with an empty fake.
    'app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts',
    'app/api/admin/business-os/accounts/[accountId]/learning-loop/__tests__/route.test.ts',
    // The redemption's production wiring. It may call exactly THREE plan-state
    // writes, `provisionFromInvite` (the champion finalise), from Slice 5b
    // `provisionFromFriendInvite` (the friend finalise, T-19) and, from plan
    // payments P-9.1, `provisionFromAdminPaidInvite` (SA-P9), each after
    // mailbox proof, the invite claim and the account creation; the test below
    // pins that it calls no other write method (F-8). Slice 5b also hands it the
    // plan repository as the friend issuer's READ-ONLY plan reader
    // (`findEntitlementInputs`, the TypeScript in-force re-check).
    'lib/business-os/invites/redemptionDeps.ts',
    'lib/business-os/invites/__tests__/redemptionDeps.test.ts',
    // Slice 5b (QA-1): the friend code route's end-to-end test. It replaces the
    // plan repository with a fake that only answers `findEntitlementInputs`.
    'app/api/public/invites/signup/__tests__/code.friend.route.test.ts',
    // ── Credit deduction slice 4b, 2026-09-29 — the leak check ─────────────
    // The leak check walks every Business OS account (plan rows, SA S-1) and
    // needs each one's `period_anchor` to name the billing period of a leak
    // (SA S-4). READ ONLY: `pagePlans` and `findEntitlementInputs`, nothing
    // else; listed in NO_STATE_WRITE_REFERRERS below, which pins it. Its callers
    // are an admin route (`requireAdmin` first) and a fail-closed cron.
    'lib/business-os/credits/creditLeakCheckDeps.ts',
    // ── Invite-only signup Slice 5a, 2026-09-30 — friend invites ───────────
    // The friend-invite routes' production wiring. READ ONLY: the operations
    // call `findEntitlementInputs` to ask whether the signed-in account is an
    // in-force champion (T-17 mode: the plan row, never the resolver), and
    // nothing else; listed in NO_STATE_WRITE_REFERRERS below, which pins it.
    // The operations themselves name no plan repository (a structural type).
    'lib/business-os/invites/friendInviteDeps.ts',
    // ── Credit deduction slice 6a, 2026-09-30 — the owner credits card ──────
    // Credit deduction slice 6a: the owner card's period — READ ONLY,
    // `findPeriodAnchor` and nothing else (SA W6-1). The one file that wires the
    // plan repository for `GET /api/business-os/usage`; the account id is the
    // session's, through the account seam. Listed in NO_STATE_WRITE_REFERRERS
    // below, which pins it, and the slice 6a test below pins the one method.
    'lib/business-os/credits/ownerCreditUsageDeps.ts',
    // ── Credit deduction slice 11c, 2026-10-03 — the admin per-account credit view ──
    // The route passes the plan repository to the tenant check (as the summary
    // route does): READ ONLY through `isBusinessOsTenant`. An admin route, gated
    // by `requireAdmin`. Its test replaces the repository with a fake.
    'app/api/admin/business-os/credits/accounts/[accountId]/route.ts',
    'app/api/admin/business-os/credits/accounts/[accountId]/__tests__/route.test.ts',
    // The view's service-role wiring: READ ONLY, `findPeriodAnchor` and nothing
    // else (the slice 11c test below pins the one method). Listed in
    // NO_STATE_WRITE_REFERRERS below.
    'lib/business-os/credits/adminCreditPositionDeps.ts',
    // ── Credits boost slice 6a, 2026-10-09 — the admin "Credit top-ups" view ──
    // The route passes the plan repository to the tenant check, exactly as the
    // 11c route above does: READ ONLY through `isBusinessOsTenant`. An admin
    // route, gated by `requireAdmin`. Its test replaces the repository with a fake.
    'app/api/admin/business-os/credits/accounts/[accountId]/boost/route.ts',
    'app/api/admin/business-os/credits/accounts/[accountId]/boost/__tests__/route.test.ts',
    // ── Test harness slice TC-1, 2026-10-11 — TEST ONLY, remove with the harness tab ──
    // The take-credits route passes the plan repository to the tenant check,
    // exactly as the 11c route above does: READ ONLY through `isBusinessOsTenant`.
    // An admin route, gated by `requireAdmin`. Its test replaces the repository with a fake.
    'app/api/admin/business-os/test/take-credits/route.ts',
    'app/api/admin/business-os/test/take-credits/__tests__/route.test.ts',
    // ── Plan payments P-6a.1, 2026-10-15 — TEST MODE ONLY, the plan test clock ──
    // The route passes the plan repository to the tenant check, exactly as the
    // take-credits route does: READ ONLY through `isBusinessOsTenant`. An admin
    // route, gated by `requireAdmin`. The use case reads the target's plan row
    // (`findEntitlementInputs`) for the `status` action's lifecycle at the
    // clock's time, and nothing else; listed in NO_STATE_WRITE_REFERRERS below.
    // The route test replaces the repository with a fake.
    'app/api/admin/business-os/test/plan-test-clock/route.ts',
    'app/api/admin/business-os/test/plan-test-clock/__tests__/route.test.ts',
    'lib/business-os/billing/planTestClock.ts',
    // The webhook router-placement guard names the repository's import path as a
    // string in its billing allow-list for planTestClock.ts — a test, no call.
    'app/api/stripe/webhook/__tests__/routerPlacement.guard.test.ts',
    // ── Credit deduction slice 8a, 2026-10-03 — the admin "Credits left" column ─
    // READ ONLY, `findPeriodAnchorsBatch` and nothing else (SA SQ-43). The one
    // file that wires the plan repository for the admin Businesses list's
    // credits pass; the ids are that admin route's own rows, behind
    // requireAdmin. Listed in NO_STATE_WRITE_REFERRERS below, and the slice 8a
    // test below pins the one method.
    'lib/business-os/credits/adminCreditPercentDeps.ts',
    // ── Credit deduction slice 8b, 2026-10-04 — the low-line audit record ─
    // READ ONLY, `findPeriodAnchor` and nothing else (SA SQ-44). The one file
    // that wires the plan repository for the low-line check inside the AI
    // charge recorder (a trial's anchor); the account is the charge record's,
    // validated by runAiAction. Listed in NO_STATE_WRITE_REFERRERS below, and
    // the slice 8b test below pins the one method.
    'lib/business-os/credits/creditLowLineDeps.ts',
    // ── Finance & business health slice 1a, 2026-10-09 — the admin finance page ─
    // READ ONLY. The wiring calls `pagePlans` (all businesses) and
    // `findEntitlementInputs` (one picked business, override rows dropped in
    // the wiring, SA-WR-1) and nothing else; the FINANCE_WIRING test below
    // pins the two methods. The builder names the repository only in a
    // `Pick<...>` type; the classifier only through the `BusinessOsAccountPlan`
    // type's import path. All three are listed in NO_STATE_WRITE_REFERRERS.
    'lib/business-os/finance/financeHealthDeps.ts',
    'lib/business-os/finance/financeHealth.ts',
    'lib/business-os/finance/planGroups.ts',
    // Their tests name it to type fixtures and to fake the wiring's read.
    'lib/business-os/finance/__tests__/planGroups.test.ts',
    'lib/business-os/finance/__tests__/financeHealth.test.ts',
    // MK5B-FU-1 (2026-10-27): the first-payment equivalence and scale test. It names the
    // repository only in the PATH of an `import type` (the plan row type of its fixtures);
    // it imports no value, mocks nothing and calls nothing. Declared, not hidden (see header).
    'lib/business-os/finance/__tests__/firstPaymentEquivalence.test.ts',
    // ── Plan payments P-8a.1, 2026-10-18 — the admin Subscriptions page (P8A-R1) ─
    // READ ONLY. The wiring calls `pagePlans` (walked by Finance's own
    // `walkPlans`) and nothing else; the SUBSCRIPTIONS_WIRING test below pins
    // it. The builder names the repository only through the
    // `BusinessOsAccountPlan` type's import path. Both are listed in
    // NO_STATE_WRITE_REFERRERS. The route does not name it (it calls the wiring).
    'lib/admin/billing/subscriptionsDeps.ts',
    'lib/admin/billing/subscriptionsView.ts',
    // Its test names it to type fixtures.
    'lib/admin/billing/__tests__/subscriptionsView.test.ts',
    // ── Plan payments P-8a.2, 2026-10-18 — the billing panel in the Businesses drawer ─
    // The admin route (requireAdmin first) calls `findEntitlementInputs` and passes the
    // repository to `isBusinessOsTenant`, as the summary route does. The builder names it
    // only through the `BusinessOsAccountPlan` type's import path (NO_STATE_WRITE_REFERRERS).
    'app/api/admin/business-os/billing/accounts/[accountId]/route.ts',
    'app/api/admin/business-os/billing/accounts/[accountId]/__tests__/route.test.ts',
    'lib/admin/billing/billingPanelView.ts',
    'lib/admin/billing/__tests__/billingPanelView.test.ts',
    // ── Account deletion lifecycle D3.1 / SX-2b, 2026-10-27 — the after-plan move (SA S-9) ─
    // A SYSTEM write of plan state, from the webhook (rule 7, SA-approved new
    // pattern, mirroring the invite redemption wiring). The wiring may call
    // exactly `findAfterPlanMoveInputs` and the write `applyAfterPlanMove`, and
    // NO other plan-state write; the AFTER_PLAN_MOVE_WIRING test below pins it.
    // The use case (`afterPlanMove.ts`) names no repository: ports only.
    'lib/business-os/billing/afterPlanMoveDeps.ts',
    // The repository's own after-plan suite.
    'lib/repositories/__tests__/BusinessOsAccountPlanRepository.afterPlanMove.test.ts',
    // ── Plan payments P-8b.2, 2026-10-28 — the nightly plan reconcile (Step B) ─
    // READ ONLY. The cron pass's wiring calls `findEntitlementInputsBatch` (the
    // tier and paid-through date of PAYING billing rows' accounts, ids taken
    // from our own billing records, never from input) and nothing else; the
    // PLAN_RECONCILE_WIRING test below pins it. Listed in NO_STATE_WRITE_REFERRERS.
    'lib/business-os/billing/planReconcileDeps.ts',
  ].map((p) => p.split('/').join(sep))
);

/** Slice 6a: the owner card's wiring, and the ONE plan-repository method it may call. */
const OWNER_CREDIT_CARD_WIRING = 'lib/business-os/credits/ownerCreditUsageDeps.ts';
const OWNER_CREDIT_CARD_METHOD = 'findPeriodAnchor';

/** Slice 11c: the admin credit view's wiring, and the ONE plan-repository method it may call. */
const ADMIN_CREDIT_VIEW_WIRING = 'lib/business-os/credits/adminCreditPositionDeps.ts';
/** Slice 8a: the admin "Credits left" wiring, and the ONE plan-repository method it may call. */
const ADMIN_CREDITS_LEFT_WIRING = 'lib/business-os/credits/adminCreditPercentDeps.ts';
const ADMIN_CREDITS_LEFT_METHOD = 'findPeriodAnchorsBatch';

/** Slice 8b: the low-line check's wiring, and the ONE plan-repository method it may call. */
const LOW_LINE_WIRING = 'lib/business-os/credits/creditLowLineDeps.ts';
const LOW_LINE_METHOD = 'findPeriodAnchor';

/** Finance & business health slice 1a: the finance page's wiring, and the TWO plan-repository methods it may call. */
const FINANCE_WIRING = 'lib/business-os/finance/financeHealthDeps.ts';
const FINANCE_METHODS = ['findEntitlementInputs', 'pagePlans'];

/** Plan payments P-8a.1 (P8A-R1): the Subscriptions page's wiring, and the ONE plan-repository method it may call. */
const SUBSCRIPTIONS_WIRING = 'lib/admin/billing/subscriptionsDeps.ts';
const SUBSCRIPTIONS_METHOD = 'pagePlans';

/** Plan payments P-8b.2: the nightly plan reconcile's wiring, and the ONE plan-repository method it may call. */
const PLAN_RECONCILE_WIRING = 'lib/business-os/billing/planReconcileDeps.ts';
const PLAN_RECONCILE_METHOD = 'findEntitlementInputsBatch';

/** The methods that CHANGE entitlement state. Component 5's admin routes own these. */
const WRITE_METHODS = [
  'ensurePlanRow',
  'updatePlan',
  'createOverride',
  'endOverride',
  'resetPlanState',
  // Invite-only signup Slice 1b (F-8): the finalise function writes a plan row.
  'provisionFromInvite',
  // Invite-only signup Slice 5b (T-19): the friend finalise writes a no-basis plan row.
  'provisionFromFriendInvite',
  // Plan payments P-9.1 (SA-P9): the admin Paid finalise writes a no-basis plan row.
  'provisionFromAdminPaidInvite',
  // Account deletion lifecycle D3.1 / SX-2b (SA S-9): the webhook's after-plan move.
  'applyAfterPlanMove',
];

/** The one invite-redemption file allowed to name the plan repository, and the writes it may call. */
const INVITE_REDEMPTION_WIRING = 'lib/business-os/invites/redemptionDeps.ts';
const INVITE_REDEMPTION_WRITES = ['provisionFromInvite', 'provisionFromFriendInvite', 'provisionFromAdminPaidInvite'];

/** D3.1 / SX-2b: the after-plan move's wiring, and the TWO plan-repository methods it may call (one read, one write). */
const AFTER_PLAN_MOVE_WIRING = 'lib/business-os/billing/afterPlanMoveDeps.ts';
const AFTER_PLAN_MOVE_METHODS = ['applyAfterPlanMove', 'findAfterPlanMoveInputs'];
const AFTER_PLAN_MOVE_WRITE = 'applyAfterPlanMove';

/**
 * Allowed files that are NOT the repository layer and NOT an admin route.
 *
 * The invariant is **"may not change entitlement STATE"**, which is narrower
 * than "read only" and is why the list is named this way: `shadow.ts` writes —
 * it records observations through `recordEvents` — but a shadow event is
 * observability, not a plan. What none of these may do is call a method that
 * changes what an account is entitled to; those belong to component 5's admin
 * routes, behind `requireAdmin`, Zod and the audit trail.
 *
 * Listed rather than derived (SA C3-3): the next entry someone adds to ALLOWED
 * inherits the condition only if they put it here too, and that is a line in a
 * diff someone has to write on purpose.
 */
const NO_STATE_WRITE_REFERRERS = [
  'lib/business-os/entitlements/EntitlementService.ts',
  'lib/business-os/entitlements/account.ts',
  'lib/business-os/entitlements/shadow.ts',
  'lib/business-os/entitlements/report.ts',
  // Credit deduction slice 4b: the leak check's wiring reads plan rows only.
  'lib/business-os/credits/creditLeakCheckDeps.ts',
  // Invite-only signup Slice 5a: the friend-invite wiring reads plan rows only.
  'lib/business-os/invites/friendInviteDeps.ts',
  // Credit deduction slice 6a: the owner card's period — READ ONLY, `findPeriodAnchor` and nothing else.
  'lib/business-os/credits/ownerCreditUsageDeps.ts',
  // Credit deduction slice 11c: the admin credit view's wiring — READ ONLY, `findPeriodAnchor` and nothing else.
  'lib/business-os/credits/adminCreditPositionDeps.ts',
  // Credit deduction slice 8a: the admin "Credits left" column — READ ONLY, `findPeriodAnchorsBatch` and nothing else.
  'lib/business-os/credits/adminCreditPercentDeps.ts',
  // Credit deduction slice 8b: the low-line check — READ ONLY, `findPeriodAnchor` and nothing else.
  'lib/business-os/credits/creditLowLineDeps.ts',
  // Plan payments P-3b.1: the shared pre-write checks — pure, types only, no repository call at all.
  'lib/business-os/entitlements/planWriteChecks.ts',
  // Finance & business health slice 1a: the wiring — READ ONLY, `pagePlans` and `findEntitlementInputs` and nothing else.
  'lib/business-os/finance/financeHealthDeps.ts',
  // Finance 1a: the builder — a `Pick<..., 'pagePlans'>` type, no repository call of its own.
  'lib/business-os/finance/financeHealth.ts',
  // Finance 1a: the classifier — the plan row TYPE only, pure.
  'lib/business-os/finance/planGroups.ts',
  // Plan payments P-6a.1: the TEST MODE ONLY test clock — READ ONLY, `findEntitlementInputs` and nothing else.
  'lib/business-os/billing/planTestClock.ts',
  // Plan payments P-8a.1: the Subscriptions wiring — READ ONLY, `pagePlans` and nothing else.
  'lib/admin/billing/subscriptionsDeps.ts',
  // Plan payments P-8a.1: the Subscriptions builder — the plan row TYPE only, pure.
  'lib/admin/billing/subscriptionsView.ts',
  // Plan payments P-8a.2: the billing panel builder — the plan row TYPE only, pure.
  'lib/admin/billing/billingPanelView.ts',
  // Plan payments P-8b.2: the nightly plan reconcile wiring — READ ONLY, `findEntitlementInputsBatch` and nothing else.
  'lib/business-os/billing/planReconcileDeps.ts',
].map((p) => p.split('/').join(sep));

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (entry === 'node_modules' || entry === '.next' || entry === '.claude') continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const files = SCANNED_DIRS.flatMap((dir) => walk(join(ROOT, dir)));

describe('RC-15 — entitlement repository referrers', () => {
  it('scans a non-trivial number of files', () => {
    // A guard on the guard: a broken walk would make everything below pass.
    expect(files.length).toBeGreaterThan(500);
  });

  it.each(GUARDED_SYMBOLS)('only the repository layer names %s', (symbol) => {
    const pattern = new RegExp(`\\b${symbol}\\b`);

    const referrers = files
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file))
      .filter((rel) => !ALLOWED.has(rel))
      .sort();

    // If this fails: either the referrer is an admin route that belongs in
    // ALLOWED (add it, and say so in the PR), or it is application code that
    // should be going through an admin route instead.
    expect(referrers).toEqual([]);
  });

  it.each(NO_STATE_WRITE_REFERRERS)('%s never changes entitlement STATE', (relativePath) => {
    // Why these files are on the allowed list at all: they are the read path. If
    // one ever calls a write method, the admin gate, the Zod validation and the
    // audit trail in front of those writes have been bypassed — so the allowance
    // is conditional, and this is the condition.
    const source = readFileSync(join(ROOT, relativePath), 'utf8');

    for (const method of WRITE_METHODS) {
      expect(source).not.toMatch(new RegExp(`\\.${method}\\s*\\(`));
    }
  });

  it('at least one of them really does read, so the check above is not vacuous', () => {
    const service = readFileSync(join(ROOT, 'lib', 'business-os', 'entitlements', 'EntitlementService.ts'), 'utf8');
    expect(service).toMatch(/findEntitlementInputs\b/);
  });

  it('every no-state-write referrer is itself on the allowed list', () => {
    // A file listed there but not in ALLOWED would be checked for writes and
    // then fail the referrer scan anyway — confusing.
    expect(NO_STATE_WRITE_REFERRERS.filter((p) => !ALLOWED.has(p))).toEqual([]);
  });

  it('every allowed file falls into exactly one category (QA C-1)', () => {
    // The hazard the previous test does NOT catch: a new non-route file added to
    // ALLOWED and *not* to NO_STATE_WRITE_REFERRERS, which would then inherit no
    // write condition at all. A comment asked a human to notice; this makes the
    // classification compulsory, because an unclassified file fails here.
    const category = (rel: string): string[] => {
      const p = rel.split(sep).join('/');
      const of: string[] = [];
      // Decided first so a test UNDER an admin path counts once, as a test:
      // otherwise `app/api/admin/**/__tests__/x.test.ts` lands in two
      // categories and the partition fails for a file that is not ambiguous.
      const isTest = p.includes('__tests__/') && p.endsWith('.test.ts');

      // 1. The repository layer itself — the code that is *supposed* to write.
      if (p.startsWith('lib/repositories/') && !isTest) of.push('repository');
      // 2. Readers: allowed to look, never to change. Checked above.
      if (NO_STATE_WRITE_REFERRERS.includes(rel)) of.push('no_state_write');
      // 3. Admin routes (component 5) — gated, audited, and allowed to write.
      if (!isTest && p.startsWith('app/api/admin/')) of.push('admin_route');
      // 3b. The module the admin routes delegate to. It holds the pre-checks and
      // the write calls; it is not a route, so it needs its own category rather
      // than being smuggled in as a "reader".
      if (!isTest && p === 'lib/business-os/entitlements/adminOps.ts') of.push('admin_ops');
      // 3c. The invite redemption's wiring (Slice 1b): one write, checked below.
      if (!isTest && p === INVITE_REDEMPTION_WIRING) of.push('invite_redemption');
      // 3d. The after-plan move's wiring (D3.1 / SX-2b): one read, one write, checked below.
      if (!isTest && p === AFTER_PLAN_MOVE_WIRING) of.push('after_plan_move');
      // 4. Tests, which name these symbols in order to assert on them.
      if (isTest) of.push('test');
      return of;
    };

    const misclassified = [...ALLOWED]
      .map((rel) => ({ file: rel.split(sep).join('/'), categories: category(rel) }))
      .filter((entry) => entry.categories.length !== 1);

    // If this fails: say which of the four the new file is. If it is none of
    // them, it does not belong in ALLOWED.
    expect(misclassified).toEqual([]);
  });

  it('Slices 1b/5b and P-9.1 (F-8, T-19, SA-P9): the invite redemption wiring calls the three finalise writes and NO other plan-state write', () => {
    const source = readFileSync(join(ROOT, ...INVITE_REDEMPTION_WIRING.split('/')), 'utf8');
    for (const write of INVITE_REDEMPTION_WRITES) {
      expect(source).toMatch(new RegExp(`\\.${write}\\s*\\(`));
    }
    for (const method of WRITE_METHODS.filter((name) => !INVITE_REDEMPTION_WRITES.includes(name))) {
      expect(source).not.toMatch(new RegExp(`\\.${method}\\s*\\(`));
    }
  });

  it('D3.1 / SX-2b (SA S-9): the after-plan move wiring calls findAfterPlanMoveInputs and applyAfterPlanMove and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...AFTER_PLAN_MOVE_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect([...calls].sort()).toEqual(AFTER_PLAN_MOVE_METHODS);
    for (const method of WRITE_METHODS.filter((name) => name !== AFTER_PLAN_MOVE_WRITE)) {
      expect(source).not.toMatch(new RegExp(`\\.${method}\\s*\\(`));
    }
  });

  it('D3.1 / SX-2b: applyAfterPlanMove is called from the after-plan wiring ONLY', () => {
    const pattern = new RegExp(`\\.${AFTER_PLAN_MOVE_WRITE}\\s*\\(`);
    const callers = files
      .filter((file) => !/__tests__/.test(file))
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file).split(sep).join('/'));
    expect(callers).toEqual([AFTER_PLAN_MOVE_WIRING]);
  });

  it('Slice 6a (W6-1): the owner credit card wiring calls findPeriodAnchor on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...OWNER_CREDIT_CARD_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual([OWNER_CREDIT_CARD_METHOD]);
    // The rule is not vacuous: it would see a second method.
    const planted = 'businessOsAccountPlanRepository.findPeriodAnchor(a); businessOsAccountPlanRepository.updatePlan(b)';
    expect([...planted.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1])).toEqual([
      'findPeriodAnchor',
      'updatePlan',
    ]);
  });

  it('Slice 11c: the admin credit view wiring calls findPeriodAnchor on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...ADMIN_CREDIT_VIEW_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual([OWNER_CREDIT_CARD_METHOD]);
  });

  it('Slice 8a (SQ-43): the admin "Credits left" wiring calls findPeriodAnchorsBatch on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...ADMIN_CREDITS_LEFT_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual([ADMIN_CREDITS_LEFT_METHOD]);
    // The rule is not vacuous: it would see a second method.
    const planted =
      'businessOsAccountPlanRepository.findPeriodAnchorsBatch(a); businessOsAccountPlanRepository.ensurePlanRow(b)';
    expect([...planted.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1])).toEqual([
      'findPeriodAnchorsBatch',
      'ensurePlanRow',
    ]);
  });

  it('Slice 8b (SQ-44): the low-line check wiring calls findPeriodAnchor on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...LOW_LINE_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual([LOW_LINE_METHOD]);
    // The rule is not vacuous: it would see a second method.
    const planted = 'businessOsAccountPlanRepository.findPeriodAnchor(a); businessOsAccountPlanRepository.resetPlanState(b)';
    expect([...planted.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1])).toEqual([
      'findPeriodAnchor',
      'resetPlanState',
    ]);
  });

  it('Finance 1a (SA-W1): the finance wiring calls pagePlans and findEntitlementInputs on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...FINANCE_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect([...calls].sort()).toEqual(FINANCE_METHODS);
    // The rule is not vacuous: it would see a third method.
    const planted =
      'businessOsAccountPlanRepository.pagePlans(a); businessOsAccountPlanRepository.findEntitlementInputs(b); businessOsAccountPlanRepository.updatePlan(c)';
    expect([...planted.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1])).toEqual([
      'pagePlans',
      'findEntitlementInputs',
      'updatePlan',
    ]);
  });

  it('MK5BFU-FU-2: the finance wiring walks plans with the after-plan move count (still a read, same method)', () => {
    const source = readFileSync(join(ROOT, ...FINANCE_WIRING.split('/')), 'utf8');
    const asks = /businessOsAccountPlanRepository\s*\.\s*pagePlans\s*\(\s*\{\s*\.\.\.options\s*,\s*withAfterPlanMoves\s*:\s*true\s*\}\s*\)/;
    expect(source).toMatch(asks);
    // Planted negative control: the plain pass-through would be seen.
    expect('businessOsAccountPlanRepository.pagePlans(options)').not.toMatch(asks);
  });

  it('Plan payments P-8a.1 (P8A-R1): the Subscriptions wiring calls pagePlans on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...SUBSCRIPTIONS_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual([SUBSCRIPTIONS_METHOD]);
    // The rule is not vacuous: it would see a second method.
    const planted = 'businessOsAccountPlanRepository.pagePlans(a); businessOsAccountPlanRepository.updatePlan(b)';
    expect([...planted.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1])).toEqual([
      'pagePlans',
      'updatePlan',
    ]);
  });

  it('Plan payments P-8b.2: the plan reconcile wiring calls findEntitlementInputsBatch on the plan repository and NOTHING else', () => {
    const source = readFileSync(join(ROOT, ...PLAN_RECONCILE_WIRING.split('/')), 'utf8');
    const calls = [...source.matchAll(/businessOsAccountPlanRepository\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual([PLAN_RECONCILE_METHOD]);
    // Reached only as the module's singleton, never bound to a local name a later edit could call unseen.
    expect(source).not.toMatch(/=\s*\w+\.businessOsAccountPlanRepository\s*;/);
  });

  it('the allowed list names files that exist', () => {
    // A stale entry would silently widen the guard.
    const existing = new Set(files.map((file) => relative(ROOT, file)));
    const missing = [...ALLOWED].filter((rel) => !existing.has(rel));
    expect(missing).toEqual([]);
  });
});

/**
 * The registry that makes the "no gate built yet" marker self-clearing (SA R-1).
 *
 * A note in a component that somebody has to remember to delete is not a
 * mechanism — it is a promise about a future code review. This suite is the
 * mechanism, and it works in both directions:
 *
 *   **Forward.** Every file `ENFORCEMENT_POINTS` names must exist and must
 *   actually contain the capability id it claims to gate. A registry entry is
 *   therefore a checkable claim, not a declaration.
 *
 *   **Backward.** A scan finds every file outside this module that names a
 *   capability id. If one appears that is not registered, this fails — so a
 *   gate cannot ship while the page still says none exists.
 *
 * The marker on the page disappears for a capability in the same commit that
 * makes it false, and cannot be removed before then.
 */

import * as fs from 'fs';
import * as path from 'path';

import { CAPABILITIES } from '@/lib/business-os/entitlements/config/catalog';
import {
  ENFORCEMENT_POINTS,
  hasEnforcementPoint,
} from '@/lib/business-os/entitlements/config/enforcementPoints';

const ROOT = process.cwd();
const CAPABILITY_IDS = Object.keys(CAPABILITIES);

/** Where a capability id may legitimately appear without being a gate. */
const NOT_A_GATE = [
  // The module itself: config, resolver, schema, report, the admin view.
  'lib/business-os/entitlements/',
  // Tests and fixtures anywhere.
  '__tests__/',
  '__fixtures__/',
  '__mocks__/',
  'tests/',
  // Documentation and SQL.
  'docs/',
  'supabase/',
  'scripts/',
];

/** Source files that could hold a gate. Walked, never listed. */
function productFiles(): string[] {
  const found: string[] = [];

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const relative = full.replace(ROOT + path.sep, '').split(path.sep).join('/');

      if (entry.isDirectory()) {
        if (['node_modules', '.next', '.git', '.claude'].includes(entry.name)) continue;
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
      if (NOT_A_GATE.some((prefix) => relative.startsWith(prefix) || relative.includes(prefix))) continue;
      found.push(relative);
    }
  };

  for (const dir of ['app', 'lib', 'components', 'hooks']) walk(path.join(ROOT, dir));
  return found.sort();
}

/**
 * Places a capability id appears for an unrelated reason.
 *
 * Checked by EQUALITY, like the FR-12 baseline: if one of these stops naming
 * the id, its entry must go in the same commit, so the list cannot go slack.
 * Each needs a reason — "it is noisy" is not one.
 */
const KNOWN_NON_GATES: ReadonlyArray<{ file: string; capability: string; why: string }> = [
  /*
   * One entry per language file. They were one entry against
   * `LanguageContext.tsx` until the dictionaries were split out of it, and the
   * equality check below is what made that visible rather than letting the
   * allow-list quietly cover a file with nothing in it.
   */
  {
    file: 'lib/business-os/translations/en.ts',
    capability: 'payments.invoices',
    why: 'A UI translation dictionary keyed by dotted strings. The key collides with the capability id by coincidence and gates nothing — it maps to the word "Invoices".',
  },
  {
    file: 'lib/business-os/translations/es.ts',
    capability: 'payments.invoices',
    why: 'The Spanish half of the same coincidence: it maps to "Facturas".',
  },
  {
    file: 'lib/business-os/translations/he.ts',
    capability: 'payments.invoices',
    why: 'The Hebrew half of the same coincidence: it maps to "חשבוניות".',
  },
];

const files = productFiles();
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

/** Source with comments removed: prose about a capability is not a gate. */
function codeOf(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('forward: every registered gate is a real one', () => {
  const entries = Object.entries(ENFORCEMENT_POINTS);

  it('registers only capabilities the catalog has', () => {
    for (const [capability] of entries) {
      expect({ capability, known: CAPABILITY_IDS.includes(capability) }).toEqual({
        capability,
        known: true,
      });
    }
  });

  it.each(entries.length > 0 ? entries : [['(none registered)', [] as readonly string[]]])(
    '%s is gated by files that exist and name it',
    (capability, gateFiles) => {
      if (capability === '(none registered)') {
        // Slice 1 wired no call site. This case exists so the suite states that
        // rather than passing silently on an empty list.
        expect(Object.keys(ENFORCEMENT_POINTS)).toEqual([]);
        return;
      }

      for (const file of gateFiles) {
        expect({ file, exists: fs.existsSync(path.join(ROOT, file)) }).toEqual({ file, exists: true });
        expect({ file, names: codeOf(read(file)).includes(capability) }).toEqual({ file, names: true });
      }
    }
  );
});

describe('backward: a gate cannot ship unregistered', () => {
  it('scans a non-trivial part of the product', () => {
    // A scan whose file list quietly stopped matching would pass for ever.
    expect(files.length).toBeGreaterThan(300);
  });

  it('finds no capability id in product code that the registry does not know about', () => {
    // This is the assertion that makes the page's marker trustworthy: the day
    // somebody writes the chat surface gate (FR-46), this fails until the
    // registry names it — and registering it is what clears the marker.
    const unregistered: string[] = [];

    for (const relative of files) {
      const code = codeOf(read(relative));
      for (const capability of CAPABILITY_IDS) {
        if (!code.includes(`'${capability}'`) && !code.includes(`"${capability}"`)) continue;
        if ((ENFORCEMENT_POINTS[capability] ?? []).includes(relative)) continue;
        if (KNOWN_NON_GATES.some((entry) => entry.file === relative && entry.capability === capability)) continue;
        unregistered.push(`${relative} names ${capability}`);
      }
    }

    expect(unregistered).toEqual([]);
  });

  /**
   * The literal scan alone is not enough (QA NEW-5).
   *
   * A plausible Slice 2 gate writes no capability id at all:
   *
   *     import { CHAT_SURFACE } from '@/lib/business-os/entitlements/…';
   *     const decision = decide({ capability: CHAT_SURFACE, … });
   *
   * The string lives in the entitlements module, which this scan excludes, so
   * nothing matches and the page would go on saying "no gate yet" for ever —
   * defeating the self-clearing property R-1 is built on.
   *
   * So the second rule is about REACHING the module at all. Anything outside it
   * that imports from it is either a gate, or something that must say why it is
   * not. That is a much coarser net, and it is the right coarseness: a file
   * cannot refuse a capability without talking to the resolver.
   */
  const ENTITLEMENT_IMPORT = /from\s+['"][^'"]*business-os\/entitlements\//;

  /**
   * Files that reach the module for a reason that is not a gate.
   *
   * Equality-checked like the other list: an entry that stops applying must be
   * removed in the same commit.
   */
  /**
   * Files that reach the module for a reason that is not a gate — and the exact
   * symbols each may import.
   *
   * ── Why symbols and not call names (QA R3-1) ───────────────────────────────
   * This was a DENYLIST: chat-v4 was asserted not to contain `decide(`,
   * `.check(`, `requireEntitlement` or `withEntitlement`. QA walked a plausible
   * FR-46 gate straight through it — `resolveEntitlements` imported, the call
   * named `qaChatSurfaceGate`, no capability literal anywhere — and all sixteen
   * tests stayed green while the page would have gone on saying "no gate yet".
   *
   * A denylist has to predict the name somebody will choose. An allow-list does
   * not: a gate has to reach the resolver **through some imported symbol**, and
   * every symbol here is one nobody can gate with. Adding an import to one of
   * these files now fails this suite until a human says which it is.
   *
   * Equality-checked, so an entry that stops applying must be removed in the
   * same commit.
   */
  const KNOWN_NON_GATE_IMPORTERS: ReadonlyArray<{
    file: string;
    symbols: readonly string[];
    why: string;
  }> = [
    {
      file: 'app/api/business-os/chat-v4/route.ts',
      // The one symbol that cannot refuse anything: it RECORDS what a plan
      // would have needed. This is the file the real gate will be added to
      // (FR-46), and the day it imports anything else this suite says so.
      symbols: ['shadowChatPlan'],
      why: 'SHADOW recording, not a gate: `shadowChatPlan` records what a plan WOULD have needed and can refuse nothing. On the day this file gains a gate it moves into ENFORCEMENT_POINTS, which is what clears the marker on the admin screen.',
    },
    {
      file: 'app/api/admin/business-os/entitlements/plans/route.ts',
      symbols: ['buildAdminPlansView'],
      why: 'The admin read endpoint. It renders the configuration for a screen and refuses nothing.',
    },
    {
      file: 'app/api/admin/business-os/entitlements/accounts/[accountId]/route.ts',
      symbols: [
        'adminOpSchema',
        'executeAdminOp',
        'isBusinessOsTenant',
        'describeCapabilityValue',
        'isGrantingValue',
        'getEntitlementConfig',
        'getEntitlementService',
        'CACHE_TTL_SECONDS',
        'recordPlanChange',
        'resolveAccountId',
        'getEntitlementMode',
        'describeAccountPlans',
      ],
      why: 'The admin inspect-and-change endpoint. It reports and edits ONE account plan through the audited op union; it gates no product feature. `isGrantingValue` here answers a question for a screen, it does not refuse a request. `recordPlanChange` (plan payments P-3b.1) runs AFTER a completed op: it invalidates the cache and writes the audit entry, and can refuse nothing. `describeAccountPlans` (admin plan card plain labels, 2026-10-15) names the recorded plans for the drawer card and reads the lifecycle for display only; it refuses nothing.',
    },
    {
      file: 'app/api/admin/business-os/entitlements/launch/route.ts',
      symbols: ['getEntitlementConfig'],
      why: 'The admin launch operation. Slice 2 owns its execution; it refuses no capability.',
    },
    {
      file: 'app/api/admin/business-os/entitlements/shadow-report/route.ts',
      symbols: ['buildShadowReport', 'getEntitlementMode'],
      why: 'The admin shadow report. It counts what WOULD be refused and refuses nothing itself.',
    },
    {
      file: 'app/api/admin/business-os/accounts/[accountId]/summary/route.ts',
      symbols: ['isBusinessOsTenant'],
      why: 'The admin Businesses panel summary (admin reorganisation slice 2b). It asks whether an account is a Business OS tenant so the panel can say "Not a Business OS account", using the same check as the entitlements route; it is read-only and refuses no capability.',
    },
    {
      file: 'app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts',
      symbols: ['isBusinessOsTenant'],
      why: 'Learning loop Phase B slice B-1: the admin per-business learning-loop measures. It asks whether an account is a Business OS tenant so the drawer can say "Not a Business OS account" (404), with the same check the summary route uses; it is read-only, reads no plan and refuses no capability.',
    },
    {
      file: 'app/api/admin/health-summary/route.ts',
      symbols: ['getEntitlementModeSetting'],
      why: 'The admin Health landing (admin reorganisation slice 4). It reads which entitlements mode is in effect, and whether an `enforce` request was refused, to colour one tile; it resolves no account and refuses no capability.',
    },
    {
      file: 'app/business-os/layout.tsx',
      // Just the one now: the read itself moved into
      // `lib/business-os/entitlements/readPlanBadge.ts` so its three safety
      // guarantees could be tested (QA-10). The layout awaits one function.
      symbols: ['readPlanBadge'],
      why: 'The Business OS chrome reads the plan ONCE, server-side, to decide whether to show the quiet Founding Partner pill (2026-09-27). It refuses nothing and gates nothing: every failure returns `null` and renders no pill. The read is `getSnapshot`, not `check` — if it ever becomes `check`, the product is being gated from a layout and belongs in ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/llm/aiActionAudit.ts',
      symbols: ['Labels'],
      why: 'Credit deduction slice 1 (fc1856bd): the AI action catalogue borrows the `Labels` TYPE for its en/he/es credit-diary labels. A type-only import from a file with no imports — erased at compile time, it can resolve no account and refuse nothing. If this file ever imports a value from the module, it is being asked to gate and this suite says so.',
    },
    {
      file: 'app/api/business-os/entitlements/my-plan/route.ts',
      symbols: ['buildCustomerPlanView', 'getEntitlementService', 'readPlanEndingView', 'resolveAccountId'],
      why: 'The CUSTOMER read behind the "Your plan" settings section (S-4a step 1) — the first non-admin file in this list. It resolves the session account and formats the answer; it refuses nothing, and it has no capability id to gate on. Note `getEntitlementService` here is `getSnapshot`, which reports every capability, and NOT `check()`, which is the call that would make this a gate: if this file ever calls `check`, it belongs in ENFORCEMENT_POINTS instead of here. `resolveAccountId` is the account seam (SA P-1), which every external caller of the service must go through — `accountSeam.guard` enforces that product-wide. SX-2 (D3): `readPlanEndingView` describes what the account will have once its paid period ends, for the Cancel drawer; display only, refuses nothing, writes nothing, calls no `check()` / `decide()`.',
    },
    // ── Business OS invites (invite-only signup, Slice 0) ──────────────────
    // None of these refuses a capability. They read the invite config (expiry
    // options, invite types, the issuance policy) and PREVIEW the plan an
    // invite offers, the way the admin Tiers screen previews every plan.
    // Redemption (Slice 1) writes a plan row; it does not gate a feature either.
    {
      file: 'app/api/admin/business-os/invites/route.ts',
      symbols: ['getEntitlementConfig', 'getEntitlementMode'],
      why: 'The admin invite list/create endpoint. It passes the config to the invite operations and reports the mode so the page can say champion access is recorded, not enforced (GR-5). It refuses no capability.',
    },
    {
      file: 'app/api/admin/business-os/invites/[inviteId]/revoke/route.ts',
      symbols: ['getEntitlementConfig'],
      why: 'The admin invite revoke endpoint. It passes the config to label the revoked invite for the list. It refuses no capability.',
    },
    {
      file: 'app/api/public/invites/validate/route.ts',
      symbols: ['getEntitlementConfig'],
      why: 'The public invite check. It passes the config so the offered plan can be described and a grant that left the config refused cleanly (GR-1). It resolves no real account and refuses no capability.',
    },
    {
      file: 'lib/business-os/invites/adminInviteOps.ts',
      symbols: [
        'CHAMPION_ACCESS_MONTHS_MAX',
        'EntitlementConfig',
        'INVITE_ISSUANCE_POLICY',
        'INVITE_LINK_EXPIRY',
        'INVITE_TYPES',
        'PAID_INVITE_TYPE',
        'planLabel',
        'planMonthlyPriceUsd',
        'InviteTypeId',
      ],
      why: 'The admin invite operations. They read the invite config (T-14, T-15) and label plans for the admin list with `planLabel`. The Paid refusal here is an issuance rule on WHO MAY INVITE, not a capability gate on what an account may do. Plan payments P-9.2 (SA C-4) adds `planMonthlyPriceUsd`, display only: the Paid grant label shows the monthly price, read from the same injected config as the plan name.',
    },
    {
      file: 'lib/business-os/invites/inviteOffer.ts',
      // No resolver (SA M-3): the resolution lives in `planOfferView.ts`, inside
      // the module, and this file gets only its read-only result.
      symbols: ['EntitlementConfig', 'INVITE_ISSUANCE_POLICY', 'INVITE_TYPES', 'INVITE_TYPE_IDS', 'describePlanOffer', 'PlanOfferCategory'],
      why: 'Describes the plan an invite OFFERS through `describePlanOffer`, a read-only view inside the entitlements module that previews a plan the way `adminPlansView` and `customerPlanView` do. It imports no resolver and no decision function, so it cannot refuse a capability. Plan payments P-9.1 (SA C-2) adds `INVITE_ISSUANCE_POLICY` for `adminPaidInviteRedemption`, the one predicate deciding whether an admin Paid INVITE may be redeemed (the Paid switch and who may issue which type): an issuance rule on an invite, not a capability gate on what an account may do.',
    },
    {
      file: 'lib/business-os/invites/inviteSchemas.ts',
      symbols: ['CHAMPION_ACCESS_MONTHS_MAX', 'CHAMPION_INVITE_TYPE', 'INVITE_LINK_EXPIRY', 'PAID_INVITE_TYPE', 'TIER_ORDER'],
      why: 'Zod schemas for the invite routes, built from the config (C-7) so the expiry options and tier ids are never re-listed. Validation of a request body, not a capability gate.',
    },
    {
      file: 'lib/business-os/invites/publicInviteView.ts',
      symbols: ['EntitlementConfig', 'INVITE_ISSUANCE_POLICY'],
      why: 'The public invite view. It hands the config to `inviteOffer`, and (Slice 5a, F5a-10) reads the friend-invite switch `accountInvitesAvailable` to show an account-issued invite as "sign-up opens soon" or "unavailable". An issuance rule on an INVITE, keyed on who issued it; it resolves no account and refuses no capability.',
    },
    {
      file: 'lib/business-os/llm/chargeResolver.ts',
      symbols: ['CreditValueVersion', 'currentCreditValue'],
      why: 'Credit deduction slice 3a: the one cost-to-credits conversion reads the credit value (`config/creditValue.ts`, data only) to turn an action cost into credits for the charge record. It MEASURES what an action cost; it resolves no account plan and refuses nothing. If it ever imports a resolver or a decision function, it is being asked to gate and this suite says so.',
    },
    {
      file: 'lib/business-os/invites/inviteRedemption.ts',
      symbols: ['CHAMPION_INVITE_TYPE', 'EntitlementConfig', 'INVITE_ISSUANCE_POLICY', 'InviteTypeId', 'isRedeemableCohortGrant'],
      why: 'Invite-only signup Slice 1b: the redemption flow re-checks the issuance policy (T-15) and that the invite row is a decided, still-configured cohort grant (GR-1, RC-4 via `grantRules`) before claiming it. An issuance and grant-shape rule on an INVITE, not a capability gate on what an account may do.',
    },
    // ── Friend invites from a champion account (invite-only signup, Slice 5a) ──
    // An issuance rule on WHO MAY INVITE, keyed on the cohort, with no
    // capability: the `adminInviteOps.ts` precedent (SA T-17, F5a-4). The
    // lifetime allowance lives in `config/invites.ts`, not in the catalog. If it
    // ever moves to a capability, these files become gates and move to
    // ENFORCEMENT_POINTS.
    {
      file: 'lib/business-os/invites/friendInviteOps.ts',
      symbols: ['EntitlementConfig', 'FRIEND_INVITE_LIMITS', 'INVITE_ISSUANCE_POLICY', 'INVITE_LINK_EXPIRY', 'planLabel'],
      why: 'Invite-only signup Slice 5a: the champion friend-invite operations. They read the issuance policy (the champion cohort, the switch, the Essentials grant), the allowance and daily limit, and the default link expiry, and name the plan for the email with `planLabel`. The champion check reads the plan row directly, never `check()` or `getSnapshot()`: it is an issuance rule on who may invite, keyed on the cohort, with no capability, and the SQL send function is what decides. It refuses no capability.',
    },
    {
      file: 'lib/business-os/invites/friendInviteDeps.ts',
      symbols: ['EntitlementConfig', 'getEntitlementConfig'],
      why: 'Invite-only signup Slice 5a: the production wiring for the friend-invite routes. It hands the config to the operations only so the invitation email can name the plan. It resolves no account and refuses no capability.',
    },
    {
      file: 'app/api/business-os/friend-invites/route.ts',
      symbols: ['resolveAccountId'],
      why: 'Invite-only signup Slice 5a: the CUSTOMER route for a champion\'s friend invites (GET summary, POST send). It resolves the session account through the account seam (SA P-1) and nothing else from the module; who may invite is decided by `friendInviteOps` and the SQL function, keyed on the cohort, with no capability. It refuses no capability.',
    },
    {
      file: 'app/api/business-os/friend-invites/[inviteId]/revoke/route.ts',
      symbols: ['resolveAccountId'],
      why: 'Invite-only signup Slice 5a: the CUSTOMER route by which a champion revokes their own friend invite. It resolves the session account through the account seam (SA P-1) to scope the UPDATE; it reads no plan and refuses no capability.',
    },
    // ── Credit deduction slice 6a, 2026-09-30 — the owner credits card ──────
    {
      file: 'lib/business-os/credits/ownerCreditUsage.ts',
      symbols: ['creditAllowanceForDisplay', 'getEntitlementService', 'resolveAccountId'],
      why: 'Credit deduction slice 6a: the owner dashboard card reads its credit allowance for DISPLAY only. It resolves the session account through the seam (`resolveAccountId`), reads `getSnapshot` (never `check()` / `decide()`) and turns the snapshot into a figure with `creditAllowanceForDisplay`, which keeps the capability id inside the module. It refuses nothing: an owner over the allowance still sees their figures, and refusing by allowance is slices 8 and 10 through `check()`. If this file ever calls `check`, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Credit deduction slice 11c, 2026-10-03 — the admin per-account credit view ──
    {
      file: 'app/api/admin/business-os/credits/accounts/[accountId]/route.ts',
      symbols: ['creditAllowanceDecision', 'getEntitlementService', 'isBusinessOsTenant', 'resolveAccountId'],
      why: 'Credit deduction slice 11c: the admin read-only credit view of ONE account. It asks whether the account is a Business OS tenant (`isBusinessOsTenant`, the same check as the entitlements and summary routes), resolves the path id through the account seam (`resolveAccountId`, required by `accountSeam.guard` for any file that reaches the service), reads `getSnapshot` for DISPLAY (never `check()` / `decide()`) and turns it into the allowance and its deciding layer with `creditAllowanceDecision`, which keeps the capability id inside the module. It refuses nothing: an account over its allowance is shown, not blocked. If this file ever calls `check`, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Test harness take credits, slice TC-1, 2026-10-11 — TEST ONLY, remove with the harness tab ──
    {
      file: 'app/api/admin/business-os/test/take-credits/route.ts',
      symbols: ['currentCreditValue', 'isBusinessOsTenant', 'resolveAccountId'],
      why: 'Test harness slice TC-1 (TEST ONLY): the admin route that records one test charge of N plan credits on ONE account. It asks whether the account is a Business OS tenant (`isBusinessOsTenant`, the same check as the 11c credit view), resolves the body id through the account seam (`resolveAccountId`), and stamps the charge with `currentCreditValue().version` as every charge does. It refuses by tenancy and identity (platform account, own account, not a tenant), never by plan: no snapshot, no `check()` / `decide()`. If this file ever refuses by plan, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Plan payments P-6a.1, 2026-10-15 — the TEST MODE ONLY plan test clock (SA C-12) ──
    {
      file: 'app/api/admin/business-os/test/plan-test-clock/route.ts',
      symbols: ['isBusinessOsTenant', 'resolveAccountId'],
      why: 'Plan payments P-6a.1 (SA C-5, C-12), TEST MODE ONLY: the admin route that puts ONE account on a Stripe test clock, advances it, or reads its status for the /test-business-os demo. It asks whether the account is a Business OS tenant (`isBusinessOsTenant`, as the take-credits route does) and resolves the body id through the account seam (`resolveAccountId`). It refuses by switch, tenancy, key mode and billing-row state (a live subscription, an open checkout), never by plan: no snapshot, no `check()` / `decide()`. If this file ever refuses by plan, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planTestClock.ts',
      symbols: ['LifecycleResult', 'deriveLifecycle', 'fromPlanRow', 'getEntitlementConfig', 'lifecycleInputs'],
      why: "Plan payments P-6a.1 (SA C-7, C-12), TEST MODE ONLY: the test clock's read-only `status` action derives the account's lifecycle AT THE CLOCK'S TIME (`deriveLifecycle(fromPlanRow(row), lifecycleInputs(getEntitlementConfig()), clock time)`, with the `LifecycleResult` TYPE for its answer) so the demo can show grace, paused and AC-F6.5, which the real-time Tiers page cannot while only Stripe's time moves. DISPLAY only: it grants or withholds nothing, calls no `check()` / `decide()`, and its refusals are about the clock and the billing row, never the plan. If it ever refuses by plan, it is a gate and belongs in ENFORCEMENT_POINTS.",
    },
    // ── Credits boost slice 6a, 2026-10-09 — the admin "Credit top-ups" block ──
    {
      file: 'app/api/admin/business-os/credits/accounts/[accountId]/boost/route.ts',
      symbols: ['BOOST_PURCHASE_CAP_DEFAULT', 'BOOST_PURCHASE_CAP_OVERRIDE_BOUNDS', 'isBusinessOsTenant', 'resolveAccountId'],
      why: 'Credits boost slice 6a: the admin read-only view of the credit top-ups and spending limit of ONE account. It asks whether the account is a Business OS tenant (`isBusinessOsTenant`, the same check as the 11c credit view), resolves the path id through the account seam (`resolveAccountId`), and shows the default limit from configuration (`BOOST_PURCHASE_CAP_DEFAULT`) beside any admin override. Slice 6b: it also sends the limit dialog its bounds from configuration (`BOOST_PURCHASE_CAP_OVERRIDE_BOUNDS`), which the admin op checks again on the write. It reads no snapshot and refuses nothing: no `check()` / `decide()`, and nothing is blocked by plan. If this file ever gates a request by plan, it belongs in ENFORCEMENT_POINTS.',
    },
    // ── Credit deduction slice 8a, 2026-10-03 — the admin "Credits left" column ─
    {
      file: 'lib/business-os/credits/adminCreditPercent.ts',
      symbols: ['creditAllowanceForDisplay', 'getEntitlementService', 'resolveAccountId'],
      why: 'Credit deduction slice 8a: the admin Businesses list shows each account\'s percentage of credits left, for DISPLAY only. It maps the list\'s rows through the account seam (`resolveAccountId`), reads `getSnapshots` (never `check()` / `decide()`) and turns each snapshot into a figure with `creditAllowanceForDisplay`, which keeps the capability id inside the module. It refuses nothing: every account is listed whatever its figure. If this file ever calls `check`, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Credit deduction slice 8b, 2026-10-04 — the low-line audit record ─
    {
      file: 'lib/business-os/credits/creditLowLine.ts',
      symbols: ['creditAllowanceForDisplay', 'getEntitlementService', 'resolveAccountId'],
      why: 'Credit deduction slice 8b: after an AI charge is RECORDED, reads the account\'s plan allowance through the account seam (`resolveAccountId`, then `getSnapshot` — never `check()` / `decide()`) and `creditAllowanceForDisplay`, to decide whether the shown percentage left crossed the low line, and if so writes one admin audit entry. It refuses nothing: the charge is already written and the action continues whatever the figure. If this file ever calls `check`, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/invites/paymentHoldGate.ts',
      symbols: ['resolveAccountId'],
      why: 'Invite-only signup Slice 5b (T-13 layer 2, SA Q-6): the payment-hold gate that four layouts call first. It uses `resolveAccountId` ONLY, as the account seam for the session account. It reads no plan row, no snapshot and no capability: the hold is keyed on the account LINEAGE (a friend or Paid invite with no first payment), not on a plan, so it is not a capability gate and has no place in ENFORCEMENT_POINTS. If this file ever reads a plan or calls `check()`, it becomes a gate and moves there.',
    },
    {
      file: 'lib/business-os/invites/redemptionDeps.ts',
      symbols: ['getEntitlementConfig'],
      why: 'Invite-only signup Slice 1b: the production wiring hands the config to the redemption flow so it can re-check the grant (GR-1). It resolves no account and refuses no capability.',
    },
    // ── Credits boost slice 3, 2026-10-06 — the boost checkout (slice 1 SA C-7) ─
    {
      file: 'lib/business-os/boost/boostCheckout.ts',
      symbols: ['BoostPackage', 'BoostPackageSource', 'BoostPurchaseCap'],
      why: 'Credits boost slice 3: the checkout orchestration borrows the boost catalogue TYPES only (the package, its loader seam and the cap shape). It refuses by catalogue validity, by the purchase cap and by the payment hold, never by plan, tier or capability, so it is not a capability gate. If it ever reads a snapshot or calls `check()`, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/boost/boostCheckoutDeps.ts',
      symbols: ['codeBoostPackageSource', 'BOOST_PURCHASE_CAP_DEFAULT'],
      why: 'Credits boost slice 3: the production wiring of the boost checkout hands it the catalogue loader and the default purchase cap. Neither reads a plan or a capability; the checkout refuses an invalid catalogue and a purchase over the cap, never a plan. If this file ever reads a snapshot or calls `check()`, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Credits boost slice 5a, 2026-10-07 — the owner's package picker ─────
    {
      file: 'app/api/business-os/credits/boost/packages/route.ts',
      symbols: ['codeBoostPackageSource'],
      why: 'Credits boost slice 5a: the packages read lists the active boost packages for display to every signed-in owner. It reads no plan, snapshot or capability, and refuses nothing by plan: its only refusals are 401 (signed out) and 503 (an invalid catalogue). If it ever calls `check()` or reads a snapshot, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Credits boost slice 5b.1, 2026-10-08 — the owner's purchase status ──
    {
      file: 'app/api/business-os/credits/boost/purchases/route.ts',
      symbols: ['codeBoostPackageSource'],
      why: 'Credits boost slice 5b.1: the owner purchase-status read names the bought package from the active catalogue for display. It reads no plan, snapshot or capability and refuses nothing by plan: its only refusals are 401, 400 and a 500 on a failed read. If it ever calls `check()` or reads a snapshot, it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/boost/boostPackagesView.ts',
      symbols: ['BoostPackage'],
      why: 'Credits boost slice 5a: a pure mapper that borrows the `BoostPackage` TYPE to pick the fields the picker shows. It resolves no account and refuses nothing. If it ever imports a value from the module, it is being asked to gate and this suite says so.',
    },
    // ── Plan payments P-2b, 2026-10-06 — plan prices in Stripe ─────────────
    {
      file: 'lib/business-os/billing/planPriceCatalog.ts',
      symbols: ['TierId', 'allPlanLookupKeys', 'tierForPlanLookupKey'],
      why: 'Plan payments P-2b (workplan §3.3): the webhook price catalog reads the configured plan LOOKUP KEYS (`allPlanLookupKeys`) to ask Stripe which price ids are plan prices, and re-exports the key-to-tier mapping (`tierForPlanLookupKey`, `TierId` type) for P-3b. It maps Stripe price ids to plan names for the router and resolves no account; it refuses nothing by plan. If it ever calls `check()` / `decide()`, it is a gate and moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planPriceCheck.ts',
      symbols: ['PLAN_STRIPE_PRICES', 'PlanStripePrice', 'TIER_MATRIX', 'TIER_ORDER', 'TierId'],
      why: 'Plan payments P-2b (workplan §3.4, SA-P12): a pure comparison of each tier\'s Stripe price with its DISPLAY price (`TIER_MATRIX.presentation.monthlyPriceUsd`), used by the price scripts and later by the P-3a checkout check. It reads configuration for comparison, resolves no account and refuses nothing by plan.',
    },
    // ── Plan payments P-3a, 2026-10-07 — the plan checkout (SA Q-4, Q-10) ──
    {
      file: 'app/api/business-os/billing/plan/checkout/route.ts',
      symbols: ['TIER_ORDER', 'getEntitlementService', 'resolveAccountId'],
      why: 'Plan payments P-3a (SA Q-4, Q-10), rewritten for P-4.1 (SA Q-4, W-6): the plan checkout route. `TIER_ORDER` builds the body schema (which tier the owner names), `resolveAccountId` is the account seam for the session account, and `getEntitlementService().getSnapshot` feeds the service, which through its snapshot port refuses a SALE: to an account with NO plan row (P-3b cannot apply a payment to one), to free access with no end date (BQ-P10) and of a tier whose `availableToBuy` is off (M-1). It refuses a sale, grants or withholds no capability, so there is no capability to register it under. If it ever calls `check()` / `decide()` or refuses a feature by plan, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planCheckout.ts',
      symbols: ['FreeAccessResolutionLike', 'TierId', 'hasOpenEndedFreeAccess'],
      why: 'Plan payments P-3a (SA Q-4, Q-10), rewritten for P-4.1 (SA Q-4, W-6): the checkout orchestration borrows the `TierId` TYPE for the tier the owner names, and reads `hasOpenEndedFreeAccess` (with its `FreeAccessResolutionLike` port type) over the snapshot it is handed. Through that port it refuses a SALE: on a MISSING plan row (a P-3b precondition), to free access with no end date (BQ-P10), of a tier whose `availableToBuy` is off (M-1, via planCheckoutEligibility.ts), beside a live subscription, or at a price mismatch. A refusal to sell grants or withholds no capability, so there is no capability to register it under, and it calls no `check()` / `decide()`. If it ever does, or refuses a feature by plan, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planCheckoutEligibility.ts',
      symbols: ['INVITE_ISSUANCE_POLICY', 'PLAN_STRIPE_PRICES', 'TIER_MATRIX', 'TIER_ORDER', 'TierId'],
      why: 'Plan payments P-3a (SA-P11, SA Q-10), rewritten for P-4.1 (SA Q-4, W-6), re-checked for P-7b.1a (SA V-10, no new symbol): which tiers an account may BUY. Held by a friend invite: the friend tier only (`INVITE_ISSUANCE_POLICY.account.grantId`, FR-30). Not held: `planPurchaseOffer`, the tiers with a Stripe price (`PLAN_STRIPE_PRICES`, `TIER_ORDER`) whose `TIER_MATRIX.presentation.availableToBuy` is on (M-1), refused to free access with no end date (BQ-P10, a fact it is handed) or beside a live subscription on our record. Paying: `planUpgradeOffer` (P-7b.1a, U-2), the buyable tiers ABOVE the bought tier in `TIER_ORDER`, from our billing record only. It refuses a SALE or an upgrade SALE, grants or withholds no capability, so there is no capability to register it under, and it calls no `check()` / `decide()`. If it ever does, or refuses a feature by plan, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planCheckoutPrice.ts',
      symbols: ['PLAN_STRIPE_PRICES', 'PlanStripePrices', 'TierId'],
      why: 'Plan payments P-3a (SA-P12 b): resolves the tier lookup key (`PLAN_STRIPE_PRICES`) to one Stripe price and compares it with the display price. It compares two prices, resolves no account and refuses nothing by plan; it is the runtime twin of planPriceCheck.ts.',
    },
    // ── Plan payments P-7b.1a, 2026-10-13 — upgrade now (SA V-10) ─────────────
    {
      file: 'lib/business-os/billing/planUpgrade.ts',
      symbols: ['TIER_ORDER', 'TierId'],
      why: 'Plan payments P-7b.1a (workplan §3.2 to §3.4, SA U-2, V-10): the upgrade orchestration borrows the `TierId` TYPE for the tier the owner names and reads `TIER_ORDER` to tell an upgrade (a tier ABOVE the one paid for) from a webhook lag or a mismatch after the fresh Stripe read. It refuses an upgrade SALE (not subscribed, not active, cancelling, pending at Stripe, not an upgrade, price mismatch), grants or withholds no capability, resolves no entitlement and calls no `check()` / `decide()`, so there is no capability to register it under. If it ever does, or refuses a feature by plan, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'app/api/business-os/billing/plan/upgrade/preview/route.ts',
      symbols: ['TIER_ORDER', 'resolveAccountId'],
      why: 'Plan payments P-7b.1a (SA V-10, V-11): the upgrade preview route. `TIER_ORDER` builds the body schema (which tier the owner names) and `resolveAccountId` is the account seam for the session account. It quotes what an upgrade would cost (a read at Stripe) and refuses an upgrade SALE through planUpgrade.ts; it grants or withholds no capability and calls no `check()` / `decide()`. If it ever does, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'app/api/business-os/billing/plan/cancel/route.ts',
      symbols: ['resolveAccountId'],
      why: 'Plan payments P-7a.1 (workplan §4.2, §4.8; SA C-1, TQ-13): the cancel route. `resolveAccountId` is the account seam for the session account (the audit entity id and the `bos_user_id` cross-check). It sets the owner subscription to cancel at the period end through planSubscriptionManage.ts (which imports nothing from this module) and refuses a billing ACTION; it grants or withholds no capability, writes no plan and calls no `check()` / `decide()`. If it ever does, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'app/api/business-os/billing/plan/reactivate/route.ts',
      symbols: ['resolveAccountId'],
      why: 'Plan payments P-7a.1 (workplan §4.2, §4.8; SA C-1, TQ-13): the reactivate route. `resolveAccountId` is the account seam for the session account (the audit entity id and the `bos_user_id` cross-check). It removes a pending cancellation through planSubscriptionManage.ts and refuses a billing ACTION; it grants or withholds no capability, writes no plan and calls no `check()` / `decide()`. If it ever does, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planBillingDocuments.ts',
      symbols: ['TIER_MATRIX'],
      why: 'Plan payments P-7a.2 (workplan §4.4, §4.5; SA C-1, TQ-6): the "Update card" (Stripe portal) and invoice-list orchestration behind the portal and invoices routes. `TIER_MATRIX.presentation` gives the plan LABEL printed on an invoice row (lookup key → tier through the plan price catalog; G5-7: no literal on the screen). Whether the controls are offered is decided by `planCardAndInvoicesOffer` (planManageOffer.ts, import-free) on our billing row; it refuses a billing READ or a portal session, never a capability, writes nothing and calls no `check()` / `decide()`. The two routes import nothing from this module. If it ever does, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'app/api/business-os/billing/plan/upgrade/route.ts',
      symbols: ['TIER_ORDER', 'resolveAccountId'],
      why: 'Plan payments P-7b.1a (SA V-10, V-11): the upgrade confirm route. `TIER_ORDER` builds the body schema and `resolveAccountId` is the account seam for the session account (the audit entity id). It swaps the price on the owner subscription through planUpgrade.ts and refuses an upgrade SALE; the plan changes later from the webhook. It grants or withholds no capability and calls no `check()` / `decide()`. If it ever does, it moves to ENFORCEMENT_POINTS.',
    },
    {
      // Plan payments P-5a.2 (workplan §3.3, §3.5; SA P5-C11, Q-4).
      file: 'lib/business-os/billing/heldPaymentView.ts',
      symbols: ['TIER_MATRIX', 'TierId'],
      why: 'Plan payments P-5a.2 (SA P5-C11, Q-4): the holding screen\'s model reads the plan NAME and monthly PRICE for display from `TIER_MATRIX.presentation` (G5-7: no literal on the screen), and borrows the `TierId` TYPE. Whether Pay is offered is decided by `heldPaymentOffer` in planCheckoutEligibility.ts (invite policy and switches), not here; this file resolves no plan, calls no `check()` / `decide()` and refuses nothing by plan or capability, so it is not a gate. The holding page itself imports nothing from the module.',
    },
    {
      // Plan payments P-4.2 (workplan §3.4, §3.7; SA W-6, W-7).
      file: 'lib/business-os/billing/planPurchaseView.ts',
      symbols: ['FreeAccessEndedByPurchase', 'freeAccessEndedByPurchase', 'getEntitlementMode', 'hasOpenEndedFreeAccess'],
      why: 'Plan payments P-4.2 (SA W-6, W-7): the Settings → Plan purchase view behind the my-plan route. It reads `hasOpenEndedFreeAccess` (BQ-P10) over the snapshot the route already holds, to feed `planPurchaseOffer` the same fact the checkout uses, and `freeAccessEndedByPurchase` (with its `FreeAccessEndedByPurchase` TYPE) to pick the "ends your free trial / free access today" sentence. It DESCRIBES what the checkout would sell, for display; it refuses nothing itself (the checkout route does), grants or withholds no capability, and calls no `check()` / `decide()`, so there is no capability to register it under. P-7b.1b re-check: it also feeds `planUpgradeOffer` (planCheckoutEligibility.ts) from the same billing row, for `purchase.upgrade`; no new entitlements symbol, and the upgrade routes refuse, not this view. If it ever refuses a request or a feature by plan, it moves to ENFORCEMENT_POINTS. P-6a.2 (workplan §5.7, SA Q-5): `getEntitlementMode` is read only to know whether the effective mode is `enforce`, so the Settings line never says "paused" before S-5; it decides wording, never access.',
    },
    {
      file: 'components/test-business-os/PlanCheckoutPanel.tsx',
      symbols: ['TIER_ORDER'],
      why: 'Plan payments P-3a (SA Q-10): the internal /test-business-os Billing panel builds its tier select from `TIER_ORDER`, so the component holds no tier name. It is the demo trigger for the checkout route, displays nothing about a plan and refuses nothing.',
    },
    // ── Finance & business health slice 1a, 2026-10-09 — the admin finance page ─
    {
      file: 'lib/business-os/finance/planGroups.ts',
      symbols: [
        'EntitlementConfig',
        'LifecycleResult',
        'LifecycleState',
        'deriveLifecycle',
        'fromPlanRow',
        'isDormantChampion',
        'isOpenEndedCohort',
        'lifecycleInputs',
        'stateForCohort',
      ],
      why: "Finance & business health slice 1a: classifies each plan row into the admin finance page's six display groups with the lifecycle derivation (`deriveLifecycle(fromPlanRow(row), lifecycleInputs(config), now)`, `stateForCohort`) and the shadow report's own predicates (`isOpenEndedCohort`, `isDormantChampion`), for DISPLAY only. The config arrives as a parameter (SA-WR-4). It never calls check() / decide() and refuses nothing. If it ever does, it is a gate and belongs in ENFORCEMENT_POINTS.",
    },
    {
      file: 'lib/business-os/finance/financeHealthDeps.ts',
      symbols: ['getEntitlementConfig'],
      why: 'Finance & business health slice 1a (SA-WR-4): the production wiring of the admin finance page reads the entitlement config once and hands it to the pure classifier as a parameter. It resolves no account, reads no snapshot and refuses nothing. If it ever calls check() / decide(), it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Plan payments P-8a.1, 2026-10-18 — the admin Subscriptions page ─────
    {
      file: 'lib/admin/billing/subscriptionsView.ts',
      symbols: [
        'EntitlementConfig',
        'LifecycleResult',
        'deriveLifecycle',
        'fromPlanRow',
        'lifecycleInputs',
        'planLabel',
        'planMonthlyPriceUsd',
      ],
      why: "Plan payments P-8a.1 (SA-WP-P8a): builds the admin Subscriptions list for DISPLAY only. Grace and paused come from `deriveLifecycle(fromPlanRow(row), lifecycleInputs(config), now)`, the same call the Finance classifier makes; plan names from `planLabel`; each tier's monthly list price from `planMonthlyPriceUsd`, for MRR. The config arrives as a parameter. It never calls check() / decide() and refuses nothing. If it ever does, it is a gate and belongs in ENFORCEMENT_POINTS.",
    },
    {
      file: 'lib/admin/billing/subscriptionsDeps.ts',
      symbols: ['EntitlementConfig', 'getEntitlementConfig'],
      why: 'Plan payments P-8a.1: the production wiring of the admin Subscriptions page reads the entitlement config once and hands it to the pure builder as a parameter. It resolves no account, reads no snapshot and refuses nothing. If it ever calls check() / decide(), it is a gate and belongs in ENFORCEMENT_POINTS.',
    },
    // ── Money MK-4, 2026-10-19 — MRR now in the admin Finance payload ───────
    {
      file: 'lib/admin/billing/financeMrr.ts',
      symbols: ['EntitlementConfig', 'getEntitlementConfig'],
      why: "Money MK-4 (KPI restructure review SA-2): the admin finance route's MRR wiring reads the entitlement config once and hands it to `subscriptionsMrr` (the Subscriptions list's own MRR rule) as a parameter, for each tier's monthly list price. For DISPLAY only: it resolves no account's plan, reads no snapshot and refuses nothing. If it ever calls check() / decide(), it is a gate and belongs in ENFORCEMENT_POINTS.",
    },
    // ── Plan payments P-8a.2, 2026-10-18 — the billing panel in the Businesses drawer ─
    {
      file: 'lib/admin/billing/billingPanelView.ts',
      symbols: ['EntitlementConfig', 'deriveLifecycle', 'fromPlanRow', 'lifecycleInputs', 'planLabel'],
      why: "Plan payments P-8a.2 (SA-WP-P8a): builds one account's admin billing panel for DISPLAY only: the plan row's lifecycle state with `deriveLifecycle(fromPlanRow(row), lifecycleInputs(config), now)`, as the Subscriptions list does, and plan names from `planLabel`. The config arrives as a parameter. It never calls check() / decide() and refuses nothing. If it ever does, it is a gate and belongs in ENFORCEMENT_POINTS.",
    },
    {
      file: 'app/api/admin/business-os/billing/accounts/[accountId]/route.ts',
      symbols: ['getEntitlementConfig', 'isBusinessOsTenant'],
      why: 'Plan payments P-8a.2: the admin billing panel route asks whether the account is a Business OS tenant (the same check as the summary route, tenant-isolation-guard order) and reads the config once for the pure builder. Read-only; it refuses no capability and calls no check() / decide().',
    },
    // ── Account deletion lifecycle D3.1 / SX-2b, 2026-10-27 — the after-plan move ──
    {
      file: 'lib/business-os/billing/afterPlanMove.ts',
      symbols: ['AFTER_PLAN', 'AfterPlanConfig', 'AfterPlanSkip', 'EntitlementConfig', 'LifecycleInputs', 'RecordPlanChangeInput', 'afterPlanAccount', 'fromPlanRow', 'isGrantableCohort'],
      why: 'Account deletion lifecycle D3.1 / SX-2b (workplan §6.2; SA S-6, DR-11): WRITES the after-plan move from the webhook `customer.subscription.deleted` (an owner-started end). It applies the one after-plan rule (`afterPlanAccount`, with `fromPlanRow`, its `AfterPlanSkip` and `LifecycleInputs` types) to the configured cohort (`AFTER_PLAN`, `AfterPlanConfig`), checks the cohort is grantable (`isGrantableCohort`, GR-1, a config check, never a refusal by plan), and records the change through a `RecordPlanChangeInput` port; `EntitlementConfig` types its config port. It answers a Stripe event, refuses no request by plan or capability and calls no `check()` / `decide()`, so it is not a gate. If it ever refuses a feature by plan, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/afterPlanMoveDeps.ts',
      symbols: ['getEntitlementConfig', 'recordPlanChange'],
      why: 'Account deletion lifecycle D3.1 / SX-2b (workplan §6.2, §6.3; SA S-9): the production wiring of the after-plan move. It hands the use case `getEntitlementConfig` (the configured cohorts and lifecycle) and `recordPlanChange` (audit + flush + cache invalidation after the move was written), as planBillingHandler.ts does for the payment apply. It refuses nothing by plan or capability and calls no `check()` / `decide()`, so it is not a gate.',
    },
    // ── Account deletion lifecycle D4a / SX-3, 2026-10-28 — the plan cancel emails ──
    {
      file: 'lib/business-os/billing/planCancelEmail.ts',
      symbols: ['PlanEndingView'],
      why: 'Account deletion lifecycle D4a / SX-3 (workplan §3.2; SA S-16): the plan cancel / ended-now email composer borrows the `PlanEndingView` TYPE for its view port, so the email states the same "after that" rule as the Cancel drawer (C-9). It sends a courtesy email after a cancel or keep by the owner; it refuses nothing, grants nothing and calls no `check()` / `decide()`. If it ever imports a value from the module, it is being asked to gate and this suite says so.',
    },
    {
      file: 'lib/business-os/billing/planCancelEmailDeps.ts',
      symbols: ['readPlanEndingView'],
      why: 'Account deletion lifecycle D4a / SX-3 (workplan §3.2; SA S-16): the production wiring of the plan cancel emails. `readPlanEndingView` is the display-only view the drawer uses of what the account has once the paid period ends, read for the "after that" paragraph of the email, on the account the route already resolved through the seam (`resolveAccountId(user.id)`). D4b (SX-3 part 2): the same view is read for the plan-ends reminder email, on the claimed billing row\'s account (its `user_id`, never input). It refuses nothing by plan or capability and calls no `check()` / `decide()`, so it is not a gate.',
    },
    // ── Plan payments P-3b.2, 2026-10-07 — the webhook plan handler ─────────
    {
      file: 'lib/business-os/billing/planBillingHandler.ts',
      symbols: ['getEntitlementConfig', 'recordPlanChange'],
      why: 'Plan payments P-3b.2 (workplan §3.1): the webhook `plan` flow handler WIRES the production ports: `getEntitlementConfig` (read by the apply use case for the configured tiers and the matrix version) and `recordPlanChange` (audit + flush + cache invalidation AFTER a payment was applied, SA-P3 c). It answers a Stripe event; it refuses no request by plan or capability and calls no `check()` / `decide()`, so it is not a gate.',
    },
    {
      file: 'lib/business-os/billing/planPaymentApply.ts',
      symbols: ['EntitlementConfig', 'RecordPlanChangeInput', 'resolveAccountId', 'tierIsConfigured'],
      why: 'Plan payments P-3b.2 (workplan §3.2, §3.3): applies a PAID Stripe plan invoice. `resolveAccountId` is the account seam for the id taken from our billing row (SR-8); `tierIsConfigured` refuses to WRITE a tier the config does not define (RC-1, a data-integrity refusal of a payment, not a refusal of a request by plan); the two TYPES describe its ports. It calls no `check()` / `decide()` and gates no feature. If it ever does, it moves to ENFORCEMENT_POINTS.',
    },
    {
      file: 'lib/business-os/billing/planSubscriptionMirror.ts',
      symbols: ['RecordPlanChangeInput', 'resolveAccountId'],
      why: 'Plan payments P-6a.2 (workplan §5.5, SA C-4): on `customer.subscription.deleted` it records the `subscription_ended` money history row and the BOS_BILLING_SUBSCRIPTION_ENDED audit. `resolveAccountId` is the account seam for the id taken from our billing row (SR-8); `RecordPlanChangeInput` is the TYPE of its audit port. It writes no plan row, invalidates nothing, calls no `check()` / `decide()` and refuses nothing by plan; on an owner-ended `.deleted` it hands off to the after-plan port (`afterPlanMove.ts`, registered separately, D3.1 / SX-2b).',
    },
    {
      file: 'lib/business-os/issue-reports/issueReportPlanLabel.ts',
      symbols: ['getEntitlementConfig', 'getEntitlementService', 'planLabel', 'resolveAccountId'],
      why: 'Issue reporting user side (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-9, SA Q-S1): display of the plan name in a support report; never refuses anything. It reads the account snapshot (`getEntitlementService().getSnapshot` through `resolveAccountId`) and names its basis with `planLabel` / `getEntitlementConfig`, so the report says which plan the account was on. It calls no `check()` / `decide()`, grants nothing, and a failed read only leaves the plan out of the report.',
    },
    {
      file: 'lib/business-os/billing/readPaymentNotice.ts',
      symbols: ['getEntitlementConfig', 'getEntitlementMode', 'getEntitlementService', 'planLabel', 'resolveAccountId'],
      why: 'Plan payments P-6a.2 (workplan §5.6, SA C-13): the owner payment banner read for the Business OS layout. It reads the session account snapshot (`getEntitlementService` through `resolveAccountId`) for the lifecycle state and grace end, `getEntitlementMode` only to know whether the effective mode is `enforce` (no "paused" wording before S-5, SA Q-5), and `planLabel` / `getEntitlementConfig` for the plan name. DISPLAY ONLY, like readPlanBadge: it refuses nothing, grants nothing and calls no `check()` / `decide()`.',
    },
    {
      file: 'app/api/business-os/account/delete/route.ts',
      symbols: ['resolveAccountId'],
      why: 'Account deletion DL-1b / D6 (workplan BUSINESS_OS_DELETION_DL1B_WORKPLAN.md §12 G-4): the deletion REQUEST route resolves the session account through the seam for the one "don\'t renew" engine call (its `bos_user_id` cross-check). It refuses nothing by plan: its refusals come from the closure, billing and cleanup-check facts, and it calls no `check()` / `decide()`.',
    },
    {
      file: 'app/api/business-os/account/keep/route.ts',
      symbols: ['resolveAccountId'],
      why: 'Account deletion DL-1b / D6 (workplan §12 G-4): the Keep route resolves the session account through the seam for the engine\'s reactivate (`origin: deletion_keep`). It refuses nothing by plan: its refusals come from the closure row only, and it calls no `check()` / `decide()`.',
    },
    {
      file: 'lib/business-os/account-deletion/closureTimelineDeps.ts',
      symbols: ['readPlanEndingView', 'resolveAccountId'],
      why: 'Account deletion DL-2b (workplan BUSINESS_OS_DELETION_DL2_WORKPLAN.md §6.1, SA W-15): the deletion pre-check\'s "What happens next" read. `readPlanEndingView` (through the `resolveAccountId` seam) names the plan the account is on between its paid period end and the lock date, for the drawer\'s words only. DISPLAY ONLY: it refuses nothing, grants nothing, writes nothing and calls no `check()` / `decide()`; a failure only makes the line say "unknown". The deletion-check route imports this file, not the module.',
    },
  ];

  /** Every symbol a file imports from the entitlements module. */
  function entitlementImports(relative: string): string[] {
    return entitlementImportsOf(codeOf(read(relative)));
  }

  /**
   * The symbols one piece of (comment-free) source imports from the module.
   * Plan payments P-7b.1a (P-4.1 follow-up F-B): an inline `type` modifier
   * (`import { a, type B }`) is stripped, so the entry lists `B`, the same
   * name a separate `import type { B }` line gives. A type still counts: the
   * guard records every symbol, type or value, by name.
   */
  function entitlementImportsOf(code: string): string[] {
    const found = new Set<string>();

    // `import { a, b as c } from '…/business-os/entitlements/…'`, across lines.
    for (const match of code.matchAll(
      /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"][^'"]*business-os\/entitlements\/[^'"]*['"]/g
    )) {
      for (const part of match[1].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
        if (name) found.add(name);
      }
    }

    // `import X from` and `import * as X from`, which would otherwise be
    // invisible to the rule above.
    for (const match of code.matchAll(
      /import\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\}\s*)?from\s*['"][^'"]*business-os\/entitlements\/[^'"]*['"]/g
    )) {
      found.add(match[1]);
    }

    return [...found].sort();
  }

  it('F-B: the symbol reader strips an inline `type` modifier, aliases included', () => {
    expect(
      entitlementImportsOf(
        "import { TIER_ORDER, type TierId, type Labels as L } from '@/lib/business-os/entitlements/config/tierMatrix';"
      )
    ).toEqual(['Labels', 'TIER_ORDER', 'TierId']);
    // The same names as the separate-line spelling P-4.1 used as a workaround.
    expect(
      entitlementImportsOf(
        "import { TIER_ORDER } from '@/lib/business-os/entitlements/config/tierMatrix';\nimport type { TierId } from '@/lib/business-os/entitlements/config/tierMatrix';"
      )
    ).toEqual(['TIER_ORDER', 'TierId']);
    // A name that merely starts with "type" is not a modifier.
    expect(entitlementImportsOf("import { typeOfThing } from '@/lib/business-os/entitlements/x';")).toEqual(['typeOfThing']);
  });

  it('finds every file that reaches the entitlements module, and each is accounted for', () => {
    const importers = files.filter((relative) => ENTITLEMENT_IMPORT.test(codeOf(read(relative))));

    // Non-vacuity: the four admin routes import it today, so a scan finding
    // nothing would mean the regex stopped matching rather than that the
    // product stopped asking.
    expect(importers.length).toBeGreaterThanOrEqual(4);

    const unaccounted = importers.filter(
      (relative) =>
        !KNOWN_NON_GATE_IMPORTERS.some((entry) => entry.file === relative) &&
        !Object.values(ENFORCEMENT_POINTS).some((gateFiles) => gateFiles.includes(relative))
    );

    // A gate added in Slice 2 lands here whether or not it writes the id as a
    // literal, which is the property the marker depends on.
    expect(unaccounted).toEqual([]);
  });

  it.each(KNOWN_NON_GATE_IMPORTERS.map((entry) => [entry.file, entry.why] as const))(
    '%s still imports the module, for the reason recorded',
    (file, why) => {
      expect(ENTITLEMENT_IMPORT.test(codeOf(read(file)))).toBe(true);
      expect(why.length).toBeGreaterThan(30);
    }
  );

  it.each(KNOWN_NON_GATE_IMPORTERS.map((entry) => [entry.file, entry.symbols] as const))(
    '%s imports exactly the symbols its exemption allows',
    (file, symbols) => {
      // The assertion QA's mutation defeats if it is a denylist: a gate must
      // reach the resolver through SOME symbol, and none of these is one it can
      // be reached through. An extra import fails here, by name, until somebody
      // decides whether it is a gate.
      expect(entitlementImports(file)).toEqual([...symbols].sort());
    }
  );

  it('the symbol reader sees the shapes an import can take', () => {
    // Non-vacuity: a reader that silently returned [] would make every
    // assertion above pass on a file full of gates.
    expect(entitlementImports('app/api/business-os/chat-v4/route.ts')).toEqual(['shadowChatPlan']);
    expect(
      entitlementImports('app/api/admin/business-os/entitlements/accounts/[accountId]/route.ts').length
    ).toBeGreaterThan(5);
  });

  it('the import rule would catch a gate that writes no literal', () => {
    // The negative control, as the real thing would look. Both spellings, since
    // an alias and a relative path reach the same module.
    const aliased = "import { decide } from '@/lib/business-os/entitlements/decide';";
    const relative = "import { decide } from '../../lib/business-os/entitlements/decide';";
    const unrelated = "import { thing } from '@/lib/business-os/crm/contacts';";

    expect(ENTITLEMENT_IMPORT.test(aliased)).toBe(true);
    expect(ENTITLEMENT_IMPORT.test(relative)).toBe(true);
    expect(ENTITLEMENT_IMPORT.test(unrelated)).toBe(false);
  });

  it.each(KNOWN_NON_GATES.map((entry) => [entry.file, entry.capability, entry.why] as const))(
    '%s still names %s for the reason recorded',
    (file, capability, why) => {
      // The ratchet: an exemption that no longer applies must be removed, not
      // left behind to hide the next real hit in that file.
      expect(codeOf(read(file))).toContain(`'${capability}'`);
      expect(why.length).toBeGreaterThan(30);
    }
  );
});

describe('what the page reads', () => {
  it('reports no gate for every capability today, because none is built', () => {
    // Slice 1 resolves and records; it refuses nothing. If this ever starts
    // failing it is good news, and the page updates itself.
    for (const capability of CAPABILITY_IDS) {
      expect({ capability, gated: hasEnforcementPoint(capability) }).toEqual({
        capability,
        gated: false,
      });
    }
  });

  it('is total: an unknown capability is simply not gated, never a crash', () => {
    expect(hasEnforcementPoint('chat.telepathy')).toBe(false);
  });

  it('would report a gate the moment one is registered — through the real function', () => {
    // QA NEW-6: this used to build a record and assert its own array was
    // non-empty, never calling `hasEnforcementPoint` at all. It reduced to
    // `expect(true).toBe(true)` while reading as coverage of the mechanism.
    const registered: Record<string, readonly string[]> = {
      // A fabricated record, not a real registration: any path serves. Named
      // after the live route since 2026-12-09, when chat v1's route was
      // deleted, so a reader does not go looking for a file that is gone.
      'chat.access': ['app/api/business-os/chat-v4/route.ts'],
    };

    expect(hasEnforcementPoint('chat.access', registered)).toBe(true);
    expect(hasEnforcementPoint('crm.core', registered)).toBe(false);
    // An entry with no files is not a gate: the page must not clear its marker
    // because somebody wrote the key and nothing else.
    expect(hasEnforcementPoint('chat.access', { 'chat.access': [] })).toBe(false);
  });
});

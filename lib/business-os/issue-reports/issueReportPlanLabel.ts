// lib/business-os/issue-reports/issueReportPlanLabel.ts
//
// Business OS "Report an issue", M2 context: the plan NAME stamped on a report
// (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-9;
// SA Q-S1; requirement §4.1 "Plan: plan name only", CR-16).
//
// Not `readPlanBadge`: that answers only for a Founding Partner champion and
// is null for every other account (F-10). This reads the account's snapshot
// (`getSnapshot`, never `check` / `decide`) and names its basis with
// `planLabel`, as `readPaymentNotice` does.
//
// DISPLAY ONLY, NOT A GATE: it refuses nothing, grants nothing and calls no
// check. Registered in KNOWN_NON_GATE_IMPORTERS
// (lib/business-os/entitlements/__tests__/enforcementPoints.test.ts).
//
// Never throws: a failed read is `{ ok: false }`, and the route then leaves
// the plan out of the context (unknown), never null (SA RC-8).
//
// SERVER-ONLY. No backslash appears in this file: lib/ is scanned by Tailwind.

import 'server-only';

import { resolveAccountId } from '@/lib/business-os/entitlements/account';
import { getEntitlementService } from '@/lib/business-os/entitlements/EntitlementService';
import { planLabel } from '@/lib/business-os/entitlements/planPresentation';
import { getEntitlementConfig } from '@/lib/business-os/entitlements/source';

export type IssueReportPlanRead = { ok: true; label: string | null } | { ok: false };

/** The seams, injectable for tests. */
export interface IssueReportPlanDeps {
  basisOf?: (userId: string) => Promise<{ kind: 'tier'; tier: string } | { kind: 'cohort'; cohort: string } | { kind: 'none' } | null>;
  label?: (planId: string) => string;
}

async function defaultBasisOf(userId: string) {
  const snapshot = await getEntitlementService().getSnapshot(resolveAccountId(userId));
  return snapshot.resolution ? snapshot.resolution.basis : null;
}

/** The plan name of the account, in English (the report is read by our team), or null when there is none. */
export async function readIssueReportPlanLabel(userId: string, deps: IssueReportPlanDeps = {}): Promise<IssueReportPlanRead> {
  try {
    const basis = await (deps.basisOf ?? defaultBasisOf)(userId);
    if (!basis || basis.kind === 'none') return { ok: true, label: null };
    const label = deps.label ?? ((planId: string) => planLabel(getEntitlementConfig(), planId));
    const planId = basis.kind === 'tier' ? basis.tier : basis.cohort;
    const name = label(planId);
    return { ok: true, label: typeof name === 'string' && name.trim() !== '' ? name.trim() : null };
  } catch {
    return { ok: false };
  }
}

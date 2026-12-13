/**
 * The plan name on a report (user side workplan D-9, SA Q-S1): display only,
 * never throws, a failed read is { ok: false } (left out, RC-8).
 */

jest.mock('@/lib/business-os/entitlements/account', () => ({ resolveAccountId: (id: string) => id }));
jest.mock('@/lib/business-os/entitlements/EntitlementService', () => ({ getEntitlementService: jest.fn() }));
jest.mock('@/lib/business-os/entitlements/planPresentation', () => ({ planLabel: jest.fn() }));
jest.mock('@/lib/business-os/entitlements/source', () => ({ getEntitlementConfig: jest.fn() }));

import { readIssueReportPlanLabel } from '../issueReportPlanLabel';

const USER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
// Invented plan ids (FR-12: real tier names live only in the entitlements config).
const label = (id: string) => ({ 'tier-x': 'Plan X', 'cohort-y': 'Cohort Y' })[id] ?? id;

describe('readIssueReportPlanLabel', () => {
  it.each([
    [{ kind: 'tier', tier: 'tier-x' }, 'Plan X'],
    [{ kind: 'cohort', cohort: 'cohort-y' }, 'Cohort Y'],
    [{ kind: 'none' }, null],
    [null, null],
  ])('basis %j: label %p', async (basis, expected) => {
    await expect(readIssueReportPlanLabel(USER, { basisOf: async () => basis as never, label })).resolves.toEqual({ ok: true, label: expected });
  });

  it('a thrown read is { ok: false }, never a throw', async () => {
    await expect(
      readIssueReportPlanLabel(USER, {
        basisOf: async () => {
          throw new Error('snapshot failed');
        },
        label,
      }),
    ).resolves.toEqual({ ok: false });
  });

  it('a blank label is null', async () => {
    await expect(readIssueReportPlanLabel(USER, { basisOf: async () => ({ kind: 'tier', tier: 'x' }), label: () => '  ' })).resolves.toEqual({ ok: true, label: null });
  });
});

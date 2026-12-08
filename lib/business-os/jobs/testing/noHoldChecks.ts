/**
 * The hold-check registry with no check in it, for the gate tests that are
 * about ownership and the claim, not about the A3 checks (Learning Loop Phase
 * A slice 8).
 *
 * From slice 8 the money jobs (`invoice_chase`, `quote_follow_up`) run the two
 * A3 checks, which read paid-invoice history and paid-before through
 * repositories. A test written before slice 8 that drives the real gate for a
 * money job would otherwise reach those reads (the network, G8) and be held.
 * It mocks the registry with this instead:
 *
 *   jest.mock('@/lib/business-os/jobs/holdChecks', () =>
 *     jest.requireActual('@/lib/business-os/jobs/testing/noHoldChecks').noHoldChecksModule()
 *   );
 *
 * The checks themselves are proven in `jobs/__tests__/sendChecks.test.ts`,
 * `perSenderHolds.test.ts`, `currencyNeverMixed.test.ts`, `bothReasons.test.ts`
 * and `inputsStored.test.ts`. Not a test file: outside `__tests__`, so Jest
 * never runs it on its own.
 */

export function noHoldChecksModule() {
  const actual = jest.requireActual('@/lib/business-os/jobs/holdChecks') as typeof import('../holdChecks');
  return {
    HOLD_DAYS: actual.HOLD_DAYS,
    HOLD_CHECKS: {},
    moneyCheck: jest.fn(async () => ({ reasons: [], inputs: {} })),
    runHoldChecks: jest.fn(async () => ({ reasons: [], inputs: {} })),
    holdReasonsFor: jest.fn(async () => []),
  };
}

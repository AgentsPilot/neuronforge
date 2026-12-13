/**
 * Money fix B #7b (audit R-6): the stop-plan dialog sends ONE request id per
 * opening, so a double submit or a retry after a timeout replays the refund
 * instead of paying a partial amount out twice. Source guard: the wiring is
 * UI, and the server half is tested in `lib/payments/__tests__/cancelPlan.test.ts`.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const modal = readFileSync(join(process.cwd(), 'components/payments/CancelPlanModal.tsx'), 'utf8');

describe('CancelPlanModal request id', () => {
  it('keeps the id in a ref, made once per opening', () => {
    expect(modal).toMatch(/const requestId = useRef<string>\(''\)/);
    expect(modal).toMatch(/if \(isOpen && !requestId\.current\)/);
  });

  it('clears it on close, so the next opening is a new decision', () => {
    expect(modal).toMatch(/if \(!isOpen\) requestId\.current = ''/);
  });

  it('sends it to the plans route, the one that can refund', () => {
    const plansCall = modal.slice(modal.indexOf('/api/payments/plans/'));
    expect(plansCall.slice(0, 900)).toMatch(/client_request_id: requestId\.current/);
  });

  it('the hook sits above the early return, as hooks must', () => {
    expect(modal.indexOf("useRef<string>('')")).toBeGreaterThan(-1);
    expect(modal.indexOf("useRef<string>('')")).toBeLessThan(modal.indexOf('if (!isOpen) return null;'));
  });
});

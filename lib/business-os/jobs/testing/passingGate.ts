/**
 * A pre-send gate that lets every send through, for the older tests of the
 * send functions (Learning Loop Phase A slice 5a).
 *
 * Those tests are about what a send function does once it may send: the
 * settled check, the cooldown, the statement, the template. The gate's own
 * decisions are proven in `jobs/__tests__/preSendGate.test.ts`. So they mock
 * the gate module with this:
 *
 *   jest.mock('@/lib/business-os/jobs/preSendGate', () =>
 *     jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
 *   );
 *
 * `owner` for an owner sender, `refuse owned_by:` for an advisor INVOICE chase
 * (as the real gate, CR5a-1, W-Q11), `pass` for everyone else (in 5b the
 * advisor's nudge and booking reminder pass where nobody automatic owns the
 * job, which is the case these older tests set up), a fixed decision id,
 * and the real `mayProceed`, `refusalReason` and `isDefiniteRejection`, so the
 * caller's branches read exactly as in production. Not a test file: outside
 * `__tests__`, so Jest never runs it on its own.
 */

export function passingGateModule() {
  const actual = jest.requireActual('@/lib/business-os/jobs/preSendGate') as typeof import('../preSendGate');
  return {
    ...actual,
    preSendGate: jest.fn(async (input: { sender: string; jobId?: string }) =>
      /* Never pass what the real gate refuses (SA CR5a-1): the advisor never
         owns the invoice job (W-Q11, S5a-D1), so its chase is refused, as in
         production. */
      input.sender.startsWith('advisor:') && input.jobId === 'invoice_chase'
        ? { verdict: 'refuse', decisionId: 'decision-test', reasons: ['owned_by:chaser:chase_invoices'], defer: false }
        : { verdict: input.sender === 'owner' ? 'owner' : 'pass', decisionId: 'decision-test', reasons: [], defer: false }
    ),
    recordSendFailed: jest.fn(async () => undefined),
    supersedeAfterOwnerSend: jest.fn(async () => undefined),
  };
}

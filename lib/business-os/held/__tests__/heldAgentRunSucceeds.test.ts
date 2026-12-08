/**
 * An agent run whose send was held finishes as SUCCESSFUL, with the held
 * count visible (Learning Loop Phase A slice 7, A2-R3).
 *
 * A run that reports failure for doing the right thing teaches the owner to
 * switch the agent off. So the two money agents' verbs (`invoices.remind` for
 * `chase_overdue_invoices`, `proposals.remind` for `follow_up_stalled_deals`)
 * return data, never an error, when the send function answers `held`, and the
 * row says `held: true` so the run's output counts it.
 *
 * The send functions and the run identity are stubbed: no test here reaches
 * the network (G8).
 */

const sendInvoiceChase = jest.fn();
const sendQuoteReminder = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/services/InsightActionDispatchService', () => ({
  sendInvoiceChase: (...a: unknown[]) => sendInvoiceChase(...a),
}));
jest.mock('@/lib/services/ProposalSendService', () => ({
  sendQuoteReminder: (...a: unknown[]) => sendQuoteReminder(...a),
  sendProposal: jest.fn(),
}));
jest.mock('@/lib/business-os/jobs/senderForRun', () => ({
  senderForRun: async (run: { consumer?: string; agentId?: string }) =>
    run.consumer === 'kernel' ? `agent:${run.agentId}` : 'owner',
}));

import { executeMutate } from '@/lib/business-os/bizql/mutate/MutateExecutor';
import type { MutateQuery } from '@/lib/business-os/bizql/types';

const USER = '11111111-1111-1111-1111-111111111111';
const INVOICE = '22222222-2222-2222-2222-222222222222';
const QUOTE = '33333333-3333-3333-3333-333333333333';

beforeEach(() => jest.clearAllMocks());

describe('a held agent send is a successful run', () => {
  it('chase_overdue_invoices: invoices.remind returns the held row as data', async () => {
    sendInvoiceChase.mockResolvedValue({ sent: false, skipped: true, held: true, reason: 'held_for_approval', decisionId: 'd-1' });

    const result = await executeMutate(
      { op: 'mutate', entity: 'invoices', action: 'remind', target: { id: INVOICE } } as MutateQuery,
      { userId: USER, consumer: 'kernel', agentId: 'chase_overdue_invoices' } as never
    );

    expect(result.applied).toBe(true);
    expect(result.row).toEqual({ chased: false, skipped: true, invoiceId: INVOICE, reason: 'held_for_approval', held: true });
    expect(sendInvoiceChase).toHaveBeenCalledWith(
      INVOICE,
      USER,
      undefined,
      expect.objectContaining({ sender: 'agent:chase_overdue_invoices' })
    );
  });

  it('follow_up_stalled_deals: proposals.remind returns the held row as data', async () => {
    sendQuoteReminder.mockResolvedValue({ ok: false, skipped: true, held: true, reason: 'held_for_approval' });

    const result = await executeMutate(
      { op: 'mutate', entity: 'proposals', action: 'remind', target: { id: QUOTE } } as MutateQuery,
      { userId: USER, consumer: 'kernel', agentId: 'follow_up_stalled_deals' } as never
    );

    expect(result.applied).toBe(true);
    expect(result.row).toEqual({ reminded: false, skipped: true, proposalId: QUOTE, reason: 'held_for_approval', held: true });
  });

  it('a refusal that is not a hold carries no held flag (the count stays honest)', async () => {
    sendInvoiceChase.mockResolvedValue({ sent: false, skipped: true, reason: 'owned_by:chaser:chase_invoices' });

    const result = await executeMutate(
      { op: 'mutate', entity: 'invoices', action: 'remind', target: { id: INVOICE } } as MutateQuery,
      { userId: USER, consumer: 'kernel', agentId: 'chase_overdue_invoices' } as never
    );

    expect(result.row).toEqual({ chased: false, skipped: true, invoiceId: INVOICE, reason: 'owned_by:chaser:chase_invoices' });
  });
});

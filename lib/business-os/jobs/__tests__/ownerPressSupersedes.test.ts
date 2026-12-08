/**
 * The owner path supersedes only AFTER the owner's send succeeded (J-R8, SA
 * SR-6, workplan §2.2, Learning Loop Phase A slice 5a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Insert the `owner` decision, send, and only then close what the automatic
 * senders had queued for the same job and entity as `sent_by_owner`. On a
 * definite failure, release the claim and supersede nothing, so the automatic
 * sender still owns the job and can cover for the press that failed.
 *
 * Read from the source, per shared send function and per owner route: the
 * supersede call sits after the success check and only on the owner branch.
 * The derivation of WHICH rows it closes is proven in `preSendGate.test.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

describe('each shared send function supersedes after success, on the owner branch only', () => {
  it.each([
    ['lib/services/InsightActionDispatchService.ts', 'const outcome = outcomeFromSend(sendResult);', "if (outcome.sent && options.sender === 'owner') {"],
    ['lib/services/ProposalSendService.ts', "if (!result.sent) {\n    log.error({ error: result.error }, 'Quote reminder not sent');", "if (options.sender === 'owner') {\n    await supersedeAfterOwnerSend({ userId, jobId: 'quote_follow_up'"],
    ['lib/services/ProposalSendService.ts', "log.info('Proposal sent');", "if (options.sender === 'owner') {\n    await supersedeAfterOwnerSend({ userId, jobId: 'quote_first_send'"],
    ['lib/services/InvoiceDeliveryService.ts', "CRM activity logging failed (non-blocking)", "if (params.sender === 'owner') {\n    await supersedeAfterOwnerSend({ userId, jobId: 'invoice_delivery'"],
  ])('%s', (file, successPoint, ownerBranch) => {
    const text = read(file);
    const success = text.indexOf(successPoint);
    const supersede = text.indexOf(ownerBranch);
    expect(success).toBeGreaterThan(-1);
    expect(supersede).toBeGreaterThan(success);
  });

  it('a definite failure releases the claim before anything is superseded (W-Q5)', () => {
    const chase = read('lib/services/InsightActionDispatchService.ts');
    const release = chase.indexOf('if (!sendResult.sent && isDefiniteRejection(sendResult)) await recordSendFailed(gate, userId);');
    expect(release).toBeGreaterThan(-1);
    expect(release).toBeLessThan(chase.indexOf("if (outcome.sent && options.sender === 'owner') {"));
    const quote = read('lib/services/ProposalSendService.ts');
    expect(quote).toContain('if (isDefiniteRejection(result)) await recordSendFailed(gate, userId);');
  });
});

describe('each owner route sends as the owner and reads its job from the one action map (S4-D1)', () => {
  it.each([
    ['app/api/payments/invoices/[id]/chase/route.ts', "jobForNeedsYouAction('chase_payment')"],
    ['app/api/business-os/proposals/[id]/remind/route.ts', "jobForNeedsYouAction('chase_quote')"],
    ['app/api/business-os/proposals/[id]/extend/route.ts', "jobForNeedsYouAction('extend_quote')"],
    ['app/api/business-os/proposals/[id]/send/route.ts', "jobForNeedsYouAction('send_quote')"],
  ])('%s', (file, mapRead) => {
    const text = read(file);
    expect(text).toContain(mapRead);
    expect(text).toContain("sender: 'owner',");
    expect(text).not.toMatch(/jobId: '(invoice_chase|quote_follow_up|quote_first_send)'/);
  });

  it('the invoice send route is the owner too (S-6)', () => {
    expect(read('app/api/payments/invoices/[id]/send/route.ts')).toContain("sender: 'owner',");
  });
});

describe('the recordManualSend order fix (§2.2)', () => {
  it('the intake press closes the queued chase only after its own send succeeded', () => {
    const route = read('app/api/scheduling/bookings/[id]/intake/route.ts');
    const failedReturn = route.indexOf("if (!emailResult.sent) {");
    const supersede = route.indexOf('await supersedeAfterOwnerSend({ userId: user.id, jobId: pressJob, entityId: bookingId, decisionId: null });');
    expect(failedReturn).toBeGreaterThan(-1);
    expect(supersede).toBeGreaterThan(failedReturn);
    expect(supersede).toBeGreaterThan(route.indexOf('await leadResponseRepository.recordManualSend({'));
  });

  it('recordManualSend itself is unchanged: still ignores a duplicate', () => {
    const repo = read('lib/repositories/LeadResponseRepository.ts');
    expect(repo).toContain("{ onConflict: 'kind,contact_id,entity_id', ignoreDuplicates: true }");
  });

  it('supersedePending touches pending rows only, user-scoped', () => {
    const repo = read('lib/repositories/LeadResponseRepository.ts');
    const fn = repo.slice(repo.indexOf('async supersedePending('), repo.indexOf('async markFailed('));
    expect(fn).toContain(".eq('user_id', params.userId)");
    expect(fn).toContain(".eq('status', 'pending')");
    expect(fn).toContain("skip_reason: 'sent_by_owner'");
  });
});

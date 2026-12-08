/**
 * The 5b senders keep the two promises 5a made (Learning Loop Phase A slice
 * 5b, J-R8, SA SR-6, SR-11, W-Q5, §2.2).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *   owner press   recorded, sent, and only THEN the queued automatic rows for
 *                 the same job and entity close `sent_by_owner`
 *   deferral      the gate could not tell who handles it: nothing is sent,
 *                 nothing is closed, no attempt is spent; a sender with no
 *                 queue row "defers" by not stamping, so its next run asks
 *   release       a definite rejection releases the claim (W-Q5)
 *
 * Read from the source, per shared send function: the order is the promise.
 * The decisions themselves are proven in `crossSender5b.test.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

function slice(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  expect(start).toBeGreaterThan(-1);
  const end = text.indexOf(to, start + from.length);
  return text.slice(start, end === -1 ? undefined : end);
}

describe('owner presses supersede only after their own send succeeded (SR-6)', () => {
  it.each([
    ['lib/services/LeadBookingLinkService.ts', 'export async function sendBookingLink(', 'const result = await sendEmail({', "if (options.sender === 'owner') {"],
    ['lib/services/BookingEmailService.ts', 'static async sendIntakeFormRequest(', 'const result = await sendEmail({', "if (gate && result.sent && options.sender === 'owner' && intakeJob === 'intake_chase') {"],
    ['lib/business-os/receptionist/sendPortalDoor.ts', 'export async function sendPortalDoor(', 'const result = await sendEmail({', "if (input.sender === 'owner' && input.threadId) {"],
    ['lib/services/ProposalSendService.ts', 'export async function resendProposal(', 'await deliverProposalEmail(proposal, contact, userId, log, {', "if (sender === 'owner') {"],
  ])('%s', (file, fn, send, ownerBranch) => {
    const body = slice(read(file), fn, '\nexport ');
    const sent = body.indexOf(send);
    const supersede = body.indexOf(ownerBranch);
    expect(sent).toBeGreaterThan(-1);
    expect(supersede).toBeGreaterThan(sent);
  });

  it('a failed booking-link press returns before the supersede (the automation keeps the job)', () => {
    const body = slice(read('lib/services/LeadBookingLinkService.ts'), 'export async function sendBookingLink(', '\nexport ');
    expect(body.indexOf("return { ok: false, reason: 'send_failed', detail: result.error };")).toBeLessThan(
      body.indexOf("if (options.sender === 'owner') {")
    );
  });

  it('the lead supersede matches the person (contact_id), where the invite row has no entity_id (§2.2)', () => {
    const gate = read('lib/business-os/jobs/preSendGate.ts');
    expect(gate).toContain("JOB_KEYS[jobId].entityType === 'contact' ? { matchOn: 'contact' as const } : {}");
    const repo = read('lib/repositories/LeadResponseRepository.ts');
    const fn = repo.slice(repo.indexOf('async supersedePending('), repo.indexOf('async markFailed('));
    expect(fn).toContain("scoped.eq('contact_id', params.entityId)");
    expect(fn).toContain(".eq('user_id', params.userId)");
    expect(fn).toContain(".eq('status', 'pending')");
  });

  it('owner routes of 5b send as the owner', () => {
    for (const file of [
      'app/api/crm/contacts/[id]/send-booking-link/route.ts',
      'app/api/scheduling/bookings/[id]/intake/route.ts',
      'app/api/scheduling/bookings/[id]/resend/route.ts',
      'app/api/scheduling/bookings/[id]/cancel/route.ts',
      'app/api/business-os/proposals/[id]/resend/route.ts',
    ]) {
      expect([file, /sender: 'owner'|resendProposal\(id, user\.id, 'owner'\)/.test(read(file))]).toEqual([file, true]);
    }
    expect(read('app/api/crm/contacts/[id]/send-booking-link/route.ts')).toContain("jobForNeedsYouAction('send_booking_link')");
  });
});

describe('a deferral sends nothing, closes nothing, spends nothing (SR-11)', () => {
  it('the lead queue: invite, meeting reminder and intake chase all hand back `deferred`', () => {
    const text = read('lib/services/LeadResponseDispatchService.ts');
    expect(text).toContain("if (!outcome.ok && outcome.reason === 'gate_deferred') return { sent: false, deferred: true };");
    expect(text).toContain('if (gate.defer) return { sent: false, deferred: true };');
    expect(text).toContain('if (!outcome.sent && outcome.deferred) return { sent: false, deferred: true };');
  });

  it('the day-before intake reminder does not stamp a deferred booking', () => {
    const text = read('lib/services/IntakeReminderService.ts');
    const deferred = text.indexOf('if (email.deferred) {');
    const stamp = text.indexOf('await this.stamp(booking.id, booking.user_id);');
    expect(deferred).toBeGreaterThan(-1);
    expect(deferred).toBeLessThan(stamp);
    expect(text.slice(deferred, stamp)).toContain('continue;');
  });

  it('the abandoned sweep stamps only once the gate passed, and never a deferred attempt', () => {
    const text = read('lib/scheduling/abandonedRecovery.ts');
    const sweep = slice(text, 'export async function sendAbandonedRecoveries(', '\n/**');
    expect(sweep).toContain('beforeSend: async () => {');
    const deferred = sweep.indexOf('if (delivery.deferred) {');
    expect(deferred).toBeGreaterThan(-1);
    expect(sweep.indexOf('if (!stamped) await stamp(attempt.id, log);')).toBeGreaterThan(deferred);
    const deliver = slice(text, 'async function deliverRecovery(', 'async function stamp(');
    expect(deliver.indexOf('if (gateInput.beforeSend) await gateInput.beforeSend();')).toBeGreaterThan(deliver.indexOf('preSendGate('));
    expect(deliver.indexOf('if (gateInput.beforeSend) await gateInput.beforeSend();')).toBeLessThan(deliver.indexOf('await sendEmail('));
  });

  it('the advisor queue: nudge and reminder hand a deferral back to the drain', () => {
    const text = read('lib/services/InsightActionDispatchService.ts');
    expect(text.split('if (gate.defer) return { sent: false, deferred: true, decisionId: gate.decisionId };').length - 1).toBe(2);
    expect(text).toContain('const factsFor = createHandlerFactsCache();');
  });
});

describe('a definite rejection releases the claim (W-Q5)', () => {
  it.each([
    ['lib/services/LeadBookingLinkService.ts', 'if (!result.sent && isDefiniteRejection(result)) await recordSendFailed(gate, userId);'],
    ['lib/services/BookingEmailService.ts', 'if (gate && !result.sent && isDefiniteRejection(result)) await recordSendFailed(gate, userId);'],
    ['lib/scheduling/abandonedRecovery.ts', 'if (!result.sent && isDefiniteRejection(result)) await recordSendFailed(gate, attempt.user_id);'],
    ['lib/business-os/bizql/mutate/emailSend.ts', 'if (!result.sent && isDefiniteRejection(result)) await recordSendFailed(gate, options.gate.userId);'],
  ])('%s', (file, line) => {
    expect(read(file)).toContain(line);
  });
});

describe('F-3 honesty: an invitation that already went is never reported as sent', () => {
  it('the invite verb and the lead queue say skipped for `alreadySent`', () => {
    expect(read('lib/business-os/bizql/mutate/MutateExecutor.ts')).toContain(
      "if (outcome.alreadySent) {\n        return { data: { sent: false, skipped: true, contactId, reason: 'already_sent' }, error: null };"
    );
    expect(read('lib/services/LeadResponseDispatchService.ts')).toContain(
      "if (outcome.alreadySent) return { sent: false, reason: 'already_sent' };"
    );
  });

  it('W-Q9: the per-contact ever-claim is kept beside the gate', () => {
    const text = read('lib/services/LeadBookingLinkService.ts');
    expect(text).toContain("const claimType = options.reminder ? 'booking_link_chase' : BOOKING_LINK_ACTIVITY;");
    expect(text.indexOf('return { ok: true, alreadySent: true')).toBeLessThan(text.indexOf('options.jobId,'));
  });
});

describe('SA CR5b-1 and CR5b-2: a first or informational send never sits on a chase claim', () => {
  it('the confirmation resend (route and S-21 verb) is booking_confirmation and supersedes nothing', () => {
    const route = read('app/api/scheduling/bookings/[id]/resend/route.ts');
    const verb = slice(read('lib/business-os/bizql/mutate/MutateExecutor.ts'), 'resend_confirmation: async', "// NOT the repository's `cancel`");
    for (const text of [route, verb]) {
      expect(text).toContain("jobId: 'booking_confirmation',");
      expect(text).not.toContain("jobId: 'booking_reminder'");
      expect(text).not.toContain('supersedeAfterOwnerSend(');
    }
  });

  it('the jobs are owner_only, and the catalogue maps them', () => {
    const jobs = read('lib/business-os/jobs/jobs.ts');
    expect(jobs).toContain("booking_confirmation: { entityType: 'booking', minInterval: { kind: 'owner_only' } },");
    expect(jobs).toContain("intake_first_request: { entityType: 'booking', minInterval: { kind: 'owner_only' } },");
    expect(jobs).toContain("'bookings.resend_confirmation': 'booking_confirmation',");
    expect(jobs).toContain("'bookings.create': 'intake_first_request',");
  });

  it('sendIntakeFormRequest picks the job from intake_sent_at, after the user-scoped read, before the gate', () => {
    const body = slice(read('lib/services/BookingEmailService.ts'), 'static async sendIntakeFormRequest(', 'static async sendIntakeReceivedConfirmation(');
    const read_ = body.indexOf('schedulingBookingRepository.findById(bookingId, userId)');
    const pick = body.indexOf("const intakeJob = booking.intake_sent_at ? 'intake_chase' : 'intake_first_request';");
    const gate = body.indexOf('jobId: intakeJob,');
    expect(read_).toBeGreaterThan(-1);
    expect(pick).toBeGreaterThan(read_);
    expect(gate).toBeGreaterThan(pick);
  });
});

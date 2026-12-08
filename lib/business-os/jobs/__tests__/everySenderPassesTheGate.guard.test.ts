/**
 * The A3 bypass guard (Learning Loop Phase A slice 5a, A3-R1, workplan §3.7,
 * SA SR-1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO HALVES, BOTH READ FROM THE SOURCE.
 *
 *   (a) Every 5a send function (S-1 to S-12, N-1) contains a `preSendGate(`
 *       call BEFORE its transport call, and takes a REQUIRED `sender` (no
 *       default, SA OQ-12).
 *   (b) Every file that imports the email transport, or calls a
 *       `BookingEmailService` send method, is either a gated sender, or on a
 *       reasoned allow-list. A file in neither list fails: a new client sender
 *       cannot appear without someone deciding whether it passes the gate.
 *
 * THE TEMPORARY ALLOW-LIST (SA SR-1). 5a listed the 5b senders with the
 * reason "gated in 5b". Slice 5b gated every one of them and EMPTIED both
 * temporary lists (file and function); the acceptance test below holds them
 * empty. A file that sends only by calling a gated shared function is listed
 * in `GATED_VIA`, and the guard checks that the function it names is one of
 * the gated functions in (a). A fixture proves each half can fail.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

/** The text of one function or method, from its declaration to the next one at the same depth. */
function bodyOf(source: string, name: string): string | null {
  const declaration = new RegExp(`(export\\s+)?(async\\s+)?function\\s+${name}\\s*\\(|\\n\\s+(private\\s+)?(static\\s+)?async\\s+${name}\\s*\\(`);
  const match = declaration.exec(source);
  if (!match) return null;
  const start = match.index;
  const rest = source.slice(start + match[0].length);
  const next = /\n(export\s+(async\s+)?function\s|async\s+function\s|function\s|\s{2}(private\s+)?(static\s+)?async\s+\w+\s*\(|\s{2}async\s+\w+\s*\()/.exec(rest);
  return source.slice(start, start + match[0].length + (next ? next.index : rest.length));
}

interface GatedSender {
  file: string;
  fn: string;
  /** The first call that reaches the client. The gate must come before it. */
  transport: string;
  ids: string;
  /**
   * A queue's own dispatch, whose sender is the queue itself (the advisor's
   * nudge, the meeting-reminder chaser). It names its sender as a literal, so
   * the required-sender check does not apply; the gate-before-transport one does.
   */
  fixedSender?: true;
  /**
   * Where the gate is reached through a local closure (`gateNotice`,
   * `ownerSend`), the CALL to that closure, which must come before the
   * transport. Without it the check would find the closure's definition and
   * stay green if the call were deleted (SA code review 5b). The body must
   * still contain `preSendGate(`.
   */
  gateCall?: string;
}

const GATED_5A: readonly GatedSender[] = [
  { file: 'lib/services/PaymentReminderService.ts', fn: 'dispatchReminderRow', transport: 'this.sendEmailReminder(', ids: 'S-1, S-2' },
  { file: 'lib/services/InsightActionDispatchService.ts', fn: 'sendInvoiceChase', transport: 'await sendEmail(', ids: 'S-3, S-4, S-5' },
  { file: 'lib/services/InvoiceDeliveryService.ts', fn: 'sendInvoice', transport: 'getStripeInvoiceService()', ids: 'S-6, S-7' },
  { file: 'lib/services/ProposalSendService.ts', fn: 'sendQuoteReminder', transport: 'await sendEmail(', ids: 'S-8, S-9, S-10, N-1' },
  { file: 'lib/services/ProposalSendService.ts', fn: 'sendProposal', transport: 'deliverProposalEmail(', ids: 'S-11, S-12' },
];

/** Slice 5b: every other client sender (S-13 to S-33, N-2 to N-6, S-43). */
const GATED_5B: readonly GatedSender[] = [
  { file: 'lib/services/LeadBookingLinkService.ts', fn: 'sendBookingLink', transport: 'await sendEmail(', ids: 'S-13 to S-17' },
  { file: 'lib/services/InsightActionDispatchService.ts', fn: 'followupNudge', transport: 'await sendEmail(', ids: 'S-18', fixedSender: true },
  { file: 'lib/services/InsightActionDispatchService.ts', fn: 'bookingReminder', transport: 'await sendEmail(', ids: 'S-19', fixedSender: true },
  { file: 'lib/services/LeadResponseDispatchService.ts', fn: 'remindAboutMeeting', transport: 'BookingEmailService.sendMeetingReminder(', ids: 'S-20', fixedSender: true },
  { file: 'lib/services/BookingEmailService.ts', fn: 'sendIntakeFormRequest', transport: 'await sendEmail(', ids: 'S-22 to S-25, N-2 intake, N-3, F-5' },
  { file: 'lib/scheduling/abandonedRecovery.ts', fn: 'deliverRecovery', transport: 'await sendEmail(', ids: 'S-26, S-27' },
  { file: 'lib/business-os/receptionist/sendPortalDoor.ts', fn: 'sendPortalDoor', transport: 'await sendEmail(', ids: 'S-28' },
  { file: 'lib/business-os/bizql/mutate/emailSend.ts', fn: 'performEmail', transport: 'await sendEmail(', ids: 'S-30, S-31' },
  { file: 'lib/services/BookingLifecycleService.ts', fn: 'cancelBooking', transport: 'BookingEmailService.sendCancellationEmail(', ids: 'S-32, N-7 bookings.cancel', gateCall: 'await gateNotice()' },
  { file: 'lib/services/BookingLifecycleService.ts', fn: 'deleteBooking', transport: 'BookingEmailService.sendCancellationEmail(', ids: 'N-7 bookings.delete' },
  { file: 'lib/payments/notifyRefund.ts', fn: 'notifyRefund', transport: 'BookingEmailService.sendRefundConfirmation(', ids: 'S-33' },
  { file: 'lib/services/ProposalSendService.ts', fn: 'resendProposal', transport: 'deliverProposalEmail(', ids: 'S-43' },
];

/** Owner routes that send a job's message themselves, each with its gate before the transport. */
const GATED_5B_ROUTES: readonly GatedSender[] = [
  { file: 'app/api/scheduling/bookings/[id]/resend/route.ts', fn: 'POST', transport: 'BookingEmailService.sendBookingConfirmation(', ids: 'N-2 confirmation', fixedSender: true },
  { file: 'app/api/scheduling/bookings/[id]/meeting-cancel/route.ts', fn: 'POST', transport: 'BookingEmailService.sendCancellationEmail(', ids: 'N-6 meeting-cancel', fixedSender: true },
  { file: 'app/api/scheduling/bookings/[id]/refund/route.ts', fn: 'POST', transport: 'BookingEmailService.sendRefundConfirmation(', ids: 'N-6 refund', fixedSender: true },
  { file: 'app/api/scheduling/bookings/[id]/refund/route.ts', fn: 'refundWholeBooking', transport: 'BookingEmailService.sendRefundConfirmation(', ids: 'N-6 refund, whole booking', fixedSender: true },
  { file: 'app/api/business-os/refund-requests/decide/route.ts', fn: 'POST', transport: 'await sendEmail(', ids: 'N-4', fixedSender: true },
  { file: 'app/api/business-os/gaps/reply/route.ts', fn: 'POST', transport: "executer.execute(user.id, provider, 'send_email'", ids: 'S-29 write', fixedSender: true, gateCall: 'await ownerSend(`invoice:' },
  { file: 'app/api/business-os/gaps/reply/route.ts', fn: 'POST', transport: "executer.execute(user.id, provider, 'reply_to_email'", ids: 'S-29 send', fixedSender: true, gateCall: 'await ownerSend(threadId' },
];

const ALL_GATED: readonly GatedSender[] = [...GATED_5A, ...GATED_5B, ...GATED_5B_ROUTES];

describe('(a) every send function passes the one gate before its transport', () => {
  it.each(ALL_GATED.map(s => [`${s.ids} ${s.fn}`, s] as const))('%s', (_label, sender) => {
    const body = bodyOf(read(sender.file), sender.fn);
    expect(body).not.toBeNull();
    expect([sender.fn, body!.includes('preSendGate(')]).toEqual([sender.fn, true]);
    const gate = body!.indexOf(sender.gateCall ?? 'preSendGate(');
    const transport = body!.indexOf(sender.transport);
    expect([sender.fn, gate]).not.toEqual([sender.fn, -1]);
    expect([sender.fn, transport]).not.toEqual([sender.fn, -1]);
    expect([sender.fn, gate < transport]).toEqual([sender.fn, true]);
  });

  it.each([...GATED_5A, ...GATED_5B].filter(s => !s.fixedSender).map(s => [s.fn, s] as const))('%s takes a required sender, with no default', (_label, sender) => {
    const body = bodyOf(read(sender.file), sender.fn)!;
    const head = body.slice(0, body.indexOf('{', body.indexOf(')')) + 1);
    expect(body).toMatch(/sender(: GateSender|,)/);
    expect(head).not.toMatch(/sender\?\s*:/);
    expect(body).not.toMatch(/sender\s*=\s*'/);
  });

  /*
   * S5b-D5 (SA code review 5b). `client:own_action` means "the gate is not
   * asked", so it is a way past the gate. Only the client's own routes may
   * pass it; the type, and the two shared functions that test for it, name it
   * too. Any other file naming it fails here.
   */
  const CLIENT_ACT_FILES = [
    'app/api/book/manage/[token]/cancel/route.ts',
    'app/api/website/booking/create/route.ts',
    'app/api/website/booking/finalize/route.ts',
    'lib/business-os/jobs/jobs.ts',
    'lib/services/BookingEmailService.ts',
    'lib/services/BookingLifecycleService.ts',
  ];
  const namesClientAct = (source: string) => /['"]client:own_action['"]/.test(source);

  it('S5b-D5: only the client\'s own routes pass `client:own_action`', () => {
    const named = productFiles().filter(file => namesClientAct(read(file)));
    expect(named.filter(file => !CLIENT_ACT_FILES.includes(file))).toEqual([]);
  });

  it('fixture: an automatic sender passing `client:own_action` fails', () => {
    const fixture = "await BookingEmailService.sendIntakeFormRequest(id, userId, { sender: 'client:own_action' });";
    expect(namesClientAct(fixture)).toBe(true);
    expect(CLIENT_ACT_FILES.includes('lib/services/IntakeReminderService.ts')).toBe(false);
  });

  it('there is one gate: no other module declares a preSendGate', () => {
    const declarers = productFiles().filter(file => /function\s+preSendGate\s*\(/.test(read(file)));
    expect(declarers).toEqual(['lib/business-os/jobs/preSendGate.ts']);
  });

  it('fixture: a send function whose transport comes before the gate fails', () => {
    const fixture = `export async function sendThing(id: string, sender: GateSender) {\n  await sendEmail({});\n  await preSendGate({});\n}\n`;
    const body = bodyOf(fixture, 'sendThing')!;
    expect(body.indexOf('preSendGate(') < body.indexOf('await sendEmail(')).toBe(false);
  });
});

// ── (b) every importer of the transport is decided ─────────────────────────

/** A file that sends to a client and calls the gate (or is the gate's own module). */
const GATED_FILES: Readonly<Record<string, string>> = {
  'lib/services/PaymentReminderService.ts': 'S-1, S-2: dispatchReminderRow passes the gate',
  'lib/services/InsightActionDispatchService.ts': 'S-3, S-4, S-5: sendInvoiceChase passes the gate; S-18 followupNudge and S-19 bookingReminder pass it too (5b)',
  'lib/services/InvoiceDeliveryService.ts': 'S-6, S-7: sendInvoice passes the gate',
  'lib/services/ProposalSendService.ts': 'S-8 to S-12, N-1, S-43: sendQuoteReminder, sendProposal and resendProposal pass the gate',
  'app/api/payments/invoices/[id]/send/route.ts': 'S-6 owner route; sendInvoice is gated, and its payment receipt is a notice of the owner\'s own act',
  'lib/business-os/jobs/preSendGate.ts': 'the gate itself (a type import only)',
  // Slice 5b.
  'lib/services/LeadResponseDispatchService.ts': 'S-13 (via sendBookingLink), S-20 remindAboutMeeting, S-22 (via sendIntakeFormRequest), S-8 (via sendQuoteReminder)',
  'lib/services/LeadBookingLinkService.ts': 'S-13 to S-17: sendBookingLink passes the gate',
  'lib/scheduling/abandonedRecovery.ts': 'S-26, S-27: deliverRecovery passes the gate',
  'lib/business-os/receptionist/sendPortalDoor.ts': 'S-28: sendPortalDoor passes the gate',
  'lib/business-os/bizql/mutate/emailSend.ts': 'S-30, S-31: performEmail passes the gate',
  'lib/business-os/bizql/mutate/MutateExecutor.ts': 'S-21 bookings.resend_confirmation passes the gate here (booking_confirmation, owner_only, SA CR5b-1); every other send verb reaches a gated shared function with senderForRun(ctx)',
  'lib/services/BookingEmailService.ts': 'sendIntakeFormRequest passes the gate (intake_first_request for a first request, else intake_chase, SA CR5b-2); its other send methods are notices classified by caller',
  'lib/services/BookingLifecycleService.ts': 'per function (N-7, C4-4): cancelBooking and deleteBooking pass the gate (booking_cancel); createBooking and sendIntakeForm reach sendIntakeFormRequest; rescheduleBooking is a notice',
  'lib/payments/notifyRefund.ts': 'S-33: notifyRefund passes the gate (refund)',
  'app/api/scheduling/bookings/[id]/resend/route.ts': 'N-2: the confirmation passes the gate (booking_confirmation, owner_only, SA CR5b-1); intake reaches sendIntakeFormRequest; cancellation, missed and rescheduled are notices',
  'app/api/scheduling/bookings/[id]/meeting-cancel/route.ts': 'N-6: passes the gate (booking_cancel)',
  'app/api/scheduling/bookings/[id]/refund/route.ts': 'N-6: passes the gate (refund)',
  'app/api/business-os/refund-requests/decide/route.ts': 'N-4: passes the gate (refund)',
};

/**
 * Files that send only by calling a gated shared function (5b). Each names the
 * function, which must be one of the gated functions in (a): the file itself
 * holds no transport call of its own for that job.
 */
const GATED_VIA: Readonly<Record<string, { via: string; reason: string }>> = {
  'lib/services/IntakeReminderService.ts': { via: 'sendIntakeFormRequest', reason: 'S-23, F-5: the day-before reminder, as chaser:intake_reminder' },
  'lib/business-os/bizql/mutate/ForEachExecutor.ts': { via: 'performEmail', reason: 'S-30, S-31 per row, with senderForRun(ctx)' },
  'app/api/scheduling/bookings/[id]/intake/route.ts': { via: 'sendIntakeFormRequest', reason: 'S-24: the owner\'s press' },
  'app/api/scheduling/bookings/[id]/route.ts': { via: 'sendIntakeFormRequest', reason: 'N-3: the owner\'s intake request; the reschedule notice is a notice; delete reaches deleteBooking' },
};

/** The `GATED_VIA` entries that fail: the function is not gated in (a), the file never calls it, or no reason. */
function viaFailures(
  entries: Readonly<Record<string, { via: string; reason: string }>>,
  source: (file: string) => string
): string[] {
  const gatedFns = new Set(ALL_GATED.map(s => s.fn));
  return Object.entries(entries)
    .filter(([file, entry]) => !gatedFns.has(entry.via) || !source(file).includes(`${entry.via}(`) || entry.reason.trim().length <= 8)
    .map(([file]) => file);
}

/** Slice 5b senders. SA SR-1: 5b EMPTIED this list, and its acceptance requires it empty. */
const GATED_IN_5B: Readonly<Record<string, string>> = {};

/** Ungated send functions inside a file that `GATED_FILES` names (SA CR5a-3). Emptied in 5b (S-43 gated). */
const GATED_IN_5B_FUNCTIONS: ReadonlyArray<{ file: string; fn: string; reason: string }> = [];

/** Not a job send: each with its reason (task 4.7 table, SA ruling on N-1 to N-6). */
const NOT_A_JOB_SEND: Readonly<Record<string, string>> = {
  // Notices of the owner's own act, which no automatic sender also does.
  'lib/payments/notifyPaymentRequestCancelled.ts': 'notice of the owner\'s own act, no job (N-5)',
  'app/api/scheduling/bookings/[id]/confirmation/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/bookings/[id]/meetings/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/bookings/[id]/no-show/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/meetings/[id]/outcome/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/meetings/[id]/reschedule/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  // Client-initiated transactional replies.
  'app/api/book/manage/[token]/cancel/route.ts': 'answers the client\'s own action at that moment',
  'app/api/book/manage/[token]/intake/route.ts': 'answers the client\'s own action at that moment',
  'app/api/book/manage/[token]/reschedule/route.ts': 'answers the client\'s own action at that moment',
  'app/api/website/booking/confirm/route.ts': 'answers the client\'s own action at that moment',
  'app/api/website/booking/create/route.ts': 'answers the client\'s own action at that moment',
  'app/api/website/booking/finalize/route.ts': 'answers the client\'s own action at that moment',
  'app/api/website/forms/contact/route.ts': 'answers the client\'s own action at that moment',
  'app/api/website/proposal-request/route.ts': 'answers the client\'s own action at that moment',
  'app/api/stripe/webhook/route.ts': 'answers the client\'s own payment at that moment',
  'lib/payments/invoiceSettlement.ts': 'payment receipt for money the client sent',
  'lib/payments/confirmPackageOnPayment.ts': 'confirmation of a package the client paid for',
  'lib/services/QuoteRequestEmailService.ts': 'acknowledges the client\'s own quote request',
  'lib/consent/doubleOptIn.ts': 'consent confirmation the person asked for',
  // Owner or platform mail, never a client.
  'lib/services/LeadAlertService.ts': 'owner alert',
  'lib/services/DailyBriefingDispatchService.ts': 'owner briefing',
  'lib/services/DisputeAlertService.ts': 'owner alert',
  'lib/pilot/NotificationService.ts': 'owner notification from an agent run',
  'lib/business-os/billing/planCancelEmailDeps.ts': 'our billing mail to the account holder',
  'lib/business-os/data-export/exportRequestedSend.ts': 'the account holder\'s own data export',
  'lib/business-os/data-export/moduleExportWorker.ts': 'the account holder\'s own data export',
  'lib/business-os/data-export/moduleExportWorkerDeps.ts': 'the account holder\'s own data export',
  'app/api/business-os/export-requests/route.ts': 'the account holder\'s own data export',
  'app/api/admin/users/[id]/export-sends/route.ts': 'admin, platform mail',
  'lib/business-os/invites/friendInviteDeps.ts': 'platform invite mail',
  'lib/business-os/invites/inviterNotificationDeps.ts': 'platform invite mail',
  'lib/business-os/invites/redemptionDeps.ts': 'platform invite mail',
  'app/api/admin/business-os/invites/route.ts': 'admin, platform invite mail',
  'lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts': 'platform support mail',
  'lib/business-os/issue-reports/issueReportOutboxDrain.ts': 'platform support mail',
  'lib/business-os/issue-reports/issueReportSupportConfig.ts': 'platform support mail',
  'lib/email/templates/issue-report-support.ts': 'platform support mail',
  'app/api/contact/route.ts': 'the platform contact form',
};

const SCAN_ROOTS = ['lib', 'app', 'components'];

function productFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = join(dir, name);
      if (name === 'node_modules' || name === '__tests__' || name === '__mocks__') continue;
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(relative(ROOT, join(ROOT, path)));
    }
  };
  for (const root of SCAN_ROOTS) walk(root);
  return out.sort();
}

/** Imports the transport for a value (a type-only import sends nothing). */
const TRANSPORT_VALUE_IMPORT =
  /import\s+(?!type\b)[^;]*from\s+'(@\/lib\/notifications\/emailTransport|\.\/emailTransport|\.\.\/notifications\/emailTransport)'/;
const BOOKING_EMAIL_SEND = /BookingEmailService\.(send|resend)[A-Za-z]*\(/;

function clientSenderFiles(): string[] {
  return productFiles().filter(file => {
    if (file === 'lib/notifications/emailTransport.ts') return false;
    const text = read(file);
    return TRANSPORT_VALUE_IMPORT.test(text) || BOOKING_EMAIL_SEND.test(text);
  });
}

function undecided(files: readonly string[]): string[] {
  return files.filter(
    file => !(file in GATED_FILES) && !(file in GATED_VIA) && !(file in GATED_IN_5B) && !(file in NOT_A_JOB_SEND)
  );
}

describe('(b) every importer of the transport is a gated sender or on a reasoned allow-list', () => {
  const senders = clientSenderFiles();

  it('finds a non-trivial inventory (the scan is not broken)', () => {
    expect(senders.length).toBeGreaterThan(30);
    expect(senders).toContain('lib/services/PaymentReminderService.ts');
  });

  it('leaves no importer undecided', () => {
    expect(undecided(senders)).toEqual([]);
  });

  it('every gated file really calls the gate', () => {
    for (const file of Object.keys(GATED_FILES)) {
      if (file === 'lib/business-os/jobs/preSendGate.ts' || file.startsWith('app/')) continue;
      expect([file, read(file).includes('preSendGate(')]).toEqual([file, true]);
    }
  });

  it('no entry is stale: every listed file still exists and still sends', () => {
    const listed = [
      ...Object.keys(GATED_FILES),
      ...Object.keys(GATED_VIA),
      ...Object.keys(GATED_IN_5B),
      ...Object.keys(NOT_A_JOB_SEND),
    ];
    const stale = listed.filter(file => file !== 'lib/business-os/jobs/preSendGate.ts' && !senders.includes(file));
    expect(stale).toEqual([]);
  });

  it('every allow-list entry carries a reason', () => {
    for (const reason of [...Object.values(GATED_IN_5B), ...Object.values(NOT_A_JOB_SEND)]) {
      expect(reason.trim().length).toBeGreaterThan(8);
    }
  });

  it('SR-1, 5b acceptance: both temporary lists are EMPTY', () => {
    expect(Object.keys(GATED_IN_5B)).toEqual([]);
    expect(GATED_IN_5B_FUNCTIONS).toEqual([]);
  });

  it('every GATED_VIA file calls the gated function it names, and that function is gated in (a)', () => {
    expect(viaFailures(GATED_VIA, read)).toEqual([]);
  });

  /* SA code review 5b: the fixtures run the SAME check, so it is shown to fail. */
  it('fixture: a GATED_VIA entry naming a function that is not gated fails', () => {
    const entry = { 'fixture.ts': { via: 'sendSomethingUngated', reason: 'a fixture with a reason' } };
    expect(viaFailures(entry, () => 'await sendSomethingUngated();')).toEqual(['fixture.ts']);
  });

  it('fixture: a GATED_VIA file that never calls the function it names fails', () => {
    const entry = { 'fixture.ts': { via: 'sendIntakeFormRequest', reason: 'a fixture with a reason' } };
    expect(viaFailures(entry, () => 'export const nothing = 1;')).toEqual(['fixture.ts']);
    expect(viaFailures(entry, () => 'await BookingEmailService.sendIntakeFormRequest(id, userId, opts);')).toEqual([]);
  });

  it('S-43: resendProposal now passes the gate (CR5a-3 closed)', () => {
    const body = bodyOf(read('lib/services/ProposalSendService.ts'), 'resendProposal');
    expect(body).not.toBeNull();
    expect(body!.indexOf('preSendGate(')).toBeGreaterThan(-1);
    expect(body!.indexOf('preSendGate(')).toBeLessThan(body!.indexOf('deliverProposalEmail('));
  });

  /*
   * FUNCTION-LEVEL 5b ENTRIES (SA CR5a-3). A file-level `GATED_FILES` entry
   * could hide an ungated send function in the same file, so 5a named
   * `resendProposal` here. 5b gated it (S-43) and emptied the list; the
   * acceptance test above holds it empty. (`it.each` over an empty table is
   * an error in Jest, so the per-entry case went with its last entry.)
   */

  it('fixture: a new file importing the transport with no gate and no entry fails', () => {
    const fixture = "import { sendEmail } from '@/lib/notifications/emailTransport';\nexport const x = () => sendEmail({} as never);\n";
    expect(TRANSPORT_VALUE_IMPORT.test(fixture)).toBe(true);
    expect(undecided(['lib/services/NewClientNagger.ts'])).toEqual(['lib/services/NewClientNagger.ts']);
  });

  it('fixture: a type-only import is not a sender', () => {
    expect(TRANSPORT_VALUE_IMPORT.test("import type { SendEmailResult } from '@/lib/notifications/emailTransport';")).toBe(false);
  });
});

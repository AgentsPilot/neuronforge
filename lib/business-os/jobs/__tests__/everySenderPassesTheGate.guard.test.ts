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
 * THE TEMPORARY ALLOW-LIST (SA SR-1). The 5b senders are listed with the
 * reason "gated in 5b". Slice 5b empties that list, and its acceptance
 * requires that it is empty. A fixture proves each half can fail.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

/** The text of one function or method, from its declaration to the next one at the same depth. */
function bodyOf(source: string, name: string): string | null {
  const declaration = new RegExp(`(export\\s+)?(async\\s+)?function\\s+${name}\\s*\\(|\\n\\s+(private\\s+)?async\\s+${name}\\s*\\(`);
  const match = declaration.exec(source);
  if (!match) return null;
  const start = match.index;
  const rest = source.slice(start + match[0].length);
  const next = /\n(export\s+(async\s+)?function\s|async\s+function\s|function\s|\s{2}(private\s+)?async\s+\w+\s*\(|\s{2}async\s+\w+\s*\()/.exec(rest);
  return source.slice(start, start + match[0].length + (next ? next.index : rest.length));
}

interface GatedSender {
  file: string;
  fn: string;
  /** The first call that reaches the client. The gate must come before it. */
  transport: string;
  ids: string;
}

const GATED_5A: readonly GatedSender[] = [
  { file: 'lib/services/PaymentReminderService.ts', fn: 'dispatchReminderRow', transport: 'this.sendEmailReminder(', ids: 'S-1, S-2' },
  { file: 'lib/services/InsightActionDispatchService.ts', fn: 'sendInvoiceChase', transport: 'await sendEmail(', ids: 'S-3, S-4, S-5' },
  { file: 'lib/services/InvoiceDeliveryService.ts', fn: 'sendInvoice', transport: 'getStripeInvoiceService()', ids: 'S-6, S-7' },
  { file: 'lib/services/ProposalSendService.ts', fn: 'sendQuoteReminder', transport: 'await sendEmail(', ids: 'S-8, S-9, S-10, N-1' },
  { file: 'lib/services/ProposalSendService.ts', fn: 'sendProposal', transport: 'deliverProposalEmail(', ids: 'S-11, S-12' },
];

describe('(a) every 5a send function passes the one gate before its transport', () => {
  it.each(GATED_5A.map(s => [`${s.ids} ${s.fn}`, s] as const))('%s', (_label, sender) => {
    const body = bodyOf(read(sender.file), sender.fn);
    expect(body).not.toBeNull();
    const gate = body!.indexOf('preSendGate(');
    const transport = body!.indexOf(sender.transport);
    expect([sender.fn, gate]).not.toEqual([sender.fn, -1]);
    expect([sender.fn, transport]).not.toEqual([sender.fn, -1]);
    expect([sender.fn, gate < transport]).toEqual([sender.fn, true]);
  });

  it.each(GATED_5A.map(s => [s.fn, s] as const))('%s takes a required sender, with no default', (_label, sender) => {
    const body = bodyOf(read(sender.file), sender.fn)!;
    const head = body.slice(0, body.indexOf('{', body.indexOf(')')) + 1);
    expect(body).toMatch(/sender(: GateSender|,)/);
    expect(head).not.toMatch(/sender\?\s*:/);
    expect(body).not.toMatch(/sender\s*=\s*'/);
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
  'lib/services/InsightActionDispatchService.ts': 'S-3, S-4, S-5: sendInvoiceChase passes the gate; followupNudge refuses email enquiries (5a-X), the rest of it is gated in 5b',
  'lib/services/InvoiceDeliveryService.ts': 'S-6, S-7: sendInvoice passes the gate',
  'lib/services/ProposalSendService.ts': 'S-8 to S-12, N-1: sendQuoteReminder and sendProposal pass the gate',
  'app/api/payments/invoices/[id]/send/route.ts': 'S-6 owner route; sendInvoice is gated, and its payment receipt is a notice of the owner\'s own act',
  'lib/business-os/jobs/preSendGate.ts': 'the gate itself (a type import only)',
};

/** Slice 5b senders. SA SR-1: 5b empties this list, and its acceptance requires it empty. */
const GATED_IN_5B: Readonly<Record<string, string>> = {
  'lib/services/LeadResponseDispatchService.ts': 'gated in 5b (S-13, S-20, S-22: invite, chase, meeting reminder, intake chase)',
  'lib/services/LeadBookingLinkService.ts': 'gated in 5b (S-13 to S-17); the OQ-14 email-enquiry refusal is already in 5a',
  'lib/services/IntakeReminderService.ts': 'gated in 5b (S-23, F-5)',
  'lib/scheduling/abandonedRecovery.ts': 'gated in 5b (S-26, S-27)',
  'lib/business-os/receptionist/sendPortalDoor.ts': 'gated in 5b (S-28)',
  'lib/business-os/bizql/mutate/emailSend.ts': 'gated in 5b (S-30, S-31 contacts.send); agent sends to email enquiries already refused in 5a',
  'lib/business-os/bizql/mutate/ForEachExecutor.ts': 'gated in 5b (S-30 contacts.send, per row)',
  'lib/business-os/bizql/mutate/MutateExecutor.ts': 'gated in 5b (bookings.resend_confirmation, bookings.send_intake, the N-7 side-effect verbs); its 5a send verbs reach the gated functions',
  'app/api/scheduling/bookings/[id]/intake/route.ts': 'gated in 5b (S-24); the recordManualSend supersede after success is already in 5a',
  'app/api/scheduling/bookings/[id]/resend/route.ts': 'gated in 5b (N-2: intake and confirmation variants)',
  'app/api/scheduling/bookings/[id]/route.ts': 'gated in 5b (N-3: intake request)',
  'app/api/scheduling/bookings/[id]/meeting-cancel/route.ts': 'gated in 5b (N-6: booking_cancel)',
  'app/api/scheduling/bookings/[id]/refund/route.ts': 'gated in 5b (N-6: refund)',
  'app/api/business-os/refund-requests/decide/route.ts': 'gated in 5b (N-4: refund)',
  'lib/services/BookingLifecycleService.ts':
    'classified per function and per caller (N-7, C4-4): cancelBooking, deleteBooking (booking_cancel), createBooking (intake_chase), sendIntakeForm (intake_chase) are gated in 5b; rescheduleBooking is a notice; called by owner routes, the client portal, the Stripe webhook and the catalogue verbs in CATALOG_SIDE_EFFECT_SENDS',
};

/** Ungated send functions inside a file that `GATED_FILES` names (SA CR5a-3). 5b empties this too. */
const GATED_IN_5B_FUNCTIONS: ReadonlyArray<{ file: string; fn: string; reason: string }> = [
  {
    file: 'lib/services/ProposalSendService.ts',
    fn: 'resendProposal',
    reason: 'gated in 5b (S-43, owner, quote_first_send)',
  },
];

/** Not a job send: each with its reason (task 4.7 table, SA ruling on N-1 to N-6). */
const NOT_A_JOB_SEND: Readonly<Record<string, string>> = {
  // Notices of the owner's own act, which no automatic sender also does.
  'lib/payments/notifyPaymentRequestCancelled.ts': 'notice of the owner\'s own act, no job (N-5)',
  'app/api/scheduling/bookings/[id]/confirmation/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/bookings/[id]/meetings/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/bookings/[id]/no-show/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/meetings/[id]/outcome/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'app/api/scheduling/meetings/[id]/reschedule/route.ts': 'notice of the owner\'s own act, no job (N-6)',
  'lib/payments/notifyRefund.ts': 'notice of a refund the owner or a decision made; the refund job is gated at its routes in 5b',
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
  // The transport, its record and the booking email module itself.
  'lib/services/BookingEmailService.ts': 'the booking email module; its send methods are classified by caller',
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
  return files.filter(file => !(file in GATED_FILES) && !(file in GATED_IN_5B) && !(file in NOT_A_JOB_SEND));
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
    const listed = [...Object.keys(GATED_FILES), ...Object.keys(GATED_IN_5B), ...Object.keys(NOT_A_JOB_SEND)];
    const stale = listed.filter(file => file !== 'lib/business-os/jobs/preSendGate.ts' && !senders.includes(file));
    expect(stale).toEqual([]);
  });

  it('every allow-list entry carries a reason', () => {
    for (const reason of [...Object.values(GATED_IN_5B), ...Object.values(NOT_A_JOB_SEND)]) {
      expect(reason.trim().length).toBeGreaterThan(8);
    }
  });

  it('SR-1: the temporary list names only 5b work', () => {
    for (const reason of Object.values(GATED_IN_5B)) expect(reason).toMatch(/5b/);
  });

  /*
   * FUNCTION-LEVEL 5b ENTRIES (SA CR5a-3). A file-level `GATED_FILES` entry
   * would otherwise hide an ungated send function in the same file:
   * `ProposalSendService.ts` is gated for `sendQuoteReminder` and
   * `sendProposal`, while `resendProposal` (S-43, owner, `quote_first_send`) is
   * not yet. Each entry is asserted to exist and to NOT call the gate yet, so
   * when 5b gates it this test fails until the entry is removed, and 5b's
   * "the temporary list is empty" acceptance covers this list too.
   */
  it.each(GATED_IN_5B_FUNCTIONS.map(f => [`${f.file} ${f.fn}`, f] as const))('5b function, not gated yet: %s', (_label, entry) => {
    expect(entry.reason).toMatch(/gated in 5b/);
    const body = bodyOf(read(entry.file), entry.fn);
    expect(body).not.toBeNull();
    expect(body!.includes('preSendGate(')).toBe(false);
  });

  it('fixture: a new file importing the transport with no gate and no entry fails', () => {
    const fixture = "import { sendEmail } from '@/lib/notifications/emailTransport';\nexport const x = () => sendEmail({} as never);\n";
    expect(TRANSPORT_VALUE_IMPORT.test(fixture)).toBe(true);
    expect(undecided(['lib/services/NewClientNagger.ts'])).toEqual(['lib/services/NewClientNagger.ts']);
  });

  it('fixture: a type-only import is not a sender', () => {
    expect(TRANSPORT_VALUE_IMPORT.test("import type { SendEmailResult } from '@/lib/notifications/emailTransport';")).toBe(false);
  });
});

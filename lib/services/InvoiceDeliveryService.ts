/**
 * What it means to send an invoice — in one place, for every caller.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 *
 * Sending an invoice is not marking it `sent`. It is: refusing to send a paid or
 * cancelled one, raising it at Stripe when the business is set up for that,
 * otherwise rendering a branded PDF in the client's language and emailing it,
 * recording the status, writing the audit entry, and logging the activity
 * against the contact.
 *
 * All of that lived inside `POST /api/payments/invoices/[id]/send`, so only an
 * HTTP caller got it. The chat declared `invoices.send` in its catalog and had
 * no handler at all, so "send that invoice to Ofir" planned correctly and then
 * failed every single time with "declared but not implemented yet". The catalog
 * advertised a capability that could not work.
 *
 * This is the same move made for bookings: the sequence belongs below the route,
 * and both doors call it. The alternative — pointing the chat at
 * `paymentInvoiceRepository.update({status:'sent'})` — would have marked
 * invoices sent that nobody ever received, which is the failure mode this
 * codebase has already been bitten by twice.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/services/InvoiceDeliveryService
 */

import type { NextRequest } from 'next/server';
import { platformOrigin } from '@/lib/utils/origins';
import { resolveInvoicePaymentOptions } from '@/lib/payments/invoicePaymentOptions';
import { invoicePayLink } from '@/lib/payments/invoicePayLink';
import { resolvePaymentCollectionCapability } from '@/lib/payments/stripeAccountContext';
import { createLogger } from '@/lib/logger';
import { taxLineFor } from '@/lib/payments/taxLine';
import { documentNoun } from '@/lib/payments/documentType';
/* The status the DOCUMENT shows. Lives outside this file on purpose: see the
   module note, and `sendingNeverUnpaysAnInvoice.guard.test.ts`. */
import { asDelivered } from '@/lib/payments/invoiceDocumentStatus';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import {
  paymentInvoiceRepository,
  stripeConnectRepository,
} from '@/lib/repositories/PaymentRepository';
import { getStripeInvoiceService } from '@/lib/stripe/StripeInvoiceService';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import {
  missingInvoiceFields,
  type InvoiceField,
} from '@/lib/business-os/setup/profileReadiness';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { generateInvoiceEmail } from '@/lib/email/templates/invoice';
import { resolveEmailBranding } from '@/lib/email/branding';
import { sendEmail } from '@/lib/notifications/emailTransport';
import { generateInvoicePDFAsync } from '@/lib/pdf/InvoicePDFGenerator';
import { supabaseServer } from '@/lib/supabaseServer';
import type { Locale } from '@/lib/i18n/config';
import { recordEmailSend } from '@/lib/notifications/recordEmailSend';
import {
  preSendGate,
  mayProceed,
  supersedeAfterOwnerSend,
  type SendOrigin,
} from '@/lib/business-os/jobs/preSendGate';
import type { GateSender } from '@/lib/business-os/jobs/jobs';
import { currentStripeMode } from '@/lib/business-os/billing/stripeMode';

const logger = createLogger({ service: 'InvoiceDeliveryService' });
const auditTrail = AuditTrailService.getInstance();

/**
 * Whether Stripe will actually put this invoice in front of the client.
 *
 * Only in live mode. Stripe does not email customers from a sandbox, so a
 * test-mode send is accepted, finalised and delivered to nobody — see the note
 * at the call site.
 *
 * Fails towards sending: an unreadable key means we cannot claim Stripe
 * delivered, and an email the client did not strictly need is a far smaller
 * fault than a bill they never saw. In practice this cannot be reached with a
 * bad key, since the Stripe calls above would have thrown first.
 */
export function stripeEmailsTheClient(log: ContextLogger): boolean {
  try {
    return currentStripeMode() === 'live';
  } catch {
    log.warn({}, 'Stripe key mode unreadable; sending the invoice by email rather than assuming Stripe did');
    return false;
  }
}

type ContextLogger = {
  debug: (context: Record<string, unknown>, message: string) => void;
  info: (context: Record<string, unknown>, message: string) => void;
  warn: (context: Record<string, unknown>, message: string) => void;
  error: (context: Record<string, unknown>, message: string) => void;
};

/**
 * This invoice cannot be sent, and the reason is the caller's to explain.
 *
 * A distinct type because none of these are system faults: a paid invoice, a
 * cancelled one, or one with no client email are all states the user can see and
 * act on. The route turns them into a 400; the chat turns them into a sentence.
 * A generic Error would have both of them saying "something went wrong" about a
 * situation the user could have fixed in ten seconds.
 */
export class InvoiceNotSendableError extends Error {
  constructor(
    message: string,
    readonly reason:
      | 'already_paid'
      | 'cancelled'
      | 'no_client_email'
      | 'no_business_profile'
      | 'invoicing_incomplete'
      /* The pre-send gate refused it (Learning Loop Phase A 5a). Unreachable
         for the owner_only invoice job today. */
      | 'gate_refused',
    /**
     * Exactly which invoice fields are missing, for `invoicing_incomplete`.
     *
     * Named rather than summarised: an owner told "your invoice details are
     * incomplete" has to open the form and compare it against nothing. Told
     * "tax id, address", they know before they click.
     */
    readonly missing?: InvoiceField[]
  ) {
    super(message);
    this.name = 'InvoiceNotSendableError';
  }
}

export interface SendInvoiceParams {
  invoiceId: string;
  userId: string;
  /** Raise and send through Stripe when the account supports it. */
  useStripe?: boolean;
  /** Overrides the business's own language. Mainly for testing. */
  language?: Locale;
  request?: NextRequest;
  logger?: ContextLogger;
  /**
   * Who is sending, for the one pre-send gate (Learning Loop Phase A 5a, S-6,
   * S-7; SA OQ-12). Required, no default: `owner` for the send buttons and the
   * chat, `agent:<id>` for an agent run, a `system:` sender for an invoice the
   * client's or the owner's own act set off (an accepted quote, a billed stage).
   * `invoice_delivery` is `owner_only`: the gate records and refuses nobody.
   */
  sender: GateSender;
  origin?: SendOrigin;
}

export interface SendInvoiceOutcome {
  invoiceId: string;
  stripeInvoiceId: string | null;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  sentVia: 'stripe' | 'email';
  sentAt: string;
  /** True when this invoice had already been sent once. */
  resend: boolean;
}

const VALID_LOCALES: Locale[] = ['en', 'es', 'he'];

/**
 * Send an invoice to its client.
 *
 * Stripe first when asked for and available, because it gives the client a
 * hosted payment page; a branded PDF by email otherwise. A Stripe failure falls
 * through to email rather than failing the send — the client getting the invoice
 * matters more than which pipe carried it.
 */
/**
 * Has the client already got this invoice?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The single rule behind the COPY watermark, shared by every path that puts an
 * invoice PDF in front of a client — `sendInvoice` and `buildInvoiceAttachment`,
 * and therefore the send route, the chat, stage billing, lead dispatch, and the
 * booking confirmation that attaches one.
 *
 * Derived from the INVOICE rather than passed by the caller on purpose. A caller
 * that has to remember to say "this is a resend" is a caller that will forget,
 * and the mark exists so a duplicate tax invoice cannot be entered in the books
 * twice — a guarantee that cannot depend on each call site getting it right.
 *
 * `sent` and `overdue` are the two states that mean it went out and is still
 * owed. A `draft` has never left, and `paid`/`cancelled`/`refunded` cannot be
 * sent at all.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function alreadyWithTheClient(status: string | null | undefined): boolean {
  return status === 'sent' || status === 'overdue';
}


// `hasBeenRefunded` now lives beside `isSettledInvoice` in `lib/payments/invoiceSettlement.ts`:
// they answer the same question (has this money moved?) and belong together. It is
// re-exported here because this file is where callers already look for it, and because
// this module imports the PDF renderer — which Jest cannot transform, so a server file
// that only wants the predicate must not have to pull the renderer in with it.
import { hasBeenRefunded } from '@/lib/payments/invoiceSettlement';
export { hasBeenRefunded };

export async function sendInvoice(
  params: SendInvoiceParams
): Promise<{ data: SendInvoiceOutcome | null; error: Error | null }> {
  const { invoiceId, userId, useStripe = false, request } = params;
  const log = params.logger ?? logger;

  const { data: invoice, error: invoiceError } = await paymentInvoiceRepository.findById(
    invoiceId,
    userId
  );

  if (invoiceError || !invoice) {
    return { data: null, error: new Error('Invoice not found') };
  }

  /*
   * Sending a paid invoice asks the client to pay twice; sending a cancelled one
   * asks them to pay for something withdrawn. Neither is a resend.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * REFUNDED COUNTS AS PAID HERE, and that was the hole.
   *
   * A refund moves the invoice to `refunded` or `partially_refunded` — by
   * trigger, so the row no longer reads `paid` — and both slipped past this
   * guard. Resending then produced an invoice for money the client had just been
   * given back, carrying a LIVE pay button: `resolveInvoicePaymentOptions` builds
   * `cardUrl` from the Stripe hosted page or the public pay route without asking
   * what the invoice's status is. The client could pay it again.
   *
   * Blocked rather than sent without the button, because a link-less invoice for
   * money nobody owes is not a document anyone wants: the honest artefact after a
   * refund is a receipt, not a bill. The refund confirmation email already sends
   * one.
   *
   * `partially_refunded` too. The money arrived and part came back; the invoice
   * is not a debt again, and sending it asks for the WHOLE amount a second time.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (invoice.status === 'paid' || hasBeenRefunded(invoice)) {
    return {
      data: null,
      error: new InvoiceNotSendableError(
        /*
         * Names the refund when there was one. "Already been paid" over an
         * invoice the owner personally refunded reads as the system being wrong
         * about the money, and sends them looking for a bug.
         */
        invoice.status === 'paid'
          ? `Invoice ${invoice.invoice_number} has already been paid.`
          : `Invoice ${invoice.invoice_number} was paid and then refunded, so it cannot be sent again.`,
        'already_paid'
      ),
    };
  }
  if (invoice.status === 'cancelled') {
    return {
      data: null,
      error: new InvoiceNotSendableError(
        `Invoice ${invoice.invoice_number} was cancelled.`,
        'cancelled'
      ),
    };
  }
  if (!invoice.client_email) {
    return {
      data: null,
      error: new InvoiceNotSendableError(
        `Invoice ${invoice.invoice_number} has no client email address to send to.`,
        'no_client_email'
      ),
    };
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AN INVOICE WITHOUT THE BUSINESS'S OWN DETAILS IS NOT A VALID DOCUMENT.
   *
   * Company name, tax id, an address, and some way to actually pay. Without
   * them the client receives a demand for money from a party they cannot
   * identify, with nowhere to send it — and the owner finds out when nobody
   * pays, not when they pressed send.
   *
   * These four are exactly `missingInvoiceFields`, the same test the readiness
   * card and `journeyReadiness`'s publish gate already use, so the dashboard
   * cannot call a business ready to invoice while this refuses to let it.
   * Deliberately NOT the wider `missingProfileFields`: `vertical` and the
   * organisation's own categorisation never appear on an invoice, and refusing
   * a send over them would block a document that is perfectly valid.
   *
   * Checked here rather than in `sendByEmail` so it covers the Stripe path too,
   * and every caller — the orders page, the chat, bizql, the payment-stage
   * completion hook and the lead-response cron. An automated send has the same
   * problem as a manual one; it just has nobody watching it fail.
   *
   * The fetch is not wasted: `sendByEmail` needs these settings anyway.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const { data: invoiceSettings } =
    await businessProfileRepository.getInvoiceSettingsWithProfile(userId);

  const missing = missingInvoiceFields(invoiceSettings);
  if (missing.length > 0) {
    log.info({ userId, invoiceId, missing }, 'Invoice send refused: invoicing incomplete');
    return {
      data: null,
      error: new InvoiceNotSendableError(
        'Your invoice details are incomplete, so this invoice cannot be issued yet.',
        'invoicing_incomplete',
        missing
      ),
    };
  }

  const resend = alreadyWithTheClient(invoice.status);

  /*
   * THE ONE PRE-SEND GATE (Learning Loop Phase A slice 5a), after every refusal
   * above and before either pipe (Stripe or email). The invoice was read
   * user-scoped above (SR-12). Record only for this `owner_only` job: no sender
   * is refused, and a lost record does not stop a send.
   */
  const gate = await preSendGate({
    userId,
    jobId: 'invoice_delivery',
    entity: { type: 'invoice', id: invoiceId },
    contactId: invoice.contact_id ?? null,
    sender: params.sender,
    origin: params.origin ?? {},
    amount: Number(invoice.amount ?? 0),
    currency: invoice.currency ?? null,
  });
  if (!mayProceed(gate)) {
    /* Unreachable for an `owner_only` job today; kept so a future rule on this
       job cannot send past a refusal. */
    return {
      data: null,
      error: new InvoiceNotSendableError('This invoice is not sent automatically.', 'gate_refused'),
    };
  }

  log.info({ userId, invoiceId, useStripe, resend }, 'Sending invoice');

  const { data: stripeAccount } = await stripeConnectRepository.findByUserId(userId);
  const canUseStripe = Boolean(
    stripeAccount && stripeAccount.charges_enabled && stripeAccount.onboarding_completed
  );

  let hostedInvoiceUrl: string | null = null;
  let invoicePdfUrl: string | null = null;
  let stripeInvoiceId: string | null = invoice.stripe_invoice_id;

  if (useStripe && canUseStripe && stripeAccount) {
    try {
      const stripeInvoiceService = getStripeInvoiceService();

      if (stripeInvoiceId) {
        const result = await stripeInvoiceService.sendInvoice(
          stripeInvoiceId,
          stripeAccount.stripe_account_id
        );
        hostedInvoiceUrl = result.hostedInvoiceUrl;
        invoicePdfUrl = result.invoicePdf;
      } else {
        const createResult = await stripeInvoiceService.createInvoice({
          connectAccountId: stripeAccount.stripe_account_id,
          customerEmail: invoice.client_email,
          customerName: invoice.client_name || invoice.client_email,
          lineItems: invoice.line_items.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unit_price: Math.round(item.unit_price * 100), // Stripe works in cents.
            total: Math.round(item.total * 100),
          })),
          dueDate: invoice.due_date ? new Date(invoice.due_date) : defaultDueDate(),
          currency: invoice.currency.toLowerCase(),
          description: `Invoice ${invoice.invoice_number}`,
          metadata: {
            platform_invoice_id: invoice.id,
            invoice_number: invoice.invoice_number,
          },
        });

        stripeInvoiceId = createResult.invoiceId;

        const sendResult = await stripeInvoiceService.sendInvoice(
          stripeInvoiceId,
          stripeAccount.stripe_account_id
        );
        hostedInvoiceUrl = sendResult.hostedInvoiceUrl;
        invoicePdfUrl = sendResult.invoicePdf;
      }

      /*
       * `markDelivered`, not a plain status write.
       *
       * A client can pay while this very send is in flight, and stamping
       * `sent` at the end of it overwrote their payment — see the repository
       * method for the timeline that produced INV1611-00034. The delivery
       * facts below are recorded either way; only the STATUS defers to a
       * settlement that got there first.
       */
      await paymentInvoiceRepository.markDelivered(invoiceId, userId, {
        stripe_invoice_id: stripeInvoiceId,
        stripe_hosted_invoice_url: hostedInvoiceUrl || undefined,
        stripe_invoice_pdf: invoicePdfUrl || undefined,
        sent_at: new Date().toISOString(),
      });

      log.info({ invoiceId, stripeInvoiceId }, 'Invoice sent via Stripe');
    } catch (stripeError) {
      // Deliberately not fatal: the email path below still reaches the client.
      log.error(
        { err: stripeError, invoiceId },
        'Failed to send via Stripe, falling back to email'
      );
    }
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * DID STRIPE DELIVER, OR ONLY ACCEPT?
   *
   * A hosted invoice url used to be taken as proof the client had been written
   * to, and the platform sent nothing of its own. That holds in live mode, where
   * Stripe emails the invoice itself — and not in TEST mode, where Stripe
   * accepts the invoice, finalises it, emits `invoice.sent`, and emails nobody.
   *
   * So "create and send" reported success for every sandbox invoice while no
   * client ever received one. Measured on the reporting account: fifteen
   * invoices in one evening, every one of them `sent_at` stamped within six
   * seconds, not one email.
   *
   * In test mode the platform therefore sends its own branded email, carrying
   * the hosted Stripe page as the pay link so the client can still settle it in
   * one click. Live mode is untouched: Stripe delivers, and a second email from
   * us would be a duplicate.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const stripeDelivered = Boolean(hostedInvoiceUrl) && stripeEmailsTheClient(log);

  if (!stripeDelivered) {
    /*
     * The row was updated with the hosted url above; this in-memory copy was
     * read before that and still says null. Without this the fallback email
     * would offer the platform's own pay route for an invoice Stripe is already
     * hosting — two pay pages for one bill.
     */
    if (hostedInvoiceUrl) invoice.stripe_hosted_invoice_url = hostedInvoiceUrl;

    const emailed = await sendByEmail(invoice, userId, params.language, log);
    if (emailed) return { data: null, error: emailed };
  }

  const sentVia: 'stripe' | 'email' = stripeDelivered ? 'stripe' : 'email';
  const sentAt = new Date().toISOString();

  auditTrail
    .log({
      action: 'PAYMENT_INVOICE_SENT',
      entityType: 'payment_invoice',
      entityId: invoiceId,
      userId,
      resourceName: invoice.invoice_number,
      // `details`, not `metadata` — AuditLogInput has no `metadata` field, so
      // everything recorded under that name was being dropped.
      details: {
        client_email: invoice.client_email,
        amount: invoice.amount,
        currency: invoice.currency,
        stripe_invoice_id: stripeInvoiceId,
        sent_via: sentVia,
      },
      severity: 'info',
      request,
    })
    .catch((err) => log.warn({ err }, 'Audit failed (non-blocking)'));

  // The contact's timeline should show that they were billed.
  if (invoice.contact_id) {
    crmActivityRepository
      .create({
        user_id: userId,
        contact_id: invoice.contact_id,
        activity_type: 'invoice_sent',
        title: `Invoice Sent: ${invoice.invoice_number}`,
        description: `Invoice for ${invoice.currency} ${invoice.amount} sent to ${invoice.client_email}`,
        auto_logged: true,
        source_capability: 'payments',
        source_entity_id: invoiceId,
      })
      .catch((err) => log.warn({ err }, 'CRM activity logging failed (non-blocking)'));
  }

  /* The owner's send went: close anything queued for this job and invoice (SR-6).
     No chaser does invoice delivery, so today only a live hold could be closed. */
  if (params.sender === 'owner') {
    await supersedeAfterOwnerSend({ userId, jobId: 'invoice_delivery', entityId: invoiceId, decisionId: gate.decisionId });
  }

  return {
    data: { invoiceId, stripeInvoiceId, hostedInvoiceUrl, invoicePdfUrl, sentVia, sentAt, resend },
    error: null,
  };
}

/** Net 30, when the invoice itself does not say. */
/**
 * The invoice, as a PDF file ready to attach.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Extracted because TWO emails carry an invoice and only one of them attached
 * it. `sendInvoice` built the PDF inline; the booking confirmation — which is
 * how most clients first meet their bill — sent a pay LINK and no document at
 * all, so a client who wanted the invoice for their records had nothing to
 * keep, and a business billing by bank transfer sent a mail whose bank details
 * lived only in a file that was never attached.
 *
 * Returns null rather than throwing: an invoice that cannot be rendered must
 * not stop the email that carries it. Better a mail with a link and no
 * attachment than no mail at all.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function buildInvoiceAttachment(
  invoiceId: string,
  userId: string,
  locale: 'en' | 'es' | 'he' = 'en',
  /**
   * Force the copy mark on or off.
   *
   * Omit it. Left undefined, this derives the answer from the invoice's own
   * status via `alreadyWithTheClient` — which is the point: no call site has to
   * remember, so none can forget. The override exists for a caller that genuinely
   * knows better than the row does.
   */
  isCopy?: boolean
): Promise<{ filename: string; content: Buffer; contentType: string } | null> {
  try {
    const { data: invoice } = await paymentInvoiceRepository.findById(invoiceId, userId);
    if (!invoice) return null;

    /*
     * From the invoice, unless the caller insisted. The booking confirmation
     * attaches an invoice that may already have gone out on its own — and that
     * copy needs the mark exactly as much as one sent from the resend button.
     */
    const markAsCopy = isCopy ?? alreadyWithTheClient(invoice.status);

    const { data: settingsRow } = await businessProfileRepository.getInvoiceSettingsWithProfile(userId);
    const settings = settingsRow ?? ({} as Record<string, never>);

    const businessName =
      (settings as { company_name?: string; invoice_company_name?: string }).company_name ||
      (settings as { invoice_company_name?: string }).invoice_company_name ||
      'Business';

    const branding = await resolveEmailBranding(userId, locale, settings as never);

    const pdfBuffer = await generateInvoicePDFAsync({
      /*
       * A resend is a COPY of an invoice the client already holds, and an
       * unmarked duplicate tax invoice can be entered in the books twice. The
       * number, date and amount are unchanged — the mark is the only difference,
       * which is what makes it a copy rather than a new document.
       */
      isCopy: markAsCopy,
      /* The document says what the client is holding, not what the row says
         while it is being built. See `asDelivered`. */
      invoice: asDelivered(invoice),
      /*
       * The plan this invoice bills one period of.
       *
       * A period invoice read alone describes a smaller sale than the client
       * agreed to: ₪400 on the page, ₪800 in the arrangement, and nothing
       * connecting them. The rows are the ones the money is billed from, so
       * "paid", "this invoice" and "still to come" are facts rather than a
       * projection of the service's configuration.
       *
       * Scoped to the booking, so a business with many plans on one service
       * cannot leak another client's schedule onto this document. Non-fatal: an
       * unreadable schedule returns undefined, exactly as no schedule does, and
       * the PDF is then the document it was before.
       */
      planPeriods: await planPeriodsForInvoice(invoice, userId),
      businessSettings: settings as never,
      businessName,
      businessVertical: (settings as { vertical?: string }).vertical || undefined,
      language: locale,
      branding: {
        primaryColor: branding.primaryColor,
        accentColor: branding.secondaryColor,
        headingFont: branding.headingFont,
        bodyFont: branding.bodyFont,
      },
    });

    return {
      filename: `${invoice.invoice_number}.pdf`,
      content: pdfBuffer,
      contentType: 'application/pdf',
    };
  } catch (error) {
    logger.warn({ err: error, invoiceId }, 'Could not build the invoice attachment');
    return null;
  }
}

function defaultDueDate(): Date {
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
}

/**
 * The instalment schedule an invoice belongs to, or undefined.
 *
 * Undefined rather than an empty array so the PDF's `data.planPeriods &&` gate
 * reads as "there is no plan" rather than "there is a plan with no periods".
 */
async function planPeriodsForInvoice(
  invoice: { id: string; booking_id?: string | null },
  userId: string
): Promise<
  | Array<{
      number: number;
      amount: number;
      dueDate: string | null;
      status: string;
      isThisInvoice: boolean;
    }>
  | undefined
> {
  if (!invoice.booking_id) return undefined;

  const { data, error } = await supabaseServer
    .from('payment_plan_installments')
    .select('installment_number, amount, due_date, status, invoice_id')
    .eq('booking_id', invoice.booking_id)
    .eq('user_id', userId)
    .order('installment_number');

  if (error) {
    logger.warn(
      { err: error, invoiceId: invoice.id },
      'Could not read the plan schedule; the invoice is sent without it'
    );
    return undefined;
  }

  if (!data?.length) return undefined;

  return data.map(row => ({
    number: Number(row.installment_number),
    amount: Number(row.amount),
    dueDate: (row.due_date as string | null) ?? null,
    status: String(row.status),
    isThisInvoice: row.invoice_id === invoice.id,
  }));
}

/**
 * The non-Stripe path: a branded email carrying a PDF, in the client's language.
 *
 * @returns an Error when the send failed, or null on success.
 */
async function sendByEmail(
  invoice: Awaited<ReturnType<typeof paymentInvoiceRepository.findById>>['data'] & object,
  userId: string,
  requestLanguage: Locale | undefined,
  log: ContextLogger,
  /**
   * Force the copy mark. Omit it: derived from the invoice below, the same way
   * `buildInvoiceAttachment` does it, so neither depends on the caller.
   */
  isCopyOverride?: boolean
): Promise<Error | null> {
  const isCopy = isCopyOverride ?? alreadyWithTheClient(invoice.status);
  try {
    const { data: settings } =
      await businessProfileRepository.getInvoiceSettingsWithProfile(userId);

    if (!settings) {
      return new InvoiceNotSendableError(
        'Your business profile is not set up yet, so the invoice has no sender details.',
        'no_business_profile'
      );
    }

    let contactName: string | undefined;
    if (invoice.contact_id) {
      const { data: contact } = await crmContactRepository.findById(invoice.contact_id, userId);
      if (contact) {
        contactName = `${contact.first_name || ''} ${contact.last_name || ''}`.trim() || undefined;
      }
    }

    // The client reads this, so it goes out in the business's language:
    // an explicit override first, then the profile, then the stored preference.
    let dbLanguage = settings.language;
    if (!dbLanguage) {
      const { data: prefs } = await supabaseServer
        .from('user_preferences')
        .select('preferred_language')
        .eq('user_id', userId)
        .single();
      dbLanguage = prefs?.preferred_language ?? null;
    }

    const locale: Locale =
      requestLanguage && VALID_LOCALES.includes(requestLanguage)
        ? requestLanguage
        : dbLanguage && VALID_LOCALES.includes(dbLanguage as Locale)
          ? (dbLanguage as Locale)
          : 'en';

    const lineItems = (invoice.line_items || []).map((item) => ({
      description: item.description || 'Service',
      quantity: item.quantity || 1,
      unitPrice: item.unit_price || 0,
      amount: (item.quantity || 1) * (item.unit_price || 0),
    }));

    // An invoice with no line items still has a total to bill.
    if (lineItems.length === 0) {
      lineItems.push({
        description: 'Service',
        quantity: 1,
        unitPrice: invoice.amount,
        amount: invoice.amount,
      });
    }

    const baseUrl = platformOrigin();

    /**
     * What this client can actually do about the bill.
     *
     * The pay URL used to be built unconditionally and rendered as the email's
     * only option — so a business collected by bank transfer sent a bill whose
     * one visible action was a card button that dead-ended, and whose bank
     * details were reachable only by opening the PDF.
     *
     * The hosted Stripe invoice takes precedence when one exists: it is the
     * page the client was already sent to, and it settles itself. Otherwise the
     * platform's own pay route, which is only worth offering if a card can
     * actually be charged.
     */
    const capability = await resolvePaymentCollectionCapability(supabaseServer, userId);

    const paymentOptions = resolveInvoicePaymentOptions({
      canCollectOnline: capability.canCollect,
      /* Our own surfaces, never `invoice.stripe.com`: the portal where this
         invoice has a booking behind it, the invoice page where it does not.
         `/pay` is gone from here too — it only redirects to Stripe. */
      cardUrl: await invoicePayLink({
        invoiceId: invoice.id,
        bookingId: (invoice as { booking_id?: string | null }).booking_id ?? null,
        userId,
        baseUrl,
      }),
      profile: settings,
      // The same answer the pay page reads. An email offering a card that the
      // page it links to will not draw is worse than either on its own.
      allowOnlinePayment: (invoice as { allow_online_payment?: boolean | null }).allow_online_payment,
    });
    const businessName =
      settings.company_name || settings.invoice_company_name || 'Business';

    // Colours and fonts come from the user's website theme; the invoice logo
    // stays whatever invoice settings define — it is configured per invoice,
    // not per website, so the theme must not override it.
    const branding = await resolveEmailBranding(userId, locale, settings);

    const { subject, html } = generateInvoiceEmail({
      clientName: invoice.client_name || contactName || 'Client',
      invoiceNumber: invoice.invoice_number,
      amount: invoice.amount,
      currency: invoice.currency,
      dueDate: invoice.due_date ? new Date(invoice.due_date) : defaultDueDate(),
      lineItems,
      paymentOptions,
      branding: { ...branding, businessName, logoUrl: settings.logo_url || undefined },
      // Derived once, from what the business typed, so the email and the
      // attached PDF cannot state different figures.
      taxLine: taxLineFor(invoice.amount, invoice.currency, settings),
      /*
       * The document's own name, resolved from the same settings the PDF reads
       * a few lines below. Derived here rather than in the template so the
       * subject line, the body and the attachment cannot call one document
       * three different things.
       *
       * `isPaid` is false on this path by construction — this is the mail that
       * ASKS for payment — so a business set to "receipt" still sends an
       * invoice here, and the receipt wording appears once the money arrives.
       */
      documentNoun: documentNoun(settings, locale, false),
      locale,
    });

    const pdfBuffer = await generateInvoicePDFAsync({
      /*
       * A resend is a COPY of an invoice the client already holds, and an
       * unmarked duplicate tax invoice can be entered in the books twice. The
       * number, date and amount are unchanged — the mark is the only difference,
       * which is what makes it a copy rather than a new document.
       */
      isCopy,
      /* As above: `markDelivered` has not run yet, and a client must never be
         handed a demand for money stamped DRAFT. See `asDelivered`. */
      invoice: asDelivered(invoice),
      /*
       * The same schedule `buildInvoiceAttachment` puts on the attached copy.
       *
       * There are two builders of this one document — this email path and the
       * attachment path — and a client can receive both. Adding the plan to one
       * of them would mean the invoice emailed on its own and the invoice
       * attached to a confirmation describe the same sale differently.
       */
      planPeriods: await planPeriodsForInvoice(invoice, userId),
      businessSettings: {
        invoice_company_name: settings.invoice_company_name,
        invoice_address: settings.invoice_address,
        invoice_tax_id: settings.invoice_tax_id,
        invoice_bank_name: settings.invoice_bank_name,
        invoice_bank_account: settings.invoice_bank_account,
        invoice_bank_routing: settings.invoice_bank_routing,
        invoice_payment_instructions: settings.invoice_payment_instructions,
        invoice_footer_text: settings.invoice_footer_text,
        invoice_number_prefix: settings.invoice_number_prefix,
        /*
         * Required by `InvoiceSettings`, and omitted here since this literal was
         * written — so the whole object failed to satisfy the type it is passed
         * as. The document also USES it: the payment box prints how long the
         * client has, and without the field it had nothing to print it from.
         */
        invoice_payment_terms_days: settings.invoice_payment_terms_days,
        logo_url: settings.logo_url,
        // The same three the email reads, so the attachment cannot state a
        // different tax from the mail carrying it.
        invoice_prices_include_tax: settings.invoice_prices_include_tax,
        invoice_tax_rate: settings.invoice_tax_rate,
        invoice_tax_label: settings.invoice_tax_label,
        // And the document's name, for the same reason.
        invoice_document_type: settings.invoice_document_type,
      },
      businessName,
      businessVertical: settings.vertical || undefined,
      language: locale,
      // The attachment wears the same design as the mail carrying it.
      branding: {
        primaryColor: branding.primaryColor,
        accentColor: branding.secondaryColor,
        headingFont: branding.headingFont,
        bodyFont: branding.bodyFont,
      },
    });

    /*
     * `ownerUserId` selects the SENDER, not the transport.
     *
     * The note that used to sit here read it as a request to send through the
     * user's own Gmail connection, so it was withheld — and an invoice reached
     * the client from "NeuronForge", with Reply going nowhere. It presents the
     * business's name and routes replies to the owner; the transport is chosen
     * exactly as before.
     */
    const emailResult = await sendEmail({
      kind: 'transactional',
      to: [invoice.client_email!],
      subject,
      html,
      ownerUserId: userId,
      attachments: [
        {
          filename: `${invoice.invoice_number}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
    });

    /*
     * Recorded whether it sent or not, and before the early return below.
     *
     * An invoice that bounced is the single most valuable delivery fact this
     * platform can learn — the business is waiting on money for a document the
     * client never received. Without a row carrying the provider's message id
     * there is nothing for the delivery webhook to match, so that event would be
     * discarded and the silence would look like an unpaid invoice.
     *
     * `invoice.contact_id` is nullable; `recordEmailSend` returns early on null.
     */
    await recordEmailSend({
      userId,
      contactId: invoice.contact_id ?? null,
      toEmail: invoice.client_email!,
      subject,
      bodyHtml: html,
      /*
       * ── WHICH JOB THIS BILL WAS FOR ─────────────────────────────────────
       *
       * The same `booking_id` the pay link above is built from, which is to
       * say it was in hand all along and simply not recorded. Without it the
       * mail belongs to no booking, so the card could not show that the client
       * had been billed — and an owner who had just marked a session held, and
       * watched the invoice go out, was shown no evidence of either.
       *
       * Measured on a live account: of six invoice mails to one client, one
       * carried a booking and five did not.
       *
       * `meeting_id` stays null, via the kind below. An invoice is about the
       * JOB, the same reading that keeps a receipt out of one appointment's
       * history.
       */
      bookingId: (invoice as { booking_id?: string | null }).booking_id ?? null,
      kind: 'invoice_sent',
      /*
       * A copy is a resend, and the card says so rather than showing it as a
       * second original. `isCopy` is the same answer the watermark uses, so the
       * document and its record cannot disagree about which this was.
       */
      isResend: isCopy,
      result: emailResult,
    });

    if (!emailResult.sent) {
      /*
       * ───────────────────────────────────────────────────────────────────
       * A REFUSAL IS NOT A MISSING TRANSPORT.
       *
       * `sendEmail` reports a guard refusal on `blocked`, not `error` — a
       * recipient off `EMAIL_RECIPIENT_ALLOWLIST` comes back as
       * `{ sent: false, provider: 'none', blocked: 'recipient_not_allowlisted' }`
       * with `error` unset. Reading only `error` meant every such refusal
       * fell through to "No email transport configured", which sent whoever
       * was debugging to look at SMTP and Gmail credentials that were
       * configured correctly the whole time.
       *
       * Measured on 2026-12-08: a send from the money drawer, SMTP and Gmail
       * both set, reported a missing transport. The real cause was the
       * recipient guard, which is on by default off production.
       * ───────────────────────────────────────────────────────────────────
       */
      log.error(
        { invoiceId: invoice.id, error: emailResult.error, blocked: emailResult.blocked },
        'Invoice email not sent'
      );
      const why =
        emailResult.error ||
        (emailResult.blocked ? `blocked: ${emailResult.blocked}` : 'No email transport configured');
      return new Error(`Failed to send email: ${why}`);
    }

    /*
     * Only after the mail is away — an invoice marked sent that nobody received
     * is the exact bug this module exists to prevent.
     *
     * And only while it is still unpaid. That guard was missing, so the same
     * module prevented one bug and caused its mirror image: a client who paid
     * during the send had their payment overwritten by `status: 'sent'`, and
     * their portal went on asking for money it had already taken.
     */
    await paymentInvoiceRepository.markDelivered(invoice.id, userId, {
      sent_at: new Date().toISOString(),
    });

    log.info({ invoiceId: invoice.id, provider: emailResult.provider }, 'Invoice email sent');
    return null;
  } catch (error) {
    log.error({ err: error, invoiceId: invoice.id }, 'Failed to send invoice email');
    /*
     * Carry the real reason up, rather than replacing it with a category.
     *
     * This returned a bare `new Error('Failed to send invoice email')`, so the
     * cron logged "Abandoned invoice could not be emailed" for what was
     * actually a missing pdfkit font file inside the Lambda bundle. The message
     * named the wrong subsystem — the mail never failed, the PDF did — and the
     * only place the truth survived was the `err` on the line above.
     */
    if (error instanceof InvoiceNotSendableError) return error;

    const because = error instanceof Error ? error.message : String(error);
    return new Error(`Failed to send invoice email: ${because}`);
  }
}

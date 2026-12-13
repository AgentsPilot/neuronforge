/**
 * Everything a customer reads on a public page, in the business's language.
 *
 * WHY THIS EXISTS
 *
 * These pages are token- or code-addressed and the reader is the business's
 * CLIENT, not the account holder. There is no `LanguageProvider` above them and
 * no session to read a preference from, so each page grew its own translation
 * table. There were eight, five of them covering overlapping strings, and the
 * `{name}`-substitution helper was written out four separate times.
 *
 * The cost was not duplication, it was drift. `questionsContact` existed in
 * three of them. `backToBooking` was translated in one table and hardcoded in
 * English on the page that owned it. The cancel page had no table at all, so a
 * Hebrew client pressed "ביטול הפגישה" and landed on an English left-to-right
 * screen with `en-US` dates.
 *
 * One catalogue, and a formatter beside it, because a date printed `en-US`
 * under a Hebrew heading is the same bug as an untranslated string.
 *
 * ISOMORPHIC on purpose — no `server-only`, no repository imports — because
 * four of the pages that need it are client components.
 *
 * @module lib/i18n/public-pages
 */

import { defaultLocale, isValidLocale, type Locale } from '@/lib/i18n/config';

type Catalogue = Record<Locale, Record<string, string>>;

export const publicMessages: Catalogue = {
  en: {
    // ── Proposals ─────────────────────────────────────────────────────────
    /* The owner's ATTACHED file, not the proposal — that is on this page and
       downloadable as a PDF. Gating on it means "read this too". */
    'proposal.document.open_prompt': 'Open this before approving',
    /* The quote itself, rendered. Not the owner's attached file — see the
       note at the link in ProposalAnswer. */
    'proposal.download_pdf': 'Download as PDF',
    /* The sentence the client agrees to. The SERVER has its own copy in
       lib/business-os/proposals/signatureStatement.ts and that is the one
       recorded — this is what gets displayed, and is sent back as the echo.
       Changing one without the other is what the version guards against. */
    'proposal.sign.statement': 'I have read this proposal and I agree to its terms.',
    'proposal.sign.name_label': 'Your full name',
    'proposal.sign.draw_label': 'Sign here',
    'proposal.sign.draw_clear': 'Clear',
    'proposal.sign.draw_hint': 'Draw your signature with your finger or mouse',
  'proposal.document.opened': 'Opened — you can accept below',
  'proposal.document.required': 'Please open the attached file above before approving.',
  'proposal.header': 'Your quote',
  'proposal.greeting': 'Your quote',
    'proposal.greeting_named': 'Hello {name},',
    'proposal.intro': 'Here is the quote for the work we discussed.',
    'proposal.terms': 'Payment terms',
    'proposal.terms_net': '{days} days from invoice',
    'proposal.terms_on_receipt': 'Due on receipt',
    'proposal.total': 'Total',
    /*
     * A package's meetings. These live HERE and not in `LanguageContext`:
     * this page is public and uses `createPublicT`, so a key added to the app's
     * dictionary renders as its own name — which is what a client saw.
     */
    /* ── The client portal ─────────────────────────────────────────────────
       The booking-management screens read as one portal the client is inside
       rather than three documents that share a logo. ────────────────────── */
    'portal.my_bookings': 'My bookings',
    'portal.greeting': 'Hello {name}',
    'portal.next_is': 'Your next appointment',
    'portal.add_to_calendar': 'Add to calendar',
    'portal.my_meetings': 'My appointments',
    'portal.upcoming': 'Coming up',
    'portal.past': 'Past appointments',
    /* ── Where a quote stands, on the portal ──────────────────────────────
       A consultation sold as `sale_mode: 'proposal'` is a conversation that
       ends in a quote. The client should be able to see which half they are in
       without emailing to ask. ─────────────────────────────────────────────── */
    'portal.to_pay': 'To pay',
    /* An agreed amount the business has not invoiced yet. Without this the
       portal asked a client to pay a sum with no invoice behind it and no
       button to press — a demand they could not act on. */
    'portal.not_billed_yet': 'not invoiced yet',
    'portal.pay_now': 'Pay now',
    'portal.due_by': 'due {date}',
    'portal.overdue': 'overdue',
    'portal.plan_progress': '{paid} of {total} payments made',
    'portal.intake': 'Before your appointment',
    'portal.service': 'Service',
    'portal.duration': 'Duration',
    'portal.status': 'Status',
    'portal.payment': 'Payment',
    'portal.plan': 'Payment plan',
    'portal.billed': 'Invoiced',
    'portal.book_another': 'Book another',
    /* ── Asking for money back ─────────────────────────────────────────────
       The client picks a booking, not a payment: "the session I cancelled" is
       what they are thinking of. Nothing here promises anything. ────────── */
    'refund.ask': 'Ask for a refund',
    'refund.subject': 'Your refund request',
    'refund.already_asked': 'Asked {when} · we are looking at it',
    'refund.all_asked': 'You have asked about all of these. We are looking at them.',
    'refund.choose_other': 'Choose another',
    'refund.no_date': 'No date',
    'refund.search': 'Search by name, amount or invoice',
    'refund.no_match': 'Nothing matches that.',
    'refund.title': 'Ask for a refund',
    'refund.lead': 'Choose what this is about and we will come back to you.',
    'refund.which': 'Which payment?',
    'refund.untitled': 'Payment',
    'refund.paid_on': 'paid {when}',
    /* ── Choosing one payment out of a booking ───────────────────────────────
       The booking stays the question; these refine it. "Any of them" is the
       default, because a client who paid two equal installments has no more
       idea which one than the business does. ──────────────────────────────── */
    'refund.paid_in_parts': 'You paid this in {count} payments',
    'refund.paid_this': 'This is what you paid',
    /* On the row itself, where one invoice number out of three would be a
       half-truth. The numbers are in the picker underneath. */
    'refund.across_payments': 'across {count} payments',
    'refund.any_payment': 'Any of them',
    'refund.any_payment_hint': 'we will pick one',
    'refund.by_hand': 'By hand',
    'refund.method.card': 'card',
    'refund.method.cash': 'cash',
    'refund.method.bank_transfer': 'bank transfer',
    'refund.how_much': 'How much?',
    'refund.up_to': 'up to {amount}',
    'refund.why': 'Why?',
    'refund.reason.cancelled_by_client': 'I cancelled',
    'refund.reason.service_not_delivered': 'I did not get the service',
    'refund.reason.duplicate_payment': 'I was charged twice',
    'refund.reason.no_show': 'I did not attend',
    'refund.reason.goodwill': 'Something else',
    'refund.required': 'required',
    'refund.note': 'Tell us a bit more',
    'refund.submit': 'Send the request',
    'refund.disclaimer': 'This is a request. No money is returned until we approve it, and we will let you know.',
    'refund.sent_title': 'Request sent',
    'refund.sent_body': 'We will look at it and come back to you. No need to send it again.',
    'refund.failed': 'We could not send that. Try again in a moment.',
    'portal.close': 'Close',
    'portal.nothing_due': 'Nothing to pay',
    'portal.intake_todo': 'There is a short form to fill in.',
    'portal.intake_done': 'Form completed — thank you.',
    'portal.intake_open': 'Fill it in',
    'portal.intake_review': 'View your answers',
    'portal.quote': 'Your quote',
    'portal.quote_waiting': 'Preparing your quote',
    'portal.quote_waiting_desc': 'We will email it as soon as it is ready.',
    'portal.quote_sent': 'Waiting for your answer',
    'portal.quote_accepted': 'Accepted',
    'portal.quote_declined': 'Declined',
    'portal.quote_closed': 'No longer open',
    'portal.quote_expired': 'Expired',
    'portal.quote_open': 'Open the quote',
    'portal.held': 'Took place',
    'portal.missed': 'Did not take place',
    /* A later session already stands in for this one. */
    'portal.made_up': 'a new time was arranged',
    'portal.no_date': 'No date set',
    /* The row in "my bookings" that stands for a whole package. */
    'portal.package_of': 'package of {count}',
    'portal.all_meetings': 'All appointments',
    'portal.fewer_meetings': 'Show less',
    'portal.open_today': 'Open today',
    'portal.closed_today': 'Closed today',
    'portal.all_days': 'All days',
    'portal.fewer_days': 'Show less',
    'portal.cancel_what_next': 'What happens next',
    'portal.cancel_next_email': 'A confirmation of the cancellation will be emailed to you.',
    'portal.cancel_next_slot': 'The time is freed for other clients.',
    'portal.change_summary': 'Summary of the change',
    'portal.change_from': 'From',
    'portal.change_to': 'To',
    'portal.more_dates': 'More dates',
    'portal.fewer_dates': 'Fewer dates',
    'portal.morning': 'Morning',
    'portal.afternoon': 'Afternoon',
    'portal.evening': 'Evening',
    /* No number. The heading names the list; the rows say what each one is. */
    'manage.package_title': 'The sessions in your booking',
    /* A single booking whose missed meeting was made up: not a package. */
    'manage.single_meeting_title': 'Your meeting',
    'manage.package_held': 'took place',
    'manage.package_cancelled': 'cancelled',
    'manage.package_too_soon': 'Too close to change online — please contact the business.',
    'proposal.sessions_title': '{count} meetings, {minutes} minutes each',
    'proposal.sessions_timezone': 'Times shown in {zone}.',
    'proposal.sessions_billed_after': 'Nothing to pay now. Each meeting is invoiced after it has taken place.',
    'proposal.stages': 'How it is paid',
    'proposal.valid_until': 'Valid until {date}',
    'proposal.accept': 'Accept this quote',
    'proposal.accept_with_due': 'Accept — {amount} due now',
    'proposal.decline': 'Decline',
    'proposal.back': 'Back',
    'proposal.decline.title': 'Declining this quote',
    'proposal.decline.why': 'It helps to know why — we may be able to send a revised version.',
    'proposal.decline.send': 'Send',
    'proposal.decline.note_placeholder': 'Anything you would like to add (optional)',
    'proposal.decline.reason.too_expensive': 'The price is too high',
    'proposal.decline.reason.timing': 'The timing does not suit',
    'proposal.decline.reason.scope': 'Not the scope I had in mind',
    'proposal.decline.reason.chose_other': 'I went with another quote',
    'proposal.decline.reason.other': 'Something else',
    'proposal.state.accepted.title': 'Quote accepted',
    // Says what actually happened. "We'll be in touch" was written when nothing
    // followed an acceptance; an invoice is now raised and emailed, and a
    // client who is told to wait for contact does not go looking for it.
    // Says nothing about an email: when there is money due on acceptance the
  // client is taken straight to the invoice and no email is sent, precisely
  // so there is only one way to pay. The button below is the way back to it.
  'proposal.state.accepted.body': 'Thank you — your quote is accepted.',
    'proposal.pay_now': 'Pay now',
    'proposal.view_invoice': 'View invoice',
    'proposal.state.declined.title': 'Quote declined',
    'proposal.state.declined.body': 'Thank you for letting us know.',
    'proposal.state.expired.title': 'This quote has expired',
    'proposal.state.expired.body': 'Get in touch and we will gladly send an up-to-date one.',
    'proposal.state.withdrawn.title': 'This quote is no longer available',
    'proposal.state.withdrawn.body': 'Please contact us if you would still like to go ahead.',
    'proposal.state.superseded.title': 'This quote was updated',
    'proposal.state.superseded.body': 'A newer version was sent to you — please open the most recent email.',
    'proposal.state.unreachable.title': 'We could not load this quote just now',
    'proposal.state.unreachable.body': 'The connection dropped on the way. Refresh the page to try again — your quote has not changed.',
    'proposal.state.not_found.title': 'We could not find this quote',
    'proposal.state.not_found.body': 'Please open the link from your email, or contact the business directly.',
    // ── Booking management ────────────────────────────────────────────────
    manageBooking: 'Manage Your Booking',
    cancelled: 'Cancelled',
    confirmed: 'Confirmed',
    pending: 'Pending',
    yourDetails: 'Your Details',
    notes: 'Notes',
    reschedule: 'Reschedule Appointment',
    cancel: 'Cancel Appointment',
    cannotModify: 'Changes can only be made more than 24 hours before your appointment.',
    questionsContact: 'Questions? Contact {name} directly.',
    bookingNotFound: 'Booking Not Found',
    bookingNotFoundDesc: 'This booking link may have expired or the booking no longer exists.',
    min: 'min',

    // ── Reschedule ────────────────────────────────────────────────────────
    selectNewTime: 'Select a new date and time',
    confirmNewTime: 'Confirm New Time',
    loadingTimes: 'Loading available times...',
    noTimesAvailable: 'No times available on this day',
    timesCouldNotLoad: 'We could not load the available times',
    timesTryAgain: 'Please try again in a moment',
    pickAnotherDay: 'Please pick another day.',
    currentAppointment: 'Current appointment',
    rescheduling: 'Rescheduling…',
    rescheduleFailed: 'Could not reschedule. Please try again.',
    rescheduleSessionRequired:
      'Open this from the meeting you want to move, so we know which one to change.',
    back: 'Back',
    cannotReschedule: 'Cannot Reschedule',
    /* Marks a session whose hour changed after it was booked. */
    movedBadge: 'Time changed',
    /*
     * Why a change was refused, in the reader's language.
     *
     * These arrived from the API as English sentences and were printed
     * verbatim, so a Hebrew page showed a Hebrew heading, a Hebrew button, and
     * an English reason between them. The route now sends a code and the
     * numbers behind it; the sentence is written here.
     */
    rescheduleTooLate: 'This booking can only be changed more than {hours} hours before it starts.',
    /* "Appointment", not "booking": the same sentence now answers a package
       session, which is not a booking and which a client would never call one.
       The Hebrew has always said "this meeting" and needed no change. */
    rescheduleLimit: 'This appointment has already been moved {limit} times. Please get in touch to change it again.',
    cancelTooLate: 'This booking can only be cancelled more than {hours} hours before it starts.',
    cancelAskBusiness: 'To cancel now, please get in touch:',
    invalidLink: 'This link has expired. Ask the business for a new one.',
    notReschedulable: 'This booking is no longer open for changes.',
    rescheduleAlreadyHeld: 'This meeting has already taken place, so there is nothing to move.',
    rescheduleAlreadyCancelled: 'This meeting was cancelled, so there is nothing to move.',
    /*
     * BOOKING A REPLACEMENT IS NOT MOVING AN APPOINTMENT.
     *
     * A missed session stays on the record with whatever it cost; what the
     * client books is an EXTRA session that stands in for it. Told "your
     * appointment has been rescheduled", they return to a list showing both
     * the missed hour and the new one and reasonably think something is wrong.
     * These say what actually happened.
     */
    makeUpTitle: 'Book a replacement session',
    makeUpSubtitle: 'Choose a new date and time for the session you missed',
    makeUpConfirm: 'Book this session',
    makeUpDoneTitle: 'Replacement session booked',
    makeUpDoneDesc:
      'Your new session is confirmed. The session you missed stays on your record, along with anything still owed for it.',
    makeUpDoneChargedDesc:
      'Your new session is confirmed, and it is billed like the others in your package — you will receive the invoice once it has been held. The session you missed stays on your record.',
    notCancellable: 'This booking can no longer be cancelled.',
    slotTaken: 'That time was taken while you were choosing. Pick another.',
    /** The appointment as it stands, shown beside the refusal. */
    yourBookingIs: 'Your appointment',
    backToBooking: 'Back to booking',
    rescheduledTitle: 'Booking Rescheduled!',
    rescheduledDesc: 'Your appointment has been rescheduled.',
    newAppointmentTime: 'New appointment time',
    confirmationEmail: 'You will receive a confirmation email shortly.',
    loadFailed: 'Failed to load reschedule options',
    weekdaysShort: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat',
    viewUpdatedBooking: 'View Updated Booking',
    timesShownIn: 'All times are shown in {zone}, the business’s local time.',

    // ── Cancellation ──────────────────────────────────────────────────────
    // New: this page had no translations of any kind.
    cancelTitle: 'Cancel Appointment',
    cancelConfirm: 'Are you sure you want to cancel this appointment?',
    cancelWarning: 'This cannot be undone. You will need to book again if you change your mind.',
    cancelReason: 'Reason for cancelling (optional)',
    cancelReasonPlaceholder: 'Let the business know why, if you would like to.',
    cancelReasonWhy: 'Why are you cancelling?',
    cancelReason_client_unavailable: 'Something came up',
    cancelReason_client_unwell: "I'm unwell",
    cancelReason_client_rescheduling: 'I need a different time',
    cancelReason_client_no_longer_needed: 'I no longer need it',
    cancelReason_client_cost: 'The price',
    cancelReason_other: 'Another reason',
    confirmCancel: 'Yes, cancel my appointment',
    keepAppointment: 'Keep My Appointment',
    cancelling: 'Cancelling…',
    cancelFailed: 'Could not cancel. Please try again.',
    cancelledTitle: 'Appointment Cancelled',
    cancelledDesc: 'Your appointment has been cancelled. A confirmation has been sent to you.',
    cannotCancel: 'Cannot Cancel',
    bookAgain: 'Book a new appointment',

    // ── Intake ────────────────────────────────────────────────────────────
    loadingError: 'Unable to Load Form',
    backToBookingDetails: 'Back to booking details',
    formAlreadyCompleted: 'Form Already Completed',
    formAlreadyCompletedDesc:
      "You've already submitted your intake form for this appointment. We look forward to seeing you!",
    noIntakeRequired: 'No Intake Form Required',
    noIntakeRequiredDesc:
      "There's no intake form configured for this appointment. You're all set!",
    thankYou: 'Thank You!',
    thankYouDesc:
      'Your intake form has been submitted successfully. We look forward to your appointment!',
    yourAppointment: 'Your appointment',
    viewBookingDetails: 'View Booking Details',
    completeIntakeForm: 'Complete Your Intake Form',
    helpUsPrepare: 'Help us prepare for your appointment',
    required: 'Required',
    yes: 'Yes',
    no: 'No',
    chooseFile: 'Choose a file',
    uploading: 'Uploading...',
    uploadFailed: 'That file could not be uploaded.',
    fileTooLarge: 'That file is larger than 10MB. Try a smaller one.',
    fileTypeNotAccepted: 'That kind of file cannot be sent here. Images, PDFs, and Word, Excel or text documents all work.',
    uploadNotCollecting: 'This form is no longer accepting files.',
    remove: 'Remove',
    select: 'Select...',
    submitting: 'Submitting...',
    submitForm: 'Submit Form',

    // ── Invoice ───────────────────────────────────────────────────────────
    invoice: 'Invoice',
    paymentReceived: 'Payment Received',
    paymentReceivedDesc: 'Thank you! Your payment has been successfully processed.',
    paymentCancelled: 'Payment Cancelled',
    paymentCancelledDesc:
      'Your payment was cancelled. You can try again using the payment options below.',
    billCancelled: 'This bill was cancelled',
    billCancelledDesc: 'There is nothing to pay.',
    billCancelledBadge: 'Cancelled',
    billTo: 'Bill To',
    from: 'From',
    invoiceNumber: 'Invoice #',
    issueDate: 'Issue Date',
    dueDate: 'Due Date',
    dueOnServiceDate: 'Due on service date',
    description: 'Description',
    qty: 'Qty',
    price: 'Price',
    amount: 'Amount',
    subtotal: 'Subtotal',
    total: 'Total',
    includesTax: 'Includes',
    paymentOptions: 'Payment Options',
    /* Said out loud while the card form is being fetched: on a pale brand an
       unlabelled skeleton is indistinguishable from no payment option. */
    payByCardLoading: 'Loading card payment\u2026',
    /* Shown when the processor reports this bill as settled. Deliberately says
       to check with the business rather than asserting our own record, which
       is the record that may be wrong. */
    payAlreadySettled: 'Our payment provider shows this as already paid. Please check with the business before paying again.',
    payOnline: 'Pay Online with Card',
    bankTransfer: 'Bank Transfer',
    bank: 'Bank',
    account: 'Account',
    routingBranch: 'Branch',
    includeInvoiceNumber:
      'Please include invoice number {invoiceNumber} in the transfer reference.',
    paymentInstructions: 'Payment Instructions',
    contactForPayment: 'Please contact {businessName} directly for payment options.',
    paid: 'PAID',
    refunded: 'REFUNDED',
    overdue: 'OVERDUE',
    bookingFor: 'Booking for {name}',
    thankYouBusiness: 'Thank you for your business!',
    copy: 'Copy',
    copied: 'Copied',

    // ── Smart-link pages ──────────────────────────────────────────────────
    bookWith: 'Book with',
    selectService: 'Select a service to get started',
    contactWith: 'Contact',
    getInTouch: 'Get in touch with us',
    poweredBy: 'Powered by AgentPilot',
    privacyNotice: 'Privacy notice',
    noServices: 'This business has no services available to book online right now.',

    // ── Business information ──────────────────────────────────────────────
    contactDetails: 'Contact',
    openingHours: 'Opening Hours',
    address: 'Address',
    phone: 'Phone',
    email: 'Email',
    whatsapp: 'WhatsApp',
    visitWebsite: 'Visit our website',
    closed: 'Closed',
    sunday: 'Sunday',
    monday: 'Monday',
    tuesday: 'Tuesday',
    wednesday: 'Wednesday',
    thursday: 'Thursday',
    friday: 'Friday',
    saturday: 'Saturday',

    // ── Errors ────────────────────────────────────────────────────────────
    notFoundTitle: 'Page Not Found',
    notFoundDesc: 'We could not find what you were looking for. Please check the link.',
    expiredTitle: 'This Link Is No Longer Active',
    expiredDesc: 'The business may have replaced or turned off this link.',
    /* An invoice link specifically: the business can always re-send an unpaid
       invoice, so this names the way back rather than ending the road. */
    invoiceLinkExpiredDesc:
      'Ask the business to send the invoice again and you will get a fresh link.',
    errorTitle: 'Something Went Wrong',
    errorDesc: 'Please try again in a moment.',
    unavailableTitle: 'This Booking Link Is Incomplete',
    unavailableDesc:
      'Please open the full link from your confirmation email, or contact the business directly.',
    tryAgain: 'Try again',
    loading: 'Loading…',
  },

  es: {
    // ── Presupuestos ──────────────────────────────────────────────────────
    'proposal.document.open_prompt': 'Ábrelo antes de aprobar',
    'proposal.download_pdf': 'Descargar en PDF',
    'proposal.sign.statement': 'He leído esta propuesta y acepto sus condiciones.',
    'proposal.sign.name_label': 'Tu nombre completo',
    'proposal.sign.draw_label': 'Firma aquí',
    'proposal.sign.draw_clear': 'Borrar',
    'proposal.sign.draw_hint': 'Dibuja tu firma con el dedo o el ratón',
  'proposal.document.opened': 'Abierto — ya puedes aceptar',
  'proposal.document.required': 'Abre el archivo adjunto de arriba antes de aprobar.',
  'proposal.header': 'Tu presupuesto',
  'proposal.greeting': 'Tu presupuesto',
    'proposal.greeting_named': 'Hola {name},',
    'proposal.intro': 'Aquí tienes el presupuesto del trabajo que hablamos.',
    'proposal.terms': 'Plazo de pago',
    'proposal.terms_net': '{days} días desde la factura',
    'proposal.terms_on_receipt': 'Pago al recibir',
    'proposal.total': 'Total',
    'portal.my_bookings': 'Mis citas',
    'portal.greeting': 'Hola {name}',
    'portal.next_is': 'Tu próxima cita',
    'portal.add_to_calendar': 'Añadir al calendario',
    'portal.my_meetings': 'Mis citas',
    'portal.upcoming': 'Próximas',
    'portal.past': 'Citas anteriores',
    'portal.to_pay': 'A pagar',
    'portal.not_billed_yet': 'aún sin factura',
    'portal.pay_now': 'Pagar ahora',
    'portal.due_by': 'para el {date}',
    'portal.overdue': 'vencido',
    'portal.plan_progress': '{paid} de {total} pagos realizados',
    'portal.intake': 'Antes de tu cita',
    'portal.service': 'Servicio',
    'portal.duration': 'Duración',
    'portal.status': 'Estado',
    'portal.payment': 'Pago',
    'portal.plan': 'Plan de pagos',
    'portal.billed': 'Facturado',
    'portal.book_another': 'Reservar otra cita',
    /* ── Asking for money back ─────────────────────────────────────────────
       The client picks a booking, not a payment: "the session I cancelled" is
       what they are thinking of. Nothing here promises anything. ────────── */
    'refund.ask': 'Pedir un reembolso',
    'refund.subject': 'Tu solicitud de reembolso',
    'refund.already_asked': 'Solicitado {when} · lo estamos revisando',
    'refund.all_asked': 'Ya los has solicitado todos. Los estamos revisando.',
    'refund.choose_other': 'Elegir otro',
    'refund.no_date': 'Sin fecha',
    'refund.search': 'Busca por nombre, importe o factura',
    'refund.no_match': 'No hay coincidencias.',
    'refund.title': 'Pedir un reembolso',
    'refund.lead': 'Elige de qué se trata y te responderemos.',
    'refund.which': '¿Qué pago?',
    'refund.untitled': 'Pago',
    'refund.paid_on': 'pagado el {when}',
    'refund.paid_in_parts': 'Pagaste esto en {count} pagos',
    'refund.paid_this': 'Esto es lo que pagaste',
    'refund.across_payments': 'en {count} pagos',
    'refund.any_payment': 'Cualquiera',
    'refund.any_payment_hint': 'elegimos uno',
    'refund.by_hand': 'En mano',
    'refund.method.card': 'tarjeta',
    'refund.method.cash': 'efectivo',
    'refund.method.bank_transfer': 'transferencia',
    'refund.how_much': '¿Cuánto?',
    'refund.up_to': 'hasta {amount}',
    'refund.why': '¿Por qué?',
    'refund.reason.cancelled_by_client': 'Lo cancelé',
    'refund.reason.service_not_delivered': 'No recibí el servicio',
    'refund.reason.duplicate_payment': 'Me cobraron dos veces',
    'refund.reason.no_show': 'No asistí',
    'refund.reason.goodwill': 'Otra cosa',
    'refund.required': 'obligatorio',
    'refund.note': 'Cuéntanos un poco más',
    'refund.submit': 'Enviar la solicitud',
    'refund.disclaimer': 'Esto es una solicitud. No se devuelve dinero hasta que lo aprobemos, y te avisaremos.',
    'refund.sent_title': 'Solicitud enviada',
    'refund.sent_body': 'La revisaremos y te responderemos. No hace falta enviarla de nuevo.',
    'refund.failed': 'No pudimos enviarla. Inténtalo de nuevo en un momento.',
    'portal.close': 'Cerrar',
    'portal.nothing_due': 'Nada que pagar',
    'portal.intake_todo': 'Queda un breve formulario por completar.',
    'portal.intake_done': 'Formulario completado. Gracias.',
    'portal.intake_open': 'Completar',
    'portal.intake_review': 'Ver tus respuestas',
    'portal.quote': 'Tu presupuesto',
    'portal.quote_waiting': 'Preparando tu presupuesto',
    'portal.quote_waiting_desc': 'Te lo enviaremos por correo en cuanto esté listo.',
    'portal.quote_sent': 'Esperando tu respuesta',
    'portal.quote_accepted': 'Aceptado',
    'portal.quote_declined': 'Rechazado',
    'portal.quote_closed': 'Ya no está disponible',
    'portal.quote_expired': 'Caducado',
    'portal.quote_open': 'Ver el presupuesto',
    'portal.held': 'Se realizó',
    'portal.missed': 'No se realizó',
    'portal.made_up': 'se acordó una nueva hora',
    'portal.no_date': 'Sin fecha',
    'portal.package_of': 'paquete de {count}',
    'portal.all_meetings': 'Todas las citas',
    'portal.fewer_meetings': 'Ver menos',
    'portal.open_today': 'Abierto hoy',
    'portal.closed_today': 'Cerrado hoy',
    'portal.all_days': 'Todos los días',
    'portal.fewer_days': 'Ver menos',
    'portal.cancel_what_next': 'Qué pasa después',
    'portal.cancel_next_email': 'Te enviaremos un correo confirmando la cancelación.',
    'portal.cancel_next_slot': 'La hora queda libre para otros clientes.',
    'portal.change_summary': 'Resumen del cambio',
    'portal.change_from': 'De',
    'portal.change_to': 'A',
    'portal.more_dates': 'Más fechas',
    'portal.fewer_dates': 'Menos fechas',
    'portal.morning': 'Mañana',
    'portal.afternoon': 'Tarde',
    'portal.evening': 'Noche',
    'manage.package_title': 'Las sesiones de tu reserva',
    'manage.single_meeting_title': 'Tu reunión',
    'manage.package_held': 'se realizó',
    'manage.package_cancelled': 'cancelada',
    'manage.package_too_soon': 'Demasiado cerca para cambiarla aquí: contacta con el negocio.',
    'proposal.sessions_title': '{count} sesiones de {minutes} minutos cada una',
    'proposal.sessions_timezone': 'Horas en {zone}.',
    'proposal.sessions_billed_after': 'Nada que pagar ahora. Cada sesión se factura después de celebrarse.',
    'proposal.stages': 'Cómo se paga',
    'proposal.valid_until': 'Válido hasta el {date}',
    'proposal.accept': 'Aceptar el presupuesto',
    'proposal.accept_with_due': 'Aceptar — {amount} a pagar ahora',
    'proposal.decline': 'Rechazar',
    'proposal.back': 'Volver',
    'proposal.decline.title': 'Rechazar este presupuesto',
    'proposal.decline.why': 'Saber el motivo ayuda — quizá podamos enviarte una versión revisada.',
    'proposal.decline.send': 'Enviar',
    'proposal.decline.note_placeholder': 'Algo que quieras añadir (opcional)',
    'proposal.decline.reason.too_expensive': 'El precio es muy alto',
    'proposal.decline.reason.timing': 'No me viene bien la fecha',
    'proposal.decline.reason.scope': 'No es el alcance que tenía en mente',
    'proposal.decline.reason.chose_other': 'Elegí otro presupuesto',
    'proposal.decline.reason.other': 'Otro motivo',
    'proposal.state.accepted.title': 'Presupuesto aceptado',
    'proposal.state.accepted.body': 'Gracias — tu presupuesto está aceptado.',
    'proposal.pay_now': 'Pagar ahora',
    'proposal.view_invoice': 'Ver factura',
    'proposal.state.declined.title': 'Presupuesto rechazado',
    'proposal.state.declined.body': 'Gracias por avisarnos.',
    'proposal.state.expired.title': 'Este presupuesto ha caducado',
    'proposal.state.expired.body': 'Escríbenos y te enviamos uno actualizado con gusto.',
    'proposal.state.withdrawn.title': 'Este presupuesto ya no está disponible',
    'proposal.state.withdrawn.body': 'Contáctanos si todavía quieres seguir adelante.',
    'proposal.state.superseded.title': 'Este presupuesto se actualizó',
    'proposal.state.superseded.body': 'Te enviamos una versión más reciente — abre el último correo.',
    'proposal.state.unreachable.title': 'No pudimos cargar el presupuesto ahora',
    'proposal.state.unreachable.body': 'Se interrumpió la conexión. Actualiza la página para reintentar: tu presupuesto no ha cambiado.',
    'proposal.state.not_found.title': 'No encontramos este presupuesto',
    'proposal.state.not_found.body': 'Abre el enlace desde tu correo o contacta con el negocio.',
    manageBooking: 'Gestiona tu reserva',
    cancelled: 'Cancelada',
    confirmed: 'Confirmada',
    pending: 'Pendiente',
    yourDetails: 'Tus datos',
    notes: 'Notas',
    reschedule: 'Reprogramar cita',
    cancel: 'Cancelar cita',
    cannotModify:
      'Los cambios solo se pueden realizar con más de 24 horas de anticipación.',
    questionsContact: '¿Preguntas? Contacta a {name} directamente.',
    bookingNotFound: 'Reserva no encontrada',
    bookingNotFoundDesc: 'Este enlace puede haber expirado o la reserva ya no existe.',
    min: 'min',

    selectNewTime: 'Elige una nueva fecha y hora',
    confirmNewTime: 'Confirmar nueva hora',
    loadingTimes: 'Cargando horarios disponibles...',
    noTimesAvailable: 'No hay horarios disponibles este día',
    timesCouldNotLoad: 'No pudimos cargar los horarios disponibles',
    timesTryAgain: 'Inténtalo de nuevo en un momento',
    pickAnotherDay: 'Elige otro día.',
    currentAppointment: 'Cita actual',
    rescheduling: 'Reprogramando…',
    rescheduleFailed: 'No se pudo reprogramar. Inténtalo de nuevo.',
    rescheduleSessionRequired:
      'Ábrelo desde la sesión que quieres mover, para saber cuál cambiar.',
    back: 'Volver',
    cannotReschedule: 'No se puede reprogramar',
    movedBadge: 'Hora cambiada',
    rescheduleTooLate: 'Esta reserva solo se puede cambiar con más de {hours} horas de antelación.',
    rescheduleLimit: 'Esta cita ya se ha movido {limit} veces. Ponte en contacto para volver a cambiarla.',
    cancelTooLate: 'Esta reserva solo se puede cancelar con más de {hours} horas de antelación.',
    cancelAskBusiness: 'Para cancelar ahora, ponte en contacto:',
    invalidLink: 'Este enlace ha caducado. Pide uno nuevo al negocio.',
    notReschedulable: 'Esta reserva ya no admite cambios.',
    rescheduleAlreadyHeld: 'Esta cita ya se celebró, así que no hay nada que cambiar.',
    rescheduleAlreadyCancelled: 'Esta cita se canceló, así que no hay nada que cambiar.',
    makeUpTitle: 'Reservar una sesión de recuperación',
    makeUpSubtitle: 'Elige una nueva fecha y hora para la sesión a la que no asististe',
    makeUpConfirm: 'Reservar esta sesión',
    makeUpDoneTitle: 'Sesión de recuperación reservada',
    makeUpDoneDesc:
      'Tu nueva sesión está confirmada. La sesión a la que no asististe sigue en tu historial, junto con lo que quede pendiente de pago por ella.',
    makeUpDoneChargedDesc:
      'Tu nueva sesión está confirmada y se cobra como las demás de tu paquete: recibirás la factura una vez celebrada. La sesión a la que no asististe sigue en tu historial.',
    notCancellable: 'Esta reserva ya no se puede cancelar.',
    slotTaken: 'Ese horario se ocupó mientras elegías. Elige otro.',
    yourBookingIs: 'Tu cita',
    backToBooking: 'Volver a la reserva',
    rescheduledTitle: '¡Reserva reprogramada!',
    rescheduledDesc: 'Tu cita ha sido reprogramada.',
    newAppointmentTime: 'Nueva hora de la cita',
    confirmationEmail: 'Recibirás un correo de confirmación en breve.',
    loadFailed: 'No se pudieron cargar las opciones de reprogramación',
    weekdaysShort: 'Dom,Lun,Mar,Mié,Jue,Vie,Sáb',
    viewUpdatedBooking: 'Ver la reserva actualizada',
    timesShownIn: 'Todos los horarios se muestran en {zone}, la hora local del negocio.',

    cancelTitle: 'Cancelar cita',
    cancelConfirm: '¿Seguro que quieres cancelar esta cita?',
    cancelWarning: 'Esto no se puede deshacer. Tendrás que reservar de nuevo si cambias de opinión.',
    cancelReason: 'Motivo de la cancelación (opcional)',
    cancelReasonPlaceholder: 'Si quieres, cuéntale al negocio por qué.',
    cancelReasonWhy: '¿Por qué cancelas?',
    cancelReason_client_unavailable: 'Me surgió algo',
    cancelReason_client_unwell: 'No me siento bien',
    cancelReason_client_rescheduling: 'Necesito otro horario',
    cancelReason_client_no_longer_needed: 'Ya no lo necesito',
    cancelReason_client_cost: 'El precio',
    cancelReason_other: 'Otro motivo',
    confirmCancel: 'Sí, cancelar mi cita',
    keepAppointment: 'Mantener mi cita',
    cancelling: 'Cancelando…',
    cancelFailed: 'No se pudo cancelar. Inténtalo de nuevo.',
    cancelledTitle: 'Cita cancelada',
    cancelledDesc: 'Tu cita ha sido cancelada. Te hemos enviado una confirmación.',
    cannotCancel: 'No se puede cancelar',
    bookAgain: 'Reservar una nueva cita',

    loadingError: 'No se puede cargar el formulario',
    backToBookingDetails: 'Volver a los detalles de la reserva',
    formAlreadyCompleted: 'Formulario ya completado',
    formAlreadyCompletedDesc:
      'Ya has enviado tu formulario de admisión para esta cita. ¡Te esperamos!',
    noIntakeRequired: 'No se requiere formulario de admisión',
    noIntakeRequiredDesc:
      'No hay formulario de admisión configurado para esta cita. ¡Estás listo!',
    thankYou: '¡Gracias!',
    thankYouDesc:
      'Tu formulario de admisión ha sido enviado con éxito. ¡Te esperamos en tu cita!',
    yourAppointment: 'Tu cita',
    viewBookingDetails: 'Ver detalles de la reserva',
    completeIntakeForm: 'Completa tu formulario de admisión',
    helpUsPrepare: 'Ayúdanos a prepararnos para tu cita',
    required: 'Obligatorio',
    yes: 'Sí',
    no: 'No',
    chooseFile: 'Elegir archivo',
    uploading: 'Subiendo...',
    uploadFailed: 'No se pudo subir ese archivo.',
    fileTooLarge: 'Ese archivo supera los 10 MB. Prueba con uno más pequeño.',
    fileTypeNotAccepted: 'Ese tipo de archivo no se puede enviar aquí. Sí funcionan imágenes, PDF y documentos de Word, Excel o texto.',
    uploadNotCollecting: 'Este formulario ya no acepta archivos.',
    remove: 'Quitar',
    select: 'Seleccionar...',
    submitting: 'Enviando...',
    submitForm: 'Enviar formulario',

    invoice: 'Factura',
    paymentReceived: 'Pago Recibido',
    paymentReceivedDesc: '¡Gracias! Tu pago ha sido procesado exitosamente.',
    paymentCancelled: 'Pago Cancelado',
    paymentCancelledDesc: 'Tu pago fue cancelado. Puedes intentar de nuevo.',
    billCancelled: 'Esta factura fue cancelada',
    billCancelledDesc: 'No hay nada que pagar.',
    billCancelledBadge: 'Cancelada',
    billTo: 'Facturar a',
    from: 'De',
    invoiceNumber: 'Factura #',
    issueDate: 'Fecha de Emisión',
    dueDate: 'Fecha de Vencimiento',
    dueOnServiceDate: 'Vence en la fecha del servicio',
    description: 'Descripción',
    qty: 'Cant.',
    price: 'Precio',
    amount: 'Monto',
    subtotal: 'Subtotal',
    total: 'Total',
    includesTax: 'Incluye',
    paymentOptions: 'Opciones de Pago',
    payByCardLoading: 'Cargando pago con tarjeta\u2026',
    payAlreadySettled: 'Nuestro proveedor de pagos indica que ya está pagada. Consulta con el negocio antes de volver a pagar.',
    payOnline: 'Pagar en Línea con Tarjeta',
    bankTransfer: 'Transferencia Bancaria',
    bank: 'Banco',
    account: 'Cuenta',
    routingBranch: 'Sucursal',
    includeInvoiceNumber:
      'Por favor incluye el número de factura {invoiceNumber} en la referencia.',
    paymentInstructions: 'Instrucciones de Pago',
    contactForPayment: 'Por favor contacta a {businessName} directamente.',
    paid: 'PAGADO',
    refunded: 'REEMBOLSADO',
    overdue: 'VENCIDO',
    bookingFor: 'Reserva para {name}',
    thankYouBusiness: '¡Gracias por su preferencia!',
    copy: 'Copiar',
    copied: 'Copiado',

    bookWith: 'Reservar con',
    selectService: 'Selecciona un servicio para comenzar',
    contactWith: 'Contactar a',
    getInTouch: 'Ponte en contacto con nosotros',
    poweredBy: 'Desarrollado por AgentPilot',
    privacyNotice: 'Aviso de privacidad',
    noServices: 'Este negocio no tiene servicios disponibles para reservar en línea ahora mismo.',

    contactDetails: 'Contacto',
    openingHours: 'Horario',
    address: 'Dirección',
    phone: 'Teléfono',
    email: 'Correo',
    whatsapp: 'WhatsApp',
    visitWebsite: 'Visita nuestro sitio web',
    closed: 'Cerrado',
    sunday: 'Domingo',
    monday: 'Lunes',
    tuesday: 'Martes',
    wednesday: 'Miércoles',
    thursday: 'Jueves',
    friday: 'Viernes',
    saturday: 'Sábado',

    notFoundTitle: 'Página no encontrada',
    notFoundDesc: 'No encontramos lo que buscabas. Revisa el enlace.',
    expiredTitle: 'Este enlace ya no está activo',
    expiredDesc: 'Es posible que el negocio lo haya reemplazado o desactivado.',
    invoiceLinkExpiredDesc:
      'Pide al negocio que vuelva a enviar la factura y recibirás un enlace nuevo.',
    errorTitle: 'Algo salió mal',
    errorDesc: 'Inténtalo de nuevo en un momento.',
    unavailableTitle: 'Este enlace de reserva está incompleto',
    unavailableDesc:
      'Abre el enlace completo desde tu correo de confirmación, o contacta al negocio directamente.',
    tryAgain: 'Intentar de nuevo',
    loading: 'Cargando…',
  },

  he: {
    // ── הצעות מחיר ────────────────────────────────────────────────────────
    'proposal.document.open_prompt': 'פתחו את הקובץ לפני האישור',
    'proposal.download_pdf': 'הורדה כ‑PDF',
    'proposal.sign.statement': 'קראתי את ההצעה ואני מסכים/ה לתנאיה.',
    'proposal.sign.name_label': 'השם המלא שלך',
    'proposal.sign.draw_label': 'חתמו כאן',
    'proposal.sign.draw_clear': 'ניקוי',
    'proposal.sign.draw_hint': 'ציירו את החתימה באצבע או בעכבר',
  'proposal.document.opened': 'נפתח — אפשר לאשר',
  'proposal.document.required': 'יש לפתוח את הקובץ המצורף שלמעלה לפני האישור.',
  'proposal.header': 'הצעת המחיר שלך',
  'proposal.greeting': 'הצעת המחיר שלך',
    'proposal.greeting_named': 'שלום {name},',
    'proposal.intro': 'מצורפת הצעת מחיר לעבודה שדיברנו עליה.',
    'proposal.terms': 'תנאי תשלום',
    'proposal.terms_net': '{days} יום מקבלת החשבונית',
    'proposal.terms_on_receipt': 'לתשלום עם קבלת החשבונית',
    'proposal.total': 'סה״כ',
    'portal.my_bookings': 'הפגישות שלי',
    'portal.greeting': 'שלום {name}',
    'portal.next_is': 'הפגישה הקרובה שלך',
    'portal.add_to_calendar': 'הוספה ליומן',
    'portal.my_meetings': 'הפגישות שלי',
    'portal.upcoming': 'הפגישות הקרובות',
    'portal.past': 'פגישות קודמות',
    'portal.to_pay': 'לתשלום',
    'portal.not_billed_yet': 'טרם הונפקה חשבונית',
    'portal.pay_now': 'לתשלום עכשיו',
    'portal.due_by': 'עד {date}',
    'portal.overdue': 'באיחור',
    'portal.plan_progress': '{paid} מתוך {total} תשלומים שולמו',
    'portal.intake': 'לפני הפגישה',
    'portal.service': 'שירות',
    'portal.duration': 'משך',
    'portal.status': 'סטטוס',
    'portal.payment': 'תשלום',
    'portal.plan': 'תוכנית תשלומים',
    'portal.billed': 'נשלחה חשבונית',
    'portal.book_another': 'קביעת פגישה נוספת',
    /* ── Asking for money back ─────────────────────────────────────────────
       The client picks a booking, not a payment: "the session I cancelled" is
       what they are thinking of. Nothing here promises anything. ────────── */
    'refund.ask': 'בקשת החזר',
    'refund.subject': 'בקשת ההחזר שלכם',
    'refund.already_asked': 'ביקשתם {when} · אנחנו בודקים',
    'refund.all_asked': 'ביקשתם כבר על כל אלה. אנחנו בודקים.',
    'refund.choose_other': 'בחירה אחרת',
    'refund.no_date': 'ללא תאריך',
    'refund.search': 'חיפוש לפי שם, סכום או מספר חשבונית',
    'refund.no_match': 'לא נמצאה התאמה.',
    'refund.title': 'בקשת החזר כספי',
    'refund.lead': 'בחרו על מה אתם מבקשים החזר, ונחזור אליכם.',
    'refund.which': 'על מה ההחזר?',
    'refund.untitled': 'תשלום',
    'refund.paid_on': 'שולם {when}',
    'refund.paid_in_parts': 'שילמת על זה ב-{count} תשלומים',
    'refund.paid_this': 'זה מה ששילמת',
    'refund.across_payments': 'ב-{count} תשלומים',
    'refund.any_payment': 'כל אחד מהם',
    'refund.any_payment_hint': 'נבחר עבורך',
    'refund.by_hand': 'ביד',
    'refund.method.card': 'כרטיס',
    'refund.method.cash': 'מזומן',
    'refund.method.bank_transfer': 'העברה בנקאית',
    'refund.how_much': 'כמה?',
    'refund.up_to': 'עד {amount}',
    'refund.why': 'למה?',
    'refund.reason.cancelled_by_client': 'ביטלתי',
    'refund.reason.service_not_delivered': 'לא קיבלתי את השירות',
    'refund.reason.duplicate_payment': 'חויבתי פעמיים',
    'refund.reason.no_show': 'לא הגעתי',
    'refund.reason.goodwill': 'אחר',
    'refund.required': 'חובה',
    'refund.note': 'ספרו לנו עוד קצת',
    'refund.submit': 'שליחת הבקשה',
    'refund.disclaimer': 'זו בקשה בלבד. שום כסף לא מוחזר עד שנאשר, ונעדכן אתכם.',
    'refund.sent_title': 'הבקשה נשלחה',
    'refund.sent_body': 'נעבור עליה ונחזור אליכם. אין צורך לשלוח שוב.',
    'refund.failed': 'לא הצלחנו לשלוח את הבקשה. נסו שוב בעוד רגע.',
    /* Imperative, not the noun `סגירה` ("closure"). It labels a button, and on
       the payment tile the noun reads as closing or settling the bill. */
    'portal.close': 'סגור',
    'portal.nothing_due': 'אין תשלום',
    'portal.intake_todo': 'נשאר טופס קצר למילוי.',
    'portal.intake_done': 'הטופס מולא. תודה!',
    'portal.intake_open': 'מילוי הטופס',
    'portal.intake_review': 'צפייה בתשובות',
    'portal.quote': 'הצעת המחיר שלך',
    'portal.quote_waiting': 'הצעת המחיר בהכנה',
    'portal.quote_waiting_desc': 'נשלח אותה במייל ברגע שתהיה מוכנה.',
    'portal.quote_sent': 'ממתינה לתשובתך',
    'portal.quote_accepted': 'אושרה',
    'portal.quote_declined': 'נדחתה',
    'portal.quote_closed': 'כבר לא פעילה',
    'portal.quote_expired': 'פג תוקפה',
    'portal.quote_open': 'צפייה בהצעה',
    'portal.held': 'התקיימה',
    'portal.missed': 'לא התקיימה',
    'portal.made_up': 'נקבע מועד חדש',
    'portal.no_date': 'ללא תאריך',
    'portal.package_of': 'חבילה של {count}',
    'portal.all_meetings': 'כל הפגישות',
    'portal.fewer_meetings': 'הצגה מצומצמת',
    'portal.open_today': 'פתוח היום',
    'portal.closed_today': 'סגור היום',
    'portal.all_days': 'כל הימים',
    'portal.fewer_days': 'הצגה מצומצמת',
    'portal.cancel_what_next': 'מה יקרה אחרי',
    'portal.cancel_next_email': 'מייל אישור על הביטול יישלח אליך.',
    'portal.cancel_next_slot': 'המועד יתפנה ללקוחות אחרים.',
    'portal.change_summary': 'סיכום השינוי',
    'portal.change_from': 'מ־',
    'portal.change_to': 'ל־',
    'portal.more_dates': 'עוד תאריכים',
    'portal.fewer_dates': 'פחות תאריכים',
    'portal.morning': 'בוקר',
    'portal.afternoon': 'אחר הצהריים',
    'portal.evening': 'ערב',
    'manage.package_title': 'המפגשים בהזמנה שלכם',
    'manage.single_meeting_title': 'הפגישה שלכם',
    'manage.package_held': 'התקיימה',
    'manage.package_cancelled': 'בוטלה',
    'manage.package_too_soon': 'קרוב מדי לשינוי באתר. אפשר ליצור קשר עם העסק.',
    'proposal.sessions_title': '{count} פגישות, {minutes} דקות כל אחת',
    'proposal.sessions_timezone': 'השעות לפי {zone}.',
    'proposal.sessions_billed_after': 'אין מה לשלם עכשיו. כל פגישה מחויבת לאחר שהתקיימה.',
    'proposal.stages': 'אופן התשלום',
    'proposal.valid_until': 'בתוקף עד {date}',
    'proposal.accept': 'אישור ההצעה',
    'proposal.accept_with_due': 'אישור — {amount} לתשלום עכשיו',
    'proposal.decline': 'דחייה',
    'proposal.back': 'חזרה',
    'proposal.decline.title': 'דחיית ההצעה',
    'proposal.decline.why': 'הסיבה עוזרת לנו — ייתכן שנוכל לשלוח גרסה מתוקנת.',
    'proposal.decline.send': 'שליחה',
    'proposal.decline.note_placeholder': 'משהו שתרצו להוסיף (לא חובה)',
    'proposal.decline.reason.too_expensive': 'המחיר גבוה מדי',
    'proposal.decline.reason.timing': 'התזמון לא מתאים',
    'proposal.decline.reason.scope': 'ההיקף לא מה שחשבתי',
    'proposal.decline.reason.chose_other': 'בחרתי בהצעה אחרת',
    'proposal.decline.reason.other': 'משהו אחר',
    'proposal.state.accepted.title': 'ההצעה אושרה',
    'proposal.state.accepted.body': 'תודה — ההצעה אושרה.',
    'proposal.pay_now': 'לתשלום',
    'proposal.view_invoice': 'צפייה בחשבונית',
    'proposal.state.declined.title': 'ההצעה נדחתה',
    'proposal.state.declined.body': 'תודה שהודעתם לנו.',
    'proposal.state.expired.title': 'תוקף ההצעה פג',
    'proposal.state.expired.body': 'צרו קשר ונשמח לשלוח הצעה מעודכנת.',
    'proposal.state.withdrawn.title': 'ההצעה כבר לא זמינה',
    'proposal.state.withdrawn.body': 'צרו קשר אם עדיין תרצו להתקדם.',
    'proposal.state.superseded.title': 'ההצעה עודכנה',
    'proposal.state.superseded.body': 'נשלחה אליכם גרסה חדשה יותר — פתחו את המייל האחרון.',
    'proposal.state.unreachable.title': 'לא הצלחנו לטעון את ההצעה כרגע',
    'proposal.state.unreachable.body': 'החיבור נקטע בדרך. רעננו את הדף כדי לנסות שוב — ההצעה שלכם לא השתנתה.',
    'proposal.state.not_found.title': 'לא מצאנו את ההצעה',
    'proposal.state.not_found.body': 'פתחו את הקישור מהמייל, או צרו קשר עם העסק.',
    manageBooking: 'ניהול ההזמנה שלך',
    cancelled: 'בוטלה',
    confirmed: 'מאושרת',
    pending: 'ממתינה',
    yourDetails: 'הפרטים שלך',
    notes: 'הערות',
    reschedule: 'שינוי מועד',
    cancel: 'ביטול הפגישה',
    cannotModify: 'ניתן לבצע שינויים רק יותר מ-24 שעות לפני הפגישה.',
    questionsContact: 'שאלות? צור/י קשר עם {name} ישירות.',
    bookingNotFound: 'ההזמנה לא נמצאה',
    bookingNotFoundDesc: 'ייתכן שהקישור פג תוקף או שההזמנה כבר לא קיימת.',
    min: 'דק\'',

    selectNewTime: 'בחרו תאריך ושעה חדשים',
    confirmNewTime: 'אישור המועד החדש',
    loadingTimes: 'טוען מועדים פנויים...',
    noTimesAvailable: 'אין מועדים פנויים ביום זה',
    timesCouldNotLoad: 'לא הצלחנו לטעון את המועדים הפנויים',
    timesTryAgain: 'אפשר לנסות שוב בעוד רגע',
    pickAnotherDay: 'אנא בחרו יום אחר.',
    currentAppointment: 'המועד הנוכחי',
    rescheduling: 'משנה מועד…',
    rescheduleFailed: 'לא הצלחנו לשנות את המועד. נסו שוב.',
    rescheduleSessionRequired:
      'פתחו את זה מהמפגש שתרצו להעביר, כדי שנדע איזה מהם לשנות.',
    back: 'חזרה',
    cannotReschedule: 'לא ניתן לשנות מועד',
    movedBadge: 'המועד שונה',
    rescheduleTooLate: 'אפשר לשנות את הפגישה רק יותר מ־{hours} שעות לפני תחילתה.',
    rescheduleLimit: 'כבר העברת את הפגישה הזאת {limit} פעמים. כדי לשנות שוב, אפשר ליצור קשר.',
    cancelTooLate: 'אפשר לבטל את הפגישה רק יותר מ־{hours} שעות לפני תחילתה.',
    cancelAskBusiness: 'כדי לבטל עכשיו, אפשר ליצור קשר:',
    invalidLink: 'הקישור הזה פג. אפשר לבקש מהעסק קישור חדש.',
    notReschedulable: 'לא ניתן עוד לשנות את הפגישה הזו.',
    rescheduleAlreadyHeld: 'הפגישה הזו כבר התקיימה, אין מה לשנות.',
    rescheduleAlreadyCancelled: 'הפגישה הזו בוטלה, אין מה לשנות.',
    makeUpTitle: 'קביעת פגישת השלמה',
    makeUpSubtitle: 'בחרו תאריך ושעה חדשים לפגישה שהוחמצה',
    makeUpConfirm: 'קביעת הפגישה',
    makeUpDoneTitle: 'פגישת ההשלמה נקבעה',
    makeUpDoneDesc:
      'הפגישה החדשה אושרה. הפגישה שהוחמצה נשארת ברשומות שלך, יחד עם כל סכום שטרם שולם עבורה.',
    makeUpDoneChargedDesc:
      'הפגישה החדשה אושרה, והיא מחויבת כמו שאר הפגישות בחבילה: החשבונית תישלח לאחר שתתקיים. הפגישה שהוחמצה נשארת ברשומות שלך.',
    notCancellable: 'לא ניתן עוד לבטל את הפגישה הזו.',
    slotTaken: 'השעה הזו נתפסה בזמן שבחרת. אפשר לבחור אחרת.',
    yourBookingIs: 'הפגישה שלך',
    backToBooking: 'חזרה להזמנה',
    rescheduledTitle: 'המועד שונה!',
    rescheduledDesc: 'הפגישה שלך נקבעה מחדש.',
    newAppointmentTime: 'המועד החדש',
    confirmationEmail: 'מייל אישור יישלח אליך בקרוב.',
    loadFailed: 'לא הצלחנו לטעון מועדים חלופיים',
    weekdaysShort: 'א,ב,ג,ד,ה,ו,ש',
    viewUpdatedBooking: 'צפייה בהזמנה המעודכנת',
    timesShownIn: 'כל השעות מוצגות לפי {zone}, השעון המקומי של העסק.',

    cancelTitle: 'ביטול הפגישה',
    cancelConfirm: 'לבטל את הפגישה?',
    cancelWarning: 'לא ניתן לבטל את הפעולה. אם תשנו את דעתכם, יהיה צורך לקבוע מחדש.',
    cancelReason: 'סיבת הביטול (לא חובה)',
    cancelReasonPlaceholder: 'אפשר לספר לעסק מה הסיבה.',
    cancelReasonWhy: 'למה אתם מבטלים?',
    cancelReason_client_unavailable: 'צץ לי משהו',
    cancelReason_client_unwell: 'אני לא מרגיש טוב',
    cancelReason_client_rescheduling: 'אני צריך שעה אחרת',
    cancelReason_client_no_longer_needed: 'אני לא צריך את זה יותר',
    cancelReason_client_cost: 'המחיר',
    cancelReason_other: 'סיבה אחרת',
    confirmCancel: 'כן, בטלו את הפגישה',
    keepAppointment: 'השאירו את הפגישה',
    cancelling: 'מבטל…',
    cancelFailed: 'לא הצלחנו לבטל. נסו שוב.',
    cancelledTitle: 'הפגישה בוטלה',
    cancelledDesc: 'הפגישה שלך בוטלה. אישור נשלח אליך.',
    cannotCancel: 'לא ניתן לבטל',
    bookAgain: 'קביעת פגישה חדשה',

    loadingError: 'לא ניתן לטעון את הטופס',
    backToBookingDetails: 'חזרה לפרטי ההזמנה',
    formAlreadyCompleted: 'הטופס כבר מולא',
    formAlreadyCompletedDesc: 'כבר שלחת את טופס הקליטה לפגישה זו. מחכים לראותך!',
    noIntakeRequired: 'לא נדרש טופס קליטה',
    noIntakeRequiredDesc: 'לא הוגדר טופס קליטה לפגישה זו. הכל מוכן!',
    thankYou: 'תודה רבה!',
    thankYouDesc: 'טופס הקליטה נשלח בהצלחה. מחכים לך בפגישה!',
    yourAppointment: 'הפגישה שלך',
    viewBookingDetails: 'צפייה בפרטי ההזמנה',
    completeIntakeForm: 'מלא/י את טופס הקליטה',
    helpUsPrepare: 'עזור/י לנו להתכונן לפגישה שלך',
    required: 'שדה חובה',
    yes: 'כן',
    no: 'לא',
    chooseFile: 'בחרו קובץ',
    uploading: 'מעלים...',
    uploadFailed: 'לא הצלחנו להעלות את הקובץ.',
    fileTooLarge: 'הקובץ גדול מ‑10MB. נסו קובץ קטן יותר.',
    fileTypeNotAccepted: 'אי אפשר לשלוח כאן קובץ מסוג זה. תמונות, PDF ומסמכי Word, Excel או טקסט — כן.',
    uploadNotCollecting: 'הטופס כבר לא מקבל קבצים.',
    remove: 'הסרה',
    select: 'בחר/י...',
    submitting: 'שולח...',
    submitForm: 'שליחת הטופס',

    invoice: 'חשבונית',
    paymentReceived: 'התשלום התקבל',
    paymentReceivedDesc: 'תודה! התשלום שלך עובד בהצלחה.',
    paymentCancelled: 'התשלום בוטל',
    paymentCancelledDesc: 'התשלום שלך בוטל. אפשר לנסות שוב.',
    billCancelled: 'החשבון הזה בוטל',
    billCancelledDesc: 'אין מה לשלם.',
    billCancelledBadge: 'בוטל',
    billTo: 'לכבוד',
    from: 'מאת',
    invoiceNumber: 'חשבונית מס׳',
    issueDate: 'תאריך הנפקה',
    dueDate: 'לתשלום עד',
    dueOnServiceDate: 'לתשלום במועד השירות',
    description: 'תיאור',
    qty: 'כמות',
    price: 'מחיר',
    amount: 'סכום',
    subtotal: 'סכום ביניים',
    total: 'סה"כ לתשלום',
    includesTax: 'כולל',
    paymentOptions: 'אפשרויות תשלום',
    payByCardLoading: 'טוען תשלום בכרטיס אשראי\u2026',
    payAlreadySettled: 'ספק הסליקה שלנו מראה שהתשלום כבר בוצע. בדקו מול העסק לפני תשלום נוסף.',
    payOnline: 'שלם בכרטיס אשראי',
    bankTransfer: 'העברה בנקאית',
    bank: 'בנק',
    account: 'מספר חשבון',
    routingBranch: 'סניף',
    includeInvoiceNumber: 'נא לציין את מספר החשבונית {invoiceNumber} בהעברה.',
    paymentInstructions: 'הוראות תשלום',
    contactForPayment: 'ניתן ליצור קשר עם {businessName} לתיאום תשלום.',
    paid: 'שולם',
    refunded: 'הוחזר',
    overdue: 'באיחור',
    bookingFor: 'הזמנה עבור {name}',
    thankYouBusiness: 'תודה רבה!',
    copy: 'העתקה',
    copied: 'הועתק',

    bookWith: 'הזמנה אצל',
    selectService: 'בחר שירות להתחלה',
    contactWith: 'יצירת קשר עם',
    getInTouch: 'נשמח לשמוע ממך',
    poweredBy: 'מופעל על ידי AgentPilot',
    privacyNotice: 'הצהרת פרטיות',
    noServices: 'לעסק הזה אין כרגע שירותים שניתן להזמין אונליין.',

    contactDetails: 'יצירת קשר',
    openingHours: 'שעות פעילות',
    address: 'כתובת',
    phone: 'טלפון',
    email: 'אימייל',
    whatsapp: 'וואטסאפ',
    visitWebsite: 'לאתר שלנו',
    closed: 'סגור',
    sunday: 'ראשון',
    monday: 'שני',
    tuesday: 'שלישי',
    wednesday: 'רביעי',
    thursday: 'חמישי',
    friday: 'שישי',
    saturday: 'שבת',

    notFoundTitle: 'הדף לא נמצא',
    notFoundDesc: 'לא הצלחנו למצוא את מה שחיפשת. בדקו את הקישור.',
    expiredTitle: 'הקישור כבר לא פעיל',
    expiredDesc: 'ייתכן שהעסק החליף או כיבה את הקישור הזה.',
    invoiceLinkExpiredDesc: 'בקשו מהעסק לשלוח את החשבונית שוב ותקבלו קישור חדש.',
    errorTitle: 'משהו השתבש',
    errorDesc: 'נסו שוב בעוד רגע.',
    unavailableTitle: 'קישור ההזמנה חלקי',
    unavailableDesc: 'פתחו את הקישור המלא ממייל האישור, או צרו קשר ישירות עם העסק.',
    tryAgain: 'נסו שוב',
    loading: 'טוען…',
  },
};

/** Coerce anything to a supported locale. */
export function toLocale(value: string | null | undefined): Locale {
  return value && isValidLocale(value) ? value : defaultLocale;
}

/**
 * One string, with `{name}`-style substitution.
 *
 * Falls back through English to the key itself, so a missing translation shows
 * readable English rather than a blank space on a customer's invoice.
 */
export function publicT(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>
): string {
  let text = publicMessages[locale]?.[key] ?? publicMessages.en[key] ?? key;

  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replace(`{${name}}`, String(value));
    }
  }

  return text;
}

/** A reader bound to one locale. */
export function createPublicT(locale: Locale) {
  return (key: string, params?: Record<string, string | number>) => publicT(locale, key, params);
}

const LOCALE_CODES: Record<Locale, string> = { en: 'en-US', es: 'es-ES', he: 'he-IL' };

/** The `Intl` locale for a business language. */
export function localeCode(locale: Locale): string {
  return LOCALE_CODES[locale] ?? 'en-US';
}

export function formatPublicDate(
  value: Date | string,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' },
  /**
   * The clock to read the instant on — the BUSINESS's zone, not the reader's.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THIS IS A PARAMETER AND NOT LEFT TO THE OPTIONS BAG
   *
   * `timeZone` was always legal inside `options`, and exactly one of six call
   * sites passed it. The other five printed the client's device clock while the
   * TIME beside them printed the business's, so one appointment card could name
   * the right hour on the wrong day. An optional field buried in an options
   * object is not a thing callers remember.
   *
   * Separate from `options` so a caller can add the zone without restating the
   * default `{ weekday, year, month, day }` — restating it is how two surfaces
   * end up formatting the same date differently.
   *
   * Applied LAST, so it cannot be overridden by `options.timeZone`. That is the
   * same rule, for the same reason, as `timeZoneOptions` on the business side:
   * a call site reaching past this is either re-introducing the bug or doing
   * something deliberate enough to reach for `Intl` directly.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * NOT FOR A BARE SQL `DATE`
   *
   * A `due_date` is a day with no time and no zone. It parses to midnight UTC,
   * so reading it on a zone WEST of UTC moves it to the previous day — the
   * business's zone is the wrong answer there and `'UTC'` is the right one.
   * This takes an instant; a calendar day is a different question.
   * ───────────────────────────────────────────────────────────────────────────
   */
  timeZone?: string | null
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(localeCode(locale), {
    ...options,
    ...(timeZone ? { timeZone } : {}),
  });
}

/**
 * A calendar DAY, formatted from its own parts.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS, AND WHY IT TAKES NO ZONE
 *
 * A `due_date` is a SQL DATE: a day, with no time and no zone in it. Four call
 * sites pushed one through `new Date(...)`, which invents midnight UTC, and
 * then handed `formatPublicDate` the string `'UTC'` to undo the invention.
 *
 * That worked, but only by coincidence — UTC is not the day's clock, it is an
 * artefact of the parse — and it put UTC into surfaces whose rule is that every
 * date and time a client reads is the BUSINESS's. The zone also had to be
 * repeated at every call site, so one omission silently moved a payment
 * deadline by a day.
 *
 * Reading the parts directly removes the question. `2026-11-23` is the 23rd of
 * November on every clock on earth, because no instant is ever constructed.
 *
 * For an INSTANT — when a payment actually landed, when a meeting starts — use
 * `formatPublicDate` with the business's zone. That is a different question and
 * it genuinely needs a clock.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function formatPublicDay(
  value: string | null | undefined,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }
): string {
  if (!value) return '';

  /* Tolerates a full timestamp by taking its date half: some rows carry
     `2026-11-23` and some `2026-11-23T00:00:00+00:00`, and both mean the day. */
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return '';

  const [, year, month, day] = match;

  /*
   * Built with LOCAL parts, then formatted with no `timeZone`. Both halves use
   * the same clock, whichever it is, so the parts come back out exactly as they
   * went in. Passing a zone here would reintroduce the shift.
   */
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(date.getTime())) return '';

  return date.toLocaleDateString(localeCode(locale), options);
}

/**
 * A time of day, in the business's clock.
 *
 * 24-hour for Hebrew — Israel does not write `2:30 PM`, and the cancel page
 * printing one while the page before it printed `14:30` made two screens of one
 * journey disagree about the same appointment.
 */
export function formatPublicTime(value: Date | string, locale: Locale, timeZone?: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  return date.toLocaleTimeString(localeCode(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: locale !== 'he',
    ...(timeZone ? { timeZone } : {}),
  });
}

export function formatPublicMoney(amount: number, currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(localeCode(locale), {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    // An unrecognised currency code must not take a price off the page.
    return `${amount} ${currency}`;
  }
}

/**
 * The name of a timezone, in the reader's language.
 *
 * A client abroad has to be told WHICH clock the hours are on, or 09:00 is an
 * invitation to arrive at the wrong time.
 */
export function timeZoneLabel(timeZone: string, locale: Locale): string {
  try {
    const parts = new Intl.DateTimeFormat(localeCode(locale), {
      timeZone,
      timeZoneName: 'long',
    }).formatToParts(new Date());
    return parts.find(part => part.type === 'timeZoneName')?.value || timeZone;
  } catch {
    return timeZone;
  }
}

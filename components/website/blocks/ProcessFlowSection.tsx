'use client';

/**
 * Process Flow Section
 *
 * A unified, self-contained section that orchestrates the entire client journey:
 * Services → DateTime → Details → Payment → Intake → Confirmation
 *
 * This section:
 * - Uses existing block designs for consistency
 * - Fetches capabilities dynamically (Scheduling, Payments, Forms)
 * - Provides slider navigation between steps (RTL-aware)
 * - Connects data between steps (service → booking → payment)
 *
 * The flow is configured via the `flow` prop which determines which steps are shown.
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Calendar, Clock, CreditCard, FileText, Check, ArrowLeft, ArrowRight,
  Loader2, User, Mail, Phone, ChevronLeft, ChevronRight, Shield, Lock,
  ClipboardList
} from 'lucide-react';
import type { ServicePaymentPlan } from '@/lib/business-os/servicePaymentPlan';
import type { BlockRendererProps, FlowStep, FormField, SelectedServiceData } from './types';
import { flowHasScheduling, flowHasClientInfo } from './types';
import { matchServiceByName, flowForService, hasJourneyFacts } from './bookingAction';
import { IntakeFormStep, type IntakeTemplate } from './IntakeFormStep';
import { businessDateKey, shiftBusinessDateKey } from '@/lib/scheduling/businessTime';

/*
 * How far ahead a service takes bookings when it has never been configured.
 *
 * Imported rather than repeated: this page and the owner's own settings must
 * not disagree about an unset value, and they did — the number lived in three
 * files and moving one of them would have left a client offered dates the
 * business had not agreed to take.
 */
import { DEFAULT_ADVANCE_BOOKING_DAYS, bookableDaysFor } from '@/lib/scheduling/bookingWindow';

/**
 * How many day buttons the strip shows at once.
 *
 * A fortnight, which is what this strip held in total before it could be
 * paged — so a business that never set a longer window sees what it saw
 * before, and one that did now has somewhere to go.
 */
const DATES_PER_PAGE = 14;
import { StripePaymentForm } from './StripePaymentForm';
import { PlanPaymentList } from './PlanPaymentList';
import { ConsentCheckbox, type ConsentCopy } from '@/components/public/ConsentCheckbox';
import { useConsentCopy, consentPayload } from '@/hooks/useConsentCopy';
import { fromBusinessLocalInput } from '@/lib/scheduling/businessTime';
import { servicePriceLabel } from '@/lib/website-builder/serviceCard';
import { resolveVisitorSessionId } from '@/lib/analytics/visitorSession';

// ============================================================================
// TYPES
// ============================================================================

export interface Service {
  id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  /**
   * How far ahead this service accepts bookings.
   *
   * The business's own setting. Null or absent means it was never configured,
   * and the strip falls back to the same 30 the repository defaults to.
   */
  advance_booking_days?: number | null;
  price: number | null;
  currency: string;
  icon?: string;
  /**
   * How this service may be paid over time.
   *
   * Absent for most services, and the steps then show a single price as they
   * always have. Present, it is what the client is agreeing to — so the summary
   * has to say the split, not just the total.
   */
  paymentPlan?: ServicePaymentPlan;
  /*
   * The facts this service's own journey is built from.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The catalogue endpoint has always published them and this mapping dropped
   * them, so a service CHOSEN INSIDE the dialog arrived with no journey of its
   * own and the page's stored flow was used instead. A course that is bought
   * rather than booked then asked the client to pick an hour, because the other
   * services on the page have one.
   *
   * Optional because a row assembled somewhere older may not carry them, and
   * the page's flow is still the best available answer for that one.
   * ───────────────────────────────────────────────────────────────────────────
   */
  is_scheduled?: boolean | null;
  collection?: 'online' | 'invoice' | null;
  sale_mode?: 'direct' | 'proposal' | null;
}

export interface TimeSlot {
  start: string;
  end: string;
  available: boolean;
  display_time?: string; // Pre-formatted display time from API
}

interface ProcessFlowContent {
  title?: string;
  subtitle?: string;
  flow?: FlowStep[];
  intake_form_id?: string;
  intake_fields?: FormField[];
  /*
   * Pre-selected service - skips service selection step.
   *
   * THE SHARED TYPE, not a copy of its fields. This was a hand-written twin
   * that had fallen four fields behind — no journey facts and no `sale_mode` —
   * so a service arriving with its journey attached lost it at this boundary
   * and the page's flow was used for it instead. The copy is what made that
   * invisible: every caller passes a `SelectedServiceData` and the compiler had
   * nothing to compare it against.
   */
  initialService?: SelectedServiceData;
}

type CurrentStep = 'services' | 'datetime' | 'details' | 'request' | 'payment' | 'intake' | 'confirmation';

/** The controls for the step on screen, for a host that draws its own footer. */
export interface ProcessFlowFooterActions {
  onBack?: () => void;
  backLabel: string;
  primary?: { label: string; onClick: () => void; disabled?: boolean; busy?: boolean };
  /** Shown in place of the label while the primary action runs. */
  busyLabel: string;
}

// Localized labels
export const LABELS = {
  en: {
    chooseService: 'Choose a Service',
    selectDate: 'Select a Date',
    earlierDates: 'Earlier dates',
    dayClosed: 'Closed on this day',
    laterDates: 'Later dates',
    selectTime: 'Select a Time',
    yourDetails: 'Your Details',
    name: 'Your Name',
    email: 'Email Address',
    phone: 'Phone Number',
    notes: 'Notes (optional)',
    notesPlaceholder: 'Any special requests or notes...',
    backToServices: 'Back to services',
    backToDateTime: 'Back to date & time',
    back: 'Back',
    noServices: 'No services available at this time.',
    noSlots: 'No available times for this date',
    noHoursOwnerTitle: 'Clients cannot pick a time yet',
    noHoursOwnerBody: 'You have not set any working hours, so this step has an empty calendar. It also stops the website being published.',
    noHoursOwnerCta: 'Set working hours',
    loading: 'Loading...',
    bookNow: 'Book Now',
    continueToPayment: 'Continue to Payment',
    continueToQuestions: 'Continue to Questions',
    confirmBooking: 'Confirm Booking',
    completePayment: 'Complete Payment',
    securePayment: 'Secure payment for your booking',
    pay: 'Pay',
    securePaymentLabel: 'Secure payment',
    poweredByStripe: 'Powered by Stripe',
    processing: 'Processing...',
    confirmingBooking: 'Confirming booking...',
    submitting: 'Submitting...',
    aFewQuestions: 'A Few Questions',
    helpUsPrepare: 'Help us prepare for your appointment',
    completeBooking: 'Complete Booking',
    bookingConfirmed: 'Booking Confirmed!',
    requestSent: 'Request sent',
    requestSentBody: 'We\u2019ll send you a quote by email. Nothing to do for now.',
    requestSentWithMeeting: 'Your meeting is booked. We\u2019ll send a quote after it.',
    requestCta: 'Request a quote',
    errSendRequest: 'Could not send your request. Please try again.',
    confirmationEmailSent: 'We\'ve sent a confirmation email to',
    bookingDetails: 'Booking Details',
    service: 'Service',
    date: 'Date',
    time: 'Time',
    duration: 'Duration',
    bookAnotherService: 'Book Another Service',
    minutes: 'min',
    hours: 'hours',
    hour: 'hour',
    days: 'days',
    day: 'day',
    free: 'Free',
    priceOnRequest: 'Price on request',
    dueToday: 'Due today',
    nothingDueToday: 'Nothing due today',
    paidToday: 'Paid today',
    paymentPlan: 'Payment plan',
    planTotal: 'Total',
    planThen: 'Then',
    planThenValue: '{count} × {amount}, {frequency}',
    frequency: { weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly', quarterly: 'quarterly' },
    namePlaceholder: 'Your full name',
    emailPlaceholder: 'you@example.com',
    phonePlaceholder: 'Your phone number',
    errRequiredFields: 'Please fill in all required fields',
    errSelectDateTime: 'Please select a date and time',
    errLoadTimes: 'Failed to load available times',
    errCreateBooking: 'Failed to create booking. Please try again.',
    errSubmit: 'Failed to submit. Please try again.',
    errMissingIntake: 'Missing intake template or booking',
    errPaymentInit: 'Failed to initialize payment',
    errPaymentInitRetry: 'Failed to initialize payment. Please try again.',
    errFieldRequired: 'Please fill in this field',
    errEmailInvalid: 'Please enter a valid email address'
  },
  es: {
    chooseService: 'Elige un Servicio',
    selectDate: 'Selecciona una Fecha',
    earlierDates: 'Fechas anteriores',
    dayClosed: 'Cerrado este día',
    laterDates: 'Fechas posteriores',
    selectTime: 'Selecciona una Hora',
    yourDetails: 'Tus Datos',
    name: 'Tu Nombre',
    email: 'Correo Electrónico',
    phone: 'Teléfono',
    notes: 'Notas (opcional)',
    notesPlaceholder: 'Solicitudes especiales o notas...',
    backToServices: 'Volver a servicios',
    backToDateTime: 'Volver a fecha y hora',
    back: 'Volver',
    noServices: 'No hay servicios disponibles en este momento.',
    noSlots: 'No hay horarios disponibles para esta fecha',
    noHoursOwnerTitle: 'Los clientes aún no pueden elegir hora',
    noHoursOwnerBody: 'No has configurado tu horario, así que este paso muestra un calendario vacío. También impide publicar el sitio.',
    noHoursOwnerCta: 'Configurar horario',
    loading: 'Cargando...',
    bookNow: 'Reservar Ahora',
    continueToPayment: 'Continuar al Pago',
    continueToQuestions: 'Continuar a Preguntas',
    confirmBooking: 'Confirmar Reserva',
    completePayment: 'Completar Pago',
    securePayment: 'Pago seguro para tu reserva',
    pay: 'Pagar',
    securePaymentLabel: 'Pago seguro',
    poweredByStripe: 'Desarrollado por Stripe',
    processing: 'Procesando...',
    confirmingBooking: 'Confirmando reserva...',
    submitting: 'Enviando...',
    aFewQuestions: 'Unas Preguntas',
    helpUsPrepare: 'Ayúdanos a preparar tu cita',
    completeBooking: 'Completar Reserva',
    bookingConfirmed: '¡Reserva Confirmada!',
    requestSent: 'Solicitud enviada',
    requestSentBody: 'Te enviaremos un presupuesto por correo. No tienes que hacer nada más.',
    requestSentWithMeeting: 'Tu cita está reservada. Te enviaremos un presupuesto después.',
    requestCta: 'Solicitar presupuesto',
    errSendRequest: 'No pudimos enviar tu solicitud. Inténtalo de nuevo.',
    confirmationEmailSent: 'Hemos enviado un email de confirmación a',
    bookingDetails: 'Detalles de la Reserva',
    service: 'Servicio',
    date: 'Fecha',
    time: 'Hora',
    duration: 'Duración',
    bookAnotherService: 'Reservar Otro Servicio',
    minutes: 'min',
    hours: 'horas',
    hour: 'hora',
    days: 'días',
    day: 'día',
    free: 'Gratis',
    priceOnRequest: 'Precio a consultar',
    dueToday: 'A pagar hoy',
    nothingDueToday: 'Hoy no se paga nada',
    paidToday: 'Pagado hoy',
    paymentPlan: 'Plan de pago',
    planTotal: 'Total',
    planThen: 'Después',
    planThenValue: '{count} × {amount}, {frequency}',
    frequency: { weekly: 'semanal', biweekly: 'cada 2 semanas', monthly: 'mensual', quarterly: 'trimestral' },
    namePlaceholder: 'Tu nombre completo',
    emailPlaceholder: 'tu@ejemplo.com',
    phonePlaceholder: 'Tu número de teléfono',
    errRequiredFields: 'Completa todos los campos obligatorios',
    errSelectDateTime: 'Selecciona una fecha y una hora',
    errLoadTimes: 'No pudimos cargar los horarios disponibles',
    errCreateBooking: 'No pudimos crear la reserva. Inténtalo de nuevo.',
    errSubmit: 'No pudimos enviar. Inténtalo de nuevo.',
    errMissingIntake: 'Falta el formulario o la reserva',
    errPaymentInit: 'No pudimos iniciar el pago',
    errPaymentInitRetry: 'No pudimos iniciar el pago. Inténtalo de nuevo.',
    errFieldRequired: 'Completa este campo',
    errEmailInvalid: 'Introduce un correo electrónico válido'
  },
  he: {
    chooseService: 'בחר שירות',
    selectDate: 'בחר תאריך',
    earlierDates: 'תאריכים מוקדמים יותר',
    dayClosed: 'סגור ביום זה',
    laterDates: 'תאריכים מאוחרים יותר',
    selectTime: 'בחר שעה',
    yourDetails: 'הפרטים שלך',
    name: 'השם שלך',
    email: 'כתובת אימייל',
    phone: 'מספר טלפון',
    notes: 'הערות (אופציונלי)',
    notesPlaceholder: 'בקשות מיוחדות או הערות...',
    backToServices: 'חזרה לשירותים',
    backToDateTime: 'חזרה לתאריך ושעה',
    back: 'חזרה',
    noServices: 'אין שירותים זמינים כרגע.',
    noSlots: 'אין שעות זמינות לתאריך זה',
    noHoursOwnerTitle: 'לקוחות עדיין לא יכולים לבחור שעה',
    noHoursOwnerBody: 'לא הגדרת שעות פעילות, ולכן השלב הזה מציג לוח ריק. זה גם מונע את פרסום האתר.',
    noHoursOwnerCta: 'הגדר שעות פעילות',
    loading: '...טוען',
    bookNow: 'הזמן עכשיו',
    continueToPayment: 'המשך לתשלום',
    continueToQuestions: 'המשך לשאלות',
    confirmBooking: 'אשר הזמנה',
    completePayment: 'השלם תשלום',
    securePayment: 'תשלום מאובטח להזמנה שלך',
    pay: 'שלם',
    securePaymentLabel: 'תשלום מאובטח',
    poweredByStripe: 'מופעל על ידי Stripe',
    processing: '...מעבד',
    confirmingBooking: '...מאשר הזמנה',
    submitting: '...שולח',
    aFewQuestions: 'כמה שאלות',
    helpUsPrepare: 'עזור לנו להתכונן לפגישה שלך',
    completeBooking: 'השלם הזמנה',
    bookingConfirmed: '!ההזמנה אושרה',
    requestSent: 'הבקשה נשלחה',
    requestSentBody: 'נשלח לך הצעת מחיר למייל. אין צורך לעשות דבר עכשיו.',
    requestSentWithMeeting: 'הפגישה נקבעה. נשלח הצעת מחיר לאחריה.',
    requestCta: 'בקשת הצעת מחיר',
    errSendRequest: 'לא הצלחנו לשלוח את הבקשה. נסו שוב.',
    confirmationEmailSent: 'שלחנו אימייל אישור אל',
    bookingDetails: 'פרטי ההזמנה',
    service: 'שירות',
    date: 'תאריך',
    time: 'שעה',
    duration: 'משך',
    bookAnotherService: 'הזמן שירות נוסף',
    minutes: 'דק׳',
    hours: 'שעות',
    hour: 'שעה',
    days: 'ימים',
    day: 'יום',
    free: 'חינם',
    priceOnRequest: 'מחיר לפי בקשה',
    dueToday: 'לתשלום היום',
    nothingDueToday: 'אין תשלום היום',
    paidToday: 'שולם היום',
    paymentPlan: 'תוכנית תשלומים',
    planTotal: 'סה״כ',
    planThen: 'לאחר מכן',
    planThenValue: '{count} × {amount}, {frequency}',
    frequency: { weekly: 'שבועי', biweekly: 'כל שבועיים', monthly: 'חודשי', quarterly: 'רבעוני' },
    namePlaceholder: 'השם המלא שלכם',
    emailPlaceholder: 'you@example.com',
    phonePlaceholder: 'מספר הטלפון שלכם',
    errRequiredFields: 'נא למלא את כל שדות החובה',
    errSelectDateTime: 'נא לבחור תאריך ושעה',
    errLoadTimes: 'לא הצלחנו לטעון את השעות הפנויות',
    errCreateBooking: 'לא הצלחנו ליצור את ההזמנה. נסו שוב.',
    errSubmit: 'לא הצלחנו לשלוח. נסו שוב.',
    errMissingIntake: 'חסר טופס או הזמנה',
    errPaymentInit: 'לא הצלחנו להתחיל את התשלום',
    errPaymentInitRetry: 'לא הצלחנו להתחיל את התשלום. נסו שוב.',
    errFieldRequired: 'נא למלא שדה זה',
    errEmailInvalid: 'נא להזין כתובת אימייל תקינה'
  }
};

/**
 * A duration in days / hours / minutes, or nothing at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT CAN RETURN NULL
 *
 * The parameter was typed `number` and trusted. A service that carries no
 * duration — anything not scheduled, which is every invoiced or
 * pay-up-front offer — reaches this with null, `null < 60` is true in
 * JavaScript, and the template literal renders it: "null min", printed under
 * the service name on the booking dialog's summary.
 *
 * Returning null rather than a tidied "0 min" is the point. A service with no
 * duration is not a service that lasts zero minutes; it is one where the
 * question does not apply, and the honest rendering is to say nothing. Every
 * caller checks.
 */
function formatDuration(
  minutes: number | null | undefined,
  labels: typeof LABELS['en']
): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }

  if (minutes < 60) {
    return `${minutes} ${labels.minutes}`;
  }

  const days = Math.floor(minutes / (24 * 60));
  const remainingMinutes = minutes % (24 * 60);
  const hours = Math.floor(remainingMinutes / 60);
  const mins = remainingMinutes % 60;

  const parts: string[] = [];

  if (days > 0) {
    parts.push(`${days} ${days === 1 ? labels.day : labels.days}`);
  }
  if (hours > 0) {
    parts.push(`${hours} ${hours === 1 ? labels.hour : labels.hours}`);
  }
  if (mins > 0 && days === 0) { // Only show minutes if no days (avoid too much detail)
    parts.push(`${mins} ${labels.minutes}`);
  }

  return parts.join(' ');
}

// Helper function to format amount with currency
function formatAmount(amount: number | null, currency: string, locale: string, freeLabel: string): string {
  if (amount === null || amount === 0) return freeLabel;
  // Map currency symbols to ISO codes
  const currencyMap: Record<string, string> = {
    '₪': 'ILS', '$': 'USD', '€': 'EUR', '£': 'GBP',
    'ILS': 'ILS', 'USD': 'USD', 'EUR': 'EUR', 'GBP': 'GBP'
  };
  const isoCode = currencyMap[currency] || currency.toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: isoCode
    }).format(amount);
  } catch {
    // Fallback if currency code is still invalid
    return `${currency}${amount.toFixed(2)}`;
  }
}

// ============================================================================
// STEP INDICATOR (from existing design pattern)
// ============================================================================

interface StepIndicatorProps {
  steps: CurrentStep[];
  currentStep: CurrentStep;
  completedSteps: CurrentStep[];
  primaryColor: string;
  isRTL: boolean;
}

function StepIndicator({ steps, currentStep, completedSteps, primaryColor, isRTL }: StepIndicatorProps) {
  const stepIcons: Record<CurrentStep, React.ReactNode> = {
    services: <Calendar className="w-4 h-4" />,
    datetime: <Clock className="w-4 h-4" />,
    details: <User className="w-4 h-4" />,
    // The request is an envelope going out, not a transaction.
    request: <FileText className="w-4 h-4" />,
    payment: <CreditCard className="w-4 h-4" />,
    intake: <FileText className="w-4 h-4" />,
    confirmation: <Check className="w-4 h-4" />
  };

  const currentIndex = steps.indexOf(currentStep);

  return (
    <div className="flex items-center justify-center gap-2 mb-8" dir={isRTL ? 'rtl' : 'ltr'}>
      {steps.map((step, index) => {
        const isActive = step === currentStep;
        const isCompleted = completedSteps.includes(step);
        const isPast = index < currentIndex;

        return (
          <div key={step} className="flex items-center">
            {index > 0 && (
              <div
                className={`w-8 h-0.5 mx-1 transition-colors ${
                  isPast || isCompleted ? '' : 'ap-card-2'
                }`}
                style={isPast || isCompleted ? { backgroundColor: primaryColor } : {}}
              />
            )}
            <div
              className={`flex items-center justify-center w-8 h-8 rounded-full transition-all ${
                isActive
                  ? 'text-white shadow-lg'
                  : isCompleted || isPast
                  ? 'text-white'
                  : 'ap-card-2 ap-ink-3'
              }`}
              style={
                isActive || isCompleted || isPast
                  ? { backgroundColor: primaryColor, opacity: isActive ? 1 : 0.7 }
                  : {}
              }
            >
              {isCompleted ? <Check className="w-4 h-4" /> : stepIcons[step]}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// SERVICES STEP (matches ServicesBlock design)
// ============================================================================

interface ServicesStepProps {
  services: Service[];
  loading: boolean;
  primaryColor: string;
  onSelect: (service: Service) => void;
  isRTL: boolean;
  labels: typeof LABELS.en;
  theme?: BlockRendererProps['theme'];
}

export function ServicesStep({ services, loading, primaryColor, onSelect, isRTL, labels, theme }: ServicesStepProps) {
  /*
   * What the catalogue card says where the price goes.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The two cases were the wrong way round. `price === null` — nobody has set
   * one — returned "Free", while `price === 0` — priced, at zero — fell through
   * and rendered "₪0". So a free intro call read as a pricing error on the one
   * screen a client sees before choosing, and a service with no price at all
   * announced itself as free.
   *
   * `servicePriceLabel` is the platform's answer to this question and already
   * had it right; the catalogue was simply not asking it. It also gets the case
   * neither branch above could: a QUOTED service is priced at zero in the
   * database, and "Free" is the worst possible word for a job that has not been
   * quoted yet.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const formatPrice = (service: Service) => {
    const symbols: Record<string, string> = { USD: '$', EUR: '€', ILS: '₪', GBP: '£' };
    const figure =
      service.price === null ? null : `${symbols[service.currency] || '$'}${service.price}`;

    return (
      servicePriceLabel(
        { price: figure, priceRaw: service.price, sale_mode: service.sale_mode },
        { free: labels.free, onRequest: labels.priceOnRequest }
      ) ?? ''
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-8 h-8 animate-spin ap-ink-3" />
      </div>
    );
  }

  if (services.length === 0) {
    return (
      <div className="text-center py-12 ap-ink-3">
        <Calendar className="w-12 h-12 mx-auto mb-4 opacity-50" />
        <p>{labels.noServices}</p>
      </div>
    );
  }

  return (
    /*
     * The same offer list the website shows.
     *
     * A smart link is often the ONLY surface a business has, and this is the
     * first thing anyone sees on it. It rendered its own bordered cards while
     * the website beside it listed the same services as numbered ruled rows —
     * so a client following a link from Instagram met a different design from
     * the one they would have met on the site, for identical content.
     *
     * `apc-rows` / `apc-row-item` are the vocabulary the templates dress, so
     * this now becomes rules under Stone and Warm and cards under Bold, exactly
     * as the services section does. Nothing about the booking behaviour moves:
     * it is the same button calling the same `onSelect`.
     */
    <div className="space-y-3" dir={isRTL ? 'rtl' : 'ltr'}>
      <h3
        className="text-lg font-semibold ap-ink mb-4"
        style={{ fontFamily: 'var(--ap-font-heading)' }}
      >
        {labels.chooseService}
      </h3>
      {/*
        The template's own row vocabulary, given the children it expects.

        ────────────────────────────────────────────────────────────────────────
        `apc-rows` / `apc-row-item` / `apc-idx` / `apc-price` are deliberate — see
        the note above: a client following a smart link should meet the same
        design as the website, and these are what the themes dress.

        What was wrong was the SHAPE, not the classes. The template lays a row
        out as a grid:

          .apc-row-item { display: grid; grid-template-columns: 42px 1fr 1.3fr auto }

        which expects the three children `ServicesBlock` gives it — the index,
        the name block, and the end block. This gave it TWO, with the price
        nested inside a flex wrapper alongside the name. So both columns of
        content landed in the single `1fr` cell: names wrapped one word per line
        against a wide blank, and a long price ("הצעת מחיר לפי בקשה") ran across
        the name beside it.

        Three children now, and the same `sm:grid-cols-[1fr_auto]` fallback
        `ServicesBlock` carries for themes that do not define the four-column
        rule — so the two lists cannot lay out differently.
        ────────────────────────────────────────────────────────────────────────
      */}
      <div className="apc-rows space-y-3">
      {services.map((service, index) => (
        <button
          key={service.id}
          onClick={() => onSelect(service)}
          className="apc-row-item w-full p-4 ap-card border ap-line rounded-xl text-start ap-hover-line hover:shadow-sm transition-all group grid gap-x-6 gap-y-2 sm:grid-cols-[1fr_auto] sm:items-baseline"
        >
          <span className="apc-idx" aria-hidden="true">
            {String(index + 1).padStart(2, '0')}
          </span>

          {/* `min-w-0`, or a long unbroken name refuses to wrap and widens the
              whole column instead. */}
          <div className="min-w-0">
            <h4
              className="font-medium ap-ink group-hover:opacity-80"
              style={{ fontFamily: 'var(--ap-font-heading)' }}
            >
              {service.name}
            </h4>
            {service.description && (
              <p
                className="text-sm ap-ink-2 mt-1 line-clamp-2"
                style={{ fontFamily: 'var(--ap-font-body)' }}
              >
                {service.description}
              </p>
            )}
            {/* The clock only appears for something that takes time. */}
            {formatDuration(service.duration_minutes, labels) && (
              <div className="flex items-center gap-3 mt-2 text-sm ap-ink-3">
                <span className="flex items-center gap-1">
                  <Clock className="w-4 h-4" />
                  {formatDuration(service.duration_minutes, labels)}
                </span>
              </div>
            )}
          </div>

          <div
            className={`flex items-baseline gap-4 ${isRTL ? 'sm:justify-start' : 'sm:justify-end'}`}
          >
            <span
              className="apc-price font-semibold whitespace-nowrap"
              style={{ color: primaryColor }}
            >
              {formatPrice(service)}
            </span>
            {isRTL ? (
              <ChevronLeft className="w-5 h-5 ap-ink-3 group-ap-hover-ink flex-shrink-0" />
            ) : (
              <ChevronRight className="w-5 h-5 ap-ink-3 group-ap-hover-ink flex-shrink-0" />
            )}
          </div>
        </button>
      ))}
      </div>
    </div>
  );
}

// ============================================================================
// DATE TIME STEP (matches BookingWidgetBlock design)
// ============================================================================

interface DateTimeStepProps {
  service: Service;
  selectedDate: string;
  selectedSlot: TimeSlot | null;
  slots: TimeSlot[];
  loadingSlots: boolean;
  primaryColor: string;
  onDateSelect: (date: string) => void;
  onSlotSelect: (slot: TimeSlot) => void;
  onBack?: () => void;
  isRTL: boolean;
  labels: typeof LABELS.en;
  theme?: BlockRendererProps['theme'];
  locale?: string;
  /**
   * The editor is looking at this, not a client.
   *
   * The two audiences need opposite things from an empty calendar: a client is
   * told there is nothing on this date and moves on, while the business needs
   * to know it has set no hours AT ALL — which is a setting they have not
   * filled in, and the one gap that stops the site being published.
   */
  isPreview?: boolean;
  /** The business's clock, so the days offered are its days and not the visitor's. */
  businessTimezone?: string | null;
  /**
   * Days inside the window the business simply does not work.
   *
   * A weekday with no hours, or a date it closed — `windowsForDate` folds both
   * together on the server, so a holiday greys out exactly like a Sunday.
   */
  closedDates?: Set<string>;
  /** How far ahead this service takes bookings, as the server reported it. */
  advanceBookingDays?: number | null;
  /** The API's reason code, when it gave one. */
  slotsReason?: string | null;
}

export function DateTimeStep({
  service,
  selectedDate,
  selectedSlot,
  slots,
  loadingSlots,
  primaryColor,
  onDateSelect,
  onSlotSelect,
  onBack,
  isRTL,
  labels,
  theme,
  locale = 'en',
  isPreview = false,
  slotsReason = null,
  businessTimezone = null,
  closedDates,
  advanceBookingDays = null
}: DateTimeStepProps) {
  // Generate dates for next 14 days
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE DAYS THE BUSINESS SAYS IT CAN BE BOOKED ON, ON ITS OWN CALENDAR.
   *
   * This was a hardcoded fortnight built two ways wrong at once:
   *
   *   · `length: 14` ignored `advance_booking_days`, so a business that
   *     accepts bookings ninety days out could only be offered fourteen, and
   *     the strip simply ended with nowhere to go.
   *
   *   · `new Date()` then `toISOString()` builds the days on the VISITOR's
   *     clock and reduces them to a UTC date. For anyone east of UTC that
   *     drops the business's real last day off the end, and for anyone west it
   *     offers a first date the business considers yesterday.
   *
   * `businessDateKey` and `shiftBusinessDateKey` are the same helpers the
   * booking page uses, so all three surfaces now count days the same way.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const bookableDays = bookableDaysFor(advanceBookingDays ?? service.advance_booking_days);

  const zone = businessTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const firstBookableDay = businessDateKey(new Date(), zone);

  /* Paged a fortnight at a time: ninety buttons in one scroller is a worse
     control than fourteen, not a better one. */
  const [dateWindowStart, setDateWindowStart] = useState(0);

  useEffect(() => {
    setDateWindowStart(0);
  }, [service.id]);

  const visibleDays = Math.min(DATES_PER_PAGE, bookableDays - dateWindowStart);

  const dates = Array.from({ length: Math.max(0, visibleDays) }, (_, i) =>
    shiftBusinessDateKey(firstBookableDay, dateWindowStart + i)
  );

  const canGoEarlier = dateWindowStart > 0;
  const canGoLater = dateWindowStart + DATES_PER_PAGE < bookableDays;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHICH MONTH THE VISITOR IS LOOKING AT.
   *
   * The strip shows a weekday and a number. Over a fortnight that is enough —
   * "Tue 28" is obviously this month. Over ninety days it is not: paging
   * forward gives "31, 1, 2, 3" and no way to tell February from April, so a
   * client books a date and only the confirmation tells them the month.
   *
   * Named from the dates actually on screen, and showing both when the window
   * straddles a boundary, because that is the case where the day number alone
   * is most misleading.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const monthLabel = (() => {
    if (dates.length === 0) return '';

    const monthOf = (key: string) => {
      const [y, m] = key.split('-').map(Number);
      /* Noon, so no timezone can roll the label into a neighbouring month. */
      return new Date(y, m - 1, 1, 12, 0, 0);
    };

    const first = monthOf(dates[0]);
    const last = monthOf(dates[dates.length - 1]);

    const sameYear = first.getFullYear() === last.getFullYear();
    const name = (d: Date, withYear: boolean) =>
      d.toLocaleDateString(locale, withYear ? { month: 'long', year: 'numeric' } : { month: 'long' });

    if (first.getMonth() === last.getMonth() && sameYear) return name(first, true);

    return `${name(first, !sameYear)} – ${name(last, true)}`;
  })();

  const formatTime = (isoString: string) => {
    const date = new Date(isoString);
    return date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12: true });
  };

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Back button - only show if onBack is provided */}
      {onBack && (
        <button
          onClick={onBack}
          className="flex items-center gap-2 ap-ink-2 ap-hover-ink text-sm"
        >
          {isRTL ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
          {labels.backToServices}
        </button>
      )}

      {/* Selected service summary */}
      <div
        className="p-4 ap-card-2 rounded-xl"
        style={{ borderRadius: theme?.borderRadius || '0.75rem' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center"
            style={{ backgroundColor: `${primaryColor}15` }}
          >
            <Calendar className="w-5 h-5" style={{ color: primaryColor }} />
          </div>
          <div>
            <h4 className="font-medium ap-ink">{service.name}</h4>
            {formatDuration(service.duration_minutes, labels) && (
              <p className="text-sm ap-ink-3">{formatDuration(service.duration_minutes, labels)}</p>
            )}
          </div>
        </div>
      </div>

      {/* Date Selection */}
      <div>
        {/* The arrows sit WITH the dates they move, not above the section. */}
        <div className="flex items-center justify-between mb-3">
          <div className="min-w-0">
            <h4 className="text-sm font-medium ap-ink-2">{labels.selectDate}</h4>
            {monthLabel && (
              <p className="text-xs ap-ink-3 mt-0.5 truncate">{monthLabel}</p>
            )}
          </div>
          {(canGoEarlier || canGoLater) && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDateWindowStart(start => Math.max(0, start - DATES_PER_PAGE))}
                disabled={!canGoEarlier}
                aria-label={labels.earlierDates}
                title={labels.earlierDates}
                className="flex h-8 w-8 items-center justify-center rounded-lg ap-card-2 ap-ink-2 transition-opacity disabled:opacity-30"
              >
                <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setDateWindowStart(start =>
                    Math.min(Math.max(0, bookableDays - DATES_PER_PAGE), start + DATES_PER_PAGE)
                  )
                }
                disabled={!canGoLater}
                aria-label={labels.laterDates}
                title={labels.laterDates}
                className="flex h-8 w-8 items-center justify-center rounded-lg ap-card-2 ap-ink-2 transition-opacity disabled:opacity-30"
              >
                <ChevronRight className="w-4 h-4 rtl:rotate-180" />
              </button>
            </div>
          )}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
          {dates.map((date) => {
            // Parse date parts to avoid timezone issues
            // new Date('2026-07-29') creates midnight UTC which shifts in local timezone
            const [year, month, day] = date.split('-').map(Number);
            const dateObj = new Date(year, month - 1, day, 12, 0, 0); // noon local time
            /*
              ─────────────────────────────────────────────────────────────────
              A DAY THE BUSINESS DOES NOT WORK IS SHOWN, NOT HIDDEN.
              
              Shown, because a week missing its Saturday reads as a loading
              fault; greyed, because the alternative is a visitor choosing it
              and waiting for "no available times" to find out. The server
              folds the weekly hours together with time off, so a holiday looks
              exactly like a Sunday here — which is what it is, to someone
              trying to book.
              ─────────────────────────────────────────────────────────────────
            */
            const closed = closedDates?.has(date) ?? false;

            return (
              <button
                key={date}
                type="button"
                onClick={() => onDateSelect(date)}
                disabled={closed}
                aria-disabled={closed}
                title={closed ? labels.dayClosed : undefined}
                className={`flex-shrink-0 px-4 py-3 rounded-lg border text-center transition-all min-w-[70px] ${
                  selectedDate === date
                    ? 'border-transparent text-white'
                    : closed
                      ? 'ap-line ap-card opacity-40 cursor-not-allowed line-through'
                      : 'ap-line ap-card ap-hover-line'
                }`}
                style={selectedDate === date ? { backgroundColor: primaryColor } : {}}
              >
                <div className="text-xs font-medium">
                  {dateObj.toLocaleDateString(locale, { weekday: 'short' })}
                </div>
                <div className="text-lg font-semibold">{day}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Time Slots */}
      {selectedDate && (
        <div>
          <h4 className="text-sm font-medium ap-ink-2 mb-3">{labels.selectTime}</h4>
          {loadingSlots ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin ap-ink-3" />
            </div>
          ) : slots.length === 0 ? (
            /*
              Two audiences, opposite needs.

              A client is told there is nothing on this date and moves on. The
              BUSINESS, looking at its own preview, was told the same thing —
              and "no available times for this date" reads as a quiet day, not
              as "you have never set any working hours", which is what it
              actually meant and which also stops the site being published.
            */
            isPreview && slotsReason === 'no_availability_configured' ? (
              <div
                className="my-4 px-4 py-3 text-sm bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200"
                style={{ borderRadius: 'var(--ap-radius-md)' }}
                role="status"
              >
                <p className="font-semibold">{labels.noHoursOwnerTitle}</p>
                <p className="mt-1 opacity-90">{labels.noHoursOwnerBody}</p>
                {/*
                  Opens the same Configuration dialog the rest of Business OS
                  uses. The preview runs in its own document, so this is a link
                  rather than a call into the editor's context.
                */}
                <a
                  href="/business-os/settings?tab=availability"
                  target="_top"
                  className="mt-2 inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80"
                >
                  <Clock className="w-3.5 h-3.5" />
                  {labels.noHoursOwnerCta}
                </a>
              </div>
            ) : (
              <p className="text-center py-8 ap-ink-3">{labels.noSlots}</p>
            )
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {slots.map((slot, idx) => (
                <button
                  key={idx}
                  onClick={() => onSlotSelect(slot)}
                  className={`px-3 py-2.5 rounded-lg border text-sm font-medium transition-all ${
                    selectedSlot?.start === slot.start
                      ? 'border-transparent text-white'
                      : 'ap-line ap-card ap-hover-line'
                  }`}
                  style={selectedSlot?.start === slot.start ? { backgroundColor: primaryColor } : {}}
                >
                  {slot.display_time || formatTime(slot.start)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// DETAILS STEP (Contact Form - matches ContactFormBlock design)
// ============================================================================

interface DetailsStepProps {
  service: Service;
  slot: TimeSlot | null; // Optional - null when flow doesn't include scheduling
  name: string;
  email: string;
  phone: string;
  notes: string;
  onNameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  /** Undefined when there is no earlier step to return to. */
  onBack?: () => void;
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  primaryColor: string;
  isRTL: boolean;
  labels: typeof LABELS.en;
  theme?: BlockRendererProps['theme'];
  locale?: string;
  nextStepLabel: string;
  /** Whether flow includes scheduling (shows back to datetime vs back to services) */
  hasScheduling?: boolean;
  /** Null where the business does not collect marketing consent. */
  consentCopy?: ConsentCopy | null;
  consentGiven?: boolean;
  onConsentChange?: (next: boolean) => void;
}

export function DetailsStep({
  service,
  slot,
  name,
  email,
  phone,
  notes,
  onNameChange,
  onEmailChange,
  onPhoneChange,
  onNotesChange,
  onBack,
  onSubmit,
  submitting,
  error,
  primaryColor,
  isRTL,
  labels,
  theme,
  locale = 'en',
  nextStepLabel,
  hasScheduling = true,
  consentCopy,
  consentGiven = false,
  onConsentChange
}: DetailsStepProps) {
  const formatFullDate = (isoString: string) => {
    const date = new Date(isoString);
    return date.toLocaleDateString(locale, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    });
  };

  const formatTime = (isoString: string) => {
    const date = new Date(isoString);
    return date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12: true });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  /** Only a real split counts — one instalment is just the price. */
  /*
   * Fixed for the life of this mount.
   *
   * A plan's dates are relative to now, so reading the clock during render
   * would let the three places a plan is shown drift apart by whatever time
   * passed between them — and make a midnight crossing move the dates under a
   * client mid-booking.
   */
  const renderedAt = useMemo(() => new Date(), []);

  const detailsPlan = service.paymentPlan && service.paymentPlan.installmentCount > 1
    ? service.paymentPlan
    : undefined;

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Back and continue are in the pinned footer, shared by every step. */}

      {/* Service/Booking summary */}
      <div
        className="p-4 ap-card-2 rounded-xl"
        style={{ borderRadius: theme?.borderRadius || '0.75rem' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center"
              style={{ backgroundColor: `${primaryColor}15` }}
            >
              <Calendar className="w-5 h-5" style={{ color: primaryColor }} />
            </div>
            <div>
              <h4 className="font-medium ap-ink">{service.name}</h4>
              {slot ? (
                <p className="text-sm ap-ink-3">
                  {formatFullDate(slot.start)} at {formatTime(slot.start)}
                </p>
              ) : (
                formatDuration(service.duration_minutes, labels) && (
                  <p className="text-sm ap-ink-3">
                    {formatDuration(service.duration_minutes, labels)}
                  </p>
                )
              )}
            </div>
          </div>
        </div>

        {/*
          What is being agreed to, read top to bottom.

          A large accent figure opposite a service name that runs to two lines
          made the eye cross the card, and where the business offers a payment
          plan one number was not the story at all: the client is agreeing to a
          schedule. Every value here is short and sits on its own row, so
          nothing wraps and the labels line up in either direction.
        */}
        {service.price !== null && service.price > 0 && (
          <div className="mt-3 pt-3 border-t ap-line">
            {detailsPlan ? (
              /*
                Four rows at most here: the details card is being scanned, not
                agreed to. Every date is shown on the payment step, where the
                client is actually committing.
              */
              <PlanPaymentList
                plan={detailsPlan}
                labels={{
                  paymentPlan: labels.paymentPlan,
                  dueToday: labels.dueToday,
                  planTotal: labels.planTotal,
                  nothingDueToday: labels.nothingDueToday,
                  free: labels.free,
                }}
                locale={locale}
                primaryColor={primaryColor}
                formatAmount={formatAmount}
                now={renderedAt}
                maxRows={4}
              />
            ) : (
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm ap-ink-2">{labels.planTotal}</span>
                <span className="text-xl font-bold whitespace-nowrap" style={{ color: primaryColor }}>
                  {formatAmount(service.price, service.currency, locale, labels.free)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/*
        Contact Form

        `noValidate` because the browser's own validation pre-empts the
        platform's: it blocks submit before `handleSubmit` runs and renders its
        message in ITS bubble, in the BROWSER's language rather than the site's,
        with none of the business's type or colour. The handler below checks the
        same fields and the message appears in the page, themed.

        The `onInvalid` handlers on the inputs stay: they feed the platform's own
        wording to any native check that still runs (a `checkValidity()` call,
        an autofill path), and they cost nothing when none does.
      */}
      <form onSubmit={handleSubmit} noValidate className="space-y-4 overflow-visible">
        <div>
          <label className="block text-sm font-medium ap-ink-2 mb-1">
            {labels.name} *
          </label>
          <div className="relative">
            <User className={`absolute ${isRTL ? 'right-3' : 'left-3'} top-1/2 -translate-y-1/2 w-5 h-5 ap-ink-3 pointer-events-none`} />
            <input
              type="text"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              required
              onInvalid={(e) => {
                const field = e.currentTarget;
                field.setCustomValidity(
                  field.validity.typeMismatch ? labels.errEmailInvalid : labels.errFieldRequired
                );
              }}
              onInput={(e) => e.currentTarget.setCustomValidity('')}
              className={`w-full ${isRTL ? 'pr-10 pl-4' : 'pl-10 pr-4'} py-2.5 ap-card border-2 ap-line rounded-lg focus:outline-none ap-ink ap-placeholder transition-colors`}
              style={{ borderRadius: theme?.borderRadius || '0.5rem', borderColor: undefined }}
              onFocus={(e) => e.target.style.borderColor = primaryColor}
              onBlur={(e) => e.target.style.borderColor = ''}
              dir={isRTL ? 'rtl' : 'ltr'}
            placeholder={labels.namePlaceholder}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium ap-ink-2 mb-1">
            {labels.email} *
          </label>
          <div className="relative">
            <Mail className={`absolute ${isRTL ? 'right-3' : 'left-3'} top-1/2 -translate-y-1/2 w-5 h-5 ap-ink-3 pointer-events-none`} />
            <input
              type="email"
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              required
              onInvalid={(e) => {
                const field = e.currentTarget;
                field.setCustomValidity(
                  field.validity.typeMismatch ? labels.errEmailInvalid : labels.errFieldRequired
                );
              }}
              onInput={(e) => e.currentTarget.setCustomValidity('')}
              className={`w-full ${isRTL ? 'pr-10 pl-4' : 'pl-10 pr-4'} py-2.5 ap-card border-2 ap-line rounded-lg focus:outline-none ap-ink ap-placeholder transition-colors`}
              style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
              onFocus={(e) => e.target.style.borderColor = primaryColor}
              onBlur={(e) => e.target.style.borderColor = ''}
              dir={isRTL ? 'rtl' : 'ltr'}
            placeholder={labels.emailPlaceholder}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium ap-ink-2 mb-1">
            {labels.phone} *
          </label>
          <div className="relative">
            <Phone className={`absolute ${isRTL ? 'right-3' : 'left-3'} top-1/2 -translate-y-1/2 w-5 h-5 ap-ink-3 pointer-events-none`} />
            <input
              type="tel"
              value={phone}
              onChange={(e) => onPhoneChange(e.target.value)}
              required
              onInvalid={(e) => {
                const field = e.currentTarget;
                field.setCustomValidity(
                  field.validity.typeMismatch ? labels.errEmailInvalid : labels.errFieldRequired
                );
              }}
              onInput={(e) => e.currentTarget.setCustomValidity('')}
              className={`w-full ${isRTL ? 'pr-10 pl-4' : 'pl-10 pr-4'} py-2.5 ap-card border-2 ap-line rounded-lg focus:outline-none ap-ink ap-placeholder transition-colors`}
              style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
              onFocus={(e) => e.target.style.borderColor = primaryColor}
              onBlur={(e) => e.target.style.borderColor = ''}
              dir={isRTL ? 'rtl' : 'ltr'}
            placeholder={labels.phonePlaceholder}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium ap-ink-2 mb-1">
            {labels.notes}
          </label>
          <textarea
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            rows={3}
            className="w-full px-4 py-2.5 ap-card border-2 ap-line rounded-lg focus:outline-none resize-none ap-ink ap-placeholder transition-colors"
            style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
            onFocus={(e) => e.target.style.borderColor = primaryColor}
            onBlur={(e) => e.target.style.borderColor = ''}
            dir={isRTL ? 'rtl' : 'ltr'}
            placeholder={labels.notesPlaceholder}
          />
        </div>

        {/*
          Last thing in the form, above the pinned footer's button, so it is
          read before the decision to continue. Never required, and never
          validated — see the note where the state lives.
        */}
        {consentCopy && onConsentChange && (
          <ConsentCheckbox
            copy={consentCopy}
            checked={consentGiven}
            onChange={onConsentChange}
            disabled={submitting}
            isRTL={isRTL}
          />
        )}

        {error && <p className="ap-danger">{error}</p>}

        {/* Submitted from the pinned footer's button, which calls the same
            handler. Kept as a form so Enter still submits. */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </div>
  );
}

// ============================================================================
// PAYMENT STEP (matches PaymentButtonBlock design)
// ============================================================================

interface PaymentStepProps {
  service: Service;
  bookingId: string;
  /**
   * The attempt being paid for, where no booking exists yet.
   *
   * A service that takes a card writes no booking until the payment
   * succeeds — one written earlier held the slot against every other client
   * for ever. So on this step `bookingId` is empty and this carries the
   * journey; `finalize` creates the booking from it.
   */
  attemptId?: string | null;
  primaryColor: string;
  onBack: () => void;
  onComplete: () => Promise<void> | void;
  submitting?: boolean; // From parent - indicates booking confirmation is in progress
  error?: string | null; // From parent - booking confirmation error
  isRTL: boolean;
  labels: typeof LABELS.en;
  theme?: BlockRendererProps['theme'];
  locale?: string;
  subdomain?: string;
  /** A smart link's identifier, where there is no subdomain. */
  userCode?: string;
  customerName: string;
  customerEmail: string;
  isPreview?: boolean;
}

// Track payment intents created per booking to prevent duplicates across re-renders
// Using a global object that survives HMR better than Map
if (typeof window !== 'undefined' && !(window as unknown as Record<string, unknown>).__paymentIntentsCache) {
  (window as unknown as Record<string, Record<string, PaymentIntentInfo>>).__paymentIntentsCache = {};
}

/**
 * The in-flight PaymentIntent request per booking — the PROMISE, not a flag.
 *
 * This was a `Set<string>` of booking ids, and a second mount that found its id
 * in the set simply returned. Combined with the effect's `cancelled` flag that
 * lost the answer entirely under React's development double-mount:
 *
 *   run #1   adds the id, starts the fetch
 *   cleanup  sets run #1's `cancelled = true`
 *   run #2   sees the id already in the set and returns, setting nothing
 *   response belongs to run #1, which is cancelled — so it is discarded
 *
 * Nobody called `setPaymentReady(true)`, so the step sat on its spinner forever
 * while Stripe had a perfectly good PaymentIntent waiting, and every retry made
 * another one. Holding the promise lets the second mount await the first
 * mount's request rather than abandon it: still one API call per booking, but
 * whichever mount is alive at the end receives the result.
 */
type PaymentIntentInfo = {
  clientSecret: string;
  publishableKey: string;
  connectedAccountId?: string;
  /*
   * Which Stripe call confirms `clientSecret`.
   *
   * A plan whose first payment is deferred takes no money today: the route
   * returns a SetupIntent for the card instead of an invoice's payment secret.
   * Carried with the secret rather than inferred from its prefix, so the form
   * cannot pick the wrong confirm call at the last step of a booking.
   */
  intentKind?: 'payment' | 'setup';
  firstChargeAt?: string | null;
};
/** `info: null` = the server answered, but this booking needs no payment form. */
type PaymentIntentOutcome = { info: PaymentIntentInfo | null; error?: string };

if (typeof window !== 'undefined' && !(window as unknown as Record<string, unknown>).__paymentIntentRequests) {
  (window as unknown as Record<string, Map<string, Promise<PaymentIntentOutcome>>>).__paymentIntentRequests = new Map();
}

function getPaymentIntentCache(): Record<string, PaymentIntentInfo> {
  if (typeof window === 'undefined') return {};
  return (window as unknown as Record<string, Record<string, PaymentIntentInfo>>).__paymentIntentsCache || {};
}

function getInFlightRequests(): Map<string, Promise<PaymentIntentOutcome>> {
  if (typeof window === 'undefined') return new Map();
  return (window as unknown as Record<string, Map<string, Promise<PaymentIntentOutcome>>>).__paymentIntentRequests || new Map();
}

function PaymentStep({ service, bookingId, attemptId, primaryColor, onBack, onComplete, submitting: parentSubmitting, error: parentError, isRTL, labels, theme, locale = 'en', subdomain, userCode, customerName, customerEmail, isPreview }: PaymentStepProps) {
  /*
   * ── WHAT THIS STEP IS ABOUT, WHICHEVER JOURNEY BROUGHT IT HERE ───────────
   *
   * Everything below used to key on `bookingId`: the guard that starts the
   * PaymentIntent, the cache, and the in-flight map that deduplicates the
   * request across a double mount.
   *
   * On a card journey there IS no booking yet — that is the whole point of the
   * change, since a booking created before payment holds a slot for a client
   * who may never pay. The step is mounted with `bookingId={bookingId || ''}`,
   * so the guard returned immediately, `paymentReady` never flipped, and the
   * card form was a permanent spinner on the one journey that needs it. The
   * request body had already been taught to send `attempt_id`; nothing ever
   * reached it.
   *
   * `attemptId` first: when both exist the attempt is the more specific of the
   * two, and it is what the server matches on.
   */
  const paymentKey = attemptId || bookingId;

  const [processing, setProcessing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [paymentReady, setPaymentReady] = useState(false);
  const [paymentData, setPaymentData] = useState<PaymentIntentInfo | null>(() => {
    // Initialize from cache if available
    if (paymentKey) {
      const cached = getPaymentIntentCache()[paymentKey];
      if (cached) return cached;
    }
    return null;
  });

  /** Only a real split counts — one instalment is just the price. */
  /*
   * Fixed for the life of this mount.
   *
   * A plan's dates are relative to now, so reading the clock during render
   * would let the three places a plan is shown drift apart by whatever time
   * passed between them — and make a midnight crossing move the dates under a
   * client mid-booking.
   */
  const renderedAt = useMemo(() => new Date(), []);

  const plan = service.paymentPlan && service.paymentPlan.installmentCount > 1
    ? service.paymentPlan
    : undefined;

  // Use parent error if provided, otherwise local error
  const displayError = parentError || localError;
  // Use parent submitting if provided (for booking confirmation), otherwise local processing
  const isProcessing = parentSubmitting || processing;

  // Initialize Stripe PaymentIntent when component mounts.
  // Keyed on `paymentKey` — see its declaration for why not `bookingId`.
  useEffect(() => {
    // Nothing identifies this payment yet.
    if (!paymentKey) {
      return;
    }

    // Check if we already have payment data (from initial state or previous render)
    if (paymentData) {
      setPaymentReady(true);
      return;
    }

    // Check cache again (in case it was set by another instance)
    const cached = getPaymentIntentCache()[paymentKey];
    if (cached) {
      setPaymentData(cached);
      setPaymentReady(true);
      return;
    }

    // Skip payment initialization for free services
    if (!service.price || service.price <= 0) {
      setPaymentReady(true);
      return;
    }

    /*
     * One request per booking, and whoever is still mounted gets the answer.
     *
     * The second mount used to return here on finding the booking in flight,
     * and the first mount's response was then dropped by its own `cancelled`
     * flag — so the PaymentIntent existed on Stripe and nothing on screen ever
     * moved. Awaiting the shared promise keeps the deduplication and delivers
     * the result to the mount that survives.
     */
    const inFlightRequests = getInFlightRequests();
    let cancelled = false;

    const requestPaymentIntent = (): Promise<PaymentIntentOutcome> => {
      const existing = inFlightRequests.get(paymentKey);
      if (existing) return existing;

      const request = (async (): Promise<PaymentIntentOutcome> => {
        try {
          // In preview mode, don't pass subdomain - use authenticated user instead
          const response = await fetch('/api/website/payment-intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subdomain: isPreview ? '' : (subdomain || ''),
          userCode: isPreview ? undefined : (userCode || undefined),
              /* Whichever this journey has. `booking_id` is validated as a
                 uuid, so the empty string a card journey now carries would
                 be refused — and the card step would never load. */
              ...(attemptId ? { attempt_id: attemptId } : {}),
              ...(bookingId ? { booking_id: bookingId } : {}),
              service_id: service.id,
              /*
                CHARGE WHAT THE CLIENT WAS SHOWN.

                This sent `service.price` — the full amount — while the summary
                above it said "due today" beside a single instalment. A client
                agreeing to 3 × $333.33 was charged $1,000 in one go. The figure
                billed and the figure promised have to be the same number, and
                that number is the first instalment when a plan applies.
              */
              amount: plan ? plan.installmentAmount : service.price,
              currency: plan ? plan.currency : service.currency,
              customer_email: customerEmail.trim(),
              description: plan
                ? `${service.name} — ${plan.installmentCount > 1 ? `1/${plan.installmentCount}` : ''}`.trim()
                : service.name,
              metadata: {
                customer_name: customerName,
                // So the charge can be reconciled to the agreement it belongs to.
                ...(plan
                  ? {
                      payment_plan_id: plan.id,
                      installment_number: '1',
                      installment_count: String(plan.installmentCount),
                      plan_total_amount: String(plan.totalAmount),
                    }
                  : {}),
              }
            })
          });

          const data = await response.json();

          if (data.success && data.clientSecret && data.publishableKey) {
            const paymentInfo: PaymentIntentInfo = {
              clientSecret: data.clientSecret,
              publishableKey: data.publishableKey,
              connectedAccountId: data.connectedAccountId,
              intentKind: data.intentKind === 'setup' ? 'setup' : 'payment',
              firstChargeAt: data.firstChargeAt ?? null
            };

            // Cached before anyone awaits, so a mount arriving after this
            // resolves never re-asks.
            getPaymentIntentCache()[paymentKey] = paymentInfo;
            return { info: paymentInfo };
          }

          if (
            data.error?.includes('Payment processing is not set up') ||
            data.error?.includes('Payment processing is not configured')
          ) {
            // Stripe not configured — the step falls back to its skip button.
            return { info: null };
          }

          return { info: null, error: data.error || labels.errPaymentInit };
        } catch {
          return { info: null, error: labels.errPaymentInitRetry };
        } finally {
          inFlightRequests.delete(paymentKey);
        }
      })();

      inFlightRequests.set(paymentKey, request);
      return request;
    };

    const initializePayment = async () => {
      // The cache may have been filled between render and effect.
      const cachedBeforeCall = getPaymentIntentCache()[paymentKey];
      if (cachedBeforeCall) {
        setPaymentData(cachedBeforeCall);
        setPaymentReady(true);
        return;
      }

      setProcessing(true);
      const outcome = await requestPaymentIntent();

      // This mount is gone; the result is in the cache for whoever replaced it.
      if (cancelled) return;

      if (outcome.info) {
        setPaymentData(outcome.info);
        setPaymentReady(true);
      } else if (outcome.error) {
        setLocalError(outcome.error);
      } else {
        setPaymentReady(true);
      }
      setProcessing(false);
    };

    initializePayment();

    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentKey]); // The one identifier this payment has, whichever journey it is

  const handlePaymentSuccess = async (paymentIntentId: string) => {
    // Payment succeeded - finalize the booking
    setProcessing(true);
    try {
      // Update booking payment status via finalize endpoint
      const response = await fetch('/api/website/booking/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subdomain: isPreview ? '' : (subdomain || ''),
          userCode: isPreview ? undefined : (userCode || undefined),
          /* One of the two. `finalize` CREATES the booking from an attempt
             — for a card journey none exists until the payment lands — and
             looks one up from a booking id. */
          ...(attemptId
            ? { attempt_id: attemptId, payment_status: 'paid' as const }
            : { booking_id: bookingId }),
          payment_intent_id: paymentIntentId,
          /*
            A saved card is not a payment.

            This said 'paid' for every outcome. On a deferred plan the client
            confirms a SetupIntent and NOTHING is charged — the trial runs until
            the agreed date — so reporting paid marks a booking settled with no
            money behind it, which is the state that made the refund dialog
            offer zero on a booking that read as paid.
          */
          payment_status: paymentData?.intentKind === 'setup' ? 'pending' : 'paid'
        })
      });

      const result = await response.json();
      if (!result.success) {
        // Payment succeeded but finalization failed - still show success
        // The booking can be reconciled later
        console.error('Booking finalization failed:', result.error);
      }

      await onComplete();
    } catch (err) {
      console.error('Failed to finalize booking:', err);
      // Still proceed to confirmation since payment was successful
      await onComplete();
    } finally {
      setProcessing(false);
    }
  };

  const handlePaymentError = (error: string) => {
    setLocalError(error);
  };

  const handleSkipPayment = async () => {
    // For free services or when Stripe is not configured
    setProcessing(true);
    try {
      /*
       * This path has to finalize for itself.
       *
       * It used to reach `booking/finalize` through `onComplete`, which is also
       * what the paid path calls after finalizing — so the paid path finalized
       * twice and sent every email twice. `onComplete` now only advances the
       * flow, which leaves this branch, where no payment ever happens, as the
       * one that has to confirm the booking.
       *
       * No `payment_intent_id`: there was no charge. `finalize` skips the
       * payment record and simply confirms the booking.
       */
      const response = await fetch('/api/website/booking/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subdomain: isPreview ? '' : (subdomain || ''),
          userCode: isPreview ? undefined : (userCode || undefined),
          ...(attemptId
            ? { attempt_id: attemptId, payment_status: 'paid' as const }
            : { booking_id: bookingId }),
        })
      });

      const result = await response.json();
      if (!result.success) {
        console.error('Booking finalization failed:', result.error);
      }

      await onComplete();
    } catch (err) {
      console.error('Failed to finalize booking:', err);
      await onComplete();
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Back lives in the frozen footer now, one row shared by every step. */}

      <div className="text-center py-4">
        <div
          className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4"
          style={{ backgroundColor: `${primaryColor}15` }}
        >
          <CreditCard className="w-8 h-8" style={{ color: primaryColor }} />
        </div>
        <h3
          className="text-xl font-semibold ap-ink mb-2"
          style={{ fontFamily: 'var(--ap-font-heading)' }}
        >
          {labels.completePayment}
        </h3>
        <p className="ap-ink-2">{labels.securePayment}</p>
      </div>

      {/* Payment summary — the same shape the details step shows, so the terms
          do not change wording between the step that agrees to them and the
          step that charges for them. */}
      <div
        className="p-4 ap-card-2 rounded-xl"
        style={{ borderRadius: theme?.borderRadius || '0.75rem' }}
      >
        <div>
          <h4 className="font-medium ap-ink">{service.name}</h4>
          {formatDuration(service.duration_minutes, labels) && (
            <p className="text-sm ap-ink-3">{formatDuration(service.duration_minutes, labels)}</p>
          )}
        </div>

        <div className="mt-3 pt-3 border-t ap-line">
          {plan ? (
            /* Every date, because this is the screen the client agrees on. */
            <PlanPaymentList
              plan={plan}
              labels={{
                paymentPlan: labels.paymentPlan,
                dueToday: labels.dueToday,
                planTotal: labels.planTotal,
                nothingDueToday: labels.nothingDueToday,
                free: labels.free,
              }}
              locale={locale}
              primaryColor={primaryColor}
              formatAmount={formatAmount}
              now={renderedAt}
            />
          ) : (
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm ap-ink-2">{labels.planTotal}</span>
              <span className="text-xl font-bold whitespace-nowrap" style={{ color: primaryColor }}>
                {formatAmount(service.price, service.currency, locale, labels.free)}
              </span>
            </div>
          )}
        </div>
      </div>

      {displayError && <p className="ap-danger text-center">{displayError}</p>}

      {/* Payment form - show embedded Stripe Elements or fallback button */}
      {!paymentReady ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="w-6 h-6 animate-spin ap-ink-3" />
        </div>
      ) : paymentData ? (
        // Embedded Stripe payment form
        <StripePaymentForm
          publishableKey={paymentData.publishableKey}
          clientSecret={paymentData.clientSecret}
          connectedAccountId={paymentData.connectedAccountId}
          // What the button says has to be what the card is charged. This read
          // `service.price` — the whole agreement — under a summary that had
          // just promised "due today: ₪333", so the client was asked to confirm
          // ₪1,000 for a payment of ₪333.
          amount={plan ? plan.installmentAmount : (service.price || 0)}
          currency={plan ? plan.currency : service.currency}
          onSuccess={handlePaymentSuccess}
          onError={handlePaymentError}
          primaryColor={primaryColor}
          locale={(locale || 'en') as 'en' | 'es' | 'he'}
          isRTL={isRTL}
          borderRadius={theme?.borderRadius || '0.5rem'}
          intentKind={paymentData.intentKind}
          firstChargeAt={paymentData.firstChargeAt}
        />
      ) : (
        // Fallback: Free service or Stripe not configured
        <>
          <button
            onClick={handleSkipPayment}
            disabled={isProcessing}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 text-white font-medium rounded-lg transition-all hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: primaryColor, borderRadius: theme?.borderRadius || '0.5rem' }}
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                {parentSubmitting ? labels.confirmingBooking || 'Confirming booking...' : labels.processing}
              </>
            ) : (
              <>
                <Check className="w-5 h-5" />
                {service.price && service.price > 0 ? labels.continueToPayment : labels.confirmBooking}
              </>
            )}
          </button>

          {/* Security badges */}
          <div className="flex items-center justify-center gap-4 text-sm ap-ink-3">
            <div className="flex items-center gap-1">
              <Lock className="w-4 h-4" />
              <span>{labels.securePaymentLabel}</span>
            </div>
            <div className="flex items-center gap-1">
              <Shield className="w-4 h-4" />
              <span>{labels.poweredByStripe}</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// INTAKE STEP (matches IntakeFormBlock design)
// ============================================================================

interface IntakeStepProps {
  /**
   * Non-empty by contract. The only render site guards on
   * `intake_fields.length > 0`, so this component never has to handle the empty
   * case — and must not grow a hook-bearing branch for it again.
   *
   * A caller that relaxes that guard gets an empty form with a working submit,
   * not an auto-submit. That is the deliberate failure mode: rendering `null`
   * instead would strand the visitor on a step with no way forward.
   */
  fields: FormField[];
  answers: Record<string, string>;
  onAnswerChange: (fieldName: string, value: string) => void;
  onBack: () => void;
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  primaryColor: string;
  isRTL: boolean;
  labels: typeof LABELS.en;
  theme?: BlockRendererProps['theme'];
}

function IntakeStep({
  fields,
  answers,
  onAnswerChange,
  onBack,
  onSubmit,
  submitting,
  error,
  primaryColor,
  isRTL,
  labels,
  theme
}: IntakeStepProps) {
  /**
   * What the browser used to refuse, refused in the platform's own voice.
   *
   * Suppressing native validation means this is now the only thing standing
   * between an empty required answer and a submit, so it asks the same question
   * the `required` attributes do — over the fields actually on screen.
   */
  const [missingAnswers, setMissingAnswers] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const incomplete = fields.some(
      field => field.required && !(answers[field.name] ?? '').trim()
    );
    setMissingAnswers(incomplete);
    if (incomplete) return;

    onSubmit();
  };

  // A `fields.length === 0` branch used to live here and call `useEffect` inside
  // an `if` before an early return — a rules-of-hooks violation. It was also
  // unreachable: the sole render site guards on `intake_fields.length > 0`, so
  // the effect never ran. Removed rather than hoisted, because hoisting would
  // have ACTIVATED a never-executed auto-submit on a customer-facing booking
  // flow. See the contract on `IntakeStepProps.fields` above.

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Back lives in the frozen footer now, one row shared by every step. */}

      <div className="text-center py-2">
        <div
          className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4"
          style={{ backgroundColor: `${primaryColor}15` }}
        >
          <ClipboardList className="w-8 h-8" style={{ color: primaryColor }} />
        </div>
        <h3
          className="text-xl font-semibold ap-ink mb-2"
          style={{ fontFamily: 'var(--ap-font-heading)' }}
        >
          {labels.aFewQuestions}
        </h3>
        <p className="ap-ink-2">{labels.helpUsPrepare}</p>
      </div>

      {/* `noValidate` for the reason given on the details form above. This step
          had no `onInvalid` handlers at all, so an empty required answer was
          refused by the browser in its own words and its own chrome. */}
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {fields.map((field) => (
          <div key={field.name}>
            <label className="block text-sm font-medium ap-ink-2 mb-1">
              {field.label} {field.required && '*'}
            </label>
            {field.type === 'textarea' ? (
              <textarea
                value={answers[field.name] || ''}
                onChange={(e) => onAnswerChange(field.name, e.target.value)}
                required={field.required}
                rows={3}
                className="w-full px-4 py-2.5 ap-card-2 border ap-line rounded-lg focus:outline-none focus:ring-2 focus:border-transparent resize-none ap-ink ap-placeholder"
                style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
                placeholder={field.placeholder}
              />
            ) : field.type === 'select' && field.options ? (
              <select
                value={answers[field.name] || ''}
                onChange={(e) => onAnswerChange(field.name, e.target.value)}
                required={field.required}
                className="w-full px-4 py-2.5 ap-card-2 border ap-line rounded-lg focus:outline-none focus:ring-2 focus:border-transparent ap-ink"
                style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
              >
                <option value="">Select an option</option>
                {field.options.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            ) : (
              <input
                type={field.type || 'text'}
                value={answers[field.name] || ''}
                onChange={(e) => onAnswerChange(field.name, e.target.value)}
                required={field.required}
                className="w-full px-4 py-2.5 ap-card-2 border ap-line rounded-lg focus:outline-none focus:ring-2 focus:border-transparent ap-ink ap-placeholder"
                style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
                placeholder={field.placeholder}
              />
            )}
          </div>
        ))}

        {(missingAnswers || error) && (
          <p className="ap-danger">{missingAnswers ? labels.errRequiredFields : error}</p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 text-white font-medium rounded-lg transition-all hover:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: primaryColor, borderRadius: theme?.borderRadius || '0.5rem' }}
        >
          {submitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              {labels.submitting}
            </>
          ) : (
            <>
              {labels.completeBooking}
              {isRTL ? <ArrowLeft className="w-5 h-5" /> : <ArrowRight className="w-5 h-5" />}
            </>
          )}
        </button>
      </form>
    </div>
  );
}

// ============================================================================
// CONFIRMATION STEP
// ============================================================================

interface ConfirmationStepProps {
  service: Service;
  slot: TimeSlot | null; // Optional - null when flow doesn't include scheduling
  clientEmail: string;
  primaryColor: string;
  onReset: () => void;
  isRTL: boolean;
  labels: typeof LABELS.en;
  theme?: BlockRendererProps['theme'];
  locale?: string;
  /** False when the flow began on one service — there is no list to go back to. */
  showBookAnother?: boolean;
}

export function ConfirmationStep({ service, slot, clientEmail, primaryColor, onReset, isRTL, labels, theme, locale = 'en', showBookAnother = true }: ConfirmationStepProps) {
  /** Only a real split counts — one instalment is just the price. */
  /*
   * Fixed for the life of this mount.
   *
   * A plan's dates are relative to now, so reading the clock during render
   * would let the three places a plan is shown drift apart by whatever time
   * passed between them — and make a midnight crossing move the dates under a
   * client mid-booking.
   */
  const renderedAt = useMemo(() => new Date(), []);

  const confirmedPlan = service.paymentPlan && service.paymentPlan.installmentCount > 1
    ? service.paymentPlan
    : undefined;

  const formatFullDate = (isoString: string) => {
    const date = new Date(isoString);
    return date.toLocaleDateString(locale, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    });
  };

  const formatTime = (isoString: string) => {
    const date = new Date(isoString);
    return date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12: true });
  };

  return (
    <div className="text-center py-8" dir={isRTL ? 'rtl' : 'ltr'}>
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', duration: 0.5 }}
      >
        <div
          className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6"
          style={{ backgroundColor: `${primaryColor}15` }}
        >
          <Check className="w-8 h-8" style={{ color: primaryColor }} />
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
      >
        <h3
          className="text-2xl font-bold ap-ink mb-2"
          style={{ fontFamily: 'var(--ap-font-heading)' }}
        >
          {labels.bookingConfirmed}
        </h3>
        <p className="ap-ink-2 mb-6">
          {labels.confirmationEmailSent} <strong>{clientEmail}</strong>
        </p>

        {/*
          The same card the details and payment steps use.

          This one was its own design — narrower, centred, `text-left` hardcoded
          so every row read from the wrong side in Hebrew — and it dropped the
          money entirely, which is the part a person most wants to see confirmed.
          Now it is the service, then what was actually charged and what is
          still to come, in the layout the two steps before it already used.
        */}
        <div
          className="p-4 ap-card-2 rounded-xl text-start mb-8"
          style={{ borderRadius: theme?.borderRadius || '0.75rem' }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ backgroundColor: `${primaryColor}15` }}
            >
              <Calendar className="w-5 h-5" style={{ color: primaryColor }} />
            </div>
            <div className="min-w-0">
              <h4 className="font-medium ap-ink">{service.name}</h4>
              <p className="text-sm ap-ink-3">
                {slot
                  ? `${formatFullDate(slot.start)} · ${formatTime(slot.start)}`
                  : formatDuration(service.duration_minutes, labels)}
              </p>
            </div>
          </div>

          {service.price !== null && service.price > 0 && (
            <div className="mt-3 pt-3 border-t ap-line">
              {confirmedPlan ? (
                /*
                  `paidToday` rather than `dueToday`: this is after the fact.
                  On a deferred plan nothing was paid, so the component shows
                  "Nothing due today" instead and the past tense never appears.
                */
                <PlanPaymentList
                  plan={confirmedPlan}
                  labels={{
                    paymentPlan: labels.paymentPlan,
                    dueToday: labels.paidToday,
                    planTotal: labels.planTotal,
                    nothingDueToday: labels.nothingDueToday,
                    free: labels.free,
                  }}
                  locale={locale}
                  primaryColor={primaryColor}
                  formatAmount={formatAmount}
                  now={renderedAt}
                />
              ) : (
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm ap-ink-2">{labels.planTotal}</span>
                  <span className="text-sm font-semibold whitespace-nowrap" style={{ color: primaryColor }}>
                    {formatAmount(service.price, service.currency, locale, labels.free)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/*
          No "book another service".

          A landing page sells one service and the modal opens straight onto it,
          so there is no catalogue to return to — the button offered a journey
          back to a screen this flow never shows. It is kept for a flow that
          began at a service list, which is the only place it means anything.
        */}
        {onReset && showBookAnother && (
          <button
            onClick={onReset}
            className="px-6 py-2.5 border ap-line rounded-lg ap-ink-2 ap-hover transition-all"
            style={{ borderRadius: theme?.borderRadius || '0.5rem' }}
          >
            {labels.bookAnotherService}
          </button>
        )}
      </motion.div>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

type CurrentStepType = 'services' | 'datetime' | 'details' | 'request' | 'payment' | 'intake' | 'confirmation';

interface ProcessFlowSectionProps extends BlockRendererProps {
  /** Callback when step changes - used by BookingModal to sync sticky header */
  onStepChange?: (step: CurrentStepType, completedSteps: CurrentStepType[]) => void;
  /**
   * Hand the step's controls to the host instead of drawing them inline.
   *
   * A modal wants them frozen at its bottom edge, outside the scrolling
   * region — the same arrangement its header already has. That cannot be done
   * from in here: these live inside the scroll area, under a slider that clips
   * and transforms. So when a host asks for them, it renders them; when nobody
   * asks, the section draws them itself, which is what the in-page website
   * flow needs.
   */
  onFooterActionsChange?: (actions: ProcessFlowFooterActions | null) => void;
  /**
   * What the client is actually buying, the moment they say so.
   *
   * The host owns the journey — it is the host that decides which steps this
   * flow is given — and until now it could only decide from the service a CARD
   * handed in. A client who reached the catalogue and chose there was walked
   * through the page's stored steps instead of that service's own.
   */
  onServiceChange?: (service: Service | null) => void;
}

export function ProcessFlowSection({ content, styles, theme, isRTL, className, locale = 'en', subdomain, userCode, isPreview, onStepChange, onFooterActionsChange, onServiceChange }: ProcessFlowSectionProps) {
  const typedContent = content as unknown as ProcessFlowContent;
  const {
    title,
    subtitle,
    // Default to new split steps - scheduling + client_info for bookable services
    flow = ['scheduling', 'client_info', 'confirmation'],
    intake_fields = [],
    initialService
  } = typedContent;

  const primaryColor = theme?.colors?.primary || '#4F6EF7';
  const labels = LABELS[locale as keyof typeof LABELS] || LABELS.en;

  // Flow configuration determines which steps to show
  // Use helper functions to handle both legacy 'booking' and new 'scheduling'/'client_info' steps
  const hasScheduling = flowHasScheduling(flow);
  const hasClientInfo = flowHasClientInfo(flow);
  const hasPayment = flow.includes('payment');
  /*
   * A quoted service ends here instead of paying.
   *
   * Mutually exclusive with payment by construction — `journeySteps` returns
   * one or the other, never both — but read independently so a stored flow
   * from an older page cannot produce a screen that asks for a card and then
   * says a quote is coming.
   */
  const hasRequest = flow.includes('request');

  /*
   * Determine initial step - skip to datetime if service is pre-selected.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * "Pre-selected" means IDENTIFIED, not merely named.
   *
   * A services card can know which service it is and not know its id — stored
   * block content carries names alone, and only the routes that serve the page
   * fill in ids from the live list. Such a card hands up a service with an
   * empty id, which still has to load the catalogue (that is where the id
   * lives), so it counts as "no service yet" HERE and is resolved by name in
   * the effect below. Everything the client sees then behaves as if it had been
   * identified from the start.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const hasInitialService = !!initialService?.id;
  /** Named but unresolved: the catalogue is fetched, then matched by name. */
  const pendingServiceName = initialService && !initialService.id ? initialService.name : null;

  // State - start from appropriate step based on initial service and flow configuration
  // If we have an initial service:
  //   - If flow has scheduling, start from datetime
  //   - If no scheduling but has client_info, start from details
  const getInitialStep = (): CurrentStep => {
    if (!hasInitialService) return 'services';
    if (hasScheduling) return 'datetime';
    if (hasClientInfo) return 'details';
    return 'services';
  };
  const [currentStep, setCurrentStep] = useState<CurrentStep>(getInitialStep());
  const [completedSteps, setCompletedSteps] = useState<CurrentStep[]>(hasInitialService ? ['services'] : []);
  const [slideDirection, setSlideDirection] = useState<'forward' | 'backward'>('forward');

  // Services
  const [services, setServices] = useState<Service[]>([]);
  const [loadingServices, setLoadingServices] = useState(!hasInitialService);

  // Selected data - pre-populate with initial service if provided
  const [selectedService, setSelectedService] = useState<Service | null>(
    // Only an IDENTIFIED one: a card that knows the name and not the id would
    // otherwise seed the flow with an empty id and post it to `booking/create`.
    hasInitialService && initialService ? {
      id: initialService.id,
      name: initialService.name,
      description: initialService.description,
      duration_minutes: initialService.duration_minutes,
      price: initialService.price,
      currency: initialService.currency,
      // Rebuilt field by field, so anything not named here is silently lost —
      // which is exactly what happened to the plan between the pricing card and
      // the payment step, and then to the journey facts below.
      paymentPlan: initialService.paymentPlan,
      is_scheduled: initialService.is_scheduled,
      collection: initialService.collection,
      sale_mode: initialService.sale_mode
    } : null
  );
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [bookingId, setBookingId] = useState<string | null>(null);
  /*
   * The attempt this journey is paying for, where there is no booking yet.
   *
   * A service that takes a card writes no booking until the payment
   * succeeds — one written earlier held the slot against every other client
   * for ever. Between the details step and the payment landing, THIS is what
   * the journey is carried by, and `bookingId` is null.
   */
  const [attemptId, setAttemptId] = useState<string | null>(null);

  // Slots
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsReason, setSlotsReason] = useState<string | null>(null);
  /*
   * The BUSINESS's timezone, as reported by the availability API.
   *
   * The slots it returns are naive wall clocks ("2026-09-21T14:00:00") meaning
   * the business's clock. Turning one back into an instant, or stamping a
   * booking, used the visitor's browser zone instead — so a client in London
   * booking a New York business sent an instant five hours out and labelled it
   * `Europe/London`. Null until the first availability response arrives.
   */
  const [businessTimezone, setBusinessTimezone] = useState<string | null>(null);
  /**
   * Days in the window the business does not work, and how far it takes bookings.
   *
   * Both arrive on the availability response. Held here rather than in the step
   * because the step is remounted as the client moves back and forth, and
   * refetching the same unchanging answer on every visit would make the strip
   * flicker between greyed and not.
   */
  const [closedDates, setClosedDates] = useState<Set<string>>(new Set());
  const [advanceBookingDays, setAdvanceBookingDays] = useState<number | null>(null);

  /**
   * A slot's wall clock ("2026-09-21T14:00:00") as an ISO instant.
   *
   * Falls back to the visitor's zone only if the API never reported one, which
   * is the old behaviour and no worse than it was.
   */
  const businessLocalToISO = useCallback((wallClock: string): string => {
    if (!businessTimezone) return new Date(wallClock).toISOString();
    // `fromBusinessLocalInput` wants `YYYY-MM-DDTHH:mm`; slots carry seconds.
    return fromBusinessLocalInput(wallClock.slice(0, 16), businessTimezone).toISOString();
  }, [businessTimezone]);

  // Contact details
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientNotes, setClientNotes] = useState('');

  /*
   * Marketing consent, offered on the details step.
   *
   * Unticked, optional, and it never blocks a submit — a booking that fails
   * because of a consent checkbox is both a lost booking and, legally, a
   * consent that does not count: permission conditioned on getting the
   * appointment is not freely given.
   *
   * It is here because it is the only place it can be. The one feature that
   * needs it is the follow-up nudge to lapsed clients, and a client whose whole
   * relationship with the business is a booking has no other surface to give it
   * on.
   */
  const consentCopy = useConsentCopy({ subdomain, userCode, locale });
  const [consentGiven, setConsentGiven] = useState(false);

  // Intake - capability-based template
  const [intakeTemplate, setIntakeTemplate] = useState<IntakeTemplate | null>(null);
  const [intakeAnswers, setIntakeAnswers] = useState<Record<string, any>>({});

  // UI state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check if intake is part of the flow configuration (must be defined before hasIntake)
  const flowIncludesIntake = flow.includes('intake');

  // Intake is shown ONLY if 'intake' is in the flow AND (template fetched OR legacy intake_fields exist)
  // The flow configuration from the landing page/website is the source of truth
  const hasIntake = flowIncludesIntake && (!!intakeTemplate || intake_fields.length > 0);

  // Build step sequence dynamically based on capabilities
  // - 'services' is always first (unless pre-selected)
  // - 'datetime' is included only if scheduling is needed
  // - 'details' (client info) is included if client_info is in flow OR scheduling is in flow
  const stepSequence: CurrentStep[] = ['services'];
  if (hasScheduling) stepSequence.push('datetime');
  if (hasClientInfo) stepSequence.push('details');
  if (hasRequest) {
    // The journey stops here. No payment, no intake, and no confirmation —
    // there is nothing yet to confirm; the request screen IS the ending.
    stepSequence.push('request');
  } else {
    if (hasPayment) stepSequence.push('payment');
    if (hasIntake) stepSequence.push('intake');
    stepSequence.push('confirmation');
  }

  // When initialService changes, reset state to start from appropriate step with pre-selected service
  useEffect(() => {
    if (initialService?.id) {
      // Determine starting step based on flow configuration
      const startStep = hasScheduling ? 'datetime' : (hasClientInfo ? 'details' : 'services');
      setCurrentStep(startStep);
      setCompletedSteps(['services']);
      setSelectedService({
        id: initialService.id,
        name: initialService.name,
        description: initialService.description,
        duration_minutes: initialService.duration_minutes,
        price: initialService.price,
        currency: initialService.currency,
        paymentPlan: initialService.paymentPlan,
        is_scheduled: initialService.is_scheduled,
        collection: initialService.collection,
        sale_mode: initialService.sale_mode
      });
      setSelectedDate('');
      setSelectedSlot(null);
      setSlots([]);
      setLoadingServices(false);
    }
  }, [initialService, hasScheduling, hasClientInfo]);

  // Sync step changes with parent (for BookingModal sticky header)
  useEffect(() => {
    if (onStepChange) {
      onStepChange(currentStep, completedSteps);
    }
  }, [currentStep, completedSteps, onStepChange]);

  // Fetch services on mount (skip if we have an initial service)
  useEffect(() => {
    if (!hasInitialService) {
      fetchServices();
    }
  }, [hasInitialService]);


  // Fetch intake template from capability API - ONLY if intake is in the flow
  useEffect(() => {
    // Skip fetch if intake is not part of the client journey
    if (!flowIncludesIntake) {
      setIntakeTemplate(null);
      return;
    }

    const fetchIntakeTemplate = async () => {
      try {
        // In preview mode (no subdomain), use authenticated endpoint
        // In public website (with subdomain), use public endpoint
        // Either identifier. A smart link has no subdomain, and without this
        // the shared flow could not fetch an intake form there at all.
        const url = subdomain
          ? `/api/website/booking/intake?subdomain=${subdomain}`
          : userCode
          ? `/api/website/booking/intake?user_code=${userCode}`
          : `/api/intake/settings`;

        const response = await fetch(url);
        const data = await response.json();

        if (subdomain || userCode) {
          // Public endpoint response
          if (data.success && data.hasIntake && data.template) {
            setIntakeTemplate(data.template);
          }
        } else {
          // Authenticated endpoint response - check if enabled and has template
          if (data.success && data.settings?.is_enabled && data.settings?.template) {
            const t = data.settings.template;
            setIntakeTemplate({
              id: t.id,
              template_key: t.template_key,
              name_en: t.name_en,
              name_es: t.name_es,
              name_he: t.name_he,
              fields: t.fields
            });
          }
        }
      } catch {
        // Silent fail - intake is optional
      }
    };
    fetchIntakeTemplate();
  }, [subdomain, userCode, flowIncludesIntake]);

  const fetchServices = async () => {
    setLoadingServices(true);
    try {
      const response = await fetch(
        `/api/website/blocks/services?active_only=true${subdomain ? `&subdomain=${subdomain}` : ''}${userCode ? `&user_code=${userCode}` : ''}`
      );
      const data = await response.json();
      if (data.success && data.services) {
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE SHAPE THIS ENDPOINT ACTUALLY RETURNS.
         *
         * `/api/website/blocks/services` exists to feed website BLOCKS, so it
         * returns display values: `name`, a `price` already formatted as
         * "$200", and `duration` as "60 min". This mapping read the REPOSITORY
         * shape instead — `service_name`, a numeric `price`, `duration_minutes`
         * — none of which the response carries.
         *
         * Every field therefore came back undefined, and the step rendered them
         * anyway: a blank service name, "min" with no number, and `$200` handed
         * to a formatter that prepends a currency symbol, giving "$$200". A
         * service with no price gave "$undefined".
         *
         * The endpoint already publishes the raw values beside the pretty ones
         * — `priceRaw` and `durationMinutes` — precisely so a caller that needs
         * to compute rather than display can have them. That is this caller:
         * `ServicesStep` formats the price itself, and the date step needs the
         * duration as a number to lay out slots.
         */
        type ServiceResponse = {
          id: string;
          name: string;
          description: string | null;
          durationMinutes: number | null;
          priceRaw?: number;
          currency: string;
          paymentPlan?: ServicePaymentPlan;
          // Published by this endpoint since services carried a journey, and
          // dropped here until now — see `Service` for what that cost.
          is_scheduled?: boolean | null;
          collection?: 'online' | 'invoice' | null;
          sale_mode?: 'direct' | 'proposal' | null;
        };

        setServices((data.services as ServiceResponse[]).map(s => ({
          id: s.id,
          name: s.name,
          description: s.description ?? null,
          duration_minutes: s.durationMinutes ?? 0,
          // `null`, never `undefined`: the step reads null as "free" and shows
          // the word, while undefined reaches the formatter and prints
          // "$undefined". The endpoint sends undefined for an unpriced service.
          price: s.priceRaw ?? null,
          currency: s.currency || 'USD',
          // Kept, so a service picked from the list describes its terms as
          // fully as one arrived at from a pricing card.
          paymentPlan: s.paymentPlan,
          // And its journey, so choosing here walks the same steps as arriving
          // with it already chosen.
          is_scheduled: s.is_scheduled,
          collection: s.collection,
          sale_mode: s.sale_mode
        })));
      }
    } catch {
      // Silent fail - show empty state
    } finally {
      setLoadingServices(false);
    }
  };

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * RUNS AS SOON AS A SERVICE IS CHOSEN, NOT ONLY ONCE A DATE IS.
   *
   * This was gated on `selectedDate`, which is exactly when the closed days
   * are no longer useful: the strip is drawn the moment the step opens, and a
   * visitor was shown every day as bookable until they had already picked one.
   * The greying arrived after the mistake it exists to prevent.
   *
   * With no date chosen the request still needs one, so it asks about today
   * and the SLOTS half of the answer is ignored — nothing is selected, so
   * there is nothing to list. What is kept is the part that describes the
   * business rather than the day: its clock, how far ahead it takes bookings,
   * and which days it does not work.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    if (!selectedService) return;

    const fetchSlots = async () => {
      /* Only a real date selection is worth a spinner; the opening request
         fills in the strip's own facts and must not blank the time list. */
      if (selectedDate) {
        setLoadingSlots(true);
        setError(null);
      }

      try {
        /*
         * `closed_days` asks the same request which of the next N days the
         * business does not work, so the strip can grey them instead of
         * letting a visitor find out one click at a time. It costs one array
         * lookup per day on the server — no extra round trip, and no slot
         * calculation.
         */
        const queryDate =
          selectedDate ||
          businessDateKey(
            new Date(),
            businessTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone
          );

        const url = `/api/website/scheduling/availability?service_id=${selectedService.id}&date=${queryDate}&closed_days=${DEFAULT_ADVANCE_BOOKING_DAYS}${subdomain ? `&subdomain=${subdomain}` : ''}${userCode ? `&user_code=${userCode}` : ''}`;
        const response = await fetch(url);
        const data = await response.json();

        if (data.success) {
          // Map API response fields to component's TimeSlot interface
          // API returns: { start_time, end_time, display_time }
          // Component expects: { start, end, available }
          const mappedSlots = (data.slots || []).map((slot: { start_time: string; end_time: string; display_time?: string }) => ({
            start: slot.start_time,
            end: slot.end_time,
            available: true,
            display_time: slot.display_time
          }));
          /* Today's slots are not an answer to a question nobody asked. */
          if (selectedDate) setSlots(mappedSlots);
          // The zone those wall clocks belong to. Returned by the route all
          // along; the widget simply never read it.
          if (typeof data.timezone === 'string' && data.timezone) {
            setBusinessTimezone(data.timezone);
          }
          /* The days with no hours at all, and how far ahead this service
             takes bookings — both answered by the same request. */
          if (Array.isArray(data.closedDates)) {
            setClosedDates(new Set(data.closedDates as string[]));
          }
          if (typeof data.advance_booking_days === 'number') {
            setAdvanceBookingDays(data.advance_booking_days);
          }
          /*
            Everything from here describes the DATE, so it only applies when
            one was chosen. The opening request asks about today purely to
            learn the business's own facts, and letting its answer set an
            error or an empty-slots reason would put "no available times" on a
            screen where nothing has been picked yet.
          */
          if (selectedDate) {
            // Kept so the step can tell "no hours set at all" from "nothing free
            // on this date" — the same empty list, two different problems.
            setSlotsReason((data.reason as string) ?? null);
            // Show message if no slots (e.g., "No availability configured")
            if (mappedSlots.length === 0 && data.message) {
              setError(data.message);
            }
          }
        } else if (selectedDate) {
          setError(data.error || 'Failed to load available times');
        }
      } catch {
        if (selectedDate) setError(labels.errLoadTimes);
      } finally {
        if (selectedDate) setLoadingSlots(false);
      }
    };

    fetchSlots();
    /* `businessTimezone` is read when no date is chosen, to ask about the
       business's today rather than the visitor's. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedService, selectedDate, subdomain, userCode, businessTimezone]);

  // Navigation helpers
  const goToStep = useCallback((step: CurrentStep, direction: 'forward' | 'backward' = 'forward') => {
    setSlideDirection(direction);
    setCurrentStep(step);
    setError(null);
  }, []);

  const markStepComplete = useCallback((step: CurrentStep) => {
    setCompletedSteps((prev) => [...new Set([...prev, step])]);
  }, []);

  // Handlers
  const handleSelectService = (service: Service) => {
    setSelectedService(service);
    markStepComplete('services');

    /*
     * The next step is THIS service's next step.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * `hasScheduling` describes the flow the host handed down, which — until the
     * host is told what was chosen — is the PAGE's flow. Deciding from it sent a
     * client who picked an unscheduled course straight to a date picker, and the
     * host's corrected flow arrived a render too late to stop it.
     *
     * So the service answers for itself where it can, from the same resolver the
     * host uses, and the host is told in the same breath. A service carrying no
     * journey facts falls back to the handed-down flow exactly as before.
     * ─────────────────────────────────────────────────────────────────────────
     */
    onServiceChange?.(service);

    const ownFlow = hasJourneyFacts(service) ? flowForService(service) : null;
    const goesToDate = ownFlow ? flowHasScheduling(ownFlow) : hasScheduling;
    const goesToDetails = ownFlow ? flowHasClientInfo(ownFlow) : hasClientInfo;

    // Go to datetime if scheduling is needed, otherwise go to details (client info)
    if (goesToDate) {
      goToStep('datetime', 'forward');
    } else if (goesToDetails) {
      goToStep('details', 'forward');
    } else {
      // No booking or client info - unlikely but handle gracefully
      goToStep('confirmation', 'forward');
    }
  };

  /*
   * The card named a service but could not name its id. Find it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A services card is drawn from stored block content, which holds names and
   * no ids — the ids are filled in by whichever route serves the page. Where
   * that has not happened, clicking "book" on a named service opened this flow
   * on its catalogue and asked the client to choose the service they had just
   * chosen, which is the one thing a pre-selected card must never do.
   *
   * The catalogue just fetched IS the authority on ids, so the name is matched
   * against it and the flow then advances exactly as an identified card would —
   * through `handleSelectService`, so there is one definition of what picking a
   * service does.
   *
   * An exact, unique match only. Two services whose names differ by a word are
   * two services, and guessing between them would book the wrong one; no match
   * leaves the catalogue showing, which is the honest outcome.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    if (!pendingServiceName || selectedService || services.length === 0) return;

    const match = matchServiceByName(services, pendingServiceName);
    if (match) handleSelectService(match);
    // Waits on the catalogue; the handler is stable for the life of one dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingServiceName, services, selectedService]);

  const handleSelectDate = (date: string) => {
    setSelectedDate(date);
    setSelectedSlot(null);
  };

  const handleSelectSlot = (slot: TimeSlot) => {
    setSelectedSlot(slot);
    markStepComplete('datetime');
    goToStep('details', 'forward');
  };

  const handleSubmitDetails = async () => {
    /*
     * EVERYTHING THE FORM MARKS REQUIRED, CHECKED HERE.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * The browser used to enforce the phone field and the email's shape, via
     * `required` and `type="email"`, and it did so in its own bubble and its own
     * language. Now that native validation is off, this is the only check there
     * is — so it has to cover the same ground, or a field the form stars as
     * required would silently submit empty and the route would answer 400 with
     * nothing to show the visitor.
     *
     * The email's FORMAT too, for the same reason: `type="email"` was the only
     * thing testing it, and a malformed address is a 400 from the route rather
     * than an answer anyone can act on.
     * ─────────────────────────────────────────────────────────────────────────
     */
    // For scheduled flows, require slot; for non-scheduled flows, slot is optional
    if (!selectedService || !clientName?.trim() || !clientEmail?.trim() || !clientPhone?.trim()) {
      setError(labels.errRequiredFields);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail.trim())) {
      setError(labels.errEmailInvalid);
      return;
    }
    if (hasScheduling && !selectedSlot) {
      setError(labels.errSelectDateTime);
      return;
    }

    /*
     * A quoted service takes a different exit.
     *
     * No booking is created: there is no time to book and no price to charge,
     * and `scheduling_bookings.start_time` is NOT NULL — a row here would need
     * an invented date. The request endpoint records the person and what they
     * asked for, and the owner replies with a proposal.
     */
    if (hasRequest) {
      setSubmitting(true);
      setError(null);

      try {
        /*
         * `subdomain` and `userCode` are deliberately absent in preview.
         *
         * The owner is previewing their OWN site while signed in, so the
         * endpoint identifies the business from the session instead — the same
         * arrangement `/api/website/booking/create` describes as "if not
         * provided, authenticated user is used (preview mode)". A request made
         * here is a real request, which is the point: an owner testing their
         * quote form wants to see what arrives in their CRM.
         */
        const response = await fetch('/api/website/proposal-request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subdomain: isPreview ? undefined : (subdomain || undefined),
            userCode: isPreview ? undefined : (userCode || undefined),
            service_id: selectedService.id,
            name: clientName,
            /* TRIMMED, because the check above tested `clientEmail.trim()` and this
             sent the raw value — so a trailing space from a keyboard suggestion
             or a paste passed here and was refused by the route's Zod schema as
             "Invalid email address", over an address that looks correct. The
             routes normalise too; this stops the client validating one value
             and submitting another. */
          email: clientEmail.trim(),
            phone: clientPhone || undefined,
            note: clientNotes || undefined,
            /*
             * The consultation slot, when this quoted service books one.
             *
             * Same conversion the ordinary booking path uses: the widget holds
             * wall-clock strings, and the API wants an instant. Omitted for a
             * service quoted without a meeting, where `selectedSlot` is null.
             */
            start_time: selectedSlot
              ? (selectedSlot.start.includes('Z')
                ? selectedSlot.start
                : businessLocalToISO(selectedSlot.start))
              : undefined,
            /*
             * The BUSINESS's zone, not the visitor's. This sent whatever zone
             * the client's laptop happened to be in, and that value is what
             * later renders the appointment in confirmation mail — so a
             * booking made from abroad told everyone the wrong hour.
             */
            timezone: businessTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
            page_url: typeof window !== 'undefined' ? window.location.href : undefined,
            consent: consentPayload(consentCopy, consentGiven),
          }),
        });

        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error || 'request failed');
        }

        markStepComplete('details');
        goToStep('request', 'forward');
      } catch (err) {
        // The client's own words are still in the form; they can press again.
        setError(labels.errSendRequest);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const requiresPayment = hasPayment && selectedService.price && selectedService.price > 0;

    console.log('[ProcessFlowSection] handleSubmitDetails:', {
      hasPayment,
      hasScheduling,
      price: selectedService.price,
      requiresPayment,
      skip_contact: !!requiresPayment
    });

    // Create booking now (for both paid and free services)
    // For paid services, booking is created with 'pending' status and updated after payment
    setSubmitting(true);
    setError(null);

    try {
      /*
       * The chosen wall clock, as the instant the BUSINESS means by it.
       *
       * `new Date(...)` resolved it against the VISITOR's zone, so the same
       * "2:00 PM" the widget displayed became a different instant for every
       * client who booked it — and none of them the one the owner had open.
       */
      const startTimeISO = selectedSlot
        ? (selectedSlot.start.includes('Z')
          ? selectedSlot.start
          : businessLocalToISO(selectedSlot.start))
        : undefined;

      // In preview mode, don't pass subdomain - use authenticated user instead
      // This avoids 404 errors if subdomain in sessionStorage is stale/deleted
      const response = await fetch('/api/website/booking/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subdomain: isPreview ? '' : (subdomain || ''),
          userCode: isPreview ? undefined : (userCode || undefined),
          service_id: selectedService.id,
          start_time: startTimeISO, // Optional - undefined for non-scheduled bookings
          name: clientName,
          /* TRIMMED, because the check above tested `clientEmail.trim()` and this
             sent the raw value — so a trailing space from a keyboard suggestion
             or a paste passed here and was refused by the route's Zod schema as
             "Invalid email address", over an address that looks correct. The
             routes normalise too; this stops the client validating one value
             and submitting another. */
          email: clientEmail.trim(),
          phone: clientPhone || undefined,
          notes: clientNotes || undefined,
          consent: consentPayload(consentCopy, consentGiven),
          /* The language this page renders in, so the abandoned-booking
             email is written in it rather than the business's own. */
          locale,
          /*
           * WHERE THEY WERE, for the rebook link in the recovery email.
           *
           * `create` has read `data.page_url` since attempts were introduced,
           * and this payload never sent it — so every attempt stored NULL and
           * the recovery email would have gone out with no way back. Verified
           * on a real abandonment: `locale` landed, `page_url` did not.
           *
           * Taken from the address bar rather than rebuilt from the service: a
           * booking page reached by custom domain, landing page or smart link
           * cannot be reconstructed from the service id alone.
           */
          page_url: typeof window !== 'undefined' ? window.location.href : undefined,
          /*
           * THE VISIT, so a booking can be traced to the smart link that sent
           * the visitor. The booking widget at /site/<name>/book has always sent
           * it; this block never did, so every booking made from a website page
           * lost its smart link (0 of 6 attempts this month carried a session).
           * The paid path reads it off the attempt after payment.
           */
          session_id: resolveVisitorSessionId(),
          // Skip contact creation for paid services - contact will be created after payment
          skip_contact: requiresPayment
        })
      });

      const data = await response.json();

      if (data.success) {
        /*
         * One of the two, never both. A service that takes payment returns
         * `attempt_id` and no booking: the booking is created by
         * `finalize`, once the payment has actually succeeded.
         */
        setBookingId(data.booking?.id || data.id || null);
        setAttemptId(data.attempt_id || null);
        markStepComplete('details');

        // Determine next step
        if (requiresPayment) {
          goToStep('payment', 'forward');
        } else if (hasIntake) {
          goToStep('intake', 'forward');
        } else {
          goToStep('confirmation', 'forward');
        }
      } else {
        setError(data.error || 'Failed to create booking');
      }
    } catch {
      setError(labels.errCreateBooking);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaymentComplete = async () => {
    /*
     * Advance the flow. Do NOT finalize — the payment step already did.
     *
     * This ran `booking/finalize` a SECOND time. `PaymentStep.handlePaymentSuccess`
     * finalizes with the payment intent and then calls `onComplete()`, which is
     * this function, so one payment produced two finalize calls — and finalize
     * sends the confirmation, the intake request and the receipt on every call.
     * The client got each email twice.
     *
     * The payment step's call is the one that matters: it carries
     * `payment_intent_id` and `payment_status`, which this one never had, so it
     * is the one that can actually record the payment. This is left with the
     * job it is named for.
     */
    markStepComplete('payment');

    if (hasIntake) {
      goToStep('intake', 'forward');
    } else {
      goToStep('confirmation', 'forward');
    }
  };

  // Handle intake form submission using capability-based API
  const handleIntakeFormSubmit = async (responses: Record<string, any>) => {
    if (!intakeTemplate || !bookingId) {
      setError(labels.errMissingIntake);
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      // In preview mode, simulate submission without actually saving
      if (isPreview) {
        await new Promise(resolve => setTimeout(resolve, 500));
        markStepComplete('intake');
        goToStep('confirmation', 'forward');
        return;
      }

      // In preview mode, don't pass subdomain - use authenticated user instead
      const response = await fetch('/api/website/booking/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subdomain: isPreview ? '' : (subdomain || ''),
          userCode: isPreview ? undefined : (userCode || undefined),
          bookingId,
          templateId: intakeTemplate.id,
          templateKey: intakeTemplate.template_key,
          responses
        })
      });

      const data = await response.json();

      if (data.success) {
        markStepComplete('intake');
        goToStep('confirmation', 'forward');
      } else {
        setError(data.error || 'Failed to submit intake form');
      }
    } catch {
      setError(labels.errSubmit);
    } finally {
      setSubmitting(false);
    }
  };

  // Legacy intake submit (for backwards compatibility with intake_fields)
  const handleIntakeSubmit = async () => {
    setSubmitting(true);
    setError(null);

    try {
      // In preview mode, simulate submission without actually saving
      if (isPreview) {
        await new Promise(resolve => setTimeout(resolve, 500));
        markStepComplete('intake');
        goToStep('confirmation', 'forward');
        return;
      }

      // In preview mode, don't pass subdomain - use authenticated user instead
      const response = await fetch('/api/website/forms/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subdomain: isPreview ? '' : (subdomain || ''),
          userCode: isPreview ? undefined : (userCode || undefined),
          booking_id: bookingId,
          name: clientName,
          /* TRIMMED, because the check above tested `clientEmail.trim()` and this
             sent the raw value — so a trailing space from a keyboard suggestion
             or a paste passed here and was refused by the route's Zod schema as
             "Invalid email address", over an address that looks correct. The
             routes normalise too; this stops the client validating one value
             and submitting another. */
          email: clientEmail.trim(),
          answers: intakeAnswers
        })
      });

      const data = await response.json();

      if (data.success) {
        markStepComplete('intake');
        goToStep('confirmation', 'forward');
      } else {
        setError(data.error || 'Failed to submit intake form');
      }
    } catch {
      setError(labels.errSubmit);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setCurrentStep('services');
    setCompletedSteps([]);
    setSelectedService(null);
    setSelectedDate('');
    setSelectedSlot(null);
    setBookingId(null);
    setSlots([]);
    setClientName('');
    setClientEmail('');
    setClientPhone('');
    setClientNotes('');
    setIntakeAnswers({});
    setError(null);
  };

  // Determine next step label for details form
  const getNextStepLabel = () => {
    if (hasPayment && selectedService?.price) return labels.continueToPayment;
    if (hasIntake) return labels.continueToQuestions;
    return labels.confirmBooking;
  };

  // Animation variants - RTL aware
  const slideVariants = {
    enter: (direction: 'forward' | 'backward') => ({
      x: direction === 'forward' ? (isRTL ? -300 : 300) : (isRTL ? 300 : -300),
      opacity: 0
    }),
    center: {
      x: 0,
      opacity: 1
    },
    exit: (direction: 'forward' | 'backward') => ({
      x: direction === 'forward' ? (isRTL ? 300 : -300) : (isRTL ? -300 : 300),
      opacity: 0
    })
  };

  // When inside modal (onStepChange provided), use wider layout
  const isInModal = !!onStepChange;

  /**
   * What the pinned footer shows for the step on screen.
   *
   * Built here because this component already owns everything the controls
   * need — the client's details, the submitting flag, and where each step goes
   * back to. The steps that have no primary action (picking a service, picking
   * a time) advance by what the client taps in the step itself, so they
   * contribute a Back button and nothing else; the payment step keeps its own
   * button, because that one is wired to the Stripe form's state.
   */
  const footerActions = useMemo<ProcessFlowFooterActions | null>(() => {
    if (currentStep === 'confirmation') return null;

    const backToServices = hasInitialService
      ? undefined
      : () => goToStep('services', 'backward');

    if (currentStep === 'services') return null;

    if (currentStep === 'datetime') {
      return { onBack: backToServices, backLabel: labels.backToServices, busyLabel: labels.processing };
    }

    if (currentStep === 'details') {
      return {
        onBack: hasScheduling ? () => goToStep('datetime', 'backward') : backToServices,
        backLabel: hasScheduling ? labels.backToDateTime : labels.backToServices,
        busyLabel: labels.processing,
        primary: {
          label: getNextStepLabel(),
          onClick: handleSubmitDetails,
          // Phone joins name and email: a booking with no way to reach the
          // client by phone is one the business has to chase.
          disabled: submitting || !clientName || !clientEmail || !clientPhone,
          busy: submitting,
        },
      };
    }

    if (currentStep === 'intake' || currentStep === 'payment') {
      return { onBack: () => goToStep('details', 'backward'), backLabel: labels.back, busyLabel: labels.processing };
    }

    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, hasInitialService, hasScheduling, submitting, clientName, clientEmail, clientPhone, labels]);

  /* Told to the host, so a modal can freeze them at its bottom edge. */
  useEffect(() => {
    onFooterActionsChange?.(footerActions);
  }, [footerActions, onFooterActionsChange]);

  return (
    <section
      id="booking"
      className={`${isInModal ? '' : styles?.padding || 'py-16 sm:py-24'} ${isInModal ? '' : styles?.background || 'ap-card-2'} ${className || ''}`}
    >
      <div className={`${isInModal ? 'max-w-2xl' : 'max-w-xl'} mx-auto ${isInModal ? '' : 'px-4 sm:px-6'}`}>
        {/* Header - only show on services step */}
        {(title || subtitle) && currentStep === 'services' && (
          <div className="text-center mb-8" dir={isRTL ? 'rtl' : 'ltr'}>
            {title && (
              <motion.h2
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                className="text-2xl sm:text-3xl font-bold ap-ink"
                style={{ fontFamily: 'var(--ap-font-heading)' }}
              >
                {title}
              </motion.h2>
            )}
            {subtitle && (
              <motion.p
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: 0.1 }}
                className="mt-2 ap-ink-2"
                style={{ fontFamily: 'var(--ap-font-body)' }}
              >
                {subtitle}
              </motion.p>
            )}
          </div>
        )}

        {/* Step Indicator - hide on services and confirmation, hide when parent handles it (onStepChange) */}
        {!onStepChange && currentStep !== 'services' && currentStep !== 'confirmation' && (
          <div
            className="sticky top-0 z-10 py-3 -mt-2 mb-2"
            style={{
              backgroundColor: styles?.background?.includes('slate')
                ? 'rgb(15 23 42)' // slate-900
                : theme?.colors?.background || '#f9fafb' // gray-50
            }}
          >
            <StepIndicator
              steps={stepSequence}
              currentStep={currentStep}
              completedSteps={completedSteps}
              primaryColor={primaryColor}
              isRTL={isRTL || false}
            />
          </div>
        )}

        {/* Content Card.

            Fades in rather than rising: `y` leaves `transform: translateY(0)`
            on this element even at rest, and a transformed ancestor becomes the
            containing block for `position: sticky` — which silently defeated
            the footer below, since it would then stick to this card instead of
            to the modal's scroll area. */}
        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          className="ap-card rounded-2xl shadow-lg p-6 sm:p-8"
          style={{ borderRadius: theme?.borderRadius || '1rem' }}
        >
          {/*
            Slider content.

            `ap-clip-x`, not `overflow-hidden`: the slide needs clipping on the
            X axis and nothing else, and an `overflow: hidden` box is a scroll
            container — which a phone keyboard then scrolls when it brings the
            focused field into view, leaving the panel offset inside its own
            frame. See the rule in globals.css for why that cuts the RIGHT edge
            specifically in RTL.
          */}
          {/*
            `px-2 -mx-2` is ROOM FOR THE FOCUS RING, and it changes no layout.

            `:focus-visible` on a public page draws `outline: 2px` at
            `outline-offset: 2px` — four pixels OUTSIDE the field's own box. The
            fields are `w-full`, so they sit flush against this box's edges, and
            this box clips. The ring therefore had nowhere to go sideways and
            both its ends were shaved off, leaving a frame open at the right and
            the left while the top and bottom survived on the vertical spacing.

            The padding pushes the clip boundary out by eight pixels and the
            negative margin pulls the box back by the same, so nothing moves and
            the ring has somewhere to be drawn. The slide still clips: it travels
            300px, not eight.
          */}
          <div className="relative ap-clip-x px-2 -mx-2">
            <AnimatePresence mode="wait" custom={slideDirection}>
              <motion.div
                key={currentStep}
                custom={slideDirection}
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: 'tween', duration: 0.3 }}
              >
                {currentStep === 'services' && (
                  <ServicesStep
                    services={services}
                    loading={loadingServices}
                    primaryColor={primaryColor}
                    onSelect={handleSelectService}
                    isRTL={isRTL || false}
                    labels={labels}
                    theme={theme}
                  />
                )}

                {currentStep === 'datetime' && selectedService && (
                  <DateTimeStep
                    businessTimezone={businessTimezone}
                    closedDates={closedDates}
                    advanceBookingDays={advanceBookingDays}
                    service={selectedService}
                    selectedDate={selectedDate}
                    selectedSlot={selectedSlot}
                    slots={slots}
                    loadingSlots={loadingSlots}
                    primaryColor={primaryColor}
                    onDateSelect={handleSelectDate}
                    onSlotSelect={handleSelectSlot}
                    isPreview={isPreview}
                    slotsReason={slotsReason}
                    onBack={hasInitialService ? undefined : () => goToStep('services', 'backward')}
                    isRTL={isRTL || false}
                    labels={labels}
                    theme={theme}
                    locale={locale}
                  />
                )}

                {currentStep === 'details' && selectedService && (
                  <DetailsStep
                    service={selectedService}
                    slot={selectedSlot}
                    name={clientName}
                    email={clientEmail}
                    phone={clientPhone}
                    notes={clientNotes}
                    onNameChange={setClientName}
                    onEmailChange={setClientEmail}
                    onPhoneChange={setClientPhone}
                    onNotesChange={setClientNotes}
                    onBack={
                      hasScheduling
                        ? () => goToStep('datetime', 'backward')
                        : hasInitialService
                          ? undefined
                          : () => goToStep('services', 'backward')
                    }
                    onSubmit={handleSubmitDetails}
                    submitting={submitting}
                    error={error}
                    primaryColor={primaryColor}
                    isRTL={isRTL || false}
                    labels={labels}
                    theme={theme}
                    locale={locale}
                    nextStepLabel={getNextStepLabel()}
                    hasScheduling={hasScheduling}
                    consentCopy={consentCopy}
                    consentGiven={consentGiven}
                    onConsentChange={setConsentGiven}
                  />
                )}

                {currentStep === 'payment' && selectedService && (
                  <PaymentStep
                    service={selectedService}
                    bookingId={bookingId || ''} // Empty for paid services: the booking is created after payment
                    attemptId={attemptId}
                    primaryColor={primaryColor}
                    onBack={() => goToStep('details', 'backward')}
                    onComplete={handlePaymentComplete}
                    submitting={submitting}
                    error={error}
                    isRTL={isRTL || false}
                    labels={labels}
                    theme={theme}
                    locale={locale}
                    subdomain={subdomain}
                    userCode={userCode}
                    customerName={clientName}
                    customerEmail={clientEmail}
                    isPreview={isPreview}
                  />
                )}

                {currentStep === 'intake' && intakeTemplate && (
                  <IntakeFormStep
                    template={intakeTemplate}
                    locale={locale as 'en' | 'es' | 'he'}
                    isRTL={isRTL || false}
                    primaryColor={primaryColor}
                    onSubmit={handleIntakeFormSubmit}
                    onBack={() => goToStep(hasPayment ? 'payment' : 'details', 'backward')}
                    submitting={submitting}
                    error={error}
                    theme={theme}
                    labels={{
                      aFewQuestions: labels.aFewQuestions,
                      helpUsPrepare: labels.helpUsPrepare,
                      completeBooking: labels.completeBooking,
                      back: labels.back,
                      submitting: labels.submitting,
                      required: 'Required'
                    }}
                  />
                )}

                {/* Legacy intake step - for backwards compatibility with intake_fields.
                    The `intake_fields.length > 0` guard is load-bearing, not
                    defensive: it is what lets `IntakeStep` assume a non-empty
                    `fields` (see `IntakeStepProps.fields`). Relaxing it renders
                    an empty form rather than skipping the step. */}
                {currentStep === 'intake' && !intakeTemplate && intake_fields.length > 0 && (
                  <IntakeStep
                    fields={intake_fields}
                    answers={intakeAnswers}
                    onAnswerChange={(name, value) => setIntakeAnswers((prev) => ({ ...prev, [name]: value }))}
                    onBack={() => goToStep(hasPayment ? 'payment' : 'details', 'backward')}
                    onSubmit={handleIntakeSubmit}
                    submitting={submitting}
                    error={error}
                    primaryColor={primaryColor}
                    isRTL={isRTL || false}
                    labels={labels}
                    theme={theme}
                  />
                )}

                {/* Where a quoted service ends.
                    Deliberately not the confirmation screen: nothing is
                    confirmed. The client has asked, and the next thing that
                    happens is an email from the business. */}
                {currentStep === 'request' && selectedService && (
                  <div className="text-center py-8 px-4">
                    <div
                      className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4"
                      style={{ background: `${primaryColor}1A` }}
                    >
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={primaryColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    </div>
                    <h3 className="text-lg font-semibold mb-2" style={{ color: theme?.colors?.text || '#131A2B' }}>
                      {labels.requestSent}
                    </h3>
                    <p className="text-sm mx-auto" style={{ color: theme?.colors?.textSecondary || '#697187', maxWidth: '34ch' }}>
                      {/* When a meeting was booked, say so — the client just
                          chose a time and needs it confirmed back to them, not
                          a generic "we'll be in touch". */}
                      {selectedSlot ? labels.requestSentWithMeeting : labels.requestSentBody}
                    </p>
                    {selectedSlot && (
                      <p className="text-sm font-medium mt-2" style={{ color: theme?.colors?.text || '#131A2B' }}>
                        {new Date(selectedSlot.start).toLocaleString(locale, {
                          weekday: 'long',
                          day: 'numeric',
                          month: 'long',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    )}
                    <p className="text-xs mt-4" style={{ color: theme?.colors?.textSecondary || '#8A91A5' }}>
                      {selectedService.name}
                    </p>
                  </div>
                )}

                {currentStep === 'confirmation' && selectedService && (
                  <ConfirmationStep
                    service={selectedService}
                    slot={selectedSlot}
                    clientEmail={clientEmail}
                    primaryColor={primaryColor}
                    onReset={handleReset}
                    isRTL={isRTL || false}
                    labels={labels}
                    theme={theme}
                    locale={locale}
                    showBookAnother={!hasInitialService}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/*
            The step's controls, pinned to the bottom of the modal.

            They used to sit at the end of each step, so on a form asking for a
            name, an email, a phone and notes the button the client came to
            press was below the fold. They cannot be sticky in place — the
            slider above clips with `overflow-hidden` and its slide animation
            keeps a transform on the moving panel — so they live out here, one
            row shared by every step, and stick against the modal's own scroll
            area.
          */}
          {footerActions && !onFooterActionsChange && (
            <div
              className="mt-6 pt-4 border-t ap-line"
              dir={isRTL ? 'rtl' : 'ltr'}
            >
              <div className="flex items-center gap-3">
                {footerActions.onBack && (
                  <button
                    type="button"
                    onClick={footerActions.onBack}
                    className="flex items-center gap-2 px-4 py-3 ap-ink-2 ap-hover-ink text-sm font-medium"
                  >
                    {isRTL ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
                    {footerActions.backLabel}
                  </button>
                )}
                {footerActions.primary && (
                  <button
                    type="button"
                    onClick={footerActions.primary.onClick}
                    disabled={footerActions.primary.disabled}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 text-white font-medium rounded-lg transition-all hover:opacity-90 disabled:opacity-50"
                    style={{ backgroundColor: primaryColor, borderRadius: theme?.borderRadius || '0.5rem' }}
                  >
                    {footerActions.primary.busy ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        {labels.processing}
                      </>
                    ) : (
                      <>
                        {footerActions.primary.label}
                        {isRTL ? <ArrowLeft className="w-5 h-5" /> : <ArrowRight className="w-5 h-5" />}
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </section>
  );
}

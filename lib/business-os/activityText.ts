/**
 * What an activity says, written in the business's language when it happens.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * An activity is a record of something that occurred, not a label on the screen.
 * It is written once, in the language the business was working in, and it stays
 * that way — the same as a note somebody typed. Switching the dashboard to
 * English later does not rewrite what happened last March, and should not: a
 * history that re-narrates itself is not a history.
 *
 * So the sentence is composed HERE, on the server, at the moment of the event —
 * not deferred to the drawer. Descriptions were written in English regardless of
 * the business, which is the actual bug: a Hebrew practice read "Confirmation
 * email sent for booking on 9/7/2026" in its own timeline.
 *
 * The stored value carries the sentence AND the facts behind it:
 *
 *   { text: "המועד הועבר מ־7 בספט׳ 13:00 ל־23 בספט׳ 13:00", kind, from, to }
 *
 * The drawer prints `text` exactly as stored, and uses the rest for the
 * drill-down — so the row never has to be re-translated, and the before/after
 * is still there to open.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export type ActivityLocale = 'en' | 'es' | 'he';

const SENTENCES: Record<string, Record<ActivityLocale, string>> = {
  booking_created: {
    en: 'Booking created: {service}',
    es: 'Reserva creada: {service}',
    he: 'נקבעה פגישה: {service}',
  },
  booking_created_dated: {
    en: 'Booking created: {service}, for {date}',
    es: 'Reserva creada: {service}, para el {date}',
    he: 'נקבעה פגישה: {service}, ל־{date}',
  },
  booking_rescheduled: {
    en: 'Appointment moved from {from} to {to}',
    es: 'Cita movida del {from} al {to}',
    he: 'המועד הועבר מ־{from} ל־{to}',
  },
  confirmation_sent: {
    en: 'Confirmation email sent for {service}',
    es: 'Correo de confirmación enviado para {service}',
    he: 'מייל אישור נשלח עבור {service}',
  },
  intake_sent: {
    en: 'Intake form requested for {service}',
    es: 'Formulario solicitado para {service}',
    he: 'טופס קליטה נשלח עבור {service}',
  },
  booking_cancelled: {
    en: 'Appointment cancelled — was {date}',
    es: 'Cita cancelada — era el {date}',
    he: 'הפגישה בוטלה — הייתה ב־{date}',
  },
  /*
   * The mail agent's two outcomes that are worth a line on a client's timeline.
   *
   * Written here rather than left to the fallback, which returns the key: an
   * owner reading Dana's history would have seen `reply_needs_owner` sitting
   * between "Sent them a link to book" and "Invoice paid".
   *
   * Both say what HAPPENED, not what the agent decided. "Drafted a reply for
   * you" is a fact the owner can act on; "outcome: draft" is a log line.
   */
  /*
   * What CLOSES the needs-you card, and the only thing that can.
   *
   * An owner answers a client in Gmail, which writes nothing here — no
   * `email_sends` row, no activity. So a card raised from a client's reply
   * would sit there for ever, and a card you cannot clear is worse than no
   * card at all. The agent is the only party that can see both sides: on a
   * later run it reads the thread, finds the owner's reply already in it, and
   * records that here. The gap then stops returning the contact.
   */
  reply_handled: {
    en: 'You answered them',
    es: 'Les respondiste',
    he: 'ענית להם',
  },
  reply_drafted: {
    en: 'Drafted a reply for you to send',
    es: 'Se redactó una respuesta para que la envíes',
    he: 'נוסחה עבורך טיוטת תשובה',
  },
  reply_needs_owner: {
    en: 'They asked something that needs you',
    es: 'Preguntaron algo que requiere tu respuesta',
    he: 'הם שאלו משהו שדורש אותך',
  },
  booking_link_sent: {
    en: 'Sent them a link to book',
    es: 'Se les envió un enlace para reservar',
    he: 'נשלח אליהם קישור לקביעת מועד',
  },
  booking_link_chase: {
    en: 'Reminded them to book',
    es: 'Se les recordó reservar',
    he: 'נשלחה תזכורת לקביעת מועד',
  },
  /*
   * The owner was emailed about this new enquiry (Learning Loop Phase A, A4).
   * Doubles as the one-alert-per-person claim, so it is worded as what
   * happened to the OWNER, never as anything sent to the client.
   */
  lead_alert_sent: {
    en: 'You were emailed about this new enquiry',
    es: 'Se te avisó por correo de esta nueva consulta',
    he: 'נשלחה התראה במייל על הפנייה החדשה',
  },
  website_contact_form: {
    en: 'Contact form submitted from your website',
    es: 'Formulario de contacto enviado desde tu web',
    he: 'טופס יצירת קשר נשלח מהאתר שלך',
  },
  intake_completed: {
    en: 'Intake form completed: {template}',
    es: 'Formulario completado: {template}',
    he: 'טופס הקליטה מולא: {template}',
  },
  payment_received: {
    en: 'Payment received: {amount}',
    es: 'Pago recibido: {amount}',
    he: 'התקבל תשלום: {amount}',
  },
  payment_received_for: {
    en: 'Payment received: {amount} for {service}',
    es: 'Pago recibido: {amount} por {service}',
    he: 'התקבל תשלום: {amount} עבור {service}',
  },
  booking_completed: {
    en: 'Appointment completed — {date}',
    es: 'Cita completada — {date}',
    he: 'הפגישה התקיימה — {date}',
  },
  /*
   * The owner said a refunded appointment is still going ahead.
   *
   * A refund and a cancellation are different acts: money can go back as
   * goodwill while the session still happens. This is the owner answering that
   * question, and it is what stops the dashboard asking again and lets the
   * client's reminder resume.
   */
  booking_refund_kept: {
    en: 'Refunded, appointment still going ahead — {date}',
    es: 'Reembolsado, la cita sigue en pie — {date}',
    he: 'הוחזר תשלום, הפגישה מתקיימת כרגיל — {date}',
  },
  /*
   * The opposite decision, on the other side of the same question.
   *
   * `booking_refund_kept` is "the money went back, the session stands". This
   * is "the client called it off and the money stays with me" — a deposit
   * inside its cancellation window, which is an ordinary and legitimate answer
   * that nothing could record.
   *
   * Written as an activity for the reason the one above gives: there is no
   * column for a decision, and inventing one to hold an answer would be a
   * migration for a sentence. The Needs-you card reads it back and stops
   * asking.
   */
  booking_payment_kept: {
    en: 'Cancelled by the client, payment kept — {date}',
    es: 'Cancelada por el cliente, pago retenido — {date}',
    he: 'הלקוח ביטל, התשלום נשאר אצלכם — {date}',
  },
  /*
   * "Understood" on a late invoice the platform is still chasing, in Needs-you.
   *
   * Recorded as an activity for the reason `booking_payment_kept` gives. The
   * gaps route reads it back and stops showing the row while the chaser or an
   * agent is working the invoice; it comes back once nobody is.
   */
  invoice_chase_acknowledged: {
    en: 'Seen that {invoice} is late and being chased by the platform',
    es: 'Visto que {invoice} está vencida y la plataforma la está reclamando',
    he: 'ראיתי ש-{invoice} באיחור והמערכת גובה אותה',
  },
  booking_no_show: {
    en: 'Client did not show — {date}',
    es: 'El cliente no se presentó — {date}',
    he: 'הלקוח לא הגיע — {date}',
  },
  /*
   * Marked by the platform, not by the owner — and the wording says so.
   *
   * `completed` is one of three answers a meeting can end in, and the other
   * two, no-show and cancelled, are judgements only the owner can make. The
   * automation always chooses the first because it is the only one it has. So
   * the activity records WHO decided, not just what was decided: a timeline
   * reading "marked complete" for a meeting the client never attended is a
   * record of something that did not happen, and the owner needs to be able to
   * tell the two apart a month later.
   *
   * Also the marker the triage row reads. One row serves both.
   */
  booking_auto_completed: {
    en: 'Closed off automatically — {date}',
    es: 'Cerrada automáticamente — {date}',
    he: 'נסגרה אוטומטית — {date}',
  },
  booking_confirmed: {
    en: 'Appointment confirmed — {date}',
    es: 'Cita confirmada — {date}',
    he: 'הפגישה אושרה — {date}',
  },
  payment_failed: {
    en: 'Payment failed: {amount}',
    es: 'Pago fallido: {amount}',
    he: 'התשלום נכשל: {amount}',
  },
  refund_issued: {
    en: 'Refund issued: {amount}',
    es: 'Reembolso emitido: {amount}',
    he: 'הוחזר תשלום: {amount}',
  },
  contact_created: {
    en: 'Contact added',
    es: 'Contacto añadido',
    he: 'איש קשר נוסף',
  },
  contact_created_from: {
    en: 'Contact added from {source}',
    es: 'Contacto añadido desde {source}',
    he: 'איש קשר נוסף מ־{source}',
  },
  document_uploaded: {
    en: 'File added: {file}',
    es: 'Archivo añadido: {file}',
    he: 'קובץ נוסף: {file}',
  },
  task_created: {
    en: 'Task added: {task}',
    es: 'Tarea añadida: {task}',
    he: 'נוספה משימה: {task}',
  },
  task_completed: {
    en: 'Task completed: {task}',
    es: 'Tarea completada: {task}',
    he: 'המשימה הושלמה: {task}',
  },
  contact_updated: {
    en: 'Details updated: {fields}',
    es: 'Datos actualizados: {fields}',
    he: 'הפרטים עודכנו: {fields}',
  },
  stage_changed: {
    en: 'Stage changed: {fields}',
    es: 'Etapa cambiada: {fields}',
    he: 'השלב שונה: {fields}',
  },
};

/** Field names as a person knows them, for the "details updated" sentence. */
const FIELD_NAMES: Record<string, Record<ActivityLocale, string>> = {
  first_name: { en: 'first name', es: 'nombre', he: 'שם פרטי' },
  last_name: { en: 'last name', es: 'apellido', he: 'שם משפחה' },
  email: { en: 'email', es: 'correo', he: 'אימייל' },
  phone: { en: 'phone', es: 'teléfono', he: 'טלפון' },
  stage: { en: 'stage', es: 'etapa', he: 'שלב' },
  source: { en: 'source', es: 'origen', he: 'מקור' },
  company: { en: 'company', es: 'empresa', he: 'חברה' },
  notes: { en: 'notes', es: 'notas', he: 'הערות' },
};

const asLocale = (value?: string | null): ActivityLocale =>
  value === 'he' || value === 'es' ? value : 'en';

export function activityFieldName(field: string, locale?: string | null): string {
  return FIELD_NAMES[field]?.[asLocale(locale)] ?? field.replace(/_/g, ' ');
}

/**
 * A booking time as the business keeps it — short, and in its own timezone.
 *
 * Falls back to the raw value rather than throwing: a malformed date must not
 * stop the activity being recorded.
 */
export function activityMoment(
  value: string | null | undefined,
  locale?: string | null,
  timeZone?: string | null
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // A booking with no time reaches here as the epoch; it has no date to state.
  if (date.getUTCFullYear() <= 1970) return null;

  const tag = asLocale(locale) === 'he' ? 'he-IL' : asLocale(locale) === 'es' ? 'es-ES' : 'en-US';
  return date.toLocaleString(tag, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: asLocale(locale) === 'en',
    ...(timeZone ? { timeZone } : {}),
  });
}

/** One sentence, in the business's language, with `{name}` values filled in. */
/** The activity "Understood" on a late, platform-chased invoice records. */
export const INVOICE_CHASE_ACKNOWLEDGED = 'invoice_chase_acknowledged';

export function activitySentence(
  key: string,
  values: Record<string, string>,
  locale?: string | null
): string {
  const template = SENTENCES[key]?.[asLocale(locale)] ?? SENTENCES[key]?.en ?? key;
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, value),
    template
  );
}

/**
 * The value stored in `crm_activities.description`.
 *
 * `text` is what the drawer prints, exactly as written. Everything else is the
 * detail behind it, for the row's drill-down.
 */
export function activityRecord(
  text: string,
  facts: Record<string, unknown>
): string {
  return JSON.stringify({ text, ...facts });
}

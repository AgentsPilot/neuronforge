// lib/email/templates/insight-actions.ts
//
// The three messages the platform sends on a business's behalf when an insight
// automation fires. Queued and drained by /api/cron/insight-actions.
//
// ---------------------------------------------------------------------------
// THESE ARE WRITTEN AS THE OWNER, NOT AS THE PLATFORM
//
// The client has a relationship with a person, not with software. Nothing here
// says "automatically", "our system" or "this is a reminder from AgentPilot" —
// the owner's name is on it, and a message that announces itself as automated
// invites being treated as automated. The owner chose to send it; the platform
// only typed it.
//
// SHORT, AND NOT CHATTY
//
// Every one of these interrupts somebody who did not ask to be written to. A
// chase that opens with three lines of warmth before the number reads worse
// than one that says what it is about. The tone setting adjusts the wording,
// never the length.
//
// WHAT THEY NEVER DO
//
//  - threaten, escalate, or mention consequences. An overdue invoice is
//    usually an oversight, and a business that sounds like a debt collector
//    over a forgotten £200 loses the client and the £200.
//  - state a total the caller did not supply. Every figure is passed in.
//  - guess at why. "You may have missed this" is an assumption about someone
//    the platform knows nothing about.
// ---------------------------------------------------------------------------

import type { Locale } from '@/lib/i18n/config';
import {
  wrapInBrandedTemplate,
  emailButton,
  emailPalette,
  formatCurrency,
  formatEmailDate,
  type BrandingData,
} from './base-template';
// The same table every other template in this folder reads from.
import { emailTranslations, getEmailTranslation } from './translations';
import { ownerNoteHtml } from './ownerNote';

/**
 * How the owner wants to sound. Chosen once in the automation's settings.
 *
 * Not a spectrum of politeness: all three are polite. It is how much scaffolding
 * sits around the ask.
 */
export type EmailTone = 'friendly' | 'neutral' | 'firm';

interface CommonData {
  clientName: string;
  businessName: string;
  branding: BrandingData;
  locale?: Locale;
  tone?: EmailTone;
}

export interface ChaseInvoiceData extends CommonData {
  /** The business's timezone, so a due DATE is not shifted across midnight. */
  timezone?: string;
  invoiceNumber: string;
  amount: number;
  currency: string;
  dueDate?: Date | null;
  daysOverdue: number;
  payUrl?: string | null;
  /**
   * The owner's own words above the fixed copy (slice 7, "Edit and send" on a
   * held chase). Escaped by `ownerNoteHtml`; never replaces the amount, the
   * date or the link.
   */
  ownerNote?: string | null;
}

/** One outstanding item on a statement. */
export interface OutstandingItem {
  invoiceNumber: string;
  amount: number;
  currency: string;
  dueDate?: Date | null;
  daysOverdue: number;
  /** Its own payment page. Resolved by `invoicePayLink`, never a Stripe URL. */
  payUrl?: string | null;
}

export interface OutstandingStatementData extends CommonData {
  /** The business's timezone, so a due DATE is not shifted across midnight. */
  timezone?: string;
  /**
   * Two or more. One item reads better as `generateChaseInvoiceEmail`, which
   * can name the invoice in its subject line; a statement of one is a table
   * with a single row and no reason to exist.
   */
  items: OutstandingItem[];
}

/**
 * Why this person is being written to.
 *
 * Seven detectors share this one message, and "you have gone quiet" is not the
 * same sentence for somebody who enquired and never replied as for a client of
 * two years who has not booked since spring. Addressing them identically is how
 * an automation starts sounding like a mailing list.
 *
 * The reason changes the OPENING only. The offer and the button are the same,
 * because the useful part of the message is identical in all five cases: here
 * is how to book the next thing.
 */
export type NudgeReason =
  /** Enquired, never became a client. */
  | 'new_enquiry'
  /** In the pipeline and not moving. */
  | 'stalled'
  /** An existing client who has not been back. */
  | 'past_client'
  /** Took the intro offer and did not continue. */
  | 'after_intro'
  /** Nothing more specific is known. */
  | 'unspecified';

export interface FollowupNudgeData extends CommonData {
  /** What the owner offers, so the message has a reason to exist. */
  serviceName?: string | null;
  bookingUrl?: string | null;
  /** Roughly how long since they were last in touch. Omitted when unknown. */
  daysSinceContact?: number | null;
  reason?: NudgeReason;
}

export interface BookingReminderData extends CommonData {
  serviceName: string;
  startsAt: Date;
  timezone: string;
  manageUrl?: string | null;
}

/* ------------------------------------------------------------------ chase */

/**
 * A reminder that an invoice is outstanding.
 *
 * Deliberately does NOT lead with how late it is. The number of days is a fact
 * about the business's records, not about the client's intentions, and opening
 * with it turns a reminder into an accusation. It appears once, plainly, after
 * the amount.
 */
export function generateChaseInvoiceEmail(data: ChaseInvoiceData): { subject: string; html: string } {
  const { clientName, businessName, invoiceNumber, amount, currency, dueDate, daysOverdue, payUrl, branding } = data;
  const timezone = data.timezone ?? 'UTC';
  const locale = data.locale ?? 'en';
  const tone = data.tone ?? 'friendly';
  const palette = emailPalette(branding);
  const money = formatCurrency(amount, currency);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WRITTEN IN THE READER'S LANGUAGE, like every other template in this folder.
   *
   * This one was the exception: `locale` reached the date formatter and the
   * wrapper and nothing else, so every sentence was hardcoded English with a
   * localised date dropped into the middle of it. A Hebrew school chasing a
   * Hebrew client sent:
   *
   *     Hi אופיר עומר, I hope you're well.
   *     I wanted to check in about invoice INV-00006 for ₪300.00 …
   *     It was due on יום ראשון, 27 בספטמבר 2026, 1 day ago.
   *
   * Three languages in one paragraph, to a paying client, over money. It is the
   * single worst place in the product for the writing to look automated.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const t = emailTranslations.chaseInvoice;

  const opening =
    tone === 'friendly'
      ? getEmailTranslation(t.openingFriendly, locale)(clientName)
      : getEmailTranslation(t.opening, locale)(clientName);

  const ask =
    tone === 'firm'
      ? getEmailTranslation(t.askFirm, locale)(invoiceNumber, money)
      : getEmailTranslation(t.askFriendly, locale)(invoiceNumber, money);

  // Stated once, as a fact, with no adjective attached to it.
  const dueText = dueDate
    ? (() => {
        const when = formatEmailDate(dueDate, timezone, { locale, includeTime: false });
        return daysOverdue > 0
          ? getEmailTranslation(t.dueOnOverdue, locale)(when, daysOverdue)
          : getEmailTranslation(t.dueOn, locale)(when);
      })()
    : '';

  const timing = dueText
    ? `<p style="margin:0 0 16px;color:${palette.inkMuted};font-size:14px;">${dueText}</p>`
    : '';

  const button = payUrl
    ? emailButton(getEmailTranslation(t.payButton, locale), payUrl, { branding })
    : '';

  const html = wrapInBrandedTemplate(
    `
      ${ownerNoteHtml(data.ownerNote, palette.ink)}
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${opening}</p>
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${ask}</p>
      ${timing}
      ${button}
      <p style="margin:24px 0 0;font-size:14px;color:${palette.inkMuted};">
        ${getEmailTranslation(t.ignoreIfPaid, locale)}
      </p>
      <p style="margin:16px 0 0;font-size:16px;color:${palette.ink};">${businessName}</p>
    `,
    // Locale rides on `branding`, which is where the wrapper reads it from —
    // passing it separately silently did nothing.
    { ...branding, locale }
  );

  return {
    /* Late or merely due: the only thing the subject branches on, and the one
       the client is deciding with. `daysOverdue` is the same figure the body
       states in full. */
    subject:
      daysOverdue > 0
        ? getEmailTranslation(t.subjectOverdue, locale)(invoiceNumber, money)
        : getEmailTranslation(t.subjectDue, locale)(invoiceNumber, money),
    html,
  };
}

/* ------------------------------------------------------------- statement */

/**
 * Everything this client still owes, in one message.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS BESIDE THE SINGLE CHASE
 *
 * The overdue agent chases a CLIENT; the deterministic chaser chases an
 * INVOICE. The agent was built on the invoice-shaped send, scattering one email
 * per row, so a client holding three late invoices received three emails in the
 * same run — each correctly deduped against its own invoice, and none of them
 * able to see the other two.
 *
 * A client does not experience three debts. They experience three emails in one
 * minute from a business they already owe money to, which is how a reminder
 * becomes harassment without anybody deciding it should.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * GROUPED BY CURRENCY, NEVER SUMMED ACROSS IT
 *
 * A business may price one client in another currency (CLAUDE.md § Currency).
 * Two currencies are two debts and there is no rate here to join them with, so
 * this renders a subtotal per currency and the subject drops the figure
 * entirely rather than inventing a converted one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function generateOutstandingStatementEmail(
  data: OutstandingStatementData
): { subject: string; html: string } {
  const { clientName, businessName, items, branding } = data;
  const timezone = data.timezone ?? 'UTC';
  const locale = data.locale ?? 'en';
  const tone = data.tone ?? 'friendly';
  const palette = emailPalette(branding);
  const t = emailTranslations.outstandingStatement;

  const opening =
    tone === 'friendly'
      ? getEmailTranslation(t.openingFriendly, locale)(clientName)
      : getEmailTranslation(t.opening, locale)(clientName);

  const ask =
    tone === 'firm'
      ? getEmailTranslation(t.askFirm, locale)(items.length)
      : getEmailTranslation(t.askFriendly, locale)(items.length);

  /* Oldest first, which is the order the agent's own find uses and the order a
     client reading a statement expects. */
  const ordered = [...items].sort((a, b) => {
    const at = a.dueDate ? a.dueDate.getTime() : 0;
    const bt = b.dueDate ? b.dueDate.getTime() : 0;
    return at - bt;
  });

  /* `palette.line` is the branded rule colour — the same one every other
     panel in this folder divides with. Taking it from the palette rather than a
     literal is what keeps a dark branded card legible. */
  const cell = `padding:8px 0;border-bottom:1px solid ${palette.line};font-size:14px;`;

  const header = `
    <tr>
      <th align="left" style="${cell}color:${palette.inkMuted};font-weight:600;">${getEmailTranslation(t.colInvoice, locale)}</th>
      <th align="left" style="${cell}color:${palette.inkMuted};font-weight:600;">${getEmailTranslation(t.colDue, locale)}</th>
      <th align="right" style="${cell}color:${palette.inkMuted};font-weight:600;">${getEmailTranslation(t.colAmount, locale)}</th>
    </tr>`;

  const rows = ordered
    .map(item => {
      /* The number is the link, so every item carries its own way to pay and
         the email needs no single button that could only serve one of them. */
      const label = item.payUrl
        ? `<a href="${item.payUrl}" style="color:${palette.brand};text-decoration:underline;">${item.invoiceNumber}</a>`
        : item.invoiceNumber;

      const when = item.dueDate
        ? formatEmailDate(item.dueDate, timezone, { locale, includeTime: false })
        : '';

      /* The age sits after the date and nowhere else. */
      const due = when
        ? item.daysOverdue > 0
          ? getEmailTranslation(t.dueDaysAgo, locale)(when, item.daysOverdue)
          : when
        : '';

      return `
    <tr>
      <td style="${cell}color:${palette.ink};">${label}</td>
      <td style="${cell}color:${palette.inkMuted};">${due}</td>
      <td align="right" style="${cell}color:${palette.ink};white-space:nowrap;">${formatCurrency(item.amount, item.currency)}</td>
    </tr>`;
    })
    .join('');

  /*
   * A subtotal per currency, in the order the currencies first appear.
   *
   * `Map` rather than an object so the insertion order is guaranteed, and so a
   * currency code that happens to collide with an Object prototype key cannot
   * produce a subtotal nobody asked for.
   */
  const byCurrency = new Map<string, number>();
  for (const item of ordered) {
    byCurrency.set(item.currency, (byCurrency.get(item.currency) ?? 0) + item.amount);
  }

  const totals = [...byCurrency.entries()]
    .map(
      ([currency, sum]) =>
        `<p style="margin:0 0 4px;font-size:15px;color:${palette.ink};font-weight:600;">${getEmailTranslation(
          t.total,
          locale
        )(formatCurrency(sum, currency))}</p>`
    )
    .join('');

  const html = wrapInBrandedTemplate(
    `
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${opening}</p>
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${ask}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-collapse:collapse;">
        ${header}
        ${rows}
      </table>
      ${totals}
      <p style="margin:16px 0 0;font-size:14px;color:${palette.inkMuted};">
        ${getEmailTranslation(t.payHint, locale)}
      </p>
      <p style="margin:16px 0 0;font-size:14px;color:${palette.inkMuted};">
        ${getEmailTranslation(t.ignoreIfPaid, locale)}
      </p>
      <p style="margin:24px 0 0;font-size:16px;color:${palette.ink};">${businessName}</p>
    `,
    // Locale rides on `branding`, which is where the wrapper reads it from.
    { ...branding, locale }
  );

  /* One currency, one figure in the subject. More than one, no figure at all —
     see `subjectMixed`. */
  const subject =
    byCurrency.size === 1
      ? getEmailTranslation(t.subject, locale)(
          ordered.length,
          formatCurrency([...byCurrency.values()][0], [...byCurrency.keys()][0])
        )
      : getEmailTranslation(t.subjectMixed, locale)(ordered.length);

  return { subject, html };
}

/* ----------------------------------------------------------------- nudge */

/**
 * A note to somebody who went quiet.
 *
 * The hardest of the three to write, because the honest content is "we noticed
 * you stopped replying" and nobody wants to receive that. So it does not
 * mention the silence at all: it offers the next thing, which is the only part
 * the recipient can act on. `daysSinceContact` is accepted and deliberately
 * never rendered — it belongs in the owner's dashboard, not in the client's
 * inbox.
 */
export function generateFollowupNudgeEmail(data: FollowupNudgeData): { subject: string; html: string } {
  const { clientName, businessName, serviceName, bookingUrl, branding } = data;
  const locale = data.locale ?? 'en';
  const tone = data.tone ?? 'friendly';
  const palette = emailPalette(branding);

  // Same fault as the chase above: `locale` reached the wrapper and nothing
  // else, so every sentence was English whoever was reading it.
  const t = emailTranslations.followupNudge;

  const greeting =
    tone === 'friendly'
      ? getEmailTranslation(t.greetingFriendly, locale)(clientName)
      : getEmailTranslation(t.greeting, locale)(clientName);

  /*
   * The opening carries the reason; nothing else in the message does.
   *
   * None of these states the silence back to the recipient. "We noticed you
   * stopped replying" is the honest content and nobody wants to receive it, so
   * each one instead picks up where the relationship actually left off.
   */
  const reason = data.reason ?? 'unspecified';
  const opening =
    reason === 'new_enquiry'
      ? getEmailTranslation(t.openingNewEnquiry, locale)(greeting)
      : reason === 'past_client'
        ? getEmailTranslation(t.openingPastClient, locale)(greeting)
        : reason === 'after_intro'
          ? getEmailTranslation(t.openingAfterIntro, locale)(greeting)
          : greeting;

  const next = serviceName
    ? getEmailTranslation(t.nextNamed, locale)(serviceName)
    : getEmailTranslation(t.nextGeneric, locale);

  const body =
    reason === 'new_enquiry'
      ? getEmailTranslation(t.bodyNewEnquiry, locale)
      : getEmailTranslation(t.bodyArrange, locale)(next);

  const button = bookingUrl
    ? emailButton(getEmailTranslation(t.bookButton, locale), bookingUrl, { branding })
    : '';

  const html = wrapInBrandedTemplate(
    `
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${opening}</p>
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${body}</p>
      ${button}
      <p style="margin:24px 0 0;font-size:14px;color:${palette.inkMuted};">
        ${getEmailTranslation(t.noPressure, locale)}
      </p>
      <p style="margin:16px 0 0;font-size:16px;color:${palette.ink};">${businessName}</p>
    `,
    // Locale rides on `branding`, which is where the wrapper reads it from —
    // passing it separately silently did nothing.
    { ...branding, locale }
  );

  return {
    subject: getEmailTranslation(t.subject, locale)(businessName),
    html,
  };
}

/* -------------------------------------------------------------- reminder */

/** The appointment, when it is, and how to change it. */
export function generateBookingReminderEmail(data: BookingReminderData): { subject: string; html: string } {
  const { clientName, businessName, serviceName, startsAt, timezone, manageUrl, branding } = data;
  const locale = data.locale ?? 'en';
  const palette = emailPalette(branding);
  const when = formatEmailDate(startsAt, timezone, { locale });

  // The third in this file with an unused `locale`. Same fix, same table.
  const t = emailTranslations.bookingReminder;

  const button = manageUrl
    ? emailButton(getEmailTranslation(t.manageButton, locale), manageUrl, { branding })
    : '';

  const html = wrapInBrandedTemplate(
    `
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">${getEmailTranslation(t.greeting, locale)(clientName)}</p>
      <p style="margin:0 0 16px;font-size:16px;color:${palette.ink};">
        ${getEmailTranslation(t.body, locale)(serviceName, when)}
      </p>
      ${button}
      <p style="margin:24px 0 0;font-size:14px;color:${palette.inkMuted};">
        ${getEmailTranslation(t.closing, locale)}
      </p>
      <p style="margin:16px 0 0;font-size:16px;color:${palette.ink};">${businessName}</p>
    `,
    // Locale rides on `branding`, which is where the wrapper reads it from —
    // passing it separately silently did nothing.
    { ...branding, locale }
  );

  return {
    subject: getEmailTranslation(t.subject, locale)(serviceName, when),
    html,
  };
}

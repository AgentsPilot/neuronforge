/**
 * The proposal, as the client receives it.
 *
 * Carries the total, what the work is, and how it would be paid — then one
 * button to open it and answer. The PDF goes with it: a ₪60,000 quote is a
 * document someone forwards to their partner and holds against a competitor's,
 * and a link alone does not survive that.
 */

import type { Locale } from '@/lib/i18n/config';
import {
  wrapInBrandedTemplate,
  emailButton,
  emailDetailRow,
  emailDetailsTable,
  formatCurrency,
  emailPalette,
  type BrandingData,
} from './base-template';
import { emailTranslations, clientFacingCancelReason } from './translations';
import { escapeHtml } from '@/lib/email/escapeHtml';
import { ownerNoteHtml } from './ownerNote';

export interface ProposalEmailData {
  title: string;
  description?: string | null;
  total: number;
  currency: string;
  /** Named stages, where the money is split. Empty for a single payment. */
  stages?: Array<{ label: string; amount: number }>;
  /**
   * THE BREAKDOWN, when the owner built one.
   *
   * Different from `stages`, which is how the money ARRIVES. This is what the
   * money is FOR, and the two are listed separately because a client reading
   * "deposit 4,500" has not been told what the deposit buys.
   *
   * Amounts arrive already rounded and already summing to `total`. This
   * template formats; it never re-adds, so the email cannot print a sum that
   * differs from the page the link opens.
   */
  items?: Array<{ label: string; amount: number; date?: string | null }>;
  /** What falls due the moment they accept. */
  dueOnAccept?: number | null;
  validUntil?: string | null;
  viewUrl: string;
  ownerName?: string | null;
  clientFirstName?: string | null;
  branding: BrandingData;
  locale?: Locale;
  /** True when this replaces a previous version they were already sent. */
  isRevision?: boolean;
  /**
   * Days to pay, once an invoice is raised.
   *
   * Shown because it is a TERM of the offer, not a back-office setting: a
   * client agreeing to ₪50,000 is also agreeing to when it falls due, and
   * finding that out from the first invoice is finding out too late.
   */
  termsDays?: number | null;
  /**
   * A PACKAGE: the meetings being sold, and how they are billed.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The email listed "Meeting 1 … Meeting 6" with six amounts and NO DATES. A
   * client could see what each session costs and not when any of them is, which
   * is half an offer: the dates are the part they have to check against their
   * own diary before they can answer.
   *
   * Instants, formatted on the BUSINESS's clock — the hour they turn up at —
   * with the zone named, because this email is composed on a server whose own
   * zone means nothing to anybody.
   * ───────────────────────────────────────────────────────────────────────────
   */
  sessions?: {
    dates: string[];
    durationMinutes: number;
    /** Each meeting invoiced after it happens; nothing due on approval. */
    billPerSession: boolean;
    timezone: string;
  } | null;
  /** Whether the full proposal document is attached to this email. */
  hasDocument?: boolean;
  /** Its filename, so the client knows what they are looking for. */
  documentName?: string | null;
}

export function generateProposalEmail(data: ProposalEmailData): { subject: string; html: string } {
  const locale = data.locale || 'en';
  const t = emailTranslations.proposal;

  const intlLocales: Record<Locale, string> = { en: 'en-US', es: 'es-ES', he: 'he-IL' };
  const intlLocale = intlLocales[locale] || 'en-US';

  // RTL comes from the branding, as it does for every other template.
  const brandingWithLocale = { ...data.branding, locale };
  // Ink and panels against THIS business's card, not against a white one.
  const c = emailPalette(brandingWithLocale);

  const greeting = data.clientFirstName
    ? t.greetingNamed[locale].replace('{name}', escapeHtml(data.clientFirstName))
    : t.greeting[locale];

  const validLine = data.validUntil
    ? new Date(`${data.validUntil}T12:00:00Z`).toLocaleDateString(intlLocale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        // Read back in the zone it was anchored in, so "valid until" names the
        // stored date rather than the server's view of noon UTC.
        timeZone: 'UTC',
      })
    : null;

  const rows = [emailDetailRow(t.totalLabel[locale], formatCurrency(data.total, data.currency), brandingWithLocale)];

  if (data.dueOnAccept && data.dueOnAccept > 0 && data.dueOnAccept !== data.total) {
    rows.push(
      emailDetailRow(t.dueOnAcceptLabel[locale], formatCurrency(data.dueOnAccept, data.currency), brandingWithLocale)
    );
  }
  if (typeof data.termsDays === 'number') {
    rows.push(
      emailDetailRow(
        t.paymentTermsLabel[locale],
        data.termsDays === 0
          ? t.dueOnReceipt[locale]
          : t.netDays[locale].replace('{days}', String(data.termsDays)), brandingWithLocale)
    );
  }

  if (validLine) {
    rows.push(emailDetailRow(t.validUntilLabel[locale], escapeHtml(validLine), brandingWithLocale));
  }

  /*
   * The stages are listed, not summarised.
   *
   * "Paid in 3" tells a client nothing they can agree to. What they are being
   * asked to accept is a schedule — how much, and against what — so it is
   * spelled out before they click anything.
   */
  /*
   * A package's meetings, with the date on each row.
   *
   * Replaces the stage list rather than joining it: for a package billed per
   * meeting the stages ARE the meetings, so both lists would be the same six
   * facts in two orders — which is what the client page was fixed for too.
   */
  const sessionsBlock = data.sessions?.dates?.length
    ? `
    <p style="margin: 22px 0 8px; font-size: 13px; font-weight: 600; color: ${c.ink};">
      ${t.sessionsTitle[locale]
        .replace('{count}', String(data.sessions.dates.length))
        .replace('{minutes}', String(data.sessions.durationMinutes))}
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 6px;">
      ${data.sessions.dates
        .map((iso, index) => {
          const when = new Date(iso).toLocaleString(intlLocale, {
            weekday: 'short',
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: data.sessions?.timezone,
          });

          const amount =
            data.sessions?.billPerSession && data.stages?.[index]
              ? formatCurrency(data.stages[index].amount, data.currency)
              : '';

          return `
        <tr>
          <td style="padding: 6px 0; font-size: 14px; color: ${c.inkMuted};">${index + 1}. ${escapeHtml(when)}</td>
          <td style="padding: 6px 0; font-size: 14px; color: ${c.ink}; text-align: ${locale === 'he' ? 'left' : 'right'}; font-weight: 600;">
            ${amount}
          </td>
        </tr>`;
        })
        .join('')}
    </table>
    <p style="margin: 0 0 6px; font-size: 12px; color: ${c.inkMuted};">
      ${t.sessionsTimezone[locale].replace('{zone}', escapeHtml(data.sessions.timezone.replace(/_/g, ' ')))}
    </p>
    ${
      data.sessions.billPerSession
        ? `<p style="margin: 10px 0 0; font-size: 14px; color: ${c.ink};">${t.sessionsBilledAfter[locale]}</p>`
        : ''
    }`
    : '';

  const stagesBlock =
    !data.sessions?.dates?.length && data.stages && data.stages.length > 1
      ? `
    <p style="margin: 22px 0 8px; font-size: 13px; font-weight: 600; color: ${c.ink};">
      ${t.stagesTitle[locale]}
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 6px;">
      ${data.stages
        .map(
          stage => `
        <tr>
          <td style="padding: 6px 0; font-size: 14px; color: ${c.inkMuted};">${escapeHtml(stage.label)}</td>
          <td style="padding: 6px 0; font-size: 14px; color: ${c.ink}; text-align: ${locale === 'he' ? 'left' : 'right'}; font-weight: 600;">
            ${formatCurrency(stage.amount, data.currency)}
          </td>
        </tr>`
        )
        .join('')}
    </table>`
      : '';

  /*
   * What the job is made of.
   *
   * Capped, because an email is a preview and a long renovation can carry
   * sixty lines. The overflow is COUNTED rather than cut silently: a client
   * who has seen eight of twelve must know there are four more, or they will
   * read the eight as the whole scope.
   */
  const ITEMS_IN_EMAIL = 8;
  const items = data.items ?? [];
  const itemsBlock = items.length
    ? `
    <p style="margin: 22px 0 8px; font-size: 13px; font-weight: 600; color: ${c.ink};">
      ${t.itemsTitle[locale]}
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 6px;">
      ${items
        .slice(0, ITEMS_IN_EMAIL)
        .map(
          item => `
        <tr>
          <td style="padding: 6px 0; font-size: 14px; color: ${c.inkMuted};">${escapeHtml(item.label)}</td>
          <td style="padding: 6px 0; font-size: 14px; color: ${c.ink}; text-align: ${locale === 'he' ? 'left' : 'right'}; font-weight: 600; white-space: nowrap;">
            ${formatCurrency(item.amount, data.currency)}
          </td>
        </tr>`
        )
        .join('')}
      ${
        items.length > ITEMS_IN_EMAIL
          ? `<tr><td colspan="2" style="padding: 6px 0; font-size: 13px; color: ${c.inkMuted};">${t.itemsMore[
              locale
            ].replace('{n}', String(items.length - ITEMS_IN_EMAIL))}</td></tr>`
          : ''
      }
    </table>`
    : '';

  /*
   * Says the document is attached, and names it.
   *
   * Without a line like this the attachment is a paperclip icon the client may
   * never notice — and the page they land on will not let them accept until
   * they have read it, which would be baffling rather than reassuring. Naming
   * the file also tells them what they are looking for in a thread that may
   * already have several.
   */
  const attachmentBlock = data.hasDocument
    ? `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top: 20px;">
      <tr>
        <td style="padding: 12px 14px; background: ${c.mutedSurface}; border-radius: ${c.buttonRadius};">
          <p style="margin: 0; font-size: 14px; color: ${c.inkMuted}; line-height: 1.5;">
            📎 ${t.attachmentNote[locale]}
            ${data.documentName ? `<strong>${escapeHtml(data.documentName)}</strong>` : ''}
          </p>
        </td>
      </tr>
    </table>`
    : '';

  const content = `
    <h1 style="margin: 0 0 6px; font-size: 21px; font-weight: 600; color: ${c.ink};">
      ${greeting}
    </h1>
    <p style="margin: 0 0 18px; font-size: 15px; color: ${c.inkMuted}; line-height: 1.6;">
      ${data.isRevision ? t.revisedIntro[locale] : t.intro[locale]}
    </p>

    <p style="margin: 0 0 6px; font-size: 16px; font-weight: 600; color: ${c.ink};">
      ${escapeHtml(data.title)}
    </p>
    ${
      data.description
        ? `<p style="margin: 0 0 18px; font-size: 14px; color: ${c.inkMuted}; line-height: 1.6; white-space: pre-line;">${escapeHtml(
            data.description
          )}</p>`
        : ''
    }

    ${itemsBlock}
    ${emailDetailsTable(rows, brandingWithLocale)}
    ${sessionsBlock}
    ${stagesBlock}
    ${attachmentBlock}

    <div style="margin-top: 24px;">
      ${emailButton(t.viewCta[locale], data.viewUrl, { branding: data.branding })}
    </div>

    <p style="margin: 22px 0 0; font-size: 12px; color: ${c.inkFaint};">
      ${t.footerNote[locale]}
    </p>
  `;

  return {
    subject: (data.isRevision ? t.subjectRevised : t.subject)[locale].replace(
      '{title}',
      data.title
    ),
    html: wrapInBrandedTemplate(content, brandingWithLocale),
  };
}

/**
 * The quote stopped part-way, as the client receives it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT IS LONG
 *
 * This is the email a client reads twice. They agreed a price, paid part of it,
 * and are being told the work has ended — so every figure they might reach for
 * has to be on the page, or they reply asking for it. It states, in this order:
 *
 *   what the job was            named, not "your recent order"
 *   what was agreed             the original total
 *   what they have paid         so the arithmetic below can be checked
 *   what is now cancelled       invoices voided, stages that will not be billed
 *   the owner's note            when they wrote one
 *   what happens to the money   the ONE thing silence would be worst about
 *
 * THE REASON CODE IS NEVER SHOWN. `client_not_paying` and `owner_cannot_deliver`
 * are the owner's internal vocabulary, and several of the codes would read as an
 * accusation in a client's inbox. The free-text note is the owner's to send.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export interface QuoteStoppedEmailData {
  title: string;
  /** What was originally agreed, so the money below can be checked against it. */
  total: number;
  currency: string;
  /** Collected across every stage, before any refund. */
  paidAmount: number;
  /** Handed back as part of this stop. Zero when nothing was returned. */
  refundedAmount: number;
  /** Invoices voided by the stop — they may be sitting in the client's inbox. */
  invoicesVoided: number;
  /** Stages that had not been invoiced and now never will be. */
  stagesClosed: number;
  /**
   * The owner's own sentence — passed ONLY when they chose to share it.
   *
   * Withholding happens at the caller, not here: a template that decides what to
   * hide is a template someone will forget to check.
   */
  note?: string | null;
  /**
   * The reason code, rendered in its CLIENT-SAFE phrasing.
   *
   * Never printed raw. `client_not_paying` is an accurate record and an
   * accusation to receive, so `clientFacingCancelReason` maps each code to a
   * neutral sentence and returns nothing for the ones that have none
   * (`test_booking`, `other`). That is why the client still learns why the work
   * stopped even when the owner keeps their note private.
   */
  reasonCode?: string | null;
  clientFirstName?: string | null;
  branding: BrandingData;
  locale?: Locale;
}

/**
 * The client's copy of an agreement they just signed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS CLOSES
 *
 * Accepting a quote sent the client nothing about the PROPOSAL. With money due
 * they were redirected to a payment page and no email was sent at all; with
 * nothing due they were emailed an INVOICE. Either way they ended up holding a
 * bill and no record of the agreement — and, once signatures landed, no copy of
 * the signature they had just drawn.
 *
 * Short on purpose. The document is attached; this is the covering note, and a
 * client who has just agreed does not need the whole quote restated at them.
 */
export interface ProposalAcceptedEmailData {
  title: string;
  total: number;
  currency: string;
  /** What falls due on acceptance. Zero for a package billed per session. */
  dueNow: number;
  /** Where to pay, when something is due. Null otherwise. */
  payUrl?: string | null;
  clientFirstName?: string | null;
  /** Only when one was given — never claimed otherwise. */
  signedBy?: string | null;
  signedOn?: string | null;
  attachmentName?: string | null;
  branding: BrandingData;
  locale?: Locale;
}

export function generateProposalAcceptedEmail(
  data: ProposalAcceptedEmailData
): { subject: string; html: string } {
  const locale = data.locale || 'en';
  const t = emailTranslations.proposalAccepted;
  const brandingWithLocale = { ...data.branding, locale };
  const c = emailPalette(brandingWithLocale);

  const greeting = data.clientFirstName
    ? t.greeting[locale].replace('{name}', escapeHtml(data.clientFirstName))
    : t.greetingPlain[locale];

  const rows = [
    emailDetailRow(t.totalLabel[locale], formatCurrency(data.total, data.currency), brandingWithLocale),
  ];
  /*
   * The amount, or the absence of one — never silence.
   *
   * A per-session package owes nothing on approval, and an email that simply
   * omits the figure reads as an oversight to a client who expected to pay
   * something. Saying so is the point.
   */
  if (data.dueNow > 0) {
    rows.push(
      emailDetailRow(t.dueNowLabel[locale], formatCurrency(data.dueNow, data.currency), brandingWithLocale)
    );
  }

  const signedBlock =
    data.signedBy && data.signedOn
      ? `
    <p style="margin: 0 0 18px; font-size: 13px; color: ${c.inkMuted};">
      ${t.signedLine[locale]
        .replace('{name}', escapeHtml(data.signedBy))
        .replace('{date}', escapeHtml(data.signedOn))}
    </p>`
      : '';

  const attachmentBlock = data.attachmentName
    ? `
    <p style="margin: 18px 0 0; font-size: 13px; color: ${c.inkMuted};">
      ${t.attachmentNote[locale]}
      <span style="color: ${c.ink}; font-weight: 600;">${escapeHtml(data.attachmentName)}</span>
    </p>`
    : '';

  const content = `
    <h1 style="margin: 0 0 6px; font-size: 21px; font-weight: 600; color: ${c.ink};">
      ${greeting}
    </h1>
    <p style="margin: 0 0 18px; font-size: 15px; color: ${c.inkMuted}; line-height: 1.6;">
      ${t.intro[locale].replace('{title}', escapeHtml(data.title))}
    </p>
    ${signedBlock}

    ${emailDetailsTable(rows, brandingWithLocale)}

    ${
      data.dueNow > 0 && data.payUrl
        ? `<div style="margin-top: 24px;">${emailButton(t.payCta[locale], data.payUrl, {
            branding: data.branding,
          })}</div>`
        : `<p style="margin: 18px 0 0; font-size: 14px; color: ${c.inkMuted};">${t.nothingDue[locale]}</p>`
    }

    ${attachmentBlock}

    <p style="margin: 22px 0 0; font-size: 12px; color: ${c.inkFaint};">
      ${t.footerNote[locale]}
    </p>`;

  return {
    subject: t.subject[locale].replace('{title}', data.title),
    html: wrapInBrandedTemplate(content, brandingWithLocale),
  };
}

export function generateQuoteStoppedEmail(
  data: QuoteStoppedEmailData
): { subject: string; html: string } {
  const locale = data.locale || 'en';
  const t = emailTranslations.quoteStopped;
  const c = emailPalette(data.branding);
  const brandingWithLocale = { ...data.branding, locale };
  const money = (n: number) => formatCurrency(n, data.currency);

  const paid = Math.max(0, data.paidAmount);
  const refunded = Math.max(0, data.refundedAmount);
  /*
   * What the client is left out of pocket. Clamped, because a refund can exceed
   * what this platform recorded as collected — returned from the Stripe dashboard
   * against a charge whose transaction was never fully written back — and a
   * negative "kept" would print as a figure the business owes itself.
   */
  const kept = Math.max(0, paid - refunded);

  const reasonForClient = clientFacingCancelReason(data.reasonCode, locale);

  const greeting = data.clientFirstName
    ? t.greeting[locale].replace('{name}', escapeHtml(data.clientFirstName))
    : t.greetingPlain[locale];

  const rows = [emailDetailRow(t.agreedLabel[locale], money(data.total), brandingWithLocale)];
  // Only when there is some: a "Paid so far: ₪0" line on a job nobody was charged
  // for invites the client to wonder what they missed.
  if (paid > 0) {
    rows.push(emailDetailRow(t.paidLabel[locale], money(paid), brandingWithLocale));
  }

  /*
   * Plural handled as two strings rather than one with an "(s)".
   *
   * Hebrew does not pluralise the way English does, and "1 חשבוניות" is wrong in
   * a way a client notices. Each branch has its own sentence per language.
   */
  const cancelledLines: string[] = [];
  if (data.invoicesVoided > 0) {
    cancelledLines.push(
      (data.invoicesVoided === 1 ? t.invoicesVoided : t.invoicesVoidedPlural)[locale].replace(
        '{count}',
        String(data.invoicesVoided)
      )
    );
  }
  if (data.stagesClosed > 0) {
    cancelledLines.push(
      (data.stagesClosed === 1 ? t.stagesClosed : t.stagesClosedPlural)[locale].replace(
        '{count}',
        String(data.stagesClosed)
      )
    );
  }

  /*
   * Four states, and each one says something different about the client's money.
   * Zero held means either "never paid" or "refunded in full", and those are
   * opposite things to tell somebody.
   */
  const moneyLine =
    paid <= 0
      ? t.moneyNone[locale]
      : refunded > 0 && kept <= 0
        ? t.moneyRefundedFull[locale].replace('{amount}', money(refunded))
        : refunded > 0
          ? t.moneyRefundedPartly[locale]
              .replace('{refunded}', money(refunded))
              .replace('{kept}', money(kept))
          : t.moneyKept[locale].replace('{amount}', money(kept));

  const content = `
    <h2 style="margin: 0 0 8px; font-size: 22px; font-weight: 600; color: ${c.ink};">
      ${greeting}
    </h2>
    <p style="margin: 0 0 24px; font-size: 15px; color: ${c.inkMuted};">
      ${t.intro[locale].replace('{title}', escapeHtml(data.title))}
    </p>

    ${emailDetailsTable(rows, brandingWithLocale)}

    ${cancelledLines.length > 0 ? `
    <h3 style="margin: 24px 0 8px; font-size: 16px; font-weight: 600; color: ${c.ink};">
      ${t.stagesHeading[locale]}
    </h3>
    <ul style="margin: 0 0 16px; padding-inline-start: 20px; font-size: 14px; color: ${c.inkMuted};">
      ${cancelledLines.map(line => `<li style="margin: 0 0 6px;">${line}</li>`).join('')}
    </ul>
    ` : ''}

    ${reasonForClient ? `
    <p style="margin: 16px 0 0; font-size: 14px; color: ${c.inkMuted};">
      <strong style="color: ${c.ink};">${t.reasonHeading[locale]}</strong> ${reasonForClient}
    </p>
    ` : ''}

    ${data.note ? `
    <h3 style="margin: 24px 0 8px; font-size: 16px; font-weight: 600; color: ${c.ink};">
      ${t.noteHeading[locale]}
    </h3>
    <p style="margin: 0 0 16px; font-size: 14px; color: ${c.inkMuted}; white-space: pre-wrap;">${escapeHtml(data.note)}</p>
    ` : ''}

    <p style="margin: 24px 0 16px; font-size: 15px; color: ${c.ink};">
      ${moneyLine}
    </p>

    <p style="margin: 0; font-size: 14px; color: ${c.inkMuted};">
      ${t.questions[locale]}
    </p>
  `;

  return {
    subject: t.subject[locale].replace('{title}', data.title),
    html: wrapInBrandedTemplate(content, brandingWithLocale),
  };
}

/** What a quote reminder needs. Far less than the quote itself, deliberately. */
export interface QuoteReminderEmailData {
  title: string;
  total: number;
  currency: string;
  validUntil?: string | null;
  viewUrl: string;
  clientFirstName?: string | null;
  branding: BrandingData;
  locale?: Locale;
  /**
   * `extended`: the owner just gave a lapsed quote a new date and chose to
   * tell the client. Same layout, different words. Defaults to the reminder.
   */
  variant?: 'reminder' | 'extended' | 'last_call';
  /**
   * The owner's own words above the fixed copy (slice 7, "Edit and send" on a
   * held quote reminder). Escaped by `ownerNoteHtml`; never replaces the total,
   * the date or the link.
   */
  ownerNote?: string | null;
}

/**
 * One reminder on a quote nobody has answered.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT A SECOND COPY OF THE QUOTE, AND THAT IS THE WHOLE DESIGN.
 *
 * `generateProposalEmail` is the quote: every stage, every session, the terms,
 * the attachment. Sending it again reads as a new quote arriving, and a client
 * who already has one then has two documents and a question about which is
 * current. This states the total, the deadline if there is one, and links to
 * the same page — one door, the one they already have.
 *
 * IT ASKS RATHER THAN CHASES. This is the only email in this file addressed to
 * somebody who has not bought anything. "Do you need more time, or is there
 * something you would like explained or changed" is a real offer and also the
 * two things that actually stall a quote; "just following up" asks for nothing
 * and reads as pressure.
 *
 * The deadline appears only where the quote carries one — inventing urgency is
 * worse than none — and it is read back in UTC at noon for the same reason the
 * quote's own date is: so it names the stored day rather than the server's
 * view of it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function generateQuoteReminderEmail(
  data: QuoteReminderEmailData
): { subject: string; html: string } {
  const locale = data.locale || 'en';
  const t = emailTranslations.quoteReminder;
  const brandingWithLocale = { ...data.branding, locale };
  const c = emailPalette(brandingWithLocale);

  const intlLocales: Record<Locale, string> = { en: 'en-US', es: 'es-ES', he: 'he-IL' };
  const intlLocale = intlLocales[locale] || 'en-US';

  const validLine = data.validUntil
    ? new Date(`${data.validUntil}T12:00:00Z`).toLocaleDateString(intlLocale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : null;

  const greeting = data.clientFirstName
    ? t.greetingNamed[locale].replace('{name}', escapeHtml(data.clientFirstName))
    : t.greeting[locale];

  const rows = [
    emailDetailRow(t.totalLabel[locale], formatCurrency(data.total, data.currency), brandingWithLocale),
  ];
  if (validLine) {
    rows.push(emailDetailRow(t.validUntilLabel[locale], escapeHtml(validLine), brandingWithLocale));
  }

  const extended = data.variant === 'extended';
  const lastCall = data.variant === 'last_call';
  const intro = extended ? t.extendedIntro : lastCall ? t.lastCallIntro : t.intro;
  const ask = extended ? t.extendedAsk : lastCall ? t.lastCallAsk : t.ask;
  const subject = extended ? t.extendedSubject : lastCall ? t.lastCallSubject : t.subject;

  const content = `
    ${ownerNoteHtml(data.ownerNote, c.ink)}
    <p style="margin: 0 0 16px;">${greeting}</p>

    <p style="margin: 0 0 16px;">
      ${intro[locale].replace('{title}', escapeHtml(data.title))}
    </p>

    <p style="margin: 0 0 20px;">${ask[locale]}</p>

    ${emailDetailsTable(rows, brandingWithLocale)}

    ${
      validLine
        ? `<p style="margin: 18px 0 0; font-size: 14px; color: ${c.inkFaint};">
             ${t.deadline[locale].replace('{date}', escapeHtml(validLine))}
           </p>`
        : ''
    }

    <div style="margin-top: 24px;">
      ${emailButton(t.cta[locale], data.viewUrl, { branding: data.branding })}
    </div>
  `;

  return {
    subject: subject[locale].replace('{title}', data.title),
    html: wrapInBrandedTemplate(content, brandingWithLocale),
  };
}

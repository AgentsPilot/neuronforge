/**
 * The "We got it" acknowledgement of one problem report (Business OS issue
 * reporting slice 1.4b; workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md
 * §7, B-5, D-6; requirement CR-7, CR-13, CR-17, SR-9, SR-10, OQ-S10, OQ-B11).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TO THE CUSTOMER WHO SENT THE REPORT, IN THEIR LANGUAGE
 *
 * A platform message, so the AgentPilot branding (`platformEmailBranding`),
 * never a business's name or logo. The drain sends it to the account's own
 * login email, with `replyTo` the support address.
 *
 * THE TEXT IS FIXED (OQ-B11)
 *
 * `ISSUE_REPORT_ACKNOWLEDGEMENT_COPY` holds the wording Barak approved on
 * 2026-12-04, word for word, from
 * docs/requirements/BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md
 * (W-1 no name, W-2 no submission time, W-3 keep the write-to-us line). A test
 * compares this constant with the text blocks of that document, so neither can
 * change without the other. The preheader the document marks optional is not
 * rendered: the base template has no slot for one (§7). English and Hebrew
 * only; an account set to Spanish gets the English text (Q-B2).
 *
 * THE SUBJECT (CR-7, SR-9)
 *
 * The fixed words and the format-checked reference, nothing else, because the
 * transport logs the first 50 characters of every subject. A malformed
 * reference throws.
 *
 * ISOLATION AND ESCAPING (B-5, CR-17, SR-10)
 *
 * In Hebrew, `{reference}` and `{supportEmail}` are the only left-to-right
 * content: each sits in `<bdi>` in the HTML and between U+2068 and U+2069 in the
 * plain text and the subject (the `exportRequestedEmail.ts` rule). English
 * needs neither. Both values are HTML-escaped once, where they enter the markup.
 *
 * DETERMINISTIC (§6.4)
 *
 * The provider compares the payload under a repeated idempotency key, so the
 * render is a pure function of the reference, the language and the support
 * address: no clock, no random value, no attempt number. The one input from the
 * environment is the logo URL inside the branding (K-1, the drain header).
 *
 * NO LINK: the address is shown as text, as in the support email.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * No regex and no backslash escape appear in this file: lib/ is scanned by
 * Tailwind. The isolate characters and line breaks are built with
 * String.fromCharCode. The support address is always an argument: this file
 * never names or imports the code default (SUPPORT_EMAIL_CONFIG U-10).
 *
 * @module lib/email/templates/issue-report-acknowledgement
 */

import { escapeHtml } from '@/lib/email/escapeHtml';
import { platformEmailBranding } from '@/lib/email/platformBranding';
import { ISSUE_REPORT_REFERENCE_PATTERN } from '@/lib/business-os/issue-reports/issueReportModel';
import type { SupportedLanguage } from '@/lib/business-os/userLanguage';
import { emailPalette, wrapInBrandedTemplate } from './base-template';

/** The two languages with an approved text (OQ-B11). */
export const ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES = ['en', 'he'] as const;
export type IssueReportAcknowledgementLanguage = (typeof ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES)[number];

export interface IssueReportAcknowledgementCopy {
  /** Holds `{reference}`. */
  subject: string;
  /** The body's paragraphs, in order. One holds `{reference}` alone; one holds `{supportEmail}`. */
  body: readonly string[];
  /** The sign-off's lines. */
  signOff: readonly string[];
}

/** The placeholders of the approved text. */
export const ISSUE_REPORT_ACKNOWLEDGEMENT_PLACEHOLDERS = {
  reference: '{reference}',
  supportEmail: '{supportEmail}',
} as const;

/**
 * The approved text (BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md §2,
 * §3), exactly. Do not edit without a new approval of that document.
 */
export const ISSUE_REPORT_ACKNOWLEDGEMENT_COPY: Readonly<Record<IssueReportAcknowledgementLanguage, IssueReportAcknowledgementCopy>> = {
  en: {
    subject: 'We got your report – {reference}',
    body: [
      'Hello,',
      'Thank you for your report. We have received it, and its reference number is:',
      '{reference}',
      'What happens next: our team will review your report. If we need more information, we will contact you at this email address.',
      'Want to add something? Simply reply to this email. Your reply goes straight to our support team. You can also write to us at {supportEmail}.',
      'Please keep the reference number and mention it whenever you contact us about this report. It helps us find it.',
    ],
    signOff: ['Thanks,', 'The support team'],
  },
  he: {
    subject: 'קיבלנו את הדיווח שלך – {reference}',
    body: [
      'שלום,',
      'תודה על הדיווח. קיבלנו אותו, ומספר הדיווח הוא:',
      '{reference}',
      'מה הלאה: הצוות שלנו יבדוק את הדיווח. אם נצטרך פרטים נוספים, ניצור קשר בכתובת המייל הזו.',
      'רוצים להוסיף משהו? אפשר פשוט להשיב למייל הזה, והתשובה תגיע ישירות לצוות התמיכה שלנו. אפשר גם לכתוב לנו לכתובת {supportEmail}.',
      'כדאי לשמור את מספר הדיווח ולציין אותו בכל פנייה אלינו בנושא, כדי שנוכל למצוא אותו.',
    ],
    signOff: ['תודה,', 'צוות התמיכה'],
  },
};

export interface IssueReportAcknowledgementEmailData {
  /** The stored report reference, `R-` + 8 characters. */
  reference: string;
  /** The support address from the drain's one read of the `support_email` setting. */
  supportEmail: string;
  language: IssueReportAcknowledgementLanguage;
}

const LF = String.fromCharCode(10);
/** First-strong isolate and pop directional isolate (U+2068, U+2069), for the text part and the subject. */
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

/**
 * The language the acknowledgement is written in (D-6, Q-B2): Hebrew for
 * `he`, English for everything else, Spanish included, until a Spanish text is
 * approved.
 */
export function issueReportAcknowledgementLanguageFor(language: SupportedLanguage): IssueReportAcknowledgementLanguage {
  return language === 'he' ? 'he' : 'en';
}

/** A fixed error: never carries an input value, so a log of it holds no address. */
function invalidInput(field: string): Error {
  return new Error(`Issue report acknowledgement email: invalid ${field}`);
}

/** Replace every occurrence of `placeholder` (no regex: lib/ is scanned by Tailwind). */
function fill(template: string, placeholder: string, value: string): string {
  return template.split(placeholder).join(value);
}

/**
 * Render the acknowledgement (§7). Pure: the same input gives the same bytes.
 * Throws a fixed error on a malformed reference, an unknown language or an
 * empty support address.
 */
export function renderIssueReportAcknowledgementEmail(data: IssueReportAcknowledgementEmailData): {
  subject: string;
  html: string;
  text: string;
} {
  if (!(ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES as readonly string[]).includes(data.language)) throw invalidInput('language');
  if (!ISSUE_REPORT_REFERENCE_PATTERN.test(data.reference)) throw invalidInput('reference');
  if (typeof data.supportEmail !== 'string' || data.supportEmail.trim().length === 0) throw invalidInput('support address');

  const copy = ISSUE_REPORT_ACKNOWLEDGEMENT_COPY[data.language];
  const { reference: REF, supportEmail: SUPPORT } = ISSUE_REPORT_ACKNOWLEDGEMENT_PLACEHOLDERS;
  const isRtl = data.language === 'he';

  // B-5: isolate the left-to-right values in right-to-left text only.
  const isolateText = (value: string) => (isRtl ? `${FSI}${value}${PDI}` : value);
  const isolateHtml = (value: string) => (isRtl ? `<bdi>${escapeHtml(value)}</bdi>` : escapeHtml(value));

  const textOf = (template: string) => fill(fill(template, REF, isolateText(data.reference)), SUPPORT, isolateText(data.supportEmail));
  // The fixed words are escaped first; the braces survive escaping, then each value is escaped once as it goes in.
  const htmlOf = (template: string) =>
    fill(fill(escapeHtml(template), REF, isolateHtml(data.reference)), SUPPORT, isolateHtml(data.supportEmail));

  const subject = textOf(copy.subject);

  const branding = platformEmailBranding(data.language);
  const palette = emailPalette(branding);
  const dir = isRtl ? 'rtl' : 'ltr';
  const align = isRtl ? 'right' : 'left';
  const paragraph = 'margin: 0 0 16px; font-size: 15px; line-height: 1.6;';

  const bodyHtml = copy.body
    .map((line) =>
      line === REF
        ? // The reference on its own line, so it is easy to copy.
          `<p style="${paragraph} font-size: 18px; font-weight: 700; color: ${palette.ink};">${htmlOf(line)}</p>`
        : `<p style="${paragraph} color: ${palette.ink};">${htmlOf(line)}</p>`
    )
    .join('');
  const signOffHtml = `<p style="margin: 8px 0 0; font-size: 15px; line-height: 1.6; color: ${palette.ink};">${copy.signOff
    .map((line) => escapeHtml(line))
    .join('<br>')}</p>`;

  const content = `
    <div dir="${dir}" style="text-align: ${align};">
      ${bodyHtml}
      ${signOffHtml}
    </div>
  `;

  const text = [...copy.body.map(textOf).flatMap((line, i) => (i === 0 ? [line] : ['', line])), '', ...copy.signOff].join(LF);

  return { subject, html: wrapInBrandedTemplate(content, branding), text };
}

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
 * `ISSUE_REPORT_ACKNOWLEDGEMENT_COPY` holds the wording of
 * docs/requirements/BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md §2
 * and §3, word for word: first approved by Barak on 2026-12-04, changed by
 * Offir on 2026-12-11 (subject without the dash, laid-out email). The document
 * is the source. W-1 no name, W-2 no submission time, W-3 keep the
 * write-to-us line still hold. A test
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
import { emailEyebrow, emailHighlightPanel, emailPalette, emailPanelLabel, wrapInBrandedTemplate } from './base-template';

/** The two languages with an approved text (OQ-B11). */
export const ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES = ['en', 'he'] as const;
export type IssueReportAcknowledgementLanguage = (typeof ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES)[number];

export interface IssueReportAcknowledgementCopy {
  /** Holds `{reference}`. */
  subject: string;
  /** The small label above the heading. */
  eyebrow: string;
  heading: string;
  intro: string;
  /** The label in the reference panel, and the line under the reference. */
  referenceLabel: string;
  referenceNote: string;
  /** "What happens next" and its steps, in order. */
  nextHeading: string;
  steps: readonly string[];
  /** Holds `{supportEmail}`. */
  writeToUs: string;
  /** The sign-off's lines. */
  signOff: readonly string[];
}

/** The placeholders of the approved text. */
export const ISSUE_REPORT_ACKNOWLEDGEMENT_PLACEHOLDERS = {
  reference: '{reference}',
  supportEmail: '{supportEmail}',
} as const;

/**
 * The text (BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md §2, §3).
 * Changed 2026-12-11 (Offir): a clearer subject without the dash, and a laid
 * out email (heading, reference panel, next steps) in place of six paragraphs.
 * Keep it in step with that document.
 */
export const ISSUE_REPORT_ACKNOWLEDGEMENT_COPY: Readonly<Record<IssueReportAcknowledgementLanguage, IssueReportAcknowledgementCopy>> = {
  en: {
    subject: 'We got your report ({reference})',
    eyebrow: 'Report received',
    heading: 'Thanks for your report',
    intro: 'We have received it, and our team will look into it.',
    referenceLabel: 'Your reference number',
    referenceNote: 'Mention it whenever you write to us about this report.',
    nextHeading: 'What happens next',
    steps: [
      'Our team reviews your report.',
      'If we need more details, we will reply to this email.',
      'Want to add something? Just reply to this email. It goes straight to our support team.',
    ],
    writeToUs: 'You can also write to us at {supportEmail}.',
    signOff: ['Thanks,', 'The support team'],
  },
  he: {
    subject: 'קיבלנו את הדיווח שלך ({reference})',
    eyebrow: 'הדיווח התקבל',
    heading: 'תודה על הדיווח',
    intro: 'קיבלנו אותו, והצוות שלנו יבדוק אותו.',
    referenceLabel: 'מספר הדיווח',
    referenceNote: 'כדאי לציין אותו בכל פנייה אלינו בנושא.',
    nextHeading: 'מה הלאה',
    steps: [
      'הצוות שלנו בודק את הדיווח.',
      'אם נצטרך פרטים נוספים, נשיב למייל הזה.',
      'רוצים להוסיף משהו? אפשר פשוט להשיב למייל הזה, והתשובה תגיע ישירות לצוות התמיכה.',
    ],
    writeToUs: 'אפשר גם לכתוב לנו לכתובת {supportEmail}.',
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
  const startSide = isRtl ? 'right' : 'left';

  // Layout (2026-12-11): label, heading, one line, the reference in a panel
  // (easy to find and copy), numbered next steps, the write-to-us line, sign-off.
  const stepsHtml = copy.steps
    .map(
      (step, i) => `
        <tr>
          <td valign="top" style="width: 28px; padding: 0 0 10px; text-align: ${startSide};">
            <span style="display: inline-block; width: 22px; height: 22px; line-height: 22px; border-radius: 11px; background-color: ${palette.brand}; color: ${palette.onBrand}; font-size: 12px; font-weight: 700; text-align: center;">${i + 1}</span>
          </td>
          <td valign="top" style="padding: 1px 0 10px; font-size: 15px; line-height: 1.5; color: ${palette.ink}; text-align: ${align};">${htmlOf(step)}</td>
        </tr>`,
    )
    .join('');

  const content = `
    <div dir="${dir}" style="text-align: ${align};">
      ${emailEyebrow(escapeHtml(copy.eyebrow), branding)}
      <h1 style="margin: 0 0 8px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${palette.ink};">${escapeHtml(copy.heading)}</h1>
      <p style="${paragraph} color: ${palette.inkMuted};">${escapeHtml(copy.intro)}</p>
      ${emailHighlightPanel(
        `${emailPanelLabel(escapeHtml(copy.referenceLabel), branding)}
         <p style="margin: 0 0 6px; font-size: 24px; font-weight: 700; letter-spacing: 0.04em; color: ${palette.ink};">${isolateHtml(data.reference)}</p>
         <p style="margin: 0; font-size: 13px; line-height: 1.5; color: ${palette.inkMuted};">${escapeHtml(copy.referenceNote)}</p>`,
        branding,
      )}
      <p style="margin: 0 0 12px; font-size: 16px; font-weight: 700; color: ${palette.ink};">${escapeHtml(copy.nextHeading)}</p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" dir="${dir}" style="margin: 0 0 12px;">${stepsHtml}</table>
      <p style="${paragraph} color: ${palette.inkMuted};">${htmlOf(copy.writeToUs)}</p>
      <p style="margin: 8px 0 0; font-size: 15px; line-height: 1.6; color: ${palette.ink};">${copy.signOff.map((line) => escapeHtml(line)).join('<br>')}</p>
    </div>
  `;

  const text = [
    copy.heading,
    '',
    copy.intro,
    '',
    `${copy.referenceLabel}: ${isolateText(data.reference)}`,
    copy.referenceNote,
    '',
    `${copy.nextHeading}:`,
    ...copy.steps.map((step, i) => `${i + 1}. ${textOf(step)}`),
    '',
    textOf(copy.writeToUs),
    '',
    ...copy.signOff,
  ].join(LF);

  return { subject, html: wrapInBrandedTemplate(content, branding), text };
}

/**
 * The "We got it" acknowledgement of a problem report (Business OS issue
 * reporting slice 1.4b; workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md
 * §7, §15.2 T-1 to T-8; requirement CR-7, CR-13, CR-17, OQ-B11).
 *
 * Pure render tests, plus the drift guard against the approved template
 * document (T-3). Nothing here touches the network: the template imports no
 * repository, and `@/lib/supabaseServer` is mocked for safety.
 *
 * No backslash escape appears in this file: code points and line breaks are
 * built with String.fromCharCode.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISSUE_REPORT_ACKNOWLEDGEMENT_COPY as COPY,
  ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES,
  issueReportAcknowledgementLanguageFor,
  renderIssueReportAcknowledgementEmail,
  type IssueReportAcknowledgementLanguage,
} from '../issue-report-acknowledgement';
import { PLATFORM_EMAIL_NAME } from '@/lib/email/platformBranding';

const ch = (code: number) => String.fromCharCode(code);
const LF = ch(10);
const CR = ch(13);
const FSI = ch(0x2068);
const PDI = ch(0x2069);

const REFERENCE = 'R-7K3M9Q2X';
const SUPPORT = 'help-desk@example.test';
const ROOT = join(__dirname, '..', '..', '..', '..');
const DOC = 'docs/requirements/BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md';
const SOURCE = 'lib/email/templates/issue-report-acknowledgement.ts';

const render = (language: IssueReportAcknowledgementLanguage, overrides: Partial<{ reference: string; supportEmail: string }> = {}) =>
  renderIssueReportAcknowledgementEmail({ reference: REFERENCE, supportEmail: SUPPORT, language, ...overrides });

const ORIGINAL_APP_URL = process.env.NEXT_PUBLIC_APP_URL;
afterEach(() => {
  if (ORIGINAL_APP_URL === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = ORIGINAL_APP_URL;
});

/** The ```text blocks of one section of the template document, carriage returns removed (a Windows checkout). */
function docBlocks(startHeading: string, endHeading: string): string[] {
  const doc = readFileSync(join(ROOT, DOC), 'utf8').split(CR).join('');
  const start = doc.indexOf(startHeading);
  const end = doc.indexOf(endHeading, start + 1);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const section = doc.slice(start, end);
  const fence = '```';
  const blocks: string[] = [];
  let at = section.indexOf(`${fence}text${LF}`);
  while (at >= 0) {
    const open = at + `${fence}text${LF}`.length;
    const close = section.indexOf(`${LF}${fence}`, open);
    blocks.push(section.slice(open, close));
    at = section.indexOf(`${fence}text${LF}`, close + 1);
  }
  return blocks;
}

/** Every line of the copy of one language, for the word and digit checks. */
function allCopy(language: IssueReportAcknowledgementLanguage): string[] {
  const c = COPY[language];
  return [c.subject, c.eyebrow, c.heading, c.intro, c.referenceLabel, c.referenceNote, c.nextHeading, ...c.steps, c.writeToUs, ...c.signOff];
}

/**
 * The approved text with the two values filled in, as a reader sees it
 * (isolates in Hebrew). Changed 2026-12-11 (Offir): the laid-out shape, in the
 * order the text part prints it.
 */
function expectedText(language: IssueReportAcknowledgementLanguage): { subject: string; text: string } {
  const iso = (value: string) => (language === 'he' ? `${FSI}${value}${PDI}` : value);
  const fill = (line: string) => line.split('{reference}').join(iso(REFERENCE)).split('{supportEmail}').join(iso(SUPPORT));
  const c = COPY[language];
  const text = [
    c.heading,
    '',
    c.intro,
    '',
    `${c.referenceLabel}: ${iso(REFERENCE)}`,
    c.referenceNote,
    '',
    `${c.nextHeading}:`,
    ...c.steps.map((step, i) => `${i + 1}. ${fill(step)}`),
    '',
    fill(c.writeToUs),
    '',
    ...c.signOff,
  ].join(LF);
  return { subject: fill(c.subject), text };
}

describe('T-3: the copy constant is the approved document, word for word (drift guard)', () => {
  it.each([
    ['en', '## 2. English', '## 3. Hebrew'],
    ['he', '## 3. Hebrew', '## 4. Rules Applied'],
  ] as const)('%s: every field equals the document text block, in order (changed 2026-12-11, Offir)', (language, from, to) => {
    const blocks = docBlocks(from, to);
    // Subject, eyebrow, heading, intro, reference label, reference note, next heading, steps, write to us, sign-off.
    expect(blocks).toHaveLength(10);
    const c = COPY[language];
    expect([
      c.subject,
      c.eyebrow,
      c.heading,
      c.intro,
      c.referenceLabel,
      c.referenceNote,
      c.nextHeading,
      c.steps.join(LF),
      c.writeToUs,
      c.signOff.join(LF),
    ]).toEqual(blocks);
    expect(c.steps).toHaveLength(3);
  });

  it('negative control: one changed character in the copy no longer equals the document', () => {
    const blocks = docBlocks('## 2. English', '## 3. Hebrew');
    expect(COPY.en.intro.replace('received', 'recieved')).not.toBe(blocks[3]);
  });

  it('exactly two languages have an approved text', () => {
    expect([...ISSUE_REPORT_ACKNOWLEDGEMENT_LANGUAGES]).toEqual(['en', 'he']);
    expect(Object.keys(COPY).sort()).toEqual(['en', 'he']);
  });
});

describe('T-1: English', () => {
  it('subject, text part and HTML carry the approved English text with the values filled in, no isolates', () => {
    const email = render('en');
    const want = expectedText('en');
    expect(email.subject).toBe(want.subject);
    // Changed 2026-12-11 (Offir): no dash in the subject.
    expect(email.subject).toBe(`We got your report (${REFERENCE})`);
    expect(email.subject).not.toContain('–');
    expect(email.text).toBe(want.text);
    expect(email.text).toContain(`You can also write to us at ${SUPPORT}.`);
    expect(email.html).toContain('lang="en"');
    expect(email.html).toContain('dir="ltr"');
    expect(email.html).not.toContain('dir="rtl"');
    // QA-3 (1.4b): the content div itself is left to right and left-aligned.
    expect(email.html).toContain('<div dir="ltr" style="text-align: left;">');
    expect(email.html).not.toContain('<div dir="rtl" style="text-align: right;">');
    expect(email.html).not.toContain('<bdi>');
    for (const text of [email.subject, email.text, email.html]) {
      expect(text).not.toContain(FSI);
      expect(text).not.toContain(PDI);
    }
    for (const line of allCopy('en').filter((l) => !l.includes('{'))) expect(email.html).toContain(line);
    expect(email.html).toContain(`<p style="margin: 8px 0 0; font-size: 15px; line-height: 1.6; color:`);
    expect(email.html).toContain('Thanks,<br>The support team');
    // The laid-out shape (2026-12-11): the steps are numbered 1 to 3 and the reference sits in its panel.
    for (const n of ['1', '2', '3']) expect(email.html).toContain(`>${n}</span>`);
    expect(email.html.indexOf(COPY.en.referenceLabel)).toBeLessThan(email.html.indexOf(REFERENCE));
    expect(email.html.indexOf(COPY.en.nextHeading)).toBeGreaterThan(email.html.indexOf(REFERENCE));
  });
});

describe('T-2: Hebrew', () => {
  it('lang he, dir rtl; reference and address in <bdi> in HTML and between U+2068 and U+2069 in the text and subject', () => {
    const email = render('he');
    const want = expectedText('he');
    expect(email.subject).toBe(want.subject);
    expect(email.subject).toBe(`קיבלנו את הדיווח שלך (${FSI}${REFERENCE}${PDI})`);
    expect(email.text).toBe(want.text);
    expect(email.html).toContain('lang="he"');
    expect(email.html).toContain('dir="rtl"');
    // QA-3 (1.4b): the content div itself is right to left and right-aligned, not only the wrapper's <html>.
    expect(email.html).toContain('<div dir="rtl" style="text-align: right;">');
    expect(email.html).not.toContain('<div dir="ltr" style="text-align: left;">');
    expect(email.html).toContain(`<bdi>${REFERENCE}</bdi>`);
    expect(email.html).toContain(`<bdi>${SUPPORT}</bdi>`);
    expect(email.text).toContain(`${FSI}${SUPPORT}${PDI}`);
    // Every reference in the text part is isolated.
    expect(email.text.split(REFERENCE).length - 1).toBe(email.text.split(`${FSI}${REFERENCE}${PDI}`).length - 1);
    expect(email.html).toContain('תודה,<br>צוות התמיכה');
  });
});

describe('T-4: escaping (CR-17, SR-10)', () => {
  it.each(['en', 'he'] as const)('%s: an address with <, & and a quote is escaped once in the HTML', (language) => {
    const odd = `a<b&"c'@example.test`;
    const email = render(language, { supportEmail: odd });
    expect(email.html).toContain('a&lt;b&amp;&quot;c&#39;@example.test');
    expect(email.html).not.toContain(odd);
    expect(email.html).not.toContain('&amp;amp;');
    expect(email.html).not.toContain('&amp;lt;');
  });
});

describe('T-5: the subject (CR-7, SR-9)', () => {
  it.each(['en', 'he'] as const)('%s: only the fixed words and the reference; nothing else', (language) => {
    const email = render(language, { supportEmail: 'unique-address-sentinel@example.test' });
    // QA S-3: the subject wraps the reference, `We got your report ({reference})`.
    expect(email.subject.split(FSI).join('').split(PDI).join('')).toBe(COPY[language].subject.split('{reference}').join(REFERENCE));
    expect(email.subject).not.toContain('unique-address-sentinel');
    expect(email.subject.length).toBeLessThanOrEqual(50);
  });

  it.each(['', 'R-123', 'R-7K3M9Q2XX', 'r-7k3m9q2x', 'R-7K3M9Q2I', '<script>'])('a malformed reference %p throws a fixed error', (reference) => {
    expect(() => render('en', { reference })).toThrow('Issue report acknowledgement email: invalid reference');
  });

  it('an unknown language and an empty support address throw fixed errors that carry no value', () => {
    expect(() => renderIssueReportAcknowledgementEmail({ reference: REFERENCE, supportEmail: SUPPORT, language: 'es' as IssueReportAcknowledgementLanguage })).toThrow(
      'Issue report acknowledgement email: invalid language'
    );
    expect(() => render('en', { supportEmail: '  ' })).toThrow('Issue report acknowledgement email: invalid support address');
  });
});

describe('T-6: deterministic', () => {
  it.each(['en', 'he'] as const)('%s: two renders of the same input are byte-equal, with the clock and Math.random moved', (language) => {
    const first = render(language);
    const realNow = Date.now;
    const realRandom = Math.random;
    try {
      Date.now = () => 0;
      Math.random = () => 0.5;
      expect(render(language)).toEqual(first);
    } finally {
      Date.now = realNow;
      Math.random = realRandom;
    }
  });
});

describe('T-7: no promises (CR-13)', () => {
  const FORBIDDEN = ['fix', 'refund', 'credit', 'compensat', 'guarantee', 'promise', 'soon', 'within', 'hour', 'day', 'week', 'bug', 'feature'];

  it.each(['en', 'he'] as const)('%s: no digit and no date in the copy', (language) => {
    const all = allCopy(language).join(LF);
    for (let i = 0; i < all.length; i += 1) {
      const code = all.charCodeAt(i);
      expect(code >= 48 && code <= 57).toBe(false);
    }
  });

  it('English: none of the forbidden words', () => {
    const all = allCopy('en').join(' ').toLowerCase();
    for (const word of FORBIDDEN) expect(all).not.toContain(word);
  });

  it('Hebrew: no promise of a fix, refund, credit or timing', () => {
    const all = allCopy('he').join(' ');
    for (const word of ['תיקון', 'נתקן', 'החזר', 'זיכוי', 'פיצוי', 'בקרוב', 'תוך', 'שעות', 'ימים', 'מבטיח']) expect(all).not.toContain(word);
  });

  it('a digit only ever appears in the rendered output through the reference and the step numbers', () => {
    const email = render('en');
    // The steps are numbered 1. 2. 3. in the text part (2026-12-11 layout); nothing else carries a digit.
    const withoutReference = email.text.split(REFERENCE).join('').split(`${LF}1. `).join(LF).split(`${LF}2. `).join(LF).split(`${LF}3. `).join(LF);
    for (let i = 0; i < withoutReference.length; i += 1) {
      const code = withoutReference.charCodeAt(i);
      expect(code >= 48 && code <= 57).toBe(false);
    }
  });
});

describe('platform branding (CR-17)', () => {
  it('the platform name, never a business; no link of any kind in the text part', () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const email = render('en');
    expect(email.html).toContain(PLATFORM_EMAIL_NAME);
    expect(email.html).not.toContain('href=');
    expect(email.text).not.toContain('http');
  });
});

describe('the language mapping (D-6, Q-B2)', () => {
  it('he is Hebrew; en and es are English', () => {
    expect(issueReportAcknowledgementLanguageFor('he')).toBe('he');
    expect(issueReportAcknowledgementLanguageFor('en')).toBe('en');
    expect(issueReportAcknowledgementLanguageFor('es')).toBe('en');
  });
});

describe('T-8: the source', () => {
  const source = readFileSync(join(ROOT, SOURCE), 'utf8');

  it('no backslash, no code-default name, no supportContact import, no ownerUserId, no clock or random value', () => {
    expect(source.includes(ch(92))).toBe(false);
    for (const banned of ['DEFAULT_SUPPORT_EMAIL', 'supportContact', 'ownerUserId', 'Date.now', 'new Date(', 'Math.random', 'process.env']) {
      expect(source).not.toContain(banned);
    }
  });

  it('negative control: the scan sees a planted backslash and a planted default name', () => {
    const planted = `${source}${LF}// ${ch(92)}u2068 DEFAULT_SUPPORT_EMAIL`;
    expect(planted.includes(ch(92))).toBe(true);
    expect(planted).toContain('DEFAULT_SUPPORT_EMAIL');
  });
});

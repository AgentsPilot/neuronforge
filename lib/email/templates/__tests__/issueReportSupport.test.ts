/**
 * The support email of a problem report (Business OS issue reporting slice
 * 1.3b; workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §14, §18.4
 * E-1 to E-8; SA RC-3, RC-4, Q6, Q7).
 *
 * Pure render tests. The transport module is imported by the template for its
 * `.invalid` check only; its repository imports reach a mocked
 * `@/lib/supabaseServer`, so nothing touches the network.
 *
 * No backslash escape appears in this file: code points and line breaks are
 * built with String.fromCodePoint / String.fromCharCode.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISSUE_REPORT_SUPPORT_COPY as COPY,
  buildIssueReportSupportSubject,
  formatIssueReportTime,
  issueReportAccountEmailState,
  renderIssueReportSupportEmail,
  type IssueReportSupportEmailData,
  type IssueReportSupportEmailReport,
} from '../issue-report-support';
import { PLATFORM_EMAIL_NAME } from '@/lib/email/platformBranding';

const cp = (...codePoints: number[]) => String.fromCodePoint(...codePoints);
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

const USER_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const LOGIN = 'owner@customer.example';
const MESSAGE = 'The invoice total is wrong when I add a discount';
const PAGE = '/business-os/money/invoices/:id';

function report(overrides: Partial<IssueReportSupportEmailReport> = {}): IssueReportSupportEmailReport {
  return {
    reference: 'R-7K3M9Q2X',
    user_id: USER_ID,
    page: PAGE,
    area: 'payments',
    environment: 'staging',
    category_hint: 'bug',
    created_at: '2026-11-29T09:05:41.123456+00:00',
    message: MESSAGE,
    ...overrides,
  };
}

const render = (overrides: Partial<IssueReportSupportEmailReport> = {}, accountEmail: string | null = LOGIN) =>
  renderIssueReportSupportEmail({ report: report(overrides), accountEmail });

const ORIGINAL_APP_URL = process.env.NEXT_PUBLIC_APP_URL;
afterEach(() => {
  if (ORIGINAL_APP_URL === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = ORIGINAL_APP_URL;
});

describe('E-1 the subject (CR-7, SR-9)', () => {
  const PATTERN = /^Problem report R-[0-9A-HJKMNP-TV-Z]{8}( [(](bug|support|feature)[)])?$/;

  it.each([
    ['bug', 'Problem report R-7K3M9Q2X (bug)'],
    ['support', 'Problem report R-7K3M9Q2X (support)'],
    ['feature', 'Problem report R-7K3M9Q2X (feature)'],
    [null, 'Problem report R-7K3M9Q2X'],
  ] as const)('hint %p: %s', (hint, expected) => {
    const { subject } = render({ category_hint: hint });
    expect(subject).toBe(expected);
    expect(subject).toMatch(PATTERN);
  });

  it('a message, page or email never reaches it, and it fits the 50 characters the transport logs', () => {
    const { subject } = render({ message: 'SENTINEL-MESSAGE text', page: '/SENTINEL-PAGE' }, 'sentinel@customer.example');
    expect(subject).not.toContain('SENTINEL');
    expect(subject).not.toContain('@');
    expect(subject.length).toBeLessThanOrEqual(50);
  });

  it('the subject builder takes only the reference and the hint, and refuses anything else', () => {
    expect(buildIssueReportSupportSubject.length).toBe(2);
    expect(() => buildIssueReportSupportSubject('R-7K3M9Q2X <b>', null)).toThrow('invalid reference');
    expect(() => buildIssueReportSupportSubject('owner@customer.example', null)).toThrow('invalid reference');
    expect(() => buildIssueReportSupportSubject('R-7K3M9Q2X', 'urgent' as never)).toThrow('invalid category hint');
  });

  it('a thrown error never carries a value of the report', () => {
    try {
      render({ reference: 'SENTINEL-REF' });
      throw new Error('expected a throw');
    } catch (err) {
      expect((err as Error).message).toBe('Issue report support email: invalid reference');
    }
  });
});

describe('E-2 every row, and owner text escaped (CR-17, SR-10)', () => {
  it('every row of §14.3 is present in the HTML and the text', () => {
    const { html, text } = render();
    for (const label of Object.values(COPY.labels)) {
      expect([label, html.includes(label)]).toEqual([label, true]);
      expect([label, text.includes(`${label}:`)]).toEqual([label, true]);
    }
    expect(text).toContain('Reference: R-7K3M9Q2X');
    expect(text).toContain(`Account ID: ${USER_ID}`);
    expect(text).toContain(`Account email: ${LOGIN}`);
    expect(text).toContain(`Page: ${PAGE}`);
    expect(text).toContain('Area: payments');
    expect(text).toContain('Environment: staging');
    expect(text).toContain('Category hint: bug');
    expect(text).toContain('Time: 2026-11-29 09:05 UTC');
    expect(text).toContain(MESSAGE);
    expect(html).toContain(USER_ID);
    expect(html).toContain(LOGIN);
    expect(html).toContain('2026-11-29 09:05 UTC');
  });

  it('no area reads Not mapped; no hint reads None', () => {
    const { html, text } = render({ area: null, category_hint: null });
    expect(text).toContain('Area: Not mapped');
    expect(text).toContain('Category hint: None');
    expect(html).toContain('Not mapped');
    expect(html).toContain('None');
  });

  it('<script>, quotes and & in the message, page and email come out escaped in the HTML', () => {
    const hostile = `<script>alert("x")</script> & 'q'`;
    const { html } = render({ message: hostile, page: `/a/<script>"&'` }, `x"<script>&'@customer.example`);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;');
    expect(html).toContain('/a/&lt;script&gt;&quot;&amp;&#39;');
    expect(html).toContain('x&quot;&lt;script&gt;&amp;&#39;@customer.example');
  });

  it('the message keeps its line breaks (LF, CRLF and CR) as <br> in the HTML and as lines in the text', () => {
    const message = `one${LF}two${CR}${LF}three${CR}four`;
    const { html, text } = render({ message });
    expect(html).toContain('one<br>two<br>three<br>four');
    expect(text).toContain(`one${LF}two${LF}three${LF}four`);
    expect(text).not.toContain(CR);
  });
});

describe('E-3 the page encoding (EC-1, §14.4)', () => {
  const RAW = [0x85, 0x9b, 0x2028, 0x2029, 0x202e, 0x2066, 0xfeff];

  it('each code point renders as its [U+XXXX] marker in the HTML and the text, and the raw one appears nowhere', () => {
    const page = `/business-os/${RAW.map((c) => `x${cp(c)}`).join('')}y`;
    const { html, text } = render({ page });
    const expected = '/business-os/x[U+0085]x[U+009B]x[U+2028]x[U+2029]x[U+202E]x[U+2066]x[U+FEFF]y';
    expect(text).toContain(`Page: ${expected}`);
    expect(html).toContain(`<bdi dir="ltr">${expected}</bdi>`);
    for (const c of RAW) {
      expect([c.toString(16), html.includes(cp(c))]).toEqual([c.toString(16), false]);
      expect([c.toString(16), text.includes(cp(c))]).toEqual([c.toString(16), false]);
    }
  });
});

describe('E-4 the message isolate', () => {
  it('sits in a dir="auto" isolate, and a U+202E inside it is closed by the isolate', () => {
    const RLO = cp(0x202e);
    const { html } = render({ message: `before ${RLO}reversed${LF}after` });
    const start = html.indexOf('<bdi dir="auto">');
    expect(start).toBeGreaterThan(0);
    const override = html.indexOf(RLO, start);
    const close = html.indexOf('</bdi>', start);
    expect(override).toBeGreaterThan(start);
    expect(close).toBeGreaterThan(override);
    // The override is the message's own: it is kept (the message keeps its characters).
    expect(html.slice(start, close)).toBe(`<bdi dir="auto">before ${RLO}reversed<br>after`);
  });

  it('a Hebrew message with right-to-left marks is shown as written', () => {
    const hebrew = `${cp(0x05d4, 0x05d7, 0x05e9, 0x05d1, 0x05d5, 0x05df)} ${cp(0x200f)}INV-42${cp(0x200f)}`;
    const { html, text } = render({ message: hebrew });
    expect(html).toContain(hebrew);
    expect(text).toContain(hebrew);
  });
});

describe('E-5 platform branding', () => {
  it('the name is the platform name, never a business; the wordmark only when the app address is configured', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.platform.example';
    const { html } = render();
    expect(PLATFORM_EMAIL_NAME).toBe('AgentPilot');
    expect(html).toContain(`alt="${PLATFORM_EMAIL_NAME}"`);
    expect(html).toContain('https://app.platform.example/images/brand/wordmark.png');
    delete process.env.NEXT_PUBLIC_APP_URL;
    const plain = render().html;
    expect(plain).toContain(PLATFORM_EMAIL_NAME);
    expect(plain).not.toContain('<img');
  });
});

describe('E-6 no link of any kind', () => {
  it('no href and no URL scheme anywhere in the HTML or the text', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.platform.example';
    for (const email of [render(), render({}, null), render({}, 'deleted-1@deleted.invalid')]) {
      expect(email.html).not.toContain('href');
      expect(email.html).not.toContain('<a ');
      expect(email.text).not.toContain('http');
    }
  });
});

describe('E-7 the account email wording (OQ-S10, SA Q7, RC-3)', () => {
  it('a usable email: shown, with the reply line', () => {
    const { html, text } = render();
    expect(text).toContain(`Account email: ${LOGIN}`);
    expect(text).toContain(COPY.replyLine);
    expect(html).toContain(COPY.replyLine);
    expect(text).not.toContain(COPY.noEmail);
    expect(text).not.toContain(COPY.closedAccount);
  });

  it.each([null, '', '   '])('no email (%p): the no-email wording, no reply line', (email) => {
    const { html, text } = render({}, email);
    expect(COPY.noEmail).toBe('No email address on record. Reply by email is not possible; reach the customer in the app.');
    expect(text).toContain(`Account email: ${COPY.noEmail}`);
    expect(html).toContain(COPY.noEmail);
    expect(text).not.toContain(COPY.replyLine);
    expect(html).not.toContain(COPY.replyLine);
    expect(text).not.toContain(COPY.closedAccount);
  });

  it.each(['deleted-ab12@deleted.invalid', 'X@Something.INVALID'])('a closed account placeholder (%s): the closed wording, no reply line, the placeholder not shown', (email) => {
    const { html, text } = render({}, email);
    expect(COPY.closedAccount).toBe('Account closed, or no email address on record');
    expect(text).toContain(`Account email: ${COPY.closedAccount}`);
    expect(html).toContain(COPY.closedAccount);
    expect(text).not.toContain(COPY.replyLine);
    expect(html).not.toContain(COPY.replyLine);
    expect(text).not.toContain(email);
    expect(html).not.toContain(email);
  });

  it('issueReportAccountEmailState tells the three apart', () => {
    expect(issueReportAccountEmailState(LOGIN)).toEqual({ kind: 'usable', address: LOGIN });
    expect(issueReportAccountEmailState(` ${LOGIN} `)).toEqual({ kind: 'usable', address: LOGIN });
    expect(issueReportAccountEmailState(null)).toEqual({ kind: 'none' });
    expect(issueReportAccountEmailState('')).toEqual({ kind: 'none' });
    expect(issueReportAccountEmailState('a@deleted.invalid')).toEqual({ kind: 'closed' });
  });
});

describe('E-8 deterministic (RC-4)', () => {
  const data: IssueReportSupportEmailData = { report: report(), accountEmail: LOGIN };

  it('two renders of the same input are byte-equal, HTML, text and subject', () => {
    const a = renderIssueReportSupportEmail(data);
    const b = renderIssueReportSupportEmail(data);
    expect(b.html).toBe(a.html);
    expect(b.text).toBe(a.text);
    expect(b.subject).toBe(a.subject);
  });

  it('the clock and the random source never reach the output', () => {
    const a = renderIssueReportSupportEmail(data);
    const random = jest.spyOn(Math, 'random').mockReturnValue(0.123456);
    jest.useFakeTimers().setSystemTime(new Date('2031-01-01T00:00:00Z'));
    try {
      const b = renderIssueReportSupportEmail(data);
      expect(b).toEqual(a);
      expect(b.html).not.toContain('2031');
    } finally {
      jest.useRealTimers();
      random.mockRestore();
    }
  });

  it('the time is the stored created_at, in UTC, and a bad value throws instead of falling back to now', () => {
    expect(formatIssueReportTime('2026-11-29T23:59:59.999Z')).toBe('2026-11-29 23:59 UTC');
    expect(formatIssueReportTime('2026-11-30T01:30:00+02:00')).toBe('2026-11-29 23:30 UTC');
    expect(() => formatIssueReportTime('not a time')).toThrow('Issue report support email: invalid time');
  });

  it('the source reads no clock, no random value and no attempt number', () => {
    const source = readFileSync(join(__dirname, '..', 'issue-report-support.ts'), 'utf8');
    const code = source
      .split(LF)
      .filter((line) => !line.trimStart().startsWith('*') && !line.trimStart().startsWith('/*') && !line.trimStart().startsWith('//'))
      .join(LF);
    expect(code).not.toMatch(/Date[.]now|new Date[(][)]|Math[.]random|randomUUID|getRandomValues|attempt/);
    expect(source.includes(String.fromCharCode(92))).toBe(false);
  });
});

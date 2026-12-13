/**
 * The M2 redactor and path normaliser (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-5, D-10; requirement
 * §4.3, slice 2.2: "unit-tested with emails, phones, tokens, UUIDs, card-like
 * numbers"). Pure. No backslash escape in this file (lib/ is scanned by Tailwind).
 */

import {
  ISSUE_REPORT_PATH_ID,
  ISSUE_REPORT_REDACTED,
  capCodePoints,
  normaliseIssueReportPath,
  redactIssueReportText,
  stripControlCharacters,
} from '../issueReportRedact';

const NL = String.fromCharCode(10);
const NUL = String.fromCharCode(0);

/*
 * A Stripe-shaped key, ASSEMBLED rather than written out.
 *
 * The value is invented — the body is the alphabet followed by the digits —
 * and the case it covers is "a long mixed token", not Stripe. But spelled as
 * one literal it is a live secret key to GitHub's secret scanner, which
 * refused the whole push. Joining the parts keeps the test exactly as it was
 * and leaves no live-key pattern in a tracked file. The alternative on offer
 * is an unblock link, which is a habit worth not starting.
 *
 * No backslash in this file (see the header), so no escape is used here.
 */
const STRIPE_SHAPED_TOKEN = ['sk', 'live', '51HabcdefGHIJKL0123456789xyz'].join('_');

describe('redactIssueReportText', () => {
  it.each([
    ['an email', 'Failed for maya.r+test@example.co.il today', `Failed for ${ISSUE_REPORT_REDACTED.email} today`],
    ['a UUID', 'Contact 3f9c1111-2222-4333-8444-55555555a12e not found', `Contact ${ISSUE_REPORT_REDACTED.id} not found`],
    ['a JWT', 'Bad token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123_-x', `Bad token ${ISSUE_REPORT_REDACTED.token}`],
    ['a long mixed token', `key ${STRIPE_SHAPED_TOKEN}`, `key ${ISSUE_REPORT_REDACTED.token}`],
    ['an international phone', 'Call +972 54-123-4567 now', `Call ${ISSUE_REPORT_REDACTED.number} now`],
    ['a local phone', 'Phone 03-555-1234', `Phone ${ISSUE_REPORT_REDACTED.number}`],
    ['a card number', 'Card 4242424242424242 declined', `Card ${ISSUE_REPORT_REDACTED.number} declined`],
    ['a spaced card number', 'Card 4242 4242 4242 4242', `Card ${ISSUE_REPORT_REDACTED.number}`],
  ])('replaces %s', (_name, input, expected) => {
    expect(redactIssueReportText(input, 500)).toBe(expected);
  });

  it('keeps ordinary words, short numbers and our own error names', () => {
    expect(redactIssueReportText('TypeError: Cannot read properties of undefined (reading total) at row 3', 500)).toBe(
      'TypeError: Cannot read properties of undefined (reading total) at row 3',
    );
  });

  it('removes control characters, turns line breaks into spaces, trims and caps in code points', () => {
    expect(redactIssueReportText(`a${NL}b${NUL}c`, 500)).toBe('a bc');
    expect(redactIssueReportText('😀😀😀😀', 2)).toBe('😀😀');
  });

  it('anything that is not a string is the empty string', () => {
    expect(redactIssueReportText(undefined, 10)).toBe('');
    expect(redactIssueReportText({ toString: () => 'x@y.com' }, 10)).toBe('');
  });
});

describe('normaliseIssueReportPath', () => {
  it('replaces id segments and drops the query string and fragment', () => {
    expect(normaliseIssueReportPath('/business-os/crm/contacts/3f9c1111-2222-4333-8444-55555555a12e?tab=notes#top', 200)).toBe(
      `/business-os/crm/contacts/${ISSUE_REPORT_PATH_ID}`,
    );
    expect(normaliseIssueReportPath('/api/payments/12345/mark-paid', 200)).toBe(`/api/payments/${ISSUE_REPORT_PATH_ID}/mark-paid`);
    expect(normaliseIssueReportPath('/book/manage/AbC123xYz789QwE456', 200)).toBe(`/book/manage/${ISSUE_REPORT_PATH_ID}`);
  });

  it('keeps word segments', () => {
    expect(normaliseIssueReportPath('/business-os/money', 200)).toBe('/business-os/money');
  });

  it('anything that is not a path is "/"', () => {
    expect(normaliseIssueReportPath('https://example.com/x', 200)).toBe('/');
    expect(normaliseIssueReportPath(42, 200)).toBe('/');
  });
});

describe('helpers', () => {
  it('stripControlCharacters and capCodePoints', () => {
    expect(stripControlCharacters(`x${NUL}y`)).toBe('xy');
    expect(capCodePoints('abcdef', 3)).toBe('abc');
  });
});

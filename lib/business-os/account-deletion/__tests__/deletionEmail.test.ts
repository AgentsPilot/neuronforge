/**
 * The confirmation email after a self-delete (data export DE-10b.2, workplan
 * §2.8, §4.1).
 *
 * SUPPORT_EMAIL_CONFIG U-5: the support address is a required argument, and
 * the email carries exactly the address it is given. Reserved example domains
 * only.
 */

import fs from 'fs';
import path from 'path';
import { STATEMENT_LANGUAGES } from '../acknowledgement';
import { buildDeletionEmail } from '../deletionEmail';

const AT = new Date('2026-10-21T09:30:00Z');
const SUPPORT = 'name@team.example';

describe('buildDeletionEmail', () => {
  it.each(STATEMENT_LANGUAGES)('%s: no placeholder is left, and the passed support address is named', (language) => {
    const email = buildDeletionEmail(language, AT, SUPPORT);
    for (const part of [email.subject, email.html, email.text]) expect(part).not.toMatch(/\{[a-z]+\}/);
    expect(email.text).toContain(SUPPORT);
    expect(email.html).toContain(`mailto:${SUPPORT}`);
    expect(email.text).toMatch(/2026/);
  });

  it('U-5 carries whichever address its caller resolved, and takes it as a required third argument', () => {
    const other = buildDeletionEmail('en', AT, 'help@team.example');
    expect(other.text).toContain('help@team.example');
    expect(other.text).not.toContain(SUPPORT);
    expect(buildDeletionEmail.length).toBe(3);
  });

  it('U-5 the builder stays pure: it imports neither the default nor the resolver', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'deletionEmail.ts'), 'utf-8');
    expect(source).not.toContain('supportContact');
    expect(source).not.toContain('supportEmail');
  });

  it('the Hebrew body is right-to-left, the others left-to-right', () => {
    expect(buildDeletionEmail('he', AT, SUPPORT).html).toContain('dir="rtl"');
    expect(buildDeletionEmail('en', AT, SUPPORT).html).toContain('dir="ltr"');
    expect(buildDeletionEmail('es', AT, SUPPORT).html).toContain('dir="ltr"');
  });

  it('interpolates nothing personal: only the date and the support address change the text', () => {
    const a = buildDeletionEmail('en', AT, 'help@example.org');
    const b = buildDeletionEmail('en', new Date('2027-01-02T00:00:00Z'), 'help@example.org');
    expect(a.subject).toBe(b.subject);
    expect(a.text.replace(/on .*?\./, '')).toBe(b.text.replace(/on .*?\./, ''));
    expect(buildDeletionEmail.length).toBeLessThanOrEqual(3);
  });

  it('escapes the support address in HTML', () => {
    expect(buildDeletionEmail('en', AT, 'a"<b>@x.io').html).not.toContain('<b>');
  });
});

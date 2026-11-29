/**
 * The shared support-address check (SUPPORT_EMAIL_CONFIG SE-5, SA C-3, P-1).
 *
 * Reserved example domains only; the default is imported, never retyped.
 */

import fs from 'fs';
import path from 'path';
import {
  DEFAULT_SUPPORT_EMAIL,
  SUPPORT_EMAIL_CONFIG_KEY,
  SUPPORT_EMAIL_MAX_LENGTH,
  parseSupportEmail,
} from '@/lib/business-os/supportContact';

const CONFIGURED = 'name@team.example';

/** A valid address of exactly `length` characters, with DNS labels of 63 or fewer. */
function addressOfLength(length: number): string {
  const domain = `${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.example`;
  const local = 'a'.repeat(length - domain.length - 1);
  return `${local}@${domain}`;
}

describe('parseSupportEmail', () => {
  it('the key is support_email and the default passes its own check', () => {
    expect(SUPPORT_EMAIL_CONFIG_KEY).toBe('support_email');
    expect(parseSupportEmail(DEFAULT_SUPPORT_EMAIL)).toEqual({ ok: true, address: DEFAULT_SUPPORT_EMAIL });
  });

  it('P-1 accepts one bare address as is', () => {
    expect(parseSupportEmail(CONFIGURED)).toEqual({ ok: true, address: CONFIGURED });
    expect(parseSupportEmail('first.last+tag@mail.team.example')).toEqual({
      ok: true,
      address: 'first.last+tag@mail.team.example',
    });
  });

  it('P-2 trims surrounding spaces and tabs, and keeps letter case', () => {
    expect(parseSupportEmail(`  ${CONFIGURED} \n`)).toEqual({ ok: true, address: CONFIGURED });
    expect(parseSupportEmail('\tName@Team.example ')).toEqual({ ok: true, address: 'Name@Team.example' });
  });

  it.each([[''], ['   '], ['\n\t '], [null], [undefined]])('P-3 reads %j as empty', (value) => {
    expect(parseSupportEmail(value)).toEqual({ ok: false, reason: 'empty' });
  });

  it.each([
    ['P-4 a comma list', 'a@team.example, b@team.example'],
    ['P-4 a comma list without a space', 'a@team.example,b@team.example'],
    ['P-4 a semicolon list', 'a@team.example;b@team.example'],
    ['P-5 a display name', 'Team <name@team.example>'],
    ['P-5 angle brackets', '<name@team.example>'],
    ['P-6 inner space', 'name @team.example'],
    ['P-6 a tab', 'name\t@team.example'],
    ['P-6 a line break', 'name@team.example\nother@team.example'],
    ['P-6 a NUL', `name${String.fromCharCode(0)}@team.example`],
    ['P-6 a DEL', `name${String.fromCharCode(127)}@team.example`],
    ['P-7 no at sign', 'team.example'],
    ['P-7 two at signs', 'name@@team.example'],
    ['P-7 two separate at signs', 'name@team@team.example'],
    ['P-7 no domain', 'name@'],
    ['P-7 no local part', '@team.example'],
    ['P-7 a leading dot', '.name@team.example'],
    ['P-7 a trailing dot in the local part', 'name.@team.example'],
    ['P-7 a double dot', 'na..me@team.example'],
    ['P-7 no top-level label', 'name@team'],
    ['P-7 a numeric top-level label', 'name@team.123'],
    ['P-7 a hyphen-edged label', 'name@-team.example'],
    ['P-7 surrounding text', 'mail name@team.example please'],
    ['P-8 a double-encoded string', `"${CONFIGURED}"`],
    ['P-8 an apostrophe', "o'name@team.example"],
    ['P-9 a non-ASCII letter', `n${String.fromCharCode(0xe4)}me@team.example`],
    ['P-9 a zero-width space', `name${String.fromCharCode(0x200b)}@team.example`],
  ])('%s is invalid', (_label, value) => {
    expect(parseSupportEmail(value)).toEqual({ ok: false, reason: 'invalid' });
  });

  it.each([
    ['a number', 42],
    ['a boolean', true],
    ['an array', [CONFIGURED]],
    ['an object', { email: CONFIGURED }],
  ])('P-10 %s is invalid (only a string is accepted)', (_label, value) => {
    expect(parseSupportEmail(value)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('P-11 accepts 254 characters and refuses 255', () => {
    const atLimit = addressOfLength(SUPPORT_EMAIL_MAX_LENGTH);
    const overLimit = addressOfLength(SUPPORT_EMAIL_MAX_LENGTH + 1);
    expect(atLimit).toHaveLength(254);
    expect(overLimit).toHaveLength(255);
    expect(parseSupportEmail(atLimit)).toEqual({ ok: true, address: atLimit });
    expect(parseSupportEmail(overLimit)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('P-12 the source file has no import statement (stays pure, SA OQ-3)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'supportContact.ts'), 'utf-8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
    expect(source).toContain('export function parseSupportEmail');
  });
});

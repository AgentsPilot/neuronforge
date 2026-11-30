/**
 * Issue reporting slice 1.3b: the support email configuration (workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §11.5, §15.1; SA RC-1,
 * RC-2; requirement CR-2, SR-11) and the D-14 source test.
 *
 * The real allow-list check and the real sender reader run against
 * process.env, which each test sets and restores. The transport module is
 * imported for real (no send is made); its repository imports reach a mocked
 * `@/lib/supabaseServer`, so nothing touches the network.
 *
 * No backslash escape appears in this file: characters are built with
 * String.fromCharCode.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import {
  ISSUE_REPORT_SUPPORT_CONFIG_CODES as CODES,
  ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE,
  isSingleBareAddress,
  supportEmailConfig,
} from '@/lib/business-os/issue-reports/issueReportSupportConfig';
import { ENVIRONMENT_CATALOGUE } from '@/lib/admin/environment/catalogue';

const env = process.env as Record<string, string | undefined>;
const NAMES = ['BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL', 'RESEND_FROM_EMAIL', 'EMAIL_RECIPIENT_ALLOWLIST', 'VERCEL_ENV'] as const;
const saved: Record<string, string | undefined> = {};

const SUPPORT = 'support-test@team.example';
const SENDER = 'noreply@platform.example';
const ch = (code: number) => String.fromCharCode(code);
const LF = ch(10);

beforeEach(() => {
  for (const name of NAMES) saved[name] = env[name];
  // A preview deployment: the recipient guard is on, as on Staging today.
  env.VERCEL_ENV = 'preview';
  env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = SUPPORT;
  env.RESEND_FROM_EMAIL = `AgentPilot <${SENDER}>`;
  env.EMAIL_RECIPIENT_ALLOWLIST = SUPPORT;
});

afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete env[name];
    else env[name] = saved[name];
  }
});

describe('supportEmailConfig: ready', () => {
  it('a listed address and a configured sender: ok, the address alone, From is AgentPilot <sender>', () => {
    expect(supportEmailConfig()).toEqual({ ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` });
  });

  it('a bare sender variable works too, and the address is trimmed', () => {
    env.RESEND_FROM_EMAIL = SENDER;
    env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = `  ${SUPPORT}  `;
    expect(supportEmailConfig()).toEqual({ ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` });
  });

  it('a domain entry on the allow-list admits the address', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = '@team.example';
    expect(supportEmailConfig()).toMatchObject({ ok: true, address: SUPPORT });
  });

  it('on the production target with no allow-list variable the guard is off, so the address passes', () => {
    env.VERCEL_ENV = 'production';
    delete env.EMAIL_RECIPIENT_ALLOWLIST;
    expect(supportEmailConfig()).toMatchObject({ ok: true, address: SUPPORT });
  });

  it('reads at call time: a change between two calls is seen by the second', () => {
    expect(supportEmailConfig()).toMatchObject({ ok: true });
    delete env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL;
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_UNSET });
  });
});

describe('supportEmailConfig: not ready, and NO code default (CR-2)', () => {
  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['blank', '   '],
  ])('%s: issue_report_support_address_unset', (_name, value) => {
    if (value === undefined) delete env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL;
    else env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = value;
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_UNSET });
  });

  it.each([
    ['a display name', `Support <${SUPPORT}>`],
    ['two addresses with a comma', `${SUPPORT},other@team.example`],
    ['two addresses with a semicolon', `${SUPPORT};other@team.example`],
    // QA EC-A: one at sign only, so the separator rule itself must refuse these.
    ['a comma with one at sign', 'a,b@team.example'],
    ['a semicolon with one at sign', 'a;b@team.example'],
    ['whitespace inside', 'support test@team.example'],
    ['a tab inside', `support${ch(9)}test@team.example`],
    ['no at sign', 'support.team.example'],
    ['two at signs', 'a@b@team.example'],
    ['nothing before the at sign', '@team.example'],
    ['a domain without a dot', 'support@localhost'],
    ['an empty domain label', 'support@team..example'],
    ['a trailing dot', 'support@team.example.'],
    ['a quoted local part', '"support"@team.example'],
    ['a backslash', `sup${ch(92)}port@team.example`],
    ['a non-ASCII character', `supp${ch(0x5d0)}rt@team.example`],
    ['the reserved invalid domain', 'deleted-ref@deleted.invalid'],
    ['the bare invalid domain', 'x@invalid.invalid'],
  ])('%s: issue_report_support_address_invalid', (_name, value) => {
    env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = value;
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_INVALID });
  });

  it('an address the allow-list refuses: issue_report_support_address_not_allowlisted (RC-2)', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it('the guard on with the allow-list unset refuses too (unset mails nobody)', () => {
    delete env.EMAIL_RECIPIENT_ALLOWLIST;
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it('the production target WITH an allow-list variable applies it (the Staging role today)', () => {
    env.VERCEL_ENV = 'production';
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it.each([
    ['unset', undefined],
    ['blank', '  '],
    ['malformed', 'not an address'],
  ])('sender %s: issue_report_sender_unset, never the transport default sender', (_name, value) => {
    if (value === undefined) delete env.RESEND_FROM_EMAIL;
    else env.RESEND_FROM_EMAIL = value;
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.SENDER_UNSET });
  });

  it('the address is checked before the sender: both missing reads as the address', () => {
    delete env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL;
    delete env.RESEND_FROM_EMAIL;
    expect(supportEmailConfig()).toEqual({ ok: false, code: CODES.ADDRESS_UNSET });
  });

  it('a refusal never carries the value', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(JSON.stringify(supportEmailConfig())).not.toContain(SUPPORT);
    env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL = `Support <${SUPPORT}>`;
    expect(JSON.stringify(supportEmailConfig())).not.toContain(SUPPORT);
  });
});

describe('isSingleBareAddress', () => {
  it('accepts ordinary addresses', () => {
    for (const value of ['support@agentspilot.example', 'a.b+tag@sub.team.example', 'x_y-z@t-e.example']) {
      expect([value, isSingleBareAddress(value)]).toEqual([value, true]);
    }
  });

  it('refuses a label that starts or ends with a hyphen, and an over-long value', () => {
    expect(isSingleBareAddress('a@-team.example')).toBe(false);
    expect(isSingleBareAddress('a@team-.example')).toBe(false);
    expect(isSingleBareAddress(`${'a'.repeat(250)}@team.example`)).toBe(false);
  });
});

describe('the catalogue entry (task 10)', () => {
  it('is catalogued as a personal single value, in the email group, optional, under the name the reader reads', () => {
    expect(ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE).toBe('BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL');
    const entry = ENVIRONMENT_CATALOGUE.find((e) => e.name === ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE);
    expect(entry).toMatchObject({ sensitivity: 'personal', personalKind: 'single', group: 'email' });
    expect(entry?.role).toContain('unset, reports wait in their queue and nothing is sent');
  });
});

describe('D-14: not the customer-facing support address, and no default (source test)', () => {
  // Carriage returns dropped, so a CRLF working copy on Windows reads the same as CI.
  const source = readFileSync(join(__dirname, '..', 'issueReportSupportConfig.ts'), 'utf8').split(ch(13)).join('');
  const code = source
    .split(LF)
    .filter((line) => !line.trimStart().startsWith('//'))
    .join(LF);

  it('does not import supportContact.ts or supportEmail.ts, nor the system settings repository', () => {
    // The header comment names supportContact.ts to say why; the code never does.
    const imports = code.split(LF).filter((line) => line.startsWith('import '));
    expect(imports).toEqual([
      "import 'server-only';",
      "import { checkOutboundRecipients } from '@/lib/email/recipientAllowList';",
      "import { isInvalidDomainRecipient, platformSenderAddress } from '@/lib/notifications/emailTransport';",
    ]);
    expect(code).not.toContain('supportContact');
    expect(code).not.toMatch(/supportEmail['"]/);
    expect(code).not.toMatch(/resolveSupportEmail|parseSupportEmail/);
    expect(source).not.toContain('SystemConfigRepository');
    expect(source).not.toContain('systemConfigRepository');
    expect(source).not.toContain('DEFAULT_SUPPORT_EMAIL');
  });

  it('never names the support_email system setting', () => {
    expect(source).not.toContain('support_email');
    expect(source).not.toContain('SUPPORT_EMAIL_CONFIG_KEY');
  });

  it('holds no address literal, so there is nothing to fall back to', () => {
    expect(code).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+[.][A-Za-z]/);
    expect(code).not.toContain('RESEND_DEFAULT_FROM');
  });

  it('reads the destination by its literal name only, inside the function, and has no backslash', () => {
    const reads = code.match(/process[.]env[.][A-Z_]+/g) ?? [];
    expect(reads).toEqual(['process.env.BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL']);
    expect(code.indexOf('process.env.')).toBeGreaterThan(code.indexOf('export function supportEmailConfig'));
    expect(source.includes(String.fromCharCode(92))).toBe(false);
    expect(source).toContain("import 'server-only';");
  });
});

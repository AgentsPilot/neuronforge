/**
 * Issue reporting slice 1.3b, changed by 1.3d: the support email configuration
 * (workplans BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §11.5, §15.1 and
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md §9.1 C-1 to C-9; SA 1.3d
 * ruling A′, RC-1, RC-3; requirement CR-2, SR-11) and its source test.
 *
 * `supportEmailConfig` is a pure function of the resolved `support_email`
 * setting, so each case passes `{ address, source }` directly: no repository
 * mock is needed here (the drain test runs the real resolver). The real
 * allow-list check and the real sender reader run against process.env, which
 * each test sets and restores. The transport module is imported for real (no
 * send is made); its repository imports reach a mocked `@/lib/supabaseServer`,
 * so nothing touches the network.
 *
 * No backslash escape appears in this file: characters are built with
 * String.fromCharCode.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import * as configModule from '@/lib/business-os/issue-reports/issueReportSupportConfig';
import {
  ISSUE_REPORT_SUPPORT_CONFIG_CODES as CODES,
  isSingleBareAddress,
  supportEmailConfig,
} from '@/lib/business-os/issue-reports/issueReportSupportConfig';
import type { SupportEmailSource } from '@/lib/business-os/supportEmail';
// Test files are outside the DangerZonePanel pin, so the default may be imported (never retyped).
import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';
import { ENVIRONMENT_CATALOGUE } from '@/lib/admin/environment/catalogue';

const env = process.env as Record<string, string | undefined>;
const NAMES = ['RESEND_FROM_EMAIL', 'EMAIL_RECIPIENT_ALLOWLIST', 'VERCEL_ENV'] as const;
const saved: Record<string, string | undefined> = {};

const SUPPORT = 'support-test@team.example';
const SENDER = 'noreply@platform.example';
const ch = (code: number) => String.fromCharCode(code);
const LF = ch(10);

/** The config for a resolved setting; `config` source by default. */
const cfg = (address: string = SUPPORT, source: SupportEmailSource = 'config') => supportEmailConfig({ address, source });

beforeEach(() => {
  for (const name of NAMES) saved[name] = env[name];
  // A preview deployment: the recipient guard is on, as on Staging today.
  env.VERCEL_ENV = 'preview';
  env.RESEND_FROM_EMAIL = `AgentPilot <${SENDER}>`;
  env.EMAIL_RECIPIENT_ALLOWLIST = SUPPORT;
});

afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete env[name];
    else env[name] = saved[name];
  }
});

describe('C-1: supportEmailConfig ready', () => {
  it('a configured, listed address and a configured sender: ok, the address alone, From is AgentPilot <sender>', () => {
    expect(cfg()).toEqual({ ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` });
  });

  it('a bare sender variable works too, and the address is trimmed', () => {
    env.RESEND_FROM_EMAIL = SENDER;
    expect(cfg(`  ${SUPPORT}  `)).toEqual({ ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` });
  });

  it('a domain entry on the allow-list admits the address', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = '@team.example';
    expect(cfg()).toMatchObject({ ok: true, address: SUPPORT });
  });

  it('on the production target with no allow-list variable the guard is off, so the address passes', () => {
    env.VERCEL_ENV = 'production';
    delete env.EMAIL_RECIPIENT_ALLOWLIST;
    expect(cfg()).toMatchObject({ ok: true, address: SUPPORT });
  });

  it('pure: the result follows the argument, call by call', () => {
    expect(cfg()).toMatchObject({ ok: true });
    expect(cfg(SUPPORT, 'read_error')).toEqual({ ok: false, code: CODES.ADDRESS_UNREADABLE });
    expect(cfg()).toMatchObject({ ok: true });
  });
});

describe('C-2: the source policy, SA ruling A′ (CR-2 as amended)', () => {
  const POLICY: Array<[SupportEmailSource, ReturnType<typeof supportEmailConfig>]> = [
    ['config', { ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` }],
    ['missing', { ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` }],
    ['empty', { ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` }],
    ['invalid', { ok: true, address: SUPPORT, from: `AgentPilot <${SENDER}>` }],
    ['read_error', { ok: false, code: 'issue_report_support_address_unreadable' }],
  ];

  it.each(POLICY)('%s', (source, expected) => {
    expect(cfg(SUPPORT, source)).toEqual(expected);
  });

  it('the table covers every source the resolver can return, and only read_error waits', () => {
    expect(POLICY.map(([source]) => source).sort()).toEqual(['config', 'empty', 'invalid', 'missing', 'read_error']);
    expect(POLICY.filter(([, result]) => !result.ok).map(([source]) => source)).toEqual(['read_error']);
  });

  it('read_error is decided first: before the shape, the allow-list and the sender', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    delete env.RESEND_FROM_EMAIL;
    expect(cfg('not an address', 'read_error')).toEqual({ ok: false, code: CODES.ADDRESS_UNREADABLE });
  });

  it('the unset code is gone (A′): missing and empty send to the resolved address', () => {
    expect(Object.values(CODES)).not.toContain('issue_report_support_address_unset');
    expect(Object.values(CODES).sort()).toEqual([
      'issue_report_sender_unset',
      'issue_report_support_address_invalid',
      'issue_report_support_address_not_allowlisted',
      'issue_report_support_address_unreadable',
    ]);
  });
});

describe('supportEmailConfig: not ready', () => {
  it.each([
    ['empty', ''],
    ['blank', '   '],
  ])('C-3: a %s resolved address is not one bare address: issue_report_support_address_invalid', (_name, value) => {
    expect(cfg(value)).toEqual({ ok: false, code: CODES.ADDRESS_INVALID });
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
  ])('C-3: %s: issue_report_support_address_invalid, under config and under a fallback source', (_name, value) => {
    // F-7: the setting's own check does not refuse the reserved `.invalid` domain, so this
    // second line is reachable for a configured value; under `missing` it is the pure
    // function's contract, whatever address it is handed.
    for (const source of ['config', 'missing'] as const) {
      expect([source, cfg(value, source)]).toEqual([source, { ok: false, code: CODES.ADDRESS_INVALID }]);
    }
  });

  it('C-4: an address the allow-list refuses: issue_report_support_address_not_allowlisted (RC-2)', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(cfg()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it.each(['missing', 'empty', 'invalid'] as const)(
    'C-4: the fallback address under %s is still checked against the allow-list',
    (source) => {
      // Not on the list: waits.
      expect(cfg(DEFAULT_SUPPORT_EMAIL, source)).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
      // On the list: sends to it.
      env.EMAIL_RECIPIENT_ALLOWLIST = DEFAULT_SUPPORT_EMAIL;
      expect(cfg(DEFAULT_SUPPORT_EMAIL, source)).toEqual({
        ok: true,
        address: DEFAULT_SUPPORT_EMAIL,
        from: `AgentPilot <${SENDER}>`,
      });
    }
  );

  it('C-4: the guard on with the allow-list unset refuses too (unset mails nobody)', () => {
    delete env.EMAIL_RECIPIENT_ALLOWLIST;
    expect(cfg()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it('C-4: the production target WITH an allow-list variable applies it (the Staging role today)', () => {
    env.VERCEL_ENV = 'production';
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(cfg()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it.each([
    ['unset', undefined],
    ['blank', '  '],
    ['malformed', 'not an address'],
  ])('C-5: sender %s: issue_report_sender_unset, never the transport default sender', (_name, value) => {
    if (value === undefined) delete env.RESEND_FROM_EMAIL;
    else env.RESEND_FROM_EMAIL = value;
    expect(cfg()).toEqual({ ok: false, code: CODES.SENDER_UNSET });
  });

  it('C-5: the address is checked before the sender: a refused address and no sender reads as the address', () => {
    delete env.RESEND_FROM_EMAIL;
    expect(cfg('not an address')).toEqual({ ok: false, code: CODES.ADDRESS_INVALID });
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(cfg()).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
  });

  it('C-6: a refusal never carries the value', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@team.example';
    expect(JSON.stringify(cfg())).not.toContain(SUPPORT);
    expect(JSON.stringify(cfg(`Support <${SUPPORT}>`))).not.toContain(SUPPORT);
    expect(JSON.stringify(cfg(SUPPORT, 'read_error'))).not.toContain(SUPPORT);
    expect(JSON.stringify(cfg(DEFAULT_SUPPORT_EMAIL, 'missing'))).not.toContain(DEFAULT_SUPPORT_EMAIL);
  });
});

describe('C-7: isSingleBareAddress', () => {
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

describe('C-9: the destination variable is gone (1.3d S-2)', () => {
  it('the catalogue has no entry for it, and the module no longer exports its name', () => {
    expect(ENVIRONMENT_CATALOGUE.find((e) => e.name === 'BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL')).toBeUndefined();
    expect('ISSUE_REPORT_SUPPORT_EMAIL_VARIABLE' in configModule).toBe(false);
  });
});

/*
 * C-8 (replaces 1.3b D-14; SA 1.3d RC-3): the config reader is a pure function
 * of the resolved setting. Each check is a function of the source text, so the
 * negative controls below can run it on planted strings and show it can fail.
 */
describe('C-8: a pure function of the resolved setting (source test)', () => {
  // Carriage returns dropped, so a CRLF working copy on Windows reads the same as CI.
  const SOURCE = readFileSync(join(__dirname, '..', 'issueReportSupportConfig.ts'), 'utf8').split(ch(13)).join('');

  /** Source with block and line comments removed (a line comment only where `//` is not part of `://`). */
  const codeOf = (source: string): string => {
    let out = '';
    let i = 0;
    while (i < source.length) {
      if (source.startsWith('/*', i)) {
        const end = source.indexOf('*/', i + 2);
        i = end < 0 ? source.length : end + 2;
      } else if (source.startsWith('//', i) && source[i - 1] !== ':') {
        const end = source.indexOf(LF, i);
        i = end < 0 ? source.length : end;
      } else {
        out += source[i];
        i += 1;
      }
    }
    return out;
  };

  const EXPECTED_IMPORTS = [
    "import 'server-only';",
    "import { checkOutboundRecipients } from '@/lib/email/recipientAllowList';",
    "import { isInvalidDomainRecipient, platformSenderAddress } from '@/lib/notifications/emailTransport';",
    "import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';",
  ];
  /** (b) Banned on code lines: the header may name the setting in prose; the code may not read it. */
  const CODE_BANS = [
    'process.env',
    'resolveSupportEmail',
    'parseSupportEmail',
    'systemConfigRepository',
    'SystemConfigRepository',
    'support_email',
    'SUPPORT_EMAIL_CONFIG_KEY',
  ];
  /** (c) Banned anywhere, comments included (the DangerZonePanel pin matches comments too). */
  const SOURCE_BANS = ['DEFAULT_SUPPORT_EMAIL', 'supportContact', ch(92)];

  const importLines = (source: string) => codeOf(source).split(LF).filter((line) => line.startsWith('import '));
  const importsExact = (source: string) => JSON.stringify(importLines(source)) === JSON.stringify(EXPECTED_IMPORTS);
  const codeViolations = (source: string) => CODE_BANS.filter((banned) => codeOf(source).includes(banned));
  const sourceViolations = (source: string) => SOURCE_BANS.filter((banned) => source.includes(banned));
  const serverOnlyFirst = (source: string) => importLines(source)[0] === "import 'server-only';";
  const addressLiterals = (source: string) => codeOf(source).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+[.][A-Za-z]/g) ?? [];

  it('(a) the imports are exactly the three existing ones plus a TYPE-ONLY import of ResolvedSupportEmail', () => {
    expect(importLines(SOURCE)).toEqual(EXPECTED_IMPORTS);
    expect(importsExact(SOURCE)).toBe(true);
  });

  it('(b) on code lines: no environment read, no resolver, no parse, no settings repository, no setting key', () => {
    expect(codeViolations(SOURCE)).toEqual([]);
  });

  it('(c) anywhere, comments included: no fallback constant name, no supportContact, no backslash; server-only first', () => {
    expect(sourceViolations(SOURCE)).toEqual([]);
    expect(serverOnlyFirst(SOURCE)).toBe(true);
  });

  it('(d) no address literal, so there is nothing to fall back to', () => {
    expect(addressLiterals(SOURCE)).toEqual([]);
    expect(codeOf(SOURCE)).not.toContain('RESEND_DEFAULT_FROM');
  });

  it('the scan is not vacuous: it reads the real function and its signature', () => {
    expect(codeOf(SOURCE)).toContain('export function supportEmailConfig(resolved: ResolvedSupportEmail)');
    // The header names the setting in prose; the comment stripper removes it from the code view.
    expect(SOURCE).toContain('support_email');
    expect(codeOf(SOURCE)).not.toContain('support_email');
  });

  it('negative controls: each check catches what it pins', () => {
    const TYPE_IMPORT = "import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';";
    expect(SOURCE).toContain(TYPE_IMPORT);

    // A value import of the resolver in place of the type import.
    const valueImport = SOURCE.replace(TYPE_IMPORT, "import { resolveSupportEmail } from '@/lib/business-os/supportEmail';");
    expect(importsExact(valueImport)).toBe(false);
    expect(codeViolations(valueImport)).toEqual(['resolveSupportEmail']);

    // An inline `type` modifier is still a value import statement.
    const inlineType = SOURCE.replace(TYPE_IMPORT, "import { type ResolvedSupportEmail } from '@/lib/business-os/supportEmail';");
    expect(importsExact(inlineType)).toBe(false);

    // A process.env read; the same text in a comment is prose and passes (b).
    expect(codeViolations(`${SOURCE}${LF}const x = process.env.SOME_VARIABLE;`)).toEqual(['process.env']);
    expect(codeViolations(`${SOURCE}${LF}// process.env.SOME_VARIABLE was read here once`)).toEqual([]);

    // Reading the setting itself.
    expect(codeViolations(`${SOURCE}${LF}const key = 'support_email';`)).toEqual(['support_email']);

    // The fallback constant's name in a comment: invisible to (b), caught by (c).
    const nameInComment = `${SOURCE}${LF}// falls back to DEFAULT_SUPPORT_EMAIL`;
    expect(codeViolations(nameInComment)).toEqual([]);
    expect(sourceViolations(nameInComment)).toEqual(['DEFAULT_SUPPORT_EMAIL']);
    expect(sourceViolations(`${SOURCE}${LF}// see supportContact`)).toEqual(['supportContact']);
    expect(sourceViolations(`${SOURCE}${LF}const s = 'a${ch(92)}b';`)).toEqual([ch(92)]);

    // server-only no longer first.
    const reordered = SOURCE.replace("import 'server-only';" + LF, '').replace(TYPE_IMPORT, `${TYPE_IMPORT}${LF}import 'server-only';`);
    expect(serverOnlyFirst(reordered)).toBe(false);

    // A pasted address.
    expect(addressLiterals(`${SOURCE}${LF}const fallback = 'help@team.example';`)).toHaveLength(1);
  });
});

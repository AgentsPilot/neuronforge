/**
 * Issue reporting slice 1.4b: the acknowledgement's configuration (workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md §6.2, §15.3, D-7; SA Q-S1
 * Option W, RC-8) and its source pin.
 *
 * `acknowledgementConfig` is a pure function of the resolved `support_email`
 * setting, so each case passes `{ address, source }` directly. The real sender
 * reader and (for RC-8) the real support config and allow-list run against
 * process.env, which each test sets and restores. `@/lib/supabaseServer` is
 * mocked, so nothing touches the network.
 *
 * No backslash escape appears in this file: characters are built with
 * String.fromCharCode.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { acknowledgementConfig } from '@/lib/business-os/issue-reports/issueReportAcknowledgementConfig';
import {
  ISSUE_REPORT_SUPPORT_CONFIG_CODES as CODES,
  supportEmailConfig,
} from '@/lib/business-os/issue-reports/issueReportSupportConfig';
import type { SupportEmailSource } from '@/lib/business-os/supportEmail';

const env = process.env as Record<string, string | undefined>;
const NAMES = ['RESEND_FROM_EMAIL', 'EMAIL_RECIPIENT_ALLOWLIST', 'VERCEL_ENV'] as const;
const saved: Record<string, string | undefined> = {};

const SUPPORT = 'help-desk@example.test';
const SENDER = 'noreply@platform.example.test';
const ch = (code: number) => String.fromCharCode(code);
const LF = ch(10);
const SOURCES: SupportEmailSource[] = ['config', 'missing', 'empty', 'invalid', 'read_error'];

const ack = (address: string = SUPPORT, source: SupportEmailSource = 'config') => acknowledgementConfig({ address, source });

beforeEach(() => {
  for (const name of NAMES) saved[name] = env[name];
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

describe('the source policy (Option W, SA Q-S1)', () => {
  it.each(SOURCES)('%s', (source) => {
    const expected =
      source === 'read_error'
        ? { ok: false, code: CODES.ADDRESS_UNREADABLE }
        : { ok: true, supportAddress: SUPPORT, from: `AgentPilot <${SENDER}>` };
    expect(ack(SUPPORT, source)).toEqual(expected);
  });

  it('read_error is decided first: before the shape and the sender', () => {
    delete env.RESEND_FROM_EMAIL;
    expect(ack('not an address', 'read_error')).toEqual({ ok: false, code: CODES.ADDRESS_UNREADABLE });
  });

  it('pure: the result follows the argument, call by call, and the address is trimmed', () => {
    expect(ack(`  ${SUPPORT}  `)).toMatchObject({ ok: true, supportAddress: SUPPORT });
    expect(ack('other-desk@example.test')).toMatchObject({ ok: true, supportAddress: 'other-desk@example.test' });
  });
});

describe('not ready', () => {
  it.each([
    ['the reserved .invalid domain', 'support@desk.invalid'],
    ['a display name', `Support <${SUPPORT}>`],
    ['a list', `${SUPPORT},other@example.test`],
    ['no domain dot', 'support@localhost'],
    ['empty', ''],
  ])('%s: issue_report_support_address_invalid', (_label, value) => {
    for (const source of ['config', 'missing', 'invalid'] as const) {
      expect([source, ack(value, source)]).toEqual([source, { ok: false, code: CODES.ADDRESS_INVALID }]);
    }
  });

  it('an unset sender: issue_report_sender_unset', () => {
    delete env.RESEND_FROM_EMAIL;
    expect(ack()).toEqual({ ok: false, code: CODES.SENDER_UNSET });
  });

  it('a failure never carries the address', () => {
    delete env.RESEND_FROM_EMAIL;
    for (const result of [ack('x@y.invalid'), ack(SUPPORT), ack(SUPPORT, 'read_error')]) {
      expect(JSON.stringify(result)).not.toContain('@');
    }
  });
});

describe('D-7: the allow-list does not apply to the support address here', () => {
  it('an address the allow-list refuses is still ready (it is a Reply-To, not a recipient)', () => {
    env.EMAIL_RECIPIENT_ALLOWLIST = 'someone-else@example.test';
    expect(supportEmailConfig({ address: SUPPORT, source: 'config' })).toEqual({ ok: false, code: CODES.ADDRESS_NOT_ALLOWLISTED });
    expect(ack()).toEqual({ ok: true, supportAddress: SUPPORT, from: `AgentPilot <${SENDER}>` });
  });

  it('an unset allow-list with the guard on is still ready', () => {
    delete env.EMAIL_RECIPIENT_ALLOWLIST;
    expect(ack()).toMatchObject({ ok: true });
  });
});

/*
 * RC-8: `configured` (the support email's readiness) must keep meaning "every kind
 * ready". So over every resolver source, every address shape, every sender state and
 * every allow-list state: whenever the support config is ok, the acknowledgement config
 * is ok, with the same From and the same address.
 */
describe('RC-8: support ready implies acknowledgement ready', () => {
  const ADDRESSES = [SUPPORT, 'support@desk.invalid', 'not an address', `Support <${SUPPORT}>`, ''];
  const SENDERS: Array<string | undefined> = [`AgentPilot <${SENDER}>`, SENDER, undefined];
  const ALLOW_LISTS: Array<[string, string | undefined]> = [
    ['preview', SUPPORT],
    ['preview', '@example.test'],
    ['preview', 'someone-else@example.test'],
    ['preview', undefined],
    ['production', undefined],
    ['production', SUPPORT],
    ['production', 'someone-else@example.test'],
  ];

  it('holds for every combination, and the table reaches both outcomes', () => {
    let supportReady = 0;
    let supportNotReadyAckReady = 0;
    for (const source of SOURCES) {
      for (const address of ADDRESSES) {
        for (const sender of SENDERS) {
          for (const [target, list] of ALLOW_LISTS) {
            env.VERCEL_ENV = target;
            if (sender === undefined) delete env.RESEND_FROM_EMAIL;
            else env.RESEND_FROM_EMAIL = sender;
            if (list === undefined) delete env.EMAIL_RECIPIENT_ALLOWLIST;
            else env.EMAIL_RECIPIENT_ALLOWLIST = list;

            const support = supportEmailConfig({ address, source });
            const acknowledgement = acknowledgementConfig({ address, source });
            if (support.ok) {
              supportReady += 1;
              expect([source, address, sender, target, list, acknowledgement]).toEqual([
                source,
                address,
                sender,
                target,
                list,
                { ok: true, supportAddress: support.address, from: support.from },
              ]);
            } else if (acknowledgement.ok) {
              supportNotReadyAckReady += 1;
              // The only way the two differ: the allow-list refused the support address.
              expect(support.code).toBe(CODES.ADDRESS_NOT_ALLOWLISTED);
            }
          }
        }
      }
    }
    // Not vacuous: both branches ran.
    expect(supportReady).toBeGreaterThan(0);
    expect(supportNotReadyAckReady).toBeGreaterThan(0);
  });
});

describe('the source: pure, a type-only import of the resolver, no I/O', () => {
  const SOURCE = readFileSync(join(__dirname, '..', 'issueReportAcknowledgementConfig.ts'), 'utf8').split(ch(13)).join('');
  const importLines = (source: string) => source.split(LF).filter((line) => line.startsWith('import '));

  it('imports server-only, the transport checks, the resolver TYPE and the support config helpers, nothing else', () => {
    const imports = importLines(SOURCE).join(LF);
    expect(imports).toContain("import 'server-only';");
    expect(imports).toContain("import type { ResolvedSupportEmail } from '@/lib/business-os/supportEmail';");
    expect(imports).not.toContain("import { resolveSupportEmail");
    for (const banned of ['repositories', 'supabase', 'logger', 'supportContact', 'recipientAllowList']) expect(imports).not.toContain(banned);
  });

  it('names no default address, reads no environment variable, has no backslash and no address literal', () => {
    for (const banned of ['DEFAULT_SUPPORT_EMAIL', 'supportContact', 'process.env', 'getSystemSetting', 'resolveSupportEmail(', 'console.']) {
      expect(SOURCE).not.toContain(banned);
    }
    expect(SOURCE.includes(ch(92))).toBe(false);
    expect(SOURCE.split("'@/").join('').includes('@')).toBe(false);
  });

  it('negative control: the checks see planted text', () => {
    expect(importLines(`${SOURCE}${LF}import { x } from '@/lib/repositories/X';`).join(LF)).toContain('repositories');
    expect(`${SOURCE}${LF}const y = process.env.Z;`).toContain('process.env');
    expect(`${SOURCE}${LF}const a = 'b@c.example';`.split("'@/").join('').includes('@')).toBe(true);
  });
});

/**
 * The Remove / Disconnect refusal words (self-service exit SX-5 / D5; SA W-13,
 * W-16): every code the routes send has a line in en, he and es, an unknown
 * code reads as the generic line, and the support address is the one passed in
 * (SUPPORT_EMAIL_CONFIG U-4: the caller reads it with `useSupportEmail`).
 * Reserved example domains only.
 */

import fs from 'fs';
import path from 'path';

import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import {
  STRIPE_REMOVE_BUTTON_KEY,
  refusalLines,
  removeMessageKey,
  stripeExitLabel,
} from '@/components/payments/stripeConnectExitCopy';

/** The address the caller passes (U-4). */
const SUPPORT = 'name@team.example';

type Dict = Record<string, string>;
const DICTS: Record<string, Dict> = { en: en as unknown as Dict, he: he as unknown as Dict, es: es as unknown as Dict };
const tOf = (dict: Dict) => (key: string) => dict[key];

const D5_KEYS = [
  'config.stripe.remove_connection',
  'config.stripe.remove_title',
  'config.stripe.remove_message_express',
  'config.stripe.remove_message_standard',
  'config.stripe.refused.client_plans_running',
  'config.stripe.refused.client_plans_running_uncounted',
  'config.stripe.refused.client_payments_pending',
  'config.stripe.refused.client_payments_pending_uncounted',
  'config.stripe.refused.stripe_refused',
  'config.stripe.refused.stripe_unreachable',
  'config.stripe.refused.check_failed',
  'config.stripe.refused.not_available',
  'config.stripe.refused.generic',
  'config.stripe.refused.record_not_removed',
  'settings.account_delete.blocker.stripe_linked',
];

describe('D5 translation keys', () => {
  it.each(Object.keys(DICTS))('%s has every D5 key, non-empty', (lang) => {
    for (const key of D5_KEYS) {
      expect([lang, key, typeof DICTS[lang][key] === 'string' && DICTS[lang][key].trim().length > 0]).toEqual([lang, key, true]);
    }
  });

  it('the counted lines carry {n}; their uncounted twins do not', () => {
    for (const dict of Object.values(DICTS)) {
      expect(dict['config.stripe.refused.client_plans_running']).toContain('{n}');
      expect(dict['config.stripe.refused.client_plans_running_uncounted']).not.toContain('{n}');
    }
  });

  it('the G-8 line names the label the Remove button shows (U-1), in every language', () => {
    for (const dict of Object.values(DICTS)) {
      expect(dict['settings.account_delete.blocker.stripe_linked']).toContain(dict[STRIPE_REMOVE_BUTTON_KEY]);
    }
  });
});

describe('refusalLines', () => {
  const t = tOf(DICTS.en);

  it('client money in flight lists each blocker with its count', () => {
    expect(
      refusalLines(t, { error: 'client_money_in_flight', blockers: [{ code: 'client_plans_running', count: 2 }, { code: 'client_payments_pending' }] }, SUPPORT)
    ).toEqual([
      DICTS.en['config.stripe.refused.client_plans_running'].replace('{n}', '2'),
      DICTS.en['config.stripe.refused.client_payments_pending_uncounted'],
    ]);
  });

  it('the disconnect refusal reads its count', () => {
    expect(refusalLines(t, { error: 'client_plans_running', blockers: [{ code: 'client_plans_running', count: 3 }] }, SUPPORT)[0]).toContain('3 client payment plans');
  });

  it('stripe_refused is the honest balance answer; not_available carries the support address', () => {
    expect(refusalLines(t, { error: 'stripe_refused' }, SUPPORT)).toEqual([DICTS.en['config.stripe.refused.stripe_refused']]);
    const [line] = refusalLines(t, { error: 'not_available' }, SUPPORT);
    expect(line).toContain(SUPPORT);
    expect(line).not.toContain('{support}');
  });

  it('F-1: record_not_removed says Stripe let go and names support; never "nothing was changed", in any language', () => {
    const nothing: Record<string, string> = { en: 'Nothing was changed', he: 'לא שינינו דבר', es: 'No hemos cambiado nada' };
    for (const [lang, dict] of Object.entries(DICTS)) {
      const [line] = refusalLines(tOf(dict), { success: false, error: 'record_not_removed' }, SUPPORT);
      expect(line).toBe(dict['config.stripe.refused.record_not_removed'].replace('{support}', SUPPORT));
      expect(line).toContain(SUPPORT);
      expect(line).not.toContain(nothing[lang]);
    }
    expect(refusalLines(() => undefined, { error: 'record_not_removed' }, SUPPORT)[0]).toContain('Stripe has released the account');
  });

  it('QA B-1: a contact_support-only blocker list reads as contact-us with the support address, never "try again"', () => {
    const contact = DICTS.en['config.stripe.refused.not_available'].replace('{support}', SUPPORT);
    expect(refusalLines(t, { error: 'client_money_in_flight', blockers: [{ code: 'contact_support' }] }, SUPPORT)).toEqual([contact]);
    expect(refusalLines(t, { error: 'client_money_in_flight', blockers: [] }, SUPPORT)).toEqual([contact]);
    expect(refusalLines(t, { error: 'client_money_in_flight', blockers: [{ code: 'contact_support' }] }, SUPPORT)[0]).not.toContain('Please try again');
  });

  it('QA B-1: a mixed list keeps the named lines and adds the contact line once', () => {
    const contact = DICTS.en['config.stripe.refused.not_available'].replace('{support}', SUPPORT);
    expect(
      refusalLines(t, {
        error: 'client_money_in_flight',
        blockers: [{ code: 'client_plans_running', count: 2 }, { code: 'contact_support' }, { code: 'something_new' }],
      }, SUPPORT)
    ).toEqual([DICTS.en['config.stripe.refused.client_plans_running'].replace('{n}', '2'), contact]);
  });

  it.each([[{ error: 'Some raw server text' }], [{ error: 'toString' }], [null], ['oops'], [{}]])('an unknown body %p reads as the generic line', (body) => {
    expect(refusalLines(t, body, SUPPORT)).toEqual([DICTS.en['config.stripe.refused.generic']]);
  });

  it('a missing translation falls back to English, never to the key', () => {
    const empty = () => undefined;
    expect(refusalLines(empty, { error: 'stripe_unreachable' }, SUPPORT)[0]).toContain('could not reach Stripe');
    expect(stripeExitLabel((key) => key, STRIPE_REMOVE_BUTTON_KEY)).toBe('Remove connection');
  });
});

describe('the support address is an argument (SUPPORT_EMAIL_CONFIG U-4)', () => {
  const t = tOf(DICTS.en);

  it('every line that names support carries exactly the address passed, never another', () => {
    const other = 'help@team.example';
    const lines = [
      ...refusalLines(t, { error: 'not_available' }, other),
      ...refusalLines(t, { error: 'record_not_removed' }, other),
      ...refusalLines(t, { error: 'client_money_in_flight', blockers: [{ code: 'contact_support' }] }, other),
    ];
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line).toContain(other);
      expect(line).not.toContain(SUPPORT);
      expect(line).not.toContain('{support}');
    }
  });

  it('the file stays pure: no import at all', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'stripeConnectExitCopy.ts'), 'utf-8');
    expect(source).not.toMatch(/^import\s/m);
    expect(refusalLines.length).toBe(3);
  });
});

describe('removeMessageKey (C-9)', () => {
  it('Express and Custom close the account; anything else is the owner’s own', () => {
    expect(removeMessageKey('express')).toBe('config.stripe.remove_message_express');
    expect(removeMessageKey('custom')).toBe('config.stripe.remove_message_express');
    expect(removeMessageKey('standard')).toBe('config.stripe.remove_message_standard');
    expect(removeMessageKey(undefined)).toBe('config.stripe.remove_message_standard');
  });
});

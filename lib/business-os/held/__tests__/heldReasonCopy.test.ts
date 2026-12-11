/**
 * The held card says WHY in short, concrete words (Learning Loop Phase A
 * slice 8, task 8.5; A3-R9).
 *
 *   amount_over_normal   "More than twice what you usually charge (₪500)."
 *                        the usual figure is the check's own median, in the
 *                        row's currency (the check never crosses currencies)
 *   not_enough_history   names the threshold (5 paid invoices)
 *   never_paid           "This client hasn't paid you before."
 *   check_unreadable     it could not be checked, so it waits
 *
 * Pure: the presenter with an identity `t`, so the English fallbacks are read,
 * and the three translation files for the keys. No network.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { heldItemFrom } from '@/lib/business-os/held/heldItem';
import { presentGap } from '@/lib/business-os/gaps/needsYouPresenter';
import type { HeldSendRow } from '@/lib/repositories/types';

function row(reasons: string[], inputs: Record<string, unknown>): HeldSendRow {
  return {
    id: 'd-1',
    job_id: 'invoice_chase',
    entity_type: 'invoice',
    entity_id: 'inv-1',
    contact_id: 'c-1',
    sender: 'chaser:chase_invoices',
    reasons,
    inputs,
    origin: { queue: 'payment_reminders', rowId: 'r-1' },
    message: { kind: 'payment_reminder', channel: 'email', invoiceNumber: 'INV-00059' },
    hold_status: 'held',
    held_at: '2026-12-06T10:00:00.000Z',
    expires_at: '2026-12-09T10:00:00.000Z',
    resolved_at: null,
  };
}

const deps = {
  t: (key: string) => key,
  money: (amount: number, currency?: string | null) => `${currency ?? ''} ${amount}`.trim(),
  day: (iso?: string | null) => (iso ? iso.slice(0, 10) : ''),
  ago: () => '2 days',
};

const whyOf = (r: HeldSendRow) =>
  presentGap('held_for_approval', heldItemFrom(r, 'Dana Levi') as never, deps).facts.find(f => f.label === 'Why it waits')?.value;

describe('heldItemFrom carries the usual amount only beside the reason that names it', () => {
  it('amount_over_normal with a median: usual is the median', () => {
    const item = heldItemFrom(row(['amount_over_normal'], { amount: 1200, currency: 'ILS', median: 500 }), 'Dana')!;
    expect(item.held?.usual).toBe(500);
  });

  it('another reason: no usual figure, even with a median stored', () => {
    const item = heldItemFrom(row(['never_paid'], { amount: 400, currency: 'ILS', median: 500 }), 'Dana')!;
    expect(item.held?.usual).toBeUndefined();
  });
});

describe('the reason line on the card', () => {
  it('more than twice, with the usual amount in the same currency', () => {
    expect(whyOf(row(['amount_over_normal'], { amount: 1200, currency: 'ILS', median: 500 }))).toBe(
      'More than twice your usual amount of ILS 500.'
    );
  });

  it('not enough history names the threshold', () => {
    expect(whyOf(row(['not_enough_history'], { amount: 1200, currency: 'EUR', median: null, sample_size: 2 }))).toBe(
      'Not enough history yet: fewer than 5 paid invoices or payments in this currency.'
    );
  });

  it('both reasons read as two short sentences, in the order the check found them', () => {
    const why = whyOf(row(['amount_over_normal', 'never_paid'], { amount: 1200, currency: 'ILS', median: 500 }));
    expect(why).toContain('More than twice your usual amount of ILS 500.');
    /* With an identity t the never_paid key has no English fallback of its own, so the generic line stands in. */
    expect(why?.split('. ').length).toBe(2);
  });

  it('no em dash anywhere on the card', () => {
    const card = presentGap(
      'held_for_approval',
      heldItemFrom(row(['amount_over_normal', 'not_enough_history'], { amount: 1200, currency: 'ILS', median: 500 }), 'Dana') as never,
      deps
    );
    expect(JSON.stringify(card)).not.toContain('—');
  });
});

describe('the copy exists in en, he and es (A3-R9)', () => {
  const read = (lang: string) => readFileSync(join(process.cwd(), `lib/business-os/translations/${lang}.ts`), 'utf8');
  const keys = [
    'held.reason.amount_over_normal',
    'held.reason.amount_over_normal_usual',
    'held.reason.never_paid',
    'held.reason.not_enough_history',
    'held.reason.check_unreadable',
  ];

  it.each([['en'], ['he'], ['es']])('%s has every reason key, none with an em dash', lang => {
    const file = read(lang);
    for (const key of keys) {
      const line = file.split('\n').find(l => l.includes(`'${key}':`));
      expect(line).toBeDefined();
      expect(line).not.toContain('—');
    }
  });

  it('the Hebrew addresses nobody: no second-person forms that pick a gender', () => {
    const he = read('he')
      .split('\n')
      .filter(l => keys.some(key => l.includes(`'${key}':`)));
    /* `\b` is ASCII-only, so the words are bounded by spaces and punctuation. (`את` alone is left out:
       it is also the object marker, as in "לבדוק את ההודעה". `שלך` is allowed: written without
       vowels it is the same word for any reader, and the owner approved it for the usual-amount line.) */
    for (const line of he) expect(line).not.toMatch(/(^|[\s'(])(שלכם|תרצה|תרצי|אתה|גבית)([\s.,')]|$)/);
  });
});

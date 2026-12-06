/**
 * Every sentence this can render exists in all three dictionaries.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A LITERAL SCAN CANNOT DO THIS
 *
 * The keys are built by template string:
 *
 *   `insight.learned.normal_${side}_${periodType}`
 *   `insight.learned.cycle.${hop}${sameDay ? '_same_day' : ''}`
 *
 * so no `key: '...'` scan can see one in either direction, and a typo or a
 * missing translation ships the RAW KEY onto a card. That has happened on this
 * platform: `theProjectionCopyIsReachable` exists because 19 period-suffixed
 * keys had the same shape. This enumerates every combination the renderer can
 * produce and asserts each is present and filled.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND IT CHECKS THE SHAPE, NOT ONLY THE KEYS
 *
 * Two defects were found by reading the rendered output on live data and
 * neither was visible in any unit test:
 *
 *   1. THREE CARDS SAID ONE SENTENCE. Her cycle time is a fact about the
 *      BUSINESS, and `crm_cold_leads`, `conv_pipeline_stuck` and
 *      `conv_no_next_step` all map to `enquiry_to_booking`. That is the "every
 *      card says the same thing" defect this module was reported for,
 *      reintroduced in a new place.
 *   2. "PAID 0 DAYS AFTER YOU RAISE THEM" sat on a card about money being
 *      overdue. True — her invoices really are settled on issue — and it read
 *      as both a bug and a contradiction of the card it was on.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import { HOP_FOR_DETECTOR } from '../teachingFacts';

const DICTS: Array<[string, Record<string, string>]> = [
  ['en', en as unknown as Record<string, string>],
  ['he', he as unknown as Record<string, string>],
  ['es', es as unknown as Record<string, string>],
];

const PERIODS = ['daily', 'weekly', 'monthly'] as const;
const HOPS = [
  'invoice_to_payment',
  'enquiry_to_quote',
  'enquiry_to_booking',
  'quote_to_decision',
] as const;

/** Every key the card can build, enumerated the way the card builds them. */
function everyKey(): string[] {
  const keys = [
    'insight.learned.heading',
    'insight.learned.normal_at',
    'insight.learned.unusual_for_you',
    'insight.learned.usual_for_you',
    'insight.learned.service_line',
    'insight.learned.never_seen',
  ];
  for (const side of ['above', 'below']) {
    for (const period of PERIODS) keys.push(`insight.learned.normal_${side}_${period}`);
  }
  for (const hop of HOPS) {
    keys.push(`insight.learned.cycle.${hop}`);
    keys.push(`insight.learned.cycle.${hop}_same_day`);
  }
  return keys;
}

describe('every renderable key is translated', () => {
  it.each(DICTS)('%s has all of them', (_lang, dict) => {
    const missing = everyKey().filter(key => !dict[key] || dict[key].trim() === '');

    expect(missing).toEqual([]);
  });

  it.each(DICTS)('%s leaves no parameter unnamed', (_lang, dict) => {
    /*
     * A key whose copy forgot `{journeys}` renders a sentence with a figure
     * silently missing, which reads as finished.
     */
    const needs: Record<string, string[]> = {
      'insight.learned.service_line': ['{name}', '{bookings}', '{completed}', '{percent}'],
      'insight.learned.never_seen': ['{never}', '{watched}'],
      'insight.learned.normal_at': ['{normal}'],
    };
    for (const hop of HOPS) {
      needs[`insight.learned.cycle.${hop}`] = ['{days}', '{journeys}'];
      /* The same-day wording names no day count, on purpose. */
      needs[`insight.learned.cycle.${hop}_same_day`] = ['{journeys}'];
    }
    for (const side of ['above', 'below']) {
      for (const period of PERIODS) {
        needs[`insight.learned.normal_${side}_${period}`] = ['{now}', '{normal}', '{readings}'];
      }
    }

    for (const [key, params] of Object.entries(needs)) {
      for (const param of params) {
        expect({ key, param, present: (dict[key] ?? '').includes(param) }).toEqual({
          key,
          param,
          present: true,
        });
      }
    }
  });

  it('the Hebrew copy is Hebrew, with no Latin-script prose (INV-4)', () => {
    const hebrew = he as unknown as Record<string, string>;

    for (const key of everyKey()) {
      const copy = hebrew[key];
      /* Placeholders stripped: `{now}` is Latin and is meant to be. */
      const prose = copy.replace(/\{[a-z]+\}/g, '');
      expect({ key, latin: /[A-Za-z]{3,}/.test(prose) }).toEqual({ key, latin: false });
    }
  });

  it('no owner-facing line carries an em dash', () => {
    for (const [, dict] of DICTS) {
      for (const key of everyKey()) {
        expect({ key, dash: dict[key].includes('—') }).toEqual({ key, dash: false });
      }
    }
  });
});

describe('a shared fact appears on one card, not on three', () => {
  const cron = readFileSync(
    join(__dirname, '..', '..', '..', '..', '..', 'app/api/cron/insight-detect/route.ts'),
    'utf8'
  )
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));

  it('several detectors really do map to one hop, which is why this matters', () => {
    const toBooking = Object.entries(HOP_FOR_DETECTOR).filter(
      ([, hop]) => hop === 'enquiry_to_booking'
    );

    expect(toBooking.length).toBeGreaterThan(1);
  });

  it('attaches the facts AFTER ranking, so the dedupe has a rank to use', () => {
    const ranked = cron.indexOf('const prioritized = await prioritizer.getTopInsights');
    const taught = cron.indexOf('teachingFactsFor(');

    expect(ranked).toBeGreaterThan(-1);
    expect(taught).toBeGreaterThan(ranked);
  });

  it('claims each shared fact once', () => {
    expect(cron).toContain('hopClaimed');
    expect(cron).toContain('servicesClaimed');
    expect(cron).toMatch(/delete facts\.yourCycle/);
    expect(cron).toMatch(/delete facts\.yourServices/);
  });

  it('iterates the ranked list, not the raw detections', () => {
    /*
     * Deduping over the unranked set would hand the fact to whichever
     * detector happened to run first, which is not a decision anybody made.
     */
    expect(cron).toMatch(/for \(const ranked of prioritized\)/);
  });
});

describe('the same-day wording is used where the median rounds to nothing', () => {
  const card = readFileSync(
    join(__dirname, '..', '..', '..', '..', '..', 'components/business-os/insight/InsightAdvisorCard.tsx'),
    'utf8'
  )
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));

  it('switches key on the median rather than printing a zero', () => {
    expect(card).toMatch(/cycle\.medianDays < 1/);
    expect(card).toContain("'_same_day'");
  });

  it('still renders the figure for a real duration', () => {
    expect(card).toMatch(/replace\('\{days\}'/);
  });
});

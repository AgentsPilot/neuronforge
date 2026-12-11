/**
 * @jest-environment jsdom
 *
 * The advisor card says when its figure was counted (Advisor Freshness F-1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE QUESTION THIS ANSWERS
 *
 * "If I moved 1 lead to other status, should the advisor disappear?" The card
 * said "12 Leads with No Next Steps" before the move and after it. The figure
 * was right for 05:30, when the nightly run counted it, and nothing on the card
 * said so. This line is the card admitting what it is: a count, from a time.
 *
 * Days and hours are the BUSINESS clock's (`user_preferences.timezone`), never
 * the browser's, so the cases that cross midnight run with the process zone
 * set somewhere else on purpose.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';

import { InsightAdvisorCard, countedAtLabel } from '../InsightAdvisorCard';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

const DICTS: Record<string, Record<string, string>> = {
  en: en as unknown as Record<string, string>,
  he: he as unknown as Record<string, string>,
  es: es as unknown as Record<string, string>,
};

let language = 'en';
let timezone = 'Asia/Jerusalem';

jest.mock('@/lib/business-os/LanguageContext', () => ({
  useLanguage: () => ({
    language,
    isRTL: language === 'he',
    formatCurrency: (n: number) => `₪${n}`,
    /* The real strings, substituted as the real `t` does: only with vars. */
    t: (key: string, vars?: Record<string, string | number>) => {
      let text = DICTS[language][key] ?? key;
      for (const [k, v] of Object.entries(vars ?? {})) {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      }
      return text;
    },
  }),
  useBusinessTimezone: () => ({
    timezone,
    timeZoneOptions: (o: Intl.DateTimeFormatOptions = {}) => ({ ...o, timeZone: timezone }),
  }),
}));

/** An open card, the row shape the detection run writes. */
function insight(over: Record<string, unknown> = {}) {
  return {
    id: 'i1',
    detector_id: 'conv_no_next_step',
    category: 'conversion',
    severity: 'medium',
    title: '12 Leads with No Next Steps',
    description: 'Twelve people have nothing planned with them.',
    affected_count: 12,
    status: 'new',
    priority_score: 60,
    process_parameters: {},
    detected_at: '2026-12-09T03:30:00.000Z',
    ...over,
  } as never;
}

function draw(card: never) {
  render(
    <InsightAdvisorCard
      insights={[card] as never}
      currentIndex={0}
      onIndexChange={() => {}}
      onAction={async () => {}}
      onAutomate={async () => {}}
      onDeclineAutomate={() => {}}
    />
  );
}

/** The line's text, or null when the card drew none. */
function line(): string | null {
  return screen.queryByTestId('insight-counted-at')?.textContent ?? null;
}

const processZone = process.env.TZ;

beforeEach(() => {
  language = 'en';
  timezone = 'Asia/Jerusalem';
});

afterEach(() => {
  jest.useRealTimers();
  process.env.TZ = processZone;
});

/** Freeze the reader's clock at an instant. */
function at(iso: string) {
  jest.useFakeTimers({ now: new Date(iso), doNotFake: ['nextTick', 'setImmediate'] });
}

describe('what the line says', () => {
  it('a count from the nightly run, read the same morning', () => {
    /* 03:30 UTC is 05:30 in Jerusalem in winter: the owner's "05:30". */
    at('2026-12-09T08:00:00.000Z');
    draw(insight());

    expect(line()).toBe('Counted this morning at 05:30');
  });

  it('a count later the same day', () => {
    at('2026-12-09T15:00:00.000Z');
    draw(insight({ detected_at: '2026-12-09T12:12:00.000Z' }));

    expect(line()).toBe('Counted today at 14:12');
  });

  it('a count from yesterday, when today\'s run has not reached this business', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: '2026-12-08T03:30:00.000Z' }));

    expect(line()).toBe('Counted yesterday at 05:30');
  });

  it('an older count names its date', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: '2026-12-05T03:30:00.000Z' }));

    expect(line()).toBe('Counted on 5 Dec at 05:30');
  });

  it('sits directly under the title', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight());

    const title = screen.getByText('12 Leads with No Next Steps');
    expect(title.nextElementSibling).toBe(screen.getByTestId('insight-counted-at'));
  });
});

describe('the business clock decides the day, not the reader\'s laptop', () => {
  it('23:50 in Jerusalem read at 00:30 is yesterday, from a laptop on UTC', () => {
    /*
     * On UTC both instants are 8 December (21:50 and 22:30), so a browser
     * clock would say "today". In Jerusalem the read is already the 9th.
     */
    process.env.TZ = 'UTC';
    at('2026-12-08T22:30:00.000Z');
    draw(insight({ detected_at: '2026-12-08T21:50:00.000Z' }));

    expect(line()).toBe('Counted yesterday at 23:50');
  });

  it('the same pair on a New York business is still today', () => {
    /* 16:50 and 17:30 on the 8th in New York: same day, afternoon. */
    process.env.TZ = 'Asia/Jerusalem';
    timezone = 'America/New_York';
    at('2026-12-08T22:30:00.000Z');
    draw(insight({ detected_at: '2026-12-08T21:50:00.000Z' }));

    expect(line()).toBe('Counted today at 16:50');
  });
});

describe('in Hebrew, right to left', () => {
  beforeEach(() => {
    language = 'he';
  });

  it('this morning', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight());

    expect(line()).toBe('נכון לבוקר, 05:30');
  });

  it('today', () => {
    at('2026-12-09T15:00:00.000Z');
    draw(insight({ detected_at: '2026-12-09T12:12:00.000Z' }));
    expect(line()).toBe('נכון להיום, 14:12');
  });

  it('yesterday', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: '2026-12-08T03:30:00.000Z' }));
    expect(line()).toBe('נכון לאתמול, 05:30');
  });

  it('an older date, in the owner\'s calendar words', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: '2026-12-05T03:30:00.000Z' }));
    const text = line() ?? '';
    expect(text.startsWith('נכון ל-5 ')).toBe(true);
    expect(text.endsWith(', 05:30')).toBe(true);
    expect(text).not.toMatch(/Dec/);
  });

  it('is laid out right to left in the Hebrew font', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight());

    const el = screen.getByTestId('insight-counted-at');
    expect(el.closest('.adv')).toHaveStyle({ direction: 'rtl' });
    expect(el.style.fontFamily).toContain('Heebo');
  });
});

describe('when the line is not drawn', () => {
  it('a row with no stamp shows nothing rather than an invented time', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: undefined }));

    expect(line()).toBeNull();
  });

  it('an unparseable stamp shows nothing', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: 'not a date' }));

    expect(line()).toBeNull();
  });

  it('a stamp in the future shows nothing', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ detected_at: '2026-12-09T09:00:00.000Z' }));

    expect(line()).toBeNull();
  });

  it('a closed card keeps its own line instead', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ status: 'resolved' }));
    expect(line()).toBeNull();
  });

  it('a handled card keeps its own line instead', () => {
    at('2026-12-09T08:00:00.000Z');
    draw(insight({ status: 'acted' }));
    expect(line()).toBeNull();
  });
});

describe('countedAtLabel (the pure helper)', () => {
  const NOW = new Date('2026-12-09T08:00:00.000Z');

  it('"this morning" ends at 12:00 on the business clock', () => {
    // 09:59 UTC is 11:59 in Jerusalem; 10:00 UTC is 12:00.
    const later = new Date('2026-12-09T16:00:00.000Z');
    expect(countedAtLabel('2026-12-09T09:59:00.000Z', later, 'Asia/Jerusalem', 'en')?.key).toBe(
      'insight.counted.today_morning'
    );
    expect(countedAtLabel('2026-12-09T10:00:00.000Z', later, 'Asia/Jerusalem', 'en')?.key).toBe(
      'insight.counted.today'
    );
  });

  it('reads summer time: 03:30 UTC is 06:30 in Jerusalem in July', () => {
    expect(
      countedAtLabel('2026-07-09T03:30:00.000Z', new Date('2026-07-09T08:00:00.000Z'), 'Asia/Jerusalem', 'en')
    ).toEqual({ key: 'insight.counted.today_morning', time: '06:30' });
  });

  it('crosses a DST change in New York without losing the day', () => {
    // 2026-03-08 is the spring change. 01:30 EST on the 8th, read 10:00 EDT.
    expect(
      countedAtLabel('2026-03-08T06:30:00.000Z', new Date('2026-03-08T14:00:00.000Z'), 'America/New_York', 'en')
    ).toEqual({ key: 'insight.counted.today_morning', time: '01:30' });
  });

  it('allows a server clock slightly ahead of the reader\'s', () => {
    expect(countedAtLabel('2026-12-09T08:01:00.000Z', NOW, 'Asia/Jerusalem', 'en')?.key).toBe(
      'insight.counted.today_morning'
    );
    expect(countedAtLabel('2026-12-09T08:05:00.000Z', NOW, 'Asia/Jerusalem', 'en')).toBeNull();
  });

  it('a stamp just past midnight read just before it is this morning, not a date (SA F-1 comment 1)', () => {
    // 00:00:30 on the 10th in Jerusalem, read at 23:59:30 on the 9th: inside the skew allowance.
    expect(
      countedAtLabel('2026-12-09T22:00:30.000Z', new Date('2026-12-09T21:59:30.000Z'), 'Asia/Jerusalem', 'en')
    ).toEqual({ key: 'insight.counted.today_morning', time: '00:00' });
  });

  it('an unknown zone falls back rather than throwing', () => {
    expect(countedAtLabel('2026-12-09T03:30:00.000Z', NOW, 'Not/AZone', 'en')).toEqual({
      key: 'insight.counted.today_morning',
      time: '03:30',
    });
  });

  it('Spanish date in Spanish', () => {
    expect(countedAtLabel('2026-12-05T03:30:00.000Z', NOW, 'Asia/Jerusalem', 'es')).toEqual({
      key: 'insight.counted.date',
      time: '05:30',
      date: expect.stringMatching(/^5 dic/),
    });
  });
});

describe('the five approved keys, in all three dictionaries', () => {
  const APPROVED: Record<string, [string, string, string]> = {
    'insight.counted.today_morning': [
      'Counted this morning at {time}',
      'נכון לבוקר, {time}',
      'Recuento de esta mañana, a las {time}',
    ],
    'insight.counted.today': ['Counted today at {time}', 'נכון להיום, {time}', 'Recuento de hoy, a las {time}'],
    'insight.counted.yesterday': [
      'Counted yesterday at {time}',
      'נכון לאתמול, {time}',
      'Recuento de ayer, a las {time}',
    ],
    'insight.counted.date': [
      'Counted on {date} at {time}',
      'נכון ל-{date}, {time}',
      'Recuento del {date}, a las {time}',
    ],
    'insight.counted.checking': ['Checking for changes', 'בודקים אם משהו השתנה', 'Comprobando cambios'],
  };

  it.each(Object.entries(APPROVED))('%s reads exactly as approved', (key, [enText, heText, esText]) => {
    expect(DICTS.en[key]).toBe(enText);
    expect(DICTS.he[key]).toBe(heText);
    expect(DICTS.es[key]).toBe(esText);
  });

  it('carries the same placeholders in every language, and no em dash', () => {
    for (const key of Object.keys(APPROVED)) {
      const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
      expect(holes(DICTS.he[key])).toBe(holes(DICTS.en[key]));
      expect(holes(DICTS.es[key])).toBe(holes(DICTS.en[key]));
      for (const lang of ['en', 'he', 'es']) expect(DICTS[lang][key]).not.toContain('\u2014');
    }
  });

  it('every key the helper can return exists in every dictionary', () => {
    const keys = new Set<string>();
    const now = new Date('2026-12-09T15:00:00.000Z');
    for (const iso of [
      '2026-12-09T03:30:00.000Z',
      '2026-12-09T12:00:00.000Z',
      '2026-12-08T12:00:00.000Z',
      '2026-11-01T12:00:00.000Z',
    ]) {
      const label = countedAtLabel(iso, now, 'Asia/Jerusalem', 'en');
      if (label) keys.add(label.key);
    }
    expect(keys.size).toBe(4);
    for (const key of keys) for (const lang of ['en', 'he', 'es']) expect(DICTS[lang][key]).toBeTruthy();
  });
});

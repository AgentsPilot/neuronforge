/**
 * One invoice reminder schedule: the database, the code, the agent's start and the copy say the same thing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS GUARD EXISTS
 *
 * The owner asked for a sparse schedule and it never took effect. The code
 * fallback was changed; the column defaults (`20260723_enhance_payments.sql`:
 * {3,1} and {1,3,7}) were not, every profile carried them, the service reads
 * the column first, and the copy quoted the column. Clients went on being
 * chased on day -1, day 0 and day +1.
 *
 * Then a second drift: with an overdue list of [3,7,14] the collection agent's
 * window was pushed to day 15 by `max(last milestone, 7)` while its plan still
 * selected invoices from day 8.
 *
 * The owner's final schedule (2026-12-09): -3, 0, +3, +7, the chaser stops,
 * the agent from day 8, and no two invoice emails to one client within 3 days.
 * Each place that states a part of it is pinned to `lib/payments/reminderSchedule.ts`:
 *   1. the NEWEST migration that sets each column default (and any default
 *      this guard cannot parse fails, so a new form cannot slip past it);
 *   2. the service's fallback and `overdueMilestones`' default;
 *   3. the agent's start: `AGENT_TAIL_STARTS_AFTER_DAYS`, the plan's
 *      `"days": -N`, and `tailBoundary` in the agent's send function;
 *   4. the client spacing floor at the one pre-send gate;
 *   5. the owner-facing copy in en, he and es;
 *   6. the shape itself: no two chaser reminders on consecutive days.
 * Each comparison has a negative fixture, so a check that cannot fail would
 * itself fail.
 *
 * Changing the schedule on purpose? Change the constant, add a migration that
 * sets the column defaults, update the plan and the copy. This guard tells you
 * which of those you forgot.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  CLIENT_INVOICE_EMAIL_SPACING_DAYS,
  DEFAULT_DAYS_BEFORE_DUE,
  DEFAULT_OVERDUE_DAYS,
  clientReminderDays,
  formatDayList,
  nextAllowedInvoiceEmailDay,
} from '@/lib/payments/reminderSchedule';
import { DEFAULT_OVERDUE_DAYS as MILESTONES_DEFAULT } from '@/lib/payments/overdueMilestones';
import { AGENT_TAIL_STARTS_AFTER_DAYS } from '@/lib/business-os/jobs/senderOrder';
import chaseOverdueInvoicesSteps from '@/lib/business-os/automations/agents/chaseOverdueInvoices.steps.json';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

const ROOT = process.cwd();
const LAST_OVERDUE_DAY = DEFAULT_OVERDUE_DAYS[DEFAULT_OVERDUE_DAYS.length - 1];

type Column = 'payment_reminder_days_before' | 'payment_overdue_reminder_days';

interface MigrationFile {
  name: string;
  text: string;
}

/** Comments out, so a header describing the old value cannot count as setting it. */
function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

/** The forms this guard can read: `<col> INTEGER[] DEFAULT '{..}'` and `<col> SET DEFAULT '{..}'`. */
const parsedDefault = (column: Column) =>
  new RegExp(`${column}\\s+(?:SET\\s+DEFAULT|INTEGER\\[\\]\\s+DEFAULT)\\s+'\\{([\\d,\\s]*)\\}'`, 'gi');

/** ANY default given to the column: `SET DEFAULT ...` or `<type> DEFAULT ...`, whatever the value's form. */
const anyDefault = (column: Column) =>
  new RegExp(`${column}\\s+(?:SET\\s+DEFAULT|[a-z_]+(?:\\[\\])?\\s+DEFAULT)\\s+(?!is\\b)`, 'gi');

/**
 * The default the newest migration gives this column, as numbers, and the file
 * it came from. Throws when any migration gives the column a default in a form
 * the parser does not read (`ARRAY[...]`, a function call): a guard that skips
 * what it cannot read would stay green on exactly the change it exists for.
 */
export function newestColumnDefault(
  files: readonly MigrationFile[],
  column: Column
): { file: string; days: number[] } | null {
  let found: { file: string; days: number[] } | null = null;
  for (const file of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    const sql = stripSqlComments(file.text);
    const parsed = [...sql.matchAll(parsedDefault(column))];
    const any = [...sql.matchAll(anyDefault(column))];
    if (any.length !== parsed.length) {
      throw new Error(`${file.name}: a default for ${column} is written in a form this guard cannot read`);
    }
    for (const match of parsed) {
      const days = match[1]
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
        .map(Number);
      found = { file: file.name, days };
    }
  }
  return found;
}

function migrations(): MigrationFile[] {
  const dir = join(ROOT, 'supabase', 'migrations');
  return readdirSync(dir)
    .filter(name => name.endsWith('.sql'))
    .map(name => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
}

/** Source with comments out, so an explanation cannot satisfy a check. */
const code = (file: string) =>
  readFileSync(join(ROOT, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/[^\n]*$/gm, '');

/** Does this copy state the overdue days as the list, in this language's words? */
export function copyStatesOverdueDays(
  copy: string,
  days: readonly number[],
  language: 'en' | 'es' | 'he'
): boolean {
  /*
   * The list must stand alone: not the tail of a longer list ("1, 3 and 7"
   * holds "3 and 7", the space after the comma used to satisfy the old
   * `[^\d,]` boundary, QA 2026-12-09) and not the head of one ("3 and 7, 14").
   */
  const list = formatDayList(days, language).replace(/[-[\]]/g, '\\$&');
  return new RegExp(`(?<![\\d,])(?<!\\d,\\s*)${list}(?![\\d,])(?!\\s*(?:,|and|y|ו-)\\s*\\d)`).test(copy);
}

/** The day the agent starts, as each language writes it. */
const AGENT_START: Record<'en' | 'es' | 'he', string> = {
  en: `day ${LAST_OVERDUE_DAY + 1}`,
  es: `día ${LAST_OVERDUE_DAY + 1}`,
  he: `ה-${LAST_OVERDUE_DAY + 1}`,
};

const MONEY_KEYS = [
  'scheduling.modal.money.invoice_once',
  'scheduling.modal.money.invoice_plan',
  'scheduling.modal.money.invoice_once_link',
  'scheduling.modal.money.invoice_plan_link',
] as const;
const AGENT_KEY = 'insight.cash_ar_overdue.description';
const COPY_KEYS = [...MONEY_KEYS, AGENT_KEY] as const;
const HINT_KEY = 'automation.chase_invoices_hint';

const DICTIONARIES = { en, he, es } as unknown as Record<'en' | 'he' | 'es', Record<string, string>>;
const LANGUAGES = ['en', 'he', 'es'] as const;

function hasConsecutiveDays(days: readonly number[]): boolean {
  return days.some((day, index) => index > 0 && day - days[index - 1] === 1);
}

describe('1. the newest migration sets the column defaults the code uses', () => {
  const files = migrations();

  it('payment_reminder_days_before: the newest default equals DEFAULT_DAYS_BEFORE_DUE', () => {
    expect(newestColumnDefault(files, 'payment_reminder_days_before')?.days).toEqual([...DEFAULT_DAYS_BEFORE_DUE]);
  });

  it('payment_overdue_reminder_days: the newest default equals DEFAULT_OVERDUE_DAYS', () => {
    expect(newestColumnDefault(files, 'payment_overdue_reminder_days')?.days).toEqual([...DEFAULT_OVERDUE_DAYS]);
  });

  it('20261157 also moves the rows still holding the old defaults, in one transaction', () => {
    const text = stripSqlComments(
      readFileSync(join(ROOT, 'supabase', 'migrations', '20261157_invoice_reminder_schedule_defaults.sql'), 'utf8')
    );
    expect(text).toMatch(
      /SET payment_reminder_days_before = '\{3\}'::integer\[\]\s+WHERE payment_reminder_days_before = '\{3,1\}'::integer\[\]/
    );
    expect(text).toMatch(
      /SET payment_overdue_reminder_days = '\{3,7\}'::integer\[\]\s+WHERE payment_overdue_reminder_days = '\{1,3,7\}'::integer\[\]/
    );
    expect(text).toMatch(/^\s*BEGIN;/m);
    expect(text).toMatch(/^\s*COMMIT;/m);
  });

  it('negative fixture: a later migration restoring the old defaults is what the guard reads, and it differs', () => {
    const planted = [
      ...files,
      {
        name: '29999999_put_it_back.sql',
        text: "ALTER TABLE public.business_profiles ALTER COLUMN payment_reminder_days_before SET DEFAULT '{3,1}'::integer[], ALTER COLUMN payment_overdue_reminder_days SET DEFAULT '{1,3,7}'::integer[];",
      },
    ];
    expect(newestColumnDefault(planted, 'payment_reminder_days_before')!.days).toEqual([3, 1]);
    expect(newestColumnDefault(planted, 'payment_overdue_reminder_days')!.days).not.toEqual([...DEFAULT_OVERDUE_DAYS]);
  });

  it('negative fixture: a default written in a form the guard cannot read fails loudly (SA S3)', () => {
    const planted = [
      ...files,
      { name: '29999999_array_form.sql', text: 'ALTER TABLE public.business_profiles ALTER COLUMN payment_overdue_reminder_days SET DEFAULT ARRAY[1,3,7];' },
    ];
    expect(() => newestColumnDefault(planted, 'payment_overdue_reminder_days')).toThrow(/cannot read/);
  });

  it('negative fixture: a header comment naming a default does not count as setting it', () => {
    const commented = [
      { name: '00000001_a.sql', text: "ALTER COLUMN payment_overdue_reminder_days SET DEFAULT '{3,7}'::integer[];" },
      { name: '00000002_b.sql', text: "-- ALTER COLUMN payment_overdue_reminder_days SET DEFAULT '{1,3,7}'::integer[];" },
    ];
    expect(newestColumnDefault(commented, 'payment_overdue_reminder_days')!.days).toEqual([3, 7]);
  });
});

describe('2. the code reads both defaults from one module', () => {
  it('overdueMilestones re-exports the same list, not a copy', () => {
    expect(MILESTONES_DEFAULT).toBe(DEFAULT_OVERDUE_DAYS);
  });

  it('the service fallback names both constants and writes no literal list', () => {
    const src = code('lib/services/PaymentReminderService.ts');
    expect(src).toMatch(/from '@\/lib\/payments\/reminderSchedule'/);
    expect(src).toMatch(/daysBefore: DEFAULT_DAYS_BEFORE_DUE,/);
    expect(src).toMatch(/overdueDays: DEFAULT_OVERDUE_DAYS,/);
    expect(src).not.toMatch(/daysBefore: \[[\d,\s]+\]/);
    expect(src).not.toMatch(/overdueDays: \[[\d,\s]+\]/);
  });

  it('a stored list is still authoritative, and an empty one falls back', () => {
    const src = code('lib/services/PaymentReminderService.ts');
    expect(src).toMatch(/profile\.payment_reminder_days_before\?\.length\s*\?\s*profile\.payment_reminder_days_before/);
    expect(src).toMatch(/profile\.payment_overdue_reminder_days\?\.length\s*\?\s*profile\.payment_overdue_reminder_days/);
  });
});

describe("3. the collection agent starts the day after the chaser's last overdue reminder", () => {
  it('AGENT_TAIL_STARTS_AFTER_DAYS is the last overdue day', () => {
    expect(AGENT_TAIL_STARTS_AFTER_DAYS).toBe(LAST_OVERDUE_DAY);
  });

  it("the agent plan's find selects from the same day", () => {
    const plan = JSON.stringify(chaseOverdueInvoicesSteps);
    expect(plan).toContain(`"days":-${LAST_OVERDUE_DAY}`);
    /* And no other fixed day offset that could be a second boundary. */
    const fixed = [...plan.matchAll(/"days":(-?\d+)/g)].map(m => Number(m[1]));
    expect(fixed).toEqual([-LAST_OVERDUE_DAY]);
  });

  it("the agent's send function draws its boundary from the same rule", () => {
    const src = code('lib/services/InsightActionDispatchService.ts');
    expect(src).toMatch(/Math\.max\([^)]*AGENT_TAIL_STARTS_AFTER_DAYS\)/);
    expect(src).toMatch(/const tailBoundary = shiftBusinessDateKey\(todayKey, -tailStartsAfter\)/);
  });

  it('negative fixture: a [3,7,14] list would push the agent past the day its plan selects from', () => {
    const pushed = Math.max(14, AGENT_TAIL_STARTS_AFTER_DAYS);
    expect(pushed).not.toBe(LAST_OVERDUE_DAY);
  });
});

describe('4. the client spacing floor is held at the one pre-send gate', () => {
  it('is three calendar days', () => {
    expect(CLIENT_INVOICE_EMAIL_SPACING_DAYS).toBe(3);
    expect(nextAllowedInvoiceEmailDay('2026-12-07', '2026-12-08')).toBe('2026-12-10');
    expect(nextAllowedInvoiceEmailDay('2026-12-07', '2026-12-10')).toBeNull();
  });

  it('the gate asks it for the invoice job, defers, and names the day it may go', () => {
    const gate = code('lib/business-os/jobs/preSendGate.ts');
    expect(gate).toContain('nextAllowedInvoiceEmailDay(');
    expect(gate).toMatch(/if \(jobId === 'invoice_chase' && contactId\) \{/);
    expect(gate).toMatch(/reasons: \[CLIENT_SPACING_REASON\], defer: true, notBefore: spacing\.until/);
    /* After the owner's own press returns, and before the claim is written. */
    expect(gate.indexOf("if (jobId === 'invoice_chase' && contactId)")).toBeGreaterThan(gate.indexOf("if (sender === 'owner') {"));
    expect(gate.indexOf("if (jobId === 'invoice_chase' && contactId)")).toBeLessThan(gate.indexOf('const claimed = await record('));
  });

  it("the chaser moves a spaced row to the gate's day instead of dropping it", () => {
    const src = code('lib/services/PaymentReminderService.ts');
    expect(src).toMatch(/if \(gate\.defer && gate\.notBefore\) \{[\s\S]*?this\.reminderRepo\.reschedule\(/);
  });

  it('negative fixture: two days apart is refused', () => {
    expect(nextAllowedInvoiceEmailDay('2026-12-07', '2026-12-09')).not.toBeNull();
  });
});

describe('5. the owner-facing copy states the same schedule', () => {
  it.each(COPY_KEYS)('%s states the overdue days, in en, he and es', key => {
    for (const language of LANGUAGES) {
      const copy = DICTIONARIES[language][key];
      expect(typeof copy).toBe('string');
      expect([language, copyStatesOverdueDays(copy, DEFAULT_OVERDUE_DAYS, language)]).toEqual([language, true]);
      expect([language, copyStatesOverdueDays(copy, [1, 3, 7], language)]).toEqual([language, false]);
      expect([language, copyStatesOverdueDays(copy, [3, 7, 14], language)]).toEqual([language, false]);
    }
  });

  it('the card that offers the collection agent names the day it starts', () => {
    for (const language of LANGUAGES) {
      expect([language, DICTIONARIES[language][AGENT_KEY].includes(AGENT_START[language])]).toEqual([language, true]);
    }
  });

  it('the switch hint promises the three-day spacing per client and is gender-neutral in Hebrew', () => {
    expect(DICTIONARIES.en[HINT_KEY]).toMatch(/two emails about invoices within three days/);
    expect(DICTIONARIES.es[HINT_KEY]).toMatch(/dos correos sobre facturas con menos de tres días/);
    expect(DICTIONARIES.he[HINT_KEY]).toMatch(/שתי הודעות על חשבוניות בהפרש של פחות משלושה ימים/);
    expect(DICTIONARIES.he[HINT_KEY]).not.toMatch(/תוסיף/);
  });

  it('the Hebrew lines do not address the owner in the masculine', () => {
    for (const key of COPY_KEYS) {
      expect(DICTIONARIES.he[key]).not.toMatch(/אתה שולח/);
    }
  });

  it('no em dash in any of them', () => {
    for (const key of [...COPY_KEYS, HINT_KEY]) {
      for (const language of LANGUAGES) {
        expect(DICTIONARIES[language][key]).not.toContain('—');
      }
    }
  });

  it('negative fixture: the old copy is caught', () => {
    expect(copyStatesOverdueDays('Past due, it is chased for you on days 1, 3 and 7.', DEFAULT_OVERDUE_DAYS, 'en')).toBe(false);
    expect(copyStatesOverdueDays('on days 3, 7 and 14.', DEFAULT_OVERDUE_DAYS, 'en')).toBe(false);
    expect(copyStatesOverdueDays('נשלחת תזכורת בימים 1, 3 ו-7.', DEFAULT_OVERDUE_DAYS, 'he')).toBe(false);
    expect(copyStatesOverdueDays('se reclama por ti los días 3, 7 y 14.', DEFAULT_OVERDUE_DAYS, 'es')).toBe(false);
  });

  it('the list formatter writes each language the way the copy does', () => {
    expect(formatDayList([3, 7], 'en')).toBe('3 and 7');
    expect(formatDayList([3, 7], 'he')).toBe('3 ו-7');
    expect(formatDayList([3, 7], 'es')).toBe('3 y 7');
    expect(formatDayList([3, 7, 14], 'en')).toBe('3, 7 and 14');
  });
});

describe('6. the chaser never writes on consecutive days', () => {
  it('is exactly -3, 0, 3, 7', () => {
    expect(clientReminderDays()).toEqual([-3, 0, 3, 7]);
  });

  it('has no two reminders on consecutive days, nothing on day -1 or day 1, and every gap is at least the spacing', () => {
    const days = clientReminderDays(DEFAULT_DAYS_BEFORE_DUE, DEFAULT_OVERDUE_DAYS);
    expect(hasConsecutiveDays(days)).toBe(false);
    expect(days).not.toContain(-1);
    expect(days).not.toContain(1);
    for (let i = 1; i < days.length; i++) {
      expect(days[i] - days[i - 1]).toBeGreaterThanOrEqual(CLIENT_INVOICE_EMAIL_SPACING_DAYS);
    }
  });

  it('negative fixture: the old column defaults are caught as three mornings running', () => {
    const old = clientReminderDays([3, 1], [1, 3, 7]);
    expect(old).toEqual([-3, -1, 0, 1, 3, 7]);
    expect(hasConsecutiveDays(old)).toBe(true);
  });
});

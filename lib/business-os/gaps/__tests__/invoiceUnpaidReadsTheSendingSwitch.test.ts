/**
 * The unpaid-invoice card reads the switch that actually sends.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2: SA finding F-1 (OQ-13 a).
 *
 * Since 2026-11-09 (`f9acad90`) `chase_invoices_enabled` gates every invoice
 * reminder, and `payment_reminder_enabled` gates nothing: it defaults TRUE and
 * has no UI. The `invoice_unpaid` gap still decided "the chaser will get to
 * this" from `payment_reminder_enabled`, so a business with the invoice chaser
 * switched OFF was shown "your reminders go on days 1, 3 and 7" and a next
 * reminder date, and none ever went out. That is audit finding 2's failure, on
 * the Needs-you card.
 *
 * The card's two promises ride on one fact, `chaseOn`:
 *   `chaseDays`        "your reminders go on days ..."
 *   `nextReminderAt`   "the next one goes on ..."
 * Both must follow `chase_invoices_enabled`, whatever `payment_reminder_enabled`
 * says.
 *
 * Same fake client as the sibling suites: it ignores filters and answers with
 * the whole table, and `maybeSingle` answers with the first row.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger = {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    child: () => logger,
  };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {
  payment_invoices: [],
  payment_reminders: [],
  business_profiles: [],
};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'then') {
              return (resolve: (v: unknown) => unknown) =>
                resolve({ data: tables[table] ?? [], error: null });
            }
            if (prop === 'maybeSingle') {
              return () => Promise.resolve({ data: (tables[table] ?? [])[0] ?? null, error: null });
            }
            return () => builder;
          },
        }
      );
      return builder;
    },
  },
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { findGaps } from '../findGaps';

const NOW = new Date('2026-09-25T12:00:00.000Z');

const dueDaysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

/* Day 2 with milestones {1,3,7}: day 3 is the next step, so a chaser that is
   on has something to promise. */
const invoice = (): Row => ({
  id: 'i1',
  contact_id: 'c1',
  client_name: 'Dana Levi',
  amount: 500,
  currency: 'ILS',
  status: 'overdue',
  due_date: dueDaysAgo(2),
  created_at: dueDaysAgo(30),
});

async function theItem() {
  const [gap] = await findGaps('user-1', { only: ['invoice_unpaid'], now: NOW });
  return gap?.items?.[0];
}

beforeEach(() => {
  tables.payment_invoices = [invoice()];
  tables.payment_reminders = [];
});

describe('the invoice chaser switched OFF', () => {
  it('promises no schedule and no next reminder, even with payment_reminder_enabled still true', async () => {
    tables.business_profiles = [
      { payment_overdue_reminder_days: [1, 3, 7], chase_invoices_enabled: false, payment_reminder_enabled: true },
    ];

    const item = await theItem();

    expect(item).toBeDefined();
    expect(item?.chaseDays).toBeUndefined();
    expect(item?.nextReminderAt).toBeUndefined();
  });

  it('a missing value reads as off: nothing is promised that nobody will send', async () => {
    tables.business_profiles = [{ payment_overdue_reminder_days: [1, 3, 7], payment_reminder_enabled: true }];

    const item = await theItem();

    expect(item?.chaseDays).toBeUndefined();
    expect(item?.nextReminderAt).toBeUndefined();
  });

  it('a business with no profile row reads as off', async () => {
    tables.business_profiles = [];

    const item = await theItem();

    expect(item?.chaseDays).toBeUndefined();
    expect(item?.nextReminderAt).toBeUndefined();
  });
});

describe('the invoice chaser switched ON', () => {
  it('states the owner\'s schedule and the next date, even with payment_reminder_enabled false', async () => {
    tables.business_profiles = [
      { payment_overdue_reminder_days: [1, 3, 7], chase_invoices_enabled: true, payment_reminder_enabled: false },
    ];

    const item = await theItem();

    expect(item?.chaseDays).toEqual([1, 3, 7]);
    expect(item?.nextReminderAt).toBeDefined();
    /* Day 3 after the due date, at midday. */
    const due = new Date(dueDaysAgo(2));
    const expected = new Date(`${due.toISOString().slice(0, 10)}T12:00:00Z`);
    expected.setUTCDate(expected.getUTCDate() + 3);
    expect(item?.nextReminderAt).toBe(expected.toISOString());
  });
});

describe('the source', () => {
  const definitions = readFileSync(
    join(process.cwd(), 'lib', 'business-os', 'gaps', 'definitions.ts'),
    'utf8'
  )
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  it('selects the sending switch and no longer reads payment_reminder_enabled anywhere', () => {
    expect(definitions).toContain(".select('payment_overdue_reminder_days, chase_invoices_enabled')");
    expect(definitions).toContain('const chaseOn = reminderProfile?.chase_invoices_enabled === true;');
    expect(definitions).not.toContain('payment_reminder_enabled');
  });
});

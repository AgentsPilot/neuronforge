/**
 * Payment terms decide when a debt is owed. Nothing may chase before that.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A business agrees terms with its client — the proposal's own
 * `payment_terms_days`, the business default, or thirty days — and
 * `dueDateFromTerms` turns that into `payment_invoices.due_date`.
 *
 * Three surfaces select invoices and every one of them can offer a chase:
 *
 *   PaymentReminderService   fires on milestone days AFTER the due date. Right
 *                            from the start.
 *   cash_ar_overdue          selects `due_date < today - 7`. Right.
 *   cash_revenue_at_risk     aged by `created_at`, which is correct for the
 *                            FINDING and was wrong for the action.
 *   invoice_unpaid (here)    selected every issued invoice, with no date test
 *                            at all, and put "Chase payment" on each.
 *
 * Five real invoices were chased before they were owed, by up to nineteen
 * days. This pins the gap's half; `InsightActionDispatchService.test.ts` pins
 * the send's, and `CashRevenueAtRiskDetector.test.ts` the detector's.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = { payment_invoices: [], payment_reminders: [] };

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
            return () => builder;
          },
        }
      );
      return builder;
    },
  },
}));

import { findGaps } from '../findGaps';

const NOW = new Date('2026-10-29T12:00:00.000Z');

const day = (offset: number) =>
  new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

const invoice = (overrides: Row = {}): Row => ({
  id: 'i1',
  contact_id: 'c1',
  amount: 500,
  currency: 'ILS',
  client_name: 'Dana Levi',
  status: 'sent',
  created_at: day(-20),
  due_date: day(-5),
  ...overrides,
});

async function run() {
  const [gap] = await findGaps('user-1', { only: ['invoice_unpaid'], now: NOW });
  return gap;
}

beforeEach(() => {
  tables.payment_invoices = [];
  tables.payment_reminders = [];
});

describe('an invoice the client still has time to pay', () => {
  it('is not on the card', async () => {
    /* Raised twenty days ago on forty-five-day terms: outstanding, not late. */
    tables.payment_invoices = [invoice({ due_date: day(25) })];

    expect(await run()).toBeUndefined();
  });

  it('nor is one falling due today', async () => {
    /* They have until the end of the day they were given. */
    tables.payment_invoices = [invoice({ due_date: day(0) })];

    expect(await run()).toBeUndefined();
  });

  it('nor one with no due date, which is a different card', async () => {
    /* Not nothing — `invoice_no_due_date` asks the owner to supply one — but
       not a debt anybody is late on either. */
    tables.payment_invoices = [invoice({ due_date: null })];

    expect(await run()).toBeUndefined();
  });

  it('but a genuinely late one still is', async () => {
    tables.payment_invoices = [invoice({ due_date: day(-5) })];

    expect((await run())?.count).toBe(1);
  });
});

/*
 * "Past due" is asked on the BUSINESS's calendar, not in UTC.
 *
 * `due_date` is a calendar date the owner gave their client. Compared with
 * the UTC date, an invoice turned late hours away from the owner's own
 * midnight: a day early for a business west of UTC, a day late east of it.
 * `user_preferences.timezone` is the authority (CLAUDE.md § Currency &
 * Timezone); with none stored the comparison is UTC, as it always was.
 *
 * The fake answers `maybeSingle()` with whatever the table holds, so the
 * preferences "table" is a single object here rather than a list.
 */
describe('today is the business calendar date', () => {
  const runAt = async (now: Date) => {
    const [gap] = await findGaps('user-1', { only: ['invoice_unpaid'], now });
    return gap;
  };
  const setZone = (timezone: string | null) => {
    (tables as Record<string, unknown>).user_preferences = timezone ? { timezone } : null;
  };

  afterEach(() => setZone(null));

  it('in Los Angeles, an invoice due today is not late though UTC has moved on', async () => {
    /* 03:00 UTC on the 29th is 20:00 on the 28th in Los Angeles. */
    setZone('America/Los_Angeles');
    tables.payment_invoices = [invoice({ due_date: '2026-10-28' })];

    expect(await runAt(new Date('2026-10-29T03:00:00.000Z'))).toBeUndefined();
  });

  it('in Israel, an invoice due yesterday is late though UTC is still on that day', async () => {
    /* 22:30 UTC on the 29th is 00:30 on the 30th in Israel. */
    setZone('Asia/Jerusalem');
    tables.payment_invoices = [invoice({ due_date: '2026-10-29' })];

    expect((await runAt(new Date('2026-10-29T22:30:00.000Z')))?.count).toBe(1);
  });

  it('with no timezone stored, the comparison is UTC, exactly as before', async () => {
    setZone(null);
    tables.payment_invoices = [invoice({ due_date: '2026-10-28' })];

    expect((await runAt(new Date('2026-10-29T03:00:00.000Z')))?.count).toBe(1);
  });
});

/**
 * `getChaserSwitches`: the switch half of the "who handles this" facts.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A slice 4 (J-R4, J-R5). What the resolver depends on:
 *
 *   one read, user-scoped   `.eq('user_id', …)`, one `business_profiles` select
 *                           of the handed-in columns plus the reminder days
 *   `=== true` only         a null or missing value is off, never a promise
 *   no row                  every switch off, days null; NOT an error (SR-7)
 *   unreadable              an error, never "all off", logged once at error,
 *                           so the resolver can say "unknown" (J-R5)
 *   the column union        equal to the registry's own `column` type, so a new
 *                           chaser cannot be read under a name the repository
 *                           does not accept
 *
 * The client is injected through the constructor, so no network is involved.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockLogError = jest.fn();
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    error: (...a: unknown[]) => mockLogError(...a),
  }),
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { BusinessProfileRepository, type ChaserSwitchColumn } from '../BusinessProfileRepository';
import { OPERATIONAL_AUTOMATIONS, type OperationalAutomation } from '@/lib/business-os/gaps/automations';

const USER = '0b6c1d3e-2f4a-4b5c-8d6e-7f8091a2b3c4';

function clientReturning(result: { data: unknown; error: unknown }) {
  const ops: Array<[string, unknown[]]> = [];
  const tables: string[] = [];
  const builder: Record<string, unknown> = {
    select: (...a: unknown[]) => (ops.push(['select', a]), builder),
    eq: (...a: unknown[]) => (ops.push(['eq', a]), builder),
    maybeSingle: () => Promise.resolve(result),
  };
  return {
    ops,
    tables,
    client: {
      from(table: string) {
        tables.push(table);
        return builder;
      },
    },
  };
}

const COLUMNS: ChaserSwitchColumn[] = ['chase_invoices_enabled', 'chase_quotes_enabled', 'lead_autosend_enabled'];

beforeEach(() => mockLogError.mockReset());

describe('getChaserSwitches', () => {
  it('reads the handed-in columns and the reminder days, scoped to the user, in one select', async () => {
    const fake = clientReturning({ data: { chase_invoices_enabled: true }, error: null });
    const repo = new BusinessProfileRepository(fake.client as never);

    await repo.getChaserSwitches(USER, COLUMNS);

    expect(fake.tables).toEqual(['business_profiles']);
    expect(fake.ops).toContainEqual([
      'select',
      ['chase_invoices_enabled, chase_quotes_enabled, lead_autosend_enabled, payment_overdue_reminder_days'],
    ]);
    expect(fake.ops).toContainEqual(['eq', ['user_id', USER]]);
  });

  it('counts a switch as on only when it is exactly true', async () => {
    const fake = clientReturning({
      data: {
        chase_invoices_enabled: true,
        chase_quotes_enabled: null,
        lead_autosend_enabled: 'true',
        payment_overdue_reminder_days: [3, 7, 14],
      },
      error: null,
    });
    const repo = new BusinessProfileRepository(fake.client as never);

    const result = await repo.getChaserSwitches(USER, COLUMNS);

    expect(result.error).toBeNull();
    expect(result.data).toEqual({ on: ['chase_invoices_enabled'], overdueReminderDays: [3, 7, 14] });
  });

  it('reads a business with no profile row as every switch off, not as an error', async () => {
    const fake = clientReturning({ data: null, error: null });
    const repo = new BusinessProfileRepository(fake.client as never);

    const result = await repo.getChaserSwitches(USER, COLUMNS);

    expect(result).toEqual({ data: { on: [], overdueReminderDays: null }, error: null });
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it('returns an error, never "all off", when the read fails, and logs it once', async () => {
    const fake = clientReturning({ data: null, error: { message: 'column does not exist', code: '42703' } });
    const repo = new BusinessProfileRepository(fake.client as never);

    const result = await repo.getChaserSwitches(USER, COLUMNS);

    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
    expect(mockLogError).toHaveBeenCalledTimes(1);
  });

  it('treats non-array reminder days as unset (the default lives in overdueMilestones)', async () => {
    const fake = clientReturning({ data: { payment_overdue_reminder_days: '3,7' }, error: null });
    const repo = new BusinessProfileRepository(fake.client as never);

    const result = await repo.getChaserSwitches(USER, COLUMNS);

    expect(result.data?.overdueReminderDays).toBeNull();
  });
});

describe('the column union', () => {
  it('accepts exactly the registry columns', () => {
    /* A compile-time check that every registry column is a ChaserSwitchColumn … */
    const fromRegistry: ChaserSwitchColumn[] = OPERATIONAL_AUTOMATIONS.map(
      (automation: OperationalAutomation) => automation.column
    );
    /* … and a run-time check that the union names nothing the registry lacks. */
    const UNION: Record<ChaserSwitchColumn, true> = {
      lead_autosend_enabled: true,
      chase_invoices_enabled: true,
      chase_intake_enabled: true,
      meeting_reminder_enabled: true,
      auto_complete_meetings_enabled: true,
      chase_quotes_enabled: true,
      abandoned_recovery_enabled: true,
      intake_reminder_enabled: true,
    };
    expect([...new Set(fromRegistry)].sort()).toEqual(Object.keys(UNION).sort());
  });
});

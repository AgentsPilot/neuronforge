/**
 * An invoice is the AGENT's only after the chaser's last overdue day.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Reported on a live card (four invoices to one client, 2026-12-09): two due
 * 12 days ago, one due 5 days ago (the owner reminded on Dec 6), one due 3 days
 * ago. All four said "Your agent is chasing this for you". `coveredByAgent`
 * bounds only the agent's END, so days 3 and 5, which are the chaser's, read
 * as the agent's.
 *
 * Owner decision 2026-12-09: the chaser owns overdue days up to its last
 * milestone (3 and 7 by default); the collection agent takes over after that
 * (day 8), by the one rule in `jobs/agentStatements.ts`.
 *
 * The definition is called directly with an agent coverage map (the agent
 * covers invoices up to 60 days late), so the only thing deciding "agent" or
 * "chaser" is the rule under test. The dates the card names are asserted in
 * the second describe (owner decision 2026-12-09, "keep as built").
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'then') {
              return (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null });
            }
            return () => builder;
          },
        }
      );
      return builder;
    },
  },
}));

jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: 'Asia/Jerusalem', error: null }) },
}));
/* The live collection agent, when a test puts one in `tables.__agents`. */
jest.mock('@/lib/repositories/AgentRepository', () => ({
  agentRepository: { findScheduled: async () => ({ data: tables.__agents ?? [], error: null }) },
}));

import { GAP_DEFINITIONS } from '../definitions';
import type { AgentCoverage } from '../coverage';
import type { GapId } from '../types';

/* 10:00 in Israel on 2026-12-09. */
const NOW = new Date('2026-12-09T08:00:00.000Z');

const invoice = (id: string, number: string, due: string): Row => ({
  id,
  contact_id: 'c1',
  amount: 300,
  currency: 'ILS',
  client_name: 'Tal Omer',
  status: 'sent',
  created_at: '2026-11-01T10:00:00.000Z',
  due_date: due,
  invoice_number: number,
  booking_id: null,
});

const definition = GAP_DEFINITIONS.find(d => d.id === 'invoice_unpaid')!;
/* An agent is live and chases invoices up to 60 days late. */
const AGENT_COVERS: AgentCoverage = new Map<GapId, number>([['invoice_unpaid', 60]]);

async function handlers(): Promise<Record<string, string | undefined>> {
  const items = await definition.find('user-1', NOW, AGENT_COVERS);
  return Object.fromEntries(items.map(item => [item.invoiceNumber as string, item.handledBy]));
}

beforeEach(() => {
  for (const key of Object.keys(tables)) delete tables[key];
  tables.payment_invoices = [
    invoice('i23', 'INV-00023', '2026-11-27'),
    invoice('i24', 'INV-00024', '2026-11-27'),
    invoice('i31', 'INV-00031', '2026-12-04'),
    invoice('i34', 'INV-00034', '2026-12-06'),
  ];
  /* The owner's own press on INV-00031, on Dec 6. */
  tables.payment_reminders = [
    {
      invoice_id: 'i31',
      status: 'sent',
      reminder_type: 'overdue',
      scheduled_at: '2026-12-06T10:00:00.000Z',
      sent_at: '2026-12-06T10:00:00.000Z',
      metadata: { via: 'invoice_chase', askedByAPerson: true, sender: 'owner' },
    },
  ];
});

describe('who is chasing each invoice', () => {
  it('days 3 and 5 are the chaser\'s; days 12 are the agent\'s', async () => {
    const by = await handlers();

    expect(by['INV-00034']).toBe('chaser');
    expect(by['INV-00031']).toBe('chaser');
    expect(by['INV-00023']).toBe('agent');
    expect(by['INV-00024']).toBe('agent');
  });

  it('day 7, the chaser\'s last overdue day, is still the chaser\'s; day 8 is the agent\'s', async () => {
    tables.payment_invoices = [
      invoice('d7', 'DAY-7', '2026-12-02'),
      invoice('d8', 'DAY-8', '2026-12-01'),
    ];
    tables.payment_reminders = [];

    const by = await handlers();

    expect(by['DAY-7']).toBe('chaser');
    expect(by['DAY-8']).toBe('agent');
  });

  /*
   * The case that proves the check can fail: under the old rule (the agent's
   * end bound alone) a day-3 invoice with an agent live read "agent".
   */
  it('the old end-only rule would have said "agent" for day 3; the new one does not', async () => {
    tables.payment_invoices = [invoice('i34', 'INV-00034', '2026-12-06')];
    tables.payment_reminders = [];

    const overdueDays = 3;
    /* The old test, by itself: */
    expect(overdueDays <= (AGENT_COVERS.get('invoice_unpaid') as number)).toBe(true);
    /* The definition now: */
    expect((await handlers())['INV-00034']).toBe('chaser');
  });
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DATES THE CARD NAMES (owner decision 2026-12-09, "keep as built").
 *
 * The chaser works each invoice on its own days, held by the client spacing
 * (no two invoice emails within 3 calendar days). After the chaser's last
 * overdue day the agent sends one weekly statement per client: its date is the
 * first agent run on or after its own last statement + 7 days and anyone's last
 * invoice email + 3 days. It used to be every send + 7, so the owner's own
 * Dec 6 press dated every invoice Dec 13.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('the next date on each invoice', () => {
  /* Weekly, next run tomorrow 09:00 UTC. */
  const AGENT = {
    status: 'active',
    next_run: '2026-12-10T09:00:00.000Z',
    schedule_cron: '0 9 * * 1',
    agent_config: { business_os_automation: { id: 'chase_overdue_invoices' } },
  };

  async function dates(): Promise<Record<string, string | undefined>> {
    const items = await definition.find('user-1', NOW, AGENT_COVERS);
    return Object.fromEntries(items.map(item => [item.invoiceNumber as string, item.nextReminderAt]));
  }

  beforeEach(() => {
    /* The chaser switched on, so its own dates are named. The fake answers a
       single-row read with whatever the table holds. */
    (tables as Record<string, unknown>).business_profiles = {
      payment_overdue_reminder_days: null,
      chase_invoices_enabled: true,
    };
    tables.__agents = [AGENT];
  });

  it("Tal's four invoices: the chaser's own days, and one agent date that is not press + 7", async () => {
    const at = await dates();

    /* Day 3 is today; the owner's Dec 6 press is three days back, so it may go. */
    expect(at['INV-00034']).toBe('2026-12-09T12:00:00.000Z');
    /* Day 5 now; its next is day 7, Dec 11. */
    expect(at['INV-00031']).toBe('2026-12-11T12:00:00.000Z');
    /* The agent's next run. The old rule said Dec 6 + 7 = Dec 13. */
    expect(at['INV-00023']).toBe('2026-12-10T09:00:00.000Z');
    expect(at['INV-00024']).toBe('2026-12-10T09:00:00.000Z');
    expect(at['INV-00023']?.startsWith('2026-12-13')).toBe(false);
  });

  it("a chaser milestone inside the client's 3-day spacing shows the day it will really go", async () => {
    /* Somebody wrote to this client about another invoice yesterday, Dec 8. */
    tables.payment_reminders = [
      ...tables.payment_reminders,
      {
        invoice_id: 'i23',
        status: 'sent',
        reminder_type: 'overdue',
        scheduled_at: '2026-12-08T09:00:00.000Z',
        sent_at: '2026-12-08T09:00:00.000Z',
        metadata: { via: 'invoice_chase', askedByAPerson: true, sender: 'owner' },
      },
    ];

    /* INV-00034's day 3 is today, Dec 9; the spacing lets it go on Dec 11. */
    expect((await dates())['INV-00034']).toBe('2026-12-11T12:00:00.000Z');
  });

  it("the agent's own last statement holds its weekly cadence", async () => {
    /* The agent's statement on Dec 7: the next is on or after Dec 14, so the
       weekly run after Dec 10, which is Dec 17. */
    tables.payment_reminders = [
      ...tables.payment_reminders,
      {
        invoice_id: 'i23',
        status: 'sent',
        reminder_type: 'overdue',
        scheduled_at: '2026-12-07T09:00:00.000Z',
        sent_at: '2026-12-07T09:00:00.000Z',
        metadata: { via: 'invoice_chase', sender: 'agent:chase_overdue_invoices' },
      },
    ];

    const at = await dates();
    expect(at['INV-00023']).toBe('2026-12-17T09:00:00.000Z');
    expect(at['INV-00024']).toBe('2026-12-17T09:00:00.000Z');
  });
});

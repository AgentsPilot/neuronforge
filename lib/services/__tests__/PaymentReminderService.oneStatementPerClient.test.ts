/**
 * One statement per client per day, however many debts they are late on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPORTED BY THE OWNER, 2026-11-26: "I got 8 emails today on invoices. These
 * are the same invoices."
 *
 * They were right twice over. Measured on the live account, one client, every
 * debt ₪400 and due 19 November:
 *
 *   13:40:10 … 13:40:13   SIX overdue chases, one per late instalment
 *   14:40, 15:40, 15:40   an invoice raised for three of those same debts,
 *                         emailed, and then chased AGAIN as an invoice
 *
 * Thirteen emails for about six debts. Nothing was duplicated in the sense of a
 * row written twice: every send was a correct, deduped, once-only reminder
 * about a genuinely distinct database row. Three separate faults compose:
 *
 *   1. the chaser deduped per ITEM, so N late items meant N emails in one run.
 *      `findRecentByContact` existed for exactly this and was wired only into
 *      the agent path — this cron kept asking per invoice and per instalment,
 *      each blind to the other
 *
 *   2. billing a chased instalment moved the dedupe key from `installment_id`
 *      to `invoice_id`, and a brand-new invoice can never have history, so the
 *      24-hour floor was bypassed BY CONSTRUCTION rather than by accident
 *
 *   3. a stage billed after its own due date is born overdue: INV-00062 was
 *      created at 14:40:06 and chased at 14:40:12. Six seconds. The invoice IS
 *      the first request for the money, so nothing is owed-and-ignored yet
 *
 * This is the third visit from this family. `PaymentReminderService.spacing`
 * covers the 2026-10-05 report ("I get reminder for invoices every day, the
 * same invoices"), where the floor was scoped to one reminder TYPE and the
 * three lists could not see each other. Same shape, one level up: the floor was
 * scoped to one ROW and the rows cannot see each other.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THERE IS NO GROUPING STEP
 *
 * Consolidation falls out of the key. Asked of the contact, the first late item
 * of a client sends and every other item of that client no-ops, because the
 * reminder just written is `pending` and `pending` counts. Nothing collects the
 * debts into one email; one email simply happens to be what the client gets.
 * ─────────────────────────────────────────────────────────────────────────────
 * 2026-12-10: THE GUARANTEE MOVED ONE LAYER DOWN. THIS SUITE FOLLOWED IT.
 *
 * The never-early work removed the client floor from THIS layer on purpose, and
 * said why in `PaymentReminderService` itself: the floor lost steps. INV-00034,
 * due and raised on 6 December, never got its day-1 or day-3 note because the
 * same client had been emailed about other invoices on those mornings. A floor
 * that suppresses the ROW cannot tell "already told them" from "never told
 * them".
 *
 * So the row is now always written, inside its step's bound, and the client's
 * email spacing is enforced once, at the send:
 *
 *   - `lib/business-os/jobs/__tests__/clientSpacing.test.ts` — three calendar
 *     days between any two invoice emails to one client, atomic per client, and
 *     it DEFERS rather than sends when the history cannot be read
 *   - `lib/business-os/jobs/__tests__/everySenderPassesTheGate.guard.test.ts` —
 *     this cron's sender is one of the senders that must pass that gate
 *
 * Those two are now where "I got 8 emails today" is guarded. What this suite
 * still owns is everything the SCHEDULING layer must get right: a row per debt
 * and no more, the newborn-invoice grace (deferred, never skipped), the debt
 * recognised under both its names, and nothing written for a debt that is not
 * late. Six expectations below were rewritten to assert those rather than the
 * old per-client collapse; none was deleted, and the two mechanisms named above
 * must both stay green or this incident is unguarded.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

/* Writes `payment_events` through its own client; the caller ignores the
   result, so the shape it already tolerates is kept here minus the request. */
jest.mock('@/lib/services/PaymentEventService', () => ({
  ...jest.requireActual('@/lib/services/PaymentEventService'),
  emitPaymentEvent: async () => ({
    data: null,
    error: new Error('payment events are not written in unit tests'),
  }),
}));

import { PaymentReminderService } from '../PaymentReminderService';

const DAY = 86_400_000;
const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = 'contact-late-on-everything';
const OTHER_CONTACT = 'contact-late-on-one-thing';

/** The business day the service is told it is, so "7 days late" is exact. */
const TODAY = '2026-11-26';
const DUE = '2026-11-19';

type Row = Record<string, unknown>;

interface Scenario {
  invoices?: Row[];
  installments?: Row[];
  /** Debts already chased under their instalment identity. */
  debtChasedAsStage?: boolean;
  /** Make the client-history read fail, to prove the direction it fails in. */
  clientHistoryError?: boolean;
}

/**
 * A chainable Supabase stub.
 *
 * Every filter returns itself and the object is awaitable, which is all the two
 * scans and the one status update in `processOverdueItems` need. `from()` hands
 * back a fresh builder each call, so the instalment SELECT and the instalment
 * UPDATE on the same table stay distinguishable.
 */
function supabaseStub(scenario: Scenario) {
  const marked: Row[] = [];

  const from = (table: string) => {
    let updating = false;

    const api: Record<string, unknown> = {
      select: () => api,
      in: () => api,
      is: () => api,
      or: () => api,
      lt: () => api,
      eq: () => api,
      not: () => api,
      order: () => api,
      limit: () => api,
      single: () => api,
      maybeSingle: () => api,
      update: (patch: Row) => {
        updating = true;
        marked.push({ table, ...patch });
        return api;
      },
      then: (resolve: (value: unknown) => unknown) => {
        const data = updating
          ? null
          : table === 'payment_invoices'
            ? (scenario.invoices ?? [])
            : table === 'payment_plan_installments'
              ? (scenario.installments ?? [])
              : [];
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };

    return api;
  };

  return { client: { from } as never, marked };
}

/**
 * The service with the collaborators this path touches replaced.
 *
 * `scheduleReminder` is stubbed AND feeds `chasedClients`, which is what makes
 * this a faithful model rather than a convenient one: in production the row it
 * writes is `pending`, and `findRecentByContact` counting `pending` is the
 * entire mechanism under test. A stub that recorded the call without making it
 * visible to the next read would test nothing.
 */
function serviceFor(scenario: Scenario) {
  const { client, marked } = supabaseStub(scenario);
  const service = new PaymentReminderService(client);

  const chasedClients = new Set<string>();
  const scheduled: Row[] = [];

  jest.spyOn(service, 'getUserReminderConfig').mockResolvedValue({
    enabled: true,
    daysBefore: [3],
    overdueDays: [1, 3, 7],
    channels: ['email'],
    defaultChannel: 'email',
    chaseOverdue: true,
  } as never);

  jest.spyOn(service, 'scheduleReminder').mockImplementation(async (_userId, row) => {
    const entry = row as unknown as Row;
    scheduled.push(entry);
    if (typeof entry.contactId === 'string') chasedClients.add(entry.contactId);
    return { data: { id: `reminder-${scheduled.length}` }, error: null } as never;
  });

  const repo = {
    findRecentByContact: jest.fn(async (contactId: string) => {
      if (scenario.clientHistoryError) {
        return { data: null, error: new Error('could not read reminders') };
      }
      return { data: chasedClients.has(contactId) ? [{ id: 'already' }] : [], error: null };
    }),
    findRecentForInvoiceDebt: jest.fn(async () => ({
      data: scenario.debtChasedAsStage ? [{ id: 'chased-as-stage' }] : [],
      error: null,
    })),
    findRecentByInvoice: jest.fn(async () => ({ data: [], error: null })),
    findRecentByInstallment: jest.fn(async () => ({ data: [], error: null })),
  };

  (service as unknown as { reminderRepo: unknown }).reminderRepo = repo;
  /* The clock and the send window are not what these tests are about, and both
     have their own suites (`reminderSendWindow`, `PaymentReminderService.overdueDays`). */
  (service as unknown as { isSendHour: unknown }).isSendHour = async () => true;
  (service as unknown as { businessToday: unknown }).businessToday = async () => TODAY;
  (service as unknown as { businessZone: unknown }).businessZone = async () => 'UTC';

  return { service, repo, scheduled, marked };
}

/** A late instalment of the client who is late on everything. */
const stage = (id: string, contactId = CONTACT): Row => ({
  id,
  user_id: USER,
  contact_id: contactId,
  due_date: DUE,
});

/** A late invoice, raised long enough ago to be chaseable. */
const invoice = (id: string, overrides: Row = {}): Row => ({
  id,
  user_id: USER,
  contact_id: CONTACT,
  due_date: DUE,
  booking_id: null,
  payment_terms: null,
  created_at: new Date(Date.now() - 10 * DAY).toISOString(),
  ...overrides,
});

describe('a client late on six things', () => {
  const sixStages = ['s1', 's2', 's3', 's4', 's5', 's6'].map(id => stage(id));

  it('gets one row per debt and no more, all for the one client', async () => {
    /*
     * The reported burst was six emails between 13:40:10 and 13:40:13. Six ROWS
     * is now correct and six EMAILS is still wrong: each debt owns a row inside
     * its own step's bound, and the gate named in this file's header lets one
     * through and defers the rest. What this layer must not do is write a debt
     * twice, which is what a count above six would mean.
     */
    const { service, scheduled } = serviceFor({ installments: sixStages });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(6);
    expect(scheduled.map(row => row.installmentId)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6']);
    expect(new Set(scheduled.map(row => row.contactId))).toEqual(new Set([CONTACT]));
  });

  it('and every one of the six is still marked overdue', async () => {
    /*
     * THE REGRESSION THIS FIX NEARLY SHIPPED. The gate cannot be a `continue`:
     * the loop body carries on past it to stamp the period `overdue`, and five
     * of six stages left `pending` would misreport the debt in the drawer, the
     * money page and the reports at once — while the emails looked fixed.
     *
     * Suppressing the EMAIL is the whole of the change. It must not touch what
     * the data says is owed.
     */
    const { service, marked } = serviceFor({ installments: sixStages });

    await service.processOverdueItems();

    const stamped = marked.filter(
      row => row.table === 'payment_plan_installments' && row.status === 'overdue'
    );
    expect(stamped).toHaveLength(6);
  });

  it('and a different client is still chased in the same run', async () => {
    /*
     * The floor is per client, not per run. A run that fell silent after one
     * email would be a far worse bug than the one being fixed, and an
     * account-wide flag would read exactly like this test passing.
     */
    const { service, scheduled } = serviceFor({
      installments: [...sixStages, stage('other-1', OTHER_CONTACT)],
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(7);
    expect(new Set(scheduled.map(row => row.contactId))).toEqual(
      new Set([CONTACT, OTHER_CONTACT])
    );
    /* The point of the test, unchanged: the second client is not starved by the
       first one's six debts. An account-wide floor would show up here as one
       row, or as rows for only the first contact. */
    expect(scheduled.filter(row => row.contactId === OTHER_CONTACT)).toHaveLength(1);
  });
});

describe('the same debt under its two names', () => {
  it('is not chased as an invoice when it was chased as an instalment', async () => {
    /* 13:40 as instalment 338a7712, 14:40 as INV-00062. One ₪400 debt. */
    const { service, scheduled } = serviceFor({
      invoices: [invoice('inv-already-chased')],
      debtChasedAsStage: true,
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(0);
  });

  it('is chased when the debt has no earlier identity', async () => {
    /* An ad-hoc invoice with no instalments behind it must still be chased;
       the check abstains rather than suppressing. */
    const { service, scheduled } = serviceFor({
      invoices: [invoice('inv-adhoc')],
      debtChasedAsStage: false,
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].invoiceId).toBe('inv-adhoc');
  });

  it('writes both passes of a run, and the gate is what makes it one email', async () => {
    /*
     * Both passes run in one invocation, invoices first. Each writes its own
     * row now: the invoice debt and the instalment debt are different rows and
     * neither may be dropped, because dropping is how INV-00034 lost its note.
     * The client hears once because both rows meet the same per-client gate at
     * send time, which this file's header names.
     *
     * The ordering assertion is the part worth keeping: the invoice pass runs
     * first, so a regression that reversed the passes, or ran only one of them,
     * shows up here.
     */
    const { service, scheduled } = serviceFor({
      invoices: [invoice('inv-1')],
      installments: [stage('s1')],
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(2);
    expect(scheduled[0].invoiceId).toBe('inv-1');
    expect(scheduled[1].installmentId).toBe('s1');
  });
});

describe('an invoice raised after its own due date', () => {
  it('is not chased in the minute it is sent: the row waits for the grace to end', async () => {
    /*
     * INV-00062: created 14:40:06, chased 14:40:12. Six seconds.
     *
     * The grace is now a `scheduledAt` in the future rather than a skip, and
     * `PaymentReminderService` says why: "DEFERRED to the end of the grace, not
     * skipped: skipping is how [the note was lost]". So a row exists and the
     * thing that must be true is that it cannot go out now.
     */
    const { service, scheduled } = serviceFor({
      invoices: [invoice('inv-newborn', { created_at: new Date().toISOString() })],
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(1);
    expect(Date.parse(String(scheduled[0].scheduledAt))).toBeGreaterThan(Date.now() + 60_000);
  });

  it('but is chased once it has been sitting a day', async () => {
    /*
     * The grace is a floor, not an amnesty. A debt that stays unpaid must still
     * be chased, or this fix would turn a nuisance into lost money.
     */
    const { service, scheduled } = serviceFor({
      invoices: [
        invoice('inv-day-old', { created_at: new Date(Date.now() - 2 * DAY).toISOString() }),
      ],
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(1);
  });

  it('and an invoice with no creation time is not held back', async () => {
    /* An unreadable date must not silently stop a debt being chased for ever;
       the other two floors still apply to it. */
    const { service, scheduled } = serviceFor({
      invoices: [invoice('inv-undated', { created_at: null })],
    });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(1);
  });
});

describe('when the client history cannot be read', () => {
  it('nobody is chased', async () => {
    /*
     * FAILS CLOSED, and deliberately the opposite way round from the spacing
     * floor in `PaymentReminderService.spacing`, which sends when its check
     * errors because "an invoice silently never chased is money".
     *
     * The asymmetry is the point. That floor decides WHETHER a debt is ever
     * chased; this one decides whether a client hears about it twice in a day.
     * An unreadable history is the moment a duplicate is most likely, this cron
     * re-runs within the hour, and the milestones are days apart — so the cost
     * of waiting is an hour and the cost of guessing is the reported bug.
     */
    const { service, scheduled, repo } = serviceFor({
      installments: [stage('s1')],
      invoices: [invoice('inv-1')],
      clientHistoryError: true,
    });

    await service.processOverdueItems();

    /*
     * 2026-12-10: the fail-closed decision moved WITH the floor, and the
     * asymmetry above still holds where it now lives: `clientSpacing.test.ts`
     * has "a history that cannot be read defers the automatic send, it does not
     * send", and a read that throws defers too.
     *
     * At this layer an unreadable client history is no longer consulted at all,
     * so the rows are written and the deferral happens at the send. The
     * assertion that keeps this honest is that this layer does not read that
     * history any more: if a client-history read comes back here, it must come
     * back with its fail-closed branch, and this test must go red.
     */
    expect(repo.findRecentByContact).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(2);
  });

  it('but the periods are still marked overdue', async () => {
    /* Same reasoning as above: the email is suppressed, never the bookkeeping. */
    const { service, marked } = serviceFor({
      installments: [stage('s1')],
      clientHistoryError: true,
    });

    await service.processOverdueItems();

    expect(
      marked.filter(row => row.status === 'overdue')
    ).toHaveLength(1);
  });
});

describe('what must not change', () => {
  it('a client late on one thing is chased exactly as before', async () => {
    const { service, scheduled } = serviceFor({ installments: [stage('only-one')] });

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].reminderType).toBe('overdue');
  });

  it('consent is still asked before anything else', async () => {
    /* `chaseOverdue` is the business saying we may write to its clients at all.
       No floor may become a reason to skip that question. */
    const { service, scheduled } = serviceFor({ installments: [stage('s1')] });

    jest.spyOn(service, 'getUserReminderConfig').mockResolvedValue({
      enabled: true,
      daysBefore: [3],
      overdueDays: [1, 3, 7],
      channels: ['email'],
      defaultChannel: 'email',
      chaseOverdue: false,
    } as never);

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(0);
  });

  it('and a debt that is not yet late is not chased', async () => {
    /*
     * 2026-12-10: this used to set the clock to four days after the due date
     * and expect silence, because 4 was not in the 1/3/7 list. Exact-day
     * matching is what the never-early work replaced: `overdueMilestoneToChase`
     * now chases the latest step on or before today, owed until its bound, so a
     * debt four days late correctly gets its day-3 note. The old fixture was
     * testing the list, not the invariant.
     *
     * The invariant is this: a debt that is NOT LATE is never chased. So the
     * clock goes before the due date, where `overdueDays <= 0` and the pass
     * stops immediately.
     */
    const { service, scheduled } = serviceFor({
      installments: [stage('s1')],
    });

    (service as unknown as { businessToday: unknown }).businessToday = async () => '2026-11-18';

    await service.processOverdueItems();

    expect(scheduled).toHaveLength(0);
  });
});

import { applicableAutomations, automationApplies } from '../automationApplies';
import { OPERATIONAL_AUTOMATIONS } from '../automations';
import { intakeRepository } from '@/lib/repositories/IntakeRepository';
import { intakeFormRepository } from '@/lib/repositories/IntakeFormRepository';
import { schedulingServiceRepository } from '@/lib/repositories/SchedulingRepository';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('@/lib/repositories/IntakeRepository', () => ({
  intakeRepository: { getSettings: jest.fn() },
}));

jest.mock('@/lib/repositories/IntakeFormRepository', () => ({
  intakeFormRepository: { getPublished: jest.fn() },
}));

jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingServiceRepository: { listAll: jest.fn() },
}));

/*
 * `sends_quotes` asks the proposals table directly rather than through a
 * repository — the question is "has this business ever sent one", which is a
 * count, not a row anybody reads. Mocked at the client so the chain
 * `.from().select().eq().not()` resolves to a count.
 */
const proposalCount = { value: 0 };
/*
 * And how many bills it has ever raised. `bills_for_anything` asks
 * `payment_invoices` the same way: a count, not a row anybody reads.
 *
 * The chain differs by one link — quotes end in `.not('sent_at', 'is', null)`
 * and invoices stop at `.eq()` — so `eq()` has to be BOTH awaitable and still
 * carry `.not`. It returned a bare object before, which a non-quote caller
 * awaited to get the object itself: `count` undefined, read as zero, and the
 * automation hidden from everyone rather than from the right businesses.
 */
const invoiceCount = { value: 0 };
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          Object.assign(
            Promise.resolve({
              count: table === 'payment_invoices' ? invoiceCount.value : proposalCount.value,
              error: null,
            }),
            { not: () => Promise.resolve({ count: proposalCount.value, error: null }) }
          ),
      }),
    }),
  },
}));

const getSettings = intakeRepository.getSettings as jest.Mock;
const getPublished = intakeFormRepository.getPublished as jest.Mock;
const listServices = schedulingServiceRepository.listAll as jest.Mock;

function intakeState({ enabled, published }: { enabled: boolean; published: boolean }) {
  getSettings.mockResolvedValue({ data: { is_enabled: enabled }, error: null });
  getPublished.mockResolvedValue({ data: published ? { id: 'form-1' } : null, error: null });
}

/** How many quotes this business has ever sent. */
function quotesSent(count: number) {
  proposalCount.value = count;
}

/** How many bills it has ever raised. */
function billsRaised(count: number) {
  invoiceCount.value = count;
}

function bookableServices(count: number) {
  listServices.mockResolvedValue({
    data: Array.from({ length: count }, (_, i) => ({ id: `svc-${i}` })),
    error: null,
  });
}

const chaseIntake = OPERATIONAL_AUTOMATIONS.find(a => a.id === 'chase_intake')!;
const chaseInvoices = OPERATIONAL_AUTOMATIONS.find(a => a.id === 'chase_invoices')!;
const remindAboutMeeting = OPERATIONAL_AUTOMATIONS.find(a => a.id === 'remind_about_meeting')!;
const replyToEnquiries = OPERATIONAL_AUTOMATIONS.find(a => a.id === 'reply_to_enquiries')!;

beforeEach(() => {
  jest.clearAllMocks();
  // Reset the quote count too: it lives outside the jest mock registry, so
  // `clearAllMocks` does not touch it and it would leak between tests.
  proposalCount.value = 0;
  invoiceCount.value = 0;
  // The default for the tests that are not about scheduling.
  bookableServices(1);
});

describe('automationApplies', () => {
  it('offers the intake chase when a form actually reaches clients', async () => {
    intakeState({ enabled: true, published: true });

    expect(await automationApplies('user-1', chaseIntake)).toBe(true);
  });

  it('does not offer it when intake is on but nothing is published', async () => {
    /*
     * The reported case: intake switched on, no published form. Saying yes
     * would have produced nothing — permission asked for something that cannot
     * happen.
     */
    intakeState({ enabled: true, published: false });

    expect(await automationApplies('user-1', chaseIntake)).toBe(false);
  });

  it('does not count a draft form', async () => {
    // `getPublished` returns only published rows, so a business whose only form
    // is a draft reads as having none. The questions in a draft were written by
    // a model and never read by the owner.
    intakeState({ enabled: true, published: false });

    expect(await automationApplies('user-1', chaseIntake)).toBe(false);
  });

  it('does not offer it when the business does not collect intake', async () => {
    intakeState({ enabled: false, published: true });

    expect(await automationApplies('user-1', chaseIntake)).toBe(false);
  });

  it('hides the automation rather than offering it when the read fails', async () => {
    // Failing towards not asking: an offer that does nothing costs trust in
    // every other thing the card asks.
    getSettings.mockRejectedValue(new Error('unreadable'));
    getPublished.mockResolvedValue({ data: null, error: null });

    expect(await automationApplies('user-1', chaseIntake)).toBe(false);
  });

  it('asks nothing of an automation with no requirement', async () => {
    /*
     * `chase_invoices` used to be this test's subject, as the one entry in the
     * registry with no requirement. It has one now — see below — so the claim
     * moved to an automation that genuinely applies to everybody: every
     * business can be sent an enquiry.
     */
    expect(await automationApplies('user-1', replyToEnquiries)).toBe(true);
    expect(getSettings).not.toHaveBeenCalled();
    expect(getPublished).not.toHaveBeenCalled();
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AN INVOICE CHASER NEEDS AN INVOICE.
   *
   * This was the only entry in the registry with no requirement at all, so a
   * business whose catalogue is a single free consultation — or one using the
   * platform as a website and a CRM with no catalogue — was offered an
   * automation that could never have anything to do.
   *
   * Asked of the bills rather than the prices, the same way `sends_quotes` is
   * asked of proposals: a service priced today proves less than a bill raised.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it('offers the invoice chase to a business that has raised a bill', async () => {
    billsRaised(1);

    expect(await automationApplies('user-1', chaseInvoices)).toBe(true);
  });

  it('does not offer it to a business that has never billed anybody', async () => {
    billsRaised(0);

    expect(await automationApplies('user-1', chaseInvoices)).toBe(false);
  });
});

describe('automationApplies — the meeting reminder', () => {
  it('offers it to a business with a bookable service', async () => {
    bookableServices(2);

    expect(await automationApplies('user-1', remindAboutMeeting)).toBe(true);
  });

  it('does not offer it to a business that takes no bookings', async () => {
    // Nothing to remind anyone about. Same reasoning as the intake chase.
    bookableServices(0);

    expect(await automationApplies('user-1', remindAboutMeeting)).toBe(false);
  });

  it('asks about services, not about appointments', async () => {
    /*
     * A brand-new business with a published service and an empty diary is
     * exactly who this is for. Gating on existing bookings would hide the
     * automation until the first appointment had already happened without a
     * reminder.
     */
    bookableServices(1);

    expect(await automationApplies('user-1', remindAboutMeeting)).toBe(true);
    expect(listServices).toHaveBeenCalledWith('user-1', true);
  });

  it('hides it rather than offering it when the read fails', async () => {
    listServices.mockRejectedValue(new Error('unreadable'));

    expect(await automationApplies('user-1', remindAboutMeeting)).toBe(false);
  });
});

describe('applicableAutomations', () => {
  it('drops only the one that cannot apply', async () => {
    intakeState({ enabled: true, published: false });
    bookableServices(1);
    billsRaised(1);

    const result = await applicableAutomations('user-1', OPERATIONAL_AUTOMATIONS);

    /*
     * Membership, not a count. The count assertion this replaced broke the day
     * a fourth automation was registered, which told nobody anything about
     * whether the requirement gates work.
     */
    expect(result.map(a => a.id)).not.toContain('chase_intake');
    expect(result.map(a => a.id)).toEqual(
      expect.arrayContaining(['reply_to_enquiries', 'chase_invoices', 'remind_about_meeting'])
    );
  });

  it('keeps every entry for a business with a form, a bookable service, a quote sent and a bill raised', async () => {
    intakeState({ enabled: true, published: true });
    bookableServices(1);
    quotesSent(1);
    billsRaised(1);

    const result = await applicableAutomations('user-1', OPERATIONAL_AUTOMATIONS);

    expect(result).toHaveLength(OPERATIONAL_AUTOMATIONS.length);
  });

  it('drops every gated entry for a business with none of the machinery', async () => {
    intakeState({ enabled: false, published: false });
    bookableServices(0);
    quotesSent(0);

    const result = await applicableAutomations('user-1', OPERATIONAL_AUTOMATIONS);

    /*
     * ONE ungated entry remains, not two.
     *
     * This expected `chase_invoices` as well, on the reasoning that "every
     * business can issue an invoice". True of the capability, false of the
     * business: one whose catalogue is a single free consultation, or which
     * sells nothing through the platform at all, never raises a bill — and was
     * shown a chaser with permanently nothing to chase.
     *
     * Receiving an enquiry is the one thing that really does apply to
     * everybody, because the contact form is live on day one and cannot be
     * switched off.
     *
     * And `abandoned_recovery` (Learning Loop Phase A, OQ-15), ungated on
     * purpose: its sender does not ask `takes_bookings`, so a requirement here
     * could hide the switch while the sender still runs. See its entry.
     */
    expect(result.map(a => a.id)).toEqual(['reply_to_enquiries', 'abandoned_recovery']);
  });

  it('reads each fact once however many entries need it', async () => {
    intakeState({ enabled: true, published: true });

    await applicableAutomations('user-1', [chaseIntake, chaseIntake, chaseIntake]);

    expect(getSettings).toHaveBeenCalledTimes(1);
  });
});

/**
 * The order card's story (Option B, revised layout): the header figures, the
 * status band, the steps, and the closed row's bar and words, built from a
 * `MoneyItem` by `buildMoneyStory` and `rowSummary`.
 *
 * Pure, so the item is built by hand and the clock is pinned. The cases are the
 * ones the owner looks at: an overdue invoice, a date plan on track, a meeting
 * plan waiting on an answer, a refund, paid in full, a standalone invoice, and
 * two currencies on one order (never summed).
 */

import fs from 'fs';
import path from 'path';

import { buildMoneyItems, type MoneyEntry, type MoneyItem, type MoneyPeriod } from '@/lib/payments/moneyItems';
import { STATUS_TONE } from '@/lib/payments/moneyStatusTone';
import {
  buildMoneyStory,
  orderValueOf,
  orderValuesByCurrency,
  PART_COLOURS,
  rowSummary,
  sayPhrase,
  STORY_COLOURS,
  STORY_COPY,
  storyTone,
  type MoneyStory,
  type StoryContext,
  type StoryReminders,
} from '@/lib/payments/moneyStory';

const TODAY = '2026-12-11';

beforeAll(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(`${TODAY}T12:00:00`));
});

afterAll(() => {
  jest.useRealTimers();
});

/* What `invoiceChaseOrder` gives a business with the chaser on (days 3 and 7)
   and a collection agent that stops at 60 days late. */
const REMINDERS: StoryReminders = {
  daysBefore: [3],
  overdueDays: [3, 7],
  chaseOn: true,
  windows: [
    { sender: 'chaser:chase_invoices', afterDay: null, throughDay: 7 },
    { sender: 'agent:chase_overdue_invoices', afterDay: 7, throughDay: 60 },
  ],
};

const ctx = (reminders: StoryReminders | null = REMINDERS): StoryContext => ({
  reminders,
  money: (amount, currency) => `${currency} ${amount.toFixed(2)}`,
  date: iso => iso.slice(0, 10),
});

function entry(over: Partial<MoneyEntry>): MoneyEntry {
  return {
    key: 'e1',
    method: 'invoice',
    status: 'awaiting_payment',
    amount: 100,
    refunded: 0,
    refundedAt: null,
    currency: 'USD',
    date: '2026-12-20',
    dateKind: 'due',
    invoiceId: 'inv-1',
    invoiceNumber: 'INV-00036',
    transactionIds: [],
    description: null,
    contactName: 'Tal Omer',
    contactEmail: null,
    serviceLabel: 'Coaching',
    raisedAt: '2026-11-30T10:00:00Z',
    dueDate: '2026-12-20',
    paidAt: null,
    paymentMethod: null,
    stripeInvoiceId: null,
    stripeHostedUrl: null,
    sentAt: '2026-11-30T10:00:00Z',
    backedByBooking: true,
    processorRef: null,
    processorType: null,
    ...over,
  };
}

function period(over: Partial<MoneyPeriod>): MoneyPeriod {
  return {
    id: 'p1',
    installmentNumber: 1,
    amount: 30,
    currency: 'USD',
    dueDate: null,
    status: 'pending',
    paidAt: null,
    transactionId: null,
    trigger: 'date',
    invoiceId: null,
    invoiceNumber: null,
    refundedAmount: null,
    ...over,
  };
}

function item(over: Partial<MoneyItem>): MoneyItem {
  return {
    key: 'b1',
    kind: 'booking',
    title: 'Coaching',
    status: 'awaiting_payment',
    method: 'invoice',
    amount: 100,
    refunded: 0,
    currency: 'USD',
    date: '2026-12-01',
    bookingId: 'b1',
    contactId: 'c1',
    contactName: 'Tal Omer',
    entries: [],
    simple: false,
    ...over,
  };
}

const keys = (story: MoneyStory) => story.steps.map(step => step.title.key.replace('money.story.', ''));
const say = (phrase: { key: string; fallback: string; params?: Record<string, string> } | null | undefined) =>
  phrase ? sayPhrase(phrase, k => k) : null;
const states = (story: MoneyStory) => story.steps.map(step => step.state);


const overdueInvoice = () =>
  item({ status: 'overdue', entries: [entry({ status: 'overdue', dueDate: '2026-12-04', date: '2026-12-04' })] });
const lateTen = () =>
  item({ status: 'overdue', entries: [entry({ status: 'overdue', dueDate: '2026-12-01', date: '2026-12-01' })] });

const planOnTrack = () =>
  item({
    method: 'plan',
    amount: 60,
    entries: [
      entry({
        key: 'tx1', method: 'direct', status: 'paid', amount: 30, invoiceId: null, invoiceNumber: null,
        transactionIds: ['tx1'], date: '2026-12-01', dateKind: 'paid', dueDate: null,
        paidAt: '2026-12-01T09:00:00Z', planPeriod: { number: 1, count: 2 },
      }),
    ],
    plan: {
      id: 'plan', installmentCount: 2, periodsPaid: 1, status: 'active',
      periods: [
        period({ id: 'p1', installmentNumber: 1, status: 'paid', paidAt: '2026-12-01T09:00:00Z', transactionId: 'tx1', dueDate: '2026-12-01' }),
        period({ id: 'p2', installmentNumber: 2, dueDate: '2026-12-16' }),
      ],
    },
  });

const meetingPlan = (status: string | null = null, startTime = '2026-12-09T10:00:00Z') =>
  item({
    method: 'plan',
    entries: [],
    plan: {
      id: 'plan', installmentCount: 2, periodsPaid: 0, status: 'active',
      periods: [
        period({ id: 'p1', installmentNumber: 1, amount: 50, trigger: 'manual', meeting: { id: 'm1', startTime, status, number: 1 } }),
        period({ id: 'p2', installmentNumber: 2, amount: 50, trigger: 'manual', meeting: { id: 'm2', startTime: '2026-12-16T10:00:00Z', status: null, number: 2 } }),
      ],
    },
  });

const refundedOrder = () =>
  item({
    status: 'refunded', refunded: 50, amount: 50,
    entries: [entry({ status: 'refunded', amount: 50, refunded: 50, refundedAt: '2026-12-05T09:00:00Z', paidAt: '2026-12-02T09:00:00Z', date: '2026-12-02T09:00:00Z', dateKind: 'paid' })],
  });

const paidOrder = () =>
  item({ status: 'paid', entries: [entry({ status: 'paid', paidAt: '2026-12-03T09:00:00Z', date: '2026-12-03T09:00:00Z', dateKind: 'paid' })] });

describe('the steps', () => {
  it('an overdue single invoice: red due step, reminders from settings (never "sent"), the agent from its date', () => {
    const story = buildMoneyStory(overdueInvoice(), ctx())!;

    expect(story.kind).toBe('invoice');
    expect(story.steps.map(s => s.id)).toEqual(['start', 'sent', 'due', 'reminders', 'agent', 'finish']);
    expect(keys(story)).toEqual(['t_booked', 't_invoice', 't_due', 't_reminders', 't_agent', 't_paid']);
    expect(states(story)).toEqual(['done', 'done', 'late', 'done', 'upcoming', 'upcoming']);
    expect(say(story.steps[2].status)).toBe('2026-12-04, not paid');
    expect(say(story.steps[1].detail)).toBe('INV-00036');
    expect(say(story.steps[3].status)).toBe('Last one 2026-12-11');
    /* Day after the last overdue reminder (7): due 4 Dec + 8 = 12 Dec. */
    expect(say(story.steps[4].status)).toBe('From 2026-12-12');
    expect(say(story.steps[4].detail)).toBe('goes out automatically');
    expect(JSON.stringify(story.steps.slice(3))).not.toMatch(/Sent/);
  });

  it('a date plan on track: Payment 1 paid, the friendly reminder, Payment 2 due (orange), Paid in full', () => {
    const story = buildMoneyStory(planOnTrack(), ctx())!;

    expect(story.kind).toBe('date_plan');
    expect(keys(story)).toEqual(['t_booked', 't_payment', 't_friendly', 't_payment', 't_paid_full']);
    expect(states(story)).toEqual(['done', 'done', 'upcoming', 'due', 'upcoming']);
    expect(say(story.steps[1].title)).toBe('Payment 1 · USD 30.00');
    expect(say(story.steps[1].status)).toBe('Paid 2026-12-01');
    expect(say(story.steps[2].status)).toBe('2026-12-13');
    expect(say(story.steps[2].detail)).toBe('goes out automatically');
    expect(say(story.steps[3].status)).toBe('Due 2026-12-16');
    expect(say(story.steps[3].detail)).toBe('in 5 days');
  });

  it('a per-meeting plan: the unmarked meeting is amber; its payment is grey until it is held', () => {
    const story = buildMoneyStory(meetingPlan(), ctx())!;

    expect(story.kind).toBe('meeting_plan');
    expect(keys(story)).toEqual(['t_booked', 't_meeting', 't_payment', 't_meeting', 't_payment', 't_paid_full']);
    expect(story.steps[1]).toMatchObject({ state: 'answer', status: { key: 'money.story.s_unmarked' } });
    expect(story.steps[2]).toMatchObject({ state: 'upcoming', status: { key: 'money.story.s_once_held' } });
    expect(say(story.steps[3].detail)).toBe('in 5 days');
    expect(sayPhrase(story.count, k => k)).toBe('2 meetings, paid after each one');
  });

  it('a moved meeting the route could not resolve is undated: never "not marked yet", never an answer', () => {
    const story = buildMoneyStory(meetingPlan('moved'), ctx())!;
    const meeting = story.steps.find(step => step.id === 'meeting-1')!;
    expect(meeting).toMatchObject({ state: 'upcoming', status: { key: 'money.story.s_moved' } });
    expect(meeting.detail).toBeNull();
    expect(JSON.stringify(story)).not.toContain('s_unmarked');
    expect(story.status.tone).toBe('calm');
  });

  it('counts "in N days" on the business calendar, so it matches the date beside it', () => {
    /* 23:30 UTC on the 12th is 01:30 on the 13th in Jerusalem. */
    const order = meetingPlan(null, '2026-12-12T23:30:00Z');
    const inZone = buildMoneyStory(order, { ...ctx(), timeZone: 'Asia/Jerusalem' })!;
    expect(inZone.steps.find(s => s.id === 'meeting-1')?.detail?.params?.n).toBe('2');
    const utc = buildMoneyStory(order, { ...ctx(), timeZone: 'UTC' })!;
    expect(say(utc.steps.find(s => s.id === 'meeting-1')!.detail)).toBe('in 1 day');
  });

  it('paid in full: every step done; refunded: ends neutral and names what went back', () => {
    const paid = buildMoneyStory(paidOrder(), ctx())!;
    expect(paid.kind).toBe('paid');
    expect(states(paid).every(state => state === 'done')).toBe(true);
    expect(keys(paid)[keys(paid).length - 1]).toBe('t_paid_full');

    const refunded = buildMoneyStory(refundedOrder(), ctx())!;
    expect(refunded.kind).toBe('refunded');
    expect(refunded.steps.find(s => s.id.startsWith('refund'))).toMatchObject({ state: 'neutral', title: { key: 'money.story.t_refunded_amount' } });
    expect(refunded.steps[refunded.steps.length - 1]).toMatchObject({ state: 'neutral', title: { key: 'money.story.t_closed' } });
  });

  it('a standalone invoice not yet sent starts at "Invoice created"; a quote starts at "Quote accepted"', () => {
    const standalone = buildMoneyStory(
      item({ kind: 'standalone', bookingId: null, simple: true, entries: [entry({ sentAt: null, dueDate: '2026-12-21', date: '2026-12-21', backedByBooking: false })] }),
      ctx(null)
    )!;
    expect(keys(standalone)).toEqual(['t_created', 't_due', 't_paid']);
    expect(say(standalone.steps[0].detail)).toBe('INV-00036');

    const quoted = buildMoneyStory(item({ quote: { acceptedAt: '2026-11-20T09:00:00Z' }, entries: [entry({})] }), ctx())!;
    expect(quoted.steps[0]).toMatchObject({ title: { key: 'money.story.t_quote' }, status: { params: { date: '2026-11-20' } } });
  });

  it('names an unnumbered invoice with the translated word it is given', () => {
    const story = buildMoneyStory(
      item({ kind: 'standalone', bookingId: null, entries: [entry({ invoiceNumber: null, sentAt: null })] }),
      { ...ctx(null), invoiceWord: 'חשבונית' }
    )!;
    expect(say(story.steps[0].detail)).toBe('חשבונית');
  });

  it('never draws more than six steps', () => {
    const periods = Array.from({ length: 8 }, (_, i) =>
      period({
        id: `p${i + 1}`, installmentNumber: i + 1, status: i < 5 ? 'paid' : 'pending',
        paidAt: i < 5 ? '2026-11-01T09:00:00Z' : null, dueDate: `2026-12-${String(15 + i).padStart(2, '0')}`,
      })
    );
    const story = buildMoneyStory(item({ method: 'plan', entries: [], plan: { id: 'x', installmentCount: 8, periodsPaid: 5, status: 'active', periods } }), ctx())!;
    expect(story.steps.length).toBeLessThanOrEqual(6);
    expect(keys(story)).toContain('t_payments_range');
    expect(keys(story)[keys(story).length - 1]).toBe('t_paid_full');
  });

  it('tells every order with something in it; null only for an empty one (owner, 2026-12-11)', () => {
    /* These two returned null (the old body) before: now a draft and several bills are stories. */
    expect(buildMoneyStory(item({ status: 'draft', entries: [entry({ status: 'draft' })] }), ctx())?.kind).toBe('draft');
    expect(
      buildMoneyStory(item({ entries: [entry({ key: 'a', invoiceId: 'a' }), entry({ key: 'b', invoiceId: 'b' })] }), ctx())?.kind
    ).toBe('bills');
    expect(buildMoneyStory(item({ entries: [] }), ctx())).toBeNull();
  });
});

describe('the header figures', () => {
  it('overdue: COLLECTED, OVERDUE, ORDER VALUE', () => {
    expect(buildMoneyStory(overdueInvoice(), ctx())!.figures).toEqual([
      { currency: 'USD', first: 'collected', paid: 0, second: { kind: 'overdue', amount: 100 }, kept: null, total: { kind: 'order', amount: 100 } },
    ]);
  });

  it('on track: OUTSTANDING; per-meeting with nothing billed: NOT BILLED YET and AGREED; refund: REFUNDED', () => {
    expect(buildMoneyStory(planOnTrack(), ctx())!.figures[0]).toMatchObject({ paid: 30, second: { kind: 'outstanding', amount: 30 } });
    expect(buildMoneyStory(meetingPlan(), ctx())!.figures[0]).toMatchObject({
      paid: 0,
      second: { kind: 'not_billed', amount: 100 },
      /* "Agreed" is now ORDER VALUE too: the last cell is always the order value. */
      total: { kind: 'order', amount: 100 },
    });
    expect(buildMoneyStory(refundedOrder(), ctx())!.figures[0].second).toEqual({ kind: 'refunded', amount: 50 });
  });

  it('two currencies are two boxes, never summed', () => {
    const story = buildMoneyStory(
      item({
        amount: 250,
        entries: [
          entry({ key: 'usd', invoiceId: 'inv-usd', currency: 'USD', amount: 50, status: 'paid', paidAt: '2026-12-01T09:00:00Z', date: '2026-12-01', dateKind: 'paid' }),
          entry({ key: 'ils', invoiceId: 'inv-ils', invoiceNumber: 'INV-00037', currency: 'ILS', amount: 200, dueDate: '2026-12-20', date: '2026-12-20' }),
        ],
      }),
      ctx()
    )!;
    const usd = story.figures.find(f => f.currency === 'USD')!;
    const ils = story.figures.find(f => f.currency === 'ILS')!;
    expect(usd).toMatchObject({ paid: 50, second: { amount: 0 }, total: { amount: 50 } });
    expect(ils).toMatchObject({ paid: 0, second: { kind: 'outstanding', amount: 200 }, total: { amount: 200 } });
    for (const figures of story.figures) {
      expect([figures.paid, figures.second.amount, figures.total.amount]).not.toContain(250);
    }
  });
});

describe('the drawer prints one ORDER VALUE per currency (QA, 2026-12-11)', () => {
  it('one currency: one value, equal to orderValueOf', () => {
    const order = overdueInvoice();
    expect(orderValuesByCurrency(order)).toEqual([{ currency: 'USD', amount: orderValueOf(order) }]);
  });

  it('two currencies: two values, the same as the card boxes, never summed', () => {
    const order = item({
      amount: 250,
      entries: [
        entry({ key: 'usd', invoiceId: 'inv-usd', currency: 'USD', amount: 50, status: 'paid', paidAt: '2026-12-01T09:00:00Z', date: '2026-12-01', dateKind: 'paid' }),
        entry({ key: 'ils', invoiceId: 'inv-ils', invoiceNumber: 'INV-00037', currency: 'ILS', amount: 200, dueDate: '2026-12-20', date: '2026-12-20' }),
      ],
    });
    const values = orderValuesByCurrency(order);
    expect(values).toHaveLength(2);
    expect(values).toEqual(expect.arrayContaining([
      { currency: 'USD', amount: 50 },
      { currency: 'ILS', amount: 200 },
    ]));
    expect(values.map(v => v.amount)).not.toContain(250);
    /* Same figures as the open card's per-currency ORDER VALUE cells. */
    const cells = buildMoneyStory(order, ctx())!.figures.map(f => ({ currency: f.currency, amount: f.total.amount }));
    expect(values).toEqual(expect.arrayContaining(cells));
  });
});

describe('the status band', () => {
  it('overdue on the chaser\'s last day: "7 DAYS LATE", nothing to do unless they paid another way', () => {
    const status = buildMoneyStory(overdueInvoice(), ctx())!.status;
    expect(status.tone).toBe('late');
    expect(say(status.badge)).toBe('7 days late');
    expect(status.facts).toEqual([]);
    expect(say(status.advice)).toBe('Nothing to do unless Tal Omer paid another way.');
    expect(status.action).toBe('order');
  });

  it('who is chasing, as the invoice card says it: agent, agent stopped, nobody left, switch off, unknown', () => {
    expect(buildMoneyStory(lateTen(), ctx())!.status.facts.map(f => f.key)).toEqual(['money.story.f_agent_chasing']);

    const stopped = buildMoneyStory(
      lateTen(),
      ctx({ ...REMINDERS, windows: [REMINDERS.windows[0], { sender: 'agent:chase_overdue_invoices', afterDay: 7, throughDay: 9 }] })
    )!;
    expect(stopped.status.facts.map(f => f.key)).toEqual(['money.story.f_agent_stopped']);
    expect(stopped.status.advice?.key).toBe('money.story.a_remind_from_story');
    expect(stopped.steps.find(s => s.id === 'agent')?.status?.key).toBe('money.story.s_stopped');

    const nobody = buildMoneyStory(lateTen(), ctx({ ...REMINDERS, windows: [REMINDERS.windows[0]] }))!;
    expect(nobody.status.facts.map(f => f.key)).toEqual(['money.story.f_nobody_left']);
    expect(nobody.status.advice?.key).toBe('money.story.a_remind_from_story');

    const off = buildMoneyStory(overdueInvoice(), ctx({ ...REMINDERS, chaseOn: false, windows: [] }))!;
    expect(off.status.facts.map(f => f.key)).toEqual(['money.story.f_no_chase']);
    expect(keys(off)).toEqual(['t_booked', 't_invoice', 't_due', 't_paid']);

    const unknown = buildMoneyStory(overdueInvoice(), ctx(null))!;
    expect(unknown.status.facts).toEqual([]);
    expect(keys(unknown)).toEqual(['t_booked', 't_invoice', 't_due', 't_paid']);
  });

  it('on track: "ON TRACK", the next amount and when, then "Nothing to do now."', () => {
    const status = buildMoneyStory(planOnTrack(), ctx())!.status;
    expect(status).toMatchObject({ tone: 'calm', action: 'order' });
    expect(say(status.badge)).toBe('On track');
    expect(status.facts.map(say)).toEqual(['Next USD 30.00 is due in 5 days.']);
    expect(say(status.advice)).toBe('Nothing to do now.');
  });

  it('needs an answer: "Open the booking" leads, nothing is owed until then', () => {
    const status = buildMoneyStory(meetingPlan(), ctx())!.status;
    expect(status).toMatchObject({ tone: 'answer', action: 'booking' });
    expect(status.facts.map(say)).toEqual([
      'Meeting 1 on 2026-12-09 needs an answer.',
      'Mark it held and the USD 50.00 invoice goes to Tal Omer.',
    ]);
    expect(status.advice?.key).toBe('money.story.a_nothing_owed');
  });

  it('a cancelled order refunded in two currencies lists each amount, never their sum', () => {
    const story = buildMoneyStory(
      item({
        bookingCancelled: true,
        status: 'refunded',
        entries: [
          entry({ key: 'usd', invoiceId: 'inv-usd', currency: 'USD', amount: 50, refunded: 50, status: 'refunded', paidAt: '2026-12-01T09:00:00Z', date: '2026-12-01', dateKind: 'paid' }),
          entry({ key: 'ils', invoiceId: 'inv-ils', currency: 'ILS', amount: 20, refunded: 20, status: 'refunded', paidAt: '2026-12-01T09:00:00Z', date: '2026-12-01', dateKind: 'paid' }),
        ],
      }),
      ctx()
    )!;
    expect(story.kind).toBe('cancelled');
    /* Each refund is its own event, in its own currency. */
    expect(story.steps.filter(s => s.id.startsWith('refund-')).map(s => s.title.params?.amount)).toEqual(['USD 50.00', 'ILS 20.00']);
    /* Cancellation first, then who paid what and got it back, per currency. */
    expect(story.status.facts[0].key).toBe('money.story.f_booking_cancelled');
    expect(story.status.facts[1].params?.amount).toBe('USD 50.00 · ILS 20.00');
    expect(JSON.stringify(story)).not.toContain('70.00');
  });
});

describe('the closed row, in the drawer\'s words', () => {
  const opts = { date: (iso: string) => iso.slice(0, 10) };

  it('a plan on track: Collected + Outstanding, 1/2 paid, next due', () => {
    const row = rowSummary(planOnTrack(), opts);
    expect(row.bar.map(p => [p.kind, p.amount])).toEqual([['collected', 30], ['outstanding', 30]]);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['collected', 30], ['outstanding', 30]]);
    expect(say(row.paidOf)).toBe('1/2 paid');
    expect(say(row.tail)).toBe('next due 2026-12-16');
  });

  it('overdue: Overdue, 0/1 paid, due <date>', () => {
    const row = rowSummary(overdueInvoice(), opts);
    expect(row.words.map(p => p.kind)).toEqual(['overdue']);
    /* "n/m paid" on plans only, as the old row did. */
    expect(row.paidOf).toBeNull();
    expect(say(row.tail)).toBe('due 2026-12-04');
  });

  it('per-meeting: Not billed yet, 0/2 paid, meeting 1 needs an answer', () => {
    const row = rowSummary(meetingPlan(), opts);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['not_billed', 100]]);
    expect(say(row.paidOf)).toBe('0/2 paid');
    expect(say(row.tail)).toBe('meeting 1 needs an answer');
  });

  it('two currencies: one word per currency, never a sum', () => {
    const row = rowSummary(
      item({
        entries: [
          entry({ key: 'usd', invoiceId: 'inv-usd', currency: 'USD', amount: 50, status: 'paid', paidAt: '2026-12-01T09:00:00Z', date: '2026-12-01', dateKind: 'paid' }),
          entry({ key: 'ils', invoiceId: 'inv-ils', currency: 'ILS', amount: 200, dueDate: '2026-12-20', date: '2026-12-20' }),
        ],
      }),
      opts
    );
    expect(row.words).toEqual([
      { kind: 'collected', amount: 50, currency: 'USD' },
      { kind: 'outstanding', amount: 200, currency: 'ILS' },
    ]);
  });
});

describe('one palette: closed = open = drawer', () => {
  it('the parts are the drawer\'s STATUS_TONE colours', () => {
    expect(PART_COLOURS).toEqual({
      collected: STATUS_TONE.paid,
      overdue: STATUS_TONE.overdue,
      outstanding: STATUS_TONE.awaiting_payment,
      /* The drawer lists a not-yet-billed payment as Outstanding, in its colour. */
      not_billed: STATUS_TONE.awaiting_payment,
      refunded: STATUS_TONE.refunded,
      cancelled: STATUS_TONE.cancelled,
    });
    expect(STORY_COLOURS).toMatchObject({
      paid: STATUS_TONE.paid,
      outstanding: STATUS_TONE.awaiting_payment,
      late: STATUS_TONE.overdue,
      answer: '#ffb74d',
    });
  });

  it('the drawer, the closed row and the open card read those same colours', () => {
    const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    const drawer = read('components/business-os/money/MoneyOrderDrawer.tsx');
    expect(drawer).toContain('in: STATUS_TONE.paid');
    expect(drawer).toContain('wait: STATUS_TONE.awaiting_payment');
    expect(drawer).toContain('late: STATUS_TONE.overdue');

    const page = read('components/business-os/money/MoneyFlowPage.tsx');
    expect(page).toContain('background: PART_COLOURS[part.kind]');

    const card = read('components/business-os/money/MoneyOrderStory.tsx');
    expect(card).toContain('STORY_COLOURS.outstanding');
    expect(card).toContain('STORY_COLOURS.late');
    expect(card).toContain('STORY_COLOURS.paid');
  });

  it.each([
    ['an overdue invoice', overdueInvoice, 'late', 'late'],
    ['a plan on track', planOnTrack, 'calm', 'calm'],
    ['a meeting nobody marked', () => meetingPlan(), 'answer', 'answer'],
    ['a refund', refundedOrder, 'neutral', 'done'],
    ['paid in full', paidOrder, 'done', 'done'],
  ] as const)('%s: the tone and the status band agree', (_, order, tone, bandTone) => {
    expect(storyTone(order())).toBe(tone);
    expect(buildMoneyStory(order(), ctx())!.status.tone).toBe(bandTone);
  });
});

describe('refunded and cancelled orders', () => {
  const opts = { date: (iso: string) => iso.slice(0, 10) };

  const fullRefund = () =>
    item({
      kind: 'standalone', bookingId: null, simple: true, status: 'refunded', amount: 50, refunded: 50,
      entries: [entry({
        invoiceNumber: 'INV-00013', status: 'refunded', amount: 50, refunded: 50,
        sentAt: '2026-11-25T08:00:00Z', paidAt: '2026-11-25T10:00:00Z', refundedAt: '2026-11-25T15:00:00Z',
        date: '2026-11-25T10:00:00Z', dateKind: 'paid', backedByBooking: false,
      })],
    });

  const partialRefund = () =>
    item({
      status: 'partially_refunded', refunded: 40,
      entries: [entry({ status: 'partially_refunded', amount: 100, refunded: 40, paidAt: '2026-12-01T10:00:00Z', refundedAt: '2026-12-02T10:00:00Z', date: '2026-12-01', dateKind: 'paid' })],
    });

  const stoppedPlan = () =>
    item({
      method: 'plan', amount: 30, status: 'paid',
      entries: [entry({ key: 'tx1', method: 'direct', status: 'paid', amount: 15, invoiceId: null, invoiceNumber: null, transactionIds: ['tx1'], date: '2026-11-20', dateKind: 'paid', dueDate: null, paidAt: '2026-11-20T09:00:00Z' })],
      plan: {
        id: 'plan', installmentCount: 2, periodsPaid: 1, status: 'cancelled',
        periods: [
          period({ id: 'p1', installmentNumber: 1, amount: 15, status: 'paid', paidAt: '2026-11-20T09:00:00Z', transactionId: 'tx1', dueDate: '2026-11-20' }),
          period({ id: 'p2', installmentNumber: 2, amount: 15, status: 'cancelled', dueDate: '2026-12-20' }),
        ],
      },
    });

  const cancelledInvoice = () =>
    item({ status: 'cancelled', amount: 80, entries: [entry({ status: 'cancelled', amount: 80, invoiceNumber: 'INV-00040' })] });

  it('a full refund: four steps, "REFUNDED IN FULL", PAID | REFUNDED | YOU KEPT, closed row "Kept $0 of $50"', () => {
    const story = buildMoneyStory(fullRefund(), ctx())!;
    expect(story.kind).toBe('refunded');
    expect(keys(story)).toEqual(['t_invoice_sent_amount', 't_paid_amount', 't_refunded_amount', 't_closed']);
    expect(say(story.steps[0].title)).toBe('Invoice sent · USD 50.00');
    expect(say(story.steps[0].detail)).toBe('INV-00013');
    expect(say(story.steps[2].status)).toBe('2026-11-25, in full');
    expect(say(story.steps[3].status)).toBe('Nothing left to collect');

    expect(story.figures[0]).toEqual({
      currency: 'USD', first: 'paid', paid: 50,
      second: { kind: 'refunded', amount: 50 },
      kept: 0,
      total: { kind: 'order', amount: 50 },
    });
    expect(say(story.status.badge)).toBe('Refunded in full');
    expect(story.status.facts.map(say)).toEqual([
      'Tal Omer paid USD 50.00 on 2026-11-25 and got all of it back the same day.',
      'Nothing is owed.',
    ]);
    expect(say(story.status.advice)).toBe('Nothing to do.');

    const row = rowSummary(fullRefund(), opts);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['refunded', 50]]);
    expect(row.bar.map(p => p.kind)).toEqual(['refunded']);
    expect(row.paidOf).toBeNull();
    expect(say(row.tail)).toBe('paid and returned in full, 2026-11-25');
    expect(say(row.kept)).toBe('you kept USD 0.00');
  });

  it('a partial refund: "PARTLY REFUNDED", Collected + Refunded, kept of paid', () => {
    const story = buildMoneyStory(partialRefund(), ctx())!;
    expect(story.kind).toBe('partly_refunded');
    expect(story.figures[0]).toMatchObject({ first: 'paid', paid: 100, second: { kind: 'refunded', amount: 40 }, kept: 60, total: { kind: 'order', amount: 100 } });
    expect(say(story.status.badge)).toBe('Partly refunded');
    expect(say(story.status.facts[0])).toBe('Tal Omer paid USD 100.00 and got USD 40.00 back.');

    const row = rowSummary(partialRefund(), opts);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['collected', 60], ['refunded', 40]]);
    expect(say(row.tail)).toBe('paid, part returned 2026-12-02');
    expect(say(row.kept)).toBe('you kept USD 60.00');
  });

  it('a stopped plan: paid and kept, "Plan stopped", the cancelled payment struck with a dashed dot; "Final $15 was $30"', () => {
    const story = buildMoneyStory(stoppedPlan(), ctx())!;
    expect(story.kind).toBe('cancelled');
    expect(keys(story)).toEqual(['t_booked', 't_payment_paid', 't_plan_stopped', 't_payment_not_charged']);
    expect(states(story)).toEqual(['done', 'done', 'neutral', 'void']);
    expect(say(story.steps[1].status)).toBe('2026-11-20');
    expect(say(story.steps[1].detail)).toBe('kept');
    expect(story.steps[3]).toMatchObject({ struck: true, status: { key: 'money.story.s_was_due' } });

    expect(story.figures[0]).toEqual({
      currency: 'USD', first: 'collected', paid: 15,
      second: { kind: 'cancelled', amount: 15 },
      kept: null,
      total: { kind: 'order', amount: 30 },
    });
    expect(say(story.status.badge)).toBe('Plan stopped');
    expect(story.status.facts.map(say)).toEqual([
      'Payment 1 (USD 15.00) was paid and stays yours.',
      'Payment 2 (USD 15.00) will never be charged.',
      'Nothing is owed.',
    ]);

    const row = rowSummary(stoppedPlan(), opts);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['collected', 15], ['cancelled', 15]]);
    expect(row.bar.map(p => p.kind)).toEqual(['collected', 'cancelled']);
    expect(say(row.tail)).toBe('plan stopped');
    expect(say(row.kept)).toBe('you kept USD 15.00');
  });

  it('a cancelled invoice: struck, "CANCELLED", never charged; "Final $0 was $80"', () => {
    const story = buildMoneyStory(cancelledInvoice(), ctx())!;
    expect(story.kind).toBe('cancelled');
    expect(keys(story)).toEqual(['t_booked', 't_invoice_amount', 't_closed']);
    expect(story.steps[1]).toMatchObject({ state: 'void', struck: true });
    expect(say(story.status.badge)).toBe('Cancelled');
    expect(story.status.facts.map(say)).toEqual([
      'INV-00040 (USD 80.00) was cancelled and will never be charged.',
      'Nothing is owed.',
    ]);
    expect(story.figures[0]).toMatchObject({ paid: 0, second: { kind: 'cancelled', amount: 80 }, kept: null, total: { kind: 'order', amount: 80 } });

    const row = rowSummary(cancelledInvoice(), opts);
    expect(say(row.tail)).toBe('cancelled');
    expect(say(row.kept)).toBe('you kept USD 0.00');
  });
});

describe('a void inside a paid order does not make the order dead (SA V1)', () => {
  it('a voided bill reissued and paid stays paid, the void a struck step', () => {
    const order = item({
      status: 'paid',
      entries: [
        entry({ key: 'old', invoiceId: 'inv-old', invoiceNumber: 'INV-00050', status: 'cancelled', amount: 200 }),
        entry({ key: 'new', invoiceId: 'inv-new', invoiceNumber: 'INV-00051', status: 'paid', amount: 200, paidAt: '2026-12-05T09:00:00Z', date: '2026-12-05', dateKind: 'paid' }),
      ],
    });
    const story = buildMoneyStory(order, ctx())!;
    expect(story.kind).toBe('paid');
    expect(say(story.status.badge)).toBe('Paid in full');
    expect(story.steps.find(s => s.id === 'void-old')).toMatchObject({ state: 'void', struck: true });
    expect(rowSummary(order, { date: iso => iso.slice(0, 10) }).kept).toBeNull();
  });

  it.each(['active', 'completed'])('a paid plan (%s) with one replaced milestone stays paid, not "Plan stopped"', status => {
    const order = item({
      method: 'plan',
      entries: [
        entry({ key: 'tx1', method: 'direct', status: 'paid', amount: 15, invoiceId: null, invoiceNumber: null, transactionIds: ['tx1'], date: '2026-11-20', dateKind: 'paid', dueDate: null, paidAt: '2026-11-20T09:00:00Z' }),
        entry({ key: 'tx3', method: 'direct', status: 'paid', amount: 15, invoiceId: null, invoiceNumber: null, transactionIds: ['tx3'], date: '2026-11-30', dateKind: 'paid', dueDate: null, paidAt: '2026-11-30T09:00:00Z' }),
      ],
      plan: {
        id: 'plan', installmentCount: 3, periodsPaid: 2, status,
        periods: [
          period({ id: 'p1', installmentNumber: 1, amount: 15, status: 'paid', paidAt: '2026-11-20T09:00:00Z', transactionId: 'tx1', dueDate: '2026-11-20' }),
          period({ id: 'p2', installmentNumber: 2, amount: 15, status: 'cancelled', dueDate: '2026-11-25' }),
          period({ id: 'p3', installmentNumber: 3, amount: 15, status: 'paid', paidAt: '2026-11-30T09:00:00Z', transactionId: 'tx3', dueDate: '2026-11-30' }),
        ],
      },
    });
    const story = buildMoneyStory(order, ctx())!;
    expect(story.kind).toBe('paid');
    expect(keys(story)).not.toContain('t_plan_stopped');
    expect(story.steps.find(s => s.id === 'void-2')).toMatchObject({ state: 'void', struck: true });
    const row = rowSummary(order, { date: iso => iso.slice(0, 10) });
    expect(row.kept).toBeNull();
    expect(say(row.tail)).not.toBe('plan stopped');
  });
});

describe('a cancelled booking that still owes money says so first (SA V2)', () => {
  it('closed row leads with "Cancelled"; the status band\'s first sentence says the booking was cancelled', () => {
    const order = item({ bookingCancelled: true, status: 'awaiting_payment', entries: [entry({ dueDate: '2026-12-20', date: '2026-12-20' })] });
    const row = rowSummary(order, { date: iso => iso.slice(0, 10) });
    expect(say(row.lead)).toBe('Cancelled');
    expect(row.words.map(p => p.kind)).toEqual(['outstanding']);

    const story = buildMoneyStory(order, ctx())!;
    expect(story.kind).toBe('invoice');
    expect(story.status.facts[0].key).toBe('money.story.f_booking_cancelled');

    /* Not repeated once nothing is owed: the tail says "cancelled" there. */
    const over = item({ bookingCancelled: true, status: 'cancelled', entries: [entry({ status: 'cancelled' })] });
    expect(rowSummary(over, { date: iso => iso.slice(0, 10) }).lead).toBeNull();
  });
});

describe('a cancelled booking that refunded (owner, booking 5ec73001)', () => {
  const opts = { date: (iso: string) => iso.slice(0, 10) };
  const cancelledRefund = (refunded: number) =>
    item({
      bookingCancelled: true,
      bookingCancelledBy: 'owner',
      bookingMeetingAt: '2026-12-07T09:00:00Z',
      status: refunded >= 50 ? 'refunded' : 'partially_refunded',
      refunded,
      amount: 50,
      entries: [entry({
        key: 'tx', method: 'direct', invoiceId: null, invoiceNumber: null, transactionIds: ['tx'],
        status: refunded >= 50 ? 'refunded' : 'partially_refunded', amount: 50, refunded,
        paidAt: '2026-12-04T12:48:00Z', refundedAt: '2026-12-04T13:04:00Z', date: '2026-12-04', dateKind: 'paid', dueDate: null,
      })],
    });

  it('full refund: PAID | REFUNDED | YOU KEPT, "CANCELLED · REFUNDED", steps in time order ending "Booking cancelled"', () => {
    const story = buildMoneyStory(cancelledRefund(50), ctx())!;
    expect(story.kind).toBe('cancelled');

    expect(story.figures[0]).toEqual({
      currency: 'USD', first: 'paid', paid: 50,
      second: { kind: 'refunded', amount: 50 },
      kept: 0,
      total: { kind: 'order', amount: 50 },
    });

    expect(say(story.status.badge)).toBe('Cancelled · refunded');
    expect(story.status.facts.map(say)).toEqual([
      'The booking was cancelled by you.',
      'Tal Omer paid USD 50.00 on 2026-12-04 and got all of it back the same day.',
      'Nothing is owed.',
    ]);

    expect(keys(story)).toEqual(['t_booked', 't_paid_amount', 't_refunded_amount', 't_booking_cancelled']);
    expect(states(story)).toEqual(['done', 'done', 'neutral', 'neutral']);
    expect(say(story.steps[0].detail)).toBe('meeting 2026-12-07');
    expect(say(story.steps[1].status)).toBe('2026-12-04');
    expect(say(story.steps[2].status)).toBe('2026-12-04, in full');
    expect(say(story.steps[3].detail)).toBe('by you');
    expect(JSON.stringify(story.steps)).not.toContain('t_closed');
    expect(JSON.stringify(story.steps)).not.toContain('s_nothing_left');

    expect(say(rowSummary(cancelledRefund(50), opts).kept)).toBe('you kept USD 0.00');
  });

  it('partial refund: YOU KEPT = paid minus refunded, the refund step not "in full"', () => {
    const story = buildMoneyStory(cancelledRefund(20), ctx())!;
    expect(story.kind).toBe('cancelled');
    expect(story.figures[0]).toEqual({
      currency: 'USD', first: 'paid', paid: 50,
      second: { kind: 'refunded', amount: 20 },
      kept: 30,
      total: { kind: 'order', amount: 50 },
    });
    expect(say(story.status.badge)).toBe('Cancelled · refunded');
    expect(say(story.status.facts[1])).toBe('Tal Omer paid USD 50.00 and got USD 20.00 back.');
    expect(say(story.steps.find(s => s.id.startsWith('refund'))!.status)).toBe('2026-12-04');
    expect(keys(story)[keys(story).length - 1]).toBe('t_booking_cancelled');
    expect(say(rowSummary(cancelledRefund(20), opts).kept)).toBe('you kept USD 30.00');
  });

  it('a cancelled booking with no refund: COLLECTED | CANCELLED | ORDER VALUE', () => {
    const story = buildMoneyStory(
      item({ bookingCancelled: true, status: 'cancelled', amount: 80, entries: [entry({ status: 'cancelled', amount: 80 })] }),
      ctx()
    )!;
    expect(story.figures[0]).toMatchObject({ first: 'collected', second: { kind: 'cancelled', amount: 80 }, kept: null, total: { kind: 'order', amount: 80 } });
  });

  it('a booking cancelled after it was paid in full shows what you kept, not a struck zero (owner, 2026-12-11)', () => {
    const story = buildMoneyStory(
      item({ bookingCancelled: true, status: 'paid', amount: 500, entries: [entry({ status: 'paid', amount: 500 })] }),
      ctx()
    )!;
    expect(story.kind).toBe('cancelled');
    expect(story.figures[0]).toMatchObject({ paid: 500, second: { kind: 'kept', amount: 500 }, kept: null, total: { kind: 'order', amount: 500 } });
  });
});

describe('the closed row keeps the order value on the right (owner, 2026-12-11)', () => {
  it('$15 refunded + $15 cancelled: order value $30, words end "cancelled · you kept $0.00"', () => {
    const [order] = buildMoneyItems({
      bookings: [{ id: 'b1', status: 'confirmed', title: 'Clean office', contactId: 'c1', clientName: 'Tal Omer' }],
      transactions: [{
        id: 'tx1', amount: 15, currency: 'USD', status: 'refunded', refunded_amount: 15, booking_id: 'b1',
        paid_at: '2026-11-20T09:00:00Z', refunded_at: '2026-11-21T09:00:00Z', created_at: '2026-11-20T09:00:00Z',
        metadata: { source: 'payment_plan', installment_number: 1, installment_count: 2 },
      }],
      plansByBookingId: {
        b1: {
          id: 'plan', installmentCount: 2, periodsPaid: 1, status: 'cancelled',
          periods: [
            period({ id: 'p1', installmentNumber: 1, amount: 15, status: 'paid', paidAt: '2026-11-20T09:00:00Z', transactionId: 'tx1', refundedAmount: 15, dueDate: '2026-11-20' }),
            period({ id: 'p2', installmentNumber: 2, amount: 15, status: 'cancelled', dueDate: '2026-12-20' }),
          ],
        },
      },
    });

    /* The right side: the full agreed total, refunded and cancelled included. */
    expect(order.amount).toBe(30);

    const row = rowSummary(order, { date: iso => iso.slice(0, 10) });
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['refunded', 15], ['cancelled', 15]]);
    expect(say(row.tail)).toBe('plan stopped');
    expect(say(row.kept)).toBe('you kept USD 0.00');
  });

  it('an open or paid order shows no "you kept"', () => {
    expect(rowSummary(planOnTrack(), { date: iso => iso.slice(0, 10) }).kept).toBeNull();
    expect(rowSummary(paidOrder(), { date: iso => iso.slice(0, 10) }).kept).toBeNull();
  });
});

describe('an order that is over reads as events in time order (owner, booking 46142cad)', () => {
  it('Booked → Payment 1 paid → Payment 1 refunded → Booking cancelled → Payment 2 not charged', () => {
    const order = item({
      bookingCancelled: true,
      bookingCancelledBy: 'owner',
      bookingCreatedAt: '2026-11-27T13:07:00Z',
      bookingMeetingAt: '2026-11-30T09:00:00Z',
      method: 'plan',
      status: 'refunded',
      amount: 30,
      refunded: 15,
      entries: [entry({
        invoiceId: 'inv-18', invoiceNumber: 'INV-00018', status: 'refunded', amount: 15, refunded: 15,
        sentAt: null, paidAt: '2026-11-27T13:09:00Z', refundedAt: '2026-11-27T13:11:00Z',
        date: '2026-11-27T13:09:00Z', dateKind: 'paid', dueDate: null,
      })],
      plan: {
        id: 'plan', installmentCount: 2, periodsPaid: 1, status: 'cancelled',
        periods: [
          period({ id: 'p1', installmentNumber: 1, amount: 15, status: 'paid', paidAt: '2026-11-27T13:09:00Z', invoiceId: 'inv-18', invoiceNumber: 'INV-00018', refundedAmount: 15, dueDate: '2026-11-27' }),
          period({ id: 'p2', installmentNumber: 2, amount: 15, status: 'cancelled', dueDate: '2026-12-04', cancelledAt: '2026-11-27T13:24:00Z' }),
        ],
      },
    });

    const story = buildMoneyStory(order, ctx())!;
    expect(story.steps.map(s => s.id)).toEqual(['start', 'paid-1', 'refund-1', 'cancelled-booking', 'void-2']);
    expect(story.steps.map(s => [say(s.title), say(s.status), say(s.detail)])).toEqual([
      ['Booked', '2026-11-27', 'meeting 2026-11-30'],
      ['Payment 1 paid · USD 15.00', '2026-11-27', 'INV-00018'],
      ['Payment 1 refunded · USD 15.00', '2026-11-27, in full', null],
      ['Booking cancelled', null, 'by you'],
      ['Payment 2 not charged · USD 15.00', 'was due 2026-12-04', null],
    ]);
    /* The payment keeps its paid colour; the refund is its own step in the refund colour. */
    expect(states(story)).toEqual(['done', 'done', 'neutral', 'neutral', 'void']);
    expect(story.steps[4].struck).toBe(true);
    /* The refund once, and no generic "Closed" after the cancellation. */
    expect(story.steps.filter(s => s.title.key.includes('refunded'))).toHaveLength(1);
    expect(keys(story)).not.toContain('t_closed');
  });

  it('over six steps, a payment\'s paid and refunded merge into one step with both lines', () => {
    const periods = [1, 2, 3, 4].map(n =>
      period({ id: `p${n}`, installmentNumber: n, amount: 10, status: 'paid', paidAt: `2026-11-0${n}T09:00:00Z`, invoiceId: `inv-${n}`, refundedAmount: 10, dueDate: `2026-11-0${n}` })
    );
    const entries = [1, 2, 3, 4].map(n =>
      entry({ key: `e${n}`, invoiceId: `inv-${n}`, invoiceNumber: null, status: 'refunded', amount: 10, refunded: 10, paidAt: `2026-11-0${n}T09:00:00Z`, refundedAt: `2026-11-0${n}T10:00:00Z`, date: `2026-11-0${n}`, dateKind: 'paid', dueDate: null })
    );
    const story = buildMoneyStory(item({ status: 'refunded', amount: 40, entries, plan: { id: 'x', installmentCount: 4, periodsPaid: 4, status: 'active', periods } }), ctx())!;
    expect(story.steps.length).toBeLessThanOrEqual(6);
    expect(story.steps.some(s => s.id.startsWith('refund-'))).toBe(false);
    expect(story.steps.find(s => s.id === 'paid-1')?.detail?.key).toBe('money.story.d_refunded_on');
  });
});

describe('every order uses the card (owner, 2026-12-11)', () => {
  const opts = { date: (iso: string) => iso.slice(0, 10) };

  /*
   * Booking 6caf0b33: sold for 800 as a 2 x 400 date plan (INV-00061 paid,
   * INV-00066 overdue), plus a third 400 invoice ZAQB5FXK-0021 linked to the
   * booking and to no instalment. `item.amount` says 1,200.
   */
  const strayBesidePlan = (strayDue = '2026-12-19') =>
    item({
      method: 'plan', currency: 'ILS', amount: 1200, status: 'overdue',
      entries: [
        entry({ key: 'inv61', invoiceId: 'inv-61', invoiceNumber: 'INV-00061', currency: 'ILS', amount: 400, status: 'paid', paidAt: '2026-11-12T09:00:00Z', date: '2026-11-12T09:00:00Z', dateKind: 'paid', dueDate: '2026-11-12' }),
        entry({ key: 'inv66', invoiceId: 'inv-66', invoiceNumber: 'INV-00066', currency: 'ILS', amount: 400, status: 'overdue', dueDate: '2026-12-05', date: '2026-12-05' }),
        entry({ key: 'z21', invoiceId: 'inv-z21', invoiceNumber: 'ZAQB5FXK-0021', currency: 'ILS', amount: 400, status: 'awaiting_payment', dueDate: strayDue, date: strayDue }),
      ],
      plan: {
        id: 'plan', installmentCount: 2, periodsPaid: 1, status: 'active',
        periods: [
          period({ id: 'p1', installmentNumber: 1, amount: 400, currency: 'ILS', status: 'paid', paidAt: '2026-11-12T09:00:00Z', invoiceId: 'inv-61', invoiceNumber: 'INV-00061', dueDate: '2026-11-12' }),
          period({ id: 'p2', installmentNumber: 2, amount: 400, currency: 'ILS', invoiceId: 'inv-66', invoiceNumber: 'INV-00066', dueDate: '2026-12-05' }),
        ],
      },
    });

  it('a plan with a separate bill beside it (6caf0b33): the plan stays, the bill is its own step, in date order', () => {
    const story = buildMoneyStory(strayBesidePlan(), ctx(null))!;
    expect(story.kind).toBe('date_plan');
    expect(story.steps.map(s => s.id)).toEqual(['start', 'paid-1', 'late-2', 'entry-z21', 'finish']);
    expect(story.steps[3]).toMatchObject({ state: 'due' });
    expect([say(story.steps[3].title), say(story.steps[3].status), say(story.steps[3].detail)]).toEqual([
      'Separate invoice · ILS 400.00',
      'Due 2026-12-19',
      'ZAQB5FXK-0021, not part of the plan',
    ]);
    expect(say(story.count)).toBe('2 payments');
  });

  it('6caf0b33: ORDER VALUE is the deal (800), not plan + the separate bill; the band asks the owner to check it', () => {
    const order = strayBesidePlan();
    const story = buildMoneyStory(order, ctx(null))!;
    expect(story.figures[0]).toMatchObject({ paid: 400, second: { kind: 'overdue', amount: 400 }, total: { kind: 'order', amount: 800 } });
    expect(orderValueOf(order)).toBe(800);

    expect(story.status.tone).toBe('late');
    expect(say(story.status.badge)).toBe('6 days late');
    expect(story.status.facts.map(say)).toEqual([
      'Payment 2 is 6 days late.',
      'Check ZAQB5FXK-0021 (ILS 400.00): it is a separate invoice, not part of the plan.',
    ]);

    /* The closed row: the bill's owed money stays in the bar (the client was sent it). */
    const row = rowSummary(order, opts);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['collected', 400], ['overdue', 400], ['outstanding', 400]]);
    expect(say(row.paidOf)).toBe('1/2 paid');
    expect(say(row.tail)).toBe('due 2026-12-05');
  });

  it('a separate bill that is the oldest late one leads the band and sits before the later plan step', () => {
    const story = buildMoneyStory(strayBesidePlan('2026-12-01'), ctx(null))!;
    expect(story.steps.map(s => s.id)).toEqual(['start', 'paid-1', 'entry-z21', 'late-2', 'finish']);
    expect(story.steps[2].state).toBe('late');
    expect(say(story.status.badge)).toBe('10 days late');
    expect(say(story.status.facts[0])).toBe('ZAQB5FXK-0021 is 10 days late.');
  });

  it('a calm plan with a separate bill: no "Nothing to do now", the check sentence instead', () => {
    const order = planOnTrack();
    order.entries.push(entry({ key: 'x', invoiceId: 'inv-x', invoiceNumber: 'INV-00099', amount: 30, dueDate: '2026-12-14', date: '2026-12-14' }));
    const story = buildMoneyStory(order, ctx(null))!;
    expect(story.kind).toBe('date_plan');
    /* The bill falls due before payment 2, so it is the next money. */
    expect(story.status.facts.map(say)).toEqual([
      'Next USD 30.00 is due in 3 days.',
      'Check INV-00099 (USD 30.00): it is a separate invoice, not part of the plan.',
    ]);
    expect(story.status.advice).toBeNull();
  });

  it('several unpaid bills, no plan: each a step in date order, the worst (overdue) drives the status', () => {
    const order = item({
      amount: 300,
      entries: [
        entry({ key: 'a', invoiceId: 'inv-a', invoiceNumber: 'INV-1', amount: 100, dueDate: '2026-12-20', date: '2026-12-20' }),
        entry({ key: 'b', invoiceId: 'inv-b', invoiceNumber: 'INV-2', amount: 200, status: 'overdue', dueDate: '2026-12-08', date: '2026-12-08' }),
      ],
    });
    const story = buildMoneyStory(order, ctx(null))!;
    expect(story.kind).toBe('bills');
    expect(story.steps.map(s => s.id)).toEqual(['start', 'entry-b', 'entry-a', 'finish']);
    expect(states(story)).toEqual(['done', 'late', 'due', 'upcoming']);
    expect(say(story.steps[1].title)).toBe('Invoice · USD 200.00');
    expect(say(story.status.badge)).toBe('3 days late');
    expect(story.status.facts.map(say)).toEqual(['INV-2 is 3 days late.']);
    expect(story.figures[0]).toMatchObject({ paid: 0, second: { kind: 'overdue', amount: 200 }, total: { amount: 300 } });
    expect(say(rowSummary(order, opts).tail)).toBe('due 2026-12-08');

    /* None late: the next one due speaks. */
    const calm = buildMoneyStory(
      item({
        amount: 300,
        entries: [
          entry({ key: 'a', invoiceId: 'inv-a', amount: 100, dueDate: '2026-12-20', date: '2026-12-20' }),
          entry({ key: 'b', invoiceId: 'inv-b', amount: 200, dueDate: '2026-12-15', date: '2026-12-15' }),
        ],
      }),
      ctx(null)
    )!;
    expect(calm.status.tone).toBe('calm');
    expect(calm.status.facts.map(say)).toEqual(['Next USD 200.00 is due in 4 days.']);
  });

  it('money owed with no invoice behind it is a payment request step, never null', () => {
    const request = (over: Partial<MoneyEntry> = {}) =>
      item({
        kind: 'standalone', bookingId: null, amount: 80,
        entries: [entry({
          key: 'req', method: 'direct', invoiceId: null, invoiceNumber: null, amount: 80, sentAt: null,
          dueDate: null, date: '2026-12-09T10:00:00Z', dateKind: 'created', raisedAt: '2026-12-09T10:00:00Z', ...over,
        })],
      });
    const story = buildMoneyStory(request(), ctx())!;
    expect(story.kind).toBe('bills');
    expect(story.steps.map(s => s.id)).toEqual(['entry-req', 'finish']);
    expect([say(story.steps[0].title), say(story.steps[0].status)]).toEqual(['Payment request · USD 80.00', 'Raised 2026-12-09']);
    expect(story.status.tone).toBe('calm');

    /* Late: red, but nothing claimed about who chases it (the chasers chase invoices). */
    const late = buildMoneyStory(request({ dueDate: '2026-12-01', date: '2026-12-01', dateKind: 'due' }), ctx())!;
    expect(late.steps[0].state).toBe('late');
    expect(late.status.tone).toBe('late');
    expect(late.status.facts).toEqual([]);
    expect(say(late.status.advice)).toBe('Nothing to do unless Tal Omer paid another way.');
  });

  it('a draft order: "Not billed yet", the draft a step still to come; closed row agrees', () => {
    const order = item({ status: 'draft', amount: 100, entries: [entry({ status: 'draft', sentAt: null })] });
    const story = buildMoneyStory(order, ctx())!;
    expect(story.kind).toBe('draft');
    expect(keys(story)).toEqual(['t_booked', 't_invoice_amount', 't_paid_full']);
    expect(story.steps[1]).toMatchObject({ state: 'upcoming', status: { key: 'money.story.s_draft' } });
    expect(say(story.steps[1].detail)).toBe('INV-00036');
    expect(story.status).toMatchObject({ tone: 'calm', action: 'order' });
    expect(say(story.status.badge)).toBe('Not billed yet');
    expect(story.status.facts.map(say)).toEqual(['The invoice is a draft and has not been sent.']);
    expect(story.figures[0]).toMatchObject({ paid: 0, second: { kind: 'not_billed', amount: 100 }, total: { amount: 100 } });
    expect(storyTone(order)).toBe('calm');

    const row = rowSummary(order, opts);
    expect(row.words.map(p => [p.kind, p.amount])).toEqual([['not_billed', 100]]);
    expect(say(row.tail)).toBe('not billed yet');
  });

  it('a paid plan with a paid separate bill shows the bill as its own event, labelled separate', () => {
    const order = planOnTrack();
    order.status = 'paid';
    order.plan!.periods[1] = period({ id: 'p2', installmentNumber: 2, status: 'paid', paidAt: '2026-12-05T09:00:00Z', transactionId: 'tx2', dueDate: '2026-12-05' });
    order.entries.push(
      entry({ key: 'tx2', method: 'direct', status: 'paid', amount: 30, invoiceId: null, invoiceNumber: null, transactionIds: ['tx2'], date: '2026-12-05', dateKind: 'paid', dueDate: null, paidAt: '2026-12-05T09:00:00Z' }),
      entry({ key: 'x', invoiceId: 'inv-x', invoiceNumber: 'INV-00099', status: 'paid', amount: 20, paidAt: '2026-12-07T09:00:00Z', date: '2026-12-07', dateKind: 'paid' })
    );
    const story = buildMoneyStory(order, ctx())!;
    expect(story.kind).toBe('paid');
    const separate = story.steps.find(s => s.id === 'settled-x')!;
    expect(say(separate.title)).toBe('Separate invoice · USD 20.00');
    expect(say(separate.detail)).toBe('INV-00099, not part of the plan');
  });
});

describe('sayPhrase', () => {
  it('uses the translation when there is one and the fallback when t returns the key', () => {
    const phrase = { key: 'money.story.s_due', fallback: 'Due {date}', params: { date: 'Dec 16' } };
    expect(sayPhrase(phrase, k => k)).toBe('Due Dec 16');
    expect(sayPhrase(phrase, () => 'לתשלום עד {date}')).toBe('לתשלום עד Dec 16');
  });
});

describe('every story string is translated, with no em dash', () => {
  const read = (lang: string) =>
    fs.readFileSync(path.join(process.cwd(), `lib/business-os/translations/${lang}.ts`), 'utf8');

  it.each(['en', 'he', 'es'])('%s carries every money.story key', lang => {
    const dictionary = read(lang);
    for (const name of Object.keys(STORY_COPY)) {
      expect(dictionary).toContain(`'money.story.${name}':`);
    }
  });

  it('no fallback uses an em dash', () => {
    for (const text of Object.values(STORY_COPY)) expect(text).not.toContain('—');
  });
});

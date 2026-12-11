/**
 * One debt, one figure: a booking unpaid today and its overdue invoice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (A0-R24, acceptance A0.11).
 *
 * THE ASSESSMENT (recorded in the workplan's slice 2 notes). Can the briefing's
 * "awaiting payment" line (`BriefingFactsService`, the unpaid bookings today)
 * and the invoice money (`money.owed`, from `payment_invoices`) describe the
 * same money? Yes: an invoice raised for a booking that is still unpaid on the
 * day of the appointment is both. But the two never both carry a FIGURE.
 * `awaitingPayment` holds a name and a time and nothing else, in the facts, in
 * the prompt shape and in the composer; only `money.owed` holds an amount. So
 * the amount is named once, by the invoice line, and the booking line says only
 * that the person has not paid. No behaviour change was needed; this pins it,
 * so a later change that adds an amount to the booking line fails here.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import { buildStatements, composeFallback } from '../BriefingNarrator';
import type { BriefingFacts } from '../BriefingFactsService';

function facts(): BriefingFacts {
  return {
    day: {
      timezone: 'Asia/Jerusalem',
      date: '2026-12-07',
      startUtc: '2026-12-06T22:00:00.000Z',
      endUtc: '2026-12-07T22:00:00.000Z',
      localHour: 7,
    },
    appointments: {
      total: 1,
      completed: 0,
      ready: 0,
      awaitingIntake: [],
      /* Dana's booking today is unpaid... */
      awaitingPayment: [{ name: 'Dana Levi', timeLocal: '10:00' }],
      cancelled: [],
      noShows: [],
      syncFailures: 0,
    },
    money: {
      /* ...and the invoice raised for that same booking is overdue. */
      owed: [{ name: 'Dana Levi', amount: 1234, currency: 'ILS', overdue: true, dueDate: '2026-12-01' }],
      totalOwed: 1234,
      currency: 'ILS',
      mixedCurrency: false,
      receivedToday: 0,
      receivedCount: 0,
      receivedMixedCurrency: false,
      instalmentsDue: [],
      retrying: 0,
    },
    isQuiet: false,
    outlook: {
      quotesAccepted: { count: 0, people: [] },
      quotesDeclined: { count: 0, people: [] },
      unanswered: { count: 0, people: [] },
      repliesWaiting: { count: 0, people: [] },
      refunded: { count: 0, people: [] },
      newLeads: { count: 0, people: [] },
      quotesWaiting: { count: 0, people: [] },
      quotesOut: { count: 0, people: [] },
      stagesToBill: { count: 0, people: [] },
    },
  } as unknown as BriefingFacts;
}

/** How many times the figure appears, in any locale's grouping ("1,234", "1.234", "1 234", "1234"). */
const timesNamed = (text: string) => (text.match(/1[,.\s  ]?234/g) ?? []).length;

describe.each(['en', 'he', 'es'] as const)('in %s', language => {
  it('the statements name the amount exactly once', () => {
    const text = buildStatements(facts(), language).join('\n');
    expect(timesNamed(text)).toBe(1);
  });

  it('the composer names it exactly once too', () => {
    expect(timesNamed(composeFallback(facts(), language))).toBe(1);
  });
});

describe('why: the booking line carries no figure at all', () => {
  it('a booking unpaid today with no invoice adds no amount anywhere', () => {
    const noInvoice = facts();
    noInvoice.money.owed = [];
    noInvoice.money.totalOwed = 0;

    const text = buildStatements(noInvoice, 'en').join('\n');
    expect(timesNamed(text)).toBe(0);
    // The person is still named as not having paid.
    expect(text).toMatch(/Dana Levi/);
  });
});

/**
 * The shared slice 8 fixture for the gate-level A3 tests (Learning Loop Phase A,
 * section 13 "Tests"): a business whose usual ILS invoice is ₪500, a client who
 * has paid before and one who never has, and the handler facts under which each
 * automatic sender of the two money jobs is the job's owner.
 *
 * The facts loader is replaced in each test file with:
 *
 *   jest.mock('@/lib/business-os/jobs/sendCheckFacts', () => ({
 *     loadMoneyCheckFacts: (read: MoneyCheckRead) => mockMoneyFacts(read),
 *   }));
 *
 * where `mockMoneyFacts = moneyFactsFrom(FIXTURE_HISTORY)` (or another history),
 * so no test reaches the network (G8). Not a test file: outside `__tests__`.
 */

import type { GapId } from '@/lib/business-os/gaps/types';
import type { OperationalAutomationId } from '@/lib/business-os/gaps/automations';
import type { MoneyCheckFacts, PaidInvoiceAmount } from '../sendChecks';
import type { MoneyCheckRead } from '../sendCheckFacts';
import type { HandlerFacts } from '../whoHandles';

export const FIXTURE_USER = '11111111-1111-4111-8111-111111111111';
export const PAID_CLIENT = 'c-paid';
export const NEVER_PAID_CLIENT = 'c-never';

/** Five paid ILS invoices, median ₪500 (the section 13 fixture). */
export const FIXTURE_HISTORY: PaidInvoiceAmount[] = [400, 450, 500, 550, 600].map(amount => ({
  amount,
  currency: 'ILS',
}));

/**
 * A stand-in for `loadMoneyCheckFacts` over a fixed history. Like the real
 * read, it returns only the asked currencies' history; the pure check filters
 * again, so a test may also hand it a mixed list to prove the second filter.
 */
export function moneyFactsFrom(
  history: PaidInvoiceAmount[] | 'unreadable',
  options: { filterByCurrency?: boolean; paidBefore?: Record<string, boolean | 'unreadable'> } = {}
) {
  const paidBefore = options.paidBefore ?? { [PAID_CLIENT]: true, [NEVER_PAID_CLIENT]: false };
  return jest.fn(async (read: MoneyCheckRead): Promise<Pick<MoneyCheckFacts, 'paidInvoices' | 'paidBefore'>> => {
    const codes = read.currencies.map(c => (typeof c === 'string' ? c.trim().toUpperCase() : null));
    const paidInvoices =
      history === 'unreadable'
        ? 'unreadable'
        : options.filterByCurrency === false
          ? history
          : history.filter(row => codes.includes((row.currency ?? '').toUpperCase()));
    return {
      paidInvoices,
      paidBefore: read.contactId ? paidBefore[read.contactId] ?? false : null,
    };
  });
}

export function handlerFacts(
  over: { on?: OperationalAutomationId[]; agents?: Record<string, number> } = {}
): HandlerFacts {
  return {
    readState: 'ok',
    chasersOn: over.on ?? [],
    overdueMilestones: null,
    liveAgents: new Map(Object.entries(over.agents ?? {})),
    coverageByGap: new Map() as Map<GapId, number>,
    claims: [],
  };
}

/** Every money sender switched on: the invoice chaser, the collection agent, the quote chaser, the deals agent. */
export const ALL_MONEY_SENDERS_ON = handlerFacts({
  on: ['chase_invoices', 'chase_quotes'],
  agents: { chase_overdue_invoices: 60, follow_up_stalled_deals: 30 },
});

/**
 * The invoice reminder schedule, in one place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE OWNER'S SCHEDULE, FOR EVERY BUSINESS (final, 2026-12-09):
 *
 *   day -3          one friendly "due soon" note          the chaser
 *   day 0           the due-day note                      the chaser
 *   day +3, +7      the overdue reminders, then the chaser stops
 *   day 8 onward    the collection agent, if installed: one message a week
 *                   per client, listing everything still owed
 *
 * And across ALL of them: no two emails about invoices to the same client
 * within 3 days, whichever sender (`CLIENT_INVOICE_EMAIL_SPACING_DAYS`, held at
 * the one pre-send gate). So when the chaser wrote on day 7, the agent's first
 * message lands on day 10 at the earliest.
 *
 * Nothing on day -1, and nothing about lateness before the due date has passed
 * on the business's own calendar.
 *
 * WHY THIS MODULE EXISTS. The same schedule was written down in four places
 * that did not agree: the service's fallback, the column defaults from
 * `20260723_enhance_payments.sql` (`{3,1}` and `{1,3,7}`), the owner-facing copy
 * ("days 1, 3 and 7"), and `overdueMilestones`. The service reads the COLUMN
 * first, and every profile carried the column default, so a fix to the fallback
 * was never read: clients were still chased on day -1, day 0 and day +1.
 *
 * Now: these constants are the source. Migration 20261157 sets the column
 * defaults to the same lists, `senderOrder.AGENT_TAIL_STARTS_AFTER_DAYS` is the
 * last overdue day, and `reminderScheduleIsOneSchedule.guard.test.ts` fails if
 * the newest migration, these constants, the agent's start or the copy drift.
 *
 * Pure, no I/O: the Needs-you gap, the detectors, the gate and the dialog read
 * it as well as the service, and none of them should pull the email stack in.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { shiftBusinessDateKey } from '@/lib/scheduling/businessTime';

/** Days BEFORE the due date on which the friendly note goes. One, three days out. */
export const DEFAULT_DAYS_BEFORE_DUE: number[] = [3];

/** Days PAST the due date on which the chaser writes. After the last one it stops. */
export const DEFAULT_OVERDUE_DAYS: number[] = [3, 7];

/**
 * The least number of calendar days, on the business's calendar, between two
 * emails about invoices to the same client, whichever sender wrote them. The
 * one pre-send gate holds it (`preSendGate`, the `invoice_chase` job).
 */
export const CLIENT_INVOICE_EMAIL_SPACING_DAYS = 3;

/**
 * Every day a client hears about one invoice from the chaser, relative to its
 * due date, lowest first. With the defaults: -3, 0, 3, 7.
 */
export function clientReminderDays(
  daysBefore: readonly number[] = DEFAULT_DAYS_BEFORE_DUE,
  overdueDays: readonly number[] = DEFAULT_OVERDUE_DAYS
): number[] {
  const all = new Set<number>([...daysBefore.map(d => -d), 0, ...overdueDays]);
  return [...all].sort((a, b) => a - b);
}

/**
 * Whole calendar days from one date key to another (`YYYY-MM-DD`). Both are
 * dates, so this is plain date arithmetic with no zone left in it.
 */
export function calendarDaysBetween(fromKey: string, toKey: string): number {
  const asUtc = (key: string) => {
    const [y, m, d] = key.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((asUtc(toKey) - asUtc(fromKey)) / 86_400_000);
}

/**
 * The first business date on which another invoice email may go to a client
 * whose last one went on `lastSentKey`, or null when today is already allowed.
 */
export function nextAllowedInvoiceEmailDay(lastSentKey: string, todayKey: string): string | null {
  if (calendarDaysBetween(lastSentKey, todayKey) >= CLIENT_INVOICE_EMAIL_SPACING_DAYS) return null;
  return shiftBusinessDateKey(lastSentKey.slice(0, 10), CLIENT_INVOICE_EMAIL_SPACING_DAYS);
}

/**
 * The last day (in days past due) on which the overdue step for `milestone`
 * may still go out: the day before the NEXT step, or for the last step,
 * `CLIENT_INVOICE_EMAIL_SPACING_DAYS` days after it (the collection agent's
 * stretch). One rule for the scan that writes the row and the check that
 * sends it (SA S2 / D11), so a step is deferred inside this bound and never
 * beyond it.
 */
export function lastAllowedOverdueDay(milestone: number, milestones: readonly number[]): number {
  const list = [...new Set(milestones.length ? milestones : DEFAULT_OVERDUE_DAYS)].sort((a, b) => a - b);
  const next = list.find(day => day > milestone);
  return next !== undefined ? next - 1 : milestone + CLIENT_INVOICE_EMAIL_SPACING_DAYS;
}

/**
 * Which overdue step the chaser owes this invoice today, or null.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT USED TO BE AN EXACT MATCH, AND A MISSED DAY WAS LOST FOR GOOD.
 *
 * `processOverdueItems` sent only when the days late EQUALLED a step. Any
 * reason it did not write the row on that very day (the client had heard about
 * another invoice that morning, the invoice was raised after its due date and
 * still inside its day of grace, the cron missed the send hour) meant the next
 * day matched nothing and the step never went. Live, 2026-12-09: INV-00034,
 * due and raised on 6 December; its day-1 and day-3 reminders never went out
 * because other invoices for the same client had been emailed on those days.
 *
 * Now: the latest step on or before today, as long as today is still inside
 * that step's bound (`lastAllowedOverdueDay`). The caller asks whether the step
 * is already covered (a row written on or after its day) so it is written once.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function overdueMilestoneToChase(daysOverdue: number, milestones: readonly number[]): number | null {
  if (!Number.isFinite(daysOverdue) || daysOverdue <= 0) return null;
  const list = [...new Set(milestones.length ? milestones : DEFAULT_OVERDUE_DAYS)].sort((a, b) => a - b);
  let step: number | null = null;
  for (const day of list) if (day <= daysOverdue) step = day;
  if (step === null) return null;
  return daysOverdue <= lastAllowedOverdueDay(step, list) ? step : null;
}

/**
 * A list of day numbers the way each language's copy writes it:
 * "3 and 7", "3 y 7", "3 ו-7". Used by the copy guard, so the strings it
 * compares against are built from the constant, not typed again.
 */
export function formatDayList(days: readonly number[], language: 'en' | 'es' | 'he'): string {
  const parts = days.map(String);
  if (parts.length <= 1) return parts.join('');
  const last = parts[parts.length - 1];
  const head = parts.slice(0, -1).join(', ');
  if (language === 'he') return `${head} ו-${last}`;
  return `${head} ${language === 'es' ? 'y' : 'and'} ${last}`;
}

// ==================== THE SEND-TIME CHECK ====================

export interface ReminderTimingInput {
  /** `payment_reminders.reminder_type`. */
  reminderType: string;
  /** `metadata.daysBefore` when it is a number; null on rows the schedule did not write. */
  daysBefore: number | null;
  /** `metadata.overdueDays` (the milestone an overdue row was written for), when a number. */
  overdueDays?: number | null;
  /** The invoice's or instalment's due date NOW (`YYYY-MM-DD`), not when the row was written. */
  dueDate: string | null;
  /** The date where the business is (`businessDateKey`), never the UTC date. */
  businessToday: string;
  /** The business's before-due list as it stands now. */
  configuredDaysBefore: readonly number[];
  /** The business's overdue list as it stands now; the default when absent. */
  configuredOverdueDays?: readonly number[];
  /**
   * A scheduled or automatic sender (the drain). False for the owner's own
   * press, which is held to the "never early" rules only.
   */
  automatic: boolean;
}

export type ReminderTimingVerdict =
  | { send: true }
  /** Too early for the CURRENT due date: move it to `sendOn` (a business date key). */
  | { send: false; reason: 'before_its_day'; sendOn: string }
  /** An overdue reminder while the due date has not passed where the business is. */
  | { send: false; reason: 'not_late_yet' }
  /** Its day went by (a late drain, or the due date moved earlier); the later steps take over. */
  | { send: false; reason: 'past_its_day' }
  /** Written under a list the business no longer has (the old day -1). */
  | { send: false; reason: 'no_longer_on_the_schedule' };

/**
 * May this reminder row go out TODAY, against the due date as it is NOW?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY AT SEND TIME. Pre-due rows are written when an invoice is raised and sent
 * days later. In between the owner can move the due date (the invoice PUT
 * accepts `due_date`), and the row still fires on the day it was written for:
 * a "due in three days" note to a client who now has two weeks. The drain is
 * the one place every row passes through, so this is asked there, on the
 * claimed row, immediately before the send (durable-queue-drain step 6).
 *
 * THE RULES.
 *   upcoming_due  never before (due - daysBefore). For an automatic sender,
 *                 ONLY on that day: a late "due soon" note would sit two days
 *                 from the due-day note (SA S1), so it is dropped and the
 *                 due-day note follows. Never for a day the business's list
 *                 no longer has.
 *   due_today     never before the due day; automatic: never after it.
 *   overdue       never until the due date has passed on the business
 *                 calendar, whoever is sending. An automatic row that has
 *                 stalled is dropped once it would reach the NEXT milestone's
 *                 day (that step carries the chase), or, for the last
 *                 milestone, once it is more than the client spacing past its
 *                 day (the collection agent's stretch). A row pushed back by
 *                 the client spacing alone always survives: the spacing moves
 *                 a row at most `CLIENT_INVOICE_EMAIL_SPACING_DAYS` days.
 *
 * WHY NOT "milestone + 1" (SA S2 asked for it). The concern was a stalled
 * day-3 row landing on day 6 and the day-7 step on the next morning. The
 * client spacing at the gate now makes that impossible on its own (day 7
 * would wait for day 9), and a +1 bound would drop every row the spacing
 * legitimately moved by two or three days, which the owner ruled must be
 * deferred, not dropped.
 *
 * A row the schedule did not write (`daysBefore` null on an `upcoming_due`, as
 * the ad-hoc send creates) has no day of its own and is not judged by date.
 * No due date at all: nothing to judge, the other guards decide.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function reminderTiming(input: ReminderTimingInput): ReminderTimingVerdict {
  if (!input.dueDate) return { send: true };

  const due = input.dueDate.slice(0, 10);
  const today = input.businessToday.slice(0, 10);

  switch (input.reminderType) {
    case 'upcoming_due': {
      if (input.daysBefore === null) return { send: true };

      if (input.automatic && !input.configuredDaysBefore.includes(input.daysBefore)) {
        return { send: false, reason: 'no_longer_on_the_schedule' };
      }

      const itsDay = shiftBusinessDateKey(due, -input.daysBefore);
      if (today < itsDay) return { send: false, reason: 'before_its_day', sendOn: itsDay };
      if (input.automatic && today > itsDay) return { send: false, reason: 'past_its_day' };
      return { send: true };
    }

    case 'due_today': {
      if (today < due) return { send: false, reason: 'before_its_day', sendOn: due };
      if (input.automatic && today > due) return { send: false, reason: 'past_its_day' };
      return { send: true };
    }

    case 'overdue': {
      if (today <= due) return { send: false, reason: 'not_late_yet' };

      const milestone = input.overdueDays;
      if (input.automatic && typeof milestone === 'number' && Number.isFinite(milestone)) {
        const lastAllowed = lastAllowedOverdueDay(milestone, input.configuredOverdueDays ?? []);
        if (calendarDaysBetween(due, today) > lastAllowed) return { send: false, reason: 'past_its_day' };
      }
      return { send: true };
    }

    default:
      return { send: true };
  }
}

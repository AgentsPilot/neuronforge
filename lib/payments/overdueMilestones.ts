/**
 * The days past due on which a business chases an unpaid invoice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE SOURCE, BECAUSE TWO DEFAULTS DISAGREE AND THE COPY QUOTES A THIRD.
 *
 * The list lives in three places: this module's default, the column default
 * `{1,3,7}` from `20260723_enhance_payments.sql`, and owner-facing copy that
 * states "days 1, 3 and 7" as a fact.
 *
 * The two defaults do NOT agree — the service's was `[3,7,14]`. That has cost
 * nothing so far because every profile on the platform carries the column value
 * `{1,3,7}`, which is what the copy quotes. The harm is latent: the first
 * account created without that column would be shown a schedule it is not on.
 * Worth closing by making the two defaults the same; left alone here because
 * changing a send cadence is a behaviour change and this module is not the
 * place to smuggle one in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY ITS OWN MODULE, AND NOT A FUNCTION ON THE SERVICE
 *
 * The Needs-you gap has to ask the same question, and importing
 * `PaymentReminderService` to ask it pulls the whole email stack — branding,
 * theme resolution, templates — into `lib/business-os/gaps`, which runs on every
 * dashboard load. Two pure functions and a number do not need any of that.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Five touches over seventeen days, never two inside three. */
export const DEFAULT_OVERDUE_DAYS = [3, 7, 14];

/** This business's milestones, lowest first. Empty or absent means the default. */
export function overdueMilestones(fromProfile: number[] | null | undefined): number[] {
  const days = fromProfile?.length ? fromProfile : DEFAULT_OVERDUE_DAYS;
  return [...days].sort((a, b) => a - b);
}

/**
 * Can the chaser still reach this invoice?
 *
 * `processOverdueItems` sends only when the day count EQUALS a milestone, so an
 * invoice already past the last one can never be chased again — not today, not
 * ever. That is not a bug being papered over here: it is the reason the
 * Needs-you card has to pick the invoice up instead, and this is the test it
 * uses to know when.
 */
export function chaserCanStillReach(
  daysOverdue: number,
  fromProfile: number[] | null | undefined
): boolean {
  const milestones = overdueMilestones(fromProfile);
  return daysOverdue <= milestones[milestones.length - 1];
}

/**
 * The least time between two reminders about the SAME invoice, whatever list
 * each came from.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FORTY HOURS: BLOCKS NEXT-DAY PAIRS, LETS TWO-DAY STEPS THROUGH.
 *
 * It began as a 24-hour floor scoped to one reminder type, which let day -1,
 * day 0 and day +1 all through: three mornings in a row, one entry from each
 * list. It was then widened to 72 hours across every list.
 *
 * 72 hours was wider than the owner's own schedule. The column default is
 * `{1,3,7}`, and day 1 to day 3 is 48 hours, so with the floor at 72 the day-3
 * step could never follow a day-1 send: it was skipped, silently, on every
 * invoice. Measured 2026-11-30: three invoices chased on day 1 (28 Nov) were
 * refused their day-3 send, and three more had day 1 refused because a
 * "due today" note had gone out the morning before.
 *
 * Under 48 hours, so that sends at the same hour on two different days are never
 * a few seconds short: the cron runs hourly and its minute drifts. Over 24, so
 * the three-mornings-in-a-row case stays blocked.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const MIN_HOURS_BETWEEN_REMINDERS = 40;

/**
 * Will the milestone chaser send this invoice another reminder?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The Needs-you card asks this to decide whether an invoice is the owner's
 * again. It used to answer "no" the moment ONE overdue reminder had gone out,
 * on the belief that the chaser queues its whole round as `pending` up front.
 * It does not: `processOverdueItems` writes one reminder, on the day a
 * milestone falls, and nothing for the steps after it. So an invoice chased on
 * day 1 was put on the card as "the chaser has finished" with days 3 and 7
 * still to come.
 *
 * So the question is asked of the schedule: is there a milestone today or
 * ahead that the spacing rule will let through? `hoursSinceLastSent` is the
 * last reminder of any kind about this invoice, or `null` when none is known,
 * in which case spacing cannot refuse anything.
 *
 * Today's own milestone counts only when the spacing would let it through:
 * once it has been sent, or refused, the next one is what matters.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function chaserWillSendAgain(
  daysOverdue: number,
  fromProfile: number[] | null | undefined,
  hoursSinceLastSent: number | null
): boolean {
  return nextChaseMilestone(daysOverdue, fromProfile, hoursSinceLastSent) !== null;
}

/**
 * WHICH milestone the chaser will send on next, as a day count past the due
 * date — or null where it will send no more.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME TEST AS `chaserWillSendAgain`, KEEPING ITS ANSWER.
 *
 * That function walked the milestones, found the one that will fire, and
 * returned `true` — throwing away the only fact the owner actually wants. The
 * Needs-you card could therefore say "something will chase this" and not "the
 * next reminder goes on the 4th", and reported as a defect in exactly those
 * words: "you shall fetch it and also explain what chasing and when is the
 * next chaser".
 *
 * It cannot be answered by looking for a queued `payment_reminders` row.
 * `processOverdueItems` writes one reminder on the day its milestone falls and
 * nothing for the steps after it, so an invoice between milestones has no row
 * to find and a card reading the queue concluded nobody was chasing it. The
 * schedule lives in the owner's own milestone list, and this is where it is
 * read.
 *
 * `chaserWillSendAgain` is now this function with its answer discarded, so the
 * suppression rule and the sentence on the card cannot drift apart.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function nextChaseMilestone(
  daysOverdue: number,
  fromProfile: number[] | null | undefined,
  hoursSinceLastSent: number | null
): number | null {
  for (const milestone of overdueMilestones(fromProfile)) {
    if (milestone < daysOverdue) continue;
    if (hoursSinceLastSent === null) return milestone;

    const hoursUntil = (milestone - daysOverdue) * 24;
    if (hoursSinceLastSent + hoursUntil >= MIN_HOURS_BETWEEN_REMINDERS) return milestone;
  }

  return null;
}

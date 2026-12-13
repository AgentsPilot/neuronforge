/**
 * Why Stripe ended a card plan, decided only from what can be proved (money
 * fix A-F3, owner decision 2026-12-13; SA code review A-F3 finding 2).
 *
 * "Owner cancelled" (close the periods) needs ALL of: Stripe's reason is
 * `cancellation_requested`, AND it ended more than an hour before the
 * `cancel_at` we set, AND more than an hour before the due date of the plan's
 * last open period (our own bound). Anything else is never closed.
 */

import { classifyPlanEnd } from '../planEndedAtStripe';

const NOW = 1_800_000_000;
const HOUR = 3_600;
const DAY = 86_400;
const REQUESTED = { reason: 'cancellation_requested' };

describe('classifyPlanEnd', () => {
  it('owner cancelled in the dashboard, well before both bounds: closed', () => {
    expect(
      classifyPlanEnd(
        { cancellation_details: REQUESTED, cancel_at: NOW + 30 * DAY, ended_at: NOW },
        { lastOpenDue: NOW + 20 * DAY }
      )
    ).toBe('owner_cancelled');
  });

  it('the card gave up: keep billing', () => {
    expect(classifyPlanEnd({ cancellation_details: { reason: 'payment_failed' }, ended_at: NOW }, { lastOpenDue: NOW })).toBe(
      'keep_billing'
    );
  });

  it('ran out at the cancel_at we set: keep billing', () => {
    expect(
      classifyPlanEnd({ cancellation_details: REQUESTED, cancel_at: NOW, ended_at: NOW }, { lastOpenDue: NOW - 30 * DAY })
    ).toBe('keep_billing');
  });

  /*
   * SA finding 2: the client paid period 1 early, so the schedule (the real
   * bound) runs ahead of our dates and ends before the `cancel_at` we set at
   * creation. The last charge failed at that natural end. Stripe's reason may
   * be `cancellation_requested`. The last open period is due BEFORE the end,
   * so this is never "owner cancelled": the client still owes it.
   */
  it('early payment, last charge failed at the natural end: NEVER closed', () => {
    const lastDue = NOW - 2 * DAY;
    const kind = classifyPlanEnd(
      { cancellation_details: REQUESTED, cancel_at: NOW + 5 * DAY, ended_at: NOW },
      { lastOpenDue: lastDue }
    );
    expect(kind).not.toBe('owner_cancelled');
    expect(['unclear', 'keep_billing']).toContain(kind);
  });

  it('ended less than an hour before the last open period was due: not provably early, unclear', () => {
    expect(
      classifyPlanEnd(
        { cancellation_details: REQUESTED, cancel_at: NOW + 30 * DAY, ended_at: NOW },
        { lastOpenDue: NOW + HOUR / 2 }
      )
    ).toBe('unclear');
  });

  it('a checkout-sold plan with no cancel_at: unclear, the owner decides', () => {
    expect(
      classifyPlanEnd({ cancellation_details: REQUESTED, ended_at: NOW }, { lastOpenDue: NOW + 20 * DAY })
    ).toBe('unclear');
  });

  it('"cancel at period end" alone is not proof: unclear unless both bounds are well ahead', () => {
    expect(
      classifyPlanEnd(
        { cancellation_details: REQUESTED, cancel_at_period_end: true, cancel_at: NOW, ended_at: NOW },
        { lastOpenDue: NOW + 20 * DAY }
      )
    ).not.toBe('owner_cancelled');
  });

  it('no open period known: unclear', () => {
    expect(
      classifyPlanEnd({ cancellation_details: REQUESTED, cancel_at: NOW + 30 * DAY, ended_at: NOW }, { lastOpenDue: null })
    ).toBe('unclear');
  });

  it.each([
    ['no details', {}],
    ['null reason', { cancellation_details: { reason: null } }],
    ['payment_disputed', { cancellation_details: { reason: 'payment_disputed' } }],
    ['an unknown reason', { cancellation_details: { reason: 'canceled_by_retention_policy' } }],
    ['no end time', { cancellation_details: REQUESTED, cancel_at: NOW + DAY }],
  ])('%s: unclear, the owner is asked', (_c, subscription) => {
    expect(classifyPlanEnd(subscription, { lastOpenDue: NOW + 20 * DAY })).toBe('unclear');
  });

  it('uses canceled_at when ended_at is missing', () => {
    expect(
      classifyPlanEnd(
        { cancellation_details: REQUESTED, cancel_at: NOW + 30 * DAY, canceled_at: NOW },
        { lastOpenDue: NOW + 20 * DAY }
      )
    ).toBe('owner_cancelled');
  });
});

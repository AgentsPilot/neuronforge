/**
 * A plan period the biller is HOLDING does not say "Invoiced automatically on
 * {date}" (money fix A-F3, SA code review finding 1).
 *
 * When Stripe ends a card plan without a clear reason, the plan row carries
 * `cancel_reason = 'ended_at_stripe_unclear'` and the hourly biller leaves its
 * periods alone until the owner answers in Needs-you. The booking's payment
 * dialog told her those periods would bill themselves on their dates, which is
 * false while the hold stands.
 *
 * Read on source, across the three hops the fact travels: the bookings query
 * reads the plan's reason through the period's own plan, the drawer turns it
 * into `held`, and the dialog stops promising an automatic bill.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

describe('a held plan period', () => {
  it('the bookings query reads the plan reason through the period\'s own plan (explicit FK hint)', () => {
    const repo = read('lib/repositories/SchedulingRepository.ts');
    expect(repo).toMatch(
      /planPeriods:payment_plan_installments!payment_plan_installments_booking_id_fkey\([^)]*plan:payment_plan_subscriptions!payment_plan_installments_subscription_id_fkey\(cancel_reason\)/
    );
  });

  it('the drawer marks a period held when its plan carries the hold marker', () => {
    const drawer = read('components/crm/contact-drawer/CRMContactDrawerV2.tsx');
    expect(drawer).toMatch(/held: p\.plan\?\.cancel_reason === PLAN_ENDED_UNCLEAR/);
  });

  it('the dialog never says a held period bills itself, and says it waits for her', () => {
    const modal = read('components/crm/contact-drawer/PaymentManagementModal.tsx');
    expect(modal).toMatch(/!stopped && !stage\.invoiceId && stage\.trigger === 'date' && stage\.dueDate && !stage\.held/);
    expect(modal).toContain("t('crm.payment.held_for_owner')");
  });

  it('the held line has copy in every language, with no em dash', () => {
    for (const lang of ['en', 'he', 'es']) {
      const file = read(`lib/business-os/translations/${lang}.ts`);
      const line = file.split('\n').find(l => l.includes("'crm.payment.held_for_owner'"));
      expect(line).toBeDefined();
      expect(line).not.toContain('—');
    }
  });
});

/**
 * What a CARD plan is, stated once (money audit 2026-12-11, #2; SA point 7).
 *
 * A service sold in instalments that are collected online: the client's card
 * is kept by a Stripe subscription raised when they pay period 1
 * (`raisePlanSubscription`). Everything else, including an instalment plan
 * collected by invoice, is invoiced period by period.
 *
 * Two places must agree on this: `raisePlanSubscription`, which decides
 * whether paying a bill starts a subscription, and the reminder service's
 * dated-period scan, which decides whether a later period may be invoiced
 * while that subscription can still be raised. If they disagreed, a period
 * could be invoiced AND charged by the subscription.
 *
 * @module lib/payments/cardPlan
 */

import { isInstallmentPlan } from '@/lib/payments/PaymentPlanService';

export interface CardPlanServiceFields {
  collection?: string | null;
  payment_type?: string | null;
  installment_count?: number | null;
  price?: number | null;
}

export function isCardPlanService<T extends CardPlanServiceFields>(
  service: T | null | undefined
): service is T {
  if (!service) return false;
  return service.collection === 'online' && isInstallmentPlan(service);
}

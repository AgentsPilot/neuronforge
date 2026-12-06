/**
 * Default payment automation rules.
 *
 * The 3 coded default rules seeded for a user the first time a payment event is
 * emitted (DEFAULTS ONLY — user decision 2026-08-14; no CRUD API/UI this cycle).
 *
 * `ensureDefaultPaymentRules` is the idempotent guarded seed: if the user already
 * has ≥1 rule it returns immediately, so it is safe to call on every emit. It
 * imports ONLY the rule repository + getBlock + types (no engine, no
 * PaymentEventService) to avoid an import cycle with the emit path (M2).
 */

import { createLogger } from '@/lib/logger';
import { getBlock } from '@/lib/payments/PaymentBuildingBlocks';
import type { PaymentAutomationRuleRepository } from '@/lib/repositories/PaymentAutomationRepository';
import type {
  AutomationRule,
  TriggerConditionOperator,
} from '@/lib/services/PaymentAutomationEngine';
import type { PaymentEventType } from '@/lib/services/PaymentEventService';

const logger = createLogger({ service: 'defaultPaymentRules' });

/** A default rule literal — the persisted columns minus the DB-managed ones. */
export type DefaultPaymentRule = Omit<
  AutomationRule,
  'id' | 'user_id' | 'created_at' | 'updated_at'
>;

export const DEFAULT_PAYMENT_RULES: DefaultPaymentRule[] = [
  {
    name: 'Send reminder 3 days before due',
    description: 'Automatically send a payment reminder 3 days before an installment is due',
    trigger_event: 'installment.due_approaching' as PaymentEventType,
    trigger_conditions: [
      /*
       * ⚠️ UNREACHABLE FOR A DIFFERENT REASON, AND LEFT ALONE DELIBERATELY.
       *
       * `installment.due_approaching` has never been emitted by anything: the
       * `daysBefore` metadata elsewhere in `PaymentReminderService` goes to
       * `scheduleReminder`, which writes `payment_reminders` rather than a
       * payment event. So this condition cannot be validated against a real
       * emission, and guessing its field name would be inventing a contract.
       *
       * Whoever emits that event will see the mismatch immediately now, because
       * the enqueuer logs every no-match with the metadata keys it actually
       * found — which is the thing that was missing for the overdue rule below.
       */
      { field: 'metadata.days_until_due', operator: 'eq' as TriggerConditionOperator, value: 3 },
    ],
    action_block: 'send_payment_reminder',
    action_parameters: {
      installment_id: '$entity_id',
      contact_id: '$contact_id',
      channel: 'email',
    },
    delay_minutes: 0,
    max_executions_per_entity: 1,
    cooldown_hours: 24,
    is_active: true,
  },
  {
    name: 'Auto-retry failed payment after 4 hours',
    description: 'Schedule a retry when a payment fails',
    trigger_event: 'payment.failed' as PaymentEventType,
    trigger_conditions: null,
    action_block: 'schedule_retry',
    action_parameters: {
      invoice_id: '$entity_id',
      delay_hours: 4,
    },
    delay_minutes: 0,
    max_executions_per_entity: 3,
    cooldown_hours: 4,
    is_active: true,
  },
  {
    name: 'Send overdue notice after 1 day',
    description: 'Send a reminder when an installment becomes overdue',
    trigger_event: 'installment.overdue' as PaymentEventType,
    /*
     * `overdueDays`, NOT `overdue_days`.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * THIS ONE CHARACTER OF DIFFERENCE MEANT THE SUBSYSTEM NEVER RAN.
     *
     * `PaymentReminderService` emits `installment.overdue` and `invoice.overdue`
     * with `metadata: { overdueDays }`, and live rows confirm it:
     * `payment_events.metadata` reads `{"overdueDays": 1}`. This condition asked
     * for `metadata.overdue_days`, `evaluateConditions` found nothing, and
     * `paymentReactionEnqueuer` hit `continue` — with no log on the no-match
     * path, so the failure was invisible.
     *
     * Measured 2026-12-03: 25 matching `installment.overdue` events emitted
     * after these rules existed, 15 active rules across 5 businesses with
     * `execution_count = 0` on every one, and `payment_automation_executions`
     * empty since the table was created.
     *
     * The emitted name is the authority here, not this file: changing the
     * emitter instead would leave every historical row unmatchable.
     * ─────────────────────────────────────────────────────────────────────────
     */
    trigger_conditions: [
      { field: 'metadata.overdueDays', operator: 'eq' as TriggerConditionOperator, value: 1 },
    ],
    action_block: 'send_payment_reminder',
    action_parameters: {
      installment_id: '$entity_id',
      contact_id: '$contact_id',
      channel: 'email',
      template: 'overdue_notice',
    },
    delay_minutes: 0,
    max_executions_per_entity: 1,
    cooldown_hours: 48,
    is_active: true,
  },
];

/**
 * Idempotently seed the default rules for a user.
 *
 * Two-layer idempotency:
 *  1. Fast path — if the user already has ≥1 rule, return without writing (the
 *     common case on every emit after the first).
 *  2. Race safety — the first-seed insert goes through
 *     `insertDefaultsIgnoringDuplicates`, an `ON CONFLICT DO NOTHING` upsert backed
 *     by the `(user_id, name)` unique index. Two concurrent first-emit seeders can
 *     both pass the empty-check, but only one set of rows actually lands (the loser's
 *     rows are ignored) — so the user never ends up with duplicate defaults.
 *
 * Invalid action blocks are filtered (not fatal). Best-effort — logs and returns on
 * any error; never throws into the emit path.
 */
export async function ensureDefaultPaymentRules(
  userId: string,
  ruleRepo: PaymentAutomationRuleRepository
): Promise<void> {
  try {
    const { data: existing, error } = await ruleRepo.list(userId, { limit: 1 });
    if (error) {
      logger.warn({ err: error, userId }, 'Failed to check existing rules; skipping default seed');
      return;
    }
    if (existing && existing.length > 0) {
      /*
       * User already has rules — so seeding is a no-op, but one narrow repair
       * still runs.
       *
       * ─────────────────────────────────────────────────────────────────────
       * WHY A REPAIR AND NOT JUST A CODE FIX.
       *
       * `trigger_conditions` is DATA. The overdue rule shipped asking for
       * `metadata.overdue_days` while the emitter writes `overdueDays`, and
       * those rows are already in the database: 5 accounts, all three default
       * rules each, `execution_count = 0` on every one, and
       * `payment_automation_executions` empty since it was created. Correcting
       * the constant above fixes only accounts that have not been seeded yet,
       * which is none of the live ones.
       *
       * The repair is deliberately the narrowest thing that works: it rewrites
       * ONE known-wrong field name on a rule still carrying its shipped
       * default name, and touches nothing else. An owner who has edited a rule
       * keeps their edit, because the only value it will ever replace is the
       * exact string that never matched anything.
       *
       * Self-healing rather than a migration, for the same reason
       * `currentPlanIfStale` refreshes a stale plan at execution time: it runs
       * where the code that needs it runs.
       * ─────────────────────────────────────────────────────────────────────
       */
      await repairKnownBadConditionFields(userId, ruleRepo);
      return;
    }

    // Filter defaults whose action block is unknown (defensive; all 3 are valid today).
    const validRules = DEFAULT_PAYMENT_RULES.filter((rule) => {
      if (!getBlock(rule.action_block)) {
        logger.warn({ userId, actionBlock: rule.action_block }, 'Skipping default rule with unknown block');
        return false;
      }
      return true;
    });

    // Race-safe insert: ON CONFLICT DO NOTHING on (user_id, name).
    const { data: created, error: seedError } = await ruleRepo.insertDefaultsIgnoringDuplicates(
      userId,
      validRules
    );
    if (seedError) {
      logger.warn({ err: seedError, userId }, 'Failed to seed default payment automation rules');
      return;
    }

    logger.info({ userId, created: created ?? 0 }, 'Seeded default payment automation rules');
  } catch (err) {
    logger.warn({ err, userId }, 'ensureDefaultPaymentRules failed (non-fatal)');
  }
}

/**
 * Field names that never matched anything, and what the emitter actually sends.
 *
 * Only exact matches are rewritten. Adding an entry here is a claim that the
 * key on the left cannot be correct for any emission, which is why the overdue
 * one qualifies — live `payment_events.metadata` reads `{"overdueDays": 1}` —
 * and `metadata.days_until_due` does NOT: its event has never been emitted, so
 * nobody knows what key it would carry.
 */
const REPAIRABLE_CONDITION_FIELDS: Record<string, string> = {
  'metadata.overdue_days': 'metadata.overdueDays',
};

/** The shipped names, so an owner's own rule is never touched. */
const DEFAULT_RULE_NAMES = new Set(DEFAULT_PAYMENT_RULES.map((rule) => rule.name));

async function repairKnownBadConditionFields(
  userId: string,
  ruleRepo: PaymentAutomationRuleRepository
): Promise<void> {
  try {
    const { data: rules, error } = await ruleRepo.list(userId, { limit: 100 });
    if (error || !rules) return;

    for (const rule of rules) {
      if (!DEFAULT_RULE_NAMES.has(rule.name)) continue;

      const conditions = rule.trigger_conditions;
      if (!Array.isArray(conditions) || conditions.length === 0) continue;

      let changed = false;
      const repaired = conditions.map((condition) => {
        const field = (condition as { field?: unknown }).field;
        if (typeof field !== 'string') return condition;

        const corrected = REPAIRABLE_CONDITION_FIELDS[field];
        if (!corrected) return condition;

        changed = true;
        /* Only the field name changes; operator and value are the owner's. */
        return { ...condition, field: corrected };
      });

      if (!changed) continue;

      const { error: updateError } = await ruleRepo.update(rule.id, userId, {
        trigger_conditions: repaired,
      });

      if (updateError) {
        logger.warn(
          { err: updateError, userId, ruleId: rule.id },
          'Could not repair a payment rule condition field'
        );
        continue;
      }

      logger.info(
        { userId, ruleId: rule.id, ruleName: rule.name, conditions: repaired },
        'Repaired a payment rule whose condition field never matched the emitted metadata'
      );
    }
  } catch (err) {
    /* Never throws into the emit path, like everything else in this file. */
    logger.warn({ err, userId }, 'repairKnownBadConditionFields failed (non-fatal)');
  }
}

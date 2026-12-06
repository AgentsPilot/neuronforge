/**
 * Unit tests for ensureDefaultPaymentRules — the lazy, idempotent, race-safe
 * default-rule seed.
 *
 * Asserts:
 *  - fast path: if the user already has ≥1 rule, no insert is attempted.
 *  - first seed: the 3 defaults are inserted via the race-safe
 *    insertDefaultsIgnoringDuplicates (ON CONFLICT DO NOTHING), not a per-rule create.
 *  - a failed existence check skips the seed (best-effort, never throws).
 */

import {
  ensureDefaultPaymentRules,
  DEFAULT_PAYMENT_RULES,
} from '@/lib/payments/defaultPaymentRules';
import type { PaymentAutomationRuleRepository } from '@/lib/repositories/PaymentAutomationRepository';

function makeRepo(overrides: Partial<Record<'list' | 'insertDefaultsIgnoringDuplicates', jest.Mock>> = {}) {
  const list = overrides.list ?? jest.fn().mockResolvedValue({ data: [], error: null });
  const insertDefaultsIgnoringDuplicates =
    overrides.insertDefaultsIgnoringDuplicates ??
    jest.fn().mockResolvedValue({ data: DEFAULT_PAYMENT_RULES.length, error: null });
  return {
    repo: { list, insertDefaultsIgnoringDuplicates } as unknown as PaymentAutomationRuleRepository,
    list,
    insertDefaultsIgnoringDuplicates,
  };
}

describe('ensureDefaultPaymentRules', () => {
  it('is a no-op when the user already has rules (fast path — no insert)', async () => {
    const { repo, list, insertDefaultsIgnoringDuplicates } = makeRepo({
      list: jest.fn().mockResolvedValue({ data: [{ id: 'rule-existing' }], error: null }),
    });

    await ensureDefaultPaymentRules('u1', repo);

    expect(list).toHaveBeenCalledWith('u1', { limit: 1 });
    expect(insertDefaultsIgnoringDuplicates).not.toHaveBeenCalled();
  });

  it('seeds the 3 defaults via the race-safe ignore-duplicates insert on first emit', async () => {
    const { repo, insertDefaultsIgnoringDuplicates } = makeRepo();

    await ensureDefaultPaymentRules('u1', repo);

    expect(insertDefaultsIgnoringDuplicates).toHaveBeenCalledTimes(1);
    const [userId, rules] = insertDefaultsIgnoringDuplicates.mock.calls[0];
    expect(userId).toBe('u1');
    expect(rules).toHaveLength(DEFAULT_PAYMENT_RULES.length);
    expect(rules.map((r: { name: string }) => r.name)).toEqual(
      DEFAULT_PAYMENT_RULES.map((r) => r.name)
    );
  });

  it('skips the seed (no throw) when the existence check errors', async () => {
    const { repo, insertDefaultsIgnoringDuplicates } = makeRepo({
      list: jest.fn().mockResolvedValue({ data: null, error: new Error('db down') }),
    });

    await expect(ensureDefaultPaymentRules('u1', repo)).resolves.toBeUndefined();
    expect(insertDefaultsIgnoringDuplicates).not.toHaveBeenCalled();
  });
});

/**
 * The repair that makes the overdue rule reachable on accounts already seeded.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `trigger_conditions` is DATA, so correcting the constant fixed only accounts
 * that had never been seeded — which was none of the live ones. Five accounts
 * each carried the shipped overdue rule asking for `metadata.overdue_days`
 * while the emitter writes `overdueDays`; `execution_count` was 0 on all 15
 * rules and `payment_automation_executions` had been empty since creation.
 *
 * The repair is narrow on purpose. It rewrites one known-impossible field name
 * on a rule still carrying its shipped default name, and leaves everything
 * else — including `metadata.days_until_due`, whose event has never been
 * emitted, so nobody knows what key it would carry.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('ensureDefaultPaymentRules — repairing an already-seeded account', () => {
  const ruleRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'r1',
    name: 'Send overdue notice after 1 day',
    trigger_conditions: [{ field: 'metadata.overdue_days', value: 1, operator: 'eq' }],
    ...overrides,
  });

  function repoWith(rows: Array<Record<string, unknown>>) {
    const updates: Array<{ id: string; patch: Record<string, unknown> }> = [];
    return {
      updates,
      repo: {
        list: jest.fn().mockResolvedValue({ data: rows, error: null }),
        insertDefaultsIgnoringDuplicates: jest.fn(),
        update: jest.fn(async (id: string, _userId: string, patch: Record<string, unknown>) => {
          updates.push({ id, patch });
          return { data: null, error: null };
        }),
      },
    };
  }

  it('rewrites the field name that never matched the emitted metadata', async () => {
    const { repo, updates } = repoWith([ruleRow()]);

    await ensureDefaultPaymentRules('u1', repo as never);

    expect(updates).toHaveLength(1);
    expect(updates[0].patch.trigger_conditions).toEqual([
      { field: 'metadata.overdueDays', value: 1, operator: 'eq' },
    ]);
  });

  it('does not seed again on an account that already has rules', async () => {
    const { repo } = repoWith([ruleRow()]);

    await ensureDefaultPaymentRules('u1', repo as never);

    expect(repo.insertDefaultsIgnoringDuplicates).not.toHaveBeenCalled();
  });

  it('leaves a rule the owner renamed completely alone', async () => {
    const { repo, updates } = repoWith([ruleRow({ name: 'My own chasing rule' })]);

    await ensureDefaultPaymentRules('u1', repo as never);

    expect(updates).toHaveLength(0);
  });

  it('leaves the due-approaching field alone, since its event has never been emitted', async () => {
    const { repo, updates } = repoWith([
      ruleRow({
        name: 'Send reminder 3 days before due',
        trigger_conditions: [{ field: 'metadata.days_until_due', value: 3, operator: 'eq' }],
      }),
    ]);

    await ensureDefaultPaymentRules('u1', repo as never);

    expect(updates).toHaveLength(0);
  });

  it('leaves an already-correct rule alone, so this does not write every run', async () => {
    const { repo, updates } = repoWith([
      ruleRow({ trigger_conditions: [{ field: 'metadata.overdueDays', value: 1, operator: 'eq' }] }),
    ]);

    await ensureDefaultPaymentRules('u1', repo as never);

    expect(updates).toHaveLength(0);
  });

  it('survives a rule with no conditions, which is how the retry rule is stored', async () => {
    const { repo, updates } = repoWith([
      ruleRow({ name: 'Auto-retry failed payment after 4 hours', trigger_conditions: null }),
    ]);

    await expect(ensureDefaultPaymentRules('u1', repo as never)).resolves.toBeUndefined();
    expect(updates).toHaveLength(0);
  });
});

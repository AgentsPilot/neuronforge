/**
 * The action is routed by the kind of the IDS, not by what the count is called.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEFECT, AND WHY IT WAS SILENT
 *
 * `affectedEntityType` labels the COUNT, because INV-2 says a number is the
 * thing it is labelled as. `cash_revenue_at_risk` therefore reports `contact`:
 * its count is three PEOPLE owing across sixteen invoices, and a card saying
 * "3 invoices" there was a live defect that had to be fixed.
 *
 * `enqueueInsightActions` routed on that same field. It both checked the
 * process could accept the type AND picked the column the ids are written
 * into. So a correct narration decision silently broke the action:
 * `chase_overdue_invoices` accepts `invoice`, the detection said `contact`, and
 * every press returned `skipped` with nothing queued.
 *
 * Silent is the operative word. The owner sees a button, presses it, and the
 * only trace is one `warn` line. `insight-dry-run` surfaced it, because the
 * type is decided inside `evaluate` and no static test can see it.
 *
 * ⚠️ THE REPOSITORY IS MOCKED, so this suite reaches no network. The enqueuer
 * writes through `insightActionRepository`, which talks to Supabase at module
 * scope; a test that let it run would pass on a refused connection and prove
 * nothing, which is how 11 sockets once left `measureDueInsights.test.ts`.
 *
 * @module lib/business-os/insight/automation/__tests__/theChaseReachesWhatItNames
 */

import { enqueueInsightActions } from '../InsightActionEnqueuer';
import { insightActionRepository } from '@/lib/repositories/InsightActionRepository';
import type { DetectionResult } from '../../detectors/types';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('@/lib/repositories/InsightActionRepository', () => ({
  insightActionRepository: { enqueue: jest.fn() },
}));

const enqueue = insightActionRepository.enqueue as jest.Mock;

/** A revenue-at-risk detection: the count is people, the ids are invoices. */
function detection(over: Partial<DetectionResult> = {}): DetectionResult {
  return {
    detectorId: 'cash_revenue_at_risk',
    detectedAt: new Date(),
    category: 'cash_flow',
    severity: 'high',
    metricKey: 'cashflow.revenue_at_risk',
    currentValue: 8246.69,
    baselineValue: 0,
    thresholdValue: 0,
    percentChange: 0,
    direction: 'above',
    /* Labels the COUNT: three people. */
    affectedEntityType: 'contact',
    affectedCount: 3,
    /* The ids are the invoices the chase acts on. */
    affectedEntityIds: ['inv-1', 'inv-2', 'inv-3'],
    actionEntityType: 'invoice',
    eligibleForAutomation: true,
    ...over,
  } as DetectionResult;
}

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ data: { id: 'q1', duplicate: false }, error: null });
});

describe('a count labelled one way and ids of another kind', () => {
  const run = (d: DetectionResult) =>
    enqueueInsightActions({
      userId: 'u1',
      processId: 'chase_overdue_invoices',
      detection: d,
      detectorId: d.detectorId,
    });

  it('queues the chase, because the ids are invoices', async () => {
    const result = await run(detection());

    expect(result.skipped).toBeNull();
    expect(result.queued).toBeGreaterThan(0);
  });

  it('writes the ids into the column their own kind belongs in', async () => {
    await run(detection());

    /*
     * `TARGET_COLUMN` is picked from the same resolved type. Routing on the
     * count's label would have put invoice ids in `contact_id`, which is the
     * second half of the same bug.
     */
    const rows = enqueue.mock.calls.map(([arg]) => arg as Record<string, unknown>);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(r => Boolean(r.invoice_id))).toBe(true);
    expect(rows.some(r => Boolean(r.contact_id))).toBe(false);
  });

  it('is refused without the declaration, which is what used to happen', async () => {
    /*
     * The regression, stated as a test: drop `actionEntityType` and the
     * enqueuer falls back to the count's label, which this process cannot
     * accept. If this ever starts queueing, the fallback has been widened too
     * far and a detector's ids are being trusted without being declared.
     */
    const full = detection();
    delete (full as { actionEntityType?: string }).actionEntityType;

    const result = await enqueueInsightActions({
      userId: 'u1',
      processId: 'chase_overdue_invoices',
      detection: full,
      detectorId: 'cash_revenue_at_risk',
    });

    expect(result.queued).toBe(0);
    expect(result.skipped).toContain('needs invoice');
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('the ordinary case, where the count and the ids are one kind', () => {
  it('still routes on the entity type when no separate kind is declared', async () => {
    /*
     * Every other detector. The fallback must keep working, or this fix would
     * have broken the three processes that were never confused.
     */
    const plain = detection({ detectorId: 'cash_ar_overdue', affectedEntityType: 'invoice' });
    delete (plain as { actionEntityType?: string }).actionEntityType;

    const result = await enqueueInsightActions({
      userId: 'u1',
      processId: 'chase_overdue_invoices',
      detection: plain,
      detectorId: 'cash_ar_overdue',
    });

    expect(result.skipped).toBeNull();
    expect(result.queued).toBeGreaterThan(0);
  });
});

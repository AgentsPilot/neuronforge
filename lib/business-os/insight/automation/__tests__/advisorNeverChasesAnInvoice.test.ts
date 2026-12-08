/**
 * The advisor does not queue an invoice chase. Nothing else changes.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2: SA ruling W-Q11, part 1 (A0-R22, J-R6).
 *
 * One overdue invoice could be chased from four places: the invoice chaser on
 * its milestone days, the collection agent on the tail, the Needs-you
 * "Chase payment" button, and the advisor's "Handle it for me", which queued a
 * `chase_invoice` row per invoice. The advisor is never the owner of that job,
 * so from slice 2 the enqueuer refuses `chase_overdue_invoices`, the same way
 * it has always refused `draft_reply_templates`. The server then agrees with
 * the card, which no longer offers it.
 *
 * What must NOT change (pinned below): the other two send processes still
 * queue, and a mis-wired detector still reports its wiring fault first. The
 * `chase_invoice` dispatch is untouched, so rows queued before the change still
 * drain (part 2 of the ruling; the slice 5a gate refuses them at send).
 *
 * ⚠️ The repository is mocked, so this reaches no network.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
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

function detection(over: Partial<DetectionResult> = {}): DetectionResult {
  return {
    detectorId: 'cash_ar_overdue',
    detectedAt: new Date(),
    category: 'cash_flow',
    severity: 'high',
    metricKey: 'cashflow.ar_overdue',
    currentValue: 1200,
    baselineValue: 0,
    thresholdValue: 0,
    percentChange: 0,
    direction: 'above',
    affectedEntityType: 'invoice',
    affectedCount: 2,
    affectedEntityIds: ['inv-1', 'inv-2'],
    eligibleForAutomation: true,
    ...over,
  } as DetectionResult;
}

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ data: { id: 'q1' }, error: null });
});

describe('chase_overdue_invoices from the advisor', () => {
  it.each(['cash_ar_overdue', 'cash_ar_aging', 'cash_booking_unpaid', 'cash_revenue_at_risk'])(
    '%s: queues nothing and says why',
    async detectorId => {
      const result = await enqueueInsightActions({
        userId: 'u1',
        processId: 'chase_overdue_invoices',
        detection: detection({ detectorId, actionEntityType: 'invoice' }),
        detectorId,
      });

      expect(result.queued).toBe(0);
      expect(result.duplicates).toBe(0);
      expect(result.skipped).toContain('not queued by the advisor');
      expect(enqueue).not.toHaveBeenCalled();
    }
  );

  it('a mis-wired detection still reports the wiring fault first', async () => {
    const result = await enqueueInsightActions({
      userId: 'u1',
      processId: 'chase_overdue_invoices',
      detection: detection({ affectedEntityType: 'contact' }),
      detectorId: 'cash_revenue_at_risk',
    });

    expect(result.skipped).toContain('needs invoice');
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('the other send processes are unchanged', () => {
  it('a follow-up nudge still queues', async () => {
    const result = await enqueueInsightActions({
      userId: 'u1',
      processId: 'send_followup_nudge',
      detection: detection({ detectorId: 'crm_cold_leads', affectedEntityType: 'contact', affectedEntityIds: ['c1'] }),
      detectorId: 'crm_cold_leads',
    });

    expect(result.skipped).toBeNull();
    expect(result.queued).toBe(1);
  });

  it('a booking reminder still queues', async () => {
    const result = await enqueueInsightActions({
      userId: 'u1',
      processId: 'send_reminder_sequence',
      detection: detection({ detectorId: 'ops_no_show_rate', affectedEntityType: 'booking', affectedEntityIds: ['b1'] }),
      detectorId: 'ops_no_show_rate',
    });

    expect(result.skipped).toBeNull();
    expect(result.queued).toBe(1);
  });
});

describe('the dispatch of rows already queued stays (W-Q11 part 2)', () => {
  it('InsightActionDispatchService still handles chase_invoice', () => {
    const dispatch = readFileSync(
      join(process.cwd(), 'lib', 'services', 'InsightActionDispatchService.ts'),
      'utf8'
    );
    expect(dispatch).toContain("'chase_invoice'");
    expect(dispatch).toMatch(/sendInvoiceChase/);
  });

  it('the enqueuer refuses by name and keeps the effect entry', () => {
    const enqueuer = readFileSync(
      join(process.cwd(), 'lib', 'business-os', 'insight', 'automation', 'InsightActionEnqueuer.ts'),
      'utf8'
    );
    expect(enqueuer).toContain("chase_overdue_invoices: { kind: 'chase_invoice', entityTypes: ['invoice'] }");
    expect(enqueuer).toContain("const ADVISOR_MAY_NOT_QUEUE: ReadonlySet<string> = new Set(['chase_overdue_invoices']);");
  });
});

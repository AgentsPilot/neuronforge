/**
 * X-1 slice X1-0: memory calls now carry the run's execution id. The 5-second
 * reconciliation compares `token_usage` rows for a run with
 * `agent_executions.logs.tokensUsed`, which counts the run's steps only. Memory
 * rows (`feature = 'memory_system'`) are reported in the breakdown and kept out
 * of the compared total, so the comparison is the one made before memory calls
 * were tagged with the run.
 *
 * Every seam is mocked; nothing leaves the process.
 */

const EXECUTION = '00000000-0000-4000-8000-0000000000e1';
const AGENT = '00000000-0000-4000-8000-0000000000b1';
const OWNER = '00000000-0000-4000-8000-0000000000a1';

const auditLog = jest.fn(async () => undefined);

jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: auditLog }) },
}));
jest.mock('../AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: auditLog }) },
}));

import { TokenReconciliationService } from '../TokenReconciliationService';

interface Row {
  input_tokens: number;
  output_tokens: number;
  activity_type: string | null;
  component: string | null;
  feature: string | null;
}

/** A client that answers the two reads the reconciliation makes. */
function fakeClient(rows: Row[], stepTokens: number, batchExecutionIds: string[] = []) {
  const selects: Record<string, string[]> = {};
  const client: any = {
    from: jest.fn((table: string) => ({
      select: (columns: string) => {
        (selects[table] = selects[table] || []).push(columns);
        if (table === 'token_usage') {
          return { eq: async () => ({ data: rows, error: null }) };
        }
        // agent_executions: the single read, or the batch list.
        return {
          eq: () => ({
            maybeSingle: async () => ({
              data: { agent_id: AGENT, user_id: OWNER, logs: { tokensUsed: { total: stepTokens } } },
              error: null,
            }),
          }),
          gte: () => ({
            lte: () => ({
              limit: async () => ({
                data: batchExecutionIds.map((id) => ({ execution_id: id })),
                error: null,
              }),
            }),
          }),
        };
      },
    })),
  };
  return { client, selects };
}

const STEP_ROWS: Row[] = [
  { input_tokens: 600, output_tokens: 200, activity_type: 'llm_call', component: 'step_executor_direct', feature: 'ai_processing' },
  { input_tokens: 150, output_tokens: 50, activity_type: 'plugin_call', component: 'step_executor', feature: 'pilot' },
];
const STEP_TOTAL = 1000;

const MEMORY_ROWS: Row[] = [
  { input_tokens: 400, output_tokens: 100, activity_type: 'memory_summarization', component: 'MemorySummarizer', feature: 'memory_system' },
  { input_tokens: 30, output_tokens: 0, activity_type: 'async_embedding', component: 'MemorySummarizer', feature: 'memory_system' },
  { input_tokens: 20, output_tokens: 0, activity_type: 'semantic_memory_search', component: 'MemoryInjector', feature: 'memory_system' },
  { input_tokens: 300, output_tokens: 80, activity_type: 'user_memory_extraction', component: 'UserMemoryService', feature: 'memory_system' },
];
const MEMORY_TOTAL = 930;

beforeEach(() => {
  auditLog.mockClear();
});

describe('reconciliation with memory rows on the run', () => {
  it('selects the feature column', async () => {
    const { client, selects } = fakeClient(STEP_ROWS, STEP_TOTAL);
    await new TokenReconciliationService(client).reconcileExecution(EXECUTION);
    expect(selects.token_usage[0]).toContain('feature');
  });

  it('reconciles step rows against the step total and reports memory in the breakdown', async () => {
    const { client } = fakeClient([...STEP_ROWS, ...MEMORY_ROWS], STEP_TOTAL);

    const result = await new TokenReconciliationService(client).reconcileExecution(EXECUTION);

    expect(result.isReconciled).toBe(true);
    expect(result.tokenUsageTableTotal).toBe(STEP_TOTAL);
    expect(result.discrepancy).toBe(0);
    expect(result.tokenUsageBreakdown.memoryTokens).toBe(MEMORY_TOTAL);
    expect(result.tokenUsageBreakdown.llmTokens).toBe(800);
    expect(result.tokenUsageBreakdown.pluginTokens).toBe(200);
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('still flags a step-row excess once, at critical', async () => {
    const extraStep: Row = {
      input_tokens: 500, output_tokens: 0, activity_type: 'llm_call', component: 'step_executor_direct', feature: 'ai_processing',
    };
    const { client } = fakeClient([...STEP_ROWS, extraStep, ...MEMORY_ROWS], STEP_TOTAL);

    const result = await new TokenReconciliationService(client).reconcileExecution(EXECUTION);

    expect(result.isReconciled).toBe(false);
    expect(result.discrepancy).toBe(500);
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'TOKEN_DISCREPANCY_DETECTED',
        entityType: 'execution',
        entityId: EXECUTION,
        userId: OWNER,
        severity: 'critical',
      })
    );
  });
});

describe('C-7: a run with no memory rows', () => {
  it('gives the same result as before the change', async () => {
    const { client } = fakeClient(STEP_ROWS, STEP_TOTAL);

    const result = await new TokenReconciliationService(client).reconcileExecution(EXECUTION);

    // The pre-change arithmetic: every row summed, intent-classifier, plugin
    // and LLM buckets as before, memory zero.
    expect(result).toMatchObject({
      executionId: EXECUTION,
      agentId: AGENT,
      userId: OWNER,
      tokenUsageTableTotal: STEP_TOTAL,
      agentExecutionsLogTotal: STEP_TOTAL,
      tokenUsageBreakdown: { llmTokens: 800, memoryTokens: 0, classificationTokens: 0, pluginTokens: 200 },
      isReconciled: true,
      discrepancy: 0,
      discrepancyPercentage: 0,
    });
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('still flags an excess exactly as before', async () => {
    const classifier: Row = {
      input_tokens: 300, output_tokens: 0, activity_type: 'llm_call', component: 'intent_classifier', feature: 'orchestration',
    };
    const { client } = fakeClient([...STEP_ROWS, classifier], STEP_TOTAL);

    const result = await new TokenReconciliationService(client).reconcileExecution(EXECUTION);

    expect(result.tokenUsageTableTotal).toBe(1300);
    expect(result.tokenUsageBreakdown.classificationTokens).toBe(300);
    expect(result.isReconciled).toBe(false);
    expect(auditLog).toHaveBeenCalledTimes(1);
  });
});

describe('C-7: the batch path goes through the same method', () => {
  it('reconciles each listed run with memory rows left out of the compared total', async () => {
    const { client } = fakeClient([...STEP_ROWS, ...MEMORY_ROWS], STEP_TOTAL, [EXECUTION, EXECUTION]);
    const service = new TokenReconciliationService(client);
    const spy = jest.spyOn(service, 'reconcileExecution');

    const batch = await service.reconcileBatch(new Date(0), new Date());

    expect(spy).toHaveBeenCalledTimes(2);
    expect(batch.totalExecutions).toBe(2);
    expect(batch.reconciled).toBe(2);
    expect(batch.discrepancies).toBe(0);
    expect(batch.results[0].tokenUsageBreakdown.memoryTokens).toBe(MEMORY_TOTAL);
    expect(auditLog).not.toHaveBeenCalled();
  });
});

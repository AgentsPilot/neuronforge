/**
 * An in-memory stand-in for `claim_client_send` (migration 20261145), for the
 * gate tests. It follows the function's body rule for rule, so a test that
 * passes here asserts the same decisions the database would take:
 *
 *   owner, refuse  always recorded as asked
 *   pass, hold     refused `duplicate_within:<job>` when a pass or owner row
 *                  with no send_failed_at exists inside the interval (null
 *                  interval = once per entity), or a live hold exists
 *
 * Not a test file (no `.test.`), so Jest does not run it on its own.
 */

import type { ClaimClientSendInput, ClaimClientSendResult } from '@/lib/repositories/types';

export interface FakeRow {
  id: string;
  userId: string;
  jobId: string;
  entityId: string;
  sender: string;
  decision: 'pass' | 'hold' | 'refuse' | 'owner';
  reasons: string[];
  inputs: Record<string, unknown>;
  holdStatus: string | null;
  sendFailedAt: number | null;
  createdAt: number;
}

function intervalMs(text: string | null): number | null {
  if (text === null) return null;
  const match = /^(\d+)\s+(hours|seconds)$/.exec(text);
  if (!match) throw new Error(`fake store cannot read interval ${text}`);
  return Number(match[1]) * (match[2] === 'hours' ? 3_600_000 : 1000);
}

export function createDecisionStoreFake() {
  const rows: FakeRow[] = [];
  let clock = Date.parse('2026-12-07T10:00:00Z');
  let seq = 0;

  async function claim(input: ClaimClientSendInput): Promise<{ data: ClaimClientSendResult | null; error: Error | null }> {
    let decision = input.decision;
    let reasons = input.reasons;
    let conflict: FakeRow | undefined;

    if (decision === 'pass' || decision === 'hold') {
      const span = intervalMs(input.minInterval);
      conflict = rows
        .filter(r => r.userId === input.userId && r.jobId === input.jobId && r.entityId === input.entityId)
        .filter(
          r =>
            ((r.decision === 'pass' || r.decision === 'owner') &&
              r.sendFailedAt === null &&
              (span === null || r.createdAt > clock - span)) ||
            r.holdStatus === 'held'
        )
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      if (conflict) {
        decision = 'refuse';
        reasons = [`duplicate_within:${input.jobId}`];
      }
    }

    seq += 1;
    const row: FakeRow = {
      id: `d-${seq}`,
      userId: input.userId,
      jobId: input.jobId,
      entityId: input.entityId,
      sender: input.sender,
      decision,
      reasons,
      inputs: input.inputs,
      holdStatus: decision === 'hold' ? 'held' : null,
      sendFailedAt: null,
      createdAt: clock,
    };
    rows.push(row);
    return {
      data: {
        decisionId: row.id,
        decision,
        claimed: !conflict,
        conflictId: conflict?.id ?? null,
        conflictSender: conflict?.sender ?? null,
      },
      error: null,
    };
  }

  return {
    rows,
    claim,
    markSendFailed: async (id: string, userId: string) => {
      const row = rows.find(r => r.id === id && r.userId === userId && (r.decision === 'pass' || r.decision === 'owner'));
      if (row && row.sendFailedAt === null) row.sendFailedAt = clock;
      return { data: Boolean(row), error: null };
    },
    supersedeLiveHolds: async () => ({ data: 0, error: null }),
    advanceHours: (hours: number) => {
      clock += hours * 3_600_000;
    },
  };
}

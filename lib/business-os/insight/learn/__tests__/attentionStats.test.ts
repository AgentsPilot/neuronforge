/**
 * `learnAttention` per recommendation type (Learning Loop Phase A, slice 6,
 * A1-R1, A1-R2, A1-R4; SA rulings OQ-4, W-Q10).
 *
 * On a mixed fixture (legacy advisor rows, Needs-you reactions, a Needs-you
 * exposure, a held-send reaction) it returns, per type: the counts per
 * reaction, the exposures, the most recent reactions in order, and both
 * current runs (consecutive dismissed / expired / ignored; consecutive clean
 * approved). Legacy rows are mapped at read time and never counted twice.
 */

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { learnAttention, RECENT_REACTIONS } from '../attention';
import type { OwnerReactionRow } from '@/lib/repositories/types';

const NOW = new Date('2026-12-08T12:00:00.000Z');

let tick = 0;
/** Newest first, as the repository returns them: each call is one second OLDER than the last. */
function row(over: Partial<OwnerReactionRow>): OwnerReactionRow {
  tick += 1;
  return {
    detector_id: null,
    action: null,
    created_at: new Date(NOW.getTime() - tick * 1000).toISOString(),
    reaction: null,
    sub_reason: null,
    recommendation_type: null,
    gap_id: null,
    surface: null,
    ...over,
  };
}

const QUOTE = 'quote_first_send:send_quote';
const HELD = 'invoice_chase:agent:chase_overdue_invoices';

function mixedFixture(): OwnerReactionRow[] {
  tick = 0;
  return [
    /* Needs-you, newest first: two Not nows, then an approval, then an edit. */
    row({ reaction: 'dismissed', sub_reason: 'not_now', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
    row({ reaction: 'dismissed', sub_reason: 'not_now', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
    row({ action: 'viewed', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
    row({ reaction: 'approved', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
    row({ reaction: 'edited', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),

    /* A held send (slice 7 writes these): approved twice, the newest first. */
    row({ reaction: 'approved', recommendation_type: HELD, gap_id: 'held_for_approval', surface: 'needs_you' }),
    row({ reaction: 'approved', recommendation_type: HELD, gap_id: 'held_for_approval', surface: 'needs_you' }),
    row({ reaction: 'expired', recommendation_type: HELD, gap_id: 'held_for_approval', surface: 'system' }),

    /* Legacy advisor rows: mapped at read time (OQ-4), never backfilled. */
    row({ detector_id: 'cash_ar_overdue', action: 'snoozed' }),
    row({ detector_id: 'cash_ar_overdue', action: 'acted' }),
    row({ detector_id: 'cash_ar_overdue', action: 'automated' }),
    row({ detector_id: 'cash_ar_overdue', action: 'viewed' }),
  ];
}

async function attentionOf(rows: OwnerReactionRow[]) {
  return learnAttention({} as never, 'u1', NOW, {
    reactions: { listSince: async () => ({ data: rows, error: null }) },
    measurements: { verdictCountsSince: async () => new Map() },
  });
}

describe('learnAttention: per-type stats (A1-R4)', () => {
  it('counts per reaction and exposures, for each type', async () => {
    const part = await attentionOf(mixedFixture());
    const byType = new Map((part.byType ?? []).map(t => [t.recommendationType, t]));

    expect(byType.get(QUOTE)?.counts).toEqual({ approved: 1, edited: 1, dismissed: 2, ignored: 0, expired: 0 });
    expect(byType.get(QUOTE)?.exposures).toBe(1);
    expect(byType.get(QUOTE)?.surface).toBe('needs_you');

    expect(byType.get(HELD)?.counts).toEqual({ approved: 2, edited: 0, dismissed: 0, ignored: 0, expired: 1 });

    /* The legacy mapping (A1-R1): acted and automated approve; a snooze dismisses. */
    expect(byType.get('cash_ar_overdue')?.counts).toEqual({ approved: 2, edited: 0, dismissed: 1, ignored: 0, expired: 0 });
    expect(byType.get('cash_ar_overdue')?.exposures).toBe(1);
    expect(byType.get('cash_ar_overdue')?.surface).toBe('advisor');
  });

  it('keeps the recent reactions in order, newest first, with the sub-reason', async () => {
    const part = await attentionOf(mixedFixture());
    const quote = (part.byType ?? []).find(t => t.recommendationType === QUOTE)!;

    expect(quote.recent.map(e => [e.reaction, e.subReason])).toEqual([
      ['dismissed', 'not_now'],
      ['dismissed', 'not_now'],
      ['approved', null],
      ['edited', null],
    ]);
    const advisor = (part.byType ?? []).find(t => t.recommendationType === 'cash_ar_overdue')!;
    expect(advisor.recent[0]).toEqual(expect.objectContaining({ reaction: 'dismissed', subReason: 'snoozed' }));
  });

  it('both current runs, counted from the newest reaction', async () => {
    const part = await attentionOf(mixedFixture());
    const byType = new Map((part.byType ?? []).map(t => [t.recommendationType, t]));

    /* Two Not nows in a row, then an approval breaks the run. Exposures do not break it. */
    expect(byType.get(QUOTE)?.negativeRun).toBe(2);
    expect(byType.get(QUOTE)?.cleanApprovedRun).toBe(0);

    /* Two clean approvals in a row, then an expiry. */
    expect(byType.get(HELD)?.cleanApprovedRun).toBe(2);
    expect(byType.get(HELD)?.negativeRun).toBe(0);
  });

  it('an edit breaks the clean-approval run', async () => {
    tick = 0;
    const rows = [
      row({ reaction: 'approved', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
      row({ reaction: 'edited', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
      row({ reaction: 'approved', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' }),
    ];
    const part = await attentionOf(rows);

    expect(part.byType?.[0].cleanApprovedRun).toBe(1);
  });

  it('carries at most RECENT_REACTIONS, the newest ones', async () => {
    tick = 0;
    const rows = Array.from({ length: RECENT_REACTIONS + 5 }, () =>
      row({ reaction: 'ignored', recommendation_type: QUOTE, gap_id: 'quote_unsent', surface: 'needs_you' })
    );
    const part = await attentionOf(rows);

    expect(part.byType?.[0].recent).toHaveLength(RECENT_REACTIONS);
    expect(part.byType?.[0].counts.ignored).toBe(RECENT_REACTIONS + 5);
    expect(part.byType?.[0].negativeRun).toBe(RECENT_REACTIONS + 5);
  });

  it('a row with no type is skipped, never guessed', async () => {
    tick = 0;
    const part = await attentionOf([row({ reaction: 'approved', gap_id: 'quote_unsent' })]);
    expect(part.byType).toEqual([]);
  });

  it('Needs-you rows never reach the advisor tally; everShown still counts advisor rows only', async () => {
    const part = await attentionOf(mixedFixture());

    expect((part.byDetector ?? []).map(d => d.detectorId)).toEqual(['cash_ar_overdue']);
    expect(part.everShown).toBe(4);
  });

  it('an advisor row in the D-1 vocabulary is counted once, in fromReactions, not through its action', async () => {
    tick = 0;
    const part = await attentionOf([
      row({ detector_id: 'sales_stalled', reaction: 'dismissed', action: 'dismissed', surface: 'advisor' }),
      row({ detector_id: 'sales_stalled', action: 'dismissed' }),
    ]);
    const detector = part.byDetector?.find(d => d.detectorId === 'sales_stalled');

    expect(detector?.dismissed).toBe(1);
    expect(detector?.fromReactions).toEqual({ approved: 0, edited: 0, dismissed: 1, ignored: 0, expired: 0 });
  });

  it('an unreadable history carries no per-type stats either', async () => {
    const part = await learnAttention({} as never, 'u1', NOW, {
      reactions: { listSince: async () => ({ data: null, error: new Error('down') }) },
      measurements: { verdictCountsSince: async () => new Map() },
    });

    expect(part.read.state).toBe('unreadable');
    expect(part.byType).toBeNull();
  });
});

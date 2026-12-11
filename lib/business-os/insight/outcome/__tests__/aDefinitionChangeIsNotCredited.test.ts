/**
 * The outcome loop does not credit the owner with a fall that was the
 * definition changing underneath the card (SA RR-2, Advisor Freshness F-2a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * F-2a narrows five detectors: people the owner has handled stop being counted.
 * A card acted on (or dismissed) before that, whose stored figure was counted
 * under the old definition, would be compared with a re-run under the new one
 * and show a fall nobody earned. It would then be stored as a verdict and
 * learned from.
 *
 * What decides it is the version the stored figure was counted under
 * (`process_parameters.definition_version`), NOT when the owner acted: an
 * acted card's figure is frozen at its last detection. Both fallbacks are
 * refused, the gap reading included, for acted and dismissed cards alike.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/lib/business-os/gaps/coverage', () => ({
  ...jest.requireActual('@/lib/business-os/gaps/coverage'),
  agentCoverage: jest.fn(async () => new Map<string, number>()),
}));
jest.mock('@/lib/business-os/gaps/findGaps', () => ({
  ...jest.requireActual('@/lib/business-os/gaps/findGaps'),
  findGaps: jest.fn(async () => []),
}));
jest.mock('../detectorRerun', () => ({
  rerunForReading: jest.fn(),
}));

import { measureDueInsights } from '../MeasurementService';
import { rerunForReading } from '../detectorRerun';
import { findGaps } from '@/lib/business-os/gaps/findGaps';
import { GAP_AT_ACTION_KEY } from '../gapAtAction';
import { DEFINITION_VERSION_KEY, DETECTOR_DEFINITION_VERSIONS } from '@/lib/business-os/insight/detectors/definitionVersions';

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const USER = '08456106-aa50-4810-b12c-7ca84102da31';

type Row = Record<string, unknown>;
let inserted: Row[];

function chainOf(rows: Row[]) {
  const chain: Record<string, unknown> = {
    then: (resolve: (v: { data: unknown; error: null }) => unknown) => resolve({ data: rows, error: null }),
  };
  for (const m of ['select', 'eq', 'in', 'or', 'not', 'gte', 'lte', 'order', 'limit']) chain[m] = () => chain;
  return chain;
}

function db(insights: Row[]) {
  return {
    from(table: string) {
      if (table === 'insights') return chainOf(insights);
      if (table === 'insight_measurements') {
        const chain = chainOf([]);
        (chain as Record<string, unknown>).insert = (row: Row) => {
          inserted.push(row);
          return Promise.resolve({ error: null });
        };
        return chain;
      }
      /* No metric series: the sweep goes to its fallbacks, which is the path under test. */
      return chainOf([]);
    },
  };
}

function card(over: Row = {}): Row {
  return {
    id: 'ins-1',
    user_id: USER,
    detector_id: 'conv_no_next_step',
    metric_key: 'conversion.pipeline_velocity',
    direction: 'above',
    acted_at: ago(40),
    dismissed_at: null,
    current_value: 12,
    affected_count: 12,
    process_parameters: {},
    ...over,
  };
}

beforeEach(() => {
  inserted = [];
  (rerunForReading as jest.Mock).mockReset();
  (rerunForReading as jest.Mock).mockResolvedValue({ field: 'affectedCount', value: 4, resolved: false });
  (findGaps as jest.Mock).mockClear();
});

describe('a stored figure counted under the old definition', () => {
  it('is unmeasurable, and the detector is not even re-run', async () => {
    await measureDueInsights(db([card()]) as never, { horizons: [30] });

    expect(rerunForReading).not.toHaveBeenCalled();
    expect(inserted[0]).toMatchObject({ verdict: 'unmeasurable', value_before: null, value_after: null });
  });

  it('is refused for a dismissed card too', async () => {
    await measureDueInsights(db([card({ acted_at: null, dismissed_at: ago(40) })]) as never, { horizons: [30] });

    expect(rerunForReading).not.toHaveBeenCalled();
    expect(inserted[0]).toMatchObject({ verdict: 'unmeasurable', outcome_of: 'dismissed' });
  });

  it('refuses the gap fallback as well, even with a reading taken at action', async () => {
    /*
     * `conv_followup_overdue` is paired with `enquiry_unanswered`, whose own
     * definition changed in the same slice (OD-9, OD-10), so the gap size
     * stamped at action and today's gap size are two populations.
     */
    await measureDueInsights(
      db([
        card({
          detector_id: 'conv_followup_overdue',
          metric_key: 'conversion.overdue_tasks',
          process_parameters: { [GAP_AT_ACTION_KEY]: { gapId: 'enquiry_unanswered', size: 5, at: ago(40) } },
        }),
      ]) as never,
      { horizons: [30] }
    );

    expect(findGaps).not.toHaveBeenCalled();
    expect(rerunForReading).not.toHaveBeenCalled();
    expect(inserted[0]).toMatchObject({ verdict: 'unmeasurable' });
  });

  it('is decided by the version on the row, not by when the owner acted', async () => {
    /* Acted on yesterday, so after any deploy, but counted under version 1. */
    await measureDueInsights(db([card({ acted_at: ago(31) })]) as never, { horizons: [30] });
    expect(inserted[0]).toMatchObject({ verdict: 'unmeasurable' });
  });
});

describe('a stored figure counted under the current definition', () => {
  it('is measured by re-running the detector, as before', async () => {
    await measureDueInsights(
      db([card({ process_parameters: { [DEFINITION_VERSION_KEY]: DETECTOR_DEFINITION_VERSIONS.conv_no_next_step } })]) as never,
      { horizons: [30] }
    );

    expect(rerunForReading).toHaveBeenCalledTimes(1);
    expect(inserted[0]).toMatchObject({ verdict: 'improved', value_before: 12, value_after: 4 });
  });

  it('a detector whose definition never changed is measured with no stamp at all', async () => {
    await measureDueInsights(
      db([card({ detector_id: 'cash_income_drop', metric_key: 'cashflow.income' })]) as never,
      { horizons: [30] }
    );

    expect(rerunForReading).toHaveBeenCalledTimes(1);
    expect(inserted[0]).toMatchObject({ verdict: 'improved' });
  });
});

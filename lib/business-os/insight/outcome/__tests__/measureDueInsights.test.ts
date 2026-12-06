/**
 * The sweep: what it measures, what it refuses, and what it must not confuse.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Three things here would be silent bugs if they went the other way:
 *
 *   - a metric with no series must store `unmeasurable`, not skip the row.
 *     Skipping means retrying forever; treating it as zero means "no data"
 *     becomes "no improvement" and the ranking learns to suppress detectors
 *     that fire on quiet accounts.
 *   - an insight both dismissed AND acted on is an ACTED one. Counting it as
 *     dismissed puts the same card in the control group and the treatment
 *     group at once.
 *   - both readings must come from ONE series. A daily "before" against a
 *     monthly "after" is the population error the module keeps hitting.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { measureDueInsights } from '../MeasurementService';
import { agentCoverage } from '@/lib/business-os/gaps/coverage';
import { findGaps } from '@/lib/business-os/gaps/findGaps';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * `agentCoverage` IS MOCKED BECAUSE IT DOES NOT TAKE THE INJECTED CLIENT.
 *
 * The sweep is handed a Supabase double, but `agentCoverage` imports
 * `supabaseServer` at module scope and reads it directly. So the double never
 * saw those reads and eleven of them went to the real network: the gate's G8
 * check counted 11 refused connections to `test.supabase.co:443` from this one
 * suite while all thirteen tests passed.
 *
 * Passing WAS the problem. `coverageFor` catches a failed coverage read and
 * falls back to "nothing is covered", so a live call that could never succeed
 * looked exactly like an owner with no agents. That is the thing CLAUDE.md
 * names outright: "if a test only passes because the call fails, it is testing
 * error handling by accident". The attribution branch was never exercised.
 *
 * `jest.requireActual` keeps `NO_COVERAGE` and the real types; only the read is
 * replaced. The default is an empty map, which is what every existing test here
 * assumed, so their expectations are unchanged.
 * ─────────────────────────────────────────────────────────────────────────────
 */
jest.mock('@/lib/business-os/gaps/coverage', () => ({
  ...jest.requireActual('@/lib/business-os/gaps/coverage'),
  agentCoverage: jest.fn(async () => new Map<string, number>()),
}));

/*
 * `findGaps` is the SECOND seam that ignores the injected client, for the same
 * reason and with the same consequence: it reads `supabaseServer` at module
 * scope. The sweep reaches it whenever a finding is attributable to the owner
 * and its metric has no series, which is the common case, so leaving it live
 * put this suite back on the network the moment a test exercised that path.
 *
 * Mocked to serve nothing by default. That is also what makes the pair of
 * attribution tests below meaningful: whether this was CALLED is the
 * observable difference between "refused before reading" and "went on to
 * read".
 */
jest.mock('@/lib/business-os/gaps/findGaps', () => ({
  ...jest.requireActual('@/lib/business-os/gaps/findGaps'),
  findGaps: jest.fn(async () => []),
}));

const DAY = 86_400_000;
/*
 * One clock for the whole file. Reading `Date.now()` per call let two series
 * built "at offset 0" land a millisecond apart whenever the clock ticked
 * between them, which silently decided which one counted as newest.
 */
const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const USER = '08456106-aa50-4810-b12c-7ca84102da31';

interface Row {
  [k: string]: unknown;
}

/** Every insert the sweep attempted. */
let inserted: Row[];
/** Every (metric_key, period_type) pair the sweep read. */
let seriesRead: string[];

/**
 * A Supabase double that honours the filters the sweep depends on.
 *
 * `period_start` range filtering is real, because the whole point of the two
 * readings is that they cover different windows — a mock returning every row
 * for both would make the before and after identical and prove nothing.
 */
function mockSupabase(opts: {
  insights: Row[];
  metrics?: Row[];
  measured?: Row[];
  insertError?: { code: string };
}) {
  return {
    from(table: string) {
      if (table === 'insights') {
        return chainOf(opts.insights);
      }

      if (table === 'insight_measurements') {
        const chain = chainOf(opts.measured ?? []);
        (chain as Record<string, unknown>).insert = (row: Row) => {
          inserted.push(row);
          return Promise.resolve({ error: opts.insertError ?? null });
        };
        return chain;
      }

      if (table === 'derived_metrics') {
        return metricsChain(opts.metrics ?? []);
      }

      return chainOf([]);
    },
  };
}

function chainOf(rows: Row[]) {
  const chain: Record<string, unknown> = {
    then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
      resolve({ data: rows, error: null }),
  };
  for (const m of ['select', 'eq', 'in', 'or', 'not', 'gte', 'lte', 'order', 'limit']) {
    chain[m] = () => chain;
  }
  return chain;
}

/** Honours metric_key, period_type and the period_start window. */
function metricsChain(rows: Row[]) {
  const f: Record<string, string> = {};
  let from: string | null = null;
  let to: string | null = null;
  let limit: number | null = null;

  const chain: Record<string, unknown> = {
    then: (resolve: (v: { data: unknown; error: null }) => unknown) => {
      let out = rows.filter(r =>
        Object.entries(f).every(([k, v]) => k === 'user_id' || r[k] === v)
      );
      if (from) out = out.filter(r => String(r.period_start) >= from!);
      if (to) out = out.filter(r => String(r.period_start) <= to!);
      if (f.metric_key && f.period_type) seriesRead.push(`${f.metric_key}:${f.period_type}`);
      if (limit !== null) {
        out = [...out].sort((a, b) =>
          String(b.period_start).localeCompare(String(a.period_start))
        );
        out = out.slice(0, limit);
      }
      return resolve({ data: out, error: null });
    },
  };
  chain.select = () => chain;
  chain.eq = (col: string, val: string) => {
    f[col] = val;
    return chain;
  };
  chain.gte = (_c: string, v: string) => {
    from = v;
    return chain;
  };
  chain.lte = (_c: string, v: string) => {
    to = v;
    return chain;
  };
  chain.order = () => chain;
  chain.limit = (n: number) => {
    limit = n;
    return chain;
  };
  return chain;
}

/** Daily readings of `key` at `value`, spanning the window around `endDaysAgo`. */
function series(key: string, endDaysAgo: number, value: number, periodType = 'daily'): Row[] {
  return Array.from({ length: 5 }, (_, i) => ({
    metric_key: key,
    period_type: periodType,
    period_start: ago(endDaysAgo + i),
    value,
  }));
}

function insight(over: Partial<Row> = {}): Row {
  return {
    id: 'ins-1',
    user_id: USER,
    detector_id: 'ret_no_show_spike',
    metric_key: 'retention.no_show_rate',
    direction: 'above',
    acted_at: ago(40),
    dismissed_at: null,
    ...over,
  };
}

beforeEach(() => {
  inserted = [];
  seriesRead = [];
  /*
   * Call counts are CLEARED, not just re-stubbed. Asserting a call count
   * without this reads the whole file's history: the first version of the test
   * below expected one coverage read and saw seven.
   */
  (agentCoverage as jest.Mock).mockClear();
  (findGaps as jest.Mock).mockClear();
  /* Nothing covered, and no gaps served, unless a test says otherwise. */
  (agentCoverage as jest.Mock).mockResolvedValue(new Map<string, number>());
  (findGaps as jest.Mock).mockResolvedValue([]);
});

describe('measuring a card that was acted on', () => {
  it('records an improvement when the metric moved off the breached side', async () => {
    const db = mockSupabase({
      insights: [insight()],
      metrics: [
        // Around the action, 40 days ago: 20%.
        ...series('retention.no_show_rate', 40, 20),
        // Now: 10%.
        ...series('retention.no_show_rate', 0, 10),
      ],
    });

    const summary = await measureDueInsights(db as never, { horizons: [30] });

    expect(summary.horizons[0]).toMatchObject({ due: 1, written: 1, improved: 1 });
    expect(inserted[0]).toMatchObject({
      verdict: 'improved',
      outcome_of: 'acted',
      horizon_days: 30,
      direction: 'above',
      value_before: 20,
      value_after: 10,
      change_percent: -50,
    });
  });

  it('reads both ends from the SAME series', async () => {
    /*
     * A daily "before" against a monthly "after" compares two populations.
     * The period type is resolved once and reused, so every read is identical
     * in shape.
     */
    await measureDueInsights(
      mockSupabase({
        insights: [insight()],
        metrics: [
          ...series('retention.no_show_rate', 40, 20),
          ...series('retention.no_show_rate', 0, 10),
          // A second series under the same key, which must not be mixed in.
          ...series('retention.no_show_rate', 0, 999, 'monthly'),
        ],
      }) as never,
      { horizons: [30] }
    );

    const distinct = [...new Set(seriesRead)];
    expect(distinct).toEqual(['retention.no_show_rate:daily']);
  });

  it('prefers the daily series when a monthly one starts on the same day, whatever the row order', async () => {
    /*
     * On the 1st of a month the monthly row and the daily row share their
     * `period_start`. Postgres returns tied rows in no promised order, so the
     * pick must not depend on it — the monthly rows come first here on purpose.
     */
    await measureDueInsights(
      mockSupabase({
        insights: [insight()],
        metrics: [
          ...series('retention.no_show_rate', 0, 999, 'monthly'),
          ...series('retention.no_show_rate', 0, 999, 'weekly'),
          ...series('retention.no_show_rate', 40, 20),
          ...series('retention.no_show_rate', 0, 10),
        ],
      }) as never,
      { horizons: [30] }
    );

    expect([...new Set(seriesRead)]).toEqual(['retention.no_show_rate:daily']);
    expect(inserted[0]).toMatchObject({ value_before: 20, value_after: 10 });
  });

  it('still takes a coarser series when it is genuinely the newest', async () => {
    // Daily stopped a week ago; the tie-break must not override recency.
    await measureDueInsights(
      mockSupabase({
        insights: [insight()],
        metrics: [
          ...series('retention.no_show_rate', 7, 10),
          ...series('retention.no_show_rate', 0, 10, 'monthly'),
        ],
      }) as never,
      { horizons: [30] }
    );

    expect([...new Set(seriesRead)]).toEqual(['retention.no_show_rate:monthly']);
  });
});

describe('what it refuses to guess', () => {
  it('stores unmeasurable rather than skipping a metric with no series', async () => {
    /*
     * Most detectors compute straight from module tables, so this is the
     * common answer at first. Storing it stops the job retrying forever and
     * keeps "no data" from later reading as "no improvement".
     */
    const summary = await measureDueInsights(
      mockSupabase({ insights: [insight()], metrics: [] }) as never,
      { horizons: [30] }
    );

    expect(summary.horizons[0]).toMatchObject({ written: 1, unmeasurable: 1 });
    expect(inserted[0]).toMatchObject({
      verdict: 'unmeasurable',
      value_before: null,
      value_after: null,
      change_percent: null,
    });
  });

  it('will not credit her for a queue one of her agents is also working', async () => {
    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE BRANCH THAT WAS NEVER EXERCISED.
     *
     * `cash_ar_overdue` has no `derived_metrics` series, so the sweep would
     * normally fall through to the gap count for `invoice_unpaid`. When a
     * chaser is working that same queue, a fall between the two readings has
     * two possible authors and nothing in the data says which. Crediting the
     * owner teaches this table the wrong lesson, and the table later decides
     * which cards are worth her attention.
     *
     * It must also not reach `findGaps`, which reads `supabaseServer`
     * directly and is not the double passed in here. The refusal happens
     * BEFORE that read, which is why this test can assert it at all.
     * ───────────────────────────────────────────────────────────────────────
     */
    (agentCoverage as jest.Mock).mockResolvedValue(new Map([['invoice_unpaid', 7]]));

    const summary = await measureDueInsights(
      mockSupabase({
        insights: [
          insight({
            detector_id: 'cash_ar_overdue',
            metric_key: 'cashflow.ar_overdue_usd',
            affected_count: 16,
          }),
        ],
        metrics: [],
      }) as never,
      { horizons: [30] }
    );

    expect(summary.horizons[0]).toMatchObject({ written: 1, unmeasurable: 1 });
    expect(inserted[0]).toMatchObject({ verdict: 'unmeasurable', value_before: null });
    /* Refused BEFORE the read, which is the whole point: the gap is never asked for. */
    expect(findGaps).not.toHaveBeenCalled();
  });

  it('still reads the gap when no agent is working that queue', async () => {
    /*
     * The other half, so the refusal above cannot be satisfied by a loop that
     * refuses everything. Coverage naming a DIFFERENT gap leaves this one
     * attributable, and the sweep goes on to read it.
     */
    (agentCoverage as jest.Mock).mockResolvedValue(new Map([['booking_unbilled', 7]]));

    await measureDueInsights(
      mockSupabase({
        insights: [
          insight({
            detector_id: 'cash_ar_overdue',
            metric_key: 'cashflow.ar_overdue_usd',
            affected_count: 16,
          }),
        ],
        metrics: [],
      }) as never,
      { horizons: [30] }
    );

    expect(findGaps).toHaveBeenCalled();
    /* One read per owner for the whole sweep, not one per insight. */
    expect(agentCoverage).toHaveBeenCalledTimes(1);
  });

  it('stores unmeasurable when only one end has readings', async () => {
    const summary = await measureDueInsights(
      mockSupabase({
        insights: [insight()],
        // Readings now, nothing around the action.
        metrics: series('retention.no_show_rate', 0, 10),
      }) as never,
      { horizons: [30] }
    );

    expect(summary.horizons[0].unmeasurable).toBe(1);
  });

  it('skips an insight with no breach direction instead of assuming one', async () => {
    // Guessing `above` would report every utilisation recovery as a decline.
    const summary = await measureDueInsights(
      mockSupabase({ insights: [insight({ direction: null })] }) as never,
      { horizons: [30] }
    );

    expect(summary.horizons[0].due).toBe(0);
    expect(inserted).toHaveLength(0);
  });
});

describe('acted beats dismissed', () => {
  it('treats a card dismissed and then acted on as ACTED', async () => {
    /*
     * Otherwise the same insight lands in the control group and the treatment
     * group at once, and the comparison the control group exists for is
     * meaningless.
     */
    await measureDueInsights(
      mockSupabase({
        insights: [insight({ dismissed_at: ago(50), acted_at: ago(40) })],
        metrics: [
          ...series('retention.no_show_rate', 40, 20),
          ...series('retention.no_show_rate', 0, 10),
        ],
      }) as never,
      { horizons: [30] }
    );

    expect(inserted[0]).toMatchObject({ outcome_of: 'acted', action_at: expect.any(String) });
  });

  it('measures a dismissed card too, as the control group', async () => {
    await measureDueInsights(
      mockSupabase({
        insights: [insight({ acted_at: null, dismissed_at: ago(40) })],
      }) as never,
      { horizons: [30] }
    );

    expect(inserted[0]).toMatchObject({ outcome_of: 'dismissed' });
  });
});

describe('the sweep is idempotent and survives itself', () => {
  it('does not re-measure an insight already measured at that horizon', async () => {
    const summary = await measureDueInsights(
      mockSupabase({
        insights: [insight()],
        measured: [{ insight_id: 'ins-1' }],
      }) as never,
      { horizons: [30] }
    );

    expect(summary.horizons[0]).toMatchObject({ due: 0 });
    expect(inserted).toHaveLength(0);
  });

  it('swallows a unique violation from a concurrent run', async () => {
    // The unique index is the idempotency guarantee; a race is not an error.
    const summary = await measureDueInsights(
      mockSupabase({ insights: [insight()], insertError: { code: '23505' } }) as never,
      { horizons: [30] }
    );

    expect(summary.horizons[0]).toMatchObject({ already: 1, written: 0 });
    expect(summary.failed).toBe(0);
  });

  it('counts a failure and carries on to the next horizon', async () => {
    const exploding = {
      from(table: string) {
        if (table === 'insights') return chainOf([insight()]);
        if (table === 'insight_measurements') {
          const chain = chainOf([]);
          (chain as Record<string, unknown>).insert = () =>
            Promise.resolve({ error: { code: '42P01', message: 'relation does not exist' } });
          return chain;
        }
        return chainOf([]);
      },
    };

    const summary = await measureDueInsights(exploding as never, { horizons: [30, 90] });

    expect(summary.failed).toBe(2);
    expect(summary.horizons).toHaveLength(2);
  });

  it('writes a separate row per horizon, never an overwrite', async () => {
    /*
     * Thirty days and ninety days are different questions: plenty of advice
     * produces a fortnight of effort and no lasting change.
     */
    await measureDueInsights(
      mockSupabase({
        insights: [insight({ acted_at: ago(100) })],
        metrics: [
          ...series('retention.no_show_rate', 100, 20),
          ...series('retention.no_show_rate', 0, 10),
        ],
      }) as never,
      { horizons: [30, 90] }
    );

    expect(inserted.map(r => r.horizon_days)).toEqual([30, 90]);
  });
});

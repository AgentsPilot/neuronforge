/**
 * My Day leaves quiet advisor types out, in memory (learning loop Phase B,
 * slice B-5, SA WR-4).
 *
 *   - `excludeTypes` drops pending rows whose own `detector_id` is quiet, and
 *     the counts follow the filtered list;
 *   - the query is EXACTLY the same with and without it: no clause is added to
 *     this file's direct `insights` read (a flagged deprecated path);
 *   - absent or empty `excludeTypes`: the list is what it always was.
 *
 * A recording fake client; no network.
 */

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import { AutonomousWorkFeed } from '../AutonomousWorkFeed';

type Call = { table: string; method: string; args: unknown[] };

const row = (id: string, detector_id: string, severity = 'medium', extra: Record<string, unknown> = {}) => ({
  id,
  detector_id,
  severity,
  category: 'cash_flow',
  title: id,
  description: '',
  status: 'new',
  priority_score: 50,
  detected_at: '2026-12-08T10:00:00.000Z',
  created_at: '2026-12-08T10:00:00.000Z',
  ...extra,
});

const PENDING = [
  row('i1', 'crm_cold_leads', 'critical'),
  row('i2', 'web_slow_pages', 'critical'),
  row('i3', 'correlated_revenue_leak'),
  row('i4', 'pricing_gap', 'medium', { process_parameters: { handled_by: { agents: ['Chaser'] } } }),
];

function fakeClient(calls: Call[]) {
  return {
    from(table: string) {
      const result = table === 'insights' ? { data: PENDING, error: null } : { data: [], error: null };
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'or', 'gte', 'order', 'in', 'not', 'neq']) {
        chain[method] = (...args: unknown[]) => {
          calls.push({ table, method, args });
          return chain;
        };
      }
      chain.limit = (...args: unknown[]) => {
        calls.push({ table, method: 'limit', args });
        return Promise.resolve(result);
      };
      return chain;
    },
  };
}

/* The `or` clause carries the current time; compare everything else exactly. */
const shape = (calls: Call[]) =>
  calls.filter((c) => c.table === 'insights').map((c) => (c.method === 'or' ? { ...c, args: ['<snooze clause>'] } : c));

describe('My Day leaves quiet types out in memory (WR-4)', () => {
  it('drops the quiet types, keeps the rest, and the counts follow', async () => {
    const calls: Call[] = [];
    const feed = new AutonomousWorkFeed(fakeClient(calls) as never);
    const data = await feed.getMyDayData('user-1', { excludeTypes: new Set(['web_slow_pages', 'correlated_revenue_leak']) });

    expect(data.pendingInsights.map((p) => p.insightId)).toEqual(['i1']);
    expect(data.stats.pendingInsightCount).toBe(1);
    expect(data.stats.criticalInsightCount).toBe(1);
  });

  it('a story is its own type: quieting a member does not hide it', async () => {
    const feed = new AutonomousWorkFeed(fakeClient([]) as never);
    const data = await feed.getMyDayData('user-1', { excludeTypes: new Set(['crm_cold_leads']) });
    expect(data.stats.pendingInsightCount).toBe(2);
  });

  it('without excludeTypes (or with an empty set) the list is what it always was', async () => {
    const a = await new AutonomousWorkFeed(fakeClient([]) as never).getMyDayData('user-1');
    const b = await new AutonomousWorkFeed(fakeClient([]) as never).getMyDayData('user-1', { excludeTypes: new Set() });
    /* Three: the agent-handled row is left out as before. */
    expect(a.stats.pendingInsightCount).toBe(3);
    expect(b.stats).toEqual(a.stats);
  });

  it('the insights query is identical with and without the exclusion: no clause added', async () => {
    const without: Call[] = [];
    const withQuiet: Call[] = [];
    await new AutonomousWorkFeed(fakeClient(without) as never).getMyDayData('user-1');
    await new AutonomousWorkFeed(fakeClient(withQuiet) as never).getMyDayData('user-1', {
      excludeTypes: new Set(['web_slow_pages']),
    });

    expect(shape(withQuiet)).toEqual(shape(without));
    expect(shape(withQuiet).some((c) => JSON.stringify(c.args).includes('web_slow_pages'))).toBe(false);
  });
});

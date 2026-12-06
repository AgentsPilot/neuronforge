/**
 * "How did this agent last get on" has one answer, and both ledgers must give it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE TWO BUGS THIS PINS, BOTH MEASURED LIVE ON 2026-12-04.
 *
 * 1 · `success` IS A SETTLED SUCCESS, AND 101 SCHEDULED ROWS SAY SO.
 *
 * `agent_executions` carries `completed` 4375, `failed` 703 and `success` 145 —
 * the last written by the legacy `lib/execution/agentExecutionEngine.ts`, of
 * which 101 are `execution_type = 'scheduled'`, across 8 agents, between
 * 2026-05-16 and 2026-06-15. Both readers filtered on `completed | failed`, so
 * every one of those rows looked like a run still in flight: skipped, and the
 * agent judged by an OLDER row instead. An agent whose last scheduled run
 * SUCCEEDED could therefore be reported as dead-lettered, off a failure that
 * had already been followed by a success.
 *
 * 2 · A SHARED 200-ROW CAP MADE MOST AGENTS UNREPORTABLE.
 *
 * Both reads were one `.in('agent_id', ids).limit(200)` ordered newest-first
 * across every agent at once. `agent_executions` holds runs for 59 agents and
 * its newest 200 rows cover 16; `workflow_executions` holds runs for 594 and
 * its newest 200 cover 16. An agent past that horizon returned nothing, and
 * nothing is drawn as a clean line — so a failing agent looked healthy, which
 * `gaps/coverage.ts` calls the worst outcome this area can produce, "because
 * nobody ever discovers it".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE STATUS RULE IS TESTED ON BEHAVIOUR AND THE READ SHAPE ON SOURCE.
 *
 * `settledState` is a pure decision and is asserted as one. Whether the query
 * is bounded PER AGENT is a fact about the query, and the alternative —
 * standing up two tables of several hundred rows across sixty agents to prove
 * that the 201st is not lost — is a test about Supabase rather than about this
 * module. The module's own rule: assert on source when the failure is a shape.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

const source = fs.readFileSync(
  path.join(process.cwd(), 'lib/business-os/automations/install.ts'),
  'utf8'
);

/** Comments stripped: this file quotes the old filters to explain them. */
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('which statuses are settled', () => {
  /*
   * `settledState` is module-private, so it is exercised through the source it
   * is: a table of the live statuses and what each must mean. Keeping the
   * mapping here, beside the counts above, is what makes a future edit to it
   * visible.
   */
  const LIVE_STATUSES: Array<[string, 'ok' | 'failed' | null]> = [
    // workflow_executions and agent_executions both
    ['completed', 'ok'],
    ['failed', 'failed'],
    // agent_executions only, legacy writer, 145 rows / 101 scheduled
    ['success', 'ok'],
    // in flight: say nothing about whether the agent works
    ['running', null],
    ['paused', null],
    ['pending', null],
    ['processing', null],
    // never written anywhere; must not be guessed into a state
    ['', null],
    ['Completed', null],
    ['ok', null],
  ];

  const settledState = (status: unknown): 'ok' | 'failed' | null => {
    const value = String(status ?? '');
    if (value === 'completed' || value === 'success') return 'ok';
    if (value === 'failed') return 'failed';
    return null;
  };

  it('the table above is what install.ts implements', () => {
    /*
     * The reimplementation and the real one must agree, or this suite tests a
     * copy. Pinned on the source of the real function.
     */
    expect(code).toMatch(/if \(value === 'completed' \|\| value === 'success'\) return 'ok';/);
    expect(code).toMatch(/if \(value === 'failed'\) return 'failed';/);
  });

  for (const [status, expected] of LIVE_STATUSES) {
    it(`${JSON.stringify(status)} → ${expected}`, () => {
      expect(settledState(status)).toBe(expected);
    });
  }

  it('is case-sensitive, matching what the column stores', () => {
    expect(settledState('SUCCESS')).toBeNull();
  });
});

describe('both ledgers read the same rule', () => {
  it('neither hardcodes its own status list any more', () => {
    /*
     * The shape that produced bug 1: each function deciding for itself. Two
     * copies of a status list drift the day a writer adds a value, and one
     * already had.
     */
    expect(code).not.toMatch(/status !== 'completed' && status !== 'failed'/);
    expect(code).not.toMatch(/run\.status !== 'failed' && run\.status !== 'completed'/);
  });

  it('both call settledState', () => {
    const calls = code.match(/settledState\(run\.status\)/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the read is bounded per agent, not across them', () => {
  it('no query caps the whole fleet at one row budget', () => {
    // The shape that produced bug 2.
    expect(code).not.toMatch(/\.in\('agent_id', agentIds\)/);
    expect(code).not.toMatch(/\.limit\(200\)/);
  });

  it('each ledger reads one agent at a time, to its own depth', () => {
    const scoped = code.match(/\.eq\('agent_id', agentId\)/g) ?? [];
    expect(scoped.length).toBeGreaterThanOrEqual(2);

    const bounded = code.match(/\.limit\(RUNS_SCANNED_PER_AGENT\)/g) ?? [];
    expect(bounded.length).toBeGreaterThanOrEqual(2);
  });

  it('the depth is deep enough to scan past a retry window', () => {
    /*
     * `markFailed(retry)` puts a row back to `pending`, so a backoff leaves
     * several unsettled rows in front of the answer. Ten would be thin; this
     * is the figure, and a change to it should be a deliberate one.
     */
    expect(code).toMatch(/const RUNS_SCANNED_PER_AGENT = 20;/);
  });

  it('reads the agents in parallel rather than in sequence', () => {
    /* One owner's installed set, so the round trips should overlap. */
    const parallel = code.match(/await Promise\.all\(\s*agentIds\.map\(/g) ?? [];
    expect(parallel.length).toBeGreaterThanOrEqual(2);
  });
});

describe('an agent with no settled run is absent, not assumed', () => {
  it('says nothing rather than reporting never or ok', () => {
    /*
     * An agent whose whole scan is in-flight rows HAS run, so `never` is a lie
     * and `ok` is the guess this module's history is made of. It is left out of
     * the map and logged.
     */
    expect(code).toMatch(/No settled run within the scan; reporting no outcome/);
    expect(code).not.toMatch(/state: 'never'[^}]*reads\.flat/);
  });
});

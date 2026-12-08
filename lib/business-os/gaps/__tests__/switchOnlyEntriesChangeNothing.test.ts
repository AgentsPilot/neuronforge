/**
 * The two OQ-15 switches change nothing the advisor or the sweep does.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 2 (SA rulings W-Q2 and SR-8).
 *
 * `abandoned_recovery` and `intake_reminder` joined `OPERATIONAL_AUTOMATIONS`
 * so the owner can see and stop two senders that had no switch. They clear no
 * gap (`gapId: null`), and SR-8 requires that adding them changes nothing
 * else. Three readers could have changed, so three proofs:
 *
 *   1. `SysAutomationUnadoptedDetector` gives an IDENTICAL result with and
 *      without the two entries in the registry (a real before and after: the
 *      "before" run loads the registry with them filtered out).
 *   2. The `lead_responses` sweep can never enqueue for either: no queue kind,
 *      no `sweepQueues`, and the sweep skips a null gap by name.
 *   3. The gaps route's unmanned set is the same for every on/off state.
 *
 * ⚠️ No network: the repository, the gap registry reads and Supabase are mocked.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockFindByUserId = jest.fn();
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: (...a: unknown[]) => mockFindByUserId(...a) },
}));

/* Every automation applies, and nobody has done the work by hand. */
jest.mock('@/lib/business-os/gaps/automationApplies', () => ({
  applicableAutomations: async (_userId: string, list: unknown[]) => list,
  automationEvidence: async (_userId: string, list: Array<{ id: string }>) =>
    new Map(list.map(a => [a.id, 0])),
}));

/* Two items waiting on every gap asked for; records what was asked. */
const mockFindGaps = jest.fn();
jest.mock('@/lib/business-os/gaps/findGaps', () => ({
  findGaps: (...a: unknown[]) => mockFindGaps(...a),
}));

import { OPERATIONAL_AUTOMATIONS, type OperationalAutomation } from '../automations';
import { unmannedGapIds } from '../unmanned';

const SWITCH_ONLY = ['abandoned_recovery', 'intake_reminder'];
const withoutSwitchOnly = (a: OperationalAutomation) => !SWITCH_ONLY.includes(a.id);

type DetectorClass = new (supabase: never) => {
  evaluate: (userId: string) => Promise<Record<string, unknown> | null>;
  logDetection: (...a: unknown[]) => void;
};

/** Run the detector against a registry, optionally with the two entries removed. */
async function evaluate(registryFilter?: (a: OperationalAutomation) => boolean) {
  let Detector: DetectorClass | undefined;

  jest.isolateModules(() => {
    if (registryFilter) {
      jest.doMock('@/lib/business-os/gaps/automations', () => {
        const actual = jest.requireActual('@/lib/business-os/gaps/automations');
        return {
          ...actual,
          OPERATIONAL_AUTOMATIONS: actual.OPERATIONAL_AUTOMATIONS.filter(registryFilter),
        };
      });
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    Detector = require('@/lib/business-os/insight/detectors/catalog/SysAutomationUnadoptedDetector')
      .SysAutomationUnadoptedDetector as DetectorClass;
  });

  if (registryFilter) jest.dontMock('@/lib/business-os/gaps/automations');

  const detector = new Detector!({} as never);
  detector.logDetection = () => {};
  const result = await detector.evaluate('user-1');
  /* `detectedAt` is the clock, not the finding. */
  return result ? { ...result, detectedAt: undefined } : null;
}

/** A profile row with every registry column set to one value. */
function profile(on: boolean, declined: string[] = []) {
  const row: Record<string, unknown> = { user_id: 'user-1', automations_declined: declined };
  for (const automation of OPERATIONAL_AUTOMATIONS) row[automation.column] = on;
  return row;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFindGaps.mockImplementation(async (_userId: string, options: { only: Array<string | null> }) =>
    options.only.map(id => ({ id, items: [{}, {}], count: 2 }))
  );
});

describe('1. the unadopted-automation card is identical before and after', () => {
  it('a new business (everything off, nothing declined): same finding either way', async () => {
    mockFindByUserId.mockResolvedValue({ data: profile(false), error: null });

    const after = await evaluate();
    const before = await evaluate(withoutSwitchOnly);

    expect(after).not.toBeNull();
    expect(after).toEqual(before);
  });

  it('and the card never names, counts or asks a gap for either switch', async () => {
    mockFindByUserId.mockResolvedValue({ data: profile(false), error: null });

    const after = await evaluate();
    const parameters = ((after as { processParameters?: unknown } | null)?.processParameters ?? {}) as {
      candidates?: Array<{ automation: string }>;
    };

    expect((parameters.candidates ?? []).map(c => c.automation)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(abandoned_recovery|intake_reminder)$/)])
    );
    for (const [, options] of mockFindGaps.mock.calls as Array<[string, { only: unknown[] }]>) {
      expect(options.only).not.toContain(null);
    }
  });

  it('an existing business with everything on: silent either way', async () => {
    mockFindByUserId.mockResolvedValue({ data: profile(true), error: null });

    const after = await evaluate();
    const before = await evaluate(withoutSwitchOnly);

    expect(after).toBeNull();
    expect(before).toBeNull();
  });
});

describe('2. the lead_responses sweep never enqueues for either switch', () => {
  /* The column's CHECK, as `automationRegistry.guard.test.ts` lists it. */
  const QUEUE_KINDS = [
    'invite',
    'chase',
    'invoice_chase',
    'intake_chase',
    'meeting_reminder',
    'meeting_complete',
    'quote_chase',
    'quote_last_call',
  ];

  const switchOnly = OPERATIONAL_AUTOMATIONS.filter(a => a.gapId === null);

  it('exactly the two OQ-15 entries clear no gap', () => {
    expect(switchOnly.map(a => a.id).sort()).toEqual([...SWITCH_ONLY].sort());
  });

  it.each(SWITCH_ONLY)('%s has no queue kind, no sweep and no tie to an advisor process', id => {
    const entry = OPERATIONAL_AUTOMATIONS.find(a => a.id === id)!;

    expect(entry.covers).toEqual([]);
    expect(entry.sweepQueues).toBeUndefined();
    expect(entry.lastCall).toBeUndefined();
    expect(entry.alsoGapIds).toBeUndefined();
    /* `coversProcess` was removed in Learning Loop Phase A slice 4; the tie to
       the advisor is now the entry's `jobId`, which the resolver reads. The
       queue and sweep assertions around this line are what SR-8 protects. */
    expect('coversProcess' in entry).toBe(false);
    expect(entry.pairedAgentRelation).toBeUndefined();
  });

  it('the dispatcher can never match a queue row to either', () => {
    for (const kind of QUEUE_KINDS) {
      const owner = OPERATIONAL_AUTOMATIONS.find(entry => entry.covers.includes(kind as never));
      expect(SWITCH_ONLY).not.toContain(owner?.id);
    }
  });

  it('the sweep skips an entry with no sweep kind or no gap before it asks for gaps', () => {
    const source = readFileSync(join(process.cwd(), 'lib', 'services', 'LeadResponseDispatchService.ts'), 'utf8');
    const sweep = source.slice(source.indexOf('async function enqueueApprovedChases'));

    const noKind = sweep.indexOf('if (!automation.sweepQueues) continue;');
    const noGap = sweep.indexOf('if (automation.gapId === null) continue;');
    const asks = sweep.indexOf('await findGaps(');

    expect(noKind).toBeGreaterThan(-1);
    expect(noGap).toBeGreaterThan(noKind);
    expect(asks).toBeGreaterThan(noGap);
  });
});

describe('3. the gaps route\'s unmanned set is unchanged', () => {
  it('for every on/off state of all eight switches', () => {
    const before = OPERATIONAL_AUTOMATIONS.filter(withoutSwitchOnly);
    const ids = OPERATIONAL_AUTOMATIONS.map(a => a.id);

    for (let mask = 0; mask < 1 << ids.length; mask += 1) {
      const answers = ids.map((id, bit) => ({ id, enabled: Boolean(mask & (1 << bit)) }));

      expect(unmannedGapIds(OPERATIONAL_AUTOMATIONS, answers)).toEqual(unmannedGapIds(before, answers));
    }
  });

  it('never contains null', () => {
    const allOff = OPERATIONAL_AUTOMATIONS.map(a => ({ id: a.id, enabled: false }));
    expect([...unmannedGapIds(OPERATIONAL_AUTOMATIONS, allOff)]).not.toContain(null);
  });

  it('the route reads the set from the helper, not from an inline copy', () => {
    const route = readFileSync(join(process.cwd(), 'app', 'api', 'business-os', 'gaps', 'route.ts'), 'utf8');
    /* Since slice 5a (C4-3) the answers come from the resolver's facts, the same
       read `autoReplyOn` uses; the set is still the helper's, never an inline copy. */
    expect(route).toContain('const unmanned = unmannedGapIds(OPERATIONAL_AUTOMATIONS, automationAnswers);');
    expect(route).toContain('enabled: (handlerFacts.chasersOn as readonly string[]).includes(automation.id),');
  });
});

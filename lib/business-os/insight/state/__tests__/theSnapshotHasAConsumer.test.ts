/**
 * `BusinessState` is read by something, and the tempo face is why.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE OBJECT THAT EXISTED FOR NOBODY
 *
 * `buildBusinessState` assembles the whole business — money, work, operations,
 * people, automation, health, readiness — and for its entire life the only
 * thing that read it was one money coverage split, called AFTER the detectors
 * had already run. So a detector wanting more than its own domain could not
 * use the snapshot and queried beside it instead, which is precisely the
 * duplication a snapshot exists to remove.
 *
 * Two changes make it load-bearing: it is built BEFORE detection and threaded
 * in, and it carries a `tempo` face holding the one thing every other face
 * leaves out — WHEN things happened.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { FACE_KEYS } from '../BusinessState';

const ROOT = join(__dirname, '..', '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** Comments stripped, for assertions about CODE rather than prose. */
const strip = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));

const CRON = strip(read('app/api/cron/insight-detect/route.ts'));
const ENGINE = strip(read('lib/business-os/insight/detectors/DetectorEngine.ts'));
const BASE = strip(read('lib/business-os/insight/detectors/catalog/BaseDetector.ts'));
const DETECTOR = strip(
  read('lib/business-os/insight/detectors/catalog/BizStoppedTogetherDetector.ts')
);

describe('the snapshot reaches the detectors', () => {
  it('is built once, not once per consumer', () => {
    /*
     * It was built for the money split alone. A second build would be a
     * second read of the whole business inside one run, and two snapshots of
     * one business can disagree about the clock.
     */
    const builds = CRON.match(/buildBusinessState\(/g) ?? [];
    expect(builds).toHaveLength(1);
  });

  it('is built BEFORE detection, or the detectors cannot use it', () => {
    const built = CRON.indexOf('buildBusinessState(');
    const used = CRON.indexOf('runForUser(');

    expect(built).toBeGreaterThan(-1);
    expect(built).toBeLessThan(used);
  });

  it('is threaded through the engine into evaluate', () => {
    expect(ENGINE).toMatch(/runForUser\(\s*userId: string,\s*state\?/);
    expect(ENGINE).toMatch(/detector\.evaluate\(userId, state\)/);
  });

  it('keeps `state` optional, so every other detector compiles untouched', () => {
    /*
     * 49 detectors ignore it. The contract widening is additive by design —
     * the same shape `GapDefinition.find` took when it gained `coverage`.
     */
    expect(BASE).toMatch(/evaluate\(userId: string, state\?: BusinessState\)/);
  });

  it('does not let a failed snapshot stop detection', () => {
    /*
     * A snapshot is an optimisation for the detectors that want it, never a
     * precondition for the 49 that do not. Failing to build it must cost the
     * cross-domain claim and nothing else.
     */
    const near = CRON.slice(CRON.indexOf('buildBusinessState('), CRON.indexOf('runForUser('));
    expect(near).toMatch(/catch/);
  });
});

describe('the cross-domain detector prefers the snapshot', () => {
  it('reads the tempo face when it is given one', () => {
    expect(DETECTOR).toMatch(/state\?\.tempo/);
  });

  it('still works without one, so the dry run and the tests can call it', () => {
    /*
     * `insight:dry-run` calls `evaluate(userId)` with no state and has caught
     * bugs no unit test could. A detector that went silent there would be
     * invisible in the one tool that looks at real data.
     */
    expect(DETECTOR).toMatch(/detectorRows/);
  });

  it('refuses rather than guessing when the tempo face is not whole', () => {
    /*
     * A partial picture is worse than none here: the series that failed to
     * read might be the one still running, and without it a stop looks total
     * when it is not.
     */
    expect(DETECTOR).toMatch(/read\.state !== 'ok'/);
  });
});

describe('the tempo face is declared like every other', () => {
  it('is one of the faces, so the INV-9 guard covers it', () => {
    expect(FACE_KEYS).toContain('tempo');
  });

  it('omits a series it could not read instead of filling it with zeros', () => {
    /*
     * INV-1. Zeros are a claim that nothing happened, and telling a stop from
     * a silence is the entire value of this face.
     */
    const BUILD = strip(read('lib/business-os/insight/state/buildBusinessState.ts'));

    expect(BUILD).toMatch(/return null;/);
    expect(BUILD).toMatch(/onUnknown: 'refuse'/);
  });
});

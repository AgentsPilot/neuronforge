import { resolveGap, gapStateFor, MIN_TO_JUDGE, type GapEnd } from '../funnelGap';

const pipeline = (count: number): GapEnd => ({ count, window: 'pipeline' });
const visitors = (count: number): GapEnd => ({ count, window: 'visitors' });
/**
 * A COHORT, which is the only pair a conversion verdict may be read from.
 *
 * These cases used to be written with two `pipeline` ends, and that is exactly
 * the comparison the map was getting wrong on real accounts: two queue lengths
 * divided by each other and the difference announced as people who had dropped
 * out. Grading is spelled `flow` here now, so a test can no longer pass by
 * asserting the behaviour the product had to stop doing.
 */
const flow = (count: number): GapEnd => ({ count, window: 'flow' });

describe('[smoke] resolveGap', () => {
  it('claims nothing before the business is live', () => {
    expect(resolveGap(pipeline(40), pipeline(2), false)).toEqual({ kind: 'setup' });
  });

  it('refuses to compare two different periods', () => {
    // 30 days of visitors against a pipeline holding everyone ever added. The
    // arithmetic works and the answer is meaningless, which is the dangerous
    // combination — it renders as a confident percentage.
    expect(resolveGap(visitors(200), pipeline(10), true)).toEqual({ kind: 'incomparable' });
    expect(resolveGap(pipeline(10), visitors(200), true)).toEqual({ kind: 'incomparable' });
  });

  it('refuses to grade two queue lengths, however alike they look', () => {
    /*
     * THE REGRESSION THIS FILE EXISTS FOR.
     *
     * Both ends carry the same window, so the mismatch guard above lets them
     * through, and every branch after it then treated them as a cohort. On a
     * live account that read five leads — all of them four to seven days old,
     * none of them gone anywhere — against an empty next stage and told the
     * owner "5 dropped off" in red. Nobody had dropped off. They had arrived.
     *
     * A pipeline count answers "who is standing here now". No two of them
     * divide into a conversion rate, in either direction: the same arithmetic
     * reports a business where nothing ever completes as a healthy one.
     */
    expect(resolveGap(pipeline(5), pipeline(0), true)).toEqual({ kind: 'incomparable' });
    expect(resolveGap(pipeline(100), pipeline(9), true)).toEqual({ kind: 'incomparable' });
    expect(resolveGap(pipeline(10), pipeline(8), true)).toEqual({ kind: 'incomparable' });
  });

  it('says nothing about a gap with nobody upstream', () => {
    // Ahead of the refusal above: "nobody here yet" is true, useful and worth
    // saying, and an empty stage needs no cohort to establish it.
    expect(resolveGap(pipeline(0), pipeline(0), true)).toEqual({ kind: 'empty' });
  });

  it('never grades a stage people are supposed to stop at', () => {
    // Nobody leaving "active client" is the outcome the funnel is for. Read as
    // a conversion it is a total loss, and the last connector goes red for the
    // business doing well.
    expect(resolveGap({ ...flow(40), terminal: true }, flow(0), true)).toEqual({
      kind: 'incomparable',
    });
    // The `to` end is allowed to be terminal — reaching it is usually the point.
    expect(resolveGap(flow(10), { ...flow(8), terminal: true }, true)).toEqual({ kind: 'healthy' });
  });

  it('holds off until there are enough to read', () => {
    expect(resolveGap(flow(MIN_TO_JUDGE - 1), flow(0), true)).toEqual({ kind: 'tooEarly' });
    // At the threshold it will judge — and 0 of 5 is a leak, not silence.
    expect(resolveGap(flow(MIN_TO_JUDGE), flow(0), true)).toEqual({
      kind: 'leaking',
      dropped: 5,
    });
  });

  it('grades conversion once there is enough to grade', () => {
    expect(resolveGap(flow(10), flow(8), true)).toEqual({ kind: 'healthy' });
    expect(resolveGap(flow(10), flow(5), true)).toEqual({ kind: 'healthy' });
    expect(resolveGap(flow(10), flow(3), true)).toEqual({ kind: 'watching' });
    expect(resolveGap(flow(10), flow(2), true)).toEqual({ kind: 'leaking', dropped: 8 });
  });

  it('counts the drop, not the rate, when it reports a leak', () => {
    // The label says "N dropped off", so N has to be people rather than a
    // percentage of them.
    expect(resolveGap(flow(100), flow(9), true)).toEqual({ kind: 'leaking', dropped: 91 });
  });

  it('does not report a leak when more moved on than the cohort', () => {
    // Cannot happen from `computeStageFlow`, where `movedOn` is a subset of
    // `arrived`. Asserted anyway so a bad caller gets silence rather than a
    // negative drop count rendered as "-15 dropped off".
    expect(resolveGap(flow(5), flow(20), true)).toEqual({ kind: 'healthy' });
  });

  it('checks liveness before anything else', () => {
    // A setup-mode map is dashes end to end; no verdict may leak through it.
    expect(resolveGap(visitors(0), pipeline(0), false)).toEqual({ kind: 'setup' });
  });
});

describe('[smoke] gapStateFor', () => {
  it('draws a judgement only where one was made', () => {
    expect(gapStateFor({ kind: 'healthy' })).toBe('ok');
    expect(gapStateFor({ kind: 'leaking', dropped: 3 })).toBe('leak');
  });

  it('never draws an unjudged gap as good or bad', () => {
    // These three mean "I am not saying". Rendering any of them as ok or leak
    // would put a verdict on the map that resolveGap declined to give.
    for (const kind of ['incomparable', 'tooEarly', 'watching'] as const) {
      expect(gapStateFor({ kind })).toBe('watch');
    }
    for (const kind of ['setup', 'empty'] as const) {
      expect(gapStateFor({ kind })).toBe('off');
    }
  });
});

/**
 * What the connector between two funnel stations is allowed to claim.
 *
 * Kept pure and outside the component because this is the decision that was
 * quietly wrong before: gaps were indexed off a different array than the
 * stations, so several branches could never be reached, and a conversion rate
 * was computed between two numbers counting different periods.
 *
 * Returns a verdict rather than a sentence — the component owns the wording.
 */

/**
 * Which period a funnel number covers.
 *
 * `flow` is the odd one out and the only one that can honestly produce a
 * conversion rate: the other three are counts of who is somewhere, and dividing
 * one by another compares two queue lengths. A `flow` pair is a cohort and what
 * became of it — arrived, and of those, moved on — so the division means what
 * the map has always claimed it meant.
 */
export type FunnelWindow = 'visitors' | 'pipeline' | 'period' | 'flow';

export interface GapEnd {
  count: number;
  window: FunnelWindow;
  /**
   * This end is where the journey is SUPPOSED to stop.
   *
   * Set on a stage whose type is terminal — an active client, a past client, a
   * lost or archived stage. Nobody leaving it is the right outcome, so the
   * connector out of it must never be read as a leak: "nobody became a past
   * client" is good news drawn in red.
   *
   * Only meaningful on the `from` end. The `to` end of a gap is allowed to be
   * terminal; reaching it is usually the point.
   */
  terminal?: boolean;
}

export type GapVerdict =
  /** Not live yet: nothing has been measured, so nothing is claimed. */
  | { kind: 'setup' }
  /**
   * The two ends count different periods — 30 days of visitors against a
   * pipeline holding everyone ever added. A percentage here would look
   * authoritative and mean nothing.
   */
  | { kind: 'incomparable' }
  /** Nobody at the upstream station, so there is no flow to judge. */
  | { kind: 'empty' }
  /** Too few to read anything into. */
  | { kind: 'tooEarly' }
  | { kind: 'healthy' }
  | { kind: 'watching' }
  | { kind: 'leaking'; dropped: number };

/** Below this, a conversion rate is noise rather than a signal. */
export const MIN_TO_JUDGE = 5;

export function resolveGap(from: GapEnd, to: GapEnd, isLive: boolean): GapVerdict {
  if (!isLive) return { kind: 'setup' };
  if (from.window !== to.window) return { kind: 'incomparable' };
  if (from.count === 0) return { kind: 'empty' };

  /*
   * ── A CONVERSION VERDICT NEEDS A COHORT, AND ONLY `flow` IS ONE ────────────
   *
   * Two `pipeline` ends are two queue lengths: how many people are standing at
   * each stage right now. The ratio between them is not a conversion rate in
   * either direction, which is the whole subject of `stageFlow.ts` — and this
   * function was happily dividing them, because the windows MATCHED and nothing
   * below checked which window it was.
   *
   * Measured on a live account: five leads, all of them four to seven days old
   * and none of them gone anywhere, with zero in the stage after. 0 ÷ 5 = 0, so
   * the map told the owner "5 dropped off" in red about five people who had
   * done nothing but arrive. The panel underneath then printed the aging
   * buckets that disproved it: none over 14 days, longest wait 7.
   *
   * Refusing here rather than at the call site is deliberate. The connector,
   * the tip above the map and the drill-down panel all reach their verdict
   * through this one function precisely so they cannot contradict each other.
   *
   * `period` pairs are left alone: those count events inside one window rather
   * than people standing somewhere, and the no-CRM fallback funnel compares
   * bookings against completions that way.
   */
  if (from.window === 'pipeline') return { kind: 'incomparable' };

  /* Nothing to judge about people declining to leave the last stage. */
  if (from.terminal) return { kind: 'incomparable' };

  if (from.count < MIN_TO_JUDGE) return { kind: 'tooEarly' };

  const rate = to.count / from.count;
  if (rate >= 0.5) return { kind: 'healthy' };
  if (rate >= 0.25) return { kind: 'watching' };
  return { kind: 'leaking', dropped: from.count - to.count };
}

/** A funnel station, as the leak picker needs to see it. */
export interface LeakNode extends GapEnd {
  label: string;
}

export interface Leak<T extends GapEnd> {
  /** Gap key, matching the map's `g1`, `g2`, … */
  key: string;
  from: T;
  to: T;
  dropped: number;
}

/**
 * Which leak the drawer should show, if any.
 *
 * Lives here rather than inside the dashboard's `useMemo` so it can be tested.
 * The rule it encodes is easy to state and easy to get subtly wrong:
 *
 *   1. A leak must OPEN the drawer whether or not anyone clicked it. A drop-off
 *      nobody has noticed is exactly the one worth surfacing.
 *   2. Clicking a leaking gap opens THAT one, so selection still steers.
 *   3. With several leaks, the worst one shows — picking the first would bury
 *      the biggest behind a click.
 *
 * `nodes` must be the same ordered array the stations are drawn from, so gap
 * `gN` always sits between `nodes[N-1]` and `nodes[N]` and the drawer can never
 * describe a gap the map does not show.
 */
export function pickLeak<T extends GapEnd>(
  nodes: T[],
  isLive: boolean,
  selectedKey?: string,
  /**
   * How to turn a pair of stations into the two ends being compared.
   *
   * The default compares the stations themselves, which is a comparison of two
   * queue lengths. Callers that know what actually FLOWED between them pass a
   * mapper instead — see the funnel map, which supplies a cohort. It is a
   * parameter rather than a rewrite because the drawer and the connector must
   * reach the same verdict: two implementations of "is this leaking" would
   * eventually disagree on screen, with the map drawing red above a panel
   * calling the same gap healthy.
   */
  endsFor?: (from: T, to: T) => { from: GapEnd; to: GapEnd }
): Leak<T> | null {
  const leaks: Leak<T>[] = [];

  for (let i = 0; i < nodes.length - 1; i++) {
    const from = nodes[i];
    const to = nodes[i + 1];
    const ends = endsFor ? endsFor(from, to) : { from, to };
    const verdict = resolveGap(ends.from, ends.to, isLive);

    if (verdict.kind === 'leaking') {
      leaks.push({ key: `g${i + 1}`, from, to, dropped: verdict.dropped });
    }
  }

  if (leaks.length === 0) return null;

  return (
    leaks.find(leak => leak.key === selectedKey) ??
    leaks.reduce((worst, leak) => (leak.dropped > worst.dropped ? leak : worst))
  );
}

/** How the map draws each verdict. */
export function gapStateFor(verdict: GapVerdict): 'ok' | 'leak' | 'watch' | 'off' {
  switch (verdict.kind) {
    case 'healthy':
      return 'ok';
    case 'leaking':
      return 'leak';
    case 'watching':
    case 'tooEarly':
    case 'incomparable':
      return 'watch';
    case 'setup':
    case 'empty':
      return 'off';
  }
}

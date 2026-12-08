/**
 * One read of the whole business, assembled server-side.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS DID NOT ALREADY EXIST, AND WHY THAT IS THE WHOLE PROBLEM
 *
 * Nothing on this platform assembles a cross-domain view. The dashboard fetches
 * `/stats`, `/gaps`, `/my-day`, `/setup-status`, `/journey-readiness` and
 * `/insights` separately and composes them IN THE BROWSER — `LiveDashboard.tsx`
 * is some 3,000 lines of that assembly. So there is no single read an engine
 * could make, and no server-side place where a conclusion could be drawn across
 * two domains.
 *
 * That is exactly why the advisor cannot say the one thing it most needs to:
 * "money is being paid late AND your chaser stops at day 60". Money and
 * automation are two faces, and until now nothing held both at once.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TYPES ONLY, AND NO RUNTIME IMPORTS
 *
 * Same discipline as `vectorTypes.ts`, `funnelGap.ts` and `journeyGapKinds.ts`,
 * for the same reason: this must be importable from a client component, from a
 * pure test, and from the repository without dragging a Supabase client into
 * the browser bundle. Every import below is `import type`, which TypeScript
 * erases entirely, so this module has no runtime dependency on anything.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY FACE DECLARES WHAT ITS SILENCE MEANS
 *
 * Seven subsystems each chose their own failure direction, every one argued in
 * a comment from the asymmetric cost of the two errors, and NO TYPE CARRIED IT:
 *
 *   `agentCoverage`                  fails OPEN     — an unshown card is never discovered
 *   `automationApplies`              fails to NOT ASKING — a wrong offer is worse than a missing one
 *   `isQuietDay`                     fails to QUIET — a daily email on an empty day loses the reader
 *   `wantsWebsite` (absent mode)     fails to SHOWING — most accounts predate the column
 *   `hasOwnWebsite` / `leadsByEmail` fails to NOT OFFERING
 *   `isReadyForClients`              fails to NOT READY — a failed stats call once looked like success
 *   `getVectorMaturity` unreadable   fails CLOSED for inference
 *
 * An engine that reasons across all of them cannot assume one direction. So
 * each face states its own, and a face that declares none fails a guard test.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/state/BusinessState
 */

import type { GapResult } from '../../gaps/types';
import type { BusinessHealth } from '../health/businessHealth';
import type { LearnedFace } from '../learn/types';
import type { HandlerFacts } from '../../jobs/whoHandles';

/**
 * What to do when this face could not be read.
 *
 * `assume_present` — act as though the thing is there. For coverage: if we
 *                    cannot tell whether an agent is handling the work, we must
 *                    NOT claim it is, so the card shows. Fails toward telling
 *                    the owner.
 * `assume_absent`  — act as though it is not there. For an offer: a wrong
 *                    recommendation costs more than a missing one.
 * `refuse`         — draw no conclusion that depends on this face at all. For
 *                    money: a figure that cannot be read is not zero, and a
 *                    conclusion built on a guessed total is worse than silence.
 */
export type UnknownDirection = 'assume_present' | 'assume_absent' | 'refuse';

/**
 * How well a face was read.
 *
 * Borrowed from the finance module's per-section model, which is the best
 * existing instance of this discipline in the codebase: one failing read never
 * fails another section or the request, and a value that could not be read is
 * counted separately rather than silently becoming zero.
 *
 * `not_built` is distinct from `unreadable` on purpose. "No code exists to
 * answer this" and "the code ran and failed" are different facts, and
 * collapsing them is how a fabricated zero gets mistaken for a measurement.
 */
export type FaceState = 'ok' | 'partial' | 'unreadable' | 'not_built';

export interface FaceRead {
  state: FaceState;
  /** Mandatory. The whole point of INV-9: silence has a declared meaning. */
  onUnknown: UnknownDirection;
  /** Why it is not `ok`. Present whenever state is not `ok`. */
  reason?: string;
}

/** Anything a conclusion may depend on carries how well it was read. */
export interface Face {
  read: FaceRead;
}

// ── work ────────────────────────────────────────────────────────────────────

/**
 * Everything that entered a state and did not advance.
 *
 * The single largest reuse in this design. `findGaps` already answers this for
 * 20 states across bookings, invoices, quotes, intake, refunds and replies,
 * with per-gap staleness, blocked-party semantics and per-gap failure
 * isolation — and its header says it reconciles three surfaces that "disagree
 * about nothing, because there is nothing left to disagree about".
 *
 * The advisor is the fourth surface and the only one that has never read it.
 *
 * ⚠️ `hideWhatAgentsHandle` is deliberately NOT set. Suppression here would
 * starve the chaser: `LeadResponseDispatchService` builds the automation queue
 * from the same call, so hiding an item hides it from the thing that was
 * supposed to act on it. Coverage is applied downstream, as wording and rank.
 */
export interface WorkFace extends Face {
  /** All 20 gaps that fired, with their items. Empty gaps are already dropped. */
  gaps: GapResult[];
  /** Gaps whose next move is the owner's, which is what an advisor cares about. */
  ownerBlocked: GapResult[];
}

// ── money ───────────────────────────────────────────────────────────────────

/**
 * One currency's worth of money. There is no total across these, ever.
 *
 * `business_events.value_usd` holds each row's NATIVE amount with the currency
 * only in `metadata`, and `derived_metrics.cashflow.*` inherited that — so the
 * engine computes money per currency from the rows themselves and never reads
 * those metric keys.
 */
export interface MoneyByCurrency {
  currency: string;
  /** Invoiced and not settled, in this currency. */
  outstanding: number;
  /** How many invoices that is. */
  invoices: number;
  /** The oldest unsettled invoice's age in days, for the overdue story. */
  oldestOverdueDays: number | null;
}

/**
 * One outstanding invoice, with enough to place it against an agent's window.
 *
 * The per-item detail `splitByCoverage` needs. Without it a caller can say
 * "₪4,872 is owed" but not "two of these are past the day your chaser stops",
 * which is the only sentence worth adding.
 */
export interface OutstandingInvoice {
  id: string;
  /** Days past due. Negative or unreadable ages are kept and flagged, never dropped. */
  ageDays: number;
  amount: number | null;
  currency: string | null;
}

export interface MoneyFace extends Face {
  /** One line per currency. Never summed. */
  byCurrency: MoneyByCurrency[];
  /** Every outstanding invoice, for a downstream coverage split. */
  outstanding: OutstandingInvoice[];
  /**
   * Rows whose currency or amount could not be read. Counted, never folded
   * into a currency and never treated as zero — the currency key is genuinely
   * absent on some live rows.
   */
  unreadableRows: number;
}

// ── automation ──────────────────────────────────────────────────────────────

/**
 * What an agent or chaser is doing about a kind of work, and until when.
 *
 * `covered_to_day` carries the owner's OWN `stop_after_days`, read through
 * `planInputs` from the same config the agent runs on — never a constant. That
 * is what lets a card say "days 7 to 60" truthfully.
 */
export type CoverageState =
  | { kind: 'covered_to_day'; lastDay: number }
  | { kind: 'installed_but_stopped'; reason: string }
  | { kind: 'available_not_installed'; automationId: string }
  | { kind: 'nothing_exists' };

export interface StoppedAutomation {
  agentId: string;
  automationId: string | null;
  /** Owner-facing, from `failureCategoryOf`: reconnect | busy | data | unknown. */
  category: string;
  reason: string;
}

export interface AutomationFace extends Face {
  /** Per gap id, how many days of that work an agent is covering. */
  byGap: ReadonlyMap<string, number>;
  /** The six standing permissions on `business_profiles` that are switched on. */
  operationalEnabled: ReadonlySet<string>;
  /**
   * Agents that are installed and NOT going to run again.
   *
   * ⚠️ This is the one thing that must never be silent. An owner whose agent
   * has stalled or been switched off has to be told — `gaps/coverage.ts` says
   * silence there "is the worst outcome this module can produce, worse than a
   * redundant card, because nobody ever discovers it".
   */
  stopped: StoppedAutomation[];
  /** Installed and alive, by their automation id. */
  installed: string[];
  /** Applies to this business, not installed, and could be offered. */
  available: string[];
}

// ── health ──────────────────────────────────────────────────────────────────

/**
 * The business measured against itself: eight rates, two equal 28-day windows.
 *
 * Already cross-domain, already careful — a category with too little behind it
 * reports `too_little_data` rather than a number — and currently spent entirely
 * on choosing words for one weekly prose summary.
 */
export interface HealthFace extends Face {
  health: BusinessHealth | null;
}

// ── declared, not yet built ─────────────────────────────────────────────────

/**
 * The three faces with no consumer yet.
 *
 * Declared rather than omitted, and `read.state` is `not_built` rather than
 * `unreadable`, so a caller can tell "nothing asks this yet" from "the read
 * failed". Building a face nothing reads is the cost R7 warns about: the
 * snapshot is a net query reduction only once detectors read FROM it, and
 * paying for seven faces to serve four consumers is the wrong order.
 */
export interface OperationsFace extends Face {
  /** From `appointmentOutcomes`: the union of meetings and orphan dated bookings. */
  outcomes: { open: number; held: number; no_show: number; cancelled: number } | null;
}

export interface PeopleFace extends Face {
  contacts: number | null;
}

/**
 * WHEN things happened, which every other face leaves out.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Every face above answers "how much is there now". None answers "and when did
 * any of it happen", so a conclusion about TIMING had nowhere to come from and
 * `BizStoppedTogetherDetector` had to run its own four queries outside the
 * snapshot — which is the duplication this object exists to remove.
 *
 * It is the face that makes a CAUSAL claim possible: on the reporting account
 * bookings and payments both stopped after the week of 13 November while
 * invoicing carried on, and that is visible in these series and nowhere else.
 *
 * A table that could not be read is OMITTED rather than filled with zeros.
 * INV-1: a row of zeros is a claim that nothing happened, and a reader shown
 * false zeros concludes the business stopped when in truth the read failed.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export interface TempoFace extends Face {
  /** Oldest week first. One entry per readable table. */
  weekly: Array<{ table: string; perWeek: number[] }> | null;
  /** How many weeks each series covers, so a reader never assumes. */
  weeks: number | null;
}

export interface ReadinessFace extends Face {
  /** Composes `journeyGaps`; owns no rule of its own. See R6. */
  blockingKinds: string[] | null;
}

/**
 * HOW SHE WORKS, which no face above answers either.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Every face above answers "what is there now" or "when did it happen". None
 * answers "and what is normal for HER" — so a card could state a true figure
 * and never say whether it was unusual, which is the difference between a
 * report and an advisor.
 *
 * Her normals, what she sells and what an hour of it earns, how long her own
 * cycle takes, which findings she acts on and which she reads and leaves, and
 * what she said she wanted at signup. All of it computed from her own rows:
 * there is no industry figure on this platform and none is invented.
 *
 * Its five parts each carry their OWN read, not just the face, because a
 * conclusion depends on one of them and `partial` at face level does not say
 * which. See `learn/types.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ── the snapshot ────────────────────────────────────────────────────────────

export interface BusinessState {
  userId: string;
  /**
   * One clock for the whole snapshot, ISO.
   *
   * Injected once and shared, the same reason `findGaps` takes `now`: every
   * face in a pass must agree about the time, or two conclusions drawn from
   * one snapshot can disagree about whether something is overdue.
   */
  at: string;

  work: WorkFace;
  money: MoneyFace;
  automation: AutomationFace;
  health: HealthFace;
  operations: OperationsFace;
  people: PeopleFace;
  readiness: ReadinessFace;
  tempo: TempoFace;
  learned: LearnedFace;

  /**
   * Who handles each client job, as read for this snapshot (Learning Loop
   * Phase A slice 4, J-R4). Not a face: it is the INPUT to the one "who
   * handles this" resolver (`lib/business-os/jobs/whoHandles`), loaded once
   * here so nothing that reads this state loads it again. It carries its own
   * `readState`; `unknown` makes every answer "the owner".
   */
  handlers: HandlerFacts;
}

/** Every face on the snapshot, for guards that must cover all of them. */
export const FACE_KEYS = [
  'work',
  'money',
  'automation',
  'health',
  'operations',
  'people',
  'readiness',
  'tempo',
  'learned',
] as const;

export type FaceKey = (typeof FACE_KEYS)[number];

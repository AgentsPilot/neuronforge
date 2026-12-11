'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Loader2, Check, Clock, Bot, AlertTriangle, UserRound } from 'lucide-react';
import { useLanguage, useBusinessTimezone, type CurrencyCode } from '@/lib/business-os/LanguageContext';
/* The business clock for the "counted at" line (Advisor Freshness F-1). */
import {
  safeTimezone,
  businessDateKey,
  businessClock,
  businessHhmm,
  shiftBusinessDateKey,
} from '@/lib/scheduling/businessTime';
/* The registry, for the one field that joins an insight to the standing
   automation doing the same work — see `nextStep` below. */
import { OPERATIONAL_AUTOMATIONS } from '@/lib/business-os/gaps/automations';
/* The job this card's process does, and the one "who handles this" answer for
   it (Learning Loop Phase A slice 4, J-R4 / J-R6). Both pure, browser-safe. */
import { jobForProcess } from '@/lib/business-os/insight/kernel/TriggerableProcesses';
import { senderLabelKey, type JobHandlers } from '@/lib/business-os/jobs/whoHandles';
import { standingRulesMayRun } from '@/lib/business-os/insight/act/actionCeilings';
import { toast } from 'sonner';
import { automationForInsight } from '@/lib/business-os/automations/catalog';
import type { ScheduleInterval } from '@/lib/business-os/schedule/interval';
import {
  cadenceRangeOf,
  stopAfterRangeOf,
  CADENCE_INTERVAL,
} from '@/lib/business-os/schedule/ranges';
import { IntervalPicker } from '@/components/business-os/schedule/IntervalPicker';
import { BeforeAfterPanel, type ProjectionColumn } from './BeforeAfterPanel';
import { openAgentOnTeam, openChaserOnTeam } from './staffEvents';
import type { InsightData, InsightProjection } from './InsightDetailModal';
import { QuietQuestion } from './QuietQuestion';
import { QuietHiddenList } from './QuietHiddenList';
import type { QuietAnswer, QuietPrompt, QuietTypeInfo } from '@/hooks/useInsights';

// ===========================
// Types
// ===========================

export type { InsightData, InsightProjection };

export interface AutomationConfig {
  processId: string;
  suggestedParams: Record<string, unknown>;
}

export type InsightCardState = 'default' | 'running' | 'completed' | 'automate_offer' | 'automated';

export type CardStage = 'setup' | 'win' | 'run' | 'automate';

/**
 * A chaser (operational automation) and the owner's answer to it.
 *
 * These were pages of this carousel, after the insights. They now live on the
 * team card (YourStaffCard): every chaser that is on is a duty of an employee,
 * and every one that is not is offered under "Can also do". The advisor is
 * left with insights (trends), and only READS this list to say whether an
 * insight's work is already being chased. The type stays here because the
 * dashboard, the team card and the duty drawer all import it from here.
 */
export interface OperationalItem {
  id: string;
  /** How many are waiting on this right now. Zero is offered too, quietly. */
  waiting: number;
  labelKey: string;
  hintKey: string;
  /**
   * Whether the owner has already switched this on, and whether they have said
   * no to it before.
   *
   * Both come from `/api/business-os/gaps` and were previously absent from this
   * type, so the card could not tell a running automation from an unanswered
   * offer and asked "shall I do this?" about jobs it was already doing. An
   * owner with all three enabled saw three pages inviting them to enable them.
   *
   * Optional so an older caller that omits them still renders the ask, which is
   * the safe reading of "we do not know".
   */
  enabled?: boolean;
  declined?: boolean;
  /**
   * The settings for an automation that has any.
   *
   * Only the meeting reminder does. Absent on the other three, which are a
   * plain yes or no, and the card renders its extra controls off the presence
   * of this object rather than off the automation's id — so the next one with
   * settings needs no change here.
   */
  settings?: OperationalSettings;
  /**
   * The automation's real schedule, where the gaps route can read it.
   *
   * Only the invoice chaser sends one: the owner's own late-reminder days, so
   * the team card can name them beside the hint (OQ-13 b, Learning Loop
   * Phase A). Absent everywhere else, and absent when unreadable.
   */
  schedule?: { overdueDays: number[] };
  /**
   * Notifications to the OWNER that ride along on this card without being part
   * of the automation.
   *
   * Separate from `settings` on purpose. A setting belongs to the automation and
   * is held locally until the approval carries it; this is already on, is about
   * writing to the owner rather than their client, and saves the moment it moves
   * whether the automation is running, declined or unanswered. See
   * `ownerAlertColumn` in the automations registry.
   */
  notifications?: OperationalNotifications;
}

/** What the owner can choose about the meeting reminder. */
export interface OperationalSettings {
  /** Lead time, in hours before the appointment. */
  hoursBefore: number;
  notifyClient: boolean;
  notifyOwner: boolean;
  /**
   * The tightest change deadline across the business's bookable services.
   *
   * Here so the picker can say what a lead time COSTS. The reminder invites the
   * client to reschedule, and the reschedule route refuses anything inside the
   * service's notice window — so with the default 24 hours, four of the five
   * choices below produce a link the client cannot use. Optional so a payload
   * that predates it still renders.
   */
  noticeHours?: number;
}

/** Whether the platform tells the OWNER, independent of the automation. */
export interface OperationalNotifications {
  alertOwner: boolean;
}

interface PendingInsight extends Omit<InsightData, 'eligible_for_automation'> {
  /**
   * The process that can act on this, when one exists.
   *
   * Absent on an advisory insight — a website page missing a call to action, a
   * blocked Stripe payout — where what would fix it is a different kind of
   * thing from the message-sending the kernel can do. The card reads this to
   * decide whether to offer the button at all.
   */
  paired_process_id?: string;
  projection?: InsightProjection;
  eligible_for_automation?: boolean;
  process_parameters?: Record<string, unknown>;
  /**
   * Narrower findings folded into this one. See `visible/rollUp.ts`.
   *
   * Present only on a card whose parts were on screen as rival cards until
   * now — the same unpaid invoices at four totals, the same nine people four
   * ways. They are rendered as lines here, so folding loses nothing.
   */
  parts?: Array<{ id: string; detector_id: string; title?: string | null }>;
  /**
   * What happened the last time this finding was acted on or dismissed.
   *
   * Attached by the insights route from `insight_measurements`, which has been
   * recording verdicts for weeks with nothing reading them back. Never
   * `unmeasurable`: "we looked and could not tell" is not a result.
   */
  lastOutcome?: {
    verdict: 'improved' | 'worsened' | 'unchanged';
    outcomeOf: 'acted' | 'dismissed' | 'automated';
    horizonDays: number;
    changePercent: number | null;
  };
  affected_entity_type?: string;
}

/**
 * One row of the installed-agents list, as the card needs to read it.
 *
 * A narrow view of what `/api/business-os/automation-agents` returns: only the
 * fields the card quotes. Widening it would make this file a second definition
 * of what an agent IS, which the list already owns.
 */
export interface InstalledAgentRow {
  automationId: string;
  status: string;
  nextRun: string | null;
  lastOutcome?: {
    state: 'ok' | 'failed' | 'never';
    at: string | null;
    /** What the finding step saw, and which action did the finding. */
    found: number | null;
    foundAction: string | null;
    /** How many of those it then acted on. Null when the plan never scatters. */
    actedOn: number | null;
  };
}

interface InsightAdvisorCardProps {
  insights: PendingInsight[];
  /**
   * What this business's money is in, from the server.
   *
   * Used for ONE thing: the fallback impact figure below, when the server sent
   * no summary line of its own. Without it that figure takes its symbol from
   * localStorage, so a business billing in dollars can be told it could recover
   * "₪5,066" — a mislabel, not a conversion.
   */
  currency?: string | null;
  /**
   * Every chaser (operational automation) and the owner's answer to it.
   *
   * READ ONLY. The chasers used to be pages of this carousel, after the
   * insights; they now live on the team card (YourStaffCard), which shows and
   * switches them. This card still needs the answers to say whether an
   * insight's work is already being chased (`chaserOn`, `nextStep`) and to
   * point at the chaser that would fix it (`jumpToChaser`).
   */
  operational?: OperationalItem[];
  currentIndex: number;
  projection?: InsightProjection;
  automationConfig?: AutomationConfig;
  stage?: CardStage;
  onIndexChange: (index: number) => void;
  /**
   * Returns false when the action was refused, so the card can stop claiming it
   * succeeded. Void is still accepted — an older caller that reports nothing is
   * treated as "no news", not as failure.
   */
  onAction: (action: 'run' | 'snooze' | 'dismiss', insightId: string, params?: Record<string, unknown>) => Promise<void | boolean>;
  /*
   * Returns whether it was actually automated, where the host can tell.
   *
   * `Promise<void>` is what this was, and the card's refusal guard compared the
   * result to `false` — dead against a type that can only be `undefined`. The
   * host had the answer all along; see `handleInsightAutomate`. `void` stays in
   * the union so a host that cannot report one still satisfies the prop.
   */
  onAutomate: (insightId: string, params: Record<string, unknown>) => Promise<void | boolean>;
  onDeclineAutomate: () => void;

  /**
   * An agent was installed and the server has closed this insight.
   *
   * The dashboard holds the list the carousel renders, so without a re-read
   * the card the owner just dealt with stays on screen offering an agent that
   * is already running. Deliberately NOT `onAutomate`, which posts the older
   * `automate` action and would write a second standing rule for one press.
   */
  onAgentInstalled?: () => void;

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE ROWS THE AGENT LIST IS BUILT FROM.
   *
   * The card used to write its own sentence about who was handling a problem,
   * which is how it came to say an agent could not send on the same screen as
   * the list reporting that agent had run, worked, and was due again.
   *
   * It now QUOTES these rows instead. One fact, shown twice in the same words:
   * the owner reads it on the card, scrolls down, and meets it again in the
   * list. That repetition is what teaches them the two surfaces are one
   * system — and the two can no longer contradict each other, because there
   * is only one fact.
   *
   * Optional, so a host that does not pass them renders what it did before:
   * the agent's name, and nothing claimed about results.
   * ───────────────────────────────────────────────────────────────────────────
   */
  installedAgents?: InstalledAgentRow[];

  /**
   * Automation ids this business already has installed.
   *
   * Two detectors can conclude the same thing — `cash_ar_overdue` and
   * `cash_revenue_at_risk` both reach `chase_overdue_invoices` — so switching
   * an agent on from one card leaves the other still offering to install it. A
   * second press is harmless, `installAutomation` is idempotent, but being
   * asked twice to solve a problem already being handled is not.
   */
  installedAutomationIds?: string[];

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * WHO HANDLES EACH JOB, FROM THE ONE RESOLVER (J-R4, J-R6).
   *
   * Sent by `/api/business-os/gaps` (`handlers`), computed from the same facts
   * that decide the Needs-you rows, so this card and that one cannot disagree.
   * The card does not work it out itself: it reads the answer for its job.
   *
   * Optional, and absent means "we do not know", which is the owner: the card
   * then behaves exactly as it did before jobs existed (J-R5, display fails
   * open). An unreadable answer from the server says `owner` too.
   * ───────────────────────────────────────────────────────────────────────────
   */
  handlers?: JobHandlers;

  /**
   * The one-time question after the press that started a quiet spell
   * (learning loop Phase B, B-5). Set only when the server answered that press
   * with `askQuiet`; absent, the card is exactly as before.
   */
  quietPrompt?: QuietPrompt | null;
  onQuietAnswer?: (insightId: string, answer: QuietAnswer) => Promise<boolean>;
  onQuietClose?: () => void;

  /**
   * The hidden advice footer and list (learning loop Phase B, B-6). The quiet
   * types the GET reported (empty while the flag is off, so nothing renders)
   * and Show again. Absent, the card is exactly as before.
   */
  quietTypes?: QuietTypeInfo[];
  onShowAgain?: (recommendationType: string) => Promise<boolean>;
}

/**
 * How long "Not now" hides a card: a week, the SA's default (OQ-3). The route
 * accepts up to 30 days ahead and nothing in the past.
 */
const NOT_NOW_DAYS = 7;

/**
 * The cash detectors whose card names a trend and never chases an invoice
 * itself (A0-R22, SA ruling W-Q11). Each concludes `chase_overdue_invoices`;
 * the per-invoice chase belongs to Needs-you, the schedule to the invoice
 * chaser, the tail to the collection agent. See `runWouldChaseAnInvoice`.
 */
const ADVISOR_DOES_NOT_CHASE: ReadonlySet<string> = new Set([
  'cash_ar_overdue',
  'cash_ar_aging',
  'cash_booking_unpaid',
  'cash_revenue_at_risk',
]);

// ===========================
// Category badge colors
// ===========================

const CATEGORY_COLORS: Record<string, string> = {
  cash_flow: '#F59E0B',
  conversion: '#6366F1',
  ops: '#0EA5E9',
  retention: '#8B5CF6',
  leads: '#EC4899',
  pricing: '#F97316',
  win: '#22C55E',
  setup: '#6366F1',
};

// ===========================
// Running steps
// ===========================

const RUNNING_STEP_KEYS: Record<string, string[]> = {
  cash_ar_overdue: ['insight.step.cash_ar_overdue.1', 'insight.step.cash_ar_overdue.2', 'insight.step.cash_ar_overdue.3'],
  sales_stalled: ['insight.step.sales_stalled.1', 'insight.step.sales_stalled.2', 'insight.step.sales_stalled.3'],
  default: ['insight.step.default.1', 'insight.step.default.2', 'insight.step.default.3'],
};


// ===========================
// "Counted at" (Advisor Freshness F-1)
// ===========================

/**
 * The four ways the line can read. `insight.counted.checking` is the fifth key
 * in the dictionaries, but it belongs to the recount trigger (F-3), not here.
 */
export type CountedAtKey =
  | 'insight.counted.today_morning'
  | 'insight.counted.today'
  | 'insight.counted.yesterday'
  | 'insight.counted.date';

export interface CountedAtLabel {
  key: CountedAtKey;
  /** `HH:mm`, 24-hour, on the business clock, in every language. */
  time: string;
  /** Day and short month in the owner's language; only for the `date` key. */
  date?: string;
}

/**
 * How far ahead of the reader's clock a stamp may be and still count as "now".
 *
 * `detected_at` is written on the server's clock and compared here with the
 * browser's. A laptop a minute behind would otherwise drop the line right
 * after a count, which is exactly when the owner is looking for it. Anything
 * further ahead is not a clock difference, and is not shown.
 */
const COUNTED_AT_FUTURE_SKEW_MS = 2 * 60 * 1000;

/** The workplan's "this morning": a count before 12:00 on the business clock. */
const COUNTED_AT_MORNING_ENDS_HOUR = 12;

const COUNTED_AT_LOCALE: Record<string, string> = { en: 'en-GB', he: 'he-IL', es: 'es-ES' };

/**
 * When the card's figure was counted, as a dictionary key and its parameters.
 *
 * Pure, so the day boundaries are tested without rendering the card. Days and
 * hours are read on the BUSINESS clock (`businessDateKey`), never the
 * browser's: an owner in Tel Aviv reading at 00:30 must see a 23:50 count as
 * yesterday, whatever zone the laptop is set to.
 *
 * The zone comes from `user_preferences.timezone`. When that is NULL the
 * language context falls back to the browser's zone, so the hour shown is a
 * guess in that one case. Acceptable for a display line, and it is the same
 * guess every other clock on the page makes.
 *
 * Returns null for a missing, unparseable or future stamp: the line is
 * omitted, never invented.
 */
export function countedAtLabel(
  detectedAtIso: string | null | undefined,
  now: Date,
  timezone: string,
  language: string
): CountedAtLabel | null {
  if (!detectedAtIso) return null;
  const at = new Date(detectedAtIso);
  if (Number.isNaN(at.getTime())) return null;
  if (at.getTime() - now.getTime() > COUNTED_AT_FUTURE_SKEW_MS) return null;

  const zone = safeTimezone(timezone);
  const time = businessHhmm(at, zone);
  /* Within the skew allowance a stamp may sit just past midnight while the
     reader's clock is just before it; "today" is then the stamp's day. */
  const reference = at.getTime() > now.getTime() ? at : now;
  const today = businessDateKey(reference, zone);
  const day = businessDateKey(at, zone);

  if (day === today) {
    return {
      key:
        businessClock(at, zone).hour < COUNTED_AT_MORNING_ENDS_HOUR
          ? 'insight.counted.today_morning'
          : 'insight.counted.today',
      time,
    };
  }
  if (day === shiftBusinessDateKey(today, -1)) {
    return { key: 'insight.counted.yesterday', time };
  }

  const date = new Intl.DateTimeFormat(COUNTED_AT_LOCALE[language] ?? 'en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: zone,
  }).format(at);
  return { key: 'insight.counted.date', time, date };
}

/**
 * The muted line under the title.
 *
 * Its own component so the timezone hook runs only when there is a stamp to
 * show, and the line is one element the card can drop without touching
 * anything around it.
 */
function CountedAtLine({ detectedAt }: { detectedAt: string }) {
  const { t, isRTL, language } = useLanguage();
  const { timezone } = useBusinessTimezone();
  const label = countedAtLabel(detectedAt, new Date(), timezone, language);
  if (!label) return null;

  return (
    <div
      data-testid="insight-counted-at"
      style={{
        fontSize: '11.5px',
        fontWeight: 400,
        color: 'var(--v2-text-secondary)',
        marginTop: '-3px',
        marginBottom: '8px',
        fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
      }}
    >
      {t(label.key, label.date ? { time: label.time, date: label.date } : { time: label.time })}
    </div>
  );
}

// ===========================
// Component (matching mockup .adv)
// ===========================

export function InsightAdvisorCard({
  currency,
  insights,
  operational = [],
  currentIndex,
  projection,
  automationConfig,
  stage = 'run',
  onIndexChange,
  onAction,
  onAutomate,
  onDeclineAutomate,
  onAgentInstalled,
  installedAutomationIds,
  installedAgents,
  handlers,
  quietPrompt,
  onQuietAnswer,
  onQuietClose,
  quietTypes,
  onShowAgain,
}: InsightAdvisorCardProps) {
  const { t, isRTL, formatCurrency } = useLanguage();
  const [cardState, setCardState] = useState<InsightCardState>('default');
  const [runningStep, setRunningStep] = useState(0);

  /*
   * How often it should run, chosen BEFORE it is switched on.
   *
   * This is the owner's decision, not ours: how often the platform writes to
   * their clients in their name is a different relationship at daily than at
   * fortnightly.
   *
   * A number and a unit, where it used to be one of five words. Those five all
   * fired at 09:00 and all meant a number of days, so an owner could not ask
   * for every ten days — and the mailbox wizard, asking the same question in
   * minutes, could not share the control. Undefined until the dialog opens, so
   * the automation's own default decides where it starts.
   */
  const [cadenceInterval, setCadenceInterval] = useState<ScheduleInterval | undefined>(
    undefined
  );

  /**
   * Why the install was refused, in the owner's language.
   *
   * Held rather than thrown: a refusal is an ordinary answer here, not an
   * error. Cleared when the card turns, with every other per-page state.
   */
  const [installRefusal, setInstallRefusal] = useState<string | null>(null);

  /**
   * The owner's end of life for one person.
   *
   * Still days on this dialog, and that is the RANGE's doing rather than this
   * control's: the bound reaches BizQL as `{{input.stop_after_days}}` inside a
   * `$date` offset measured in days, so hours here would be a fractional day.
   * Every automation's range starts at days, so hours are never offered.
   */
  const [stopAfterInterval, setStopAfterInterval] = useState<ScheduleInterval | undefined>(
    undefined
  );

  /** In flight, so a double press cannot become two agents. See `handleAutomate`. */
  const installing = useRef(false);

  /** A one-off run was accepted on THIS card. See `handleDeclineAutomate`. */
  const ranThisCard = useRef(false);

  const [autoValue, setAutoValue] = useState(
    (automationConfig?.suggestedParams?.days_threshold as number) || 14
  );
  const [vertical, setVertical] = useState<string | null>(null);

  // Fetch user's vertical for personalized advisor badge
  useEffect(() => {
    async function fetchVertical() {
      try {
        const response = await fetch('/api/business-os/business-profile');
        if (response.ok) {
          const data = await response.json();
          if (data.success) {
            setVertical(data.vertical);
          }
        }
      } catch {
        // Silent fail
      }
    }
    fetchVertical();
  }, []);

  const insight = insights[currentIndex];

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * EVERY PAGE STARTS AS ITSELF.
   *
   * `cardState` belongs to the COMPONENT, and the carousel renders one
   * component for all thirteen pages. So a state set on page one — "running",
   * "handled", "completed" — was still set on page two, and on every page
   * after it.
   *
   * Reported from a live account: one press on the invoice card put a green
   * "Done · I'll keep an eye on this for you" on all thirteen, none of which
   * had been acted on. The press had in fact failed, which is the sibling bug
   * fixed in `handleAutomate` below, but the state spreading is what made it
   * look like the whole list had been handled at once.
   *
   * Keyed on the insight's own id rather than the index, so the list
   * reordering under a refresh cannot carry one card's state onto another.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    setCardState('default');
    setRunningStep(0);
    setInstallRefusal(null);
    ranThisCard.current = false;
    /* Both answers, so a new card opens on ITS automation's defaults rather
       than on the last one's. Only the stop rule was cleared before, which
       left a cadence chosen for a different agent in place. */
    setCadenceInterval(undefined);
    setStopAfterInterval(undefined);
  }, [insight?.id]);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE AGENT WE SHIP FOR THIS INSIGHT, IF WE SHIP ONE.
   *
   * Joined on `paired_process_id`, the same key the covering-automation lookup
   * below already uses. An insight is a trend; an agent is a worker installed
   * once that keeps handling it. Fourteen detectors reduce to four processes,
   * so one agent answers every detector that reaches the same conclusion.
   *
   * Null for most insights, and that is honest: there is then nothing to hand
   * over, and the card says what it always said.
   *
   * MUST stay below `insight`, which it reads. It was declared among the
   * `useState` calls at the top, where it reads naturally and crashes the page:
   * `const` is hoisted but not initialised, so the browser threw "Cannot access
   * 'insight' before initialization" the moment the card mounted. The hooks are
   * where state goes; this is derived from a prop and belongs with the other
   * derivations.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const offeredAgent = insight
    ? automationForInsight({
        detector_id: insight.detector_id,
        paired_process_id: insight.paired_process_id,
      })
    : undefined;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT THIS AUTOMATION MAY BE SET TO, AND WHERE THE CONTROL OPENS.
   *
   * Derived from the `cadenceChoices` and `stopAfterChoices` it already
   * declares, so the walls cannot drift from the menu they replaced — and the
   * six catalogue files did not have to change at all.
   *
   * The control opens on the automation's own defaults, not on the floor: the
   * owner is being shown what we would have chosen for them, and asked whether
   * they agree.
   */
  const cadenceRange = offeredAgent
    ? cadenceRangeOf(offeredAgent)
    : { min: { every: 1, unit: 'days' as const }, max: { every: 1, unit: 'days' as const } };

  const stopAfterRange = offeredAgent
    ? stopAfterRangeOf(offeredAgent)
    : { min: { every: 1, unit: 'days' as const }, max: { every: 1, unit: 'days' as const } };

  const cadenceValue =
    cadenceInterval ??
    (offeredAgent ? CADENCE_INTERVAL[offeredAgent.cadenceChoices[0]] : cadenceRange.min);

  /*
   * `defaultStopAfterDays` is OPTIONAL on an agent (`ranges.ts`), so spending
   * it directly produced `every: number | undefined`, which is not a
   * `ScheduleInterval`. An agent that declares no default falls back to the
   * bottom of its own range, which is the same answer the no-agent branch
   * gives rather than a number invented here.
   */
  const stopAfterValue =
    stopAfterInterval ??
    (offeredAgent && offeredAgent.defaultStopAfterDays !== undefined
      ? { every: offeredAgent.defaultStopAfterDays, unit: 'days' as const }
      : stopAfterRange.min);

  /*
   * The unit, agreeing with its number.
   *
   * Separate keys for one and many rather than a count glued to a word: "1 ימים"
   * is as wrong as "1 days", and Hebrew does not form a plural by adding a
   * letter to the singular.
   */
  const unitWord = (unit: 'minutes' | 'hours' | 'days', count: number) =>
    t(`automation.unit.${unit}${count === 1 ? '_one' : ''}`) || unit;

  /*
   * Already switched on, from this card or from another one reporting the same
   * problem. `cash_ar_overdue` and `cash_revenue_at_risk` both conclude
   * "money is owed and nobody is asking for it", so the agent installed from
   * one of them is already covering the other.
   */
  const agentAlreadyWorking = Boolean(
    offeredAgent && installedAutomationIds?.includes(offeredAgent.id)
  );

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHO IS ACTUALLY CHASING, AND WHETHER ANYTHING IS BEING SENT.
   *
   * `agentAlreadyWorking` above means INSTALLED, and that is the right test for
   * whether to offer the install again. It is the wrong test for "I am handling
   * this", which is what the card went on to claim with it.
   *
   * The work has two halves and the catalogue says so — the agent declares
   * `worksAlongside: 'chase_invoices'`. The standing chaser sends on the
   * owner's milestone days; the agent takes the tail once those are spent. And
   * the agent's own sender reads the SAME consent column before it writes to
   * anybody: `sendInvoiceChase` opens with `chase_invoices_enabled` and fails
   * closed.
   *
   * So an agent installed with that switch off sends nothing at all, and the
   * card said "I'm already handling these" over the top of it. `nextStep`,
   * three hundred lines below, already read the switch — the headline simply
   * never asked.
   *
   * Nothing new is fetched: `OPERATIONAL_AUTOMATIONS` carries the covering
   * automation and `operational` carries the owner's answer to it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * JOINED ON THE JOB, NOT THE PROCESS (Learning Loop Phase A slice 4).
   *
   * This read `automation.coversProcess === insight.paired_process_id`. The
   * process is too coarse: `send_followup_nudge` carries four jobs, so the
   * lead chaser was named on cards about lapsed clients it never writes to.
   * The process now names its job per detector (`jobForProcess`), and the
   * chaser carries its own `jobId`; same job, same work.
   */
  const insightJob = insight
    ? jobForProcess(insight.paired_process_id, insight.detector_id)
    : null;

  const coveringOperational = insightJob
    ? OPERATIONAL_AUTOMATIONS.find(automation => automation.jobId === insightJob)
    : undefined;

  const chaserOn = Boolean(
    coveringOperational && operational.find(item => item.id === coveringOperational.id)?.enabled
  );

  const chaserName = coveringOperational ? t(coveringOperational.labelKey) : '';

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * IS THE AGENT ACTUALLY BLOCKED, OR DOES IT JUST SHARE A SUBJECT?
   *
   * This used to be `agentAlreadyWorking && coveringOperational && !chaserOn`
   * — covering the same process was taken to mean gating it. It does not, and
   * the card said so out loud: "קביעת הפגישה הבאה cannot send while this is
   * off", directly above a list showing that agent had run, worked, and was
   * scheduled again for the 15th.
   *
   * `pairedAgentRelation: 'gates'` is set on exactly one automation, because
   * exactly one sender fails closed on its column. See the field's own note.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * INSTALLED IS NOT HANDLING: THE RESOLVER DECIDES (SA CR4-1, S2-D10).
   *
   * `recover_abandoned_checkouts` installed with `abandoned_recovery` off finds
   * nothing (its find takes only attempts the sweep stamped), so the resolver
   * says the owner handles this job. The card said the agent was handling it
   * and offered "I got it". So when the resolver's answer is readable and the
   * offered, installed agent does this job but is NOT the agent the resolver
   * says can act, it is treated as not handling: blocked where its chaser is
   * off (the "installed, but … is off" copy names that chaser), and excluded
   * from `isBeingHandled` and the badge's `who` either way. With `handlers`
   * absent or unknown, nothing here changes. Display only.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const resolverAnswer = insightJob ? handlers?.[insightJob] : undefined;
  const agentIdleByResolver = Boolean(
    agentAlreadyWorking &&
      offeredAgent &&
      resolverAnswer?.readState === 'ok' &&
      offeredAgent.jobId === insightJob &&
      resolverAnswer.automatic.agent !== offeredAgent.id
  );

  const sendingBlocked = Boolean(
    agentAlreadyWorking && coveringOperational?.pairedAgentRelation === 'gates' && !chaserOn
  ) || (agentIdleByResolver && Boolean(coveringOperational) && !chaserOn);

  /*
   * And the chaser only joins the chain where it IS the chain.
   *
   * Two automations that merely touch the same records are not a sequence, and
   * drawing them on one rail invites the owner to read an order into them that
   * does not exist. Where there is no sequence there is one node and no line.
   */
  const chaserInChain = coveringOperational?.pairedAgentRelation === 'gates';

  /* The agent's own row from the list, which is what the card quotes. */
  const agentRow = offeredAgent
    ? installedAgents?.find(row => row.automationId === offeredAgent.id)
    : undefined;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHERE THE SWITCH ACTUALLY LIVES.
   *
   * An insight card does not turn a chaser on itself: one place owns that
   * switch. It used to be the chaser's own page of this carousel; it is now
   * the chaser's place on the team card (YourStaffCard). So this names the
   * chaser, and the button below opens it there (`openChaserOnTeam`): the
   * drawer if it is on, its "Can also do" offer if it is not.
   *
   * Null when the platform does not offer this business that chaser, and the
   * button is not drawn.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const jumpToChaser = (() => {
    if (!coveringOperational) return null;
    return operational.some(item => item.id === coveringOperational.id) ? coveringOperational.id : null;
  })();

  /*
   * Already sorted itself out.
   *
   * A resolved insight rides the carousel for a day so the owner sees what
   * happened to something they were told about. It must not offer to act: the
   * invoice is paid, the lead booked, and "Handle it for me" on a settled thing
   * is exactly the card that prompted this work.
   */
  const isResolved = insight?.status === 'resolved';
  /*
   * The owner did something about this, as opposed to it merely stopping being
   * reported. `acted` is set when they press the button; `automated` when they
   * turn the standing rule on. See the badge below for why the difference has
   * to be visible.
   */
  const wasHandled = insight?.status === 'acted' || insight?.status === 'automated';

  /**
   * WHAT HAPPENED, said from what the system actually recorded.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The owner's question, three times over, was "did it do anything?" — and the
   * card could not answer it. It knew the row was closed and nothing else, so
   * it picked the kindest reading and said the situation had cleared, on a card
   * still titled "4 overdue invoices totalling ₪1,300".
   *
   * Four different things end up looking the same from the status alone, and
   * they are not the same news:
   *
   *   messages went out        the useful answer, with the count and the date
   *   messages were QUEUED
   *     and never left         `skipped` — the owner thinks it was done
   *   the owner acted, and
   *     nothing was queued     asked for, nothing to show for it
   *   nobody acted at all      it simply stopped being reported
   *
   * `skipped` is not hypothetical: of seven queued rows on the reporting
   * account, three left and three were skipped. A card that said "handled,
   * therefore sent" would have been wrong about nearly half of them, which is
   * the kind of wrong that costs a client relationship rather than a click.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const closedState = (() => {
    const outcome = insight?.outcome;

    if (outcome && outcome.sent > 0) {
      const when = outcome.lastSentAt
        ? new Date(outcome.lastSentAt).toLocaleDateString(isRTL ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'short' })
        : '';
      return {
        badge: t('insight.badge.sent') || 'Done',
        line: (t('insight.closed.sent') || '{count} sent on {date}.')
          .replace('{count}', String(outcome.sent))
          .replace('{date}', when)
          .trim(),
      };
    }

    if (outcome && outcome.skipped > 0) {
      /* Named rather than softened. The owner pressed the button and nothing
         reached anybody; that is the one outcome they must not have to guess. */
      return {
        badge: t('insight.badge.nothing_sent') || 'Nothing sent',
        line: (t('insight.closed.skipped') || 'Nothing was sent — {count} were queued and did not go out.')
          .replace('{count}', String(outcome.skipped)),
      };
    }

    if (wasHandled) {
      return {
        badge: t('insight.badge.handled') || 'You asked for this',
        line: t('insight.closed.handled') || 'You asked me to handle this. Nothing has gone out yet.',
      };
    }

    /*
     * NOT "it sorted itself out".
     *
     * That is what the badge said, and it is a claim about the WORLD — the
     * invoices got paid, the client replied — made from a fact about our own
     * bookkeeping: a detector stopped reporting. On a card still headed "4
     * overdue invoices totalling ₪1,300", above a line saying nothing was sent,
     * it was the only part still contradicting the rest, and it is what the
     * owner kept asking about.
     *
     * We cannot tell "the problem went away" from "we stopped looking", so the
     * badge says the one thing we know — this card is closed — and the line
     * underneath says exactly what that meant. When the cooldown sweep fix is
     * live, `resolved` will again mean a detector looked and found nothing, and
     * a truthful "sorted itself out" becomes possible to say.
     */
    return {
      badge: t('insight.badge.resolved') || 'Closed',
      line: t('insight.closed.resolved') || 'This stopped being reported. Nothing was sent.',
    };
  })();

  const closedExplanation = closedState.line;

  /**
   * WHAT HAPPENS NEXT, where a standing automation already covers this work.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The other half of the owner's question. Knowing nothing was sent is only
   * half an answer if the invoice chaser has been running all along — and on
   * the reporting account it is: `chase_invoices_enabled` is true, and it
   * chases every unpaid invoice 72 hours after it falls due. A card that said
   * "nothing was sent" and stopped there would read as neglect when the work
   * was in hand the whole time.
   *
   * Joined on the process: the insight carries `paired_process_id`, and the
   * automation now declares the process it covers. `operational` already
   * carries every automation with its answer, so nothing new is fetched.
   *
   * Silent when no automation covers the process, which is honest — there is
   * then genuinely nothing standing by, and inventing a reassurance is how the
   * rest of this card went wrong.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const nextStep = (() => {
    if (!insight?.paired_process_id || !operational?.length) return null;

    /* The same job join as `coveringOperational` above. */
    const covering = coveringOperational;
    if (!covering) return null;

    const answer = operational.find(item => item.id === covering.id);
    if (!answer) return null;

    /*
     * SILENT WHERE THE COLUMN ABOVE NOW SAYS IT BY NAME.
     *
     * This line and the projection column answer the same question. Until
     * 2026-11-10 they answered it from different facts — this one read the
     * consent switch, the column read only whether the agent was installed —
     * so a card could carry both "I'm already handling these" and "nothing is
     * set to chase these automatically". Three partial answers to one question
     * is what made the card unreadable.
     *
     * The column now names both halves and reports the blocked state, so this
     * speaks only where it still adds something: nothing is covering the work
     * and no agent was offered to cover it.
     */
    if (agentAlreadyWorking) return null;

    return answer.enabled
      ? t('insight.next.covered') || 'I chase these automatically from now on.'
      : t('insight.next.not_covered') || 'Nothing is set to chase these automatically.';
  })();

  /*
   * Insight pages only. The chasers were pages after the insights; they now
   * live on the team card (YourStaffCard), so the carousel counts insights.
   */
  const totalPages = insights.length;

  // Setup stage only when there is genuinely nothing to say.
  const effectiveStage = !insight ? 'setup' : stage;

  // Setup stage content (Day 1 - no insights yet)
  const setupContent = {
    title: t('insight.setup.title') || 'Everything is built. None of it is on.',
    description: t('insight.setup.description') || 'I can\'t tell you anything about your business until your business is reachable. One button changes that, and I\'ve done the rest.',
    category: 'setup',
    primaryAction: t('insight.setup.action.primary') || 'Publish it',
    secondaryAction: t('insight.setup.action.secondary') || 'Show me what you built',
    projection: {
      left: {
        label: t('insight.setup.projection.left.label') || 'Right now',
        value: t('insight.setup.projection.left.value') || '0 ways in',
        subtext: t('insight.setup.projection.left.subtext') || 'nobody can find you',
      },
      right: {
        label: t('insight.setup.projection.right.label') || 'Two minutes from now',
        value: t('insight.setup.projection.right.value') || 'Live',
        subtext: t('insight.setup.projection.right.subtext') || 'Google usually indexes within the hour',
      },
    },
  };

  // Use setup content if no insight available
  const displayTitle = insight?.title || setupContent.title;
  const displayDescription = insight?.description || setupContent.description;
  const displayCategory = insight?.category || setupContent.category;

  const categoryColor = CATEGORY_COLORS[displayCategory] || '#F97316';
  const stepKeys = insight ? (RUNNING_STEP_KEYS[insight.detector_id] || RUNNING_STEP_KEYS.default) : RUNNING_STEP_KEYS.default;
  const steps = stepKeys.map(key => t(key));
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE OLD "AUTOMATE" PATH, ONLY WHERE THE RUNG WOULD RUN IT (A0-R7).
   *
   * This path writes an `insight_automations` standing rule. Every such rule is
   * skipped by rung while the act stage is paused (`standingRulesMayRun`), so
   * offering it made a promise nothing keeps: the card said "I'll keep an eye
   * on this" over a row that never ran. At the paused rung it is not offered at
   * all. An AGENT install (`offeredAgent`) is a different path, accepted by the
   * scheduler, and is unaffected.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const canAutomate = insight?.eligible_for_automation && automationConfig && standingRulesMayRun();

  /*
   * Whether "handle it for me" can do anything.
   *
   * An insight can only if it carries a process; thirteen detectors describe something no process
   * implements, and offering to run one was how the card came to report success
   * for work that never started.
   */
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * NO PER-INVOICE CHASE FROM THE ADVISOR (A0-R22, SA ruling W-Q11).
   *
   * Without an agent to offer, "Handle it for me" falls to `handleRun`, which
   * queues a chase for THESE invoices. On the four cash detectors that is a
   * second surface chasing the same invoice the Needs-you card already offers
   * to chase, and a fourth sender beside the chaser and the collection agent.
   * The server now refuses that enqueue too (`InsightActionEnqueuer`), so the
   * button would only fail. The card names the trend; Needs-you owns the
   * action. The agent install stays: it hands the job to one sender, it does
   * not chase an invoice itself.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const runWouldChaseAnInvoice =
    !offeredAgent && ADVISOR_DOES_NOT_CHASE.has(insight?.detector_id ?? '');

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * NO SEND WHERE A CHASER OR AN AGENT OWNS THE JOB (J-R6).
   *
   * Without an agent to offer, "Handle it for me" is `handleRun`, which queues
   * one more message for these people. Where the resolver says a chaser or an
   * agent already handles this job, that would be a second sender doing the
   * owner's own automation's work: the follow-up nudge on top of the rebook
   * agent, a booking reminder on top of the meeting reminder. So the button is
   * not drawn, and the card names who has it (`ownedByLine`). The detector is
   * untouched and still reports the trend.
   *
   * The agent INSTALL offer is not a send and stays (SA ruling S2-D11). An
   * unknown answer is the owner's, so the card offers what it always did.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const jobHandler = insightJob ? handlers?.[insightJob] : undefined;
  const automaticOwner =
    jobHandler && (jobHandler.handler === 'chaser' || jobHandler.handler === 'agent')
      ? jobHandler
      : null;
  const runWouldSendWhatIsOwned = !offeredAgent && automaticOwner !== null;

  const ownedByLine = (() => {
    if (!runWouldSendWhatIsOwned || !automaticOwner) return null;
    const nameKey = senderLabelKey(automaticOwner.sender);
    if (!nameKey) return null;
    const lineKey = `jobs.handledBy.${automaticOwner.handler}`;
    const template = t(lineKey);
    return template === lineKey ? null : template.replace('{name}', t(nameKey));
  })();

  const canRun =
    !isResolved && !runWouldChaseAnInvoice && !runWouldSendWhatIsOwned &&
    (!!insight?.paired_process_id || !!offeredAgent);

  // Get eyebrow text based on stage
  const getEyebrowText = () => {
    switch (effectiveStage) {
      case 'setup':
        return { main: t('insight.advisor') || 'Your advisor', sub: t('insight.stage.setup.eyebrow') || 'Nothing to advise on yet — so here\'s the only thing that matters' };
      case 'win':
        return { main: t('insight.advisor.noticed') || 'Your advisor noticed', sub: t('insight.stage.win.eyebrow') || 'A good thing, which is still worth telling you' };
      case 'automate':
        return { main: t('insight.advisor') || 'Your advisor', sub: t('insight.stage.automate.eyebrow') || 'Third time — so I\'d like to stop asking' };
      default:
        return { main: t('insight.advisor.noticed') || 'Your advisor noticed', sub: '' };
    }
  };

  // Get category label
  const getCategoryLabel = () => {
    if (effectiveStage === 'setup') {
      return t('insight.category.setup') || 'Getting you switched on';
    }
    const key = `insight.category.${displayCategory}`;
    const translated = t(key);
    return translated !== key ? translated : displayCategory;
  };

  // Get "seen" text for first occurrence tracking
  const getSeenText = () => {
    /*
     * NOTHING ABOUT AN OPEN QUESTION ON A CARD THAT IS CLOSED.
     *
     * Every line below describes an insight the owner still has to deal with —
     * "you have seen this before and it is still open", and the offer to take
     * it on permanently. On a resolved or handled card they contradict the card
     * itself: "the situation that raised this has cleared" sat directly above
     * "you have seen this a few times and it is still open", which is the
     * confusion the badge rewrite was supposed to end rather than move.
     *
     * One gate rather than three: a closed card is a badge, a title and a line
     * about what happened. Nothing on it may ask for a decision.
     */
    if (isResolved || wasHandled) return null;
    // No "seen" text for setup stage
    if (effectiveStage === 'setup') {
      return null;
    }
    if (effectiveStage === 'win') {
      return t('insight.seen.win') || 'Wins are the only thing I can honestly report this early — they\'re facts, not judgements.';
    }
    if (cardState === 'default' && insight) {
      /*
       * How many times this has actually been shown, not a guess.
       *
       * This line said "First time I've seen this" unconditionally, to every
       * owner, about an insight that may have been sitting on their dashboard
       * for a week — and it was true of nothing, because `surface_count` was
       * never incremented by anything. Now that it is, the sentence can be the
       * one the number supports.
       *
       * The count is what the server held when this list was fetched, so it
       * does not include the view happening right now: 0 really is the first
       * time.
       */
      /*
       * AND IT COUNTS VIEWS, SO IT MAY ONLY TALK ABOUT VIEWS.
       *
       * `surface_count` is incremented every time the dashboard fetches the
       * list, so it measures how often the OWNER LOOKED, not how often the
       * problem happened. The line at three or more said "this keeps coming
       * back" — a claim about recurrence, made from a page-load counter.
       *
       * On the reporting account one insight about one set of four invoices had
       * been seen 24 times, and another 64. Nothing had recurred; the dashboard
       * had been opened. Worse, that sentence is the nudge toward a standing
       * automation, so the platform was recommending an always-on rule on the
       * strength of refreshes.
       *
       * Persistence is what the number really supports, and it is a good reason
       * to offer the standing rule in its own right: this has been in front of
       * you repeatedly and is still not dealt with. The copy now says that.
       *
       * The stronger signal — how many separate insights this detector has
       * raised — is real (three `cash_ar_overdue` insights in a week on that
       * account) but is not on this row, so claiming it here would be inventing
       * it again.
       */
      const shown = insight.surface_count ?? 0;

      if (shown === 0) {
        return t('insight.seen.first') || 'First time I\'ve seen this. I\'ll offer to handle it standing once it has happened a few times.';
      }
      if (shown >= 3) {
        /*
         * THE STANDING OFFER ONLY WHERE THERE IS ONE TO MAKE.
         *
         * This sentence ends "I can handle it standing", and thirteen detectors
         * are `eligibleForAutomation: false` — there is no rule to switch on and
         * no button anywhere on the card. The refund-rate card offered it while
         * its own advice was "have a conversation with the clients who asked for
         * their money back": a phone call, by a person, which the platform
         * offered to take over permanently.
         *
         * The persistence half is still true and still worth saying, so only
         * the promise goes.
         */
        /*
         * AND NOT WHERE THE RULE IS ALREADY SWITCHED ON.
         *
         * Seen on a live card: the body said "Overdue invoice collection is
         * already handling this" and "I'm already handling these", and the
         * footer underneath it still offered — "if it keeps happening, I can
         * handle it permanently." An offer the owner accepted days ago, made
         * again at the bottom of the card that reports it running.
         *
         * `agentAlreadyWorking` is the flag the projection line above already
         * uses for exactly this, with exactly this reasoning: "'I'll take these
         * over' on a card whose agent has been running since Tuesday is an
         * offer the owner already accepted." The footer has to read it too, or
         * the two halves of one card disagree about whether the automation
         * exists.
         *
         * The persistence half stays true either way — the invoices ARE still
         * unpaid — so the manual wording is the right thing to fall to, and it
         * is already written. Only the promise goes.
         */
        if (!insight.eligible_for_automation || agentAlreadyWorking) {
          return t('insight.seen.repeated_manual')
            || 'This has been in front of you a few times now and is still open.';
        }
        return t('insight.seen.repeated') || 'This has been in front of you a few times now and is still open. If it is going to keep happening, I can handle it standing.';
      }
      return t('insight.seen.again') || 'You have seen this one before and it is still open.';
    }
    return null;
  };

  // Handle run action
  const handleRun = useCallback(async () => {
    if (!insight) return; // Don't run for setup stage
    setCardState('running');
    setRunningStep(0);

    /*
     * The card used to announce success on a timer, whatever the server said.
     *
     * `onAction`'s result was awaited and discarded, while this interval marched
     * to "completed" on its own — so an insight whose paired process does not
     * exist (the server answers 400, `Process X not found`) still told the owner
     * the job was done. Nothing had run, the insight was never marked acted, and
     * it reappeared on the next load having apparently already been handled.
     *
     * The flag is read by the timer at fire time rather than checked before it
     * is scheduled, because the refusal usually arrives while the animation is
     * still playing and would otherwise land after the state it needs to stop.
     */
    let refused = false;

    const interval = setInterval(() => {
      setRunningStep(prev => {
        if (prev >= steps.length - 1) {
          clearInterval(interval);
          setTimeout(() => {
            if (refused) return;
            setCardState(canAutomate ? 'automate_offer' : 'completed');
          }, 500);
          return prev;
        }
        return prev + 1;
      });
    }, 800);

    const ran = await onAction('run', insight.id);

    /* Remembered for `handleDeclineAutomate`: a "Done" is only true after this. */
    if (ran !== false) ranThisCard.current = true;

    if (ran === false) {
      refused = true;
      clearInterval(interval);
      // Back to the offer, not to a success state: the work did not happen and
      // the button should still be there.
      setCardState('default');
    }
  }, [insight, onAction, steps.length, canAutomate]);

  // Handle automate
  const handleAutomate = useCallback(async () => {
    if (!insight) return;

    /*
     * ───────────────────────────────────────────────────────────────────────
     * ONE PRESS IS ONE PRESS.
     *
     * A browser under memory pressure fired this four times in ten
     * milliseconds and created four live agents, each scheduled, each about to
     * write to the same clients. The database now refuses the duplicates —
     * `agents_one_automation_per_user` — and this is the half that stops the
     * requests leaving at all, which is the difference between a race the
     * server has to resolve and no race.
     *
     * A ref rather than state: state updates are batched and asynchronous, so
     * a second press in the same tick would read the old value and go.
     * ───────────────────────────────────────────────────────────────────────
     */
    if (installing.current) return;
    installing.current = true;

    try {

    /*
     * An agent, where we ship one for this insight's process.
     *
     * It creates the owner's own `agents` row — which is what makes it
     * something they can see, pause and remove — and carries the cadence they
     * chose. The older path wrote a rule with no way to stop it, and told the
     * owner to "turn it off in Operation", a screen that does not exist.
     */
    if (offeredAgent) {
      const response = await fetch('/api/business-os/automation-agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          automationId: offeredAgent.id,
          /*
           * Both choices travel together: how often, and until when.
           *
           * `schedule` is the answer the owner gave; `stopAfterDays` is the
           * other one, still in days because every automation's range starts
           * there. The server clamps both to the automation's own range, so a
           * stale tab cannot set a cadence the catalogue refused.
           */
          schedule: cadenceValue,
          stopAfterDays: stopAfterValue.every,
          /*
           * So the card closes.
           *
           * The server marks this insight `automated`, which is not an open
           * status, and it leaves the carousel. Without it the install
           * succeeded and the insight stayed `new`: `cardState` showed the
           * owner it was handled until they reloaded, and then the same card
           * was back offering an agent already running. Re-pressing was
           * harmless — `installAutomation` is idempotent — but nothing said so.
           */
          insightId: insight.id,
        }),
      });

      /*
       * ───────────────────────────────────────────────────────────────────
       * A REFUSAL MUST SAY SOMETHING. RETURNING QUIETLY IS A DEAD BUTTON.
       *
       * The commonest refusal is `409 requirement_unmet`: the agent needs
       * something this business does not have yet. Today that is almost always
       * `can_send_marketing` — an automated booking invite is a solicitation,
       * and `MARKETING_SENDING_ENABLED` is false platform-wide until
       * unsubscribe support ships, so the transport would refuse every send.
       *
       * Refusing the install is right. Refusing it in silence is not: the
       * owner picks a cadence, presses, and the card does nothing at all.
       * ───────────────────────────────────────────────────────────────────
       */
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));

        setInstallRefusal(
          body?.code === 'requirement_unmet' && body?.requires
            ? t(`automation.requires.${body.requires}`) ||
                t('automation.requires.default') ||
                'This one cannot run for your business yet.'
            : t('automation.install_failed') || 'I could not switch that on. Try again in a moment.'
        );
        return;
      }

      /*
       * And NOT `onAutomate`, which is the older path: it posts the `automate`
       * action, and that writes an `insight_automations` row of its own before
       * marking the insight. One press would leave two standing rules for one
       * job — the collision this codebase has documented three times.
       *
       * So the card shows the handled state from here, and the carousel drops
       * the insight on the dashboard's next refresh, by which time the server
       * has already closed it.
       */
      /*
       * Tell the running-agents card to re-read itself.
       *
       * It loads once on mount, so without this the agent the owner just
       * switched on does not appear until the next page load — and the card
       * that was supposed to show "here is what is now working for you" sits
       * there unchanged, which reads as the install having failed.
       *
       * An event rather than shared state: the two cards are siblings under a
       * dashboard that owns neither, and threading a refresh callback through
       * it would make the advisor card depend on a list it knows nothing about.
       */
      window.dispatchEvent(new CustomEvent('business-os:automation-installed'));

      /* And the dashboard re-reads its insights, so this card goes with it. */
      onAgentInstalled?.();

      setCardState('automated');
      return;
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * AND THE OLDER PATH MUST ALSO BE ABLE TO SAY NO.
     *
     * This announced success whatever came back, exactly as `handleRun` did
     * before its own fix — the comment there records the same lesson.
     *
     * It is not a rare branch. An insight whose `paired_process_id` is null is
     * answered `400 This insight has no process to automate`, and detectors
     * withhold that field on purpose: the revenue-at-risk card drops it on a
     * run where nothing outstanding is an INVOICE, because the chase could
     * not touch an instalment or a quote. On a live account the owner pressed
     * it on a ₪4,600 card, the server refused, and the card said "Done · I'll
     * keep an eye on this for you". Nothing was created: no agent, no standing
     * rule, and the insight was still `new` the next morning.
     * ───────────────────────────────────────────────────────────────────────
     */
      /*
       * ─────────────────────────────────────────────────────────────────────
       * AND IT SAYS SO IN WORDS (A0-R7).
       *
       * The refusal above stopped the false "Done", and then said nothing: the
       * press did nothing visible. While the act stage is paused the server
       * refuses every standing rule (409, nothing written), so this path is not
       * offered then (`canAutomate`) and is checked again here in case a stale
       * page still shows it. Either way the owner reads why nothing happened.
       * ─────────────────────────────────────────────────────────────────────
       */
      const pausedRefusal =
        t('insights.automate.refusedPaused') ||
        'Automatic handling is paused for now, so nothing was set up.';

      if (!standingRulesMayRun()) {
        setInstallRefusal(pausedRefusal);
        return;
      }

      const done = await onAutomate(insight.id, { days_threshold: autoValue });

      if (done === false) {
        setInstallRefusal(
          t('automation.install_failed') || 'I could not switch that on. Try again in a moment.'
        );
        return;
      }

      setCardState('automated');
    } finally {
      installing.current = false;
    }
  }, [insight, autoValue, onAutomate, offeredAgent, cadenceValue, stopAfterValue, onAgentInstalled, t]);

  /**
   * "I got it" — the ending for a card whose work an agent already has.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Two detectors can report the same problem at different altitudes, and the
   * overlap registry keeps both cards on purpose: `cash_ar_overdue` names the
   * four invoices that are late, `cash_revenue_at_risk` names everything
   * outstanding. Switching the agent on from one leaves the other open about
   * work already being handled, and the owner's only way out was to dismiss it
   * — which records "this did not matter" against something that did.
   *
   * `acknowledgeOnly` so the server marks the insight and touches NO agent. A
   * second install would reach `installAutomation`, which reads a re-install of
   * a paused agent as the owner asking for it back and reactivates it. Pressing
   * "I got it" must never un-pause something they deliberately stopped.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const handleAgentCovers = useCallback(async () => {
    if (!insight || !offeredAgent) return;

    const response = await fetch('/api/business-os/automation-agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        automationId: offeredAgent.id,
        insightId: insight.id,
        acknowledgeOnly: true,
      }),
    });

    if (!response.ok) {
      setInstallRefusal(
        t('automation.install_failed') || 'I could not close that. Try again in a moment.'
      );
      return;
    }

    setCardState('automated');
    onAgentInstalled?.();
  }, [insight, offeredAgent, onAgentInstalled, t]);

  // Handle decline automate
  const handleDeclineAutomate = useCallback(() => {
    /*
     * "Keep asking me" after a one-off actually ran ends on that run's result.
     * From an agent offer, nothing ran at all (the primary opens the offer
     * without queuing anything), so the card goes back to its question instead
     * of showing a "Done" for work that never happened (A0-R6).
     */
    setCardState(ranThisCard.current ? 'completed' : 'default');
    onDeclineAutomate();
  }, [onDeclineAutomate]);

  // Handle dismiss
  /*
   * A press the server did not save (500) leaves the card where it is, which
   * is the true state. Without a word the button just seemed to do nothing,
   * so a failure says so (OB-13; wording reused from approved copy).
   */
  const handleDismiss = useCallback(async () => {
    if (!insight) return;
    const ok = await onAction('dismiss', insight.id);
    if (ok === false) toast.error(t('insights.action.failed') || 'That did not save. Please try again.');
  }, [insight, onAction, t]);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * "NOT NOW" MEANS NOT NOW (A0-R10, SA ruling OQ-3).
   *
   * The secondary button has always been labelled "Not now", and it called
   * `handleDismiss`: status `dismissed`, gone for good, under a label that
   * promised a deferral. Snooze existed only in a modal no screen renders.
   *
   * Now it posts the existing `snooze` action for a week, the SA's default.
   * The card leaves the carousel until `snoozed_until` and comes back if the
   * problem is still there. Nothing the learning loop reads is lost: the
   * history row is `snoozed`, and `learnAttention` counts a snooze inside
   * `dismissed` (one snooze rule, A0-R4). "Got it" on a card with nothing to
   * do still dismisses, because there it is a genuine ending.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const handleSnooze = useCallback(async () => {
    if (!insight) return;
    const snoozeUntil = new Date(Date.now() + NOT_NOW_DAYS * 86_400_000).toISOString();
    const ok = await onAction('snooze', insight.id, { snoozeUntil });
    if (ok === false) {
      toast.error(t('insights.action.failed') || 'That did not save. Please try again.');
      return;
    }
    toast.success(t('insights.snoozed') || 'Hidden for a week.');
  }, [insight, onAction, t]);

  // Step automation threshold
  const stepAutoValue = (delta: number) => {
    setAutoValue(Math.max(7, Math.min(45, autoValue + delta * 7)));
  };

  /**
   * Projection copy in the reader's language.
   *
   * The projector runs on the server with no access to the interface language,
   * so it sends a dictionary key and the numbers to fill it, alongside an
   * English rendering. Prefer the key; fall back to the English only when there
   * is no key or the dictionary has no entry — `t` returns the key itself when
   * a string is missing, which would otherwise print `insight.generic.do_nothing`
   * on the card.
   *
   * Without this the panel showed the server's English under a Hebrew heading.
   */
  const renderLine = (
    line: { text: string; key?: string; params?: Record<string, string | number> } | undefined,
    fallback: string | undefined
  ): string => {
    if (line?.key) {
      const translated = t(line.key, line.params);
      if (translated && translated !== line.key) return translated;
    }
    return line?.text || fallback || '';
  };

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHO IS DOING THIS, DRAWN AS A CHAIN RATHER THAN WRITTEN AS A SENTENCE.
   *
   * Three attempts led here, and the first two are worth keeping on the record
   * because each failed for a different reason.
   *
   *   1. One sentence naming both — "<chaser> goes first, then <agent> takes
   *      over". True, and unreadable: the column renders in one colour and in
   *      Hebrew both names are noun phrases, so the eye cannot find where
   *      either ends.
   *
   *   2. One row per actor with a role label beside each name. Legible, and
   *      still only a DESCRIPTION of coverage. An owner looking at it had no
   *      way to tell a claim from a fact, which mattered because one of the
   *      claims was wrong.
   *
   *   3. This. The rail and node from the bookings drawer — 18px node, 2px
   *      line, a dashed empty ring for a step that has not happened — and
   *      under the agent its OWN ROW from the list: what it found, what it
   *      handled, when it runs next. Not "I am handling this" but "found 4
   *      invoices, handled 1, next run 11 Nov 16:25". A receipt rather than a
   *      promise, in the same words the list below uses, so the two surfaces
   *      cannot disagree.
   *
   * The icons carry the one distinction an owner actually needs: a clock for a
   * standing rule that runs on a schedule and has no results of its own, the
   * robot the agent list already wears for something with runs behind it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  type ChainStep = {
    /*
     * `owner` is the end of the hand-off, and it is the step this chain was
     * missing. The chaser and the agent say who is acting; neither could say
     * that some of the work has come BACK — an agent stops at the day the owner
     * set, and anything older is theirs again.
     *
     * On the reporting account: 16 overdue invoices, all 16 presented as the
     * owner's problem. 14 were inside the chaser's window. The two that
     * genuinely needed a person sat at days 61 and 68 — exactly the two past
     * its reach — and nothing on the card said so.
     */
    kind: 'chaser' | 'agent' | 'owner';
    name: string;
    /** 'done' fills the node, 'blocked' warns, 'idle' is the dashed ring. */
    state: 'done' | 'blocked' | 'idle' | 'standing' | 'yours';
    /** The receipt, already in the reader's language. Null for a standing rule. */
    receipt: string | null;
    /** The quiet line under a step with no receipt to show. */
    aside: string | null;
  };

  const chainSteps: ChainStep[] = [];

  if (chaserName && chaserInChain) {
    chainSteps.push({
      kind: 'chaser',
      name: chaserName,
      state: chaserOn ? 'standing' : 'idle',
      receipt: null,
      aside: chaserOn
        ? t('insight.chain.chaser_sends') || 'sends the first reminders'
        : t('insight.chain.chaser_never') || 'not one reminder has gone out',
    });
  }

  if (offeredAgent && agentAlreadyWorking) {
    /*
     * The receipt, built from the agent's own last run.
     *
     * Absent when the host passed no rows, or when the agent has not run yet —
     * and absent is the right answer there. An agent with nothing behind it
     * has nothing to prove, and inventing a line for it would put us back to
     * claiming coverage instead of showing it.
     */
    const outcome = agentRow?.lastOutcome;
    const parts: string[] = [];

    if (outcome && outcome.state !== 'never' && outcome.found !== null) {
      parts.push(
        (t('insight.chain.found') || 'found {n}').replace('{n}', String(outcome.found))
      );
      if (outcome.actedOn !== null) {
        parts.push(
          (sendingBlocked
            ? t('insight.chain.sent_to') || 'sent to {n}'
            : t('insight.chain.handled') || 'handled {n}'
          ).replace('{n}', String(sendingBlocked ? 0 : outcome.actedOn))
        );
      }
    }

    chainSteps.push({
      kind: 'agent',
      name: t(offeredAgent.nameKey),
      state: sendingBlocked ? 'blocked' : outcome?.state === 'ok' ? 'done' : 'idle',
      receipt: parts.length > 0 ? parts.join(' · ') : null,
      aside: sendingBlocked
        ? (t('insight.chain.blocked_by') || 'cannot write to clients until you approve that')
        /* A receipt is better than a promise, and a next run is better than
           nothing. With neither — the agent has never run, or the host passed
           no rows — say what it is FOR, rather than leaving a bare name that
           reads as an unfinished line. */
        : agentRow?.nextRun
          ? (t('insight.chain.next_run') || 'next run: {when}').replace(
              '{when}',
              new Date(agentRow.nextRun).toLocaleString(isRTL ? 'he-IL' : 'en-GB', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })
            )
          : t('insight.projection.agent_on_it') || 'is handling these',
    });
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE SERVER'S OWN ANSWER, WHERE THE CLIENT LOOKUP HAS NONE.
   *
   * The agent step above needs THREE things to line up: the catalogue has to
   * map this detector through `answersDetectors`, the host has to pass
   * `installedAutomationIds`, and the id has to be in it. That is right when
   * all three hold, and silent when any one does not — and on the reporting
   * account roughly half the live detectors have no `answersDetectors` entry
   * at all, so a card an installed agent was genuinely working said nothing.
   *
   * `process_parameters.handled_by` is written by the detection run from
   * `agentCoverage`, the SAME read the ranking uses to demote covered work, so
   * it cannot disagree with the rank. It carries the agent's name already
   * localised, because the run knows the owner's language and the card should
   * not be re-deriving that.
   *
   * A FALLBACK, NOT A SECOND SOURCE. It draws only when the step above did
   * not: two steps for one agent would be the "two senders for one job" shape
   * this product has produced once already. And it carries NO receipt — the
   * server knows an agent covers this, not what its last run found, and a
   * promise dressed as a receipt is what attempt 2 of the chain above failed
   * on.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const handedOff = insight?.process_parameters?.handled_by as
    | { agents?: string[]; covered_to_day?: number | null }
    | undefined;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * "AN AGENT HAS STOPPED" MUST SAY WHICH AGENT, AND WHOSE MOVE IT IS.
   *
   * The detector has always stored each agent's name and reason, and this card
   * never read them: it said "1 agent stopped, it needs you" and nothing else,
   * while the team card showed that same agent green. The owner could not find
   * the agent from either surface.
   *
   * `category` is written by the detector with the classifier the team card
   * uses, so the two agree: `reconnect` and `data` are the owner's to fix,
   * `busy` and `unknown` are ours. A row from before the field existed falls
   * back to "ours" unless its reason asks for a reconnect.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const stoppedAgents =
    insight?.detector_id === 'agents_stopped'
      ? ((insight?.process_parameters?.agents as
          | Array<{ agent_id: string; name: string; reason?: string; category?: string }>
          | undefined) ?? []
        ).map(a => ({
          ...a,
          category: a.category ?? (/reconnect|expired/i.test(a.reason ?? '') ? 'reconnect' : 'unknown'),
        }))
      : [];
  const stoppedOnUsOnly =
    stoppedAgents.length > 0 && stoppedAgents.every(a => a.category !== 'reconnect' && a.category !== 'data');

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * ONE ANSWER TO "IS SOMETHING DOING THIS", READ BY EVERY PART OF THE CARD.
   *
   * The card had three opinions about coverage and they disagreed on screen:
   * the green banner needed `offeredAgent && agentAlreadyWorking` (a
   * client-side catalogue lookup plus a prop), the hand-off rail needed
   * `chainSteps`, and the "if you do nothing" column had no idea either
   * existed — so one card announced "an agent is already handling this" above
   * "this pattern will continue until it is handled".
   *
   * Either source counts. `agentAlreadyWorking` is what the owner pressed;
   * `handedOff` is what the detection run computed from `agentCoverage`, the
   * same read that DEMOTES a covered card. A card ranked as covered must never
   * then tell the owner nobody is on it.
   */
  /* The detection run's names, minus an agent the resolver says cannot act
     (CR4-1): `handled_by` is written without the can-act rules until 5a. */
  const idleAgentName = agentIdleByResolver && offeredAgent ? t(offeredAgent.nameKey) : null;
  const handedOffAgents = (handedOff?.agents ?? []).filter(name => name !== idleAgentName);

  const isBeingHandled = Boolean(
    (agentAlreadyWorking && !agentIdleByResolver) || handedOffAgents.length > 0
  );

  /*
   * What the agent will NOT reach: the items past its stop day. Null when the
   * server could not split this finding, which is not the same as zero — INV-1
   * — so the copy falls back to "the agent keeps working through these"
   * rather than promising there is nothing left over.
   */
  const handoffResidue =
    (insight?.process_parameters?.coverage as { needs_you?: { count?: number } } | undefined)
      ?.needs_you?.count ?? null;

  if (
    !chainSteps.some(step => step.kind === 'agent') &&
    handedOff?.agents &&
    handedOff.agents.length > 0
  ) {
    chainSteps.push({
      kind: 'agent',
      /*
       * Already in the reader's language: `coveringAgentNames` resolves
       * through the same dictionary this component would have used.
       */
      name: handedOff.agents.join(' · '),
      /*
       * `idle`, the dashed ring, not `done`. We know an agent answers this
       * finding; we do not know that it has run. Filling the node would claim
       * a result nobody measured.
       */
      state: 'idle',
      receipt: null,
      aside:
        typeof handedOff.covered_to_day === 'number'
          ? (t('insight.chain.covers_to_day') || 'handles these up to day {day}').replace(
              '{day}',
              String(handedOff.covered_to_day)
            )
          : t('insight.projection.agent_on_it') || 'is handling these',
    });
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHERE THE HAND-OFF ENDS, AND THE WORK COMES BACK.
   *
   * An agent stops at the day the owner set. Anything older is theirs again,
   * and until now the card had no way to say so: it showed all sixteen overdue
   * invoices as the owner's problem while their own chaser was handling
   * fourteen of them, and the two that genuinely needed a person — at days 61
   * and 68, exactly the two past the agent's reach — looked identical to the
   * rest.
   *
   * The figures come from `process_parameters.coverage`, computed server-side
   * by `splitByCoverage` from the owner's OWN `stop_after_days` rather than a
   * constant, which is what lets this say "day 60" and be right about it.
   *
   * ABSENT IS ABSENT. No bands means the server could not split this finding —
   * a rate with no particular invoice behind it, or an invoice read that was
   * truncated — and the step is simply not drawn. An empty "0 need you" would
   * read as "your books are clear", which is the one thing it must never say
   * when we do not know.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const bands = insight?.process_parameters?.coverage as
    | {
        covered_to_day: number | null;
        needs_you: { count: number; by_currency: Array<{ currency: string; amount: number }> };
        being_chased: { count: number };
        past_the_agent: number;
      }
    | undefined;

  if (bands && bands.past_the_agent > 0) {
    /*
     * Money per currency, never added across them. A business may price one
     * client in another currency, and this platform holds no rate it is
     * allowed to convert with.
     */
    const owed = (bands.needs_you.by_currency ?? [])
      .map(line => `${line.currency} ${line.amount.toLocaleString()}`)
      .join(' + ');

    chainSteps.push({
      kind: 'owner',
      name: (t('insight.chain.yours_count') || '{n} need you').replace(
        '{n}',
        String(bands.needs_you.count)
      ),
      state: 'yours',
      receipt: owed || null,
      aside:
        bands.covered_to_day !== null
          ? (t('insight.chain.past_the_agent') || 'past day {day}, where the agent stops').replace(
              '{day}',
              String(bands.covered_to_day)
            )
          : t('insight.chain.nothing_covers') || 'nothing is chasing these',
    });
  }

  /*
   * The rail, lifted from the bookings drawer so the two read as one system.
   *
   * 18px node on a 2px line, the line centred at 9px so it enters and leaves
   * each node on axis, and 32px of gutter — the node plus a thumb of air. A
   * dashed empty ring already means "this has not happened" to anyone who has
   * opened a booking, which is why nothing here needs a legend.
   */
  const NODE_INK: Record<ChainStep['state'], string> = {
    done: '#22C55E',
    blocked: '#EAB308',
    standing: 'var(--v2-text-muted)',
    idle: 'var(--v2-text-muted)',
    /*
     * The owner's own step wears the card's accent, not the warning yellow.
     * Work coming back at the end of a hand-off is their turn, not a fault —
     * and `blocked` already means "the agent cannot act", which is a different
     * thing and must stay distinguishable from it.
     */
    yours: 'var(--v2-primary)',
  };

  const coverageNode =
    chainSteps.length > 0 ? (
      <span
        className="relative flex flex-col"
        style={{
          [isRTL ? 'paddingRight' : 'paddingLeft']: '30px',
          gap: '11px',
        }}
      >
        {/* Behind the nodes, and only drawn where there is a second step to
            reach: a rail under a single node is a line to nowhere. */}
        {chainSteps.length > 1 && (
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              [isRTL ? 'right' : 'left']: '8px',
              top: '10px',
              bottom: '12px',
              width: '2px',
              borderRadius: '2px',
              background: 'var(--v2-border)',
            }}
          />
        )}

        {chainSteps.map(step => (
          <span key={step.kind} className="relative flex flex-col" style={{ gap: '2px', minWidth: 0 }}>
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                [isRTL ? 'right' : 'left']: '-30px',
                top: '2px',
                width: '18px',
                height: '18px',
                borderRadius: '999px',
                border: `2px ${step.state === 'idle' ? 'dashed' : 'solid'} ${NODE_INK[step.state]}`,
                /* The ring stays empty while the step has not happened, and
                   fills once it has. Opaque either way, so the rail appears to
                   pass behind the node rather than through it. */
                background:
                  step.state === 'idle'
                    ? 'transparent'
                    : step.state === 'done'
                      ? 'rgba(34,197,94,0.22)'
                      : step.state === 'blocked'
                        ? 'rgba(234,179,8,0.22)'
                        : 'var(--v2-surface)',
                display: 'grid',
                placeItems: 'center',
                color: NODE_INK[step.state],
              }}
            >
              {step.state === 'idle' ? null : step.kind === 'agent' ? (
                <Bot className="w-2.5 h-2.5" />
              ) : step.kind === 'owner' ? (
                /* A person, because this step is a person. The clock belongs to
                   a standing rule and the robot to the agent; neither of those
                   is who is holding these. */
                <UserRound className="w-2.5 h-2.5" />
              ) : (
                <Clock className="w-2.5 h-2.5" />
              )}
            </span>

            <span className="flex items-center gap-1.5" style={{ flexWrap: 'wrap' }}>
              <span
                style={{
                  fontWeight: step.kind === 'agent' ? 700 : 600,
                  fontSize: step.kind === 'agent' ? '14px' : '13px',
                  color:
                    step.state === 'idle'
                      ? 'var(--v2-text-muted)'
                      : step.kind === 'agent'
                        ? 'var(--v2-text-primary)'
                        : 'var(--v2-text-secondary)',
                }}
              >
                {step.name}
              </span>
              {step.state === 'blocked' && (
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 700,
                    borderRadius: '999px',
                    padding: '1px 7px',
                    background: 'rgba(234,179,8,0.15)',
                    color: '#A16207',
                  }}
                >
                  {t('insight.chain.waiting') || 'waiting'}
                </span>
              )}
            </span>

            {/* The receipt. Its numbers are the point, so they are the only
                thing in this block the eye is meant to stop on. */}
            {step.receipt && (
              <span
                style={{
                  fontSize: '12.5px',
                  color: 'var(--v2-text-secondary)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {step.receipt}
              </span>
            )}
            {step.aside && (
              <span
                style={{
                  fontSize: '12px',
                  color: 'var(--v2-text-muted)',
                  lineHeight: 1.5,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {step.aside}
              </span>
            )}

            {/*
              The one new control.
              `jumpToChaser` opens that chaser on the team card, where its
              switch already exists and already writes the consent column. No
              new write path, and the fix sits one press from the break.
            */}
            {step.kind === 'agent' && sendingBlocked && jumpToChaser !== null && (
              <button
                onClick={() => openChaserOnTeam(jumpToChaser)}
                style={{
                  marginTop: '5px',
                  alignSelf: 'flex-start',
                  fontSize: '12px',
                  fontWeight: 700,
                  borderRadius: '8px',
                  padding: '5px 11px',
                  border: '1px solid rgba(234,179,8,0.45)',
                  background: 'rgba(234,179,8,0.12)',
                  color: '#A16207',
                  cursor: 'pointer',
                }}
              >
                {(t('insight.chain.turn_on') || 'Turn on “{chaser}”').replace('{chaser}', chaserName)}
              </button>
            )}
          </span>
        ))}
      </span>
    ) : null;

  // Build projection columns for BeforeAfterPanel
  const projectionColumns: { left: ProjectionColumn; right: ProjectionColumn } | null =
    effectiveStage === 'setup'
      ? setupContent.projection
      : projection
        ? {
            // These read `doNothing` / `letMeHandleIt`, the field names the
            // projection actually carries. They were snake_case here, so every
            // projection silently fell through to the generic fallback text.
            left: {
              /*
               * ─────────────────────────────────────────────────────────────
               * "IF YOU DO NOTHING" IS FALSE WHEN SOMETHING ELSE IS DOING IT.
               *
               * The owner, pointing at card 5: "this example contradicts
               * itself". It read
               *
               *   אם לא תעשה כלום      9 אנשים לא מתקדמים
               *                        הדפוס הזה יימשך כל עוד לא יטופל
               *   מה שאני עושה בזה     קביעת הפגישה הבאה, מצא 4 · טיפל ב-1
               *                        הרצה הבאה: 15 בדצמ'
               *   ✓                    קביעת הפגישה הבאה כבר מטפל בזה
               *
               * "will continue until it is handled" beside "is being handled,
               * next run the 15th". Both halves came from code that had never
               * heard of the other: the RIGHT column already adapts its label
               * to `agentAlreadyWorking` a few lines below, and the left was
               * never given the same fact. `ImpactProjector` cannot supply it
               * either — it runs server-side off the detector and has never
               * heard of the agent estate.
               *
               * So the heading changes with the truth. With an agent working,
               * doing nothing YOURSELF is not the same as nothing happening,
               * and the honest question is what is left over for the owner.
               * ─────────────────────────────────────────────────────────────
               */
              label: isBeingHandled
                ? t('insight.projection.if_you_leave_it') || 'If you leave it to the agent'
                : t('insight.projection.do_nothing') || 'If you do nothing',
              value: renderLine(projection.doNothing?.summaryLine, projection.doNothing?.summary)
                || `${insight?.affected_count || 0} outstanding`,
              /*
               * ─────────────────────────────────────────────────────────────
               * INV-5, SAID ON THE CARD THAT BORROWS THE MONEY.
               *
               * Three money cards named the same 16 invoices and each showed
               * its own correct total, so an owner reading down the deck and
               * adding up what they were owed reached ₪10,743 against a real
               * ₪4,871. Reported as "many duplicated cards of the same nature".
               *
               * NOT solved by deleting the subset cards. INV-6: a finding the
               * run stops mentioning gets resolved by the next sweep as though
               * the condition were false, and "owed past 60 days" is genuinely
               * different knowledge from "everything outstanding". So all three
               * stay, and the one whose entities are wholly inside another's
               * says so instead of presenting a sibling total.
               *
               * `subset_of` is set only when a card owns NOTHING of its own and
               * everything it holds came from ONE other card — a partial
               * overlap is an intersection, not a nesting, and claiming
               * otherwise would swap one wrong statement for another. See
               * `visible/entityPartition.ts`.
               * ─────────────────────────────────────────────────────────────
               */
              subtext: (() => {
                const partition = insight?.process_parameters?.entity_partition as
                  | { subset_of?: string | null }
                  | undefined;
                /*
                 * THE CONTRADICTION, FIXED AT THE LINE THAT CAUSED IT.
                 *
                 * `projection.doNothing.details` is "this pattern will
                 * continue without intervention". With an agent running, that
                 * is simply untrue, and it sat one column away from that same
                 * agent's next run time. Coverage is the stronger fact, so it
                 * wins the line.
                 */
                if (isBeingHandled) {
                  return handoffResidue !== null && handoffResidue > 0
                    ? (t('insight.projection.residue_is_yours') ||
                        '{n} of them are past the agent and still need you')
                        .replace('{n}', String(handoffResidue))
                    : t('insight.projection.agent_continues') ||
                        'The agent keeps working through these on its schedule';
                }
                const own = renderLine(
                  projection.doNothing?.detailsLine,
                  projection.doNothing?.details
                );
                if (!partition?.subset_of) return own;

                /* The other card's name, through the dictionary both use. */
                const parentKey = `insight.detector.${partition.subset_of}`;
                const parent = t(parentKey);
                const named =
                  parent && parent !== parentKey ? parent : t('insight.partition.another_card');

                /*
                 * ───────────────────────────────────────────────────────────
                 * AN ENTITY STATEMENT, NOT A MONEY STATEMENT. I GOT THIS WRONG.
                 *
                 * This first read "already counted in {card}, not money on top
                 * of it" — a claim about MONEY derived from evidence about
                 * ENTITY IDS. It is false on live data.
                 *
                 * `cash_revenue_at_risk` stores `affectedEntityIds` = the
                 * invoices alone (all the chase can act on) while its
                 * `estimatedImpactUsd` is owed + quoted across invoices,
                 * INSTALMENTS and proposals. On the reporting account that is
                 * ₪8,246.69 = ₪6,946.69 invoices + ₪1,300 instalments, against
                 * `cash_ar_overdue`'s ₪4,871.70 over the very same 16 ids. So
                 * the ₪1,300 genuinely IS money on top, and the two invoice
                 * figures disagree by a further ₪2,075.
                 *
                 * Entity nesting does not imply money nesting, and asserting
                 * it broke INV-2 — a number has to be the thing it is
                 * labelled as. The card now says only what the partition
                 * actually knows: these same records appear on another card.
                 * Why two cards price one invoice differently is a real defect
                 * in the detectors, and it is not this line's job to paper
                 * over it.
                 * ───────────────────────────────────────────────────────────
                 */
                return (
                  t('insight.partition.also_on') || 'these same records also appear on {card}'
                ).replace('{card}', named);
              })(),
            },
            right: {
              /*
               * "IF I HANDLE IT" ONLY WHERE I CAN.
               *
               * ───────────────────────────────────────────────────────────────
               * Thirteen detectors describe something no process can act on,
               * and this column promised the platform would act on every one of
               * them. The refund-rate card is the clearest: its advice is "have
               * a conversation with the clients who asked for their money back"
               * — a phone call, by a person — printed under a heading saying
               * the platform would handle it, with no button anywhere on the
               * card because `canRun` had correctly decided there was nothing
               * to press.
               *
               * So the card contradicted itself twice over: it offered to do
               * the work, gave no way to accept, and the work was never ours to
               * do. The advice is good; the heading was the lie.
               * ───────────────────────────────────────────────────────────────
               */
              /*
               * AND PRESENT TENSE WHERE IT IS ALREADY HAPPENING.
               *
               * The VALUE below already switches to "I'm already handling
               * these" when the agent is installed, with that reasoning
               * recorded on it. The heading did not, so the card read "If I
               * handle it / I'm already handling these": a condition placed
               * over something already true, asking the owner to decide a
               * thing they decided days ago.
               */
              label: canRun
                ? agentAlreadyWorking
                  ? t('insight.projection.handling_it') || 'What I am doing about it'
                  : t('insight.projection.handle_it') || 'If I handle it'
                : t('insight.projection.what_to_do') || 'What to do about it',
              /*
               * ───────────────────────────────────────────────────────────────
               * WHERE AN AGENT IS WHAT THE BUTTON INSTALLS, SAY THAT.
               *
               * The projector writes "I chase all 4 today", which described the
               * one-off: queue these items, a cron sends them within the hour.
               * The button no longer does that. It installs an agent that runs
               * on the cadence the owner is about to choose, so "today" is
               * wrong on both counts — not today, and not just these four.
               *
               * The projector cannot know this: it runs server-side off the
               * detector and has never heard of the catalogue. The card has
               * `offeredAgent` in its hand, so the override belongs here.
               *
               * Insights we ship no agent for keep the projector's line, which
               * is still exactly true for them.
               * ───────────────────────────────────────────────────────────────
               */
              /*
                The rows above, where we know who is doing the work. They name
                the chaser and the agent and mark either one that is switched
                off, which the single green sentence could not do.

                Falls through to the server's own line for every insight we
                ship no automation for — that line is still exactly true for
                them.
              */
              value: coverageNode
                || (offeredAgent && !agentAlreadyWorking
                  ? t('insight.projection.agent_takes_over')
                  : '')
                || renderLine(projection.letMeHandleIt?.summaryLine, projection.letMeHandleIt?.summary)
                || `~${formatCurrency(insight?.estimated_impact_usd || 0, {
                  showFree: false,
                  /*
                   * The FALLBACK label only — the line above is written by the
                   * server, which already formats money in the business's own
                   * currency (`formatMoney` in InsightRepository). This runs
                   * when no summary line came back, and without an override it
                   * would wear whatever symbol this browser is set to.
                   */
                  currencyOverride: (currency ?? undefined) as CurrencyCode | undefined,
                })} recovered`,
              /* The agent's own sentence underneath, so the column says what it
                 will watch as well as that somebody is now watching. */
              subtext: offeredAgent
                ? t(offeredAgent.watchesKey)
                : renderLine(projection.letMeHandleIt?.detailsLine, projection.letMeHandleIt?.details),
            },
          }
        : null;

  /**
   * What this looks like for HER, from figures the detection carries.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `process_parameters.learned` is written by the detection run from the
   * `learned` face of the business snapshot, and holds NUMBERS ONLY. The
   * sentences are authored copy in the three dictionaries, taking those
   * numbers as parameters — so no explanatory string reaches an owner from a
   * model, which is the rule this module's guards exist to hold.
   *
   * Every line is her own history. There is no industry figure on this
   * platform and none is invented, so a missing comparison produces no line
   * rather than a hedge.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE DENOMINATOR, WHICH STANDS IN FOR A BASELINE THE CARD DOES NOT HAVE.
   *
   * 142 of 145 live insights carry no `baseline_value`, measured 2026-12-06,
   * and zero on every account checked that day. So for nearly every card there
   * is no "up from" to be had, and the only honest way to say where she stands
   * is the population the finding was drawn from: 16 overdue out of the 24
   * invoices she is waiting on.
   *
   * ⚠️ IT RENDERS ONLY IF THE NOUN IS TRANSLATED. `t()` returns the KEY when a
   * key is missing, so an unknown unit would print
   * `insight.denominator.unpaid_invoice` to an owner — a raw identifier, and an
   * INV-4 breach in any language. A unit with no authored sentence produces no
   * line, which is the same rule the learned lines follow: silence beats a
   * sentence nobody wrote.
   *
   * The unit names the POPULATION (`unpaid_invoice`), not the entity, because
   * the share is only true of the set it was counted over.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const denominatorLine: string | null = (() => {
    const params = insight?.process_parameters as
      | { sample_size?: unknown; sample_unit?: unknown }
      | undefined;

    const total = params?.sample_size;
    const unit = params?.sample_unit;
    const affected = insight?.affected_count;

    if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) return null;
    if (typeof unit !== 'string' || unit.length === 0) return null;
    if (typeof affected !== 'number' || affected <= 0) return null;
    /* A share of more than one would read as a bug, and would be one. */
    if (affected > total) return null;

    /*
     * ALL OF THEM IS ITS OWN SENTENCE.
     *
     * Measured on live data: two of four accounts have every unpaid invoice
     * overdue, so "5 of the 5 invoices you are waiting on" is the COMMON case,
     * not an edge. It is true and it is the sharpest thing on the card, and it
     * also reads like a bug — the same way "paid 0 days after you raise them"
     * did before the same-day wording was written for it. So the whole-share
     * case gets copy that is unmistakably deliberate.
     */
    const key = `insight.denominator.${unit}${affected === total ? '_all' : ''}`;
    const text = t(key, { affected, total });

    /* No authored sentence for this unit: say nothing rather than print a key. */
    if (!text || text === key) return null;

    return text;
  })();

  const learnedLines: string[] = (() => {
    const learned = insight?.process_parameters?.learned as
      | {
          againstYourNormal?: {
            unit?: string;
            periodType?: string;
            normal?: number;
            now?: number;
            readings?: number;
            deviations?: number | null;
            side?: string;
          };
          yourCycle?: { hop?: string; medianDays?: number; journeys?: number };
          yourServices?: Array<{
            name?: string;
            bookings?: number;
            completed?: number;
            completionPercent?: number | null;
          }>;
          metricsNeverSeen?: { never?: number; watched?: number };
        }
      | undefined;

    if (!learned) return [];

    /**
     * A figure rendered as what it IS (INV-2).
     *
     * The unit travels on the fact precisely so this does not have to guess
     * money from a key's namespace. A count wearing a currency symbol is the
     * `₪0` defect in different clothes.
     */
    const figure = (value: number, unit: string | undefined): string => {
      if (unit === 'usd') {
        return formatCurrency(value, {
          showFree: false,
          currencyOverride: (currency ?? undefined) as CurrencyCode | undefined,
        });
      }
      if (unit === 'percentage') return `${Math.round(value * 10) / 10}%`;
      return String(Math.round(value * 10) / 10);
    };

    const lines: string[] = [];
    const normal = learned.againstYourNormal;

    if (
      normal &&
      typeof normal.now === 'number' &&
      typeof normal.normal === 'number' &&
      typeof normal.readings === 'number'
    ) {
      /*
       * The period is in the KEY, not a parameter: `t()` substitutes
       * parameters without translating them, so "a day" passed in would reach
       * a Hebrew card in English. The same reason `ImpactProjector` bakes its
       * period into its keys.
       */
      const key =
        normal.side === 'at'
          ? 'insight.learned.normal_at'
          : `insight.learned.normal_${normal.side === 'below' ? 'below' : 'above'}_${
              normal.periodType ?? 'daily'
            }`;

      const copy = t(key);
      if (copy && copy !== key) {
        lines.push(
          copy
            .replace('{now}', figure(normal.now, normal.unit))
            .replace('{normal}', figure(normal.normal, normal.unit))
            .replace('{readings}', String(normal.readings))
        );
      }

      /*
       * Whether it is unusual FOR HER, and only when her own spread makes that
       * answerable. A zero deviation means every reading was identical, which
       * `teachingFacts` reports as null rather than dividing by it.
       */
      if (typeof normal.deviations === 'number') {
        const unusual = Math.abs(normal.deviations) >= 1.5;
        const verdictKey = unusual
          ? 'insight.learned.unusual_for_you'
          : 'insight.learned.usual_for_you';
        const verdict = t(verdictKey);
        if (verdict && verdict !== verdictKey) lines.push(verdict);
      }
    }

    const cycle = learned.yourCycle;
    if (cycle?.hop && typeof cycle.medianDays === 'number' && typeof cycle.journeys === 'number') {
      /*
       * THE SAME-DAY CASE HAS ITS OWN WORDING.
       *
       * A median of 0 is a real measurement — on the reporting account
       * invoices are settled the day they are raised, over 29 of them — and
       * "paid 0 days after you raise them" reads as a bug rather than a fact.
       * It is also the sharpest line an overdue card can carry: usually the
       * same day, and these have been sitting. The flat "0 days" version read
       * as a contradiction of the very card it sat on.
       */
      const sameDay = cycle.medianDays < 1;
      const key = `insight.learned.cycle.${cycle.hop}${sameDay ? '_same_day' : ''}`;
      const copy = t(key);
      if (copy && copy !== key) {
        lines.push(
          copy
            .replace('{days}', String(cycle.medianDays))
            .replace('{journeys}', String(cycle.journeys))
        );
      }
    }

    for (const service of learned.yourServices ?? []) {
      if (
        !service.name ||
        typeof service.bookings !== 'number' ||
        typeof service.completed !== 'number' ||
        typeof service.completionPercent !== 'number'
      ) {
        continue;
      }
      const copy = t('insight.learned.service_line');
      if (!copy || copy === 'insight.learned.service_line') break;
      lines.push(
        copy
          .replace('{name}', service.name)
          .replace('{bookings}', String(service.bookings))
          .replace('{completed}', String(service.completed))
          .replace('{percent}', String(service.completionPercent))
      );
    }

    const never = learned.metricsNeverSeen;
    /*
       Only when there is no comparison above it. On its own it explains why
       this card has nothing to measure against; underneath a comparison it
       would undercut the figure it just gave.
    */
    if (
      lines.length === 0 &&
      typeof never?.never === 'number' &&
      typeof never?.watched === 'number'
    ) {
      const copy = t('insight.learned.never_seen');
      if (copy && copy !== 'insight.learned.never_seen') {
        lines.push(
          copy.replace('{never}', String(never.never)).replace('{watched}', String(never.watched))
        );
      }
    }

    return lines;
  })();

  const eyebrow = getEyebrowText();
  const seenText = getSeenText();

  /**
   * Left and right step through the pages.
   *
   * The keys are read as screen directions, not as back and forward: in Hebrew
   * the card is laid out right-to-left, so the left key moves the way the eye
   * expects it to on that screen, which is onward. Anyone who has ever used an
   * arrow key on a carousel expects the key to follow the layout.
   *
   * Nothing is intercepted while the reader is typing. There is no text input
   * on this card today, and there is no reason for a future one to lose its
   * cursor keys to a pager.
   */
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;

      const forward = isRTL ? event.key === 'ArrowLeft' : event.key === 'ArrowRight';
      const next = forward ? currentIndex + 1 : currentIndex - 1;

      if (next < 0 || next >= totalPages) return;

      event.preventDefault();
      onIndexChange(next);
    },
    [currentIndex, totalPages, isRTL, onIndexChange]
  );

  // CSS Reference from mockup:
  // .adv{background:var(--card);border:1px solid var(--line);border-radius:22px;box-shadow:0 26px 60px -32px rgba(20,26,44,.3);overflow:hidden;margin-bottom:16px}
  // .adv-in{padding:20px 22px}
  // .adv-top{display:flex;align-items:center;gap:11px;margin-bottom:12px}
  // .adv-orb{width:30px;height:30px;border-radius:50%;background:var(--aurora);flex:none;box-shadow:0 0 0 5px rgba(249,115,22,.12)}
  // .adv-ey{font-size:12.5px;font-weight:600;color:var(--violet)}
  // .adv-ey small{display:block;font-weight:400;color:var(--muted);font-size:11.5px}
  // .adv-vt{margin-left:auto;font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;background:#F1F3F8;color:var(--muted);padding:5px 11px;border-radius:20px;white-space:nowrap}
  // .adv-h{font-family:var(--display);font-size:clamp(19px,2.6vw,23px);font-weight:600;letter-spacing:-.025em;margin-bottom:7px;line-height:1.25}
  // .adv-p{font-size:14.5px;color:var(--muted);max-width:46rem}

  return (
    <div
      className="adv"
      /*
       * Arrow keys move between pages.
       *
       * `role="group"` with a name, rather than a listbox or a tablist: this is
       * a set of cards shown one at a time, not a set of options being chosen
       * between, and announcing it as a chooser would promise a screen reader
       * something the card does not do.
       *
       * `tabIndex={-1}` makes the container focusable by script and click but
       * keeps it out of the tab order, so nobody tabbing through the dashboard
       * lands on a whole card before reaching its buttons.
       */
      role={totalPages > 1 ? 'group' : undefined}
      aria-roledescription={totalPages > 1 ? t('insight.nav.carousel') || 'Carousel' : undefined}
      aria-label={totalPages > 1 ? t('insight.nav.position', { current: currentIndex + 1, total: totalPages }) : undefined}
      tabIndex={totalPages > 1 ? -1 : undefined}
      onKeyDown={totalPages > 1 ? handleKeyDown : undefined}
      style={{
        direction: isRTL ? 'rtl' : 'ltr',
        background: 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        borderRadius: '22px',
        boxShadow: '0 26px 60px -32px rgba(20,26,44,0.3)',
        overflow: 'hidden',
        marginBottom: '16px',
      }}
    >
      {/* Main content area: .adv-in */}
      <div className="adv-in" style={{ padding: '20px 22px' }}>
        {/*
          The one-time quiet question (B-5), above the next card: the card the
          press was about has already left the carousel.
        */}
        {quietPrompt && onQuietAnswer && onQuietClose && (
          <QuietQuestion
            key={quietPrompt.insightId}
            insightId={quietPrompt.insightId}
            onAnswer={onQuietAnswer}
            onClose={onQuietClose}
          />
        )}
        {/* Top row: .adv-top */}
        <div
          className="adv-top"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '11px',
            marginBottom: '12px',
            /*
             * Wrap rather than overflow.
             *
             * This row carries the orb, the eyebrow, the category badge and now
             * the pager with two arrows either side. On a narrow phone that is
             * more than fits, and the pager is the part that would have been
             * pushed off the edge — the control the reader is least likely to
             * already know about. Wrapping costs a line only when the
             * alternative was losing it.
             */
            flexWrap: 'wrap',
            rowGap: '8px',
          }}
        >
          {/*
            ───────────────────────────────────────────────────────────────────
            THE ADVISOR'S MARK, AND IT SAYS WHAT IT IS.

            This was a plain gradient circle. It read as a decoration or an
            avatar placeholder — a coloured dot beside "your advisor noticed",
            which told a reader nothing about where the noticing came from.

            `Bot` is the mark, and it is the same glyph the agents card and the
            bookings tab use. Those two mean "a machine did this without a
            person", and the advisor is the same machine speaking before it
            does anything — so one glyph across all three reads as one worker
            rather than three unrelated features.

            The orange stays. The accent is the advisor's identity and this is
            not a control — see the button guard for where the line falls.
            ───────────────────────────────────────────────────────────────────
          */}
          <span
            className="adv-orb"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '9px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              /* The tint rather than the solid fill: a 30px block of saturated
                 orange beside orange text is two loud things in one line. */
              background: 'rgba(249,115,22,0.14)',
              color: '#F97316',
              flexShrink: 0,
            }}
          >
            <Bot className="w-4 h-4" strokeWidth={2.25} />
          </span>

          {/* Eyebrow text: .adv-ey */}
          <span
            className="adv-ey"
            style={{
              fontSize: '12.5px',
              fontWeight: 600,
              color: '#F97316',
              fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
            }}
          >
            {eyebrow.main}
            {eyebrow.sub && (
              <small
                style={{
                  display: 'block',
                  fontWeight: 400,
                  color: 'var(--v2-text-secondary)',
                  fontSize: '11.5px',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {eyebrow.sub}
              </small>
            )}
          </span>

          {/* Category badge: .adv-vt */}
          <span
            className="adv-vt"
            style={{
              marginLeft: isRTL ? undefined : 'auto',
              marginRight: isRTL ? 'auto' : undefined,
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              background: 'var(--v2-bg)',
              color: 'var(--v2-text-secondary)',
              padding: '5px 11px',
              borderRadius: '20px',
              whiteSpace: 'nowrap',
              fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
            }}
          >
            {getCategoryLabel()}
          </span>

          {/* Which of several insights this is, and a way to reach the others.
              The card only ever shows one at a time, so without this the rest
              are invisible — the parent has always tracked the index and passed
              onIndexChange; nothing rendered a control for it. */}
          {totalPages > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 500,
                  color: 'var(--v2-text-secondary)',
                  whiteSpace: 'nowrap',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {t('insight.nav.position', { current: currentIndex + 1, total: totalPages })}
              </span>
              {/*
                An arrow either side of the dots.

                The dots alone said how many there were without saying that
                anything could be done about it — they read as a progress
                indicator, which is what people took them for. An arrow is the
                one control everyone already knows means "there is another one
                that way", and at the first page the forward arrow is the only
                lit thing in the row, which is the signal that was missing.

                Disabled at the ends rather than wrapping, so the extent is
                legible: a dimmed back arrow on page one says this is the
                beginning, where wrapping would just move without explaining.
              */}
              <PagerArrow
                direction="back"
                isRTL={isRTL}
                disabled={currentIndex === 0}
                label={t('insight.nav.prev') || 'Previous'}
                onClick={() => onIndexChange(currentIndex - 1)}
              />

              {/* Gap lives in the buttons' padding now, so the space between
                  dots is part of a hit area rather than a dead zone. */}
              <InsightPagerStyles />
              <div className="ins-pager-dots" style={{ display: 'flex', gap: 0 }}>
                {Array.from({ length: totalPages }, (_, i) => (
                  <button
                    key={i}
                    onClick={() => onIndexChange(i)}
                    aria-label={t('insight.nav.goTo', { number: i + 1 })}
                    aria-current={i === currentIndex}
                    style={{
                      /*
                       * The button is the hit area; the dot inside it is the
                       * picture. They used to be the same element, which made
                       * the control for changing page a 6-pixel square — small
                       * enough that missing it reads as the card being stuck
                       * rather than as a missed tap. The dot is unchanged; what
                       * changed is how much of the space around it responds.
                       */
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      height: '22px',
                      padding: '0 4px',
                      border: 'none',
                      background: 'transparent',
                      cursor: i === currentIndex ? 'default' : 'pointer',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        // The active one is a stadium rather than a bigger dot:
                        // size alone is hard to read at 6px, length is not.
                        width: i === currentIndex ? '14px' : '6px',
                        height: '6px',
                        borderRadius: i === currentIndex ? '4px' : '50%',
                        // Inactive dots ride the theme's border colour; the
                        // fixed light grey was near-white on a dark card.
                        /* The advisor's accent, deliberately. The carousel is
                           chrome rather than an action: the dots and the arrows
                           say where you are in the card, and the platform's
                           button colour belongs to things that DO something. */
                        background: i === currentIndex ? '#F97316' : 'var(--v2-border)',
                        transition: 'width 0.2s, background 0.2s',
                      }}
                    />
                  </button>
                ))}
              </div>

              <PagerArrow
                direction="forward"
                isRTL={isRTL}
                disabled={currentIndex >= totalPages - 1}
                label={t('insight.nav.next') || 'Next'}
                onClick={() => onIndexChange(currentIndex + 1)}
              />
            </div>
          )}
        </div>

        {/*
          * ALREADY SORTED, SAID WHERE IT IS READ.
          *
          * A resolved insight rides the carousel for a day so the owner sees
          * what happened to something they were told about. Until now the only
          * sign of that was the secondary button reading "Got it" instead of
          * "Not now" — the headline and the body rendered identically to a live
          * problem.
          *
          * So "1 contact stuck in your pipeline" looked exactly the same
          * whether somebody was stuck right now or had been unstuck yesterday.
          * An owner read it as current, went looking at the pipeline diagram,
          * found nothing marked, and concluded the dashboard was broken. That
          * is the report this fixes.
          *
          * A chip rather than a tense change: the stored title is written by
          * the detector in the owner's language and is not ours to rewrite
          * here.
          */}
        {/* Shown for BOTH, because the two are different facts the owner needs:
            one says they dealt with it, the other that it stopped being
            reported. Previously an `acted` insight carried no badge at all,
            so the one case where "handled" was true was the one case that did
            not say so. */}
        {(isResolved || wasHandled) && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              marginBottom: '8px',
              padding: '3px 9px',
              borderRadius: '999px',
              fontSize: '11.5px',
              fontWeight: 600,
              letterSpacing: '0.02em',
              color: 'var(--v2-success-text, #065F46)',
              background: 'var(--v2-success-bg, #ECFDF5)',
              border: '1px solid var(--v2-success-border, #BBF7D0)',
              fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
            }}
          >
            <svg
              viewBox="0 0 24 24"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
            {/*
              "HANDLED" AND "CLOSED" ARE NOT THE SAME CLAIM.

              ─────────────────────────────────────────────────────────────────
              This badge said "already handled" for anything `resolved`, and
              `resolved` is written by the nightly sweep when a detector stops
              reporting — not by the owner doing anything. `acted` is the status
              that means they pressed the button, and it was never read here.

              So an insight nobody had touched announced itself as handled, and
              the owner could not tell from the card whether they had acted on
              it. On the reporting account exactly that happened: a card for
              four overdue invoices read "already handled" with `acted_at` null,
              while the one they HAD acted on three days earlier — which really
              did queue and send three reminders — carried no badge at all.

              `automated` counts as handled too: a standing rule is the owner
              deciding, once, that this is taken care of from now on.
              ─────────────────────────────────────────────────────────────────
            */}
            {closedState.badge}
          </div>
        )}

        {/* Headline: .adv-h */}
        <div
          className="adv-h"
          style={{
            fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
            fontSize: 'clamp(19px, 2.6vw, 23px)',
            fontWeight: 600,
            letterSpacing: '-0.025em',
            marginBottom: '7px',
            lineHeight: 1.25,
            /*
             * Softened, not greyed out. A resolved insight is still worth
             * reading — it is the record of something that got dealt with — so
             * it must not look disabled, only settled.
             */
            color: isResolved ? 'var(--v2-text-secondary)' : 'var(--v2-text-primary)',
          }}
        >
          {displayTitle}
        </div>

        {/*
          WHEN THIS WAS COUNTED (Advisor Freshness F-1).

          Every figure on the card is a snapshot of the last count, and the
          owner moved a lead and watched "12" stay 12 with nothing saying the
          12 was from 05:30. Open cards only: a closed card has its own line,
          and a row without a stamp shows nothing rather than an invented time.
        */}
        {!isResolved && !wasHandled && typeof insight?.detected_at === 'string' && insight.detected_at && (
          <CountedAtLine detectedAt={insight.detected_at} />
        )}

        {/*
          ─────────────────────────────────────────────────────────────────────
          IS THIS BEING HANDLED, OR IS IT MINE? ON EVERY CARD, BEFORE ANYTHING
          ELSE.

          The owner's words: "I asked for each insight card to show which agent
          or chaser is taking care of this. How do you expect the user to
          understand if the issue is being handled or the user needs to take
          action?"

          The answer existed and was unreadable. `coverageNode` renders the
          hand-off as a rail of nodes, but it sits as the VALUE OF THE RIGHT
          COLUMN inside the two-column "if you do nothing / if I handle it"
          block, two thirds down the card, typographically equal to everything
          around it — and it draws nothing at all unless the chain has steps,
          which is most cards. So a card an agent was working looked exactly
          like a card nobody was touching.

          This is one line, directly under the title, on EVERY card, and it
          only ever answers that one question. The rail below keeps the detail;
          this is the verdict.

          THREE STATES, AND THE THIRD IS THE POINT. "Nothing is handling this"
          has to be said out loud. `gaps/coverage.ts` is explicit that silence
          about a hand-off is the worst outcome the module can produce, because
          nobody ever discovers it — and an owner who cannot tell "no agent
          exists" from "we did not check" will assume the robot has it.

          It reads from `process_parameters`, written server-side by the
          detection run from the same `agentCoverage` read the RANKING uses, so
          the badge and the card's position cannot contradict each other. The
          split counts come from the money bands where they exist.
          ─────────────────────────────────────────────────────────────────────
        */}
        {!isResolved && (() => {
          const bands = insight?.process_parameters?.coverage as
            | { needs_you?: { count?: number }; being_chased?: { count?: number } }
            | undefined;
          /* Without an agent the resolver says cannot act (CR4-1). */
          const agents = handedOffAgents;
          /*
           * The name, with the installed agent as a fallback.
           *
           * `handled_by` is written by the detection run, and a row the owner
           * moved to `automated` is not rewritten by it — so a card the owner
           * personally handed to an agent had no name to show and would have
           * rendered "מטופל על ידי " with nothing after it. `offeredAgent`
           * plus `agentAlreadyWorking` is exactly the fact the banner already
           * trusts for that case.
           */
          const who =
            agents.length > 0
              ? agents.join(' · ')
              : agentAlreadyWorking && offeredAgent && !agentIdleByResolver
                ? t(offeredAgent.nameKey)
                : '';

          const chased = bands?.being_chased?.count ?? null;
          const yours = bands?.needs_you?.count ?? null;

          /* Partly handled: the only state that needs two numbers. */
          const isSplit =
            agents.length > 0 && typeof chased === 'number' && typeof yours === 'number' && yours > 0;

          const handled = who !== '';

          /*
           * WHEN NOBODY HAS IT, SAY WHO COULD.
           *
           * The owner, on the cold-leads card: "who covers this? which
           * agent?" — and "אף אחד לא מטפל בזה. זה דורש אותך." gave them
           * nowhere to go. The card already KNEW: its right column was
           * rendering `follow_up_new_enquiries`'s own `watches` string
           * ("אנשים שפנו ולא קבעו פגישה") and its button would have installed
           * that agent. It simply never said the agent's name.
           *
           * `offeredAgent` is the same lookup the install button uses, so the
           * name here and the thing the button installs cannot differ.
           */
          const couldHandle =
            !handled && offeredAgent ? t(offeredAgent.nameKey) : '';

          /*
           * ───────────────────────────────────────────────────────────────
           * THE CHASER DECIDES WHETHER THE AGENT SENDS ANYTHING.
           *
           * The owner: "what about the chaser? is it relevant for this card?
           * you just added the agent but the user does not know who chases or
           * chased or will chase it."
           *
           * Right, and the omission was dangerous rather than merely thin.
           * `chase_invoices_enabled` GATES `sendInvoiceChase`: with it off the
           * agent is installed, scheduled, and sends nothing. A line reading
           * "מטופל על ידי גבייה של חשבוניות באיחור" would then be false in the
           * way that matters most — the owner stops worrying about work that
           * is not happening.
           *
           * `sendingBlocked` is already computed for the banner, and it is
           * deliberately narrow: only `pairedAgentRelation: 'gates'` counts,
           * because sharing a subject is not gating. Two automations merely
           * touching the same records are not a sequence.
           *
           * Where the chaser genuinely IS the first half, both are named in
           * order, because "who will chase this" is answered by the pair and
           * not by either one alone.
           */
          const chaserGates = chaserInChain && Boolean(chaserName);

          const text = stoppedAgents.length > 0
            ? stoppedOnUsOnly
              ? t('insight.status.on_us') || 'This one is on us. We are fixing it.'
              : t('insight.status.yours') || 'Nothing is handling this. It needs you.'
            : sendingBlocked
            ? (t('insight.status.blocked') ||
                '{who} is installed, but {chaser} is off, so nothing is being sent')
                .replace('{who}', who || (offeredAgent ? t(offeredAgent.nameKey) : ''))
                .replace('{chaser}', chaserName)
            : handled && chaserGates && chaserOn
              ? (t('insight.status.chaser_then_agent') ||
                  '{chaser} goes first, then {who} takes over')
                  .replace('{chaser}', chaserName)
                  .replace('{who}', who)
            : isSplit
            ? (t('insight.status.split') || '{who} is handling {chased}, {yours} need you')
                .replace('{who}', who)
                .replace('{chased}', String(chased))
                .replace('{yours}', String(yours))
            : handled
              ? (t('insight.status.handled') || 'Being handled by {who}').replace('{who}', who)
              : couldHandle
                ? (t('insight.status.could_handle') ||
                    'Nobody is handling this yet. {who} can take it.').replace('{who}', couldHandle)
                : t('insight.status.yours') || 'Nothing is handling this. It needs you.';

          /*
           * Amber for a split, because half-done is the state most likely to
           * be misread as done. Green only when nothing is left over, and the
           * card's own accent when it is entirely the owner's.
           */
          /*
           * Amber for anything half-true, and `sendingBlocked` is the most
           * dangerous of those: green beside "installed but sending nothing"
           * is how an owner stops worrying about work that is not happening.
           */
          const ink = stoppedOnUsOnly
            ? 'var(--v2-text-secondary)'
            : sendingBlocked || isSplit
            ? '#EAB308'
            : handled
              ? '#22C55E'
              : 'var(--v2-primary)';

          return (
            <div
              className="flex items-center gap-2"
              style={{ marginBottom: '9px' }}
              /* One sentence for a screen reader, since the dot carries no text. */
              aria-label={text}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  background: ink,
                  flexShrink: 0,
                }}
              />
              <span
                className="text-xs font-medium"
                style={{ color: ink, lineHeight: 1.4 }}
              >
                {text}
              </span>
            </div>
          );
        })()}

        {/*
          ─────────────────────────────────────────────────────────────────────
          WHAT HAPPENED LAST TIME, BEFORE THE SAME ADVICE IS GIVEN AGAIN.

          The platform has been measuring this all along. On the reporting
          account `cash_ar_overdue` was acted on twice and the figure WORSENED
          both times, and the card went on offering the same chase as though
          neither attempt had happened. An advisor that cannot remember what
          its own advice did is a report.

          Shown for `worsened` and `unchanged` only. "It improved" is pleasant
          and changes nothing about what to do next; the two that matter are
          the ones that should make an owner pause before doing it a third
          time. Deliberately a quiet line, not a warning banner: this is
          context for a decision, not a reason to refuse one.
          ─────────────────────────────────────────────────────────────────────
        */}
        {!isResolved && insight?.lastOutcome && insight.lastOutcome.verdict !== 'improved' && (
          <div
            className="flex items-center gap-2 text-xs"
            style={{ marginBottom: '9px', color: 'var(--v2-text-muted)' }}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span style={{ lineHeight: 1.45 }}>
              {(insight.lastOutcome.verdict === 'worsened'
                ? t('insight.last_time.worsened') ||
                  'Last time you acted on this, it got worse over the next {days} days'
                : t('insight.last_time.unchanged') ||
                  'Last time you acted on this, nothing changed over the next {days} days'
              ).replace('{days}', String(insight.lastOutcome.horizonDays))}
            </span>
          </div>
        )}

        {/*
          ─────────────────────────────────────────────────────────────────────
          WHAT THIS ONE CARD IS MADE OF.

          These were separate cards until today, each with its own total, and
          the owner could not tell which number was theirs: "few cards on the
          same issue separated". They are slices of this card's finding, so
          they belong inside it.

          Titles only, verbatim from the rows. Each already states its own
          count and amount in the owner's language, and re-deriving a figure
          here would be a second place for one to go wrong.
          ─────────────────────────────────────────────────────────────────────
        */}
        {!isResolved && (insight?.parts?.length ?? 0) > 0 && (
          <div
            style={{
              marginBottom: '9px',
              paddingInlineStart: '11px',
              borderInlineStart: '2px solid var(--v2-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
            }}
          >
            <div
              className="text-xs"
              style={{ color: 'var(--v2-text-muted)', marginBottom: '1px' }}
            >
              {t('insight.parts.of_which') || 'Of which'}
            </div>
            {insight!.parts!.map(part => (
              <div
                key={part.id}
                className="text-xs"
                style={{ color: 'var(--v2-text-secondary)', lineHeight: 1.45 }}
              >
                {part.title || t(`insight.detector.${part.detector_id}`)}
              </div>
            ))}
          </div>
        )}

        {/*
          WHAT THIS LOOKS LIKE FOR HER.
          ─────────────────────────────────────────────────────────────────────
          The first thing on this platform that tells an owner where a figure
          sits against her OWN history. Everything here comes from
          `process_parameters.learned`, written by the detection run from the
          `learned` face of the business snapshot — FIGURES ONLY, with the
          sentence authored in the three dictionaries. No explanatory string
          reaches an owner from a model.

          Her own past is the only yardstick. There is no industry figure on
          this platform and none is invented, so where she has too little
          history the section is simply absent rather than filled with a
          comparison the data does not support.
          ─────────────────────────────────────────────────────────────────────
        */}
        {!isResolved && denominatorLine && (
          <p
            className="text-[13px] leading-[1.5] text-[var(--v2-text-secondary)]"
            style={{ marginTop: '10px' }}
          >
            {denominatorLine}
          </p>
        )}

        {!isResolved && learnedLines.length > 0 && (
          <div
            style={{
              marginBottom: '9px',
              paddingInlineStart: '11px',
              borderInlineStart: '2px solid var(--v2-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
            }}
          >
            <div
              className="text-xs"
              style={{ color: 'var(--v2-text-muted)', marginBottom: '1px' }}
            >
              {t('insight.learned.heading') || 'What this looks like for you'}
            </div>
            {learnedLines.map((line, index) => (
              <div
                key={index}
                className="text-xs"
                style={{ color: 'var(--v2-text-secondary)', lineHeight: 1.45 }}
              >
                {line}
              </div>
            ))}
          </div>
        )}

        {/*
          Description — AND NOT THE PROBLEM AGAIN ONCE THE CARD IS CLOSED.

          ───────────────────────────────────────────────────────────────────
          This rendered the detector's own problem statement in every state, so
          a closed card carried a badge saying it was over directly above a
          paragraph insisting it was not: "sorted itself out" on top of "you
          have 4 unpaid invoices totalling ₪1,300". Whatever the badge was
          reworded to, the two halves went on contradicting each other, because
          only one of them had been told the card was finished.

          The title stays — it is how the owner knows WHICH card this is — and
          the body becomes a line about the state instead. Deliberately a plain
          statement and nothing more: what was actually SENT lives in the action
          queue, not on this row, and some of those rows end `skipped`, so a
          card promising delivery from here would be the next thing to be wrong.
          ───────────────────────────────────────────────────────────────────
        */}
        {isResolved || wasHandled ? (
          <div
            className="adv-p"
            style={{
              fontSize: '14.5px',
              color: 'var(--v2-text-muted)',
              maxWidth: '46rem',
              fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              lineHeight: 1.5,
            }}
          >
            {closedExplanation}
            {/* What is already standing by, on the line below rather than
                folded into the sentence above: one is what happened, the other
                is what happens next, and running them together is how "nothing
                was sent" came to read as "nothing will be". */}
            {nextStep && (
              <div style={{ marginTop: '4px', color: 'var(--v2-text-secondary)' }}>
                {nextStep}
              </div>
            )}
          </div>
        ) : (
          <div
            className="adv-p"
            style={{
              fontSize: '14.5px',
              color: 'var(--v2-text-secondary)',
              maxWidth: '46rem',
              fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              lineHeight: 1.5,
            }}
            dangerouslySetInnerHTML={{ __html: displayDescription }}
          />
        )}

        {/*
          WHO HAS THIS, where the card withdrew its send because a chaser or an
          agent owns the job (J-R6). One plain line under the trend, from the
          resolver's answer; nothing is claimed when the answer is unknown.
        */}
        {!isResolved && !wasHandled && ownedByLine && (
          <div
            className="adv-p"
            style={{
              fontSize: '13.5px',
              color: 'var(--v2-text-secondary)',
              maxWidth: '46rem',
              marginTop: '6px',
              fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              lineHeight: 1.5,
            }}
          >
            {ownedByLine}
          </div>
        )}

        {/*
          Before/After Projection (if available and in default state).

          NOT ON A CLOSED CARD. The panel poses a choice — "if you do nothing"
          against "if I handle it" — and on a resolved or already-handled
          insight there is no choice left to make: `canRun` has already removed
          the button, so the offer sat there with nothing to press. A card
          reading "sorted itself out" directly above "I chase all 4 today" asks
          the owner to decide something that is over, and reads as an offer that
          has stopped working rather than one that has been withdrawn.
        */}
        {/*
          A stopped-agent card names each agent, says why in the owner's words,
          and opens that agent's drawer on the team. It replaces the generic
          "if you do nothing / take the recommended action" panel, which named
          nothing and pointed at no action.
        */}
        {stoppedAgents.length > 0 && cardState === 'default' && !isResolved && !wasHandled ? (
          <ul className="list-none m-0 p-0 flex flex-col gap-2" style={{ marginTop: '12px', maxWidth: '46rem' }}>
            {stoppedAgents.map(a => {
              const key = `automation.failure.${a.category}`;
              const said = t(key);
              const ours = a.category !== 'reconnect' && a.category !== 'data';
              return (
                <li
                  key={a.agent_id}
                  className="flex items-center gap-3 flex-wrap rounded-xl px-3.5 py-3"
                  style={{
                    background: 'var(--v2-surface-hover)',
                    border: `1px solid ${ours ? 'var(--v2-border)' : 'rgba(245,158,11,0.55)'}`,
                  }}
                >
                  <Bot
                    size={16}
                    aria-hidden="true"
                    className="shrink-0"
                    style={{ color: ours ? 'var(--v2-error)' : 'var(--v2-warning)' }}
                  />
                  <span className="flex flex-col gap-0.5 min-w-0" style={{ flex: '1 1 220px' }}>
                    <span className="text-[14px] font-semibold text-[var(--v2-text-primary)]">{a.name}</span>
                    <span className="text-[13px] leading-relaxed" style={{ color: 'var(--v2-text-secondary)' }}>
                      {said && said !== key ? said : t('automation.failure.unknown')}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => openAgentOnTeam(a.agent_id)}
                    className="min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold shrink-0 hover:bg-[var(--v2-surface)]"
                    style={{ border: '1px solid var(--v2-border)', color: 'var(--v2-primary)' }}
                  >
                    {t('insight.stopped.open_agent')}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          projectionColumns && cardState === 'default' && !isResolved && !wasHandled && (
            <BeforeAfterPanel left={projectionColumns.left} right={projectionColumns.right} />
          )
        )}

        {/* Action buttons (default state): .adv-acts */}
        {/*
          ─────────────────────────────────────────────────────────────────────
          ALREADY COVERED, SAID BEFORE THE BUTTONS.

          The card still describes a real problem — this one does not stop
          being true because an agent is on it — so the finding stays and this
          line explains who has it. Named, not "an automation": the owner
          switched on something with a name, and seeing that name here is what
          connects this card to the row in the list below.
          ─────────────────────────────────────────────────────────────────────
        */}
        {cardState === 'default' && agentAlreadyWorking && offeredAgent && (
          <div
            style={{
              marginTop: '16px',
              padding: '11px 13px',
              borderRadius: '12px',
              /* Green says "handled". It must not be green when the agent is
                 installed and its consent is off, because then nothing is
                 being sent and the strip is the most reassuring thing on the
                 card. */
              background: sendingBlocked ? 'rgba(234,179,8,0.10)' : 'rgba(34,197,94,0.10)',
              border: sendingBlocked
                ? '1.5px solid rgba(234,179,8,0.35)'
                : '1.5px solid rgba(34,197,94,0.30)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '9px',
            }}
          >
            {sendingBlocked ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: '#A16207' }} />
            ) : (
              <Check className="w-4 h-4 shrink-0 mt-0.5" style={{ color: '#15803D' }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: '13.5px',
                  fontWeight: 600,
                  color: 'var(--v2-text-primary)',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {sendingBlocked
                  ? (t('insight.covered_but_off') ||
                      '“{agent}” is installed, but “{chaser}” is switched off')
                      .replace('{agent}', t(offeredAgent.nameKey))
                      .replace('{chaser}', chaserName)
                  : (t('insight.covered_by') || '{agent} is already handling this').replace(
                      '{agent}',
                      t(offeredAgent.nameKey)
                    )}
              </div>
              <div
                style={{
                  fontSize: '12.5px',
                  color: 'var(--v2-text-secondary)',
                  marginTop: '2px',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {/*
                  What the agent watches for is the right second line when it
                  is working. When its consent is off it is the wrong one
                  entirely — the owner does not need to know what it looks for,
                  they need to know which switch brings it back.
                */}
                {sendingBlocked
                  ? (t('insight.covered_but_off_fix') ||
                      'Turn “{chaser}” back on and the reminders go out again.')
                      .replace('{chaser}', chaserName)
                  : t(offeredAgent.watchesKey)}
              </div>
            </div>
          </div>
        )}

        {cardState === 'default' && (
          <div
            className="adv-acts"
            style={{
              display: 'flex',
              gap: '10px',
              alignItems: 'center',
              marginTop: '16px',
              flexWrap: 'wrap',
            }}
          >
            {/*
              Primary button: .adv-btn

              Shown only where something can actually run. An advisory insight
              names no process, the server answers "no action available", and
              the button used to sit there anyway — an offer to handle it that
              could only ever fail.
            */}
            {canRun && (
            <button
              /*
               * ───────────────────────────────────────────────────────────
               * WHERE AN AGENT EXISTS, THE BUTTON INSTALLS IT. FULL STOP.
               *
               * It used to call `handleRun`, which queues THESE items into
               * `insight_actions` for a cron to send once. That is a second
               * sender doing the agent's job, and it put the owner through the
               * old path before the new one was even offered: the agent
               * question only appeared after the one-off had already gone out.
               *
               * An insight means the deterministic chaser has run its course —
               * days 3 and 7, then it stops (the agent takes over from day 8)
               * — so what is left is not one
               * more manual send, it is somebody to take the job over. Opening
               * the offer asks how often first, which is the only question
               * that has to be answered before the platform writes to a client
               * in the owner's name.
               *
               * `handleRun` stays for insights we ship no agent for. Those
               * still have only the one-off.
               * ───────────────────────────────────────────────────────────
               */
              onClick={
                agentAlreadyWorking
                    /* Not an offer and not a dead status: the agent has this,
                       and the press is the owner saying so and closing the
                       card. */
                    ? handleAgentCovers
                    : offeredAgent
                      ? () => setCardState('automate_offer')
                      : handleRun
              }
              /*
               * ───────────────────────────────────────────────────────────────
               * THE NEEDS-YOU ROW BUTTON, COPIED RATHER THAN APPROXIMATED.
               *
               * These are its exact classes. Setting the same numbers inline
               * was not the same button: `text-xs` also carries a 1rem
               * line-height and `font-semibold` a specific weight, and an
               * explicit `fontFamily` overrode the stack the list inherits. The
               * result measured identical and still did not look it.
               *
               * So nothing about the SHAPE is inline any more. The style prop
               * carries colour only, which is the one thing that differs
               * between the two states.
               *
               * `ap-primary-lift` is also what fixes the blur. In dark mode its
               * rule in `globals.css` darkens the fill — white on this
               * account's brand orange measures about 2.8:1, and text under
               * roughly 4.5:1 stops resolving into letters and reads as being
               * out of focus. The list had the class; this button did not, and
               * that is the whole difference the eye was picking up.
               *
               * Dropped on the settled green state, which is a chip rather than
               * an invitation — the same rule the list applies to its `done`
               * rows.
               * ───────────────────────────────────────────────────────────────
               */
              className={`adv-btn shrink-0 self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all hover:brightness-110 active:scale-[0.97] disabled:active:scale-100 disabled:hover:brightness-100${
                agentAlreadyWorking ? '' : ' ap-primary-lift'
              }`}
              style={
                agentAlreadyWorking
                  ? {
                      /* The settled chip, tinted from the success colour the
                         same way the list tints its `done` rows. */
                      background: 'color-mix(in srgb, var(--v2-success) 14%, transparent)',
                      color: 'var(--v2-success)',
                      cursor: 'pointer',
                    }
                  : { background: 'var(--v2-primary)', color: '#fff' }
              }
            >
              {agentAlreadyWorking
                  ? t('insight.action.got_it') || 'I got it'
                  : t('insight.action.primary') || 'Handle it for me'}
            </button>
            )}
            {/*
              ─────────────────────────────────────────────────────────────────
              SECONDARY BUTTON (.adv-lite) — AND WHEN THERE ISN'T ONE.
              ─────────────────────────────────────────────────────────────────
              NOTHING LEFT TO DEFER.

              With an agent already on the job this card had two endings, and
              they were not equal:

                הבנתי      `handleAgentCovers` → `markAutomated` → status
                           'automated'. Closes the card and records WHY: an
                           automation has this.

                לא עכשיו   `handleDismiss` → status 'dismissed'. Closes the
                           same card and records that it did not matter — of
                           a problem that is still open and still costing
                           money, with an agent working on it right now.

              One of those is a complete, truthful ending. The other is the
              same ending with a worse record attached, under a label that
              promises a deferral it does not deliver: there is no "later"
              here, the insight does not come back.

              The signal is not cosmetic. `dismissed` is what the platform
              learns from about what to stop showing, so the owner closing a
              handled card in the obvious way would teach it to hide the
              exact cards their agents are proving useful on.

              So the choice is removed rather than relabelled. An owner with
              an agent on the job has one thing to say, and the primary says
              it. Everywhere else the secondary stays: on an open card it is
              "Not now", which since Learning Loop Phase A snoozes for a week
              (`handleSnooze`) instead of dismissing; on a card with nothing to
              do it is "Got it", which dismisses.
              ───────────────────────────────────────────────────────────────── */}
            {!agentAlreadyWorking && (
            <button
              /* "Not now" snoozes for a week; "Got it" (a resolved card, or one
                 with nothing to do) still dismisses. See `handleSnooze`. */
              onClick={isResolved || !canRun ? handleDismiss : handleSnooze}
              /*
               * ─────────────────────────────────────────────────────────────
               * THE SAME SECONDARY AS THE NEEDS-YOU CARD: OUTLINED, NEVER FILLED.
               *
               * It was once a bordered box filled with `--v2-surface`. In dark
               * mode that is the CARD'S OWN colour, so it read as a faint dead
               * outline beside the solid indigo primary. It then became muted
               * text, which the owner found read as no button at all.
               *
               * Now it is the Needs-you lead row's secondary: a `--v2-border`
               * outline on a TRANSPARENT fill. Visible in both modes, still
               * clearly second to the primary, and never the card's own colour.
               * ─────────────────────────────────────────────────────────────
               */
              /* Owner request 2026-12-09: muted text read as no button at all.
                 It now has the outline of the Needs-you card's secondary
                 (the lead row's "open contact"): visible, still clearly second
                 to the solid primary. */
              /* The border colour is a class, not inline style, so the hover
                 class can win (an inline `border` always beat it). */
              className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors border border-[var(--v2-border)] hover:border-[var(--v2-text-muted)]"
              style={{
                background: 'transparent',
                color: 'var(--v2-text-secondary)',
                cursor: 'pointer',
              }}
            >
              {isResolved
                ? t('insight.action.acknowledge') || 'Got it'
                : !canRun
                ? t('insight.action.acknowledge') || 'Got it'
                : t('insight.action.secondary') || 'Not now'}
            </button>
            )}

            {/* "Seen" note: .adv-seen */}
            {seenText && (
              <span
                className="adv-seen"
                style={{
                  fontSize: '12.5px',
                  color: 'var(--v2-text-secondary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  marginLeft: isRTL ? undefined : 'auto',
                  marginRight: isRTL ? 'auto' : undefined,
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                <Clock
                  style={{
                    width: '14px',
                    height: '14px',
                    stroke: 'var(--v2-text-secondary)',
                    fill: 'none',
                    strokeWidth: 2,
                  }}
                />
                {seenText}
              </span>
            )}
          </div>
        )}

        {/* Running state */}
        {cardState === 'running' && (
          <div
            style={{
              marginTop: '16px',
              padding: '16px',
              borderRadius: '14px',
              // A neutral inset panel, one step off the card. `#F8F9FC` was a
              // light-mode wash that turned into a white slab in dark mode,
              // under text that follows the theme tokens.
              background: 'var(--v2-surface-hover)',
              border: '1px solid var(--v2-border)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <Loader2 style={{ width: '20px', height: '20px', color: '#F97316' }} className="animate-spin" strokeWidth={2.5} />
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  color: 'var(--v2-text-primary)',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {t('insight.running') || 'Working on it...'}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {steps.map((step, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '14px' }}>
                  {i < runningStep ? (
                    <span
                      style={{
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        background: '#22C58B',
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Check style={{ width: '12px', height: '12px', color: '#FFFFFF' }} strokeWidth={3} />
                    </span>
                  ) : i === runningStep ? (
                    <span
                      style={{
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        background: 'rgba(249,115,22,0.12)',
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <span
                        className="animate-pulse"
                        style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#F97316' }}
                      />
                    </span>
                  ) : (
                    <span
                      style={{
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        border: '2px solid var(--v2-border)',
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <span style={{ color: i <= runningStep ? 'var(--v2-text-primary)' : 'var(--v2-text-secondary)', fontWeight: i <= runningStep ? 500 : 400 }}>
                    {step}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Completed state - matches .auto-done styling */}
        {cardState === 'completed' && (
          <div
            style={{
              marginTop: '18px',
              // The success family that exists in BOTH themes. The literals
              // here were a light mint that stayed light in dark mode.
              border: '1.5px solid var(--v2-status-success-border)',
              background: 'var(--v2-status-success-bg)',
              borderRadius: '16px',
              padding: '17px 18px',
              display: 'flex',
              gap: '12px',
              alignItems: 'flex-start',
            }}
          >
            <span
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                background: '#22C58B',
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                boxShadow: '0 0 0 4px rgba(34,197,139,0.17)',
              }}
            >
              <Check style={{ width: '14px', height: '14px', color: '#FFFFFF' }} strokeWidth={3} />
            </span>
            <div>
              <b
                style={{
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                  fontSize: '15.5px',
                  fontWeight: 600,
                  display: 'block',
                  marginBottom: '3px',
                  color: 'var(--v2-text-primary)',
                }}
              >
                {t('insight.completed.title') || 'Done'}
              </b>
              <p
                style={{
                  fontSize: '13.5px',
                  color: 'var(--v2-text-secondary)',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                  margin: 0,
                }}
              >
                {/*
                  NOT "I'll keep watching this for you" (A0-R6). This state
                  follows a one-off: these items were queued once, and nothing
                  watches them afterwards. The detector raising the card again
                  is what brings it back, so that is what the line says.
                  `insight.completed.subtitle` is left in the dictionaries,
                  unused, so no other reader breaks.
                */}
                {t('insights.completed.queued') || 'Queued to go out once. If it comes up again, I will ask you again.'}
              </p>
            </div>
          </div>
        )}

        {/* Automation offer state: .auto-offer */}
        {cardState === 'automate_offer' && (canAutomate || offeredAgent) && (
          <div
            className="auto-offer"
            style={{
              marginTop: '18px',
              border: '1.5px solid rgba(249, 115, 22, 0.30)',
              background: 'linear-gradient(180deg, rgba(249, 115, 22, 0.10), rgba(249, 115, 22, 0.03))',
              borderRadius: '16px',
              padding: '17px 18px',
            }}
          >
            {/* Eyebrow: .auto-ey */}
            <div
              className="auto-ey"
              style={{
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.09em',
                textTransform: 'uppercase',
                color: '#F97316',
                marginBottom: '6px',
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              }}
            >
              {t('insight.automate.eyebrow') || 'Standing automation'}
            </div>
            {/* Headline: .auto-h */}
            <div
              className="auto-h"
              style={{
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                fontSize: '17px',
                fontWeight: 600,
                letterSpacing: '-0.02em',
                marginBottom: '6px',
                color: 'var(--v2-text-primary)',
              }}
            >
              {t('insight.automate.title') || 'Want me to just handle this from now on?'}
            </div>
            {/* Description: .auto-p */}
            <div
              className="auto-p"
              style={{
                fontSize: '13.5px',
                color: 'var(--v2-text-secondary)',
                marginBottom: '14px',
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              }}
            >
              {/*
                The agent's own sentence where we ship one. The fallback below
                describes invoice chasing in particular, which is wrong on a
                card about quiet enquiries — it was written when one agent was
                the only thing this offer could mean.
              */}
              {offeredAgent
                ? t(offeredAgent.descriptionKey)
                : t('insight.automate.description') || 'I\'ll watch every invoice and chase the ones that pass your limit. Up to three reminders, a week apart, in your voice. I stop the moment they pay, and I tell you when it works.'}
            </div>

            {/*
              ─────────────────────────────────────────────────────────────────
              HOW OFTEN, ASKED BEFORE IT IS SWITCHED ON.

              The owner's decision, and the one question that must be answered
              first: daily and fortnightly are different relationships with the
              same client, in the owner's own name.

              Named choices, never a cron field. An owner typing `* * * * *`
              into a text box is a mailshot, and the install has no way to tell
              that from a deliberate choice.

              Replaces the days stepper below for insights we ship an agent
              for. That stepper writes `days_threshold`, which NOTHING reads —
              `CashArOverdueDetector` hardcodes 7 — so it asked the owner a
              question and then ignored the answer.
              ─────────────────────────────────────────────────────────────────
            */}
            {/*
              ─────────────────────────────────────────────────────────────────
              THE TWO QUESTIONS, EACH AS ONE CONTROL.

              These were chips, and chips were right while each question had
              three or four answers. They could not carry the request: the five
              named cadences all fired at 09:00 and all meant a number of days,
              so "every ten days" was unaskable — and the mailbox wizard, asking
              the same question in minutes, could not share the control at all.

              The range comes from the automation's own `cadenceChoices` and
              `stopAfterChoices`, so an owner can reach anything between the
              ends and nothing beyond them. Those lists were never a menu:
              `win_back_quiet_clients` offers nothing faster than a fortnight
              because it writes to people quiet for a year.

              "How often" without "until when" is an agent that chases somebody
              for ever, so both stay, side by side, answered before it runs.
              Deliberately in days rather than attempts: counting sends per
              person needs somewhere to keep the count, and a date bound needs
              nothing — the person simply stops being selected.
              ─────────────────────────────────────────────────────────────────
            */}
            {offeredAgent && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '14px' }}>
                <IntervalPicker
                  id="automation-cadence"
                  label={t('automation.run_every') || 'How often should I do this?'}
                  lead={t('automation.every') || 'Every'}
                  value={cadenceValue}
                  range={cadenceRange}
                  onChange={setCadenceInterval}
                  unitLabel={unitWord}
                />

                <IntervalPicker
                  id="automation-stop-after"
                  label={t('automation.stop_after') || 'Give up on someone after'}
                  lead={t('automation.after') || 'After'}
                  value={stopAfterValue}
                  range={stopAfterRange}
                  onChange={setStopAfterInterval}
                  unitLabel={unitWord}
                />
              </div>
            )}

            {/* Threshold control: .auto-thr */}
            {!offeredAgent && (
            <div
              className="auto-thr"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                background: 'var(--v2-surface)',
                // Tinted from the accent rather than a fixed pale peach, so it
                // stays a hairline against a dark surface instead of glowing.
                border: '1px solid rgba(249, 115, 22, 0.32)',
                borderRadius: '12px',
                padding: '11px 14px',
                flexWrap: 'wrap',
              }}
            >
              {/* Label: .thr-lb */}
              <span
                className="thr-lb"
                style={{
                  fontSize: '13.5px',
                  fontWeight: 500,
                  flex: 1,
                  minWidth: '150px',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {t('insight.automate.threshold_label') || 'Chase anything unpaid after'}
              </span>
              {/* Control: .thr-ctl */}
              <div
                className="thr-ctl"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '2px',
                  border: '1.5px solid var(--v2-border)',
                  borderRadius: '10px',
                  overflow: 'hidden',
                }}
              >
                {/* Minus button: .thr-b */}
                <button
                  onClick={() => stepAutoValue(-1)}
                  className="thr-b"
                  style={{
                    width: '34px',
                    height: '34px',
                    fontSize: '17px',
                    fontWeight: 600,
                    color: 'var(--v2-primary)',
                    background: 'color-mix(in srgb, var(--v2-primary) 12%, transparent)',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  −
                </button>
                {/* Value: .thr-v */}
                <span
                  className="thr-v"
                  style={{
                    minWidth: '62px',
                    textAlign: 'center',
                    fontFamily: '"Space Grotesk", system-ui, sans-serif',
                    fontSize: '15px',
                    fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {autoValue} {t('insight.automate.days') || 'days'}
                </span>
                {/* Plus button: .thr-b */}
                <button
                  onClick={() => stepAutoValue(1)}
                  className="thr-b"
                  style={{
                    width: '34px',
                    height: '34px',
                    fontSize: '17px',
                    fontWeight: 600,
                    color: 'var(--v2-primary)',
                    background: 'color-mix(in srgb, var(--v2-primary) 12%, transparent)',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  +
                </button>
              </div>
            </div>
            )}

            {/*
              The refusal, where the owner is looking when it happens.

              Above the buttons rather than replacing them: the cadence they
              chose is still on screen and still theirs, and the sentence
              explains why the press did nothing rather than leaving them to
              press again.
            */}
            {installRefusal && (
              <div
                role="status"
                style={{
                  marginTop: '12px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  fontSize: '13px',
                  lineHeight: 1.5,
                  background: 'var(--v2-bg)',
                  color: 'var(--v2-text-secondary)',
                  border: '1px solid var(--v2-border)',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {installRefusal}
              </div>
            )}

            {/* Action buttons: .auto-acts */}
            <div
              className="auto-acts"
              style={{
                display: 'flex',
                gap: '10px',
                marginTop: '14px',
                flexWrap: 'wrap',
              }}
            >
              <button
                /* The Needs-you row button's own classes, like the primary
                   above. Nothing about the shape is inline — see the note
                   there for why the same numbers were not the same button. */
                className="adv-btn shrink-0 self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all hover:brightness-110 active:scale-[0.97] ap-primary-lift"
                onClick={handleAutomate}
                style={{ background: 'var(--v2-primary)', color: '#fff' }}
              >
                {t('insight.automate.yes') || 'Yes, handle it'}
              </button>
              <button
                onClick={handleDeclineAutomate}
                /* Text, not a box — see the note on the secondary above. */
                /* Same as the secondary above, and as the list's cancel. */
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)] transition-colors"
                style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}
              >
                {t('insight.automate.no') || 'Keep asking me'}
              </button>
            </div>
          </div>
        )}

        {/* Automated confirmation state: .auto-done */}
        {cardState === 'automated' && (
          <div
            className="auto-done"
            style={{
              marginTop: '18px',
              // The success family that exists in BOTH themes. The literals
              // here were a light mint that stayed light in dark mode.
              border: '1.5px solid var(--v2-status-success-border)',
              background: 'var(--v2-status-success-bg)',
              borderRadius: '16px',
              padding: '17px 18px',
              display: 'flex',
              gap: '12px',
              alignItems: 'flex-start',
            }}
          >
            {/* Icon: .auto-done-ic */}
            <span
              className="auto-done-ic"
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                background: '#22C58B',
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                boxShadow: '0 0 0 4px rgba(34,197,139,0.17)',
              }}
            >
              <Check style={{ width: '14px', height: '14px', color: '#FFFFFF' }} strokeWidth={3} />
            </span>
            <div>
              <b
                style={{
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                  fontSize: '15.5px',
                  fontWeight: 600,
                  display: 'block',
                  marginBottom: '3px',
                  color: 'var(--v2-text-primary)',
                }}
              >
                {t('insight.automated.title') || 'Done — I\'ll chase them from now on'}
              </b>
              <p
                style={{
                  fontSize: '13.5px',
                  color: 'var(--v2-text-secondary)',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                  margin: 0,
                }}
              >
                {t('insight.automated.subtitle')?.replace('{days}', String(autoValue)) || `Anything unpaid past ${autoValue} days, up to three reminders. It shows up in what I've handled, not in your inbox. Turn it off in Operation whenever you like.`}
              </p>
            </div>
          </div>
        )}

        {/* The hidden advice footer and list (B-6): renders nothing when nothing is quiet. */}
        {quietTypes && onShowAgain && <QuietHiddenList types={quietTypes} onShowAgain={onShowAgain} />}
      </div>

      {/* The vectors strip and "what I've handled" used to render here as well
          as in LiveDashboard, so both appeared twice — with different numbers —
          whenever there was a pending insight. LiveDashboard owns them now, and
          shows them whether or not an insight is pending. */}
    </div>
  );
}

/**
 * One step back or forward through the advisor's pages.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `direction` is 'back' / 'forward' rather than 'left' / 'right', because which
 * side of the screen those are depends on the language. In Hebrew, back is the
 * right-hand arrow. Naming the buttons by their position would have meant the
 * Hebrew card pointing the wrong way round, which is a bug you only see if you
 * read Hebrew.
 *
 * The visible glyph flips with `isRTL`. The DOM order does not need to: the row
 * is laid out by flexbox inside an RTL document, so the browser reverses it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * The pager, on a phone.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Seventeen 6px dots in a 240px strip is a progress bar, not a control: each
 * one answered to a 14x22px box, a third of the 44px a thumb needs, and
 * missing it reads as the card being stuck rather than as a missed tap. That
 * was reported from a phone — "the scroller is not accessible to move them".
 *
 * Below the breakpoint the dots retire and the arrows do the work: they are
 * 44px now, they sit either side of "1 of 17", and two big targets plus a
 * count say everything the dots were saying. Above it nothing changes — on a
 * pointer the strip is a useful way to jump.
 *
 * A plain style element, like `FunnelMap` and `ServiceWizardChrome`, because
 * the card styles itself inline and there is no stylesheet to extend. NO
 * BACKTICKS BELOW: the whole sheet is one template literal and one would end
 * it silently.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const PAGER_CSS = `
  @media (max-width: 640px) {
    .ins-pager-dots { display: none !important; }
  }
`;

export function InsightPagerStyles() {
  return <style dangerouslySetInnerHTML={{ __html: PAGER_CSS }} />;
}

function PagerArrow({
  direction,
  isRTL,
  disabled,
  label,
  onClick,
}: {
  direction: 'back' | 'forward';
  isRTL: boolean;
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  const pointsLeft = isRTL ? direction === 'forward' : direction === 'back';

  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      style={{
        /*
         * 26px. Bigger than the 6px dots were before their hit areas were
         * widened, because this is the control most people will reach for and
         * the card is often read on a phone.
         */
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '26px',
        height: '26px',
        /*
         * ── AND A 44px TARGET AROUND THAT 26px PICTURE ────────────────────
         *
         * 26px is the drawn circle; 44px is what a thumb needs, and this is
         * the control that moves between seventeen cards on a phone. The
         * background is transparent either way, so the box grows without
         * anything looking bigger — only the space it answers to.
         *
         * `min*` rather than a new width, so the painted circle keeps the
         * size the note above chose.
         */
        minWidth: '44px',
        minHeight: '44px',
        padding: 0,
        border: 'none',
        borderRadius: '50%',
        background: 'transparent',
        /*
         * The whole point of the arrows: at the first page the forward one is
         * the only lit thing in the row, and that is what says there is more to
         * see. So the enabled state is the card's own accent rather than the
         * muted grey the dots use — and it matches the active dot beside it,
         * which is the same carousel control.
         */
        color: disabled ? 'var(--v2-border)' : '#F97316',
        cursor: disabled ? 'default' : 'pointer',
        transition: 'color 0.2s, background 0.2s',
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points={pointsLeft ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
      </svg>
    </button>
  );
}

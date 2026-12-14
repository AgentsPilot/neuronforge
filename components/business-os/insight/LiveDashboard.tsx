'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import { Bot } from 'lucide-react';
import { useLanguage, type CurrencyCode } from '@/lib/business-os/LanguageContext';
import { resolveGap, gapStateFor, pickLeak, type FunnelWindow } from '@/lib/business-os/insight/funnelGap';
import { TERMINAL_STAGE_TYPES } from '@/lib/business-os/insight/stageFlow';
import { buildJourney, daysSince } from '@/lib/business-os/insight/journeyTimeline';
import { getProcess } from '@/lib/business-os/insight/kernel/TriggerableProcesses';
import { localizeStageLabel } from '@/lib/business-os/stageLabels';
import type { InboxChannelStatus } from '@/lib/business-os/leads/inboxChannel';
import {
  resolveSetup,
  isReadyForClients,
  UNKNOWN_SHAPE,
  type BusinessShape,
} from '@/lib/business-os/setup/setupGraph';
import { useInsights } from '@/hooks/useInsights';
import { VerdictCard } from './VerdictCard';
import { TipsStepper, Tip } from './TipsStepper';
import { FunnelMap, FunnelStation, FunnelGap, type FunnelSummary } from './FunnelMap';
import { FunnelDrawer, type DrawerContent } from './FunnelDrawer';
import { JourneySendConfirm, type JourneyRecipient } from './JourneySendConfirm';
import { SystemReadiness, type ReadinessAttention } from './SystemReadiness';
import { YourServicesPanel, type CatalogueService } from './YourServicesPanel';
import { ClockAndCurrencyCard } from './ClockAndCurrencyCard';
import { ClientReachJourney } from './ClientReachJourney';
import { BeingFoundCard } from './BeingFoundCard';
import { UsageCard } from '@/components/business-os/UsageCard';
import { CHANNEL_LABELS, type ChannelRow } from './ChannelSourcesSection';
import { ChannelsOverviewCard } from './ChannelsOverviewCard';
import { useCapabilities } from '@/components/business-os/CapabilitiesProvider';
import { FooterReplay, ReplayModal } from './FooterReplay';
import { VectorsStrip } from './VectorsStrip';
import type { HandledEntry } from './HandledSection';
import { DailyBriefingCard } from './DailyBriefingCard';
import { NeedsYouCard, type GapView } from './NeedsYouCard';
import { YourStaffCard } from './YourStaffCard';
import { automationForInsight } from '@/lib/business-os/automations/catalog';
import type { JobHandlers } from '@/lib/business-os/jobs/whoHandles';
import type { InstalledAgentRow, OperationalItem } from './InsightAdvisorCard';
import { isOpenStatus } from '@/lib/business-os/insight/openStatuses';
import { cardThisBelongsInside } from '@/lib/business-os/insight/visible/rollUp';
import { briefingLines } from '@/lib/business-os/briefing/briefingLines';
import { InsightAdvisorCard } from './InsightAdvisorCard';
import { QuietQuestion } from './QuietQuestion';
import { QuietHiddenList } from './QuietHiddenList';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'LiveDashboard' });

// ===========================
// Types
// ===========================

// The fixed day-1/4/18/60/90 stages that used to live here are gone. Nodes are
// built by `buildJourney` from the business's own events.

/** Where a visit landed. Not where it came from — that is the channel. */
export type VisitSurface = 'website' | 'landing' | 'smart_links' | 'analytics';

/** Shape returned by /api/business-os/channel-insights. */
export interface ChannelPerformance {
  rows: ChannelRow[];
  totals: { leads: number; bookings: number; revenue: number };
  untracked: { leads: number; bookings: number; revenue: number };
  /**
   * Everyone who arrived at anything the business owns, and where they landed.
   * The funnel's first station shows the total; the channels card breaks it
   * down by surface.
   */
  visits?: { total: number; bySurface: { surface: VisitSurface; visits: number }[] };
}

export interface SetupItem {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  action?: string;
  /**
   * false = recommended, not required. The business can still take a client
   * end to end without it, so it never blocks the "all set" state — but it is
   * still shown, because the user asked to see everything left to configure.
   */
  required?: boolean;
  /**
   * Exactly what is still missing, in the user's words.
   *
   * A step that says only "not configured" leaves the user to guess which
   * field it wanted — someone who filled in a company name, a tax id and their
   * bank details, and left the address blank, was told nothing at all about
   * why the step stayed open.
   */
  missing?: string[];
}

/**
 * Funnel numbers. The windows genuinely differ and the card labels them rather
 * than pretending otherwise.
 */
export interface FunnelStats {
  /** Website visitors, rolling 30 days. */
  found: number;
  /**
   * Calls and direction requests taken off a Google listing in the window.
   *
   * Deliberately NOT part of `found`. That counts people who arrived at
   * something the business owns; this counts people who found them and never
   * arrived — the call replaced the visit. Added together the top of the funnel
   * inflates and every conversion rate below it deflates, which is the
   * denominator mistake `acq_low_conversion` was just fixed for.
   */
  offSiteActions?: number;
  /** Contacts in the CRM, all-time — a snapshot of who exists, not a flow. */
  touch: number;
  /** Bookings within the stats period (a month by default). */
  booked: number;
  /** Payments received within the stats period. */
  paid: number;
  /** Money received within the stats period. */
  paidAmount: number;
  /** Open meetings in the next 7 days (the journey card's clients stage). */
  meetingsNext7d?: number;
}

/**
 * The same funnel over the last 7 days, for the verdict card alone.
 *
 * Separate from `FunnelStats` because the two answer different questions. The
 * funnel map is a shape — where people are stacking up — and reads better over
 * a month, with each station labelled with the window it was counted over. The
 * verdict is a sentence badged "This week", and every figure in it has to mean
 * that week or the badge is a lie. Reusing one set for both is what produced a
 * card that said "This week" over a 30-day visitor count, a 30-day booking
 * count and an all-time contact count.
 */
/** One labelled number in the verdict card's figure row. */
export interface VerdictFigure {
  value: string;
  label: string;
}

/**
 * What the verdict card renders. `text` is always a complete sentence; where
 * the verdict is a set of numbers, `figures` and `highlight` carry the same
 * content in a form the card can lay out instead of printing as prose.
 */
interface VerdictContent {
  status: 'ok' | 'warn';
  text: string;
  sub: string;
  when: string;
  figures?: VerdictFigure[];
  highlight?: string;
}

export interface WeeklyStats {
  /** Visits to any surface this business owns, last 7 days. */
  found: number;
  /** Contacts created in the last 7 days — a flow, unlike FunnelStats.touch. */
  contacts: number;
  /** Bookings made in the last 7 days. */
  booked: number;
  /**
   * Payments received in the last 7 days.
   *
   * The third beat for a business that books nothing. An invoicing practice has
   * no appointments to count, so `booked` is permanently 0 and the week's story
   * would never be told at all — this is the same step in its funnel, reached
   * by a different route.
   */
  paidCount: number;
  /** Money received in the last 7 days. */
  revenue: number;
  /**
   * What that money IS, from the server.
   *
   * Not this browser's display preference, and not the business's chosen
   * default — either can differ from what its services actually charge.
   */
  currency: CurrencyCode | null;
}

// Real CRM pipeline stage from crm_pipeline_stages table
export interface PipelineStage {
  stage_key: string;
  stage_label: string;
  color: string;
  /**
   * lead / prospect / client / past_client, from the business's own pipeline.
   *
   * The only way to tell an end of the journey from a step along it: every
   * business writes its own stage labels, so the word on the station says
   * nothing. Without it the connector out of the last stage reads "nobody
   * became a past client" as a drop-off and draws it in red.
   */
  stage_type?: string | null;
  /** How many sit here now. What the station shows. */
  count: number;
  /**
   * What happened to the people who reached this stage — what the CONNECTOR
   * below it shows.
   *
   * The station is a queue and the connector is a flow, and they are different
   * questions: "three people are in Consultation" says nothing about whether
   * Consultation leaks. Dividing one station's count by the next used to be how
   * the map decided, which reported seventeen people still waiting as seventeen
   * who had dropped out.
   *
   * Absent when the business has no recorded stage history, in which case the
   * connector says it cannot judge rather than guessing.
   */
  arrived?: number;
  moved_on?: number;
  stuck?: number;
  /**
   * How long the people at this stage have been standing there.
   *
   * The panel below the map renders this. It was a list of names, and names
   * were the wrong answer twice over: read from the `conv_pipeline_stuck`
   * insight they were usually absent (that detector reports at 14 days and
   * only while unresolved, so a stage could be visibly leaking with an empty
   * list); read from the contacts themselves they were present but useless,
   * because this card has no per-contact action — five names out of fifty are
   * a preview with nothing to press, and they read as all of them.
   *
   * A shape instead. Same size for six people or six hundred.
   *
   * (2026-12: the journey card now lists names too, in `people` below. They
   * come with a per-contact action, a name opens the contact and the card's
   * button writes to them, and the list says "and N more" past the cap, so it
   * never reads as all of them. The buckets here still carry the counts.)
   */
  waiting?: {
    total: number;
    over30: number;
    over14: number;
    recent: number;
    oldest?: { id: string; name: string; days: number };
  };
  /**
   * The people at this stage, longest wait first, capped by the server. Only
   * on stages someone can be waiting in. `sent` means a booking link (or its
   * one reminder) already went to them since they entered this stage.
   */
  people?: JourneyPerson[];
  /**
   * Only on the first stage: the last 60 days' arrivals, partitioned by where
   * each person is now. The parts sum to `arrived` (`computeEntryCohort`).
   */
  cohort?: {
    arrived: number;
    became_clients: number;
    on_the_way: number;
    still_waiting: number;
    too_new: number;
    left: number;
    direct_to_client: number;
    has_stages_between: boolean;
    still_waiting_people: JourneyPerson[];
    still_waiting_wait: { recent: number; over14: number; over30: number };
  };
}

/** One person on the journey card. */
export interface JourneyPerson {
  id: string;
  name: string;
  days: number;
  /** Sent since entering the CURRENT stage: the card's "handled" label only. */
  sent?: 'invite' | 'reminder';
  /**
   * The booking-link service's claims, which are per contact for good, in any
   * stage: one invitation, one reminder. What the button may still send.
   */
  invited_ever?: boolean;
  reminded_ever?: boolean;
}

export interface MilestoneData {
  firstVisitor?: { date: string; source: string };
  firstEnquiry?: { date: string; responseTime: string };
  firstBooking?: { date: string; amount: number };
}

// ===========================
// Props
// ===========================

interface LiveDashboardProps {
  userName: string;
  /**
   * Everything waiting on the owner — unanswered enquiries, unwritten and
   * unsent quotes, outstanding intake forms, unpaid invoices.
   *
   * Fetched by the page rather than here, so the card and the rest of the
   * dashboard refresh together and an action cannot leave the two disagreeing.
   */
  gaps?: GapView[];
  /**
   * Work the platform is offering to take on, and whether it has permission.
   *
   * Carouselled inside the advisor itself rather than shown as a second card:
   * operational advice is still advice, and an approval asked next to the pile
   * it would clear is a decision, where the same approval on a settings screen
   * is a checkbox people skip.
   */
  automations?: OperationalItem[];
  /**
   * Who handles each client job, from `/api/business-os/gaps` (`handlers`).
   * Passed through to the advisor card, which offers no send where a chaser or
   * an agent owns the job (J-R6). Absent means unknown, which is the owner.
   */
  handlers?: JobHandlers;
  /** Refetch after an action clears something, so the row leaves. */
  onGapsChanged?: () => void;
  greeting?: 'morning' | 'afternoon' | 'evening';
  // Real data from parent
  setupItems?: SetupItem[];
  /**
   * What the onboarding chat learned about this business. Decides which setup
   * steps apply at all — a business paid in person is never asked about a card
   * processor — so it has to travel with the items themselves.
   */
  setupShape?: BusinessShape;
  /**
   * Connections that have died, for the readiness line. See
   * `ReadinessAttention` — separate from `setupItems` because the readiness
   * graph resolves away anything it has not declared as a step.
   */
  readinessAttention?: ReadinessAttention[];
  /** Repair one dead connection, by plugin key. */
  onRepairConnection?: (key: string) => void;
  /** Where clients came from — leads, bookings and revenue per channel. */
  channelPerformance?: ChannelPerformance;
  /** Readiness actions currently in flight, e.g. an OAuth round trip. */
  pendingActions?: string[];
  /** Refetch hook for when a channel is connected, paused or removed. */
  onChannelsChanged?: () => void;
  /** Failure from the last readiness action, shown under the chip row. */
  actionError?: { action: string; message: string } | null;
  /**
   * Whether a client can actually reach this business right now.
   *
   * `stats.website.is_reachable`: a published site, a published landing page,
   * OR an active smart link — any one will do, because a business can sell
   * without ever building a website. This has to be told to the dashboard
   * rather than guessed from the setup list, which is a list of things to do,
   * not a record of what is live.
   */
  isReachable?: boolean;
  /**
   * How many of each owned surface is live. Counts rather than booleans: the
   * connections panel lists these as channels and has to name them correctly,
   * and "a live page" could be a website or a landing page.
   */
  ownedSurfaces?: {
    website: number;
    landing: number;
    smartLinks: number;
    websiteDrafts: number;
    landingDrafts: number;
  };
  funnelStats?: FunnelStats;
  /** Last 7 days, for the verdict card's "This week" sentence. */
  weeklyStats?: WeeklyStats;
  pipelineStages?: PipelineStage[];  // Real CRM pipeline stages
  milestoneData?: MilestoneData;
  autonomousWorkData?: HandledEntry[];
  /**
   * Today's narrated briefing, rendered as a list beside the weekly verdict.
   * `narrative` is newline-separated, one fact per line.
   * Null on a cold-start account, or on any day it could not be produced.
   */
  briefing?: {
    narrative: string;
    date: string;
    /** Undefined when none is set; the morning email is gated on it. */
    timezone?: string;
    isQuiet: boolean;
    source: 'llm' | 'fallback';
    emailEnabled: boolean;
  } | null;
  onConfigureClick?: (stepId: string) => void;
  onAction?: (action: string, data?: unknown) => void;
  /**
   * EVERY service, drafts included, read once by the page.
   *
   * Deliberately separate from `setupShape`, which is built from the PUBLISHED
   * catalogue and must stay that way: `theGatesDoNotContradict` pins that a
   * draft decides nothing about what the business is or what blocks it.
   *
   * This is the other half of the same account, and the one surface allowed to
   * talk about drafts: the card that says which service to finish next. Nothing
   * here reaches readiness, the stations or any gate.
   */
  catalogue?: CatalogueService[];
  /** Opens the services editor on one row. */
  onOpenService?: (serviceId: string) => void;
  /**
   * The owner has said their catalogue is finished.
   *
   * Read from `dismissed_setup_steps`, which the setup checklist has used for
   * this exact purpose for some time. The platform cannot infer it: a business
   * selling one thing and a business that has added one thing so far look
   * identical from here.
   */
  servicesDone?: boolean;
  /** Record that answer, and move the setup on. */
  onServicesDone?: () => void;
  /**
   * Any live page, or ANY active smart link, a contact form included.
   *
   * Separate from `is_reachable`, which the stats route restricts to booking
   * and payment links. That rule is right for "is this business open"; this one
   * answers "can somebody looking for them land anywhere of theirs", which is
   * what the first station asks and nothing more.
   */
  findableByLink?: boolean;
  /**
   * Has a human confirmed the clock and the currency?
   *
   * Step 0, and the only one with no way past it — see `ClockAndCurrencyCard`
   * for why these two cannot be deferred like the rest.
   */
  clockConfirmed?: boolean;
  /** Fired once both are stored, so the host can re-read and move on. */
  onClockConfirmed?: () => void;
  /** The owner has said they do not want a link. From `dismissed_setup_steps`. */
  websiteSkipped?: boolean;
  /** Record that, which also ends the setup where no mailbox is offered. */
  onSkipWebsite?: () => void;
  /** Bring the link step back for an owner who changed their mind. */
  onUnskipWebsite?: () => void;
  /** They do not want the mailbox read, for now. */
  mailboxSkipped?: boolean;
  onSkipMailbox?: () => void;
  /** Something went live: re-read the stats so the gates and tabs catch up. */
  onReachChanged?: () => void;
  /**
   * The mailbox lead channel, read once by the page.
   *
   * Two surfaces on this card need it and must not disagree: the connections
   * column offers to set it up, and readiness says out loud when it is running
   * with replies switched off — the one state where every enquiry is filed
   * correctly and no client ever hears back.
   */
  inboxChannel?: InboxChannelStatus | null;
  /*
   * The assistant panel, which lives below this card on the page.
   *
   * The button is here rather than on the panel itself because the panel is
   * hidden by default and a control you can only reach by finding the thing it
   * reveals is not a control. The card owns the button; the page owns the
   * panel and the flag.
   */
  assistantOpen?: boolean;
  onToggleAssistant?: () => void;
  /*
   * The assistant panel, rendered by the page and placed here.
   *
   * Passed in rather than built here because the page owns the chat — its ref,
   * its handlers, and the thirty-odd places that write into it. This card only
   * decides WHERE it sits, which is directly below the journey, where the
   * button that opens it can still be seen.
   */
  assistantSlot?: React.ReactNode;
}


/**
 * The advisor card when the engine has nothing pending.
 *
 * Two states, and no stage narration between them. Before the business is
 * published there is one thing worth doing and a button that does it. After
 * that, the honest line is that nothing has been found — the vectors strip
 * directly below already says how much of the business can be read yet.
 */
function AdvisorIdleCard({
  isSetup,
  isRTL,
  t,
  onPublish,
}: {
  isSetup: boolean;
  isRTL: boolean;
  t: (key: string) => string | undefined;
  onPublish: () => void;
}) {
  return (
    <div
      className="adv"
      style={{
        marginTop: '16px',
        background: 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        borderRadius: '18px',
        padding: isSetup ? '20px 22px' : '16px 22px',
        boxShadow: '0 6px 20px -10px rgba(16,22,42,0.25)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
        {/*
          ───────────────────────────────────────────────────────────────────────
          THE ADVISOR'S MARK, THE SAME ONE IT USES ONCE IT HAS SOMETHING TO SAY.

          This was a saturated orange gradient circle holding a white filled
          TICK, with a coloured glow under it. Three things wrong at once:

            · a tick means DONE. This card's own words are "watching, nothing to
              advise yet" — it has concluded nothing, and the one glyph on it
              claimed a result;
            · at 32px a bright filled circle beside no other colour reads as an
              eyeball or an avatar placeholder, not as a mark that means
              anything;
            · the gradient plus a 0.4-opacity glow is the loudest element on a
              dashboard whose message here is that there is nothing to look at.

          `InsightAdvisorCard` had already settled all three for the loaded
          card, and its comment is the reasoning: the gradient circle "read as a
          decoration or an avatar placeholder", and "a 30px block of saturated
          orange beside orange text is two loud things in one line". So the
          tint, the rounded square, the stroked `Bot`, and no glow.

          Using the SAME mark is the point. The advisor before it has anything to
          report and the advisor reporting are one worker, and a reader should
          not have to learn two symbols for it — which is the same argument that
          put `Bot` on the agents card and the bookings tab.
          ───────────────────────────────────────────────────────────────────────
        */}
        <span
          style={{
            width: isSetup ? '38px' : '30px',
            height: isSetup ? '38px' : '30px',
            /* A rounded square, not a circle: the circle is what made it read
               as an eye. Matches the loaded card's 9px at its size. */
            borderRadius: isSetup ? '11px' : '9px',
            background: 'rgba(249,115,22,0.14)',
            color: '#F97316',
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Bot
            style={{ width: isSetup ? '20px' : '16px', height: isSetup ? '20px' : '16px' }}
            strokeWidth={2.25}
          />
        </span>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#F97316', letterSpacing: '0.02em' }}>
            {t('advisor.eyebrow') || 'Your advisor'}
          </div>

          {isSetup ? (
            <>
              <h3
                style={{
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                  fontSize: '19px',
                  fontWeight: 600,
                  letterSpacing: '-0.02em',
                  color: 'var(--v2-text-primary)',
                  margin: '6px 0 8px',
                }}
              >
                {t('advisor.headline.setup') || 'Everything is built. None of it is on.'}
              </h3>
              <p style={{ fontSize: '14px', color: 'var(--v2-text-secondary)', lineHeight: 1.55, marginBottom: '16px' }}>
                {t('advisor.desc.setup') || 'I can\'t tell you anything about your business until your business is reachable. One button changes that, and I\'ve done the rest.'}
              </p>
              <button
                onClick={onPublish}
                /*
                 * The page's one CTA, painted from the same place as the
                 * Needs-you card's buttons.
                 *
                 * It was a two-stop gradient with its own orange shadow. The
                 * eyebrow and the mark above it KEEP the raw accent, because
                 * they say whose voice this is and are not pressed; the button
                 * is pressed, so it follows the platform token and takes
                 * `ap-primary-lift`, which is what deepens the fill in dark
                 * mode instead of hanging an orange halo off it.
                 *
                 * The size stays: this is a full-width panel CTA, not a row
                 * action, so it keeps `text-sm px-4 py-2.5` rather than the
                 * list's `text-xs px-3 py-1.5`.
                 */
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold rounded-xl ap-primary-lift transition-all hover:brightness-110 active:scale-[0.97]"
                style={{ background: 'var(--v2-primary)', color: '#fff' }}
              >
                {t('advisor.action.publish') || 'Publish it'}
              </button>
            </>
          ) : (
            <div style={{ fontSize: '13px', color: 'var(--v2-text-secondary)', marginTop: '2px' }}>
              {t('advisor.eyebrow.waiting') || 'Watching, nothing to flag right now'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Helper to get current date info
function useDateInfo(t: (key: string) => string | undefined) {
  const now = new Date();
  const dayKeys = ['day.sun', 'day.mon', 'day.tue', 'day.wed', 'day.thu', 'day.fri', 'day.sat'];
  const monthKeys = ['month.jan', 'month.feb', 'month.mar', 'month.apr', 'month.may', 'month.jun', 'month.jul', 'month.aug', 'month.sep', 'month.oct', 'month.nov', 'month.dec'];
  const dayName = t(dayKeys[now.getDay()]) || ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getDay()];
  const monthName = t(monthKeys[now.getMonth()]) || ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][now.getMonth()];
  const dateStr = `${now.getDate()} ${monthName}`;
  return { dayName, dateStr };
}

// ===========================
// Component
// ===========================

export function LiveDashboard({
  userName,
  gaps,
  automations,
  handlers,
  onGapsChanged,
  greeting = 'morning',
  setupItems = [],
  setupShape = UNKNOWN_SHAPE,
  readinessAttention = [],
  onRepairConnection,
  channelPerformance,
  pendingActions,
  actionError,
  onChannelsChanged,
  isReachable,
  ownedSurfaces,
  funnelStats,
  weeklyStats,
  pipelineStages = [],
  milestoneData,
  autonomousWorkData = [],
  briefing,
  onConfigureClick,
  onAction,
  catalogue,
  onOpenService,
  servicesDone = false,
  onServicesDone,
  findableByLink = false,
  clockConfirmed = true,
  onClockConfirmed,
  websiteSkipped = false,
  onSkipWebsite,
  onUnskipWebsite,
  mailboxSkipped = false,
  onSkipMailbox,
  onReachChanged,
  inboxChannel,
  assistantOpen = false,
  onToggleAssistant,
  assistantSlot,
}: LiveDashboardProps) {
  const { t, isRTL, formatCurrency, language } = useLanguage();

  // Format date with proper locale (Hebrew months for Hebrew, etc.)
  /**
   * The business's own zone, for anything that has to name a date.
   *
   * The briefing carries it; before that arrives this is UTC, which is wrong by
   * at most a day at the edges and is at least the SAME wrong for every reader.
   * Defaulting to the browser would make one business's timeline read
   * differently depending on where it was opened.
   */
  const businessTimezone = briefing?.timezone || 'UTC';

  const formatMilestoneDate = useCallback((dateStr: string | undefined): string => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    const locale = language === 'he' ? 'he-IL' : language === 'es' ? 'es-ES' : 'en-US';
    /*
     * Rendered in the same zone the day numbers are counted in.
     *
     * These two disagreed: the numbers floored elapsed UTC milliseconds while
     * the dates printed in whatever zone the browser was in. A node could show
     * a date from one day and a day number from another, and the today marker
     * was a full day behind the dates the reader was counting.
     */
    return date.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      timeZone: businessTimezone,
    });
  }, [language, businessTimezone]);
  const { dayName, dateStr } = useDateInfo(t);

  // Greeting text based on time of day
  const greetingText = t(`myday.greeting.${greeting}`) || {
    morning: 'Good morning',
    afternoon: 'Good afternoon',
    evening: 'Good evening'
  }[greeting];
  const { insights, vectorMaturity, autonomousWork, healthSummary, runAction, markSeen, refresh: refreshInsights, loading: insightsLoading, quietPrompt, answerQuiet, closeQuietPrompt, quiet, showAgain } = useInsights();
  /* Whether the insights have answered at least once: later re-reads (after a
     change on the team card) must not look like the first load. */
  const [insightsLoadedOnce, setInsightsLoadedOnce] = useState(false);
  useEffect(() => {
    if (!insightsLoading) setInsightsLoadedOnce(true);
  }, [insightsLoading]);

  // What the detection engine currently has to say. Anything already acted on,
  // snoozed or dismissed is not pending, so it never reaches the card.
  /*
   * What the advisor carries: things to act on, and things that have just
   * stopped needing action.
   *
   * A resolved insight rides along for a day so the owner sees that what they
   * were told about sorted itself out. It is deliberately NOT counted as
   * pending anywhere else — `automatableNow` below reads this list, and
   * offering to automate something already resolved would be the same mistake
   * as the card that went on asking to chase an invoice after it was paid.
   */
  const resolvedInsights = useMemo(
    () => insights.filter(insight => insight.status === 'resolved'),
    [insights]
  );

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * `isOpenStatus`, NOT A SECOND COPY OF THE LIST.
   *
   * This read `status === 'new' || status === 'viewed'` — the old two-status
   * definition of open. `OPEN_STATUSES` gained `'snoozed'` when D5 was fixed,
   * because a snoozed row that no reader could see was a permanent hide AND a
   * duplicate generator. That fix landed in the repository and never reached
   * here, so `findActive` deliberately returned a snoozed insight and this
   * line dropped it again: invisible in the carousel, uncounted in
   * `automatableNow`, and present in neither partition.
   *
   * Safe to show everything that arrives: the repository already pairs the
   * status filter with `snoozed_until.is.null,snoozed_until.lt.now`, so a
   * snooze that has NOT run out never reaches this component. Open is not the
   * same as visible, and the expiry filter is what separates them.
   *
   * Derived from the shared list for the same reason `isOpenStatus` itself is:
   * two copies of a status list drift the day a status is added, which is
   * precisely what happened here.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const pendingInsights = useMemo(
    () => insights.filter(insight => isOpenStatus(insight.status)),
    [insights]
  );

  /*
   * Work an agent took over and is still doing.
   *
   * Neither pending (nothing is asked of the owner) nor resolved (it is not
   * finished). `handleInsightAutomate` moves the insight here, and until now
   * that removed it from every bucket at once — the owner pressed "handle this
   * for me" and the card vanished, which reads exactly like losing the work
   * rather than delegating it.
   */
  const automatedInsights = useMemo(
    () => insights.filter(insight => insight.status === 'automated'),
    [insights]
  );

  /*
   * What the carousel shows: open first, then what an agent is doing, then the
   * recently settled.
   *
   * Resolved ones go last deliberately. They need no decision, so putting them
   * ahead of something that does would make the owner page past good news to
   * reach the work. Automated ones sit between: no decision either, but they
   * describe something still in flight, which is worth seeing before a receipt.
   */
  const carouselOrder = useMemo(
    () => [...pendingInsights, ...automatedInsights, ...resolvedInsights],
    [pendingInsights, automatedInsights, resolvedInsights]
  );

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * ONE CARD PER PROBLEM, WITH ITS PARTS INSIDE IT.
   *
   * "You keep adding duplicated cards… few cards on the same issue separated."
   *
   * Thirteen cards for about seven problems: four were the same unpaid
   * invoices at four different totals, four were the same nine people. Every
   * figure was right and every card was a different SLICE, which is unreadable
   * precisely because each one looks authoritative on its own.
   *
   * A part is folded only when its parent is on screen too — see
   * `foldsIntoVisibleParent`. Nothing is dropped from the data: the row still
   * exists, still carries its own coverage, and the parent now shows it as a
   * line, so the owner reads "₪8,246 outstanding, of which ₪4,871 is overdue"
   * instead of two cards arguing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const advisorInsights = useMemo(() => {
    const visible = new Set(
      carouselOrder.map(i => i.detector_id).filter((id): id is string => typeof id === 'string')
    );

    const partsByParent = new Map<string, typeof carouselOrder>();
    const top: typeof carouselOrder = [];

    for (const insight of carouselOrder) {
      const parent = cardThisBelongsInside(insight, visible);

      if (parent === null) {
        top.push(insight);
        continue;
      }
      const siblings = partsByParent.get(parent) ?? [];
      siblings.push(insight);
      partsByParent.set(parent, siblings);
    }

    /* Hand each parent its parts, so the card can list them. */
    return top.map(insight => {
      const parts = typeof insight.detector_id === 'string'
        ? partsByParent.get(insight.detector_id)
        : undefined;
      return parts && parts.length > 0 ? { ...insight, parts } : insight;
    });
  }, [carouselOrder]);

  /*
   * The agents the OPEN advisor cards are offering, for YourStaffCard's "Your
   * advisor recommended this". The advisor's own lookup, so the two can never
   * name different agents for the same card.
   */
  const recommendedAgents = useMemo(() => {
    const out: Record<string, string> = {};
    for (const insight of pendingInsights) {
      const id = automationForInsight({
        detector_id: insight.detector_id,
        paired_process_id: insight.paired_process_id,
      })?.id;
      /* The card's own title is the reason: the finding that made the advisor
         offer this agent, already in the owner's language. */
      if (id && !out[id]) out[id] = insight.title;
    }
    return out;
  }, [pendingInsights]);
  /**
   * How many pending insights the kernel could take over right now.
   *
   * Eligibility is per detector, not per insight — `draft_reply_templates` is
   * advisory and can never run unattended, however many insights point at it.
   * The registry is plain data with no server imports, so the count is made
   * here rather than round-tripped.
   */
  const automatableNow = useMemo(
    () => pendingInsights.filter(
      // The insight's own paired process, not a second lookup by detector id:
      // the row already carries what its detector declared.
      insight => getProcess(insight.paired_process_id)?.eligibleForAutomation
    ).length,
    [pendingInsights]
  );

  /**
   * The automations the platform can run for this business, in whatever state.
   *
   * Running, turned down and not-yet-answered all appear. An earlier version
   * kept only the undecided, which made approval one-way: the moment an owner
   * said yes, the automation left the only screen it was ever shown on, so
   * there was nowhere to see it working and nowhere to turn it off.
   *
   * Handed to the team card (YourStaffCard), which shows and switches them, and
   * to the advisor, which only reads them to say whether an insight's work is
   * already being chased. The advisor no longer gives them pages of their own.
   */
  const operationalPending = useMemo(
    () => automations ?? [],
    [automations]
  );

  /**
   * Record an approval or a refusal, then refresh.
   *
   * The card does not keep its own copy of the answer: the parent refetches and
   * stops sending the item, which is what makes the page leave the carousel.
   * One source of truth for what is still undecided.
   */
  const handleOperationalDecide = useCallback(
    async (
      id: string,
      approve: boolean,
      settings?: { hoursBefore: number; notifyClient: boolean; notifyOwner: boolean }
    ) => {
      try {
        const response = await fetch('/api/business-os/automations/operational', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          /*
           * The settings go with the answer, so the lead time the owner picked
           * before pressing Approve is the one the first reminder uses. Spread
           * rather than always sent: the route reads an absent field as "do not
           * change", which is what the other three automations need.
           */
          body: JSON.stringify({ id, enabled: approve, ...(settings ?? {}) }),
        });

        /*
         * A REFUSAL MUST NOT LOOK LIKE NOTHING HAPPENING.
         *
         * The result was discarded, so a 400 and a success were the same
         * gesture: the card advanced, the list refreshed, and the automation
         * was exactly as it had been. Two automations were refused by the
         * route for two months — their ids were missing from its schema — and
         * pressing "yes, handle it" on either did nothing, silently, with
         * nothing anywhere to say why.
         *
         * Logged rather than thrown: the card has already moved on and the
         * refresh below will show the switch still off, which is the truth.
         * What was missing was any record that the owner asked at all.
         */
        if (!response.ok) {
          const detail = await response.json().catch(() => null);
          logger.error(
            { id, approve, status: response.status, error: detail?.error },
            'The operational automation decision was refused'
          );
        }
      } finally {
        onGapsChanged?.();
        /* A chaser switched on or off changes the journey timeline's running
           count, which comes with the insights. */
        void refreshInsights();
      }
    },
    [onGapsChanged, refreshInsights]
  );

  /**
   * Save an owner notification, with NO `enabled` in the body.
   *
   * That omission is the whole point. The route reads an absent `enabled` as "no
   * decision" and writes only the notification, so switching "tell me" off on an
   * automation nobody has answered cannot be recorded as a decline of it.
   *
   * Rethrown rather than swallowed, so the card reverts its switch: this one is
   * saved as it moves and has no later Approve press to correct it.
   */
  const handleOperationalNotify = useCallback(
    async (id: string, next: { alertOwner: boolean }) => {
      const response = await fetch('/api/business-os/automations/operational', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...next }),
      });
      if (!response.ok) throw new Error(`Save failed: ${response.status}`);
      onGapsChanged?.();
    },
    [onGapsChanged]
  );

  const [currentInsightIndex, setCurrentInsightIndex] = useState(0);
  const [automationConfig, setAutomationConfig] = useState<{
    processId: string;
    suggestedParams: Record<string, unknown>;
  } | undefined>(undefined);

  /*
   * Insights come and go as the engine runs; keep the pointer inside the list.
   *
   * Insight pages only. The chasers were pages of this carousel, after the
   * insights; they now live on the team card (YourStaffCard). The advisor still
   * READS them, through `operational`, to say whether an insight's work is
   * already being chased, but no position of the carousel belongs to one.
   */
  const advisorPageCount = advisorInsights.length;

  useEffect(() => {
    if (currentInsightIndex >= advisorPageCount) {
      setCurrentInsightIndex(0);
    }
  }, [advisorPageCount, currentInsightIndex]);

  /*
   * Tell the server what the card is actually showing.
   *
   * The page the owner is on, not the whole list: an insight three pages back
   * in the carousel has not been seen, and counting it would make "shown a few
   * times" mean "existed a few times".
   *
   * `markSeen` is idempotent per insight for the life of this mount, so the
   * dependency on the index is what makes paging forward register each one
   * exactly once.
   */
  useEffect(() => {
    const shown = advisorInsights[currentInsightIndex];
    if (shown?.id) markSeen(shown.id);
  }, [advisorInsights, currentInsightIndex, markSeen]);

  const handleInsightAction = useCallback(async (
    action: 'run' | 'snooze' | 'dismiss',
    insightId: string,
    params?: Record<string, unknown>
  ) => {
    const success = await runAction(insightId, action, params);
    // Reported back so the card can stop its "done" animation rather than
    // narrating a job the server refused to start.
    if (!success) return false;

    if (action === 'run') {
      // A process that can be automated is offered right after it is run once.
      const insight = pendingInsights.find(i => i.id === insightId);
      if (insight?.paired_process_id && insight.eligible_for_automation) {
        setAutomationConfig({
          processId: insight.paired_process_id,
          suggestedParams: insight.process_parameters || {},
        });
      }
    }

    return true;
  }, [runAction, pendingInsights]);

  const handleInsightAutomate = useCallback(async (insightId: string, params: Record<string, unknown>) => {
    const success = await runAction(insightId, 'automate', params);
    if (success) {
      setAutomationConfig(undefined);
      await refreshInsights();
    }
    /*
     * RETURNED, so the card can tell a refusal from a success.
     *
     * It already knew — `runAction` reports it — and threw the answer away,
     * which made the card's own guard (`if (done === false) return`) dead code
     * against a prop typed `Promise<void>`. The card then said "Done · I'll
     * keep an eye on this for you" over a server that had refused: measured on
     * a live account, a card worth ₪4,600, no agent created and the insight
     * still `new` the next morning.
     */
    return success;
  }, [runAction, refreshInsights]);

  const handleDeclineAutomate = useCallback(() => setAutomationConfig(undefined), []);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT IS ALREADY WORKING, SO NO CARD OFFERS IT TWICE.
   *
   * Detectors overlap by design: `cash_ar_overdue` reports invoices past their
   * due date and `cash_revenue_at_risk` reports everything outstanding, and on
   * this account the same four invoices appear in both. They reach the same
   * process, so they are offered the same agent — and switching it on from one
   * card left the other still saying "want me to handle this from now on?"
   *
   * Read once here rather than per card: the carousel renders one component,
   * and a fetch inside it would fire on every page turn.
   *
   * Re-read on the same event the running-agents card listens for, so
   * installing from one card updates what every other card believes.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [installedAutomationIds, setInstalledAutomationIds] = useState<string[]>([]);
  /* The same rows the ids came from. Kept beside rather than instead of, so
     every existing reader of the ids is untouched. */
  const [installedAgents, setInstalledAgents] = useState<InstalledAgentRow[]>([]);

  const loadInstalledAutomations = useCallback(async () => {
    try {
      const response = await fetch('/api/business-os/automation-agents');
      if (!response.ok) return;
      const body = await response.json();
      if (!body.success) return;

      /*
       * ─────────────────────────────────────────────────────────────────────
       * KEEP THE ROWS, NOT ONLY THEIR IDS.
       *
       * This response already carries what each agent last did and when it
       * runs next — the same facts the team card below renders — and
       * every one of them was being thrown away here.
       *
       * The card needs them to QUOTE the list rather than describe it. An
       * owner could not tell which automation was handling their money
       * because the card wrote its own sentence about coverage while the
       * list, on the same screen, reported runs and results; once the card
       * shows the agent's own row the two cannot disagree, because there is
       * only one fact.
       * ─────────────────────────────────────────────────────────────────────
       */
      const rows = (body.data as InstalledAgentRow[]).filter(row => row.automationId);
      setInstalledAgents(rows);
      /* Paused counts as installed. The owner has already answered this
         question, and re-offering it is how a pause turns into a nag. */
      setInstalledAutomationIds(rows.map(row => row.automationId));
    } catch {
      /* Silent: the worst case is a card offering an agent that is already
         installed, which the install itself handles idempotently. */
    }
  }, []);

  useEffect(() => {
    loadInstalledAutomations();

    /*
     * Also re-read the insights, which carry the journey timeline's
     * `runningAutomations` and handover date. The team card (YourStaffCard)
     * adds, pauses and removes duties and announces each change with this
     * event; without the re-read the timeline kept its old count until the
     * page was reloaded.
     */
    const onInstalled = () => {
      loadInstalledAutomations();
      void refreshInsights();
    };
    window.addEventListener('business-os:automation-installed', onInstalled);
    /* A record a card is about changed (a task completed): the server has
       re-asked that card's detector, so read the cards again. */
    const onInsightsChanged = () => void refreshInsights();
    window.addEventListener('business-os:insights-changed', onInsightsChanged);
    return () => {
      window.removeEventListener('business-os:automation-installed', onInstalled);
      window.removeEventListener('business-os:insights-changed', onInsightsChanged);
    };
  }, [loadInstalledAutomations, refreshInsights]);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE OFFER BELONGS TO THE CARD THAT EARNED IT.
   *
   * `automationConfig` is set after a successful run and cleared only when the
   * owner accepts or declines. The carousel renders ONE card component for
   * every page, so paging away left it set — and `canAutomate` reads it, so the
   * next eligible insight showed an automation offer belonging to the previous
   * one.
   *
   * The sibling of the `cardState` leak fixed in `InsightAdvisorCard`: one
   * press on the invoice card put a green "Done" on all thirteen pages. Both
   * halves had to go, or the offer would simply have followed the tick around.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    setAutomationConfig(undefined);
  }, [currentInsightIndex]);

  /*
   * `accountAgeDays` is gone from this component, and with it the last thing
   * the dashboard decided by counting from signup.
   *
   * It used to gate what was shown at all — funnel on day 4, milestones on 18,
   * vectors on 60, replay on 90 — and that went first, because the number comes
   * from `business_profiles.created_at`: re-running the onboarding chat
   * recreates the row, resets the age to 1, and emptied the dashboard of a
   * business that had been running for months. The timeline scrubber was the
   * last holdout, still lighting "Day 4 · First visitors" on the fourth day
   * whether or not anyone had visited.
   *
   * Every node now carries its own date. Nothing here can be reset by
   * rewriting a row, because a booking cannot be un-taken.
   */

  const { capabilities, status: capabilitiesStatus } = useCapabilities();

  /**
   * Channels is gated on the ASK, not on the age.
   *
   * Somebody who ticked "Connect Facebook, Instagram or Google" in the
   * onboarding chat gets the card; somebody who did not never sees it.
   *
   * Hidden while the capabilities request is loading or failed — the opposite
   * of how the pipeline below treats the same uncertainty. The reasoning
   * inverts with the consequence: a card shown by mistake is the platform
   * pushing an integration at someone who already declined it.
   */
  /**
   * Already connected counts as asking.
   *
   * The capability answers "did they tick the box in the onboarding chat?",
   * which is the only way to know about a business that WANTS channels and has
   * not connected anything yet. It cannot be the whole test, because it is a
   * row in a table that has to be seeded and backfilled — and until it is, a
   * business with a live Facebook Page and a live GA4 property was being shown
   * no channels at all. Connected accounts are a fact on the ground; no
   * migration is required to believe them.
   *
   * Read off the readiness items rather than fetched again: the dashboard
   * already computes them from `s.channels` on the stats call.
   */
  const hasConnectedChannel = setupItems.some(
    item => (item.id === 'meta_insights' || item.id === 'google_business') && item.completed
  );

  /**
   * Did this business ASK to see where its clients come from?
   *
   * Note what this no longer decides: whether the card is on the page. The card
   * answers two questions — how a client can reach you (your site, your landing
   * pages, your smart link) and where they came from (connected accounts) — and
   * the onboarding question was only ever about the second. Gating the whole
   * card on it hid a business's only booking link behind an answer about
   * Instagram, with nothing anywhere able to switch it back on.
   *
   * All it decides now is the LABEL on the connections control: a reader who
   * asked gets "Show connections", a reader who declined gets a sentence saying
   * what is behind it. Either opens the same column, and connecting is the
   * activation — `hasConnectedChannel` turns this true on its own from then on.
   */
  const connectionsWanted =
    hasConnectedChannel || (capabilitiesStatus === 'ready' && capabilities.has('channel_insights'));

  /**
   * The funnel and its pipeline: shown to a business that has a CRM.
   *
   * Fails OPEN — hidden only when we positively know the capability is off.
   * These are the business's own contacts, so a request that has not answered
   * yet must not blank them.
   */
  const showPipeline = !(capabilitiesStatus === 'ready' && !capabilities.has('crm'));

  /*
   * The Meta and Google steps are never filtered out.
   *
   * They used to follow the same answer as the card, on the reasoning that a
   * business should not be told to connect Facebook and then left with nowhere
   * to see what connecting it produced. The card is now always on the page, so
   * that place always exists — and `setupGraph.ts` had already written down the
   * rule this restores: those steps are present for EVERY business, because the
   * onboarding answer "must not decide whether the business can ever change its
   * mind".
   */
  /*
   * READINESS, PLUS THE ONE THING THE MAILBOX CHANNEL CAN GET WRONG SILENTLY.
   *
   * The row only ever appears for a business this can actually apply to — one
   * with a mailbox connected, or one already running the channel. A business
   * with no mail plugin is not being told to go and get one from a readiness
   * list.
   *
   * Two rows, never both:
   *
   *  · Running with replies switched off. REQUIRED, because it is the only
   *    state where the whole chain works and no client hears back: enquiries
   *    are filed, the CRM looks healthy, and nothing anywhere reports an
   *    error. Nobody can diagnose that from the outside, so readiness says it.
   *
   *  · Mailbox connected, channel not set up. Recommended rather than
   *    required — a business can take a client end to end without it — so it
   *    is visible without holding the account back from "all set".
   */
  const readinessItems = useMemo(() => {
    if (!inboxChannel) return setupItems;

    const repliesOff = inboxChannel.problems.includes('replies_off');

    /*
     * ───────────────────────────────────────────────────────────────────────────
     * CAN AN ENQUIRY REACH THIS BUSINESS AT ALL? The question the rows below
     * were asking in the wrong terms.
     *
     * `replies_off` is an ACCOUNT-level fact — one `lead_autosend_enabled`
     * switch, read in `inboxChannel` whether or not a mailbox exists — but the
     * row that says it out loud was shown only when `channels.length > 0`.
     * That gate reads "a mailbox is connected", and a mailbox is one of two
     * ways an enquiry arrives. The other is a form on one of our own pages,
     * which is how most accounts receive one, and those accounts could not see
     * the row at all.
     *
     * Measured: an owner who asked for lead capture during onboarding, with
     * `lead_autosend_enabled: false` (the column's default, and nothing in
     * onboarding ever sets it). Enquiries would file, the alert email would go
     * to the owner, no client would ever be answered, and no readiness row
     * anywhere said so — while this row's own copy, "Website leads are not
     * being answered", described their situation exactly.
     *
     * A LIVE PAGE IS THE TEST, and specifically not `isReachable`. That flag
     * counts an active smart link, and a booking or payment link captures a
     * booking rather than an enquiry — so a booking-link-only business would
     * be told its enquiries were going unanswered when no enquiry can arrive,
     * which is the "a website they do not have" mistake recorded below. Every
     * recipe in `lib/website-builder/recipes.ts`, the landing one included,
     * carries a `contact_form` block, so a live page of ours DOES mean a form
     * is standing there.
     * ───────────────────────────────────────────────────────────────────────────
     */
    const livePages = (ownedSurfaces?.website ?? 0) + (ownedSurfaces?.landing ?? 0);
    const enquiriesCanArrive = inboxChannel.channels.length > 0 || livePages > 0;

    /*
       ── IT TICKS, IT DOES NOT VANISH ────────────────────────────────────────
       This row was added only while replies were OFF, so switching them on
       removed it from the list entirely. Every other readiness step stays and
       shows a tick, so the one that disappears reads as "did my click do
       anything?" rather than "that is done" — and an owner who wants to check
       later finds no trace of a step they remember answering.

       Present whenever the channel exists, `completed` from the live answer.
       `action` only while there is something to do: a finished step offering a
       button to finish it again is the other half of the same confusion.
    */
    if (enquiriesCanArrive) {
      return [
        ...setupItems,
        {
          /*
           * The id keeps its name. It is read nowhere else — the page switches
           * on `action`, not on this — and renaming it would strand the owner's
           * stored state for the row (its snooze, its place in the list) for no
           * gain. What changed is which businesses see it, not what it is.
           */
          id: 'inbox-channel-replies',
          /* The step reads as its own state. "Website leads are not being
             answered" beside a tick is a sentence arguing with its own icon. */
          title: repliesOff
            ? t('leads.inbox.readiness.replies_off_title') || 'Website leads are not being answered'
            : t('leads.inbox.readiness.replies_on_title') || 'Website leads are answered',
          description: repliesOff
            ? t('leads.inbox.readiness.replies_off_desc') ||
              'Enquiries from your website are being filed, but automatic replies are off, so nobody receives your booking link.'
            : t('leads.inbox.readiness.replies_on_desc') ||
              'Enquiries from your website are filed, and the automatic reply sends them your booking link.',
          completed: !repliesOff,
          required: true,
          action: repliesOff ? 'enable_lead_replies' : undefined,
        },
      ];
    }

    /*
     * OFFERED TO THE BUSINESS IT IS FOR, NOT ONLY TO ONE THAT ALREADY SIGNED IN.
     *
     * This asked for `connectable`, which holds mailboxes ALREADY CONNECTED and
     * without a channel. A business that keeps its own website and has never
     * connected Gmail saw nothing at all — the very business the feature
     * exists for — because the row required the thing it was meant to help
     * them set up. The Channels chip had the same bug and was fixed the same
     * way; setup's first screen signs a mailbox in itself now.
     *
     * Still not offered to everyone. A business we are building a site for is
     * reached through that site, and its form feeds the CRM directly, so the
     * row would be noise.
     *
     * ───────────────────────────────────────────────────────────────────────
     * ONE MAILBOX IS ENOUGH. The row asks for a thing to be SET UP, and once
     * any provider is connected it is.
     *
     * This counted connected channels against `SUPPORTED_PROVIDERS.length`, so
     * a business running Gmail — agent configured, scanning, filing leads —
     * was still told to "define the leads from your own website" because
     * Outlook was unset. Readiness was reporting an unfinished SETUP for
     * something already working, which is the one claim this card cannot
     * afford to get wrong: an owner who sees a completed thing listed as
     * outstanding learns to discount the whole list.
     *
     * Connecting a second mailbox is a real thing some businesses want, and
     * it belongs where mailboxes are managed — not in readiness, which
     * answers "can this business trade yet".
     * ───────────────────────────────────────────────────────────────────────
     */
    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE GATE IS WHAT THE OWNER SAID, NOT WHAT WE WERE ASKED TO BUILD.
     *
     * This read `presence === 'booking_only' || presence === 'none'` — every
     * owner who declined our website. `presence` records only what WE build,
     * so a business keeping its own site and a business with no web presence
     * at all share `booking_only`, and both got this item.
     *
     * For the second group the offer is not merely premature, it is
     * impossible: no site, so no contact form, so no enquiry email, ever. The
     * description told them "your website emails you when somebody fills in
     * your contact form" about a website they do not have.
     *
     * Two stored answers replace it, and BOTH have to be true:
     *
     *   hasOwnWebsite       they have a site of their own
     *   leadsArriveByEmail  its enquiries reach a mailbox — asked as a
     *                       follow-up, because it does not follow: plenty of
     *                       businesses take every enquiry by phone
     *
     * `=== true` on both, deliberately, because null is a real and common
     * value meaning "never asked". Null suppresses the item, which is the
     * recoverable direction: the option is still in the channels card for
     * anyone who goes looking, where an agent offered to somebody it cannot
     * serve is simply a false promise. An owner who answered no is offered
     * the form smart link instead, which works without a mailbox.
     * ───────────────────────────────────────────────────────────────────────
     */
    const readsItsOwnEnquiryMail =
      setupShape.hasOwnWebsite === true && setupShape.leadsArriveByEmail === true;
    const noMailboxAtAll = inboxChannel.channels.length === 0;

    /*
     * ───────────────────────────────────────────────────────────────────────
     * STILL BUILT HERE, BUT NO LONGER APPENDED TO THE END.
     *
     * The ITEM — its title, its sentence, its action — belongs here, because
     * only the dashboard knows whether a mailbox is already connected. What
     * does not belong here is its POSITION: `resolveSetup` walks `SETUP_STEPS`
     * and orders by that list, so a row pushed onto the end of the items array
     * was invisible to the ordering model and came out last whatever it was
     * worth. It ranked below "choose your colours and fonts" for a business
     * whose enquiries arrive by email, and `nextStep` could never point the
     * card's callout at it.
     *
     * `inbox-channel` is now a node in the graph, sitting above the cosmetic
     * steps and carrying the same `hasOwnWebsite && leadsArriveByEmail` rule
     * as `readsItsOwnEnquiryMail` below. So this item is just an item: the
     * graph decides where it goes and whether it applies at all.
     *
     * The shape test stays here as well, deliberately. It is cheap, it keeps
     * this function readable on its own, and `resolveSetup` dropping a step
     * whose item is absent means the two can only ever agree to hide it —
     * never to show something the shape refuses.
     * ───────────────────────────────────────────────────────────────────────
     */
    if (noMailboxAtAll && readsItsOwnEnquiryMail) {
      return [
        ...setupItems,
        {
          id: 'inbox-channel',
          title: t('leads.inbox.readiness.connect_title') || 'Leads from your own website',
          description:
            t('leads.inbox.readiness.connect_desc') ||
            'Your website emails you when somebody fills in your contact form. We can file them as leads and reply with a link to book.',
          completed: false,
          required: false,
          action: 'connect_inbox_channel',
        },
      ];
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * AND THE BUSINESS WHOSE ENQUIRY FORM IS A LINK NOBODY HAS SHARED.
     *
     * Reached only when both rows above declined: no mailbox channel, no live
     * page of ours, and no own-site mail to read. The `website` step says such
     * a business is reachable, and it is — an active booking link is a door.
     * But a booking link only takes somebody who has already decided.
     *
     * THE FORM IS NOT MISSING. `/c/{code}/contact` is a standalone page that
     * exists for every account with no `website_pages` row behind it, so the
     * row does not ask anybody to build anything: the work is knowing the link
     * is there and putting it somewhere clients look. That is why the copy says
     * share rather than create, and why this is not keyed on creating a page.
     *
     * Measured on an owner who said during onboarding that they wanted help
     * capturing leads: two smart links, no page, `lead_autosend_enabled: false`,
     * and not one row on this card about any of it. The question they asked was
     * the one thing readiness never mentioned.
     *
     * RECOMMENDED, NOT REQUIRED. A business genuinely selling off a booking
     * link alone is working, and a required row would call a running account
     * unfinished for declining a door it does not want.
     * ───────────────────────────────────────────────────────────────────────
     */
    if (livePages === 0) {
      return [
        ...setupItems,
        {
          id: 'lead-capture',
          title: t('leads.capture.readiness.title') || 'Share your enquiry form',
          description:
            t('leads.capture.readiness.desc') ||
            'Your booking link takes people who are ready. Your contact form link catches everyone else, files them as a lead and replies with your booking link. Copy it from your links page.',
          completed: false,
          required: false,
          action: 'create_capture_link',
        },
      ];
    }

    return setupItems;
  }, [setupItems, inboxChannel, setupShape, ownedSurfaces, t]);

  /**
   * The journey, built from what happened rather than from how long it has been.
   *
   * The milestone dates come from `/stats` and the unlock anchors from the
   * insight engine's own vector maturity — the same anchors it already uses to
   * decide when a detector may speak. See `buildJourney` for why each node is
   * dated the way it is.
   */
  const journey = useMemo(() => buildJourney({
    accountCreatedAt: vectorMaturity?.journeyAnchors?.accountCreatedAt ?? null,
    firstVisitorAt: milestoneData?.firstVisitor?.date ?? null,
    firstEnquiryAt: milestoneData?.firstEnquiry?.date ?? null,
    // The anchor from vector maturity is the booking's `created_at` — when it
    // was made. The milestone date is the same event from `/stats`; either is
    // right, and preferring the anchor keeps one node and one unlock in step.
    firstBookingAt:
      vectorMaturity?.journeyAnchors?.firstBookingAt ?? milestoneData?.firstBooking?.date ?? null,
    firstClientAt: vectorMaturity?.journeyAnchors?.firstClientAt ?? null,
    convCrossedAt: vectorMaturity?.journeyAnchors?.convCrossedAt ?? null,
    firstAutomationAt: vectorMaturity?.journeyAnchors?.firstAutomationAt ?? null,
    runningAutomations: vectorMaturity?.journeyAnchors?.runningAutomations ?? 0,
    automatableNow,
    vectors: vectorMaturity?.vectors ?? [],
    /*
     * The business's zone, not the reader's.
     *
     * Day numbers count which DATE each event fell on, and dates turn over at
     * different moments in different places. An owner in New Jersey opening
     * this from a hotel in Tel Aviv must see the same journey they saw at home.
     *
     * The briefing is where the dashboard already holds this. Before it
     * arrives, `buildJourney` falls back to UTC rather than to the browser, so
     * the first paint is merely approximate rather than machine-dependent.
     */
    timezone: businessTimezone,
  }), [vectorMaturity, milestoneData, automatableNow, businessTimezone]);

  /*
   * Today, read at render rather than taken from the memo above.
   *
   * `buildJourney` also returns a `todayDay`, and it is correct at the moment
   * it runs — but the memo is keyed on the DATA, which does not change when the
   * date does. A dashboard left open across midnight kept insisting it was
   * yesterday, because nothing had happened to make it recompute.
   *
   * The nodes are facts about the past and belong in the memo. Today does not.
   */
  const todayDay = daysSince(vectorMaturity?.journeyAnchors?.accountCreatedAt, businessTimezone);

  /**
   * The journey as words, in the reader's language.
   *
   * `buildJourney` returns dates and day numbers and stops there; the sentence
   * for each node is composed here, where `t` and the locale live.
   */
  /*
   * What a counted node is counting, in the reader's words.
   *
   * One label used to serve every node with progress — "visitors so far" —
   * which the pricing node then showed while counting bookings. The metric now
   * travels with the progress, and an unrecognised one falls back to a bare
   * "so far" rather than naming the wrong thing.
   */
  const metricLabel = (metric: string): string => {
    /*
     * `t` returns the KEY when it has no translation, not an empty string, so
     * `t(x) || fallback` never falls through — it yields a truthy string and
     * the raw key is what the owner reads. That is how
     * "journey.meta.total_bookings" appeared under the pricing node.
     *
     * The miss has to be detected rather than coalesced.
     */
    const key = `journey.meta.${metric}`;
    const label = t(key);
    if (label && label !== key) return label;

    const generic = t('journey.meta.items');
    return generic && generic !== 'journey.meta.items' ? generic : 'so far';
  };

  const journeyRows = useMemo(() => journey.nodes.map(node => {
    const dated = node.date ? formatMilestoneDate(node.date) : '';
    const counted = node.progress
      ? `${node.progress.current} / ${node.progress.threshold}`
      : '';

    // The headline number. A day when we have one; otherwise the count, for the
    // one unlock measured in visitors; otherwise nothing to say.
    /*
     * What is RUNNING outranks the day it started.
     *
     * The handover node is named "working on its own", and a date cannot
     * answer that — an account that handed over in March and paused in April
     * would still show March. The live count comes first where there is one.
     */
    const top =
      node.running !== null
        ? String(node.running)
        : node.day !== null
        ? t('journey.day', { day: node.day })
        : node.progress
        ? counted
        : node.offered !== null
        ? String(node.offered)
        : '—';

    // The line under the name. Reached says when; counting says when it will
    // be; waiting says what it is waiting for, and never a date.
    /*
     * The date first, where there is one.
     *
     * The handover node read "2 / Working on its own / working on their own" —
     * three lines, the third restating the second. Every other reached node
     * puts the date there, so this one does too when it has it. An automation
     * switched on through the advisor has no stored timestamp, and that is the
     * only case that falls back to naming what the count is.
     */
    const meta =
      node.running !== null
        ? dated || t('journey.meta.running')
        : node.state === 'reached'
        ? dated || (node.progress ? metricLabel(node.progress.metric) : '')
        : node.offered !== null
        ? t('journey.meta.ready')
        : node.progress
        ? metricLabel(node.progress.metric)
        : node.date
        ? t('journey.unlocks', { date: dated })
        : t(`journey.wait.${node.key}`);

    /*
     * What kind of thing this node is, in the reader's words.
     *
     * The four unlock nodes shared one tag, which read "unlock" — a word about
     * the mechanism rather than about what the business gets. Three of them are
     * the insight engine starting to watch something; the fourth is the
     * platform taking a recurring job off the owner, which is not an insight at
     * all and should never have been labelled as one.
     */
    const tag = node.kind !== 'unlock'
      ? null
      : node.key === 'handover'
      ? 'journey.tag.automation'
      : 'journey.tag.insight';

    return {
      key: node.key,
      kind: node.kind,
      state: node.state,
      tag,
      top,
      name: t(`journey.node.${node.key}`),
      meta,
    };
  }), [journey, t, formatMilestoneDate]);

  /*
   * Where the rail fills to, and where "today" sits on it.
   *
   * The line spans 7.1%–92.9% so that it starts and ends at the centre of the
   * first and last node, which are each 1/7 of the row wide. `per` is therefore
   * the distance between two node centres, and the today marker goes in the gap
   * after the last thing that has actually happened.
   */
  const railSpan = 85.8;
  const railStep = railSpan / Math.max(1, journey.nodes.length - 1);
  /*
   * The CONTIGUOUS index, not the last reached one.
   *
   * Handover sits at the end of the row and can be reached at any time — an
   * owner who switches on invoice chasing in week one has reached it without
   * having reached anything between. Filling to the last reached node drew the
   * orange line straight through a retention node still rendered as a grey
   * hollow circle, and put "today" on a node with no date.
   */
  const railFilled = Math.max(0, journey.contiguousReachedIndex) * railStep;
  const todayAt =
    journey.contiguousReachedIndex >= journey.nodes.length - 1
      ? 7.1 + railSpan
      : 7.1 + Math.max(0, journey.contiguousReachedIndex) * railStep + railStep / 2;

  // State
  const [selectedNode, setSelectedNode] = useState<string>(() =>
    pipelineStages.length > 0 ? pipelineStages[0].stage_key : 'lead'
  );
  /*
   * What the owner actually PRESSED on the map, as opposed to what is merely
   * highlighted.
   *
   * `selectedNode` cannot answer that: it is seeded with the first stage before
   * anyone has touched anything, and the tip stepper moves it too. The panel
   * below the map has to tell the two apart — unprompted it should surface the
   * worst leak, which is the thing most worth knowing and nobody would think to
   * click; once a station or a gap IS pressed, that choice wins.
   *
   * Null until the first press, which is precisely the distinction.
   */
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [tipIndex, setTipIndex] = useState(0);
  /*
   * Bumped on every marker press so the tip strip can acknowledge one.
   *
   * `tipIndex` cannot serve: with a single tip it is always 0, so pressing the
   * marker moved nothing and the control looked dead — which is exactly what
   * was reported.
   */
  const [tipPulse, setTipPulse] = useState(0);

  // Update selected node when pipeline stages load
  useEffect(() => {
    if (pipelineStages.length > 0 && selectedNode === 'lead') {
      setSelectedNode(pipelineStages[0].stage_key);
    }
  }, [pipelineStages, selectedNode]);

  // ===========================
  // Derive funnel data from REAL stats
  // ===========================

  const stats: FunnelStats = funnelStats || { found: 0, touch: 0, booked: 0, paid: 0, paidAmount: 0, offSiteActions: 0 };
  /*
   * Memoised, unlike `stats` above: it is a dependency of the verdict memo, and
   * a fresh `{...}` literal every render would make that memo re-run on every
   * render and defeat itself.
   */
  const weekly = useMemo<WeeklyStats>(
    () => weeklyStats || { found: 0, contacts: 0, booked: 0, paidCount: 0, revenue: 0, currency: null },
    [weeklyStats]
  );

  /**
   * The week's money, labelled with what it actually is.
   *
   * Wrapped once rather than repeated: the two render sites below described the
   * same figure and could disagree about its symbol.
   */
  const money = (amount: number) =>
    formatCurrency(amount, { currencyOverride: weekly.currency ?? undefined });

  /*
   * Is anything of this business actually live?
   *
   * This read `websiteItem ? websiteItem.completed : true` — the WEBSITE step
   * in the setup list, defaulting to true when there is no such step. So a
   * business that had declined a website, which is the case where the step is
   * absent, was declared published on the strength of a default: the dashboard
   * said "You're live. Since you published." to someone whose only page was a
   * draft and who had published nothing at all.
   *
   * The real answer is `is_reachable` from the stats call — a live page or an
   * active smart link, either one — because a smart link IS the publication for
   * a business that needs no website. The setup item stays as the fallback for
   * a caller that has not passed the fact.
   */
  const websiteItem = setupItems.find(item => item.id === 'website');
  const hasPublished = isReachable ?? (websiteItem ? websiteItem.completed : false);


  /** The channel actually producing leads, if one is. */
  const topLeadChannel = (() => {
    /* Not `manual`: contacts the owner typed in did not "come from" anywhere,
       and "Most came from Added by you" would credit the owner as a channel. */
    const rows = (channelPerformance?.rows || []).filter(
      row => row.leads > 0 && row.channel !== 'manual'
    );
    if (rows.length === 0) return null;
    const best = rows.reduce((a, b) => (b.leads > a.leads ? b : a));
    return {
      leads: best.leads,
      label: CHANNEL_LABELS[best.channel]?.[language] || CHANNEL_LABELS[best.channel]?.en || best.channel,
    };
  })();

  /**
   * Whether being reachable means a link rather than a site.
   *
   * A business that chose a booking link has no website to publish, and every
   * sentence on this page that told it to publish one was describing work it
   * had already declined. The step is the same — give clients a way to reach
   * you — but the thing to do, and the words for it, are not.
   */
  /**
   * The readiness graph, resolved ONCE for the whole card.
   *
   * It was resolved inside the status memo, and `SystemReadiness` resolves it
   * again from the same two inputs. That was survivable while the second copy
   * only fed a sentence; the reach journey above now renders from it too, and
   * three resolutions of the same question are three chances to disagree on one
   * screen — the exact failure the status line's own comment below describes.
   */
  const setupGraph = useMemo(
    () => resolveSetup(setupItems, setupShape),
    [setupItems, setupShape]
  );

  /**
   * Is the reach journey showing above?
   *
   * The same test in one place, read by both the slot at the top and the
   * readiness card below, so the path and the list can never both claim the
   * screen — or both leave it empty.
   */
  /*
   * `showReachJourney` is gone with the card it gated.
   *
   * It decided whether the reach journey took the lifecycle rail's slot. The
   * journey now lives inside `SystemReadiness`, which resolves the same graph
   * and renders it there, so nothing on this screen has to choose between the
   * two any more. Both the setup view and the phase logic below were moved off
   * it in the same change — they ask about the PHASES, not about the graph.
   */

  /**
   * Is the services panel drawing?
   *
   * Asked once and read twice, because the journey below has to know: it stands
   * its callout down when something above it has already named the next move,
   * and a panel that renders nothing must not silence the only sentence left.
   * Two separate tests of the same condition is how that goes wrong quietly.
   */
  /**
   * THE BUSINESS PROFILE COMES FIRST, WITH OR WITHOUT A CATALOGUE.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A service editor is a strange first screen for a business that has no name,
   * no trade and no address. That name goes on the booking page, on every
   * invoice and in every email, so a service finished first is finished on top
   * of a blank — and the business type decides the shape of the rest of the
   * setup.
   *
   * It is also the one step owed by an account with NOTHING to sell, which is
   * why the panel below renders for an empty catalogue too.
   *
   * Read off the item the page already computed from `profile_readiness`, so
   * this agrees with the readiness list and the settings chips rather than
   * deciding for itself what a complete profile is.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const profileItem = setupItems.find(item => item.id === 'profile');
  const profileOutstanding = Boolean(profileItem && !profileItem.completed);

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE SETUP IS A SEQUENCE, AND THIS IS WHERE IT IS KEPT.
   *
   *   1  the business profile   who you are. Goes on the page, the invoice and
   *                             every email, so nothing below it means much
   *                             until it is answered.
   *   2  your services          what you sell. Each names its own requirements
   *                             in its own editor.
   *   3  being found            how a client reaches you, which depends
   *                             entirely on what the interview was told.
   *
   * Step 3 is NOT "build a website". The `website` item already branches on the
   * answer — `publish_website` for a business we are building a site for,
   * `create_booking_link` for one that kept its own — and this reads that item
   * rather than deciding again. A business with its own site is reached two
   * ways at once, so it gets the second button as well: a link to book through,
   * and the mailbox that turns its site's enquiries into leads.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const websiteItemForSetup = setupItems.find(item => item.id === 'website');

  const firstStep = useMemo(() => {
    if (!onAction) return null;

    /* `t` returns the KEY when a translation is missing, so fall back by hand. */
    const tr = (key: string, fallback: string) => {
      const value = t(key);
      return value === key ? fallback : value;
    };

    /*
     * Phase 3 has its own card now — see `BeingFoundCard`. It needs state this
     * slot cannot carry: it fetches the booking link, publishes it in place,
     * shows the address to copy, and offers a skip. A `FirstStep` is a title, a
     * sentence and a button.
     */
    if (!profileOutstanding) return null;

    const missing = profileItem?.missing ?? [];
    const firstDraft = (catalogue ?? []).find(service => service.status !== 'active');

    return {
      title: tr('setup.profile.todo', 'Tell me about your business'),
      /* What is actually missing, in the words the form uses, because "complete
         your profile" sends nobody anywhere. */
      body: missing.length
        ? `${tr('readiness.stillNeeds', 'Still needs:')} ${missing.join(' · ')}`
        : tr('setup.profile.why', 'Your name, trade and address go on your booking page, your invoices and every email you send.'),
      cta: tr('setup.profile.cta', 'Add your details'),
      onPress: () => onAction('complete_profile'),
      /* Only here. After the profile the catalogue genuinely is next; after the
         catalogue the owner has just said they are done with it. */
      then: firstDraft
        ? tr('services.panel.then', 'Then: {name}').replace('{name}', firstDraft.service_name)
        : null,
    };
  }, [profileOutstanding, profileItem, onAction, t, servicesDone, websiteItemForSetup, setupShape, catalogue]);

  /**
   * Is the setup panel drawing?
   *
   * Asked once and read twice, because the journey below has to know: it stands
   * its callout down when something above it has already named the next move,
   * and a panel that renders nothing must not silence the only sentence left.
   * Two separate tests of the same condition is how that goes wrong quietly.
   */
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A VISIT IS NOT AN ARRIVAL.
   *
   * This counted `found` — visitors over 30 days — and that made the guard
   * trip on the owner's own curiosity. Opening your own booking link to see
   * what a client sees registers a visit, and the setup view vanished
   * mid-setup, replaced by a dashboard of zeroes. Reported as "why am I here?",
   * with contacts, bookings and payments all still at zero.
   *
   * What marks a business as running is somebody actually turning up: a
   * contact, a booking, a payment. Those cannot be produced by looking at your
   * own page, and any one of them is enough to say this account has left the
   * setup behind.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const nobodyHasArrived =
    (stats.touch ?? 0) === 0 && (stats.booked ?? 0) === 0 && (stats.paid ?? 0) === 0;

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * A PHASE IS ANSWERED WHEN IT IS DONE **OR** DECLINED.
   *
   * Without this the setup could not end. `showReachJourney` is true while
   * anything compulsory is outstanding, and `website` is `mandatory: 'always'`
   * — so an owner who said "I do not need a booking link" stayed in the setup
   * view permanently, looking at a one-line card with the whole dashboard
   * hidden behind it. The same for a business that never wants the site we
   * offered to build, and for one that declines the mailbox.
   *
   * Declining is not completing, and nothing here pretends otherwise: the
   * readiness graph still reports the gap, the stations still show it, and the
   * publish gates still refuse. What changes is only whether the dashboard goes
   * on treating this account as mid-setup — which is a question about the
   * owner's attention, not about the business being ready.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /**
   * Is the mailbox stage still an open question?
   *
   * The same four conditions `everyPhaseAnswered` reads for it, so the card
   * that asks and the flag that waits cannot disagree — the disagreement being
   * precisely what left a setup with nothing on screen to finish.
   */
  const mailboxStillOwed =
    setupShape.hasOwnWebsite === true
    && setupShape.leadsArriveByEmail === true
    && !mailboxSkipped
    && (inboxChannel?.channels?.length ?? 0) === 0;

  const everyPhaseAnswered =
    !profileOutstanding
    && servicesDone
    && (websiteItemForSetup?.completed === true || websiteSkipped)
    && (
      mailboxSkipped
      || (inboxChannel?.channels?.length ?? 0) > 0
      || setupShape.hasOwnWebsite !== true
      || setupShape.leadsArriveByEmail !== true
    );

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE WALKTHROUGH COUNTS PHASES. THE GRAPH COUNTS CONFIGURATION.
   * ───────────────────────────────────────────────────────────────────────────
   * The line under the greeting counted `setupGraph.mandatoryDone` of
   * `mandatoryTotal` even while the owner was mid-walkthrough, and those are
   * the graph's compulsory NODES — which know nothing about the phases the
   * cards actually walk. So the greeting read "6 of 6 essentials done"
   * directly above a card still asking a question: every compulsory node was
   * satisfied, and the catalogue, the link and the mailbox were still open.
   *
   * Built from the same four clauses as `everyPhaseAnswered` above, in the
   * same order the cards ask them, so the count and the flag cannot disagree.
   * The mailbox is counted only where it is offered at all — a business
   * without its own site is never asked, and must not be told it is one step
   * short of finishing something it was never shown.
   */
  const setupPhases: boolean[] = [
    !profileOutstanding,
    servicesDone,
    websiteItemForSetup?.completed === true || websiteSkipped,
  ];
  if (setupShape.hasOwnWebsite === true && setupShape.leadsArriveByEmail === true) {
    setupPhases.push(mailboxSkipped || (inboxChannel?.channels?.length ?? 0) > 0);
  }
  const phasesAnswered = setupPhases.filter(Boolean).length;
  const phasesTotal = setupPhases.length;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * TELL THE TAB BAR WHEN THE WALKTHROUGH IS OVER.
   *
   * The bar cannot work this out for itself. It reads `setup-status`, which
   * answers about STEPS — and the steps say "a service is live" the moment the
   * first one is published, which is the middle of the setup, not the end of
   * it. So Money, Online presence and Business overview all opened while the
   * owner was still being walked through, and the walkthrough carried on
   * underneath a full navigation bar.
   *
   * This component is the only place that knows: `everyPhaseAnswered` is the
   * question "has the owner finished being walked through", and it includes the
   * phases a step list cannot see — a catalogue declared finished, a website
   * skipped, a mailbox declined.
   *
   * Written to the same session key the bar already reads and announced on the
   * same event it already listens for, so nothing new is invented to carry it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * AND THE ANSWER IS `setupMode`, NOT `everyPhaseAnswered`. THIS COST A
   * PRODUCTION ACCOUNT ITS NAVIGATION.
   *
   * `everyPhaseAnswered` asks whether the owner has pressed through every
   * phase of the walkthrough, and one of those phases is "my catalogue is
   * finished" — recorded as `services` in `dismissed_setup_steps`. An account
   * that predates the walkthrough, or simply never pressed that button, has an
   * empty list and therefore can NEVER satisfy it.
   *
   * Written as the bar's authority, that permanently removed People, Money,
   * Online presence and Business overview from a live business with 10
   * contacts, 63 bookings and 52 payments behind it. Reported as "all tabs are
   * gone" within minutes of the deploy.
   *
   * `setupMode` is the question actually being asked: it is
   * `nobodyHasArrived && !everyPhaseAnswered`, so the moment anybody has
   * touched, booked or paid, this account is not being walked through
   * whatever the phases say, and the bar must show everything its
   * capabilities allow. A brand-new account with nothing is still restricted,
   * which is the behaviour the walkthrough wants.
   *
   * Declared BELOW `setupMode` on purpose: a dependency array is evaluated
   * during render, so naming it from an effect written above its `const`
   * throws on the temporal dead zone.
   * ───────────────────────────────────────────────────────────────────────────
   */

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * KEYED ON THE PHASES, NOT ON THE READINESS GRAPH.
   *
   * This read `servicesPanelShowing`, which is built from `showReachJourney`,
   * which is `!isReadyForClients`. Publishing the booking link completes the
   * `website` step — and with nothing else compulsory outstanding, the graph
   * went READY. So the setup surfaces unmounted the instant the link went live,
   * the whole dashboard unfolded, and the mailbox phase was never offered.
   * Reported as "the dashboard is visible before the user said Yes".
   *
   * The graph answers "can a client reach this business". The phases answer
   * "has the owner finished being walked through it". They are different
   * questions and the second one owns this view.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const setupMode = Boolean(nobodyHasArrived && !everyPhaseAnswered);

  /* The write itself. See the long note above `setupMode`'s neighbours: the
     bar is told whether this owner is being WALKED THROUGH, which is exactly
     what `setupMode` means, and never whether every phase was pressed. */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem('bos_setup_complete', setupMode ? '0' : '1');
      window.dispatchEvent(new Event('bos:setup-changed'));
    } catch {
      /* Private mode. The bar falls back to its own reading, which is the
         behaviour before this existed. */
    }
  }, [setupMode]);

  const servicesPanelShowing = Boolean(
    setupMode && onOpenService && (firstStep || (catalogue && catalogue.length > 0))
  );

  /**
   * THE DASHBOARD IS THE SETUP, WHILE THERE IS STILL SETUP TO DO.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * An account that has never put a service in front of a client has nothing to
   * report: no bookings, no money, no funnel, no agents worth watching. Drawing
   * eleven sections of empty charts under the one card that matters buries it,
   * and every one of those sections has its own idea of what is missing — which
   * is how the same work came to be described three times in three vocabularies
   * on one screen.
   *
   * So while that is true the page is the three things the setup needs: the
   * service to finish, what you sell, and whether a client could reach you.
   *
   * NARROWER THAN "NOT READY FOR CLIENTS", DELIBERATELY. `isReadyForClients` is
   * false for any compulsory gap, including on a business that has been trading
   * for months and has just had its invoice details emptied. Hiding that
   * account's funnel, money and agents would be a far worse bug than the one
   * this fixes. See `nobodyHasArrived` below, which is what keeps a working
   * business out of this view.
   *
   * An account with no catalogue at all is also excluded: it keeps the full
   * dashboard, where the readiness card is the thing asking it for services.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * PUBLISHING ONE SERVICE IS NOT THE END OF THE SETUP.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * This read "nothing has ever been published", so the moment the first
   * service went live the whole operational dashboard appeared — eleven
   * sections of zeroes — over an account that still has a draft service, no
   * hours and no way to be found. Reported as "the dashboard is showing up".
   *
   * The boundary is not the first publish. It is whether there is still setup
   * to do, which is what `servicesPanelShowing` already answers: the profile is
   * outstanding, or there is a catalogue to work through.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * AND THE GUARD THAT KEEPS A REAL BUSINESS OUT OF IT.
   *
   * Dropping the publish test alone would have taken the dashboard away from
   * anyone mid-edit on a working account — a business with one live service and
   * one draft is extremely ordinary. So the setup view is only for an account
   * where NOBODY HAS EVER ARRIVED: no one found, no one booked, nobody paid.
   *
   * That is a deliberately blunt test and it is the safe direction. Being wrong
   * towards "show the dashboard" costs a new owner a screen of zeroes for one
   * session; being wrong the other way hides a trading business's money and
   * agents from it.
   * ───────────────────────────────────────────────────────────────────────────
   */



  /**
   * Who gets the top row, and what the row is then shaped like.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Decided by whether anything is waiting, nothing else. Setup state does not
   * enter into it: readiness keeps the top of the page either way, as a card
   * when the row is free and as a line when it is not.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * WORK WAITING OUTRANKS A CHECKLIST, FINISHED OR NOT.
   *
   * The slot belongs to readiness by default — it is the state of the account,
   * and an unconfigured one makes every number below it moot. But the moment
   * something is actually waiting on the owner, that is the more useful thing
   * to be looking at, and readiness becomes a line rather than a list.
   *
   * Deliberately NOT gated on setup being finished. A business can be
   * mid-setup and still have a client waiting, and when that happens the
   * client wins. Readiness does not disappear in that case — it moves ABOVE
   * the row as a full-width line that still says how many steps are left, so
   * a business that cannot yet take a client is told so at the top of the
   * page, in fewer words.
   *
   * The card renders nothing on an empty list, so an empty `gaps` must never
   * reach the slot: a hero holding a component that draws nothing is the hole
   * this arrangement exists to avoid.
   */
  const heroIsTasks = Boolean(gaps && gaps.length > 0);

  /**
   * The card that holds the top row, chosen once so the row and its shape can
   * never disagree about what is in it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Order is urgency. An unconfigured system makes every number below it moot,
   * so readiness outranks everything while anything compulsory is missing.
   * After that the work waiting is the most useful thing on the page. When
   * neither applies the slot is genuinely empty, and the row closes up rather
   * than holding a space for a card that is not coming.
   *
   * `null` is a real answer here, not a failure: see the row's own comment.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const heroCard = heroIsTasks ? (
    <NeedsYouCard gaps={gaps ?? []} onChanged={onGapsChanged} fill />
  ) : (
    <SystemReadiness
      findableByLink={findableByLink}
      items={readinessItems}
      shape={setupShape}
      attention={readinessAttention}
      onRepair={onRepairConnection}
      onAction={onAction}
      pendingActions={pendingActions}
      actionError={actionError}
    />
  );


  const reachesByLink = setupShape.presence === 'booking_only' || setupShape.presence === 'none';
  const hasHours = setupItems.some(item => item.id === 'availability' && item.completed);
  const hasPayments = setupItems.some(item => item.id === 'payments' && item.completed);
  /**
   * Where this business actually is, in one sentence under the greeting.
   *
   * It used to be a coin flip on `setupComplete < setupTotal` — every setup
   * item, optional ones included. So a business taking bookings and getting
   * paid was still told "complete your setup to go live" because it had never
   * connected Google Analytics, and the readiness card immediately below it
   * said the opposite: that card asks the setup GRAPH what is compulsory, which
   * shifts with the business (invoice details are optional until payments are
   * connected). Two components, two answers, one screen.
   *
   * So the line now reads from the same two sources as everything else on the
   * card: the graph for "is anything compulsory outstanding", and the journey
   * for what has actually happened since. It moves when the business moves.
   */
  const status = useMemo((): { key: string; vars: Record<string, string | number> } => {
    const reached = (key: string) =>
      journey.nodes.some(node => node.key === key && node.state === 'reached');

    /*
     * Reachability is a fact about what is live; readiness is a fact about
     * what is configured. A business can be fully configured and still have
     * nothing a client can open, and that is still setup.
     *
     * ── AND SO IS AN UNANSWERED PHASE ────────────────────────────────────
     * `setupMode` is the third thing, and the one this line was missing. An
     * account can be reachable AND have nothing compulsory outstanding while
     * the owner is still being walked through — a mailbox offered and not yet
     * answered, say. This line then read "You're live and nobody has arrived
     * yet" directly above a setup card still asking a question, which is the
     * dashboard telling an owner they are finished and showing them they are
     * not.
     *
     * Four surfaces answered this question with three different tests: the
     * cards on `everyPhaseAnswered`, the assistant and this line on
     * `isReadyForClients`, the tabs on "a service is live". They now all read
     * the same one.
     */
    /*
     * Mid-walkthrough, the honest count is the phases the cards are walking,
     * not the graph's compulsory nodes. See `setupPhases`: the graph can read
     * complete while the catalogue, the link and the mailbox are all still
     * open questions, and it said so out loud as "6 of 6 essentials done".
     */
    if (setupMode) {
      return {
        key: 'liveDashboard.status.walkthrough',
        vars: { done: phasesAnswered, total: phasesTotal },
      };
    }
    /* Walkthrough over, but something compulsory is outstanding or nothing is
       live yet. Now the graph IS the subject, and its count is the right one. */
    if (!isReadyForClients(setupGraph) || !hasPublished) {
      return {
        key: 'liveDashboard.status.setup',
        vars: { done: setupGraph.mandatoryDone, total: setupGraph.mandatoryTotal },
      };
    }
    if (reached('handover')) return { key: 'liveDashboard.status.handover', vars: {} };
    if (reached('booking')) return { key: 'liveDashboard.status.running', vars: {} };
    if (reached('visitor')) {
      return { key: 'liveDashboard.status.arriving', vars: { found: stats.found } };
    }
    return { key: 'liveDashboard.status.live_quiet', vars: {} };
  }, [setupGraph, hasPublished, journey, stats.found, setupMode, phasesAnswered, phasesTotal]);

  /**
   * The funnel as one ordered list, visitors first.
   *
   * Stations and gaps are both derived from this, so gap `gN` always sits
   * between node N-1 and node N. They used to be built from two different
   * arrays with their own indexing, which is why several gap branches in the
   * drawer could never be reached.
   *
   * The visitors node is the top of the funnel and was missing entirely —
   * `stats.found` was computed, referenced by two tips, and rendered nowhere,
   * so those tips pointed at a station that did not exist.
   */
  const funnelNodes = useMemo(() => {
    const nodes: {
      key: string;
      label: string;
      count: number;
      color?: string;
      window: FunnelWindow;
      /**
       * This station is where the journey is meant to END.
       *
       * Carried so the connector leaving it is never read as a leak — see
       * `GapEnd.terminal`. The visitors station is never terminal.
       */
      terminal?: boolean;
      /** Cohort flow for the connector BELOW this station, where it is known. */
      flow?: { arrived: number; movedOn: number };
      /** How long its people have waited. See `PipelineStage.waiting`. */
      waiting?: PipelineStage['waiting'];
    }[] = [];

    // Present whenever the business has a website at all, published or not.
    // Before publishing the map draws every station as a dash rather than a
    // zero, and the day-one tip badge pins to this station — leaving it out
    // would put that badge on a station that doesn't exist, which is the bug
    // the 'found' tips already had.
    if (websiteItem || stats.found > 0) {
      nodes.push({
        key: 'found',
        label: t('station.found') || 'Found you',
        count: stats.found,
        window: 'visitors',
      });
    }

    if (pipelineStages.length > 0) {
      for (const stage of pipelineStages) {
        nodes.push({
          key: stage.stage_key,
          // Stage labels are stored in one language — whichever the user had at
          // onboarding — so a default stage is translated here. A label the
          // user wrote themselves is left exactly as they wrote it.
          label: localizeStageLabel(stage.stage_key, stage.stage_label, language),
          count: stage.count ?? 0,
          color: stage.color,
          window: 'pipeline',
          terminal: TERMINAL_STAGE_TYPES.has(String(stage.stage_type ?? '')),
          ...(typeof stage.arrived === 'number' && typeof stage.moved_on === 'number'
            ? { flow: { arrived: stage.arrived, movedOn: stage.moved_on } }
            : {}),
          ...(stage.waiting?.total ? { waiting: stage.waiting } : {}),
        });
      }
      return nodes;
    }

    // No CRM stages configured. Falls back to the shape every account starts
    // with, so the map is never empty.
    nodes.push(
      { key: 'lead', label: t('station.lead') || 'Lead', count: stats.touch, window: 'pipeline' },
      { key: 'active_client', label: t('station.client') || 'Active Client', count: stats.booked, window: 'period' },
      { key: 'completed', label: t('station.completed') || 'Completed', count: stats.paid, window: 'period' }
    );
    return nodes;
  }, [websiteItem, pipelineStages, stats, language, t]);

  const funnelStations: FunnelStation[] = useMemo(() => {
    return funnelNodes.map(node => {
      /*
       * Only the visitor station depends on being published.
       *
       * Every station used to go to a dash the moment the site was unpublished,
       * which blanked the CRM pipeline too — for a business whose presence is
       * `booking_only` it blanked the pipeline over a website it had
       * deliberately declined, permanently.
       *
       * The stage counts come from contacts. They are true whether or not
       * anything is published, and a real zero is information; a dash is the
       * dashboard refusing to answer. So the dash is now scoped to the one
       * number that genuinely cannot exist yet — arrivals at a page nobody can
       * reach.
       */
      const offSite = node.key === 'found' ? stats.offSiteActions ?? 0 : 0;

      /*
       * The dash is for a station that CANNOT have a number yet: arrivals at a
       * page nobody can reach.
       *
       * Except a Google listing is reachable without any page at all. A
       * business with a verified listing and no website is genuinely being
       * found, and dashing that out told them nothing was happening while
       * people were calling them.
       */
      const awaitingSite = node.key === 'found' && !hasPublished && offSite === 0;

      return {
        k: node.key,
        n: awaitingSite ? '—' : node.count.toString(),
        lb: node.label,
        off: awaitingSite,
        color: node.color,
        /* Its own line, never added in. See `FunnelStats.offSiteActions`. */
        sub:
          offSite > 0
            ? (t('station.found.off_site') || '{n} called from Google').replace(
                '{n}',
                offSite.toLocaleString()
              )
            : undefined,
      };
    });
  }, [funnelNodes, hasPublished, stats.offSiteActions, t]);

  /**
   * The two numbers a connector compares.
   *
   * A cohort where the stage has one — arrived, and of those, moved on — and
   * the two stations themselves where it does not. Defined once and handed to
   * both the connector and the drawer below, because they must reach the same
   * verdict: the map drawing red above a panel calling the same gap healthy is
   * the failure this shape exists to prevent.
   */
  const gapEndsFor = useCallback(
    (from: {
      count: number;
      window: FunnelWindow;
      terminal?: boolean;
      flow?: { arrived: number; movedOn: number };
    },
     to: { count: number; window: FunnelWindow }) =>
      from.flow
        ? {
            /* `terminal` rides along: it is a fact about the STAGE, not about
               which pair of numbers is being compared, and dropping it here
               would let the last connector go red once a cohort exists. */
            from: { count: from.flow.arrived, window: 'flow' as const, terminal: from.terminal },
            to: { count: from.flow.movedOn, window: 'flow' as const },
          }
        : { from, to },
    []
  );

  // Gap gN sits between funnelNodes[N-1] and funnelNodes[N] — same array the
  // stations come from, so the two can't drift out of step. resolveGap decides
  // what may be claimed; this only puts words to it.
  const funnelGaps: FunnelGap[] = useMemo(() => {
    return funnelNodes.slice(0, -1).map((from, i) => {
      const to = funnelNodes[i + 1];

      /*
       * Of everyone who reached this station, how many got further.
       *
       * The two ends handed to `resolveGap` used to be the two stations' own
       * headcounts, which made the rate a comparison of queue lengths: twenty
       * waiting in Lead and three in Consultation read as "17 dropped off",
       * though every one of those seventeen was still in play and everybody who
       * had already passed through was counted in neither.
       *
       * A cohort answers the question the connector has always been drawn to
       * ask. Both ends are marked `flow`, so they compare cleanly, and the
       * `dropped` figure becomes people who are genuinely still there.
       *
       * Without recorded history the old behaviour stands — which for a real
       * pipeline means `incomparable`, and the connector honestly says so.
       */
      const ends = gapEndsFor(from, to);
      /*
       * ───────────────────────────────────────────────────────────────────────
       * "LIVE" HERE MEANS "SOMEBODY COULD APPEAR", NOT "COULD TRANSACT".
       *
       * This passed `hasPublished`, which excludes contact-form links because
       * it answers whether the business can be BOOKED. The funnel is not asking
       * that. It measures people arriving, and on this account they already
       * can: through the live enquiry form, or typed in by hand on the People
       * page. Neither needs a booking link.
       *
       * So every connector read "create your booking link to start measuring",
       * which told an owner that nothing could be counted until they did a
       * thing that has no bearing on counting. The map is empty because nobody
       * has come yet, and `empty` says exactly that — "nobody here yet".
       *
       * `setup` survives for the account it was written for: no links, no
       * pages, nothing anyone could arrive at.
       * ───────────────────────────────────────────────────────────────────────
       */
      const verdict = resolveGap(ends.from, ends.to, hasPublished || findableByLink);

      /*
       * EVERY VERDICT SAYS SOMETHING, INCLUDING THE SILENT ONES.
       *
       * `setup` and `empty` had no label, so they drew as a dashed line with no
       * explanation. On an account whose site is still a draft that is EVERY
       * connector — and the owner, reading a card that said one contact was
       * stuck, saw a diagram marking nothing anywhere and concluded one of the
       * two was broken. Both were right; the diagram simply never said why it
       * had nothing to report.
       */
      let lb: string | undefined;
      /*
       * "Publish your site" is wrong for a business that never asked for one.
       *
       * `reachesByLink` is the same answer the tip beside this map already
       * uses — `tip.setup.link.desc` has said "create your booking link" for
       * some time — and this connector label was the half that never got the
       * variant. A contractor who declined a website read "publish your site"
       * across every gap in the diagram, about work the platform is not doing
       * for them and they did not ask for.
       */
      if (verdict.kind === 'setup') {
        lb = reachesByLink
          ? t('gap.setup.link') || 'create your booking link to start measuring'
          : t('gap.setup') || 'publish your site to start measuring';
      }
      else if (verdict.kind === 'empty') lb = t('gap.empty') || 'nobody here yet';
      else if (verdict.kind === 'tooEarly') lb = t('gap.tooEarly') || 'too early to tell';
      else if (verdict.kind === 'watching') lb = t('gap.watchConversion') || 'watching';
      else if (verdict.kind === 'leaking') lb = `${verdict.dropped} ${t('gap.dropped') || 'dropped off'}`;

      return { k: `g${i + 1}`, state: gapStateFor(verdict), lb };
    });
  }, [hasPublished, funnelNodes, gapEndsFor, t]);

  // Build tips from REAL data (actionable suggestions)
  const tips: Tip[] = useMemo(() => {
    const result: Tip[] = [];

    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE TIP AND THE STATION BESIDE IT HAVE TO AGREE.
     *
     * This read bare `!hasPublished` while the funnel two lines above reads
     * `hasPublished || findableByLink` — so an account with a live enquiry
     * form was shown "Found you" as the badge and, in the same card, "Create
     * your booking link. Everything else on this page waits on it."
     *
     * Both halves were wrong for that account. It HAD been found: a form a
     * client can send a message through is a way in. And nothing else waited
     * on it — an active quoted service bills on acceptance, with no booking
     * link anywhere in the path. The sentence was written for an account with
     * nothing live at all, and kept running after that stopped being true.
     *
     * So the same test as the funnel, and a different sentence for the
     * findable case: the booking link is an improvement to offer, not a
     * precondition to claim. The reach journey already draws this distinction
     * (`reach.blocked.website_link_found`); this is the same one in the tip.
     * ───────────────────────────────────────────────────────────────────────
     */
    if (!hasPublished) {
      result.push({
        at: 'found',
        n: 1,
        t: t('tip.setup.title') || 'One thing to do',
        s: findableByLink
          ? t('tip.setup.link.found')
          : reachesByLink
            ? t('tip.setup.link.desc')
            : t('tip.setup.desc'),
        about: funnelStations.find(station => station.k === 'found')?.lb,
      });
      return result;
    }

    // The first real leak, wherever it is. This used to be pinned to 'g2',
    // which assumed both a fixed number of stages and a fixed meaning for the
    // second gap — neither survives a pipeline the user has renamed or resized.
    const leakIndex = funnelGaps.findIndex(gap => gap.state === 'leak');
    if (leakIndex >= 0) {
      const from = funnelNodes[leakIndex];
      const to = funnelNodes[leakIndex + 1];
      /*
       * ── THE SAME TWO NUMBERS THE CONNECTOR USED ──────────────────────────
       *
       * This subtracted the STATIONS' own counts. The connector beside it and
       * the panel below it both work from `gapEndsFor`, which returns the
       * recorded COHORT where one exists — people who actually arrived and
       * actually moved on — and only falls back to the stations when it does
       * not.
       *
       * So on any account with flow history the tip printed a different figure
       * from the gap it was describing, one card above the diagram that
       * contradicted it. The panel below already carries a note warning
       * against exactly this: "the figures the RATE was computed from, not the
       * stations' own counts".
       *
       * They agree today only because this account has no recorded history,
       * which is the worst kind of agreement — it holds until the feature that
       * would reveal it starts working.
       */
      const tipEnds = gapEndsFor(from, to);
      const tipDropped = Math.max(0, tipEnds.from.count - tipEnds.to.count);
      result.push({
        at: funnelGaps[leakIndex].k,
        n: result.length + 1,
        t: t('tip.followup.title') || 'Follow up',
        s: `${tipDropped} ${t('tip.followup.stuckAt') || 'are still at'} ${from.label} ${t('tip.followup.notYet') || 'and haven\'t reached'} ${to.label}. ${t('tip.followup.desc') || 'A note costs nothing.'}`,
        // A connector has two ends, so naming one of them would be worse than
        // naming neither — the reader would look for a single station.
        about: `${from.label} → ${to.label}`,
      });
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * A NAMED PERSON PARKED IN A STAGE, MARKED ON THE STATION.
     *
     * The card and the diagram used two different rules for when they were
     * allowed to speak, and the screen stopped making sense as a result:
     * `conv_pipeline_stuck` reports at ONE person, while a connector refuses
     * to call anything a leak below `MIN_TO_JUDGE` of five, because a rate
     * from four people is noise. So "1 contact stuck in your pipeline" sat
     * beside a diagram marking nothing anywhere, and the owner reasonably
     * concluded one of them was lying.
     *
     * Both were right. What was missing is this: the stuck person belongs on
     * the STATION, not on the connector. A station marker is a count of named
     * people, which is true at one; a connector is a rate, which is not. The
     * five-person floor stays exactly where it is.
     *
     * Pending only. A resolved stuck-insight must not leave a marker behind on
     * the diagram — that is the same mistake in a different place.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const stuck = pendingInsights.find(insight => insight.detector_id === 'conv_pipeline_stuck');
    if (stuck) {
      const breakdown = (stuck.process_parameters?.stage_breakdown ?? {}) as Record<string, unknown>;
      const days = Number(stuck.process_parameters?.avg_days_stuck) || 0;

      for (const [stageKey, raw] of Object.entries(breakdown)) {
        const count = Number(raw) || 0;
        if (count <= 0) continue;

        /*
         * Only a stage the map actually draws. A pipeline the owner has since
         * renamed or deleted would otherwise pin a badge to a station that is
         * not there — the bug the 'found' tips already had once.
         */
        const node = funnelNodes.find(n => n.key === stageKey);
        if (!node) continue;

        result.push({
          at: stageKey,
          n: result.length + 1,
          t: (t('gap.stuckHere') || '{n} waiting {d} days')
            .replace('{n}', String(count))
            .replace('{d}', String(days)),
          s: `${count} ${t('tip.stuck.waitingAt') || 'have been sitting at'} ${node.label} ${t('tip.stuck.forDays') || 'for about'} ${days} ${t('tip.stuck.days') || 'days'}. ${t('tip.stuck.desc') || 'A note costs nothing.'}`,
          about: node.label,
        });
      }
    }

    // Low reach tip
    if (stats.found > 0 && stats.found < 50) {
      result.push({
        at: 'found',
        n: result.length + 1,
        t: t('tip.reach.title') || 'Increase reach',
        s: t('tip.reach.desc') || 'Your rate is fine. Your reach isn\'t — consider more channels.',
        about: funnelStations.find(station => station.k === 'found')?.lb,
      });
    }

    return result;
  }, [hasPublished, reachesByLink, funnelGaps, funnelNodes, funnelStations, gapEndsFor, pendingInsights, stats, t]);

  /*
   * `FirstLightMilestones` and the `milestones` memo that fed it are gone.
   *
   * Its three rows — first visitor, first enquiry, first booking — are now the
   * second, third and fourth nodes of the journey rail above, built from the
   * same `milestoneData`. Keeping both meant the card carried two timelines: a
   * fictional one at the top, lit by the calendar, and a factual one at the
   * foot that only appeared once something had happened.
   *
   * One thing did not survive the move: the enquiry row's "answered in 2h".
   * A seventh of a rail is too narrow for it, and response time is a
   * performance figure rather than a milestone — it belongs with the funnel.
   */

  /*
   * `windowLabel` lived here and is gone with its only caller, the period line
   * under the map. The `window.*` strings it read are left in the translation
   * files: `FunnelWindow` still carries the distinction, and whatever replaces
   * that line will want the same four phrases.
   */

  /**
   * The drawer, for leaks only.
   *
   * Every other panel this used to open was a restatement: a station's panel
   * repeated the count printed on the station, the visitors panel pointed at the
   * channels card, and the checklist and setup panels duplicated the readiness
   * and advisor cards. A click that returns nothing new is worse than no click.
   *
   * A leak is the exception, and the reason the drawer still exists. The map can
   * say "14 dropped off" in red, but not between WHICH two counts, over WHICH
   * period, or at what rate — and those are the numbers that make a drop-off
   * either alarming or expected.
   *
   * Derived from `resolveGap`, the same verdict `funnelGaps` gives the map. Two
   * separate judgements of the same gap could disagree — the map showing red
   * while the panel called it healthy — and re-deriving it here is what makes
   * that impossible rather than merely unlikely.
   */
  /*
   * A stage's waiting time, as the three figures and the one name the panel
   * shows. Shared by both panels so a station and the gap leaving it describe
   * the same people identically.
   *
   * The buckets are a census and sum to `total`; they are not a sample, which
   * is exactly what a list of names could not promise.
   */
  const waitingSummary = useCallback(
    (waiting: PipelineStage['waiting']) => {
      if (!waiting?.total) return null;
      const dayWord = t('gaps.days_short') || 'd';
      /*
       * FIRST STRONG ISOLATE … POP DIRECTIONAL ISOLATE.
       *
       * A contact's name carries its own direction and is dropped into a
       * sentence that may run the other way: "Website contact" inside a Hebrew
       * line. Without isolation the punctuation around it belongs to neither
       * side and gets reordered — the comma and the day count end up on the
       * wrong side of the name, which is exactly what was reported.
       *
       * FSI rather than LRI because the name's direction is not ours to
       * assume: a Hebrew-named contact in an English sentence has the same
       * problem mirrored, and FSI works that out from the text itself.
       */
      const isolate = (value: string) => `\u2068${value}\u2069`;
      return {
        longest: waiting.oldest
          ? (t('drawer.longest') || 'Longest wait: {name}, {d}{u}')
              .replace('{name}', isolate(waiting.oldest.name))
              /* The figure and its unit are ONE run — "14 ימים" split by a
                 bidi boundary puts the number after the word. */
              .replace('{d}{u}', isolate(`${waiting.oldest.days}${dayWord}`))
          : null,
        stats: [
          {
            v: String(waiting.over30),
            l: t('drawer.bucket.over30') || 'Over 30 days',
            s: '',
            /* Red only when there is something to be red about. A zero in the
               worst bucket is good news and must not be coloured as a fault. */
            bad: waiting.over30 > 0,
          },
          {
            v: String(waiting.over14),
            l: t('drawer.bucket.over14') || '14 to 30 days',
            s: '',
          },
          {
            v: String(waiting.recent),
            l: t('drawer.bucket.recent') || 'Under 14 days',
            s: '',
          },
        ],
      };
    },
    [t]
  );

  const gapDrawer = useMemo<DrawerContent | null>(() => {
    // The verdict still comes from pickLeak, where it is tested, so the panel
    // and the connector above it cannot disagree about whether a gap leaks.
    // What changed is WHEN: this opens on a press and never on its own.
    /*
     * ── CLOSED UNTIL ASKED FOR ───────────────────────────────────────────────
     *
     * This panel used to open on its own whenever the funnel leaked, on the
     * reasoning that a leak is worth surfacing unprompted. On a page already
     * carrying the verdict, the timeline, the readiness list and the work
     * queue, that reasoning cost more than it bought: the map states the leak
     * in red directly above, so the card arrived as a second telling of
     * something the reader had just been told, and it was tall.
     *
     * So it is now a drill-down and nothing else. Press a circle or a
     * connector, get the detail; press nothing, and the map is just a map.
     */
    if (!pickedKey) return null;

    /*
     * ── A PRESSED STATION SHOWS WHO IS STANDING AT IT ────────────────────────
     *
     * The circles were already wired to `onSelectNode`, but `pickLeak` matches
     * its argument against GAP keys (`g1`, `g2`), so a station key fell through
     * to "the worst leak" and pressing a circle changed nothing below. Half the
     * map was inert.
     *
     * Only when the station has names to show. A panel that opens on "nothing
     * here" is the click-returns-nothing case this file already refuses, and
     * the visitors station has no contacts to name at all.
     */
    const pressedStation = funnelNodes.find(node => node.key === pickedKey);

    if (pressedStation) {
      const summary = waitingSummary(pressedStation.waiting);
      if (!summary) return null;

      return {
        ey: pressedStation.label,
        t: (t('drawer.station.waiting') || '{n} waiting here')
          .replace('{n}', String(pressedStation.waiting!.total)),
        p: summary.longest ?? '',
        stats: summary.stats,
        pl: {
          tx: t('drawer.gap.pilot') || 'Pick up where they stopped.',
          act: t('drawer.gap.openCrm') || 'Open the CRM',
          actKey: 'view_funnel',
        },
      };
    }

    /*
     * A connector was pressed. It must be THE one pressed: `pickLeak` falls
     * back to the worst leak when its key matches nothing, which is right when
     * the panel opens by itself and wrong now that it only opens on a press —
     * pressing a healthy connector would otherwise open a panel about a
     * different pair of stages entirely.
     */
    /* Same question, same answer: see the note on `resolveGap` above. */
    const leak = pickLeak(funnelNodes, hasPublished || findableByLink, pickedKey, gapEndsFor);
    if (!leak || leak.key !== pickedKey) return null;

    const { from, to } = leak;

    /*
     * ── HOW LONG, NOT WHO ────────────────────────────────────────────────────
     *
     * This panel restated the connector above it and stopped there: the same
     * sentence, the same figure, one card lower. Three surfaces said "5 dropped
     * off" and none of them said anything further.
     *
     * It answered that with a list of names, and names were wrong here. The
     * card carries no per-contact action, so five names are a preview with
     * nothing to press — and five out of fifty read as all of them. What an
     * owner can act on is the SHAPE: how many have been stuck long enough to
     * matter, and which single contact to open first.
     *
     * Taken from the FROM station, since those are the people sitting in the
     * stage they failed to leave; the `to` end is where they did not arrive,
     * and nobody is waiting there to be chased.
     */
    const summary = waitingSummary(from.waiting);

    return {
      ey: `${t('drawer.gap.between') || 'Between'} ${from.label} ${t('drawer.gap.and') || 'and'} ${to.label}`,
      t: `${leak.dropped} ${t('drawer.gap.dropped') || 'dropped off'}`,
      /* The longest wait replaces the generic line where one is known: it is
         the same sentence's worth of space carrying a fact instead of a
         restatement. */
      p: summary?.longest ?? (t('drawer.gap.dropped.desc') || 'Some contacts didn\'t move to the next stage.'),
      hero: true,
      /*
       * The aging buckets — NOT the two station counts and the rate this grid
       * used to hold. Those were the same figures the circles directly above
       * already show, in boxes twice their size, and the percentage belongs to
       * the connector that drew it. These three are the one thing no other
       * surface on the page says.
       */
      ...(summary
        ? {
            stats: summary.stats,
            /*
             * The way out. A panel that reports a stage is clogged and offers
             * nothing to do about it leaves the owner to work out where to go.
             *
             * `view_funnel` is an action the page already handles — it lands on
             * the contacts list — so this adds a button without adding a route.
             * The label is translated and the KEY travels separately, which is
             * what `actKey` was added to `pl` for.
             */
            pl: {
              tx: t('drawer.gap.pilot') || 'Pick up where they stopped.',
              act: t('drawer.gap.openCrm') || 'Open the CRM',
              actKey: 'view_funnel',
            },
          }
        : {}),
    };
  }, [pickedKey, funnelNodes, hasPublished, gapEndsFor, waitingSummary, t]);


  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE CUSTOMER JOURNEY CARD (2026-12 redesign of the funnel map).
   *
   * This content is built whenever the business has CRM stages. An account
   * with no stages gets the same new card (the user's decision, D8: "new look
   * for all"), filled from the older stations, gaps and drawer content above.
   *
   * One rule runs through all of it: a card's title, its wait bar and its list
   * of names count the SAME people. The old drawer titled a connector with the
   * cohort ("6 dropped off") and bucketed the whole stage under it (7), and the
   * stuck tip quoted an average across stages (44) for a person who had waited
   * 95. Here every figure is read off one list per card:
   *
   *   stage card / its detail   the stage census (`count`, `waiting`, `people`)
   *   the marker / its detail   `cohort.still_waiting` and its own buckets
   *   the two-month bar         `cohort`, whose parts sum (`computeEntryCohort`)
   *
   * Someone the button can no longer reach is handled (`isHandled`: sent since
   * this stage, the one reminder spent, or invited while the chaser is on), and
   * leaves every issue count: once handled, the card stops asking.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const isJourney = pipelineStages.length > 0;
  /** The automatic lead chaser (or an agent) owns first replies to enquiries. */
  const leadChaserOn =
    handlers?.lead_enquiry?.handler === 'chaser' || handlers?.lead_enquiry?.handler === 'agent';
  const [sendRecipients, setSendRecipients] = useState<JourneyRecipient[] | null>(null);

  const journeyView = useMemo(() => {
    if (!isJourney) return null;

    const plural = (base: string, n: number, vars: Record<string, string | number> = {}) =>
      t(n === 1 ? `${base}.one` : `${base}.other`, { n, ...vars });
    const nameOf = (person: JourneyPerson) => person.name || t('jcard.people.noName');
    const initialOf = (person: JourneyPerson) => (person.name.trim()[0] ?? '?').toUpperCase();

    /* Lost and archived are not drawn as cards (decided by default): "left"
       shows in the two-month bar, and only when somebody really left. */
    const drawnStages = pipelineStages.filter(
      stage => !['lost', 'archived'].includes(String(stage.stage_type ?? ''))
    );
    const labelOf = (stage: PipelineStage) =>
      funnelNodes.find(node => node.key === stage.stage_key)?.label ??
      localizeStageLabel(stage.stage_key, stage.stage_label, language);

    const stations: FunnelStation[] = [];
    const details: Record<string, DrawerContent> = {};
    /* Recipients per detail key, read when the owner presses its button. */
    const recipientsFor: Record<string, JourneyRecipient[]> = {};

    const waitBar = (b: { recent: number; over14: number; over30: number }) => {
      const total = b.recent + b.over14 + b.over30;
      return {
        label: t('jcard.wait.label'),
        aria: t('jcard.wait.aria', { a: b.recent, b: b.over14, c: b.over30, n: total }),
        segments: [
          { n: b.recent, label: t('jcard.wait.under14'), tone: 'recent' as const },
          { n: b.over14, label: t('jcard.wait.d14to30'), tone: 'mid' as const },
          { n: b.over30, label: t('jcard.wait.over30'), tone: 'long' as const },
        ],
      };
    };
    /*
     * Who the button writes to, by what the service will actually send. Its
     * claims are per contact for good, whatever the stage, so this reads the
     * EVER flags, not `sent` (which is only "since this stage"):
     *
     *   never invited                the invitation
     *   invited, never reminded      the one reminder, unless the automatic
     *                                chaser is on and chases them (D4)
     *   ever reminded                nobody: the service would answer
     *                                "already sent", so they are not counted
     *                                as reachable at all
     */
    const recipientsOf = (people: JourneyPerson[], onlyStuck: boolean) =>
      people
        .filter(person => !onlyStuck || person.days >= 14)
        .filter(person => !person.reminded_ever)
        .filter(person => !(person.invited_ever && leadChaserOn))
        .filter(person => !!person.id)
        .map(person => ({ id: person.id, name: nameOf(person), reminder: !!person.invited_ever }));
    /*
     * HANDLED means the same thing as "the button cannot reach them": written to
     * since this stage, or the service's one reminder already spent, or (with
     * the automatic chaser on) already invited, which the chaser follows up.
     * Anything looser and the flag and the pill would keep asking about people
     * the owner has no way left to write to.
     */
    const isHandled = (person: JourneyPerson) =>
      !!person.sent || !!person.reminded_ever || (leadChaserOn && !!person.invited_ever);
    /* The button's words follow what it sends: all reminders say "reminder". */
    const sendLabel = (recipients: JourneyRecipient[], invite: 'jcard.action.bookingLink' | 'jcard.action.followUp') =>
      plural(recipients.every(r => r.reminder) ? 'jcard.action.reminder' : invite, recipients.length);

    /* ── 1. Found you ─────────────────────────────────────────────────────── */
    const foundNode = funnelNodes.find(node => node.key === 'found');
    const foundStation = funnelStations.find(station => station.k === 'found');
    if (foundNode && foundStation) {
      const live = hasPublished || findableByLink;
      const offSite = stats.offSiteActions ?? 0;
      const quiet = live && foundNode.count === 0 && offSite === 0;
      stations.push({
        ...foundStation,
        step: String(stations.length + 1),
        window: t('jcard.window.last30'),
        chip: !live ? (reachesByLink ? t('jcard.chip.noLink') : t('jcard.chip.notPublished')) : quiet ? t('jcard.chip.noVisits') : undefined,
        issue: !live || quiet,
      });
      details.found = !live
        ? {
            ey: t('jcard.kicker.stage', { i: 1, stage: foundNode.label }),
            t: t('jcard.detail.found.notLive.title'),
            p: reachesByLink ? t('jcard.detail.found.notLive.bodyLink') : t('jcard.detail.found.notLive.body'),
            tone: 'issue',
            pl: {
              tx: t('jcard.detail.found.notLive.next'),
              act: reachesByLink ? t('jcard.detail.found.notLive.actionLink') : t('jcard.detail.found.notLive.action'),
              actKey: reachesByLink ? 'create_booking_link' : 'open_website',
            },
          }
        : quiet
          ? {
              ey: t('jcard.kicker.stage', { i: 1, stage: foundNode.label }),
              t: t('jcard.detail.found.quiet.title'),
              p: t('jcard.detail.found.quiet.body'),
              tone: 'issue',
              pl: { tx: t('jcard.detail.found.quiet.next'), act: t('jcard.detail.found.action'), actKey: 'connect_channels' },
            }
          : {
              ey: t('jcard.kicker.stage', { i: 1, stage: foundNode.label }),
              t: plural('jcard.detail.found.visits.title', foundNode.count),
              p: offSite > 0 ? plural('jcard.detail.found.visits.calls', offSite) : t('jcard.detail.found.visits.body'),
              tone: 'calm',
              pl: { tx: t('jcard.detail.found.visits.next'), act: t('jcard.detail.found.action'), actKey: 'connect_channels' },
            };
    }

    /* ── 2. The pipeline stages ───────────────────────────────────────────── */
    const entryStage = pipelineStages.find(stage => !!stage.cohort) ?? null;
    let marker: { afterKey: string; detail: DrawerContent; gap: NonNullable<FunnelGap['marker']> } | null = null;

    for (const stage of drawnStages) {
      const type = String(stage.stage_type ?? '');
      const label = labelOf(stage);
      const step = stations.length + 1;
      const count = stage.count ?? 0;
      const people = stage.people ?? [];
      const waiting = stage.waiting;
      const kicker = t('jcard.kicker.stage', { i: step, stage: label });
      const base: FunnelStation = {
        k: stage.stage_key,
        n: count.toString(),
        lb: label,
        color: stage.color,
        step: String(step),
        window: t('jcard.window.now'),
      };

      if (type === 'client') {
        const meetings = stats.meetingsNext7d;
        stations.push({
          ...base,
          chip: typeof meetings === 'number' ? plural('jcard.chip.meetings7d', meetings) : count === 0 ? t('jcard.chip.none') : undefined,
        });
        details[stage.stage_key] = {
          ey: kicker,
          t: count === 0 ? t('jcard.detail.client.empty.title') : plural('jcard.detail.client.title', count),
          p: count === 0
            ? t('jcard.detail.client.empty.body')
            : typeof meetings === 'number'
              ? `${plural('jcard.detail.client.meetings', meetings)} ${t('jcard.detail.client.fine')}`
              : t('jcard.detail.client.fine'),
          tone: 'calm',
          pl: { tx: t('jcard.detail.client.next'), act: t('jcard.detail.client.action'), actKey: `view_stage:${stage.stage_key}` },
        };
        continue;
      }

      if (type === 'past_client') {
        stations.push({ ...base, chip: count === 0 ? t('jcard.chip.none') : plural('jcard.chip.done', count) });
        details[stage.stage_key] = {
          ey: kicker,
          t: count === 0 ? t('jcard.detail.done.empty.title') : plural('jcard.detail.done.title', count),
          p: count === 0 ? t('jcard.detail.done.empty.body') : t('jcard.detail.done.body'),
          tone: 'calm',
          pl: { tx: t('jcard.detail.done.next'), act: t('jcard.detail.done.action'), actKey: `view_stage:${stage.stage_key}` },
        };
        continue;
      }

      /* A stage someone can be waiting in (lead, prospect, or anything else). */
      const isEntry = entryStage?.stage_key === stage.stage_key;
      const over14Total = (waiting?.over14 ?? 0) + (waiting?.over30 ?? 0);
      /* Listed people are longest-first, so the over-14 ones are all listed
         unless the stage holds more than the cap; any unlisted ones count as
         not yet written to, which errs toward asking. */
      const handledOver14 = people.filter(person => person.days >= 14 && isHandled(person)).length;
      const unhandled = Math.max(0, over14Total - handledOver14);
      const oldestUnhandled = people.find(person => person.days >= 14 && !isHandled(person));
      const issue = unhandled > 0;

      stations.push({
        ...base,
        issue,
        chip:
          count === 0
            ? t('jcard.chip.none')
            : unhandled === 1 && oldestUnhandled
              ? t('jcard.chip.stuckDays', { d: oldestUnhandled.days })
              : unhandled > 1
                ? t('jcard.chip.waitingOver14', { n: unhandled })
                : handledOver14 > 0
                  ? t('jcard.chip.sent', { n: handledOver14 })
                  : t('jcard.chip.allRecent'),
      });

      if (count === 0) {
        details[stage.stage_key] = {
          ey: kicker,
          t: t('jcard.detail.stage.empty.title'),
          p: t('jcard.detail.stage.empty.body'),
          tone: 'calm',
          pl: { tx: t('jcard.detail.stage.empty.next'), act: t('jcard.detail.stage.empty.action'), actKey: `view_stage:${stage.stage_key}` },
        };
        continue;
      }

      const recipients = recipientsOf(people, true);
      recipientsFor[stage.stage_key] = recipients;
      const bodyParts: string[] = [];
      if (count === 1 && waiting?.oldest) {
        bodyParts.push(t('jcard.detail.stage.oneDays', { d: waiting.oldest.days }));
      } else if (over14Total > 0) {
        bodyParts.push(
          (waiting?.over30 ?? 0) > 0
            ? t('jcard.detail.stage.over14and30', { a: over14Total, b: waiting?.over30 ?? 0 })
            : t('jcard.detail.stage.over14', { a: over14Total })
        );
      } else {
        bodyParts.push(t('jcard.detail.stage.allRecent'));
      }
      if (issue) bodyParts.push(isEntry ? t('jcard.detail.entry.why') : t('jcard.detail.middle.why'));

      details[stage.stage_key] = {
        ey: kicker,
        t: isEntry
          ? plural('jcard.detail.entry.title', count)
          : plural('jcard.detail.middle.title', count, { stage: label }),
        p: bodyParts.join(' '),
        tone: issue ? 'issue' : 'calm',
        ...(waiting ? { wait: waitBar(waiting) } : {}),
        ...(isEntry && leadChaserOn ? { note: t('jcard.detail.chaserOn') } : {}),
        pl:
          recipients.length > 0
            ? {
                tx: t('jcard.hint.preview'),
                act: sendLabel(recipients, isEntry ? 'jcard.action.bookingLink' : 'jcard.action.followUp'),
                actKey: `journey_send:${stage.stage_key}`,
              }
            : {
                tx: handledOver14 > 0 ? t('jcard.detail.allHandled') : t('jcard.detail.stage.empty.next'),
                act: t('jcard.detail.stage.empty.action'),
                actKey: `view_stage:${stage.stage_key}`,
              },
      };

      /* ── The marker, right after the first stage ───────────────────────── */
      if (isEntry && stage.cohort && stage.cohort.still_waiting > 0) {
        const cohort = stage.cohort;
        const listed = cohort.still_waiting_people;
        const markerRecipients = recipientsOf(listed, false);
        recipientsFor.journey_marker = markerRecipients;
        const markerIssue = listed.some(person => !isHandled(person)) || cohort.still_waiting > listed.length;
        const next = drawnStages[drawnStages.indexOf(stage) + 1];
        if (next) {
          const nextLabel = labelOf(next);
          marker = {
            afterKey: stage.stage_key,
            gap: {
              n: cohort.still_waiting,
              label: t('jcard.marker.label', { n: cohort.still_waiting }),
              aria: t('jcard.marker.aria', { n: cohort.still_waiting }),
              initials: listed.slice(0, 3).map(initialOf),
              issue: markerIssue,
            },
            detail: {
              ey: t('jcard.kicker.between', { from: label, to: nextLabel }),
              t: plural('jcard.detail.marker.title', cohort.still_waiting),
              p: `${t('jcard.detail.marker.body', { stage: label })}${markerIssue ? ` ${t('jcard.detail.entry.why')}` : ''}`,
              tone: markerIssue ? 'issue' : 'calm',
              wait: waitBar(cohort.still_waiting_wait),
              ...(leadChaserOn ? { note: t('jcard.detail.chaserOn') } : {}),
              pl:
                markerRecipients.length > 0
                  ? {
                      tx: t('jcard.hint.preview'),
                      act: sendLabel(markerRecipients, 'jcard.action.bookingLink'),
                      actKey: 'journey_send:journey_marker',
                    }
                  : {
                      tx: t('jcard.detail.allHandled'),
                      act: t('jcard.detail.stage.empty.action'),
                      actKey: `view_stage:${stage.stage_key}`,
                    },
            },
          };
          details.journey_marker = marker.detail;
        }
      }
    }

    /* Arrows between every pair; the marker takes the gap after the first stage. */
    const gaps: FunnelGap[] = stations.slice(0, -1).map((station, i) => ({
      k: marker && station.k === marker.afterKey ? 'journey_marker' : `jg${i + 1}`,
      state: 'off' as const,
      ...(marker && station.k === marker.afterKey ? { marker: marker.gap } : {}),
    }));

    /* ── 3. The two-month bar (arrivals from the last 7 days not yet counted) ── */
    let summary: FunnelSummary | undefined;
    const cohort = entryStage?.cohort;
    if (cohort) {
      const counted = cohort.arrived - cohort.too_new;
      const notes: string[] = [];
      if (cohort.has_stages_between && cohort.direct_to_client > 0) {
        const entryIndex = drawnStages.findIndex(stage => stage.stage_key === entryStage!.stage_key);
        const firstClient = drawnStages.find((stage, i) => i > entryIndex && stage.stage_type === 'client');
        const clientIndex = firstClient ? drawnStages.indexOf(firstClient) : -1;
        const between = clientIndex > entryIndex ? drawnStages.slice(entryIndex + 1, clientIndex) : [];
        notes.push(
          between.length === 1 && firstClient
            ? t('jcard.cohort.direct', {
                n: cohort.direct_to_client,
                from: labelOf(entryStage!),
                to: labelOf(firstClient),
                skipped: labelOf(between[0]),
              })
            : t('jcard.cohort.directMany', { n: cohort.direct_to_client })
        );
      }
      if (cohort.too_new > 0) notes.push(plural('jcard.cohort.tooNew', cohort.too_new));
      if (counted > 0 || notes.length > 0) {
        const parts = [
          { n: cohort.became_clients, label: t('jcard.cohort.clients', { n: cohort.became_clients }), tone: 'good' as const },
          { n: cohort.on_the_way, label: t('jcard.cohort.onTheWay', { n: cohort.on_the_way }), tone: 'info' as const },
          { n: cohort.still_waiting, label: t('jcard.cohort.waiting', { n: cohort.still_waiting }), tone: 'warn' as const },
          { n: cohort.left, label: t('jcard.cohort.left', { n: cohort.left }), tone: 'muted' as const },
        ];
        const shown = parts.filter(part => part.n > 0);
        summary = {
          lead: counted > 0 ? plural('jcard.cohort.lead', counted) : t('jcard.cohort.leadNone'),
          rest: shown.length > 0 ? `${shown.map(part => part.label).join(', ')}.` : undefined,
          notes,
          segments: parts,
          aria: t('jcard.cohort.aria', { n: counted, parts: shown.map(part => part.label).join(', ') }),
        };
      }
    }

    const waitingThings = stations.filter(station => station.issue).length;
    return {
      stations,
      gaps,
      details,
      recipientsFor,
      summary,
      pill: waitingThings > 0 ? plural('jcard.pill', waitingThings) : undefined,
    };
  }, [
    isJourney,
    pipelineStages,
    funnelNodes,
    funnelStations,
    hasPublished,
    findableByLink,
    reachesByLink,
    stats.offSiteActions,
    stats.meetingsNext7d,
    leadChaserOn,
    language,
    t,
  ]);

  /* The journey card's actions: its own send opens the preview here; the rest
     go up to the page as every other dashboard action does. */
  const handleJourneyAction = useCallback(
    (action: string) => {
      if (action.startsWith('journey_send:')) {
        const key = action.slice('journey_send:'.length);
        const recipients = journeyView?.recipientsFor[key] ?? [];
        /* A snapshot: the list must not change under the owner's eyes when
           the dashboard re-reads after the send. */
        if (recipients.length > 0) setSendRecipients([...recipients]);
        return;
      }
      onAction?.(action);
    },
    [journeyView, onAction]
  );

  /*
   * Has anything ever happened here — ever, not lately.
   *
   * Read off the milestone dates the dashboard already holds, which is the only
   * signal on this component that looks further back than the reporting period.
   * A 30-day count cannot answer this: it says a year-old business with one
   * dead month has never had a visitor, and the card then greets it as a new
   * account.
   */
  const hasEverTraded = !!(
    milestoneData?.firstVisitor ||
    milestoneData?.firstEnquiry ||
    milestoneData?.firstBooking
  );

  // Build verdict from REAL data
  const verdict = useMemo<VerdictContent>(() => {
    if (!hasPublished) {
      return {
        status: 'warn' as const,
        text: t('verdict.setup') || 'Nothing can reach you yet.',
        sub: reachesByLink ? t('verdict.setup.link.sub') : t('verdict.setup.sub'),
        when: reachesByLink ? t('verdict.setup.link.when') : t('verdict.setup.when'),
      };
    }

    /*
     * The week's trade, gated on the week's own last step.
     *
     * Which step that is depends on the business, not on the platform: a clinic
     * closes the week with a booking, an invoicing practice closes it with a
     * payment. `appointments === false` is the chat's own answer that nothing
     * here is booked against a time, so counting bookings for that business
     * would count a thing it does not do — `booked` stays 0 forever and the
     * week's story never gets told at all, however much it trades. Only an
     * explicit false switches: `null` means the chat has not asked yet, and an
     * unanswered question must not silently re-label the card.
     *
     * Gating on the 30-day count instead would keep this sentence up through a
     * quiet week and print "0 booked — ₪0" under a green dot. A week with no
     * trade isn't this verdict; it falls through below.
     */
    const takesBookings = setupShape.appointments !== false;
    const closingCount = takesBookings ? weekly.booked : weekly.paidCount;

    if (closingCount > 0) {
      /*
       * Plain words for each beat. "Contacts" was the CRM's name for the middle
       * step, not a person's — the owner of a barber shop did not gain three
       * contacts this week, three people got in touch. Resolved once here
       * because the same label is read twice: by the figure and by the sentence
       * that labels the list for a screen reader.
       */
      const foundLabel = t('verdict.running.found') || 'found you';
      const reachedLabel = t('verdict.running.reached') || 'got in touch';
      const closingLabel = takesBookings
        ? (t('verdict.running.booked') || 'booked')
        : (t('verdict.running.paid') || 'paid');

      return {
        status: 'ok' as const,
        /*
         * Figures, not a sentence.
         *
         * Three counts and a sum read as one 19px run-on line — "284 found you.
         * 3 contacts. 3 booked — ₪4,350." — is a paragraph the eye has to parse
         * word by word to find the four numbers that are the whole point. As
         * labelled figures each number is scannable, and the money can sit
         * apart from the counts instead of being punctuated onto the end of
         * them. `text` stays filled for the accessible summary and for any
         * consumer that wants the one-line form.
         */
        text: `${weekly.found} ${foundLabel}. ${weekly.contacts} ${reachedLabel}. ${closingCount} ${closingLabel}${weekly.revenue > 0 ? ` — ${money(weekly.revenue)}` : ''}.`,
        figures: [
          { value: weekly.found.toLocaleString(), label: foundLabel },
          { value: weekly.contacts.toLocaleString(), label: reachedLabel },
          { value: closingCount.toLocaleString(), label: closingLabel },
        ],
        /*
         * Omitted rather than printed as zero.
         *
         * Bookings and the money for them are not the same week's events: an
         * invoiced service is booked now and paid later, so a perfectly normal
         * week reads `booked: 2, revenue: 0`. Printing "₪0" beside the beat
         * states a fact the business would read as a loss — nothing came in —
         * when what actually happened is that nothing has come in YET.
         */
        highlight: weekly.revenue > 0 ? money(weekly.revenue) : undefined,
        /*
         * The week's closing line, when the engine has one.
         *
         * "Everything's running" used to sit here: a verdict on the platform
         * rather than a fact about the business, printed whenever a booking
         * existed with nothing checked behind it. This is the opposite — the
         * weekly summary the insight engine computes from the week's actual
         * detections, which until now was written to `business_health_summaries`,
         * served by the API, exposed by `useInsights`, and read by nothing.
         *
         * Still empty when there is no summary. The beats above already say
         * what the week held, and the card omits an empty sub rather than
         * leaving a blank row.
         */
        /*
         * No sub-line. This carried `summary_title`, which now renders inside
         * this same card as the weekly review's opening line — the two together
         * printed one sentence twice, in a column, one under the other.
         */
        sub: '',
        when: t('verdict.running.when') || 'This week',
      };
    }

    /*
     * A week where nothing happened says so, rather than counting to zero.
     *
     * "0 found you. 0 got in touch." is technically the week's figures, and it
     * is the wrong sentence: a row of zeros reads as a broken card, and it
     * reports three times over what can be said once.
     *
     * Told apart from a business that has never had anything by its history,
     * not by recent traffic. The gate here used to be a 30-day visitor count,
     * which meant a business trading for a year that had one dead month was
     * greeted with "You're live. Waiting for first visitors." — the sentence
     * written for an account on its first day. Whether anyone has EVER arrived,
     * enquired or booked is a different question from how last month went, and
     * it is the one that decides which of these two sentences is true.
     *
     * No second line. The obvious one to reach for is the 30-day figure, and
     * putting it here would walk straight back into the fault this card started
     * with: a month's number under a badge that says THIS WEEK.
     */
    if (weekly.found === 0 && weekly.contacts === 0) {
      if (!hasEverTraded) {
        return {
          status: 'ok' as const,
          text: t('verdict.justPublished') || 'You\'re live. Waiting for first visitors.',
          sub: t('verdict.justPublished.sub') || 'Usually within a few hours.',
          when: t('verdict.justPublished.when') || 'Just published',
        };
      }

      return {
        status: 'ok' as const,
        text: t('verdict.quiet') || 'No one came this week.',
        sub: '',
        when: t('verdict.running.when') || 'This week',
      };
    }

    {
      /*
       * Say where they came from. Where a channel is actually producing leads,
       * that is the more useful fact than a visitor count on its own.
       */
      const source = topLeadChannel
        ? ` ${t('verdict.live.via', { channel: topLeadChannel.label }) || `Most came from ${topLeadChannel.label}`}.`
        : '';

      /*
       * The week's two numbers, and nothing about the business.
       *
       * This sentence used to open "You're live" and close on a prediction —
       * that 25 visitors is roughly where a first enquiry should appear. Both
       * were addressed to a business in its first days, and this branch is not
       * that business: it is every week that ends without trade, including the
       * quiet week of a shop that has traded for a year. Being told it is live,
       * and then told what to expect at 25 visitors, is the platform talking
       * about itself.
       *
       * What it reports instead is what happened: how many arrived, how many
       * spoke to you, and where they came from. The badge is the week, because
       * the figures are the week's.
       */
      return {
        status: 'ok' as const,
        text: `${weekly.found} ${t('verdict.running.found') || 'found you'}. ${weekly.contacts} ${t('verdict.running.reached') || 'got in touch'}.${source}`,
        sub: t('verdict.live.sub') || 'No one has booked this week.',
        when: t('verdict.running.when') || 'This week',
      };
    }
  }, [hasPublished, reachesByLink, hasEverTraded, setupShape, weekly, topLeadChannel, formatCurrency, t]);

  /*
   * Today's briefing, ready for the card.
   *
   * Withheld on a cold start: an account with nothing in it gets a briefing
   * about nothing, and the setup checklist is what that space is for. The
   * `cold_start` reading is the same one AdvisorIdleCard uses to make the same
   * judgement, so the two cannot disagree about whether the business has begun.
   *
   * The date is formatted here rather than in the API because it has to follow
   * the interface language, which only the client knows — while the DAY it
   * names is the business's own, resolved server-side. Those are different
   * questions and each is answered where its answer lives.
   */
  const briefingForCard = useMemo(() => {
    if (!briefing?.narrative) return undefined;

    /*
     * Hold until maturity is KNOWN, not merely "not cold start".
     *
     * The two halves of this gate arrive from different fetches: `briefing`
     * comes from the page's my-day call, `vectorMaturity` from this component's
     * own `useInsights`. The briefing usually wins. And while maturity was
     * still in flight, `undefined?.maturityLevel === 'cold_start'` evaluates to
     * false — so the gate read as "not a cold start", the card rendered, and
     * then vanished the moment the real answer landed.
     *
     * A card that appears and then removes itself looks like a bug even when
     * the final state is right. Waiting costs a beat; flashing costs trust.
     *
     * Deliberately keyed on loading rather than on `vectorMaturity` being null:
     * if the insights call FAILS, loading ends with maturity still null, and
     * the briefing should still show. An insights outage is not a reason to
     * hide today's briefing.
     */
    /* The FIRST load only. Insights are re-read after every change on the team
       card (for the journey timeline's count); hiding the briefing on each of
       those re-reads would be the very flash described above. */
    if (insightsLoading && !insightsLoadedOnce) return undefined;
    if (vectorMaturity?.maturityLevel === 'cold_start') return undefined;

    const lines = briefingLines(briefing.narrative);
    if (lines.length === 0) return undefined;

    let dateLabel = briefing.date;
    try {
      // Parsed as UTC noon: the string is a calendar date with no time, and
      // parsing it as local midnight can render the previous day west of UTC.
      dateLabel = new Intl.DateTimeFormat(language === 'he' ? 'he-IL' : language === 'es' ? 'es-ES' : 'en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }).format(new Date(`${briefing.date}T12:00:00Z`));
    } catch {
      // Keep the ISO date rather than showing nothing.
    }

    return {
      lines,
      dateLabel,
      emailEnabled: briefing.emailEnabled,
      timezone: briefing.timezone,
    };
  }, [briefing, vectorMaturity?.maturityLevel, insightsLoading, insightsLoadedOnce, language]);

  /*
   * No ghost projection. It printed "about 40 people a week search for a
   * business like yours nearby" with nothing behind the 40, under the owner's
   * own figures. The journey card's first stage now says what is missing
   * instead (not published, no booking link yet). The `ghost.*` strings stay
   * in the dictionaries; `FunnelMap` still renders one for any caller that
   * passes it.
   */

  // Footer replay data from REAL autonomous work
  const replayData: ReplayModal = useMemo(() => {
    const work = autonomousWorkData.length > 0 ? autonomousWorkData : autonomousWork.slice(0, 6).map(w => ({
      title: w.processName,
      detail: w.summary || `${w.outcome.itemsSucceeded} completed`,
    }));

    return {
      h: t('replay.header') || 'Recently',
      s: work.length > 0
        ? `${work.length} ${t('replay.subtitle') || 'things happened. You approved none of them, because you already had.'}`
        : (t('replay.empty') || 'Nothing to show yet.'),
      rows: work.map(w => ({ b: w.title, s: w.detail })),
    };
  }, [autonomousWorkData, autonomousWork, t]);

  // Handlers
  const handleNodeSelect = useCallback((nodeKey: string) => {
    setSelectedNode(nodeKey);
    /*
     * A real press, which is what opens the panel below on this station or
     * gap. The map calls this for BOTH — a circle with its station key, a
     * connector with its gap key — so one handler covers both halves of
     * "clicking the circles or the leak link opens the data below".
     *
     * Pressing the same one again closes it. Without that the panel has no
     * off switch: it opens on the first press and the page is taller from
     * then on, which is the weight this drill-down was meant to remove.
     */
    setPickedKey(current => (current === nodeKey ? null : nodeKey));
    const tipForNode = tips.findIndex(tip => tip.at === nodeKey);
    if (tipForNode >= 0) {
      setTipIndex(tipForNode);
      // Fired even when the strip is already showing this tip. That case is
      // the whole point: one tip means the index never changes, and a press
      // with no visible result reads as a broken button.
      setTipPulse(pulse => pulse + 1);
    }
  }, [tips]);

  const handleTipSelect = useCallback((tip: Tip) => {
    setSelectedNode(tip.at);
    // Keep the two in step in BOTH directions: stepping through the tips
    // highlights the station each one is about, exactly as clicking a marker
    // moves the stepper.
    const index = tips.findIndex(candidate => candidate.at === tip.at && candidate.n === tip.n);
    if (index >= 0) setTipIndex(index);
  }, [tips]);

  return (
    <section
      className="bg-[var(--v2-bg)] border border-[var(--v2-border)] relative overflow-hidden"
      style={{
        borderRadius: '22px',
        padding: '22px 24px',
        boxShadow: '0 20px 50px -34px rgba(20, 26, 43, 0.4)',
        direction: isRTL ? 'rtl' : 'ltr',
      }}
    >
      {/* Background glow */}
      <div
        className="absolute pointer-events-none"
        style={{
          top: '-40%',
          [isRTL ? 'left' : 'right']: '-6%',
          width: '280px',
          height: '280px',
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(255, 180, 84, 0.16), transparent 68%)',
        }}
      />

      {/* Page header: the greeting, the date, and the assistant. */}
      <div className="mb-6">
        <div className="flex items-start justify-between gap-4 mb-1">
          {/* Greeting */}
          <div className="flex-1">
            <h1
              className="text-[var(--v2-text-primary)]"
              style={{
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                fontSize: 'clamp(23px, 3.6vw, 31px)',
                fontWeight: 600,
                letterSpacing: '-0.025em',
              }}
            >
              {greetingText}, {userName}
              {/*
                Ask the assistant.

                Inline with the greeting, so it reads as part of the sentence
                that addresses you rather than another control competing with
                the date and the chevron on the right.

                The SAME mark the chat panel wears in its own header — the Bot
                glyph on a tinted orange tile — at a smaller size. A sparkle sat
                here first and read as "AI something"; it never said assistant.
                A button that is a miniature of the thing it opens does not have
                to be guessed at.

                It blinks only while the chat is closed: the pulse is an
                invitation, and an invitation to something already open is just
                a distracting icon. It also stops for anyone who has asked the
                system for reduced motion.
              */}
              {/*
                ─────────────────────────────────────────────────────────────
                THE ASSISTANT ARRIVES WHEN THE SETUP IS DONE.

                It appeared from the first login, beside a card still saying
                "Your page is built, but nobody can find it". Two invitations
                at once, pulling opposite ways, and the chat is the wrong one:
                nothing the assistant says publishes a page or switches on a
                link, so it can only postpone the work the card is naming.

                `isReadyForClients` is the graph's own test, nothing compulsory
                outstanding, and it is the same one that decides whether the
                reach journey shows at all. So the two swap: while a station is
                blocked the owner sees the work, and the moment all three clear
                the work disappears and the assistant takes its place.

                It covers the empty graph too. `isReadyForClients` answers false
                when no steps resolved, because an unanswered question is not a
                finished setup, so a failed stats call hides the button rather
                than making the account look ready.
              */}
              {/*
                AND NOT WHILE A SETUP PHASE IS STILL OPEN.
                ─────────────────────────────────────────────────────────────
                `isReadyForClients` answers about COMPULSORY work, and the
                setup view answers about the owner's attention — two different
                questions, and this account fell between them: every blocking
                step cleared, the mailbox phase still unanswered, so the
                assistant appeared beside the setup cards.

                That is the exact state the note above was written to prevent.
                Nothing the assistant says connects a mailbox, so offering it
                there can only postpone the work the card is naming.

                `setupMode` is the dashboard's own answer to "is this owner
                still being walked through", and every other setup surface
                already reads it. The assistant now waits for the same answer.
              */}
              {onToggleAssistant && !setupMode && isReadyForClients(setupGraph) && (
                <button
                  onClick={onToggleAssistant}
                  aria-expanded={assistantOpen}
                  aria-label={t('chat.title')}
                  title={t('chat.title')}
                  className={`lv-ask${assistantOpen ? ' on' : ''}`}
                >
                  <span className="lv-ask-tile">
                    <Bot strokeWidth={2} />
                  </span>
                  <span className="lv-ask-lb">{t('chat.ask')}</span>
                </button>
              )}
              {/*
                Here, not in the stylesheet at the foot of this component:
                the stylesheet at the foot of this component only renders with
                the body of the card, and these rules belong to the header.
              */}
              <style jsx>{`
                /* font:inherit is the whole reason this icon was invisible.
                   A button does NOT inherit font-size; browsers set their own
                   ~13px on it. The em-sized svg below was therefore 0.62 of
                   13px — an 8px mark beside a 31px heading — rather than 0.62
                   of the greeting. Sized in em deliberately: the heading is a
                   clamp() that grows with the viewport, and a fixed-pixel icon
                   would drift out of proportion at one end or the other. */
                /* The button is the tile AND the words. An icon cannot say
                   "chat" on its own — a bot glyph reads as "AI something" — so
                   the label carries the meaning and the tile carries the
                   attention. */
                .lv-ask {
                  font: inherit;
                  position: relative;
                  display: inline-flex;
                  align-items: center;
                  vertical-align: baseline;
                  /* Padding and a pill radius so the halo has an outline to
                     follow; without them it would trace the text's own ragged
                     box and sit tight against the letters. */
                  gap: 0.2em;
                  padding: 0.2em 0.5em 0.2em 0.36em;
                  border-radius: 999px;
                  /* One unit, not a tile with a caption beside it.
                     The glyph used to carry its own tinted square and the words
                     sat outside it, which read as two objects that happened to
                     be adjacent. The wash belongs to the whole chip; the glyph
                     and the label simply live inside it. */
                  background: rgba(249, 115, 22, 0.12);
                  /* Clearance for the HALO, which spreads 0.6em past the chip
                     on every edge. At the 0.38em that used to sit here it
                     washed over the last letter of the name. */
                  margin-inline-start: 0.8em;
                  border: none;
                  color: #F97316;
                  cursor: pointer;
                  line-height: 0;
                  transition: transform 0.15s, background 0.15s;
                }

                /* The halo, around the WHOLE button — tile and words together.
                   A box-shadow spread rather than a scaled pseudo-element: this
                   button is a wide pill, and scaling one expands it far more
                   sideways than vertically, which reads as a stretching blob
                   rather than a ring. A spreading shadow grows the same amount
                   on every edge and follows the pill exactly. */
                .lv-ask:not(.on) {
                  animation: lvHalo 3.4s ease-out infinite;
                }
                /*
                 * One slow ring with a pause, not a strobe.
                 *
                 * This ran at 1.9s over a glyph that was simultaneously fading
                 * and shrinking — two competing animations on one small target,
                 * which is what made it feel urgent rather than inviting. The
                 * glyph is steady now and this is the only movement left.
                 *
                 * The ring finishes expanding at 45% and the rest of the cycle
                 * is deliberately empty: nearly two seconds of stillness between
                 * pulses. A pulse that restarts the moment it ends reads as an
                 * alarm; one that waits reads as a nudge.
                 */
                @keyframes lvHalo {
                  0% {
                    box-shadow: 0 0 0 0 rgba(249, 115, 22, 0.28);
                  }
                  45% {
                    box-shadow: 0 0 0 0.45em rgba(249, 115, 22, 0);
                  }
                  100% {
                    box-shadow: 0 0 0 0 rgba(249, 115, 22, 0);
                  }
                }

                /* Just the glyph's box now — the chip around it carries the
                   wash that the glyph used to carry alone. */
                .lv-ask-tile {
                  display: inline-flex;
                  align-items: center;
                  justify-content: center;
                  flex: 0 0 auto;
                }

                /* Sized to sit UNDER the greeting rather than beside it as an
                   equal: it is an invitation, not a second headline. */
                .lv-ask-lb {
                  font-size: 0.42em;
                  font-weight: 600;
                  line-height: 1;
                  letter-spacing: 0;
                  white-space: nowrap;
                }
                .lv-ask-tile svg {
                  position: relative;
                  /* Above the ring, which is painted behind it. */
                  z-index: 1;
                  width: 0.66em;
                  height: 0.66em;
                }

                /* Below this the greeting owns the line; the tile and its
                   accessible name carry on alone. */
                @media (max-width: 560px) {
                  .lv-ask-lb {
                    display: none;
                  }
                }

                .lv-ask:hover {
                  background: rgba(249, 115, 22, 0.22);
                  transform: scale(1.04);
                }
                /* Open: steady, and the tile fills in so the button reads as
                   pressed rather than merely stopping its blink. */
                /* Open: the chip deepens and the halo stops. It was there to
                   be found, and it has been. */
                .lv-ask.on {
                  background: rgba(249, 115, 22, 0.22);
                }
                /* Both animations stop for anyone who has asked the system for
                   reduced motion. A pulsing ring is precisely what that setting
                   exists to switch off; the tile alone still marks the button. */
                @media (prefers-reduced-motion: reduce) {
                  .lv-ask:not(.on) {
                    animation: none;
                  }
                }
              `}</style>
            </h1>
          </div>
          {/* Date + Collapse button */}
          <div className="flex items-center gap-3">
            <div className={`flex-none ${isRTL ? 'text-start' : 'text-end'}`}>
              <b
                className="block text-[var(--v2-text-primary)]"
                style={{
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                  fontSize: '15px',
                  fontWeight: 600,
                }}
              >
                {dayName}
              </b>
              <span className="text-xs text-[var(--v2-text-muted)]">{dateStr}</span>
            </div>
          </div>
        </div>
        {(
          <p
            className="text-[var(--v2-text-muted)]"
            style={{ fontSize: '15px', maxWidth: '52rem' }}
          >
            {t(status.key, status.vars)}
          </p>
        )}
      </div>

      {/*
        ──────────────────────────────────────────────────────────────────────
        STEP 0. THE ONLY STEP WITH NOTHING BESIDE IT.
        ──────────────────────────────────────────────────────────────────────
        Every other step on this dashboard can be parked: an owner who does not
        have an answer says so and the setup moves on. These two cannot, and
        the reason is that they are not answers — they are the UNITS every
        later answer is expressed in. A service priced before the currency is
        settled is priced in a guess; hours set before the clock is settled are
        hours in somebody else's day. Confirming them afterwards does not
        re-price the service or move the booking.

        `business_currency_lock` makes the second half permanent: once an
        invoice exists the currency cannot be changed at all, and the API
        answers 409 CURRENCY_LOCKED. So the window in which this is a decision
        closes on its own, early, and whatever was guessed becomes the answer.

        Rendered ALONE deliberately. Everything below reads from one or both,
        so drawing the services panel beside it would be offering work that
        would have to be redone. One card, one button, then the rest.
      */}
      {setupMode && !clockConfirmed && (
        <ClockAndCurrencyCard onConfirmed={() => onClockConfirmed?.()} />
      )}

      {(clockConfirmed || !setupMode) && (
        <>
      {/*
        Which journey belongs in this slot.

        This is the first block under the greeting — the place the eye lands
        before anything else — and it was always the lifecycle rail: account
        created, first visitor, first booking, first client. For a business that
        has not launched, every one of those nodes is unlit. The best position
        on the dashboard was spent on a timeline of things that had not happened,
        directly above a briefing that is deliberately withheld from a cold-start
        account. Two pieces of emptiness, stacked.

        So while nothing compulsory is outstanding the rail stays exactly as it
        was; until then the slot shows the journey that actually matters to
        someone who has not opened yet — whether a client can reach them at all.
        Same position, same card, same word. Nothing new to find.

        `isReadyForClients` is the graph's own test, the same one the status
        line above uses, so the sentence and the card cannot contradict.

        The length test is not redundant with it. `isReadyForClients` now
        reports false for an EMPTY graph — an unanswered question is not a ready
        business — and a reach journey drawn from no steps would show three
        green stations and no next action, which is the same false all-clear
        wearing the opposite colour. With no data, neither claim is ours to
        make, so the lifecycle rail stays and the readiness card below says the
        check could not run.
      */}
      {/*
        WHAT YOU SELL COMES FIRST, AND THE JOURNEY EXPLAINS IT.
        ────────────────────────────────────────────────────────────────────────
        The reach journey answers "can a client get to you", which is the right
        question and the wrong first thing to read while the catalogue is still
        drafts: its answer is a list of gaps, and every gap is a consequence of
        a service nobody has finished yet.

        So the service goes above it. One named thing to finish, then the
        journey saying what that leaves standing. The journey is unchanged and
        still renders from the graph alone; this card renders from the
        catalogue alone and feeds nothing into it.

        Drawn in the same slot condition as the journey, so a business that is
        ready for clients gets neither and keeps its lifecycle rail.
      */}
      {/*
        Phase 3, being found. Drawn only once the profile is answered and the
        owner has said their catalogue is finished — the two phases before it.
        The card decides for itself when it has nothing left to say.
      */}
      {/*
        ────────────────────────────────────────────────────────────────────
        THE CARD OUTLIVES THE LINK, BECAUSE IT OWNS THE STAGE AFTER IT.
        ────────────────────────────────────────────────────────────────────
        This was gated on the website step being INCOMPLETE, so publishing the
        booking link completed that step and unmounted the card — taking the
        mailbox sub-stage it owns with it.

        The result was a dashboard in setup mode with nothing on it to do:
        `everyPhaseAnswered` still waited on the mailbox, so the services panel
        and the stations stayed, the first-step card was gone (the profile was
        answered), the being-found card was gone (the link was live), and the
        one question still outstanding had no surface anywhere. Reported as
        "publishing the smart link break the whole process".

        So the card renders while EITHER stage is outstanding. It already knows
        which one it is in: `linkStageDone` goes true the moment the link is
        active, and `showMailbox` then draws the second stage. It returns null
        by itself when both are settled, which is the condition this gate was
        trying — and failing — to express.
      */}
      {servicesPanelShowing && !profileOutstanding && servicesDone && websiteItemForSetup
        && onAction
        && (!websiteItemForSetup.completed || mailboxStillOwed) && (
        <BeingFoundCard
          /*
            ──────────────────────────────────────────────────────────────────
            THE MODE IS A PROPERTY OF THE BUSINESS, NOT OF THE STEP'S STATE.
            ──────────────────────────────────────────────────────────────────
            This read `action === 'create_booking_link'`, and that action is
            rewritten the instant the link goes live: the stats route pushes
            the website step a second time, completed, with `open_website`.
            So one refetch after publishing, the mode flipped from 'link' to
            'site' and the card swapped its whole body — the address and its
            Copy button vanished mid-read, and with them the "Next: my
            mailbox" button, which lives in the link body. The mailbox stage
            was then unreachable while `everyPhaseAnswered` still waited on
            it: a setup with nothing on screen to finish.

            `reachesByLink` is the same answer taken from the interview
            (`online_presence_mode`), which publishing does not touch. A
            business reached by a link stays reached by a link afterwards.
            The action is still read, as the fallback for an older account
            whose presence mode was never recorded.
          */
          mode={
            reachesByLink || websiteItemForSetup.action === 'create_booking_link'
              ? 'link'
              : 'site'
          }
          onOpenWebsite={() => onAction(websiteItemForSetup.action!, { stepId: 'website' })}
          /* The pair the interview actually asked, the same gate the readiness
             row uses: a site of their own, whose enquiries arrive by email. */
          offerMailbox={
            setupShape.hasOwnWebsite === true
            && setupShape.leadsArriveByEmail === true
            /* Declined is an answer: the stage stops being offered, and the
               setup can therefore finish. */
            && !mailboxSkipped
          }
          mailboxConnected={(inboxChannel?.channels?.length ?? 0) > 0}
          onConnectMailbox={() => onAction('connect_inbox_channel', { stepId: 'website' })}
          onPublished={() => onReachChanged?.()}
          onSkip={() => onSkipWebsite?.()}
          onSkipMailbox={() => onSkipMailbox?.()}
          onUnskip={() => onUnskipWebsite?.()}
          skipped={websiteSkipped}
        />
      )}

      {servicesPanelShowing && (
        <YourServicesPanel
          services={catalogue ?? []}
          onOpenService={onOpenService!}
          onAddService={onAction ? () => onAction('add_services') : undefined}
          firstStep={firstStep}
          /*
           * ───────────────────────────────────────────────────────────────────
           * CLOSED UNTIL THE BUSINESS DETAILS ARE IN.
           *
           * `profileOutstanding` is the same condition that puts "Tell me about
           * your business" in the card above, so the screen asks for one thing
           * and offers exactly one way to do it. While it was open, the card
           * named the profile and the list beneath handed out an Open button
           * per row plus "+ New service" — three invitations to do the step
           * after next, each landing in an editor that would then ask for
           * hours, invoice details and a processor.
           *
           * It unlocks by itself: the profile completes, `profileOutstanding`
           * goes false, and the same list is live with no further decision.
           * ───────────────────────────────────────────────────────────────────
           */
          locked={profileOutstanding}
          /* The being-found card owns the next move once the catalogue phase
             is over, so the panel must not draw a second one. */
          suppressNext={servicesDone}
          /*
           * ─────────────────────────────────────────────────────────────────
           * ONLY ONCE SOMETHING IS ACTUALLY LIVE.
           *
           * "That is all my services" ends the catalogue phase, and offering it
           * while every row is still a draft lets an owner declare themselves
           * finished with nothing a client can buy — then move on to being
           * found, and publish a link to an empty catalogue.
           *
           * The question this button answers is "is there anything MORE", and
           * that only makes sense once there is something. Until then the
           * phase's own work is unfinished and the card above says so.
           *
           * Not before the profile is answered, and not again once they have
           * said yes.
           * ─────────────────────────────────────────────────────────────────
           */
          onNoMoreServices={
            !profileOutstanding
            && !servicesDone
            && onServicesDone
            && (catalogue ?? []).some(service => service.status === 'active')
              ? onServicesDone
              : undefined
          }
        />
      )}

      {/*
        ───────────────────────────────────────────────────────────────────────
        THE THREE STOPS, DURING SETUP.
        ───────────────────────────────────────────────────────────────────────
        They live inside the readiness card, which is part of the operational
        dashboard and therefore behind the gate below — so moving that gate up
        took the stops off the setup screen with it. An owner lost the one
        picture telling them whether a client could reach them at all.

        Rendered here as their own strip, which is where the setup design put
        them: the next-step card, what you sell, and then whether any of it can
        be reached. `nextIsNamedAbove` keeps the callout down, because the card
        at the top of this screen already names the one thing to do and two
        cards answering that is what the rework removed.

        The same component and the same resolved graph as the readiness card
        uses afterwards, so the picture cannot change meaning when the setup
        ends and it moves house.
      */}
      {setupMode && setupGraph.steps.length > 0 && (
        <ClientReachJourney graph={setupGraph} onAction={onAction} nextIsNamedAbove />
      )}

      {/*
        ───────────────────────────────────────────────────────────────────────
        EVERYTHING BELOW IS THE RUNNING BUSINESS, THE LIFECYCLE RAIL INCLUDED.
        ───────────────────────────────────────────────────────────────────────
        The rail was left unconditional when the reach journey stopped taking
        its slot, and that put a timeline about first bookings and forty-two
        day milestones on the screen of an account with two draft services and
        nothing sold. Reported as "your journey timeline is still there".

        It belongs with the rest of the operational dashboard: it reports a
        business that has started, and during setup there is nothing for it to
        report. The three setup cards above own the screen until the phases are
        answered. See `setupMode`.
      */}
      {!setupMode && (
      <>
      {/*
        THE REACH JOURNEY MOVED INTO THE READINESS CARD.

        It used to take this slot whenever the business was not ready, pushing
        the lifecycle rail out of the way — two cards describing one subject,
        with the readiness list below saying it a third time. `SystemReadiness`
        now renders it from the same resolved graph, so there is one place that
        answers "can a client reach you" and one picture of it.

        The rail is therefore unconditional again, as it was before the journey
        was given this slot.
      */}
      <>
      {/*
          The journey — every node a fact about this business.

          Three states carry it, and the difference between the last two is the
          whole point of the rework:

            reached   it happened; the date is the record, the day number is
                      arithmetic on it
            counting  the anchor event exists, so the unlock date is COMPUTABLE
                      (first booking + 42 days) rather than predicted
            waiting   no anchor, so no date is offered — it names the condition
                      and stops. Nothing is greyed out as overdue.

          The nodes are not buttons any more. The old ones were, and clicking
          one only recoloured itself: `selectedStageIndex` was read in exactly
          one place, to style the dot you had just pressed. A control that looks
          interactive and does nothing is worse than a plain label. */}
      <div
        className="mb-6"
        style={{
          background: 'var(--v2-surface)',
          border: '1px solid var(--v2-border)',
          borderRadius: '18px',
          padding: '18px 16px 14px',
          boxShadow: '0 6px 20px -10px rgba(16,22,42,0.25)',
        }}
      >
        <div
          style={{
            fontSize: '11.5px',
            fontWeight: 600,
            letterSpacing: '0.09em',
            textTransform: 'uppercase',
            color: 'var(--v2-text-secondary)',
            marginBottom: '14px',
            paddingInlineStart: '2px',
          }}
        >
          {t('timeline.title') || 'Your journey'}
        </div>

        {/* Seven nodes need more room than a narrow card has; the rail scrolls
            inside its own box rather than pushing the page sideways. */}
        <div style={{ overflowX: 'auto' }}>
          <div style={{ display: 'flex', position: 'relative', minWidth: '760px', paddingTop: '26px' }}>
            {/* The rail, and the part of it already travelled */}
            <div
              style={{
                position: 'absolute',
                top: '37px',
                [isRTL ? 'right' : 'left']: '7.1%',
                height: '2px',
                width: '85.8%',
                background: 'var(--v2-border)',
              }}
            />
            {railFilled > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '37px',
                  [isRTL ? 'right' : 'left']: '7.1%',
                  height: '2px',
                  width: `${railFilled}%`,
                  borderRadius: '2px',
                  background: isRTL
                    ? 'linear-gradient(270deg, #F9C79A 0%, #F97316 100%)'
                    : 'linear-gradient(90deg, #F9C79A 0%, #F97316 100%)',
                }}
              />
            )}

            {/* Today. Everything behind it happened; everything ahead has not,
                and the card no longer pretends to know when it will. */}
            <div
              style={{
                position: 'absolute',
                top: 0,
                [isRTL ? 'right' : 'left']: `${todayAt}%`,
                transform: isRTL ? 'translateX(50%)' : 'translateX(-50%)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                zIndex: 2,
                pointerEvents: 'none',
              }}
            >
              <span
                style={{
                  fontSize: '9.5px',
                  fontWeight: 700,
                  letterSpacing: '0.07em',
                  textTransform: 'uppercase',
                  color: '#128A5E',
                  background: 'rgba(34, 197, 139, 0.13)',
                  padding: '2px 7px',
                  borderRadius: '5px',
                  whiteSpace: 'nowrap',
                  marginBottom: '4px',
                }}
              >
                {todayDay === null
                  ? t('journey.today_plain')
                  : t('journey.today', { day: todayDay })}
              </span>
              <span
                style={{
                  width: '2px',
                  height: '20px',
                  background:
                    'repeating-linear-gradient(180deg, #22C58B 0 3px, transparent 3px 6px)',
                }}
              />
            </div>

            {journeyRows.map(row => (
              <div
                key={row.key}
                style={{
                  flex: 1,
                  position: 'relative',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '9px',
                  padding: '0 4px',
                }}
              >
                <span
                  style={{
                    width: '22px',
                    height: '22px',
                    borderRadius: '50%',
                    position: 'relative',
                    zIndex: 1,
                    flex: 'none',
                    display: 'grid',
                    placeItems: 'center',
                    ...(row.state === 'reached'
                      ? {
                          background:
                            'linear-gradient(120deg, #FFB454 0%, #F97316 55%, #EA580C 100%)',
                          border: 'none',
                          boxShadow: '0 0 0 4px rgba(249,115,22,0.14)',
                        }
                      : row.state === 'counting'
                      ? { background: 'rgba(249, 115, 22, 0.10)', border: '2px dashed #F9A15C' }
                      : { background: 'var(--v2-surface)', border: '2px solid var(--v2-border)' }),
                  }}
                >
                  <i
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      display: 'block',
                      background:
                        row.state === 'reached'
                          ? 'var(--v2-surface)'
                          : row.state === 'counting'
                          ? '#F9A15C'
                          : 'var(--v2-border)',
                    }}
                  />
                </span>

                <span>
                  <b
                    style={{
                      display: 'block',
                      fontFamily: isRTL
                        ? '"Heebo", system-ui, sans-serif'
                        : '"Space Grotesk", system-ui, sans-serif',
                      fontSize: '14px',
                      fontWeight: 600,
                      letterSpacing: '-0.01em',
                      lineHeight: 1.1,
                      fontVariantNumeric: 'tabular-nums',
                      color:
                        row.state === 'reached'
                          ? 'var(--v2-text-primary)'
                          : row.state === 'counting'
                          ? '#F97316'
                          : '#C6CAD6',
                    }}
                  >
                    {row.top}
                  </b>
                  <span
                    style={{
                      display: 'block',
                      fontSize: '11.5px',
                      fontWeight: 500,
                      lineHeight: 1.3,
                      marginTop: '3px',
                      color: row.state === 'waiting' ? 'var(--v2-text-muted)' : 'var(--v2-text-secondary)',
                    }}
                  >
                    {row.name}
                  </span>
                  {row.meta && (
                    <span
                      style={{
                        display: 'block',
                        fontSize: '10.5px',
                        lineHeight: 1.35,
                        marginTop: '2px',
                        color: row.state === 'counting' ? '#D97706' : '#8D94A8',
                      }}
                    >
                      {row.meta}
                    </span>
                  )}
                  {row.tag && (
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '5px',
                        fontSize: '8.5px',
                        fontWeight: 700,
                        letterSpacing: '0.07em',
                        textTransform: 'uppercase',
                        padding: '2px 5px',
                        borderRadius: '4px',
                        background: 'rgba(79, 110, 247, 0.10)',
                        color: '#4F6EF7',
                      }}
                    >
                      {t(row.tag)}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      </>


      {/* The assistant, directly under the journey.

          It used to sit at the foot of the page, below every card here. Now
          that it is hidden until asked for, it opens where the button that
          opened it is still on screen — a panel that appears eleven sections
          further down reads as nothing having happened. */}
      {assistantSlot}

      {/*
        ─────────────────────────────────────────────────────────────────────
        THE TOP ROW IS ONE HERO SLOT, NOT A FIXED PAIR.

        It used to be readiness + usage, permanently. Readiness earns that
        place only while something is unconfigured: an unfinished setup makes
        every number below it moot, so it outranks everything. Once setup is
        done it is a finished checklist sitting in the most valuable space on
        the page, above the work actually waiting.

        So the slot goes to whatever is genuinely most urgent, in order:

          1. readiness   something compulsory is missing
          2. needs-you   setup is done and tasks are waiting
          3. nothing     setup is done and nothing is waiting

        The third is not a hole to patch. Setup finished, nothing needs you,
        here is your balance — that is the good state, and the row says it by
        giving usage the whole width rather than leaving a gap where a card
        used to be.

        `isReadyForClients` is the graph's own test and is safe to branch on:
        it answers FALSE for an empty graph, so a failed stats call cannot
        promote anything by making the setup look finished. The same guard
        that stops the status line claiming a business is running fine.

        Usage keeps its own column throughout and is always the narrow one —
        it is a glance, not a task list. Below 900px the row stacks and usage
        stays on top, which is why it is first in the markup.
        ─────────────────────────────────────────────────────────────────────
      */}
      {/*
        Readiness, on one line, when the row below is busy with real work.
        ─────────────────────────────────────────────────────────────────────
        ABOVE the row, not below. It is still the state of the whole account,
        and an unfinished one makes the numbers underneath it moot — so it
        keeps the first line of the page even when it has given up the card.
        What it loses is height, not position.

        Says a different thing in each state, because a strip that only ever
        reported success would be the quiet lie this card has told once
        before: ready counts what is done, unfinished counts what is left.
        Either way it opens to the full chain.

        Derived, never stored. A mailbox that disconnects or a timezone that
        gets cleared changes what this line says on the next load by itself —
        there is no dismissal from three weeks ago able to hide a problem
        happening now.
        ─────────────────────────────────────────────────────────────────────
      */}
      {heroIsTasks && (
        <div style={{ marginBottom: 16 }}>
          <SystemReadiness
            findableByLink={findableByLink}
            items={readinessItems}
            shape={setupShape}
            attention={readinessAttention}
            onRepair={onRepairConnection}
            onAction={onAction}
            pendingActions={pendingActions}
            actionError={actionError}
            collapsible
          />
        </div>
      )}

      {(
        <div
          className={[
            'usage-readiness-row',
            /* Needs-you is tighter than readiness: a row carries a name, the
               note that explains it, chips, an amount and a button, and the
               card has already given up the year on its dates to buy width.
               Three quarters instead of two thirds — usage is a dial and a
               button and survives the squeeze. */
            heroIsTasks ? 'ur-hero-tasks' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {/* Wrapped so the row's own scoped CSS can order them: styled-jsx
              cannot reach a child component's root node, and the source order
              here is what the stacked layout below 900px falls back to. */}
          <div className="ur-usage">
            <UsageCard />
          </div>
          <div className="ur-hero">{heroCard}</div>
        </div>
      )}



      <style jsx>{`
        .usage-readiness-row {
          display: grid;
          /* Readiness takes two thirds, usage a third. Readiness is a task list
             that needs the room; usage is a glance.

             The row MIRRORS with the document. It used to pin direction:ltr, on
             the reasoning that column position is a layout decision rather than
             a reading one — but the effect was that both languages put the
             narrow glance card where the eye lands first in English and last in
             Hebrew. Readiness is the card that matters; it belongs at the start
             of the line in both, which is left in English and right in Hebrew.

             Order, not DOM order, does the swapping. Readiness is second in the
             markup so that when this collapses to one column below 900px the
             usage card stays on top, which is what the narrow layout wants.
             (No backticks in this comment: it lives inside a template literal,
             and a stray one ends the string and breaks the parse.) */
          grid-template-columns: 2fr 1fr;
          gap: 16px;
          /* Stretch, not start: the two cards are a pair and ending at
             different depths made the row look broken rather than deliberate.
             Each card sets height:100% so it fills the track it is given. */
          align-items: stretch;
          margin-bottom: 16px;
        }
        /*
           The hero is NEEDS-YOU rather than readiness: give it another
           twelfth.

           That card is already short of width. Each row carries a name, the
           note that explains why it is there, chips, an amount pinned to the
           edge and a button — and it has already dropped the year from its
           dates to buy room, so the note is the first thing to suffer when the
           column narrows. Usage is a dial and a button; a quarter is plenty.
        */
        .usage-readiness-row.ur-hero-tasks {
          grid-template-columns: 3fr 1fr;
        }
        /* First track is the hero, second is usage — independent of which
           side those tracks land on, which direction decides. */
        .ur-hero {
          order: 1;
        }
        .ur-usage {
          order: 2;
        }
        /* The wrappers must not shorten the cards: each card already sets
           height 100%, and an auto-height wrapper between them and the
           stretched track would collapse that back. */
        .ur-usage,
        .ur-hero {
          min-width: 0;
          height: 100%;
        }
        @media (max-width: 900px) {
          /*
             BOTH SELECTORS, OR THE PHONE KEEPS TWO COLUMNS.

             A media query adds no specificity. One class (0,1,0) cannot
             override the two-class rule above it (0,2,0), so while the hero was
             needs-you this single-column rule lost and the row stayed side by
             side on a phone — at 3fr 1fr, which is the widest the desktop ever
             makes it.

             The order reset below has no such competition, so it DID apply, and
             that is what made the symptom so odd: with both items back at
             order 0 the usage dial took the 3fr track and the task list, the
             card the row exists for, was squeezed into the 1fr one, a word per
             line.

             It only appeared when readiness stopped being the hero. Before
             that, ur-hero-tasks was rarely on the row, so nothing outranked
             this rule and the phone collapsed as intended.
          */
          .usage-readiness-row,
          .usage-readiness-row.ur-hero-tasks {
            grid-template-columns: 1fr;
          }
          /* Stacked: source order wins again, so the glance sits above the
             task list rather than below it. */
          .ur-usage,
          .ur-hero {
            order: 0;
          }
        }
        .lv-day-week-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
          /* stretch, not start: the two cards are a matched pair and a ragged
             bottom edge reads as a rendering fault rather than a design. Each
             one grows to the taller of the two. */
          align-items: stretch;
          margin-bottom: 14px;
        }
        /* VerdictCard carries its own bottom margin for the stacked case; the
           grid gap owns the spacing here. */
        .lv-day-week-row > .lv-verdict {
          margin-bottom: 0;
          height: 100%;
        }
        .lv-day-week-row > * {
          height: 100%;
        }
        @media (max-width: 900px) {
          .lv-day-week-row {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

      {/*
        Today and this week, side by side.

        Today leads in DOM order, so it lands on the right in RTL and the left
        in LTR — first in reading order either way, which is what it is: the
        thing you act on now, with the week beside it as context. They collapse
        to one column below 900px, where two cards of prose would be unreadable.
      */}
      {/*
        What is waiting on the owner, above everything else.

        Ahead of the briefing on purpose: the briefing is what happened, and
        this is what has not happened yet. It renders nothing when nothing is
        stuck, so a business that is on top of things sees the dashboard it had
        before.
      */}
      {gaps && gaps.length > 0 && !heroIsTasks && (
        <div style={{ marginBottom: 16 }}>
          <NeedsYouCard gaps={gaps} onChanged={onGapsChanged} />
        </div>
      )}

      {/*
        ───────────────────────────────────────────────────────────────────────
        NO VERDICT UNTIL THERE IS SOMETHING TO REPORT A VERDICT ON.
        ───────────────────────────────────────────────────────────────────────
        This card reads the week back to the owner: who arrived, who got in
        touch, what was booked and what was paid. Before anything is published
        it has none of that, and its `!hasPublished` branch filled the gap by
        repeating the setup — "Nothing can reach you yet. All that's left is a
        booking link" — which is the readiness card's subject, said a second
        time, further down the page, in a card whose whole shape promises
        figures.

        It had also gone stale in the way everything keyed on `hasPublished`
        did: that flag excludes contact-form links, so it claimed nothing could
        reach a business whose enquiry form has been live all along.

        So the card waits. The readiness card owns the setup; this one owns the
        week, and starts when there is a week to own.
      */}
      {hasPublished && (briefingForCard ? (
        <div className="lv-day-week-row">
          <DailyBriefingCard
            lines={briefingForCard.lines}
            dateLabel={briefingForCard.dateLabel}
            emailEnabled={briefingForCard.emailEnabled}
            timezone={briefingForCard.timezone}
          />
          <VerdictCard
            status={verdict.status}
            verdict={verdict.text}
            verdictSub={verdict.sub}
            when={verdict.when}
            figures={verdict.figures}
            highlight={verdict.highlight}
            fillHeight
            review={healthSummary ?? null}
            /*
             * A priority names an insight; pressing it moves the advisor carousel
             * to that card rather than opening a second surface. The index is how
             * that carousel is addressed — there is no by-id selector — and an
             * insight since dismissed simply is not found, so nothing moves.
             */
            onOpenInsight={(insightId) => {
              const index = advisorInsights.findIndex(i => i.id === insightId);
              if (index >= 0) setCurrentInsightIndex(index);
            }}
          />
        </div>
      ) : (
        <VerdictCard
          status={verdict.status}
          verdict={verdict.text}
          verdictSub={verdict.sub}
          when={verdict.when}
          figures={verdict.figures}
          highlight={verdict.highlight}
          review={healthSummary ?? null}
          /*
           * A priority names an insight; pressing it moves the advisor carousel
           * to that card rather than opening a second surface. The index is how
           * that carousel is addressed — there is no by-id selector — and an
           * insight since dismissed simply is not found, so nothing moves.
           */
          onOpenInsight={(insightId) => {
            const index = advisorInsights.findIndex(i => i.id === insightId);
            if (index >= 0) setCurrentInsightIndex(index);
          }}
        />
      ))}

      {/* Tips Stepper. On the journey card only the "before you publish" tip
          survives (decided by default): the stuck and leak tips were the old
          map's, and the cards now say the same thing with the right figures. */}
      {tips.length > 0 && (!isJourney || !hasPublished) && (
        <TipsStepper
          tips={tips}
          // Clicking a marker on the map points this at the tip it belongs to.
          // Without it `tipIndex` was set and read by nothing, so the marker
          // was decoration that looked like a button.
          activeIndex={tipIndex}
          pulseKey={tipPulse}
          onSelectTip={handleTipSelect}
        />
      )}

      {/* Funnel map and its drawer travel together — the drawer is only the
          detail view of a station the map shows, so one without the other is
          a panel about nothing. */}
      {showPipeline && (
        <>
          {journeyView ? (
            /* The customer journey card. Its selection is what was PRESSED,
               never the seeded `selectedNode`, so nothing looks open until
               the owner opens it. */
            <FunnelMap
              stations={journeyView.stations}
              gaps={journeyView.gaps}
              selectedKey={pickedKey ?? undefined}
              onSelectNode={key => {
                setSendRecipients(null);
                handleNodeSelect(key);
              }}
              title={t('jcard.title')}
              subtitle={t('jcard.subtitle')}
              pill={journeyView.pill}
              summary={journeyView.summary}
            />
          ) : (
            <FunnelMap
              stations={funnelStations}
              gaps={funnelGaps}
              // The tip's own title travels with it, so the marker can say what
              // it is about instead of showing a number with no referent.
              tips={tips.map(tip => ({ at: tip.at, n: tip.n, label: tip.t }))}
              selectedKey={selectedNode}
              onSelectNode={handleNodeSelect}
            />
          )}

          {/*
            NO PERIOD CAPTION.

            A line here used to spell out that the map mixes windows — visitors
            over 30 days, stage counts as they stand now. Removed on the owner's
            call: the dashboard was carrying too much text, and this was a
            sentence every reader paid for while few needed it.

            What it protected against is still true and is now undefended: the
            figures read left to right as one flow, so a stage count larger than
            the one before it invites "how did that grow?". If that question
            ever comes back, the fix is to put each window on its own station
            rather than to restore a paragraph under the map.
          */}
          {/* The drill-down. Null until a circle or a connector is pressed, and
              FunnelDrawer renders nothing for null.

              `onAction` so the panel's own button works; `onClose` so the panel
              can be put away without hunting for the station that opened it. */}
          <FunnelDrawer
            content={journeyView ? (pickedKey ? journeyView.details[pickedKey] ?? null : null) : gapDrawer}
            onAction={journeyView ? handleJourneyAction : action => onAction?.(action)}
            onClose={() => {
              setPickedKey(null);
              setSendRecipients(null);
            }}
          />
          {/* The owner sees the email and who gets it before anything goes. */}
          {journeyView && pickedKey && sendRecipients && (
            <JourneySendConfirm
              key={pickedKey}
              recipients={sendRecipients}
              onCancel={() => setSendRecipients(null)}
              onDone={() => onAction?.('refresh_dashboard')}
            />
          )}
        </>
      )}

      {/* How clients reach you, and where they came from. Placed after the
          pipeline so the reader has seen the funnel before being asked which
          channels feed it.

          Unconditional. This card carries the smart link — which for a business
          with no website is the ONLY way a client reaches it — and that has
          nothing to do with whether they wanted their Instagram read. */}
      <ChannelsOverviewCard
        performance={channelPerformance}
        onChanged={onChannelsChanged}
        /* The onboarding answer decides how the connections control reads,
           never whether this card is here. */
        offerConnections={!connectionsWanted}
        /* Already on this component from `/api/business-os/stats` — the
           connections column lists owned surfaces beside connected accounts,
           and needed no query of its own to do it. Undefined rather than
           false while the stats call is in flight: "not told yet" must not
           render a Publish button at a business that has a published site. */
        owned={ownedSurfaces}
        onAction={action => onAction?.(action)}
        inboxChannel={inboxChannel}
      />

      {/*
        ONE advisor.

        The engine's pending detections are the advice: trends, and the agents
        that answer them. The chasers are not advice and are not here; they
        are duties on the team card below. When there are no insights, the idle
        card says so in one line rather than narrating the account's age back
        at the reader — the only scripted copy left is the setup pitch, which
        exists because its buttons genuinely do something.
      */}
      {(advisorInsights.length > 0 ? (
        <InsightAdvisorCard
          insights={advisorInsights}
          operational={operationalPending}
          currentIndex={currentInsightIndex}
          projection={advisorInsights[currentInsightIndex]?.projection}
          automationConfig={automationConfig}
          stage={vectorMaturity?.maturityLevel === 'cold_start' ? 'setup' : 'run'}
          onIndexChange={setCurrentInsightIndex}
          onAction={handleInsightAction}
          onAutomate={handleInsightAutomate}
          onDeclineAutomate={handleDeclineAutomate}
          /* The server has already closed the insight; this is what takes it
             off the carousel without a page reload. */
          onAgentInstalled={refreshInsights}
          installedAutomationIds={installedAutomationIds}
          installedAgents={installedAgents}
          handlers={handlers}
          quietPrompt={quietPrompt}
          onQuietAnswer={answerQuiet}
          onQuietClose={closeQuietPrompt}
          quietTypes={quiet.types}
          onShowAgain={showAgain}
        />
      ) : (
        <>
        {/*
          The quiet question (B-5) when the press emptied the carousel: there
          is no advisor card left to carry it, so it sits above the idle card.
        */}
        {quietPrompt && (
          <QuietQuestion
            key={quietPrompt.insightId}
            insightId={quietPrompt.insightId}
            onAnswer={answerQuiet}
            onClose={closeQuietPrompt}
          />
        )}
        <AdvisorIdleCard
          isSetup={!hasPublished}
          isRTL={isRTL}
          t={t}
          onPublish={() => onConfigureClick?.('website')}
        />
        {/*
          The hidden list (B-6) when no advisor card is on screen: an owner who
          has quieted every kind of advice must still see the list and bring
          one back. Renders nothing when nothing is quiet.
        */}
        <QuietHiddenList types={quiet.types} onShowAgain={showAgain} />
        </>
      ))}

      {/*
        WHAT IS ALREADY BEING HANDLED, directly under what still needs a person.

        The pairing is the point. The advisor offers an agent and the insight
        closes, so without this the owner's last sight of something they
        switched on was the card disappearing. Every chaser and agent, what can
        be added, and each one's settings and history live here. `onAction` so
        the mailbox duty can raise `connect_inbox_channel`: the wizard that
        edits what it watches is mounted by the page.
      */}
      <YourStaffCard
        automations={automations}
        recommended={recommendedAgents}
        onChaserChange={handleOperationalDecide}
        onChaserNotify={handleOperationalNotify}
        onAction={onAction}
      />

      {/* One vectors strip, from the server's own reading.
          There used to be two: this one, hand-rolled from dashboard stats, and
          the real VectorsStrip inside InsightAdvisorCard. They disagreed —
          leads lit at 5 contacts here against 10 server-side, cash on any
          payment here against any invoice there — so the same vector could read
          differently in two places a few hundred pixels apart. */}
      {vectorMaturity && (
        <div style={{ marginTop: '12px' }}>
          <VectorsStrip vectorMaturity={vectorMaturity} standalone />
        </div>
      )}

      {/* Footer Replay */}
      {replayData.rows.length > 0 && (
        <FooterReplay
          label={t('replay.button') || 'See what happened'}
          modal={replayData}
        />
      )}

      {/* The standalone "What I've handled for you today" block used to sit
          here. It has moved into the briefing at the top of the page, which
          covers the same ground in one narrative rather than a second list of
          today's events three cards below the first.

          Note for whoever reads this next: the comment that used to sit here
          said a second copy lived inside InsightAdvisorCard. It does not, and
          did not — HandledSection is rendered nowhere as of this change. It is
          still exported from ./index.ts. Either give it a home or delete it;
          this codebase has already carried two orphaned insight components
          (ReportCard, MyDaySection) long enough for both to be forgotten. */}

        </>
      )}

      </>
      )}
    </section>
  );
}

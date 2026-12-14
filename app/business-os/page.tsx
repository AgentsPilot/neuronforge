'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/components/UserProvider';
import { marketingLoginUrl } from '@/lib/utils/marketingUrl';
import { createLogger } from '@/lib/logger';
import { notifyCreditUsageChanged } from '@/lib/business-os/client/creditUsageSignal';
import { LiveDashboard, GapView, OperationalItem, SetupItem, FunnelStats, WeeklyStats, MilestoneData, PipelineStage, ChannelPerformance } from '@/components/business-os/insight';
import type { JobHandlers } from '@/lib/business-os/jobs/whoHandles';
import { usePluginRepair } from '@/hooks/usePluginRepair';
import { connectionsInUse } from '@/lib/business-os/plugins/connectionsInUse';
import { shapeFromProfile, UNKNOWN_SHAPE, type BusinessShape } from '@/lib/business-os/setup/setupGraph';
import { ChatCommandPanel, ChatCommandPanelRef } from '@/components/business-os/ChatCommandPanel';
import { LazyConfigurationDialog, LazySchedulingDialog } from '@/components/business-os/lazyDialogs';
import type { CatalogueService } from '@/components/business-os/insight/YourServicesPanel';
import { useConfigurationDialog } from '@/components/business-os/ConfigurationDialogProvider';
import { useCapabilities } from '@/components/business-os/CapabilitiesProvider';
import { CHANNELS_CARD_ID } from '@/components/business-os/insight/ChannelsOverviewCard';
import { CRMContactModal } from '@/components/crm/CRMContactModal';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { InboxChannelSetupDialog } from '@/components/business-os/leads/InboxChannelSetupDialog';
import type { InboxChannelStatus } from '@/lib/business-os/leads/inboxChannel';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { PAGE_CONTAINER, scrollIntoBusinessOsView } from '@/lib/business-os/pageContainer';

import type { DialogAction } from '@/lib/business-os/DraftManagerTypes';
import type { CRMContact } from '@/lib/repositories/CRMContactRepository';
import type { CRMPipelineStage } from '@/lib/repositories/CRMPipelineStagesRepository';

const logger = createLogger({ module: 'BusinessOSDashboard' });

export interface DayBriefing {
  narrative: string;
  /** The business's own local date, 'YYYY-MM-DD'. */
  date: string;
  /** Undefined when the business has not set one — the email cannot be enabled. */
  timezone?: string;
  isQuiet: boolean;
  source: 'llm' | 'fallback';
  /** Whether the briefing is also emailed each morning. */
  emailEnabled: boolean;
}

interface MyDayData {
  userName: string;
  greeting: 'morning' | 'afternoon' | 'evening';
  /** Null until loaded, and on any day the briefing could not be produced. */
  briefing: DayBriefing | null;
}

// Calculate greeting based on current time
function getGreetingFromTime(): 'morning' | 'afternoon' | 'evening' {
  const hour = new Date().getHours();
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

function BusinessOSContent() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { t, language, timeZoneOptions } = useLanguage();
  /** The assistant panel is hidden until the button on the insight card is pressed. */
  const [assistantOpen, setAssistantOpen] = useState(false);
  const chatPanelRef = useRef<ChatCommandPanelRef>(null);

  const [loading, setLoading] = useState(true);
  // The dashboard keeps its OWN dialog instance for the chat-driven flows
  // (prefilled services, single visible tab, callbacks into the conversation).
  // The readiness chips want none of that, so they open the layout-level one
  // through the provider instead of borrowing this state.
  const { openConfiguration } = useConfigurationDialog();
  // The nav bar's capability set, re-asked whenever this page edits the catalogue.
  const { refresh: refreshCapabilities } = useCapabilities();
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [configInitialTab, setConfigInitialTab] = useState<'services' | 'availability' | 'intake' | 'payments'>('services');
  const [configVisibleTabs, setConfigVisibleTabs] = useState<('services' | 'availability' | 'intake' | 'payments')[] | undefined>(undefined);
  const [configServiceToEdit, setConfigServiceToEdit] = useState<string | undefined>(undefined);

  /**
   * EVERY service, drafts included, for the card that says which to finish.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Read here rather than added to `/api/business-os/stats`, deliberately. That
   * route already reads the catalogue, but as `serviceShapes`, filtered to
   * `status = 'active'` — and that filter is load-bearing: the business SHAPE
   * must come from the published catalogue only, which `theGatesDoNotContradict`
   * pins as "a draft decides nothing". Widening it would change what blocks
   * publishing and which tabs exist.
   *
   * Its results are also destructured positionally out of one large
   * `Promise.all`, where inserting a query shifts every value after it.
   *
   * So the drafts come from the endpoint that already returns them, on their
   * own, and feed exactly one card.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [catalogue, setCatalogue] = useState<CatalogueService[]>([]);

  const fetchCatalogue = useCallback(async () => {
    try {
      const response = await fetch('/api/scheduling/services');
      if (!response.ok) return;
      const body = await response.json();
      if (body?.success && Array.isArray(body.services)) {
        setCatalogue(body.services as CatalogueService[]);
      }
    } catch {
      /* The card renders nothing without a catalogue, which is the right
         behaviour for "we could not ask". */
    }
  }, []);

  useEffect(() => {
    void fetchCatalogue();
  }, [fetchCatalogue]);

  /**
   * Has the owner said their catalogue is finished?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Kept in `dismissed_setup_steps`, which the setup checklist has used for
   * exactly this since it was written, and which `setup-status` already returns
   * and `dismiss-step` already writes — `services` is in that route's enum. No
   * new column, no new endpoint, and one place where "the owner said so" lives.
   *
   * It cannot be inferred. A contractor selling one thing and a contractor who
   * has added one thing so far are identical from here, and publishing is not
   * a declaration that you have stopped.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [servicesDone, setServicesDone] = useState(false);
  /** They have said they do not want a link. Same store, same meaning. */
  const [websiteSkipped, setWebsiteSkipped] = useState(false);
  /** They do not want the mailbox read, for now. */
  const [mailboxSkipped, setMailboxSkipped] = useState(false);
  /*
   * Step 0: has a human confirmed the clock and the currency?
   *
   * `timezone_confirmed_at` is the marker, and the confirm button writes both
   * values in one request — so the stamp is the honest answer for the pair. It
   * starts TRUE so a slow or failed read never puts a blocking card in front
   * of a business that answered this months ago; the fetch below lowers it only
   * on a definite "no".
   */
  const [clockConfirmed, setClockConfirmed] = useState(true);

  /**
   * Tell the tab bar a phase was answered.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `BusinessOSTabs` caches its answer per session and re-asks on navigation or
   * on this event. Answering a phase changes neither — declining the mailbox is
   * a click, not a route change — so the tabs the account had just earned
   * stayed hidden until something else happened to navigate.
   *
   * Fired on EVERY phase answer, not only on publishing. Skipping the link,
   * declining the mailbox and finishing the catalogue all change what the bar
   * should show, because a dismissed step opens its tab: the owner said they
   * would handle it themselves, and the tab is where they would.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const notifySetupChanged = useCallback(() => {
    try {
      /*
       * ───────────────────────────────────────────────────────────────────────
       * THE KEY IS NOT DELETED. THAT DELETE WAS THE BUG.
       *
       * It used to `removeItem` here, back when the tab bar computed the answer
       * for itself and the delete simply meant "ask again". The bar no longer
       * computes it: the dashboard does, from `everyPhaseAnswered`, because
       * three of the phases are invisible to a step list.
       *
       * So the delete became "forget the answer", and an absent key reads as
       * UNKNOWN — which the bar deliberately fails open on, because a slow
       * check must not take the navigation from a working business. Publishing
       * the booking link fired this, the key vanished, and every tab appeared
       * in the middle of the walkthrough. Reported twice: "all the tabs got
       * open" and "publishing the link make the setup skip steps".
       *
       * The event still fires, which is what makes the bar re-read the steps
       * and the dashboard re-assert the answer. Nothing needs to be forgotten
       * for that to happen.
       * ───────────────────────────────────────────────────────────────────────
       */
      window.dispatchEvent(new Event('bos:setup-changed'));
    } catch {
      /* Dispatch refused, which is close to impossible. The next navigation
         re-reads everything anyway. */
    }
  }, []);

  const fetchSetupPhase = useCallback(async () => {
    try {
      const response = await fetch('/api/business-os/setup-status');
      if (!response.ok) return;
      const body = await response.json();
      const steps: string[] = body?.status?.dismissedSteps ?? [];
      setServicesDone(steps.includes('services'));
      setWebsiteSkipped(steps.includes('website'));
      setMailboxSkipped(steps.includes('mailbox'));
    } catch {
      /* Unknown stays false, which keeps the catalogue phase open. Being wrong
         that way shows a card one step behind; the other way skips a phase the
         owner never finished. */
    }
  }, []);

  useEffect(() => {
    void fetchSetupPhase();
  }, [fetchSetupPhase]);

  /**
   * "I do not need a link."
   *
   * Recorded as dismissing the `website` step, which is what that record has
   * meant since it was written. Where no mailbox is offered it is also the end
   * of the setup: there is nothing after being found.
   */
  const handleSkipWebsite = useCallback(async () => {
    setWebsiteSkipped(true);
    try {
      await fetch('/api/business-os/setup-status/dismiss-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stepId: 'website' }),
      });
    } catch {
      /* The next load corrects it. */
    }
    notifySetupChanged();
  }, [notifySetupChanged]);

  const handleSkipMailbox = useCallback(async () => {
    setMailboxSkipped(true);
    try {
      await fetch('/api/business-os/setup-status/dismiss-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stepId: 'mailbox' }),
      });
    } catch {
      /* The next load corrects it. */
    }
    notifySetupChanged();
  }, [notifySetupChanged]);

  /** They changed their mind: bring the link step back. */
  const handleUnskipWebsite = useCallback(async () => {
    setWebsiteSkipped(false);
    try {
      await fetch('/api/business-os/setup-status/dismiss-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stepId: 'website', undo: true }),
      });
    } catch {
      /* The next load corrects it. */
    }
    notifySetupChanged();
  }, [notifySetupChanged]);

  const handleServicesDone = useCallback(async () => {
    /* Optimistic: the card moves on at once and the write confirms it. A failed
       write leaves the next load back on the services phase, which is the
       recoverable direction. */
    setServicesDone(true);
    try {
      await fetch('/api/business-os/setup-status/dismiss-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stepId: 'services' }),
      });
    } catch {
      /* Left as it is on screen; `fetchSetupPhase` corrects it next load. */
    }
    notifySetupChanged();
    /* No stats refetch: a dismissal is recorded in `dismissed_setup_steps`,
       which `setup-status` reads and `/stats` knows nothing about. Calling
       `fetchDashboardData` here also put it in this callback's dependency
       array, which React evaluates DURING RENDER — before the const that
       declares it — so the page threw a temporal-dead-zone ReferenceError
       before painting. */
  }, [notifySetupChanged]);

  /**
   * Open the services editor on one row, which is what the card's button does.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * ONE TAB WHILE THE SETUP IS UNFINISHED, for the same reason the first step
   * opens on Business alone: somebody who pressed "open the service" asked one
   * question, and a six-tab dialog answers six. Availability, Payments and
   * Invoices in particular are consequences of what this service turns out to
   * be, and the service itself is where it will say so.
   *
   * Afterwards the full bar, unchanged: an owner editing a service on a running
   * business may well want the hours or the invoice settings next, and taking
   * those away to tidy up a first-day screen would be a worse product for
   * everyone who got past the first day.
   *
   * `bos_setup_complete` is written by `BusinessOSTabs`, the one place that asks
   * `setup-status`. Absent means unknown, which opens everything.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const handleOpenService = useCallback((serviceId: string) => {
    const inSetup =
      typeof window !== 'undefined'
      && window.sessionStorage.getItem('bos_setup_complete') === '0';

    setConfigInitialTab('services');
    setConfigVisibleTabs(inSetup ? ['services'] : undefined);
    setConfigServiceToEdit(serviceId);
    setIsConfigOpen(true);
  }, []);
  const [configServicePrefill, setConfigServicePrefill] = useState<Record<string, any> | undefined>(undefined);
  const [configAvailabilityDays, setConfigAvailabilityDays] = useState<string[] | undefined>(undefined); // Days to pre-select in availability editor
  const [pendingDraftService, setPendingDraftService] = useState<{ name: string; duration: number; price: number; currency: string } | null>(null);
  const [pendingServiceUpdate, setPendingServiceUpdate] = useState<{ serviceId: string; serviceName: string; updates: Record<string, any>; updateDescription: string } | null>(null);

  // Delete confirmation dialog state
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    entityType: 'service' | 'contact' | 'booking' | 'task' | 'invoice';
    entityId: string;
    entityName: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Contact modal state
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<CRMContact | undefined>(undefined);
  const [contactPrefill, setContactPrefill] = useState<Record<string, any> | undefined>(undefined);
  const [pipelineStages, setPipelineStages] = useState<PipelineStage[]>([]);

  // Scheduling dialog state
  const [isSchedulingDialogOpen, setIsSchedulingDialogOpen] = useState(false);
  const [schedulingInitialDate, setSchedulingInitialDate] = useState<string | undefined>(undefined);
  const [schedulingInitialBookingId, setSchedulingInitialBookingId] = useState<string | undefined>(undefined);

  // My Day section collapsed state - controls expanded height for chat and cards
  const [isMyDayCollapsed, setIsMyDayCollapsed] = useState(false);

  // Insight card collapsed state


  // My Day data - use time-based greeting as initial state
  /*
   * Everything waiting on the owner, from the gap registry.
   *
   * Its own state, and its own failure: a dashboard that will not load because
   * one card's query failed is worse than a dashboard missing one card.
   */
  const [gaps, setGaps] = useState<GapView[]>([]);

  /** Work the platform is offering to take on, with its live counts. */
  const [automations, setAutomations] = useState<OperationalItem[]>([]);
  /* Who handles each client job (J-R4), from the same gaps response. Undefined
     until read, which the advisor card treats as "the owner". */
  const [jobHandlers, setJobHandlers] = useState<JobHandlers | undefined>(undefined);

  const [myDay, setMyDay] = useState<MyDayData>(() => ({
    userName: '', // Empty until loaded from API
    greeting: getGreetingFromTime(),
    briefing: null
  }));


  // LiveDashboard data state
  const [setupItems, setSetupItems] = useState<SetupItem[]>([]);
  /**
   * The three answers from the onboarding chat, read off the same stats call.
   * They decide which steps this business is asked for at all — without them
   * the readiness chain shows a card processor to someone who takes cash.
   */
  const [setupShape, setSetupShape] = useState<BusinessShape>(UNKNOWN_SHAPE);
  const [funnelStats, setFunnelStats] = useState<FunnelStats | undefined>(undefined);
  /** The same funnel over 7 days — read only by the verdict card. */
  const [weeklyStats, setWeeklyStats] = useState<WeeklyStats | undefined>(undefined);
  /**
   * Whether a client can reach this business at all, and by what.
   *
   * `is_reachable` is a live page OR an active smart link — a smart link is the
   * publication for a business that needs no website, so neither is hardcoded
   * as THE way to be live. The dashboard used to infer this from the website
   * setup item and got it wrong for exactly those businesses.
   */
  const [reach, setReach] = useState<{
    isReachable: boolean;
    livePages: boolean;
    smartLinks: boolean;
    /** Live pages split by kind, so a surface can be named rather than guessed. */
    websiteCount: number;
    landingCount: number;
    smartLinkCount: number;
    /** Pages that exist but are not live, so the panel can say "publish". */
    websiteDrafts: number;
    landingDrafts: number;
  } | undefined>(undefined);
  const [milestoneData, setMilestoneData] = useState<MilestoneData | undefined>(undefined);
  const [channelPerformance, setChannelPerformance] = useState<ChannelPerformance | undefined>(undefined);

  /*
   * The mailbox lead channel, read ONCE for this whole page.
   *
   * Two surfaces need it — the connections column offers to set it up, and
   * readiness names the state where leads are filed and nobody is answered —
   * and they are not allowed to disagree, so neither fetches for itself.
   *
   * Null until the first answer. The card and the readiness row both render
   * nothing on null, which is the right behaviour for "not told yet": a
   * business that HAS this running must not be shown an invitation to set it
   * up for the second it takes to find out.
   */
  const [inboxChannel, setInboxChannel] = useState<InboxChannelStatus | null>(null);
  const [inboxSetupOpen, setInboxSetupOpen] = useState(false);

  /*
   * Connections that have died, for the top of the page.
   *
   * No fetch of its own: `useAuth` already holds every plugin's status for the
   * session, and an expired one is flagged there. The hook adds the repair
   * sequence and nothing else. See `hooks/usePluginRepair`.
   */
  const { expired, repairing, failure: repairFailure, repair } = usePluginRepair();

  /**
   * Which of those this business actually depends on.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE HOOK'S LIST IS PLATFORM-WIDE AND MUST BE SCOPED BEFORE IT IS SHOWN.
   *
   * It carries every lapsed grant this user holds, from anywhere in the
   * product — the agent wizard, the plugin tester, a workflow from last year.
   * Shown unfiltered, an owner who reads Gmail and nothing else is told to
   * reconnect Sheets, Slack and Drive, which teaches them the amber line is
   * noise and the next one gets skipped with it.
   *
   * `connectionsInUse` answers it from facts this page already holds: the
   * mailboxes with a lead channel on them, and the setup items that say
   * whether calendar sync, the Meta page and the Google listing are
   * configured. No request of its own.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const brokenConnections = useMemo(() => {
    const completed = (id: string) => setupItems.some(item => item.id === id && item.completed);

    const inUse = connectionsInUse({
      /* Only mailboxes with a channel actually set up, so a Gmail business is
         never told to reconnect Outlook. */
      mailProviders: inboxChannel?.channels.map(channel => channel.provider) ?? [],
      calendar: completed('calendar'),
      meta: completed('meta_insights'),
      listing: completed('google_business'),
    });

    return expired.filter(connection => inUse.has(connection.key));
  }, [expired, setupItems, inboxChannel]);

  const readinessAttention = useMemo(
    () =>
      brokenConnections.map(connection => ({
        key: connection.key,
        title: t('readiness.brokenTitle', { plugin: connection.name }),
        /* What it COSTS, not what went wrong technically. An owner acts on
           "your agents cannot use it", not on "the token expired". */
        detail: t('readiness.brokenDetail', { plugin: connection.name }),
        actionLabel: t('readiness.brokenAction'),
        busy: repairing === connection.key,
        error: repairFailure?.key === connection.key
          ? t(`readiness.${repairFailure.message === 'reconnect_failed' ? 'brokenFailedConnect' : 'brokenFailedRefresh'}`)
          : undefined,
      })),
    [brokenConnections, repairing, repairFailure, t]
  );

  const refreshInboxChannel = useCallback(async () => {
    try {
      const response = await fetch('/api/business-os/leads/inbox/status', { cache: 'no-store' });
      const body = await response.json();
      if (body?.success) setInboxChannel(body.data as InboxChannelStatus);
    } catch {
      /* One card's worth of silence. The status route never throws on its own
         account, so reaching here means the network did. */
    }
  }, []);

  /*
   * ── ASKED AGAIN WHEN THE OWNER COMES BACK ─────────────────────────────────
   *
   * This ran once. The readiness row it feeds says "website leads are not being
   * answered", and the switch that answers it lives in Settings — so the owner
   * left this page, turned replies on, came back, and the row was still there,
   * built from the answer this page got before they went. It cleared on a hard
   * reload, which reads as the fix not having worked.
   *
   * `pathname` re-asks whenever the route changes, which is exactly the trip
   * the owner makes to fix it. The status route is a handful of narrow reads
   * and `cache: 'no-store'` already, so asking again costs one request.
   */
  const pathname = usePathname();

  useEffect(() => {
    void refreshInboxChannel();
  }, [refreshInboxChannel, pathname]);

  /**
   * Pause or resume one mailbox's channel.
   *
   * The route answers with the whole fresh status, so the card re-renders from
   * the server's view rather than from an optimistic guess that could disagree
   * with it.
   */
  const setInboxChannelRunning = useCallback(async (provider: string, running: boolean) => {
    try {
      const response = await fetch('/api/business-os/leads/inbox/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, running }),
      });
      const body = await response.json();
      if (body?.success) setInboxChannel(body.data as InboxChannelStatus);
    } catch {
      /* The card keeps showing the state it had, which is still the truth:
         nothing was written. */
    }
  }, []);




  /**
   * Bound to the language, because it writes translated text into state.
   *
   * The setup items are built here — titles, descriptions and the "still
   * needs" line all resolved through `t` at fetch time rather than at render.
   * As a plain function it was captured by callbacks with empty dependency
   * lists, which froze the version from the first render — and on the first
   * render the language context has not resolved the user's language yet, so
   * that version speaks English. Closing a dialog re-ran the frozen copy and
   * two rows of a Hebrew card turned English.
   */
  const fetchDashboardData = useCallback(async () => {
    try {
      // Fetch My Day data, stats, and pipeline stages in parallel
      // Use cache: 'no-store' to ensure fresh data on each load
      const [myDayResponse, statsResponse, stagesResponse, channelsResponse, weekChannelsResponse] = await Promise.all([
        // The briefing may have been narrated (an owner AI action): once this
        // response settles, resolved or not, the credits card may re-read (S-5).
        fetch('/api/business-os/my-day', { cache: 'no-store' }).finally(notifyCreditUsageChanged),
        fetch('/api/business-os/stats', { cache: 'no-store' }),
        fetch('/api/crm/pipeline-stages', { cache: 'no-store' }),
        fetch('/api/business-os/channel-insights?period=month', { cache: 'no-store' }),
        // The same question over 7 days, for the verdict card's "This week"
        // sentence. A second call rather than a narrower one: the monthly
        // result above is what the channels card and the top-lead-channel line
        // read, and re-pointing it at a week would quietly shrink both.
        fetch('/api/business-os/channel-insights?period=week', { cache: 'no-store' })
      ]);

      /*
       * What needs the owner, and what the platform is offering to take off
       * their hands — one request, on its own.
       *
       * Deliberately outside the Promise.all above: this list is the newest
       * thing on the dashboard, and a failure here must cost only its card.
       *
       * The automations used to be a second request to
       * `/api/business-os/automations/operational`, which opened by running the
       * same six gap definitions this one had just run — eleven queries twice,
       * concurrently, for one answer. They now travel back together. The
       * decision PUT still goes to that route.
       */
      fetch('/api/business-os/gaps', { cache: 'no-store' })
        .then(response => response.json())
        .then(data => {
          setGaps(data?.success ? data.gaps : []);
          /*
           * ALL of them reach the card, decided or not.
           *
           * This used to keep only the undecided, on the reasoning that an
           * approved automation is a setting and the advisor asks open
           * questions. The consequence was one-way: approving something removed
           * it from the only place it appeared, so an owner who turned on
           * invoice chasing had nowhere to turn it off again, and nowhere to see
           * that it was running at all.
           *
           * The card now renders the three states — running, turned down, not
           * yet answered — so the page can stay an honest list of what the
           * platform will do on the business's behalf rather than a queue of
           * questions that empties and never refills.
           */
          setAutomations(
            data?.success
              ? ((data.automations ?? []) as OperationalItem[])
              : []
          );
          setJobHandlers(
            data?.success && data.handlers && typeof data.handlers === 'object'
              ? (data.handlers as JobHandlers)
              : undefined
          );
        })
        .catch(() => {
          setGaps([]);
          setAutomations([]);
          setJobHandlers(undefined);
        });

      // Where clients came from. Failing here must degrade only that section,
      // never the whole dashboard.
      //
      // The visit total also feeds the funnel's first station below, so it is
      // held here rather than read off state — setChannelPerformance won't have
      // applied by the time the funnel is built in this same pass.
      let channelVisits: number | undefined;
      let offSiteActions = 0;
      try {
        const channelsData = await channelsResponse.json();
        const performance = channelsData.success ? channelsData.data : undefined;
        setChannelPerformance(performance);
        channelVisits = performance?.visits?.total;

        /*
         * Calls and direction requests, summed across channels.
         *
         * Held alongside the visit total for the same reason: the funnel is
         * built in this same pass, before `setChannelPerformance` has applied.
         *
         * NOT added to `channelVisits`. The first station counts people who
         * arrived at something the business owns; a tap on a listing's phone
         * number is somebody who found them and never arrived anywhere, so the
         * two measure different acts and the station reports them on separate
         * lines. Folding them together would inflate the top of the funnel and
         * quietly deflate every conversion rate below it.
         */
        offSiteActions = (performance?.rows ?? []).reduce(
          (sum: number, row: { offSiteActions?: number | null }) =>
            sum + (row.offSiteActions ?? 0),
          0
        );
      } catch {
        setChannelPerformance(undefined);
      }

      // Weekly visits, held the same way and for the same reason. Nothing but
      // the verdict sentence reads it, so it goes to no state of its own.
      let weekChannelVisits: number | undefined;
      try {
        const weekChannelsData = await weekChannelsResponse.json();
        weekChannelVisits = weekChannelsData.success ? weekChannelsData.data?.visits?.total : undefined;
      } catch {
        weekChannelVisits = undefined;
      }


      // Pipeline stages come from two endpoints. /stats returns the same rows
      // with a contact count per stage, which the funnel needs; this endpoint
      // returns them without counts. Applying this one immediately would just be
      // overwritten by /stats a few lines below — so it's held as a fallback and
      // only used if the stats call fails, which keeps the contact modal working
      // rather than leaving it with no stages at all.
      let fallbackStages: CRMPipelineStage[] | null = null;
      if (stagesResponse.ok) {
        const stagesData = await stagesResponse.json();
        if (stagesData.success && stagesData.stages) {
          fallbackStages = stagesData.stages;
        }
      }

      /*
       * The business's timezone, carried across to the readiness items below.
       *
       * `my-day` is the one endpoint that reports it HONESTLY: undefined when
       * nothing is stored, rather than the 'UTC' the column defaults to. That
       * distinction is the whole check — a business that chose UTC is done, one
       * that has never been asked is not, and the stored value cannot tell them
       * apart.
       */
      let businessTimezone: string | undefined;

      if (myDayResponse.ok) {
        const myDayData = await myDayResponse.json();
        if (myDayData.success && myDayData.data) {
          setMyDay(myDayData.data);
          /* Top level first: the briefing is null whenever its generation
             failed, and a missing narrative is not a missing timezone. The
             briefing copy stays as a fallback for an older cached payload. */
          businessTimezone = myDayData.data.timezone ?? myDayData.data.briefing?.timezone;
          /* Only a definite `false` blocks. An older payload without the field
             leaves the optimistic default alone. */
          if (myDayData.data.timezoneConfirmed === false) setClockConfirmed(false);
          if (myDayData.data.timezoneConfirmed === true) setClockConfirmed(true);
        }
      }

      if (statsResponse.ok) {
        const statsData = await statsResponse.json();
        if (statsData.success && statsData.stats) {
          const s = statsData.stats;
          // What the chat decided, before deciding what to ask for.
          setSetupShape(
            shapeFromProfile({
              payment_mode: s.business_shape?.payment_mode,
              collection_method: s.business_shape?.collection_method,
              online_presence_mode: s.business_shape?.online_presence_mode,
              /* The two the presence mode cannot carry. The readiness card
                 gates the enquiry-mail agent on both, and reads null as
                 "do not offer" rather than as false. */
              has_website: s.business_shape?.has_own_website ?? null,
              leads_arrive_by_email: s.business_shape?.leads_arrive_by_email ?? null,
              hasPricedServices: s.business_shape?.has_priced_services ?? null,
              plans: s.business_shape?.plans ?? null,
              // What the services actually say — these decide whether hours, a
              // card processor or bank details are asked for at all.
              activeServices: s.scheduling?.active_services_count ?? 0,
              scheduledServices: s.scheduling?.scheduled_services_count ?? 0,
              onlineServices: s.scheduling?.online_services_count ?? 0,
              invoicedServices: s.scheduling?.invoiced_services_count ?? 0,
              /* The whole catalogue, drafts included — what the two money
                 counts above are drawn from, and what decides whether this
                 business is asked for a processor and invoice details at all.
                 Without it a service configured to take a card answers nothing
                 until it is published, and it cannot be published until the
                 details it never asked for are filled in. */
              catalogueServices: s.scheduling?.catalogue_services_count ?? 0,
            })
          );

          // Compute setup items for LiveDashboard from stats
          const computedSetupItems: SetupItem[] = [];

          // A way for clients to reach and book.
          //
          // Publishing a website is only one of the three: a live landing page
          // or an active smart link sells just as well. A business that took
          // the smart-link route was being told to build a site it does not
          // need, so the step asks whether ANY of them exists.
          //
          // The step is about being reachable, not about wanting a site, so it
          // is pushed whenever nobody can reach them — including for a business
          // that declined a website. Gating it on `wants_website` meant that
          // business got no step at all, and the dashboard, seeing no website
          // item, concluded it was live and started reporting on a funnel with
          // no entrance.
          if (!s.website?.is_reachable) {
            /*
             * A site already built and sitting in draft is its own case.
             *
             * The generic words — "give clients a way to book", "a website, a
             * landing page or a smart link, any one of them works" — describe
             * work this business has already done. It has a site; it has not
             * published it. Told the generic thing, an owner goes looking for
             * something to build and never learns that what is left is to look
             * at what was built and decide it is ready.
             *
             * Named from what the dashboard already knows: pages exist, none is
             * live.
             */
            const hasDraftOnly = (s.website?.page_count ?? 0) > 0 && !s.website?.has_live_pages;

            /*
             * A business reached by a LINK is a third case, not the generic one.
             *
             * "A website, a landing page or a smart link, any one of them
             * works" offers a choice to somebody who has already made it: they
             * declined a website during onboarding, often because they keep
             * their own. Listing the options again reads as though we had not
             * been listening, and it hides the one short thing they actually
             * have to do.
             */
            const linkOnly = !hasDraftOnly && !s.website?.wants_website;

            computedSetupItems.push({
              id: 'website',
              title: hasDraftOnly
                ? t('setup.website.todo_publish')
                : linkOnly
                  ? t('setup.website.todo_link')
                  : t('setup.website.todo'),
              description: hasDraftOnly
                ? t('setup.website.why_publish')
                : linkOnly
                  ? t('setup.website.why_link')
                  : t('setup.website.why'),
              completed: false,
              // Two different pieces of work behind one step: publishing a
              // site, or creating the link that stands in for one.
              action: s.website?.wants_website ? 'publish_website' : 'create_booking_link'
            });
          } else if (s.website?.is_reachable) {
            computedSetupItems.push({
              id: 'website',
              title: t('setup.website.done'),
              description:
                s.website?.url ||
                (s.website?.has_smart_links ? t('setup.website.via_smart_link') : ''),
              completed: true,
              // Still not 'publish_website'. That no longer publishes anything
              // — it opens the website page to be reviewed — but the two mean
              // different things to a reader, and a step that already reads
              // "clients can reach you" is not asking anyone to publish.
              action: 'open_website'
            });
          }

          // Services setup
          if ((s.scheduling?.active_services_count || 0) === 0) {
            computedSetupItems.push({
              id: 'services',
              title: t('setup.services.todo'),
              description: t('setup.services.why'),
              completed: false,
              action: 'add_services'
            });
          } else {
            computedSetupItems.push({
              id: 'services',
              title: t('setup.services.done', { count: s.scheduling.active_services_count }),
              description: '',
              completed: true,
              action: 'add_services'
            });
          }

          // Service descriptions — recommended, never blocking.
          //
          // A business with no descriptions can still take a client end to end,
          // so this must not stand between them and trading. It is here because
          // the website's copy for a service is written from its description:
          // without one, the model writes a paragraph guessed from the name.
          //
          // Deliberately absent from the onboarding chat, where speed wins.
          const undescribed = s.scheduling?.services_without_description || [];
          if ((s.scheduling?.active_services_count || 0) > 0) {
            computedSetupItems.push({
              id: 'service_descriptions',
              title: undescribed.length === 0
                ? t('setup.descriptions.done')
                : t('setup.descriptions.todo'),
              description: undescribed.length === 0 ? '' : t('setup.descriptions.why'),
              completed: undescribed.length === 0,
              action: 'add_services',
              required: false,
              // Named, so the card says which services are still silent rather
              // than only that something is.
              missing: undescribed.length > 0 ? undescribed : undefined,
            });
          }

          // Availability setup
          if ((s.scheduling?.open_days_count || 0) === 0) {
            computedSetupItems.push({
              id: 'availability',
              title: t('setup.availability.todo'),
              description: t('setup.availability.why'),
              completed: false,
              action: 'set_hours'
            });
          } else {
            computedSetupItems.push({
              id: 'availability',
              title: t('setup.availability.done', { count: s.scheduling.open_days_count }),
              description: '',
              completed: true,
              action: 'set_hours'
            });
          }

          /*
           * The zone those hours are in.
           *
           * Only asked once there are hours to qualify, and only of a business
           * that actually shows times — a shop selling downloads never displays
           * one. Asking earlier is asking about nothing.
           *
           * Unset is not cosmetic: every hour the booking page offers is
           * currently three hours out for a Jerusalem business, the page looks
           * perfectly fine, and the first person to find out is a client at a
           * locked door.
           */
          if ((s.scheduling?.open_days_count || 0) > 0 && (s.scheduling?.scheduled_services_count || 0) > 0) {
            computedSetupItems.push({
              id: 'timezone',
              title: businessTimezone
                ? t('setup.timezone.done', { timezone: businessTimezone })
                : t('setup.timezone.todo'),
              description: businessTimezone ? '' : t('setup.timezone.why'),
              completed: Boolean(businessTimezone),
              action: 'set_timezone',
            });
          }

          // Payments setup
          if (!s.scheduling?.stripe_connected) {
            computedSetupItems.push({
              id: 'payments',
              title: t('setup.payments.todo'),
              description: t('setup.payments.why'),
              completed: false,
              action: 'connect_payments'
            });
          } else {
            computedSetupItems.push({
              id: 'payments',
              title: t('setup.payments.done'),
              description: 'Stripe',
              completed: true,
              action: 'connect_payments'
            });
          }

          // Business profile and invoice details. Both recommended, and both
          // configured in user settings rather than the configuration dialog,
          // so their chips route to /business-os/settings instead of opening a
          // tab.
          //
          // Rendered only when the stats call could actually read the fields.
          // An absent block means "not known", which must not be shown as
          // unfinished work — see profile_readiness in the stats route.
          if (s.profile_readiness) {
            /** Field codes into the words the user reads on the form. */
            const fieldLabel = (field: string) => t(`setup.field.${field}`);

            const profileDone = s.profile_readiness.profile_complete;
            computedSetupItems.push({
              id: 'profile',
              title: profileDone ? t('setup.profile.done') : t('setup.profile.todo'),
              description: profileDone ? '' : t('setup.profile.why'),
              completed: profileDone,
              action: 'complete_profile',
              required: false,
              missing: profileDone ? [] : (s.profile_readiness.profile_missing || []).map(fieldLabel),
            });

            const invoicingDone = s.profile_readiness.invoicing_complete;
            computedSetupItems.push({
              id: 'invoicing',
              title: invoicingDone ? t('setup.invoicing.done') : t('setup.invoicing.todo'),
              description: invoicingDone ? '' : t('setup.invoicing.why'),
              completed: invoicingDone,
              action: 'setup_invoicing',
              required: false,
              missing: invoicingDone ? [] : (s.profile_readiness.invoicing_missing || []).map(fieldLabel),
            });
          }

          // Brand look — recommended, not required. Listed here because the theme
          // is not only the website's: the invoice PDF and every transactional
          // email are drawn from the same colours and fonts, so a business that
          // never opens the builder sends the platform's look to its clients.
          {
            const designDone = !!s.website?.theme_customized;
            computedSetupItems.push({
              id: 'design',
              title: designDone ? t('setup.design.done') : t('setup.design.todo'),
              description: designDone ? '' : t('setup.design.why'),
              completed: designDone,
              action: 'customize_design',
              required: false
            });
          }

          // Calendar sync — recommended, not required. Bookings work without it,
          // but nothing stops a client booking over something already in your diary.
          if (!s.scheduling?.calendar_synced) {
            computedSetupItems.push({
              id: 'calendar',
              title: t('setup.calendar.todo'),
              description: t('setup.calendar.why'),
              completed: false,
              action: 'sync_calendar',
              required: false
            });
          } else {
            computedSetupItems.push({
              id: 'calendar',
              title: t('setup.calendar.done'),
              description: s.scheduling?.calendar_provider === 'outlook' ? 'Outlook' : 'Google Calendar',
              completed: true,
              action: 'sync_calendar',
              required: false
            });
          }

          /*
           * Intake form — three states, not two.
           *
           * A written-but-unpublished form is not "not set up": the work is
           * done and one click stands between it and the client. Telling that
           * owner to "set up your intake" sends them looking for a task they
           * have already finished, and the form stays unpublished because
           * nothing ever said that was the thing to do.
           */
          if (s.scheduling?.intake_draft_pending) {
            computedSetupItems.push({
              id: 'intake',
              title: t('setup.intake.review'),
              description: t('setup.intake.review_why'),
              completed: false,
              action: 'setup_intake',
              // Not merely recommended once a form is waiting: an unpublished
              // intake collects nothing, and the business believes it does.
              required: true
            });
          } else if (!s.scheduling?.intake_enabled && !s.scheduling?.intake_published) {
            // Nothing written and nothing published: genuinely not set up.
            computedSetupItems.push({
              id: 'intake',
              title: t('setup.intake.todo'),
              description: t('setup.intake.why'),
              completed: false,
              action: 'setup_intake',
              required: false
            });
          } else {
            computedSetupItems.push({
              id: 'intake',
              title: t('setup.intake.done'),
              description: '',
              completed: true,
              action: 'setup_intake',
              required: false
            });
          }

          // Meta and Google — recommended, and shown to EVERY business.
          //
          // Two steps rather than one, because they are two connections: a Meta
          // login brings Facebook and its linked Instagram together, and a
          // Google one covers Analytics and the business listing. Combined,
          // the row could not say WHICH of the two was still outstanding, which
          // is the only thing it is there to say.
          //
          // Not gated on the onboarding answer, unlike the channels card. That
          // answer said what this business wanted on day one; it is not a
          // permanent ruling. Someone who declined and later starts advertising
          // on Instagram, or opens a Google listing, has to find the way in —
          // and this chain is the one place that lists everything configurable.
          //
          // `s.channels` is already on this response, per platform, so no extra
          // request. A platform is null when it is not connected.
          const metaConnected = Boolean(s.channels?.meta || s.channels?.instagram);
          /* The LISTING only. This accepted an Analytics property too, so an
             account with GA and no listing read as "Google connected" while
             having nothing in search. Analytics is no longer offered, so no new
             account can reach that state, and the step now means one thing. */
          const googleConnected = Boolean(s.channels?.google_business_profile);

          /*
           * ── OFFERED ONLY TO AN ACCOUNT THAT ALREADY HAS IT ────────────────
           * Owner decision 2026-11-10, same decision as the tile in
           * `ChannelsCard`: `meta-insights` is read-only reach and produces no
           * contact, no enquiry and nothing an agent can act on. The product's
           * job in this phase is to CAPTURE leads, so a readiness row asking
           * for an OAuth in exchange for a number is a step that costs more
           * than it returns — and with the tile withdrawn it would be a step
           * pointing at a connect button that is no longer there.
           *
           * Still pushed when the account IS connected, for two reasons: the
           * row is how that owner sees the connection's state at all, and
           * `brokenConnections` above reads `completed('meta_insights')` to
           * decide whether a meta-insights token expiry is worth reporting.
           * Dropping the row outright would silence that alert for the
           * accounts that still have the connection live.
           *
           * Instagram and Facebook ATTRIBUTION is untouched and must stay: it
           * arrives by referrer, needs nothing connected, and is the half that
           * actually captures leads.
           */
          if (metaConnected) {
            computedSetupItems.push({
              id: 'meta_insights',
              title: t('setup.meta.done'),
              description: '',
              completed: true,
              action: 'connect_channels',
              required: false
            });
          }

          /*
           * ── AND THE LISTING, ON THE SAME TERMS AS META ────────────────────
           * Owner decision 2026-11-10. The listing reports impressions, calls
           * and direction requests: real visibility for a phone-led business,
           * but reach rather than a captured lead, and an OAuth plus a location
           * to pick. Withdrawn from the offer while the product's job is
           * capturing leads, so this row is no longer put to an owner who has
           * not connected one.
           *
           * Pushed when connected, for the same two reasons as Meta: it is how
           * that owner sees the connection at all, and `brokenConnections`
           * reads `completed('google_business')` before it will report a
           * listing token expiry.
           *
           * The `google` CHANNEL is untouched. Anyone arriving from a google.*
           * host is still attributed, with no connection at all.
           *
           * `google_business`, not `google_analytics`: the id names the one
           * thing this row was ever about, and Analytics has not been offered
           * for some time.
           */
          if (googleConnected) {
            computedSetupItems.push({
              id: 'google_business',
              title: t('setup.google.done'),
              description: '',
              completed: true,
              action: 'connect_channels',
              required: false
            });
          }

          setSetupItems(computedSetupItems);

          // Funnel numbers for LiveDashboard.
          //
          // `booked` and `paid` previously read `bookings_count` and
          // `paid_count`, neither of which this endpoint returns — `s` is
          // untyped, so both silently resolved to 0 and every downstream branch
          // that tested them (the "everything's running" verdict, the ops and
          // wins vectors, the booked/paid drawers) was permanently dead.
          //
          // Windows differ by necessity and are labelled as such in the UI:
          // visitors is a rolling 30 days, bookings and revenue follow the
          // stats period (a month by default), and the contact total is
          // all-time because a pipeline is a snapshot of where people are now,
          // not a flow through a window.
          setReach({
            isReachable: !!s.website?.is_reachable,
            livePages: !!s.website?.has_live_pages,
            smartLinks: !!s.website?.has_smart_links,
            websiteCount: s.website?.live_website_count ?? 0,
            landingCount: s.website?.live_landing_count ?? 0,
            smartLinkCount: s.website?.smart_links_count ?? 0,
            websiteDrafts: s.website?.draft_website_count ?? 0,
            landingDrafts: s.website?.draft_landing_count ?? 0,
          });

          setFunnelStats({
            // Everyone who arrived at anything this business owns, not just the
            // main website: landing pages and booking/form pages reached
            // through a smart link count too, and an analytics property
            // supersedes our own page count where it covers the same page.
            // `visitors_30d` alone left the top of the funnel reading 0 for a
            // business whose traffic arrives through any other surface.
            //
            // Falls back to the website figure when the channels call failed,
            // rather than showing nothing.
            found: channelVisits ?? s.website?.visitors_30d ?? 0,
            offSiteActions,
            touch: s.crm?.total_contacts || 0,
            booked: s.scheduling?.bookings_30d || 0,
            // Payments received: card transactions plus invoices settled
            // outside one. Both are counted over the same period as the money.
            paid: (s.payments?.successful_transactions_30d || 0) + (s.payments?.invoices_paid_30d || 0),
            // Was revenue_this_week, which put a 7-day figure beside a 30-day
            // visitor count in the same row of the same card.
            paidAmount: s.payments?.revenue_30d || 0,
            // Open meetings in the next 7 days: the journey card's clients stage.
            meetingsNext7d: s.scheduling?.appointments_next_7d ?? undefined
          });

          /*
           * The same funnel over 7 days, for the verdict card badged "This week".
           *
           * Every figure here is a 7-day flow, including contacts: the funnel
           * map wants the all-time contact snapshot, but a sentence about this
           * week wants the people who arrived in it.
           */
          setWeeklyStats({
            found: weekChannelVisits ?? s.website?.visitors_7d ?? 0,
            // People who got in touch BY THEMSELVES: contacts the owner typed
            // in or an agent imported never reached out, and counting them
            // read "4 got in touch" in a week when nobody had.
            contacts: s.crm?.self_arrived_this_week ?? s.crm?.new_this_week ?? 0,
            // Clients who booked, not appointments: nine bookings for one
            // client is one person booking. Placed this week, not starting
            // this week (`bookings_this_week` is dated by start_time with no
            // upper bound, so it counts every future appointment too).
            booked: s.scheduling?.clients_booked_this_week ?? s.scheduling?.bookings_placed_this_week ?? 0,
            // The closing beat for a business that books nothing. Counted the
            // same way the money is, so "2 paid" and the total beside it always
            // describe the same two payments.
            paidCount: s.payments?.payments_received_this_week || 0,
            revenue: s.payments?.revenue_this_week || 0,
            // What that money IS, from the server — not this browser's display
            // preference, and not the business's chosen default, which can
            // differ from what its services actually charge.
            currency: s.payments?.primary_currency ?? null
          });

          // Set real CRM pipeline stages (preferred over funnelStats)
          if (s.crm?.pipeline_stages && Array.isArray(s.crm.pipeline_stages)) {
            setPipelineStages(s.crm.pipeline_stages);
            fallbackStages = null;
          }

          // Compute milestone data
          setMilestoneData({
            firstVisitor: s.website?.first_visitor_date ? {
              date: s.website.first_visitor_date,
              source: s.website.first_visitor_source || 'direct'
            } : undefined,
            firstEnquiry: s.crm?.first_contact_date ? {
              date: s.crm.first_contact_date,
              responseTime: s.crm.first_response_time || '—'
            } : undefined,
            // Note: first_booking_amount removed - total_amount no longer on scheduling_bookings
            firstBooking: s.scheduling?.first_booking_date ? {
              date: s.scheduling.first_booking_date,
              amount: 0  // Amount no longer available from booking table
            } : undefined
          });
        }
      }

      // Only reached when /stats gave us no stages — see the note above. These
      // rows carry no contact counts, so the funnel shows an empty pipeline;
      // that matches the rest of the card, which is also empty when the stats
      // call is what failed.
      if (fallbackStages) {
        setPipelineStages(
          fallbackStages.map(stage => ({
            stage_key: stage.stage_key,
            stage_label: stage.stage_label,
            color: stage.color || '#94A3B8',
            count: 0,
          }))
        );
      }

      setLoading(false);
    } catch {
      // Error handled silently - dashboard shows default state
      setLoading(false);
    }
  }, [language]);

  /**
   * Switch automatic replies on, from the one place that says they are off.
   *
   * The toggle itself lives on the automations card, and an owner who has just
   * been told "your website leads are not being answered" should not have to go
   * and find it. Same registry id, same route that card's own switch uses, so
   * there is one writer and not two.
   *
   * Both reads are refreshed afterwards: the warning is drawn from the channel
   * status and the switch from the automations list, and leaving either stale
   * would show the owner a fix that appears not to have worked.
   */
  const enableLeadReplies = useCallback(async () => {
    try {
      const response = await fetch('/api/business-os/automations/operational', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'reply_to_enquiries', enabled: true }),
      });
      if (!response.ok) return;
      await refreshInboxChannel();
      await fetchDashboardData();
    } catch {
      /* Leaves the warning standing, which is the honest outcome. */
    }
  }, [refreshInboxChannel, fetchDashboardData]);

  useEffect(() => {
    if (user) {
      fetchDashboardData();
      return;
    }

    /*
     * No user, and auth has finished looking.
     *
     * `loading` starts true and is cleared in exactly one place — the end of
     * `fetchDashboardData`, which only runs for a signed-in user. So a browser
     * whose session could not be restored sat on the spinner FOREVER: no error,
     * no redirect, nothing in the console, and the server logs looking healthy
     * because middleware was still reading a cookie the client had lost.
     *
     * Waiting for `authLoading` matters: `user` is null for the first moment of
     * every load, and redirecting on that would bounce signed-in people to the
     * login page.
     *
     * A full navigation, not a router push — the sign-in form is on the
     * marketing site, a different origin. Same rule as `RequireAuth`.
     */
    if (!authLoading) {
      window.location.href = marketingLoginUrl();
    }
  }, [user, authLoading, fetchDashboardData]);

  // Handle chat actions (open dialogs, etc.)
  const handleChatAction = useCallback(async (action: DialogAction) => {
    switch (action.type) {
      case 'open_service_dialog':
      case 'open_service_modal':
        // Open ConfigurationDialog with services tab only
        setConfigInitialTab('services');
        setConfigVisibleTabs(['services']); // Only show Services tab
        if (action.mode === 'edit' && action.serviceId) {
          // Edit mode - pass service ID to ConfigurationDialog
          setConfigServiceToEdit(action.serviceId);
          setConfigServicePrefill(action.prefill);
        } else {
          // Create mode - auto-start new row with prefill data
          setConfigServiceToEdit(undefined);
          setConfigServicePrefill(action.prefill);
        }
        setIsConfigOpen(true);
        break;

      case 'open_contact_dialog':
        if (action.mode === 'edit' && action.contactId) {
          // Fetch the contact data to edit
          try {
            const response = await fetch(`/api/crm/contacts/${action.contactId}`);
            if (response.ok) {
              const data = await response.json();
              if (data.success && data.contact) {
                setEditingContact(data.contact);
                setContactPrefill(action.prefill);
                setIsContactModalOpen(true);
              }
            }
          } catch {
            // Error fetching contact
          }
        } else {
          // Create mode - use prefill
          setEditingContact(undefined);
          setContactPrefill(action.prefill);
          setIsContactModalOpen(true);
        }
        break;

      case 'open_availability_dialog':
        // Open ConfigurationDialog with availability tab only (hide other tabs)
        setConfigInitialTab('availability');
        setConfigVisibleTabs(['availability']); // Only show Availability tab
        setConfigAvailabilityDays(action.days); // Pre-select days if provided
        setIsConfigOpen(true);
        break;

      case 'open_booking_dialog':
        // Open scheduling dialog
        setSchedulingInitialDate(undefined);
        setSchedulingInitialBookingId(undefined);
        setIsSchedulingDialogOpen(true);
        break;

      case 'open_booking_calendar':
        // Open scheduling dialog, optionally focused on a date
        setSchedulingInitialDate(action.date);
        setSchedulingInitialBookingId(undefined);
        setIsSchedulingDialogOpen(true);
        break;

      case 'open_booking':
        // Open scheduling dialog focused on a specific booking
        setSchedulingInitialDate(undefined);
        setSchedulingInitialBookingId(action.bookingId);
        setIsSchedulingDialogOpen(true);
        break;

      case 'show_booking_list':
        // Show bookings as clickable cards in chat
        if (chatPanelRef.current && action.bookings) {
          const bookingListHtml = action.bookings.map((b: { id: string; client_name: string; service_name: string; start_time: string; status: string }) => {
            const date = new Date(b.start_time);
            const dateStr = date.toLocaleDateString(language === 'he' ? 'he-IL' : 'en-US', timeZoneOptions({ weekday: 'short', month: 'short', day: 'numeric' }));
            const timeStr = date.toLocaleTimeString(language === 'he' ? 'he-IL' : 'en-US', timeZoneOptions({ hour: '2-digit', minute: '2-digit' }));
            return `<button onclick="window.viewBooking('${b.id}')" class="booking-list-item" style="display: block; width: 100%; text-align: start; padding: 10px 12px; margin: 6px 0; background: var(--v2-bg); border: 1px solid var(--v2-border); border-radius: 10px; cursor: pointer; transition: all 0.15s;" onmouseover="this.style.borderColor='#F97316'" onmouseout="this.style.borderColor='var(--v2-border)'"><b style="display: block; font-size: 14px; color: var(--v2-text-primary);">${b.client_name}</b><span style="font-size: 12px; color: var(--v2-text-muted);">${b.service_name} · ${dateStr} ${timeStr}</span></button>`;
          }).join('');
          chatPanelRef.current.addMessage('ai', bookingListHtml);
        }
        break;

      case 'confirm_booking_cancel':
        // Show confirmation dialog for booking cancellation
        if (chatPanelRef.current) {
          const date = new Date(action.startTime);
          const dateStr = date.toLocaleDateString(language === 'he' ? 'he-IL' : 'en-US', timeZoneOptions({ weekday: 'long', month: 'short', day: 'numeric' }));
          const confirmHtml = language === 'he'
            ? `לבטל את הפגישה עם <b>${action.clientName}</b> ב${dateStr}?`
            : `Cancel booking with <b>${action.clientName}</b> on ${dateStr}?`;
          chatPanelRef.current.addMessage('ai', confirmHtml);
          chatPanelRef.current.setSuggestions([
            language === 'he' ? '✓ כן, בטל' : '✓ Yes, cancel',
            language === 'he' ? 'לא, השאר' : 'No, keep it',
          ]);
          // Store pending cancellation for confirmation handler
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).pendingBookingCancel = action.bookingId;
        }
        break;

      case 'open_invoice_dialog':
        router.push('/business-os/money?action=create');
        break;

      case 'show_service_list':
        // Show services as clickable cards in chat
        if (chatPanelRef.current && action.services) {
          const serviceListHtml = action.services.map((s: { id: string; name: string; price: number; currency: string; duration: number }) => {
            const currencySymbol = s.currency === 'ILS' ? '₪' : s.currency === 'EUR' ? '€' : s.currency === 'GBP' ? '£' : '$';
            const priceText = s.price > 0 ? `${currencySymbol}${s.price}` : (language === 'he' ? 'חינם' : 'Free');
            return `<button onclick="window.editService('${s.id}')" class="service-list-item" style="display: block; width: 100%; text-align: start; padding: 10px 12px; margin: 6px 0; background: var(--v2-bg); border: 1px solid var(--v2-border); border-radius: 10px; cursor: pointer; transition: all 0.15s;" onmouseover="this.style.borderColor='#F97316'" onmouseout="this.style.borderColor='var(--v2-border)'"><b style="display: block; font-size: 14px; color: var(--v2-text-primary);">${s.name}</b><span style="font-size: 12px; color: var(--v2-text-muted);">${s.duration} ${language === 'he' ? 'דק׳' : 'min'} · ${priceText}</span></button>`;
          }).join('');
          chatPanelRef.current.addMessage('ai', serviceListHtml);
        }
        break;

      case 'confirm_service_update':
        // Show confirmation in chat for direct update
        setPendingServiceUpdate({
          serviceId: action.serviceId,
          serviceName: action.serviceName,
          updates: action.updates,
          updateDescription: action.updateDescription,
        });
        if (chatPanelRef.current) {
          const confirmHtml = language === 'he'
            ? `לעדכן את <b>${action.serviceName}</b>? ${action.updateDescription}`
            : `Update <b>${action.serviceName}</b>? ${action.updateDescription}`;
          chatPanelRef.current.addMessage('ai', confirmHtml);
          chatPanelRef.current.setSuggestions([
            language === 'he' ? '✓ כן, עדכן' : '✓ Yes, update',
            language === 'he' ? 'לא, בטל' : 'No, cancel',
          ]);
        }
        break;

      case 'show_delete_confirmation':
        // Show delete confirmation dialog (popup)
        setDeleteConfirmation({
          entityType: action.entityType,
          entityId: action.entityId,
          entityName: action.entityName,
        });
        break;
    }
  }, [router, language]);

  // Publish the pending draft service
  const publishDraftService = useCallback(async () => {
    if (!pendingDraftService) return;

    try {
      // Find the draft service and publish it
      const response = await fetch('/api/scheduling/services');
      const data = await response.json();
      if (data.success && data.services) {
        // Find the draft service by name
        const draftService = data.services.find(
          (s: { service_name: string; status: string }) =>
            s.service_name === pendingDraftService.name && s.status === 'draft'
        );

        if (draftService) {
          // Publish it
          const publishResponse = await fetch(`/api/scheduling/services/${draftService.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'active', is_active: true })
          });

          if (publishResponse.ok) {
            // Add success message
            if (chatPanelRef.current) {
              const message = language === 'he'
                ? `מעולה! <b>${pendingDraftService.name}</b> פורסם והוא זמין עכשיו להזמנות.`
                : `Done! <b>${pendingDraftService.name}</b> is now live and available for bookings.`;
              chatPanelRef.current.addMessage('success', message);
            }

            setPendingDraftService(null);
            fetchDashboardData(); // Refresh stats
          }
        }
      }
    } catch {
      // Error handled silently
    }
  }, [pendingDraftService, language]);

  // Handle editing a service from the inline list - open ConfigurationDialog with service selected
  const handleEditService = useCallback((serviceId: string) => {
    setConfigInitialTab('services');
    setConfigVisibleTabs(['services']); // Only show Services tab
    setConfigServiceToEdit(serviceId);
    setConfigServicePrefill(undefined);
    setIsConfigOpen(true);
  }, []);

  // Handle quick setup clicks from OperationalStatusCard (services, availability, payments, etc.)
  const handleQuickSetupClick = useCallback((stepId: string) => {
    // Map step IDs to config tabs
    const tabMapping: Record<string, 'services' | 'availability' | 'intake' | 'payments'> = {
      services: 'services',
      availability: 'availability',
      payments: 'payments',
      intake: 'intake',
    };

    const tab = tabMapping[stepId];
    if (tab) {
      setConfigInitialTab(tab);
      setConfigVisibleTabs([tab]); // Only show the relevant tab
      setConfigServiceToEdit(undefined);
      setConfigServicePrefill(undefined);
      setConfigAvailabilityDays(undefined);
      setIsConfigOpen(true);
    } else if (stepId === 'calendar') {
      // CalendarSyncSettings is rendered at the top of the availability tab.
      setConfigInitialTab('availability');
      setConfigVisibleTabs(['availability']);
      setConfigServiceToEdit(undefined);
      setConfigServicePrefill(undefined);
      setConfigAvailabilityDays(undefined);
      setIsConfigOpen(true);
    } else if (stepId === 'website') {
      // Navigate to website builder
      router.push('/business-os/website');
    } else if (stepId === 'design') {
      // The theme lives in the website builder — one editor, not a second copy
      // here, since the same colours and fonts drive invoices and emails too.
      router.push('/business-os/website?view=design');
    }
  }, [router]);

  // Handle confirming a direct service update
  const confirmServiceUpdate = useCallback(async () => {
    if (!pendingServiceUpdate) return;

    try {
      const response = await fetch(`/api/scheduling/services/${pendingServiceUpdate.serviceId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pendingServiceUpdate.updates),
      });

      if (response.ok) {
        // Show success message
        if (chatPanelRef.current) {
          const message = language === 'he'
            ? `עודכן <b>${pendingServiceUpdate.serviceName}</b>: ${pendingServiceUpdate.updateDescription}`
            : `Updated <b>${pendingServiceUpdate.serviceName}</b>: ${pendingServiceUpdate.updateDescription}`;
          chatPanelRef.current.addMessage('success', message);
          chatPanelRef.current.setSuggestions([
            language === 'he' ? 'שנה שירות אחר' : 'Change another service',
            language === 'he' ? 'הצג שירותים' : 'View services',
          ]);
        }
        fetchDashboardData(); // Refresh stats
      } else {
        throw new Error('Failed to update service');
      }
    } catch {
      if (chatPanelRef.current) {
        const errorMsg = language === 'he'
          ? 'לא הצלחתי לעדכן את השירות. נסה שוב.'
          : "Couldn't update the service. Please try again.";
        chatPanelRef.current.addMessage('ai', errorMsg);
      }
    } finally {
      setPendingServiceUpdate(null);
    }
  }, [pendingServiceUpdate, language]);

  // Cancel pending service update
  const cancelServiceUpdate = useCallback(() => {
    setPendingServiceUpdate(null);
    if (chatPanelRef.current) {
      const message = language === 'he' ? 'בסדר, לא עודכן.' : 'Okay, no changes made.';
      chatPanelRef.current.addMessage('ai', message);
    }
  }, [language]);

  // Handle confirming entity deletion
  const confirmDelete = useCallback(async () => {
    if (!deleteConfirmation) return;

    setIsDeleting(true);
    try {
      let endpoint = '';
      switch (deleteConfirmation.entityType) {
        case 'service':
          endpoint = `/api/scheduling/services/${deleteConfirmation.entityId}`;
          break;
        case 'contact':
          endpoint = `/api/crm/contacts/${deleteConfirmation.entityId}`;
          break;
        case 'booking':
          endpoint = `/api/scheduling/bookings/${deleteConfirmation.entityId}`;
          break;
        case 'task':
          endpoint = `/api/crm/tasks/${deleteConfirmation.entityId}`;
          break;
        case 'invoice':
          endpoint = `/api/payments/invoices/${deleteConfirmation.entityId}`;
          break;
      }

      const response = await fetch(endpoint, { method: 'DELETE' });

      if (response.ok) {
        // Show success message
        if (chatPanelRef.current) {
          const message = language === 'he'
            ? `<b>${deleteConfirmation.entityName}</b> נמחק בהצלחה.`
            : `<b>${deleteConfirmation.entityName}</b> has been deleted.`;
          chatPanelRef.current.addMessage('success', message);
        }
        fetchDashboardData(); // Refresh stats
      } else {
        throw new Error('Failed to delete');
      }
    } catch {
      if (chatPanelRef.current) {
        const errorMsg = language === 'he'
          ? 'לא הצלחתי למחוק. נסה שוב.'
          : "Couldn't delete. Please try again.";
        chatPanelRef.current.addMessage('ai', errorMsg);
      }
    } finally {
      setIsDeleting(false);
      setDeleteConfirmation(null);
    }
  }, [deleteConfirmation, language]);

  // Cancel entity deletion
  const cancelDelete = useCallback(() => {
    setDeleteConfirmation(null);
    if (chatPanelRef.current) {
      const message = language === 'he' ? 'בוטל.' : 'Cancelled.';
      chatPanelRef.current.addMessage('ai', message);
    }
  }, [language]);

  // Handle viewing a booking from inline list
  const handleViewBooking = useCallback((bookingId: string) => {
    setSchedulingInitialDate(undefined);
    setSchedulingInitialBookingId(bookingId);
    setIsSchedulingDialogOpen(true);
  }, []);

  // Expose functions to window for inline buttons
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).publishDraftService = publishDraftService;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).editService = handleEditService;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).confirmServiceUpdate = confirmServiceUpdate;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).cancelServiceUpdate = cancelServiceUpdate;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).viewBooking = handleViewBooking;
    return () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).publishDraftService;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).editService;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).confirmServiceUpdate;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).cancelServiceUpdate;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (window as any).viewBooking;
    };
  }, [publishDraftService, handleEditService, confirmServiceUpdate, cancelServiceUpdate, handleViewBooking]);

  // Handle service created from chat (before publish)
  const handleServiceCreated = useCallback((service: { name: string; duration: number; price: number; currency: string }) => {
    setPendingDraftService(service);

    // Format currency symbol
    const currencySymbol = service.currency === 'ILS' ? '₪' : service.currency === 'EUR' ? '€' : service.currency === 'GBP' ? '£' : '$';
    const priceText = service.price > 0 ? `${currencySymbol}${service.price}` : (language === 'he' ? 'חינם' : 'Free');

    // Add success message to chat based on language
    if (chatPanelRef.current) {
      const message = language === 'he'
        ? `נוסף <b>${service.name}</b> (${service.duration} דק׳ · ${priceText}). השירות נשמר כטיוטה — לחץ על הכפתור למטה לפרסום.`
        : `Added <b>${service.name}</b> (${service.duration} min · ${priceText}). Saved as draft — tap the button below to publish.`;

      chatPanelRef.current.addMessage('ai', message);

      // Add publish suggestion (marked as primary) and add another option
      const publishSuggestion = language === 'he' ? '✓ פרסם שירות' : '✓ Publish service';
      const addAnother = language === 'he' ? 'הוסף שירות נוסף' : 'Add another service';
      chatPanelRef.current.setSuggestions([publishSuggestion, addAnother]);
    }
  }, [language]);

  // Handle config dialog close and refresh
  const handleConfigClose = useCallback(() => {
    setIsConfigOpen(false);
    setConfigServiceToEdit(undefined);
    setConfigVisibleTabs(undefined); // Reset to show all tabs
    setConfigServicePrefill(undefined); // Reset prefill
    setConfigAvailabilityDays(undefined); // Reset availability days
    // Refresh dashboard stats
    fetchDashboardData();
    /* And the catalogue, which the services card draws from. Editing a service
       here is the most likely reason that card is now out of date. */
    void fetchCatalogue();
    /*
     * And the navigation, which reads a different endpoint.
     *
     * This is the dashboard's OWN dialog instance — the chat-driven one — so it
     * does not go through the layout provider that already does this. Editing a
     * service here changes what the account has just as much.
     */
    refreshCapabilities();
  }, [fetchDashboardData, refreshCapabilities, fetchCatalogue]);

  // Handle config dialog close with unpublished changes - notify chat
  const handleCloseWithUnpublished = useCallback((serviceName: string) => {
    // Send message to chat about unpublished service
    const message = language === 'he'
      ? `"${serviceName}" נשמר כטיוטה. תוכל לפרסם אותו מאוחר יותר מההגדרות.`
      : language === 'es'
      ? `"${serviceName}" guardado como borrador. Puedes publicarlo más tarde desde la configuración.`
      : `"${serviceName}" saved as draft. You can publish it later from settings.`;

    chatPanelRef.current?.addMessage('ai', message);
  }, [language]);

  // Handle service published from within the dialog - clear pending draft and notify chat
  const handleServicePublishedFromDialog = useCallback((serviceName: string) => {
    // Clear pending draft if it matches the published service
    if (pendingDraftService && pendingDraftService.name === serviceName) {
      setPendingDraftService(null);

      // Add success message to chat
      const message = language === 'he'
        ? `מעולה! <b>${serviceName}</b> פורסם והוא זמין עכשיו להזמנות.`
        : language === 'es'
        ? `¡Listo! <b>${serviceName}</b> está publicado y disponible para reservas.`
        : `Done! <b>${serviceName}</b> is now live and available for bookings.`;

      chatPanelRef.current?.addMessage('success', message);

      // Clear the publish suggestion
      chatPanelRef.current?.setSuggestions([]);
    }

    // Refresh dashboard stats
    fetchDashboardData();
  }, [pendingDraftService, language]);

  // Handle contact modal close and refresh
  const handleContactUpdated = useCallback(() => {
    setIsContactModalOpen(false);
    setEditingContact(undefined);
    setContactPrefill(undefined);
    // Refresh dashboard stats
    fetchDashboardData();
  }, [fetchDashboardData]);


  if (loading) {
    return (
      <div className="flex min-h-full items-center justify-center bg-[var(--v2-bg)]">
        <div className="text-center space-y-4">
          <div
            className="w-16 h-16 rounded-full animate-spin mx-auto border-4 border-[var(--v2-border)] border-t-orange-500"
          />
          <p className="text-[var(--v2-text-secondary)] font-medium">
            {t('loading.dashboard') || 'Loading your dashboard...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-full bg-[var(--v2-bg)]"
    >
      {/* Header */}

      {/* Main Content */}
      <div className={`${PAGE_CONTAINER} py-4 sm:py-5 lg:py-6`}>

        {/* Live Dashboard - Mockup-based Insight Section */}
        <div className="relative">
          <LiveDashboard
            catalogue={catalogue}
            onOpenService={handleOpenService}
            /* Any active link counts, a contact form included: the first
               station asks whether somebody can land anywhere of theirs, not
               whether this business can transact. */
            findableByLink={reach?.livePages === true || (reach?.smartLinkCount ?? 0) > 0}
            clockConfirmed={clockConfirmed}
            /* Confirmed: let it through and re-read, so the timezone row below
               goes green in the same pass rather than after a reload. */
            onClockConfirmed={() => {
              setClockConfirmed(true);
              void fetchDashboardData();
            }}
            servicesDone={servicesDone}
            onServicesDone={handleServicesDone}
            websiteSkipped={websiteSkipped}
            onSkipWebsite={handleSkipWebsite}
            onUnskipWebsite={handleUnskipWebsite}
            mailboxSkipped={mailboxSkipped}
            onSkipMailbox={handleSkipMailbox}
            /* A published link makes the account reachable, which is what the
               Online presence tab and its page both gate on. Re-read rather
               than reloaded, so the tab appears where the owner is standing. */
            onReachChanged={() => {
              void fetchDashboardData();
              void fetchSetupPhase();
              notifySetupChanged();
            }}
            assistantOpen={assistantOpen}
            onToggleAssistant={() => setAssistantOpen((open) => !open)}
            /*
              Hidden, not unmounted. Unmounting would throw away the
              conversation every time the panel is closed, and null the ref the
              rest of this page writes into.
            */
            assistantSlot={
              <div className="mb-4" style={{ display: assistantOpen ? undefined : 'none' }}>
                <ChatCommandPanel
                  ref={chatPanelRef}
                  onAction={handleChatAction}
                  onPublishDraft={pendingDraftService ? publishDraftService : undefined}
                  onConfirmUpdate={pendingServiceUpdate ? confirmServiceUpdate : undefined}
                  onCancelUpdate={pendingServiceUpdate ? cancelServiceUpdate : undefined}
                  expanded={isMyDayCollapsed}
                />
              </div>
            }
            userName={myDay.userName}
            gaps={gaps}
            automations={automations}
            handlers={jobHandlers}
            onGapsChanged={fetchDashboardData}
            greeting={myDay.greeting}
            briefing={myDay.briefing}
            setupItems={setupItems}
            readinessAttention={readinessAttention}
            onRepairConnection={repair}
            setupShape={setupShape}
            channelPerformance={channelPerformance}
            onChannelsChanged={fetchDashboardData}
            isReachable={reach?.isReachable}
            ownedSurfaces={reach && {
              website: reach.websiteCount,
              landing: reach.landingCount,
              smartLinks: reach.smartLinkCount,
              websiteDrafts: reach.websiteDrafts,
              landingDrafts: reach.landingDrafts,
            }}
            funnelStats={funnelStats}
            weeklyStats={weeklyStats}
            pipelineStages={pipelineStages}
            milestoneData={milestoneData}
            onConfigureClick={handleQuickSetupClick}
            inboxChannel={inboxChannel}
            onAction={(action) => {
              // Handle actions from LiveDashboard
              if (action === 'publish_website') {
                /*
                 * Take them to the website, never publish it for them.
                 *
                 * This used to call `handlePublishWebsite()` the moment a draft
                 * existed, so one click from the dashboard put a generated page
                 * in front of the public with nobody having read it. That page
                 * is the business's face — its wording, its prices, its photo —
                 * and publishing is not one action anyway: there is copy to
                 * check, a look to choose and a link to settle before it is
                 * anyone's to see.
                 *
                 * So the dashboard's job ends at taking them to the place where
                 * all of that happens. The page publishes itself, once its owner
                 * has looked at it.
                 */
                router.push('/business-os/website');
              } else if (action === 'add_services') {
                handleQuickSetupClick('services');
              } else if (action === 'set_hours') {
                handleQuickSetupClick('availability');
              } else if (action === 'set_timezone') {
                // The Business tab, where the timezone picker lives — not
                // availability, which has the hours it qualifies and no zone.
                //
                // Refetched on close like the other two dialog-backed steps:
                // without it they saved correctly and stayed drawn as
                // outstanding until the page was reloaded.
                openConfiguration('business', { onClose: fetchDashboardData });
              } else if (action === 'connect_payments') {
                handleQuickSetupClick('payments');
              } else if (action === 'create_booking_link' || action === 'create_capture_link') {
                // A business without a website reaches clients through a link,
                // and the links page is where one is made and copied.
                //
                // Two actions, one destination, and they are deliberately not
                // one id: `create_booking_link` answers "nobody can reach you",
                // `create_capture_link` answers "nobody can ASK you anything" —
                // the contact form link on that same page. A single id would
                // have read as the booking step repeating itself.
                router.push('/business-os/website?view=links');
              } else if (action === 'connect_inbox_channel') {
                /*
                 * The channels card FIRST, then the wizard on top of it.
                 *
                 * The wizard itself is unchanged and still opens here rather
                 * than navigating anywhere: setup reads this owner's own mail to
                 * learn their form's shape, so it has to happen where they are,
                 * and it is the same dialog the onboarding build page opens —
                 * one setup, mounted twice.
                 *
                 * What is new is where they are standing when it opens. A lead
                 * channel is a CHANNEL: it belongs with the others, and the card
                 * already carries a row for it once it exists. Opening the
                 * wizard from a readiness line left the owner with no idea where
                 * the thing they had just configured now lived, so the next
                 * visit started with "where do I change this?".
                 *
                 * Scrolled with the same helper as `connect_channels` below, for
                 * the same reason: the page body scrolls, not the window, and the
                 * chrome would otherwise cover what it lands on.
                 */
                const channelsCard = document.getElementById(CHANNELS_CARD_ID);
                if (channelsCard) {
                  scrollIntoBusinessOsView(channelsCard);
                }
                setInboxSetupOpen(true);
              } else if (action === 'enable_lead_replies') {
                void enableLeadReplies();
              } else if (action.startsWith('pause_inbox_channel:') || action.startsWith('resume_inbox_channel:')) {
                /* The provider travels in the action, because a business can
                   run two channels and pausing one must not touch the other. */
                const [verb, provider] = action.split(':');
                void setInboxChannelRunning(provider, verb === 'resume_inbox_channel');
              } else if (action === 'open_website') {
                router.push('/business-os/website');
              } else if (action === 'sync_calendar') {
                handleQuickSetupClick('calendar');
              } else if (action === 'setup_intake') {
                handleQuickSetupClick('intake');
              } else if (action === 'connect_channels') {
                /*
                 * Scroll to the channels card rather than opening a dialog.
                 *
                 * The card is already on this page — connecting an account, and
                 * what those accounts produced, both live in it. A modal would
                 * have put a second copy of the same UI on top of the first,
                 * which is a worse answer to "where do I do this?" than simply
                 * showing the reader where it is.
                 *
                 * The card is on the page for every business now — it also
                 * carries the smart link, which is how a business with no
                 * website is reached — so this never scrolls to nothing.
                 */
                const target = document.getElementById(CHANNELS_CARD_ID);
                if (target) {
                  /* The page body scrolls, not the window, and the chrome no
                     longer covers what it lands on — see
                     `scrollIntoBusinessOsView`. */
                  scrollIntoBusinessOsView(target);
                }
              } else if (action === 'complete_profile') {
                // Both of these used to be sections on the account settings
                // page. They are dialog tabs now, so the chip opens the dialog
                // in place rather than navigating the reader off the dashboard
                // they were measuring their readiness on.
                //
                // Refetched on close, like every other readiness step. Without
                // it these two saved correctly and stayed drawn as outstanding
                // until the page was reloaded.
                //
                /*
                 * ONE TAB, because one question was asked.
                 *
                 * This is the dashboard's first setup step, and opening the
                 * full six-tab dialog on the Business tab asks somebody who
                 * pressed "add your details" to work out which of six places
                 * they have landed in and whether the other five are also
                 * theirs to do now. The rest of the setup is reached from the
                 * thing that needs it: a service names its own requirements,
                 * and the Business Setup tab in the navigation still opens the
                 * whole bar.
                 */
                openConfiguration('business', {
                  onClose: fetchDashboardData,
                  /*
                   * ONLY WHILE THE SETUP IS UNFINISHED.
                   *
                   * A business that has been trading for a year still has this
                   * chip, and narrowing the dialog for them would take four
                   * tabs away from somebody who came here to change one field
                   * and then wanted another. The restriction exists for the
                   * first day, not forever.
                   *
                   * `bos_setup_complete` is written by `BusinessOSTabs`, which
                   * asks `setup-status` on every navigation and is the one
                   * place that question is asked. Read rather than re-asked so
                   * the bar and this cannot disagree, and ABSENT means unknown,
                   * which opens everything.
                   */
                  visibleTabs:
                    (typeof window !== 'undefined'
                      && window.sessionStorage.getItem('bos_setup_complete') === '0')
                      ? ['business']
                      : undefined,
                });
              } else if (action === 'setup_invoicing') {
                openConfiguration('invoice', { onClose: fetchDashboardData });
              } else if (action === 'customize_design') {
                router.push('/business-os/website?view=design');
              } else if (action === 'view_funnel') {
                // Navigate to CRM page to view the funnel/pipeline
                router.push('/business-os/crm');
              } else if (action.startsWith('view_stage:')) {
                /* The journey card's "the people at this stage": the contacts
                   list, filtered to that one stage (`?stage=`). */
                const stageKey = action.slice('view_stage:'.length);
                router.push(`/business-os/crm?stage=${encodeURIComponent(stageKey)}`);
              } else if (action.startsWith('open_contact:')) {
                /* A name on the journey card: that contact's record. */
                const contactId = action.slice('open_contact:'.length);
                router.push(`/business-os/crm?contact=${encodeURIComponent(contactId)}`);
              } else if (action === 'refresh_dashboard') {
                /* The journey card sent something: re-read, so the people it
                   just wrote to stop being raised (they now carry `sent`). */
                void fetchDashboardData();
              }
            }}
          />
        </div>

      </div>

      {/* Configuration Dialog (for services, availability, payments) */}
      <LazyConfigurationDialog
        isOpen={isConfigOpen}
        onClose={handleConfigClose}
        initialTab={configInitialTab}
        serviceToEdit={configServiceToEdit}
        visibleTabs={configVisibleTabs}
        servicePrefill={configServicePrefill}
        availabilityDaysToAdd={configAvailabilityDays}
        onServiceCreated={configServicePrefill ? handleServiceCreated : undefined}
        onCloseWithUnpublished={handleCloseWithUnpublished}
        onServicePublished={handleServicePublishedFromDialog}
      />

      {/* Contact Modal (for chat-triggered contact creation/editing) */}
      <CRMContactModal
        isOpen={isContactModalOpen}
        onClose={() => {
          setIsContactModalOpen(false);
          setEditingContact(undefined);
          setContactPrefill(undefined);
        }}
        onContactUpdated={handleContactUpdated}
        contact={editingContact}
        stages={pipelineStages}
        prefill={contactPrefill}
      />

      {/*
        Leads from an existing website — the shared four-screen setup.

        The same component the onboarding build page mounts. It reads this
        owner's recent mail to learn their form's shape, so it opens here
        rather than sending them anywhere.
      */}
      <InboxChannelSetupDialog
        open={inboxSetupOpen}
        onOpenChange={setInboxSetupOpen}
        status={inboxChannel}
        onEnabled={status => {
          setInboxChannel(status);
          /* The channel is a lead source, so the funnel and the channels card
             both have a new row to draw. */
          void fetchDashboardData();
        }}
        onFixReplies={enableLeadReplies}
        /* Connecting a mailbox happens inside the dialog, so this page's copy
           of the status would otherwise be stale the moment it closed. */
        onStatusChanged={setInboxChannel}
      />

      {/* Scheduling Dialog (popup calendar from chat) */}
      <LazySchedulingDialog
        isOpen={isSchedulingDialogOpen}
        onClose={() => {
          setIsSchedulingDialogOpen(false);
          setSchedulingInitialDate(undefined);
          setSchedulingInitialBookingId(undefined);
        }}
        initialDate={schedulingInitialDate}
        initialBookingId={schedulingInitialBookingId}
        onBookingCreated={() => {
          // Refresh dashboard data when booking created
          fetchDashboardData();
        }}
        onBookingUpdated={() => {
          // Refresh dashboard data when booking updated
          fetchDashboardData();
        }}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteConfirmation} onOpenChange={(open) => !open && cancelDelete()}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {language === 'he' ? 'מחיקת ' : 'Delete '}
              {deleteConfirmation?.entityType === 'service' && (language === 'he' ? 'שירות' : 'Service')}
              {deleteConfirmation?.entityType === 'contact' && (language === 'he' ? 'איש קשר' : 'Contact')}
              {deleteConfirmation?.entityType === 'booking' && (language === 'he' ? 'פגישה' : 'Booking')}
              {deleteConfirmation?.entityType === 'task' && (language === 'he' ? 'משימה' : 'Task')}
              {deleteConfirmation?.entityType === 'invoice' && (language === 'he' ? 'חשבונית' : 'Invoice')}
            </DialogTitle>
            <DialogDescription>
              {language === 'he' ? (
                <>האם אתה בטוח שברצונך למחוק את <b className="text-[var(--v2-text-primary)]">{deleteConfirmation?.entityName}</b>? פעולה זו לא ניתנת לביטול.</>
              ) : (
                <>Are you sure you want to delete <b className="text-[var(--v2-text-primary)]">{deleteConfirmation?.entityName}</b>? This action cannot be undone.</>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={cancelDelete}
              disabled={isDeleting}
            >
              {language === 'he' ? 'ביטול' : 'Cancel'}
            </Button>
            <Button
              variant="default"
              onClick={confirmDelete}
              disabled={isDeleting}
              className="bg-red-500 hover:bg-red-600 text-white border-0"
            >
              {isDeleting ? (
                language === 'he' ? 'מוחק...' : 'Deleting...'
              ) : (
                language === 'he' ? 'מחק' : 'Delete'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Space Grotesk font */}
      <style jsx global>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap');

        /* Animation keyframes */
        @keyframes fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        @keyframes slide-in-from-bottom-2 {
          from { transform: translateY(8px); }
          to { transform: translateY(0); }
        }

        .animate-in {
          animation: fade-in 0.3s ease-out, slide-in-from-bottom-2 0.3s ease-out;
        }

        /* Responsive adjustments - mobile-first */

        /* The .dashboard-main-grid and .capability-cards-grid rules that were
           here have gone with the four capability cards: the first sized the
           two-column row that held them beside the chat panel, the other two
           reflowed the 2x2 card grid. Neither element exists any more.
           (No backticks in this block — it is inside a template literal.) */

        /* Small mobile - reduce padding */
        @media (max-width: 480px) {
          .container {
            padding-left: 12px !important;
            padding-right: 12px !important;
          }
        }
      `}</style>
    </div>
  );
}

export default function BusinessOSPage() {
  return <BusinessOSContent />;
}

'use client';

/**
 * YOUR STAFF: the chasers and the agents, shown as a team of employees.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY EMPLOYEES
 *
 * The list of things the platform does for an owner will keep growing until it
 * covers most of their day. A flat list of automations stops being readable
 * long before that. Five staff members with duties does not: every chaser and
 * every agent is a DUTY of one employee, so a new automation adds a line to an
 * existing employee rather than a new row to a table.
 *
 * Collapsed, each employee says in one first-person line what they last did or
 * what they need. Past tense on purpose: in Hebrew the first person past
 * ("שלחתי") does not change with gender, the present does.
 *
 * Opened ("See the team"), each employee lists their duties, each tagged Rule
 * (a chaser) or AI (an agent), and what else they can take on. A duty opens
 * its own settings. Below the five, the agents the owner built themselves.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE THE DATA COMES FROM, AND WHAT EACH CONTROL CALLS
 *
 * - Chasers: the `automations` the dashboard holds from `/api/business-os/gaps`.
 *   Switched-on chasers are duties. A chaser the owner DECLINED is offered back
 *   under "Can also do": the advisor never offers a declined one again, so this
 *   is the only place to change one's mind. An undecided chaser stays with the
 *   advisor and is not offered here, so one offer never appears twice.
 *   Switching one on or off goes through the dashboard's own
 *   `handleOperationalDecide` (PUT /automations/operational).
 * - Agents, what can be added, and the week's total:
 *   `/api/business-os/automation-agents`. Every control on an agent goes
 *   through it: POST to add, PATCH pause / resume / run /
 *   schedule / configure, DELETE to remove.
 * - "Your advisor recommended this": the agents the open advisor cards offer,
 *   with that card's own title as the reason, worked out by the dashboard with
 *   the advisor's `automationForInsight`.
 *
 * Every change announces `business-os:automation-installed`, which this card,
 * the advisor and the journey all listen for, so none of them shows a stale team.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ExternalLink,
  FileText,
  Headset,
  HeartHandshake,
  Loader2,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { useAuth } from '@/components/UserProvider';
import { getPluginAPIClient } from '@/lib/client/plugin-api-client';
import { localeFor } from '@/components/business-os/settings/planUpgradeCopy';
import { Switch } from '@/components/ui/switch';
import { automationById } from '@/lib/business-os/automations/catalog';
import { automationById as chaserById } from '@/lib/business-os/gaps/automations';
import type { AgentOutcome, AutomationCadence, FailureCategory } from '@/lib/business-os/automations/types';
import type { IntervalRange, ScheduleInterval } from '@/lib/business-os/schedule/interval';
import type { OperationalItem, OperationalNotifications, OperationalSettings } from './InsightAdvisorCard';
import { AgentInputsDialog, type AgentInput } from './AgentInputsDialog';
import {
  AgentDutyDialog,
  ChaserDutyDialog,
  KindTag,
  type DutyEmployee,
  type DutyHistoryItem,
  type DutyTone,
} from './YourStaffDialogs';
import { OPEN_DUTY_EVENT } from './staffEvents';

/** One line of the team's work log, as `teamLog` sends it. */
interface LogEntry {
  at: string;
  kind: 'rule' | 'ai';
  source: string;
  agentId?: string;
  event: string;
  name?: string;
  found?: number | null;
  acted?: number | null;
}

type RoleId = 'receptionist' | 'sales' | 'scheduler' | 'bookkeeper' | 'client_care';
type RoleState = 'needs' | 'stopped' | 'working' | 'paused' | 'open';
type DutyState = DutyTone;

/** The fields of an installed agent this card reads. See `InstalledAutomation`. */
interface StaffAgent {
  agentId: string;
  automationId: string;
  family: 'adopted' | 'mailbox' | 'own';
  name: string;
  description: string;
  plugins: string[];
  status: string;
  nextRun: string | null;
  lastRun?: string | null;
  cadence?: AutomationCadence | null;
  blocked: boolean;
  /** Live, but its chaser is off, so it sends nothing (C4-1, Learning Loop Phase A 5a). The chaser's id. */
  idleBecauseChaserOff?: string | null;
  /** Sends refused this week because someone else handles the job (Phase A 5b, 5.11). */
  skippedThisWeek?: number;
  requires?: string | null;
  missingPlugins: string[];
  stopped: {
    title?: string;
    message?: string;
    whatToDo?: string;
    plugin?: string;
    category?: FailureCategory;
  } | null;
  lastOutcome: AgentOutcome | null;
  schedule: ScheduleInterval | null;
  stopAfter: ScheduleInterval | null;
  cadenceRange: IntervalRange;
  stopRange: IntervalRange;
  inputs?: AgentInput[];
  inputValues?: Record<string, unknown>;
}

/** The fields of an addable agent this card reads. See `AvailableAutomation`. */
interface StaffAvailable {
  automationId: string;
  name: string;
  description: string;
  plugins: string[];
  missingPlugins: string[];
  connectEither?: { plugin: string; automationId: string; connected: boolean }[];
  inputs?: AgentInput[];
}

/** Which employee holds each agent. An agent missing here belongs to nobody. */
const AGENT_ROLE: Record<string, RoleId> = {
  follow_up_new_enquiries: 'receptionist',
  draft_client_replies: 'receptionist',
  draft_client_replies_outlook: 'receptionist',
  import_leads_from_sheet: 'receptionist',
  follow_up_stalled_deals: 'sales',
  recover_abandoned_checkouts: 'scheduler',
  chase_overdue_invoices: 'bookkeeper',
  assess_refund_requests: 'bookkeeper',
  rebook_quiet_clients: 'client_care',
  win_back_quiet_clients: 'client_care',
};

/** Which employee holds each chaser (`OPERATIONAL_AUTOMATIONS` ids). */
const CHASER_ROLE: Record<string, RoleId> = {
  reply_to_enquiries: 'receptionist',
  chase_quotes: 'sales',
  remind_about_meeting: 'scheduler',
  chase_intake: 'scheduler',
  auto_complete_meetings: 'scheduler',
  chase_invoices: 'bookkeeper',
  /* The two senders that had no switch until OQ-15 (Learning Loop Phase A).
     Both are about a booking, so the scheduler holds them. */
  abandoned_recovery: 'scheduler',
  intake_reminder: 'scheduler',
};

/**
 * The hint for a chaser, plus its real schedule where the gaps route sent one.
 *
 * Only the invoice chaser has one today: its late-reminder days are the
 * owner's own (`payment_overdue_reminder_days`), so the hint names them rather
 * than describing them (OQ-13 b). The hint itself never lists days, because it
 * cannot know them; this line can, because the route read them.
 */
function chaserHint(
  c: OperationalItem,
  t: (key: string) => string,
  locale: string
): string {
  const hint = t(c.hintKey);
  const days = c.schedule?.overdueDays;
  if (!days || days.length === 0) return hint;

  let list: string;
  try {
    list = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(days.map(String));
  } catch {
    list = days.join(', ');
  }
  const line = t('automation.chase_invoices_schedule').replace('{milestones}', list);
  return line && line !== 'automation.chase_invoices_schedule' ? `${hint} ${line}` : hint;
}

/** The agents whose "did" line has its own wording. Others use `generic`. */
const DID_KEYS = new Set([
  'chase_overdue_invoices',
  'follow_up_stalled_deals',
  'assess_refund_requests',
  'draft_client_replies',
  'import_leads_from_sheet',
  'follow_up_new_enquiries',
  'recover_abandoned_checkouts',
  'rebook_quiet_clients',
  'win_back_quiet_clients',
]);

/* Solid, deep fills with a bright icon: each employee is recognisable at a
   glance, in either theme. The approved design's colours. */
const ROLES: { id: RoleId; icon: LucideIcon; tint: string; ink: string }[] = [
  { id: 'receptionist', icon: Headset, tint: '#134E4A', ink: '#5EEAD4' },
  { id: 'sales', icon: FileText, tint: '#312E81', ink: '#A5B4FC' },
  { id: 'scheduler', icon: CalendarDays, tint: '#0C4A6E', ink: '#7DD3FC' },
  { id: 'bookkeeper', icon: CreditCard, tint: '#831843', ink: '#F9A8D4' },
  { id: 'client_care', icon: HeartHandshake, tint: '#334155', ink: '#CBD5E1' },
];

const STATE_COLOUR: Record<RoleState, string> = {
  needs: 'var(--v2-warning)',
  stopped: 'var(--v2-error)',
  working: 'var(--v2-success)',
  paused: 'var(--v2-text-muted)',
  open: 'transparent',
};

/** A failure the owner can act on. `busy` and `unknown` fix themselves. */
const ACTIONABLE: ReadonlySet<FailureCategory> = new Set(['reconnect', 'data']);

const roleOfAgent = (a: { family?: string; automationId: string }): RoleId | undefined =>
  a.family === 'mailbox' ? 'receptionist' : AGENT_ROLE[a.automationId];

/*
 * `idleBecauseChaserOff` too (C4-1, Learning Loop Phase A 5a): an agent that is
 * live while the chaser it works beside is off sends nothing, and the owner is
 * the one who can switch the chaser on. Shown as needing them, never as working,
 * so this card agrees with the advisor card and the resolver.
 */
const agentNeedsOwner = (a: StaffAgent) =>
  a.blocked ||
  Boolean(a.idleBecauseChaserOff) ||
  Boolean(a.stopped?.category && ACTIONABLE.has(a.stopped.category));

/*
 * Stopped for a reason that is ours. Not the owner's to fix, but not working
 * either: the advisor's "an agent has stopped" card reads the same failures,
 * and the team must name the same agent rather than show it green.
 */
const agentStoppedOnUs = (a: StaffAgent) => Boolean(a.stopped) && !agentNeedsOwner(a);

const agentState = (a: StaffAgent): DutyState =>
  a.status === 'inactive' ? 'paused' : agentNeedsOwner(a) ? 'needs' : agentStoppedOnUs(a) ? 'stopped' : 'working';

const announce = () => window.dispatchEvent(new Event('business-os:automation-installed'));

interface Props {
  /** Every chaser in whatever state, as the dashboard holds them. */
  automations?: OperationalItem[];
  /** Agent id to the title of the open advisor card offering it. */
  recommended?: Record<string, string>;
  /** The dashboard's chaser switch: PUT /automations/operational, then refresh. */
  onChaserChange?: (id: string, enabled: boolean, settings?: Omit<OperationalSettings, 'noticeHours'>) => Promise<void>;
  /** The page's action bus: the mailbox wizard opens on `connect_inbox_channel`. */
  onAction?: (action: string) => void;
  /**
   * The owner's own notice for a chaser (today: "email me about each new
   * enquiry"), saved without touching whether the chaser itself is on.
   */
  onChaserNotify?: (id: string, next: OperationalNotifications) => Promise<void>;
}

type DialogTarget = { kind: 'agent'; agentId: string } | { kind: 'chaser'; id: string } | null;

export function YourStaffCard({
  automations: automationsFromPage,
  recommended,
  onChaserChange: changeOnPage,
  onAction,
  onChaserNotify: notifyOnPage,
}: Props) {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT THE OWNER JUST CHANGED, UNTIL THE PAGE HAS READ IT BACK.
   *
   * A chaser's switch and its alert are saved, and then the page reloads the
   * chasers in the background with the rest of the dashboard. That reload is
   * slow, and a drawer reopened before it lands opened on the list the page
   * still held: the toggle the owner had just moved showed its old position.
   *
   * So each change is held here and laid over the page's list. An entry goes
   * once the page's list agrees with it, or once its save has finished and a
   * newer list has arrived (a refused save then shows the truth instead of a
   * position the server never kept). A save that throws is undone at once.
   * ───────────────────────────────────────────────────────────────────────────
   */
  type Pending = {
    enabled?: boolean;
    settings?: Omit<OperationalSettings, 'noticeHours'>;
    alertOwner?: boolean;
    done?: boolean;
  };
  const [pending, setPending] = useState<Record<string, Pending>>({});

  const automations = useMemo(
    () =>
      automationsFromPage?.map(c => {
        const p = pending[c.id];
        if (!p) return c;
        return {
          ...c,
          ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
          ...(p.settings && c.settings ? { settings: { ...c.settings, ...p.settings } } : {}),
          ...(p.alertOwner !== undefined && c.notifications
            ? { notifications: { ...c.notifications, alertOwner: p.alertOwner } }
            : {}),
        };
      }),
    [automationsFromPage, pending]
  );

  useEffect(() => {
    setPending(prev => {
      const next: Record<string, Pending> = {};
      for (const [id, p] of Object.entries(prev)) {
        const c = automationsFromPage?.find(x => x.id === id);
        const agrees =
          !!c &&
          (p.enabled === undefined || !!c.enabled === p.enabled) &&
          (p.alertOwner === undefined || !!c.notifications?.alertOwner === p.alertOwner) &&
          (!p.settings ||
            !c.settings ||
            (Object.keys(p.settings) as (keyof typeof p.settings)[]).every(k => c.settings![k] === p.settings![k]));
        if (!agrees && !p.done) next[id] = p;
      }
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [automationsFromPage]);

  const hold = useCallback((id: string, change: Pending) => {
    setPending(prev => ({ ...prev, [id]: { ...prev[id], ...change, done: false } }));
  }, []);
  const settle = useCallback((id: string, ok: boolean) => {
    setPending(prev => {
      if (!prev[id]) return prev;
      if (!ok) {
        const { [id]: _dropped, ...rest } = prev;
        return rest;
      }
      return { ...prev, [id]: { ...prev[id], done: true } };
    });
  }, []);

  const onChaserChange = useCallback(
    async (id: string, enabled: boolean, settings?: Omit<OperationalSettings, 'noticeHours'>) => {
      hold(id, { enabled, ...(settings ? { settings } : {}) });
      try {
        await changeOnPage?.(id, enabled, settings);
        settle(id, true);
      } catch (err) {
        settle(id, false);
        throw err;
      }
    },
    [changeOnPage, hold, settle]
  );

  const onChaserNotify = useCallback(
    async (id: string, next: OperationalNotifications) => {
      hold(id, { alertOwner: next.alertOwner });
      try {
        await notifyOnPage?.(id, next);
        settle(id, true);
      } catch (err) {
        settle(id, false);
        throw err;
      }
    },
    [notifyOnPage, hold, settle]
  );

  const { t, isRTL, language } = useLanguage();
  const { user, refreshPlugins } = useAuth();
  const [agents, setAgents] = useState<StaffAgent[] | null>(null);
  const [available, setAvailable] = useState<StaffAvailable[]>([]);
  /* Null when the server could not count it: the line is then left out. */
  const [weekTasks, setWeekTasks] = useState<number | null>(null);
  /* One entry per currency, never summed: see `paidAfterReminderThisWeek`. */
  const [paidAfter, setPaidAfter] = useState<{ currency: string; amount: number; invoices: number }[]>([]);
  const [open, setOpen] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [asking, setAsking] = useState<StaffAvailable | null>(null);
  const [target, setTarget] = useState<DialogTarget>(null);
  /* What the team did this week, newest first; and the employee page open. */
  const [log, setLog] = useState<LogEntry[]>([]);
  const [employee, setEmployee] = useState<RoleId | null>(null);
  const [wholeWeek, setWholeWeek] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/business-os/automation-agents');
      if (!response.ok) return;
      const body = await response.json();
      if (body.success) {
        setAgents((body.data ?? []) as StaffAgent[]);
        setAvailable((Array.isArray(body.available) ? body.available : []) as StaffAvailable[]);
        setWeekTasks(typeof body.week?.tasks === 'number' ? body.week.tasks : null);
        setPaidAfter(Array.isArray(body.week?.paidAfterReminder) ? body.week.paidAfterReminder : []);
        setLog(Array.isArray(body.log) ? (body.log as LogEntry[]) : []);
      }
    } catch {
      /* Silent: a failed read and an empty team look
         the same to the owner, and neither is worth an error on a dashboard. */
    }
  }, []);

  useEffect(() => {
    load();
    window.addEventListener('business-os:automation-installed', load);
    return () => window.removeEventListener('business-os:automation-installed', load);
  }, [load]);

  /* An insight card asking to show a chaser: see `openChaserOnTeam`. */
  const cardRef = useRef<HTMLDivElement | null>(null);
  const automationsRef = useRef(automations);
  automationsRef.current = automations;
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ chaserId?: string; agentId?: string }>).detail;
      /* An agent: open its drawer, on its employee's page where it has one
         (an agent the owner wrote has no role, so only the drawer opens). */
      if (detail?.agentId) {
        const agent = (agentsRef.current ?? []).find(a => a.agentId === detail.agentId);
        if (!agent) return;
        const role = agent.family === 'own' ? undefined : roleOfAgent(agent);
        setOpen(true);
        if (role) setEmployee(role);
        setTarget({ kind: 'agent', agentId: agent.agentId });
        cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const chaserId = detail?.chaserId;
      const role = chaserId ? CHASER_ROLE[chaserId] : undefined;
      if (!chaserId || !role) return;
      setOpen(true);
      setEmployee(role);
      const chaser = (automationsRef.current ?? []).find(c => c.id === chaserId);
      if (chaser?.enabled) setTarget({ kind: 'chaser', id: chaserId });
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    window.addEventListener(OPEN_DUTY_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_DUTY_EVENT, onOpen);
  }, []);

  /** Add an agent from what can be added. */
  const install = useCallback(async (automationId: string, inputValues?: Record<string, string>) => {
    setInstalling(automationId);
    try {
      const response = await fetch('/api/business-os/automation-agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ automationId, ...(inputValues ? { inputValues } : {}) }),
      });
      if (response.ok) setAsking(null);
      if (response.ok || response.status === 409) announce();
    } finally {
      setInstalling(null);
    }
  }, []);

  /** Ask first when there is anything to ask: answers, a connection, or a choice. */
  const add = useCallback(
    (item: StaffAvailable) => {
      const asks =
        (item.inputs?.length ?? 0) > 0 || item.missingPlugins.length > 0 || (item.connectEither?.length ?? 0) > 1;
      if (asks) setAsking(item);
      else void install(item.automationId);
    },
    [install]
  );

  /** `{n}` filled, with a separate key for one so "1 invoices" never shows. */
  const count = useCallback(
    (base: string, n: number) => t(`${base}_${n === 1 ? 'one' : 'other'}`).replace('{n}', String(n)),
    [t]
  );

  const when = useCallback(
    (iso: string | null) => {
      if (!iso) return null;
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return null;
      return date.toLocaleString(localeFor(language), { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    },
    [language]
  );

  /** What one agent last did, in the first person. */
  const didLine = useCallback(
    (a: StaffAgent): string | null => {
      const outcome = a.lastOutcome;
      if (!outcome || outcome.state !== 'ok') return null;
      if ((outcome.actedOn ?? 0) > 0) {
        const id = a.automationId.replace(/_outlook$/, '');
        return count(`staff.did.${DID_KEYS.has(id) ? id : 'generic'}`, outcome.actedOn!);
      }
      return t('staff.say.did_nothing');
    },
    [count, t]
  );

  const staff = useMemo(() => {
    return ROLES.map(role => {
      const roleAgents = (agents ?? []).filter(a => a.family !== 'own' && roleOfAgent(a) === role.id);
      const chasers = (automations ?? []).filter(c => c.enabled && CHASER_ROLE[c.id] === role.id);
      /*
       * Every chaser that is not on: the ones the owner turned down AND the
       * ones never asked about. The second used to be offered by the advisor
       * as its own carousel page; that page is gone, so this is now the one
       * place a chaser is switched on from (alongside the insight card that
       * opens it here, see the `business-os:open-duty` listener).
       */
      const offeredChasers = (automations ?? []).filter(c => !c.enabled && CHASER_ROLE[c.id] === role.id);
      const canAdd = available.filter(a => roleOfAgent(a) === role.id);

      const live = roleAgents.filter(a => a.status !== 'inactive');
      const needing = live.find(agentNeedsOwner);
      const stoppedAgent = live.find(agentStoppedOnUs);

      let state: RoleState;
      if (needing) state = 'needs';
      else if (stoppedAgent) state = 'stopped';
      else if (live.length > 0 || chasers.length > 0) state = 'working';
      else if (roleAgents.length > 0) state = 'paused';
      else state = 'open';

      let line: string;
      if (state === 'open') {
        line = t('staff.say.open');
      } else if (state === 'paused') {
        line = t('staff.say.paused');
      } else if (needing) {
        line = needing.idleBecauseChaserOff
          ? /* The advisor card's own sentence, so the two cards say one thing. */
            t('insight.status.blocked')
              .replace('{who}', needing.name)
              .replace('{chaser}', t(chaserById(needing.idleBecauseChaserOff)?.labelKey ?? needing.idleBecauseChaserOff))
          : needing.blocked
            ? t('staff.say.blocked')
            : t('staff.say.reconnect');
      } else if (stoppedAgent) {
        line = t('staff.say.stopped_ours').replace('{name}', stoppedAgent.name);
      } else {
        /* The most recent settled round that did something, then what is
           lined up, then when the next round is. */
        const latest = live
          .filter(a => a.lastOutcome?.state === 'ok' && a.lastOutcome.at)
          .sort((x, y) => (y.lastOutcome!.at! > x.lastOutcome!.at! ? 1 : -1))[0];
        const failed = live.find(a => a.stopped);
        const waiting = chasers.find(c => c.waiting > 0);

        if (latest && (latest.lastOutcome!.actedOn ?? 0) > 0) {
          line = didLine(latest)!;
        } else if (waiting) {
          line = count(`staff.waiting.${waiting.id}`, waiting.waiting);
        } else if (failed) {
          line = t('staff.say.failed');
        } else if (latest) {
          line = t('staff.say.did_nothing');
        } else {
          const next = live
            .map(a => a.nextRun)
            .filter((v): v is string => Boolean(v))
            .sort()[0];
          line = next && when(next) ? t('staff.say.next').replace('{when}', when(next)!) : t('staff.say.caught_up');
        }

        /*
         * WHAT THE TEAM LEFT TO SOMEONE ELSE (Learning Loop Phase A 5b, 5.11,
         * A2-R3). A send the gate refused is a run that behaved, not a failure;
         * saying how many keeps a quiet agent from reading as a broken one.
         */
        const skipped = live.reduce((sum, a) => sum + (a.skippedThisWeek ?? 0), 0);
        if (skipped > 0) line = `${line} · ${count('staff.skipped', skipped)}`;
      }

      /* Duties: chasers first (they act the moment something happens), then
         agents. Each carries its own state for the dot. */
      const duties: { key: string; name: string; kind: 'rule' | 'ai'; state: DutyState; target: DialogTarget }[] = [
        ...chasers.map(c => ({
          key: `c:${c.id}`,
          name: t(c.labelKey),
          kind: 'rule' as const,
          state: 'working' as const,
          target: { kind: 'chaser' as const, id: c.id },
        })),
        ...roleAgents.map(a => ({
          key: `a:${a.agentId}`,
          name: a.name,
          kind: 'ai' as const,
          state: agentState(a),
          target: { kind: 'agent' as const, agentId: a.agentId },
        })),
      ];

      /* The app to reconnect, where reconnecting is what the owner can do. */
      const fixPlugin = needing
        ? needing.stopped?.category === 'reconnect'
          ? needing.stopped.plugin
          : needing.blocked
            ? needing.missingPlugins[0]
            : undefined
        : undefined;

      return { ...role, state, line, duties, canAdd, offeredChasers, needing, stoppedAgent, fixPlugin };
    });
  }, [agents, automations, available, count, didLine, t, when]);

  const ownAgents = useMemo(() => (agents ?? []).filter(a => a.family === 'own'), [agents]);

  /* Nothing to compare until the agents read has answered. */
  if (agents === null) return null;

  /* ── The work log, read for people ────────────────────────────────────── */

  const locale = localeFor(language);

  /** The line, first person, past tense: "I reminded Dana about your quote." */
  const logText = (e: LogEntry) =>
    t(`staff.log.${e.event}`)
      .replace('{name}', e.name || t('staff.log.someone'))
      .replace('{found}', String(e.found ?? 0))
      .replace('{acted}', String(e.acted ?? 0));

  const roleOfEntry = (e: LogEntry): RoleId | undefined =>
    e.kind === 'rule'
      ? CHASER_ROLE[e.source]
      : roleOfAgent({ automationId: e.source, family: agents.find(a => a.agentId === e.agentId)?.family });

  const dutyNameOf = (e: LogEntry) =>
    e.kind === 'rule'
      ? t((automations ?? []).find(c => c.id === e.source)?.labelKey ?? '')
      : agents.find(a => a.agentId === e.agentId)?.name ?? '';

  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

  /** "Today", "Yesterday", or the day itself. */
  const dayOf = (iso: string) => {
    const day = new Date(iso);
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    if (day.toDateString() === today.toDateString()) return t('staff.log.today');
    if (day.toDateString() === yesterday.toDateString()) return t('staff.log.yesterday');
    return day.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'short' });
  };

  /** A duty's week, for its drawer: the sentence, and how it went. */
  const historyOf = (pick: (e: LogEntry) => boolean): DutyHistoryItem[] =>
    log.filter(pick).map(e => ({
      at: e.at,
      text: logText(e),
      tone: e.event === 'round_failed' ? 'warn' : e.event === 'round_nothing' ? 'quiet' : 'ok',
      round: e.event.startsWith('round_'),
      found: e.found ?? null,
      acted: e.acted ?? null,
    }));

  /** The employee a duty belongs to, drawn as the card draws them. */
  const employeeOf = (role?: RoleId): DutyEmployee => {
    const r = ROLES.find(x => x.id === role) ?? ROLES[0];
    return { name: t(`staff.role.${r.id}`), tint: r.tint, ink: r.ink, icon: r.icon };
  };

  /* The pairing the catalogue already records (`worksAlongside`): the Rule an
     agent picks up after, and the agent that picks up after a Rule. */
  const partnerOfAgent = (automationId: string) => {
    const chaserId = automationById(automationId)?.worksAlongside;
    const chaser = (automations ?? []).find(c => c.id === chaserId);
    return chaser ? { name: t(chaser.labelKey), on: !!chaser.enabled } : null;
  };
  const partnerOfChaser = (chaserId: string) => {
    const agent = agents.find(a => automationById(a.automationId)?.worksAlongside === chaserId);
    return agent ? { name: agent.name, on: agent.status !== 'inactive' } : null;
  };

  const atWork = staff.filter(s => s.state === 'working' || s.state === 'needs').length;
  const needsYou = staff.filter(s => s.state === 'needs').length;
  const takeOn = available.length + staff.reduce((n, s) => n + s.offeredChasers.length, 0);

  /** Reconnect from the employee's own column, as the duty settings do. */
  const reconnect = async (plugin: string) => {
    if (!user) return;
    setInstalling(`reconnect:${plugin}`);
    try {
      const result = await getPluginAPIClient().connectPlugin(user.id, plugin);
      if (result.success) {
        await refreshPlugins?.();
        announce();
      }
    } finally {
      setInstalling(null);
    }
  };

  const avatar = (s: (typeof staff)[number], size: 'sm' | 'lg') => {
    const Icon = s.icon;
    const isOpen = s.state === 'open';
    const px = size === 'lg' ? 42 : 40;
    const dot = size === 'lg' ? 13 : 12;
    return (
      <span
        className="relative flex items-center justify-center rounded-full shrink-0"
        style={{
          width: px,
          height: px,
          background: isOpen ? 'transparent' : s.tint,
          color: isOpen ? 'var(--v2-text-muted)' : s.ink,
          border: isOpen ? '1.5px dashed var(--v2-border)' : 'none',
        }}
      >
        <Icon size={size === 'lg' ? 20 : 19} aria-hidden="true" />
        {!isOpen && (
          <span
            role="img"
            aria-label={t(`staff.state.${s.state}`)}
            className="absolute rounded-full"
            style={{
              width: dot,
              height: dot,
              bottom: -2,
              insetInlineEnd: -2,
              background: STATE_COLOUR[s.state],
              border: `3px solid ${size === 'lg' ? 'var(--v2-surface)' : 'var(--v2-surface-hover)'}`,
            }}
          />
        )}
      </span>
    );
  };

  /* The kind of duty, coloured by its state where it has one. See KindTag. */
  const tag = (kind: 'rule' | 'ai', state?: DutyTone) => <KindTag kind={kind} state={state} t={t} />;

  const sectionLabel = (key: string) => (
    <div
      className="px-3 pt-2 pb-0.5 text-[10px] font-bold uppercase tracking-wide"
      style={{ color: 'var(--v2-text-muted)', borderTop: '1px solid var(--v2-border)' }}
    >
      {t(key)}
    </div>
  );

  const offerCard = (opts: {
    key: string;
    kind: 'rule' | 'ai';
    name: string;
    reason: string;
    recommendedBy?: string;
    note?: string;
    busy: boolean;
    label: string;
    onPress: () => void;
    /** A quieter second answer, for an offer the owner may turn down. */
    secondary?: { label: string; onPress: () => void };
  }) => (
    <div
      key={opts.key}
      className="flex flex-col gap-1.5 rounded-xl p-2.5"
      style={{
        background: opts.recommendedBy ? 'color-mix(in srgb, var(--v2-primary) 10%, transparent)' : 'transparent',
        border: `1.5px ${opts.recommendedBy ? 'solid' : 'dashed'} ${
          opts.recommendedBy ? 'var(--v2-primary)' : 'var(--v2-border)'
        }`,
      }}
    >
      <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--v2-text-primary)]">
        {tag(opts.kind)}
        {opts.name}
      </span>
      {opts.recommendedBy ? (
        <span className="flex flex-col gap-1">
          <span className="text-xs leading-snug" style={{ color: 'var(--v2-text-secondary)' }}>
            {opts.recommendedBy}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: 'var(--v2-primary)' }}>
            <Sparkles size={11} aria-hidden="true" />
            {t('staff.recommended')}
          </span>
        </span>
      ) : (
        <span className="text-xs leading-snug" style={{ color: 'var(--v2-text-secondary)' }}>
          {opts.reason}
        </span>
      )}
      {opts.note && (
        <span className="text-[11px]" style={{ color: 'var(--v2-text-muted)' }}>
          {opts.note}
        </span>
      )}
      <button
        type="button"
        onClick={opts.onPress}
        disabled={opts.busy}
        className={`min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-semibold disabled:opacity-60 inline-flex items-center justify-center${
          opts.recommendedBy ? ' ap-primary-lift' : ''
        }`}
        style={
          opts.recommendedBy
            ? { background: 'var(--v2-primary)', color: '#fff' }
            : { background: 'transparent', color: 'var(--v2-primary)', border: '1px solid var(--v2-primary)' }
        }
      >
        {opts.busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : opts.label}
      </button>
      {opts.secondary && (
        <button
          type="button"
          onClick={opts.secondary.onPress}
          disabled={opts.busy}
          className="min-h-[44px] sm:min-h-[32px] rounded-lg text-xs font-medium disabled:opacity-60"
          style={{ color: 'var(--v2-text-muted)' }}
        >
          {opts.secondary.label}
        </button>
      )}
    </div>
  );

  /**
   * A chaser that is not on, offered as the advisor page used to offer it:
   * Switch on, or for one never asked about, Not for me. The same call as the
   * advisor's Yes / No (the dashboard's chaser switch), so turning one down
   * records the refusal exactly as before.
   */
  const chaserOffer = (c: OperationalItem) =>
    offerCard({
      key: `chaser:${c.id}`,
      kind: 'rule',
      name: t(c.labelKey),
      reason: chaserHint(c, t, locale),
      note: c.declined ? t('staff.turned_off') : undefined,
      busy: installing === `chaser:${c.id}`,
      label: t('staff.switch_on'),
      onPress: async () => {
        setInstalling(`chaser:${c.id}`);
        try {
          await onChaserChange?.(c.id, true);
        } finally {
          setInstalling(null);
        }
      },
      secondary: c.declined
        ? undefined
        : {
            label: t('staff.not_for_me'),
            onPress: async () => {
              setInstalling(`chaser:${c.id}`);
              try {
                await onChaserChange?.(c.id, false);
              } finally {
                setInstalling(null);
              }
            },
          },
    });

  const targetAgent = target?.kind === 'agent' ? agents.find(a => a.agentId === target.agentId) ?? null : null;
  const targetChaser =
    target?.kind === 'chaser' ? (automations ?? []).find(c => c.id === target.id) ?? null : null;

  return (
    <div
      ref={cardRef}
      style={{
        direction: isRTL ? 'rtl' : 'ltr',
        /* Opened, the team sits on the page's deepest background so each
           employee card reads as a card, as in the approved design. */
        background: open ? 'var(--v2-bg)' : 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        borderRadius: open ? '24px' : '18px',
        /* Narrower sides on a phone: 22px each side of a 375px screen left the
           team columns too little room. */
        padding: open ? '22px clamp(14px, 4vw, 22px)' : '17px clamp(14px, 4vw, 18px)',
        boxShadow: '0 6px 20px -10px rgba(16,22,42,0.25)',
        marginTop: '12px',
        minWidth: 0,
        boxSizing: 'border-box',
      }}
    >
      {!open && (
      <div className="flex items-center gap-x-3 gap-y-2 flex-wrap mb-3">
        <h3 className="text-sm font-semibold text-[var(--v2-text-primary)]">{t('staff.title')}</h3>
        {/* Small, right beside the title, as when the team is open. */}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[28px] px-3 sm:px-2 rounded-lg text-[12px] sm:text-[11px] font-medium hover:opacity-90"
          style={{ background: 'var(--v2-surface-hover)', color: 'var(--v2-text-secondary)', border: '1px solid var(--v2-border)' }}
        >
          {t('staff.see_team')}
          <ChevronDown size={12} aria-hidden="true" />
        </button>
        <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--v2-success)' }}>
          <span
            aria-hidden="true"
            className="inline-block w-2 h-2 rounded-full"
            style={{ background: 'var(--v2-success)', boxShadow: '0 0 0 3px rgba(16,185,129,0.18)' }}
          />
          {t('staff.at_work').replace('{n}', String(atWork))}
        </span>
        {/* Left out at zero: "0 tasks" reads as a complaint, not a fact worth
            a line, and a quiet week is already visible in the lines below. */}
        {!open && weekTasks !== null && weekTasks > 0 && (
          <span className="text-xs" style={{ color: 'var(--v2-text-muted)' }}>
            {'· '}
            {count('staff.week_tasks', weekTasks)}
          </span>
        )}
        {!open && needsYou > 0 && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold rounded-full px-2.5 py-1"
            style={{ color: 'var(--v2-warning)', border: '1px solid var(--v2-warning)' }}
          >
            <span aria-hidden="true" className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: 'var(--v2-warning)' }} />
            {count('staff.needs_you', needsYou)}
          </button>
        )}
        {takeOn > 0 && !open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-xs font-medium rounded-full px-2.5 py-1 hover:bg-[var(--v2-surface-hover)]"
            style={{ color: 'var(--v2-primary)', border: '1px solid var(--v2-border)' }}
          >
            {count('staff.can_take_on', takeOn)}
          </button>
        )}
      </div>
      )}

      {!open && (
        <ul
          className="grid gap-2.5 list-none m-0 p-0"
          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}
        >
          {staff.map(s => {
            const isOpen = s.state === 'open';
            const isNeeds = s.state === 'needs';
            const isStopped = s.state === 'stopped';
            return (
              <li key={s.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(true);
                    setEmployee(s.id);
                  }}
                  className="w-full h-full flex items-start gap-2.5 rounded-2xl p-3 text-start hover:opacity-90"
                  style={{
                    background: isOpen ? 'transparent' : 'var(--v2-surface-hover)',
                    border: `1px ${isOpen ? 'dashed' : 'solid'} ${isNeeds ? 'var(--v2-warning)' : isStopped ? 'var(--v2-status-error-border)' : 'var(--v2-border)'}`,
                  }}
                >
                  {avatar(s, 'sm')}
                  <span className="flex flex-col gap-0.5 min-w-0">
                    <span
                      className="text-[13px] font-semibold"
                      style={{ color: isOpen ? 'var(--v2-text-muted)' : 'var(--v2-text-primary)' }}
                    >
                      {t(`staff.role.${s.id}`)}
                    </span>
                    <span
                      className="text-xs leading-snug"
                      style={{ color: isNeeds ? 'var(--v2-warning)' : isStopped ? 'var(--v2-error)' : 'var(--v2-text-secondary)' }}
                    >
                      {s.line}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open && employee && (() => {
        /* ── ONE EMPLOYEE: who they are, what needs you, what they did, their
              duties, and what else they can take on. ─────────────────────── */
        const s = staff.find(x => x.id === employee)!;
        const mine = log.filter(e => roleOfEntry(e) === s.id);
        const shown = wholeWeek ? mine : mine.slice(0, 8);
        const days: { label: string; entries: LogEntry[] }[] = [];
        for (const e of shown) {
          const label = dayOf(e.at);
          const last = days[days.length - 1];
          if (last && last.label === label) last.entries.push(e);
          else days.push({ label, entries: [e] });
        }
        const panel = { background: 'var(--v2-surface)', border: '1px solid var(--v2-border)', borderRadius: 20 };
        return (
          <div className="flex flex-col gap-4">
            <button
              type="button"
              onClick={() => {
                setEmployee(null);
                setWholeWeek(false);
              }}
              /* A real button, not a bare chevron: an arrow pointing the way
                 back (right in Hebrew), a clear verb, and a target a thumb can
                 hit. */
              className="self-start inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] ps-2 pe-3 rounded-xl text-[13px] font-medium hover:opacity-90"
              style={{ background: 'var(--v2-surface)', color: 'var(--v2-text-secondary)', border: '1px solid var(--v2-border)' }}
            >
              {isRTL ? <ArrowRight size={15} aria-hidden="true" /> : <ArrowLeft size={15} aria-hidden="true" />}
              {t('staff.emp.back')}
            </button>

            <div className="flex items-center gap-4 flex-wrap">
              <span
                className="relative flex items-center justify-center rounded-full shrink-0"
                style={{
                  width: 72,
                  height: 72,
                  background: s.state === 'open' ? 'transparent' : s.tint,
                  color: s.state === 'open' ? 'var(--v2-text-muted)' : s.ink,
                  border: s.state === 'open' ? '1.5px dashed var(--v2-border)' : 'none',
                }}
              >
                <s.icon size={32} aria-hidden="true" />
                {s.state !== 'open' && (
                  <span
                    role="img"
                    aria-label={t(`staff.state.${s.state}`)}
                    className="absolute rounded-full"
                    style={{ width: 18, height: 18, bottom: 0, insetInlineEnd: 0, background: STATE_COLOUR[s.state], border: '4px solid var(--v2-bg)' }}
                  />
                )}
              </span>
              <div className="flex flex-col gap-1 min-w-0" style={{ flex: '1 1 300px' }}>
                <h2 className="m-0 text-[24px] font-bold leading-tight text-[var(--v2-text-primary)]">{t(`staff.role.${s.id}`)}</h2>
                <span className="text-sm" style={{ color: 'var(--v2-text-secondary)' }}>
                  {t(`staff.role_about.${s.id}`)}
                </span>
                <span className="text-xs" style={{ color: 'var(--v2-text-muted)' }}>
                  {count('staff.emp.duties_n', s.duties.length)}
                  {' · '}
                  {count('staff.emp.done_n', mine.length)}
                </span>
              </div>
            </div>

            {s.needing && (
              <div
                className="flex items-center gap-3.5 flex-wrap rounded-2xl px-4 py-3"
                style={{ background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.55)' }}
              >
                <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: '1 1 260px' }}>
                  <span className="text-[15px] font-semibold text-[var(--v2-text-primary)]">
                    {s.needing.stopped?.title ||
                      /* Idle beside a switched-off chaser (C4-1): the role's own line already says so. */
                      (s.needing.idleBecauseChaserOff
                        ? s.line
                        : t(s.needing.blocked ? 'staff.say.blocked' : 'staff.say.reconnect'))}
                  </span>
                  {s.needing.stopped?.message && (
                    <span className="text-[13px]" style={{ color: 'var(--v2-warning)' }}>
                      {s.needing.stopped.message}
                    </span>
                  )}
                </div>
                {s.fixPlugin && (
                  <button
                    type="button"
                    disabled={installing !== null}
                    onClick={() => void reconnect(s.fixPlugin!)}
                    className="min-h-[44px] px-4 rounded-xl text-[13px] font-semibold disabled:opacity-60"
                    style={{ background: 'var(--v2-warning)', color: '#1F1300' }}
                  >
                    {installing === `reconnect:${s.fixPlugin}` ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      t('staff.dlg.reconnect')
                    )}
                  </button>
                )}
              </div>
            )}

            <div className="grid gap-4 items-start grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
              {/* What I did for you */}
              <section className="flex flex-col gap-3 p-4" style={panel}>
                <h3 className="m-0 text-[15px] font-bold text-[var(--v2-text-primary)]">{t('staff.log.title')}</h3>
                {days.length === 0 ? (
                  <p className="m-0 text-[13px]" style={{ color: 'var(--v2-text-muted)' }}>
                    {t('staff.log.empty')}
                  </p>
                ) : (
                  days.map(day => (
                    <div key={day.label} className="flex flex-col gap-2.5">
                      <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--v2-text-muted)' }}>
                        {day.label}
                      </span>
                      {day.entries.map((e, i) => (
                        <div key={`${e.at}-${i}`} className="grid gap-2.5 items-start" style={{ gridTemplateColumns: '48px 10px minmax(0,1fr)' }}>
                          <span className="text-xs pt-0.5" style={{ color: 'var(--v2-text-muted)' }}>
                            {timeOf(e.at)}
                          </span>
                          <span
                            aria-hidden="true"
                            className="w-2.5 h-2.5 rounded-full mt-1"
                            style={{ background: e.event === 'round_failed' ? 'var(--v2-warning)' : 'var(--v2-success)' }}
                          />
                          <span className="flex flex-col gap-1">
                            <span className="text-[13px] leading-snug text-[var(--v2-text-primary)]">{logText(e)}</span>
                            <span className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--v2-text-muted)' }}>
                              {tag(e.kind)}
                              {dutyNameOf(e)}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ))
                )}
                {!wholeWeek && mine.length > shown.length && (
                  <button
                    type="button"
                    onClick={() => setWholeWeek(true)}
                    className="self-start text-[13px] underline"
                    style={{ color: 'var(--v2-primary)' }}
                  >
                    {t('staff.log.whole_week')}
                  </button>
                )}
              </section>

              <div className="flex flex-col gap-4">
                {/*
                  THE OWNER'S OWN NOTICE, in every state of its chaser.

                  "Email me about each new enquiry" does not depend on the
                  chaser being on: an owner who said no to the auto-reply still
                  needs to hear that somebody is waiting. The advisor's chaser
                  page was the only place this switch lived, in every state;
                  that page is gone, so it lives here, on the employee who
                  answers enquiries, whatever the chaser's answer is.
                */}
                {(automations ?? [])
                  .filter(c => c.notifications && CHASER_ROLE[c.id] === s.id)
                  .map(c => (
                    <section key={`notify:${c.id}`} className="flex items-start justify-between gap-3 p-4" style={panel}>
                      <label htmlFor={`notify-${c.id}`} className="min-w-0 cursor-pointer flex flex-col gap-0.5">
                        <span className="text-[14px] font-semibold text-[var(--v2-text-primary)]">{t('leads.alert_toggle')}</span>
                        <span className="text-[12px] leading-snug" style={{ color: 'var(--v2-text-muted)' }}>
                          {t('leads.alert_hint')}
                        </span>
                      </label>
                      {/* `dir="ltr"`, as the advisor did: the shared Switch moves its
                          thumb with a fixed rightward shift that would leave the
                          track inside an RTL row. */}
                      <div dir="ltr" className="shrink-0">
                        <Switch
                          id={`notify-${c.id}`}
                          checked={!!c.notifications?.alertOwner}
                          onCheckedChange={next =>
                            /* The handler throws on a refused save; the switch
                               reads `c.notifications`, which only changes when the
                               dashboard re-reads, so a failure leaves it as it was. */
                            void onChaserNotify?.(c.id, { ...c.notifications!, alertOwner: next }).catch(() => undefined)
                          }
                        />
                      </div>
                    </section>
                  ))}

                {/* My duties */}
                <section className="flex flex-col gap-2.5 p-4" style={panel}>
                  <h3 className="m-0 text-[15px] font-bold text-[var(--v2-text-primary)]">{t('staff.emp.duties')}</h3>
                  {s.duties.length === 0 ? (
                    <p className="m-0 text-[13px]" style={{ color: 'var(--v2-text-muted)' }}>
                      {t('staff.nobody_yet')}
                    </p>
                  ) : (
                    s.duties.map(d => {
                      const sub =
                        d.target?.kind === 'chaser'
                          ? (() => {
                              const chaser = (automations ?? []).find(c => c.id === (d.target as { id: string }).id);
                              return chaser ? chaserHint(chaser, t, locale) : '';
                            })()
                          : agents.find(a => a.agentId === (d.target as { agentId: string }).agentId)?.description ?? '';
                      return (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() => setTarget(d.target)}
                          className="flex items-center gap-3 rounded-xl px-3.5 py-3 text-start hover:opacity-90"
                          style={{
                            background: 'var(--v2-bg)',
                            border: `1px solid ${d.state === 'needs' ? 'rgba(245,158,11,0.55)' : d.state === 'stopped' ? 'var(--v2-status-error-border)' : 'var(--v2-border)'}`,
                          }}
                        >
                          {tag(d.kind, d.state)}
                          <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                            <span className="text-[14px] font-semibold text-[var(--v2-text-primary)]">{d.name}</span>
                            <span className="text-xs line-clamp-2" style={{ color: 'var(--v2-text-muted)' }}>
                              {sub}
                            </span>
                          </span>
                          <span className="text-xs shrink-0" style={{ color: STATE_COLOUR[d.state] }}>
                            {t(`staff.state.${d.state}`)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </section>

                {/* I can also */}
                {s.canAdd.length + s.offeredChasers.length > 0 && (
                  <section className="flex flex-col gap-2.5 p-4" style={{ border: '1.5px dashed var(--v2-border)', borderRadius: 20 }}>
                    <h3 className="m-0 text-[15px] font-bold" style={{ color: 'var(--v2-text-secondary)' }}>
                      {t('staff.emp.can_also')}
                    </h3>
                    {s.canAdd.map(item =>
                      offerCard({
                        key: item.automationId,
                        kind: 'ai',
                        name: item.name,
                        reason: item.description,
                        recommendedBy: recommended?.[item.automationId],
                        busy: installing === item.automationId,
                        label: item.missingPlugins.length > 0 ? t('staff.connect') : t('staff.add'),
                        onPress: () => add(item),
                      })
                    )}
                    {s.offeredChasers.map(chaserOffer)}
                  </section>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {open && !employee && (
        <>
          {/* THE HEADER: a real title with the promise under it, and the week
              in three compact tiles beside it. The promise was checked against
              every agent plan: none refunds, charges, voids or cancels; the
              refund agent only records its assessment on the request.

              The tiles: what the team did, the money that came in after their
              reminders (one figure per currency), and what needs the owner.
              Each is left out when it has nothing true to say, except "needs
              you", whose all-clear is itself the reassurance. */}
          <div className="flex flex-wrap items-start gap-x-6 gap-y-4 mb-4">
            <div className="flex flex-col gap-2 min-w-0" style={{ flex: '999 1 360px' }}>
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="m-0 text-[22px] font-bold leading-tight text-[var(--v2-text-primary)]">{t('staff.title')}</h2>
                <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--v2-success)' }}>
                  <span
                    aria-hidden="true"
                    className="inline-block w-2 h-2 rounded-full"
                    style={{ background: 'var(--v2-success)', boxShadow: '0 0 0 3px rgba(16,185,129,0.18)' }}
                  />
                  {t('staff.at_work').replace('{n}', String(atWork))}
                </span>
                {/* Small, beside the title it closes. */}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-expanded={open}
                  className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[28px] px-3 sm:px-2 rounded-lg text-[12px] sm:text-[11px] font-medium hover:opacity-90"
                  style={{ background: 'var(--v2-surface)', color: 'var(--v2-text-secondary)', border: '1px solid var(--v2-border)' }}
                >
                  {t('staff.hide_team')}
                  <ChevronUp size={12} aria-hidden="true" />
                </button>
              </div>
              <p className="m-0 text-sm leading-relaxed max-w-[620px]" style={{ color: 'var(--v2-text-secondary)' }}>
                {t('staff.trust')}
              </p>
            </div>
          <div className="flex flex-wrap gap-2.5" style={{ flex: '1 1 460px' }}>
            {weekTasks !== null && (
              <div className="rounded-xl px-3.5 py-2.5 flex flex-col gap-0.5" style={{ flex: '1 1 140px', background: 'var(--v2-surface)', border: '1px solid var(--v2-border)' }}>
                <span className="text-xs" style={{ color: 'var(--v2-text-muted)' }}>{t('staff.tile.done')}</span>
                <span className="text-lg font-bold text-[var(--v2-text-primary)]">
                  {count('staff.tile.tasks', weekTasks)}
                </span>
              </div>
            )}
            {paidAfter.length > 0 && (
              <div className="rounded-xl px-3.5 py-2.5 flex flex-col gap-0.5" style={{ flex: '1 1 140px', background: 'var(--v2-surface)', border: '1px solid var(--v2-border)' }}>
                <span className="text-xs" style={{ color: 'var(--v2-text-muted)' }}>{t('staff.tile.paid_after')}</span>
                <span className="text-lg font-bold text-[var(--v2-text-primary)] tabular-nums">
                  {paidAfter
                    .map(p => {
                      try {
                        return new Intl.NumberFormat(localeFor(language), {
                          style: 'currency',
                          currency: p.currency,
                          maximumFractionDigits: 0,
                        }).format(p.amount);
                      } catch {
                        return `${p.amount} ${p.currency}`;
                      }
                    })
                    .join(' · ')}
                </span>
                <span className="text-xs" style={{ color: 'var(--v2-text-muted)' }}>
                  {count('staff.tile.invoices', paidAfter.reduce((n, p) => n + p.invoices, 0))}
                </span>
              </div>
            )}
            {(() => {
              const first = staff.find(s => s.state === 'needs');
              return (
                <div
                  className="rounded-xl px-3.5 py-2.5 flex flex-col gap-0.5"
                  style={
                    first
                      ? { flex: '1 1 160px', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.55)' }
                      : { flex: '1 1 160px', background: 'var(--v2-surface)', border: '1px solid var(--v2-border)' }
                  }
                >
                  <span className="text-xs" style={{ color: first ? 'var(--v2-warning)' : 'var(--v2-text-muted)' }}>
                    {t('staff.tile.needs')}
                  </span>
                  <span className="text-[15px] font-semibold leading-snug text-[var(--v2-text-primary)]">
                    {first
                      ? first.needing?.idleBecauseChaserOff
                        ? first.line
                        : t(first.needing?.blocked ? 'staff.tile.needs_blocked' : 'staff.tile.needs_reconnect').replace(
                            '{role}',
                            t(`staff.role.${first.id}`)
                          )
                      : t('staff.tile.needs_none')}
                  </span>
                  {needsYou > 1 && (
                    <span className="text-xs" style={{ color: 'var(--v2-text-muted)' }}>
                      {count('staff.tile.needs_more', needsYou - 1)}
                    </span>
                  )}
                </div>
              );
            })()}
          </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 mb-3 text-xs" style={{ color: 'var(--v2-text-secondary)' }}>
            <span className="inline-flex items-center gap-1.5">{tag('rule')}{t('staff.legend.rule')}</span>
            <span className="inline-flex items-center gap-1.5">{tag('ai')}{t('staff.legend.ai')}</span>
            {takeOn > 0 && (
              <span className="ms-auto font-semibold" style={{ color: 'var(--v2-primary)' }}>
                {'+ '}
                {count('staff.more_duties', takeOn)}
              </span>
            )}
          </div>

          {/* Five across on a desktop, as the team reads left to right through
              a client's journey; fewer on a narrower screen. */}
          {/* Stretched, not top-aligned: every employee card in a row is as
              tall as the tallest, so the row reads as one even team. */}
          <ul className="grid gap-2.5 list-none m-0 p-0 items-stretch grid-cols-1 sm:grid-cols-2 lg:grid-cols-5">
            {staff.map(s => {
              const isOpen = s.state === 'open';
              const isNeeds = s.state === 'needs';
              const isStopped = s.state === 'stopped';
              const offers = s.canAdd.length + s.offeredChasers.length;
              return (
                <li
                  key={s.id}
                  className="flex flex-col min-w-0 overflow-hidden"
                  style={{
                    borderRadius: 20,
                    background: isOpen ? 'transparent' : 'var(--v2-surface)',
                    border: `1px ${isOpen ? 'dashed' : 'solid'} ${isNeeds ? 'rgba(245,158,11,0.6)' : isStopped ? 'var(--v2-status-error-border)' : 'var(--v2-border)'}`,
                  }}
                >
                  <div className="flex flex-col gap-2 p-3">
                    <button
                      type="button"
                      onClick={() => setEmployee(s.id)}
                      className="flex items-center gap-2.5 text-start rounded-xl -m-1 p-1 hover:bg-[var(--v2-surface-hover)]"
                      aria-label={t('staff.emp.open').replace('{role}', t(`staff.role.${s.id}`))}
                    >
                      {avatar(s, 'lg')}
                      <span className="flex flex-col min-w-0">
                        <span
                          className="text-[15px] font-bold leading-tight"
                          style={{ color: isOpen ? 'var(--v2-text-muted)' : 'var(--v2-text-primary)' }}
                        >
                          {t(`staff.role.${s.id}`)}
                        </span>
                        <span className="text-xs mt-0.5" style={{ color: 'var(--v2-text-muted)' }}>
                          {isOpen ? t('staff.say.open') : t(`staff.role_area.${s.id}`)}
                        </span>
                      </span>
                    </button>
                    {isOpen ? (
                      <>
                        <p className="m-0 text-xs leading-relaxed" style={{ color: 'var(--v2-text-secondary)' }}>
                          {t(`staff.role_about.${s.id}`)}
                        </p>
                        <p className="m-0 text-xs leading-relaxed flex gap-1.5" style={{ color: 'var(--v2-text-secondary)' }}>
                          <Sparkles size={12} aria-hidden="true" className="shrink-0 mt-0.5" style={{ color: 'var(--v2-primary)' }} />
                          {t('staff.open_note')}
                        </p>
                      </>
                    ) : (
                      /* A speech bubble: the corner nearest the avatar is sharp. */
                      <p
                        className="m-0 text-xs leading-relaxed px-2.5 py-2"
                        style={{
                          background: 'var(--v2-bg)',
                          color: isNeeds ? 'var(--v2-warning)' : isStopped ? 'var(--v2-error)' : 'var(--v2-text-secondary)',
                          borderRadius: 14,
                          borderStartStartRadius: 4,
                        }}
                      >
                        {s.line}
                      </p>
                    )}
                    {s.fixPlugin && (
                      <button
                        type="button"
                        disabled={installing !== null}
                        onClick={() => void reconnect(s.fixPlugin!)}
                        className="min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-semibold disabled:opacity-60 inline-flex items-center justify-center"
                        style={{ background: 'var(--v2-warning)', color: '#1F1300' }}
                      >
                        {installing === `reconnect:${s.fixPlugin}` ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          t('staff.dlg.reconnect')
                        )}
                      </button>
                    )}
                  </div>

                  {s.duties.length > 0 && (
                    <>
                      {sectionLabel('staff.duties')}
                      <ul className="list-none m-0 p-0 pb-2">
                        {s.duties.map(d => (
                          <li key={d.key}>
                            <button
                              type="button"
                              onClick={() => setTarget(d.target)}
                              className="w-full flex items-center gap-2 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] text-start hover:bg-[var(--v2-surface-hover)]"
                            >
                              {tag(d.kind, d.state)}
                              <span
                                className="flex-1 min-w-0 text-[13px] leading-snug"
                                style={{ color: d.state === 'paused' ? 'var(--v2-text-muted)' : 'var(--v2-text-primary)' }}
                              >
                                {d.name}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}

                  {offers > 0 && (
                    <>
                      {sectionLabel('staff.can_also')}
                      <div className="flex flex-col gap-1.5 px-2.5 pb-2.5 pt-1">
                        {s.canAdd.map(item =>
                          offerCard({
                            key: item.automationId,
                            kind: 'ai',
                            name: item.name,
                            reason: item.description,
                            recommendedBy: recommended?.[item.automationId],
                            busy: installing === item.automationId,
                            label: item.missingPlugins.length > 0 ? t('staff.connect') : t('staff.add'),
                            onPress: () => add(item),
                          })
                        )}
                        {s.offeredChasers.map(chaserOffer)}
                      </div>
                    </>
                  )}

                  {s.duties.length === 0 && offers === 0 && !isOpen && (
                    <p className="m-0 px-3.5 pb-3.5 text-xs" style={{ color: 'var(--v2-text-muted)' }}>
                      {t('staff.nobody_yet')}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>

          {/* The agents the owner wrote themselves. Not the team's roles, so a
              row of their own, each opening the agent's own page. Shown only
              when there are some: building a new one is not offered here for
              now. */}
          {ownAgents.length > 0 && (
          <section
            className="mt-3 rounded-2xl p-3.5 flex flex-col gap-2.5"
            style={{ border: '1px solid var(--v2-border)', background: 'var(--v2-surface-hover)' }}
          >
            <h4 className="m-0 text-sm font-bold text-[var(--v2-text-primary)]">{t('staff.own.title')}</h4>
              <ul
                className="grid gap-2 list-none m-0 p-0"
                style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}
              >
                {ownAgents.map(a => (
                  <li key={a.agentId}>
                    <a
                      href={`/v2/agents/${a.agentId}`}
                      className="flex items-center gap-2 rounded-xl px-3 py-2.5 min-h-[44px] no-underline hover:opacity-90"
                      style={{ background: 'var(--v2-surface)', border: '1px solid var(--v2-border)' }}
                    >
                      {tag('ai')}
                      <span className="flex-1 min-w-0 flex flex-col">
                        <span className="text-[13px] font-medium text-[var(--v2-text-primary)] truncate">{a.name}</span>
                        <span className="text-[11px]" style={{ color: 'var(--v2-text-muted)' }}>
                          {a.status === 'inactive'
                            ? t('staff.state.paused')
                            : when(a.nextRun)
                              ? t('staff.own.next').replace('{when}', when(a.nextRun)!)
                              : t('staff.state.working')}
                        </span>
                      </span>
                      <ExternalLink size={14} aria-hidden="true" style={{ color: 'var(--v2-text-muted)' }} />
                    </a>
                  </li>
                ))}
              </ul>
          </section>
          )}
        </>
      )}

      <AgentInputsDialog
        open={!!asking}
        agentName={asking?.name ?? ''}
        inputs={asking?.inputs ?? []}
        plugins={asking?.plugins ?? []}
        connectEither={asking?.connectEither}
        busy={
          !!installing &&
          (installing === asking?.automationId ||
            (asking?.connectEither ?? []).some(c => c.automationId === installing))
        }
        onCancel={() => setAsking(null)}
        onConfirm={(values, chose) => asking && install(chose ?? asking.automationId, values)}
        t={t}
      />

      {targetAgent && (
        <AgentDutyDialog
          agent={targetAgent}
          employee={employeeOf(roleOfAgent(targetAgent))}
          partner={partnerOfAgent(targetAgent.automationId)}
          history={historyOf(e => e.agentId === targetAgent.agentId)}
          day={dayOf}
          time={timeOf}
          count={count}
          when={when}
          t={t}
          userId={user?.id ?? null}
          refreshPlugins={refreshPlugins}
          onAction={onAction}
          onClose={() => setTarget(null)}
        />
      )}

      {targetChaser && (
        <ChaserDutyDialog
          chaser={targetChaser}
          employee={employeeOf(CHASER_ROLE[targetChaser.id])}
          partner={partnerOfChaser(targetChaser.id)}
          history={historyOf(e => e.kind === 'rule' && e.source === targetChaser.id)}
          day={dayOf}
          time={timeOf}
          count={count}
          /* Only when something is lined up: an empty week already says so in
             one quiet line, as the AI duty's history does. */
          waitingLine={
            targetChaser.waiting > 0 ? count(`staff.waiting.${targetChaser.id}`, targetChaser.waiting) : undefined
          }
          t={t}
          onChaserChange={onChaserChange}
          onChaserNotify={onChaserNotify}
          onClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}


'use client';

/**
 * THE DUTY DRAWER: one chaser or agent, opened from YourStaffCard.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A DRAWER, AND WHY NOTHING SCROLLS
 *
 * The owner came here to change one thing or to see what happened. The dialog
 * this replaces asked for tabs, a dropdown, then Save. The drawer shows
 * everything on one screen: a header (the duty's name, then the employee, the
 * kind and the status), the settings, one row for history, and a footer that
 * holds only buttons.
 *
 * - Every setting SAVES THE MOMENT IT CHANGES and says so, with Undo for a few
 *   seconds. There is no Save button. Removing still asks first.
 * - History is one row. Pressing it WIDENS the drawer and opens the week beside
 *   the settings, so the results are read next to what produced them. On a
 *   phone, where there is no room to widen, history takes the drawer's place
 *   with a way back.
 *
 * It IS the platform's drawer: `components/ui/sheet`, opened exactly as the
 * contact drawer and the order drawer open it, so it comes from the same edge
 * with the same slide. Only its width is its own (see `DutyDrawer`). The title
 * and close button are Radix's own, which the sheet is built on.
 *
 * Every call goes to `/api/business-os/automation-agents` (PATCH pause /
 * resume / run / schedule / configure, DELETE to remove), or the dashboard's
 * own chaser switch for a Rule duty. Nothing here is a new endpoint.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { BellRing, Bot, ChevronLeft, ChevronRight, Clock, Loader2, Pause, Play, Power, Trash2, X, type LucideIcon } from 'lucide-react';
import { getPluginAPIClient } from '@/lib/client/plugin-api-client';
import { PluginIcon } from '@/components/PluginIcon';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { Switch } from '@/components/ui/switch';
import {
  intervalMinutes,
  withinRange,
  type IntervalRange,
  type ScheduleInterval,
} from '@/lib/business-os/schedule/interval';
import type { AgentOutcome, AutomationCadence, FailureCategory } from '@/lib/business-os/automations/types';
import type { OperationalItem, OperationalNotifications, OperationalSettings } from './InsightAdvisorCard';
import { AgentInputsDialog, type AgentInput } from './AgentInputsDialog';

type T = (key: string) => string;

export interface DutyAgent {
  agentId: string;
  automationId: string;
  family: 'adopted' | 'mailbox' | 'own';
  name: string;
  description: string;
  plugins: string[];
  status: string;
  nextRun: string | null;
  /** When it last ran, for the "should have checked by now" line. */
  lastRun?: string | null;
  cadence?: AutomationCadence | null;
  blocked: boolean;
  /** The business requirement it is waiting on, when blocked by one. */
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

/** One line of a duty's history, already in the owner's language. */
export interface DutyHistoryItem {
  at: string;
  text: string;
  tone: 'ok' | 'quiet' | 'warn';
  /** A scheduled round (an AI duty), as opposed to a single send. */
  round: boolean;
  /** What a round found and how many of those it acted on, when it counted. */
  found?: number | null;
  acted?: number | null;
}

/** The employee the duty belongs to, as the card draws them. */
export interface DutyEmployee {
  name: string;
  tint: string;
  ink: string;
  icon: LucideIcon;
}

/** The pieces of the card the drawer reuses, so both read the same. */
interface Shared {
  employee: DutyEmployee;
  history: DutyHistoryItem[];
  /** "Today", "Yesterday", or the day; and the time of day. */
  day: (iso: string) => string;
  time: (iso: string) => string;
  t: T;
  onClose: () => void;
}

const announce = () => window.dispatchEvent(new Event('business-os:automation-installed'));

/** How long the "Saved · Undo" note stays before it goes quietly. */
const UNDO_MS = 6000;

/** This platform's own plugin: nothing to sign into, so never a Reconnect. */
const PLATFORM_PLUGINS = new Set(['business-os']);

/**
 * The apps the owner could reconnect, and only when reconnecting is the fix.
 *
 * Two states call for it: the provider refused us (`stopped` with category
 * `reconnect`), or the agent is switched on with a connection missing. When
 * the failure named its plugin, that one; otherwise every app the agent could
 * sign into, because two true buttons beat one guess. A failure that is ours
 * (busy, unknown) offers no button: re-authorising would change nothing.
 */
export function reconnectablePlugins(agent: Pick<DutyAgent, 'stopped' | 'blocked' | 'missingPlugins' | 'plugins'>): string[] {
  const refused = agent.stopped?.category === 'reconnect';
  const unconnected = agent.blocked && (agent.missingPlugins ?? []).length > 0;
  if (!refused && !unconnected) return [];
  if (refused && agent.stopped?.plugin) return [agent.stopped.plugin];
  const candidates = unconnected ? agent.missingPlugins : (agent.plugins ?? []);
  return candidates.filter(p => !PLATFORM_PLUGINS.has(p));
}

/** The provider's own name for a button that opens its sign-in. */
export function friendlyPlugin(pluginKey: string): string {
  const named: Record<string, string> = {
    'google-mail': 'Gmail',
    'google-calendar': 'Google Calendar',
    'google-sheets': 'Google Sheets',
    'google-drive': 'Google Drive',
    'google-docs': 'Google Docs',
    outlook: 'Outlook',
  };
  /* The key rather than an invented name: a wrong product name on a sign-in
     button is worse than an unpolished one. */
  return named[pluginKey] ?? pluginKey;
}

/**
 * Days since a daily, weekly or monthly agent last ran, once it is twice its
 * own cadence late. Nothing else notices this state: not paused, not blocked,
 * no failure, and quietly doing nothing.
 */
export function overdueDays(agent: Pick<DutyAgent, 'lastRun' | 'status' | 'cadence'>): number | null {
  if (!agent.lastRun || agent.status !== 'active') return null;
  const everyDays =
    agent.cadence === 'daily' ? 1 : agent.cadence === 'weekly' ? 7 : agent.cadence === 'monthly' ? 30 : null;
  if (everyDays === null) return null;
  const days = Math.floor((Date.now() - new Date(agent.lastRun).getTime()) / 86_400_000);
  return days >= everyDays * 2 ? days : null;
}

/* ── Interval choices ────────────────────────────────────────────────────── */

const CADENCE_CHOICES: ScheduleInterval[] = [
  { every: 5, unit: 'minutes' },
  { every: 15, unit: 'minutes' },
  { every: 30, unit: 'minutes' },
  { every: 1, unit: 'hours' },
  { every: 3, unit: 'hours' },
  { every: 6, unit: 'hours' },
  { every: 12, unit: 'hours' },
  { every: 1, unit: 'days' },
  { every: 2, unit: 'days' },
  { every: 3, unit: 'days' },
  { every: 7, unit: 'days' },
  { every: 14, unit: 'days' },
  { every: 30, unit: 'days' },
];
const LOOKBACK_CHOICES: ScheduleInterval[] = [7, 14, 21, 30, 45, 60, 90, 120, 180, 270, 365, 540, 730].map(
  every => ({ every, unit: 'days' as const })
);

/** The agent's own range, plus whatever it holds today, smallest first. */
function choicesFor(base: ScheduleInterval[], range: IntervalRange, current: ScheduleInterval | null) {
  const list = base.filter(choice => withinRange(choice, range));
  if (current && !list.some(c => intervalMinutes(c) === intervalMinutes(current))) list.push(current);
  return list.sort((a, b) => intervalMinutes(a) - intervalMinutes(b));
}

/** "week", "2 weeks", "3 days", "15 minutes": how an owner says it. */
export function intervalLabel(iv: ScheduleInterval, t: T): string {
  if (iv.unit === 'days') {
    if (iv.every === 1) return t('staff.iv.day');
    if (iv.every === 7) return t('staff.iv.week');
    if (iv.every === 14) return t('staff.iv.two_weeks');
    if (iv.every === 30) return t('staff.iv.month');
  }
  if (iv.unit === 'hours' && iv.every === 1) return t('staff.iv.hour');

  /* A form the language may not have. `t` answers a missing key with the key
     itself, so that counts as absent and the plural takes over. */
  const optional = (k: string): string | null => {
    const said = t(k);
    return said && said !== k ? said : null;
  };

  if (iv.unit === 'days') {
    /* Whole months read as months: "60 days" is how nobody says two months.
       Hebrew has a dual for both (יומיים, חודשיים), so two of either is one
       word, not "2 ימים". */
    if (iv.every >= 60 && iv.every % 30 === 0) {
      const months = iv.every / 30;
      if (months === 2) {
        const dual = optional('automation.stop_after_months_two');
        if (dual) return dual;
      }
      return t('automation.stop_after_months').replace('{months}', String(months));
    }
    if (iv.every === 2) {
      const dual = optional('automation.stop_after_days_two');
      if (dual) return dual;
    }
  }
  if (iv.every === 2) {
    const dual = optional(`automation.unit.${iv.unit}_two`);
    if (dual) return dual;
  }

  return `${iv.every} ${t(`automation.unit.${iv.unit}${iv.every === 1 ? '_one' : ''}`) || iv.unit}`;
}

const key = (iv: ScheduleInterval) => `${iv.every}:${iv.unit}`;

/** History lines per page: what fits the drawer's height without scrolling. */
const HISTORY_PAGE = 8;

/** The meeting reminder's lead times, as the advisor card offers them. */
const REMINDER_LEADS = [1, 2, 3, 24, 48];

/* ── Small parts ─────────────────────────────────────────────────────────── */

/**
 * `stopped` is a duty whose runs failed for a reason that is ours (a fault,
 * a busy service): nothing for the owner to do, but it is NOT working, and
 * painting it green is what let the advisor say "an agent stopped" while the
 * team said everyone was at work.
 */
export type DutyTone = 'working' | 'needs' | 'paused' | 'stopped';

/** The one colour each state wears, from tokens both themes define. */
const TONE_INK: Record<DutyTone, string> = {
  working: 'var(--v2-success)',
  needs: 'var(--v2-warning)',
  paused: 'var(--v2-text-muted)',
  stopped: 'var(--v2-error)',
};

/**
 * What kind of duty this is, painted in the state it is in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE MARK, TWO FACTS. The icon says chaser (a ringing bell: the same nudge,
 * sent when something happens) or AI (a robot: checks on a schedule and decides),
 * and its colour says how that duty is doing. No frame: just the icon. It replaced a tag in a kind colour
 * beside a separate state dot: two marks per row, and the kind colours (the
 * platform orange for a Rule) read as a warning next to an amber "needs you".
 *
 * Without a state (an offer, the legend, a log line) it is neutral grey: not
 * running is not a state worth a colour.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function KindTag({
  kind,
  state,
  t,
  label,
}: {
  kind: 'rule' | 'ai';
  state?: DutyTone;
  t: T;
  /** Longer words after the mark, as the drawer header shows. */
  label?: string;
}) {
  const ink = state ? TONE_INK[state] : 'var(--v2-text-secondary)';
  const name = t(`staff.tag.${kind}`);
  const said = state ? `${name}, ${t(`staff.state.${state}`)}` : name;

  return (
    <span
      role="img"
      aria-label={label ? `${said} · ${label}` : said}
      title={said}
      className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
      style={{ color: ink }}
    >
      {/* A ringing bell for a chaser: the nudge it sends the moment something
          happens. A robot for AI: it checks on a schedule and decides. */}
      {kind === 'ai' ? (
        <Bot size={15} strokeWidth={2.25} aria-hidden="true" />
      ) : (
        <BellRing size={15} strokeWidth={2.25} aria-hidden="true" />
      )}
      {label && (
        <span aria-hidden="true" className="font-semibold text-[12px]">
          {label}
        </span>
      )}
    </span>
  );
}

function StatusPill({ state, detail, t }: { state: DutyTone; detail?: string | null; t: T }) {
  const colour = TONE_INK[state];
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: colour }}>
      <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full" style={{ background: colour }} />
      {t(`staff.state.${state}`)}
      {detail && (
        <span className="font-normal" style={{ color: 'var(--v2-text-muted)' }}>
          · {detail}
        </span>
      )}
    </span>
  );
}

/** One setting: its label, and the platform's Select beside it. */
function SelectRow({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 border-t first:border-t-0" style={{ borderColor: 'var(--v2-border)' }}>
      <label htmlFor={id} className="min-w-0 text-[14px] leading-tight text-[var(--v2-text-primary)]">
        {label}
      </label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        {/* Width inline: the trigger's own `w-full` is not merged away by a
            class, so a class here would compete with it and could lose. */}
        <SelectTrigger id={id} className="h-10" style={{ width: 'min(170px, 50%)', flex: 'none' }}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(o => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** An on/off setting: the platform's Switch. */
function SwitchRow({
  id,
  label,
  checked,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 min-h-[52px] border-t first:border-t-0" style={{ borderColor: 'var(--v2-border)' }}>
      <label htmlFor={id} className="text-[14px] text-[var(--v2-text-primary)] cursor-pointer">
        {label}
      </label>
      {/* `dir="ltr"`: the shared Switch moves its thumb with a fixed rightward
          shift, which inside an RTL row would carry it out of the track. */}
      <div dir="ltr" className="shrink-0">
        <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
      </div>
    </div>
  );
}

/** The settings card, with "Saved · Undo" at the end of its title. */
function SettingsCard({
  t,
  saved,
  onUndo,
  message,
  children,
}: {
  t: T;
  saved: boolean;
  onUndo?: () => void;
  message?: string | null;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl" style={{ background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)' }}>
      <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-1 min-h-[36px]">
        <h3 className="m-0 text-[12px] font-bold" style={{ color: 'var(--v2-text-muted)' }}>
          {t('staff.drw.settings')}
        </h3>
        <span role="status" aria-live="polite">
          {saved ? (
            <span
              className="inline-flex items-center gap-2 rounded-full ps-2.5 pe-1 py-0.5 text-[12px]"
              style={{ background: 'rgba(16,185,129,0.12)', color: 'var(--v2-success)' }}
            >
              ✓ {t('staff.drw.saved')}
              {onUndo && (
                <button
                  type="button"
                  onClick={onUndo}
                  className="rounded-full px-3 sm:px-2.5 min-h-[40px] sm:min-h-[24px] text-[12px] font-semibold"
                  style={{ background: 'rgba(16,185,129,0.22)', color: 'var(--v2-success)' }}
                >
                  {t('staff.drw.undo')}
                </button>
              )}
            </span>
          ) : message ? (
            <span className="text-[12px]" style={{ color: 'var(--v2-text-secondary)' }}>
              {message}
            </span>
          ) : null}
        </span>
      </div>
      <div className="pb-1">{children}</div>
    </section>
  );
}

/** Same day and same sentence, one after another: one line with a count. */
function grouped(items: DutyHistoryItem[], day: (iso: string) => string) {
  const out: (DutyHistoryItem & { times: number; dayLabel: string })[] = [];
  for (const item of items) {
    const dayLabel = day(item.at);
    const last = out[out.length - 1];
    if (last && last.dayLabel === dayLabel && last.text === item.text) last.times += 1;
    else out.push({ ...item, times: 1, dayLabel });
  }
  return out;
}

const TONE_COLOUR: Record<DutyHistoryItem['tone'], string> = {
  ok: 'var(--v2-success)',
  quiet: 'var(--v2-text-muted)',
  warn: 'var(--v2-warning)',
};

/** The history column: a few numbers, then the week by day. */
function HistoryPanel({
  history,
  stats,
  day,
  time,
  t,
  onBack,
}: {
  history: DutyHistoryItem[];
  stats: { value: number; label: string; warn?: boolean }[];
  day: (iso: string) => string;
  time: (iso: string) => string;
  t: T;
  /** Only on a phone, where history replaces the settings. */
  onBack?: () => void;
}) {
  /*
   * PAGES, NOT A SCROLL. A page holds what fits in the drawer's height, and a
   * pager at the foot of the column moves through the week. Grouping (×3)
   * happens first, so a page never splits one repeated line in two.
   */
  const [page, setPage] = useState(0);
  const all = grouped(history, day);
  const pages = Math.max(1, Math.ceil(all.length / HISTORY_PAGE));
  const current = Math.min(page, pages - 1);
  const rows = all.slice(current * HISTORY_PAGE, current * HISTORY_PAGE + HISTORY_PAGE);
  const days: { label: string; rows: typeof rows }[] = [];
  for (const row of rows) {
    const last = days[days.length - 1];
    if (last && last.label === row.dayLabel) last.rows.push(row);
    else days.push({ label: row.dayLabel, rows: [row] });
  }
  return (
    <section className="flex-1 flex flex-col gap-3.5 min-h-0" aria-label={t('staff.drw.history')}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-[16px] font-bold text-[var(--v2-text-primary)]">{t('staff.drw.history_title')}</h3>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="sm:hidden min-h-[40px] px-3 rounded-xl text-[13px] font-semibold"
            style={{ background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)', color: 'var(--v2-text-primary)' }}
          >
            {t('staff.drw.back')}
          </button>
        )}
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
        {stats.map(s => (
          <div
            key={s.label}
            className="flex flex-col gap-0.5 rounded-xl px-3 py-2.5"
            style={{ background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)' }}
          >
            <span className="text-[20px] font-bold" style={{ color: s.warn && s.value > 0 ? 'var(--v2-warning)' : 'var(--v2-text-primary)' }}>
              {s.value}
            </span>
            <span className="text-[12px]" style={{ color: 'var(--v2-text-muted)' }}>
              {s.label}
            </span>
          </div>
        ))}
      </div>
      {/* Scrolls: on a short phone screen eight rows and the totals do not
          fit, and `overflow-hidden` cut off the rows and the page buttons. */}
      <div className="flex flex-col gap-3 min-h-0 overflow-y-auto">
        {days.length === 0 ? (
          <p className="m-0 text-[13px]" style={{ color: 'var(--v2-text-muted)' }}>
            {t('staff.log.empty')}
          </p>
        ) : (
          days.map(d => (
            <div key={d.label} className="flex flex-col">
              <span className="text-[12px] font-semibold mb-1" style={{ color: 'var(--v2-text-muted)' }}>
                {d.label}
              </span>
              {d.rows.map((r, i) => (
                <div key={`${r.at}-${i}`} className="grid gap-2.5 items-start py-1.5" style={{ gridTemplateColumns: '44px 10px minmax(0,1fr)' }}>
                  <span className="text-[12px] pt-0.5" style={{ color: 'var(--v2-text-muted)' }}>
                    {time(r.at)}
                  </span>
                  <span aria-hidden="true" className="w-2 h-2 rounded-full mt-1.5" style={{ background: TONE_COLOUR[r.tone] }} />
                  <span className="text-[14px] leading-snug" style={{ color: r.tone === 'quiet' ? 'var(--v2-text-secondary)' : 'var(--v2-text-primary)' }}>
                    {r.text}
                    {r.times > 1 && (
                      <span
                        className="ms-1.5 inline-flex rounded-md px-1.5 text-[11px] font-semibold align-middle"
                        style={{ background: 'var(--v2-border)', color: 'var(--v2-text-secondary)' }}
                      >
                        ×{r.times}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>

      {pages > 1 && (
        <nav
          className="mt-auto flex items-center justify-between gap-2 pt-3"
          style={{ borderTop: '1px solid var(--v2-border)' }}
          aria-label={t('staff.drw.history')}
        >
          <span className="text-[12px] tabular-nums" style={{ color: 'var(--v2-text-muted)' }}>
            {t('automation.page_range')
              .replace('{from}', String(current * HISTORY_PAGE + 1))
              .replace('{to}', String(Math.min(all.length, current * HISTORY_PAGE + HISTORY_PAGE)))
              .replace('{total}', String(all.length))}
          </span>
          <span className="flex gap-1.5">
            {/* Chevrons follow the reading direction: "back" points to the
                start side, so it flips in Hebrew with the layout. */}
            <button
              type="button"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
              aria-label={t('automation.page_previous')}
              className="flex items-center justify-center w-10 h-10 rounded-xl disabled:opacity-40"
              style={plainBtn}
            >
              <ChevronLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
            </button>
            <button
              type="button"
              disabled={current >= pages - 1}
              onClick={() => setPage(current + 1)}
              aria-label={t('automation.page_next')}
              className="flex items-center justify-center w-10 h-10 rounded-xl disabled:opacity-40"
              style={plainBtn}
            >
              <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
            </button>
          </span>
        </nav>
      )}
    </section>
  );
}

/**
 * The latest result, broken down so the owner does not have to open history.
 *
 * A round that counted reads as two numbers: what it found, and what it
 * handled. A round with nothing to do, a failed one, and a chaser's single
 * send keep their own sentence, because there is no count to show.
 */
function LatestResult({
  latest,
  next,
  day,
  time,
  t,
}: {
  latest?: DutyHistoryItem;
  /** When the next round runs, already in words ("Saturday 04:06"). */
  next?: string | null;
  day: (iso: string) => string;
  time: (iso: string) => string;
  t: T;
}) {
  if (!latest && !next) return null;
  const ink = !latest
    ? 'var(--v2-text-muted)'
    : latest.tone === 'warn' ? 'var(--v2-warning)' : latest.tone === 'quiet' ? 'var(--v2-text-muted)' : 'var(--v2-success)';
  const counted = !!latest && latest.round && latest.tone === 'ok' && typeof latest.found === 'number';

  return (
    <section
      aria-label={t(latest && !latest.round ? 'staff.drw.latest_send' : 'staff.drw.latest_round')}
      className="flex flex-col gap-2.5 rounded-2xl p-3.5"
      style={{ background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)' }}
    >
      {latest && (
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="w-2 h-2 rounded-full shrink-0" style={{ background: ink }} />
          <span className="flex-1 min-w-0 text-[13px] font-semibold text-[var(--v2-text-primary)]">
            {t(latest.round ? 'staff.drw.latest_round' : 'staff.drw.latest_send')}
          </span>
          <span className="text-[12px] tabular-nums shrink-0" style={{ color: 'var(--v2-text-muted)' }}>
            {day(latest.at)} · {time(latest.at)}
          </span>
        </div>
      )}

      {latest && (counted ? (
        <div className="grid grid-cols-2 gap-2">
          {[
            { value: latest.found ?? 0, label: t('staff.drw.found'), colour: 'var(--v2-text-primary)' },
            { value: latest.acted ?? 0, label: t('staff.drw.handled'), colour: 'var(--v2-success)' },
          ].map(item => (
            <div
              key={item.label}
              className="flex flex-col gap-0.5 rounded-xl px-3 py-2"
              style={{ background: 'var(--v2-surface)', border: '1px solid var(--v2-border)' }}
            >
              <span className="text-[22px] font-bold leading-none tabular-nums" style={{ color: item.colour }}>
                {item.value}
              </span>
              <span className="text-[12px]" style={{ color: 'var(--v2-text-muted)' }}>
                {item.label}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="m-0 text-[13px] leading-relaxed" style={{ color: latest.tone === 'warn' ? 'var(--v2-warning)' : 'var(--v2-text-secondary)' }}>
          {latest.text}
        </p>
      ))}

      {/* What comes next, said as the next round with its day and time. A bare
          "next Sat 04:06" in the header did not read as a run at all. */}
      {next && (
        <div
          className={`flex items-center gap-2 ${latest ? 'pt-2.5' : ''}`}
          style={latest ? { borderTop: '1px solid var(--v2-border)' } : undefined}
        >
          <Clock size={14} aria-hidden="true" style={{ color: 'var(--v2-primary)' }} className="shrink-0" />
          <span className="flex-1 min-w-0 text-[13px]" style={{ color: 'var(--v2-text-secondary)' }}>
            {t('staff.drw.next_round')}
          </span>
          <span className="text-[13px] font-semibold tabular-nums shrink-0 text-[var(--v2-text-primary)]">{next}</span>
        </div>
      )}
    </section>
  );
}

/** The one row that opens history, with the latest result laid out under it. */
function HistoryRow({
  history,
  open,
  onToggle,
  warn,
  time,
  day,
  t,
  count,
  next,
}: {
  history: DutyHistoryItem[];
  /** When the next round runs, in words; agents only, and only while working. */
  next?: string | null;
  open: boolean;
  onToggle: () => void;
  warn?: boolean;
  time: (iso: string) => string;
  day: (iso: string) => string;
  t: T;
  count: (base: string, n: number) => string;
}) {
  const latest = history[0];
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex items-center gap-3 min-h-[60px] px-3.5 rounded-2xl text-start w-full"
        style={
          open
            ? { background: 'color-mix(in srgb, var(--v2-primary) 12%, transparent)', border: '1px solid var(--v2-primary)' }
            : { background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)' }
        }
      >
        <span
          className="flex items-center justify-center w-9 h-9 rounded-[10px] shrink-0"
          style={{ background: 'var(--v2-surface)', color: warn ? 'var(--v2-warning)' : open ? 'var(--v2-primary)' : 'var(--v2-text-muted)' }}
        >
          <Clock size={18} aria-hidden="true" />
        </span>
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="text-[14px] font-semibold text-[var(--v2-text-primary)]">{t('staff.drw.history')}</span>
          <span className="text-[12px]" style={{ color: 'var(--v2-text-muted)' }}>
            {count('staff.drw.history_week', history.length)}
          </span>
        </span>
        <span className="text-[13px] font-semibold shrink-0" style={{ color: 'var(--v2-primary)' }}>
          {open ? t('staff.drw.close_history') : t('staff.drw.open')}
        </span>
      </button>
      <LatestResult latest={latest} next={next} day={day} time={time} t={t} />
    </div>
  );
}

/* ── The drawer shell ────────────────────────────────────────────────────── */

function DutyDrawer({
  title,
  description,
  kind,
  tone,
  status,
  employee,
  t,
  onClose,
  historyOpen,
  history,
  footer,
  children,
}: {
  title: string;
  description: string;
  kind: 'rule' | 'ai';
  /** The duty's state, which colours its kind tag. */
  tone: DutyTone;
  status: React.ReactNode;
  employee: DutyEmployee;
  t: T;
  onClose: () => void;
  historyOpen: boolean;
  /** The history column, drawn beside the settings when open. */
  history: React.ReactNode;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  const Icon = employee.icon;
  const { isRTL } = useLanguage();
  return (
    <Sheet open onOpenChange={open => !open && onClose()}>
      <SheetContent
        aria-describedby={undefined}
        /*
         * THE PLATFORM'S DRAWER, AS THE CONTACT AND ORDER DRAWERS OPEN IT.
         *
         * `side={isRTL ? 'left' : 'right'}` is their exact call: the sheet's
         * sides are logical, so both put the drawer on the same physical edge
         * in Hebrew and in English, full height, with the same slide.
         *
         * The width is set INLINE because it changes when history opens, and
         * the sheet's own `w-3/4` / `sm:max-w-*` classes do not merge with a
         * class passed here: an inline value is the one that cannot lose.
         * Full width on a phone, as the other drawers are.
         */
        side={isRTL ? 'left' : 'right'}
        dir={isRTL ? 'rtl' : 'ltr'}
        className="p-0 flex flex-col overflow-hidden border-[var(--v2-border)] [&>button]:hidden transition-[max-width] duration-200"
        style={{
          width: '100%',
          maxWidth: historyOpen ? 880 : 460,
          background: 'var(--v2-surface)',
        }}
        >
          {/* HEADER: the duty's name, then the employee, the kind, the status. */}
          <header className="flex flex-col gap-2 px-4 sm:px-5 pt-3.5 pb-3.5" style={{ background: 'var(--v2-bg)', borderBottom: '1px solid var(--v2-border)' }}>

            <div className="flex items-start gap-3">
              <DialogPrimitive.Title className="m-0 flex-1 min-w-0 text-[19px] font-bold leading-tight text-[var(--v2-text-primary)]">
                {title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label={t('common.close') || 'Close'}
                className="flex items-center justify-center w-10 h-10 rounded-xl shrink-0"
                style={{ background: 'var(--v2-surface)', border: '1px solid var(--v2-border)', color: 'var(--v2-text-muted)' }}
              >
                <X size={16} aria-hidden="true" />
              </DialogPrimitive.Close>
            </div>
            <div className="flex items-center gap-x-2.5 gap-y-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--v2-text-secondary)' }}>
                <span className="flex items-center justify-center w-[22px] h-[22px] rounded-full" style={{ background: employee.tint, color: employee.ink }}>
                  <Icon size={12} aria-hidden="true" />
                </span>
                {employee.name}
              </span>
              <span aria-hidden="true" style={{ color: 'var(--v2-border)' }}>
                ·
              </span>
              <KindTag kind={kind} state={tone} t={t} label={t(kind === 'rule' ? 'staff.drw.kind_rule' : 'staff.drw.kind_ai')} />
              {status}
            </div>
          </header>

          {/* BODY: settings, and history beside them once it is opened. */}
          <div className="flex-1 min-h-0 flex">
            <div
              className={`flex-col gap-3.5 px-4 sm:px-5 py-4 overflow-y-auto min-h-0 w-full sm:w-[440px] sm:shrink-0 ${
                historyOpen ? 'hidden sm:flex' : 'flex'
              }`}
              style={historyOpen ? { borderInlineEnd: '1px solid var(--v2-border)' } : undefined}
            >
              <p className="m-0 text-[14px] leading-relaxed" style={{ color: 'var(--v2-text-secondary)' }}>
                {description}
              </p>
              {children}
            </div>
            {historyOpen && (
              <div className="flex-1 min-w-0 min-h-0 flex flex-col px-4 sm:px-5 py-4" style={{ background: 'var(--v2-bg)' }}>
                {history}
              </div>
            )}
          </div>

          {/* FOOTER: buttons, nothing else. */}
          <footer
            className="flex items-center gap-2 flex-wrap px-4 sm:px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]"
            style={{ background: 'var(--v2-bg)', borderTop: '1px solid var(--v2-border)' }}
          >
            {footer}
          </footer>
      </SheetContent>
    </Sheet>
  );
}

const footerBtn = 'inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-xl text-[13px] font-semibold disabled:opacity-60';
const plainBtn = { background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)', color: 'var(--v2-text-primary)' };
const dangerBtn = { background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.35)', color: 'var(--v2-error)' };

/** The remove question, asked in the footer itself rather than another box. */
function ConfirmInFooter({
  title,
  body,
  yes,
  no,
  busy,
  onYes,
  onNo,
}: {
  title: string;
  body: string;
  yes: string;
  no: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div role="alertdialog" aria-label={title} className="flex flex-col gap-2 w-full">
      <span className="text-[14px] font-semibold text-[var(--v2-text-primary)]">{title}</span>
      <span className="text-[12px] leading-relaxed" style={{ color: 'var(--v2-text-secondary)' }}>
        {body}
      </span>
      <div className="flex gap-2">
        <button type="button" onClick={onNo} className={`${footerBtn} flex-1`} style={plainBtn}>
          {no}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onYes}
          className={`${footerBtn} flex-1`}
          style={{ background: 'var(--v2-error)', border: '1px solid var(--v2-error)', color: '#fff' }}
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
          {yes}
        </button>
      </div>
    </div>
  );
}

/** Keep the "Saved · Undo" note up for a few seconds, then let it go. */
function useSavedNote() {
  const [undo, setUndo] = useState<null | (() => void)>(null);
  const [savedAt, setSavedAt] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const show = (next: (() => void) | null) => {
    setUndo(() => next);
    setSavedAt(Date.now());
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setSavedAt(0);
      setUndo(null);
    }, UNDO_MS);
  };
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    setSavedAt(0);
    setUndo(null);
  };
  return { saved: savedAt > 0, undo, show, clear };
}

/* ── An AI duty (an agent) ───────────────────────────────────────────────── */

export function AgentDutyDialog({
  agent,
  partner,
  when,
  count,
  userId,
  refreshPlugins,
  onAction,
  employee,
  history,
  day,
  time,
  t,
  onClose,
}: Shared & {
  agent: DutyAgent;
  /** The Rule this agent picks up after, where it has one. */
  partner?: { name: string; on: boolean } | null;
  when: (iso: string | null) => string | null;
  count: (base: string, n: number) => string;
  userId: string | null;
  refreshPlugins?: () => Promise<void> | void;
  onAction?: (action: string) => void;
}) {
  const [schedule, setSchedule] = useState<ScheduleInterval | null>(agent.schedule);
  const [stopAfter, setStopAfter] = useState<ScheduleInterval | null>(agent.stopAfter);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const note = useSavedNote();

  const cadenceChoices = useMemo(
    () => choicesFor(CADENCE_CHOICES, agent.cadenceRange, agent.schedule),
    [agent.cadenceRange, agent.schedule]
  );
  const lookbackChoices = useMemo(
    () => choicesFor(LOOKBACK_CHOICES, agent.stopRange, agent.stopAfter),
    [agent.stopRange, agent.stopAfter]
  );

  const paused = agent.status === 'inactive';
  const needs =
    agent.blocked || Boolean(agent.stopped?.category && ['reconnect', 'data'].includes(agent.stopped.category));
  const fixPlugins = reconnectablePlugins(agent);
  /* Stopped for a reason that is ours (busy, unknown): nothing for the owner
     to do, but they should know it failed and when it tries again. */
  const selfFixing = !needs && !paused && Boolean(agent.stopped);
  const state: DutyTone = paused ? 'paused' : needs ? 'needs' : selfFixing ? 'stopped' : 'working';
  const late = overdueDays(agent);
  /* Why it cannot run, when no failed run already says so. */
  const blockedReason = agent.stopped
    ? null
    : agent.blocked && agent.missingPlugins.length > 0
      ? t('automation.needs_plugin').replace('{plugin}', agent.missingPlugins.map(friendlyPlugin).join(', '))
      : agent.blocked && agent.requires
        ? (() => {
            const k = `automation.requires.${agent.requires}`;
            const said = t(k);
            return said && said !== k ? said : t('automation.requires.default');
          })()
        : null;

  const call = async (name: string, method: 'PATCH' | 'DELETE', body: Record<string, unknown>) => {
    setBusy(name);
    setMessage(null);
    try {
      const response = await fetch('/api/business-os/automation-agents', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.ok) announce();
      return response.ok;
    } finally {
      setBusy(null);
    }
  };

  /**
   * Save the moment a choice changes. On a refusal the choice snaps back, so
   * the screen never shows a value the server did not keep.
   */
  const saveSchedule = async (next: { schedule: ScheduleInterval | null; stopAfter: ScheduleInterval | null }) => {
    const before = { schedule, stopAfter };
    setSchedule(next.schedule);
    setStopAfter(next.stopAfter);
    const ok = await call('schedule', 'PATCH', {
      agentId: agent.agentId,
      action: 'schedule',
      schedule: next.schedule,
      ...(next.stopAfter ? { stopAfter: next.stopAfter } : {}),
    });
    if (!ok) {
      setSchedule(before.schedule);
      setStopAfter(before.stopAfter);
      setMessage(t('staff.drw.not_saved'));
      return;
    }
    note.show(() => {
      note.clear();
      void (async () => {
        setSchedule(before.schedule);
        setStopAfter(before.stopAfter);
        await call('schedule', 'PATCH', {
          agentId: agent.agentId,
          action: 'schedule',
          schedule: before.schedule,
          ...(before.stopAfter ? { stopAfter: before.stopAfter } : {}),
        });
      })();
    });
  };

  const reconnect = async (plugin: string) => {
    if (!userId) return;
    setBusy('reconnect');
    setMessage(null);
    try {
      const result = await getPluginAPIClient().connectPlugin(userId, plugin);
      if (!result.success) {
        setMessage(result.error || t('automation.reconnect_failed'));
        return;
      }
      await refreshPlugins?.();
      announce();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : t('automation.reconnect_failed'));
    } finally {
      setBusy(null);
    }
  };

  const rounds = history.filter(h => h.round).length;
  const failed = history.filter(h => h.tone === 'warn').length;

  return (
    <>
      <DutyDrawer
        title={agent.name}
        description={agent.description}
        kind="ai"
        tone={state}
        employee={employee}
        t={t}
        onClose={onClose}
        historyOpen={historyOpen}
        status={
          <StatusPill
            state={state}
            t={t}
          />
        }
        history={
          <HistoryPanel
            history={history}
            stats={[
              { value: history.length, label: t('staff.drw.stat_done') },
              { value: rounds, label: t('staff.drw.stat_rounds') },
              { value: failed, label: t('staff.drw.stat_failed'), warn: true },
            ]}
            day={day}
            time={time}
            t={t}
            onBack={() => setHistoryOpen(false)}
          />
        }
        footer={
          confirmRemove ? (
            <ConfirmInFooter
              title={t('staff.dlg.remove_title')}
              body={t('staff.dlg.remove_confirm')}
              yes={t('staff.dlg.remove_yes')}
              no={t('staff.dlg.cancel')}
              busy={busy === 'remove'}
              onNo={() => setConfirmRemove(false)}
              onYes={async () => {
                const ok = await call('remove', 'DELETE', { agentId: agent.agentId });
                if (ok) onClose();
              }}
            />
          ) : (
            <>
              <button type="button" onClick={() => setConfirmRemove(true)} className={footerBtn} style={dangerBtn}>
                <Trash2 size={14} aria-hidden="true" />
                {t('staff.drw.remove')}
              </button>
              <span className="flex-1" aria-hidden="true" />
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => call(paused ? 'resume' : 'pause', 'PATCH', { agentId: agent.agentId, action: paused ? 'resume' : 'pause' })}
                className={footerBtn}
                style={plainBtn}
              >
                {busy === 'pause' || busy === 'resume' ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : paused ? (
                  <Play size={13} aria-hidden="true" />
                ) : (
                  <Pause size={13} aria-hidden="true" />
                )}
                {t(paused ? 'staff.dlg.resume' : 'staff.dlg.pause')}
              </button>
              {!paused && !needs && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    const ok = await call('run', 'PATCH', { agentId: agent.agentId, action: 'run' });
                    if (ok) setMessage(t('staff.dlg.ran'));
                  }}
                  className={`${footerBtn} ap-primary-lift`}
                  style={{ background: 'var(--v2-primary)', border: '1px solid var(--v2-primary)', color: '#fff' }}
                >
                  {busy === 'run' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                  {t('staff.dlg.run_now')}
                </button>
              )}
            </>
          )
        }
      >
        {needs && (
          <div
            role="alert"
            className="flex flex-col gap-2.5 rounded-2xl p-3.5"
            style={{ background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.55)' }}
          >
            <span className="text-[15px] font-semibold text-[var(--v2-text-primary)]">
              {agent.stopped?.title || t('staff.say.blocked')}
            </span>
            {(agent.stopped?.message || blockedReason) && (
              <span className="text-[13px] leading-relaxed" style={{ color: 'var(--v2-warning)' }}>
                {agent.stopped?.message || blockedReason}
              </span>
            )}
            {agent.stopped?.whatToDo && (
              <span className="text-[13px] leading-relaxed" style={{ color: 'var(--v2-text-secondary)' }}>
                {agent.stopped.whatToDo}
              </span>
            )}
            {fixPlugins.map(plugin => (
              <button
                key={plugin}
                type="button"
                disabled={busy !== null}
                onClick={() => reconnect(plugin)}
                className="min-h-[44px] rounded-xl text-[14px] font-bold disabled:opacity-60 inline-flex items-center justify-center gap-2"
                style={{ background: 'var(--v2-warning)', color: '#1F1300' }}
              >
                {busy === 'reconnect' ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <PluginIcon pluginId={plugin} className="w-4 h-4" alt="" />
                )}
                {fixPlugins.length > 1 || agent.plugins.filter(p => !PLATFORM_PLUGINS.has(p)).length > 1
                  ? t('automation.reconnect_named').replace('{plugin}', friendlyPlugin(plugin))
                  : t('staff.dlg.reconnect')}
              </button>
            ))}
          </div>
        )}

        {selfFixing && agent.stopped && (
          <div
            role="status"
            className="flex flex-col gap-1.5 rounded-2xl p-3.5"
            style={{ background: 'var(--v2-status-error-bg)', border: '1px solid var(--v2-status-error-border)' }}
          >
            <span className="text-[14px] font-semibold text-[var(--v2-text-primary)]">
              {t('staff.drw.stopped_ours')}
            </span>
            {agent.stopped.message && (
              <span className="text-[13px] leading-relaxed" style={{ color: 'var(--v2-text-secondary)' }}>
                {agent.stopped.message}
              </span>
            )}
            {agent.stopped.whatToDo && (
              <span className="text-[13px] leading-relaxed" style={{ color: 'var(--v2-text-muted)' }}>
                {agent.stopped.whatToDo}
              </span>
            )}
            {when(agent.nextRun) && (
              <span className="text-[12px] font-medium" style={{ color: 'var(--v2-text-secondary)' }}>
                {t('automation.next_retry').replace('{when}', when(agent.nextRun)!)}
              </span>
            )}
          </div>
        )}

        {late !== null && !needs && !selfFixing && (
          <div
            role="status"
            className="rounded-2xl px-3.5 py-3 text-[13px] leading-relaxed"
            style={{ background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.55)', color: 'var(--v2-text-primary)' }}
          >
            {t('automation.overdue').replace('{days}', String(late))}
          </div>
        )}

        <SettingsCard t={t} saved={note.saved} onUndo={note.undo ?? undefined} message={message}>
          {schedule && (
            <SelectRow
              id={`drw-every-${agent.agentId}`}
              label={t('staff.dlg.checks_every')}
              value={key(schedule)}
              options={cadenceChoices.map(c => ({ value: key(c), label: intervalLabel(c, t) }))}
              onChange={v => {
                const next = cadenceChoices.find(c => key(c) === v);
                if (next) void saveSchedule({ schedule: next, stopAfter });
              }}
              disabled={busy !== null}
            />
          )}
          {stopAfter && (
            <SelectRow
              id={`drw-back-${agent.agentId}`}
              label={t('staff.dlg.looks_back')}
              value={key(stopAfter)}
              options={lookbackChoices.map(c => ({ value: key(c), label: intervalLabel(c, t) }))}
              onChange={v => {
                const next = lookbackChoices.find(c => key(c) === v);
                if (next) void saveSchedule({ schedule, stopAfter: next });
              }}
              disabled={busy !== null}
            />
          )}
          {agent.family === 'mailbox' && onAction && (
            <div className="flex items-center justify-between gap-3 px-3.5 min-h-[52px] border-t first:border-t-0" style={{ borderColor: 'var(--v2-border)' }}>
              <span className="text-[14px] text-[var(--v2-text-primary)]">{t('staff.drw.mailbox')}</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAction('connect_inbox_channel');
                }}
                className="min-h-[40px] px-2 text-[13px] font-semibold"
                style={{ color: 'var(--v2-primary)' }}
              >
                {t('staff.drw.change')}
              </button>
            </div>
          )}
          {(agent.inputs?.length ?? 0) > 0 && (
            <div className="flex items-center justify-between gap-3 px-3.5 min-h-[52px] border-t first:border-t-0" style={{ borderColor: 'var(--v2-border)' }}>
              <span className="text-[14px] text-[var(--v2-text-primary)]">{t('staff.dlg.change_inputs')}</span>
              <button
                type="button"
                onClick={() => setConfiguring(true)}
                className="min-h-[40px] px-2 text-[13px] font-semibold"
                style={{ color: 'var(--v2-primary)' }}
              >
                {t('staff.drw.change')}
              </button>
            </div>
          )}
          {!schedule && !stopAfter && agent.family !== 'mailbox' && !(agent.inputs?.length) && (
            <p className="m-0 px-3.5 pb-3 pt-1 text-[13px]" style={{ color: 'var(--v2-text-muted)' }}>
              {t('staff.drw.nothing_to_set')}
            </p>
          )}
        </SettingsCard>

        {partner && (
          <div className="flex items-center gap-2.5 rounded-2xl px-3.5 py-2 min-h-[48px]" style={{ background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)' }}>
            <span className="text-[12px] shrink-0" style={{ color: 'var(--v2-text-muted)' }}>
              {t('staff.dlg.together')}
            </span>
            <KindTag kind="rule" state={partner.on ? 'working' : 'paused'} t={t} />
            <span className="flex-1 min-w-0 text-[13px] leading-snug font-medium text-[var(--v2-text-primary)]">{partner.name}</span>
          </div>
        )}

        <HistoryRow
          next={state === 'working' ? when(agent.nextRun) : null}
          history={history}
          open={historyOpen}
          onToggle={() => setHistoryOpen(!historyOpen)}
          warn={needs}
          time={time}
          day={day}
          t={t}
          count={count}
        />
      </DutyDrawer>

      <AgentInputsDialog
        open={configuring}
        agentName={agent.name}
        inputs={agent.inputs ?? []}
        plugins={agent.plugins ?? []}
        initialValues={Object.fromEntries(
          Object.entries(agent.inputValues ?? {}).map(([k, v]) => [k, v == null ? '' : String(v)])
        )}
        confirmLabel={t('staff.dlg.save')}
        busy={busy === 'configure'}
        onCancel={() => setConfiguring(false)}
        onConfirm={async values => {
          const ok = await call('configure', 'PATCH', { agentId: agent.agentId, action: 'configure', values });
          if (ok) {
            setConfiguring(false);
            note.show(null);
          }
        }}
        t={t}
      />
    </>
  );
}

/* ── A Rule duty (a chaser) ──────────────────────────────────────────────── */

export function ChaserDutyDialog({
  chaser,
  partner,
  waitingLine,
  count,
  onChaserChange,
  onChaserNotify,
  employee,
  history,
  day,
  time,
  t,
  onClose,
}: Shared & {
  chaser: OperationalItem;
  /** The AI duty that picks up after this one, where it is on the team. */
  partner?: { name: string; on: boolean } | null;
  /** What is lined up right now; absent when nothing is. */
  waitingLine?: string;
  count: (base: string, n: number) => string;
  onChaserChange?: (id: string, enabled: boolean, settings?: Omit<OperationalSettings, 'noticeHours'>) => Promise<void>;
  /** The owner's own notice ("email me about each new enquiry"), saved apart from the switch. */
  onChaserNotify?: (id: string, next: OperationalNotifications) => Promise<void>;
}) {
  const initial = chaser.settings;
  const [hoursBefore, setHoursBefore] = useState(initial?.hoursBefore ?? 24);
  const [notifyClient, setNotifyClient] = useState(initial?.notifyClient ?? true);
  const [notifyOwner, setNotifyOwner] = useState(initial?.notifyOwner ?? false);
  const [busy, setBusy] = useState<'save' | 'off' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const note = useSavedNote();

  const leadLabel = (h: number) =>
    h === 1
      ? t('automation.reminder_hour')
      : h < 24
        ? t('automation.reminder_hours').replace('{n}', String(h))
        : h === 24
          ? t('automation.reminder_day')
          : t('automation.reminder_days').replace('{n}', String(h / 24));

  /** Save the moment a setting changes, with Undo back to what it was. */
  const save = async (next: { hoursBefore: number; notifyClient: boolean; notifyOwner: boolean }) => {
    const before = { hoursBefore, notifyClient, notifyOwner };
    setHoursBefore(next.hoursBefore);
    setNotifyClient(next.notifyClient);
    setNotifyOwner(next.notifyOwner);
    setBusy('save');
    try {
      await onChaserChange?.(chaser.id, true, next);
    } finally {
      setBusy(null);
    }
    note.show(() => {
      note.clear();
      setHoursBefore(before.hoursBefore);
      setNotifyClient(before.notifyClient);
      setNotifyOwner(before.notifyOwner);
      void onChaserChange?.(chaser.id, true, before);
    });
  };

  /** "Email me about each new enquiry": its own call, with Undo like the rest. */
  const [alertOwner, setAlertOwner] = useState(!!chaser.notifications?.alertOwner);
  const saveAlert = async (next: boolean) => {
    if (!chaser.notifications) return;
    const before = alertOwner;
    setAlertOwner(next);
    setBusy('save');
    try {
      await onChaserNotify?.(chaser.id, { ...chaser.notifications, alertOwner: next });
    } catch {
      /* The dashboard's handler throws on a refused save: snap back, never
         show a switch position the server did not keep. */
      setAlertOwner(before);
      setMessage(t('staff.drw.not_saved'));
      return;
    } finally {
      setBusy(null);
    }
    note.show(() => {
      note.clear();
      setAlertOwner(before);
      void onChaserNotify?.(chaser.id, { ...chaser.notifications!, alertOwner: before });
    });
  };

  const turnOff = async () => {
    setBusy('off');
    try {
      await onChaserChange?.(chaser.id, false);
      onClose();
    } finally {
      setBusy(null);
    }
  };

  return (
    <DutyDrawer
      title={t(chaser.labelKey)}
      description={t(chaser.hintKey)}
      kind="rule"
      tone="working"
      employee={employee}
      t={t}
      onClose={onClose}
      historyOpen={historyOpen}
      status={<StatusPill state="working" detail={waitingLine ?? null} t={t} />}
      history={
        <HistoryPanel
          history={history}
          stats={[{ value: history.length, label: t('staff.drw.stat_sent') }]}
          day={day}
          time={time}
          t={t}
          onBack={() => setHistoryOpen(false)}
        />
      }
      footer={
        <button type="button" disabled={busy !== null} onClick={() => void turnOff()} className={footerBtn} style={dangerBtn}>
          {busy === 'off' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
          {t('staff.dlg.turn_off')}
        </button>
      }
    >
      <SettingsCard t={t} saved={note.saved} onUndo={note.undo ?? undefined} message={message}>
        {initial ? (
          <>
            <SelectRow
              id={`drw-lead-${chaser.id}`}
              label={t('staff.drw.lead')}
              value={String(hoursBefore)}
              options={REMINDER_LEADS.map(h => ({ value: String(h), label: leadLabel(h) }))}
              onChange={v => void save({ hoursBefore: Number(v), notifyClient, notifyOwner })}
              disabled={busy !== null}
            />
            {/*
              What the chosen lead time costs, as the advisor page said it: the
              reminder carries a reschedule link the route refuses inside the
              service's notice window. `>` not `>=`, for the reason the advisor
              gave: on the deadline exactly, the link dies minutes after sending.
            */}
            {typeof initial.noticeHours === 'number' && initial.noticeHours > 0 && (
              <p
                className="m-0 px-3.5 pb-2.5 text-[12px] leading-relaxed"
                style={{ color: hoursBefore > initial.noticeHours ? 'var(--v2-text-muted)' : 'var(--v2-warning)' }}
              >
                {(hoursBefore > initial.noticeHours
                  ? t('automation.reminder_can_change')
                  : t('automation.reminder_cannot_change')
                ).replace('{hours}', String(initial.noticeHours))}
              </p>
            )}
            {/* One of the two must stay on: a reminder to nobody is not a setting. */}
            <SwitchRow
              id={`drw-client-${chaser.id}`}
              label={t('staff.drw.send_client')}
              checked={notifyClient}
              onChange={v => void save({ hoursBefore, notifyClient: v, notifyOwner })}
              disabled={busy !== null || (notifyClient && !notifyOwner)}
            />
            <SwitchRow
              id={`drw-owner-${chaser.id}`}
              label={t('staff.drw.send_me')}
              checked={notifyOwner}
              onChange={v => void save({ hoursBefore, notifyClient, notifyOwner: v })}
              disabled={busy !== null || (notifyOwner && !notifyClient)}
            />
          </>
        ) : null}
        {/* The owner's own notice, saved apart from the chaser's switch. */}
        {chaser.notifications && (
          <SwitchRow
            id={`drw-alert-${chaser.id}`}
            label={t('leads.alert_toggle')}
            checked={alertOwner}
            onChange={v => void saveAlert(v)}
            disabled={busy !== null}
          />
        )}
        {!initial && !chaser.notifications && (
          <p className="m-0 px-3.5 pb-3 pt-1 text-[13px]" style={{ color: 'var(--v2-text-muted)' }}>
            {t('staff.drw.nothing_to_set')}
          </p>
        )}
      </SettingsCard>

      {partner && (
        <div className="flex items-center gap-2.5 rounded-2xl px-3.5 py-2 min-h-[48px]" style={{ background: 'var(--v2-surface-hover)', border: '1px solid var(--v2-border)' }}>
          <span className="text-[12px] shrink-0" style={{ color: 'var(--v2-text-muted)' }}>
            {t('staff.dlg.together')}
          </span>
          <KindTag kind="ai" state={partner.on ? 'working' : 'paused'} t={t} />
          <span className="flex-1 min-w-0 text-[13px] leading-snug font-medium text-[var(--v2-text-primary)]">{partner.name}</span>
        </div>
      )}

      <p className="m-0 text-[12px] leading-relaxed" style={{ color: 'var(--v2-text-muted)' }}>
        {t('staff.dlg.turn_off_note')}
      </p>

      <HistoryRow
        history={history}
        open={historyOpen}
        onToggle={() => setHistoryOpen(!historyOpen)}
        time={time}
        day={day}
        t={t}
        count={count}
      />
    </DutyDrawer>
  );
}

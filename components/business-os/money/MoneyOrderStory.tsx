'use client';

/**
 * The open order card, told as a story (owner-approved "Option B", revised
 * layout 2026-12-11). Four bands, top to bottom:
 *
 *   1. header   name, "<service> · N payments", and one box of three figures
 *   2. status   a badge (ON TRACK / N DAYS LATE / NEEDS AN ANSWER) and one
 *               sentence: facts first, then what the owner has to do (muted)
 *   3. steps    the timeline; each step a title, a coloured status line and
 *               an optional detail
 *   4. buttons  See the whole story · Open the order · The client's card
 *               (per-meeting needs-an-answer: Open the booking first)
 *
 * Everything it says comes from `buildMoneyStory` (`lib/payments/moneyStory`);
 * this file only draws. It carries NO money action: send, resend, copy link,
 * PDF, mark paid, void, refund and cancel plan stay in `MoneyOrderDrawer`.
 *
 * Colours: fills (dots, bar, figure dots) are `STORY_COLOURS`, the drawer's
 * own palette, so closed, open and drawer agree. Text, outlines, tints and
 * lines read `--money-story-*` from `app/globals.css`, which has a light and a
 * dark value each (light is the default theme). Colour is never the only
 * signal: every step and figure has its words.
 */

import type { CSSProperties } from 'react';

import type { MoneyItem } from '@/lib/payments/moneyItems';
import {
  sayPhrase,
  STORY_COLOURS,
  type MoneyStory,
  type StoryFigures,
  type StoryStatus,
  type StoryStep,
  type StoryStepState,
} from '@/lib/payments/moneyStory';
import { STATUS_INK, STATUS_TONE, chipGround } from '@/lib/payments/moneyStatusTone';

/** Theme-aware values (`app/globals.css`); the fallback is the light value. */
const INK = {
  paid: 'var(--money-story-paid-ink, #047857)',
  late: 'var(--money-story-late-ink, #b91c1c)',
  due: 'var(--money-story-due-ink, #b45309)',
  answer: 'var(--money-story-answer-ink, #92400e)',
  hollow: 'var(--money-story-hollow, #64748b)',
  line: 'var(--money-story-line, #e5e7eb)',
  cell: 'var(--money-story-cell, #f8fafc)',
  /** Dark text on the amber button. */
  onBright: '#10202a',
} as const;

const PILL: Record<StoryStatus['tone'], { background: string; color: string }> = {
  calm: { background: 'var(--money-story-pill-calm-bg, #d1fae5)', color: 'var(--money-story-pill-calm-fg, #065f46)' },
  late: { background: 'var(--money-story-pill-late-bg, #fee2e2)', color: 'var(--money-story-pill-late-fg, #991b1b)' },
  answer: { background: 'var(--money-story-pill-answer-bg, #fef3c7)', color: 'var(--money-story-pill-answer-fg, #92400e)' },
  done: { background: 'var(--money-story-pill-done-bg, #e2e8f0)', color: 'var(--money-story-pill-done-fg, #334155)' },
};

const BAND: Record<StoryStatus['tone'], CSSProperties> = {
  late: { background: 'var(--money-story-band-late-bg, #fef2f2)', border: '1px solid var(--money-story-band-late-border, #fecaca)' },
  answer: { background: 'var(--money-story-band-answer-bg, #fffbeb)', border: '1px solid var(--money-story-band-answer-border, #fde68a)' },
  calm: { background: 'var(--money-story-band-calm-bg, #f1f5f9)', border: '1px solid transparent' },
  done: { background: 'var(--money-story-band-calm-bg, #f1f5f9)', border: '1px solid transparent' },
};

type T = (key: string) => string;

/** A UI label with an English fallback, the same way the rest of the page reads `t`. */
const say = (t: T, key: string, fallback: string) => {
  const text = t(key);
  return text && text !== key ? text : fallback;
};

/*
 * THE FILTER CHIPS' WORDS, FOR EVERY MONEY STATE THE CARD NAMES.
 *
 * Owner, 2026-12-11: "Labels, color, status text must be as the filter chips."
 * The card had its own words ("Open", "Paid in full", "Refunded" in a second
 * spelling) beside chips that filter the same states under other names. These
 * are the exact keys and fallbacks the chips in `MoneyFlowPage` read, so a
 * figure, a badge and the chip that filters to it say the same thing.
 */
const CHIP_WORD = {
  paid: ['payments.collected', 'Collected'],
  outstanding: ['payments.outstanding', 'Outstanding'],
  overdue: ['payments.overdue_total', 'Overdue'],
  refunded: ['payments.refunded', 'Refunded'],
  cancelled: ['payments.cancelled_total', 'Cancelled'],
} as const;
type ChipState = keyof typeof CHIP_WORD;

const chipWord = (t: T, state: ChipState) => say(t, CHIP_WORD[state][0], CHIP_WORD[state][1]);

/* The chips' colours, from the same map the chips read. */
const CHIP_TONE: Record<ChipState, string> = {
  paid: STATUS_TONE.paid,
  outstanding: STATUS_TONE.awaiting_payment,
  overdue: STATUS_TONE.overdue,
  refunded: STATUS_TONE.refunded,
  cancelled: STATUS_TONE.cancelled,
};
const CHIP_INK: Record<ChipState, string> = {
  ...CHIP_TONE,
  cancelled: STATUS_INK.cancelled ?? STATUS_TONE.cancelled,
};

/**
 * Which chip the order's status band answers to, or null when no chip names
 * it (a meeting waiting for an answer, a draft nobody has sent): those keep
 * the story's own badge.
 */
function chipStateOf(story: MoneyStory): ChipState | null {
  const { tone } = story.status;
  if (tone === 'late') return 'overdue';
  if (tone === 'answer' || story.kind === 'draft') return null;
  /* Only when billed, not-yet-late money is actually owed: the Outstanding
     filter leaves out an order whose only open money is not billed yet, so a
     badge naming it would point at a filter that does not list the order. */
  if (tone === 'calm') {
    const owes = story.figures.some(f => f.second.kind === 'outstanding' && f.second.amount > 0);
    return owes ? 'outstanding' : null;
  }
  if (story.kind === 'paid') return 'paid';
  if (story.kind === 'refunded' || story.kind === 'partly_refunded') return 'refunded';
  if (story.kind === 'cancelled') return 'cancelled';
  return null;
}

// ==================== 1. HEADER ====================

/**
 * The open header: the name, the subtitle, and the figures box. Drawn INSIDE
 * the card's toggle button, so the whole head still collapses the card.
 */
export function StoryHeader({
  story,
  lead,
  subtitle,
  originText,
  formatCurrency,
  t,
}: {
  story: MoneyStory;
  lead: string;
  subtitle: string;
  originText: string | null;
  formatCurrency: (amount: number, currency: string) => string;
  t: T;
}) {
  return (
    <span className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <span className="min-w-0 flex-1 basis-[220px]">
        <b className="block text-[20px] font-semibold leading-tight text-[var(--v2-text-primary)]">{lead}</b>
        <span className="mt-1 block text-[14px] text-[var(--v2-text-muted)]">{subtitle}</span>
        {originText && (
          <span
            data-testid="money-row-not-in-booking"
            className="mt-0.5 block text-[12px] font-semibold text-[var(--v2-text-muted)]"
          >
            {originText}
          </span>
        )}
      </span>
      <span className="flex flex-col gap-2">
        {story.figures.map(figures => (
          <FiguresBox key={figures.currency} figures={figures} formatCurrency={formatCurrency} t={t} />
        ))}
      </span>
    </span>
  );
}

/** One bordered box, three cells divided by 1px lines. One box per currency. */
function FiguresBox({
  figures,
  formatCurrency,
  t,
}: {
  figures: StoryFigures;
  formatCurrency: (amount: number, currency: string) => string;
  t: T;
}) {
  const money = (n: number) => formatCurrency(n, figures.currency);
  const second: { label: string; dot: string; color?: string; value: string; struck?: boolean } = {
    overdue: { label: chipWord(t, 'overdue'), dot: STORY_COLOURS.late, color: INK.late, value: money(figures.second.amount) },
    outstanding: { label: chipWord(t, 'outstanding'), dot: STORY_COLOURS.outstanding, value: money(figures.second.amount) },
    not_billed: { label: say(t, 'money.story.fig_not_billed', 'Not billed yet'), dot: STORY_COLOURS.notBilled, value: money(figures.second.amount) },
    /* Cancelled after it was paid in full: what stays with the business. */
    kept: { label: say(t, 'money.story.fig_kept', 'You kept'), dot: STORY_COLOURS.paid, value: money(figures.second.amount) },
    /* Money that went back is shown as going back. */
    refunded: {
      label: chipWord(t, 'refunded'),
      dot: STORY_COLOURS.refunded,
      value: figures.second.amount > 0 ? `\u2212${money(figures.second.amount)}` : money(0),
    },
    /* Never charged: struck through and muted, like the drawer's cancelled period. */
    cancelled: {
      label: chipWord(t, 'cancelled'),
      dot: STORY_COLOURS.cancelled,
      color: 'var(--v2-text-muted)',
      value: money(figures.second.amount),
      struck: true,
    },
  }[figures.second.kind];
  /* ORDER VALUE is always the last cell, the closed row's own figure. */
  const totalLabel = say(t, 'money.story.fig_order_value', 'Order value');

  return (
    <span
      data-testid="money-story-figures"
      className="flex flex-wrap overflow-hidden rounded-[12px]"
      style={{ border: `1px solid ${INK.line}` }}
    >
      {/* ORDER VALUE first (inline-start: left in LTR, right in Hebrew), then
          the money in the order it moved. Logical CSS only: the row follows
          the document direction and the dividers are `borderInlineStart`. */}
      <Cell label={totalLabel} value={money(figures.total.amount)} shaded />
      <Cell
        label={chipWord(t, 'paid')}
        dot={STORY_COLOURS.paid}
        value={money(figures.paid)}
        divided
      />
      <Cell label={second.label} dot={second.dot} value={second.value} color={second.color} struck={second.struck} divided />
      {/* YOU KEPT on a refund: the last cell, not shaded. */}
      {figures.kept !== null && (
        <Cell label={say(t, 'money.story.fig_kept', 'You kept')} value={money(figures.kept)} divided />
      )}
    </span>
  );
}

function Cell({
  label,
  value,
  dot,
  color,
  divided = false,
  shaded = false,
  struck = false,
}: {
  label: string;
  value: string;
  dot?: string;
  color?: string;
  divided?: boolean;
  shaded?: boolean;
  struck?: boolean;
}) {
  return (
    <span
      className="flex min-w-[112px] flex-1 flex-col px-[18px] py-[10px] sm:flex-none"
      style={{
        borderInlineStart: divided ? `1px solid ${INK.line}` : undefined,
        background: shaded ? INK.cell : undefined,
      }}
    >
      <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.06em] text-[var(--v2-text-muted)]">
        {dot && <i className="h-2 w-2 flex-none rounded-full" style={{ background: dot }} aria-hidden="true" />}
        {label}
      </span>
      <span
        className="whitespace-nowrap text-[20px] font-bold"
        style={{ color: color ?? 'var(--v2-text-primary)', textDecoration: struck ? 'line-through' : undefined }}
      >
        {value}
      </span>
    </span>
  );
}

// ==================== 2 TO 4. BODY ====================

/** The status band, the steps and the buttons row. */
export function StoryBody({
  item,
  story,
  onOpenDetail,
  onOpenBooking,
  t,
}: {
  item: MoneyItem;
  story: MoneyStory;
  onOpenDetail: () => void;
  onOpenBooking: () => void;
  t: T;
}) {
  const status = story.status;
  /* The badge speaks the filter chip's word in the chip's colours where a
     chip names the state; the days late stay in the sentence beside it. */
  const chipState = chipStateOf(story);
  const badgeText = chipState ? chipWord(t, chipState) : sayPhrase(status.badge, t);
  const badgeStyle = chipState
    ? { background: chipGround(CHIP_TONE[chipState]), color: CHIP_INK[chipState] }
    : PILL[status.tone];
  /* Off: on a refunded or stopped order the paid step is still a fact, drawn
     green; the refund and the stop wear the refunded grey themselves. */
  const neutralClose = false;
  /* The same condition the card's old "Open the order" button had. */
  const canOpenBooking = Boolean(item.bookingId && item.contactId);
  const toBooking = status.action === 'booking' && canOpenBooking;

  const neutralButton: CSSProperties = {
    background: 'var(--v2-surface-hover)',
    border: '1px solid var(--v2-border)',
    color: 'var(--v2-text-primary)',
  };

  return (
    <div>
      {/* ── 2. STATUS: a badge and one sentence ── */}
      <div
        data-testid="money-story-status"
        data-tone={status.tone}
        className="mx-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] px-[18px] py-3 sm:mx-6"
        style={BAND[status.tone]}
      >
        <span
          className="whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-[.06em]"
          style={badgeStyle}
        >
          {badgeText}
        </span>
        <p className="m-0 min-w-0 flex-1 basis-[240px] text-[15px] leading-snug text-[var(--v2-text-primary)]">
          {status.facts.map((fact, index) => (
            <span key={index}>{index > 0 ? ' ' : ''}{sayPhrase(fact, t)}</span>
          ))}
          {status.advice && (
            <span className="text-[var(--v2-text-muted)]">
              {status.facts.length > 0 ? ' ' : ''}
              {sayPhrase(status.advice, t)}
            </span>
          )}
        </p>
      </div>

      {/* ── 3. STEPS ── */}
      <p className="m-0 mt-5 px-4 text-[11px] font-semibold uppercase tracking-[.06em] text-[var(--v2-text-muted)] sm:px-6">
        {say(t, 'money.story.steps_label', 'Steps')}
      </p>
      <Timeline steps={story.steps} neutral={neutralClose} t={t} />

      {/* ── 4. BUTTONS: real buttons, the same handlers as before ──
          "Open the order" keeps what it always did on this card: the booking
          in the CRM drawer (`onOpenBooking`), shown only with a booking and a
          client. For a meeting that needs an answer that same handler leads,
          labelled "Open the booking", because that is where it is marked.
          "See the whole story" opens the drawer. */}
      <div
        className="mt-5 flex flex-wrap gap-2.5 px-4 pb-5 pt-[18px] sm:px-6"
        style={{ borderTop: `1px solid ${INK.line}` }}
      >
        {toBooking && (
          <button
            type="button"
            onClick={onOpenBooking}
            className="min-h-[44px] rounded-[10px] px-4 text-[14px] font-semibold"
            style={{ background: STORY_COLOURS.answer, border: `1px solid ${STORY_COLOURS.answer}`, color: INK.onBright }}
          >
            {say(t, 'money.story.open_booking', 'Open the booking')}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenDetail}
          className="min-h-[44px] rounded-[10px] bg-transparent px-4 text-[14px] font-semibold"
          style={{ border: `1px solid ${INK.paid}`, color: INK.paid }}
        >
          {say(t, 'money.open_detail', 'See the whole story')}
        </button>
        {!toBooking && canOpenBooking && (
          <button
            type="button"
            onClick={onOpenBooking}
            className="min-h-[44px] rounded-[10px] px-4 text-[14px] font-semibold"
            style={neutralButton}
          >
            {say(t, 'money.open_order', 'Open the order')}
          </button>
        )}
        {item.contactId && (
          /* A LINK that looks like the buttons beside it: it keeps what the old
             link did (a new tab, middle-click, announced as a link). */
          <a
            href={`/business-os/crm?contact=${item.contactId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center rounded-[10px] px-4 text-[14px] font-semibold no-underline"
            style={neutralButton}
          >
            {say(t, 'money.open_client', "The client's card")}
          </a>
        )}
      </div>
    </div>
  );
}

// ==================== TIMELINE ====================

/** The dot: green done, red late, solid orange for a payment still to come, amber for an answer, hollow grey for a future non-payment step. */
const dotStyle = (state: StoryStepState, neutral: boolean): CSSProperties => {
  if (state === 'upcoming') return { background: 'transparent', border: `2px solid ${INK.hollow}` };
  /* Will never be charged: hollow and dashed. */
  if (state === 'void') return { background: 'transparent', border: `2px dashed ${INK.hollow}` };
  const fill =
    state === 'late'
      ? STORY_COLOURS.late
      : state === 'due'
        ? STORY_COLOURS.outstanding
        : state === 'answer'
          ? STORY_COLOURS.answer
          : state === 'neutral' || neutral
            ? STORY_COLOURS.refunded
            : STORY_COLOURS.paid;
  return { background: fill, border: `2px solid ${fill}` };
};

/** The status line's ink: green done, red late, orange due, amber answer, muted otherwise. */
const statusInk = (state: StoryStepState, neutral: boolean): string =>
  state === 'late'
    ? INK.late
    : state === 'due'
      ? INK.due
      : state === 'answer'
        ? INK.answer
        : state === 'done' && !neutral
          ? INK.paid
          : 'var(--v2-text-muted)';

/** The connector: green between done steps, red into a late one, grey ahead. */
const barColour = (from: StoryStep, to: StoryStep, neutral: boolean) => {
  if (to.state === 'late') return STORY_COLOURS.late;
  /* Into a refund or a cancellation that HAPPENED: its own solid grey, so it
     reads as done, not as a step still to come. */
  if (to.state === 'neutral' && (from.state === 'done' || from.state === 'neutral')) return STORY_COLOURS.refunded;
  if (!neutral && from.state === 'done' && to.state === 'done') return STORY_COLOURS.paid;
  return STORY_COLOURS.track;
};

/** The state in words, for a screen reader. */
const stateWord = (t: T, state: StoryStepState) =>
  ({
    done: say(t, 'money.story.state_done', 'done'),
    late: say(t, 'money.story.state_late', 'late'),
    due: say(t, 'money.story.state_due', 'due'),
    answer: say(t, 'money.story.state_answer', 'needs an answer'),
    upcoming: say(t, 'money.story.state_upcoming', 'still to come'),
    neutral: say(t, 'money.story.state_closed', 'closed'),
    void: say(t, 'money.story.state_void', 'not charged'),
  })[state];

function Timeline({ steps, neutral, t }: { steps: StoryStep[]; neutral: boolean; t: T }) {
  return (
    /* Scrolls inside the card at phone width rather than squeezing the words. */
    /* `overflow-y-hidden` too: `overflow-x-auto` alone turns the other axis to
       auto as well, and the `sr-only` state word (absolutely positioned) then
       pokes out by a pixel and draws a vertical scrollbar on desktop. */
    <div className="overflow-x-auto overflow-y-hidden px-4 pt-3 sm:px-6">
      <ol
        className="m-0 flex min-w-max list-none p-0 sm:min-w-0"
        aria-label={say(t, 'money.story.timeline_label', 'What happened, and what comes next')}
      >
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          const after = steps[index + 1];
          return (
            <li
              key={step.id}
              data-testid="money-story-step"
              data-state={step.state}
              className={last ? 'relative w-[190px] flex-none' : 'relative min-w-[128px] flex-1'}
            >
              <span className="flex items-center" aria-hidden="true">
                <span className="h-[14px] w-[14px] flex-none rounded-full" style={dotStyle(step.state, neutral)} />
                {!last && after && <span className="h-[3px] flex-1" style={{ background: barColour(step, after, neutral) }} />}
              </span>
              <span className="mt-2 block pe-3">
                <span className="sr-only">{stateWord(t, step.state)}: </span>
                <span
                  className={`block text-[14px] font-semibold leading-snug ${
                    step.struck ? 'text-[var(--v2-text-muted)] line-through' : 'text-[var(--v2-text-primary)]'
                  }`}
                >
                  {sayPhrase(step.title, t)}
                </span>
                {step.status && (
                  <span className="mt-0.5 block text-[13px] leading-snug" style={{ color: statusInk(step.state, neutral) }}>
                    {sayPhrase(step.status, t)}
                  </span>
                )}
                {step.detail && (
                  <span className="mt-0.5 block text-[12px] leading-snug text-[var(--v2-text-muted)]">
                    {sayPhrase(step.detail, t)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

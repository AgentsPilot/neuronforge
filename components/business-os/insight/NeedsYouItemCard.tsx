'use client';

/**
 * One Needs-you item, in the anatomy the owner signed off on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 *
 * `NeedsYouCard` renders every gap twice — once as the promoted row and once as
 * a list row — from two separate pieces of markup. They have drifted three
 * times in one evening: the button order differs between the positions, "Open
 * the client" existed in one and not the other, and a chip added to one was
 * invisible in the other because the second call site was never updated. The
 * file's own comments warn about this in two places ("this markup existed twice
 * and drifted twice").
 *
 * So the card is ONE component with ONE anatomy, and both positions mount it.
 *
 * ── THE ANATOMY, IN FOUR BANDS ──────────────────────────────────────────────
 *
 *   1  STRIP      what KIND of thing this is, how it arrived, and whose it is.
 *                 A card in a mixed list has to announce its subject before it
 *                 announces its contents; "Start here" names a queue position,
 *                 not a subject.
 *   2  DECISION   the figure, what the figure is OF, the client's own words,
 *                 and the answers. One filled primary, two bordered
 *                 secondaries that open their own panel in place, two links.
 *   3  EVIDENCE   the facts as a label-and-value list on the left, the agent's
 *                 view on the right behind a divider. Both headed, because
 *                 unheaded columns read as an undifferentiated field of text.
 *   4  REPLY      on its own ground, last, because you answer after deciding.
 *                 Omitted entirely where the card is a decision rather than a
 *                 message — an empty composer is worse than none.
 *
 * ── WHAT IT DOES NOT DO ─────────────────────────────────────────────────────
 *
 * It owns no data and makes no requests. Everything it shows is handed to it by
 * `needsYouPresenter`, which is where a gap's fields become a card's bands, and
 * which is the only place that knows what a given gap type can actually say.
 * A band it is given nothing for does not render.
 *
 * V2 tokens throughout (CLAUDE.md § Components). The mockup this came from used
 * raw hex; a hex in here would be a card that ignores the business's own brand
 * colour and breaks in the other theme.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useState } from 'react';
import { Bot } from 'lucide-react';

/** A label-and-value row in the evidence band. */
export interface CardFact {
  /** Small, quiet, fixed-width. Never the thing being read. */
  label: string;
  /** The thing being read. */
  value: string;
  /** Qualifies the value — a date, an invoice number, a second figure. */
  note?: string;
}

/**
 * What a secondary button opens.
 *
 * Every secondary does something visible. A button that toggles nothing teaches
 * the owner that buttons here are decorative, which is the lesson this card is
 * trying to unteach.
 */
export type PanelKind =
  | 'amount'
  | 'date'
  | 'message'
  /** A sentence and a Confirm, for an answer that needs no input. */
  | 'confirm'
  /**
   * NO PANEL. The press runs the thing.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Added after the first wiring put an inline amount box and an inline message
   * box on the refund card, both of which already exist as dialogs that do the
   * job better: `RefundModal` checks the ceiling against the server and knows
   * which charge is being returned, and the decline flow drafts what the client
   * will be told and asks a second time inside the reply box.
   *
   * Reimplementing either in a 268px column was a downgrade dressed as a
   * feature — and the decline one was worse than that, because it recorded the
   * refusal without the confirmation step the real flow has.
   *
   * So where a real dialog exists, the secondary is an `action` and opens it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  | 'action';

export interface CardSecondary {
  label: string;
  kind: PanelKind;
  /** The sentence under the field, or the whole sentence for `confirm`. */
  note: string;
  /** Seeds the box on `message`. */
  draft?: string;
  /** What the panel's own button says. */
  commit: string;
  onCommit?: (value: string) => void;
  /**
   * This row's own work is in flight — it draws a spinner and stops taking
   * presses, while every other row stays live.
   *
   * On the row rather than the card because only ONE of them is working: a
   * decline that is fetching the message it will send must not freeze the
   * refund button beside it.
   */
  busy?: boolean;
}

export interface CardLink {
  label: string;
  onOpen: () => void;
}

export interface NeedsYouItemCardProps {
  /* ── Band 1 ── */
  /** "Refund asked for", "Invoice unpaid" — the kind, in the owner's language. */
  kind: string;
  /** "asked just now through your client portal". */
  how: string;
  /** An inline stroke path for the kind's glyph. */
  iconPath: string;
  who: string;
  whoEmail?: string;

  /* ── Band 2 ── */
  /**
   * The thing this card is about, as a figure.
   *
   * Usually money, and deliberately not always: an unmarked meeting reads "Did
   * it happen?" and a session tomorrow reads "Tomorrow". `figureOf` is what
   * keeps a non-money figure from looking like a mistake.
   */
  figure: string;
  figureOf: string;
  /**
   * The one next step, as a sentence: what happened and what to do now.
   * Drawn under the figure, above the client's words. Absent on most cards.
   */
  nextStep?: string;
  /**
   * The client's own words, where they wrote any. A whole message can be
   * long, so past a few lines it is clamped behind "Show all".
   */
  words?: string;
  /** One line of context under the quote — the reason they picked, usually. */
  why?: string;
  /**
   * "Being handled for you": the platform or an agent is still working this
   * row, so the owner need not act yet. Drawn with the robot, as the list row
   * always drew it; the new card dropped it, so one account's invoice showed
   * the robot and another's did not, depending only on which markup it got.
   */
  handledNote?: string;

  /**
   * OPTIONAL, because two of the twenty cards have no button.
   *
   * `meeting_upcoming` and `client_needs_a_word` carry no action at all, and a
   * row whose answer is the reply itself (`answer_client`) must not grow a
   * second one beside the composer. Drawing a disabled or invented button
   * there is worse than drawing none: it tells the owner there is a press that
   * settles this, and there is not.
   */
  primaryLabel?: string;
  onPrimary?: () => void;
  primaryBusy?: boolean;
  primaryDone?: boolean;
  secondaries?: CardSecondary[];
  /**
   * The real confirmation controls, while an answer is being confirmed.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THIS IS A SLOT AND WHY IT REPLACES EVERYTHING ABOVE IT.
   *
   * Declining a refund is two presses by design: the first drafts what the
   * client will be told and marks the row `confirming`, the second records it.
   * My first wiring put the Decline button on the card and passed the
   * confirmation only to the reply box far below, so the press produced nothing
   * the eye could see where the press happened. On a live request that read as
   * a dead button, it was pressed again, and the second press is the one that
   * decides — so a client's refund was refused with no confirmation at all.
   *
   * It is restored and the lesson is in the type: while something is being
   * confirmed, the confirmation IS the control cluster. The primary and the
   * alternatives are hidden, because offering a different answer beside a
   * half-finished one is how the wrong press gets made.
   * ───────────────────────────────────────────────────────────────────────────
   */
  confirmSlot?: React.ReactNode;
  /**
   * One line standing in for the stack, pointing at the band below.
   *
   * NOT a `confirmSlot`. That one holds real controls and earns its panel;
   * this is a sentence saying the decision has moved elsewhere on the card,
   * and wrapping a sentence in panel chrome made it read as an orphaned
   * control with nothing to press — reported as "looks weird".
   */
  handoff?: string;
  /**
   * What the server said when it turned the press down, in the owner's words.
   *
   * Without it a refused press looked like nothing at all: the button spun,
   * then went back to its first label, and the owner read that as "the email
   * did not send and I do not know why". Reported on a quote chased inside
   * its seven-day window.
   */
  refusal?: string;
  links?: CardLink[];

  /* ── Band 3 ── */
  factsTitle: string;
  facts: CardFact[];
  /** "Paid 2 Dec → Booked 22 Nov → Asked 2 Dec". One line, not a component. */
  story?: string;
  /** The agent's one-sentence conclusion. Absent where no agent ran. */
  verdict?: string;
  /** Its reasoning. */
  because?: string;

  /* ── Band 4 ── */
  /**
   * The heading over the reply band, and the control that fills it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A SLOT, NOT A COMPOSER OF ITS OWN.
   *
   * This band first had its own textarea and Send button. That was the same
   * mistake the rest of this component exists to fix: `MailReplyBox` already
   * sends a reply, knows about drafts and suggestions, labels an unsent
   * suggestion honestly, and handles the decline flow writing into the same box
   * rather than a second one. A card with its own send would have been a fourth
   * copy of that behaviour, drifting from the other three.
   *
   * So the host passes the real control and this band only frames it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  replyTitle?: string;
  replySlot?: React.ReactNode;
  /**
   * One quiet line under the composer: what the text in it is, and what to
   * check before sending. Only drawn with `replySlot`; with nothing to send
   * there is nothing for it to describe.
   */
  replyHint?: string;
  /** Shown in place of the reply where the card is a decision, not a message. */
  nothingToSend?: string;
  /**
   * Keep the reply band showing even while the detail is folded.
   *
   * For a reply the agent already wrote: the draft IS the next step, so it
   * must not hide behind "Hide the detail" (ClickUp 1gaepaw148e). The
   * evidence still folds; only the reply stays.
   */
  replyAlwaysOpen?: boolean;
  /** An id on the reply band, so the primary can bring it into view. */
  replyId?: string;
  /** What is known about this client, as phrases — see `clientHistoryParts`.
      Rendered as the card's own last band, inside the border. */
  history?: string[];
  /**
   * One short standing line, with a robot beside it, saying an agent can take
   * this kind of work over. Shown whatever the current state — see the note at
   * the render. Not an offer: there is no press here.
   */
  agentHint?: string;
  /**
   * Draw the reply band as the live step.
   *
   * Set once a decision has been taken and the only thing left is to send
   * the message — the owner has just pressed something in one part of the
   * card and the next move is in another, which is exactly where a flow
   * loses people.
   */
  replyAccent?: boolean;

  /**
   * Start with the evidence and the reply showing.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * DEFAULT CLOSED, because the promoted row loads before anybody asked it a
   * question. Opened on arrival it is strip, figure, five facts, the agent's
   * reasoning and a composer all at once — which is the "very loaded" the owner
   * objected to, and it is loaded on every refresh.
   *
   * Nothing is removed: band 2 still carries the whole decision, and one press
   * brings the rest. This is the only part of the card the owner has to ask
   * for.
   * ───────────────────────────────────────────────────────────────────────────
   */
  defaultOpen?: boolean;
  /**
   * Whether this card's detail is open, when a LIST is deciding that.
   *
   * Present means controlled: the card renders what it is told and reports
   * presses through `onToggleOpen`. Absent means it keeps its own state. See
   * the note beside `ownOpen`.
   */
  openDetail?: boolean;
  onToggleOpen?: () => void;
  t: (key: string) => string;
  dense?: boolean;
}

/**
 * A phrase, with a usable English fallback until the dictionaries catch up.
 *
 * `t(key) || 'fallback'` never fires in this app: `LanguageContext.t` ends with
 * `|| key`, so a missing key returns the key itself, which is truthy. See the
 * longer note on `sayWith` in `needsYouPresenter`.
 */
function say(t: (key: string) => string, key: string, fallback: string): string {
  const value = t(key);
  return value === key ? fallback : value;
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A GLYPH AND A HINT PER ALTERNATIVE, DERIVED FROM ITS PANEL.
 *
 * The stack gives every row the same shape, so the row has to say what it IS
 * some other way. Both tables are keyed on `PanelKind` — the thing that
 * already decides what pressing opens — which means all twenty card types get
 * an honest glyph and an honest hint without a line of copy each, and a new
 * `PanelKind` cannot be added without choosing them.
 *
 * The hint describes the MECHANISM, never the outcome: "type an amount" is
 * true of every card that offers one, where "refund less" would be true only
 * of refunds.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * The stack's own hairline: lighter than the card's border, so the rows read
 * as divisions INSIDE one object rather than as the edge of the card itself.
 *
 * A `color-mix` rather than a token, because there is no token for it: the
 * design uses #3C4A64 against a #2A3448 card border, and mixing the muted
 * text colour into the border reproduces that relationship in either theme.
 */
const ROW_EDGE = '1px solid color-mix(in srgb, var(--v2-border) 55%, var(--v2-text-muted) 45%)';

const SECONDARY_ICON: Record<PanelKind, string> = {
  amount: 'M12 5v14M5 12h14',
  date: 'M4 7.5h16M4 7.5a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 7.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM8.5 3.5v4M15.5 3.5v4',
  message: 'M21 14.5a2 2 0 0 1-2 2H8l-4 3.5V5.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z',
  confirm: 'M20 6.5 9.5 17 4 11.5',
  action: 'M5 12h13M12.5 6l6 6-6 6',
};

/** Three quarters of a circle: it only reads as motion with a gap in it. */
const SPINNER = 'M12 3a9 9 0 1 0 9 9';

const PANEL_HINT: Record<PanelKind, [string, string]> = {
  amount: ['gaps.card.hint.amount', 'type an amount'],
  date: ['gaps.card.hint.date', 'pick a day'],
  message: ['gaps.card.hint.message', 'writes to them'],
  confirm: ['gaps.card.hint.confirm', 'you confirm first'],
  action: ['gaps.card.hint.action', 'opens a dialog'],
};

/** Small caps section label. The cheapest clarity on the card. */
function Band({ children }: { children: string }) {
  return (
    <span
      className="text-[10.5px] font-bold uppercase"
      style={{ letterSpacing: '0.09em', color: 'var(--v2-text-muted)' }}
    >
      {children}
    </span>
  );
}

export function NeedsYouItemCard(props: NeedsYouItemCardProps) {
  const {
    kind,
    how,
    iconPath,
    who,
    whoEmail,
    figure,
    figureOf,
    nextStep,
    words,
    why,
    handledNote,
    primaryLabel,
    onPrimary,
    primaryBusy,
    primaryDone,
    secondaries = [],
    confirmSlot,
    handoff,
    refusal,
    links = [],
    factsTitle,
    facts,
    story,
    verdict,
    because,
    replyTitle,
    replySlot,
    replyHint,
    nothingToSend,
    replyAlwaysOpen,
    replyId,
    history,
    agentHint,
    replyAccent,
    defaultOpen,
    openDetail,
    onToggleOpen,
    t,
  } = props;

  /* `detailOpen`, not `open`: `open` is already the chosen secondary's panel
     a few lines down, and shadowing it silently broke the build. */
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * OPEN EITHER WAY: ON ITS OWN, OR AS ONE ROW OF AN ACCORDION.
   *
   * Asked for directly: "when I expand one card it shall collapse the rest".
   * One card at a time cannot be decided by a card — two cards each holding
   * their own boolean have no way to know about each other — so the list owns
   * which one is open and hands it down.
   *
   * Uncontrolled is kept for any caller that renders a single card with no
   * list around it: pass neither prop and it toggles itself, exactly as
   * before. `openDetail` being present is what switches the mode, so an
   * explicit `openDetail={false}` still means the list is in charge.
   *
   * NOT named `open`: that identifier is already this component's chosen
   * secondary panel, forty lines down. Shadowing it is a name collision the
   * compiler would not have caught, because both are the same type.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [ownOpen, setOwnOpen] = useState(Boolean(defaultOpen));
  const controlled = openDetail !== undefined;
  const detailOpen = controlled ? Boolean(openDetail) : ownOpen;
  const toggleDetail = () => {
    if (controlled) onToggleOpen?.();
    else setOwnOpen(value => !value);
  };

  /**
   * Whether the evidence and the reply are showing.
   *
   * FORCED OPEN WHILE SOMETHING IS BEING CONFIRMED. A decline puts the message
   * the client will be told into the reply box, and confirming words you cannot
   * see is the exact fault that got a real request refused today. So while
   * `confirmSlot` is present the detail cannot be shut, and the toggle is
   * withheld rather than left to argue with itself.
   */
  const showDetail = detailOpen || Boolean(confirmSlot) || Boolean(handoff);
  /* The reply band can outlive a folded detail. See `replyAlwaysOpen`. */
  const showReply = showDetail || Boolean(replyAlwaysOpen && replySlot);

  /*
   * A WHOLE MESSAGE IS CLAMPED, A QUOTE IS NOT.
   *
   * The words used to be one short quote. Now they can be the client's whole
   * email, so past a few lines or a few hundred characters they fold behind
   * "Show all". A short quote never shows the toggle.
   */
  const [wordsOpen, setWordsOpen] = useState(false);
  const wordsAreLong = Boolean(words) && ((words as string).length > 320 || (words as string).split('\n').length > 5);

  /** Which secondary's panel is open, by index. Only ever one. */
  const [panel, setPanel] = useState<number | null>(null);
  const [panelValue, setPanelValue] = useState('');

  const open = panel === null ? null : secondaries[panel];

  const togglePanel = (index: number) => {
    /* `action` has nothing to open: it runs, and whatever it opens is a real
       dialog that owns its own state. See `PanelKind`. */
    if (secondaries[index]?.kind === 'action') {
      setPanel(null);
      secondaries[index].onCommit?.('');
      return;
    }
    const next = panel === index ? null : index;
    setPanel(next);
    /* The field starts from the secondary's own draft rather than from whatever
       the previous panel held: a decline note left in the box and then reused
       as an amount is how a wrong figure reaches a refund. */
    setPanelValue(next === null ? '' : secondaries[next]?.draft ?? '');
  };

  /*
   * THE DOORS, BUILT ONCE AND SHOWN IN BOTH STATES.
   *
   * Normally they are the last rows of the stack. While a decision is being
   * confirmed the stack is replaced wholesale, and these must survive that —
   * "Open the client" has to be reachable whatever the card is doing. Built
   * here so the two branches cannot drift into two different link rows, which
   * is the fault this file has had in every other duplicated control.
   */
  const linkRows = links.map(link => (
    <button
      key={link.label}
      type="button"
      onClick={link.onOpen}
      className="group flex w-full items-center gap-2.5 px-3.5 py-2.5 text-start text-[12px] font-medium text-[var(--v2-text-muted)] transition-colors hover:text-[var(--v2-text-primary)]"
      style={{ background: 'var(--v2-bg)', border: 'none', borderTop: ROW_EDGE }}
    >
      <span className="flex-1">{link.label}</span>
      <span
        aria-hidden="true"
        className="inline-block shrink-0 transition-transform group-hover:translate-x-[2px]"
      >
        →
      </span>
    </button>
  ));

  return (
    <div
      className="overflow-hidden"
      style={{
        border: '1px solid var(--v2-border)',
        borderRadius: '16px',
        background: 'var(--v2-surface)',
      }}
    >
      {/* ── 1 · STRIP ──────────────────────────────────────────────────── */}
      <div
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2.5"
        style={{ background: 'var(--v2-bg)', borderBottom: '1px solid var(--v2-border)' }}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid h-5 w-5 shrink-0 place-items-center rounded-md"
            style={{ background: 'color-mix(in srgb, var(--v2-primary) 18%, transparent)' }}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-3 w-3"
              style={{ stroke: 'var(--v2-primary)', fill: 'none', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' }}
            >
              <path d={iconPath} />
            </svg>
          </span>
          <span
            className="whitespace-nowrap text-[11.5px] font-bold uppercase"
            style={{ letterSpacing: '0.08em', color: 'var(--v2-primary)' }}
          >
            {kind}
          </span>
          <span className="min-w-0 text-[11.5px]" style={{ color: 'var(--v2-text-muted)' }}>
            · {how}
          </span>
        </span>
        <span className="whitespace-nowrap text-[11.5px]" style={{ color: 'var(--v2-text-muted)' }}>
          {who}
          {whoEmail && (
            <>
              {' · '}
              <a
                href={`mailto:${whoEmail}`}
                className="no-underline"
                style={{
                  color: 'var(--v2-text-secondary)',
                  borderBottom: '1px solid var(--v2-border)',
                  unicodeBidi: 'plaintext',
                }}
              >
                {whoEmail}
              </a>
            </>
          )}
        </span>
      </div>

      {/* ── 2 · DECISION ──────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-start gap-x-9 gap-y-5 px-5 py-5">
        <div className="min-w-[220px] flex-1">
          <p
            className="m-0 text-[36px] font-semibold"
            style={{
              letterSpacing: '-0.025em',
              lineHeight: 1.05,
              fontVariantNumeric: 'tabular-nums',
              color: 'var(--v2-text-primary)',
            }}
          >
            {figure}
          </p>
          <p className="m-0 mt-2.5 text-[14px]" style={{ color: 'var(--v2-text-secondary)' }}>
            {figureOf}
          </p>

          {/* THE NEXT STEP, one sentence. Only on cards that say one. */}
          {nextStep && (
            <p
              className="m-0 mt-3 text-[14px] font-semibold"
              style={{ lineHeight: 1.5, color: 'var(--v2-text-primary)' }}
            >
              {nextStep}
            </p>
          )}

          {words && (
            <>
              <p
                className={`m-0 mt-4 whitespace-pre-line text-[13.5px] italic${
                  wordsAreLong && !wordsOpen ? ' line-clamp-5' : ''
                }`}
                style={{
                  paddingInlineStart: '13px',
                  borderInlineStart: '2px solid var(--v2-border)',
                  lineHeight: 1.6,
                  color: 'var(--v2-text-secondary)',
                  unicodeBidi: 'plaintext',
                }}
              >
                {words}
              </p>
              {wordsAreLong && (
                <button
                  type="button"
                  onClick={() => setWordsOpen(value => !value)}
                  aria-expanded={wordsOpen}
                  className="mt-1.5 text-[12px] font-semibold transition-colors hover:brightness-110"
                  style={{
                    paddingInlineStart: '15px',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--v2-primary)',
                  }}
                >
                  {wordsOpen
                    ? say(t, 'gaps.card.show_less', 'Show less')
                    : say(t, 'gaps.card.show_all', 'Show all')}
                </button>
              )}
            </>
          )}

          {why && (
            <p className="m-0 mt-2.5 text-[12px]" style={{ color: 'var(--v2-text-muted)' }}>
              {why}
            </p>
          )}

          {handledNote && (
            <p
              className="m-0 mt-2 flex items-center gap-1.5 text-[12px]"
              style={{ color: 'var(--v2-text-muted)' }}
            >
              <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {handledNote}
            </p>
          )}
        </div>

        <div className="flex w-[268px] shrink-0 flex-col gap-2.5">
          {/* While a decline is being confirmed, the confirmation is the only
              thing in this column. See `confirmSlot`. */}
          {confirmSlot || handoff ? (
            /*
             * The confirmation replaces the choices, but NOT the doors: "Open
             * the client" has to be reachable whatever the card is doing,
             * asked for in those terms. So the links keep their own frame
             * here rather than disappearing with the stack.
             */
            <>
              {/*
                A HAND-OFF IS A SENTENCE, NOT A PANEL.

                It wore the same bordered box as a real confirmation, so a
                line of text sat in an empty control the size of the stack it
                replaced, with nothing in it to press. Drawn now as what it
                is: an arrow pointing down the card, the accent matching the
                band it points at, and no frame at all.
              */}
              {handoff && (
                <p
                  className="m-0 flex items-start gap-2.5 text-[12.5px]"
                  style={{ lineHeight: 1.55, color: 'var(--v2-text-secondary)' }}
                >
                  <span
                    aria-hidden="true"
                    className="mt-[1px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full"
                    style={{ background: 'color-mix(in srgb, var(--v2-primary) 18%, transparent)' }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-[11px] w-[11px]"
                      style={{ stroke: 'var(--v2-primary)', fill: 'none', strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' }}
                    >
                      <path d="M12 5v14M6 13l6 6 6-6" />
                    </svg>
                  </span>
                  <span>{handoff}</span>
                </p>
              )}
              {confirmSlot && (
                <div
                  className="flex flex-col gap-2 rounded-[10px] p-2.5"
                  style={{ border: '1px solid var(--v2-border)', background: 'var(--v2-bg)' }}
                >
                  {confirmSlot}
                </div>
              )}
              {links.length > 0 && (
                <div
                  className="overflow-hidden rounded-[11px]"
                  style={{ border: ROW_EDGE }}
                >
                  {/* `linkRows` carries a top border per row, which would
                      double the frame's own on the first one. */}
                  <div style={{ marginTop: -1 }}>{linkRows}</div>
                </div>
              )}
            </>
          ) : (
          /*
           * ═══════════════════════════════════════════════════════════════
           * ONE STACK OF ROWS — every choice the same shape, nothing floats.
           *
           * Chosen from three mockups ("Let's do option C"). What it fixes:
           * the column held a full-width filled button, two half-width
           * outlined boxes and two bare text links — five controls in four
           * different shapes and three widths, which is what read as
           * unprofessional however the individual weights were tuned.
           *
           * Now there is ONE object. The recommended answer is the filled
           * row at the top, the alternatives are rows beneath it, and the
           * two doors are quieter rows in the same frame. Each carries a
           * glyph and, where it applies, a hint of what pressing does, so
           * "this opens a box" stops being something you learn by pressing.
           *
           * The panel still opens BELOW the stack, outside this block, so an
           * open field never reflows the choices above it.
           * ═══════════════════════════════════════════════════════════════
           */
          <div
            className="overflow-hidden rounded-[11px] shadow-[0_1px_0_rgba(0,0,0,0.35)]"
            style={{ border: ROW_EDGE }}
          >
            {primaryLabel && onPrimary && (
              <button
                type="button"
                onClick={onPrimary}
                disabled={primaryBusy || primaryDone}
                /*
                 * `ap-primary-lift` owns the FILL, and for a better reason
                 * than any value I would pick: white on this account's brand
                 * orange is about 2.8:1, so the class moves the fill rather
                 * than the text — `color-mix(… 78%, #000)`, `!important` in
                 * dark mode. Its drop shadow is overridden to none because
                 * the stack around it casts the only shadow here.
                 */
                className="ap-primary-lift flex w-full items-center gap-2.5 px-3.5 py-3 text-start text-[13.5px] font-semibold transition-all hover:brightness-110 active:translate-y-px disabled:opacity-50"
                style={{
                  background: 'var(--v2-primary)',
                  color: '#fff',
                  border: 'none',
                  boxShadow: 'none',
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="h-[15px] w-[15px] shrink-0"
                  style={{ stroke: 'currentColor', fill: 'none', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' }}
                >
                  <path d={iconPath} />
                </svg>
                <span className="flex-1">
                  {primaryDone ? say(t, 'gaps.done', 'Done') : primaryLabel}
                </span>
                {/* Only worth saying where there is something to recommend it
                    OVER. On a card with one answer it is noise. */}
                {secondaries.length > 0 && !primaryDone && !primaryBusy && (
                  <span className="shrink-0 text-[11px]" style={{ opacity: 0.82 }}>
                    {say(t, 'gaps.card.recommended', 'recommended')}
                  </span>
                )}
              </button>
            )}

            {secondaries.map((s, i) => (
              <button
                key={s.label}
                type="button"
                onClick={() => togglePanel(i)}
                aria-expanded={panel === i}
                disabled={s.busy}
                aria-busy={s.busy || undefined}
                className="flex w-full items-center gap-2.5 px-3.5 py-[11px] text-start text-[12.5px] font-semibold transition-colors hover:brightness-125 disabled:cursor-default"
                style={{
                  background:
                    panel === i
                      ? 'color-mix(in srgb, var(--v2-border) 55%, transparent)'
                      : 'color-mix(in srgb, var(--v2-border) 28%, transparent)',
                  color: panel === i ? 'var(--v2-text-primary)' : 'var(--v2-text-secondary)',
                  border: 'none',
                  borderTop: ROW_EDGE,
                }}
              >
                {/* THE GLYPH BECOMES THE SPINNER, so the row keeps its shape
                    and the stack does not jump while something is running. */}
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className={`h-[15px] w-[15px] shrink-0${
                    s.busy ? ' animate-spin motion-reduce:animate-none' : ''
                  }`}
                  style={{
                    stroke: s.busy || panel === i ? 'var(--v2-primary)' : 'var(--v2-text-muted)',
                    fill: 'none',
                    strokeWidth: s.busy ? 2.4 : 2.2,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                  }}
                >
                  <path d={s.busy ? SPINNER : SECONDARY_ICON[s.kind] ?? SECONDARY_ICON.confirm} />
                </svg>
                <span className="flex-1">{s.label}</span>
                {/* WHAT PRESSING DOES, from the panel's own kind — so all
                    twenty card types get an honest hint without a line of
                    copy each. While the row is working it says so instead:
                    a hint about a press that has already happened is the
                    wrong thing to be reading. */}
                <span className="shrink-0 text-[11px]" style={{ color: 'var(--v2-text-muted)' }}>
                  {s.busy
                    ? say(t, 'gaps.card.hint.working', 'working…')
                    : say(t, PANEL_HINT[s.kind][0], PANEL_HINT[s.kind][1])}
                </span>
              </button>
            ))}

            {/* THE DOORS, in the same frame but visibly a tier down: they go
                somewhere, they do not decide anything. */}
            {linkRows}
          </div>
          )}

          {/*
            * ─────────────────────────────────────────────────────────────────
            * THE PANEL BELONGS TO THE ROW THAT OPENED IT.
            *
            * It still sits below the stack rather than inside it, which is
            * deliberate (see the stack's note: an open field must not reflow
            * the choices above it). But it was drawn as an unrelated box with
            * a fainter edge than the stack's, so the two read as separate
            * objects — and inside it a lone sentence sat above a filled
            * button on its own line, the floating-control shape the stack
            * exists to get rid of. Reported 2026-12-13: "the confirmation
            * looks a bit messy."
            *
            * So: the stack's own edge, plus an accent down the leading side
            * tying it to the choice above. And a `confirm` has nothing to
            * fill in, so its sentence and its button share one line, the
            * sentence taking the room. The kinds with a FIELD keep the
            * column — a textarea beside a button is a cramped textarea.
            * ─────────────────────────────────────────────────────────────────
            */}
          {open && (
            <div
              className={`flex rounded-[11px] p-2.5 ${
                open.kind === 'confirm' ? 'items-center gap-3' : 'flex-col gap-2'
              }`}
              style={{
                border: ROW_EDGE,
                borderInlineStartWidth: '2px',
                borderInlineStartColor: 'var(--v2-primary)',
                background: 'var(--v2-bg)',
              }}
            >
              {open.kind === 'confirm' ? (
                <p
                  className="m-0 flex-1 text-[11.5px]"
                  style={{ lineHeight: 1.55, color: 'var(--v2-text-secondary)' }}
                >
                  {open.note}
                </p>
              ) : open.kind === 'message' ? (
                <label>
                  <span className="mb-1.5 block text-[11.5px]" style={{ color: 'var(--v2-text-muted)' }}>
                    {open.note}
                  </span>
                  <textarea
                    rows={2}
                    value={panelValue}
                    onChange={event => setPanelValue(event.target.value)}
                    className="w-full resize-none rounded-[7px] px-2.5 py-2 text-[12.5px]"
                    style={{
                      border: '1px solid var(--v2-border)',
                      background: 'var(--v2-surface)',
                      color: 'var(--v2-text-primary)',
                      lineHeight: 1.55,
                    }}
                  />
                </label>
              ) : (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11.5px]" style={{ color: 'var(--v2-text-muted)' }}>
                    {open.note}
                  </span>
                  <input
                    type={open.kind === 'amount' ? 'number' : 'date'}
                    /* `any` for money, so the browser's arrows move by whole
                       units rather than by cents — the same reasoning the
                       client's own refund form records. */
                    step={open.kind === 'amount' ? 'any' : undefined}
                    value={panelValue}
                    onChange={event => setPanelValue(event.target.value)}
                    className="h-8 rounded-[7px] px-2.5 text-[13px]"
                    style={{
                      border: '1px solid var(--v2-border)',
                      background: 'var(--v2-surface)',
                      color: 'var(--v2-text-primary)',
                    }}
                  />
                </label>
              )}

              {/* On the sentence's line for a `confirm`, under the field for
                  everything else. `shrink-0` so a long sentence squeezes
                  itself rather than the button's own words. */}
              <button
                type="button"
                onClick={() => open.onCommit?.(panelValue)}
                className={`ap-primary-lift rounded-[7px] px-3 py-2 text-[12px] font-semibold transition-all hover:brightness-110 active:scale-[0.98] ${
                  open.kind === 'confirm' ? 'shrink-0' : 'self-start'
                }`}
                style={{ background: 'var(--v2-primary)', color: '#fff', border: 'none' }}
              >
                {open.commit}
              </button>
            </div>
          )}

          {refusal && (
            <p
              role="alert"
              className="m-0 rounded-[10px] px-3 py-2.5 text-[12.5px]"
              style={{
                lineHeight: 1.5,
                color: 'var(--v2-text-primary)',
                background: 'rgba(245,158,11,0.10)',
                border: '1px solid rgba(245,158,11,0.55)',
              }}
            >
              {refusal}
            </p>
          )}
        </div>
      </div>

      {/* ── THE WAY IN ─────────────────────────────────────────────────
          One press for everything band 2 does not already say. Hidden while a
          confirmation is open, so the message being confirmed cannot be shut
          away behind it. */}
      {!confirmSlot && (
        <button
          type="button"
          onClick={toggleDetail}
          aria-expanded={showDetail}
          className="flex w-full items-center justify-between px-5 py-2.5 text-[12px] font-semibold transition-colors hover:brightness-110"
          style={{
            borderTop: '1px solid var(--v2-border)',
            background: 'transparent',
            color: 'var(--v2-text-secondary)',
          }}
        >
          {showDetail
            ? say(t, 'gaps.card.hide_detail', 'Hide the detail')
            : say(t, 'gaps.card.show_detail', 'The money, what the agent thinks, and your reply')}
          <span aria-hidden="true" style={{ transform: showDetail ? 'rotate(180deg)' : 'none' }}>
            ⌄
          </span>
        </button>
      )}

      {/* ── 3 · EVIDENCE ──────────────────────────────────────────────── */}
      {showDetail && (
      <div className="flex flex-wrap" style={{ borderTop: '1px solid var(--v2-border)' }}>
        {/* `min-w-0` below `sm`: a 280px floor plus `px-5` cannot fit a 320px
            phone, and a flex item that will not shrink pushes the card wider
            than the screen instead of wrapping. The floor still applies from
            `sm` up, where it is what keeps the two halves side by side. */}
        <div className="flex min-w-0 flex-1 flex-col gap-3 px-5 py-4 sm:min-w-[280px]">
          <Band>{factsTitle}</Band>
          <div className="flex flex-col gap-2.5">
            {/*
                STACKED ON A PHONE, SIDE BY SIDE WHERE THERE IS ROOM.

                The label column was a flat 128px. Inside `px-5` on a 390px
                screen that leaves barely 200px for the value, so a fact like
                "billed, not paid yet · 74.99 ILS, 7 Nov" wrapped into a ragged
                column — and in Hebrew, where labels are longer, worse. Below
                `sm` the label sits above its value at full width instead.

                `bdi` on each part, which is what `MoneyDetailDrawer`'s own Fact
                row does: it isolates the value from the label and from the note
                so a figure cannot reorder itself into the text beside it. The
                parts WITHIN a note are isolated at the source — see `isolate`
                in `needsYouPresenter`.
              */}
            {facts.map(fact => (
              <div
                key={fact.label}
                className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3.5"
              >
                <span
                  className="shrink-0 text-[12px] sm:w-[128px]"
                  style={{ color: 'var(--v2-text-muted)' }}
                >
                  {fact.label}
                </span>
                <span className="min-w-0 flex-1 text-[13px]" style={{ color: 'var(--v2-text-primary)' }}>
                  <bdi>{fact.value}</bdi>
                  {fact.note && (
                    <span style={{ color: 'var(--v2-text-muted)' }}>
                      {' '}
                      <bdi>{fact.note}</bdi>
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
          {story && (
            <p className="m-0 mt-0.5 text-[11.5px]" style={{ color: 'var(--v2-text-muted)' }}>
              {story}
            </p>
          )}
        </div>

        {/* Only where an agent actually ran. Most gap types have no opinion to
            show, and an empty half with a heading over it reads as a failure. */}
        {verdict && (
          <div
            /* Full width on a phone, a fixed column beside the facts above
               `sm`. At a flat 352px with `shrink-0` it was wider than a 360px
               screen on its own, so the agent's note set the card's width and
               the whole row scrolled sideways. */
            className="flex w-full shrink-0 flex-col gap-2.5 px-5 py-4 sm:w-[352px]"
            style={{ borderInlineStart: '1px solid var(--v2-border)' }}
          >
            <Band>{say(t, 'gaps.card.agent', 'What the agent thinks')}</Band>
            <p
              className="m-0 text-[13.5px] font-semibold"
              style={{ lineHeight: 1.5, color: 'var(--v2-text-primary)' }}
            >
              {verdict}
            </p>
            {because && (
              <p className="m-0 text-[12.5px]" style={{ lineHeight: 1.7, color: 'var(--v2-text-secondary)' }}>
                {because}
              </p>
            )}
            <span className="flex-1" />
            {/*
              ── THE ROBOT NOTE ────────────────────────────────────────────
              A standing note that an agent can take this kind of work over,
              shown whatever state the chaser is in. Asked for in those terms:
              short, with a robot, and doing some work for the look of the
              card — the agent column was a heading and two paragraphs of
              running text, and this gives the eye somewhere to stop.

              DELIBERATELY NOT A BUTTON. "Do not offer it" — it tells the
              owner the capability exists; switching it on happens where
              agents are managed.
            */}
            {agentHint && (
              <p
                className="m-0 flex items-start gap-2 rounded-[10px] px-2.5 py-2 text-[11.5px]"
                style={{
                  lineHeight: 1.5,
                  color: 'var(--v2-text-secondary)',
                  background: 'var(--v2-bg)',
                  border: '1px solid var(--v2-border)',
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="mt-[1px] h-[14px] w-[14px] shrink-0"
                  style={{
                    stroke: 'var(--v2-primary)',
                    fill: 'none',
                    strokeWidth: 1.8,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                  }}
                >
                  {/* Head, antenna, eyes, mouth — drawn rather than taken from
                      `CARD_ICON`, whose entries are all single paths and none
                      of which is a robot. */}
                  <rect x="4" y="8.5" width="16" height="11" rx="3.5" />
                  <path d="M12 8.5V5.5" />
                  <circle cx="12" cy="4.2" r="1.3" />
                  <circle cx="9.2" cy="13" r="1" style={{ fill: 'var(--v2-primary)', stroke: 'none' }} />
                  <circle cx="14.8" cy="13" r="1" style={{ fill: 'var(--v2-primary)', stroke: 'none' }} />
                  <path d="M9.5 16.4h5" />
                </svg>
                <span>{agentHint}</span>
              </p>
            )}
            <p className="m-0 text-[11px]" style={{ lineHeight: 1.5, color: 'var(--v2-text-muted)' }}>
              {say(t, 'gaps.card.advises', 'It advises. No money moves and nothing is sent until you press something.')}
            </p>
          </div>
        )}
      </div>

      )}

      {/* ── 4 · REPLY ─────────────────────────────────────────────────── */}
      {showReply && (replySlot || nothingToSend) && (
        /*
         * ── THE LIVE STEP ───────────────────────────────────────────────
         * After a decision is taken the work moves to the other end of the
         * card, and nothing said so: the owner pressed Decline up in the
         * stack and the message waiting to be sent looked exactly as it had
         * a moment before.
         *
         * `replyAccent` paints this band as the place to look — an accent
         * rule across the top, a tinted ground and the label in the accent
         * colour. Colour alone would not be enough to carry it, so the band
         * also says what is being sent (`replyTitle`) and the confirmation
         * sits inside it.
         */
        <div
          id={replyId}
          className="px-5 pb-5 pt-4 transition-colors"
          style={{
            borderTop: replyAccent
              ? '2px solid var(--v2-primary)'
              : '1px solid var(--v2-border)',
            background: replyAccent
              ? 'color-mix(in srgb, var(--v2-primary) 7%, var(--v2-bg))'
              : 'var(--v2-bg)',
          }}
        >
          <div className="mb-2.5 flex items-center justify-between gap-3.5">
            <span
              className="text-[10.5px] font-bold uppercase"
              style={{
                letterSpacing: '0.09em',
                color: replyAccent ? 'var(--v2-primary)' : 'var(--v2-text-muted)',
              }}
            >
              {replySlot
                ? replyTitle ?? say(t, 'gaps.card.reply', 'Your reply')
                : say(t, 'gaps.card.no_reply', 'Nothing to send')}
            </span>
          </div>

          {replySlot ?? (
            <p className="m-0 text-[12.5px]" style={{ lineHeight: 1.65, color: 'var(--v2-text-secondary)' }}>
              {nothingToSend}
            </p>
          )}
          {replySlot && replyHint && (
            <p className="m-0 mt-3 text-[11px]" style={{ color: 'var(--v2-text-muted)' }}>
              {replyHint}
            </p>
          )}
        </div>
      )}

      {/* ── 5 · WHO THIS PERSON IS ────────────────────────────────────────
          INSIDE the card, on the owner's instruction: "this 13 refunds
          before this · 28 bookings with you need to be inside the card not
          like the mockup", where it sat outside the border as a caption.

          Always visible, never behind the disclosure. It is the context for
          the decision above it, so folding the detail must not take it away:
          whether to return money to someone who has booked twenty-eight
          times is a different question from whether to return it to someone
          who booked once. */}
      {history && history.length > 0 && (
        <div
          className="px-5 py-2.5"
          style={{ borderTop: '1px solid var(--v2-border)', background: 'var(--v2-bg)' }}
        >
          <p
            className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]"
            style={{ color: 'var(--v2-text-muted)' }}
          >
            {history.map((part, i) => (
              <span key={part} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true">·</span>}
                {part}
              </span>
            ))}
          </p>
        </div>
      )}
    </div>
  );
}

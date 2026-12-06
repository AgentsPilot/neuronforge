'use client';

/**
 * ProposalBuilderModal
 *
 * Where the owner answers a quote request.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS DELIBERATELY IS NOT
 *
 * It is not a quoting tool. There are no line items, no unit prices, no
 * quantities and no cost breakdown — because the moment a proposal holds a
 * breakdown, this product owes the user a catalogue, a markup model and a
 * margin report, and becomes the project-management tool it is not trying to
 * be.
 *
 * What a small business actually needs to send is one number and a paragraph
 * explaining it, plus how that number is paid. So the owner types the total
 * they already worked out elsewhere, describes the work in their own words, and
 * splits the money into stages.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The split is the one place with a hard rule: percentages must sum to exactly
 * 100. A proposal that adds up to 90% is a client agreeing to pay less than the
 * total they were shown, and the difference is only discovered when the last
 * invoice is short. So sending is blocked, and the shortfall is named.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProposalItemsEditor } from '@/components/crm/contact-drawer/proposal-builder/ProposalItemsEditor';
import {
  rebaseItemDates,
  reuseItems,
  totalOf,
  type ProposalContent,
  type ProposalItem,
  type ProposalTax,
} from '@/lib/business-os/proposals/proposalContent';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  PAYMENT_TERMS_PRESETS,
  DEFAULT_PAYMENT_TERMS_DAYS,
} from '@/lib/payments/paymentTerms';
import { FileText, Loader2, Paperclip, Plus, Send, Trash2, AlertTriangle, X, CalendarClock } from 'lucide-react';
import { createLogger } from '@/lib/logger';
import { useLanguage } from '@/lib/business-os/LanguageContext';
/* A leaf with no imports of its own — see the module for why the list cannot be
   taken from `ContactDocumentService`, which is where it used to live. */
import { ATTACHABLE_DOCUMENT_TYPES, ATTACHABLE_ACCEPT } from '@/lib/crm/attachableDocumentTypes';
import {
  windowsForDate,
  hasAnyAvailability,
  type TimeOffEntry,
} from '@/lib/scheduling/availabilityWindows';
import { closedDayVerdict } from '@/lib/scheduling/closedDay';
import { DocumentPreviewBody } from './DocumentPreviewBody';
import {
  recurringLocalInputs,
  cadenceOf,
  MAX_OCCURRENCES,
  type Cadence,
} from '@/lib/scheduling/recurrence';
import {
  toBusinessLocalInput,
  fromBusinessLocalInput,
  shiftBusinessDateKey,
  businessDateKey,
  safeTimezone,
} from '@/lib/scheduling/businessTime';

const logger = createLogger({ module: 'ProposalBuilderModal' });

/** Mirrors `PaymentShape` in ProposalRepository. */
type ShapeKind = 'single' | 'installments' | 'milestones';

/**
 * How a PACKAGE is paid for — the only two answers that mean anything about a
 * block of meetings.
 *
 * `upfront` is today's single payment: one invoice, and the meetings are held
 * `pending` until it clears. `per_session` is a milestone plan whose stages ARE
 * the meetings: nothing due on approval, each meeting billed when it is marked
 * held. Neither is a new payment shape — see `PackageSessions.bill_per_session`.
 */
type PackagePay = 'upfront' | 'per_session';

/**
 * The scheduling teal, as the calendar and the service editor already use it.
 *
 * Borrowed deliberately rather than picked: everything in this product that
 * occupies an hour is this colour, so the package block reads as the diary half
 * of the quote at a glance. The money beside it keeps the dialog's own neutral.
 */
const MEETINGS_COLOR = '#14B8A6';

/**
 * The mark that a field cannot be left empty.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * One component rather than the same span written four times, so every required
 * field in this dialog is marked identically and a fifth cannot drift.
 *
 * `aria-hidden`, because an asterisk read aloud is the word "asterisk". What a
 * screen reader should announce is `required` on the input, which is where that
 * fact belongs; this is the sighted half of the same statement.
 *
 * WHICH fields carry it is decided by `canSend`, not by taste: the title and
 * the total always, the expiry since it became mandatory, and the stage names
 * only for a milestone split, which is the only shape that has any. The
 * document and the package dates are gates on their own toggles rather than
 * fields, so they are left to the messages those sections already show.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function RequiredMark() {
  return (
    <span className="text-red-500 ms-0.5" aria-hidden="true">
      *
    </span>
  );
}

interface Stage {
  label: string;
  /** Held as a string so a half-typed "1" is not read as 1%. */
  percent: string;
}

interface ProposalBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  contactId: string;
  contactName: string;
  /** The service they asked about, when the request named one. */
  serviceId?: string | null;
  /** The booking this quote answers. Ties it to one request, not to the service. */
  bookingId?: string | null;
  /** Pre-fills the title — usually the service name from the request. */
  defaultTitle?: string;
  currency?: string;
  /** A previous proposal this one replaces, after a decline. */
  supersedesId?: string | null;
  /**
   * That proposal's contents, to open on.
   *
   * A revision is almost never a rewrite — it is the same work at a different
   * price, or the same price paid differently. Starting from blank means
   * retyping a paragraph and a payment schedule to change one number, which is
   * how an owner decides not to re-quote at all.
   */
  basedOn?: {
    title: string;
    description: string | null;
    total: number;
    /**
     * That version's breakdown, carried into the revision.
     *
     * A revision that loses the document the client just read is worse than no
     * builder at all: the owner is answering ONE objection, and retyping six
     * items to change a price is how they decide not to re-quote.
     */
    content?: ProposalContent | null;
    /**
     * Why the client said no — already passed to this dialog today.
     *
     * Used to decide what the builder puts in FRONT of the owner. They are
     * answering a specific objection, and the dialog already knows which.
     */
    decline_reason?: string | null;
    /**
     * Where this version stands, which decides whether it may be revised.
     *
     * Absent on a caller that does not know, which reads as "not revisable" —
     * the safe answer for a button that can create a second quote for one job.
     */
    status?: string;
    /*
     * Carried into a revision, like the title and the description.
     *
     * A client who negotiated 60 days does not expect them to silently reset
     * to the business default because the price changed.
     */
    payment_terms_days?: number | null;
    /**
     * What this version said, for READING IT BACK.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * The drawer passes a whole `DrawerProposal` here, and that object has
     * carried `valid_until` all along — this type simply never declared it, so
     * TypeScript discarded it at the boundary. Opening an accepted or declined
     * quote therefore showed an empty expiry for a quote that certainly had one.
     *
     * Only read-only mode fills the field from it. A REVISION still opens with
     * it blank, and that is deliberate: by the time anyone is revising, the old
     * date is in the past, and inheriting it silently would send a quote that
     * expired before it arrived.
     * ─────────────────────────────────────────────────────────────────────────
     */
    valid_until?: string | null;
    payment_shape: {
      kind: 'single' | 'installments' | 'milestones';
      count?: number;
      frequency?: 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
      stages?: Array<{ label: string; percent: number }>;
    };
    /**
     * The meetings that version sold, for a package.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * WITHOUT IT A REVISION STOPPED BEING A PACKAGE.
     *
     * A per-session package's `payment_shape` is `milestones` with its stages
     * labelled "Meeting 1"…"Meeting 6" — so a revision inherited six WORK
     * PHASES called Meeting 1 to 6, the Package switch was off, and the six
     * dates were gone. The owner then re-quoted a block of sessions as a staged
     * job, which is a different offer.
     * ─────────────────────────────────────────────────────────────────────────
     */
    sessions?: {
      dates: string[];
      duration_minutes: number;
      bill_per_session?: boolean;
    } | null;
    /**
     * The package this version already created, once it was accepted.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * WITHOUT IT A QUOTE CLASHED WITH ITSELF.
     *
     * Opening an accepted package — `onViewProposal`, which passes the version
     * to open on — flagged every one of its own meetings as an hour already
     * sold. Which is true, and useless: the booking holding the hour IS this
     * quote's. The owner is told their own diary is a conflict, on a screen
     * they cannot even edit.
     *
     * The container's sessions are its children, so one id excludes the whole
     * series.
     * ─────────────────────────────────────────────────────────────────────────
     */
    package_booking_id?: string | null;
  } | null;
  /**
   * Show the quote as it was sent, with nothing editable.
   *
   * There was no way for an owner to READ a quote they had already sent. The
   * drawer showed the amount and the status, the version strip showed the
   * history, and the words themselves — the description, the payment shape, the
   * terms — existed only on the client's copy. An owner taking a phone call about
   * a quote had to ask the client what it said.
   *
   * Reuses this dialog rather than adding a viewer: `basedOn` already carries
   * every field, because a revision opens on the previous version. The same data,
   * the same layout, minus the ability to change it.
   */
  readOnly?: boolean;
  /** Their reason for declining, so the owner can revise against it. */
  declineReason?: string | null;
  declineNote?: string | null;
  onSent: () => void;
  /**
   * The meeting has passed and nobody has said what happened.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THIS IS AN OFFER AND NOT A GATE
   *
   * Pricing a job normally means the consultation happened — but owners quote
   * from the van and rarely tick the appointment first. `bookingStatus` records
   * that as "the ordinary state of a past meeting, not an error".
   *
   * So the quote is never blocked on the tick. Closing the meeting rides along
   * with the thing the owner came to do: one press, both facts. The failure
   * modes are not comparable — a quote stopped by bookkeeping can cost the job,
   * a meeting marked an hour late costs a slightly stale figure.
   *
   * Only safe because `complete()` no longer writes `status`: marking held
   * closes the MEETING, not the work, so a job can still be quoted and paid
   * after it.
   */
  offerMarkHeld?: boolean;
  /** Records it. Called only when the owner leaves the tick on. */
  onMarkHeld?: () => Promise<void> | void;
  t: (key: string) => string;
  isRTL?: boolean;
}

/** The stage sets an owner reaches for, before they start editing. */
const PRESETS: Record<string, Array<{ labelKey: string; percent: number }>> = {
  deposit_balance: [
    { labelKey: 'proposal.stage.deposit', percent: 50 },
    { labelKey: 'proposal.stage.on_completion', percent: 50 },
  ],
  thirds: [
    { labelKey: 'proposal.stage.on_signing', percent: 30 },
    { labelKey: 'proposal.stage.midway', percent: 40 },
    { labelKey: 'proposal.stage.on_completion', percent: 30 },
  ],
};

export function ProposalBuilderModal({
  isOpen,
  onClose,
  contactId,
  contactName,
  serviceId = null,
  bookingId = null,
  defaultTitle = '',
  currency = 'USD',
  supersedesId = null,
  basedOn = null,
  readOnly = false,
  declineReason = null,
  declineNote = null,
  onSent,
  offerMarkHeld = false,
  onMarkHeld,
  t,
  isRTL = false,
}: ProposalBuilderModalProps) {
  /*
   * The business's clock, for a package's meeting times.
   *
   * `t` arrives as a prop here — this dialog is rendered by a drawer that
   * already has it — so only the zone is taken from the context. Every date
   * the owner types below is the hour the CLIENT turns up at, which is the
   * business's and not the browser's.
   */
  const { timezone } = useLanguage();

  /*
   * Which versions a revision may replace.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The same list `ProposalRepository.markSuperseded` will act on, mirrored here
   * on purpose: if the button offers a revision the data layer would refuse to
   * retire, the old quote keeps accepting alongside the new one.
   *
   * ACCEPTED IS ABSENT, and that is the whole point. Acceptance already raised
   * an invoice, created a payment plan and its stages, and froze the snapshot
   * that settles a dispute. Revising it left both quotes live, so a client who
   * accepted the second got a second invoice and a second plan for one job.
   * Changing an accepted quote is not an edit; it is cancelling a deal and
   * striking a new one, which is not this button.
   * ───────────────────────────────────────────────────────────────────────────
   */

  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState('');
  const [total, setTotal] = useState('');
  const [validUntil, setValidUntil] = useState('');
  /*
   * Today in the OWNER's calendar, not in UTC.
   *
   * `toISOString().slice(0,10)` is the obvious one-liner and is wrong here: it
   * is the UTC day, so west of Greenwich it names yesterday for most of the
   * working day and would refuse the owner's own today.
   */
  const localToday = () => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  };
  const [kind, setKind] = useState<ShapeKind>('single');
  const [stages, setStages] = useState<Stage[]>([]);
  const [installmentCount, setInstallmentCount] = useState(3);
  /*
   * How long the client gets to pay, agreed on THIS quote.
   *
   * `null` means the business default — which is what most quotes mean, and
   * what every quote meant before this existed. Applies to all three shapes:
   * a single payment, each instalment, and each milestone as it is billed.
   */
  const [termsDays, setTermsDays] = useState<number | null>(null);
  /**
   * Whether the owner has answered the terms question themselves.
   *
   * Choosing `מראש` for a package moves the terms to "due on receipt", because
   * "up front" and "pay in 60 days" are opposite instructions. That is a
   * DEFAULT, not a rule: once the owner has touched the control, nothing moves
   * it again — a figure the screen keeps overwriting is worse than a wrong one.
   */
  const [termsTouched, setTermsTouched] = useState(false);
  const [defaultTermsDays, setDefaultTermsDays] = useState(DEFAULT_PAYMENT_TERMS_DAYS);
  const [frequency, setFrequency] = useState<'weekly' | 'biweekly' | 'monthly' | 'quarterly'>(
    'monthly'
  );

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A PACKAGE: several meetings sold as one purchase.
   *
   * Six coaching sessions, a course of four treatments, ten lessons. The dates
   * are EXPLICIT, never a repeat rule: a rule has to be expanded somewhere, and
   * expanding it needs clash detection, time off, DST-correct stepping and a
   * preview before the owner can trust what they are sending — whereas six
   * dates cost six date pickers. The dates are also what was AGREED, which is
   * what a dispute needs to read.
   *
   * Each entry is a `datetime-local` string on the BUSINESS's clock, the same
   * form the booking dialog uses, so what the owner types is the hour the
   * client turns up at wherever the owner happens to be sitting.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [isPackage, setIsPackage] = useState(false);
  const [packagePay, setPackagePay] = useState<PackagePay>('upfront');
  /*
   * THE PATTERN, which is how the owner describes a block of twelve.
   *
   * Three controls — when the first one is, how often, how many — and the list
   * below is generated from them. Typing twelve dates by hand is not a feature;
   * what the owner needs afterwards is to move the one that falls on a holiday,
   * which is why every generated date stays editable.
   */
  const [firstSession, setFirstSession] = useState('');
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [sessionCount, setSessionCount] = useState(6);
  /** The dates themselves: generated, then edited. This is what gets stored. */
  const [sessionDates, setSessionDates] = useState<string[]>([]);

  /* The ends of the series, and the key the busy list is stamped with.
     Declared here beside `sessionDates` because `sessionProblems` below reads
     the key, and these are nothing but a read of that state. */
  const seriesFrom = sessionDates[0] ?? '';
  const seriesTo = sessionDates[sessionDates.length - 1] ?? '';

  /* What the busy list would have to describe to be about these dates. */
  const seriesKey = isPackage && seriesFrom && seriesTo ? `${seriesFrom}|${seriesTo}` : null;
  const [sessionMinutes, setSessionMinutes] = useState<number>(60);
  /**
   * Whether the length came from the version being revised.
   *
   * The service's own duration is a DEFAULT for a new package. On a revision
   * the length is part of what was agreed — 50 minutes where the service now
   * says 60 — and the service fetch below resolved a moment later and quietly
   * overwrote it.
   */
  const [minutesFromQuote, setMinutesFromQuote] = useState(false);
  /** The closed days and short days, so a bad date is named where it is shown. */
  const [timeOff, setTimeOff] = useState<TimeOffEntry[]>([]);
  /**
   * The service's weekly hours, and the hours already taken.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A quote is not the owner's own booking dialog. There, an hour outside the
   * usual pattern is unremarkable — owners see a client at 7am all the time —
   * and a clash is refused at the write with a good error.
   *
   * Here the dates go to a CLIENT, who approves them, and acceptance then
   * creates what it can and SKIPS what it cannot: a clashing date becomes a
   * meeting that quietly is not there. So all three are worth saying before the
   * quote is sent: the day is closed, the hour is outside the service's hours,
   * or something is already booked in it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [serviceHours, setServiceHours] = useState<unknown>(null);
  const [takenSlots, setTakenSlots] = useState<Array<{ start: string; end: string }>>([]);
  /**
   * WHICH RANGE the slots above describe.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Picking the first meeting regenerates the whole series, so the dates change
   * before the busy list for them has been asked for. `takenSlots` still held
   * the PREVIOUS range, and the clash test ran against it immediately — against
   * hours that have nothing to do with the dates now on screen. It found no
   * overlap, naturally, and the dialog reported every date free. The real
   * warnings appeared a round trip later, so an owner who picked a date and
   * read the list at once saw nothing: the "does not always alert" report.
   *
   * Stamping the range the answer belongs to makes the mismatch visible, so a
   * verdict is only ever drawn from slots fetched for the dates being judged.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [takenRange, setTakenRange] = useState<string | null>(null);

  /*
   * The proposal document.
   *
   * Optional by design — a ₪400 job needs a number and a sentence, not a PDF —
   * but for anything substantial the document IS the offer: scope, exclusions,
   * terms. The toggle exists so attaching one is a deliberate act rather than
   * an empty field every owner scrolls past.
   */
  const [attachDocument, setAttachDocument] = useState(false);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE OPTIONAL BREAKDOWN — JSON on the row, not a file.
   *
   * Off by default, which is the whole compatibility story: an owner who never
   * turns it on writes exactly the quote this dialog has always written, and
   * `total` is the number they typed.
   *
   * Turned on, the items produce that number instead. Nothing downstream
   * changes — `totalNumber`, the stage previews, the send gate and the payload
   * all read `total`, and never learn where the figure came from.
   *
   * `docItems` is kept even while the toggle is off, so an owner comparing the
   * two shapes does not lose work they have already typed. Only the ON state
   * is sent.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [useDocument, setUseDocument] = useState(false);
  const [docItems, setDocItems] = useState<ProposalItem[]>([]);
  /*
   * Copied from the business profile, exactly as the server copies it onto the
   * row. Held so the editor's running total matches the figure the route will
   * recompute — if these two disagreed, Send would be refused with a sum the
   * owner could see was right.
   */
  const [docTax, setDocTax] = useState<ProposalTax>({ rate: 0, label: '', inclusive: true });

  /*
   * Ask the client to sign.
   *
   * NOT part of the breakdown and not scoped to one job: it records consent to
   * terms, and a client buying ten meetings agrees to terms exactly as one
   * buying a renovation does. Off by default, so every existing quote and
   * every owner who does not want it keeps today's one-tap approval.
   */
  const [requiresSignature, setRequiresSignature] = useState(false);

  /*
   * Accepted documents this owner can start from.
   *
   * Fetched when the BUILDER opens — never on the dialog, the drawer or the
   * booking tab. An owner who never opens it pays nothing for this.
   */
  const [reusable, setReusable] = useState<
    Array<{
      id: string;
      title: string;
      itemCount: number;
      subtotal: number;
      acceptedAt: string | null;
      /** Accepted, or only sent so far. Absent from an older server: accepted. */
      accepted?: boolean;
      sameService: boolean;
      content: ProposalContent;
    }>
  >([]);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /** Big enough for a real proposal, small enough to survive an inbox. */
  const MAX_FILE_MB = 10;

  /*
   * A local preview of the file about to be sent.
   *
   * `URL.createObjectURL` rather than an upload-then-fetch: the point is to
   * check you attached the RIGHT document before it reaches a client, and that
   * check is worthless if it only becomes possible after sending.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * CREATED AND REVOKED IN THE SAME EFFECT, deliberately.
   *
   * The obvious shape — `useMemo` to create, an effect to revoke — is broken in
   * development. StrictMode runs effects twice: mount, cleanup, mount. The
   * cleanup revoked the URL, and the memo did not re-run because `file` had not
   * changed, so the preview pointed at a URL the browser had already released
   * and the panel rendered blank.
   *
   * Pairing them means each run creates its own URL and revokes the one it
   * created, which is correct under StrictMode and in production alike.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);

    // Object URLs are held by the document until revoked; a modal opened twenty
    // times would otherwise pin twenty files in memory.
    return () => URL.revokeObjectURL(url);
  }, [file]);


  /*
   * What the form opens on.
   *
   * A REVISION opens on the quote it replaces. A new quote opens blank —
   * reopening for a different client must never inherit the last one's numbers,
   * which is what this effect originally existed to prevent.
   *
   * `validUntil` is deliberately NOT carried over: the old date is in the past
   * by the time anyone is revising, and silently reusing it would send a quote
   * that expired before it arrived.
   */
  useEffect(() => {
    if (!isOpen) return;

    if (basedOn) {
      setTitle(basedOn.title);
      setDescription(basedOn.description ?? '');
      setTotal(String(basedOn.total));

      /*
       * THE DOCUMENT COMES WITH IT, re-dated.
       *
       * Every date in the version being revised has passed by the time anyone
       * is revising it, so the spacing is kept and the start moved to today —
       * see `rebaseItemDates`. Fresh ids, because the source's belong to the
       * source.
       *
       * Read-only mode gets it too: this dialog is also the viewer, and
       * reading a quote back must show what was actually sent.
       */
      if (basedOn.content?.items?.length) {
        setUseDocument(true);
        setDocItems(
          rebaseItemDates(
            reuseItems(basedOn.content.items, () => `it_${Date.now().toString(36)}_${Math.round(Math.random() * 1e6)}`),
            readOnly ? (basedOn.content.items[0]?.date ?? localToday()) : localToday()
          )
        );
        if (basedOn.content.tax) setDocTax(basedOn.content.tax);
      }

      /*
       * THE EXPIRY, WHEN READING A QUOTE BACK — AND ONLY THEN.
       *
       * This dialog is both the builder and the viewer, and the two want
       * opposite things from this field:
       *
       *   reading back   show what the quote SAID. Opening an accepted or
       *                  declined version with an empty expiry claims it never
       *                  had one, and that date is part of what the client
       *                  agreed to.
       *
       *   revising       leave it blank. The old date is in the past by the
       *                  time anyone is revising, and inheriting it silently
       *                  sends a quote that expired before it arrived.
       *
       * The blank was written for the second case and applied to both.
       */
      setValidUntil(readOnly ? basedOn.valid_until?.slice(0, 10) ?? '' : '');

      /*
       * A REVISION OF A PACKAGE IS STILL A PACKAGE.
       *
       * Read from `sessions` and not from the payment shape: a per-session
       * package IS a milestone plan underneath, so inheriting the shape alone
       * reopened six meetings as six phases of work.
       *
       * The dates come back as the owner typed them — converted from the stored
       * instants onto the business's clock — because a revision is almost never
       * a re-plan: it is the same block at a different price. Any date now in
       * the past is marked in red and blocks sending, which is what should
       * happen to a quote being revised weeks later.
       */
      const previousSessions = basedOn.sessions;

      if (previousSessions?.dates?.length) {
        const locals = previousSessions.dates
          .map(iso => new Date(iso))
          .filter(at => !Number.isNaN(at.getTime()))
          .map(at => toBusinessLocalInput(at, packageZone));

        setIsPackage(true);
        setPackagePay(previousSessions.bill_per_session ? 'per_session' : 'upfront');
        setSessionDates(locals);
        setFirstSession(locals[0] ?? '');
        setSessionCount(locals.length || 1);
        setSessionMinutes(previousSessions.duration_minutes || 60);
        setMinutesFromQuote(Boolean(previousSessions.duration_minutes));
        /*
         * And the rhythm those dates were spaced at, read back from the dates
         * themselves — see `cadenceOf`. Nothing else records it, so a
         * fortnightly package reopened under a chip reading "every week", and
         * touching the first date or the count would then re-space the whole
         * series to weekly. A series nobody can name is left on the default.
         */
        setCadence(cadenceOf(locals.map(local => local.slice(0, 10))) ?? 'weekly');
        /*
         * The job-shape state stays untouched: for a package it is derived from
         * `packagePay` at send, and leaving the stage rows of "Meeting 1…6"
         * behind would put them back on screen the moment the switch is turned
         * off.
         */
        setKind('single');
        setStages([]);
      } else {
        setIsPackage(false);
        setSessionDates([]);
        setFirstSession('');
        setMinutesFromQuote(false);
        setKind(basedOn.payment_shape?.kind ?? 'single');
        setStages(
          basedOn.payment_shape?.stages?.map(s => ({
            label: s.label,
            percent: String(s.percent),
          })) ?? []
        );
      }

      setInstallmentCount(basedOn.payment_shape?.count ?? 3);
      setFrequency(basedOn.payment_shape?.frequency ?? 'monthly');
    } else {
      setTitle(defaultTitle);
      setDescription('');
      setTotal('');
      setKind('single');
      setStages([]);
      setInstallmentCount(3);
      setFrequency('monthly');
      setIsPackage(false);
      setSessionDates([]);
      setFirstSession('');
      setMinutesFromQuote(false);
    }

    /*
     * NOT HERE. This ran after the if/else, so it overwrote whatever the
     * `basedOn` branch had just set — including the expiry read back off an
     * accepted quote, two lines earlier.
     *
     * The blank belongs to the cases that want a blank: a new quote, and a
     * REVISION, whose old date is in the past by the time anyone is revising.
     * Reading a quote back wants the date it was sent with, because that is
     * part of what the client agreed to.
     *
     * Left unconditional, the two writes raced in source order and the later
     * one always won, which is why the field was empty however the earlier
     * branch was written.
     */
    if (!readOnly) setValidUntil('');

    setTermsDays(basedOn?.payment_terms_days ?? null);
    /*
     * A revision inherits the terms that were negotiated, so they count as
     * ANSWERED: the package default must not pull a client's agreed 15 days
     * back to due-on-receipt behind the owner's back.
     */
    setTermsTouched(Boolean(basedOn));
    setAttachDocument(false);
    setFile(null);
    setError(null);
    setSending(false);
    /*
     * Keyed on `supersedesId`, NOT on `basedOn`.
     *
     * `basedOn` arrives from a `.find()` over the drawer's proposals, so its
     * identity changes every time that list is refetched — and the drawer
     * refetches on its own. Listing the object here would wipe whatever the
     * owner had typed the moment a background refresh landed. The id is a
     * string and only changes when a genuinely different quote is being
     * revised.
     */
    // eslint-disable-next-line react-hooks/exhaustive-deps
    /*
     * `readOnly` IS A DEPENDENCY, and leaving it out would reintroduce the bug
     * this effect was warned about.
     *
     * Pressing "revise" does not remount the dialog — the parent flips this one
     * prop and nothing else. Without it here the effect never re-runs, so the
     * expiry just read back off an accepted quote would stay in the field and
     * be sent as the new one: a quote that expired before it arrived, which is
     * exactly what the blank was protecting against.
     */
  }, [isOpen, defaultTitle, contactId, supersedesId, readOnly]);

  /*
   * The route accepts four currencies. A service carrying anything else — or a
   * lowercase code — would fail Zod and come back as "Invalid proposal", which
   * tells the owner nothing about a field this form does not even show them.
   * Normalised here, and the display below uses the same value the API will.
   */
  const ACCEPTED = ['USD', 'EUR', 'ILS', 'GBP'];
  const sendCurrency = ACCEPTED.includes((currency || '').toUpperCase())
    ? currency.toUpperCase()
    : 'USD';

  /*
   * The business default, fetched so the control can NAME it.
   *
   * "Default" as a bare word tells an owner nothing — they need to see that it
   * means 30 days before deciding this job needs 60.
   */
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch('/api/business-os/invoice-settings')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (cancelled || !d?.data) return;
        setDefaultTermsDays(d.data.invoice_payment_terms_days ?? DEFAULT_PAYMENT_TERMS_DAYS);
        /*
         * The same read already carries the tax, so the breakdown's running
         * total is computed from the business's real settings rather than a
         * guess — and matches what the route recomputes on save.
         */
        setDocTax({
          rate: d.data.invoice_tax_rate ?? 0,
          label: d.data.invoice_tax_label ?? '',
          inclusive: d.data.invoice_prices_include_tax ?? true,
        });
      })
      .catch(() => {
        // A failed read is not worth blocking the quote: the server resolves
        // the same default when the invoice is raised.
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  /*
   * THE BREAKDOWN FEEDS THE TOTAL. That is the whole integration.
   *
   * It writes the same state the owner types into, so everything below —
   * `totalNumber`, the stage previews, the per-session split, `canSend`, the
   * POST payload — is untouched and never learns where the figure came from.
   * `basedOn` already set this field the same way when reading a quote back.
   *
   * Only while the toggle is ON. Switched off, the field is the owner's again
   * and keeps whatever it last held, which is the number they will send.
   */
  const documentTotal = useMemo(
    () => (useDocument ? totalOf({ items: docItems, tax: docTax }) : null),
    [useDocument, docItems, docTax]
  );

  useEffect(() => {
    if (documentTotal === null) return;
    const next = documentTotal.toFixed(2);
    /* Guarded, or this would set state on every render and loop. */
    setTotal(prev => (prev === next ? prev : next));
  }, [documentTotal]);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT THE OWNER HAS ALREADY HAD ACCEPTED.
   *
   * Triggered by `useDocument`, which is the builder opening. Not by `isOpen`:
   * the dialog opens far more often than the builder does, and a therapist who
   * never touches it must not pay for a request they will never see the result
   * of.
   *
   * A failure is silent and leaves the list empty — this is an offer to save
   * typing, and a builder that opens blank is exactly what a first-time owner
   * gets anyway.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    if (!useDocument || readOnly) return;
    let cancelled = false;
    const query = serviceId ? `?service_id=${encodeURIComponent(serviceId)}` : '';
    fetch(`/api/business-os/proposals/reusable${query}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (cancelled || !d?.proposals) return;
        setReusable(d.proposals);
      })
      .catch(() => {
        /* Silent: see above. */
      });
    return () => {
      cancelled = true;
    };
  }, [useDocument, readOnly, serviceId]);

  const totalNumber = Number(total.replace(/,/g, ''));
  const totalValid = total.trim() !== '' && Number.isFinite(totalNumber) && totalNumber > 0;

  /*
   * The percentages, and whether they are allowed to be sent.
   *
   * Compared against a cent of tolerance rather than exactly, because a third
   * of a job is 33.33 + 33.33 + 33.34 and floating point will not agree that
   * those make 100 on the nose. The tolerance is far tighter than any real
   * rounding an owner would type.
   */
  const percentSum = useMemo(
    () => stages.reduce((sum, s) => sum + (Number(s.percent) || 0), 0),
    [stages]
  );
  const splitComplete = kind !== 'milestones' || Math.abs(percentSum - 100) < 0.01;
  const stagesNamed = kind !== 'milestones' || stages.every(s => s.label.trim().length > 0);

  const money = (amount: number) =>
    new Intl.NumberFormat(isRTL ? 'he-IL' : 'en-US', {
      style: 'currency',
      currency: sendCurrency,
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(amount);

  /** What each stage is worth, so the owner sees money and not just percentages. */
  const stageAmount = (percent: string) =>
    totalValid ? (totalNumber * (Number(percent) || 0)) / 100 : 0;

  const applyPreset = (key: keyof typeof PRESETS) => {
    setKind('milestones');
    setStages(PRESETS[key].map(s => ({ label: t(s.labelKey), percent: String(s.percent) })));
  };

  const updateStage = (index: number, patch: Partial<Stage>) =>
    setStages(prev => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));

  /*
   * A toggle turned on with no file chosen blocks sending.
   *
   * The alternative — quietly sending without the document — is worse than an
   * error: the owner believes the client received the offer in full, and the
   * client is asked to agree to a number with nothing behind it.
   */
  const documentReady = !attachDocument || Boolean(file);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE PACKAGE'S DATES, AND WHAT IS WRONG WITH THEM
   *
   * Checked here rather than at acceptance, because acceptance SKIPS a date it
   * cannot take — the client has agreed by then, so refusing the whole package
   * would leave them with nothing — and a skipped date is a meeting that
   * quietly is not there. The place to catch it is before the quote is sent.
   *
   * A QUOTE IS NOT THE OWNER'S OWN BOOKING DIALOG. There, an hour outside the
   * usual pattern is unremarkable and a clash is refused at the write with a
   * good error. Here the dates go to a client who approves them, so each of
   * these is worth saying first:
   *
   *   · `empty`   — not filled in yet; sending is blocked;
   *   · `past`    — a client cannot accept their way into last Tuesday; blocked;
   *   · `closed`  — a day the owner closed, named with their own reason;
   *   · `outside` — the service is not open at that hour on that day;
   *   · `taken`   — something is already booked in it, so acceptance would skip
   *                 this date entirely.
   *
   * Only the first two block sending. The rest are warnings: the owner may well
   * be opening for this client, or moving the other booking.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const packageZone = safeTimezone(timezone);

  /* This quote's own package, which is not a conflict with this quote. */
  const ownPackageId = basedOn?.package_booking_id ?? null;

  /*
   * A PACKAGE THAT ALREADY EXISTS IS A RECORD, NOT A PLAN.
   *
   * Every verdict above is advice about a quote that has not been sent yet —
   * "move it before sending", "a client cannot accept their way into last
   * Tuesday". Reading back the accepted quote that created the package, all of
   * it is false: the client approved these dates, the meetings are in the
   * diary, and the first one has already happened because the course started.
   *
   * What the owner was shown: the first meeting flagged as in the past, four
   * more flagged as hours already booked (by these very meetings), and a
   * headline saying five of the six would not be scheduled — on a screen with
   * nothing to press, about a course that is running.
   *
   * `readOnly` is in the condition, not just the package id: it means nothing
   * here can be sent, so this cannot weaken the gate at line ~808 that blocks
   * sending on a past or empty date. A revision keeps every warning.
   */
  const alreadyBooked = readOnly && Boolean(ownPackageId);

  /**
   * What is wrong with ONE candidate hour, if anything.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Lifted out of `sessionProblems` so the hour-picker below can ask the same
   * question of hours the owner has not chosen yet. Two implementations of
   * "can this hour be booked" would eventually disagree, and the picker would
   * offer a lane the row beneath it then refuses.
   *
   * Pure in everything except the hooks it closes over, so it is equally valid
   * for a date in the series and for a hypothetical one.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const verdictFor = useCallback(
    (local: string) => {
      if (!local || local.length < 16) return 'empty' as const;

      const start = fromBusinessLocalInput(local, packageZone);
      if (start.getTime() < Date.now()) return 'past' as const;

      const end = new Date(start.getTime() + sessionMinutes * 60_000);
      const dateKey = local.slice(0, 10);
      const from = local.slice(11, 16);
      const to = toBusinessLocalInput(end, packageZone).slice(11, 16);

      const closed = closedDayVerdict(timeOff, dateKey, { start: from, end: to });
      if (closed.closed) return { closed } as const;

      const windows = serviceHours ? windowsForDate(serviceHours, dateKey, timeOff) : [];
      if (windows.length > 0) {
        const inside = windows.some(window => from >= window.start && to <= window.end);
        if (!inside) return { outside: windows[0] } as const;
      }

      if (takenRange !== seriesKey) return 'checking' as const;

      const clash = takenSlots.some(
        slot => new Date(slot.start) < end && new Date(slot.end) > start
      );
      if (clash) return 'taken' as const;

      return null;
    },
    [packageZone, sessionMinutes, timeOff, serviceHours, takenRange, seriesKey, takenSlots]
  );

  const sessionProblems = useMemo(
    () =>
      sessionDates.map(local => {
        /* Asked before anything else: see `alreadyBooked` above. */
        if (alreadyBooked) return null;

        /* The one rule, shared with the hour-picker — see `verdictFor`. */
        return verdictFor(local);
      }),
    [sessionDates, alreadyBooked, verdictFor]
  );

  /**
   * WHICH HOUR WOULD BOOK THE WHOLE SERIES WITHOUT A SINGLE CLASH.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The panel used to step the cadence blindly from whatever hour the owner
   * typed, then report in red how many of the six would silently fail. The
   * owner was told the count above six identical date fields and left to
   * repair them one at a time — on a real quote, three of six.
   *
   * This asks the question the other way round. Every candidate hour of the
   * working day is run through `verdictFor` against EVERY date in the series,
   * so an hour that is clear across all of them can simply be offered. A clash
   * stops being an error discovered afterwards and becomes information shown
   * before the choice.
   *
   * Only the hour moves. The weekday and the cadence are the owner's, and a
   * picker that quietly changed the day would be answering a question nobody
   * asked.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const hourLanes = useMemo(() => {
    /* Nothing to offer until there is a series to test, and never over a
       package that already exists — those dates are a record, not a plan. */
    if (!isPackage || alreadyBooked || !sessionDates.length) return [];

    const firstKey = sessionDates[0]?.slice(0, 10);
    if (!firstKey) return [];

    /*
     * The hours worth showing, taken from the business's own windows on the
     * days the series lands on rather than a fixed 9-to-5: a clinic open
     * 07:00-12:00 should not be offered 16:00, and one open late should be.
     * Union across the dates, so a short day does not hide an hour the rest of
     * the series could use — `verdictFor` marks it closed on that one date.
     */
    const starts = new Set<string>();

    for (const local of sessionDates) {
      const dateKey = local.slice(0, 10);
      const windows = serviceHours ? windowsForDate(serviceHours, dateKey, timeOff) : [];

      for (const window of windows) {
        const [h0, m0] = window.start.split(':').map(Number);
        const [h1, m1] = window.end.split(':').map(Number);
        /* Stepped by the session's own length, so every row is a slot that
           actually fits rather than an hour that half-fits. */
        for (
          let mins = h0 * 60 + m0;
          mins + sessionMinutes <= h1 * 60 + m1;
          mins += sessionMinutes
        ) {
          starts.add(
            `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
          );
        }
      }
    }

    /* No hours recorded: the service keeps no pattern, so there is no grid to
       draw and the per-row warnings remain the whole answer. */
    if (starts.size === 0) return [];

    const chosenHour = sessionDates[0]?.slice(11, 16) ?? '';

    return [...starts]
      .sort()
      .slice(0, 14)
      .map(hhmm => {
        const dates = recurringLocalInputs(firstKey, hhmm, cadence, sessionCount);
        const verdicts = dates.map(verdictFor);

        return {
          hhmm,
          dates,
          verdicts,
          /* Counted rather than just flagged: "3 תפוסות" is the sentence the
             owner needs, and a bare red row does not say how bad it is. */
          blocked: verdicts.filter(v => v !== null && v !== 'checking').length,
          checking: verdicts.some(v => v === 'checking'),
          isChosen: hhmm === chosenHour,
        };
      });
  }, [
    isPackage,
    alreadyBooked,
    sessionDates,
    serviceHours,
    timeOff,
    sessionMinutes,
    cadence,
    sessionCount,
    verdictFor,
  ]);

  /** The first hour that books the whole series, for the nudge above the grid. */
  const clearLane = useMemo(
    () => hourLanes.find(lane => lane.blocked === 0 && !lane.checking) ?? null,
    [hourLanes]
  );

  /**
   * THE SERIES LANDS ON A DAY THE BUSINESS DOES NOT WORK.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The grid is built from the hours the business actually keeps on the dates
   * in the series. Move the first meeting to a Thursday for a business open
   * Sunday to Wednesday and there are no hours on any of them — so the grid
   * had nothing to draw and silently disappeared, at the exact moment its job
   * was to say "you do not work that day".
   *
   * Told apart from "not loaded yet" on purpose: `serviceHours` is null until
   * the pattern arrives, and announcing a closed day on missing data would be
   * a guess. Only a LOADED pattern with no windows on any of the dates is an
   * answer.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const seriesDayClosed = useMemo(() => {
    if (!isPackage || alreadyBooked || !serviceHours || !sessionDates.length) return false;

    return sessionDates.every(
      local => windowsForDate(serviceHours, local.slice(0, 10), timeOff).length === 0
    );
  }, [isPackage, alreadyBooked, serviceHours, sessionDates, timeOff]);

  /** The weekday the owner just chose, named in their own language. */
  const seriesDayName = useMemo(() => {
    const first = sessionDates[0];
    if (!first || first.length < 10) return '';

    try {
      return new Date(`${first.slice(0, 10)}T12:00:00Z`).toLocaleDateString(
        isRTL ? 'he-IL' : 'en-US',
        { weekday: 'long' }
      );
    } catch {
      return '';
    }
  }, [sessionDates, isRTL]);

  /*
   * HOW LOUD EACH PROBLEM IS, and what it costs.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * RED MEANS THERE WILL BE NO MEETING. A date in the past cannot be sent at
   * all, and a date whose hour is already sold is SKIPPED by acceptance — the
   * client approves five dates and gets four meetings, which is the failure
   * this whole panel exists to prevent.
   *
   * AMBER MEANS IT WILL BE BOOKED ANYWAY, on a day the owner closed or outside
   * the service's hours. That may be exactly what they intend — a holiday
   * exception for one client — so it is a warning and not a refusal.
   *
   * The two must not look the same, which they did: one 11px amber line under
   * every kind of problem, reading as "note" where half of them mean "lost".
   * ───────────────────────────────────────────────────────────────────────────
   */
  type SessionProblem = (typeof sessionProblems)[number];

  const problemTone = (problem: SessionProblem): 'lost' | 'warn' | null => {
    /* `checking` is an absence of an answer, not a finding — it must not be
       counted or coloured, or every date would flash amber while the busy
       list loads. It says its own quiet line beside the row instead. */
    if (!problem || problem === 'empty' || problem === 'checking') return null;
    return problem === 'past' || problem === 'taken' ? 'lost' : 'warn';
  };

  const lostCount = sessionProblems.filter(p => problemTone(p) === 'lost').length;
  const warnCount = sessionProblems.filter(p => problemTone(p) === 'warn').length;

  /*
   * THE LIST, REGENERATED FROM THE PATTERN.
   *
   * Only the entries the pattern decides are rewritten: an owner who moved
   * session three to a Thursday and then raised the count from six to eight
   * keeps their Thursday and gains two. Without that, every change to the
   * pattern would silently undo the edits the pattern exists to allow.
   *
   * Called from the three pattern controls rather than run in an effect, so
   * nothing regenerates behind the owner's back while they are mid-edit.
   */
  const regenerate = (first: string, every: Cadence, count: number, previous: string[]) => {
    if (!first || first.length < 16) return previous;

    const generated = recurringLocalInputs(
      first.slice(0, 10),
      first.slice(11, 16),
      every,
      count
    );

    /*
     * An edited row is one that differs from what the pattern would have put
     * there — so regenerating with the SAME pattern keeps it, and changing the
     * pattern replaces it. That is the only reading under which both controls
     * mean what they say.
     */
    const previousPattern = recurringLocalInputs(
      previous[0]?.slice(0, 10) ?? '',
      previous[0]?.slice(11, 16) ?? '',
      cadence,
      previous.length
    );

    return generated.map((value, index) => {
      const wasEdited =
        previous[index] !== undefined &&
        previousPattern[index] !== undefined &&
        previous[index] !== previousPattern[index];

      return wasEdited && every === cadence ? previous[index] : value;
    });
  };

  /**
   * What one meeting costs, which is what makes "after each meeting" concrete.
   *
   * Derived, never typed: the owner names the price of the BLOCK, and a figure
   * the two could disagree about is a figure that will. Zero sessions reads as
   * nothing rather than a division by zero.
   */
  const perSessionAmount =
    sessionDates.length > 0 && totalNumber > 0 ? totalNumber / sessionDates.length : 0;

  /**
   * What the terms actually govern, which differs by arrangement.
   *
   * The label says "payment terms", which reads as a property of one invoice.
   * For a staged plan it is the deadline on every milestone once billed; for
   * instalments it also decides when the first period falls due, so it moves
   * the whole schedule. Worth one line rather than a support conversation.
   */
  const termsHintKey = isPackage
    ? packagePay === 'per_session'
      ? 'proposal.terms_hint_per_session'
      : 'proposal.terms_hint_upfront'
    : kind === 'milestones'
      ? 'proposal.terms_hint_stages'
      : kind === 'installments'
        ? 'proposal.terms_hint_installments'
        : 'proposal.terms_hint_single';

  /** Sending is blocked only by a date that is missing or already gone. */
  const packageReady =
    !isPackage ||
    (sessionDates.length > 0 &&
      sessionProblems.every(problem => problem !== 'empty' && problem !== 'past'));

  /*
   * The service's own length, as the default for each meeting.
   *
   * Taken from the service rather than asked for: a quote for six sessions of a
   * 50-minute service is six 50-minute meetings, and making the owner retype
   * that is the kind of question a form asks rather than a colleague. Editable,
   * because a package session is sometimes longer than the taster.
   */
  useEffect(() => {
    if (!serviceId) return;
    let cancelled = false;

    (async () => {
      try {
        const response = await fetch(`/api/scheduling/services/${serviceId}`);
        const data = await response.json();
        const service = data?.service ?? data?.data;
        const minutes = Number(service?.duration_minutes);
        if (cancelled) return;
        // Never over a length inherited from the quote being revised.
        if (!minutesFromQuote && Number.isFinite(minutes) && minutes > 0) {
          setSessionMinutes(minutes);
        }
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE HOURS THAT APPLY: the service's own, or the business's.
         *
         * This read the SERVICE's `availability` and stopped. A package service
         * is not booked into an hour itself — `is_scheduled` is false and it
         * keeps no weekly pattern — so `serviceHours` stayed null, the whole
         * "outside the hours" check was skipped, and a session could be sold at
         * any hour at all with nothing said about it.
         *
         * Found on a real quote: six weekly sessions where the first sat at
         * 00:00 on a business open 09:00–17:00. The row showed no warning,
         * because nothing had any hours to compare it against.
         *
         * So the business's weekly hours are the fallback — the same ones the
         * public booking page offers slots from, through the same route the
         * drawer's booking dialog already loads. A WARNING either way: the
         * owner may well mean to see one client outside their usual hours, and
         * acceptance books it regardless. It just stops being silent.
         * ─────────────────────────────────────────────────────────────────────
         */
        /*
         * ── AN EMPTY PATTERN IS NOT A PATTERN ────────────────────────────
         *
         * This was `if (service?.availability)`, and the column on a package
         * service is `{}` — an empty object, which is TRUTHY. So the service
         * won the choice with no hours in it, `serviceHours` became `{}`, and
         * the fallback below never ran.
         *
         * The check downstream then SKIPS rather than fails: it asks for the
         * day's windows, gets none out of `{}`, and `windows.length > 0` is
         * never true — so every session passed the hours test by having
         * nothing to be tested against. That is the fault reported: sessions
         * sold outside working hours with nothing said.
         *
         * Which makes this a regression of the fix described directly above,
         * not a new bug: the fallback was added, the condition that selects it
         * was not tightened, and an empty pattern still defeats it.
         *
         * `hasAnyAvailability` is the question actually being asked — does
         * this pattern open on any day at all — and it is the same function
         * the publish gate and the booking page use, so all three agree about
         * what "has hours" means. It also parses the JSON-string shape of the
         * column, which a truthiness test silently accepted and `{}`-tested
         * code would not.
         */
        if (hasAnyAvailability(service?.availability)) {
          setServiceHours(service!.availability);
          return;
        }

        const hours = await fetch('/api/scheduling/availability');
        const hoursData = await hours.json();
        if (cancelled) return;
        if (hoursData?.success && hoursData.availability) setServiceHours(hoursData.availability);
      } catch {
        // An hour is the fallback, and the owner can change it.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [serviceId, minutesFromQuote]);

  /*
   * WHAT IS ALREADY BOOKED across the window these dates cover.
   *
   * Re-read when the series moves, because the window moves with it. Only the
   * statuses that actually hold a slot: a cancelled meeting frees its hour, and
   * warning about it would send the owner hunting for a booking that is not
   * there. Those four statuses are `SLOT_HOLDING_STATUSES` plus the booking
   * being quoted — this list is client-side, so it names them rather than
   * importing a server constant.
   */

  useEffect(() => {
    if (!isPackage || !seriesFrom || !seriesTo) {
      setTakenSlots([]);
      setTakenRange(null);
      return;
    }

    /* The old answer is about the old dates. Dropped before asking, so the
       clash test has nothing stale to be confident with — see `takenRange`. */
    setTakenRange(null);

    let cancelled = false;

    (async () => {
      try {
        const from = fromBusinessLocalInput(seriesFrom, packageZone);
        // A day past the last one, so a meeting late on that day is included.
        const to = new Date(fromBusinessLocalInput(seriesTo, packageZone).getTime() + 86_400_000);

        /*
         * ── THE SAME SOURCE THE BOOKING PAGE READS ──────────────────────────
         *
         * This asked `/api/scheduling/bookings`, which answered correctly while
         * a package was a container plus N CHILD BOOKINGS — each one a row with
         * its own times, which is why the filter below still excludes this
         * quote's own series by `parent_booking_id`.
         *
         * A package is now ONE booking with N MEETINGS. Its sessions left
         * `scheduling_bookings`, and the container keeps `start_time: null` so
         * the date filter drops it. The warning stayed on screen, kept catching
         * ordinary appointments, and went blind to every package — the thing
         * most likely to collide with a package.
         *
         * Measured: a quote offering 8, 15 and 22 November at 08:00 was sent
         * and accepted while another package had held 15 and 22 since two hours
         * before. One session of three was created and the database refused the
         * rest, after the client had agreed and paid.
         *
         * `/api/scheduling/busy` is `busyMeetings` — the same function
         * `free-slots`, the public page, the reschedule route and acceptance
         * itself use. A quote and a booking page cannot disagree about a free
         * hour when they are asking the same question.
         * ───────────────────────────────────────────────────────────────────
         */
        const params = new URLSearchParams({
          from: from.toISOString(),
          to: to.toISOString(),
        });

        /* This quote's own package is not a clash with itself — the same
           exclusion the old filter did by hand, now made by the reader. */
        if (ownPackageId) params.set('exclude_booking_id', ownPackageId);

        const response = await fetch(`/api/scheduling/busy?${params.toString()}`);
        const data = await response.json();

        const busy = data?.data?.busy;
        if (cancelled || !data?.success || !Array.isArray(busy)) return;

        /*
         * No status filter here, and that is the point rather than an omission.
         *
         * The old list was `scheduling_bookings` rows, so it had to pick out
         * the ones that hold their hour — `['confirmed','pending','completed']`
         * — which are BOOKING statuses and never matched a meeting's
         * `held`/`no_show`/`cancelled`/`moved` anyway. `busyMeetings` answers
         * the question directly: everything it returns holds time, by the same
         * rule the booking page and acceptance use.
         */
        setTakenSlots(
          (busy as Array<{ start_time?: unknown; end_time?: unknown }>)
            .filter(interval => interval.start_time && interval.end_time)
            .map(interval => ({
              start: String(interval.start_time),
              end: String(interval.end_time),
            }))
        );

        /* Stamped with the dates it answers for, so a verdict is never drawn
           from a list fetched for a different series. */
        setTakenRange(`${seriesFrom}|${seriesTo}`);
      } catch {
        /*
         * Silent: an unreadable list loses the clash warning, not the feature.
         * The slot is still protected by the database's exclusion constraint,
         * and acceptance reports a date it could not take.
         */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isPackage, seriesFrom, seriesTo, packageZone, ownPackageId]);

  /* The closed days, read once: the warning beside each date needs them. */
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const response = await fetch('/api/scheduling/time-off');
        const data = await response.json();
        if (!cancelled && data?.success && Array.isArray(data.data)) {
          setTimeOff(data.data as TimeOffEntry[]);
        }
      } catch {
        /*
         * Silent: an unreadable list loses the warning, not the feature. The
         * dates are still checked on the owner's calendar, where a closed day
         * is drawn, and a clash is reported at acceptance.
         */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * A quote has to say when it stops standing.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * It was optional, and thirteen of the thirty-three live quotes have no
   * expiry at all — which is a price the business is bound to indefinitely, and
   * throws away the one thing that gets an answer out of a client.
   *
   * Checked here as well as on the server, because `min` on a date input is
   * advisory: it marks the control invalid and styles it, and a browser will
   * still submit the form. The server refuses it either way; this is what stops
   * the owner finding that out after writing the whole quote.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * ── AN EXPIRED QUOTE BEING READ IS NOT AN INVALID FORM ───────────────────
   *
   * `readOnly` is this modal opened to LOOK at a quote that already happened,
   * and a quote that already happened almost always ran out: accepted on the
   * 11th, good until the 12th, read today. Validating its deadline against
   * today told the owner "that date has already passed. A quote has to stay
   * open until at least today" about a job they won a week ago — reported
   * against an ACCEPTED proposal, where there is nothing to fix and no field to
   * fix it in.
   *
   * The rule still binds every path that WRITES one, which is the only place it
   * ever meant anything. Nothing here is submittable.
   */
  const expiryValid = readOnly || (validUntil.length > 0 && validUntil >= localToday());

  /*
   * A breakdown that is on must have something in it: zero items cannot
   * produce a total, and `totalValid` would already be false — this names the
   * reason so the refusal is not a mystery. The editor says it on the list.
   *
   * NOT `documentReady`, which is taken: that one is the UPLOADED FILE's gate
   * ("you said you would attach one, so attach one"). Two different documents,
   * two different readinesses — see the migration's note on the three things
   * this feature calls a document.
   */
  /*
   * Nothing has been typed into the breakdown yet.
   *
   * The offer to start from an accepted document lives in this state and
   * disappears the moment it stops being true — proposing to replace a list
   * the owner has begun building is a destructive action dressed as a
   * suggestion, and nobody reads it as optional.
   *
   * A single untouched row counts as empty: the builder opens with one so the
   * owner has somewhere to type, and that is not a decision they have made.
   */
  const breakdownUntouched =
    docItems.length === 0 ||
    (docItems.length === 1 && !docItems[0].label.trim() && !docItems[0].unitPrice);

  const breakdownReady = !useDocument || docItems.length > 0;

  const canSend =
    totalValid &&
    breakdownReady &&
    title.trim().length > 0 &&
    expiryValid &&
    splitComplete &&
    stagesNamed &&
    documentReady &&
    packageReady &&
    !sending;

  /**
   * A pill segmented control, matching the services list.
   *
   * Copied in shape from `SchedulingServicesList`, which is where the payment
   * plan is chosen today — a fully-rounded track holding fully-rounded
   * segments, the active one raised onto the surface colour rather than
   * outlined. Radio cards would be a heavier answer than these questions
   * deserve; they are short, mutually exclusive labels.
   */
  const segment = (
    options: { value: string; label: string; active: boolean; onClick: () => void }[]
  ) => (
    <div
      role="group"
      className="inline-flex p-0.5 border border-[var(--v2-border)] bg-[var(--v2-bg)] self-start"
      style={{ borderRadius: '999px' }}
    >
      {options.map(option => (
        <button
          disabled={readOnly}
          key={option.value}
          type="button"
          onClick={option.onClick}
          aria-pressed={option.active}
          className={`px-3.5 py-1.5 text-[12.5px] transition-colors ${
            option.active
              ? 'bg-[var(--v2-surface)] text-[var(--v2-text-primary)] font-medium shadow-sm'
              : 'text-[var(--v2-text-secondary)] hover:text-[var(--v2-text-primary)]'
          }`}
          style={{ borderRadius: '999px' }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );

  /*
   * Ticked by default, and never silent.
   *
   * Quoting usually means the meeting happened, which is why the default is on.
   * It is a visible control rather than an inference because "usually" is not
   * "always" — a job agreed without meeting is exactly the case the
   * cancel-meeting action exists for.
   */
  const [alsoMarkHeld, setAlsoMarkHeld] = useState(true);

  /**
   * The draft this modal has already written, if the send failed after it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Sending is two calls on purpose — the quote exists as a draft before
   * anything is emailed, so a transport failure leaves something to retry
   * rather than a lost hour of typing. The modal says exactly that when it
   * happens, and leaves the button live.
   *
   * What it did not do was remember which draft it meant. Pressing send again
   * started from the top, so every attempt wrote ANOTHER proposal: three tries
   * at a flaky moment left three drafts, all of them orphans, and
   * `quote_unsent` would then raise three rows about one quote.
   *
   * Held here so a retry resumes at the step that actually failed. Cleared
   * whenever the content changes, because a draft is a snapshot of what was
   * typed when it was written — see `resetDraft`.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [draftId, setDraftId] = useState<string | null>(null);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A DRAFT IS A SNAPSHOT, SO EDITING IT THROWS IT AWAY.
   *
   * `draftId` exists so a failed send can be retried without writing a second
   * proposal. But the draft holds what was typed at the moment it was written,
   * and the server sends the STORED row — not whatever is on screen now.
   *
   * So an owner who hits a transport failure, fixes the price, and presses
   * send again would have mailed the client the old price, from a form showing
   * the new one. Forgetting the draft is the safe direction: the worst case is
   * one more orphan row, which `quote_unsent` will raise, and that is a great
   * deal better than a quote that says something nobody agreed to.
   *
   * Every field the create call reads is listed. One left out is a field whose
   * edit would be silently dropped.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    setDraftId(null);
  }, [
    title,
    description,
    totalNumber,
    sendCurrency,
    validUntil,
    termsDays,
    /* The ATTACHED FILE, not the `document_id` it becomes: that id is minted
       inside the send itself, so it does not exist out here. Swapping the file
       is the edit a reader would expect to invalidate the draft. */
    file,
    isPackage,
    packagePay,
    sessionMinutes,
    sessionDates,
    serviceId,
    supersedesId,
  ]);

  const handleSend = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * A PER-SESSION PACKAGE IS A MILESTONE PLAN WHOSE STAGES ARE ITS MEETINGS.
     *
     * One stage per meeting, an equal share each, and `bill_per_session` on the
     * package itself is what tells acceptance to make every stage MANUAL and
     * bind it to its own meeting. The shape stays `milestones` so every reader
     * that already understands a staged plan — the email, the client's page,
     * the Money page, the drawer — keeps working with no change.
     *
     * The percentages are computed so they SUM TO 100 exactly: the last stage
     * takes the remainder, because 100/3 three times is not 100 and the server
     * refuses a split that does not cover the job. The money itself is split by
     * `splitTotal` at acceptance, which is where the rounding is made exact.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const sessionStages = () => {
      const n = sessionDates.length;
      const share = Math.floor((100 / n) * 10_000) / 10_000;

      return sessionDates.map((_, index) => ({
        label: t('proposal.package_session_n').replace('{n}', String(index + 1)),
        percent:
          index === n - 1
            ? Number((100 - share * (n - 1)).toFixed(4))
            : share,
      }));
    };

    const payment_shape = isPackage
      ? packagePay === 'per_session'
        ? { kind: 'milestones' as const, stages: sessionStages() }
        : { kind: 'single' as const }
      : kind === 'milestones'
        ? {
            kind: 'milestones' as const,
            stages: stages.map(s => ({ label: s.label.trim(), percent: Number(s.percent) })),
          }
        : kind === 'installments'
          ? { kind: 'installments' as const, count: installmentCount, frequency }
          : { kind: 'single' as const };

    try {
      /*
       * The document goes up FIRST.
       *
       * Ordering matters: a quote created before a failed upload would exist,
       * be sendable, and claim a document it does not have. Uploading first
       * means the worst case is a stored file with no quote against it —
       * invisible clutter rather than a client receiving an offer with the
       * substance missing.
       */
      let documentId: string | null = null;

      if (attachDocument && file) {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          // `result` is a data URL; the API wants the payload alone.
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });

        const uploadRes = await fetch(`/api/crm/contacts/${contactId}/documents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: file.name,
            document_type: 'proposal',
            file_name: file.name,
            file_size: file.size,
            mime_type: file.type || 'application/octet-stream',
            file_content: base64,
          }),
        });

        const uploaded = await uploadRes.json();
        if (!uploaded.success || !uploaded.document?.id) {
          /*
            SAY WHAT WENT WRONG, in the owner's own language.

            ─────────────────────────────────────────────────────────────────
            This printed whatever the server put in `error`, which for a
            refused file type was "Failed to upload file" — a sentence that
            describes the SYSTEM failing rather than the file being
            unsuitable. There was nothing to act on: no indication that
            choosing a different file would work.

            A known code is translated here, with the type named. Anything
            else still falls back to the server's sentence, and then to the
            generic one, so an unexpected failure is never swallowed.
            ─────────────────────────────────────────────────────────────────
          */
          const refusedType =
            uploaded.code === 'unsupported_file_type'
              ? (t('proposal.error_file_type') || 'This kind of file cannot be attached: {type}')
                  .replace('{type}', uploaded.mime_type || file.type || '')
              : null;

          setError(refusedType || uploaded.error || t('proposal.error_upload'));
          setSending(false);
          return;
        }
        documentId = uploaded.document.id;
      }

      /*
       * Two calls on purpose: the proposal exists as a draft before anything is
       * emailed, so a transport failure leaves something the owner can retry
       * rather than a lost hour of typing.
       *
       * The first is skipped where a previous attempt already got that far —
       * see `draftId`. Without it a retry wrote a second proposal and the
       * first became an orphan nothing would ever send.
       */
      const createRes = draftId
        ? null
        : await fetch('/api/business-os/proposals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: contactId,
          service_id: serviceId,
          booking_id: bookingId,
          title: title.trim(),
          description: description.trim() || null,
          currency: sendCurrency,
          total: totalNumber,
          valid_until: validUntil || null,
          payment_shape,
          /*
           * The meetings, as absolute instants.
           *
           * The inputs hold the business's wall clock; the column holds
           * instants, because a meeting happens at a moment and every reader —
           * the diary, the email, the client's calendar — needs that moment
           * rather than a string whose zone has to be remembered.
           */
          /*
           * The breakdown, when it is on. Null otherwise, which is what every
           * quote this dialog has ever sent looks like.
           *
           * The tax travels with it so the route can check the sum against the
           * same figures the owner was shown; the route then substitutes the
           * profile's own tax and re-checks, which is the authority.
           */
          requires_signature: requiresSignature,
          content: useDocument
            ? { v: 1 as const, overview: [], items: docItems, tax: docTax }
            : null,
          sessions: isPackage
            ? {
                dates: sessionDates.map(local =>
                  fromBusinessLocalInput(local, packageZone).toISOString()
                ),
                duration_minutes: sessionMinutes,
                // What makes the stages above the MEETINGS rather than phases.
                bill_per_session: packagePay === 'per_session',
              }
            : null,
          supersedes_id: supersedesId,
          document_id: documentId,
          payment_terms_days: termsDays,
        }),
      });
      let proposalId = draftId;

      if (createRes) {
        const created = await createRes.json();
        // `proposal`, not `data` — the route names it after the thing. Reading
        // the wrong key threw a TypeError inside the try, which the catch below
        // then reported as a transport failure: the quote HAD been saved, and
        // the owner was told it had not.
        if (!created.success || !created.proposal?.id) {
          setError(created.error || t('proposal.error_create'));
          setSending(false);
          return;
        }
        proposalId = created.proposal.id as string;
        /*
         * Remembered BEFORE the send is attempted, which is the whole point:
         * the draft exists from this moment on, and a retry has to resume at
         * the send rather than write a second one.
         */
        setDraftId(proposalId);
      }

      const sendRes = await fetch(`/api/business-os/proposals/${proposalId}/send`, {
        method: 'POST',
      });
      const sent = await sendRes.json();
      if (!sent.success) {
        // The draft survived; say so, so the owner does not retype it.
        setError(sent.error || t('proposal.error_send_draft_kept'));
        setSending(false);
        return;
      }

      /*
       * After the send, and never before it.
       *
       * The quote going out is what the owner asked for; marking the meeting is
       * the convenience riding along. If marking fails, the quote is still sent
       * and the meeting stays unmarked — which the `meeting_unmarked` chaser
       * picks up two hours later. The reverse order could mark a meeting held
       * for a quote that never left.
       */
      if (offerMarkHeld && alsoMarkHeld && onMarkHeld) {
        try {
          await onMarkHeld();
        } catch (markErr) {
          logger.warn(
            { err: markErr instanceof Error ? { message: markErr.message } : markErr, contactId },
            'Quote sent, but the meeting could not be marked held'
          );
        }
      }

      onSent();
      onClose();
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? { message: err.message, stack: err.stack } : err, contactId },
        'Could not send the proposal'
      );
      setError(t('proposal.error_send'));
      setSending(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onClose()}>
      {/*
        Wide enough to hold the offer and the document that justifies it.
        ─────────────────────────────────────────────────────────────────────
        The preview sits AFTER the form in the DOM, so `dir` places it on the
        far side: left in RTL, right in LTR. It is not a decorative panel — an
        owner sending a five-figure quote wants to see that the file attached is
        the one they meant, and doing that after sending is not checking.

        It collapses on narrow screens rather than shrinking both halves into
        uselessness.
      */}
      {/*
        Built to the service editor's pattern — same shell, same sticky header
        with an accent tile, same scrolling body, same footer rule. Two dialogs
        that create the things a business sells should not look like two
        products.

        The width is still a STYLE, not a class: `DialogContent` hard-codes
        `max-w-lg` in its own class list, and this project's `cn` is a plain
        join with no tailwind-merge — so an overriding class would leave both on
        the element and let CSS source order decide. An inline style beats every
        class outright.
      */}
      <DialogContent
        className="w-full h-[100dvh] sm:h-auto sm:max-h-[90dvh] flex flex-col bg-[var(--v2-surface)] border-[var(--v2-border)] p-0 overflow-hidden transition-[max-width] duration-200"
        /*
         * Wider for a package, because the hour grid has a column per session
         * and six of them do not fit a 42rem dialog without the rows wrapping
         * into something unreadable. Narrower than the document view, which
         * needs room for a preview pane rather than a table.
         *
         * WIDER AGAIN FOR A BREAKDOWN, and for more reason than the package
         * has: its row is six columns — date, item, quantity, unit price,
         * amount, and the reorder and remove controls — and at 42rem the
         * middle three collapse to about 50px each. A unit price of 2,727.27
         * does not fit in 50px, so the owner types into a field that cannot
         * show what they typed.
         *
         * Between the package and the preview: the table needs room, but every
         * column is narrow and none of them is a document.
         *
         * Ordered file → breakdown → package. A quote can have a file preview
         * AND a breakdown, and the preview is the wider need. It cannot have a
         * breakdown and a package — the builder lives inside the one-job card.
         *
         * Only `max-width` moves: the shell is already `w-full h-[100dvh]`
         * below the `sm` breakpoint, so a phone is unaffected either way and
         * the grid scrolls sideways in its own container there.
         */
        style={{
          maxWidth: file ? '64rem' : useDocument ? '58rem' : isPackage ? '54rem' : '42rem',
        }}
        dir={isRTL ? 'rtl' : 'ltr'}
      >
        {/* Sticky header — `pe-14` leaves room for the close button. */}
        <div className="flex-shrink-0 border-b border-[var(--v2-border)] px-4 sm:px-6 py-4 sm:py-6 pe-12 sm:pe-14 bg-[var(--v2-surface)]">
          <div className="flex items-center gap-3 sm:gap-4">
            <div
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg sm:rounded-xl flex items-center justify-center flex-shrink-0 border"
              style={{
                color: 'var(--v2-primary)',
                borderColor: 'var(--v2-primary)',
                background: 'color-mix(in srgb, var(--v2-primary) 10%, transparent)',
              }}
            >
              <FileText className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <DialogHeader>
                <DialogTitle className="text-lg sm:text-xl font-semibold text-[var(--v2-text-primary)] rtl:text-right truncate">
                  {readOnly
                    ? t('proposal.view_title')
                    : supersedesId
                      ? t('proposal.revise_title')
                      : t('proposal.new_title')}
                </DialogTitle>
              </DialogHeader>
              <p className="text-xs sm:text-sm text-[var(--v2-text-secondary)] mt-1 truncate">
                {t('proposal.for')} {contactName}
              </p>
              {/*
                Why there is no Revise button on this one.

                A control that quietly disappears reads as a bug. The owner came
                here to change something, so the screen has to say that this
                quote is settled and what to do instead.
              */}
              {readOnly && basedOn?.status === 'accepted' && (
                <p className="text-xs text-[var(--v2-text-muted)] mt-1">
                  {t('proposal.accepted_locked')}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex min-h-0 flex-1">
        <div className={`overflow-y-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6 ${file ? 'w-full md:w-[420px] md:shrink-0' : 'flex-1'}`}>
          {/*
            ONE `fieldset` rather than `disabled` on twenty inputs.

            Read-only mode shows the quote exactly as it was sent, and a
            disabled fieldset disables every form control inside it natively —
            including keyboard focus, which `pointer-events-none` would not.
            Adding the attribute to each field would be the same behaviour
            spread over twenty places, and the twenty-first would be missed.

            `border-0 p-0 m-0 min-w-0` because a fieldset ships a border and
            padding, and `min-width: min-content` by default, which would stop
            the body shrinking in the flex row above.
          */}
          <fieldset
            disabled={readOnly}
            className="space-y-4 sm:space-y-6 border-0 p-0 m-0 min-w-0"
          >
          {/* Why they said no, when this is a revision. The owner is quoting
              against a stated objection, and it belongs on screen while they
              set the new number — not one drawer away. */}
          {supersedesId && declineReason && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm">
              <p className="font-medium text-amber-900">
                {t(`proposal.decline.reason.${declineReason}`)}
              </p>
              {declineNote && <p className="mt-0.5 text-amber-800">{declineNote}</p>}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2">
              {t('proposal.field.title')}
              <RequiredMark />
            </label>
            <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} />
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2">
              {t('proposal.field.description')}
            </label>
            <textarea
              disabled={readOnly}
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={4}
              maxLength={5000}
              placeholder={t('proposal.field.description_placeholder')}
              className="w-full rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface)] px-3 py-2 text-sm text-[var(--v2-text-primary)] outline-none focus:border-[var(--v2-primary)]"
            />
            {/*
              "No cost breakdown — one total, explained."
              ───────────────────────────────────────────────────────────────
              Still true, and still the default: a quote priced as one figure
              is what this dialog has always written and what it writes unless
              the owner asks otherwise.

              Hidden the moment a breakdown exists, because then it is simply
              false, and a form that contradicts itself teaches an owner to
              stop reading its hints.
            */}
            {!useDocument && (
              <p className="mt-1 text-xs text-[var(--v2-text-secondary)]">
                {t('proposal.field.description_hint')}
              </p>
            )}
          </div>

          {/*
            ONE COLUMN ON A PHONE, TWO FROM `sm`.

            An amount and a date are a natural pair and read well side by side
            on a desk. On a phone the pair is about 160px each, and a native
            date control cannot be squeezed to that: it reserves room for the
            full date, its separators and the calendar button, so it pushed its
            own column wider than the dialog and bled off the screen edge —
            border, picker icon and all. `min-w-0` on both cells is the other
            half of the same fix: a grid child will not shrink below its
            intrinsic width unless it is allowed to, so without it the track
            widens again the moment a date is typed in.
          */}

          {/*
            A PACKAGE — several meetings sold as one purchase.
            ─────────────────────────────────────────────────────────────────
            Tinted in the SCHEDULING teal, the colour the calendar and the
            service editor already use for anything that occupies an hour, so
            the block reads as the diary half of the quote rather than as one
            more field. Everything inside it is about meetings; everything
            outside is about money and words.

            The fields are sized to what they hold. A date is eleven
            characters and a count is two, and a row of full-width inputs made
            ten meetings look like a form to fill in rather than a series to
            check. The generated dates sit in two compact columns for the same
            reason: twelve of them are a block you scan, not a list you read.
          */}
          <div
            className="rounded-xl border p-3.5"
            style={{
              borderColor: `${MEETINGS_COLOR}33`,
              backgroundColor: `${MEETINGS_COLOR}0D`,
            }}
          >
            {/*
              ─────────────────────────────────────────────────────────────────
              WHAT IS BEING SOLD, ASKED BEFORE HOW IT IS PAID.
              ─────────────────────────────────────────────────────────────────
              This was a collapsed switch, and it did two jobs at once: it added
              the sessions AND it silently replaced the money question further
              down. `תשלום אחד / לפי שלבים / בתשלומים` becomes `מראש / אחרי כל
              פגישה` the moment it is flipped, with nothing on screen saying so.

              So an owner who needed "charge after each meeting" could only find
              it by already knowing to turn packages on first. The option they
              were looking for was real, reachable, and invisible.

              Two cards instead, each PRINTING ITS OWN PAYMENT TERMS. That line
              is the whole fix: both worlds are readable before either is
              chosen, so the money question is never a surprise that arrives
              after a toggle.

              Nothing about what gets written changes — the same `isPackage`,
              the same handler body that the switch ran.
              ─────────────────────────────────────────────────────────────────
            */}
            <span className="flex items-center gap-2 text-sm font-semibold text-[var(--v2-text-primary)]">
              <CalendarClock className="h-4 w-4 shrink-0" style={{ color: MEETINGS_COLOR }} />
              {t('proposal.sell_what')}
            </span>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {([false, true] as const).map(wantsPackage => {
                const on = isPackage === wantsPackage;
                /* A package needs a service to hang its meetings off — see the
                   note below — so that card alone can be unavailable. */
                const unavailable = readOnly || (wantsPackage && !serviceId);

                return (
                  <button
                    key={String(wantsPackage)}
                    type="button"
                    /* `proposal-is-package` is kept on the series card: it was
                       the switch's id, and it still names the control that
                       turns a package on — including when it is unavailable. */
                    id={wantsPackage ? 'proposal-is-package' : 'proposal-is-job'}
                    aria-pressed={on}
                    disabled={unavailable}
                    onClick={() => {
                      if (unavailable || on) return;
                      const checked = wantsPackage;

                      setIsPackage(checked);

                      /*
                       * A PACKAGE CANNOT ALSO CARRY A BREAKDOWN.
                       *
                       * Its line items are its meetings — dates and a
                       * per-session price — so a second list would be a second
                       * answer to "what is being sold", and nothing reading the
                       * quote afterwards could say which one the client agreed
                       * to. The route refuses the combination; this is what
                       * stops the owner reaching it.
                       *
                       * The items themselves are KEPT, so switching back finds
                       * the work still there. Only the toggle is cleared, and
                       * only the ON state is ever sent.
                       */
                      if (checked) setUseDocument(false);

                      /*
                       * The same default the moment it is switched on, and
                       * undone when it is switched off: a one-off job has no
                       * reason to be due on receipt unless the owner said so.
                       */
                      if (!termsTouched) setTermsDays(checked ? 0 : null);

                      if (checked && !firstSession) {
                        /*
                         * Opens on a week today at 10:00 and generates the
                         * default six weekly meetings straight away, so the
                         * owner sees what the controls do rather than an empty
                         * panel they have to work out.
                         */
                        const nextWeek = shiftBusinessDateKey(
                          businessDateKey(new Date(), packageZone),
                          7
                        );
                        const first = `${nextWeek}T10:00`;
                        setFirstSession(first);
                        setSessionDates(
                          recurringLocalInputs(nextWeek, '10:00', cadence, sessionCount)
                        );
                      }

                      /* Turning it off drops the dates: leaving them staged
                         would send a package the owner just decided against. */
                      if (!checked) {
                        setSessionDates([]);
                        setFirstSession('');
                      }
                    }}
                    className={`rounded-lg border p-3 text-start transition-colors ${
                      on
                        ? 'border-[var(--v2-primary)] bg-[var(--v2-primary)]/10'
                        : 'border-[var(--v2-border)] bg-[var(--v2-surface)] hover:border-[var(--v2-text-muted)]'
                    } ${unavailable ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                  >
                    <span
                      className={`block text-sm font-bold ${
                        on ? 'text-[var(--v2-primary)]' : 'text-[var(--v2-text-primary)]'
                      }`}
                    >
                      {t(wantsPackage ? 'proposal.sell_series' : 'proposal.sell_job')}
                    </span>
                    <span className="mt-1 block text-[11px] leading-relaxed text-[var(--v2-text-secondary)]">
                      {t(wantsPackage ? 'proposal.sell_series_hint' : 'proposal.sell_job_hint')}
                    </span>
                    {/*
                      THE LINE THAT ANSWERS "how do I know what to choose".
                      Both branches' payment options, readable before either is
                      picked, so the money question is never discovered by
                      flipping something and watching the screen change.
                    */}
                    <span className="mt-2 block border-t border-dashed border-[var(--v2-border)] pt-2 text-[11px] text-[var(--v2-text-secondary)]">
                      {t(wantsPackage ? 'proposal.sell_series_pay' : 'proposal.sell_job_pay')}
                    </span>
                  </button>
                );
              })}
            </div>

            {/*
              A package needs a service, and this quote has none. The meetings
              are bookings and `scheduling_bookings.service_id` is NOT NULL, so
              rather than let the owner fill in ten dates that acceptance would
              refuse, the series card is disabled and this says why.
            */}
            {!serviceId && (
              <p className="mt-2.5 text-xs text-[var(--v2-text-secondary)]">
                {t('proposal.package_needs_service')}
              </p>
            )}

            {/*
              ───────────────────────────────────────────────────────────────
              THE OPTIONAL BREAKDOWN — ONE JOB ONLY.

              Rendered below the two cards rather than inside the chosen one,
              because those cards ARE buttons and a button cannot contain
              another control. `!isPackage` is what scopes it: a package's line
              items are its meetings, and a second list would be a second answer
              to "what is being sold" that nothing downstream could choose
              between.

              Switching to the series card clears it for the same reason — see
              the handler above.
              ───────────────────────────────────────────────────────────────
            */}
            {!isPackage && (
              <div className="mt-3 rounded-xl border border-[var(--v2-primary)]/35 bg-[var(--v2-primary)]/[0.06] p-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[var(--v2-text-primary)]">
                      {t('proposal.doc.toggle') || 'Build a detailed proposal'}
                    </span>
                    <span className="mt-0.5 block text-[11.5px] text-[var(--v2-text-secondary)]">
                      {t('proposal.doc.toggle_hint') || 'Letterhead, items and pricing'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    id="proposal-use-document"
                    aria-checked={useDocument}
                    aria-label={t('proposal.doc.toggle') || 'Build a detailed proposal'}
                    disabled={readOnly}
                    onClick={() => {
                      const next = !useDocument;
                      setUseDocument(next);
                      /* Opened empty, the first row is the thing to type in —
                         an empty table with an "add" button is a step nobody
                         needs. */
                      if (next && docItems.length === 0) {
                        setDocItems([
                          { id: `it_${Date.now().toString(36)}`, date: null, label: '', qty: 1, unitPrice: 0, body: [] },
                        ]);
                      }
                    }}
                    className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                      useDocument ? 'bg-[var(--v2-primary)]' : 'bg-[var(--v2-border)]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                        useDocument ? 'start-[18px]' : 'start-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/*
                  START FROM SOMETHING THAT WORKED.
                  ───────────────────────────────────────────────────────────
                  Only while nothing has been typed, because this REPLACES the
                  list. Only accepted quotes, because a sent-and-ignored one is
                  the owner's intention rather than a proven document.

                  Nothing was saved to make this possible: every accepted quote
                  is the template, which is why there is no "save as template"
                  button anywhere in this dialog.
                */}
                {useDocument && breakdownUntouched && reusable.length > 0 && (
                  <div className="mt-3 border-t border-[var(--v2-primary)]/25 pt-3">
                    <p className="mb-2 text-xs font-medium text-[var(--v2-text-secondary)]">
                      {t('proposal.doc.reuse_prompt')}
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {reusable.map(candidate => (
                        <button
                          key={candidate.id}
                          type="button"
                          onClick={() => {
                            /*
                             * Re-dated from today, with fresh ids — the source's
                             * dates have passed and its ids belong to it.
                             */
                            setDocItems(
                              rebaseItemDates(
                                reuseItems(
                                  candidate.content.items,
                                  () =>
                                    `it_${Date.now().toString(36)}_${Math.round(Math.random() * 1e6)}`
                                ),
                                localToday()
                              )
                            );
                            /*
                             * The TAX stays this business's current setting,
                             * not the one frozen on a quote from March. The
                             * route recomputes against the profile anyway, and
                             * taking the old rate would fail that check.
                             */
                          }}
                          className="flex items-center justify-between gap-3 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface)] px-3 py-2 text-start hover:border-[var(--v2-primary)]"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-[var(--v2-text-primary)]">
                              {candidate.title}
                            </span>
                            <span className="block text-[11.5px] text-[var(--v2-text-secondary)]">
                              {money(candidate.subtotal)} ·{' '}
                              {t('proposal.doc.reuse_items').replace(
                                '{n}',
                                String(candidate.itemCount)
                              )}{' '}
                              ·{' '}
                              {candidate.accepted === false
                                ? t('proposal.doc.reuse_sent')
                                : t('proposal.doc.reuse_accepted')}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {useDocument && (
                  <div className="mt-3 border-t border-[var(--v2-primary)]/25 pt-3">
                    <ProposalItemsEditor
                      items={docItems}
                      onChange={setDocItems}
                      tax={docTax}
                      formatMoney={money}
                      readOnly={readOnly}
                      t={t}
                      isRTL={isRTL}
                    />
                  </div>
                )}
              </div>
            )}

            {isPackage && (
              <div className="mt-3.5 flex flex-col gap-3.5">
                {/* The pattern: three short answers on one line where there is
                    room, each the width of what it holds. */}
                <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
                  <div>
                    <label
                      htmlFor="proposal-first-session"
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--v2-text-secondary)]"
                    >
                      {t('proposal.package_first')}
                    </label>
                    <Input
                      id="proposal-first-session"
                      type="datetime-local"
                      disabled={readOnly}
                      value={firstSession}
                      onChange={e => {
                        setFirstSession(e.target.value);
                        setSessionDates(regenerate(e.target.value, cadence, sessionCount, sessionDates));
                      }}
                      className="h-9 w-[12.5rem] bg-[var(--v2-surface)] text-[13px]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="proposal-session-count"
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--v2-text-secondary)]"
                    >
                      {t('proposal.package_how_many')}
                    </label>
                    <Input
                      id="proposal-session-count"
                      type="number"
                      min={1}
                      max={MAX_OCCURRENCES}
                      disabled={readOnly}
                      value={sessionCount}
                      onChange={e => {
                        const next = Math.min(
                          Math.max(Number(e.target.value) || 1, 1),
                          MAX_OCCURRENCES
                        );
                        setSessionCount(next);
                        setSessionDates(regenerate(firstSession, cadence, next, sessionDates));
                      }}
                      className="h-9 w-16 bg-[var(--v2-surface)] text-center text-[13px] tabular-nums"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="proposal-session-minutes"
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--v2-text-secondary)]"
                    >
                      {t('proposal.package_each_lasts')}
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="proposal-session-minutes"
                        type="number"
                        min={5}
                        max={1440}
                        step={5}
                        disabled={readOnly}
                        value={sessionMinutes}
                        onChange={e => setSessionMinutes(Number(e.target.value) || 60)}
                        className="h-9 w-16 bg-[var(--v2-surface)] text-center text-[13px] tabular-nums"
                      />
                      <span className="text-xs text-[var(--v2-text-secondary)]">
                        {t('proposal.package_minutes')}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-[var(--v2-text-secondary)]">
                    {t('proposal.package_repeats')}
                  </span>
                  {segment(
                    (['weekly', 'biweekly', 'monthly'] as Cadence[]).map(value => ({
                      value,
                      label: t(`proposal.package_cadence_${value}`),
                      active: cadence === value,
                      onClick: () => {
                        if (readOnly) return;
                        setSessionDates(regenerate(firstSession, value, sessionCount, sessionDates));
                        setCadence(value);
                      },
                    }))
                  )}
                </div>

                {/*
                  THE DATES THEMSELVES — generated, and every one editable.
                  Two columns, because a dozen of them in one column is a scroll
                  and a block the owner cannot take in at a glance. The owner's
                  real job here is the one week that is a holiday, and that is a
                  single picker rather than a re-plan.
                */}
                {sessionDates.length > 0 && (
                  <div
                    className="flex flex-col gap-2.5 border-t pt-3"
                    style={{ borderColor: `${MEETINGS_COLOR}26` }}
                  >
                    {/*
                      THE HEADLINE, so twelve dates do not have to be scanned to
                      find the one that is wrong.
                      ─────────────────────────────────────────────────────────
                      Counted, not listed: the rows themselves say which. Lost
                      wins over warned when both exist, because "two of these
                      will not be booked" is the sentence that changes what the
                      owner does next.
                    */}
                    {(lostCount > 0 || warnCount > 0) && (
                      <div
                        className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                          lostCount > 0
                            ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          {lostCount > 0
                            ? t('proposal.package_dates_lost').replace('{count}', String(lostCount))
                            : t('proposal.package_dates_warned').replace(
                                '{count}',
                                String(warnCount)
                              )}
                        </span>
                      </div>
                    )}

                    {/*
                      ─────────────────────────────────────────────────────────
                      WHICH HOUR BOOKS THE WHOLE SERIES.

                      A column per session, a row per hour of the working day,
                      and a mark saying whether that hour is free on that date.
                      A row of green is a series that books without a single
                      clash, and the owner picks it instead of repairing six
                      dates one at a time.

                      Only the HOUR changes when a row is pressed. The weekday
                      and the cadence are the owner's answers and are not
                      quietly rewritten underneath them.

                      Scrolls sideways in its own container so the dialog never
                      does — a phone gets the same grid, moved by a swipe.
                      ─────────────────────────────────────────────────────────
                    */}
                    {/*
                      The grid has nothing to draw because the business keeps no
                      hours on this weekday. Said out loud, where the grid was —
                      vanishing silently is what made this confusing.
                    */}
                    {seriesDayClosed && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          {t('proposal.package_day_closed').replace('{day}', seriesDayName)}
                        </span>
                      </div>
                    )}

                    {hourLanes.length > 1 && (
                      <div className="rounded-lg border border-[var(--v2-border)] bg-[var(--v2-bg)]">
                        <div className="border-b border-[var(--v2-border)] px-3 py-2">
                          <div className="text-xs font-bold text-[var(--v2-text-primary)]">
                            {t('proposal.package_hour_pick')}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--v2-text-muted)]">
                            {clearLane
                              ? t('proposal.package_hour_hint_clear').replace(
                                  '{time}',
                                  clearLane.hhmm
                                )
                              : t('proposal.package_hour_hint')}
                          </div>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-xs tabular-nums">
                            <thead>
                              <tr>
                                <th className="px-3 py-1.5 text-start text-[10px] font-semibold text-[var(--v2-text-muted)]">
                                  {t('proposal.package_hour_col')}
                                </th>
                                {sessionDates.map((local, index) => (
                                  <th
                                    key={`h-${index}`}
                                    className="px-1 py-1.5 text-center text-[10px] font-semibold text-[var(--v2-text-muted)]"
                                  >
                                    {local.slice(8, 10)}/{local.slice(5, 7)}
                                  </th>
                                ))}
                                <th />
                              </tr>
                            </thead>
                            <tbody>
                              {hourLanes.map(lane => (
                                <tr
                                  key={lane.hhmm}
                                  onClick={() => {
                                    setFirstSession(`${sessionDates[0].slice(0, 10)}T${lane.hhmm}`);
                                    setSessionDates(lane.dates);
                                  }}
                                  className={`cursor-pointer border-t border-[var(--v2-border)] transition-colors ${
                                    lane.isChosen
                                      ? 'bg-[var(--v2-primary)]/10'
                                      : 'hover:bg-[var(--v2-surface)]'
                                  }`}
                                >
                                  <td
                                    className={`whitespace-nowrap px-3 py-1.5 font-semibold ${
                                      lane.isChosen
                                        ? 'text-[var(--v2-primary)]'
                                        : lane.blocked === 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-[var(--v2-text-muted)]'
                                    }`}
                                  >
                                    {lane.hhmm}
                                  </td>

                                  {lane.verdicts.map((verdict, index) => (
                                    <td key={index} className="px-1 py-1.5 text-center">
                                      <span
                                        aria-hidden
                                        className={`inline-block h-4 w-4 rounded ${
                                          verdict === null
                                            ? 'bg-emerald-500/20'
                                            : verdict === 'checking'
                                              ? 'bg-[var(--v2-border)]'
                                              : verdict === 'taken' || verdict === 'past'
                                                ? 'bg-red-500/25'
                                                : 'bg-[var(--v2-border)]'
                                        }`}
                                      />
                                    </td>
                                  ))}

                                  <td className="whitespace-nowrap px-3 py-1.5 text-[11px] text-start">
                                    {lane.checking ? (
                                      <span className="text-[var(--v2-text-muted)]">
                                        {t('proposal.package_date_checking')}
                                      </span>
                                    ) : lane.blocked === 0 ? (
                                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                        {t('proposal.package_hour_all_free')}
                                      </span>
                                    ) : (
                                      <span className="text-[var(--v2-text-muted)]">
                                        {t('proposal.package_hour_blocked').replace(
                                          '{count}',
                                          String(lane.blocked)
                                        )}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
                      {sessionDates.map((local, index) => {
                        const problem = sessionProblems[index];
                        const tone = problemTone(problem);

                        return (
                          /*
                            The whole cell carries the problem, not a line of
                            small print under it: a tinted ground, a coloured
                            field, and the message at a size somebody reads.
                          */
                          <div
                            key={index}
                            className={`rounded-lg px-1.5 py-1 ${
                              tone === 'lost'
                                ? 'bg-red-500/10'
                                : tone === 'warn'
                                  ? 'bg-amber-500/10'
                                  : ''
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`w-5 shrink-0 text-[11px] font-semibold tabular-nums ${
                                  tone === 'lost'
                                    ? 'text-red-600 dark:text-red-400'
                                    : tone === 'warn'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-[var(--v2-text-muted)]'
                                }`}
                              >
                                {index + 1}
                              </span>
                              <Input
                                type="datetime-local"
                                disabled={readOnly}
                                value={local}
                                onChange={e => {
                                  const next = [...sessionDates];
                                  next[index] = e.target.value;
                                  setSessionDates(next);
                                }}
                                className={`h-8 w-[12.5rem] bg-[var(--v2-surface)] text-[12.5px] ${
                                  tone === 'lost'
                                    ? 'border-red-500/70 focus:border-red-500'
                                    : tone === 'warn'
                                      ? 'border-amber-500/70 focus:border-amber-500'
                                      : ''
                                }`}
                              />
                              {!readOnly && sessionDates.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSessionDates(sessionDates.filter((_, i) => i !== index));
                                    setSessionCount(sessionDates.length - 1);
                                  }}
                                  /* Always visible, quietly. `opacity-0` with
                                     a `group-hover` that has no `group` parent
                                     left it invisible-but-clickable on a phone,
                                     which is worse than a grey icon. */
                                  className="shrink-0 rounded-md p-1 text-[var(--v2-text-muted)] transition-colors hover:bg-[var(--v2-surface)] hover:text-[var(--v2-text-secondary)]"
                                  aria-label={t('proposal.package_remove_date')}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>

                            {/*
                              Under its own date, inside its own cell. Each
                              kind says the specific thing: a closed day names
                              the owner's reason, a wrong hour names the hours
                              that ARE open, and a taken slot says it will not
                              be booked — because acceptance would skip it.
                            */}
                            {problem === 'checking' && (
                              /* Said, not hidden: with no answer yet, silence
                                 would read as "this date is free" — which is
                                 the thing that made the clash warning look
                                 unreliable. */
                              <p className="mt-1 ms-[1.625rem] text-xs leading-snug text-[var(--v2-text-muted)]">
                                {t('proposal.package_date_checking')}
                              </p>
                            )}

                            {problem && problem !== 'empty' && problem !== 'checking' && (
                              <p
                                className={`mt-1 ms-[1.625rem] flex items-start gap-1.5 text-xs font-medium leading-snug ${
                                  tone === 'lost'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                {problem === 'past'
                                  ? t('proposal.package_date_past')
                                  : problem === 'taken'
                                    ? t('proposal.package_date_taken')
                                    /* Truthiness, not `in`: both verdicts are
                                       object literals and TypeScript gives the
                                       union an optional key for each, so `in`
                                       does not narrow and `.start` reads as
                                       possibly undefined. */
                                    : problem.outside
                                      ? t('proposal.package_date_outside')
                                          .replace('{start}', problem.outside.start)
                                          .replace('{end}', problem.outside.end)
                                      : `${t('scheduling.closed')}${
                                          problem.closed.reason ? ` · ${problem.closed.reason}` : ''
                                        }`}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="text-xs text-[var(--v2-text-secondary)]">
                      {t('proposal.package_count')
                        .replace('{count}', String(sessionDates.length))
                        .replace('{minutes}', String(sessionMinutes))}
                    </p>
                  </div>
                )}

                {/* Nothing to show yet: the first date is what starts it. */}
                {sessionDates.length === 0 && (
                  <p className="text-xs text-[var(--v2-text-secondary)]">
                    {t('proposal.package_pick_first')}
                  </p>
                )}
              </div>
            )}
          </div>

          {/*
            THE MONEY COMES AFTER THE FORK.

            These two fields used to sit ABOVE "what are you selling?", which
            was harmless while the total was always typed. It stops being
            harmless once a detailed proposal can derive it: the owner would
            fill the total, scroll past it, pick a sell type, open the builder
            — and watch a field they had already answered rewrite itself.

            Asking what the job IS before asking what it costs also reads the
            way the owner thinks: the kind of work decides how it is priced,
            not the other way round.
          */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              {/* `htmlFor`/`id`, which this pair never had: the label was not
                  associated with the field, so a screen reader announced an
                  unnamed input and clicking the word did not focus it. */}
              <label
                htmlFor="proposal-total"
                className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2"
              >
                {t('proposal.field.total')}
                <RequiredMark />
              </label>
              <Input
                id="proposal-total"
                value={total}
                onChange={e => setTotal(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                className="tabular-nums"
                /*
                  Read-only while a breakdown is feeding it, because the two
                  cannot both be the authority. Typing here would be silently
                  overwritten on the next keystroke in the items, which is
                  worse than refusing the edit.
                */
                readOnly={useDocument}
                aria-describedby={useDocument ? 'proposal-total-derived' : undefined}
              />
              {useDocument && (
                <p
                  id="proposal-total-derived"
                  className="mt-1.5 text-[11.5px] text-[var(--v2-primary)]"
                >
                  {t('proposal.doc.derived') || 'Worked out from the items in the proposal'}
                </p>
              )}
            </div>
            <div className="min-w-0">
              {/*
                Marked required, and told why when it is wrong.

                The field became mandatory without saying so, and `min` on a
                date input is advisory — a typed date is accepted by the control
                and simply marks it invalid. So an owner could type last month,
                see nothing, and find Send quietly disabled with no reason given
                anywhere on the screen. A disabled button with no explanation is
                the worst of both: it refuses and it will not say what for.
              */}
              <label
                htmlFor="proposal-valid-until"
                className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2"
              >
                {t('proposal.field.valid_until')}
                <RequiredMark />
              </label>
              {/*
                `max` is not decoration.

                A native date input accepts a five-digit year — type a 6 in
                front of 2026 and the browser submits "62026-09-10" without
                complaint. Three quotes in this database carry exactly that, and
                every screen that shows one reads "10 בספט׳ 62026". The API
                refuses it now too; this stops it a step earlier, where the
                person can still see what they typed.
              */}
              {/*
                And `min` is not decoration either.

                The ceiling above was added without a floor, so the field took
                any past date. Expiry is COMPUTED from this rather than stored,
                so a quote dated yesterday is expired the moment it is sent: the
                client opens the link and reads that it is no longer available,
                having never seen it. One live quote is exactly that — valid
                until the 11th, sent on the 12th.

                Local date, not UTC: the browser compares `min` against what the
                owner sees in their own calendar, and a UTC floor would grey out
                their own today west of Greenwich.
              */}
              <Input
                id="proposal-valid-until"
                type="date"
                required
                value={validUntil}
                min={localToday()}
                max={`${new Date().getFullYear() + 10}-12-31`}
                onChange={e => setValidUntil(e.target.value)}
                aria-invalid={!expiryValid}
                aria-describedby={!expiryValid ? 'proposal-valid-until-error' : undefined}
                className={!expiryValid ? 'border-red-400 focus-visible:ring-red-400' : undefined}
              />
              {/*
                Said only once the owner has typed something. An empty field on
                a form they have just opened is not an error yet, and colouring
                it red before they have touched it is nagging rather than
                helping — the asterisk already says it will be needed.
              */}
              {validUntil.length > 0 && !expiryValid && (
                <p
                  id="proposal-valid-until-error"
                  role="alert"
                  className="mt-1.5 text-[12px] text-red-600"
                >
                  {t('proposal.field.valid_until_past') ||
                    'That date has already passed. A quote has to stay open until at least today.'}
                </p>
              )}
            </div>
          </div>

          {/* How the money arrives. */}
          <div>
            <label className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2">
              {/*
                A DIFFERENT QUESTION DESERVES A DIFFERENT WORD.

                Both branches sat under `איך משלמים`, so the two option sets
                read as rival answers to one question rather than as answers to
                two. A job is asked HOW the money is arranged; a series is
                asked WHEN it is taken, because the arrangement is already
                settled by the meetings.
              */}
              {t(isPackage ? 'proposal.field.payment_when' : 'proposal.field.payment')}
            </label>

            {/*
              ─────────────────────────────────────────────────────────────────
              A PACKAGE IS ASKED A DIFFERENT QUESTION.
              `תשלום אחד / לפי שלבים / בתשלומים` is the right question for a
              JOB: one payment, phases of work, or periods of time. A block of
              ten meetings has no phases and no periods — it has meetings, and
              the only two answers that mean anything are the two this offers:
              the whole block before the first one, or each one as it happens.
              A quote with no meetings keeps all three, untouched.
              ─────────────────────────────────────────────────────────────────
            */}
            {isPackage ? (
              <>
                {segment(
                  (['upfront', 'per_session'] as PackagePay[]).map(option => ({
                    value: option,
                    label: t(`proposal.package_pay_${option}`),
                    active: packagePay === option,
                    onClick: () => {
                      setPackagePay(option);

                      /*
                       * A PACKAGE IS DUE ON RECEIPT, either way, unless the
                       * owner says otherwise.
                       *
                       * `מראש` means before the first meeting, and the business
                       * default — 45 days on the account this was found on —
                       * would leave the hours held and the meetings unconfirmed
                       * for six weeks.
                       *
                       * `אחרי כל פגישה` means paying for the session that just
                       * happened. The invoice goes out the moment the owner
                       * marks it held, so a 45-day term turns "after each
                       * meeting" into "six weeks after each meeting" — which is
                       * not what either side read.
                       *
                       * A DEFAULT, not a rule: once the owner has answered the
                       * terms themselves, nothing moves them again.
                       */
                      if (!termsTouched) setTermsDays(0);
                    },
                  }))
                )}

                {/*
                  The consequence, which is the part that was missing: whether
                  the client pays before the first meeting, and when the
                  meetings become confirmed. Those differ between the two
                  answers and nothing on the screen said so.
                */}
                <p className="mt-2 text-xs leading-relaxed text-[var(--v2-text-secondary)]">
                  {packagePay === 'per_session'
                    ? t('proposal.package_pay_per_session_why').replace(
                        '{each}',
                        perSessionAmount ? money(perSessionAmount) : '—'
                      )
                    : t('proposal.package_pay_upfront_why')}
                </p>
              </>
            ) : (
              segment(
                (['single', 'milestones', 'installments'] as ShapeKind[]).map(option => ({
                  value: option,
                  label: t(`proposal.shape.${option}`),
                  active: kind === option,
                  onClick: () => {
                    setKind(option);
                    if (option === 'milestones' && stages.length === 0) {
                      applyPreset('deposit_balance');
                    }
                  },
                }))
              )
            )}
          </div>

          {!isPackage && kind === 'installments' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2">
                  {t('proposal.field.count')}
                </label>
                <Input
                  type="number"
                  min={2}
                  max={24}
                  value={installmentCount}
                  onChange={e => setInstallmentCount(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2">
                  {t('proposal.field.frequency')}
                </label>
                <select
                  disabled={readOnly}
                  value={frequency}
                  onChange={e => setFrequency(e.target.value as typeof frequency)}
                  className="w-full rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface)] px-3 py-2 text-sm text-[var(--v2-text-primary)]"
                >
                  {(['weekly', 'biweekly', 'monthly', 'quarterly'] as const).map(f => (
                    <option key={f} value={f}>
                      {t(`proposal.frequency.${f}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* A block of sessions has no phases to bill against. */}
          {!isPackage && kind === 'milestones' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-[var(--v2-text-primary)]">
                  {t('proposal.field.stages')}
                  {kind === 'milestones' && <RequiredMark />}
                </label>
                {/*
                  The same segmented control as the two above.
                  ─────────────────────────────────────────────────────────────
                  `active` is computed from the stages rather than remembered:
                  these apply a split, and the owner can edit any percentage
                  afterwards. A segment that stayed lit after the numbers had
                  been changed would be claiming a split that is no longer
                  there, so it un-lights the moment they diverge.
                */}
                {segment(
                  (Object.keys(PRESETS) as Array<keyof typeof PRESETS>).map(key => {
                    const preset = PRESETS[key];
                    const matches =
                      stages.length === preset.length &&
                      preset.every((p, i) => Number(stages[i]?.percent) === p.percent);
                    return {
                      value: key,
                      label: preset.map(p => p.percent).join('/'),
                      active: matches,
                      onClick: () => applyPreset(key),
                    };
                  })
                )}
              </div>

              {stages.map((stage, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    value={stage.label}
                    onChange={e => updateStage(index, { label: e.target.value })}
                    placeholder={t('proposal.field.stage_label')}
                    maxLength={120}
                    className="flex-1"
                  />
                  <div className="relative w-20 shrink-0">
                    <Input
                      value={stage.percent}
                      onChange={e => updateStage(index, { percent: e.target.value })}
                      inputMode="decimal"
                      className="tabular-nums pe-6"
                    />
                    <span className="pointer-events-none absolute inset-y-0 end-2 flex items-center text-xs text-[var(--v2-text-secondary)]">
                      %
                    </span>
                  </div>
                  {/* The money each stage is worth. A percentage is what the
                      owner types; an amount is what they are agreeing to. */}
                  <span className="w-24 shrink-0 text-end text-sm tabular-nums text-[var(--v2-text-secondary)]">
                    {totalValid ? money(stageAmount(stage.percent)) : '—'}
                  </span>
                  <button
                    disabled={readOnly}
                    type="button"
                    onClick={() => setStages(prev => prev.filter((_, i) => i !== index))}
                    className="shrink-0 p-1.5 text-[var(--v2-text-secondary)] hover:text-red-500"
                    aria-label={t('proposal.remove_stage')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}

              <button
                disabled={readOnly}
                type="button"
                onClick={() => setStages(prev => [...prev, { label: '', percent: '' }])}
                className="flex items-center gap-1.5 text-sm text-[var(--v2-primary)]"
              >
                <Plus className="w-4 h-4" />
                {t('proposal.add_stage')}
              </button>

              {/* The rule, stated while it is being broken rather than at the
                  moment of sending. The shortfall is named in percent AND in
                  money — "10% missing" is abstract; "₪6,000 unaccounted for" is
                  the number the owner recognises. */}
              {!splitComplete && stages.length > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>
                    {t('proposal.split_incomplete')} {percentSum.toFixed(2).replace(/\.?0+$/, '')}%
                    {totalValid && (
                      <> · {money(Math.abs(totalNumber - (totalNumber * percentSum) / 100))}</>
                    )}
                  </span>
                </div>
              )}
            </div>
          )}

          {/*
            When it has to be paid.
            ───────────────────────────────────────────────────────────────────
            AFTER the shape, because that is the order the question makes sense
            in: the terms mean something different for each arrangement, and
            above it they were a deadline for an invoice nobody had described
            yet.

            They are relevant to EVERY shape, which is easy to doubt and worth
            recording. A single payment: the deadline for its one invoice. A
            staged plan: the deadline for the deposit, and then for each
            milestone from the moment the owner bills it — a milestone has no
            date of its own, so `billStage` falls back to these terms. An
            instalment plan: the first period is due after them and the cadence
            steps from there, so changing them moves the whole schedule.
          */}
          <div>
            <label className="block text-sm font-medium text-[var(--v2-text-primary)] mb-2">
              {t('proposal.field.terms')}
            </label>
            {/* The same segmented control, so the two questions on this
                screen read as one form rather than two. */}
            {segment([
              {
                value: 'default',
                // Names its number, so "default" is not a word the owner has to
                // go and look up.
                label: t('proposal.terms_default').replace('{days}', String(defaultTermsDays)),
                active: termsDays === null,
                onClick: () => {
                  setTermsDays(null);
                  setTermsTouched(true);
                },
              },
              ...PAYMENT_TERMS_PRESETS.filter(preset => preset.days >= 0).map(preset => ({
                value: preset.value,
                label: t(`invoice.payment_terms_values.${preset.key}`),
                active: termsDays === preset.days,
                onClick: () => {
                  setTermsDays(preset.days);
                  setTermsTouched(true);
                },
              })),
            ])}

            {/*
              What they actually govern, which the label alone does not say:
              "payment terms" reads as a property of one invoice, and for stages
              and instalments it is the deadline applied to every bill.
            */}
            <p className="mt-2 text-xs text-[var(--v2-text-secondary)]">{t(termsHintKey)}</p>
          </div>

          {/*
            Ask the client to sign.
            ─────────────────────────────────────────────────────────────────
            Outside the עבודה אחת card, deliberately — unlike the breakdown.
            A signature records consent to TERMS, and a client buying ten
            meetings agrees to terms exactly as one buying a renovation does,
            so this is offered on both branches and with or without a document.

            Off by default. Declining is never gated either way: a client who
            will not sign must still be able to say no.
          */}
          <div className="rounded-lg border border-[var(--v2-border)] px-3 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <label htmlFor="proposal-requires-signature" className="min-w-0 cursor-pointer">
                <span className="block text-sm font-medium text-[var(--v2-text-primary)]">
                  {t('proposal.sign.require')}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--v2-text-secondary)]">
                  {t('proposal.sign.require_hint')}
                </span>
              </label>
              <button
                type="button"
                role="switch"
                id="proposal-requires-signature"
                aria-checked={requiresSignature}
                aria-label={t('proposal.sign.require')}
                disabled={readOnly}
                onClick={() => setRequiresSignature(v => !v)}
                className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                  requiresSignature ? 'bg-[var(--v2-primary)]' : 'bg-[var(--v2-border)]'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                    requiresSignature ? 'start-[18px]' : 'start-0.5'
                  }`}
                />
              </button>
            </div>
          </div>

          {/*
            The proposal document.
            ─────────────────────────────────────────────────────────────────
            Last in the form, because it is the last thing an owner does: they
            write the price, then attach the paperwork that justifies it.
          */}
          <div className="rounded-lg border border-[var(--v2-border)] px-3 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <label htmlFor="attach-proposal-document" className="min-w-0 cursor-pointer">
                <span className="block text-sm font-medium text-[var(--v2-text-primary)]">
                  {t('proposal.attach_document')}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--v2-text-secondary)]">
                  {t('proposal.attach_document_hint')}
                </span>
              </label>

              {/*
                Pinned to LTR, as in DailyBriefingCard.
                The shared Switch moves its thumb with a fixed rightward
                `translate-x-[20px]`. Inside this RTL dialog the track itself
                lays out right-to-left, so the thumb would start at the right
                edge and that shift would carry it clean out of the track. The
                row around it still mirrors, so the control stays on the correct
                side of its label.
              */}
              <div dir="ltr" className="mt-0.5 shrink-0">
                <Switch
                  disabled={readOnly}
                  id="attach-proposal-document"
                  checked={attachDocument}
                  onCheckedChange={checked => {
                    setAttachDocument(checked);
                    // Turning it off drops the file too — leaving it staged
                    // would send a document the owner had just decided against.
                    if (!checked) {
                      setFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }
                  }}
                />
              </div>
            </div>

            {attachDocument && (
              <div className="mt-3">
                <input
                  disabled={readOnly}
                  ref={fileInputRef}
                  type="file"
                  /* From the same list the store enforces. It read
                     `.pdf,.doc,.docx,image/*`, which was narrower and wider
                     than the truth at once: it hid the spreadsheets and text
                     files the store accepts, and offered every image format
                     in existence including several it refuses. */
                  accept={ATTACHABLE_ACCEPT}
                  className="hidden"
                  onChange={e => {
                    const chosen = e.target.files?.[0];
                    if (!chosen) return;
                    // Checked here rather than on send: an owner who picks a
                    // 40MB file should be told immediately, not after they have
                    // finished writing the quote.
                    if (chosen.size > MAX_FILE_MB * 1024 * 1024) {
                      setError(t('proposal.error_file_too_big').replace('{max}', String(MAX_FILE_MB)));
                      e.target.value = '';
                      return;
                    }
                    /*
                      AND THE TYPE, for the same reason the size is checked here.
                      ──────────────────────────────────────────────────────────
                      `accept` above is a FILTER, not a rule: on a phone the
                      share sheet routinely offers files it does not match, and
                      "image/*" covers formats the store does not take anyway.
                      Without this the first word of the refusal came after the
                      owner had written the whole quote and pressed Send.

                      Only a type the browser actually reported. A file whose
                      type the browser cannot determine arrives as an empty
                      string, and guessing from the name here would reject
                      things the server would have taken — so an unknown type is
                      allowed through and the server, which has the file, is
                      left to answer.
                    */
                    if (chosen.type && !ATTACHABLE_DOCUMENT_TYPES.includes(chosen.type)) {
                      /* Naming the kind, because "not supported" on its own
                         leaves the owner guessing which of the two files they
                         were about to send is the problem. */
                      setError(
                        (t('proposal.error_file_type') || 'This kind of file cannot be attached: {type}')
                          .replace('{type}', chosen.type)
                      );
                      e.target.value = '';
                      return;
                    }
                    setError(null);
                    setFile(chosen);
                  }}
                />

                {file ? (
                  <div className="flex items-center gap-2 rounded-lg bg-[var(--v2-surface)] px-3 py-2">
                    <Paperclip className="h-4 w-4 shrink-0 text-[var(--v2-text-secondary)]" />
                    <span className="flex-1 truncate text-sm text-[var(--v2-text-primary)]">
                      {file.name}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-[var(--v2-text-secondary)]">
                      {(file.size / 1024 / 1024).toFixed(1)} MB
                    </span>
                    <button
                      disabled={readOnly}
                      type="button"
                      onClick={() => {
                        setFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="shrink-0 p-1 text-[var(--v2-text-secondary)] hover:text-red-500"
                      aria-label={t('proposal.remove_file')}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    disabled={readOnly}
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--v2-border)] px-3 py-3 text-sm text-[var(--v2-text-secondary)] transition-colors hover:border-[var(--v2-primary)] hover:text-[var(--v2-primary)]"
                  >
                    <Paperclip className="h-4 w-4" />
                    {t('proposal.choose_file')}
                  </button>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
          </fieldset>
        </div>

        {/* The document, beside the offer. Hidden below md: two columns in a
            phone-width dialog leaves neither of them usable. */}
        {file && previewUrl && (
          <div
            className="hidden min-w-0 flex-1 flex-col border-s md:flex"
            style={{ borderColor: 'var(--v2-border)', background: 'var(--v2-surface)' }}
          >
            <div
              className="flex items-center gap-2 border-b px-4 py-2.5"
              style={{ borderColor: 'var(--v2-border)' }}
            >
              <Paperclip className="h-4 w-4 shrink-0 text-[var(--v2-text-secondary)]" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--v2-text-primary)]">
                {file.name}
              </span>
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 text-xs text-[var(--v2-primary)] hover:underline"
              >
                {t('proposal.open_in_tab')}
              </a>
            </div>

            <div className="min-h-0 flex-1 overflow-auto p-3">
              <DocumentPreviewBody
                url={previewUrl}
                name={file.name}
                mimeType={file.type}
                t={t}
              />
            </div>
          </div>
        )}
        </div>

        {/*
          Footer to the service editor's pattern: raised bar, outlined neutral
          cancel, outlined-and-tinted primary. Not a filled button — the same
          reasoning the configuration dialog records, that a filled action in
          one dialog reads as a different product from an outlined one in its
          neighbour.
        */}
        <div className="flex-shrink-0 flex justify-end gap-3 p-4 sm:p-6 border-t border-[var(--v2-border)] bg-[var(--v2-surface)]">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="px-5 py-2.5 text-sm font-medium text-[var(--v2-text-secondary)] hover:text-[var(--v2-text-primary)] bg-[var(--v2-bg)] border border-[var(--v2-border)] hover:bg-[var(--v2-surface-hover)] transition-all disabled:opacity-50"
            style={{ borderRadius: 'var(--v2-radius-button)' }}
          >
            {t('proposal.cancel')}
          </button>
          {/*
            ── NOTHING ACTS FROM A VIEW ──────────────────────────────────────
            A "revise" button stood here, and it was removed because it read as
            an edit and this product has none: saving a quote always CREATES a
            new row linked to the old by `supersedes_id`, and the API refuses
            outright once a client has accepted one. The label said
            "update the quote" for an action that supersedes it.

            Opening a quote is now reading it, and that is the whole of it. The
            way to replace one is the card's own "send a quote", which opens
            this same builder with the same `supersedesId` — one door, named
            for what it does.
          */}
          {/* ── THE MEETING, CLOSED ON THE WAY PAST ──────────────────────────
              Beside Send rather than buried in the form: it describes what this
              press will ALSO do, so it has to be where the press is.

              Hidden entirely when there is nothing to close — a meeting still
              ahead, or one already answered. An offer to record something that
              is already recorded is noise. */}
          {!readOnly && offerMarkHeld && onMarkHeld && (
            <label
              className="flex items-center gap-2 text-sm cursor-pointer select-none me-auto"
              style={{ color: 'var(--v2-text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={alsoMarkHeld}
                onChange={e => setAlsoMarkHeld(e.target.checked)}
                className="h-4 w-4 cursor-pointer"
                style={{ accentColor: 'var(--v2-primary)' }}
              />
              <span>
                {t('proposal.also_mark_held') || 'Also mark the meeting as held'}
                <span
                  className="block text-xs"
                  style={{ color: 'var(--v2-text-muted)' }}
                >
                  {t('proposal.also_mark_held_hint') || 'The meeting has passed and is not marked yet'}
                </span>
              </span>
            </label>
          )}

          {!readOnly && (
          <button
            type="button"
            onClick={handleSend}
            disabled={!canSend}
            className="flex items-center gap-2 px-5 py-2.5 text-sm font-medium border transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              borderRadius: 'var(--v2-radius-button)',
              color: 'var(--v2-primary)',
              borderColor: 'var(--v2-primary)',
              background: 'color-mix(in srgb, var(--v2-primary) 10%, transparent)',
            }}
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                <Send className="w-4 h-4" />
                {t('proposal.send')}
              </>
            )}
          </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

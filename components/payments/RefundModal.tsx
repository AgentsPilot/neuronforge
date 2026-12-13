'use client';

/**
 * RefundModal
 *
 * Modal for processing full or partial refunds.
 * Optionally supports deleting the associated booking after refund (for CRM drawer).
 */

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { SwitchRow } from './SwitchRow';
import { REFUND_REASON_KEYS } from '@/lib/payments/refundReasons';
import { CancelPlanModal } from './CancelPlanModal';
import { Input } from '@/components/ui/input';
import { Ban, Banknote, Loader2, AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { STOP_REASONS, cancelReasonKey, type StopReason } from '@/lib/business-os/cancellationReasons';
/* Type only: the Needs-you row a refund answers (Learning Loop Phase A, C6-1). */
import type { NeedsYouReactionContext } from '@/lib/business-os/gaps/reactionContext';

/**
 * One refundable charge, as the DIALOG holds it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Deliberately not `RefundablePayment` from `lib/payments/refundableBookings`.
 * That module imports `supabaseServer`, and CLAUDE.md rule 1 keeps server-side
 * modules out of `'use client'` components — `describePayment` named the server
 * type and nothing imported it, which is why the typecheck could not find it.
 *
 * `components/public/RefundPanel` already answered this the same way, with a
 * row type of its own that "mirrors `RefundablePayment` on the server". This is
 * that pattern, and it is the shape the `payments` state was already declaring
 * inline — named here so the state and the label it feeds cannot drift.
 * ─────────────────────────────────────────────────────────────────────────────
 */
type ModalPayment = {
  id: string;
  remaining: number;
  amount: number;
  currency: string | null;
  method: string | null;
  paid_at: string | null;
  invoice_number: string | null;
  /**
   * Which period of a payment plan this charge is, where it is one.
   *
   * Both or neither — the endpoint sends them together or not at all, because
   * "payment 1 of nothing" says less than the date alone.
   */
  installment_number?: number;
  installment_count?: number;
};

interface RefundModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * What is being refunded. Exactly one is needed — the server resolves the
   * payment behind an invoice or a booking, so a caller that only knows an
   * invoice does not have to go looking for its transaction first.
   */
  transactionId?: string;
  invoiceId?: string;
  originalAmount: number;
  currency: string;
  alreadyRefunded?: number;
  contactName?: string;
  onSuccess?: (deleteBooking?: boolean) => void;
  onError?: (error: string) => void;
  // Optional: for CRM drawer integration - show delete booking toggle
  bookingId?: string;
  showDeleteBookingOption?: boolean;
  /**
   * The booking's current status, so a terminal one is not offered a cancellation.
   *
   * Absent means unknown, which keeps the old behaviour for any caller not yet
   * updated — the option shows. Better than hiding a control somebody needs
   * because a prop was not threaded.
   */
  bookingStatus?: string;
  /**
   * The OUTCOME, which is where "this is over" actually lives.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `bookingStatus` alone cannot answer it. Marking a booking complete writes
   * `meeting_status: 'held'` and deliberately leaves `status` at `confirmed` —
   * that separation is the point of the outcome column — so a course handed
   * over an hour ago still reads `confirmed` and sailed through the
   * cancellable check below.
   *
   * Which is the exact thing the comment there warns against: the toggle posts
   * `cancel_booking`, and a client who paid and received the service would have
   * been emailed that their order was cancelled.
   *
   * Undefined keeps the old behaviour, so a caller that has not been updated
   * loses nothing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  bookingMeetingStatus?: string | null;
  /**
   * This booking has no appointment: a course, a training block, anything the
   * client buys without an hour to attend.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Only the toggle's description reads it, and only to stop promising
   * something that cannot happen. "משחרר את הזמן" — frees the slot — is the
   * first thing the owner is told about cancelling, and a product has no slot
   * to free, so the sentence describes a different service than the one in
   * front of them.
   *
   * Undefined keeps the appointment wording, which is right for every caller
   * that has not been told otherwise.
   * ───────────────────────────────────────────────────────────────────────────
   */
  bookingUnscheduled?: boolean;
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * OPENED ALREADY ANSWERED.
   *
   * A caller that already knows the figure and the reason — the refund card,
   * where an agent worked out one and the client gave the other — fills them
   * in rather than making the owner retype facts the system holds.
   *
   * All optional, and all only a STARTING POINT: every control stays editable,
   * the server still caps the amount, and nothing here can make this dialog do
   * something it could not do before. Omitted, it behaves exactly as it always
   * has, which is what every other caller relies on.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /** Open on the partial tab, rather than "refund everything". */
  startPartial?: boolean;
  /** The figure to start from, in major units. Capped by the server as ever. */
  prefillAmount?: number;
  /**
   * The payment the CLIENT named in the portal, where they named one.
   *
   * The picker opens on it instead of asking the owner which charge to return
   * about a booking whose client has already said. Matched against the rows the
   * endpoint returns, so an id that no longer refunds simply leaves the picker
   * as it was rather than selecting nothing visible.
   */
  prefillPaymentId?: string;
  /** One of `REFUND_REASON_KEYS`. Anything else is ignored rather than shown. */
  prefillReasonKey?: string;
  /** The sentence the key cannot carry — usually the client's own words. */
  prefillReasonNote?: string;
  /**
   * The Needs-you row this refund answers, when the dialog was opened from one
   * (Learning Loop Phase A, SA carry C6-1). Forwarded in the POST body, so the
   * refunds route records the owner's reaction after the refund succeeds
   * (SR-9). Absent from every other surface, which records nothing.
   */
  needsYou?: NeedsYouReactionContext;
  isRTL?: boolean;
}

/**
 * Which sentence a booking-level refund should show, if any.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A PURE FUNCTION BECAUSE THIS DECISION HAS BEEN WRONG TWICE.
 *
 * First it said "all {count} payments will be refunded in full" while naming
 * the figure for one of them, because money it could not return was left out of
 * the total but not out of the sentence. Then, once blocked money was counted,
 * a payment ALREADY refunded counted as blocked and it offered to return "the
 * remaining ₪0.00".
 *
 * Both were decisions about which of three sentences to use, made inline in
 * JSX where only a human reading the whole expression could check them. Here
 * they can be enumerated — and a proposal may carry ten stages, so "every N"
 * means every N, not two.
 *
 * THE RULES
 *
 *   · money still held that cannot be returned here  → `manual` when it all
 *     arrived one way and we can name it, `partial` otherwise
 *   · several payments coming back, nothing held     → `plain`, which is the
 *     only variant carrying a count, and therefore the only one that must
 *     never see 1
 *   · one coming back and the rest already settled   → nothing: the ordinary
 *     single-payment dialog is already accurate
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function groupNoticeVariant(input: {
  /** How many payments this refund will actually return. */
  refundableCount: number;
  /** Money still held that this refund cannot return. Zero when there is none. */
  blockedAmount: number;
  /** The single method it all arrived by, when there is one. */
  blockedMethod: string | null;
}): 'manual' | 'partial' | 'plain' | null {
  if (input.blockedAmount > 0) return input.blockedMethod ? 'manual' : 'partial';

  return input.refundableCount > 1 ? 'plain' : null;
}

export function RefundModal({
  isOpen,
  onClose,
  transactionId,
  invoiceId,
  originalAmount,
  currency,
  alreadyRefunded = 0,
  contactName,
  onSuccess,
  onError,
  bookingId,
  showDeleteBookingOption = false,
  bookingStatus,
  bookingMeetingStatus,
  bookingUnscheduled,
  isRTL = false,
  startPartial,
  prefillAmount,
  prefillPaymentId,
  prefillReasonKey,
  prefillReasonNote,
  needsYou,
}: RefundModalProps) {
  const { t, language } = useLanguage();
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * WHICH QUESTION THE OWNER IS ON.
   *
   * 1 how much · 2 why · 3 what else happens · 4 read it back
   *
   * This dialog moves money and cannot be undone, and every field of it used to
   * be on screen at once with the red button among them. The only thing between
   * a therapist and an irreversible payment was how carefully they read.
   *
   * NOTHING ABOUT THE LOGIC CHANGED. Every piece of state, every guard and the
   * submit path are exactly as they were; this decides only what is VISIBLE at
   * a time. The sections are hidden with `hidden`, not unmounted, so no effect
   * re-runs, nothing remounts, no field loses focus or value, and the DOM the
   * submit sees is identical to the one it saw before.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /* Four short words, in the order they are asked. English fallbacks until
     the dictionaries catch up — `t()` returns the KEY for a missing entry,
     so each is compared against its own key rather than `|| 'fallback'`. */
  const STEP_NAMES = [
    t('payments.refund.step.amount') !== 'payments.refund.step.amount'
      ? t('payments.refund.step.amount')
      : 'How much',
    t('payments.refund.step.reason') !== 'payments.refund.step.reason'
      ? t('payments.refund.step.reason')
      : 'Reason',
    t('payments.refund.step.else') !== 'payments.refund.step.else'
      ? t('payments.refund.step.else')
      : 'What else',
    t('payments.refund.step.check') !== 'payments.refund.step.check'
      ? t('payments.refund.step.check')
      : 'Check it',
  ];

  const [step, setStep] = useState(1);

  const [loading, setLoading] = useState(false);
  /*
   * SEEDED FROM THE CALLER, where one knew. A lazy initialiser rather than an
   * effect: an effect would fight the owner, overwriting what they had just
   * typed on any re-render. This runs once, when the dialog opens, and from
   * then on the controls are theirs.
   */
  const [refundType, setRefundType] = useState<'full' | 'partial'>(
    startPartial ? 'partial' : 'full'
  );
  const [partialAmount, setPartialAmount] = useState(
    /*
     * ───────────────────────────────────────────────────────────────────────
     * NOT THE WHOLE AMOUNT. A PARTIAL REFUND OF EVERYTHING IS A FULL REFUND.
     *
     * The card's "a different amount" opens this dialog already on Partial
     * and seeds the box with the agent's recommended figure — which, when the
     * agent recommends returning everything, is the entire paid amount. The
     * owner pressed "a different amount" and met a partial refund for the
     * full sum, with the button live and nothing saying it was the same thing
     * the other button does in one press.
     *
     * A prefill below the maximum is still a help: it is a figure somebody
     * worked out. At the maximum it is not a different amount at all, so the
     * box opens empty and the placeholder asks for one.
     *
     * `maxRefundable` here is the dialog's opening value; the server's answer
     * can lower it later, and a prefill above a lowered ceiling is caught by
     * the submit check like any other over-refund.
     * ───────────────────────────────────────────────────────────────────────
     */
    typeof prefillAmount === 'number' &&
    prefillAmount > 0 &&
    /*
     * The ceiling as it stands AT OPENING, worked out here from the props
     * rather than read from `maxRefundable` — that is declared hundreds of
     * lines below and `useState` evaluates its argument eagerly, so reaching
     * for it threw `Cannot access 'maxRefundable' before initialization` and
     * took the whole dialog down on open. It is the same figure: the server's
     * answer has not arrived yet when this runs.
     */
    prefillAmount < originalAmount - alreadyRefunded
      ? String(prefillAmount)
      : ''
  );
  /*
   * The chip and the free text are two different things.
   *
   * They used to be one `reason` string: clicking "Client did not show up" put
   * the literal `no_show` into the textarea below it, because the STORED value
   * is the canonical key and the textarea was bound to the stored value. The
   * owner saw an English identifier appear in a box meant for their own words.
   *
   * The key still has to be what is stored — that is what lets every reader
   * render it in their own language, and what stops "no show" / "noshow" /
   * "didn't turn up" being three different reasons in a report. So the key is
   * held separately from anything typed, and only one of them is ever sent.
   */
  /* Only a key this dialog actually offers. An unknown one is ignored rather
     than rendered, so a caller cannot invent a reason the reports cannot
     group — the whole point of the key being closed. */
  const [reasonKey, setReasonKey] = useState<string | null>(
    prefillReasonKey && (REFUND_REASON_KEYS as readonly string[]).includes(prefillReasonKey)
      ? prefillReasonKey
      : null
  );
  const [reasonText, setReasonText] = useState(prefillReasonNote ?? '');

  /*
   * BOTH are sent now, and both are required.
   *
   * This was `reasonKey ?? reasonText.trim()` — one or the other, never both —
   * so a refund was either countable or explained. A ledger row reading
   * `no_show` could not say the client rang ahead and was refunded anyway; one
   * reading "client called, family emergency" could not be grouped with the
   * other forty no-shows.
   */
  const reason = reasonKey ?? '';
  const reasonNote = reasonText.trim();
  /*
   * The sentence is still exactly what the chip filled in, so nobody has
   * written anything yet. Compared against the chip's own wording rather than
   * tracked with a flag: re-typing it by hand is the same non-explanation.
   */
  const chipWordingUnchanged =
    reasonKey !== null && reasonNote === t(`payments.refund.reason.${reasonKey}`).trim();
  /*
   * And the same rule for whatever the dialog was OPENED with.
   *
   * A caller may prefill this box — the needs-you card did, with the client's
   * own message — and text the owner has not touched is not their account of
   * anything, whichever direction it arrived from. Held in a ref so it is the
   * value this opening started with and not whatever the box holds now.
   */
  const openedWith = useRef((prefillReasonNote ?? '').trim());
  const nothingWritten =
    chipWordingUnchanged || (openedWith.current !== '' && reasonNote === openedWith.current);
  const [notifyContact, setNotifyContact] = useState(true);
  const [deleteBooking, setDeleteBooking] = useState(false);

  /**
   * One id per opening of this modal, so a double click, a retry after a
   * timeout, and React's development double-invoke all carry the SAME value and
   * produce one refund. A ref rather than state: regenerating it on re-render
   * would defeat the entire point.
   */
  /** The server's answer, once it arrives. Null until then. */
  const [serverRemaining, setServerRemaining] = useState<number | null>(null);
  /** Why the server says this cannot be refunded at all. */
  const [serverBlock, setServerBlock] = useState<string | null>(null);
  /**
   * How many settled payments answer to what this dialog was opened on.
   *
   * More than one is ordinary — a deposit and a balance, or a payment plan's
   * periods — and it changes what "full refund" can honestly mean. Before this,
   * the server picked the newest of them and the dialog said "full refund" over
   * one twelfth of a plan.
   */
  const [paymentCount, setPaymentCount] = useState(1);
  /**
   * The processing fee Stripe keeps even when the payment is refunded.
   *
   * Null while unknown, and unknown is not zero: a payment whose fee has not
   * been fetched must say nothing rather than imply the refund is free.
   */
  const [processorFee, setProcessorFee] = useState<{ amount: number; currency: string } | null>(null);

  /**
   * The individual payments behind a booking, and which one the owner picked.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY A PICKER EXISTS AT ALL.
   *
   * A partial refund applies to ONE payment — the route refuses an amount with
   * `scope: 'all'`, because there is no split of an arbitrary sum across
   * several charges that the client's card statement would agree with. This
   * dialog honoured that by hiding the partial controls whenever a booking had
   * more than one payment, and telling the owner to go and find the payment row
   * themselves.
   *
   * Which made the one case that matters a dead end: the client asks for part
   * of their money back, the card offers "a different amount", and the dialog
   * that opens cannot take one. Seen live on a $40 request against a booking
   * paid in two $40 installments, where the agent had recommended exactly $40.
   *
   * So the choice is offered here instead. Pick a payment and this becomes an
   * ordinary single-payment refund on that id, partial box and all. Pick
   * nothing and it stays the all-or-nothing group refund it always was.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [payments, setPayments] = useState<ModalPayment[]>([]);
  /*
   * Seeded from the CLIENT's own choice where there is one.
   *
   * The portal now asks which charge they want back, and the card carries the
   * answer through. Opening the picker blank would put the same question to the
   * owner a second time, which is the dead end this was built to remove.
   *
   * Still a plain initial value, not a lock: the owner may disagree, and
   * pressing another row or the same one again works exactly as before.
   */
  const [chosenPaymentId, setChosenPaymentId] = useState<string | null>(
    prefillPaymentId ?? null
  );
  /**
   * The payment plan still billing this booking, if there is one.
   *
   * Refunding a plan payment does NOT stop the plan — the client is charged
   * again next period. The orders page grew a Stop button and the contact
   * drawer did not, so the same money behaved differently depending on where
   * the owner opened it. The choice lives here instead, in the one dialog all
   * three surfaces share.
   */
  const [livePlan, setLivePlan] = useState<{
    id: string;
    periodsRemaining: number;
    periodsPaid: number;
    installmentCount: number;
  } | null>(null);
  const [stopPlan, setStopPlan] = useState(false);
  /*
   * Why the arrangement is over. Required only when one of the two toggles below
   * is on — a plain refund is not a cancellation, and the appointment may well
   * still be happening.
   *
   * ONE code for both toggles, in this dialog rather than a new one: stopping the
   * plan and cancelling the booking are one decision, and asking twice of
   * somebody who already answered is how a required field becomes noise.
   */
  const [cancelReason, setCancelReason] = useState<StopReason | ''>('');
  /** The stop-plan dialog, opened when the money itself cannot come back. */
  const [showStopPlan, setShowStopPlan] = useState(false);
  /**
   * How the money arrived, when the server says it cannot be refunded.
   *
   * `MISSING_REFERENCE` covers two opposite situations — money that never went
   * through Stripe, and money that did but whose reference was never recorded —
   * and they need opposite advice.
   */
  /*
   * The money never went through a processor, so there is nothing to call — but
   * the business can still return it by hand and tell us. That is a different
   * situation from "blocked", and showing the same dead end for both is what
   * left transfer-based businesses unable to record a refund at all.
   */
  const [recordable, setRecordable] = useState(false);
  /** How many payments this refund will actually return. */
  const [refundableCount, setRefundableCount] = useState<number | null>(null);
  /** Payments this refund cannot return, and how much they come to. */
  const [blocked, setBlocked] = useState<{
    count: number;
    amount: number;
    /** `'cash'` when every blocked payment came that way; null otherwise. */
    method: string | null;
  } | null>(null);
  const [blockedProcessor, setBlockedProcessor] = useState<string | null>(null);

  const requestId = useRef<string>('');
  if (isOpen && !requestId.current) {
    requestId.current =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `refund-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  // A choice made about one refund must not persist into the next.
  useEffect(() => {
    if (!isOpen) {
      setStopPlan(false);
      setLivePlan(null);
      setShowStopPlan(false);
      setBlockedProcessor(null);
      // `deleteBooking` was missing here, and it is the one flag in this list
      // that DELETES A CUSTOMER'S BOOKING. It was survivable only because every
      // caller unmounts this component on close, destroying the state — but a
      // closed render is now a supported state (see the hoisted effects below),
      // and in that world arming "delete booking", closing, and reopening on a
      // different payment would carry the armed switch across. The effect below
      // only disarms it when the option is not offered; if the next refund also
      // offers it, it would stay on.
      setDeleteBooking(false);
      /*
       * The picked payment, for the same reason as every flag above it: a
       * closed render is a supported state, so a choice made about one booking
       * would otherwise still be selected when the dialog reopens on another —
       * and `chosenPaymentId` decides which charge the refund is sent against.
       * The list goes too, or a stale row could be matched by id.
       */
      /* Back to the CLIENT's choice, not to nothing: reopening on the same
         request must show what they asked for again. */
      setChosenPaymentId(prefillPaymentId ?? null);
      setPayments([]);
      /* And back to the first question. Reopening halfway through the last
         refund's flow would show a summary of answers belonging to a
         different payment. */
      setStep(1);
    }
  }, [isOpen]);

  useEffect(() => {
    // A new intent next time this opens.
    if (!isOpen) requestId.current = '';
  }, [isOpen]);

  /**
   * What is really left, according to the server.
   *
   * Three surfaces computed this themselves and two got it wrong — the
   * transaction list passed no `alreadyRefunded` at all and the CRM payment
   * modal used the original amount, so both offered a full refund on money that
   * had already been partly returned. The over-refund guard rejected it, but
   * only after the owner had been shown a figure and pressed the button.
   *
   * `GET /api/payments/refunds?transaction_id=` was written to answer exactly
   * this and had no callers. The prop stays as the fallback for the invoice and
   * booking cases, which the endpoint cannot yet resolve.
   */
  useEffect(() => {
    if (!isOpen) return;

    // Whichever handle this surface holds. The endpoint resolves all three
    // through the same resolver the refund itself uses, so the invoice list and
    // the booking modal get a real answer instead of no answer.
    const query = transactionId
      ? `transaction_id=${transactionId}`
      : invoiceId
        ? `invoice_id=${invoiceId}`
        : bookingId
          ? `booking_id=${bookingId}`
          : null;

    if (!query) return;

    let cancelled = false;

    fetch(`/api/payments/refunds?${query}`)
      .then(response => (response.ok ? response.json() : null))
      .then(body => {
        // The payload is `{ success, data: { refundable, remaining, reason } }`.
        // Reading the outer object gave `undefined` for every field, so this
        // check silently did nothing at all.
        const data = body?.data;
        if (cancelled || !body?.success || !data) return;
        if (typeof data.remaining === 'number') setServerRemaining(data.remaining);
        if (data.refundable === false && data.reason) setServerBlock(data.reason as string);
        if (typeof data.processorType === 'string') setBlockedProcessor(data.processorType);
        // Not refundable by us, but the business can record one it made itself.
        if (data.recordable === true) setRecordable(true);
        if (typeof data.payment_count === 'number') setPaymentCount(data.payment_count);
        /* How many will actually come back, which differs from how many exist
           the moment one has been refunded already. */
        if (typeof data.refundable_count === 'number') setRefundableCount(data.refundable_count);
        /* The rows themselves, so one of them can be chosen. Only the group
           branch sends these; a single-payment target needs no picker. */
        if (Array.isArray(data.payments)) setPayments(data.payments);
        /*
         * What will NOT come back, which this dialog used to drop on the floor.
         *
         * The endpoint has reported `blocked_count` all along. Ignoring it is
         * how a booking paid half by card and half in cash announced "2
         * payments, all of them will be refunded in full — ₪400 in total":
         * each half true, together a claim that ₪800 was on its way.
         */
        if (typeof data.blocked_count === 'number' && data.blocked_count > 0) {
          const methods: string[] = Array.isArray(data.blocked_methods)
            ? data.blocked_methods
            : [];

          setBlocked({
            count: data.blocked_count,
            amount: Number(data.blocked_remaining ?? 0),
            /*
             * Named only when there is ONE method and all the blocked money
             * arrived that way. "Paid in cash" is worth saying; "paid outside
             * Stripe — cash, a transfer or a cheque" asks the owner to work out
             * which of three it was about their own booking, and two blocked
             * payments by different methods have no single honest answer.
             */
            method:
              methods.length === 1 &&
              Number(data.blocked_manual_remaining ?? 0) > 0 &&
              Number(data.blocked_manual_remaining ?? 0) === Number(data.blocked_remaining ?? 0)
                ? methods[0]
                : null,
          });
        }
        if (data.plan?.id) {
          setLivePlan({
            id: data.plan.id,
            periodsRemaining: data.plan.periods_remaining ?? 0,
            periodsPaid: data.plan.periods_paid ?? 0,
            installmentCount: data.plan.installment_count ?? 0,
          });
        }
        if (typeof data.processor_fee === 'number' && data.processor_fee > 0) {
          setProcessorFee({
            amount: data.processor_fee,
            // The fee's OWN currency: Stripe charges it in the settlement
            // currency, which is not always the currency of the payment.
            currency: data.fee_currency || currency,
          });
        }
      })
      .catch(() => {
        // Fall back to the caller's figure rather than blocking the refund.
      });

    return () => { cancelled = true; };
  }, [isOpen, transactionId, invoiceId, bookingId]);

  /*
   * ⚠️ EVERY HOOK MUST STAY ABOVE THE `if (!isOpen) return null` BELOW.
   *
   * The two effects that follow used to sit after it, among the derived consts.
   * That made the hook count 18 when closed and 20 when open, so any render of
   * a still-MOUNTED component with `isOpen` false would throw "Rendered fewer
   * hooks than expected". It never fired only because all five call sites
   * happen to unmount this dialog rather than render it closed — an invariant
   * nobody wrote down and one `setState` split away from a white screen on the
   * payments UI. Do not move them back down.
   *
   * `canOfferDelete` is hoisted with them because they depend on it; it is a
   * plain prop alias, so reading it earlier changes nothing.
   */

  /*
   * Offered for BOTH partial and full refunds, by product decision.
   *
   * Note what it means on a partial: the booking record goes, while the money
   * not returned stays on the ledger — so the payment outlives the appointment
   * it belonged to, and the drawer will no longer show what it was for. The
   * refund and the transaction still carry the history; only the booking's own
   * row is removed.
   *
   * A live payment plan does not withdraw the option — it forces the plan to
   * stop alongside it, below.
   */
  /*
   * Only a booking there is still something to call off.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A COMPLETED appointment happened. The client came, the work was done, and
   * the money is being returned after the fact — which is a refund, not a
   * cancellation. Offering to cancel it invited the owner to erase the record of
   * delivered work, and worse: the toggle posts `cancel_booking`, which emails
   * the client that their appointment is cancelled. Somebody who attended and
   * paid would have been told their session was called off.
   *
   * `no_show` and `cancelled` are terminal for the same reason — one is over,
   * the other is already done.
   *
   * Unknown status still offers it: a caller that has not been updated should
   * keep what it had rather than silently lose a control.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const CANCELLABLE_BOOKING_STATUSES = ['pending', 'confirmed'];
  /*
   * An outcome recorded on the MEETING is terminal too, and it is the one that
   * gets recorded nowadays. See `bookingMeetingStatus`: the three values here
   * are the same three the paragraph above calls terminal, read off the column
   * that actually carries them.
   */
  const SETTLED_MEETING_STATUSES = ['held', 'no_show', 'cancelled'];
  const canOfferDelete =
    showDeleteBookingOption &&
    (bookingStatus === undefined || CANCELLABLE_BOOKING_STATUSES.includes(bookingStatus)) &&
    !SETTLED_MEETING_STATUSES.includes(String(bookingMeetingStatus ?? ''));

  /*
   * A hidden switch must not still be armed.
   *
   * `deleteBooking` kept its value when the refund changed from full to partial:
   * the control disappeared while the flag was still submitted, so a partial
   * refund could delete the booking. State that is no longer offered has to be
   * cleared, not merely hidden.
   *
   * No `if (!isOpen) return` guard: disarming a switch the user cannot see is
   * exactly this effect's job, so skipping it while closed would defeat it.
   */
  useEffect(() => {
    if (!canOfferDelete && deleteBooking) setDeleteBooking(false);
  }, [canOfferDelete, deleteBooking]);

  /*
   * Deleting a booking that still has a live plan MUST stop the plan.
   *
   * Otherwise the schedule keeps charging the client for an appointment that no
   * longer exists, and there is no booking left to reach it from. Forced rather
   * than merely warned about: this is not a combination anyone means to choose.
   *
   * Inert on a closed render because its deps are unchanged by the close itself,
   * and the reset effect above has by then cleared `livePlan`/`stopPlan`/
   * `deleteBooking` — so the guard is false on the following commit too.
   */
  useEffect(() => {
    if (deleteBooking && livePlan && !stopPlan) setStopPlan(true);
  }, [deleteBooking, livePlan, stopPlan]);

  if (!isOpen) return null;

  /*
   * The server answers with a CODE — `MISSING_REFERENCE`, `ACCOUNT_UNRESOLVED`.
   * Rendering that raw would put an identifier in front of a business owner, in
   * English, in a Hebrew interface. Mapped here, with a general sentence for a
   * code this build does not know: new codes are added server-side, and the
   * fallback must be a sentence rather than the code leaking through.
   */
  const BLOCK_MESSAGES: Record<string, string> = {
    // A Stripe payment we simply have no reference for is NOT a payment that
    // bypassed Stripe, and telling the owner it was sends them looking for a
    // cash payment that does not exist.
    MISSING_REFERENCE:
      blockedProcessor === 'manual'
        ? t('payments.refund.blocked_missing_reference')
        : t('payments.refund.blocked_unlinked_stripe'),
    ACCOUNT_UNRESOLVED: t('payments.refund.blocked_account_unresolved'),
    NOT_REFUNDABLE: t('payments.refund.blocked_not_refundable'),
    NOTHING_REMAINING: t('payments.refund.blocked_nothing_remaining'),
    // Both were falling through to the general sentence, which tells the owner
    // nothing they can act on. NOT_FOUND in particular was what an invoice-paid
    // booking produced, and "cannot be refunded right now" reads as a fault
    // rather than as "look on the payments list".
    NOT_FOUND: t('payments.refund.blocked_not_found'),
    AMBIGUOUS_TARGET: t('payments.refund.blocked_ambiguous'),
  };
  /*
   * Recordable is not blocked.
   *
   * `MISSING_REFERENCE` on manual money used to render as a dead end — the
   * dialog explained that the refund had to be made by hand and then offered no
   * way to say it had been. The controls stay live; only what the button DOES
   * changes, and the notice below explains it.
   */
  const blockMessage =
    serverBlock && !recordable
      ? BLOCK_MESSAGES[serverBlock] ?? t('payments.refund.blocked_generic')
      : null;

  /*
   * Several payments behind one booking.
   *
   * "Full" then means all of them, and a partial amount stops being meaningful:
   * there is no honest way to split £120 across twelve periods that the client's
   * card statement would agree with. So the group case offers everything, and
   * the owner refunds a specific period from the payments list instead.
   */
  /*
   * The payment the owner picked out of the group, if they picked one.
   *
   * Resolved from the list rather than held as an object, so a refetch that
   * lowers a remaining figure is reflected instead of frozen at open time.
   */
  const chosenPayment = chosenPaymentId
    ? payments.find(payment => payment.id === chosenPaymentId) ?? null
    : null;

  /**
   * One payment, said one way.
   *
   * Written out twice — once per row of the picker, once on the read-only
   * line that replaces it — and the two would drift the moment either gained
   * a field. The invoice number comes FIRST because it is the only part
   * guaranteed to differ: two $40 card payments on the same day are an
   * identical string without it.
   */
  const describePayment = (payment: ModalPayment): string =>
    [
      /*
       * "Payment 1 of 2", FIRST, because on a plan-paid booking it is the only
       * part that explains why there is more than one row at all.
       *
       * Seen live on a cancelled booking holding ₪500: two card payments of
       * ₪250 a week apart, no invoice number on either, and nothing on the
       * screen saying they were the two periods of one plan. They read as two
       * unrelated invoices against one booking.
       *
       * Rendered only when the key resolves, like the rest of this dialog's
       * newer copy — a missing entry must not print a key into the row.
       */
      payment.installment_number && payment.installment_count
        ? t('payments.refund.installment_of') !== 'payments.refund.installment_of'
          ? t('payments.refund.installment_of')
              .replace('{number}', String(payment.installment_number))
              .replace('{count}', String(payment.installment_count))
          : null
        : null,
      /*
       * ISOLATED, because the segment before it ends in a digit.
       *
       * This row joins "תשלום 1 מתוך 2" to a Latin invoice number. Under RTL
       * the bidi algorithm pulls that trailing "2" into the Latin run, and the
       * row reads "מתוך INV-000612": the invoice gains a digit it does not
       * have and the count is lost. Seen live on the money page the day the
       * instalment label was added.
       *
       * `\u2068`/`\u2069` (first-strong isolate) rather than `<bdi>`, because
       * this builds a plain string — the same pair `LiveDashboard` and the CRM
       * contact drawer already use for exactly this.
       */
      payment.invoice_number ? `\u2068${payment.invoice_number}\u2069` : null,
      /* `payments.payment_method.*` is the existing key family —
         `payments.method.*` does not exist, and `t()` on a missing key would
         print the key itself into the row. */
      payment.method
        ? t(`payments.payment_method.${payment.method}`) || payment.method
        : null,
      payment.paid_at
        ? new Date(payment.paid_at).toLocaleString(isRTL ? 'he-IL' : undefined, {
            day: 'numeric',
            month: 'short',
            /* The clock only where the day cannot separate them — see
               `sameDayCollision`. A time on every row is noise; a time on two
               rows taken minutes apart is the difference between them. */
            ...(sameDayCollision ? ({ hour: '2-digit', minute: '2-digit' } as const) : {}),
          })
        : null,
    ]
      .filter(Boolean)
      .join(' · ');

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE CLIENT ALREADY NAMED THE PAYMENT, SO THE OWNER DOES NOT CHOOSE ONE.
   *
   * The public refund form asks the client WHICH charge they want back, and
   * that answer travels here as `prefillPaymentId`. Offering the owner a list
   * of every payment on the booking after that asks them to re-make a
   * decision that has already been made — and lets them answer a request
   * about INV-00009 by refunding INV-00027.
   *
   * So the picker is replaced by a line stating which payment this is, and
   * the dialog behaves exactly as it does for any single-payment refund.
   * Where no payment was named — an older request, or a refund started from
   * somewhere else — the picker is still the right control and still appears.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const clientChosePayment = Boolean(prefillPaymentId) && Boolean(chosenPayment);

  /*
   * Choosing one ENDS the group case: from here the dialog is refunding a
   * single payment and every rule for one applies, partial included.
   */
  const isGroup = paymentCount > 1 && !chosenPayment;

  /**
   * Do two of these payments fall on the same day?
   *
   * If so the date alone cannot tell them apart and the row shows the time as
   * well. Seen on the booking this picker was built for: two $40 card payments
   * on 2 December, 15:30 and 15:32. Without the clock the owner is choosing
   * between two rows that read identically.
   *
   * Only then, because a timestamp on every row is noise on the common case of
   * payments weeks apart.
   *
   * NOT `useMemo`, deliberately: this sits below `if (!isOpen) return null`,
   * and the warning a hundred lines above that return says every hook must
   * stay ABOVE it. A hook here is skipped on a closed render and called on an
   * open one, which is "rendered more hooks than during the previous render"
   * the first time the dialog reopens. It is a set over a handful of strings;
   * there is nothing here worth memoising.
   */
  const paidDays = payments
    .map(payment => (payment.paid_at ? payment.paid_at.slice(0, 10) : null))
    .filter(Boolean);
  const sameDayCollision = new Set(paidDays).size !== paidDays.length;

  /* Decided in one place, by rules that can be enumerated — see the helper. */
  const noticeVariant = groupNoticeVariant({
    refundableCount: refundableCount ?? paymentCount,
    blockedAmount: blocked?.amount ?? 0,
    blockedMethod: blocked?.method ?? null,
  });

  /*
   * The ceiling. `serverRemaining` is the GROUP's total, so once a single
   * payment has been chosen that figure is no longer the limit — the chosen
   * payment's own remaining is, and submitting against the group total would
   * ask the route for more than that charge holds.
   */
  const maxRefundable = chosenPayment
    ? chosenPayment.remaining
    : serverRemaining ?? originalAmount - alreadyRefunded;
  const effectiveType = isGroup ? 'full' : refundType;

  const refundAmount = effectiveType === 'full' ? maxRefundable : parseFloat(partialAmount) || 0;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT EACH QUESTION NEEDS BEFORE IT WILL LET THE OWNER PAST.
   *
   * Every clause here is LIFTED VERBATIM from the submit button's own
   * `disabled` expression, split by the question that owns it. Nothing new is
   * asked for and nothing is relaxed: the button below still carries the whole
   * condition unchanged, so these gates can only ever be stricter than the
   * thing they guard, never looser.
   *
   *   1 how much    the server has not blocked it, and a partial has a figure
   *   2 why         a category AND words, and for a partial, words of the
   *                 owner's own — the five chips explain a full refund
   *   3 what else   a cancelling switch has a reason behind it
   *   4 read it back nothing left to ask
   *
   * Written as a lookup rather than a chain of ifs so a question cannot be
   * added without choosing what it requires.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const stepReady: Record<number, boolean> = {
    1: !blockMessage && !(effectiveType === 'partial' && refundAmount <= 0),
    2: Boolean(reason) && Boolean(reasonNote) && !(effectiveType === 'partial' && nothingWritten),
    3: !((stopPlan || deleteBooking) && !cancelReason),
    4: true,
  };

  /* The last question is the only one with a press that does anything. */
  const LAST_STEP = 4;


  /**
   * Money, without the crash.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * `Intl.NumberFormat` THROWS on an empty or malformed currency code —
   * `RangeError: Invalid currency code` — during RENDER. A caller that opened
   * this dialog without knowing the currency did not get an ugly number, it took
   * the whole page down.
   *
   * A refund dialog is the last place that should do that: it is open because
   * somebody is trying to give money back. So a bad code degrades to the plain
   * amount, and the caller's bug shows as a missing symbol rather than a white
   * screen.
   *
   * Every currency in this file goes through here — the dialog's own and the
   * processor fee's, which is a different code from a different source.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const formatMoney = (amount: number, code: string) => {
    const locale = language === 'he' ? 'he-IL' : language === 'es' ? 'es-ES' : 'en-US';
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(amount);
    } catch {
      return new Intl.NumberFormat(locale).format(amount);
    }
  };

  const formatCurrency = (amount: number) => {
    return formatMoney(amount, currency);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (effectiveType === 'partial' && (refundAmount <= 0 || refundAmount > maxRefundable)) {
      onError?.(t('payments.refund.invalid_amount').replace('{amount}', formatCurrency(maxRefundable)));
      return;
    }

    setLoading(true);

    try {
      // One endpoint for every surface. This used to post a `refund_full` /
      // `refund_partial` block to /api/payments/blocks/execute, which threw on a
      // processor registry that is never populated — so this button has never
      // actually issued a refund.
      //
      // A full refund sends NO amount, meaning "everything still remaining".
      // Sending the original amount, as the block did, asks for more than is
      // left once a partial refund has happened.
      const response = await fetch('/api/payments/refunds', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          /*
           * Whichever the caller has. The invoices tab knows an invoice, the
           * payments tab a transaction, the CRM drawer a booking.
           *
           * A payment picked out of a group outranks all three: the owner has
           * just told us which charge they mean, and sending the booking would
           * hand the route the whole group again and lose the choice.
           */
          transaction_id: chosenPayment?.id ?? transactionId,
          invoice_id: chosenPayment ? undefined : invoiceId,
          booking_id:
            chosenPayment || transactionId || invoiceId ? undefined : bookingId,
          amount: effectiveType === 'partial' ? refundAmount : undefined,
          // Said explicitly, never inferred by the server. Without it a target
          // with several payments is refused rather than guessed at.
          scope: isGroup ? 'all' : 'payment',
          reason,
          reason_note: reasonNote,
          // Collected on every surface since this modal was written, and never
          // transmitted — the field did not exist on the route to receive it.
          notify_contact: notifyContact,
          // Never inferred server-side: stopping and refunding are separate
          // decisions with different right answers.
          stop_plan: stopPlan || undefined,
          /*
           * The switch that did nothing until now.
           *
           * It was held in state and handed to `onSuccess(deleteBooking)`, and
           * every caller is written `onSuccess={() => ...}` — so it was passed to
           * a function that discarded it. Sent to the server instead, beside
           * `stop_plan`, which is the same kind of decision and already works
           * that way: one place to get right rather than four, and the refund and
           * the cancellation come back as one reported outcome.
           */
          cancel_booking: deleteBooking || undefined,
          // Sent only when something is actually being called off; the route
          // requires it exactly then.
          cancel_reason: stopPlan || deleteBooking ? cancelReason : undefined,
          // The business asserting it returned the money itself. The server
          // still checks the payment really had no processor before it believes
          // this — the flag alone cannot close an invoice on a live card charge.
          manual: recordable || undefined,
          client_request_id: requestId.current,
          ...(needsYou ? { needsYou } : {})
        })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        /*
         * Money fix B #5: when the owner also asked to cancel the booking or
         * stop the plan, the server ran neither because the refund did not all
         * go through. Say which, so nobody believes the booking is off.
         */
        const followUps: string | undefined = data.data?.follow_ups ?? data.follow_ups;
        const what = stopPlan && deleteBooking ? 'both' : stopPlan ? 'plan' : 'booking';
        const followUpLine =
          followUps === 'not_run_refund_incomplete'
            ? t(`payments.refund.follow_ups_not_run_${what}`)
            : followUps === 'waiting_for_refund'
              ? t(`payments.refund.follow_ups_waiting_${what}`)
              : '';
        /*
         * SA CR-2: the server's #7a refusals come with a structured reason, so
         * the most important line is said in the owner's language. The
         * server's English text is the fallback for any reason not known here.
         */
        const refusal = data.refusal as
          | { kind?: string; amount?: number; currency?: string; date?: string }
          | undefined;
        const refusalKey = refusal?.kind ? `payments.refund.refusal.${refusal.kind}` : null;
        const refusalText =
          refusalKey && t(refusalKey) !== refusalKey
            ? t(refusalKey, {
                amount:
                  typeof refusal?.amount === 'number' && refusal.currency
                    ? formatMoney(refusal.amount, refusal.currency)
                    : '',
                date: refusal?.date ?? '',
              })
            : null;
        throw new Error(
          [refusalText || data.error || 'Failed to process refund', followUpLine].filter(Boolean).join(' ')
        );
      }

      /*
       * The refund worked; stopping the plan did not.
       *
       * Reported rather than swallowed. The money HAS gone back, so this is not
       * a failed refund — but closing quietly would leave the owner believing
       * the plan stopped while the client goes on being charged, which is the
       * exact situation this switch exists to prevent.
       */
      const planStop = data.data?.plan_stopped;
      if (planStop && planStop.stopped === false) {
        onError?.(
          `${t('payments.refund.plan_not_stopped')}${planStop.error ? ` ${planStop.error}` : ''}`
        );
      }

      /*
       * The refund worked; the cancellation did not.
       *
       * Same treatment as the plan above, and for the same reason: closing
       * quietly would leave the owner believing the slot was freed while the
       * booking still holds it and the client still has a confirmation.
       */
      const cancelled = data.data?.booking_cancelled;
      if (cancelled && cancelled.cancelled === false) {
        onError?.(
          `${t('payments.refund.booking_not_cancelled')}${cancelled.error ? ` ${cancelled.error}` : ''}`
        );
      }

      /*
       * The flag is still passed, and callers still ignore it. That is now
       * correct rather than a bug: the server does the cancelling, and what the
       * callers need from this argument is nothing — they refresh either way.
       */
      onSuccess?.(deleteBooking);
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to process refund';
      onError?.(message);
    } finally {
      setLoading(false);
    }
  };

  /*
   * A real Radix dialog, not a hand-rolled `fixed inset-0`.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The hand-rolled version worked on the payments page and broke everywhere it
   * was opened from a drawer, because a bare fixed div is rendered INSIDE
   * whatever it is written in:
   *
   *   · The CRM contact drawer is a Sheet at `z-50` that establishes its own
   *     stacking context, so a child at `z-[60]` cannot paint above the SECOND
   *     sheet (the money detail drawer) — the refund dialog opened behind it.
   *   · Clicking anything in it — a radio, a field — was a pointerdown OUTSIDE
   *     the money drawer's portaled content, so Radix dismissed that drawer, and
   *     the cascade took the contact drawer with it. Choosing "partial refund"
   *     closed everything and dropped the owner back on the CRM page.
   *
   * `Dialog` portals to the body and joins Radix's dismissable-layer stack, so
   * it paints above both sheets and — because only the TOPMOST layer handles
   * outside-pointerdown — a click inside it no longer dismisses anything
   * underneath.
   * ───────────────────────────────────────────────────────────────────────────
   */
  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onClose()}>
      <DialogContent
        /*
         * ───────────────────────────────────────────────────────────────────
         * WIDER, FOR THE FLOW.
         *
         * `sm:max-w-md` is 448px, and the four-step rail alone — four dots,
         * four labels and three connectors — very nearly fills it, so the
         * steps wrapped onto two lines and the read-back's label column
         * squeezed its values. `sm:max-w-xl` (576px) gives the rail one line
         * and the summary a readable second column.
         *
         * The phone case is untouched: full width, full height, square
         * corners, exactly as before.
         * ───────────────────────────────────────────────────────────────────
         */
        className="flex w-full sm:max-w-xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[90dvh] flex-col rounded-none sm:rounded-lg p-0 overflow-hidden"
        dir={isRTL ? 'rtl' : 'ltr'}
      >
      {/* ── Header ────────────────────────────────────────────────────────
          A hero figure rather than a form heading. The number being returned
          is the decision; everything below it is detail. The old dialog led
          with four grey facts of equal weight and the amount had to be worked
          out from them. */}
      <div className="flex-shrink-0 border-b border-[var(--v2-border)] px-5 py-5">
        <div className="flex items-center gap-2.5">
          <span
            className="flex h-8 w-8 items-center justify-center bg-orange-500/10"
            style={{ borderRadius: 'var(--v2-radius-button)' }}
          >
            <RotateCcw className="h-4 w-4 text-orange-500" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-[15px] font-semibold text-[var(--v2-text-primary)]">
              {t('payments.refund.title')}
            </DialogTitle>
            {contactName && (
              <bdi className="block truncate text-[12px] text-[var(--v2-text-muted)]">
                {contactName}
              </bdi>
            )}
          </div>
        </div>

        <div className="mt-4">
          <div className="text-[28px] font-semibold leading-none tabular-nums text-[var(--v2-text-primary)]">
            {formatCurrency(refundAmount)}
          </div>
          <p className="mt-1.5 text-[12px] text-[var(--v2-text-muted)]">
            {t('payments.refund.max_info').replace('{amount}', formatCurrency(maxRefundable))}
            {alreadyRefunded > 0 && (
              <>
                {' · '}
                {t('payments.refund.already_refunded')}{' '}
                <span className="tabular-nums">{formatCurrency(alreadyRefunded)}</span>
              </>
            )}
          </p>
        </div>
      </div>

      {/*
        ── WHERE YOU ARE, AND HOW MANY ARE LEFT ───────────────────────────
        A long form hides its own length. Four named questions say up front
        that nothing moves until the last one, which is the most calming
        thing a dialog that cannot be undone can do.

        Not pressable. Jumping to question four would skip the gates that
        make the answers coherent, and the owner has a Back button for the
        only direction that is always safe.
      */}
      <div
        className="flex-shrink-0 flex items-center gap-2 border-b border-[var(--v2-border)] px-5 py-3"
        aria-label={t('payments.refund.title')}
      >
        {STEP_NAMES.map((name, index) => {
          const number = index + 1;
          const here = number === step;
          const done = number < step;
          return (
            <span key={name} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="grid h-[21px] w-[21px] flex-shrink-0 place-items-center rounded-full text-[10.5px] font-bold"
                style={{
                  background: here
                    ? 'var(--v2-primary)'
                    : done
                      ? 'color-mix(in srgb, var(--v2-success, #10B981) 18%, transparent)'
                      : 'transparent',
                  color: here ? '#fff' : done ? 'var(--v2-success, #10B981)' : 'var(--v2-text-muted)',
                  border: here ? 'none' : '1px solid var(--v2-border)',
                }}
              >
                {done ? '✓' : number}
              </span>
              <span
                className="whitespace-nowrap text-[12px]"
                style={{
                  fontWeight: here ? 600 : 500,
                  color: here
                    ? 'var(--v2-text-primary)'
                    : done
                      ? 'var(--v2-text-secondary)'
                      : 'var(--v2-text-muted)',
                }}
                aria-current={here ? 'step' : undefined}
              >
                {name}
              </span>
              {number < STEP_NAMES.length && (
                <span aria-hidden="true" className="mx-1 h-px w-4 bg-[var(--v2-border)]" />
              )}
            </span>
          );
        })}
      </div>

      {/*
        A FLOOR UNDER THE BODY, so the dialog does not resize between
        questions. "Reason" is half the height of "How much", and a dialog
        that grows and shrinks as the owner steps through it makes the
        footer — where the only irreversible button lives — move under the
        pointer. Scrolls past the floor exactly as it did before.
      */}
      <div className="scrollbar-thin flex-1 overflow-y-auto px-5 py-4 sm:min-h-[332px]">
        <form
          id="refund-form"
          onSubmit={handleSubmit}
          /*
           * ───────────────────────────────────────────────────────────────────
           * RETURN MUST NOT MOVE MONEY.
           *
           * A single press of Enter in the amount box submits a form. On one
           * screen that was merely surprising — the owner had at least seen
           * every field. Across four questions it would jump from "how much"
           * straight to the refund, skipping the reason, the switches and the
           * read-back, and `handleSubmit` does not re-check the reason: that
           * was enforced only by the submit button being disabled.
           *
           * So Enter is stopped from submitting everywhere. On the last
           * question there is nothing to type anyway, which leaves the red
           * button as the only thing in this dialog that can move money — and
           * it carries the whole original `disabled` condition.
           *
           * Textareas are left alone: Enter inserts a newline there and never
           * submitted in the first place.
           * ───────────────────────────────────────────────────────────────────
           */
          onKeyDown={event => {
            if (
              event.key === 'Enter' &&
              (event.target as HTMLElement).tagName !== 'TEXTAREA'
            ) {
              event.preventDefault();
            }
          }}
          className="space-y-4"
        >
          {/* The server says this cannot be refunded.
              Shown before the form rather than after a failed submit — a payment
              with no Stripe reference, or on an unresolved account, can never be
              refunded, and letting the owner fill in an amount first only
              wastes their time and hides the reason. */}
          {/* Not an error — an explanation of what the button will do. The
              money is returned by the business, by whatever route it arrived;
              this records that it happened so the invoice closes, the reports
              net it out and the ledger export shows it on its own date. */}
          {recordable && (
            <div
              className="flex items-start gap-2.5 border border-[var(--v2-border)] bg-[var(--v2-surface-hover)] px-3 py-2.5 text-[12.5px] text-[var(--v2-text-secondary)]"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
            >
              <Banknote className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--v2-text-muted)]" />
              {/*
                Two different reasons to be recording rather than refunding, and
                only one of them is "this never went through a card".

                The other is card money with no account left to send it back
                through, where the standing sentence — "this payment did not go
                through a processor" — is simply untrue, and would send an owner
                looking for a cash payment that never existed.
              */}
              <span>
                {serverBlock === 'ACCOUNT_GONE'
                  ? t('payments.refund.no_processor_notice')
                  : t('payments.refund.manual_notice')}
              </span>
            </div>
          )}

          {blockMessage && (
            <div
              className="flex items-start gap-2 bg-amber-500/10 px-3 py-2.5 text-[12.5px] text-amber-700 dark:text-amber-400"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{blockMessage}</span>
            </div>
          )}

          <div className={step === 3 ? 'space-y-4' : 'hidden'}>
          {/* ── The arrangement this money belongs to ──────────────────────
              Opened from a booking, this dialog said nothing about the plan
              behind the payment, while the money drawer showed the whole
              schedule. Refunding one period of three without knowing it is one
              of three is exactly the mistake the schedule prevents. */}
          {livePlan && livePlan.installmentCount > 0 && (
            <div
              className="flex items-baseline justify-between gap-3 bg-[var(--v2-surface-hover)] px-3 py-2.5 text-[12.5px]"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
            >
              <span className="text-[var(--v2-text-secondary)]">
                {t('payments.refund.plan_context')
                  .replace('{paid}', String(livePlan.periodsPaid))
                  .replace('{count}', String(livePlan.installmentCount))}
              </span>
              <span className="text-[var(--v2-text-muted)] whitespace-nowrap">
                {t('payments.refund.plan_remaining').replace(
                  '{count}',
                  String(livePlan.periodsRemaining)
                )}
              </span>
            </div>
          )}

          {/* Several payments, so there is no choice to offer — it is all of
              them or nothing. Stated rather than presented as a decision, and
              with the count, so "full refund" is not read as one payment. */}
          {/*
            Said only when there is something to say.
            ─────────────────────────────────────────────────────────────────
            Three states, and the third used to be told the second's sentence:

              · money is held back        → name it, and how it arrived
              · several payments returning → "all of them", with the count
              · ONE returning, the rest already settled → nothing

            The last is the ordinary shape of a job half refunded already, and
            describing it as a group refund of "2 payments" counted history
            rather than what is about to happen.
          */}
          {isGroup && noticeVariant && (
            <div
              className="bg-[var(--v2-surface-hover)] px-3 py-2.5 text-[12.5px] text-[var(--v2-text-secondary)]"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
            >
              {t(
                noticeVariant === 'manual'
                  ? 'payments.refund.group_notice_manual'
                  : noticeVariant === 'partial'
                    ? 'payments.refund.group_notice_partial'
                    : 'payments.refund.group_notice'
              )
                /*
                  The payments COMING BACK, not every one ever taken — and the
                  only placeholder any of these three sentences carries.

                  The figures used to be in here too: what is returned, what is
                  held back, and the method it arrived by. All three were
                  removed deliberately. The amount being returned is already
                  the largest thing on the dialog and sits on the button that
                  does it, so repeating it in prose gave an owner two numbers
                  to reconcile instead of one fact to read. What the sentence
                  is actually for is the part they cannot see: that some of
                  this money has to be handed back by hand.
                */
                .replace('{count}', String(refundableCount ?? paymentCount))}
            </div>
          )}

          </div>
          <div className={step === 1 ? 'space-y-4' : 'hidden'}>
          {/* ── Which payment ──────────────────────────────────────────────
              The way out of the group case, offered rather than described.

              The notice above says a partial refund has to come from one
              payment; until this list existed that was the end of the road,
              and the owner was sent off to find the payment row on another
              screen. Picking here turns the dialog into an ordinary
              single-payment refund on that charge, with the partial box live.

              Shown only when there is a real choice to make: one refundable
              payment is not a group, however many were taken. */}
          {clientChosePayment && chosenPayment && (
            <div className="space-y-1.5">
              <div className="text-[12.5px] text-[var(--v2-text-secondary)]">
                {t('payments.refund.their_payment') !== 'payments.refund.their_payment'
                  ? t('payments.refund.their_payment')
                  : 'The payment they asked about'}
              </div>
              <div
                className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]"
                style={{
                  borderRadius: 'var(--v2-radius-button)',
                  border: '1px solid var(--v2-border)',
                  background: 'var(--v2-surface-hover)',
                  color: 'var(--v2-text-primary)',
                }}
              >
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(chosenPayment.remaining, chosenPayment.currency || currency)}
                </span>
                <span className="text-[12px] text-[var(--v2-text-secondary)]">
                  {describePayment(chosenPayment)}
                </span>
              </div>
            </div>
          )}

          {!clientChosePayment && paymentCount > 1 && payments.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-[12.5px] text-[var(--v2-text-secondary)]">
                {t('payments.refund.pick_payment') || 'Or return part of one payment'}
              </div>
              <div className="flex flex-col gap-1.5">
                {payments.map(payment => {
                  const selected = payment.id === chosenPaymentId;
                  return (
                    <button
                      key={payment.id}
                      type="button"
                      /* Toggles, so a mis-click is undone by pressing it again
                         rather than by closing the dialog and starting over. */
                      onClick={() => setChosenPaymentId(selected ? null : payment.id)}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-left text-[13px] transition-colors"
                      style={{
                        borderRadius: 'var(--v2-radius-button)',
                        border: `1px solid ${selected ? 'var(--v2-primary)' : 'var(--v2-border)'}`,
                        background: selected ? 'var(--v2-surface-hover)' : 'transparent',
                        color: 'var(--v2-text-primary)',
                      }}
                      aria-pressed={selected}
                    >
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {formatMoney(payment.remaining, payment.currency || currency)}
                      </span>
                      <span className="text-[12px] text-[var(--v2-text-secondary)]">
                        {describePayment(payment)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          </div>
          <div className={step === 1 ? 'space-y-4' : 'hidden'}>
          {/* ── Full or partial ────────────────────────────────────────────
              A segmented control, not two radio buttons. Two mutually exclusive
              options that fit on one line read as one control; radios read as a
              list that happens to have two items, and the platform uses
              segments for this everywhere else. */}
          {!isGroup && (
            <div>
              <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[var(--v2-text-muted)]">
                {t('payments.refund.type_label')}
              </label>
              <div
                className="flex gap-1 bg-[var(--v2-surface-hover)] p-1"
                style={{ borderRadius: 'var(--v2-radius-button)' }}
                role="radiogroup"
              >
                {(['full', 'partial'] as const).map(option => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={refundType === option}
                    onClick={() => setRefundType(option)}
                    className={`flex-1 px-3 py-1.5 text-[12.5px] transition-colors ${
                      refundType === option
                        ? 'bg-[var(--v2-bg)] font-medium text-[var(--v2-text-primary)] shadow-sm'
                        : 'text-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)]'
                    }`}
                    style={{ borderRadius: 'calc(var(--v2-radius-button) - 2px)' }}
                  >
                    {option === 'full'
                      ? t('payments.refund.full_with_amount').replace(
                          '{amount}',
                          formatCurrency(maxRefundable)
                        )
                      : t('payments.refund.partial')}
                  </button>
                ))}
              </div>
            </div>
          )}

          </div>
          <div className={step === 1 ? 'space-y-4' : 'hidden'}>
          {/* ── How much ───────────────────────────────────────────────────
              The currency sits INSIDE the field rather than beside it, and the
              quick fractions are there because a partial refund is nearly
              always half or a quarter — typing 66.67 to refund two thirds of
              ₪200 is arithmetic the screen can do. */}
          {effectiveType === 'partial' && (
            <div>
              <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[var(--v2-text-muted)]">
                {t('payments.refund.amount_label')}
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-[13px] text-[var(--v2-text-muted)]">
                  {currency}
                </span>
                <Input
                  /*
                   * ─────────────────────────────────────────────────────────
                   * TEXT, NOT A NUMBER SPINNER.
                   *
                   * `type="number"` gave this field two faults an owner meets
                   * immediately. Its arrows step by `0.01`, so holding one
                   * walks the refund up a cent at a time — forty presses to
                   * move a dollar, on the one field in this dialog where the
                   * figure is the decision. And the browser draws the value
                   * in the DOCUMENT's locale, so a business running in Hebrew
                   * or Spanish saw "20,00" in a box whose value is "20.00",
                   * which reads as a typo in a money field.
                   *
                   * `inputMode="decimal"` still brings up the numeric keypad
                   * on a phone. A comma typed by someone used to writing them
                   * is normalised below rather than refused.
                   *
                   * The ceiling moves to the submit check, where it already
                   * lived: `refundAmount > maxRefundable` is refused there,
                   * and the server refuses it again.
                   * ─────────────────────────────────────────────────────────
                   */
                  type="text"
                  inputMode="decimal"
                  value={partialAmount}
                  onChange={e =>
                    setPartialAmount(
                      e.target.value.replace(',', '.').replace(/[^0-9.]/g, '')
                    )
                  }
                  placeholder={t('payments.refund.amount_placeholder')}
                  className="ps-12 tabular-nums"
                  required
                />
              </div>

              <div className="mt-2 flex gap-1.5">
                {[0.25, 0.5, 0.75].map(fraction => (
                  <button
                    key={fraction}
                    type="button"
                    onClick={() =>
                      setPartialAmount((Math.round(maxRefundable * fraction * 100) / 100).toFixed(2))
                    }
                    className="border border-[var(--v2-border)] px-2.5 py-1 text-[11.5px] text-[var(--v2-text-secondary)] transition-colors hover:border-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)]"
                    style={{ borderRadius: 'var(--v2-radius-button)' }}
                  >
                    {Math.round(fraction * 100)}%
                  </button>
                ))}
              </div>
            </div>
          )}

          </div>
          <div className={step === 2 ? 'space-y-4' : 'hidden'}>
          {/* ── Why ────────────────────────────────────────────────────────
              Worth asking properly: this reaches the ledger, the transaction,
              the refund-pattern detector and the CSV export. */}
          <div>
            {/*
              ON A PARTIAL, THIS BOX IS WHAT THE CLIENT READS.

              The same field either way — the dialog has always required it —
              but a sentence the client will see and one kept for the ledger
              are not written the same way, and an owner who is not told which
              one they are writing will write the wrong one.
            */}
            <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[var(--v2-text-muted)]">
              {effectiveType === 'partial'
                ? t('payments.refund.partial_reason_label')
                : t('payments.refund.reason_label')}
              <span className="text-[#B42318]"> *</span>
            </label>
            {effectiveType === 'partial' && (
              /*
                Amber once a chip has been picked and nothing written: that is
                the one state where the button is disabled for a reason the
                owner cannot otherwise see.
              */
              <p
                className="mb-1.5 text-[11px]"
                style={{
                  color: nothingWritten ? 'var(--v2-warning)' : 'var(--v2-text-muted)',
                }}
              >
                {nothingWritten
                  ? t('payments.refund.partial_reason_needed')
                  : t('payments.refund.partial_reason_hint')}
              </p>
            )}
            {/* The usual reasons, as choices.
                Typed free-hand, the same reason arrives as "no show", "noshow"
                and "didn't turn up" — untranslatable in the drawer and useless
                to the refund-pattern detector. Picking one stores a stable key
                that renders in the reader's language; the box below still takes
                anything these do not cover. */}
            <div className="mb-2 flex flex-wrap gap-1.5">
              {REFUND_REASON_KEYS.map(key => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    /*
                     * The chip fills the box with the TRANSLATED wording, while
                     * what gets stored stays the key.
                     *
                     * Those are different strings on purpose. The box is where
                     * the owner reads and edits the reason, so it has to be in
                     * their language; the stored value has to be stable, or
                     * "no show", "noshow" and "didn't turn up" become three
                     * different reasons in the same report.
                     */
                    if (reasonKey === key) {
                      setReasonKey(null);
                      setReasonText('');
                      return;
                    }
                    setReasonKey(key);
                    setReasonText(t(`payments.refund.reason.${key}`));
                  }}
                  className={`px-2.5 py-1 text-[11.5px] transition-colors ${
                    reasonKey === key
                      ? 'bg-[var(--v2-text-primary)] text-[var(--v2-bg)]'
                      : 'border border-[var(--v2-border)] text-[var(--v2-text-secondary)] hover:border-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)]'
                  }`}
                  style={{ borderRadius: '999px' }}
                >
                  {t(`payments.refund.reason.${key}`)}
                </button>
              ))}
            </div>

            <textarea
              value={reasonText}
              onChange={e => {
                const next = e.target.value;
                setReasonText(next);
                /*
                 * Edited away from the chip's own wording, so it is the owner's
                 * sentence now and gets stored as written. Left exactly as the
                 * chip filled it, the key still stands — which is what keeps a
                 * reason chosen and not retyped translatable for every reader.
                 */
                /*
                 * ───────────────────────────────────────────────────────────
                 * THE CHIP STAYS. It is the CATEGORY, not a draft of the
                 * sentence.
                 *
                 * This used to clear it the moment the text differed, with a
                 * sound-sounding reason: edited away, the key no longer
                 * describes what was written. But `reason` is derived from
                 * the key alone and submit is disabled without it — so adding
                 * a single word to the sentence greyed out the refund button
                 * with nothing on screen saying why, and free text could
                 * never be submitted at all.
                 *
                 * The note two fields up says what was intended: BOTH, always
                 * — countable and explained. A row reading `no_show` that can
                 * also say the client rang ahead is the whole point, and it
                 * needs the key to survive the sentence being written.
                 * ───────────────────────────────────────────────────────────
                 */
              }}
              placeholder={t('payments.refund.reason_placeholder')}
              rows={2}
              className="w-full resize-none border border-[var(--v2-border)] bg-transparent px-3 py-2 text-[13px] text-[var(--v2-text-primary)] outline-none transition-colors placeholder:text-[var(--v2-text-muted)] focus:border-[var(--v2-text-muted)]"
              /*
                ─────────────────────────────────────────────────────────────
                TINTED ON A PARTIAL, BECAUSE THIS BOX LEAVES THE BUILDING.

                Every other field in this dialog is for the business: the
                amount, the category, the switches. This one, on a partial
                refund, is the sentence the CLIENT reads — and it looked
                exactly like the rest, which is how an owner types a note to
                themselves into it without a second thought.

                The amber is the hint's own colour two lines above, so the
                warning and the thing it warns about cannot drift apart, and
                it is the same `--v2-warning` in both themes.

                INLINE rather than a Tailwind arbitrary class, per the note in
                `NeedsYouCard`: compiled as a class, `color-mix` emits a bare
                `background-color: var(--v2-warning)` fallback and paints the
                box solid amber where it is unsupported. An unsupported inline
                declaration is simply dropped, and the field falls back to the
                plain one it was.
                ─────────────────────────────────────────────────────────────
              */
              style={{
                borderRadius: 'var(--v2-radius-button)',
                ...(effectiveType === 'partial'
                  ? {
                      background: 'color-mix(in srgb, var(--v2-warning) 10%, transparent)',
                      borderColor: 'color-mix(in srgb, var(--v2-warning) 40%, transparent)',
                    }
                  : {}),
              }}
            />
          </div>

          </div>
          <div className={step === 3 ? 'space-y-4' : 'hidden'}>
          {/* ── Switches ───────────────────────────────────────────────────
              Both options are the same kind of thing — something that will
              happen as well as the refund — so they are the same control,
              stacked. The checkbox and the toggle used to sit one above the
              other looking like two unrelated widgets. */}
          <div
            className="divide-y divide-[var(--v2-border)] border border-[var(--v2-border)]"
            style={{ borderRadius: 'var(--v2-radius-button)' }}
          >
            <SwitchRow
              checked={notifyContact}
              onChange={setNotifyContact}
              isRTL={isRTL}
              label={t('payments.refund.notify_contact')}
            />

            {/* The plan behind this booking, wherever the refund was started
                from. Default OFF — a client who cancels one session has not
                cancelled the arrangement — but the description says plainly
                what happens if it is left off, which is the part that used to
                be invisible. */}
            {livePlan && !blockMessage && (
              <SwitchRow
                checked={stopPlan}
                onChange={setStopPlan}
                isRTL={isRTL}
                danger
                icon={<Ban className="h-3.5 w-3.5 text-orange-500" />}
                label={t('payments.refund.stop_plan_label')}
                description={
                  stopPlan
                    ? t('payments.refund.stop_plan_on').replace(
                        '{count}',
                        String(livePlan.periodsRemaining)
                      )
                    : t('payments.refund.stop_plan_off').replace(
                        '{count}',
                        String(livePlan.periodsRemaining)
                      )
                }
              />
            )}

            {canOfferDelete && (
              <SwitchRow
                checked={deleteBooking}
                onChange={setDeleteBooking}
                isRTL={isRTL}
                danger
                icon={<Trash2 className="h-3.5 w-3.5 text-orange-500" />}
                label={t('payments.refund.delete_booking_label')}
                description={
                  livePlan
                    ? t('payments.refund.delete_stops_plan')
                    : bookingUnscheduled
                      ? /* No hour to free, so the sentence does not claim one. */
                        t('payments.refund.delete_order_desc')
                      : t('payments.refund.delete_booking_desc')
                }
              />
            )}

            {/* The reason, only once something is being called off.
                Appears in place rather than as a second dialog: this one already
                holds the decision and the button. */}
            {(stopPlan || deleteBooking) && (
              <div className="pt-1">
                <label className="block text-[12.5px] font-medium text-[var(--v2-text-secondary)] mb-1.5 rtl:text-right">
                  {t('payments.refund.cancel_reason_label') || 'Why is it being called off?'}
                  <span className="text-[#B42318]"> *</span>
                </label>
                <Select
                  value={cancelReason}
                  onValueChange={value => setCancelReason(value as StopReason)}
                >
                  <SelectTrigger className="w-full bg-[var(--v2-surface)] border-[var(--v2-border)] text-[var(--v2-text-primary)]">
                    <SelectValue
                      placeholder={t('cancel.choose_reason') || 'Choose a reason'}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {STOP_REASONS.map(code => (
                      <SelectItem key={code} value={code}>
                        {t(cancelReasonKey(code)) || code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          </div>
          <div className={step === 4 ? 'space-y-4' : 'hidden'}>
          {/*
            ── READ IT BACK ─────────────────────────────────────────────────
            Every answer in one place, in the order it was given, built from
            the SAME state the submit sends — not a second description of it.
            A summary that could disagree with what is about to happen would
            be worse than no summary at all.
          */}
          <div
            className="overflow-hidden border border-[var(--v2-border)]"
            style={{ borderRadius: 'var(--v2-radius-button)' }}
          >
            {[
              {
                k: t('payments.refund.amount_label'),
                /*
                 * " of " WAS HARDCODED ENGLISH, in the read-back, on the
                 * question whose whole job is to be read before the money
                 * moves. On a Hebrew dialog it rendered "₪250.00 of ₪500.00".
                 */
                v:
                  effectiveType === 'partial'
                    ? t('payments.refund.amount_of_max') !== 'payments.refund.amount_of_max'
                      ? t('payments.refund.amount_of_max')
                          .replace('{amount}', formatCurrency(refundAmount))
                          .replace('{max}', formatCurrency(maxRefundable))
                      : `${formatCurrency(refundAmount)} of ${formatCurrency(maxRefundable)}`
                    : formatCurrency(refundAmount),
              },
              ...(chosenPayment
                /*
                 * `the_payment`, NOT `their_payment`.
                 *
                 * This row shows for any chosen payment, including one the
                 * OWNER picked out of the list themselves — so the label must
                 * not say the client asked about it. Step 1 keeps
                 * `their_payment`, where it is only rendered behind
                 * `clientChosePayment`.
                 */
                ? [{ k: t('payments.refund.the_payment') !== 'payments.refund.the_payment'
                      ? t('payments.refund.the_payment')
                      : 'The payment',
                    v: describePayment(chosenPayment) }]
                : []),
              { k: t('payments.refund.reason_label'), v: reasonNote || reason },
              {
                k: t('payments.refund.notify_contact'),
                v: notifyContact
                  ? t('common.yes') !== 'common.yes' ? t('common.yes') : 'Yes'
                  : t('common.no') !== 'common.no' ? t('common.no') : 'No',
              },
              ...(livePlan
                ? [{
                    k: t('payments.refund.stop_plan_label'),
                    v: stopPlan
                      ? t('payments.refund.stop_plan_on').replace(
                          '{count}',
                          String(livePlan.periodsRemaining)
                        )
                      : t('payments.refund.stop_plan_off').replace(
                          '{count}',
                          String(livePlan.periodsRemaining)
                        ),
                  }]
                : []),
              ...(deleteBooking
                ? [{ k: t('payments.refund.delete_booking_label'),
                     v: cancelReason || '—' }]
                : []),
            ].map(row => (
              <div
                key={row.k}
                className="flex items-baseline gap-3.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-hover)] px-3.5 py-2.5 first:border-t-0"
              >
                <span className="w-[132px] flex-shrink-0 text-[11.5px] text-[var(--v2-text-muted)]">
                  {row.k}
                </span>
                <span className="min-w-0 flex-1 text-[13px] text-[var(--v2-text-primary)]">
                  {row.v}
                </span>
              </div>
            ))}
          </div>

          {/* ── What this costs ────────────────────────────────────────────
              Refunds cannot be undone, and Stripe keeps the processing fee —
              two facts an owner should meet before the button, not after. */}
          <div
            className="bg-amber-500/10 px-3 py-2.5 text-[12.5px] text-amber-700 dark:text-amber-400"
            style={{ borderRadius: 'var(--v2-radius-button)' }}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                <p>
                  {t('payments.refund.warning_full').replace(
                    '{amount}',
                    formatCurrency(refundAmount)
                  )}
                </p>
                {/*
                  THE FEE IS THE ORIGINAL PAYMENT'S, NOT THIS REFUND'S.

                  It read "Stripe keeps the $1.46 processing fee on a refund,
                  so this costs you $1.46" — the figure twice, and beside a
                  $20 partial refund of a $40 payment it reads as a charge on
                  the $20. It is not: it is what was already taken when the
                  $40 arrived, and none of it comes back whether the owner
                  returns all of the payment or part of it. Saying which
                  payment it belongs to is the whole fix.
                */}
                {processorFee && (
                  <p>
                    {t('payments.refund.fee_kept').replaceAll(
                      '{fee}',
                      formatMoney(processorFee.amount, processorFee.currency)
                    )}
                  </p>
                )}
              </div>
            </div>
          </div>
          </div>
        </form>
      </div>

      {/* ── Footer ────────────────────────────────────────────────────────
          Pinned, so the action is reachable without scrolling past the warning
          on a phone — the same pattern the booking and payment dialogs use. */}
      <div className="flex-shrink-0 flex items-center justify-end gap-2 border-t border-[var(--v2-border)] px-5 py-4">
        {/*
          ONE WAY BACK, ALWAYS, AND IT IS THE SAFE DIRECTION.

          On the first question it closes the dialog, as it always did. After
          that it steps back, because an owner who has changed their mind about
          an answer should not have to abandon the whole refund to fix it.
          Backwards is never gated: the gates exist to stop someone going
          FORWARD with an incoherent answer.
        */}
        <Button
          type="button"
          variant="outline"
          onClick={() => (step === 1 ? onClose() : setStep(step - 1))}
          disabled={loading}
        >
          {step === 1
            ? t('payments.refund.cancel')
            : t('common.back') !== 'common.back'
              ? t('common.back')
              : 'Back'}
        </Button>

        {/* The step counter, where the eye already is when deciding whether to
            press something. */}
        <span className="me-auto text-[12px] text-[var(--v2-text-muted)]">
          {step === LAST_STEP
            ? t('payments.refund.cannot_undo_short') !== 'payments.refund.cannot_undo_short'
              ? t('payments.refund.cannot_undo_short')
              : 'This cannot be undone'
            : t('payments.refund.nothing_yet') !== 'payments.refund.nothing_yet'
              ? t('payments.refund.nothing_yet')
              : 'Nothing has happened yet'}
        </span>

        {/*
          NEXT IS NOT SUBMIT. It carries `type="button"` and no `form`, so it
          cannot reach `handleSubmit` however it is pressed — the red button
          below is the only control in this dialog wired to the form.
        */}
        {step < LAST_STEP && (
          <Button
            type="button"
            onClick={() => setStep(step + 1)}
            disabled={loading || !stepReady[step]}
            className="bg-orange-600 hover:bg-orange-700"
          >
            {t('common.next') !== 'common.next' ? t('common.next') : 'Next'}
          </Button>
        )}
        {/* The money cannot come back, but the plan can still be stopped.
            Without this the only route to stopping a plan ran THROUGH a refund,
            so a plan whose payments have no Stripe reference — every plan
            collected before the reference was recorded — could not be stopped
            from this screen at all. The client went on being charged. */}
        {blockMessage && livePlan && (
          <Button
            type="button"
            onClick={() => setShowStopPlan(true)}
            className="bg-red-600 hover:bg-red-700"
          >
            <Ban className="me-2 h-4 w-4" />
            {t('payments.plan.stop')}
          </Button>
        )}

        {/* `step === LAST_STEP` is the ONLY addition to this condition. Every
            other clause, and the whole `disabled` expression below, is exactly
            as it was: the flow decides when the button is on screen, never
            whether it is allowed to fire. */}
        {step === LAST_STEP && !(blockMessage && livePlan) && (
        <Button
          type="submit"
          form="refund-form"
          // Blocked means blocked. Leaving it live let the owner submit a
          // refund the server had already told this dialog it would refuse.
          /*
           * Also gated on the reason, but only when a toggle is on. A plain
           * refund must stay one click away.
           */
          /*
           * Both halves of the reason, as well as the money checks.
           *
           * Unreachable without them rather than rejected after the press: the
           * route requires both, and letting the owner submit into a 400 on a
           * money dialog is the worst place to discover a missing field.
           */
          disabled={
            loading ||
            !!blockMessage ||
            (effectiveType === 'partial' && refundAmount <= 0) ||
            !reason ||
            !reasonNote ||
            /*
             * A partial refund leaves a difference the client can see, and
             * this box is what accounts for it to them. The five chips are
             * written for a FULL refund — "Cancelled by the client" explains
             * why money came back, never why some was kept — so sending one
             * of them verbatim answers a question nobody asked.
             *
             * Unreachable rather than refused: the hint under the box says
             * what is wanted before the button is pressed.
             */
            (effectiveType === 'partial' && nothingWritten) ||
            ((stopPlan || deleteBooking) && !cancelReason)
          }
          className="bg-orange-600 hover:bg-orange-700"
        >
          {loading ? (
            <>
              <Loader2 className="me-2 h-4 w-4 animate-spin" />
              {recordable ? t('payments.refund.recording') : t('payments.refund.processing')}
            </>
          ) : (
            <>
              {recordable ? (
                <Banknote className="me-2 h-4 w-4" />
              ) : (
                <RotateCcw className="me-2 h-4 w-4" />
              )}
              {(recordable
                ? t('payments.refund.record_button')
                : t('payments.refund.submit_button')
              ).replace('{amount}', formatCurrency(refundAmount))}
            </>
          )}
        </Button>
        )}
      </div>
      </DialogContent>

      {/* The proper dialog for the job, rather than a second job bolted onto
          this one. Radix nests dialogs, so it opens above this without either
          dismissing the other. */}
      {livePlan && (
        <CancelPlanModal
          isOpen={showStopPlan}
          onClose={() => setShowStopPlan(false)}
          planId={livePlan.id}
          periodsRemaining={livePlan.periodsRemaining}
          // What is still held, not what was originally charged: money already
          // returned cannot be returned again.
          collectedAmount={maxRefundable}
          currency={currency}
          onSuccess={() => {
            setShowStopPlan(false);
            onSuccess?.(false);
            onClose();
          }}
          onError={message => onError?.(message)}
        />
      )}
    </Dialog>
  );
}

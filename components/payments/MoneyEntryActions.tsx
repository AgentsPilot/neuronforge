'use client';

import { useEffect, useRef, useState } from 'react';
import {
  MoreHorizontal,
  Send,
  Link2,
  Download,
  ExternalLink,
  X,
  RotateCcw,
  RefreshCw,
  Check,
  Loader2,
  AlertCircle,
  Banknote,
} from 'lucide-react';
import { createLogger } from '@/lib/logger';
import type { MoneyEntry } from '@/lib/payments/moneyItems';
import { MANUAL_METHODS, DEFAULT_MANUAL_METHOD } from '@/lib/payments/manualMethods';

const logger = createLogger({ module: 'MoneyEntryActions' });

/**
 * What can be done to one piece of money.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Actions belong to the ENTRY, not to the booking above it. "Send the booking"
 * is not a thing; sending an invoice is. A booking with two invoices has two
 * sets of actions, and putting them on the container would make it ambiguous
 * which invoice a click applied to.
 *
 * Only what is possible right now is offered. A draft cannot be refunded, a paid
 * invoice cannot be voided, and an invoice with no payment link has nothing to
 * copy — showing those greyed out teaches the reader to ignore the row, and
 * showing them live invites an error message instead of an outcome.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface EntryActionHandlers {
  onSend?: (entry: MoneyEntry) => Promise<void> | void;
  onResend?: (entry: MoneyEntry) => Promise<void> | void;
  onCopyLink?: (entry: MoneyEntry) => Promise<void> | void;
  onDownloadPdf?: (entry: MoneyEntry) => Promise<void> | void;
  onViewInStripe?: (entry: MoneyEntry) => void;
  onVoid?: (entry: MoneyEntry) => Promise<void> | void;
  /**
   * `method` is HOW the money arrived, when the caller asked.
   *
   * Optional so a caller that does not ask is unchanged: the handler falls
   * back to the server's own default, exactly as before.
   */
  onMarkPaid?: (entry: MoneyEntry, method?: string) => Promise<void> | void;
  onRefund?: (entry: MoneyEntry) => void;
}

interface MoneyEntryActionsProps extends EntryActionHandlers {
  entry: MoneyEntry;
  t: (key: string) => string;
  isRTL?: boolean;
  /**
   * Lay the actions out as visible buttons instead of behind a ⋯ menu.
   *
   * A list has no room, so there the menu is the only honest option. A drawer
   * has room, and hiding the actions there costs a click to answer a question
   * the screen should already be answering: what can I do with this?
   */
  inline?: boolean;
}

export function MoneyEntryActions({
  entry,
  t,
  isRTL = false,
  inline = false,
  onSend,
  onResend,
  onCopyLink,
  onDownloadPdf,
  onViewInStripe,
  onVoid,
  onMarkPaid,
  onRefund,
}: MoneyEntryActionsProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** The last failure, shown until the next attempt. */
  const [failed, setFailed] = useState<string | null>(null);
  /**
   * WHICH action failed, so the owner can be told in her own language.
   *
   * The server's sentence is English — "Failed to send invoice", "blocked:
   * recipient_not_allowlisted" — and putting it on screen hands a Hebrew
   * business owner an English string, sometimes an internal code. The raw
   * text stays in `failed` for the tooltip and the log; what she reads is
   * phrased from this.
   */
  const [failedKey, setFailedKey] = useState<string | null>(null);
  /**
   * Which irreversible action is waiting to be confirmed, if any.
   *
   * ⚠️ This can only ever STOP an action, never start one. Pressing a
   * destructive button now opens the confirmation instead of acting, and the
   * handler runs only on the second, explicit press. Before this there was no
   * confirmation on voiding at all: one tap on an unlabelled icon voided a
   * live invoice (slice 2 of approved design B, 2026-12-08).
   */
  const [confirming, setConfirming] = useState<string | null>(null);
  /**
   * Has the owner asked to see the other options?
   *
   * Design B hides everything but the next step behind "something else
   * happened", so the common case is one sentence and one button. Opening it
   * only reveals controls; it performs nothing.
   */
  const [showMore, setShowMore] = useState(false);
  /**
   * Which way the money arrived, for a payment being recorded by hand.
   *
   * Seeded with the server's own default, so pressing straight through
   * records what this surface has always recorded.
   */
  const [manualMethod, setManualMethod] = useState<string>(DEFAULT_MANUAL_METHOD);
  const menuRef = useRef<HTMLDivElement>(null);

  // A menu that stays open after you click elsewhere is a menu you have to
  // dismiss twice.
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const isInvoice = !!entry.invoiceId;
  const settled = ['paid', 'partially_refunded', 'refunded'].includes(entry.status);
  const remaining = entry.amount - entry.refunded;

  /**
   * What the owner READS when an action fails.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The server answers in English, and sometimes in code: "Failed to send
   * invoice", "blocked: recipient_not_allowlisted". Rendering that put an
   * English sentence, occasionally an internal identifier, in front of a
   * Hebrew-speaking business owner who cannot act on either.
   *
   * So the sentence is phrased HERE, from the action that failed, in the
   * reader's language. The server's own text is not thrown away: it stays in
   * `failed` as the tooltip and goes to the log, which is where whoever is
   * diagnosing it will look.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const FAILURE_COPY: Record<string, [string, string]> = {
    send: ['payments.failed.send', 'The invoice could not be sent. Please try again.'],
    resend: ['payments.failed.send', 'The invoice could not be sent. Please try again.'],
    markPaid: ['payments.failed.mark_paid', 'This could not be recorded as paid. Please try again.'],
    void: ['payments.failed.void', 'The invoice could not be cancelled. Please try again.'],
    link: ['payments.failed.link', 'The payment link could not be copied. Please try again.'],
    pdf: ['payments.failed.pdf', 'The file could not be downloaded. Please try again.'],
  };
  const failureText = () => {
    const [key, fallback] = (failedKey && FAILURE_COPY[failedKey]) ?? [
      'payments.failed.generic',
      'That did not work. Please try again.',
    ];
    return t(key) !== key ? t(key) : fallback;
  };

  /**
   * And what she reads when it WORKED.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The only confirmation used to be the button's icon turning into a tick for
   * 1.6 seconds. Two things eat it: the action refreshes the list, so the row
   * re-renders underneath the tick, and on a resend nothing about the row
   * changes anyway — an overdue invoice is still overdue after a reminder goes
   * out. So the owner pressed, the mail left, and the screen said nothing.
   *
   * Sending a client an email is not a silent operation. It is told plainly,
   * in the same slot the failure uses, so success and failure read the same
   * way rather than one shouting and the other whispering.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const DONE_COPY: Record<string, [string, string]> = {
    send: ['payments.done.send', 'The invoice has been sent.'],
    resend: ['payments.done.reminder', 'The reminder has been sent.'],
    markPaid: ['payments.done.mark_paid', 'Recorded as paid.'],
    void: ['payments.done.void', 'The invoice has been cancelled.'],
    link: ['payments.done.link', 'The payment link has been copied.'],
    pdf: ['payments.done.pdf', 'The file has been downloaded.'],
  };
  const doneText = () => {
    const entry = done ? DONE_COPY[done] : undefined;
    const [key, fallback] = entry ?? ['payments.done.generic', 'Done.'];
    return t(key) !== key ? t(key) : fallback;
  };

  const run = async (
    key: string,
    action?: (entry: MoneyEntry, extra?: string) => Promise<void> | void,
    /* An answer the owner gave before pressing, where the action asked for
       one — today, which way the money arrived. Undefined for every other
       action, which leaves their handlers called exactly as before. */
    extra?: string
  ) => {
    if (!action) return;
    setBusy(key);
    setFailed(null);
    setFailedKey(null);
    try {
      await action(entry, extra);
      /* Said, not just ticked — see `doneText`. Long enough to read a
         sentence: 1.6s was tuned for a tick on an icon. */
      setDone(key);
      setTimeout(() => setDone(null), 4000);
    } catch (err) {
      // There was no catch here at all. Every handler in `entryActions` throws
      // on failure, so a void refused with 409, a send that bounced, or a
      // payment link that came back empty produced an unhandled rejection, the
      // menu closed, and NOTHING appeared — no tick, no message. The absence of
      // the success tick was the only signal, which is not a signal.
      logger.warn({ err, action: key, invoiceId: entry.invoiceId }, 'Money action failed');
      setFailed(err instanceof Error ? err.message : String(err));
      setFailedKey(key);
    } finally {
      setBusy(null);
      setOpen(false);
      /* The question has been answered either way, so it closes. Left open,
         a failed void would sit there still asking. */
      setConfirming(null);
    }
  };

  /**
   * An action named by WHAT HAPPENED, not by the operation it performs.
   *
   * ───────────────────────────────────────────────────────────────────────
   * "Mark as paid" is a database operation. "The client paid another way" is
   * the thing the owner actually knows. Asking a non-technical business owner
   * to translate the second into the first is the usability gap on these
   * screens, and it is the same voice the advisor and the briefing already
   * use everywhere else.
   *
   * NEW keys, never the existing ones. `payments.mark_paid`,
   * `payments.void_invoice` and `payments.refund` are shared with
   * `PaymentInvoiceList`, `PaymentTransactionList` and the CRM row actions,
   * so rewording them here would silently reword three other screens. The
   * fallback is the old wording, so a dictionary that has not caught up reads
   * exactly as it does today.
   * ───────────────────────────────────────────────────────────────────────
   */
  const outcome = (key: string, fallback: string) => (t(key) !== key ? t(key) : fallback);

  const items: Array<{
    key: string;
    label: string;
    icon: typeof Send;
    action?: (entry: MoneyEntry, extra?: string) => Promise<void> | void;
    danger?: boolean;
  }> = [];

  if (isInvoice) {
    if (entry.status === 'draft' && onSend) {
      items.push({ key: 'send', label: t('payments.send') || 'Send', icon: Send, action: onSend });
    }

    // Chasing an unpaid invoice: the link, or another copy of the email.
    if (!settled && entry.status !== 'draft' && entry.status !== 'cancelled') {
      if (onCopyLink) {
        items.push({ key: 'link', label: t('payments.copy_payment_link') || 'Copy payment link', icon: Link2, action: onCopyLink });
      }
      if (onResend) {
        // A distinct icon from Send. Reduced to pictograms, "send" and "send
        // again" cannot be two identical paper planes next to each other —
        // though only one of them is ever offered at a time, since Send is for
        // drafts and Resend for what has already gone out.
        items.push({
          key: 'resend',
          label: outcome('payments.outcome.send_reminder', t('payments.resend') || 'Resend'),
          icon: RefreshCw,
          action: onResend,
        });
      }
      if (onMarkPaid) {
        items.push({
          key: 'markPaid',
          label: outcome('payments.outcome.paid_elsewhere', t('payments.mark_paid') || 'Mark as paid'),
          icon: Check,
          action: onMarkPaid,
        });
      }
    }

    if (onDownloadPdf) {
      items.push({ key: 'pdf', label: t('payments.download_pdf') || 'Download PDF', icon: Download, action: onDownloadPdf });
    }

    // Only when there is something to open. The handler falls back to doing
    // nothing without a hosted URL, so an invoice that never went to Stripe was
    // offering a button that silently did nothing — the same failure shape as
    // the copy-link bug, one screen over.
    if (onViewInStripe && entry.stripeHostedUrl) {
      items.push({
        key: 'stripe',
        label: t('payments.view_in_stripe') || 'View in Stripe',
        icon: ExternalLink,
        action: async e => onViewInStripe(e),
      });
    }

    // Voiding is for money never collected. A settled invoice is a record of
    // something that happened, and is refunded instead.
    if (!settled && entry.status !== 'cancelled' && onVoid) {
      items.push({
        key: 'void',
        label: outcome('payments.outcome.not_collecting', t('payments.void_invoice') || 'Void invoice'),
        icon: X,
        action: onVoid,
        danger: true,
      });
    }
  }

  /*
   * Can this money be returned from here at all?
   *
   * TWO WAYS YES, and they used to be conflated into one.
   *
   *   A Stripe payment with a reference — the intent or the charge — can be
   *   refunded through Stripe.
   *
   *   MANUAL money can be RECORDED as refunded. The business returns it the way
   *   it arrived and tells us, which closes the invoice, nets the reports and
   *   puts the reversal in the ledger on its own date.
   *
   * The second used to be excluded: the gate was `!!entry.processorRef`, and
   * the comment here said manual money "is returned outside Stripe too, so
   * there is nothing to offer" — true of the processor call, false of the
   * record. A business collecting by transfer could take money through the
   * platform and never show it coming back.
   *
   * Still excluded, deliberately: a payment whose `processor_type` is 'stripe'
   * but which never recorded a reference. That money DID go through Stripe and
   * has to come back through it — the server refuses to record one by hand, and
   * offering the action would only lead into a dialog that cannot act.
   */
  const isManualMoney = entry.processorType === 'manual';
  const canReturn = !!entry.processorRef || isManualMoney;

  if (settled && remaining > 0 && canReturn && onRefund) {
    items.push({
      key: 'refund',
      // "Record" for manual money, because that is what pressing it does: the
      // business returns the money itself and this writes it down. Calling it
      // Refund would promise the platform was moving something.
      label: isManualMoney
        ? outcome('payments.outcome.record_return', t('payments.refund.record_action'))
        : outcome('payments.outcome.return_money', t('payments.refund') || 'Refund'),
      icon: isManualMoney ? Banknote : RotateCcw,
      action: async e => onRefund(e),
      danger: true,
    });
  }

  if (items.length === 0) return null;

  if (inline) {
    /*
     * ─────────────────────────────────────────────────────────────────────
     * EVERY CONTROL CARRIES ITS NAME, AND THE IRREVERSIBLE ONES SIT APART.
     *
     * This was a flat row of icon-only buttons whose only name was a `title`
     * tooltip. The note that stood here argued seven spelled-out actions
     * wrap onto three lines — true, and the wrong trade: a tooltip does not
     * exist on a touch screen, so on a phone these buttons had no name at
     * all. The platform's owners are not technical, and "the difference
     * between downloading a PDF and voiding an invoice is a glyph shape" is
     * not a thing to ask them to know.
     *
     * Worse, `void` and `refund` sat in that same row, one tap from
     * `Download PDF`, separated only by a thin orange ring.
     *
     * Approved design B, 2026-12-08: names on everything, and the two that
     * cannot be undone below a divider under a heading that says so.
     *
     * ⚠️ PRESENTATION ONLY. `items` above is untouched, so exactly the same
     * actions are offered under exactly the same conditions; `run` and every
     * handler are untouched. Nothing here changes what a press does, what it
     * sends, or when it is allowed. Splitting the array is a render order,
     * not a rule.
     * ─────────────────────────────────────────────────────────────────────
     */
    const safe = items.filter(item => !item.danger);
    const irreversible = items.filter(item => item.danger);

    /*
     * ─────────────────────────────────────────────────────────────────────
     * ONE PROMINENT CONTROL: THE NEXT STEP. Design B.
     *
     * Everything here used to carry equal weight, so "send a reminder" and
     * "download PDF" were the same button and there was nothing to follow.
     *
     * The rule is deliberately DUMB and written out here rather than
     * inferred: getting money out is the step on anything unsettled that can
     * be sent or chased, and anything settled has no next step at all, so a
     * paid row keeps only quiet controls. A guided step that confidently
     * points at the wrong action is worse for a non-technical owner than no
     * guidance, which is why no model picks this.
     *
     * `resend` is the chase on a late invoice: the drawer swaps that handler
     * for `/invoices/[id]/chase`, which sends the amount, the due date and
     * how many days overdue — not the original bill a second time.
     * ─────────────────────────────────────────────────────────────────────
     */
    const primary = settled
      ? null
      : (safe.find(item => item.key === 'send' || item.key === 'resend') ?? null);
    const quiet = safe.filter(item => item !== primary);

    const say = (key: string, fallback: string) => (t(key) !== key ? t(key) : fallback);

    /* Money, without the crash: `Intl` throws on a malformed currency code,
       and this renders inside a drawer that is already open. */
    const money = (value: number) => {
      const locale = isRTL ? 'he-IL' : undefined;
      try {
        return new Intl.NumberFormat(locale, { style: 'currency', currency: entry.currency }).format(value);
      } catch {
        return new Intl.NumberFormat(locale).format(value);
      }
    };

    /*
     * ─────────────────────────────────────────────────────────────────────
     * WHAT IS GOING ON, IN ONE SENTENCE. Slice 3 of design B.
     *
     * Built ONLY from facts this entry carries: its status and its due date.
     * It deliberately does not say how many reminders went out or when,
     * because `MoneyEntry` carries neither — and a sentence that invents
     * that is worse than no sentence at all (absence is not zero).
     *
     * Silent on anything settled, cancelled or not yet due: there is no next
     * step, and a line saying so is noise above the controls.
     *
     * Hebrew has a DUAL form, so "2 days" is its own phrasing and not a
     * plural with the number 2 in it — the same rule the insight cards'
     * plural guard enforces.
     * ─────────────────────────────────────────────────────────────────────
     */
    const dueOn = entry.dueDate ?? (entry.dateKind === 'due' ? entry.date : null);
    const daysLate = (() => {
      if (!dueOn) return null;
      const due = Date.parse(dueOn);
      if (Number.isNaN(due)) return null;
      return Math.floor((Date.now() - due) / 86_400_000);
    })();

    const nextStep = (() => {
      if (settled || entry.status === 'cancelled') return null;
      if (entry.status === 'draft') {
        return say('payments.next.draft', 'This invoice has not been sent to the client yet.');
      }
      if (daysLate === null || daysLate <= 0) return null;
      if (daysLate === 1) return say('payments.next.late_one', 'The money has not arrived. It was due yesterday.');
      if (daysLate === 2) return say('payments.next.late_two', 'The money has not arrived. It was due two days ago.');
      return say('payments.next.late_many', 'The money has not arrived. It was due {days} days ago.').replace(
        '{days}',
        String(daysLate)
      );
    })();

    /*
     * Which irreversible actions ask before acting. Slice 2 of design B.
     *
     * `void` only. `refund` opens `RefundModal`, which is itself a four-question
     * flow ending in a read-back, so putting a confirmation in front of it would
     * be two prompts for one decision — and the second one would be the weaker.
     */
    const CONFIRMS_HERE = new Set(['void', 'markPaid']);

    const consequenceOf = (key: string) => {
      if (key !== 'void') return null;
      const amount = money(entry.amount - entry.refunded);
      return entry.invoiceNumber
        ? say('payments.confirm.void_named', '{invoice} will be voided. {amount} comes off what this client owes.')
            .replace('{invoice}', entry.invoiceNumber)
            .replace('{amount}', amount)
        : say('payments.confirm.void', 'This invoice will be voided. {amount} comes off what this client owes.').replace(
            '{amount}',
            amount
          );
    };

    /**
     * The line under an option, saying what choosing it will mean.
     *
     * ───────────────────────────────────────────────────────────────────────
     * The point of naming an action "the client paid another way" is lost if
     * the owner still has to work out what the system will do about it. Each
     * option explains itself in one short line, which is the whole difference
     * between a guided step and a menu.
     *
     * Keyed here rather than on `items`, so the array the gating builds stays
     * exactly as it was and the ⋯ menu is unaffected.
     * ───────────────────────────────────────────────────────────────────────
     */
    const HINTS: Record<string, [string, string]> = {
      markPaid: ['payments.hint.paid_elsewhere', 'Cash, a transfer, anything else. We will mark it paid.'],
      link: ['payments.hint.link', 'To send it to the client some other way.'],
      pdf: ['payments.hint.pdf', 'A file to keep or to forward.'],
      stripe: ['payments.hint.stripe', 'Opens in a new tab. Nothing changes.'],
      void: ['payments.hint.not_collecting', 'The invoice is cancelled and stops counting as owed.'],
      refund: ['payments.hint.return_money', 'The money goes back to the client.'],
    };
    const hintFor = (key: string) => {
      const entry = HINTS[key];
      return entry ? say(entry[0], entry[1]) : null;
    };

    /*
     * One option, drawn the same way wherever it appears — a full-width row
     * with its name and its explanation, as approved design B draws them.
     * Only the tone differs, so the two groups cannot drift into looking like
     * different kinds of control.
     */
    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE QUESTION AN OPTION ASKS BEFORE IT ACTS.
     *
     * Two shapes, one frame:
     *   · `markPaid` asks HOW the money arrived, because the ledger records
     *     it and the owner is the only one who knows. The contact drawer's
     *     modal has always asked; this row posted `bank_transfer` for
     *     everything, so the same question had two answers depending on the
     *     screen — and one of them was a guess written down as fact.
     *   · `void` states the consequence, because nothing can undo it.
     *
     * Inline, not a modal: design B puts the question where the control is.
     * The chips are the contact drawer's, from the one shared list, so the
     * two cannot drift.
     * ───────────────────────────────────────────────────────────────────────
     */
    const confirmPanel = (item: (typeof items)[number]) => {
      const asksMethod = item.key === 'markPaid';
      return (
        <div
          key={item.key}
          className={`w-full rounded-lg border p-2.5 ${
            asksMethod
              ? 'border-[var(--v2-border)] bg-[var(--v2-surface-hover)]'
              : 'border-orange-500/40 bg-orange-500/5'
          }`}
        >
          {asksMethod ? (
            <>
              {/* The panel keeps the name of what is being confirmed. Without
                  it the chips floated under a bare "Payment method" and the
                  owner had lost the sentence that brought her here. */}
              <span className="mb-0.5 block text-[13px] font-semibold text-[var(--v2-text-primary)]">
                {item.label}
              </span>
              <span className="mb-2 block text-[11px] font-medium text-[var(--v2-text-muted)]">
                {say('payments.payment_method', 'Payment method')}
              </span>
              <div className="mb-2.5 flex flex-wrap gap-1.5" role="radiogroup">
                {MANUAL_METHODS.map(option => {
                  const picked = manualMethod === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={picked}
                      disabled={busy !== null}
                      onClick={event => {
                        event.stopPropagation();
                        setManualMethod(option.value);
                      }}
                      /*
                        A CHOSEN CHIP IS NOT A BUTTON TO PRESS.
                        Filled solid, it wore the same orange as the confirm
                        beneath it and the primary above it — three solid
                        accents in one card, none of them reading as "the"
                        action. Selection is now a tint and a coloured edge,
                        which leaves exactly one filled control: the one that
                        does something.
                      */
                      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-all disabled:opacity-50 ${
                        picked
                          ? 'font-semibold'
                          : 'border-[var(--v2-border)] text-[var(--v2-text-secondary)] hover:text-[var(--v2-text-primary)]'
                      }`}
                      style={
                        picked
                          ? {
                              background: 'color-mix(in srgb, var(--v2-primary) 14%, transparent)',
                              borderColor: 'var(--v2-primary)',
                              color: 'var(--v2-primary)',
                            }
                          : { background: 'transparent' }
                      }
                    >
                      {say(option.labelKey, option.fallback)}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="mb-2 text-[12.5px] leading-snug text-[var(--v2-text-primary)]">
              {consequenceOf(item.key) ?? item.label}
            </p>
          )}

          {/* The card is wide enough, so the pair fills it: the confirm takes
              twice the cancel, as the mockup draws it. Bunched at one end they
              left half the panel empty and read as an afterthought. */}
          <div className="flex gap-1.5">
            <button
              onClick={event => {
                event.stopPropagation();
                setConfirming(null);
              }}
              disabled={busy !== null}
              className="inline-flex flex-1 items-center justify-center rounded-lg border border-[var(--v2-border)] px-3 py-2 text-xs font-semibold text-[var(--v2-text-secondary)] transition-colors hover:border-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)] disabled:opacity-50"
              style={{ background: 'transparent' }}
            >
              {asksMethod
                ? say('common.cancel', 'Cancel')
                : say('payments.confirm.keep', 'No, keep it')}
            </button>
            <button
              onClick={event => {
                event.stopPropagation();
                /* The method rides along only for the action that asked for
                   it; every other confirm calls its handler as before. */
                run(item.key, item.action, asksMethod ? manualMethod : undefined);
              }}
              disabled={busy !== null}
              className={`inline-flex flex-[2] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-white transition-all hover:brightness-110 active:scale-[0.97] disabled:opacity-50 ${
                asksMethod ? 'ap-primary-lift' : 'bg-orange-600'
              }`}
              style={asksMethod ? { background: 'var(--v2-primary)' } : undefined}
            >
              {busy === item.key && (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              )}
              {asksMethod
                ? say('payments.confirm.mark_paid_yes', 'Mark it paid')
                : say('payments.confirm.void_yes', 'Yes, void it')}
            </button>
          </div>
        </div>
      );
    };

    const optionRow = (item: (typeof items)[number]) => {
      /* Asking replaces the row, in whichever group it sits. */
      if (confirming === item.key) return confirmPanel(item);
      const hint = hintFor(item.key);
      return (
        <button
          key={item.key}
          onClick={event => {
            event.stopPropagation();
            /* A destructive action ASKS. Everything else behaves exactly as
               it did: one press, same handler, same arguments. */
            if (CONFIRMS_HERE.has(item.key)) {
              setFailed(null);
              setConfirming(item.key);
              return;
            }
            run(item.key, item.action);
          }}
          disabled={busy !== null}
          /* The label is visible text, so `aria-label` would be a second,
             competing name. The accessible name comes from the text. */
          className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-start transition-colors hover:bg-[var(--v2-surface-hover)] disabled:opacity-50"
          style={{ background: 'transparent', border: 'none' }}
        >
          <span
            className={`mt-0.5 shrink-0 ${
              item.danger ? 'text-orange-600' : 'text-[var(--v2-text-muted)]'
            }`}
          >
            {busy === item.key ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : done === item.key ? (
              <Check className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            ) : (
              <item.icon className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={`block text-[13px] font-semibold ${
                item.danger ? 'text-orange-600' : 'text-[var(--v2-text-primary)]'
              }`}
            >
              {item.label}
            </span>
            {hint && (
              <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--v2-text-muted)]">
                {hint}
              </span>
            )}
          </span>
        </button>
      );
    };

    return (
      <div className="min-w-0">
        {failed && (
          /* The owner reads the sentence; the server's own words stay on the
             tooltip for whoever is diagnosing it. */
          <p
            className="mb-1.5 flex items-start gap-1.5 text-[11px] text-red-600"
            title={failed}
            role="alert"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{failureText()}</span>
          </p>
        )}

        {/* Said out loud, in the same slot as the failure, so the two carry
            equal weight. `role="status"` so a screen reader hears it too. */}
        {done && !failed && (
          <p
            className="mb-1.5 flex items-start gap-1.5 text-[11.5px] font-medium text-emerald-500"
            role="status"
          >
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{doneText()}</span>
          </p>
        )}

        {/*
          THE NEXT STEP, led by the state. Design B draws this as the one
          prominent thing: a small label, the sentence at reading size, then
          the single control. The sentence is not a caption under the buttons;
          it is the reason the button is there.
        */}
        {(nextStep || primary) && (
          <div className="mb-2.5">
            {nextStep && (
              <>
                <p className="m-0 mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--v2-text-muted)]">
                  {say('payments.next_step', 'Next step')}
                </p>
                <p className="m-0 mb-2.5 text-[13.5px] font-medium leading-snug text-[var(--v2-text-primary)]">
                  {nextStep}
                </p>
              </>
            )}
          </div>
        )}

        {/* Full width, as the mockup draws it, in the Needs-you card's visual
            language: same radius, weight and lift. */}
        {primary && (
          <button
            onClick={event => {
              event.stopPropagation();
              run(primary.key, primary.action);
            }}
            disabled={busy !== null}
            className="ap-primary-lift flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-[13px] font-semibold transition-all hover:brightness-110 active:scale-[0.97] disabled:opacity-50"
            style={{ background: 'var(--v2-primary)', color: '#fff' }}
          >
            {busy === primary.key ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            ) : done === primary.key ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <primary.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{primary.label}</span>
          </button>
        )}

        {/*
          ─────────────────────────────────────────────────────────────────
          ONE DOOR, NOT EIGHT BUTTONS. Design B.

          With a next step on offer, everything else waits behind "something
          else happened" — the common case is a sentence and one control.
          With NO next step (a settled row) the quiet actions show at once,
          because an owner should not have to open a door to download a PDF
          of something already paid; only the irreversible ones stay behind
          it.

          Opening reveals controls and performs nothing.
          ─────────────────────────────────────────────────────────────────
        */}
        {!primary && quiet.length > 0 && (
          <div className="flex flex-col gap-0.5">{quiet.map(optionRow)}</div>
        )}

        {!showMore && (primary ? quiet.length + irreversible.length : irreversible.length) > 0 && (
          <button
            onClick={event => {
              event.stopPropagation();
              setShowMore(true);
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-1 py-1.5 text-xs font-semibold text-[var(--v2-text-muted)] transition-colors hover:text-[var(--v2-text-primary)] ${
              primary || quiet.length > 0 ? 'mt-1.5' : ''
            }`}
            style={{ background: 'transparent', border: 'none' }}
          >
            {say('payments.something_else', 'Something else happened')}
            <span aria-hidden="true">{isRTL ? '←' : '→'}</span>
          </button>
        )}

        {showMore && primary && quiet.length > 0 && (
          <div className="mt-1.5 flex flex-col gap-0.5">{quiet.map(optionRow)}</div>
        )}

        {irreversible.length > 0 && showMore && (
          <div
            className={
              safe.length > 0
                ? 'mt-2.5 border-t border-[var(--v2-border)] pt-2.5'
                : undefined
            }
          >
            {/* Said once, above both, rather than implied by a ring nobody
                reads as a warning. */}
            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--v2-text-muted)]">
              {t('payments.cannot_be_undone') !== 'payments.cannot_be_undone'
                ? t('payments.cannot_be_undone')
                : 'Cannot be undone'}
            </p>
            <div className="flex flex-col gap-0.5">
              {irreversible.map(optionRow)}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative shrink-0" ref={menuRef}>
      <button
        onClick={event => {
          event.stopPropagation();
          setOpen(!open);
        }}
        className={`flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--v2-border)] ${
          failed ? 'text-red-600' : 'text-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)]'
        }`}
        // A row has no room for a sentence, so the failure becomes the tooltip
        // and the trigger goes red. Better than the previous nothing at all.
        title={failed ? failureText() : (t('common.actions') ?? 'Actions')}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : done ? (
          <Check className="h-3.5 w-3.5 text-emerald-500" />
        ) : failed ? (
          <AlertCircle className="h-3.5 w-3.5" />
        ) : (
          <MoreHorizontal className="h-3.5 w-3.5" />
        )}
      </button>

      {open && (
        <div
          className={`absolute z-20 mt-1 min-w-[180px] overflow-hidden rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface)] shadow-lg ${
            isRTL ? 'start-0' : 'end-0'
          }`}
        >
          {items.map(item => (
            <button
              key={item.key}
              onClick={event => {
                event.stopPropagation();
                run(item.key, item.action);
              }}
              disabled={busy !== null}
              className={`flex w-full items-center gap-2 px-3 py-2 text-[12px] hover:bg-[var(--v2-surface-hover)] disabled:opacity-50 ${
                item.danger ? 'text-orange-600' : 'text-[var(--v2-text-secondary)]'
              }`}
            >
              <item.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

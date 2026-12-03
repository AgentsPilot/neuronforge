'use client';

/**
 * A client asking for their money back.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT ASKS IN BOOKINGS, NOT IN PAYMENTS.
 *
 * Somebody wanting a refund is thinking "the session I cancelled", never
 * "transaction a876d569". The list is what they paid for, in their own words,
 * and the money behind each line is the server's problem — see
 * `lib/payments/refundableBookings.ts`.
 *
 * A LIST, NOT A `<select>`. Twelve long names in a dropdown on a phone is a
 * guess, and a wrong guess here asks for the wrong money back. The rows carry
 * what the client actually remembers — what it was for, how much, when they
 * paid, and the invoice number they have already read in an email from this
 * business — because on a real account several bookings share a name and an
 * amount, and the only thing that reliably separates them is the clock.
 *
 * NOTHING IS DECIDED HERE. This records a request. No money moves, nothing is
 * promised, and the copy says so: the owner answers.
 */

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Search } from 'lucide-react';

/**
 * The mark beside every label on this form, because every field is required.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SEEN AS AN ASTERISK, HEARD AS A WORD.
 *
 * The red `*` is what the owner asked for and what a form reader expects, but
 * an asterisk alone is a shape with no name: a screen reader announces "star",
 * or nothing at all, and the field sounds optional.
 *
 * So the mark is `aria-hidden` and the word rides behind it in `sr-only`. One
 * fact, told the way each reader can take it. The inputs carry `required` and
 * `aria-required` besides, and the reason group carries `aria-required` because
 * a row of buttons has no required state of its own.
 */
function Required({ t }: { t: (key: string) => string }) {
  return (
    <>
      <span
        className="ms-1 text-sm font-bold"
        style={{ color: 'var(--ap-danger)' }}
        aria-hidden="true"
      >
        *
      </span>
      <span className="sr-only">{t('refund.required')}</span>
    </>
  );
}

/** One payment behind a booking. Mirrors `RefundablePayment` on the server. */
export interface RefundablePaymentRow {
  transactionId: string;
  refundable: number;
  paid: number;
  currency: string;
  method: string | null;
  paidAt: string | null;
  invoiceNumber: string | null;
  /** False means somebody has to hand it back. See the picker below. */
  viaProcessor: boolean;
}

/** One line the client can choose. Shaped by `/api/book/manage/[token]`. */
export interface RefundableBooking {
  bookingId: string;
  title: string;
  startTime: string | null;
  refundable: number;
  currency: string;
  paid: number;
  paidAt: string | null;
  /** When they already asked about this one. Set means it cannot be chosen. */
  requestedAt: string | null;
  invoiceNumber: string | null;
  /**
   * The payments behind this booking, so one of them can be chosen.
   *
   * OPTIONAL, and read through a `?? []` at every use. The field is sent by
   * `/api/book/manage/[token]` today, but during a rolling deploy a new bundle
   * can reach an old route for a few minutes, and `paymentRows.length` on
   * `undefined` would throw and take the whole refund form down rather than
   * just hide a picker. Absent means "we were not told", which renders as the
   * form behaved before this existed.
   */
  paymentRows?: RefundablePaymentRow[];
}

interface Props {
  token: string;
  bookings: RefundableBooking[];
  /** The reader's language and direction, as the page already resolved them. */
  locale: string;
  t: (key: string) => string;
  onSent?: () => void;
  /**
   * The row the client is currently asking about, or null.
   *
   * The page uses it to stop contradicting itself: its money cards describe the
   * booking whose LINK was opened, which is very often not the one the refund
   * is about. A client choosing "₪74.99, the renovation quote" should not be
   * reading "₪800 overdue" beside it.
   */
  onChoose?: (booking: RefundableBooking | null) => void;
}

/** The five the owner already uses in their own refund dialog. */
const REASONS = [
  'cancelled_by_client',
  'service_not_delivered',
  'duplicate_payment',
  'no_show',
  'goodwill',
] as const;

export function RefundPanel({ token, bookings, locale, t, onSent, onChoose }: Props) {
  /*
   * Auto-selected only when there is exactly one choice AND it is still open to
   * being chosen. Pre-selecting a booking the client has already asked about
   * would arm a button that cannot work.
   */
  const [chosen, setChosen] = useState<string | null>(() => {
    const free = bookings.filter(b => !b.requestedAt);
    return free.length === 1 ? free[0].bookingId : null;
  });
  /*
   * NOTHING IS PRE-ANSWERED. Every field on this form is the client's to fill.
   *
   * `reason` defaulted to `cancelled_by_client`, which is a claim about why
   * somebody wants their money back, made on their behalf before they had said
   * anything. The owner then read it as the client's own words and answered on
   * that basis. A refund is a dispute about money, and a guessed reason is the
   * worst kind of default: it looks like an answer.
   */
  const [reason, setReason] = useState<string | null>(null);
  const [amount, setAmount] = useState<string>('');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  /* Open while there is a choice to make, closed once it is made. A client
     with exactly one refundable payment never opens it at all. */
  const [picking, setPicking] = useState(false);
  /**
   * Which payment, when the client has a view on it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * NULL IS AN ANSWER, AND IT IS THE DEFAULT.
   *
   * The booking is still the question this form asks. A client who paid once,
   * or who paid twice and does not mind which half comes back, never touches
   * this and the request goes as it always did.
   *
   * It exists for the client who DOES mind: a deposit by card and a balance in
   * cash are not interchangeable, one returns in a click and the other has to
   * be handed over. Without this the business had to telephone and ask which
   * one they meant.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [payment, setPayment] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const booking = bookings.find(b => b.bookingId === chosen) ?? null;

  /* Announced as an effect rather than from the click, so the auto-selected
     single booking reaches the page too — that choice is never clicked. */
  useEffect(() => {
    onChoose?.(booking);
    /* Cleared when the panel goes, so the page stops showing a selection that
       is no longer on screen. */
    return () => onChoose?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking?.bookingId]);

  /*
   * THE FORMATTERS COME FIRST, because the memos below call them.
   *
   * A `const` arrow function is not hoisted, so `groups` reading `monthOf`
   * from further down the file threw at render: "Cannot access 'monthOf'
   * before initialization". Declaration order IS the dependency order here,
   * and nothing between these and the memos may be moved above them.
   */
  const money = (value: number, currency: string) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 })
      .format(value);

  /*
   * HOW A PERSON REMEMBERS A PAYMENT.
   *
   * "לפני 3 ימים" is how somebody recalls paying; "12 בנוב׳, 23:48" is how a
   * database records it. `Intl.RelativeTimeFormat` says it in the reader's own
   * language without a table of strings to translate.
   *
   * The exact clock is kept for one case and one only — two rows that would
   * otherwise read identically — because that is the case it was added for.
   * On this account six bookings share a name, an amount AND a day, and the
   * minute is the only thing that separates them.
   */
  const relative = (iso: string) => {
    const days = Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (days < 1) return rtf.format(0, 'day');
    if (days < 30) return rtf.format(-days, 'day');
    if (days < 365) return rtf.format(-Math.round(days / 30), 'month');
    return rtf.format(-Math.round(days / 365), 'year');
  };

  const exactly = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));

  /* The month a payment belongs to, as a heading. */
  const monthOf = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(iso))
      : t('refund.no_date');


  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A LONG-STANDING CLIENT HAS A LONG LIST.
   *
   * Most people have one or two payments behind them and the list is three
   * lines. A package client, or anyone a few years in, can have fifty — and a
   * fifty-row list pushes the amount, the reason and the button so far down
   * the page that the form reads as a wall rather than a question.
   *
   * So the list is capped in HEIGHT rather than in CONTENT: everything stays
   * reachable, and the form below it stays on screen. Nothing is hidden from
   * somebody scrolling, which a "show more" would do to the one row they
   * happen to want.
   *
   * The filter appears only once there is enough to be worth filtering.
   * Offering a search box above three rows is chrome that says "this will be
   * hard", about something that is not.
   */
  const FILTER_FROM = 6;
  const showFilter = bookings.length >= FILTER_FROM;

  /*
   * Rows that would read the same without the clock.
   *
   * Computed over ALL of them rather than per row, because ambiguity is a
   * property of the set: one payment of ₪400 on Tuesday needs no minute, and
   * six do. Showing the time on every row would make the common case harder
   * to read in order to rescue the rare one.
   */
  const ambiguous = useMemo(() => {
    const seen = new Map<string, number>();
    for (const b of bookings) {
      const key = `${b.title}|${b.refundable}|${(b.paidAt ?? '').slice(0, 10)}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return seen;
  }, [bookings]);

  const isAmbiguous = (b: RefundableBooking) =>
    (ambiguous.get(`${b.title}|${b.refundable}|${(b.paidAt ?? '').slice(0, 10)}`) ?? 0) > 1;

  /**
   * Do two payments of the CHOSEN booking fall on the same day?
   *
   * The same rule as `ambiguous` above, one level down. Measured on this
   * account: a plan taken in two $40 card installments two minutes apart,
   * where "today" on both rows makes them a matched pair and the minute is the
   * only thing between them.
   *
   * A property of the set again, so it is asked once for the whole list rather
   * than per row.
   */
  const ambiguousPayments = useMemo(() => {
    const days = (booking?.paymentRows ?? [])
      .map(p => (p.paidAt ?? '').slice(0, 10))
      .filter(Boolean);
    return new Set(days).size !== days.length;
  }, [booking]);

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return bookings;
    /* Name, invoice number and amount — the three things somebody would type.
       The amount as plain digits, so "400" finds ₪400 whatever the locale
       renders around it. */
    return bookings.filter(b =>
      /*
       * EVERY invoice behind the booking, not just the one on the row.
       *
       * The placeholder promises a search by invoice, and the row now prints
       * "2 payments" rather than naming one of them — so a client typing the
       * number from the email they are holding would have found nothing on a
       * staged booking. It was already broken before that: only one of the
       * numbers was ever matchable, and which one was arbitrary.
       */
      [
        b.title,
        b.invoiceNumber ?? '',
        ...(b.paymentRows ?? []).map(p => p.invoiceNumber ?? ''),
        String(b.refundable),
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle)
    );
  }, [bookings, filter]);

  /*
   * Grouped by the month they paid, in the order they already arrived.
   *
   * Eleven equal rows is a wall; three headed groups is a list somebody can
   * start reading. The groups are built from the sorted array rather than
   * sorted again, so the newest month leads and nothing is re-ordered inside
   * it.
   */
  const groups = useMemo(() => {
    const out: Array<{ heading: string; rows: RefundableBooking[] }> = [];
    for (const b of shown) {
      const heading = monthOf(b.paidAt);
      const last = out[out.length - 1];
      if (last && last.heading === heading) last.rows.push(b);
      else out.push({ heading, rows: [b] });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, locale]);

  /* Headings earn their place only once there is more than one. */
  const showHeadings = groups.length > 1;

  /*
   * EVERY FIELD IS ASKED FOR, NONE IS ASSUMED.
   *
   * The amount used to fall back to the whole refundable sum when the box was
   * left empty, so a client who never typed a figure still asked for all of it
   * — and the owner received a request that looked deliberate. The cap is still
   * the cap: it can be reduced, never raised, because the database would refuse
   * anyway. What changed is that the figure has to be typed.
   */
  /** See `paymentRows`: absent means we were not told, never a crash. */
  const paymentRows = booking?.paymentRows ?? [];

  /**
   * What identifies a row: its invoice number, or how many invoices it has.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * ONE NUMBER IS A LIE ON A BOOKING THAT HAS SEVERAL.
   *
   * A booking billed in stages carries an invoice per stage, and the row has
   * space for one. It used to print whichever the server happened to pick,
   * beside the date of a DIFFERENT payment, so the client was asked to
   * recognise a pairing that never existed.
   *
   * The server no longer mismatches them, but naming one of three invoices is
   * still a half-truth on a line whose whole job is to be recognised. So a row
   * with several says how many it has, and the numbers themselves appear in the
   * picker underneath, where each sits beside its own amount and date. A row
   * with exactly one keeps the number, which is where it identifies anything.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const rowMark = (b: RefundableBooking) => {
    /*
     * ───────────────────────────────────────────────────────────────────────
     * EVERY INVOICE THE BOOKING HAS, NOT ONE OF THEM AND NOT NONE.
     *
     * Three attempts, and the first two were both wrong:
     *
     *   1. One number, whichever the query returned first, beside the date of
     *      a DIFFERENT payment. It described a pairing that never existed.
     *   2. No number at all on a booking with several, so the list showed an
     *      invoice on some rows and nothing on others. Consistent only in
     *      being unhelpful: the number is what the client has in the email
     *      they are holding, and it is the best identifier the row has.
     *
     * So: all of them. A staged booking names its stages, a single payment
     * names its one, and every row answers the same question. Capped at two
     * with a count, because a twelve-period plan would otherwise wrap the row
     * to four lines — and the amount already says how many there are.
     *
     * Empty when no payment carried an invoice at all, which happens: booking
     * `034000ad` on this account has one payment and no invoice. The clock
     * added by `isAmbiguous` is then the only thing separating it from its
     * twin, and the payment list below it carries its own date.
     * ───────────────────────────────────────────────────────────────────────
     */
    const rows = b.paymentRows ?? [];

    /* No rows in the payload at all: the server's single answer is all there
       is. See `paymentRows` on the interface. */
    if (rows.length === 0) return b.invoiceNumber ?? '';

    const numbers = rows
      .map(r => r.invoiceNumber)
      .filter((n): n is string => Boolean(n));

    if (numbers.length === 0) return '';
    if (numbers.length <= 2) return numbers.join(', ');
    return `${numbers.slice(0, 2).join(', ')} +${numbers.length - 2}`;
  };

  /**
   * "across 2 payments", or nothing when the figure is one payment.
   *
   * The amount still leads the row — people remember what they paid far better
   * than a service name they did not write, and several bookings on a real
   * account share a name — but a SUM in that slot reads as a payment and is
   * not one. On this account the $50.00 row is $10 left of one payment plus
   * $40 of another: a figure the client has never seen on a statement, an
   * invoice or an email.
   *
   * So the figure keeps its place and stops claiming to be a payment.
   */
  const rowSpread = (b: RefundableBooking) => {
    const count = b.paymentRows?.length ?? 0;
    return count > 1 ? t('refund.across_payments').replace('{count}', String(count)) : '';
  };

  /**
   * The payment they picked, resolved from the booking rather than remembered.
   *
   * A booking with exactly ONE payment needs no choosing: that payment is the
   * booking's money, so it stands selected without anybody pressing it. Derived
   * rather than pushed into state by an effect, so there is no moment where the
   * two disagree and no hook to place.
   */
  const soleRow = paymentRows.length === 1 ? paymentRows[0] : null;
  const chosenPayment = payment
    ? paymentRows.find(p => p.transactionId === payment) ?? null
    : soleRow;

  /*
   * The ceiling follows the choice: the booking's total, or the one payment's
   * own remainder once they have named it. The server applies the same rule,
   * so a figure this form accepts is never refused after the press.
   */
  const max = chosenPayment ? chosenPayment.refundable : booking?.refundable ?? 0;
  const asked = Number(amount);
  const amountMissing = amount.trim() === '' || !Number.isFinite(asked);
  const overMax = !amountMissing && asked > max + 1e-9;
  const tooSmall = !amountMissing && asked <= 0;
  const noteMissing = note.trim() === '';
  /* The booking is required too, but it gates this whole block: the fields do
     not render until one is chosen. */
  const incomplete = amountMissing || overMax || tooSmall || !reason || noteMissing;

  async function submit() {
    if (!booking || busy || incomplete || !reason) return;
    setBusy(true);
    setError(null);

    try {
      const response = await fetch(`/api/book/manage/${token}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        /*
         * The booking, and the payment only when the client named one.
         *
         * This used to send the booking and nothing else, on the reasoning
         * that nothing from the browser may name a payment. The id is still
         * never trusted: the route validates it against its own list for this
         * booking, exactly as it already does with `booking_id`. What changed
         * is that a client who knows which charge they want can now say so,
         * instead of the business phoning to ask.
         */
        body: JSON.stringify({
          booking_id: booking.bookingId,
          ...(chosenPayment ? { transaction_id: chosenPayment.transactionId } : {}),
          amount: asked,
          reason,
          /* Always present now, so the owner never reads a request with the
             explanation missing. */
          note: note.trim(),
        }),
      });

      const body = await response.json().catch(() => ({}));

      if (!response.ok || !body?.success) {
        setError(body?.error || t('refund.failed'));
        return;
      }

      setSent(true);
      onSent?.();
    } catch {
      setError(t('refund.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="flex items-start gap-3">
        <Check className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--ap-brand)' }} aria-hidden />
        <div>
          <p className="font-bold" style={{ color: 'var(--ap-text)' }}>
            {t('refund.sent_title')}
          </p>
          <p className="mt-1 text-sm" style={{ color: 'var(--ap-text-muted)' }}>
            {t('refund.sent_body')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="text-lg font-bold" style={{ color: 'var(--ap-text)' }}>
          {t('refund.title')}
        </h3>
        <p className="mt-1 text-sm" style={{ color: 'var(--ap-text-muted)' }}>
          {t('refund.lead')}
        </p>
      </div>

      {/* WHICH PAYMENT */}
      {/*
        ─────────────────────────────────────────────────────────────────────
        CHOSEN, IT COLLAPSES.

        A list that stays eleven rows tall after the choice is made pushes the
        amount, the reason and the button off a phone screen, and goes on
        asking a question that has been answered. Closed, it is one row that
        says what was picked, with a way back.

        It is NOT a dropdown, which would be the obvious way to get that: a
        native `select` renders one line per option, and six of these rows
        share a name — the amount and the minute that separate them would be
        truncated away, on the end, which is where they live. A custom
        combobox renders what it likes and owes listbox semantics, focus
        trapping and keyboard navigation for the privilege. Open-then-collapse
        buys the same compactness with none of that.
        ───────────────────────────────────────────────────────────────────── */}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-bold" style={{ color: 'var(--ap-text)' }}>
          {t('refund.which')}
        </legend>

        {booking && !picking ? (
          <div
            className="flex items-start gap-3 p-3"
            style={{
              borderRadius: 'var(--ap-radius-md)',
              border: '1.5px solid var(--ap-brand)',
              background: 'var(--ap-brand-tint)',
            }}
          >
            <span className="min-w-0 flex-1">
              <span
                className="block text-lg font-bold"
                style={{ color: 'var(--ap-text)', fontVariantNumeric: 'tabular-nums' }}
              >
                {money(booking.refundable, booking.currency)}
                {/* The figure keeps its place and stops claiming to be a single
                    payment. See `rowSpread`. */}
                {rowSpread(booking) && (
                  <span
                    className="ms-1.5 text-xs font-medium"
                    style={{ color: 'var(--ap-text-muted)' }}
                  >
                    {rowSpread(booking)}
                  </span>
                )}
              </span>
              <span className="block text-sm font-medium" style={{ color: 'var(--ap-text)' }}>
                {booking.title || t('refund.untitled')}
              </span>
              <span className="mt-0.5 block text-xs" style={{ color: 'var(--ap-text-muted)' }}>
                {booking.paidAt
                  ? isAmbiguous(booking)
                    ? exactly(booking.paidAt)
                    : relative(booking.paidAt)
                  : ''}
                {/*
                  Nothing once the payments are listed below: this row is the
                  BOOKING now, and each invoice number sits on the payment that
                  carries it, beside its own amount and date. Kept only for a
                  payload with no rows at all, where it is the one identifier
                  there is (see `paymentRows`).
                */}
                {paymentRows.length === 0 && rowMark(booking)
                  ? ` · ${rowMark(booking)}`
                  : ''}
              </span>
            </span>

            {bookings.length > 1 && (
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="shrink-0 px-2 py-1 text-sm font-bold underline"
                style={{ color: 'var(--ap-brand)', background: 'none', border: 'none' }}
              >
                {t('refund.choose_other')}
              </button>
            )}
          </div>
        ) : (
          <>
            {showFilter && (
              <div className="relative mb-1">
                <Search
                  className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ insetInlineStart: '0.75rem', color: 'var(--ap-text-muted)' }}
                  aria-hidden
                />
                <input
                  type="search"
                  value={filter}
                  onChange={e => setFilter(e.target.value)}
                  placeholder={t('refund.search')}
                  aria-label={t('refund.search')}
                  className="h-10 w-full text-sm"
                  style={{
                    paddingInlineStart: '2.25rem',
                    paddingInlineEnd: '0.75rem',
                    borderRadius: 'var(--ap-radius-md)',
                    border: '1.5px solid var(--ap-border)',
                    background: 'var(--ap-surface)',
                    color: 'var(--ap-text)',
                  }}
                />
              </div>
            )}

            <div
              className="flex flex-col gap-2 overflow-y-auto"
              style={{ maxHeight: bookings.length > FILTER_FROM ? '21rem' : undefined }}
            >
              {shown.length > 0 && shown.every(b => b.requestedAt) && (
                <p className="px-1 pb-1 text-sm" style={{ color: 'var(--ap-text-muted)' }}>
                  {t('refund.all_asked')}
                </p>
              )}

              {shown.length === 0 && (
                <p className="px-1 py-2 text-sm" style={{ color: 'var(--ap-text-muted)' }}>
                  {t('refund.no_match')}
                </p>
              )}

              {groups.map(group => (
                <div key={group.heading} className="flex flex-col gap-2">
                  {showHeadings && (
                    <span
                      className="px-1 pt-1 text-xs font-bold"
                      style={{ color: 'var(--ap-text-muted)' }}
                    >
                      {group.heading}
                    </span>
                  )}

                  {group.rows.map(b => {
                    const chosenRow = b.bookingId === chosen;
                    /* The exact clock ONLY where the row would otherwise be a
                       twin. Everywhere else, how a person would say it. */
                    const stamp = b.paidAt
                      ? isAmbiguous(b)
                        ? exactly(b.paidAt)
                        : relative(b.paidAt)
                      : null;

                    return (
                      <button
                        key={b.bookingId}
                        type="button"
                        disabled={Boolean(b.requestedAt)}
                        onClick={() => {
                          setChosen(b.bookingId);
                          /* The amount belongs to the row, so choosing another
                             clears a figure typed against the previous one. */
                          setAmount('');
                          /* And so does the payment: an id from the previous
                             booking would not be found on this one, so the
                             cap would silently jump back to the booking total
                             while a row still looked selected. */
                          setPayment(null);
                          setPicking(false);
                        }}
                        className="flex w-full items-start gap-3 p-3 text-start transition-colors disabled:cursor-default"
                        style={{
                          borderRadius: 'var(--ap-radius-md)',
                          border: `1.5px solid ${chosenRow ? 'var(--ap-brand)' : 'var(--ap-border)'}`,
                          background: chosenRow ? 'var(--ap-brand-tint)' : 'var(--ap-surface)',
                          /* Dimmed rather than removed: it is still their
                             payment and they are still owed an answer. */
                          opacity: b.requestedAt ? 0.55 : 1,
                        }}
                        aria-pressed={chosenRow}
                      >
                        <span className="min-w-0 flex-1">
                          {/*
                            THE AMOUNT LEADS.

                            Six bookings on this account share the name
                            "בדיקת תוכנית תשלומים", so the name cannot be the
                            thing the eye lands on. People remember what they
                            paid far better than a service name they did not
                            write.
                          */}
                          <span
                            className="block text-lg font-bold"
                            style={{ color: 'var(--ap-text)', fontVariantNumeric: 'tabular-nums' }}
                          >
                            {money(b.refundable, b.currency)}
                            {/* A sum in this slot reads as a payment and is
                                not one. See `rowSpread`. */}
                            {rowSpread(b) && (
                              <span
                                className="ms-1.5 text-xs font-medium"
                                style={{ color: 'var(--ap-text-muted)' }}
                              >
                                {rowSpread(b)}
                              </span>
                            )}
                          </span>
                          <span
                            className="block text-sm font-medium"
                            style={{ color: 'var(--ap-text)' }}
                          >
                            {b.title || t('refund.untitled')}
                          </span>
                          <span
                            className="mt-0.5 block text-xs"
                            style={{ color: 'var(--ap-text-muted)' }}
                          >
                            {stamp}
                            {rowMark(b) ? ` · ${rowMark(b)}` : ''}
                          </span>

                          {b.requestedAt && (
                            <span
                              className="mt-1.5 inline-block px-2 py-0.5 text-xs font-bold"
                              style={{
                                borderRadius: '999px',
                                background: 'var(--ap-surface-2)',
                                color: 'var(--ap-text)',
                              }}
                            >
                              {t('refund.already_asked').replace(
                                '{when}',
                                relative(b.requestedAt)
                              )}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        )}

        {/* ── WHICH PAYMENT, WHEN THERE IS MORE THAN ONE ───────────────────
            Nested inside the booking's own fieldset, indented under the
            chosen row, because it refines that answer rather than asking a
            second question of equal rank.

            Only while the list is closed: open, the client is still choosing
            a booking and payments of the one previously picked are noise.

            "Any of them" is a real option and the default. A client who paid
            two equal installments has no more idea which one than the
            business does, and forcing a choice there would move the shrug
            rather than resolve it. */}
        {/*
            ALWAYS, NOT ONLY WHEN THERE IS A CHOICE.

            This rendered from two payments up, on the reasoning that one
            payment is not a choice. True, and beside the point: the list is
            also where a client SEES what they are asking about. Gated, a
            one-payment booking showed its amount and invoice inline on the row
            while a two-payment booking showed them nested underneath — the
            same fact in two places, and the client had to learn which kind of
            row they were looking at.

            So the row always carries the booking and the payments always sit
            beneath it. With one, it is a statement rather than a question, and
            it comes selected.
        */}
        {booking && !picking && paymentRows.length > 0 && (
          <div
            className="mt-1 flex flex-col gap-1.5"
            style={{
              paddingInlineStart: '0.75rem',
              borderInlineStart: '2px solid var(--ap-border)',
            }}
          >
            <span className="text-xs font-bold" style={{ color: 'var(--ap-text-muted)' }}>
              {/* "You paid this in 2 payments" asks a question; "This is what
                  you paid" states a fact. One payment is the second. */}
              {paymentRows.length > 1
                ? t('refund.paid_in_parts').replace('{count}', String(paymentRows.length))
                : t('refund.paid_this')}
            </span>

            {/* Only where there is something to be any OF. With one payment,
                "any of them" and that payment are the same row twice. */}
            {paymentRows.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setPayment(null);
                  /* The cap rises back to the booking total, so a figure typed
                     against one payment must not survive as an over-ask. */
                  setAmount('');
                }}
                aria-pressed={payment === null}
                className="flex w-full items-center justify-between gap-2 p-2.5 text-start transition-colors"
                style={{
                  borderRadius: 'var(--ap-radius-md)',
                  border: `1.5px solid ${payment === null ? 'var(--ap-brand)' : 'var(--ap-border)'}`,
                  background: payment === null ? 'var(--ap-brand-tint)' : 'var(--ap-surface)',
                  color: 'var(--ap-text)',
                }}
              >
                <span className="text-sm font-bold">{t('refund.any_payment')}</span>
                <span className="text-xs" style={{ color: 'var(--ap-text-muted)' }}>
                  {t('refund.any_payment_hint')}
                </span>
              </button>
            )}

            {paymentRows.map(p => {
              /* `chosenPayment`, not `payment`: a sole payment is selected
                 without having been pressed, and must look it. */
              const pickedRow = p.transactionId === chosenPayment?.transactionId;
              return (
                <button
                  key={p.transactionId}
                  type="button"
                  onClick={() => {
                    setPayment(p.transactionId);
                    setAmount('');
                  }}
                  aria-pressed={pickedRow}
                  className="flex w-full items-start justify-between gap-2 p-2.5 text-start transition-colors"
                  style={{
                    borderRadius: 'var(--ap-radius-md)',
                    border: `1.5px solid ${pickedRow ? 'var(--ap-brand)' : 'var(--ap-border)'}`,
                    background: pickedRow ? 'var(--ap-brand-tint)' : 'var(--ap-surface)',
                    color: 'var(--ap-text)',
                  }}
                >
                  <span className="min-w-0">
                    <span
                      className="block text-sm font-bold"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {money(p.refundable, p.currency)}
                    </span>
                    {p.invoiceNumber && (
                      <span
                        className="mt-0.5 block text-xs"
                        style={{ color: 'var(--ap-text-muted)' }}
                      >
                        {p.invoiceNumber}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-end">
                    <span className="block text-xs" style={{ color: 'var(--ap-text-muted)' }}>
                      {[
                        p.method ? t(`refund.method.${p.method}`) || p.method : null,
                        /* The exact clock where the day cannot separate two
                           payments — the same rule the booking rows above
                           already follow, for the same reason. */
                        p.paidAt ? (ambiguousPayments ? exactly(p.paidAt) : relative(p.paidAt)) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {/* The difference that makes this choice worth offering:
                        one of these comes back in a click and the other has to
                        be handed over. */}
                    {!p.viaProcessor && (
                      <span
                        className="mt-1 inline-block px-1.5 py-0.5 text-xs font-bold"
                        style={{
                          borderRadius: '999px',
                          background: 'var(--ap-surface-2)',
                          color: 'var(--ap-text)',
                        }}
                      >
                        {t('refund.by_hand')}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </fieldset>

      {booking && (
        <>
          {/* HOW MUCH */}
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-bold" style={{ color: 'var(--ap-text)' }}>
              {t('refund.how_much')}
              <Required t={t} />
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={max}
              /*
               * `any`, not `0.01`.
               *
               * The step is what the browser's up/down arrows move by, and at
               * `0.01` a client nudging the figure changed it by a CENT at a
               * time. Nobody asks for a refund in cents; they move whole
               * units, and thirty presses to go from 50 to 20 is not a
               * control.
               *
               * `any` leaves the arrows on their default step of one AND lifts
               * the step constraint, so a figure like 49.50 can still be
               * typed. Setting `1` instead would move the arrows correctly and
               * then call a half-unit amount invalid, which is a real amount
               * for a real refund.
               */
              step="any"
              value={amount}
              required
              aria-required="true"
              /*
               * NO PLACEHOLDER OF THE MAXIMUM.
               *
               * A greyed `400` in an empty box reads as a value already there,
               * which is the whole reason the old silent fallback to the full
               * amount went unnoticed. The cap is stated underneath in words
               * instead, where it cannot be mistaken for an answer.
               */
              onChange={e => setAmount(e.target.value)}
              className="h-11 px-3 text-base"
              style={{
                borderRadius: 'var(--ap-radius-md)',
                border: `1.5px solid ${overMax ? 'var(--ap-danger)' : 'var(--ap-border)'}`,
                background: 'var(--ap-surface)',
                color: 'var(--ap-text)',
              }}
            />
            <span className="text-xs" style={{ color: overMax ? 'var(--ap-danger)' : 'var(--ap-text-muted)' }}>
              {t('refund.up_to').replace('{amount}', money(max, booking.currency))}
            </span>
          </label>

          {/* WHY */}
          {/* `aria-required` on the group: a row of buttons has no required
              state of its own, so without it only sighted readers are told. */}
          <fieldset className="flex flex-col gap-1.5" aria-required="true">
            <legend className="mb-1.5 text-sm font-bold" style={{ color: 'var(--ap-text)' }}>
              {t('refund.why')}
              <Required t={t} />
            </legend>
            <div className="flex flex-wrap gap-2">
              {REASONS.map(key => {
                const picked = reason === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReason(key)}
                    className="px-3 py-1.5 text-sm font-medium transition-colors"
                    style={{
                      borderRadius: 'var(--ap-radius-md)',
                      border: `1.5px solid ${picked ? 'var(--ap-brand)' : 'var(--ap-border)'}`,
                      background: picked ? 'var(--ap-brand-tint)' : 'var(--ap-surface)',
                      color: picked ? 'var(--ap-brand)' : 'var(--ap-text)',
                    }}
                    aria-pressed={picked}
                  >
                    {t(`refund.reason.${key}`)}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* ANYTHING ELSE */}
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-bold" style={{ color: 'var(--ap-text)' }}>
              {t('refund.note')}
              <Required t={t} />
            </span>
            <textarea
              rows={3}
              value={note}
              maxLength={2000}
              required
              aria-required="true"
              onChange={e => setNote(e.target.value)}
              className="p-3 text-base"
              style={{
                borderRadius: 'var(--ap-radius-md)',
                border: '1.5px solid var(--ap-border)',
                background: 'var(--ap-surface)',
                color: 'var(--ap-text)',
                resize: 'vertical',
              }}
            />
          </label>

          {error && (
            <p className="text-sm font-medium" style={{ color: 'var(--ap-danger)' }} role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={submit}
            disabled={busy || incomplete}
            className="flex h-11 items-center justify-center gap-2 px-5 font-bold transition-opacity disabled:opacity-50"
            style={{
              borderRadius: 'var(--ap-radius-md)',
              background: 'var(--ap-brand)',
              color: 'var(--ap-on-brand)',
            }}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {t('refund.submit')}
          </button>

          {/* No money moves here, and the client is told so before they press. */}
          <p className="text-xs" style={{ color: 'var(--ap-text-muted)' }}>
            {t('refund.disclaimer')}
          </p>
        </>
      )}
    </div>
  );
}

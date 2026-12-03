/**
 * The facts a Needs-you card states beyond what decides whether a row exists.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A SEPARATE STEP FROM `find()`
 *
 * A gap's `find()` answers one question: which rows are stuck. Everything here
 * answers a different one: what does the owner need to know about a row that
 * IS stuck, so they can decide without opening it. Kept apart so that no read
 * in this file can ever add, remove or reorder a row. Each helper MUTATES the
 * items it is given, adding optional fields only.
 *
 * ── THE RULES EVERY HELPER FOLLOWS ──────────────────────────────────────────
 *
 *  · Scoped by `user_id` on every query, like `definitions.ts`, because these
 *    run as the service role and `.in('id', …)` alone is a cross-tenant read.
 *  · Batched: one query per table per gap, chunked, never one per item.
 *  · A failed read is logged and leaves its fields ABSENT. The card omits a
 *    fact it cannot fill; it never shows a guess. `quietly` is the wrapper.
 *  · Money is never summed across currencies. Where one booking or one client
 *    holds money in more than one, the figure is left absent rather than
 *    picked: a total in the wrong currency is worse than no total.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/itemEnrichment
 */

import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import type { GapItem } from './types';

const logger = createLogger({ service: 'BusinessGapsEnrichment' });

type Row = Record<string, unknown>;

/** Never let a missing fact take a row, or a gap, down with it. */
export async function quietly(gap: string, what: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    logger.warn({ err, gap, what }, 'Gap detail could not be read; the card omits it');
  }
}

/*
 * `readonly`, because the callers hand it tuples frozen by `as const`.
 *
 * The column/ids pairs below are declared `as const` so the column name keeps
 * its literal type for `.in()`, which also makes the id arrays `readonly
 * string[]` — not assignable to `string[]`. Widening here is the honest fix:
 * this function only reads (`length`, `slice`), and `slice` hands back a
 * mutable copy either way, so the return type is unchanged. Spreading at each
 * call site would have copied every id array once more for nothing.
 */
function chunked(ids: readonly string[], size = 50): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((v): v is string => typeof v === 'string' && v.length > 0))];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Currencies compared case-blind: `usd` and `USD` are one currency. */
function sameCurrency(a?: string | null, b?: string | null): boolean {
  return (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
}

function newer(a?: string, b?: string): boolean {
  if (!a) return false;
  if (!b) return true;
  return Date.parse(a) > Date.parse(b);
}

/* ------------------------------------------------------------- one booking */

export interface BookingMoney {
  /** Settled, net of refunds. */
  net: number;
  /** Settled, before refunds. */
  gross: number;
  refunded: number;
  currency?: string;
  paidAt?: string;
  method?: string;
  refundedAt?: string;
  refundReason?: string;
  payments: number;
  /** More than one currency on this booking: no single figure is true. */
  mixed?: boolean;
}

/**
 * The money on each booking, read off its settled PAYMENTS.
 *
 * The same two-way reach `booking_cancelled` uses: a payment carries
 * `booking_id`, or carries an `invoice_id` whose invoice carries it. Merged by
 * payment id so one that carries both is counted once. A booking whose money
 * is in more than one currency is left out of the map entirely.
 *
 * Returns `null` when the read failed, so a caller can tell "nothing paid"
 * (an empty entry) from "could not tell" (no answer at all).
 */
export async function bookingMoney(
  userId: string,
  bookingIds: string[]
): Promise<Map<string, BookingMoney> | null> {
  const ids = unique(bookingIds);
  const out = new Map<string, BookingMoney>();
  if (ids.length === 0) return out;

  try {
    const bookingByInvoice = new Map<string, string>();
    for (const part of chunked(ids)) {
      const { data, error } = await supabaseServer
        .from('payment_invoices')
        .select('id, booking_id')
        .eq('user_id', userId)
        .in('booking_id', part);
      if (error) throw error;
      for (const row of (data || []) as Row[]) {
        if (row.id && row.booking_id) bookingByInvoice.set(row.id as string, row.booking_id as string);
      }
    }

    const payments = new Map<string, Row>();
    const select =
      'id, booking_id, invoice_id, amount, refunded_amount, currency, paid_at, created_at, payment_method, refunded_at, refund_reason';
    for (const [column, list] of [
      ['booking_id', ids],
      ['invoice_id', [...bookingByInvoice.keys()]],
    ] as const) {
      for (const part of chunked(list)) {
        const { data, error } = await supabaseServer
          .from('payment_transactions')
          .select(select)
          .eq('user_id', userId)
          .eq('status', 'succeeded')
          .in(column, part);
        if (error) throw error;
        for (const row of (data || []) as Row[]) payments.set(row.id as string, row);
      }
    }

    const mixed = new Set<string>();
    for (const p of payments.values()) {
      const bookingId =
        (p.booking_id as string | null) || bookingByInvoice.get(p.invoice_id as string) || '';
      if (!bookingId || mixed.has(bookingId)) continue;
      const amount = num(p.amount);
      const refunded = num(p.refunded_amount);
      const currency = text(p.currency);
      const paidAt = text(p.paid_at) ?? text(p.created_at);
      const current = out.get(bookingId);
      if (current && !sameCurrency(current.currency, currency)) {
        /* Two currencies on one booking: no single figure is true. Kept as
           a marker so a caller does not read it as "nothing paid". */
        out.set(bookingId, { net: 0, gross: 0, refunded: 0, payments: current.payments + 1, mixed: true });
        mixed.add(bookingId);
        continue;
      }
      const next: BookingMoney = current ?? { net: 0, gross: 0, refunded: 0, currency, payments: 0 };
      next.gross += amount;
      next.refunded += refunded;
      next.net += Math.max(0, amount - refunded);
      next.payments += 1;
      if (newer(paidAt, next.paidAt)) {
        next.paidAt = paidAt;
        next.method = text(p.payment_method);
      }
      const refundedAt = text(p.refunded_at);
      if (refunded > 0 && newer(refundedAt, next.refundedAt)) {
        next.refundedAt = refundedAt;
        next.refundReason = text(p.refund_reason);
      } else if (refunded > 0 && !next.refundReason) {
        next.refundReason = text(p.refund_reason);
      }
      out.set(bookingId, next);
    }
    return out;
  } catch (err) {
    logger.warn({ err }, 'Booking money could not be read; the card omits it');
    return null;
  }
}

/**
 * What was paid on each item's booking, as `paidAmount`/`paidAt`/`paidMethod`.
 *
 * `withZero` writes `paidAmount: 0` for a booking the read reached and found
 * nothing on, for the cards whose fact is "money held: nothing yet". Without
 * it a booking with nothing paid simply carries no paid fields.
 */
export async function addBookingPaid(
  userId: string,
  items: GapItem[],
  bookingOf: (item: GapItem) => string | undefined,
  options: { withZero?: boolean; amount?: boolean } = {}
): Promise<Map<string, BookingMoney> | null> {
  const money = await bookingMoney(userId, items.map(bookingOf).filter(Boolean) as string[]);
  if (!money) return null;
  const withAmount = options.amount !== false;
  for (const item of items) {
    const id = bookingOf(item);
    if (!id) continue;
    const m = money.get(id);
    if (m?.mixed) continue;
    if (m && m.net > 0) {
      if (withAmount) {
        item.paidAmount = m.net;
        if (m.currency && !item.currency) item.paidCurrency = m.currency;
        if (m.currency && item.currency && !sameCurrency(m.currency, item.currency)) {
          /* The item already speaks one currency and this is another. */
          delete item.paidAmount;
          continue;
        }
      }
      item.paidAt = m.paidAt;
      item.paidMethod = m.method;
    } else if (options.withZero && withAmount && (!m || m.net <= 0)) {
      item.paidAmount = 0;
    }
  }
  return money;
}

/* ------------------------------------------------------------- one client */

/**
 * What each item's client has paid the business, and their latest payment.
 *
 * `total` sets `clientPaidTotal` in the item's own currency where it has one,
 * otherwise in the client's only currency. A client paying in two currencies
 * with no item currency to choose between them gets no total at all.
 */
export async function addClientMoney(
  userId: string,
  items: GapItem[],
  options: { total?: boolean; last?: boolean }
): Promise<void> {
  const contactIds = unique(items.map(i => i.contactId));
  if (contactIds.length === 0) return;

  const byContact = new Map<string, Row[]>();
  for (const part of chunked(contactIds)) {
    const { data, error } = await supabaseServer
      .from('payment_transactions')
      .select('id, contact_id, booking_id, invoice_id, amount, refunded_amount, currency, paid_at, created_at')
      .eq('user_id', userId)
      .eq('status', 'succeeded')
      .in('contact_id', part)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (error) throw error;
    for (const row of (data || []) as Row[]) {
      const id = row.contact_id as string | null;
      if (!id) continue;
      const list = byContact.get(id) ?? [];
      list.push(row);
      byContact.set(id, list);
    }
  }

  for (const item of items) {
    const rows = byContact.get(item.contactId) ?? [];
    if (rows.length === 0) continue;

    if (options.last) {
      let latest: Row | undefined;
      let latestAt: string | undefined;
      for (const row of rows) {
        const at = text(row.paid_at) ?? text(row.created_at);
        if (newer(at, latestAt)) {
          latest = row;
          latestAt = at;
        }
      }
      if (latest && latestAt) {
        item.lastPaymentAmount = num(latest.amount);
        item.lastPaymentAt = latestAt;
        item.lastPaymentCurrency = text(latest.currency);
      }
    }

    if (options.total) {
      const currencies = unique(rows.map(r => text(r.currency)?.toLowerCase()));
      const currency =
        item.currency ?? (currencies.length === 1 ? text(rows[0]?.currency) : undefined);
      if (!currency) continue;
      let total = 0;
      const jobs = new Set<string>();
      for (const row of rows) {
        if (!sameCurrency(text(row.currency), currency)) continue;
        const net = num(row.amount) - num(row.refunded_amount);
        if (net <= 0) continue;
        total += net;
        jobs.add((row.booking_id as string) || (row.invoice_id as string) || (row.id as string));
      }
      if (total > 0) {
        item.clientPaidTotal = Math.round(total * 100) / 100;
        item.clientPaidCurrency = currency;
        item.clientPaidJobs = jobs.size;
      }
    }
  }
}

/**
 * What each item's client still owes on issued invoices, in one currency.
 *
 * The currency of their OLDEST unpaid invoice, which is also the one named:
 * that is the debt an owner would raise first. Invoices in other currencies
 * are left out of the figure rather than added to it.
 */
export async function addOpenMoney(userId: string, items: GapItem[]): Promise<void> {
  const contactIds = unique(items.map(i => i.contactId));
  if (contactIds.length === 0) return;

  const byContact = new Map<string, Row[]>();
  for (const part of chunked(contactIds)) {
    const { data, error } = await supabaseServer
      .from('payment_invoices')
      .select('contact_id, amount, currency, invoice_number, due_date, created_at')
      .eq('user_id', userId)
      .in('status', ['sent', 'pending', 'overdue'])
      .in('contact_id', part)
      .order('due_date', { ascending: true })
      .limit(1000);
    if (error) throw error;
    for (const row of (data || []) as Row[]) {
      const id = row.contact_id as string | null;
      if (!id) continue;
      const list = byContact.get(id) ?? [];
      list.push(row);
      byContact.set(id, list);
    }
  }

  for (const item of items) {
    const rows = byContact.get(item.contactId) ?? [];
    const oldest = rows[0];
    if (!oldest) continue;
    const currency = text(oldest.currency);
    const total = rows
      .filter(r => sameCurrency(text(r.currency), currency))
      .reduce((sum, r) => sum + num(r.amount), 0);
    if (total <= 0) continue;
    item.openMoney = Math.round(total * 100) / 100;
    item.openMoneyCurrency = currency;
    item.openInvoiceNumber = text(oldest.invoice_number);
    item.openInvoiceDueDate = text(oldest.due_date);
  }
}

/* ------------------------------------------------------------------ quotes */

/**
 * The trail on each quote: opened, its date, its extension, the chases sent,
 * and the client's last OTHER quote. `entityId` is the proposal on every quote
 * gap, which is what this keys on.
 */
export async function addQuoteTrail(
  userId: string,
  items: GapItem[],
  options: { lastQuote?: boolean } = {}
): Promise<void> {
  const proposalIds = unique(items.map(i => i.entityId));
  if (proposalIds.length === 0) return;

  await quietly('quotes', 'proposal dates', async () => {
    const byId = new Map<string, Row>();
    for (const part of chunked(proposalIds)) {
      const { data, error } = await supabaseServer
        .from('proposals')
        .select('id, sent_at, viewed_at, valid_until, extended_from')
        .eq('user_id', userId)
        .in('id', part);
      if (error) throw error;
      for (const row of (data || []) as Row[]) byId.set(row.id as string, row);
    }
    for (const item of items) {
      const row = item.entityId ? byId.get(item.entityId) : undefined;
      if (!row) continue;
      item.viewedAt = text(row.viewed_at);
      item.validUntil = text(row.valid_until);
      item.extendedFrom = text(row.extended_from);
      item.sentAt = text(row.sent_at);
    }
  });

  await quietly('quotes', 'chases sent', async () => {
    const chases = new Map<string, string[]>();
    for (const part of chunked(proposalIds)) {
      const { data, error } = await supabaseServer
        .from('crm_activities')
        .select('source_entity_id, created_at')
        .eq('user_id', userId)
        .eq('activity_type', 'proposal_reminder')
        .in('source_entity_id', part)
        .order('created_at', { ascending: true });
      if (error) throw error;
      for (const row of (data || []) as Row[]) {
        const id = row.source_entity_id as string | null;
        const at = text(row.created_at);
        if (!id || !at) continue;
        const list = chases.get(id) ?? [];
        list.push(at);
        chases.set(id, list);
      }
    }
    /* Read, so an empty list is a true "not chased". */
    for (const item of items) {
      if (item.entityId) item.chaseDates = chases.get(item.entityId) ?? [];
    }
  });

  if (!options.lastQuote) return;

  await quietly('quotes', 'last quote', async () => {
    const contactIds = unique(items.map(i => i.contactId));
    const latest = new Map<string, Row[]>();
    for (const part of chunked(contactIds)) {
      const { data, error } = await supabaseServer
        .from('proposals')
        .select('id, contact_id, status, total, currency, sent_at, decided_at, created_at')
        .eq('user_id', userId)
        .in('contact_id', part)
        .neq('status', 'draft')
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      for (const row of (data || []) as Row[]) {
        const id = row.contact_id as string | null;
        if (!id) continue;
        const list = latest.get(id) ?? [];
        list.push(row);
        latest.set(id, list);
      }
    }
    for (const item of items) {
      const other = (latest.get(item.contactId) ?? []).find(row => row.id !== item.entityId);
      if (!other) continue;
      item.lastQuoteStatus = text(other.status);
      item.lastQuoteTotal = Number(other.total) || undefined;
      item.lastQuoteCurrency = text(other.currency);
      item.lastQuoteAt =
        text(other.decided_at) ?? text(other.sent_at) ?? text(other.created_at);
    }
  });
}

/* ---------------------------------------------------------------- bookings */

/** Reads the named columns of each item's booking, scoped and batched. */
export async function bookingRows(
  userId: string,
  bookingIds: string[],
  select: string
): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (const part of chunked(unique(bookingIds))) {
    const { data, error } = await supabaseServer
      .from('scheduling_bookings')
      .select(select)
      .eq('user_id', userId)
      .in('id', part);
    if (error) throw error;
    for (const row of (data || []) as unknown as Row[]) out.set(row.id as string, row);
  }
  return out;
}

/** Invoices raised against each booking: whether one exists, its number and state. */
export async function addBookingInvoice(
  userId: string,
  items: GapItem[],
  bookingOf: (item: GapItem) => string | undefined
): Promise<void> {
  const ids = unique(items.map(bookingOf));
  if (ids.length === 0) return;
  const byBooking = new Map<string, Row>();
  for (const part of chunked(ids)) {
    const { data, error } = await supabaseServer
      .from('payment_invoices')
      .select('booking_id, invoice_number, status, created_at')
      .eq('user_id', userId)
      .in('booking_id', part)
      .order('created_at', { ascending: false });
    if (error) throw error;
    for (const row of (data || []) as Row[]) {
      const id = row.booking_id as string | null;
      /* Newest first, so the first seen is the one that counts. */
      if (id && !byBooking.has(id)) byBooking.set(id, row);
    }
  }
  for (const item of items) {
    const id = bookingOf(item);
    if (!id) continue;
    const row = byBooking.get(id);
    item.invoiceRaised = Boolean(row);
    if (row) {
      item.invoiceNumber = item.invoiceNumber ?? text(row.invoice_number);
      item.invoiceStatus = text(row.status);
    }
  }
}

/* ------------------------------------------------------------------ plans */

/**
 * The plan a stage belongs to: its total, how many stages, the earlier ones,
 * and whether a card is saved on it.
 *
 * Stages are grouped by the quote they were agreed in, or the booking where
 * there is no quote. The total is left absent if the stages are in more than
 * one currency.
 */
export async function addPlanShape(
  userId: string,
  items: GapItem[],
  stageOf: Map<string, { proposalId?: string; bookingId?: string }>
): Promise<void> {
  const proposalIds = unique([...stageOf.values()].map(s => s.proposalId));
  const bookingIds = unique([...stageOf.values()].filter(s => !s.proposalId).map(s => s.bookingId));

  const stages: Row[] = [];
  for (const [column, list] of [
    ['proposal_id', proposalIds],
    ['booking_id', bookingIds],
  ] as const) {
    for (const part of chunked(list)) {
      const { data, error } = await supabaseServer
        .from('payment_plan_installments')
        .select('id, proposal_id, booking_id, installment_number, amount, currency, status, paid_at, completed_at')
        .eq('user_id', userId)
        .in(column, part);
      if (error) throw error;
      stages.push(...((data || []) as Row[]));
    }
  }

  const groupOf = (row: { proposal_id?: unknown; booking_id?: unknown }) =>
    (row.proposal_id as string) ? `p:${row.proposal_id}` : `b:${row.booking_id}`;
  const groups = new Map<string, Row[]>();
  const seen = new Set<string>();
  for (const row of stages) {
    if (seen.has(row.id as string)) continue;
    seen.add(row.id as string);
    const key = groupOf(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  for (const item of items) {
    const shape = item.entityId ? stageOf.get(item.entityId) : undefined;
    if (!shape) continue;
    const key = shape.proposalId ? `p:${shape.proposalId}` : `b:${shape.bookingId}`;
    const list = (groups.get(key) ?? []).filter(r => r.status !== 'cancelled');
    const mine = list.find(r => r.id === item.entityId);
    if (!mine) continue;
    const currencies = unique(list.map(r => text(r.currency)?.toLowerCase()));
    if (currencies.length <= 1) {
      item.planTotal = Math.round(list.reduce((s, r) => s + num(r.amount), 0) * 100) / 100;
    }
    item.planStages = list.length;
    const myNumber = Number(mine.installment_number);
    if (Number.isFinite(myNumber) && myNumber > 0) {
      item.stageNumber = myNumber;
      item.priorStages = list
        .filter(r => Number(r.installment_number) < myNumber)
        .sort((a, b) => Number(a.installment_number) - Number(b.installment_number))
        .map(r => ({
          number: Number(r.installment_number),
          status: String(r.status ?? ''),
          amount: num(r.amount),
          at: text(r.paid_at) ?? text(r.completed_at),
        }));
    }
  }

  /* A card on file: a plan subscription on the same booking with a card saved. */
  const subBookings = unique([...stageOf.values()].map(s => s.bookingId));
  if (subBookings.length === 0) return;
  const withCard = new Set<string>();
  for (const part of chunked(subBookings)) {
    const { data, error } = await supabaseServer
      .from('payment_plan_subscriptions')
      .select('booking_id, card_last4, status')
      .eq('user_id', userId)
      .in('booking_id', part);
    if (error) throw error;
    for (const row of (data || []) as Row[]) {
      if (row.booking_id && text(row.card_last4)) withCard.add(row.booking_id as string);
    }
  }
  for (const item of items) {
    const shape = item.entityId ? stageOf.get(item.entityId) : undefined;
    if (shape?.bookingId) item.cardOnFile = withCard.has(shape.bookingId);
  }
}

/* ---------------------------------------------------------- client record */

/**
 * The run of trouble on `client_needs_a_word`: refunds, client cancellations,
 * what is still booked, and what they have spent.
 *
 * Counts only, never a sum of refunds: those can be in several currencies.
 * Complaints are not recorded anywhere and so are not stated.
 */
export async function addClientRecord(
  userId: string,
  items: GapItem[],
  now: Date,
  clientCancelled: (row: { cancelled_by?: string | null; cancellation_reason?: string | null }) => boolean
): Promise<void> {
  const contactIds = unique(items.map(i => i.contactId));
  if (contactIds.length === 0) return;

  await quietly('client_needs_a_word', 'refunds', async () => {
    const refunds = new Map<string, number>();
    for (const part of chunked(contactIds)) {
      const { data, error } = await supabaseServer
        .from('payment_transactions')
        .select('contact_id, refunded_amount')
        .eq('user_id', userId)
        .in('contact_id', part)
        .gt('refunded_amount', 0)
        .limit(1000);
      if (error) throw error;
      for (const row of (data || []) as Row[]) {
        const id = row.contact_id as string | null;
        if (id) refunds.set(id, (refunds.get(id) ?? 0) + 1);
      }
    }
    for (const item of items) item.clientRefunds = refunds.get(item.contactId) ?? 0;
  });

  await quietly('client_needs_a_word', 'bookings', async () => {
    const cancels = new Map<string, { count: number; last?: string }>();
    const upcoming = new Map<string, string[]>();
    const nowMs = now.getTime();
    for (const part of chunked(contactIds)) {
      const { data, error } = await supabaseServer
        .from('scheduling_bookings')
        .select('contact_id, status, start_time, updated_at, meeting_status, cancelled_by, cancellation_reason')
        .eq('user_id', userId)
        .in('contact_id', part)
        .limit(1000);
      if (error) throw error;
      for (const row of (data || []) as Row[]) {
        const id = row.contact_id as string | null;
        if (!id) continue;
        if (row.status === 'cancelled') {
          if (!clientCancelled(row as { cancelled_by?: string | null; cancellation_reason?: string | null })) continue;
          const c = cancels.get(id) ?? { count: 0 };
          c.count += 1;
          const at = text(row.updated_at);
          if (newer(at, c.last)) c.last = at;
          cancels.set(id, c);
          continue;
        }
        const start = text(row.start_time);
        if (
          row.status === 'confirmed' &&
          row.meeting_status == null &&
          start &&
          Date.parse(start) > nowMs
        ) {
          const list = upcoming.get(id) ?? [];
          list.push(start);
          upcoming.set(id, list);
        }
      }
    }
    for (const item of items) {
      const c = cancels.get(item.contactId);
      item.clientCancellations = c?.count ?? 0;
      item.lastCancellationAt = c?.last;
      const dates = (upcoming.get(item.contactId) ?? []).sort();
      item.clientUpcoming = dates.length;
      item.upcomingDates = dates.slice(0, 3);
    }
  });

  await quietly('client_needs_a_word', 'spend', () => addClientMoney(userId, items, { total: true }));
}

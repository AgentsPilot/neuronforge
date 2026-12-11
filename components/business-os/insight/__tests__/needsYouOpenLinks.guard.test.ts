/**
 * "Open the booking" opens the booking; "Open the client" opens the client.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Reported by the owner on 2026-12-09: on the "marked held" card
 * (`meeting_auto_completed`), "פתח את ההזמנה" opened the client, not the
 * booking. That card carries its booking only in `entityId`, and the card's own
 * list of gaps whose `entityId` is a booking had drifted from the definitions:
 * `meeting_auto_completed`, `quote_unwritten` and `intake_outstanding` were
 * missing, so the link fell back to the bare client drawer. And where the id
 * DID arrive, the drawer expanded the booking but never scrolled to it, so the
 * owner still saw the client's header first.
 *
 * Checked three ways, because the invariant spans three places:
 *   · the presenter offers "Open the booking" only when a booking id resolves;
 *   · the card sends that id to the drawer's bookings section, and the client
 *     link to the client;
 *   · the drawer expands the named booking AND scrolls it into view.
 * No network: the presenter is pure, everything else is read as source.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  presentGap,
  bookingIdToOpen,
  ENTITY_IS_A_BOOKING,
  type PresentableItem,
  type PresentDeps,
} from '@/lib/business-os/gaps/needsYouPresenter';
import type { GapId } from '@/lib/business-os/gaps/types';

const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const presenterSrc = read('lib', 'business-os', 'gaps', 'needsYouPresenter.ts');
const definitionsSrc = read('lib', 'business-os', 'gaps', 'definitions.ts');
const card = stripComments(read('components', 'business-os', 'insight', 'NeedsYouCard.tsx'));
const bookingsTab = stripComments(read('components', 'crm', 'contact-drawer', 'BookingsTab.tsx'));
const crmPage = stripComments(read('app', 'business-os', 'crm', 'page.tsx'));

const deps: PresentDeps = {
  t: (key: string) => key,
  money: (amount: number) => String(amount),
  day: iso => iso ?? '',
  ago: () => '2 days',
};

function row(extra: Partial<PresentableItem> = {}): PresentableItem {
  return { name: 'Dana Levi', since: '2026-12-01T10:00:00Z', ...extra };
}

/** Every card kind whose presenter branch writes a `target: 'booking'` link. */
const BOOKING_LINK_GAPS: GapId[] = [
  'refund_requested',
  'invoice_unsent',
  'booking_unbilled',
  'quote_unwritten',
  'meeting_upcoming',
  'meeting_unmarked',
  'meeting_auto_completed',
  'booking_cancelled',
  'delivery_unconfirmed',
  'intake_outstanding',
] as GapId[];

describe('the presenter offers "Open the booking" only with a booking to open', () => {
  it('lists every kind that writes a booking link (so a new one is checked too)', () => {
    const written = presenterSrc.split("target: 'booking'").length - 1;
    expect(written).toBe(BOOKING_LINK_GAPS.length);
  });

  it('labels every booking link "open the booking", and nothing else with it', () => {
    const lines = presenterSrc.split('\n').filter(l => l.includes('secondLink:'));
    for (const line of lines) {
      expect(line.includes("target: 'booking'")).toBe(line.includes("'gaps.open_booking'"));
    }
  });

  it.each(BOOKING_LINK_GAPS)('%s: a booking id gives a booking link', gapId => {
    const card = presentGap(gapId, row({ bookingId: 'booking-1', entityId: 'booking-1' }), deps);
    expect(card.secondLink?.target).toBe('booking');
  });

  it.each(BOOKING_LINK_GAPS)('%s: no booking id, no booking link', gapId => {
    const card = presentGap(gapId, row(), deps);
    expect(card.secondLink?.target).not.toBe('booking');
  });

  it.each([...ENTITY_IS_A_BOOKING])('%s: its entityId alone is the booking', gapId => {
    expect(bookingIdToOpen(gapId, { entityId: 'b-9' })).toBe('b-9');
  });

  it('never treats an invoice id as a booking (invoice_unsent with no booking)', () => {
    expect(bookingIdToOpen('invoice_unsent', { entityId: 'invoice-1' })).toBeNull();
    const c = presentGap('invoice_unsent' as GapId, row({ entityId: 'invoice-1' }), deps);
    expect(c.secondLink?.target).not.toBe('booking');
  });

  it('covers the owner\'s card and the two others that drifted', () => {
    for (const id of ['meeting_auto_completed', 'quote_unwritten', 'intake_outstanding']) {
      expect(ENTITY_IS_A_BOOKING.has(id)).toBe(true);
    }
  });

  /* The list is a claim about definitions.ts: each of these reads its rows from
     scheduling_bookings and writes that row's id as entityId. */
  it.each([...ENTITY_IS_A_BOOKING])('%s really takes entityId from a booking row', gapId => {
    const start = definitionsSrc.indexOf(`id: '${gapId}',`);
    expect(start).toBeGreaterThan(-1);
    const next = definitionsSrc.indexOf("\n  id: '", start + 10);
    const block = definitionsSrc.slice(start, next === -1 ? undefined : next);
    expect(block).toContain(".from('scheduling_bookings')");
    expect(block).toMatch(/entityId:/);
  });
});

describe('the card sends each link where its label says', () => {
  it('has one booking list, the presenter\'s, not a copy of its own', () => {
    expect(card).not.toMatch(/const ENTITY_IS_A_BOOKING\s*=/);
    expect(card).toMatch(/const bookingFor = [\s\S]{0,160}=>\s*bookingIdToOpen\(gapId, item\)/);
    expect(card).toMatch(/leadBooking\s*=\s*bookingIdToOpen\(/);
  });

  it('opens the client on "Open the client"', () => {
    expect(card).toMatch(/const openContact = \(contactId: string\) =>\s*router\.push\(`\/business-os\/crm\?contact=\$\{contactId\}`\)/);
    expect(card).toMatch(/label: t\('gaps\.lead\.open_contact'\)[^\n]*\n\s*onOpen: \(\) => openContact\(item\.contactId\)/);
  });

  it('opens the bookings section ON the booking for "Open the booking"', () => {
    const body = card.slice(card.indexOf('const openRecord = ('), card.indexOf('const openBooking = ('));
    expect(body).toMatch(/const booking = bookingFor\(gapId, item\)/);
    // With a booking: the bookings section and the booking itself, together.
    expect(body).toMatch(/booking\s*\?\s*`\/business-os\/crm\?contact=\$\{item\.contactId\}&section=bookings`\s*\+\s*`&booking=\$\{encodeURIComponent\(booking\)\}`/);
  });

  it('labels a row icon "open the booking" only when it has a booking to send', () => {
    expect(card).toMatch(/t\(leadBooking \? 'gaps\.open_booking' : 'gaps\.open_contact'\)/);
    expect(card).toMatch(/t\(bookingToOpen \? 'gaps\.open_booking' : 'gaps\.open_contact'\)/);
    expect(card).toMatch(/const bookingToOpen = bookingFor\(gap\.id, item\)/);
  });
});

describe('the drawer shows the booking it was sent to', () => {
  it('reads section and booking off the link and hands both to the drawer', () => {
    expect(crmPage).toMatch(/searchParams\.get\('section'\)/);
    expect(crmPage).toMatch(/searchParams\.get\('booking'\)/);
    expect(crmPage).toMatch(/initialSection=\{drawerDefaultTab \|\| 'details'\}/);
    expect(crmPage).toMatch(/focusBookingId=\{drawerFocusBookingId\}/);
  });

  it('expands that booking and scrolls it into view', () => {
    expect(bookingsTab).toMatch(/setExpandedBookings\(new Set\(\[host\.booking\.id\]\)\);\s*setScrollToBooking\(host\.booking\.id\)/);
    expect(bookingsTab).toMatch(/data-booking-card=\{booking\.id\}/);
    expect(bookingsTab).toMatch(/data-booking-card=[\s\S]{0,200}scrollIntoView/);
  });
});

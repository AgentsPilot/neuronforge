/**
 * The expanded order card is a story, and the story never becomes a second
 * drawer.
 *
 * Source-level, like the other guards in this folder: what has to hold is the
 * wiring (fallback kept, no money action on the card, the wording fixes, the
 * data the route reads), not one rendering of it. The behaviour itself is
 * covered by `lib/payments/__tests__/moneyStory.test.ts`.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const PAGE = read('components/business-os/money/MoneyFlowPage.tsx');
const STORY = read('components/business-os/money/MoneyOrderStory.tsx');
const DRAWER = read('components/business-os/money/MoneyOrderDrawer.tsx');
const ROUTE = read('app/api/payments/money/route.ts');

describe('the order card tells the story', () => {
  it('builds the story from the pure builder and keeps the old body as the fallback', () => {
    expect(PAGE).toContain("from '@/lib/payments/moneyStory'");
    expect(PAGE).toMatch(/try \{\s*return buildMoneyStory\(item, \{/);
    expect(PAGE).toMatch(/invoiceWord: t\('payments\.invoice'\)/);
    expect(PAGE).toContain('timeZone,');
    expect(PAGE).toContain('{open && story && (');
    expect(PAGE).toContain('{open && !story && (');
  });

  it('carries no money action: those stay in the drawer', () => {
    for (const action of ['buildEntryActions', 'MoneyEntryActions', 'RefundModal', 'CancelPlanModal', 'onMarkPaid', 'onVoid', 'onRefund']) {
      expect(STORY).not.toContain(action);
    }
  });

  it('band 4 is real buttons: "See the whole story" opens the drawer, "Open the order" the CRM booking', () => {
    const buttons = STORY.slice(STORY.indexOf('4. BUTTONS'));
    expect(buttons).toMatch(/onClick=\{onOpenDetail\}[\s\S]{0,600}money\.open_detail/);
    expect(buttons).toMatch(/onClick=\{onOpenBooking\}[\s\S]{0,600}money\.open_order/);
    expect(buttons).toMatch(/onClick=\{onOpenBooking\}[\s\S]{0,600}money\.story\.open_booking/);
    expect(STORY).toContain('const canOpenBooking = Boolean(item.bookingId && item.contactId)');
    /* The client's card is a link styled as a button (new tab, announced as a link). */
    expect(buttons).toMatch(/<a\s+href=\{`\/business-os\/crm\?contact=\$\{item\.contactId\}`\}\s+target="_blank"/);
    expect(buttons).toContain('style={neutralButton}');
    /* The old footer line and next-step box are gone. */
    expect(STORY).not.toContain('money-story-payments');
    expect(STORY).not.toContain('money-story-next');
  });

  it('the closed row draws the drawer\'s bar and words, with the old line as the fallback', () => {
    expect(PAGE).toContain('rowSummary(item, { date: formatDate, money: formatCurrency })');
    /* The right side is always the order value; "you kept" ends the words line. */
    expect(PAGE).not.toContain('money.story.r_kept_of');
    expect(PAGE).not.toContain('money.story.r_final_was');
    expect(PAGE).toContain('data-testid="money-row-kept"');
    expect(PAGE).toContain('background: PART_COLOURS[part.kind]');
    expect(PAGE).toContain('data-testid="money-row-words"');
    /* Fallback: the old bar and line when `rowSummary` throws. */
    expect(PAGE).toContain('{summary ? (');
    expect(PAGE).toContain('{state.text}');
    /* The summary strip's chips still read the page's `TONE`. */
    expect(PAGE).toContain("tone: TONE.wait },");
    expect(STORY).toContain('STORY_COLOURS');
    /* The money box always ends with ORDER VALUE; YOU KEPT is an extra cell on a refund. */
    expect(STORY).toContain("const totalLabel = say(t, 'money.story.fig_order_value', 'Order value');");
    expect(STORY).toContain('figures.kept !== null');
    /* ORDER VALUE is the FIRST cell, then collected/paid, then the outcome,
       and the box uses logical CSS (no left/right). */
    const box = STORY.slice(STORY.indexOf('function FiguresBox'), STORY.indexOf('function Cell('));
    const at = (needle: string) => box.indexOf(needle);
    expect(at('<Cell label={totalLabel}')).toBeGreaterThan(-1);
    /* The collected cell speaks the filter chip's word (owner, 2026-12-11). */
    expect(at('<Cell label={totalLabel}')).toBeLessThan(at("label={chipWord(t, 'paid')}"));
    expect(at("label={chipWord(t, 'paid')}")).toBeLessThan(at('<Cell label={second.label}'));
    /* The YOU KEPT cell, not the `kept` outcome label in the `second` map above
       it (a booking cancelled after it was paid in full, owner 2026-12-11). */
    expect(at('<Cell label={second.label}')).toBeLessThan(at("<Cell label={say(t, 'money.story.fig_kept'"));
    expect(STORY).toContain('borderInlineStart');
    expect(box).not.toMatch(/border(Left|Right)|margin(Left|Right)|\b(ml|mr|pl|pr)-/);
    expect(STORY).not.toContain('money.story.fig_final');
    expect(STORY).not.toContain('money.story.fig_agreed');
    /* No bar inside the open card. */
    expect(STORY).not.toContain('money-row-bar');
  });

  it('names the not-yet-due part as not yet due, never "late included"', () => {
    const state = PAGE.slice(PAGE.indexOf('const state = (() => {'), PAGE.indexOf('/*\n    WHAT THIS ROW IS CALLED'));
    expect(state).toContain("label: t('payments.not_yet_due')");
    expect(state).not.toContain("t('payments.awaiting_collection')");
  });

  it('says "after meeting N" where a period has no date, on the card and in the drawer', () => {
    expect(DRAWER).toMatch(/export function undatedWhen\(/);
    expect(PAGE).toContain('undatedWhen(row, t) ??');
    expect(DRAWER).toContain('undatedWhen(row, t) ??');
  });

  it('the route reads the meetings and the reminder settings through repositories, scoped to the owner', () => {
    expect(ROUTE).toContain('created_at, meeting_id');
    expect(ROUTE).toMatch(/schedulingBookingRepository\.findMeetingsByIds\(user\.id,/);
    expect(ROUTE).toMatch(/businessProfileRepository\.getReminderSchedule\(user\.id\)/);
    expect(ROUTE).toMatch(/agentThroughDay: coverage\.get\('invoice_unpaid'\) \?\? null/);
    expect(ROUTE).toContain('windows: invoiceChaseOrder({');
    /* Not for one contact: the CRM drawer never draws the timeline. */
    expect(ROUTE).toMatch(/if \(contact_id\) return null;/);
    expect(ROUTE).toContain('reminders: await remindersRead');
    expect(ROUTE).toMatch(/proposalRepository\.findAcceptedQuoteDates\(user\.id, headBookingIds\)/);
    /* The orphan-charge safety net stays where it was. */
    expect(ROUTE).toMatch(/transactions: lendPlanChargesTheirBooking\(/);
  });
});

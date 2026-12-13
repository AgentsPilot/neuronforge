/**
 * Two things the Needs-you card got wrong about work the owner had already
 * done, both reported from a live account on 2026-12-13.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1. THE HEADLINE WENT ON ASKING.
 *
 * "any card that the user can or needs to take action on, and he did, and it
 * is not closing the card, we need to update the title." Several cards survive
 * the press on purpose: a chased invoice is still unpaid, a chased quote is
 * still out, a sent reply does not finish a conversation. Each of those cards
 * drops its action and explains itself further down, and each kept a headline
 * written for the moment before — the first line on the card, contradicting
 * the rest of it.
 *
 * The test used here is the card's own: the headline changes exactly where the
 * action is no longer offered. Where the card still asks, it still asks.
 *
 * 2. A DUE DATE WAS A DAY EARLY.
 *
 * `new Date('2026-10-15')` is UTC midnight, and the business clock on the
 * account is America/New_York, so an invoice due on the 15th printed the 14th
 * on the client-reply card. `onDay` in this same file already documents the
 * class and guards against it; the dep every card's dates run through never
 * got the guard.
 *
 * Source guards, because both live inside a 5,000-line component reachable
 * only through a rendered list. Comments are stripped first, so an explanation
 * cannot satisfy a check.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { en } from '@/lib/business-os/translations/en';
import { es } from '@/lib/business-os/translations/es';
import { he } from '@/lib/business-os/translations/he';

const strip = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

const CARD = strip(
  readFileSync(
    join(process.cwd(), 'components', 'business-os', 'insight', 'NeedsYouCard.tsx'),
    'utf8'
  )
);

type Table = Record<string, string>;
const TABLES: Record<string, Table> = {
  en: en as unknown as Table,
  es: es as unknown as Table,
  he: he as unknown as Table,
};

const NEW_KEYS = ['gaps.card.kind.chased_waiting', 'gaps.card.kind.client_reply_answered'] as const;

describe('the headline stops asking once the owner has done it', () => {
  it('the card passes its own headline, not the presenter line unchanged', () => {
    expect(CARD).toContain('kind={kind}');
    expect(CARD).not.toContain('kind={card.kind}');
  });

  it('and swaps it on exactly the two states where the action is withdrawn', () => {
    expect(CARD).toContain(
      "chasedThisWeek || ownerChasedToday ? t('gaps.card.kind.chased_waiting') : card.kind"
    );
  });

  /*
   * The platform chasing is not the owner acting, and `handledNote` already
   * says who is doing it. Swapping the headline there would credit the owner
   * with a reminder they did not send.
   */
  it('but not where the platform is the one chasing', () => {
    const line = CARD.split('\n').find(l => l.includes("t('gaps.card.kind.chased_waiting')"));
    expect(line).toBeDefined();
    expect(line).not.toContain('platformChasing');
  });

  it.each(NEW_KEYS)('%s is in every language, so no owner sees the raw key', key => {
    for (const [language, table] of Object.entries(TABLES)) {
      expect(`${language}:${key}:${table[key] ?? 'MISSING'}`).not.toContain('MISSING');
      expect(table[key]!.trim().length).toBeGreaterThan(0);
    }
  });

  /* `t` answers a missing key with the key itself, so a `||` fallback beside
     it is dead code that reads as a safety net. */
  it('does not pretend to have a fallback it cannot have', () => {
    expect(CARD).not.toContain("t('gaps.card.kind.chased_waiting') || card.kind");
  });
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE WAY INTO THE REST OF THE LIST IS A CONTROL, NOT A CAPTION (owner,
 * 2026-12-13). Needs-you is how the day gets managed, and the one line that
 * opens the other twenty-five was set in the same muted grey as the captions
 * around it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('the fold reads as something to press', () => {
  /** The fold button, from its click handler to the end of its element. */
  const fold = (() => {
    const start = CARD.indexOf('onClick={() => setExpanded(v => !v)}');
    expect(start).toBeGreaterThan(-1);
    const end = CARD.indexOf('</button>', start);
    expect(end).toBeGreaterThan(start);
    return CARD.slice(start, end);
  })();

  it('carries the accent while there is a list to open', () => {
    expect(fold).toContain("color: expanded ? 'var(--v2-text-secondary)' : 'var(--v2-primary)'");
  });

  /* Closing a list the owner opened is not a thing to advertise. */
  it('and goes quiet once it is open', () => {
    expect(fold).toContain('expanded');
    expect(fold).toContain("{ color: 'var(--v2-text-muted)' }");
  });

  it('still says only how many, with no breakdown beside it', () => {
    expect(fold).toContain("t('gaps.lead.more').replace('{n}', String(total - 1))");
    expect(CARD).not.toContain('foldBreakdown');
  });
});

describe('a due date is a calendar fact, not an instant', () => {
  /** The `day` dep handed to `presentGap`, up to the dep that follows it. */
  const dayDep = (() => {
    const start = CARD.indexOf('day: iso =>');
    expect(start).toBeGreaterThan(-1);
    const end = CARD.indexOf('ago: iso =>', start);
    expect(end).toBeGreaterThan(start);
    return CARD.slice(start, end);
  })();

  it('renders a date-only value in UTC, so it reads as the day written down', () => {
    expect(dayDep).toContain('DATE_ONLY.test(iso)');
    expect(dayDep).toContain("timeZone: 'UTC'");
  });

  it('and keeps the business clock for a real timestamp', () => {
    expect(dayDep).toContain("timeZoneOptions({ day: 'numeric', month: 'short' })");
  });

  /*
   * `timeZoneOptions` appends its own `timeZone` last on purpose, so the UTC
   * branch has to format directly. Routing it back through the helper would
   * silently restore the bug.
   */
  it('does not try to pass UTC through the helper that overrides it', () => {
    expect(dayDep).not.toMatch(/timeZoneOptions\(\{[^}]*timeZone/);
  });

  it('the regex it tests with is the one the other date helpers use', () => {
    expect(CARD).toContain('const DATE_ONLY = /^\\d{4}-\\d{2}-\\d{2}$/;');
  });
});

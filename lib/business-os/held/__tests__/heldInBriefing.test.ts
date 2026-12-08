/**
 * The held item appears in the briefing, in en, he and es, and an expired one
 * is named once (Learning Loop Phase A slice 7, D-3, A2-R7, A2-R8, OQ-8).
 *
 *   - the held gap reaches the briefing as two groups: waiting for the
 *     owner's OK, and expired with nothing sent (`heldGroups`, the mapping
 *     A2-R7 asks for by hand, since a new gap is never picked up on its own);
 *   - both make a day worth writing about (`isQuietDay`);
 *   - the statements both briefing paths read say them, pointing to the app
 *     (D-2: approvals only there), in all three languages, Hebrew addressing
 *     nobody, no em dash;
 *   - the counts are facts the prose may state (the figure guardrail);
 *   - after a sent briefing, the expired decisions are marked briefed, so the
 *     card stops showing them (source: only after the send succeeded).
 *
 * Pure functions and source; no test here reaches the network.
 */

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { heldGroups, isQuietDay, type BriefingFacts } from '@/lib/business-os/briefing/BriefingFactsService';
import { buildStatements, findUnsupportedFigures } from '@/lib/business-os/briefing/BriefingNarrator';
import type { GapItem, GapResult, HeldItemFacts } from '@/lib/business-os/gaps/types';

function heldItem(id: string, state: HeldItemFacts['state'], name: string): GapItem {
  return {
    contactId: `c-${id}`,
    name,
    since: '2026-12-06T10:00:00.000Z',
    entityId: id,
    value: 1200,
    currency: 'ILS',
    held: {
      decisionId: id,
      jobId: 'invoice_chase',
      sender: 'chaser:chase_invoices',
      reasons: ['amount_over_normal'],
      heldAt: '2026-12-06T10:00:00.000Z',
      expiresAt: '2026-12-09T10:00:00.000Z',
      state,
      releasable: state === 'held',
      editable: state === 'held',
    },
  };
}

const gaps: GapResult[] = [
  {
    id: 'held_for_approval',
    blocksOn: 'owner',
    action: null,
    count: 3,
    items: [heldItem('d-1', 'held', 'Dana Levi'), heldItem('d-2', 'held', 'Noa Cohen'), heldItem('d-3', 'expired', 'Tal Omer')],
  },
];

function facts(outlook: Partial<BriefingFacts['outlook']>): BriefingFacts {
  return {
    day: { timezone: 'Asia/Jerusalem', date: '2026-12-08', startUtc: '2026-12-07T22:00:00.000Z', endUtc: '2026-12-08T22:00:00.000Z', localHour: 7 },
    appointments: { total: 0, completed: 0, ready: 0, awaitingIntake: [], awaitingPayment: [], cancelled: [], noShows: [], syncFailures: 0 },
    money: { owed: [], totalOwed: 0, currency: 'ILS', mixedCurrency: false, receivedToday: 0, receivedCount: 0, instalmentsDue: [], retrying: 0 },
    isQuiet: false,
    outlook: {
      quotesAccepted: { count: 0, people: [] },
      quotesDeclined: { count: 0, people: [] },
      unanswered: { count: 0, people: [] },
      repliesWaiting: { count: 0, people: [] },
      refunded: { count: 0, people: [] },
      newLeads: { count: 0, people: [] },
      quotesWaiting: { count: 0, people: [] },
      quotesOut: { count: 0, people: [] },
      stagesToBill: { count: 0, people: [] },
      ...outlook,
    },
  } as unknown as BriefingFacts;
}

describe('the held gap reaches the briefing (A2-R7)', () => {
  it('as two groups split by state, with the expired decisions to mark', () => {
    const groups = heldGroups(gaps);
    expect(groups.heldForApproval?.count).toBe(2);
    expect(groups.heldForApproval?.people.map(p => p.name)).toEqual(['Dana Levi', 'Noa Cohen']);
    /* One currency, every row named: the total may be stated. */
    expect(groups.heldForApproval?.value).toBe(2400);
    expect(groups.heldExpired).toEqual({ count: 1, people: [{ name: 'Tal Omer', note: undefined }], decisionIds: ['d-3'] });
  });

  it('nothing held, nothing said', () => {
    expect(heldGroups([])).toEqual({
      heldForApproval: { count: 0, people: [] },
      heldExpired: { count: 0, people: [], decisionIds: [] },
    });
  });

  it('a waiting or an expired item makes the day worth writing about', () => {
    const quiet = facts({});
    expect(isQuietDay(quiet.appointments, quiet.money, quiet.outlook)).toBe(true);
    const waiting = facts({ heldForApproval: { count: 1, people: [] } });
    expect(isQuietDay(waiting.appointments, waiting.money, waiting.outlook)).toBe(false);
    const expired = facts({ heldExpired: { count: 1, people: [], decisionIds: ['d-3'] } });
    expect(isQuietDay(expired.appointments, expired.money, expired.outlook)).toBe(false);
  });
});

describe('the briefing says it, in three languages, pointing to the app (D-2)', () => {
  const day = facts({
    heldForApproval: { count: 2, people: [] },
    heldExpired: { count: 1, people: [], decisionIds: ['d-3'] },
  });

  it.each([
    ['en', '2 messages to clients are waiting for your OK in the app.', "1 held message was not sent: you didn't get to it."],
    ['he', '2 הודעות ללקוחות ממתינות לאישור באפליקציה.', 'הודעה אחת שהמתינה לאישור לא נשלחה: לא טופלה בזמן.'],
    ['es', '2 mensajes a clientes esperan tu visto bueno en la app.', '1 mensaje retenido no se envió: no llegaste a verlo.'],
  ] as const)('%s', (language, waiting, expired) => {
    const lines = buildStatements(day, language);
    expect(lines).toContain(waiting);
    expect(lines).toContain(expired);
    for (const line of [waiting, expired]) expect(line).not.toContain('—');
  });

  it('one of each reads in the singular', () => {
    const one = facts({ heldForApproval: { count: 1, people: [] } });
    expect(buildStatements(one, 'en')).toContain('1 message to a client is waiting for your OK in the app.');
    expect(buildStatements(one, 'he')).toContain('הודעה אחת ללקוח ממתינה לאישור באפליקציה.');
  });

  it('the counts are facts the prose may state', () => {
    expect(findUnsupportedFigures('2 messages are waiting for your OK, and 1 was not sent.', day)).toEqual([]);
  });

  it('nothing is said when nothing is held', () => {
    const lines = buildStatements(facts({}), 'en').join(' ');
    expect(lines).not.toMatch(/waiting for your OK|was not sent/);
  });
});

describe('named once (OQ-8)', () => {
  const src = readFileSync(join(process.cwd(), 'lib/services/DailyBriefingDispatchService.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  it('the expired decisions are marked briefed only after the briefing email went', () => {
    const failed = src.indexOf('if (!result.sent) {');
    const marked = src.indexOf('clientSendDecisionRepository.markBriefed(userId, expiredNamed)');
    expect(failed).toBeGreaterThan(-1);
    expect(marked).toBeGreaterThan(failed);
    expect(src).toMatch(/const expiredNamed = facts\.outlook\?\.heldExpired\?\.decisionIds \?\? \[\];/);
  });

  it('the card stops listing an expired item once briefed, or a day after it expired', () => {
    const repo = readFileSync(join(process.cwd(), 'lib/repositories/ClientSendDecisionRepository.ts'), 'utf8');
    expect(repo).toContain('hold_status.eq.held,and(hold_status.eq.expired,briefed_at.is.null,resolved_at.gte.${since})');
    expect(repo).toMatch(/const EXPIRED_SHOWN_MS = 24 \* 60 \* 60 \* 1000;/);
  });
});

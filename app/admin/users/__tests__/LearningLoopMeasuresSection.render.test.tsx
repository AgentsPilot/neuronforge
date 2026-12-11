/**
 * @jest-environment jsdom
 */

/**
 * The "Learning loop measures" section of the Businesses drawer (learning loop
 * Phase B, slice B-2; WR-11: beside businessOsPanel.render.test.tsx).
 *
 * Closed by default and no request until opened (through the real panel);
 * the default 12 weeks plus "this week so far"; Last 4 / 8 / From re-read with
 * exactly one parameter; "no data" at denominator 0; "not measured" never 0;
 * one measure in error while the others render; measure 6's denominator as the
 * route sends it; per-type detail behind "Show N more"; no money, no pilot
 * marks, no link to /admin/learning-system. No network: `fetch` is a stub.
 */

import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

jest.setTimeout(30_000);
configure({ asyncUtilTimeout: 5000 });

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    child: jest.fn().mockReturnThis(),
  }),
  clientLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { BusinessOsPanel } from '../components/BusinessOsPanel';
import {
  LEARNING_LOOP_COPY,
  LEARNING_LOOP_ERROR_COPY,
  LearningLoopMeasuresSection,
  learningLoopUrl,
} from '../components/LearningLoopMeasuresSection';
import type { LearningLoopPayload, LearningLoopWeek } from '../types';
import { ADMIN_NETWORK_ERROR } from '@/app/admin/components/layout/readAdminResponse';
import type { AdminUserRow } from '../types';

const ACCOUNT = '99999999-9999-4999-8999-999999999999';
const LEARNING_PATH = `/api/admin/business-os/accounts/${ACCOUNT}/learning-loop`;

// ── fixtures ────────────────────────────────────────────────────────────────

type Measures = LearningLoopWeek['measures'];

/** A week with every measure readable and hand-countable figures. */
function okMeasures(): Measures {
  return {
    cleanApproval: {
      status: 'ok',
      numerator: 3,
      denominator: 4,
      rate: 0.75,
      perType: [{ type: 'client_reply_waiting', numerator: 3, denominator: 4, rate: 0.75 }],
    },
    editRate: {
      status: 'ok',
      numerator: 1,
      denominator: 4,
      rate: 0.25,
      perType: [{ type: 'client_reply_waiting', numerator: 1, denominator: 4, rate: 0.25 }],
    },
    dismissals: { status: 'ok', byKind: { advisor: 2, needsYou: 1, held: 0 } },
    holdPrecision: {
      status: 'ok',
      numerator: 1,
      denominator: 2,
      rate: 0.5,
      superseded: 1,
      byReason: [{ reason: 'first_contact', numerator: 1, denominator: 2, rate: 0.5 }],
    },
    doubleContact: {
      status: 'ok',
      doubles: 1,
      ownerRepeats: 2,
      prevented: 3,
      byJob: [{ jobId: 'chase_invoice', doubles: 1, ownerRepeats: 2, prevented: 3 }],
    },
    // Deliberately NOT filed - skips - notAnEnquiry (5 - 1 - 1 = 3): the route's 4 is shown as given.
    leadAlertReach: {
      status: 'ok',
      numerator: 2,
      denominator: 4,
      rate: 0.5,
      filed: 5,
      legitimateSkips: 1,
      notAnEnquiry: 1,
      misses: { threw: 0, send_failed: 1, claim_failed: 0, unreadable: 0, no_record: 1 },
      unclassifiedRecords: 0,
    },
    itemsShown: { status: 'ok', needsYou: 7, held: 3 },
  };
}

/** A week before every source started: every measure `not_measured`. */
function notMeasured(): Measures {
  const nm = { status: 'not_measured' } as const;
  return {
    cleanApproval: nm,
    editRate: nm,
    dismissals: nm,
    holdPrecision: nm,
    doubleContact: nm,
    leadAlertReach: nm,
    itemsShown: nm,
  };
}

/** A week with nothing to rate: denominator 0 everywhere, `rate: null`. */
function zeroMeasures(): Measures {
  const base = okMeasures();
  return {
    ...base,
    cleanApproval: { status: 'ok', numerator: 0, denominator: 0, rate: null, perType: [] },
    editRate: { status: 'ok', numerator: 0, denominator: 0, rate: null, perType: [] },
    holdPrecision: { status: 'ok', numerator: 0, denominator: 0, rate: null, superseded: 0, byReason: [] },
    doubleContact: { status: 'ok', doubles: 0, ownerRepeats: 0, prevented: 0, byJob: [] },
    leadAlertReach: {
      status: 'ok',
      numerator: 0,
      denominator: 0,
      rate: null,
      filed: 0,
      legitimateSkips: 0,
      notAnEnquiry: 0,
      misses: { threw: 0, send_failed: 0, claim_failed: 0, unreadable: 0, no_record: 0 },
      unclassifiedRecords: 0,
    },
  };
}

const DAY = 86_400_000;

function week(index: number, start: string, measures: Measures, label?: string): LearningLoopWeek {
  const end = new Date(Date.parse(start) + 7 * DAY).toISOString();
  const last = new Date(Date.parse(start) + 6 * DAY).toISOString().slice(0, 10);
  return {
    index,
    start,
    end,
    label: label ?? `${start.slice(0, 10)} to ${last} (UTC)`,
    partial: false,
    measures,
  };
}

/** N complete weeks ending 2026-12-06 (oldest first), plus this week so far. */
function payload(count: number, edit?: (weeks: LearningLoopWeek[]) => void): LearningLoopPayload {
  const firstMonday = Date.parse('2026-12-07T00:00:00.000Z') - count * 7 * DAY;
  const weeks = Array.from({ length: count }, (_, i) => {
    const start = new Date(firstMonday + i * 7 * DAY).toISOString();
    // Every week before the last two is before the sources started.
    const measures = i >= count - 2 ? okMeasures() : notMeasured();
    return week(i + 1, start, measures);
  });
  edit?.(weeks);
  const thisWeek: LearningLoopWeek = {
    ...week(count + 1, '2026-12-07T00:00:00.000Z', zeroMeasures()),
    label: 'This week so far: 2026-12-07 to 2026-12-08 (UTC)',
    partial: true,
  };
  return {
    accountId: ACCOUNT,
    range: { mode: 'weeks', weeks: count, since: weeks[0].start, until: thisWeek.end },
    weeks,
    thisWeekSoFar: thisWeek,
    measures: {
      cleanApproval: { status: 'ok', countedSince: '2026-12-09' },
      editRate: { status: 'ok', countedSince: '2026-12-09' },
      dismissals: { status: 'ok', countedSince: { advisor: null, needsYou: '2026-12-09', held: '2026-12-09' } },
      holdPrecision: { status: 'ok', countedSince: '2026-12-09' },
      doubleContact: { status: 'ok', countedSince: '2026-12-09' },
      leadAlertReach: { status: 'ok', countedSince: '2026-12-09', archiveCutoff: null },
      itemsShown: { status: 'ok', countedSince: '2026-12-09' },
    },
  };
}

// ── fetch stub ──────────────────────────────────────────────────────────────

let calls: string[] = [];

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

type Responder = (url: URL) => Response | Promise<Response>;

function installFetch(responder: Responder) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const raw = String(input);
    calls.push(raw);
    return responder(new URL(raw, 'http://localhost'));
  }) as unknown as typeof fetch;
}

/** The weeks / from the stub was asked for, by the request's own parameters. */
function okByRange(url: URL): Response {
  const weeks = url.searchParams.get('weeks');
  const from = url.searchParams.get('from');
  if (from) {
    const data = payload(3, (ws) => ws.forEach((w, i) => (w.label = `Week ${i + 1}: ${w.label}`)));
    data.range = { mode: 'from', from, since: data.weeks[0].start, until: data.weeks[2].end };
    data.thisWeekSoFar = null;
    return jsonResponse(200, { success: true, data });
  }
  return jsonResponse(200, { success: true, data: payload(Number(weeks ?? '12')) });
}

const learningCalls = () => calls.filter((url) => url.includes('/learning-loop'));

function paramsOf(url: string): Array<[string, string]> {
  return [...new URL(url, 'http://localhost').searchParams.entries()];
}

let consoleError: jest.SpyInstance;
let consoleWarn: jest.SpyInstance;

beforeEach(() => {
  calls = [];
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  try {
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
    consoleWarn.mockRestore();
  }
});

/** The section, open from the start (the fold's job is tested through the panel). */
async function renderOpen() {
  render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
  return screen.findByTestId('learning-loop-table');
}

// ── through the real panel ──────────────────────────────────────────────────

const SUMMARY = {
  success: true,
  data: {
    accountId: ACCOUNT,
    business: { status: 'ok', companyName: 'Acme Therapy', vertical: 'therapist', subVertical: null },
    aiSpend30d: { status: 'error' },
    recentAiFailures: { status: 'error' },
  },
};

function panelResponder(url: URL): Response {
  if (url.pathname.endsWith('/learning-loop')) return okByRange(url);
  if (url.pathname.endsWith('/summary')) return jsonResponse(200, SUMMARY);
  // Every other drawer read (plan, credits, top-ups) refuses: the panel still
  // treats the account as Business OS, which is all these tests need.
  return jsonResponse(500, { success: false, error: 'Internal server error' });
}

function renderPanel() {
  const user: AdminUserRow = {
    id: ACCOUNT,
    full_name: 'Dana Cohen',
    email: 'someone@example.com',
    email_confirmed: true,
    created_at: '2026-09-01T00:00:00Z',
    providers: [],
    role: 'authenticated',
  };
  render(<BusinessOsPanel user={user} allProducts={null} onCreditsChanged={jest.fn()} />);
}

describe('B-2 in the drawer: closed by default, no request until opened', () => {
  it('the section box is below AI usage, its fold closed, and nothing is sent to the learning loop route', async () => {
    installFetch(panelResponder);
    renderPanel();
    const toggle = await screen.findByTestId('learning-loop-toggle');
    const box = screen.getByTestId('drawer-box-learning');
    expect(within(box).getByRole('heading', { level: 3 }).textContent).toBe('Learning loop measures');
    expect(screen.getByTestId('drawer-box-ai').compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toBe(LEARNING_LOOP_COPY.show);
    expect(screen.getByTestId('learning-loop-fold').hidden).toBe(true);
    // Let every other drawer read settle: still no learning loop request.
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(3));
    expect(learningCalls()).toEqual([]);
  });

  it('opening sends one GET for the default 12 weeks; closing and re-opening sends nothing more', async () => {
    installFetch(panelResponder);
    renderPanel();
    const toggle = await screen.findByTestId('learning-loop-toggle');
    fireEvent.click(toggle);
    await screen.findByTestId('learning-loop-table');
    expect(learningCalls()).toHaveLength(1);
    expect(paramsOf(learningCalls()[0])).toEqual([['weeks', '12']]);
    expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(12);

    fireEvent.click(toggle);
    expect(screen.getByTestId('learning-loop-fold').hidden).toBe(true);
    fireEvent.click(toggle);
    expect(screen.getByTestId('learning-loop-fold').hidden).toBe(false);
    expect(learningCalls()).toHaveLength(1);
  });
});

// ── the section itself ──────────────────────────────────────────────────────

describe('B-2 happy path', () => {
  it('12 complete weeks labelled with their UTC dates, then this week so far apart', async () => {
    installFetch(okByRange);
    await renderOpen();
    const rows = screen.getAllByTestId('learning-loop-week');
    expect(rows).toHaveLength(12);
    expect(within(rows[11]).getByTestId('learning-loop-week-label').textContent).toBe('2026-11-30 to 2026-12-06 (UTC)');
    const thisWeek = screen.getByTestId('learning-loop-this-week');
    expect(screen.getByTestId('learning-loop-this-week-group').contains(thisWeek)).toBe(true);
    expect(within(thisWeek).getByTestId('learning-loop-week-label').textContent).toBe(
      'This week so far: 2026-12-07 to 2026-12-08 (UTC)'
    );
  });

  it('each measure with its n; measure 6 shows the route’s denominator, not filed minus the parts', async () => {
    installFetch(okByRange);
    await renderOpen();
    const row = screen.getAllByTestId('learning-loop-week')[11];
    const cell = (key: string) => within(row).getByTestId(`learning-loop-cell-${key}`).textContent;
    expect(cell('cleanApproval')).toBe('75%3 of 4');
    expect(cell('editRate')).toBe('25%1 of 4');
    expect(cell('dismissals')).toBe('Advisor 2Needs you 1Held 0');
    expect(cell('holdPrecision')).toBe('50%1 of 2superseded 1');
    expect(cell('doubleContact')).toBe('1owner repeats 2prevented 3');
    expect(cell('leadAlertReach')).toBe('50%2 of 4counted apart: filed 5, skipped 1, not an enquiry 1');
    expect(cell('itemsShown')).toBe('Needs you 7Held 3');
  });

  it('"no data" at denominator 0, never 0%', async () => {
    installFetch(okByRange);
    await renderOpen();
    const row = screen.getByTestId('learning-loop-this-week');
    for (const key of ['cleanApproval', 'editRate', 'holdPrecision', 'leadAlertReach']) {
      const text = within(row).getByTestId(`learning-loop-cell-${key}`).textContent ?? '';
      expect({ key, starts: text.startsWith('no data') }).toEqual({ key, starts: true });
      expect(text).not.toContain('%');
    }
  });

  it('a not_measured week reads "not measured" in every cell, never 0', async () => {
    installFetch(okByRange);
    await renderOpen();
    const row = screen.getAllByTestId('learning-loop-week')[0];
    const cells = Array.from(row.querySelectorAll('[data-testid^="learning-loop-cell-"]'));
    expect(cells).toHaveLength(7);
    for (const c of cells) expect(c.textContent).toBe(LEARNING_LOOP_COPY.notMeasured);
    expect(row.textContent).not.toMatch(/\b0\b/);
  });

  it('counted since per measure; advisor dismissals always counted', async () => {
    installFetch(okByRange);
    await renderOpen();
    expect(screen.getByTestId('learning-loop-since-cleanApproval').textContent).toBe('1. Clean approval: since 2026-12-09');
    expect(screen.getByTestId('learning-loop-since-dismissals').textContent).toBe(
      '3. Dismissed or expired: advisor always counted, Needs you since 2026-12-09, held since 2026-12-09'
    );
  });

  it('per-type detail behind "Show N more": static type ids, hold reasons, jobs and misses', async () => {
    installFetch(okByRange);
    await renderOpen();
    const items = screen.getAllByTestId('learning-loop-detail-week');
    // Two weeks with figures and detail; the zero week and the not-measured weeks have none.
    expect(items).toHaveLength(2);
    const text = items[1].textContent ?? '';
    expect(text).toContain('client_reply_waiting: clean approval 3 of 4 (75%), edited 1 of 4 (25%)');
    expect(text).toContain('Hold reason first_contact: released unchanged 1 of 2 (50%)');
    expect(text).toContain('Job chase_invoice: double contact 1, owner repeats 2, prevented 3');
    expect(text).toContain('Lead alert misses: send_failed 1, no_record 1');
  });
});

describe('B-2 loading', () => {
  it('shows the shared loading state while the read is held, then the table', async () => {
    let release: () => void = () => undefined;
    installFetch(
      (url) =>
        new Promise<Response>((resolve) => {
          release = () => resolve(okByRange(url));
        })
    );
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('Reading learning loop measures…');
    expect(screen.queryByTestId('learning-loop-table')).toBeNull();
    // Never disabled during a read (SA CR-B2-1).
    expect((screen.getByTestId('learning-loop-weeks-4') as HTMLButtonElement).disabled).toBe(false);
    await act(async () => release());
    await screen.findByTestId('learning-loop-table');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('CR-B2-1: the pressed range button stays enabled and keeps focus while its read is held', async () => {
    const releases: Array<() => void> = [];
    installFetch(
      (url) =>
        new Promise<Response>((resolve) => {
          releases.push(() => resolve(okByRange(url)));
        })
    );
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    await waitFor(() => expect(releases).toHaveLength(1));
    await act(async () => releases[0]());
    await screen.findByTestId('learning-loop-table');

    const four = screen.getByTestId('learning-loop-weeks-4') as HTMLButtonElement;
    four.focus();
    fireEvent.click(four);
    await waitFor(() => expect(releases).toHaveLength(2));
    // The read is held: loading shows, and the pressed button is enabled and focused.
    expect(screen.getByRole('status').textContent).toBe('Reading learning loop measures…');
    expect(four.disabled).toBe(false);
    expect(four.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(four);
    for (const weeks of [8, 12]) {
      expect((screen.getByTestId(`learning-loop-weeks-${weeks}`) as HTMLButtonElement).disabled).toBe(false);
    }

    await act(async () => releases[1]());
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(4));
    expect(document.activeElement).toBe(four);
  });

  it('a stale reply is dropped: a later range wins even when the earlier reply lands last', async () => {
    const pending: Array<{ url: URL; resolve: (r: Response) => void }> = [];
    installFetch((url) => new Promise<Response>((resolve) => pending.push({ url, resolve })));
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.click(screen.getByTestId('learning-loop-weeks-4'));
    fireEvent.click(screen.getByTestId('learning-loop-weeks-8'));
    await waitFor(() => expect(pending).toHaveLength(3));
    await act(async () => pending[2].resolve(okByRange(pending[2].url)));
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(8));
    await act(async () => {
      pending[0].resolve(okByRange(pending[0].url));
      pending[1].resolve(okByRange(pending[1].url));
    });
    expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(8);
  });

  it('QA bug 1: "Show from this date" pressed with Enter stays enabled and focused while its read is held and after', async () => {
    const releases: Array<() => void> = [];
    installFetch(
      (url) =>
        new Promise<Response>((resolve) => {
          releases.push(() => resolve(okByRange(url)));
        })
    );
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    await waitFor(() => expect(releases).toHaveLength(1));
    await act(async () => releases[0]());
    await screen.findByTestId('learning-loop-table');

    fireEvent.change(screen.getByTestId('learning-loop-from-input'), { target: { value: '2026-11-16' } });
    const apply = screen.getByTestId('learning-loop-from-apply') as HTMLButtonElement;
    apply.focus();
    // A native button activates on Enter with a click; jsdom does not synthesise it.
    fireEvent.keyDown(apply, { key: 'Enter', code: 'Enter' });
    fireEvent.click(apply);
    await waitFor(() => expect(releases).toHaveLength(2));
    expect(screen.getByRole('status').textContent).toBe('Reading learning loop measures…');
    expect(apply.disabled).toBe(false);
    expect(document.activeElement).toBe(apply);

    await act(async () => releases[1]());
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(3));
    expect(apply.disabled).toBe(false);
    expect(document.activeElement).toBe(apply);
    expect(paramsOf(learningCalls()[1])).toEqual([['from', '2026-11-16']]);

    // A re-press of the same date just reads again (like Try again).
    fireEvent.click(apply);
    await waitFor(() => expect(releases).toHaveLength(3));
    expect(paramsOf(learningCalls()[2])).toEqual([['from', '2026-11-16']]);
    await act(async () => releases[2]());
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('QA Low: a different account (the drawer keys by account) gets a fresh section and its own read', async () => {
    const OTHER = '88888888-8888-4888-8888-888888888888';
    installFetch(okByRange);
    const { rerender } = render(<LearningLoopMeasuresSection key={ACCOUNT} accountId={ACCOUNT} isOpen />);
    await screen.findByTestId('learning-loop-table');
    fireEvent.click(screen.getByTestId('learning-loop-weeks-4'));
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(4));

    rerender(<LearningLoopMeasuresSection key={OTHER} accountId={OTHER} isOpen />);
    await waitFor(() => expect(calls.some((url) => url.includes(OTHER))).toBe(true));
    const otherCalls = calls.filter((url) => url.includes(OTHER));
    expect(otherCalls).toHaveLength(1);
    // Fresh state: the default 12 weeks again, not the previous account's range.
    expect(paramsOf(otherCalls[0])).toEqual([['weeks', '12']]);
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(12));
    expect(screen.getByTestId('learning-loop-weeks-12').getAttribute('aria-pressed')).toBe('true');
  });

  it('"Show from this date" is an action, not a toggle: no aria-pressed', async () => {
    installFetch(okByRange);
    await renderOpen();
    expect(screen.getByTestId('learning-loop-from-apply').hasAttribute('aria-pressed')).toBe(false);
  });

  it('a closed section sends nothing', async () => {
    installFetch(okByRange);
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen={false} />);
    await act(async () => undefined);
    expect(calls).toEqual([]);
  });
});

describe('B-2 one measure in error', () => {
  it('only hold precision says "Could not read"; the others render, and the notice names it', async () => {
    installFetch(() => {
      const data = payload(12, (ws) => ws.forEach((w) => (w.measures.holdPrecision = { status: 'error' })));
      data.thisWeekSoFar!.measures.holdPrecision = { status: 'error' };
      data.measures.holdPrecision.status = 'error';
      return jsonResponse(200, { success: true, data });
    });
    await renderOpen();
    for (const row of [...screen.getAllByTestId('learning-loop-week'), screen.getByTestId('learning-loop-this-week')]) {
      expect(within(row).getByTestId('learning-loop-cell-holdPrecision').textContent).toBe('Could not read');
    }
    const last = screen.getAllByTestId('learning-loop-week')[11];
    expect(within(last).getByTestId('learning-loop-cell-cleanApproval').textContent).toBe('75%3 of 4');
    expect(within(last).getByTestId('learning-loop-cell-doubleContact').textContent).toBe('1owner repeats 2prevented 3');
    expect(screen.getByTestId('learning-loop-measure-errors').textContent).toBe(
      'Could not read: 4. Hold precision. The other measures are shown.'
    );
    expect(screen.getByTestId('learning-loop-since-holdPrecision').textContent).toContain('(could not be read)');
    expect(screen.getByTestId('learning-loop-since-cleanApproval').textContent).not.toContain('could not be read');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('B-2 range control: one parameter per request', () => {
  it('Last 4 and Last 8 re-read with weeks only; the pressed button follows', async () => {
    installFetch(okByRange);
    await renderOpen();
    fireEvent.click(screen.getByTestId('learning-loop-weeks-4'));
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(4));
    fireEvent.click(screen.getByTestId('learning-loop-weeks-8'));
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(8));
    expect(learningCalls().map(paramsOf)).toEqual([[['weeks', '12']], [['weeks', '4']], [['weeks', '8']]]);
    expect(screen.getByTestId('learning-loop-weeks-8').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('learning-loop-weeks-12').getAttribute('aria-pressed')).toBe('false');
  });

  it('From sends from only (never weeks too); its blocks are numbered; this week so far is not shown', async () => {
    installFetch(okByRange);
    await renderOpen();
    const apply = screen.getByTestId('learning-loop-from-apply') as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('learning-loop-from-input'), { target: { value: '2026-11-16' } });
    fireEvent.click(apply);
    await waitFor(() => expect(screen.getAllByTestId('learning-loop-week')).toHaveLength(3));
    const last = learningCalls()[learningCalls().length - 1];
    expect(paramsOf(last)).toEqual([['from', '2026-11-16']]);
    for (const url of learningCalls()) expect(paramsOf(url)).toHaveLength(1);
    expect(screen.getAllByTestId('learning-loop-week-label')[1].textContent?.startsWith('Week 2: ')).toBe(true);
    expect(screen.queryByTestId('learning-loop-this-week')).toBeNull();
    expect(screen.getByTestId('learning-loop-weeks-12').getAttribute('aria-pressed')).toBe('false');
  });

  it('a From date in the future cannot be applied', async () => {
    installFetch(okByRange);
    await renderOpen();
    fireEvent.change(screen.getByTestId('learning-loop-from-input'), { target: { value: '2999-01-01' } });
    expect((screen.getByTestId('learning-loop-from-apply') as HTMLButtonElement).disabled).toBe(true);
  });

  it('learningLoopUrl carries exactly one parameter for every range', () => {
    for (const weeks of [4, 8, 12] as const) {
      expect(paramsOf(learningLoopUrl(ACCOUNT, { kind: 'weeks', weeks }))).toEqual([['weeks', String(weeks)]]);
    }
    expect(paramsOf(learningLoopUrl(ACCOUNT, { kind: 'from', from: '2026-11-02' }))).toEqual([['from', '2026-11-02']]);
    expect(learningLoopUrl(ACCOUNT, { kind: 'weeks', weeks: 12 }).startsWith(`${LEARNING_PATH}?`)).toBe(true);
  });
});

describe('B-2 errors: every refusal is a sentence', () => {
  it.each([
    [400, 'invalid_range'],
    [400, 'invalid_account_id'],
    [409, 'platform_account'],
    [404, 'not_a_business_os_account'],
    [500, 'tenant_check_failed'],
    [500, 'Internal server error'],
  ])('%s %s shows its copy and a Try again', async (status, code) => {
    installFetch(() => jsonResponse(status, { success: false, error: code }));
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    const message = await screen.findByTestId('learning-loop-error');
    expect(message.textContent).toBe(LEARNING_LOOP_ERROR_COPY[code]);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it.each([401, 403])('%s reads as an ended admin session', async (status) => {
    installFetch(() => jsonResponse(status, { success: false, error: status === 401 ? 'Unauthorized' : 'Forbidden' }));
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    expect((await screen.findByTestId('learning-loop-error')).textContent).toBe('Your admin session has ended. Sign in again.');
  });

  it('an unreadable body gets the fixed fallback; a network failure the network sentence', async () => {
    installFetch(() => ({ ok: false, status: 502, json: async () => Promise.reject(new Error('<html>')) }) as unknown as Response);
    const { unmount } = render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    expect((await screen.findByTestId('learning-loop-error')).textContent).toBe(
      'Could not read learning loop measures. Try again in a moment.'
    );
    unmount();

    global.fetch = jest.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    expect((await screen.findByTestId('learning-loop-error')).textContent).toBe(ADMIN_NETWORK_ERROR);
  });

  it('Try again re-reads the same range', async () => {
    let first = true;
    installFetch((url) => {
      if (first) {
        first = false;
        return jsonResponse(500, { success: false, error: 'Internal server error' });
      }
      return okByRange(url);
    });
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByTestId('learning-loop-table');
    expect(learningCalls().map(paramsOf)).toEqual([[['weeks', '12']], [['weeks', '12']]]);
  });

  it('a range with no weeks shows the shared empty state', async () => {
    installFetch(() => jsonResponse(200, { success: true, data: { ...payload(1), weeks: [], thisWeekSoFar: null } }));
    render(<LearningLoopMeasuresSection accountId={ACCOUNT} isOpen />);
    expect((await screen.findByTestId('learning-loop-empty')).textContent).toBe(LEARNING_LOOP_COPY.empty);
  });
});

describe('B-2 what is never shown (B2-R12, B2-R13, OB-4, 6.1)', () => {
  it('no money figure, no pilot or checkpoint mark, no link', async () => {
    installFetch(okByRange);
    await renderOpen();
    const section = screen.getByTestId('learning-loop-section');
    const text = section.textContent ?? '';
    expect(text).not.toMatch(/[$€£₪]/);
    expect(text).not.toMatch(/pilot|checkpoint/i);
    expect(section.querySelectorAll('a')).toHaveLength(0);
  });

  it('the section, the panel and the drawer copy name no pilot config and no /admin/learning-system', () => {
    const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    for (const file of [
      'app/admin/users/components/LearningLoopMeasuresSection.tsx',
      'app/admin/users/components/BusinessOsPanel.tsx',
      'app/admin/users/components/DrawerBox.tsx',
    ]) {
      const source = read(file);
      expect({ file, pilotKey: source.includes('learning_loop_pilot') }).toEqual({ file, pilotKey: false });
      expect({ file, link: source.includes('/admin/learning-system') }).toEqual({ file, link: false });
    }
    // The sidebar gains no entry for this section (it lives in the drawer, 6.1).
    const sidebar = read('app/admin/components/AdminSidebar.tsx');
    expect(sidebar).not.toMatch(/learning-loop|Learning loop measures/i);
  });

  it('the copy has no em dash (owner rule for user-facing copy)', () => {
    const copy = [...Object.values(LEARNING_LOOP_COPY), ...Object.values(LEARNING_LOOP_ERROR_COPY)].join(' ');
    expect(copy).not.toContain('—');
  });
});

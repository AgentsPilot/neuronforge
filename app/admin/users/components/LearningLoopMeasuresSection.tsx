'use client';

/**
 * The "Learning loop measures" section of the Businesses drawer (learning loop
 * Phase B, slice B-2; requirement 6.1, B2-R4 to B2-R7, B2-R13, B2-R14).
 *
 * Reads `GET /api/admin/business-os/accounts/[accountId]/learning-loop` (B-1)
 * and shows the six measures per week for ONE business, with "items shown" as
 * context, "this week so far" apart, and "counted since" per measure.
 *
 * READ ON DEMAND: the panel hosts this section in a closed `Fold`, and the
 * section sends its first GET only when the fold is first opened (`isOpen`).
 * The drawer's pin suites fail on any request their route tables do not know,
 * so a read on drawer open would move them (the PlanBillingBlock D-7
 * precedent). Re-opening does not read again; the range control does.
 *
 * ONE PARAMETER PER REQUEST. The route refuses both `weeks` and `from`, a
 * repeated key and any unknown key (`.strict()`, SA review point 7), so the
 * URL carries exactly one of them and no cache-buster.
 *
 * WHAT IS NEVER SHOWN. No money (B2-R12): no measure carries an amount and
 * nothing here formats one. No client name, email, message text or insight
 * title (B2-R13): the response carries none, and the types below have no field
 * for them. Labels are static ids (recommendation types, job ids, reason
 * codes). Nothing marks a pilot or a checkpoint (OB-4): weeks 2, 6 and 12 are
 * the admin's own reading, through the From date.
 *
 * FIGURES AS THE ROUTE GIVES THEM. A `not_measured` week reads "not measured",
 * never 0; a rate with denominator 0 reads "no data", never 0%; a measure whose
 * source could not be read shows "Could not read" for that measure only.
 * Measure 6's denominator is shown exactly as sent: it is NOT filed minus
 * skips minus "not an enquiry" (SA B-1 note 3).
 *
 * The response types live in `../types.ts` beside `AccountSummaryPayload`
 * (SA CR-B2-3): the Businesses screen imports nothing from `lib/business-os`
 * (source guard), so they are a passive copy of `weeklyMeasures.ts` and the
 * route's `data`, pinned by a wire-types test.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { AdminEmpty, AdminError, AdminLoading, AdminNotice } from '@/app/admin/components/layout/AdminStates';
import { ADMIN_FIELD_CONTROL, ADMIN_FIELD_LABEL, AdminFieldSpacer } from '@/app/admin/components/layout/DatePresets';
import { formatUtc, formatUtcDate } from '@/app/admin/components/layout/adminFormat';
import {
  ADMIN_BUTTON,
  ADMIN_TABLE,
  ADMIN_TABLE_WRAP,
  ADMIN_TBODY,
  ADMIN_TD,
  ADMIN_TH,
  ADMIN_THEAD,
} from '@/app/admin/components/layout/adminTable';
import { ADMIN_NETWORK_ERROR, readAdminResponse } from '@/app/admin/components/layout/readAdminResponse';
import { cn } from '@/lib/utils';

import type {
  LearningLoopCountedSince as CountedSince,
  LearningLoopPayload,
  LearningLoopRateLine as RateLine,
  LearningLoopWeek,
  LearningLoopWeekMeasures as WeekMeasures,
} from '../types';
import { ShowMoreList } from './drawerFolds';

type MeasureKey = keyof LearningLoopPayload['measures'];

// ── copy ─────────────────────────────────────────────────────────────────────

/** Static labels, in the requirement's 6.3 order; `MEASURE_ORDER` puts "items shown" first, as context before the rates. */
export const MEASURE_LABEL: Record<MeasureKey, string> = {
  cleanApproval: '1. Clean approval',
  editRate: '2. Edit rate',
  dismissals: '3. Dismissed or expired',
  holdPrecision: '4. Hold precision',
  doubleContact: '5. Double contact',
  leadAlertReach: '6. Lead alert reach',
  itemsShown: 'Items shown',
};

const MEASURE_ORDER: MeasureKey[] = [
  'itemsShown',
  'cleanApproval',
  'editRate',
  'dismissals',
  'holdPrecision',
  'doubleContact',
  'leadAlertReach',
];

export const LEARNING_LOOP_COPY = {
  show: 'Show learning loop measures',
  hide: 'Hide learning loop measures',
  what: 'learning loop measures',
  note:
    'Counted from stored records, per UTC week (Monday to Sunday). Items shown use the business’s own day, ' +
    'so an item shown near midnight at a week’s edge can land in the neighbouring UTC week. ' +
    'There is no advisor rate per week: an advisor item is recorded as shown once, not on every showing. ' +
    'Needs-you items that only open a page are shown, no reaction recorded; they are not counted as ignored.',
  rangeLabel: 'Weeks',
  fromLabel: 'From (UTC)',
  fromApply: 'Show from this date',
  weekColumn: 'Week',
  notMeasured: 'not measured',
  noData: 'no data',
  couldNotRead: 'Could not read',
  measureErrors: 'Could not read: {names}. The other measures are shown.',
  empty: 'No weeks in this range.',
  detailHeading: 'Detail by week',
  noDetail: 'No per-type detail in this range.',
  countedSinceHeading: 'Counted since',
  noStart: 'always counted',
  readFailed: 'could not be read',
} as const;

/** The week-range choices (B2-R5). */
export const WEEK_CHOICES = [4, 8, 12] as const;
type WeekChoice = (typeof WEEK_CHOICES)[number];
const DEFAULT_WEEKS: WeekChoice = 12;

/**
 * Every refusal the route can return, as a sentence. Kept complete by
 * `learningLoopErrors.contract.test.ts`, which reads the route's source (the
 * `summaryErrors.contract.test.ts` pattern, WR-11). 401 and 403 are answered by
 * `readAdminResponse`'s session-ended sentence, and an unreadable body by its
 * fixed fallback.
 */
export const LEARNING_LOOP_ERROR_COPY: Record<string, string> = {
  invalid_account_id: 'That does not look like an account id.',
  invalid_range: 'That week range was refused. Pick the last 4, 8 or 12 weeks, or a From date that is not in the future.',
  platform_account: 'This is the platform account. It has no learning loop measures of its own.',
  tenant_check_failed: 'Whether this is a Business OS account could not be determined. Try again.',
  not_a_business_os_account: 'Not a Business OS account. This login has no Business OS business.',
  'Internal server error': 'Something failed on the server. The correlation id is in the logs.',
};

// ── the request ──────────────────────────────────────────────────────────────

export type LearningLoopRange = { kind: 'weeks'; weeks: WeekChoice } | { kind: 'from'; from: string };

/** Exactly one parameter, never both, never anything else (the route is `.strict()`). */
export function learningLoopUrl(accountId: string, range: LearningLoopRange): string {
  const params = new URLSearchParams();
  if (range.kind === 'from') params.set('from', range.from);
  else params.set('weeks', String(range.weeks));
  return `/api/admin/business-os/accounts/${encodeURIComponent(accountId)}/learning-loop?${params.toString()}`;
}

type Load =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ok'; data: LearningLoopPayload }
  | { state: 'error'; message: string };

// ── figures ──────────────────────────────────────────────────────────────────

function percent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function ofLine(line: RateLine): string {
  return `${line.numerator} of ${line.denominator}`;
}

/** A rate with its n; denominator 0 reads "no data", never 0% (B2-R6). */
function rateText(line: RateLine): string {
  return line.rate === null ? LEARNING_LOOP_COPY.noData : percent(line.rate);
}

function countOrNotMeasured(value: number | null): string {
  return value === null ? LEARNING_LOOP_COPY.notMeasured : String(value);
}

/** "2026-12-09", or "always counted" for a source with no start. */
function sinceText(since: CountedSince): string {
  return since === null ? LEARNING_LOOP_COPY.noStart : `since ${formatUtcDate(since)}`;
}

interface CellLines {
  main: string;
  sub: string[];
  tone: 'value' | 'muted' | 'error';
}

/** What one measure of one week shows. */
function cellLines(key: MeasureKey, measures: WeekMeasures): CellLines {
  const figure = measures[key];
  if (figure.status === 'error') return { main: LEARNING_LOOP_COPY.couldNotRead, sub: [], tone: 'error' };
  if (figure.status === 'not_measured') return { main: LEARNING_LOOP_COPY.notMeasured, sub: [], tone: 'muted' };

  switch (key) {
    case 'cleanApproval':
    case 'editRate': {
      const rate = measures[key];
      if (rate.status !== 'ok') break;
      return { main: rateText(rate), sub: [ofLine(rate)], tone: rate.rate === null ? 'muted' : 'value' };
    }
    case 'dismissals': {
      const d = measures.dismissals;
      if (d.status !== 'ok') break;
      return {
        main: `Advisor ${countOrNotMeasured(d.byKind.advisor)}`,
        sub: [`Needs you ${countOrNotMeasured(d.byKind.needsYou)}`, `Held ${countOrNotMeasured(d.byKind.held)}`],
        tone: 'value',
      };
    }
    case 'holdPrecision': {
      const h = measures.holdPrecision;
      if (h.status !== 'ok') break;
      return {
        main: rateText(h),
        sub: [ofLine(h), `superseded ${h.superseded}`],
        tone: h.rate === null ? 'muted' : 'value',
      };
    }
    case 'doubleContact': {
      const c = measures.doubleContact;
      if (c.status !== 'ok') break;
      return {
        main: String(c.doubles),
        sub: [`owner repeats ${c.ownerRepeats}`, `prevented ${c.prevented}`],
        tone: 'value',
      };
    }
    case 'leadAlertReach': {
      const l = measures.leadAlertReach;
      if (l.status !== 'ok') break;
      // The denominator exactly as sent: never recomputed from the parts (SA B-1 note 3).
      return {
        main: rateText(l),
        sub: [ofLine(l), `counted apart: filed ${l.filed}, skipped ${l.legitimateSkips}, not an enquiry ${l.notAnEnquiry}`],
        tone: l.rate === null ? 'muted' : 'value',
      };
    }
    case 'itemsShown': {
      const s = measures.itemsShown;
      if (s.status !== 'ok') break;
      return { main: `Needs you ${s.needsYou}`, sub: [`Held ${s.held}`], tone: 'value' };
    }
  }
  return { main: LEARNING_LOOP_COPY.notMeasured, sub: [], tone: 'muted' };
}

/** Per-type, per-reason, per-job and miss detail of one week, as plain lines (B2-R7). */
function detailLines(measures: WeekMeasures): string[] {
  const lines: string[] = [];

  const byType = new Map<string, { clean?: RateLine; edit?: RateLine }>();
  if (measures.cleanApproval.status === 'ok') {
    for (const t of measures.cleanApproval.perType) byType.set(t.type, { ...byType.get(t.type), clean: t });
  }
  if (measures.editRate.status === 'ok') {
    for (const t of measures.editRate.perType) byType.set(t.type, { ...byType.get(t.type), edit: t });
  }
  for (const [type, { clean, edit }] of [...byType].sort(([a], [b]) => a.localeCompare(b))) {
    const parts: string[] = [];
    if (clean) parts.push(`clean approval ${ofLine(clean)} (${rateText(clean)})`);
    if (edit) parts.push(`edited ${ofLine(edit)} (${rateText(edit)})`);
    lines.push(`${type}: ${parts.join(', ')}`);
  }

  if (measures.holdPrecision.status === 'ok') {
    for (const r of measures.holdPrecision.byReason) {
      lines.push(`Hold reason ${r.reason}: released unchanged ${ofLine(r)} (${rateText(r)})`);
    }
  }
  if (measures.doubleContact.status === 'ok') {
    for (const j of measures.doubleContact.byJob) {
      lines.push(`Job ${j.jobId}: double contact ${j.doubles}, owner repeats ${j.ownerRepeats}, prevented ${j.prevented}`);
    }
  }
  if (measures.leadAlertReach.status === 'ok') {
    const misses = Object.entries(measures.leadAlertReach.misses).filter(([, n]) => n > 0);
    if (misses.length > 0) lines.push(`Lead alert misses: ${misses.map(([reason, n]) => `${reason} ${n}`).join(', ')}`);
    if (measures.leadAlertReach.unclassifiedRecords > 0) {
      lines.push(`Lead alert records with an unknown reason: ${measures.leadAlertReach.unclassifiedRecords}`);
    }
  }
  return lines;
}

function countedSinceLine(key: MeasureKey, measures: LearningLoopPayload['measures']): string {
  switch (key) {
    case 'dismissals': {
      const since = measures.dismissals.countedSince;
      return `advisor ${sinceText(since.advisor)}, Needs you ${sinceText(since.needsYou)}, held ${sinceText(since.held)}`;
    }
    case 'leadAlertReach': {
      const base = sinceText(measures.leadAlertReach.countedSince);
      const cutoff = measures.leadAlertReach.archiveCutoff;
      return cutoff === null ? base : `${base}; weeks before the audit archive cutoff (${formatUtc(cutoff)}) are not measured`;
    }
    default:
      return sinceText(measures[key].countedSince);
  }
}

// ── parts, declared at module level (never inside a render, SA F1) ───────────

const TONE_CLASS: Record<CellLines['tone'], string> = {
  value: 'text-slate-100',
  muted: 'text-slate-400',
  error: 'text-rose-300',
};

function WeekRow({ week, testId }: { week: LearningLoopWeek; testId: string }) {
  return (
    <tr data-testid={testId}>
      <td className={cn(ADMIN_TD, 'whitespace-nowrap text-slate-300')} data-testid="learning-loop-week-label">
        {week.label}
      </td>
      {MEASURE_ORDER.map((key) => {
        const lines = cellLines(key, week.measures);
        return (
          <td key={key} className={ADMIN_TD} data-testid={`learning-loop-cell-${key}`}>
            <span className={cn('block whitespace-nowrap', TONE_CLASS[lines.tone])}>{lines.main}</span>
            {lines.sub.map((line) => (
              <span key={line} className="block whitespace-nowrap text-xs text-slate-400">
                {line}
              </span>
            ))}
          </td>
        );
      })}
    </tr>
  );
}

interface RangeControlProps {
  range: LearningLoopRange;
  onChange: (next: LearningLoopRange) => void;
}

/**
 * Last 4 / 8 / 12 weeks, or one From date (workplan §3.3: not `DatePresets`,
 * whose day presets would ask the route for windows it refuses). Same button
 * shape and the "label row, then control" layout (L-4a). The buttons sit in a
 * plain row, not a `role="group"`: the drawer's labelled groups are exactly its
 * sections (D-20, L-12e), and each button names its own range. "Show from this
 * date" is an action, not a toggle, so it carries no `aria-pressed`.
 */
function RangeControl({ range, onChange }: RangeControlProps) {
  const fromId = useId();
  const [draft, setDraft] = useState(range.kind === 'from' ? range.from : '');
  // Today in UTC: the route refuses a From date after it.
  const today = new Date().toISOString().slice(0, 10);
  // Validity only (QA B-2 bug 1, TL ruling after CR-B2-1): a button that turns
  // disabled as it is pressed drops focus; a re-press just reads again, and
  // readSeq drops any stale reply.
  const canApply = draft !== '' && draft <= today;

  const buttonClass = (pressed: boolean) =>
    cn(
      'rounded-md px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-60',
      // Slate, not the filter bar's purple: the drawer holds no decorative colour (BD-11, L-9).
      pressed ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800'
    );

  return (
    <div className="flex flex-wrap items-start gap-3" data-testid="learning-loop-range">
      <div>
        <span className={ADMIN_FIELD_LABEL}>{LEARNING_LOOP_COPY.rangeLabel}</span>
        <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900/50 p-0.5">
          {WEEK_CHOICES.map((weeks) => {
            const pressed = range.kind === 'weeks' && range.weeks === weeks;
            return (
              <button
                key={weeks}
                type="button"
                data-testid={`learning-loop-weeks-${weeks}`}
                aria-pressed={pressed}
                onClick={() => {
                  if (!pressed) onChange({ kind: 'weeks', weeks });
                }}
                className={buttonClass(pressed)}
              >
                Last {weeks} weeks
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <label htmlFor={fromId} className={ADMIN_FIELD_LABEL}>
          {LEARNING_LOOP_COPY.fromLabel}
        </label>
        <input
          id={fromId}
          type="date"
          data-testid="learning-loop-from-input"
          value={draft}
          max={today}
          onChange={(event) => setDraft(event.target.value)}
          className={cn(ADMIN_FIELD_CONTROL, 'w-40')}
        />
      </div>
      <div>
        <AdminFieldSpacer />
        <button
          type="button"
          data-testid="learning-loop-from-apply"
          disabled={!canApply}
          onClick={() => onChange({ kind: 'from', from: draft })}
          className={ADMIN_BUTTON}
        >
          {LEARNING_LOOP_COPY.fromApply}
        </button>
      </div>
    </div>
  );
}

// ── the section ──────────────────────────────────────────────────────────────

interface Props {
  accountId: string;
  /** True while the panel's fold is open; the first opening sends the first read. */
  isOpen: boolean;
}

export function LearningLoopMeasuresSection({ accountId, isOpen }: Props) {
  const [range, setRange] = useState<LearningLoopRange>({ kind: 'weeks', weeks: DEFAULT_WEEKS });
  const [load, setLoad] = useState<Load>({ state: 'idle' });
  const readSeq = useRef(0);

  const read = useCallback(
    async (next: LearningLoopRange) => {
      readSeq.current += 1;
      const seq = readSeq.current;
      setLoad({ state: 'loading' });
      try {
        const response = await fetch(learningLoopUrl(accountId, next), { cache: 'no-store' });
        const result = await readAdminResponse<LearningLoopPayload>(response, {
          what: LEARNING_LOOP_COPY.what,
          sessionEndedCopy: true,
        });
        if (seq !== readSeq.current) return;
        if (result.ok) setLoad({ state: 'ok', data: result.data });
        else setLoad({ state: 'error', message: LEARNING_LOOP_ERROR_COPY[result.message] ?? result.message });
      } catch {
        if (seq === readSeq.current) setLoad({ state: 'error', message: ADMIN_NETWORK_ERROR });
      }
    },
    [accountId]
  );

  // The first opening reads; closing and re-opening does not.
  useEffect(() => {
    if (isOpen && load.state === 'idle') void read(range);
  }, [isOpen, load.state, read, range]);

  const changeRange = (next: LearningLoopRange) => {
    setRange(next);
    void read(next);
  };

  const data = load.state === 'ok' ? load.data : null;
  const failed = data ? MEASURE_ORDER.filter((key) => data.measures[key].status === 'error') : [];
  const allWeeks = data ? [...data.weeks, ...(data.thisWeekSoFar ? [data.thisWeekSoFar] : [])] : [];
  const detailItems = allWeeks.flatMap((week) => {
    const lines = detailLines(week.measures);
    if (lines.length === 0) return [];
    return [
      <li key={week.start} data-testid="learning-loop-detail-week" className="space-y-0.5">
        <span className="block text-slate-300">{week.label}</span>
        {lines.map((line) => (
          <span key={line} className="block text-xs text-slate-400">
            {line}
          </span>
        ))}
      </li>,
    ];
  });

  return (
    <div data-testid="learning-loop-section" className="space-y-3">
      <p data-testid="learning-loop-note" className="text-xs text-slate-400">
        {LEARNING_LOOP_COPY.note}
      </p>

      {/* Never disabled during a read (SA CR-B2-1): a focused button that turns
          disabled drops focus to the page body; readSeq drops stale replies. */}
      <RangeControl range={range} onChange={changeRange} />

      {load.state === 'loading' && <AdminLoading what={LEARNING_LOOP_COPY.what} />}

      {load.state === 'error' && (
        <AdminError message={load.message} testId="learning-loop-error" onRetry={() => void read(range)} />
      )}

      {data && allWeeks.length === 0 && <AdminEmpty message={LEARNING_LOOP_COPY.empty} testId="learning-loop-empty" />}

      {data && allWeeks.length > 0 && (
        <>
          {failed.length > 0 && (
            <AdminNotice testId="learning-loop-measure-errors">
              {LEARNING_LOOP_COPY.measureErrors.replace('{names}', failed.map((key) => MEASURE_LABEL[key]).join(', '))}
            </AdminNotice>
          )}

          <div className={ADMIN_TABLE_WRAP}>
            <table data-testid="learning-loop-table" className={ADMIN_TABLE}>
              <thead className={ADMIN_THEAD}>
                <tr>
                  <th scope="col" className={ADMIN_TH}>
                    {LEARNING_LOOP_COPY.weekColumn}
                  </th>
                  {MEASURE_ORDER.map((key) => (
                    <th key={key} scope="col" className={cn(ADMIN_TH, 'whitespace-nowrap')}>
                      {MEASURE_LABEL[key]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={ADMIN_TBODY}>
                {data.weeks.map((week) => (
                  <WeekRow key={week.start} week={week} testId="learning-loop-week" />
                ))}
              </tbody>
              {/* This week so far, apart from the complete weeks (B2-R5). */}
              {data.thisWeekSoFar && (
                <tbody data-testid="learning-loop-this-week-group" className="border-t-2 border-slate-600">
                  <WeekRow week={data.thisWeekSoFar} testId="learning-loop-this-week" />
                </tbody>
              )}
            </table>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300">{LEARNING_LOOP_COPY.detailHeading}</p>
            {detailItems.length === 0 ? (
              <p data-testid="learning-loop-no-detail" className="text-xs text-slate-400">
                {LEARNING_LOOP_COPY.noDetail}
              </p>
            ) : (
              <ShowMoreList testId="learning-loop-detail-more" listClassName="space-y-2 text-sm" items={detailItems} />
            )}
          </div>

          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-300">{LEARNING_LOOP_COPY.countedSinceHeading}</p>
            <ul data-testid="learning-loop-counted-since" className="space-y-0.5 text-xs text-slate-400">
              {MEASURE_ORDER.map((key) => (
                <li key={key} data-testid={`learning-loop-since-${key}`}>
                  <span className="text-slate-300">{MEASURE_LABEL[key]}</span>: {countedSinceLine(key, data.measures)}
                  {data.measures[key].status === 'error' && (
                    <span className="text-rose-300"> ({LEARNING_LOOP_COPY.readFailed})</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

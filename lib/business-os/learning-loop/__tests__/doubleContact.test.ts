/**
 * Double contact (B2 measure 5): pairs keyed on (user_id, job_id, entity_id)
 * (SA WR-5), owner repeats apart, doubles prevented apart.
 */

import type { MeasuredInterval } from '@/lib/business-os/jobs/minInterval';
import {
  computeDoubleContact,
  isMessage,
  maxIntervalHours,
  onceEntitiesFrom,
  type DecisionFacts,
} from '../doubleContact';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const INTERVALS: Record<string, MeasuredInterval> = {
  invoice_chase: { kind: 'hours', hours: 40 },
  client_rebook: { kind: 'hours', hours: 168 },
  booking_reminder: { kind: 'once_per_entity' },
  invoice_delivery: { kind: 'excluded' },
};

const WEEK = [{ start: '2026-12-07T00:00:00.000Z', end: '2026-12-14T00:00:00.000Z' }];

let next = 0;
function row(over: Partial<DecisionFacts>): DecisionFacts {
  next += 1;
  return {
    id: `d${String(next).padStart(4, '0')}`,
    user_id: A,
    created_at: '2026-12-08T10:00:00.000Z',
    job_id: 'invoice_chase',
    entity_id: 'inv-1',
    decision: 'pass',
    send_failed_at: null,
    reasons: [],
    ...over,
  };
}

const counts = (result: ReturnType<typeof computeDoubleContact>) => {
  const { doubles, ownerRepeats, prevented } = result[0];
  return { doubles, ownerRepeats, prevented };
};

describe('computeDoubleContact', () => {
  it('two automatic messages inside the interval count 1', () => {
    const result = computeDoubleContact(
      [row({ created_at: '2026-12-08T10:00:00.000Z' }), row({ created_at: '2026-12-09T10:00:00.000Z' })],
      INTERVALS,
      WEEK
    );
    expect(counts(result)).toEqual({ doubles: 1, ownerRepeats: 0, prevented: 0 });
    expect(result[0].byJob).toEqual({ invoice_chase: { doubles: 1, ownerRepeats: 0, prevented: 0 } });
  });

  it('outside the interval is not a pair', () => {
    const result = computeDoubleContact(
      [row({ created_at: '2026-12-07T10:00:00.000Z' }), row({ created_at: '2026-12-09T10:00:00.000Z' })],
      INTERVALS,
      WEEK
    );
    expect(counts(result).doubles).toBe(0);
  });

  it('WR-5: the same job and entity under two accounts inside the interval counts 0', () => {
    const result = computeDoubleContact(
      [
        row({ user_id: A, created_at: '2026-12-08T10:00:00.000Z' }),
        row({ user_id: B, created_at: '2026-12-08T11:00:00.000Z' }),
      ],
      INTERVALS,
      WEEK
    );
    expect(counts(result)).toEqual({ doubles: 0, ownerRepeats: 0, prevented: 0 });
  });

  it('an owner press after an automatic send is an owner repeat only', () => {
    const result = computeDoubleContact(
      [row({ created_at: '2026-12-08T10:00:00.000Z' }), row({ decision: 'owner', created_at: '2026-12-08T12:00:00.000Z' })],
      INTERVALS,
      WEEK
    );
    expect(counts(result)).toEqual({ doubles: 0, ownerRepeats: 1, prevented: 0 });
  });

  it('an automatic send after an owner press inside the interval is a double; owner after owner is nothing', () => {
    expect(
      counts(
        computeDoubleContact(
          [row({ decision: 'owner', created_at: '2026-12-08T10:00:00.000Z' }), row({ created_at: '2026-12-08T12:00:00.000Z' })],
          INTERVALS,
          WEEK
        )
      )
    ).toEqual({ doubles: 1, ownerRepeats: 0, prevented: 0 });
    expect(
      counts(
        computeDoubleContact(
          [
            row({ decision: 'owner', created_at: '2026-12-08T10:00:00.000Z' }),
            row({ decision: 'owner', created_at: '2026-12-08T12:00:00.000Z' }),
          ],
          INTERVALS,
          WEEK
        )
      )
    ).toEqual({ doubles: 0, ownerRepeats: 0, prevented: 0 });
  });

  it('a row whose send definitely failed is not a message', () => {
    const result = computeDoubleContact(
      [
        row({ created_at: '2026-12-08T10:00:00.000Z', send_failed_at: '2026-12-08T10:00:05.000Z' }),
        row({ created_at: '2026-12-08T12:00:00.000Z' }),
      ],
      INTERVALS,
      WEEK
    );
    expect(counts(result).doubles).toBe(0);
  });

  it('excluded jobs and jobs with no interval are ignored', () => {
    const result = computeDoubleContact(
      [
        row({ job_id: 'invoice_delivery', created_at: '2026-12-08T10:00:00.000Z' }),
        row({ job_id: 'invoice_delivery', created_at: '2026-12-08T10:05:00.000Z' }),
        row({ job_id: 'mystery_job', created_at: '2026-12-08T10:00:00.000Z' }),
        row({ job_id: 'mystery_job', created_at: '2026-12-08T10:05:00.000Z' }),
      ],
      INTERVALS,
      WEEK
    );
    expect(counts(result)).toEqual({ doubles: 0, ownerRepeats: 0, prevented: 0 });
  });

  it('once per entity: an earlier message before the window (the lookback) still makes a pair in the window', () => {
    const result = computeDoubleContact(
      [
        row({ job_id: 'booking_reminder', entity_id: 'bk-1', created_at: '2026-10-01T09:00:00.000Z' }),
        row({ job_id: 'booking_reminder', entity_id: 'bk-1', created_at: '2026-12-08T09:00:00.000Z' }),
      ],
      INTERVALS,
      WEEK
    );
    expect(counts(result).doubles).toBe(1);
  });

  it('`refuse duplicate_within` rows are doubles prevented; other refusals are not', () => {
    const result = computeDoubleContact(
      [
        row({ decision: 'refuse', reasons: ['duplicate_within:invoice_chase'] }),
        row({ decision: 'refuse', reasons: ['owned_by:chaser:x'] }),
      ],
      INTERVALS,
      WEEK
    );
    expect(counts(result)).toEqual({ doubles: 0, ownerRepeats: 0, prevented: 1 });
  });

  it('a pair belongs to the week of its later message, and a row read twice counts once', () => {
    const buckets = [
      { start: '2026-11-30T00:00:00.000Z', end: '2026-12-07T00:00:00.000Z' },
      { start: '2026-12-07T00:00:00.000Z', end: '2026-12-14T00:00:00.000Z' },
    ];
    const first = row({ created_at: '2026-12-06T20:00:00.000Z' });
    const second = row({ created_at: '2026-12-07T08:00:00+00:00' });
    const result = computeDoubleContact([first, second, { ...second }], INTERVALS, buckets);
    expect(result.map(b => b.doubles)).toEqual([0, 1]);
  });
});

describe('helpers', () => {
  it('isMessage: pass and owner that did not fail', () => {
    expect(isMessage({ decision: 'pass', send_failed_at: null })).toBe(true);
    expect(isMessage({ decision: 'owner', send_failed_at: null })).toBe(true);
    expect(isMessage({ decision: 'hold', send_failed_at: null })).toBe(false);
    expect(isMessage({ decision: 'pass', send_failed_at: '2026-12-08T00:00:00Z' })).toBe(false);
  });

  it('maxIntervalHours is the largest hours interval', () => {
    expect(maxIntervalHours(INTERVALS)).toBe(168);
    expect(maxIntervalHours({})).toBe(0);
  });

  it('onceEntitiesFrom lists the once-per-entity entities of messages in the window', () => {
    const map = onceEntitiesFrom(
      [
        row({ job_id: 'booking_reminder', entity_id: 'bk-1', created_at: '2026-12-08T09:00:00.000Z' }),
        row({ job_id: 'booking_reminder', entity_id: 'bk-1', created_at: '2026-12-08T10:00:00.000Z' }),
        row({ job_id: 'booking_reminder', entity_id: 'bk-old', created_at: '2026-11-01T10:00:00.000Z' }),
        row({ job_id: 'invoice_chase', entity_id: 'inv-9', created_at: '2026-12-08T10:00:00.000Z' }),
      ],
      INTERVALS,
      '2026-12-07T00:00:00.000Z'
    );
    expect([...map]).toEqual([['booking_reminder', ['bk-1']]]);
  });
});

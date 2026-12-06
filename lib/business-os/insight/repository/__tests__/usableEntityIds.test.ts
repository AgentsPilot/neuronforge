/**
 * A non-UUID id must not take the whole insight down with it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BUG THIS PINS
 *
 * `insights.affected_entity_ids` is `uuid[]` in the live database. PostgREST
 * rejects an entire insert containing one non-UUID member with 22P02, and the
 * repository destructures that error away — so a detector reported success
 * while saving nothing.
 *
 * Two detectors did exactly that for three months. `ops_peak_unutilized`
 * passed `day-hour` strings such as `3-14`; `conv_source_underperform` passed
 * lead-source names. Verified against production on 2026-12-03: ZERO rows
 * each, ever, since 2026-09-14. Both were built, registered and silently dead,
 * and nothing in the product or the logs said so.
 *
 * Both now declare `affectedEntityType` with no ids, which is the supported
 * shape for a finding about the business. This guard is for the next one.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { usableEntityIds } from '../InsightRepository';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const CONTEXT = { detectorId: 'ops_peak_unutilized', entityType: 'time_slot' };
const UUID_A = '08456106-aa50-4810-b12c-7ca84102da31';
const UUID_B = '9459b49b-9374-4329-9ed2-fb0adcbc3aab';

describe('usableEntityIds', () => {
  it('passes real uuids through untouched', () => {
    expect(usableEntityIds([UUID_A, UUID_B], CONTEXT)).toEqual([UUID_A, UUID_B]);
  });

  it('drops the day-hour strings that killed ops_peak_unutilized', () => {
    expect(usableEntityIds(['3-14', '5-9'], CONTEXT)).toBeUndefined();
  });

  it('drops the lead-source names that killed conv_source_underperform', () => {
    expect(usableEntityIds(['website_form', 'quote_request'], CONTEXT)).toBeUndefined();
  });

  it('keeps the good ones and drops the rest, so the row still carries what it can', () => {
    expect(usableEntityIds([UUID_A, '3-14', UUID_B], CONTEXT)).toEqual([UUID_A, UUID_B]);
  });

  it('returns undefined rather than an empty array, so the column is left null', () => {
    /* An empty array is a claim that nothing is affected. Absent is the truth. */
    expect(usableEntityIds([], CONTEXT)).toBeUndefined();
    expect(usableEntityIds(null, CONTEXT)).toBeUndefined();
    expect(usableEntityIds(undefined, CONTEXT)).toBeUndefined();
  });

  it('tolerates surrounding whitespace, which Postgres would too', () => {
    expect(usableEntityIds([` ${UUID_A} `], CONTEXT)).toEqual([` ${UUID_A} `]);
  });

  it('accepts either case, since uuid is case-insensitive', () => {
    expect(usableEntityIds([UUID_A.toUpperCase()], CONTEXT)).toEqual([UUID_A.toUpperCase()]);
  });

  it('drops a value that is nearly a uuid but not one', () => {
    expect(usableEntityIds(['08456106-aa50-4810-b12c-7ca84102da3', 'not-a-uuid'], CONTEXT)).toBeUndefined();
  });
});

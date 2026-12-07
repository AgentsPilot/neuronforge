/**
 * The release smoke's judges (R10 SM-1: R10-SA2..SA5, AC-4, AC-4a, AC-5).
 * Pure: each takes an HTTP outcome value, no network.
 */

import { judgeHealth, judgePage, judgeRefusal, judgeVersion, transportReason } from '../checks';
import { BOOKING_PAGE_MARKER, PAGE_CHECKS } from '../constants';
import type { HttpOutcome } from '../http';

type ResponseOutcome = Extract<HttpOutcome, { kind: 'response' }>;

const JSON_CT = 'application/json';
const HTML_CT = 'text/html; charset=utf-8';

function outcome(status: number, contentType: string, body: string | null): ResponseOutcome {
  return { kind: 'response', status, contentType, body };
}

function stampBody(data: Record<string, unknown>, success: unknown = true): string {
  return JSON.stringify({ success, data });
}

const GOOD_STAMP = { environment: 'staging', commit: 'da535b5', builtAt: '2026-12-06T07:00:00.000Z' };
const EXPECT = { expectShortSha: 'da535b5', expectEnv: 'staging' as const };

describe('judgeVersion (R10-SA5)', () => {
  it('proves the build when environment and the 7-character prefix match', () => {
    expect(judgeVersion(outcome(200, `${JSON_CT}; charset=utf-8`, stampBody(GOOD_STAMP)), EXPECT)).toEqual({
      proven: true,
      stamp: GOOD_STAMP,
    });
  });

  it('a wrong commit is not proven and names expected vs got', () => {
    const j = judgeVersion(outcome(200, JSON_CT, stampBody({ ...GOOD_STAMP, commit: 'abcdef0' })), EXPECT);
    expect(j).toMatchObject({ proven: false, reason: 'expected commit da535b5, got abcdef0' });
  });

  it('AC-3: a wrong environment is not proven', () => {
    const j = judgeVersion(outcome(200, JSON_CT, stampBody(GOOD_STAMP)), { ...EXPECT, expectEnv: 'production' });
    expect(j).toMatchObject({ proven: false, reason: 'expected environment production, got staging' });
  });

  it('a stamp with no commit is not proven', () => {
    const j = judgeVersion(outcome(200, JSON_CT, stampBody({ ...GOOD_STAMP, commit: null })), EXPECT);
    expect(j).toMatchObject({ proven: false, reason: 'stamp has no commit' });
  });

  it.each([
    ['success is not true', outcome(200, JSON_CT, stampBody(GOOD_STAMP, false))],
    ['an extra field (the schema is strict)', outcome(200, JSON_CT, stampBody({ ...GOOD_STAMP, extra: 1 }))],
    ['a long commit', outcome(200, JSON_CT, stampBody({ ...GOOD_STAMP, commit: 'da535b53fda9' }))],
    ['malformed JSON', outcome(200, JSON_CT, '{not json')],
  ])('%s is not proven', (_label, o) => {
    expect(judgeVersion(o, EXPECT)).toMatchObject({ proven: false, stamp: null });
  });

  it('a non-JSON answer is not proven (an SSO wall answers HTML)', () => {
    expect(judgeVersion(outcome(200, HTML_CT, '<html></html>'), EXPECT)).toMatchObject({
      proven: false,
      reason: 'the answer is not JSON',
    });
  });

  it('a 3xx is not proven, with a "redirected" reason', () => {
    expect(judgeVersion(outcome(307, '', null), EXPECT)).toMatchObject({
      proven: false,
      reason: expect.stringMatching(/redirected/),
    });
  });

  it('a non-200 is not proven', () => {
    expect(judgeVersion(outcome(500, JSON_CT, stampBody(GOOD_STAMP)), EXPECT)).toMatchObject({
      proven: false,
      reason: 'status 500, expected 200',
    });
  });
});

describe('judgeHealth (SM-FR9)', () => {
  const ok = JSON.stringify({ success: true, data: { status: 'ok', database: 'ok' } });

  it('passes on 200 with status and database ok', () => {
    expect(judgeHealth(outcome(200, JSON_CT, ok))).toEqual({ pass: true });
  });

  it('AC-5: fails on 503', () => {
    const down = JSON.stringify({ success: false, error: 'Database unreachable' });
    expect(judgeHealth(outcome(503, JSON_CT, down))).toEqual({ pass: false, reason: 'status 503, expected 200' });
  });

  it('fails on a 200 that does not report database ok', () => {
    const body = JSON.stringify({ success: true, data: { status: 'ok', database: 'down' } });
    expect(judgeHealth(outcome(200, JSON_CT, body)).pass).toBe(false);
  });

  it('fails on a 3xx', () => {
    expect(judgeHealth(outcome(302, '', null))).toMatchObject({ pass: false, reason: expect.stringMatching(/redirected/) });
  });
});

describe('judgePage (R10-SA2)', () => {
  it.each(PAGE_CHECKS.map((p) => [p.id, p.marker] as const))('%s passes with its marker', (_id, marker) => {
    expect(judgePage(outcome(200, HTML_CT, `<html>…${marker}…</html>`), marker)).toEqual({ pass: true });
  });

  const ALL_MARKERS = [...PAGE_CHECKS.map((p) => [p.id, p.marker] as const), ['P-4', BOOKING_PAGE_MARKER] as const];

  it.each(ALL_MARKERS)('%s fails without its marker, naming it quoted', (_id, marker) => {
    const verdict = judgePage(outcome(200, HTML_CT, '<html><title>NeuronForge</title></html>'), marker);
    expect(verdict).toEqual({ pass: false, reason: `marker not found: '${marker}'` });
    // SM-1 QA E-4: P-4's marker ends in a space, so an unquoted reason ended in invisible whitespace.
    expect(verdict.pass ? '' : verdict.reason).not.toMatch(/\s$/);
  });

  it('P-4: an unknown business code answers 200 but fails on the marker', () => {
    const unknown = '<html><title>Book an Appointment</title></html>';
    expect(judgePage(outcome(200, HTML_CT, unknown), BOOKING_PAGE_MARKER).pass).toBe(false);
    const resolved = '<html><title>Book with Some Business</title></html>';
    expect(judgePage(outcome(200, HTML_CT, resolved), BOOKING_PAGE_MARKER).pass).toBe(true);
  });

  it('fails when the answer is not HTML', () => {
    expect(judgePage(outcome(200, JSON_CT, '"AI Workforce"'), 'AI Workforce')).toEqual({
      pass: false,
      reason: 'the answer is not HTML',
    });
  });

  it('AC-4a: a 3xx fails', () => {
    expect(judgePage(outcome(308, HTML_CT, null), 'AI Workforce')).toMatchObject({
      pass: false,
      reason: expect.stringMatching(/^status 308: redirected/),
    });
  });

  it('fails on 404 and on any 5xx', () => {
    expect(judgePage(outcome(404, HTML_CT, 'AI Workforce'), 'AI Workforce').pass).toBe(false);
    expect(judgePage(outcome(502, HTML_CT, 'AI Workforce'), 'AI Workforce').pass).toBe(false);
  });
});

describe('transportReason (R10-SA6)', () => {
  it('names a timeout with the 15 s budget, and a connection failure without detail', () => {
    expect(transportReason('timeout', 15_000)).toBe('timeout after 15 s');
    expect(transportReason('network', 15_000)).toBe('no connection (DNS, TLS or connection refused)');
  });
});

describe('judgeRefusal (R10-SA3)', () => {
  it.each([401, 403])('passes on %i with JSON', (status) => {
    expect(judgeRefusal(outcome(status, `${JSON_CT}; charset=utf-8`, null))).toEqual({ pass: true });
  });

  it('AC-4: a 200 is a CRITICAL fail naming possible data exposure', () => {
    expect(judgeRefusal(outcome(200, JSON_CT, null))).toEqual({
      pass: false,
      reason: 'CRITICAL: answered 200 to an anonymous call (possible data exposure)',
      critical: true,
    });
  });

  it('AC-4: a 401 with an HTML body fails (not the app gate)', () => {
    expect(judgeRefusal(outcome(401, HTML_CT, null))).toEqual({
      pass: false,
      reason: "status 401, but not JSON: not the app's own gate",
    });
  });

  it('AC-4a: a 3xx fails, and is not critical', () => {
    const v = judgeRefusal(outcome(302, '', null));
    expect(v).toMatchObject({ pass: false, reason: expect.stringMatching(/redirected/) });
    expect(v).not.toHaveProperty('critical');
  });

  it('fails on 404 and on a 5xx', () => {
    expect(judgeRefusal(outcome(404, JSON_CT, null))).toEqual({ pass: false, reason: 'status 404, expected 401 or 403' });
    expect(judgeRefusal(outcome(500, JSON_CT, null)).pass).toBe(false);
  });
});

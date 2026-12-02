/**
 * Issue reporting slice 1.3b: the shared invisible code point table (workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §10, §14.4; SA RC-10, Q6).
 *
 * Pure. Every range of §14.4 is pinned, the predicate and the marker read the
 * same table, and the module holds no regex and no backslash (lib/ is scanned
 * by Tailwind).
 *
 * No backslash escape appears in this file: code points are built with
 * String.fromCodePoint.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES,
  hasIssueReportInvisibleCodePoint,
  isIssueReportInvisibleCodePoint,
  issueReportCodePointMarker,
  markIssueReportInvisibleCodePoints,
} from '@/lib/business-os/issue-reports/issueReportInvisibleCodePoints';

const cp = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

describe('the table (§14.4)', () => {
  it('holds exactly the §14.4 ranges, ascending and not overlapping', () => {
    expect(ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES).toEqual([
      [0x0080, 0x009f],
      [0x061c, 0x061c],
      [0x200b, 0x200d],
      [0x200e, 0x200f],
      [0x2028, 0x2029],
      [0x202a, 0x202e],
      [0x2060, 0x2060],
      [0x2066, 0x2069],
      [0xfeff, 0xfeff],
    ]);
    let previous = -1;
    for (const [first, last] of ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES) {
      expect(first).toBeGreaterThan(previous);
      expect(last).toBeGreaterThanOrEqual(first);
      previous = last;
    }
  });

  it('every code point of every range is in, and each neighbour outside is out', () => {
    for (const [first, last] of ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES) {
      for (let codePoint = first; codePoint <= last; codePoint += 1) {
        expect([codePoint, isIssueReportInvisibleCodePoint(codePoint)]).toEqual([codePoint, true]);
      }
    }
    for (const codePoint of [0x00, 0x1f, 0x7f, 0xa0, 0x61b, 0x61d, 0x200a, 0x2010, 0x2027, 0x202f, 0x205f, 0x2061, 0x2065, 0x206a, 0xfefe, 0xff00, 0x1f600]) {
      expect([codePoint, isIssueReportInvisibleCodePoint(codePoint)]).toEqual([codePoint, false]);
    }
  });
});

describe('hasIssueReportInvisibleCodePoint (the route predicate)', () => {
  it('finds one at any position, and passes ordinary paths, Hebrew and astral text', () => {
    expect(hasIssueReportInvisibleCodePoint('')).toBe(false);
    expect(hasIssueReportInvisibleCodePoint('/business-os/crm/contacts/:id')).toBe(false);
    expect(hasIssueReportInvisibleCodePoint(`/${cp(0x05d0, 0x05d1)}/${cp(0x1f600)}`)).toBe(false);
    expect(hasIssueReportInvisibleCodePoint(`${cp(0x202e)}/x`)).toBe(true);
    expect(hasIssueReportInvisibleCodePoint(`/x${cp(0x85)}y`)).toBe(true);
    expect(hasIssueReportInvisibleCodePoint(`/x${cp(0xfeff)}`)).toBe(true);
  });
});

describe('markIssueReportInvisibleCodePoints (the email encoder, E-3)', () => {
  it('replaces each with its upper-case [U+XXXX] marker and keeps everything else', () => {
    const page = `/a${cp(0x85)}b${cp(0x9b)}c${cp(0x2028)}d${cp(0x2029)}e${cp(0x202e)}f${cp(0x2066)}g${cp(0xfeff)}h`;
    expect(markIssueReportInvisibleCodePoints(page)).toBe(
      '/a[U+0085]b[U+009B]c[U+2028]d[U+2029]e[U+202E]f[U+2066]g[U+FEFF]h',
    );
    expect(markIssueReportInvisibleCodePoints('/business-os/crm')).toBe('/business-os/crm');
    expect(markIssueReportInvisibleCodePoints(`/${cp(0x05d0)}${cp(0x1f600)}`)).toBe(`/${cp(0x05d0)}${cp(0x1f600)}`);
  });

  it('the output holds no code point of the table', () => {
    let all = '';
    for (const [first, last] of ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES) {
      for (let codePoint = first; codePoint <= last; codePoint += 1) all += cp(codePoint);
    }
    expect(hasIssueReportInvisibleCodePoint(markIssueReportInvisibleCodePoints(all))).toBe(false);
  });

  it('the marker pads to four digits', () => {
    expect(issueReportCodePointMarker(0x85)).toBe('[U+0085]');
    expect(issueReportCodePointMarker(0xfeff)).toBe('[U+FEFF]');
  });
});

describe('the module source', () => {
  const source = readFileSync(join(__dirname, '..', 'issueReportInvisibleCodePoints.ts'), 'utf8');

  it('has no import, no regex and no backslash (Tailwind scans lib/)', () => {
    expect(source).not.toMatch(/^import /m);
    expect(source.includes(String.fromCharCode(92))).toBe(false);
    expect(source).not.toContain('RegExp');
    expect(source).not.toMatch(/[.](replace|match|test)[(]/);
  });
});

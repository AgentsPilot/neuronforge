/**
 * Issue reporting slice 1.2b: the fixed area route map (workplan §5, SA Q4
 * option A; requirement SR-7). U-11.
 *
 * Pure: no database, no network. The one file read is the map's own source.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { ISSUE_REPORT_AREA_BY_SEGMENT, issueReportAreaOf } from '@/lib/business-os/issue-reports/issueReportArea';
import { ISSUE_REPORT_AREA_PATTERN } from '@/lib/business-os/issue-reports/issueReportModel';

/** DEVELOPMENT_LIFECYCLE §8.3: the decided `area:*` labels, without the prefix. */
const LIFECYCLE_AREA_LABELS = ['crm', 'scheduling', 'payments', 'insights', 'auth', 'plugins', 'admin'];

describe('issueReportAreaOf (U-11)', () => {
  it.each([
    ['/business-os/crm', 'crm'],
    ['/business-os/crm/', 'crm'],
    ['/business-os/crm/contacts/:id', 'crm'],
    ['/business-os/money', 'payments'],
    ['/business-os/money/invoices', 'payments'],
    ['/business-os/orders', 'payments'],
    ['/business-os/reports', 'insights'],
    ['/business-os/reports/', 'insights'],
  ])('%s gives %s', (page, area) => {
    expect(issueReportAreaOf(page)).toBe(area);
  });

  it.each([
    '/business-os',
    '/business-os/',
    '/business-os/settings',
    '/business-os/website',
    '/business-os/email-automation',
    '/business-os/upgrade-modal-demo',
    '/business-os/crmx',
    '/business-os/CRM',
    '/business-os-crm',
    '/BUSINESS-OS/crm',
    '/crm',
    '/',
    '',
    'business-os/crm',
    '//business-os/crm',
    '/business-os//crm',
    '/business-os/constructor',
    '/business-os/__proto__',
    '/business-os/toString',
    '/v2/business-os/crm',
  ])('%p gives no area', (page) => {
    expect(issueReportAreaOf(page)).toBeNull();
  });

  it('every map value matches the area CHECK pattern and is a decided lifecycle label (SR-7)', () => {
    const values = Object.values(ISSUE_REPORT_AREA_BY_SEGMENT);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) {
      expect([value, ISSUE_REPORT_AREA_PATTERN.test(value)]).toEqual([value, true]);
      expect(LIFECYCLE_AREA_LABELS).toContain(value);
    }
  });

  it('the map is exactly option A and frozen', () => {
    expect(ISSUE_REPORT_AREA_BY_SEGMENT).toEqual({ crm: 'crm', money: 'payments', orders: 'payments', reports: 'insights' });
    expect(Object.isFrozen(ISSUE_REPORT_AREA_BY_SEGMENT)).toBe(true);
  });

  it('the module imports nothing (client-safe) and holds no backslash', () => {
    const source = readFileSync(join(__dirname, '..', 'issueReportArea.ts'), 'utf8');
    const lines = source.split(String.fromCharCode(10));
    expect(lines.some((line) => line.trimStart().startsWith('import '))).toBe(false);
    expect(source.includes(String.fromCharCode(92))).toBe(false);
  });
});

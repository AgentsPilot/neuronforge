/**
 * Admin side SA CR-11 b (workplan §8 "Customer label"): every customer status
 * label id and every My reports string exists in en, he and es, and none holds
 * an em dash (requirement section 9, no em dash in user-facing copy).
 */

import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import { ISSUE_REPORT_CUSTOMER_STATUS_LABELS } from '@/lib/business-os/issue-reports/issueReportModel';

const DICTIONARIES: Array<[string, Record<string, string>]> = [
  ['en', en as unknown as Record<string, string>],
  ['he', he as unknown as Record<string, string>],
  ['es', es as unknown as Record<string, string>],
];

const MY_REPORTS_KEYS = [
  'issueReport.helpGroup',
  'issueReport.myReports.row',
  'issueReport.myReports.rowHint',
  'issueReport.myReports.title',
  'issueReport.myReports.intro',
  'issueReport.myReports.reference',
  'issueReport.myReports.date',
  'issueReport.myReports.wrote',
  'issueReport.myReports.status',
  'issueReport.myReports.footer',
  'issueReport.myReports.empty',
  'issueReport.myReports.loading',
  'issueReport.myReports.error',
  'issueReport.myReports.retry',
];

const EM_DASH = String.fromCharCode(0x2014);

describe.each(DICTIONARIES)('%s', (_lang, dictionary) => {
  it('has every customer status label, non-empty, with no em dash', () => {
    for (const label of ISSUE_REPORT_CUSTOMER_STATUS_LABELS) {
      const text = dictionary[`issueReport.status.${label}`];
      expect({ label, ok: typeof text === 'string' && text.trim() !== '' && !text.includes(EM_DASH) }).toEqual({ label, ok: true });
    }
  });

  it('has every My reports string, non-empty, with no em dash', () => {
    for (const key of MY_REPORTS_KEYS) {
      const text = dictionary[key];
      expect({ key, ok: typeof text === 'string' && text.trim() !== '' && !text.includes(EM_DASH) }).toEqual({ key, ok: true });
    }
  });
});

/**
 * SA RC-1 (admin side workplan B-2): the Issue reports page is a CLIENT page
 * that receives nothing from the server. The layout's `requireAdminPage` can
 * be skipped with a crafted router-state header; that is harmless only while
 * the page has no server props and makes no server fetch, so every read goes
 * through the gated /api/admin routes. This guard fails if that changes
 * without the page gaining `requireAdminPage()` itself.
 *
 * Also pinned: no file of the page writes the open report to the URL (SA
 * RC-7), and the drawer never renders owner text as HTML.
 */

import * as fs from 'fs';
import * as path from 'path';

const DIR = path.join(process.cwd(), 'app', 'admin', 'issue-reports');
const read = (rel: string) => fs.readFileSync(path.join(DIR, rel), 'utf8');
const files = [
  'page.tsx',
  'issueReportsFilters.ts',
  'issueReportsFormat.ts',
  'issueReportsTypes.ts',
  'components/IssueReportsTable.tsx',
  'components/IssueReportDetail.tsx',
  'components/IssueReportScreenshotCard.tsx',
];

describe('RC-1: a client page with nothing from the server', () => {
  const page = read('page.tsx');

  it("starts with 'use client'", () => {
    expect(page.trimStart().startsWith("'use client';")).toBe(true);
  });

  it('its default export takes no props and is not async', () => {
    expect(page).toMatch(/export default function AdminIssueReportsPage\(\)\s*\{/);
    expect(page).not.toMatch(/export default async/);
  });

  it('has no server-side data path: no generateMetadata, no server imports, no searchParams prop', () => {
    expect(page).not.toMatch(/generateMetadata|getServerSideProps|searchParams\s*[:}]/);
    for (const file of files) {
      const text = read(file);
      const code = text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/import type[^;]*;/g, '');
      expect({ file, serverOnly: /['"]server-only['"]|@\/lib\/repositories\/|supabaseServer|requireAdmin\b/.test(code) }).toEqual({
        file,
        serverOnly: false,
      });
    }
  });

  it('every request goes to the gated admin routes', () => {
    const urls = files.flatMap((file) => [...read(file).matchAll(/fetch\(\s*`([^`]*)`/g)].map((m) => m[1]));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url.startsWith('/api/admin/issue-reports')).toBe(true);
  });
});

describe('RC-7 and display safety', () => {
  it('no file writes the URL itself (the filter hook owns writes; the open report is never written)', () => {
    for (const file of files) expect(read(file)).not.toMatch(/history\.(push|replace)State|router\.(push|replace)/);
  });

  it('no owner text is rendered as HTML', () => {
    for (const file of files) expect(read(file)).not.toContain('dangerouslySetInnerHTML');
  });
});

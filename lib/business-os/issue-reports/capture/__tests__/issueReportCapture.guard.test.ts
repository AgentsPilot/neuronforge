/**
 * The capture code stays out of every first load and out of the drawer chunk
 * (user side workplan G.3, B-9; SA RC-6, Phase E condition 2; requirement
 * SG-16). Source scan, like lazyDialogs.guard.test.ts.
 */

import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
/** No backslash in this file (lib/ is scanned by Tailwind). */
const LF = String.fromCharCode(10);
const CAPTURE = 'lib/business-os/issue-reports/capture/issueReportCapture';
const LOADER = 'lib/business-os/issue-reports/capture/issueReportCaptureLoader.ts';
/** A value import of the capture module, single- or multi-line, matched over the whole file (SA 16, QA S-8). */
const VALUE_IMPORT = /^import(?![ ]+type[ ])[^;]*?from[ ]*['"]@[/]lib[/]business-os[/]issue-reports[/]capture[/]issueReportCapture['"]/m;

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/[.]tsx?$/.test(entry.name) && !/[.]test[.]tsx?$/.test(entry.name)) out.push(full);
    }
  };
  for (const dir of ['app', 'components', 'lib', 'hooks']) walk(path.join(ROOT, dir));
  return out;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');
const files = sourceFiles().map((file) => ({ file: rel(file), code: fs.readFileSync(file, 'utf8') }));

describe('issue report capture: lazy, and the only door to the library', () => {
  it('scans a real tree', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('only issueReportCapture.ts imports modern-screenshot', () => {
    const importers = files.filter(({ code }) => /from ['"]modern-screenshot['"]|import[(]['"]modern-screenshot['"][)]|require[(]['"]modern-screenshot['"][)]/.test(code));
    expect(importers.map(({ file }) => file)).toEqual([`${CAPTURE}.ts`]);
  });

  it('no file imports the capture module as a value; type imports are allowed', () => {
    const offenders = files.filter(({ code, file }) => {
      if (file === `${CAPTURE}.ts`) return false;
      // SA code review 16: matched over the whole file, so a multi-line import cannot slip past.
      // QA S-8: an import statement starts a line; a comment that says "imports" never matches.
      return VALUE_IMPORT.test(code);
    });
    expect(offenders.map(({ file }) => file)).toEqual([]);
  });

  it('the dynamic import lives in the loader only', () => {
    const dynamic = files.filter(({ code }) => code.includes("import('@/lib/business-os/issue-reports/capture/issueReportCapture')"));
    expect(dynamic.map(({ file }) => file)).toEqual([LOADER]);
  });

  it('the capture is started from click paths only (header button, drawer toggle and retake), never at module level', () => {
    const callers = files.filter(({ code, file }) => file !== LOADER && (code.includes('loadIssueReportCapture(') || code.includes('captureWithinTapBudget(')));
    expect(callers.map(({ file }) => file).sort()).toEqual([
      'components/business-os/BusinessOSHeader.tsx',
      'components/business-os/issue-report/IssueReportDrawer.tsx',
    ]);
    for (const { code } of callers) {
      for (const line of code.split(LF).filter((l) => l.includes('loadIssueReportCapture(') || l.includes('captureWithinTapBudget('))) {
        expect(line.startsWith(' ')).toBe(true);
      }
    }
  });

  it('lazyDialogs.tsx and the server never reach the library', () => {
    const lazy = files.find(({ file }) => file === 'components/business-os/lazyDialogs.tsx');
    expect(lazy?.code).not.toContain('modern-screenshot');
    expect(lazy?.code).not.toContain('issueReportCaptureLoader');
    const server = files.filter(({ code }) => code.includes("import 'server-only'") && code.includes('issueReportCapture'));
    expect(server).toEqual([]);
  });

  it('the dependency is pinned exactly (SA condition 1)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['modern-screenshot']).toBe('4.7.0');
  });
});

describe('the value-import check catches a multi-line import (SA code review 16)', () => {
  const VALUE = VALUE_IMPORT;
  it('multi-line value import: caught; type import: allowed; the loader module: allowed', () => {
    const multi = ['import {', '  captureIssueReportScreenshot,', "} from '@/lib/business-os/issue-reports/capture/issueReportCapture';"].join(LF);
    expect(VALUE.test(multi)).toBe(true);
    expect(VALUE.test("import type { IssueReportCaptureResult } from '@/lib/business-os/issue-reports/capture/issueReportCapture';")).toBe(false);
    expect(VALUE.test("import { captureWithinTapBudget } from '@/lib/business-os/issue-reports/capture/issueReportCaptureLoader';")).toBe(false);
    // QA S-8: a comment that says "imports" before a type import is not a value import.
    expect(VALUE.test([' * The loader imports nothing at run time.', "import type * as M from '@/lib/business-os/issue-reports/capture/issueReportCapture';"].join(LF))).toBe(false);
  });
});

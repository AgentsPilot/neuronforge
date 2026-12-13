/**
 * The safe-to-show mark is reviewed every time it is used (user side workplan
 * G.5, D-15; SA RC-12). Under fail-closed hiding it is the only thing that can
 * reveal content in a picture, so every source file that carries it is pinned
 * here: a new safe mark fails this test until someone adds the file on purpose.
 */

import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();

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

/** Every file allowed to name the mark, and why. */
const PINNED: Record<string, string> = {
  'lib/business-os/issue-reports/capture/issueReportCaptureMarks.ts': 'defines it',
  'lib/business-os/issue-reports/capture/issueReportCloneTransform.ts': 'reads it',
  'app/business-os/layout.tsx': 'the launch set: the header and the tabs only (SA Q-S6)',
  'app/business-os/dev/capture-fixture/page.tsx': 'TEST ONLY fixture: one safe-marked block to prove the mark is honoured',
};

describe('the safe-to-show mark (SA RC-12)', () => {
  it('appears only in the pinned files', () => {
    const carriers = sourceFiles()
      .filter((file) => {
        const code = fs.readFileSync(file, 'utf8');
        return code.includes('data-bos-safe-to-show') || code.includes('ISSUE_REPORT_SAFE_TO_SHOW');
      })
      .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))
      .sort();
    expect(carriers).toEqual(Object.keys(PINNED).sort());
  });

  it('the layout marks exactly two subtrees, and never the payment banner', () => {
    const layout = fs.readFileSync(path.join(ROOT, 'app/business-os/layout.tsx'), 'utf8');
    expect(layout.split('{...ISSUE_REPORT_SAFE_TO_SHOW}').length - 1).toBe(2);
    const banner = layout.indexOf('<PlanPaymentBanner');
    const lastMark = layout.lastIndexOf('{...ISSUE_REPORT_SAFE_TO_SHOW}');
    const lastMarkClose = layout.indexOf('</div>', lastMark);
    expect(lastMarkClose).toBeLessThan(banner);
  });
});

/**
 * `.github/release.yml` and the label scheme in docs/DEVELOPMENT_LIFECYCLE.md.
 *
 * GitHub reads release.yml only when release notes are generated, at release
 * steps 4 and 8. A typo in a label there, or a §8.3 edit that renames one,
 * sends PRs silently into "Other changes", and nothing fails until a release
 * goes out with wrong notes. This guard fails on the next PR instead.
 *
 * The file is not parsed. Its non-comment, non-blank lines must EQUAL an exact
 * list (SA ruling RV-4 in docs/workplans/r11-1-release-notes-config-workplan.md):
 * any reformat, such as a flow list `labels: [security]`, fails closed, with no
 * YAML parser to get wrong and no new dependency.
 *
 * Every file is split on /\r?\n/: the lifecycle doc is CRLF on Windows
 * checkouts, and a scan for a lone "\n" breaks there.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');

function readLines(relativePath: string): string[] {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8').split(/\r?\n/);
}

/** The lines of one `### ` section, heading excluded, up to the next heading of level 2 or 3. */
function section(lines: string[], heading: string): string[] {
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`Heading not found: ${heading}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(line => line.startsWith('### ') || line.startsWith('## '));
  return end === -1 ? rest : rest.slice(0, end);
}

// R11-FR1 (Security first, `*` last), R11-FR2 and SA-1 (`release` is the only
// exclusion; `hotfix` is not excluded; no author exclusion).
const EXPECTED_LINES = [
  'changelog:',
  '  exclude:',
  '    labels:',
  '      - release',
  '  categories:',
  '    - title: Security',
  '      labels:',
  '        - security',
  '    - title: Features',
  '      labels:',
  '        - feature',
  '    - title: Fixes',
  '      labels:',
  '        - bug',
  '    - title: Internal',
  '      labels:',
  '        - internal',
  '    - title: Other changes',
  '      labels:',
  '        - "*"',
];

const EXPECTED_TITLES = ['Security', 'Features', 'Fixes', 'Internal', 'Other changes'];

// The PR labels R11.1 creates, plus `bug`, which it reuses (R11-FR3, C-7).
const R11_LABELS = ['feature', 'security', 'internal', 'bug', 'release', 'hotfix'];

const configLines = readLines('.github/release.yml').filter(
  line => line.trim() !== '' && !line.trim().startsWith('#'),
);
const titles = configLines.flatMap(line => {
  const match = /^ {4}- title: (.+)$/.exec(line);
  return match ? [match[1]] : [];
});
const categoryLabels = configLines.flatMap(line => {
  const match = /^ {8}- (.+)$/.exec(line);
  return match ? [match[1].replace(/^"(.*)"$/, '$1')] : [];
});
const excludedLabels = configLines.flatMap(line => {
  const match = /^ {6}- (.+)$/.exec(line);
  return match ? [match[1]] : [];
});

const lifecycle = readLines('docs/DEVELOPMENT_LIFECYCLE.md');
const labelTable = section(lifecycle, '### 8.3 Labels').filter(line => line.startsWith('|')).join('\n');
const releaseNotesSection = section(lifecycle, '### 5.2 Release notes').join('\n');

describe('.github/release.yml', () => {
  it('T-1: its lines are exactly the approved config, in order', () => {
    expect(configLines).toEqual(EXPECTED_LINES);
  });

  it('T-2: the groups are Security, Features, Fixes, Internal, Other changes, one label each, with * only last', () => {
    expect(titles).toEqual(EXPECTED_TITLES);
    expect(categoryLabels).toEqual(['security', 'feature', 'bug', 'internal', '*']);
  });

  it('T-3: only `release` is excluded; `hotfix` is not, and no author is', () => {
    expect(excludedLabels).toEqual(['release']);
    expect(excludedLabels).not.toContain('hotfix');
    expect(configLines.some(line => line.includes('authors'))).toBe(false);
  });
});

describe('release.yml agrees with docs/DEVELOPMENT_LIFECYCLE.md', () => {
  it('T-4: every label release.yml names is in the §8.3 label table', () => {
    const named = [...categoryLabels, ...excludedLabels].filter(label => label !== '*');
    expect(named.length).toBeGreaterThan(0);
    const missing = named.filter(label => !labelTable.includes(`\`${label}\``));
    expect(missing).toEqual([]);
  });

  it('T-5: the §8.3 label table holds all six R11 PR labels, hotfix included', () => {
    const missing = R11_LABELS.filter(label => !labelTable.includes(`\`${label}\``));
    expect(missing).toEqual([]);
  });

  it('T-6: §5.2 lists the groups in the same order as release.yml', () => {
    // Without this, an empty title list would join to '' and pass.
    expect(titles).toHaveLength(EXPECTED_TITLES.length);
    expect(releaseNotesSection).toContain(titles.join(' · '));
  });
});

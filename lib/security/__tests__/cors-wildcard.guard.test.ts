/**
 * Guard: no wildcard CORS origin, and CORS headers come from one helper.
 *
 * ── Why ───────────────────────────────────────────────────────────────────
 * Nine V6 routes answered every preflight with a wildcard allow-origin, though
 * nothing outside this app called them. They were removed, and the one route
 * that does serve another origin (/api/auth/handoff) moved onto the shared
 * helper `lib/security/cors.ts`. See docs/workplans/V6_CORS_WILDCARD_REMOVAL_WORKPLAN.md.
 *
 * ── The rules ─────────────────────────────────────────────────────────────
 * G1  No scanned file, the helper included, sets the allow-origin header to a
 *     wildcard, in any form: object key, `headers.set/append`, `{ key, value }`
 *     (next.config.js, vercel.json), a tuple, an index assignment, or a raw
 *     header line.
 * G2  No scanned file names the allow-origin header at all, except the helper.
 *     It is textual, so a comment spelling out the header trips it too: say
 *     "CORS" in comments instead.
 * G3  Negative control: the G1 matcher catches every bad sample and none of the
 *     good ones, so the guard cannot pass by matching nothing.
 * G4  The walk found a plausible tree, and the explicitly named files exist.
 *
 * Scanned: every source file under `app/` and `lib/`, plus `middleware.ts`,
 * `next.config.js` and `vercel.json`. Test files are not scanned: this guard's
 * own bad samples live in one.
 */

import fs from 'fs';
import path from 'path';
import { listSourceFiles } from '@/tests/helpers/guard-file-walk';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SOURCE_EXTS = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const NAMED_FILES = ['middleware.ts', 'next.config.js', 'vercel.json'];

/** G2 only: the one file allowed to name the allow-origin header. G1 scans it too. Must stay exactly this. */
const EXEMPT = ['lib/security/cors.ts'];

/** The header name, built so this file's own text never matches G2's literal. */
const HEADER = ['access', 'control', 'allow', 'origin'].join('-');

/**
 * G1. The header name, then (optionally) a closing quote, an optional `]` and a
 * `:` `,` or `=`, an optional `value:` (quoted or not), then a quoted lone `*`.
 * Or a raw `name: *` header line.
 */
const WILDCARD = new RegExp(
  [
    `${HEADER}['"\`]?\\s*(?:\\]?\\s*[:,=])?\\s*(?:['"]?value['"]?\\s*:\\s*)?['"\`]\\*['"\`]`,
    `${HEADER}\\s*:\\s*\\*`,
  ].join('|'),
  'i'
);

/** G2. */
const NAMES_HEADER = new RegExp(HEADER, 'i');

const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join('/');
const isTestFile = (p: string) => /(^|\/)__tests__\//.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(p);
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

function scannedFiles(): string[] {
  const walked = ['app', 'lib'].flatMap((dir) => listSourceFiles(ROOT, path.join(ROOT, dir), SOURCE_EXTS));
  return [...walked.map(rel), ...NAMED_FILES].filter((p) => !isTestFile(p));
}

describe('CORS wildcard guard', () => {
  const files = scannedFiles();

  it('G4: walked a plausible tree, and every named file exists', () => {
    expect(files.filter((p) => p.startsWith('app/api/')).length).toBeGreaterThan(100);
    expect(files.filter((p) => p.startsWith('lib/')).length).toBeGreaterThan(100);
    for (const named of NAMED_FILES) {
      expect(fs.existsSync(path.join(ROOT, named))).toBe(true);
    }
  });

  it('the exemption list is exactly the helper, and the helper exists', () => {
    expect(EXEMPT).toEqual(['lib/security/cors.ts']);
    expect(files).toContain('lib/security/cors.ts');
  });

  it('G1: no file sets the allow-origin header to a wildcard', () => {
    const offenders = files.filter((p) => WILDCARD.test(read(p)));
    expect(offenders).toEqual([]);
  });

  it('G2: only lib/security/cors.ts names the allow-origin header', () => {
    const offenders = files.filter((p) => !EXEMPT.includes(p) && NAMES_HEADER.test(read(p)));
    expect(offenders).toEqual([]);
  });
});

describe('G3: negative control for the G1 matcher', () => {
  const name = 'Access-Control-Allow-Origin';

  it.each([
    ['object key, single quotes', `headers: { '${name}': '*' }`],
    ['object key, double quotes', `{ "${name}": "*" }`],
    ['object key, backticks', `{ [\`${name}\`]: \`*\` }`],
    ['object key across a newline', `{\n  '${name}':\n    '*',\n}`],
    ['lower-case name', `{ '${name.toLowerCase()}': '*' }`],
    ['headers.set', `res.headers.set('${name}', '*')`],
    ['headers.append', `res.headers.append("${name}" , "*")`],
    ['index assignment', `headers['${name}'] = '*'`],
    ['next.config.js key/value', `{ key: '${name}', value: '*' }`],
    ['vercel.json key/value', `{ "key": "${name}", "value": "*" }`],
    ['tuple', `new Headers([['${name}', '*']])`],
    ['raw header line', `'${name}: *'`],
  ])('catches %s', (_label, sample) => {
    expect(WILDCARD.test(sample)).toBe(true);
  });

  it.each([
    ['an echoed origin', `{ '${name}': origin }`],
    ['a listed origin', `{ '${name}': 'https://marketing.example' }`],
    ['a wildcard on another header', `{ '${name}': origin, 'Access-Control-Allow-Headers': '*' }`],
    ['the helper call', `const headers = corsHeaders(request, policy);`],
  ])('does not catch %s', (_label, sample) => {
    expect(WILDCARD.test(sample)).toBe(false);
  });
});

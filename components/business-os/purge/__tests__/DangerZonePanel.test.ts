/**
 * C-26 — the FALLBACK_COPY ↔ `en` equality must be a test, not a comment.
 *
 * `DangerZonePanel` renders on surfaces both inside and outside a
 * `LanguageProvider`:
 *
 *   - /business-os/settings  → provider present  → strings come from `en`
 *   - /v2/settings, /settings → no provider      → strings come from FALLBACK_COPY
 *
 * So the same panel is built from two independent sources of copy. A comment
 * saying "keep these identical" is not a mechanism: the two would drift the
 * first time someone edited one of them, and the drift would be invisible —
 * each surface looks fine in isolation, and nobody opens both at once.
 *
 * This asserts they are byte-identical, so the drift fails CI instead.
 *
 * It also holds the support-address pin (SUPPORT_EMAIL_CONFIG SE-13, SA OQ-3,
 * W-6): the default address is written in one source file, only the server
 * resolver and the client hook import it, every use reads the resolved value,
 * no client file imports the server resolver, and the retired names are gone.
 * Each check has a planted negative control.
 */

import fs from 'fs';
import path from 'path';

const PANEL_PATH = path.join(__dirname, '..', 'DangerZonePanel.tsx');
const LANG_PATH = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'lib',
  'business-os',
  'translations',
  'en.ts'
);

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const CONTACT_FILE = 'lib/business-os/supportContact.ts';
const CONTACT_DEFINITION = /export const DEFAULT_SUPPORT_EMAIL = '([^']+)';/;
const RESOLVER_FILE = 'lib/business-os/supportEmail.ts';
const HOOK_FILE = 'hooks/useSupportEmail.ts';

/** (b) The only files that may name the default: its definition, the server resolver and the client hook. */
const DEFAULT_READERS = [CONTACT_FILE, RESOLVER_FILE, HOOK_FILE];

/**
 * (c) Every use of the support address (U-1 to U-10), with the text that shows
 * it reads the resolved value: the resolver (server), the hook (browser), or
 * the address taken as an argument (the pure builders).
 */
const USE_READ_PATHS: Record<string, string> = {
  'app/api/contact/route.ts': 'resolveSupportEmail(', // U-1
  'components/business-os/purge/DangerZonePanel.tsx': 'useSupportEmail(', // U-2
  'components/business-os/account-deletion/copyLine.tsx': 'useSupportEmail(', // U-3
  'components/payments/stripeConnectExitCopy.ts': 'supportEmail: string', // U-4, the pure copy
  'components/payments/StripeConnectStatus.tsx': 'useSupportEmail(', // U-4, its caller
  'lib/business-os/account-deletion/deletionEmail.ts': 'support: string', // U-5
  'lib/business-os/data-export/exportRequestedEmail.ts': 'supportEmail: string', // U-6, the builder
  'lib/business-os/data-export/exportRequestedSend.ts': 'resolveSupportEmail(', // U-6, its caller
  'lib/business-os/data-export/moduleExportEmails.ts': 'supportEmail: string', // U-7, the builders
  'lib/business-os/data-export/moduleExportWorker.ts': 'deps.supportEmail()', // U-7, the worker port
  'lib/business-os/data-export/moduleExportWorkerDeps.ts': 'resolveSupportEmail(', // U-7, its wiring
  'lib/business-os/billing/planCancelEmail.ts': 'deps.supportEmail()', // U-8, the composer port
  'lib/business-os/billing/planCancelEmailDeps.ts': 'resolveSupportEmail(', // U-8, its wiring
  // U-9 (issue reporting slice 1.3d): problem report emails. The config reader takes the
  // resolved setting as its argument (only its signature holds this text); the drain reads it.
  'lib/business-os/issue-reports/issueReportSupportConfig.ts': 'resolved: ResolvedSupportEmail', // U-9, the reader
  'lib/business-os/issue-reports/issueReportOutboxDrain.ts': 'resolveSupportEmail(', // U-9 and U-10, its wiring
  // U-10 (issue reporting slice 1.4b): the customer acknowledgement's Reply-To and its
  // "write to us at" line. Its config reader takes the same resolved setting as its
  // argument and the template takes the address as an argument; the drain's one read
  // (above) stays the wiring for both kinds.
  'lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts': 'resolved: ResolvedSupportEmail', // U-10, the reader
  'lib/email/templates/issue-report-acknowledgement.ts': 'supportEmail: string', // U-10, the builder
};

/** (e) Names retired by SUPPORT_EMAIL_CONFIG (SA OQ-3). */
const RETIRED_NAMES = ['PLACEHOLDER_ERASURE_CONTACT', 'CONTACT_FORM_INBOX', 'TEMP-ERASURE-CONTACT'];

type Source = { file: string; source: string };

/** Non-test code files under app/, components/, lib/ and hooks/. */
function walk(dir: string): string[] {
  let out: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) out = out.concat(walk(full));
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name) && !/\.(test|spec)\.[jt]sx?$/.test(name)) out.push(full);
  }
  return out;
}

const SOURCES: Source[] = ['app', 'components', 'lib', 'hooks']
  .flatMap((dir) => walk(path.join(ROOT, dir)))
  .map((full) => ({ file: path.relative(ROOT, full).split(path.sep).join('/'), source: fs.readFileSync(full, 'utf-8') }));

const sourceOf = (file: string): string => SOURCES.find((s) => s.file === file)?.source ?? '';

/** (a) Files that define the default. */
function definitionsOf(sources: Source[]): string[] {
  return sources.filter(({ source }) => /DEFAULT_SUPPORT_EMAIL\s*=/.test(source)).map(({ file }) => file);
}

/** (a) Files other than the definition that hold the address literal. */
function filesNamingAddress(sources: Source[], address: string): string[] {
  return sources.filter(({ file, source }) => file !== CONTACT_FILE && source.includes(address)).map(({ file }) => file);
}

/** (b) Files that name the default but may not: any import, alias or re-export of it shows the name. */
function unexpectedDefaultReaders(sources: Source[]): string[] {
  return sources
    .filter(({ file, source }) => !DEFAULT_READERS.includes(file) && /\bDEFAULT_SUPPORT_EMAIL\b/.test(source))
    .map(({ file }) => file);
}

/** (c) Uses that name the default, or no longer show their read path. */
function usesNotReadingTheSetting(sources: Source[]): string[] {
  return Object.entries(USE_READ_PATHS)
    .filter(([file, readPath]) => {
      const source = sources.find((s) => s.file === file)?.source;
      return source === undefined || /\bDEFAULT_SUPPORT_EMAIL\b/.test(source) || !source.includes(readPath);
    })
    .map(([file]) => file);
}

const isClientFile = (source: string): boolean => /^\s*['"]use client['"]/.test(source);

/** (d) Client files that import the server resolver. */
function clientFilesImportingResolver(sources: Source[]): string[] {
  return sources
    .filter(({ source }) => isClientFile(source) && /['"]@\/lib\/business-os\/supportEmail['"]/.test(source))
    .map(({ file }) => file);
}

/** (e) Files that still name a retired constant or marker. */
function filesNamingRetiredNames(sources: Source[]): string[] {
  return sources.filter(({ source }) => RETIRED_NAMES.some((name) => source.includes(name))).map(({ file }) => file);
}

/**
 * Parse `'key': 'value'` / `'key':\n  'value'` pairs out of a source region.
 *
 * Deliberately source-parsing rather than importing: the English dictionary
 * now has its own module, but reaching it through `LanguageContext` would still
 * pull React context into a unit test. Reading the one file is cheaper and says
 * the same thing.
 */
function parsePairs(source: string, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    // DL-2a: a value holding an apostrophe is written "double-quoted" in both files, so both quotes are read.
    const re = new RegExp(
      `'${key.replace(/\./g, '\\.')}':\\s*\\r?\\n?\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`
    );
    const m = source.match(re);
    if (m) out[key] = m[1] ?? m[2];
  }
  return out;
}

describe('DangerZonePanel copy', () => {
  const panelSource = fs.readFileSync(PANEL_PATH, 'utf-8');
  const langSource = fs.readFileSync(LANG_PATH, 'utf-8');
  const contactSource = fs.readFileSync(path.join(ROOT, CONTACT_FILE), 'utf-8');

  // The FALLBACK_COPY object literal, isolated so the panel's own JSX and
  // comments cannot contribute stray matches.
  const fallbackBlock = panelSource.slice(
    panelSource.indexOf('const FALLBACK_COPY'),
    panelSource.indexOf('};', panelSource.indexOf('const FALLBACK_COPY'))
  );

  const fallbackKeys = Array.from(fallbackBlock.matchAll(/'([a-z0-9_.]+)':/g)).map(
    (m) => m[1]
  );

  /*
   * The whole file IS the English block now.
   *
   * It used to be sliced out of `LanguageContext.tsx` between `const
   * translations` and `  es: {` — a slice that silently became empty the day
   * the dictionaries moved into modules of their own, which is what this
   * comment is here to stop happening twice.
   */
  const enBlock = langSource;

  it('parses a non-empty fallback set (guards against a vacuous pass)', () => {
    // Without this, a regex that matched nothing would make every assertion
    // below trivially true — the characteristic failure of source-parsing tests.
    expect(fallbackKeys.length).toBeGreaterThanOrEqual(8);
  });

  it('every fallback key exists in the `en` translations', () => {
    const en = parsePairs(enBlock, fallbackKeys);
    const missing = fallbackKeys.filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });

  it('every fallback string is byte-identical to its `en` value', () => {
    const en = parsePairs(enBlock, fallbackKeys);
    const fallback = parsePairs(fallbackBlock, fallbackKeys);

    const drifted = fallbackKeys
      .filter((k) => en[k] !== undefined && fallback[k] !== undefined)
      .filter((k) => en[k] !== fallback[k])
      .map((k) => ({ key: k, en: en[k], fallback: fallback[k] }));

    expect(drifted).toEqual([]);
  });

  /*
   * The support address (SUPPORT_EMAIL_CONFIG SE-3, SE-13; SA OQ-3, P-3, W-6).
   *
   * History: N2 replaced a deliberately fake placeholder with a real address;
   * data export DE-9 moved the constant to the neutral supportContact.ts; this
   * slice made every use read the `support_email` setting, with the constant
   * as its one code default. The TEMP-ERASURE-CONTACT marker's open item is
   * closed, so the marker and its check are retired.
   */
  it('(a) holds a usable default address, written in exactly one source file', () => {
    const match = contactSource.match(CONTACT_DEFINITION);
    expect(match).not.toBeNull();

    const address = match![1];
    expect(address.length).toBeGreaterThan(5);
    expect(address).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i);

    // Exactly one definition across app/, components/, lib/ and hooks/: no second copy to drift.
    expect(definitionsOf(SOURCES)).toEqual([CONTACT_FILE]);

    // The address literal is in no other source file.
    expect(filesNamingAddress(SOURCES, address)).toEqual([]);
  });

  it('(b) only the server resolver and the client hook read the default', () => {
    expect(unexpectedDefaultReaders(SOURCES)).toEqual([]);
    for (const file of [RESOLVER_FILE, HOOK_FILE]) {
      expect(sourceOf(file)).toMatch(/import \{[^}]*\bDEFAULT_SUPPORT_EMAIL\b[^}]*\} from '@\/lib\/business-os\/supportContact'/);
    }
  });

  it('(c) every use (U-1 to U-10) reads the resolved value and never the default', () => {
    expect(usesNotReadingTheSetting(SOURCES)).toEqual([]);
    // The panel reads the hook rather than any constant.
    expect(panelSource).toMatch(/import \{ useSupportEmail \} from '@\/hooks\/useSupportEmail'/);
  });

  it('(d) no client file imports the server resolver; the resolver is server-only; the hook imports no repository', () => {
    expect(clientFilesImportingResolver(SOURCES)).toEqual([]);
    expect(sourceOf(RESOLVER_FILE)).toMatch(/^[\s\S]*?import 'server-only';/);
    expect(sourceOf(RESOLVER_FILE).indexOf("import 'server-only';")).toBeLessThan(sourceOf(RESOLVER_FILE).indexOf('import {'));
    expect(isClientFile(sourceOf(HOOK_FILE))).toBe(true);
    expect(sourceOf(HOOK_FILE)).not.toMatch(/@\/lib\/repositories/);
    expect(sourceOf(HOOK_FILE)).not.toMatch(/['"]@\/lib\/business-os\/supportEmail['"]/);
  });

  it('(e) the retired names appear in no source file', () => {
    expect(filesNamingRetiredNames(SOURCES)).toEqual([]);
  });

  it('the scan reaches the sources it pins (not vacuous)', () => {
    expect(SOURCES.length).toBeGreaterThan(500);
    expect(SOURCES.map((s) => s.file)).toEqual(
      expect.arrayContaining([CONTACT_FILE, RESOLVER_FILE, HOOK_FILE, 'components/business-os/purge/DangerZonePanel.tsx', ...Object.keys(USE_READ_PATHS)])
    );
  });

  it('negative controls: each check catches what it pins', () => {
    // (a) a second definition, or a pasted address.
    const planted = [
      { file: CONTACT_FILE, source: "export const DEFAULT_SUPPORT_EMAIL = 'a@b.co';" },
      { file: 'components/x/Other.tsx', source: "export const DEFAULT_SUPPORT_EMAIL = 'a@b.co';" },
      { file: 'components/y/Mailto.tsx', source: 'const href = "mailto:a@b.co";' },
    ];
    expect(definitionsOf(planted)).toEqual([CONTACT_FILE, 'components/x/Other.tsx']);
    expect(filesNamingAddress(planted, 'a@b.co')).toEqual(['components/x/Other.tsx', 'components/y/Mailto.tsx']);

    // (b) a file outside the two readers that imports, aliases or re-exports the default.
    expect(
      unexpectedDefaultReaders([
        { file: RESOLVER_FILE, source: "import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';" },
        { file: 'components/z/Imports.tsx', source: "import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';" },
        { file: 'lib/z/Alias.ts', source: "import { DEFAULT_SUPPORT_EMAIL as X } from '@/lib/business-os/supportContact';" },
        { file: 'lib/z/KeyOnly.ts', source: "import { SUPPORT_EMAIL_CONFIG_KEY, parseSupportEmail } from '@/lib/business-os/supportContact';" },
      ])
    ).toEqual(['components/z/Imports.tsx', 'lib/z/Alias.ts']);

    // (c) a use that reads the default, or lost its read path, or is missing.
    const uses = Object.entries(USE_READ_PATHS).map(([file, readPath]) => ({ file, source: `${readPath}` }));
    expect(usesNotReadingTheSetting(uses)).toEqual([]);
    const [firstUse, secondUse] = Object.keys(USE_READ_PATHS);
    expect(
      usesNotReadingTheSetting([
        { file: firstUse, source: `${USE_READ_PATHS[firstUse]} DEFAULT_SUPPORT_EMAIL` },
        { file: secondUse, source: 'const href = CONSTANT;' },
        ...uses.slice(3),
      ]).sort()
    ).toEqual([firstUse, secondUse, Object.keys(USE_READ_PATHS)[2]].sort());

    // (d) a client file importing the resolver; a server file may.
    expect(
      clientFilesImportingResolver([
        { file: 'components/z/Client.tsx', source: "'use client';\nimport { resolveSupportEmail } from '@/lib/business-os/supportEmail';" },
        { file: 'app/api/z/route.ts', source: "import { resolveSupportEmail } from '@/lib/business-os/supportEmail';" },
      ])
    ).toEqual(['components/z/Client.tsx']);

    // (e) a retired name in a comment or a constant.
    expect(
      filesNamingRetiredNames([
        { file: 'lib/z/a.ts', source: '// TEMP-ERASURE-CONTACT' },
        { file: 'lib/z/b.ts', source: 'export const CONTACT_FORM_INBOX = x;' },
        { file: 'lib/z/c.ts', source: 'const ok = DEFAULT;' },
      ])
    ).toEqual(['lib/z/a.ts', 'lib/z/b.ts']);
  });
});

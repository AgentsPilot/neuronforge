/**
 * C-X1-c8 (X-1 slice X1-0): the workflow engine does not import the credits
 * module, the entitlements module or the AI action module.
 *
 * Nothing under `lib/pilot`, `lib/memory` or `lib/agentkit` (non-test files)
 * may import from:
 *   - `lib/business-os/credits/`
 *   - `lib/business-os/entitlements/`
 *   - `lib/business-os/llm/aiActionAudit`
 *
 * The engine runs automations for any product. Accounting for a run is
 * decided outside it, from the ids the run already writes; an import of these
 * modules from inside the engine would let it charge, gate or open usage
 * scopes on its own. An exception needs SA review.
 *
 * Every module specifier is collected: static `import … from`, side-effect
 * `import '…'`, `export … from`, dynamic `import(` and `require(`, type-only
 * imports included. `@/` and relative specifiers are resolved to a repo path
 * before the check. Planted samples prove each form is caught, including one
 * with Windows line endings. A minimum file count per root makes an empty
 * walk fail.
 *
 * The entitlements module is named here as a path string only; this file
 * imports nothing from it.
 *
 * No regex here uses a word-boundary or digit escape: a backslash before a hex
 * digit in a file Tailwind scans breaks `next build`.
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, posix, relative, sep } from 'path';

import { stripComments } from '@/tests/helpers/source-scan';

const ROOT = join(__dirname, '..', '..', '..');

const ROOTS: Record<string, number> = {
  // Minimum non-test file counts, well below today's, so an empty or broken
  // walk fails while ordinary file moves do not.
  'lib/pilot': 40,
  'lib/memory': 4,
  'lib/agentkit': 40,
};

const BANNED = [
  'lib/business-os/credits',
  'lib/business-os/entitlements',
  'lib/business-os/llm/aiActionAudit',
];

const SPECIFIER_RES: RegExp[] = [
  // import x from '…'; import type { X } from '…'; export { x } from '…'; export * from '…'
  /(?:import|export)[^'";]*?from\s*['"]([^'"]+)['"]/g,
  // import '…';
  /import\s*['"]([^'"]+)['"]/g,
  // import('…')
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  // require('…')
  /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/** Every module specifier in a source file, comments ignored. */
function specifiers(source: string): string[] {
  const code = stripComments(source.replace(/\r\n/g, '\n'));
  const out: string[] = [];
  for (const re of SPECIFIER_RES) {
    const g = new RegExp(re.source, 'g');
    for (let m = g.exec(code); m; m = g.exec(code)) out.push(m[1]);
  }
  return out;
}

/** A specifier as a repo-relative posix path, or null for a package. */
function resolveSpecifier(spec: string, fromFile: string): string | null {
  if (spec.startsWith('@/')) return posix.normalize(spec.slice(2));
  if (spec.startsWith('.')) {
    const abs = join(ROOT, dirname(fromFile), spec);
    return relative(ROOT, abs).split(sep).join('/');
  }
  return null;
}

function isBanned(repoPath: string): string | null {
  const bare = repoPath.replace(/\.(?:ts|tsx|js|jsx)$/, '');
  for (const target of BANNED) {
    if (bare === target || bare.startsWith(`${target}/`)) return target;
  }
  return null;
}

function violations(source: string, file: string): string[] {
  const out: string[] = [];
  for (const spec of specifiers(source)) {
    const resolved = resolveSpecifier(spec, file);
    if (resolved === null) continue;
    const target = isBanned(resolved);
    if (target) out.push(`${file}: '${spec}' -> ${target}`);
  }
  return out;
}

const isTestFile = (rel: string) =>
  rel.split('/').includes('__tests__') || /\.(?:test|spec)\.tsx?$/.test(rel);

function walk(dirRel: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dirRel))) {
    const rel = `${dirRel}/${name}`;
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) {
      if (name === 'node_modules') continue;
      out.push(...walk(rel));
    } else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts') && !isTestFile(rel)) {
      out.push(rel);
    }
  }
  return out;
}

describe('planted samples: every import form is caught', () => {
  const FILE = 'lib/pilot/sample/Sample.ts';

  it('an alias import', () => {
    expect(violations("import { x } from '@/lib/business-os/credits/aiActivity';", FILE)).toHaveLength(1);
  });

  it('a relative import, resolved against the file', () => {
    expect(violations("import { x } from '../../business-os/entitlements/catalog';", FILE)).toHaveLength(1);
  });

  it('a dynamic import', () => {
    expect(violations("const m = await import('@/lib/business-os/llm/aiActionAudit');", FILE)).toHaveLength(1);
  });

  it('a type-only import', () => {
    expect(violations("import type { Tier } from '@/lib/business-os/entitlements';", FILE)).toHaveLength(1);
  });

  it('a require and a re-export', () => {
    expect(violations("const c = require('@/lib/business-os/credits');", FILE)).toHaveLength(1);
    expect(violations("export * from '@/lib/business-os/credits/x';", FILE)).toHaveLength(1);
  });

  it('a multi-line import with Windows line endings (C-3)', () => {
    const src = "import {\r\n  a,\r\n  b,\r\n} from '@/lib/business-os/llm/aiActionAudit';\r\n";
    expect(violations(src, FILE)).toHaveLength(1);
  });

  it('allows other Business OS modules, packages, and a lookalike name', () => {
    expect(violations("import { x } from '@/lib/business-os/llm/other';", FILE)).toEqual([]);
    expect(violations("import { x } from '@/lib/business-os/creditsReport';", FILE)).toEqual([]);
    expect(violations("import { createClient } from '@supabase/supabase-js';", FILE)).toEqual([]);
  });

  it('ignores an import inside a comment', () => {
    expect(violations("// import { x } from '@/lib/business-os/credits/x';", FILE)).toEqual([]);
  });
});

describe('C-X1-c8: the engine imports no credits, entitlements or AI action module', () => {
  for (const [root, minimum] of Object.entries(ROOTS)) {
    it(`${root} (non-test files) has no banned import`, () => {
      const files = walk(root);
      expect(files.length).toBeGreaterThanOrEqual(minimum);

      const found = files.flatMap((f) => violations(readFileSync(join(ROOT, f), 'utf8'), f));
      if (found.length > 0) {
        throw new Error(
          'C-X1-c8: the workflow engine may not import the credits, entitlements or AI action ' +
            'module. An exception needs SA review.\n' +
            found.join('\n')
        );
      }
    });
  }
});

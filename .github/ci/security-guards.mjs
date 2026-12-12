#!/usr/bin/env node
// security-guards.mjs: runs the security guards and proves every one of them RAN.
//
// `npm run test:security-guards` calls this. A green Jest exit is not enough:
// Jest fails only when EVERY path given to it is missing. Rename or move one
// guard among several and Jest runs the rest and exits 0, so a required check
// would go green by matching nothing (identity sweep Slice A, SA G7 / SC-5).
//
// So this script:
//   1. refuses ANY extra argument (so `--passWithNoTests`, or a narrowing
//      pattern, cannot be appended through `npm run ... --`);
//   2. runs Jest ONCE on the list below with --ci --json --outputFile;
//   3. requires the suites that actually ran (testResults[].name) to equal the
//      list exactly, Jest's `success` to be true, every suite's status to be
//      `passed`, every one of its tests to be `passed`, and at least one passed
//      test per suite. A skipped or todo test FAILS the run: Jest's `success`
//      stays true when tests are skipped, so an `it.skip` on a guard's main test
//      would otherwise turn this check green with the guard switched off (QA B1).
// It names any missing or extra suite and exits non-zero on any mismatch.
//
// It lives in .github/ so a change to it is never skippable (see
// non-deploying-change.sh, which skips a change confined to scripts/). Node
// built-ins only, valid on Node 18 (the admin authz job's version).
//
// The suites also run in the Jest PR gate; this is the per-file proof that
// they ran, inside the required `Admin authz surface guard` job.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The ONE list. Adding a guard here is the only way into this check. */
const SUITES = [
  'lib/security/__tests__/identity-surface.guard.test.ts',
  'app/api/plugins/__tests__/plugin-definition-egress.guard.test.ts',
  'app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts',
  'app/api/agents/__tests__/identitySource.guard.test.ts',
  'app/api/v6/__tests__/routeAuthGate.guard.test.ts',
];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fail = (msg) => {
  console.error(`security-guards: ${msg}`);
  process.exitCode = 1;
};

const extra = process.argv.slice(2);
if (extra.length > 0) {
  console.error(
    `security-guards: refusing extra arguments ${JSON.stringify(extra)}. ` +
      'This check runs a fixed list; edit SUITES in .github/ci/security-guards.mjs instead.'
  );
  process.exit(2);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'security-guards-'));
const out = path.join(tmp, 'results.json');
const jestBin = path.join(ROOT, 'node_modules', 'jest', 'bin', 'jest.js');

const run = spawnSync(process.execPath, [jestBin, ...SUITES, '--ci', '--json', `--outputFile=${out}`], {
  cwd: ROOT,
  stdio: 'inherit',
});

let results = null;
if (existsSync(out)) results = JSON.parse(readFileSync(out, 'utf8'));
rmSync(tmp, { recursive: true, force: true });

const toRel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const ran = results ? results.testResults.map((t) => toRel(t.name)) : [];

const missing = SUITES.filter((s) => !ran.includes(s));
const unexpected = ran.filter((s) => !SUITES.includes(s));

const passedIn = (t) => t.assertionResults.filter((a) => a.status === 'passed').length;

console.log(`\nsecurity-guards: expected ${SUITES.length} suites, ${ran.length} ran.`);
if (results) {
  for (const t of results.testResults) {
    const notPassed = t.assertionResults.length - passedIn(t);
    console.log(
      `  ${t.status === 'passed' && notPassed === 0 ? 'ok  ' : 'FAIL'} ${toRel(t.name)} ` +
        `(${passedIn(t)} passed${notPassed ? `, ${notPassed} not passed` : ''})`
    );
  }
}

if (!results) fail('Jest wrote no results file (did it start at all?).');
for (const s of missing) fail(`suite did not run: ${s} (moved, renamed or deleted? edit SUITES)`);
for (const s of unexpected) fail(`unexpected suite ran: ${s}`);
if (results && results.success !== true) fail('Jest reported failure.');
if (results) {
  for (const t of results.testResults) {
    const name = toRel(t.name);
    if (t.status !== 'passed') fail(`suite status is '${t.status}', not 'passed': ${name}`);
    for (const a of t.assertionResults.filter((x) => x.status !== 'passed')) {
      fail(`test is '${a.status}', not 'passed' (a skip switches the guard off): ${name} > ${a.fullName}`);
    }
    if (passedIn(t) < 1) fail(`suite passed no tests: ${name}`);
  }
}
if (run.status !== 0) fail(`Jest exited ${run.status ?? `on signal ${run.signal}`}.`);

if (process.exitCode !== 1) {
  const tests = results.testResults.reduce((n, t) => n + passedIn(t), 0);
  console.log(`security-guards: OK. All ${SUITES.length} suites ran, ${tests} tests passed.`);
}

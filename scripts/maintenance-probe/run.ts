/**
 * maintenance-probe CLI shell (maintenance mode MM-2). Usage in ./README.md.
 *
 *   npm run -s maintenance:probe -- --base-url=<origin> --expect=<on|off>
 *
 * THIN SHELL ON PURPOSE, as release-smoke's `run.ts` (R10-SA1): the only file
 * with a top-level effect. Every decision lives in ./probe.ts, which the unit
 * tests import, never this file.
 *
 * Output goes to process.stdout.write: a CLI's output IS its interface
 * (the release-smoke precedent, R10-SA14). No console.*, and Pino is not used.
 */

import { runCli } from './probe';

void runCli(
  process.argv.slice(2),
  {
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  },
  (text) => {
    process.stdout.write(text);
  },
).then(
  (code) => {
    // exitCode, not exit(): lets stdout drain before the process ends.
    process.exitCode = code;
  },
  (err: unknown) => {
    // Unreachable by design. Name the class only: a message could carry a URL.
    process.stdout.write(`maintenance-probe: internal error (${err instanceof Error ? err.name : 'unknown'})\n`);
    process.exitCode = 2;
  },
);

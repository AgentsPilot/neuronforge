/**
 * release-smoke: is the build I expect live, and is it basically working?
 * (DEVELOPMENT_LIFECYCLE.md R10, slice SM-1; requirement
 * docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md; usage in ./README.md.)
 *
 *   npm run release:smoke -- --base-url=<origin> --expect-sha=<sha> --expect-env=<staging|production>
 *
 * Black-box and read-only: GETs only, no cookie, no secret, no .env.local, so it
 * is safe to run against Production at any time.
 *
 * THIN SHELL ON PURPOSE (R10-SA1): this is the only file with a top-level
 * effect. It reads argv and the one env var, calls the module, prints through
 * one sink and sets the exit code. Every decision lives in ./cli.ts and the
 * modules it calls, which the unit tests import — never this file.
 *
 * Output goes to process.stdout.write: a CLI's output IS its interface
 * (R10-SA14). CLAUDE.md rule 3 does not cover scripts/, and Pino is not used.
 */

import { runCli } from './cli';
import { BOOKING_PATH_ENV } from './constants';
import { defaultRunId } from './smoke';

void runCli(
  process.argv.slice(2),
  { [BOOKING_PATH_ENV]: process.env[BOOKING_PATH_ENV] },
  { fetch: globalThis.fetch, now: Date.now, newRunId: defaultRunId },
  (text) => {
    process.stdout.write(text);
  },
).then(
  (code) => {
    // exitCode, not exit(): lets stdout drain before the process ends.
    process.exitCode = code;
  },
  (err: unknown) => {
    // Unreachable by design (nothing in the flow throws). Name the class only:
    // an error message could carry a URL or a value we must not print.
    process.stdout.write(`release-smoke: internal error (${err instanceof Error ? err.name : 'unknown'})\n`);
    process.exitCode = 2;
  },
);

/**
 * The release smoke's CLI flow, testable end to end (R10 SM-1).
 *
 * `run.ts` hands in argv, the one env value the smoke reads, the real `fetch`,
 * and its output sink; tests hand in fakes. A usage error writes the usage text
 * and returns 2 before any request is sent (AC-7).
 */

import { parseArgs } from './args';
import { BOOKING_PATH_ENV } from './constants';
import { formatReport, formatUsageError } from './report';
import { runSmoke, type SmokeDeps } from './smoke';

export interface CliEnv {
  readonly [BOOKING_PATH_ENV]?: string;
}

/** Writes text to wherever the CLI prints. The only output path (R10-SA14). */
export type Sink = (text: string) => void;

export async function runCli(argv: readonly string[], env: CliEnv, deps: SmokeDeps, write: Sink): Promise<0 | 1 | 2> {
  const parsed = parseArgs(argv, env);
  if (!parsed.ok) {
    write(formatUsageError(parsed.error));
    return 2;
  }
  const result = await runSmoke(parsed.options, deps);
  write(formatReport(result));
  return result.exitCode;
}

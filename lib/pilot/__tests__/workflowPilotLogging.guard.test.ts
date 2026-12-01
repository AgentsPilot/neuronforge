/**
 * The workflow engine logs through Pino, and never logs the user's content.
 *
 * `lib/pilot/WorkflowPilot.ts` used to print with `console.*`, and 24 of those
 * calls printed user or business content in production: step output data, the
 * final output, the raw value a user typed into a parameter, LLM-written
 * insight titles, step names and the agent name. The conversion to Pino logs
 * ids, counts, types and keys only. This guard keeps both halves from coming
 * back:
 *
 *   G-1  no `console` at all in the code (comments do not count);
 *   G-2  the module logger is `createLogger({ module: 'WorkflowPilot',
 *        service: 'workflow-pilot' })`, as real code, not a string;
 *   G-3  no argument list of a level-method call (`.trace|debug|info|warn|
 *        error|fatal(`, on ANY receiver: `log`, `logger`, `repairLogger`, an
 *        inline `createLogger(...)`) names a content source;
 *   G-4  the log-only helper `sanitizeForLogging` stays deleted;
 *   G-5  the APPROVAL_REJECTED error's details do not carry `responses` (the
 *        approvers' own comments). Pino's err serializer copies `details` in
 *        full, so they would reach a production error line.
 *
 * Mechanics: CRLF is normalised first; comments are removed with the shared
 * `stripComments`; G-1, G-3, G-4 and G-5 read the `blankStringLiterals`
 * scaffold, so a message string can neither satisfy nor defeat them, while
 * code inside a template's `${ }` stays visible. G-2 reads the comment-stripped
 * text (the scaffold blanks the literal it checks) and then confirms on the
 * scaffold that the match is code. The whole scan also runs on a CRLF copy of
 * the file and must give the same verdicts.
 *
 * No regex here uses a word-boundary or digit escape: a backslash before a hex
 * digit in a file Tailwind scans breaks `next build`
 * (app/__tests__/tailwind-css-escape.guard.test.ts). Negated character classes
 * and lookarounds do the same job.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import { blankStringLiterals, matchParen, stripComments } from '@/tests/helpers/source-scan';

const ROOT = join(__dirname, '..', '..', '..');
const PILOT = 'lib/pilot/WorkflowPilot.ts';

const ID = '[A-Za-z0-9_$]';

/**
 * Content sources a log argument may not name. Each is anchored so that a
 * longer identifier does not match by accident (`valueType`, `data_written`,
 * `errors.length`), and so that the allowed reads stay allowed
 * (`typeof value`, `memoryContext.token_count`).
 */
const CONTENT_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ['JSON.stringify', /JSON\.stringify/],
  ['sanitizeForLogging', new RegExp(`(?<!${ID})sanitizeForLogging(?!${ID})`)],
  ['visualize', new RegExp(`(?<!${ID})visualize(?!${ID})`)],
  ['agent_name', /agent_name/],
  ['step name', new RegExp(`[Ss]tep(?:Def)?\\.name(?!${ID})`)],
  ['.title', new RegExp(`\\.title(?!${ID})`)],
  ['.reason', new RegExp(`\\.reason(?!${ID})`)],
  ['.description', new RegExp(`\\.description(?!${ID})`)],
  ['.data', new RegExp(`\\.data(?!${ID})`)],
  ['userInput', new RegExp(`(?<!${ID})userInput(?!${ID})`)],
  ['inputValues', new RegExp(`(?<!${ID})inputValues(?!${ID})`)],
  ['hourlyRate', new RegExp(`(?<!${ID})hourlyRate(?!${ID})`)],
  ['costSavedUsdPerWeek', new RegExp(`(?<!${ID})costSavedUsdPerWeek(?!${ID})`)],
  ['problematicValue', new RegExp(`(?<!${ID})problematicValue(?!${ID})`)],
  ['finalOutput', new RegExp(`(?<!${ID})finalOutput(?!${ID})`)],
  ['memoryContext', new RegExp(`(?<!${ID})memoryContext(?!${ID})(?!\\.token_count(?!${ID}))`)],
  ['responses', new RegExp(`(?<!${ID})responses(?!${ID})`)],
  ['comment', new RegExp(`(?<!${ID})comment(?!${ID})`)],
  // Bare `errors`: the data_schema errors end with a preview of the step's
  // data. `errors.length`, `errors.map(...)` and `validationResult.errors`
  // are allowed.
  ['bare errors', new RegExp(`(?<![A-Za-z0-9_$.])errors(?![A-Za-z0-9_$.])`)],
  // Bare `value`, except as `typeof value`.
  ['bare value', new RegExp(`(?<![A-Za-z0-9_$.])(?<!typeof\\s+)value(?!${ID})`)],
  // Bare `data`: in `validateStepOutputAgainstSchema` it is the step's output.
  // Dotted reads such as `executionSummary.data_written` are not bare.
  ['bare data', new RegExp(`(?<![A-Za-z0-9_$.])data(?!${ID})`)],
  // Bare `output`: in `buildFinalOutput` it is the final output, and in
  // `executeSingleStep` the step's whole output. Allowed: its keys
  // (`Object.keys(output)`, `Object.keys(output.metadata)`), a `Boolean(...)`
  // of it, and the three status fields `output.metadata.success`,
  // `.executionTime` and `.error` (`.error` is the E class, FU-5).
  [
    'bare output',
    new RegExp(
      `(?<![A-Za-z0-9_$.])(?<!Object\\.keys\\(\\s*)(?<!Boolean\\(\\s*)output(?!${ID})` +
        `(?!\\.metadata\\.(?:success|executionTime|error)(?!${ID}))`
    ),
  ],
];

const LEVEL_CALL = /\.(?:trace|debug|info|warn|error|fatal)\s*\(/g;

interface Verdicts {
  /** G-1: line numbers where `console` appears in code. */
  consoleLines: number[];
  /** G-2: the module logger is declared as real code. */
  hasModuleLogger: boolean;
  /** G-3: `line: pattern` for every content source inside a log argument. */
  contentInLogArgs: string[];
  /** G-3: level-method calls whose parentheses did not close. */
  unbalancedCalls: number[];
  /** G-3: how many level-method calls were checked (so a scan that finds none fails). */
  levelCallCount: number;
  /** G-4: `sanitizeForLogging` appears in code. */
  hasSanitizeForLogging: boolean;
  /** G-5: APPROVAL_REJECTED throws found, and how many of them name `responses`. */
  approvalRejectedCount: number;
  approvalRejectedWithResponses: number;
}

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

function scan(source: string): Verdicts {
  const text = source.replace(/\r\n/g, '\n');
  const code = stripComments(text);
  const scaffold = blankStringLiterals(code);

  // G-1
  const consoleLines: number[] = [];
  const consoleRe = new RegExp(`(?<!${ID})console(?!${ID})`, 'g');
  for (let m = consoleRe.exec(scaffold); m; m = consoleRe.exec(scaffold)) {
    consoleLines.push(lineAt(scaffold, m.index));
  }

  // G-2: found on the comment-stripped text, confirmed as code on the scaffold
  // (same length, so the offset carries over).
  const loggerDecl =
    /const logger = createLogger\(\{\s*module:\s*'WorkflowPilot',\s*service:\s*'workflow-pilot'\s*\}\);/;
  const declMatch = loggerDecl.exec(code);
  const hasModuleLogger =
    declMatch !== null && scaffold.startsWith('const logger = createLogger(', declMatch.index);

  // G-3
  const contentInLogArgs: string[] = [];
  const unbalancedCalls: number[] = [];
  let levelCallCount = 0;
  const levelRe = new RegExp(LEVEL_CALL.source, 'g');
  for (let m = levelRe.exec(scaffold); m; m = levelRe.exec(scaffold)) {
    levelCallCount++;
    const open = m.index + m[0].length - 1;
    const end = matchParen(scaffold, open);
    const line = lineAt(scaffold, m.index);
    if (end === -1) {
      unbalancedCalls.push(line);
      continue;
    }
    const args = scaffold.slice(open + 1, end - 1);
    for (const [name, re] of CONTENT_PATTERNS) {
      if (re.test(args)) contentInLogArgs.push(`${line}: ${name}`);
    }
  }

  // G-4
  const hasSanitizeForLogging = new RegExp(`(?<!${ID})sanitizeForLogging(?!${ID})`).test(scaffold);

  // G-5: every `new ExecutionError(` whose arguments carry 'APPROVAL_REJECTED'.
  let approvalRejectedCount = 0;
  let approvalRejectedWithResponses = 0;
  const throwRe = /new ExecutionError\s*\(/g;
  const responsesRe = new RegExp(`(?<!${ID})responses(?!${ID})`);
  for (let m = throwRe.exec(scaffold); m; m = throwRe.exec(scaffold)) {
    const open = m.index + m[0].length - 1;
    const end = matchParen(scaffold, open);
    if (end === -1) continue;
    if (!code.slice(open, end).includes("'APPROVAL_REJECTED'")) continue;
    approvalRejectedCount++;
    if (responsesRe.test(scaffold.slice(open, end))) approvalRejectedWithResponses++;
  }

  return {
    consoleLines,
    hasModuleLogger,
    contentInLogArgs,
    unbalancedCalls,
    levelCallCount,
    hasSanitizeForLogging,
    approvalRejectedCount,
    approvalRejectedWithResponses,
  };
}

describe('WorkflowPilot logs through Pino and never logs content', () => {
  const lf = readFileSync(join(ROOT, PILOT), 'utf8').replace(/\r\n/g, '\n');
  const verdicts = scan(lf);

  it('G-1 has no console in code', () => {
    expect(verdicts.consoleLines).toEqual([]);
  });

  it("G-2 declares createLogger({ module: 'WorkflowPilot', service: 'workflow-pilot' }) as code", () => {
    expect(verdicts.hasModuleLogger).toBe(true);
  });

  it('G-3 no log call on any receiver names a content source', () => {
    // The file has well over a hundred log calls; a scan that finds a handful
    // has stopped seeing them.
    expect(verdicts.levelCallCount).toBeGreaterThan(150);
    expect(verdicts.unbalancedCalls).toEqual([]);
    expect(verdicts.contentInLogArgs).toEqual([]);
  });

  it('G-4 sanitizeForLogging stays deleted', () => {
    expect(verdicts.hasSanitizeForLogging).toBe(false);
  });

  it('G-5 the APPROVAL_REJECTED error details do not carry responses', () => {
    expect(verdicts.approvalRejectedCount).toBe(1);
    expect(verdicts.approvalRejectedWithResponses).toBe(0);
  });

  it('gives the same verdicts on a CRLF copy of the file', () => {
    expect(scan(lf.replace(/\n/g, '\r\n'))).toEqual(verdicts);
  });
});

/**
 * The scanner itself, on small inputs, so the decoys SA named stay pinned even
 * when nobody re-runs the mutation table. Each input is a fragment, not a
 * whole file, so only the verdict under test is read.
 */
describe('the scan catches content and ignores decoys', () => {
  const g3 = (fragment: string): string[] => scan(fragment).contentInLogArgs;

  it('ignores a content name inside the message string', () => {
    expect(g3("log.debug({}, 'JSON.stringify(x)');")).toEqual([]);
  });

  it('catches content inside a template interpolation', () => {
    expect(g3('log.debug({ v: `${JSON.stringify(x)}` }, "m");')).toEqual(['1: JSON.stringify']);
  });

  it('catches content on the second line of a multi-line call', () => {
    expect(g3("log.debug(\n  { n: step.name },\n  'm'\n);")).toEqual(['1: step name']);
  });

  it('checks every receiver, not only log and logger', () => {
    expect(g3("repairLogger.warn({ n: agent.agent_name }, 'm');")).toEqual(['1: agent_name']);
    expect(g3("createLogger({}).error({ d: out.data }, 'm');")).toEqual(['1: .data']);
  });

  it('catches bare errors and bare value, and allows their safe reads', () => {
    expect(g3("log.warn({ errors }, 'm');")).toEqual(['1: bare errors']);
    expect(g3("log.warn({ n: errors.length, p: errors.map(f) }, 'm');")).toEqual([]);
    expect(g3("log.debug({ value }, 'm');")).toEqual(['1: bare value']);
    expect(g3("log.debug({ t: typeof value }, 'm');")).toEqual([]);
  });

  it('catches bare data, and allows a dotted data_ field', () => {
    expect(g3("log.warn({ data }, 'm');")).toEqual(['1: bare data']);
    expect(g3("log.debug({ n: s.data_written.length }, 'm');")).toEqual([]);
  });

  it('catches bare output, and allows its keys and status fields', () => {
    expect(g3("log.debug({ output }, 'm');")).toEqual(['1: bare output']);
    expect(g3("log.debug({ m: output.metadata }, 'm');")).toEqual(['1: bare output']);
    expect(g3("log.debug({ f: Object.keys(output), k: Object.keys(output.metadata) }, 'm');")).toEqual([]);
    expect(g3("log.debug({ s: output.metadata.success, d: output.metadata.executionTime }, 'm');")).toEqual([]);
  });

  it('allows memoryContext.token_count and nothing else from memoryContext', () => {
    expect(g3("log.debug({ n: memoryContext.token_count }, 'm');")).toEqual([]);
    expect(g3("log.debug({ m: memoryContext }, 'm');")).toEqual(['1: memoryContext']);
  });

  it('G-1 catches bracket access and an alias, and ignores a comment', () => {
    expect(scan("console['log']('x');").consoleLines).toEqual([1]);
    expect(scan('const c = console;').consoleLines).toEqual([1]);
    expect(scan("// console.log('x')").consoleLines).toEqual([]);
  });
});

/**
 * X-1 slice X1-0: every AI call a run makes on the memory and workflow-step
 * paths carries the run's owner, agent and grouping id, and every call site
 * where a run's ids enter the memory services passes them.
 *
 *   L-1  In the files below, every object literal holding
 *        `feature: 'memory_system'` or `feature: 'ai_processing'`
 *          - has no `userId: 'system'` (the platform account),
 *          - has `agent_id` (C-1),
 *          - has `sessionId` or `...runCallFields(`.
 *        The only exceptions are the two `MemorySummarizer` embeddings that no
 *        run causes (EXEMPT below). Per-file literal counts are pinned, so a
 *        rule that matches nothing fails, and a new literal must be looked at.
 *   C-1  `WorkflowPilot.ts` and `runAgentKit.ts`: each memory entry point is
 *        called exactly once per file, and passes the run's ids where they
 *        enter (C-2):
 *          - `buildMemoryContext(` and `extractMemoriesFromExecution(` take an
 *            attribution argument;
 *          - `summarizeExecution(`'s INPUT OBJECT holds `attribution` (inline
 *            in the pilot; the `summarizationInput` variable in AgentKit);
 *          - in AgentKit the ids enter at the `summarizeExecutionAsync(` call,
 *            and the helper hands its own `attribution` parameter on.
 *        `summarizeExecution(` never matches `summarizeExecutionAsync(`.
 *
 * Mechanics (C-3, C-4): CRLF is normalised once before any scan, because the
 * working tree is CRLF and CI is LF. Comments are removed with the shared
 * `stripComments`, which leaves string literals intact (the scan keys on the
 * `'memory_system'` literal). Literal and call bounds come from the shared
 * `extractBracedBody` and `matchParen`; positions are confirmed as code on the
 * `blankStringLiterals` scaffold. Planted samples prove each rule fires,
 * including one with Windows line endings.
 *
 * No regex here uses a word-boundary or digit escape: a backslash before a hex
 * digit in a file Tailwind scans breaks `next build`. Negated character
 * classes and lookarounds do the same job.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import {
  blankStringLiterals,
  extractBracedBody,
  matchParen,
  stripComments,
} from '@/tests/helpers/source-scan';

const ROOT = join(__dirname, '..', '..', '..');
const ID = '[A-Za-z0-9_$]';

// ─── Shared primitives ──────────────────────────────────────────────────────

interface Prepared {
  /** Comments removed, strings intact. */
  code: string;
  /** Same length as `code`, string contents blanked. */
  scaffold: string;
}

function prepare(source: string): Prepared {
  const code = stripComments(source.replace(/\r\n/g, '\n'));
  return { code, scaffold: blankStringLiterals(code) };
}

/**
 * The object literal opening at `brace`, using the shared, string-aware brace
 * matcher. `extractBracedBody` returns the `{ … }` that follows a parameter
 * list, so an empty `()` placed in front makes the literal that "body".
 */
function literalAt(code: string, brace: number): { start: number; end: number; text: string } | null {
  const body = extractBracedBody(`()${code.slice(brace)}`, 0);
  if (body === null) return null;
  return { start: brace, end: brace + body.length, text: body };
}

/** The innermost object literal that encloses `pos`. */
function enclosingLiteral(p: Prepared, pos: number): { start: number; end: number; text: string } | null {
  let brace = p.scaffold.lastIndexOf('{', pos);
  for (let tries = 0; brace !== -1 && tries < 50; tries++) {
    const lit = literalAt(p.code, brace);
    if (lit && lit.end > pos) return lit;
    brace = p.scaffold.lastIndexOf('{', brace - 1);
  }
  return null;
}

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

// ─── L-1: call-context literals ─────────────────────────────────────────────

const FEATURE_RE = /feature\s*:\s*'(memory_system|ai_processing)'/g;
const SYSTEM_OWNER_RE = /userId\s*:\s*'system'/;
const AGENT_RE = new RegExp(`(?<!${ID})agent_id\\s*:`);
const SESSION_RE = new RegExp(`(?<![A-Za-z0-9_$.])sessionId(?!${ID})\\s*[:,}]`);
const RUN_FIELDS_RE = /\.\.\.runCallFields\s*\(/;
const ACTIVITY_RE = /activity_type\s*:\s*'([^']*)'/;

/**
 * Contexts no run causes, so they stay on the platform account and carry no
 * run ids. Keyed on file and activity type.
 */
const EXEMPT: Record<string, Record<string, string>> = {
  'lib/memory/MemorySummarizer.ts': {
    batch_embedding:
      'generateEmbeddingsBatch: a maintenance batch over many memories, no caller on a run path',
    single_embedding:
      'generateEmbedding: called by memory consolidation, which is scheduled, not caused by a run',
  },
};

interface LiteralVerdict {
  line: number;
  feature: string;
  activity: string | null;
  exempt: boolean;
  problems: string[];
}

function scanLiterals(source: string, file: string): LiteralVerdict[] {
  const p = prepare(source);
  const out: LiteralVerdict[] = [];
  const re = new RegExp(FEATURE_RE.source, 'g');
  for (let m = re.exec(p.code); m; m = re.exec(p.code)) {
    // A match inside a string is not a context key.
    if (!p.scaffold.startsWith('feature', m.index)) continue;
    const line = lineAt(p.code, m.index);
    const lit = enclosingLiteral(p, m.index);
    if (!lit) {
      out.push({ line, feature: m[1], activity: null, exempt: false, problems: ['unparseable literal'] });
      continue;
    }
    const activity = ACTIVITY_RE.exec(lit.text)?.[1] ?? null;
    const exempt = activity !== null && EXEMPT[file]?.[activity] !== undefined;
    const problems: string[] = [];
    if (!exempt) {
      if (SYSTEM_OWNER_RE.test(lit.text)) problems.push("userId: 'system'");
      if (!AGENT_RE.test(lit.text)) problems.push('no agent_id');
      if (!SESSION_RE.test(lit.text) && !RUN_FIELDS_RE.test(lit.text)) {
        problems.push('no sessionId or ...runCallFields(');
      }
    }
    out.push({ line, feature: m[1], activity, exempt, problems });
  }
  return out;
}

const LITERAL_FILES: Record<string, { memory_system: number; ai_processing: number }> = {
  'lib/pilot/StepExecutor.ts': { memory_system: 0, ai_processing: 1 },
  'lib/memory/MemorySummarizer.ts': { memory_system: 4, ai_processing: 0 },
  'lib/memory/UserMemoryService.ts': { memory_system: 1, ai_processing: 0 },
  'lib/memory/MemoryInjector.ts': { memory_system: 1, ai_processing: 0 },
  'lib/agentkit/runAgentKit.ts': { memory_system: 0, ai_processing: 0 },
};

// ─── C-1: call sites where the run's ids enter ──────────────────────────────

interface CallSite {
  line: number;
  /** The argument text, comments removed, strings intact. */
  args: string;
}

/** Calls of `name(`, not definitions, and not a longer identifier. */
function callSites(p: Prepared, name: string): CallSite[] {
  const re = new RegExp(`(?<!${ID})${name}\\s*\\(`, 'g');
  const out: CallSite[] = [];
  for (let m = re.exec(p.scaffold); m; m = re.exec(p.scaffold)) {
    const before = p.scaffold.slice(Math.max(0, m.index - 40), m.index);
    if (/(?:function|async)\s+$/.test(before)) continue; // a definition
    const open = m.index + m[0].length - 1;
    const end = matchParen(p.scaffold, open);
    out.push({
      line: lineAt(p.code, m.index),
      args: end === -1 ? '' : p.code.slice(open + 1, end - 1),
    });
  }
  return out;
}

/** The parameter list of `function name(`, or null. */
function definitionParams(p: Prepared, name: string): string | null {
  const m = new RegExp(`function\\s+${name}\\s*\\(`).exec(p.scaffold);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const end = matchParen(p.scaffold, open);
  return end === -1 ? null : p.code.slice(open + 1, end - 1);
}

const PASSES_RUN_IDS = (args: string) =>
  new RegExp(`(?<!${ID})sessionId(?!${ID})`).test(args) &&
  new RegExp(`(?<!${ID})executionId(?!${ID})`).test(args);
const NAMES_ATTRIBUTION = (text: string) => new RegExp(`(?<!${ID})attribution(?!${ID})`).test(text);
const HOLDS_ATTRIBUTION_KEY = (text: string) =>
  new RegExp(`(?<!${ID})attribution\\s*[:,}]`).test(text);

/**
 * The input object of a `summarizeExecution(` call: the inline literal, or the
 * literal assigned to the variable passed.
 */
function summaryInputLiteral(p: Prepared, args: string): string | null {
  const trimmed = args.trim();
  // The first argument only: an inline literal, or a variable name.
  if (trimmed.startsWith('{')) return literalAt(trimmed, 0)?.text ?? null;
  const name = new RegExp(`^(${ID}+)`).exec(trimmed)?.[1];
  if (!name) return null;
  const decl = new RegExp(`(?:const|let)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=\\s*\\{`).exec(p.scaffold);
  if (!decl) return null;
  return literalAt(p.code, decl.index + decl[0].length - 1)?.text ?? null;
}

interface CallVerdicts {
  counts: Record<string, number>;
  problems: string[];
}

function scanPilotCalls(source: string): CallVerdicts {
  const p = prepare(source);
  const build = callSites(p, 'buildMemoryContext');
  const extract = callSites(p, 'extractMemoriesFromExecution');
  const summary = callSites(p, 'summarizeExecution');
  const summaryAsync = callSites(p, 'summarizeExecutionAsync');
  const problems: string[] = [];
  for (const c of build) if (!PASSES_RUN_IDS(c.args)) problems.push(`${c.line}: buildMemoryContext without run ids`);
  for (const c of extract) if (!PASSES_RUN_IDS(c.args)) problems.push(`${c.line}: extractMemoriesFromExecution without run ids`);
  for (const c of summary) {
    const input = summaryInputLiteral(p, c.args);
    if (!input || !HOLDS_ATTRIBUTION_KEY(input) || !PASSES_RUN_IDS(input)) {
      problems.push(`${c.line}: summarizeExecution input without attribution`);
    }
  }
  return {
    counts: {
      buildMemoryContext: build.length,
      extractMemoriesFromExecution: extract.length,
      summarizeExecution: summary.length,
      summarizeExecutionAsync: summaryAsync.length,
    },
    problems,
  };
}

function scanAgentKitCalls(source: string): CallVerdicts {
  const p = prepare(source);
  const build = callSites(p, 'buildMemoryContext');
  const extract = callSites(p, 'extractMemoriesFromExecution');
  const summary = callSites(p, 'summarizeExecution');
  const summaryAsync = callSites(p, 'summarizeExecutionAsync');
  const helperParams = definitionParams(p, 'summarizeExecutionAsync');
  const problems: string[] = [];
  for (const c of build) if (!PASSES_RUN_IDS(c.args)) problems.push(`${c.line}: buildMemoryContext without run ids`);
  for (const c of summaryAsync) if (!PASSES_RUN_IDS(c.args)) problems.push(`${c.line}: summarizeExecutionAsync without run ids`);
  if (helperParams === null || !NAMES_ATTRIBUTION(helperParams)) {
    problems.push('summarizeExecutionAsync has no attribution parameter');
  }
  for (const c of summary) {
    const input = summaryInputLiteral(p, c.args);
    if (!input || !HOLDS_ATTRIBUTION_KEY(input)) problems.push(`${c.line}: summarizeExecution input without attribution`);
  }
  for (const c of extract) if (!NAMES_ATTRIBUTION(c.args)) problems.push(`${c.line}: extractMemoriesFromExecution without attribution`);
  return {
    counts: {
      buildMemoryContext: build.length,
      extractMemoriesFromExecution: extract.length,
      summarizeExecution: summary.length,
      summarizeExecutionAsync: summaryAsync.length,
    },
    problems,
  };
}

const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

// ─── Planted samples: each rule fires ───────────────────────────────────────

describe('planted samples: the rules fire', () => {
  const GOOD = [
    'const ctx: CallContext = {',
    "  userId,",
    "  feature: 'memory_system',",
    "  activity_type: 'x',",
    '  agent_id: agentId,',
    '  ...runCallFields(attribution),',
    '};',
  ].join('\n');

  it('a well-formed literal passes', () => {
    const v = scanLiterals(GOOD, 'sample.ts');
    expect(v).toHaveLength(1);
    expect(v[0].problems).toEqual([]);
  });

  it("flags userId: 'system'", () => {
    const v = scanLiterals(GOOD.replace('  userId,', "  userId: 'system',"), 'sample.ts');
    expect(v[0].problems).toContain("userId: 'system'");
  });

  it('flags a missing agent_id (C-1)', () => {
    const v = scanLiterals(GOOD.replace('  agent_id: agentId,\n', ''), 'sample.ts');
    expect(v[0].problems).toContain('no agent_id');
  });

  it('flags a literal with no run id', () => {
    const v = scanLiterals(GOOD.replace('  ...runCallFields(attribution),\n', ''), 'sample.ts');
    expect(v[0].problems).toContain('no sessionId or ...runCallFields(');
  });

  it('accepts sessionId as the run id, and an ai_processing literal', () => {
    const src = GOOD.replace("'memory_system'", "'ai_processing'").replace(
      '  ...runCallFields(attribution),',
      '  sessionId: context.sessionId,'
    );
    const v = scanLiterals(src, 'sample.ts');
    expect(v[0].feature).toBe('ai_processing');
    expect(v[0].problems).toEqual([]);
  });

  it('finds the outer literal when a nested object comes before the feature key', () => {
    const src = GOOD.replace('  userId,', "  userId: 'system',\n  meta: { a: 1 },");
    const v = scanLiterals(src, 'sample.ts');
    expect(v[0].problems).toContain("userId: 'system'");
  });

  it('ignores a feature key inside a comment or a string', () => {
    const src = [
      "// feature: 'memory_system', userId: 'system'",
      "const s = \"feature: 'memory_system'\";",
    ].join('\n');
    expect(scanLiterals(src, 'sample.ts')).toHaveLength(0);
  });

  it('exempts only the named activity types in the named file', () => {
    const batch = GOOD.replace("activity_type: 'x'", "activity_type: 'batch_embedding'").replace(
      '  userId,',
      "  userId: 'system',"
    );
    expect(scanLiterals(batch, 'lib/memory/MemorySummarizer.ts')[0].exempt).toBe(true);
    expect(scanLiterals(batch, 'lib/memory/MemoryInjector.ts')[0].problems).toContain("userId: 'system'");
  });

  it('gives the same verdict on a sample with Windows line endings (C-3)', () => {
    const bad = GOOD.replace('  userId,', "  userId: 'system',");
    const crlf = bad.replace(/\n/g, '\r\n');
    expect(crlf).toContain('\r\n');
    expect(scanLiterals(crlf, 'sample.ts')).toEqual(scanLiterals(bad, 'sample.ts'));
    expect(scanLiterals(crlf, 'sample.ts')[0].problems).toContain("userId: 'system'");
  });

  it('the summarizeExecution( pin does not match summarizeExecutionAsync( (C-2c)', () => {
    const p = prepare('summarizeExecutionAsync(a, b, { sessionId, executionId });');
    expect(callSites(p, 'summarizeExecution')).toHaveLength(0);
    expect(callSites(p, 'summarizeExecutionAsync')).toHaveLength(1);
  });

  it('does not count a definition as a call site', () => {
    const p = prepare('async function summarizeExecutionAsync(a, attribution) {}\nsummarizeExecutionAsync(x);');
    expect(callSites(p, 'summarizeExecutionAsync')).toHaveLength(1);
  });

  it('flags pilot call sites that drop the run ids', () => {
    const src = [
      'memoryInjector.buildMemoryContext(agent.id, userId, { userInput });',
      'svc.extractMemoriesFromExecution(userId, agent.id, executionId, a, b, c, d);',
      'await memorySummarizer.summarizeExecution({ execution_id: executionId, agent_id: agentId });',
    ].join('\n');
    const v = scanPilotCalls(src);
    expect(v.problems).toEqual([
      '1: buildMemoryContext without run ids',
      '2: extractMemoriesFromExecution without run ids',
      '3: summarizeExecution input without attribution',
    ]);
  });

  it('checks the summary input object, not a second argument (C-2b)', () => {
    const src = [
      'const summarizationInput = { execution_id: uuidv4(), agent_id: agent.id };',
      'await summarizer.summarizeExecution(summarizationInput, attribution);',
    ].join('\n');
    expect(scanAgentKitCalls(src).problems).toContain('2: summarizeExecution input without attribution');

    const fixed = src.replace('agent_id: agent.id }', 'agent_id: agent.id, attribution }');
    expect(scanAgentKitCalls(fixed).problems).not.toContain('2: summarizeExecution input without attribution');

    // Inline form: ids in a second argument do not count; ids in the literal do.
    const inlineBad = 'summarizer.summarizeExecution({ agent_id: a }, { sessionId: s, executionId: e });';
    expect(scanPilotCalls(inlineBad).problems).toEqual(['1: summarizeExecution input without attribution']);
    const inlineGood =
      'summarizer.summarizeExecution({ agent_id: a, attribution: { sessionId: s, executionId: e } });';
    expect(scanPilotCalls(inlineGood).problems).toEqual([]);
  });

  it('flags an AgentKit helper call or parameter list without attribution', () => {
    const src = [
      'async function summarizeExecutionAsync(supabase, agent) {',
      '  await userMemoryService.extractMemoriesFromExecution(userId, agent.id, id, a, b, c, d);',
      '}',
      'summarizeExecutionAsync(supabase, agent);',
    ].join('\n');
    const v = scanAgentKitCalls(src);
    expect(v.problems).toEqual(
      expect.arrayContaining([
        '4: summarizeExecutionAsync without run ids',
        'summarizeExecutionAsync has no attribution parameter',
        '2: extractMemoriesFromExecution without attribution',
      ])
    );
  });
});

// ─── The real files ─────────────────────────────────────────────────────────

describe('L-1: run-path AI call contexts carry the owner, the agent and the run', () => {
  for (const [file, expected] of Object.entries(LITERAL_FILES)) {
    describe(file, () => {
      const lf = read(file).replace(/\r\n/g, '\n');
      const verdicts = scanLiterals(lf, file);

      it('has the pinned number of context literals', () => {
        expect({
          memory_system: verdicts.filter((v) => v.feature === 'memory_system').length,
          ai_processing: verdicts.filter((v) => v.feature === 'ai_processing').length,
        }).toEqual(expected);
      });

      it('every non-exempt literal is attributed', () => {
        expect(verdicts.filter((v) => v.problems.length > 0)).toEqual([]);
      });

      it('gives the same verdicts on a CRLF copy', () => {
        expect(scanLiterals(lf.replace(/\n/g, '\r\n'), file)).toEqual(verdicts);
      });
    });
  }

  it('exempts exactly the two named MemorySummarizer embeddings', () => {
    const file = 'lib/memory/MemorySummarizer.ts';
    const exempt = scanLiterals(read(file), file)
      .filter((v) => v.exempt)
      .map((v) => v.activity)
      .sort();
    expect(exempt).toEqual(Object.keys(EXEMPT[file]).sort());
  });

  it('the pinned totals are six memory literals and one workflow-step literal', () => {
    const totals = Object.values(LITERAL_FILES).reduce(
      (acc, e) => ({ m: acc.m + e.memory_system, a: acc.a + e.ai_processing }),
      { m: 0, a: 0 }
    );
    expect(totals).toEqual({ m: 6, a: 1 });
  });
});

describe('C-1: the run ids enter at every memory call site', () => {
  it('WorkflowPilot: one site per entry point, each passing the run ids', () => {
    const v = scanPilotCalls(read('lib/pilot/WorkflowPilot.ts'));
    expect(v.counts).toEqual({
      buildMemoryContext: 1,
      extractMemoriesFromExecution: 1,
      summarizeExecution: 1,
      summarizeExecutionAsync: 0,
    });
    expect(v.problems).toEqual([]);
  });

  it('runAgentKit: one site per entry point, the ids entering at summarizeExecutionAsync(', () => {
    const v = scanAgentKitCalls(read('lib/agentkit/runAgentKit.ts'));
    expect(v.counts).toEqual({
      buildMemoryContext: 1,
      extractMemoriesFromExecution: 1,
      summarizeExecution: 1,
      summarizeExecutionAsync: 1,
    });
    expect(v.problems).toEqual([]);
  });
});

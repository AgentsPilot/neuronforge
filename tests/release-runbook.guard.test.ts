/**
 * docs/runbooks/RELEASE_RUNBOOK.md, the RM agent file and the pointers to them.
 *
 * The runbook is a list of commands an agent runs against `production`. An edit
 * that adds an auto-merge, a local tag, a loose tag glob or a step that lets
 * GitHub pick the previous tag is exactly the drift that does harm, and nothing
 * fails until a release goes wrong. This guard fails on the next PR instead.
 * R11.2: docs/workplans/r11-2-release-runbook-workplan.md (SA rulings SA-R2-1 to
 * SA-R2-11; the guard table there and in the SA review). R11.3 adds the hotfix and
 * merge-back blocks: docs/workplans/r11-3-hotfix-merge-back-workplan.md (SA-R3-1 to
 * SA-R3-10). Every R11.3 allowance is an exact pin, never a looser pattern.
 *
 * "Scanned" text is every line of every code fence (whatever its info string)
 * plus every inline code span outside the fences, so a command cannot hide in
 * prose. Every file is split on /\r?\n/: four of these files are CRLF on Windows
 * checkouts.
 *
 * This file holds no backslash followed by a hex digit: Tailwind scans tests/.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const RUNBOOK = 'docs/runbooks/RELEASE_RUNBOOK.md';
const SMOKE_RUNBOOK = 'docs/runbooks/RELEASE_SMOKE_RUNBOOK.md';
const RM_FILE = '.claude/agents/release-manager.md';
const TL_FILE = '.claude/agents/team-leader.md';
const LIFECYCLE = 'docs/DEVELOPMENT_LIFECYCLE.md';
const RELEASE_YML = '.github/release.yml';
const RUNBOOK_LINK = '/docs/runbooks/RELEASE_RUNBOOK.md';

/** C-3's CalVer pattern, written with [.] because Git Bash collapses a double backslash (SA-R2-5). */
const CALVER = '^v[0-9]{4}[.][0-9]{2}[.][0-9]{2}([.][0-9]+)?$';
const BACKSLASH = String.fromCharCode(92);

function readText(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function readLines(relativePath: string): string[] {
  return readText(relativePath).split(/\r?\n/);
}

interface Split {
  fenceLines: string[];
  /** For each entry of fenceLines, the number of the fence it sits in. */
  fenceBlock: number[];
  outsideLines: string[];
}

/** Separates the lines inside code fences (any info string) from the rest. */
function splitFences(lines: string[]): Split {
  const fenceLines: string[] = [];
  const fenceBlock: number[] = [];
  const outsideLines: string[] = [];
  let fence: string | null = null;
  let block = 0;
  for (const line of lines) {
    const open = /^(`{3,})/.exec(line);
    if (fence === null && open) {
      fence = open[1];
      block += 1;
    } else if (fence !== null && line.startsWith(fence) && line.slice(fence.length).trim() === '') {
      fence = null;
    } else if (fence !== null) {
      fenceLines.push(line);
      fenceBlock.push(block);
    } else {
      outsideLines.push(line);
    }
  }
  if (fence !== null) throw new Error('Unclosed code fence');
  return { fenceLines, fenceBlock, outsideLines };
}

function inlineCode(lines: string[]): string[] {
  const spans: string[] = [];
  for (const line of lines) {
    for (const match of line.matchAll(/`([^`]+)`/g)) spans.push(match[1]);
  }
  return spans;
}

const runbookLines = readLines(RUNBOOK);
const runbookSplit = splitFences(runbookLines);
/** Every fence line plus every inline code span: where a command could be. */
const scanned = [...runbookSplit.fenceLines, ...inlineCode(runbookSplit.outsideLines)];

/** The lines of a section: from the first line starting with `start` to the first later line matching `end`. */
function sectionFrom(lines: string[], start: string, end: RegExp): string[] {
  const first = lines.findIndex(line => line.startsWith(start));
  if (first === -1) throw new Error(`Section not found: ${start}`);
  const rest = lines.slice(first + 1);
  const stop = rest.findIndex(line => end.test(line));
  return stop === -1 ? rest : rest.slice(0, stop);
}

/**
 * A unit that can write through `gh api`: an explicit method, or a field or input flag,
 * which makes gh send a POST with no --method at all. A short-flag cluster holding f or F
 * counts too (pflag reads -if as -i -f), also when quoted ("-fref=…").
 */
const WRITE_UNIT = /--method|(^|[ "'])-[A-Za-z]*[fF]|--field|--raw-field|--input/;

/** The two lines that must sit right before every gh release create, in the same block (C-5, SA-C1). */
const TAG_ABSENT_READ = `t="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/$V" --jq '[.[] | select(.ref == "refs/tags/'"$V"'")] | length')" || { echo "NOT READ"; exit 1; }`;
const TAG_ABSENT_REFUSE = '[ "$t" = 0 ] || { echo "REFUSED: tag $V already exists"; exit 1; }';

const KEYWORDS = ['release-baseline', 'release-cut', 'release-ready', 'release-publish', 'release-rolled-back'];
const HOTFIX_KEYWORDS = ['hotfix-cut', 'hotfix-open', 'hotfix-publish', 'hotfix-merge-back', 'hotfix-close'];

/**
 * The only refs a write may create, and the only refs a DELETE may remove (C-5, SA-R3-6 a, b).
 * A merge-back branch is named by MB: the slug, or the slug with -2 when a squashed
 * merge-back is repaired (SA-C3-2).
 */
const REF_CREATES = ['-f ref="refs/heads/release/$V"', '-f ref="refs/heads/hotfix/$SLUG"', '-f ref="refs/heads/merge-back/$MB"'];
const DELETE_PATHS = [
  '"repos/{owner}/{repo}/git/refs/heads/release/$V"',
  '"repos/{owner}/{repo}/git/refs/heads/hotfix/$SLUG"',
  '"repos/{owner}/{repo}/git/refs/heads/merge-back/$MB"',
];

/** H7b's merge of main into merge-back/<MB>: the one unit allowed to name the merges endpoint (HX-1, SA-R3-6 c). */
const MERGES_POST = `if ! gh api --method POST 'repos/{owner}/{repo}/merges' -f base="merge-back/$MB" -f head="$MAIN" -f commit_message="Merge main into merge-back/$MB" --silent; then`;

/**
 * QA-H-3's allow-lists. git: the read subcommands step 4d uses (fetch is further held to
 * --no-tags). gh: the subcommands the runbook uses. gh api writes: one exact endpoint
 * each, the pinned creates and deletes, plus the notes preview of R-5 and R-5b.
 */
const GIT_READS = ['fetch', 'rev-parse', 'cat-file', 'diff', 'grep'];
const GH_COMMANDS = ['api', 'label list', 'pr checks', 'pr edit', 'pr list', 'pr ready', 'pr view', 'release create', 'release edit', 'release view'];
const WRITE_ENDPOINTS = [
  `'repos/{owner}/{repo}/git/refs'`,
  `'repos/{owner}/{repo}/pulls'`,
  `'repos/{owner}/{repo}/merges'`,
  `'repos/{owner}/{repo}/releases/generate-notes'`,
  ...DELETE_PATHS,
];

/** H7a and H8b: MB may be only the slug, or the slug with -2 (SA-C3-2). */
const MB_CHECK = '[ "$MB" = "$SLUG" ] || [ "$MB" = "$SLUG-2" ] || { echo "REFUSED: MB is neither the slug nor the slug with -2"; exit 1; }';

/** The fenced blocks of the runbook, each as its list of lines. */
const runbookBlocks: string[][] = (() => {
  const blocks = new Map<number, string[]>();
  runbookSplit.fenceLines.forEach((line, index) => {
    const block = runbookSplit.fenceBlock[index];
    blocks.set(block, [...(blocks.get(block) ?? []), line]);
  });
  return [...blocks.values()];
})();

/** The one block whose first line starts with `prefix` (for example "# H7b"). */
function blockStarting(prefix: string): string[] {
  const found = runbookBlocks.filter(lines => lines[0].startsWith(`${prefix}:`) || lines[0] === prefix);
  if (found.length !== 1) throw new Error(`Expected one block starting ${prefix}, found ${found.length}`);
  return found[0];
}

/**
 * QA-H-7: the allow-lists read shell words, not raw text. A command is split the way bash
 * splits it: runs of spaces, tabs and newlines end a word; quotes are removed ('x', "x" and
 * partial forms such as g"it"); a backslash keeps the next character and a backslash-newline
 * joins two lines; ; | & < > ( ) and a backtick end a word and stand alone as operators;
 * $( … ) and a backtick pair are command substitutions, also inside double quotes
 * (SA-C3-5); $'…' and $"…" read as plain quotes (N-9); and # at the start of a word
 * begins a comment. A command name is compared in lower case, as a Windows file system
 * finds GIT and GH (SA-C3-4); subcommands stay case-sensitive, as git and gh read them.
 *
 * SA ruled this the ceiling (SA-C3-7): the splitter does not grow again. Out of its reach,
 * and left to review:
 * - the escapes inside $'…' (for example an escaped letter spelling git);
 * - a Windows path with backslashes in single quotes ('C:…bin…git.exe'), since bash keeps
 *   the backslashes and the name match splits only on /;
 * - a here-doc body, or any text built at run time, fed to a shell (bash <<EOF, printf … |
 *   bash); a here-doc body in a fence is still read as ordinary command lines;
 * - variable indirection (c=git; $c push);
 * - a command name made by a substitution ($(echo git) push), beyond the bare git it
 *   leaves inside the substitution, which is itself a finding (SA-C3-6 a);
 * - brace expansion ({git,} push);
 * - a program that runs a string for you (env -S, watch, su -c).
 */
interface Word {
  text: string;
  op: boolean;
}

function shellWords(text: string): Word[] {
  const words: Word[] = [];
  const stack: Array<'dq' | 'sub' | 'bt'> = [];
  let current = '';
  let open = false;
  let resumed = false;
  const end = () => {
    if (open) words.push({ text: current, op: false });
    current = '';
    open = false;
  };
  const operator = (value: string) => {
    end();
    words.push({ text: value, op: true });
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (stack[stack.length - 1] === 'dq') {
      if (c === '"') {
        stack.pop();
        // "" is an empty word, but the quote that closes after a substitution adds none.
        if (!resumed) open = true;
        resumed = false;
        i += 1;
      } else if (c === BACKSLASH && next !== '' && ['"', '$', '`', BACKSLASH].includes(next)) {
        current += next;
        open = true;
        i += 2;
      } else if (c === '$' && next === '(') {
        operator('$(');
        stack.push('sub');
        i += 2;
      } else if (c === '`') {
        // A backtick substitution, the same case as $( … ) (SA-C3-5).
        operator(c);
        stack.push('bt');
        i += 1;
      } else {
        current += c;
        open = true;
        i += 1;
      }
      continue;
    }
    if (c === '$' && (next === "'" || next === '"')) {
      // $'…' and $"…" are quotes to bash; their escapes and translation are not read (N-9).
      i += 1;
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1);
      const stop = close === -1 ? text.length : close;
      current += text.slice(i + 1, stop);
      open = true;
      i = stop + 1;
    } else if (c === '"') {
      stack.push('dq');
      open = true;
      i += 1;
    } else if (c === BACKSLASH) {
      if (next !== '\n') {
        current += next;
        open = true;
      }
      i += 2;
    } else if (c === ' ' || c === '\t' || c === '\n') {
      end();
      i += 1;
    } else if (c === '#' && !open) {
      const newline = text.indexOf('\n', i);
      i = newline === -1 ? text.length : newline;
    } else if (c === '$' && next === '(') {
      operator('$(');
      stack.push('sub');
      i += 2;
    } else if (c === ')') {
      operator(')');
      if (stack[stack.length - 1] === 'sub') {
        stack.pop();
        // Back inside the double quotes the substitution sat in.
        if (stack[stack.length - 1] === 'dq') resumed = true;
      }
      i += 1;
    } else if (c === '`') {
      operator(c);
      if (stack[stack.length - 1] === 'bt') {
        stack.pop();
        if (stack[stack.length - 1] === 'dq') resumed = true;
      } else stack.push('bt');
      i += 1;
    } else if (';|&<>('.includes(c)) {
      operator(c);
      i += 1;
    } else {
      current += c;
      open = true;
      i += 1;
    }
  }
  end();
  return words;
}

/** The simple commands in a unit: runs of words between operators. */
function shellCommands(text: string): string[][] {
  const commands: string[][] = [[]];
  for (const word of shellWords(text)) {
    if (word.op) commands.push([]);
    else commands[commands.length - 1].push(word.text);
  }
  return commands.filter(command => command.length > 0);
}

interface Invocation {
  tool: 'gh' | 'git';
  args: string[];
  unit: string;
}

/**
 * Every gh or git run in a unit, wherever it sits in its command (after env, command,
 * xargs or an assignment too), spelled with any quoting or path (/usr/bin/git, "git").
 */
function invocations(unit: string): Invocation[] {
  const found: Invocation[] = [];
  for (const command of shellCommands(unit)) {
    command.forEach((word, index) => {
      const name = commandName(word);
      if (name === 'gh' || name === 'git') found.push({ tool: name, args: command.slice(index + 1), unit });
    });
  }
  return found;
}

/** The program a word names: its basename without .exe, in lower case (SA-C3-4). */
function commandName(word: string): string {
  return word.replace(/^.*[/]/, '').toLowerCase().replace(/[.]exe$/, '');
}

/**
 * A gh or git with no words after it is prose only when it is the whole unit (`gh`).
 * Anywhere else its words come from elsewhere (… | xargs git), so it is a finding (SA-C3-6 a).
 */
function isProseName(call: Invocation): boolean {
  const commands = shellCommands(call.unit);
  return call.args.length === 0 && commands.length === 1 && commands[0].length === 1;
}

const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh'];

/**
 * eval, and a shell given its script as a string (-c, also in a cluster such as -ec), run
 * words the splitter keeps as one, so neither may appear. bash <file> stays allowed (SA-C3-6 b).
 */
function stringRunners(unit: string): string[] {
  const problems: string[] = [];
  for (const command of shellCommands(unit)) {
    command.forEach((word, index) => {
      if (word === 'eval') problems.push(`eval: ${unit}`);
      if (SHELLS.includes(commandName(word)) && command.slice(index + 1).some(arg => /^-[A-Za-z]*c[A-Za-z]*$/.test(arg))) {
        problems.push(`${word} -c: ${unit}`);
      }
    });
  }
  return problems;
}

/**
 * N-7: git fetch takes --no-tags, the remote and plain branch names; no other option and no
 * refspec (+ or :). N-10: nor the word tag, since tag <name> is short for a refspec that
 * writes a local tag.
 */
function fetchProblems(call: Invocation): string[] {
  return call.args
    .slice(1)
    .filter(word => word !== '--no-tags' && word !== 'origin' && (word === '' || word === 'tag' || word.startsWith('-') || /[+:]/.test(word)))
    .map(word => `git fetch takes ${word || 'an empty word'}: ${call.unit}`);
}

/** The fence lines of a document, with backslash-newline continuations joined, plus its inline code. */
function commandUnits(split: Split): string[] {
  const units: string[] = [];
  split.fenceLines.forEach((line, index) => {
    const previous = units.length - 1;
    const continues =
      index > 0 && split.fenceBlock[index] === split.fenceBlock[index - 1] && split.fenceLines[index - 1].endsWith(BACKSLASH);
    if (continues) units[previous] = `${units[previous]}\n${line}`;
    else units.push(line);
  });
  return [...units, ...inlineCode(split.outsideLines)];
}

/** gh api flags that take the next word as their value (unless written --flag=value). */
const API_VALUE_FLAGS = ['--method', '--jq', '--field', '--raw-field', '--header', '--input', '--template', '--hostname', '--cache', '--preview', '-f', '-F'];

interface ApiCall {
  method: string;
  endpoint: string;
  fields: string[];
  shortFlags: string[];
  isWrite: boolean;
  args: string[];
  unit: string;
}

/** A gh api invocation read as words: its method, endpoint, fields and short flags. */
function apiCall(call: Invocation): ApiCall {
  const args = call.args.slice(1);
  let method = '';
  let endpoint = '';
  let hasInput = false;
  const fields: string[] = [];
  const shortFlags: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (word.startsWith('-')) {
      if (!word.startsWith('--')) shortFlags.push(word);
      const [flag, inline] = word.includes('=') && word.startsWith('--') ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)] : [word, undefined];
      const value = inline ?? (API_VALUE_FLAGS.includes(flag) ? args[i + 1] ?? '' : undefined);
      if (inline === undefined && API_VALUE_FLAGS.includes(flag)) i += 1;
      if (flag === '--method') method = (value ?? '').toUpperCase();
      if (['-f', '-F', '--field', '--raw-field'].includes(flag)) fields.push(value ?? '');
      if (flag === '--input') hasInput = true;
    } else if (endpoint === '') endpoint = word;
  }
  const isWrite = (method !== '' && method !== 'GET') || fields.length > 0 || hasInput;
  return { method, endpoint, fields, shortFlags, isWrite, args: call.args, unit: call.unit };
}

/** A word with its quotes removed, as bash passes it on. */
const unquote = (word: string): string => shellWords(word).map(part => part.text).join(' ');

/** The only short flags gh api takes in the runbook: -f and -F, its two field flags (QA-H-6). */
const API_SHORT_FLAGS = ['-f', '-F'];

/** H7b's pinned merges call, as the words gh receives. */
const MERGES_POST_WORDS = invocations(MERGES_POST)[0].args.join(' ');

/** What the gh checks met, so G-4 can prove the parser finds exactly what the runbook runs. */
interface Seen {
  gh: Set<string>;
  endpoints: Set<string>;
  deletes: Set<string>;
  apiShort: Set<string>;
}
const newSeen = (): Seen => ({ gh: new Set(), endpoints: new Set(), deletes: new Set(), apiShort: new Set() });

/**
 * G-4's gh checks on shell words: the subcommand allow-list, the edit flags, and every gh api
 * write (QA-H-3, QA-H-6, QA-H-7). G-1b runs them on RM (1b) as well (N-6).
 */
function ghProblems(calls: Invocation[], seen: Seen): string[] {
  const problems: string[] = [];
  const ghCalls = calls.filter(call => call.tool === 'gh');
  for (const call of ghCalls) {
    if (call.args.length === 0) {
      problems.push(`gh with no words of its own (they come from elsewhere): ${call.unit}`);
      continue;
    }
    const [first, second = ''] = call.args;
    const command = first === 'api' ? 'api' : `${first} ${second}`.trim();
    seen.gh.add(command);
    if (!GH_COMMANDS.includes(command)) problems.push(`gh ${command} is not a command the runbook allows: ${call.unit}`);
    // pr edit only labels a PR or writes its body, release edit only retitles, writes
    // notes or moves the latest mark. Neither takes a short flag: -B is --base (QA-H-6).
    const editFlags: Record<string, string[]> = { 'pr edit': ['--add-label', '--body-file'], 'release edit': ['--title', '--notes-file', '--latest'] };
    if (command in editFlags) {
      for (const word of call.args.slice(2).filter(arg => arg.startsWith('-'))) {
        const flag = word.split('=')[0];
        if (!flag.startsWith('--')) problems.push(`gh ${command} uses the short flag ${word}: ${call.unit}`);
        else if (!editFlags[command].includes(flag)) problems.push(`gh ${command} uses ${flag}: ${call.unit}`);
      }
    }
  }
  for (const call of ghCalls.filter(c => c.args[0] === 'api').map(apiCall)) {
    // gh api takes no short flag but -f and -F (QA-H-6), and every --method is POST or DELETE.
    for (const flag of call.shortFlags) {
      seen.apiShort.add(flag);
      if (!API_SHORT_FLAGS.includes(flag)) problems.push(`gh api uses the short flag ${flag}: ${call.unit}`);
    }
    if (call.method !== '' && call.method !== 'POST' && call.method !== 'DELETE') problems.push(`gh api --method ${call.method}: ${call.unit}`);
    if (call.method === 'DELETE') {
      seen.deletes.add(`"${call.endpoint}"`);
      if (!DELETE_PATHS.includes(`"${call.endpoint}"`) || call.fields.length > 0) problems.push(`DELETE not on an allowed branch path (as shell words): ${call.unit}`);
      continue;
    }
    if (!call.isWrite) continue;
    // Every write names one exact allowed endpoint (QA-H-3), read as a word.
    seen.endpoints.add(call.endpoint);
    if (!WRITE_ENDPOINTS.map(unquote).includes(call.endpoint)) problems.push(`gh api write to an endpoint the runbook does not allow (${call.endpoint}): ${call.unit}`);
    if (call.endpoint === unquote(WRITE_ENDPOINTS[0])) {
      // A ref create: exactly one allowed ref and a sha, nothing naming production or main.
      const refs = call.fields.filter(field => field.startsWith('ref='));
      const ok =
        call.fields.length === 2 &&
        refs.length === 1 &&
        REF_CREATES.map(ref => unquote(ref.replace('-f ', ''))).includes(refs[0]) &&
        call.fields.some(field => field.startsWith('sha=')) &&
        !call.args.some(arg => arg.includes('production') || arg.includes('main'));
      if (!ok) problems.push(`ref write not an allowed branch create (as shell words): ${call.unit}`);
    }
    if (call.endpoint === unquote(WRITE_ENDPOINTS[2]) && call.args.join(' ') !== MERGES_POST_WORDS) problems.push(`merges call is not H7b's pinned call (as shell words): ${call.unit}`);
  }
  return problems;
}

const runbookUnits = commandUnits(runbookSplit);
const runbookCalls = runbookUnits.flatMap(invocations).filter(call => !isProseName(call));
const runbookApiCalls = runbookCalls.filter(call => call.tool === 'gh' && call.args[0] === 'api').map(apiCall);

describe('release runbook guard (R11.2, R11.3)', () => {
  it('G-1: the RM file names the five keywords, links the runbook and drops the R11.1-era placeholder (AC-3)', () => {
    const rm = readText(RM_FILE);
    expect(rm).not.toContain('R11 adds the full release procedure here');
    expect(rm).toContain(`(${RUNBOOK_LINK})`);
    for (const keyword of KEYWORDS) expect(rm).toContain('`' + keyword + '`');
  });

  it('G-1b: the RM file names the five hotfix keywords, and its hotfix block pushes plainly and never to production (FR23, SA-R3-7, QA-H-4)', () => {
    const rm = readText(RM_FILE);
    for (const keyword of HOTFIX_KEYWORDS) expect(rm).toContain('`' + keyword + '`');
    expect(rm).not.toContain('R11.3 adds your steps');
    // fix/ is for fixes into main; a production hotfix is hotfix/<slug> (SA's R11.2 suggestion).
    expect(rm).not.toContain('for hotfixes');
    const block = splitFences(sectionFrom(readLines(RM_FILE), '### (1b) Hotfix and merge-back branches', /^#{1,3} /));
    // Every push in (1b), in a fence or in inline code and however git is spelled before
    // it (git -C . push …), is one of the two plain pushes (QA-H-4).
    const units1b = [...block.fenceLines, ...inlineCode(block.outsideLines)];
    expect(units1b.filter(unit => /(^|[ ])push( |$)/.test(unit))).toEqual([
      'git push origin hotfix/[slug]',
      'git push origin merge-back/[slug]',
    ]);
    expect(block.fenceLines.filter(line => /--force|(^| )-f( |$)|[+]|HEAD:|production/.test(line))).toEqual([]);
    // The same as shell words (QA-H-7): however git is quoted or spaced, its one push in
    // each place is one of the two plain lines, and no git there takes -c or an alias,
    // which could make any other word run a push.
    const units1bWords = commandUnits(block);
    const allCalls1b = units1bWords.flatMap(invocations).filter(call => !isProseName(call));
    const calls1b = allCalls1b.filter(call => call.tool === 'git');
    expect(calls1b.length).toBeGreaterThan(0);
    // No bare git fed its words from elsewhere (SA-C3-6 a), no option before the subcommand
    // (-c, -C, --config-env …) and no alias anywhere. A -c after the subcommand is that
    // subcommand's own flag (the prose's `git switch -c`).
    expect(calls1b.filter(call => call.args.length === 0 || call.args[0].startsWith('-') || call.args.some(arg => arg.includes('alias'))).map(call => call.unit)).toEqual([]);
    // No eval and no shell -c (SA-C3-6 b), and fetch takes no refspec (N-7).
    expect(units1bWords.flatMap(stringRunners)).toEqual([]);
    expect(calls1b.filter(call => call.args[0] === 'fetch').flatMap(fetchProblems)).toEqual([]);
    // RM (1b) only pushes two branches; every gh step is the runbook's, where G-4, G-5 and
    // G-5b pin it. So (1b) holds no gh call at all, in a fence or in inline code, not even a
    // bare name (QA-H-8). The one exception is the prose's inline "no `gh pr create`", by its
    // exact text; the same line in a fence is not exempt.
    const proseNames = inlineCode(block.outsideLines).filter(unit => unit === 'gh pr create');
    expect(proseNames).toEqual(['gh pr create']);
    const ghUnits1b = [...commandUnits({ ...block, outsideLines: [] }), ...inlineCode(block.outsideLines).filter(unit => unit !== 'gh pr create')];
    expect(ghUnits1b.flatMap(invocations).filter(call => call.tool === 'gh').map(call => call.unit)).toEqual([]);
    expect(calls1b.filter(call => call.args.includes('push')).map(call => ['git', ...call.args].join(' '))).toEqual([
      'git push origin hotfix/[slug]',
      'git push origin merge-back/[slug]',
    ]);
    expect(calls1b.filter(call => call.args.some(arg => /--force|^-f$|^[+]|HEAD:|production/.test(arg))).map(call => call.unit)).toEqual([]);
    const fetches = block.fenceLines.filter(line => line.includes('git fetch'));
    expect(fetches.length).toBe(2);
    for (const line of fetches) expect(line).toContain('--no-tags');
  });

  it('G-2: the RM never-list holds exactly the eleven items of R11-FR25, numbered 1 to 11', () => {
    const section = sectionFrom(readLines(RM_FILE), '### Never on `production` (R11-FR25)', /^#{1,3} /);
    const numbers = section.filter(line => /^[0-9]+[.] /.test(line)).map(line => Number(line.split('.')[0]));
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('G-3: lifecycle section 5 and the TL file both point to the runbook (SA-8, R11-FR26)', () => {
    const five = sectionFrom(readLines(LIFECYCLE), '## 5.', /^### 5[.]1/).join(' ');
    expect(five).toContain(`(${RUNBOOK_LINK})`);
    expect(readText(TL_FILE)).toContain(`(${RUNBOOK_LINK})`);
  });

  it('G-4: no scanned line holds a forbidden command, and every write targets what the runbook allows (R11-FR25, C-5, SA-R2-6, QA-H-2, QA-H-3)', () => {
    const forbidden: RegExp[] = [
      /gh pr merge/,
      // The runbook opens every PR through gh api, where G-14 (a) pins base and head (SA-C3-3).
      /gh pr create/,
      /--auto/,
      /git push/,
      /git tag/,
      /git stash/,
      /git switch/,
      /git checkout/,
      /git reset/,
      /git cherry-pick/,
      /--force/,
      /--generate-notes/,
      /--notes-start-tag/,
      /gh release delete/,
      /graphql/i,
      /mergePullRequest/,
      /enablePullRequestAutoMerge/,
      /enqueuePullRequest/,
      /pulls[/][^ ]*[/]merge/,
      /--method PUT/,
      /PATCH/,
      // -X in any spelling: gh reads -XPUT as -X PUT (QA-H-3).
      /(^|[ "'])-X/,
      /(^|[ ;|&(])(npx )?vercel /,
    ];
    const problems: string[] = [];
    const seenGit = new Set<string>();
    for (const unit of scanned) {
      for (const pattern of forbidden) if (pattern.test(unit)) problems.push(`forbidden ${pattern}: ${unit}`);
      // Every --method, in either the space or the = form and in any case, names POST or
      // DELETE, and a DELETE only ever removes the release, hotfix or merge-back branch,
      // by its exact path (SA-C3, SA-R3-6 b).
      let isDelete = false;
      for (const match of unit.matchAll(/--method([ =]+["']?([A-Za-z]+))?/gi)) {
        const verb = (match[2] ?? '').toUpperCase();
        if (verb !== 'POST' && verb !== 'DELETE') problems.push(`--method ${verb || 'unreadable'}: ${unit}`);
        if (verb === 'DELETE') {
          isDelete = true;
          const target = /--method[ =]+["']?DELETE["']? +([^ ]+)/i.exec(unit)?.[1] ?? '';
          if (!DELETE_PATHS.includes(target)) problems.push(`DELETE not on an allowed branch path: ${unit}`);
        }
      }
      // gh api sends a POST when it has a field, with or without --method, so any write
      // that names git/refs must create exactly one allowed branch ref, and no write may
      // name a tag. Tags are made only by gh release create (C-5, SA-C3, SA-R3-6 a).
      const isWrite = WRITE_UNIT.test(unit);
      if (isWrite && unit.includes('git/refs') && !isDelete) {
        const refs = unit.match(/-f ref="[^"]*"/g) ?? [];
        const ok =
          unit.includes(`'repos/{owner}/{repo}/git/refs'`) &&
          refs.length === 1 &&
          REF_CREATES.includes(refs[0]) &&
          !unit.includes('production') &&
          !unit.includes('main');
        if (!ok) problems.push(`ref write not an allowed branch create: ${unit}`);
      }
      // The merges endpoint is allowed in exactly one unit, H7b's pinned line (HX-1).
      if (/[/]merges/.test(unit) && unit.trim() !== MERGES_POST) problems.push(`merges endpoint outside H7b's pinned line: ${unit}`);
      if (isWrite && unit.includes('refs/tags/')) problems.push(`write names refs/tags/: ${unit}`);
      if (unit.includes('git/tags')) problems.push(`git/tags: ${unit}`);
    }

    // The same checks on shell words (QA-H-6, QA-H-7). Every unit, with continuations
    // joined, is split as bash splits it; the forbid-list then runs on each command
    // rewritten with single spaces and no quotes, and the allow-lists run on the words.
    for (const unit of runbookUnits) {
      for (const command of shellCommands(unit)) {
        const plain = command.join(' ');
        for (const pattern of forbidden) if (pattern.test(plain)) problems.push(`forbidden ${pattern} (as shell words): ${unit}`);
      }
      problems.push(...stringRunners(unit));
    }
    for (const call of runbookCalls.filter(c => c.tool === 'git')) {
      // git runs only a read subcommand, with no option before it (-C, -c and an alias
      // would change what runs), and fetch never brings tags (C-5) or writes a local ref (N-7).
      if (call.args.length === 0) {
        problems.push(`git with no words of its own (they come from elsewhere): ${call.unit}`);
        continue;
      }
      const first = call.args[0];
      seenGit.add(first);
      if (!GIT_READS.includes(first)) problems.push(`git ${first} is not a read the runbook allows: ${call.unit}`);
      if (first === 'fetch') {
        if (!call.args.includes('--no-tags')) problems.push(`fetch without --no-tags: ${call.unit}`);
        problems.push(...fetchProblems(call));
      }
    }
    const seen = newSeen();
    problems.push(...ghProblems(runbookCalls, seen));
    for (const line of runbookSplit.outsideLines) if (line.includes('--method')) problems.push(`--method outside a fence: ${line}`);
    expect(problems).toEqual([]);
    expect(scanned.filter(unit => /[/]merges/.test(unit)).map(unit => unit.trim())).toEqual([MERGES_POST]);
    // The word parser finds exactly what the runbook runs today, so the split changes the
    // meaning of no existing line, and every allow-list entry is in use.
    expect([...seenGit].sort()).toEqual([...GIT_READS].sort());
    expect([...seen.gh].sort()).toEqual([...GH_COMMANDS].sort());
    expect([...seen.endpoints].sort()).toEqual(WRITE_ENDPOINTS.filter(endpoint => !DELETE_PATHS.includes(endpoint)).map(unquote).sort());
    expect([...seen.deletes].sort()).toEqual([...DELETE_PATHS].sort());
    expect([...seen.apiShort].sort()).toEqual([...API_SHORT_FLAGS].sort());
  });

  it('G-5: every Release is created on an explicit target with an explicit latest mark, and every notes call names the previous tag (C-3, C-5)', () => {
    const creates = scanned.filter(unit => unit.includes('gh release create'));
    expect(creates.length).toBeGreaterThan(0);
    for (const unit of creates) {
      expect(unit).toContain('--target');
      expect(unit).toMatch(/--latest/);
    }
    const notes = scanned.filter(unit => unit.includes('generate-notes'));
    expect(notes.length).toBeGreaterThan(0);
    for (const unit of notes) expect(unit).toContain('previous_tag_name=');
  });

  it('G-5b: the read that the tag is absent sits on the two lines right before every gh release create, in the same block (C-5, SA-C1)', () => {
    const { fenceLines, fenceBlock } = runbookSplit;
    const at = fenceLines.flatMap((line, index) => (line.includes('gh release create') ? [index] : []));
    // Baseline 3, step 8c, Rollback A and H6c (R11.3).
    expect(at.length).toBe(4);
    for (const index of at) {
      expect(index).toBeGreaterThanOrEqual(2);
      expect([fenceLines[index - 2], fenceLines[index - 1]]).toEqual([TAG_ABSENT_READ, TAG_ABSENT_REFUSE]);
      expect([fenceBlock[index - 2], fenceBlock[index - 1]]).toEqual([fenceBlock[index], fenceBlock[index]]);
    }
  });

  it('G-6: every tag pattern is the exact CalVer pattern, there is no loose tag glob, and fences hold no backslash escape (C-3, SA-R2-5)', () => {
    const all = scanned.join(' ');
    const loose = all.split('v[0-9]{4}').length - 1;
    const exact = all.split(CALVER).length - 1;
    expect(exact).toBeGreaterThan(0);
    expect(loose).toBe(exact);
    expect(scanned.filter(unit => unit.includes('v*'))).toEqual([]);
    const escapes = runbookSplit.fenceLines.filter(line =>
      line.split(BACKSLASH).slice(1).some(after => !after.startsWith('(')),
    );
    expect(escapes).toEqual([]);
  });

  it('G-7: literal labels are release (left out of the notes) and hotfix (kept in them); variable labels only at two pinned sites (R11-FR2, SA-1, SA-R3-6 e)', () => {
    const sites = runbookBlocks.flatMap(lines =>
      lines.flatMap(line => [...line.matchAll(/--add-label ([^ ]+)/g)].map(match => ({ label: match[1], block: lines }))),
    );
    const isLiteral = (label: string) => /^[a-z][a-z-]*$/.test(label);
    const literal = sites.filter(site => isLiteral(site.label)).map(site => site.label);
    expect([...new Set(literal)].sort()).toEqual(['hotfix', 'release']);
    const yml = readLines(RELEASE_YML);
    const excluded = sectionFrom(yml, '  exclude:', /^  categories:/)
      .map(line => /^ +- (.+)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map(match => match[1].trim());
    // The release and merge-back PRs are left out of the notes; a hotfix's own PR must
    // not be, or its Release would be empty (SA-1).
    expect(excluded).toContain('release');
    expect(excluded).not.toContain('hotfix');
    // Every other label is a variable, at exactly two sites: step 4c's backfill label and
    // H3c's group label, which a case admits only as bug or security.
    const variable = sites.filter(site => !isLiteral(site.label)).map(site => `${site.block[0].split(':')[0]} ${site.label}`);
    expect(variable.sort()).toEqual(['# H3c "$GROUP"', '# Step 4c "$L"']);
    expect(blockStarting('# H3c')).toContain(
      `case "$GROUP" in bug) LABELS='bug,hotfix' ;; security) LABELS='hotfix,security' ;; *) echo "REFUSED: the group label must be bug or security"; exit 1 ;; esac`,
    );
  });

  it('G-8: the runbook reads smoke reports with the prefix and verdict QA writes (R11-FR12, R11-FR16, SA-R2-1)', () => {
    const smoke = readText(SMOKE_RUNBOOK);
    const runbook = runbookLines.join(' ');
    expect(smoke).toContain('Release smoke: step 2, staging,');
    // Steps 4a and 8a match these headers; at step 7 the release SHA is only in the header (SA-C4).
    expect(smoke).toContain('Release smoke: step 3 close,');
    expect(smoke).toContain('Release smoke: step 7, production,');
    // H6a matches a hotfix's step-7 report by the same prefix and both full SHAs (HX-12).
    expect(smoke).toContain('Release smoke: step 7, production, hotfix/<slug> at <full hotfix SHA>, merge <full merge SHA>,');
    expect(smoke).toContain(', GREEN, exit 0');
    for (const prefix of ['Release smoke: step 2,', 'Release smoke: step 3', 'Release smoke: step 7,']) {
      expect(runbook).toContain(`startswith("${prefix}")`);
    }
    expect(runbook).toContain('contains(", GREEN, exit 0")');
    // Every comment read must carry the author filter, not just one of them: the repo
    // is public, so anyone can post a fake GREEN report (SA-R2-1). The filter is pinned
    // closed, from select( to its parenthesis at the end of the line, so another
    // "or …" cannot widen it (QA-B2).
    const closed = `--jq '.[] | select(.author_association == "OWNER" or .author_association == "MEMBER")`;
    // The next line is pinned too: jq's // binds tighter than |, so a "// ." written on
    // the line after the select lets every comment through (QA-B4).
    const next = '| (.body | sub("^[[:space:]]+"; "")) as $b';
    const at = runbookSplit.fenceLines.flatMap((line, index) => (line.includes('/comments') ? [index] : []));
    // Steps 4a and 8a, and H6a (R11.3).
    expect(at.length).toBe(3);
    for (const index of at) {
      const line = runbookSplit.fenceLines[index];
      expect(line.trimEnd().endsWith(closed) ? 'closed filter' : line).toBe('closed filter');
      expect(runbookSplit.fenceBlock[index + 1]).toBe(runbookSplit.fenceBlock[index]);
      expect((runbookSplit.fenceLines[index + 1] ?? '').trim()).toBe(next);
    }
  });

  it('G-9: the version date comes from node Intl in Asia/Jerusalem with its canary, never from TZ or the machine zone (C-10, RB-1)', () => {
    const fences = runbookSplit.fenceLines.join(' ');
    expect(fences).toContain('Intl.DateTimeFormat');
    expect(fences).toContain('timeZone: "Asia/Jerusalem"');
    expect(fences).toContain('ISRAEL DATE CANARY FAILED');
    expect(scanned.filter(unit => unit.includes('TZ='))).toEqual([]);
    expect(runbookSplit.fenceLines.filter(line => /localtime/.test(line))).toEqual([]);
  });

  it('G-11: every block that reads a scratch file checks first that it exists and is not empty (QA-B1)', () => {
    // The blocks run without -e, so a missing file would otherwise give an empty
    // section and exit 0. Steps 4f and 8b and the rollback line read scratch files.
    const blocks = new Map<number, string[]>();
    runbookSplit.fenceLines.forEach((line, index) => {
      const block = runbookSplit.fenceBlock[index];
      blocks.set(block, [...(blocks.get(block) ?? []), line]);
    });
    let checked = 0;
    for (const lines of blocks.values()) {
      // $V and ${V} (and $W and ${W}) are the same read in bash (QA's R-34).
      const reads = lines.flatMap((line, index) =>
        [...line.matchAll(/cat "[$][{]?W[}]?[/]([a-z0-9]+)-[$][{]?V[}]?[.]md"/g)].map(match => ({ name: match[1], index })),
      );
      if (reads.length === 0) continue;
      const loopAt = lines.findIndex(line => line.startsWith('for f in '));
      expect(loopAt).toBeGreaterThanOrEqual(0);
      const list = /^for f in ([a-z0-9 ]+); do /.exec(lines[loopAt])?.[1] ?? '';
      expect(lines[loopAt]).toBe(`for f in ${list}; do [ -s "$W/$f-$V.md" ] || { echo "MISSING OR EMPTY: $f-$V.md, stop"; exit 1; }; done`);
      for (const read of reads) {
        expect(list.split(' ')).toContain(read.name);
        expect(loopAt).toBeLessThan(read.index);
      }
      checked += 1;
    }
    // Steps 4f and 8b, the rollback line, and H6b (R11.3). H3b and H7c read none (G-14).
    expect(checked).toBe(4);
  });

  it('G-12: a published Release is retitled before R-2 names LAST, and the rollback line refuses LAST = <v> (QA-B3)', () => {
    // R-2 returns the rolled-back version itself until its Release is retitled, so the
    // rollback line would name it as the version Production runs.
    const section = sectionFrom(runbookLines, '**Release already published**', /^## 10[.]/);
    const split = splitFences(section);
    const steps = split.outsideLines.filter(line => /^[0-9]+[.] /.test(line));
    // B3 runs right after R-2, so the Latest badge leaves <v> at once, and again last (SA).
    const keys = ['**Rollback B0**', '**Rollback B1**', '**R-2**', '**Rollback B3**', '**Rollback line**', '**R-6**', '**Rollback B2**', '**Rollback B3**'];
    expect(steps.length).toBe(keys.length);
    steps.forEach((line, index) => expect(line.startsWith(`${index + 1}. `) && line.includes(keys[index]) ? keys[index] : line).toBe(keys[index]));
    const edits = split.fenceLines.filter(line => line.startsWith('gh release edit "$V"'));
    expect(edits.length).toBe(2);
    expect(edits[0]).toContain('--title');
    expect(edits[0]).not.toContain('--notes-file');
    expect(edits[1]).toContain('--notes-file');
    expect(edits[1]).not.toContain('--title');
    expect(split.fenceLines).toContain('gh release edit "$LAST" --latest || { echo "LATEST NOT RESTORED: stop"; exit 1; }');
    // B2 refuses a file that does not start with the rollback line, before its write (R-39).
    const precheck = split.fenceLines.indexOf('case "$want" in "Rolled back on "*) ;; *) echo "REFUSED: release-$V.md does not start with the rollback line"; exit 1 ;; esac');
    const notesEdit = split.fenceLines.indexOf(edits[1]);
    expect(precheck).toBeGreaterThanOrEqual(0);
    expect(precheck).toBeLessThan(notesEdit);
    expect(split.fenceBlock[precheck]).toBe(split.fenceBlock[notesEdit]);
    // The Rollback line block: LAST = <v> refuses; a second run adds nothing and exits 0 (R-40).
    expect(runbookSplit.fenceLines).toContain('[ "$LAST" != "$V" ] || { echo "REFUSED: LAST is $V itself; R-2 runs after the retitle (Rollback B1)"; exit 1; }');
    expect(runbookSplit.fenceLines).toContain('case "$first" in "Rolled back on "*) echo "first line: $first"; echo "ALREADY FIRST: nothing added; go on to R-6"; exit 0 ;; esac');
  });

  it('G-13: step 4e writes "no required checks" only when production has no required-checks rule (SA)', () => {
    // gh pr checks leaves the file empty on an HTTP error too, so empty alone is not "none".
    const blocks = new Map<number, string[]>();
    runbookSplit.fenceLines.forEach((line, index) => {
      const block = runbookSplit.fenceBlock[index];
      blocks.set(block, [...(blocks.get(block) ?? []), line]);
    });
    const step = [...blocks.values()].find(lines => lines[0].startsWith('# Step 4e'));
    expect(step).toBeDefined();
    const lines = step ?? [];
    const read = lines.indexOf(`rules="$(gh api 'repos/{owner}/{repo}/rules/branches/production' --jq '[.[] | select(.type == "required_status_checks")] | length')" || { echo "NOT READ"; exit 1; }`);
    const refuse = lines.indexOf('  [ "$rules" = 0 ] || { echo "NOT READ: no checks came back, but production has a required-checks rule; stop"; exit 1; }');
    const none = lines.indexOf('  echo "no required checks on production yet (R3 Part 2)" > "$W/checks-$V.md"');
    expect(read).toBeGreaterThanOrEqual(0);
    expect(refuse).toBeGreaterThan(read);
    expect(none).toBeGreaterThan(refuse);
    expect(lines.filter(line => line.includes('no required checks on production yet'))).toHaveLength(1);
  });

  it('G-14: the hotfix and merge-back blocks keep their invariants (C-1, FR5, HX-9, SA-R3-1, SA-R3-3 to SA-R3-6, SA-C3-1 to SA-C3-3, QA-H-1)', () => {
    const before = (lines: string[], first: string, second: string) => {
      const a = lines.findIndex(line => line.includes(first));
      const b = lines.findIndex(line => line.includes(second));
      return a >= 0 && b >= 0 && a < b;
    };

    // (a) Every PR the runbook opens: into production only from release/ or hotfix/, into
    // main only from merge-back/. production is never a PR head (C-1). A unit is a PR
    // write if it can write at all (WRITE_UNIT: a field makes gh send a POST with no
    // --method) and names the pulls path (SA-C3-3).
    const posts = scanned.filter(unit => WRITE_UNIT.test(unit) && unit.includes('/pulls'));
    const pairs = posts.map(unit => `${/-f base=([^ ]+)/.exec(unit)?.[1]} <- ${/-f head=([^ ]+)/.exec(unit)?.[1]}`);
    expect(pairs.sort()).toEqual(['main <- "merge-back/$MB"', 'production <- "hotfix/$SLUG"', 'production <- "release/$V"']);
    expect(scanned.filter(unit => /head=["']?production|--head ["']?production/.test(unit))).toEqual([]);
    // The same, read as shell words, so spacing and quoting cannot hide a pair (QA-H-7).
    const field = (call: ApiCall, name: string) => call.fields.find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
    const wordPairs = runbookApiCalls.filter(call => call.isWrite && /(^|[/])pulls([/]|$)/.test(call.endpoint)).map(call => `${field(call, 'base')} <- ${field(call, 'head')}`);
    expect(wordPairs.sort()).toEqual(['main <- merge-back/$MB', 'production <- hotfix/$SLUG', 'production <- release/$V']);
    const headIsProduction = (args: string[]) =>
      args.some((arg, index) => arg === 'head=production' || arg === '--head=production' || (['--head', '-H'].includes(arg) && args[index + 1] === 'production'));
    expect(runbookCalls.filter(call => headIsProduction(call.args)).map(call => call.unit)).toEqual([]);

    // Each merge-back branch is created only at the hotfix's merge commit.
    const mbCreates = scanned.filter(unit => unit.includes(REF_CREATES[2]));
    expect(mbCreates.length).toBe(1);
    expect(mbCreates[0]).toContain(`${REF_CREATES[2]} -f sha="$MERGE"`);

    // H3a: with PR empty (hotfix-open) no PR into production may be open; with PR set (a
    // later commit) the open PRs must be exactly that PR from hotfix/<slug> (SA-C3-1).
    const h3a = blockStarting('# H3a');
    const h3aOpen = [
      `SLUG='<slug>'; PR=''`,
      `open="$(gh pr list --base production --state open --limit 100 --json number,headRefName --jq '[.[] | "${BACKSLASH}(.number) ${BACKSLASH}(.headRefName)"] | join(",")')" || { echo "NOT READ"; exit 1; }`,
      'if [ -z "$PR" ]; then',
      '  [ -z "$open" ] || { echo "REFUSED: another PR into production is open ($open)"; exit 1; }',
      'else',
      '  [ "$open" = "$PR hotfix/$SLUG" ] || { echo "REFUSED: the open PRs into production are not exactly #$PR from hotfix/$SLUG ($open)"; exit 1; }',
      'fi',
    ];
    const h3aAt = h3a.indexOf(h3aOpen[0]);
    expect(h3aAt).toBeGreaterThan(0);
    expect(h3a.slice(h3aAt, h3aAt + h3aOpen.length)).toEqual(h3aOpen);

    // (b) H1a reads production's head in the same block, before it creates hotfix/<slug>
    // there, and refuses while any hotfix or merge-back branch exists (SA-R3-3).
    const h1a = blockStarting('# H1a');
    expect(before(h1a, `PROD="$(gh api 'repos/{owner}/{repo}/commits/production' --jq .sha)"`, '-f ref="refs/heads/hotfix/$SLUG" -f sha="$PROD"')).toBe(true);
    expect(h1a).toContain(`hf="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/hotfix/' --jq length)" || { echo "NOT READ"; exit 1; }`);
    expect(h1a).toContain(`mb="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/merge-back/' --jq length)" || { echo "NOT READ"; exit 1; }`);
    expect(h1a).toContain('[ "$hf" = 0 ] && [ "$mb" = 0 ] || { echo "REFUSED: another hotfix is in flight or not closed"; exit 1; }');

    // (g) Step 1a refuses a release cut while a hotfix is in flight (R11-FR5, SA-R3-3).
    const s1a = blockStarting('# Step 1a');
    expect(s1a).toContain(`hf="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/hotfix/' --jq length)" || { echo "NOT READ"; exit 1; }`);
    expect(s1a).toContain(`mb="$(gh api 'repos/{owner}/{repo}/git/matching-refs/heads/merge-back/' --jq length)" || { echo "NOT READ"; exit 1; }`);
    expect(s1a).toContain('[ "$hf" = 0 ] && [ "$mb" = 0 ] || { echo "REFUSED: a hotfix is in flight or not closed; the TL decides"; exit 1; }');

    // (b, g) H7a takes the merge SHA from the PR and ties V to it through the tag before
    // it creates merge-back/<MB> (SA-R3-5). The hotfix PR's head stays checked on SLUG,
    // and MB is only the slug or the slug with -2 (SA-C3-2).
    const h7a = blockStarting('# H7a');
    expect(before(h7a, 'read -r state base head MERGE <<< "$pr"', REF_CREATES[2])).toBe(true);
    expect(before(h7a, 'tag="$(gh api "repos/{owner}/{repo}/git/ref/tags/$V"', REF_CREATES[2])).toBe(true);
    expect(before(h7a, '[ "$tag" = "commit $MERGE" ] ||', REF_CREATES[2])).toBe(true);
    expect(before(h7a, MB_CHECK, REF_CREATES[2])).toBe(true);
    expect(h7a.some(line => line.startsWith('[ "$state" = MERGED ] && [ "$base" = production ] && [ "$head" = "hotfix/$SLUG" ] || '))).toBe(true);
    expect(blockStarting('# H8b')).toContain(MB_CHECK);

    // H7b reads the branch before its POST and again on a failure (SA-R3-4).
    const h7b = blockStarting('# H7b');
    expect(before(h7b, 'before="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$MB"', MERGES_POST)).toBe(true);
    const reread = `  after="$(gh api "repos/{owner}/{repo}/git/ref/heads/merge-back/$MB" --jq .object.sha)" || { echo "MERGE FAILED AND THE BRANCH NOT READ BACK: stop and tell the TL"; exit 1; }`;
    expect(h7b.indexOf(reread)).toBe(h7b.indexOf(MERGES_POST) + 1);
    expect(h7b).toContain('  if [ "$after" = "$before" ]; then echo "NOT MERGED, branch unchanged: $after. A conflict or another error: runbook section 10.7"; else echo "MERGE FAILED BUT THE BRANCH CHANGED: $before to $after. Stop and tell the TL"; fi');

    // (c) H8a refuses a squashed merge-back and checks the hotfix merge commit is on main.
    const h8a = blockStarting('# H8a');
    expect(h8a.some(line => line.startsWith('[ "$np" = 2 ] || '))).toBe(true);
    expect(h8a.some(line => line.includes('[ "$head" = "merge-back/$MB" ]'))).toBe(true);
    expect(h8a.some(line => line.includes('compare/$MERGE...main'))).toBe(true);

    // (d) The hotfix Release says Hotfix, and its notes list only the fix.
    expect(blockStarting('# H6c').some(line => line.startsWith('gh release create "$V" --target "$MERGE" --title "$V — Hotfix"'))).toBe(true);
    expect(blockStarting('# H6c').some(line => line.includes('"vercel-app false; at-sign false; note lines 1; naming the hotfix PR 1"'))).toBe(true);
    // H6a refuses a hotfix whose merge commit already carries a CalVer tag, on both paths,
    // after the merge checks and before anything else (QA-H-1): R-3 would otherwise move
    // on to a new suffix and H6c would put a second tag on the same commit.
    const h6a = blockStarting('# H6a');
    const published = [
      `pub="$(gh api 'repos/{owner}/{repo}/git/matching-refs/tags/v' --paginate --jq '.[] | select(.object.sha == "'"$MERGE"'") | .ref | ltrimstr("refs/tags/") | select(test("${CALVER}"))')" || { echo "NOT READ"; exit 1; }`,
      'if [ -n "$pub" ]; then',
      '  if [ "$ROLLBACK" = yes ]; then echo "REFUSED: already published as $pub. Rollback with the Release already published: B0 to B3 with V set to it (runbook section 9)"; else echo "REFUSED: already published as $pub; a hotfix is published once"; fi',
      '  exit 1',
      'fi',
    ];
    const pubAt = h6a.indexOf(published[0]);
    expect(pubAt).toBeGreaterThan(0);
    expect(h6a.slice(pubAt, pubAt + published.length)).toEqual(published);
    expect(before(h6a, '[ "$mtree" = "$htree" ] || ', published[0])).toBe(true);
    expect(before(h6a, published[0], 'date="$(gh api')).toBe(true);
    expect(blockStarting('# H6b')).toContain('[ "$all" = 1 ] && [ "$named" = 1 ] || { echo "REFUSED: the notes hold $all note lines, $named naming #$PR; a hotfix lists only the fix"; exit 1; }');

    // (e) Step 1c refuses unless production's tree is the merge base's (HX-9).
    const s1c = blockStarting('# Step 1c');
    expect(s1c.some(line => line.includes('merge_base_commit.commit.tree.sha'))).toBe(true);
    expect(s1c.some(line => line.startsWith('[ "$mbtree" = "$ptree" ] || '))).toBe(true);

    // (f) H3a and H6a read whether the notes config is on the target (RV-2, HX-6).
    for (const prefix of ['# H3a', '# H6a']) expect(blockStarting(prefix).some(line => line.includes('contents/.github?ref='))).toBe(true);

    // (h) H3b and H7c build a body and read no scratch file (SA-R3-6 f).
    for (const prefix of ['# H3b', '# H7c']) expect(blockStarting(prefix).filter(line => /cat "[$]|< "[$]W/.test(line))).toEqual([]);

    // (i) A hotfix rollback swaps 8b as well as 8a (SA-R3-1).
    const nine = sectionFrom(runbookLines, '## 9. After a rollback', /^## 10[.]/).join(' ');
    expect(nine).toContain('H6a with `ROLLBACK=\'yes\'` in place of step 8a');
    expect(nine).toContain('**H6b in place of step 8b**');
    // ... and once the hotfix is published it goes to B0 to B3 with its own tag (QA-H-1).
    expect(nine).toContain("**Release already published** (H6 ran): H6a with `ROLLBACK='yes'` refuses and names the CalVer tag already on the merge commit.");
    expect(nine).toContain('Do not run R-1, R-3 or H6b');
  });

  it('G-15: lifecycle section 6.1 merges back through merge-back/<slug>, and section 3 lists that branch (C-1, SA-R3-8)', () => {
    const lifecycle = readLines(LIFECYCLE);
    const sixOne = sectionFrom(lifecycle, '### 6.1', /^#{1,3} /).join(' ');
    expect(sixOne).toContain('`merge-back/<slug>`');
    expect(sixOne).toContain('never with `production` as the head');
    expect(sixOne).toContain('a combination Staging never ran');
    expect(sixOne).not.toContain('PR `production` → `main`');
    expect(sectionFrom(lifecycle, '## 3.', /^## 4[.]/).join(' ')).toContain('| `merge-back/*` |');
  });

  it('G-16: the word splitter reads a command as bash does (QA-H-7, SA-C3-4 to SA-C3-6, N-9)', () => {
    const texts = (line: string) => shellWords(line).filter(word => !word.op).map(word => word.text);
    // Tabs and runs of spaces end a word; quotes are removed, also around part of a word.
    expect(texts(`gh\t api  "a b" g"it" 'c d' ""`)).toEqual(['gh', 'api', 'a b', 'git', 'c d', '']);
    // A backslash keeps the next character; a backslash-newline joins the lines, also mid-word.
    expect(texts(`git pu${BACKSLASH}\nsh origin x`)).toEqual(['git', 'push', 'origin', 'x']);
    expect(texts(`"a${BACKSLASH}"b" ${BACKSLASH}"c`)).toEqual(['a"b', '"c']);
    // A substitution inside double quotes is its own command; # starts a comment.
    expect(shellCommands(`x="$(gh api 'p' --jq '.a | length')" || { echo "NOT READ"; exit 1; }`)).toEqual([
      ['x='],
      ['gh', 'api', 'p', '--jq', '.a | length'],
      ['{', 'echo', 'NOT READ'],
      ['exit', '1'],
      ['}'],
    ]);
    expect(shellCommands('echo a # gh api x')).toEqual([['echo', 'a']]);
    // gh and git are found wherever they sit, however they are spelled.
    const named = (unit: string) => invocations(unit).map(call => `${call.tool} ${call.args.join(' ')}`.trim());
    expect(named(`command "gh" api x; /usr/bin/git -c a=b push`)).toEqual(['gh api x', 'git -c a=b push']);
    // Upper case runs the same programs on Windows; the subcommand keeps its case (SA-C3-4).
    expect(named('GIT push x; GH.EXE pr edit 1 -B y')).toEqual(['git push x', 'gh pr edit 1 -B y']);
    // A backtick substitution inside double quotes is its own command (SA-C3-5).
    expect(named('x="a `gh pr edit 1 -B y` b"')).toEqual(['gh pr edit 1 -B y']);
    expect(texts('x="a `gh pr edit 1` b"')).toEqual(['x=a ', 'gh', 'pr', 'edit', '1', ' b']);
    // $'…' and $"…" read as quotes (N-9).
    expect(named(`$'gh' pr edit 1; git $"push" x`)).toEqual(['gh pr edit 1', 'git push x']);
    // A bare name is prose only as the whole unit (SA-C3-6 a).
    expect(invocations('gh').map(isProseName)).toEqual([true]);
    expect(invocations('echo push x | xargs git').map(isProseName)).toEqual([false]);
    // eval and a shell's -c hand bash a string; bash <file> does not (SA-C3-6 b).
    expect(stringRunners(`eval 'git push'; sh -c 'git push'; bash -ec x; bash run.sh; echo bash`)).toEqual([
      `eval: eval 'git push'; sh -c 'git push'; bash -ec x; bash run.sh; echo bash`,
      `sh -c: eval 'git push'; sh -c 'git push'; bash -ec x; bash run.sh; echo bash`,
      `bash -c: eval 'git push'; sh -c 'git push'; bash -ec x; bash run.sh; echo bash`,
    ]);
    // The runbook's own commands come out as the allow-lists expect (see G-4).
    expect(runbookCalls.length).toBeGreaterThan(100);
  });

  it('G-10: the runbook holds no vercel-app host, email, long number, project host or personal path (public repo)', () => {
    const text = runbookLines.join(' ');
    expect(text).not.toContain('vercel' + '.app');
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+[.][A-Za-z]{2,}/);
    expect(text).not.toMatch(/[0-9]{8,}/);
    expect(text).not.toContain('supabase' + '.co');
    expect(text).not.toMatch(/Users[/]|AppData|[/]home[/]/);
  });
});

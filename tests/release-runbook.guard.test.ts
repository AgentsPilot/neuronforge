/**
 * docs/runbooks/RELEASE_RUNBOOK.md, the RM agent file and the pointers to them.
 *
 * The runbook is a list of commands an agent runs against `production`. An edit
 * that adds an auto-merge, a local tag, a loose tag glob or a step that lets
 * GitHub pick the previous tag is exactly the drift that does harm, and nothing
 * fails until a release goes wrong. This guard fails on the next PR instead.
 * R11.2: docs/workplans/r11-2-release-runbook-workplan.md (SA rulings SA-R2-1 to
 * SA-R2-11; the guard table there and in the SA review).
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

describe('release runbook guard (R11.2)', () => {
  it('G-1: the RM file names the five keywords, links the runbook and drops the R11.1-era placeholder (AC-3)', () => {
    const rm = readText(RM_FILE);
    expect(rm).not.toContain('R11 adds the full release procedure here');
    expect(rm).toContain(`(${RUNBOOK_LINK})`);
    for (const keyword of KEYWORDS) expect(rm).toContain('`' + keyword + '`');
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

  it('G-4: no scanned line holds a forbidden command, and every write targets what the runbook allows (R11-FR25, C-5, SA-R2-6)', () => {
    const forbidden: RegExp[] = [
      /gh pr merge/,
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
      /[/]merges/,
      /--method PUT/,
      /PATCH/,
      /(^|[ ])-X /,
      /(^|[ ;|&(])(npx )?vercel /,
    ];
    const problems: string[] = [];
    for (const unit of scanned) {
      for (const pattern of forbidden) if (pattern.test(unit)) problems.push(`forbidden ${pattern}: ${unit}`);
      // Every --method, in either the space or the = form and in any case, names POST or
      // DELETE, and a DELETE only ever removes the release branch (SA-C3).
      for (const match of unit.matchAll(/--method([ =]+["']?([A-Za-z]+))?/gi)) {
        const verb = (match[2] ?? '').toUpperCase();
        if (verb !== 'POST' && verb !== 'DELETE') problems.push(`--method ${verb || 'unreadable'}: ${unit}`);
        if (verb === 'DELETE' && !unit.includes('git/refs/heads/release/')) problems.push(`DELETE not on release/: ${unit}`);
      }
      // gh api sends a POST when it has a field, with or without --method, so any write
      // that names git/refs must name the release branch, and no write may name a tag.
      // Tags are made only by gh release create (C-5, SA-C3).
      const isWrite = WRITE_UNIT.test(unit);
      if (isWrite && unit.includes('git/refs') && !unit.includes('refs/heads/release/')) problems.push(`ref write not on release/: ${unit}`);
      if (isWrite && unit.includes('refs/tags/')) problems.push(`write names refs/tags/: ${unit}`);
      if (unit.includes('git/tags')) problems.push(`git/tags: ${unit}`);
      if (unit.includes('git fetch') && !unit.includes('--no-tags')) problems.push(`fetch without --no-tags: ${unit}`);
      if (unit.includes('gh release edit')) {
        const flags = unit.match(/--[a-z-]+/g) ?? [];
        for (const flag of flags) if (!['--title', '--notes-file', '--latest'].includes(flag)) problems.push(`gh release edit uses ${flag}: ${unit}`);
      }
    }
    for (const line of runbookSplit.outsideLines) if (line.includes('--method')) problems.push(`--method outside a fence: ${line}`);
    expect(problems).toEqual([]);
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
    expect(at.length).toBe(3);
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

  it('G-7: the label the runbook puts on the release PR is the one release.yml leaves out of the notes (R11-FR2)', () => {
    const labels = runbookSplit.fenceLines
      .flatMap(line => [...line.matchAll(/--add-label ([^ ]+)/g)].map(match => match[1]))
      .filter(label => !label.startsWith('"') && !label.startsWith('<') && !label.startsWith('$'));
    expect(labels.length).toBeGreaterThan(0);
    const yml = readLines(RELEASE_YML);
    const excluded = sectionFrom(yml, '  exclude:', /^  categories:/)
      .map(line => /^ +- (.+)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map(match => match[1].trim());
    for (const label of labels) expect(excluded).toContain(label);
  });

  it('G-8: the runbook reads smoke reports with the prefix and verdict QA writes (R11-FR12, R11-FR16, SA-R2-1)', () => {
    const smoke = readText(SMOKE_RUNBOOK);
    const runbook = runbookLines.join(' ');
    expect(smoke).toContain('Release smoke: step 2, staging,');
    // Steps 4a and 8a match these headers; at step 7 the release SHA is only in the header (SA-C4).
    expect(smoke).toContain('Release smoke: step 3 close,');
    expect(smoke).toContain('Release smoke: step 7, production,');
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
    expect(at.length).toBe(2);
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
    expect(checked).toBe(3);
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

  it('G-10: the runbook holds no vercel-app host, email, long number, project host or personal path (public repo)', () => {
    const text = runbookLines.join(' ');
    expect(text).not.toContain('vercel' + '.app');
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+[.][A-Za-z]{2,}/);
    expect(text).not.toMatch(/[0-9]{8,}/);
    expect(text).not.toContain('supabase' + '.co');
    expect(text).not.toMatch(/Users[/]|AppData|[/]home[/]/);
  });
});

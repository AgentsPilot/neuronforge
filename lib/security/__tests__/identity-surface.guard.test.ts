/**
 * Repo-wide guard: no route takes the caller's identity from the request.
 *
 * Identity sweep, Slice A. Plan, SA rulings and conditions G1–G9, SC-1–SC-11:
 * docs/workplans/identity-sweep-slice-a-guard-workplan.md
 * Inventory and history: docs/workplans/IDENTITY_SWEEP_WORKPLAN.md
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULES
 *
 *   I1a  No user-id header is READ: `headers.get(<literal>)` or
 *        `headers().get(<literal>)` where the literal names a user, actor or
 *        owner id, or a bare `uid`. Every non-test source file under `app/`
 *        and `lib/`, plus `middleware.ts`. No exemptions, no session
 *        exemption: a file that calls `getUser()` and also reads the header
 *        still fails.
 *   I1b  No header-shaped user-id literal (`x-…user-id`, `x-uid`, …) anywhere
 *        in a ROUTE file, except as the first argument of `.has(`, `.delete(`
 *        or `.set(` (a boolean, a removal or a write can never yield an
 *        identity). Catches the name held in a constant. Route files
 *        only (SC-4): client pages legitimately SEND the header as an object
 *        key, and they are out of scope by construction.
 *   I2   No caller-supplied user id is read in a route file that calls no
 *        session source. A read is a query / form / cookie `.get('userId')`,
 *        a `userId` destructured from the body (multi-line included), or
 *        `<body>.userId`, where the body is resolved ONE level back to the
 *        request inside the same top-level function: `await req.json()`,
 *        `.formData()`, `JSON.parse(await req.text())` (SC-9), a Zod parse,
 *        or its `.data`.
 *   I2c  No route under a user-id-named dynamic segment (`[userId]`,
 *        `[user_id]`, `[uid]`) calls no session source.
 *   I3   No helper in a route file reads a request identity and returns it
 *        (the `getUserIdFromRequest` shape that spread to nine files).
 *
 * Session sources (calls, matched on code, never on strings or comments). Each
 * must be a BARE call, so `repo.getUser(body.userId)` is not a session (SA S-2):
 *   getUser( requireAdmin( resolveActingUserIdentity( handleClientAuditWrite(
 *   testSurfaceRouteGate( verifySignatureAppRouter(
 * plus two receiver forms: `<client>.auth.getUser(` and
 * `<service>.constructWebhookEvent(` (a method by design; machine auth).
 * Deliberately NOT: `getSession(` (reads the cookie without verifying it),
 * `createAuthenticatedServerClient(` (creating a client verifies nothing),
 * `requireAdminPage(` (a page gate), `resolvePublicOwner(` (it names the
 * business being VIEWED, a target, never the caller), `isAuthorizedCronRequest(`
 * (one shared secret, not a user).
 *
 * Route files are listed under `app/` only (SC-3): Next.js serves route
 * handlers from nowhere else, and `pages/` / `src/` are asserted absent.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT A GREEN RUN MEANS
 *
 * GREEN means no KNOWN-BAD SHAPE was found. It does not mean no identity hole
 * is possible. Known gaps, each pinned by a fixture below that asserts it is
 * NOT flagged (SC-7) — closing a gap means flipping that fixture and editing
 * this paragraph:
 *
 *   G4  I2 is FILE-LEVEL. A file that calls a session source anywhere passes
 *       I2, so a gated handler and an ungated one in the same file are not
 *       told apart. The agents identity guard
 *       (app/api/agents/__tests__/identitySource.guard.test.ts) closes this
 *       for app/api/agents/** only, which is why it is kept.
 *   G5  A text-shape rule cannot see an identity encoded inside an OPAQUE
 *       parameter. Worked example, historical: the plugin OAuth `state`
 *       carried a user id that existed only after decoding, before the
 *       callback was bound to the session (S11.5-1). Routes of that kind need
 *       their own tests.
 *   I4  PARKED, not built: "every non-public route has a session source"
 *       would start with dozens of exemptions, and a false positive on a
 *       required check is what gets a check switched off. Revisit once the
 *       Q8 ticket (resource-id ownership) has produced a triaged list, which
 *       is exactly I4's allow-list.
 *   Also out of reach: a body-id helper OUTSIDE route files (I2 and I3 are
 *   route-only); an email-keyed lookup; path and resource ids (the Q8 class);
 *   I2 reads other id names (`ownerId`, `uid`, …) only through I1's header
 *   rule, not from the query or body; a body cast and assigned to a name
 *   that is not body-like is not resolved; a user id destructured from
 *   `Object.fromEntries(searchParams)`; a header-name constant imported from
 *   another file (I1b sees same-file constants only); in a `.tsx` route, an
 *   apostrophe in JSX text can shift the quote pairing for I1b.
 *
 * "No in-repo caller" is not evidence that a route needs no gate wherever a
 * dispatcher builds the path from a variable (SA's ruling on D1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RATCHET
 *
 * Exemptions live in ALLOW below: allow-list, never deny-list, each with a
 * kind, a date and a reason. Caps are asserted by EQUALITY, so removing an
 * exemption forces lowering its cap in the same commit, and adding one forces
 * raising a cap that the PR body must justify. An exemption is keyed by file,
 * enclosing top-level function and the whitespace-free read, and must match
 * EXACTLY ONE finding (SC-2). There is no line number in the key, so editing
 * an unrelated line above it never turns this check red.
 *
 * RED ON A PR THAT HAS NOTHING TO DO WITH IDENTITY? A cap was probably left
 * high by another branch. Never raise a cap back up and never skip the check:
 * lower the cap to match the list.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  blankStringLiterals,
  findBodyBrace,
  literalSpanAt,
  matchParen,
  stripComments,
} from '@/tests/helpers/source-scan';
import { listEveryFileUnconditionally, listSourceFiles } from '@/tests/helpers/guard-file-walk';

const REPO_ROOT = path.join(__dirname, '..', '..', '..');

// ───────────────────────────────────────────────────────────────────────────
// Shapes
// ───────────────────────────────────────────────────────────────────────────

const ROUTE_BASENAME = /^route\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;
const CODE_EXT = /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;
const HTTP_HANDLER_NAMES = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

/** A header or parameter name that denotes a user (SQ-4, widened). */
const USER_ID_NAME = /(?:user|actor|owner)[-_ ]?id|(?:^|[^a-z0-9])uid(?:$|[^a-z0-9])/i;

/** A header-shaped name: `x-` then letters, digits, `-` or `_` only. */
const HEADER_SHAPED = /^x-[a-z0-9_-]*$/i;

/** A query / form / cookie parameter that is a user id. */
const USER_ID_PARAM = /^user[-_]?id$/i;

/** I2c: a dynamic segment named like a user id. */
const USER_ID_SEGMENT = /^\[{1,2}(?:\.\.\.)?(?:user[-_]?id|uid)\]{1,2}$/i;

/*
 * A BARE call (no receiver: nothing from `[\w$.]` right before the name), or
 * `.auth.getUser(`, or `.constructWebhookEvent(`. `repo.getUser(body.userId)` is
 * not a session (SA S-2); on 2026-12-06 this matched the same files as the
 * receiver-blind form.
 */
const SESSION_CALL = new RegExp(
  [
    String.raw`(?<![\w$.])(?:getUser|requireAdmin|resolveActingUserIdentity|handleClientAuditWrite|testSurfaceRouteGate|verifySignatureAppRouter)\s*\(`,
    String.raw`\.\s*auth\s*\.\s*getUser\s*\(`,
    String.raw`\.\s*constructWebhookEvent\s*\(`,
  ].join('|')
);

/** Variables named like a request body count as request-sourced (the B1 guard's backstop). */
const BODY_NAMES = new Set(['body', 'json', 'payload', 'requestBody', 'reqBody']);

const HEADER_GET = /\bheaders\s*(?:\(\s*\))?\s*\??\.\s*get\s*\(/g;

export type Rule = 'I1a' | 'I1b' | 'I2' | 'I2c' | 'I3';

export interface Finding {
  rule: Rule;
  file: string;
  /** Outermost enclosing top-level declaration ('<module>' when none). */
  fn: string;
  /** The read, with all whitespace removed. The exemption key. */
  read: string;
  line: number;
}

interface FileAnalysis {
  findings: Finding[];
  /** Comment-stripped source, kept for SC-1's condition check. */
  src: string;
  scaffold: string;
  topLevel: TopLevel[];
}

interface TopLevel {
  name: string;
  start: number;
  end: number;
}

const squash = (s: string) => s.replace(/\s+/g, '');
const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** Brace depth at every offset of a scaffold (strings, regexes, comments already gone). */
function depths(scaffold: string): Int32Array {
  const out = new Int32Array(scaffold.length + 1);
  let d = 0;
  for (let i = 0; i < scaffold.length; i++) {
    out[i] = d;
    if (scaffold[i] === '{') d++;
    else if (scaffold[i] === '}') d = Math.max(0, d - 1);
  }
  out[scaffold.length] = d;
  return out;
}

/**
 * Top-level declarations: `function NAME`, `const|let|var NAME`, `class NAME`
 * at brace depth 0. Each runs until the next one. This is what SC-2 calls the
 * enclosing function, and the scope a request-sourced variable resolves in.
 */
function topLevelDeclarations(scaffold: string, depth: Int32Array): TopLevel[] {
  const out: TopLevel[] = [];
  const re = /\b(?:function\s*\*?\s*([\w$]*)\s*\(|(?:const|let|var)\s+([\w$]+)|class\s+([\w$]+))/g;
  for (const m of scaffold.matchAll(re)) {
    if (depth[m.index!] !== 0) continue;
    out.push({ name: m[1] || m[2] || m[3] || 'default', start: m.index!, end: scaffold.length });
  }
  for (let i = 0; i < out.length - 1; i++) out[i].end = out[i + 1].start;
  return out;
}

function enclosing(top: TopLevel[], offset: number): TopLevel | null {
  for (const t of top) if (offset >= t.start && offset < t.end) return t;
  return null;
}

/** Spans of every brace-bodied function (any depth), for I3. */
function functionSpans(scaffold: string): Array<{ name: string; open: number; close: number }> {
  const out: Array<{ name: string; open: number; close: number }> = [];
  const re =
    /\b(?:function\s*\*?\s*([\w$]*)\s*\(|(?:const|let|var)\s+([\w$]+)\s*(?::[^=;]+)?=\s*(?:async\s*)?(?:function\b[^(]*)?\()/g;
  for (const m of scaffold.matchAll(re)) {
    const name = m[1] || m[2] || '';
    const paren = m.index! + m[0].length - 1;
    const after = matchParen(scaffold, paren);
    if (after === -1) continue;
    const open = findBodyBrace(scaffold, after);
    if (open === -1) continue;
    let d = 0;
    for (let k = open; k < scaffold.length; k++) {
      if (scaffold[k] === '{') d++;
      else if (scaffold[k] === '}') {
        d--;
        if (d === 0) {
          out.push({ name, open, close: k });
          break;
        }
      }
    }
  }
  return out;
}

/** I1a reads in any source text (comment-stripped `src`, its `scaffold`). */
function headerReads(src: string, scaffold: string): Array<{ at: number; read: string }> {
  const out: Array<{ at: number; read: string }> = [];
  for (const m of scaffold.matchAll(HEADER_GET)) {
    const span = literalSpanAt(scaffold, m.index! + m[0].length);
    if (!span) continue;
    const name = src.slice(span.open + 1, span.close);
    if (USER_ID_NAME.test(name)) {
      out.push({ at: m.index!, read: squash(`${src.slice(m.index!, span.close + 1)})`) });
    }
  }
  return out;
}

/** Normalise and strip a file once. */
function prepare(raw: string): { src: string; scaffold: string } {
  const src = stripComments(raw.replace(/\r\n/g, '\n'));
  return { src, scaffold: blankStringLiterals(src) };
}

/**
 * Every I1a / I1b / I2 / I2c / I3 finding in one ROUTE file. `rel` is the
 * repo-relative POSIX path (it decides I2c). Fixtures run through this too.
 */
export function analyseRoute(rel: string, raw: string): FileAnalysis {
  const { src, scaffold } = prepare(raw);
  const depth = depths(scaffold);
  const top = topLevelDeclarations(scaffold, depth);
  const fnAt = (o: number) => enclosing(top, o)?.name ?? '<module>';
  const scopeAt = (o: number) => enclosing(top, o)?.start ?? -1;
  const findings: Finding[] = [];
  const push = (rule: Rule, at: number, read: string) =>
    findings.push({ rule, file: rel, fn: fnAt(at), read, line: lineAt(src, at) });

  // I1a
  const i1a = headerReads(src, scaffold);
  for (const r of i1a) push('I1a', r.at, r.read);

  // I1b: header-shaped user-id literal anywhere, except a `.has(` argument.
  for (let i = 0; i < scaffold.length; i++) {
    const c = scaffold[i];
    if (c !== "'" && c !== '"' && c !== '`') continue;
    const span = literalSpanAt(scaffold, i);
    if (!span) break;
    const content = src.slice(span.open + 1, span.close).trim();
    if (HEADER_SHAPED.test(content) && USER_ID_NAME.test(content)) {
      const before = scaffold.slice(Math.max(0, span.open - 40), span.open);
      // `.has(` is a boolean, `.delete(` strips the header, `.set(` writes it: none yields an identity.
      const isHas = /\.\s*(?:has|delete|set)\s*\(\s*$/.test(before);
      const isI1a = i1a.some((r) => r.at < span.open && span.open - r.at < 80 && /\.\s*get\s*\(\s*$/.test(before));
      if (!isHas && !isI1a) push('I1b', span.open, squash(src.slice(span.open, span.close + 1)));
    }
    i = span.close;
  }

  // Request-sourced variables, per top-level scope.
  const sourced = new Set<string>(); // `${scope}:${name}`
  const textVars = new Set<string>();
  const mark = (set: Set<string>, name: string, at: number) => set.add(`${scopeAt(at)}:${name}`);
  const isSourced = (name: string, at: number) => BODY_NAMES.has(name) || sourced.has(`${scopeAt(at)}:${name}`);
  const DECL = String.raw`(?:\b(?:const|let|var)\s+)?\b([\w$]+)\s*(?::[^=;(){}]+)?=\s*`;
  for (const m of scaffold.matchAll(new RegExp(`${DECL}await\\s+[\\w$.]+\\.(?:json|formData)\\s*\\(\\s*\\)`, 'g'))) mark(sourced, m[1], m.index!);
  for (const m of scaffold.matchAll(new RegExp(`${DECL}await\\s+[\\w$.]+\\.text\\s*\\(\\s*\\)`, 'g'))) mark(textVars, m[1], m.index!);
  for (const m of scaffold.matchAll(new RegExp(`${DECL}JSON\\.parse\\s*\\(\\s*(?:await\\s+[\\w$.]+\\.text\\s*\\(\\s*\\)|([\\w$]+)\\s*[,)])`, 'g'))) {
    if (m[2] === undefined || textVars.has(`${scopeAt(m.index!)}:${m[2]}`)) mark(sourced, m[1], m.index!);
  }
  // A schema parse. `JSON.parse` is NOT one: only a parse of the raw body text counts (SC-9, above).
  for (const m of scaffold.matchAll(new RegExp(`${DECL}(?:await\\s+)?(?!JSON\\s*\\.)[\\w$.]+\\.(?:parse|safeParse|parseAsync|safeParseAsync)\\s*\\(`, 'g'))) mark(sourced, m[1], m.index!);
  for (const m of scaffold.matchAll(/\b(?:const|let|var)\s+\{\s*data\s*:\s*([\w$]+)[^}]*\}\s*=\s*(?:await\s+)?[\w$.]+\.(?:safeParse|safeParseAsync)\s*\(/g)) mark(sourced, m[1], m.index!);
  for (const m of scaffold.matchAll(new RegExp(`${DECL}([\\w$]+)\\s*\\??\\.\\s*data\\b`, 'g'))) {
    if (sourced.has(`${scopeAt(m.index!)}:${m[2]}`)) mark(sourced, m[1], m.index!);
  }

  // I2 reads.
  const reads: Array<{ at: number; read: string; names: string[] }> = [];
  for (const m of scaffold.matchAll(/([\w$]+)\s*(?:\(\s*\))?\s*\??\.\s*get\s*\(/g)) {
    if (m[1] === 'headers') continue;
    const span = literalSpanAt(scaffold, m.index! + m[0].length);
    if (!span) continue;
    const name = src.slice(span.open + 1, span.close).trim();
    if (USER_ID_PARAM.test(name)) reads.push({ at: m.index!, read: squash(`${src.slice(m.index!, span.close + 1)})`), names: [] });
  }
  const destructure =
    /\{([^{}]*\b(?:userId|user_id)\b[^{}]*)\}[\s}]*=\s*(?:await\s+[\w$.]+\.(?:json|formData)\s*\(\s*\)|JSON\.parse\s*\(\s*await\s+[\w$.]+\.text\s*\(\s*\)\s*\)|([\w$]+)\b(?:\s*\??\.\s*data\b)?)/g;
  for (const m of scaffold.matchAll(destructure)) {
    if (m[2] !== undefined && !isSourced(m[2], m.index!)) continue;
    reads.push({ at: m.index!, read: squash(m[0]), names: ['userId', 'user_id'] });
  }
  for (const m of scaffold.matchAll(/\b([\w$]+)\s*\??\.\s*(?:data\s*\??\.\s*)?(?:userId|user_id)\b/g)) {
    if (isSourced(m[1], m.index!)) reads.push({ at: m.index!, read: squash(m[0]), names: [] });
  }
  for (const m of src.matchAll(/\b([\w$]+)\s*\??\.?\[\s*['"`](?:userId|user_id)['"`]\s*\]/g)) {
    if (isSourced(m[1], m.index!)) reads.push({ at: m.index!, read: squash(m[0]), names: [] });
  }

  const hasSession = SESSION_CALL.test(scaffold);
  if (!hasSession) for (const r of reads) push('I2', r.at, r.read);

  // I2c: a user-id-named dynamic segment with no session source.
  const segments = rel.split('/');
  if (!hasSession && segments.some((s) => USER_ID_SEGMENT.test(s))) {
    findings.push({ rule: 'I2c', file: rel, fn: '<module>', read: '<path>', line: 1 });
  }

  // I3: a non-handler function that reads a request identity and returns it.
  const allReads = [...i1a.map((r) => ({ ...r, names: [] as string[] })), ...reads];
  for (const f of functionSpans(scaffold)) {
    if (HTTP_HANDLER_NAMES.has(f.name)) continue;
    const inside = allReads.filter((r) => r.at > f.open && r.at < f.close);
    if (inside.length === 0) continue;
    const vars = new Set<string>();
    for (const r of inside) {
      r.names.forEach((n) => vars.add(n));
      const stmt = scaffold.slice(Math.max(f.open, r.at - 200), r.at);
      const v = stmt.match(/(?:const|let|var)\s+([\w$]+)\s*(?::[^=;]+)?=\s*[^;]*$/);
      if (v) vars.add(v[1]);
    }
    const body = scaffold.slice(f.open, f.close + 1);
    // A function that returns a Response hands no identity to its caller: a named handler
    // passed to a wrapper, or a `handleX(body)` helper, is not the I3 shape (SA CR-2).
    const RESPONSE_RETURN = /^\s*(?:new\s+)?(?:Next)?Response\b/;
    const returnsIt = [...body.matchAll(/\breturn\s+([^;\n}]*)/g)].some(
      (m) =>
        !RESPONSE_RETURN.test(m[1]) &&
        (/headers\s*(?:\(\s*\))?\s*\??\.\s*get\s*\(|\.\s*get\s*\(|\.\s*(?:userId|user_id)\b/.test(m[1]) ||
          [...vars].some((v) => new RegExp(`(?:^|[^\\w$])${v.replace(/\$/g, '\\$')}(?:[^\\w$]|$)`).test(m[1])))
    );
    if (returnsIt) push('I3', f.open, f.name || '<anonymous>');
  }

  return { findings, src, scaffold, topLevel: top };
}

/** I1a only, for a NON-route source file (SQ-10). */
export function analyseSourceForHeaderReads(rel: string, raw: string): Finding[] {
  // Cheap pre-filter: most files never call `headers.get(` at all.
  if (!raw.includes('headers') || !USER_ID_NAME.test(raw)) return [];
  const { src, scaffold } = prepare(raw);
  const top = topLevelDeclarations(scaffold, depths(scaffold));
  return headerReads(src, scaffold).map((r) => ({
    rule: 'I1a' as const,
    file: rel,
    fn: enclosing(top, r.at)?.name ?? '<module>',
    read: r.read,
    line: lineAt(src, r.at),
  }));
}

// ───────────────────────────────────────────────────────────────────────────
// The allow-list
// ───────────────────────────────────────────────────────────────────────────

interface Exemption {
  rule: Rule;
  kind: 'PERMANENT' | 'PARKED';
  file: string;
  fn: string;
  read: string;
  since: string;
  reason: string;
  /**
   * SC-1: the read must be assigned to a variable that an `if (…)` condition
   * in the same top-level function tests TOGETHER with this text. If the
   * condition is removed, the entry stops matching and the read is a finding.
   */
  guardedBy?: string;
}

export const ALLOW: readonly Exemption[] = [
  {
    rule: 'I2',
    kind: 'PERMANENT',
    file: 'app/api/website/booking/intake/route.ts',
    fn: 'GET',
    read: "searchParams.get('userId')",
    since: '2026-12-06',
    reason:
      'Public booking page (sweep § D). The id names the business being VIEWED, never the caller; ' +
      'the route header documents it (B6). Returns no owner data.',
  },
  {
    rule: 'I2',
    kind: 'PERMANENT',
    file: 'app/api/cron/insight-detect/route.ts',
    fn: 'runJob',
    read: "searchParams.get('userId')",
    guardedBy: "process.env.NODE_ENV === 'development'",
    since: '2026-12-06',
    reason:
      'Cron (shared secret, not a session). Honoured only in development and only NARROWS the run to an ' +
      "id already in the cron's own set (SA SQ-1 (c), SC-1). The route comment records why.",
  },
  {
    rule: 'I2',
    kind: 'PERMANENT',
    file: 'app/api/cron/insight-hypotheses/route.ts',
    fn: 'runJob',
    read: "searchParams.get('userId')",
    guardedBy: "process.env.NODE_ENV === 'development'",
    since: '2026-12-06',
    reason: 'Same gate and narrowing as insight-detect (SA SQ-1 (c), SC-1).',
  },
];

/** Asserted by EQUALITY. Lower a cap in the same commit that removes an entry. */
export const CAPS: Record<Rule, { PERMANENT: number; PARKED: number }> = {
  I1a: { PERMANENT: 0, PARKED: 0 },
  I1b: { PERMANENT: 0, PARKED: 0 },
  I2: { PERMANENT: 3, PARKED: 0 },
  I2c: { PERMANENT: 0, PARKED: 0 },
  I3: { PERMANENT: 0, PARKED: 0 },
};

/** Does `fnName` in this file test `variable` together with `required` in an `if (…)`? */
function conditionGuards(a: FileAnalysis, fnName: string, read: string, required: string): boolean {
  const fn = a.topLevel.find((t) => t.name === fnName);
  if (!fn) return false;
  const body = a.src.slice(fn.start, fn.end);
  const bodyScaffold = a.scaffold.slice(fn.start, fn.end);
  // The variable the read is assigned to.
  const readAt = squash(body).indexOf(squash(read));
  if (readAt === -1) return false;
  const assign = body.match(new RegExp(`(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*[^;]*${read.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (!assign) return false;
  const variable = assign[1];
  for (const m of bodyScaffold.matchAll(/\bif\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const close = matchParen(bodyScaffold, open);
    if (close === -1) continue;
    const cond = squash(body.slice(open, close));
    if (new RegExp(`(?:^|[^\\w$])${variable}(?:[^\\w$]|$)`).test(cond) && cond.includes(squash(required))) return true;
  }
  return false;
}

export interface Verdict {
  unexempted: Finding[];
  /** Exemptions that did not match exactly one finding, or whose guard is gone. */
  broken: string[];
}

/** Apply the allow-list to every finding. Pure, so the negative control can run it too. */
export function evaluate(
  findings: Finding[],
  analyses: Map<string, FileAnalysis>,
  allow: readonly Exemption[]
): Verdict {
  const exempted = new Set<Finding>();
  const broken: string[] = [];
  for (const e of allow) {
    const hits = findings.filter((f) => f.rule === e.rule && f.file === e.file && f.fn === e.fn && f.read === e.read);
    const key = `${e.rule} ${e.file}#${e.fn} ${e.read}`;
    if (hits.length !== 1) {
      broken.push(`${key}: matches ${hits.length} findings, must match exactly 1 (0 = stale entry, 2+ = a second read)`);
      continue;
    }
    if (e.guardedBy) {
      const a = analyses.get(e.file);
      if (!a || !conditionGuards(a, e.fn, e.read, e.guardedBy)) {
        broken.push(`${key}: no longer guarded by \`${e.guardedBy}\` in an if-condition on the same variable`);
        continue;
      }
    }
    exempted.add(hits[0]);
  }
  return { unexempted: findings.filter((f) => !exempted.has(f)), broken };
}

// ───────────────────────────────────────────────────────────────────────────
// The tree
// ───────────────────────────────────────────────────────────────────────────

const toRel = (root: string, f: string) => path.relative(root, f).split(path.sep).join('/');

/** Route files under `<root>/app` (SC-3), repo-relative. */
export function collectRouteFiles(root: string): string[] {
  return listSourceFiles(root, path.join(root, 'app'), ROUTE_BASENAME)
    .map((f) => toRel(root, f))
    .sort();
}

const isTestPath = (rel: string) =>
  /(^|\/)__tests__\//.test(rel) || /\.(test|spec)\.[a-z]+$/.test(rel) || rel.startsWith('tests/');

/** Non-route, non-test source files I1a also reads (SQ-10). */
export function collectHeaderScanFiles(root: string): string[] {
  const files = [
    ...listSourceFiles(root, path.join(root, 'app'), CODE_EXT),
    ...listSourceFiles(root, path.join(root, 'lib'), CODE_EXT),
  ].map((f) => toRel(root, f));
  if (fs.existsSync(path.join(root, 'middleware.ts'))) files.push('middleware.ts');
  return files.filter((f) => !isTestPath(f) && !ROUTE_BASENAME.test(path.posix.basename(f))).sort();
}

export function scanTree(root: string): {
  routes: string[];
  others: string[];
  findings: Finding[];
  analyses: Map<string, FileAnalysis>;
} {
  const routes = collectRouteFiles(root);
  const others = collectHeaderScanFiles(root);
  const analyses = new Map<string, FileAnalysis>();
  const findings: Finding[] = [];
  for (const rel of routes) {
    const a = analyseRoute(rel, fs.readFileSync(path.join(root, rel), 'utf8'));
    analyses.set(rel, a);
    findings.push(...a.findings);
  }
  for (const rel of others) findings.push(...analyseSourceForHeaderReads(rel, fs.readFileSync(path.join(root, rel), 'utf8')));
  return { routes, others, findings, analyses };
}

const fmt = (f: Finding) => `${f.rule} ${f.file}:${f.line} (${f.fn}) ${f.read}`;

const FIX =
  'Take the id from the session (`getUser()`), never from the request. If the route is genuinely public, ' +
  'add a PERMANENT entry to ALLOW with a reason and raise its cap in the same PR, justified in the PR body.';

// ───────────────────────────────────────────────────────────────────────────
// Tests: the real tree
// ───────────────────────────────────────────────────────────────────────────

const TREE = scanTree(REPO_ROOT);

describe('repo-wide guard: no route takes the caller identity from the request', () => {
  describe('the guard actually ran', () => {
    /*
     * Vacuity floors (SA CR-1), not counts: 520 route files and 1,994 non-route
     * files on 2026-12-06. They catch an EMPTIED scan. If a deliberate deletion
     * ever trips one, lower the floor; do not work around it. The wiring is
     * proven by the required paths and the independent listing below.
     */
    const floor = (what: string, n: number, min: number) => {
      if (n < min) {
        throw new Error(
          `${what}: ${n} scanned, floor ${min}. This is an emptied-scan floor, not a count: if files were ` +
            'deleted on purpose, lower the floor in this file; otherwise the walker or the scan root is broken.'
        );
      }
    };

    it('scanned a plausible number of route files (emptied-scan floor)', () => {
      floor('Route files', TREE.routes.length, 300);
    });

    it('scanned a plausible number of non-route source files for I1a (emptied-scan floor)', () => {
      floor('Non-route source files', TREE.others.length, 1000);
      expect(TREE.others).toContain('middleware.ts');
      expect(TREE.others.some((f) => f.startsWith('lib/'))).toBe(true);
      expect(TREE.others.some((f) => isTestPath(f))).toBe(false);
    });

    it.each([
      'app/oauth/callback/[plugin]/route.ts',
      'app/go/[code]/route.ts',
      'app/api/website/booking/intake/route.ts',
      'app/api/test/generate-agent-v5-test-wrapper/route.ts',
      'app/api/agents/route.ts',
    ])('scanned %s (a move or a walker bug cannot pass by matching nothing)', (file) => {
      if (!TREE.routes.includes(file)) {
        throw new Error(
          `${file} was not scanned. If it was moved or deleted on purpose, edit this list; ` +
            'otherwise the walker or the scan root is broken.'
        );
      }
    });

    it('the walker sees exactly the route files an independent listing of app/ sees', () => {
      const independent = listEveryFileUnconditionally(path.join(REPO_ROOT, 'app'))
        .map((f) => toRel(REPO_ROOT, f))
        .filter((f) => ROUTE_BASENAME.test(path.posix.basename(f)))
        .sort();
      expect(TREE.routes).toEqual(independent);
    });

    it('no pages/ or src/ router exists (routes there would be outside this scan)', () => {
      for (const dir of ['pages', 'src/app', 'src/pages']) {
        expect(fs.existsSync(path.join(REPO_ROOT, dir))).toBe(false);
      }
    });
  });

  describe('the ratchet', () => {
    it.each(Object.keys(CAPS) as Rule[])('%s: the exemption lists equal their caps', (rule) => {
      for (const kind of ['PERMANENT', 'PARKED'] as const) {
        const n = ALLOW.filter((e) => e.rule === rule && e.kind === kind).length;
        if (n !== CAPS[rule][kind]) {
          throw new Error(
            `${rule} ${kind}: ${n} entries, cap ${CAPS[rule][kind]}. Caps are asserted by equality: ` +
              'lower the cap in the commit that removes an entry; raising one needs a PR-body justification.'
          );
        }
      }
    });

    it('every exemption is dated and reasoned, and none is a duplicate', () => {
      const keys = ALLOW.map((e) => `${e.rule}|${e.file}|${e.fn}|${e.read}`);
      expect(new Set(keys).size).toBe(keys.length);
      for (const e of ALLOW) {
        expect(e.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(e.reason.length).toBeGreaterThan(40);
        expect(e.read).not.toMatch(/:\d+$/); // SC-2: never a line number
      }
    });
  });

  it('I1a, I1b, I2, I2c, I3: no unexempted finding and no broken exemption', () => {
    const verdict = evaluate(TREE.findings, TREE.analyses, ALLOW);
    const report = [
      ...verdict.unexempted.map((f) => `FINDING ${fmt(f)}`),
      ...verdict.broken.map((b) => `EXEMPTION ${b}`),
    ];
    if (report.length > 0) throw new Error(`${report.join('\n')}\n\n${FIX}`);
  });

  it('every PERMANENT entry is live: the scan really flags real files (corpus wiring)', () => {
    for (const e of ALLOW) {
      const hits = TREE.findings.filter((f) => f.rule === e.rule && f.file === e.file && f.fn === e.fn && f.read === e.read);
      expect(hits).toHaveLength(1);
    }
  });

  /*
   * SC-10: derived, not hard-coded. Route files that name a header-shaped user
   * id ONLY inside comments prove, on real files, that the shared stripper runs
   * before matching and that a comment never trips I1.
   */
  it('comment corpus: files naming the header only in comments yield no I1 finding', () => {
    const NAME_IN_TEXT = /x-[a-z0-9_-]*(?:(?:user|actor|owner)[-_ ]?id|uid)\b/i;
    const corpus = TREE.routes.filter((rel) => {
      const raw = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      return NAME_IN_TEXT.test(raw) && !NAME_IN_TEXT.test(prepare(raw).src);
    });
    expect(corpus.length).toBeGreaterThanOrEqual(3);
    const i1 = TREE.findings.filter((f) => corpus.includes(f.file) && (f.rule === 'I1a' || f.rule === 'I1b'));
    expect(i1).toEqual([]);
  });

  /*
   * Live false-positive shapes, asserted clean. If one of these files is moved
   * or deleted on purpose, edit this list: it pins real examples of shapes the
   * rules must not flag, it is not an exemption.
   */
  it.each([
    ['3: headers.has() as a boolean', 'app/api/audit/query/route.ts'],
    ['4: owner from a database row', 'app/api/website/public/[subdomain]/route.ts'],
    ['4: owner from a database row', 'app/api/website/analytics/track/route.ts'],
    ['4: owner from a database row', 'app/go/[code]/route.ts'],
    ['4b: same name in two functions', 'app/api/public/newsletter/subscribe/route.ts'],
    ['5: admin target id beside a session source', 'app/api/admin/chat-usage/route.ts'],
  ])('live false-positive shape %s stays clean: %s', (_shape, file) => {
    if (!TREE.routes.includes(file)) {
      throw new Error(`${file} is gone. If it was moved or deleted on purpose, edit this list.`);
    }
    expect(TREE.findings.filter((f) => f.file === file)).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Tests: fixtures
// ───────────────────────────────────────────────────────────────────────────

const rulesOf = (code: string, rel = 'app/api/fixture/route.ts') => analyseRoute(rel, code).findings.map((f) => f.rule);

/** RF1: `app/api/test/generate-agent-v5-test-wrapper/route.ts` at cddc1916, lines 64-77, verbatim. */
const RF1_PRE_FIX = `export async function POST(req: NextRequest) {
  const startTime = Date.now();

  try {
    const body: V5TestWrapperRequest = await req.json();

    const {
      enhancedPrompt,
      technicalWorkflow,
      userId,
      provider,
      model,
      skipDslBuilder,
    } = body;
  } catch (e) {}
}`;

/** The pre-fix helper, from `app/api/agents/route.ts` at 2dd1186e^1. */
const PRE_FIX_HELPER = `function getUserIdFromRequest(request: NextRequest): string | null {
  const userIdHeader = request.headers.get('x-user-id');
  const authHeader = request.headers.get('authorization');
  if (userIdHeader) {
    return userIdHeader;
  }
  return null;
}
export async function GET(request: NextRequest) {
  const userId = getUserIdFromRequest(request);
}`;

describe('fixtures: shapes that must NOT be flagged', () => {
  it.each<[string, string]>([
    ['1: the call shape in a line comment', "// const u = request.headers.get('x-user-id');\nexport async function GET() {}"],
    ['1: the call shape in a block comment', "/* request.headers.get('x-user-id'); body.userId */ export async function GET() {}"],
    [
      '2: the name inside a CORS allow-list string',
      "export async function OPTIONS() { return new Response(null, { headers: { 'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-user-id' } }); }",
    ],
    ['3: headers.has() is a boolean', "export async function GET(r) { const u = await getUser(); log({ legacy: r.headers.has('x-user-id') }); }"],
    ['4: owner from a database row', 'export async function GET() { const pageResult = await repo.find(); const owner = pageResult.data.user_id; }'],
    [
      '4b: the same name in two functions',
      'async function resolveOwner(s) { const { data } = await repo.find(s); return data?.user_id ?? null; }\n' +
        'export async function POST(request) { const parsed = S.safeParse(await request.json()); const data = parsed.data; }',
    ],
    [
      '5: admin target id beside a session source',
      "export async function GET(request) { await requireAdmin(logger); const t = new URL(request.url).searchParams.get('userId'); }",
    ],
    ['a correlation header', "export async function GET(r) { const c = r.headers.get('x-correlation-id'); }"],
    ['an owner filter', "export async function GET() { const u = await getUser(); q.eq('user_id', u.id); }"],
    ['a uuid header is not a uid', "export async function GET(r) { const c = r.headers.get('x-request-uuid'); }"],
    [
      'CR-2: a named admin handler passed to a wrapper, returning a Response that names the target id',
      'async function handler(req) {\n  await requireAdmin(logger);\n' +
        "  const userId = new URL(req.url).searchParams.get('userId');\n" +
        '  return NextResponse.json({ userId });\n}\nexport const GET = withCronRunRecord(\'x\', handler);',
    ],
    [
      'CR-2: a handleX(body) helper returning a Response, in a file with a session',
      'async function handleUpdate(body) {\n  const t = body.userId;\n  return NextResponse.json({ ok: true, t });\n}\n' +
        'export async function POST(req) { const u = await getUser(); return handleUpdate(await req.json()); }',
    ],
    [
      'QA E8: deleting and setting the header in a route with a session',
      "export async function POST(req) { const u = await getUser(); const h = new Headers(req.headers);\n" +
        "  h.delete('x-user-id'); h.set('x-user-id', u.id); }",
    ],
  ])('%s', (_label, code) => {
    expect(rulesOf(code)).toEqual([]);
  });
});

describe('session sources are bare calls (SA S-2)', () => {
  it.each<[string, string, Rule[]]>([
    ['a receiver-qualified getUser is not a session', 'export async function POST(req) { const body = await req.json(); await repo.getUser(body.userId); }', ['I2']],
    ['the bare call is a session', 'export async function POST(req) { const body = await req.json(); await getUser(); const t = body.userId; }', []],
    ['.auth.getUser() is a session', 'export async function POST(req) { const body = await req.json(); await supabase.auth.getUser(); const t = body.userId; }', []],
    ['a receiver-qualified requireAdmin is not a session', 'export async function POST(req) { const body = await req.json(); await x.requireAdmin(l); const t = body.userId; }', ['I2']],
  ])('%s', (_label, code, rules) => {
    expect([...new Set(rulesOf(code))]).toEqual(rules);
  });
});

describe('fixtures: shapes that MUST be flagged', () => {
  it.each<[string, string, Rule]>([
    ['FN1: the RF1 multi-line destructure', RF1_PRE_FIX, 'I2'],
    ['FN2: the pre-fix helper (header read)', PRE_FIX_HELPER, 'I1a'],
    ['FN2: the pre-fix helper (returns it)', PRE_FIX_HELPER, 'I3'],
    ['FN3: X-User-Id', "export async function GET(r) { r.headers.get('X-User-Id'); }", 'I1a'],
    ['FN3: x_user_id', "export async function GET(r) { r.headers.get('x_user_id'); }", 'I1a'],
    ['FN3: x-userid', "export async function GET(r) { r.headers.get('x-userid'); }", 'I1a'],
    ['FN3: x-uid', "export async function GET(r) { r.headers.get('x-uid'); }", 'I1a'],
    ['FN3: x-actor-id', "export async function GET(r) { r.headers.get('x-actor-id'); }", 'I1a'],
    ['FN3: headers() from next/headers', "export async function GET() { headers().get('x-owner-id'); }", 'I1a'],
    ['FN3: across lines, double quotes', 'export async function GET(r) { r.headers.get(\n  "x-user-id"\n); }', 'I1a'],
    ['FN3: a template literal', 'export async function GET(r) { r.headers.get(`x-user-id`); }', 'I1a'],
    ['FN4: the name held in a constant (I1b)', "const H = 'x-user-id';\nexport async function GET(r) { r.headers.get(H); }", 'I1b'],
    ['FN5: a header read beside a session is still I1', "export async function GET(r) { await getUser(); r.headers.get('x-user-id'); }", 'I1a'],
    ['FN6: a query read across lines', "export async function GET(r) { const u = url.searchParams.get(\n  'user_id'\n); }", 'I2'],
    ['FN6: a cookie read', "export async function GET() { const u = cookies().get('userId'); }", 'I2'],
    ['FN7: a Zod-parsed body', 'export async function POST(req) { const parsed = S.safeParse(await req.json()); const id = parsed.data.userId; }', 'I2'],
    ['FN7: a destructure from safeParse data', 'export async function POST(req) { const { data: input } = S.safeParse(await req.json()); const id = input.userId; }', 'I2'],
    ['SC-9: JSON.parse of the raw body', 'export async function POST(req) { const body2 = JSON.parse(await req.text()); const id = body2.userId; }', 'I2'],
    ['SC-9: raw text then JSON.parse', 'export async function POST(req) { const raw = await req.text(); const parsed = JSON.parse(raw); return parsed.user_id; }', 'I2'],
    ['body.userId by name', 'export async function POST() { const u = body.userId; }', 'I2'],
    ["body['userId']", "export async function POST() { const u = body['userId']; }", 'I2'],
    ['an arrow helper that returns the body id', 'const pick = async (req) => { const b = await req.json(); return b.userId; };\nexport async function POST(req) { await pick(req); }', 'I3'],
  ])('%s', (_label, code, rule) => {
    expect(rulesOf(code)).toContain(rule);
  });

  it('I2c: a user-id path segment with no session source', () => {
    expect(rulesOf('export async function GET() { return 1; }', 'app/api/x/[userId]/route.ts')).toContain('I2c');
    expect(rulesOf('export async function GET() { await getUser(); }', 'app/api/x/[userId]/route.ts')).toEqual([]);
    expect(rulesOf('export async function GET() { return 1; }', 'app/api/x/[id]/route.ts')).toEqual([]);
  });

  it('reports the right line and enclosing function, CRLF included', () => {
    const f = analyseRoute('app/api/x/route.ts', "const a = 1;\r\nasync function runJob(r) {\r\n  const u = r.headers.get('x-user-id');\r\n}\r\n").findings;
    expect(f).toEqual([
      { rule: 'I1a', file: 'app/api/x/route.ts', fn: 'runJob', read: "headers.get('x-user-id')", line: 3 },
    ]);
  });
});

/*
 * SC-7: KNOWN GAPS, asserted NOT flagged. Each is named in the header. Closing
 * one means flipping its assertion and editing the header paragraph.
 */
describe('known gaps (asserted, so a fix or a regression is visible)', () => {
  it('G4: a gated GET and an ungated POST reading body.userId in one file pass I2 (file-level)', () => {
    const code =
      'export async function GET() { const u = await getUser(); }\n' +
      'export async function POST(req) { const body = await req.json(); const id = body.userId; }';
    expect(rulesOf(code)).toEqual([]);
  });

  it('G5: an id inside an opaque, decoded parameter is invisible', () => {
    const code =
      "export async function GET(req) { const s = new URL(req.url).searchParams.get('state');\n" +
      "  const decoded = JSON.parse(Buffer.from(s, 'base64').toString()); const id = decoded.user_id; }";
    expect(rulesOf(code)).toEqual([]);
  });

  it('a body-id helper outside route files is not read by I2 or I3', () => {
    const code = 'export function callerOf(body) { return body.userId; }';
    expect(analyseSourceForHeaderReads('lib/x/callerOf.ts', code)).toEqual([]);
  });
});

describe('the allow-list mechanics (SC-1, SC-2)', () => {
  const CRON = (cond: string, reads = 1) =>
    'async function runJob(request) {\n' +
    "  let ids = [];\n" +
    Array.from({ length: reads }, () => "  const onlyUser = new URL(request.url).searchParams.get('userId');\n").join('') +
    `  if (${cond}) { ids = ids.filter((id) => id === onlyUser); }\n` +
    '}\nexport const GET = wrap(runJob);';
  const ENTRY: Exemption = {
    rule: 'I2',
    kind: 'PERMANENT',
    file: 'app/api/cron/x/route.ts',
    fn: 'runJob',
    read: "searchParams.get('userId')",
    guardedBy: "process.env.NODE_ENV === 'development'",
    since: '2026-12-06',
    reason: 'fixture',
  };
  const verdictFor = (code: string) => {
    const a = analyseRoute(ENTRY.file, code);
    return evaluate(a.findings, new Map([[ENTRY.file, a]]), [ENTRY]);
  };

  it('a guarded single read is exempted', () => {
    const v = verdictFor(CRON("onlyUser && process.env.NODE_ENV === 'development'"));
    expect(v).toEqual({ unexempted: [], broken: [] });
  });

  it('SC-1: without the development condition the entry breaks and the read is a finding', () => {
    const v = verdictFor(CRON('onlyUser'));
    expect(v.broken).toHaveLength(1);
    expect(v.unexempted).toHaveLength(1);
  });

  it('SC-1: the condition must test the same variable', () => {
    const v = verdictFor(CRON("other && process.env.NODE_ENV === 'development'"));
    expect(v.broken).toHaveLength(1);
  });

  it('SC-2: a second identical read breaks the entry', () => {
    const v = verdictFor(CRON("onlyUser && process.env.NODE_ENV === 'development'", 2));
    expect(v.broken[0]).toMatch(/matches 2 findings/);
    expect(v.unexempted).toHaveLength(2);
  });

  it('SC-2: an entry that matches nothing is stale', () => {
    const v = verdictFor('export async function GET() { await getUser(); }');
    expect(v.broken[0]).toMatch(/matches 0 findings/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Corpus negative control (SQ-6, SC-3): real files on disk, outside the repo
// ───────────────────────────────────────────────────────────────────────────

describe('corpus negative control: the same pipeline over a real temporary tree', () => {
  let root = '';

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-guard-'));
    const put = (rel: string, code: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), code);
    };
    put('app/api/nc-i1/route.ts', "export async function GET(r) { await getUser(); r.headers.get('x-user-id'); }");
    put('app/api/nc-i2/route.ts', RF1_PRE_FIX);
    put('app/nc-i3/route.ts', PRE_FIX_HELPER);
    put('app/build/nc/route.ts', RF1_PRE_FIX);
    put('app/api/nc-i2c/[userId]/route.ts', 'export async function GET() { return 1; }');
    put('build/route.ts', RF1_PRE_FIX);
    put('archive/app/api/old/route.ts', RF1_PRE_FIX);
    put('app/api/clean/route.ts', "export async function GET() { const u = await getUser(); }");
  });

  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it('lists route files under app/ only, with `build` below the root walked (D3, SC-3)', () => {
    expect(collectRouteFiles(root)).toEqual([
      'app/api/clean/route.ts',
      'app/api/nc-i1/route.ts',
      'app/api/nc-i2/route.ts',
      'app/api/nc-i2c/[userId]/route.ts',
      'app/build/nc/route.ts',
      'app/nc-i3/route.ts',
    ]);
  });

  it('reports exactly the planted findings', () => {
    const tree = scanTree(root);
    const verdict = evaluate(tree.findings, tree.analyses, []);
    const got = [...new Set(verdict.unexempted.map((f) => `${f.rule} ${f.file}`))].sort();
    expect(got).toEqual([
      'I1a app/api/nc-i1/route.ts',
      'I1a app/nc-i3/route.ts',
      'I2 app/api/nc-i2/route.ts',
      'I2 app/build/nc/route.ts',
      'I2c app/api/nc-i2c/[userId]/route.ts',
      'I3 app/nc-i3/route.ts',
    ]);
  });
});

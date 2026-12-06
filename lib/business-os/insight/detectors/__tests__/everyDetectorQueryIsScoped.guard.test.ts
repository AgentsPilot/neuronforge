/**
 * Every detector query is scoped to one owner, directly or by a named proxy.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A GUARD AND NOT A REFACTOR
 *
 * BizQL exists to remove this risk class, and its header says so: "The ~29
 * insight detectors each hand-write their own Supabase query and their own
 * `.eq('user_id', …)`. Since every repository uses the service-role client
 * (RLS bypassed), that is 29 independent chances to forget the only tenant
 * boundary the product has."
 *
 * Measured 2026-12-04: 50 detector files, 114 raw queries, and 105 of them
 * carry `.eq('user_id', …)` in the chain. The other NINE are scoped by proxy —
 * they filter on an id list or a subdomain obtained from an earlier scoped
 * read:
 *
 *   AcqTrafficDrop          website_page_views  by subdomain
 *   AgentsStopped           agent_executions    by agent_id list
 *   ConvAbandonedBookings   scheduling_services by id list (x2)
 *   WebIncompleteContent    website_blocks      by page_id
 *   WebLinkNotConverting    smart_link_clicks   by smart_link_id list
 *   WebMissingCta           website_blocks      by page_id
 *   WebMissingCta           website_page_views  by page_id list
 *
 * None of those is a leak TODAY. Each is one careless edit from being one: the
 * boundary lives in a read somewhere above, and nothing in the query says so.
 * This test is the thing that says so.
 *
 * It does not force a migration. It forces the exemption to be DECLARED, so a
 * new unscoped query fails here rather than passing unnoticed, and so the list
 * can only shrink.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const CATALOG = join(__dirname, '..', 'catalog');

/**
 * Queries whose tenant boundary is an id obtained from an earlier scoped read.
 *
 * Keyed `File.ts:table`. Each entry is a claim somebody checked: the filter
 * value cannot be supplied by a caller and came from a query that was itself
 * scoped to this owner.
 *
 * SHRINK THIS LIST, NEVER GROW IT. A new unscoped query is a new chance to
 * forget the only tenant boundary the product has, and "it is scoped upstream"
 * is exactly what somebody said about each of these.
 */
/*
 * `Set<string>` is written out because the list is EMPTY and must stay that
 * way. An empty `new Set([])` infers `Set<never>`, which makes every
 * `.has(key)` below a type error — so the annotation is what lets the list
 * reach zero without the guard that reads it ceasing to compile.
 */
const SCOPED_BY_PROXY = new Set<string>([
  /*
   * TWO MORE RETIRED, both now read through the catalog:
   *
   *   AcqTrafficDropDetector.ts:website_page_views  — "the business's own
   *     subdomain, which is globally unique by construction". True, and a
   *     property of the DATA rather than a filter. Both reads also became
   *     `count distinct` instead of sizing a Set over capped rows.
   *   WebLinkNotConvertingDetector.ts:smart_link_clicks — scoped by the link
   *     ids read above it. `link_clicks` is declared
   *     `userScope: { kind: 'relation', relation: 'link' }`, so the compiler
   *     reaches the owner through the link the click belongs to.
   */
  /*
   * `AgentsStoppedDetector.ts:agent_executions` RETIRED, and the list is now
   * EMPTY — every unscoped detector read is gone.
   *
   * It did not move to BizQL: the detector calls `deadLetteredRuns` instead,
   * which reads one bounded window per agent through the agent ids it is
   * handed. That removed the entry AND two defects this detector shared with
   * that function before it was fixed — the newest-row-of-any-kind test, which
   * went quiet for the whole of every retry window, and a 200-row cap shared
   * across 59 agents.
   *
   * KEEP THIS LIST EMPTY. Its own rule was always "shrink, never grow", and an
   * empty list is the only state in which that rule needs no judgement.
   */
  /*
   * THREE ENTRIES RETIRED HERE, which is this list working as intended.
   *
   *   ConvAbandonedBookingsDetector.ts:scheduling_services
   *   WebMissingCtaDetector.ts:website_blocks
   *   WebMissingCtaDetector.ts:website_page_views
   *
   * All three read through BizQL now, so the compiler forces `user_id` from
   * the context and there is no proxy left to declare. Two of them were worse
   * than "scoped by proxy" when examined: the `scheduling_services` reads in
   * `ConvAbandonedBookingsDetector` carried no owner filter of ANY kind -- its
   * two private helpers did not even take a `userId` -- and the same was true
   * of both reads in `WebMissingCtaDetector`. Nothing leaked, because the ids
   * came from this owner's own rows; the boundary simply was not expressed
   * anywhere, which is precisely what the entry was admitting.
   */
  /*
   * `WebIncompleteContentDetector.ts:website_blocks` RETIRED TOO, and it was
   * the last page-ids entry. Same shape as `WebMissingCtaDetector`'s: a block
   * read filtered only by `.eq('page_id', page.id)`, inside a loop, with no
   * owner filter of any kind. `sections` is scoped
   * `{ kind: 'relation', relation: 'page' }`, so the compiler reaches the owner
   * through the page the block belongs to — and the N+1 became one read.
   */
]);

interface Query {
  file: string;
  line: number;
  table: string;
  scoped: boolean;
}

function detectorQueries(): Query[] {
  const found: Query[] = [];

  for (const name of readdirSync(CATALOG).filter(f => f.endsWith('Detector.ts'))) {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * COMMENTS ARE STRIPPED FIRST, and this guard learned that the hard way.
     *
     * Every migrated detector now carries a note explaining the read it USED to
     * make, and those notes quote it — `.from('business_profiles')` among them.
     * Scanning the raw source counted the explanation as a query and reported
     * an unscoped read that does not exist, which is a guard crying wolf about
     * its own documentation.
     *
     * Blanked rather than removed, so the line numbers this reports still match
     * the file a reader opens.
     *
     * `attendanceIsReadOffTheMeeting` strips comments for the mirror-image
     * reason and says so: "A guard whose slice boundary was itself a comment
     * has already produced one false pass in this codebase." A false alarm is
     * the kinder half of the same bug.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const src = readFileSync(join(CATALOG, name), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
      .replace(/(^|[^:])\/\/[^\n]*/g, (match, prefix) => prefix + ' '.repeat(match.length - prefix.length));

    const pattern = /\.from\('([a-z_]+)'\)/g;

    let match: RegExpExecArray | null;
    while ((match = pattern.exec(src)) !== null) {
      /*
       * The chain, as text. 900 characters is comfortably more than the longest
       * detector query and short enough not to reach the next one.
       */
      const chain = src.slice(match.index, match.index + 900);

      found.push({
        file: name,
        line: src.slice(0, match.index).split('\n').length,
        table: match[1],
        scoped: /\.(eq|in)\(\s*['"]user_id['"]/.test(chain),
      });
    }
  }

  return found;
}

const QUERIES = detectorQueries();

describe('every detector query is scoped to one owner', () => {
  it('found raw queries to check, so this cannot pass vacuously', () => {
    /*
     * A FLOOR, NOT A COUNT. Detectors are being migrated to BizQL, and every
     * migration REMOVES raw queries — so pinning the total made this fail on
     * progress rather than on a regression, which it duly did. What must not
     * happen is the set quietly emptying while the file still passes.
     *
     * When this finally reaches zero the guard has done its job and should be
     * deleted along with the proxy list, not loosened.
     */
    expect(QUERIES.length).toBeGreaterThan(0);
  });

  it('no query is unscoped without a declared proxy', () => {
    const undeclared = QUERIES.filter(
      q => !q.scoped && !SCOPED_BY_PROXY.has(`${q.file}:${q.table}`)
    ).map(q => `${q.file}:${q.line} from('${q.table}')`);

    expect(undeclared).toEqual([]);
  });

  it('the proxy list only names queries that are actually unscoped', () => {
    /*
     * Keeps the list honest in the other direction: once a query gains its own
     * `.eq('user_id')`, its exemption is dead weight and must come out, or the
     * list stops meaning anything.
     */
    const unscoped = new Set(
      QUERIES.filter(q => !q.scoped).map(q => `${q.file}:${q.table}`)
    );

    const stale = [...SCOPED_BY_PROXY].filter(entry => !unscoped.has(entry));
    expect(stale).toEqual([]);
  });

  it('every raw query is either directly scoped or a declared proxy', () => {
    /*
     * The real invariant, stated without a magic number: the two sets together
     * account for every raw query, so nothing can sit outside both.
     *
     * This replaced "at least 100 scope themselves directly", which was a
     * measurement of the day it was written and broke the first time a
     * migration removed two queries.
     */
    const direct = QUERIES.filter(q => q.scoped).length;
    const viaProxy = QUERIES.filter(
      q => !q.scoped && SCOPED_BY_PROXY.has(`${q.file}:${q.table}`)
    ).length;

    expect(direct + viaProxy).toBe(QUERIES.length);
  });

  it('reports how much is left to migrate, so the number is visible', () => {
    /*
     * Not an assertion about the figure — a place for it to be read. BizQL's
     * header names the detectors as one of its three intended consumers and
     * none of them used it; this is the count going down.
     */
    const files = new Set(QUERIES.map(q => q.file)).size;
    // eslint-disable-next-line no-console
    console.log(`  [bizql migration] ${QUERIES.length} raw queries left across ${files} detector files`);
    expect(files).toBeGreaterThan(0);
  });
});

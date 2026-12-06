import { WebLinkNotConvertingDetector } from '../WebLinkNotConvertingDetector';
import * as detectorQuery from '../../detectorQuery';
import { isFieldPredicate } from '@/lib/business-os/bizql/types';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../detectorQuery');

const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');

beforeEach(stub.__reset);

interface Link { id: string; code: string; name: string; destination_type: string; is_active: boolean }
/*
 * `link_id`, which is the CATALOG's name for the `smart_link_id` column. The
 * fixture speaks the same language as the query now, and the rename is the
 * whole reason the read moved: `link_clicks` is scoped through the link it
 * belongs to, so the compiler reaches the owner by that relation.
 */
interface Click { link_id: string; converted: boolean }

/*
 * No hand-rolled client. The stub applies the clauses the detector declares —
 * `is_active eq true` on the links, the id list and the `clicked_at` floor on
 * the clicks — where the mock this replaces had to watch for each of them by
 * hand and silently ignored the rest.
 */
function link(id: string, overrides: Partial<Link> = {}): Link {
  return { id, code: id, name: `Link ${id}`, destination_type: 'booking', is_active: true, ...overrides };
}

function clicks(id: string, n: number, converted = 0): Click[] {
  return Array.from({ length: n }, (_, i) => ({
    link_id: id,
    converted: i < converted,
    /* Inside the window: the detector really filters on it now. */
    clicked_at: new Date().toISOString(),
  })) as Click[];
}

function detector(links: Link[], clickRows: Click[]) {
  stub.__setRows('links', links);
  stub.__setRows('link_clicks', clickRows);

  const d = new WebLinkNotConvertingDetector({} as never);
  (d as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  (d as unknown as { logDetection: () => void }).logDetection = () => {};
  return d;
}

describe('WebLinkNotConvertingDetector', () => {
  it('reports a link with real clicks and no conversions', async () => {
    const d = detector([link('a')], clicks('a', 40));

    const result = await d.evaluate('user-1');

    expect(result).not.toBeNull();
    expect(result!.affectedCount).toBe(1);
    expect(result!.processParameters!.wasted_clicks).toBe(40);
    expect(result!.affectedEntityIds).toEqual(['a']);
  });

  it('stays silent for a link that converted even once', async () => {
    /*
     * One booking is proof the path works end to end. Whether one in forty is
     * good is a judgement about the offer; this detector only claims the
     * unambiguous case, which is none.
     */
    const d = detector([link('a')], clicks('a', 40, 1));

    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('stays silent below the click floor', async () => {
    // Four clicks and no booking is four people, not a broken booking page.
    const d = detector([link('a')], clicks('a', 4));

    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('ignores links the owner has switched off', async () => {
    const d = detector(
      [link('a', { is_active: false }), link('b')],
      [...clicks('a', 200), ...clicks('b', 20)]
    );

    const result = await d.evaluate('user-1');
    expect(result!.affectedEntityIds).toEqual(['b']);
    expect(result!.processParameters!.wasted_clicks).toBe(20);
  });

  it('never reads clicks from before attribution worked', async () => {
    /*
     * The guard that matters most. `converted` was false on every row until the
     * booking flow started sending a session id, so a window reaching back
     * beyond that date would report every link on every existing account as
     * converting nobody. The floor is a correctness boundary, not a preference.
     */
    const d = detector([link('a')], clicks('a', 40));

    await d.evaluate('user-1');

    /*
     * Read off the QUERY the detector issued, rather than off a mock that
     * watched for `.gte('clicked_at', …)`. Same assertion, and it now fails if
     * the clause stops being sent at all rather than only if its value moves.
     */
    const clickQuery = stub.__queries().find(q => q.entity === 'link_clicks');
    expect(clickQuery).toBeDefined();

    /*
     * `Predicate` is a union — a field predicate, a relation predicate, and/or
     * /not — so the clause is narrowed by shape rather than cast. A guard that
     * lied about the type here would compile and then read `undefined`.
     */
    const floor = (clickQuery!.where ?? [])
      .filter(isFieldPredicate)
      .find(w => w.field === 'clicked_at');

    expect(floor).toBeDefined();
    expect(new Date(String(floor!.value)).getTime()).toBeGreaterThanOrEqual(
      new Date('2026-09-17T00:00:00.000Z').getTime()
    );
  });

  it('adds up the clicks across several failing links, worst first', async () => {
    const d = detector(
      [link('a'), link('b'), link('c')],
      [...clicks('a', 15), ...clicks('b', 60), ...clicks('c', 20)]
    );

    const result = await d.evaluate('user-1');
    expect(result!.affectedCount).toBe(3);
    expect(result!.affectedEntityIds).toEqual(['b', 'c', 'a']);
    expect(result!.processParameters!.wasted_clicks).toBe(95);
  });

  it('reports no percentage change, having no baseline to compare against', async () => {
    // A hardcoded 100 here reaches the owner as "a 100% change", which is the
    // fabricated statistic this module has already had to remove sixteen times.
    const d = detector([link('a')], clicks('a', 40));

    const result = await d.evaluate('user-1');
    expect(result!.percentChange).toBe(0);
  });

  it('says nothing when there are no links at all', async () => {
    const d = detector([], []);

    expect(await d.evaluate('user-1')).toBeNull();
  });
});

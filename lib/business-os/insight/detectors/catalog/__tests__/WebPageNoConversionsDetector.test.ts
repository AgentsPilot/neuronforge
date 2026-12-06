import { WebPageNoConversionsDetector, pageHasContact } from '../WebPageNoConversionsDetector';
import * as detectorQuery from '../../detectorQuery';

jest.mock('../../detectorQuery');

const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');

beforeEach(stub.__reset);

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

interface Page { id: string; slug: string | null; title: string; page_type: string }
interface View { page_id: string; session_id: string | null }

/**
 * The pages and views come through the catalog; the contacts do NOT.
 *
 * That read selects `source_metadata->>capture_page_url`, a path into a jsonb
 * column, which BizQL's field predicates cannot address — so it stays raw and
 * keeps its chainable stand-in here.
 */
function contactClient(contactUrls: string[]) {
  return {
    from() {
      const chain: Record<string, unknown> = {
        then: (r: (v: { data: unknown; error: null }) => unknown) =>
          r({ data: contactUrls.map(capture_page_url => ({ capture_page_url })), error: null }),
      };
      for (const m of ['select', 'eq', 'gte', 'in', 'order', 'limit']) chain[m] = () => chain;
      return chain;
    },
  };
}

function views(pageId: string, n: number): View[] {
  return Array.from({ length: n }, (_, i) => ({
    page_id: pageId,
    session_id: `${pageId}-s${i}`,
    /* Both filtered on by the real query. */
    is_owner_view: false,
    viewed_at: new Date().toISOString(),
  })) as View[];
}

function detector(pages: Page[], viewRows: View[], contactUrls: string[]) {
  stub.__setRows('pages', pages.map(page => ({ ...page, published: true })));
  stub.__setRows('page_views', viewRows);

  const d = new WebPageNoConversionsDetector(contactClient(contactUrls) as never);
  (d as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  (d as unknown as { logDetection: () => void }).logDetection = () => {};
  return d;
}

describe('pageHasContact', () => {
  it('matches a home page on the site root, which carries no slug', () => {
    /*
     * The bug this exists for: a home page lives at `/c/fny614` and its slug,
     * `home`, appears nowhere in that address. Matching it like any other page
     * meant every enquiry from the home page missed, and a home page that
     * converts perfectly well was reported as converting nobody.
     */
    const home = { slug: 'home', page_type: 'homepage' };
    expect(pageHasContact(home, ['https://site.com/c/fny614'])).toBe(true);
    expect(pageHasContact(home, ['https://site.com/c/fny614/'])).toBe(true);
    expect(pageHasContact(home, ['https://site.com/c/fny614/home'])).toBe(true);
  });

  it('does not credit the home page with an enquiry from a deeper page', () => {
    const home = { slug: 'home', page_type: 'homepage' };
    expect(pageHasContact(home, ['https://site.com/c/fny614/training-package'])).toBe(false);
  });

  it('matches any other page on its slug appearing in the path', () => {
    const landing = { slug: 'adhd-2026', page_type: 'landing' };
    expect(pageHasContact(landing, ['https://site.com/c/fny614/adhd-2026'])).toBe(true);
    expect(pageHasContact(landing, ['https://site.com/c/fny614/other'])).toBe(false);
  });
});

describe('WebPageNoConversionsDetector', () => {
  it('reports a landing page sooner than an ordinary page', async () => {
    /*
     * 25 visitors. Below the general floor of 40, above the landing-page floor
     * of 20, because getting in touch is the only thing a landing page is for.
     */
    const page: Page = { id: 'p1', slug: 'adhd-2026', title: 'ADHD', page_type: 'landing' };
    const d = detector([page], views('p1', 25), []);

    const result = await d.evaluate('user-1');
    expect(result).not.toBeNull();
    expect(result!.processParameters!.page_kind).toBe('landing');
  });

  it('holds a home page to a higher bar', async () => {
    /*
     * The same 25 visitors on a home page says much less: people read it, form
     * a view, and get in touch from the booking page they clicked through to,
     * which is recorded against that page instead.
     */
    const page: Page = { id: 'p1', slug: 'home', title: 'Home', page_type: 'homepage' };
    const d = detector([page], views('p1', 25), []);

    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('stays silent about a home page whose visitors did get in touch', async () => {
    const page: Page = { id: 'p1', slug: 'home', title: 'Home', page_type: 'homepage' };
    const d = detector(
      [page],
      views('p1', 200),
      ['https://site.com/c/fny614?utm_source=whatsapp&_sid=abc']
    );

    expect(await d.evaluate('user-1')).toBeNull();
  });

  it('raises the severity when a landing page is among the failing pages', async () => {
    const ordinary: Page = { id: 'p1', slug: 'about', title: 'About', page_type: 'other' };
    const landing: Page = { id: 'p2', slug: 'adhd-2026', title: 'ADHD', page_type: 'landing' };

    /*
     * Seeded and read one at a time. The stub is SHARED state, so building both
     * detectors first let the second seed overwrite the first and both cases
     * measured the landing page.
     */
    const without = await detector([ordinary], views('p1', 50), []).evaluate('user-1');
    const with_ = await detector([landing], views('p2', 50), []).evaluate('user-1');

    expect(without!.severity).toBe('low');
    expect(with_!.severity).toBe('medium');
  });

  it('calls a mixed set mixed rather than picking one', async () => {
    const d = detector(
      [
        { id: 'p1', slug: 'about', title: 'About', page_type: 'other' },
        { id: 'p2', slug: 'adhd-2026', title: 'ADHD', page_type: 'landing' },
      ],
      [...views('p1', 50), ...views('p2', 50)],
      []
    );

    const result = await d.evaluate('user-1');
    expect(result!.processParameters!.page_kind).toBe('mixed');
  });
});

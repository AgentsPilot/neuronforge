/**
 * The shared customer-surface predicate keeps the onboarding skip list's
 * behaviour exactly (maintenance mode MM-1; SA R-3, workplan §6.3).
 *
 * `legacySkipListCustomerEntries` is a verbatim copy of the lines that were
 * extracted from `middleware.ts`, so each row proves the predicate answers what
 * the skip list answered before. `/invite` is the one addition (R-3); the
 * middleware's own `/invite` branch returns before the skip list, so it changes
 * nothing on the onboarding path.
 */

import { isCustomerSurfacePath, STATIC_FILE_EXTENSION_RE } from '@/lib/routing/customerSurfacePaths';

/** The extracted skip-list lines, as they were on `origin/main` at `0f585b30`. */
function legacySkipListCustomerEntries(pathname: string): boolean {
  return (
    pathname.startsWith('/site') ||
    pathname.startsWith('/c/') ||
    pathname.startsWith('/go/') ||
    pathname === '/book' ||
    pathname.startsWith('/book/') ||
    pathname.startsWith('/invoice/') ||
    pathname.startsWith('/proposal/') ||
    pathname.startsWith('/consent/') ||
    pathname === '/payments/success' ||
    pathname === '/payments/cancelled' ||
    pathname === '/account-deleted'
  );
}

describe('parity with the skip list it replaced', () => {
  it.each([
    // [path, expected]
    ['/site', true],
    ['/site/joe', true],
    ['/sitemap', true], // `/site` was always a bare prefix; kept as-is
    ['/c/abc', true],
    ['/c', false],
    ['/go/abc', true],
    ['/goal', false],
    ['/book', true],
    ['/book/', true],
    ['/book/manage/tok', true],
    ['/bookings', false],
    ['/invoice/1', true],
    ['/invoice', false],
    ['/proposal/1', true],
    ['/proposals', false],
    ['/consent/1', true],
    ['/payments/success', true],
    ['/payments/cancelled', true],
    ['/payments', false],
    ['/payments/success/x', false],
    ['/account-deleted', true],
    ['/account-deleted/x', false],
    ['/', false],
    ['/business-os', false],
    ['/admin', false],
  ])('%s -> %s, same as before', (pathname, expected) => {
    expect(isCustomerSurfacePath(pathname)).toBe(expected);
    expect(legacySkipListCustomerEntries(pathname)).toBe(expected);
  });

  it.each([
    ['/invite', true],
    ['/invite/', true],
    ['/invite/x', true],
    ['/invitation', false],
  ])('the R-3 addition: %s -> %s', (pathname, expected) => {
    expect(isCustomerSurfacePath(pathname)).toBe(expected);
  });
});

describe('the static-file regex moved unchanged', () => {
  it.each([
    ['/images/a.png', true],
    ['/.well-known/appspecific/com.chrome.devtools.json', true],
    ['/plugin-auth.html', true],
    ['/site.webmanifest', true],
    ['/business-os', false],
    ['/a.png/x', false],
  ])('%s -> %s', (pathname, expected) => {
    expect(STATIC_FILE_EXTENSION_RE.test(pathname)).toBe(expected);
  });
});

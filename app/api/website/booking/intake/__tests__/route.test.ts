/**
 * /api/website/booking/intake (identity sweep rows 19 and 20).
 *
 * POST (row 19): the in-flow intake submission is retired. A well-formed body
 * is refused with 410 BEFORE any database read, whatever owner, subdomain or
 * booking it names. SA Q4 made this ordering a condition of the change: the
 * test below fails if anyone moves the refusal back below a lookup, because
 * the `supabaseServer` and repository mocks must never be called on this path.
 *
 * GET (row 20): public by design (a booking page shows the business it
 * belongs to). Pinned here as unchanged: no session needed, same answer.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

// A chain that WOULD find a booking, so a lookup placed back above the refusal
// still reaches the 410 and only the "never called" assertions catch it.
const mockSingle = jest.fn();
const mockFrom = jest.fn();
const chain: Record<string, unknown> = {};
chain.select = () => chain;
chain.eq = () => chain;
chain.single = () => mockSingle();
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (...a: unknown[]) => mockFrom(...a) },
}));

const mockFindBySubdomainAny = jest.fn();
const mockGetWebsitePageRepository = jest.fn();
jest.mock('@/lib/repositories/WebsitePageRepository', () => ({
  getWebsitePageRepository: (...a: unknown[]) => mockGetWebsitePageRepository(...a),
}));

const mockResolvePublicOwner = jest.fn();
jest.mock('@/lib/business-os/publicOwner', () => ({
  resolvePublicOwner: (...a: unknown[]) => mockResolvePublicOwner(...a),
}));

jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => ({
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    child: () => make(),
  });
  return { createLogger: () => make() };
});

import { NextRequest } from 'next/server';

import { GET, POST } from '@/app/api/website/booking/intake/route';

const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOOKING_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TEMPLATE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/website/booking/intake', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const VALID = {
  bookingId: BOOKING_ID,
  templateId: TEMPLATE_ID,
  templateKey: 'default',
  responses: { name: 'A client' },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockFrom.mockImplementation(() => chain);
  mockSingle.mockResolvedValue({ data: { id: BOOKING_ID, user_id: OWNER_ID }, error: null });
  mockFindBySubdomainAny.mockResolvedValue({ data: { id: 'page-1', user_id: OWNER_ID }, error: null });
  mockGetWebsitePageRepository.mockImplementation(() => ({ findBySubdomainAny: mockFindBySubdomainAny }));
  mockResolvePublicOwner.mockResolvedValue(null);
});

const expectNoDatabaseCall = () => {
  expect(mockFrom).not.toHaveBeenCalled();
  expect(mockSingle).not.toHaveBeenCalled();
  expect(mockGetWebsitePageRepository).not.toHaveBeenCalled();
  expect(mockFindBySubdomainAny).not.toHaveBeenCalled();
  expect(mockResolvePublicOwner).not.toHaveBeenCalled();
};

describe('POST /api/website/booking/intake: refused before any lookup (SA Q4)', () => {
  it('T1a: a body naming an owner id is refused with 410 and no database call', async () => {
    const res = await POST(post({ ...VALID, userId: OWNER_ID }));

    expect(res.status).toBe(410);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/link we email/);
    expectNoDatabaseCall();
  });

  it('T1b: a body naming a subdomain is refused with 410 and no database call', async () => {
    const res = await POST(post({ ...VALID, subdomain: 'some-site' }));

    expect(res.status).toBe(410);
    expectNoDatabaseCall();
  });

  it('T2: an invalid body is still a 400, with no database call', async () => {
    const res = await POST(post({ bookingId: 'not-a-uuid' }));

    expect(res.status).toBe(400);
    expectNoDatabaseCall();
  });

  it('T3: the POST never consults a session (it is public)', async () => {
    await POST(post({ ...VALID, userId: OWNER_ID }));

    expect(mockGetUser).not.toHaveBeenCalled();
  });
});

describe('GET /api/website/booking/intake: public, unchanged', () => {
  it('T4: by owner id, with no session, answers that there is no in-flow intake', async () => {
    const res = await GET(new NextRequest(`http://localhost/api/website/booking/intake?userId=${OWNER_ID}`));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, hasIntake: false, template: null });
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('T5: an unknown subdomain is a 404', async () => {
    const res = await GET(new NextRequest('http://localhost/api/website/booking/intake?subdomain=nope'));

    expect(res.status).toBe(404);
    expect(mockResolvePublicOwner).toHaveBeenCalledWith({ subdomain: 'nope', userCode: null });
  });
});

import { selfArrivedContactsSince, clientsWhoBookedSince } from '../weekFunnel';
import type { SupabaseClient } from '@supabase/supabase-js';

/** A fake client whose every query chain resolves to `rows`. */
function clientReturning(rows: unknown[]): SupabaseClient {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'neq', 'gte']) chain[method] = () => chain;
  chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
  return chain as unknown as SupabaseClient;
}

const bare = { referrer_domain: null, utm_source: null, source_metadata: null, source: null, tags: [] };

describe('the week funnel counts people who came by themselves', () => {
  it('leaves out contacts the owner added and ones an agent imported', async () => {
    /* The live week: 2 typed in, 1 with no source, 1 from the sheet. Nobody reached out. */
    const client = clientReturning([
      { ...bare, source: 'manual' },
      { ...bare, source: 'manual' },
      { ...bare },
      { ...bare, tags: ['spreadsheet-import'] },
    ]);
    await expect(selfArrivedContactsSince(client, 'u', '2026-11-25')).resolves.toBe(0);
  });

  it('counts a booking, a form and an email enquiry as people who got in touch', async () => {
    const client = clientReturning([
      { ...bare, source: 'website_booking' },
      { ...bare, source: 'website_form' },
      { ...bare, tags: ['email-enquiry'] },
    ]);
    await expect(selfArrivedContactsSince(client, 'u', '2026-11-25')).resolves.toBe(3);
  });

  it('counts nine bookings for one client as one client', async () => {
    const client = clientReturning(Array.from({ length: 9 }, () => ({ contact_id: 'tal' })));
    await expect(clientsWhoBookedSince(client, 'u', '2026-11-25')).resolves.toBe(1);
  });

  it('counts each booking with no contact as its own person', async () => {
    const client = clientReturning([{ contact_id: 'a' }, { contact_id: null }, { contact_id: null }]);
    await expect(clientsWhoBookedSince(client, 'u', '2026-11-25')).resolves.toBe(3);
  });
});

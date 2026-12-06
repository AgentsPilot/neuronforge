import { ChannelPerformanceService, contactChannel } from '../ChannelPerformanceService';
import type {
  AttributedContact,
  ContactOutcomes,
} from '@/lib/repositories/ChannelAttributionRepository';

function contact(id: string, over: Partial<AttributedContact> = {}): AttributedContact {
  return {
    id,
    created_at: '2026-08-01T00:00:00Z',
    referrer_domain: null,
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    source_metadata: null,
    /*
     * A visitor-side source the card cannot place, so a fixture with no
     * referrer still reads as an untraceable LEAD (`direct`), which is what
     * these cases mean by one. No source at all now means the owner added the
     * contact by hand: see the `contactChannel` cases at the end.
     */
    source: 'csv_import',
    ...over,
  };
}

function stubRepo(contacts: AttributedContact[], outcomes: Partial<ContactOutcomes> = {}) {
  return {
    findAttributedContacts: jest.fn().mockResolvedValue({ data: contacts, error: null }),
    findOutcomesForContacts: jest.fn().mockResolvedValue({
      data: {
        bookingsByContact: outcomes.bookingsByContact ?? new Map(),
        revenueByContact: outcomes.revenueByContact ?? new Map(),
        // Money asked for. Defaults to what was collected, so tests that don't
        // care about the paid/unpaid distinction stay short.
        billedByContact: outcomes.billedByContact ?? outcomes.revenueByContact ?? new Map(),
      },
      error: null,
    }),
  } as any;
}

const SINCE = '2026-07-01T00:00:00Z';

/**
 * Stubs for the visit-side collaborators.
 *
 * Supplied explicitly rather than left to default: without them the service
 * falls through to the real repositories, which only "pass" because a failed
 * Supabase call is caught and returns null. The tests would then be exercising
 * error handling instead of the logic under test, and would start making
 * network calls the moment that changed.
 */
function stubMetrics(
  daily: Array<{ channel: string; metric_date: string; sessions: number; visitors?: number }> = []
) {
  return {
    getTotalsSince: jest.fn().mockResolvedValue({ data: [], error: null }),
    getDailyByPlatformSince: jest.fn().mockResolvedValue({
      // GA4 counts people as activeUsers. Defaulting visitors to sessions keeps
      // fixtures short where the distinction isn't what's being tested.
      data: daily.map(d => ({ ...d, visitors: d.visitors ?? d.sessions, impressions: 0, reach: 0 })),
      error: null,
    }),
  } as any;
}

/**
 * Page views. `views` is how many loads; identity is what the unique count is
 * built from, so each fixture row gets its own distinct people unless a test
 * deliberately reuses them.
 */
function stubSiteAnalytics(
  rows: Array<{
    channel: string;
    metric_date: string;
    views: number;
    visitorIds?: string[];
    surface?: 'website' | 'landing';
  }> = []
) {
  return {
    getVisitTotalsByChannelSince: jest.fn().mockResolvedValue({
      data: rows.map((r, i) => {
        const visitorIds =
          r.visitorIds ?? Array.from({ length: r.views }, (_, n) => `site-${i}-${n}`);
        return {
          ...r,
          visitorIds,
          visitors: new Set(visitorIds).size,
          surface: r.surface ?? ('website' as const),
        };
      }),
      error: null,
    }),
  } as any;
}

/** Smart link clicks — arrivals at booking and form pages nothing else sees. */
function stubLinks(
  rows: Array<{ channel: string; metric_date: string; views: number; visitorIds?: string[] }> = []
) {
  return {
    getClickTotalsByChannelSince: jest.fn().mockResolvedValue({
      data: rows.map((r, i) => {
        const visitorIds =
          r.visitorIds ?? Array.from({ length: r.views }, (_, n) => `link-${i}-${n}`);
        return { ...r, visitorIds, visitors: new Set(visitorIds).size };
      }),
      error: null,
    }),
  } as any;
}

function stubPages(hosts: string[] = []) {
  return { getHostedHosts: jest.fn().mockResolvedValue({ data: hosts, error: null }) } as any;
}

function stubConnections(connections: any[] = []) {
  return { findEnabledByUser: jest.fn().mockResolvedValue({ data: connections, error: null }) } as any;
}

/**
 * The mailbox channel, which is an agent found by tag rather than a row in
 * `plugin_connections`.
 *
 * Supplied explicitly for the same reason as the visit-side stubs above, and
 * with more cause: this query used to bypass the constructor entirely and go
 * straight to `supabaseServer`, so all 22 tests in this file made a real HTTP
 * call to a host that does not resolve. Every one of them landed in a
 * `catch { return false }`, so the suite agreed on "no mailbox channel" by
 * accident and asserted nothing about it either way.
 */
function stubAgents(hasInbox = false, error: Error | null = null) {
  return {
    existsWithTag: jest
      .fn()
      .mockResolvedValue(error ? { data: null, error } : { data: hasInbox, error: null }),
  } as any;
}

/** Build the service with every collaborator stubbed. */
function makeService(
  repo: any,
  opts: {
    metrics?: any;
    site?: any;
    pages?: any;
    connections?: any;
    links?: any;
    agents?: any;
  } = {}
) {
  return new ChannelPerformanceService(
    repo,
    opts.metrics ?? stubMetrics(),
    opts.site ?? stubSiteAnalytics(),
    opts.pages ?? stubPages(),
    opts.connections ?? stubConnections(),
    opts.links ?? stubLinks(),
    opts.agents ?? stubAgents()
  );
}

describe('[smoke] ChannelPerformanceService', () => {
  it('groups leads, bookings and revenue by resolved channel', async () => {
    const service = makeService(stubRepo(
        [
          contact('a', { referrer_domain: 'l.instagram.com' }),
          contact('b', { referrer_domain: 'instagram.com' }),
          contact('c', { referrer_domain: 'google.com' }),
        ],
        {
          bookingsByContact: new Map([['a', 1], ['c', 2]]),
          revenueByContact: new Map([['a', 300], ['c', 900]]),
        }
      ));

    const result = await service.getPerformance('user-1', SINCE);
    const instagram = result.rows.find(r => r.channel === 'instagram')!;
    const google = result.rows.find(r => r.channel === 'google')!;

    expect(instagram.leads).toBe(2);
    expect(instagram.bookings).toBe(1);
    expect(instagram.revenue).toBe(300);
    expect(google.leads).toBe(1);
    expect(google.revenue).toBe(900);
    expect(result.totals).toEqual({ leads: 3, bookings: 3, revenue: 1200, billed: 1200 });
  });

  it('surfaces untraceable leads instead of hiding or reassigning them', async () => {
    // Half this business's leads have no referrer. Spreading them across the
    // known channels would overstate every one of them.
    const service = makeService(stubRepo(
        [
          contact('a', { referrer_domain: 'l.instagram.com' }),
          contact('b'),
          contact('c'),
        ],
        { revenueByContact: new Map([['b', 500]]) }
      ));

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.untracked.leads).toBe(2);
    expect(result.untracked.revenue).toBe(500);
    // Still part of the totals — the money is real, we just can't credit it.
    expect(result.totals.revenue).toBe(500);
    expect(result.rows.find(r => r.channel === 'instagram')!.revenue).toBe(0);
  });

  it('marks referrer-only channels as inferred so the UI can qualify them', async () => {
    const service = makeService(stubRepo([
        contact('a', { referrer_domain: 'l.instagram.com' }),
        contact('b', { utm_source: 'facebook' }),
      ]));

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.rows.find(r => r.channel === 'instagram')!.inferred).toBe(true);
    expect(result.rows.find(r => r.channel === 'facebook')!.inferred).toBe(false);
  });

  it('gives a connected channel a row before any data has arrived', async () => {
    // Connecting Instagram and then not finding it in this table reads as "the
    // connection failed". The row has to exist, marked as waiting, so the
    // difference between "not connected" and "connected, nothing yet" is
    // visible — they are otherwise both a dash.
    const service = makeService(stubRepo([]), {
      connections: stubConnections([
        { platform: 'instagram', account_id: '17841400000000000', insights_enabled: true },
      ]),
    });

    const result = await service.getPerformance('user-1', SINCE);
    const instagram = result.rows.find(r => r.channel === 'instagram');

    expect(instagram).toBeDefined();
    expect(instagram!.reach).toBeNull();
    expect(instagram!.awaitingData).toBe(true);
    expect(instagram!.reachUnavailable).toBe(false);
    expect(instagram!.leads).toBe(0);
  });

  it('does not leave a connected Facebook Page waiting for reach it can never get', async () => {
    // Meta retired page_impressions and page_impressions_unique: a Page reports
    // what people did, never how many saw it. Marking the row as "waiting"
    // promised numbers that cannot arrive, so it sat on an hourglass forever.
    const service = makeService(stubRepo([]), {
      connections: stubConnections([
        { platform: 'facebook_page', account_id: '101748632743751', insights_enabled: true },
      ]),
    });

    const result = await service.getPerformance('user-1', SINCE);
    const facebook = result.rows.find(r => r.channel === 'facebook');

    expect(facebook).toBeDefined();
    expect(facebook!.reach).toBeNull();
    expect(facebook!.awaitingData).toBe(false);
    expect(facebook!.reachUnavailable).toBe(true);
  });

  it('returns empty rather than throwing when there are no leads', async () => {
    const service = makeService(stubRepo([]));
    const result = await service.getPerformance('user-1', SINCE);

    expect(result.rows).toEqual([]);
    expect(result.totals).toEqual({ leads: 0, bookings: 0, revenue: 0, billed: 0 });
  });

  it('degrades to lead counts when outcomes cannot be loaded', async () => {
    // A failure fetching bookings/revenue must not blank the whole section —
    // knowing where leads came from is still useful on its own.
    const repo = stubRepo([contact('a', { referrer_domain: 'l.instagram.com' })]);
    repo.findOutcomesForContacts = jest
      .fn()
      .mockResolvedValue({ data: null, error: new Error('db down') });

    const result = await makeService(repo).getPerformance('user-1', SINCE);

    expect(result.rows.find(r => r.channel === 'instagram')!.leads).toBe(1);
    expect(result.totals.revenue).toBe(0);
  });

  it('orders rows consistently regardless of arrival order', async () => {
    const service = makeService(stubRepo([
        contact('a'),
        contact('b', { referrer_domain: 'google.com' }),
        contact('c', { referrer_domain: 'l.instagram.com' }),
      ]));

    const result = await service.getPerformance('user-1', SINCE);

    // Instagram before Google before direct, per CHANNEL_ORDER.
    expect(result.rows.map(r => r.channel)).toEqual(['instagram', 'google', 'direct']);
  });

  it('computes lead share against the total', async () => {
    const service = makeService(stubRepo([
        contact('a', { referrer_domain: 'l.instagram.com' }),
        contact('b', { referrer_domain: 'l.instagram.com' }),
        contact('c', { referrer_domain: 'l.instagram.com' }),
        contact('d', { referrer_domain: 'google.com' }),
      ]));

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.rows.find(r => r.channel === 'instagram')!.leadShare).toBe(75);
    expect(result.rows.find(r => r.channel === 'google')!.leadShare).toBe(25);
  });
});

describe('[smoke] ChannelPerformanceService visits', () => {
  it('reports GA4 sessions as visits, never as reach', () => {
    // Guarded because the two are different populations: reach is people who
    // saw a post, visits are people who arrived at the business's own site.
    // Summing them would misreport by an order of magnitude.
    return makeService(stubRepo([]), {
      metrics: stubMetrics([{ channel: 'instagram', metric_date: '2026-08-24', sessions: 42 }]),
    })
      .getPerformance('user-1', SINCE)
      .then(result => {
        const instagram = result.rows.find(r => r.channel === 'instagram')!;
        expect(instagram.visits).toBe(42);
        expect(instagram.reach).toBeNull();
      });
  });

  it('shows a channel that has visits but no leads', () => {
    // "42 people came from Instagram and none got in touch" is the single most
    // actionable row this table can produce; dropping it would hide that.
    return makeService(stubRepo([]), {
      metrics: stubMetrics([{ channel: 'instagram', metric_date: '2026-08-24', sessions: 42 }]),
    })
      .getPerformance('user-1', SINCE)
      .then(result => {
        const instagram = result.rows.find(r => r.channel === 'instagram')!;
        expect(instagram.leads).toBe(0);
        expect(instagram.visits).toBe(42);
      });
  });

  it('suppresses our own page views when GA4 measures the same host', async () => {
    const result = await makeService(stubRepo([]), {
      metrics: stubMetrics([{ channel: 'instagram', metric_date: '2026-08-24', sessions: 10 }]),
      site: stubSiteAnalytics([{ channel: 'instagram', metric_date: '2026-08-24', views: 20 }]),
      pages: stubPages(['school.agentpilot.io']),
      connections: stubConnections([
        { platform: 'ga4', measured_hosts: ['school.agentpilot.io'] },
      ]),
    }).getPerformance('user-1', SINCE);

    expect(result.rows.find(r => r.channel === 'instagram')!.visits).toBe(10);
    expect(result.coverage.visits).toBe('analytics');
  });

  it('adds both when GA4 measures a different site', async () => {
    const result = await makeService(stubRepo([]), {
      metrics: stubMetrics([{ channel: 'instagram', metric_date: '2026-08-24', sessions: 10 }]),
      site: stubSiteAnalytics([{ channel: 'instagram', metric_date: '2026-08-24', views: 20 }]),
      pages: stubPages(['school.agentpilot.io']),
      connections: stubConnections([{ platform: 'ga4', measured_hosts: ['mysite.wixsite.com'] }]),
    }).getPerformance('user-1', SINCE);

    expect(result.rows.find(r => r.channel === 'instagram')!.visits).toBe(30);
    expect(result.coverage.visits).toBe('both');
  });

  it('leaves visits null for a channel nothing measured', async () => {
    const result = await makeService(stubRepo([contact('a', { referrer_domain: 'l.instagram.com' })]))
      .getPerformance('user-1', SINCE);

    // A lead arrived from Instagram, but no collector measured visits — that is
    // "unknown", rendered as "—", not zero visits.
    expect(result.rows.find(r => r.channel === 'instagram')!.visits).toBeNull();
    expect(result.coverage.visits).toBe('none');
  });

  it('returns a table for a user with analytics but no leads at all', async () => {
    // The early return must consider visits, or connecting GA4 before getting a
    // single lead shows an empty section.
    const result = await makeService(stubRepo([]), {
      metrics: stubMetrics([{ channel: 'google', metric_date: '2026-08-24', sessions: 5 }]),
    }).getPerformance('user-1', SINCE);

    expect(result.rows.length).toBeGreaterThan(0);
  });
});

describe('[smoke] ChannelPerformanceService — visit totals', () => {
  it('counts one person once across every surface they used', async () => {
    // The same visitor reads the site on Monday and books through a link on
    // Tuesday. The funnel's first station must say one person arrived.
    const service = makeService(stubRepo([]), {
      site: stubSiteAnalytics([
        { channel: 'direct', metric_date: '2026-08-24', views: 1, visitorIds: ['same-person'] },
      ]),
      links: stubLinks([
        { channel: 'direct', metric_date: '2026-08-25', views: 1, visitorIds: ['same-person'] },
      ]),
    });

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.visits.total).toBe(1);
  });

  it('reports each surface that carried arrivals, largest first', async () => {
    const service = makeService(stubRepo([]), {
      site: stubSiteAnalytics([
        { channel: 'direct', metric_date: '2026-08-24', views: 2, surface: 'landing' },
        { channel: 'direct', metric_date: '2026-08-24', views: 5, surface: 'website' },
      ]),
      links: stubLinks([{ channel: 'direct', metric_date: '2026-08-24', views: 3 }]),
    });

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.visits.bySurface).toEqual([
      { surface: 'website', visits: 5 },
      { surface: 'smart_links', visits: 3 },
      { surface: 'landing', visits: 2 },
    ]);
    expect(result.visits.total).toBe(10);
  });

  it('does not count a repeat visitor twice across days', async () => {
    const service = makeService(stubRepo([]), {
      site: stubSiteAnalytics([
        { channel: 'google', metric_date: '2026-08-24', views: 3, visitorIds: ['a', 'b', 'c'] },
        { channel: 'google', metric_date: '2026-08-25', views: 2, visitorIds: ['a', 'd'] },
      ]),
    });

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.visits.total).toBe(4);
  });

  it('reports no visits when nothing measured any', async () => {
    const service = makeService(stubRepo([]));
    const result = await service.getPerformance('user-1', SINCE);

    expect(result.visits).toEqual({ total: 0, bySurface: [] });
  });
});

describe('[smoke] ChannelPerformanceService — billed vs collected', () => {
  it('reports work invoiced but not paid instead of reporting nothing', async () => {
    // Twelve sent invoices and no payments read as ₪0 revenue, which looked
    // like a broken column rather than money that hasn't arrived.
    const service = makeService(
      stubRepo([contact('a', { referrer_domain: 'instagram.com' })], {
        revenueByContact: new Map(),
        billedByContact: new Map([['a', 2050]]),
      })
    );

    const result = await service.getPerformance('user-1', SINCE);
    const instagram = result.rows.find(r => r.channel === 'instagram')!;

    expect(instagram.revenue).toBe(0);
    expect(instagram.billed).toBe(2050);
    expect(result.totals.billed).toBe(2050);
  });

  it('never reports less billed than collected', async () => {
    // Collected money was always billed, so the pair can only go one way. A
    // row where paid exceeds billed would be arithmetic nobody could explain.
    const service = makeService(
      stubRepo([contact('a', { referrer_domain: 'instagram.com' })], {
        revenueByContact: new Map([['a', 300]]),
        billedByContact: new Map([['a', 500]]),
      })
    );

    const result = await service.getPerformance('user-1', SINCE);
    const instagram = result.rows.find(r => r.channel === 'instagram')!;

    expect(instagram.billed).toBeGreaterThanOrEqual(instagram.revenue);
  });

  it('counts untraceable leads' + " billing too", async () => {
    // The untracked line is a real slice of the business, not a rounding note.
    const service = makeService(
      stubRepo([contact('a')], { billedByContact: new Map([['a', 400]]) })
    );

    const result = await service.getPerformance('user-1', SINCE);

    expect(result.untracked.billed).toBe(400);
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE MAILBOX CHANNEL. None of this was covered before.
   *
   * The query behind it went straight to `supabaseServer`, so there was nothing
   * a test could stub and no way to drive it to `true`. The whole suite ran it
   * against a dead host and silently agreed on `false`, which is why a channel
   * that produces real leads had no test asserting it ever appears.
   * ───────────────────────────────────────────────────────────────────────────
   */
  describe('the mailbox channel', () => {
    it('gets a row the moment the agent exists, before any lead has come in', async () => {
      // An owner who switches it on and looks straight at this card must see
      // the channel. No row at all reads as "it didn't work".
      const service = makeService(stubRepo([]), { agents: stubAgents(true) });

      const result = await service.getPerformance('user-1', SINCE);
      const inbox = result.rows.find(r => r.channel === 'inbox');

      expect(inbox).toBeDefined();
      expect(inbox!.leads).toBe(0);
      /* Connected, but the platform cannot report reach and never will — so it
         must not sit on the "waiting for the first numbers" hourglass. */
      expect(inbox!.reachUnavailable).toBe(true);
      expect(inbox!.awaitingData).toBe(false);
      expect(inbox!.reach).toBeNull();
    });

    it('is asked about by tag, for the user whose card this is', async () => {
      const agents = stubAgents(true);
      const service = makeService(stubRepo([]), { agents });

      await service.getPerformance('user-7', SINCE);

      expect(agents.existsWithTag).toHaveBeenCalledWith('user-7', 'inbox-enquiries');
    });

    it('has no row when the business has no mailbox channel', async () => {
      const service = makeService(stubRepo([]), { agents: stubAgents(false) });

      const result = await service.getPerformance('user-1', SINCE);

      expect(result.rows.find(r => r.channel === 'inbox')).toBeUndefined();
    });

    it('costs the rest of the card nothing when it cannot be read', async () => {
      /*
       * The never-throws contract: a card that cannot answer this shows one row
       * fewer, it does not fail. The repository reports the failure rather than
       * returning `false`, so this asserts the service's handling of a real
       * error — not a `false` that could have meant either thing.
       */
      const service = makeService(
        stubRepo([contact('a', { referrer_domain: 'instagram.com' })], {
          revenueByContact: new Map([['a', 300]]),
        }),
        { agents: stubAgents(false, new Error('agents table unreadable')) }
      );

      const result = await service.getPerformance('user-1', SINCE);

      expect(result.rows.find(r => r.channel === 'inbox')).toBeUndefined();
      expect(result.rows.find(r => r.channel === 'instagram')!.revenue).toBe(300);
      expect(result.totals.leads).toBe(1);
    });

    it('counts its leads as known rather than inferred', async () => {
      /*
       * Its leads arrive as an email the business's own website sent, so there
       * is no referrer to resolve — they are marked on `source_metadata.via`
       * when the lead is filed. That is the most certain attribution on the
       * card, so the row must not be captioned as an estimate.
       */
      const service = makeService(
        stubRepo([
          contact('a', { source_metadata: { via: 'inbox_channel' } }),
        ]),
        { agents: stubAgents(true) }
      );

      const result = await service.getPerformance('user-1', SINCE);
      const inbox = result.rows.find(r => r.channel === 'inbox')!;

      expect(inbox.leads).toBe(1);
      expect(inbox.inferred).toBe(false);
    });
  });
});

describe('contactChannel: where one contact came from', () => {
  const OWN = ['app.example.com'];
  const bare = {
    referrer_domain: null,
    utm_source: null,
    source_metadata: null,
    source: null,
  };

  it('files a booking with nothing else to go on under the website', () => {
    /* Booking is what they did; the website is where they entered. */
    expect(contactChannel({ ...bare, source: 'website_booking' }, OWN).channel).toBe('website');
  });

  it('files a booking that came through a smart link under smart links', () => {
    const result = contactChannel(
      { ...bare, source: 'website_booking', source_metadata: { smart_link_id: 'link-1' } },
      OWN
    );
    expect(result.channel).toBe('smart_link');
  });

  it('files a form sent from a landing page under landing pages', () => {
    const result = contactChannel(
      { ...bare, source: 'website_form', source_metadata: { page_type: 'landing' } },
      OWN
    );
    expect(result.channel).toBe('landing_page');
  });

  it('reads the website from a form lead with no referrer', () => {
    expect(contactChannel({ ...bare, source: 'website_form' }, OWN).channel).toBe('website');
  });

  it('files a contact with no source as added by the owner, not as unknown', () => {
    /* Measured: four of six "untraceable" leads on one account were typed in. */
    expect(contactChannel(bare, OWN).channel).toBe('manual');
  });

  it('files the owner booking dialog as added by the owner', () => {
    /* The public page writes `website_booking`; the owner's dialog `booking`. */
    expect(contactChannel({ ...bare, source: 'booking' }, OWN).channel).toBe('manual');
  });

  it('files an enquiry the email agent tagged under the mailbox channel', () => {
    /* Agents cannot write `source`, so the tag is how they say it. */
    expect(contactChannel({ ...bare, tags: ['email-enquiry'] }, OWN).channel).toBe('inbox');
  });

  it('files a contact the owner marked Facebook under Facebook, not unknown', () => {
    /* The drawer's "How did they find you?" picker writes these sources. */
    expect(contactChannel({ ...bare, source: 'facebook' }, OWN).channel).toBe('facebook');
    expect(contactChannel({ ...bare, source: 'instagram' }, OWN).channel).toBe('instagram');
    expect(contactChannel({ ...bare, source: 'google' }, OWN).channel).toBe('google');
    expect(contactChannel({ ...bare, source: 'referral' }, OWN).channel).toBe('referral');
  });

  it('files "they called" and "I met them" as added by the owner', () => {
    expect(contactChannel({ ...bare, source: 'phone_call' }, OWN).channel).toBe('manual');
    expect(contactChannel({ ...bare, source: 'in_person' }, OWN).channel).toBe('manual');
  });

  it('files the add-contact form (source manual) as added by the owner', () => {
    /* The form writes `manual`; unlisted, it fell through to direct / unknown. */
    expect(contactChannel({ ...bare, source: 'manual' }, OWN).channel).toBe('manual');
  });

  it('treats a referrer on the capture page host as the business own site', () => {
    /*
     * The live case: a form at /site/<name> opened on a deployment host the
     * platform did not list as its own was filed under "Other sites".
     */
    const result = contactChannel(
      {
        referrer_domain: 'preview-host.vercel.app',
        utm_source: null,
        source: 'website_form',
        source_metadata: {
          capture_page_url: 'https://preview-host.vercel.app/site/clean4u',
        },
      },
      OWN
    );

    expect(result.channel).toBe('website');
  });

  it('still credits a real outside referrer over the contact source', () => {
    const result = contactChannel(
      { ...bare, referrer_domain: 'l.instagram.com', source: 'website_form' },
      OWN
    );

    expect(result.channel).toBe('instagram');
  });

  it('keeps the mailbox channel first', () => {
    const result = contactChannel(
      { ...bare, source: 'website_form', source_metadata: { via: 'inbox_channel' } },
      OWN
    );

    expect(result.channel).toBe('inbox');
  });

  it('places a sheet import by the source the agent now records', () => {
    expect(contactChannel({ ...bare, source: 'spreadsheet_import' }, OWN).channel).toBe('spreadsheet');
  });

  it('places a sheet import filed before that, by the tag it always wrote', () => {
    /* Three live contacts: source null, tagged `spreadsheet-import`. */
    expect(contactChannel({ ...bare, tags: ['spreadsheet-import'] }, OWN).channel).toBe('spreadsheet');
  });

  it('files an email enquiry from the mailbox agent under the mailbox channel', () => {
    expect(contactChannel({ ...bare, source: 'email_enquiry' }, OWN).channel).toBe('inbox');
  });

  it('leaves a visitor source it cannot place as direct', () => {
    expect(contactChannel({ ...bare, source: 'csv_import' }, OWN).channel).toBe('direct');
  });
});

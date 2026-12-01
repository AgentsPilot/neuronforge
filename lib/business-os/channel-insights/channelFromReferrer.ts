/**
 * Resolve where a lead came from, without asking the user to do anything.
 *
 * Attribution normally depends on the business owner tagging every link they
 * share with UTM parameters. Non-technical users do not do this, and a feature
 * that requires it reports "unknown" for everything and looks broken.
 *
 * The referrer needs no cooperation: it is recorded automatically for every lead
 * by `buildAttributionFromRequest` in lib/utils/attribution.ts. UTM parameters,
 * when present, are more precise and take priority — but they are a bonus, never
 * a prerequisite.
 */

export type Channel =
  | 'instagram'
  | 'facebook'
  | 'google'
  | 'whatsapp'
  | 'tiktok'
  | 'linkedin'
  | 'youtube'
  | 'email'
  /**
   * A printed code, or anything else offline.
   *
   * Has no referrer and never can — which is the point. Without its own row a
   * flyer's scans land in `direct` beside people who typed the address, and the
   * owner cannot tell whether the print run did anything. Only ever set by a
   * `?v=qr` share link; nothing infers it.
   */
  | 'qr'
  | 'referral'
  /**
   * An enquiry read out of the business's own mailbox.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * The one channel that is NOT resolved from a referrer, and cannot be: the
   * lead arrived as an email their website sent them, so there was never a
   * page view and never a referrer to read. `resolveChannel` therefore never
   * returns this — it is set from the contact's own
   * `source_metadata.via`, upstream of referrer resolution.
   *
   * It needs its own row because without one these land in `direct`, beside
   * people who typed the address in. An owner looking at "where do my clients
   * come from" then cannot see that their website form produced anything at
   * all, which is the one question this card exists to answer.
   * ─────────────────────────────────────────────────────────────────────────
   */
  | 'inbox'
  /**
   * The business's own property the lead ENTERED through, when nothing proves
   * which outside channel sent them: a smart link, a landing page, or the
   * website. Booking versus form is not a channel; it is what they did once
   * there. The same three the CRM's source chip uses (`contactOrigin` in
   * `components/crm/contactSources.ts`), so the card and a contact's chip
   * never disagree. Set by `contactChannel`, never by `resolveChannel`.
   */
  | 'smart_link'
  | 'landing_page'
  | 'website'
  /**
   * Leads the owner's spreadsheet-import agent filed from their sheet. Known,
   * not traced: the agent records `source: spreadsheet_import`, and tagged
   * every contact `spreadsheet-import` before it did.
   */
  | 'spreadsheet'
  /**
   * Contacts the owner (or their chat, or an automation acting for them)
   * created. Nobody visited anything, so there is nothing to trace: they are
   * not untraceable leads and must not sit in `direct` or count toward the
   * visitor conversion rate.
   */
  | 'manual'
  | 'direct';

export interface ChannelAttribution {
  channel: Channel;
  /** How we worked it out — surfaced in the UI so a user can judge the number. */
  /**
   * How the channel was decided. `tag` means WE recorded it at the moment the
   * lead was filed — the mailbox channel, which has no referrer to read — so
   * it is known rather than inferred, and the card must not caption it as a
   * guess.
   */
  basis: 'utm' | 'referrer' | 'tag' | 'none';
  /** The raw signal, for display in a details view. */
  detail?: string;
}

/**
 * Referrer hosts, matched against the domain and any subdomain of it.
 *
 * Social apps route outbound links through shim domains — Instagram sends
 * `l.instagram.com`, Facebook `l.facebook.com` and `lm.facebook.com` — so
 * matching only the bare domain would miss most real social traffic.
 */
const REFERRER_DOMAINS: { suffixes: string[]; channel: Channel }[] = [
  { suffixes: ['instagram.com', 'ig.me'], channel: 'instagram' },
  { suffixes: ['facebook.com', 'fb.com', 'fb.me', 'messenger.com'], channel: 'facebook' },
  { suffixes: ['whatsapp.com', 'wa.me'], channel: 'whatsapp' },
  { suffixes: ['tiktok.com'], channel: 'tiktok' },
  { suffixes: ['linkedin.com', 'lnkd.in'], channel: 'linkedin' },
  { suffixes: ['youtube.com', 'youtu.be'], channel: 'youtube' },
  { suffixes: ['mail.google.com', 'outlook.com', 'outlook.live.com', 'mail.yahoo.com'], channel: 'email' },
];

/** utm_source values, normalized, that map onto a known channel. */
const UTM_SOURCES: Record<string, Channel> = {
  instagram: 'instagram',
  ig: 'instagram',
  facebook: 'facebook',
  fb: 'facebook',
  meta: 'facebook',
  google: 'google',
  'google-business': 'google',
  gbp: 'google',
  adwords: 'google',
  whatsapp: 'whatsapp',
  tiktok: 'tiktok',
  linkedin: 'linkedin',
  youtube: 'youtube',
  email: 'email',
  newsletter: 'email',
  mailchimp: 'email',
  qr: 'qr',
};

/**
 * Google search and Google Business Profile both refer from a google.* host.
 * Kept separate from REFERRER_DOMAINS because Gmail is also a google host but is
 * email, not search — and it must be checked first.
 */
function isGoogleSearchHost(host: string): boolean {
  return /(^|\.)google\.[a-z.]{2,6}$/.test(host);
}

function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split(':')[0];
}

function matchesSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

/**
 * Resolve a lead's channel from its stored attribution.
 *
 * @param referrerDomain `crm_contacts.referrer_domain`
 * @param utmSource      `crm_contacts.utm_source`
 */
/**
 * Hosts that are the BUSINESS'S OWN, not somebody else's website.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A visitor who lands on the booking page, reads it, and submits the form
 * arrives at the API with a referrer of the page they were just on — which is
 * the business's own site. Falling through to `referral` filed every one of
 * them as "another website", which is wrong twice over: it inflates the
 * referral column with the business's own traffic, and it empties `direct`,
 * which is where those people belong.
 *
 * `lib/utils/attribution.ts` already states the intended answer, in a comment
 * about UTM tags being lost: "on a same-site referrer, which resolves to
 * `direct`". It resolved to `direct` only because the referrer was dropped
 * entirely. Once one is recorded, this is the rule that keeps that promise.
 *
 * Loopback and the local testing hosts are always self: a lead whose referrer
 * is `localhost` came from a development machine, and on one live account that
 * was EVERY lead — the channel card read "100% other websites, 2 leads" and
 * showed a dash against Google, Instagram, Facebook and direct alike.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const ALWAYS_SELF = [
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '[::1]',
  'lvh.me',
  'localtest.me',
];

function isOwnHost(host: string, ownHosts: string[]): boolean {
  const bare = host.replace(/:\d+$/, '');

  if (ALWAYS_SELF.some(self => matchesSuffix(bare, self))) return true;

  return ownHosts
    .map(own => normalizeHost(own)?.replace(/:\d+$/, ''))
    .filter((own): own is string => Boolean(own))
    .some(own => matchesSuffix(bare, own));
}

/**
 * Resolve a lead's channel from its stored attribution.
 *
 * @param referrerDomain `crm_contacts.referrer_domain`
 * @param utmSource      `crm_contacts.utm_source`
 * @param ownHosts       the platform's public host and the business's own
 *   domain, so a visitor arriving from the booking page is counted as direct
 *   rather than as a referral from a stranger's website.
 */
export function resolveChannel(
  referrerDomain?: string | null,
  utmSource?: string | null,
  ownHosts: string[] = []
): ChannelAttribution {
  // UTM wins when present: the user (or our own smart link) stated it explicitly.
  if (utmSource) {
    const key = utmSource.trim().toLowerCase();
    const channel = UTM_SOURCES[key];
    if (channel) {
      return { channel, basis: 'utm', detail: utmSource };
    }
  }

  if (referrerDomain) {
    const host = normalizeHost(referrerDomain);
    if (host) {
      for (const { suffixes, channel } of REFERRER_DOMAINS) {
        if (suffixes.some(suffix => matchesSuffix(host, suffix))) {
          return { channel, basis: 'referrer', detail: host };
        }
      }

      // After the email check above, a remaining google host is Search or Maps.
      if (isGoogleSearchHost(host)) {
        return { channel: 'google', basis: 'referrer', detail: host };
      }

      /*
       * The business's own site is not a referral.
       *
       * Checked AFTER the named channels, so a business whose own domain
       * somehow matched one of those still reports the channel — and before
       * the catch-all, which is the branch that was swallowing it.
       */
      if (isOwnHost(host, ownHosts)) {
        return { channel: 'direct', basis: 'referrer', detail: host };
      }

      // A referrer we don't recognise is still a referral from somewhere real —
      // a directory, a partner site, a forum. Not the same as no referrer.
      return { channel: 'referral', basis: 'referrer', detail: host };
    }
  }

  // No referrer and no tag. Typed the address, used a bookmark, came from an app
  // that strips the referrer, or clicked through from https to http. Reported
  // honestly as direct rather than being assigned to a channel.
  return { channel: 'direct', basis: 'none' };
}

/** Stable display order — biggest acquisition channels first, direct last. */
export const CHANNEL_ORDER: Channel[] = [
  'instagram',
  'facebook',
  'google',
  'whatsapp',
  'tiktok',
  'linkedin',
  'youtube',
  'email',
  'qr',
  /* Before `referral` and `direct`: it is a named source, and those two are
     the "everything else" rows that belong at the end. */
  'inbox',
  'smart_link',
  'landing_page',
  'website',
  'spreadsheet',
  'referral',
  'direct',
  /* Last: not an acquisition channel at all, see the type. */
  'manual',
];

/** Translation key for a channel label; falls back to the English name. */
export function channelLabelKey(channel: Channel): string {
  return `channel.${channel}`;
}

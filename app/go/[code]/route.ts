/**
 * Smart Link Redirect API
 * GET - Public redirect endpoint for smart links
 *
 * This is a PUBLIC endpoint - no authentication required
 * Redirects to destination URL while tracking the click
 *
 * URL format: /go/[code]
 * Example: /go/abc123 → redirects to configured destination
 */

import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getUser } from '@/lib/auth';
import { smartLinkRepository } from '@/lib/repositories/SmartLinkRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { buildAttributionFromRequest, appendUTMToUrl } from '@/lib/utils/attribution';
import { utmForVariant } from '@/lib/business-os/channel-insights/shareDestinations';
/* Asked again at redirect time: `is_active` was decided when the link was made,
   and what it depends on can change afterwards. */
import { journeyGapsForSmartLink, isBlockingGap } from '@/lib/business-os/journeyReadiness';

/** App previews and crawlers that fetch a link without a person opening it. */
const LINK_PREVIEW_ROBOT =
  /(whatsapp|facebookexternalhit|facebot|meta-externalagent|twitterbot|slackbot|telegrambot|linkedinbot|discordbot|skypeuripreview|pinterest|googlebot|bingbot|applebot|bot\b|crawler|spider)/i;

const logger = createLogger({ module: 'SmartLinkRedirect' });

/**
 * Where a visitor goes when the link does not work.
 *
 * Every one of these paths used to be `redirect('/')` — the platform's own
 * marketing homepage — so a client who clicked an expired link from a business
 * they know was dropped, without explanation, onto a B2B software site.
 */
function unavailable(request: NextRequest, reason: 'invalid' | 'notfound' | 'inactive' | 'error', userCode?: string | null) {
  const url = new URL('/go/unavailable', request.url);
  url.searchParams.set('reason', reason);
  // Only present for `inactive`, where the link still identifies its owner and
  // the screen can therefore be branded and offer the links that do work.
  if (userCode) url.searchParams.set('u', userCode);
  return NextResponse.redirect(url, { status: 302 });
}

interface RouteParams {
  params: Promise<{ code: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  const { code } = await params;
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId, code });

  requestLogger.info({ code }, 'Smart link redirect request received');

  try {
    // Validate code format (alphanumeric, 6-10 chars)
    if (!code || !/^[a-z0-9]{6,10}$/i.test(code)) {
      requestLogger.warn({ code }, 'Invalid smart link code format');
      return unavailable(request, 'invalid');
    }

    // Find the smart link
    const result = await smartLinkRepository.findByCode(code);
    requestLogger.info({ code, found: !!result.data, error: !!result.error }, 'Smart link lookup result');

    if (result.error || !result.data) {
      requestLogger.warn({ code }, 'Smart link not found');
      return unavailable(request, 'notfound');
    }

    const smartLink = result.data;

    // Check if link is active
    if (!smartLink.is_active) {
      requestLogger.info({ code, linkId: smartLink.id }, 'Smart link is inactive');
      // The link is off, but we know whose it is — so the client can be sent to
      // the business's working booking and contact pages instead of nowhere.
      const { data: ownerCode } = await businessProfileRepository.getUserCode(smartLink.user_id);
      return unavailable(request, 'inactive', ownerCode);
    }

    /*
     * ACTIVE IS NOT THE SAME AS STILL WORKING.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * `is_active` is decided ONCE, when the link is created or edited. Nothing
     * re-asks afterwards, and everything the link depends on can change
     * underneath it: a service is unpublished, an edit reverts it to draft, the
     * invoice details are cleared. The link stays `is_active: true` and goes on
     * handing clients a journey the business can no longer complete.
     *
     * On the reporting account both links were live with NO published services
     * at all — one of them a booking link, pointing at an empty catalogue.
     * Activation-time checking cannot fix that, because at activation there was
     * nothing wrong to find.
     *
     * So it is asked again HERE, at the one moment it matters: a client is
     * standing in front of it. The row is left alone — this is not the place to
     * write — and the client is sent to the same "unavailable" page an inactive
     * link uses, which already offers the business's working pages instead of a
     * dead end.
     *
     * FAILS OPEN. This check reaches the database several times, and a link
     * that works must not break because a readiness query timed out. Only a gap
     * positively found redirects.
     * ─────────────────────────────────────────────────────────────────────────
     */
    try {
      const blocking = (
        await journeyGapsForSmartLink(smartLink.user_id, {
          destination_type: smartLink.destination_type ?? null,
          destination_url: smartLink.destination_url,
        })
      ).filter(isBlockingGap);

      if (blocking.length > 0) {
        requestLogger.warn(
          { code, linkId: smartLink.id, gaps: blocking.map(g => g.kind) },
          'Smart link is active but the business can no longer honour it'
        );
        const { data: ownerCode } = await businessProfileRepository.getUserCode(smartLink.user_id);
        return unavailable(request, 'inactive', ownerCode);
      }
    } catch (error) {
      requestLogger.error(
        { err: error, code, linkId: smartLink.id },
        'Readiness re-check failed; honouring the link rather than breaking it'
      );
    }

    // Build attribution data from request
    const attribution = buildAttributionFromRequest(request, {
      captureChannel: 'smart_link',
      smartLinkId: smartLink.id,
      smartLinkCode: code
    });

    /*
     * THE OWNER TRYING THEIR OWN LINK IS NOT A VISITOR.
     *
     * The website tracker has always flagged the signed-in owner's views
     * (`is_owner_view`) and every visitor figure leaves them out. Smart-link
     * clicks had no such rule, so an owner testing their link three times
     * became three "visitors" on the card that asks where clients come from,
     * and on one live account every visitor that month came from a link.
     *
     * Not recorded at all rather than flagged: the click table has no column
     * for it, and the redirect below is unaffected either way. Unknown (no
     * session, or the check fails) counts as a visitor, which is the safe
     * direction for a link that is mostly opened by strangers.
     */
    let ownerClick = false;
    try {
      const viewer = await getUser();
      ownerClick = Boolean(viewer && viewer.id === smartLink.user_id);
    } catch {
      ownerClick = false;
    }

    /*
     * NOR IS A LINK-PREVIEW ROBOT.
     *
     * Pasting a link into WhatsApp, Facebook, Slack or Telegram makes that app
     * fetch it to draw the preview card. Each fetch arrived here as a "click":
     * on one live account two of six recorded clicks this month carried the
     * user agent `WhatsApp/2.23.20.0`, the preview fetch for a link the owner
     * had just shared. The redirect still happens (the preview needs it); only
     * the count is skipped.
     */
    const previewRobot = LINK_PREVIEW_ROBOT.test(request.headers.get('user-agent') ?? '');
    if (previewRobot) ownerClick = true;

    // Record the click
    const clickResult = ownerClick
      ? { data: null, error: null }
      : await smartLinkRepository.recordClick(smartLink.id, {
          ipHash: attribution.ip_hash,
          userAgent: attribution.user_agent,
          referer: attribution.referrer_url,
          deviceType: attribution.device_type,
          sessionId: attribution.session_id
        });

    if (ownerClick) {
      requestLogger.info(
        { linkId: smartLink.id, previewRobot },
        previewRobot
          ? 'A link preview fetched the smart link; not counted as a visit'
          : 'Owner opened their own smart link; not counted as a visit'
      );
    }

    if (clickResult.error) {
      requestLogger.warn({ err: clickResult.error }, 'Failed to record click');
      // Continue with redirect even if click tracking fails
    }

    // Build destination URL with UTM parameters
    let destinationUrl = smartLink.destination_url;

    // Fix userCode in destination URL if it contains /c/ path
    // This handles legacy smart links created with wrong userCodes
    if (destinationUrl.includes('/c/')) {
      requestLogger.info({ destinationUrl, smartLinkUserId: smartLink.user_id }, 'Checking userCode in destination URL');
      const userCodeResult = await businessProfileRepository.getUserCode(smartLink.user_id);
      requestLogger.info({ actualUserCode: userCodeResult.data, error: !!userCodeResult.error }, 'getUserCode result');
      if (userCodeResult.data) {
        const actualUserCode = userCodeResult.data;
        // Fix any /c/[wrongCode]/ patterns - match userCode followed by / or ?
        const fixedUrl = destinationUrl.replace(/\/c\/[a-z0-9]+(?=\/|\?)/i, `/c/${actualUserCode}`);
        requestLogger.info({ originalUrl: destinationUrl, fixedUrl, actualUserCode, urlChanged: fixedUrl !== destinationUrl }, 'UserCode replacement result');
        if (fixedUrl !== destinationUrl) {
          destinationUrl = fixedUrl;
        }
      }
    }

    // Append UTM parameters from the smart link configuration
    const utmParams: Record<string, string> = {};
    if (smartLink.source) utmParams.utm_source = smartLink.source;
    if (smartLink.medium) utmParams.utm_medium = smartLink.medium;
    if (smartLink.campaign) utmParams.utm_campaign = smartLink.campaign;
    if (smartLink.content) utmParams.utm_content = smartLink.content;

    /*
     * ───────────────────────────────────────────────────────────────────────
     * WHERE THE OWNER SAID THEY WERE POSTING IT.
     *
     * `?v=wa` on the incoming link, put there by the share menu when the owner
     * clicked WhatsApp. Expanded here rather than baked into the shared URL so
     * the link stays short, does not read as tracking to the person receiving
     * it, and so the mapping can change for links already in circulation.
     *
     * This is the only way some of these leads can be attributed at all:
     * WhatsApp and a printed QR code send NO referrer, so without a tag they
     * arrive as `direct` beside people who typed the address.
     *
     * It does NOT override a per-link source the owner configured — those
     * columns win, because they were set deliberately. An unrecognised code is
     * ignored entirely; the referrer still answers, as it does for any
     * untagged link.
     */
    const shareUtm = utmForVariant(request.nextUrl.searchParams.get('v'));
    if (shareUtm) {
      if (!utmParams.utm_source) utmParams.utm_source = shareUtm.utm_source;
      if (!utmParams.utm_medium) utmParams.utm_medium = shareUtm.utm_medium;
    }

    // Add session_id for conversion tracking
    if (attribution.session_id) {
      utmParams._sid = attribution.session_id;
    }

    // Append UTM params to destination URL
    if (Object.keys(utmParams).length > 0) {
      destinationUrl = appendUTMToUrl(destinationUrl, utmParams);
    }

    requestLogger.info(
      {
        code,
        linkId: smartLink.id,
        destination: smartLink.destination_type,
        clickId: clickResult.data?.id
      },
      'Smart link redirect'
    );

    // Perform the redirect
    // Handle both absolute URLs and relative paths
    const redirectUrl = destinationUrl.startsWith('http')
      ? destinationUrl
      : new URL(destinationUrl, request.url).toString();
    return NextResponse.redirect(redirectUrl, { status: 302 });
  } catch (error) {
    requestLogger.error({ err: error, code }, 'Smart link redirect failed');
    return unavailable(request, 'error');
  }
}

/**
 * The platform's own look for the emails AgentPilot sends as itself: the
 * invitation and the sign-up code (invite-only signup Slice 3a, E-2).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PLATFORM EMAILS ONLY
 *
 * Emails a business sends to its clients (bookings, invoices, receipts, intake,
 * proposals, reminders, briefings) carry the business's own logo or name and
 * never this. Nothing stops a template importing it, so a guard test pins who
 * does (`__tests__/platformBranding.test.ts`).
 *
 * THE LOGO URL, AND WHY IT IS NOT `platformUrl()`
 *
 * An email is read on the recipient's device, so the logo must be an absolute
 * https URL that answers. `platformUrl()` falls back to `app.agentspilot.ai`
 * when `NEXT_PUBLIC_APP_URL` is unset, and that host does not answer (SA R-3,
 * checked 2026-09-29). So the logo is used only when the resolver's answer was
 * CONFIGURED (`resolvePlatformOrigin().source === 'configured'`) and https.
 * Otherwise (unset, `http://localhost:3000`, a guessed preview or production
 * host, or production's address refused on a preview) the email shows the text
 * wordmark, which is what it showed before this change.
 *
 * It used to read the variable itself, exempt from the one-address guard. Now
 * it asks the resolver how the address was found, so a preview that carries
 * production's value no longer puts production's host in an email either
 * (PROD-1c, SA D-7).
 *
 * Emails already sent point at this URL for as long as anyone keeps them, so
 * the file must keep answering at `public/images/brand/wordmark.png`, on this
 * host, even if the app later moves (a guard test pins the file).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/email/platformBranding
 */

import type { Locale } from '@/lib/i18n/config';
import { LOGO_HEIGHT, WORDMARK, widthForHeight } from '@/lib/brand/logo';
import type { BrandingData } from '@/lib/email/templates/base-template';
import { resolvePlatformOrigin } from '@/lib/utils/origins';

export const PLATFORM_EMAIL_NAME = 'AgentPilot';

/**
 * The wordmark's absolute URL, or `null` when no mail client could fetch it.
 * Read at call time, not at import, so the value in effect is the one used.
 */
export function platformEmailLogoUrl(): string | null {
  const { origin, source } = resolvePlatformOrigin();
  if (source !== 'configured') return null;
  if (!origin.startsWith('https://') || origin.length <= 'https://'.length) return null;
  // WORDMARK.light: dark ink for a light ground, and the email header sits on
  // the page ground (#f5f5f5).
  return `${origin}${WORDMARK.light.src}`;
}

export function platformEmailBranding(locale: Locale): BrandingData {
  const logoUrl = platformEmailLogoUrl();
  const height = LOGO_HEIGHT.header;

  return {
    businessName: PLATFORM_EMAIL_NAME,
    /*
     * The app's own primary (V2 `--v2-primary-dark`, `app/v2/globals-v2.css`),
     * so the button and the tinted panels in these emails match the invite
     * page and the app they lead to. It was slate-900, which made every
     * platform email a black-and-grey column. White on it is 6.3:1 (AA).
     */
    primaryColor: '#4F46E5',
    secondaryColor: '#334155',
    locale,
    ...(logoUrl
      ? { logoUrl, logoWidth: widthForHeight(WORDMARK.light, height), logoHeight: height }
      : {}),
  };
}

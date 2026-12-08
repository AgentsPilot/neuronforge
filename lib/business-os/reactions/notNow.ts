/**
 * How long "Not now" hides a Needs-you row, and which business day an exposure
 * belongs to (Learning Loop Phase A, slice 6, SA ruling R-6 on A1-R7, W-Q10).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * UNTIL THE START OF THE NEXT BUSINESS-LOCAL DAY, OR 24 HOURS.
 *
 * `user_preferences.timezone` is the authority for the clock (CLAUDE.md,
 * Currency & Timezone). A NULL timezone means "not asked", and the owner's day
 * is then unknown, so the hide is a plain 24 hours rather than midnight UTC,
 * which could be one minute away for an owner in Los Angeles (R-6).
 *
 * The exposure day uses the same clock, falling back to UTC (`safeTimezone`'s
 * fallback): it is only a dedupe key, and one key per UTC day still writes one
 * row per item per day.
 *
 * PURE. `now` is passed in, so tests move the clock.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/reactions/notNow
 */

import {
  businessDateKey,
  businessInstant,
  FALLBACK_TIMEZONE,
  isValidTimezone,
  shiftBusinessDateKey,
} from '@/lib/scheduling/businessTime';

const DAY_MS = 86_400_000;

/** When a row hidden at `now` comes back, as an ISO instant. */
export function hiddenUntilFor(now: Date, timezone: string | null): string {
  /*
   * A stored zone `Intl` cannot resolve is as unknown as NULL (SA code review,
   * slice 6): `businessTime` would read it as UTC, and midnight UTC can be
   * minutes away for an owner in Los Angeles, which is the case R-6 rules out.
   */
  if (!timezone || !isValidTimezone(timezone)) return new Date(now.getTime() + DAY_MS).toISOString();

  const tomorrow = shiftBusinessDateKey(businessDateKey(now, timezone), 1);
  const midnight = businessInstant(tomorrow, '00:00', timezone);

  /*
   * Never earlier than one minute from now, and never a broken date: a
   * daylight-saving edge cannot produce a hide that has already ended.
   */
  if (Number.isNaN(midnight.getTime()) || midnight.getTime() <= now.getTime() + 60_000) {
    return new Date(now.getTime() + DAY_MS).toISOString();
  }
  return midnight.toISOString();
}

/** The business-local day (`YYYY-MM-DD`) an exposure at `now` is recorded under. */
export function exposureDayFor(now: Date, timezone: string | null): string {
  return businessDateKey(now, timezone ?? FALLBACK_TIMEZONE);
}

/** The key a hidden row and a shown row are matched on: gap, contact and entity. */
export function hideKey(gapId: string, contactId: string | null | undefined, entityId: string | null | undefined): string {
  return `${gapId}|${contactId ?? ''}|${entityId ?? ''}`;
}

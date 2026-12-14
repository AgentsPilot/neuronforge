'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { clientLogger } from '@/lib/logger';
import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Moon, Sun, Globe, Check, Settings, Calendar, Flag } from 'lucide-react';
import { useV2Theme } from '@/lib/design-system-v2';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { PAGE_CONTAINER } from '@/lib/business-os/pageContainer';
import { PlanBadgePill, type PlanBadgeProps } from '@/components/business-os/PlanBadgePill';

// Lazy (PERF-1): the dialog's chunk loads after the page paints, not with it.
import { LazySchedulingDialog, LazyIssueReportDrawer } from '@/components/business-os/lazyDialogs';
import {
  ISSUE_REPORTING_CLOSED,
  type IssueReportingAccess,
} from '@/lib/business-os/issue-reports/issueReportAccessView';
import type { IssueReportCaptureResult } from '@/lib/business-os/issue-reports/capture/issueReportCapture';
import { captureWithinTapBudget } from '@/lib/business-os/issue-reports/capture/issueReportCaptureLoader';
import { IssueReportCaptureOverlay } from '@/components/business-os/issue-report/IssueReportCaptureOverlay';

/**
 * `planBadge` is read by the layout, server-side, and passed down.
 *
 * `null` — no session, an unreadable plan, a thrown error, or simply not a
 * Founding Partner — renders nothing at all. There is deliberately no error or
 * loading state: the chrome of every screen is the last place to surface a
 * problem with a decorative label, and a WRONG label would be a claim about what
 * somebody is paying for.
 */
/**
 * User decision 2026-10-14: the header's language picker is hidden for
 * everyone. Button, dropdown, the click-outside ref and `setLanguage` all
 * stay; un-hiding is this one line.
 *
 * Nothing is lost by hiding it. Settings calls the SAME `setLanguage` from the
 * same context (`app/business-os/settings/page.tsx`), so the language is still
 * switchable and still does all four things it did here: the UI, the
 * `business-os-language` localStorage key, the sync to
 * `user_preferences.language` AND `business_profiles.language` that emails and
 * insights read, and `document.dir` for Hebrew.
 *
 * What hiding costs is reach. This sits on every screen; settings is one. The
 * case worth remembering before removing it for good is an owner whose
 * language is wrong — a mis-tapped chip in onboarding — who then has to find
 * Settings in a script they may not read. The settings control needs no
 * reading: it is a gear, or that owner's own initials, in their own script
 * either way. So it is recoverable — but it is the reason this is a hide and
 * not a delete.
 */
const SHOW_HEADER_LANGUAGE_PICKER = false;

/**
 * `ownerInitials` is read by the layout, server-side, the same way `planBadge`
 * is, and for the same reason: the name lives in `profiles`, which only a
 * repository may read (CLAUDE.md rule 1), and this file is a client component.
 *
 * `null` — no session, no name, no email, an unreadable row — keeps the gear
 * icon this button has always carried. A blank square in the corner of every
 * screen would read as a broken avatar, and two wrong letters would be a claim
 * about who is signed in.
 */
/**
 * `issueReporting` (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
 * task A.2, SA RC-2) is read by the layout, server-side, like the two props
 * above: the switches and their pilot lists are never decided in the browser.
 * Closed (the default) draws no "Report an issue" button and no drawer.
 */
export function BusinessOSHeader({
  planBadge = null,
  ownerInitials = null,
  issueReporting = ISSUE_REPORTING_CLOSED,
}: {
  planBadge?: PlanBadgeProps | null;
  ownerInitials?: string | null;
  issueReporting?: IssueReportingAccess;
}) {
  const router = useRouter();
  const { language, setLanguage, t } = useLanguage();
  const [isLanguageOpen, setIsLanguageOpen] = useState(false);
  const languageDropdownRef = useRef<HTMLDivElement>(null);
  const { toggleMode } = useV2Theme();

  // Scheduling state
  const [hasScheduling, setHasScheduling] = useState(false);
  const [isSchedulingDialogOpen, setIsSchedulingDialogOpen] = useState(false);

  // "Report an issue" (user side task A.4): the drawer, and the button focus returns to.
  const [isIssueReportOpen, setIsIssueReportOpen] = useState(false);
  const issueReportButtonRef = useRef<HTMLButtonElement>(null);
  // The screenshot (user side G.4, OQ-S19 a): capture first, then open.
  const [isCapturing, setIsCapturing] = useState(false);
  const [initialShot, setInitialShot] = useState<IssueReportCaptureResult | null>(null);

  async function openIssueReport() {
    if (isCapturing) return;
    if (!issueReporting.screenshotEnabled) {
      setIsIssueReportOpen(true);
      return;
    }
    setIsCapturing(true);
    try {
      // Loaded here, on the tap, never with the page (RC-6); the download and
      // the capture share one budget from the tap (4 s, 5 s on a phone) (SA code review 5).
      const startedAt = Date.now();
      const shot = await captureWithinTapBudget(true);
      if (!shot.ok) {
        // Was silent: a time-out or a library error only showed "could not
        // take the picture", with nothing in any log to say which.
        clientLogger.warn(
          { reason: shot.reason, elapsedMs: Date.now() - startedAt, touch: navigator.maxTouchPoints > 0 },
          'Report an issue: no picture'
        );
      }
      setInitialShot(shot);
    } catch (err) {
      clientLogger.warn({ err }, 'Report an issue: the picture could not be taken; the drawer opens without it');
      setInitialShot({ ok: false, reason: 'failed' });
    } finally {
      setIsCapturing(false);
      setIsIssueReportOpen(true);
    }
  }

  /*
   * Does this business have anything bookable? One boolean, one query.
   *
   * This asked `/api/business-os/stats` from the day the header was written,
   * when that endpoint was 422 lines and 20 queries and already knew the
   * answer — a fair shortcut at the time. It is now 1,723 lines and 58
   * queries: every dashboard KPI, a ~48-query fan-out, an unbounded scan of
   * the page-view table, and a WRITE (`markOverdueInvoices`) on a read. The
   * header still uses one number out of all of it, to decide whether to draw a
   * button. The requirement never grew; the bill did.
   *
   * The header lives in the layout, so that ran on every Business OS page —
   * website, CRM, orders, settings — and twice on the dashboard and reports,
   * which fetch the same endpoint themselves.
   *
   * `status` alone, deliberately: the count this replaces was
   * `.eq('status', 'active')` and nothing else. The repository's `activeOnly`
   * flag is a STRICTER test — `SchedulingServiceRepository.BOOKABLE` requires
   * `is_active` too — so asking for it would hide the calendar button from a
   * business whose service is published but currently toggled off. Same rows
   * as before, same button.
   */
  /*
   * ── ASKED AGAIN ON EVERY NAVIGATION, NOT ONCE PER PAGE LOAD ───────────────
   *
   * This ran with `[]` deps, and this header lives in the LAYOUT — which the
   * App Router keeps mounted across client-side navigation. So the question
   * "does this business have anything bookable" was answered once, at the first
   * full page load of the session, and the answer was then frozen.
   *
   * Measured on a live account: signed in 17:35 with nothing published, created
   * its first five services at 17:41, published a seventh at 20:38, and the
   * calendar button stayed hidden for the whole evening. The gate had been
   * satisfied for three hours. A hard refresh brought it back, which is the
   * signature of a mount-only check and reads to the owner as a broken button.
   *
   * `pathname` is the cheapest honest trigger: publishing a service means
   * leaving the settings screen, so the next navigation re-asks. The query is
   * one indexed read of one small table — this effect was moved off the
   * 58-query `/stats` endpoint precisely so it could be asked more than once.
   *
   * `cancelled` because the effect now re-runs: a slow reply from the previous
   * route must not land after a newer one and set the button back.
   */
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;

    async function checkSchedulingStatus() {
      try {
        const response = await fetch('/api/scheduling/services');

        if (!response.ok) {
          /*
           * NOT SILENT ANY MORE.
           *
           * This swallowed everything, with the comment "button just won't
           * show" — so a 401 after a session expiry, a 500 from the route and
           * an account with genuinely no services were one indistinguishable
           * outcome: a missing button and an empty console. Finding out which
           * took a service-role query against production.
           */
          clientLogger.warn(
            { status: response.status },
            'Could not read scheduling services; the calendar button stays hidden'
          );
          return;
        }

        const data = await response.json();

        if (!data.success || !Array.isArray(data.services)) {
          clientLogger.warn(
            { success: data?.success },
            'Scheduling services answered in an unexpected shape; the calendar button stays hidden'
          );
          return;
        }

        if (cancelled) return;

        setHasScheduling(
          data.services.some((service: { status?: string }) => service.status === 'active')
        );
      } catch (err) {
        clientLogger.warn(
          { err },
          'Could not read scheduling services; the calendar button stays hidden'
        );
      }
    }

    checkSchedulingStatus();

    return () => {
      cancelled = true;
    };
  }, [pathname]);

  // Close dropdown when clicking outside
  useEffect(() => {
    /* Nothing to close while the picker is hidden, and this header is on every
       Business OS screen — a document-wide `mousedown` listener that can never
       fire is the kind of leftover a hide quietly leaves behind. */
    if (!SHOW_HEADER_LANGUAGE_PICKER) return;

    function handleClickOutside(event: MouseEvent) {
      if (languageDropdownRef.current && !languageDropdownRef.current.contains(event.target as Node)) {
        setIsLanguageOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    /*
     * NOT `sticky` ANY MORE, AND IT HAS ONLY ONE CALLER.
     *
     * It stuck to the top while the document scrolled beneath it. The Business
     * OS layout now holds the chrome outside its scrolling body, so there is
     * nothing for this to stick to — the rule was inert, and inert positioning
     * is the kind of thing that gets copied into the next header.
     */
    <div className="relative z-50 border-b border-[var(--v2-border)] bg-[var(--v2-surface)]">
      <div className={`${PAGE_CONTAINER} py-3 sm:py-4 flex items-center justify-between`}>
        {/*
          * The logo, and the way back to the dashboard from any Business OS page.
          *
          * This rendered `V2Logo`, which is hardcoded to `/v2/dashboard` — the
          * agent-platform home. That was the right destination when V2 was the
          * product. Business OS is the product now, and the middleware's V2
          * rewrite was removed on the grounds that nothing sends anyone to
          * `/v2/*` any more; this link was the exception that still did, so
          * clicking the logo here dropped the user onto a legacy screen with no
          * route back.
          *
          * Owned here rather than fixed in `V2Logo` because that component is
          * still the header on the `/v2/*` pages, where `/v2/dashboard` remains
          * the correct home until they are decommissioned.
          */}
        {/*
          The identity slot, and the plan pill beside it.

          The brief said "next to the business name". **This header does not render
          a business name** — the left-hand slot is the logo — so the pill sits
          beside the logo, which is the same position and the same intent. Flagged
          rather than invented.
        */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Link
            href="/business-os"
            className="group inline-block"
            aria-label={t('nav.home')}
          >
            <Logo
              placement="header"
              priority
              className="group-hover:scale-105 transition-transform duration-200"
            />
          </Link>
          {planBadge && <PlanBadgePill {...planBadge} />}
        </div>

        {/* Calendar + Dark Mode Toggle + Language Selector + Settings */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Calendar Button - only shown if user has scheduling */}
          {hasScheduling && (
            <button
              onClick={() => setIsSchedulingDialogOpen(true)}
              className="flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 bg-[var(--v2-surface)] border border-[var(--v2-border)] hover:bg-[#14B8A6]/10 hover:border-[#14B8A6] transition-colors group"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
              aria-label={t('myday.open_calendar') || 'Open calendar'}
            >
              <Calendar className="w-4 h-4 sm:w-5 sm:h-5 text-[var(--v2-text-secondary)] group-hover:text-[#14B8A6] transition-colors" />
            </button>
          )}

          {/* Dark Mode Toggle */}
          <button
            onClick={toggleMode}
            className="flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 bg-[var(--v2-surface)] border border-[var(--v2-border)] hover:bg-[var(--v2-surface-hover)] transition-colors"
            style={{ borderRadius: 'var(--v2-radius-button)' }}
            aria-label="Toggle dark mode"
          >
            {/*
              Both icons, switched by the `.dark` class rather than by `mode`
              (TH-1, SA Q-3): the server HTML is painted before hydration, and
              `mode` is 'light' until mount, so a mode-driven icon would show a
              Moon to a dark-mode owner for the whole pre-hydration window.
              V2ThemeScript sets `.dark` before this is parsed.
            */}
            <Moon className="w-4 h-4 text-[var(--v2-text-secondary)] dark:hidden" />
            <Sun className="w-4 h-4 text-[var(--v2-text-secondary)] hidden dark:block" />
          </button>

          {/* Language Selector — hidden, see SHOW_HEADER_LANGUAGE_PICKER */}
          {SHOW_HEADER_LANGUAGE_PICKER && (
          <div className="relative" ref={languageDropdownRef}>
            <button
              onClick={() => setIsLanguageOpen(!isLanguageOpen)}
              className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-2 bg-[var(--v2-surface)] border border-[var(--v2-border)] hover:bg-[var(--v2-surface-hover)] transition-colors"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
            >
              <Globe className="w-4 h-4 text-[var(--v2-text-muted)]" />
              <span className="text-sm font-medium text-[var(--v2-text-primary)] hidden sm:inline">
                {language === 'en' && '🇺🇸 English'}
                {language === 'es' && '🇪🇸 Español'}
                {language === 'he' && '🇮🇱 עברית'}
              </span>
              <span className="text-base sm:hidden">
                {language === 'en' && '🇺🇸'}
                {language === 'es' && '🇪🇸'}
                {language === 'he' && '🇮🇱'}
              </span>
            </button>

            {isLanguageOpen && (
              <div
                className="absolute right-0 mt-2 w-48 bg-[var(--v2-surface)] border border-[var(--v2-border)] shadow-lg z-50"
                style={{ borderRadius: 'var(--v2-radius-button)' }}
              >
                <button
                  onClick={() => { setLanguage('en'); setIsLanguageOpen(false); }}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-[var(--v2-surface-hover)] transition-colors text-left"
                >
                  <span className="text-sm text-[var(--v2-text-primary)]">🇺🇸 English</span>
                  {language === 'en' && <Check className="w-4 h-4 text-[var(--v2-primary)]" />}
                </button>
                <button
                  onClick={() => { setLanguage('es'); setIsLanguageOpen(false); }}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-[var(--v2-surface-hover)] transition-colors text-left"
                >
                  <span className="text-sm text-[var(--v2-text-primary)]">🇪🇸 Español</span>
                  {language === 'es' && <Check className="w-4 h-4 text-[var(--v2-primary)]" />}
                </button>
                <button
                  onClick={() => { setLanguage('he'); setIsLanguageOpen(false); }}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-[var(--v2-surface-hover)] transition-colors text-left"
                >
                  <span className="text-sm text-[var(--v2-text-primary)]">🇮🇱 עברית</span>
                  {language === 'he' && <Check className="w-4 h-4 text-[var(--v2-primary)]" />}
                </button>
              </div>
            )}
          </div>
          )}

          {/*
            Report an issue (user side workplan task A.4; mockup M-1, changed by
            Offir 2026-12-11, deviation X-3): the flag icon ONLY, at every
            width, tinted like the settings chip and just before it. The words
            are its accessible name and its hover tooltip.
          */}
          {issueReporting.enabled && (
            <button
              ref={issueReportButtonRef}
              type="button"
              onClick={openIssueReport}
              className="flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 bg-[var(--v2-primary)]/10 border border-[var(--v2-primary)]/30 hover:bg-[var(--v2-primary)]/20 text-[var(--v2-primary)] transition-colors"
              style={{ borderRadius: 'var(--v2-radius-button)' }}
              aria-label={t('issueReport.button')}
              title={t('issueReport.button')}
              aria-busy={isCapturing}
              data-testid="issue-report-button"
            >
              <Flag className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
            </button>
          )}

          {/*
            Settings — the owner's own initials, falling back to the gear.

            THE SAME BUTTON AS BEFORE: same geometry as the calendar and theme
            controls beside it, same destination, same `aria-label`, so the
            route and the screen-reader announcement are untouched and only the
            glyph inside has changed. The label is what carries the meaning
            either way — initials alone do not say "settings", and the chip is
            recognised by convention rather than read.

            Tinted instead of the neutral surface its neighbours use: it is the
            one control in the row that stands for a person rather than an
            action, and the tint is what separates "you" from "a button".
          */}
          <button
            onClick={() => router.push('/business-os/settings')}
            className={
              ownerInitials
                ? 'flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 bg-[var(--v2-primary)]/10 border border-[var(--v2-primary)]/30 hover:bg-[var(--v2-primary)]/20 transition-colors'
                : 'flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 bg-[var(--v2-surface)] border border-[var(--v2-border)] hover:bg-[var(--v2-surface-hover)] transition-colors'
            }
            style={{ borderRadius: 'var(--v2-radius-button)' }}
            aria-label={t('settings.title')}
          >
            {ownerInitials ? (
              /*
                `leading-none` and `tracking-wide`: two capitals in a 36px
                square sit low and crowded at the default line height, and the
                letters are the whole content here.

                `aria-hidden`, like the gear it replaces — the button's label
                already says where this goes, and a screen reader reading "O O
                settings" would be worse than either alone.
              */
              <span
                aria-hidden="true"
                className="text-xs sm:text-sm font-semibold leading-none tracking-wide text-[var(--v2-primary)]"
              >
                {ownerInitials}
              </span>
            ) : (
              <Settings className="w-4 h-4 sm:w-5 sm:h-5 text-[var(--v2-text-secondary)]" />
            )}
          </button>
        </div>
      </div>

      {/* Scheduling Dialog */}
      <LazySchedulingDialog
        isOpen={isSchedulingDialogOpen}
        onClose={() => setIsSchedulingDialogOpen(false)}
      />

      {/* Report an issue: rendered closed so its chunk warms after paint (task A.5). */}
      {issueReporting.enabled && (
        <LazyIssueReportDrawer
          isOpen={isIssueReportOpen}
          onClose={() => {
            setIsIssueReportOpen(false);
            setInitialShot(null);
          }}
          access={issueReporting}
          returnFocusRef={issueReportButtonRef}
          initialShot={initialShot}
        />
      )}
      {issueReporting.screenshotEnabled && <IssueReportCaptureOverlay visible={isCapturing} />}
    </div>
  );
}

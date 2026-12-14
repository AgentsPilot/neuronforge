'use client';

import { useState, useCallback } from 'react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import type { InboxChannelStatus } from '@/lib/business-os/leads/inboxChannel';
import { ChannelsCard } from './ChannelsCard';
import { ChannelSourcesSection, type ChannelRow, type VisitSurface } from './ChannelSourcesSection';

/**
 * Channels, on one card: what is connected, and what it produced.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE card, not two inside a tray.
 *
 * This used to be a tinted tray holding two white cards, which put three nested
 * surfaces and three borders on screen to express a single idea. Every boundary
 * a reader has to interpret costs them something, and none of those two extra
 * ones carried meaning — the two halves are not separate subjects, they are the
 * two halves of "is this channel working for me?".
 *
 * So: one border, one surface, and a single hairline where the columns meet. The
 * halves keep their own headings, because they do answer different questions;
 * what they lose is the packaging around each.
 *
 * Stacked since the compact layout (2026-12-13): the source tags on top, the
 * channels as short lines under them. See the note in the component.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Where the Meta and Google readiness steps send you.
 *
 * Exported so the dashboard cannot scroll to a string that drifts away from the
 * element it names.
 */
export const CHANNELS_CARD_ID = 'channels-card';

interface ChannelsOverviewCardProps {
  performance?: {
    rows: ChannelRow[];
    totals: { leads: number; bookings: number; revenue: number };
    untracked: { leads: number; bookings: number; revenue: number };
    /** Arrivals split by the page they landed on. */
    visits?: { total: number; bySurface: { surface: VisitSurface; visits: number }[] };
  };
  onChanged?: () => void;
  /**
   * The surfaces the business already owns. Passed straight through to the
   * connections column, which lists them alongside the connected accounts —
   * a website and a smart link are channels whether or not anything is linked.
   */
  owned?: {
    website: number;
    landing: number;
    smartLinks: number;
    websiteDrafts: number;
    landingDrafts: number;
  };
  /** Publish a site, create a link. The dashboard owns what those do. */
  onAction?: (action: string) => void;
  /**
   * Lead with a reason rather than a bare control.
   *
   * True for a business that declined channel tracking during onboarding and
   * has connected nothing since. "Show connections" tells that reader nothing —
   * they have no cause to think there is anything behind it — so the same
   * control wears a sentence instead. It opens exactly the same column.
   *
   * The onboarding answer decides the LABEL and nothing else. It used to decide
   * whether this card existed at all, which is how a business reached only by a
   * booking link ended up unable to see that link.
   *
   * Accepted but unused since the toggle went (the channels are always shown,
   * so there is no control left to label). Kept so callers need no change.
   */
  offerConnections?: boolean;
  /**
   * The mailbox lead channel, passed straight to the connections column.
   *
   * Read once by the page rather than by this card: readiness needs the same
   * answer, and two reads of one question are two answers waiting to differ.
   */
  inboxChannel?: InboxChannelStatus | null;
}

export function ChannelsOverviewCard({ performance, onChanged, owned, onAction, inboxChannel }: ChannelsOverviewCardProps) {
  const { isRTL, t } = useLanguage();

  /*
   * Connections folded away again (owner's call, 2026-12-14): the dashboard
   * must stay short. Closed on every load, one press opens them under the
   * source tags. Mounted only when open, so a closed card fetches nothing.
   */
  const [showConnections, setShowConnections] = useState(false);

  /*
   * ── SUPERSEDED 2026-12-14: the toggle is back (see `showConnections`). ────
   * Kept for the history of why it went away once.
   *
   * The connections column sat behind "Show connections", folded away on every
   * load, because as a second COLUMN it halved the sources beside it. The
   * compact layout stacks it under the source tags instead, as a few short
   * lines, so it costs height rather than width and there is nothing left to
   * fold away. It is always on screen.
   *
   * Two consequences, both deliberate:
   *  - `ChannelsCard` now fetches its connections on every dashboard load. The
   *    old reason not to ("a card that is not on screen should not fetch") no
   *    longer holds: it is on screen.
   *  - `offerConnections` no longer has a label to choose. It is still
   *    accepted, so the dashboard's call is unchanged, and the panel's own
   *    subtitle already speaks to a business with nothing live.
   * ───────────────────────────────────────────────────────────────────────────
   */

  /*
   * The panel renders nothing while it fetches. Its divider waits for it, so
   * the card does not show a bare hairline and then grow under it.
   */
  const [connectionsReady, setConnectionsReady] = useState(false);
  const handleConnectionsReady = useCallback(() => setConnectionsReady(true), []);

  const empty: NonNullable<ChannelsOverviewCardProps['performance']> = {
    rows: [],
    totals: { leads: 0, bookings: 0, revenue: 0 },
    untracked: { leads: 0, bookings: 0, revenue: 0 },
  };

  /*
   * "This month / All" (2026-12-14). The month figures come from the page, as
   * before. "All" is fetched here, once, on the first press, from the same
   * endpoint with `period=all`. Until it arrives the month figures stay on
   * screen; if it fails, the switch falls back to the month.
   */
  const [period, setPeriod] = useState<'month' | 'all'>('month');
  const [allPerformance, setAllPerformance] = useState<ChannelsOverviewCardProps['performance'] | null>(null);
  const handlePeriodChange = useCallback(
    (next: 'month' | 'all') => {
      setPeriod(next);
      if (next !== 'all' || allPerformance) return;
      fetch('/api/business-os/channel-insights?period=all', { cache: 'no-store' })
        .then(res => res.json())
        .then(json => {
          if (json?.success && json.data) setAllPerformance(json.data);
          else setPeriod('month');
        })
        .catch(() => setPeriod('month'));
    },
    [allPerformance]
  );

  const showingAll = period === 'all' && !!allPerformance;
  const data = (showingAll ? allPerformance : performance) ?? empty;

  return (
    <div
      // The readiness steps for Meta and Google scroll here rather than opening
      // a dialog. They are only ever shown when this card is on the page, so
      // the target always exists.
      id={CHANNELS_CARD_ID}
      dir={isRTL ? 'rtl' : 'ltr'}
      style={{
        marginTop: '20px',
        marginBottom: '20px',
        borderRadius: '18px',
        background: 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        overflow: 'hidden',
      }}
    >
      {/* Where people came from first: it is the question this card answers.
          The channels that bring them follow, under one hairline. */}
      <div className="px-4 pt-3.5 pb-3">
        <ChannelSourcesSection
          embedded
          rows={data.rows}
          totals={data.totals}
          untracked={data.untracked}
          visits={data.visits}
          owned={owned}
          inboxChannel={inboxChannel}
          onAction={onAction}
          period={showingAll ? 'all' : 'month'}
          onPeriodChange={handlePeriodChange}
        />
      </div>

      {/* Closed: a full-width, tinted row that says what opening it is FOR,
          so the owner notices they can connect more. A small grey link was
          missed (owner's feedback, 2026-12-14). Open: a quiet "hide" link. */}
      {/* One row for both states, like an accordion header: open, it keeps the
          same look, says "hide", and the connections hang inside the same box.
          A separate small grey "hide" link read as a different, weaker control
          (owner's feedback, 2026-12-14). */}
      <div className="px-4 pb-3.5">
        <div
          className="overflow-hidden rounded-xl"
          style={{
            background: 'rgba(240,138,60,0.08)',
            border: showConnections ? '1px solid rgba(240,138,60,0.55)' : '1px dashed rgba(240,138,60,0.55)',
          }}
        >
          <button
            type="button"
            onClick={() => setShowConnections(previous => !previous)}
            aria-expanded={showConnections}
            className="flex w-full min-h-[52px] items-center gap-3 px-3 py-2 text-start transition-colors hover:brightness-110"
            style={{ background: 'transparent', border: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
          >
            <span
              aria-hidden="true"
              className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full text-lg font-bold"
              style={{ background: '#F08A3C', color: '#1B1206' }}
            >
              {showConnections ? '−' : '+'}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[13.5px] font-semibold text-[var(--v2-text-primary)]">
                {t('channels.connectMore.title') || 'Connect channels'}
              </span>
              <span className="text-[12px] leading-snug text-[var(--v2-text-secondary)]">
                {showConnections
                  ? (t('channels.hideConnections') || 'Hide connections')
                  : t('channels.connectMore.sub')}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="flex-shrink-0 text-[#F5A35C] transition-transform"
              style={{ fontSize: '18px', transform: showConnections ? `rotate(${isRTL ? -90 : 90}deg)` : 'none' }}
            >
              {isRTL ? '‹' : '›'}
            </span>
          </button>

          {showConnections && (
            <div
              className={connectionsReady ? 'px-3 pt-2.5 pb-3' : 'hidden'}
              style={{ background: 'var(--v2-surface)', borderTop: '1px solid rgba(240,138,60,0.35)' }}
            >
              <ChannelsCard
                embedded
                onChanged={onChanged}
                owned={owned}
                onAction={onAction}
                inboxChannel={inboxChannel}
                onReady={handleConnectionsReady}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

'use client';

import { useLanguage } from '@/lib/business-os/LanguageContext';
import { TipGlyph } from '@/components/business-os/insight/tipMarker';

// ===========================
// Types
// ===========================

export interface FunnelStation {
  k: string;       // Stage key (e.g., 'lead', 'active_client', 'completed')
  n: string;       // Value (e.g., '11', '—', '$540')
  lb: string;      // Label (e.g., 'Lead', 'Active Client')
  off?: boolean;   // Blueprint state (dashed, not yet live)
  color?: string;  // Stage color from pipeline (e.g., '#94A3B8')
  /**
   * A second fact about this station, under its label.
   *
   * Added for the first station, where the headline number counts people who
   * arrived at something the business OWNS. Somebody who found them on Google
   * Maps and tapped the phone number also found them, and is in no page view
   * anywhere — so the two cannot be added, and leaving the second out said the
   * discovery never happened. One line, stated separately.
   */
  sub?: string;
}

export interface FunnelGap {
  k: string;       // Gap identifier (e.g., 'g1', 'g2', 'g3')
  state: 'ok' | 'leak' | 'watch' | 'off';
  lb?: string;     // Optional label (e.g., "I handle these now")
}

export interface GhostProjection {
  t: string;       // Title (e.g., "About 40 people a week...")
  s: string;       // Subtitle
  tag: string;     // Tag (e.g., "My estimate from your area...")
}

interface FunnelMapProps {
  stations: FunnelStation[];
  gaps: FunnelGap[];
  /**
   * Markers pinned to the station or connector each tip is about.
   *
   * `label` is what the marker MEANS. Without it the badge was a bare digit
   * sitting beside a station's own count — two numbers on one card, one a
   * visitor total and the other a position in a list, distinguishable only by
   * size and colour. A reader had no way to find out which was which.
   */
  tips?: { at: string; n: number; label?: string }[];
  selectedKey?: string;
  onSelectNode?: (key: string) => void;
  ghost?: GhostProjection;
}

// ===========================
// Icons (from mockup)
// ===========================

// Icons for known stage types + generic fallback for dynamic pipeline stages
const ICONS: Record<string, JSX.Element> = {
  // Legacy funnel icons
  found: (
    <svg viewBox="0 0 24 24">
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4-4" />
    </svg>
  ),
  touch: (
    <svg viewBox="0 0 24 24">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  booked: (
    <svg viewBox="0 0 24 24">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M3 10h18M8 2v4M16 2v4" />
    </svg>
  ),
  paid: (
    <svg viewBox="0 0 24 24">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </svg>
  ),
  // CRM pipeline stage icons
  lead: (
    <svg viewBox="0 0 24 24">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  ),
  inquiry: (
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  ),
  intake: (
    <svg viewBox="0 0 24 24">
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
    </svg>
  ),
  active_client: (
    <svg viewBox="0 0 24 24">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  ),
  discovery_call: (
    <svg viewBox="0 0 24 24">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72" />
    </svg>
  ),
  proposal: (
    <svg viewBox="0 0 24 24">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  ),
  negotiation: (
    <svg viewBox="0 0 24 24">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  ),
  completed: (
    <svg viewBox="0 0 24 24">
      <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
  inactive: (
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="10" />
      <path d="M4.93 4.93l14.14 14.14" />
    </svg>
  ),
  past_client: (
    <svg viewBox="0 0 24 24">
      <path d="M12 2v20M2 12h20" />
    </svg>
  ),
  closed_won: (
    <svg viewBox="0 0 24 24">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  ),
  closed_lost: (
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  ),
  spark: (
    <svg viewBox="0 0 24 24">
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    </svg>
  ),
  // Generic fallback icon (user/contact)
  default: (
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="8" r="5" />
      <path d="M3 21v-2a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v2" />
    </svg>
  ),
};

// Helper to get icon for a stage (with fallback)
function getStageIcon(stageKey: string): JSX.Element {
  return ICONS[stageKey] || ICONS.default;
}

// ===========================
// Component (matching mockup .lv-map)
// ===========================

export function FunnelMap({
  stations,
  gaps,
  tips = [],
  selectedKey,
  onSelectNode,
  ghost,
}: FunnelMapProps) {
  const { isRTL, t } = useLanguage();

  // Get tip badge for a station/gap
  const getTipBadge = (key: string) => tips.find((t) => t.at === key) ?? null;

  /*
   * A number only where numbering means something — see `tipMarker`.
   *
   * With one tip, "1" is not an index the reader can act on, so the marker
   * shows a pin instead. It used to show "!", which is an alarm glyph on a
   * signpost: it said something was wrong without saying what or where.
   *
   * The decision lives in `TipGlyph` because `TipsStepper` repeats this marker
   * inside the tip's badge, and the badge only reads as a reference to the map
   * while the two are identical. They were two copies of one ternary.
   */
  const badgeGlyph = (tip: { n: number }, size: number) => (
    <TipGlyph n={tip.n} total={tips.length} size={size} />
  );

  return (
    <div
      className="lv-map"
      style={{
        direction: isRTL ? 'rtl' : 'ltr',
        background: 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        borderRadius: '18px',
        padding: '26px 20px 20px',
        boxShadow: '0 6px 20px -10px rgba(16,22,42,0.25)',
      }}
    >
      {/*
        The flow scrolls inside its own box rather than pushing the page sideways.

        The station count is not a constant — it is `found` plus every CRM
        pipeline stage the business has configured — so the row's width is user
        data. Eight stations need about 1,180px, which overruns a 1024px laptop
        long before it troubles a phone.

        The vertical padding is what lets a scroll box hold the tip badges:
        `overflow-x: auto` forces the block axis to `auto` too, so a badge
        sitting 9px above its station would either be clipped or raise a second
        scrollbar. The padding gives it room inside the box and the negative
        margin takes that room back out of the layout.
      */}
      <div className="lv-scroll">
        {/* Flow: .lv-flow */}
        <div className="lv-flow">
          {stations.map((station, index) => (
          <div key={station.k} style={{ display: 'contents' }}>
            {/* Station: .lv-st */}
            <button
              className={`lv-st ${station.off ? 'off' : ''} ${selectedKey === station.k ? 'on' : ''}`}
              onClick={() => onSelectNode?.(station.k)}
              style={{
                flex: '0 0 auto',
                width: '118px',
                textAlign: 'center',
                position: 'relative',
                padding: '14px 6px 12px',
                borderRadius: '15px',
                background: station.off
                  ? 'repeating-linear-gradient(135deg, var(--v2-bg) 0 7px, var(--v2-surface-hover) 7px 8px)'
                  : 'var(--v2-surface)',
                // Longhand only. This carried `border` as well, and React warns
                // on every rerender that mixing the shorthand with borderStyle
                // and borderColor for the same value leads to styling bugs —
                // which is exactly what it did: the shorthand reset style to
                // `solid`, so whether a blueprint station drew dashed depended
                // on the order React happened to apply the two. Selecting a
                // station rerenders, so the warning repeated for every click.
                borderWidth: '1.5px',
                borderStyle: station.off ? 'dashed' : 'solid',
                borderColor: station.off ? 'var(--v2-border)' : (selectedKey === station.k ? '#F97316' : 'var(--v2-border)'),
                boxShadow: selectedKey === station.k ? '0 0 0 3px rgba(249,115,22,0.11)' : 'none',
                transition: '0.3s',
                cursor: 'pointer',
              }}
            >
              {/* Icon: .lv-ic */}
              <span
                className="lv-ic"
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '11px',
                  background: station.off
                    ? 'var(--v2-border)'
                    : station.color
                    ? station.color
                    : 'linear-gradient(120deg, #FFB454 0%, #F97316 55%, #EA580C 100%)',
                  display: 'grid',
                  placeItems: 'center',
                  margin: '0 auto 9px',
                  boxShadow: station.off ? 'none' : '0 5px 14px -6px rgba(249,115,22,0.7)',
                }}
              >
                <span
                  style={{
                    width: '17px',
                    height: '17px',
                    display: 'block',
                  }}
                >
                  {/* Clone the SVG with proper styles */}
                  <svg
                    viewBox="0 0 24 24"
                    style={{
                      width: '17px',
                      height: '17px',
                      stroke: station.off ? 'var(--v2-text-muted)' : '#fff',
                      fill: 'none',
                      strokeWidth: 2,
                      strokeLinecap: 'round',
                      strokeLinejoin: 'round',
                    }}
                  >
                    {getStageIcon(station.k).props.children}
                  </svg>
                </span>
              </span>

              {/* Value: .lv-n */}
              <span
                className="lv-n"
                style={{
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Space Grotesk", system-ui, sans-serif',
                  fontSize: '23px',
                  fontWeight: 600,
                  letterSpacing: '-0.03em',
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1.1,
                  color: station.off ? 'var(--v2-text-muted)' : 'var(--v2-text-primary)',
                  display: 'block',
                }}
              >
                {station.n}
              </span>

              {/* Label: .lv-lb */}
              <span
                className="lv-lb"
                style={{
                  fontSize: '12px',
                  color: 'var(--v2-text-secondary)',
                  marginTop: '3px',
                  lineHeight: 1.3,
                  display: 'block',
                  fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                }}
              >
                {station.lb}
              </span>

              {station.sub && (
                <span
                  style={{
                    fontSize: '10.5px',
                    color: 'var(--v2-text-muted)',
                    marginTop: '2px',
                    lineHeight: 1.25,
                    display: 'block',
                    fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                  }}
                >
                  <bdi>{station.sub}</bdi>
                </span>
              )}

              {/* Tip badge: .lv-mk */}
              {getTipBadge(station.k) !== null && (
                <span
                  className="lv-mk"
                  // Hover and screen readers get the tip itself. The marker
                  // stops being a number nobody can look up.
                  title={getTipBadge(station.k)!.label}
                  aria-label={getTipBadge(station.k)!.label}
                  style={{
                    position: 'absolute',
                    top: '-9px',
                    [isRTL ? 'left' : 'right']: '-9px',
                    width: '23px',
                    height: '23px',
                    borderRadius: '50%',
                    background: '#FFB24D',
                    color: '#5A3A05',
                    fontSize: '12px',
                    fontWeight: 700,
                    display: 'grid',
                    placeItems: 'center',
                    boxShadow: '0 3px 9px -2px rgba(255,178,77,0.9)',
                    animation: 'mkPop 0.4s ease-out',
                  }}
                >
                  {badgeGlyph(getTipBadge(station.k)!, 23)}
                </span>
              )}
            </button>

            {/* Gap between stations: .lv-gap */}
            {index < gaps.length && (
              <button
                className={`lv-gap ${gaps[index].state} ${selectedKey === gaps[index].k ? 'on' : ''}`}
                onClick={() => onSelectNode?.(gaps[index].k)}
                style={{
                  flex: 1,
                  minWidth: '34px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '0 4px',
                  cursor: 'pointer',
                  position: 'relative',
                  background: 'none',
                  border: 'none',
                }}
              >
                {/* Track: .lv-track */}
                <span
                  className="lv-track"
                  style={{
                    width: '100%',
                    height: gaps[index].state === 'watch' || gaps[index].state === 'off' ? '0' : '3px',
                    borderRadius: '3px',
                    background: gaps[index].state === 'ok'
                      ? '#EAF7F1'
                      : gaps[index].state === 'leak'
                      ? '#FBE5E5'
                      : 'transparent',
                    borderTop: (gaps[index].state === 'watch' || gaps[index].state === 'off')
                      ? `2.5px dotted ${gaps[index].state === 'off' ? '#E0E3EC' : '#C9CEDC'}`
                      : 'none',
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  {/* Flow dots (only for ok/leak states) */}
                  {(gaps[index].state === 'ok' || gaps[index].state === 'leak') && (
                    <>
                      <i
                        style={{
                          position: 'absolute',
                          top: '-2.5px',
                          width: '8px',
                          height: '8px',
                          borderRadius: '50%',
                          background: gaps[index].state === 'ok' ? '#22C58B' : '#F26B6B',
                          animation: 'lvFlow 2.8s linear infinite',
                        }}
                      />
                      {gaps[index].state === 'ok' && (
                        <>
                          <i
                            style={{
                              position: 'absolute',
                              top: '-2.5px',
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              background: '#22C58B',
                              animation: 'lvFlow 2.8s linear infinite',
                              animationDelay: '0.9s',
                            }}
                          />
                          <i
                            style={{
                              position: 'absolute',
                              top: '-2.5px',
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              background: '#22C58B',
                              animation: 'lvFlow 2.8s linear infinite',
                              animationDelay: '1.8s',
                            }}
                          />
                        </>
                      )}
                    </>
                  )}
                </span>

                {/* Gap label: .lv-gap-lb */}
                {gaps[index].lb && (
                  <span
                    className="lv-gap-lb"
                    style={{
                      fontSize: '11px',
                      fontWeight: 600,
                      textAlign: 'center',
                      lineHeight: 1.25,
                      color: gaps[index].state === 'leak' ? '#F26B6B' : 'var(--v2-text-secondary)',
                      textDecoration: selectedKey === gaps[index].k ? 'underline' : 'none',
                      textUnderlineOffset: '3px',
                      fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                    }}
                  >
                    {gaps[index].lb}
                  </span>
                )}

                {/* Tip badge on gap: .lv-mk */}
                {getTipBadge(gaps[index].k) !== null && (
                  <span
                    className="lv-mk"
                    title={getTipBadge(gaps[index].k)!.label}
                    aria-label={getTipBadge(gaps[index].k)!.label}
                    style={{
                      position: 'absolute',
                      top: '-2px',
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: '23px',
                      height: '23px',
                      borderRadius: '50%',
                      background: '#FFB24D',
                      color: '#5A3A05',
                      fontSize: '12px',
                      fontWeight: 700,
                      display: 'grid',
                      placeItems: 'center',
                      boxShadow: '0 3px 9px -2px rgba(255,178,77,0.9)',
                      animation: 'mkPop 0.4s ease-out',
                    }}
                  >
                    {badgeGlyph(getTipBadge(gaps[index].k)!, 23)}
                  </span>
                )}
              </button>
            )}
            </div>
          ))}
        </div>
      </div>

      {/* Ghost projection: .lv-ghost */}
      {ghost && (
        <div
          className="lv-ghost"
          style={{
            marginTop: '18px',
            border: '1.5px dashed rgba(245, 158, 11, 0.35)',
            background: 'rgba(245, 158, 11, 0.08)',
            borderRadius: '13px',
            padding: '12px 14px',
            display: 'flex',
            gap: '11px',
            alignItems: 'flex-start',
          }}
        >
          <span
            style={{
              width: '16px',
              height: '16px',
              flexShrink: 0,
              marginTop: '2px',
            }}
          >
            <svg
              viewBox="0 0 24 24"
              style={{
                width: '16px',
                height: '16px',
                stroke: '#C09456',
                fill: 'none',
                strokeWidth: 2,
              }}
            >
              <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
            </svg>
          </span>
          <div>
            <b
              style={{
                fontSize: '13.5px',
                fontWeight: 600,
                display: 'block',
                lineHeight: 1.4,
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
                color: 'var(--v2-text-primary)',
              }}
            >
              {ghost.t}
            </b>
            <span
              className="lv-gh-tag"
              style={{
                fontSize: '12px',
                color: '#A18B6B',
                marginTop: '3px',
                display: 'block',
                lineHeight: 1.4,
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              }}
            >
              {ghost.s}
            </span>
            <span
              className="lv-gh-tag"
              style={{
                fontSize: '12px',
                color: '#A18B6B',
                marginTop: '3px',
                display: 'block',
                lineHeight: 1.4,
                fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
              }}
            >
              {ghost.tag}
            </span>
          </div>
        </div>
      )}

      {/* Legend: .lv-legend */}
      <div
        className="lv-legend"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '16px',
          marginTop: '20px',
          paddingTop: '15px',
          borderTop: '1px solid var(--v2-border)',
          fontSize: '12px',
          color: 'var(--v2-text-secondary)',
          fontFamily: isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif',
        }}
      >
        <span className="lg-k" style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <i className="lg-s" style={{ width: '15px', height: '3px', borderRadius: '3px', background: '#22C58B' }} />
          {t('insight.legend.flowing') || 'flowing'}
        </span>
        <span className="lg-k" style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <i className="lg-s leak" style={{ width: '15px', height: '3px', borderRadius: '3px', background: '#F26B6B' }} />
          {t('insight.legend.leaking') || 'leaking'}
        </span>
        <span className="lg-k" style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <i className="lg-s watch" style={{ width: '15px', height: '0', borderTop: '2.5px dotted #C9CEDC' }} />
          {t('insight.legend.notEnough') || 'not enough to judge'}
        </span>
        <span className="lg-k" style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <i className="lg-s mk" style={{ width: '15px', height: '15px', borderRadius: '50%', background: '#FFB24D' }} />
          {t('insight.legend.tip') || 'something I\'d do'}
        </span>
      </div>

      {/*
        The layout rules the inline styles above cannot express.

        Everything in this component is styled inline, and an inline style
        carries no media query and outranks any stylesheet rule. That is why the
        map had no responsive behaviour at all: there was nowhere to put it. The
        lv- class names were carried over from the original mockup and had no
        CSS behind them anywhere in the repo — this is the first rule that uses
        them.

        `!important` is doing real work here rather than papering over a
        specificity fight: the declarations it overrides are inline, and inline
        is the one origin a normal stylesheet rule cannot beat. Each one below
        overrides a specific inline property, and only inside the phone
        breakpoint — the desktop layout is still entirely the inline styles, so
        nothing above 700px changes.
      */}
      <style jsx global>{`
        @keyframes lvFlow {
          from { left: -8px; }
          to { left: 100%; }
        }
        /* The same travel, rotated, for the vertical connectors below. */
        @keyframes lvFlowV {
          from { top: -8px; }
          to { top: 100%; }
        }
        @keyframes mkPop {
          from {
            transform: scale(0.4);
            opacity: 0;
          }
        }

        .lv-flow {
          display: flex;
          align-items: stretch;
        }

        /* The flow scrolls inside its own box rather than pushing the page
           sideways — the shape the journey timeline already uses. */
        .lv-scroll {
          overflow-x: auto;
          padding-top: 11px;
          margin-top: -11px;
          scrollbar-width: thin;
        }

        /* ── Phone: the funnel turns vertical ──────────────────────────────
           A horizontal scroll would work here too, but it hides stations
           off-screen, and a funnel read one station at a time is no longer a
           funnel — the whole point is seeing where the drop happens. Stacked,
           every station and every connector is on screen at once, and each one
           is a full-width row instead of a 118px target. */
        @media (max-width: 700px) {
          .lv-scroll {
            overflow: visible;
          }

          .lv-flow {
            flex-direction: column;
          }

          /* Grid, not flex, so the icon can span both text rows without a
             wrapper element: the value and the label are siblings in the
             markup and this keeps them that way. */
          .lv-st {
            width: 100% !important;
            display: grid !important;
            grid-template-columns: auto 1fr;
            grid-template-areas: "ic n" "ic lb";
            column-gap: 13px;
            align-items: center;
            text-align: start !important;
            padding: 12px 15px !important;
          }
          .lv-ic {
            grid-area: ic;
            margin: 0 !important;
          }
          .lv-n {
            grid-area: n;
            font-size: 21px !important;
          }
          .lv-lb {
            grid-area: lb;
            margin-top: 0 !important;
          }

          /* The connector: a short vertical segment, indented so it lands
             under the centre of the icon above it — 15px of station padding
             plus half of a 34px icon is 32px, and the line is 3px wide. */
          .lv-gap {
            flex: 0 0 auto !important;
            min-width: 0 !important;
            min-height: 42px;
            flex-direction: row !important;
            justify-content: flex-start !important;
            gap: 14px !important;
            padding: 2px 0 !important;
            padding-inline-start: 30px !important;
          }
          .lv-track {
            width: 3px !important;
            height: auto !important;
            align-self: stretch;
            flex: 0 0 auto;
            /* Visible, not hidden: a 3px-wide box would clip an 8px dot to a
               sliver. Letting it overshoot the ends by its own width reads as
               the dot arriving from the station above and leaving for the one
               below, which is what it means. */
            overflow: visible !important;
          }
          /* The dotted states draw their line on the inline edge, not the top. */
          .lv-gap.watch .lv-track,
          .lv-gap.off .lv-track {
            width: 0 !important;
            border-top: none !important;
            border-inline-start: 2.5px dotted #C9CEDC;
          }
          .lv-gap.off .lv-track {
            border-inline-start-color: #E0E3EC;
          }

          /* Dots travel down the line rather than along it. Only the animation
             NAME is forced. top is deliberately untouched, because an
             animated property already outranks the inline value, and an
             !important top would outrank the animation and freeze the dot. */
          .lv-track > i {
            left: 50% !important;
            margin-inline-start: -4px;
            animation-name: lvFlowV !important;
          }

          .lv-gap-lb {
            text-align: start !important;
            flex: 1;
            min-width: 0;
          }

          /*
           * The tip badge on a CONNECTOR lines up with the ones on the cards.
           *
           * It used to join the row as a flex item, so where it landed came
           * from the width of the line and the label beside it — a few pixels
           * off the station badges above and below it, which are inset from
           * the card edge. Three numbers down one column, none of them in a
           * column.
           *
           * The same inline inset as a station badge puts all of them on one
           * line: the connector row stretches to the same width as the cards,
           * so one offset from the inline end is the same offset for both.
           */
          .lv-gap { position: relative; }
          .lv-gap > .lv-mk {
            position: absolute !important;
            top: 50% !important;
            transform: translateY(-50%) !important;
            inset-inline-start: auto !important;
            inset-inline-end: 7px !important;
          }

          /*
           * A STATION's badge comes inside the card.
           *
           * It hangs 9px past the corner by design, which reads as a marker
           * when every station has air around it. Stacked on a phone the
           * cards are 12px apart, so a 23px badge overhanging 9px lands on
           * the border of the card above or below and the column looks
           * broken rather than annotated.
           *
           * Logical inset, so it keeps the corner the inline style chose:
           * the end edge is the right in English and the left in Hebrew.
           * Marked important because the inline style sets a physical left or
           * right, and the start edge is cleared so the two cannot both
           * apply. (No backticks in here: this whole stylesheet is one
           * template literal, and one would end it.)
           */
          .lv-st > .lv-mk {
            top: 7px !important;
            inset-inline-start: auto !important;
            inset-inline-end: 7px !important;
          }
        }
      `}</style>
    </div>
  );
}

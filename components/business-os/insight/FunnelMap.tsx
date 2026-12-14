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
  /*
   * The journey card (2026-12 redesign). All optional, so a caller that sends
   * none of them gets a plain card with its number and label.
   */
  /** Position in the journey, shown in the coloured square. Defaults to its index + 1. */
  step?: string;
  /** Which period the number covers: "now", "last 30 days". Never left implicit. */
  window?: string;
  /** The issue in words ("6 waiting over two weeks"), or a calm fact. */
  chip?: string;
  /** Something here needs the owner: the "needs you" flag and an orange edge. */
  issue?: boolean;
}

export interface FunnelGap {
  k: string;       // Gap identifier (e.g., 'g1', 'g2', 'g3')
  state: 'ok' | 'leak' | 'watch' | 'off';
  lb?: string;     // Optional label (e.g., "I handle these now")
  /**
   * People standing between the two stations, as a pressable marker.
   *
   * Replaces the "N dropped off" connector: these people have not left, they
   * are still in the stage before it. `initials` draws the avatar group;
   * `issue` is false once the owner has written to all of them.
   */
  marker?: { n: number; label: string; aria: string; initials: string[]; issue: boolean };
}

/** The two-month line under the stations: one sentence and a bar whose parts sum. */
export interface FunnelSummary {
  /** The bold half: "In the last two months 9 people contacted you." */
  lead: string;
  /** The rest: "3 became clients, 6 haven't booked a meeting yet." */
  rest?: string;
  /** Small notes on the far side ("3 went straight to client"). */
  notes: string[];
  segments: { n: number; label: string; tone: 'good' | 'info' | 'warn' | 'muted' }[];
  aria: string;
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
  /** Card heading. Omitted: no header row. */
  title?: string;
  subtitle?: string;
  /** "3 things are waiting for you". Omitted when nothing is. */
  pill?: string;
  summary?: FunnelSummary;
}

// ===========================
// Component: the customer journey (2026-12 redesign of .lv-map)
// ===========================

/**
 * Stage cards in a row (a column on a phone), arrows between them, and a
 * marker where people are waiting between two stages.
 *
 * What changed from the old map, and why:
 *   · Connectors are arrows. They opened nothing on most clicks and their
 *     "N dropped off" label counted people who had not left. A gap is only
 *     pressable when it carries a `marker` (people) or a label (the fallback
 *     funnel's verdicts, kept as they were).
 *   · Every card says which period its number covers (`window`) and names
 *     the issue in words (`chip`). No legend: nothing here is colour-coded
 *     without saying so.
 *   · Tip badges only when the caller passes tips; the journey card does not.
 */
const TONE_FILL: Record<FunnelSummary['segments'][number]['tone'], string> = {
  good: 'var(--v2-success)',
  info: '#4F8FE8',
  warn: '#F08A3C',
  muted: 'var(--v2-text-muted)',
};

export function FunnelMap({
  stations,
  gaps,
  tips = [],
  selectedKey,
  onSelectNode,
  ghost,
  title,
  subtitle,
  pill,
  summary,
}: FunnelMapProps) {
  const { isRTL, t } = useLanguage();
  const font = isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif';

  const getTipBadge = (key: string) => tips.find((tip) => tip.at === key) ?? null;
  const badge = (key: string) => {
    const tip = getTipBadge(key);
    if (!tip) return null;
    return (
      <span
        className="lv-mk"
        title={tip.label}
        aria-label={tip.label}
        style={{
          position: 'absolute',
          top: '-9px',
          insetInlineStart: '-9px',
          width: '23px',
          height: '23px',
          borderRadius: '50%',
          background: '#FFB24D',
          color: '#5A3A05',
          fontSize: '12px',
          fontWeight: 700,
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <TipGlyph n={tip.n} total={tips.length} size={23} />
      </span>
    );
  };

  /* The arrow points along the reading direction; the stack turns it down. */
  const arrow = (
    <svg className={`jm-arrow ${isRTL ? 'rtl' : ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={isRTL ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
    </svg>
  );

  return (
    <div
      className="lv-map"
      style={{
        direction: isRTL ? 'rtl' : 'ltr',
        background: 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        borderRadius: '18px',
        padding: '22px 20px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '18px',
        fontFamily: font,
      }}
    >
      {(title || pill) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
            {title && (
              <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 600, color: 'var(--v2-text-primary)' }}>{title}</h2>
            )}
            {subtitle && (
              <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--v2-text-secondary)' }}>{subtitle}</p>
            )}
          </div>
          {pill && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '13.5px',
                fontWeight: 600,
                color: '#F5A35C',
                background: 'rgba(240,138,60,0.12)',
                border: '1px solid rgba(240,138,60,0.35)',
                padding: '5px 12px',
                borderRadius: '999px',
              }}
            >
              <span aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#F08A3C' }} />
              {pill}
            </span>
          )}
        </div>
      )}

      {summary && (
        <div
          className="jm-summary"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            padding: '14px 16px',
            background: 'var(--v2-bg)',
            border: '1px solid var(--v2-border)',
            borderRadius: '12px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '8px', fontSize: '14px', color: 'var(--v2-text-primary)' }}>
            <span>
              <strong>{summary.lead}</strong>
              {summary.rest ? ` ${summary.rest}` : ''}
            </span>
            {summary.notes.length > 0 && (
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '12px', color: 'var(--v2-text-muted)' }}>
                {summary.notes.map(note => (
                  <span key={note}>{note}</span>
                ))}
              </span>
            )}
          </div>
          {summary.segments.some(seg => seg.n > 0) && (
            <>
              <div
                role="img"
                aria-label={summary.aria}
                style={{ display: 'flex', height: '14px', borderRadius: '7px', overflow: 'hidden', gap: '3px' }}
              >
                {summary.segments
                  .filter(seg => seg.n > 0)
                  .map(seg => (
                    <div key={seg.label} style={{ flex: `${seg.n} 1 0`, background: TONE_FILL[seg.tone] }} />
                  ))}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '12px', color: 'var(--v2-text-secondary)' }}>
                {summary.segments
                  .filter(seg => seg.n > 0)
                  .map(seg => (
                    <span key={seg.label} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <span aria-hidden="true" style={{ width: '10px', height: '10px', borderRadius: '3px', background: TONE_FILL[seg.tone] }} />
                      {seg.label}
                    </span>
                  ))}
              </div>
            </>
          )}
        </div>
      )}

      <div className="lv-scroll">
        <div className="lv-flow">
          {stations.map((station, index) => {
            const on = selectedKey === station.k;
            const gap = index < gaps.length && index < stations.length - 1 ? gaps[index] : null;
            const gapPressable = !!gap && (!!gap.marker || !!gap.lb);
            return (
              <div key={station.k} style={{ display: 'contents' }}>
                <button
                  type="button"
                  className={`lv-st jm-st ${station.off ? 'off' : ''} ${on ? 'on' : ''}`}
                  onClick={() => onSelectNode?.(station.k)}
                  aria-pressed={on}
                  style={{
                    position: 'relative',
                    flex: '1 1 0',
                    minWidth: '150px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: '8px',
                    padding: '18px 16px 14px',
                    borderRadius: '14px',
                    cursor: 'pointer',
                    textAlign: 'start',
                    fontFamily: 'inherit',
                    color: 'inherit',
                    background: station.off
                      ? 'repeating-linear-gradient(135deg, var(--v2-bg) 0 7px, var(--v2-surface-hover) 7px 8px)'
                      : on
                        ? 'var(--v2-surface-hover)'
                        : 'var(--v2-bg)',
                    borderWidth: on ? '2px' : station.issue ? '1.5px' : '1px',
                    borderStyle: station.off ? 'dashed' : 'solid',
                    borderColor: on ? '#F08A3C' : station.issue ? 'rgba(240,138,60,0.55)' : 'var(--v2-border)',
                    boxShadow: on ? '0 0 0 4px rgba(240,138,60,0.12)' : 'none',
                  }}
                >
                  {station.issue && (
                    <span
                      className="jm-flag"
                      style={{
                        position: 'absolute',
                        top: '-11px',
                        insetInlineStart: '12px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: '#1B1206',
                        background: '#F5A35C',
                        padding: '2px 8px',
                        borderRadius: '999px',
                      }}
                    >
                      <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3 2 20h20L12 3z" />
                        <path d="M12 10v4" />
                      </svg>
                      {t('jcard.flag.needsYou')}
                    </span>
                  )}
                  <span className="jm-head" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span
                      aria-hidden="true"
                      className="lv-ic"
                      style={{
                        width: '26px',
                        height: '26px',
                        borderRadius: '8px',
                        display: 'grid',
                        placeItems: 'center',
                        fontSize: '13px',
                        fontWeight: 700,
                        color: '#fff',
                        background: station.off ? 'var(--v2-border)' : station.color || '#E58A3E',
                        flexShrink: 0,
                      }}
                    >
                      {station.step ?? String(index + 1)}
                    </span>
                    <span className="lv-lb" style={{ fontSize: '15px', fontWeight: 600, color: 'var(--v2-text-primary)' }}>
                      {station.lb}
                    </span>
                  </span>
                  <span className="jm-figure" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span
                      className="lv-n"
                      style={{
                        fontSize: '36px',
                        fontWeight: 700,
                        lineHeight: 1,
                        fontVariantNumeric: 'tabular-nums',
                        color: station.off || station.n === '0' ? 'var(--v2-text-muted)' : 'var(--v2-text-primary)',
                      }}
                    >
                      {station.n}
                    </span>
                    {station.window && (
                      <span style={{ fontSize: '12px', color: 'var(--v2-text-muted)' }}>{station.window}</span>
                    )}
                  </span>
                  {station.sub && (
                    <span className="jm-sub" style={{ fontSize: '12px', color: 'var(--v2-text-muted)', lineHeight: 1.3 }}>
                      <bdi>{station.sub}</bdi>
                    </span>
                  )}
                  {station.chip && (
                    <span
                      className="jm-chip"
                      style={{
                        fontSize: '13px',
                        fontWeight: 600,
                        padding: '4px 10px',
                        borderRadius: '8px',
                        color: station.issue ? '#F5A35C' : 'var(--v2-text-secondary)',
                        background: station.issue ? 'rgba(240,138,60,0.14)' : 'var(--v2-surface-hover)',
                      }}
                    >
                      <bdi>{station.chip}</bdi>
                    </span>
                  )}
                  {badge(station.k)}
                </button>

                {gap && !gap.marker && !gapPressable && (
                  <span className="jm-gap" aria-hidden="true">
                    {arrow}
                  </span>
                )}

                {gap && !gap.marker && gapPressable && (
                  /* The fallback funnel's verdict label, pressable as before. */
                  <button
                    type="button"
                    className={`jm-gap jm-gap-lb ${selectedKey === gap.k ? 'on' : ''}`}
                    onClick={() => onSelectNode?.(gap.k)}
                    aria-pressed={selectedKey === gap.k}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    {arrow}
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        lineHeight: 1.25,
                        color: gap.state === 'leak' ? 'var(--v2-error)' : 'var(--v2-text-secondary)',
                        textDecoration: selectedKey === gap.k ? 'underline' : 'none',
                      }}
                    >
                      {gap.lb}
                    </span>
                    {badge(gap.k)}
                  </button>
                )}

                {gap && gap.marker && (
                  <span className="jm-gap jm-gap-marker">
                    <span className="jm-gap-arrow" aria-hidden="true">{arrow}</span>
                    <span className="jm-gap-dash" aria-hidden="true" />
                    <button
                      type="button"
                      className={`jm-marker ${selectedKey === gap.k ? 'on' : ''}`}
                      onClick={() => onSelectNode?.(gap.k)}
                      aria-pressed={selectedKey === gap.k}
                      aria-label={gap.marker.aria}
                      style={{
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        borderRadius: '14px',
                        background:
                          selectedKey === gap.k
                            ? 'rgba(240,138,60,0.18)'
                            : gap.marker.issue
                              ? 'rgba(240,138,60,0.08)'
                              : 'transparent',
                        borderWidth: selectedKey === gap.k ? '2px' : '1px',
                        borderStyle: 'solid',
                        borderColor:
                          selectedKey === gap.k
                            ? '#F08A3C'
                            : gap.marker.issue
                              ? 'rgba(240,138,60,0.3)'
                              : 'var(--v2-border)',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center' }} aria-hidden="true">
                        {gap.marker.initials.slice(0, 3).map((initial, i) => (
                          <span
                            key={i}
                            style={{
                              width: '26px',
                              height: '26px',
                              borderRadius: '50%',
                              display: 'grid',
                              placeItems: 'center',
                              background: gap.marker!.issue ? ['#F5A35C', '#E88A55', '#E0735A'][i] : 'var(--v2-text-muted)',
                              border: '2px solid var(--v2-surface)',
                              marginInlineStart: i === 0 ? 0 : '-8px',
                              color: '#fff',
                              fontSize: '11px',
                              fontWeight: 700,
                            }}
                          >
                            {initial}
                          </span>
                        ))}
                        {gap.marker.n > 3 && (
                          <span
                            style={{
                              marginInlineStart: '-8px',
                              height: '26px',
                              minWidth: '26px',
                              padding: '0 5px',
                              boxSizing: 'border-box',
                              borderRadius: '13px',
                              display: 'grid',
                              placeItems: 'center',
                              background: 'var(--v2-surface-hover)',
                              border: '2px solid var(--v2-surface)',
                              color: gap.marker.issue ? '#F5A35C' : 'var(--v2-text-secondary)',
                              fontSize: '11px',
                              fontWeight: 700,
                            }}
                          >
                            +{gap.marker.n - 3}
                          </span>
                        )}
                      </span>
                      <span
                        style={{
                          fontSize: '12.5px',
                          fontWeight: 600,
                          lineHeight: 1.3,
                          color: gap.marker.issue ? '#F5A35C' : 'var(--v2-text-secondary)',
                        }}
                      >
                        {gap.marker.label}
                      </span>
                    </button>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Ghost projection: kept for any caller that still passes one. The
          dashboard no longer does: its "about 40 people a week" figure had no
          source behind it. */}
      {ghost && (
        <div
          className="lv-ghost"
          style={{
            border: '1.5px dashed rgba(245, 158, 11, 0.35)',
            background: 'rgba(245, 158, 11, 0.08)',
            borderRadius: '13px',
            padding: '12px 14px',
            color: 'var(--v2-text-primary)',
            fontSize: '13.5px',
          }}
        >
          <b style={{ display: 'block' }}>{ghost.t}</b>
          <span style={{ display: 'block', color: 'var(--v2-text-secondary)', fontSize: '12px' }}>{ghost.s}</span>
          <span style={{ display: 'block', color: 'var(--v2-text-secondary)', fontSize: '12px' }}>{ghost.tag}</span>
        </div>
      )}

      <style jsx global>{`
        .lv-flow {
          display: flex;
          align-items: stretch;
          gap: 6px;
        }
        /* Room for the "needs you" flag, which sits above its card. */
        .lv-scroll {
          overflow-x: auto;
          padding-top: 12px;
          scrollbar-width: thin;
        }
        .jm-gap {
          flex: 0 0 auto;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 4px;
          color: var(--v2-text-muted);
          position: relative;
        }
        .jm-arrow {
          width: 20px;
          height: 20px;
          fill: none;
          stroke: currentColor;
          stroke-width: 2;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .jm-gap-marker {
          width: 132px;
        }
        .jm-gap-dash {
          width: 0;
          height: 14px;
          border-inline-start: 2px dashed rgba(240, 138, 60, 0.7);
        }
        .jm-marker {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          width: 124px;
          padding: 8px 6px;
          text-align: center;
        }

        /* Phone: the journey turns vertical, every stage on screen at once. */
        @media (max-width: 700px) {
          .lv-scroll {
            overflow: visible;
          }
          .lv-flow {
            flex-direction: column;
            gap: 0;
          }
          .jm-st {
            min-width: 0 !important;
            width: 100%;
            display: grid !important;
            grid-template-columns: auto 1fr auto;
            grid-template-areas: "head head figure" "chip chip figure" "sub sub figure";
            align-items: center;
            column-gap: 12px;
            row-gap: 4px !important;
            padding: 12px !important;
            min-height: 76px;
          }
          .jm-st .jm-head { grid-area: head; }
          .jm-st .jm-chip { grid-area: chip; justify-self: start; font-size: 12px !important; }
          .jm-st .jm-figure { grid-area: figure; align-items: center; }
          .jm-st .lv-n { font-size: 30px !important; }
          /* The phone mockup carries no flag: the orange edge and the chip say it. */
          .jm-st .jm-flag { display: none !important; }
          .jm-st .jm-sub { grid-area: sub; }
          .jm-gap {
            flex-direction: row;
            justify-content: center;
            min-height: 18px;
          }
          /* The arrow points along the reading direction; a quarter turn
             points it down the stack (the RTL chevron turns the other way). */
          .jm-arrow {
            transform: rotate(90deg);
            width: 16px;
            height: 16px;
          }
          .jm-arrow.rtl {
            transform: rotate(-90deg);
          }
          .jm-gap-marker {
            width: 100%;
            justify-content: flex-start;
            gap: 10px;
            padding: 4px 0;
          }
          .jm-gap-arrow {
            flex: 0 0 52px;
            display: flex;
            justify-content: center;
          }
          .jm-gap-dash {
            width: 14px;
            height: 0;
            border-inline-start: none;
            border-top: 2px dashed rgba(240, 138, 60, 0.7);
          }
          .jm-marker {
            flex: 1;
            flex-direction: row;
            width: auto;
            min-height: 44px;
            padding: 6px 12px;
            text-align: start;
            gap: 10px;
          }
        }
      `}</style>
    </div>
  );
}

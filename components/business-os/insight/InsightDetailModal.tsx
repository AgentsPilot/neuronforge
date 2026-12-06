'use client';

import { useState } from 'react';
import { X, AlertTriangle, TrendingUp, DollarSign, Clock, Zap, ChevronRight, Sparkles } from 'lucide-react';
import { useLanguage } from '@/lib/business-os/LanguageContext';

// ===========================
// Types
// ===========================

/**
 * One line of projection copy as the API sends it.
 *
 * Mirrors `ProjectionLine` in lib/business-os/insight/projection/ImpactProjector.
 * The server cannot know the interface language, so it names a dictionary key
 * and the numbers that fill it; `text` is the English rendering, kept as the
 * fallback. Without this the panel printed the server's English under a
 * translated heading.
 */
export interface ProjectionLine {
  text: string;
  key?: string;
  params?: Record<string, string | number>;
}

export interface InsightProjection {
  doNothing: {
    summary: string;
    details: string;
    summaryLine?: ProjectionLine;
    detailsLine?: ProjectionLine;
    projectedLoss?: number;
    projectedEffort?: string;
  };
  letMeHandleIt: {
    summary: string;
    details: string;
    summaryLine?: ProjectionLine;
    detailsLine?: ProjectionLine;
    projectedOutcome: {
      cashRecovered?: number;
      timeSaved?: number;
      leadsContacted?: number;
      remindersSet?: number;
    };
  };
  confidence: 'low' | 'medium' | 'high';
  basis: string;
  /** Translatable form of `basis`. See INV-4 in ImpactProjector. */
  basisLine?: ProjectionLine;
}

export interface InsightProcess {
  id: string;
  name: string;
  description: string;
  parameters: Array<{
    id: string;
    label: string;
    type: string;
    default: unknown;
    options?: Array<{ value: string; label: string }>;
  }>;
  eligibleForAutomation: boolean;
  estimatedTimeSaved: number;
}

export interface InsightData {
  id: string;
  detector_id: string;
  title: string;
  description: string;
  recommendation?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  status: 'new' | 'viewed' | 'snoozed' | 'dismissed' | 'acted' | 'automated' | 'resolved';
  current_value?: number;
  baseline_value?: number;
  percent_change?: number;
  affected_count: number;
  estimated_impact_usd?: number;
  impact_direction?: 'loss' | 'opportunity' | 'savings';
  paired_process_id?: string;
  /**
   * What became of the work this insight queued, if any was.
   *
   * Counted from `insight_actions` by the list route. Absent when the owner
   * never pressed anything — which is itself the answer a closed card needs,
   * and is not the same as "sent nothing": `skipped` rows exist and are
   * counted separately, because a queued message that never left is the fact
   * most worth saying out loud.
   */
  outcome?: {
    sent: number;
    skipped: number;
    failed: number;
    pending: number;
    lastSentAt: string | null;
  };
  eligible_for_automation: boolean;
  process_parameters?: Record<string, unknown>;
  priority_score: number;
  surface_count: number;
  detected_at: string;
  created_at: string;
  updated_at: string;
}

interface InsightDetailModalProps {
  insight: InsightData;
  projection?: InsightProjection;
  process?: InsightProcess | null;
  isOpen: boolean;
  onClose: () => void;
  onAction: (action: 'run' | 'automate' | 'snooze' | 'dismiss', params?: Record<string, unknown>) => Promise<void>;
  loading?: boolean;
}

// ===========================
// Severity Styles
// ===========================

const SEVERITY_STYLES = {
  low: {
    bg: 'rgba(107, 114, 128, 0.1)',
    color: '#6B7280',
    label: 'Low Priority',
  },
  medium: {
    bg: 'rgba(245, 158, 11, 0.1)',
    color: '#F59E0B',
    label: 'Medium Priority',
  },
  high: {
    bg: 'rgba(239, 68, 68, 0.1)',
    color: '#EF4444',
    label: 'High Priority',
  },
  critical: {
    bg: 'rgba(220, 38, 38, 0.15)',
    color: '#DC2626',
    label: 'Critical',
  },
};

// ===========================
// Component
// ===========================

export function InsightDetailModal({
  insight,
  projection,
  process,
  isOpen,
  onClose,
  onAction,
  loading = false,
}: InsightDetailModalProps) {
  const { t, isRTL, formatCurrency } = useLanguage();
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  /*
   * INV-4: no owner-facing string reaches an owner in the wrong language.
   *
   * This modal declared `summaryLine`, `detailsLine` and their siblings on its
   * own projection type and then rendered the raw English strings beside them,
   * so five server-assembled sentences reached a Hebrew owner untranslated
   * under an otherwise translated card. `InsightAdvisorCard` has had the
   * correct helper for some time; this file never got it.
   *
   * The fallback chain terminates in localised copy where a key resolves, and
   * in the server's English only where no key was supplied at all, which is
   * the same order the card uses.
   */
  const renderProjectionLine = (
    line: ProjectionLine | undefined,
    fallback: string | undefined
  ): string => {
    if (line?.key) {
      const translated = t(line.key, line.params);
      if (translated && translated !== line.key) return translated;
    }
    return line?.text || fallback || '';
  };

  if (!isOpen) return null;

  const severityStyle = SEVERITY_STYLES[insight.severity];

  const handleAction = async (action: 'run' | 'automate' | 'snooze' | 'dismiss') => {
    setActionLoading(action);
    try {
      await onAction(action);
      if (action === 'run' || action === 'dismiss') {
        onClose();
      }
    } finally {
      setActionLoading(null);
    }
  };

  const formatMinutes = (minutes: number) => {
    if (minutes >= 60) {
      const hours = Math.floor(minutes / 60);
      const mins = minutes % 60;
      return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }
    return `${minutes}m`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="bg-[var(--v2-surface)] border border-[var(--v2-border)] w-full max-w-lg max-h-[90dvh] overflow-y-auto"
        style={{ borderRadius: '20px', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)' }}
        onClick={(e) => e.stopPropagation()}
        dir={isRTL ? 'rtl' : 'ltr'}
      >
        {/* Header */}
        <div className="sticky top-0 bg-[var(--v2-surface)] border-b border-[var(--v2-border)] p-4 flex items-start justify-between">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-2">
              <span
                className="px-2 py-0.5 text-xs font-semibold rounded-full"
                style={{ background: severityStyle.bg, color: severityStyle.color }}
              >
                {severityStyle.label}
              </span>
              <span className="text-xs text-[var(--v2-text-muted)] capitalize">
                {insight.category.replace('_', ' ')}
              </span>
            </div>
            <h2
              className="text-lg font-semibold text-[var(--v2-text-primary)]"
              style={{ fontFamily: '"Space Grotesk", system-ui, sans-serif' }}
            >
              {insight.title}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-[var(--v2-bg)] text-[var(--v2-text-muted)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4">
          {/* Description */}
          <p className="text-sm text-[var(--v2-text-secondary)] leading-relaxed">
            {insight.description}
          </p>

          {/* Impact Stats */}
          {(insight.estimated_impact_usd || insight.affected_count > 0) && (
            <div className="grid grid-cols-2 gap-3">
              {insight.estimated_impact_usd && (
                <div
                  className="bg-[var(--v2-bg)] border border-[var(--v2-border)] p-3"
                  style={{ borderRadius: '12px' }}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <DollarSign className="w-4 h-4 text-[#22C58B]" />
                    <span className="text-xs text-[var(--v2-text-muted)]">
                      {insight.impact_direction === 'loss' ? 'Potential Loss' :
                       insight.impact_direction === 'opportunity' ? 'Opportunity' : 'Potential Savings'}
                    </span>
                  </div>
                  <span className="text-lg font-semibold text-[var(--v2-text-primary)]">
                    {formatCurrency(insight.estimated_impact_usd, { showFree: false })}
                  </span>
                </div>
              )}
              {insight.affected_count > 0 && (
                <div
                  className="bg-[var(--v2-bg)] border border-[var(--v2-border)] p-3"
                  style={{ borderRadius: '12px' }}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <AlertTriangle className="w-4 h-4 text-[#F59E0B]" />
                    <span className="text-xs text-[var(--v2-text-muted)]">{t('myday.insight.affected_items')}</span>
                  </div>
                  <span className="text-lg font-semibold text-[var(--v2-text-primary)]">
                    {insight.affected_count}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Before/After Projection */}
          {projection && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--v2-text-primary)]">
                {t('myday.insight.what_next')}
              </h3>

              {/* Do Nothing */}
              <div
                className="bg-[rgba(239,68,68,0.05)] border border-[rgba(239,68,68,0.2)] p-3"
                style={{ borderRadius: '12px' }}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-semibold text-[#EF4444]">
                    {t('myday.insight.do_nothing')}
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--v2-text-primary)]">
                  {renderProjectionLine(
                    projection.doNothing.summaryLine,
                    projection.doNothing.summary
                  )}
                </p>
                <p className="text-xs text-[var(--v2-text-muted)] mt-1">
                  {renderProjectionLine(
                    projection.doNothing.detailsLine,
                    projection.doNothing.details
                  )}
                </p>
              </div>

              {/*
                * Let Me Handle It -- only where something actually can.
                *
                * `eligible_for_automation` is false on 42 of the 50 detectors,
                * and it is the same flag the Automate button is gated on below.
                * Shown unconditionally, this offered her a forecast of what the
                * system would do and then gave her no way to accept it.
                */}
              {insight.eligible_for_automation && (
              <div
                className="bg-[rgba(34,197,139,0.05)] border border-[rgba(34,197,139,0.3)] p-3"
                style={{ borderRadius: '12px' }}
              >
                <div className="flex items-center gap-2 mb-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#22C58B]" />
                  <span className="text-xs font-semibold text-[#22C58B]">
                    {t('myday.insight.let_me_handle')}
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--v2-text-primary)]">
                  {renderProjectionLine(
                    projection.letMeHandleIt.summaryLine,
                    projection.letMeHandleIt.summary
                  )}
                </p>
                <p className="text-xs text-[var(--v2-text-muted)] mt-1">
                  {renderProjectionLine(
                    projection.letMeHandleIt.detailsLine,
                    projection.letMeHandleIt.details
                  )}
                </p>

                {/* Projected Outcome */}
                {(projection.letMeHandleIt.projectedOutcome.cashRecovered ||
                  projection.letMeHandleIt.projectedOutcome.timeSaved) && (
                  <div className="flex items-center gap-4 mt-3 pt-3 border-t border-[rgba(34,197,139,0.2)]">
                    {projection.letMeHandleIt.projectedOutcome.cashRecovered && (
                      <div className="flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5 text-[#22C58B]" />
                        <span className="text-xs text-[#22C58B] font-medium">
                          {t('myday.insight.projected_recovery', {
                            amount: formatCurrency(
                              projection.letMeHandleIt.projectedOutcome.cashRecovered,
                              { showFree: false }
                            ),
                          })}
                        </span>
                      </div>
                    )}
                    {projection.letMeHandleIt.projectedOutcome.timeSaved && (
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#22C58B]" />
                        <span className="text-xs text-[#22C58B] font-medium">
                          {t('insight.projection.time_saved', {
                            duration: formatMinutes(
                              projection.letMeHandleIt.projectedOutcome.timeSaved
                            ),
                          })}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}

              {/* Confidence */}
              <p className="text-xs text-[var(--v2-text-muted)] italic">
                {renderProjectionLine(projection.basisLine, projection.basis)}
              </p>
            </div>
          )}

          {/* Recommendation */}
          {insight.recommendation && !projection && (
            <div
              className="bg-[var(--v2-bg)] border border-[var(--v2-border)] p-3"
              style={{ borderRadius: '12px' }}
            >
              <h3 className="text-xs font-semibold text-[var(--v2-text-muted)] mb-2">
                RECOMMENDATION
              </h3>
              <p className="text-sm text-[var(--v2-text-secondary)]">
                {insight.recommendation}
              </p>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="sticky bottom-0 bg-[var(--v2-surface)] border-t border-[var(--v2-border)] p-4">
          <div className="flex flex-col gap-2">
            {/* Primary Action */}
            {insight.paired_process_id && (
              <button
                onClick={() => handleAction('run')}
                disabled={loading || actionLoading !== null}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-white bg-[var(--v2-success)] transition-all hover:opacity-90 disabled:opacity-50"
              >
                {actionLoading === 'run' ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <Zap className="w-4 h-4" />
                    <span>{t('myday.insight.run_now')}</span>
                  </>
                )}
              </button>
            )}

            {/* Secondary Actions */}
            <div className="flex gap-2">
              {insight.eligible_for_automation && (
                <button
                  onClick={() => handleAction('automate')}
                  disabled={loading || actionLoading !== null}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-medium border border-[var(--v2-border)] text-[var(--v2-text-secondary)] hover:bg-[var(--v2-bg)] transition-colors disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{t('myday.insight.automate')}</span>
                </button>
              )}
              <button
                onClick={() => handleAction('snooze')}
                disabled={loading || actionLoading !== null}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-medium border border-[var(--v2-border)] text-[var(--v2-text-muted)] hover:bg-[var(--v2-bg)] transition-colors disabled:opacity-50"
              >
                <Clock className="w-4 h-4" />
                <span>{t('myday.insight.not_now')}</span>
              </button>
              <button
                onClick={() => handleAction('dismiss')}
                disabled={loading || actionLoading !== null}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-medium border border-[var(--v2-border)] text-[var(--v2-text-muted)] hover:bg-[var(--v2-bg)] transition-colors disabled:opacity-50"
              >
                <X className="w-4 h-4" />
                <span>{t('myday.insight.dismiss')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

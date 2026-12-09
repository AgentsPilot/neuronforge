'use client';

/**
 * The one-time question when a kind of advice goes quiet (learning loop
 * Phase B, slice B-5; requirement B1-R6, OB-3, copy 5.3 approved in OB-8).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHEN IT SHOWS
 *
 * Only after a Dismiss or Not now that the SERVER answered with `askQuiet`:
 * that press brought the type's run to 3 and started the spell, stored as
 * unanswered for 30 days. The browser never counts presses.
 *
 * WHAT IT OFFERS
 *
 * Exactly two answers, Not relevant and Not now (OB-3). Closing it without an
 * answer sends nothing: the spell is already stored as unanswered, which
 * behaves as Not now (B1-R6, OB-6). After an answer, the done line for that
 * answer. A failed answer shows its own error line (OB-10: the spell the press
 * already started stays, so the line says it is hidden for 30 days for now)
 * and keeps the two buttons; nothing more is hidden than that spell (B1-R10).
 * `insights.quiet.error` ("still hidden", OB-11) is for B-6's failed Show again.
 *
 * ACCESSIBLE
 *
 * A labelled region; focus moves to it when it opens so a keyboard or screen
 * reader user meets the question where it appears; every control is a button.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import type { QuietAnswer } from '@/hooks/useInsights';

type Phase = 'asking' | 'saving' | 'done_not_now' | 'done_not_relevant' | 'error';

export interface QuietQuestionProps {
  /** The owner's insight whose press started the spell; the server reads the type from it. */
  insightId: string;
  /** Save the answer; false when it did not save. */
  onAnswer: (insightId: string, answer: QuietAnswer) => Promise<boolean>;
  /** Close the question. Sends nothing. */
  onClose: () => void;
}

export function QuietQuestion({ insightId, onAnswer, onClose }: QuietQuestionProps) {
  const { t, isRTL } = useLanguage();
  const [phase, setPhase] = useState<Phase>('asking');
  const regionRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  /*
   * Focus the question when it opens. The host mounts it with `key={insightId}`,
   * so a different card's question starts fresh rather than reusing this state.
   */
  useEffect(() => {
    regionRef.current?.focus();
  }, []);

  const answer = useCallback(
    async (choice: QuietAnswer) => {
      setPhase('saving');
      const saved = await onAnswer(insightId, choice);
      if (!saved) {
        setPhase('error');
        return;
      }
      setPhase(choice === 'not_relevant' ? 'done_not_relevant' : 'done_not_now');
      /* The buttons unmount with the answer; keep a keyboard user in the
         question rather than dropping focus to the page body (SA suggestion). */
      regionRef.current?.focus();
    },
    [insightId, onAnswer]
  );

  const done = phase === 'done_not_now' || phase === 'done_not_relevant';
  const saving = phase === 'saving';

  return (
    <div
      ref={regionRef}
      role="region"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-testid="quiet-question"
      style={{
        direction: isRTL ? 'rtl' : 'ltr',
        position: 'relative',
        marginBottom: '14px',
        padding: '12px 14px',
        paddingInlineEnd: '36px',
        borderRadius: '12px',
        background: 'var(--v2-bg)',
        border: '1px solid var(--v2-border)',
        fontSize: '13.5px',
        lineHeight: 1.5,
        color: 'var(--v2-text-primary)',
        outline: 'none',
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t('common.close') || 'Close'}
        style={{
          position: 'absolute',
          top: '8px',
          insetInlineEnd: '8px',
          width: '24px',
          height: '24px',
          border: 'none',
          background: 'transparent',
          color: 'var(--v2-text-muted)',
          cursor: 'pointer',
          fontSize: '16px',
          lineHeight: 1,
        }}
      >
        ×
      </button>

      {/* One row across the card: the words at the start, the two answers at
          the end (owner request 2026-12-09). Wraps under the words on a
          narrow screen. Buttons are the Needs-you card's pair: a solid
          primary and an outlined secondary. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px 20px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <p id={titleId} style={{ fontWeight: 600, margin: 0 }}>
            {t('insights.quiet.prompt.title')}
          </p>
          {done ? (
            <p role="status" style={{ margin: '4px 0 0', color: 'var(--v2-text-secondary)' }}>
              {phase === 'done_not_relevant' ? t('insights.quiet.done.notRelevant') : t('insights.quiet.done.notNow')}
            </p>
          ) : (
            <>
              <p style={{ margin: '4px 0 0', color: 'var(--v2-text-secondary)' }}>
                {t('insights.quiet.prompt.question')}
              </p>
              {phase === 'error' && (
                <p role="alert" style={{ margin: '6px 0 0', color: 'var(--v2-text-secondary)' }}>
                  {t('insights.quiet.answerError')}
                </p>
              )}
            </>
          )}
        </div>

        {!done && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', flexShrink: 0 }}>
            <button
              type="button"
              disabled={saving}
              onClick={() => void answer('not_relevant')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ap-primary-lift transition-all hover:brightness-110 active:scale-[0.97] disabled:opacity-50"
              style={{ background: 'var(--v2-primary)', color: '#fff', border: 'none', cursor: saving ? 'default' : 'pointer' }}
            >
              {t('insights.quiet.answer.notRelevant')}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void answer('not_now')}
              /* Border colour as a class so the hover class can win over it. */
              className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors border border-[var(--v2-border)] hover:border-[var(--v2-text-muted)] disabled:opacity-50"
              style={{
                background: 'transparent',
                color: 'var(--v2-text-secondary)',
                cursor: saving ? 'default' : 'pointer',
              }}
            >
              {t('insights.quiet.answer.notNow')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

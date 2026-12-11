'use client';

/**
 * The hidden advice footer and list, with Show again (learning loop Phase B,
 * slice B-6; requirement B1-R9, B1-R10, copy 5.3 approved in OB-8).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT SHOWS
 *
 * When at least one kind of advice is quiet: "{count} kinds of advice hidden"
 * (one / other) and "Show list". The list ("Hidden advice") names each type,
 * its reason ("Hidden until {date}" in the owner's language and the business
 * clock, or "Hidden: not relevant"), and a Show again button.
 *
 * The name of a type (SA condition 1, WR-12, W-Q7): the static
 * `insight.detector.<id>` label, else the title of her card that started the
 * spell, else the type id made readable. No new copy key.
 *
 * SHOW AGAIN
 *
 * One press. On success: "This kind of advice will show again." and the host
 * reloads, so the row leaves the list and the type's next card can show. On a
 * failure: `insights.quiet.error` ("This kind of advice is still hidden",
 * OB-11: a failed undo changes nothing, so the type stays hidden), and the row
 * stays (B1-R10).
 *
 * Only renders from what the GET reported (`quiet.types`), which is empty
 * while the platform flag is off, so with the flag off it renders nothing.
 *
 * ACCESSIBLE
 *
 * Every control is a button; "Show list" says whether the list is open and
 * which element it controls; the list is a labelled region that takes focus
 * when opened and after a row leaves it; each Show again names its type.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import type { QuietTypeInfo } from '@/hooks/useInsights';
import { quietTypeLabel } from '@/lib/business-os/insight/visible/quietType';

export interface QuietHiddenListProps {
  /** The quiet types the GET reported. */
  types: QuietTypeInfo[];
  /** Show a type again; false when it did not save (nothing changed). */
  onShowAgain: (recommendationType: string) => Promise<boolean>;
}

export function QuietHiddenList({ types, onShowAgain }: QuietHiddenListProps) {
  const { t, isRTL, language, timeZoneOptions } = useLanguage();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const titleId = useId();

  /* Opening the list moves focus into it, so a keyboard user lands on it. */
  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  const showAgain = useCallback(
    async (recommendationType: string) => {
      setPending(recommendationType);
      setFailed(null);
      setUndone(false);
      const saved = await onShowAgain(recommendationType);
      setPending(null);
      if (!saved) {
        setFailed(recommendationType);
        return;
      }
      setUndone(true);
      /* The row is gone after the reload: keep focus in the list, not on the page body. */
      listRef.current?.focus();
    },
    [onShowAgain]
  );

  /*
   * Stay on screen after the last type is shown again, so the done line is
   * read; with nothing hidden and nothing to say, render nothing.
   */
  if (types.length === 0 && !undone) return null;

  const count = types.length;
  const footer = count === 1 ? t('insights.quiet.footer_one') : t('insights.quiet.footer_other', { count });

  /*
   * Keyed on the state alone (SA B-6 suggestion): "not relevant" only for a
   * not-relevant row. A dated state that somehow arrives with no date says
   * nothing rather than claim a reason it does not have; `learnQuiet` never
   * reports that combination as active.
   */
  const reason = (q: QuietTypeInfo): string | null => {
    if (q.state === 'quiet_not_relevant') return t('insights.quiet.row.notRelevant');
    if (!q.hiddenUntil) return null;
    const date = new Date(q.hiddenUntil).toLocaleDateString(
      language || undefined,
      timeZoneOptions({ day: 'numeric', month: 'short', year: 'numeric' })
    );
    return t('insights.quiet.row.until', { date });
  };

  return (
    <div
      data-testid="quiet-hidden-list"
      style={{
        direction: isRTL ? 'rtl' : 'ltr',
        marginTop: '14px',
        paddingTop: '10px',
        borderTop: '1px solid var(--v2-border)',
        fontSize: '12.5px',
        lineHeight: 1.5,
        color: 'var(--v2-text-secondary)',
      }}
    >
      {count > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span>{footer}</span>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((v) => !v)}
            className="text-xs font-semibold text-[var(--v2-text-muted)] hover:text-[var(--v2-text-primary)] transition-colors"
            style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}
          >
            {t('insights.quiet.showList')}
          </button>
        </div>
      )}

      <div
        id={listId}
        ref={listRef}
        role="region"
        aria-labelledby={titleId}
        tabIndex={-1}
        hidden={!open && !undone}
        style={{ marginTop: '8px', outline: 'none' }}
      >
        {/* The heading only over rows: once the last one is shown again, the
            "will show again" line stands alone (owner report 2026-12-09).
            When hidden it stays in the DOM, unseen, as the region's label. */}
        <p
          id={titleId}
          hidden={count === 0}
          style={{ fontWeight: 600, margin: 0, color: 'var(--v2-text-primary)' }}
        >
          {t('insights.quiet.list.title')}
        </p>

        {undone && (
          <p role="status" style={{ margin: '6px 0 0' }}>
            {t('insights.quiet.undone')}
          </p>
        )}

        {count > 0 && (
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0 }}>
            {types.map((q) => {
              const label = quietTypeLabel(q.recommendationType, q.fallbackTitle, t).text;
              const labelId = `${listId}-${q.recommendationType}`;
              const busy = pending === q.recommendationType;
              const reasonText = reason(q);
              return (
                <li
                  key={q.recommendationType}
                  data-testid="quiet-hidden-row"
                  style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '6px 0' }}
                >
                  <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                    <span id={labelId} style={{ display: 'block', color: 'var(--v2-text-primary)', fontWeight: 500 }}>
                      {label}
                    </span>
                    {reasonText !== null && <span style={{ display: 'block' }}>{reasonText}</span>}
                    {failed === q.recommendationType && (
                      <span role="alert" style={{ display: 'block' }}>
                        {t('insights.quiet.error')}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={pending !== null}
                    aria-describedby={labelId}
                    onClick={() => void showAgain(q.recommendationType)}
                    /* Owner request 2026-12-09: the Needs-you outlined
                       secondary, like "לא עכשיו". A filled primary per row
                       shouted louder than the card it sits under. The border
                       colour is a class so the hover class can win. */
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors border border-[var(--v2-border)] hover:border-[var(--v2-text-muted)]"
                    style={{
                      background: 'transparent',
                      color: 'var(--v2-text-secondary)',
                      cursor: pending !== null ? 'default' : 'pointer',
                      opacity: busy ? 0.7 : 1,
                    }}
                  >
                    {t('insights.quiet.row.showAgain')}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

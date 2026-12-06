'use client';

/**
 * The one question nobody had ever asked her.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT EXISTS
 *
 * The advisor has ranked her cards by what she "cares about" since 2026-12-05,
 * reading `business_profiles.pain_points` and `goals`. Those are extraction
 * output: the onboarding audit found four of eleven extracted facts had no
 * question feeding them, all three list fields came back `[]` on every real
 * account measured, and the instruction was to "Be GENEROUS in inference".
 * Live, one of nine accounts carried any pain points at all.
 *
 * So V5 measured the lift applying correctly and changing no order, and the
 * conclusion was that the missing piece was the input. This is the input.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SIX OPTIONS, NOT FOURTEEN
 *
 * `CATEGORIES_FOR_CONCERN` holds fourteen keys that collapse onto seven
 * categories, and the lift is applied BY CATEGORY: `payment_collection`,
 * `late_payments` and `get_paid_faster` all mean `cash_flow`. Offering all
 * three would ask her to choose between synonyms and change nothing whichever
 * she picked. `HELP_PRIORITY_OPTIONS` is one key per category, and it is
 * imported rather than re-listed here so the question and the ranking cannot
 * drift.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT SAYS WHAT IT DOES AND WHAT IT DOES NOT DO
 *
 * The subtitle promises that the answer moves subjects up her list and changes
 * no figure, because that is exactly true: the lift multiplies a ranking score
 * and never touches a number on a card. An owner who suspected it edited her
 * money would be right to distrust everything else on the page.
 *
 * ⚠️ NOTHING IS SAVED UNTIL SHE PRESSES SAVE. A checkbox that writes on change
 * would stamp `help_priorities_confirmed_at` the moment she explored the
 * options, and that timestamp is the platform's only proof that an answer is
 * hers. Exploring is not answering.
 */

import { useCallback, useEffect, useState } from 'react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { HELP_PRIORITY_OPTIONS } from '@/lib/business-os/insight/prioritizer/whatSheCaresAbout';

type State = 'loading' | 'ready' | 'saving' | 'saved' | 'error';

export function HelpPrioritiesSection() {
  const { t } = useLanguage();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [asked, setAsked] = useState(false);
  const [state, setState] = useState<State>('loading');

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const response = await fetch('/api/business-os/help-priorities', { cache: 'no-store' });
        const body = await response.json();
        if (!live) return;
        if (body?.success) {
          setChosen(new Set<string>(body.data?.priorities ?? []));
          setAsked(Boolean(body.data?.asked));
        }
        setState('ready');
      } catch {
        if (live) setState('error');
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const toggle = useCallback((key: string) => {
    setChosen(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    /* A choice made after a save is unsaved again, so the label stops claiming
       it is stored. */
    setState(current => (current === 'saved' ? 'ready' : current));
  }, []);

  const save = useCallback(async () => {
    setState('saving');
    try {
      const response = await fetch('/api/business-os/help-priorities', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        /*
         * The ORDER of the options, not the order she clicked. Nothing reads
         * the order, and a stable array keeps two identical answers identical.
         */
        body: JSON.stringify({
          priorities: HELP_PRIORITY_OPTIONS.filter(key => chosen.has(key)),
        }),
      });
      const body = await response.json();
      if (!body?.success) throw new Error(body?.error ?? 'save failed');
      setAsked(true);
      setState('saved');
    } catch {
      setState('error');
    }
  }, [chosen]);

  if (state === 'loading') return null;

  return (
    <div className="pt-4 border-t border-[var(--v2-border)]">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--v2-text-muted)] mb-1">
        {t('settings.help.title')}
      </p>
      <p className="text-[11px] text-[var(--v2-text-muted)] mb-3">{t('settings.help.subtitle')}</p>

      <div className="flex flex-wrap gap-2">
        {HELP_PRIORITY_OPTIONS.map(key => {
          const on = chosen.has(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => toggle(key)}
              aria-pressed={on}
              className={`px-3 py-1.5 text-xs rounded-full border transition-colors ${
                on
                  ? 'border-[var(--v2-primary)] text-[var(--v2-primary)] bg-[color-mix(in_srgb,var(--v2-primary)_10%,transparent)]'
                  : 'border-[var(--v2-border)] text-[var(--v2-text-secondary)] hover:bg-[var(--v2-bg)]'
              }`}
            >
              {t(`settings.help.${key}`)}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-3 mt-3">
        <button
          type="button"
          onClick={save}
          disabled={state === 'saving'}
          className="px-3 py-1.5 text-xs rounded-lg font-medium bg-[var(--v2-primary)] text-white disabled:opacity-50"
        >
          {t('settings.help.save')}
        </button>

        {/*
          * The three states are different facts and are said differently.
          * "Not answered yet" is not the same as "answered none", which is why
          * the route returns `asked` separately from the list.
          */}
        {state === 'saved' && (
          <span className="text-[11px] text-[var(--v2-text-muted)]">{t('settings.help.saved')}</span>
        )}
        {state === 'ready' && !asked && (
          <span className="text-[11px] text-[var(--v2-text-muted)]">
            {t('settings.help.never_asked')}
          </span>
        )}
        {state === 'ready' && asked && chosen.size === 0 && (
          <span className="text-[11px] text-[var(--v2-text-muted)]">
            {t('settings.help.answered_none')}
          </span>
        )}
      </div>
    </div>
  );
}

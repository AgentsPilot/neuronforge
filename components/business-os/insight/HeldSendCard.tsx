'use client';

/**
 * One client message held for the owner's OK (Learning Loop Phase A slice 7,
 * A2-R4, A2-R5, D-2, D-4, OQ-8).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THE OWNER CAN DO, AND ONLY HERE (D-2)
 *
 *   Send            the message goes out as it is, as hers
 *   Edit and send   her note above the message's fixed copy, then it goes
 *   Don't send      nothing goes; the item closes
 *
 * Each press posts to `/api/business-os/held-sends/[id]` with the row named
 * (`needsYouContext`, SA SR-9), and that route records the reaction after the
 * work (A1-R10): this component never writes one.
 *
 * EXPIRED. Three days with no answer and nothing was sent (D-4). The card says
 * so ("Not sent: you didn't get to it") with no buttons, until the briefing has
 * named it once, at most a day (OQ-8); the gaps route stops listing it then.
 *
 * KEYBOARD AND SCREEN READER. Every control is a real button or a labelled
 * textarea, in reading order; the result line is a polite live region.
 *
 * The facts band comes from `needsYouPresenter` (the one place a gap's fields
 * become a card's words). V2 tokens only.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useId, useState } from 'react';
import { Send, PencilLine, X, Loader2 } from 'lucide-react';
import { needsYouContext } from '@/lib/business-os/gaps/reactionContext';
import type { HeldItemFacts } from '@/lib/business-os/gaps/types';
import type { PresentedCard } from '@/lib/business-os/gaps/needsYouPresenter';

/** The longest note the route accepts (section 2.3). Mirrors `OWNER_NOTE_MAX`. */
const NOTE_MAX = 500;

type HeldAction = 'send' | 'edit_and_send' | 'dont_send';

type HeldState =
  | { kind: 'idle' }
  | { kind: 'editing' }
  | { kind: 'working'; action: HeldAction }
  | { kind: 'done'; message: string }
  /** Nothing to try again, but the owner must READ why (A2-R5, SA CR7-3): stays until dismissed. */
  | { kind: 'closed'; message: string }
  | { kind: 'refused'; message: string };

export interface HeldSendCardProps {
  held: HeldItemFacts;
  /** The presenter's card for this row (facts, kind, figure). */
  card: PresentedCard;
  who: string;
  /** Echoed back on the press so the reaction carries it (A1-R6); a label only. */
  createdBy?: string | null;
  t: (key: string) => string;
  /** The row is finished: clear it and refetch. */
  onSettled: () => void;
}

/** The dictionary's copy, or the English the workplan names when a key is missing. */
function sayWith(t: (key: string) => string) {
  return (key: string, fallback: string) => {
    const value = t(key);
    return value && value !== key ? value : fallback;
  };
}

/** The route's code, in the owner's language. Never the server's English sentence. */
function refusalCopy(code: string | undefined, say: (key: string, fallback: string) => string): string {
  if (code === 'not_open:invoice_paid') {
    return say('held.notOpenAnyMore.invoicePaid', 'Not sent: this invoice was paid in the meantime.');
  }
  if (code === 'not_open:not_due_yet') {
    return say('held.notOpenAnyMore.notDueYet', 'Not sent: this invoice is not late yet, so the reminder waits for its day.');
  }
  if (code === 'not_open:quote_answered') {
    return say('held.notOpenAnyMore.quoteAnswered', 'Not sent: the client already answered this quote.');
  }
  if (code === 'not_open:gone') return say('held.notOpenAnyMore.gone', 'Not sent: this is no longer open.');
  if (code?.startsWith('not_held')) return say('held.noLongerWaiting', 'This message is no longer waiting for you.');
  if (code === 'not_sent') return say('held.notSent', 'The message was not sent. Try again.');
  if (code === 'not_confirmed') {
    return say('held.notConfirmed', 'We could not confirm it was sent. It may have gone: check before sending it again.');
  }
  if (code === 'unreadable') return say('held.unreadable', 'Could not check this just now. Nothing was sent. Try again.');
  return say('gaps.refused.generic', 'That did not work. Try again.');
}

export function HeldSendCard({ held, card, who, createdBy, t, onSettled }: HeldSendCardProps) {
  const say = sayWith(t);
  const [state, setState] = useState<HeldState>({ kind: 'idle' });
  const [note, setNote] = useState('');
  const noteId = useId();
  const statusId = useId();
  const expired = held.state === 'expired';
  const working = state.kind === 'working';

  const press = async (action: HeldAction) => {
    if (working) return;
    const ownerNote = action === 'edit_and_send' ? note.trim() : '';
    if (action === 'edit_and_send' && !ownerNote) return;
    setState({ kind: 'working', action });
    try {
      const response = await fetch(`/api/business-os/held-sends/${held.decisionId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...(ownerNote ? { ownerNote } : {}),
          /* The row this press answers (SR-9). No row action: the held gap's type is its job and sender. */
          ...needsYouContext('held_for_approval', undefined, createdBy),
        }),
      });
      const data = (await response.json().catch(() => null)) as { success?: boolean; code?: string } | null;
      if (response.ok && data?.success) {
        setState({
          kind: 'done',
          message:
            action === 'dont_send'
              ? say('held.done.notSent', 'Not sent.')
              : say('held.done.sent', 'Sent.'),
        });
        onSettled();
        return;
      }
      /*
       * "No longer open", "no longer waiting" and "could not confirm" have
       * settled the row: there is nothing to press again. The reason stays on
       * screen until the owner dismisses it (or the next refresh), so she reads
       * why nothing was sent (A2-R5, SA CR7-3). Anything else may be retried.
       */
      const code = data?.code;
      const settled =
        Boolean(code?.startsWith('not_open') || code?.startsWith('not_held')) || code === 'not_confirmed';
      setState({ kind: settled ? 'closed' : 'refused', message: refusalCopy(code, say) });
    } catch {
      setState({ kind: 'refused', message: say('gaps.refused.generic', 'That did not work. Try again.') });
    }
  };

  return (
    <article
      aria-labelledby={`${statusId}-title`}
      className="rounded-xl overflow-hidden"
      style={{ border: '1px solid var(--v2-border)', background: 'var(--v2-surface)' }}
    >
      <header
        className="px-4 py-2 flex items-center justify-between gap-2"
        style={{ background: 'var(--v2-bg)', borderBottom: '1px solid var(--v2-border)' }}
      >
        <h4 id={`${statusId}-title`} className="text-[12px] font-semibold" style={{ color: 'var(--v2-text-primary)' }}>
          {expired ? say('held.expired', "Not sent: you didn't get to it") : say('held.title', 'Waiting for your OK')}
        </h4>
        <span className="text-[11px]" style={{ color: 'var(--v2-text-muted)' }}>
          {card.how}
        </span>
      </header>

      <div className="px-4 py-3 flex flex-col gap-3">
        <p className="text-[15px] font-semibold" style={{ color: 'var(--v2-text-primary)' }}>
          {card.figure}{' '}
          <span className="font-normal text-[13px]" style={{ color: 'var(--v2-text-secondary)' }}>
            {card.figureOf || who}
          </span>
        </p>

        {card.facts.length > 0 && (
          <dl className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-3 gap-y-1 text-[13px]">
            {card.facts.map(fact => (
              <div key={`${fact.label}:${fact.value}`} className="contents">
                <dt style={{ color: 'var(--v2-text-muted)' }}>{fact.label}</dt>
                <dd style={{ color: 'var(--v2-text-primary)' }}>{fact.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {!expired && state.kind === 'editing' && (
          <div className="flex flex-col gap-1">
            <label htmlFor={noteId} className="text-[12px] font-medium" style={{ color: 'var(--v2-text-secondary)' }}>
              {say('held.noteLabel', 'Add a note above the message')}
            </label>
            <textarea
              id={noteId}
              value={note}
              maxLength={NOTE_MAX}
              rows={3}
              onChange={event => setNote(event.target.value)}
              className="w-full rounded-lg px-3 py-2 text-[13px]"
              style={{ border: '1px solid var(--v2-border)', background: 'var(--v2-bg)', color: 'var(--v2-text-primary)' }}
            />
          </div>
        )}

        {!expired && state.kind !== 'done' && state.kind !== 'closed' && (
          <div className="flex flex-wrap items-center gap-2">
            {held.releasable && state.kind !== 'editing' && (
              <button
                type="button"
                onClick={() => void press('send')}
                disabled={working}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold disabled:opacity-60"
                style={{ background: 'var(--v2-primary)', color: '#fff' }}
              >
                {working && state.action === 'send' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Send className="w-3.5 h-3.5" aria-hidden />}
                {say('held.send', 'Send')}
              </button>
            )}
            {held.editable && (
              <button
                type="button"
                onClick={() => (state.kind === 'editing' ? void press('edit_and_send') : setState({ kind: 'editing' }))}
                disabled={working || (state.kind === 'editing' && !note.trim())}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium disabled:opacity-60"
                style={
                  state.kind === 'editing'
                    ? { background: 'var(--v2-primary)', color: '#fff' }
                    : { border: '1px solid var(--v2-border)', color: 'var(--v2-text-primary)' }
                }
              >
                {working && state.action === 'edit_and_send' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <PencilLine className="w-3.5 h-3.5" aria-hidden />}
                {say('held.editAndSend', 'Edit and send')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void press('dont_send')}
              disabled={working}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium disabled:opacity-60"
              style={{ border: '1px solid var(--v2-border)', color: 'var(--v2-text-secondary)' }}
            >
              {working && state.action === 'dont_send' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <X className="w-3.5 h-3.5" aria-hidden />}
              {say('held.dontSend', "Don't send")}
            </button>
          </div>
        )}

        <p id={statusId} role="status" aria-live="polite" className="text-[12px]" style={{ color: 'var(--v2-text-secondary)' }}>
          {state.kind === 'done' || state.kind === 'refused' || state.kind === 'closed'
            ? state.message
            : expired
              ? ''
              : card.nothingToSend ?? ''}
        </p>

        {state.kind === 'closed' && (
          <div>
            <button
              type="button"
              onClick={onSettled}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium"
              style={{ border: '1px solid var(--v2-border)', color: 'var(--v2-text-primary)' }}
            >
              {say('held.dismiss', 'Got it')}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

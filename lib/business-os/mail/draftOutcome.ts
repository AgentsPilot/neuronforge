/**
 * Did the owner send the agent's draft as it was, or change it first?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS RECORDED
 *
 * The advisor's act stage is paused while a few pilot businesses use the
 * platform, so that how far an agent may go on its own is learned from what
 * owners actually did. "Approved five times without a change" is the evidence
 * that would justify letting a draft go out unprompted, and it cannot be
 * recovered later: the draft is deleted from the mailbox when the reply goes.
 * So it is recorded at the moment of sending, or never.
 *
 * WHY ONLY LETTERS AND DIGITS ARE COMPARED
 *
 * The card's editor turns the draft into blocks and back. A list item comes out
 * as "• item" where the draft said "- item", and line breaks may move. None of
 * that is the owner changing what the client is told. Comparing the words alone
 * keeps a formatting round-trip from being counted as an edit, while any added,
 * removed or reworded text still is.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/mail/draftOutcome
 */

/**
 * `sent_as_drafted`  the words that went are the agent's words
 * `edited`           the owner changed what the client is told
 * `no_draft`         there was no agent draft behind this reply
 * `unknown`          there was a draft, but its text could not be read
 */
export type DraftOutcome = 'sent_as_drafted' | 'edited' | 'no_draft' | 'unknown';

/** The words only: letters and digits in any script, case folded. */
function wordsOf(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * @param hadDraft  whether the reply was sent from an agent draft at all
 * @param draftBody the draft as the agent wrote it, or null when unreadable
 * @param sentBody  the plain text that went to the client
 */
export function draftOutcomeOf(
  hadDraft: boolean,
  draftBody: string | null | undefined,
  sentBody: string
): DraftOutcome {
  if (!hadDraft) return 'no_draft';
  if (!draftBody || !draftBody.trim()) return 'unknown';
  return wordsOf(draftBody) === wordsOf(sentBody) ? 'sent_as_drafted' : 'edited';
}

// lib/email/templates/ownerNote.ts
//
// The owner's own note above a template's fixed copy (Learning Loop Phase A
// slice 7, "Edit and send" on a held message; workplan section 2.3, SA R-4).
//
// ---------------------------------------------------------------------------
// AN ADDITION, NEVER A REPLACEMENT
//
// The chase, the payment reminder and the quote reminder are fixed templates:
// the amount, the due date and the pay link come from the records, in the
// client's language. "Edit" lets the owner say something above that in her own
// words. It never rewrites the figure or the link, so the client can never be
// sent a wrong amount by an edit.
//
// ESCAPED HERE, ONCE. The note is the owner's free text; it goes through the
// one escaper, line breaks become <br>, and nothing else is interpreted. The
// route has already trimmed it and capped it at 500 characters (Zod).
// ---------------------------------------------------------------------------

import { escapeHtml } from '@/lib/email/escapeHtml';

/** The paragraph, or the empty string when there is no note. */
export function ownerNoteHtml(note: string | null | undefined, color: string): string {
  const trimmed = typeof note === 'string' ? note.trim() : '';
  if (!trimmed) return '';
  const body = escapeHtml(trimmed).replace(/\r?\n/g, '<br>');
  return `<p style="margin:0 0 16px;font-size:16px;color:${color};white-space:normal;">${body}</p>`;
}

/**
 * The client's own message, made fit to store and show on a card.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS (ClickUp 1gaepaw148e)
 *
 * The receptionist stores the body it fetched (step6) in
 * `crm_activities.client_message`, so the "Client wrote back" card can show
 * what was actually written instead of an optional model-made quote. A raw
 * body carries more than the client's words: the earlier thread underneath
 * and a signature. This trims those and caps the length, and nothing else.
 * It never rewrites what the client said.
 *
 * GENERIC ON PURPOSE. It runs on the write path for every provider. Gmail
 * already strips the quoted thread at fetch (`strip_quoted_reply`), Outlook
 * does not, and running this twice is harmless. No provider is named here.
 *
 * THE SAFETY RULE, borrowed from the Gmail executor's `stripQuotedThread`:
 * people bottom-post. If cutting at a marker leaves nothing, the original is
 * kept. An over-long card is a smaller failure than an empty one.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/mail/clientMessage
 */

/** The most characters stored. Long enough for a real message, short enough for a card. */
export const CLIENT_MESSAGE_MAX_CHARS = 2000;

/*
 * Where an earlier message starts. Same conventions the Gmail executor knows,
 * plus the Hebrew and Spanish forms of the two header styles, because those
 * are the languages this product's owners and clients write in.
 */
const QUOTE_MARKERS: RegExp[] = [
  /<div[^>]*class=["'][^"']*gmail_quote/i,
  /<blockquote/i,
  /-{2,}\s*(?:original message|הודעה מקורית|mensaje original)\s*-{2,}/i,
  /* The Outlook header block, which arrives as plain text inside the body. */
  /^\s*(?:from|מאת|de):.*$\n^\s*(?:sent|נשלח|enviado(?: el)?|date|fecha):.*$/im,
  /* "On <date>, <who> wrote:" and its Hebrew and Spanish forms. */
  /^\s*on .{0,160}wrote:\s*$/im,
  /* Gmail wraps the Hebrew header in bidi control characters, which `\s` does not match. */
  /^[\s\u200E\u200F\u202A-\u202E]*בתאריך .{0,200}(?:מאת|כתב|כתבה).{0,200}:[\s\u200E\u200F\u202A-\u202E]*$/m,
  /^\s*el .{0,160}escribió:\s*$/im,
  /* A run of lines opening with ">". */
  /(^|\n)(>\s?.*\n){2,}/,
];

/*
 * Where a signature starts. Only unambiguous markers: the RFC 3676 delimiter
 * and the stock mobile footers. A name on its own line is NOT cut, because it
 * cannot be told from the last line of a message.
 */
const SIGNATURE_MARKERS: RegExp[] = [
  /^-- ?$/m,
  /^\s*(?:sent from my \S+|get outlook for \S+|נשלח מה-?\S+ שלי|enviado desde mi \S+).*$/im,
];

function cutAtFirst(text: string, markers: RegExp[]): string {
  let cut = text.length;
  for (const marker of markers) {
    const found = text.search(marker);
    if (found >= 0 && found < cut) cut = found;
  }
  if (cut >= text.length) return text;
  const kept = text.slice(0, cut).trim();
  /* Nothing above the marker: they answered underneath it. Keep it all. */
  return kept.length > 0 ? kept : text;
}

/**
 * The stored form of a client's message, or null when there is nothing to store.
 *
 * Null for a non-string, an empty or whitespace-only body, and an unresolved
 * template reference (`{{full_message.emails.0.body}}`), which is what a plan
 * step can hand over when the fetch returned nothing.
 */
export function cleanClientMessage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;

  let text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) return null;
  if (/^\{\{[^}]*\}\}$/.test(text)) return null;

  text = cutAtFirst(text, QUOTE_MARKERS);
  text = cutAtFirst(text, SIGNATURE_MARKERS);

  /* Trailing spaces off each line, and no more than one blank line in a row. */
  text = text
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!text) return null;

  if (text.length > CLIENT_MESSAGE_MAX_CHARS) {
    const head = text.slice(0, CLIENT_MESSAGE_MAX_CHARS - 1);
    /* At a word boundary where one is near, so the card does not end mid-word. */
    const lastSpace = head.search(/\s\S*$/);
    const trimmed = lastSpace > CLIENT_MESSAGE_MAX_CHARS * 0.8 ? head.slice(0, lastSpace) : head;
    text = `${trimmed.trimEnd()}…`;
  }

  return text;
}

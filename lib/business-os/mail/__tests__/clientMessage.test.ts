/**
 * `cleanClientMessage`: the client's own message, fit to store and show.
 *
 * Pinned (ClickUp 1gaepaw148e): it keeps what the client wrote, verbatim; it
 * drops the quoted earlier thread and an obvious signature; it never empties a
 * bottom-posted reply; it caps the length; and it turns nothing-to-show (empty,
 * whitespace, an unresolved template) into null rather than a blank message.
 */

import { cleanClientMessage, CLIENT_MESSAGE_MAX_CHARS } from '../clientMessage';

describe('cleanClientMessage', () => {
  it('keeps a plain message verbatim, line breaks included', () => {
    const body = 'Hi,\n\nCan I move Tuesday to Thursday?\n\nThanks';
    expect(cleanClientMessage(body)).toBe(body);
  });

  it('normalises CRLF and trims the ends', () => {
    expect(cleanClientMessage('  Hello there\r\nSecond line\r\n  ')).toBe('Hello there\nSecond line');
  });

  it('drops the "On ... wrote:" thread underneath', () => {
    const body = 'Yes, Thursday works.\n\nOn Mon, 8 Dec 2026 at 10:00, Owner <o@x.com> wrote:\n> Shall we move it?\n> Let me know';
    expect(cleanClientMessage(body)).toBe('Yes, Thursday works.');
  });

  it('drops the Outlook header block underneath', () => {
    const body = 'Please send the invoice again.\n\nFrom: Owner <o@x.com>\nSent: Monday, 8 December 2026 10:00\nTo: client@y.com';
    expect(cleanClientMessage(body)).toBe('Please send the invoice again.');
  });

  it('drops the Hebrew Gmail header, bidi marks and all', () => {
    const body = 'אפשר להזיז לחמישי?\n\n‫בתאריך יום ב׳, 8 בדצמ׳ 2026 ב-10:00 מאת Owner <o@x.com>:‬\n> טקסט קודם';
    expect(cleanClientMessage(body)).toBe('אפשר להזיז לחמישי?');
  });

  it('drops the Spanish "escribió:" header', () => {
    const body = 'Sí, el jueves me va bien.\n\nEl lun, 8 dic 2026 a las 10:00, Owner <o@x.com> escribió:\n> ¿Lo movemos?';
    expect(cleanClientMessage(body)).toBe('Sí, el jueves me va bien.');
  });

  it('drops a signature after the standard delimiter and a stock mobile footer', () => {
    expect(cleanClientMessage('See you then.\n-- \nDana Levi\n050-0000000')).toBe('See you then.');
    expect(cleanClientMessage('See you then.\n\nSent from my iPhone')).toBe('See you then.');
  });

  it('keeps a bottom-posted reply rather than returning nothing', () => {
    const body = 'On Mon, 8 Dec 2026, Owner wrote:\n> Shall we move it?\n> Let me know\n\nYes please, Thursday.';
    /* Cutting at the marker leaves nothing above it, so the whole body stays. */
    expect(cleanClientMessage(body)).toBe(body);
  });

  it('collapses runs of blank lines to one', () => {
    expect(cleanClientMessage('First\n\n\n\n\nSecond')).toBe('First\n\nSecond');
  });

  it('caps a long message at the limit, ending with an ellipsis', () => {
    const body = 'word '.repeat(1000);
    const out = cleanClientMessage(body) as string;
    expect(out.length).toBeLessThanOrEqual(CLIENT_MESSAGE_MAX_CHARS);
    expect(out.endsWith('…')).toBe(true);
    /* At a word boundary, not mid-word. */
    expect(out.slice(0, -1).endsWith('word')).toBe(true);
  });

  it('returns null for nothing to show', () => {
    expect(cleanClientMessage(undefined)).toBeNull();
    expect(cleanClientMessage(null)).toBeNull();
    expect(cleanClientMessage(42)).toBeNull();
    expect(cleanClientMessage('')).toBeNull();
    expect(cleanClientMessage('   \n\n  ')).toBeNull();
    expect(cleanClientMessage('{{full_message.emails.0.body}}')).toBeNull();
  });
});

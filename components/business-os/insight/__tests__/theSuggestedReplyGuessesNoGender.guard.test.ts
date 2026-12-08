/**
 * The lines around a suggested reply address the owner without guessing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Seen live on 2026-12-08, on the client-reply card. Under the agent's holding
 * reply the note read "…את אלה תוסיף בעצמך": a masculine "you will add" to an
 * owner whose gender nobody knows, beside "בדוק לפני שליחה" above it. The
 * product does not know who is reading, so the copy it shows must not choose
 * for them. The English line also carried an em dash, which user-facing copy
 * here does not use.
 *
 * And the stray service name. The same card showed "ייעוץ אישי" as a link
 * before the reply's first word. The stored draft had no such text: the
 * "Add a link" menu inserted it at the caret, and a seeded editor the owner had
 * not clicked into put the caret at the very start. `placeCaretIfOutside` is
 * the fix, and the second block below pins that `insertLink` still calls it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as fs from 'fs';
import * as path from 'path';
import { en } from '@/lib/business-os/translations/en';
import { es } from '@/lib/business-os/translations/es';
import { he } from '@/lib/business-os/translations/he';

const KEYS = [
  'gaps.reply.suggested_note',
  'gaps.reply.suggested_label',
  'gaps.reply.draft_note',
  'gaps.reply.placeholder',
  'gaps.card.suggested',
] as const;

type Table = Record<string, string>;
const TABLES: Record<string, Table> = {
  en: en as unknown as Table,
  es: es as unknown as Table,
  he: he as unknown as Table,
};

/* The masculine second-person forms these lines used to carry. */
const HE_MASCULINE = ['תוסיף', 'שתחזור', 'שתאשר', 'בדוק', 'כתוב כאן'];

describe('the suggested-reply copy addresses the owner without a gender', () => {
  it.each(KEYS)('%s exists in every language', key => {
    for (const table of Object.values(TABLES)) {
      expect(typeof table[key]).toBe('string');
      expect(table[key].length).toBeGreaterThan(0);
    }
  });

  it.each(KEYS)('%s uses no masculine imperative or future in Hebrew', key => {
    for (const form of HE_MASCULINE) {
      /* As a WORD, not a substring: the neutral infinitive "לבדוק" contains
         "בדוק", and `\b` does not see Hebrew letters as word characters. */
      const asWord = new RegExp(`(^|[\\s·,.:])${form}`);
      expect(TABLES.he[key]).not.toMatch(asWord);
    }
  });

  it('says the missing facts can be added before sending, in every language', () => {
    expect(TABLES.he['gaps.reply.suggested_note']).toContain('אפשר להוסיף לפני השליחה');
    expect(TABLES.en['gaps.reply.suggested_note']).toContain('add those before sending');
    expect(TABLES.es['gaps.reply.suggested_note']).toContain('antes de enviarla');
  });

  it.each(KEYS)('%s carries no em dash', key => {
    for (const table of Object.values(TABLES)) {
      expect(table[key]).not.toContain('—');
    }
  });
});

describe('a link added to a suggested reply lands where the owner is writing', () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'MailReplyBox.tsx'), 'utf-8');

  it('places a caret at the end when the owner never put one in the editor', () => {
    expect(SOURCE).toContain('function placeCaretIfOutside(');
    /* Called after focus and before the insert, or it changes nothing. */
    const insert = SOURCE.slice(SOURCE.indexOf('const insertLink'));
    const focus = insert.indexOf('node.focus();');
    const place = insert.indexOf('placeCaretIfOutside(node);');
    const write = insert.indexOf("'insertHTML'");
    expect(focus).toBeGreaterThan(-1);
    expect(place).toBeGreaterThan(focus);
    expect(write).toBeGreaterThan(place);
  });

  it('collapses to the end of the last block, not the start', () => {
    const fn = SOURCE.slice(SOURCE.indexOf('function placeCaretIfOutside('));
    expect(fn).toContain('range.collapse(false)');
  });
});

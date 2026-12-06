/**
 * Every label in the catalog carries every language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A GUARD AND NOT A TYPE
 *
 * `Labels` is `{ en: string } & Partial<Record<Language, string>>`, so English
 * alone type-checks. That is deliberate — it lets a label be added in one edit
 * without blocking on translation — and it is also exactly how an English word
 * reaches a Hebrew owner: nothing fails, nothing warns, the field is simply
 * absent and the renderer falls back.
 *
 * 33 of 538 label objects had drifted that way: every entity's `id`, both
 * `internal_notes`, and six foreign-key fields whose labels are words an owner
 * reads in an answer — "invoice", "page", "link", "contact" — each of which
 * already had a Hebrew and Spanish form on its own entity, a few lines away.
 *
 * So the completeness is asserted on the OBJECT rather than the source: the
 * catalog is assembled from a hand-written half and a generated half, and a
 * regex over either one would miss the join. Walking `CATALOG` is what a
 * reader actually gets.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { CATALOG } from '@/lib/business-os/catalog';
import type { Language } from '@/lib/business-os/catalog/catalog.schema';

const LANGUAGES: Language[] = ['en', 'he', 'es'];

/**
 * A labels object is anything carrying a non-empty `en` string.
 *
 * Keyed off `en` because it is the one member the type requires, so this finds
 * a label wherever it sits — entity, field, relation, action, default scope —
 * without a list of places to keep in step with the schema.
 */
function isLabels(node: unknown): node is Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const en = (node as Record<string, unknown>).en;
  return typeof en === 'string' && en.trim().length > 0;
}

function collectLabels(node: unknown, path: string, found: Array<{ path: string; labels: Record<string, unknown> }>) {
  if (!node || typeof node !== 'object') return;

  if (isLabels(node)) {
    found.push({ path, labels: node });
    return;
  }

  if (Array.isArray(node)) {
    node.forEach((child, i) => collectLabels(child, `${path}[${i}]`, found));
    return;
  }

  for (const [key, child] of Object.entries(node)) {
    collectLabels(child, path ? `${path}.${key}` : key, found);
  }
}

const allLabels = (() => {
  const found: Array<{ path: string; labels: Record<string, unknown> }> = [];
  collectLabels(CATALOG, '', found);
  return found;
})();

describe('every catalog label speaks every language', () => {
  it('found labels to check, so this cannot pass vacuously', () => {
    expect(allLabels.length).toBeGreaterThan(400);
  });

  it.each(LANGUAGES)('no label is missing %s', language => {
    const missing = allLabels
      .filter(({ labels }) => {
        const value = labels[language];
        return typeof value !== 'string' || value.trim().length === 0;
      })
      .map(({ path }) => path);

    expect(missing).toEqual([]);
  });
});

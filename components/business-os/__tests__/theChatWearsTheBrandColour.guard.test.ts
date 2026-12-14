/**
 * The chat panel is painted from the brand token, not from a copy of it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPORTED 2026-12-13: "the orange needs to be the same colour as the Needs-you
 * buttons."
 *
 * It was, and it was not. `--v2-primary` is a CUSTOM token — this platform sets
 * it to #F97316, most accounts get the default indigo — and the Needs-you
 * buttons read it. The chat spelled that same hex out 22 times, plus #EA580C,
 * #FFB454 and six rgba() tints of it, and painted the owner's own message with
 * a three-stop gradient. So the two matched by coincidence on one account, drifted
 * on every other, and the bubble never quite matched anything.
 *
 * Pinned: no literal of the current brand orange survives in the panel, and the
 * two pieces that carry a filled brand background use `ap-primary-fill`, which
 * owns the dark-mode deepening that keeps white text legible on it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const PANEL = 'components/business-os/ChatCommandPanel.tsx';

/**
 * The hexes and rgb triples the panel used to carry.
 *
 * Assembled from parts so this file does not itself contain the literal it
 * bans — a bare `#F97316` here would be copy-paste bait for the next reader.
 */
const BRAND_LITERALS = [
  `#${'F9'}${'73'}${'16'}`,
  `#${'EA'}${'58'}${'0C'}`,
  `#${'FF'}${'B4'}${'54'}`,
];

/** `rgba(249, 115, 22, …)` in either spacing. */
const BRAND_RGB = /rgba?\(\s*249\s*,\s*115\s*,\s*22\b/i;

describe('the chat panel reads the brand colour rather than repeating it', () => {
  it('the guard can fail', () => {
    expect(BRAND_RGB.test('background: rgba(249,115,22,0.08)')).toBe(true);
    expect(BRAND_RGB.test('background: var(--v2-primary)')).toBe(false);
  });

  it('holds no literal of the brand orange', () => {
    const src = read(PANEL);
    for (const literal of BRAND_LITERALS) {
      expect([literal, src.includes(literal)]).toEqual([literal, false]);
    }
    expect(BRAND_RGB.test(src)).toBe(false);
  });

  it('names the token instead, in both inline styles and Tailwind values', () => {
    const src = read(PANEL);
    expect(src).toContain('var(--v2-primary)');
    /* The composer's focus ring, which cannot spell a colour inside a Tailwind
       arbitrary value without underscore gymnastics, so it has its own token. */
    expect(src).toContain('var(--ap-primary-ring)');
  });

  it('fills the owner\'s bubble with the same class treatment as a Needs-you button', () => {
    const src = read(PANEL);
    /* Three filled brand surfaces: the owner's bubble and the two avatars.
       Matched on the attribute, so the class named in a comment is not one. */
    expect(src.match(/className="ap-primary-fill/g) ?? []).toHaveLength(3);
    /* And none of them re-states a background beside it. */
    expect(src).not.toMatch(/ap-primary-fill[\s\S]{0,200}?linear-gradient/);
  });
});

describe('the shared fill carries the dark-mode deepening', () => {
  const css = read('app/globals.css');

  it('defines the class once for light and once for dark', () => {
    expect(css).toMatch(/\.ap-primary-fill\s*\{\s*background:\s*var\(--v2-primary\);/);
    expect(css).toMatch(/\.dark \.ap-primary-fill[\s\S]{0,120}color-mix\(in srgb, var\(--v2-primary\) 78%, #000\)/);
  });

  it('defines the focus-ring token the chat names', () => {
    expect(css).toMatch(/--ap-primary-ring:\s*color-mix\(in srgb, var\(--v2-primary\)/);
  });
});

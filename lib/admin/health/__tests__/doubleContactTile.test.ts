/**
 * Tile 8 "Double contact" (learning loop Phase B slice B-3, B2-R3, OB-7; SA
 * C-10R, C-11, C-18, C-19).
 *
 * Red at 1 or more in 7 days across all businesses; green only when the read
 * was complete and exact; amber with its own lower-bound headline when a read
 * hit its row ceiling; unavailable when the store could not be read; "Not
 * measured yet" before counting starts or when the caller did not measure it.
 */

import {
  DOUBLE_CONTACT_LOWER_BOUND_HEADLINE,
  DOUBLE_CONTACT_NOT_COUNTED,
  GREEN_ELIGIBLE,
  GREEN_HEADLINE,
  LOWER_BOUND_HEADLINE,
  NOT_MEASURED_HEADLINE,
  OTHERWISE_DOUBLE_CONTACT,
  UNAVAILABLE_HEADLINE,
  evaluateHealth,
  type DoubleContactFacts,
  type HealthInputs,
} from '../evaluateHealth';
import { HEALTH_RULES, TILE_VOCABULARY } from '../rules';
import { computeHealthWindows } from '../windows';
import type { HealthTile } from '../healthTypes';

const ID = 'learning_loop_double_contact';
const W = computeHealthWindows(new Date('2026-12-20T10:30:00.000Z'));

function facts(over: Partial<DoubleContactFacts> = {}): DoubleContactFacts {
  return { complete: true, doubles7d: 0, doubles24h: 0, ownerRepeats7d: 0, prevented7d: 0, countedSince: '2026-12-09', ...over };
}

/** Every other tile quiet; tile 8 from `doubleContact`. */
function inputs(doubleContact: HealthInputs['doubleContact']): HealthInputs {
  return {
    windows: W,
    settings: { ok: true, value: { areasOff: 0, callsOff: 0, ignored: 0, adjusted: 0, offAreas: [], ignoredAreas: [] } },
    failures: { ok: true, value: { failed24h: 0, failed7d: 0, completed24h: 0 } },
    spend: { ok: false },
    critical: { ok: true, value: { last24h: 0, last7d: 0 } },
    entitlements: { ok: true, value: { effective: 'off', refused: false } },
    doubleContact,
  };
}

const tileOf = (doubleContact: HealthInputs['doubleContact']): HealthTile =>
  evaluateHealth(inputs(doubleContact)).find((t) => t.id === ID)!;

describe('Double contact tile: the four states', () => {
  it('0, complete and exact → green "All clear" (C-10R)', () => {
    const tile = tileOf({ ok: true, value: facts() });
    expect(tile.status).toBe('green');
    expect(tile.headline).toBe(GREEN_HEADLINE);
    expect(tile.matchedRuleId).toBeNull();
    expect(tile.title).toBe('Double contact');
    expect(tile.figures.every((f) => f.exact)).toBe(true);
    expect(tile.figures[0]).toMatchObject({ label: 'Double contacts, last 7 days', value: '0' });
  });

  it('1 in 7 days → red, with the rule description as the headline', () => {
    const tile = tileOf({ ok: true, value: facts({ doubles7d: 1 }) });
    expect(tile.status).toBe('red');
    expect(tile.matchedRuleId).toBe('doubleContact.any7d');
    expect(tile.headline).toBe('A client was contacted twice for the same thing in the last 7 days');
  });

  it('many in 7 days, one of them in 24 h → still red, both figures shown', () => {
    const tile = tileOf({ ok: true, value: facts({ doubles7d: 4, doubles24h: 1 }) });
    expect(tile.status).toBe('red');
    expect(tile.figures.map((f) => f.value).slice(0, 2)).toEqual(['4', '1']);
  });

  it('owner repeats and prevented doubles alone never turn it red (shown apart)', () => {
    const tile = tileOf({ ok: true, value: facts({ ownerRepeats7d: 3, prevented7d: 2 }) });
    expect(tile.status).toBe('green');
    expect(tile.figures.map((f) => f.value)).toEqual(['0', '0', '3', '2']);
  });

  it('a read at its row ceiling → amber with the tile\'s own lower-bound headline, never green (C-18)', () => {
    const tile = tileOf({ ok: true, value: facts({ complete: false }) });
    expect(tile.status).toBe('amber');
    expect(tile.headline).toBe(DOUBLE_CONTACT_LOWER_BOUND_HEADLINE);
    expect(tile.headline).not.toBe(LOWER_BOUND_HEADLINE); // the spend wording names calls, not messages
    expect(tile.matchedRuleId).toBeNull();
    expect(tile.figures.every((f) => !f.exact && f.value === DOUBLE_CONTACT_NOT_COUNTED)).toBe(true);
  });

  it('the store unreadable → unavailable "Could not check just now"', () => {
    const tile = tileOf({ ok: false });
    expect(tile.status).toBe('unavailable');
    expect(tile.headline).toBe(UNAVAILABLE_HEADLINE);
    expect(tile.figures).toEqual([]);
  });

  it('not measured on this call (input absent) → "Not measured yet"', () => {
    const tile = tileOf(undefined);
    expect(tile.status).toBe('not_measured');
    expect(tile.headline).toBe(NOT_MEASURED_HEADLINE);
  });

  it('counting starts after the window ends → "Not measured yet", never green', () => {
    const early = computeHealthWindows(new Date('2026-12-08T22:00:00.000Z'));
    const tile = evaluateHealth({ ...inputs({ ok: true, value: facts() }), windows: early }).find((t) => t.id === ID)!;
    expect(tile.status).toBe('not_measured');
  });

  it('counted-since inside the 7 days is stated in the footnote; before it, not', () => {
    const inside = computeHealthWindows(new Date('2026-12-12T10:00:00.000Z'));
    const shown = evaluateHealth({ ...inputs({ ok: true, value: facts() }), windows: inside }).find((t) => t.id === ID)!;
    expect(shown.status).toBe('green');
    expect(shown.footnote).toContain('Counted from 2026-12-09 (UTC).');
    expect(tileOf({ ok: true, value: facts() }).footnote).not.toContain('Counted from');
  });
});

describe('Double contact tile: configuration (C-11, C-19)', () => {
  it('is green-eligible and lists its rules and its own closing line', () => {
    expect(GREEN_ELIGIBLE.has(ID)).toBe(true);
    const tile = tileOf({ ok: true, value: facts() });
    expect(tile.otherwise).toBe(OTHERWISE_DOUBLE_CONTACT);
    expect(tile.rules).toHaveLength(HEALTH_RULES.learning_loop_double_contact.length);
    expect(tile.rules[0]).toMatchObject({ colour: 'red' });
  });

  it('its rules name only its own two metrics', () => {
    expect(TILE_VOCABULARY.learning_loop_double_contact).toEqual({ metrics: ['doubleContact7d', 'doubleContact24h'], flags: [] });
    for (const rule of HEALTH_RULES.learning_loop_double_contact) {
      expect(TILE_VOCABULARY.learning_loop_double_contact.metrics).toContain((rule.condition as { metric: string }).metric);
    }
  });

  it('no text on the tile has an em dash, an "OK", money or a name', () => {
    for (const value of [facts(), facts({ doubles7d: 2 }), facts({ complete: false })]) {
      const tile = tileOf({ ok: true, value });
      const text = JSON.stringify(tile);
      expect(text).not.toContain('\u2014'); // em dash
      expect(text).not.toMatch(/\bOK\b/);
      expect(text).not.toMatch(/\$|USD|ILS|EUR/);
    }
  });

  it('its failure is its own: the other tiles do not change', () => {
    const fine = evaluateHealth(inputs({ ok: true, value: facts() }));
    const broken = evaluateHealth(inputs({ ok: false }));
    const others = (tiles: HealthTile[]) => tiles.filter((t) => t.id !== ID).map((t) => [t.id, t.status]);
    expect(others(broken)).toEqual(others(fine));
  });
});

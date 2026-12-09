/**
 * The shape of a quiet type and the hidden list's label (learning loop Phase B,
 * slice B-6; SA WR-9, WR-12, W-Q7, condition 1).
 *
 *   - WR-9: every detector the engine runs and every correlation story id
 *     (`correlated_<patternId>`) matches the undo route's pattern and length,
 *     so no type can be hidden with no way back (Show again would answer 400).
 *   - The label order: static `insight.detector.<id>`, then her card's title,
 *     then the type id made readable. Every detector and story gets a
 *     non-empty label in en, he and es.
 *   - WR-12: every detector and story has a static label (full coverage since
 *     the Phase B finalize round).
 *
 * No network: the engine is constructed with a dummy client and never run.
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn() }),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { DetectorEngine } from '../../detectors/DetectorEngine';
import { CORRELATION_PATTERNS } from '../../correlation/patterns';
import { correlatedDetectorId } from '../../correlation/correlatedDetectorId';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import {
  QUIET_TYPE_MAX_LENGTH,
  QUIET_TYPE_PATTERN,
  hasStaticDetectorLabel,
  quietTypeLabel,
  readableTypeId,
  staticDetectorLabelKey,
} from '../quietType';

function detectorIds(): string[] {
  const engine = new DetectorEngine({} as never);
  const detectors = (engine as unknown as { detectors: Array<{ definition: { id: string } }> }).detectors;
  return detectors.map((d) => d.definition.id);
}

const storyIds = () => CORRELATION_PATTERNS.map((p) => correlatedDetectorId(p.id));

const acceptedByUndo = (type: string) =>
  type.length >= 1 && type.length <= QUIET_TYPE_MAX_LENGTH && QUIET_TYPE_PATTERN.test(type);

/** The owner's lookup as LanguageContext does it: the key itself when missing. */
const lookup = (dict: Record<string, string>) => (key: string) => dict[key] ?? key;

describe('WR-9: Show again can reach every type', () => {
  it('the walk is not vacuous', () => {
    expect(detectorIds().length).toBeGreaterThanOrEqual(40);
    expect(storyIds().length).toBeGreaterThanOrEqual(5);
  });

  it('every detector id the engine runs matches the undo route', () => {
    expect(detectorIds().filter((id) => !acceptedByUndo(id))).toEqual([]);
  });

  it('every story id (correlated_<patternId>) matches the undo route', () => {
    expect(storyIds().filter((id) => !acceptedByUndo(id))).toEqual([]);
  });

  it('the check can fail: shapes the route refuses', () => {
    for (const bad of ['Crm_Cold', 'crm-cold', 'crm cold', '', 'a'.repeat(QUIET_TYPE_MAX_LENGTH + 1)]) {
      expect([bad.slice(0, 20), acceptedByUndo(bad)]).toEqual([bad.slice(0, 20), false]);
    }
  });
});

describe('the label (SA condition 1, WR-12, W-Q7)', () => {
  it('static label first, in her language', () => {
    expect(quietTypeLabel('crm_cold_leads', 'Her card title', lookup(en))).toEqual({ text: en['insight.detector.crm_cold_leads'], source: 'static' });
    expect(quietTypeLabel('crm_cold_leads', 'Her card title', lookup(he)).text).toBe(he['insight.detector.crm_cold_leads']);
    expect(quietTypeLabel('crm_cold_leads', null, lookup(es)).text).toBe(es['insight.detector.crm_cold_leads']);
  });

  /*
   * Every catalogued type has a static label now (WR-12 below), so the title
   * and type-id steps are reached only by a type the dictionaries do not know
   * yet, such as a detector added after the copy round.
   */
  it('then the title of her card that started the spell', () => {
    expect(quietTypeLabel('some_future_detector', '  Deals are stuck  ', lookup(en))).toEqual({ text: 'Deals are stuck', source: 'title' });
  });

  it('then the type id made readable, never an empty row (W-Q7)', () => {
    expect(quietTypeLabel('some_future_detector', null, lookup(en))).toEqual({ text: 'some future detector', source: 'type_id' });
    expect(quietTypeLabel('correlated_some_future_story', '   ', lookup(he)).source).toBe('type_id');
    expect(readableTypeId('ns:some_type')).toBe('ns some type');
  });

  it('the server check agrees with every dictionary (one key set in three languages)', () => {
    for (const id of [...detectorIds(), ...storyIds()]) {
      const key = staticDetectorLabelKey(id);
      expect([id, hasStaticDetectorLabel(id)]).toEqual([id, key in he]);
      expect([id, hasStaticDetectorLabel(id)]).toEqual([id, key in es]);
    }
  });

  it('every detector and story gets a non-empty label in en, he and es, with or without a title', () => {
    for (const dict of [en, he, es] as Array<Record<string, string>>) {
      for (const id of [...detectorIds(), ...storyIds()]) {
        for (const title of [null, 'A title']) {
          expect(quietTypeLabel(id, title, lookup(dict)).text.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  /*
   * WR-12, closed in the Phase B finalize round: the 26 detectors and the 10
   * stories that had no static key now have one in en, he and es. A new
   * detector or story fails here until it is given a label in all three.
   */
  it('WR-12: every detector and every story has a static label (full coverage)', () => {
    expect(detectorIds().filter((id) => !hasStaticDetectorLabel(id))).toEqual([]);
    expect(storyIds().filter((id) => !hasStaticDetectorLabel(id))).toEqual([]);
  });

  it('WR-12: each label is non-empty in every language, and quietTypeLabel answers it as static', () => {
    for (const dict of [en, he, es] as Array<Record<string, string>>) {
      for (const id of [...detectorIds(), ...storyIds()]) {
        const text = dict[staticDetectorLabelKey(id)];
        expect([id, typeof text === 'string' && text.trim().length > 0]).toEqual([id, true]);
        expect([id, quietTypeLabel(id, 'A title', lookup(dict)).source]).toEqual([id, 'static']);
      }
    }
  });

  it('WR-12: the labels carry no em dash, and the Spanish is not written as usted', () => {
    for (const dict of [en, he, es] as Array<Record<string, string>>) {
      for (const id of [...detectorIds(), ...storyIds()]) {
        expect([id, dict[staticDetectorLabelKey(id)].includes('\u2014')]).toEqual([id, false]);
      }
    }
    for (const id of [...detectorIds(), ...storyIds()]) {
      expect([id, /\b(usted|su|sus)\b/i.test((es as Record<string, string>)[staticDetectorLabelKey(id)])]).toEqual([id, false]);
    }
  });

  it('WR-12: the check can fail (a type with no key is reported)', () => {
    expect(hasStaticDetectorLabel('some_future_detector')).toBe(false);
  });
});

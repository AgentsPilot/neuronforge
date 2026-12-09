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

  it('then the title of her card that started the spell', () => {
    expect(quietTypeLabel('correlated_pipeline_stall', '  Deals are stuck  ', lookup(en))).toEqual({ text: 'Deals are stuck', source: 'title' });
  });

  it('then the type id made readable, never an empty row (W-Q7)', () => {
    expect(quietTypeLabel('correlated_pipeline_stall', null, lookup(en))).toEqual({ text: 'correlated pipeline stall', source: 'type_id' });
    expect(quietTypeLabel('web_link_dead_destination', '   ', lookup(he)).source).toBe('type_id');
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

  it('WR-12: the types with no static label are listed (the title covers them; no new copy)', () => {
    const unlabelled = detectorIds().filter((id) => !hasStaticDetectorLabel(id));
    const labelled = detectorIds().filter((id) => hasStaticDetectorLabel(id));
    /* Every story has no static key today; each falls back to her card's title. */
    expect(storyIds().filter((id) => hasStaticDetectorLabel(id))).toEqual([]);
    expect(labelled.length + unlabelled.length).toBe(detectorIds().length);
    expect(unlabelled.length).toBeGreaterThan(0);
  });
});

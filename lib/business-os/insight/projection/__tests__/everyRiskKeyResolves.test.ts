/**
 * Every key `riskOfInaction` can build has copy, in every language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS NEEDS ITS OWN FILE
 *
 * `theProjectionCopyIsReachable.guard.test.ts` scans the projector for
 * `key: '...'` LITERALS. `riskOfInaction` builds its keys by template string
 * (`${base}_${period}`, `insight.risk.count_${type}`), so not one of the
 * nineteen is a literal and that guard cannot see any of them, in either
 * direction. A typo would ship the raw key onto the card, which is exactly how
 * `journey.meta.total_bookings` reached a dashboard.
 *
 * So this enumerates the whole product the function can emit, asks the function
 * for each one, and checks the copy exists in en, he and es. Nothing here
 * asserts WORDING: it asserts that a sentence exists to be read.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { riskOfInaction } from '../ImpactProjector';
import type { Insight } from '../../repository/InsightRepository';

const ROOT = join(__dirname, '..', '..', '..', '..', '..');

function copy(language: 'en' | 'he' | 'es'): string {
  return readFileSync(join(ROOT, 'lib', 'business-os', 'translations', `${language}.ts`), 'utf8');
}

const LANGUAGES = ['en', 'he', 'es'] as const;

/** The directions and periods the column can actually hold. */
const DIRECTIONS = ['loss', 'opportunity', 'savings'] as const;
const PERIODS = [undefined, 'daily', 'weekly', 'monthly'] as const;
/** Every type a live detector declares, plus one it does not. */
const ENTITY_TYPES = [
  'invoice',
  'contact',
  'booking',
  'payment',
  'open_hour',
  'proposal',
  'something_nobody_wrote_copy_for',
  undefined,
];

function insight(over: Partial<Insight>): Insight {
  return {
    id: 'i',
    user_id: 'u',
    detector_id: 'd',
    category: 'cash_flow',
    severity: 'high',
    title: 't',
    description: 'd',
    affected_count: 0,
    eligible_for_automation: false,
    priority_score: 1,
    status: 'new',
    surface_count: 0,
    detected_at: '2026-12-04',
    created_at: '2026-12-04',
    updated_at: '2026-12-04',
    ...over,
  } as Insight;
}

describe('every money risk key resolves', () => {
  for (const direction of DIRECTIONS) {
    for (const period of PERIODS) {
      it(`${direction}${period ? ` / ${period}` : ' / no period'} has copy in all three languages`, () => {
        const line = riskOfInaction(
          insight({
            estimated_impact_usd: 1234.5,
            impact_direction: direction,
            impact_period: period,
          }),
          'ILS'
        );

        expect(line).not.toBeNull();
        expect(line!.key).toBeDefined();
        for (const language of LANGUAGES) {
          expect(copy(language)).toContain(`'${line!.key}'`);
        }
      });
    }
  }
});

describe('every count risk key resolves', () => {
  for (const type of ENTITY_TYPES) {
    it(`${type ?? 'no entity type'} has copy in all three languages`, () => {
      const line = riskOfInaction(
        insight({ affected_count: 4, affected_entity_type: type }),
        'ILS'
      );

      expect(line).not.toBeNull();
      for (const language of LANGUAGES) {
        expect(copy(language)).toContain(`'${line!.key}'`);
      }
    });
  }

  it('sends an unknown entity type to the generic arm, never to the raw column', () => {
    const line = riskOfInaction(
      insight({ affected_count: 4, affected_entity_type: 'open_hour_v2' }),
      'ILS'
    );

    expect(line!.key).toBe('insight.risk.count_other');
  });
});

describe('a numeric that arrived as a string is still money', () => {
  it('reads the amount Postgres actually returns', () => {
    /*
     * THE LIVE BUG. `numeric` comes back from supabase-js as a string, so
     * `typeof x === 'number'` was false even for a priced detection and the
     * money line silently vanished.
     */
    const line = riskOfInaction(
      insight({
        estimated_impact_usd: '4871.70' as unknown as number,
        impact_direction: 'loss',
        impact_period: 'monthly',
      }),
      'ILS'
    );

    expect(line!.key).toBe('insight.risk.loss_monthly');
    expect(line!.params?.amount).toContain('4,871.7');
  });
});

describe('absence is never rendered as zero', () => {
  it('falls through a stored "0.00" to the count, not to a zero figure', () => {
    /*
     * INV-1. `correlated_pipeline_stall` stores `"0.00"` meaning "no money
     * quantified". A card reading "critical" above "₪0" is the defect the
     * invariant was written for.
     */
    const line = riskOfInaction(
      insight({
        estimated_impact_usd: '0.00' as unknown as number,
        impact_direction: 'loss',
        affected_count: 6,
        affected_entity_type: 'contact',
      }),
      'ILS'
    );

    expect(line!.key).toBe('insight.risk.count_contact');
    expect(line!.text).not.toContain('₪0');
  });

  it('refuses entirely when the row declares neither money nor a count', () => {
    /*
     * The one case that must stay generic. Inventing a risk is worse than
     * describing one vaguely, so this returns null and the caller keeps its
     * old line.
     */
    expect(riskOfInaction(insight({ affected_count: 0 }), 'ILS')).toBeNull();
  });

  it('treats a negative or unparseable amount as absent', () => {
    for (const bad of ['-5', 'not a number', '', null, undefined]) {
      const line = riskOfInaction(
        insight({ estimated_impact_usd: bad as unknown as number, affected_count: 0 }),
        'ILS'
      );
      expect(line).toBeNull();
    }
  });
});

describe('a null impact direction still names a risk', () => {
  it('reads as a loss, which is the conservative direction', () => {
    /*
     * `cash_cancelled_unrefunded` stores ₪1,850 with `impact_direction` null,
     * so the default is load-bearing rather than defensive.
     */
    const line = riskOfInaction(
      insight({
        estimated_impact_usd: '1850.00' as unknown as number,
        impact_direction: undefined,
        impact_period: 'monthly',
      }),
      'ILS'
    );

    expect(line!.key).toBe('insight.risk.loss_monthly');
  });
});

describe('the money comes before the count', () => {
  it('prefers the priced risk when the row declares both', () => {
    const line = riskOfInaction(
      insight({
        estimated_impact_usd: '4871.70' as unknown as number,
        impact_direction: 'loss',
        affected_count: 16,
        affected_entity_type: 'invoice',
      }),
      'ILS'
    );

    expect(line!.key).toBe('insight.risk.loss');
  });
});

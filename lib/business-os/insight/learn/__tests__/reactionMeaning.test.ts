/**
 * The shared meaning of a reaction row (learning loop Phase B, SA ruling SB-4).
 *
 * Both `learnAttention` and the admin weekly measures read rows through this
 * module, so these cases are the one definition of A1-R1, the type rule, the
 * item kind (S-5), the Needs-you send population (S-4) and the run rules.
 */

import fs from 'fs';
import path from 'path';
import {
  ACTIONS,
  HELD_GAP_ID,
  REACTIONS,
  countRun,
  isCleanApproval,
  isNeedsYouSend,
  isNegative,
  itemKindOf,
  readRow,
  recommendationTypeOf,
} from '../reactionMeaning';

const AT = '2026-12-08T10:00:00.000Z';

describe('readRow: the A1-R1 mapping', () => {
  it('reads a D-1 reaction as it says, with its sub-reason', () => {
    expect(readRow({ reaction: 'expired', sub_reason: 'aged_out', created_at: AT })).toEqual({
      event: { reaction: 'expired', subReason: 'aged_out', at: AT },
    });
  });

  it.each([
    ['acted', { reaction: 'approved', subReason: null }],
    ['automated', { reaction: 'approved', subReason: null }],
    ['dismissed', { reaction: 'dismissed', subReason: null }],
    ['snoozed', { reaction: 'dismissed', subReason: 'snoozed' }],
  ])('maps the legacy action %s', (action, expected) => {
    expect(readRow({ action, created_at: AT })).toEqual({ event: { ...expected, at: AT } });
  });

  it('reads `viewed` as an exposure, never a reaction', () => {
    expect(readRow({ action: 'viewed', created_at: AT })).toEqual({ exposure: true });
  });

  it('a row with neither a known reaction nor a known action means nothing', () => {
    expect(readRow({ action: 'clicked', created_at: AT })).toBeNull();
    expect(readRow({ created_at: AT })).toBeNull();
  });

  it('the reaction column wins over a legacy action on the same row', () => {
    expect(readRow({ reaction: 'edited', action: 'viewed', created_at: AT })).toEqual({
      event: { reaction: 'edited', subReason: null, at: AT },
    });
  });

  it('keeps the D-1 vocabulary and the legacy actions as declared', () => {
    expect([...REACTIONS]).toEqual(['approved', 'edited', 'dismissed', 'ignored', 'expired']);
    expect([...ACTIONS]).toEqual(['viewed', 'acted', 'dismissed', 'snoozed', 'automated']);
  });
});

describe('recommendationTypeOf', () => {
  it('prefers the stored type, else the detector id, else none', () => {
    expect(recommendationTypeOf({ recommendation_type: 'invoice_chase:remind', detector_id: 'x', created_at: AT })).toBe(
      'invoice_chase:remind'
    );
    expect(recommendationTypeOf({ detector_id: 'rev_drop', created_at: AT })).toBe('rev_drop');
    expect(recommendationTypeOf({ created_at: AT })).toBeNull();
  });
});

describe('itemKindOf (S-5: keys, never surface)', () => {
  it('held first, then Needs-you, then advisor', () => {
    expect(itemKindOf({ gap_id: HELD_GAP_ID, insight_id: 'i', created_at: AT })).toBe('held');
    expect(itemKindOf({ gap_id: 'enquiry_unanswered', created_at: AT })).toBe('needs_you');
    expect(itemKindOf({ insight_id: 'i', created_at: AT })).toBe('advisor');
    expect(itemKindOf({ created_at: AT })).toBeNull();
  });

  it('a legacy advisor row (null surface) is advisor; an aged-out system row is Needs-you', () => {
    expect(itemKindOf({ insight_id: 'i', created_at: AT } as never)).toBe('advisor');
    expect(itemKindOf({ gap_id: 'enquiry_unanswered', created_at: AT, surface: 'system' } as never)).toBe('needs_you');
  });
});

describe('isNeedsYouSend (S-4: the stored job)', () => {
  it('needs a job and a Needs-you gap', () => {
    expect(isNeedsYouSend({ gap_id: 'invoice_overdue', job_id: 'invoice_chase', created_at: AT })).toBe(true);
    /* A navigation-only action stores no job (G-4). */
    expect(isNeedsYouSend({ gap_id: 'invoice_overdue', job_id: null, created_at: AT })).toBe(false);
    /* A held item is held, not a Needs-you send. */
    expect(isNeedsYouSend({ gap_id: HELD_GAP_ID, job_id: 'invoice_chase', created_at: AT })).toBe(false);
  });
});

describe('the run rules', () => {
  it('negative is dismissed, expired or ignored', () => {
    expect(REACTIONS.filter(isNegative)).toEqual(['dismissed', 'ignored', 'expired']);
  });

  it('clean is approved only (an edit is not clean)', () => {
    expect(isCleanApproval({ reaction: 'approved' })).toBe(true);
    expect(isCleanApproval({ reaction: 'edited' })).toBe(false);
  });

  it('countRun counts from the first until the first that breaks it', () => {
    expect(countRun([1, 1, 0, 1], value => value === 1)).toBe(2);
    expect(countRun([0, 1, 1], value => value === 1)).toBe(0);
    expect(countRun([], () => true)).toBe(0);
  });
});

describe('purity (SB-4)', () => {
  it('imports no repository, no Supabase client and no logger', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'reactionMeaning.ts'), 'utf8');
    const imports = [...source.matchAll(/^import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map(match => match[1]);
    expect(imports).toEqual(['./types']);
    expect(source).toMatch(/^import type \{ ReactionEvent \} from '\.\/types';$/m);
  });
});

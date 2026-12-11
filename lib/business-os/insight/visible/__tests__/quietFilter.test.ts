/**
 * The quiet display filter (learning loop Phase B, B-5, SA ruling SB-5).
 *
 * Only a card whose own type is quiet is hidden; a story card is its own type
 * (`correlated_<patternId>`); a quiet line inside a visible, not-quiet parent
 * stays inside it; a quiet parent drops and its parts stand alone; nothing
 * else is touched. Pure, no network.
 */

import { withoutQuiet } from '../quietFilter';
import { correlatedDetectorId } from '@/lib/business-os/insight/correlation/correlatedDetectorId';

const card = (detector_id: string, extra: Record<string, unknown> = {}) => ({ id: detector_id, detector_id, ...extra });
const ids = (cards: Array<{ detector_id?: string | null }>) => cards.map((c) => c.detector_id);

describe('withoutQuiet', () => {
  it('drops a card whose own type is quiet and keeps every other card, in order', () => {
    const cards = [card('crm_cold_leads'), card('web_slow_pages'), card('pricing_gap')];
    expect(ids(withoutQuiet(cards, new Set(['web_slow_pages'])))).toEqual(['crm_cold_leads', 'pricing_gap']);
  });

  it('an empty quiet set returns the list untouched', () => {
    const cards = [card('crm_cold_leads'), card('web_slow_pages')];
    expect(withoutQuiet(cards, new Set())).toBe(cards);
  });

  it('a story card is its own type: quieting a member never hides the story (SB-5)', () => {
    const story = card(correlatedDetectorId('pipeline_stall'));
    expect(story.detector_id).toBe('correlated_pipeline_stall');
    const cards = [story, card('crm_cold_leads')];
    expect(ids(withoutQuiet(cards, new Set(['crm_cold_leads'])))).toEqual(['correlated_pipeline_stall']);
  });

  it('quieting a story never hides a member that stands on its own', () => {
    const cards = [card('correlated_revenue_leak'), card('crm_cold_leads')];
    expect(ids(withoutQuiet(cards, new Set(['correlated_revenue_leak'])))).toEqual(['crm_cold_leads']);
  });

  it('a quiet line inside a visible, not-quiet parent is kept (the parent figures still add up)', () => {
    /* cash_ar_overdue rolls up into cash_revenue_at_risk (ROLLS_UP_INTO). */
    const cards = [card('cash_revenue_at_risk'), card('cash_ar_overdue')];
    expect(ids(withoutQuiet(cards, new Set(['cash_ar_overdue'])))).toEqual(['cash_revenue_at_risk', 'cash_ar_overdue']);
  });

  it('a quiet parent drops and its parts stand on their own', () => {
    const cards = [card('cash_revenue_at_risk'), card('cash_ar_overdue')];
    expect(ids(withoutQuiet(cards, new Set(['cash_revenue_at_risk'])))).toEqual(['cash_ar_overdue']);
  });

  it('a quiet story parent drops and its declared parts stand on their own', () => {
    const cards = [card('correlated_pipeline_stall'), card('sales_stalled'), card('conv_no_next_step')];
    expect(ids(withoutQuiet(cards, new Set(['correlated_pipeline_stall'])))).toEqual(['sales_stalled', 'conv_no_next_step']);
  });

  it('a quiet part whose parent is also quiet is dropped with it', () => {
    const cards = [card('cash_revenue_at_risk'), card('cash_ar_overdue'), card('crm_cold_leads')];
    expect(ids(withoutQuiet(cards, new Set(['cash_revenue_at_risk', 'cash_ar_overdue'])))).toEqual(['crm_cold_leads']);
  });

  it('a card with no detector id is never dropped', () => {
    const cards = [{ id: 'x', detector_id: null }, card('web_slow_pages')];
    expect(withoutQuiet(cards, new Set(['web_slow_pages']))).toEqual([{ id: 'x', detector_id: null }]);
  });

  it('does not mutate the input', () => {
    const cards = [card('a_type'), card('b_type')];
    const copy = JSON.parse(JSON.stringify(cards));
    withoutQuiet(cards, new Set(['a_type']));
    expect(cards).toEqual(copy);
  });
});

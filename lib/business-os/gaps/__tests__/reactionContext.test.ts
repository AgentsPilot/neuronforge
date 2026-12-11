/**
 * Who created a Needs-you item, and how the gaps read uses "Not now" and the
 * day's exposures (Learning Loop Phase A, slice 6: A1-R6, A1-R7; SA rulings
 * R-6, W-Q10, SR-4).
 *
 * `createdBySenderFor` is pure and tested on values. The gaps route is 1,000
 * lines of reads, so its two slice 6 steps are pinned on its source: the hide
 * filter fails OPEN, and the exposure write is one batched, awaited call made
 * after the payload is built, from the rows that were actually shown.
 */

import fs from 'fs';
import path from 'path';
import { createdBySenderFor, GAP_IDS, needsYouContext } from '../reactionContext';

describe('createdBySenderFor (A1-R6)', () => {
  it('a drafted reply is the receptionist that drafted it, per mailbox', () => {
    expect(createdBySenderFor('client_reply_waiting', { draftId: 'd1' })).toBe('agent:draft_client_replies');
    expect(createdBySenderFor('client_reply_waiting', { draftBody: 'Hi', viaProvider: 'outlook' })).toBe(
      'agent:draft_client_replies_outlook'
    );
  });

  it('a refund request with a recommendation is the refund assessor', () => {
    expect(createdBySenderFor('refund_requested', { refundRecommendedAmount: 40 })).toBe('agent:assess_refund_requests');
  });

  it('a late invoice the chaser finished with is the chaser', () => {
    expect(createdBySenderFor('invoice_unpaid', { chaserDone: true })).toBe('chaser:chase_invoices');
  });

  it('everything else is the gap finder, never a guess', () => {
    expect(createdBySenderFor('client_reply_waiting', {})).toBe('system:needs_you');
    expect(createdBySenderFor('refund_requested', {})).toBe('system:needs_you');
    expect(createdBySenderFor('invoice_unpaid', { chaserDone: false })).toBe('system:needs_you');
    expect(createdBySenderFor('quote_unsent', { draftId: 'd1' })).toBe('system:needs_you');
  });

  it('every label it gives passes the shape the routes validate', () => {
    for (const gapId of GAP_IDS) {
      const label = createdBySenderFor(gapId, { draftId: 'x', refundRecommendedAmount: 1, chaserDone: true });
      expect(needsYouContext(gapId, undefined, label).needsYou.createdBy).toBe(label);
    }
  });
});

describe('the gaps read (source)', () => {
  const src = fs
    .readFileSync(path.join(process.cwd(), 'app/api/business-os/gaps/route.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  it('filters active "Not now" rows, and an unreadable list shows every row (fails open)', () => {
    expect(src).toMatch(/ownerReactionRepository\.listActiveHides\(user\.id, shownAt\)/);
    expect(src).toMatch(/new Set\(\(hides\.data \?\? \[\]\)\.map/);
    expect(src).toMatch(/hiddenKeys\.size === 0\s*\?\s*listed/);
  });

  it('writes the day exposures once, awaited, after the payload, from the rows shown', () => {
    expect(src.match(/recordExposures\(/g) ?? []).toHaveLength(1);
    expect(src).toMatch(/await ownerReactionRepository\.recordExposures\(/);
    expect(src.indexOf('recordExposures(')).toBeGreaterThan(src.indexOf('const gaps = visible.map'));
    expect(src.indexOf('recordExposures(')).toBeLessThan(src.lastIndexOf('return NextResponse.json({ success: true, gaps'));
    expect(src).toMatch(/exposureDayFor\(shownAt, ownerZone\.data \?\? null\)/);
  });

  it('carries the creating sender on every row it returns', () => {
    expect(src).toMatch(/createdBy: createdBySenderFor\(gap\.id, item\)/);
  });
});

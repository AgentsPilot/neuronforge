/**
 * A refund on one period of a plan is counted, on both sides (ClickUp 1gaepaw0wm5).
 *
 * Two $50 periods, both paid, $25 of the first refunded. Two screens each lost
 * the refund in a different place:
 *
 *   · the CLIENT PORTAL counted only invoices with `status === 'paid'`, and the
 *     refund had moved period 1's invoice to `partially_refunded`, so the
 *     headline read "$50 PAID" beside "2 of 2 payments made".
 *   · the OWNER DRAWER read `refunded_total`, which covers the booking's one
 *     invoice and its direct charges, never the plan's per-period invoices, so
 *     the strip said "Collected $100" while the period row said "$25 refunded".
 *
 * Source-level, like the drawer's other money guards.
 */

import fs from 'fs';
import path from 'path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const PORTAL = code(read('app/api/book/manage/[token]/route.ts'));
const DRAWER = code(read('components/crm/contact-drawer/CRMContactDrawerV2.tsx'));

describe('the portal counts a paid invoice that was later partly refunded', () => {
  it('uses the shared settled rule, not status === paid', () => {
    expect(PORTAL).toContain("import { isSettledInvoice } from '@/lib/payments/invoiceSettlement'");
    expect(PORTAL).toMatch(/const settled = \(invoices \?\? \[\]\)\.filter\(invoice =>\s*isSettledInvoice\(/);
    expect(PORTAL).not.toMatch(/const settled = \(invoices \?\? \[\]\)\.filter\(invoice => String\(invoice\.status\) === 'paid'\)/);
  });

  it('the shared rule counts partially_refunded and refunded as settled', async () => {
    const { isSettledInvoice } = await import('@/lib/payments/invoiceSettlement');
    expect(isSettledInvoice({ status: 'partially_refunded' })).toBe(true);
    expect(isSettledInvoice({ status: 'refunded' })).toBe(true);
    expect(isSettledInvoice({ status: 'paid' })).toBe(true);
    /* The check can fail: an open invoice is not settled. */
    expect(isSettledInvoice({ status: 'sent' })).toBe(false);
  });
});

describe('the drawer counts refunds on every period of a plan', () => {
  it('both call sites take the larger of refunded_total and the period refunds', () => {
    const sites = DRAWER.split('refundedAmount:').slice(1).filter(after =>
      /^\s*Math\.max\(/.test(after)
    );
    expect(sites.length).toBe(2);
    for (const site of sites) {
      const body = site.slice(0, 500);
      expect(body).toContain('refunded_total');
      expect(body).toMatch(/\(sessionPlan\?\.stages \?\? \[\]\)\.reduce\(/);
      expect(body).toContain('stage.refundedAmount');
    }
  });

  it('the rule, on the reported booking', () => {
    const refundedAmount = (refundedTotal: number, stages: Array<{ refundedAmount?: number | null }>) =>
      Math.max(refundedTotal || 0, stages.reduce((sum, s) => sum + (Number(s.refundedAmount ?? 0) || 0), 0)) ||
      undefined;

    /* The booking's invoice is period 2 (no refund); the $25 is on period 1. */
    expect(refundedAmount(0, [{ refundedAmount: 25 }, { refundedAmount: null }])).toBe(25);
    /* The booking's invoice IS the refunded period: counted once, not twice. */
    expect(refundedAmount(25, [{ refundedAmount: 25 }, {}])).toBe(25);
    /* Nothing came back: no refund field, as before. */
    expect(refundedAmount(0, [{}, {}])).toBeUndefined();
  });
});

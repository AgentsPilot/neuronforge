/**
 * A held send as one Needs-you row (Learning Loop Phase A slice 7, A2-R4, A2-R7,
 * R-4, section 2.3).
 *
 *   - `heldItemFrom`: client, message, amount and currency from the decision,
 *     the sender, the reasons, the deadline; an expired item offers nothing
 *   - `canRelease` / `canEdit`: Send only where a release path exists, Edit
 *     only on an email (section 2.3: SMS and in-app keep Send and Don't send)
 *   - the presenter states it in plain words, no em dash
 *   - `mostUrgent` ranks a live hold as a decision about to be taken away, and
 *     an expired one under every errand
 *   - one type per held row: the exposure, the owner's answer and the expiry
 *     all read `<job>:<sender>` (A1-R2)
 *
 * Pure; no test here reaches the network.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { canEdit, canRelease, heldItemFrom } from '../heldItem';
import { presentGap } from '@/lib/business-os/gaps/needsYouPresenter';
import { rankTasks } from '@/lib/business-os/gaps/mostUrgent';
import { heldRecommendationType } from '@/lib/business-os/gaps/actions';
import { createdBySenderFor, GAP_IDS } from '@/lib/business-os/gaps/reactionContext';
import type { HeldSendRow } from '@/lib/repositories/types';
import type { GapItem } from '@/lib/business-os/gaps/types';

function row(overrides: Partial<HeldSendRow> = {}): HeldSendRow {
  return {
    id: 'd-1',
    job_id: 'invoice_chase',
    entity_type: 'invoice',
    entity_id: 'inv-1',
    contact_id: 'c-1',
    sender: 'chaser:chase_invoices',
    reasons: ['amount_over_normal'],
    inputs: { amount: 1200, currency: 'ILS' },
    origin: { queue: 'payment_reminders', rowId: 'r-1' },
    message: { kind: 'payment_reminder', channel: 'email', invoiceNumber: 'INV-00059' },
    hold_status: 'held',
    held_at: '2026-12-06T10:00:00.000Z',
    expires_at: '2026-12-09T10:00:00.000Z',
    resolved_at: null,
    ...overrides,
  };
}

describe('heldItemFrom', () => {
  it('a live hold: the client, the amount in its own currency, the deadline, and what may be pressed', () => {
    const item = heldItemFrom(row(), 'Dana Levi')!;
    expect(item).toMatchObject({
      contactId: 'c-1',
      name: 'Dana Levi',
      since: '2026-12-06T10:00:00.000Z',
      eventAt: '2026-12-09T10:00:00.000Z',
      entityId: 'd-1',
      jobId: 'invoice_chase',
      value: 1200,
      currency: 'ILS',
      subject: 'INV-00059',
    });
    expect(item.held).toEqual({
      decisionId: 'd-1',
      jobId: 'invoice_chase',
      sender: 'chaser:chase_invoices',
      reasons: ['amount_over_normal'],
      heldAt: '2026-12-06T10:00:00.000Z',
      expiresAt: '2026-12-09T10:00:00.000Z',
      state: 'held',
      releasable: true,
      editable: true,
      channel: 'email',
      subject: 'INV-00059',
    });
  });

  it('an expired item offers nothing to press and has no deadline left (D-4)', () => {
    const item = heldItemFrom(row({ hold_status: 'expired', resolved_at: '2026-12-09T10:05:00.000Z' }), 'Dana Levi')!;
    expect(item.held).toMatchObject({ state: 'expired', releasable: false, editable: false });
    expect(item.eventAt).toBeUndefined();
  });

  it('without a contact, the stored client name stands in', () => {
    const item = heldItemFrom(row({ contact_id: null, message: { clientName: 'Walk-in client' } }), null)!;
    expect(item.name).toBe('Walk-in client');
    expect(item.contactId).toBe('');
  });

  it('a row that is not a live or expired hold of a known job is never shown as one', () => {
    expect(heldItemFrom(row({ hold_status: 'released' }), 'x')).toBeNull();
    expect(heldItemFrom(row({ job_id: 'not_a_job' }), 'x')).toBeNull();
    expect(heldItemFrom(row({ held_at: null }), 'x')).toBeNull();
  });
});

describe('what may be pressed (section 2.3)', () => {
  it('Send only where the job has a release path', () => {
    expect(canRelease('invoice_chase')).toBe(true);
    expect(canRelease('quote_follow_up')).toBe(true);
    expect(canRelease('lead_enquiry')).toBe(false);
    expect(canRelease('client_reply')).toBe(false);
  });

  it('Edit only on an email: an SMS or in-app reminder keeps Send and Don\'t send', () => {
    expect(canEdit('invoice_chase', 'email')).toBe(true);
    expect(canEdit('invoice_chase', undefined)).toBe(true);
    expect(canEdit('invoice_chase', 'sms')).toBe(false);
    expect(canEdit('invoice_chase', 'in_app')).toBe(false);
    expect(canEdit('quote_follow_up', null)).toBe(true);
    expect(canEdit('lead_enquiry', 'email')).toBe(false);

    const sms = heldItemFrom(row({ message: { channel: 'sms' } }), 'Dana')!;
    expect(sms.held).toMatchObject({ releasable: true, editable: false });
  });
});

describe('the presenter says it in plain words', () => {
  const t = (key: string) => key;
  const deps = {
    t,
    money: (amount: number, currency?: string | null) => `${amount} ${currency ?? ''}`.trim(),
    day: (iso?: string | null) => (iso ? iso.slice(0, 10) : ''),
    ago: () => '2 days',
  };

  it('client, message, amount, sender, why, and the deadline', () => {
    const card = presentGap('held_for_approval', heldItemFrom(row(), 'Dana Levi') as never, deps);
    const labels = card.facts.map(f => f.label);
    expect(labels).toEqual(['Client', 'The message', 'Amount', 'Would have sent it', 'Why it waits', 'Not sent unless you say so by']);
    expect(card.facts.find(f => f.label === 'Amount')?.value).toBe('1200 ILS');
    expect(card.kind).toBe('Waiting for your OK');
    expect(card.primaryAction).toBe('send_held');
    expect(JSON.stringify(card)).not.toContain('—');
  });

  it('an expired card says it was not sent, and shows no deadline', () => {
    const card = presentGap(
      'held_for_approval',
      heldItemFrom(row({ hold_status: 'expired', resolved_at: '2026-12-09T10:05:00.000Z' }), 'Dana Levi') as never,
      deps
    );
    expect(card.kind).toBe("Not sent: you didn't get to it");
    expect(card.facts.map(f => f.label)).not.toContain('Not sent unless you say so by');
  });
});

describe('mostUrgent', () => {
  const task = (gapId: string, item: Partial<GapItem>) => ({
    gapId: gapId as never,
    item: { contactId: 'c', name: 'n', since: '2026-12-01T00:00:00.000Z', ...item } as GapItem,
  });
  const now = Date.parse('2026-12-08T10:00:00.000Z');

  it('a live hold outranks somebody waiting; an expired one sits under every errand', () => {
    const live = task('held_for_approval', heldItemFrom(row(), 'Dana')!);
    const expired = task('held_for_approval', heldItemFrom(row({ id: 'd-2', hold_status: 'expired' }), 'Noa')!);
    const enquiry = task('enquiry_unanswered', { entityId: 'e-1' });

    const order = rankTasks([expired, enquiry, live], now).map(t => t.item.name);
    expect(order).toEqual(['Dana', 'n', 'Noa']);
  });

  it('the hold closest to expiring comes first', () => {
    const soon = task('held_for_approval', heldItemFrom(row({ id: 'd-a', expires_at: '2026-12-08T20:00:00.000Z' }), 'Soon')!);
    const later = task('held_for_approval', heldItemFrom(row({ id: 'd-b', expires_at: '2026-12-10T20:00:00.000Z' }), 'Later')!);
    expect(rankTasks([later, soon], now).map(t => t.item.name)).toEqual(['Soon', 'Later']);
  });
});

describe('one type per held row (A1-R2)', () => {
  it('<job>:<sender>, written the same way by the expiry RPC', () => {
    expect(heldRecommendationType('invoice_chase', 'chaser:chase_invoices')).toBe('invoice_chase:chaser:chase_invoices');
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261149_expire_held_sends.sql'), 'utf8');
    expect(sql).toContain("e.job_id || ':' || e.sender");
  });

  it('the gaps GET types a held row\'s exposure from its own job and sender', () => {
    const route = readFileSync(join(process.cwd(), 'app/api/business-os/gaps/route.ts'), 'utf8');
    expect(route).toMatch(/held \? heldRecommendationType\(held\.jobId, held\.sender\) : typed\.recommendationType/);
    expect(route).toMatch(/held: item\.held \?\? null,/);
  });

  it('the held gap is a known gap id, and its creating sender is the decision\'s', () => {
    expect(GAP_IDS).toContain('held_for_approval');
    expect(createdBySenderFor('held_for_approval', { held: { sender: 'agent:chase_overdue_invoices' } })).toBe(
      'agent:chase_overdue_invoices'
    );
  });
});

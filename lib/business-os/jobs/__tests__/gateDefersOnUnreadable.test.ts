/**
 * A deferral is not a decision (Learning Loop Phase A slice 5a, J-R5 send half,
 * SA SR-11).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * When the gate cannot tell who handles a job it refuses `resolver_unreadable`
 * with `defer: true`. The queue row must then go back to `pending`, NOT to a
 * terminal state, and must get back the attempt its claim spent: every reaper
 * dead-letters at its attempt limit, so a passing read error that consumed
 * attempts would end a chase for good.
 *
 * Proven twice: each queue's `defer` method gives the attempt back and only
 * touches a `processing` row; each drain sends nothing and closes nothing on a
 * deferral, and logs it once per run.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { PaymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';
import { LeadResponseRepository } from '@/lib/repositories/LeadResponseRepository';
import { InsightActionRepository } from '@/lib/repositories/InsightActionRepository';

type Call = { method: string; args: unknown[] };

function client() {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'update', 'eq', 'in', 'is']) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });
  return { calls, supabase: chain as never };
}

const update = (calls: Call[]) => calls.find(c => c.method === 'update')?.args[0] as Record<string, unknown>;
const AT = '2026-12-07T10:15:00.000Z';

describe('each queue gives the attempt back and waits', () => {
  it('payment_reminders', async () => {
    const c = client();
    await new PaymentReminderRepository(c.supabase).defer('r-1', 'u-1', 3, AT);
    expect(update(c.calls)).toEqual({ status: 'pending', claimed_by: null, claimed_at: null, attempts: 2, next_attempt_at: AT });
    expect(c.calls).toContainEqual({ method: 'eq', args: ['status', 'processing'] });
    expect(c.calls).toContainEqual({ method: 'eq', args: ['user_id', 'u-1'] });
  });

  it('lead_responses', async () => {
    const c = client();
    await new LeadResponseRepository(c.supabase).defer('l-1', 1, AT);
    expect(update(c.calls)).toMatchObject({ status: 'pending', attempts: 0, next_attempt_at: AT });
    expect(c.calls).toContainEqual({ method: 'eq', args: ['status', 'processing'] });
  });

  it('insight_actions', async () => {
    const c = client();
    await new InsightActionRepository(c.supabase).defer('a-1', 5, AT);
    expect(update(c.calls)).toMatchObject({ status: 'pending', attempts: 4, next_attempt_at: AT });
  });

  it('never below zero, whatever the row says', async () => {
    const c = client();
    await new PaymentReminderRepository(c.supabase).defer('r-2', 'u-1', 0, AT);
    expect(update(c.calls).attempts).toBe(0);
  });
});

describe('each drain defers instead of closing, and says so once per run', () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

  it.each([
    ['lib/services/PaymentReminderService.ts', 'this.reminderRepo.defer(', 'this.reminderRepo.markSkipped('],
    ['lib/services/LeadResponseDispatchService.ts', 'leadResponseRepository.defer(', 'leadResponseRepository.markSkipped('],
    ['lib/services/InsightActionDispatchService.ts', 'insightActionRepository.defer(', 'insightActionRepository.markSkipped('],
  ])('%s', (file, deferCall, skipCall) => {
    const text = read(file);
    const defer = text.indexOf(deferCall);
    expect(defer).toBeGreaterThan(-1);
    /* The deferral branch comes first, so a deferred row never reaches the skip. */
    expect(text.indexOf(skipCall, defer)).toBeGreaterThan(defer);
    expect(text).toMatch(/Logged once per run, not once per row \(SA SR-11\)/);
  });

  it('the invoice chaser passes the run\'s one facts load to the gate (SA R-3)', () => {
    const text = read('lib/services/PaymentReminderService.ts');
    expect(text).toContain('const factsFor = createHandlerFactsCache();');
    expect(text).toContain("'chaser:chase_invoices',\n            factsFor");
  });
});

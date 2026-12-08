/**
 * The interval resolver, moved out of the gate (learning loop Phase B, B-1).
 *
 * The gate's claim and the admin double-contact measure must read ONE number
 * per job. These tests pin that `minIntervalFor` (the gate's Postgres text)
 * and `measuredIntervalFor` (the measure's data) agree for every `JOB_KEYS`
 * entry, and that the gate keeps no copy of its own.
 */

import fs from 'fs';
import path from 'path';

/* The sender modules hold the constants; stubbed so no service (or client) loads. */
jest.mock('@/lib/services/ProposalSendService', () => ({ QUOTE_REMINDER_COOLDOWN_DAYS: 7 }));
jest.mock('@/lib/services/LeadResponseDispatchService', () => ({ CHASE_AFTER_MS: 5 * 24 * 60 * 60 * 1000 }));
jest.mock('@/lib/scheduling/abandonedRecovery', () => ({ ONE_PER_ADDRESS_DAYS: 7 }));

const mockError = jest.fn();
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: (...a: unknown[]) => mockError(...a), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { JOB_IDS, JOB_KEYS } from '../jobs';
import { measuredIntervalFor, minIntervalFor } from '../minInterval';

describe('minIntervalFor and measuredIntervalFor agree for every job', () => {
  it.each(JOB_IDS)('%s', async jobId => {
    const text = await minIntervalFor(jobId);
    const measured = await measuredIntervalFor(jobId);
    const kind = JOB_KEYS[jobId].minInterval.kind;

    if (measured.kind === 'hours') {
      expect(text).toBe(`${measured.hours} hours`);
    } else if (measured.kind === 'once_per_entity') {
      expect(text).toBeNull();
      expect(kind === 'once_per_entity' || kind === 'sender_constant').toBe(true);
    } else {
      expect(kind === 'owner_only' || kind === 'never_automatic').toBe(true);
      expect(text).toBe(kind === 'owner_only' ? '0 seconds' : null);
    }
  });
});

describe('the gate text is unchanged by the move', () => {
  it.each([
    ['invoice_chase', '40 hours'],
    ['quote_follow_up', '168 hours'],
    ['lead_enquiry', '120 hours'],
    ['abandoned_checkout', '168 hours'],
    ['client_rebook', '168 hours'],
    ['client_win_back', '168 hours'],
    ['intake_chase', '24 hours'],
    ['booking_reminder', null],
    ['client_reply', null],
    ['email_enquiry', null],
    ['invoice_delivery', '0 seconds'],
    ['refund', '0 seconds'],
  ] as const)('%s → %s', async (jobId, expected) => {
    expect(await minIntervalFor(jobId)).toBe(expected);
  });

  it('an unknown sender constant is once per entity, logged (fail strict)', async () => {
    const original = JOB_KEYS.lead_enquiry.minInterval;
    (JOB_KEYS as Record<string, { minInterval: unknown }>).lead_enquiry.minInterval = {
      kind: 'sender_constant',
      constant: 'NOT_A_CONSTANT',
      module: 'nowhere',
    };
    try {
      expect(await minIntervalFor('lead_enquiry')).toBeNull();
      expect(await measuredIntervalFor('lead_enquiry')).toEqual({ kind: 'once_per_entity' });
      expect(mockError).toHaveBeenCalledWith(
        expect.objectContaining({ jobId: 'lead_enquiry', constant: 'NOT_A_CONSTANT' }),
        expect.any(String)
      );
    } finally {
      (JOB_KEYS as Record<string, { minInterval: unknown }>).lead_enquiry.minInterval = original;
    }
  });
});

describe('the gate keeps no copy', () => {
  it('preSendGate.ts imports minIntervalFor and defines none', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'preSendGate.ts'), 'utf8');
    expect(source).toMatch(/import \{ minIntervalFor \} from '\.\/minInterval';/);
    expect(source).not.toMatch(/function\s+minIntervalFor\s*\(/);
    expect(source).not.toMatch(/QUOTE_REMINDER_COOLDOWN_DAYS|CHASE_AFTER_MS|ONE_PER_ADDRESS_DAYS/);
  });
});

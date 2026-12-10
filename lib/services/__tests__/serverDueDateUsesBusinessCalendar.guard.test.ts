/**
 * An invoice raised on the server is due on the business's calendar, never a day short of its terms.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Invoice SA review, item a. `dueDateFromTerms` steps from the UTC date, so a
 * quote accepted or a milestone billed between local midnight and about 02:00
 * or 03:00 in Israel started from yesterday: the invoice was due one day short
 * of the terms the client agreed to. The reminders follow the printed date, so
 * the date itself has to be right.
 *
 * The three quote-acceptance sites and the manual stage-billing site now count
 * with `dueDateKeyForTerms(days, zone)`, the zone from
 * `user_preferences.timezone`. Pinned at source level (both services reach the
 * PDF renderer, which Jest cannot load), with the arithmetic proven directly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { dueDateFromTerms, dueDateKeyForTerms } from '@/lib/payments/paymentTerms';

const code = (file: string) =>
  readFileSync(join(process.cwd(), file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/[^\n]*$/gm, '');

describe('the server counts terms from the business date', () => {
  it('ProposalAcceptanceService: no UTC-dated due date left, one helper reading the stored zone', () => {
    const src = code('lib/services/ProposalAcceptanceService.ts');
    expect(src).not.toMatch(/dueDateFromTerms\(/);
    expect(src).toMatch(/async function dueDateForTerms\(userId: string, termsDays: number\)/);
    expect(src).toMatch(/userPreferencesRepository\.findTimezone\(userId\)[\s\S]{0,120}dueDateKeyForTerms\(termsDays, safeTimezone\(storedZone\)\)/);
    /* The first plan stage, the invoice, and the invoice's reminders. */
    expect(src).toMatch(/const firstDue = await dueDateForTerms\(proposal\.user_id, await termsDaysFor\(proposal\)\)/);
    expect(src).toMatch(/const dueDate = await dueDateForTerms\(proposal\.user_id, termsDays\)/);
    expect(src).toMatch(/due_date: dueDate,/);
  });

  it('PaymentStageBillingService: the manual path uses the business zone; the dated path keeps the stage date', () => {
    const src = code('lib/services/PaymentStageBillingService.ts');
    expect(src).not.toMatch(/dueDateFromTerms\(/);
    expect(src).toMatch(
      /options\.dueDate \|\|\s*dueDateKeyForTerms\(termsDays, safeTimezone\(\(await userPreferencesRepository\.findTimezone\(userId\)\)\.data\)\)/
    );
  });
});

describe('the arithmetic', () => {
  it('23:30 UTC is already tomorrow in Jerusalem: 30-day terms land a day later than the UTC count', () => {
    const now = new Date('2026-12-09T23:30:00.000Z');
    expect(dueDateKeyForTerms(30, 'Asia/Jerusalem', now)).toBe('2027-01-09');
    /* The old count: one day short. */
    expect(dueDateFromTerms(30, now)).toBe('2027-01-08');
  });

  it('a zone that cannot be read counts in UTC, exactly as before', () => {
    const now = new Date('2026-12-09T23:30:00.000Z');
    expect(dueDateKeyForTerms(30, 'UTC', now)).toBe(dueDateFromTerms(30, now));
  });
});

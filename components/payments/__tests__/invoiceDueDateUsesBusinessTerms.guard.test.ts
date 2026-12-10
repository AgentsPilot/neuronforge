/**
 * The new-invoice dialog pre-fills the due date from the BUSINESS's terms, on the BUSINESS's calendar.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * It pre-filled today + 30 and `net_30` for everyone, while production holds
 * businesses on 7-day and 45-day terms, and it computed the date with
 * `toISOString()`: the UTC date, which after local midnight in Israel is still
 * yesterday, so the due date (and every reminder hung on it) came out a day
 * early.
 *
 * The dialog has no seam for a render test of this (the pre-fill runs inside
 * an open transition with four fetches), so the wiring is pinned at source
 * level and the date arithmetic is tested directly on `dueDateKeyForTerms`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { dueDateKeyForTerms } from '@/lib/payments/paymentTerms';

const source = readFileSync(join(process.cwd(), 'components/payments/InvoiceModal.tsx'), 'utf8');
/* Comments out, so the explanation of the old bug cannot satisfy or trip a check. */
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*$/gm, '');

describe('the dialog reads the business terms and the business timezone', () => {
  it("reads invoice_payment_terms_days from the invoice-settings answer it already fetches", () => {
    expect(code).toContain("fetch('/api/business-os/invoice-settings'");
    expect(code).toMatch(/result\.data\?\.invoice_payment_terms_days/);
    expect(code).toMatch(/setBusinessTermsDays\(/);
  });

  it('takes the timezone from useLanguage (user_preferences.timezone)', () => {
    expect(code).toMatch(/const \{[^}]*\btimezone\b[^}]*\} = useLanguage\(\)/);
  });

  it('every pre-filled due date goes through dueDateKeyForTerms with that timezone', () => {
    const calls = code.match(/dueDateKeyForTerms\([^)]*\)/g) ?? [];
    // The open reset, the late-arriving terms, and the presets.
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) expect(call).toMatch(/,\s*timezone\)$/);
  });

  it('no due date is computed from the UTC date or a fixed thirty days any more', () => {
    expect(code).not.toMatch(/toISOString\(\)/);
    expect(code).not.toMatch(/getDate\(\)\s*\+\s*30/);
  });

  it("the owner's pick wins: choosing a preset or a date stops the pre-fill", () => {
    expect(code).toMatch(/if \(!isOpen \|\| businessTermsDays === null \|\| dueDateChosenRef\.current\) return;/);
    const presetFn = code.slice(code.indexOf('const selectDueDatePreset'), code.indexOf('const addLineItem'));
    expect(presetFn).toContain('dueDateChosenRef.current = true;');
    expect(code).toMatch(/onChange=\{\(e\) => \{\s*dueDateChosenRef\.current = true;\s*setFormData\(prev => \(\{ \.\.\.prev, due_date: e\.target\.value \}\)\);/);
  });
});

describe('dueDateKeyForTerms counts the business’s days', () => {
  it('Israel just after local midnight: starts from the local day, not UTC yesterday', () => {
    // 2026-12-09 23:30 UTC is 2026-12-10 01:30 in Jerusalem.
    const now = new Date('2026-12-09T23:30:00.000Z');
    expect(dueDateKeyForTerms(7, 'Asia/Jerusalem', now)).toBe('2026-12-17');
    // The UTC calendar would have said the 16th: one day early.
    expect(dueDateKeyForTerms(7, 'UTC', now)).toBe('2026-12-16');
  });

  it('west of UTC in the evening: still the local day', () => {
    // 2026-12-10 03:00 UTC is 2026-12-09 22:00 in New York.
    expect(dueDateKeyForTerms(30, 'America/New_York', new Date('2026-12-10T03:00:00.000Z'))).toBe('2027-01-08');
  });

  it('45-day terms and due on receipt', () => {
    const now = new Date('2026-12-09T10:00:00.000Z');
    expect(dueDateKeyForTerms(45, 'Asia/Jerusalem', now)).toBe('2027-01-23');
    expect(dueDateKeyForTerms(0, 'Asia/Jerusalem', now)).toBe('2026-12-09');
  });

  it('the custom preset (-1) counts as today, never in the past', () => {
    expect(dueDateKeyForTerms(-1, 'Asia/Jerusalem', new Date('2026-12-09T10:00:00.000Z'))).toBe('2026-12-09');
  });
});

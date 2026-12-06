/**
 * One cooldown rule, and every uncertain case evaluates.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS RULE IS WORTH PINNING
 *
 * It decides two paths that used to disagree. `BaseDetector.isOnCooldown` was
 * corrected on 2026-11-15 to measure from `detected_at` and to never suppress
 * an open finding; `InsightPrioritizer.applyCooldowns` kept asking the older
 * question of `last_surfaced_at`, which every dashboard GET stamps. So opening
 * My Advisor dropped the next detection before `createBatch` and
 * `restateIfChanged` never ran: the card kept its first wording and amount
 * while the invoices behind it were paid. A refund card read "4 refunds, 36.4%"
 * against a real seven of seventeen, with `surface_count` at 60.
 *
 * The asymmetry in the last three cases is the design, not caution. A detection
 * wrongly allowed refreshes a row the owner can see. A detection wrongly
 * suppressed leaves a stale figure on screen with nothing to reveal it. Those
 * costs are not equal, so every unknown fails toward evaluating.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { mayRaiseAgain } from '../mayRaiseAgain';

const NOW = new Date('2026-12-04T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();

describe('mayRaiseAgain', () => {
  it('allows a detection when nothing was ever raised', () => {
    expect(mayRaiseAgain(null, 48, NOW)).toBe(true);
    expect(mayRaiseAgain(undefined, 48, NOW)).toBe(true);
  });

  it('suppresses a detection inside the window of a closed finding', () => {
    expect(mayRaiseAgain({ status: 'resolved', detected_at: ago(24) }, 48, NOW)).toBe(false);
  });

  it('allows it once the window has passed', () => {
    expect(mayRaiseAgain({ status: 'resolved', detected_at: ago(49) }, 48, NOW)).toBe(true);
  });

  it('treats the boundary as passed, so a weekly card is not delayed to eight days', () => {
    expect(mayRaiseAgain({ status: 'resolved', detected_at: ago(48) }, 48, NOW)).toBe(true);
  });

  describe('an open finding is never on cooldown', () => {
    /*
     * THE BUG, pinned per status. Its figures have to follow the data, and the
     * path that updates them starts with the detector being allowed to run.
     */
    it.each(['new', 'viewed', 'snoozed'])('%s is still evaluated', status => {
      expect(mayRaiseAgain({ status, detected_at: ago(1) }, 336, NOW)).toBe(true);
    });

    it('including a snoozed one, whose figures must be right when the snooze ends', () => {
      expect(mayRaiseAgain({ status: 'snoozed', detected_at: ago(1) }, 336, NOW)).toBe(true);
    });
  });

  describe('a closed status does get the cooldown', () => {
    it.each(['dismissed', 'acted', 'automated', 'resolved'])('%s is suppressed in window', status => {
      expect(mayRaiseAgain({ status, detected_at: ago(1) }, 48, NOW)).toBe(false);
    });
  });

  it('falls back to created_at for a row written before detected_at existed', () => {
    expect(mayRaiseAgain({ status: 'resolved', created_at: ago(1) }, 48, NOW)).toBe(false);
    expect(mayRaiseAgain({ status: 'resolved', created_at: ago(99) }, 48, NOW)).toBe(true);
  });

  it('prefers detected_at over created_at when both are present', () => {
    /* Raised recently on an old row: the recent finding is what counts. */
    expect(
      mayRaiseAgain({ status: 'resolved', detected_at: ago(1), created_at: ago(500) }, 48, NOW)
    ).toBe(false);
  });

  describe('every unknown evaluates rather than suppresses', () => {
    it('a row with neither stamp', () => {
      expect(mayRaiseAgain({ status: 'resolved' }, 48, NOW)).toBe(true);
    });

    it('an unparseable stamp', () => {
      expect(mayRaiseAgain({ status: 'resolved', detected_at: 'not a date' }, 48, NOW)).toBe(true);
    });

    it('a nonsensical window', () => {
      expect(mayRaiseAgain({ status: 'resolved', detected_at: ago(1) }, 0, NOW)).toBe(true);
      expect(mayRaiseAgain({ status: 'resolved', detected_at: ago(1) }, -5, NOW)).toBe(true);
      expect(mayRaiseAgain({ status: 'resolved', detected_at: ago(1) }, NaN, NOW)).toBe(true);
    });

    it('a null status, which is not an open finding but is not evidence either', () => {
      expect(mayRaiseAgain({ status: null, detected_at: ago(99) }, 48, NOW)).toBe(true);
    });
  });
});

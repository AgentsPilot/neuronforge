/**
 * A sender's stretch of an invoice's life, and which stretch holds a day.
 *
 * Moved out of `senderOrder.ts` unchanged (2026-12-11) so a CLIENT surface can
 * use the same rule: the Money page's order timeline says who is chasing an
 * overdue invoice, and must say what the `invoice_unpaid` card says.
 * `senderOrder` pulls the chaser, agent and advisor registries in; this file
 * pulls nothing, so the browser bundle stays clean. `senderOrder` re-exports
 * both names, so every existing import keeps working.
 *
 * @module lib/business-os/jobs/senderWindow
 */

import type { SenderId } from './jobs';

/** One sender's stretch of an invoice's life, in days past due. */
export interface SenderWindow {
  sender: SenderId;
  /** Exclusive lower bound; `null` means from before the due date. */
  afterDay: number | null;
  /** Inclusive upper bound; `null` means no end. */
  throughDay: number | null;
}

/**
 * The window holding this day, or null when no automatic sender reaches it
 * (the owner's). A day we cannot read is the owner's: an item we cannot place
 * in time is one we must not hide.
 */
export function windowForDay(windows: readonly SenderWindow[], ageDays: number): SenderWindow | null {
  if (!Number.isFinite(ageDays)) return null;
  for (const window of windows) {
    const afterStart = window.afterDay === null || ageDays > window.afterDay;
    const beforeEnd = window.throughDay === null || ageDays <= window.throughDay;
    if (afterStart && beforeEnd) return window;
  }
  return null;
}

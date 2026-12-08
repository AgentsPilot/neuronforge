/**
 * Verbs that email a client as a side effect are declared (SA finding N-7,
 * slice 4 carry C4-4, Learning Loop Phase A slice 5a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The J-R9 guard (`everySenderHasAJob.guard.test.ts`) counts catalogue verbs
 * with `risk: 'send'`. A verb that cancels a booking and in passing emails the
 * client is `risk: 'update'`, so it was invisible, and it can be run from chat
 * or by any agent a user builds.
 *
 * This reads `MutateExecutor`'s handler table, finds every handler whose body
 * reaches a client sender (the booking lifecycle, the booking emails, the
 * transport, the session billing, the payment settlement, or one of the send
 * functions), and holds the set equal, both ways, to
 * `CATALOG_SEND_VERB_JOBS` plus `CATALOG_SIDE_EFFECT_SENDS`. A new handler that
 * starts emailing a client is a failing test until its job is declared. The
 * `risk` field is not touched (S4-D2: it would move `CATALOG_VERSION`).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { CATALOG_SEND_VERB_JOBS, CATALOG_SIDE_EFFECT_SENDS, isJobId } from '../jobs';

const SOURCE = readFileSync(join(process.cwd(), 'lib/business-os/bizql/mutate/MutateExecutor.ts'), 'utf8');

/** Names whose call reaches a client. Classified per function, never per file (N-7). */
const REACHES_A_CLIENT = [
  'cancelBooking',
  'createBooking',
  'rescheduleBooking',
  'deleteBooking',
  'sendIntakeForm',
  'BookingEmailService',
  'billSessionOnCompletion',
  'settleInvoicePaid',
  'performEmail',
  'sendEmail(',
  'sendBookingLink',
  'sendPortalDoor',
  'sendOneRecovery',
  'sendInvoiceChase',
  'sendInvoice(',
  'sendProposal',
  'sendQuoteReminder',
] as const;

/** `<entity>.<verb>` -> handler body, comments removed so prose is not a call. */
function handlerBodies(source: string): Record<string, string> {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
  const lines = code.slice(code.indexOf('const HANDLERS')).split('\n');
  const bodies: Record<string, string> = {};
  let entity: string | null = null;
  let verb: string | null = null;
  for (const line of lines) {
    const entityStart = /^ {2}([a-z_]+): \{\s*$/.exec(line);
    if (entityStart) {
      entity = entityStart[1];
      verb = null;
      continue;
    }
    if (/^};/.test(line)) break;
    const verbStart = /^ {4}([a-z_]+): (async|\()/.exec(line);
    if (verbStart && entity) {
      verb = `${entity}.${verbStart[1]}`;
      bodies[verb] = '';
    }
    if (verb) bodies[verb] += `${line}\n`;
  }
  return bodies;
}

function reachingHandlers(source: string): string[] {
  return Object.entries(handlerBodies(source))
    .filter(([, body]) => REACHES_A_CLIENT.some(name => body.includes(name)))
    .map(([verb]) => verb)
    .sort();
}

describe('side-effect sends are declared (N-7)', () => {
  const reaching = reachingHandlers(SOURCE);
  const declared = [...Object.keys(CATALOG_SEND_VERB_JOBS), ...Object.keys(CATALOG_SIDE_EFFECT_SENDS)].sort();

  it('the scan reads a non-trivial handler table (the parser is not broken)', () => {
    expect(Object.keys(handlerBodies(SOURCE)).length).toBeGreaterThan(40);
    expect(reaching).toContain('invoices.remind');
  });

  it('every handler that reaches a client is declared, and every declared verb still reaches one', () => {
    expect(reaching.filter(verb => !declared.includes(verb))).toEqual([]);
    expect(declared.filter(verb => !reaching.includes(verb))).toEqual([]);
  });

  it('the two maps do not overlap: a send verb is not also a side effect', () => {
    const both = Object.keys(CATALOG_SIDE_EFFECT_SENDS).filter(verb => verb in CATALOG_SEND_VERB_JOBS);
    expect(both).toEqual([]);
  });

  it('every side effect names a real job or says it is a notice', () => {
    for (const [verb, job] of Object.entries(CATALOG_SIDE_EFFECT_SENDS)) {
      expect([verb, job === 'notice' || isJobId(job)]).toEqual([verb, true]);
    }
  });

  it('fixture: a new handler that starts emailing a client fails until declared', () => {
    const fixture = `${SOURCE.slice(0, SOURCE.indexOf('\n  bookings: {', SOURCE.indexOf('const HANDLERS')) + 1)}  bookings: {\n    nudge: async (q, _data, ctx) => {\n      await BookingEmailService.sendBookingConfirmation('b', ctx.userId, {});\n    },\n  },\n};\n`;
    expect(reachingHandlers(fixture)).toContain('bookings.nudge');
    expect(declared).not.toContain('bookings.nudge');
  });
});

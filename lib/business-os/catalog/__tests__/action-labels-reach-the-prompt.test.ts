/**
 * An action the planner cannot read the name of is an action it will invent
 * around.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured on the owner's live account, 2026-12-10:
 *
 *   "send Tal Omer the intake form"            → steps[1]: 'emails' has no
 *   "שלח לטל עומר את טופס הקליטה"                action 'send'. Available: none.
 *   "envía a Tal Omer un enlace para reservar" → unknown relation
 *                                                'links.contact'.
 *
 * The validator caught both, so the turns died rather than misbehaved. But
 * `bookings.send_intake` is labelled "ask the client for their intake form" and
 * `contacts.invite` is labelled "enviar una invitación para reservar" — almost
 * the Spanish request verbatim. The planner was reaching for the wrong door
 * because the right one had no sign on it: the `a:` line rendered keys and
 * flags, and nothing else.
 *
 * It bites hardest in Hebrew and Spanish, because the KEY is English and the
 * label is the only translated thing an action carries. And the planner's own
 * `CALLING_RULES` has been saying "if an action's LABEL describes what the user
 * is asking, call it" about a label it had never been shown.
 *
 * Third time the fix has been "render the labels we already have": derived
 * fields were unfindable until theirs were rendered, and entities until their
 * aliases went on the header line.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { renderCatalogForPrompt, catalogPromptVersion } from '@/lib/business-os/bizql/planner/catalogPrompt';
import { CATALOG } from '@/lib/business-os/catalog';
import { DOOR_TASK } from '@/lib/email/templates/portal-door';

const line = (prompt: string, entity: string): string =>
  prompt
    .split('\n')
    .slice(prompt.split('\n').findIndex((l) => l.startsWith(`${entity} (`)))
    .find((l) => l.trimStart().startsWith('a: '))!;

describe('the two doors the planner could not find', () => {
  it('shows bookings.send_intake by what it does, in each language', () => {
    for (const [language, words] of [
      ['en', 'ask the client for their intake form'],
      ['he', 'בקש מהלקוח למלא טופס קליטה'],
      ['es', 'pedir al cliente el formulario de admisión'],
    ] as const) {
      const prompt = renderCatalogForPrompt({ entities: ['bookings'], includeActions: true, language });
      expect(line(prompt, 'bookings')).toContain(`send_intake "${words}"`);
    }
  });

  it('shows contacts.invite as the LINK it sends, in each language', () => {
    /*
     * The label had to change too, and the measurement is why. Once labels
     * were rendered, "send Tal Omer a link to book a time" and "envía a Tal
     * Omer un enlace para reservar" still missed this action: it was called
     * "send a booking invite", and nobody types "invite". The email it sends
     * is a link to the owner's diary, so the label now says both.
     */
    for (const [language, words] of [
      ['en', 'send a link to book a time: a booking invite'],
      ['he', 'שליחת קישור לקביעת תור, הזמנה לקבוע פגישה'],
      ['es', 'enviar un enlace para reservar: una invitación a reservar'],
    ] as const) {
      const prompt = renderCatalogForPrompt({ entities: ['contacts'], includeActions: true, language });
      expect(line(prompt, 'contacts')).toContain(`invite "${words}"`);
    }
  });
});

describe('how the label is rendered', () => {
  it('keeps the flags, required and optional fields exactly where they were', () => {
    const prompt = renderCatalogForPrompt({ entities: ['contacts'], includeActions: true });
    // The label sits between the key and the parenthesis, so everything the
    // model already relied on is untouched.
    expect(line(prompt, 'contacts')).toMatch(/send_portal_door "[^"]+"\(send,req=contact_id\+door/);
  });

  it('names every portal door, because a parameter has nowhere to declare an enum', () => {
    /*
     * The hazard labels created. `req=contact_id+door` says `door` is required
     * and not that it is closed, so the moment this action became findable the
     * planner filled it with free text ("טופס קליטה"). It is `send` risk with
     * no confirmation, so the list belongs where the model will read it.
     *
     * Read off `portal-door.ts` rather than retyped, so a new door fails here
     * instead of being quietly unavailable to the chat.
     */
    const doors = ['book', ...Object.keys(DOOR_TASK)];

    for (const language of ['en', 'he', 'es'] as const) {
      const rendered = line(
        renderCatalogForPrompt({ entities: ['contacts'], includeActions: true, language }),
        'contacts'
      );
      const label = rendered.match(/send_portal_door "([^"]+)"/)![1];

      for (const door of doors) expect(label).toContain(door);
    }
  });

  it('says nothing extra when the label only repeats the key', () => {
    // Same test the enum labels use: `reschedule` labelled "reschedule" earns
    // no tokens. The rendering is per reader, and a catalog of 33 entities is
    // already 69% of what a question costs.
    const prompt = renderCatalogForPrompt({ entities: ['bookings'], includeActions: true });
    expect(line(prompt, 'bookings')).toContain('reschedule(');
    expect(line(prompt, 'bookings')).not.toContain('reschedule "reschedule"');
  });

  it('falls back to English rather than dropping the name', () => {
    // A language with no translation must still get a sign on the door.
    const prompt = renderCatalogForPrompt({ entities: ['bookings'], includeActions: true, language: 'fr' });
    expect(line(prompt, 'bookings')).toContain('send_intake "ask the client for their intake form"');
  });

  it('every declared action now reaches the prompt with a label or a bare key', () => {
    // Guards the renderer against a label shape it cannot read: an action whose
    // key vanished would be a door removed, not a door renamed.
    const prompt = renderCatalogForPrompt({ includeActions: true });
    for (const entity of Object.values(CATALOG.entities)) {
      for (const key of Object.keys(entity.actions ?? {})) {
        expect(prompt).toContain(key);
      }
    }
  });
});

describe('the plan cache', () => {
  it('is keyed on a presentation that now differs per language', () => {
    // `catalogPromptVersion` exists because a change to this rendering changes
    // every plan the model produces. Action labels are translated, so the three
    // languages are three prompts and must never share a cached plan.
    const [en, he, es] = (['en', 'he', 'es'] as const).map((l) => catalogPromptVersion(l));
    expect(new Set([en, he, es]).size).toBe(3);
  });
});

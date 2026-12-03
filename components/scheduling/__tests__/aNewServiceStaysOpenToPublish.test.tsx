/**
 * @jest-environment jsdom
 *
 * A service you just created stays open, so you can publish it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Reported by the owner: adding a service in the settings dialog put it in the
 * list and closed the row, so the only way to publish the thing they had just
 * finished describing was to find it again, click it, and press Publish.
 *
 * The rule already existed in this file, written on the EDIT path:
 *
 *   "The service stays open. Saving used to close the panel and empty the
 *    form — which read as 'done', when saving is only half of it: an edited
 *    service goes back to DRAFT and reaches nobody until it is published.
 *    Closing the panel took away the publish button at the exact moment it
 *    mattered."
 *
 * A new service is saved as `is_active: false, status: 'draft'`, so every word
 * of that applies to it too. The create path simply never got it.
 *
 * The open is deferred until the refreshed list carries the row, because the
 * SERVER shapes what it stored — a quote has its price nulled, a service that
 * needs no time has its duration dropped — and the editor must show the record
 * rather than what was typed at it.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react';
import type { SchedulingService } from '@/lib/repositories/SchedulingRepository';

/*
 * The REAL English dictionary, not a hand-kept copy of a few keys.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This mock used to carry a `COPY` map of the handful of keys the test drives,
 * and `?? key` for everything else. That held only while the components under
 * test said most of their words in literals. The service wizard was then wired
 * to `t()` — 131 keys — and every assertion here that looks for real copy
 * ("Continue", "What your client does") started reading a dotted key instead,
 * because no hand-kept map could know about keys added later.
 *
 * Resolving against `en` fixes the whole class: a key added to the dictionary
 * is understood here the moment it exists, and the test now asserts the copy
 * that actually ships rather than a fixture's idea of it. A missing key still
 * falls through to the key itself, so a genuinely absent string still fails
 * loudly.
 *
 * `require` inside the factory, not a module-scope import: `jest.mock` is
 * hoisted above the imports, so a closed-over binding would be undefined.
 * ─────────────────────────────────────────────────────────────────────────────
 */
jest.mock('@/lib/business-os/LanguageContext', () => {
  const { en } = require('@/lib/business-os/translations/en');

  return {
    useLanguage: () => ({
      t: (key: string, vars?: Record<string, string | number>) => {
        let text: string = en[key] ?? key;
        if (vars) {
          for (const [name, value] of Object.entries(vars)) {
            text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(value));
          }
        }
        return text;
      },
      isRTL: false,
      language: 'en',
      currencyCode: 'ILS',
      businessCurrency: 'ILS',
      formatCurrency: (value: number) => `₪${value}`,
    }),
  };
});

jest.mock('@/components/ui/select', () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectValue: () => <span />,
}));

jest.mock('@/components/business-os/setup/ClientJourneyStrip', () => ({
  ClientJourneyStrip: () => <div data-testid="journey" />,
}));

import { SchedulingServicesList } from '../SchedulingServicesList';

const CREATED_ID = 'svc-created';

/** What the server stored, which is not quite what was typed at it. */
const CREATED = {
  id: CREATED_ID,
  service_name: 'Deep tissue massage',
  description: null,
  duration_minutes: 60,
  buffer_minutes: 0,
  price: 250,
  currency: 'ILS',
  /* The reason this test exists: a new service is a DRAFT. */
  status: 'draft',
  is_active: false,
  is_scheduled: true,
  sale_mode: 'direct',
  collection: 'invoice',
  payment_type: 'full',
  installment_count: 1,
  installment_frequency: 'monthly',
  first_payment_due: 'on_booking',
  first_payment_days: 0,
} as unknown as SchedulingService;

const settle = () => act(async () => { await Promise.resolve(); });

/**
 * The list, with the parent's refresh wired the way the real one is: the
 * component asks through `onServicePublished`, and the parent answers by
 * handing back a list that now contains the new row.
 */
function renderList() {
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ success: true, service: { id: CREATED_ID } }),
    } as Response)
  ) as unknown as typeof fetch;

  function Harness() {
    const [services, setServices] = React.useState<SchedulingService[]>([]);
    return (
      <SchedulingServicesList
        services={services}
        showAddButton
        processorReady
        intakeEnabled={false}
        onServicePublished={() => setServices([CREATED])}
      />
    );
  }

  render(<Harness />);
}

/**
 * Add a service and save it, which is the flow both cases are about.
 *
 * BOTH fields are filled, and that is load-bearing: Save is
 * `disabled={saving || nameMissing || descriptionMissing || …}`, so a fixture
 * that types only a name never saves at all. An earlier draft of this test did
 * exactly that and still passed, because the value it asserted on was the one
 * it had just typed into the row that never closed. The assertions below now
 * read a figure only the SERVER could have supplied.
 */
async function createService() {
  /* 'New Service' — the shipped copy for `scheduling.new_service`. The old
     mock asserted "Add a service", which was only ever a fixture's invention;
     resolving the real dictionary showed the button has never said that. */
  fireEvent.click(screen.getByText('New Service'));
  await settle();
  fireEvent.click(screen.getByText('Skip, I will fill in the steps myself'));
  await settle();

  const name = document.querySelector('input[type="text"]') as HTMLInputElement;
  expect(name).toBeTruthy();
  fireEvent.change(name, { target: { value: 'Typed name' } });

  const description = document.querySelector('textarea') as HTMLTextAreaElement;
  expect(description).toBeTruthy();
  fireEvent.change(description, { target: { value: 'Typed description' } });
  await settle();

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * CONTINUE IS WHAT SAVES, because the editor is a wizard now.
   *
   * There was a single `Save` on the old one-page panel. The wizard asks four
   * questions in turn, and the step footer saves whatever has changed before
   * moving on — "Saved as a draft as you go" is the note beside it. So the
   * press that files the new service is the first Continue, and the final step
   * offers "Keep as a draft" for a row with nothing left to answer.
   *
   * Driving it through Continue is also the honest fixture: it is the control
   * an owner actually presses to create a service.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const save = screen.getByText('Continue').closest('button') as HTMLButtonElement;
  expect(save.disabled).toBe(false);

  fireEvent.click(save);
  await settle();
  await settle();
}

afterEach(() => {
  /*
   * EXPLICIT, because auto-cleanup is not on in this project's setup.
   *
   * Without it the previous test's DOM is still in the document, and
   * `document.querySelector('input')` returns the editor left open by the case
   * before — so the second test typed into a detached form, the Save button of
   * the live one stayed disabled, and the failure looked like "fetch was never
   * called" rather than "you are driving the wrong render".
   */
  cleanup();
  jest.clearAllMocks();
});

describe('after saving a new service', () => {
  it('the editor is open on it, rather than collapsed into the list', async () => {
    renderList();
    await createService();

    /*
     * Asserted on what the SERVER stored, never on what was typed: the fixture
     * types "Typed name" and the created record comes back as "Deep tissue
     * massage" at 250. A row that merely failed to close would still be
     * holding the typed text, which is the trap this wording exists to avoid.
     */
    const shown = () =>
      Array.from(document.querySelectorAll('input')).map(input => (input as HTMLInputElement).value);

    expect(shown()).toContain('Deep tissue massage');
    expect(shown()).not.toContain('Typed name');

    /*
     * The price is the second proof, and it is one question further in: the
     * wizard asks what the service is, then what it costs. Stepping to it is
     * part of the assertion rather than a detour — a row that had merely
     * failed to close would carry the typed values here too.
     */
    fireEvent.click(screen.getByText('Continue').closest('button') as HTMLButtonElement);
    await settle();
    expect(shown()).toContain('250');
  });

  it('saved it as a draft, which is why staying open matters', async () => {
    renderList();
    await createService();

    const posted = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => String(url).includes('/api/scheduling/services') && init?.method === 'POST'
    );
    expect(posted).toBeTruthy();

    /* Saved as a draft, which is the whole reason it must stay open. */
    expect(JSON.parse(posted![1].body)).toMatchObject({ status: 'draft', is_active: false });
  });
});

describe('the source rule', () => {
  const source = require('fs').readFileSync(
    require('path').join(process.cwd(), 'components', 'scheduling', 'SchedulingServicesList.tsx'),
    'utf8'
  );

  it('defers the open until the refreshed list carries the row', () => {
    /*
     * Anchored to the start of a line, because `toContain` matched the call
     * perfectly well while it was COMMENTED OUT — found when the fix was
     * disabled on purpose to check this file could fail at all, and three of
     * these cases stayed green.
     */
    expect(source).toMatch(/^\s*setOpenAfterCreateId\(newServiceId\);$/m);
    expect(source).toContain('const created = services.find(service => service.id === openAfterCreateId);');
    expect(source).toContain('if (!created) return;');
  });

  it('reuses startRowEdit rather than writing the mapping a third time', () => {
    const effect = source.slice(source.indexOf('if (!openAfterCreateId) return;'));
    expect(effect.slice(0, 400)).toContain('startRowEdit(created);');
  });

  it('clears the id as it is consumed, so a later refresh cannot reopen it', () => {
    const effect = source.slice(source.indexOf('if (!openAfterCreateId) return;'));
    expect(effect.slice(0, 400)).toContain('setOpenAfterCreateId(null);');
  });
});

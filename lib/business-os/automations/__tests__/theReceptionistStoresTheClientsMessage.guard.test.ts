/**
 * The receptionist stores the client's actual message on the rows the card
 * reads, on both mail providers (ClickUp 1gaepaw148e).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The card used to depend on `decision.quote`, an optional model output that
 * was empty on 8 of 19 rows in a month. The words now come from the step6
 * fetch itself, verbatim, into `crm_activities.client_message`.
 *
 * Pinned:
 *   - step11 (reply_drafted) and step13 (reply_needs_owner) write
 *     `client_message` from `{{full_message.emails.0.body}}`, on both plans;
 *   - step6 really is the fetch that produces `full_message` at full content;
 *   - step8 names `quote` as required and tells the model so;
 *   - the catalog lets an agent write the field, so the write is not refused.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { CATALOG } from '@/lib/business-os/catalog';

const PLANS = join(process.cwd(), 'lib/business-os/automations/agents');
const GMAIL = 'draftClientReplies.steps.json';
const OUTLOOK = 'draftClientRepliesOutlook.steps.json';

type Step = Record<string, unknown>;

function allSteps(file: string): Step[] {
  const plan = JSON.parse(readFileSync(join(PLANS, file), 'utf-8')) as Step[];
  const out: Step[] = [];
  const walk = (steps: Step[]) => {
    for (const step of steps) {
      out.push(step);
      const scatter = step.scatter as Record<string, unknown> | undefined;
      if (scatter && Array.isArray(scatter.steps)) walk(scatter.steps as Step[]);
      for (const key of ['steps', 'else_steps']) {
        if (Array.isArray(step[key])) walk(step[key] as Step[]);
      }
    }
  };
  walk(plan);
  return out;
}

function stepById(file: string, id: string): Step {
  const found = allSteps(file).find(s => s.step_id === id);
  if (!found) throw new Error(`${file}: no ${id}`);
  return found;
}

const BODY = '{{full_message.emails.0.body}}';

describe.each([GMAIL, OUTLOOK])('%s stores the client\'s own message', file => {
  it('fetches the whole message at step6 into full_message', () => {
    const step6 = stepById(file, 'step6');
    expect(step6.action).toBe('search_emails');
    expect(step6.output_variable).toBe('full_message');
    expect((step6.params as Step).content_level).toBe('full');
  });

  it.each([
    ['step11', 'reply_drafted'],
    ['step13', 'reply_needs_owner'],
  ])('%s (%s) writes client_message from that fetch', (id, type) => {
    const step = stepById(file, id);
    expect(step.action).toBe('create_activities');
    const data = (step.params as Step).data as Step;
    expect(data.activity_type).toBe(type);
    expect(data.client_message).toBe(BODY);
    /* The old quote-and-note description stays, for the split the card reads. */
    expect(data.description).toBe('{{decision.quote}}\n\n{{decision.reason}}');
  });

  it('step8 requires the quote and says so where the model reads it', () => {
    const schema = stepById(file, 'step8').output_schema as {
      required: string[];
      properties: Record<string, { description?: string }>;
    };
    expect(schema.required).toEqual(expect.arrayContaining(['outcome', 'reason', 'quote']));
    /* The top-level list is not shown to the model; the description is. */
    expect(schema.properties.quote.description).toMatch(/^REQUIRED/);
  });
});

describe('the catalog lets an agent write client_message', () => {
  it('is a writable, optional field on activities.create', () => {
    const entity = CATALOG.entities.activities;
    expect(entity.fields.client_message).toMatchObject({ column: 'client_message', writable: true });
    expect(entity.actions?.create?.optionalFields).toContain('client_message');
  });
});

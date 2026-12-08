/**
 * The receptionist tells the owner about a new email enquiry, and only the owner.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 3 (A4-R1 to A4-R6, SA R-8, C-9, owner decision
 * OQ-14). When the mailbox agent files a stranger's email as an enquiry, a new
 * last step in that branch calls `alert_owner_of_enquiry_contacts`, which emails
 * the OWNER the website lead alert. Pinned here, on both mailbox variants:
 *
 *   · the step exists, in the stranger branch, after the enquiry flag (`step5e`)
 *     so the flag it reads already exists, and last, so nothing it does can
 *     stop the mailbox label that prevents a second triage;
 *   · it carries a contact id and nothing else: no words, no recipient;
 *   · `step5d` ("FILED, NOT ANSWERED") is unchanged byte for byte (A4-R4);
 *   · the stranger branch still drafts nothing and sends nothing to a client;
 *   · the action is published as a `write` (reaches nobody but the owner),
 *     never a `send`.
 *
 * Plans live in `pilot_steps` once installed, so this file proves only the
 * committed plan. Reaching deployed agents is `scripts/refresh-installed-agent-plans.ts`
 * (workplan §2.5, ENV-4).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

type Step = Record<string, unknown>;

const VARIANTS = ['draftClientReplies', 'draftClientRepliesOutlook'] as const;

const plan = (name: string): Step[] =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'agents', `${name}.steps.json`), 'utf-8')
  ) as Step[];

/** Find one step by id anywhere in a plan: scatters and both branch kinds. */
function find(steps: Step[], id: string): Step | null {
  for (const step of steps) {
    if (step.id === id) return step;
    for (const key of ['steps', 'else_steps', 'then', 'else', 'then_steps']) {
      if (Array.isArray(step[key])) {
        const hit = find(step[key] as Step[], id);
        if (hit) return hit;
      }
    }
    const scatter = step.scatter as { steps?: Step[] } | undefined;
    if (scatter && Array.isArray(scatter.steps)) {
      const hit = find(scatter.steps, id);
      if (hit) return hit;
    }
  }
  return null;
}

/** Every step under one node, the node included. */
function subtree(step: Step): Step[] {
  const out: Step[] = [step];
  for (const key of ['steps', 'else_steps', 'then', 'else', 'then_steps']) {
    if (Array.isArray(step[key])) for (const s of step[key] as Step[]) out.push(...subtree(s));
  }
  return out;
}

/*
 * The SHA-256 of `JSON.stringify(step5d)` as committed before this slice
 * (identical in both variants). Any edit to the step, its params or its
 * description fails here, which is what A4-R4 asks for.
 */
const STEP5D_SHA256 = '763fc5d9ec59f1be9ca0e8d7812942bc94c0fdb7f09ede6b79e2b1fbb37ec95d';

const ALERT_ACTION = 'alert_owner_of_enquiry_contacts';

describe.each(VARIANTS.map(v => [v] as const))('%s', variant => {
  const steps = plan(variant);
  const branch = find(steps, 'step5c') as Step;
  const branchSteps = (branch?.steps ?? []) as Step[];

  it('has the alert step in the stranger branch, after the flag and last', () => {
    const ids = branchSteps.map(s => s.id);
    expect(ids).toEqual(['step5d', 'step5e', 'step5f', 'step5h']);
    expect(ids.indexOf('step5h')).toBeGreaterThan(ids.indexOf('step5e'));
  });

  it('calls the owner alert on business-os with the filed contact and nothing else', () => {
    const alert = find(steps, 'step5h') as Step;
    expect(alert.type).toBe('action');
    expect(alert.plugin).toBe('business-os');
    expect(alert.action).toBe(ALERT_ACTION);

    const data = (alert.params as { data: Record<string, unknown> }).data;
    expect(Object.keys(data)).toEqual(['contact_id']);
    /* The row `step5d` just created, the same reference `step5e` uses. */
    expect(data.contact_id).toBe('{{filed_contact.row.id}}');
    for (const forbidden of ['message', 'body', 'subject', 'html', 'text', 'to', 'email']) {
      expect(data).not.toHaveProperty(forbidden);
    }
  });

  it('leaves step5d ("FILED, NOT ANSWERED") unchanged byte for byte', () => {
    const step5d = find(steps, 'step5d') as Step;
    expect(String(step5d.description)).toContain('FILED, NOT ANSWERED');
    expect(createHash('sha256').update(JSON.stringify(step5d)).digest('hex')).toBe(STEP5D_SHA256);
  });

  it('still drafts nothing and sends nothing to a client in the stranger branch', () => {
    const stranger = find(steps, 'step5z') as Step;
    const actions = subtree(stranger)
      .filter(s => s.type === 'action')
      .map(s => String(s.action));

    for (const action of actions) {
      expect(action).not.toMatch(/draft|send_email|reply_to|send_draft|send_portal_door|invite/);
    }
    /* Exactly one owner alert, and it is the step pinned above. */
    expect(actions.filter(a => a === ALERT_ACTION)).toHaveLength(1);
  });
});

describe('the published action', () => {
  const definition = JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), 'lib', 'plugins', 'definitions', 'business-os-plugin-v2.json'),
      'utf-8'
    )
  ) as { actions: Record<string, Record<string, unknown>> };

  it('exists, needs no target, and is a write that reaches nobody but the owner', () => {
    const action = definition.actions[ALERT_ACTION];
    expect(action).toBeDefined();
    expect(action.side_effect).toBe('write');
    expect(action.side_effect).not.toBe('send');
    expect(action.capability).toBe('alert_owner_of_enquiry');
    expect(action.required_params).toEqual(['data']);
  });

  it('is the same step in both variants, so neither mailbox alerts differently', () => {
    const [gmail, outlook] = VARIANTS.map(v => find(plan(v), 'step5h'));
    expect(outlook).toEqual(gmail);
  });
});

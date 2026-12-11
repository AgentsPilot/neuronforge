/**
 * A stranger who emailed in shows on Needs-you, and only the owner answers
 * (Learning Loop Phase A slice 5a, owner fix 5a-X, owner decision OQ-14).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Found live on the test account: the receptionist filed an email enquiry
 * (`create_contacts`, tag `email-enquiry`, `source` NULL), the owner got the
 * alert email, and nothing appeared in the app, because `enquiry_unanswered`
 * read only `source IN FORM_SOURCES`.
 *
 * What must stay true, each asserted below:
 *
 *   1. ONE definition of an enquiry: the gap recognises both kinds from what is
 *      stored (no write, no backfill), and tells them apart by `enquiryJobFor`.
 *   2. The receptionist plans (Gmail and Outlook) write exactly the tag the
 *      rule reads.
 *   3. NOTHING AUTOMATIC REACHES ONE (OQ-14): the row carries the
 *      `email_enquiry` job, which no sender registry declares, so the sweep
 *      skips it, `whoHandles` answers `owner`, the gate refuses every sender
 *      but the owner, and every automatic path that writes to a contact asks
 *      the rule first.
 *   4. The owner's press is an owner send through the gate.
 *   5. The card names it, in three languages, gender-neutral, no em dash.
 *
 * Fixtures prove the rule and the sweep line can fail.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  EMAIL_ENQUIRY_TAG,
  ENQUIRY_CONTACT_FILTER,
  ENQUIRY_FORM_SOURCES,
  enquiryJobFor,
  isStrangerEmailEnquiry,
} from '../emailEnquiry';
import { JOB_KEYS } from '@/lib/business-os/jobs/jobs';
import { sendersForJob } from '@/lib/business-os/jobs/senderOrder';
import { whoHandles, type HandlerFacts } from '@/lib/business-os/jobs/whoHandles';
import { OPERATIONAL_AUTOMATIONS } from '@/lib/business-os/gaps/automations';
import { AUTOMATION_AGENTS } from '@/lib/business-os/automations/catalog';
import type { GapId } from '@/lib/business-os/gaps/types';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

describe('1. one definition of an enquiry', () => {
  it('a form lead is a lead enquiry, even when they also wrote in', () => {
    expect(enquiryJobFor({ source: 'website_form', tags: [] })).toBe('lead_enquiry');
    expect(enquiryJobFor({ source: 'conversion_page', tags: [EMAIL_ENQUIRY_TAG] })).toBe('lead_enquiry');
  });

  it('a stranger the receptionist filed is an email enquiry, the owner\'s', () => {
    expect(isStrangerEmailEnquiry({ source: null, tags: [EMAIL_ENQUIRY_TAG] })).toBe(true);
    expect(enquiryJobFor({ source: null, tags: ['vip', EMAIL_ENQUIRY_TAG] })).toBe('email_enquiry');
  });

  it('fixture: an untagged, sourceless contact is neither (the rule can fail)', () => {
    expect(isStrangerEmailEnquiry({ source: null, tags: null })).toBe(false);
    expect(isStrangerEmailEnquiry({ source: 'manual', tags: ['other'] })).toBe(false);
  });

  it('the gap reads both kinds in one query, from stored facts, and tags each row with its job', () => {
    expect(ENQUIRY_CONTACT_FILTER).toBe(`source.in.(${ENQUIRY_FORM_SOURCES.join(',')}),tags.cs.{${EMAIL_ENQUIRY_TAG}}`);
    const definitions = read('lib/business-os/gaps/definitions.ts');
    expect(definitions).toContain('.or(ENQUIRY_CONTACT_FILTER)');
    expect(definitions).not.toContain(".in('source', FORM_SOURCES)");
    expect(definitions).toContain('const jobId = enquiryJobFor({');
    expect(definitions).toContain("? { via: EMAIL_ENQUIRY_VIA, jobId }");
  });
});

describe('2. both receptionist plans write the tag the rule reads', () => {
  it.each([
    'lib/business-os/automations/agents/draftClientReplies.steps.json',
    'lib/business-os/automations/agents/draftClientRepliesOutlook.steps.json',
  ])('%s', file => {
    const plan = read(file);
    const filing = plan.slice(plan.indexOf('"step_id": "step5d"'), plan.indexOf('"step_id": "step5e"'));
    expect(filing).toContain('"action": "create_contacts"');
    expect(filing).toContain(`"${EMAIL_ENQUIRY_TAG}"`);
  });
});

describe('3. nothing automatic reaches an email enquiry (OQ-14)', () => {
  it('no chaser, agent or advisor process declares the job, so its senders are empty', () => {
    expect(OPERATIONAL_AUTOMATIONS.some(a => (a.jobId as string) === 'email_enquiry')).toBe(false);
    expect(AUTOMATION_AGENTS.some(a => (a.jobId as string) === 'email_enquiry')).toBe(false);
    const senders = sendersForJob('email_enquiry');
    expect([senders.chasers.length, senders.agents.length, senders.processes.length]).toEqual([0, 0, 0]);
  });

  it('the resolver answers owner whatever is switched on', () => {
    const everythingOn: HandlerFacts = {
      readState: 'ok',
      chasersOn: OPERATIONAL_AUTOMATIONS.map(a => a.id),
      overdueMilestones: null,
      liveAgents: new Map(AUTOMATION_AGENTS.map(a => [a.id, 60])),
      coverageByGap: new Map() as Map<GapId, number>,
      claims: [],
    };
    expect(whoHandles('email_enquiry', {}, everythingOn).handler).toBe('owner');
    expect(whoHandles('email_enquiry', { claim: 'chaser' }, everythingOn).handler).toBe('owner');
  });

  it('the job is never_automatic: the gate refuses every sender but the owner', () => {
    expect(JOB_KEYS.email_enquiry.minInterval.kind).toBe('never_automatic');
    const gate = read('lib/business-os/jobs/preSendGate.ts');
    const rule = gate.indexOf("if (JOB_KEYS[jobId].minInterval.kind === 'never_automatic') {");
    expect(rule).toBeGreaterThan(gate.indexOf("if (sender === 'owner') {"));
    expect(rule).toBeLessThan(gate.indexOf('const facts = input.facts ??'));
  });

  it('the sweep skips a row whose own job is not its chaser\'s', () => {
    const sweep = read('lib/services/LeadResponseDispatchService.ts');
    const skip = sweep.indexOf('if (item.jobId && item.jobId !== automation.jobId) continue;');
    expect(skip).toBeGreaterThan(-1);
    expect(skip).toBeLessThan(sweep.indexOf('const dueAt = whenDue(automation, item, row);'));
  });

  it('fixture: the sweep rule drops an email-enquiry row for the lead chaser', () => {
    const chaser = OPERATIONAL_AUTOMATIONS.find(a => a.id === 'reply_to_enquiries')!;
    const items = [{ jobId: undefined }, { jobId: 'email_enquiry' as const }];
    const swept = items.filter(item => !(item.jobId && item.jobId !== chaser.jobId));
    expect(swept).toEqual([{ jobId: undefined }]);
  });

  it.each([
    ['lib/services/LeadBookingLinkService.ts', 'sendBookingLink (the lead chaser and every contacts.invite agent)'],
    ['lib/services/InsightActionDispatchService.ts', 'followupNudge (the advisor)'],
    ['lib/business-os/bizql/mutate/MutateExecutor.ts', 'contacts.send from an agent run'],
  ])('%s asks the rule, then whether they are still a stranger, then the gate (%s)', file => {
    const text = read(file);
    const asks = text.indexOf('isStrangerEmailEnquiry(');
    expect(asks).toBeGreaterThan(-1);
    /* SA CR5a-2: refused only while still a stranger, so a tagged contact who
       became a client is written to like any client. */
    const stranger = text.indexOf('stillAStranger(', asks);
    expect(stranger).toBeGreaterThan(asks);
    expect(text.indexOf("jobId: 'email_enquiry'", stranger)).toBeGreaterThan(stranger);
  });

  it('the gaps route never hides an email enquiry behind the lead chaser\'s grace window', () => {
    const route = read('app/api/business-os/gaps/route.ts');
    expect(route).toContain("if (item.jobId && item.jobId !== 'lead_enquiry' && whoHandles(item.jobId, {}, handlerFacts).handler === 'owner') {");
  });
});

describe('4. the owner\'s press is an owner send', () => {
  it('sendBookingLink records an owner press as the owner, through the gate', () => {
    const text = read('lib/services/LeadBookingLinkService.ts');
    /* 5b: the sender is required, so the press arrives as 'owner' and the
       gate records it as such (S5a-D16 closed). */
    expect(text).toMatch(/\n  sender: GateSender;/);
    expect(text).toContain("jobId: 'email_enquiry',\n      entity: { type: 'contact', id: contact.id },\n      contactId: contact.id,\n      sender: options.sender,");
  });
});

describe('5. the card names it', () => {
  const key = 'gaps.card.via_email_enquiry';
  const dict = (d: unknown) => d as Record<string, string>;

  it('in en, he and es, with no em dash', () => {
    for (const d of [en, he, es]) {
      const value = dict(d)[key];
      expect(typeof value).toBe('string');
      expect(value).not.toContain('—');
    }
  });

  it('the Hebrew speaks of the message, never to the reader in one gender', () => {
    const value = dict(he)[key];
    expect(value).not.toMatch(/(אתה|את)\s/);
  });
});

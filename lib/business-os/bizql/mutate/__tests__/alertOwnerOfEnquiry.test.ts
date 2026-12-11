/**
 * `contacts.alert_owner_of_enquiry` (Learning Loop Phase A, slice 3; A4-R1 to
 * A4-R5, SA R-8, W-Q7, workplan §3.5).
 *
 * The handler in `MutateExecutor` delegates to `alertOwnerOfEmailEnquiry`, and
 * that function is what is exercised here. Pinned:
 *
 *   · TENANT ISOLATION: a foreign or malformed contact id is `access_denied`
 *     before any activity read, claim or alert;
 *   · CLAIM FIRST: the one-alert claim is made before the send, across every
 *     contact row of the person, and a second call is a skip;
 *   · ONLY A CONTACT THIS RUN FILED: a known contact or one without the
 *     enquiry flag is never alerted on;
 *   · ALERT ONLY, AS DATA: the alert goes through `notifyOwnerOfEmailEnquiry`
 *     and every outcome is returned, never thrown;
 *   · a definite non-send releases the claim; an unknown outcome keeps it.
 *
 * Repositories and the alert service are mocked; no network, no DB, no email.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

const mockFindById = jest.fn();
const mockFindIdsByEmail = jest.fn();
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: {
    findById: (...a: unknown[]) => mockFindById(...a),
    findIdsByEmail: (...a: unknown[]) => mockFindIdsByEmail(...a),
  },
}));

const mockList = jest.fn();
const mockClaim = jest.fn();
const mockDelete = jest.fn();
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  LEAD_ALERT_SENT_ACTIVITY: 'lead_alert_sent',
  crmActivityRepository: {
    list: (...a: unknown[]) => mockList(...a),
    claimLeadAlert: (...a: unknown[]) => mockClaim(...a),
    delete: (...a: unknown[]) => mockDelete(...a),
  },
}));

jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: jest.fn(async () => ({ data: { language: 'he' }, error: null })) },
}));

const mockNotify = jest.fn();
jest.mock('@/lib/services/LeadAlertService', () => ({
  notifyOwnerOfEmailEnquiry: (...a: unknown[]) => mockNotify(...a),
}));

/* Phase B G-1 writes an audit row on every non-alert; its own test is
   lib/business-os/leads/__tests__/alertNotSentIsAudited.test.ts. Mocked here so
   no test reaches the network (G8). */
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: {
    getInstance: () => ({ log: jest.fn(async () => undefined), flush: jest.fn(async () => undefined) }),
  },
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { alertOwnerOfEmailEnquiry } from '@/lib/business-os/leads/alertOwnerOfEmailEnquiry';
import { __resetAuditFlushChainForTests } from '@/lib/audit/boundedAuditFlush';

const OWNER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';
const SAME_PERSON = '33333333-3333-4333-8333-333333333333';

const filedContact = {
  id: CONTACT,
  user_id: OWNER,
  first_name: 'Dana',
  last_name: null,
  email: 'dana@example.com',
  phone: null,
};

const filedActivities = [
  { activity_type: 'contact_created', title: 'Contact created' },
  { activity_type: 'enquiry_received', title: 'Do you do Saturdays?' },
];

beforeEach(() => {
  jest.clearAllMocks();
  __resetAuditFlushChainForTests();
  mockFindById.mockResolvedValue({ data: filedContact, error: null });
  mockList.mockResolvedValue({ data: filedActivities, error: null });
  mockFindIdsByEmail.mockResolvedValue({ data: [SAME_PERSON, CONTACT], error: null });
  mockClaim.mockResolvedValue({ data: { claimed: true, activityId: 'claim-1' }, error: null });
  mockDelete.mockResolvedValue({ data: null, error: null });
  mockNotify.mockResolvedValue({ sent: true });
});

/** Nothing about the contact was read, claimed or sent. */
function expectNoEffect() {
  expect(mockList).not.toHaveBeenCalled();
  expect(mockClaim).not.toHaveBeenCalled();
  expect(mockNotify).not.toHaveBeenCalled();
}

describe('tenant isolation (ownership pre-check before any effect)', () => {
  it('a contact id this business does not own is access_denied', async () => {
    mockFindById.mockResolvedValue({ data: null, error: new Error('PGRST116') });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome).toEqual({ alerted: false, skipped: true, reason: 'access_denied' });
    expect(mockFindById).toHaveBeenCalledWith(CONTACT, OWNER);
    expectNoEffect();
  });

  it('a value that is not an id at all is access_denied, and not even looked up', async () => {
    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: 'not-a-uuid' });

    expect(outcome.reason).toBe('access_denied');
    expect(mockFindById).not.toHaveBeenCalled();
    expectNoEffect();
  });

  it.each([[undefined], [''], ['{{filed_contact.row.id}}'], [42]])(
    'an unresolved or missing contact (%p) is a skip, not an error',
    async (value) => {
      const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: value });
      expect(outcome).toEqual({ alerted: false, skipped: true, reason: 'no_contact' });
      expect(mockFindById).not.toHaveBeenCalled();
      expectNoEffect();
    }
  );
});

describe('one alert per new enquiry', () => {
  it('claims first, across every row of the person, then alerts the owner', async () => {
    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome).toEqual({ alerted: true, skipped: false, reason: null });
    expect(mockFindIdsByEmail).toHaveBeenCalledWith('dana@example.com', OWNER);
    expect(mockClaim).toHaveBeenCalledWith({
      userId: OWNER,
      contactId: CONTACT,
      personContactIds: [SAME_PERSON, CONTACT],
      channel: 'email',
      locale: 'he',
    });
    /* Claim before send. */
    expect(mockClaim.mock.invocationCallOrder[0]).toBeLessThan(mockNotify.mock.invocationCallOrder[0]);
  });

  it('alerts with the contact and the subject it was filed under, nothing more', async () => {
    await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify).toHaveBeenCalledWith({
      ownerId: OWNER,
      contactId: CONTACT,
      contactName: 'Dana',
      contactEmail: 'dana@example.com',
      phone: null,
      message: 'Do you do Saturdays?',
    });
  });

  it('a second run over the same email is a skip: the claim already exists', async () => {
    mockClaim.mockResolvedValue({ data: { claimed: false, activityId: 'claim-1' }, error: null });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome).toEqual({ alerted: false, skipped: true, reason: 'already_alerted' });
    expect(mockNotify).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('a claim that cannot be made sends nothing', async () => {
    mockClaim.mockResolvedValue({ data: null, error: new Error('db down') });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('claim_failed');
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('a contact with no address is claimed on its own row only', async () => {
    mockFindById.mockResolvedValue({ data: { ...filedContact, email: null }, error: null });

    await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(mockFindIdsByEmail).not.toHaveBeenCalled();
    expect(mockClaim.mock.calls[0][0]).toMatchObject({ personContactIds: [] });
  });
});

describe('only a contact this run filed (SA R-8, W-Q7 fallback)', () => {
  it('a contact already known to the business is not alerted on', async () => {
    mockList.mockResolvedValue({
      data: [...filedActivities, { activity_type: 'booking', title: 'Booking created' }],
      error: null,
    });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('known_contact');
    expect(mockClaim).not.toHaveBeenCalled();
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('a contact without the enquiry flag is not alerted on', async () => {
    mockList.mockResolvedValue({ data: [filedActivities[0]], error: null });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('no_enquiry');
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('an unreadable activity history sends nothing', async () => {
    mockList.mockResolvedValue({ data: null, error: new Error('db down') });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('unreadable');
    expect(mockClaim).not.toHaveBeenCalled();
  });

  it('reads the activity history user-scoped, for this contact', async () => {
    await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });
    expect(mockList.mock.calls[0][0]).toBe(OWNER);
    expect(mockList.mock.calls[0][1]).toMatchObject({ contact_id: CONTACT });
  });
});

describe('every outcome is data', () => {
  it.each([['disabled'], ['no_owner_email'], ['send_failed']])(
    'a definite non-send (%s) releases the claim, so the timeline stays true',
    async (reason) => {
      mockNotify.mockResolvedValue({ sent: false, reason });

      const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

      expect(outcome).toEqual({ alerted: false, skipped: true, reason });
      expect(mockDelete).toHaveBeenCalledWith('claim-1', OWNER);
    }
  );

  it('an unknown outcome keeps the claim: a missed alert beats a repeated one', async () => {
    mockNotify.mockResolvedValue({ sent: false, reason: 'threw' });

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('threw');
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('anything that throws comes back as a skip, never an error', async () => {
    mockFindById.mockRejectedValue(new Error('boom'));
    await expect(alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT })).resolves.toEqual({
      alerted: false,
      skipped: true,
      reason: 'threw',
    });
  });
});

describe('the MutateExecutor door', () => {
  const source = readFileSync(
    join(process.cwd(), 'lib', 'business-os', 'bizql', 'mutate', 'MutateExecutor.ts'),
    'utf-8'
  );

  it('registers the handler and delegates to the one function, scoped to ctx.userId', () => {
    const start = source.indexOf('alert_owner_of_enquiry: async');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('capture_enquiry: async', start));

    expect(body).toContain("'@/lib/business-os/leads/alertOwnerOfEmailEnquiry'");
    expect(body).toContain('userId: ctx.userId');
    /* Outcomes are data: the handler never returns an error. */
    expect(body).toContain('error: null');
    expect(body).not.toMatch(/error: new Error/);
    /* It cannot reach the queue or a model directly. */
    expect(body).not.toMatch(/enqueue|recommendLeadReply|runAiAction|sendEmail/);
  });
});

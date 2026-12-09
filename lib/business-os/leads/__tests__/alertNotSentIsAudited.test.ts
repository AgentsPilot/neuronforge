/**
 * Every email enquiry alert that was not sent leaves one audit row with its
 * reason (Learning Loop Phase B slice B-0, gap G-1, SA ruling SB-6, SA WR-6).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measure 6 ("lead alert reach") has to tell a legitimate skip from a miss.
 * Before G-1 a definite non-send deleted its claim and every other skip wrote
 * nothing, so the two looked the same. Pinned here:
 *
 *   · ONE ROW PER NON-ALERT: each of the 11 reasons writes exactly one
 *     `BOS_LEAD_ALERT_NOT_SENT` row whose details are `{ reason }` and nothing
 *     else; an alerted run writes none;
 *   · NO PERSONAL FIELDS: no name, address or subject anywhere in the row;
 *   · THE CONTACT ONLY WHEN PROVEN (WR-6): the row names the contact only once
 *     it was read as this business's. `no_contact`, `access_denied` and a throw
 *     before the ownership read carry null; a throw after the claim carries the
 *     contact, so measure 6 can subtract it by contact;
 *   · BOUNDED FLUSH (SA CR-1): the row is queued and flushed once per
 *     non-alert through `logAndFlush`, never on an alerted run;
 *   · NON-BLOCKING: a rejected or throwing audit write changes neither the
 *     outcome nor the claim, and never throws to the run;
 *   · S3-8 UNCHANGED: `threw` still keeps its claim; the definite non-sends
 *     still release it.
 *
 * Repositories, the alert service and the audit service are mocked: no
 * network, no database, no email (G8).
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockLoggerError = jest.fn();
jest.mock('@/lib/logger', () => {
  const logger = {
    error: (...a: unknown[]) => mockLoggerError(...a),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    child: () => logger,
  };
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
  businessProfileRepository: { findByUserId: jest.fn(async () => ({ data: { language: 'en' }, error: null })) },
}));

const mockNotify = jest.fn();
jest.mock('@/lib/services/LeadAlertService', () => ({
  notifyOwnerOfEmailEnquiry: (...a: unknown[]) => mockNotify(...a),
}));

const mockAuditLog = jest.fn();
const mockAuditFlush = jest.fn();
const auditInstance = () => ({
  log: (...a: unknown[]) => mockAuditLog(...a),
  flush: (...a: unknown[]) => mockAuditFlush(...a),
});
const mockGetInstance = jest.fn(auditInstance);
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => mockGetInstance() },
}));

/* Belt and braces: nothing here may build a real Supabase client. */
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import {
  alertOwnerOfEmailEnquiry,
  type EmailEnquiryAlertReason,
} from '@/lib/business-os/leads/alertOwnerOfEmailEnquiry';
import { AUDIT_EVENTS, EVENT_METADATA } from '@/lib/audit/events';
import { audienceOf } from '@/lib/audit/eventAudience';
import { __resetAuditFlushChainForTests } from '@/lib/audit/boundedAuditFlush';

const FLUSH_FAILED = 'Audit flush on email enquiry alert not sent failed; the run outcome is unaffected';

const OWNER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';

const filedContact = {
  id: CONTACT,
  user_id: OWNER,
  first_name: 'Dana',
  last_name: 'Levi',
  email: 'dana@example.com',
  phone: '+972500000000',
};

const SUBJECT = 'Do you do Saturdays?';
const filedActivities = [
  { activity_type: 'contact_created', title: 'Contact created' },
  { activity_type: 'enquiry_received', title: SUBJECT },
];

beforeEach(() => {
  jest.clearAllMocks();
  __resetAuditFlushChainForTests();
  mockGetInstance.mockImplementation(auditInstance);
  mockAuditLog.mockResolvedValue(undefined);
  mockAuditFlush.mockResolvedValue(undefined);
  mockFindById.mockResolvedValue({ data: filedContact, error: null });
  mockList.mockResolvedValue({ data: filedActivities, error: null });
  mockFindIdsByEmail.mockResolvedValue({ data: [CONTACT], error: null });
  mockClaim.mockResolvedValue({ data: { claimed: true, activityId: 'claim-1' }, error: null });
  mockDelete.mockResolvedValue({ data: null, error: null });
  mockNotify.mockResolvedValue({ sent: true });
});

/**
 * One fixture per reason. `contactId` is what the run is given; `entityId` is
 * what the row may name (null until ownership was proven).
 */
const SCENARIOS: ReadonlyArray<{
  reason: EmailEnquiryAlertReason;
  contactId: unknown;
  entityId: string | null;
  arrange: () => void;
}> = [
  { reason: 'no_contact', contactId: '{{filed_contact.row.id}}', entityId: null, arrange: () => undefined },
  { reason: 'access_denied', contactId: 'not-a-uuid', entityId: null, arrange: () => undefined },
  {
    reason: 'access_denied',
    contactId: CONTACT,
    entityId: null,
    arrange: () => mockFindById.mockResolvedValue({ data: null, error: new Error('PGRST116') }),
  },
  {
    reason: 'unreadable',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockList.mockResolvedValue({ data: null, error: new Error('db down') }),
  },
  {
    reason: 'no_enquiry',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockList.mockResolvedValue({ data: [filedActivities[0]], error: null }),
  },
  {
    reason: 'known_contact',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () =>
      mockList.mockResolvedValue({ data: [...filedActivities, { activity_type: 'booking', title: 'Booked' }], error: null }),
  },
  {
    reason: 'claim_failed',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockClaim.mockResolvedValue({ data: null, error: new Error('db down') }),
  },
  {
    reason: 'already_alerted',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockClaim.mockResolvedValue({ data: { claimed: false, activityId: 'claim-0' }, error: null }),
  },
  {
    reason: 'disabled',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockNotify.mockResolvedValue({ sent: false, reason: 'disabled' }),
  },
  {
    reason: 'no_owner_email',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockNotify.mockResolvedValue({ sent: false, reason: 'no_owner_email' }),
  },
  {
    reason: 'send_failed',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockNotify.mockResolvedValue({ sent: false, reason: 'send_failed' }),
  },
  {
    /* The alert service reported an unknown outcome after the claim. */
    reason: 'threw',
    contactId: CONTACT,
    entityId: CONTACT,
    arrange: () => mockNotify.mockResolvedValue({ sent: false, reason: 'threw' }),
  },
];

const EVERY_REASON: EmailEnquiryAlertReason[] = [
  'no_contact',
  'access_denied',
  'unreadable',
  'no_enquiry',
  'known_contact',
  'already_alerted',
  'claim_failed',
  'disabled',
  'no_owner_email',
  'send_failed',
  'threw',
];

/** The single audit row the run wrote. */
function theRow(): Record<string, unknown> {
  expect(mockAuditLog).toHaveBeenCalledTimes(1);
  return mockAuditLog.mock.calls[0][0] as Record<string, unknown>;
}

function expectNoPersonalFields(row: Record<string, unknown>) {
  const text = JSON.stringify(row);
  for (const personal of ['Dana', 'Levi', 'dana@example.com', '+972500000000', SUBJECT]) {
    expect(text).not.toContain(personal);
  }
}

describe('the event is registered', () => {
  it('in the catalogue, with info severity, and for the Business OS audience', () => {
    expect(AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT).toBe('BOS_LEAD_ALERT_NOT_SENT');
    expect(EVENT_METADATA[AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT]?.severity).toBe('info');
    expect(audienceOf(AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT)).toBe('bos');
  });
});

describe('one row per non-alert, the reason only (SB-6)', () => {
  it('the fixtures cover all 11 reasons', () => {
    expect(new Set(SCENARIOS.map(s => s.reason))).toEqual(new Set(EVERY_REASON));
  });

  it.each(SCENARIOS.map(s => [s.reason, s] as const))('%s writes exactly one row', async (_label, scenario) => {
    scenario.arrange();

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: scenario.contactId });

    expect(outcome).toEqual({ alerted: false, skipped: true, reason: scenario.reason });
    const row = theRow();
    expect(row).toEqual({
      action: 'BOS_LEAD_ALERT_NOT_SENT',
      entityType: 'crm_contact',
      entityId: scenario.entityId,
      userId: OWNER,
      details: { reason: scenario.reason },
    });
    expectNoPersonalFields(row);
    /* Written out before the run moves on (CR-1), once, after it was queued. */
    expect(mockAuditFlush).toHaveBeenCalledTimes(1);
    expect(mockAuditLog.mock.invocationCallOrder[0]).toBeLessThan(mockAuditFlush.mock.invocationCallOrder[0]);
  });

  it('an alerted run writes no row and flushes nothing', async () => {
    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome).toEqual({ alerted: true, skipped: false, reason: null });
    expect(mockAuditLog).not.toHaveBeenCalled();
    expect(mockAuditFlush).not.toHaveBeenCalled();
  });
});

describe('a throw names the contact only once ownership was proven (WR-6)', () => {
  it('a throw after the claim carries the contact id, and keeps the claim (S3-8)', async () => {
    mockNotify.mockRejectedValue(new Error('smtp exploded'));

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('threw');
    expect(theRow()).toMatchObject({ entityId: CONTACT, details: { reason: 'threw' } });
    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('a throw during the ownership read carries null', async () => {
    mockFindById.mockRejectedValue(new Error('boom'));

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('threw');
    expect(theRow()).toMatchObject({ entityId: null, details: { reason: 'threw' } });
  });
});

describe('the audit never changes the outcome (non-blocking)', () => {
  it('a rejected audit write: same outcome, one error line, no throw', async () => {
    mockNotify.mockResolvedValue({ sent: false, reason: 'send_failed' });
    mockAuditLog.mockRejectedValue(new Error('audit down'));

    await expect(alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT })).resolves.toEqual({
      alerted: false,
      skipped: true,
      reason: 'send_failed',
    });
    /* The claim is still released exactly as before G-1. */
    expect(mockDelete).toHaveBeenCalledWith('claim-1', OWNER);
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), userId: OWNER, action: 'BOS_LEAD_ALERT_NOT_SENT' }),
      FLUSH_FAILED
    );
  });

  it('an audit service that throws before writing: same outcome, no throw', async () => {
    mockClaim.mockResolvedValue({ data: { claimed: false, activityId: 'claim-0' }, error: null });
    mockGetInstance.mockImplementation(() => {
      throw new Error('no instance');
    });

    await expect(alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT })).resolves.toEqual({
      alerted: false,
      skipped: true,
      reason: 'already_alerted',
    });
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), userId: OWNER, action: 'BOS_LEAD_ALERT_NOT_SENT' }),
      FLUSH_FAILED
    );
  });

  it('a rejected flush: same outcome, one error line, no throw', async () => {
    mockNotify.mockResolvedValue({ sent: false, reason: 'disabled' });
    mockAuditFlush.mockRejectedValue(new Error('flush down'));

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('disabled');
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({ userId: OWNER, action: 'BOS_LEAD_ALERT_NOT_SENT' }),
      FLUSH_FAILED
    );
  });

  it('a rejected audit write on a throw still keeps the claim', async () => {
    mockNotify.mockResolvedValue({ sent: false, reason: 'threw' });
    mockAuditLog.mockRejectedValue(new Error('audit down'));

    const outcome = await alertOwnerOfEmailEnquiry({ userId: OWNER, contactId: CONTACT });

    expect(outcome.reason).toBe('threw');
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

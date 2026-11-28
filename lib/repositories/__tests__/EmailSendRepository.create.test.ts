/**
 * A failed `email_sends` insert must not log, or hand back, the row.
 *
 * A NOT NULL or CHECK violation on this table puts "Failing row contains (...)"
 * in the error's `details` — the recipient address, the subject and the body.
 * Neither `details` nor those columns are on the logger's redaction list, so
 * only the SQLSTATE code and the message may leave the repository.
 */

import { EmailSendRepository } from '../EmailAutomationRepository';

jest.mock('@/lib/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { createLogger: () => log, __log: log };
});

const log = (jest.requireMock('@/lib/logger') as {
  __log: Record<'debug' | 'info' | 'warn' | 'error', jest.Mock>;
}).__log;

const ADDRESS = 'dana.levi@customer.example';
const SUBJECT = 'Dana Levi, your session on Tuesday at 10:00 is confirmed';

const insertResult: { data: unknown; error: unknown } = { data: null, error: null };

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from() {
      const chain: Record<string, unknown> = {
        insert: () => chain,
        select: () => chain,
        single: async () => insertResult,
      };
      return chain;
    },
  },
}));

const send = {
  user_id: 'user-1',
  contact_id: 'contact-1',
  to_email: ADDRESS,
  subject: SUBJECT,
  body_html: '<p>hi</p>',
  status: 'sent',
} as never;

beforeEach(() => {
  Object.values(log).forEach((fn) => fn.mockClear());
  insertResult.data = null;
  insertResult.error = null;
});

describe('EmailSendRepository.create when the insert fails', () => {
  beforeEach(() => {
    insertResult.error = {
      code: '23514',
      message: 'new row for relation "email_sends" violates check constraint "email_sends_status_check"',
      details: `Failing row contains (row-1, user-1, contact-1, ${SUBJECT}, <p>hi</p>, ${ADDRESS}, bogus).`,
      hint: null,
    };
  });

  it('logs only the code and message', async () => {
    await new EmailSendRepository().create(send);

    expect(log.error).toHaveBeenCalledWith(
      { dbError: { code: '23514', message: expect.stringContaining('email_sends_status_check') } },
      'Failed to create email send record'
    );
    const logged = JSON.stringify(log.error.mock.calls);
    expect(logged).not.toContain(ADDRESS);
    expect(logged).not.toContain(SUBJECT);
    expect(logged).not.toContain('Failing row');
  });

  it('returns an error rebuilt from the code and message, without details', async () => {
    const result = await new EmailSendRepository().create(send);

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect((result.error as Error & { code?: string }).code).toBe('23514');
    expect(JSON.stringify(result.error)).not.toContain('Failing row');
    expect(result.error).not.toHaveProperty('details');
  });
});

describe('EmailSendRepository.create when the insert succeeds', () => {
  it('still returns the row and logs no personal data', async () => {
    insertResult.data = { id: 'row-1', contact_id: 'contact-1' };

    const result = await new EmailSendRepository().create(send);

    expect(result).toEqual({ data: { id: 'row-1', contact_id: 'contact-1' }, error: null });
    expect(JSON.stringify(log.info.mock.calls)).not.toContain(ADDRESS);
  });
});

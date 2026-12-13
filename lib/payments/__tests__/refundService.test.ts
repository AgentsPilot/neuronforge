/**
 * The refund path, with Stripe and the database mocked.
 *
 * The assertions that matter here are about what does NOT happen. A refund that
 * fails loudly costs a support ticket; one that quietly issues twice, or issues
 * against the wrong Stripe account, costs money that cannot be recalled. So most
 * of these prove that Stripe was never called.
 *
 * The over-refund guard is deliberately NOT tested here — it lives in a database
 * trigger holding a row lock, because two concurrent requests can pass any check
 * made in application code. What is tested is that the service surfaces that
 * rejection correctly when the database raises it.
 */

const stripeRefundsCreate = jest.fn();
/** Money fix B #7a: what `confirmPendingRefund` reads back from Stripe. */
const stripeRefundsList = jest.fn();

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    refunds: { create: stripeRefundsCreate, list: stripeRefundsList },
  }))
);

/*
 * The SDK's REAL error classes (SA C-9), so the refused-or-unknown rule is
 * tested against the shapes Stripe actually throws. `stripe` itself is mocked
 * above, so they come from the actual module.
 */
const StripeErrors = (jest.requireActual('stripe') as { errors: Record<string, new (raw: Record<string, unknown>) => Error> }).errors;
const stripeError = (name: string, raw: Record<string, unknown>) => new StripeErrors[name](raw);

/** A chainable Supabase stand-in driven by a per-table script. */
const dbState: {
  transaction: Record<string, unknown> | null;
  insertError: { code: string; message: string } | null;
  existingRefund: Record<string, unknown> | null;
  updates: Array<Record<string, unknown>>;
  /** Per-id rows, for the group tests. Falls back to `transaction` when empty. */
  transactionsById: Record<string, Record<string, unknown>>;
  /** Every idempotency key the ledger was asked to insert, in order. */
  insertedKeys: string[];
  /** The full ledger rows, for assertions about status and processor. */
  insertedRows: Array<Record<string, unknown>>;
  /** The business's payment account, as the refund path reads it (see below). */
  connectAccount: { stripe_account_id: string } | null;
  /** Every table `from()` was called on, in order (slice 3: no CRM activity on IN_FLIGHT). */
  tablesTouched: string[];
} = {
  transaction: null,
  insertError: null,
  existingRefund: null,
  updates: [],
  transactionsById: {},
  insertedKeys: [],
  insertedRows: [],
  tablesTouched: [],
  /*
   * The business's payment account, as the refund path sees it.
   *
   * CONNECTED BY DEFAULT, because that is the precondition of the strict rule
   * every other test here relies on: card money goes back to the card. Set to
   * null only by the tests about a business that has removed its account, where
   * there is no card route left and recording by hand is the only honest close.
   */
  connectAccount: { stripe_account_id: 'acct_connected' } as { stripe_account_id: string } | null,
};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from(table: string) {
      dbState.tablesTouched.push(table);
      const builder: Record<string, unknown> = {};
      const chain = () => builder;

      let requestedId: string | null = null;

      builder.select = chain;
      builder.eq = (column: string, value: unknown) => {
        if (column === 'id') requestedId = value as string;
        return builder;
      };
      builder.in = chain;
      builder.order = chain;
      builder.limit = chain;

      builder.maybeSingle = async () => {
        if (table === 'stripe_connect_accounts') {
          return { data: dbState.connectAccount, error: null };
        }
        if (table !== 'payment_transactions') return { data: dbState.existingRefund, error: null };

        // A group refund asks for each transaction in turn, so the harness has
        // to be able to answer differently per id.
        const perId = requestedId ? dbState.transactionsById[requestedId] : undefined;
        return { data: perId ?? dbState.transaction, error: null };
      };

      builder.insert = (row: Record<string, unknown>) => {
        if (table === 'payment_refunds' && typeof row?.idempotency_key === 'string') {
          dbState.insertedKeys.push(row.idempotency_key);
          dbState.insertedRows.push(row);
        }
        return ({
        select: () => ({
          single: async () =>
            dbState.insertError
              ? { data: null, error: dbState.insertError }
              : { data: { id: 'refund-row-1' }, error: null },
        }),
      });
      };

      builder.update = (row: Record<string, unknown>) => {
        dbState.updates.push(row);
        return { eq: async () => ({ error: null }) };
      };

      return builder;
    },
  },
}));

/**
 * The ledger's post-reply writes (A-4): compare-and-set through the repository.
 * Answers `{ count: 1 }` unless a test says otherwise.
 */
const applyStripeRefundState = jest.fn();
/** Money fix B #7a: earlier app refunds on this payment whose outcome is unknown. */
const listUnconfirmed = jest.fn();

jest.mock('@/lib/repositories/PaymentRefundRepository', () => ({
  paymentRefundRepository: {
    applyStripeRefundState: (...args: unknown[]) => applyStripeRefundState(...args),
    listUnconfirmed: (...args: unknown[]) => listUnconfirmed(...args),
  },
}));

/** The request logger `refund()` derives with `logger.child`, shared so tests can read it. */
const childLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    child: () => childLog,
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }),
}));

import {
  refund,
  refundGroup,
  getRefundability,
  resolveStripeRefundTarget,
} from '../RefundService';
import { REFUND_ROW_ID_METADATA_KEY } from '../stripeRefundLedger';

const settledTransaction = (over: Record<string, unknown> = {}) => ({
  id: 'tx-1',
  user_id: 'user-1',
  invoice_id: 'inv-1',
  amount: 200,
  currency: 'ILS',
  status: 'succeeded',
  refunded_amount: 0,
  stripe_payment_intent_id: 'pi_123',
  stripe_charge_id: null,
  stripe_connect_account_id: 'acct_1',
  account_resolution: 'recorded',
  ...over,
});

beforeEach(() => {
  stripeRefundsCreate.mockReset();
  dbState.transaction = settledTransaction();
  dbState.insertError = null;
  dbState.existingRefund = null;
  dbState.updates = [];
  dbState.transactionsById = {};
  dbState.insertedKeys = [];
  dbState.insertedRows = [];
  dbState.tablesTouched = [];
  // Connected unless a test says otherwise — see `connectAccount`.
  dbState.connectAccount = { stripe_account_id: 'acct_connected' };
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  applyStripeRefundState.mockReset();
  applyStripeRefundState.mockResolvedValue({ data: { count: 1 }, error: null });
  listUnconfirmed.mockReset();
  listUnconfirmed.mockResolvedValue({ data: [], error: null });
  stripeRefundsList.mockReset();
  stripeRefundsList.mockResolvedValue({ data: [], has_more: false });
  childLog.info.mockReset();
  childLog.warn.mockReset();
  childLog.error.mockReset();
});

describe('refund — refusals that must never reach Stripe', () => {
  it('does not call Stripe when the account is unresolved', async () => {
    // THE most important assertion in this file. An unresolved charge could be
    // on the platform or on a connected account, and refunding against the wrong
    // one returns money from a balance that did not take it.
    dbState.transaction = settledTransaction({
      account_resolution: 'unknown',
      stripe_connect_account_id: null,
    });

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      clientRequestId: 'req-1',
    });

    expect(result).toMatchObject({ ok: false, code: 'ACCOUNT_UNRESOLVED' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('does not call Stripe when the charge was found on several accounts', async () => {
    dbState.transaction = settledTransaction({ account_resolution: 'ambiguous' });

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
    });

    expect(result).toMatchObject({ ok: false, code: 'ACCOUNT_UNRESOLVED' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('does not call Stripe for a payment that never settled', async () => {
    dbState.transaction = settledTransaction({ status: 'pending' });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(result).toMatchObject({ ok: false, code: 'NOT_REFUNDABLE' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('does not call Stripe when the payment is already fully refunded', async () => {
    dbState.transaction = settledTransaction({ refunded_amount: 200 });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(result).toMatchObject({ ok: false, code: 'NOTHING_REMAINING' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('does not call Stripe when asked for more than remains', async () => {
    dbState.transaction = settledTransaction({ refunded_amount: 150 });

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      amount: 100, // only 50 left
      source: 'app',
    });

    expect(result).toMatchObject({ ok: false, code: 'EXCEEDS_REMAINING' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('does not call Stripe for someone else\'s payment', async () => {
    dbState.transaction = null; // the user_id filter found nothing

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });
});

describe('refund — money with no Stripe reference', () => {
  /*
   * Every payment plan installment was in this state: recorded with the Stripe
   * INVOICE id and neither a payment intent nor a charge. The old code wrote a
   * ledger row, called Stripe, and threw — so the owner got a 502 on a button
   * the UI had offered them, and the ledger kept a failed row for a refund that
   * was never possible.
   */
  const noReference = () =>
    settledTransaction({ stripe_payment_intent_id: null, stripe_charge_id: null });

  it('refuses before writing a ledger row', async () => {
    dbState.transaction = noReference();

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      clientRequestId: 'req-no-ref',
    });

    expect(result).toMatchObject({ ok: false, code: 'MISSING_REFERENCE' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
    // The refusal happens ahead of the insert, so nothing was written and no
    // refund budget was held for money that could never move.
    expect(dbState.updates).toHaveLength(0);
  });

  it('reports it through getRefundability, so the button is never offered', async () => {
    dbState.transaction = noReference();

    const verdict = await getRefundability('user-1', 'tx-1');

    expect(verdict).toMatchObject({ refundable: false, reason: 'MISSING_REFERENCE' });
    // The remaining amount is still reported: the money is real and partly
    // refundable in principle — it just cannot be returned through Stripe.
    expect(verdict.remaining).toBe(200);
  });

  it('prefers the payment intent when both are present', () => {
    // Stripe rejects a request carrying both, so the choice has to be made once
    // and in one place — which is the reason this resolver is shared.
    expect(
      resolveStripeRefundTarget({ stripe_payment_intent_id: 'pi_1', stripe_charge_id: 'ch_1' })
    ).toEqual({ payment_intent: 'pi_1' });
  });
});

describe('refund — the Stripe call', () => {
  it('passes the connected account and an idempotency key', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_1', status: 'succeeded' });

    await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'r1' });

    const [payload, options] = stripeRefundsCreate.mock.calls[0];
    expect(payload).toMatchObject({ payment_intent: 'pi_123', amount: 20000 });
    expect(options.stripeAccount).toBe('acct_1');
    expect(options.idempotencyKey).toEqual(expect.any(String));
  });

  it('OMITS the account object entirely for a platform charge', async () => {
    // `{ stripeAccount: undefined }` is not the same as no account — the SDK
    // treats them differently, and a manual payment lives on neither.
    dbState.transaction = settledTransaction({ stripe_connect_account_id: null });
    stripeRefundsCreate.mockResolvedValue({ id: 're_2', status: 'succeeded' });

    await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    const [, options] = stripeRefundsCreate.mock.calls[0];
    expect(options).not.toHaveProperty('stripeAccount');
    expect(options.idempotencyKey).toEqual(expect.any(String));
  });

  it('defaults to everything remaining, not the original amount', async () => {
    dbState.transaction = settledTransaction({ refunded_amount: 50 });
    stripeRefundsCreate.mockResolvedValue({ id: 're_3', status: 'succeeded' });

    await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(stripeRefundsCreate.mock.calls[0][0].amount).toBe(15000); // 150, not 200
  });

  it('refunds against the charge when there is no payment intent', async () => {
    dbState.transaction = settledTransaction({
      stripe_payment_intent_id: null,
      stripe_charge_id: 'ch_9',
    });
    stripeRefundsCreate.mockResolvedValue({ id: 're_4', status: 'succeeded' });

    await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(stripeRefundsCreate.mock.calls[0][0]).toMatchObject({ charge: 'ch_9' });
  });
});

/**
 * Slice 1 (STRIPE_CONNECT_REFUND_WEBHOOK, FR 15): the Stripe refund names our
 * ledger row, so the webhook can find it before our own write lands (F1).
 */
describe('refund — the Stripe refund carries the ledger row id (S1)', () => {
  it('S1-1: metadata holds the ledger row id under the shared key, and nothing else', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_s1', status: 'succeeded' });

    await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 's1' });

    const [payload] = stripeRefundsCreate.mock.calls[0];
    expect(REFUND_ROW_ID_METADATA_KEY).toBe('refund_row_id');
    // The harness's ledger insert answers with id `refund-row-1`.
    expect(payload.metadata).toEqual({ [REFUND_ROW_ID_METADATA_KEY]: 'refund-row-1' });
  });

  it('S1-2: nothing else about the call changes (target, amount, reason, key, account)', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_s1', status: 'succeeded' });

    await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 's1' });

    const [payload, options] = stripeRefundsCreate.mock.calls[0];
    expect(payload).toEqual({
      payment_intent: 'pi_123',
      amount: 20000,
      reason: 'requested_by_customer',
      metadata: { refund_row_id: 'refund-row-1' },
    });
    expect(Object.keys(options).sort()).toEqual(['idempotencyKey', 'stripeAccount']);
  });

  it('S1-3: a manual refund still makes no Stripe call', async () => {
    dbState.transaction = settledTransaction({
      processor_type: 'manual',
      stripe_payment_intent_id: null,
      stripe_charge_id: null,
      stripe_connect_account_id: null,
      account_resolution: null,
    });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', manual: true });

    expect(result.ok).toBe(true);
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });
});


/**
 * Refunding everything a booking holds.
 *
 * The defect this exists for: a twelve-period plan puts twelve transactions on
 * one booking, the old resolver took the newest, and "refund this booking"
 * returned one twelfth of the money and reported success.
 */
describe('refundGroup', () => {
  const threePeriods = () => {
    dbState.transactionsById = {
      'tx-a': settledTransaction({ id: 'tx-a', amount: 100 }),
      'tx-b': settledTransaction({ id: 'tx-b', amount: 100 }),
      'tx-c': settledTransaction({ id: 'tx-c', amount: 100 }),
    };
  };

  it('refunds every payment and totals what actually went back', async () => {
    threePeriods();
    stripeRefundsCreate.mockResolvedValue({ id: 're_x', status: 'succeeded' });

    const result = await refundGroup({
      userId: 'user-1',
      transactionIds: ['tx-a', 'tx-b', 'tx-c'],
      source: 'app',
      clientRequestId: 'group-1',
    });

    expect(stripeRefundsCreate).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ requested: 3, succeeded: 3, refundedTotal: 300 });
  });

  it('gives each leg its own key, derived from the group', async () => {
    // A retry of the same group intent must replay all three legs rather than
    // refund each of them again — and a per-leg `randomUUID()` would silently
    // discard that guarantee. Derived keys also have to DIFFER from each other,
    // or leg two collides with leg one and returns leg one's refund.
    threePeriods();
    stripeRefundsCreate.mockResolvedValue({ id: 're_x', status: 'succeeded' });

    await refundGroup({
      userId: 'user-1',
      transactionIds: ['tx-a', 'tx-b', 'tx-c'],
      source: 'app',
      clientRequestId: 'group-1',
    });

    expect(new Set(dbState.insertedKeys).size).toBe(3);
  });

  it('reports a partial failure as a partial failure', async () => {
    // Stripe refunds are individually final: two succeeded and one did not, and
    // there is no rolling that back. Collapsing this into `ok: true` is how the
    // original defect stayed invisible.
    threePeriods();
    stripeRefundsCreate
      .mockResolvedValueOnce({ id: 're_1', status: 'succeeded' })
      .mockResolvedValueOnce({ id: 're_2', status: 'succeeded' })
      // C-9: the SDK's real class, which carries the 400 Stripe answers with.
      .mockRejectedValueOnce(
        stripeError('StripeInvalidRequestError', { message: 'insufficient funds', statusCode: 400, code: 'balance_insufficient' })
      );

    const result = await refundGroup({
      userId: 'user-1',
      transactionIds: ['tx-a', 'tx-b', 'tx-c'],
      source: 'app',
      clientRequestId: 'group-2',
    });

    expect(result.succeeded).toBe(2);
    expect(result.requested).toBe(3);
    expect(result.refundedTotal).toBe(200);
    expect(result.legs[2]).toMatchObject({ ok: false, code: 'BALANCE_INSUFFICIENT' });
  });

  it('treats an already-refunded payment as done, not as a failure', async () => {
    // Refunding a booking whose periods were partly returned already should end
    // with everything refunded and no alarm: the end state asked for is the end
    // state reached.
    dbState.transactionsById = {
      'tx-a': settledTransaction({ id: 'tx-a', amount: 100, refunded_amount: 100 }),
      'tx-b': settledTransaction({ id: 'tx-b', amount: 100 }),
    };
    stripeRefundsCreate.mockResolvedValue({ id: 're_x', status: 'succeeded' });

    const result = await refundGroup({
      userId: 'user-1',
      transactionIds: ['tx-a', 'tx-b'],
      source: 'app',
      clientRequestId: 'group-3',
    });

    expect(result.succeeded).toBe(2);
    expect(result.refundedTotal).toBe(100);
    expect(stripeRefundsCreate).toHaveBeenCalledTimes(1);
  });

  it('refunds one at a time', async () => {
    /*
     * The over-refund guard is a `SELECT … FOR UPDATE` in a trigger. Firing
     * these concurrently makes legitimate legs contend for the row lock and
     * surface as spurious EXCEEDS_REMAINING, so the loop must not overlap.
     */
    threePeriods();
    let inFlight = 0;
    let overlapped = false;

    stripeRefundsCreate.mockImplementation(async () => {
      inFlight++;
      if (inFlight > 1) overlapped = true;
      await new Promise(resolve => setTimeout(resolve, 1));
      inFlight--;
      return { id: 're_x', status: 'succeeded' };
    });

    await refundGroup({
      userId: 'user-1',
      transactionIds: ['tx-a', 'tx-b', 'tx-c'],
      source: 'app',
      clientRequestId: 'group-4',
    });

    expect(overlapped).toBe(false);
  });
});

describe('refund — replay and failure', () => {
  it('returns the original refund instead of issuing a second', async () => {
    // The duplicate-submit case. The unique index on idempotency_key rejects the
    // insert, and the answer is the first refund — not a new one.
    dbState.insertError = { code: '23505', message: 'duplicate key' };
    dbState.existingRefund = {
      id: 'refund-row-1',
      processor_refund_id: 're_original',
      amount: 200,
      currency: 'ILS',
      // A replay is only a success if the original SUCCEEDED. Without this the
      // fixture described a row in no particular state, which is how the code
      // came to return `ok: true` for refunds that had failed.
      status: 'succeeded',
    };

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      clientRequestId: 'same-request',
    });

    expect(result).toMatchObject({ ok: true, replayed: true, processorRefundId: 're_original' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('surfaces the database over-refund guard as a refusal', async () => {
    // Raised by refund_guard_before(), which holds the row lock. Two concurrent
    // requests can pass every application check; only this stops the second.
    dbState.insertError = { code: 'P0001', message: 'Refund of 200 would exceed the transaction' };

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(result).toMatchObject({ ok: false, code: 'EXCEEDS_REMAINING' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('leaves the ledger row failed when Stripe refuses, and reports it', async () => {
    stripeRefundsCreate.mockRejectedValue(
      stripeError('StripeInvalidRequestError', { message: 'Insufficient funds', statusCode: 400, code: 'balance_insufficient' })
    );

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(result).toMatchObject({ ok: false, code: 'BALANCE_INSUFFICIENT' });
    // Marked failed, never succeeded — claiming otherwise would report money as
    // returned when none moved. Through the repository since A-4.
    const patches = applyStripeRefundState.mock.calls.map(call => call[4] as Record<string, unknown>);
    expect(patches.some(p => p.status === 'failed')).toBe(true);
    expect(patches.some(p => p.status === 'succeeded')).toBe(false);
  });

  it('does not leak Stripe internals outside development', async () => {
    const previous = process.env.NODE_ENV;
    // @ts-expect-error - overridden for this assertion
    process.env.NODE_ENV = 'production';

    stripeRefundsCreate.mockRejectedValue(new Error('card_declined: raw processor detail'));

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app' });

    expect(result.ok).toBe(false);
    expect((result as { message: string }).message).not.toContain('raw processor detail');

    // @ts-expect-error - restoring
    process.env.NODE_ENV = previous;
  });

  it('does NOT report success when the original refund failed', async () => {
    /*
     * The dangerous replay. The first attempt hit `balance_insufficient` and the
     * ledger row is `failed`; a retry with the same request id collides on the
     * unique index. This used to return `ok: true` with a null
     * `processorRefundId`, and the callers believed it — the booking was marked
     * refunded, an audit entry was written at severity `critical`, and the
     * client was emailed about money that never moved.
     */
    dbState.insertError = { code: '23505', message: 'duplicate key' };
    dbState.existingRefund = {
      id: 'refund-row-1',
      processor_refund_id: null,
      amount: 200,
      currency: 'ILS',
      status: 'failed',
      failure_code: 'balance_insufficient',
      failure_message: 'The connected account has insufficient funds.',
    };

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      clientRequestId: 'same-request',
    });

    expect(result.ok).toBe(false);
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  it('reports an in-flight refund distinctly, so callers do not act on it', async () => {
    // Still pending: the money may yet move. Neither a success to record nor a
    // failure to retry — the caller must wait rather than email the client.
    dbState.insertError = { code: '23505', message: 'duplicate key' };
    dbState.existingRefund = {
      id: 'refund-row-1',
      processor_refund_id: null,
      amount: 200,
      currency: 'ILS',
      status: 'pending',
    };

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      clientRequestId: 'same-request',
    });

    expect(result).toMatchObject({ ok: false, code: 'IN_FLIGHT' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });
});

/**
 * A-4 (FR 14): the app's two post-reply writes are compare-and-set through the
 * repository, so a `refund.*` webhook that recorded Stripe's answer first is
 * never overwritten. C-2: a failed write is logged, never thrown, and the
 * answer still follows Stripe's reply.
 */
describe('refund — post-reply ledger writes do not overwrite the webhook (A-4)', () => {
  const OPENED = { status: 'pending', processorRefundId: null };
  const infoMessages = () => childLog.info.mock.calls.map(call => call[1]);
  const errorMessages = () => childLog.error.mock.calls.map(call => call[1]);

  it('A4-1: the success write goes through applyStripeRefundState, expecting the row this request opened', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_a4', status: 'succeeded' });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'a4-1' });

    expect(result).toMatchObject({ ok: true, processorRefundId: 're_a4' });
    expect(applyStripeRefundState).toHaveBeenCalledTimes(1);
    const [userId, transactionId, rowId, expected, patch] = applyStripeRefundState.mock.calls[0];
    expect([userId, transactionId, rowId, expected]).toEqual(['user-1', 'tx-1', 'refund-row-1', OPENED]);
    expect(patch).toMatchObject({ status: 'succeeded', processor_refund_id: 're_a4' });
    // No direct `payment_refunds` update remains on these lines.
    expect(dbState.updates).toEqual([]);
  });

  it('A4-1: the catch write goes through applyStripeRefundState too, with the same expectation', async () => {
    stripeRefundsCreate.mockRejectedValue(
      stripeError('StripeCardError', { message: 'card_declined', statusCode: 402, code: 'card_declined' })
    );

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'a4-2' });

    expect(result).toMatchObject({ ok: false, code: 'PROCESSOR_ERROR' });
    expect(applyStripeRefundState).toHaveBeenCalledTimes(1);
    const [, , rowId, expected, patch] = applyStripeRefundState.mock.calls[0];
    expect([rowId, expected]).toEqual(['refund-row-1', OPENED]);
    expect(patch).toMatchObject({ status: 'failed', failure_code: 'card_declined' });
    expect(Object.keys(patch).sort()).toEqual(['failure_code', 'failure_message', 'status', 'updated_at']);
    expect(dbState.updates).toEqual([]);
  });

  it("A4-2: a lost reply writes nothing, so it can never turn the webhook's succeeded into failed", async () => {
    // Stripe made the refund, the reply was lost. Money fix B #7a: an unknown
    // outcome is not written at all, so there is nothing to overwrite. The
    // CAS case (a real refusal meeting the webhook's row) is kept separately
    // under "Money fix B #7a" (SA C-9).
    stripeRefundsCreate.mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'a4-3' });

    expect(result).toMatchObject({ ok: false, code: 'IN_FLIGHT' });
    expect(applyStripeRefundState).not.toHaveBeenCalled();
    expect(dbState.updates).toEqual([]);
  });

  it('A4-2: on the success path, count 0 keeps the webhook state and still reports the refund', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_a4', status: 'succeeded' });
    applyStripeRefundState.mockResolvedValue({ data: { count: 0 }, error: null });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'a4-4' });

    expect(result).toMatchObject({ ok: true, processorRefundId: 're_a4' });
    expect(applyStripeRefundState).toHaveBeenCalledTimes(1);
    expect(infoMessages()).toContain("Webhook already recorded Stripe's answer; keeping it");
  });

  it('C-2: a failed success-path write is logged, not thrown, and the answer follows Stripe', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_c2', status: 'succeeded' });
    applyStripeRefundState.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'db down' } });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'c2-1' });

    expect(result).toMatchObject({ ok: true, processorRefundId: 're_c2' });
    expect(applyStripeRefundState).toHaveBeenCalledTimes(1);
    expect(errorMessages()).toContain("Could not record Stripe's answer on the refund ledger row");
  });

  it('C-2: a failed catch-path write is logged and the existing error result is returned', async () => {
    stripeRefundsCreate.mockRejectedValue(
      stripeError('StripeInvalidRequestError', { message: 'Insufficient funds', statusCode: 400, code: 'balance_insufficient' })
    );
    applyStripeRefundState.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'db down' } });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'c2-2' });

    expect(result).toMatchObject({ ok: false, code: 'BALANCE_INSUFFICIENT' });
    expect(applyStripeRefundState).toHaveBeenCalledTimes(1);
    expect(errorMessages()).toContain('Could not mark the refund ledger row failed');
  });
});

/**
 * Slice 3 (S3-1, S3-2, SA Q-SA-5, C-8): the ledger records what Stripe actually
 * answered, and the caller is told the truth about it.
 */
describe('refund — what Stripe answered is what is recorded (slice 3)', () => {
  /** The first step of the CRM "refund issued" activity reads the invoice. */
  const activityRecorded = () => dbState.tablesTouched.includes('payment_invoices');
  const patchWritten = () => applyStripeRefundState.mock.calls[0][4] as Record<string, unknown>;

  it.each(['pending', 'requires_action'])(
    'S3-1/S3-2: a %s reply stays pending, IN_FLIGHT with the processing message, no side effects',
    async (status) => {
      stripeRefundsCreate.mockResolvedValue({ id: 're_s3', status });

      const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: `s3-${status}` });

      expect(result).toEqual({
        ok: false,
        code: 'IN_FLIGHT',
        message:
          'Stripe has accepted this refund and is still processing it. It will show as refunded once Stripe confirms. Do not refund it again.',
        // Money fix B #7a: the row this request opened.
        refundId: 'refund-row-1',
      });
      expect(patchWritten()).toMatchObject({ status: 'pending', processor_refund_id: 're_s3' });
      // C-8: absent, not null, so a webhook's time is never blanked.
      expect(patchWritten()).not.toHaveProperty('succeeded_at');
      expect(activityRecorded()).toBe(false);
    }
  );

  it('S3-1: an answer we do not recognise is treated as still in flight, never as success', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_s3', status: null });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 's3-null' });

    expect(result).toMatchObject({ ok: false, code: 'IN_FLIGHT' });
    expect(patchWritten()).toMatchObject({ status: 'pending' });
    expect(activityRecorded()).toBe(false);
  });

  it('S3-1: a succeeded reply records succeeded with succeeded_at, reports success and records the activity', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_s3', status: 'succeeded' });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 's3-ok' });

    expect(result).toMatchObject({ ok: true, processorRefundId: 're_s3', replayed: false });
    expect(patchWritten()).toMatchObject({ status: 'succeeded', processor_refund_id: 're_s3', succeeded_at: expect.any(String) });
    expect(activityRecorded()).toBe(true);
  });

  it('C-8 / Q-SA-5: a failed reply records failed with the Stripe reason and returns PROCESSOR_ERROR, no activity', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_s3', status: 'failed', failure_reason: 'expired_or_canceled_card' });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 's3-failed' });

    expect(result).toEqual({
      ok: false,
      code: 'PROCESSOR_ERROR',
      message: 'The refund could not be completed. Nothing has been charged back.',
    });
    expect(patchWritten()).toMatchObject({ status: 'failed', failure_code: 'expired_or_canceled_card' });
    expect(patchWritten()).not.toHaveProperty('succeeded_at');
    expect(activityRecorded()).toBe(false);
  });

  it('C-8 / Q-SA-5: a canceled reply records canceled and returns PROCESSOR_ERROR, no activity', async () => {
    stripeRefundsCreate.mockResolvedValue({ id: 're_s3', status: 'canceled' });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 's3-canceled' });

    expect(result).toMatchObject({ ok: false, code: 'PROCESSOR_ERROR' });
    expect(patchWritten()).toMatchObject({ status: 'canceled' });
    expect(patchWritten()).not.toHaveProperty('succeeded_at');
    expect(activityRecorded()).toBe(false);
  });

  it('the replay of a still-pending request keeps its own IN_FLIGHT wording', async () => {
    dbState.insertError = { code: '23505', message: 'duplicate key' };
    dbState.existingRefund = { id: 'refund-row-1', processor_refund_id: null, amount: 200, currency: 'ILS', status: 'pending' };

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'same-request' });

    expect(result).toMatchObject({
      ok: false,
      code: 'IN_FLIGHT',
      message: 'This refund is still being processed. Check again shortly before retrying.',
    });
  });

  it('C-4 / Q-SA-7: under a cap, a leg Stripe is still processing spends its share of the cap', async () => {
    dbState.transactionsById = {
      'tx-a': settledTransaction({ id: 'tx-a', amount: 100 }),
      'tx-b': settledTransaction({ id: 'tx-b', amount: 100 }),
      'tx-c': settledTransaction({ id: 'tx-c', amount: 100 }),
    };
    stripeRefundsCreate
      .mockResolvedValueOnce({ id: 're_a', status: 'pending' })
      .mockResolvedValueOnce({ id: 're_b', status: 'succeeded' });

    const result = await refundGroup({
      userId: 'user-1',
      transactionIds: ['tx-a', 'tx-b', 'tx-c'],
      source: 'app',
      clientRequestId: 'group-cap',
      maxTotal: 150,
    });

    // 100 in flight + 50 refunded = the cap. Without the budget step the second
    // leg would take 100 and the plan would be refunded 200 against a cap of 150.
    expect(stripeRefundsCreate.mock.calls.map(call => call[0].amount)).toEqual([10000, 5000]);
    expect(result.legs[0]).toMatchObject({ ok: false, code: 'IN_FLIGHT' });
    expect(result.refundedTotal).toBe(50);
  });

  /*
   * QA source guard for SA C-3 / Q-SA-6. The automation refund block
   * (`app/api/payments/blocks/execute/route.ts`) has no test file of its own,
   * and its route pulls in the whole kernel, so this pins the shape instead: on
   * any `!outcome.ok` the step still throws, and the `refund.failed` payment
   * event is emitted only when the code is NOT `IN_FLIGHT` (a refund Stripe is
   * still processing has not failed).
   */
  it('C-3 / Q-SA-6 (source guard): the automation refund block emits no refund.failed on IN_FLIGHT and still throws', () => {
    const { readFileSync } = jest.requireActual<typeof import('fs')>('fs');
    const { join } = jest.requireActual<typeof import('path')>('path');
    const source = readFileSync(
      join(__dirname, '..', '..', '..', 'app', 'api', 'payments', 'blocks', 'execute', 'route.ts'),
      'utf8'
    );

    // Exactly one refund.failed emit in the file, so it cannot reappear elsewhere.
    expect(source.match(/eventType:\s*'refund\.failed'/g)).toHaveLength(1);

    const start = source.indexOf('if (!outcome.ok) {');
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf('throw new Error(outcome.message);', start);
    expect(end).toBeGreaterThan(start);
    const failureBranch = source.slice(start, end);

    // The emit sits inside the IN_FLIGHT exclusion…
    expect(failureBranch).toMatch(
      /if \(outcome\.code !== 'IN_FLIGHT'\) \{\s*await emitPaymentEvent\(userId, \{\s*eventType: 'refund\.failed'/
    );
    // …and the throw is outside it: the guarded block closes before the throw.
    const guardStart = failureBranch.indexOf("if (outcome.code !== 'IN_FLIGHT') {");
    const afterGuard = failureBranch.slice(guardStart);
    expect(afterGuard.match(/\{/g)?.length).toBe(afterGuard.match(/\}/g)?.length);
  });
});

/**
 * Money that never went through a processor.
 *
 * A business collecting by bank transfer can take money through the platform —
 * `mark-paid` records it as a real transaction — but until now could never
 * record it coming back. The refund was refused, so the invoice stayed paid
 * forever, reports overstated, and the ledger export showed no reversal.
 *
 * The tests that matter here are the REFUSALS, again. Recording a refund is
 * writing "this money went back" with nothing to verify it against, so the one
 * thing that must never happen is recording it for money a processor is
 * actually holding.
 */
describe('refund — money returned by hand', () => {
  const manualTransaction = (over: Record<string, unknown> = {}) =>
    settledTransaction({
      processor_type: 'manual',
      stripe_payment_intent_id: null,
      stripe_charge_id: null,
      stripe_connect_account_id: null,
      account_resolution: null,
      ...over,
    });

  it('records the refund without calling Stripe', async () => {
    dbState.transaction = manualTransaction();

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      amount: 50,
      source: 'app',
      manual: true,
      clientRequestId: 'req-manual-1',
    });

    expect(result).toMatchObject({ ok: true, amount: 50, currency: 'ILS' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  /*
   * `pending` exists to cover the wait for a processor's answer. There is no
   * wait here — the money already moved — and a row left pending would hold
   * refund budget against a completed movement with nothing ever coming along
   * to close it, making the rest of the payment permanently un-refundable.
   */
  it('writes the ledger row already succeeded, not pending', async () => {
    dbState.transaction = manualTransaction();

    await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-manual-2',
    });

    expect(dbState.insertedRows).toHaveLength(1);
    expect(dbState.insertedRows[0]).toMatchObject({
      status: 'succeeded',
      processor_type: 'manual',
      stripe_connect_account_id: null,
    });
    expect(dbState.insertedRows[0].succeeded_at).toEqual(expect.any(String));
  });

  it('reports no processor reference rather than inventing one', async () => {
    dbState.transaction = manualTransaction();

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-manual-3',
    });

    // A reconciler matches on this field. A placeholder would match nothing and
    // read as a reference that has gone missing.
    expect(result).toMatchObject({ ok: true, processorRefundId: null });
  });

  // No account to resolve, so the guard that protects Stripe refunds must not
  // block the one path that never touches Stripe.
  it('does not need a resolved Stripe account', async () => {
    dbState.transaction = manualTransaction({ account_resolution: 'ambiguous' });

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-manual-4',
    });

    expect(result).toMatchObject({ ok: true });
  });

  /*
   * THE ONE THAT MATTERS.
   *
   * The flag says the business returned the money itself. If that were trusted
   * alone, a live card charge could be marked refunded: the invoice would
   * close, the booking would free, revenue would drop — and the client would
   * still be out of pocket holding a document saying they were repaid.
   */
  it('refuses to record a manual refund against processor money', async () => {
    dbState.transaction = settledTransaction({ processor_type: 'stripe' });

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-manual-5',
    });

    expect(result).toMatchObject({ ok: false, code: 'NOT_REFUNDABLE' });
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
    expect(dbState.insertedRows).toHaveLength(0);
  });

  /*
   * The subtler half of the same rule. A Stripe payment whose charge reference
   * was never recorded looks referenceless — but that money DID go through
   * Stripe and has to come back through it. Recording it by hand would leave a
   * real charge standing against a ledger claiming it was returned.
   */
  it('refuses for a Stripe payment that merely lost its reference', async () => {
    dbState.transaction = settledTransaction({
      processor_type: 'stripe',
      stripe_payment_intent_id: null,
      stripe_charge_id: null,
    });

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-manual-6',
    });

    expect(result).toMatchObject({ ok: false, code: 'NOT_REFUNDABLE' });
    expect(dbState.insertedRows).toHaveLength(0);
  });

  // Without the flag nothing changes: the caller has not asserted anything, so
  // the old refusal stands. This is what keeps every existing caller identical.
  it('still refuses manual money when the caller did not ask to record one', async () => {
    dbState.transaction = manualTransaction();

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      clientRequestId: 'req-manual-7',
    });

    expect(result).toMatchObject({ ok: false, code: 'MISSING_REFERENCE' });
    expect(dbState.insertedRows).toHaveLength(0);
  });

  it('tells the UI that manual money is recordable, and Stripe money is not', async () => {
    dbState.transaction = manualTransaction();
    await expect(getRefundability('user-1', 'tx-1')).resolves.toMatchObject({
      refundable: false,
      recordable: true,
    });

    dbState.transaction = settledTransaction({
      processor_type: 'stripe',
      stripe_payment_intent_id: null,
      stripe_charge_id: null,
    });
    await expect(getRefundability('user-1', 'tx-1')).resolves.toMatchObject({
      refundable: false,
      recordable: false,
    });
  });
});

/*
 * A business that has LEFT its payment processor.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The strict rule above — card money goes back to the card — is right while an
 * account is connected and becomes a trap the moment one is removed. Owners
 * leave Stripe (commonly to stop paying the percentage) and carry on invoicing;
 * any card payment they were still holding could then never be given back. No
 * refund could be issued, recording one was refused, and the client's money sat
 * as "held" for ever behind a button that could not work.
 *
 * These assert the narrow escape: with NO account left, the owner can say they
 * returned it another way, and the ledger records which of the two happened.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('refund — card money after the processor is gone', () => {
  const noAccount = () => {
    dbState.connectAccount = null;
  };

  it('records card money as returned when no account remains', async () => {
    dbState.transaction = settledTransaction({ processor_type: 'stripe' });
    noAccount();

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-gone-1',
    });

    expect(result.ok).toBe(true);
    // Nothing was asked of a processor that is not there any more.
    expect(stripeRefundsCreate).not.toHaveBeenCalled();
  });

  /*
   * The honesty of the ledger. `processor_type: 'manual'` now covers two
   * different events, and only one means "this never went through a card". The
   * flag is what keeps them apart, so the books never read as though a card was
   * credited when it was not.
   */
  it('marks it as returned outside the processor, not as an ordinary manual refund', async () => {
    dbState.transaction = settledTransaction({ processor_type: 'stripe' });
    noAccount();

    await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-gone-2',
    });

    expect(dbState.insertedRows[0]).toMatchObject({
      processor_type: 'manual',
      status: 'succeeded',
      metadata: { returned_outside_processor: true },
    });
  });

  it('leaves an ordinary manual refund unmarked', async () => {
    dbState.transaction = settledTransaction({
      processor_type: 'manual',
      stripe_payment_intent_id: null,
      stripe_charge_id: null,
    });

    await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-gone-3',
    });

    expect(dbState.insertedRows[0]).toMatchObject({ processor_type: 'manual' });
    expect(dbState.insertedRows[0].metadata).toEqual({});
  });

  /*
   * DISCONNECTED IS NOT GONE. Disconnecting stops new charges and keeps the
   * account; a refund does not need `charges_enabled`, so the card route is
   * still open and the strict rule still applies.
   */
  it('still refuses while an account is merely disconnected', async () => {
    dbState.transaction = settledTransaction({ processor_type: 'stripe' });
    dbState.connectAccount = { stripe_account_id: 'acct_disconnected' };

    const result = await refund({
      userId: 'user-1',
      transactionId: 'tx-1',
      source: 'app',
      manual: true,
      clientRequestId: 'req-gone-4',
    });

    expect(result).toMatchObject({ ok: false, code: 'NOT_REFUNDABLE' });
    expect(dbState.insertedRows).toHaveLength(0);
  });

  it('tells the UI to offer recording rather than a refund that cannot work', async () => {
    dbState.transaction = settledTransaction({ processor_type: 'stripe' });
    noAccount();

    const state = await getRefundability('user-1', 'tx-1');

    expect(state).toMatchObject({
      refundable: false,
      reason: 'ACCOUNT_GONE',
      recordable: true,
    });
  });

  it('still offers an ordinary refund while the account is there', async () => {
    dbState.transaction = settledTransaction({ processor_type: 'stripe' });

    expect(await getRefundability('user-1', 'tx-1')).toMatchObject({
      refundable: true,
      recordable: false,
    });
  });
});

/**
 * Money fix B #7a (audit R-2), SA conditions C-3, C-4, C-5, C-9.
 *
 * A reply that never arrived is not a refusal: Stripe may have made the refund.
 * The row stays `pending` (it holds its budget), the caller hears IN_FLIGHT,
 * and a NEW refund on the same payment is refused until the earlier one is
 * known, because the over-refund guard alone lets a second partial (40 + 40 of
 * 100) through.
 */
describe('Money fix B #7a: an unknown outcome is not a failure', () => {
  const failedPatches = () =>
    applyStripeRefundState.mock.calls
      .map(call => call[4] as Record<string, unknown>)
      .filter(patch => patch.status === 'failed');

  it.each([
    ['StripeConnectionError (no reply at all)', () => stripeError('StripeConnectionError', { message: 'Request timed out' })],
    ['StripeAPIError 500', () => stripeError('StripeAPIError', { message: 'server error', statusCode: 500 })],
    ['StripeIdempotencyError 409 (same key still in progress)', () =>
      stripeError('StripeIdempotencyError', { message: 'in use', statusCode: 409, code: 'idempotency_key_in_use' })],
    ['a plain socket error carrying a Node code', () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
  ])('%s leaves the row pending and answers IN_FLIGHT', async (_label, make) => {
    stripeRefundsCreate.mockRejectedValue(make());

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'lost-1' });

    expect(failedPatches()).toEqual([]);
    expect(result).toMatchObject({ ok: false, code: 'IN_FLIGHT', refundId: 'refund-row-1' });
  });

  it('a real refusal (StripeCardError 402) is still recorded failed', async () => {
    stripeRefundsCreate.mockRejectedValue(
      stripeError('StripeCardError', { message: 'declined', statusCode: 402, code: 'card_declined' })
    );

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'refused-1' });

    expect(result).toMatchObject({ ok: false, code: 'PROCESSOR_ERROR' });
    expect(failedPatches()).toHaveLength(1);
  });

  it("C-9: on a real refusal the CAS still keeps the webhook's succeeded (count 0 → info, no second write)", async () => {
    stripeRefundsCreate.mockRejectedValue(
      stripeError('StripeInvalidRequestError', { message: 'nope', statusCode: 400, code: 'charge_already_refunded' })
    );
    applyStripeRefundState.mockResolvedValue({ data: { count: 0 }, error: null });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', source: 'app', clientRequestId: 'c9-1' });

    expect(result.ok).toBe(false);
    expect(applyStripeRefundState).toHaveBeenCalledTimes(1);
    expect(childLog.info.mock.calls.map(call => call[1])).toContain("Webhook already recorded Stripe's answer; keeping it");
    expect(dbState.updates).toEqual([]);
  });
});

describe('Money fix B #7a: a new refund waits for an unconfirmed one on the same payment', () => {
  const earlier = (ageMinutes: number) => ({
    id: 'earlier-row',
    amount: 40,
    currency: 'ILS',
    created_at: new Date(Date.now() - ageMinutes * 60_000).toISOString(),
    stripe_connect_account_id: 'acct_1',
  });

  it('refuses, and never calls Stripe, while the earlier one cannot be found yet (C-4 names it)', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(3)], error: null });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'second-1' });

    expect(stripeRefundsCreate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, code: 'IN_FLIGHT' });
    expect((result as { message: string }).message).toMatch(/40/);
    expect((result as { message: string }).message).toMatch(/Stripe dashboard/);
    expect(dbState.insertedKeys).toEqual([]);
  });

  it('C-4: refuses with the same named message when Stripe cannot be reached', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(30)], error: null });
    stripeRefundsList.mockRejectedValue(stripeError('StripeConnectionError', { message: 'down' }));

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'second-2' });

    expect(stripeRefundsCreate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, code: 'IN_FLIGHT' });
    expect((result as { message: string }).message).toMatch(/Stripe dashboard/);
    expect(applyStripeRefundState).not.toHaveBeenCalled();
  });

  it('C-5: when the earlier one turns out to have gone through, records it and refuses this one once', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(3)], error: null });
    stripeRefundsList.mockResolvedValue({
      data: [{ id: 're_earlier', status: 'succeeded', metadata: { [REFUND_ROW_ID_METADATA_KEY]: 'earlier-row' } }],
      has_more: false,
    });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'second-3' });

    expect(stripeRefundsCreate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, code: 'NOT_REFUNDABLE' });
    expect((result as { message: string }).message).toMatch(/went through/);
    const [, , rowId, expected, patch] = applyStripeRefundState.mock.calls[0];
    expect([rowId, expected]).toEqual(['earlier-row', { status: 'pending', processorRefundId: null }]);
    expect(patch).toMatchObject({ status: 'succeeded', processor_refund_id: 're_earlier' });
  });

  it('C-5: when Stripe never made the earlier one (older than 10 min), marks it failed and carries on', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(30)], error: null });
    stripeRefundsCreate.mockResolvedValue({ id: 're_new', status: 'succeeded' });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'second-4' });

    const [, , rowId, , patch] = applyStripeRefundState.mock.calls[0];
    expect(rowId).toBe('earlier-row');
    expect(patch).toMatchObject({ status: 'failed', failure_code: 'not_created_at_stripe' });
    expect(stripeRefundsCreate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, processorRefundId: 're_new' });
  });
});

/**
 * SA CR-2: the three new refusals carry a structured reason, so the dialog can
 * say them in the owner's language. The English `message` stays for chat/logs.
 */
describe('Money fix B #7a: refusals the dialog can translate (CR-2)', () => {
  const earlier = (ageMinutes: number) => ({
    id: 'earlier-row',
    amount: 40,
    currency: 'ILS',
    created_at: '2026-12-10T09:00:00.000Z',
    stripe_connect_account_id: 'acct_1',
    idempotency_key: 'other',
    ...(ageMinutes < 10 ? { created_at: new Date(Date.now() - ageMinutes * 60_000).toISOString() } : {}),
  });

  it('a lost reply says kind "unconfirmed"', async () => {
    stripeRefundsCreate.mockRejectedValue(stripeError('StripeConnectionError', { message: 'timeout' }));

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'cr2-1' });

    expect(result).toMatchObject({ ok: false, refusal: { kind: 'unconfirmed' } });
  });

  it('an earlier refund that went through says kind, amount and currency', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(3)], error: null });
    stripeRefundsList.mockResolvedValue({
      data: [{ id: 're_e', status: 'succeeded', metadata: { [REFUND_ROW_ID_METADATA_KEY]: 'earlier-row' } }],
      has_more: false,
    });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'cr2-2' });

    expect(result).toMatchObject({
      ok: false,
      refusal: { kind: 'earlier_went_through', amount: 40, currency: 'ILS' },
    });
  });

  it('an earlier refund that cannot be checked says kind, amount, currency and date', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(30)], error: null });
    stripeRefundsList.mockRejectedValue(stripeError('StripeConnectionError', { message: 'down' }));

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'cr2-3' });

    expect(result).toMatchObject({
      ok: false,
      refusal: { kind: 'earlier_unconfirmed', amount: 40, currency: 'ILS', date: '2026-12-10' },
    });
  });

  it('an earlier refund Stripe is still processing says kind "earlier_processing"', async () => {
    listUnconfirmed.mockResolvedValue({ data: [earlier(3)], error: null });
    stripeRefundsList.mockResolvedValue({
      data: [{ id: 're_p', status: 'pending', metadata: { [REFUND_ROW_ID_METADATA_KEY]: 'earlier-row' } }],
      has_more: false,
    });

    const result = await refund({ userId: 'user-1', transactionId: 'tx-1', amount: 40, source: 'app', clientRequestId: 'cr2-4' });

    expect(result).toMatchObject({ ok: false, refusal: { kind: 'earlier_processing', amount: 40, currency: 'ILS' } });
  });
});

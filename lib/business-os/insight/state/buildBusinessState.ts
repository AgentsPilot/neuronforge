/**
 * Assemble one read of the whole business.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MODELLED ON `buildBriefingFacts`, DELIBERATELY
 *
 * That function is the best existing instance of this shape in the codebase:
 * one `Promise.all`, every read degrading on its own with a warn and a safe
 * default, and one slow read deliberately left outside the batch so it delays
 * nothing. Copying it rather than inventing a pattern means the failure
 * behaviour is already understood.
 *
 * ONE READ FAILING MUST NOT TAKE THE SNAPSHOT DOWN. Each face records its own
 * `read.state`, so a conclusion that depends on money is withheld while a
 * conclusion that depends on work is still drawn — the finance module's
 * per-section model, applied one altitude up.
 *
 * AND IT MUST NOT TURN INTO A ZERO. A face that could not be read says so;
 * nothing here substitutes an empty array for an unreadable one. That
 * distinction is the whole reason `FaceState` has four values and not two.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS COSTS, HONESTLY
 *
 * Six reads plus `findGaps`' own. `insight-detect` runs DAILY at 03:30 — not
 * every fifteen minutes; that is `insight-actions`, which only drains the send
 * queue — with `RUN_BUDGET_MS = 240_000` and `maxDuration = 300`. A once-daily
 * job can afford this. At a fifteen-minute cadence it could not.
 *
 * It is a net REDUCTION only once detectors read from it instead of issuing
 * their own queries: around twelve read `payment_invoices`, ten read
 * `scheduling_bookings`, twelve read `crm_contacts`. Until then it is added
 * cost, and `usersRemaining` on the cron response is the instrument that will
 * say if that matters.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/state/buildBusinessState
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { findGaps, ownerGaps } from '@/lib/business-os/gaps/findGaps';
import { NO_COVERAGE, type AgentCoverage } from '@/lib/business-os/gaps/coverage';
import { loadHandlerFacts } from '@/lib/business-os/jobs/loadHandlerFacts';
import { unknownHandlerFacts } from '@/lib/business-os/jobs/whoHandles';
import { OPERATIONAL_AUTOMATIONS } from '@/lib/business-os/gaps/automations';
import { installedAutomations, availableAutomations } from '@/lib/business-os/automations/install';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import {
  paymentInvoiceRepository,
  ISSUED_INVOICE_STATUSES,
  type PaymentInvoice,
} from '@/lib/repositories/PaymentRepository';
import type { BusinessProfile } from '@/lib/repositories/BusinessProfileRepository';
import { resolveBusinessHealth } from '../health/resolveBusinessHealth';
import { buildLearned } from '../learn/buildLearned';
import type {
  AutomationFace,
  BusinessState,
  HealthFace,
  MoneyByCurrency,
  MoneyFace,
  OutstandingInvoice,
  StoppedAutomation,
  TempoFace,
  WorkFace,
} from './BusinessState';

const logger = createLogger({ module: 'BusinessState' });

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How many outstanding invoices the money face will read.
 *
 * Not a page size: a ceiling that tells us when it was hit. The repository
 * defaults to 50, and a silent truncation of money is exactly the shape the
 * finance module refuses — a read that stopped short yields "at least", never a
 * total presented as complete.
 */
const INVOICE_CEILING = 500;

/** Three letters A-Z, or it is not a currency. Never assumed to be USD. */
const CURRENCY = /^[A-Z]{3}$/;

/**
 * Run a read and never let it throw into the snapshot.
 *
 * Returns the value or null, so each face decides what null means for it
 * rather than every read guessing.
 */
async function settle<T>(
  label: string,
  userId: string,
  read: () => Promise<T>
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    logger.warn({ err: error, userId, read: label }, 'Business state read failed; its face will say so');
    return null;
  }
}


/** Weeks of history the tempo face carries. */
const TEMPO_WEEKS = 10;
const TEMPO_WEEK_MS = 7 * 86_400_000;

/**
 * The tables whose creation rhythm is worth watching.
 *
 * The four an owner would name if asked what a week consists of: work coming
 * in, money arriving, bills going out, people appearing. Counts of rows
 * CREATED, never sums — a sum would make this a money claim, and money claims
 * belong to the money face.
 */
const TEMPO_TABLES = [
  'scheduling_bookings',
  'payment_transactions',
  'payment_invoices',
  'crm_contacts',
] as const;

/**
 * Rows created per week per table, oldest week first.
 *
 * A table that cannot be read is OMITTED, not zeroed. INV-1 again: zeros are a
 * claim that nothing happened, and the whole value of this face is telling a
 * stop apart from a silence.
 */
async function tempoFace(
  supabase: SupabaseClient,
  userId: string,
  now: Date
): Promise<TempoFace> {
  const since = new Date(now.getTime() - TEMPO_WEEKS * TEMPO_WEEK_MS).toISOString();

  /**
   * One readable series. Widened to `string` deliberately: `TEMPO_TABLES` is
   * `as const`, so an inferred return carries the four literal names and is
   * then not assignable to `TempoFace.weekly`, whose `table` is a `string`
   * because a caller has no business matching on which tables we happen to
   * watch.
   */
  type Series = { table: string; perWeek: number[] };

  const reads = await Promise.all(
    TEMPO_TABLES.map(async (table): Promise<Series | null> => {
      /*
       * Per-series isolation, like `settle` gives every other face.
       *
       * The first version let a THROW escape — not just a returned error —
       * and a test with a stub client took the entire snapshot down with it.
       * Every face here is built so that one failing read costs that read and
       * nothing else; this one was the exception until it was caught.
       */
      let data: Array<{ created_at?: string | null }> | null = null;
      try {
        const result = await supabase
          .from(table)
          .select('created_at')
          .eq('user_id', userId)
          .gte('created_at', since);
        if (result.error) throw result.error;
        data = (result.data ?? []) as Array<{ created_at?: string | null }>;
      } catch (err) {
        logger.warn({ err, userId, table }, 'Tempo series unreadable; omitting it');
        return null;
      }

      const perWeek = Array<number>(TEMPO_WEEKS).fill(0);
      for (const row of data ?? []) {
        const at = Date.parse((row as { created_at?: string | null }).created_at ?? '');
        if (!Number.isFinite(at)) continue;
        const weeksAgo = Math.floor((now.getTime() - at) / TEMPO_WEEK_MS);
        if (weeksAgo < 0 || weeksAgo >= TEMPO_WEEKS) continue;
        perWeek[TEMPO_WEEKS - 1 - weeksAgo] += 1;
      }
      return { table, perWeek };
    })
  );

  const weekly = reads.filter((r): r is Series => r !== null);

  /*
   * Fails to REFUSE. A timing claim built on a partial picture is worse than
   * no timing claim: the series that failed to read might be the one still
   * running, and without it a stop looks total when it is not.
   */
  if (weekly.length < TEMPO_TABLES.length) {
    return {
      read: {
        state: weekly.length === 0 ? 'unreadable' : 'partial',
        onUnknown: 'refuse',
        reason: `${TEMPO_TABLES.length - weekly.length} of ${TEMPO_TABLES.length} series unreadable`,
      },
      weekly: weekly.length > 0 ? weekly : null,
      weeks: TEMPO_WEEKS,
    };
  }

  return { read: { state: 'ok', onUnknown: 'refuse' }, weekly, weeks: TEMPO_WEEKS };
}

export async function buildBusinessState(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date()
): Promise<BusinessState> {
  const [gaps, invoices, handlerFacts, installed, available, profile, health, tempo] = await Promise.all([
    settle('gaps', userId, () => findGaps(userId, { now })),
    /*
     * `status` is a COMMA-SEPARATED string here, not an array — the repository
     * splits it and turns two or more into one `.in()` filter.
     *
     * And the limit is explicit, because the default is 50. A business with
     * more outstanding invoices than that would have had its money quietly
     * understated, which is the failure this whole face exists to avoid.
     * `INVOICE_CEILING` is high enough not to bite and detectable when it does.
     */
    settle('invoices', userId, () =>
      paymentInvoiceRepository.list(userId, {
        status: ISSUED_INVOICE_STATUSES.join(','),
        limit: INVOICE_CEILING,
      })
    ),
    /*
     * WHO HANDLES EACH JOB, loaded once per snapshot (Learning Loop Phase A
     * slice 4, SA ruling R-3). It carries the same `coverageByBoth` pass this
     * read used to make on its own (`agentCoverage`), plus the chaser switches,
     * so the automation face below and anything that asks the resolver from
     * this state share one read.
     */
    settle('handlerFacts', userId, () => loadHandlerFacts(userId)),
    /*
     * `ensureEssentials: false`, because ASSEMBLING STATE MUST NOT WRITE.
     *
     * `installedAutomations` installs the essential agents before its read, on
     * purpose, for an owner opening the agents list. This function is called by
     * `app/api/cron/insight-detect` for every business and by two read-only
     * scripts, none of which is a person looking at a list — so the cron was
     * creating agents as a side effect of reading, and a script that announced
     * itself READ-ONLY created one on a live account.
     *
     * Nothing is lost by declining here: the agents list and the refund flow
     * both still install, and a refund request reaches the refund route, so an
     * owner who never opens the list still gets the assessor the moment a
     * client asks for money back.
     */
    settle('installedAutomations', userId, () =>
      installedAutomations(userId, { ensureEssentials: false })
    ),
    settle('availableAutomations', userId, () => availableAutomations(userId)),
    settle('profile', userId, () => businessProfileRepository.findByUserId(userId)),
    settle('health', userId, () => resolveBusinessHealth(supabase, userId, now.getTime())),
    tempoFace(supabase, userId, now),
  ]);

  /*
   * AFTER the batch, because it needs the profile the batch just read.
   *
   * Its own four reads run in parallel inside it, and each returns its own
   * refusal rather than throwing, so this adds one await and not one
   * sequential chain. `buildBriefingFacts` leaves a dependent read outside its
   * batch the same way.
   */
  const learned = await buildLearned(supabase, userId, profile?.data ?? null, now);

  /*
   * Coverage as the automation face has always taken it: the gap view, or null
   * when it could not be read (the face then says so and covers nothing).
   * Unknown facts count as unread, the open direction.
   */
  const coverage: AgentCoverage | null =
    handlerFacts && handlerFacts.readState === 'ok' ? handlerFacts.coverageByGap : null;

  return {
    userId,
    at: now.toISOString(),
    work: workFace(gaps),
    money: moneyFace(invoices?.data ?? null, now),
    automation: automationFace(coverage, installed, available, profile?.data ?? null),
    health: healthFace(health),
    tempo,
    learned,
    /* The resolver's facts, for any reader of this state that asks who
       handles a job (`lib/business-os/jobs/whoHandles`). Unknown when unread,
       which every answer turns into "the owner". */
    handlers: handlerFacts ?? unknownHandlerFacts(),

    /*
     * Declared, not built. `not_built` rather than `unreadable`, because "no
     * code asks this yet" and "the read failed" are different facts and
     * collapsing them is how a fabricated zero passes for a measurement.
     */
    operations: {
      read: { state: 'not_built', onUnknown: 'refuse', reason: 'no consumer yet' },
      outcomes: null,
    },
    people: {
      read: { state: 'not_built', onUnknown: 'refuse', reason: 'no consumer yet' },
      contacts: null,
    },
    readiness: {
      read: { state: 'not_built', onUnknown: 'assume_absent', reason: 'no consumer yet' },
      blockingKinds: null,
    },
  };
}

function workFace(gaps: Awaited<ReturnType<typeof findGaps>> | null): WorkFace {
  if (!gaps) {
    /*
     * Refuse rather than assume. An empty gap list and an unreadable one look
     * identical downstream, and "nothing is stuck" is a strong claim to make
     * from a failed query.
     */
    return {
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'findGaps failed' },
      gaps: [],
      ownerBlocked: [],
    };
  }

  return {
    read: { state: 'ok', onUnknown: 'refuse' },
    gaps,
    ownerBlocked: ownerGaps(gaps),
  };
}

function moneyFace(invoices: PaymentInvoice[] | null, now: Date): MoneyFace {
  if (!invoices) {
    return {
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'invoice read failed' },
      byCurrency: [],
      outstanding: [],
      unreadableRows: 0,
    };
  }

  const buckets = new Map<string, { outstanding: number; invoices: number; oldest: number | null }>();
  const outstanding: OutstandingInvoice[] = [];
  let unreadableRows = 0;

  for (const invoice of invoices) {
    const rawCurrency: unknown = invoice.currency;
    const code = typeof rawCurrency === 'string' ? rawCurrency.trim().toUpperCase() : '';

    const rawAmount: unknown = invoice.amount;
    const amount =
      rawAmount === null || rawAmount === undefined ? NaN : Number(rawAmount);

    /*
     * A row missing either half is counted, never folded in and never zeroed.
     * `Number(null)` is 0 and 0 is finite, so null is rejected before Number —
     * the same trap that turned an absent event value into a real zero.
     */
    if (!CURRENCY.test(code) || !Number.isFinite(amount)) {
      unreadableRows++;
      continue;
    }

    const bucket = buckets.get(code) ?? { outstanding: 0, invoices: 0, oldest: null };
    bucket.outstanding += amount;
    bucket.invoices += 1;

    /*
     * Age past due. NaN when there is no readable due date, which
     * `splitByCoverage` treats as the owner's: an item we cannot place in time
     * is one we must not hide behind an agent.
     */
    const dueDate: unknown = invoice.due_date;
    let ageDays = Number.NaN;
    if (typeof dueDate === 'string') {
      const due = new Date(dueDate).getTime();
      if (!Number.isNaN(due)) {
        ageDays = Math.floor((now.getTime() - due) / DAY_MS);
        if (ageDays > 0) {
          bucket.oldest = bucket.oldest === null ? ageDays : Math.max(bucket.oldest, ageDays);
        }
      }
    }

    outstanding.push({
      id: String((invoice as { id?: unknown }).id ?? ''),
      ageDays,
      amount,
      currency: code,
    });

    buckets.set(code, bucket);
  }

  const byCurrency: MoneyByCurrency[] = [...buckets.entries()]
    .map(([currency, bucket]) => ({
      currency,
      outstanding: Math.round(bucket.outstanding * 100) / 100,
      invoices: bucket.invoices,
      oldestOverdueDays: bucket.oldest,
    }))
    .sort((a, b) => b.outstanding - a.outstanding);

  /* Hitting the ceiling means the figures are a floor, and must say so. */
  const truncated = invoices.length >= INVOICE_CEILING;
  const problems: string[] = [];
  if (unreadableRows > 0) {
    problems.push(`${unreadableRows} invoice rows had no readable currency or amount`);
  }
  if (truncated) {
    problems.push(`read stopped at ${INVOICE_CEILING} invoices, so every total is a floor`);
  }

  return {
    read: problems.length > 0
      ? { state: 'partial', onUnknown: 'refuse', reason: problems.join('; ') }
      : { state: 'ok', onUnknown: 'refuse' },
    byCurrency,
    outstanding,
    unreadableRows,
  };
}

function automationFace(
  coverage: AgentCoverage | null,
  installed: Awaited<ReturnType<typeof installedAutomations>> | null,
  available: Awaited<ReturnType<typeof availableAutomations>> | null,
  profile: BusinessProfile | null
): AutomationFace {
  /*
   * COVERAGE FAILS OPEN, and that is not a default — it is the rule
   * `gaps/coverage.ts` states and `NO_COVERAGE` exists to express: if we cannot
   * tell what an agent is handling, nothing is covered, so the owner is told.
   * The opposite error is a card that was never shown and therefore never
   * discovered.
   */
  const byGap = coverage ?? NO_COVERAGE;

  const stopped: StoppedAutomation[] = (installed ?? [])
    .filter(automation => automation.stopped !== null)
    .map(automation => ({
      agentId: automation.agentId,
      automationId: automation.automationId ?? null,
      category: automation.stopped!.category,
      reason: automation.stopped!.message,
    }));

  /* The six standing permissions, by the column each one lives on. */
  const operationalEnabled = new Set<string>();
  if (profile) {
    const columns = profile as unknown as Record<string, unknown>;
    for (const automation of OPERATIONAL_AUTOMATIONS) {
      if (columns[automation.column] === true) operationalEnabled.add(automation.id);
    }
  }

  const unread: string[] = [];
  if (!coverage) unread.push('coverage');
  if (!installed) unread.push('installed');
  if (!available) unread.push('available');
  if (!profile) unread.push('operational permissions');

  return {
    read: unread.length === 0
      ? { state: 'ok', onUnknown: 'assume_present' }
      : {
          /*
           * `assume_present` means "assume the work is NOT covered", which is
           * the open direction: an unread estate must never let the advisor
           * claim a robot is handling something.
           */
          state: unread.length === 4 ? 'unreadable' : 'partial',
          onUnknown: 'assume_present',
          reason: `could not read: ${unread.join(', ')}`,
        },
    byGap,
    operationalEnabled,
    stopped,
    installed: (installed ?? []).map(automation => automation.automationId).filter(Boolean),
    available: (available ?? []).map(automation => automation.automationId).filter(Boolean),
  };
}

function healthFace(health: Awaited<ReturnType<typeof resolveBusinessHealth>> | null): HealthFace {
  if (!health) {
    return {
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'health read failed' },
      health: null,
    };
  }

  return { read: { state: 'ok', onUnknown: 'refuse' }, health };
}

// lib/repositories/ClientSendDecisionRepository.ts
//
// The one reader and the one writer of `client_send_decisions` (migration 20261145).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT A ROW IS (Learning Loop Phase A, slice 5a, SA ruling R-1)
//
// One decision the pre-send gate took about one message to one client: pass,
// hold, refuse or owner. The pass row is the CLAIM. It is written before the
// send, so it is also the cross-queue dedupe record (J-R3): a second automatic
// sender for the same job and entity inside the job's interval meets it and is
// recorded as a refusal instead.
//
// Every write goes through the `claim_client_send` RPC, which locks (user, job,
// entity) for its transaction. The only direct updates here are the two that
// follow a send: `markSendFailed` (a definite provider rejection, so the claim
// does not block a retry, W-Q5) and `supersedeLiveHolds` (the owner sent it
// themselves, SR-6). The store guard (`oneWriterPerStore.guard.test.ts`) fails
// on any other `.from('client_send_decisions')` in product code.
//
// TENANT ISOLATION (tenant-isolation-guard). This runs as the service role, so
// RLS does not protect it. Every method takes the `userId` of the row being
// processed or of `getUser()`, never one from a payload, and every query names
// it. The claim RPC receives every parameter by name, so nothing a caller adds
// can reach the row.
//
// SERVER ONLY. Never import this from a 'use client' module (CLAUDE.md rule 1).
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import { ADMIN_READ_MAX_PAGES, AdminReadCeilingError, chunkIds, readAllPages } from './adminPagedRead';
import type {
  AdminEarlierMessageRow,
  AdminSendDecisionRow,
  AdminWindowMessageRow,
  AgentRepositoryResult as RepositoryResult,
  ClaimClientSendInput,
  ClaimClientSendResult,
  ClientSendDecisionKind,
  ClientSendDecisionRow,
  ExpiredHeldSend,
  HeldSendRow,
  LiveHoldKey,
} from './types';

/** The shape the RPC returns, one row. Names chosen in 20261145 to avoid plpgsql OUT-variable clashes. */
interface ClaimRpcRow {
  result_id: string;
  result_decision: ClientSendDecisionKind;
  claimed: boolean;
  conflict_id: string | null;
  conflict_sender: string | null;
}

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE HOLD LIFECYCLE (Learning Loop Phase A slice 7, A2-R2, SA ruling R-4).
 *
 * A held send IS its decision row (`decision = 'hold'`); there is no second
 * store. One path moves it, for every sender:
 *
 *   held ─ startRelease ─▶ released | released_edited ─ (send ok) ─ stays
 *                                   │ definite failure ─ revertRelease ─▶ held
 *                                   │ no longer open   ─ closeNotOpen ─▶ superseded
 *   held ─ reject ───────▶ rejected
 *   held ─ expireDue (RPC 20261149) ─▶ expired (+ one ignored reaction)
 *   held ─ supersedeLiveHolds (the owner sent it another way) ─▶ superseded
 *
 * Every transition out of `held` is CONDITIONAL on `hold_status = 'held'`, so a
 * release racing the expiry, or two presses, resolve to exactly one (R-4). The
 * route reads the row with `findById(id, userId)` first; every method here
 * still names `user_id` (tenant-isolation-guard), except the cron's expiry
 * claim, which is unscoped by design.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** How many held items one owner's Needs-you list reads. Holds expire in three days, so this only bounds a runaway. */
const HELD_LIST_LIMIT = 200;
/** How long an expired item stays on the card when the briefing never names it (OQ-8: at most 24 hours). */
const EXPIRED_SHOWN_MS = 24 * 60 * 60 * 1000;
/** Live holds read for the resolver, per business. Under PostgREST's max-rows (FF-1d). */
const LIVE_HOLDS_LIMIT = 500;

const HELD_COLUMNS =
  'id, job_id, entity_type, entity_id, contact_id, sender, reasons, inputs, origin, message, hold_status, held_at, expires_at, resolved_at';

/**
 * What the learning loop's admin measures read (Phase B, B2-R10, SA SB-4):
 * keys, times, the decision and its reason codes. Never `inputs`, `origin` or
 * `message` (a message body, an amount). Pinned by `adminReadMethods.guard.test.ts`.
 */
export const ADMIN_DECISION_COLUMNS =
  'id, user_id, created_at, job_id, entity_id, sender, decision, reasons, hold_status, resolved_at, send_failed_at';

/** What the once-per-entity lookback reads: enough to pair two messages, nothing else. */
export const ADMIN_EARLIER_MESSAGE_COLUMNS =
  'id, user_id, created_at, job_id, entity_id, sender, decision, send_failed_at';

/**
 * What the Health tile's all-accounts read takes (Phase B slice B-3, B2-R3):
 * enough to pair two messages and to see a prevented double, nothing else.
 * `user_id` is here because the tile pairs on `(user_id, job_id, entity_id)`
 * (SA WR-5). Pinned by `adminReadMethods.guard.test.ts`.
 */
export const ADMIN_WINDOW_MESSAGE_COLUMNS =
  'id, user_id, created_at, job_id, entity_id, sender, decision, reasons, send_failed_at';

/** The decisions the tile reads: messages (`pass`, `owner`) and refusals (a prevented double). Holds never pair. */
const ADMIN_WINDOW_DECISIONS = ['pass', 'owner', 'refuse'] as const;

/** The expiry RPC's row (20261149). Names chosen there to avoid plpgsql OUT-variable clashes. */
interface ExpireRpcRow {
  expired_id: string;
  expired_user_id: string;
  expired_job_id: string;
  expired_entity_type: string;
  expired_entity_id: string;
  expired_sender: string;
}

export class ClientSendDecisionRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    // Service role on purpose: the owner may only SELECT this table (20261145), and
    // every write is the gate's, from a cron, an agent run or an owner route.
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'ClientSendDecisionRepository' });
  }

  /**
   * Record one gate decision through the claim RPC.
   *
   * For `pass` and `hold` the RPC may answer `claimed: false` with a `refuse`
   * row instead: a live claim for the same job and entity already exists inside
   * the interval, a live hold exists, or (20261150, C7-1) a hold the owner
   * rejected or that expired was answered inside the interval, so an owner who
   * said Don't send is not asked again. `owner` and `refuse` are always
   * recorded as asked.
   */
  async claim(input: ClaimClientSendInput): Promise<RepositoryResult<ClaimClientSendResult>> {
    const startTime = Date.now();
    try {
      if (!input.userId) throw new Error('claim needs the userId of the row being processed');

      const { data, error } = await this.supabase.rpc('claim_client_send', {
        p_user_id: input.userId,
        p_job_id: input.jobId,
        p_entity_type: input.entityType,
        p_entity_id: input.entityId,
        p_contact_id: input.contactId,
        p_sender: input.sender,
        p_decision: input.decision,
        p_reasons: input.reasons,
        p_inputs: input.inputs,
        p_origin: input.origin,
        p_message: input.message,
        p_min_interval: input.minInterval,
        p_hold_days: input.holdDays,
      });

      if (error) throw error;

      const row = (Array.isArray(data) ? data[0] : data) as ClaimRpcRow | null | undefined;
      if (!row?.result_id) throw new Error('claim_client_send returned no row');

      return {
        data: {
          decisionId: row.result_id,
          decision: row.result_decision,
          claimed: row.claimed === true,
          conflictId: row.conflict_id ?? null,
          conflictSender: row.conflict_sender ?? null,
        },
        error: null,
      };
    } catch (error) {
      this.logger.error(
        {
          err: error,
          userId: input.userId,
          jobId: input.jobId,
          entityId: input.entityId,
          sender: input.sender,
          decision: input.decision,
          duration: Date.now() - startTime,
        },
        'Could not record a pre-send gate decision'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * The provider definitely rejected a send this row claimed: release the claim
   * so a retry is not blocked (SA ruling W-Q5). Only pass and owner rows, only
   * once, only this user's.
   */
  async markSendFailed(decisionId: string, userId: string): Promise<RepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ send_failed_at: new Date().toISOString() })
        .eq('id', decisionId)
        .eq('user_id', userId)
        .in('decision', ['pass', 'owner'])
        .is('send_failed_at', null)
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length > 0, error: null };
    } catch (error) {
      this.logger.error({ err: error, decisionId, userId }, 'Could not mark a claimed send as failed');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The owner sent it themselves: close every live hold for this job and entity
   * as `superseded` (J-R8, SR-6). Called only AFTER the owner's send succeeded.
   * No hold exists before slice 8 turns the checks on, so today this closes
   * nothing; it is here so the owner path is complete from the first slice.
   */
  async supersedeLiveHolds(params: {
    userId: string;
    jobId: string;
    entityId: string;
  }): Promise<RepositoryResult<number>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ hold_status: 'superseded', resolved_at: new Date().toISOString() })
        .eq('user_id', params.userId)
        .eq('job_id', params.jobId)
        .eq('entity_id', params.entityId)
        .eq('hold_status', 'held')
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length, error: null };
    } catch (error) {
      this.logger.error({ err: error, ...params }, 'Could not supersede live holds after an owner send');
      return { data: null, error: error as Error };
    }
  }

  /**
   * When this business last wrote to this client for this job, whichever
   * sender and whichever entity, since `since`: the newest `pass` or `owner`
   * row whose send did not definitely fail. Null data when there is none.
   *
   * The client-spacing read of the pre-send gate (owner decision 2026-12-09:
   * no two emails about invoices to the same client within 3 days). A `pass`
   * row is written before its send and kept unless the provider definitely
   * rejected it, so an unconfirmed send counts, which is the safe side.
   * User-scoped; served by the claim index (user_id, job_id, ...).
   */
  async lastSendToContact(params: {
    userId: string;
    jobId: string;
    contactId: string;
    since: Date;
  }): Promise<RepositoryResult<string>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .select('created_at')
        .eq('user_id', params.userId)
        .eq('job_id', params.jobId)
        .eq('contact_id', params.contactId)
        .in('decision', ['pass', 'owner'])
        .is('send_failed_at', null)
        .gte('created_at', params.since.toISOString())
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) throw error;
      const latest = (data as Array<{ created_at: string }> | null)?.[0]?.created_at ?? null;
      return { data: latest, error: null };
    } catch (error) {
      this.logger.error(
        { err: error, userId: params.userId, jobId: params.jobId },
        'Could not read when this client was last written to'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Has the owner already RELEASED a hold on this entity for this reason?
   *
   * A release means she chose to send it. A check that held the same entity
   * again for the same reason at its next milestone would alert her about
   * something she already decided (money audit #11, SA point 11): the check
   * asks this first and stays quiet when the answer is yes. User-scoped.
   */
  async hasReleasedHoldWithReason(params: {
    userId: string;
    jobId: string;
    entityId: string;
    reason: string;
  }): Promise<RepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .select('id')
        .eq('user_id', params.userId)
        .eq('job_id', params.jobId)
        .eq('entity_id', params.entityId)
        .in('hold_status', ['released', 'released_edited'])
        .contains('reasons', [params.reason])
        .limit(1);

      if (error) throw error;
      return { data: ((data as Array<{ id: string }> | null) ?? []).length > 0, error: null };
    } catch (error) {
      this.logger.error(
        { err: error, userId: params.userId, jobId: params.jobId },
        'Could not read whether this hold was released before'
      );
      return { data: null, error: error as Error };
    }
  }

  /** One decision, this user's only. Null data when it is not theirs or does not exist. */
  async findById(id: string, userId: string): Promise<RepositoryResult<ClientSendDecisionRow>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      return { data: (data as ClientSendDecisionRow | null) ?? null, error: null };
    } catch (error) {
      this.logger.error({ err: error, id, userId }, 'Could not read a send decision');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The owner's held items for Needs-you (A2-R4): every live hold, and every
   * expired one the briefing has not named yet and that expired less than a
   * day ago (OQ-8, D-4: "Not sent: you didn't get to it"). User-scoped.
   */
  async listForNeedsYou(
    userId: string,
    now: Date
  ): Promise<RepositoryResult<HeldSendRow[]>> {
    try {
      const since = new Date(now.getTime() - EXPIRED_SHOWN_MS).toISOString();
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .select(HELD_COLUMNS)
        .eq('user_id', userId)
        .eq('decision', 'hold')
        .or(`hold_status.eq.held,and(hold_status.eq.expired,briefed_at.is.null,resolved_at.gte.${since})`)
        .order('held_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(HELD_LIST_LIMIT);

      if (error) throw error;
      return { data: (data ?? []) as HeldSendRow[], error: null };
    } catch (error) {
      this.logger.error({ err: error, userId }, 'Could not read the held sends');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Every live hold of one business, as (job, entity) keys, for the resolver
   * (task 7.7: a live hold means the owner handles it). User-scoped.
   */
  async listLiveHolds(userId: string): Promise<RepositoryResult<LiveHoldKey[]>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .select('job_id, entity_id')
        .eq('user_id', userId)
        .eq('hold_status', 'held')
        .order('held_at', { ascending: true })
        .limit(LIVE_HOLDS_LIMIT);

      if (error) throw error;
      return {
        data: ((data ?? []) as Array<{ job_id: string; entity_id: string }>).map(row => ({
          jobId: row.job_id,
          entityId: row.entity_id,
        })),
        error: null,
      };
    } catch (error) {
      this.logger.error({ err: error, userId }, 'Could not read the live holds');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The owner pressed Send (or Edit and send): `held` → `released` /
   * `released_edited`, BEFORE the send (SA SR-6), so it wins the race with
   * the expiry. Only a live hold whose three days have not run out: once
   * `expires_at` has passed, silence already meant no (D-4). `true` when this
   * call moved it.
   */
  async startRelease(
    id: string,
    userId: string,
    edited: boolean,
    now: Date = new Date()
  ): Promise<RepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ hold_status: edited ? 'released_edited' : 'released', resolved_at: now.toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('decision', 'hold')
        .eq('hold_status', 'held')
        .gt('expires_at', now.toISOString())
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length > 0, error: null };
    } catch (error) {
      this.logger.error({ err: error, id, userId }, 'Could not start releasing a held send');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The released send definitely did not go: back to `held` if its three
   * days have not run out (SR-6), so the owner can try again and the expiry
   * still applies. `true` when it went back.
   */
  async revertRelease(
    id: string,
    userId: string,
    now: Date = new Date()
  ): Promise<RepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ hold_status: 'held', resolved_at: null })
        .eq('id', id)
        .eq('user_id', userId)
        .in('hold_status', ['released', 'released_edited'])
        .gt('expires_at', now.toISOString())
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length > 0, error: null };
    } catch (error) {
      this.logger.error({ err: error, id, userId }, 'Could not put a failed release back on hold');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The thing the held message was about is no longer open (the invoice was
   * paid, the quote answered): nothing was sent, and the item closes as
   * `superseded` rather than waiting to expire (A2-R5).
   */
  async closeNotOpen(id: string, userId: string): Promise<RepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ hold_status: 'superseded', resolved_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .in('hold_status', ['held', 'released', 'released_edited'])
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length > 0, error: null };
    } catch (error) {
      this.logger.error({ err: error, id, userId }, 'Could not close a held send that is no longer open');
      return { data: null, error: error as Error };
    }
  }

  /** The owner pressed Don't send: `held` → `rejected`. Conditional; `true` when this call moved it. */
  async reject(id: string, userId: string): Promise<RepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ hold_status: 'rejected', resolved_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('decision', 'hold')
        .eq('hold_status', 'held')
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length > 0, error: null };
    } catch (error) {
      this.logger.error({ err: error, id, userId }, 'Could not reject a held send');
      return { data: null, error: error as Error };
    }
  }

  /**
   * ⟨unscoped-by-design⟩ The cron's expiry claim (`expire_held_sends`, 20261149):
   * due holds of EVERY business, claimed with SKIP LOCKED, expired, one
   * `ignored` reaction each, all in one transaction. Cross-user by
   * construction, like the payment-reminder claim (durable-queue-drain step 9,
   * the `PluginConnectionRepository` precedent): the RPC takes no user id, and
   * each reaction carries its own row's `user_id`, never one from a caller.
   */
  async expireDue(batch: number): Promise<RepositoryResult<ExpiredHeldSend[]>> {
    try {
      const { data, error } = await this.supabase.rpc('expire_held_sends', { p_batch: batch });
      if (error) throw error;
      return {
        data: ((data ?? []) as ExpireRpcRow[]).map(row => ({
          id: row.expired_id,
          userId: row.expired_user_id,
          jobId: row.expired_job_id,
          entityType: row.expired_entity_type,
          entityId: row.expired_entity_id,
          sender: row.expired_sender,
        })),
        error: null,
      };
    } catch (error) {
      this.logger.error({ err: error, batch }, 'Could not expire held sends');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The briefing named these expired items (OQ-8): they leave the card now.
   * Only expired rows not yet briefed, only this user's. Returns how many moved.
   */
  async markBriefed(
    userId: string,
    ids: readonly string[]
  ): Promise<RepositoryResult<number>> {
    if (ids.length === 0) return { data: 0, error: null };
    try {
      const { data, error } = await this.supabase
        .from('client_send_decisions')
        .update({ briefed_at: new Date().toISOString() })
        .eq('user_id', userId)
        .in('id', [...ids])
        .eq('hold_status', 'expired')
        .is('briefed_at', null)
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).length, error: null };
    } catch (error) {
      this.logger.error({ err: error, userId, count: ids.length }, 'Could not mark expired held sends as briefed');
      return { data: null, error: error as Error };
    }
  }

  /**
   * ⟨unscoped by design, admin only⟩ Every gate decision of ONE admin-selected
   * account created in `[since, until)`, oldest first (learning loop Phase B,
   * B2-R10, SA ruling SB-4): hold precision (measure 4) and double contact
   * (measure 5) are computed from these rows.
   *
   * Its only caller is the admin learning-loop measures route, behind
   * `requireAdmin` (pinned by `adminReadMethods.guard.test.ts`). Paged at
   * 1,000 under a total order; an ERROR at the ceiling, never a partial list.
   * Logs carry the account id and counts only.
   */
  async listAdminDecisionsForAccount(
    accountId: string,
    window: { since: Date; until: Date }
  ): Promise<RepositoryResult<AdminSendDecisionRow[]>> {
    const result = await readAllPages<AdminSendDecisionRow>('listAdminDecisionsForAccount', (from, to) =>
      this.supabase
        .from('client_send_decisions')
        .select(ADMIN_DECISION_COLUMNS)
        .eq('user_id', accountId) // one admin-selected account (B2-R10)
        .gte('created_at', window.since.toISOString())
        .lt('created_at', window.until.toISOString())
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
        .then(answer => ({ data: answer.data as AdminSendDecisionRow[] | null, error: answer.error }))
    );
    if (result.error || !result.data) {
      this.logger.error({ err: result.error, method: 'listAdminDecisionsForAccount', accountId }, 'Admin decision read failed');
      return { data: null, error: result.error };
    }
    this.logger.info(
      { method: 'listAdminDecisionsForAccount', accountId, rows: result.data.rows.length },
      'Admin read an account\'s send decisions'
    );
    return { data: result.data.rows, error: null };
  }

  /**
   * ⟨unscoped by design, admin only⟩ The double-contact lookback for a
   * once-per-entity job (`booking_reminder`, `client_reply`): the messages of
   * ONE admin-selected account for this job and these entities created before
   * `before` (SA "Admin pieces": never an unbounded range scan).
   *
   * Messages only: `pass` and `owner` rows that did not definitely fail to
   * send. Entities go in `.in()` chunks of 100; every chunk is paged, and the
   * chunks share ONE budget of 20 pages. At the budget it returns an ERROR.
   * The caller pairs on `(user_id, job_id, entity_id)` (SA WR-5).
   *
   * `accountId` null = ALL accounts (Phase B slice B-3, the Health tile's
   * lookback): the same entity id under two businesses then comes back as two
   * businesses' rows, which is exactly why the caller must key on `user_id`
   * too. Callers: the admin learning-loop measures route (one account) and
   * `app/api/admin/health-summary/route.ts` (null).
   */
  async listAdminEarlierMessagesForEntities(
    accountId: string | null,
    jobId: string,
    entityIds: readonly string[],
    before: Date,
    opts: { signal?: AbortSignal } = {}
  ): Promise<RepositoryResult<AdminEarlierMessageRow[]>> {
    const method = 'listAdminEarlierMessagesForEntities';
    const rows: AdminEarlierMessageRow[] = [];
    let pagesLeft = ADMIN_READ_MAX_PAGES;
    for (const chunk of chunkIds(entityIds)) {
      if (pagesLeft <= 0) {
        const error = new AdminReadCeilingError(method, rows.length);
        this.logger.error({ err: error, method, accountId, jobId }, 'Admin lookback read failed');
        return { data: null, error };
      }
      const result = await readAllPages<AdminEarlierMessageRow>(
        method,
        (from, to) => {
          let query = this.supabase.from('client_send_decisions').select(ADMIN_EARLIER_MESSAGE_COLUMNS);
          /* One admin-selected account (B2-R10), or every account for the Health tile (B-3, documented above). */
          if (accountId !== null) query = query.eq('user_id', accountId);
          query = query
            .eq('job_id', jobId)
            .in('entity_id', chunk)
            .in('decision', ['pass', 'owner'])
            .is('send_failed_at', null)
            .lt('created_at', before.toISOString())
            .order('created_at', { ascending: true })
            .order('id', { ascending: true });
          if (opts.signal) query = query.abortSignal(opts.signal);
          return query
            .range(from, to)
            .then(answer => ({ data: answer.data as AdminEarlierMessageRow[] | null, error: answer.error }));
        },
        pagesLeft
      );
      if (result.error || !result.data) {
        this.logger.error({ err: result.error, method, accountId, jobId }, 'Admin lookback read failed');
        return { data: null, error: result.error };
      }
      rows.push(...result.data.rows);
      pagesLeft -= result.data.pagesUsed;
    }
    this.logger.info({ method, accountId, jobId, entities: entityIds.length, rows: rows.length }, 'Admin read a once-per-entity lookback');
    return { data: rows, error: null };
  }

  /**
   * ⟨unscoped by design, admin only⟩ Every client message and every refusal,
   * of EVERY account, created in `[since, until)`, oldest first (learning loop
   * Phase B slice B-3, B2-R3, OB-7): the Health tile "Double contact" is
   * counted across all businesses, so this is the one all-accounts read of
   * the store (B2-R10).
   *
   * Rows of different accounts arrive mixed. The caller MUST pair on
   * `(user_id, job_id, entity_id)` (SA WR-5): two businesses can hold the same
   * entity id. Only `pass`, `owner` and `refuse` rows are read (a hold never
   * pairs; a released hold leaves its own `owner` row).
   *
   * Paged at 1,000 under a total order; at 20 pages it returns an
   * `AdminReadCeilingError`, never a partial list, and the tile turns amber
   * (C-18). Its only caller is `app/api/admin/health-summary/route.ts`,
   * behind `requireAdmin` (pinned by `adminReadMethods.guard.test.ts`). Logs
   * carry counts only: no account id, entity id or row value.
   */
  async listAdminMessagesAllAccountsInWindow(
    window: { since: Date; until: Date },
    opts: { signal?: AbortSignal } = {}
  ): Promise<RepositoryResult<AdminWindowMessageRow[]>> {
    const method = 'listAdminMessagesAllAccountsInWindow';
    const result = await readAllPages<AdminWindowMessageRow>(method, (from, to) => {
      let query = this.supabase
        .from('client_send_decisions')
        .select(ADMIN_WINDOW_MESSAGE_COLUMNS)
        /* No user_id filter: all accounts by design (B2-R3, OB-7). */
        .in('decision', [...ADMIN_WINDOW_DECISIONS])
        .gte('created_at', window.since.toISOString())
        .lt('created_at', window.until.toISOString())
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (opts.signal) query = query.abortSignal(opts.signal);
      return query
        .range(from, to)
        .then(answer => ({ data: answer.data as AdminWindowMessageRow[] | null, error: answer.error }));
    });
    if (result.error || !result.data) {
      this.logger.error({ err: result.error, method }, 'Admin all-accounts message read failed');
      return { data: null, error: result.error };
    }
    this.logger.info(
      { method, rows: result.data.rows.length, pages: result.data.pagesUsed },
      'Admin read every account\'s client messages in a window'
    );
    return { data: result.data.rows, error: null };
  }

  /**
   * How many sends each of these senders was REFUSED since `since`, because
   * someone else handles the job (Learning Loop Phase A 5b, task 5.11, A2-R3).
   *
   * The visible "{count} skipped: someone else handles it" on the team card,
   * and what the weekly "done for you" count leaves out. A deferral
   * (`resolver_unreadable`, `gate_unavailable`) is not "someone else": the row
   * waits and asks again, so it is not counted. User-scoped; read-only.
   */
  async countRefusedBySendersSince(
    userId: string,
    senders: readonly string[],
    since: Date
  ): Promise<RepositoryResult<Record<string, number>>> {
    if (senders.length === 0) return { data: {}, error: null };
    try {
      /* Paged at 1,000 (FF-1d / FF1-R1): PostgREST cuts any single response at
         max-rows without saying so, so one wider read would undercount quietly.
         Ordered by id so pages do not overlap or skip; COUNT_SCAN_LIMIT still
         bounds a runaway. */
      const counts: Record<string, number> = {};
      for (let offset = 0; offset < COUNT_SCAN_LIMIT; offset += COUNT_PAGE) {
        const { data, error } = await this.supabase
          .from('client_send_decisions')
          .select('id, sender, reasons')
          .eq('user_id', userId)
          .eq('decision', 'refuse')
          .in('sender', [...senders])
          .gte('created_at', since.toISOString())
          .order('id', { ascending: true })
          .range(offset, offset + COUNT_PAGE - 1);

        if (error) throw error;

        const rows = (data ?? []) as Array<{ sender: string; reasons: string[] | null }>;
        for (const row of rows) {
          const first = row.reasons?.[0] ?? '';
          if (first === 'resolver_unreadable' || first === 'gate_unavailable') continue;
          counts[row.sender] = (counts[row.sender] ?? 0) + 1;
        }
        if (rows.length < COUNT_PAGE) break;
      }
      return { data: counts, error: null };
    } catch (error) {
      this.logger.error({ err: error, userId }, 'Could not count refused sends');
      return { data: null, error: error as Error };
    }
  }
}

/** A week of refusals for one business is small; the cap only bounds a runaway. */
const COUNT_SCAN_LIMIT = 5000;
/** One page, at PostgREST's max-rows (FF-1d: no single read above 1,000). */
const COUNT_PAGE = 1000;

// Singleton instance for convenience
export const clientSendDecisionRepository = new ClientSendDecisionRepository();

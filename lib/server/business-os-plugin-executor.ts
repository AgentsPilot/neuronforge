// lib/server/business-os-plugin-executor.ts

import { UserPluginConnections } from './user-plugin-connections';
import { PluginManagerV2 } from './plugin-manager-v2';
import { BasePluginExecutor, type PluginRunContext } from './base-plugin-executor';
import { runBusinessQuery } from '@/lib/business-os/bizql';
import { executeMutate } from '@/lib/business-os/bizql/mutate/MutateExecutor';
import { CATALOG } from '@/lib/business-os/catalog';
import type { ComputeQuery, FindQuery, MutateQuery, Predicate, SortSpec } from '@/lib/business-os/bizql/types';

const pluginName = 'business-os';

/**
 * Executor for the Business OS plugin — the user's OWN business records.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS THE BRIDGE, AND IT IS ALSO A TENANT BOUNDARY.
 *
 * Every other plugin reaches an external service the user has connected. This one
 * reaches the product's own tables, which means the usual protection — "they only
 * gave us a token for their own account" — does not apply. What protects the data
 * here is that `userId` comes from the CONNECTION, never from the parameters, and
 * is handed to the BizQL compiler which injects it into every query and refuses
 * to read it from the IR.
 *
 * So an agent cannot ask for another tenant's rows: there is no parameter that
 * would carry the request.
 *
 * NOTHING IS REIMPLEMENTED HERE. Reads go through the same compiler as the chat;
 * writes go through the same MutateExecutor. That is deliberate — every guard the
 * chat earned is a guard an agent inherits and cannot opt out of:
 *
 *   - unknown entity, field or action → hard error, never passed through
 *   - fields not marked writable → refused
 *   - required fields missing or blank → refused
 *   - foreign keys verified to belong to the caller before any write
 *   - actions declared but unwired → fail loudly, never a silent success
 *
 * A second implementation of any of those would be a second place for them to be
 * wrong, and this codebase has already paid for that lesson twice.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export class BusinessOsPluginExecutor extends BasePluginExecutor {
  constructor(userConnections: UserPluginConnections, pluginManager: PluginManagerV2) {
    super(pluginName, userConnections, pluginManager);
  }

  protected async executeSpecificAction(
    connection: any,
    actionName: string,
    parameters: any,
    runContext?: PluginRunContext
  ): Promise<any> {
    // The ONLY source of tenant scoping. Deliberately not read from parameters:
    // a generated workflow must have no way to express "someone else's data".
    const userId: string | undefined = connection?.user_id;
    if (!userId) {
      throw new Error('business-os: no user context — refusing to run unscoped.');
    }

    const parsed = this.parseActionName(actionName);
    if (!parsed) {
      throw new Error(`Action ${actionName} not supported by business-os`);
    }

    const { verb, entityKey } = parsed;

    if (verb === 'find') return this.find(userId, entityKey, parameters);
    if (verb === 'aggregate') return this.aggregate(userId, entityKey, parameters);
    return this.write(userId, entityKey, verb, parameters, runContext?.agentId);
  }

  /**
   * Split `send_contacts` into `{verb: 'send', entityKey: 'contacts'}`.
   *
   * Matched against the CATALOG rather than by splitting on the last underscore:
   * entity keys contain underscores (`page_views`), and a name-shaped guess would
   * turn `find_page_views` into the entity `views`, which does not exist. The
   * failure would be a confusing "unknown entity" rather than an obvious one.
   */
  private parseActionName(actionName: string): { verb: string; entityKey: string } | null {
    for (const entityKey of Object.keys(CATALOG.entities)) {
      const suffix = `_${entityKey}`;
      if (!actionName.endsWith(suffix)) continue;

      const verb = actionName.slice(0, -suffix.length);
      if (!verb) continue;

      const entity = CATALOG.entities[entityKey];
      if (verb === 'find' || verb === 'aggregate' || entity.actions?.[verb]) return { verb, entityKey };
    }
    return null;
  }

  /**
   * The fields a find RETURNS, which must be the fields the plugin PROMISED.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Asking for these explicitly, rather than letting the compiler default.
   *
   * `buildSelect` falls back to `entity.displayFields` when a query carries no
   * `select` — the four or five columns a CARD shows. That is right for the
   * chat, which renders rows to a reader. It is wrong here, because the
   * generated plugin definition advertises a find's rows as
   * `readableFields(entity)` (see `scripts/generate-business-os-plugin.ts`),
   * which is the whole readable surface. So the schema promised a column the
   * runtime did not return, and a step referencing one went silently empty.
   *
   * Measured on the receptionist, 2026-11-10: `emails.displayFields` is
   * `['subject','to_email','status','sent_at']` and does not include
   * `contact_id`, so `{{client_history.rows[0].contact_id}}` resolved to
   * nothing and `create_activities` refused the write with "needs a real value
   * for: contact_id" on every single run. The reference was correct; the row
   * simply never carried the column.
   *
   * An agent is not a card. It reads rows to make decisions and to fill the
   * next step's parameters, so what it can reference has to be what the
   * definition it was generated against said it could reference.
   *
   * The chat is untouched: it builds its own `FindQuery` and never comes
   * through this executor.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private readableFieldsOf(entityKey: string): string[] | undefined {
    const fields = CATALOG.entities[entityKey]?.fields;
    if (!fields) return undefined;
    const readable = Object.keys(fields).filter(key => fields[key].readable !== false);
    return readable.length ? readable : undefined;
  }

  private async find(userId: string, entityKey: string, parameters: any): Promise<any> {
    const query: FindQuery = {
      op: 'find',
      entity: entityKey,
      where: (parameters?.filters ?? []) as Predicate[],
      order_by: parameters?.order_by as SortSpec[] | undefined,
      limit: typeof parameters?.limit === 'number' ? parameters.limit : undefined,
      /* A caller may still narrow it; absent that, return what was advertised. */
      select: (Array.isArray(parameters?.select) && parameters.select.length
        ? parameters.select
        : this.readableFieldsOf(entityKey)) as string[] | undefined,
    };

    const result = await runBusinessQuery(query, { userId, consumer: 'kernel' });
    if (result.op !== 'find') throw new Error('business-os: expected a read result');

    return {
      rows: result.rows,
      count: result.rows.length,
      truncated: result.truncated,
      ...(result.collapsed ? { collapsed: result.collapsed } : {}),
    };
  }

  /**
   * Totals, counts and averages — the arithmetic done against the data.
   *
   * Exposed because the plugin previously offered 21 ways to fetch rows and no
   * way to ask a question about them, so an automation wanting "revenue last
   * month by service" had to pull every transaction and add them up in the
   * workflow. That is arithmetic in generated code, over a row set that
   * silently stops at the limit.
   *
   * `approximate` is passed through deliberately. An aggregate that ran over a
   * capped scan returns a number indistinguishable from a correct one — an
   * under-counted revenue figure reads as a bad month, not as a bug — so the
   * caller is told, every time.
   */
  private async aggregate(userId: string, entityKey: string, parameters: any): Promise<any> {
    const fn = parameters?.fn;
    if (!fn) {
      throw new Error('business-os: aggregate needs `fn` (count, sum, avg, min or max).');
    }

    // Everything except `count` is meaningless without something to aggregate,
    // and a missing field would otherwise surface as a null total rather than
    // as the mistake it is.
    if (fn !== 'count' && !parameters?.field) {
      throw new Error(`business-os: '${fn}' needs a \`field\` to aggregate.`);
    }

    const query: ComputeQuery = {
      op: 'compute',
      entity: entityKey,
      where: (parameters?.filters ?? []) as Predicate[],
      agg: {
        fn: fn as ComputeQuery['agg']['fn'],
        ...(parameters?.field ? { field: String(parameters.field) } : {}),
        ...(parameters?.distinct === true ? { distinct: true } : {}),
      },
      ...(parameters?.group_by ? { group_by: String(parameters.group_by) } : {}),
      // Rank this entity's records by their related rows, zeros included —
      // "which service sells least" is only answerable from this side.
      ...(parameters?.over ? { over: String(parameters.over) } : {}),
      // A threshold on the aggregate — "clients who spent over 5000". Ignored
      // without a group_by, which the compiler treats the same way.
      ...(parameters?.having ? { having: parameters.having as ComputeQuery['having'] } : {}),
    };

    const result = await runBusinessQuery(query, { userId, consumer: 'kernel' });
    if (result.op !== 'compute') throw new Error('business-os: expected an aggregate result');

    return {
      value: result.value,
      ...(result.groups ? { groups: result.groups } : {}),
      approximate: result.approximate,
      ...(result.unmatched?.length ? { unmatched: result.unmatched } : {}),
    };
  }

  private async write(
    userId: string,
    entityKey: string,
    action: string,
    parameters: any,
    /* From the run, never from `parameters`: the send gate's `sender` is
       derived from it (Learning Loop Phase A 5a, `senderForRun`). */
    agentId?: string
  ): Promise<any> {
    const query: MutateQuery = {
      op: 'mutate',
      entity: entityKey,
      action,
      ...(parameters?.target_id ? { target: { id: String(parameters.target_id) } } : {}),
      data: parameters?.data,
    };

    // No `utterance`, so the grounding check that stops the chat planner
    // inventing a value is not applied here — an agent's parameters come from a
    // reviewed workflow rather than a sentence, and there is no user request to
    // check them against. Blank and missing required fields are still refused.
    const result = await executeMutate(query, { userId, consumer: 'kernel', ...(agentId ? { agentId } : {}) });

    return {
      applied: result.applied,
      summary: result.preview ?? `${entityKey}.${action}`,
      ...(result.row ? { row: result.row } : {}),
    };
  }
}

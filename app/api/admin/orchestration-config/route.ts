// app/api/admin/orchestration-config/route.ts
// Admin API for the orchestration / Pilot / AgentKit settings page
// (/admin/orchestration-config).
//
// Both handlers go through ONE key map, `@/lib/admin/orchestrationConfig/mapping`.
// The PUT writes only the keys the admin changed — never the whole page. See
// that file's header, and docs/workplans/ORCHESTRATION_CONFIG_SAVE_SAFETY_WORKPLAN.md,
// for why (the 2026-12-12 memory-config incident and findings O-1…O-9).

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { ANTHROPIC_MODELS } from '@/lib/ai/providers/anthropicProvider';
import { systemConfigRepository } from '@/lib/repositories/SystemConfigRepository';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import {
  ORCHESTRATION_CONFIG_CATEGORY,
  ORCHESTRATION_CONFIG_KEYS,
  buildOrchestrationConfig,
  flattenChanges,
  formatValue,
  orchestrationConfigPutSchema,
  parseStoredValue,
  serializeValue,
} from '@/lib/admin/orchestrationConfig/mapping';

const logger = createLogger({ module: 'OrchestrationConfigAdminAPI' });
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Data access is through SystemConfigRepository, whose default client is the
// service role (`supabaseServer`). That is intentional: system_settings_config
// is platform-wide and server-write-only, and both handlers are admin-gated by
// `requireAdmin` before any read or write.
//
// This route no longer reads or writes `ais_system_config` (finding O-8): the
// page has no control for the complexity weights and thresholds, yet every
// save wrote them back from page state. /admin/ais-config owns them.

/**
 * GET /api/admin/orchestration-config
 *
 * Every setting the page shows, read from the table, with the default for any
 * row that is absent, plus the model catalogue the pickers offer.
 */
export async function GET() {
  // No request object on this handler, so the correlation id is generated
  // rather than propagated.
  const requestLogger = logger.child({ correlationId: crypto.randomUUID() });

  try {
    // Admin gate. Nothing above this line may touch a request body,
    // the database, a job queue, or an outbound message (FR-5).
    const gate = await requireAdmin(requestLogger);
    if (gate instanceof NextResponse) return gate;

    const { data: rows, error } = await systemConfigRepository.getByKeys([...ORCHESTRATION_CONFIG_KEYS]);
    if (error || !rows) {
      requestLogger.error({ err: error }, 'Error fetching orchestration settings');
      return NextResponse.json(
        { success: false, error: 'Failed to fetch configuration' },
        { status: 500 }
      );
    }

    const { config, unreadableKeys } = buildOrchestrationConfig(rows);
    if (unreadableKeys.length > 0) {
      // The page shows a stand-in for these and says so.
      requestLogger.warn({ unreadableKeys }, 'Orchestration config rows could not be read; showing defaults');
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE MODELS THE PAGE MAY OFFER, FROM THE ONE PLACE THAT KNOWS THEM.
     *
     * The settings page carried its own hand-written `AVAILABLE_MODELS` list,
     * and it had drifted to 2024: the newest entries were Sonnet 3.5 and
     * GPT-4o, while this account's stored tiers all say `gpt-5.2`. A `<select>`
     * whose value matches no option renders the FIRST one, so all three tiers
     * displayed "Claude 3.5 Sonnet (Most Capable)" — a configuration nobody had
     * ever chosen, on a page whose whole job is to report what is configured.
     *
     * `inCodeTokenPrices()` is the pricing catalogue every cost calculation
     * already reads, so a model that can be billed is a model that can be
     * offered, and there is no second list to keep in step. Serving it from the
     * route keeps the catalogue server-side, which is where it lives.
     *
     * Anthropic is the one exception. Pricing keeps the retired Claude ids as
     * history, so the cost of past calls can still be looked up — and for
     * Anthropic "can be billed" therefore no longer means "can be called": a
     * retired id answers 404 on every request. Offering one would let an admin
     * save a dead model into live routing config. `ANTHROPIC_MODELS` is the
     * provider's list of callable ids, so for Anthropic only the priced ids
     * that are also in it are offered. Every other provider is unchanged.
     * ───────────────────────────────────────────────────────────────────────
     */
    const { inCodeTokenPrices } = await import('@/lib/ai/pricing');
    const callableAnthropicModels = new Set<string>(Object.values(ANTHROPIC_MODELS));
    const availableModels: Record<string, string[]> = {};
    for (const [provider, models] of Object.entries(inCodeTokenPrices())) {
      const ids = Object.keys(models);
      availableModels[provider] = (
        provider === 'anthropic' ? ids.filter((id) => callableAnthropicModels.has(id)) : ids
      ).sort();
    }

    return NextResponse.json({
      success: true,
      config,
      unreadableKeys,
      availableModels,
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to fetch orchestration configuration');
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch configuration',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/admin/orchestration-config
 *
 * Body: `{ changes: { <row key>: value } }` — only what the admin changed. A
 * key whose row already holds exactly the value this save would write is
 * skipped, so only real changes are written and audited.
 */
export async function PUT(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // Admin gate. Nothing above this line may touch a request body,
    // the database, a job queue, or an outbound message (FR-5).
    const gate = await requireAdmin(requestLogger);
    if (gate instanceof NextResponse) return gate;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Request body must be JSON' }, { status: 400 });
    }

    const parsed = orchestrationConfigPutSchema.safeParse(body);
    if (!parsed.success) {
      requestLogger.warn(
        { userId: gate.user.id, issues: parsed.error.issues.map((i) => i.path.join('.')) },
        'Refused an invalid orchestration config change'
      );
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid settings change. Reload the page and try again.',
          details: process.env.NODE_ENV === 'development' ? parsed.error.issues : undefined,
        },
        { status: 400 }
      );
    }

    const requested = flattenChanges(parsed.data.changes);
    if (requested.length === 0) {
      return NextResponse.json({ success: true, written: [], message: 'Nothing to save' });
    }

    // Current stored values, to skip no-ops and to record before → after.
    const { data: currentRows, error: readError } = await systemConfigRepository.getByKeys(
      requested.map((r) => r.spec.key)
    );
    if (readError || !currentRows) {
      requestLogger.error({ err: readError }, 'Error reading current orchestration config');
      return NextResponse.json({ success: false, error: 'Failed to save configuration' }, { status: 500 });
    }
    const currentByKey = new Map(currentRows.map((row) => [row.key, row.value as unknown]));

    // Skip only when the row already holds EXACTLY what this save would write
    // (same jsonb type and text). Comparing parsed values instead would never
    // repair a row stored in an odd form.
    const toWrite = requested
      .map((r) => {
        const exists = currentByKey.has(r.spec.key);
        const raw = currentByKey.get(r.spec.key);
        const before = exists ? parseStoredValue(r.spec.kind, raw) : undefined;
        const stored = serializeValue(r.spec.kind, r.value);
        return { ...r, before, stored, rowExisted: exists, alreadyStored: exists && raw === stored };
      })
      .filter((r) => !r.alreadyStored);

    const written: string[] = [];
    for (const change of toWrite) {
      // `set` updates the value of an existing row and leaves its category
      // alone; the category is used only when the row is inserted (O-5).
      const { error } = await systemConfigRepository.set(
        change.spec.key,
        change.stored,
        ORCHESTRATION_CONFIG_CATEGORY,
        change.spec.description,
        { actorId: gate.user.id }
      );
      if (error) {
        // Writes are one row at a time (not atomic — O-6), so stop at the
        // first failure and name what already landed. No internal text.
        requestLogger.error({ err: error, key: change.spec.key, written }, 'Error saving orchestration config');
        await flushAudit(written.length, requestLogger);
        return NextResponse.json(
          {
            success: false,
            error: `Failed to save ${change.spec.label}.${written.length > 0 ? ' Earlier changes in this save were kept.' : ''}`,
            written,
          },
          { status: 500 }
        );
      }
      written.push(change.spec.key);

      // One entry per key written, after the write succeeded. Not awaited
      // (non-blocking); flushed once, below. These values are flags, numbers
      // and model names — never secrets — so before → after is recorded.
      AuditTrailService.getInstance()
        .log({
          action: AUDIT_EVENTS.ORCHESTRATION_CONFIG_UPDATED,
          entityType: 'settings',
          entityId: change.spec.key,
          userId: gate.user.id,
          actorId: gate.user.id,
          resourceName: 'Orchestration configuration',
          details: {
            operation: change.rowExisted ? 'update' : 'create',
            from: change.before === undefined ? null : formatValue(change.before),
            to: formatValue(change.value),
          },
          request,
        })
        .catch((err: unknown) =>
          requestLogger.error({ err, key: change.spec.key }, 'Audit failed (non-blocking)')
        );
    }

    requestLogger.info({ userId: gate.user.id, written }, 'Orchestration config updated');
    await flushAudit(written.length, requestLogger);

    return NextResponse.json({
      success: true,
      written,
      message: written.length === 0 ? 'Nothing to save' : 'Orchestration configuration saved',
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to update orchestration configuration');
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to save configuration',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}

/**
 * A save here can switch orchestration or Pilot off for every user, so the
 * record of who did it must not wait on a background timer a frozen instance
 * never runs (same reasoning as WC-7). A flush failure never fails the save.
 */
// `Pick<typeof logger, 'error'>`, not `ReturnType<typeof logger.child>`: the
// latter resolves to Logger<string> and rejects the real child (Logger<never>).
async function flushAudit(writtenCount: number, requestLogger: Pick<typeof logger, 'error'>): Promise<void> {
  if (writtenCount === 0) return;
  await AuditTrailService.getInstance()
    .flush()
    .catch((err: unknown) => requestLogger.error({ err }, 'Audit flush failed (non-blocking)'));
}

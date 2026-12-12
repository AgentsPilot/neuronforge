// app/api/admin/memory-config/route.ts
// Admin API for the memory + insights settings page (/admin/memory-config).
//
// Both handlers go through ONE key map, `@/lib/admin/memoryConfig/mapping`.
// The PUT writes only the fields the admin changed — never the whole page.
// See that file's header for the 2026-12-12 production incident this fixes.

import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { systemConfigRepository } from '@/lib/repositories/SystemConfigRepository';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import {
  MEMORY_CONFIG_KEYS,
  buildMemoryConfig,
  flattenChanges,
  formatValue,
  memoryConfigPutSchema,
  parseStoredValue,
  serializeValue,
} from '@/lib/admin/memoryConfig/mapping';

const logger = createLogger({ module: 'MemoryConfigAPI' });

// Disable caching
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Data access is through SystemConfigRepository, whose default client is the
// service role (`supabaseServer`). That is intentional: system_settings_config
// is platform-wide and server-write-only, and both handlers are admin-gated
// by `requireAdmin` before any read or write.

/**
 * GET /api/admin/memory-config
 *
 * Every memory + insights setting the page shows, read from the table, with
 * the default for any row that is absent.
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

    const { data: rows, error } = await systemConfigRepository.getByKeys([...MEMORY_CONFIG_KEYS]);
    if (error || !rows) {
      requestLogger.error({ err: error }, 'Error fetching memory config');
      return NextResponse.json(
        { success: false, error: 'Failed to fetch configuration' },
        { status: 500 }
      );
    }

    const { config, unreadableKeys } = buildMemoryConfig(rows);
    if (unreadableKeys.length > 0) {
      // The page shows the default for these; say so in the log.
      requestLogger.warn({ unreadableKeys }, 'Memory config rows could not be read; showing defaults');
    }

    // Key names only; the page warns that these show a stand-in value.
    return NextResponse.json({ success: true, config, unreadableKeys });
  } catch (error) {
    requestLogger.error({ err: error }, 'Exception in GET /api/admin/memory-config');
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
 * PUT /api/admin/memory-config
 *
 * Body: `{ changes: { <section>: { <field>: value } } }` — only what the admin
 * changed. A field whose stored value already equals the new one is skipped,
 * so only real changes are written and audited.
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

    const parsed = memoryConfigPutSchema.safeParse(body);
    if (!parsed.success) {
      requestLogger.warn(
        { userId: gate.user.id, issues: parsed.error.issues.map((i) => i.path.join('.')) },
        'Refused an invalid memory config change'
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

    // The schema's shape is built from the key map at load time, so its
    // inferred type is a loose record; `flattenChanges` re-reads it through
    // the same map.
    const requested = flattenChanges(parsed.data.changes as Record<string, Record<string, unknown> | undefined>);
    if (requested.length === 0) {
      return NextResponse.json({ success: true, written: [], message: 'Nothing to save' });
    }

    // Current stored values, to skip no-ops and to record before → after.
    const { data: currentRows, error: readError } = await systemConfigRepository.getByKeys(
      requested.map((r) => r.spec.key)
    );
    if (readError || !currentRows) {
      requestLogger.error({ err: readError }, 'Error reading current memory config');
      return NextResponse.json({ success: false, error: 'Failed to save configuration' }, { status: 500 });
    }
    const currentByKey = new Map(currentRows.map((row) => [row.key, row.value]));

    // Skip only when the row already holds EXACTLY the text this save would
    // write. Comparing parsed values instead would never repair a row stored
    // in an odd form (e.g. "\"true\"", which the runtime reads as off).
    const toWrite = requested
      .map((r) => {
        const exists = currentByKey.has(r.spec.key);
        const raw = currentByKey.get(r.spec.key);
        const before = exists ? parseStoredValue(r.spec.kind, raw) : undefined;
        const stored = serializeValue(r.spec.kind, r.value);
        return { ...r, before, stored, alreadyStored: exists && raw === stored };
      })
      .filter((r) => !r.alreadyStored);

    const written: string[] = [];
    for (const change of toWrite) {
      const { error } = await systemConfigRepository.set(
        change.spec.key,
        change.stored,
        change.spec.category,
        change.spec.description,
        { actorId: gate.user.id }
      );
      if (error) {
        // Writes are one row at a time, so name what already landed.
        requestLogger.error({ err: error, key: change.spec.key, written }, 'Error saving memory config');
        return NextResponse.json(
          {
            success: false,
            error: `Failed to save ${change.spec.label}.`,
            written,
          },
          { status: 500 }
        );
      }
      written.push(change.spec.key);

      // One entry per key written, after the write succeeded. Not awaited
      // (non-blocking); flushed once after the loop, below. These values are
      // flags, numbers and model names — never secrets — so before → after is
      // recorded: it is what was missing on 2026-12-12.
      AuditTrailService.getInstance()
        .log({
          action: AUDIT_EVENTS.MEMORY_CONFIG_UPDATED,
          entityType: 'settings',
          entityId: change.spec.key,
          userId: gate.user.id,
          actorId: gate.user.id,
          resourceName: 'Memory configuration',
          details: {
            operation: 'update',
            from: change.before === undefined ? null : formatValue(change.before),
            to: formatValue(change.value),
          },
          request,
        })
        .catch((err: unknown) =>
          requestLogger.error({ err, key: change.spec.key }, 'Audit failed (non-blocking)')
        );
    }

    requestLogger.info({ userId: gate.user.id, written }, 'Memory config updated');

    // A save here can switch memory off for every user, so the record of who
    // did it must not wait on a background timer a frozen instance never runs
    // (same reasoning as WC-7). A flush failure never fails the save.
    if (written.length > 0) {
      await AuditTrailService.getInstance()
        .flush()
        .catch((err: unknown) => requestLogger.error({ err }, 'Audit flush failed (non-blocking)'));
    }

    return NextResponse.json({
      success: true,
      written,
      message: written.length === 0 ? 'Nothing to save' : 'Memory configuration saved successfully',
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Exception in PUT /api/admin/memory-config');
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

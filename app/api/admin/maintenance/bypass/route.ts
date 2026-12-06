/**
 * GET /api/admin/maintenance/bypass (maintenance mode MM-1; SA R-2, D-4).
 *
 * Issues the signed `ap_maintenance_bypass` cookie that lets an admin past the
 * maintenance page, then redirects 303 to `/admin`. Works whether maintenance
 * is on or off, so the admin takes the cookie BEFORE the switch goes on. The
 * maintenance gate exempts this exact path, so it is reachable during a window.
 *
 * Order: `requireAdmin` (401/403, the `admin_users` source of truth) first;
 * then the strict empty query (400 on any parameter); then signing. Every
 * response, the gate's included, is `Cache-Control: no-store`.
 *
 * GET because the admin opens it by URL. A cross-site link can at most make a
 * signed-in admin receive a cookie for their own browser, which lifts only the
 * gate for them.
 *
 * The audit row is awaited through `logAndFlush`: an access grant must not
 * respond before its row is written (WC-7), and the helper never throws and is
 * bounded, so an audit failure can never fail the request.
 *
 * Logs carry the admin id and the expiry: never the cookie value, never the
 * secret. No database access besides the audit row; no repository.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { logAndFlush } from '@/lib/audit/boundedAuditFlush';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { createLogger } from '@/lib/logger';
import { BYPASS_COOKIE_NAME, BYPASS_TTL_SECONDS, signBypassCookie } from '@/lib/maintenance/bypassCookie';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'AdminMaintenanceBypassAPI' });
const ROUTE = '/api/admin/maintenance/bypass';
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** The route takes no parameters at all. */
const QuerySchema = z.object({}).strict();

function noStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId, route: ROUTE });

  // FIRST statement that does work: nothing above reads the query or the environment.
  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return noStore(gate);
  const adminId = gate.user.id;

  const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams.entries()));
  if (!query.success) {
    return NextResponse.json(
      { success: false, error: 'This route takes no parameters.' },
      { status: 400, headers: NO_STORE }
    );
  }

  try {
    const signed = await signBypassCookie(Date.now() / 1000);
    if (!signed) {
      // D-4: unset, or shorter than 32 characters.
      requestLogger.error(
        { adminUserId: adminId },
        'Maintenance bypass is not configured: MAINTENANCE_BYPASS_SECRET is missing or too short'
      );
      return NextResponse.json(
        { success: false, error: 'Maintenance bypass is not configured on this deployment.' },
        { status: 503, headers: NO_STORE }
      );
    }

    await logAndFlush(
      {
        action: AUDIT_EVENTS.ADMIN_MAINTENANCE_BYPASS_ISSUED,
        entityType: 'system',
        entityId: null,
        userId: adminId,
        actorId: adminId,
        severity: 'info',
        details: { correlationId, expiresAt: signed.expiresAt },
        request,
      },
      requestLogger,
      { reason: 'maintenance bypass issued', continues: 'the bypass is still issued' }
    );

    requestLogger.info({ adminUserId: adminId, expiresAt: signed.expiresAt }, 'Maintenance bypass issued');

    const response = NextResponse.redirect(new URL('/admin', request.url), 303);
    response.cookies.set(BYPASS_COOKIE_NAME, signed.value, {
      httpOnly: true,
      secure: process.env.NODE_ENV !== 'development',
      sameSite: 'lax',
      path: '/',
      maxAge: BYPASS_TTL_SECONDS,
      // No `domain`: host-only, so it never reaches a business subdomain.
    });
    return noStore(response);
  } catch (err) {
    requestLogger.error({ err, adminUserId: adminId }, 'Maintenance bypass failed');
    return NextResponse.json(
      {
        success: false,
        error: 'The maintenance bypass could not be issued.',
        details: process.env.NODE_ENV === 'development' ? (err instanceof Error ? err.message : String(err)) : undefined,
      },
      { status: 500, headers: NO_STORE }
    );
  }
}

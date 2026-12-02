// app/api/agents/route.ts
// API route for listing agents using AgentRepository
//
// Identity comes from the session cookie only (identity sweep B1). No header,
// query or body value is read as the caller's id.
//
// Service role on purpose: `agentRepository` defaults to the service-role
// client, so RLS is bypassed here. The boundary is `findAllByUser(user.id)`,
// which filters `.eq('user_id', …)` on the session user (CLAUDE.md rule 4).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories';
import { booleanParam } from '@/lib/validation/booleanParam';

// Force dynamic rendering - this route reads the session cookie
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'API', route: '/api/agents' });

// Default (strip) mode, not `.strict()`: an unknown parameter such as a stray
// `user_id` is ignored rather than rejected, and is never read.
const listQuerySchema = z.object({
  status: z.enum(['draft', 'active', 'inactive', 'deleted', 'archived']).optional(),
  includeInactive: booleanParam(false),
});

// GET /api/agents - List all agents for the signed-in user
export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  let requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      requestLogger.warn('Unauthorized request - no session');
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    requestLogger = requestLogger.child({ userId: user.id });

    const { searchParams } = new URL(request.url);
    const parsed = listQuerySchema.safeParse({
      status: searchParams.get('status') ?? undefined,
      includeInactive: searchParams.get('includeInactive') ?? undefined,
    });
    if (!parsed.success) {
      requestLogger.warn({ issues: parsed.error.issues.length }, 'Invalid query parameters');
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid query parameters',
          details: process.env.NODE_ENV === 'development' ? parsed.error.flatten() : undefined,
        },
        { status: 400 }
      );
    }

    const { data: agents, error } = await agentRepository.findAllByUser(user.id, {
      status: parsed.data.status,
      includeInactive: parsed.data.includeInactive,
    });

    if (error) {
      requestLogger.error({ err: error }, 'Failed to fetch agents');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to fetch agents',
          details: process.env.NODE_ENV === 'development' ? error.message : undefined,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      agents: agents || [],
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Unexpected error in GET /api/agents');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development'
          ? (error instanceof Error ? error.message : String(error))
          : undefined,
      },
      { status: 500 }
    );
  }
}

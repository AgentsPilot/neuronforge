// app/api/agents/[id]/duplicate/route.ts
// Duplicate an agent
//
// Identity comes from the session cookie only (identity sweep B1). No header,
// query or body value is read as the caller's id.
//
// Service role on purpose: `agentRepository` defaults to the service-role
// client, so RLS is bypassed. The boundary is the ownership pre-check
// `findById(agentId, user.id)` before the insert, and `duplicate` re-scopes by
// `.eq('user_id')` and writes `user_id` from the session user.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories';

const logger = createLogger({ module: 'API', route: '/api/agents/[id]/duplicate' });

const paramsSchema = z.object({ id: z.string().uuid() });

// POST /api/agents/[id]/duplicate - Duplicate an agent
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now();
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  let requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      requestLogger.warn('Unauthorized request - no session');
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsedParams = paramsSchema.safeParse(await params);
    if (!parsedParams.success) {
      requestLogger.warn({ userId: user.id }, 'Invalid agent id');
      return NextResponse.json({ success: false, error: 'Invalid agent id' }, { status: 400 });
    }
    const agentId = parsedParams.data.id;
    requestLogger = requestLogger.child({ userId: user.id, agentId });

    requestLogger.info('Duplicate agent request received');

    // Ownership pre-check (tenant-isolation-guard Step 2). An error is treated
    // as not-owned, and a missing or not-owned agent get the same 404.
    const { data: owned, error: ownedError } = await agentRepository.findById(agentId, user.id);
    if (ownedError || !owned) {
      requestLogger.warn({ err: ownedError }, 'Agent not found or not owned');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const { data: duplicatedAgent, error } = await agentRepository.duplicate(owned.id, user.id);

    if (error) {
      requestLogger.error({ err: error }, 'Failed to duplicate agent');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to duplicate agent',
          details: process.env.NODE_ENV === 'development' ? error.message : undefined,
        },
        { status: 500 }
      );
    }

    if (!duplicatedAgent) {
      requestLogger.warn('Duplicate returned no agent');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const duration = Date.now() - startTime;
    requestLogger.info(
      { duration, newAgentId: duplicatedAgent.id, newAgentName: duplicatedAgent.agent_name },
      'Agent duplicated successfully'
    );

    return NextResponse.json({
      success: true,
      agent: duplicatedAgent,
    });
  } catch (error) {
    const duration = Date.now() - startTime;
    requestLogger.error({ err: error, duration }, 'Duplicate agent request failed');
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

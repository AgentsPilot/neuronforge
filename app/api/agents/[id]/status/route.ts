// app/api/agents/[id]/status/route.ts
// Update agent status (pause/activate)
//
// Identity comes from the session cookie only (identity sweep B1). No header,
// query or body value is read as the caller's id.
//
// Service role on purpose: `new AgentRepository()` defaults to the
// service-role client, so RLS is bypassed. The boundary is the ownership
// pre-check `findById(agentId, user.id)` before the update, and `updateStatus`
// re-scopes by `.eq('id').eq('user_id')` with a fixed payload.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AgentRepository } from '@/lib/repositories/AgentRepository';

const logger = createLogger({ module: 'AgentStatusAPI' });
const agentRepository = new AgentRepository();

const paramsSchema = z.object({ id: z.string().uuid() });
const statusBodySchema = z.object({ status: z.enum(['active', 'inactive']) });

// POST /api/agents/[id]/status - Update agent status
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

    requestLogger.info('Status update request received');

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      requestLogger.warn('Request body is not valid JSON');
      return NextResponse.json(
        { success: false, error: 'Invalid status. Must be "active" or "inactive"' },
        { status: 400 }
      );
    }

    const parsedBody = statusBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      requestLogger.warn('Invalid status value');
      return NextResponse.json(
        { success: false, error: 'Invalid status. Must be "active" or "inactive"' },
        { status: 400 }
      );
    }
    const { status } = parsedBody.data;

    // Ownership pre-check (tenant-isolation-guard Step 2). An error is treated
    // as not-owned, and a missing or not-owned agent get the same 404.
    const { data: owned, error: ownedError } = await agentRepository.findById(agentId, user.id);
    if (ownedError || !owned) {
      requestLogger.warn({ err: ownedError }, 'Agent not found or not owned');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    requestLogger.debug({ newStatus: status }, 'Updating agent status');

    const { data: updatedAgent, error } = status === 'inactive'
      ? await agentRepository.pause(owned.id, user.id)
      : await agentRepository.activate(owned.id, user.id);

    if (error) {
      requestLogger.error({ err: error }, 'Failed to update agent status');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to update status',
          details: process.env.NODE_ENV === 'development' ? error.message : undefined,
        },
        { status: 500 }
      );
    }

    if (!updatedAgent) {
      requestLogger.warn('Status update returned no agent');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const duration = Date.now() - startTime;
    requestLogger.info({ duration, newStatus: status }, 'Agent status updated successfully');

    return NextResponse.json({
      success: true,
      agent: updatedAgent,
    });
  } catch (error) {
    const duration = Date.now() - startTime;
    requestLogger.error({ err: error, duration }, 'Status update request failed');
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

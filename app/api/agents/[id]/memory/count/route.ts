// app/api/agents/[id]/memory/count/route.ts
// Get memory count for an agent
//
// Identity comes from the session cookie only (identity sweep B1). No header,
// query or body value is read as the caller's id.
//
// Service role on purpose: both the repository and the count client bypass
// RLS. The boundary is the ownership pre-check `findById(agentId, user.id)`;
// the `agent_memories` count only runs for an agent the caller owns. The
// direct count is tracked for a repository move (identity sweep B1, FU-2).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories';
import { createServerSupabaseClient } from '@/lib/supabaseServer';

const logger = createLogger({ module: 'API', route: '/api/agents/[id]/memory/count' });

const paramsSchema = z.object({ id: z.string().uuid() });

// GET /api/agents/[id]/memory/count - Get memory count for agent
export async function GET(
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

    requestLogger.info('Memory count request received');

    // Ownership pre-check (tenant-isolation-guard Step 2). An error is treated
    // as not-owned, and a missing or not-owned agent get the same 404.
    const { data: agent, error: agentError } = await agentRepository.findById(agentId, user.id);
    if (agentError || !agent) {
      requestLogger.warn({ err: agentError }, 'Agent not found or not owned');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const supabase = createServerSupabaseClient();
    const { count, error: countError } = await supabase
      .from('agent_memories')
      .select('*', { count: 'exact', head: true })
      .eq('agent_id', agent.id);

    if (countError) {
      requestLogger.error({ err: countError }, 'Failed to count memories');
      return NextResponse.json(
        { success: false, error: 'Failed to count memories' },
        { status: 500 }
      );
    }

    const duration = Date.now() - startTime;
    requestLogger.info({ duration, count: count || 0 }, 'Memory count request completed');

    return NextResponse.json({
      success: true,
      count: count || 0,
    });
  } catch (error) {
    const duration = Date.now() - startTime;
    requestLogger.error({ err: error, duration }, 'Memory count request failed');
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

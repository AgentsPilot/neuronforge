// lib/memory/runCallAttribution.ts
//
// X-1 slice X1-0: ties a memory AI call to the run that caused it.
//
// The run already holds its grouping id (the pilot's session id) and its
// execution id. They are passed down explicitly through call parameters, never
// looked up from a global or async-local store, so a caller that passes
// nothing (consolidation, manual scripts) records exactly what it recorded
// before.
//
// This module has zero imports on purpose: the engine (lib/pilot, lib/memory,
// lib/agentkit) can use it without reaching any other module, and a guard test
// pins that.

/** The run a memory call belongs to. Passed explicitly; never looked up. */
export interface RunCallAttribution {
  sessionId?: string;
  executionId?: string;
}

/**
 * The CallContext fields that tie a call to its run. An absent or empty id
 * produces no key at all, so an unattributed call's context is unchanged.
 */
export function runCallFields(
  a: RunCallAttribution | undefined
): { sessionId?: string; execution_id?: string } {
  return {
    ...(a?.sessionId ? { sessionId: a.sessionId } : {}),
    ...(a?.executionId ? { execution_id: a.executionId } : {}),
  };
}

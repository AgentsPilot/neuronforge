/**
 * Jobs: one job id per piece of client work, and one "who handles this" answer.
 *
 * PURE EXPORTS ONLY. `loadHandlerFacts` reads the database and is imported from
 * its own file by server code, so a browser module importing this index (the
 * advisor card) can never pull a repository in by accident.
 *
 * @module lib/business-os/jobs
 */

export * from './jobs';
export * from './senderOrder';
export * from './whoHandles';

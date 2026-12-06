/**
 * SystemHealthRepository.pingDatabase (R7-SA2, R7-SA10).
 *
 * The client is injected, so no test reaches the network; `@/lib/supabaseServer`
 * is stubbed only so importing the module does not build a real client.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) logger[level] = jest.fn();
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { SystemHealthRepository } from '../SystemHealthRepository';

type Outcome = { resolve: unknown } | { reject: unknown };

function mockClient(outcome: Outcome) {
  const abortSignal = jest.fn(() =>
    'resolve' in outcome ? Promise.resolve(outcome.resolve) : Promise.reject(outcome.reject)
  );
  const limit = jest.fn(() => ({ abortSignal }));
  const select = jest.fn(() => ({ limit }));
  const from = jest.fn(() => ({ select }));
  const client = { from } as unknown as SupabaseClient;
  return { client, from, select, limit, abortSignal };
}

describe('SystemHealthRepository.pingDatabase', () => {
  it('runs one HEAD select, no count, and returns { data: true } on success', async () => {
    const mock = mockClient({ resolve: { data: null, error: null, count: null, status: 200 } });
    const repo = new SystemHealthRepository(mock.client);
    const signal = new AbortController().signal;

    const result = await repo.pingDatabase(signal);

    expect(result).toEqual({ data: true, error: null });
    expect(mock.from).toHaveBeenCalledWith('ais_system_config');
    expect(mock.select).toHaveBeenCalledWith('config_key', { head: true });
    expect(mock.limit).toHaveBeenCalledWith(1);
    expect(mock.abortSignal).toHaveBeenCalledTimes(1);
    expect(mock.abortSignal).toHaveBeenCalledWith(signal);
  });

  it('returns { data: null, error } for a PostgREST error object', async () => {
    const mock = mockClient({
      resolve: { data: null, error: { message: 'relation does not exist', code: '42P01' }, status: 404 },
    });
    const result = await new SystemHealthRepository(mock.client).pingDatabase(new AbortController().signal);

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toBe('relation does not exist');
    // O-1: the code is kept for the server log.
    expect((result.error as Error & { code?: string }).code).toBe('42P01');
  });

  it('returns { data: null, error } for the folded fetch-failure object PostgREST returns on abort', async () => {
    const mock = mockClient({
      resolve: {
        data: null,
        error: { message: 'AbortError: This operation was aborted', details: '', hint: '', code: '20' },
        status: 0,
      },
    });
    const controller = new AbortController();
    controller.abort();
    const result = await new SystemHealthRepository(mock.client).pingDatabase(controller.signal);

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(mock.abortSignal).toHaveBeenCalledWith(controller.signal);
  });

  it('never throws: a rejected fetch becomes { data: null, error }', async () => {
    const thrown = new TypeError('fetch failed');
    const mock = mockClient({ reject: thrown });

    await expect(
      new SystemHealthRepository(mock.client).pingDatabase(new AbortController().signal)
    ).resolves.toEqual({ data: null, error: thrown });
  });

  it('never throws: a synchronous throw from the client becomes { data: null, error }', async () => {
    const client = {
      from: () => {
        throw new Error('client exploded');
      },
    } as unknown as SupabaseClient;
    const result = await new SystemHealthRepository(client).pingDatabase(new AbortController().signal);

    expect(result.data).toBeNull();
    expect(result.error?.message).toBe('client exploded');
  });
});

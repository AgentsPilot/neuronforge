/**
 * NOT over a plain field condition.
 *
 * The follow-up-enquiries agent excludes imported contacts with
 * `{ not: { field: 'tags', op: 'contains', value: 'spreadsheet-import' } }`,
 * and the compiler refused every run with "NOT currently supports only relation
 * predicates". The negation must also keep a contact with NO tags: PostgREST
 * drops NULL from every comparison, so the flipped operator alone would lose
 * exactly the contacts the agent is looking for.
 */

import { compileAndRunFind } from '../compiler';

const USER = '11111111-1111-1111-1111-111111111111';

interface Recorded {
  method: string;
  args: unknown[];
}

function makeFakeClient() {
  const filters: Recorded[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of [
    'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'is', 'not',
    'ilike', 'like', 'contains', 'overlaps', 'or', 'order', 'range',
  ]) {
    builder[method] = (...args: unknown[]) => {
      filters.push({ method, args });
      return builder;
    };
  }
  builder.limit = (...args: unknown[]) => {
    filters.push({ method: 'limit', args });
    return Promise.resolve({ data: [], error: null });
  };
  builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });

  const client = { from: () => ({ select: () => builder }) };
  return { client: client as never, filters };
}

const orFilters = (filters: Recorded[]) =>
  filters.filter((f) => f.method === 'or').map((f) => f.args[0]);

describe('BizQL NOT on a field predicate', () => {
  it('compiles "tags does not contain X" and keeps contacts with no tags', async () => {
    const { client, filters } = makeFakeClient();

    await compileAndRunFind(
      client,
      {
        op: 'find',
        entity: 'contacts',
        where: [{ not: { field: 'tags', op: 'contains', value: 'spreadsheet-import' } }],
        limit: 10,
      },
      { userId: USER }
    );

    expect(orFilters(filters)).toContain('tags.is.null,tags.not.cs.{"spreadsheet-import"}');
  });

  it('flips a comparison and still keeps the empty rows', async () => {
    const { client, filters } = makeFakeClient();

    await compileAndRunFind(
      client,
      {
        op: 'find',
        entity: 'contacts',
        where: [{ not: { field: 'source', op: 'eq', value: 'website' } }],
        limit: 10,
      },
      { userId: USER }
    );

    expect(orFilters(filters)).toContain('source.is.null,source.neq."website"');
  });

  it('turns NOT is_null into is_not_null, with no null clause', async () => {
    const { client, filters } = makeFakeClient();

    await compileAndRunFind(
      client,
      {
        op: 'find',
        entity: 'contacts',
        where: [{ not: { field: 'source', op: 'is_null' } }],
        limit: 10,
      },
      { userId: USER }
    );

    expect(filters).toContainEqual({ method: 'not', args: ['source', 'is', null] });
    expect(orFilters(filters).some((s) => String(s).startsWith('source.'))).toBe(false);
  });
});

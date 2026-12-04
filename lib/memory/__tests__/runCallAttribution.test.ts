/**
 * X-1 slice X1-0: `runCallFields` turns a run attribution into the CallContext
 * fields that tie an AI call to its run. An absent id adds no key, so an
 * unattributed call's context is exactly what it was before.
 */
import * as fs from 'fs';
import * as path from 'path';
import { runCallFields } from '@/lib/memory/runCallAttribution';

const SESSION = '00000000-0000-4000-8000-0000000000d1';
const EXECUTION = '00000000-0000-4000-8000-0000000000e1';

describe('runCallFields', () => {
  it('gives both fields when both ids are present', () => {
    expect(runCallFields({ sessionId: SESSION, executionId: EXECUTION })).toEqual({
      sessionId: SESSION,
      execution_id: EXECUTION,
    });
  });

  it('gives no key at all for an absent attribution', () => {
    expect(runCallFields(undefined)).toEqual({});
    expect(Object.keys(runCallFields(undefined))).toHaveLength(0);
  });

  it('gives no key for empty ids', () => {
    expect(Object.keys(runCallFields({ sessionId: '', executionId: '' }))).toHaveLength(0);
    expect(Object.keys(runCallFields({}))).toHaveLength(0);
  });

  it('gives no key for a null id that reaches it at runtime', () => {
    // The type is string | undefined on purpose; this only proves a stray null
    // from an untyped caller is not written.
    const fromUntypedCaller = { sessionId: null, executionId: null } as unknown as {
      sessionId?: string;
      executionId?: string;
    };
    expect(Object.keys(runCallFields(fromUntypedCaller))).toHaveLength(0);
  });

  it('gives exactly one key when one id is present', () => {
    expect(runCallFields({ sessionId: SESSION })).toEqual({ sessionId: SESSION });
    expect(runCallFields({ executionId: EXECUTION })).toEqual({ execution_id: EXECUTION });
  });
});

describe('runCallAttribution module', () => {
  it('has zero imports, so the engine can use it without reaching any other module', () => {
    const source = fs
      .readFileSync(path.join(process.cwd(), 'lib', 'memory', 'runCallAttribution.ts'), 'utf8')
      .replace(/\r\n/g, '\n');
    const code = source
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');

    expect(code).not.toMatch(/^[ \t]*import[ \t{*'"]/m);
    expect(code).not.toMatch(/require[ \t]*\(/);
    expect(code).not.toMatch(/import[ \t]*\(/);
    expect(code).not.toMatch(/^[ \t]*export[^\n]*from[ \t]*['"]/m);
  });
});

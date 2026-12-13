import { numberOrDefault } from '@/lib/utils/numberOrDefault';

describe('numberOrDefault', () => {
  it('keeps 0 — the case `|| default` got wrong', () => {
    expect(numberOrDefault(0, 0.1)).toBe(0);
    expect(numberOrDefault(parseFloat('0'), 0.1)).toBe(0);
  });

  it('keeps any other finite number, negatives included', () => {
    expect(numberOrDefault(0.7, 0.1)).toBe(0.7);
    expect(numberOrDefault(-2, 5)).toBe(-2);
  });

  it('gives the default for a missing or unparseable value', () => {
    expect(numberOrDefault(undefined, 0.1)).toBe(0.1);
    expect(numberOrDefault(parseFloat(undefined as unknown as string), 0.1)).toBe(0.1);
    expect(numberOrDefault(parseFloat('abc'), 0.1)).toBe(0.1);
    expect(numberOrDefault(NaN, 3)).toBe(3);
    expect(numberOrDefault(Infinity, 3)).toBe(3);
  });

  it('does not coerce: null, strings and booleans are not numbers', () => {
    expect(numberOrDefault(null, 0.6)).toBe(0.6);
    expect(numberOrDefault('0', 0.6)).toBe(0.6);
    expect(numberOrDefault(true, 0.6)).toBe(0.6);
  });
});

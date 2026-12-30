import { describe, expect, it } from 'vitest';
import { rounded, sealedProtocol } from '../../../../scripts/bots/smart-fillprice-report';

describe('fillprice report', () => {
  it('writes stable plain values', () => {
    expect(rounded({ a: 1 / 3, b: 12n, c: new Set(['y', 'x']), d: [null, undefined, 2, true], e: -1e-9 })).toEqual({
      a: 0.333333,
      b: '12',
      c: ['x', 'y'],
      d: [null, undefined, 2, true],
      e: -0,
    });
    expect(JSON.stringify(rounded({ v: 0.1 + 0.2 }))).toBe('{"v":0.3}');
  });

  it('accepts only the sealed protocol and its original text', () => {
    const { original, amended } = sealedProtocol();
    expect(original).toBe('3cf9aaad95cf62202f21244d3e3d8d78d0450ca5f54b037144925720c05ea708');
    expect(amended).toMatch(/^[0-9a-f]{64}$/);
    expect(amended).not.toBe(original);
  });
});

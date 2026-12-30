// @vitest-environment node
/** Partitioning, rounding and the paired comparison of exits. No panel is read. */
import { expect, it } from 'vitest';
import { exitTable, partition, show } from '../../../../scripts/bots/smart-control-report';
import { HOUR } from '../../../../scripts/bots/smart-validation-replay';

it('puts every job in exactly one part and balances the load', () => {
  const jobs = Array.from({ length: 23 }, (_, i) => ({ name: String(i), weight: 1 + ((i * 7) % 11) }));
  for (const count of [1, 2, 3, 30]) {
    const parts = partition(jobs, count);
    expect(parts).toHaveLength(count);
    expect(
      parts
        .flat()
        .map((j) => Number(j.name))
        .sort((a, b) => a - b)
    ).toEqual(jobs.map((_, i) => i));
    const loads = parts.map((p) => p.reduce((s, j) => s + j.weight, 0));
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(11);
  }
  expect(() => partition(jobs, 0)).toThrow();
});

it('prints amounts exactly and rounds only fractions', () => {
  expect(show({ a: 123456789012345678901n, b: 0.12345678949, c: 1780189200000, d: '5', e: null })).toBe(
    '{\n  "a": "123.456789012345678901",\n  "b": 0.123456789,\n  "c": 1780189200000,\n  "d": "5",\n  "e": null\n}\n'
  );
});

it('compares each exit with the shipped one on the same purchase and weights starts equally', () => {
  const X = 10n ** 18n;
  const result = (net: bigint, marked = net) => ({
    net: String(net),
    marked: String(marked),
    dual: Number(net > 0n),
    closed: 1,
    failures: 0,
    hours: 5,
  });
  const lot = (start: number, hour: number, shipped: bigint, other: bigint) => ({
    startMs: start * 14 * 24 * HOUR,
    hour,
    gross: String(X),
    exposure: 'limit' as const,
    exits: new Proxy({} as Record<string, ReturnType<typeof result>>, {
      get: (_, name) => (name === 'shipped' ? result(shipped) : result(other, 0n)),
    }) as never,
  });
  const rows = [lot(0, 1, X, 3n * X), lot(0, 2, X, X), lot(1, 1, -X, -2n * X), lot(2, 1, 0n, 0n)];
  const table = exitTable(rows);
  expect(table.shipped.spendable).toMatchObject({ value: 0, starts: 3 });
  expect(table.shipped.spendable.change.value).toBe(0);
  const own = table['fitted-zero'];
  // Start means of the change are +1, -1 and 0.
  expect(own.spendable.change.byStart.map((s) => s.mean)).toEqual([1, -1, 0]);
  expect(own.spendable.change.value).toBe(0);
  expect(own.spendable.change.withoutOne).toEqual([-0.5, 0.5]);
  expect(own.marked.change.byStart.map((s) => s.mean)).toEqual([-1, 1, 0]);
  expect(own.closed).toBe(1);
  expect(own.dual).toBeCloseTo(1 / 3, 12);
});

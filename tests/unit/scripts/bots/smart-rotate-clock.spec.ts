// @vitest-environment node
/** Synthetic per-wallet quote requests, with no market or replay inputs. */
import { expect, it } from 'vitest';
import { RotationClock, rotationSlots, type Rotation } from '../../../../scripts/bots/smart-rotate-clock';

const HOUR = 3600000;
const start = 12 * HOUR;
const slots = Object.freeze([420000, 0, 300000, 780000, 640000]);

/** Emit the actual request separately from the scheduler's close lookup. */
function quote(clock: RotationClock, hour: number, expected: number) {
  const close = start + hour * HOUR;
  expect(clock.offset(close)).toBe(expected);
  const at = close + expected;
  clock.quote(at);
  return at;
}

it('cycles every wallet through each initial slot while preserving the entire set at every unlocked close', () => {
  for (const initial of [[899000], slots, [...slots, 1000, 8000, 14000, 17000, 22000]]) {
    const ordered = [...initial].sort((a, b) => a - b);
    const rounds = initial.map((_, i) => rotationSlots('round', initial, i));
    for (const [i, row] of rounds.entries()) {
      expect(row[0]).toBe(initial[i]);
      expect([...row].sort((a, b) => a - b)).toEqual(ordered);
      expect(rounds.map((r) => r[i]).sort((a, b) => a - b)).toEqual(ordered);
    }
  }
});

it('resolves initial ties by wallet index without removing or shifting either simultaneous slot', () => {
  const tied = [2000, 0, 2000, 5000, 8000];
  expect(rotationSlots('round', tied, 0)).toEqual([2000, 2000, 5000, 8000, 0]);
  expect(rotationSlots('round', tied, 2)).toEqual([2000, 5000, 8000, 0, 2000]);
});

it('traverses the 15-minute window at the original second with no dependence on peers', () => {
  const single = rotationSlots('minute', [899000], 0);
  expect(single).toEqual([899000, ...Array.from({ length: 14 }, (_, i) => 59000 + 60000 * i)]);
  expect(rotationSlots('minute', [0, 1000, 899000, 2000, 3000], 2)).toEqual(single);
  const c = new RotationClock('minute', [899000], 0, start, start + 16 * HOUR);
  for (let h = 0; h <= 15; h++) quote(c, h, single[h % 15]);
  c.offset(start + 16 * HOUR);
  expect(c.finish()).toMatchObject({ quotes: 16, missing: [16] });
});

it('renews the watch on a failed comparison, admits the next confirmation and returns to the absolute rotation', () => {
  const c = new RotationClock('round', slots, 0, start, start + 3 * HOUR);
  const a = quote(c, 0, 420000);
  c.opening({ at: a, action: 'opening', admitted: false, timing: { action: 'watch' } });
  const b = quote(c, 1, 420000);
  c.opening({ at: b, action: 'opening', admitted: false, timing: { action: 'watch', from: a } });
  const at = quote(c, 2, 420000);
  c.opening({ at, action: 'opening', admitted: true, timing: { action: 'confirmed', from: b } });
  expect(c.offset(start + 2 * HOUR)).toBe(420000);
  c.order(at, 'buy');
  quote(c, 3, 0);
  expect(c.finish()).toEqual({
    startMs: start,
    firstMs: 420000,
    wallet: 0,
    quotes: 4,
    watched: [0, 1],
    compared: [1, 2],
    confirmed: [2],
    admitted: [2],
    sales: [],
    missing: [],
  });
});

it('counts vetoed confirmations separately and never locks an overridden watch', () => {
  const c = new RotationClock('round', slots, 0, start, start + 4 * HOUR);
  const a = quote(c, 0, 420000);
  c.opening({ at: a, action: 'opening', admitted: false, timing: { action: 'watch' } });
  const b = quote(c, 1, 420000);
  c.opening({ at: b, action: 'opening', admitted: false, timing: { action: 'confirmed', from: a } });
  const at = quote(c, 2, 780000);
  c.opening({ at, action: 'opening', admitted: true, timing: { action: 'watch' } });
  c.order(at, 'buy');
  const last = quote(c, 3, 0);
  c.opening({ at: last, action: 'opening', admitted: false });
  c.opening({ at: last, action: 'retry', admitted: false, timing: { action: 'watch' } });
  expect(c.offset(start + 4 * HOUR)).toBe(300000);
  expect(c.finish()).toMatchObject({ watched: [0], compared: [1], confirmed: [1], admitted: [], missing: [4] });
});

it('limits a watch to its wallet and releases it when the following request produces no offer', () => {
  const a = new RotationClock('round', slots, 0, start, start + 2 * HOUR);
  const b = new RotationClock('round', slots, 1, start, start + 2 * HOUR);
  a.opening({ at: quote(a, 0, 420000), action: 'opening', admitted: false, timing: { action: 'watch' } });
  quote(b, 0, 0);
  quote(b, 1, 300000);
  quote(a, 1, 420000);
  expect(a.offset(start + 2 * HOUR)).toBe(780000);
  expect(b.offset(start + 2 * HOUR)).toBe(420000);
  expect(a.finish()).toMatchObject({ wallet: 0, watched: [0], compared: [] });
  expect(b.finish()).toMatchObject({ wallet: 1, watched: [], compared: [] });
});

it('preserves consecutive sale quotes until signature and releases even when the receipt suppresses the next request', () => {
  const c = new RotationClock('minute', [1000], 0, start, start + 5 * HOUR);
  for (let h = 0; h <= 2; h++) {
    const at = quote(c, h, 1000);
    c.sale({ at, blocked: false, partial: false });
    if (h === 2) {
      expect(c.offset(start + h * HOUR)).toBe(1000);
      c.order(at, 'sell');
    }
  }
  expect(c.offset(start + 3 * HOUR)).toBe(181000);
  quote(c, 4, 241000);
  c.offset(start + 5 * HOUR);
  expect(c.finish()).toMatchObject({ sales: [0, 1], quotes: 4, missing: [3, 5] });
});

it('leaves blocked and partial sale offers outside the hourly reservation', () => {
  const c = new RotationClock('round', slots, 0, start, start + 3 * HOUR);
  c.sale({ at: quote(c, 0, 420000), blocked: true, partial: false });
  c.sale({ at: quote(c, 1, 640000), blocked: false, partial: true });
  quote(c, 2, 780000);
  quote(c, 3, 0);
  expect(c.finish()).toMatchObject({ sales: [], missing: [], quotes: 4 });
});

it('allows a reserved request to disappear only beyond the cutoff, including exact zero offsets', () => {
  const late = new RotationClock('minute', [1000], 0, start, start + HOUR);
  late.sale({ at: quote(late, 0, 1000), blocked: false, partial: false });
  expect(late.offset(start + HOUR)).toBe(1000);
  expect(() => late.quote(start + HOUR + 1000)).toThrow();
  expect(late.finish()).toMatchObject({ sales: [0], missing: [1] });
  const exact = new RotationClock('minute', [0], 0, start, start + HOUR);
  exact.opening({ at: quote(exact, 0, 0), action: 'opening', admitted: false, timing: { action: 'watch' } });
  expect(exact.offset(start + HOUR)).toBe(0);
  expect(() => exact.finish()).toThrow(/Missing reserved request/);
  exact.quote(start + HOUR);
  expect(exact.finish()).toMatchObject({ quotes: 2, missing: [] });
});

it('rejects a dropped sale comparison, skipped close and stale or duplicate quote events', () => {
  const c = new RotationClock('round', slots, 1, start, start + 3 * HOUR);
  expect(() => c.quote(start)).toThrow();
  expect(() => c.finish()).toThrow();
  expect(() => c.offset(start + HOUR)).toThrow(/Nonconsecutive/);
  c.offset(start);
  expect(() => c.quote(start + 1)).toThrow();
  c.quote(start);
  expect(() => c.quote(start)).toThrow();
  expect(() => c.sale({ at: start + 1, blocked: false, partial: false })).toThrow();
  c.sale({ at: start, blocked: false, partial: false });
  expect(() => c.order(start, 'buy')).toThrow();
  c.offset(start + HOUR);
  expect(() => c.offset(start)).toThrow(/Nonconsecutive/);
  expect(() => c.offset(start + 2 * HOUR)).toThrow(/Missing reserved request/);
});

it('rejects a watch signature and confirmation without an exact prior watch', () => {
  const c = new RotationClock('minute', [0], 0, start, start + 2 * HOUR);
  const first = quote(c, 0, 0);
  expect(() => c.opening({ at: first, action: 'opening', admitted: true, timing: { action: 'confirmed' } })).toThrow();
  expect(() =>
    c.opening({ at: first, action: 'opening', admitted: true, timing: { action: 'confirmed', from: first - HOUR } })
  ).toThrow();
  c.opening({ at: first, action: 'opening', admitted: false, timing: { action: 'watch' } });
  expect(() => c.order(first, 'buy')).toThrow();
  const at = quote(c, 1, 0);
  expect(() =>
    c.opening({ at, action: 'opening', admitted: true, timing: { action: 'confirmed', from: first + 1 } })
  ).toThrow();
});

it('fails closed on unsupported groups, invalid seconds and irregular grant boundaries', () => {
  for (const v of [-1, NaN, 1, 1.5, 900000, Infinity]) expect(() => rotationSlots('round', [v], 0)).toThrow();
  for (const i of [-1, 0.5, slots.length]) expect(() => rotationSlots('round', slots, i)).toThrow();
  expect(() => rotationSlots('invalid' as Rotation, slots, 1)).toThrow();
  expect(() => rotationSlots('round', [0, 1000], 1)).toThrow();
  for (const [begin, end] of [
    [0, start],
    [start + 1, start + HOUR],
    [start, start + 1],
    [start, start - HOUR],
  ])
    expect(() => new RotationClock('round', slots, 0, begin, end)).toThrow();
  const c = new RotationClock('round', slots, 0, start, start + HOUR);
  for (const close of [start - HOUR, start + 1, start + 2 * HOUR]) expect(() => c.offset(close)).toThrow();
});

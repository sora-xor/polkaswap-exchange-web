// @vitest-environment node
/** Hand-counted queue paths on synthetic reserves. All prices and costs are exact base units. */
import { expect, it } from 'vitest';
import { exitForecast, type ExitLot } from '../../../../scripts/bots/smart-backlog-model';

const unit = 10n ** 20n;
const fee = unit / 100n;
const reserve = 100n * unit;
const lot: ExitLot = { held: unit, cost: 85n * fee, available: 4n * fee, sold: 0n };
const flat = Array<bigint>(502).fill(reserve);

/** Keep every earlier hour unprofitable so that only the final few origins trade. */
function tail(...levels: bigint[]) {
  return [...Array<bigint>(502 - levels.length).fill(reserve / 10n), ...levels];
}

/** Constant pool with the quoted haircut applied after the integer sale fee. */
function credit(depth: 100n | 50n) {
  const gross = (unit * depth) / (depth + 1n);
  return (((gross * (unit - 600000000000000018n)) / unit) * 199n) / 200n;
}

/** Every origin on a flat book has the same exit time or dies at the horizon. */
function constant(hours: number, elapsed: number, proceeds?: bigint) {
  const paths = 502 - hours;
  return {
    paths,
    exits: proceeds === undefined ? 0 : paths,
    failures: 0,
    hours: paths * elapsed,
    cash: String(BigInt(paths) * ((proceeds === undefined ? 0n : proceeds - fee) - lot.cost)),
  };
}

it('requires a buy receipt, fresh sale quote and receipt inside the window including its last hour', () => {
  for (const hours of [1, 2]) {
    const result = exitForecast(flat, flat, hours, fee, lot, []);
    expect(result.decision).toBe('expiry');
    expect(result.full.solo).toEqual(constant(hours, hours));
    expect(result.half.queue).toEqual(result.full.solo);
  }
  for (const hours of [3, 335]) {
    const result = exitForecast(flat, flat, hours, fee, lot, []);
    expect(result).toMatchObject({ decision: 'allow', hours, peers: 0 });
    expect(result.full.solo).toEqual(constant(hours, 3, credit(100n)));
    expect(result.half.solo).toEqual(constant(hours, 3, credit(50n)));
    expect(result.full.queue).toEqual(result.full.solo);
    expect(result.half.queue).toEqual(result.half.solo);
  }
});

it('serializes the signing and receipt hours of each older seller and distinguishes congestion from expiry', () => {
  for (const count of [1, 2, 9]) {
    const peers = Array<ExitLot>(count).fill(lot);
    const deadline = 2 * count + 2;
    const early = exitForecast(flat, flat, deadline - 1, fee, lot, peers);
    expect(early).toMatchObject({ peers: count, decision: 'queue' });
    expect(early.full.queue).toEqual(constant(deadline - 1, deadline - 1));
    expect(early.half.solo).toEqual(constant(deadline - 1, 3, credit(50n)));
    const enough = exitForecast(flat, flat, deadline, fee, lot, peers);
    expect(enough.decision).toBe('allow');
    expect(enough.full.queue).toEqual(constant(deadline, deadline, credit(100n)));
    expect(enough.half.queue).toEqual(constant(deadline, deadline, credit(50n)));
  }
});

it('requires support from both depths for a veto and excludes exact break-even sales', () => {
  const marginal = { ...lot, cost: credit(50n) - fee };
  const oneDepth = exitForecast(flat, flat, 3, fee, lot, [marginal]);
  expect(oneDepth.full.queue.exits).toBe(0);
  expect(oneDepth.half.queue.exits).toBe(499);
  expect(oneDepth.decision).toBe('allow');
  const tooCostly = { ...lot, cost: credit(100n) - fee };
  expect(exitForecast(flat, flat, 3, fee, tooCostly, []).decision).toBe('expiry');
});

it('allows fewer projected exits while the queued result remains positive after fees', () => {
  const prices = [...flat.slice(0, -1), reserve / 10n];
  const result = exitForecast(prices, flat, 4, fee, lot, [lot]);
  for (const depth of [result.full, result.half]) {
    expect(depth.solo.exits).toBe(498);
    expect(depth.queue).toMatchObject({ exits: 497, failures: 1 });
    expect(BigInt(depth.queue.cash)).toBeGreaterThan(0n);
    expect(BigInt(depth.queue.cash)).toBeLessThan(BigInt(depth.solo.cash));
  }
  expect(result.decision).toBe('allow');
});

it('releases a failed peer sale without charging its fee to the new buyer', () => {
  const prices = tail(reserve, reserve / 10n, reserve, reserve);
  const result = exitForecast(prices, flat, 4, fee, lot, [lot]);
  expect(result.full.queue).toEqual({
    ...constant(4, 4),
    exits: 1,
    cash: String(-498n * lot.cost + credit(100n) - fee),
  });
});

it('skips ineligible peers, including depleted remainders, without charging the candidate', () => {
  for (const peer of [
    { ...lot, available: fee - 1n },
    { ...lot, sold: reserve },
    { ...lot, held: 6n * unit },
    { ...lot, cost: 2n * unit },
  ]) {
    const result = exitForecast(flat, flat, 3, fee, lot, [peer]);
    expect(result.full.queue).toEqual(result.full.solo);
    expect(result.half.queue).toEqual(result.half.solo);
    expect(result.decision).toBe('allow');
  }
});

it('gives the oldest eligible seller first use of a scarce high price', () => {
  // Only the final origin can use both the high and lower two-hour windows.
  const prices = tail(2n * reserve, 2n * reserve, reserve, reserve);
  const expensive = { ...lot, cost: unit };
  const bothSell = exitForecast(prices, flat, 4, fee, lot, [expensive, lot]);
  const oneSells = exitForecast(prices, flat, 4, fee, lot, [lot, expensive]);
  for (const depth of ['full', 'half'] as const) {
    expect(bothSell[depth].solo).toEqual(oneSells[depth].solo);
    expect(bothSell[depth].queue).toEqual(constant(4, 4));
    expect(oneSells[depth].queue).toMatchObject({ exits: 1, failures: 0 });
  }
});

it('charges failed signatures and requires a fresh nondecreasing pair before a funded retry', () => {
  // Four of 496 origins can sign at 497 and fail at 498. Only the last can
  // compare 499 and 500 and receive the retry at 501.
  const prices = tail(reserve, reserve / 10n, reserve, reserve, reserve);
  const retry = exitForecast(prices, flat, 6, fee, lot, []);
  const stopped = {
    paths: 496,
    hours: 6 * 496,
    failures: 4,
    exits: 0,
    cash: String(-496n * lot.cost - 4n * fee),
  };
  for (const depth of ['full', 'half'] as const) {
    expect(retry[depth].queue).toEqual({
      ...stopped,
      exits: 1,
      cash: String(BigInt(stopped.cash) + credit(depth === 'full' ? 100n : 50n) - fee),
    });
  }
  const noBudget = exitForecast(prices, flat, 6, fee, { ...lot, available: fee }, []);
  expect(noBudget.full.queue).toEqual(stopped);
  const declining = tail(reserve, reserve / 10n, 2n * reserve, reserve, reserve);
  expect(exitForecast(declining, flat, 6, fee, lot, []).half.queue).toEqual(stopped);
  const exact = exitForecast(prices, flat, 6, fee, { ...lot, cost: credit(100n) - 2n * fee }, []);
  expect(exact.full.queue).toMatchObject({ exits: 0, failures: 4 });
});

it('rejects misaligned lookbacks, invalid horizons and impossible cash inputs', () => {
  for (const hours of [0, 1.5, 336]) expect(() => exitForecast(flat, flat, hours, fee, lot, [])).toThrow();
  expect(() => exitForecast(flat.slice(1), flat, 6, fee, lot, [])).toThrow();
  expect(() => exitForecast(flat, [...flat, reserve], 6, fee, lot, [])).toThrow();
  expect(() => exitForecast(flat, flat, 6, 0n, lot, [])).toThrow();
  expect(() => exitForecast(flat, flat, 6, fee, { ...lot, held: 0n }, [])).toThrow();
  expect(() => exitForecast(flat, flat, 6, fee, { ...lot, sold: 1n }, [])).toThrow();
  expect(() => exitForecast(flat, flat, 6, fee, lot, Array<ExitLot>(10).fill(lot))).toThrow();
});

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { PINNED, pinToPrivateChain, PRIVATE_GENESIS } from '../../../../scripts/chain-tests/app/build';
import {
  failureText,
  madeUpPercent,
  moveTo,
  PAIR_RUNS,
  plain,
  poolAtPercent,
  POOLS,
} from '../../../../scripts/chain-tests/app/pairs';
import { decidePair, pairPrice } from '@/features/bot-trading/pair-rule';

const UNIT = 10n ** 18n;
const { pool } = POOLS.DAI;

describe('Smart pair runs on a private chain', () => {
  it('replaces the pinned network once in every module that pins it, and nowhere else', () => {
    for (const path of PINNED) {
      const source = readFileSync(path, 'utf8');
      const pinned = pinToPrivateChain(source);
      expect(pinned.split(PRIVATE_GENESIS)).toHaveLength(2);
      expect(pinned.length).toBe(source.length);
    }
    expect(() => pinToPrivateChain('const x = 1;')).toThrow('found 0');
    const [mainnet] = readFileSync(PINNED[0], 'utf8').match(/0x7e4e32d0[0-9a-f]{56}/)!;
    expect(() => pinToPrivateChain(`${mainnet} ${mainnet}`)).toThrow('found 2');
  });

  it('writes token amounts as digits into the evidence', () => {
    const details = { chainOrders: [{ fee: 100_020_712_589_707_326n, success: true }], page: undefined };
    expect(plain(details)).toEqual({ chainOrders: [{ fee: '100020712589707326', success: true }] });
  });

  it('keeps the local folder out of the evidence of a failed run', () => {
    const error = Object.assign(new Error('No pool'), {
      stack: 'Error: No pool\n    at perform (/home/me/app/runs.ts:5:1)',
    });
    expect(failureText(error, '/home/me/app')).toBe('Error: No pool\n    at perform (runs.ts:5:1)');
    expect(failureText('/home/me/app/runs.ts is missing', '/home/me/app')).toBe('runs.ts is missing');
  });

  it('makes up a history that is about a quarter dearer, and ends at the start price', () => {
    expect(madeUpPercent(0)).toBe(100n);
    const earlier = Array.from({ length: 47 }, (_, index) => madeUpPercent(index + 1));
    expect(Math.min(...earlier.map(Number))).toBe(124);
    expect(Math.max(...earlier.map(Number))).toBe(126);
  });

  it('changes the price of a pool and keeps its liquidity', () => {
    expect(poolAtPercent(pool, 100n)).toBe(pool);
    const dearer = poolAtPercent(pool, 125n);
    expect(Number((pairPrice(dearer) * 10_000n) / pairPrice(pool)) / 10_000).toBeCloseTo(1.25, 3);
    const product = Number((dearer.xor * dearer.token) / UNIT) / Number((pool.xor * pool.token) / UNIT);
    expect(product).toBeCloseTo(1, 9);
  });

  it('finds the swap that moves a price up or down', () => {
    const price = pairPrice(pool);
    const up = moveTo(pool, (price * 129n) / 100n)!;
    const down = moveTo(pool, (price * 80n) / 100n)!;
    expect(up.side).toBe('buy');
    expect(down.side).toBe('sell');
    // Constant product: XOR grows with the root of the price.
    expect(Number((up.amount * 994n) / 1000n) / 1e18).toBeCloseTo(120 * (Math.sqrt(1.29) - 1), 3);
    expect(moveTo(pool, price)).toBeNull();
  });

  it('gives the rule a reason to buy in every made-up pool, within the balance of a bot', () => {
    expect(PAIR_RUNS).toContain('pairs');
    for (const [symbol, { pool: start }] of Object.entries(POOLS)) {
      const average = (pairPrice(start) * 125n) / 100n;
      const costs = { buyFee: UNIT / 10n, sellFee: UNIT / 10n, slippageBps: 50n };
      const decision = decidePair(start, average, null, 8n * UNIT, costs);
      expect(decision?.side, symbol).toBe('buy');
    }
  });
});

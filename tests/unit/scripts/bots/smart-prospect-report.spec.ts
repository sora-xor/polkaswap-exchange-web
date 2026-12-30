// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CHARGES,
  GAIN_CAP,
  LARGEST_LOT,
  NETWORK_FEE,
  ONE,
  RESERVED_END,
  SUMMARY,
  WORST_LOSS,
  base,
  firstCleanLaunch,
  loadSources,
  missCosts,
  startValues,
  summaryText,
} from '../../../../scripts/bots/smart-prospect-report';
import { RESERVE } from '../../../../scripts/bots/smart-prospect-ledger';
import { ratio } from '../../../../scripts/bots/smart-prospect-sequence';
import { fitsFrontier } from '@/features/bot-trading/frontier-order';

const sources = loadSources(),
  { data } = sources;

describe('published inputs', () => {
  it('parses decimal totals exactly', () => {
    expect(base('64.970012930604921128')).toBe(64_970012930604921128n);
    expect(base('-0.4')).toBe(-4n * 10n ** 17n);
    expect(base('7')).toBe(7n * ONE);
    for (const bad of ['', '1e3', '.5', '1.0000000000000000001', '+1', 'NaN']) expect(() => base(bad)).toThrow();
  });

  it('keeps all approved starts and reproduces the published totals', () => {
    const values = startValues(data);
    const total = (rows: number[][]) => rows.reduce((sum, [hourly]) => sum + hourly, 0) * 180;
    expect(total(values.reference)).toBeCloseTo(64.97001293, 7);
    expect(total(values.life414)).toBeCloseTo(64.97 - 41.271, 2);
    for (const rows of Object.values(values)) {
      expect(rows).toHaveLength(10);
      // The dismissal test cuts no published gain, and no published loss comes near the worst one.
      for (const x of rows.flat()) expect(Math.abs(x)).toBeLessThan(ratio(GAIN_CAP, ONE));
    }
  });
});

describe('worst loss of a session', () => {
  const fits = (order: bigint, cash = 10n * ONE, peak = 10n * ONE) =>
    fitsFrontier(
      order,
      ONE / 10n,
      0n,
      { cash, peak, limitBps: 500n, impactBps: 1n, costBps: 0n },
      { tailBps: 0n, trendBps: 0n, delayBps: 0n },
      1n,
      'smart-v22'
    );

  it('follows from the cash floor of the shipped policy and its fee allowance', () => {
    // The largest purchase of a full wallet leaves 8.72 XOR after its fee.
    const largest = (118n * ONE) / 100n;
    expect(fits(largest)).toBe(true);
    expect(fits(largest + 1n)).toBe(false);
    // A higher peak raises the floor and a wallet below it buys nothing, so repeated purchases cannot add up.
    expect(fits(largest, 10n * ONE, 11n * ONE)).toBe(false);
    expect(fits(1n, (881n * ONE) / 100n)).toBe(false);
    expect(LARGEST_LOT).toBe(largest + ONE / 10n);
  });

  it('adds the charges that can still fail after the last purchase', () => {
    expect(NETWORK_FEE).toBe(base(data.comparator.networkFeeXor));
    expect(CHARGES).toBe(19n);
    expect((CHARGES + 1n) * NETWORK_FEE).toBeGreaterThan(2n * ONE);
    const exact = LARGEST_LOT + 18n * NETWORK_FEE;
    expect(exact).toBe(3_080371026614731868n);
    expect(WORST_LOSS).toBe((30804n * ONE) / 10_000n);
    // The rounding also covers the longer orders of 215 bytes.
    expect(LARGEST_LOT + 18n * (NETWORK_FEE + 7n * 10n ** 11n)).toBeLessThan(WORST_LOSS);
    // Without a purchase that went through, a session loses charges only.
    expect(CHARGES * NETWORK_FEE).toBeLessThan(WORST_LOSS);
  });

  it('holds for marked wealth as well, which gained more in development', () => {
    const { marked, reference } = startValues(data);
    const mean = (rows: number[][], i: number) => rows.reduce((sum, r) => sum + r[i], 0) / rows.length;
    expect([mean(marked, 0), mean(marked, 1)]).toEqual([expect.closeTo(0.05137, 5), expect.closeTo(0.04768, 5)]);
    marked.forEach((r, i) => r.forEach((x, book) => expect(x).toBeGreaterThanOrEqual(reference[i][book])));
  });
});

describe('cost of missed orders', () => {
  const charge = ratio(base(data.comparator.networkFeeXor), ONE);

  it('puts most of the published drop on the sale side', () => {
    const { costs, cases, purchaseShare } = missCosts(data.hazard, charge, 'meanXor');
    expect(purchaseShare).toBeCloseTo(0.112, 3);
    expect(costs.purchase).toBeCloseTo(0.1375, 4);
    // The line crosses zero between the two neighboring published cases.
    const index = cases.map((c) => costs.gain - costs.purchase * c.purchaseMiss - costs.sale * c.saleMiss);
    expect(index[0]).toBeCloseTo(cases[0].mean, 12);
    expect(index[1]).toBeCloseTo(cases[1].mean, 2);
    expect(Math.sign(index[2])).toBe(-1);
  });

  it('depends on the weighting', () => {
    const [lot, start] = (['meanXor', 'startMeanXor'] as const).map((w) => missCosts(data.hazard, charge, w));
    expect(lot.cases[1].mean).toBeLessThan(0);
    expect(start.cases[1].mean).toBeGreaterThan(0);
    expect(start.costs.gain / start.costs.sale).toBeGreaterThan(3 * (lot.costs.gain / lot.costs.sale));
  });
});

describe('calendar', () => {
  it('starts 502 completed hours after the last reserved close', () => {
    expect(new Date(RESERVED_END).toISOString()).toBe('2027-01-14T16:00:00.000Z');
    expect(RESERVE.to).toBe(RESERVED_END);
    expect(new Date(firstCleanLaunch()).toISOString()).toBe('2027-02-04T15:00:00.000Z');
  });
});

describe('summary.json', () => {
  it('is byte for byte what the current code and published inputs produce', { timeout: 300_000 }, async () => {
    expect(await summaryText(sources)).toBe(readFileSync(SUMMARY, 'utf8'));
  });
});

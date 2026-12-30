// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import { timingOptions, timingStudy, timingTotals } from '../../../../scripts/bots/smart-timing';
import {
  comparisonOptions,
  comparisonPanels,
  smartDepthClose,
  smartNineForwardObservation,
  smartTenForwardObservation,
} from '../../../../scripts/bots/super-smart-compare';
import forward from '../../../fixtures/bot-trading/xorDaiSmartForward20261216.json';
import next from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import advance from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../../fixtures/bot-trading/xorDaiSmartEight20261216.json';
import fifth from '../../../fixtures/bot-trading/xorDaiSmartNine20261216.json';
import sixth from '../../../fixtures/bot-trading/xorDaiSmartTen20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

describe('Smart timing study', () => {
  it('selects one matched timing pair and keeps v4 versus v5 as the default', () => {
    expect(timingOptions([])).toEqual({});
    expect(timingOptions(['--smart-six'])).toEqual({ smartSix: true });
    expect(timingOptions(['--smart-seven'])).toEqual({ smartSeven: true });
    expect(timingOptions(['--smart-eight'])).toEqual({ smartEight: true });
    expect(timingOptions(['--smart-nine'])).toEqual({ smartNine: true });
    expect(timingOptions(['--smart-nine-forward'])).toEqual({ smartNineForward: true });
    expect(() => timingStudy({ smartNine: true, smartNineForward: true }).next()).toThrow('single timing comparison');
    expect(() => comparisonOptions(['--smart-nine-forward'])).toThrow();
    expect(timingOptions(['--smart-ten'])).toEqual({ smartTen: true });
    expect(timingOptions(['--smart-ten-forward'])).toEqual({ smartTenForward: true });
    expect(() => timingStudy({ smartTen: true, smartTenForward: true }).next()).toThrow('single timing comparison');
    expect(() => comparisonOptions(['--smart-ten-forward'])).toThrow();
    expect(() => timingStudy({ smartEight: true, smartNine: true }).next()).toThrow('single timing comparison');
    expect(() => timingStudy({ smartSeven: true, smartEight: true }).next()).toThrow('single timing comparison');
    expect(() => timingStudy({ smartSix: true, smartSeven: true }).next()).toThrow('single timing comparison');
    for (const args of [
      ['--smart-six', '--smart-six'],
      ['--smart-delay'],
      ['--smart-six', '--quick'],
      ['--six'],
      ['--smart-seven', '--smart-six'],
      ['--smart-seven', '--smart-seven'],
      ['--smart-eight', '--smart-eight'],
      ['--smart-eight', '--smart-seven'],
      ['--smart-six', '--smart-eight'],
      ['--smart-nine', '--smart-nine'],
      ['--smart-nine', '--smart-eight'],
      ['--smart-seven', '--smart-nine'],
      ['--smart-nine', '--smart-nine-forward'],
      ['--smart-nine-forward', '--smart-nine-forward'],
      ['--smart-ten', '--smart-ten'],
      ['--smart-ten-forward', '--smart-ten-forward'],
      ['--smart-ten', '--smart-ten-forward'],
      ['--smart-ten-forward', '--smart-nine'],
    ])
      expect(() => timingOptions(args)).toThrow('--smart-six');
    for (const args of [[], ['--smart-six']]) {
      const rows = timingStudy(timingOptions(args));
      const control = rows.next();
      const candidate = rows.next();
      if (control.done || candidate.done) throw new Error('Missing timing pair');
      expect([control.value.policy, candidate.value.policy]).toEqual(
        args.length ? ['smart-v5', 'smart-v6'] : ['smart-v4', 'smart-v5']
      );
      expect(candidate.value).toMatchObject({
        endUtc: control.value.endUtc,
        days: 14,
        minutes: 15,
        depth: 100n,
        slip: 50n,
      });
      expect(candidate.value).not.toHaveProperty('last7Trips');
    }
  });

  it('counts a partial sale at the week boundary and separates carried inventory from earnings', () => {
    const common = { fee: '0.1', swapFeeXor: '0.01', price: '1', pnlPercent: '0', impactPercent: '1' };
    const result = {
      trades: 3,
      maxImpactPercent: '1',
      returnPercent: '-3',
      drawdownPercent: '3',
      fills: [
        { ...common, timestamp: 2_700_000, side: 'buy' as const, input: '2.3', output: '4' },
        { ...common, timestamp: 3_600_000, side: 'sell' as const, input: '2', output: '1.1', partial: true as const },
        { ...common, timestamp: 7_200_000, side: 'sell' as const, input: '2', output: '1.2', roundTripNetXor: '-0.3' },
      ],
      equity: [
        { timestamp: 0, value: '10' },
        { timestamp: 2_700_000, value: '9.8' },
        { timestamp: 3_600_000, value: '9.7' },
        { timestamp: 7_200_000, value: '9.7' },
      ],
    };
    expect(timingTotals(result, 3_600_000)).toMatchObject({
      swaps: 3,
      trips: 1,
      netCashXor: '-0.3',
      heldDai: '0',
      last7StartCashXor: '7.6',
      last7StartDai: '4',
      last7StartEquityXor: '9.8',
      last7Swaps: 2,
      last7Trips: 1,
      last7Losses: 1,
      last7NetCashXor: '2.1',
      last7NetEquityXor: '-0.1',
      last7NetworkFeesXor: '0.2',
      last7PoolFeesXor: '0.02',
    });
    expect(() => timingTotals(result, 1_800_000)).toThrow('Missing final-week boundary');
  });

  it.each([
    { flag: '--smart-seven', policies: ['smart-v6', 'smart-v7'], close: advance.close, endpoints: 15, pairs: 720 },
    { flag: '--smart-eight', policies: ['smart-v7', 'smart-v8'], close: fourth.close, endpoints: 16, pairs: 880 },
    { flag: '--smart-nine', policies: ['smart-v8', 'smart-v9'], close: fourth.close, endpoints: 16, pairs: 880 },
    { flag: '--smart-nine-forward', policies: ['smart-v8', 'smart-v9'], close: fifth.close, endpoints: 1, pairs: 160 },
    { flag: '--smart-ten', policies: ['smart-v9', 'smart-v10'], close: fifth.close, endpoints: 17, pairs: 1240 },
    { flag: '--smart-ten-forward', policies: ['smart-v9', 'smart-v10'], close: sixth.close, endpoints: 1, pairs: 200 },
  ])(
    'matches each $flag final week to a standalone week with the same execution assumptions',
    ({ flag, policies, close, endpoints, pairs }) => {
      const rows = [...timingStudy(timingOptions([flag]))];
      expect(rows).toHaveLength(2 * pairs);
      expect(new Set(rows.map((r) => r.policy))).toEqual(new Set(policies));
      expect(new Set(rows.map((r) => r.endUtc)).size).toBe(endpoints);
      expect(rows.at(-1)?.endUtc).toBe(new Date(close.timestamp).toISOString());
      const severe = rows.filter(({ depth }) => depth < 14n);
      if (flag === '--smart-ten' || flag === '--smart-ten-forward') {
        const detailedEnds = flag === '--smart-ten' ? 5 : 1;
        expect(new Set(severe.map(({ endUtc }) => endUtc)).size).toBe(detailedEnds);
        for (const depth of [10n, 11n, 12n, 13n]) {
          const subset = severe.filter((row) => row.depth === depth);
          expect(subset).toHaveLength(detailedEnds * 2 * 2 * 5);
          expect(subset.every(({ slip }) => slip === 50n)).toBe(true);
        }
      } else expect(severe).toHaveLength(0);
      const key = (r: (typeof rows)[number]) => [r.endUtc, r.policy, r.minutes, r.depth, r.slip].join('/');
      const standalone = new Map(rows.filter((r) => r.days === 7).map((r) => [key(r), r]));
      const ongoing = rows.filter((r) => r.days === 14);
      expect(standalone.size).toBe(pairs);
      expect(new Set(ongoing.map(key)).size).toBe(pairs);
      for (const r of ongoing) {
        const week = standalone.get(key(r))!;
        const start = new Date(Date.parse(r.endUtc) - 167 * 3_600_000).toISOString();
        expect(r).toMatchObject({
          last7StartUtc: start,
          last7Trips: expect.any(Number),
          last7NetEquityXor: expect.any(String),
        });
        expect(week).toMatchObject({
          last7StartUtc: start,
          last7StartCashXor: '10',
          last7StartDai: '0',
          last7Swaps: week.swaps,
          last7Trips: week.trips,
          last7Losses: week.losses,
          last7NetCashXor: week.netCashXor,
          last7PoolFeesXor: week.poolFeesXor,
          last7NetworkFeesXor: week.networkFeesXor,
        });
      }
    },
    60000
  );

  it('pins the new source and links the new hour without moving the historical control', () => {
    const bytes = readFileSync('docs/reports/bots-smart-timing-hour.json');
    expect(smartDepthClose(bytes, forward.close, 2)).toEqual(next.close);
    expect(() => smartDepthClose(bytes, { ...forward.close, blockHash: '0x00' }, 2)).toThrow();
    expect(() => smartDepthClose(Buffer.concat([bytes, Buffer.from(' ')]), forward.close, 2)).toThrow();
    const before = comparisonPanels('smart-depth').latest;
    const after = comparisonPanels('smart-timing').latest;
    expect(before.timestamps.at(-1)).toBe(forward.close.timestamp);
    expect(after.timestamps.at(-1)).toBe(next.close.timestamp);
    expect(after.timestamps.slice(0, -1)).toEqual(before.timestamps.slice(1));
    expect(after.closeUnits.slice(0, -1)).toEqual(before.closeUnits.slice(1));
    expect(comparisonOptions(['--smart-delay', '--days=14'])).toEqual({ smartDelay: true, days: 14 });
    for (const other of ['--smart-delay', '--smart-depth', '--smart-next', '--smart', '--curve', '--orbit']) {
      expect(() => comparisonOptions(['--smart-delay', other])).toThrow();
      expect(() => comparisonOptions([other, '--smart-delay'])).toThrow();
    }
  });

  it('links 03 UTC to the 02 UTC close and rejects a changed page or broken quarter-hour continuation', () => {
    const bytes = readFileSync('docs/reports/bots-smart-six-hour.json');
    expect(smartDepthClose(bytes, next.close, 3)).toEqual(advance.close);
    expect(() => smartDepthClose(Buffer.concat([bytes, Buffer.from(' ')]), next.close, 3)).toThrow();
    expect(() => smartDepthClose(bytes, { ...next.close, blockHash: '0x00' }, 3)).toThrow();
    expect(() => smartDepthClose(bytes, forward.close, 3)).toThrow();
    const before = comparisonPanels('smart-timing').latest;
    const after = comparisonPanels('smart-six').latest;
    expect(before.timestamps.at(-1)).toBe(next.close.timestamp);
    expect(after.timestamps.at(-1)).toBe(advance.close.timestamp);
    for (const key of ['timestamps', 'xorReserves', 'tokenReserves'] as const)
      expect(after[key].slice(0, -1)).toEqual(before[key].slice(1));
    const { pools } = smartIntrahour(15, next.quarter, advance.quarter);
    expect(pools.get(next.close.timestamp)).toEqual(next.close.pair.map(BigInt));
    for (const [i, block] of advance.quarter.blocks.entries()) {
      expect(block.timestamp).toBe(next.close.timestamp + (i + 1) * 900_000);
      expect(block.blockTime).toBeLessThan(block.timestamp);
      expect(block.nextBlockTime).toBeGreaterThanOrEqual(block.timestamp);
      expect(pools.get(block.timestamp)).toEqual((i < 2 ? next.close : advance.close).pair.map(BigInt));
    }
    expect(smartIntrahour(15, next.quarter).pools.has(advance.close.timestamp)).toBe(false);
    expect(() => smartIntrahour(15, advance.quarter)).toThrow();
    for (const invalid of [
      { previousBlock: forward.close.blockHash },
      { startAt: advance.quarter.startAt + 900_000 },
      { pairsSHA256: next.quarter.pairsSHA256 },
    ])
      expect(() => smartIntrahour(30, next.quarter, { ...advance.quarter, ...invalid })).toThrow();
  });

  it('pins the 04 UTC page, verifies the four new reserves and binds the finalized fee estimate', () => {
    const bytes = readFileSync('docs/reports/bots-smart-eight-hour.json');
    expect(smartDepthClose(bytes, advance.close, 4)).toEqual(fourth.close);
    expect(() => smartDepthClose(Buffer.concat([bytes, Buffer.from(' ')]), advance.close, 4)).toThrow();
    expect(() => smartDepthClose(bytes, next.close, 4)).toThrow();
    expect(() => smartDepthClose(bytes, { ...advance.close, blockHash: '0x00' }, 4)).toThrow();
    expect(fourth.fees).toMatchObject({
      amountIn: '3',
      blockNumber: 28741415,
      networkFeeXor: '0.100020612589707326',
      sellNetworkFeeXor: '0.100020612589707326',
      swapFeePercent: '0.600000000000000000',
      sellSwapFeePercent: '0.600000000000000018',
      denominator: advance.fees.denominator,
      genesisHash: advance.fees.genesisHash,
    });
    expect(fourth.fees.finalizedAt).toBeGreaterThan(fourth.close.timestamp);
    expect(fourth.finalizedHeight).toBeGreaterThan(fourth.close.blockHeight);
    const { pools } = smartIntrahour(15, next.quarter, advance.quarter, fourth.quarter);
    expect(fourth.quarter.blocks).toHaveLength(4);
    for (const [i, block] of fourth.quarter.blocks.entries()) {
      expect(block.timestamp).toBe(advance.close.timestamp + (i + 1) * 900_000);
      expect(block.blockTime).toBeLessThan(block.timestamp);
      expect(block.nextBlockTime).toBeGreaterThanOrEqual(block.timestamp);
      expect(pools.get(block.timestamp)).toEqual(advance.close.pair.map(BigInt));
    }
    expect(smartIntrahour(15, next.quarter, advance.quarter).pools.has(fourth.close.timestamp)).toBe(false);
    expect(() => smartIntrahour(15, next.quarter, fourth.quarter)).toThrow();
    expect(() => smartIntrahour(45, next.quarter, advance.quarter, { ...fourth.quarter, pairsSHA256: '' })).toThrow();
  });

  it.each([
    {
      hour: 5,
      source: 'smart-nine',
      baseline: 'smart-eight',
      panel: 'smart-nine-forward',
      prior: fourth,
      fixture: fifth,
      load: smartNineForwardObservation,
      feeBlock: 28741784,
      extensions: [next.quarter, advance.quarter, fourth.quarter],
      archiveDigest: '25d05b7f47d0abaf9515522def12d050fc77bd1fa8082a8204eb41224aaedc2d',
    },
    {
      hour: 6,
      source: 'smart-ten',
      baseline: 'smart-nine-forward',
      panel: 'smart-ten-forward',
      prior: fifth,
      fixture: sixth,
      load: smartTenForwardObservation,
      feeBlock: 28742433,
      extensions: [next.quarter, advance.quarter, fourth.quarter, fifth.quarter],
      archiveDigest: '1ba7f87ccb94ca2015d4014a94878c794e77d23719b10ec8b216488e98d95c1a',
    },
  ] as const)(
    'pins the $hour UTC observation, 1,007 hours of overlap, fees and quarter-hour reserves',
    ({ hour, source, baseline, panel, prior, fixture, load, feeBlock, extensions, archiveDigest }) => {
      const bytes = readFileSync(`docs/reports/bots-${source}-hour.json`);
      expect(smartDepthClose(bytes, prior.close, hour)).toEqual(fixture.close);
      expect(() => smartDepthClose(Buffer.concat([bytes, Buffer.from(' ')]), prior.close, hour)).toThrow();
      expect(() => smartDepthClose(bytes, advance.close, hour)).toThrow();
      expect(() => smartDepthClose(bytes, { ...prior.close, blockHash: '0x00' }, hour)).toThrow();
      const before = comparisonPanels(baseline).latest;
      const after = comparisonPanels(panel).latest;
      expect(before.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, hour - 1));
      expect(after.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, hour));
      expect(after.timestamps).toHaveLength(1008);
      for (const key of ['timestamps', 'xorReserves', 'tokenReserves'] as const)
        expect(after[key].slice(0, -1)).toEqual(before[key].slice(1));
      const pairs = after.timestamps.map((at, i) => [at, String(after.xorReserves[i]), String(after.tokenReserves[i])]);
      expect(createHash('sha256').update(JSON.stringify(pairs)).digest('hex')).toBe(archiveDigest);
      expect(load()).toEqual(fixture);
      const { close, fees, quarter } = fixture;
      expect(fees).toMatchObject({
        amountIn: '3',
        blockNumber: feeBlock,
        networkFeeXor: '0.100020612589707326',
        sellNetworkFeeXor: '0.100020612589707326',
        swapFeePercent: '0.600000000000000000',
        sellSwapFeePercent: '0.600000000000000018',
        denominator: prior.fees.denominator,
        genesisHash: prior.fees.genesisHash,
      });
      expect(fees.finalizedAt).toBeGreaterThan(close.timestamp);
      expect(fixture.finalizedHeight).toBeGreaterThan(close.blockHeight);
      expect(smartIntrahour(15, ...extensions).pools.has(close.timestamp)).toBe(false);
      const { pools } = smartIntrahour(15, ...extensions, quarter);
      expect(quarter.blocks).toHaveLength(4);
      for (const [i, block] of quarter.blocks.entries()) {
        expect(block.timestamp).toBe(prior.close.timestamp + (i + 1) * 900_000);
        expect(block.blockTime).toBeLessThan(block.timestamp);
        expect(block.nextBlockTime).toBeGreaterThanOrEqual(block.timestamp);
        expect(block.blockHeight).toBeGreaterThan((quarter.blocks[i - 1] ?? prior.close).blockHeight);
        expect(pools.get(block.timestamp)).toEqual(prior.close.pair.map(BigInt));
      }
      expect(pools.get(close.timestamp)).toEqual(close.pair.map(BigInt));
      expect(() => smartIntrahour(15, ...extensions.slice(0, -1), quarter)).toThrow();
      expect(() => smartIntrahour(30, ...extensions, { ...quarter, pairsSHA256: '' })).toThrow();
    }
  );

  it('uses all 15 rolling 14-day windows and runs both durations at each of the last three closes', () => {
    const rows = [...timingStudy({ smartSix: true })];
    expect(rows).toHaveLength(1200);
    const ordinary = rows.filter((r) => r.depth === 100n && r.slip === 50n && r.days === 14);
    expect(new Set(ordinary.map((r) => r.endUtc)).size).toBe(15);
    expect(ordinary).toHaveLength(150);
    for (const { close } of [forward, next, advance]) {
      const end = new Date(close.timestamp).toISOString();
      for (const days of [7, 14]) {
        const sample = rows.filter((r) => r.endUtc === end && r.days === days);
        expect(sample).toHaveLength(160);
        for (const policy of ['smart-v5', 'smart-v6']) {
          const paired = sample.filter((r) => r.policy === policy);
          expect(paired.filter((r) => r.depth === 100n && r.slip === 50n).map((r) => r.minutes)).toEqual([
            15, 30, 45, 60, 120,
          ]);
          expect(paired.filter((r) => r.depth === 14n)).toHaveLength(5);
        }
      }
    }
  }, 60000);

  it('counts both sides and all fees, retains unsold inventory and checks five execution delays', () => {
    const all = [...timingStudy()];
    expect(all).toHaveLength(880);
    const normal = all.filter((r) => r.depth === 100n && r.days === 14 && r.slip === 50n);
    expect(new Set(normal.map((r) => r.endUtc)).size).toBe(14);
    expect(normal).toHaveLength(140);
    for (const policy of ['smart-v4', 'smart-v5']) {
      const samples = normal.filter((r) => r.policy === policy);
      expect(samples.reduce((total, r) => total + r.swaps, 0)).toBe(policy === 'smart-v4' ? 612 : 866);
      expect(samples.every((r) => r.heldDai === '0' && r.losses === 0)).toBe(true);
    }
    const recent = all.filter(
      (r) => r.endUtc === new Date(next.close.timestamp).toISOString() && r.days === 14 && r.slip === 50n
    );
    const hour = recent.filter((r) => r.depth === 100n && r.minutes === 60);
    expect(hour[0]).toMatchObject({
      policy: 'smart-v4',
      swaps: 8,
      trips: 4,
      netCashXor: '1.786095566132501363',
      maxDDPct: '4.04',
    });
    expect(hour[1]).toMatchObject({
      policy: 'smart-v5',
      swaps: 14,
      trips: 7,
      netCashXor: '2.049518130389865405',
      maxDDPct: '3.56',
      networkFeesXor: '1.400288576255902564',
      poolFeesXor: '0.245612245693394641',
    });
    const v5 = recent.filter((r) => r.policy === 'smart-v5');
    expect(v5.filter((r) => r.depth === 100n).map((r) => [r.minutes, r.swaps])).toEqual([
      [15, 14],
      [30, 12],
      [45, 10],
      [60, 14],
      [120, 14],
    ]);
    expect(v5.filter((r) => r.depth >= 15n && r.depth <= 25n)).toHaveLength(55);
    for (const r of v5) {
      expect(Number(r.maxImpactPct)).toBeLessThanOrEqual(5);
      if (r.depth === 14n) {
        expect(r.heldDai).not.toBe('0');
        expect(r.netCashXor).toMatch(/^-/);
        expect(r.trips).toBe(0);
      } else {
        expect(r.heldDai).toBe('0');
        expect(r.netCashXor).not.toMatch(/^-/);
        expect(r.losses).toBe(0);
      }
    }
  }, 60000);
});

// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { QuantFill, QuantMarket, QuantReplay } from '@/features/bot-trading/quant-loop';
import {
  Comparison,
  comparisonOptions,
  comparisonPanels,
  compareHistory,
  guardedClose,
  reviewLimit,
  smartNextCloses,
  smartDepthClose,
} from '../../../../scripts/bots/super-smart-compare';
import smartHour from '../../../fixtures/bot-trading/xorDaiSmart20261215.json';
import smartRiskHours from '../../../fixtures/bot-trading/xorDaiSmart20261216.json';
import { capturedMarket, smartMarket, smartRiskMarket } from '../../features/bot-trading/quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const E = 10n ** 18n;
const panels = comparisonPanels();
const tail = (m: QuantMarket, length: number, end = m.timestamps.length): QuantMarket => ({
  ...m,
  xorReserves: m.xorReserves.slice(end - length, end),
  tokenReserves: m.tokenReserves.slice(end - length, end),
  timestamps: m.timestamps.slice(end - length, end),
  closeUnits: m.closeUnits.slice(end - length, end),
  closes: m.closes.slice(end - length, end),
});

describe('offline Super Smart product comparison', () => {
  it('reproduces the two distinct panels and only extends the separate terminal case', () => {
    const { older, recent, latest } = panels;
    expect(older.timestamps).toHaveLength(29 * 168);
    expect(older.timestamps.at(-1)).toBe(Date.UTC(2026, 8, 20));
    expect(recent).toEqual(capturedMarket());
    expect(latest).toEqual(capturedMarket('pulse'));
    expect(latest.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 12));
  });
  it('checks the exact Guarded warmup page and extends only the latest panel by one closed hour', () => {
    const bytes = readFileSync('docs/reports/bots-xor-dai-super-smart-guarded-hour.json');
    const at = Date.UTC(2026, 11, 15, 12);
    expect(guardedClose(bytes, at)).toMatchObject({ blockHeight: 28734214, timestamp: at + 3600000 });
    expect(() => guardedClose(Buffer.concat([bytes, Buffer.from(' ')]), at)).toThrow('Unexpected Guarded');
    expect(() => guardedClose(bytes, at - 3600000)).toThrow();
    const { older, recent, latest } = comparisonPanels(true);
    expect(older).toEqual(panels.older);
    expect(recent).toEqual(panels.recent);
    expect(latest.timestamps).toEqual([...panels.latest.timestamps.slice(1), at + 3600000]);
    expect(latest.xorReserves).toEqual([...panels.latest.xorReserves.slice(1), 112428130253391729072n]);
    expect(latest.tokenReserves).toEqual([...panels.latest.tokenReserves.slice(1), 463772224092804734428n]);
  });
  it('accepts explicit comparison partitions and rejects conflicting, duplicate or unsupported arguments', () => {
    expect(comparisonOptions([])).toEqual({});
    expect(comparisonOptions(['--days=14', '--quick', '--curve', '--cost=higher'])).toEqual({
      curve: true,
      quick: true,
      cost: 'higher',
      days: 14,
    });
    expect(comparisonOptions(['--cost=ordinary', '--days=7'])).toEqual({ cost: 'ordinary', days: 7 });
    expect(comparisonOptions(['--orbit', '--days=7'])).toEqual({ orbit: true, days: 7 });
    expect(comparisonOptions(['--smart-next', '--days=14'])).toEqual({ smartNext: true, days: 14 });
    expect(() => [...compareHistory(true, panels, { curve: true, orbit: true })]).toThrow('single comparison');
    expect(() => [...compareHistory(true, panels, { smart: true, smartNext: true })]).toThrow('single comparison');
    for (const args of [
      ['--smart-depth', '--smart-next'],
      ['--smart-depth', '--smart-depth'],
      ['--smart', '--smart-depth'],
      ['--smart-next', '--smart-next'],
      ['--smart-next', '--smart'],
      ['--smart', '--smart-next'],
      ['--orbit', '--smart-next'],
      ['--smart-next', '--curve'],
      ['--smart', '--smart'],
      ['--orbit', '--smart'],
      ['--smart', '--curve'],
      ['--curve', '--curve'],
      ['--orbit', '--orbit'],
      ['--curve', '--orbit'],
      ['--orbit', '--curve'],
      ['--days=7', '--days=14'],
      ['--cost=ordinary', '--cost=higher'],
      ['--cost=low'],
      ['--days=28'],
      ['--unknown'],
    ])
      expect(() => comparisonOptions(args)).toThrow();
  });
  it.each([
    { flag: '--smart-six', option: 'smartSix', hour: 3, policies: ['smart-v5', 'smart-v6'] },
    { flag: '--smart-seven', option: 'smartSeven', hour: 3, policies: ['smart-v6', 'smart-v7'] },
    { flag: '--smart-eight', option: 'smartEight', hour: 4, policies: ['smart-v7', 'smart-v8'] },
    { flag: '--smart-nine', option: 'smartNine', hour: 4, policies: ['smart-v8', 'smart-v9'] },
    { flag: '--smart-ten', option: 'smartTen', hour: 5, policies: ['smart-v9', 'smart-v10'] },
  ])('selects only the $flag pair for the $hour UTC study', ({ flag, option, hour, policies }) => {
    const { quick, ...options } = comparisonOptions([flag, '--quick', '--days=7', '--cost=ordinary']);
    expect(quick).toBe(true);
    expect(options).toEqual({ [option]: true, cost: 'ordinary', days: 7 });
    for (const other of [
      '--smart-ten',
      '--smart-nine',
      '--smart-eight',
      '--smart-seven',
      '--smart-six',
      '--smart-delay',
      '--smart-depth',
      '--smart-next',
      '--smart',
      '--orbit',
      '--curve',
    ]) {
      expect(() => comparisonOptions([flag, other])).toThrow();
      expect(() => comparisonOptions([other, flag])).toThrow();
    }
    const { older, recent, latest } = comparisonPanels(
      hour === 5 ? 'smart-nine-forward' : hour === 4 ? 'smart-eight' : 'smart-six'
    );
    expect(older.timestamps).toEqual(panels.older.timestamps);
    expect(recent.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, hour));
    expect(recent).toBe(latest);
    const sample = { older: tail(older, 168), recent: tail(recent, 336), latest };
    expect(() => [...compareHistory(quick, sample, { ...options, smartDelay: true })]).toThrow('single comparison');
    expect(() => compareHistory(quick, sample, { smartSix: true, smartSeven: true }).next()).toThrow(
      'single comparison'
    );
    const rows = [...compareHistory(quick, sample, options)];
    const extra = rows.filter(({ scenario }) => scenario === 'quote5Exit14');
    if (option === 'smartTen') {
      expect(extra.map(({ policy }) => policy)).toEqual(policies);
      expect(extra.map(({ sessions }) => sessions)).toEqual(
        rows.filter(({ scenario }) => scenario === 'quote5').map(({ sessions }) => sessions)
      );
    } else expect(extra).toHaveLength(0);
    for (const scenario of [
      'wide',
      'latest',
      'quote5',
      'quote5Own',
      'quote5Lag2',
      'quote5Exit20lag2',
      'quote5BetterFill',
    ]) {
      const pair = rows.filter((row) => row.scenario === scenario);
      expect(pair.map((row) => row.policy)).toEqual(policies);
      expect(pair[1].sessions).toBe(pair[0].sessions);
      expect(pair[0]).toMatchObject({ cost: 'ordinary', days: 7, higherCash: 0, lowerCash: 0 });
      expect(pair[1]).toHaveProperty('higherCash');
    }
  });
  it('reproduces the exact fresh 1,008-hour Pi archive for 04 UTC while preserving the previous 1,007 hours', () => {
    const before = comparisonPanels('smart-six').latest;
    const after = comparisonPanels('smart-eight').latest;
    expect(before.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, 3));
    expect(after.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, 4));
    expect(after.timestamps).toHaveLength(1008);
    for (const key of ['timestamps', 'xorReserves', 'tokenReserves'] as const)
      expect(after[key].slice(0, -1)).toEqual(before[key].slice(1));
    const pairs = after.timestamps.map((at, i) => [at, String(after.xorReserves[i]), String(after.tokenReserves[i])]);
    expect(createHash('sha256').update(JSON.stringify(pairs)).digest('hex')).toBe(
      '23cfd2a6bb6fe3a18f6d037fe57e45ca041610277eca1470950c9a9ac6976e1e'
    );
  });
  it('authenticates all nine new closes and preserves the 999-hour overlap with the 15 UTC panel', () => {
    const bytes = readFileSync('docs/reports/bots-smart-2026-12-16-hourly.json');
    expect(smartNextCloses(bytes, smartHour)).toEqual(smartRiskHours.rows);
    expect(() => smartNextCloses(Buffer.concat([bytes, Buffer.from(' ')]), smartHour)).toThrow('Unexpected Smart');
    expect(() => smartNextCloses(bytes, { ...smartHour, blockHash: smartHour.previousBlock })).toThrow();
    expect(() => smartNextCloses(bytes, { ...smartHour, timestamp: smartHour.timestamp - 3600000 })).toThrow();
    const { older, recent, latest } = comparisonPanels('smart-next');
    expect(older).toEqual(panels.older);
    expect(recent).toEqual(smartRiskMarket());
    expect(latest).toEqual(recent);
    expect(recent.timestamps).toHaveLength(1008);
    expect(recent.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16));
    const previous = comparisonPanels('smart').recent;
    expect(previous.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 15));
    for (const field of ['timestamps', 'xorReserves', 'tokenReserves'] as const)
      expect(recent[field].slice(0, 999)).toEqual(previous[field].slice(9));
    // Independent digest of the 1,008 exact rows in the fresh six-week Pi capture.
    const pairs = recent.timestamps.map((at, i) => [
      at,
      String(recent.xorReserves[i]),
      String(recent.tokenReserves[i]),
    ]);
    expect(createHash('sha256').update(JSON.stringify(pairs)).digest('hex')).toBe(
      '5c749546c5033458bc23696b5f285896adcdc38573a8e780ce127fe168750821'
    );
  });
  it('reviews both paired quotes from the initial state and rounds the prior upward with one point of headroom', () => {
    const market = tail(panels.latest, 2);
    const review = (impact: string) => reviewLimit(market, 0, impact, 3n * E);
    expect(review('0')).toBe(4n);
    expect(review('4.01')).toBe(6n);
    expect(review('19.01')).toBe(20n);
    market.xorReserves[1] = E;
    expect(review('0')).toBe(4n);
    market.xorReserves[0] = E;
    expect(review('0')).toBeNull();
  });
  it('distinguishes one failed entry seen twice from two losing sales and excludes unsold inventory from cash', () => {
    const totals = new Comparison();
    const buy: QuantFill = {
      timestamp: 3600000,
      side: 'buy',
      input: '2',
      output: '7',
      fee: '0.1',
      swapFeeXor: '0.012',
      price: '0.25',
      impactPercent: '1',
      pnlPercent: '0',
    };
    const sell: QuantFill = {
      ...buy,
      timestamp: 7200000,
      side: 'sell',
      input: '7',
      output: '2.1',
      roundTripNetXor: '-0.1',
    };
    const r: QuantReplay = {
      trades: 2,
      fills: [buy, sell],
      drawdownPercent: '4.2',
      maxImpactPercent: '1',
      returnPercent: '-1',
      equity: [{ timestamp: 7200000, value: '9.9' }],
    };
    totals.add(r);
    totals.add(r);
    totals.add({ ...r, trades: 1, fills: [buy], xorBalance: '7.9', drawdownPercent: '7' });
    totals.add({ ...r, trades: 0, fills: [], drawdownPercent: '0', equity: [{ timestamp: 7200000, value: '10' }] });
    expect(totals.totals()).toEqual({
      sessions: 4,
      meanCashChangeXor: '-0.575',
      sumCashChangeXor: '-2.3',
      meanDDPct: '3.85',
      maxDDPct: '7',
      unsold: 1,
      idle: 1,
      cashLosses: 3,
      trips: 2,
      losingTrips: 2,
      distinctLosingBuyHours: 1,
      feesXor: '0.5',
      poolFeesXor: '0.06',
    });
  });
  it('charges both sales but counts a split first position as one trip only after the final remainder', () => {
    const buy: QuantFill = {
      timestamp: 3600000,
      side: 'buy',
      input: '2',
      output: '7.000000000000000001',
      fee: '0.1',
      swapFeeXor: '0.012',
      price: '0.25',
      impactPercent: '1',
      pnlPercent: '0',
    };
    const partial: QuantFill = {
      ...buy,
      timestamp: 7200000,
      side: 'sell',
      partial: true,
      input: '3.5',
      output: '1',
      swapFeeXor: '0.006',
    };
    const remainder: QuantFill = {
      ...buy,
      timestamp: 10800000,
      side: 'sell',
      input: '3.500000000000000001',
      output: '1.25',
      roundTripNetXor: '-0.05',
      swapFeeXor: '0.007',
    };
    const settled: QuantReplay = {
      trades: 3,
      fills: [buy, partial, remainder],
      drawdownPercent: '4.2',
      maxImpactPercent: '1',
      returnPercent: '-0.5',
      equity: [{ timestamp: remainder.timestamp, value: '9.95' }],
    };
    const open = { ...settled, trades: 2, fills: [buy, partial], xorBalance: '8.8' };
    const pending = new Comparison();
    pending.add(open, settled);
    expect(pending.totals(true)).toMatchObject({
      trips: 0,
      losingTrips: 0,
      fewerTrips: 1,
      unsold: 1,
      sumCashChangeXor: '-1.2',
      feesXor: '0.2',
      poolFeesXor: '0.018',
    });
    const complete = new Comparison();
    complete.add(settled, open);
    expect(complete.totals(true)).toMatchObject({
      trips: 1,
      losingTrips: 1,
      distinctLosingBuyHours: 1,
      moreTrips: 1,
      unsold: 0,
      sumCashChangeXor: '-0.05',
      feesXor: '0.3',
      poolFeesXor: '0.025',
    });
    for (const invalid of [{ roundTripNetXor: '0.05' }, { input: '3.5' }])
      expect(() => new Comparison().add({ ...settled, fills: [buy, partial, { ...remainder, ...invalid }] })).toThrow();
    const pieces = [
      { ...partial, input: '2', output: '0.55' },
      { ...partial, timestamp: 10800000, input: '1.5', output: '0.55' },
    ];
    const closed = { ...settled, trades: 4, fills: [buy, ...pieces, { ...remainder, timestamp: 14400000 }] };
    const three = new Comparison();
    three.add(closed);
    expect(three.totals(true)).toMatchObject({ trips: 1, losingTrips: 1, feesXor: '0.4', unsold: 0 });
    const blocked = new Comparison();
    blocked.add({ ...open, trades: 3, fills: [buy, ...pieces], xorBalance: '8.8' });
    expect(blocked.totals(true)).toMatchObject({ trips: 0, feesXor: '0.3', unsold: 1 });
    for (const fills of [
      [buy, ...pieces, { ...partial, input: '0.1' }],
      [buy, ...pieces, buy],
      [buy, ...pieces, { ...remainder, roundTripNetXor: '0' }],
    ])
      expect(() => new Comparison().add({ ...closed, fills, xorBalance: '9.95' })).toThrow();
    expect(() => new Comparison().add({ ...open, xorBalance: undefined })).toThrow();
  });
  it('matches start counts, shocks and both cost schedules without traversing the September gap', () => {
    const rows = [
      ...compareHistory(true, {
        older: tail(panels.older, 672),
        recent: tail(panels.recent, 504),
        latest: panels.latest,
      }),
    ];
    expect(rows).toHaveLength(64);
    for (const row of rows) {
      const n =
        row.scenario === 'latest'
          ? 1
          : row.scenario === 'fixed'
            ? row.days === 7
              ? 7
              : 3
            : row.scenario === 'wide'
              ? row.days === 7
                ? 37
                : 23
              : row.days === 7
                ? 23
                : 1;
      expect(row.sessions).toBe(n);
    }
    expect(
      rows.find(
        (r) => r.cost === 'ordinary' && r.days === 14 && r.policy === 'super-smart-pulse' && r.scenario === 'latest'
      )
    ).toMatchObject({
      sumCashChangeXor: '1.942729055051163562',
      trips: 6,
      unsold: 0,
      losingTrips: 0,
      feesXor: '1.200247351076487912',
    });
    expect(
      rows.find(
        (r) => r.cost === 'ordinary' && r.days === 14 && r.policy === 'super-smart-guarded' && r.scenario === 'latest'
      )
    ).toMatchObject({
      sumCashChangeXor: '1.954623619424588511',
      trips: 6,
      unsold: 0,
      losingTrips: 0,
      maxDDPct: '3.47',
      feesXor: '1.200247351076487912',
      poolFeesXor: '0.217367770402519494',
    });
  }, 180_000);
  it('compares Smart revisions with directional fees on the same six weeks through 15 UTC', () => {
    expect(comparisonOptions(['--smart', '--days=14'])).toEqual({ smart: true, days: 14 });
    const { older, recent, latest } = comparisonPanels('smart');
    expect(older).toEqual(panels.older);
    expect(recent).toEqual(smartMarket());
    expect(latest).toEqual(recent);
    const rows = [
      ...compareHistory(true, { older: tail(older, 672), recent, latest }, { smart: true, days: 14, cost: 'ordinary' }),
    ];
    expect(rows.find((r) => r.scenario === 'own')!.sessions).toBeGreaterThan(10);
    expect(rows.filter((r) => r.scenario === 'latest')).toMatchObject([
      {
        policy: 'super-smart-orbit',
        sessions: 1,
        trips: 5,
        meanCashChangeXor: '1.837846924385824839',
        maxDDPct: '3.92',
      },
      {
        policy: 'smart-v2',
        sessions: 1,
        trips: 6,
        meanCashChangeXor: '1.986144803567002131',
        higherCash: 1,
        lowerCash: 0,
        higherDD: 0,
        lowerDD: 1,
        moreTrips: 1,
        fewerTrips: 0,
        maxDDPct: '3.46',
        losingTrips: 0,
        unsold: 0,
      },
    ]);
  }, 180_000);
  it('rebases both Smart policies on the verified 01 UTC close and identical fill and depth scenarios', () => {
    const last = smartRiskHours.rows.at(-1)!;
    const bytes = readFileSync('docs/reports/bots-smart-depth-hour.json');
    expect(() => smartDepthClose(Buffer.concat([bytes, Buffer.from(' ')]), last)).toThrow(
      'Unexpected Smart depth page'
    );
    expect(() => smartDepthClose(bytes, { ...last, blockHash: '' })).toThrow();
    const next = smartDepthClose(bytes, last);
    const { older, recent, latest } = comparisonPanels('smart-depth');
    expect(latest.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, 1));
    expect(latest.timestamps).toHaveLength(1008);
    expect(latest.xorReserves.at(-1)).toBe(BigInt(next.pair[0]));
    expect(latest.tokenReserves.at(-1)).toBe(BigInt(next.pair[1]));
    expect(latest.timestamps.slice(0, -1)).toEqual(comparisonPanels('smart-next').latest.timestamps.slice(1));
    const { quick, ...options } = comparisonOptions(['--smart-depth', '--quick', '--days=14', '--cost=ordinary']);
    expect(options.smartDepth).toBe(true);
    const sample = { older: tail(older, 336), recent: tail(recent, 672), latest };
    const rows = [...compareHistory(quick, sample, options)];
    for (const scenario of [
      'exit20',
      'exit20lag2',
      'exit15',
      'betterFill',
      'reviewed',
      'quote5',
      'quote5Exit20',
      'quote5Own',
      'quote5BetterFill',
    ]) {
      const pair = rows.filter((r) => r.scenario === scenario);
      expect(pair.map((r) => r.policy)).toEqual(['smart-v3', 'smart-v4']);
      expect(pair.map((r) => r.sessions)).toEqual([1, 1]);
    }
    expect(rows.filter((r) => r.scenario === 'exit20').map((r) => r.unsold)).toEqual([1, 0]);
    expect(rows.filter((r) => r.scenario === 'betterFill').map((r) => r.trips)).toEqual([6, 7]);
    const timing = [...compareHistory(quick, sample, { smartDelay: true, cost: 'ordinary', days: 14 })];
    const thin = timing.filter((r) => r.scenario === 'exit15');
    expect(thin.map(({ policy, unsold }) => [policy, unsold])).toEqual([
      ['smart-v4', 1],
      ['smart-v5', 0],
    ]);
    expect(() => [...compareHistory(quick, sample, { smartDepth: true, smartDelay: true })]).toThrow(
      'Choose a single comparison'
    );
  }, 180_000);

  it('uses the midnight sell fee on the matched Smart v2 control and Smart v3 candidate', () => {
    const { older, recent, latest } = comparisonPanels('smart-next');
    // The first two 14-day periods yield one review with an ordinary ceiling above 5%.
    const sample = { older: tail(older, 672, 672), recent: tail(recent, 336), latest };
    expect(reviewLimit(sample.older, 336, '0', 3n * E)).toBe(7n);
    expect(reviewLimit(sample.older, 336, '0', 3n * E, 5n)).toBeNull();
    const { quick, ...options } = comparisonOptions(['--smart-next', '--quick', '--days=14', '--cost=ordinary']);
    const rows = [...compareHistory(quick, sample, options)];
    expect(rows).toHaveLength(18);
    const matched = rows.filter((row) => row.scenario === 'matched5');
    const reviewed = rows.filter((row) => row.scenario === 'reviewed');
    expect(reviewed[0]).toMatchObject({ sessions: 1, sumCashChangeXor: '0.726506859305397028' });
    expect(matched[0]).toMatchObject({ sessions: 1, sumCashChangeXor: '0.371779163702596537' });
    expect(matched[1].sumCashChangeXor).toBe(reviewed[1].sumCashChangeXor);
    for (let i = 0; i < rows.length; i += 2) {
      const { policy, cost, days, schedule, scenario, sessions } = rows[i];
      expect(policy).toBe('smart-v2');
      expect(rows[i + 1]).toMatchObject({
        policy: 'smart-v3',
        cost,
        days,
        schedule,
        scenario,
        sessions,
        higherCash: expect.any(Number),
        lowerCash: expect.any(Number),
      });
    }
    expect(rows.find((r) => r.scenario === 'latest')).toMatchObject({
      policy: 'smart-v2',
      sessions: 1,
      trips: 5,
      meanCashChangeXor: '1.922159003894158578',
      maxDDPct: '3.95',
      losingTrips: 0,
      unsold: 0,
      feesXor: '1.00020612589707326',
      poolFeesXor: '0.182443356285238491',
    });
  });
  it('uses Curve as the control on the same pinned market and preserves all cohorts for Orbit', () => {
    const sample = {
      older: tail(panels.older, 672),
      recent: tail(panels.recent, 336),
      latest: comparisonPanels(true).latest,
    };
    const orbit = [...compareHistory(true, sample, { orbit: true })];
    expect(orbit).toHaveLength(64);
    for (let i = 0; i < orbit.length; i += 2) {
      const { policy, cost, days, schedule, scenario, sessions } = orbit[i];
      expect(policy).toBe('super-smart-curve');
      expect(orbit[i + 1]).toMatchObject({ policy: 'super-smart-orbit', cost, days, schedule, scenario, sessions });
    }
    const curve = [...compareHistory(true, sample, { curve: true })];
    const controls = (rows: typeof curve) =>
      rows.filter((r) => r.policy === 'super-smart-curve' && ['own', 'wide', 'fixed', 'latest'].includes(r.scenario));
    expect(controls(orbit)).toHaveLength(16);
    expect(controls(orbit)).toEqual(controls(curve));
    expect(
      orbit.find(
        (r) => r.cost === 'ordinary' && r.days === 14 && r.policy === 'super-smart-orbit' && r.scenario === 'latest'
      )
    ).toMatchObject({
      sumCashChangeXor: '1.985293152934580964',
      meanDDPct: '3.46',
      trips: 6,
      unsold: 0,
      losingTrips: 0,
      feesXor: '1.200247351076487912',
      poolFeesXor: '0.219660249242115867',
    });
  }, 180_000);
  it('reassembles Curve partitions exactly with Guarded as the control under all scenarios', () => {
    const sample = {
      older: tail(panels.older, 672),
      recent: tail(panels.recent, 336),
      latest: comparisonPanels(true).latest,
    };
    const all = [...compareHistory(true, sample, { curve: true })];
    const parts: typeof all = [];
    for (const cost of ['ordinary', 'higher'] as const)
      for (const days of [7, 14] as const) {
        const rows = [...compareHistory(true, sample, { cost, days, curve: true })];
        expect(rows).toHaveLength(16);
        expect(rows.every((r) => r.cost === cost && r.days === days)).toBe(true);
        for (const scenario of ['wide', 'fixed', 'reviewed', 'own', 'lag2', 'half', 'exit25', 'latest']) {
          const pair = rows.filter((r) => r.scenario === scenario);
          expect(pair.map((r) => r.policy)).toEqual(['super-smart-guarded', 'super-smart-curve']);
          expect(pair[0].sessions).toBe(pair[1].sessions);
        }
        parts.push(...rows);
      }
    expect(parts).toEqual(all);
    expect(
      all.find(
        (r) => r.cost === 'ordinary' && r.days === 14 && r.policy === 'super-smart-guarded' && r.scenario === 'latest'
      )
    ).toMatchObject({
      sumCashChangeXor: '1.954623619424588511',
      meanDDPct: '3.47',
      trips: 6,
      idle: 0,
      distinctLosingBuyHours: 0,
    });
    expect(
      all.find(
        (r) => r.cost === 'ordinary' && r.days === 14 && r.policy === 'super-smart-curve' && r.scenario === 'latest'
      )
    ).toMatchObject({
      sumCashChangeXor: '1.983988672530950688',
      meanDDPct: '3.46',
      trips: 6,
      unsold: 0,
      losingTrips: 0,
      feesXor: '1.200247351076487912',
      poolFeesXor: '0.219479109663069337',
    });
  }, 180_000);
});

// @vitest-environment node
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
} from '../../../../scripts/bots/super-smart-compare';
import { capturedMarket } from '../../features/bot-trading/quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const E = 10n ** 18n;
const panels = comparisonPanels();
const tail = (m: QuantMarket, length: number): QuantMarket => ({
  ...m,
  xorReserves: m.xorReserves.slice(-length),
  tokenReserves: m.tokenReserves.slice(-length),
  timestamps: m.timestamps.slice(-length),
  closeUnits: m.closeUnits.slice(-length),
  closes: m.closes.slice(-length),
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
    expect(() => [...compareHistory(true, panels, { curve: true, orbit: true })]).toThrow('single comparison');
    for (const args of [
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
  }, 30000);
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
  }, 30000);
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
  }, 30000);
});

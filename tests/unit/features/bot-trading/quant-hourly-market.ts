import { expect } from 'vitest';
import { parseQuantArchive, type QuantMarket } from '@/features/bot-trading/quant-loop';
import orbitFreeze from '../../../../docs/reports/bots-xor-dai-super-smart-orbit-forward.json';
import superHour from '../../../fixtures/bot-trading/xorDaiSuper20261215.json';
import nextSuperHour from '../../../fixtures/bot-trading/xorDaiSuperNext20261215.json';
import sizeHour from '../../../fixtures/bot-trading/xorDaiSuperSize20261215.json';
import pulseHour from '../../../fixtures/bot-trading/xorDaiSuperPulse20261215.json';
import edgeHour from '../../../fixtures/bot-trading/xorDaiSuperEdge20261215.json';
import riskHour from '../../../fixtures/bot-trading/xorDaiSuperRisk20261215.json';
import eventsHour from '../../../fixtures/bot-trading/xorDaiSuperEvents20261215.json';
import recoveryHour from '../../../fixtures/bot-trading/xorDaiRecovery20261215.json';
import reboundHours from '../../../fixtures/bot-trading/xorDaiRebound20261215.json';
import nextHour from '../../../fixtures/bot-trading/xorDaiNextHour20261215.json';
import latest from '../../../fixtures/bot-trading/xorDaiExtension20261215.json';
import captured from '../../../fixtures/bot-trading/xorDaiHourly20261214.json';

const HOUR = 3_600_000;
const WEEK = 7 * 24;

/** Expand consecutive identical reserve observations from the offline SORA v2 capture. */
export function capturedMarket(
  extended:
    | boolean
    | 'next-hour'
    | 'rebound'
    | 'recovery'
    | 'super'
    | 'super-next'
    | 'events'
    | 'size'
    | 'risk'
    | 'edge'
    | 'pulse'
    | 'orbit' = false
): QuantMarket {
  const { xor, asset, runs, genesisHash, denominator, startAt } = captured;
  const assets = [xor, asset];
  const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  const pairs = runs.flatMap(([length, x, t]) => Array.from({ length: Number(length) }, () => [x, t]));
  if (extended) {
    expect(latest.previousBlock).toBe(captured.lastBlock);
    expect(latest.startAt).toBe(captured.endAt + HOUR);
    expect(latest.endAt).toBe(captured.endAt + latest.pairs.length * HOUR);
    pairs.push(...latest.pairs);
    if (extended !== true) {
      expect(nextHour.previousBlock).toBe(latest.lastBlock);
      expect(nextHour.endAt).toBe(latest.endAt + HOUR);
      pairs.push(nextHour.pair);
      if (extended !== 'next-hour') {
        expect(reboundHours.previousBlock).toBe(nextHour.lastBlock);
        for (const [i, row] of reboundHours.rows.entries()) {
          expect(row.timestamp).toBe(nextHour.endAt + (i + 1) * HOUR);
          pairs.push(row.pair);
        }
        if (extended !== 'rebound') {
          let prior = reboundHours.rows.at(-1)!;
          const hours = {
            recovery: recoveryHour,
            super: superHour,
            'super-next': nextSuperHour,
            events: eventsHour,
            size: sizeHour,
            risk: riskHour,
            edge: edgeHour,
            pulse: pulseHour,
          };
          for (const [name, hour] of Object.entries(hours)) {
            expect(hour.previousBlock).toBe(prior.blockHash);
            expect(hour.timestamp).toBe(prior.timestamp + HOUR);
            expect(hour.blockHeight).toBeGreaterThan(prior.blockHeight);
            pairs.push(hour.pair);
            if (name === extended) break;
            prior = hour;
          }
          if (extended === 'orbit') {
            for (const hour of [...orbitFreeze.earlierInspectedHours, orbitFreeze.inspectedHour]) {
              expect(hour.timestamp).toBe(startAt + pairs.length * HOUR);
              expect(hour.denominator).toBe(denominator);
              pairs.push(Object.values(hour.pools)[0]);
            }
          }
        }
      }
    }
  }
  const rows = pairs.map((pair, i) => ({
    timestamp: startAt + i * HOUR,
    denominator,
    metadata,
    pools: { [asset.address]: pair },
  }));
  return parseQuantArchive({
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    generatedAt: startAt + (pairs.length - 1) * HOUR,
    genesisHash,
    assets,
    baseAsset: xor.address,
    rows: rows.slice(-6 * WEEK),
  }).markets[0];
}

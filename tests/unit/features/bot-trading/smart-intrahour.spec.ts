// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  parseQuantArchive,
  replayQuantCandidate,
  type QuantExecutionScenario,
} from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import quarters from '../../../fixtures/bot-trading/xorDaiQuarterHourly20261215.json';
import continuation from '../../../fixtures/bot-trading/xorDaiQuarterHourly20261216.json';
import forward from '../../../fixtures/bot-trading/xorDaiSmartForward20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const market = comparisonPanels('smart-depth').latest;
const to = market.timestamps.length;
const from = to - 336;
const start = market.timestamps[from];
const hour = 3_600_000;
const costs = { ...forward.fees, slippagePercent: '0.5' };
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v4' as const };

/** Keep the hourly signal, review limits, settled fees and reference strategy fixed. */
function replay(scenario: QuantExecutionScenario, data = market) {
  return replayQuantCandidate(data, candidate, from, to, costs, undefined, { impactLimit: 4n, ...scenario });
}

/** Hold the pool below the sale floor until exactly the last few hours of the session. */
function lateRecovery(hours: number) {
  const { xor, asset, denominator, genesisHash } = quarters;
  const assets = [xor, asset];
  const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  const rows = market.timestamps.map((timestamp, i) => {
    const source = i >= to - hours ? from + 7 : i;
    const pair =
      i >= from + 3 && i < to - hours
        ? [80n * 10n ** 18n, 650n * 10n ** 18n]
        : [market.xorReserves[source], market.tokenReserves[source]];
    return { timestamp, metadata, denominator, pools: { [asset.address]: pair.map(String) } };
  });
  return parseQuantArchive({
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    generatedAt: market.timestamps[to - 1],
    assets,
    baseAsset: xor.address,
    genesisHash,
    rows,
  }).markets[0];
}

describe('Smart execution between completed hourly signals', () => {
  it('matches all 348 captured hourly boundaries including the 40-quarter continuation', () => {
    const { pools } = smartIntrahour(15);
    expect(continuation.startAt).toBe(quarters.endAt + 900_000);
    expect(continuation.endAt - quarters.endAt).toBe(40 * 900_000);
    expect(pools.size).toBe(1349 + 40);
    const first = market.timestamps.indexOf(quarters.startAt);
    expect(to - first).toBe(348);
    for (let i = first; i < to; i++)
      expect(pools.get(market.timestamps[i])).toEqual([market.xorReserves[i], market.tokenReserves[i]]);
    expect(() => smartIntrahour(15, continuation)).toThrow();
  });

  it.each([
    [15, 4, '3.41', '11.136251062679349883'],
    [30, 6, '3.56', '11.191093375537313038'],
    [45, 8, '3.65', '11.585406811361600881'],
  ] as const)('executes after %i minutes without borrowing the next hourly state', (delay, trades, dd, end) => {
    const result = replay({ intrahour: smartIntrahour(delay) });
    expect(result.trades).toBe(trades);
    expect(result.drawdownPercent).toBe(dd);
    expect(result.equity.at(-1)?.value).toBe(end);
    expect(result.fills.every((f) => (f.timestamp - start) % hour === delay * 60_000)).toBe(true);
    expect(result.fills[0].timestamp).toBe(start + delay * 60_000);
    expect(result.fills[0].input).toBe('2.3');
    expect(result.equity.filter((e) => e.timestamp % hour).map((e) => e.timestamp)).toEqual(
      result.fills.map((f) => f.timestamp)
    );
  });

  it('marks a fresh lot before a favorable next close can hide its initial cost', () => {
    const series = smartIntrahour(15);
    const pools = new Map(series.pools);
    const at = start + 900_000;
    const [x, t] = pools.get(at)!;
    pools.set(at, [x, (105n * t) / 100n]);
    const q = replay({ intrahour: { ...series, pools } });
    expect(q.equity[1]).toMatchObject({
      timestamp: at,
      value: '9.659363044120415165',
      liquidation: { status: 'quoted' },
    });
    expect(q.equity[2]).toMatchObject({ timestamp: start + hour, value: '9.765063337249859981' });
    expect(q.drawdownPercent).toBe('3.41');
  });

  it('leaves the hourly control intact and rejects unsupported schedules or revisions', () => {
    expect(replay({}).equity.at(-1)?.value).toBe('12.049518130389865405');
    const intrahour = smartIntrahour(30);
    expect(() => replay({ intrahour, lagHours: 2 })).toThrow('bots.errors.policy');
    for (const delayMinutes of [0, 14, 29.5, 60, NaN])
      expect(() => replay({ intrahour: { ...intrahour, delayMinutes: delayMinutes as 15 } })).toThrow(
        'bots.errors.policy'
      );
    expect(() =>
      replayQuantCandidate(market, { ...candidate, quotePolicy: 'smart-v3' }, from, to, costs, undefined, { intrahour })
    ).toThrow('bots.errors.policy');
  });

  it('rejects missing quotes even for unused delays, broken hourly parity, invalid timestamps and invalid u128s', () => {
    const series = smartIntrahour(15);
    const pools = new Map(series.pools);
    const check = () => replay({ intrahour: { ...series, pools } });
    const unused = start + 30 * 60_000;
    pools.delete(unused);
    expect(check).toThrow('bots.errors.history');
    for (const pair of [
      [1n, 0n],
      [-1n, 1n],
      [1n << 128n, 1n],
      [1n, 1n << 128n],
    ] as const) {
      pools.set(unused, pair);
      expect(check).toThrow('bots.errors.history');
    }
    pools.set(unused, series.pools.get(unused)!);
    pools.set(start, [1n, 1n]);
    expect(check).toThrow('bots.errors.history');
    const timestamps = market.timestamps.slice();
    timestamps[from + 1]++;
    expect(() => replay({ intrahour: series }, { ...market, timestamps })).toThrow('bots.errors.history');
  });

  it.each([
    [25n, 3, 2],
    [20n, 5, 3],
  ] as const)('reserves a full two-hour lag between sales at %s%% depth', (exitDepthPercent, hours, sales) => {
    const scenario = { lagHours: 2 as const, exitDepthPercent };
    const late = replay(scenario, lateRecovery(hours - 1));
    expect(late.trades).toBe(1);
    expect(late.equity.find((e) => e.timestamp === market.timestamps[to - hours + 1])?.liquidation).toMatchObject({
      status: 'blocked',
      creditedXorCodec: '0',
    });
    const enough = replay(scenario, lateRecovery(hours));
    expect(enough.fills.slice(1).map((f) => f.timestamp)).toEqual(
      Array.from({ length: sales }, (_, i) => market.timestamps[to - hours + 2 * i])
    );
    expect(enough.xorBalance).toBeUndefined();
  });
});

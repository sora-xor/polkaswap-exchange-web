// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { launchReview, outcome } from '../../../../scripts/bots/super-smart-forward';

vi.unmock('@/lib/substrate/sdk/assets/consts');

it.each([
  { version: 17, before: 'smart-v16', after: 'smart-v17', size: 27, activated: 24, distinct: 3 },
  { version: 18, before: 'smart-v17', after: 'smart-v18', size: 3, activated: 1, distinct: 1 },
  { version: 19, before: 'smart-v18', after: 'smart-v19', size: 2, activated: 0, distinct: 0 },
  { version: 20, before: 'smart-v19', after: 'smart-v20', size: 2, activated: 0, distinct: 0 },
  { version: 21, before: 'smart-v20', after: 'smart-v21', size: 2, activated: 0, distinct: 0 },
  { version: 22, before: 'smart-v21', after: 'smart-v22', size: 2, activated: 0, distinct: 0 },
] as const)(
  'replays previously idle grants and counts distinct fills for $after',
  ({ version, before, after, size, activated, distinct }) => {
    const { older, recent } = comparisonPanels('smart-ten-forward');
    const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
    const strategy = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
    const [header, ...rows] = readFileSync(`docs/reports/bots-smart-v${version}-idle.csv`, 'utf8')
      .trimEnd()
      .split('\n');
    if (version >= 18) {
      const [priorHeader, ...prior] = readFileSync(`docs/reports/bots-smart-v${version - 1}-idle.csv`, 'utf8')
        .trimEnd()
        .split('\n');
      expect(header).toBe(priorHeader);
      const previousIdle = prior.filter((line) => !line.split(',')[1]).map((line) => line.split(',')[0]);
      expect(rows.map((line) => line.split(',')[0]).sort()).toEqual(previousIdle.sort());
    }
    const starts = new Set<string>();
    const pairs = new Set<string>();
    let active = 0;
    for (const line of rows) {
      const start = line.split(',')[0];
      starts.add(start);
      const at = Date.parse(start);
      const market = older.timestamps.includes(at) ? older : recent;
      const i = market.timestamps.indexOf(at);
      expect(i).toBeGreaterThanOrEqual(0);
      const run = (quotePolicy: typeof before | typeof after, exitDepthPercent = 100n) => {
        const candidate = { ...strategy, quotePolicy };
        const review = launchReview(market, candidate, rates, i + 1);
        if ('rejection' in review) throw new Error(review.rejection);
        return replayQuantCandidate(market, candidate, i, i + 336, rates, undefined, {
          production: { grantHours: 336, quoteMinute: 0 },
          impactLimit: BigInt(review.impactLimit),
          exitDepthPercent,
        });
      };
      expect(run(before)).toMatchObject({ trades: 0, failedSwaps: 0, pendingSwap: false });
      const direct = run(after);
      const stressed = outcome(run(after, 14n));
      const half = run(after, 50n);
      const halfOutcome = outcome(half);
      const [buy, sell] = direct.fills;
      if (version >= 18) {
        if (start === '2026-05-05T18:00:00.000Z') {
          expect(direct.trades).toBe(2);
          expect(BigInt(toCodec(outcome(direct).cashChangeXor, 18))).toBeGreaterThan(0n);
        } else expect(direct).toMatchObject({ trades: 0, failedSwaps: 0, pendingSwap: false });
      }
      if (buy) {
        active++;
        expect(direct.fills.map((f) => f.side)).toEqual(['buy', 'sell']);
        pairs.add([buy.timestamp, sell.timestamp].join(','));
        expect(outcome(direct)).toMatchObject({ roundTrips: 1, losingTrips: 0, heldDai: '0' });
        expect(halfOutcome).toMatchObject({ roundTrips: 1, losingTrips: 0, heldDai: '0' });
        expect(stressed.heldDai).not.toBe('0');
      }
      expect(
        [
          start,
          buy && new Date(buy.timestamp).toISOString(),
          sell && new Date(sell.timestamp).toISOString(),
          buy?.input,
          outcome(direct).cashChangeXor,
          direct.drawdownPercent,
          stressed.cashChangeXor,
          stressed.heldDai,
          halfOutcome.cashChangeXor,
          halfOutcome.heldDai,
          half.drawdownPercent,
        ].join(',')
      ).toBe(line);
    }
    expect([rows.length, starts.size, active, pairs.size]).toEqual([size, size, activated, distinct]);
  }
);

it.each([
  { hour: 13, combinations: 163649 },
  { hour: 16, combinations: 108472 },
])('bounds every whole-lot sale on the idle March 31 grant at $hour UTC', ({ hour, combinations }) => {
  const { older } = comparisonPanels('smart-ten-forward');
  const start = older.timestamps.indexOf(Date.UTC(2026, 2, 31, hour));
  const end = start + 336;
  const { xorReserves: x, tokenReserves: y } = older;
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeLessThanOrEqual(older.timestamps.length);
  const fee = 100020612589707326n;
  expect(smartTenForwardObservation().fees).toMatchObject({
    networkFeeXor: '0.100020612589707326',
    sellNetworkFeeXor: '0.100020612589707326',
    swapFeePercent: '0.600000000000000000',
    sellSwapFeePercent: '0.600000000000000018',
  });

  // For rounded-up impact i in basis points, the opening crowd check requires
  // 19 × ceil(i(10000+i)/(10000-i)) ≤ 3900. The inside ratio increases in i.
  const held = 3900n / 19n;
  expect(197n * (10000n + 197n)).toBeLessThanOrEqual(held * (10000n - 197n));
  expect(198n * (10000n + 198n)).toBeGreaterThan(held * (10000n - 198n));

  // Allow perfect timing, every opening grid size and any later closing price.
  // Ignore all buy signals, cash and shock limits, and all profit targets.
  let examined = 0;
  let blocked = 0;
  let best = -(10n ** 19n);
  let principal = 0n;
  for (let buy = start; buy < end - 24; buy++) {
    for (let step = 400n; step <= 800n; step++) {
      const order = (2n * 10n ** 18n * step) / 800n;
      const net = (order * 994n) / 1000n;
      if (10n * fee > order || 10000n * net > 197n * (x[buy] + net)) continue;
      const lot = (((net * y[buy]) / (x[buy] + net)) * 995n) / 1000n;
      for (let sell = buy + 1; sell < end; sell++) {
        if (19n * lot > y[sell]) blocked++;
        const gross = (lot * x[sell]) / (y[sell] + lot);
        const afterPool = (gross * 99399999999999999982n) / 10n ** 20n;
        const gain = (afterPool * 995n) / 1000n - order - 2n * fee;
        examined++;
        if (gain > best) {
          best = gain;
          principal = order;
        }
      }
    }
  }
  // At ordinary depth no full sale crosses 5%, so a partial sale cannot be triggered.
  expect({ examined, blocked, principal, best }).toEqual({
    examined: combinations,
    blocked: 0,
    principal: 1082500000000000000n,
    best: -21027284740345883n,
  });
});

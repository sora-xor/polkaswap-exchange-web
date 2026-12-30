// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { parseQuantArchive, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { tangentUpper } from '../../../../scripts/bots/smart-idle-bound';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import { launchReview, outcome } from '../../../../scripts/bots/super-smart-forward';
import extension13 from '../../../../docs/reports/bots-smart-v13-warmup-extension.json';
import extension12 from '../../../../docs/reports/bots-smart-v12-warmup-extension.json';
import plan from '../../../../docs/reports/bots-smart-v12-forward-manifest.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

// Versioned opening limits and the optimistic single-sale bound at the last 7-day endpoint.
const openingBounds = new Map([
  [16, { steps: 80n, floorBps: 8625n, bestNet: -1899328900630378n, upper: undefined }],
  [17, { steps: 160n, floorBps: 8650n, bestNet: -3542510777465247n, upper: undefined }],
  [18, { steps: 800n, floorBps: 8667n, bestNet: -4201652277532827n, upper: undefined }],
  [19, { steps: 800n, floorBps: 8685n, bestNet: -6848904407031549n, upper: -6519797412984135n }],
  [20, { steps: 800n, floorBps: 8710n, bestNet: -10182036071276683n, upper: -9850275627427545n }],
  [21, { steps: 1600n, floorBps: 8720n, bestNet: -11354956026681328n, upper: -11189960997702424n }],
]);

it.each([
  { version: 12, extension: extension12, policies: ['smart-v11', 'smart-v12'] as const },
  { version: 13, extension: extension13, policies: ['smart-v12', 'smart-v13'] as const },
  { version: 14, extension: extension13, policies: ['smart-v13', 'smart-v14'] as const },
  { version: 15, extension: extension13, policies: ['smart-v14', 'smart-v15'] as const },
  { version: 16, extension: extension13, policies: ['smart-v15', 'smart-v16'] as const },
  { version: 17, extension: extension13, policies: ['smart-v16', 'smart-v17'] as const },
  { version: 18, extension: extension13, policies: ['smart-v17', 'smart-v18'] as const },
  { version: 19, extension: extension13, policies: ['smart-v18', 'smart-v19'] as const },
  { version: 20, extension: extension13, policies: ['smart-v19', 'smart-v20'] as const },
  { version: 21, extension: extension13, policies: ['smart-v20', 'smart-v21'] as const },
  { version: 22, extension: extension13, policies: ['smart-v21', 'smart-v22'] as const },
])(
  'reproduces every v$version rolling endpoint before the v12 trial without reading scored closes',
  ({ version, extension, policies }) => {
    const { latest } = comparisonPanels('smart-ten-forward');
    const assets = [XOR, DAI];
    const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
    expect(extension[0].timestamp).toBe(latest.timestamps.at(-1)! + 3600000);
    expect(extension.at(-1)!.timestamp).toBeLessThan(plan.firstScoredClose);
    const {
      markets: [added],
    } = parseQuantArchive({
      kind: 'sora-pool-reserves-hourly',
      version: 1,
      baseAsset: XOR.address,
      genesisHash: plan.genesisHash,
      assets,
      generatedAt: extension.at(-1)!.timestamp,
      rows: extension.map((row) => ({ ...row, metadata })),
    });
    const strategy = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
    const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
    const lines = [
      'end,policy,hours,limit,depth,swaps,roundTrips,losingTrips,heldDai,cashChangeXor,markedChangeXor,maxDDPct',
    ];
    for (let i = 0; i <= extension.length; i++) {
      const market = {
        ...latest,
        timestamps: [...latest.timestamps, ...added.timestamps.slice(0, i)],
        closeUnits: [...latest.closeUnits, ...added.closeUnits.slice(0, i)],
        closes: Float64Array.from([...latest.closes, ...added.closes.slice(0, i)]),
        tokenReserves: [...latest.tokenReserves, ...added.tokenReserves.slice(0, i)],
        xorReserves: [...latest.xorReserves, ...added.xorReserves.slice(0, i)],
      };
      const end = market.timestamps.length;
      const bound = openingBounds.get(version);
      if (bound && i === extension.length) {
        // Diagnostic upper bound for a single full round trip. Deliberately
        // ignore all entry signals, impact vetoes and settlement timing.
        const fee = 100020612589707326n;
        expect(rates).toMatchObject({
          networkFeeXor: '0.100020612589707326',
          sellNetworkFeeXor: '0.100020612589707326',
          swapFeePercent: '0.600000000000000000',
          sellSwapFeePercent: '0.600000000000000018',
          slippagePercent: '0.5',
        });
        let best = -(10n ** 18n);
        const { steps, floorBps, bestNet } = bound;
        const capacity = (10n * 10n ** 18n * (10000n - floorBps)) / 10000n;
        for (let step = steps / 2n; step <= steps; step++) {
          const order = (2n * 10n ** 18n * step) / steps;
          if (10n * fee > order || order + fee > capacity) continue;
          const net = (order * 994n) / 1000n;
          for (let buy = end - 168; buy < end - 1; buy++) {
            const lot = (((net * market.tokenReserves[buy]) / (market.xorReserves[buy] + net)) * 995n) / 1000n;
            for (let sell = buy + 1; sell < end; sell++) {
              const gross = (lot * market.xorReserves[sell]) / (market.tokenReserves[sell] + lot);
              const output = (gross * 99399999999999999982n) / 10n ** 20n;
              const gain = (output * 995n) / 1000n - order - 2n * fee;
              if (gain > best) best = gain;
            }
          }
        }
        expect(best).toBe(bestNet);
        if (bound.upper !== undefined) {
          // Relax the grid entirely. Before flooring, a principal q buys
          // d*q / (10^6*x + 994000*q) DAI. Compose that with the sale curve
          // and bound the net gain for every integer amount in the fee and cash interval.
          const max = capacity - fee;
          const { xorReserves: x, tokenReserves: y } = market;
          let upper = -(10n ** 19n);
          let blocked = 0;
          let pairs = 0;
          for (let buy = end - 168; buy < end - 1; buy++) {
            const d = 994n * 995n * y[buy];
            const net = (max * 994n) / 1000n;
            const largestLot = (((net * y[buy]) / (x[buy] + net)) * 995n) / 1000n;
            for (let sell = buy + 1; sell < end; sell++) {
              pairs++;
              if (19n * largestLot > y[sell]) blocked++;
              const a = d * x[sell] * 99399999999999999982n * 995n;
              const b = y[sell] * x[buy] * 10n ** 29n;
              const c = (y[sell] * 994000n + d) * 10n ** 23n;
              const gain = tangentUpper(a, b, c, 10n * fee, max) - 2n * fee;
              if (gain > upper) upper = gain;
            }
          }
          // No full sale exceeds 5%, even at the cap. A split would never trigger.
          expect({ pairs, blocked, upper }).toEqual({
            pairs: 14028,
            blocked: 0,
            upper: bound.upper,
          });
          expect(best).toBeLessThanOrEqual(upper);
        }
      }
      for (const quotePolicy of policies)
        for (const hours of [168, 336]) {
          const candidate = { ...strategy, quotePolicy };
          const review = launchReview(market, candidate, rates, end - hours + 1);
          if ('rejection' in review) throw new Error(review.rejection);
          for (const depth of [100, 14]) {
            const replay = replayQuantCandidate(market, candidate, end - hours, end, rates, undefined, {
              impactLimit: BigInt(review.impactLimit),
              production: { grantHours: 336, quoteMinute: 0 },
              exitDepthPercent: BigInt(depth),
            });
            const result = outcome(replay);
            lines.push(
              [
                new Date(market.timestamps[end - 1]).toISOString(),
                quotePolicy,
                hours,
                review.impactLimit,
                depth,
                replay.trades,
                result.roundTrips,
                result.losingTrips,
                result.heldDai,
                result.cashChangeXor,
                result.markedChangeXor,
                replay.drawdownPercent,
              ].join(',')
            );
          }
        }
    }
    expect(lines.join('\n') + '\n').toBe(readFileSync(`docs/reports/bots-smart-v${version}-windows.csv`, 'utf8'));
  }
);

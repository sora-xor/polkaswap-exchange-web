/**
 * Run yarn tsx scripts/bots/smart-timing.ts for the pinned XOR/DAI execution windows.
 * The default compares v4 and v5 through 02 UTC. Add --smart-six to compare v5 and v6 through 03 UTC.
 * --smart-seven compares v6 and v7 on the same 03 UTC data. --smart-eight compares v7 and v8
 * through 04 UTC. --smart-nine compares v8 and v9 using those same 04 UTC reserves and fees.
 * --smart-nine-forward runs the same pair with the separately pinned 05 UTC endpoint only.
 * --smart-ten compares v9 and v10 through 05 UTC. --smart-ten-forward adds only the 06 UTC endpoint.
 * Both v10 modes include exit depths of 10%, 11%, 12% and 13% on the detailed grid.
 * Each forward window shares 167 or 335 closes with the corresponding baseline's last result.
 * Starting with --smart-seven, compare days=14 to days=7
 * at matching endUtc, policy, minutes, depth and slip. Both rows report the final 168 closes.
 * The fortnight carries its cash, positions and fee budget forward. The standalone week resets.
 * The shorter delays use actual intermediate reserves with the same hourly signals.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { replayQuantCandidate, prefixSums, type QuantReplay } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, studioCandidate, STUDIO_SMART_RECIPE } from '@/features/bot-trading/quant-studio';
import study from '../../tests/fixtures/bot-trading/xorDaiSmartForward20261216.json';
import quarters from '../../tests/fixtures/bot-trading/xorDaiQuarterHourly20261215.json';
import next from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import advance from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import {
  comparisonPanels,
  reviewLimit,
  smartDelay,
  smartSix,
  smartSeven,
  smartEight,
  smartNine,
  smartNineForwardObservation,
  smartTen,
  smartTenForwardObservation,
} from './super-smart-compare';
import { smartIntrahour } from './smart-intrahour';

const units = (n: string) => BigInt(toCodec(n, 18));
const amount = (v: bigint) => (v < 0n ? '-' : '') + fromCodec(String(v < 0n ? -v : v), 18);

const studies = [
  { flag: '--smart-six', key: 'smartSix', policies: smartSix, hour: 3 },
  { flag: '--smart-seven', key: 'smartSeven', policies: smartSeven, hour: 3 },
  { flag: '--smart-eight', key: 'smartEight', policies: smartEight, hour: 4 },
  { flag: '--smart-nine', key: 'smartNine', policies: smartNine, hour: 4 },
  { flag: '--smart-nine-forward', key: 'smartNineForward', policies: smartNine, hour: 5 },
  { flag: '--smart-ten', key: 'smartTen', policies: smartTen, hour: 5 },
  { flag: '--smart-ten-forward', key: 'smartTenForward', policies: smartTen, hour: 6 },
] as const;
type TimingOptions = Partial<Record<(typeof studies)[number]['key'], boolean>>;

/** Reject typos or duplicate selectors before a long run produces the wrong report. */
export function timingOptions(args: string[]): TimingOptions {
  if (!args.length) return {};
  const selected = studies.find(({ flag }) => flag === args[0]);
  if (args.length === 1 && selected) return { [selected.key]: true };
  throw new Error('Expected at most one of ' + studies.map(({ flag }) => flag).join(', '));
}

/**
 * Match fills by actual execution timestamp. A fill at the first of the last 168 closes belongs
 * to the final week. Use the last equity mark before that close, including any intrahour fill.
 * Cash flow can include the sale of carried inventory, so also report its opening balance and
 * the change in executable equity. A trip counts once, on its final sale.
 */
export function timingTotals(r: QuantReplay, last7Start?: number) {
  const capital = units('10');
  let dai = 0n,
    cash = capital,
    paid = 0n,
    pool = 0n,
    trips = 0,
    losses = 0;
  let before = { swaps: 0, trips, losses, cash, dai, paid, pool };
  for (const [index, f] of r.fills.entries()) {
    const fee = units(f.fee);
    paid += fee;
    pool += units(f.swapFeeXor!);
    cash += (f.side === 'buy' ? -units(f.input) : units(f.output)) - fee;
    dai += f.side === 'buy' ? units(f.output) : -units(f.input);
    assert(dai >= 0n);
    if (f.roundTripNetXor !== undefined) {
      assert.equal(dai, 0n);
      trips++;
      if (f.roundTripNetXor.startsWith('-')) losses++;
    }
    if (last7Start !== undefined && f.timestamp < last7Start)
      before = { swaps: index + 1, trips, losses, cash, dai, paid, pool };
  }
  assert.equal(r.fills.length, r.trades);
  assert.equal(dai > 0n, r.xorBalance !== undefined);
  const final = r.equity.at(-1)!.value;
  assert.equal(amount(cash), r.xorBalance ?? final);
  const totals = {
    swaps: r.trades,
    trips,
    losses,
    netCashXor: amount(cash - capital),
    heldDai: amount(dai),
    maxDDPct: r.drawdownPercent,
    maxImpactPct: r.maxImpactPercent,
    networkFeesXor: amount(paid),
    poolFeesXor: amount(pool),
  };
  if (last7Start === undefined) return totals;
  assert(
    r.equity.some((point) => point.timestamp === last7Start),
    'Missing final-week boundary'
  );
  const prior = r.equity.findLast((point) => point.timestamp < last7Start);
  const openingEquity = prior ? units(prior.value) : capital;
  return {
    ...totals,
    last7StartUtc: new Date(last7Start).toISOString(),
    last7StartCashXor: amount(before.cash),
    last7StartDai: amount(before.dai),
    last7StartEquityXor: amount(openingEquity),
    last7Swaps: r.trades - before.swaps,
    last7Trips: trips - before.trips,
    last7Losses: losses - before.losses,
    last7NetCashXor: amount(cash - before.cash),
    last7NetEquityXor: amount(units(final) - openingEquity),
    last7NetworkFeesXor: amount(paid - before.paid),
    last7PoolFeesXor: amount(pool - before.pool),
  };
}

/** Report execution-time sensitivity with a shared review based on the control policy. */
export function* timingStudy(options: TimingOptions = {}) {
  const selected = studies.filter(({ key }) => options[key]);
  assert(selected.length <= 1, 'Choose a single timing comparison');
  const policies = selected[0]?.policies ?? smartDelay;
  const hour = selected[0]?.hour ?? 2;
  const forward = options.smartNineForward || options.smartTenForward;
  const pairedWeeks = !!selected.length && !options.smartSix;
  const base = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
  assert.equal(base.amount, '3');
  const panels = {
    2: 'smart-timing',
    3: 'smart-six',
    4: 'smart-eight',
    5: 'smart-nine-forward',
    6: 'smart-ten-forward',
  } as const;
  const market = comparisonPanels(panels[hour]).latest;
  const extensions = [next];
  if (hour >= 3) extensions.push(advance);
  if (hour >= 4) extensions.push(fourth);
  if (hour >= 5) extensions.push(smartNineForwardObservation());
  if (hour >= 6) extensions.push(smartTenForwardObservation());
  const depths = [100n, 50n, 40n, 25n, 24n, 23n, 22n, 21n, 20n, 19n, 18n, 17n, 16n, 15n, 14n];
  if (policies === smartTen) depths.push(13n, 12n, 11n, 10n);
  const fees = { ...extensions.at(-1)!.fees, slippagePercent: '0.5' };
  const prefix = prefixSums(market);
  const end = market.timestamps.length;
  const firstDetailed = end - extensions.length;
  assert.equal(market.timestamps[firstDetailed - 1], study.close.timestamp);
  const intermediate = ([15, 30, 45] as const).map((delay) =>
    smartIntrahour(delay, ...extensions.map((item) => item.quarter))
  );
  for (const [index, { close, quarter }] of extensions.entries()) {
    assert.equal(market.timestamps[firstDetailed + index], close.timestamp);
    assert.equal(quarter.endAt, close.timestamp);
    assert.equal(quarter.lastBlock, close.blockHash);
    assert.deepEqual(intermediate[0].pools.get(close.timestamp), close.pair.map(BigInt));
  }
  const start = market.timestamps.indexOf(quarters.startAt);
  assert(start >= 0, 'Quarter-hour coverage must begin on an hourly close');
  // Baselines include all available starts. The separate forward report adds one endpoint.
  // Use one fee observation throughout. Every endpoint from 01 UTC gets the full depth grid.
  for (let to = forward ? end : start + 336; to <= end; to++) {
    const detailed = to >= firstDetailed;
    for (const days of detailed || pairedWeeks ? [7, 14] : [14]) {
      const from = to - days * 24;
      const control = replayQuantCandidate(
        market,
        { ...base, quotePolicy: policies[0] },
        from + 1 - days * 24,
        from + 1,
        fees,
        prefix
      );
      const impactLimit = reviewLimit(market, from, control.maxImpactPercent, units(base.amount), 5n);
      assert(impactLimit, 'Maximum review quote exceeded 5%');
      for (const minutes of [15, 30, 45, 60, 120] as const) {
        const intrahour = intermediate.find((series) => series.delayMinutes === minutes);
        for (const depth of detailed ? depths : [100n])
          for (const slip of depth === 100n ? [50n, 0n] : [50n]) {
            for (const policy of policies) {
              const r = replayQuantCandidate(market, { ...base, quotePolicy: policy }, from, to, fees, prefix, {
                impactLimit,
                lagHours: minutes === 120 ? 2 : 1,
                intrahour,
                exitDepthPercent: depth,
                fillSlippageBps: slip,
              });
              yield {
                endUtc: new Date(market.timestamps[to - 1]).toISOString(),
                days,
                minutes,
                depth,
                slip,
                policy,
                ...timingTotals(r, pairedWeeks ? market.timestamps[to - 168] : undefined),
              };
            }
          }
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let header = true;
  for (const row of timingStudy(timingOptions(process.argv.slice(2)))) {
    if (header) console.log(Object.keys(row).join(','));
    header = false;
    console.log(Object.values(row).join(','));
  }
}

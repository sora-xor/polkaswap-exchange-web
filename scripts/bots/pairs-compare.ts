/**
 * Offline comparison of Smart pair policies on the same documented development starts.
 * Run with yarn tsx scripts/bots/pairs-compare.ts. Add --higher-fees to raise both fees by 25%.
 * Use --five-minutes for a five-minute wait at both stages or --slow-fill for just the fill.
 * Use --slow-fill-plus-signing for an extra ten seconds including timed buys, or --six-minute-fill for 360s.
 * Add --signing-study to compare v11 through v28 with ten seconds to sign.
 * Add --cap-improvement to cap better fills at quoted output while keeping worse fills and failures.
 * Add --strict-hour to require signing by the hour even for monitored sales since v13.
 * Add --fill-gaps to include the supplemental development blocks for all policies.
 * Use --omit-height=27942373 to remove a single observation across all pairs before replay.
 * Use --omit-hour-of=27942373 to remove every observation in the same UTC hour across all pairs.
 * The minimum scenario always uses instant minimum outputs at the close.
 * Amounts in the JSON output are XOR base units.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PAIR_ACTIVE_POLICY, PAIR_SLOW_POLICY, PAIR_POLICY, type PairPolicy } from '@/features/bot-trading/pair-rule';
import {
  buildSeries,
  COSTS,
  HOUR,
  NETWORK_FEE,
  parseRows,
  preparePairReplay,
  REPLAY_WAITS,
  replayDelay,
  RULE,
  SESSION_HOURS,
  type Series,
  type Session,
} from './pairs-study';

type MarketSession = Session & { symbol: string };

/**
 * Count sale hours per market, but combine payouts from the same observation across markets.
 * Subtracting its realized gains keeps all other trades, failed fees and open positions intact.
 * Use --omit-height for a separate replay with replacement trades.
 */
export function pairResults(sessions: readonly (Session & { symbol?: string })[], networkFee = NETWORK_FEE) {
  if (!sessions.length) throw new Error('No complete sessions.');
  const values = sessions.map(({ result }) => result).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sum = values.reduce((a, b) => a + b, 0n);
  const cash = sessions.reduce((total, session) => total + session.spendable, 0n);
  const middle = Math.floor(values.length / 2);
  const total = (key: 'buys' | 'sales' | 'failures') => sessions.reduce((n, s) => n + s[key], 0);
  const transactions = total('buys') + total('sales') + total('failures');
  const distinctSales = new Set<string>();
  const payouts = new Map<number, bigint>();
  let largestSaleBlockGains = 0n;
  for (const { symbol, trades, gains } of sessions) {
    let sale = 0;
    for (const { side, hour, at } of trades) {
      if (side !== 'sell') continue;
      distinctSales.add(`${symbol}:${hour}`);
      const payout = (payouts.get(at) ?? 0n) + gains[sale++];
      payouts.set(at, payout);
      if (payout > largestSaleBlockGains) largestSaleBlockGains = payout;
    }
  }
  return {
    sessions: sessions.length,
    buys: total('buys'),
    sales: total('sales'),
    sessionsWithSale: sessions.filter((s) => s.sales > 0).length,
    // A sale can fund another purchase. Count fully exited sessions and the ones ahead after every fee.
    fullyClosed: sessions.filter((s) => s.sales > 0 && !s.open).length,
    fullyClosedInProfit: sessions.filter((s) => s.sales > 0 && !s.open && s.spendable > 0n).length,
    cashLosses: sessions.filter((s) => s.spendable < 0n).length,
    worstCashChange: String(
      sessions.reduce((low, s) => (s.spendable < low ? s.spendable : low), sessions[0].spendable)
    ),
    distinctSales: distinctSales.size,
    distinctSaleTimes: payouts.size,
    largestSaleBlockGains: String(largestSaleBlockGains),
    meanCashWithoutLargestGains: String((cash - largestSaleBlockGains) / BigInt(values.length)),
    failures: total('failures'),
    networkFees: String(BigInt(transactions) * networkFee),
    up: values.filter((x) => x > 0n).length,
    down: values.filter((x) => x < 0n).length,
    flat: values.filter((x) => x === 0n).length,
    open: sessions.filter((s) => s.open).length,
    mean: String(sum / BigInt(values.length)),
    median: String((values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2n),
    // Actual XOR balance change in the simulation, with no assumed sale or credit for unsold tokens.
    meanCashChange: String(cash / BigInt(values.length)),
    worst: String(values[0]),
    maxDrawdownBps: Math.max(...sessions.map((s) => s.drawdownBps)),
    late: sessions.reduce((n, s) => n + s.late.length, 0),
  };
}

/**
 * Compare on identical hourly closes. The later slice excludes sessions that straddle the split.
 * The withoutVAL rows recompute all metrics on the remaining runs, including idle sessions.
 */
export function comparePairs(
  markets: Record<string, Series>,
  split: number,
  higherFees = false,
  delay: keyof typeof REPLAY_WAITS = 'standard',
  signingStudy = false,
  strictHour = false,
  capImprovement = false
) {
  const fee = higherFees ? (NETWORK_FEE * 125n) / 100n : NETWORK_FEE;
  const costs = { ...COSTS, buyFee: fee, sellFee: fee };
  const scenarios = ['recorded', 'rival', 'minimum'] as const;
  const rows: Array<
    ReturnType<typeof pairResults> & {
      policy: PairPolicy;
      scenario: (typeof scenarios)[number];
      starts: string;
    }
  > = [];
  const policies: readonly PairPolicy[] = signingStudy
    ? [
        'pair-v11',
        'pair-v12',
        'pair-v13',
        'pair-v14',
        'pair-v15',
        'pair-v16',
        'pair-v17',
        'pair-v18',
        'pair-v19',
        'pair-v20',
        'pair-v21',
        'pair-v22',
        'pair-v23',
        'pair-v24',
        'pair-v25',
        'pair-v26',
        'pair-v27',
        PAIR_ACTIVE_POLICY,
      ]
    : [
        PAIR_POLICY,
        'pair-v3',
        'pair-v4',
        'pair-v5',
        'pair-v6',
        'pair-v7',
        'pair-v8',
        'pair-v9',
        'pair-v10',
        PAIR_SLOW_POLICY,
        'pair-v11',
        'pair-v12',
        'pair-v13',
        'pair-v14',
        'pair-v15',
        'pair-v16',
        'pair-v17',
        'pair-v18',
        'pair-v19',
        'pair-v20',
        'pair-v21',
        'pair-v22',
        'pair-v23',
        'pair-v24',
        'pair-v25',
        'pair-v26',
        'pair-v27',
        PAIR_ACTIVE_POLICY,
      ];
  for (const policy of policies) {
    const prepared = Object.entries(markets).map(([symbol, series]) => ({
      symbol,
      series,
      replay: preparePairReplay(series, policy),
    }));
    for (const scenario of scenarios) {
      const rule = {
        ...RULE,
        ...REPLAY_WAITS[delay],
        ...((signingStudy || strictHour) && { watchLeadMs: 10_000 }),
        strictHour,
        capImprovement,
        rivalBps: scenario === 'rival' ? 25n : 0n,
        minimumAtClose: scenario === 'minimum',
      };
      const separate: MarketSession[] = [];
      const daily: MarketSession[] = [];
      const early: MarketSession[] = [];
      const later: MarketSession[] = [];
      const separateLater: MarketSession[] = [];
      for (const { symbol, series, replay } of prepared) {
        const pair: MarketSession[] = [];
        for (let i = 168; i + SESSION_HOURS <= series.hours.length; i += 24) {
          const at = series.start + i * HOUR;
          const disjoint = (i - 168) % SESSION_HOURS === 0;
          const result = { ...replay(i, rule, costs), symbol };
          pair.push(result);
          if (disjoint) separate.push(result);
          if (at + SESSION_HOURS * HOUR <= split) early.push(result);
          if (at >= split) {
            later.push(result);
            if ((at - split) % (SESSION_HOURS * HOUR) === 0) separateLater.push(result);
          }
        }
        daily.push(...pair);
        rows.push({ policy, scenario, starts: symbol, ...pairResults(pair, fee) });
      }
      for (const [starts, runs] of Object.entries({ separate, daily, early, later, separateLater })) {
        rows.push({ policy, scenario, starts, ...pairResults(runs, fee) });
      }
      // Keep a strong result in one market from hiding unsold positions in the others.
      for (const { symbol } of prepared) {
        const runs = later.filter((session) => session.symbol === symbol);
        if (runs.length) rows.push({ policy, scenario, starts: `later-${symbol}`, ...pairResults(runs, fee) });
      }
      const subsets = { withoutVAL: daily, 'later-withoutVAL': later, 'separate-withoutVAL': separate };
      for (const [starts, sessions] of Object.entries(subsets)) {
        const runs = sessions.filter(({ symbol }) => symbol !== 'VAL');
        if (runs.length) rows.push({ policy, scenario, starts, ...pairResults(runs, fee) });
      }
    }
  }
  return capImprovement ? rows.map((row) => ({ ...row, capImprovement: row.scenario !== 'minimum' })) : rows;
}

/** Omit a recorded block or its entire UTC hour before deriving closes, quotes or fills. */
export function comparisonRows(texts: string[], args: readonly string[]) {
  const rows = parseRows(texts);
  const options = args.filter((arg) => /^--omit-(height|hour-of)(=|$)/.test(arg));
  if (!options.length) return rows;
  const match = /^--omit-(height|hour-of)=([1-9]\d*)$/.exec(options[0]);
  const height = Number(match?.[2]);
  const selected = rows.find((row) => row.height === height);
  if (options.length !== 1 || !Number.isSafeInteger(height) || !selected)
    throw new Error('Specify one recorded development block with --omit-height=<height> or --omit-hour-of=<height>.');
  if (match?.[1] === 'hour-of') {
    const hour = Math.floor(selected.timestamp / HOUR);
    return rows.filter((row) => Math.floor(row.timestamp / HOUR) !== hour);
  }
  return rows.filter((row) => row.height !== height);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = 'docs/reports/smart-pairs';
  const { files } = JSON.parse(readFileSync(`${dir}/development.json`, 'utf8')) as { files: string[] };
  const names = process.argv.includes('--fill-gaps') ? [...files, 'development-signing'] : files;
  const data = comparisonRows(
    names.map((name) => {
      if (!/^development-\w+$/.test(name)) throw new Error('Development files only.');
      return readFileSync(`${dir}/data/${name}.ndjson`, 'utf8');
    }),
    process.argv
  );
  const markets = Object.fromEntries(
    ['DAI', 'KUSD', 'VAL', 'ETH'].map((symbol) => [symbol, buildSeries(data, 'XOR/' + symbol)])
  );
  const delay = replayDelay(process.argv);
  const rows = comparePairs(
    markets,
    Date.UTC(2026, 8, 19, 1),
    process.argv.includes('--higher-fees'),
    delay,
    process.argv.includes('--signing-study'),
    process.argv.includes('--strict-hour'),
    process.argv.includes('--cap-improvement')
  );
  console.log(JSON.stringify(rows, null, 2));
}

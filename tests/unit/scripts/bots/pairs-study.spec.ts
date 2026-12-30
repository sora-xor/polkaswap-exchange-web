import { describe, expect, it } from 'vitest';
import {
  BUDGET,
  COSTS,
  HOUR,
  NETWORK_FEE,
  REPLAY_WAITS,
  RULE,
  buildSeries,
  parseRows,
  preparePairReplay,
  replayDelay,
  runSession,
  sampleAfter,
  summarize,
  type Series,
} from '../../../../scripts/bots/pairs-study';
import {
  PAIR_ACTIVE_POLICY,
  PAIR_SLOW_POLICY,
  PAIR_POLICY,
  pairPoolAt,
  pairPrice,
  type PairPool,
} from '@/features/bot-trading/pair-rule';
import { replayPair } from '@/features/bot-trading/pair-replay';
import { comparePairs, comparisonRows, pairResults } from '../../../../scripts/bots/pairs-compare';

const E18 = 10n ** 18n;
const POOL: PairPool = { xor: 120n * E18, token: 480n * E18 };
const START = Date.UTC(2026, 3, 1);
const at = (percent: number) => pairPoolAt(POOL, (pairPrice(POOL) * BigInt(percent)) / 100n);
const row = (timestamp: number, pool: PairPool | null, height = timestamp / 6_000) => ({
  height,
  hash: '0x',
  timestamp,
  denominator: '1',
  pools: { 'XOR/DAI': pool ? ([pool.xor.toString(), pool.token.toString()] as [string, string]) : null },
});
/** Hourly states plus the states one and two minutes later, which follow `later` where it is given. */
function market(hours: Record<number, number>, later: Record<number, [number, number]> = {}, length = 400): Series {
  const rows: ReturnType<typeof row>[] = [];
  for (let i = 0; i < length; i++) {
    const time = START + i * HOUR;
    const [quote, fill] = later[i] ?? [hours[i] ?? 100, hours[i] ?? 100];
    rows.push(row(time, at(hours[i] ?? 100)), row(time + 60_000, at(quote)), row(time + 120_000, at(fill)));
  }
  return buildSeries(rows, 'XOR/DAI');
}

describe('pair study data', () => {
  it('keeps both sides of the v27 recovery cutoff distinct in the prepared replay', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 106 : 94)),
      ...Array<number>(12).fill(100),
      ...Array<number>(9).fill(108),
      115,
      100,
      100,
    ];
    const series = market({ ...prices, 48: 140 }, {}, 49);
    series.hours.length = 400;
    const replay = preparePairReplay(series, 'pair-v27');
    const rule = { ...RULE, policy: 'pair-v27' as const };
    for (const hours of [60, 61, 60]) {
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, rule, COSTS, hours));
      expect(result.buys).toBe(hours === 61 ? 1 : 0);
    }
  });
  it('uses a fresh narrow quote up to the v25 two-day cutoff in prepared and direct replays', () => {
    const series = market({ 1: 91 }, {}, 48);
    series.hours.length = 400;
    const time = START + 47 * HOUR;
    series.samples.push({ ...at(90), at: time + 3000000 }, { ...at(90), at: time + 3300000 });
    const replay = preparePairReplay(series, 'pair-v25');
    const rule = { ...RULE, fillMs: 300000, watchLeadMs: 10000 };
    for (const hours of [48, 49, 48]) {
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, { ...rule, policy: 'pair-v25' }, COSTS, hours));
      expect(result.buys).toBe(hours === 49 ? 1 : 0);
    }
    expect(preparePairReplay(series, 'pair-v24')(47, rule, COSTS, 49).buys).toBe(0);
  });

  it('respects the v28 eight-day floor break deadline in direct and cached replays', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 125 : 115)),
      ...Array<number>(12).fill(115),
      ...Array<number>(6).fill(112),
      ...Array<number>(5).fill(108),
      100,
    ];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 400;
    const time = START + 47 * HOUR;
    series.samples.push({ ...at(100), at: time + 420000 });
    const replay = preparePairReplay(series, 'pair-v28');
    const rule = { ...RULE, fillMs: 300000 };
    for (const hours of [192, 193, 192]) {
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, { ...rule, policy: 'pair-v28' }, COSTS, hours));
      expect(result.buys).toBe(hours === 193 ? 1 : 0);
      if (result.buys) expect(result.trades[0].at).toBe(time + 420000);
    }
  });

  it('respects the v24 floor break deadline in direct and cached replays', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 125 : 115)),
      ...Array<number>(12).fill(115),
      ...Array<number>(6).fill(112),
      ...Array<number>(5).fill(108),
      100,
    ];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 400;
    const time = START + 47 * HOUR;
    series.samples.push({ ...at(100), at: time + 420000 });
    const replay = preparePairReplay(series, 'pair-v24');
    const rule = { ...RULE, fillMs: 300000 };
    for (const hours of [216, 217, 216]) {
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, { ...rule, policy: 'pair-v24' }, COSTS, hours));
      expect(result.buys).toBe(hours === 217 ? 1 : 0);
      if (result.buys) expect(result.trades[0].at).toBe(time + 420000);
    }
  });

  it('requires a fresh v23 rebound in prepared and direct replays and never invents it at the close', () => {
    const prices = [
      ...Array<number>(24).fill(123),
      ...Array.from({ length: 12 }, (_, i) => (i % 2 ? 144 : 130)),
      ...Array<number>(6).fill(132),
      ...Array<number>(4).fill(125),
      124,
      100,
    ];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 400;
    const time = START + 47 * HOUR;
    series.samples.push({ ...at(112), at: time + 240000 }, { ...at(112), at: time + 540000 });
    const replay = preparePairReplay(series, 'pair-v23');
    for (const minimumAtClose of [false, true]) {
      const rule = { ...RULE, fillMs: 300000, minimumAtClose };
      const result = replay(47, rule, COSTS, 200);
      expect(result).toEqual(runSession(series, 47, { ...rule, policy: 'pair-v23' }, COSTS, 200));
      expect(result.buys).toBe(minimumAtClose ? 0 : 1);
    }
  });

  it('keeps the opening day and the five-day plateau cutoff separate in the v22 cache', () => {
    const flat = (n: number, p: number) => Array<number>(n).fill(p);
    const plateau = [...flat(24, 110), ...flat(11, 115), ...flat(12, 122), 100];
    const rising = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 80 : 123)),
      ...flat(12, 102),
      ...flat(6, 105),
      108,
      109,
      110,
      110,
      115,
      100,
    ];
    for (const [prices, limit] of [
      [plateau, 120],
      [rising, 312],
    ] as const) {
      const series = market(Object.fromEntries(prices.entries()), {}, 48);
      series.hours.length = 400;
      const replay = preparePairReplay(series, 'pair-v22');
      for (const duration of [limit + 1, limit, limit + 1]) {
        const result = replay(47, RULE, COSTS, duration);
        expect(result).toEqual(runSession(series, 47, { ...RULE, policy: 'pair-v22' }, COSTS, duration));
        expect(result.buys).toBe(Number(duration > limit));
      }
    }
  });

  it('checks late first-order time separately for every start sharing a prepared market', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 155 : 125)),
      ...Array<number>(12).fill(80),
      ...Array<number>(6).fill(105),
      103,
      103,
      96,
      112,
      112,
      100,
    ];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 100;
    const t = START + 47 * HOUR;
    series.samples.push({ ...at(93), at: t + 240000 }, { ...at(93), at: t + 600000 });
    const replay = preparePairReplay(series, 'pair-v18');
    for (const duration of [36, 37, 48, 36]) {
      const result = replay(47, RULE, COSTS, duration);
      expect(result).toEqual(runSession(series, 47, { ...RULE, policy: 'pair-v18' }, COSTS, duration));
      expect(result.buys).toBe(Number(duration > 36));
    }
    expect(preparePairReplay(series, 'pair-v17')(47, RULE, COSTS, 37).buys).toBe(0);
  });

  it('caps favorable buy and sale fills separately and keeps adverse fills chargeable', () => {
    const prices = { 47: 80, 48: 140 };
    const replay = (buy: number, sell: number, capImprovement: boolean) =>
      runSession(
        market(prices, { 47: [80, buy], 48: [140, sell] }, 49),
        47,
        { ...RULE, policy: 'pair-v2', capImprovement, lastEntryHours: 0 },
        COSTS,
        2
      );
    const original = replay(80, 140, false);
    expect(original.sales).toBe(1);
    for (const [buy, sell] of [
      [75, 140],
      [80, 150],
      [75, 150],
    ]) {
      expect(replay(buy, sell, false).spendable).toBeGreaterThan(original.spendable);
      expect(replay(buy, sell, true).spendable).toBe(original.spendable);
    }
    expect(replay(100, 140, true)).toMatchObject({ buys: 0, failures: 1, spendable: -NETWORK_FEE });
  });

  it('uses the first eligible quote after the v17 confirmation and does not retry a failed fill', () => {
    const prices = [100, 100, ...Array<number>(22).fill(110), ...Array<number>(22).fill(116), 112, 100];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 247;
    const t = START + 47 * HOUR;
    series.samples.push({ ...at(150), at: t + 180_000 }, { ...at(100), at: t + 240_000 });
    const rule = { ...RULE, policy: 'pair-v17' as const };
    expect(preparePairReplay(series, 'pair-v16')(47)).toMatchObject({ buys: 1, failures: 0 });
    const delayed = preparePairReplay(series, 'pair-v17')(47);
    expect(delayed).toEqual(runSession(series, 47, rule));
    expect(delayed).toMatchObject({ buys: 0, failures: 1, spendable: -NETWORK_FEE });
    expect(preparePairReplay(series, 'pair-v17')(47, { ...RULE, quoteMs: 240_000 }).buys).toBe(0);
  });

  it('separates a v16 first-buy retry from a fresh session at the same close', () => {
    const prices = [
      ...Array<number>(24).fill(140),
      ...Array<number>(23).fill(115),
      100,
      ...Array<number>(24).fill(110),
      ...Array<number>(22).fill(130),
      92,
      100,
    ];
    const series = market(Object.fromEntries(prices.entries()), { 47: [100, 150] }, 96);
    series.hours.length = 250;
    // Preserve all hourly closes but offer only the failed order and the later rebound for execution.
    series.samples = series.samples.filter(({ at }) => at < START + 48 * HOUR || at >= START + 95 * HOUR);
    const prepared = preparePairReplay(series, 'pair-v16');
    const rule = { ...RULE, policy: 'pair-v16' as const };
    const retry = prepared(47, RULE);
    expect(retry).toEqual(runSession(series, 47, rule));
    expect(retry).toMatchObject({ failures: 1, buys: 1, trades: [{ hour: 95, side: 'buy' }] });
    expect(prepared(95, RULE)).toEqual(runSession(series, 95, rule));
    expect(prepared(95, RULE).buys).toBe(0);
    expect(prepared(47, RULE)).toEqual(retry);
  });

  it('keeps the cost of a failed first order local to that session when replaying a volatile bounce', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 80 : 170)),
      ...Array<number>(23).fill(115),
      100,
      96,
    ];
    const series = market(Object.fromEntries(prices.entries()), { 47: [100, 150] }, 49);
    series.hours.length = 248;
    const prepared = preparePairReplay(series, 'pair-v15');
    const rule = { ...RULE, policy: 'pair-v15' as const };
    const retry = prepared(47, RULE);
    expect(retry).toEqual(runSession(series, 47, rule));
    expect(retry).toMatchObject({ failures: 1, buys: 0, spendable: -NETWORK_FEE });
    expect(prepared(48, RULE)).toMatchObject({ failures: 0, buys: 1 });
    expect(prepared(47, RULE)).toEqual(retry);
  });

  it('separates the first-purchase cutoff in the prepared cache and honors stricter study cutoffs', () => {
    const prices = [...Array<number>(24).fill(140), ...Array<number>(23).fill(115), 100];
    const series = market(Object.fromEntries(prices.entries()));
    const replay = preparePairReplay(series, 'pair-v14');
    for (const hours of [24, 25, 48, 49, 24]) {
      const direct = runSession(series, 47, { ...RULE, policy: 'pair-v14' }, COSTS, hours);
      expect(replay(47, RULE, COSTS, hours)).toEqual(direct);
      expect(direct.buys).toBe(hours === 24 ? 0 : 1);
    }
    expect(replay(47, { ...RULE, lastEntryHours: 72 }, COSTS, 48).buys).toBe(0);
  });

  it('allows the minute-three retest and leaves ten seconds to sign before minute ten', () => {
    const prices = [
      ...Array.from({ length: 21 }, (_, i) => (i % 2 ? 89 : 115)),
      ...Array<number>(25).fill(110),
      114,
      100,
    ];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 47 + 140;
    const t = START + 47 * HOUR;
    const run = (age: number) => {
      const samples = [
        { ...at(96), at: t + age },
        { ...at(96), at: t + age + 300_000 },
      ];
      const rule = { ...RULE, watchLeadMs: 10_000, fillMs: 300_000 };
      return preparePairReplay({ ...series, samples }, 'pair-v14')(47, rule, COSTS, 140);
    };
    expect(run(180_000).buys).toBe(1);
    expect(run(589_999).buys).toBe(1);
    expect(run(590_000).buys).toBe(0);
  });
  it('removes the whole UTC hour of a traded block across markets, keeping the adjacent hours', () => {
    const rows = [
      row(START - 1, POOL, 8),
      row(START, POOL, 9),
      row(START + HOUR - 1, at(80), 10),
      row(START + HOUR, POOL, 11),
    ];
    const texts = rows.map((sample) => JSON.stringify(sample));
    expect(comparisonRows(texts, ['--omit-hour-of=10'])).toEqual([rows[0], rows[3]]);
    expect(() => comparisonRows(texts, ['--omit-hour-of=10', '--omit-height=8'])).toThrow('one recorded');
    expect(() => comparisonRows(texts, ['--omit-hour-of=12'])).toThrow('one recorded');
  });

  it('omits a verified observation from the entire history before deriving prices', () => {
    const rows = [row(START, POOL, 10), row(START + 6_000, at(80), 11)];
    const texts = rows.map((sample) => JSON.stringify(sample));
    expect(comparisonRows(texts, [])).toEqual(rows);
    expect(comparisonRows(texts, ['--omit-height=10'])).toEqual([rows[1]]);
    for (const args of [
      ['--omit-height'],
      ['--omit-height=12'],
      ['--omit-height=1e1'],
      ['--omit-height=10', '--omit-height=11'],
    ])
      expect(() => comparisonRows(texts, args)).toThrow('one recorded development block');
  });

  it('checks the fee floor and the three-day cutoff for a balanced discount on every replay', () => {
    const flat = (n: number, value: number) => Array<number>(n).fill(value);
    const prices = [...flat(24, 99), 89, 109, ...flat(10, 101), ...flat(6, 99), ...flat(4, 101), 102, 100];
    const series = market(Object.fromEntries(prices.entries()), {}, 48);
    series.hours.length = 147;
    const t = START + 47 * HOUR;
    series.samples = [52, 57].map((minute) => ({ ...at(94), at: t + minute * 60_000 }));
    const rule = { ...RULE, fillMs: 300_000, watchLeadMs: 10_000 };
    const replay = preparePairReplay(series, 'pair-v20');
    for (const duration of [72, 73, 72]) {
      const result = replay(47, rule, COSTS, duration);
      expect(result).toEqual(runSession(series, 47, { ...rule, policy: 'pair-v20' }, COSTS, duration));
      expect(result.buys).toBe(Number(duration > 72));
    }
    expect(replay(47, rule, { ...COSTS, buyFee: E18 / 4n, sellFee: E18 / 4n }, 73).buys).toBe(0);
    expect(preparePairReplay(series, 'pair-v19')(47, rule, COSTS, 73).buys).toBe(0);
  });

  it('waits for the first late live dip and never replaces a failed or missing fill', () => {
    const from = 47;
    const series = market(Object.fromEntries(Array.from({ length: 48 }, (_, i) => [i, i ? 111 : 101])), {}, 48);
    series.hours.length = from + 100;
    const t = START + from * HOUR;
    const q = (minute: number, percent: number) => ({ ...at(percent), at: t + minute * 60_000 });
    const replay = (samples: Series['samples']) => {
      const current = { ...series, samples };
      const direct = runSession(current, from, { ...RULE, policy: 'pair-v12' }, COSTS, 100);
      expect(preparePairReplay(current, 'pair-v12')(from, RULE, COSTS, 100)).toEqual(direct);
      expect(preparePairReplay(current, 'pair-v11')(from, RULE, COSTS, 100).buys).toBe(0);
      return direct;
    };
    expect(replay([q(48, 100), q(50, 100), q(51, 100)])).toMatchObject({ buys: 1, failures: 0, open: true });
    expect(replay([q(50, 100), q(51, 115), q(52, 100), q(53, 100)])).toMatchObject({ buys: 0, failures: 1 });
    expect(replay([q(50, 100), q(61, 100)])).toMatchObject({ buys: 0, failures: 0, late: [from] });
    expect(replay([q(59, 100), q(60, 100)]).buys).toBe(0);
    const signedDip = (lead: number, secondsLeft: number) => {
      const last = { ...q(59, 100), at: t + 59 * 60_000 - secondsLeft * 1_000 };
      return preparePairReplay({ ...series, samples: [last, q(60, 100)] }, PAIR_ACTIVE_POLICY)(
        from,
        { ...RULE, watchLeadMs: lead },
        COSTS,
        100
      );
    };
    expect(signedDip(10_000, 11).buys).toBe(1);
    expect(signedDip(10_000, 10).buys).toBe(0);
    expect(signedDip(30_000, 50).buys).toBe(0);
  });
  it('can only sell a pre-gap lot after two new closes in both prepared and direct replays', () => {
    const series = market({ 48: 78, 50: 120, 51: 120 }, {}, 52);
    series.hours.length = 248;
    series.hours[49] = undefined;
    const sample = (i: number, minute: number, price: number) => ({
      ...at(price),
      at: START + i * HOUR + minute * 60000,
    });
    series.samples = [
      sample(48, 2, 78),
      sample(48, 7, 78),
      sample(50, 1, 120),
      sample(50, 6, 120),
      sample(51, 1, 120),
      sample(51, 6, 120),
    ];
    const rule = { ...RULE, policy: 'pair-v21' as const, fillMs: 300000 };
    const direct = runSession(series, 48, rule, COSTS, 200);
    expect(direct).toMatchObject({
      buys: 1,
      sales: 1,
      open: false,
      trades: [
        { hour: 48, side: 'buy' },
        { hour: 51, side: 'sell' },
      ],
    });
    const prepared = preparePairReplay(series, 'pair-v21');
    expect(prepared(48, rule, COSTS, 200)).toEqual(direct);
    expect(prepared(50, rule, COSTS, 198).buys).toBe(0);
    expect(preparePairReplay(series, 'pair-v20')(48, rule, COSTS, 200)).toMatchObject({ sales: 0, open: true });
  });

  it('monitors only after a late buy, stops at the first proposal and never shops for a better fill', () => {
    const start = 48;
    const series = market({ 48: 78, 49: 78 }, {}, 50);
    // Keep a full entry horizon, then leave a gap after the observed sale hour.
    series.hours.length = start + 200;
    const t = START + start * HOUR;
    const sample = (offset: number, pct: number) => ({ ...at(pct), at: t + offset });
    const rule = { ...RULE, policy: 'pair-v11' as const, fillMs: 300_000 };
    const run = (samples: Series['samples'], policy: 'pair-v11' | 'pair-v10' | 'pair-v12' = 'pair-v11') =>
      runSession({ ...series, samples }, start, { ...rule, policy }, COSTS, 200);
    const quote = HOUR + 600_000;
    const buy = [sample(60_000, 78), sample(360_000, 78)];
    const sell = [sample(quote, 120), sample(quote + 300_000, 120)];
    expect(run([...buy, ...sell])).toMatchObject({ buys: 1, sales: 1, open: false });
    expect(run([...buy, ...sell], 'pair-v10')).toMatchObject({ buys: 1, sales: 0, open: true });
    const last = [...buy, sample(2 * HOUR - 6_000, 120), sample(2 * HOUR + 300_000, 120)];
    expect(run(last).sales).toBe(1);
    expect(run(last, 'pair-v12').sales).toBe(0);
    const stricter = { ...rule, watchLeadMs: 10_000 };
    const timed = { ...stricter, policy: 'pair-v13' as const };
    const rollover = [...buy, sample(2 * HOUR - 6_000, 100), sample(2 * HOUR + 300_000, 100)];
    const delayed = (options: typeof timed & { strictHour?: boolean }) =>
      runSession({ ...series, samples: rollover }, start, options, COSTS, 200);
    expect(delayed(timed)).toMatchObject({ sales: 1, open: false });
    expect(delayed({ ...timed, strictHour: true })).toMatchObject({ sales: 0, open: true });
    expect(delayed({ ...timed, watchLeadMs: 30_000 })).toMatchObject({ sales: 0, open: true });
    expect(runSession({ ...series, samples: last }, start, stricter, COSTS, 200).sales).toBe(0);
    expect(
      run([...buy, sell[0], sample(quote + 300_000, 80), sample(quote + 600_000, 125), sample(quote + 900_000, 125)])
    ).toMatchObject({ sales: 0, open: true, failures: 1 });
    expect(run([...buy, sell[0], sample(quote + 1_200_000, 125), sample(quote + 1_500_000, 125)])).toMatchObject({
      sales: 0,
      open: true,
      failures: 0,
      late: [49],
    });
    expect(run([...buy, sample(2 * HOUR - 4_999, 120), sample(2 * HOUR + 300_000, 120)])).toMatchObject({
      sales: 0,
      open: true,
      failures: 0,
      late: [],
    });
  });
  it('selects one execution delay independently of the fee scenario', () => {
    expect(replayDelay(['--higher-fees'])).toBe('standard');
    expect(replayDelay(['--slow-fill'])).toBe('slow-fill');
    expect(REPLAY_WAITS[replayDelay(['--slow-fill-plus-signing'])]).toEqual({
      quoteMs: 60_000,
      fillMs: 310_000,
      watchLeadMs: 10_000,
      buyLeadMs: 10_000,
    });
    expect(REPLAY_WAITS[replayDelay(['--six-minute-fill'])].fillMs).toBe(360_000);
    expect(() => replayDelay(['--slow-fill-plus-signing', '--slow-fill'])).toThrow('Choose either');
    expect(replayDelay(['--five-minutes', '--higher-fees'])).toBe('five-minutes');
    expect(() => replayDelay(['--five-minutes', '--slow-fill'])).toThrow('Choose either');
  });

  it('parses, orders and deduplicates saved rows', () => {
    const [a, b] = [row(START, POOL, 2), row(START - 6_000, POOL, 1)];
    expect(parseRows([JSON.stringify(a) + '\n', `${JSON.stringify(b)}\n${JSON.stringify(a)}\n`])).toEqual([b, a]);
  });

  it('refuses rows of two denominations', () => {
    const [a, b] = [row(START, POOL, 2), { ...row(START - 6_000, POOL, 1), denominator: '100' }];
    expect(() => parseRows([JSON.stringify(a), JSON.stringify(b)])).toThrow('two denominations');
  });

  it('marks an hour without a recent state as missing', () => {
    const rows = [0, 1, 4].map((hour) => row(START + hour * HOUR, POOL));
    expect(buildSeries(rows, 'XOR/DAI').hours.map(Boolean)).toEqual([true, true, false, false, true]);
    expect(buildSeries([row(START, null)], 'XOR/DAI').hours).toEqual([]);
  });

  it('finds the first state at or after a time', () => {
    const { samples } = market({}, {}, 3);
    expect(sampleAfter(samples, START + 1)!.at).toBe(START + 60_000);
    expect(sampleAfter(samples, START + 60_000)!.at).toBe(START + 60_000);
    expect(sampleAfter(samples, START + 3 * HOUR)).toBeUndefined();
  });
});

describe('pair study session', () => {
  it('keeps mature and recent positions separate when two starts reach the same sale hour', () => {
    // A non-flat lead-in makes the first quote eligible before the two sale clocks diverge.
    const series = market({ 45: 103, 47: 78, 61: 78, 144: 99 });
    // Prevent intermediate sales while preserving all hourly closes.
    series.samples = series.samples.filter(({ at }) => {
      const hour = Math.floor((at - START) / HOUR);
      return (at - START) % HOUR === 0 || [47, 61, 144, 145].includes(hour);
    });
    const replay = preparePairReplay(series, PAIR_ACTIVE_POLICY);
    for (const from of [47, 61, 47]) {
      const hours = 144 + 96 - from;
      const result = replay(from, RULE, COSTS, hours);
      expect(result).toEqual(runSession(series, from, { ...RULE, policy: PAIR_ACTIVE_POLICY }, COSTS, hours));
      expect(result.trades.map((t) => t.hour)).toEqual([from, from === 47 ? 144 : 145]);
    }
  });

  // The original v11 fixture has a 48-hour mean above 120% of the close.
  // v12 also accepts that deeper discount during the third day, down to its exit-only window.
  it.each([
    { policy: 'pair-v11', high: 145, cutoff: 72 },
    { policy: 'pair-v12', high: 135, cutoff: 72 },
    { policy: 'pair-v12', high: 145, cutoff: 48 },
  ] as const)(
    'does not share a rebound across the $cutoff-hour entry cutoff for $policy',
    ({ policy, high, cutoff }) => {
      const prices = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 125 : high)),
        ...Array(12).fill(114),
        ...Array(6).fill(105),
        96,
        96,
        96,
        90,
        95,
        100,
      ];
      const series = market(Object.fromEntries(prices.map((price, i) => [i, price])));
      const replay = preparePairReplay(series, policy);
      for (const hours of [73, 72, 73, 49, 48, 49]) {
        const result = replay(47, RULE, COSTS, hours);
        expect(result).toEqual(runSession(series, 47, { ...RULE, policy }, COSTS, hours));
        expect(result.trades.some((t) => t.hour === 47)).toBe(hours > cutoff);
      }
    }
  );

  it('checks actual quote arrival at the deadline even when the requested wait is shorter', () => {
    const series = market({ 47: 78 });
    const at = START + 47 * HOUR;
    const samples = series.samples.filter((s) => s.at > at && s.at < at + HOUR);
    samples[0].at = at + 180_000;
    samples[1].at = at + 240_000;
    const run = preparePairReplay(series, PAIR_ACTIVE_POLICY);
    expect(run(47)).toMatchObject({ buys: 0, failures: 0, spendable: 0n });
    expect(preparePairReplay(series, 'pair-v8')(47).buys).toBe(1);
    samples[0].at--;
    expect(run(47).buys).toBe(1);
    expect(run(47, { ...RULE, buyLeadMs: 10_000 }).buys).toBe(0);
    samples[0].at -= 10_000;
    expect(run(47, { ...RULE, buyLeadMs: 10_000 }).buys).toBe(1);
  });

  it('holds the first quote after a flat break under v21 while v20 still incurs the failed fill fee', () => {
    const series = market({ 530: 78 }, { 530: [78, 90] }, 864);
    const later = comparePairs({ DAI: series }, START + 528 * HOUR, true).filter(
      (r) => r.scenario === 'recorded' && r.starts === 'later-DAI'
    );
    expect(later.find((r) => r.policy === 'pair-v21')).toMatchObject({
      buys: 0,
      failures: 0,
      networkFees: '0',
      meanCashChange: '0',
    });
    expect(later.find((r) => r.policy === 'pair-v20')).toMatchObject({
      buys: 0,
      failures: 1,
      networkFees: '125026250000000000',
      meanCashChange: '-125026250000000000',
    });
  });

  it('separates a five-minute quote from an unexpected five-minute fill and charges the failed buy', () => {
    // A move before the dip keeps the quote eligible at minute one across the compared policies.
    const series = market({ 528: 103, 530: 78 }, { 530: [78, 90] }, 864);
    const at = START + 530 * HOUR;
    const samples = series.samples.filter((s) => s.at > at && s.at < at + HOUR);
    samples[1].at = at + 360_000;
    // The price jumps at minute six, then returns by minute ten.
    series.samples.push({ ...samples[0], at: at + 300_000 }, { ...samples[0], at: at + 600_000 });
    series.samples.sort((a, b) => a.at - b.at);
    for (const delay of ['five-minutes', 'slow-fill'] as const) {
      const results = comparePairs({ DAI: series }, START + 528 * HOUR, false, delay);
      const latest = results.filter((r) => r.starts === 'later-DAI' && r.scenario === 'recorded');
      const loss = { buys: 0, failures: 1, meanCashChange: String(-COSTS.buyFee) };
      expect(latest.find((r) => r.policy === PAIR_ACTIVE_POLICY)).toMatchObject(
        delay === 'slow-fill' ? loss : { buys: 0, failures: 0, meanCashChange: '0' }
      );
      const saved = latest.find((r) => r.policy === 'pair-v8');
      expect(saved).toMatchObject(delay === 'slow-fill' ? loss : { buys: 1, failures: 0 });
    }
  });

  it.each(['pair-v21', PAIR_ACTIVE_POLICY] as const)(
    '%s caches the quiet exit separately at exactly four days remaining',
    (policy) => {
      // The v22 entry needs movement before this drop to avoid the late plateau veto.
      const series = market({ 45: policy === PAIR_ACTIVE_POLICY ? 101 : 100, 47: 78, 48: 124, 49: 120, 50: 119 });
      const replay = preparePairReplay(series, policy);
      const rule = { ...RULE, policy, minimumAtClose: true } as const;
      for (const remaining of [97, 96, 97]) {
        const result = replay(47, rule, COSTS, remaining + 1);
        expect(result).toEqual(runSession(series, 47, rule, COSTS, remaining + 1));
        expect(result.trades.map((t) => t.hour)).toEqual([47, remaining > 96 ? 49 : 48]);
      }
    }
  );

  it.each([
    ['pair-v21', 100, 48],
    ['pair-v23', 101, 48],
    ['pair-v24', 99, 48],
    ['pair-v25', 99, 48],
    ['pair-v26', 99, 48],
    ['pair-v27', 99, 48],
    ['pair-v28', 99, 48],
    ['pair-v24', 101, 24],
    ['pair-v25', 101, 24],
    ['pair-v26', 101, 24],
    ['pair-v27', 101, 24],
    ['pair-v28', 101, 24],
  ] as const)('%s keeps the entry cutoff after a move from %i separate at %i hours', (policy, preceding, cutoff) => {
    // From v24, Smart permits the first order on the penultimate day after two declining closes.
    const series = market({ 45: preceding, 47: 78 });
    const replay = preparePairReplay(series, policy);
    const rule = { ...RULE, policy, minimumAtClose: true } as const;
    for (const hours of [48, 49, 24, 25, 48, 49]) {
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, rule, COSTS, hours));
      expect(result.buys).toBe(hours > cutoff ? 1 : 0);
    }
  });

  it('uses the v8 four-day boundary for a volatile sale independently of earlier cached starts', () => {
    const volatility = Object.fromEntries(Array.from({ length: 44 }, (_, i) => [i + 48, i % 2 ? 82 : 88]));
    const series = market({ ...volatility, 47: 78, 92: 86, 93: 82, 94: 100, 95: 104, 96: 104 });
    const replay = preparePairReplay(series, 'pair-v8' as const);
    const rule = { ...RULE, policy: 'pair-v8' as const, minimumAtClose: true } as const;
    for (const remaining of [97, 96, 97]) {
      const hours = 95 - 47 + remaining;
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, rule, COSTS, hours));
      expect(result.trades.map((t) => t.hour)).toEqual([47, remaining > 96 ? 96 : 95]);
    }
  });

  it('keeps the last two days eligible for a sale when caching the first downtick', () => {
    // A breakout waits, then the first downtick is eligible only in the final 48 decision hours.
    const series = market({ 47: 78, 48: 124, 49: 120, 50: 119 });
    const replay = preparePairReplay(series, 'pair-v8' as const);
    const rule = { ...RULE, policy: 'pair-v8' as const, minimumAtClose: true } as const;
    for (const remaining of [49, 48, 49]) {
      const hours = remaining + 2;
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, rule, COSTS, hours));
      expect(result.trades.map((t) => t.hour)).toEqual([47, remaining > 48 ? 50 : 49]);
    }
  });

  it.each([
    'pair-v6',
    'pair-v7',
    'pair-v8',
    'pair-v9',
    'pair-v10',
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
  ] as const)('separates opening and repeat signals and all %s time boundaries in the prepared replay', (policy) => {
    const series = market({ 55: 140, 56: 120, 58: 140, 59: 140, 127: 140, 128: 120, 130: 140, 131: 140 });
    const replay = preparePairReplay(series, policy);
    const rule = { ...RULE, policy, minimumAtClose: true };
    for (const start of [57, 129]) {
      for (const remaining of [217, 216, 169, 168, 145, 144, 97, 96]) {
        const hours = 129 - start + remaining;
        const result = replay(start, rule, COSTS, hours);
        expect(result).toEqual(runSession(series, start, rule, COSTS, hours));
        // V9 can also open on the second fall to support. That projection never applies to a repeat buy.
        const opening =
          start === 129 &&
          (policy === PAIR_ACTIVE_POLICY ||
            policy === 'pair-v17' ||
            policy === 'pair-v18' ||
            policy === 'pair-v19' ||
            policy === 'pair-v20' ||
            policy === 'pair-v21' ||
            policy === 'pair-v22' ||
            policy === 'pair-v23' ||
            policy === 'pair-v24' ||
            policy === 'pair-v25' ||
            policy === 'pair-v26' ||
            policy === 'pair-v27' ||
            policy === 'pair-v15' ||
            policy === 'pair-v16' ||
            policy === 'pair-v14' ||
            policy === 'pair-v13' ||
            policy === 'pair-v9' ||
            policy === 'pair-v10' ||
            policy === 'pair-v11' ||
            policy === 'pair-v12' ||
            remaining > 144);
        expect(result.trades.some((trade) => trade.hour === 129)).toBe(opening);
      }
    }
  });

  it('uses different levels for the very same close near expiry, including the final sale opportunity', () => {
    const prices = Object.fromEntries(Array.from({ length: 46 }, (_, i) => [i + 1, 112]));
    const series = market({ ...prices, 191: 130, 192: 130 });
    const replay = preparePairReplay(series, 'pair-v5');
    const rule = { ...RULE, policy: 'pair-v5' as const, minimumAtClose: true };
    for (const hours of [144, 145, 146]) {
      const result = replay(47, rule, COSTS, hours);
      expect(result).toEqual(runSession(series, 47, rule, COSTS, hours));
      expect(result.sales).toBe(hours === 144 ? 0 : 1);
      expect(result.buys).toBe(hours === 144 ? 0 : 1);
      if (hours > 144) expect(result.trades[1].hour).toBe(47 + hours - 1);
    }
  });

  it('reuses levels across starts and scenarios without changing fills or trading across a gap', () => {
    const series = market({ 60: 78, 100: 78, 147: 78, 200: 78 }, { 200: [78, 110] });
    series.hours[99] = undefined;
    for (const policy of [
      'pair-v1',
      PAIR_POLICY,
      'pair-v3',
      'pair-v4',
      'pair-v5',
      'pair-v6',
      'pair-v7',
      'pair-v8',
      'pair-v9',
      'pair-v10',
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
      PAIR_SLOW_POLICY,
    ] as const) {
      const replay = preparePairReplay(series, policy);
      for (const rule of [RULE, { ...RULE, rivalBps: 25n }, { ...RULE, minimumAtClose: true }]) {
        for (const start of [47, 72]) {
          expect(replay(start, rule)).toEqual(runSession(series, start, { ...rule, policy }));
        }
      }
    }
  });

  it.each([
    'pair-v3',
    'pair-v4',
    'pair-v5',
    'pair-v6',
    'pair-v7',
    'pair-v8',
    'pair-v9',
    'pair-v10',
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
  ] as const)('separates missed quotes from same-close minimum fills with %s', (policy) => {
    const prices = Object.fromEntries(
      Array.from({ length: 400 }, (_, i) => [i, (i >= 10 && i < 37) || i === 47 ? 100 : 125])
    );
    const series = market(prices, { 47: [125, 125] });
    const rule = { ...RULE, policy };
    expect(runSession(series, 47, rule).buys).toBe(0);
    const simulation = runSession(series, 47, { ...rule, minimumAtClose: true });
    const review = replayPair(
      series.hours.slice(0, 383).map((pool) => pairPrice(pool!)),
      START,
      POOL,
      COSTS,
      policy
    );
    expect(simulation).toMatchObject({ sales: 1, buys: 1, open: false, failures: 0, late: [] });
    expect(simulation.trades[0].order.toString()).toBe(review.fills[0].inputCodec);
    expect(simulation.trades[1].order.toString()).toBe(review.fills[1].outputCodec);
    expect(simulation.result).toBe(simulation.trades[1].order - simulation.trades[0].order - 2n * NETWORK_FEE);
    expect(() => runSession(series, 47, { ...rule, minimumAtClose: true, rivalBps: 25n })).toThrow('rival');
  });

  it('counts failures, idle runs and open losses in the comparison at full precision', () => {
    const idle = runSession(market({}), 48);
    const failed = runSession(market({ 100: 78 }, { 100: [78, 120] }), 48);
    const held = runSession(market(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [100 + i, 78]))), 48);
    expect(pairResults([idle, failed, held])).toMatchObject({
      sessions: 3,
      sales: 0,
      sessionsWithSale: 0,
      distinctSales: 0,
      distinctSaleTimes: 0,
      largestSaleBlockGains: '0',
      meanCashWithoutLargestGains: String((held.spendable - NETWORK_FEE) / 3n),
      buys: 1,
      failures: 1,
      networkFees: String(NETWORK_FEE * 2n),
      open: 1,
      down: 2,
      flat: 1,
      mean: String((held.result - NETWORK_FEE) / 3n),
      median: String(-NETWORK_FEE),
      meanCashChange: String((held.spendable - NETWORK_FEE) / 3n),
      worst: String(held.result),
    });
    expect(() => pairResults([])).toThrow('No complete sessions');
  });

  it('combines payouts at the same time across markets and keeps failed fees when removing their gains', () => {
    const closed = runSession(market({ 100: 78 }), 48);
    const other = runSession(market({ 101: 78 }), 48);
    const failed = runSession(market({ 100: 78 }, { 100: [78, 120] }), 48);
    const results = pairResults([
      { ...closed, symbol: 'DAI' },
      { ...closed, symbol: 'KUSD' },
      { ...other, symbol: 'DAI' },
      failed,
    ]);
    expect(results).toMatchObject({
      distinctSales: 3,
      distinctSaleTimes: 2,
      largestSaleBlockGains: String(2n * closed.spendable),
      meanCashWithoutLargestGains: String((other.spendable - NETWORK_FEE) / 4n),
    });
  });

  it('distinguishes sales from ending with all positions closed and a positive cash balance change', () => {
    const closed = runSession(market({ 100: 78 }), 48);
    expect(closed.spendable).toBeGreaterThan(0n);
    expect(pairResults([closed]).worstCashChange).toBe(String(closed.spendable));
    const reopened = { ...closed, buys: 2, open: true, spendable: -E18 };
    const feesUsedGain = { ...closed, spendable: 0n, result: 0n };
    expect(pairResults([closed, reopened, feesUsedGain, runSession(market({}), 48)])).toMatchObject({
      sessionsWithSale: 3,
      fullyClosed: 2,
      fullyClosedInProfit: 1,
      cashLosses: 1,
      worstCashChange: String(-E18),
    });
  });

  it('compares only standard Smart approvals with the same ten seconds to sign', () => {
    const rows = comparePairs({ DAI: market({}, {}, 864) }, START + 528 * HOUR, false, 'slow-fill', true);
    const daily = rows.filter((r) => r.starts === 'daily' && r.scenario === 'recorded');
    expect(daily.map(({ policy, sessions }) => [policy, sessions])).toEqual([
      ['pair-v11', 16],
      ['pair-v12', 16],
      ['pair-v13', 16],
      ['pair-v14', 16],
      ['pair-v15', 16],
      ['pair-v16', 16],
      ['pair-v17', 16],
      ['pair-v18', 16],
      ['pair-v19', 16],
      ['pair-v20', 16],
      ['pair-v21', 16],
      ['pair-v22', 16],
      ['pair-v23', 16],
      ['pair-v24', 16],
      ['pair-v25', 16],
      ['pair-v26', 16],
      ['pair-v27', 16],
      ['pair-v28', 16],
    ]);
  });

  it('labels capped fills in the comparison while leaving minimum-output simulations unchanged', () => {
    const rows = comparePairs({ DAI: market({}, {}, 864) }, START + 528 * HOUR, false, 'slow-fill', true, false, true);
    for (const row of rows.filter(
      (row) =>
        (row.policy === 'pair-v18' ||
          row.policy === 'pair-v19' ||
          row.policy === 'pair-v20' ||
          row.policy === 'pair-v21' ||
          row.policy === 'pair-v22' ||
          row.policy === 'pair-v23' ||
          row.policy === 'pair-v24' ||
          row.policy === 'pair-v25' ||
          row.policy === 'pair-v26' ||
          row.policy === 'pair-v27' ||
          row.policy === 'pair-v28') &&
        row.starts === 'daily'
    ))
      expect(row).toMatchObject({ capImprovement: row.scenario !== 'minimum' });
  });

  it('uses matching daily starts and excludes straddling sessions from each time slice', () => {
    const comparison = comparePairs({ DAI: market({}, {}, 864) }, START + 528 * HOUR);
    const policies = [
      'pair-v2',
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
    const daily = comparison.filter((r) => r.starts === 'daily' && r.scenario === 'recorded');
    expect(daily.map((r) => r.policy)).toEqual(policies);
    for (const policy of policies) {
      const runs = comparison.filter((r) => r.policy === policy && r.scenario === 'recorded');
      expect(Object.fromEntries(runs.map((r) => [r.starts, r.sessions]))).toEqual({
        DAI: 16,
        daily: 16,
        separate: 2,
        early: 2,
        later: 1,
        separateLater: 1,
        'later-DAI': 1,
        withoutVAL: 16,
        'later-withoutVAL': 1,
        'separate-withoutVAL': 2,
      });
      expect(runs.every((r) => r.flat === r.sessions && r.mean === '0')).toBe(true);
    }
  });

  it('uses the higher network fee for failed submissions, cash and fee totals in the stress comparison', () => {
    const series = market({ 528: 103, 530: 78 }, { 530: [78, 90] }, 864);
    const rows = comparePairs({ DAI: series }, START + 528 * HOUR, true);
    const fee = 125_026_250_000_000_000n;
    const later = rows.filter((r) => r.scenario === 'recorded' && r.starts === 'later-DAI');
    expect(later.some((r) => r.policy === PAIR_ACTIVE_POLICY)).toBe(true);
    for (const row of later) {
      if (row.policy === PAIR_SLOW_POLICY) {
        expect(row).toMatchObject({ sessions: 1, buys: 0, failures: 0, networkFees: '0', meanCashChange: '0' });
        continue;
      }
      expect(row).toMatchObject({
        sessions: 1,
        buys: 0,
        failures: 1,
        networkFees: String(fee),
        meanCashChange: String(-fee),
      });
    }
  });

  it('reports later completions and cash separately for each market', () => {
    const markets = { DAI: market({ 528: 103, 530: 78 }, {}, 864), VAL: market({}, {}, 864) };
    const rows = comparePairs(markets, START + 528 * HOUR).filter(
      (row) => row.policy === PAIR_ACTIVE_POLICY && row.scenario === 'recorded'
    );
    const byStart = Object.fromEntries(rows.map((row) => [row.starts, row]));
    expect(byStart['later-DAI']).toMatchObject({ sessions: 1, sales: 1, sessionsWithSale: 1 });
    expect(byStart['later-VAL']).toMatchObject({ sessions: 1, sales: 0, meanCashChange: '0' });
    const gain = BigInt(byStart['later-DAI'].meanCashChange);
    expect(gain).toBeGreaterThan(0n);
    expect(BigInt(byStart.later.meanCashChange)).toBe(gain / 2n);
    expect(byStart['later-withoutVAL']).toMatchObject({ sessions: 1, sales: 1, meanCashChange: String(gain) });
  });

  it('excludes VAL sales and fees while retaining every other start in each scenario', () => {
    const flat = market({}, {}, 864);
    const markets = { DAI: flat, VAL: market({ 530: 78 }, {}, 864), KUSD: flat };
    const rows = comparePairs(markets, START + 528 * HOUR);
    for (const scenario of ['recorded', 'rival', 'minimum']) {
      const runs = rows.filter((r) => r.policy === PAIR_POLICY && r.scenario === scenario);
      const byStart = Object.fromEntries(runs.map((r) => [r.starts, r]));
      expect(byStart.later).toMatchObject({ sessions: 3, sales: 1, sessionsWithSale: 1 });
      expect(byStart.withoutVAL).toMatchObject({ sessions: 32, flat: 32, networkFees: '0' });
      expect(byStart['later-withoutVAL']).toMatchObject({ sessions: 2, distinctSales: 0, meanCashChange: '0' });
      expect(byStart['separate-withoutVAL']).toMatchObject({ sessions: 4, sales: 0, sessionsWithSale: 0 });
    }
  });

  it('omits the empty subsets for a VAL-only replay', () => {
    const rows = comparePairs({ VAL: market({}, {}, 864) }, START + 528 * HOUR);
    expect(rows.some((r) => r.starts === 'later-VAL')).toBe(true);
    expect(rows.some((r) => r.starts.endsWith('withoutVAL'))).toBe(false);
  });

  it('counts a sale hour once across overlapping starts but separately for each market', () => {
    // Both starts at hours 168 and 192 catch the same two dips.
    const series = market({ 193: 78, 199: 78 }, {}, 864);
    const rows = comparePairs({ DAI: series, VAL: series }, START + 528 * HOUR).filter(
      (r) => r.policy === PAIR_POLICY && r.scenario === 'recorded'
    );
    const byStart = Object.fromEntries(rows.map((r) => [r.starts, r]));
    expect(byStart.DAI).toMatchObject({ sales: 4, sessionsWithSale: 2, distinctSales: 2 });
    expect(byStart.daily).toMatchObject({ sales: 8, sessionsWithSale: 4, distinctSales: 4 });
    expect(byStart.separate).toMatchObject({ sales: 4, sessionsWithSale: 2, distinctSales: 4 });
    expect(byStart.later).toMatchObject({ sales: 0, sessionsWithSale: 0, distinctSales: 0 });
  });

  it('fills a decided order two minutes after the close and sells at the average', () => {
    const session = runSession(market({ 100: 78 }), 48);
    expect(session.trades.map(({ side, hour, at: time }) => [side, hour, time - START - hour * HOUR])).toEqual([
      ['buy', 100, 120_000],
      ['sell', 101, 120_000],
    ]);
    expect(session).toMatchObject({ buys: 1, sales: 1, failures: 0, open: false, late: [] });
    expect(session.result).toBe(session.gains[0]);
    expect(session.result).toBeGreaterThan(0n);
  });

  it('drops a trade when the dip is gone at the quote, without a cost', () => {
    const session = runSession(market({ 100: 78 }, { 100: [100, 100] }), 48);
    expect(session).toMatchObject({ buys: 0, failures: 0, result: 0n });
  });

  it('keeps the original study fixed and compares both reviewed versions with the opening token limit', () => {
    const series = market({ 100: 35 });
    // In a deep pool the approved token amount binds before the sale-impact limit does.
    for (const sample of series.samples) {
      sample.xor *= 4n;
      sample.token *= 4n;
    }
    expect(runSession(series, 48).buys).toBe(1);
    expect(runSession(series, 48, { ...RULE, policy: 'pair-v1' }).buys).toBe(0);
    const session = runSession(series, 48, { ...RULE, policy: 'pair-v2' });
    expect(session).toMatchObject({ buys: 1, sales: 1, failures: 0 });
    expect(session.trades[0].order).toBeLessThan(8n * E18);
    expect(session.result).toBeGreaterThan(0n);
    series.hours[48] = undefined;
    expect(() => runSession(series, 48, { ...RULE, policy: 'pair-v2' })).toThrow('Missing opening pool');
  });

  it('pays the network fee when the pool moves against the order before it fills', () => {
    const session = runSession(market({ 100: 78 }, { 100: [78, 90] }), 48);
    expect(session).toMatchObject({ buys: 0, failures: 1, result: -NETWORK_FEE });
  });

  it('cannot sell outside the approved amount after an unexpectedly favorable purchase', () => {
    const series = market({ 100: 78 }, { 100: [78, 15] });
    const session = runSession(series, 48, { ...RULE, policy: 'pair-v2' });
    expect(session).toMatchObject({ buys: 1, sales: 0, open: true, failures: 0 });
  });

  it('fails every order that a large enough competitor gets ahead of', () => {
    const session = runSession(market({ 100: 78 }), 48, { ...RULE, rivalBps: 100n });
    expect(session).toMatchObject({ buys: 0, failures: 1 });
  });

  it('reports an hour whose blocks were not read, and places no order in it', () => {
    const rows = Array.from({ length: 200 }, (_, i) => row(START + i * HOUR, at(i === 100 ? 78 : 100)));
    expect(runSession(buildSeries(rows, 'XOR/DAI'), 48)).toMatchObject({ late: [100], buys: 0, failures: 0 });
  });

  it('trades the same hours as the review replay when the pool stands still between hours', () => {
    const hours = { 60: 80, 61: 82, 150: 70, 151: 72, 152: 90, 300: 78 };
    const series = market(hours, {}, 383);
    const session = runSession(series, 47);
    const closes = series.hours.map((pool) => pairPrice(pool!));
    const replay = replayPair(closes, START, POOL, COSTS);
    expect(session.trades.map(({ side, hour }) => [side, START + hour * HOUR])).toEqual(
      replay.fills.map(({ side, timestamp }) => [side, timestamp])
    );
    expect(session.trades.length).toBeGreaterThan(3);
  });

  it('summarises sessions without hiding losses', () => {
    const flat = runSession(market({}), 48);
    const lost = runSession(market({ 100: 78 }, { 100: [78, 90] }), 48);
    expect(flat.result + BUDGET).toBe(BUDGET);
    expect(summarize([flat, lost])).toMatchObject({ sessions: 2, up: 0, down: 1, idle: 1, failures: 1 });
  });
});

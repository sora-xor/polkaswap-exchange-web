// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { startReplayProcess } from '@tests/setup/replay-process';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { usesPulseRules } from '@/features/bot-trading/quote-target';
import {
  parseQuantArchive,
  prefixSums,
  replayQuantCandidate,
  type QuantMarket,
  type QuantCandidate,
  type QuantExecutionScenario,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';
import { isPracticeDai, practiceComparison, type PracticeRow } from '@/features/bot-trading/quant-practice';
import { createPracticeSwap } from '@/features/bot-trading/quant-practice-route';
import { normalizeStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import extension from '../../../fixtures/bot-trading/xorDaiExtension20260920.json';
import captured from '../../../fixtures/bot-trading/xorDaiHourly20261214.json';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import type { ReplayBatch, WindowResult } from './quant-round-trip-worker';
import { capturedMarket } from './quant-hourly-market';

// The bundled SDK stub uses synthetic addresses. Both archives carry the real asset IDs.
vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const WEEK = 7 * 24;
const COSTS = { networkFeeXor: fees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };

let september: ReturnType<typeof loadSeptember> | undefined;
/** Load the immutable archive once. Each replay still starts with its own cash and inventory. */
function archiveWithSeptember() {
  return (september ??= loadSeptember());
}

/** Complete the 29th week without joining the September and November markets across their gap. */
async function loadSeptember() {
  const raw = JSON.parse(
    await readFile(
      path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
      'utf8'
    )
  );
  expect(raw.rows.at(-1).timestamp + HOUR).toBe(extension.startAt);
  const { asset, xor, denominator } = captured;
  const metadata = Object.fromEntries(
    [xor, asset].map(({ address, symbol, decimals }) => [address, { symbol, decimals }])
  );
  const extra = extension.pairs.map((reserves, i) => ({
    timestamp: extension.startAt + i * HOUR,
    denominator,
    metadata,
    pools: { [asset.address]: reserves },
  }));
  const extended = parseQuantArchive({
    ...raw,
    assets: [xor, asset],
    generatedAt: extension.endAt,
    rows: [...raw.rows, ...extra],
  });
  expect(extended.endAt).toBe(Date.UTC(2026, 8, 20));
  return extended;
}

/** Keep the historical controls tied to their recipe IDs as new presets are added. */
function recipes(rows: PracticeRow[], ...ids: PracticeRow['state']['recipe'][]) {
  return ids.map((id) => rows.find(({ state }) => state.recipe === id)!);
}

/** Reproduce the published Pulse controls independently of the policy offered for a new Dynamic review. */
function pulseReplay(pool: QuantMarket, amount: 1 | 2 | 3 = 2, days: 7 | 14 = 14, costs = COSTS) {
  const candidate: QuantCandidate = {
    ...studioCandidate(normalizeStudioState({ recipe: 'super-smart-flex', values: { amount } })),
    quotePolicy: 'super-smart-pulse',
  };
  const end = pool.timestamps.length;
  const replay = replayQuantCandidate(pool, candidate, end - days * 24, end, costs);
  const paid = replay.fills.reduce((sum, fill) => sum + BigInt(toCodec(fill.fee, 18)), 0n);
  const held = replay.fills.reduce(
    (sum, fill) =>
      fill.side === 'buy'
        ? sum + BigInt(toCodec(fill.output, pool.asset.decimals))
        : sum - BigInt(toCodec(fill.input, pool.asset.decimals)),
    0n
  );
  return {
    candidate,
    replay,
    endAt: pool.timestamps[end - 1],
    networkFees: fromCodec(paid.toString(), 18),
    openAmount: fromCodec(held.toString(), pool.asset.decimals),
  };
}

const LEVELS = ['daily', 'patient', 'exhaustion', 'turn', 'base'] as const;
const RECOVERY = ['recovery-range', 'recovery-swing'] as const;
const QUIET = ['quiet-range', 'quiet-swing'] as const;
const REBOUND = ['rebound-range', 'rebound-swing'] as const;
const MOMENTUM = ['momentum-range', 'momentum-swing'] as const;
const RESERVES = ['reserve-range', 'reserve-swing'] as const;
const SESSIONS = ['session-pulse', 'session-swing'] as const;
const SWINGS = ['swing-premium', 'swing-return'] as const;
const RANGES = ['active-range', 'range-switch'] as const;
const FIXED = ['two-way', 'rebound-target'] as const;

describe('XOR-funded DAI round trips', () => {
  const market = capturedMarket();

  /** Replay just the requested 2 XOR controls, including their earlier sessions, in the stated order. */
  function practiceControls(
    pool: QuantMarket,
    days: 7 | 14,
    costs: QuantReplayCosts,
    ...ids: PracticeRow['state']['recipe'][]
  ): PracticeRow[] {
    return ids.map((id) => {
      const { rows } = practiceComparison(pool, days, 2, costs, false, id);
      expect(rows).toHaveLength(1);
      expect(rows[0].state.recipe).toBe(id);
      return rows[0];
    });
  }

  it('matches fresh opening bids across fee changes, quote competition and shorter grants', () => {
    const candidate = studioCandidate(normalizeStudioState({ recipe: 'super-smart-flex', values: { amount: 2 } }));
    const end = market.timestamps.length;
    const from = end - WEEK;
    const clock = { grantHours: 2 * WEEK, quoteMinute: 0 } as const;
    const scenarios: [QuantReplayCosts, QuantExecutionScenario][] = [
      [COSTS, { production: clock }],
      [COSTS, { production: { ...clock, preQuoteCompetitors: 3 } }],
      [COSTS, { production: { ...clock, grantHours: WEEK } }],
      [COSTS, { production: { ...clock, byClose: new Map(market.timestamps.map((at) => [at, { feeCodec: 5n }])) } }],
      [
        { ...COSTS, sellNetworkFeeXor: '0.03', slippagePercent: '1' },
        { production: clock, impactLimit: 3n },
      ],
      [COSTS, { production: clock }],
    ];
    for (const [costs, scenario] of scenarios) {
      const cold = replayQuantCandidate({ ...market }, candidate, from, end, costs, undefined, scenario);
      expect(replayQuantCandidate(market, candidate, from, end, costs, undefined, scenario)).toEqual(cold);
    }
  });

  it('matches one requested Smart or manual preset to the same verified fortnight without fallback', () => {
    const { rows } = practiceComparison(market, 14, 2, COSTS);
    for (const id of ['super-smart-flex', 'dip', 'trend', 'recovery-range'] as const) {
      const single = practiceComparison(market, 14, 2, COSTS, false, id);
      expect(single.rows).toEqual(recipes(rows, id));
      expect(single.rows[0].state.recipe).toBe(id);
      expect(single.rows[0].candidate.amount).toBe(id === 'super-smart-flex' ? '3' : '2');
    }
    const fake = { ...market, asset: { ...market.asset, address: 'other' } };
    const reverse = { inputPool: market, outputPool: null };
    for (const pair of [fake, reverse]) {
      expect(() => practiceComparison(pair, 14, 2, COSTS, false, 'super-smart-flex')).toThrow('bots.errors.strategy');
      expect(() => practiceComparison(pair, 14, 2, COSTS, false, 'trend')).toThrow('bots.errors.strategy');
    }
    expect(() => practiceComparison(market, 14, 2, COSTS, false, 'unknown' as never)).toThrow('bots.errors.config');
  });

  it.each([7, 14] as const)('binds Smart Practice and its preceding window to the selected %i-day expiry', (days) => {
    const [row] = practiceComparison(market, days, 2, COSTS, false, 'super-smart-flex').rows;
    const hours = days * 24;
    const end = market.timestamps.length;
    const replay = (to: number) =>
      replayQuantCandidate(market, row.candidate, to - hours, to, COSTS, undefined, {
        production: { grantHours: hours, quoteMinute: 0 },
      });
    expect(row.replay).toEqual(replay(end));
    const previous = replay(end - hours);
    const net = BigInt(toCodec(previous.equity.at(-1)!.value, 18)) - BigInt(toCodec(row.capital, 18));
    expect(row.earlier[0]).toEqual({
      startAt: market.timestamps[end - 2 * hours],
      endAt: market.timestamps[end - hours - 1],
      trades: previous.trades,
      open: previous.equity.at(-1)!.liquidation !== undefined,
      net: (net < 0n ? '-' : '') + fromCodec((net < 0n ? -net : net).toString(), 18),
    });
  });

  it('offers the new presets only for the exact asset pair and compares to untouched XOR', () => {
    expect(market.timestamps).toHaveLength(6 * WEEK);
    expect(market.timestamps.at(-1)).toBe(captured.endAt);
    expect(isPracticeDai(market.asset)).toBe(true);
    expect(isPracticeDai({ ...market.asset, decimals: 6 })).toBe(false);
    const other = { ...market, asset: { ...market.asset, address: 'other' } };
    expect(practiceComparison(other, 7, 2, COSTS).rows).toHaveLength(11);
    const reverse = practiceComparison({ inputPool: market, outputPool: null }, 7, 2, COSTS);
    expect(reverse.rows).toHaveLength(11);
    expect(reverse.roundTripCost).toBeNull();
    const { rows, holdStartingPercent, roundTripCost } = practiceComparison(market, 7, 2, COSTS);
    expect(rows).toHaveLength(35);
    expect(rows[0].candidate).toMatchObject({ quotePolicy: 'smart-v22', amount: '3' });
    expect(rows.filter((row) => row.state.recipe.includes('smart'))).toHaveLength(1);
    expect(rows.slice(0, 15).map((row) => row.state.recipe)).toEqual([
      'super-smart-flex',
      ...RECOVERY,
      ...QUIET,
      ...REBOUND,
      ...MOMENTUM,
      ...RESERVES,
      ...SESSIONS,
      ...SWINGS,
    ]);
    expect(
      recipes(rows, ...RANGES).map(({ state, replay }) => [
        state.recipe,
        replay.trades,
        replay.skippedQuotes,
        replay.equity.at(-1)?.value,
      ])
    ).toEqual([
      ['active-range', 1, 166, '9.729933575975631812'],
      ['range-switch', 0, 167, '10'],
    ]);
    expect(
      recipes(rows, ...FIXED).map((row) => [
        row.state.recipe,
        row.replay.trades,
        row.replay.skippedQuotes,
        row.replay.saleMinimum,
      ])
    ).toEqual([
      ['two-way', 0, 0, '2.300041225179414652'],
      ['rebound-target', 0, 3, '2.300041225179414652'],
    ]);
    expect(holdStartingPercent).toBe('0.00');
    expect(roundTripCost).toBe('0.308593221776163943');
    expect(recipes(rows, ...LEVELS).map((row) => [row.state.recipe, row.replay.equity.at(-1)?.value])).toEqual([
      ['daily', '10'],
      ['patient', '10.012264018651617531'],
      ['exhaustion', '10.007836133979625784'],
      ['turn', '10.012264018651617531'],
      ['base', '10'],
    ]);
    expect(
      rows
        .filter((row) => !row.candidate.positionMode)
        .filter((row) => row.replay.trades > 0)
        .map((row) => row.replay.returnPercent)
    ).toEqual(['-26.70', '-36.74', '-16.22']);
  });

  it('closes three distinct DAI lots after all costs on the latest fortnight and preserves the fresh weekly loss', () => {
    const fresh = capturedMarket(true);
    const sessions = practiceControls(fresh, 14, COSTS, ...SESSIONS);
    for (const row of sessions) {
      expect(row.openAmount).toBe('0');
      expect(row.networkFees).toBe('0.600123675538243956');
      expect(row.replay).toMatchObject({
        trades: 6,
        skippedQuotes: 327,
        saleMinimum: '2.440041225179414652',
        drawdownPercent: '3.13',
      });
      expect(row.replay.equity.at(-1)?.value).toBe('11.523635976143603596');
      expect(row.replay.fills.map(({ timestamp }) => timestamp)).toEqual([
        Date.UTC(2026, 11, 1, 6),
        Date.UTC(2026, 11, 2, 9),
        Date.UTC(2026, 11, 2, 21),
        Date.UTC(2026, 11, 5, 2),
        Date.UTC(2026, 11, 5, 23),
        Date.UTC(2026, 11, 8, 20),
      ]);
      expect(row.replay.fills.map((fill) => fill.roundTripNetXor)).toEqual([
        undefined,
        '0.878722475534524337',
        undefined,
        '0.528165333160964361',
        undefined,
        '0.116748167448114898',
      ]);
    }
    // Reuse the same market in a different order. Bid references depend on whether the bot has traded.
    const [pulse, swing] = practiceControls(fresh, 7, COSTS, ...SESSIONS);
    expect(pulse.replay).toMatchObject({ trades: 1, xorBalance: '7.899979387410292674' });
    expect(pulse.replay.equity.at(-1)?.value).toBe('9.421085252111650632');
    expect(pulse.replay.fills[0].roundTripNetXor).toBeUndefined();
    expect(swing.replay.trades).toBe(0);
    expect(practiceControls(fresh, 14, COSTS, ...SESSIONS)[0].replay).toEqual(sessions[0].replay);
  });

  it('settles the momentum trades through the verified 01 UTC close and accounts for every fee', () => {
    const fresh = capturedMarket('next-hour');
    expect(fresh.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 1));
    const rows = practiceControls(fresh, 14, COSTS, ...MOMENTUM);
    const weeks = practiceControls(fresh, 7, COSTS, ...MOMENTUM);
    for (const [i, { replay, openAmount, networkFees }] of rows.entries()) {
      expect(openAmount).toBe('0');
      expect(replay.trades).toBe(i ? 10 : 8);
      expect(replay.skippedQuotes).toBe(333 - replay.trades);
      expect(networkFees).toBe(i ? '1.00020612589707326' : '0.800164900717658608');
      expect(replay.equity.at(-1)?.value).toBe(i ? '11.573213157167494534' : '11.572508798626589128');
      expect(replay.fills.filter((f) => f.side === 'sell').map((f) => f.roundTripNetXor)).toEqual([
        '0.878722475534524337',
        '0.528165333160964361',
        '0.153356971279482899',
        ...(i ? ['0.000704358540905406'] : []),
        '0.012264018651617531',
      ]);
      expect(weeks[i].replay.fills).toEqual(replay.fills.slice(-2));
    }
    const higher = { ...COSTS, networkFeeXor: '0.101020612589707326' };
    const [range, swing] = practiceControls(fresh, 14, higher, ...MOMENTUM);
    expect(range.replay.equity.at(-1)?.value).toBe('11.564508798626589128');
    expect(swing.replay.equity.at(-1)?.value).toBe('11.25108191573502249');
    expect(swing.replay.fills.at(-1)?.roundTripNetXor).toMatch(/^-/);
  });

  it('completes two small quiet-day lots where both Rebound policies sit out', () => {
    const { rows } = practiceComparison(capturedMarket('rebound'), 14, 1, COSTS);
    for (const { replay } of recipes(rows, ...REBOUND)) expect(replay.trades).toBe(0);
    for (const { replay, networkFees, openAmount } of recipes(rows, ...QUIET)) {
      expect(openAmount).toBe('0');
      expect(replay.trades).toBe(4);
      expect(networkFees).toBe('0.400082450358829304');
      expect(replay.equity.at(-1)?.value).toBe('10.476573085863164474');
    }
  });

  it('improves the small order and preserves the larger closed lots at the 05 UTC cutoff', () => {
    const fresh = capturedMarket('recovery');
    expect(fresh.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 5));
    for (const size of [1, 2, 3] as const) {
      const { rows } = practiceComparison(fresh, 14, size, COSTS);
      const quiet = recipes(rows, ...QUIET);
      for (const [index, { replay, openAmount, networkFees }] of recipes(rows, ...RECOVERY).entries()) {
        expect(openAmount).toBe('0');
        expect(networkFees).toBe(quiet[index].networkFees);
        if (size === 1) {
          expect(quiet[index].replay.equity.at(-1)?.value).toBe('10.476573085863164474');
          expect(replay.equity.at(-1)?.value).toBe('10.561960712402130709');
          expect(replay.fills.filter((fill) => fill.side === 'sell').map((fill) => fill.roundTripNetXor)).toEqual([
            '0.370630396857135864',
            '0.191330315544994845',
          ]);
        } else {
          expect(replay.trades).toBe(index ? 10 : 8);
          expect(replay.fills).toEqual(quiet[index].replay.fills);
        }
      }
    }
    const costs = { ...COSTS, networkFeeXor: '0.101020612589707326' };
    const [range, swing] = practiceControls(fresh, 14, costs, ...RECOVERY);
    expect(range.replay.equity.at(-1)?.value).toBe('11.564508798626589128');
    expect(swing.replay.equity.at(-1)?.value).toBe('11.25108191573502249');
  });

  it('closes the quiet and rebound lots through 04 UTC using the selected amount and actual network fees', () => {
    const fresh = capturedMarket('rebound');
    expect(fresh.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 4));
    for (const [size, range, swing] of [
      [2, '11.572508798626589128', '11.573213157167494534'],
      [3, '12.472057481555785245', '12.515609600768700667'],
    ] as const) {
      const rows = recipes(practiceComparison(fresh, 14, size, COSTS).rows, ...REBOUND, ...QUIET);
      for (const { state, candidate, replay, networkFees, openAmount } of rows) {
        const isSwing = state.recipe.endsWith('-swing');
        expect(candidate.amount).toBe(String(size));
        expect(openAmount).toBe('0');
        expect(replay.trades).toBe(isSwing ? 10 : 8);
        expect(replay.equity.at(-1)?.value).toBe(isSwing ? swing : range);
        expect(networkFees).toBe(isSwing ? '1.00020612589707326' : '0.800164900717658608');
        for (let j = 0; j < replay.fills.length; j += 2) {
          const [buy, sell] = replay.fills.slice(j, j + 2);
          expect(buy.input).toBe(String(size));
          expect(sell.input).toBe(buy.output);
          expect(BigInt(toCodec(sell.roundTripNetXor!, 18))).toBeGreaterThan(0n);
        }
      }
    }
    const raised = { ...COSTS, networkFeeXor: '0.101020612589707326' };
    const rows = practiceControls(fresh, 14, raised, ...REBOUND, ...QUIET);
    for (const pair of [REBOUND, QUIET]) {
      const [range, swing] = recipes(rows, ...pair);
      expect(range.replay.equity.at(-1)?.value).toBe('11.564508798626589128');
      expect(swing.replay.equity.at(-1)?.value).toBe('11.25108191573502249');
    }
  });

  it('routes Smart repeats by cost and uses one inventory and one network fee reserve', () => {
    const pool = capturedMarket('recovery');
    const [smart] = practiceComparison(pool, 14, 2, COSTS, false, 'smart').rows;
    expect(smart.state.recipe).toBe('smart');
    for (const [amount, costs, trips, balance, repeat] of [
      ['1', COSTS, 2, '10.561960712402130709', 'recovery-range'],
      ['2', COSTS, 4, '11.572508798626589128', 'recovery-range'],
      ['3', COSTS, 5, '12.515609600768700667', 'recovery-swing'],
      [
        '3',
        { ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' },
        3,
        '12.143114968883710959',
        'recovery-range',
      ],
    ] as const) {
      const end = pool.timestamps.length;
      const replay = replayQuantCandidate(pool, { ...smart.candidate, amount }, end - 2 * WEEK, end, costs);
      expect(replay.trades).toBe(2 * trips);
      expect(replay.equity.at(-1)?.value).toBe(balance);
      expect(replay.xorBalance).toBeUndefined();
      for (let i = 0; i < replay.fills.length; i += 2) {
        const buy = replay.fills[i];
        expect(buy).toMatchObject({ side: 'buy', input: amount, smartBid: i ? repeat : 'recovery-range' });
        expect(replay.fills[i + 1]).toMatchObject({ side: 'sell', input: buy.output });
        expect(replay.fills[i + 1].smartBid).toBeUndefined();
      }
    }
    const fake = { ...pool, asset: { ...pool.asset, address: 'fake' } };
    expect(() => replayQuantCandidate(fake, smart.candidate, 0, WEEK, COSTS)).toThrow('bots.errors.strategy');
  });

  it.each(['super', 'super-next', 'events'] as const)('funds one more complete Super Smart trade on %s', (capture) => {
    const pool = capturedMarket(capture);
    const [smart] = practiceComparison(pool, 14, 2, COSTS, false, 'smart').rows;
    const [guarded] = practiceComparison(pool, 14, 2, COSTS, false, 'super-smart').rows;
    expect(smart.replay.equity.at(-1)?.value).toBe('11.572508798626589128');
    expect(guarded.replay.fills).toHaveLength(10);
    expect(guarded.replay.fills.filter((_, i) => i !== 6 && i !== 7)).toEqual(smart.replay.fills);
    expect(guarded.replay.fills[6]).toMatchObject({
      timestamp: Date.UTC(2026, 11, 11, 15),
      side: 'buy',
      input: '2',
      smartBid: 'recovery-range',
    });
    expect(guarded.replay.fills[7]).toMatchObject({
      timestamp: Date.UTC(2026, 11, 11, 16),
      roundTripNetXor: '0.000704358540905406',
    });
    expect(guarded.networkFees).toBe('1.00020612589707326');
    expect(guarded.replay.equity.at(-1)?.value).toBe('11.573213157167494534');
    expect(guarded.replay.xorBalance).toBeUndefined();
  });

  it.each([
    [1, '1.5', '1.277972797642851898', '10.615310384492207952', 2],
    [2, '3', '2.619502895231234986', '11.942729055051163562', 6],
    [3, '4.5', '3.995926464336917973', '12.751698147689810554', 5],
  ] as const)(
    'uses the selected %i XOR base, only increasing an opening on a supported 09 UTC replay',
    (amount, maximum, extra, end, count) => {
      const pool = capturedMarket('size');
      const row = pulseReplay(pool, amount);
      expect(row.candidate.amount).toBe(maximum);
      expect(row.endAt).toBe(Date.UTC(2026, 11, 15, 9));
      expect(row.replay.equity.at(-1)?.value).toBe(end);
      expect(row.openAmount).toBe('0');
      expect(row.replay.fills).toHaveLength(count * 2);
      const buys = row.replay.fills.filter((fill) => fill.side === 'buy');
      expect(buys.map((fill) => fill.input)).toEqual(
        amount === 2
          ? ['2.3', extra, '2.66858857951410005', '2.898968702060772547', '2.91522743605450205', '2.917810675546226856']
          : Array.from({ length: count }, (_, i) => (i === 1 ? extra : String(amount)))
      );
      const settled = BigInt(toCodec(row.replay.fills[1].roundTripNetXor!, 18));
      const increase = amount === 2 ? settled - (2n * 10n ** 18n) / 5n : (3n * settled) / 4n;
      expect(BigInt(toCodec(extra, 18))).toBe(BigInt(amount) * 10n ** 18n + increase);
      expect(
        row.replay.fills.filter((fill) => fill.side === 'sell').every((fill) => !fill.roundTripNetXor?.startsWith('-'))
      ).toBe(true);
      expect(BigInt(toCodec(row.networkFees, 18))).toBe(BigInt(count * 2) * BigInt(toCodec(COSTS.networkFeeXor, 18)));
    }
  );

  it('preserves the prior Dynamic replay and reduces maximum drawdown on the six-sale session', () => {
    const pool = capturedMarket('size');
    const row = pulseReplay(pool);
    const end = pool.timestamps.length;
    const legacy = replayQuantCandidate(
      pool,
      { ...row.candidate, quotePolicy: 'super-smart-flex' },
      end - 2 * WEEK,
      end,
      COSTS
    );
    expect(legacy.fills.filter((fill) => fill.side === 'buy').map((fill) => fill.input)).toEqual([
      '2',
      '2.659041856650893252',
      '2',
      '2',
      '2',
    ]);
    expect(legacy.equity.at(-1)?.value).toBe('11.766920903394499212');
    expect(legacy.drawdownPercent).toBe('3.50');
    const prior = replayQuantCandidate(
      pool,
      { ...row.candidate, quotePolicy: 'super-smart-adaptive' },
      end - 2 * WEEK,
      end,
      COSTS
    );
    expect(prior.drawdownPercent).toBe('3.46');
    expect(prior.equity.at(-1)?.value).toBe('11.796889882423763011');
    expect(prior.fills.filter((fill) => fill.side === 'buy').map((fill) => fill.input)).toEqual([
      '2',
      '2.615105732874167035',
      '2.649334831026246264',
      '2.9',
      '2.9',
      '2.9',
    ]);
    expect(prior.fills[3].roundTripNetXor).toBe('0.04889871164582747');
    const shield = replayQuantCandidate(
      pool,
      { ...row.candidate, quotePolicy: 'super-smart-shield' },
      end - 2 * WEEK,
      end,
      COSTS
    );
    expect(shield.drawdownPercent).toBe('3.45');
    expect(shield.equity.at(-1)?.value).toBe('11.798581551498118661');
    expect(shield.fills[3].roundTripNetXor).toBe('0.048768590406094897');
    const edge = replayQuantCandidate(
      pool,
      { ...row.candidate, quotePolicy: 'super-smart-edge' },
      end - 2 * WEEK,
      end,
      COSTS
    );
    expect(edge.equity.at(-1)?.value).toBe('11.936642738867453501');
    expect(edge.fills[3].roundTripNetXor).toBe('0.048753461297454255');
    expect(row.replay.drawdownPercent).toBe('3.42');
    expect(row.replay.fills[3]).toMatchObject({
      timestamp: Date.UTC(2026, 11, 3, 9),
      roundTripNetXor: '0.049085684282865064',
    });
    expect(row.replay.fills[4]).toMatchObject({ timestamp: Date.UTC(2026, 11, 4, 17), smartBid: 'recovery-swing' });
  });

  it.each([
    ['risk', 10],
    ['edge', 11],
    ['pulse', 12],
  ] as const)('replays the %s window from a fresh signal with both network fees on every lot', (capture, hour) => {
    const pool = capturedMarket(capture);
    const row = pulseReplay(pool);
    expect(row.endAt).toBe(Date.UTC(2026, 11, 15, hour));
    expect(row.replay.fills[0].timestamp).toBe(Date.UTC(2026, 11, 1, hour + 2));
    expect(row.replay.fills[0].input).toBe('2.3');
    expect(row.replay.saleMinimum).toBe('3.075041225179414652');
    const sales = row.replay.fills.filter((fill) => fill.side === 'sell');
    expect(sales).toHaveLength(6);
    const gains = sales.map((fill) => BigInt(toCodec(fill.roundTripNetXor!, 18)));
    expect(gains.every((gain) => gain > 0n)).toBe(true);
    expect(gains.reduce((total, gain) => total + gain, 0n)).toBe(1_942_729_055_051_163_562n);
    expect(row.networkFees).toBe('1.200247351076487912');
    expect(row.openAmount).toBe('0');
    expect(row.replay.drawdownPercent).toBe('3.42');
    expect(row.replay.equity.at(-1)?.value).toBe('11.942729055051163562');
  });

  it.each([
    ['edge', 'super-smart-shield', 'super-smart-edge', 55, 22, 263, 16],
    ['pulse', 'super-smart-edge', 'super-smart-pulse', 9, 68, 243, 0],
  ] as const)(
    'reconciles 77 cost cases across the %s opening fee limit',
    (hour, previous, revised, more, same, count, lost) => {
      const pool = capturedMarket(hour);
      const end = pool.timestamps.length;
      const prefix = prefixSums(pool);
      const [{ candidate }] = practiceComparison(pool, 14, 2, COSTS, false, 'super-smart-flex').rows;
      const charges = [
        COSTS.networkFeeXor,
        '0.105021643219192692',
        '0.110022673848678059',
        '0.115023704478163425',
        '0.12',
        '0.120000000000000001',
        '0.125025765737134158',
      ];
      const slippage = ['0.5', '0.55', '0.6', '0.65', '0.7', '0.75', '0.8', '0.9', '1', '1.25', '1.5'];
      let better = 0;
      let tied = 0;
      const trips = [0, 0];
      const losses = [0, 0];
      for (const networkFeeXor of charges)
        for (const slippagePercent of slippage) {
          const costs = { ...COSTS, networkFeeXor, slippagePercent };
          const [before, after] = ([previous, revised] as const).map((quotePolicy, index) => {
            const result = replayQuantCandidate(
              pool,
              { ...candidate, quotePolicy },
              end - 2 * WEEK,
              end,
              costs,
              prefix
            );
            expect(result.xorBalance).toBeUndefined();
            const sales = result.fills.filter((fill) => fill.side === 'sell');
            trips[index] += sales.length;
            losses[index] += sales.filter((fill) => fill.roundTripNetXor?.startsWith('-')).length;
            const gain = sales.reduce(
              (sum, fill) =>
                sum +
                BigInt(toCodec(fill.roundTripNetXor!.replace(/^-/, ''), 18)) *
                  (fill.roundTripNetXor!.startsWith('-') ? -1n : 1n),
              0n
            );
            expect(BigInt(toCodec(result.equity.at(-1)!.value, 18))).toBe(10n ** 19n + gain);
            return gain;
          });
          if (after > before) better++;
          if (after === before) tied++;
        }
      expect({ better, tied, trips, losses }).toEqual({
        better: more,
        tied: same,
        trips: [count, 243],
        losses: [lost, 0],
      });
    }
  );

  it('keeps the costlier 2 XOR lot and declines the losing late 3 XOR opening', () => {
    const pool = capturedMarket('risk');
    const high = { ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' };
    const run = (
      days: 7 | 14,
      amount: 2 | 3,
      costs = COSTS,
      id: 'super-smart' | 'super-smart-flex' = 'super-smart-flex'
    ) =>
      id === 'super-smart-flex'
        ? pulseReplay(pool, amount, days, costs).replay
        : practiceComparison(pool, days, amount, costs, false, id).rows[0].replay;
    expect(run(14, 2, COSTS, 'super-smart').equity.at(-1)?.value).toBe('11.573213157167494534');
    expect(run(14, 3, COSTS, 'super-smart').equity.at(-1)?.value).toBe('12.515609600768700667');
    expect(run(14, 2, high).equity.at(-1)?.value).toBe('11.418559341763077199');
    expect(run(7, 2, high).trades).toBe(0);
    const old = practiceComparison(pool, 7, 3, high, false, 'super-smart-flex').rows[0].candidate;
    const end = pool.timestamps.length;
    expect(
      replayQuantCandidate(pool, { ...old, quotePolicy: 'super-smart-flex' }, end - WEEK, end, high).equity.at(-1)
        ?.value
    ).toBe('9.541214874065215299');
    expect(run(7, 3, high).trades).toBe(0);
    expect(run(7, 3).equity.at(-1)?.value).toBe('10.060322055022155726');
  });

  it('measures the cost of more trades against an independent hindsight bound at the 08 UTC cutoff', () => {
    const pool = capturedMarket('events');
    const xor = pool.xorReserves.slice(-2 * WEEK);
    const dai = pool.tokenReserves.slice(-2 * WEEK);
    const fee = BigInt(toCodec(COSTS.networkFeeXor, 18));
    const reserve = 2n * 10n ** 18n;

    /**
     * Offline only. Relax signal, expiry and impact limits. The first close cannot fill.
     * Solve weighted interval scheduling for exactly k profitable sales, one lot at a time.
     * Use independent integer XYK arithmetic with a 0.6% fee on XOR and 0.5% slippage per leg.
     */
    function bestBySales(order: bigint): bigint[] {
      const net = (order * 994n) / 1000n;
      const lots = xor.map((x, i) => (((net * dai[i]) / (x + net)) * 995n) / 1000n);
      const gains = xor.map((x, j) =>
        lots.slice(0, j).map((lot) => {
          const gross = (lot * x) / (dai[j] + lot);
          return (((gross * 994n) / 1000n) * 995n) / 1000n - order - 2n * fee;
        })
      );
      let previous = xor.map(() => 0n);
      const results: bigint[] = [];
      for (let k = 1n; k * 2n * fee <= reserve; k++) {
        let best = -1n;
        previous = gains.map((row) => {
          for (let i = 1; i < row.length; i++) {
            if (row[i] <= 0n || previous[i - 1] < 0n) continue;
            const candidate = previous[i - 1] + row[i];
            if (candidate > best) best = candidate;
          }
          return best;
        });
        if (best < 0n) break;
        results.push(best);
      }
      return results;
    }

    expect(bestBySales(10n ** 18n)).toEqual([370630396857135864n, 606371173823255501n]);
    expect(bestBySales(2n * 10n ** 18n)).toEqual([
      878722475534524337n,
      1493498799455095634n,
      1560244779974971597n,
      1572508798626589128n,
      1573213157167494534n,
      1427922632199918342n,
    ]);
  });

  it('checks sales, settlement and higher costs at the 08 UTC cutoff for each fixed order', () => {
    const pool = capturedMarket('events');
    const end = pool.timestamps.length;
    const [guarded] = practiceComparison(pool, 14, 2, COSTS, false, 'super-smart').rows;
    const higher = { ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' };
    for (const [amount, costs, sales, losses, balance] of [
      ['1', COSTS, 2, 0, '10.561960712402130709'],
      ['2', COSTS, 5, 0, '11.573213157167494534'],
      ['3', COSTS, 5, 0, '12.515609600768700667'],
      ['1', higher, 0, 0, '10'],
      ['2', higher, 2, 0, '11.249284282666384021'],
      ['3', higher, 4, 1, '11.88482316864263311'],
    ] as const) {
      const replay = replayQuantCandidate(pool, { ...guarded.candidate, amount }, end - 2 * WEEK, end, costs);
      expect(replay.fills).toHaveLength(sales * 2);
      if (sales) expect(replay.fills[0].timestamp).toBeGreaterThan(pool.timestamps[end - 2 * WEEK]);
      expect(replay.fills.filter((f) => f.roundTripNetXor?.startsWith('-'))).toHaveLength(losses);
      expect(replay.equity.at(-1)?.value).toBe(balance);
      expect(replay.xorBalance).toBeUndefined();
    }
  });

  it.each([
    ['1', Date.UTC(2026, 11, 1, 10), 1, '8.899979387410292674'],
    ['2', Date.UTC(2026, 11, 11, 15), 7, '9.460224167385264271'],
  ] as const)(
    'opens a %s XOR lot before knowing whether future closes will recover the fees',
    (amount, buy, count, balance) => {
      const pool = capturedMarket('events');
      const [guarded] = practiceComparison(pool, 14, 2, COSTS, false, 'super-smart').rows;
      const candidate = { ...guarded.candidate, amount };
      const cutoff = pool.timestamps.indexOf(buy);
      const end = pool.timestamps.length;
      expect(cutoff).toBeGreaterThan(end - 2 * WEEK);
      // Halve the XOR reserve after the buy. The entire subsequent path is unavailable at decision time.
      const xorReserves = pool.xorReserves.map((v, i) => (i <= cutoff ? v : v / 2n));
      const closeUnits = xorReserves.map((x, i) => (x * 10n ** 36n) / pool.tokenReserves[i]);
      const changed = {
        ...pool,
        xorReserves,
        closeUnits,
        closes: Float64Array.from(closeUnits, (close) => Number(close / 10n ** 18n) / 1e18),
      };
      const original = replayQuantCandidate(pool, candidate, end - 2 * WEEK, end, COSTS);
      const adverse = replayQuantCandidate(changed, candidate, end - 2 * WEEK, end, COSTS);
      expect(adverse.fills).toEqual(original.fills.slice(0, count));
      expect(adverse.fills.at(-1)).toMatchObject({ side: 'buy', timestamp: buy });
      expect(adverse.xorBalance).toBe(balance);
    }
  );

  it('withdraws the narrow repeat bid when slippage or network fees increase and reports remaining losses', () => {
    const pool = capturedMarket('super-next');
    const [guarded] = practiceComparison(pool, 14, 2, COSTS, false, 'super-smart').rows;
    const end = pool.timestamps.length;
    const stress = { ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' };
    for (const [amount, costs, trades, balance, losses] of [
      ['1', COSTS, 4, '10.561960712402130709', 0],
      ['1', stress, 0, '10', 0],
      ['2', { ...COSTS, slippagePercent: '0.52' }, 8, '11.568381615657776304', 0],
      ['2', { ...COSTS, networkFeeXor: '0.1010208187156044' }, 8, '11.564507149619412536', 0],
      ['2', stress, 4, '11.249284282666384021', 0],
      ['3', COSTS, 10, '12.515609600768700667', 0],
      ['3', stress, 8, '11.88482316864263311', 1],
    ] as const) {
      const replay = replayQuantCandidate(pool, { ...guarded.candidate, amount }, end - 2 * WEEK, end, costs);
      expect(replay.trades).toBe(trades);
      expect(replay.equity.at(-1)?.value).toBe(balance);
      expect(replay.xorBalance).toBeUndefined();
      expect(replay.fills.filter((fill) => fill.roundTripNetXor?.startsWith('-'))).toHaveLength(losses);
    }
  });

  it('avoids the March spike but still shows losses and unsold DAI at higher costs', async () => {
    const [guarded] = practiceComparison(market, 14, 2, COSTS, false, 'super-smart').rows;
    const start = market.timestamps.indexOf(Date.UTC(2026, 10, 25, 13));
    expect(start).toBeGreaterThan(WEEK);
    const higher = {
      ...COSTS,
      networkFeeXor: '0.125025765737134158',
      slippagePercent: '1',
    };
    const stressed = replayQuantCandidate(market, guarded.candidate, start, start + WEEK, higher);
    expect(stressed.trades).toBe(2);
    expect(stressed.fills[1].roundTripNetXor).toBe('-0.287187299044504761');
    expect(stressed.equity.at(-1)?.value).toBe('9.712812700955495239');
    const march = (await archiveWithSeptember()).markets[0];
    const from = march.timestamps.indexOf(Date.UTC(2026, 2, 30, 1));
    expect(from).toBeGreaterThan(WEEK);
    const candidate = { ...guarded.candidate, amount: '3' };
    const closed = replayQuantCandidate(march, candidate, from, from + 2 * WEEK, COSTS);
    expect(closed.fills[0].timestamp).toBe(Date.UTC(2026, 3, 6, 1));
    expect(closed.trades).toBe(8);
    expect(closed.xorBalance).toBeUndefined();
    expect(closed.equity.at(-1)?.value).toBe('11.981495061391038938');
    const open = replayQuantCandidate(march, candidate, from, from + 2 * WEEK, higher);
    expect(open.trades).toBe(3);
    expect(open.xorBalance).toBe('7.737047797622454269');
    expect(open.fills.at(-1)).toMatchObject({ side: 'buy', output: '23.340537447955900517' });
    expect(open.equity.at(-1)?.value).toBe('8.92884171736678421');

    // At 1 XOR the expensive repeat waits for a deeper discount and closes the entire lot.
    const april = march.timestamps.indexOf(Date.UTC(2026, 3, 5, 1));
    const small = replayQuantCandidate(march, { ...guarded.candidate, amount: '1' }, april, april + 2 * WEEK, higher);
    expect(small.fills[2]).toMatchObject({ side: 'buy', timestamp: Date.UTC(2026, 3, 7, 19) });
    expect(small.trades).toBe(8);
    expect(small.xorBalance).toBeUndefined();
    expect(small.equity.at(-1)?.value).toBe('10.807345584717007042');
  });

  it('marks a confirmed Smart buy only when the regular Recovery bid would sit out', () => {
    const [smart] = practiceComparison(market, 7, 2, COSTS, false, 'smart').rows;
    const [range] = practiceControls(market, 7, COSTS, 'recovery-range');
    const at = Date.UTC(2026, 10, 30, 5);
    const i = market.timestamps.indexOf(at);
    expect(i).toBeGreaterThan(WEEK);
    const start = i - 1;
    const replay = (row: PracticeRow) => replayQuantCandidate(market, row.candidate, start, start + WEEK, COSTS);
    expect(replay(smart).fills[0]).toMatchObject({ smartBid: 'confirmed', timestamp: at });
    expect(replay(range).fills[0]?.timestamp).not.toBe(at);
  });

  it('keeps the first ten days of quiet, recovery and Smart fills independent of later prices at the same deadline', () => {
    const pool = capturedMarket('rebound');
    const from = pool.timestamps.length - 2 * WEEK;
    const change = from + 10 * 24;
    const xorReserves = pool.xorReserves.map((v, i) => (i < change ? v : v * 2n));
    const altered = {
      ...pool,
      xorReserves,
      closeUnits: xorReserves.map((x, i) => (x * 10n ** 36n) / pool.tokenReserves[i]),
      closes: pool.closes.map((v, i) => (i < change ? v : v * 2)),
    };
    const controls = [...QUIET, ...RECOVERY, 'smart', 'super-smart', 'super-smart-flex'] as const;
    const current = controls.map((id) => practiceComparison(pool, 14, 2, COSTS, false, id).rows[0]);
    // Compare each version on its own clock. Keep the original next-close benchmark for approved v10 sessions.
    const previous: QuantCandidate = { ...recipes(current, 'super-smart-flex')[0].candidate, quotePolicy: 'smart-v10' };
    const v10 = {
      candidate: previous,
      replay: replayQuantCandidate(pool, previous, from, pool.timestamps.length, COSTS),
    };
    // Previously approved policies retain their 14-day clock even after leaving the review selector.
    for (const quotePolicy of [
      'smart-v12',
      'smart-v13',
      'smart-v14',
      'smart-v15',
      'smart-v16',
      'smart-v17',
      'smart-v18',
      'smart-v19',
      'smart-v20',
    ] as const) {
      const candidate = { ...previous, quotePolicy };
      const approved = (source: QuantMarket) =>
        replayQuantCandidate(source, candidate, from, source.timestamps.length, COSTS, undefined, {
          production: { grantHours: 2 * WEEK, quoteMinute: 0 },
        }).fills.filter((fill) => fill.timestamp < pool.timestamps[change]);
      const before = approved(pool);
      expect(before).toHaveLength(6);
      expect(approved(altered)).toEqual(before);
    }
    for (const { candidate, replay } of [...current, pulseReplay(pool), v10]) {
      const fresh = candidate.quotePolicy === 'smart-v22';
      const other = fresh
        ? practiceComparison(altered, 14, 2, COSTS, false, 'super-smart-flex').rows[0].replay
        : replayQuantCandidate(altered, candidate, from, pool.timestamps.length, COSTS);
      const cutoff = pool.timestamps[change];
      const early = replay.fills.filter((fill) => fill.timestamp < cutoff);
      expect(early).toHaveLength(!fresh && usesPulseRules(candidate.quotePolicy) ? 8 : 6);
      expect(other.fills.filter((fill) => fill.timestamp < cutoff)).toEqual(early);
    }
  });

  it('keeps shallow-pool buys and sales within the widest available Rebound review', () => {
    const { candidate } = practiceControls(market, 14, COSTS, 'rebound-range')[0];
    /** One cheap DAI quote followed by a recovery. Vary the depth on each side independently. */
    function replay(entryXor: bigint, exitDai: bigint) {
      const timestamps = market.timestamps.slice(0, WEEK + 24);
      const unit = 10n ** 18n;
      const xorReserves = timestamps.map((_, i) => (i === WEEK + 1 ? entryXor : 20n) * unit);
      const tokenReserves = timestamps.map((_, i) => (i > WEEK + 1 ? exitDai : 20n) * unit);
      const closeUnits = xorReserves.map((x, i) => (x * 10n ** 36n) / tokenReserves[i]);
      const pool = { ...market, timestamps, xorReserves, tokenReserves, closeUnits };
      return replayQuantCandidate(pool, candidate, WEEK, timestamps.length, COSTS);
    }
    // 1.988 XOR net input against 8 XOR of depth moves the pool by just under 20%, above the 19% bid limit.
    expect(replay(8n, 16n).trades).toBe(0);
    expect(replay(9n, 16n).trades).toBe(2);
    expect(replay(9n, 12n).trades).toBe(1);
  });

  it.each([
    'super-smart-flex',
    'super-smart-adaptive',
    'super-smart-shield',
    'super-smart-edge',
    'super-smart-pulse',
  ] as const)('matches uncached %s fills, marks and rejected quotes across shifted expiries', (quotePolicy) => {
    const candidate = {
      ...studioCandidate(normalizeStudioState({ recipe: 'super-smart-flex', values: { amount: 2 } })),
      quotePolicy,
    };
    const prefix = prefixSums(market);
    const from = market.timestamps.length - 2 * WEEK - 1;
    // An explicit next-hour scenario uses the ordinary ledger without historical shortcuts.
    for (const offset of [0, 1, -1]) {
      const start = from + offset;
      const end = start + 2 * WEEK;
      const expected = replayQuantCandidate(market, candidate, start, end, COSTS, prefix, { lagHours: 1 });
      expect(expected.skippedQuotes).toBeGreaterThan(0);
      expect(replayQuantCandidate(market, candidate, start, end, COSTS, prefix)).toEqual(expected);
    }
    const costs = { ...COSTS, sellNetworkFeeXor: '0.03', sellSwapFeePercent: '0.8', slippagePercent: '1' };
    const to = from + WEEK;
    expect(replayQuantCandidate(market, candidate, from, to, costs, prefix)).toEqual(
      replayQuantCandidate(market, candidate, from, to, costs, prefix, { lagHours: 1 })
    );
  });

  const workers: ReturnType<typeof startReplayProcess<ReplayBatch, WindowResult[][]>>[] = [];
  const dynamicPolicies = [
    'super-smart-adaptive',
    'super-smart-shield',
    'super-smart-edge',
    'super-smart-pulse',
  ] as const;

  /** Build the exact Practice preset without also running its unrelated comparison and earlier-session charts. */
  function preset(recipe: PracticeRow['state']['recipe']) {
    return studioCandidate(normalizeStudioState({ recipe, values: { amount: 2 } }));
  }

  /** A failed batch must never supply a late result to another test. */
  async function closeReplays() {
    await Promise.all(workers.splice(0).map((worker) => worker.stop()));
  }
  afterAll(closeReplays);

  /** Run adjacent starts together so workers share lookbacks and keep each archive gap intact. */
  async function totals(candidates: QuantCandidate[], duration: number, step: number) {
    const markets = [(await archiveWithSeptember()).markets[0], market];
    const starts: ReplayBatch['starts'] = [];
    for (const [panel, pool] of markets.entries()) {
      for (let from = pool.timestamps.length % step; from + duration <= pool.timestamps.length; from += step) {
        starts.push([panel, from]);
      }
    }
    onTestFailed(closeReplays);
    if (!workers.length) {
      const count = Math.min(8, availableParallelism());
      const file = path.resolve(__dirname, 'quant-round-trip-worker.ts');
      for (let i = 0; i < count; i++) {
        workers.push(startReplayProcess<ReplayBatch, WindowResult[][]>(file, { markets, costs: COSTS }));
      }
      await Promise.all(workers.map((worker) => worker.ready));
    }
    const parts = await Promise.all(
      workers.map(async (worker, i) => {
        const from = Math.floor((starts.length * i) / workers.length);
        const to = Math.floor((starts.length * (i + 1)) / workers.length);
        const rows = await worker.run({ candidates, duration, starts: starts.slice(from, to) });
        expect(rows).toHaveLength(candidates.length);
        for (const row of rows) expect(row).toHaveLength(to - from);
        return rows;
      })
    );
    return candidates.map((_, i) => {
      let gain = 0n,
        wins = 0,
        losses = 0,
        idle = 0,
        sales = 0,
        losingSales = 0;
      for (const part of parts) {
        for (const [change, trades, losing] of part[i]) {
          gain += change;
          if (change > 0n) wins++;
          if (change < 0n) losses++;
          if (!trades) idle++;
          sales += trades / 2;
          losingSales += losing;
        }
      }
      return [wins, losses, idle, sales, losingSales, gain];
    });
  }

  it.each([
    [
      WEEK,
      [5134, 74, 338, 8844, 144, 2447581690752882549330n],
      [5155, 55, 336, 8954, 85, 2498750489976026748697n],
      [5155, 55, 336, 9021, 82, 2526205686271027837197n],
      [5185, 13, 348, 9137, 13, 2578859086718002135908n],
    ],
    [
      2 * WEEK,
      [5200, 10, 0, 16567, 78, 5211956679167289706788n],
      [5204, 6, 0, 16593, 9, 5261971958333380687189n],
      [5210, 0, 0, 16838, 0, 5366076195751653447712n],
      [5210, 0, 0, 17149, 0, 5423827298068329947169n],
    ],
  ] as const)(
    'reconciles every hourly start over %i hours for four Dynamic policies',
    async (duration, before, shield, edge, after) => {
      const candidate = preset('super-smart-flex');
      const candidates = dynamicPolicies.map((quotePolicy) => ({ ...candidate, quotePolicy }));
      expect(await totals(candidates, duration, 1)).toEqual([before, shield, edge, after]);
    },
    90_000
  );

  /** Report a separate result for each cadence and horizon to isolate a failing replay. */
  async function sampledTotals(width: number, step: number) {
    const controls = [...REBOUND, ...QUIET, ...RECOVERY, 'smart', 'super-smart'] as const;
    const dynamic = preset('super-smart-flex');
    const candidates = [
      ...controls.map(preset),
      ...(['super-smart-flex', ...dynamicPolicies] as const).map((quotePolicy) => ({ ...dynamic, quotePolicy })),
    ];
    return totals(candidates, width, step);
  }

  it('counts every sale and untouched budget in weekly sessions starting daily', async () => {
    expect(await sampledTotals(WEEK, 24)).toEqual([
      [197, 6, 30, 339, 17, 83590227789971050106n],
      [200, 8, 25, 344, 19, 83886999775345588933n],
      [211, 3, 19, 367, 14, 90656359422117658666n],
      [212, 4, 17, 369, 15, 90607257496879812604n],
      ...Array(2).fill([218, 0, 15, 379, 11, 100048703017173430836n]),
      [218, 0, 15, 379, 11, 100128243566304518968n],
      [218, 0, 15, 372, 2, 102234090091480956182n],
      [218, 0, 15, 372, 2, 103592192953731792666n],
      [218, 0, 15, 374, 1, 105458868950448818460n],
      [218, 0, 15, 383, 1, 107213382208661083328n],
      [218, 0, 15, 386, 1, 108434071115908978594n],
      [217, 0, 16, 391, 0, 110073633498696244949n],
    ]);
  }, 30_000);

  it('counts every sale and untouched budget in fortnights starting daily', async () => {
    expect(await sampledTotals(2 * WEEK, 24)).toEqual([
      [213, 4, 2, 632, 22, 178611151585359120958n],
      [214, 4, 1, 639, 22, 178824846411024066777n],
      [215, 4, 0, 664, 22, 187234465142061156849n],
      [215, 4, 0, 670, 22, 187316890307846394018n],
      [217, 2, 0, 670, 21, 199644233452931625055n],
      [217, 2, 0, 676, 21, 199726658618716862224n],
      [217, 2, 0, 670, 21, 200002165924021521649n],
      [219, 0, 0, 689, 2, 211924862563434898986n],
      [219, 0, 0, 695, 2, 218226086619044707065n],
      [219, 0, 0, 703, 1, 221949059534185874286n],
      [219, 0, 0, 706, 0, 224198009885814400433n],
      [219, 0, 0, 716, 0, 228473218457379206795n],
      [219, 0, 0, 729, 0, 230876252359640839477n],
    ]);
  }, 30_000);

  it('counts every sale and untouched budget in disjoint weeks', async () => {
    expect(await sampledTotals(WEEK, WEEK)).toEqual([
      ...Array(2).fill([31, 0, 4, 53, 1, 13277462171397765286n]),
      ...Array(2).fill([31, 0, 4, 57, 1, 14551963123154728790n]),
      ...Array(3).fill([31, 0, 4, 58, 1, 15269209938541843034n]),
      [31, 0, 4, 55, 0, 15501917247783290949n],
      [31, 0, 4, 55, 0, 15814669684674585955n],
      [31, 0, 4, 56, 0, 15931516734881847207n],
      [31, 0, 4, 56, 0, 15945124499367554027n],
      [31, 0, 4, 57, 0, 16197805228508592981n],
      [31, 0, 4, 57, 0, 16199574840805143287n],
    ]);
  }, 30_000);

  it('counts every sale and untouched budget in disjoint fortnights', async () => {
    expect(await sampledTotals(2 * WEEK, 2 * WEEK)).toEqual([
      [17, 0, 0, 48, 1, 14608787628033343856n],
      [17, 0, 0, 49, 1, 14609491986574249262n],
      [17, 0, 0, 51, 1, 15762401553240839324n],
      [17, 0, 0, 52, 1, 15763105911781744730n],
      [17, 0, 0, 51, 1, 16265991319688301610n],
      [17, 0, 0, 52, 1, 16266695678229207016n],
      [17, 0, 0, 51, 1, 16265991319688301610n],
      [17, 0, 0, 56, 1, 17592587786219257996n],
      [17, 0, 0, 56, 1, 17586279016646807274n],
      [17, 0, 0, 57, 1, 18118661962103470651n],
      [17, 0, 0, 56, 0, 18416896213236894342n],
      [17, 0, 0, 57, 0, 18812496945438320086n],
      [17, 0, 0, 57, 0, 18813672621370908104n],
    ]);
  }, 30_000);

  it('earns the fourth round trip after costs and keeps a fresh seven-day start independent', () => {
    const fresh = capturedMarket(true);
    const fortnight = practiceControls(fresh, 14, COSTS, ...RESERVES);
    const week = practiceControls(fresh, 7, COSTS, ...RESERVES);
    for (const [i, { replay, openAmount, networkFees }] of fortnight.entries()) {
      expect(openAmount).toBe('0');
      expect(networkFees).toBe('0.800164900717658608');
      expect(replay).toMatchObject({
        trades: 8,
        skippedQuotes: 325,
        saleMinimum: '2.400041225179414652',
        drawdownPercent: '3.13',
      });
      expect(replay.equity.at(-1)?.value).toBe('11.535899994795221127');
      expect(replay.fills.slice(-2)).toMatchObject([
        { side: 'buy', timestamp: Date.UTC(2026, 11, 12, 12), output: '8.113013923397442614' },
        {
          side: 'sell',
          timestamp: Date.UTC(2026, 11, 13, 19),
          output: '2.212305243831032183',
          roundTripNetXor: '0.012264018651617531',
        },
      ]);
      expect(week[i].replay.fills).toEqual(replay.fills.slice(-2));
      expect(week[i].replay.equity.at(-1)?.value).toBe('10.012264018651617531');
    }
    expect(practiceControls(fresh, 14, COSTS, ...RESERVES)).toEqual(fortnight);
  });

  it('takes the available net gain late in the session even when the last sale earns less than 0.5%', () => {
    const fresh = capturedMarket(true);
    const costs = { ...COSTS, slippagePercent: '0.6' };
    for (const days of [7, 14] as const) {
      for (const row of practiceControls(fresh, days, costs, ...RESERVES)) {
        expect(row.replay.fills.at(-1)).toMatchObject({
          side: 'sell',
          timestamp: Date.UTC(2026, 11, 13, 19),
          roundTripNetXor: '0.007860421828561695',
        });
        expect(row.openAmount).toBe('0');
        expect(row.replay.equity.at(-1)?.value).toBe(days === 7 ? '10.007860421828561695' : '11.515344351382535072');
      }
    }
  });

  it('reprices session sales and never debits a rejected purchase', () => {
    for (const [networkFeeXor, trades, ending, quietEnding] of [
      ['0.125025765737134158', 4, '11.249284282666384021', '11.249284282666384021'],
      ['0.150030918884560989', 0, '10', '10.986574173555587451'],
    ] as const) {
      const costs = { ...COSTS, networkFeeXor, slippagePercent: '1' };
      const fresh = capturedMarket(true);
      // At the higher fee the Quiet strategies still fill two lots.
      for (const { replay, openAmount, networkFees } of practiceControls(fresh, 14, costs, ...QUIET)) {
        expect([replay.trades, openAmount, replay.equity.at(-1)?.value]).toEqual([4, '0', quietEnding]);
        expect(BigInt(toCodec(networkFees, 18))).toBe(4n * BigInt(toCodec(networkFeeXor, 18)));
      }
      for (const { replay, openAmount, networkFees } of practiceControls(
        fresh,
        14,
        costs,
        ...REBOUND,
        ...MOMENTUM,
        ...RESERVES,
        ...SESSIONS
      )) {
        expect([replay.trades, openAmount, replay.equity.at(-1)?.value]).toEqual([trades, '0', ending]);
        expect(BigInt(toCodec(networkFees, 18))).toBe(BigInt(trades) * BigInt(toCodec(networkFeeXor, 18)));
      }
    }
  });

  it('finishes the latest two-week swings in XOR and declines every offer from a fresh seven-day start', () => {
    const fresh = capturedMarket(true);
    const [premium, swing] = practiceControls(fresh, 14, COSTS, ...SWINGS);
    for (const row of [premium, swing]) {
      expect(row.openAmount).toBe('0');
      expect(row.networkFees).toBe('0.400082450358829304');
      expect(row.replay.skippedQuotes).toBe(329);
      expect(row.replay.fills.map(({ side }) => side)).toEqual(['buy', 'sell', 'buy', 'sell']);
      expect(row.replay.fills.map(({ timestamp }) => timestamp)).toEqual([
        Date.UTC(2026, 11, 1, 6),
        Date.UTC(2026, 11, 2, 9),
        Date.UTC(2026, 11, 2, row === premium ? 20 : 18),
        Date.UTC(2026, 11, 5, 2),
      ]);
      for (const i of [0, 2]) {
        const [buy, sell] = row.replay.fills.slice(i, i + 2);
        expect(sell.input).toBe(buy.output);
        expect(BigInt(toCodec(sell.output, 18))).toBeGreaterThanOrEqual(BigInt(toCodec(row.replay.saleMinimum!, 18)));
      }
    }
    expect(premium.replay.equity.at(-1)?.value).toBe('11.337258120981124137');
    expect(swing.replay.equity.at(-1)?.value).toBe('11.163797900559501164');
    const week = practiceControls(fresh, 7, COSTS, ...SWINGS);
    expect(week.map(({ replay, networkFees }) => [replay.trades, replay.skippedQuotes, networkFees])).toEqual([
      [0, 167, '0'],
      [0, 167, '0'],
    ]);
  });

  it.each([
    [COSTS, 37, 12264018651617531n],
    [{ ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' }, 0, -59721211849373848n],
  ] as const)('bounds the last week even with perfect timing (case %#)', (costs, profitable, best) => {
    const pool = capturedMarket(true);
    const swap = createPracticeSwap({ inputPool: null, outputPool: pool }, costs, false);
    const order = 2n * 10n ** 18n;
    const paid = order + 2n * BigInt(toCodec(costs.networkFeeXor, 18));
    const end = pool.timestamps.length;
    let pairs = 0;
    let positive = 0;
    let maximum = -paid;
    // Diagnostics only. The first close supplies the signal, the second can fill the first purchase.
    for (let buy = end - WEEK + 1; buy < end - 1; buy++) {
      const dai = swap(buy, 'buy', order).output;
      for (let sell = buy + 1; sell < end; sell++) {
        const gain = swap(sell, 'sell', dai).output - paid;
        pairs++;
        if (gain > 0n) positive++;
        if (gain > maximum) maximum = gain;
      }
    }
    expect([pairs, positive, maximum]).toEqual([13861, profitable, best]);
    expect(maximum).toBeLessThan(order / 50n);
  });

  it.each([
    ['0.125025765737134158', 4, '11.180338014793054963', '11.0814960940730366'],
    ['0.150030918884560989', 2, '10.401084511763643765', '10.332138243890314707'],
  ] as const)('reprices both swings at network fee %s and 1%% slippage', (networkFeeXor, trades, premium, swing) => {
    const swings = practiceControls(
      capturedMarket(true),
      14,
      { ...COSTS, networkFeeXor, slippagePercent: '1' },
      ...SWINGS
    );
    expect(swings.map(({ replay, openAmount }) => [replay.trades, openAmount, replay.equity.at(-1)?.value])).toEqual([
      [trades, '0', premium],
      [trades, '0', swing],
    ]);
  });

  it('checks new entries after 10% growth and preserves a single fee budget over six weeks', () => {
    const fresh = capturedMarket(true);
    const prefix = prefixSums(fresh);
    const sessions = practiceControls(fresh, 14, COSTS, ...SWINGS).map(({ candidate }) =>
      replayQuantCandidate(fresh, candidate, 0, fresh.timestamps.length, COSTS, prefix)
    );
    expect(sessions.map(({ equity, trades, xorBalance }) => [equity.at(-1)?.value, trades, xorBalance])).toEqual([
      ['11.85223945371457025', 8, undefined],
      ['11.584721107273659996', 8, undefined],
    ]);
    for (const row of sessions) {
      const beforeLastBuy = row.equity.find(({ timestamp }) => timestamp === Date.UTC(2026, 11, 2, 9))!;
      expect(BigInt(toCodec(beforeLastBuy.value, 18))).toBeGreaterThan(11n * 10n ** 18n);
      expect(row.fills.at(-1)).toMatchObject({ side: 'sell', timestamp: Date.UTC(2026, 11, 5, 2) });
    }
  });

  it('banks the completed gains on the original 14-day sample through 14 December', () => {
    const [active, switched] = practiceControls(market, 14, COSTS, ...RANGES);
    expect(switched.replay).toMatchObject({
      trades: 4,
      skippedQuotes: 329,
      saleMinimum: '2.400041225179414652',
      drawdownPercent: '3.15',
    });
    expect(switched.openAmount).toBe('0');
    expect(switched.replay.equity.at(-1)?.value).toBe('11.396842835329539791');
    expect(switched.networkFees).toBe('0.400082450358829304');
    expect(switched.replay.fills.map((f) => [f.side, f.timestamp])).toEqual([
      ['buy', Date.UTC(2026, 10, 30, 19)],
      ['sell', Date.UTC(2026, 11, 2, 9)],
      ['buy', Date.UTC(2026, 11, 3, 2)],
      ['sell', Date.UTC(2026, 11, 5, 2)],
    ]);
    expect(active.replay).toMatchObject({
      trades: 4,
      skippedQuotes: 103,
      saleMinimum: '2.300041225179414652',
    });
    expect(active.openAmount).toBe('0');
    expect(active.replay.equity.at(-1)?.value).toBe('11.129222591289951756');
    expect(active.networkFees).toBe('0.400082450358829304');
    const stress = practiceControls(
      market,
      14,
      {
        ...COSTS,
        networkFeeXor: '0.125025765737134158',
        slippagePercent: '1',
      },
      ...RANGES
    );
    expect(stress.map((row) => [row.replay.trades, row.replay.equity.at(-1)?.value])).toEqual([
      [4, '11.047259765716492671'],
      [4, '11.239341237014648133'],
    ]);
  });

  it('keeps unsold DAI separate from realized XOR through the last verified 15 December close', () => {
    const fresh = capturedMarket(true);
    const [active, switched, twoWay] = practiceControls(fresh, 14, COSTS, ...RANGES, 'two-way');
    expect(active.startAt).toBe(Date.UTC(2026, 11, 1, 1));
    expect(active.endAt).toBe(Date.UTC(2026, 11, 15));
    expect(active.replay.fills.map((f) => [f.side, f.timestamp])).toEqual([
      ['buy', Date.UTC(2026, 11, 1, 2)],
      ['sell', Date.UTC(2026, 11, 2, 9)],
      ['buy', Date.UTC(2026, 11, 2, 18)],
      ['sell', Date.UTC(2026, 11, 5, 2)],
    ]);
    expect(active.replay.skippedQuotes).toBe(91);
    expect(active.replay.equity.at(-1)?.value).toBe('11.163797900559501164');
    expect(active.openAmount).toBe('0');
    expect(active.networkFees).toBe('0.400082450358829304');
    expect(switched.replay.xorBalance).toBe('8.264076879987815159');
    expect(switched.openAmount).toBe('8.714681655988208234');
    expect(switched.replay.equity.at(-1)?.value).toBe('10.214964381039503311');
    expect(twoWay.replay.trades).toBe(0);
    const [stress] = practiceControls(
      fresh,
      14,
      {
        ...COSTS,
        networkFeeXor: '0.125025765737134158',
        slippagePercent: '1',
      },
      'active-range'
    );
    expect(stress.replay.equity.at(-1)?.value).toBe('11.0814960940730366');
    expect(stress.openAmount).toBe('0');
    // Increasing the fee by 50% changes which offers clear. Both runs now finish below holding XOR.
    const expensive = practiceControls(
      fresh,
      14,
      {
        ...COSTS,
        networkFeeXor: '0.150030918884560989',
        slippagePercent: '1',
      },
      ...RANGES
    );
    expect(expensive.map(({ replay }) => [replay.trades, replay.xorBalance, replay.equity.at(-1)?.value])).toEqual([
      [3, '8.182107325005753718', '9.912079843851985299'],
      [1, '7.849969081115439011', '9.730474123214954206'],
    ]);
    const latestWeek = practiceControls(fresh, 7, COSTS, ...RANGES);
    expect(latestWeek.map(({ replay }) => [replay.trades, replay.equity.at(-1)?.value])).toEqual([
      [1, '9.627437644463942222'],
      [1, '9.850866888461980826'],
    ]);
  });

  it('carries the same XOR balance, fees and open lot through six weeks without a weekly reset', () => {
    const fresh = capturedMarket(true);
    const prefix = prefixSums(fresh);
    const sessions = practiceControls(fresh, 14, COSTS, ...RANGES, 'two-way').map(({ candidate }) =>
      replayQuantCandidate(fresh, candidate, 0, fresh.timestamps.length, COSTS, prefix)
    );
    expect(
      sessions.map(({ fills }) =>
        Array.from(
          { length: 6 },
          (_, i) =>
            fills.filter(({ timestamp }) => Math.floor((timestamp - fresh.timestamps[0]) / (WEEK * HOUR)) === i).length
        )
      )
    ).toEqual([
      [0, 1, 3, 3, 1, 0],
      [0, 1, 3, 1, 3, 1],
      [0, 0, 2, 0, 0, 0],
    ]);
    expect(sessions.map(({ equity, xorBalance }) => [equity.at(-1)?.value, xorBalance])).toEqual([
      ['11.219247804172177044', undefined],
      ['11.907466353195436062', '9.95657885214374791'],
      ['10.164782396453039219', undefined],
    ]);
    expect(sessions[0].fills.at(-1)).toMatchObject({ side: 'sell', timestamp: Date.UTC(2026, 11, 2, 9) });
    expect(sessions[1].fills.at(-1)).toMatchObject({ side: 'buy', timestamp: Date.UTC(2026, 11, 14, 18) });
  });

  it('reports cash separately from inventory for weekly and two-week resets ending on the same dates', async () => {
    const older = (await archiveWithSeptember()).markets[0];
    const [active, switched] = practiceControls(market, 14, COSTS, ...RANGES);
    const panels = [older, market].map((pool) => ({ pool, prefix: prefixSums(pool) }));
    function balances(candidate: QuantCandidate, width: number) {
      let value = 0n,
        cash = 0n,
        idle = 0,
        open = 0,
        count = 0;
      for (const { pool, prefix } of panels) {
        for (let end = pool.timestamps.length; end >= width; end -= width) {
          const result = replayQuantCandidate(pool, candidate, end - width, end, COSTS, prefix);
          const marked = result.equity.at(-1)!.value;
          value += BigInt(toCodec(marked, 18)) - 10n ** 19n;
          cash += BigInt(toCodec(result.xorBalance ?? marked, 18)) - 10n ** 19n;
          if (result.xorBalance) open++;
          if (!result.trades) idle++;
          count++;
        }
      }
      return [count, idle, open, cash, value];
    }
    const [premium, swing] = practiceControls(market, 14, COSTS, ...SWINGS);
    const [pulse, session] = practiceControls(market, 14, COSTS, ...SESSIONS);
    const [range, reserveSwing] = practiceControls(market, 14, COSTS, ...RESERVES);
    const [momentumRange, momentumSwing] = practiceControls(market, 14, COSTS, ...MOMENTUM);
    expect(balances(momentumRange.candidate, WEEK)).toEqual([35, 4, 0, 13580469716105927704n, 13580469716105927704n]);
    expect(balances(momentumSwing.candidate, WEEK)).toEqual([35, 4, 0, 13299702541517594657n, 13299702541517594657n]);
    expect(balances(momentumRange.candidate, 2 * WEEK)).toEqual([
      17,
      0,
      0,
      13272541629348044707n,
      13272541629348044707n,
    ]);
    expect(balances(momentumSwing.candidate, 2 * WEEK)).toEqual([
      17,
      0,
      0,
      13534578073431156081n,
      13534578073431156081n,
    ]);
    expect(balances(range.candidate, WEEK)).toEqual([35, 8, 0, 11587402303410225944n, 11587402303410225944n]);
    expect(balances(reserveSwing.candidate, WEEK)).toEqual([35, 5, 0, 11719112208343832769n, 11719112208343832769n]);
    expect(balances(range.candidate, 2 * WEEK)).toEqual([17, 1, 0, 13311071173599853866n, 13311071173599853866n]);
    expect(balances(reserveSwing.candidate, 2 * WEEK)).toEqual([
      17,
      0,
      1,
      10083208535499656902n,
      11632677995321004391n,
    ]);
    expect(balances(pulse.candidate, WEEK)).toEqual([35, 5, 0, 8848748255574435360n, 8848748255574435360n]);
    expect(balances(session.candidate, WEEK)).toEqual([35, 7, 0, 9277011655533226222n, 9277011655533226222n]);
    expect(balances(pulse.candidate, 2 * WEEK)).toEqual([17, 0, 0, 12075074141262056546n, 12075074141262056546n]);
    expect(balances(session.candidate, 2 * WEEK)).toEqual([17, 0, 2, 7725239639328763108n, 10793188655927209961n]);
    expect(balances(premium.candidate, WEEK)).toEqual([35, 13, 3, 5145703590184953829n, 11020227167546536294n]);
    expect(balances(swing.candidate, WEEK)).toEqual([35, 13, 2, 4288964969964377139n, 7990397936665195677n]);
    expect(balances(premium.candidate, 2 * WEEK)).toEqual([17, 2, 1, 9658753972706940475n, 11499595229627063864n]);
    expect(balances(swing.candidate, 2 * WEEK)).toEqual([17, 2, 1, 6405939111919743456n, 8246780368839866845n]);
    expect(balances(active.candidate, WEEK)).toEqual([35, 8, 9, -9477678471554675860n, 6868888336979805611n]);
    expect(balances(switched.candidate, WEEK)).toEqual([35, 13, 6, -1685895385093154242n, 10290895459441139756n]);
    expect(balances(active.candidate, 2 * WEEK)).toEqual([17, 2, 5, -2890606582483057375n, 5900299165383522639n]);
    expect(balances(switched.candidate, 2 * WEEK)).toEqual([17, 3, 3, 4711616079643613067n, 10559212192946518888n]);
  });

  it('separates the result of trading previously idle weeks from gains in weeks that already traded', async () => {
    const [premium, ...controls] = practiceControls(market, 7, COSTS, 'swing-premium', ...SESSIONS, ...RESERVES);
    let previouslyIdle = 0;
    const results = controls.map(({ candidate }) => ({
      candidate,
      closes: 0,
      losingSales: 0,
      addedWeeks: 0,
      addedXor: 0n,
    }));
    for (const pool of [(await archiveWithSeptember()).markets[0], market]) {
      const prefix = prefixSums(pool);
      for (let from = 0; from + WEEK <= pool.timestamps.length; from += WEEK) {
        const run = (candidate: QuantCandidate) =>
          replayQuantCandidate(pool, candidate, from, from + WEEK, COSTS, prefix);
        const idle = run(premium.candidate).trades === 0;
        if (idle) previouslyIdle++;
        for (const result of results) {
          const replay = run(result.candidate);
          expect(replay.xorBalance).toBeUndefined();
          const sales = replay.fills.filter((fill) => fill.side === 'sell');
          result.closes += sales.length;
          result.losingSales += sales.filter((fill) => fill.roundTripNetXor?.startsWith('-')).length;
          if (!idle) expect(sales.length).toBeGreaterThan(0);
          else if (sales.length) {
            result.addedWeeks++;
            result.addedXor += BigInt(toCodec(replay.equity.at(-1)!.value, 18)) - 10n ** 19n;
          }
        }
      }
    }
    expect(previouslyIdle).toBe(13);
    expect(results).toMatchObject([
      { closes: 44, losingSales: 10, addedWeeks: 8, addedXor: -1571890383884600478n },
      { closes: 44, losingSales: 10, addedWeeks: 6, addedXor: 168995430630134981n },
      { closes: 46, losingSales: 3, addedWeeks: 5, addedXor: -112882990831887200n },
      { closes: 49, losingSales: 5, addedWeeks: 8, addedXor: 51148147706462982n },
    ]);
  });

  it('closes each lot in one sale and counts both network fees on the 14-day tuning sample', () => {
    const levels = practiceControls(market, 14, COSTS, ...LEVELS);
    expect(
      practiceControls(market, 14, COSTS, ...FIXED).map(({ replay, networkFees }) => [
        replay.skippedQuotes,
        replay.trades,
        networkFees,
      ])
    ).toEqual([
      [1, 0, '0'],
      [17, 0, '0'],
    ]);
    expect(levels.map(({ replay }) => [replay.trades, replay.equity.at(-1)?.value])).toEqual([
      [2, '10.878722475534524337'],
      [4, '10.734015486396254189'],
      [2, '10.007836133979625784'],
      [4, '10.890986494186141868'],
      [2, '10.721751467744636658'],
    ]);
    for (const { replay, openAmount, networkFees } of levels) {
      expect(openAmount).toBe('0');
      expect(BigInt(toCodec(networkFees, 18))).toBe(BigInt(fees.networkFeeCodec) * BigInt(replay.trades));
      for (let i = 0; i < replay.trades; i += 2) {
        const buy = replay.fills[i];
        expect(buy).toMatchObject({ side: 'buy', input: '2' });
        expect(replay.fills[i + 1]).toMatchObject({ side: 'sell', input: buy.output });
      }
    }
  });

  it('skips an uneconomic entry and still records actual losses when costs rise', () => {
    const [turn] = practiceControls(market, 14, COSTS, 'turn');
    const stressed = practiceControls(
      market,
      14,
      {
        ...COSTS,
        networkFeeXor: '0.125025765737134158',
        slippagePercent: '1',
      },
      ...LEVELS
    );
    expect(turn.replay.trades).toBe(4);
    expect(stressed.map(({ replay }) => [replay.trades, replay.equity.at(-1)?.value])).toEqual([
      [2, '10.798189464607886594'],
      [3, '10.391570183607748579'],
      [2, '9.935894479456921306'],
      [0, '10'],
      [2, '10.642758114523351562'],
    ]);
  });

  it('shows only complete earlier sessions with indicator warmup, fresh XOR and the selected assumptions', () => {
    const [daily, rebound, patient] = practiceControls(market, 7, COSTS, 'daily', 'rebound-target', 'patient');
    expect(daily.earlier.map(({ net, trades }) => [net, trades])).toEqual([
      ['0.878722475534524337', 2],
      ['0', 0],
      ['0.526476644820139926', 2],
      ['-0.344734205082577029', 1],
    ]);
    expect(daily.earlier.map((test) => test.open)).toEqual([false, false, false, true]);
    expect(rebound.earlier.at(-1)).toMatchObject({ open: true, net: '-0.259179355669583937', trades: 1 });
    expect(patient.earlier[1]).toMatchObject({ trades: 1, net: '-0.312043785579093751' });
    daily.earlier.forEach(({ startAt, endAt }, index) => {
      expect(startAt).toBe(daily.startAt - (index + 1) * WEEK * HOUR);
      expect(endAt).toBe(daily.startAt - index * WEEK * HOUR - HOUR);
    });
    expect(practiceControls(market, 14, COSTS, 'daily')[0].earlier).toHaveLength(1);
    expect(
      practiceControls(market, 7, { ...COSTS, sellNetworkFeeXor: '2' }, 'daily')[0].earlier.every(
        (period) => !period.trades
      )
    ).toBe(true);
    expect(practiceComparison({ inputPool: market, outputPool: null }, 7, 2, COSTS).rows[0].earlier).toEqual([]);
  });

  it('includes the loss from the still-open DAI lot in the additional September week', async () => {
    const extended = await archiveWithSeptember();
    for (const row of practiceControls(extended.markets[0], 7, COSTS, 'daily', 'patient')) {
      expect(row.startAt).toBe(Date.UTC(2026, 8, 13, 1));
      expect(row.replay.trades).toBe(1);
      expect(row.openAmount).toBe(row.replay.fills[0].output);
      expect(row.replay.equity.at(-1)?.value).toBe('9.653825416126376826');
    }
  });

  it('measures net XOR across all 35 fresh starts and isolates the effect of checking the current purchase', async () => {
    const older = (await archiveWithSeptember()).markets[0];
    const { rows } = practiceComparison(market, 7, 2, COSTS);
    const panels = [older, market].map((pool) => ({ pool, prefix: prefixSums(pool) }));
    const stressed = { ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' };
    function totals(candidate: QuantCandidate, costs = COSTS) {
      const gains: bigint[] = [];
      for (const { pool, prefix } of panels) {
        for (let from = 0; from + WEEK <= pool.timestamps.length; from += WEEK) {
          const replay = replayQuantCandidate(pool, candidate, from, from + WEEK, costs, prefix);
          gains.push(BigInt(toCodec(replay.equity.at(-1)!.value, 18)) - 10n ** 19n);
        }
      }
      expect(gains).toHaveLength(35);
      return [
        gains.reduce((sum, value) => sum + value),
        gains.filter((v) => v > 0n).length,
        gains.filter((v) => v < 0n).length,
      ];
    }
    const [premium, swing, activeRange, rangeSwitch, twoWay, rebound, daily, patient] = recipes(
      rows,
      ...SWINGS,
      ...RANGES,
      ...FIXED,
      'daily',
      'patient'
    ).map(({ candidate }) => candidate);
    const [pulse, session] = recipes(rows, 'session-pulse', 'session-swing');
    const [range, reserveSwing] = recipes(rows, ...RESERVES);
    const [momentumRange, momentumSwing] = recipes(rows, ...MOMENTUM);
    expect(totals(momentumRange.candidate)).toEqual([13580469716105927704n, 31, 0]);
    expect(totals(momentumSwing.candidate)).toEqual([13299702541517594657n, 31, 0]);
    expect(totals(momentumRange.candidate, stressed)).toEqual([8016178006626858843n, 23, 2]);
    expect(totals(momentumSwing.candidate, stressed)).toEqual([7316079301457283587n, 21, 3]);
    expect(totals(range.candidate)).toEqual([11587402303410225944n, 25, 2]);
    expect(totals(reserveSwing.candidate)).toEqual([11719112208343832769n, 26, 4]);
    expect(totals(range.candidate, stressed)).toEqual([8044134723935968640n, 20, 3]);
    expect(totals(reserveSwing.candidate, stressed)).toEqual([7888231980672142605n, 21, 4]);
    expect(totals(pulse.candidate)).toEqual([8848748255574435360n, 21, 9]);
    expect(totals(session.candidate)).toEqual([9277011655533226222n, 22, 6]);
    expect(totals(pulse.candidate, stressed)).toEqual([8824874669956079574n, 19, 4]);
    expect(totals(session.candidate, stressed)).toEqual([7313528782950871058n, 19, 8]);
    expect(totals(premium)).toEqual([11020227167546536294n, 20, 2]);
    expect(totals(swing)).toEqual([7990397936665195677n, 20, 2]);
    expect(totals(premium, stressed)).toEqual([6004702281656640835n, 14, 3]);
    expect(totals(swing, stressed)).toEqual([5309052793848129928n, 15, 2]);
    expect(totals(rangeSwitch)).toEqual([10290895459441139756n, 18, 4]);
    expect(totals(activeRange)).toEqual([6868888336979805611n, 19, 8]);
    expect(totals(rangeSwitch, stressed)).toEqual([6532937408790062168n, 12, 3]);
    expect(totals(activeRange, stressed)).toEqual([4167991705849197922n, 14, 7]);
    expect(totals({ ...rangeSwitch, amount: '1' })).toEqual([1674167360520871763n, 9, 3]);
    expect(totals({ ...rangeSwitch, amount: '3' })).toEqual([9086388333290324351n, 16, 10]);
    expect(totals({ ...activeRange, amount: '1' })).toEqual([1812999380052570116n, 11, 6]);
    expect(totals({ ...activeRange, amount: '3' })).toEqual([4837385813477454634n, 17, 12]);
    expect(totals(twoWay)).toEqual([3865800698526013993n, 13, 0]);
    expect(totals(rebound)).toEqual([3678438516327906806n, 12, 1]);
    expect(totals(twoWay, stressed)).toEqual([1997393481328514994n, 8, 1]);
    expect(totals(rebound, stressed)).toEqual([2716857084033684298n, 10, 2]);
    // The smaller order pays the same fixed fee. The larger one changes market impact.
    expect(totals({ ...twoWay, amount: '1' })).toEqual([711649846444688348n, 7, 1]);
    expect(totals({ ...twoWay, amount: '3' })).toEqual([5620170892459888174n, 14, 0]);
    expect(totals({ ...rebound, amount: '1' })).toEqual([816723078403562130n, 4, 2]);
    expect(totals({ ...rebound, amount: '3' })).toEqual([4439094568514685011n, 12, 2]);
    expect(totals(daily)).toEqual([1251794525393293865n, 4, 3]);
    expect(totals(patient)).toEqual([1091725299576996365n, 9, 6]);
    expect(totals({ ...daily, exitFloor: undefined })).toEqual([-1267937907430488686n, 2, 5]);
    expect(totals({ ...patient, exitFloor: undefined })).toEqual([777622634162952091n, 7, 8]);
    expect(totals(daily, stressed)).toEqual([419875688093532697n, 2, 2]);
    expect(totals(patient, stressed)).toEqual([-2137935965777548774n, 3, 9]);
    const previous = rows
      .filter((row) => !row.candidate.positionMode || !row.candidate.exitFloor)
      .map(({ candidate }) => ({ id: candidate.id, net: totals(candidate)[0] }));
    previous.sort((a, b) => (a.net > b.net ? -1 : a.net < b.net ? 1 : 0));
    expect(previous[0]).toEqual({ id: expect.stringContaining('rare-drop'), net: 550212345116606758n });
  });

  it('shows losses at shifted starts and different costs even when aligned weeks look good', async () => {
    const older = (await archiveWithSeptember()).markets[0];
    const candidates = practiceControls(market, 7, COSTS, ...RANGES, ...FIXED).map((row) => row.candidate);
    const stress = { ...COSTS, networkFeeXor: '0.125025765737134158', slippagePercent: '1' };
    /** Overlapping starts are sensitivity checks only. Never compound or count them as independent weeks. */
    function runs(pool: QuantMarket, first: number, costs = COSTS, step = 24) {
      const prefix = prefixSums(pool);
      return candidates.map((candidate) => {
        let wins = 0,
          losses = 0,
          idle = 0,
          open = 0,
          closed = 0;
        for (let i = first; i + WEEK <= pool.timestamps.length; i += step) {
          const result = replayQuantCandidate(pool, candidate, i, i + WEEK, costs, prefix);
          const net = BigInt(toCodec(result.equity.at(-1)!.value, 18)) - 10n ** 19n;
          if (net > 0n) wins++;
          if (net < 0n) losses++;
          if (!result.trades) idle++;
          if (result.fills.at(-1)?.side === 'buy') open++;
          for (const sale of result.fills.filter((fill) => fill.side === 'sell')) {
            closed++;
            expect(BigInt(toCodec(sale.output, 18))).toBeGreaterThanOrEqual(BigInt(toCodec(result.saleMinimum!, 18)));
          }
        }
        return [wins, losses, idle, open, closed];
      });
    }
    const weeks = [runs(older, 0, COSTS, WEEK), runs(market, 0, COSTS, WEEK)];
    expect(weeks[0].map((row, i) => row.map((value, j) => value + weeks[1][i][j]))).toEqual([
      [19, 8, 8, 9, 39],
      [18, 4, 13, 6, 28],
      [13, 0, 22, 0, 21],
      [12, 1, 22, 2, 17],
    ]);
    expect(runs(older, 14 * WEEK).map((row) => row.slice(0, 4))).toEqual([
      [43, 28, 28, 37],
      [43, 12, 44, 21],
      [34, 2, 63, 3],
      [29, 2, 68, 4],
    ]);
    expect(runs(market, WEEK).map((row) => row.slice(0, 4))).toEqual([
      [16, 12, 1, 15],
      [17, 6, 6, 10],
      [6, 2, 21, 2],
      [8, 5, 16, 5],
    ]);
    expect(runs(market, 0, stress, WEEK).map((row) => row.slice(0, 4))).toEqual([
      [2, 3, 1, 4],
      [2, 1, 3, 2],
      [0, 1, 5, 1],
      [0, 2, 4, 2],
    ]);
  });

  it('retains losing weeks and open-position costs on a separate 14-week archive sample', async () => {
    const raw = await readFile(
      path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
      'utf8'
    );
    const older = parseQuantArchive(JSON.parse(raw)).markets.find(({ asset }) => isPracticeDai(asset))!;
    const first = older.timestamps.indexOf(Date.UTC(2026, 5, 7, 1));
    expect(first).toBe(14 * WEEK);
    const levels = practiceControls(market, 7, COSTS, ...LEVELS);
    /** Repeat a seven-day experiment at daily offsets, always starting with 10 XOR. */
    function dailyStarts(source: QuantMarket, from: number, to: number) {
      const prefix = prefixSums(source);
      return levels.map(({ candidate }) => {
        const gains: bigint[] = [];
        for (let start = from; start + WEEK <= to; start += 24) {
          const replay = replayQuantCandidate(source, candidate, start, start + WEEK, COSTS, prefix);
          gains.push(BigInt(toCodec(replay.equity.at(-1)!.value, 18)) - 10n ** 19n);
        }
        return gains;
      });
    }
    const outcomes = (gains: bigint[]) => [
      gains.filter((v) => v > 0n).length,
      gains.filter((v) => v < 0n).length,
      gains.filter((v) => v === 0n).length,
    ];
    const previous = dailyStarts(older, first, first + 14 * WEEK);
    expect(previous.map(outcomes)).toEqual([
      [7, 8, 77],
      [24, 23, 45],
      [7, 26, 59],
      [0, 41, 51],
      [7, 15, 70],
    ]);
    expect(dailyStarts(market, WEEK, market.timestamps.length).map(outcomes)).toEqual([
      [12, 4, 13],
      [13, 6, 10],
      [6, 4, 19],
      [17, 6, 6],
      [12, 4, 13],
    ]);
    // Only non-overlapping sessions contribute to the net XOR totals.
    const totals = previous.map((days) => {
      const weeks = days.filter((_, index) => index % 7 === 0);
      return [weeks.reduce((sum, value) => sum + value), ...outcomes(weeks)];
    });
    expect(totals).toEqual([
      [90053031918364690n, 1, 1, 12],
      [-503779886837312721n, 4, 3, 7],
      [-927666160907987562n, 1, 5, 8],
      [-3450373945806418352n, 0, 6, 8],
      [-109939301497524038n, 1, 3, 10],
    ]);
  });
});
